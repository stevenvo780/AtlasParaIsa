import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { chromium, expect } from '@playwright/test';
import { createBrowserTestServer as createServer } from './lib/vite.js';

/**
 * V30: la cinta vive en la columna central de la rejilla del HUD. Ningún control se sale de la barra ni pisa a otro
 * (1101–1280 px pasaba de largo 78 px), y en móvil ritmo y borde vivo se despliegan con un botón nativo.
 */
test('cinta: controles dentro de la barra en cada ancho y plegado accesible en móvil', { timeout: 120_000 }, async t => {
  if (!existsSync(chromium.executablePath())) { t.skip('Chromium absent: DVR geometry not checked.'); return; }
  const server = await createServer(); await server.listen(); const browser = await chromium.launch({ headless: true });
  try {
    for (const width of [320, 390, 768, 1101, 1280, 1440]) {
      const page = await browser.newPage({ viewport: { width, height: 900 }, reducedMotion: 'reduce' });
      await page.addInitScript('window.__name = value => value');
      await page.route('**/__cinta.html', route => route.fulfill({ contentType: 'text/html',
        body: '<!doctype html><body><main id="game" class="game-shell has-dvr"><canvas id="landscape"></canvas><div id="dvr-bar" class="dvr-bar hud-surface"></div></main></body>' }));
      await page.goto(new URL('__cinta.html', server.resolvedUrls!.local[0]).href);
      await page.evaluate(async () => {
        for (const css of ['/src/client/style.css', '/src/client/game.css', '/src/client/notebook.css', '/src/client/hud.css']) await import(/* @vite-ignore */ css);
        const ruta = '/src/client/dvr-bar.ts'; const { mountDvrBar } = await import(/* @vite-ignore */ ruta);
        const serie = (n: number) => [0, 4800, 9600, 14400].map((t, i) => ({ t, poblacion: n + i, nacimientos: i, muertes: 0, fauna: 3, estructuras: i, sustancias: i, hz: 100 }));
        const estado = (n: number) => ({ playing: true, speed: 2, currentTick: 4800, minTick: 0, maxTick: 14400, latestDay: 58, simHz: 4.2,
          serie: serie(n), bifurcaciones: [], lagunas: [], nivel: 3, aheadOfPlayhead: 9600, atLiveEdge: false, loading: true });
        const noop = () => {};
        const bar = mountDvrBar(document.getElementById('dvr-bar')!, { togglePlay: noop, step: noop, setSpeed: noop, seek: noop, jumpLive: noop });
        bar.update(estado(10));
        (window as unknown as { repintar: () => void }).repintar = () => bar.update(estado(20));
      });
      const geometria = await page.evaluate(() => {
        const barra = document.getElementById('dvr-bar')!.getBoundingClientRect();
        const controles = [...document.querySelectorAll<HTMLElement>('.dvr-transport > *')].filter(el => getComputedStyle(el).display !== 'none' && el.getBoundingClientRect().width > 0)
          .map(el => ({ c: el.className, r: el.getBoundingClientRect() }));
        const fuera = controles.filter(({ r }) => r.left < barra.left - .5 || r.right > barra.right + .5 || r.top < barra.top - .5 || r.bottom > barra.bottom + .5).map(c => c.c);
        const pisan: string[] = [];
        for (let i = 0; i < controles.length; i++) for (let j = i + 1; j < controles.length; j++) {
          const a = controles[i]!.r, b = controles[j]!.r;
          if (Math.min(a.right, b.right) - Math.max(a.left, b.left) > .5 && Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > .5) pisan.push(`${controles[i]!.c} × ${controles[j]!.c}`);
        }
        const hora = document.querySelector<HTMLElement>('.dvr-time')!;
        return { barra: [barra.left, barra.right, barra.top, barra.bottom], cajas: controles.map(({ c, r }) => `${c}:${Math.round(r.left)}-${Math.round(r.right)}/${Math.round(r.top)}-${Math.round(r.bottom)}`), fuera, pisan, barraDentro: barra.left >= 0 && barra.right <= innerWidth, horaEntera: hora.scrollWidth <= hora.clientWidth + 1, controles: controles.length };
      });
      assert.deepEqual(geometria.fuera, [], `${width}px: controles fuera de la barra ${JSON.stringify(geometria)}`);
      assert.deepEqual(geometria.pisan, [], `${width}px: controles que se pisan`);
      assert.ok(geometria.barraDentro, `${width}px: la barra cabe en la pantalla`);
      if (width > 760) assert.ok(geometria.horaEntera, `${width}px: la hora no se recorta`);
      const plegar = page.locator('[data-dvr-plegar]');
      if (width <= 760) {
        await expect(page.locator('[data-dvr-live]')).toBeHidden();
        await plegar.focus(); await page.keyboard.press('Space');
        await expect(plegar).toHaveAttribute('aria-expanded', 'true');
        await expect(page.locator('[data-dvr-live]')).toBeVisible(); await expect(page.locator('[data-dvr-ritmo]')).toBeVisible();
        await page.evaluate(() => (window as unknown as { repintar: () => void }).repintar());
        await expect(page.locator('[data-dvr-plegar]')).toHaveAttribute('aria-expanded', 'true');
        await page.locator('[data-dvr-plegar]').press('Enter');
        await expect(page.locator('[data-dvr-plegar]')).toHaveAttribute('aria-expanded', 'false');
        await expect(page.locator('[data-dvr-live]')).toBeHidden();
        const caja = await page.locator('[data-dvr-plegar]').boundingBox();
        assert.ok(caja && caja.width >= 44 && caja.height >= 44, `botón de plegado de 44 px: ${JSON.stringify(caja)}`);
      } else {
        await expect(plegar).toBeHidden();
        await expect(page.locator('[data-dvr-live]')).toBeVisible();
      }
      await page.close();
    }
  } finally { await browser.close(); await server.close(); }
});

