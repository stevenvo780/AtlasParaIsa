/**
 * V33 · Integración de los tres frentes (cinta, cliente-coherencia, carga rápida) de extremo a extremo, sobre un mundo
 * real servido por `createApp` en TCP:
 *  1. `computeTapeRequestWindow` (el paisaje) → `DvrPlayer` + `crearRedCinta` → `app.ts` → `LectoresCinta` → `LectorCinta`
 *     con `fmt=col` y cámara 288×192: teselas en columnas en base y deltas, época real del fotograma en el sello de la
 *     caché y del paisaje, y 0 páginas de día 0 con chunks retirados y `world.sqlite` podado a 1 versión.
 *  2. `fmt=json` frente a `fmt=col` por HTTP real con gzip en 256×160 (40 960 teselas), `GET /` con la meta `sinSerie` y los
 *     400 de `app.ts` (`fmt` desconocido, cámara 320×240 de más de 65 536 teselas).
 *  3. Siembra en `createApp` directo: un `world.sqlite` con chunks archivados antes de abrir la cinta.
 *  4. Los cuatro detalles de la revisión de T02 (no finitos en la cuantización, siembra con un grupo malo, ida y vuelta
 *     columnar tras JSON y el id de cancelación de los hilos lectores).
 */
import assert from 'node:assert/strict';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { request } from 'node:http';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test, { after, type TestContext } from 'node:test';
import { setImmediate as cede, setTimeout as esperar } from 'node:timers/promises';
import { gunzipSync } from 'node:zlib';
import { computeTapeRequestWindow } from '../src/client/landscape.js';
import { DVR_LIMITS, DvrPlayer, consultaChunk, crearRedCinta, type DvrFrameInfo } from '../src/client/dvr-player.js';
import { ClientTileCache } from '../src/client/tile-cache.js';
import { createApp } from '../src/server/app.js';
import { INDICE_CINTA, teselasDormida } from '../src/server/cinta/catalogo.js';
import { EscritorCinta } from '../src/server/cinta/escritor.js';
import { cuantizarTeselaCinta } from '../src/server/cinta/reducir.js';
import { LectorCinta, TOPE_RESPUESTA, type Fondo } from '../src/server/cinta/lector.js';
import { LectoresCinta, type PeticionCinta } from '../src/server/cinta/lector-worker.js';
import { Store } from '../src/server/store.js';
import { CAMARA_CINTA_MAX, type ChunkResp, type CintaMeta, type Corte } from '../src/shared/cinta.js';
import { escalon } from '../src/shared/interruptores.js';
import { applyClientTapeDelta, decodificarTeselasBase, type TilesColumnar } from '../src/shared/tape-delta.js';
import { decodeTilesCol, encodeTilesCol } from '../src/shared/tape-tiles-col.js';
import type { Tile, WorldView } from '../src/shared/types.js';
import { parseParams } from '../src/world/params.js';
import { projectMirrorWorld } from '../src/server/sim-worker.js';
import { createWorld } from '../src/world/index.js';

const PASSWORD = 'v33-integracion-laboratorio';
const PARAMS = parseParams({ v23: escalon('duenos'), persistencia: { cadaTicks: 200, ventanaEventosTicks: 400 } });
const clave = (t: Pick<Tile, 'x' | 'y'>): string => `${t.x},${t.y}`;
const pagina = (t: Pick<Tile, 'x' | 'y'>): string => `${Math.floor(t.x / 16)},${Math.floor(t.y / 16)}`;
/** El fondo «generado» del lector directo: imposible de confundir con una tesela grabada. */
const CENTINELA: Fondo = (x, y) => ({ x, y, terrain: 'water', moisture: 9, vegetation: 9, food: 9 });
const esCentinela = (t: Tile | undefined): boolean => t?.moisture === 9 && t.vegetation === 9;

/** Toda petición a los hilos lectores, para ver qué pide `GET /` (la meta `sinSerie`). */
const peticionesLector: PeticionCinta[] = [];
const leerOriginal = LectoresCinta.prototype.leer;
LectoresCinta.prototype.leer = function (this: LectoresCinta, peticion, ...resto) {
  peticionesLector.push(peticion);
  return leerOriginal.call(this, peticion, ...resto);
};

async function puertoLibre(): Promise<number> {
  const server = createServer();
  await new Promise<void>(listo => server.listen(0, '127.0.0.1', listo));
  const { port } = server.address() as { port: number };
  await new Promise<void>(listo => server.close(() => listo()));
  return port;
}

interface Respuesta { status: number; bruto: Buffer; texto: string; gzip: boolean }
function http(port: number, ruta: string, { cookie, metodo, cuerpo, gzip = true }: { cookie?: string; metodo?: string; cuerpo?: unknown; gzip?: boolean } = {}): Promise<Respuesta> {
  const origin = `http://127.0.0.1:${port}`;
  return new Promise((ok, ko) => {
    const req = request({ hostname: '127.0.0.1', port, path: ruta, method: metodo ?? (cuerpo === undefined ? 'GET' : 'POST'),
      headers: { Origin: origin, ...(cookie ? { Cookie: cookie } : {}), ...(gzip ? { 'Accept-Encoding': 'gzip' } : {}),
        ...(cuerpo === undefined ? {} : { 'Content-Type': 'application/json' }) } }, res => {
      const partes: Buffer[] = [];
      res.on('data', p => partes.push(p));
      res.on('end', () => {
        const bruto = Buffer.concat(partes), comprimido = res.headers['content-encoding'] === 'gzip' && bruto.length > 0;
        ok({ status: res.statusCode!, bruto, texto: (comprimido ? gunzipSync(bruto) : bruto).toString('utf8'), gzip: comprimido });
      });
    });
    req.on('error', ko);
    if (cuerpo !== undefined) req.write(JSON.stringify(cuerpo));
    req.end();
  });
}

function estaticos(dir: string): string {
  const raiz = join(dir, 'client');
  mkdirSync(join(raiz, 'assets'), { recursive: true });
  writeFileSync(join(raiz, 'index.html'), '<!doctype html><html><head><meta charset="UTF-8"><title>v33</title></head><body><div id="app"></div></body></html>');
  return raiz;
}

interface Servido { app: ReturnType<typeof createApp>; store: Store; port: number; origin: string; cookie: string }
async function abrir(ruta: string, staticDir: string): Promise<Servido> {
  const store = new Store(ruta);
  const port = await puertoLibre(), origin = `http://127.0.0.1:${port}`;
  const app = createApp({ seed: 7, params: PARAMS, origin, manual: true, password: PASSWORD, confirmarGuardadoVivo: true, store, tape: true, staticDir });
  await new Promise<void>(listo => app.server.listen(port, '127.0.0.1', listo));
  const s: Servido = { app, store, port, origin, cookie: '' };
  await iniciarSesion(s);
  return s;
}
async function iniciarSesion(s: Servido): Promise<string> {
  const r = await new Promise<string>((ok, ko) => {
    const req = request({ hostname: '127.0.0.1', port: s.port, path: '/api/login', method: 'POST',
      headers: { Origin: s.origin, 'Content-Type': 'application/json' } }, res => {
      res.resume();
      res.on('end', () => ok(String(res.headers['set-cookie']?.[0] ?? '').split(';')[0]!));
    });
    req.on('error', ko);
    req.end(JSON.stringify({ password: PASSWORD }));
  });
  assert.match(r, /=/, 'la sesión devuelve su cookie');
  return s.cookie = r;
}
async function cerrar(s: Servido): Promise<void> {
  try { await s.app.close(); } finally { s.store.close(); }
}
function consultaIndice<T>(ruta: string, sql: string): T[] {
  const db = new DatabaseSync(ruta, { readOnly: true });
  try { return db.prepare(sql).all() as unknown as T[]; } finally { db.close(); }
}

/**
 * Mundo W1: la cinta graba desde el tick 0 hasta que el motor retira páginas (época 0); se cierra (guardando) y se reabre
 * sobre el mismo `world.sqlite` (época 1), que sigue sirviendo por TCP para las pruebas 1 y 2.
 */
