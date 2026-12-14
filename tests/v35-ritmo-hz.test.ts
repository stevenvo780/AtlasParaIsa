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
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { freePort } from './lib/net.js';
import { MedidorRitmo, MAX_PASOS_RITMO, VENTANA_RITMO_MS } from '../src/server/ritmo.js';
import { createApp } from '../src/server/app.js';
import { Store } from '../src/server/store.js';
import type { WorldView } from '../src/shared/types.js';
import { anotarRitmoMotor, crearMotor } from '../src/world/motor/coordinador.js';
import { createWorld } from '../src/world/index.js';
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

test('createApp: un paso que no llega a confirmarse no cuenta en el ritmo; stepOnce sigue midiendo pasos consecutivos', { timeout: 60_000 }, async t => {
  const dir = mkdtempSync(join(tmpdir(), 'v35-ritmo-hz-'));
  const store = new Store(join(dir, 'world.sqlite'));
  let reloj = 1000, fallar = false;
  const guardar = store.save.bind(store);
  store.save = ((...args: Parameters<typeof store.save>) => {
    reloj += 100;
    if (fallar) { fallar = false; throw new Error('fallo sintético de guardado'); }
    return guardar(...args);
  }) as typeof store.save;
  const app = createApp({ store, password, origin: 'http://127.0.0.1:9', manual: true, tickMs: 100, seed: 42, monotonicNow: () => reloj,
    onFatalExit: () => undefined });
  t.after(async () => { await app.close(); store.close(); rmSync(dir, { recursive: true, force: true }); });
  for (let n = 0; n < 10; n++) await app.stepOnce();
  assert.equal(app.runtime.tickHz, 10, '10 pasos de 100 ms: 10 Hz');
  const tick = app.world.tick;
  fallar = true;
  await app.stepOnce();
  // El guardado del paso falló: el mundo queda en pausa protectora y el paso nunca se confirmó.
  assert.equal(app.failed, true);
  assert.ok(app.world.tick <= tick + 1);
  assert.equal(app.runtime.tickHz, 10, 'el paso que no se confirmó no se anotó en el ritmo');
});

test('motor: hz sale de la media de la duración del paso, sin sesgo de Jensen, y es finito con el motor real', () => {
  const t = { hz: 0, diasPorMinuto: 0 } as TelemetriaMotor;
  let media = 0;
  for (let i = 0; i < 2000; i++) media = anotarRitmoMotor(t, media, i % 2 ? 120 : 40);
  assert.ok(Math.abs(t.hz - 12.5) < 12.5 * 0.02, `${t.hz} Hz ≈ 12,5 Hz (la media de 1000/ms daba ≈ 16,7)`);
  assert.equal(t.diasPorMinuto, t.hz * 60 / TICKS_PER_DAY);
  // Entradas rotas no rompen la media.
  const previa = media;
  for (const roto of [NaN, Infinity, -1]) assert.equal(anotarRitmoMotor(t, media, roto), previa);
  assert.ok(Number.isFinite(t.hz) && t.hz > 0);
  // Duración 0: acotada a 1 µs, nunca Infinity.
  const cero = { hz: 0, diasPorMinuto: 0 } as TelemetriaMotor;
  anotarRitmoMotor(cero, 0, 0);
  assert.equal(cero.hz, 1e6);
  // Motor real de un dueño.
  const motor = crearMotor(createWorld(42), { hilos: 1, gpu: [], decisionGpu: 'siempre', verificar: false, semilla: 42 });
  try {
    for (let i = 0; i < 5; i++) motor.paso([]);
    const tel = motor.telemetria();
    assert.ok(Number.isFinite(tel.hz) && tel.hz > 0, `motor.hz = ${tel.hz}`);
    assert.equal(tel.diasPorMinuto, tel.hz * 60 / TICKS_PER_DAY);
  } finally { void motor.cerrar(); }
});
