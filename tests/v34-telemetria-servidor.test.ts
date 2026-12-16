/**
 * V34: la pasarela publica telemetría viva (dueños, cinta, percepción) y /health ata paso, hora y coste del mismo guardado.
 */
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { request, type IncomingHttpHeaders } from 'node:http';
import { createRequire } from 'node:module';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test, { type TestContext } from 'node:test';
import { setTimeout as esperar } from 'node:timers/promises';
import { createApp } from '../src/server/app.js';
import { INDICE_CINTA } from '../src/server/cinta/catalogo.js';
import { createWorkerGateway, saludDelEspejo } from '../src/server/gateway.js';
import { Store } from '../src/server/store.js';
import type { CintaMeta } from '../src/shared/cinta.js';
import { escalon } from '../src/shared/interruptores.js';
import type { RuntimeStats, SaludServidor, WorldView } from '../src/shared/types.js';
import { reiniciarCacheAddon } from '../src/world/gpu-nativo/addon.js';
import { DispositivoGpu } from '../src/world/gpu-nativo/dispositivo.js';
import { PercepcionGpu } from '../src/world/gpu-nativo/percepcion.js';
import type { TelemetriaMotor } from '../src/world/motor/contratos.js';
import { crearMotor } from '../src/world/motor/coordinador.js';
import { publicarTelemetriaPercepcion, reunirTelemetriaPercepcion, reservarTelemetriaPercepcion } from '../src/world/motor/telemetria-percepcion.js';
import { createWorld } from '../src/world/mundo/crear.js';
import { TICKS_PER_DAY } from '../src/world/mundo/tipos.js';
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

function addonDePrueba(t: TestContext, dir: string) {
  const ruta = join(dir, 'percepcion.cjs');
  writeFileSync(ruta, 'module.exports = {};');
  entorno(t, { CARTA_GPU_NATIVO_RUTA: ruta, CARTA_PERCEPCION_V32_SOLO_CPU: '0',
    CARTA_PERCEPCION_V32_LOTE_MINIMO: '1000000' });
  reiniciarCacheAddon();
  t.after(reiniciarCacheAddon);
  return ruta;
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

function http(port: number, ruta: string, cookie?: string, body?: string) {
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
  const login = await http(port, '/api/login', undefined, JSON.stringify({ password: CLAVE }));
  const cookie = login.headers['set-cookie']?.[0]?.split(';')[0];
  assert.ok(cookie);
  async function leer<T>(ruta: string): Promise<T> {
    const { texto } = await http(port, ruta, cookie);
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
  // V34: /health entrega de una vez paso, hora y coste del MISMO guardado (el cliente ya no mezcla el coste de un fotograma de otro tick).
  assert.ok(salud.ultimoGuardado !== null && salud.ultimoGuardado > 0, 'un guardado confirmado trae su hora real');
  assert.ok(Number.isInteger(salud.ultimoTickGuardado) && salud.ultimoTickGuardado! >= 0);
  assert.ok(msPositivos(salud.ultimoGuardadoMs), `/health trae lo que costó el guardado: ${salud.ultimoGuardadoMs}`);
});

test('V34: saludDelEspejo entrega paso, hora y coste del mismo guardado y no arrastra el coste de otro', () => {
  const salud: SaludServidor = {
    estado: 'ok', tick: 30, ticksPorSegundo: 20, segundosDesdeUltimoPaso: 0, ultimoGuardado: 100, ultimoTickGuardado: 20, ultimoGuardadoMs: 21.06, epoca: 3, gpu: [], recargas: 0,
    diagnostico: { duras24h: 0, blandas24h: 0, ultimaViolacion: null, errorBitacora: null, registrosSinBitacora: 0 }, operacion: null,
  };
  const conCoste = { type: 'operacion' as const, operacion: null, medidaEn: 200, guardado: { epoca: 3, ultimoTickGuardado: 35, ultimoGuardado: 200, ultimoGuardadoMs: 3.5 } };
  const nuevo = saludDelEspejo({ salud, saludMedidaEn: 150 }, conCoste, false, 201);
  assert.deepEqual([nuevo.ultimoTickGuardado, nuevo.ultimoGuardado, nuevo.ultimoGuardadoMs], [35, 200, 3.5], 'los tres del guardado nuevo');
  // Un guardado nuevo cuyo coste aún no se midió: el 21,06 del guardado anterior NO se queda pegado al paso 35.
  const sinCoste = { ...conCoste, guardado: { epoca: 3, ultimoTickGuardado: 35, ultimoGuardado: 200 } };
  const huerfano = saludDelEspejo({ salud, saludMedidaEn: 150 }, sinCoste, false, 201);
  assert.deepEqual([huerfano.ultimoTickGuardado, huerfano.ultimoGuardado], [35, 200]);
  assert.equal(huerfano.ultimoGuardadoMs, undefined);
  // Sin guardado más reciente que la medición, se queda la lectura entera (con su coste).
  const viejo = saludDelEspejo({ salud, saludMedidaEn: 201 }, conCoste, false, 201);
  assert.deepEqual([viejo.ultimoTickGuardado, viejo.ultimoGuardado, viejo.ultimoGuardadoMs], [20, 100, 21.06]);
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

test('V34: MotorUnico publica CPU sin cargar el addon disponible', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'carta-v34-addon-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const ruta = addonDePrueba(t, dir);
  const mundo = createWorld(SEMILLA, parseParams({ motor: { percepcionV32: true } }));
  const motor = crearMotor(mundo, { hilos: 1, gpu: [], decisionGpu: 'siempre', verificar: false, semilla: SEMILLA });
  try {
    const { hilos, gpuPercepcion } = motor.telemetria();
    assert.equal(hilos, 1);
    assert.equal(gpuPercepcion?.habilitada, true);
    assert.equal(gpuPercepcion?.addonCargado, false);
    assert.equal(gpuPercepcion?.estado, 'cpu');
    assert.equal(createRequire(import.meta.url).cache[ruta], undefined);
  } finally { await motor.cerrar(); }
});

test('V34: /health se recupera del fallo GPU tras agotar la espera en CPU', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'carta-v34-salud-gpu-'));
  addonDePrueba(t, dir);
  const store = new Store(join(dir, 'world.sqlite'));
  let app: ReturnType<typeof createApp> | undefined;
  t.after(async () => { try { await app?.close(); } finally { store.close(); rmSync(dir, { recursive: true, force: true }); } });
  app = createApp({ store, origin: ORIGEN, password: CLAVE, seed: SEMILLA, manual: true, tape: false,
    params: parseParams({ v23: escalon('duenos'), motor: { percepcionV32: true }, persistencia: { cadaTicks: 100 } }) });
  let gpu: PercepcionGpu | undefined;
  const usar = PercepcionGpu.prototype.usar;
  t.mock.method(PercepcionGpu.prototype, 'usar', function (this: PercepcionGpu, lado: 'fauna' | 'personas', tick: number, filas: number) {
    // El dueño local ejecuta este punto en el mismo proceso que el servidor de prueba.
    if (!gpu && lado === 'fauna') {
      gpu = this;
      gpu.fallar(lado, new Error('fallo transitorio inyectado'), 1);
    }
    return usar.call(this, lado, tick, filas);
  });
  const escuchando = once(app.server, 'listening');
  app.server.listen(0, '127.0.0.1');
  await escuchando;
  const port = (app.server.address() as AddressInfo).port;
  async function salud(): Promise<SaludServidor> {
    const { texto } = await http(port, '/health');
    return JSON.parse(texto) as SaludServidor;
  }

  await app.stepOnce();
  assert.ok(gpu);
  const coste = gpu.coste.fauna;
  assert.equal(coste.proximaSondaEn, 63, 'el primer paso ya cuenta un despacho CPU');
  const fallo = await salud();
  assert.equal(fallo.estado, 'degradado');
  assert.equal(fallo.gpuPercepcion?.estado, 'error');
  assert.equal(fallo.gpuPercepcion?.rechazadas, 1);

  for (let i = 0; i < 62; i++) gpu.observarCpu('fauna', 1, 1);
  assert.equal(coste.proximaSondaEn, 1);
  assert.equal(gpu.estadoTelemetria, 'error');
  await app.stepOnce();
  assert.equal(coste.cedido, false);
  assert.equal(coste.sondeando, true);
  const recuperada = await salud();
  assert.equal(recuperada.estado, 'ok');
  assert.ok(recuperada.gpuPercepcion?.estado === 'cpu' || recuperada.gpuPercepcion?.estado === 'reposo');
  assert.equal(recuperada.gpuPercepcion.rechazadas, fallo.gpuPercepcion.rechazadas);
  assert.equal(recuperada.gpuPercepcion.aperturas, 0);
});

