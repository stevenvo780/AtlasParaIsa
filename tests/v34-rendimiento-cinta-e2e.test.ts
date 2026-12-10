/**
 * V34 · Cierre de la revisión cruzada, en Chromium con la cinta activa (servidor sustituido por respuestas con la forma de los contratos):
 *  · Proyección en Borde vivo = lectura actual de `/api/world` (no la del fotograma de la cinta), y desaparece si no hay lectura.
 *  · El menú `⋯` del DVR y Rendimiento comparten el sondeo de `/api/cinta/meta`: lectura al abrir, refresco mientras alguno esté abierto y
 *    visible, y silencio al cerrar ambos (aunque llegue la cabeza de la cinta por el socket cada segundo, como en producción).
 *  · Mensajes Divinos de Vida: el conjunto completo de la última lectura de `/api/whispers`, sin unir con muestras anteriores, y un aviso si falla.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { chromium, expect, type Browser, type Page } from '@playwright/test';
import { createBrowserTestServer as createServer } from './lib/vite.js';
import { createWorld, projectWorld } from '../src/world/index.js';
import type { WorldView } from '../src/shared/types.js';
import type { CintaMeta, ChunkResp } from '../src/shared/cinta.js';
import type { DivineWhisper } from '../src/shared/worldmap.js';

const MiB = 1048576;
let server: Awaited<ReturnType<typeof createServer>> | undefined, browser: Browser | undefined, url = '';
const temporizadores: ReturnType<typeof setInterval>[] = [];
test.before(async () => {
  if (!existsSync(chromium.executablePath())) return;
  server = await createServer(); await server.listen(); url = server.resolvedUrls!.local[0]!;
  browser = await chromium.launch({ headless: true });
});
test.after(async () => { for (const timer of temporizadores) clearInterval(timer); await browser?.close(); await server?.close(); });

const meta = (bytes: number, t1 = 4800): CintaMeta => ({ version: 3, estado: 'ok', epoca: 0, t0: 0, t1, hz: 20, bytes, topeBytes: 50 * 1024 ** 3,
  niveles: [{ nivel: 0, paso: 1, t0: 0, t1, bytes: Math.floor(bytes * .8), fotogramas: t1 + 1 }], bifurcaciones: [], lagunas: [], serie: [],
  paginasDormidas: 3, formatoColumnar: false, bloqueL0: 16, cuantizada: true });

interface Cinta { page: Page; errores: string[]; metas: number[]; world: { proyeccion: number; lecturas: number }; fotograma: { proyeccion: number }; bytes: { actual: number }; whispers: { respuesta: DivineWhisper[] | 'fallo'; lecturas: number } }
async function abrirConCinta(b: Browser, ancho = 1440, alto = 900): Promise<Cinta> {
  const page = await (await b.newContext({ viewport: { width: ancho, height: alto }, reducedMotion: 'reduce' })).newPage();
  const base = projectWorld(createWorld(51926));
  const c: Cinta = { page, errores: [], metas: [], world: { proyeccion: 1.68, lecturas: 0 }, fotograma: { proyeccion: 21.06 }, bytes: { actual: 64.2 * MiB }, whispers: { respuesta: 'fallo', lecturas: 0 } };
  const vista = (tick: number, projectionMs: number): WorldView => ({ ...structuredClone(base), tick, sequence: tick,
    performance: { stepMs: 2.1, p95StepMs: 3.4, projectionMs, snapshotBytes: 4096, activeTiles: 1200, processRssMiB: 300, tickHz: 20, tickHzObjetivo: 20, fases: {} as never, fraccionSerial: .2 } });
  await page.addInitScript('window.__name = f => f'); // tsx envuelve las flechas con nombre en `__name`, que no existe en la página
  page.on('pageerror', e => c.errores.push(e.message));
  await page.route('**/api/session', r => r.fulfill({ json: { authenticated: true, tapeEnabled: true } }));
  // `/api/world` = la lectura ACTUAL de la pasarela; el fotograma de la cinta trae la proyección de cuando se grabó (21,06 ms).
  await page.route('**/api/world**', r => { c.world.lecturas++; return r.fulfill({ json: vista(4800, c.world.proyeccion) }); });
  await page.route('**/api/cinta/meta**', r => { c.metas.push(Date.now()); return r.fulfill({ json: meta(c.bytes.actual) }); });
  await page.route('**/api/cinta/chunk**', r => {
    const t = Number(new URL(r.request().url()).searchParams.get('t') ?? 4800);
    const resp: ChunkResp = { nivel: 0, paso: 1, epoca: 0, t0: 0, t1: 4800, hayMas: false, baseFrame: { ...vista(Math.min(t, 4800), c.fotograma.proyeccion), whispers: [susurro('viejo', 'latent')] }, deltas: [] };
    return r.fulfill({ json: resp });
  });
  await page.route('**/api/cinta/marcador**', r => r.fulfill({ status: 404, body: 'no' }));
  await page.route('**/api/directory', r => r.fulfill({ json: { tick: 4800, day: 3, totalPeople: 0, totalAnimals: 0, totalTameAnimals: 0, totalStructures: 0, totalPolyominoes: 0, people: [], communities: [], structures: [], herds: [] } }));
  await page.route('**/api/whispers', r => { c.whispers.lecturas++; return c.whispers.respuesta === 'fallo' ? r.fulfill({ status: 500, body: 'no' }) : r.fulfill({ json: { tick: 4800 + c.whispers.lecturas, whispers: c.whispers.respuesta } }); });
  await page.route('**/api/motor', r => r.fulfill({ status: 404, body: 'no' }));
  await page.route('**/health', r => r.fulfill({ json: { estado: 'ok', tick: 4800, ticksPorSegundo: 20, gpu: [], recargas: 0, segundosDesdeUltimoPaso: .1, ultimoGuardado: Date.now() - 5000, ultimoTickGuardado: 4759, ultimoGuardadoMs: 12.5 } }));
  // Como en producción, la cabeza de la cinta llega por el socket cada segundo: el respaldo HTTP de la meta (15 s) no se dispara.
  await page.routeWebSocket(/\/ws(\?.*)?$/, ws => { const timer = setInterval(() => { try { ws.send(JSON.stringify({ type: 'cintaCabeza', epoca: 0, t0: 0, t1: 4800, hz: 20, estado: 'ok' })); } catch { /* cerrado */ } }, 1000); temporizadores.push(timer); ws.onClose(() => clearInterval(timer)); ws.onMessage(() => undefined); });
  await page.goto(url);
  if (await page.locator('#letter-dialog').isVisible()) await page.getByRole('button', { name: 'Entrar al mundo' }).click();
  await expect(page.locator('#dvr-bar [data-dvr-mas]')).toBeVisible({ timeout: 20_000 });
  // Borde vivo: la cinta arranca mirando el pasado; el botón «Borde vivo» confirma el presente.
  await page.locator('#dvr-bar [data-dvr-live]').click();
  await expect(page.locator('[data-modo-banda]').first()).toContainText('En vivo', { timeout: 15_000 });
  return c;
}
const susurro = (id: string, status: DivineWhisper['status']): DivineWhisper => ({ id, createdTick: 10, createdDay: 1, personId: null, intent: 'explore', x: 3, y: 4, note: `Nota ${id}`, status });
const abrirRendimiento = async (page: Page): Promise<void> => {
  if (await page.locator('#stats-drawer').isHidden()) await page.locator('#stats-toggle').click();
  await page.locator('#stats-tab-performance').click();
  await expect(page.locator('#stats-tab-performance')).toHaveAttribute('aria-selected', 'true');
};

