/**
 * V33 · Frente A (F1 + F4): cinta autosuficiente sin `world.sqlite`, bytes proporcionales al cambio visible, formato
 * columnar y cancelación cooperativa de los hilos lectores.
 */
import assert from 'node:assert/strict';
import { isDeepStrictEqual } from 'node:util';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test, { type TestContext } from 'node:test';
import { gzipSync } from 'node:zlib';
import { createApp } from '../src/server/app.js';
import { INDICE_CINTA, teselasDormida } from '../src/server/cinta/catalogo.js';
import { EscritorCinta } from '../src/server/cinta/escritor.js';
import { abrirArchivoDormidas } from '../src/server/cinta/fuente.js';
import { LectorCinta, type Fondo } from '../src/server/cinta/lector.js';
import { LectoresCinta } from '../src/server/cinta/lector-worker.js';
import { cuantizarTeselaCinta, reducirTesela } from '../src/server/cinta/reducir.js';
import type { CorteConBajas } from '../src/server/cinta/vista.js';
import { GrabadorCinta, projectMirrorTile, projectMirrorWorld } from '../src/server/sim-worker.js';
import { Store } from '../src/server/store.js';
import { CINTA, type ChunkReq, type ChunkResp, type Nivel } from '../src/shared/cinta.js';
import { escalon } from '../src/shared/interruptores.js';
import { applyClientTapeDelta, decodificarTeselasBase, type TilesColumnar } from '../src/shared/tape-delta.js';
import { decodeTilesCol, encodeTilesCol } from '../src/shared/tape-tiles-col.js';
import type { Tile, WorldView } from '../src/shared/types.js';
import { initializeEcosystem } from '../src/world/ecosystem.js';
import { createWorld } from '../src/world/index.js';
import { parseParams } from '../src/world/params.js';
import { generateChunk } from '../src/world/terrain.js';

const clon = <T>(v: T): T => JSON.parse(JSON.stringify(v));
/** Como graba el hilo de la cinta del servidor (`GrabadorCinta`). */
const PRODUCCION = { fotogramasBloqueL0: 16, cuantizarTeselas: true } as const;
const plantilla = clon(projectMirrorWorld(createWorld(42, parseParams('motor.hilos=1,persistencia.cadaTicks=200')))) as WorldView;
const clave = (t: Pick<Tile, 'x' | 'y'>): string => `${t.x},${t.y}`;
const porCoordenada = (a: Tile, b: Tile) => a.y - b.y || a.x - b.x;

