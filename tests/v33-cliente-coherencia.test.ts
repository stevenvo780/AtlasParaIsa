import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { chromium } from '@playwright/test';
import { createBrowserTestServer as createServer } from './lib/vite.js';
import { ClientTileCache } from '../src/client/tile-cache.js';
import { computeTapeRequestWindow, LIVE_REQUEST_WINDOW, TAPE_REQUEST_LIMITS } from '../src/client/landscape.js';
import { PROTOCOL_VERSION, type Tile } from '../src/shared/types.js';

const tile = (x: number, y: number, terrain: Tile['terrain'] = 'meadow'): Tile =>
  ({ x, y, terrain, moisture: .5, vegetation: .5, food: .2 });

test('V33-1: composeCoherentViewport solo compone el tick y la época vigentes y cuenta las obsoletas', () => {
  const cache = new ClientTileCache();
  assert.equal(cache.maxChunks, 256);
  const old = [tile(0, 0), tile(1, 0)];
  const current = [tile(2, 0, 'soil'), tile(3, 0, 'soil')];
  const otherEpoch = [tile(4, 0, 'water'), tile(5, 0, 'water')];
  cache.ingest(old, 100, 0);
  cache.ingest(current, 200, 0);
  cache.ingest(otherEpoch, 200, 1);

  // Sellos por casilla.
  assert.deepEqual(cache.peekStamp(0, 0), { tile: old[0], tick: 100, epoca: 0 });
  assert.deepEqual(cache.peekStamp(2, 0), { tile: current[0], tick: 200, epoca: 0 });
  assert.deepEqual(cache.peekStamp(4, 0), { tile: otherEpoch[0], tick: 200, epoca: 1 });
  assert.equal(cache.peekStamp(9, 9), undefined);

  // Sin llamadas de 2 argumentos rotas: la época por defecto es 0.
  const legacy = new ClientTileCache();
  const legacyTile = tile(0, 0);
  legacy.ingest([legacyTile], 77);
  assert.deepEqual(legacy.peekStamp(0, 0), { tile: legacyTile, tick: 77, epoca: 0 });

  const composed = cache.composeCoherentViewport(0, 0, 16, 16, 200, 0);
  assert.equal(composed.tiles.length, 2);
  assert.ok(composed.tiles.every(t => current.includes(t)), '0 teselas de t=100 o de época 1');
  assert.equal(composed.staleCount, 4, '2 de t=100 + 2 de época 1');
  assert.equal(composed.coverage, 2 / 256);

  // La otra época compone solo las suyas.
  const epoch1 = cache.composeCoherentViewport(0, 0, 16, 16, 200, 1);
  assert.deepEqual(epoch1.tiles, otherEpoch);
  assert.equal(epoch1.staleCount, 4);

  // composeViewport con `coherent` delega en la misma regla; sin él conserva el comportamiento previo.
  const viaParam = cache.composeViewport(0, 0, 16, 16, undefined, { tick: 200, epoca: 0 });
  assert.deepEqual(viaParam.tiles, composed.tiles);
  assert.equal(viaParam.staleCount, 4);
  const relaxed = cache.composeViewport(0, 0, 16, 16);
  assert.equal(relaxed.tiles.length, 6);

  // Las recién llegadas mandan aunque no estén en caché, y tapan su obsoleta sin contarla dos veces.
  const liveTile = tile(0, 0, 'shelter');
  const withLive = cache.composeCoherentViewport(0, 0, 16, 16, 200, 0, [liveTile]);
  assert.ok(withLive.tiles.includes(liveTile));
  assert.equal(withLive.tiles.length, 3);
  assert.equal(withLive.staleCount, 3, 'la casilla tapada por la viva ya no cuenta como obsoleta');

  // LRU: solo se promueven los trozos leídos con teselas vigentes.
  const lru = new ClientTileCache();
  lru.ingest([tile(0, 0)], 200, 0); // trozo 0:0 vigente
  lru.ingest([tile(16, 0)], 100, 0); // trozo 1:0 obsoleto en (200, 0)
  const before = lru.chunkOrder();
  assert.deepEqual(before, ['0:0', '1:0']);
  const staleOnly = lru.composeCoherentViewport(16, 0, 16, 16, 200, 0);
  assert.equal(staleOnly.tiles.length, 0);
  assert.equal(staleOnly.staleCount, 1);
  assert.deepEqual(lru.chunkOrder(), before, 'un trozo solo obsoleto no se promueve');
  lru.composeCoherentViewport(0, 0, 16, 16, 200, 0);
  assert.deepEqual(lru.chunkOrder(), ['1:0', '0:0'], 'el trozo vigente pasa a más reciente');
});

