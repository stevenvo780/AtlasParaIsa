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
import { BoundedCache, GpuTerrain, downsampleHalf, mipBytes, mipCount, mipLevel } from '../src/client/gpu-terrain.js';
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

/* ------------------------------------------------------------------ */
/* Revisión cruzada (Codex Sol) sobre V31: siete hallazgos             */
/* ------------------------------------------------------------------ */

test('BoundedCache.protect: lo visible no se expulsa, la caché crece mientras haga falta y vuelve a su tope', () => {
  const released: string[] = [];
  const cache = new BoundedCache<number>(3, (_value, key) => released.push(key));
  for (const key of ['a', 'b', 'c']) cache.set(key, 1);
  cache.protect(new Set(['a', 'b', 'c', 'd', 'e']));
  cache.set('d', 1); cache.set('e', 1);
  assert.equal(cache.size, 5, 'cinco claves protegidas con tope 3: crece en vez de expulsar lo que se ve');
  assert.deepEqual(released, []);
  cache.set('x', 1);
  assert.deepEqual(released, ['x'], 'lo no protegido es lo único que se desaloja, aunque sea lo más reciente');
  cache.protect(new Set(['d', 'e']));
  assert.equal(cache.size, 3, 'al dejar de verse, vuelve al tope');
  assert.deepEqual(released, ['x', 'a', 'b'], 'desaloja de lo más antiguo a lo más reciente, saltando lo protegido');
  cache.protect(null); cache.set('f', 1);
  assert.equal(cache.size, 3);
  assert.equal(cache.peek('c'), undefined);
});

/** Un WebGL2 de mentira: lo justo para que `GpuTerrain.render` dibuje y suba texturas, con errores programables. */
function fakeGl(errors: number[] = []) {
  const calls: string[] = [];
  const gl: Record<string, unknown> = {
    NO_ERROR: 0, INVALID_VALUE: 0x501, TEXTURE_2D: 1, RGBA: 2, UNSIGNED_BYTE: 3, TEXTURE_MIN_FILTER: 4, TEXTURE_MAG_FILTER: 5, LINEAR_MIPMAP_NEAREST: 6,
    NEAREST: 7, TEXTURE_WRAP_S: 8, TEXTURE_WRAP_T: 9, CLAMP_TO_EDGE: 10, COLOR_BUFFER_BIT: 11, TRIANGLES: 12,
    viewport() {}, clearColor() {}, clear() {}, useProgram() {}, uniform1f() {}, uniform2f() {}, uniform4f() {}, texParameteri() {}, bindTexture() {},
    createTexture: () => ({}), deleteTexture() {},
    texImage2D: () => { calls.push('texImage2D'); }, generateMipmap: () => { calls.push('generateMipmap'); },
    drawArrays: () => { calls.push('draw'); }, getError: () => errors.shift() ?? 0,
  };
  return { gl, calls };
}

/** `GpuTerrain` sin DOM: el estado que deja `initialize` con un programa enlazado. */
function headlessGpu(gl: Record<string, unknown>): GpuTerrain {
  const gpu = Object.create(GpuTerrain.prototype) as GpuTerrain & Record<string, unknown>;
  Object.assign(gpu, { gl, program: {}, status: 'hardware', textures: new Map(), bytes: 0, drawCalls: 0, uploads: 0, destroyed: false,
    canvas: { style: {} }, rect: null, viewport: null, lod: null });
  return gpu;
}

test('GpuTerrain: una subida inválida (lienzo 0×0 o error de WebGL) no queda registrada y se reintenta', () => {
  const camera = { x: 4, y: 4, zoom: 16, width: 256, height: 256, dpr: 1 };
  const raster = (width: number, revision: number) => ({ key: '0:0', revision, x: 0, y: 0, canvas: { width, height: width } as HTMLCanvasElement });
  // 1) Lienzo liberado (0×0): ni textura, ni subida, ni dibujo; `upload` devuelve false sin tocar WebGL.
  const empty = fakeGl(), gpu = headlessGpu(empty.gl);
  assert.equal(gpu.render([raster(0, 1)], camera), true);
  assert.deepEqual(empty.calls, []);
  assert.equal(gpu.textureCount, 0); assert.equal(gpu.uploads, 0); assert.equal(gpu.textureBytes, 0);
  const item = { revision: -1, bytes: 0 };
  assert.equal((gpu as unknown as { upload(gl: unknown, item: unknown, chunk: unknown): boolean }).upload(empty.gl, item, raster(0, 1)), false);
  assert.deepEqual(item, { revision: -1, bytes: 0 });
  // 2) WebGL rechaza la subida: revisión y bytes sin registrar y nada dibujado (una textura incompleta se vería negra).
  const failing = fakeGl([0x501]), gpu2 = headlessGpu(failing.gl);
  gpu2.render([raster(128, 7)], camera);
  assert.deepEqual(failing.calls, ['texImage2D', 'generateMipmap']);
  assert.equal(gpu2.uploads, 0); assert.equal(gpu2.textureBytes, 0); assert.equal(gpu2.drawCalls, 0);
  // 3) El fotograma siguiente lo reintenta y, ahora sí, registra la revisión y los bytes de la cadena de mips.
  gpu2.render([raster(128, 7)], camera);
  assert.equal(gpu2.uploads, 1); assert.equal(gpu2.textureBytes, mipBytes(128, 128)); assert.equal(gpu2.drawCalls, 1);
  gpu2.render([raster(128, 7)], camera);
  assert.equal(gpu2.uploads, 1, 'misma revisión: no se vuelve a subir');
  // 4) Un rectángulo degenerado (el trozo ocupa menos de un píxel) no se sube ni se dibuja.
  const tiny = fakeGl(), gpu3 = headlessGpu(tiny.gl);
  gpu3.render([raster(128, 1)], { ...camera, zoom: .01 });
  assert.deepEqual(tiny.calls, []); assert.equal(gpu3.textureCount, 0);
});

