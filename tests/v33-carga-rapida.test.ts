/**
 * V33 · Frente C — arranque en un viaje, cero peticiones de cinta sin cámara, caché immutable de activos y cabeza de cinta por WebSocket.
 *  1. HTTP y seguridad: caché por tipo de recurso, `#atlas-bootstrap` (con escape) y CSP intacta.
 *  2. WebSocket `cintaCabeza` y `DvrPlayer.actualizarCabeza` sin sondeos HTTP.
 *  3. V4: Chromium real con CDP a 440 ms de RTT y 450 KB/s contra el servidor de este árbol (con `npm run build`) y una cinta real.
 */
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { request, type IncomingHttpHeaders } from 'node:http';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import test, { type TestContext } from 'node:test';
import { setImmediate as cede, setTimeout as esperar } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { gunzipSync } from 'node:zlib';
import { WebSocket } from 'ws';
import { createApp, ASSET_CON_HASH, jsonSeguroParaHtml } from '../src/server/app.js';
import { Store } from '../src/server/store.js';
import { DVR_LIMITS, DvrPlayer, PerfilCinta, normalizeViewport, ventanaInicialCinta, type DvrChunkRequest } from '../src/client/dvr-player.js';
import type { CintaMeta, ChunkResp, Marcador } from '../src/shared/cinta.js';
import { escalon } from '../src/shared/interruptores.js';
import type { ServerMessage, WorldView } from '../src/shared/types.js';
import { parseParams } from '../src/world/params.js';

const RAIZ = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const PASSWORD = 'v33-carga-rapida-laboratorio';
const PERFIL = '6f1c1c52-5c6b-4c8e-9d3a-0b8f2f3a7e11';

async function puertoLibre(): Promise<number> {
  const server = createServer();
  await new Promise<void>(listo => server.listen(0, '127.0.0.1', listo));
  const { port } = server.address() as { port: number };
  await new Promise<void>(listo => server.close(() => listo()));
  return port;
}

interface Respuesta { status: number; headers: IncomingHttpHeaders; bruto: Buffer; texto: string; json(): any }
interface Montaje { app: ReturnType<typeof createApp>; port: number; origin: string; dir: string;
  http(ruta: string, opciones?: { metodo?: string; cuerpo?: unknown; cabeceras?: Record<string, string>; sesion?: boolean }): Promise<Respuesta>;
  login(): Promise<string>; cookie: string }

/** Una app real con cinta grabada (`pasos` ticks) y escuchando en TCP. */
async function montar(t: TestContext, { pasos, staticDir, tapeHeadMs }: { pasos: number; staticDir?: string; tapeHeadMs?: number }): Promise<Montaje> {
  const dir = mkdtempSync(join(tmpdir(), 'v33-carga-rapida-'));
  const port = await puertoLibre(), origin = `http://127.0.0.1:${port}`;
  const estaticos = staticDir ?? join(dir, 'client');
  if (!staticDir) {
    mkdirSync(join(estaticos, 'assets'), { recursive: true });
    writeFileSync(join(estaticos, 'index.html'), `<!doctype html><html><head><meta charset="UTF-8"><link rel="modulepreload" href="/assets/chunk-abcdefgh.js"><meta name="description" content="${'v33 '.repeat(100)}"><title>v33</title></head><body><div id="app"></div></body></html>`);
    writeFileSync(join(estaticos, 'assets', 'index-AbCd1234.js'), `console.log("v33");\n${'// relleno\n'.repeat(400)}`);
    writeFileSync(join(estaticos, 'assets', 'index-ZyXw9876.css'), `body{margin:0}\n${'/* relleno */\n'.repeat(400)}`);
    // Sin hash de Vite: nombres descriptivos y un fragmento de 8 minúsculas (inmutable solo si el index lo cita).
    for (const nombre of ['manual-larguisimo.js', 'mi-foto-grande.png', 'chunk-abcdefgh.js', 'otro-abcdefgh.js']) writeFileSync(join(estaticos, 'assets', nombre), `// ${nombre}\n${'// relleno\n'.repeat(400)}`);
    writeFileSync(join(estaticos, 'assets', 'logo.svg'), `<svg xmlns="http://www.w3.org/2000/svg">${' '.repeat(800)}</svg>`);
  }
  const store = new Store(join(dir, 'mundo.sqlite'));
  const app = createApp({ store, params: parseParams({ v23: escalon('fotograma'), persistencia: { cadaTicks: 20 } }), seed: 7, origin, manual: true,
    tape: true, turbo: true, turboSaveIntervalMs: 300_000, password: PASSWORD, staticDir: estaticos, ...(tapeHeadMs ? { tapeHeadMs } : {}) });
  t.after(async () => { try { await app.close(); } finally { store.close(); rmSync(dir, { recursive: true, force: true }); } });
  for (let i = 0; i < pasos; i++) { app.stepOnce(); if (i % 5 === 0) await cede(); }
  const estado = await app.flushTape();
  assert.ok(estado.frames > 0, `la cinta no grabó: ${JSON.stringify(estado)}`);
  await new Promise<void>(listo => app.server.listen(port, '127.0.0.1', listo));
  const m: Montaje = {
    app, port, origin, dir, cookie: '',
    http(ruta, { metodo, cuerpo, cabeceras = {}, sesion = true } = {}) {
      return new Promise<Respuesta>((ok, ko) => {
        const req = request({ hostname: '127.0.0.1', port, path: ruta, method: metodo ?? (cuerpo === undefined ? 'GET' : 'POST'),
          headers: { Origin: origin, ...(sesion && m.cookie ? { Cookie: m.cookie } : {}), ...(cuerpo === undefined ? {} : { 'Content-Type': 'application/json' }), ...cabeceras } }, res => {
          const partes: Buffer[] = [];
          res.on('data', p => partes.push(p));
          res.on('end', () => {
            const bruto = Buffer.concat(partes), cuerpoPlano = res.headers['content-encoding'] === 'gzip' && bruto.length ? gunzipSync(bruto) : bruto, texto = cuerpoPlano.toString('utf8');
            ok({ status: res.statusCode!, headers: res.headers, bruto, texto, json: () => JSON.parse(texto) });
          });
        });
        req.on('error', ko);
        if (cuerpo !== undefined) req.write(JSON.stringify(cuerpo));
        req.end();
      });
    },
    async login() {
      const r = await m.http('/api/login', { cuerpo: { password: PASSWORD }, sesion: false });
      assert.equal(r.status, 200, r.texto);
      return m.cookie = r.headers['set-cookie']![0]!.split(';')[0]!;
    },
  };
  return m;
}

const ETIQUETA = /<script type="application\/json" id="atlas-bootstrap">([\s\S]*?)<\/script>/;
function extraerBootstrap(html: string): any {
  const m = ETIQUETA.exec(html);
  assert.ok(m, 'el HTML no lleva #atlas-bootstrap');
  return JSON.parse(m[1]!);
}

/* ------------------------------------------------------------------ */
/* 1 · HTTP y seguridad                                                */
/* ------------------------------------------------------------------ */

