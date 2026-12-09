// El argumento debe ser la copia descartable de world.sqlite, jamás el respaldo original.
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { Store } from '../../src/server/store.js';
import { CPU_PERFIL_PERCEPCION } from '../../src/world/motor/dueno-worker.js';
import { balancePercepcionV32, crearMotor, perfilPercepcionV32 } from '../../src/world/motor/coordinador.js';
import { parseParams, paramsOf, setParams } from '../../src/world/params.js';
import { comprobarInvariantes } from '../../src/world/invariantes.js';
import { digestoCanonico } from '../../src/world/digesto.js';

const [ruta, modo, salida, pasosArg = '200'] = process.argv.slice(2);
assert.ok(ruta?.startsWith('/tmp/v32-t03') && salida && (modo === 'cpu' || modo === 'gpu'));
const pasos = Number(pasosArg), hilos = 16;
// Ambos brazos con percepcionV32 activa (mismo Philox); el brazo cpu no lanza GPU.
if (modo === 'cpu') process.env.CARTA_PERCEPCION_V32_SOLO_CPU = '1';
else delete process.env.CARTA_PERCEPCION_V32_SOLO_CPU;
const store = new Store(ruta);
const carga = store.cargarInstantanea();
assert.ok(carga, 'No hay instantánea completa');
const { instantanea, epoca } = carga, { world } = instantanea;
const desde = world.tick;
assert.equal(desde, 140400);
setParams(world, parseParams({ motor: { hilos, gpu: [], percepcionV32: true },
  v23: { rebalanceo: true, materiaGpu: false } }, paramsOf(world)));
const motor = crearMotor(world, { hilos, gpu: [], decisionGpu: 'siempre', verificar: false,
  semilla: world.seed, medirPaso: true });
const fases = [0, 0, 0, 0], tiempos: number[] = [];
let critico = 0, criticoCpu = 0, vramBytes = 0, totales: number[] = [], duras = 0;
try {
  motor.cargar(instantanea, epoca);
  for (let i = 0; i < pasos; i++) {
    motor.paso([]);
    const p = motor.muestraPerfilPaso();
    assert.ok(p);
    tiempos.push(p.paredMs);
    critico += p.F0Ms + p.tramos.reduce((a, t) => a + t.paredMs, 0) + (p.cierreMs ?? 0);
    const filas = perfilPercepcionV32(motor), { f0, cierre, percibir, actuar, aplicar, publicar } = CPU_PERFIL_PERCEPCION;
    criticoCpu += filas[0]![f0]! + filas[0]![cierre]! +
      [percibir, actuar, aplicar, publicar].reduce((suma, tramo) => suma + Math.max(...filas.map(f => f[tramo]!)), 0);
    totales = new Array<number>(filas[0]?.length ?? 0).fill(0);
    for (const fila of filas) {
      for (let k = 0; k < fases.length; k++) fases[k]! += fila[k]!;
      for (let k = 4; k < fila.length; k++) totales[k]! += fila[k]!;
    }
    vramBytes = Math.max(vramBytes, totales[11] ?? 0);
    if ((i + 1) % 50 === 0) console.log(modo, p.tick, 'aceptadas', totales[5] ?? 0);
  }
  const mundo = motor.vista(), balance = balancePercepcionV32(motor);
  assert.ok(balance);
  const conservacion = balance.esperado.length === balance.hallado.length &&
    balance.esperado.every((quanta, i) => quanta === balance.hallado[i]);
  const violaciones = comprobarInvariantes(mundo).filter(v => v.gravedad === 'dura');
  duras = violaciones.length + (totales[13] ?? 0);
  const media = tiempos.reduce((a, b) => a + b, 0) / pasos;
  const orden = tiempos.slice().sort((a, b) => a - b);
  const resultado = { modo, desde, hasta: mundo.tick, pasos, hilos, duras, durasIds: violaciones.map(v => v.id),
    digesto: digestoCanonico(mundo),
    conservacion, fasesMs: fases.map(x => x / pasos), sumaFasesMs: fases.reduce((a, b) => a + b, 0) / pasos,
    criticoParedMs: critico / pasos, criticoCpuMs: criticoCpu / pasos, mediaPasoMs: media, p95PasoMs: orden[Math.ceil(0.95 * pasos) - 1],
    hz: 1000 / media, aceptadas: totales[5], rechazadas: totales[6], respaldos: totales[7], esperas: totales[8],
    subidaKiB: (totales[9] ?? 0) / pasos / 1024, bajadaKiB: (totales[10] ?? 0) / pasos / 1024,
    vramMiB: vramBytes / 1048576 };
  writeFileSync(salida, JSON.stringify(resultado, null, 2) + '\n');
  console.log(JSON.stringify(resultado));
} finally {
  await motor.cerrar();
  store.close();
}