/** Página con el paisaje real y un generador de mundo determinista (río, charcas, bosque, camino, cultivo). */
async function openLandscapePage(browser: import('@playwright/test').Browser, base: string, viewport: { width: number; height: number }, dpr: number) {
  const page = await browser.newPage({ viewport, deviceScaleFactor: dpr, reducedMotion: 'reduce' });
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await page.addInitScript('window.__name = value => value');
  await page.route('**/__v31_review.html', route => route.fulfill({ contentType: 'text/html',
    body: '<!doctype html><body style="margin:0"><canvas id="a" style="position:absolute;inset:0;width:100%;height:100%"></canvas><div style="position:absolute;inset:0;visibility:hidden"><canvas id="b" style="width:100%;height:100%"></canvas></div></body>' }));
  await page.goto(new URL('__v31_review.html', base).href);
  await page.evaluate(async () => {
    const { Landscape } = await import(/* @vite-ignore */ '/src/client/landscape.ts' as string);
    const { ClientTileCache } = await import(/* @vite-ignore */ '/src/client/tile-cache.ts' as string);
    const { PROTOCOL_VERSION } = await import(/* @vite-ignore */ '/src/shared/types.ts' as string);
    const rand = (x: number, y: number, s: number) => { const v = Math.sin(x * 127.1 + y * 311.7 + s * 74.7) * 43758.5453; return v - Math.floor(v); };
    const tileAt = (x: number, y: number, H: number, forestCut = .6) => {
      const river = Math.abs(y - (H / 2 + Math.sin(x / 17) * 22)) < 3.2 + Math.sin(x / 9);
      const pond = (x - 90) ** 2 + (y - 60) ** 2 < 60 || (x - 230) ** 2 + (y - 170) ** 2 < 90;
      const water = river || pond, forest = !water && (Math.sin(x / 23) + Math.cos(y / 19)) > forestCut, r = rand(x, y, 1);
      const road = !water && y === 40 && x > 20 && x < 300, crop = !water && !forest && x > 200 && x < 216 && y > 20 && y < 34;
      return { x, y, terrain: water ? 'water' : 'meadow', biome: water ? (pond ? 'wetland' : 'ocean') : forest ? 'forest' : 'grassland',
        feature: forest ? (r < .3 ? 'pine' : 'tree') : 'none', wood: forest ? 6 + Math.floor(r * 8) : 0, growth: .5 + r * .5,
        vegetation: water ? 0 : .3 + r * .6, moisture: water ? 1 : .35 + rand(x, y, 2) * .4, food: crop ? .8 : .2, fertility: .6,
        cultivation: crop ? .8 : 0, traffic: road ? .6 : 0, paved: 0, drinkingWater: water ? 1 : 0, elevation: .3 + rand(x, y, 3) * .1, variety: Math.floor(r * 4) };
    };
    const world = (W: number, H: number, forestCut?: number) => { const tiles = []; for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) tiles.push(tileAt(x, y, H, forestCut)); return tiles; };
    const boot = (canvasId: string, cache: unknown, tiles: Record<string, number>[], OX: number, OY: number, w: number, h: number) => {
      const canvas = document.getElementById(canvasId) as HTMLCanvasElement;
      const r: any = new Landscape(canvas, () => {}, undefined, undefined, { modo: 'completo' });
      r.setTileCache(cache);
      // `maxDpr: 2` para que la página a DPR 2 se dibuje de verdad a DPR 2 (por defecto se recorta a 1,5).
      r.setGraphicsSettings({ ...r.graphicsSettings, minZoom: 2, maxDpr: 2, atmosphere: false, shadows: false, vegetationSway: false, waterRipples: false });
      r.resize(); r.reduceMotion = true;
      const windowTiles = tiles.filter(t => t.x! >= OX && t.x! < OX + w && t.y! >= OY && t.y! < OY + h);
      r.update({ version: PROTOCOL_VERSION, sequence: 1, tick: 1, day: 1, phase: 'day', weather: 'clear', width: w, height: h, originX: OX, originY: OY,
        tiles: windowTiles, people: [], animals: [], structures: [], places: [], events: [], memories: [] });
      cancelAnimationFrame(r.raf);
      let clock = 1000;
      const frame = (dt = 16) => { clock += dt; const t0 = performance.now(); r.frame(clock); cancelAnimationFrame(r.raf); return performance.now() - t0; };
      const camera = (x: number, y: number, zoom: number) => { r.focusTo = null; r.followedId = null; r.cam.x = x; r.cam.y = y; r.cam.zoom = zoom; };
      const settle = (max = 4000) => { let i = 0; for (; i < max && (r.bakePending || r.pendingPrep?.length || i < 3); i++) frame(); frame(); return i; };
      const pixels = (): Uint8ClampedArray => r.ctx.getImageData(0, 0, canvas.width, canvas.height).data;
      return { r, canvas, frame, camera, settle, pixels };
    };
    const differing = (a: Uint8ClampedArray, b: Uint8ClampedArray) => { let n = 0; for (let i = 0; i < a.length; i += 4) if (a[i] !== b[i] || a[i + 1] !== b[i + 1] || a[i + 2] !== b[i + 2]) n++; return n; };
    (window as any).__v31 = { ClientTileCache, world, boot, differing };
  });
  return { page, errors };
}

test('Chromium (revisión): mapa 4K a z4 sin expulsar lo visible, presupuesto acotado y convergencia a 0 con la cámara quieta', { timeout: 600_000 }, async t => {
  if (!existsSync(chromium.executablePath())) { t.skip('Chromium ausente: la convergencia del mapa 4K no se ejecutó.'); return; }
  const server = await createServer();
  await server.listen();
  const browser = await chromium.launch({ headless: true });
  try {
    const { page, errors } = await openLandscapePage(browser, server.resolvedUrls!.local[0]!, { width: 3840, height: 2160 }, 1);
    const result = await page.evaluate(() => {
      const { ClientTileCache, world, boot } = (window as any).__v31;
      // Mundo de 1 024 × 576 teselas, todo conocido por la caché: a z4 en 3 840 × 2 160 se ven 31 × 18 bloques del mapa.
      const W = 1024, H = 576, tiles = world(W, H, 1.2), cache = new ClientTileCache(4096);
      cache.ingest(tiles, 1);
      const { r, frame, camera } = boot('a', cache, tiles, 464, 256, 96, 64);
      camera(W / 2 + .5, H / 2 + .5, 4);
      const work = () => { const c = r.getPerfCounters(); return { maps: c.mapChunkBuilds, bakes: c.terrainBakes, canopies: c.canopyChunkBuilds }; };
      const times: number[] = [], buildsPerFrame: number[] = [];
      let frames = 0;
      for (; frames < 20000 && (frames < 3 || r.bakePending || r.pendingPrep?.length); frames++) {
        const before = work().maps; times.push(frame()); buildsPerFrame.push(work().maps - before);
      }
      const v = r.visibleBounds(), BLOCK = 32;
      const visibleBlocks = (Math.floor(Math.min(v.x1, W - 1) / BLOCK) - Math.floor(Math.max(v.x0, 0) / BLOCK) + 1) * (Math.floor(Math.min(v.y1, H - 1) / BLOCK) - Math.floor(Math.max(v.y0, 0) / BLOCK) + 1);
      const steadyFrom = work();
      for (let i = 0; i < 40; i++) frame();
      const steadyTo = work();
      const sizeInMap = r.mapCache.size, tier = r.lodTier();
      // Al salir del mapa, la protección se retira y la caché vuelve a su tope nominal.
      camera(W / 2 + .5, H / 2 + .5, 32); frame(); frame();
      const sizeAfter = r.mapCache.size;
      const sorted = [...times].sort((a, b) => a - b);
      r.destroy();
      return { tier, frames, visibleBlocks, sizeInMap, sizeAfter, steady: { maps: steadyTo.maps - steadyFrom.maps, bakes: steadyTo.bakes - steadyFrom.bakes, canopies: steadyTo.canopies - steadyFrom.canopies },
        maxBuildsPerFrame: Math.max(...buildsPerFrame), totalBuilds: steadyFrom.maps, p50: sorted[Math.floor(sorted.length / 2)], p95: sorted[Math.floor(sorted.length * .95)], max: sorted[sorted.length - 1], maxAt: times.indexOf(sorted[sorted.length - 1]!), slowFrames: times.filter(ms => ms > 100).length };
    });
    t.diagnostic(JSON.stringify(result));
    assert.deepEqual(errors, []);
    assert.equal(result.tier, 'map');
    assert.ok(result.visibleBlocks > 300, `bloques visibles a z4 en 4K: ${result.visibleBlocks}`);
    assert.ok(result.frames < 20000, 'el trabajo pendiente converge a 0 con la cámara quieta');
    assert.ok(result.sizeInMap >= result.visibleBlocks, `la caché del mapa retiene todo lo visible (${result.sizeInMap} ≥ ${result.visibleBlocks}) aunque supere su tope de 256`);
    assert.deepEqual(result.steady, { maps: 0, bakes: 0, canopies: 0 }, 'sin thrash: con la cámara quieta y todo compuesto no se recompone ni rehornea nada');
    assert.ok(result.totalBuilds <= result.visibleBlocks * 1.05, `cada bloque visible se compone una vez (${result.totalBuilds} composiciones para ${result.visibleBlocks} bloques)`);
    assert.ok(result.maxBuildsPerFrame <= 64, `presupuesto por fotograma: como mucho ${result.maxBuildsPerFrame} bloques compuestos en un fotograma (antes, cientos)`);
    assert.ok(result.sizeAfter <= 256, `fuera del mapa la caché vuelve a su tope: ${result.sizeAfter}`);
  } finally { await browser.close(); await server.close(); }
});

