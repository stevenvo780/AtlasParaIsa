/**
 * V27 y V31: zoom, cámara y residencia conservan la escena visible al reencuadrar.
 * La entrada en frío, lejos y en el mapa, muestra terreno pronto y reparte el horneado sin colgar el hilo.
 */
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import test from 'node:test';
import { chromium } from '@playwright/test';
import type { Tile, WorldView } from '../src/shared/types.js';
import { createBrowserTestServer } from './lib/vite.js';

test('V27: zoom, cámara y residencia conservan la escena visible', { timeout: 60_000 }, async t => {
  if (!existsSync(chromium.executablePath())) { t.skip('Chromium ausente'); return; }
  const server = await createBrowserTestServer();
  await server.listen();
  t.after(() => server.close());
  const browser = await chromium.launch({ headless: true });
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 720, height: 480 }, deviceScaleFactor: 1, reducedMotion: 'reduce' });
  await page.addInitScript('window.__name=value=>value');
  await page.route('**/__v27.html', route => route.fulfill({ contentType: 'text/html',
    body: '<body style="margin:0"><div><canvas style="width:720px;height:480px"></canvas></div></body>' }));
  await page.goto(new URL('__v27.html', server.resolvedUrls!.local[0]).href);
  const checks = await page.evaluate(async () => {
    const paths = ['/src/client/landscape.ts', '/src/client/tile-cache.ts', '/src/client/graphics-settings.ts', '/src/shared/types.ts'];
    const { Landscape } = await import(/* @vite-ignore */ paths[0]!);
    const { ClientTileCache } = await import(/* @vite-ignore */ paths[1]!);
    const { PRESET_SETTINGS } = await import(/* @vite-ignore */ paths[2]!);
    const { PROTOCOL_VERSION } = await import(/* @vite-ignore */ paths[3]!);
    const canvas = document.querySelector('canvas')!;
    const tiles: Tile[] = [];
    for (let y = 0; y < 80; y++) for (let x = 0; x < 112; x++) tiles.push({
      x, y, terrain: x < 8 ? 'water' : 'meadow', biome: x < 8 ? 'ocean' : 'grassland',
      moisture: x < 8 ? 1 : .45, vegetation: .6, food: .2,
    });
    const cache = new ClientTileCache();
    cache.ingest(tiles, 2400);
    const renderer: any = new Landscape(canvas, () => {}, undefined, undefined, { modo: 'completo' });
    renderer.setTileCache(cache);
    renderer.setGraphicsSettings({ ...PRESET_SETTINGS.ultra, atmosphere: false });
    const initial: WorldView = {
      version: PROTOCOL_VERSION, sequence: 2400, tick: 2400, day: 2, phase: 'day', weather: 'clear',
      width: 112, height: 80, originX: 0, originY: 0, tiles, people: [], animals: [], places: [],
      structures: [], events: [], memories: [], regionesVivas: ['1,1'],
    };
    renderer.update(initial);
    cancelAnimationFrame(renderer.raf);
    const render = (zoom: number, x = 30.5, y = 24.5) => {
      Object.assign(renderer.cam, { x, y, zoom });
      renderer.syncTerrain(Infinity);
      renderer.render(60);
    };
    const pixel = () => Array.from(canvas.getContext('2d')!.getImageData(canvas.width / 2, canvas.height / 2, 1, 1).data).join();
    const residencia: boolean[] = [];
    for (const zoom of [24, 10, 5]) {
      renderer.update(initial);
      render(zoom);
      const activa = pixel();
      renderer.update({ ...initial, sequence: 2401, tick: 2401, regionesVivas: [] });
      render(zoom);
      residencia.push(pixel() === activa);
    }
    renderer.update(initial);
    render(24);
    const builds = renderer.getPerfCounters().sceneBuilds;
    render(24, 34.5);
    const escenaSigueCamara = renderer.getPerfCounters().sceneBuilds > builds;
    render(24);
    const sinCapa = pixel();
    renderer.setActiveLayers(new Set(['activeRegions']));
    render(24);
    const capaDeRegionesFunciona = sinCapa !== pixel();
    renderer.setActiveLayers(new Set());

    const sueloMientrasSePrepara: boolean[] = [];
    for (const zoom of [24, 5]) {
      renderer.cam.zoom = zoom;
      // V31: lo que se conserva mientras se re-sella es el horneado anterior del mismo trozo (no un suelo con otra paleta):
      // primero se termina de hornear lo visible a este zoom (el mapa se compone por tandas).
      renderer.resumePrep(Infinity); renderer.syncTerrain(Infinity);
      for (let i = 0; i < 2000 && (i === 0 || renderer.bakePending); i++) renderer.render(60);
      renderer.bakeGround(true, 0);
      renderer.syncTerrain(0);
      renderer.render(60);
      sueloMientrasSePrepara.push(pixel() !== '59,66,51,255');
    }

    renderer.cam.zoom = 5;
    renderer.bakeGround(true, 0);
    const pendientes = renderer.pendingPrep?.length ?? 0;
    renderer.resumePrep(Infinity);
    const mapaCompletaTrozos = pendientes > 0 && (renderer.pendingPrep?.length ?? 0) === 0;
    const mapaSeDibuja = renderer.windowChunkKeys.length > 0;

    renderer.setWindow(0, 0, 32, 32, tiles);
    const bordeCompleto = renderer.chunkSignature(8, 8);
    renderer.setWindow(8, 8, 24, 24, tiles);
    const bordeRecortado = renderer.chunkSignature(8, 8);

    // La vista alejada incluye una obra que queda fuera de la nueva ventana de cámara.
    const obra = (id: string, x: number) => ({
      id, x, y: 24, blueprintId: id, name: id, components: ['frame', 'roof'] as Array<'frame' | 'roof'>,
      condition: 1, water: 0, food: 0, uses: 0, builtAt: 2000, builderId: null,
    });
    renderer.setDvrMode(true);
    const refugio = obra('refugio', 12), segundo = obra('segundo', 60);
    const plano = (id: string) => ({
      id, name: id, components: ['frame', 'roof'] as Array<'frame' | 'roof'>,
      generation: 1, parents: [], inventorId: null, tick: 2000, uses: 1, usefulness: .5,
      cost: { wood: 2, stone: 0, work: 20 },
    });
    const ventanaA = { ...initial, width: 48, tiles: tiles.filter(t => t.x < 48), structures: [refugio], blueprints: [plano(refugio.blueprintId)] };
    const ventanaB = { ...initial, originX: 32, width: 48, tiles: tiles.filter(t => t.x >= 32 && t.x < 80), structures: [segundo], blueprints: [plano(segundo.blueprintId)] };
    renderer.update(ventanaA);
    renderer.update(ventanaB);
    const obrasEnAmbas = renderer.curr.structures.map((s: { id: string }) => s.id).sort().join(',');
    const planosEnAmbas = renderer.curr.blueprints.map((b: { id: string }) => b.id).sort().join(',');
    renderer.update(ventanaA);
    const sinDuplicados = renderer.curr.structures.length === 2;
    renderer.update({ ...ventanaB, tick: initial.tick + 4, sequence: initial.sequence + 4 });
    const soloInstanteActual = renderer.curr.structures.map((s: { id: string }) => s.id).join(',');
    renderer.update(ventanaA, undefined, true);
    renderer.update(ventanaB, undefined, true);
    const soloTramoActual = renderer.curr.structures.map((s: { id: string }) => s.id).join(',');

    renderer.setDvrMode(false);
    renderer.reduceMotion = false;
    let vaciados = 0;
    renderer.playback.flushToLatest = () => { vaciados++; };
    renderer.frame(1600);
    cancelAnimationFrame(renderer.raf);
    renderer.cam.x += 12;
    renderer.cam.zoom *= 0.8;
    renderer.frame(1617);
    cancelAnimationFrame(renderer.raf);
    const relojIndependiente = vaciados === 0;
    renderer.destroy();
    return { residencia, escenaSigueCamara, capaDeRegionesFunciona, sueloMientrasSePrepara, mapaCompletaTrozos,
      mapaSeDibuja, bordeConservado: bordeCompleto === bordeRecortado, obrasEnAmbas, planosEnAmbas, sinDuplicados, soloInstanteActual, soloTramoActual, relojIndependiente };
  });
  assert.deepEqual(checks, { residencia: [true, true, true], escenaSigueCamara: true, capaDeRegionesFunciona: true,
    sueloMientrasSePrepara: [true, true], mapaCompletaTrozos: true, mapaSeDibuja: true, bordeConservado: true,
    obrasEnAmbas: 'refugio,segundo', planosEnAmbas: 'refugio,segundo', sinDuplicados: true,
    soloInstanteActual: 'segundo', soloTramoActual: 'segundo', relojIndependiente: true });
});