function directorio(t: TestContext): string {
  const raiz = join(tmpdir(), 'atlas-v33-cinta');
  mkdirSync(raiz, { recursive: true });
  const dir = mkdtempSync(join(raiz, 'dormidas-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

/** Las 256 teselas de una página como las proyecta la cinta (generadas, ecosistema inicial, cuantizadas). */
function pagina(cx: number, cy: number, cambio: Partial<Tile> = {}): Tile[] {
  return clon(generateChunk(42, cx, cy).tiles.map(t => ({ ...cuantizarTeselaCinta(projectMirrorTile(initializeEcosystem(42, t))), ...cambio })));
}
const clavesPagina = (cx: number, cy: number): string[] => pagina(cx, cy).map(clave);

/** El fondo «generado» de las pruebas: imposible de confundir con una tesela grabada. */
const CENTINELA: Fondo = (x, y) => ({ x, y, terrain: 'water', moisture: 9, vegetation: 9, food: 9 });
const esCentinela = (t: Tile | undefined): boolean => t?.moisture === 9;

class Historia {
  seq = 0;
  readonly mundo = new Map<string, Tile>();
  constructor(readonly escritor: EscritorCinta, public epoca: number) {}

  corte(t: number, opciones: { todas?: boolean; cambiadas?: Tile[]; retiradas?: string[] } = {}): void {
    for (const k of opciones.retiradas ?? []) this.mundo.delete(k);
    for (const tesela of opciones.cambiadas ?? []) this.mundo.set(clave(tesela), tesela);
    const vista = { ...clon(plantilla), tick: t, sequence: t, day: Math.floor(t / 2400) + 1 } as WorldView;
    vista.people = vista.people.slice(0, 4);
    const tiles = opciones.todas ? [...this.mundo.values()] : [];
    const corte: CorteConBajas = { seq: ++this.seq, epoca: this.epoca, t, vista: { ...vista, tiles },
      tilesCambiadas: opciones.todas ? 'todas' : opciones.cambiadas ?? [], tilesRetiradas: opciones.retiradas ?? [],
      hitos: [], catalogo: [], hz: 50,
      serie: { poblacion: 4, nacimientos: 0, muertes: 0, fauna: vista.animals?.length ?? 0, estructuras: 0, sustancias: 0, hz: 50 } };
    this.escritor.registrar(corte);
  }
}

/** Las teselas de la cámara en `t` (un fotograma, `n: 1`), por coordenada. */
function camara(lector: LectorCinta, req: Partial<ChunkReq> & { t: number }, fondo: Fondo = CENTINELA): Map<string, Tile> {
  const r = JSON.parse(lector.chunk({ n: 1, nivel: 0, x: 0, y: 0, w: 48, h: 16, ...req }, fondo)) as ChunkResp;
  const base = decodificarTeselasBase(r.baseFrame! as WorldView & { tilesCol?: TilesColumnar });
  return new Map(base.tiles.map(t => [clave(t), t]));
}

function igualPagina(servidas: Map<string, Tile>, esperadas: readonly Tile[], mensaje: string): void {
  const reales = esperadas.map(t => servidas.get(clave(t)));
  assert.ok(!reales.some(esCentinela), `${mensaje}: ninguna tesela cae al terreno generado`);
  assert.deepEqual(reales, [...esperadas], mensaje);
}

test('V1: una página dormida se lee exacta en n0 y n1 aunque después despierte, cambie y vuelva a dormirse; con bifurcación y siembra', t => {
  const dir = directorio(t), cinta = join(dir, 'cinta');
  const escritor = new EscritorCinta({ directorio: cinta, ...PRODUCCION });
  const A40 = pagina(0, 0, { food: 0.33 }).map((x, i) => i % 3 ? x : { ...x, food: 0.41, moisture: 0.27 });
  const A2 = pagina(0, 0, { food: 0.55 }), A3 = pagina(0, 0, { food: 0.66, vegetation: 0.12 });
  const B = pagina(1, 0), C = pagina(2, 0, { food: 0.21 });
  const retirarA = clavesPagina(0, 0);
  try {
    escritor.abrir({ instanciaId: 'v1', epoca: 0, tMundo: 0, motivo: 'reinicio' });
    const h = new Historia(escritor, 0);
    for (const tesela of [...pagina(0, 0, { food: 0.33 }), ...B]) h.mundo.set(clave(tesela), tesela);
    h.corte(0, { todas: true });
    for (let tick = 4; tick <= 400; tick += 4) {
      const cambiadas = [{ ...B[tick % 256]!, food: (tick % 50) / 50 }];
      if (tick === 20) cambiadas.push(...A40);
      if (tick === 100) cambiadas.push(...A2);  // despierta con otro estado
      if (tick === 120) cambiadas.push(...A3);  // y cambia
      h.corte(tick, { cambiadas, retiradas: tick === 44 || tick === 160 ? retirarA : [] });
    }
  } finally { escritor.close(); }

  const lector = new LectorCinta(cinta);
  t.after(() => lector.close());
  // n0: durante el sueño, lo último que L0 grabó; C nunca estuvo activa: es territorio virgen.
  for (const tick of [44, 48, 60, 96]) {
    const vista = camara(lector, { t: tick });
    igualPagina(vista, A40, `A dormida en ${tick}`);
    assert.ok(C.every(x => esCentinela(vista.get(clave(x)))), `C virgen en ${tick}`);
  }
  igualPagina(camara(lector, { t: 140 }), A3, 'A despierta en 140');
  for (const tick of [160, 200, 400]) igualPagina(camara(lector, { t: tick }), A3, `A dormida de nuevo en ${tick}`);
  // n1: el mismo sueño, con la banda de L1.
  for (const tick of [64, 96]) igualPagina(camara(lector, { t: tick, nivel: 1 }), A40.map(x => reducirTesela(1, x)!), `A n1 en ${tick}`);
  igualPagina(camara(lector, { t: 192, nivel: 1 }), A3.map(x => reducirTesela(1, x)!), 'A n1 en 192');
  // Un tramo que cruza el retiro: las deltas cambian A por su página dormida, sin pasar por el fondo.
  // `n` cuenta desde la clave del bloque (contrato del lector): con bloques de 16, la clave de 36 es 0.
  const tramo = JSON.parse(lector.chunk({ t: 36, n: 30, nivel: 0, x: 0, y: 0, w: 48, h: 16 }, CENTINELA)) as ChunkResp;
  let vista = tramo.baseFrame!;
  for (const d of tramo.deltas) {
    vista = applyClientTapeDelta(vista, d).frame;
    if (vista.tick >= 44 && vista.tick < 100) igualPagina(new Map(vista.tiles.map(x => [clave(x), x])), A40, `tramo en ${vista.tick}`);
  }
  assert.ok(vista.tick >= 60, 'el tramo cruzó el retiro');

  const db = new DatabaseSync(join(cinta, INDICE_CINTA), { readOnly: true });
  try {
    const filas = db.prepare('SELECT epoca,clave,t,cuerpo FROM paginas_dormidas ORDER BY clave,t').all();
    assert.deepEqual(filas.map(f => [f.epoca, f.clave, f.t]), [[0, '0,0', 44], [0, '0,0', 160]], 'volver a dormirse añade versión, no la pisa');
    assert.deepEqual(teselasDormida(filas[0]!.cuerpo as Uint8Array), A40);
  } finally { db.close(); }

  // Restauración a 60: la época 1 ve el sueño de 44 (su linaje) y no el de 160 (huérfano). Se siembra C, que el mundo
  // tenía dormida sin que la cinta la viera, y una versión vieja de A que se ignora porque la cinta ya la tiene.
  const reabierto = new EscritorCinta({ directorio: cinta, ...PRODUCCION });
  try {
    assert.equal(reabierto.abrir({ instanciaId: 'v1', epoca: 0, tMundo: 60, motivo: 'restauracion' }), 1);
    assert.equal(reabierto.sembrarDormidas([[{ clave: '2,0', t: 50, teselas: C }],
      [{ clave: '0,0', t: 30, teselas: pagina(0, 0, { food: 0.99 }) }]]), 1, 'solo C es nueva');
    const h = new Historia(reabierto, 0);
    for (const tesela of B) h.mundo.set(clave(tesela), tesela);
    h.corte(60, { todas: true });
    for (let tick = 64; tick <= 200; tick += 4) h.corte(tick, { cambiadas: [{ ...B[tick % 256]!, food: 0.5 }] });
  } finally { reabierto.close(); }
  lector.close();
  const otro = new LectorCinta(cinta);
  t.after(() => otro.close());
  for (const tick of [80, 170]) {
    const vista = camara(otro, { t: tick });
    igualPagina(vista, A40, `época 1, A en ${tick}`);
    igualPagina(vista, C, `época 1, C sembrada en ${tick}`);
  }
  igualPagina(camara(otro, { t: 96, nivel: 1 }), C.map(x => reducirTesela(1, x)!), 'C sembrada en n1');
  igualPagina(camara(otro, { t: 170, epoca: 0 }), A3, 'lo huérfano de la época 0 ve su propio sueño');
  assert.ok(C.every(x => esCentinela(camara(otro, { t: 40 }).get(clave(x)))), 'antes de su versión, C sigue virgen');
  igualPagina(camara(otro, { t: 52 }), C, 'C desde su versión, en la historia visible de la época 0');

  // Una cinta anterior a V33, abierta en solo lectura, no tiene la tabla: se lee sin fallar, como antes.
  const vieja = new DatabaseSync(join(cinta, INDICE_CINTA));
  try { vieja.exec('DROP TABLE paginas_dormidas'); } finally { vieja.close(); }
  const antiguo = new LectorCinta(cinta);
  t.after(() => antiguo.close());
  assert.ok(A40.every(x => esCentinela(camara(antiguo, { t: 80 }).get(clave(x)))));
});

test('V1 motor: un mundo real con world.sqlite podado a una versión se lee entero desde la cinta; la siembra lo cubre', { timeout: 600_000 }, async t => {
  const dir = directorio(t), ruta = join(dir, 'world.sqlite');
  const hilos = process.env.CARTA_MOTOR_HILOS;
  process.env.CARTA_MOTOR_HILOS = '2';
  t.after(() => { if (hilos === undefined) delete process.env.CARTA_MOTOR_HILOS; else process.env.CARTA_MOTOR_HILOS = hilos; });
  const store = new Store(ruta);
  const app = createApp({ seed: 7, params: parseParams({ v23: escalon('duenos'), persistencia: { cadaTicks: 200, ventanaEventosTicks: 400 } }),
    origin: 'http://127.0.0.1', manual: true, password: 'cinta-laboratorio', confirmarGuardadoVivo: true, store, tape: true });
  let ticks = 0;
  try {
    const dormidas = () => {
      const db = new DatabaseSync(join(dir, 'cinta', INDICE_CINTA), { readOnly: true });
      try { return Number(db.prepare('SELECT count(*) AS n FROM paginas_dormidas').get()!.n); } finally { db.close(); }
    };
    const hayArchivo = store.db.prepare('SELECT 1 FROM chunks LIMIT 1');
    const tope = 2400;
    for (; ticks < tope;) {
      app.stepOnce();
      ticks++;
      if (ticks % 50 === 0) await app.flushTape();
      if (ticks >= 420 && hayArchivo.get() && dormidas() >= 2) break;
    }
    await app.flushTape();
    assert.ok(hayArchivo.get(), `world.sqlite sigue sin chunks archivados tras ${ticks} ticks (tope: ${tope})`);
  } finally { await app.close(); store.close(); }

  const db = new DatabaseSync(ruta, { readOnly: true });
  const archivadas = db.prepare('SELECT key,max(tick) AS tick,count(*) AS n FROM chunks GROUP BY key').all();
  db.close();
  assert.ok(archivadas.every(f => f.n === 1), 'la ventana de poda deja una versión por chunk en world.sqlite');
  const cinta = join(dir, 'cinta');
  const indice = new DatabaseSync(join(cinta, INDICE_CINTA), { readOnly: true });
  const filas = indice.prepare('SELECT clave,t,cuerpo FROM paginas_dormidas ORDER BY t').all();
  const n0 = indice.prepare('SELECT sum(bytes) AS bytes, sum(fotogramas) AS f, count(*) AS b FROM bloques WHERE nivel=0').get()!;
  indice.close();
  assert.ok(filas.length >= 1, `el motor retiró páginas en ${ticks} ticks`);
  t.diagnostic(`motor: ${ticks} ticks, ${filas.length} páginas dormidas, ${archivadas.length} chunks archivados, n0 ${Math.round(Number(n0.bytes) / Number(n0.f))} B/fotograma en ${n0.b} bloques`);

  // Cada página dormida se lee en su tick tal como L0 la vio por última vez, sin `world.sqlite` y sin generar nada.
  const lector = new LectorCinta(cinta);
  t.after(() => lector.close());
  for (const f of filas) {
    const [cx, cy] = String(f.clave).split(',').map(Number) as [number, number];
    const req = { x: cx * 16, y: cy * 16, w: 16, h: 16 };
    const final = teselasDormida(f.cuerpo as Uint8Array).sort(porCoordenada);
    assert.equal(final.length, 256, `página ${f.clave} completa`);
    const servida = camara(lector, { t: Number(f.t), ...req });
    igualPagina(servida, final, `página ${f.clave} en ${f.t}`);
    const despierta = camara(lector, { t: Number(f.t) - 1, ...req });
    igualPagina(despierta, final, `página ${f.clave}: la misma que L0 grabó antes de dormirse`);
  }

  // Siembra: una cinta nueva sobre este mundo registra lo archivado y lo sirve sin abrir world.sqlite al leer.
  const nueva = join(dir, 'cinta-nueva'), tMundo = Math.max(...archivadas.map(f => Number(f.tick)));
  const escritor = new EscritorCinta({ directorio: nueva, ...PRODUCCION });
  const archivo = abrirArchivoDormidas(ruta)!;
  try {
    escritor.abrir({ instanciaId: 'siembra', epoca: 0, tMundo, motivo: 'reinicio' });
    const { desde } = escritor.aperturaActual()!;
    assert.equal(escritor.sembrarDormidas(archivo.grupos(tMundo, desde)), archivadas.length);
    const h = new Historia(escritor, 0);
    h.corte(tMundo, { todas: true });
  } finally { archivo.cerrar(); escritor.close(); }
  const comprobar = new Store(ruta, { readOnly: true });
  const sembrada = new LectorCinta(nueva);
  t.after(() => { sembrada.close(); comprobar.close(); });
  for (const f of archivadas.slice(0, 6)) {
    const [cx, cy] = String(f.key).split(',').map(Number) as [number, number];
    const esperada = clon(comprobar.loadChunk(String(f.key), tMundo)!.tiles.map(x => cuantizarTeselaCinta(projectMirrorTile(x))));
    igualPagina(camara(sembrada, { t: tMundo, x: cx * 16, y: cy * 16, w: 16, h: 16 }), esperada, `chunk ${f.key} sembrado`);
  }

  // Y por el camino del servidor: el hilo de la cinta siembra solo al abrir la época, con el mundo de `GrabadorCinta`.
  const viaHilo = join(dir, 'cinta-hilo');
  const grabador = new GrabadorCinta(viaHilo, undefined, false, () => undefined, () => undefined, ruta);
  grabador.iniciar();
  grabador.abrir({ instanciaId: 'hilo', epoca: 0, tMundo, motivo: 'reinicio' }, []);
  let filasHilo = 0;
  try {
    for (const limite = performance.now() + 60_000; filasHilo < archivadas.length && performance.now() < limite;) {
      await new Promise(resolve => setTimeout(resolve, 100));
      try {
        const db = new DatabaseSync(join(viaHilo, INDICE_CINTA), { readOnly: true });
        try { filasHilo = Number(db.prepare('SELECT count(*) AS n FROM paginas_dormidas').get()!.n); } finally { db.close(); }
      } catch { /* el hilo todavía no creó el catálogo */ }
    }
  } finally { await grabador.cerrar(); }
  assert.equal(filasHilo, archivadas.length, 'el hilo de la cinta sembró todo lo archivado');
});

/** Teselas con todo lo opcional: materia, temperatura, calzada, rasgos, coordenadas negativas y flotantes sin escala. */
function teselasVariadas(): Tile[] {
  const out: Tile[] = [];
  for (const [cx, cy] of [[-2, -1], [0, 0], [3, -4]] as const) {
    for (const [i, t] of pagina(cx, cy).entries()) {
      const x: Tile = { ...t };
      if (i % 2) { x.mat = [[3, 0.25], [7 + i % 3, 0.75]]; x.T = 288 + (i % 9) / 2; }
      if (i % 5 === 0) x.paved = 0.75;
      if (i % 7 === 0) x.cultivation = 0.1 + 0.2; // 0.30000000000000004: columna sin escala exacta
      if (i % 11 === 0) delete x.feature;
      if (i % 13 === 0) x.rocaLatente = 12;
      out.push(x);
    }
  }
  return out;
}

test('formato columnar: ida y vuelta exacta y medida de un encuadre 256×160 frente al JSON clásico', t => {
  const variadas = teselasVariadas();
  assert.deepEqual(decodeTilesCol(encodeTilesCol(variadas)), variadas);
  assert.deepEqual(decodeTilesCol(JSON.parse(JSON.stringify(encodeTilesCol(variadas)))), variadas, 'también tras viajar como JSON');
  assert.deepEqual(decodeTilesCol(encodeTilesCol([])), []);
  // `applyClientTapeDelta` lo decodifica solo.
  const previa = { ...clon(plantilla), tiles: variadas.slice(0, 10) } as WorldView;
  const parche = variadas.slice(5, 20).map(x => ({ ...x, food: 0.12 }));
  const { frame, changedTiles } = applyClientTapeDelta(previa, { tick: 4, sequence: 4, day: 1, phase: previa.phase, weather: previa.weather,
    tilesPatchCol: encodeTilesCol(parche) });
  assert.deepEqual(changedTiles, parche);
  assert.deepEqual(frame.tiles, [...variadas.slice(0, 5), ...parche]);

  // Un encuadre de 16×10 páginas (40.960 teselas) con materia: el de la cámara más ancha habitual.
  const encuadre: Tile[] = [];
  for (let cy = 0; cy < 10; cy++) for (let cx = 0; cx < 16; cx++) {
    for (const [i, x] of pagina(cx, cy).entries()) encuadre.push({ ...x, mat: [[1, 0.62], [4 + i % 3, 0.38]], T: 288 + (i % 7) / 2 });
  }
  encuadre.sort(porCoordenada);
  assert.equal(encuadre.length, 40_960);
  const json = JSON.stringify(encuadre), col = JSON.stringify(encodeTilesCol(encuadre));
  const gzJson = gzipSync(json, { level: 3 }).length, gzCol = gzipSync(col, { level: 3 }).length;
  t.diagnostic(`encuadre 256×160: JSON ${json.length} B (gzip ${gzJson}) · col ${col.length} B (gzip ${gzCol}) · ${(json.length / col.length).toFixed(1)}× crudo, ${(gzJson / gzCol).toFixed(2)}× gzip`);
  assert.ok(col.length * 2 < json.length, 'en columnas pesa menos de la mitad en crudo');
  assert.ok(gzCol < gzJson, 'y menos también comprimido');
  assert.deepEqual(decodeTilesCol(JSON.parse(col)), encuadre);
});

test('n0: la cuantización y los bloques de 16 bajan los bytes por fotograma cuando el motor solo deriva flotantes', t => {
  const dir = directorio(t);
  const paginas: Tile[] = [];
  for (let cy = 0; cy < 4; cy++) for (let cx = 0; cx < 5; cx++) paginas.push(...pagina(cx, cy));
  /** Como el motor: cada fotograma, la decimoséptima cifra de todo lo vivo y un 2 % de cambios que sí se ven. */
  function deriva(tick: number): Tile[] {
    return paginas.map((x, i) => ({ ...x, food: x.food + tick * 1e-9, moisture: x.moisture + tick * 3e-10,
      ...(i % 50 === tick % 50 ? { vegetation: ((tick + i) % 90) / 100 } : {}) }));
  }
  const medir = (nombre: string, cuantizar: boolean, bloque: number): number => {
    const cinta = join(dir, nombre), escritor = new EscritorCinta({ directorio: cinta, fotogramasBloqueL0: bloque, cuantizarTeselas: cuantizar });
    try {
      escritor.abrir({ instanciaId: nombre, epoca: 0, tMundo: 0, motivo: 'reinicio' });
      const h = new Historia(escritor, 0);
      for (let tick = 0; tick <= 160; tick += 4) {
        const teselas = deriva(tick);
        if (!tick) { for (const x of teselas) h.mundo.set(clave(x), x); h.corte(0, { todas: true }); }
        else h.corte(tick, { cambiadas: teselas });
      }
    } finally { escritor.close(); }
    const db = new DatabaseSync(join(cinta, INDICE_CINTA), { readOnly: true });
    try {
      const f = db.prepare('SELECT sum(bytes) AS b, sum(fotogramas) AS f FROM bloques WHERE nivel=0').get()!;
      return Number(f.b) / Number(f.f);
    } finally { db.close(); }
  };
  const v32 = medir('v32', false, 2), cuantizada = medir('cuantizada', true, 2), v33 = medir('v33', true, 16);
  t.diagnostic(`n0 por fotograma (5 120 teselas vivas): V32 ${Math.round(v32)} B · cuantizada ${Math.round(cuantizada)} B · V33 (cuantizada, bloques de 16) ${Math.round(v33)} B · ${(v32 / v33).toFixed(1)}×`);
  assert.ok(cuantizada < v32 * 0.8, 'sin la deriva, las deltas cuestan lo que cambió');
  assert.ok(v33 < cuantizada / 2, 'y la clave se amortiza en el bloque');
});

test('formato col: el tramo decodificado es el mismo que el JSON clásico, con y sin cámara; meta sin serie', t => {
  const dir = directorio(t), cinta = join(dir, 'cinta');
  const escritor = new EscritorCinta({ directorio: cinta, ...PRODUCCION });
  try {
    escritor.abrir({ instanciaId: 'col', epoca: 0, tMundo: 0, motivo: 'reinicio' });
    const h = new Historia(escritor, 0);
    for (const x of [...pagina(0, 0), ...pagina(1, 0), ...pagina(0, 1)]) h.mundo.set(clave(x), x);
    h.corte(0, { todas: true });
    for (let tick = 4; tick <= 200; tick += 4) {
      const cambiadas = [...h.mundo.values()].filter((_, i) => i % 37 === tick % 37).map(x => ({ ...x, food: (tick % 40) / 40, T: 280 + tick / 4 }));
      h.corte(tick, { cambiadas, retiradas: tick === 100 ? clavesPagina(1, 0) : [] });
    }
  } finally { escritor.close(); }
  const lector = new LectorCinta(cinta);
  t.after(() => lector.close());
  const reproducir = (r: ChunkResp): WorldView[] => {
    if (!r.baseFrame) return [];
    const out = [decodificarTeselasBase(r.baseFrame as WorldView & { tilesCol?: TilesColumnar })];
    for (const d of r.deltas) out.push(applyClientTapeDelta(out.at(-1)!, d).frame);
    return out.map(v => ({ ...v, tiles: [...v.tiles].sort(porCoordenada) }));
  };
  for (const req of [{ t: 20, n: 60 }, { t: 90, n: 30, x: 0, y: 0, w: 32, h: 32 }, { t: 150, n: 1, x: 0, y: 0, w: 32, h: 32 },
    { t: 64, n: 1 }, { t: 40, n: 20, nivel: 1 as Nivel, x: 0, y: 0, w: 32, h: 32 }]) {
    const json = JSON.parse(lector.chunk(req, CENTINELA)) as ChunkResp;
    const col = JSON.parse(lector.chunk({ ...req, formato: 'col' }, CENTINELA)) as ChunkResp;
    assert.ok(!('tiles' in col.baseFrame!) && 'tilesCol' in col.baseFrame!, `la base col no lleva tiles (${JSON.stringify(req)})`);
    assert.ok(col.deltas.every(d => !d.tilesPatch), 'ni las deltas tilesPatch');
    // V33: con `fmt=col` y n > 1 el tramo arranca en el primer fotograma ≥ t (el JSON clásico, en el fotograma clave del
    // bloque): cada fotograma ≥ t del JSON existe en el tramo col, idéntico. Se compara fotograma a fotograma y con un
    // mensaje corto: un `deepEqual` sobre arrays de `WorldView` enormes, al fallar, genera un diff de gigas de memoria.
    if (req.n > 1) assert.ok(col.t0 >= req.t, `col no envía fotogramas anteriores a t (${JSON.stringify(req)}): t0=${col.t0}`);
    const deCol = new Map(reproducir(col).map(v => [v.tick, v] as const));
    const deJson = reproducir(json).filter(v => req.n === 1 || v.tick >= req.t); // n = 1: el último fotograma ≤ t, igual en ambos
    assert.ok(deJson.length >= 1 && deCol.size >= 1, `hay fotogramas ≥ t (${JSON.stringify(req)})`);
    assert.equal(Math.min(...deCol.keys()), deJson[0]!.tick, `col arranca en el mismo fotograma que el JSON a partir de ${req.t}`);
    for (const v of deJson) {
      const otro = deCol.get(v.tick);
      assert.ok(otro !== undefined && isDeepStrictEqual(otro, v), `tick ${v.tick} difiere (${JSON.stringify(req)})`);
    }
  }
  const completa = lector.meta(), ligera = lector.meta({ sinSerie: true });
  assert.ok(completa.serie.length > 0);
  assert.deepEqual(ligera, { ...completa, serie: [] });
  assert.ok(CINTA.maxFotogramas >= 60);
});

test('cancelación cooperativa: abortar una lectura en curso para el hilo antes de terminar el tramo y lo libera', { timeout: 300_000 }, async t => {
  const dir = directorio(t), cinta = join(dir, 'cinta');
  const escritor = new EscritorCinta({ directorio: cinta });
  try {
    escritor.abrir({ instanciaId: 'cancelar', epoca: 0, tMundo: 0, motivo: 'reinicio' });
    const h = new Historia(escritor, 0);
    for (const x of pagina(0, 0)) h.mundo.set(clave(x), x);
    h.corte(0, { todas: true });
    for (let tick = 4; tick <= 480; tick += 4) h.corte(tick, { cambiadas: [{ ...h.mundo.get(`${tick % 16},0`)!, food: (tick % 30) / 30 }] });
  } finally { escritor.close(); }
  // Un hilo: lo siguiente solo se sirve si el tramo cancelado dejó de ocuparlo. La cámara ancha sobre terreno virgen
  // regenera su fondo en cada cruce de bloque; es una lectura de segundos.
  const lectores = new LectoresCinta({ directorio: cinta, topeBytes: CINTA.topeBytes, observerOnly: false, turbo: false, hilos: 1 });
  t.after(() => lectores.close());
  const contexto = { gzip: false, estado: 'ok' as const, fondo: { seed: 42, cuencas: 1 } };
  const pesada = { tipo: 'chunk' as const, req: { t: 0, n: 48, nivel: 0 as Nivel, x: -64, y: -64, w: 256, h: 160 } };
  const ligera = { tipo: 'chunk' as const, req: { t: 200, n: 1, nivel: 0 as Nivel, x: 0, y: 0, w: 16, h: 16 } };
  await lectores.leer(ligera, contexto); // arranca el hilo y el generador
  let inicio = performance.now();
  await lectores.leer(pesada, contexto);
  const entera = performance.now() - inicio;

  const control = new AbortController();
  inicio = performance.now();
  const cancelada = lectores.leer(pesada, contexto, control.signal);
  setTimeout(() => control.abort(), Math.min(100, entera / 10));
  await assert.rejects(cancelada, (e: Error) => e.name === 'AbortError');
  const abortadaEn = performance.now();
  const r = await lectores.leer(ligera, contexto);
  const libre = performance.now() - abortadaEn;
  assert.equal((JSON.parse(r.cuerpo.toString()) as ChunkResp).t0, 200);
  t.diagnostic(`tramo pesado entero ${entera.toFixed(0)} ms; tras cancelarlo, la siguiente lectura sale en ${libre.toFixed(0)} ms`);
  assert.ok(entera > 300, 'la lectura pesada lo es');
  assert.ok(libre < entera / 3, 'el hilo no terminó el tramo cancelado antes de atender la siguiente');
});