interface Escenario {
  dir: string; mundo: string; cinta: string; servido: Servido; ticksEpoca0: number;
  /** Copia de `world.sqlite` al cerrar la época 0, antes de reabrir (para la siembra de la prueba 3). */
  mundoEpoca0: string;
  dormidas: { epoca: number; clave: string; t: number; cuerpo: Uint8Array }[];
  archivadas: { key: string; tick: number; n: number }[];
}
let escenario: Promise<Escenario> | undefined;
const raizTmp = mkdtempSync(join(tmpdir(), 'v33-integracion-e2e-'));
const hilosPrevios = process.env.CARTA_MOTOR_HILOS;
after(async () => {
  try { if (escenario) await cerrar((await escenario).servido); }
  finally {
    LectoresCinta.prototype.leer = leerOriginal;
    if (hilosPrevios === undefined) delete process.env.CARTA_MOTOR_HILOS; else process.env.CARTA_MOTOR_HILOS = hilosPrevios;
    rmSync(raizTmp, { recursive: true, force: true });
  }
});
function montarEscenario(): Promise<Escenario> {
  return escenario ??= (async () => {
    process.env.CARTA_MOTOR_HILOS = '2'; // como el V1 de la cinta: el motor con dueños retira y archiva páginas
    const dir = join(raizTmp, 'w1'); mkdirSync(dir, { recursive: true });
    const mundo = join(dir, 'world.sqlite'), cinta = join(dir, 'cinta'), staticDir = estaticos(dir);
    const contar = (ruta: string, sql: string): number => {
      try { return Number(consultaIndice<{ n: number }>(ruta, sql)[0]!.n); } catch { return 0; }
    };
    const dormidasYa = () => contar(join(cinta, INDICE_CINTA), 'SELECT count(*) AS n FROM paginas_dormidas');
    const archivadosYa = () => contar(mundo, 'SELECT count(DISTINCT key) AS n FROM chunks');
    const primera = await abrir(mundo, staticDir);
    let ticks = 0;
    try {
      // Hasta que el motor retiró una página (cinta) y archivó un chunk (world.sqlite), con un mínimo de 420 ticks.
      for (let listo = false; ticks < 1500 && !listo; ticks++) {
        primera.app.stepOnce();
        if (ticks % 50 === 0) { await primera.app.flushTape(); await cede(); }
        if (ticks >= 420 && ticks % 10 === 0) { await primera.app.flushTape(); listo = dormidasYa() >= 1 && archivadosYa() >= 1; }
      }
      // Un poco de historia tras el retiro para poder pararse dentro de la época 0 con la página dormida.
      for (let i = 0; i < 40; i++) primera.app.stepOnce();
      await primera.app.flushTape();
    } finally { await cerrar(primera); }
    const dormidas = consultaIndice<Escenario['dormidas'][number]>(join(cinta, INDICE_CINTA), 'SELECT epoca,clave,t,cuerpo FROM paginas_dormidas ORDER BY t');
    const archivadas = consultaIndice<Escenario['archivadas'][number]>(mundo, 'SELECT key,max(tick) AS tick,count(*) AS n FROM chunks GROUP BY key');
    const mundoEpoca0 = join(raizTmp, 'w1-epoca0.sqlite');
    const db = new DatabaseSync(mundo);
    try { db.exec(`VACUUM INTO '${mundoEpoca0.replaceAll("'", "''")}'`); } finally { db.close(); }
    // Época 1: el mismo mundo, reabierto. Sigue en marcha para las pruebas.
    const servido = await abrir(mundo, staticDir);
    for (let i = 0; i < 48; i++) { servido.app.stepOnce(); if (i % 8 === 0) await cede(); }
    await servido.app.flushTape();
    return { dir, mundo, cinta, servido, ticksEpoca0: ticks, mundoEpoca0, dormidas, archivadas };
  })();
}

/** Lo que `game.ts` hace con cada fotograma de la cinta (`receiveTapeFrame` + `receiveWorld`), sin DOM. */
function clienteDeCinta() {
  const cache = new ClientTileCache(640);
  cache.ensureCapacity(1024);
  const paisaje = { epocas: [] as number[], epoca: 0, setDvrEpoch(e: number) { this.epocas.push(e); this.epoca = Math.floor(e); } };
  const fotogramas: { frame: WorldView; info: DvrFrameInfo }[] = [];
  let actual: WorldView | null = null;
  const onFrame = (frame: WorldView, info: DvrFrameInfo): void => {
    const corte = info.discontinuity || info.reason === 'start';
    paisaje.setDvrEpoch(info.epoca);
    if (corte) cache.clear(); // el paisaje vacía su caché en un corte e ingiere la vista entera
    cache.ingest(corte || !actual ? frame.tiles : info.changedTiles ?? frame.tiles, frame.tick, info.epoca);
    actual = frame;
    fotogramas.push({ frame, info });
  };
  return { cache, paisaje, fotogramas, onFrame };
}

/* ------------------------------------------------------------------ */
/* 1 · Paisaje → DvrPlayer → app.ts → LectorCinta con fmt=col          */
/* ------------------------------------------------------------------ */

