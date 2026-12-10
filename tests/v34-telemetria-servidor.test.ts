import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { request, type IncomingHttpHeaders } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test, { type TestContext } from 'node:test';
import { setTimeout as esperar } from 'node:timers/promises';
import { createApp } from '../src/server/app.js';
import { INDICE_CINTA } from '../src/server/cinta/catalogo.js';
import { createWorkerGateway } from '../src/server/gateway.js';
import { Store } from '../src/server/store.js';
import type { CintaMeta } from '../src/shared/cinta.js';
import { escalon } from '../src/shared/interruptores.js';
import type { RuntimeStats, SaludServidor, WorldView } from '../src/shared/types.js';
import { PercepcionGpu } from '../src/world/gpu-nativo/percepcion.js';
import type { TelemetriaMotor } from '../src/world/motor/contratos.js';
import { publicarTelemetriaPercepcion, reunirTelemetriaPercepcion, reservarTelemetriaPercepcion } from '../src/world/motor/telemetria-percepcion.js';
import { createWorld } from '../src/world/mundo/crear.js';
import { parseParams } from '../src/world/params.js';
import { generateChunk } from '../src/world/terrain.js';

const SEMILLA = 7;
const HABITUACION = 0.61;
const ORIGEN = 'http://carta.test';
const CLAVE = 'clave-sintetica-telemetria-v34';
const MEDIDAS_GPU = ['aperturas', 'aceptadas', 'rechazadas', 'respaldos', 'esperas',
  'subidaBytes', 'bajadaBytes', 'vramBytes', 'cudaMs', 'paredMs', 'esperaMs'] as const;

function entorno(t: TestContext, adicional: Record<string, string> = {}) {
  const valores = { CARTA_MOTOR_HILOS: '2', CARTA_MOTOR_GPU: '', CARTA_MOTOR_GPU_GRUPOS: '', ...adicional };
  const anteriores = Object.entries(valores).map(([k, valor]) => [k, process.env[k], valor] as const);
  for (const [clave, , valor] of anteriores) process.env[clave] = valor;
  t.after(() => {
    for (const [clave, original] of anteriores) {
      if (original === undefined) delete process.env[clave];
      else process.env[clave] = original;
    }
  });
}

function msPositivos(valor: number | undefined): valor is number {
  return valor !== undefined && Number.isFinite(valor) && valor > 0;
}

async function hasta<T>(leer: () => T | Promise<T>, cumple: (dato: T) => boolean, mensaje: string): Promise<T> {
  const limite = performance.now() + 40_000;
  do {
    const dato = await leer();
    if (cumple(dato)) return dato;
    await esperar(100);
  } while (performance.now() < limite);
  assert.fail(mensaje);
}

