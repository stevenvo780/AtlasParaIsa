/**
 * Paisaje del cliente: el arte leñoso sigue el stock, el corte de cinta no interpola
 * y el ráster conserva borde, niebla y andamio sin inventar suelo.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { chromium } from '@playwright/test';
import { createBrowserTestServer as createServer } from './lib/vite.js';
import { treeForm } from '../src/client/life-art.js';
import { PROTOCOL_VERSION, type Tile } from '../src/shared/types.js';

const tree: Tile = { x: -3, y: 4, terrain: 'meadow', biome: 'forest', feature: 'tree', variety: 2,
  wood: 12, growth: 1, vegetation: 1, moisture: .7, fertility: .8, food: .3 };

test('woody art requires declared stock and keeps growth, depletion and seeded variation causal', () => {
  for (const feature of ['tree', 'pine', 'palm'] as const) {
    assert.equal(treeForm({ ...tree, feature, wood: 0 }), null);
    assert.equal(treeForm({ ...tree, feature, wood: undefined }), null, 'missing stock cannot invent a tree');
  }
  assert.equal(treeForm({ ...tree, feature: undefined, wood: 0 }), null, 'vegetation alone is not a wood reserve');
  assert.equal(treeForm({ ...tree, feature: 'stump' }), null, 'depleted feature does not become a second live tree');
  const mature = treeForm(tree)!;
  assert.ok(mature.height >= 28 && mature.height <= 44, 'mature canopy spans two to three 14px human bodies');
  assert.ok(treeForm({ ...tree, wood: .5 })!.height < mature.height);
  assert.ok(treeForm({ ...tree, growth: .1 })!.height < mature.height);
  // V30: la copa es biomasa del árbol (su crecimiento); la hierba agotada a sus pies no lo deja sin hojas.
  assert.ok(treeForm({ ...tree, vegetation: 0 })!.foliage > 0);
  assert.equal(treeForm({ ...tree, growth: 0, vegetation: 0 })!.foliage, 0);
  assert.ok(treeForm(tree, .5)!.height < mature.height);
  assert.ok(treeForm(tree, .5)!.width < mature.width);
  assert.deepEqual(treeForm(tree, 0), treeForm(tree, .4), 'the biome border keeps a visible minimum form');
  const saved = JSON.stringify(tree);
  assert.deepEqual(treeForm(JSON.parse(saved) as Tile), mature);
  assert.equal(JSON.stringify(tree), saved);
  assert.notDeepEqual(treeForm({ ...tree, variety: 3 }), mature);
});

test('a timeline cut replaces cached terrain and stops body interpolation across the gap', { timeout: 30_000 }, async t => {
  if (!existsSync(chromium.executablePath())) { t.skip('Chromium absent'); return; }
  const server = await createServer();
  await server.listen();
  const browser = await chromium.launch({ headless: true });
  try {
    const page = await browser.newPage({ viewport: { width: 320, height: 240 } });
    await page.addInitScript('window.__name = value => value');
    await page.route('**/__timeline_test.html', route => route.fulfill({
      contentType: 'text/html',
      body: '<!doctype html><canvas style="width:320px;height:240px"></canvas>',
    }));
    await page.goto(new URL('__timeline_test.html', server.resolvedUrls!.local[0]).href);
    const result = await page.evaluate(async version => {
      const landscapePath = '/src/client/landscape.ts', cachePath = '/src/client/tile-cache.ts';
      const { Landscape } = await import(/* @vite-ignore */ landscapePath);
      const { ClientTileCache } = await import(/* @vite-ignore */ cachePath);
      const renderer = new Landscape(document.querySelector('canvas')!, () => {}, undefined, undefined, { modo: 'observador' });
      const cache = new ClientTileCache();
      const tile = (x: number, y: number) => ({ x, y, terrain: 'meadow', vegetation: 1, moisture: .5, food: 0 });
      const paved = { ...tile(2, 3), paved: 1 };
      const otherWindow = tile(10, 3);
      const body = { id: 'persona', x: 3, y: 3 };
      const world = {
        version, sequence: 900, tick: 900, day: 1, phase: 'day', weather: 'clear', width: 18, height: 12,
        originX: -9, originY: -6, tiles: [tile(0, 0), paved], people: [body], animals: [],
        structures: [], places: [], events: [], memories: [],
      };
      cache.ingest([...world.tiles, otherWindow], world.tick);
      renderer.setTileCache(cache);
      renderer.setDvrMode(true);
      renderer.update(world);
      renderer.focus(4, 3);
      const camera = renderer.camera();
      const firstWasPaved = renderer.tileAt(2, 3)?.paved === 1;
      const onlyOnFullFrame = tile(3, 3);
      const tiles = [tile(0, 0), onlyOnFullFrame];
      renderer.update({ ...world, sequence: 901, tick: 901, tiles, people: [{ ...body, x: 6 }] }, [tiles[0]], true);
      const newCamera = renderer.camera();
      const result = {
        firstWasPaved,
        sameCamera: camera.x === newCamera.x && camera.y === newCamera.y && camera.zoom === newCamera.zoom,
        oldGridGone: renderer.tileAt(2, 3) === undefined,
        oldCacheGone: cache.peek(2, 3) === undefined && cache.peek(10, 3) === undefined,
        fullFramePresent: renderer.tileAt(3, 3) === onlyOnFullFrame && cache.peek(3, 3) === onlyOnFullFrame,
        bodySnapped: renderer.peopleMotion.sample(body.id, performance.now())?.x === 6,
      };
      renderer.destroy();
      return result;
    }, PROTOCOL_VERSION);
    assert.deepEqual(result, {
      firstWasPaved: true, sameCamera: true, oldGridGone: true, oldCacheGone: true, fullFramePresent: true, bodySnapped: true,
    });
  } finally {
    await browser.close();
    await server.close();
  }
});