test('V33 e2e 1: Landscape → DvrPlayer → app.ts → LectorCinta con fmt=col en 288×192, época real y 0 páginas de día 0', { timeout: 600_000 }, async t => {
  const e = await montarEscenario();
  const { port, origin, cookie } = e.servido;
  t.diagnostic(`mundo: ${e.ticksEpoca0} ticks en la época 0, ${e.dormidas.length} páginas dormidas, ${e.archivadas.length} chunks archivados`);
  assert.ok(e.dormidas.length >= 1, 'el motor retiró al menos una página');
  assert.ok(e.archivadas.length >= 1 && e.archivadas.every(f => f.n === 1), 'world.sqlite podado a una versión por chunk');

  const meta = JSON.parse((await http(port, '/api/cinta/meta', { cookie })).texto) as CintaMeta;
  assert.equal(meta.epoca, 1, 'la reapertura abrió la época 1');
  const epocas = consultaIndice<{ id: number; tMundo: number }>(join(e.cinta, INDICE_CINTA), 'SELECT id,tMundo FROM epocas ORDER BY id');
  const tMundo1 = epocas.find(x => x.id === 1)!.tMundo;
  const dormida = e.dormidas.find(d => d.epoca === 0 && d.t < tMundo1);
  assert.ok(dormida, `una página dormida dentro de la historia de la época 0 (tMundo de la 1: ${tMundo1})`);
  const [cx, cy] = dormida.clave.split(',').map(Number) as [number, number];

  // El paisaje a 1280×800 y 5 px/tesela pide 288×192 centrado en la página dormida.
  const ventana = computeTapeRequestWindow(cx * 16 + 8, cy * 16 + 8, 1280, 800, 5);
  assert.deepEqual([ventana.width, ventana.height], [288, 192]);

  // Red real del navegador: `crearRedCinta` sobre fetch con la cookie de sesión; se guarda cada cuerpo tal como llega.
  const crudos: { url: string; texto: string }[] = [];
  const red = crearRedCinta({ fetch: async (url, init) => {
    const { cache: _c, credentials: _k, ...resto } = init ?? {};
    const r = await fetch(`${origin}${String(url)}`, { ...resto, headers: { ...(resto.headers as Record<string, string> | undefined), Cookie: cookie, Origin: origin } });
    const texto = await r.text();
    crudos.push({ url: String(url), texto });
    return new Response(texto, { status: r.status, headers: { 'content-type': 'application/json' } });
  } });
  const cliente = clienteDeCinta();
  const jugador = new DvrPlayer({ fetchMeta: red.fetchMeta, fetchChunk: red.fetchChunk, metaPollMs: 0, viewportInicial: ventana, onFrame: cliente.onFrame });
  t.after(() => jugador.stop());
  assert.equal(await jugador.start(), true);
  jugador.setViewport(ventana); // el primer informe del paisaje: la misma ventana, ningún viaje más
  jugador.setPlaying(false);
  await jugador.seek(dormida.t);
  const enSalto = cliente.fotogramas.at(-1)!;
  assert.ok(enSalto.frame.tick <= dormida.t && enSalto.frame.tick > dormida.t - 64, `aterriza junto a ${dormida.t}: ${enSalto.frame.tick}`);
  for (let i = 0; i < 6; i++) await jugador.step(1);

  // Toda petición de tramo lleva cámara 288×192 y fmt=col, y llega en columnas: `tilesCol` en la base, `tilesPatchCol` en las deltas.
  const tramos = crudos.filter(c => c.url.startsWith('/api/cinta/chunk'));
  assert.ok(tramos.length >= 2, `tramos pedidos: ${tramos.length}`);
  for (const c of tramos) {
    const q = new URL(c.url, origin).searchParams;
    assert.equal(q.get('fmt'), 'col', c.url);
    assert.deepEqual([q.get('w'), q.get('h')], ['288', '192'], c.url);
    const r = JSON.parse(c.texto) as ChunkResp & { baseFrame?: Record<string, unknown> };
    if (r.baseFrame) assert.ok('tilesCol' in r.baseFrame && !('tiles' in r.baseFrame), `base en columnas: ${c.url}`);
    for (const d of r.deltas) assert.ok(!('tilesPatch' in d), 'ninguna delta trae tilesPatch en fmt=col');
  }
  const precargas = tramos.filter(c => Number(new URL(c.url, origin).searchParams.get('n')) > 1);
  assert.ok(precargas.length >= 1 && precargas.every(c => Number(new URL(c.url, origin).searchParams.get('n')) >= DVR_LIMITS.minChunkCount),
    `las precargas piden ≥ ${DVR_LIMITS.minChunkCount} fotogramas: ${precargas.map(c => new URL(c.url, origin).searchParams.get('n'))}`);
  assert.ok(tramos.some(c => c.texto.includes('"tilesPatchCol"')), 'alguna delta trae su parche de teselas en columnas');

  // El fotograma decodificado: la ventana entera, con la página dormida tal como L0 la vio y fiel al lector directo.
  const { frame, info } = enSalto;
  assert.equal(frame.tiles.length, 288 * 192, 'la base decodificada cubre los 288×192');
  assert.equal(info.epoca, 0, 'el fotograma de la historia es de la época 0');
  const final = teselasDormida(dormida.cuerpo);
  const servida = new Map(frame.tiles.map(x => [clave(x), x]));
  for (const tesela of final) assert.deepEqual(servida.get(clave(tesela)), tesela, `página ${dormida.clave} dormida en ${dormida.t}`);
  const directo = new LectorCinta(e.cinta);
  t.after(() => directo.close());
  const r = JSON.parse(directo.chunk({ t: frame.tick, n: 1, nivel: info.nivel, x: ventana.x, y: ventana.y, w: ventana.width, h: ventana.height }, CENTINELA)) as ChunkResp;
  const referencia = r.baseFrame!;
  assert.equal(referencia.tick, frame.tick);
  const archivadas = new Set(e.archivadas.map(f => f.key));
  // Páginas retiradas que la cinta ya tenía en ese tick (dormidas, o la elegida, viva justo antes de dormirse).
  const dormidasHasta = new Set([dormida.clave, ...e.dormidas.filter(d => d.t <= frame.tick).map(d => d.clave)]);
  const deDiaCero = new Set<string>(), generadas = new Set<string>();
  let fieles = 0;
  for (const ref of referencia.tiles) {
    const k = pagina(ref);
    if (esCentinela(ref)) { generadas.add(k); if (dormidasHasta.has(k)) deDiaCero.add(k); continue; }
    assert.deepEqual(servida.get(clave(ref)), ref, `tesela ${clave(ref)} igual por HTTP+col que en el lector`);
    fieles++;
  }
  const archivadasEnVentana = [...archivadas].filter(k => !generadas.has(k) && servida.has(`${Number(k.split(',')[0]) * 16},${Number(k.split(',')[1]) * 16}`)).length;
  t.diagnostic(`288×192 en t=${frame.tick}: ${fieles} teselas grabadas idénticas; ${generadas.size} páginas sin grabar (fondo); ${archivadasEnVentana} páginas archivadas en world.sqlite servidas desde la cinta; páginas retiradas servidas del día 0: ${deDiaCero.size}`);
  assert.equal(deDiaCero.size, 0, `0 páginas de día 0: ${[...deDiaCero]}`);
  assert.ok(fieles >= 256, 'al menos la página dormida viene de la cinta');

  // Los deltas en columnas se decodifican igual que en JSON: el último fotograma coincide con el lector directo.
  const ultimo = cliente.fotogramas.at(-1)!;
  assert.ok(ultimo.frame.tick > frame.tick, 'los pasos avanzaron sobre las deltas');
  assert.ok(cliente.fotogramas.slice(1).some(f => f.info.changedTiles !== undefined), 'algún fotograma llegó como delta');
  const rUltimo = JSON.parse(directo.chunk({ t: ultimo.frame.tick, n: 1, nivel: ultimo.info.nivel, x: ventana.x, y: ventana.y, w: ventana.width, h: ventana.height }, CENTINELA)) as ChunkResp;
  const servidaUltimo = new Map(ultimo.frame.tiles.map(x => [clave(x), x]));
  for (const ref of rUltimo.baseFrame!.tiles) if (!esCentinela(ref)) assert.deepEqual(servidaUltimo.get(clave(ref)), ref, `tras las deltas, ${clave(ref)}`);

  // Sello (época, tick) real: cada tesela de la caché lleva la época del fotograma; lo cambiado por la última delta, también
  // su tick. Con el fotograma vivo encima (como compone el paisaje), la ventana entera sale sin una tesela de otra época.
  assert.equal(cliente.paisaje.epoca, 0);
  for (const tesela of ultimo.frame.tiles) assert.equal(cliente.cache.peekStamp(tesela.x, tesela.y)?.epoca, 0, `sello de ${clave(tesela)}`);
  for (const tesela of ultimo.info.changedTiles ?? []) assert.equal(cliente.cache.peekStamp(tesela.x, tesela.y)?.tick, ultimo.frame.tick);
  const compuesta = cliente.cache.composeCoherentViewport(ventana.x, ventana.y, ventana.width, ventana.height, ultimo.frame.tick, ultimo.info.epoca, ultimo.frame.tiles);
  assert.equal(compuesta.tiles.length, ventana.width * ventana.height, 'cobertura completa en la época 0');

  // Al presente: fotogramas de la época 1 → `setDvrEpoch(1)` y la caché sellada con la 1 (nada de la 0 se compone).
  await jugador.jumpToLiveEdge();
  const vivo = cliente.fotogramas.at(-1)!;
  assert.equal(vivo.info.epoca, 1, 'el borde vivo es de la época 1');
  assert.equal(cliente.paisaje.epoca, 1, 'el paisaje recibió la época real');
  assert.ok(cliente.paisaje.epocas.includes(0) && cliente.paisaje.epocas.includes(1));
  const stamp = cliente.cache.peekStamp(vivo.frame.tiles[0]!.x, vivo.frame.tiles[0]!.y);
  assert.deepEqual([stamp?.tick, stamp?.epoca], [vivo.frame.tick, 1], 'la caché sella con la época del fotograma');
  const compuestaVivo = cliente.cache.composeCoherentViewport(ventana.x, ventana.y, ventana.width, ventana.height, vivo.frame.tick, 1);
  assert.equal(compuestaVivo.tiles.length, ventana.width * ventana.height, 'cobertura completa en la época 1');
  assert.equal(cliente.cache.composeCoherentViewport(ventana.x, ventana.y, ventana.width, ventana.height, vivo.frame.tick, 0).tiles.length, 0,
    'con la época equivocada no se compone nada');
});

/* ------------------------------------------------------------------ */
/* 2 · fmt=json frente a fmt=col por HTTP real, bootstrap y 400         */
/* ------------------------------------------------------------------ */