test('V33 HTTP: activos con hash immutable + ETag + 304; index privado con bootstrap escapado; CSP intacta', { timeout: 60_000 }, async t => {
  const m = await montar(t, { pasos: 120 });

  // El patrón reconoce los activos de Vite y deja fuera lo que no lleva hash.
  assert.ok(ASSET_CON_HASH.test('/assets/index-C1sc65Vg.js') && ASSET_CON_HASH.test('/assets/vendor-Abc_1234.css') && ASSET_CON_HASH.test('/assets/index-BONNvzxZ.js'));
  assert.ok(!ASSET_CON_HASH.test('/assets/vendor-Abc_123-x.css'), 'el hash de Vite son exactamente 8 caracteres tras el último guion');
  assert.ok(!ASSET_CON_HASH.test('/assets/manual-larguisimo.js') && !ASSET_CON_HASH.test('/assets/mi-foto-grande.png') && !ASSET_CON_HASH.test('/assets/otro-abcdefgh.js'));
  assert.ok(!ASSET_CON_HASH.test('/assets/logo.svg') && !ASSET_CON_HASH.test('/index.html') && !ASSET_CON_HASH.test('/assets/a-b.js'));

  for (const [ruta, tipo] of [['/assets/index-AbCd1234.js', 'text/javascript'], ['/assets/index-ZyXw9876.css', 'text/css']] as const) {
    const a = await m.http(ruta, { sesion: false });
    assert.equal(a.status, 200);
    assert.equal(a.headers['cache-control'], 'public, max-age=31536000, immutable');
    assert.match(String(a.headers['content-type']), new RegExp(tipo));
    const etag = String(a.headers.etag);
    assert.match(etag, /^(W\/)?"[A-Za-z0-9_-]{10,}"$/, 'ETag basado en el contenido');
    const comprimido = await m.http(ruta, { sesion: false, cabeceras: { 'Accept-Encoding': 'gzip' } });
    assert.equal(comprimido.status, 200); assert.equal(comprimido.headers['content-encoding'], 'gzip'); assert.equal(comprimido.headers.etag, etag);
    assert.equal(comprimido.headers['cache-control'], 'public, max-age=31536000, immutable');
    assert.ok(comprimido.bruto.length < a.bruto.length);
    const igual = await m.http(ruta, { sesion: false, cabeceras: { 'If-None-Match': etag } });
    assert.equal(igual.status, 304); assert.equal(igual.bruto.length, 0);
    assert.equal(igual.headers['cache-control'], 'public, max-age=31536000, immutable'); assert.equal(igual.headers.etag, etag);
    // HEAD: mismas cabeceras (también Content-Length en la rama sin gzip) y sin cuerpo.
    const cabeza = await m.http(ruta, { metodo: 'HEAD', sesion: false });
    assert.equal(cabeza.status, 200); assert.equal(cabeza.bruto.length, 0);
    assert.equal(cabeza.headers['content-length'], String(a.bruto.length)); assert.equal(cabeza.headers['cache-control'], 'public, max-age=31536000, immutable');
    const cabezaGzip = await m.http(ruta, { metodo: 'HEAD', sesion: false, cabeceras: { 'Accept-Encoding': 'gzip' } });
    assert.equal(cabezaGzip.headers['content-length'], String(comprimido.bruto.length)); assert.equal(cabezaGzip.bruto.length, 0);
    const lista = await m.http(ruta, { sesion: false, cabeceras: { 'If-None-Match': `"otro", W/"distinto", ${etag}` } });
    assert.equal(lista.status, 304);
    const distinto = await m.http(ruta, { sesion: false, cabeceras: { 'If-None-Match': '"otro"' } });
    assert.equal(distinto.status, 200); assert.equal(distinto.bruto.length, a.bruto.length);
  }
  // Sin hash en el nombre, o en /api/: nada de caché.
  assert.equal((await m.http('/assets/logo.svg', { sesion: false })).headers['cache-control'], 'no-store');
  // Nombres descriptivos sin hash de Vite: nada de `immutable`, ni aunque el hueco tras el guion mida 8.
  for (const ruta of ['/assets/manual-larguisimo.js', '/assets/mi-foto-grande.png', '/assets/otro-abcdefgh.js']) {
    const r = await m.http(ruta, { sesion: false });
    assert.equal(r.status, 200, ruta); assert.equal(r.headers['cache-control'], 'no-store', ruta); assert.equal(r.headers.etag, undefined, ruta);
  }
  // …pero un activo citado como /assets/... por el index.html compilado sí es inmutable aunque su hash sea de 8 minúsculas.
  const citado = await m.http('/assets/chunk-abcdefgh.js', { sesion: false });
  assert.equal(citado.status, 200); assert.equal(citado.headers['cache-control'], 'public, max-age=31536000, immutable');
  assert.equal((await m.http('/assets/chunk-abcdefgh.js', { sesion: false, cabeceras: { 'If-None-Match': String(citado.headers.etag) } })).status, 304);
  assert.equal((await m.http('/api/session', { sesion: false })).headers['cache-control'], 'no-store');

  // `/` sin sesión: HTML privado, sin datos de la cinta.
  const anonimo = await m.http('/', { sesion: false, cabeceras: { 'Accept-Encoding': 'gzip' } });
  assert.equal(anonimo.status, 200);
  assert.equal(anonimo.headers['cache-control'], 'private, no-store');
  assert.match(String(anonimo.headers.vary), /Cookie/); assert.match(String(anonimo.headers.vary), /Accept-Encoding/);
  const bootAnonimo = extraerBootstrap(anonimo.texto);
  assert.deepEqual(Object.keys(bootAnonimo).sort(), ['session']);
  assert.equal(bootAnonimo.session.authenticated, false);
  assert.equal((await m.http('/index.html', { sesion: false })).headers['cache-control'], 'private, no-store');

  // `/` con sesión y un perfil con un marcador hostil.
  await m.login();
  const hostil = '</script><img src=x onerror=alert(1)>\u2028\u2029&';
  const marcador: Marcador = { perfil: PERFIL, nombre: hostil, epoca: 0, t: 40, nivel: 0, velocidad: 1, en: Date.now() };
  assert.equal((await m.http('/api/cinta/marcador', { metodo: 'PUT', cuerpo: marcador })).status, 200);
  const pedirIndice = () => m.http('/', { cabeceras: { Cookie: `${m.cookie}; atlas_perfil=${PERFIL}`, 'Accept-Encoding': 'gzip' } });
  let conPerfil = await pedirIndice();
  // En frío la lectura de la meta (arranca el hilo lector) puede tardar más que los 80 ms que `GET /` está dispuesto a esperar: se omite y el cliente la pide.
  for (let i = 0; i < 40 && !extraerBootstrap(conPerfil.texto).meta; i++) { await esperar(50); conPerfil = await pedirIndice(); }
  assert.equal(conPerfil.status, 200);
  assert.equal(conPerfil.headers['cache-control'], 'private, no-store');
  assert.equal(conPerfil.headers['content-encoding'], 'gzip', `sin gzip: ${conPerfil.bruto.length} B`);
  assert.match(String(conPerfil.headers.vary), /Cookie/);
  const html = conPerfil.texto;
  assert.equal(html.match(/<\/script>/g)!.length, 1, 'ningún campo cierra la etiqueta del bootstrap');
  assert.ok(!html.includes('<img') && !/[\u2028\u2029]/.test(html), 'el contenido hostil va escapado');
  assert.ok(html.indexOf('atlas-bootstrap') < html.indexOf('</head>'), 'el bootstrap va antes de </head>');
  const boot = extraerBootstrap(html);
  assert.equal(boot.session.authenticated, true); assert.equal(boot.session.tapeEnabled, true); assert.equal(boot.session.turbo, true);
  assert.ok(Number.isFinite(boot.foco?.x) && Number.isFinite(boot.foco?.y), `foco: ${JSON.stringify(boot.foco)}`);
  assert.equal(boot.meta.version, 3); assert.equal(boot.meta.estado, 'ok'); assert.deepEqual(boot.meta.serie, []);
  assert.ok(boot.meta.niveles.length > 0 && boot.meta.t1 > boot.meta.t0, 'la meta ligera describe la cinta');
  assert.ok(Buffer.byteLength(JSON.stringify(boot.meta)) < 4096, 'sin la serie la meta es pequeña');
  assert.equal(boot.marcadores.length, 1); assert.equal(boot.marcadores[0].nombre, hostil);
  // El mismo dato por la ruta de siempre es idéntico.
  const porRuta = (await m.http(`/api/cinta/marcador?perfil=${PERFIL}`)).json();
  assert.deepEqual(boot.marcadores, porRuta);
  const sinPerfil = extraerBootstrap((await m.http('/')).texto);
  assert.equal(sinPerfil.marcadores, undefined, 'sin la cookie atlas_perfil no hay marcadores');
  const perfilMalo = extraerBootstrap((await m.http('/', { cabeceras: { Cookie: `${m.cookie}; atlas_perfil=no-es-un-uuid` } })).texto);
  assert.equal(perfilMalo.marcadores, undefined);
  // Cookie repetida: una `atlas_perfil` inválida previa no tapa a la válida (espacios admitidos alrededor del nombre y del valor).
  for (const cookie of [`${m.cookie}; atlas_perfil=malo; atlas_perfil=${PERFIL}`, `${m.cookie};atlas_perfil=;  atlas_perfil = ${PERFIL} ; otra=1`]) {
    let repetida = extraerBootstrap((await m.http('/', { cabeceras: { Cookie: cookie } })).texto);
    for (let i = 0; i < 40 && !repetida.marcadores; i++) { await esperar(50); repetida = extraerBootstrap((await m.http('/', { cabeceras: { Cookie: cookie } })).texto); }
    assert.equal(repetida.marcadores?.length, 1, `cookie repetida: ${cookie}`);
  }

  // CSP: sin script en línea ni 'unsafe-inline' en script-src.
  const csp = String(conPerfil.headers['content-security-policy']);
  assert.match(csp, /script-src 'self';/); assert.ok(!/script-src[^;]*unsafe-/.test(csp));
  assert.match(csp, /default-src 'self'/); assert.match(csp, /frame-ancestors 'none'/);

  // Escape: ningún carácter peligroso sobrevive.
  const crudo = jsonSeguroParaHtml({ a: '</script><b>&\u2028\u2029' });
  assert.ok(!/[<>&\u2028\u2029]/.test(crudo)); assert.deepEqual(JSON.parse(crudo), { a: '</script><b>&\u2028\u2029' });

  // Cámara de cinta: hasta 320×240 con ≤ 65 536 teselas; la del mundo en vivo sigue en 96×64.
  const { t0, t1 } = boot.meta as CintaMeta;
  const chunk = (q: string) => m.http(`/api/cinta/chunk?t=${t1}&n=1&${q}`);
  assert.equal((await chunk('x=0&y=0&w=320&h=204')).status, 200);
  assert.equal((await chunk('x=-300&y=-200&w=256&h=256')).status, 400, 'alto > 240');
  assert.equal((await chunk('x=0&y=0&w=321&h=10')).status, 400, 'ancho > 320');
  assert.equal((await chunk('x=0&y=0&w=320&h=240')).status, 400, 'área > 65 536');
  assert.equal((await chunk('x=0&y=0&w=0&h=10')).status, 400);
  assert.equal((await chunk('x=0&y=0&w=10')).status, 400, 'las cuatro claves o ninguna');
  assert.equal((await chunk('x=0&y=0&w=1.5&h=10')).status, 400);
  assert.equal((await m.http(`/api/world?x=0&y=0&width=97&height=64`)).status, 400, 'normalizeViewport del mundo vivo no cambia');
  assert.equal((await m.http(`/api/world?x=0&y=0&width=96&height=64`)).status, 200);
  assert.ok(t1 > t0);
});