/** Espera a que `condicion` se cumpla (sondeo corto); falla con `mensaje` si no ocurre en `ms`. */
async function hasta(condicion: () => Promise<boolean> | boolean, ms: number, mensaje: string): Promise<void> {
  const limite = Date.now() + ms;
  while (Date.now() < limite) { if (await condicion()) return; await new Promise(r => setTimeout(r, 150)); }
  assert.fail(mensaje);
}
const ocultarPagina = (page: Page, oculta: boolean): Promise<void> => page.evaluate(oculta => {
  Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => oculta ? 'hidden' : 'visible' });
  Object.defineProperty(document, 'hidden', { configurable: true, get: () => oculta });
  document.dispatchEvent(new Event('visibilitychange'));
}, oculta);

test('Proyección: en Borde vivo sale de una lectura actual de /api/world (acotada); en Historia es la del fotograma, rotulada; un 0 no se pinta', { timeout: 120_000 }, async t => {
  if (!browser) { t.skip('Chromium ausente'); return; }
  const c = await abrirConCinta(browser), { page } = c;
  const proyeccion = page.locator('[data-metrica="proyeccion"]');
  const consultas: string[] = [];
  page.on('request', r => { if (r.url().includes('/api/world')) consultas.push(r.url()); });
  await abrirRendimiento(page);
  await expect(proyeccion.locator('strong')).toHaveText('1,68 ms', { timeout: 8000 });
  // Sin ceros de arranque ni guiones en «Este navegador» (el 0 FPS inicial no es una medida) y «Recargas» una sola vez en toda la pantalla.
  await expect(page.locator('[data-navegador]')).not.toContainText('—');
  await expect(page.locator('[data-navegador]')).not.toContainText(/(^|\D)0 FPS/);
  await expect(page.locator('[data-metrica="recargas"]')).toHaveCount(1);
  await expect(page.locator('#panel-salud [data-metrica="recargas"]')).toHaveCount(1);
  await expect(page.locator('[data-motor-recargas]')).toHaveCount(0);
  await expect(proyeccion).toHaveAttribute('data-fuente', 'api.world.performance.projectionMs');
  await expect(page.locator('[data-panel-servidor]')).not.toContainText('21,06');
  assert.ok(consultas.length >= 1 && consultas.every(u => { const q = new URL(u).searchParams; return Number(q.get('width')) <= 32 && Number(q.get('height')) <= 24; }), `la lectura viva pide una vista acotada: ${consultas.join(' ')}`);
  // La medición sigue a la pasarela, no se queda congelada en la primera.
  c.world.proyeccion = 0.57;
  await expect(proyeccion.locator('strong')).toHaveText('0,57 ms', { timeout: 9000 });
  // Sin lectura válida (0, el contador inicial) no se pinta ni la vieja ni un cero.
  c.world.proyeccion = 0;
  await expect(proyeccion).toHaveCount(0, { timeout: 25_000 });
  // Historia: un paso atrás sale del presente; ahora es la medida del fotograma, rotulada así, y ya no se sondea /api/world.
  c.world.proyeccion = 1.68;
  await page.locator('#dvr-bar [data-dvr-mas]').click(); await page.locator('#dvr-bar [data-dvr-step="-1"]').click();
  await expect(page.locator('[data-modo-banda]').first()).toContainText('Historia', { timeout: 10_000 });
  await expect(proyeccion).toContainText('Proyección (fotograma histórico)', { timeout: 8000 });
  await expect(proyeccion.locator('strong')).toHaveText('21,06 ms');
  await expect(proyeccion).toHaveAttribute('data-fuente', 'world.performance.projectionMs');
  const antes = consultas.length;
  await page.waitForTimeout(6500);
  assert.equal(consultas.length, antes, 'en Historia no se sondea /api/world');
  // Un fotograma histórico con 0 (centinela) omite la medición.
  c.fotograma.proyeccion = 0;
  await page.locator('#dvr-bar [data-dvr-step="-1"]').click();
  await expect(proyeccion).toHaveCount(0, { timeout: 8000 });
  assert.deepEqual(c.errores, []); await page.context().close();
});

