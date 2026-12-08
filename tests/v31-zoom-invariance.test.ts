/**
 * V31 — Frente 1: el terreno se dibuja igual al acercar y alejar.
 *
 * Pruebas puras (sin navegador) de la cadena de mips y su regla de nivel, y una prueba de comportamiento en Chromium sobre
 * el paisaje real: la misma cámara con los mismos datos da los mismos píxeles sea cual sea la rejilla compuesta (historial de
 * zoom/paneo), lo que se ve durante un gesto de zoom es lo que queda al soltar, el mapa es el mismo arte (agua incluida) y
 * no un reclasificado por tesela.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { chromium } from '@playwright/test';
import { createBrowserTestServer as createServer } from './lib/vite.js';
import { downsampleHalf, mipBytes, mipCount, mipLevel } from '../src/client/gpu-terrain.js';
import { ClientTileCache } from '../src/client/tile-cache.js';
import { PROTOCOL_VERSION } from '../src/shared/types.js';

test('mipLevel: una sola regla (la de textureLod con LINEAR_MIPMAP_NEAREST y ampliación NEAREST) para 2D y WebGL2', () => {
  assert.equal(mipLevel(128, 256, 7), 0, 'ampliar: nivel 0 (pixel-art)');
  assert.equal(mipLevel(128, 128, 7), 0);
  assert.equal(mipLevel(128, 100, 7), 0, 'reducir menos de √2 sigue en el nivel 0');
  assert.equal(mipLevel(128, 128 / Math.SQRT2 - .01, 7), 1, 'a partir de √2 se pasa al nivel 1');
  assert.equal(mipLevel(128, 64, 7), 1);
  assert.equal(mipLevel(128, 32, 7), 2);
  assert.equal(mipLevel(128, 1, 7), 7);
  assert.equal(mipLevel(128, .01, 7), 7, 'nunca pasa del último nivel');
  assert.equal(mipLevel(128, 0, 7), 0, 'sin tamaño en pantalla no hay nivel que elegir');
  assert.equal(mipLevel(128, Number.NaN, 7), 0);
  // La elección es monótona en el zoom: alejar nunca vuelve a un nivel más fino.
  let last = 0;
  for (let screen = 512; screen >= 1; screen *= .97) { const level = mipLevel(128, screen, 7); assert.ok(level >= last); last = level; }
  // Suelo (128 px por trozo de 8 teselas) y copas (16 px por tesela) eligen el mismo nivel con el mismo zoom.
  for (let zoom = 3; zoom <= 40; zoom += .37) assert.equal(mipLevel(128, 8 * zoom, Infinity), mipLevel(16, zoom, Infinity));
});

test('downsampleHalf promedia 2×2 en premultiplicado: un borde transparente no oscurece y el color medio se conserva', () => {
  // 2×2: un píxel rojo opaco y tres transparentes con basura de color → rojo puro con ¼ de alfa (no rojo oscuro).
  const edge = downsampleHalf(new Uint8ClampedArray([255, 0, 0, 255, 0, 0, 0, 0, 0, 255, 0, 0, 12, 34, 56, 0]), 2, 2);
  assert.deepEqual([...edge.data], [255, 0, 0, 64]);
  // Un tablero de dos colores se reduce a su media exacta.
  const board = new Uint8ClampedArray(4 * 4 * 4);
  for (let i = 0; i < 16; i++) { const on = ((i % 4) + Math.floor(i / 4)) % 2 === 0; board.set(on ? [200, 100, 50, 255] : [100, 50, 150, 255], i * 4); }
  const half = downsampleHalf(board, 4, 4);
  assert.equal(half.width, 2); assert.equal(half.height, 2);
  for (let i = 0; i < 4; i++) assert.deepEqual([...half.data.slice(i * 4, i * 4 + 4)], [150, 75, 100, 255]);
  // Lados impares: se repite la última fila/columna (sin leer fuera ni perder la media).
  const odd = downsampleHalf(new Uint8ClampedArray(3 * 3 * 4).fill(90), 3, 3);
  assert.equal(odd.width, 2); assert.equal(odd.height, 2);
  assert.ok([...odd.data].every(v => v === 90));
  // Toda la cadena de un trozo cabe en 4/3 de su nivel 0 y llega a 1×1.
  assert.equal(mipCount(128, 128), 7);
  assert.equal(mipCount(160, 192), 8);
  assert.ok(mipBytes(128, 128) < 128 * 128 * 4 * 4 / 3 + 8);
});

test('la caché de teselas avisa cuando cambia QUÉ se conoce, no cuando cambia un valor', () => {
  const cache = new ClientTileCache(2);
  const tile = (x: number, y: number, food = 0) => ({ x, y, terrain: 'meadow' as const, vegetation: .5, moisture: .5, food });
  const r0 = cache.knowledgeRevision;
  cache.ingest([tile(0, 0), tile(1, 0)], 1);
  const r1 = cache.knowledgeRevision;
  assert.ok(r1 > r0, 'casillas nuevas');
  cache.ingest([tile(0, 0, .9)], 2);
  assert.equal(cache.knowledgeRevision, r1, 'mismo conocimiento, otro valor: la niebla no se rehace');
  cache.ingest([tile(40, 0)], 3); cache.ingest([tile(80, 0)], 4); // expulsa el trozo más antiguo
  const r2 = cache.knowledgeRevision;
  assert.ok(r2 > r1 + 1, 'una expulsión también cambia lo conocido');
  cache.clear();
  assert.ok(cache.knowledgeRevision > r2);
});

test('el paisaje ya no tiene un segundo clasificador ni un repintado diferido por zoom', () => {
  const source = readFileSync(new URL('../src/client/landscape.ts', import.meta.url), 'utf8');
  const code = source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');
  for (const gone of ['coarseGround(', 'drawGroundPreview(', 'reducedTerrain(', 'ZOOM_SETTLE_MS', 'zoomSettled'])
    assert.ok(!code.includes(gone), `${gone} ya no existe en el código del paisaje`);
  const fog = code.slice(code.indexOf('private featherUnknown('), code.indexOf('private sceneBounds('));
  assert.ok(fog.length > 0 && !/this\.grid\b/.test(fog), 'la niebla no lee la rejilla compuesta');
  const gpu = readFileSync(new URL('../src/client/gpu-terrain.ts', import.meta.url), 'utf8');
  assert.match(gpu, /generateMipmap/); assert.match(gpu, /LINEAR_MIPMAP_NEAREST/); assert.match(gpu, /textureLod/);
});

interface InvarianceResult {
  tiers: Record<string, string>;
  gridDiffs: { zoom: number; grid: string; differing: number; pixels: number }[];
  gesture: { zoom: number; differing: number; pixels: number; pending: boolean }[];
  mapJump: { far: string; map: string; maxBlockDelta: number; meanBlockDelta: number; blocks: number };
  water: { far: number; map: number };
  coarseTiles: number;
  mapReturn: { rebuilt: number; differing: number };
  errors: string[];
}

test('Chromium: misma cámara y mismos datos = mismos píxeles en near, far y map; el gesto no se repinta al soltar', { timeout: 300_000 }, async t => {
  if (!existsSync(chromium.executablePath())) { t.skip('Chromium ausente: la invariancia al zoom en el navegador no se ejecutó.'); return; }
  const server = await createServer();
  await server.listen();
  const browser = await chromium.launch({ headless: true });
  try {
    const page = await browser.newPage({ viewport: { width: 640, height: 400 }, deviceScaleFactor: 1, reducedMotion: 'reduce' });
    const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
    await page.addInitScript('window.__name = value => value');
    await page.route('**/__v31_zoom.html', route => route.fulfill({ contentType: 'text/html',
      body: '<!doctype html><body style="margin:0"><canvas style="position:absolute;inset:0;width:100%;height:100%"></canvas></body>' }));
    await page.goto(new URL('__v31_zoom.html', server.resolvedUrls!.local[0]).href);
    const result = await page.evaluate(async version => {
      const landscapePath = '/src/client/landscape.ts', cachePath = '/src/client/tile-cache.ts';
      const { Landscape } = await import(/* @vite-ignore */ landscapePath);
      const { ClientTileCache } = await import(/* @vite-ignore */ cachePath);
      // Mundo determinista: un río serpenteante con charcas, bosque con árboles, pradera, un camino y un cultivo.
      const W = 320, H = 224, rand = (x: number, y: number, s: number) => { const v = Math.sin(x * 127.1 + y * 311.7 + s * 74.7) * 43758.5453; return v - Math.floor(v); };
      const tiles: Record<string, unknown>[] = [];
      for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
        const river = Math.abs(y - (H / 2 + Math.sin(x / 17) * 22)) < 3.2 + Math.sin(x / 9);
        const pond = (x - 90) ** 2 + (y - 60) ** 2 < 60 || (x - 230) ** 2 + (y - 170) ** 2 < 90;
        const water = river || pond, forest = !water && (Math.sin(x / 23) + Math.cos(y / 19)) > .6, r = rand(x, y, 1);
        const road = !water && y === 40 && x > 20 && x < 300, crop = !water && !forest && x > 200 && x < 216 && y > 20 && y < 34;
        tiles.push({ x, y, terrain: water ? 'water' : 'meadow', biome: water ? (pond ? 'wetland' : 'ocean') : forest ? 'forest' : 'grassland',
          feature: forest ? (r < .3 ? 'pine' : 'tree') : 'none', wood: forest ? 6 + Math.floor(r * 8) : 0, growth: .5 + r * .5,
          vegetation: water ? 0 : .3 + r * .6, moisture: water ? 1 : .35 + rand(x, y, 2) * .4, food: crop ? .8 : .2, fertility: .6,
          cultivation: crop ? .8 : 0, traffic: road ? .6 : 0, paved: 0, drinkingWater: water ? 1 : 0, elevation: .3 + rand(x, y, 3) * .1, variety: Math.floor(r * 4) });
      }
      const cache = new ClientTileCache(4096);
      cache.ingest(tiles as never, 1);
      const canvas = document.querySelector('canvas')!;
      const r: any = new Landscape(canvas, () => {}, undefined, undefined, { modo: 'completo' });
      r.setTileCache(cache);
      r.setGraphicsSettings({ ...r.graphicsSettings, minZoom: 2, atmosphere: false, shadows: false, vegetationSway: false, waterRipples: false });
      r.resize(); r.reduceMotion = true;
      const CX = 150.5, CY = 104.5, OX = 102, OY = 72;
      const windowTiles = tiles.filter(t => (t.x as number) >= OX && (t.x as number) < OX + 96 && (t.y as number) >= OY && (t.y as number) < OY + 64);
      r.update({ version, sequence: 1, tick: 1, day: 1, phase: 'day', weather: 'clear', width: 96, height: 64, originX: OX, originY: OY,
        tiles: windowTiles, people: [], animals: [], structures: [], places: [], events: [], memories: [] });
      let clock = 1000;
      const frame = (dt = 16) => { clock += dt; r.frame(clock); cancelAnimationFrame(r.raf); };
      const camera = (zoom: number) => { r.focusTo = null; r.followedId = null; r.cam.x = CX; r.cam.y = CY; r.cam.zoom = zoom; };
      const settle = () => { for (let i = 0; i < 4000 && (r.bakePending || r.pendingPrep?.length || i < 3); i++) frame(); frame(); };
      const pixels = (): Uint8ClampedArray => r.ctx.getImageData(0, 0, canvas.width, canvas.height).data;
      const differing = (a: Uint8ClampedArray, b: Uint8ClampedArray) => { let n = 0; for (let i = 0; i < a.length; i += 4) if (a[i] !== b[i] || a[i + 1] !== b[i + 1] || a[i + 2] !== b[i + 2]) n++; return n; };
      const out: InvarianceResult = { tiers: {}, gridDiffs: [], gesture: [], mapJump: { far: '', map: '', maxBlockDelta: 0, meanBlockDelta: 0, blocks: 0 }, water: { far: 0, map: 0 }, coarseTiles: 0, mapReturn: { rebuilt: -1, differing: -1 }, errors: [] };

      // 1) Misma cámara, otra rejilla compuesta (la del servidor, una holgada y una desplazada): 0 píxeles distintos.
      for (const zoom of [32, 12, 5]) {
        camera(zoom); settle();
        out.tiers[zoom] = r.lodTier();
        const reference = pixels().slice();
        const v = r.visibleBounds();
        const grids: Record<string, [number, number, number, number]> = {
          servidor: [OX, OY, 96, 64], holgada: [v.x0 - 40, v.y0 - 40, v.x1 - v.x0 + 81, v.y1 - v.y0 + 81], desplazada: [v.x0 - 3, v.y0 - 13, v.x1 - v.x0 + 25, v.y1 - v.y0 + 19],
        };
        for (const [name, [x, y, w, h]] of Object.entries(grids)) {
          r.setWindow(x, y, w, h, cache.composeViewport(x, y, w, h).tiles); r.bakeGround(false); r.sceneKey = '';
          settle();
          out.gridDiffs.push({ zoom, grid: name, differing: differing(reference, pixels()), pixels: reference.length / 4 });
          r.composeWindow(r.visibleBounds(), []); settle();
        }
      }
      // 2) Durante el gesto frente a 300 ms después de soltar (lejos y mapa, con lo visible ya horneado).
      for (const zoom of [12, 8, 5]) {
        camera(zoom); settle(); camera(16); settle(); // se vuelve a un zoom ya visitado, como al ir y venir con la rueda
        camera(zoom); frame();
        const during = pixels().slice(), pending = !!r.bakePending;
        frame(300);
        out.gesture.push({ zoom, differing: differing(during, pixels()), pixels: during.length / 4, pending });
      }
      // 2b) Salir del mapa a cerca y volver: los trozos recuperan su sello y nada se rehornea ni se recompone.
      camera(5); settle(); camera(32); settle();
      const work = () => { const c = r.getPerfCounters(); return c.terrainBakes + c.mapChunkBuilds + c.canopyChunkBuilds; };
      const before = work(); camera(5); frame(); const firstFrame = pixels().slice(); settle();
      // La re-firma de la ventana puede repartirse en varios fotogramas (según la CPU); lo que no puede es cambiar lo que se ve.
      out.mapReturn = { rebuilt: work() - before, differing: differing(firstFrame, pixels()) };
      // 3) Cruce far → map: medias por bloque de 8×8 teselas del mundo y agua aparente.
      const blockMeans = (data: Uint8ClampedArray) => {
        const means: number[][] = [];
        for (let by = 0; by < 3; by++) for (let bx = 0; bx < 6; bx++) {
          const wx = Math.floor(CX) - 24 + bx * 8, wy = Math.floor(CY) - 12 + by * 8;
          const sx0 = Math.round((wx - r.cam.x) * r.cam.zoom + r.cssW / 2), sy0 = Math.round((wy - r.cam.y) * r.cam.zoom + r.cssH / 2);
          const sx1 = Math.round((wx + 8 - r.cam.x) * r.cam.zoom + r.cssW / 2), sy1 = Math.round((wy + 8 - r.cam.y) * r.cam.zoom + r.cssH / 2);
          let rr = 0, gg = 0, bb = 0, n = 0;
          for (let y = sy0; y < sy1; y++) for (let x = sx0; x < sx1; x++) { const o = (y * canvas.width + x) * 4; rr += data[o]!; gg += data[o + 1]!; bb += data[o + 2]!; n++; }
          means.push([rr / n, gg / n, bb / n]);
        }
        return means;
      };
      const water = (data: Uint8ClampedArray) => {
        let n = 0;
        for (let y = Math.floor(CY) - 24; y < Math.floor(CY) + 24; y++) for (let x = Math.floor(CX) - 40; x < Math.floor(CX) + 40; x++) for (const [fx, fy] of [[.25, .25], [.75, .75]]) {
          const sx = Math.floor((x + fx - r.cam.x) * r.cam.zoom + r.cssW / 2), sy = Math.floor((y + fy - r.cam.y) * r.cam.zoom + r.cssH / 2);
          if (sx < 0 || sy < 0 || sx >= canvas.width || sy >= canvas.height) continue;
          const o = (sy * canvas.width + sx) * 4; if (data[o + 2]! > data[o]! + 8 && data[o + 2]! >= data[o + 1]! - 30) n++;
        }
        return n;
      };
      // Encuadre y zoom de la frontera far/map (MAP_ZOOM = 7): un paso de rueda a cada lado.
      camera(7.27); settle(); out.mapJump.far = r.lodTier(); const far = pixels().slice(); const farMeans = blockMeans(far); out.water.far = water(far);
      camera(6.77); settle(); out.mapJump.map = r.lodTier(); const map = pixels().slice(); const mapMeans = blockMeans(map); out.water.map = water(map);
      const deltas = farMeans.map((m, i) => Math.hypot(m[0]! - mapMeans[i]![0]!, m[1]! - mapMeans[i]![1]!, m[2]! - mapMeans[i]![2]!));
      out.mapJump.maxBlockDelta = Math.max(...deltas); out.mapJump.meanBlockDelta = deltas.reduce((a, b) => a + b, 0) / deltas.length; out.mapJump.blocks = deltas.length;
      // Un mapa reclasificado pintaría bloques de color plano por tesela (8×8 px idénticos a 8 px/tesela): se cuentan.
      camera(4); settle();
      { const data = pixels(); let flat = 0, land = 0; const z = r.cam.zoom;
        for (let ty = Math.floor(CY) - 20; ty < Math.floor(CY) + 20; ty++) for (let tx = Math.floor(CX) - 40; tx < Math.floor(CX) + 40; tx++) {
          if (tiles[ty * W + tx]!.terrain === 'water') continue;
          land++;
          const sx = Math.ceil((tx - r.cam.x) * z + r.cssW / 2), sy = Math.ceil((ty - r.cam.y) * z + r.cssH / 2);
          const o0 = (sy * canvas.width + sx) * 4; let same = true;
          for (let y = 0; y < z - 1 && same; y++) for (let x = 0; x < z - 1 && same; x++) { const o = ((sy + y) * canvas.width + sx + x) * 4; same = data[o] === data[o0] && data[o + 1] === data[o0 + 1] && data[o + 2] === data[o0 + 2]; }
          if (same) flat++;
        }
        out.coarseTiles = flat / Math.max(1, land); }
      r.destroy();
      return out;
    }, PROTOCOL_VERSION) as InvarianceResult;
    t.diagnostic(JSON.stringify(result));
    assert.deepEqual(errors, []);
    assert.equal(result.tiers['32'], 'near'); assert.equal(result.tiers['12'], 'far'); assert.equal(result.tiers['5'], 'map');
    for (const row of result.gridDiffs) assert.equal(row.differing, 0, `z${row.zoom} con la rejilla «${row.grid}»: ${row.differing} de ${row.pixels} píxeles distintos`);
    for (const row of result.gesture) {
      assert.equal(row.differing, 0, `z${row.zoom}: ${row.differing} píxeles cambian 300 ms después de soltar la rueda`);
    }
    assert.deepEqual(result.mapJump.far && result.mapReturn, { rebuilt: 0, differing: 0 }, 'volver al mapa no rehornea ni recompone nada y su primer fotograma ya es el definitivo');
    assert.equal(result.mapJump.far, 'far'); assert.equal(result.mapJump.map, 'map');
    assert.ok(result.mapJump.maxBlockDelta < 2, `far→map: salto máximo por bloque de 8×8 teselas ${result.mapJump.maxBlockDelta.toFixed(2)} RGB (< 2)`);
    assert.ok(result.water.far > 50 && result.water.map >= result.water.far * .85, `el agua sobrevive al mapa: ${result.water.map} frente a ${result.water.far}`);
    assert.ok(result.coarseTiles < .2, `el mapa no son teselas de tierra de color plano: ${(result.coarseTiles * 100).toFixed(1)} %`);
  } finally { await browser.close(); await server.close(); }
});
