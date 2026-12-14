/**
 * V35: los Hz publicados son el ritmo real en reloj de pared (`Δticks / Δt`), sin el sesgo de Jensen de la
 * antigua EMA sobre `1000 / dt` (en producción, 17,43 Hz publicados frente a 12,06 Hz netos: +44,5 %).
 * - `MedidorRitmo`: ventana híbrida (240 pasos / 10 s, nunca menos de 2 marcas), robusta ante relojes rotos.
 * - `createApp` en turbo: `/health`, `runtime.tickHz`, `world.performance.tickHz` y `afterStep(simHz)` publican ese valor.
 * - Motor: `motor.hz` sale de la media de la duración del paso (`1000 / E[ms]`), no de `E[1000 / ms]`.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { once } from 'node:events';
import { DatabaseSync } from 'node:sqlite';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { freePort } from './lib/net.js';
import { MedidorRitmo, MAX_PASOS_RITMO, MAX_PASOS_RITMO_TOPE, VENTANA_RITMO_MS } from '../src/server/ritmo.js';
import { INDICE_CINTA } from '../src/server/cinta/catalogo.js';
import { escalon } from '../src/shared/interruptores.js';
import { DEFAULT_PARAMS, parseParams } from '../src/world/params.js';
import { createApp } from '../src/server/app.js';
import { Store } from '../src/server/store.js';
import type { WorldView } from '../src/shared/types.js';
import { anotarRitmoMotor, crearMotor } from '../src/world/motor/coordinador.js';
import { createWorld, type World } from '../src/world/index.js';
import { TICKS_PER_DAY } from '../src/world/mundo/tipos.js';
import type { TelemetriaMotor } from '../src/world/motor/contratos.js';

const password = 'synthetic-test-password-only';

/** Referencia por fuerza bruta: la misma regla de ventana aplicada a la lista completa de marcas. */
function referencia(marcas: readonly number[], maxPasos = MAX_PASOS_RITMO, ventanaMs = VENTANA_RITMO_MS): number {
  let ventana = marcas.slice(-maxPasos);
  const ultima = ventana.at(-1)!;
  while (ventana.length > 2 && ultima - ventana[0]! > ventanaMs) ventana = ventana.slice(1);
  const span = ventana.length > 1 ? ventana.at(-1)! - ventana[0]! : 0;
  return span > 0 ? (ventana.length - 1) * 1000 / span : 0;
}

/** La EMA retirada (`simHz` V21): media de `1000 / dt` con peso 0,2. */
function emaAntigua(marcas: readonly number[]): number {
  let hz = 0;
  for (let i = 1; i < marcas.length; i++) {
    const instantaneo = 1000 / (marcas[i]! - marcas[i - 1]!);
    hz = hz > 0 ? hz * 0.8 + instantaneo * 0.2 : instantaneo;
  }
  return hz;
}

/** Marcas acumuladas desde `inicio` con los intervalos dados. */
function acumular(intervalos: readonly number[], inicio = 1000): number[] {
  const marcas = [inicio];
  for (const dt of intervalos) marcas.push(marcas.at(-1)! + dt);
  return marcas;
}

const sano = (hz: number): boolean => Number.isFinite(hz) && hz >= 0;

test('MedidorRitmo: ritmo constante exacto, y sin dos marcas no afirma nada', () => {
  const m = new MedidorRitmo();
  assert.equal(m.hz(), 0);
  assert.equal(m.registrar(1000), 0, 'una sola marca no tiene intervalo');
  let hz = 0;
  for (let i = 1; i <= 50; i++) hz = m.registrar(1000 + i * 100);
  assert.equal(hz, 10);
  assert.equal(m.hz(), 10);
  // 500 Hz: la ventana se llena por pasos (240 marcas = 0,478 s) y sigue exacta.
  const r = new MedidorRitmo();
  for (let i = 0; i < 1000; i++) hz = r.registrar(i * 2);
  assert.equal(r.cantidad, MAX_PASOS_RITMO);
  assert.equal(hz, 500);
});