test('material raster keeps local transitions, exhausted cover and cache dependency boundaries honest', { timeout: 60_000 }, async t => {
  if (!existsSync(chromium.executablePath())) { t.skip('Chromium absent: material continuity, exhaustion and cache boundary controls not run.'); return; }
  const server = await createServer();
  await server.listen(); const browser = await chromium.launch({ headless: true });
  try {
    const page = await browser.newPage({ viewport: { width: 640, height: 480 }, reducedMotion: 'reduce' });
    await page.addInitScript('window.__name = value => value');
    await page.route('**/__material_test.html', route => route.fulfill({ contentType: 'text/html', body: '<!doctype html><body style="margin:0"><canvas style="width:640px;height:480px"></canvas></body>' }));
    await page.goto(new URL('__material_test.html', server.resolvedUrls!.local[0]).href);
    const result = await page.evaluate(async () => {
      const path = '/src/client/landscape.ts'; const { Landscape } = await import(/* @vite-ignore */ path);
      const renderer = new Landscape(document.querySelector('canvas')!, () => {});
      const tiles = Array.from({ length: 32 * 24 }, (_, i) => ({ x: i % 32 - 16, y: Math.floor(i / 32) - 8,
        terrain: 'meadow', biome: 'grassland', feature: 'none', moisture: .5, fertility: .5,
        vegetation: .75, growth: .75, food: 0, wood: 0, stone: 0, traffic: 0, cultivation: 0, drinkingWater: 0 }));
      const world = { version: 5, sequence: 900, tick: 900, phase: 'day', day: 1, weather: 'clear', width: 32, height: 24,
        originX: -16, originY: -8, tiles, people: [], animals: [], structures: [], places: [], memories: [], events: [] };
      const preserved = JSON.stringify(world);
      const change = (x: number, y: number, values: object) => ({ ...world, tiles: tiles.map(tile => tile.x === x && tile.y === y ? { ...tile, ...values } : tile) });
      const raster = (x: number, y: number) => {
        const canvas = document.createElement('canvas'); canvas.width = canvas.height = 16; const g = canvas.getContext('2d')!;
        g.translate(-x * 16, -y * 16); renderer.bakeTileBase(g, x, y);
        return Array.from(g.getImageData(0, 0, 16, 16).data) as number[];
      };
      const chunkPixels = () => renderer.chunks.map((chunk: { key: string; canvas: HTMLCanvasElement }) => ({ key: chunk.key,
        pixels: Array.from(chunk.canvas.getContext('2d')!.getImageData(0, 0, 128, 128).data).join(',') }));
      renderer.update(world); renderer.render(0);
      const baseline = raster(7, 3), neighbourBefore = raster(8, 3), distantBefore = raster(10, 3);
      const chunksBefore = chunkPixels(), buildsBefore = renderer.getDiagnostics().terrainBuilds;
      renderer.update(change(7, 3, { moisture: .501 }));
      const sameBucket = raster(7, 3), buildsSame = renderer.getDiagnostics().terrainBuilds;
      renderer.update(change(7, 3, { moisture: 1, fertility: 1 }));
      const neighbourAfter = raster(8, 3), distantAfter = raster(10, 3), buildsChanged = renderer.getDiagnostics().terrainBuilds;
      const changedChunks = chunkPixels().filter((chunk: { key: string; pixels: string }) => chunksBefore.find((previous: { key: string; pixels: string }) => previous.key === chunk.key)!.pixels !== chunk.pixels).map((chunk: { key: string }) => chunk.key);
      renderer.update({ ...world, tiles: tiles.filter(tile => tile.x !== 7 || tile.y !== 3) });
      const missingNeighbour = raster(8, 3), buildsMissing = renderer.getDiagnostics().terrainBuilds;
      renderer.update(change(7, 3, { moisture: 1 }));
      const arrivedNeighbour = raster(8, 3), buildsArrived = renderer.getDiagnostics().terrainBuilds;
      renderer.update(change(7, 3, { terrain: 'water' }));
      const waterNeighbour = raster(8, 3);
      renderer.update(change(7, 3, { vegetation: 0 })); const depletedAmongGreen = raster(7, 3);
      renderer.update({ ...world, tiles: tiles.map(tile => ({ ...tile, vegetation: 0 })) }); const depletedAmongBare = raster(7, 3);
      const baselineZeroTraffic = raster(7, 3);
      renderer.update({ ...world, tiles: tiles.map(tile => ({ ...tile, vegetation: 0, traffic: tile.x !== 7 || tile.y !== 3 ? 1 : 0 })) });
      const noBorrowedTraffic = raster(7, 3);
      renderer.update(change(7, 3, { traffic: 1 })); const worn = raster(7, 3);
      renderer.update(world); renderer.cam.zoom = 64; renderer.focus(-5, 2); renderer.render(1000);
      const movedCamera = raster(7, 3); renderer.terrainCache.clear(); renderer.update(world);
      const afterEviction = chunkPixels();
      const beforeInPlace = raster(8, 3); const mutable = change(7, 3, { moisture: .5 }); renderer.update(mutable);
      mutable.tiles.find(tile => tile.x === 7 && tile.y === 3)!.moisture = 1; renderer.update(mutable);
      const afterInPlace = raster(8, 3);
      renderer.update(change(7, 3, { traffic: .119 })); const trafficBefore = raster(7, 3), trafficBuildsBefore = renderer.getDiagnostics().terrainBuilds;
      renderer.update(change(7, 3, { traffic: .121 })); const trafficAfter = raster(7, 3), trafficBuildsAfter = renderer.getDiagnostics().terrainBuilds;
      const diagnostics = renderer.getDiagnostics(); renderer.destroy();
      return {
        sameBucketStable: baseline.join(',') === sameBucket.join(','), buildsBefore, buildsSame, buildsChanged, changedChunks,
        neighbourChanges: neighbourBefore.join(',') !== neighbourAfter.join(','), distantStable: distantBefore.join(',') === distantAfter.join(','),
        // V30: lejos del lado desconocido la casilla repite lo conocido; junto a él se deshace en un borde tramado (sin inventar suelo).
        unknownRepeatsKnown: neighbourBefore.every((v, i) => (i >> 2) % 16 < 9 || missingNeighbour[i] === v)
          && missingNeighbour.some((v, i) => i % 4 === 3 && v === 0 && (i >> 2) % 16 < 9), waterCreatesShore: neighbourBefore.join(',') !== waterNeighbour.join(','),
        arrivalRebakes: buildsArrived > buildsMissing && arrivedNeighbour.join(',') !== missingNeighbour.join(','),
        exhaustedEdgeReceivesGrass: depletedAmongGreen.join(',') !== depletedAmongBare.join(','),
        zeroTrafficEdgeReceivesWear: baselineZeroTraffic.join(',') !== noBorrowedTraffic.join(','),
        realTrafficChangesMaterial: baseline.join(',') !== worn.join(','), cameraIndependent: baseline.join(',') === movedCamera.join(','),
        evictionDeterministic: JSON.stringify(chunksBefore) === JSON.stringify(afterEviction), mutableInputsRebake: beforeInPlace.join(',') !== afterInPlace.join(','),
        removedTrailThresholdStable: trafficBefore.join(',') === trafficAfter.join(',') && trafficBuildsBefore === trafficBuildsAfter,
        authoritativeStateUnchanged: preserved === JSON.stringify(world), cacheBytes: diagnostics.cacheBytes,
      };
    });
    assert.equal(result.sameBucketStable, true); assert.equal(result.buildsSame, result.buildsBefore, 'within-bucket changes neither alter the raster nor rebuild the cache');
    assert.equal(result.buildsChanged - result.buildsSame, 2, 'a changed edge cell invalidates exactly its two dependent chunks');
    assert.deepEqual(result.changedChunks.sort(), ['0:0', '1:0']);
    for (const key of ['neighbourChanges','distantStable','unknownRepeatsKnown','waterCreatesShore','arrivalRebakes','exhaustedEdgeReceivesGrass',
      'zeroTrafficEdgeReceivesWear','realTrafficChangesMaterial','cameraIndependent','evictionDeterministic','mutableInputsRebake','removedTrailThresholdStable','authoritativeStateUnchanged'] as const) assert.equal(result[key], true, key);
    assert.ok(result.cacheBytes < 10 * 1024 * 1024);
    mkdirSync('artifacts', { recursive: true }); writeFileSync('artifacts/material-ground-controls.json', JSON.stringify(result, null, 2) + '\n');
  } finally { await browser.close(); await server.close(); }
});