test('V34: el error de apertura vence aunque el lote no permita reabrir', t => {
  const gpu = new PercepcionGpu(2, 0, true, { loteMinimo: 256 });
  t.after(() => gpu.cerrar());
  let reloj = 0;
  t.mock.method(performance, 'now', () => reloj);
  const abrir = t.mock.method(DispositivoGpu, 'abrir', () => ({
    ok: false, error: { ok: false, codigo: 2, nombre: 'CUDA_ERROR_OUT_OF_MEMORY', mensaje: 'fallo de apertura inyectado' },
  }));
  assert.equal(gpu.abrir(), false);
  reloj = 249;
  assert.equal(gpu.estadoTelemetria, 'error');
  reloj = 250;
  gpu.observarCpu('fauna', 1, 1);
  assert.equal(gpu.usar('fauna', TICKS_PER_DAY, 1), false);
  assert.equal(gpu.estadoTelemetria, 'reposo');
  assert.equal(abrir.mock.callCount(), 1);
});

test('V34: un precalentamiento fallido deja de degradar con lotes pequeños', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'carta-v34-precalentamiento-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  addonDePrueba(t, dir);
  const gpu = new PercepcionGpu(2, 0, true, { loteMinimo: 256 });
  t.after(() => gpu.cerrar());
  gpu.observarCpu('fauna', 256, 10);
  assert.equal(gpu.usar('fauna', TICKS_PER_DAY, 256), false);
  await hasta(() => gpu.ultimoError, error => error !== undefined, 'faltó el error del worker de precalentamiento');
  let reloj = 0;
  t.mock.method(performance, 'now', () => reloj);
  assert.equal(gpu.estadoTelemetria, 'error');
  reloj = 250;
  assert.equal(gpu.usar('fauna', TICKS_PER_DAY, 1), false);
  assert.equal(gpu.estadoTelemetria, 'reposo');
  assert.equal(gpu.medidas.aperturas, 1);

  assert.equal(gpu.usar('fauna', TICKS_PER_DAY, 256), false);
  assert.equal(gpu.medidas.aperturas, 1, 'el primer lote elegible todavía procesa el fallo operativo');
});