test('V34: la pasarela turbo proyecta y publica telemetría viva de dos dueños y de la cinta', { timeout: 90_000 }, async t => {
  entorno(t, {
    CARTA_GUARDADO_EN_HILO: '1', CARTA_GUARDADO_VIVO: '1', CARTA_GUARDADO_ADELANTO_TICKS: '0',
    CARTA_GPU_NATIVO_RUTA: '', CARTA_PERCEPCION_V32_LOTE_MINIMO: '1000000', CARTA_PERCEPCION_V32_SOLO_CPU: '0',
    CARTA_CINTA_BLOQUE_L0: '16', CARTA_CINTA_CUANTIZAR: '1',
  });
  const dir = mkdtempSync(join(tmpdir(), 'carta-v34-telemetria-'));
  const worldPath = join(dir, 'world.sqlite');
  let gateway: ReturnType<typeof createWorkerGateway> | undefined;
  t.after(async () => { try { await gateway?.close(); } finally { rmSync(dir, { recursive: true, force: true }); } });
  const staticDir = join(dir, 'client');
  mkdirSync(staticDir);
  const mundo = createWorld(SEMILLA, parseParams({ v23: escalon('duenos'), persistencia: { cadaTicks: 16 },
    conducta: { habituacion: HABITUACION }, motor: { percepcionV32: true } }));
  // El halo inicial alrededor de la persona en (24,7) despierta la página (1,-1) en F0.
  // El recuento histórico de su lugar debe entrar al resumen aunque se simule fuera de la pasarela.
  const pagina = generateChunk(SEMILLA, 1, -1);
  const lugar = { id: 'v34-comida-archivada', name: 'Paraje de prueba', description: '', x: 24, y: -1, gatherings: 17 };
  pagina.places.push(lugar);
  const lejana = generateChunk(SEMILLA, 30, 30);
  const store = new Store(worldPath);
  try {
    mundo.retiredChunks.push(pagina, lejana);
    store.guardar({ world: mundo, materia: null });
  } finally { store.close(); }

  const app = gateway = createWorkerGateway({ worldPath, staticDir, origin: ORIGEN, password: CLAVE,
    seed: SEMILLA, manual: true, turbo: true, tape: true, observerOnly: true, espejoSiempre: false });
  await app.ready;
  const escuchando = once(app.server, 'listening');
  app.server.listen(0, '127.0.0.1');
  await escuchando;
  const port = (app.server.address() as AddressInfo).port;
  function http(ruta: string, cookie?: string, body?: string) {
    return new Promise<{ headers: IncomingHttpHeaders; texto: string }>((resolve, reject) => {
      const req = request({ hostname: '127.0.0.1', port, path: ruta, method: body ? 'POST' : 'GET',
        signal: AbortSignal.timeout(10_000), headers: { Host: 'carta.test', Origin: ORIGEN,
          ...(cookie && { Cookie: cookie }), ...(body && { 'Content-Type': 'application/json' }) } }, res => {
        let texto = '';
        res.setEncoding('utf8');
        res.on('data', parte => { texto += parte; });
        res.on('error', reject);
        res.on('end', () => {
          if (res.statusCode !== 200) reject(new Error(`${ruta}: HTTP ${res.statusCode} ${texto}`));
          else resolve({ headers: res.headers, texto });
        });
      });
      req.on('error', reject);
      req.end(body);
    });
  }
  const login = await http('/api/login', undefined, JSON.stringify({ password: CLAVE }));
  const cookie = login.headers['set-cookie']?.[0]?.split(';')[0];
  assert.ok(cookie);
  async function leer<T>(ruta: string): Promise<T> {
    const { texto } = await http(ruta, cookie);
    return JSON.parse(texto) as T;
  }

  const camaraCompleta = '/api/world?x=0&y=-16&width=48&height=48';
  const camaraPequena = '/api/world?x=16&y=0&width=4&height=4';
  const inicial = await leer<WorldView>(camaraPequena);
  assert.equal(inicial.tick, 0);
  assert.equal(inicial.performance?.comidaCompartida, 0);
  const proyecciones = [inicial, await leer<WorldView>(camaraCompleta), await leer<WorldView>(camaraPequena)];
  assert.ok(proyecciones.every(v => v.tick === inicial.tick && msPositivos(v.performance?.projectionMs)));
  assert.ok(new Set(proyecciones.map(v => v.performance?.projectionMs)).size > 1,
    'cada proyección se mide en la pasarela aun sobre el mismo espejo');

  await app.flushTape();
  const cinta = await leer<CintaMeta>('/api/cinta/meta?sinSerie=1');
  const indice = new DatabaseSync(join(dir, 'cinta', INDICE_CINTA), { readOnly: true });
  try {
    const recuento = Number(indice.prepare('SELECT COUNT(*) AS n FROM paginas_dormidas').get()!.n);
    assert.ok(recuento >= 1, 'la cinta inicia con páginas dormidas del archivo real');
    assert.equal(cinta.paginasDormidas, recuento);
  } finally { indice.close(); }
  assert.equal(cinta.formatoColumnar, true);
  assert.equal(cinta.bloqueL0, 16);
  assert.equal(cinta.cuantizada, true);

  const pulsos: RuntimeStats[] = [];
  app.events.on('pulso', () => pulsos.push(app.runtime));
  app.start();
  await hasta(() => app.runtime, p => msPositivos(p.ultimoGuardadoMs), 'faltó el tiempo de un guardado confirmado en el hilo');
  const vivo = await hasta(() => leer<WorldView>(camaraCompleta), v => v.tick > inicial.tick &&
    v.places.some(p => p.id === lugar.id) && v.performance?.comidaCompartida === lugar.gatherings,
  'el resumen no recogió la comida del lugar incorporado al mundo vivo');
  const runtime = vivo.performance!;
  assert.deepEqual(runtime.conducta, { habituacion: HABITUACION });
  assert.equal(runtime.motorActivo, true);
  assert.equal(runtime.fasesMedidas, false);
  assert.equal(runtime.turbo, true);
  assert.equal(runtime.tickHzObjetivo, 0, 'V21 conserva cero como indicador del modo sin tope');
  assert.equal(runtime.guardadoEnHilo, true);
  assert.ok(msPositivos(runtime.ultimoGuardadoMs));
  assert.ok(runtime.saveMs === undefined || msPositivos(runtime.saveMs), 'cero no es una duración de guardado asíncrono');
  assert.ok(msPositivos(runtime.simulationMs));
  assert.ok(pulsos.length > 0 && pulsos.every(p => msPositivos(p.simulationMs)), 'los pulsos después de arrancar reflejan pasos completos');
  assert.ok(msPositivos(runtime.ocupacionWorkers) && runtime.ocupacionWorkers <= 1);
  assert.ok(msPositivos(runtime.tiempoBarreraMs));
  assert.ok(runtime.fraccionSerialReal !== undefined && runtime.fraccionSerialReal >= 0 && runtime.fraccionSerialReal < 1);

  const { motor, rendimiento } = await hasta(async () => {
    const rendimiento = app.runtime;
    const motor = await leer<TelemetriaMotor>('/api/motor');
    return { motor, rendimiento, mismoCorte: app.runtime === rendimiento };
  }, muestra => muestra.mismoCorte, 'faltó una consulta de motor entre dos publicaciones del worker');
  assert.equal(motor.hilos, 2);
  assert.ok(motor.ocupacion.some(o => o > 0) && motor.esperaBarreraMs > 0);
  assert.equal(rendimiento.ocupacionWorkers, motor.ocupacion.reduce((sum, o) => sum + o, 0) / motor.hilos);
  assert.equal(rendimiento.tiempoBarreraMs, motor.esperaBarreraMs);
  assert.ok(motor.gpuPercepcion);
  const gpu = motor.gpuPercepcion;
  assert.equal(gpu.habilitada, true);
  assert.equal(gpu.dispositivo, 0);
  assert.equal(gpu.loteMinimo, 1_000_000);
  assert.equal(gpu.estado, gpu.addonCargado ? 'reposo' : 'no-compilado');
  assert.equal(gpu.duenosActivos, 0);
  for (const campo of MEDIDAS_GPU) assert.equal(gpu[campo], 0, campo);
  const salud = await leer<SaludServidor>('/health');
  assert.equal(salud.estado, 'ok');
  assert.deepEqual(salud.gpu, []);
  assert.deepEqual(salud.gpuPercepcion, gpu);
});