test('landscape state: ecological surfaces, material structures and canopy cutaways remain inspectable', { timeout: 60_000 }, async t => {
  if (!existsSync(chromium.executablePath())) {
    t.skip('Chromium absent: ecological raster, structure stock, occlusion, hit-target and cache checks not run.'); return;
  }
  const server = await createServer();
  await server.listen();
  const browser = await chromium.launch({ headless: true });
  try {
    const page = await browser.newPage({ viewport: { width: 960, height: 640 }, reducedMotion: 'reduce' });
    const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
    await page.addInitScript('window.__name = value => value');
    await page.route('**/__state-art.html', route => route.fulfill({ contentType: 'text/html', body: '<!doctype html><body style="margin:0"><canvas style="position:absolute;inset:0;width:100%;height:100%"></canvas></body>' }));
    await page.goto(new URL('__state-art.html', server.resolvedUrls!.local[0]).href);
    const result = await page.evaluate(async () => {
      const module = '/src/client/landscape.ts', artModule = '/src/client/life-art.ts';
      const { Landscape } = await import(/* @vite-ignore */ module);
      const { paintStructure, paintTree, treeForm } = await import(/* @vite-ignore */ artModule);
      const selections: unknown[] = [], renderer = new Landscape(document.querySelector('canvas')!, (value: unknown) => selections.push(value));
      const tile = { x: 0, y: 0, terrain: 'meadow', biome: 'grassland', feature: 'none', moisture: .2, vegetation: .4,
        wood: 0, food: .1, growth: .5, fertility: .2, cultivation: 0, traffic: 0, drinkingWater: 0, variety: 1 };
      const tiles = Array.from({ length: 24 * 16 }, (_, i) => ({ ...tile, x: i % 24 - 12, y: Math.floor(i / 24) - 8 }));
      const world = { version: 5, tick: 900, sequence: 900, phase: 'day', day: 1, weather: 'clear', width: 24, height: 16,
        originX: -12, originY: -8, tiles, people: [], animals: [], structures: [], places: [], memories: [], events: [] };
      renderer.update(world); renderer.focus(0, 0);
      const raster = (width: number, height: number, paint: (g: CanvasRenderingContext2D) => void) => {
        const canvas = document.createElement('canvas'); canvas.width = width; canvas.height = height;
        const g = canvas.getContext('2d')!; paint(g); return Array.from(g.getImageData(0, 0, width, height).data);
      };
      const ground = (change: object) => {
        renderer.update({ ...world, tiles: tiles.map(t => t.x === 0 && t.y === 0 ? { ...t, ...change } : t) });
        return raster(16, 16, g => { renderer.bakeTileBase(g, 0, 0); renderer.bakeFeatures(g, renderer.tileAt(0, 0)); });
      };
      const before = ground({}), dry = ground({ moisture: 0 }), wet = ground({ moisture: 1 }), poor = ground({ fertility: 0 }), rich = ground({ fertility: 1 });
      const bare = ground({ vegetation: 0 }), lush = ground({ vegetation: 1 }), farm = ground({ cultivation: 1 }), trail = ground({ traffic: 1 });
      renderer.update(world); renderer.render(0); const cacheBefore = renderer.getDiagnostics().terrainBuilds;
      renderer.update({ ...world, tick: 901, sequence: 901, tiles: tiles.map(t => t.x === 0 && t.y === 0 ? { ...t, fertility: 1 } : t) });
      renderer.render(0); const cacheAfter = renderer.getDiagnostics().terrainBuilds;
      const teselasConMineral = tiles.map(tile => ({ ...tile, mat: [[81, 1]], T: 290, vegetation: 0, moisture: tile.y < 0 ? 0 : 1 }));
      const colorMineral = { id: 81, prop: { color: 0xf8f8f8, densidad: 2.6 } };
      const mundoMineral = { ...world, tiles: teselasConMineral };
      renderer.update(mundoMineral); renderer.syncTerrain(Infinity);
      const chunk = (key: string) => renderer.chunks.find((c: { key: string }) => c.key === key);
      const rasterRojo = (key: string, y: number) => {
        const data: Uint8ClampedArray = chunk(key).canvas.getContext('2d').getImageData(0, y, 128, 1).data;
        return data.reduce((s, v, i) => s + (i % 4 === 0 ? v : 0), 0) / 128;
      };
      const sinFicha = rasterRojo('0:-1', 87);
      const revisionSinFicha = chunk('0:-1').revision;
      renderer.update({ ...mundoMineral, sustancias: [colorMineral] }, []); renderer.syncTerrain(Infinity);
      const colorAprendido = rasterRojo('0:-1', 87);
      const revisionConFicha = chunk('0:-1').revision;
      const diferenciaHumedad = colorAprendido - rasterRojo('0:0', 40);
      const saltoSuelo = Math.abs(rasterRojo('0:-1', 127) - rasterRojo('0:0', 0));
      // V31: lejos y en el mapa se ve la cadena de mips del mismo raster: su nivel 1 conserva el color del material.
      const ladoUniforme = (() => { const mip = chunk('0:-1').mips[0] as HTMLCanvasElement; const data = mip.getContext('2d')!.getImageData(0, 43, 64, 1).data;
        return data.reduce((s: number, v: number, i: number) => s + (i % 4 === 0 ? v : 0), 0) / 64; })();
      renderer.update({ ...mundoMineral, sustancias: [colorMineral, { id: 82, prop: { color: 0xff5555 } }] }, []); renderer.syncTerrain(Infinity);
      const revisionFichaAjena = chunk('0:-1').revision;
      const primera = { ...tile, x: 0, y: 0 }, llegada = { ...tile, x: 1, y: 0 };
      renderer.cam.x = renderer.cam.y = 4; renderer.cam.zoom = 32;
      renderer.setWindow(0, 0, 8, 8, [primera]); renderer.bakeGround();
      const revisionParcial = chunk('0:0').revision;
      // V31: sin vista previa con otra paleta. Mientras se hornea, se ve el raster anterior del trozo (lo ya conocido) y,
      // en la casilla recién llegada, niebla (alfa 0) hasta el horneado real; el bloque del mapa sigue la misma cobertura.
      const alphaChunk = () => { const g = chunk('0:0').canvas.getContext('2d')!; return [g.getImageData(8, 8, 1, 1).data[3], g.getImageData(24, 8, 1, 1).data[3]]; };
      const alphaMapa = () => { const g = renderer.mapCache.values.get('0:0').canvas.getContext('2d')!; return [g.getImageData(4, 4, 1, 1).data[3], g.getImageData(12, 4, 1, 1).data[3]]; };
      renderer.cam.zoom = 6; renderer.drawMapChunks(renderer.ctx);
      renderer.cam.zoom = 32;
      renderer.setWindow(0, 0, 8, 8, [primera, llegada]); renderer.bakeGround(false, 0); renderer.syncTerrain(0);
      const revisionDuranteCarga = chunk('0:0').revision;
      renderer.render(0);
      const parcialCerca = alphaChunk();
      renderer.cam.zoom = 6; renderer.drawMapChunks(renderer.ctx);
      const parcialMapa = alphaMapa();
      renderer.cam.zoom = 32;
      renderer.resumePrep(Infinity); renderer.syncTerrain(Infinity);
      const revisionCompleta = chunk('0:0').revision;
      const wooded = { ...tile, feature: 'tree', wood: 12, growth: 1, vegetation: 1, variety: 0 };
      const person = { id: 'visible-body', name: 'Persona de prueba', role: 'neighbor', color: '#d48060', x: 0, y: -1,
        action: 'rest', reason: 'Estado sintético', energy: .8, hunger: .2, fatigue: .1, need: 'descansar', recentMemory: null };
      const forest = { ...world, tick: 902, sequence: 902, people: [person], tiles: tiles.map(t => t.x === 0 && t.y === 0 ? wooded : t) };
      const preserved = JSON.stringify(forest); renderer.update(forest);
      const sprites: any[] = []; renderer.collectTrees(sprites, 0, 0, 0, 0);
      const empty: any[] = []; renderer.collectTrees(empty, 1, 0, 16, 0);
      let cutaways = 0; const originalTree = renderer.drawCachedTree.bind(renderer);
      renderer.drawCachedTree = (g: CanvasRenderingContext2D, sprite: unknown, time: number, occluded: boolean) => { if (occluded) cutaways++; return originalTree(g, sprite, time, occluded); };
      renderer.cam.zoom = 42; renderer.focus(0, 0); renderer.render(0);
      const bodyPixels = () => Array.from(renderer.sceneCtx.getImageData((person.x-world.originX)*16+1, (person.y-world.originY)*16-4, 14, 20).data) as number[];
      const visibleBody = bodyPixels();
      const screen = renderer.worldToScreen(person.x + .5, person.y + .5); renderer.pick(screen.x, screen.y);
      const bodySelection = selections.at(-1);
      const fullTree = raster(32, 48, g => paintTree(g, treeForm(wooded), 1));
      const alphaRows = Array.from({ length: 48 }, (_, y) => fullTree.slice(y * 32 * 4, (y + 1) * 32 * 4).some((v, i) => i % 4 === 3 && v > 120));
      const treeHeight = alphaRows.lastIndexOf(true) - alphaRows.indexOf(true) + 1;
      renderer.update({ ...forest, people: [] }); renderer.render(0);
      const absentBody = bodyPixels(); let bodyContrastPixels = 0;
      for (let i = 0; i < visibleBody.length; i += 4) if (visibleBody[i+3]! > 100
        && Math.abs(visibleBody[i]! - absentBody[i]!) + Math.abs(visibleBody[i+1]! - absentBody[i+1]!) + Math.abs(visibleBody[i+2]! - absentBody[i+2]!) > 150) bodyContrastPixels++;
      const sprite = sprites[0];
      const opaque = fullTree.findIndex((value, index) => index % 4 === 3 && value > 128);
      const crown = { x: (Math.round(sprite.ax) - 16 + Math.floor(opaque / 4) % 32 + .5) / 16,
        y: (Math.round(sprite.ay) - 44 + Math.floor(opaque / 4 / 32) + .5) / 16 };
      const crownScreen = renderer.worldToScreen(crown.x,crown.y); renderer.pick(crownScreen.x,crownScreen.y);
      const defaultGroundSelection = selections.at(-1);
      renderer.setPickMode('inspect'); renderer.pick(crownScreen.x,crownScreen.y);
      const crownSelection = selections.at(-1);
      const blank = { x: (Math.round(sprite.ax) - 15.5) / 16, y: (Math.round(sprite.ay) - 43.5) / 16 };
      const blankScreen = renderer.worldToScreen(blank.x,blank.y); renderer.pick(blankScreen.x,blankScreen.y);
      const blankSelection = selections.at(-1), blankCell = {kind:'tile',x:Math.floor(blank.x),y:Math.floor(blank.y)};
      renderer.setLayer('moisture'); renderer.pick(crownScreen.x,crownScreen.y);
      const overlaySelection = selections.at(-1), crownCell = {kind:'tile',x:Math.floor(crown.x),y:Math.floor(crown.y)};
      renderer.setLayer('none'); renderer.setPickMode('ground'); renderer.pick(crownScreen.x,crownScreen.y);
      const directedSelection = selections.at(-1);
      renderer.setPickMode('inspect'); renderer.update(forest); renderer.render(0);
      const base = { id: 's', x: 0, y: 0, blueprintId: 'b', name: 'Sintético', components: ['frame','roof'], condition: 1, water: 0, food: 0, uses: 0, builtAt: 0, builderId: null };
      const building = (s: object, surface: object = {}) => raster(32, 32, g => paintStructure(g, { ...base, ...s }, surface));
      renderer.update({ ...forest, people: [], structures: [{ ...base, x: 3 }] }); renderer.render(0);
      const roofPixel = building({}).findIndex((value, index) => index % 4 === 3 && value > 128);
      const roofScreen = renderer.worldToScreen((3 * 16 - 8 + Math.floor(roofPixel / 4) % 32 + .5) / 16,
        (-16 + Math.floor(roofPixel / 4 / 32) + .5) / 16);
      renderer.pick(roofScreen.x,roofScreen.y); const roofSelection = selections.at(-1);
      const materiaModule = '/src/shared/materia.ts', structureModule = '/src/client/structure-art.ts';
      const { codigoForma } = await import(/* @vite-ignore */ materiaModule);
      const { materialStructureGeometry } = await import(/* @vite-ignore */ structureModule);
      const pieza = { x: 3, y: 0, rol: 'pieza', forma: codigoForma({ largo: 1, ancho: 1, grueso: .6, hueco: 0, filo: 0 }),
        principal: 8, masa: 8, T: 290, areaPortante: 1 };
      const refugio = { ...base, x: 3, components: [], cells: [{ x: 3, y: 0 }], piezas: [pieza],
        faseObra: { terminada: true, pendientes: [], cobertura: 1, cobijo: .7 } };
      const objetos = Array.from({ length: 27 }, (_, i) => ({ ...pieza, rol: 'objeto', forma: 0, masa: i + 1 }));
      const vistaRefugio = { ...world, structures: [refugio], lotes: objetos };
      renderer.update(vistaRefugio);
      renderer.cam.zoom = 54;
      const techo = materialStructureGeometry(refugio).tramos[0].techo;
      const puntoTecho = renderer.worldToScreen((techo.x + techo.w / 2) / 16, (techo.y + 1) / 16);
      renderer.pick(puntoTecho.x, puntoTecho.y);
      const materialRoofSelection = selections.at(-1);
      const lotes: { ay: number; lote: { masa: number } }[] = [];
      renderer.pushLotes(vistaRefugio, lotes, -5, 8, -5, 8);
      const depositos = lotes.map(l => ({ ay: l.ay, masa: l.lote.masa }));
      renderer.cam.zoom = 12;
      const techoLejos = renderer.worldToScreen((techo.x + techo.w / 2) / 16, (techo.y + 1) / 16);
      renderer.pick(techoLejos.x, techoLejos.y);
      const materialRoofSelectionFar = selections.at(-1);
      const lotesPanorama: unknown[] = [];
      renderer.pushLotes(vistaRefugio, lotesPanorama, -5, 8, -5, 8);
      const formaResiduo = codigoForma({ largo: .128, ancho: 2.58, grueso: 2.048, hueco: 0, filo: 0 });
      const residuos = Array.from({ length: 19 }, () => ({ ...pieza, rol: 'objeto', forma: formaResiduo, masa: .00016 }));
      const restos = { ...vistaRefugio, lotes: [...residuos, { ...residuos[0]!, principal: 22 }] };
      const gruposLejos: unknown[] = [];
      renderer.pushLotes(restos, gruposLejos, -5, 8, -5, 8);
      renderer.cam.zoom = 54;
      const gruposDetalle: { lote: { principal: number; masa: number } }[] = [];
      renderer.pushLotes(restos, gruposDetalle, -5, 8, -5, 8);
      const grupos = gruposDetalle.map(({ lote }) => [lote.principal, lote.masa]);
      const doble = { ...refugio, cells: [{ x: 3, y: 0 }, { x: 3, y: 1 }], piezas: [pieza, { ...pieza, y: 1 }] };
      const puesto = { ...world, structures: [doble], people: [
        { ...person, id: 'norte', x: 3, y: -.65 }, { ...person, id: 'medio', x: 3, y: .4 }, { ...person, id: 'sur', x: 3, y: 1.3 },
      ] };
      renderer.update(puesto); renderer.setSelection(null); renderer.graphicsSettings.cutaways = false;
      const pintores: string[] = [];
      const cubiertasAbiertas: number[] = [];
      const originalObra = renderer.drawStructure, originalPersona = renderer.drawPerson;
      renderer.drawStructure = (...args: any[]) => {
        pintores.push(`obra ${args[4].extent.foot}`);
        if (args[5]) cubiertasAbiertas.push(args[4].extent.foot);
      };
      renderer.drawPerson = (_ctx: unknown, p: { view: { id: string } }) => pintores.push(p.view.id);
      const cuerpos = renderer.interpolatePeople(renderer.motionClock);
      renderer.drawScene(puesto, cuerpos, [], 0, { x0: -5, x1: 8, y0: -5, y1: 8 });
      const ordenCerca = pintores.splice(0);
      renderer.cam.x = 3; renderer.cam.y = 0; renderer.cam.zoom = 12;
      renderer.drawFar(puesto, cuerpos, [], 0, 'far');
      const ordenLejos = pintores.splice(0);
      renderer.graphicsSettings.cutaways = true;
      renderer.cam.zoom = 54;
      const tramosAbiertos = () => {
        renderer.drawScene(puesto, cuerpos, [], 0, { x0: -5, x1: 8, y0: -5, y1: 8 });
        return cubiertasAbiertas.splice(0);
      };
      const sinSeleccion = tramosAbiertos();
      renderer.select({ kind: 'person', id: 'norte' }, false);
      const seleccionInicial = tramosAbiertos();
      renderer.setSelection({ kind: 'person', id: 'norte' });
      const alSeleccionar = tramosAbiertos();
      renderer.setSelection(null);
      renderer.follow('medio');
      const alSeguir = tramosAbiertos();
      renderer.follow(null);
      const alDejarDeSeguir = tramosAbiertos();
      const scenePropsFor = renderer.scenePropsFor.bind(renderer);
      renderer.scenePropsFor = (...args: any[]) => {
        const props = scenePropsFor(...args);
        return { ...props, sprites: [{ ...sprite, ax: 3 * 16 + 8, ay: 12, sortY: 12 }] };
      };
      renderer.sceneKey = '';
      pintores.length = 0;
      tramosAbiertos();
      const dibujosNorteConArbol = pintores.filter(id => id === 'norte').length;
      renderer.scenePropsFor = scenePropsFor;
      renderer.drawStructure = originalObra; renderer.drawPerson = originalPersona;
      const layouts = [[], ['cistern'], ['granary'], ['garden'], ['hearth'], ['frame','roof']].map(parts => building({ components: [...base.components, ...parts] }));
      const emptyTank = building({ components: [...base.components, 'cistern'] }), fullTank = building({ components: [...base.components, 'cistern'], water: .6 });
      const damaged = building({ condition: .1 }), repaired = building({ condition: 1 });
      const timber = building({}, { materials: { wood: 9, stone: 1 } }), masonry = building({}, { materials: { wood: 1, stone: 9 } });
      const noCrops = building({ components: [...base.components, 'garden'] }), planted = building({ components: [...base.components, 'garden'] }, { ground: { ...tile, cultivation: 1 } });
      const idle = building({ components: [...base.components, 'hearth'], uses: 0 }), used = building({ components: [...base.components, 'hearth'], uses: 100 });
      const tank = { ...base, components: [...base.components, 'cistern'], water: .4 };
      renderer.curr = { ...forest, weather: 'rain' };
      renderer.prev = { ...world, structures: [{ ...tank, water: .2 }] }; renderer.actionActive = true; renderer.reduceMotion = false;
      const transfer = raster(64, 64, g => { g.translate(16, 24); renderer.drawStructure(g, tank, .2); });
      const transferLater = raster(64, 64, g => { g.translate(16, 24); renderer.drawStructure(g, tank, .5); });
      renderer.prev = { ...world, structures: [tank] };
      const idleWater = raster(64, 64, g => { g.translate(16, 24); renderer.drawStructure(g, tank, .2); });
      const idleWaterLater = raster(64, 64, g => { g.translate(16, 24); renderer.drawStructure(g, tank, .5); });
      renderer.reduceMotion = true; renderer.render(0);
      (window as unknown as { stateRenderer: unknown }).stateRenderer = renderer;
      return { grounds: [before,dry,wet,poor,rich,bare,lush,farm,trail].map(p=>p.join(',')), cacheBefore, cacheAfter, treeCount: sprites.length, emptyCount: empty.length,
        treeHeight, cutaways, bodyContrastPixels, bodySelection, crownSelection, blankSelection, blankCell, overlaySelection, crownCell, roofSelection, materialRoofSelection, materialRoofSelectionFar,
        depositos, lotesPanorama: lotesPanorama.length, grupos, gruposLejos: gruposLejos.length, ordenCerca, ordenLejos, defaultGroundSelection, directedSelection,
        sinSeleccion, seleccionInicial, alSeleccionar, alSeguir, alDejarDeSeguir, dibujosNorteConArbol,
        saltoSuelo, diferenciaHumedad, sinFicha, colorAprendido, ladoUniforme, revisionSinFicha, revisionConFicha, revisionFichaAjena,
        parcialCerca, parcialMapa, revisionParcial, revisionDuranteCarga, revisionCompleta,
        preserved: preserved === JSON.stringify(forest), layouts: layouts.map(p=>p.join(',')),
        tankDiff: emptyTank.join(',') !== fullTank.join(','), repairDiff: damaged.join(',') !== repaired.join(','), materialDiff: timber.join(',') !== masonry.join(','),
        cropDiff: noCrops.join(',') !== planted.join(','), usesDoNotBurn: idle.join(',') === used.join(','),
        flowMoves: transfer.join(',') !== transferLater.join(','), noFlowStable: idleWater.join(',') === idleWaterLater.join(','), cacheBytes: renderer.getDiagnostics().cacheBytes };
    });
    assert.equal(new Set(result.grounds).size, 9, 'moisture, fertility, living biomass, cultivation and traffic all affect the cell surface');
    assert.ok(result.cacheAfter > result.cacheBefore && result.cacheAfter - result.cacheBefore <= 4, 'fertility change invalidates only adjacent ground chunks');
    assert.ok(result.colorAprendido > result.sinFicha && result.revisionConFicha > result.revisionSinFicha, 'a late palette entry repaints its tiles even when their references stay fixed');
    assert.equal(result.revisionFichaAjena, result.revisionConFicha, 'unreferenced materials do not rebake the chunk');
    assert.ok(result.saltoSuelo < 4 && result.diferenciaHumedad > 20, 'the moisture gradient survives without a second material-color seam at the chunk edge');
    assert.ok(Math.abs(result.ladoUniforme - result.colorAprendido) < 7, 'the mip level drawn far away keeps the detailed material color');
    assert.equal(result.revisionDuranteCarga, result.revisionParcial, 'the partial raster is still pending');
    assert.deepEqual(result.parcialCerca, [255, 0], 'while the partial raster waits for its bake, the cached tile stays and the new tile is fog (no second palette)');
    assert.deepEqual(result.parcialMapa, result.parcialCerca, 'map blocks keep the same coverage as the raster they are made of');
    assert.ok(result.revisionCompleta > result.revisionParcial, 'the bake queue replaces the partial raster');
    assert.equal(result.treeCount, 1, 'full woody cell does not manufacture a decorative second tree');
    assert.equal(result.emptyCount, 0);
    assert.ok(result.treeHeight >= 28 && result.treeHeight <= 44);
    assert.ok(result.cutaways > 0, 'body obscured by a taller crown gets a translucent cutaway');
    assert.ok(result.bodyContrastPixels >= 45, 'an unselected body retains a substantial high-contrast footprint against its occluding canopy');
    assert.deepEqual(result.bodySelection, { kind: 'person', id: 'visible-body' });
    assert.deepEqual(result.crownSelection, { kind: 'tile', x: 0, y: 0 }, 'a crown above the cell selects its actual root patch');
    assert.deepEqual(result.blankSelection, result.blankCell, 'transparent sprite corners keep the underlying ground target');
    assert.deepEqual(result.overlaySelection, result.crownCell, 'data overlays inspect the underlying cell instead of a canopy');
    assert.deepEqual(result.defaultGroundSelection, result.crownCell, 'default picking preserves legacy geographic targets');
    assert.deepEqual(result.directedSelection, result.crownCell, 'move/build/seed target mode cannot redirect a ground destination to a tree root');
    assert.deepEqual(result.roofSelection, { kind: 'tile', x: 3, y: 0 }, 'roof hit selects the building cell instead of the ground behind it');
    assert.deepEqual(result.materialRoofSelection, { kind: 'tile', x: 3, y: 0 }, 'a material roof uses its drawn shape as the hit area');
    assert.deepEqual(result.materialRoofSelectionFar, result.materialRoofSelection, 'the same roof is selectable in both views');
    assert.deepEqual(result.depositos, [{ ay: 12, masa: 378 }], 'compatible loose lots aggregate on the ground and the installed roof appears once');
    assert.equal(result.lotesPanorama, 1, 'a readable deposit remains visible in the panorama');
    assert.equal(result.gruposLejos, 0, 'individual fragments and their aggregate are below the visible size at panorama zoom');
    assert.equal(result.grupos.length, 2, 'only fragments with the same substance are aggregated');
    for (const [principal, masa] of result.grupos) assert.ok(Math.abs(masa! - (principal === 8 ? 19 : 1) * .00016) < 1e-12);
    assert.deepEqual(result.ordenCerca, ['norte', 'obra 13', 'medio', 'obra 29', 'sur']);
    assert.deepEqual(result.ordenLejos, result.ordenCerca, 'the panorama respects the same ordering of bodies and installed roofs');
    assert.deepEqual(result.sinSeleccion, [], 'nearby traffic keeps the shelter roofs intact');
    assert.deepEqual(result.seleccionInicial, [], 'a default inspector selection keeps the roof opaque');
    assert.deepEqual(result.alSeleccionar, [13], 'selection reveals only the roof layer obscuring that person');
    assert.deepEqual(result.alSeguir, [29], 'following reveals the next roof layer with no new world frame');
    assert.deepEqual(result.alDejarDeSeguir, [], 'releasing follow makes the roof opaque without a new world frame');
    assert.equal(result.dibujosNorteConArbol, 1, 'automatic tree cutaways do not redraw a person on top of an opaque roof');
    assert.equal(result.preserved, true, 'rendering does not rewrite the authoritative scene');
    assert.equal(new Set(result.layouts).size, 6, 'components and repeated frames change structure silhouettes');
    for (const key of ['tankDiff','repairDiff','materialDiff','cropDiff','usesDoNotBurn','flowMoves','noFlowStable'] as const) assert.equal(result[key], true, key);
    assert.ok(result.cacheBytes <= 10 * 1024 * 1024);
    assert.deepEqual(errors, []);
    mkdirSync('artifacts', { recursive: true });
    writeFileSync('artifacts/landscape-state-inspection.json', JSON.stringify({
      surfaceStatesDistinct: new Set(result.grounds).size, componentLayoutsDistinct: new Set(result.layouts).size,
      treeHeightArtPixels: result.treeHeight, standingHumanArtPixels: 14, treeSymbolsPerWoodyCell: result.treeCount,
      symbolsWithoutWood: result.emptyCount, canopyCutaways: result.cutaways, geographicTargetsPreserved: true,
      unselectedBodyHighContrastPixels: result.bodyContrastPixels,
      bodyPriorityPreserved: true, alphaMaskTargetsVerified: true, authoritativeStateUnchanged: result.preserved,
      observedRainFlowAnimated: result.flowMoves, staticStockDoesNotFlow: result.noFlowStable,
      cacheBytes: result.cacheBytes, errors,
    }, null, 2) + '\n');
    await page.screenshot({ path: 'artifacts/landscape-state-inspection.png' });
    await page.evaluate('window.stateRenderer.destroy()');
  } finally { await browser.close(); await server.close(); }
});

