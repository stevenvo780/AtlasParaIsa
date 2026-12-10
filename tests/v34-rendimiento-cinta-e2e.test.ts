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

interface Cinta { page: Page; errores: string[]; metas: number[]; world: { proyeccion: number; lecturas: number; fallo: boolean }; metaRetenida: { activa: boolean }; fotograma: { proyeccion: number }; bytes: { actual: number }; whispers: { respuesta: DivineWhisper[] | 'fallo'; lecturas: number; retener: Promise<void> | null } }
async function abrirConCinta(b: Browser, ancho = 1440, alto = 900): Promise<Cinta> {
  const page = await (await b.newContext({ viewport: { width: ancho, height: alto }, reducedMotion: 'reduce' })).newPage();
  const base = projectWorld(createWorld(51926));
  const c: Cinta = { page, errores: [], metas: [], world: { proyeccion: 1.68, lecturas: 0, fallo: false }, metaRetenida: { activa: false }, fotograma: { proyeccion: 21.06 }, bytes: { actual: 64.2 * MiB }, whispers: { respuesta: 'fallo', lecturas: 0, retener: null } };
  const vista = (tick: number, projectionMs: number): WorldView => ({ ...structuredClone(base), tick, sequence: tick,
    performance: { stepMs: 2.1, p95StepMs: 3.4, projectionMs, snapshotBytes: 4096, activeTiles: 1200, processRssMiB: 300, tickHz: 20, tickHzObjetivo: 20, fases: {} as never, fraccionSerial: .2 } });
  await page.addInitScript('window.__name = f => f'); // tsx envuelve las flechas con nombre en `__name`, que no existe en la página
  // Registra cada `fetch` de la meta con su señal: así se ve si el desmontaje la aborta DE VERDAD (la señal que recibe `fetch`, no un flag interno).
  await page.addInitScript(`window.__metaFetch = []; const f0 = window.fetch.bind(window); window.fetch = (input, init) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    if (url.includes('/api/cinta/meta') && init && init.signal) { const e = { abortada: false }; init.signal.addEventListener('abort', () => { e.abortada = true; }); window.__metaFetch.push(e); }
    return f0(input, init);
  };`);
  page.on('pageerror', e => c.errores.push(e.message));
  await page.route('**/api/session', r => r.fulfill({ json: { authenticated: true, tapeEnabled: true } }));
  // `/api/world` = la lectura ACTUAL de la pasarela; el fotograma de la cinta trae la proyección de cuando se grabó (21,06 ms).
  await page.route('**/api/world**', r => { c.world.lecturas++; return c.world.fallo ? r.fulfill({ status: 503, body: 'no' }) : r.fulfill({ json: vista(4800, c.world.proyeccion) }); });
  await page.route('**/api/cinta/meta**', r => { c.metas.push(Date.now()); return c.metaRetenida.activa ? undefined : r.fulfill({ json: meta(c.bytes.actual) }); }); // retenida: la petición queda en vuelo
  await page.route('**/api/cinta/chunk**', r => {
    const t = Number(new URL(r.request().url()).searchParams.get('t') ?? 4800);
    const resp: ChunkResp = { nivel: 0, paso: 1, epoca: 0, t0: 0, t1: 4800, hayMas: false, baseFrame: { ...vista(Math.min(t, 4800), c.fotograma.proyeccion), whispers: [susurro('viejo', 'latent')] }, deltas: [] };
    return r.fulfill({ json: resp });
  });
  await page.route('**/api/cinta/marcador**', r => r.fulfill({ status: 404, body: 'no' }));
  await page.route('**/api/directory', r => r.fulfill({ json: { tick: 4800, day: 3, totalPeople: 0, totalAnimals: 0, totalTameAnimals: 0, totalStructures: 0, totalPolyominoes: 0, people: [], communities: [], structures: [], herds: [] } }));
  await page.route('**/api/whispers', async r => { c.whispers.lecturas++; if (c.whispers.retener) await c.whispers.retener; return c.whispers.respuesta === 'fallo' ? r.fulfill({ status: 500, body: 'no' }) : r.fulfill({ json: { tick: 4800 + c.whispers.lecturas, whispers: c.whispers.respuesta } }); });
  await page.route('**/api/logout', r => r.fulfill({ json: { ok: true } }));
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

test('Proyección: un 503 de /api/world invalida y repinta Rendimiento (sin tarjeta vencida colgada) y una medida sub-resolución dice «<0,1 ms», nunca «0 ms»', { timeout: 120_000 }, async t => {
  if (!browser) { t.skip('Chromium ausente'); return; }
  const c = await abrirConCinta(browser), { page } = c;
  const proyeccion = page.locator('[data-metrica="proyeccion"]');
  await abrirRendimiento(page);
  await expect(proyeccion.locator('strong')).toHaveText('1,68 ms', { timeout: 8000 });
  // Sub-resolución: 0,001 ms es una medida real (> 0) que dos decimales redondearían a «0 ms».
  c.world.proyeccion = 0.001;
  await expect(proyeccion.locator('strong')).toHaveText('<0,1 ms', { timeout: 9000 });
  await expect(proyeccion.locator('strong')).not.toHaveText(/^0 ms$/);
  // El servidor devuelve 503: la tarjeta se retira (se invalida Y se repinta) aunque ninguna otra fuente haya cambiado.
  c.world.proyeccion = 1.68; c.world.fallo = true;
  await expect(proyeccion).toHaveCount(0, { timeout: 12_000 });
  // Vuelve el servidor: la tarjeta vuelve con la lectura nueva.
  c.world.fallo = false;
  await expect(proyeccion.locator('strong')).toHaveText('1,68 ms', { timeout: 12_000 });
  assert.deepEqual(c.errores, []); await page.context().close();
});

test('Cinta: cerrar la sesión (desmontaje) aborta de verdad el GET /api/cinta/meta que está en vuelo', { timeout: 120_000 }, async t => {
  if (!browser) { t.skip('Chromium ausente'); return; }
  const c = await abrirConCinta(browser), { page } = c;
  const leidas = (): Promise<{ abortada: boolean }[]> => page.evaluate(() => (window as unknown as { __metaFetch: { abortada: boolean }[] }).__metaFetch.map(e => ({ abortada: e.abortada })));
  // Desde aquí la meta queda retenida: la lectura que abre Rendimiento no termina.
  c.metaRetenida.activa = true;
  const antes = (await leidas()).length;
  await abrirRendimiento(page);
  await hasta(async () => (await leidas()).length > antes, 10_000, 'abrir Rendimiento no pidió la meta');
  const enVuelo = (await leidas()).slice(antes);
  assert.ok(enVuelo.length >= 1 && enVuelo.every(e => !e.abortada), 'la meta está en vuelo y todavía sin abortar');
  await page.locator('#logout-button').click();
  await hasta(async () => (await leidas()).slice(antes).every(e => e.abortada), 8000, 'el desmontaje no abortó el GET de la meta en vuelo');
  assert.deepEqual(c.errores, []); await page.context().close();
});

test('Vida: el 201 del formulario de susurro no muta la última lectura GET (array y paso); lo nuevo llega junto, con su paso, en la lectura completa', { timeout: 120_000 }, async t => {
  if (!browser) { t.skip('Chromium ausente'); return; }
  const c = await abrirConCinta(browser), { page } = c;
  c.whispers.respuesta = [susurro('a', 'latent')];
  await page.route('**/api/whisper', r => r.fulfill({ status: 201, json: { ok: true, whisper: susurro('nuevo', 'latent') } }));
  await page.locator('#stats-toggle').click(); await page.locator('#stats-tab-life').click();
  const bloque = page.locator('#stats-content');
  await expect(bloque).toContainText('Registro recibido: 1 mensaje (leído en el paso', { timeout: 10_000 });
  const marca = (await bloque.textContent())!.match(/leído en el paso ([\d.\s]+)/)![1]!.trim();
  // A partir de aquí la lectura completa se retiene: lo único visible es lo que el POST dejó en pantalla.
  let soltar!: () => void; c.whispers.retener = new Promise<void>(resolve => { soltar = resolve; });
  const lecturasAntes = c.whispers.lecturas;
  await page.evaluate(() => {
    (document.getElementById('whisper-mode') as HTMLSelectElement).value = 'place';
    (document.getElementById('whisper-note') as HTMLInputElement).value = 'hola';
    (document.getElementById('whisper-form') as HTMLFormElement).requestSubmit();
  });
  await expect(page.locator('#whisper-status')).toContainText('Susurro recibido por el mundo', { timeout: 8000 });
  await hasta(() => c.whispers.lecturas > lecturasAntes, 8000, 'tras el 201 no se pidió la lectura completa de /api/whispers');
  await expect(bloque).toContainText('Registro recibido: 1 mensaje (leído en el paso', { timeout: 3000 });
  await expect(bloque).toContainText(marca);
  await expect(bloque.locator('[data-whisper="nuevo"]')).toHaveCount(0); // el susurro del POST NO se inyecta bajo la marca del GET anterior
  c.whispers.respuesta = [susurro('a', 'latent'), susurro('nuevo', 'latent')]; c.whispers.retener = null; soltar();
  await expect(bloque).toContainText('Registro recibido: 2 mensajes (leído en el paso', { timeout: 10_000 });
  await expect(bloque.locator('[data-whisper="nuevo"]')).toHaveCount(1);
  assert.deepEqual(c.errores, []); await page.context().close();
});

test('Vida: un pulso ordinario de 2,5 s durante una lectura lenta NO encola otra lectura de /api/whispers; solo el 201 de un envío la pide (1 GET extra)', { timeout: 120_000 }, async t => {
  if (!browser) { t.skip('Chromium ausente'); return; }
  const c = await abrirConCinta(browser), { page } = c;
  c.whispers.respuesta = [susurro('a', 'latent')];
  await page.route('**/api/whisper', r => r.fulfill({ status: 201, json: { ok: true, whisper: susurro('nuevo', 'latent') } }));
  // (a) La primera lectura (al abrir Vida) queda en vuelo más de un pulso (2,5 s); sin ningún envío, al soltarla no hay segunda lectura.
  let soltar!: () => void; c.whispers.retener = new Promise<void>(resolve => { soltar = resolve; });
  await page.locator('#stats-toggle').click(); await page.locator('#stats-tab-life').click();
  await hasta(() => c.whispers.lecturas === 1, 8000, 'abrir Vida no pidió /api/whispers');
  await page.waitForTimeout(3500); // al menos un pulso ordinario con la lectura aún en vuelo
  await page.locator('#stats-toggle').click(); // cierra Vida
  c.whispers.retener = null; soltar();
  await page.waitForTimeout(3500);
  assert.equal(c.whispers.lecturas, 1, 'un pulso ordinario con la lectura en vuelo no debe provocar un 2.º GET');
  // (b) Con el 201 de un envío mientras otra lectura sigue en vuelo, sí: exactamente 1 GET extra al terminar.
  c.whispers.retener = new Promise<void>(resolve => { soltar = resolve; });
  await page.locator('#stats-toggle').click(); await page.locator('#stats-tab-life').click();
  await hasta(() => c.whispers.lecturas === 2, 8000, 'reabrir Vida no pidió una lectura nueva');
  await page.evaluate(() => {
    (document.getElementById('whisper-mode') as HTMLSelectElement).value = 'place';
    (document.getElementById('whisper-note') as HTMLInputElement).value = 'hola';
    (document.getElementById('whisper-form') as HTMLFormElement).requestSubmit();
  });
  await expect(page.locator('#whisper-status')).toContainText('Susurro recibido por el mundo', { timeout: 8000 });
  await page.locator('#stats-toggle').click(); // cierra Vida: sin pulsos ordinarios, lo único que puede leer es la relectura del 201
  c.whispers.retener = null; soltar();
  await hasta(() => c.whispers.lecturas === 3, 8000, 'el 201 no encoló la relectura tras la lectura en vuelo');
  await page.waitForTimeout(3500);
  assert.equal(c.whispers.lecturas, 3, 'la relectura del 201 se consume una sola vez');
  assert.deepEqual(c.errores, []); await page.context().close();
});