test('MedidorRitmo: jitter bimodal 40/120 ms mide 12,5 Hz, nunca los ≈ 16,7 Hz de la media de 1/dt', () => {
  const intervalos = Array.from({ length: 400 }, (_, i) => i % 2 ? 120 : 40);
  const marcas = acumular(intervalos);
  const m = new MedidorRitmo();
  let hz = 0;
  for (const t of marcas) hz = m.registrar(t);
  assert.ok(Math.abs(hz - referencia(marcas)) < 1e-9, `${hz} = referencia ${referencia(marcas)}`);
  assert.ok(Math.abs(hz - 12.5) < 12.5 * 0.01, `${hz} Hz ≈ 12,5 Hz`);
  assert.ok(emaAntigua(marcas) > 15, `la EMA retirada daba ${emaAntigua(marcas).toFixed(2)} Hz (sesgo de Jensen)`);
  // Con la ventana alineada a un número par de intervalos, exacto.
  const par = new MedidorRitmo({ maxPasos: 101, ventanaMs: 1e9 });
  for (const t of marcas) hz = par.registrar(t);
  assert.equal(hz, 12.5);
});

test('MedidorRitmo: picos periódicos de guardado (199 × 78 ms + 1 × 548 ms) dan Δticks / Δt', () => {
  const ciclo = [...Array<number>(199).fill(78), 548];
  const marcas = acumular([...ciclo, ...ciclo, ...ciclo]);
  // Ventana que abarca un ciclo entero: exactamente 200 ticks en 16 070 ms.
  const ancha = new MedidorRitmo({ maxPasos: 201, ventanaMs: 60_000 });
  let hz = 0;
  for (const t of marcas) hz = ancha.registrar(t);
  assert.ok(Math.abs(hz - 200_000 / (199 * 78 + 548)) < 1e-9, `${hz} Hz`);
  // Con la ventana por defecto, en cada instante coincide con la referencia sobre su ventana.
  const m = new MedidorRitmo();
  for (let i = 0; i < marcas.length; i++) {
    hz = m.registrar(marcas[i]!);
    assert.ok(Math.abs(hz - referencia(marcas.slice(0, i + 1))) < 1e-9, `paso ${i}`);
  }
  // Justo tras el guardado, el pico ya baja el ritmo en el mismo paso.
  const antes = new MedidorRitmo(), tras = new MedidorRitmo();
  const hasta = marcas.findIndex((t, i) => i > 0 && t - marcas[i - 1]! === 548);
  assert.ok(hasta > 0);
  for (const t of marcas.slice(0, hasta)) antes.registrar(t);
  for (const t of marcas.slice(0, hasta + 1)) tras.registrar(t);
  assert.ok(tras.hz() < antes.hz(), 'el guardado lento se refleja en su propio tick');
});

test('MedidorRitmo: un paso de más de 10 s conserva 2 marcas y devuelve 1/dt exacto', () => {
  const m = new MedidorRitmo();
  for (let i = 0; i < 20; i++) m.registrar(i * 100);
  const hz = m.registrar(1900 + 15_000);
  assert.equal(m.cantidad, 2);
  assert.equal(hz, 1000 / 15_000);
  assert.equal(m.registrar(1900 + 30_000), 1000 / 15_000);
  assert.equal(m.cantidad, 2);
});

test('MedidorRitmo: tras una ráfaga rápida, una frenada se publica en segundos, no en minutos', () => {
  const m = new MedidorRitmo();
  let t = 0;
  for (let i = 0; i < 5000; i++) m.registrar(t += 2); // 500 Hz
  assert.equal(m.hz(), 500);
  // A 2 Hz: a los 2,5 s ya publica el promedio real de su ventana (≈ 80 Hz, no 500).
  for (let i = 0; i < 5; i++) m.registrar(t += 500);
  assert.ok(m.hz() < 100, `frena en 2,5 s (${m.hz().toFixed(1)} Hz)`);
  for (let i = 0; i < 20; i++) m.registrar(t += 500);
  assert.equal(m.hz(), 2, 'a los 12,5 s ya mide solo el régimen nuevo');
  // Y al revés: de 2 Hz a 500 Hz, 240 pasos rápidos (0,48 s) bastan.
  for (let i = 0; i < 240; i++) m.registrar(t += 2);
  assert.equal(m.hz(), 500);
});