/* ------------------------------------------------------------------ */
/* 2 · WebSocket `cintaCabeza` y DvrPlayer                              */
/* ------------------------------------------------------------------ */

type Cabeza = Extract<ServerMessage, { type: 'cintaCabeza' }>;
async function abrirSocket(m: Montaje, t: TestContext) {
  const ws = new WebSocket(`ws://127.0.0.1:${m.port}/ws?ack=1&x=0&y=0&width=40&height=28`, { headers: { Origin: m.origin, Cookie: m.cookie }, perMessageDeflate: false });
  const cabezas: Cabeza[] = [], otros: string[] = [];
  let trozos = 0, partes: string[] = [];
  ws.on('message', datos => {
    let texto = datos.toString();
    if (trozos) { partes.push(texto); if (--trozos) return; texto = partes.join(''); partes = []; }
    const mensaje = JSON.parse(texto) as ServerMessage;
    if (mensaje.type === 'trozos') { trozos = mensaje.partes; return; }
    if (mensaje.type === 'state') ws.send(JSON.stringify({ type: 'ack', sequence: mensaje.world.sequence }));
    if (mensaje.type === 'cintaCabeza') cabezas.push(mensaje); else otros.push(mensaje.type);
  });
  t.after(() => ws.terminate());
  await new Promise<void>((ok, ko) => { ws.once('open', () => ok()); ws.once('error', ko); });
  return { ws, cabezas, otros };
}
async function hasta(condicion: () => boolean, ms = 5000): Promise<void> {
  const limite = Date.now() + ms;
  while (!condicion()) { if (Date.now() > limite) assert.fail('tiempo agotado esperando la condición'); await esperar(20); }
}

test('V33 WS: el servidor anuncia `cintaCabeza` solo cuando la cabeza cambia, sin la serie', { timeout: 60_000 }, async t => {
  const m = await montar(t, { pasos: 80, tapeHeadMs: 80 });
  await m.login();
  const { cabezas } = await abrirSocket(m, t);
  await hasta(() => cabezas.length >= 1);
  const primera = cabezas[0]!;
  const meta = (await m.http('/api/cinta/meta')).json() as CintaMeta;
  assert.deepEqual(Object.keys(primera).sort(), ['epoca', 't0', 't1', 'type', 'hz', 'estado'].sort());
  assert.equal(primera.estado, 'ok'); assert.equal(primera.epoca, meta.epoca); assert.equal(primera.t1, meta.t1); assert.equal(primera.t0, meta.t0);
  // Sin avance no hay más mensajes.
  await esperar(500);
  assert.equal(cabezas.length, 1, 'una cabeza que no cambió no se repite');
  // Al avanzar la cinta llega la cabeza nueva.
  for (let i = 0; i < 60; i++) m.app.stepOnce();
  const grabada = await m.app.flushTape();
  await hasta(() => cabezas.at(-1)!.t1 >= grabada.latestTick - 4 && cabezas.length >= 2);
  assert.ok(cabezas.at(-1)!.t1 > primera.t1);
  // El catálogo confirma sus últimas filas un instante después del `flush` (p. ej. t1 115 → 117): cada paso es un cambio
  // real de la cabeza y se anuncia. Se espera a que se asiente y a que lo anunciado sea la meta vigente.
  let ultima = cabezas.length;
  for (let i = 0; i < 20; i++) { await esperar(300); if (cabezas.length === ultima) break; ultima = cabezas.length; }
  const vigente = (await m.http('/api/cinta/meta?sinSerie=1')).json() as CintaMeta;
  assert.deepEqual([cabezas.at(-1)!.t0, cabezas.at(-1)!.t1, cabezas.at(-1)!.epoca], [vigente.t0, vigente.t1, vigente.epoca], 'la última cabeza es la vigente');
  await esperar(400);
  assert.equal(cabezas.length, ultima, 'una cabeza que no cambió no se repite');
  // Un visor que se conecta después recibe la cabeza vigente sin esperar un cambio.
  const otro = await abrirSocket(m, t);
  await hasta(() => otro.cabezas.length >= 1);
  assert.equal(otro.cabezas[0]!.t1, cabezas.at(-1)!.t1);
});

