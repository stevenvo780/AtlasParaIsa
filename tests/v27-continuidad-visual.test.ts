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