test('MedidorRitmo: reloj no monótono, span 0, NaN/Infinity y reiniciar() nunca publican valores rotos', () => {
  const m = new MedidorRitmo();
  for (let i = 0; i < 10; i++) m.registrar(1000 + i * 100);
  assert.equal(m.hz(), 10);
  for (const roto of [NaN, Infinity, -Infinity]) {
    assert.equal(m.registrar(roto), 10, `${roto} se ignora`);
    assert.equal(m.cantidad, 10);
  }
  // Retroceso: la ventana se reinicia en la marca nueva.
  assert.equal(m.registrar(500), 0);
  assert.equal(m.cantidad, 1);
  assert.equal(m.registrar(600), 10);
  // Span 0: dos marcas iguales no dividen por cero.
  const igual = new MedidorRitmo();
  assert.equal(igual.registrar(42), 0);
  assert.equal(igual.registrar(42), 0);
  assert.equal(igual.registrar(42), 0);
  assert.equal(igual.registrar(242), 15, '3 intervalos en 200 ms');
  // Valores extremos y opciones inválidas.
  const extremo = new MedidorRitmo({ maxPasos: NaN, ventanaMs: -1 });
  assert.equal(extremo.maxPasos, MAX_PASOS_RITMO);
  assert.equal(extremo.ventanaMs, VENTANA_RITMO_MS);
  extremo.registrar(0); assert.ok(sano(extremo.registrar(Number.MIN_VALUE)));
  extremo.registrar(Number.MAX_VALUE); assert.ok(sano(extremo.hz()));
  assert.ok(sano(new MedidorRitmo({ maxPasos: 2 }).registrar(-5)));
  // `maxPasos` fuera de rango cae al defecto en vez de reservar (o intentar reservar) una cola enorme.
  for (const max of [Number.MAX_VALUE, MAX_PASOS_RITMO_TOPE + 1, 1, -3, Infinity])
    assert.equal(new MedidorRitmo({ maxPasos: max }).maxPasos, MAX_PASOS_RITMO, `maxPasos ${max}`);
  assert.equal(new MedidorRitmo({ maxPasos: MAX_PASOS_RITMO_TOPE }).maxPasos, MAX_PASOS_RITMO_TOPE);
  // reiniciar(): el primer paso tras una pausa no se divide por la pausa.
  m.reiniciar();
  assert.equal(m.hz(), 0);
  assert.equal(m.cantidad, 0);
  m.registrar(1_000_000); m.registrar(1_000_080);
  assert.equal(m.hz(), 12.5);
});

test('createApp turbo: /health, runtime.tickHz, world.performance.tickHz y afterStep publican Δticks / Δt real', { timeout: 60_000 }, async t => {
  const dir = mkdtempSync(join(tmpdir(), 'v35-ritmo-hz-'));
  const store = new Store(join(dir, 'world.sqlite'));
  let reloj = 1000, paso = 0;
  // Coste de cada paso, en el reloj inyectado, cargado dentro del guardado (antes de confirmar):
  // bimodal 40/120 ms y un guardado durable de 450 ms extra cada 50 pasos.
  const coste = (n: number): number => (n % 2 ? 120 : 40) + (n % 50 === 49 ? 450 : 0);
  const guardar = store.save.bind(store);
  store.save = ((...args: Parameters<typeof store.save>) => { reloj += coste(paso++); return guardar(...args); }) as typeof store.save;
  const vistos: number[] = [];
  const port = await freePort(), origin = `http://127.0.0.1:${port}`;
  const app = createApp({ store, password, origin, manual: true, turbo: true, tickMs: 0, seed: 42,
    turboSaveIntervalMs: 0, monotonicNow: () => reloj, afterStep: hz => { vistos.push(hz); } });
  t.after(async () => { await app.close(); store.close(); rmSync(dir, { recursive: true, force: true }); });
  app.server.listen(port, '127.0.0.1'); await once(app.server, 'listening');
  paso = 0; // el guardado inicial de `createApp` no es un paso
  const confirmados: number[] = [];
  for (let n = 0; n < 300; n++) {
    await app.stepOnce();
    confirmados.push(reloj);
    assert.equal(app.world.tick, n + 1);
  }
  assert.equal(paso, 300, 'cada paso guardó una vez (turbo con intervalo 0)');
  const esperado = referencia(confirmados);
  const neto = (confirmados.length - 1) * 1000 / (confirmados.at(-1)! - confirmados[0]!);
  const antigua = emaAntigua(confirmados);
  t.diagnostic(`medido ${app.runtime.tickHz.toFixed(3)} Hz, ventana ${esperado.toFixed(3)} Hz, neto ${neto.toFixed(3)} Hz, EMA retirada ${antigua.toFixed(3)} Hz`);
  assert.ok(Math.abs(app.runtime.tickHz - esperado) < 1e-9, 'runtime.tickHz = Δticks / Δt de la ventana');
  assert.ok(Math.abs(app.runtime.tickHz - neto) / neto < 0.05, 'y coincide con el ritmo neto de toda la corrida');
  assert.ok(antigua > neto * 1.2, `la EMA retirada se inflaba (+${((antigua / neto - 1) * 100).toFixed(0)} %)`);
  assert.equal(vistos.length, 300);
  assert.equal(vistos[0], 0, 'el primer paso no afirma un ritmo');
  assert.equal(vistos.at(-1), app.runtime.tickHz, 'afterStep(simHz) recibe el mismo valor');
  for (let i = 1; i < vistos.length; i++) assert.ok(Math.abs(vistos[i]! - referencia(confirmados.slice(0, i + 1))) < 1e-9, `afterStep del paso ${i + 1}`);
  const salud = await (await fetch(origin + '/health')).json() as { ticksPorSegundo: number };
  assert.equal(salud.ticksPorSegundo, app.runtime.tickHz, '/health ticksPorSegundo');
  const login = await fetch(origin + '/api/login', { method: 'POST', headers: { Origin: origin, 'Content-Type': 'application/json' }, body: JSON.stringify({ password }) });
  assert.equal(login.status, 200);
  const cookie = login.headers.get('set-cookie')!.split(';')[0]!;
  const view = await (await fetch(origin + '/api/world', { headers: { Cookie: cookie } })).json() as WorldView;
  assert.equal(view.performance!.tickHz, app.runtime.tickHz, 'world.performance.tickHz');
  assert.equal(view.performance!.tickHzObjetivo, 0);
  // Un guardado lento se ve en su propio tick.
  const antes = app.runtime.tickHz;
  paso = 49; // el siguiente paso carga el guardado de 450 ms
  await app.stepOnce();
  assert.ok(app.runtime.tickHz < antes, `el guardado lento baja el ritmo en su tick (${antes.toFixed(2)} → ${app.runtime.tickHz.toFixed(2)})`);
});

