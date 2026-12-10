import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { chromium, expect } from '@playwright/test';
import { createBrowserTestServer as createServer } from './lib/vite.js';
import { createWorld, projectWorld } from '../src/world/index.js';
import type { WorldView } from '../src/shared/types.js';
import type { SaludVisible } from '../src/client/salud-view.js';

function vistaInicial(): WorldView {
  const view = projectWorld(createWorld(51926));
  return { ...view, performance: { stepMs: 52, p95StepMs: 53.6, saveMs: 1, projectionMs: 2, snapshotBytes: 4096,
    activeTiles: 1200, processRssMiB: 300, tickHz: 6.1, tickHzObjetivo: 10,
    fases: { maintainRegions: 0, ecologia: 0, kernel: 0, fauna: 0, personas: 0, encuentros: 0, demografia: 0,
      comunidades: 0, reproduccion: 0, checkpoint: 0, muestreo: 0, save: 0, broadcast: 0 }, fraccionSerial: 0 } };
}

test('Móvil, tablet y escritorio: HUD, Vidas, minimapa y salud', { timeout: 120_000 }, async t => {
  if (!existsSync(chromium.executablePath())) { t.skip('Chromium absent: mobile HUD checks not run.'); return; }
  let server: Awaited<ReturnType<typeof createServer>> | undefined, browser: Awaited<ReturnType<typeof chromium.launch>> | undefined;
  try {
    server = await createServer(); await server.listen(); browser = await chromium.launch({ headless: true });
    for (const [width, height] of [[390, 844], [768, 1024], [1440, 900]] as const) {
      const context = await browser.newContext({ viewport: { width, height }, reducedMotion: 'reduce' }), page = await context.newPage();
      const view = vistaInicial(), errors: string[] = [];
      let salud: SaludVisible = { estado: 'ok', tick: 4321, ticksPorSegundo: 6.1, gpu: [{ dispositivo: 0, estado: 'ok' }], recargas: 0 };
      page.on('pageerror', e => errors.push(e.message));
      await page.route('**/api/session', r => r.fulfill({ json: { authenticated: true } }));
      await page.route('**/api/world**', r => r.fulfill({ json: view }));
      await page.route('**/health', r => r.fulfill({ status: salud.estado === 'parado' ? 503 : 200, json: salud }));
      await page.routeWebSocket(/\/ws(\?.*)?$/, ws => ws.onMessage(() => {}));
      await page.goto(server.resolvedUrls!.local[0]!); await expect(page.locator('#connection-label')).toHaveText('En vivo');
      if (await page.locator('#letter-dialog').isVisible()) await page.getByRole('button', { name: 'Entrar al mundo' }).click();
      const chip = page.locator('#salud-chip');
      await expect(chip).toBeVisible(); await expect(chip).toHaveText('Servidor · en marcha');
      const rhythm = page.locator('#world-rhythm');
      if (width === 390) await expect(rhythm).toContainText('cada 5 s'); else await expect(rhythm).toContainText('6,1 pasos/s · más lento');
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false, 'sin desborde horizontal');
      // V30: en móvil las acciones viven tras el menú ≡ de la barra de una fila.
      if (width === 390) { await expect(page.locator('.game-actions')).toBeHidden(); await page.locator('#hud-menu-toggle').click(); }
      const actions = await page.locator('.game-actions').boundingBox();
      assert.ok(actions && actions.x >= 0 && actions.x + actions.width <= width, `barra de acciones dentro de ${width}px: ${JSON.stringify(actions)}`);
      const logout = await page.locator('#logout-button').boundingBox();
      assert.ok(logout && logout.x + logout.width <= width, 'el botón de salir no queda cortado');
      const small = await page.locator('.game-actions button, .selection-shortcuts button, .world-navigation button, #salud-chip').evaluateAll(buttons => buttons
        .filter(b => (b as HTMLElement).offsetParent !== null)
        .map(b => { const r = b.getBoundingClientRect(); return { id: b.id || b.textContent, w: r.width, h: r.height }; })
        .filter(r => r.w < 44 || r.h < 44));
      if (width === 390) {
        assert.deepEqual(small, [], `objetivos menores de 44 px: ${JSON.stringify(small)}`);
        await page.locator('#hud-menu-toggle').click(); await expect(page.locator('.game-actions')).toBeHidden();
        // V30: zoom, luces de salud, Vivos y el menú son objetivos táctiles de 44 × 44 px.
        const tactiles = await page.locator('#zoom-in, #zoom-out, #map-reset, #salud-mundo, #salud-motor, #salud-chip, .hud-kpi-primary, #hud-menu-toggle').evaluateAll(nodes => nodes
          .map(n => { const r = n.getBoundingClientRect(); return { id: n.id || n.className, w: r.width, h: r.height }; }).filter(r => r.w < 44 || r.h < 44));
        assert.deepEqual(tactiles, [], `objetivos táctiles menores de 44 px: ${JSON.stringify(tactiles)}`);
        // Teclado: el menú se abre con Enter, Escape lo cierra y devuelve el foco a su botón.
        const menu = page.locator('#hud-menu-toggle');
        await menu.focus(); await page.keyboard.press('Enter');
        await expect(menu).toHaveAttribute('aria-expanded', 'true'); await expect(page.locator('#chronicle-button')).toBeVisible();
        await page.keyboard.press('Escape');
        await expect(menu).toHaveAttribute('aria-expanded', 'false'); await expect(menu).toBeFocused(); await expect(page.locator('.game-actions')).toBeHidden();
      }
      // Cada acción tiene nombre accesible aunque su rótulo visible se oculte (tableta).
      for (const name of ['Crónica', 'Ajustes', 'La carta', 'Sonido opcional', 'Cerrar sesión']) assert.equal(await page.getByRole('button', { name, exact: true, includeHidden: true }).count(), 1, name);
      const minimap = page.locator('#world-minimap');
      const expand = page.locator('#minimap-expand');
      const population = page.locator('#population-drawer');
      // V30: el móvil abre con el lienzo limpio; «Mapa» muestra el minimapa con un toque.
      if (width === 390) {
        const mapa = page.locator('#observe-tool');
        await expect(minimap).toBeHidden(); await expect(mapa).toHaveAttribute('aria-expanded', 'false');
        await mapa.click(); await expect(mapa).toHaveAttribute('aria-expanded', 'true');
      } else await expect(page.locator('#observe-tool')).not.toHaveAttribute('aria-expanded', /./);
      await expect(minimap).toBeVisible();
      for (const expanded of [false, true]) {
        await expect(expand).toHaveAttribute('aria-expanded', String(expanded));
        if (expanded) break;
        await expand.click();
      }
      await expand.click();
      await page.locator('#population-toggle').click();
      await expect(population).toBeVisible();
      // Vidas ocupa la columna del minimapa: el minimapa se retira en vez de quedar debajo.
      await expect(minimap).toBeHidden();
      await population.locator('[data-close="population"]').click();
      await expect(minimap).toBeVisible();
      await chip.click();
      await expect(page.locator('#stats-drawer')).toBeVisible();
      await expect(page.locator('#stats-tab-performance')).toHaveAttribute('aria-selected', 'true');
      const panel = page.locator('[data-panel-salud]');
      await expect(panel).toContainText('En marcha');
      await expect(panel).toContainText('4.321');
      // V34: los pasos por segundo los da «Motor» una sola vez; «Salud del servidor» ya no los repite.
      await expect(panel).not.toContainText('Pasos por segundo');
      await expect(page.locator('#stats-content [data-motor-hz]')).toContainText('6,1');
      await expect(panel).toContainText('GPU 0');
      const tabs = await page.locator('[data-stats]').evaluateAll(buttons => buttons.map(b => { const r = b.getBoundingClientRect(); const style = getComputedStyle(b); return { text: b.textContent, h: r.height, w: r.width, wrap: style.whiteSpace }; }));
      assert.ok(tabs.every(tab => tab.wrap === 'nowrap' && tab.h >= 44 && tab.w >= 44), `pestañas sin partir palabras y ≥44 px: ${JSON.stringify(tabs)}`);
      const content = page.locator('#stats-content');
      await expect(content.locator('[data-p95]')).toContainText('53,6 ms');
      // V34: la tarjeta «Ritmo real» duplicaba los Hz de «Motor»; el aviso de ritmo lento vive en la luz del motor.
      await expect(content.locator('[data-rhythm]')).toHaveCount(0);
      await expect(content.locator('.motor-luz')).toContainText('pedidos');
      await expect(content).toContainText('Instantánea guardada en disco');
      salud = { ...salud, estado: 'parado', ticksPorSegundo: 0, gpu: [{ dispositivo: 0, estado: 'cpu' }], recargas: 2 };
      await expect(chip).toHaveText('Servidor · parado');
      await expect(panel).toHaveAttribute('data-estado', 'parado');
      await expect(panel).toContainText('GPU 0 → CPU');
      await expect(panel.locator('span').filter({ hasText: 'Recargas' }).locator('strong')).toHaveText('2');
      // El panel vive en Rendimiento; en las demás pestañas la salud sigue a la vista en el chip de la barra.
      await expect(panel).toBeVisible();
      await page.locator('#stats-tab-life').click();
      await expect(page.locator('#stats-tab-life')).toHaveAttribute('aria-selected', 'true');
      await expect(panel).toBeHidden();
      await expect(chip).toBeVisible();
      assert.deepEqual(errors, []); await context.close();
    }
  } finally { await browser?.close(); await server?.close(); }
});