test('Cinta: Rendimiento y el menú ⋯ comparten el sondeo de /api/cinta/meta (al abrir, mientras estén abiertos y visibles, y se detiene al cerrar)', { timeout: 240_000 }, async t => {
  if (!browser) { t.skip('Chromium ausente'); return; }
  const c = await abrirConCinta(browser), { page } = c;
  const tamano = page.locator('#dvr-popover [data-cinta-tamano]'), tamanoRend = page.locator('[data-panel-cinta] [data-cinta-tamano]');
  // 1 · Nada abierto: la cabeza llega por el socket cada segundo y nadie lee la meta.
  const reposo = c.metas.length;
  await page.waitForTimeout(4000);
  assert.equal(c.metas.length, reposo, 'sin Rendimiento ni ⋯ abiertos no se lee la meta');
  // 2 · El menú ⋯: lectura inmediata al abrir (la del arranque decía 64,2 MiB; el disco ya va por 89,3).
  c.bytes.actual = 89.3 * MiB;
  await page.locator('#dvr-bar [data-dvr-mas]').click();
  await expect(tamano).toContainText('89,3 MiB', { timeout: 4000 });
  assert.equal(c.metas.length, reposo + 1, 'una lectura al abrir ⋯');
  // 3 · Con ⋯ abierto, la meta se refresca sola (no se queda en la que había al abrir).
  c.bytes.actual = 130 * MiB;
  await expect(tamano).toContainText('130 MiB', { timeout: 20_000 });
  // 4 · Cerrar ⋯ y abrir Rendimiento: otra vez lectura inmediata y refresco con la firma completa (no solo `bytes`).
  await page.keyboard.press('Escape');
  await expect(page.locator('#dvr-popover')).toBeHidden();
  c.bytes.actual = 140 * MiB;
  await abrirRendimiento(page);
  await expect(tamanoRend).toContainText('140 MiB', { timeout: 4000 });
  c.bytes.actual = 150 * MiB;
  await expect(tamanoRend).toContainText('150 MiB', { timeout: 20_000 });
  // 5 · Con la página oculta no se lee nada; al volver a verse, la lectura es inmediata.
  await ocultarPagina(page, true);
  const antesOculta = c.metas.length;
  c.bytes.actual = 160 * MiB;
  await page.waitForTimeout(17_000);
  assert.equal(c.metas.length, antesOculta, 'oculta: ningún GET de la meta');
  await ocultarPagina(page, false);
  await expect(tamanoRend).toContainText('160 MiB', { timeout: 4000 });
  // 6 · Cerrados Rendimiento y ⋯, el sondeo se detiene.
  await page.locator('#stats-drawer [data-close="stats"]').click();
  await expect(page.locator('#stats-drawer')).toBeHidden();
  const alCerrar = c.metas.length;
  await page.waitForTimeout(17_000);
  assert.equal(c.metas.length, alCerrar, 'con ambos cerrados no se lee la meta');
  assert.deepEqual(c.errores, []); await page.context().close();
});