test('Chromium (revisión): expulsar un vecino de la caché re-sella el trozo adyacente y su arte coincide con el recálculo limpio', { timeout: 300_000 }, async t => {
  if (!existsSync(chromium.executablePath())) { t.skip('Chromium ausente: la invalidación por expulsión no se ejecutó.'); return; }
  const server = await createServer();
  await server.listen();
  const browser = await chromium.launch({ headless: true });
  try {
    const { page, errors } = await openLandscapePage(browser, server.resolvedUrls!.local[0]!, { width: 640, height: 400 }, 1);
    const result = await page.evaluate(() => {
      const { ClientTileCache, world, boot } = (window as any).__v31;
      const tiles = world(176, 16) as { x: number; y: number; terrain: string }[];
      const strip = (cx: number) => tiles.filter(t => t.x >= cx * 16 && t.x < cx * 16 + 16);
      // Caché de 4 trozos de 16×16: entran los trozos 0, 1, 2 y 5 (el 0 es el menos reciente).
      const cache = new ClientTileCache(4);
      for (const cx of [0, 1, 2, 5]) cache.ingest(strip(cx), 1);
      const make = (id: string) => {
        const app = boot(id, cache, tiles, 16, 0, 16, 16);
        app.camera(24, 8, 32);
        // La rejilla es exactamente el trozo 1 de la caché (x 16…31): el trozo de arte 2:0 lee su borde x = 15 de la caché.
        app.r.setWindow(16, 0, 16, 16, strip(1)); app.r.bakeGround(true); app.r.syncTerrain(Infinity);
        return app;
      };
      const raster = (r: any, key: string) => { const c = r.terrainCache.peek(key).canvas as HTMLCanvasElement; return Array.from(c.getContext('2d')!.getImageData(0, 0, c.width, c.height).data); };
      const same = (a: number[], b: number[]) => a.length === b.length && a.every((v, i) => v === b[i]);
      const sameRefs = (a: unknown[], b: unknown[]) => a.length === b.length && a.every((v, i) => v === b[i]);
      const { r } = make('a');
      const stamp0 = r.chunkStamp.get('2:0'), right0 = r.chunkStamp.get('3:0'), raster0 = raster(r, '2:0'), fog0 = r.knowledgeRevision;
      // Mapa: la pieza del trozo 2:0 se copia con su sello vigente.
      const drawMap = () => { r.cam.x = 24; r.cam.y = 8; r.cam.zoom = 6; for (let i = 0; i < 400 && (i === 0 || r.bakePending); i++) r.drawMapChunks(r.ctx); };
      drawMap();
      const piece0 = r.mapPieces.peek('2:0')?.groundStamp;
      // Expulsión: llega un trozo nuevo y sale el 0 (el borde izquierdo de 2:0 deja de conocerse).
      cache.ingest(strip(10), 2);
      const evicted = !cache.has(0, 0);
      r.cam.zoom = 32; r.syncTerrain(Infinity);
      const stamp1 = r.chunkStamp.get('2:0'), right1 = r.chunkStamp.get('3:0');
      const refsMatch = sameRefs(r.chunkRefs.get('2:0'), r.chunkTileRefs(16, 0));
      const bakedWithStamp = r.terrainCache.peek('2:0').stamp === stamp1;
      const clean = make('b');
      const afterEviction = { raster: same(raster(r, '2:0'), raster(clean.r, '2:0')), signature: r.chunkSignature(16, 0) === clean.r.chunkSignature(16, 0), changed: !same(raster0, raster(r, '2:0')) };
      drawMap();
      const piece1 = r.mapPieces.peek('2:0')?.groundStamp;
      clean.r.destroy();
      // Alta con cambio: vuelve el trozo 0 con la columna x = 15 convertida en agua.
      cache.ingest(strip(0).map(t => t.x === 15 ? { ...t, terrain: 'water', biome: 'ocean', moisture: 1, vegetation: 0, feature: 'none', wood: 0, drinkingWater: 1 } : t), 3);
      r.cam.zoom = 32; r.syncTerrain(Infinity);
      const stamp2 = r.chunkStamp.get('2:0');
      const clean2 = make('b');
      const afterChange = { raster: same(raster(r, '2:0'), raster(clean2.r, '2:0')), signature: r.chunkSignature(16, 0) === clean2.r.chunkSignature(16, 0), refs: sameRefs(r.chunkRefs.get('2:0'), r.chunkTileRefs(16, 0)) };
      clean2.r.destroy();
      const fog1 = r.knowledgeRevision;
      r.destroy();
      return { evicted, restamped: stamp1 !== stamp0, untouched: right1 === right0, refsMatch, bakedWithStamp, afterEviction,
        piece: { before: piece0 === stamp0, after: piece1 === stamp1 }, changeRestamped: stamp2 !== stamp1, afterChange, fogRebuilt: fog1 > fog0 };
    });
    t.diagnostic(JSON.stringify(result));
    assert.deepEqual(errors, []);
    assert.deepEqual(result, { evicted: true, restamped: true, untouched: true, refsMatch: true, bakedWithStamp: true,
      afterEviction: { raster: true, signature: true, changed: true }, piece: { before: true, after: true }, changeRestamped: true,
      afterChange: { raster: true, signature: true, refs: true }, fogRebuilt: true });
  } finally { await browser.close(); await server.close(); }
});