test('cerrar sesión retira las escuchas del HUD: cruzar 760 px después no lanza errores', { timeout: 60_000 }, async t => {
  if (!existsSync(chromium.executablePath())) { t.skip('Chromium absent: HUD listener lifecycle not checked.'); return; }
  const server = await createServer(); await server.listen(); const browser = await chromium.launch({ headless: true });
  try {
    const page = await browser.newPage({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce' });
    const errors: string[] = [];
    page.on('pageerror', e => errors.push(e.message));
    let authenticated = true;
    await page.route('**/api/session', r => r.fulfill({ json: { authenticated } }));
    await page.route('**/api/logout', r => { authenticated = false; return r.fulfill({ json: { ok: true } }); });
    await page.route('**/api/world**', r => r.fulfill({ json: vistaInicial() }));
    await page.routeWebSocket(/\/ws(\?.*)?$/, ws => ws.onMessage(() => {}));
    await page.goto(server.resolvedUrls!.local[0]!); await expect(page.locator('#connection-label')).toHaveText('En vivo');
    if (await page.locator('#letter-dialog').isVisible()) await page.getByRole('button', { name: 'Entrar al mundo' }).click();
    await page.locator('#logout-button').click();
    await expect(page.locator('#game')).toHaveCount(0);
    for (const width of [390, 1280, 390]) { await page.setViewportSize({ width, height: 800 }); await page.waitForTimeout(150); }
    await page.keyboard.press('Escape');
    assert.deepEqual(errors, [], 'sin errores tras cerrar sesión y cruzar el corte de 760 px');
  } finally { await browser.close(); await server.close(); }
});