test('V33 e2e 2: fmt=json vs fmt=col por HTTP gzip en 256×160; GET / pide la meta sinSerie; 400 en fmt y cámara', { timeout: 600_000 }, async t => {
  const e = await montarEscenario();
  const { port, cookie } = e.servido;

  // `GET /` con sesión: el bootstrap lee la meta con `sinSerie` y nunca la serie.
  peticionesLector.length = 0;
  let boot: { meta?: CintaMeta; foco?: { x: number; y: number } } = {};
  for (let i = 0; i < 60 && !boot.meta; i++) {
    if (i) await esperar(50);
    const html = (await http(port, '/', { cookie })).texto;
    boot = JSON.parse(/<script type="application\/json" id="atlas-bootstrap">([\s\S]*?)<\/script>/.exec(html)![1]!);
  }
  assert.ok(boot.meta, 'el HTML trae la meta ligera');
  assert.deepEqual(boot.meta.serie, []);
  const metas = peticionesLector.filter(p => p.tipo === 'meta');
  assert.ok(metas.length >= 1, 'GET / leyó la meta en los hilos lectores');
  assert.ok(metas.every(p => p.tipo === 'meta' && p.sinSerie === true), `toda meta del arranque va sinSerie: ${JSON.stringify(metas)}`);
  // La ruta pública: sin `sinSerie`, con la serie; con `sinSerie=1` o `true`, vacía; cualquier otro valor, 400.
  const completa = JSON.parse((await http(port, '/api/cinta/meta', { cookie })).texto) as CintaMeta;
  assert.ok(completa.serie.length > 0, 'la meta completa trae la serie');
  for (const v of ['1', 'true']) assert.deepEqual((JSON.parse((await http(port, `/api/cinta/meta?sinSerie=${v}`, { cookie })).texto) as CintaMeta).serie, []);
  assert.equal((await http(port, '/api/cinta/meta?sinSerie=quizas', { cookie })).status, 400);

  // 400: `fmt` desconocido y una cámara 320×240 (76 800 teselas > 65 536); 320×204 sí cabe.
  const t1 = completa.t1;
  assert.equal((await http(port, `/api/cinta/chunk?t=${t1}&n=1&fmt=invalido`, { cookie })).status, 400);
  assert.equal((await http(port, `/api/cinta/chunk?t=${t1}&n=1&fmt=COL`, { cookie })).status, 400);
  assert.equal((await http(port, `/api/cinta/chunk?t=${t1}&n=1&x=0&y=0&w=320&h=240`, { cookie })).status, 400);
  assert.equal((await http(port, `/api/cinta/chunk?t=${t1}&n=1&x=0&y=0&w=${CAMARA_CINTA_MAX.ancho}&h=204&fmt=col`, { cookie })).status, 200);
  // El lector, por su cuenta, tampoco sirve más que `CAMARA_CINTA_MAX`.
  const lector = new LectorCinta(e.cinta);
  t.after(() => lector.close());
  assert.throws(() => lector.chunk({ t: t1, n: 1, x: 0, y: 0, w: 320, h: 240 }, CENTINELA), /fuera del máximo/);
  assert.throws(() => lector.chunk({ t: t1, n: 1, x: 0, y: 0, w: 16 }, CENTINELA), /incompleta/);

  // Medida en 256×160 centrado en el foco, por HTTP con gzip. Un tramo acaba donde acaba su intervalo grabado o al llegar
  // al tope de 8 MB por respuesta (`TOPE_RESPUESTA`): se busca el tramo de 30 más largo entre unas cuantas claves.
  const nivel0 = completa.niveles.find(n => n.nivel === 0)!;
  const foco = boot.foco ?? { x: 0, y: 0 };
  const camara = { x: Math.floor((foco.x - 128) / 16) * 16, y: Math.floor((foco.y - 80) / 16) * 16, w: 256, h: 160 };
  let tMedio = nivel0.t0, mejor = -1;
  for (let t = nivel0.t0; t < nivel0.t1; t += 64) {
    const r = await http(port, `/api/cinta/chunk?${consultaChunk({ t, n: 30, nivel: 0, ...camara, formato: 'col' })}`, { cookie });
    const deltas = (JSON.parse(r.texto) as ChunkResp).deltas.length;
    if (deltas > mejor) { mejor = deltas; tMedio = t; }
  }
  const pedir = (n: number, formato?: 'json' | 'col', crudo = '', cam: typeof camara = camara) =>
    http(port, `/api/cinta/chunk?${consultaChunk({ t: tMedio, n, nivel: 0, ...cam, ...(formato ? { formato } : {}) })}${crudo}`, { cookie });
  const fotos = (r: Respuesta) => { const c = JSON.parse(r.texto) as ChunkResp; return (c.baseFrame ? 1 : 0) + c.deltas.length; };
  const kb = (b: number) => Math.round(b / 102.4) / 10;
  /** El tramo decodificado fotograma a fotograma: JSON y col deben dar exactamente las mismas vistas. */
  const mismoTramo = (json: Respuesta, col: Respuesta, que: string) => {
    const rj = JSON.parse(json.texto) as ChunkResp, rc = JSON.parse(col.texto) as ChunkResp;
    let vj = rj.baseFrame!, vc = decodificarTeselasBase(rc.baseFrame as WorldView & { tilesCol?: TilesColumnar });
    assert.deepEqual(vc, vj, `${que}: base col decodificada = base JSON`);
    assert.equal(rc.deltas.length, rj.deltas.length, `${que}: los mismos fotogramas`);
    for (let i = 0; i < rj.deltas.length; i++) {
      vj = applyClientTapeDelta(vj, rj.deltas[i]!).frame; vc = applyClientTapeDelta(vc, rc.deltas[i]!).frame;
      assert.deepEqual(vc, vj, `${que}: delta ${i}`);
    }
    return rj;
  };

  // a) Un fotograma de 256×160 (40 960 teselas): mismo contenido, comparación justa de bytes.
  const json1 = await pedir(1), sinFmt1 = await pedir(1, undefined, '&fmt=json'), col1 = await pedir(1, 'col');
  assert.ok(!consultaChunk({ t: tMedio, n: 1, nivel: 0, ...camara }).includes('fmt='), 'sin formato la consulta es la de siempre');
  for (const r of [json1, sinFmt1, col1]) { assert.equal(r.status, 200, r.texto.slice(0, 200)); assert.ok(r.gzip, 'respuesta gzip'); }
  assert.equal(sinFmt1.texto, json1.texto, 'fmt=json es la respuesta clásica');
  assert.equal(mismoTramo(json1, col1, '256×160 n=1').baseFrame!.tiles.length, 40_960, 'el encuadre 256×160 son 40 960 teselas');
  const base = { json: { bytes: Buffer.byteLength(json1.texto), gzip: json1.bruto.length }, col: { bytes: Buffer.byteLength(col1.texto), gzip: col1.bruto.length } };
  t.diagnostic(`256×160 · 1 fotograma (40 960 teselas) en t=${tMedio}: JSON ${kb(base.json.bytes)} KB (${kb(base.json.gzip)} KB gzip) · col ${kb(base.col.bytes)} KB (${kb(base.col.gzip)} KB gzip) · col/JSON gzip ${(base.col.gzip / base.json.gzip).toFixed(3)}, sin comprimir ${(base.col.bytes / base.json.bytes).toFixed(3)}`);
  assert.ok(base.col.gzip < base.json.gzip, 'col pesa menos que JSON por el cable');
  assert.ok(base.col.bytes < base.json.bytes, 'y también sin comprimir');

  // b) El trozo de reproducción (n=30) en 256×160 contra el tope de 8 MB por respuesta.
  const json30 = await pedir(30), col30 = await pedir(30, 'col');
  const [fotosJson30, fotosCol30] = [fotos(json30), fotos(col30)];
  t.diagnostic(`256×160 · n=30 con el tope de 8 MB: JSON ${fotosJson30} fotograma(s) en ${kb(Buffer.byteLength(json30.texto))} KB (${kb(json30.bruto.length)} KB gzip) · col ${fotosCol30} fotogramas en ${kb(Buffer.byteLength(col30.texto))} KB (${kb(col30.bruto.length)} KB gzip)`);
  assert.ok(fotosCol30 >= 8 && fotosCol30 > fotosJson30, `col cabe en más fotogramas que JSON (${fotosCol30} frente a ${fotosJson30})`);

  // c) Deltas: donde el JSON no toca el tope (128×96), los 30 fotogramas decodificados son idénticos en los dos formatos.
  const estrecha = { x: camara.x + 64, y: camara.y + 32, w: 128, h: 96 };
  const jsonE = await pedir(30, undefined, '', estrecha), colE = await pedir(30, 'col', '', estrecha);
  const rE = mismoTramo(jsonE, colE, '128×96 n=30');
  assert.ok(rE.deltas.length >= 8, `el tramo trae deltas: ${rE.deltas.length}`);
  assert.ok(colE.texto.includes('"tilesPatchCol"') && !colE.texto.includes('"tilesPatch"'), 'las deltas col traen el parche en columnas');
  t.diagnostic(`128×96 · ${1 + rE.deltas.length} fotogramas: JSON ${kb(jsonE.bruto.length)} KB gzip · col ${kb(colE.bruto.length)} KB gzip · col/JSON ${(colE.bruto.length / jsonE.bruto.length).toFixed(3)}`);
});

/* ------------------------------------------------------------------ */
/* 3 · Siembra en createApp directo                                     */
/* ------------------------------------------------------------------ */