test('Chromium (revisión): a DPR 2 el mapa solo entra cuando la escala física ya pide el nivel ≥ 1, el mismo que lejos', { timeout: 300_000 }, async t => {
  if (!existsSync(chromium.executablePath())) { t.skip('Chromium ausente: el cruce far→map a DPR 2 no se ejecutó.'); return; }
  const server = await createServer();
  await server.listen();
  const browser = await chromium.launch({ headless: true });
  try {
    const { page, errors } = await openLandscapePage(browser, server.resolvedUrls!.local[0]!, { width: 640, height: 400 }, 2);
    const result = await page.evaluate(() => {
      const { ClientTileCache, world, boot } = (window as any).__v31;
      const tiles = world(320, 224), cache = new ClientTileCache(4096);
      cache.ingest(tiles, 1);
      const { r, camera, settle, pixels, canvas } = boot('a', cache, tiles, 102, 72, 96, 64);
      const CX = 150.5, CY = 104.5, rows: { zoom: number; tier: string; level: number }[] = [];
      for (let zoom = 8; zoom >= 4; zoom *= .97) { camera(CX, CY, zoom); settle(); rows.push({ zoom, tier: r.lodTier(), level: r.terrainLevelDrawn }); }
      const at = (zoom: number) => { camera(CX, CY, zoom); settle(); return { tier: r.lodTier(), level: r.terrainLevelDrawn }; };
      const z701 = at(7.01), z699 = at(6.99);
      // El primer zoom del mapa, dibujado como mapa y (forzando el nivel) como lejos: mismo nivel → mismas medias.
      const firstMap = rows.find(row => row.tier === 'map')!;
      const blockMeans = (data: Uint8ClampedArray) => {
        const out: number[][] = [];
        for (let by = 0; by < 3; by++) for (let bx = 0; bx < 6; bx++) {
          const wx = Math.floor(CX) - 24 + bx * 8, wy = Math.floor(CY) - 12 + by * 8, d = r.dpr;
          const sx0 = Math.round(((wx - r.cam.x) * r.cam.zoom + r.cssW / 2) * d), sy0 = Math.round(((wy - r.cam.y) * r.cam.zoom + r.cssH / 2) * d);
          const sx1 = Math.round(((wx + 8 - r.cam.x) * r.cam.zoom + r.cssW / 2) * d), sy1 = Math.round(((wy + 8 - r.cam.y) * r.cam.zoom + r.cssH / 2) * d);
          let rr = 0, gg = 0, bb = 0, n = 0;
          for (let y = sy0; y < sy1; y++) for (let x = sx0; x < sx1; x++) { const o = (y * canvas.width + x) * 4; rr += data[o]!; gg += data[o + 1]!; bb += data[o + 2]!; n++; }
          out.push([rr / n, gg / n, bb / n]);
        }
        return out;
      };
      camera(CX, CY, firstMap.zoom); settle(); const map = blockMeans(pixels());
      r.lodTier = () => 'far'; r.gpu = null; settle(); const far = blockMeans(pixels()); const farLevel = r.terrainLevelDrawn;
      const deltas = map.map((m, i) => Math.hypot(m[0]! - far[i]![0]!, m[1]! - far[i]![1]!, m[2]! - far[i]![2]!));
      delete r.lodTier;
      r.destroy();
      return { dpr: r.dpr, rows, z701, z699, firstMap, farLevel, maxDelta: Math.max(...deltas) };
    });
    t.diagnostic(JSON.stringify({ ...result, rows: result.rows.map(row => `${row.zoom.toFixed(2)}:${row.tier}/${row.level}`).join(' ') }));
    assert.deepEqual(errors, []);
    assert.equal(result.dpr, 2);
    assert.deepEqual(result.z701, { tier: 'far', level: 0 });
    assert.deepEqual(result.z699, { tier: 'far', level: 0 }, 'a DPR 2, z6,99 sigue lejos con el nivel 0 (antes: mapa con nivel 1)');
    for (const row of result.rows) if (row.tier === 'map') assert.ok(row.level >= 1, `z${row.zoom.toFixed(2)}: el mapa nunca dibuja un nivel menor que 1`);
    for (const row of result.rows) if (row.level === 0) assert.notEqual(row.tier, 'map', `z${row.zoom.toFixed(2)}: con nivel 0 no hay mapa`);
    assert.ok(result.firstMap.zoom < 5.66 && result.firstMap.level === 1, `el mapa entra donde la escala física pide el nivel 1 (z${result.firstMap.zoom.toFixed(2)})`);
    assert.equal(result.farLevel, result.firstMap.level, 'lejos y mapa usan el mismo nivel en el cruce');
    assert.ok(result.maxDelta < 2, `mismo zoom, mismo nivel: lejos y mapa difieren ${result.maxDelta.toFixed(2)} RGB por bloque de 8×8 teselas (< 2)`);
  } finally { await browser.close(); await server.close(); }
});

test('Chromium (revisión): el mapa se muestrea con una transformación continua (sin salto de medio píxel ni juntas) y destroy lo vacía todo', { timeout: 300_000 }, async t => {
  if (!existsSync(chromium.executablePath())) { t.skip('Chromium ausente: el muestreo continuo del mapa no se ejecutó.'); return; }
  const server = await createServer();
  await server.listen();
  const browser = await chromium.launch({ headless: true });
  try {
    const { page, errors } = await openLandscapePage(browser, server.resolvedUrls!.local[0]!, { width: 640, height: 400 }, 1);
    const result = await page.evaluate(async () => {
      const { ClientTileCache, world, boot, differing } = (window as any).__v31;
      const { TERRAIN_CANVAS_BUDGET_BYTES } = await import(/* @vite-ignore */ '/src/client/landscape.ts' as string);
      const tiles = world(320, 224), cache = new ClientTileCache(4096);
      cache.ingest(tiles, 1);
      const { r, camera, settle, pixels } = boot('a', cache, tiles, 102, 72, 96, 64);
      // Cámara del caso de la revisión: con x = 150,5 y z5 los bordes de bloque caen justo en medio píxel.
      const CX = 150.5, CY = 104.5;
      camera(CX, CY, 5); settle(); const a = pixels().slice();
      camera(CX, CY, 5 * (1 + 1e-9)); settle(); const b = pixels().slice();
      const halfPixel = differing(a, b) / (a.length / 4);
      // Juntas: con zoom y cámara fraccionarios, ningún píxel del interior (todo conocido) puede quedar con el color de la niebla.
      const fogPixels = (data: Uint8ClampedArray) => { let n = 0; for (let i = 0; i < data.length; i += 4) if (data[i] === 59 && data[i + 1] === 66 && data[i + 2] === 51) n++; return n; };
      const seams: number[] = [];
      for (const [x, y, zoom] of [[150.53, 104.77, 5.37], [149.11, 101.29, 4.13], [151.9, 103.6, 6.61], [150.25, 104.4, 3.3]] as const) { camera(x, y, zoom); settle(); seams.push(fogPixels(pixels())); }
      // Bytes: con mapa y lejos ya vistos, `cacheBytes` cuenta las cuatro cachés de lienzos (y cabe en su presupuesto).
      camera(CX, CY, 12); settle();
      const d = r.getDiagnostics();
      const sum = (cache: any, pick: (v: any) => (HTMLCanvasElement | null)[]) => { let n = 0; for (const [, v] of cache.entries()) for (const c of pick(v)) if (c) n += c.width * c.height * 4; return n; };
      const parts = { terrain: sum(r.terrainCache, v => [v.canvas, ...v.mips]), canopy: sum(r.canopyCache, v => [v.canvas, ...v.mips]),
        map: sum(r.mapCache, v => [v.canvas, ...v.mips]), pieces: sum(r.mapPieces, v => [v.ground, v.canopy]) };
      const fogBefore = r.fogImage !== null;
      const bytes = { reported: d.cacheBytes, expected: parts.terrain + parts.canopy + parts.map + parts.pieces + r.spriteBytes, parts, budget: TERRAIN_CANVAS_BUDGET_BYTES };
      r.destroy();
      const after = r.getDiagnostics();
      const emptied = { stamps: r.chunkStamp.size, refs: r.chunkRefs.size, seals: r.sealMemory.size, keys: r.windowChunkKeys.length, pending: r.pendingPrep, bytes: after.cacheBytes,
        entries: after.cacheEntries, caches: r.terrainCache.size + r.canopyCache.size + r.mapCache.size + r.mapPieces.size, fog: r.fogMask, listener: r.unsubscribeCache,
        fogImage: r.fogImage, gridTilesRef: r.gridTilesRef, gridServer: r.gridServer.length, grid: r.grid.length };
      return { halfPixel, seams, bytes, emptied, fogBefore };
    });
    t.diagnostic(JSON.stringify(result));
    assert.deepEqual(errors, []);
    assert.ok(result.halfPixel < .005, `z5 frente a z5·(1+1e-9): ${(result.halfPixel * 100).toFixed(3)} % de píxeles distintos (antes 59,9 %)`);
    assert.deepEqual(result.seams, [0, 0, 0, 0], 'sin juntas entre bloques con zoom y cámara fraccionarios');
    assert.equal(result.bytes.reported, result.bytes.expected, 'cacheBytes = suelo + copas + bloques del mapa + piezas (con mips) + sprites');
    assert.ok(result.bytes.parts.canopy > 0 && result.bytes.parts.map > 0 && result.bytes.parts.pieces > 0, 'las tres cachés que antes no contaban tienen lienzos');
    assert.ok(result.bytes.reported - 0 <= result.bytes.budget + 2 * 1024 * 1024, 'los lienzos caben en el presupuesto declarado');
    assert.deepEqual(result.emptied, { stamps: 0, refs: 0, seals: 0, keys: 0, pending: null, bytes: 0, entries: 0, caches: 0, fog: null, listener: null, fogImage: null, gridTilesRef: null, gridServer: 0, grid: 0 });
  } finally { await browser.close(); await server.close(); }
});