test('MedidorRitmo.proyectar: es lo que daría registrar(), sin tocar la ventana', () => {
  // Generador determinista: pasos de 1 ms a 15 s, con algún retroceso y alguna marca rota.
  let semilla = 12345;
  const azar = (): number => (semilla = (semilla * 1103515245 + 12345) % 2 ** 31) / 2 ** 31;
  for (const opciones of [{}, { maxPasos: 2 }, { maxPasos: 7, ventanaMs: 500 }]) {
    const m = new MedidorRitmo(opciones);
    let t = 1000;
    assert.equal(m.proyectar(t), 0, 'sin marcas no afirma nada');
    for (let i = 0; i < 2000; i++) {
      const r = azar();
      t = r < 0.01 ? t - 50 : r < 0.02 ? NaN : t + (r < 0.05 ? 15_000 * azar() : 1 + 150 * azar());
      const ahora = t;
      const antes = [m.hz(), m.cantidad];
      const proyectado = m.proyectar(ahora);
      assert.deepEqual([m.hz(), m.cantidad], antes, `paso ${i}: proyectar no muta`);
      assert.equal(proyectado, m.registrar(ahora), `paso ${i}: proyectar(${ahora}) = registrar(${ahora})`);
      assert.ok(sano(proyectado));
      if (Number.isNaN(t)) t = 1000 + i * 200;
    }
  }
});