/**
 * V31 (revisión cruzada): la comprobación de arriba mide con la caché CALIENTE (todo horneado antes de mirar). Esta mide la
 * entrada en FRÍO: un paisaje recién creado, sin un solo raster horneado, que abre lejos y en el mapa sobre un mundo grande
 * ya conocido por la caché de teselas. Con el bucle real (`frame`) se mide la latencia hasta el primer terreno visible, el
 * progreso fotograma a fotograma y el tiempo de cada fotograma: el horneado se reparte y el hilo principal no se cuelga.
 */
test('V31: entrada en frío lejos y en el mapa: primer terreno pronto, progreso visible y fotogramas acotados', { timeout: 600_000 }, async t => {
  if (!existsSync(chromium.executablePath())) { t.skip('Chromium ausente'); return; }
  const server = await createBrowserTestServer();
  await server.listen();
  t.after(() => server.close());
  const browser = await chromium.launch({ headless: true });
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1, reducedMotion: 'reduce' });
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await page.addInitScript('window.__name=value=>value');
  await page.route('**/__v27_frio.html', route => route.fulfill({ contentType: 'text/html',
    body: '<body style="margin:0"><canvas style="position:absolute;inset:0;width:100%;height:100%"></canvas></body>' }));
  await page.goto(new URL('__v27_frio.html', server.resolvedUrls!.local[0]).href);
  const runs = await page.evaluate(async () => {
    const paths = ['/src/client/landscape.ts', '/src/client/tile-cache.ts', '/src/shared/types.ts'];
    const { Landscape } = await import(/* @vite-ignore */ paths[0]!);
    const { ClientTileCache } = await import(/* @vite-ignore */ paths[1]!);
    const { PROTOCOL_VERSION } = await import(/* @vite-ignore */ paths[2]!);
    const canvas = document.querySelector('canvas')!;
    const W = 512, H = 352, rand = (x: number, y: number, s: number) => { const v = Math.sin(x * 127.1 + y * 311.7 + s * 74.7) * 43758.5453; return v - Math.floor(v); };
    const tiles: Tile[] = [];
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      const water = Math.abs(y - (H / 2 + Math.sin(x / 17) * 22)) < 3 + Math.sin(x / 9), forest = !water && (Math.sin(x / 23) + Math.cos(y / 19)) > .7, r = rand(x, y, 1);
      tiles.push({ x, y, terrain: water ? 'water' : 'meadow', biome: water ? 'ocean' : forest ? 'forest' : 'grassland', feature: forest ? (r < .3 ? 'pine' : 'tree') : 'none',
        wood: forest ? 6 + Math.floor(r * 8) : 0, growth: .5 + r * .5, vegetation: water ? 0 : .3 + r * .6, moisture: water ? 1 : .35 + rand(x, y, 2) * .4, food: .2,
        fertility: .6, drinkingWater: water ? 1 : 0, elevation: .3 + rand(x, y, 3) * .1, variety: Math.floor(r * 4) } as Tile);
    }
    const cache = new ClientTileCache(4096);
    cache.ingest(tiles, 1);
    const FOG = [59, 66, 51];
    const coverage = (data: Uint8ClampedArray) => {
      let land = 0, total = 0;
      for (let y = 8; y < canvas.height; y += 16) for (let x = 8; x < canvas.width; x += 16) {
        const o = (y * canvas.width + x) * 4; total++;
        if (data[o] !== FOG[0] || data[o + 1] !== FOG[1] || data[o + 2] !== FOG[2]) land++;
      }
      return land / total;
    };
    const out: Record<string, unknown>[] = [];
    for (const zoom of [10, 5]) {
      // Paisaje nuevo en cada caso: ni rasters, ni copas, ni bloques del mapa, ni sellos.
      const r: any = new Landscape(canvas, () => {}, undefined, undefined, { modo: 'completo' });
      r.setTileCache(cache);
      r.setGraphicsSettings({ ...r.graphicsSettings, minZoom: 2, atmosphere: false, shadows: false, vegetationSway: false, waterRipples: false });
      r.resize(); r.reduceMotion = true;
      const OX = W / 2 - 48, OY = H / 2 - 32;
      const t0 = performance.now();
      r.update({ version: PROTOCOL_VERSION, sequence: 1, tick: 1, day: 1, phase: 'day', weather: 'clear', width: 96, height: 64, originX: OX, originY: OY,
        tiles: tiles.filter(tile => tile.x >= OX && tile.x < OX + 96 && tile.y >= OY && tile.y < OY + 64), people: [], animals: [], structures: [], places: [], events: [], memories: [] } as WorldView);
      cancelAnimationFrame(r.raf);
      const updateMs = performance.now() - t0;
      r.focusTo = null; r.followedId = null; r.cam.x = W / 2 + .5; r.cam.y = H / 2 + .5; r.cam.zoom = zoom;
      let clock = 1000, elapsed = updateMs, firstFrame = -1, firstMs = -1;
      const times: number[] = [], progress: number[] = [];
      for (let i = 0; i < 6000; i++) {
        clock += 16;
        const f0 = performance.now(); r.frame(clock); cancelAnimationFrame(r.raf); const ms = performance.now() - f0;
        times.push(ms); elapsed += ms;
        const seen = coverage(r.ctx.getImageData(0, 0, canvas.width, canvas.height).data);
        progress.push(seen);
        if (firstFrame < 0 && seen > 0) { firstFrame = i; firstMs = elapsed; }
        if (i > 2 && !r.bakePending && !r.pendingPrep?.length) break;
      }
      const sorted = [...times].sort((a, b) => a - b);
      let drops = 0; for (let i = 1; i < progress.length; i++) if (progress[i]! < progress[i - 1]! - .002) drops++;
      const final = progress[progress.length - 1]!;
      out.push({ zoom, tier: r.lodTier(), frames: times.length, updateMs, firstFrame, firstMs, final, drops,
        halfwayFrame: progress.findIndex(p => p >= final / 2), distinctSteps: new Set(progress.map(p => p.toFixed(3))).size,
        p50: sorted[Math.floor(sorted.length / 2)], p95: sorted[Math.floor(sorted.length * .95)], max: sorted[sorted.length - 1], totalMs: elapsed });
      r.destroy();
    }
    return out;
  });
  t.diagnostic(JSON.stringify(runs));
  assert.deepEqual(errors, []);
  assert.deepEqual(runs.map(run => run.tier), ['far', 'map']);
  for (const run of runs as { zoom: number; frames: number; updateMs: number; firstFrame: number; firstMs: number; final: number; drops: number; halfwayFrame: number; distinctSteps: number; p95: number; max: number }[]) {
    assert.ok(run.frames < 6000, `z${run.zoom}: el horneado en frío termina (${run.frames} fotogramas)`);
    assert.ok(run.firstFrame >= 0 && run.firstFrame <= 10, `z${run.zoom}: primer terreno en el fotograma ${run.firstFrame} (≤ 10)`);
    assert.ok(run.firstMs < 1500, `z${run.zoom}: primer terreno a los ${run.firstMs.toFixed(0)} ms de entrar en frío (< 1 500)`);
    assert.ok(run.final > .95, `z${run.zoom}: al terminar se ve terreno en ${(run.final * 100).toFixed(1)} % de la pantalla`);
    assert.equal(run.drops, 0, `z${run.zoom}: lo ya visible nunca vuelve a niebla mientras se hornea el resto`);
    assert.ok(run.distinctSteps >= 3 && run.halfwayFrame < run.frames - 1, `z${run.zoom}: el terreno aparece por tandas (progreso visible), no de golpe al final`);
    assert.ok(run.updateMs < 400, `z${run.zoom}: el primer estado no hornea la ventana entera (${run.updateMs.toFixed(0)} ms)`);
    assert.ok(run.max < 400 && run.p95 < 150, `z${run.zoom}: el hilo principal no se cuelga (máx ${run.max.toFixed(0)} ms, p95 ${run.p95.toFixed(0)} ms por fotograma)`);
  }
});