/* ------------------------------------------------------------------ */
/* Re-verificación final (Codex Sol): tres hallazgos                   */
/* ------------------------------------------------------------------ */

test('Chromium (re-verificación): una copia de la caché DENTRO de la rejilla compuesta se actualiza y se retira al instante (rejilla, sello y raster)', { timeout: 300_000 }, async t => {
  if (!existsSync(chromium.executablePath())) { t.skip('Chromium ausente: la rejilla con copias de caché no se ejecutó.'); return; }
  const server = await createServer();
  await server.listen();
  const browser = await chromium.launch({ headless: true });
  try {
    const { page, errors } = await openLandscapePage(browser, server.resolvedUrls!.local[0]!, { width: 640, height: 400 }, 1);
    const result = await page.evaluate(() => {
      const { ClientTileCache, world, boot } = (window as any).__v31;
      const tiles = world(176, 16) as { x: number; y: number; terrain: string }[];
      const strip = (cx: number) => tiles.filter(t => t.x >= cx * 16 && t.x < cx * 16 + 16);
      const cache = new ClientTileCache(16);
      for (let cx = 0; cx < 11; cx++) cache.ingest(strip(cx), 1);
      const make = (id: string) => { const app = boot(id, cache, tiles, 16, 0, 16, 16); app.camera(36, 8, 32); app.settle(); return app; };
      const raster = (r: any, key: string) => { const c = r.terrainCache.peek(key)?.canvas as HTMLCanvasElement | undefined; return c && c.width ? Array.from(c.getContext('2d')!.getImageData(0, 0, c.width, c.height).data) : null; };
      const same = (a: number[] | null, b: number[] | null) => a === b || (!!a && !!b && a.length === b.length && a.every((v, i) => v === b[i]));
      const { r, frame, settle } = make('a');
      const cell = (rr: any) => { const i = (8 - rr.originY) * rr.worldW + (40 - rr.originX); return { tile: rr.grid[i], server: rr.gridServer[i] }; };
      const before = cell(r), ref = r.gridTilesRef;
      const stamp0 = { a: r.chunkStamp.get('5:1'), b: r.chunkStamp.get('4:1') }, raster0 = raster(r, '5:1');
      const win = r.serverWindow, insideServer = 40 >= win.x && 40 < win.x + win.w;
      const verdict = (clean: any) => ({
        tile: r.tileAt(40, 8)?.terrain ?? null, cleanTile: clean.r.tileAt(40, 8)?.terrain ?? null,
        refs: r.chunkRefs.get('5:1').every((v: unknown, i: number) => v === clean.r.chunkRefs.get('5:1')[i]),
        raster5: same(raster(r, '5:1'), raster(clean.r, '5:1')), raster4: same(raster(r, '4:1'), raster(clean.r, '4:1')),
        signature: r.chunkSignature(40, 8) === clean.r.chunkSignature(40, 8),
      });
      // 1) Reemplazo: la copia (40, 8) pasa de pradera a agua en la caché. La rejilla lo refleja SIN pasar por un fotograma.
      const water = { ...tiles.find(t => t.x === 40 && t.y === 8)!, terrain: 'water', biome: 'ocean', moisture: 1, vegetation: 0, feature: 'none', wood: 0, drinkingWater: 1 };
      cache.ingest([water], 2);
      const gridNow = r.tileAt(40, 8)?.terrain ?? null, gridSameObject = r.tileAt(40, 8) === cache.peek(40, 8), stampBeforeFrame = r.chunkStamp.get('5:1');
      settle();
      const clean1 = make('b');
      const replaced = { gridNow, gridSameObject, stampBeforeFrame: stampBeforeFrame === stamp0.a, sealed: r.chunkStamp.get('5:1') !== stamp0.a, neighbourSealed: r.chunkStamp.get('4:1') !== stamp0.b,
        changedRaster: !same(raster(r, '5:1'), raster0), ...verdict(clean1) };
      clean1.r.destroy();
      const stamp1 = r.chunkStamp.get('5:1');
      // 2) Expulsión: salen de la caché los trozos hasta perder el de la copia: la celda se retira al instante.
      let flush = 0;
      while (cache.has(2, 0) && flush < 40) { cache.ingest([{ ...tiles[0], x: 1000 + flush * 16, y: 0 }], 3); flush++; }
      const evictedNow = { evicted: !cache.has(2, 0), gridNow: r.tileAt(40, 8) === undefined, gridStillFlagged: cell(r).server };
      settle();
      const clean2 = make('b');
      const evicted = { ...evictedNow, sealed: r.chunkStamp.get('5:1') !== stamp1, ...verdict(clean2) };
      clean2.r.destroy();
      const out = { before: { copy: before.tile !== undefined, server: before.server }, insideServer, sameWindow: r.gridTilesRef === ref, replaced, evicted };
      r.destroy();
      return out;
    });
    t.diagnostic(JSON.stringify(result));
    assert.deepEqual(errors, []);
    assert.deepEqual(result.before, { copy: true, server: 0 }, 'la celda (40, 8) de la rejilla compuesta es una copia de la caché, no una tesela del servidor');
    assert.equal(result.insideServer, false);
    assert.equal(result.replaced.gridNow, 'water', 'la rejilla refleja el reemplazo en cuanto la caché lo avisa (sin recomponer la ventana)');
    assert.equal(result.replaced.gridSameObject, true);
    assert.equal(result.replaced.stampBeforeFrame, true, 'el sello se vuelve a firmar en el fotograma (trabajo diferible), no a mitad de la ingesta');
    assert.deepEqual({ ...result.replaced, gridNow: undefined, gridSameObject: undefined, stampBeforeFrame: undefined },
      { gridNow: undefined, gridSameObject: undefined, stampBeforeFrame: undefined, sealed: true, neighbourSealed: true, changedRaster: true, tile: 'water', cleanTile: 'water', refs: true, raster5: true, raster4: true, signature: true });
    assert.deepEqual(result.evicted, { evicted: true, gridNow: true, gridStillFlagged: 0, sealed: true, tile: null, cleanTile: null, refs: true, raster5: true, raster4: true, signature: true },
      'una copia expulsada de la caché se retira de la rejilla al instante y el arte coincide con el recálculo limpio');
  } finally { await browser.close(); await server.close(); }
});