test('createApp: un paso deshecho no cuenta en el ritmo; el siguiente confirmado mide sin él', { timeout: 60_000 }, async t => {
  const store = new Store(':memory:');
  let reloj = 1000;
  const salidas: number[] = [];
  // Sin clon por paso: un fallo a mitad de paso se deshace con el punto de restauración y el mundo sigue sin recargar.
  const app = createApp({ store, password, origin: 'http://127.0.0.1:9', manual: true, tickMs: 100, seed: 51926,
    params: parseParams('motor.clonPorPaso=false', DEFAULT_PARAMS), monotonicNow: () => reloj, onFatalExit: c => { salidas.push(c); } });
  t.after(async () => { await app.close(); store.close(); });
  const confirmados: number[] = [];
  for (let n = 0; n < 10; n++) { reloj += 100; await app.stepOnce(); confirmados.push(reloj); }
  assert.equal(app.runtime.tickHz, 10, '10 pasos consecutivos de 100 ms: 10 Hz');
  const tick = app.world.tick;
  // Intento fallido de 700 ms (no 100): `activate` pide el chunk archivado al anfitrión a mitad de paso.
  mudar(app.world, 40, 40);
  const leer = store.loadChunk.bind(store);
  store.loadChunk = () => { throw new Error('fallo sintético a mitad de paso'); };
  reloj += 700;
  await app.stepOnce();
  store.loadChunk = leer;
  assert.equal(app.failed, false, 'el paso quedó deshecho y el mundo sigue');
  assert.equal(app.world.tick, tick, 'el mundo no avanzó');
  assert.equal(app.salud().recargas, 0, 'deshecho en memoria, sin recargar (no reinicia el ritmo)');
  assert.equal(app.runtime.tickHz, 10, 'el intento no confirmado no publica nada nuevo');
  // El siguiente paso confirmado: 10 intervalos en 1700 ms. Si el intento hubiera entrado, serían 11.
  reloj += 100;
  await app.stepOnce();
  assert.equal(app.world.tick, tick + 1);
  confirmados.push(reloj);
  assert.equal(app.runtime.tickHz, referencia(confirmados));
  assert.equal(app.runtime.tickHz, 10 * 1000 / 1700);
  assert.notEqual(app.runtime.tickHz, referencia([...confirmados.slice(0, -1), reloj - 100, reloj]));
  assert.deepEqual(salidas, []);
});

test('createApp: recargar, arrancar y cerrar ponen a cero el ritmo publicado', { timeout: 60_000 }, async t => {
  const store = new Store(':memory:');
  let reloj = 1000;
  const salidas: number[] = [];
  const app = createApp({ store, password, origin: 'http://127.0.0.1:9', manual: true, turbo: true, tape: false,
    turboSaveIntervalMs: 0, seed: 51926, params: parseParams('', DEFAULT_PARAMS), monotonicNow: () => reloj,
    onFatalExit: c => { salidas.push(c); } });
  t.after(async () => { await app.close(); store.close(); });
  for (let n = 0; n < 6; n++) { reloj += 100; await app.stepOnce(); }
  assert.equal(app.runtime.tickHz, 10);
  // Sin reserva (turbo, guardado en cada paso): el fallo recarga el último guardado. La recarga «tarda» un minuto.
  mudar(app.world, 40, 40);
  const leer = store.loadChunk.bind(store);
  let armado = true;
  store.loadChunk = (key, atTick) => { if (armado) { armado = false; reloj += 60_000; throw new Error('fallo sintético a mitad de paso'); } return leer(key, atTick); };
  await app.stepOnce();
  assert.equal(app.salud().recargas, 1, 'recargó desde el guardado');
  assert.equal(app.runtime.tickHz, 0, 'runtime.tickHz no arrastra el Hz del mundo descartado');
  assert.equal(app.salud().ticksPorSegundo, 0, '/health tampoco');
  reloj += 100; await app.stepOnce();
  assert.equal(app.runtime.tickHz, 0, 'el primer paso tras la recarga no afirma un ritmo');
  reloj += 100; await app.stepOnce();
  assert.equal(app.runtime.tickHz, 10, 'y el segundo no se divide por el minuto de la recarga');
  // start(): de parado a en marcha, el ritmo empieza de cero.
  app.start();
  assert.equal(app.runtime.tickHz, 0, 'start() reinicia el ritmo');
  await app.close();
  assert.equal(app.runtime.tickHz, 0, 'close() deja el ritmo a cero');
  assert.equal(app.salud().ticksPorSegundo, 0);
  assert.deepEqual(salidas, []);
});