test('V30: el borde con lo no descubierto se trama en trozos con origen positivo y negativo', { timeout: 60_000 }, async t => {
  if (!existsSync(chromium.executablePath())) { t.skip('Chromium absent: unknown-edge dithering not run.'); return; }
  const server = await createServer();
  await server.listen(); const browser = await chromium.launch({ headless: true });
  try {
    const page = await browser.newPage({ viewport: { width: 640, height: 480 }, reducedMotion: 'reduce' });
    await page.addInitScript('window.__name = value => value');
    await page.route('**/__edge_test.html', route => route.fulfill({ contentType: 'text/html', body: '<!doctype html><body style="margin:0"><canvas style="width:640px;height:480px"></canvas></body>' }));
    await page.goto(new URL('__edge_test.html', server.resolvedUrls!.local[0]).href);
    const result = await page.evaluate(async () => {
      const path = '/src/client/landscape.ts'; const { Landscape } = await import(/* @vite-ignore */ path);
      const out: Record<string, { borde: number; interior: number; trozo: number }> = {};
      for (const origen of [16, -16]) {
        const renderer = new Landscape(document.querySelector('canvas')!, () => {});
        // Una ventana de 16×16 casillas cuyo origen no coincide con el del lienzo del trozo.
        const tiles = Array.from({ length: 16 * 16 }, (_, i) => ({ x: origen + i % 16, y: origen + Math.floor(i / 16),
          terrain: 'meadow', biome: 'grassland', feature: 'none', moisture: .5, fertility: .5,
          vegetation: .5, growth: .5, food: 0, wood: 0, stone: 0, traffic: 0, cultivation: 0, drinkingWater: 0 }));
        renderer.update({ version: 5, sequence: 1, tick: 1, phase: 'day', day: 1, weather: 'clear', width: 16, height: 16,
          originX: origen, originY: origen, tiles, people: [], animals: [], structures: [], places: [], memories: [], events: [] });
        const transparentes = (x: number, y: number): number => {
          const canvas = document.createElement('canvas'); canvas.width = canvas.height = 16; const g = canvas.getContext('2d')!;
          g.translate(-x * 16, -y * 16); renderer.bakeTileBase(g, x, y);
          const d = g.getImageData(0, 0, 16, 16).data; let n = 0;
          for (let i = 3; i < d.length; i += 4) if (d[i] === 0) n++;
          return n;
        };
        // El trozo de la esquina se hornea con su traslación real: el corte también debe verse en su raster.
        renderer.cam.x = origen + 4; renderer.cam.y = origen + 4; renderer.render(0);
        const chunk = renderer.chunks.find((c: { x: number; y: number }) => c.x === origen && c.y === origen);
        let trozo = 0;
        if (chunk) { const d = chunk.canvas.getContext('2d')!.getImageData(0, 0, 16, 16).data; for (let i = 3; i < d.length; i += 4) if (d[i] === 0) trozo++; }
        out[origen] = { borde: transparentes(origen, origen), interior: transparentes(origen + 8, origen + 8), trozo };
      }
      return out;
    });
    for (const origen of ['16', '-16']) {
      assert.ok(result[origen]!.borde > 0, `origen ${origen}: la casilla de la esquina se deshace en el borde (${JSON.stringify(result)})`);
      assert.equal(result[origen]!.interior, 0, `origen ${origen}: una casilla rodeada de suelo conocido queda entera`);
      assert.ok(result[origen]!.trozo > 0, `origen ${origen}: el trozo horneado conserva el tramado`);
    }
  } finally { await browser.close(); await server.close(); }
});