test('Chromium (re-verificación): con el presupuesto del fotograma en 0 no se hace NINGÚN trabajo diferible (bloques, sellos, suelo, copas, ventana) y al volver el presupuesto se reanuda', { timeout: 300_000 }, async t => {
  if (!existsSync(chromium.executablePath())) { t.skip('Chromium ausente: el presupuesto cero no se ejecutó.'); return; }
  const server = await createServer();
  await server.listen();
  const browser = await chromium.launch({ headless: true });
  try {
    const { page, errors } = await openLandscapePage(browser, server.resolvedUrls!.local[0]!, { width: 640, height: 400 }, 1);
    const result = await page.evaluate(() => {
      const { ClientTileCache, world, boot } = (window as any).__v31;
      const tiles = world(320, 224) as Record<string, unknown>[], cache = new ClientTileCache(4096);
      cache.ingest(tiles, 1);
      const { r, camera, settle, frame } = boot('a', cache, tiles, 102, 72, 96, 64);
      const work = () => { const c = r.getPerfCounters(); return { bakes: c.terrainBakes, canopies: c.canopyChunkBuilds, maps: c.mapChunkBuilds, composes: c.windowComposes, stamps: JSON.stringify([...r.chunkStamp]) }; };
      const zero = (before: ReturnType<typeof work>) => { const a = work(); return { bakes: a.bakes - before.bakes, canopies: a.canopies - before.canopies, maps: a.maps - before.maps, composes: a.composes - before.composes, sealsChanged: a.stamps !== before.stamps }; };
      const out: Record<string, unknown> = {};

      // Sellos: una copia de la caché fuera de la ventana del servidor cambia; con el presupuesto en 0 no se re-firma ningún trozo.
      camera(190, 104.5, 12); settle();
      const water = { ...(tiles[104 * 320 + 205] as object), terrain: 'water', biome: 'ocean', moisture: 1, vegetation: 0, feature: 'none', wood: 0, drinkingWater: 1 };
      cache.ingest([water], 2);
      const pendingBefore = r.cacheChanges !== null;
      let w0 = work(); r.frameBudget = { left: 0 };
      r.applyCacheChanges(); r.syncTerrain(0);
      out.seals = { pendingBefore, ...zero(w0), stillPending: r.cacheChanges !== null, bakePending: r.bakePending };
      // Ventana: la cámara sale de la rejilla; con el presupuesto en 0 no se recompone.
      camera(60, 104.5, 12);
      w0 = work(); r.frameBudget = { left: 0 }; r.ensureWindow(performance.now());
      out.window = zero(w0);
      // Copas: sin ninguna horneada, dibujarlas con el presupuesto en 0 no hornea ninguna (aun con un encuadre pequeño).
      r.frameBudget = null; camera(190, 104.5, 12); settle();
      r.canopyCache.clear();
      const v = r.visibleBounds(), chunks = (Math.floor(v.x1 / 8) - Math.floor(v.x0 / 8) + 1) * (Math.floor((v.y1 + 3) / 8) - Math.floor(v.y0 / 8) + 1);
      w0 = work(); r.frameBudget = { left: 0 }; r.drawCanopy(r.ctx, v.x0, v.x1, v.y0, v.y1, 1);
      out.canopies = { ...zero(w0), chunks, cached: r.canopyCache.size, bakePending: r.bakePending };
      // Suelo: sin ningún trozo horneado, sincronizar con el presupuesto en 0 no hornea ninguno.
      r.terrainCache.clear();
      w0 = work(); r.frameBudget = { left: 0 }; r.syncTerrain(0);
      out.ground = { ...zero(w0), cached: r.terrainCache.size };
      // Mapa: sin bloques ni piezas, dibujar con el presupuesto en 0 no compone ni hornea nada.
      r.frameBudget = null; camera(190, 104.5, 5); settle();
      r.mapCache.clear(); r.mapPieces.clear(); r.terrainCache.clear(); r.canopyCache.clear();
      w0 = work(); r.frameBudget = { left: 0 }; r.drawMapChunks(r.ctx);
      out.blocks = { ...zero(w0), cached: r.mapCache.size, bakePending: r.bakePending };
      // Un fotograma completo con el presupuesto de siempre reanuda lo diferido y converge.
      r.frameBudget = null; w0 = work(); const left = settle();
      out.resumed = { frames: left, ...zero(w0), pending: r.cacheChanges !== null || r.bakePending || !!r.pendingPrep?.length, blocks: r.mapCache.size };
      r.destroy();
      return out;
    });
    t.diagnostic(JSON.stringify(result));
    assert.deepEqual(errors, []);
    const none = { bakes: 0, canopies: 0, maps: 0, composes: 0, sealsChanged: false };
    const r = result as Record<string, Record<string, unknown>>;
    assert.equal(r.seals!.pendingBefore, true);
    assert.deepEqual({ ...r.seals, pendingBefore: undefined }, { ...none, pendingBefore: undefined, stillPending: true, bakePending: true }, '0 sellos cambiados y el aviso sigue anotado');
    assert.deepEqual(r.window, none, '0 recomposiciones de ventana');
    assert.ok(r.canopies!.chunks as number > 0);
    assert.deepEqual({ ...r.canopies, chunks: undefined }, { ...none, chunks: undefined, cached: 0, bakePending: true }, '0 copas horneadas (y la espera cuenta como trabajo pendiente)');
    assert.deepEqual(r.ground, { ...none, cached: 0 }, '0 suelos horneados');
    assert.deepEqual(r.blocks, { ...none, cached: 0, bakePending: true }, '0 bloques compuestos y 0 trozos horneados para ellos');
    assert.equal(r.resumed!.pending, false, 'al volver el presupuesto el trabajo diferido termina');
    assert.ok((r.resumed!.maps as number) > 0 && (r.resumed!.bakes as number) > 0, 'y se hace (se reanuda) en los fotogramas siguientes');
  } finally { await browser.close(); await server.close(); }
});

test('Chromium (re-verificación): el recorte por bytes expulsa lo que no se ve, protege los bloques visibles y destroy suelta la niebla y las referencias', { timeout: 300_000 }, async t => {
  if (!existsSync(chromium.executablePath())) { t.skip('Chromium ausente: el recorte por bytes no se ejecutó.'); return; }
  const server = await createServer();
  await server.listen();
  const browser = await chromium.launch({ headless: true });
  try {
    const { page, errors } = await openLandscapePage(browser, server.resolvedUrls!.local[0]!, { width: 640, height: 400 }, 1);
    const result = await page.evaluate(() => {
      const { ClientTileCache, world, boot, differing } = (window as any).__v31;
      const tiles = world(320, 224), cache = new ClientTileCache(4096);
      cache.ingest(tiles, 1);
      const { r, camera, settle, frame, pixels } = boot('a', cache, tiles, 102, 72, 96, 64);
      const CX = 150.5, CY = 104.5;
      const bytes = () => r.terrainCanvasBytes();
      const sizeOf = (v: { canvas: HTMLCanvasElement; mips: HTMLCanvasElement[] }) => [v.canvas, ...v.mips].reduce((n, c) => n + c.width * c.height * 4, 0);
      // La niebla existe cuando la cámara ve lo desconocido (la esquina del mundo).
      camera(2, 2, 12); settle(); const fogBefore = r.fogImage !== null;
      // Cerca, lejos y mapa sobre el mismo punto: las cuatro cachés se llenan; en el mapa solo los bloques están a la vista.
      camera(CX, CY, 32); settle(); camera(CX, CY, 12); settle(); camera(CX, CY, 5); settle();
      frame(); const reference = pixels().slice();
      const shielded = [...r.shielded.map] as string[], visible = shielded.filter(key => r.mapCache.peek(key));
      const visibleBytes = visible.reduce((n, key) => n + sizeOf(r.mapCache.peek(key)), 0);
      const before = { bytes: bytes(), terrain: r.terrainCache.size, canopy: r.canopyCache.size, map: r.mapCache.size, pieces: r.mapPieces.size };
      // Tope = solo lo visible (+ 64 KiB): hay que expulsar todo lo demás y nada de lo que se ve.
      r.canvasBudgetBytes = visibleBytes + 64 * 1024;
      const builds0 = r.getPerfCounters().mapChunkBuilds; frame(); frame();
      const after = { bytes: bytes(), terrain: r.terrainCache.size, canopy: r.canopyCache.size, map: r.mapCache.size, pieces: r.mapPieces.size };
      const kept = visible.every(key => { const b = r.mapCache.peek(key); return !!b && b.canvas.width > 0; });
      const out = { fogBefore, before, after, budget: r.canvasBudgetBytes, visible: visible.length, visibleBytes, kept, rebuilt: r.getPerfCounters().mapChunkBuilds - builds0, pixelsChanged: differing(reference, pixels()) };
      r.destroy();
      return { ...out, destroyed: { fogImage: r.fogImage, gridTilesRef: r.gridTilesRef, gridServer: r.gridServer.length, grid: r.grid.length, serverWindow: r.serverWindow } };
    });
    t.diagnostic(JSON.stringify(result));
    assert.deepEqual(errors, []);
    assert.equal(result.fogBefore, true, 'antes de destruir había una imagen de niebla');
    assert.ok(result.visible > 0 && result.before.map === result.visible, `bloques a la vista: ${result.visible}`);
    assert.ok(result.before.bytes > result.budget, `antes del recorte los lienzos (${result.before.bytes}) superan el tope de la prueba (${result.budget})`);
    assert.ok(result.after.bytes <= result.budget, `después caben en el tope (${result.after.bytes} ≤ ${result.budget})`);
    assert.ok(result.after.terrain < result.before.terrain && result.after.canopy <= result.before.canopy && result.after.pieces < result.before.pieces, 'se expulsó lo que no se ve');
    assert.equal(result.after.map, result.visible, 'los bloques visibles siguen todos en la caché');
    assert.equal(result.kept, true);
    assert.equal(result.rebuilt, 0, 'recortar no obliga a recomponer lo visible');
    assert.equal(result.pixelsChanged, 0, 'el mapa se ve idéntico después del recorte');
    assert.deepEqual(result.destroyed, { fogImage: null, gridTilesRef: null, gridServer: 0, grid: 0, serverWindow: null });
  } finally { await browser.close(); await server.close(); }
});