test('Vida: Mensajes Divinos muestra la última lectura completa de /api/whispers (sin unir con otras muestras) y avisa si falla', { timeout: 120_000 }, async t => {
  if (!browser) { t.skip('Chromium ausente'); return; }
  const c = await abrirConCinta(browser), { page } = c;
  await page.locator('#stats-toggle').click(); await page.locator('#stats-tab-life').click();
  const bloque = page.locator('#stats-content');
  // La primera lectura falla: aviso de fallo y reintento (no «Cargando…» eterno ni datos del fotograma mezclados).
  await expect(bloque).toContainText('No se pudo leer el registro de mensajes divinos', { timeout: 10_000 });
  await expect(bloque).not.toContainText('Registro recibido');
  // Lectura completa: tres mensajes. El fotograma de la cinta trae un «viejo» latente que NO debe sumarse.
  c.whispers.respuesta = [susurro('a', 'latent'), susurro('b', 'heard'), susurro('c', 'fulfilled')];
  await expect(bloque).toContainText('Registro recibido: 3 mensajes (leído en el paso', { timeout: 10_000 });
  await expect(bloque.locator('[data-fuente="whispers.latent"] strong')).toHaveText('1');
  await expect(bloque.locator('[data-fuente="whispers.heard"] strong')).toHaveText('1');
  await expect(bloque.locator('[data-fuente="whispers.fulfilled"] strong')).toHaveText('1');
  await expect(bloque.locator('[data-whisper="viejo"]')).toHaveCount(0);
  // Otra lectura: `a` ya se cumplió y `b` y `c` salieron de la ventana. Se muestra SOLO esa lectura, no la unión por id con la anterior.
  c.whispers.respuesta = [susurro('a', 'fulfilled')];
  await expect(bloque).toContainText('Registro recibido: 1 mensaje (leído en el paso', { timeout: 10_000 });
  await expect(bloque.locator('[data-fuente="whispers.latent"] strong')).toHaveText('0');
  await expect(bloque.locator('[data-fuente="whispers.heard"] strong')).toHaveText('0');
  await expect(bloque.locator('[data-fuente="whispers.fulfilled"] strong')).toHaveText('1');
  // Si una lectura posterior falla, se conserva la última válida entera y se dice.
  c.whispers.respuesta = 'fallo';
  await expect(bloque).toContainText('La última lectura falló: se muestra la anterior', { timeout: 10_000 });
  await expect(bloque.locator('[data-fuente="whispers.fulfilled"] strong')).toHaveText('1');
  assert.deepEqual(c.errores, []); await page.context().close();
});