/** Una cinta mínima: lo justo para que `DvrPlayer` pinte y cuente sus peticiones. */
function cintaDePrueba(t1Inicial: number) {
  let t1 = t1Inicial, metas = 0;
  const trozos: DvrChunkRequest[] = [];
  const meta = (serie: boolean): CintaMeta => ({ version: 3, estado: 'ok', epoca: 0, t0: 0, t1, hz: 20, bytes: 1, topeBytes: 1e9,
    niveles: [{ nivel: 0, paso: 4, t0: 0, t1, bytes: 1, fotogramas: Math.floor(t1 / 4) }], bifurcaciones: [], lagunas: [],
    serie: serie ? [{ t: 0 } as never] : [] });
  const chunk = (req: DvrChunkRequest): ChunkResp => {
    const t = Math.min(req.t - req.t % 4, t1 - t1 % 4);
    const fotos = Array.from({ length: Math.max(0, Math.min(req.n, Math.floor((t1 - t) / 4) + 1)) }, (_, i) => t + 4 * i);
    const vista = (tick: number) => ({ tick, tiles: [], people: [], animals: [], structures: [], events: [] }) as unknown as WorldView;
    return { nivel: 0, paso: 4, epoca: 0, t0: 0, t1, hayMas: false, baseFrame: vista(fotos[0] ?? t),
      deltas: fotos.slice(1).map(tick => ({ tick }) as never) };
  };
  return {
    meta, chunk, trozos, get metas() { return metas; }, set t1(v: number) { t1 = v; },
    fetchMeta: async () => { metas++; return meta(true); },
    fetchChunk: async (req: DvrChunkRequest) => { trozos.push(req); return chunk(req); },
  };
}

test('V33 DvrPlayer: la meta del HTML arranca sin pedirla; la cabeza por WS mueve el borde sin sondeos HTTP', async t => {
  const cinta = cintaDePrueba(4000);
  const emitidos: number[] = [];
  const jugador = new DvrPlayer({ metaInicial: cinta.meta(false), fetchMeta: cinta.fetchMeta, fetchChunk: cinta.fetchChunk, metaPollMs: 60,
    viewportInicial: { x: -64, y: -48, width: 160, height: 112 }, onFrame: frame => emitidos.push(frame.tick) });
  t.after(() => jugador.stop());
  assert.equal(DVR_LIMITS.metaPollMs, 15_000, 'por defecto el sondeo de la meta es un respaldo lento');
  assert.equal(await jugador.start(), true);
  // El primer trozo sale con cámara y n=1, y no esperó a la meta por HTTP.
  const primero = cinta.trozos[0]!;
  assert.equal(primero.n, 1);
  assert.deepEqual([primero.x, primero.y, primero.w, primero.h], [-64, -48, 160, 112]);
  assert.ok(emitidos.length >= 1);
  // La serie completa llega después de pintar, una sola vez.
  await hasta(() => cinta.metas === 1, 1000);
  assert.deepEqual(jugador.serie.length, 1);
  // La cabeza por WS adelanta el borde sin una petición de meta, aunque el temporizador (60 ms) dé varias vueltas.
  cinta.t1 = 4480;
  for (let i = 0; i < 12; i++) {
    jugador.actualizarCabeza({ epoca: 0, t0: 0, t1: 4000 + 40 * (i + 1), hz: 20, estado: 'ok' });
    await esperar(20);
  }
  assert.equal(jugador.maxTick, 4480);
  assert.equal(cinta.metas, 1, 'con cabeza reciente por WS no se sondea /api/cinta/meta');
  assert.equal(jugador.snapshot().maxTick, 4480);
  // Una cabeza vieja no retrocede el borde; una época anterior se ignora.
  jugador.actualizarCabeza({ epoca: 0, t0: 0, t1: 100, hz: 20, estado: 'ok' });
  assert.equal(jugador.maxTick, 4480);
  jugador.actualizarCabeza({ epoca: -1, t0: 0, t1: 9, hz: 20, estado: 'ok' });
  assert.equal(jugador.epoca, 0);
  // Sin cabezas, el respaldo vuelve a sondear.
  await hasta(() => cinta.metas >= 2, 1500);
  // Una cabeza de otra época trae la meta entera (bifurcaciones, lagunas, niveles).
  const antes = cinta.metas;
  jugador.actualizarCabeza({ epoca: 1, t0: 0, t1: 4480, hz: 20, estado: 'ok' });
  await hasta(() => cinta.metas > antes, 1000);
  // Y el estado de error de la cinta se propaga.
  jugador.actualizarCabeza({ epoca: 1, t0: 0, t1: 4480, hz: 20, estado: 'error' });
  assert.equal(jugador.snapshot().estado, 'error');
});

test('V33 DvrPlayer: ninguna petición del arranque ni de la reproducción sale sin cámara; la ventana ancha acota el trozo', async t => {
  const cinta = cintaDePrueba(8000);
  const jugador = new DvrPlayer({ fetchMeta: async () => cinta.meta(true), fetchChunk: cinta.fetchChunk, metaPollMs: 0, viewportCoalesceMs: 5, onFrame: () => undefined });
  t.after(() => jugador.stop());
  assert.equal(await jugador.start(), true);
  await jugador.seek(2000);
  await jugador.step(-1);
  await esperar(30);
  assert.ok(cinta.trozos.length >= 3);
  for (const r of cinta.trozos) assert.ok([r.x, r.y, r.w, r.h].every(Number.isInteger), `petición sin cámara: ${JSON.stringify({ ...r, signal: undefined })}`);
  assert.deepEqual([cinta.trozos[0]!.x, cinta.trozos[0]!.w, cinta.trozos[0]!.h], [-48, 96, 64], 'sin foco: ventana de respaldo');
  // Ventana ancha → trozos de 32 a 48 fotogramas (nunca menos de 2 bloques L0 de 16); en una estrecha, los de siempre.
  const ancha = cintaDePrueba(40_000);
  const jugadorAncho = new DvrPlayer({ fetchMeta: async () => ancha.meta(true), fetchChunk: ancha.fetchChunk, metaPollMs: 0, onFrame: () => undefined,
    viewportInicial: ventanaInicialCinta({ ancho: 3840, alto: 2160 }, { x: 10, y: 20 }) });
  t.after(() => jugadorAncho.stop());
  await jugadorAncho.start();
  await esperar(30);
  assert.equal(ancha.trozos[0]!.n, 1);
  const precargas = ancha.trozos.slice(1);
  assert.ok(precargas.length >= 1 && precargas.every(r => r.n >= DVR_LIMITS.minChunkCount && r.n <= DVR_LIMITS.anchaChunkMax), `precargas anchas: ${precargas.map(r => r.n)}`);
  assert.ok(cinta.trozos.some(r => r.n === DVR_LIMITS.chunkCount) && cinta.trozos.every(r => r.n === 1 || r.n === DVR_LIMITS.chunkCount), 'ventana estrecha: el trozo de siempre');
});