test('V33-2: computeTapeRequestWindow cubre la vista real en cinta y respeta los límites', () => {
  assert.deepEqual(LIVE_REQUEST_WINDOW, { w: 96, h: 64 });
  assert.deepEqual(TAPE_REQUEST_LIMITS, { maxW: 320, maxH: 240, maxArea: 65536, marginTiles: 16, snap: 16 });

  // 1280×800 a 5 px/tesela: 256×160 visibles -> 288×192 (100 % de la pantalla + 1 trozo de margen).
  const far = computeTapeRequestWindow(500, 400, 1280, 800, 5);
  assert.deepEqual({ w: far.width, h: far.height }, { w: 288, h: 192 });
  assert.ok(far.width >= 256 && far.height >= 160, 'cubre el 100 % visible');
  assert.ok(far.width % 16 === 0 && far.height % 16 === 0 && far.x % 16 === 0 && far.y % 16 === 0);
  assert.ok(far.width <= 320 && far.height <= 240 && far.width * far.height <= 65536);
  assert.ok(far.x <= 500 - 128 && far.x + far.width >= 500 + 128, 'contiene el rectángulo visible en X');
  assert.ok(far.y <= 400 - 80 && far.y + far.height >= 400 + 80, 'contiene el rectángulo visible en Y');

  // Zoom cercano a 32 px/tesela: 40×25 visibles -> ventana compacta, sin desperdiciar bytes.
  const near = computeTapeRequestWindow(500, 400, 1280, 800, 32);
  assert.deepEqual({ w: near.width, h: near.height }, { w: 80, h: 64 });
  assert.ok(near.width * near.height < far.width * far.height);

  // Zoom extremo a 1 px/tesela: acotada a 320×240 y al área máxima, en múltiplos de 16.
  const extreme = computeTapeRequestWindow(0, 0, 1280, 800, 1);
  assert.ok(extreme.width <= 320 && extreme.height <= 240, `${extreme.width}×${extreme.height}`);
  assert.ok(extreme.width * extreme.height <= 65536);
  assert.ok(extreme.width % 16 === 0 && extreme.height % 16 === 0 && extreme.width >= 16 && extreme.height >= 16);

  // Coordenadas negativas: alineación a 16 también por debajo de cero y contención del centro.
  const neg = computeTapeRequestWindow(-100, -50, 1280, 800, 5);
  assert.deepEqual({ w: neg.width, h: neg.height }, { w: 288, h: 192 });
  assert.ok(Number.isInteger(neg.x / 16) && Number.isInteger(neg.y / 16), `${neg.x},${neg.y} alineados a 16`);
  assert.ok(neg.x <= -100 && neg.x + neg.width > -100 && neg.y <= -50 && neg.y + neg.height > -50);
  assert.ok(neg.x <= -100 - 128 && neg.x + neg.width >= -100 + 128);
});