test('Chromium (caso borde): una tesela del servidor que es el mismo objeto que puso la caché conserva su procedencia y no se retira al expulsarla de la caché', { timeout: 300_000 }, async t => {
  if (!existsSync(chromium.executablePath())) { t.skip('Chromium ausente: la procedencia de patchTiles no se ejecutó.'); return; }
  const server = await createServer();
  await server.listen();
  const browser = await chromium.launch({ headless: true });
  try {
    const { page, errors } = await openLandscapePage(browser, server.resolvedUrls!.local[0]!, { width: 640, height: 400 }, 1);
    const result = await page.evaluate(() => {
      const { ClientTileCache, world, boot } = (window as any).__v31;
      const tiles = world(176, 16) as { x: number; y: number; terrain: string }[];
      const cache = new ClientTileCache(16);
      for (let cx = 0; cx < 11; cx++) cache.ingest(tiles.filter(t => t.x >= cx * 16 && t.x < cx * 16 + 16), 1);
      const { r, camera, settle } = boot('a', cache, tiles, 16, 0, 16, 16);
      camera(36, 8, 32); settle();
      const index = () => (8 - r.originY) * r.worldW + (40 - r.originX);
      const T = cache.peek(40, 8);
      const before = { sameObject: r.tileAt(40, 8) === T, server: r.gridServer[index()], insideServer: 40 >= r.serverWindow.x && 40 < r.serverWindow.x + r.serverWindow.w };
      // El servidor pasa a cubrir la celda y entrega ESE MISMO objeto por un parche: la celda ya es verdad vigente del servidor.
      r.serverWindow = { x: 16, y: 0, w: 32, h: 16 };
      r.patchTiles([T], false, r.gridTilesRef);
      const patched = { server: r.gridServer[index()], sameObject: r.tileAt(40, 8) === T };
      // La caché expulsa el trozo de T: la tesela vigente del servidor sigue en la rejilla, intacta.
      let flush = 0;
      while (cache.has(2, 0) && flush < 40) { cache.ingest([{ ...tiles[0], x: 1000 + flush * 16, y: 0 }], 3); flush++; }
      const after = { evicted: !cache.has(2, 0), kept: r.tileAt(40, 8) === T, server: r.gridServer[index()] };
      r.destroy();
      return { before, patched, after };
    });
    t.diagnostic(JSON.stringify(result));
    assert.deepEqual(errors, []);
    assert.deepEqual(result.before, { sameObject: true, server: 0, insideServer: false }, 'antes: la celda es una copia de la caché');
    assert.deepEqual(result.patched, { server: 1, sameObject: true }, 'el parche con el mismo objeto marca la procedencia del servidor');
    assert.deepEqual(result.after, { evicted: true, kept: true, server: 1 }, 'expulsar T de la caché no borra una tesela vigente del servidor');
  } finally { await browser.close(); await server.close(); }
});

test('Chromium (caso borde): si componer la ventana agota el presupuesto del fotograma, el resellado y el suelo se difieren', { timeout: 300_000 }, async t => {
  if (!existsSync(chromium.executablePath())) { t.skip('Chromium ausente: el presupuesto de composeViewport no se ejecutó.'); return; }
  const server = await createServer();
  await server.listen();
  const browser = await chromium.launch({ headless: true });
  try {
    const { page, errors } = await openLandscapePage(browser, server.resolvedUrls!.local[0]!, { width: 640, height: 400 }, 1);
    const result = await page.evaluate(() => {
      const { ClientTileCache, world, boot } = (window as any).__v31;
      const tiles = world(320, 224) as Record<string, unknown>[], cache = new ClientTileCache(4096);
      cache.ingest(tiles, 1);
      const { r, camera, settle } = boot('a', cache, tiles, 102, 72, 96, 64);
      camera(150.5, 104.5, 12); settle();
      const compose = cache.composeViewport.bind(cache);
      const run = (spendMs: number, left: number, x: number) => {
        cache.composeViewport = (...args: unknown[]) => { const t0 = performance.now(); while (performance.now() - t0 < spendMs) { /* consume tiempo real */ } return compose(...args); };
        camera(x, 104.5, 12);
        const c0 = r.getPerfCounters(), pending0 = r.pendingPrep?.length ?? 0;
        r.frameBudget = { left }; r.ensureWindow(performance.now()); r.frameBudget = null;
        const c1 = r.getPerfCounters();
        return { composes: c1.windowComposes - c0.windowComposes, bakes: c1.terrainBakes - c0.terrainBakes, sealed: (r.pendingPrep?.length ?? 0) > pending0 || (r.pendingPrep?.length ?? 0) > 0, pending: r.pendingPrep?.length ?? 0 };
      };
      // Control: componer es instantáneo y el presupuesto de 6 ms alcanza para resellar algo.
      const control = run(0, 6, 60);
      settle(); camera(150.5, 104.5, 12); settle();
      // Componer consume 5 ms de un presupuesto de 2 ms: al suelo no le queda nada.
      const spent = run(5, 2, 60);
      cache.composeViewport = compose;
      const out = { control, spent, resumed: (() => { settle(); return { pending: r.pendingPrep?.length ?? 0, bakePending: r.bakePending }; })() };
      r.destroy();
      return out;
    });
    t.diagnostic(JSON.stringify(result));
    assert.deepEqual(errors, []);
    assert.equal(result.control.composes, 1);
    assert.equal(result.spent.composes, 1);
    assert.ok(result.control.pending < result.spent.pending, `con presupuesto sano se resella más (${result.control.pending} pendientes) que con composeViewport agotándolo (${result.spent.pending})`);
    assert.equal(result.spent.bakes, 0, '0 suelos horneados cuando componer agotó el presupuesto');
    assert.equal(result.spent.sealed, true, 'el resellado queda pendiente para el siguiente fotograma');
    assert.deepEqual(result.resumed, { pending: 0, bakePending: false }, 'al volver el presupuesto el trabajo diferido termina');
  } finally { await browser.close(); await server.close(); }
});