test('V33 normalizeViewport: al acotar el tamaño conserva el centro de la ventana pedida', () => {
  // Pedida enorme: el centro original (0, 7000) queda dentro de la ventana devuelta.
  const grande = normalizeViewport({ x: -5000, y: 2000, width: 10000, height: 10000 })!;
  assert.deepEqual(grande, { x: -160, y: 6898, width: 320, height: 204 });
  assert.ok(grande.x <= 0 && 0 < grande.x + grande.width && grande.y <= 7000 && 7000 < grande.y + grande.height);
  // Por área (320×240 → 320×204): se recorta alto por igual arriba y abajo.
  assert.deepEqual(normalizeViewport({ x: 0, y: 0, width: 320, height: 240 }), { x: 0, y: 18, width: 320, height: 204 });
  // Dentro de los límites no se mueve nada.
  assert.deepEqual(normalizeViewport({ x: 3, y: -4, width: 96, height: 64 }), { x: 3, y: -4, width: 96, height: 64 });
});

test('V33 ventanaInicialCinta: alineada a 16, con margen, ≥ 96×64 y acotada a 320×240 / 65 536', () => {
  for (const [ancho, alto, foco] of [[1920, 1080, { x: 7, y: -3 }], [390, 844, { x: -500, y: 1000 }], [3840, 2160, null], [7680, 4320, { x: 0, y: 0 }], [0, 0, undefined]] as const) {
    const v = ventanaInicialCinta({ ancho, alto }, foco);
    assert.ok(v.width >= 16 && v.height >= 16 && v.width <= DVR_LIMITS.camaraMaxAncho && v.height <= DVR_LIMITS.camaraMaxAlto, JSON.stringify(v));
    assert.ok(v.width * v.height <= DVR_LIMITS.camaraMaxArea, `área ${v.width * v.height}`);
    assert.ok(v.x % 16 === 0 && v.y % 16 === 0, JSON.stringify(v));
  }
  // 1080p al zoom inicial (32 px): contiene lo que el paisaje pedirá (96×64 centrado en la persona S), con 16 teselas de margen.
  const foco = { x: 7, y: -3 }, v = ventanaInicialCinta({ ancho: 1920, alto: 1080 }, foco);
  const pedido = { x: foco.x - 48, y: foco.y - 32, width: 96, height: 64 };
  assert.ok(v.x <= pedido.x && v.y <= pedido.y && v.x + v.width >= pedido.x + pedido.width && v.y + v.height >= pedido.y + pedido.height, `${JSON.stringify(v)} no contiene ${JSON.stringify(pedido)}`);
  assert.ok(v.x <= foco.x - Math.ceil(1920 / 32 / 2) - 16 && v.x + v.width >= foco.x + Math.ceil(1920 / 32 / 2) + 16);
});

test('V33 PerfilCinta: los marcadores del HTML sustituyen a la primera lectura por HTTP; un perfil estrenado no la hace', async () => {
  const almacen = new Map<string, string>();
  const red = { lecturas: 0, async leer() { this.lecturas++; return []; }, async escribir() { return true; } };
  const ahora = Date.now();
  const marcador = (perfil: string, t: number): Marcador => ({ perfil, epoca: 0, t, nivel: 0, velocidad: 1, en: ahora });
  const opciones = { red, almacen: { getItem: (k: string) => almacen.get(k) ?? null, setItem: (k: string, v: string) => void almacen.set(k, v) }, uuid: () => PERFIL };
  const nuevo = new PerfilCinta(opciones);
  assert.equal(nuevo.esNuevo, true);
  nuevo.fijarIniciales([]);
  assert.equal(await nuevo.ultimo(), null); assert.equal(red.lecturas, 0);
  const vuelve = new PerfilCinta(opciones);
  assert.equal(vuelve.esNuevo, false);
  vuelve.fijarIniciales([marcador(PERFIL, 77), marcador('00000000-0000-4000-8000-000000000000', 5)]);
  assert.equal((await vuelve.ultimo())?.t, 77); assert.equal(red.lecturas, 0, 'cero viajes a /api/cinta/marcador');
  await vuelve.ultimo(); assert.equal(red.lecturas, 1, 'solo la primera lectura se sustituye');
});

/* ------------------------------------------------------------------ */
/* 3 · V4: Chromium real a 440 ms de RTT y 450 KB/s                     */
/* ------------------------------------------------------------------ */

const SIN_NAVEGADOR = process.env.V33_SIN_NAVEGADOR === '1';
const RTT_MS = 440, ANCHO_BANDA = 450 * 1024;
interface Peticion { url: string; metodo: string; inicio: number; fin?: number; estado?: number; bytes?: number; cache: boolean; abortada?: boolean }
interface Visita { peticiones: Peticion[]; mapaVisibleMs: number; mapaEstableMs: number; html: string; bootstrap: any }