test('V34: el paso en curso conserva el tiempo de simulación del último paso completo', async t => {
  entorno(t);
  const dir = mkdtempSync(join(tmpdir(), 'carta-v34-medicion-'));
  const store = new Store(join(dir, 'world.sqlite'));
  let app: ReturnType<typeof createApp> | undefined;
  t.after(async () => { try { await app?.close(); } finally { store.close(); rmSync(dir, { recursive: true, force: true }); } });
  let reloj = 0, observando = false;
  const muestras: (number | undefined)[] = [];
  app = createApp({ store, origin: ORIGEN, password: CLAVE, seed: SEMILLA, manual: true, tape: false,
    params: parseParams({ v23: escalon('duenos'), persistencia: { cadaTicks: 100 } }),
    monotonicNow() {
      if (observando) muestras.push(app!.runtime.simulationMs);
      reloj += observando ? 2 : 1;
      return reloj;
    } });
  await app.stepOnce();
  const completa = app.runtime.simulationMs;
  assert.ok(msPositivos(completa));
  observando = true;
  await app.stepOnce();
  observando = false;
  assert.ok(muestras.length > 0);
  assert.ok(muestras.every(ms => ms === completa), `mediciones mientras el paso estaba en curso: ${muestras.join(', ')}`);
  assert.equal(app.runtime.simulationMs, completa * 2);
  const motor = app.telemetriaMotor;
  assert.ok(motor);
  assert.equal(app.runtime.ocupacionWorkers, motor.ocupacion.reduce((sum, o) => sum + o, 0) / motor.hilos);
  assert.equal(app.runtime.tiempoBarreraMs, motor.esperaBarreraMs);
  assert.ok(msPositivos(app.runtime.tiempoParaleloMs));
});

test('V34: las ranuras de percepción suman medidas por dueño y reemplazan su publicación previa', t => {
  entorno(t, { CARTA_PERCEPCION_V32_SOLO_CPU: '1' });
  const ranuras = reservarTelemetriaPercepcion(2);
  const dueno0 = new PercepcionGpu(2, 0, false, { loteMinimo: 256 });
  const dueno1 = new PercepcionGpu(2, 0, false, { loteMinimo: 256 });
  t.after(() => { dueno0.cerrar(); dueno1.cerrar(); });
  for (const [i, campo] of MEDIDAS_GPU.entries()) {
    dueno0.medidas[campo] = i + 1;
    dueno1.medidas[campo] = 2 * (i + 1);
  }
  publicarTelemetriaPercepcion(ranuras, 0, dueno0);
  publicarTelemetriaPercepcion(ranuras, 1, dueno1);
  dueno1.medidas.aceptadas++;
  publicarTelemetriaPercepcion(ranuras, 1, dueno1);
  const total = reunirTelemetriaPercepcion(true, 2, new Float64Array(ranuras.buffer));
  assert.equal(total.estado, 'cpu');
  assert.equal(total.duenosActivos, 0);
  assert.equal(total.loteMinimo, 256);
  for (const campo of MEDIDAS_GPU) assert.equal(total[campo], dueno0.medidas[campo] + dueno1.medidas[campo], campo);
});
