/** Sanidad del servidor: la bitácora de recuperación conserva causa y perfil, y el lote B1 cubre sesiones, detalle, páginas, muestreo y cinta. */
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test, { type TestContext } from 'node:test';
import { createApp, ConsultasDetalle, conPlazoDetalle, HttpError } from '../src/server/app.js';
import { Muestreador } from '../src/server/diagnostico.js';
import { estructuraVisible } from '../src/server/gateway.js';
import { GrabadorCinta, podarSesiones } from '../src/server/sim-worker.js';
import { Store } from '../src/server/store.js';
import { estadoVista, fotogramaAVista } from '../src/server/cinta/vista.js';
import { INDICE_CINTA } from '../src/server/cinta/catalogo.js';
import { type Fotograma, type Suceso, SERIE_CAMPOS } from '../src/shared/fotograma.js';
import { escalon } from '../src/shared/interruptores.js';
import type { WorldView } from '../src/shared/types.js';
import { parseParams } from '../src/world/params.js';
import { createWorld } from '../src/world/index.js';

function entorno(t: TestContext, valores: Record<string, string>) {
  const previos = Object.keys(valores).map(k => [k, process.env[k]] as const);
  Object.assign(process.env, valores);
  t.after(() => { for (const [k, v] of previos) { if (v === undefined) delete process.env[k]; else process.env[k] = v; } });
}

test('V27: la bitácora conserva la causa del paso y el perfil tras recuperar', async t => {
  const dir = mkdtempSync('/tmp/atlas-v27-diagnostico-');
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const world = createWorld(7);
  const muestreador = new Muestreador({ directorio: dir });
  muestreador.recuperacion(world, 2, 201, {
    motivo: 'La barrera de percepción no respondió.', intentos: 1, hilosEnEjecucion: 32, gpuEstado: ['ok', 'cpu'],
  });
  await muestreador.vaciar();
  const entrada = JSON.parse(readFileSync(muestreador.fichero, 'utf8'));
  assert.equal(entrada.tick, world.tick);
  assert.equal(entrada.violacion.id, 'motor.recuperacion');
  assert.deepEqual(entrada.violacion.contexto, {
    epoca: 2, tickFallido: 201, motivo: 'La barrera de percepción no respondió.',
    intentos: 1, hilosEnEjecucion: 32, gpuEstado: ['ok', 'cpu'],
  });
});

test('B1: expirar sesiones libera mapas y revoca sus SAB sin borrar sesiones activas', () => {
  const flag = () => { const v = new Int32Array(new SharedArrayBuffer(4)); v[0] = 1; return v; };
  const expirada = { expires: 10, flag: flag() }, activa = { expires: 11, flag: flag() };
  const sesiones = new Map([['vieja', expirada], ['viva', activa]]), validas = new Set(sesiones.keys());
  podarSesiones(sesiones, validas, 10);
  assert.deepEqual([...sesiones.keys()], ['viva']);
  assert.deepEqual([...validas], ['viva']);
  assert.equal(Atomics.load(expirada.flag, 0), 0);
  assert.equal(Atomics.load(activa.flag, 0), 1);
});

test('B1: el recorte de estructuras ve celdas y huellas fuera de su ancla', () => {
  const s: NonNullable<WorldView['structures']>[number] = { id: 's', x: 0, y: 0, name: 's', blueprintId: 'b',
    components: [], condition: 1, water: 0, food: 0, uses: 0, builtAt: 0, builderId: 'p' };
  const v = { x: 10, y: 10, width: 4, height: 4 };
  assert.equal(estructuraVisible(s, v), false);
  assert.equal(estructuraVisible({ ...s, cells: [{ x: 10, y: 10 }] }, v), true);
  assert.equal(estructuraVisible({ ...s, x: 8, y: 8, footprint: { width: 2, height: 2 } }, v), true);
  assert.equal(estructuraVisible({ ...s, x: 8, y: 8, footprint: { width: 1, height: 1 } }, v), false);
});

test('B1: el detalle pendiente expira; éxito y rechazo del motor cancelan el timeout', async () => {
  await assert.rejects(conPlazoDetalle(new Promise(() => {}), 10), (e: unknown) => e instanceof HttpError && e.status === 503);
  assert.equal(await conPlazoDetalle(Promise.resolve('persona'), 10), 'persona');
  await assert.rejects(conPlazoDetalle(Promise.reject(new Error('motor pausado')), 10), /motor pausado/);
});

test('B1: reintentos de detalle tras timeout no acumulan resolvers en un motor parado', async () => {
  const consultas = new ConsultasDetalle<string>(10, 1);
  let llamadas = 0, resolver!: (valor: string) => void;
  const pedir = () => { llamadas++; return new Promise<string>(r => { resolver = r; }); };
  const primera = consultas.pedir(1, 0, pedir);
  assert.equal(consultas.pedir(1, 0, pedir), primera);
  await assert.rejects(primera, /no respondió/);
  for (let i = 0; i < 100; i++) await assert.rejects(consultas.pedir(1, 0, pedir), /no respondió/);
  await assert.rejects(consultas.pedir(2, 0, pedir), /demasiados/);
  assert.equal(llamadas, 1);
  resolver('tarde');
  await Promise.resolve();
  assert.equal(await consultas.pedir(2, 0, () => Promise.resolve('otra')), 'otra');
  assert.equal(await consultas.pedir(1, 1, () => Promise.resolve('nueva época')), 'nueva época');
});