test('V33 V4: arranque en Chromium a 440 ms RTT y 450 KB/s (visita fría y visita repetida con caché y cookie de perfil)', { timeout: 240_000, skip: SIN_NAVEGADOR && 'V33_SIN_NAVEGADOR=1' }, async t => {
  const dist = join(RAIZ, 'dist', 'client');
  if (!existsSync(join(dist, 'index.html'))) execFileSync('npx', ['vite', 'build'], { cwd: RAIZ, stdio: 'inherit' });
  const { chromium } = await import('@playwright/test');
  let navegador: Awaited<ReturnType<typeof chromium.launch>>;
  try { navegador = await chromium.launch(); } catch (error) { t.skip(`Chromium no disponible: ${(error as Error).message}`); return; }
  t.after(() => navegador.close());

  const m = await montar(t, { pasos: 600, staticDir: dist });
  const cookie = (await m.login()).split('=')[1]!;
  // Un servidor en marcha ya tiene caliente la lectura de la meta (el hilo lector arrancó): `GET /` la incluye sin esperar.
  for (let i = 0; i < 60 && !extraerBootstrap((await m.http('/')).texto).meta; i++) await esperar(50);
  const contexto = await navegador.newContext({ viewport: { width: 1280, height: 720 } });
  await contexto.addCookies([{ name: 'carta_session', value: cookie, url: m.origin, httpOnly: true }]);

  const registro = (ps: Peticion[]): string => ps.filter(p => !p.url.startsWith('/assets/')).map(p =>
    `${Math.round(p.inicio)}→${p.fin === undefined ? '…' : Math.round(p.fin)} ${p.metodo} ${p.url.slice(0, 90)}${p.abortada ? ' (abortada)' : ''}${p.cache ? ' (caché)' : ''}`).join('\n  ');
  async function visitar(): Promise<Visita> {
    const pagina = await contexto.newPage();
    const cdp = await contexto.newCDPSession(pagina);
    await cdp.send('Network.enable');
    await cdp.send('Network.emulateNetworkConditions', { offline: false, latency: RTT_MS, downloadThroughput: ANCHO_BANDA, uploadThroughput: -1 });
    const t0 = performance.now(), porId = new Map<string, Peticion>(), todas: Peticion[] = [];
    cdp.on('Network.requestWillBeSent', e => {
      if (!e.request.url.startsWith(m.origin)) return;
      const p: Peticion = { url: e.request.url.slice(m.origin.length), metodo: e.request.method, inicio: performance.now() - t0, cache: false };
      porId.set(e.requestId, p); todas.push(p);
    });
    cdp.on('Network.requestServedFromCache', e => { const p = porId.get(e.requestId); if (p) p.cache = true; });
    cdp.on('Network.responseReceived', e => { const p = porId.get(e.requestId); if (p) { p.estado = e.response.status; if (e.response.fromDiskCache || e.response.fromPrefetchCache) p.cache = true; } });
    cdp.on('Network.loadingFailed', e => { const p = porId.get(e.requestId); if (p) { p.fin = performance.now() - t0; p.bytes = 0; p.abortada = true; } });
    cdp.on('Network.loadingFinished', e => { const p = porId.get(e.requestId); if (p) { p.fin = performance.now() - t0; p.bytes = e.encodedDataLength; } });
    const respuestaHtml = pagina.waitForResponse(r => new URL(r.url()).pathname === '/' && r.request().resourceType() === 'document');
    await pagina.goto(`${m.origin}/`, { waitUntil: 'commit' });
    const html = await (await respuestaHtml).text();
    await pagina.waitForFunction(() => document.getElementById('map-loading')?.hidden === true, undefined, { timeout: 90_000, polling: 50 });
    const mapaVisibleMs = performance.now() - t0;
    // Mapa estable: el primer trozo de precarga (n > 1: el que antes pedía n=90) ya llegó. La precarga posterior solo llena el colchón de reproducción.
    const esPrecarga = (p: Peticion) => p.url.startsWith('/api/cinta/chunk') && Number(new URL(p.url, m.origin).searchParams.get('n')) > 1;
    for (;;) {
      await esperar(50);
      const precarga = todas.find(esPrecarga);
      if (precarga?.fin !== undefined) break;
      if (performance.now() - t0 > 60_000) assert.fail(`el mapa no se estabilizó: ${registro(todas)}`);
    }
    const mapaEstableMs = Math.max(mapaVisibleMs, todas.find(esPrecarga)!.fin!);
    const bootstrap = ETIQUETA.test(html) ? extraerBootstrap(html) : null;
    t.diagnostic(`peticiones de la visita:\n  ${registro(todas)}`);
    await pagina.goto('about:blank');
    await pagina.close();
    return { peticiones: todas, mapaVisibleMs, mapaEstableMs, html, bootstrap };
  }
  const resumen = (v: Visita) => {
    const cinta = v.peticiones.filter(p => p.url.startsWith('/api/cinta/chunk'));
    const activos = v.peticiones.filter(p => p.url.startsWith('/assets/'));
    return { primerChunkMs: Math.round(cinta[0]?.inicio ?? -1), chunks: cinta.length, activosKB: Math.round(activos.reduce((s, p) => s + (p.bytes ?? 0), 0) / 1024),
      totalKB: Math.round(v.peticiones.reduce((s, p) => s + (p.bytes ?? 0), 0) / 1024), mapaVisibleMs: Math.round(v.mapaVisibleMs), mapaEstableMs: Math.round(v.mapaEstableMs) };
  };
  // V33 integrado: el reproductor del navegador pide todos sus tramos en columnas.
  const sinCol = (v: Visita) => v.peticiones.filter(p => p.url.startsWith('/api/cinta/chunk') && new URL(p.url, m.origin).searchParams.get('fmt') !== 'col');
  const sinCamara = (v: Visita) => v.peticiones.filter(p => p.url.startsWith('/api/cinta/chunk') && !['x', 'y', 'w', 'h'].every(k => new URL(p.url, m.origin).searchParams.has(k)));
  const sondeos = (v: Visita, ruta: string, metodo = 'GET') => v.peticiones.filter(p => p.url.startsWith(ruta) && p.metodo === metodo);

  // Visita 1 (fría): perfil estrenado, sin caché.
  const fria = await visitar();
  const r1 = resumen(fria);
  t.diagnostic(`visita 1 (fría): ${JSON.stringify(r1)}`);
  assert.equal(fria.bootstrap?.session.authenticated, true, 'el HTML trae la sesión');
  assert.equal(sinCamara(fria).length, 0, '0 chunks sin cámara');
  assert.equal(sinCol(fria).length, 0, 'todos los chunks con fmt=col');
  assert.equal(sondeos(fria, '/api/session').length, 0, '0 peticiones a /api/session');
  assert.equal(sondeos(fria, '/api/cinta/marcador').length, 0, 'un perfil estrenado no lee marcadores');
  const chunksFrios = fria.peticiones.filter(p => p.url.startsWith('/api/cinta/chunk'));
  assert.ok(chunksFrios.length >= 1 && new URL(chunksFrios[0]!.url, m.origin).searchParams.get('n') === '1', 'el primer chunk es n=1 con cámara');
  const metasAntes = fria.peticiones.filter(p => p.url.startsWith('/api/cinta/meta') && p.inicio < chunksFrios[0]!.inicio);
  assert.equal(metasAntes.length, 0, 'la meta no se pide antes del primer chunk');
  assert.ok(fria.mapaVisibleMs > 0 && fria.mapaEstableMs >= fria.mapaVisibleMs);
  const activosFrios = fria.peticiones.filter(p => /^\/assets\/.+\.(js|css)$/.test(p.url));
  assert.ok(activosFrios.length >= 2 && activosFrios.every(p => (p.bytes ?? 0) > 1000), 'la visita fría descarga el JS y el CSS');

  // El visitante dejó un marcador: ahora viaja dentro del HTML.
  const cookies = await contexto.cookies(m.origin);
  const perfil = cookies.find(c => c.name === 'atlas_perfil')?.value;
  assert.match(perfil ?? '', /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i, 'game.ts persiste el perfil de cinta en la cookie atlas_perfil');
  const meta = (await m.http('/api/cinta/meta')).json() as CintaMeta;
  const tMarcador = meta.t1 - 200;
  assert.equal((await m.http('/api/cinta/marcador', { metodo: 'PUT', cuerpo: { perfil, epoca: meta.epoca, t: tMarcador, nivel: 0, velocidad: 1, en: Date.now() } })).status, 200);

  // Visita 2 (repetida): caché del navegador + cookie de perfil.
  const repetida = await visitar();
  const r2 = resumen(repetida);
  t.diagnostic(`visita 2 (repetida): ${JSON.stringify(r2)}`);
  t.diagnostic(`RTT ${RTT_MS} ms · ${ANCHO_BANDA / 1024} KB/s · fría: visible ${r1.mapaVisibleMs} ms, estable ${r1.mapaEstableMs} ms · repetida: visible ${r2.mapaVisibleMs} ms, estable ${r2.mapaEstableMs} ms`);
  assert.equal(sinCamara(repetida).length, 0, '0 chunks sin cámara');
  assert.equal(sinCol(repetida).length, 0, 'todos los chunks con fmt=col');
  assert.equal(sondeos(repetida, '/api/session').length, 0, '0 peticiones a /api/session');
  assert.equal(sondeos(repetida, '/api/cinta/marcador').length, 0, '0 lecturas de marcadores: ya venían en el HTML');
  assert.equal(repetida.bootstrap?.marcadores?.[0]?.t, tMarcador, 'el marcador del perfil viaja en #atlas-bootstrap');
  const activos2 = repetida.peticiones.filter(p => /^\/assets\/.+\.(js|css)$/.test(p.url));
  assert.ok(activos2.length >= 2, 'la página sigue cargando su JS y su CSS');
  for (const p of activos2) assert.ok(p.cache || (p.bytes ?? 0) === 0, `${p.url} se bajó otra vez (${p.bytes} B)`);
  assert.equal(activos2.reduce((s, p) => s + (p.bytes ?? 0), 0), 0, '0 KB de /assets/*.js y .css');
  const primero2 = repetida.peticiones.find(p => p.url.startsWith('/api/cinta/chunk'))!;
  assert.equal(new URL(primero2.url, m.origin).searchParams.get('t'), String(tMarcador), 'retoma en el marcador, sin consultarlo');
  assert.ok(r2.mapaVisibleMs < r1.mapaVisibleMs, `la visita repetida (${r2.mapaVisibleMs} ms) debe ser más rápida que la fría (${r1.mapaVisibleMs} ms)`);
});

/* ------------------------------------------------------------------ */
/* 4 · Reanudar un marcador donde S estaba lejos de donde está ahora    */
/* ------------------------------------------------------------------ */