test('V30: el ráster en caché de una obra en montaje conserva todo el andamio (paridad con el dibujo directo)', { timeout: 60_000 }, async t => {
  if (!existsSync(chromium.executablePath())) { t.skip('Chromium absent: cached structure parity not run.'); return; }
  const server = await createServer();
  await server.listen(); const browser = await chromium.launch({ headless: true });
  try {
    const page = await browser.newPage({ viewport: { width: 320, height: 240 }, reducedMotion: 'reduce' });
    await page.addInitScript('window.__name = value => value');
    await page.route('**/__obra_test.html', route => route.fulfill({ contentType: 'text/html', body: '<!doctype html><body style="margin:0"><canvas style="width:320px;height:240px"></canvas></body>' }));
    await page.goto(new URL('__obra_test.html', server.resolvedUrls!.local[0]).href);
    const result = await page.evaluate(async () => {
      const rutaPaisaje = '/src/client/landscape.ts', rutaArte = '/src/client/structure-art.ts';
      const { Landscape } = await import(/* @vite-ignore */ rutaPaisaje);
      const { paintStructureOverview, paintStructureFromPieces, ANDAMIO } = await import(/* @vite-ignore */ rutaArte);
      const renderer = new Landscape(document.querySelector('canvas')!, () => {});
      // Tres casillas y una sola pieza colocada en la primera: el andamio abarca las tres.
      const obra = { id: 'montaje', x: 3, y: 4, blueprintId: 'b1', name: 'Refugio', components: ['frame', 'roof'], condition: .9,
        water: 0, food: 0, uses: 0, builtAt: 1, builderId: 'p1', cells: [{ x: 3, y: 4 }, { x: 4, y: 4 }, { x: 5, y: 4 }],
        piezas: [{ x: 3, y: 4, rol: 'pieza', forma: 1, principal: 5, masa: 2, T: 290 }],
        faseObra: { terminada: false, pendientes: [{ x: 4, y: 4 }, { x: 5, y: 4 }] } };
      const color = () => 'rgb(136,128,120)';
      const pixeles = (pintar: (g: CanvasRenderingContext2D) => void) => {
        const c = document.createElement('canvas'); c.width = 96; c.height = 64; const g = c.getContext('2d')!;
        g.translate(-3 * 16 + 16, -4 * 16 + 32); pintar(g); return Array.from(g.getImageData(0, 0, 96, 64).data);
      };
      const out: Record<string, { iguales: boolean; andamio: number }> = {};
      for (const [nombre, vista] of [['panorama', paintStructureOverview], ['detalle', paintStructureFromPieces]] as const) {
        const directo = pixeles(g => vista(g, obra, color, undefined, false, renderer.atomosSustancia));
        const enCache = pixeles(g => renderer.drawObraMaterial(g, obra, vista, color, undefined, false));
        // Poste del andamio en la casilla opuesta (x = 5): debe estar en los dos.
        const posteX = (5 + 1) * 16 - 2 - (3 * 16 - 16);
        let andamio = 0; for (let y = 0; y < 64; y++) if (enCache[(y * 96 + posteX) * 4 + 3]! > 0) andamio++;
        out[nombre] = { iguales: directo.every((v, i) => Math.abs(v - enCache[i]!) <= 2), andamio };
      }
      return { out, ANDAMIO };
    });
    for (const [nombre, r] of Object.entries(result.out)) {
      assert.ok(r.iguales, `${nombre}: el ráster en caché pinta lo mismo que el dibujo directo`);
      assert.ok(r.andamio >= 8, `${nombre}: el poste opuesto del andamio sigue en la caché (${r.andamio} px)`);
    }
  } finally { await browser.close(); await server.close(); }
});