test('B1: las bajas de página sobreviven a la vista; una página reactivada se conserva', () => {
  const e = estadoVista(0);
  const f: Fotograma = { tick: 0, epoca: 0, completo: true, saltados: 0, n: 0,
    organismos: new Uint8Array(), paginas: new Int32Array(), celdas: new Uint8Array(), sucesos: [0, 0],
    serie: new Float64Array(SERIE_CAMPOS.length), reparto: null };
  const pagina: Suceso = { tipo: 'pagina', id: '-1,2', vista: [] };
  const cabecera: Suceso[] = [{ tipo: 'mundo', id: '', vista: { width: 1, height: 1 } }, { tipo: 'clima', id: '', vista: 'clear' }];
  fotogramaAVista(e, f, [...cabecera, pagina], 1);
  const baja: Suceso = { tipo: 'pagina', id: '-1,2', vista: null };
  const reactivada = fotogramaAVista(e, { ...f, tick: 4, completo: false }, [baja, pagina], 2);
  assert.deepEqual(reactivada.tilesRetiradas, []);
  const retirada = fotogramaAVista(e, { ...f, tick: 8, completo: false }, [baja], 3);
  assert.equal(retirada.tilesRetiradas?.length, 256);
  assert.ok(retirada.tilesRetiradas?.includes('-16,32'));
  fotogramaAVista(e, { ...f, tick: 12, completo: false }, [pagina], 4);
  assert.equal(fotogramaAVista(e, { ...f, tick: 16 }, cabecera, 5).tilesRetiradas?.length, 256,
    'un fotograma completo también retira las páginas ausentes');
});

test('B1: con dueños y cero clientes se muestrea; la serie no reúne cada 200 ticks', { timeout: 90_000 }, async t => {
  entorno(t, { CARTA_MOTOR_HILOS: '2', CARTA_MOTOR_GPU: '' });
  const dir = mkdtempSync('/tmp/v24-san-muestreo-'), store = new Store(join(dir, 'mundo.sqlite'));
  const muestras = t.mock.method(Muestreador.prototype, 'paso');
  const app = createApp({ store, seed: 7, params: parseParams({ v23: escalon('duenos'), persistencia: { cadaTicks: 10000 } }),
    manual: true, tape: true, origin: 'http://127.0.0.1', password: 'prueba-local' });
  try {
    assert.equal(app.telemetriaMotor?.hilos, 2);
    assert.equal(app.flujo.length, 0);
    const vistasIniciales = app.vistasMotor;
    for (let i = 0; i < 205; i++) await app.stepOnce();
    assert.equal(app.failed, false);
    const ticks = muestras.mock.calls.map(c => c.arguments[0].tick);
    assert.ok(ticks.length >= 3, `muestrea periódicamente sin clientes (${ticks.length})`);
    const muestreador = muestras.mock.calls.at(-1)!.this;
    assert.ok(muestreador instanceof Muestreador);
    assert.ok(muestreador.resumen().comprobaciones > 0, 'ejecuta invariantes reales');
    assert.ok(ticks.length < 10, 'no muestrea/reúne todos los ticks');
    assert.ok(app.vistasMotor - vistasIniciales <= 3, 'la serie no fuerza reunión adicional en tick 200');
    await app.flushTape();
    const db = new DatabaseSync(join(dir, 'cinta', INDICE_CINTA), { readOnly: true });
    try {
      const puntos = db.prepare('SELECT t,sustancias FROM serie ORDER BY t').all();
      assert.ok(puntos.some(p => Number(p.t) >= 200));
      assert.ok(puntos.every(p => Number(p.sustancias) > 0), 'serie inicial y cortes conservan sustancias');
    } finally { db.close(); }
  } finally { await app.close(); store.close(); rmSync(dir, { recursive: true, force: true }); }
});

test('B1: reabrir cinta se difiere hasta terminar un paso que espera al persistidor', { timeout: 60_000 }, async t => {
  entorno(t, { CARTA_MOTOR_HILOS: '2', CARTA_CORTE_TRANSFERIBLE: '1' });
  const dir = mkdtempSync('/tmp/v24-san-reabrir-'), path = join(dir, 'mundo.sqlite'), store = new Store(path);
  const iniciarReal = GrabadorCinta.prototype.iniciar;
  let grabador: GrabadorCinta | undefined;
  const iniciar = t.mock.method(GrabadorCinta.prototype, 'iniciar', function (this: GrabadorCinta) {
    grabador = this; return iniciarReal.call(this);
  });
  const app = createApp({ store, seed: 7, params: parseParams({ v23: escalon('duenos'), persistencia: { cadaTicks: 1 } }),
    manual: true, tape: true, confirmarGuardadoVivo: true, guardadoEnHilo: {},
    turboSaveIntervalMs: 0, origin: 'http://127.0.0.1', password: 'prueba-local' });
  const bloqueo = new DatabaseSync(path);
  try {
    bloqueo.exec('BEGIN IMMEDIATE');
    const paso = app.stepOnce();
    assert.ok(app.guardadoEnBarrera);
    assert.ok(grabador);
    const antes = iniciar.mock.callCount();
    grabador['reabrir']();
    assert.equal(iniciar.mock.callCount(), antes, 'no inicia ni recarga cinta durante el paso');
    bloqueo.exec('COMMIT');
    await paso;
    assert.ok(iniciar.mock.callCount() > antes, 'la reapertura se atiende al finalizar');
    assert.equal(app.failed, false);
  } finally { bloqueo.close(); await app.close(); store.close(); rmSync(dir, { recursive: true, force: true }); }
});