test('V33 e2e 3: createApp directo siembra los chunks que world.sqlite ya tenía archivados al abrir la cinta', { timeout: 600_000 }, async t => {
  const e = await montarEscenario();
  // Copia del mundo W1 sin su cinta: `world.sqlite` con chunks archivados y ninguna cinta todavía.
  const dir = join(raizTmp, 'w3'); mkdirSync(dir, { recursive: true });
  // El `world.sqlite` del W1 tal como quedó al cerrar la época 0, sin la carpeta de la cinta.
  const mundo = join(dir, 'world.sqlite');
  copyFileSync(e.mundoEpoca0, mundo);
  assert.ok(existsSync(mundo) && !existsSync(join(dir, 'cinta')), 'un mundo sin cinta');
  const archivadas = consultaIndice<{ key: string; tick: number }>(mundo, 'SELECT key,max(tick) AS tick FROM chunks GROUP BY key');
  assert.ok(archivadas.length >= 1, 'el mundo ya tiene chunks archivados');

  const s = await abrir(mundo, estaticos(dir));
  t.after(() => cerrar(s));
  assert.ok(s.app.grabaCinta, 'createApp directo graba la cinta');
  for (let i = 0; i < 8; i++) s.app.stepOnce();
  await s.app.flushTape();
  const indice = join(dir, 'cinta', INDICE_CINTA);
  let sembradas: { clave: string; t: number; cuerpo: Uint8Array }[] = [];
  for (const limite = performance.now() + 60_000; performance.now() < limite; await esperar(100)) {
    try { sembradas = consultaIndice(indice, 'SELECT clave,t,cuerpo FROM paginas_dormidas'); } catch { /* aún sin catálogo */ }
    if (sembradas.length >= archivadas.length) break;
  }
  t.diagnostic(`siembra directa: ${sembradas.length} páginas de ${archivadas.length} chunks archivados`);
  const claves = new Set(sembradas.map(f => f.clave));
  assert.deepEqual(archivadas.filter(f => !claves.has(f.key)).map(f => f.key), [], 'cada chunk archivado quedó sembrado al abrir la cinta');
  // Y se sirve: la página sembrada, nunca el terreno generado del día 0.
  const lector = new LectorCinta(join(dir, 'cinta'));
  t.after(() => lector.close());
  const meta = lector.meta();
  for (const f of sembradas) {
    const [cx, cy] = f.clave.split(',').map(Number) as [number, number];
    const r = JSON.parse(lector.chunk({ t: meta.t1, n: 1, nivel: 0, x: cx * 16, y: cy * 16, w: 16, h: 16 }, CENTINELA)) as ChunkResp;
    assert.ok(r.baseFrame, `hay fotograma en ${meta.t1}`);
    assert.equal(r.baseFrame.tiles.filter(esCentinela).length, 0, `la página ${f.clave} no cae al día 0`);
    assert.equal(teselasDormida(f.cuerpo).length, 256);
  }
});

/* ------------------------------------------------------------------ */
/* 4 · Detalles de la revisión de T02                                   */
/* ------------------------------------------------------------------ */

test('V33 e2e 4: no finitos sin enmascarar, siembra que descarta solo el grupo malo, columnas tras JSON e id de cancelación acotado', { timeout: 600_000 }, async t => {
  // a) `cuantizarTeselaCinta` deja pasar NaN/±Infinity (ni los vuelve 0 ni borra una calzada) y sigue cuantizando lo finito.
  const rara = { x: 1, y: 2, terrain: 'meadow', moisture: Number.NaN, vegetation: Number.POSITIVE_INFINITY, food: 0.123456,
    paved: Number.NEGATIVE_INFINITY, T: Number.NaN, mat: [[3, Number.NaN], [4, 0.33333]] } as unknown as Tile;
  const q = cuantizarTeselaCinta(rara) as Tile & Record<string, unknown>;
  assert.ok(Number.isNaN(q.moisture) && q.vegetation === Number.POSITIVE_INFINITY && q.paved === Number.NEGATIVE_INFINITY && Number.isNaN(q.T as number));
  assert.equal(q.food, 0.12);
  assert.ok(Number.isNaN((q.mat as [number, number][])[0]![1]) && (q.mat as [number, number][])[1]![1] === 0.33);
  const limpia = { x: 0, y: 0, terrain: 'meadow', moisture: 0.5, vegetation: Number.NaN, food: 0.25 } as Tile;
  assert.equal(cuantizarTeselaCinta(limpia), limpia, 'sin nada que cuantizar devuelve la misma tesela (también con un NaN)');

  // b) Siembra: un grupo inválido (t > tMundo, clave que no es de chunk, claves mezcladas) no aborta los válidos del lote.
  const dir = join(raizTmp, 'siembra'); mkdirSync(dir, { recursive: true });
  const escritor = new EscritorCinta({ directorio: join(dir, 'cinta'), fotogramasBloqueL0: 16, cuantizarTeselas: true });
  const avisos: string[] = [], warn = console.warn;
  console.warn = (...args: unknown[]) => { avisos.push(args.map(String).join(' ')); };
  try {
    escritor.abrir({ instanciaId: 'siembra', epoca: 0, tMundo: 100, motivo: 'reinicio' });
    const teselas = (cx: number, cy: number): Tile[] => [{ x: cx * 16, y: cy * 16, terrain: 'meadow', moisture: 0.5, vegetation: 0.5, food: 0.25 }];
    const nuevas = escritor.sembrarDormidas([
      [{ clave: '0,0', t: 40, teselas: teselas(0, 0) }],
      [{ clave: '1,0', t: 50, teselas: teselas(1, 0) }, { clave: '1,0', t: 101, teselas: teselas(1, 0) }],
      [{ clave: 'no-es-chunk', t: 10, teselas: teselas(2, 0) }],
      [{ clave: '3,0', t: 10, teselas: teselas(3, 0) }, { clave: '4,0', t: 20, teselas: teselas(4, 0) }],
      [],
      [{ clave: '-2,5', t: 90, teselas: teselas(-2, 5) }],
    ]);
    assert.equal(nuevas, 2, 'los dos grupos válidos (0,0 y -2,5) se siembran');
    // Un grupo con `teselas: null` o `teselas: [null]` (o una entrada que no es objeto, o un grupo que no es lista) se descarta sin TypeError
    // y sin abortar a sus vecinos válidos, que se siembran.
    const malformados = [
      [{ clave: '5,5', t: 10, teselas: teselas(5, 5) }],
      [{ clave: '9,5', t: 10, teselas: [null] }], // una tesela `null` dentro de la lista: con la cuantización activa lanzaría un TypeError
      [{ clave: '6,5', t: 10, teselas: null }],
      [null],
      [{ clave: '8,5', t: 10, teselas: teselas(8, 5) }, null],
      null,
      [{ clave: '7,5', t: 10, teselas: teselas(7, 5) }],
    ] as unknown as Parameters<typeof escritor.sembrarDormidas>[0];
    assert.doesNotThrow(() => escritor.sembrarDormidas([[]]));
    assert.equal(escritor.sembrarDormidas(malformados), 2, 'los grupos 5,5 y 7,5 se siembran; los malformados se descartan');
  } finally { console.warn = warn; escritor.close(); }
  const filas = consultaIndice<{ clave: string }>(join(dir, 'cinta', INDICE_CINTA), 'SELECT clave FROM paginas_dormidas ORDER BY clave');
  assert.deepEqual(filas.map(f => f.clave), ['-2,5', '0,0', '5,5', '7,5']);
  assert.equal(avisos.length, 2, `un aviso por siembra con descartes: ${avisos}`);
  assert.match(avisos[0]!, /descartó 3 grupo/);
  assert.match(avisos[1]!, /descartó 4 grupo/); // `teselas: [null]`, `teselas: null`, `[null]` y `[válida, null]`; el grupo `null` ni se mira

  // c) Columnas: ida y vuelta exacta tras JSON; una clave con `undefined` explícito se omite como en `JSON.stringify`.
  const conHuecos = [{ x: -3, y: 7, terrain: 'meadow', feature: undefined, moisture: 0.5 }, { x: -2, y: 7, terrain: 'soil', moisture: 0.30000000000000004 }] as unknown as Tile[];
  const cable = JSON.parse(JSON.stringify(encodeTilesCol(conHuecos)));
  const vuelta = decodeTilesCol(cable);
  assert.deepEqual(vuelta, JSON.parse(JSON.stringify(conHuecos)));
  assert.ok(!('feature' in vuelta[0]!), 'la clave con undefined explícito no vuelve como presente');

  // d) El id que viaja por el `Int32Array` de cancelación da la vuelta en 1..2³¹−1 sin desbordar.
  const e = await montarEscenario();
  const lectores = new LectoresCinta({ directorio: e.cinta, topeBytes: 1e9, observerOnly: false, turbo: false, hilos: 1 });
  t.after(() => lectores.close());
  (lectores as unknown as { siguiente: number }).siguiente = 0x7fffffff - 1;
  for (let i = 0; i < 3; i++) {
    const r = await lectores.leer({ tipo: 'meta', sinSerie: true }, { gzip: false, estado: 'ok' });
    assert.equal((JSON.parse(r.cuerpo.toString('utf8')) as CintaMeta).version, 3);
  }
  assert.equal((lectores as unknown as { siguiente: number }).siguiente, 2, '0x7ffffffe → 0x7fffffff → 1 → 2');
});