test('V33-3: Landscape en cinta no mezcla ticks y pide la ventana visible real al alejar', { timeout: 60_000 }, async t => {
  if (!existsSync(chromium.executablePath())) { t.skip('Chromium ausente'); return; }
  const server = await createServer();
  await server.listen();
  const browser = await chromium.launch({ headless: true });
  try {
    const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
    await page.addInitScript('window.__name = value => value');
    await page.route('**/__v33.html', route => route.fulfill({
      contentType: 'text/html',
      body: '<!doctype html><body style="margin:0"><canvas style="width:1280px;height:800px"></canvas></body>',
    }));
    await page.goto(new URL('__v33.html', server.resolvedUrls!.local[0]).href);
    const result = await page.evaluate(async version => {
      const landscapePath = '/src/client/landscape.ts', cachePath = '/src/client/tile-cache.ts';
      const { Landscape } = await import(/* @vite-ignore */ landscapePath);
      const { ClientTileCache } = await import(/* @vite-ignore */ cachePath);
      const requested: { x: number; y: number; width: number; height: number }[] = [];
      const renderer: any = new Landscape(document.querySelector('canvas')!, () => {}, (vp: never) => requested.push(vp), undefined, { modo: 'observador' });
      const cache: any = new ClientTileCache();
      renderer.setTileCache(cache);
      renderer.setDvrMode(true);
      const mk = (x: number, y: number) => ({ x, y, terrain: 'meadow', moisture: .5, vegetation: .5, food: .2 });
      const all: ReturnType<typeof mk>[] = [];
      for (let y = 0; y < 64; y++) for (let x = 0; x < 64; x++) all.push(mk(x, y));
      cache.ingest(all, 100, 0);
      const frame = (tick: number, tiles: ReturnType<typeof mk>[], w: number, h: number) => ({
        version, sequence: tick, tick, day: 1, phase: 'day', weather: 'clear',
        width: w, height: h, originX: 0, originY: 0, tiles, people: [], animals: [], structures: [], places: [], events: [], memories: [],
      });
      renderer.update(frame(100, all, 64, 64));
      cancelAnimationFrame(renderer.raf);
      const beforeOutside = renderer.tileAt(40, 40) !== undefined;
      const stampBefore = renderer.chunkStamp.get('5:5');
      // Tick nuevo: el fotograma solo cubre 32×32. Lo de fuera deja de ser vigente, no un mosaico del tick 100.
      const subset = all.filter(tile => tile.x < 32 && tile.y < 32);
      cache.ingest(subset, 200, 0);
      renderer.update(frame(200, subset, 32, 32));
      const insideAfter = renderer.tileAt(10, 10) !== undefined;
      const outsideAfter = renderer.tileAt(40, 40);
      const neighbourOutside = renderer.terrainNeighbour(40, 40);
      const bakedAfterUpdate = renderer.terrainCache.peek('5:5');
      // Ventana pedida a 5 px/tesela: la vista completa (256×160), no 96×64.
      renderer.cam.x = 32; renderer.cam.y = 32; renderer.cam.zoom = 5;
      renderer.reportedWindow = null; renderer.reportedViewport = '';
      renderer.reportViewport();
      const tapeWindow = requested.at(-1) ?? null;
      const cacheCapacity = cache.maxChunks;
      const epoch = renderer.dvrEpoch;
      renderer.destroy();
      return { beforeOutside, stampBefore, insideAfter, outsideAfter: outsideAfter ?? null, neighbourOutside: neighbourOutside ?? null,
        bakedGoneOrBlank: !bakedAfterUpdate || bakedAfterUpdate.canvas.width === 0, tapeWindow, cacheCapacity, epoch };
    }, PROTOCOL_VERSION);
    assert.equal(result.beforeOutside, true);
    assert.equal(result.insideAfter, true, 'lo del tick vigente se sigue viendo');
    assert.equal(result.outsideAfter, null, '0 mezcla de ticks: fuera de la ventana del tick 200 no queda terreno del 100');
    assert.equal(result.neighbourOutside, null, 'la fuente de horneado tampoco lee teselas obsoletas en cinta');
    assert.ok(result.tapeWindow, 'se pidió ventana a la cinta');
    assert.notDeepEqual({ w: result.tapeWindow!.width, h: result.tapeWindow!.height }, { w: 96, h: 64 });
    assert.ok(result.tapeWindow!.width >= 256 && result.tapeWindow!.height >= 160,
      `la ventana ${result.tapeWindow!.width}×${result.tapeWindow!.height} cubre la vista 256×160 a 5 px/tesela`);
    assert.ok(result.tapeWindow!.width <= 320 && result.tapeWindow!.height <= 240 && result.tapeWindow!.width * result.tapeWindow!.height <= 65536);
    assert.ok(result.cacheCapacity >= 1024, `capacidad de caché en cinta: ${result.cacheCapacity}`);
  } finally {
    await browser.close();
    await server.close();
  }
});