test('V33 V5: reanudar un marcador donde S estaba en otra posición baja UNA sola cámara (sin segunda descarga ni segunda precarga), con y sin cámara guardada', { timeout: 420_000, skip: SIN_NAVEGADOR && 'V33_SIN_NAVEGADOR=1' }, async t => {
  const dist = join(RAIZ, 'dist', 'client');
  if (!existsSync(join(dist, 'index.html'))) execFileSync('npx', ['vite', 'build'], { cwd: RAIZ, stdio: 'inherit' });
  const { chromium } = await import('@playwright/test');
  let navegador: Awaited<ReturnType<typeof chromium.launch>>;
  try { navegador = await chromium.launch(); } catch (error) { t.skip(`Chromium no disponible: ${(error as Error).message}`); return; }
  t.after(() => navegador.close());

  // 2 400 ticks: S sale de (17, 13) y hacia el tick 2 300 está en (56, 16); el foco del HTML (la vista en caché del servidor,
  // que en un mundo manual no avanza) sigue en su sitio de arranque: S del marcador y foco quedan a ≈ 40 teselas.
  const m = await montar(t, { pasos: 2400, staticDir: dist });
  const cookie = (await m.login()).split('=')[1]!;
  let foco: { x: number; y: number } | undefined;
  for (let i = 0; i < 60 && !(foco = extraerBootstrap((await m.http('/')).texto).foco); i++) await esperar(50);
  assert.ok(foco, 'el HTML trae el foco del presente');
  const meta = (await m.http('/api/cinta/meta')).json() as CintaMeta;
  const tMarcador = 2300;
  assert.ok(meta.t0 <= tMarcador && tMarcador < meta.t1, `el tick ${tMarcador} está dentro de la cinta (${meta.t0}…${meta.t1})`);
  const historico = (await m.http(`/api/cinta/chunk?t=${tMarcador}&n=1&nivel=0&x=${foco.x - 160}&y=${foco.y - 96}&w=320&h=192`)).json() as ChunkResp;
  const s = historico.baseFrame?.people.find(p => p.role === 'S');
  assert.ok(s, 'S está en la ventana ancha del tick del marcador');
  const distancia = Math.hypot(s.x - foco.x, s.y - foco.y);
  t.diagnostic(`S en el marcador (t=${tMarcador}): (${s.x}, ${s.y}); foco del presente: (${foco.x}, ${foco.y}); distancia ${distancia.toFixed(1)} teselas`);
  assert.ok(distancia >= 30, `S cambió de sitio entre el marcador y el presente (${distancia.toFixed(1)} teselas)`);
  assert.equal((await m.http('/api/cinta/marcador', { metodo: 'PUT', cuerpo: { perfil: PERFIL, epoca: meta.epoca, t: tMarcador, nivel: 0, velocidad: 1, en: Date.now() } })).status, 200);

  const contexto = await navegador.newContext({ viewport: { width: 2200, height: 900 } }); // ≈ 69×28 teselas a 32 px
  await contexto.addCookies([{ name: 'carta_session', value: cookie, url: m.origin, httpOnly: true }, { name: 'atlas_perfil', value: PERFIL, url: m.origin }]);
  await contexto.addInitScript(perfil => { if (!localStorage.getItem('carta.cinta.perfil')) localStorage.setItem('carta.cinta.perfil', perfil); }, PERFIL);

  async function visitar(): Promise<{ camaras: string[]; precargas: number; primero: string; guardada: string | null }> {
    const pagina = await contexto.newPage();
    const chunks: string[] = [];
    pagina.on('request', r => { if (new URL(r.url()).pathname === '/api/cinta/chunk') chunks.push(r.url()); });
    await pagina.goto(`${m.origin}/`, { waitUntil: 'commit' });
    await pagina.waitForFunction(() => document.getElementById('map-loading')?.hidden === true, undefined, { timeout: 90_000, polling: 50 });
    const q = (u: string) => new URL(u).searchParams;
    // La precarga (n > 1) llega y, tras ella, se deja tiempo de sobra para una segunda cámara (fusión de 200 ms + viaje).
    for (let i = 0; i < 400 && !chunks.some(u => Number(q(u).get('n')) > 1); i++) await esperar(50);
    await esperar(2500);
    const guardada = await pagina.evaluate(() => Object.entries(localStorage).find(([k]) => k.startsWith('carta.cinta.camara.'))?.[1] ?? null);
    await pagina.goto('about:blank'); // `pagehide`: el paisaje recuerda su cámara
    await pagina.close();
    const camaras = [...new Set(chunks.map(u => ['x', 'y', 'w', 'h'].map(k => q(u).get(k)).join(',')))];
    return { camaras, precargas: chunks.filter(u => Number(q(u).get('n')) > 1 && q(u).get('t') !== null).length, primero: chunks[0] ?? '', guardada };
  }

  // Visita 1: navegador sin cámara guardada. El paisaje arranca en el foco del presente, no en la S histórica.
  const limpia = await visitar();
  t.diagnostic(`visita sin cámara guardada: cámaras ${JSON.stringify(limpia.camaras)}, precargas ${limpia.precargas}`);
  assert.equal(new URL(limpia.primero).searchParams.get('t'), String(tMarcador), 'retoma en el marcador');
  assert.equal(limpia.camaras.length, 1, `una sola cámara descargada, sin cámara guardada: ${limpia.camaras}`);
  const camara = JSON.parse(limpia.guardada ?? 'null') as { x: number; y: number; zoom: number } | null;
  assert.ok(camara && Number.isFinite(camara.x) && Number.isFinite(camara.y) && camara.zoom > 0, `el paisaje guardó su cámara: ${limpia.guardada}`);
  assert.ok(Math.hypot(camara.x - (foco.x + 0.5), camara.y - (foco.y + 0.5)) < 1, 'sin cámara guardada arranca en el foco del presente');
  // Visita 2: ahora el perfil recuerda la cámara de la anterior.
  const recordada = await visitar();
  t.diagnostic(`visita con cámara guardada: cámaras ${JSON.stringify(recordada.camaras)}, precargas ${recordada.precargas}`);
  assert.equal(recordada.camaras.length, 1, `una sola cámara descargada, con cámara guardada: ${recordada.camaras}`);
  // La visita 1 dejó su propio marcador al salir (el tick en que estaba, un poco antes del original): se retoma ahí.
  const tRetomado = Number(new URL(recordada.primero).searchParams.get('t'));
  assert.ok(tRetomado <= tMarcador && tRetomado >= tMarcador - 64, `retoma en el marcador que dejó la visita anterior (${tRetomado})`);
});

/* ------------------------------------------------------------------ */
/* 5 · Cámara guardada de otro mundo y reanudación sin foco             */
/* ------------------------------------------------------------------ */