/** Geometría de la cinta en el navegador: controles fuera de la barra, controles que se pisan y ancho de la hora. */
const medirCinta = () => {
  const barra = document.getElementById('dvr-bar')!.getBoundingClientRect();
  const controles = [...document.querySelectorAll<HTMLElement>('.dvr-transport > *')].filter(el => getComputedStyle(el).display !== 'none' && el.getBoundingClientRect().width > 0)
    .map(el => ({ c: el.className, r: el.getBoundingClientRect() }));
  const fuera = controles.filter(({ r }) => r.left < barra.left - .5 || r.right > barra.right + .5 || r.top < barra.top - .5 || r.bottom > barra.bottom + .5).map(c => c.c);
  const pisan: string[] = [];
  for (let i = 0; i < controles.length; i++) for (let j = i + 1; j < controles.length; j++) {
    const a = controles[i]!.r, b = controles[j]!.r;
    if (Math.min(a.right, b.right) - Math.max(a.left, b.left) > .5 && Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > .5) pisan.push(`${controles[i]!.c} × ${controles[j]!.c}`);
  }
  const hora = document.querySelector<HTMLElement>('.dvr-time')!;
  return { fuera, pisan, barraDentro: barra.left >= 0 && barra.right <= innerWidth, hora: hora.getBoundingClientRect().width, horaEntera: hora.scrollWidth <= hora.clientWidth + 1,
    cajas: controles.map(({ c, r }) => `${c}:${Math.round(r.left)}-${Math.round(r.right)}/${Math.round(r.top)}-${Math.round(r.bottom)}`) };
};

test('cinta en Archivo con «Tiempo real»: desplegada en 320 y 390 px la hora sigue entera y nada desborda', { timeout: 120_000 }, async t => {
  if (!existsSync(chromium.executablePath())) { t.skip('Chromium absent: archive DVR geometry not checked.'); return; }
  const server = await createServer(); await server.listen(); const browser = await chromium.launch({ headless: true });
  try {
    for (const width of [320, 390]) {
      const page = await browser.newPage({ viewport: { width, height: 844 }, reducedMotion: 'reduce' });
      await page.addInitScript('window.__name = value => value');
      await page.route('**/__archivo.html', route => route.fulfill({ contentType: 'text/html',
        body: '<!doctype html><body><main id="game" class="game-shell has-dvr"><canvas id="landscape"></canvas><div id="dvr-bar" class="dvr-bar hud-surface"></div></main></body>' }));
      await page.goto(new URL('__archivo.html', server.resolvedUrls!.local[0]).href);
      await page.evaluate(async () => {
        for (const css of ['/src/client/style.css', '/src/client/game.css', '/src/client/notebook.css', '/src/client/hud.css']) await import(/* @vite-ignore */ css);
        const ruta = '/src/client/dvr-bar.ts'; const { mountDvrBar } = await import(/* @vite-ignore */ ruta);
        const serie = [0, 4800, 9600, 14400].map((t, i) => ({ t, poblacion: 10 + i, nacimientos: i, muertes: 0, fauna: 3, estructuras: i, sustancias: i, hz: 100 }));
        const noop = () => {};
        const bar = mountDvrBar(document.getElementById('dvr-bar')!, { togglePlay: noop, step: noop, setSpeed: noop, seek: noop, jumpLive: noop, setTiempoReal: noop, setPaseo: noop });
        bar.update({ playing: false, speed: 1, currentTick: 138_811, minTick: 0, maxTick: 140_000, latestDay: 58, simHz: 4.2, serie, bifurcaciones: [], lagunas: [],
          nivel: 0, aheadOfPlayhead: 1_189, atLiveEdge: false, archivo: true, modoReloj: 'tiempo-real' });
      });
      const plegada = await page.evaluate(medirCinta);
      assert.deepEqual([plegada.fuera, plegada.pisan], [[], []], `${width}px plegada: ${JSON.stringify(plegada.cajas)}`);
      await page.locator('[data-dvr-plegar]').click();
      await expect(page.locator('[data-dvr-live]')).toHaveText('Último fotograma');
      await expect(page.locator('[data-dvr-ritmo]')).toBeVisible();
      const desplegada = await page.evaluate(medirCinta);
      assert.deepEqual(desplegada.fuera, [], `${width}px desplegada: nada fuera de la barra ${JSON.stringify(desplegada.cajas)}`);
      assert.deepEqual(desplegada.pisan, [], `${width}px desplegada: nada se pisa ${JSON.stringify(desplegada.cajas)}`);
      assert.ok(desplegada.barraDentro, `${width}px: la barra cabe en la pantalla`);
      assert.ok(desplegada.hora >= 60 && desplegada.horaEntera, `${width}px desplegada: la hora conserva su ancho (${desplegada.hora} px)`);
      await page.close();
    }
  } finally { await browser.close(); await server.close(); }
});