/* ------------------------------------------------------------------ */
/* 5 · fmt=col no reenvía fotogramas anteriores a `t`                    */
/* ------------------------------------------------------------------ */

test('V33 e2e 5: con fmt=col el tramo empieza en el primer fotograma ≥ t (bloques L0 = 16, 288×192, deltas densos) y respeta TOPE_RESPUESTA', { timeout: 300_000 }, async t => {
  const params = parseParams('motor.hilos=1,persistencia.cadaTicks=200');
  const plantilla = JSON.parse(JSON.stringify(projectMirrorWorld(createWorld(42, params)))) as WorldView;
  const AN = 288, AL = 192, PASO = 4, FOTOGRAMAS = 40;
  const dir = mkdtempSync(join(raizTmp, 'denso-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const escritor = new EscritorCinta({ directorio: join(dir, 'cinta'), fotogramasBloqueL0: 16 });
  escritor.abrir({ instanciaId: 'denso', epoca: 0, tMundo: 0, motivo: 'reinicio' });
  // Cada fotograma cambia todas las teselas de la cámara (deltas densas, ≈ 1 MB cada una en columnas).
  const valor = (x: number, y: number, i: number, k: number): number => ((x * 31 + y * 17 + i * 101 + k * 7) % 100) / 100;
  const teselasDe = (i: number): Tile[] => {
    const out: Tile[] = [];
    for (let y = 0; y < AL; y++) for (let x = 0; x < AN; x++) {
      out.push({ x, y, terrain: 'meadow', moisture: valor(x, y, i, 1), vegetation: valor(x, y, i, 2), food: valor(x, y, i, 3) } as Tile);
    }
    return out;
  };
  let seq = 0;
  for (let i = 0; i < FOTOGRAMAS; i++) {
    const tick = i * PASO, tiles = teselasDe(i);
    const vista = JSON.parse(JSON.stringify(plantilla)) as WorldView;
    Object.assign(vista, { tick, sequence: tick, day: 1, tiles: i === 0 ? tiles : [] });
    const corte: Corte = { seq: ++seq, epoca: 0, t: tick, vista, tilesCambiadas: i === 0 ? 'todas' : tiles, hitos: [], catalogo: [], hz: 50,
      serie: { poblacion: vista.people.length, nacimientos: 0, muertes: 0, fauna: 0, estructuras: 0, sustancias: 0, hz: 50 } };
    escritor.registrar(corte);
  }
  escritor.flush();
  escritor.close();

  const lector = new LectorCinta(join(dir, 'cinta'));
  t.after(() => lector.close());
  const cam = { x: 0, y: 0, w: AN, h: AL };
  const pedir = (tick: number, n: number, formato: 'col' | 'json' = 'col') => {
    const crudo = lector.chunk({ t: tick, n, nivel: 0, ...cam, formato }, CENTINELA);
    return { crudo, bytes: Buffer.byteLength(crudo), r: JSON.parse(crudo) as ChunkResp & { baseFrame?: Record<string, unknown> } };
  };
  const ticks = (r: ChunkResp): number[] => [...(r.baseFrame ? [r.baseFrame.tick as number] : []), ...r.deltas.map(d => d.tick)];

  // a) Salto a t=32 (el fotograma 8, a media altura del primer bloque de 16) con n=32.
  const salto = pedir(32, 32);
  const ts = ticks(salto.r);
  t.diagnostic(`salto t=32 n=32: ${ts.length} fotogramas [${ts[0]}…${ts.at(-1)}], ${salto.bytes} B`);
  assert.equal(ts[0], 32, 'la base es el fotograma 32: nada anterior al salto');
  assert.ok(ts.every(x => x >= 32), 'ningún fotograma < t');
  assert.ok(ts.length >= 2, `trae fotogramas posteriores al salto (${ts.length})`);
  assert.ok(salto.bytes <= TOPE_RESPUESTA, `salto: ${salto.bytes} B ≤ ${TOPE_RESPUESTA}`);
  assert.deepEqual(ts, ts.map((_, i) => 32 + i * PASO), 'fotogramas consecutivos, sin huecos');

  // b) Precarga desde t=33 (cargado = 32, el cliente pide cargado + 1): primer fotograma ≥ 33 = 36, sin arrastrar el 0…32.
  const precarga = pedir(33, 32);
  const tp = ticks(precarga.r);
  t.diagnostic(`precarga t=33 n=32: ${tp.length} fotogramas [${tp[0]}…${tp.at(-1)}], ${precarga.bytes} B`);
  assert.ok((precarga.r.baseFrame!.tick as number) >= 33 && tp[0] === 36, `baseFrame.tick ≥ desde: ${tp[0]}`);
  assert.ok(tp.length >= 2, `trae fotogramas útiles (${tp.length})`);
  assert.ok(precarga.bytes <= TOPE_RESPUESTA, `precarga: ${precarga.bytes} B ≤ ${TOPE_RESPUESTA} (8 MiB)`);
  assert.ok(precarga.r.hayMas, 'queda cinta por delante');
  // La base en columnas decodificada es la misma que sirve el camino n=1 en JSON para ese tick.
  const base = decodificarTeselasBase(precarga.r.baseFrame as unknown as WorldView & { tilesCol?: TilesColumnar });
  const exacta = pedir(36, 1, 'json').r.baseFrame as unknown as WorldView;
  assert.deepEqual([...base.tiles].sort((a, b) => a.y - b.y || a.x - b.x), [...exacta.tiles].sort((a, b) => a.y - b.y || a.x - b.x));
  // c) El formato clásico conserva el fotograma clave (compatibilidad con V23): arranca en el primer fotograma del bloque.
  const clasico = pedir(33, 32, 'json');
  assert.equal(clasico.r.baseFrame!.tick, 0, 'fmt=json: la base sigue siendo el fotograma clave del bloque');

  // d) El reproductor aterriza en el último fotograma ≤ t aunque el tramo `col` empiece en el primero ≥ t: t = 34 cae entre
  // el 32 y el 36 (otro viaje, n = 1) y la cola sigue en el 36 sin reenviar nada anterior.
  const cliente = clienteDeCinta();
  const peticiones: { t: number; n: number }[] = [];
  const jugador = new DvrPlayer({ metaPollMs: 0, fetchMeta: async () => lector.meta(), viewportInicial: { x: 0, y: 0, width: AN, height: AL },
    fetchChunk: async ({ signal: _s, ...req }) => { peticiones.push({ t: req.t, n: req.n }); return JSON.parse(lector.chunk(req, CENTINELA)) as ChunkResp; },
    onFrame: cliente.onFrame });
  t.after(() => jugador.stop());
  assert.equal(await jugador.start(), true);
  jugador.setPlaying(false);
  peticiones.length = 0;
  await jugador.seek(34);
  assert.equal(cliente.fotogramas.at(-1)!.frame.tick, 32, 'aterriza en el último fotograma ≤ 34');
  assert.deepEqual(peticiones.slice(0, 2).map(p => p.t), [34, 34], 'un tramo (n > 1) y el aterrizaje exacto (n = 1); lo demás es precarga');
  assert.ok(peticiones[0]!.n > 1 && peticiones[1]!.n === 1);
  await jugador.step(1);
  assert.equal(cliente.fotogramas.at(-1)!.frame.tick, 36, 'el siguiente paso es el fotograma 36 del tramo');
  peticiones.length = 0;
  await jugador.seek(36); // justo en un fotograma: sin viaje extra
  assert.equal(cliente.fotogramas.at(-1)!.frame.tick, 36);
  assert.ok(peticiones[0]!.n > 1 && peticiones.every(p => p.t !== 36 || p.n > 1), 'sobre un fotograma basta un viaje (sin aterrizaje n = 1)');
});

/* ------------------------------------------------------------------ */
/* 6 · la cámara cambia durante el respaldo n = 1 de un salto           */
/* ------------------------------------------------------------------ */

test('V33 e2e 6: si la cámara cambia durante el respaldo n = 1 del salto, la cola del tramo viejo se descarta y el siguiente paso sale con la cámara nueva', { timeout: 300_000 }, async t => {
  const params = parseParams('motor.hilos=1,persistencia.cadaTicks=200');
  const plantilla = JSON.parse(JSON.stringify(projectMirrorWorld(createWorld(42, params)))) as WorldView;
  const AN = 32, AL = 32, PASO = 4, FOTOGRAMAS = 24;
  const dir = mkdtempSync(join(raizTmp, 'camara-respaldo-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const escritor = new EscritorCinta({ directorio: join(dir, 'cinta'), fotogramasBloqueL0: 16 });
  escritor.abrir({ instanciaId: 'camara-respaldo', epoca: 0, tMundo: 0, motivo: 'reinicio' });
  const teselasDe = (i: number): Tile[] => {
    const out: Tile[] = [];
    for (let y = 0; y < AL; y++) for (let x = 0; x < AN; x++) out.push({ x, y, terrain: 'meadow', moisture: ((x + y + i) % 10) / 10, vegetation: 0.5, food: 0.5 } as Tile);
    return out;
  };
  let seq = 0;
  for (let i = 0; i < FOTOGRAMAS; i++) {
    const tick = i * PASO, tiles = teselasDe(i);
    const vista = JSON.parse(JSON.stringify(plantilla)) as WorldView;
    Object.assign(vista, { tick, sequence: tick, day: 1, tiles: i === 0 ? tiles : [] });
    const corte: Corte = { seq: ++seq, epoca: 0, t: tick, vista, tilesCambiadas: i === 0 ? 'todas' : tiles, hitos: [], catalogo: [], hz: 50,
      serie: { poblacion: vista.people.length, nacimientos: 0, muertes: 0, fauna: 0, estructuras: 0, sustancias: 0, hz: 50 } };
    escritor.registrar(corte);
  }
  escritor.flush();
  escritor.close();

  const lector = new LectorCinta(join(dir, 'cinta'));
  t.after(() => lector.close());
  const cliente = clienteDeCinta();
  const peticiones: { t: number; n: number; x: number }[] = [];
  let jugador!: DvrPlayer;
  let respaldos = 0;
  jugador = new DvrPlayer({ metaPollMs: 0, viewportCoalesceMs: 5, fetchMeta: async () => lector.meta(), viewportInicial: { x: 0, y: 0, width: AN, height: AL },
    fetchChunk: async ({ signal: _s, ...req }) => {
      peticiones.push({ t: req.t, n: req.n, x: req.x ?? 0 });
      // El primer respaldo n = 1 del salto a t = 34: la cámara se mueve a x = 100 mientras vuela.
      if (req.t === 34 && req.n === 1 && respaldos++ === 0) {
        jugador.setViewport({ x: 100, y: 0, width: AN, height: AL });
        await esperar(30); // la fusión de la cámara (5 ms) vence mientras el respaldo vuela
      }
      return JSON.parse(lector.chunk(req, CENTINELA)) as ChunkResp;
    },
    onFrame: cliente.onFrame });
  t.after(() => jugador.stop());
  assert.equal(await jugador.start(), true);
  jugador.setPlaying(false);
  peticiones.length = 0;
  await jugador.seek(34);
  assert.equal(respaldos >= 1, true, 'el respaldo n = 1 se pidió');
  const aterrizaje = cliente.fotogramas.at(-1)!;
  assert.equal(aterrizaje.frame.tick, 32, 'aterriza en el último fotograma ≤ 34');
  assert.ok(aterrizaje.frame.tiles.every(tesela => tesela.x >= 100), 'el aterrizaje ya está en la cámara nueva (x = 100)');
  peticiones.length = 0;
  await jugador.step(1);
  const siguiente = cliente.fotogramas.at(-1)!;
  assert.equal(siguiente.frame.tick, 36, 'el siguiente paso es el 36');
  assert.ok(siguiente.frame.tiles.length > 0 && siguiente.frame.tiles.every(tesela => tesela.x >= 100), 'el 36 sale con x = 100, nunca con x = 0');
  assert.ok(peticiones.every(p => p.x === 100), `ninguna petición posterior usa la cámara vieja: ${JSON.stringify(peticiones)}`);
});

/* ------------------------------------------------------------------ */
/* 7 · cámara movida durante el respaldo n = 1: primer paso y respaldo fallido */
/* ------------------------------------------------------------------ */

function cintaParaCamara(t: TestContext, nombre: string): LectorCinta {
  const params = parseParams('motor.hilos=1,persistencia.cadaTicks=200');
  const plantilla = JSON.parse(JSON.stringify(projectMirrorWorld(createWorld(42, params)))) as WorldView;
  const AN = 32, AL = 32, PASO = 4, FOTOGRAMAS = 24;
  const dir = mkdtempSync(join(raizTmp, `${nombre}-`));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const escritor = new EscritorCinta({ directorio: join(dir, 'cinta'), fotogramasBloqueL0: 16 });
  escritor.abrir({ instanciaId: nombre, epoca: 0, tMundo: 0, motivo: 'reinicio' });
  let seq = 0;
  for (let i = 0; i < FOTOGRAMAS; i++) {
    const tick = i * PASO, tiles: Tile[] = [];
    for (let y = 0; y < AL; y++) for (let x = 0; x < AN; x++) tiles.push({ x, y, terrain: 'meadow', moisture: ((x + y + i) % 10) / 10, vegetation: 0.5, food: 0.5 } as Tile);
    const vista = JSON.parse(JSON.stringify(plantilla)) as WorldView;
    Object.assign(vista, { tick, sequence: tick, day: 1, tiles: i === 0 ? tiles : [] });
    escritor.registrar({ seq: ++seq, epoca: 0, t: tick, vista, tilesCambiadas: i === 0 ? 'todas' : tiles, hitos: [], catalogo: [], hz: 50,
      serie: { poblacion: vista.people.length, nacimientos: 0, muertes: 0, fauna: 0, estructuras: 0, sustancias: 0, hz: 50 } } as Corte);
  }
  escritor.flush();
  escritor.close();
  const lector = new LectorCinta(join(dir, 'cinta'));
  t.after(() => lector.close());
  return lector;
}

test('V33 e2e 7a: con el debounce normal de 200 ms, el primer «siguiente» tras aterrizar con la cámara movida avanza ya a t = 36 con x = 100', { timeout: 300_000 }, async t => {
  const lector = cintaParaCamara(t, 'camara-primer-paso');
  const cliente = clienteDeCinta();
  const peticiones: { t: number; n: number; x: number }[] = [];
  let jugador!: DvrPlayer;
  let respaldos = 0;
  jugador = new DvrPlayer({ metaPollMs: 0, fetchMeta: async () => lector.meta(), viewportInicial: { x: 0, y: 0, width: 32, height: 32 },
    fetchChunk: async ({ signal: _s, ...req }) => {
      peticiones.push({ t: req.t, n: req.n, x: req.x ?? 0 });
      if (req.t === 34 && req.n === 1 && respaldos++ === 0) {
        jugador.setViewport({ x: 100, y: 0, width: 32, height: 32 });
        await esperar(30); // la fusión (200 ms por defecto) NO vence: el paso llega antes
      }
      return JSON.parse(lector.chunk(req, CENTINELA)) as ChunkResp;
    },
    onFrame: cliente.onFrame });
  t.after(() => jugador.stop());
  assert.equal(await jugador.start(), true);
  jugador.setPlaying(false);
  peticiones.length = 0;
  await jugador.seek(34);
  assert.equal(cliente.fotogramas.at(-1)!.frame.tick, 32, 'aterriza en el último fotograma ≤ 34');
  peticiones.length = 0;
  await jugador.step(1); // dentro de los 200 ms: la primera pulsación debe bastar
  const siguiente = cliente.fotogramas.at(-1)!;
  assert.equal(siguiente.frame.tick, 36, 'la primera pulsación avanza al 36');
  assert.ok(siguiente.frame.tiles.length > 0 && siguiente.frame.tiles.every(tesela => tesela.x >= 100), 'el 36 sale con x = 100');
  assert.ok(peticiones.every(p => p.x === 100), `ninguna petición usa la cámara vieja: ${JSON.stringify(peticiones)}`);
});

test('V33 e2e 7b: si el respaldo n = 1 de la cámara movida falla, el salto no emite ningún fotograma con la cámara vieja (x = 0)', { timeout: 300_000 }, async t => {
  const lector = cintaParaCamara(t, 'camara-respaldo-falla');
  const cliente = clienteDeCinta();
  let jugador!: DvrPlayer;
  let moverCamara = true;
  jugador = new DvrPlayer({ metaPollMs: 0, viewportCoalesceMs: 5, fetchMeta: async () => lector.meta(), viewportInicial: { x: 0, y: 0, width: 32, height: 32 },
    fetchChunk: async ({ signal: _s, ...req }) => {
      if (req.t === 34 && req.n === 1) {
        if (moverCamara) { // primer respaldo: la cámara se mueve y la petición vieja se descarta
          moverCamara = false;
          jugador.setViewport({ x: 100, y: 0, width: 32, height: 32 });
          await esperar(30);
        } else if (req.x === 100) throw new Error('fallo transitorio del respaldo n = 1'); // la repetición con la cámara nueva falla
      }
      return JSON.parse(lector.chunk(req, CENTINELA)) as ChunkResp;
    },
    onFrame: cliente.onFrame });
  t.after(() => jugador.stop());
  assert.equal(await jugador.start(), true);
  jugador.setPlaying(false);
  const antes = cliente.fotogramas.length;
  const tickAntes = jugador.currentTick;
  const sinSalto = await (jugador as unknown as { jump(t: number, r: string, d: number): Promise<boolean> }).jump(34, 'seek', 1);
  assert.equal(sinSalto, false, 'el salto devuelve false');
  assert.equal(cliente.fotogramas.length, antes, 'no se emitió ningún fotograma');
  assert.ok(cliente.fotogramas.slice(antes).every(f => f.frame.tiles.every(tesela => tesela.x >= 100)), 'ninguno con la cámara vieja');
  assert.equal(jugador.currentTick, tickAntes, 'el cabezal se conserva');
});

test('V33 e2e 7c: si el respaldo n = 1 falla una vez tras vencer el debounce de la cámara, el refresco programado repinta x = 100 en el tick conservado sin pulsación manual', { timeout: 300_000 }, async t => {
  const lector = cintaParaCamara(t, 'camara-respaldo-recupera');
  const cliente = clienteDeCinta();
  const peticiones: { t: number; n: number; x: number }[] = [];
  let jugador!: DvrPlayer;
  let moverCamara = true, fallos = 0;
  jugador = new DvrPlayer({ metaPollMs: 0, viewportCoalesceMs: 5, fetchMeta: async () => lector.meta(), viewportInicial: { x: 0, y: 0, width: 32, height: 32 },
    fetchChunk: async ({ signal: _s, ...req }) => {
      peticiones.push({ t: req.t, n: req.n, x: req.x ?? 0 });
      if (req.t === 34 && req.n === 1) {
        if (moverCamara) {
          moverCamara = false;
          jugador.setViewport({ x: 100, y: 0, width: 32, height: 32 });
          await esperar(30); // el debounce (5 ms) vence mientras vuela el respaldo
        } else if (req.x === 100 && fallos++ === 0) throw new Error('fallo transitorio del respaldo n = 1');
      }
      return JSON.parse(lector.chunk(req, CENTINELA)) as ChunkResp;
    },
    onFrame: cliente.onFrame });
  t.after(() => jugador.stop());
  assert.equal(await jugador.start(), true);
  jugador.setPlaying(false);
  const antes = cliente.fotogramas.length;
  const tickAntes = jugador.currentTick;
  const sinSalto = await (jugador as unknown as { jump(t: number, r: string, d: number): Promise<boolean> }).jump(34, 'seek', 1);
  assert.equal(sinSalto, false, 'el salto devuelve false');
  assert.equal(fallos, 1, 'el respaldo falló una vez');
  assert.equal(cliente.fotogramas.length, antes, 'el salto no emitió nada (ni la cámara vieja)');
  await esperar(150); // sin ninguna pulsación: el refresco programado dispara solo
  const nuevos = cliente.fotogramas.slice(antes);
  assert.equal(nuevos.length, 1, `el refresco pintó un único fotograma: ${nuevos.length}`);
  assert.equal(nuevos[0]!.frame.tick, tickAntes, 'en el tick conservado');
  assert.ok(nuevos[0]!.frame.tiles.length > 0 && nuevos[0]!.frame.tiles.every(tesela => tesela.x >= 100), 'con la cámara nueva (x = 100)');
  assert.equal(jugador.snapshot().error, null, 'sin error residual');
});

test('V33 e2e 7d: si el servidor sigue caído, el refresco de x = 100 se intenta una sola vez y termina en error (sin bucle)', { timeout: 300_000 }, async t => {
  const lector = cintaParaCamara(t, 'camara-respaldo-persistente');
  const cliente = clienteDeCinta();
  const peticiones: { t: number; n: number; x: number }[] = [];
  let jugador!: DvrPlayer;
  let moverCamara = true;
  jugador = new DvrPlayer({ metaPollMs: 0, viewportCoalesceMs: 5, fetchMeta: async () => lector.meta(), viewportInicial: { x: 0, y: 0, width: 32, height: 32 },
    fetchChunk: async ({ signal: _s, ...req }) => {
      peticiones.push({ t: req.t, n: req.n, x: req.x ?? 0 });
      if (req.t === 34 && req.n === 1 && moverCamara) {
        moverCamara = false;
        jugador.setViewport({ x: 100, y: 0, width: 32, height: 32 });
        await esperar(30);
      } else if (req.x === 100) throw new Error('servidor caído'); // todo lo de la cámara nueva falla
      return JSON.parse(lector.chunk(req, CENTINELA)) as ChunkResp;
    },
    onFrame: cliente.onFrame });
  t.after(() => jugador.stop());
  assert.equal(await jugador.start(), true);
  jugador.setPlaying(false);
  const antes = cliente.fotogramas.length;
  const tickAntes = jugador.currentTick;
  peticiones.length = 0;
  const sinSalto = await (jugador as unknown as { jump(t: number, r: string, d: number): Promise<boolean> }).jump(34, 'seek', 1);
  assert.equal(sinSalto, false);
  await esperar(400); // margen de sobra para que un bucle se manifestara (debounce de 5 ms)
  const refrescos = peticiones.filter(p => p.x === 100 && p.t === tickAntes);
  assert.equal(refrescos.length, 1, `un único refresco de x = 100: ${JSON.stringify(peticiones)}`);
  assert.equal(cliente.fotogramas.length, antes, 'no se pintó nada');
  assert.notEqual(jugador.snapshot().error, null, 'termina con error');
  const tras = peticiones.length;
  await esperar(200);
  assert.equal(peticiones.length, tras, 'ya no pide nada más');
});

test('V33 e2e 7e: detener el reproductor o iniciar otro salto antes de que venza el refresco programado lo cancela sin fugas', { timeout: 300_000 }, async t => {
  for (const cancela of ['stop', 'salto'] as const) {
    const lector = cintaParaCamara(t, `camara-respaldo-cancela-${cancela}`);
    const peticiones: { t: number; n: number; x: number }[] = [];
    let jugador!: DvrPlayer;
    let moverCamara = true;
    jugador = new DvrPlayer({ metaPollMs: 0, viewportCoalesceMs: 80, fetchMeta: async () => lector.meta(), viewportInicial: { x: 0, y: 0, width: 32, height: 32 },
      fetchChunk: async ({ signal: _s, ...req }) => {
        peticiones.push({ t: req.t, n: req.n, x: req.x ?? 0 });
        if (req.t === 34 && req.n === 1 && moverCamara) {
          moverCamara = false;
          jugador.setViewport({ x: 100, y: 0, width: 32, height: 32 });
          await esperar(120); // el debounce (80 ms) vence durante el respaldo
        } else if (req.t === 34 && req.n === 1 && req.x === 100) throw new Error('fallo transitorio del respaldo n = 1');
        return JSON.parse(lector.chunk(req, CENTINELA)) as ChunkResp;
      },
      onFrame: () => {} });
    t.after(() => jugador.stop());
    assert.equal(await jugador.start(), true);
    jugador.setPlaying(false);
    const tickAntes = jugador.currentTick;
    assert.equal(await (jugador as unknown as { jump(t: number, r: string, d: number): Promise<boolean> }).jump(34, 'seek', 1), false);
    peticiones.length = 0;
    if (cancela === 'stop') jugador.stop(); else void (jugador as unknown as { jump(t: number, r: string, d: number): Promise<boolean> }).jump(8, 'seek', 1);
    await esperar(250);
    assert.equal(peticiones.filter(p => p.t === tickAntes && p.n === 1).length, 0, `${cancela}: no hay refresco tras cancelar`);
    if (cancela === 'stop') assert.equal(peticiones.length, 0, 'stop: ninguna petición');
  }
});