test('V33 V6: una cámara guardada de otra instancia del mundo se ignora (1 sola cámara, centrada en el mundo nuevo) y sin foco ni cámara guardada también baja 1 sola cámara', { timeout: 420_000, skip: SIN_NAVEGADOR && 'V33_SIN_NAVEGADOR=1' }, async t => {
  const dist = join(RAIZ, 'dist', 'client');
  if (!existsSync(join(dist, 'index.html'))) execFileSync('npx', ['vite', 'build'], { cwd: RAIZ, stdio: 'inherit' });
  const { chromium } = await import('@playwright/test');
  let navegador: Awaited<ReturnType<typeof chromium.launch>>;
  try { navegador = await chromium.launch(); } catch (error) { t.skip(`Chromium no disponible: ${(error as Error).message}`); return; }
  t.after(() => navegador.close());

  const m = await montar(t, { pasos: 600, staticDir: dist });
  const cookie = (await m.login()).split('=')[1]!;
  let boot: any;
  for (let i = 0; i < 60 && !(boot = extraerBootstrap((await m.http('/')).texto)).foco; i++) await esperar(50);
  const foco = boot.foco as { x: number; y: number };
  assert.ok(foco, 'el HTML trae el foco del presente');
  assert.equal(typeof boot.instanceId, 'string', '#atlas-bootstrap trae la instancia del mundo servido');
  assert.ok(boot.instanceId.length > 0);
  const meta = (await m.http('/api/cinta/meta')).json() as CintaMeta;
  const tMarcador = meta.t1 - 200;
  assert.equal((await m.http('/api/cinta/marcador', { metodo: 'PUT', cuerpo: { perfil: PERFIL, epoca: meta.epoca, t: tMarcador, nivel: 0, velocidad: 1, en: Date.now() } })).status, 200);
  const q = (u: string) => new URL(u).searchParams;

  /** Una visita con el HTML retocado (`mutar` quita campos del bootstrap) y, si se pide, una cámara guardada de otro mundo. */
  async function visitar({ camaraVieja, mutar }: { camaraVieja?: { x: number; y: number; zoom: number; instanceId?: string }; mutar?: (b: any) => void }):
    Promise<{ camaras: { x: number; y: number; w: number; h: number }[]; guardada: { x: number; y: number; zoom: number; instanceId?: string } | null }> {
    const contexto = await navegador.newContext({ viewport: { width: 2200, height: 900 } });
    try {
      await contexto.addCookies([{ name: 'carta_session', value: cookie, url: m.origin, httpOnly: true }, { name: 'atlas_perfil', value: PERFIL, url: m.origin }]);
      await contexto.addInitScript(({ perfil, vieja }) => {
        try {
          if (!localStorage.getItem('carta.cinta.perfil')) localStorage.setItem('carta.cinta.perfil', perfil);
          if (vieja && !sessionStorage.getItem('camara-sembrada')) { localStorage.setItem(`carta.cinta.camara.${perfil}`, JSON.stringify(vieja)); sessionStorage.setItem('camara-sembrada', '1'); }
        } catch { /* about:blank: sin almacenamiento */ }
      }, { perfil: PERFIL, vieja: camaraVieja ?? null });
      const pagina = await contexto.newPage();
      if (mutar) {
        await pagina.route(`${m.origin}/`, async route => {
          const r = await route.fetch();
          const cuerpo = (await r.text()).replace(ETIQUETA, (_, json: string) => {
            const b = JSON.parse(json); mutar(b);
            return `<script type="application/json" id="atlas-bootstrap">${JSON.stringify(b).replace(/</g, '\\u003c')}</script>`;
          });
          const { 'content-encoding': _e, 'content-length': _l, ...cabeceras } = r.headers();
          await route.fulfill({ status: r.status(), headers: cabeceras, body: cuerpo });
        });
      }
      const chunks: string[] = [];
      pagina.on('request', r => { if (new URL(r.url()).pathname === '/api/cinta/chunk') chunks.push(r.url()); });
      await pagina.goto(`${m.origin}/`, { waitUntil: 'commit' });
      await pagina.waitForFunction(() => document.getElementById('map-loading')?.hidden === true, undefined, { timeout: 90_000, polling: 50 });
      for (let i = 0; i < 400 && !chunks.some(u => Number(q(u).get('n')) > 1); i++) await esperar(50);
      await esperar(2500); // tiempo de sobra para una segunda cámara (fusión de 200 ms + viaje) y para que se guarde la cámara
      await pagina.evaluate(() => window.dispatchEvent(new Event('pagehide')));
      const crudo = await pagina.evaluate(() => Object.entries(localStorage).find(([k]) => k.startsWith('carta.cinta.camara.'))?.[1] ?? null);
      const camaras = [...new Set(chunks.map(u => ['x', 'y', 'w', 'h'].map(k => q(u).get(k)).join(',')))]
        .map(c => { const [x, y, w, h] = c.split(',').map(Number) as [number, number, number, number]; return { x, y, w, h }; });
      return { camaras, guardada: crudo ? JSON.parse(crudo) : null };
    } finally { await contexto.close(); }
  }
  const centro = (c: { x: number; y: number; w: number; h: number }) => ({ x: c.x + c.w / 2, y: c.y + c.h / 2 });

  // a) Cámara guardada en (1600, 800) de otro mundo: se ignora antes de pedir nada; arranca en el foco del mundo nuevo.
  const otroMundo = await visitar({ camaraVieja: { x: 1600, y: 800, zoom: 32, instanceId: 'mundo-viejo' } });
  t.diagnostic(`cámara de otro mundo: cámaras ${JSON.stringify(otroMundo.camaras)}, guardada ${JSON.stringify(otroMundo.guardada)}`);
  assert.equal(otroMundo.camaras.length, 1, `una sola cámara descargada: ${JSON.stringify(otroMundo.camaras)}`);
  const c1 = centro(otroMundo.camaras[0]!);
  assert.ok(Math.abs(c1.x - (foco.x + 0.5)) <= otroMundo.camaras[0]!.w && Math.abs(c1.y - (foco.y + 0.5)) <= otroMundo.camaras[0]!.h,
    `la cámara pedida está en el foco del mundo nuevo (${foco.x}, ${foco.y}) y no en (1600, 800): centro (${c1.x}, ${c1.y})`);
  assert.ok(otroMundo.guardada && otroMundo.guardada.instanceId === boot.instanceId, `se guarda con la instancia nueva: ${JSON.stringify(otroMundo.guardada)}`);
  assert.ok(Math.hypot(otroMundo.guardada.x - 1600, otroMundo.guardada.y - 800) > 500, 'no se conservó (1600, 800)');
  assert.ok(Math.hypot(otroMundo.guardada.x - (foco.x + 0.5), otroMundo.guardada.y - (foco.y + 0.5)) < 1, 'la cámara guardada es la del foco del mundo nuevo');

  // b) Sin `instanceId` en el HTML (servidor antiguo): el primer fotograma lo delata; no se guardan las coordenadas viejas con la instancia nueva.
  const sinInstancia = await visitar({ camaraVieja: { x: 1600, y: 800, zoom: 32, instanceId: 'mundo-viejo' }, mutar: b => { delete b.instanceId; } });
  t.diagnostic(`sin instanceId en el HTML: cámaras ${JSON.stringify(sinInstancia.camaras)}, guardada ${JSON.stringify(sinInstancia.guardada)}`);
  assert.ok(sinInstancia.guardada, 'se guardó una cámara');
  assert.ok(Math.hypot(sinInstancia.guardada.x - 1600, sinInstancia.guardada.y - 800) > 500, `las coordenadas viejas no se guardaron con la instancia nueva: ${JSON.stringify(sinInstancia.guardada)}`);
  assert.ok(Math.hypot(sinInstancia.guardada.x - (foco.x + 0.5), sinInstancia.guardada.y - (foco.y + 0.5)) < 1, 'recentrada en el foco del mundo nuevo');
  assert.equal(sinInstancia.guardada.instanceId, boot.instanceId);

  // c) Marcador sin foco en el HTML y sin cámara guardada: una sola cámara (la de arranque), no (-48, -32) seguida de otra.
  const sinFoco = await visitar({ mutar: b => { delete b.foco; } });
  t.diagnostic(`sin foco ni cámara guardada: cámaras ${JSON.stringify(sinFoco.camaras)}`);
  assert.equal(sinFoco.camaras.length, 1, `una sola cámara descargada sin foco ni cámara guardada: ${JSON.stringify(sinFoco.camaras)}`);
});