test('Chromium (caso borde): en frame() el resellado descuenta el presupuesto ANTES de ensureWindow: 0 recomposiciones ese fotograma y se reanuda en el siguiente', { timeout: 300_000 }, async t => {
  if (!existsSync(chromium.executablePath())) { t.skip('Chromium ausente: el presupuesto de applyCacheChanges no se ejecutó.'); return; }
  const server = await createServer();
  await server.listen();
  const browser = await chromium.launch({ headless: true });
  try {
    const { page, errors } = await openLandscapePage(browser, server.resolvedUrls!.local[0]!, { width: 640, height: 400 }, 1);
    const result = await page.evaluate(() => {
      const { ClientTileCache, world, boot } = (window as any).__v31;
      const tiles = world(320, 224) as Record<string, unknown>[], cache = new ClientTileCache(4096);
      cache.ingest(tiles, 1);
      const { r, camera, settle, frame } = boot('a', cache, tiles, 102, 72, 96, 64);
      camera(150.5, 104.5, 12); settle();
      const compose = cache.composeViewport.bind(cache);
      let composes = 0;
      cache.composeViewport = (...args: unknown[]) => { composes++; return compose(...args); };
      // El resellado de este fotograma tarda 12 ms (más que el presupuesto de 6 ms): a ensureWindow no le queda nada.
      const apply = r.applyCacheChanges.bind(r);
      r.applyCacheChanges = () => { const t0 = performance.now(); while (performance.now() - t0 < 12) { /* consume tiempo real */ } apply(); };
      camera(60, 104.5, 12); // fuera de la ventana compuesta: haría falta recomponer
      const c0 = r.getPerfCounters().windowComposes;
      frame();
      const starved = { composes, windowComposes: r.getPerfCounters().windowComposes - c0, bakePending: r.bakePending };
      r.applyCacheChanges = apply;
      frame();
      const resumed = { composes, windowComposes: r.getPerfCounters().windowComposes - c0 };
      r.destroy();
      return { starved, resumed };
    });
    t.diagnostic(JSON.stringify(result));
    assert.deepEqual(errors, []);
    assert.equal(result.starved.composes, 0, '0 composeViewport cuando el resellado consumió todo el presupuesto');
    assert.equal(result.starved.windowComposes, 0, '0 recomposiciones de la ventana en ese fotograma');
    assert.ok(result.resumed.windowComposes >= 1, 'al siguiente fotograma la ventana se recompone');
  } finally { await browser.close(); await server.close(); }
});

test('Chromium (caso borde): con el tope de bytes superado, pasar de 2 bloques visibles a 1 sin cambiar tamaños desaloja el que salió del encuadre', { timeout: 300_000 }, async t => {
  if (!existsSync(chromium.executablePath())) { t.skip('Chromium ausente: el recorte al cambiar lo visible no se ejecutó.'); return; }
  const server = await createServer();
  await server.listen();
  const browser = await chromium.launch({ headless: true });
  try {
    const { page, errors } = await openLandscapePage(browser, server.resolvedUrls!.local[0]!, { width: 120, height: 100 }, 1);
    const result = await page.evaluate(() => {
      const { ClientTileCache, world, boot } = (window as any).__v31;
      const tiles = world(320, 224), cache = new ClientTileCache(4096);
      cache.ingest(tiles, 1);
      const { r, camera, settle, frame } = boot('a', cache, tiles, 102, 72, 96, 64);
      const sizeOf = (v: { canvas: HTMLCanvasElement; mips: HTMLCanvasElement[] }) => [v.canvas, ...v.mips].reduce((n, c) => n + c.width * c.height * 4, 0);
      // Un tope enorme: nada se recorta mientras se busca el encuadre con exactamente 2 bloques visibles.
      r.canvasBudgetBytes = Number.MAX_SAFE_INTEGER;
      const visible = () => [...(r.shielded.map ?? [])] as string[];
      camera(150.5, 112, 5); settle();
      let pair: string[] = [], x = 150.5;
      for (let step = 0; step < 400 && pair.length !== 2; step++) { x = 150.5 + step * .5; camera(x, 112, 5); frame(); pair = visible().filter(k => r.mapCache.peek(k)); }
      settle(); pair = visible().filter(k => r.mapCache.peek(k));
      if (pair.length !== 2) return { error: `no hay un encuadre con 2 bloques (${pair.length})` };
      // Panea hasta que solo quede 1 de los 2 (sin salir de lo ya compuesto).
      let kept: string[] = [], xB = x;
      for (let step = 1; step < 400 && kept.length !== 1; step++) { xB = x + step * .25; camera(xB, 112, 5); frame(); kept = visible().filter(k => pair.includes(k)); }
      if (kept.length !== 1) return { error: 'ninguna cámara deja solo 1 de los 2 bloques' };
      const [stay] = kept as [string], gone = pair.find(k => k !== stay)!;
      camera(x, 112, 5); settle();
      // Tope: cabe uno de los dos bloques, no los dos.
      const both = pair.reduce((n, k) => n + sizeOf(r.mapCache.peek(k)), 0), one = sizeOf(r.mapCache.peek(stay));
      r.canvasBudgetBytes = one + Math.floor((both - one) / 2);
      frame(); frame(); frame();
      const over = { bytes: r.terrainCanvasBytes(), budget: r.canvasBudgetBytes, both: pair.every(k => !!r.mapCache.peek(k)), trimOver: r.trimOver };
      const builds0 = r.getPerfCounters().mapChunkBuilds, sizes0 = [r.terrainCache.size, r.canopyCache.size, r.mapCache.size, r.mapPieces.size].join();
      camera(xB, 112, 5); frame(); frame(); frame();
      const out = { error: null, over, visibleNow: visible(), stay, gone, stayAlive: !!r.mapCache.peek(stay), goneAlive: !!r.mapCache.peek(gone), bytes: r.terrainCanvasBytes(), budget: r.canvasBudgetBytes,
        rebuilt: r.getPerfCounters().mapChunkBuilds - builds0, sizesBefore: sizes0 };
      r.destroy();
      return out;
    });
    t.diagnostic(JSON.stringify(result));
    assert.deepEqual(errors, []);
    assert.equal((result as { error: string | null }).error, null);
    const ok = result as Exclude<typeof result, { error: string }>;
    assert.equal(ok.over.both, true, 'con 2 bloques visibles no se puede bajar del tope: se conservan los dos');
    assert.ok(ok.over.bytes > ok.over.budget, 'y los bytes siguen por encima del tope');
    assert.equal(ok.rebuilt, 0, 'panear no compone nada nuevo (los tamaños y contadores no cambian)');
    assert.equal(ok.stayAlive, true, 'el bloque que sigue visible queda intacto');
    assert.equal(ok.goneAlive, false, 'el bloque que salió del encuadre se desaloja');
    assert.ok(ok.bytes <= ok.budget, `los bytes bajan al presupuesto (${ok.bytes} ≤ ${ok.budget})`);
  } finally { await browser.close(); await server.close(); }
});