test('cinta binaria real: la fila del tick N graba el ritmo hasta su corte (con los guardados anteriores), y /health el guardado de N en N', { timeout: 120_000 }, async t => {
  // Contrato (app.ts, `fuenteFotograma`): el fotograma N se corta dentro de `motor.paso()`, antes de `store.save(N)`.
  // - `runtime.tickHz` / `/health` reflejan el guardado síncrono de N en el propio tick N.
  // - La serie binaria graba el ritmo exacto hasta el corte de N: absorbe los guardados de N−1 y anteriores (sin el
  //   tick de retraso del antiguo `simHz`) y deja el guardado de N para el fotograma siguiente.
  // Determinismo: tras cada paso se vacía la cinta (`flushTape`). Así nunca hay atraso que duplique la cadencia
  // (`ajustarCadencia`) ni falta de créditos: se intenta un corte cada 4 ticks desde el tick 1 (1, 5, …, 197, 201) y
  // la serie, que graba una fila cada 200 ticks, cae en el tick 201.
  const dir = mkdtempSync(join(tmpdir(), 'v35-ritmo-cinta-'));
  const store = new Store(join(dir, 'mundo.sqlite'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  let reloj = 1000;
  /** Tiempo de pared que el paso `n` pasa antes del corte de su fotograma: crece estrictamente entre 190 y 320. */
  const antesDelCorte = (n: number): number => n >= 190 && n <= 320 ? 50 + (n - 189) * 40 : 50;
  const GUARDADO_LENTO_MS = 450;
  const esLento = (tick: number): boolean => tick >= 180 && tick <= 320;
  const lentos: number[] = [];
  let midiendo = true; // el guardado final de `close()` no es un paso
  // Se guarda en cada tick (`cadaTicks=1`); entre 180 y 320 cada guardado, tras el corte y dentro del paso, cuesta 450 ms.
  const guardar = store.guardarConEntradas.bind(store);
  store.guardarConEntradas = ((...args: Parameters<typeof store.guardarConEntradas>) => {
    const tick = (args[0] as { world: World }).world.tick;
    if (midiendo && esLento(tick)) { reloj += GUARDADO_LENTO_MS; lentos.push(tick); }
    return guardar(...args);
  }) as typeof store.guardarConEntradas;
  const app = createApp({ store, params: parseParams({ v23: escalon('fotograma'), persistencia: { cadaTicks: 1 } }), seed: 7,
    origin: 'http://127.0.0.1', manual: true, tape: true, turbo: true, turboSaveIntervalMs: 0, password: 'fotograma-laboratorio',
    monotonicNow: () => reloj });
  const confirmados: number[] = [], publicados: number[] = [];
  try {
    for (let n = 1; n <= 320; n++) {
      reloj += antesDelCorte(n);
      await app.stepOnce();
      assert.equal(app.world.tick, n);
      confirmados.push(reloj); publicados.push(app.runtime.tickHz);
      await app.flushTape();
    }
  } finally { midiendo = false; await app.close(); store.close(); }
  assert.deepEqual(lentos, Array.from({ length: 141 }, (_, i) => 180 + i), 'un guardado lento en cada tick de 180 a 320');
  // /health y runtime: el guardado lento de N se ve en el propio tick N.
  for (const n of [200, 201, 320]) {
    assert.equal(publicados[n - 1], referencia(confirmados.slice(0, n)), `runtime.tickHz del tick ${n}`);
    assert.ok(publicados[n - 1]! < referencia([...confirmados.slice(0, n - 1), confirmados[n - 1]! - GUARDADO_LENTO_MS]),
      `el guardado lento del tick ${n} baja el ritmo publicado en ese mismo tick`);
  }
  const db = new DatabaseSync(join(dir, 'cinta', INDICE_CINTA), { readOnly: true });
  let filas: { t: number; hz: number }[];
  try { filas = db.prepare('SELECT t, hz FROM serie ORDER BY epoca, t').all() as { t: number; hz: number }[]; }
  finally { db.close(); }
  t.diagnostic(`serie: ${filas.map(f => `${f.t}:${f.hz.toFixed(4)}`).join(' ')}`);
  assert.deepEqual(filas.map(f => f.t), [0, 201], 'la fila de la serie cae, de forma determinista, en el tick 201');
  const n = 201, hz = filas[1]!.hz;
  // Corte del fotograma N: tras el paso N−1 confirmado (con su guardado) y lo que N lleva antes de cortar.
  const corte = confirmados[n - 2]! + antesDelCorte(n);
  assert.equal(hz, referencia([...confirmados.slice(0, n - 1), corte]), 'ritmo exacto hasta el corte de N');
  // Absorbe el guardado lento de N−1 = 200: sin él, todas las marcas desde el tick 200 llegarían 450 ms antes.
  const sinGuardado200 = [...confirmados.slice(0, n - 2), confirmados[n - 2]! - GUARDADO_LENTO_MS, corte - GUARDADO_LENTO_MS];
  assert.ok(hz < referencia(sinGuardado200), 'la fila del tick 201 ya absorbe el guardado lento del tick 200');
  // No hereda el Hz del tick N−1 (el retraso del antiguo `simHz`).
  assert.notEqual(hz, publicados[n - 2], 'no graba el Hz del tick 200');
  // El guardado de N queda para el fotograma siguiente: /health lo ve ya en N (más lento que la fila).
  assert.ok(publicados[n - 1]! < hz, 'el guardado del propio tick 201 lo refleja /health en 201, la cinta después');
});

test('motor real: hz = 1000 / EMA(ms del paso); cargar otro tick o época lo olvida; la misma época y tick lo conserva', t => {
  // Reloj de `performance.now()` controlado: la primera lectura de cada paso (su inicio) devuelve `reloj`
  // y todas las siguientes `reloj + dur`, así que el motor mide exactamente `dur` por paso.
  let reloj = 0, dur = 0, armado = false;
  t.mock.method(performance, 'now', () => {
    if (armado) { armado = false; const inicio = reloj; reloj += dur; return inicio; }
    return reloj;
  });
  const mundo = createWorld(42);
  const motor = crearMotor(mundo, { hilos: 1, gpu: [], decisionGpu: 'siempre', verificar: false, semilla: 42 });
  const paso = (ms: number): void => { dur = ms; armado = true; motor.paso([]); };
  try {
    const duraciones = Array.from({ length: 400 }, (_, i) => i % 2 ? 120 : 40);
    let media = 0;
    const ref = { hz: 0, diasPorMinuto: 0 } as TelemetriaMotor;
    for (const ms of duraciones) { paso(ms); media = anotarRitmoMotor(ref, media, ms); }
    const tel = motor.telemetria();
    assert.equal(tel.hz, ref.hz, 'el motor real aplica la fórmula nueva');
    assert.ok(Math.abs(tel.hz - 12.5) < 12.5 * 0.02, `${tel.hz} Hz ≈ 12,5 Hz`);
    // La fórmula retirada (EMA de 1000/ms) daba ≈ 16,7 Hz con estas mismas duraciones.
    let antigua = 0;
    for (const ms of duraciones) antigua = antigua === 0 ? 1000 / ms : antigua + 0.05 * (1000 / ms - antigua);
    assert.ok(antigua > 15 && tel.hz < 13, `antes ${antigua.toFixed(2)} Hz, ahora ${tel.hz.toFixed(2)} Hz`);
    assert.equal(tel.diasPorMinuto, tel.hz * 60 / TICKS_PER_DAY);
    assert.equal(tel.tick, 400);
    // Adopción en vivo: misma época y mismo tick conservan la media.
    motor.cargar({ world: mundo, materia: null }, 0);
    assert.equal(motor.telemetria().hz, ref.hz);
    // Otra época (u otro tick): el ritmo del mundo descartado se olvida.
    const otro = createWorld(43);
    motor.cargar({ world: otro, materia: null }, 1);
    assert.deepEqual([motor.telemetria().hz, motor.telemetria().diasPorMinuto, motor.telemetria().tick], [0, 0, otro.tick]);
    paso(200);
    assert.equal(motor.telemetria().hz, 5, 'el primer paso tras cargar siembra la media: 1000 / 200 ms');
    // Mismo tick y otra época también olvida.
    motor.cargar({ world: otro, materia: null }, 2);
    assert.equal(motor.telemetria().hz, 0);
  } finally { void motor.cerrar(); }
  // Acumulador corrupto: no queda envenenado.
  for (const roto of [NaN, Infinity, -Infinity, -5, 0]) {
    const tel = { hz: 0, diasPorMinuto: 0 } as TelemetriaMotor;
    assert.equal(anotarRitmoMotor(tel, roto, 80), 80, `acumulador ${roto}`);
    assert.equal(tel.hz, 12.5);
  }
  const tel = { hz: 0, diasPorMinuto: 0 } as TelemetriaMotor;
  assert.equal(anotarRitmoMotor(tel, NaN, NaN), 0);
  assert.equal(tel.hz, 0);
  assert.equal(anotarRitmoMotor(tel, 80, -1), 80, 'una duración rota no mueve una media sana');
  assert.equal(tel.hz, 12.5);
});

/** Lleva a todos los habitantes a un chunk vecino: el paso siguiente pide terreno archivado al anfitrión. */
function mudar(world: World, dx: number, dy: number): void {
  for (const person of world.people) { person.x += dx; person.y += dy; person.target = { x: person.x, y: person.y }; }
}
