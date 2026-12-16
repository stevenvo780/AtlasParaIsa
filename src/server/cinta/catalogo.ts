/**
 * Catálogo SQLite (`cinta.idx.sqlite`, versión 4) y segmentos CNT2 por nivel: épocas, bloques,
 * páginas dormidas, cuarentena y publicación solo de bytes ya sincronizados a disco.
 */
import {
  closeSync, fdatasyncSync, fsyncSync, fstatSync, mkdirSync, openSync, readdirSync, readSync, statSync,
  ftruncateSync, unlinkSync, writeSync,
} from 'node:fs';
import { dirname, join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { zstdCompressSync, zstdDecompressSync } from 'node:zlib';
import type { Apertura, Bifurcacion, EntradaCatalogo, Hito, Laguna, Nivel, SeriePunto } from '../../shared/cinta.js';
import type { Tile } from '../../shared/types.js';
import { verificarBloqueLeido, type LeerBytes } from './formato.js';

/** Niveles de la cinta CNT2 (L0…L4). */
export const NIVELES = [0, 1, 2, 3, 4] as const;
/** Nombre del índice SQLite en el directorio de la cinta. */
export const INDICE_CINTA = 'cinta.idx.sqlite';
/** `PRAGMA user_version` del catálogo. `paginas_dormidas` y `cuarentena` se añaden sin subirla. */
export const VERSION_CATALOGO = 4;
/** Tope de bytes de un archivo `seg-NNNNNN.cnt` antes de abrir el siguiente. */
export const MAX_SEGMENTO = 64 * 1024 ** 2;
/** Ventana de `writeSync` al anexar un bloque CNT2. */
const VENTANA_ESCRITURA = 1024 ** 2;

/** Ganchos de prueba: corte a mitad de append, tras `fdatasync` del bloque, o tras podar el catálogo. */
export type PuntoEscritura = 'mitad de bloque' | 'bloque sincronizado' | 'catálogo podado';
/** Fila de `epocas`: instancia, `tMundo` de apertura y alcance visual. */
export interface EpocaCinta {
  id: number; instanciaId: string; tMundo: number; t1: number; visibleHasta: number | null;
}
/** Fila de `segmentos` con `visibleHasta` de su época (huérfano si `t0` queda más allá). */
export interface SegmentoCinta {
  id: number; epoca: number; nivel: Nivel; t0: number; t1: number; bytes: number; visibleHasta: number | null;
}
/** Fila de `bloques`: offset y CRC del cuerpo CNT2 en su segmento. */
export interface BloqueCinta {
  segmento: number; epoca: number; nivel: Nivel; t0: number; t1: number;
  offset: number; bytes: number; crc: number; fotogramas: number;
}
/**
 * Una página (chunk 16×16) que deja de estar activa en `t`: sus teselas finales tal como las grabó L0. El
 * lector la pinta desde `t` hasta que la página vuelve a la cinta, sin abrir `world.sqlite`.
 */
export interface PaginaDormida { clave: string; t: number; teselas: readonly Tile[] }
/** Una página dormida ya comprimida, lista para su fila. */
export interface FilaDormida { clave: string; t: number; cuerpo: Uint8Array }
/** `cota`: el último tick que la época aporta a la historia de la época desde la que se mira (inclusive). */
export interface EslabonLinaje { id: number; tMundo: number; cota: number }

/** Comprime las teselas finales de una página dormida (cuerpo BLOB de `paginas_dormidas`). */
export const cuerpoDormida = (teselas: readonly Tile[]): Buffer => zstdCompressSync(Buffer.from(JSON.stringify(teselas)));
/** Descomprime el BLOB de una fila de `paginas_dormidas`. */
export const teselasDormida = (cuerpo: Uint8Array): Tile[] => JSON.parse(zstdDecompressSync(cuerpo).toString()) as Tile[];

/** Filas de páginas dormidas por transacción al sembrar. */
const LOTE_SIEMBRA = 512;
/** Clave de página `cx,cy` (enteros de hasta 8 dígitos). */
const CLAVE_CHUNK = /^-?\d{1,8},-?\d{1,8}$/;
/** Por qué un grupo de la siembra no vale (una clave de chunk `cx,cy`, la misma en todas sus versiones, ticks enteros en
 * `[0, tMundo]` y teselas en lista de objetos), o `''` si vale. */
function motivoGrupoDormidoInvalido(grupo: readonly PaginaDormida[], tMundo: number): string {
  const clave = grupo[0]?.clave;
  if (typeof clave !== 'string' || !CLAVE_CHUNK.test(clave)) return `clave inválida ${String(clave)}`;
  for (const p of grupo) {
    if (p === null || typeof p !== 'object') return `página inválida en el grupo ${clave}`;
    if (p.clave !== clave) return `claves mezcladas en el grupo ${clave}`;
    if (!Number.isSafeInteger(p.t) || p.t < 0 || p.t > tMundo) return `${clave}@${p.t} fuera de [0, ${tMundo}]`;
    if (!Array.isArray(p.teselas)) return `${clave}@${p.t} sin teselas`;
    if (!p.teselas.every(t => t !== null && typeof t === 'object')) return `${clave}@${p.t} con una tesela inválida`;
  }
  return '';
}

/**
 * La historia que ve la época `id`: ella entera y, de cada época anterior, lo que vale hasta que la siguiente del
 * linaje la sustituye (su `tMundo`). Va de la más nueva a la más antigua. Lo usan el escritor (siembra) y el lector.
 */
export function linaje(epocas: readonly { id: number; tMundo: number }[], id: number): EslabonLinaje[] {
  const ordenadas = [...epocas].sort((a, b) => b.id - a.id);
  const propia = ordenadas.find(e => e.id === id);
  if (!propia) return [];
  const r: EslabonLinaje[] = [{ id, tMundo: propia.tMundo, cota: Infinity }];
  let cota = propia.tMundo;
  for (const e of ordenadas) {
    if (e.id >= id) continue;
    r.push({ id: e.id, tMundo: e.tMundo, cota });
    cota = Math.min(cota, e.tMundo);
  }
  return r;
}

/** Una fila de `paginas_dormidas` es visible en el tick `t` mirando desde el linaje. */
export function filaVisible(cadena: readonly EslabonLinaje[], epoca: number, filaT: number, t: number): boolean {
  const eslabon = cadena.find(e => e.id === epoca);
  return !!eslabon && filaT <= Math.min(t, eslabon.cota);
}

/** Bloque en `cuarentena`: el índice lo conserva y el lector lo salta. */
export type BloqueAislado = Pick<BloqueCinta, 'segmento' | 'offset' | 'epoca' | 'nivel' | 't0' | 't1'> & { motivo: string };

/** Ruta de un segmento CNT2: `{directorio}/n{nivel}/seg-NNNNNN.cnt`. */
export function rutaSegmento(directorio: string, nivel: Nivel, id: number): string {
  return join(directorio, `n${nivel}`, `seg-${String(id).padStart(6, '0')}.cnt`);
}
/** Nombre `seg-*.cnt` en el directorio de un nivel. */
const esSegmento = (nombre: string): boolean => /^seg-\d+\.cnt$/.test(nombre);

/** `fsync` del directorio: hace durable un `rename`/`unlink` o un `seg-*.cnt` recién creado. */
export function sincronizarDirectorio(path: string): void {
  const fd = openSync(path, 'r');
  try { fsyncSync(fd); } finally { closeSync(fd); }
}

/** Anexa `[desde, hasta)` del bloque en `offset` del segmento, por ventanas. */
function escribir(fd: number, leer: LeerBytes, offset: number, desde: number, hasta: number): void {
  for (let pos = desde; pos < hasta; pos += VENTANA_ESCRITURA) {
    const buffer = leer(pos, Math.min(VENTANA_ESCRITURA, hasta - pos));
    for (let cursor = 0; cursor < buffer.length;) {
      const n = writeSync(fd, buffer, cursor, buffer.length - cursor, offset + pos + cursor);
      if (!n) throw new Error('La escritura del bloque no avanzó.');
      cursor += n;
    }
  }
}

/**
 * Relee el CRC del último segmento de cada nivel. Con `aislar`, relee también los sellados y
 * manda el bloque dañado a cuarentena en vez de abortar.
 */
function verificarSegmento(path: string, segmento: SegmentoCinta, bloques: BloqueCinta[], ultimo: boolean,
  aislados: ReadonlySet<number>, aislar?: (fila: BloqueCinta, motivo: string) => void): void {
  let fd: number | undefined;
  try { fd = openSync(path, ultimo ? 'r+' : 'r'); }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT' || (!aislar && bloques.some(b => !aislados.has(b.offset)))) throw error;
  }
  try {
    const size = fd === undefined ? 0 : fstatSync(fd).size;
    let intocable = aislados.size > 0;
    let offset = 0, t1 = -1;
    for (const fila of bloques) {
      if (fila.nivel !== segmento.nivel || fila.epoca !== segmento.epoca || fila.offset !== offset
        || fila.bytes <= 0 || fila.bytes > segmento.bytes - offset || fila.t0 <= t1) {
        throw new Error(`Índice de bloque incoherente: ${segmento.id}/${fila.offset}.`);
      }
      if (!aislados.has(fila.offset)) {
        try {
          if (size - offset < fila.bytes) throw new Error(`Segmento confirmado truncado: ${segmento.id}/${offset}.`);
          if (ultimo || aislar) {
            const b = verificarBloqueLeido((desde, bytes) => {
              const data = Buffer.allocUnsafe(bytes);
              for (let cursor = 0; cursor < bytes;) {
                const n = readSync(fd!, data, cursor, bytes - cursor, offset + desde + cursor);
                if (!n) throw new Error(`Bloque confirmado incompleto: ${segmento.id}/${offset}.`);
                cursor += n;
              }
              return data;
            }, fila.bytes);
            if (b.nivel !== fila.nivel || b.t0 !== fila.t0 || b.t1 !== fila.t1 || b.crc !== fila.crc || b.fotogramas !== fila.fotogramas) {
              throw new Error(`El catálogo no coincide con el bloque confirmado: ${segmento.id}/${offset}.`);
            }
          }
        } catch (error) {
          if (!aislar || !(error instanceof Error) || (error as NodeJS.ErrnoException).code) throw error;
          aislar(fila, error.message);
          intocable = true;
        }
      }
      offset += fila.bytes;
      t1 = fila.t1;
    }
    if (offset !== segmento.bytes || t1 !== segmento.t1 || bloques[0]?.t0 !== segmento.t0) {
      throw new Error(`Extensión confirmada incoherente: ${segmento.id}.`);
    }
    if (ultimo && !intocable && size > offset) { ftruncateSync(fd!, offset); fdatasyncSync(fd!); }
  } finally { if (fd !== undefined) closeSync(fd); }
}

/**
 * Índice durable (`WAL` + `synchronous=FULL`) y archivos `n{nivel}/seg-NNNNNN.cnt`.
 * Al abrir relee el CRC del último segmento de cada nivel; con `verificar` también los sellados.
 */
export class CatalogoCinta {
  readonly db: DatabaseSync;

  /** Abre o crea el índice; `verificar` relee también los segmentos sellados. */
  constructor(readonly directorio: string, private readonly punto?: (p: PuntoEscritura) => void, verificar = false) {
    mkdirSync(directorio, { recursive: true });
    for (const nivel of NIVELES) mkdirSync(join(directorio, `n${nivel}`), { recursive: true });
    this.db = new DatabaseSync(join(directorio, INDICE_CINTA));
    try {
      const version = this.db.prepare('PRAGMA user_version').get()!.user_version;
      if (version !== 0 && version !== VERSION_CATALOGO) throw new Error(`Versión de catálogo de cinta incompatible: ${version}.`);
      this.db.exec('PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL; PRAGMA foreign_keys=ON; PRAGMA busy_timeout=5000');
      if (version === 0 && NIVELES.some(n => readdirSync(join(directorio, `n${n}`)).some(esSegmento))) {
        throw new Error('Falta el catálogo de una cinta con segmentos existentes.');
      }
      if (version === 0) this.db.exec(`
        BEGIN IMMEDIATE;
        CREATE TABLE IF NOT EXISTS epocas (
          id INTEGER PRIMARY KEY, instanciaId TEXT NOT NULL, tMundo INTEGER NOT NULL,
          motivo TEXT NOT NULL, t1 INTEGER NOT NULL, visibleHasta INTEGER
        ) STRICT;
        CREATE TABLE IF NOT EXISTS segmentos (
          id INTEGER PRIMARY KEY AUTOINCREMENT, epoca INTEGER NOT NULL REFERENCES epocas(id),
          nivel INTEGER NOT NULL CHECK (nivel BETWEEN 0 AND 4), t0 INTEGER NOT NULL,
          t1 INTEGER NOT NULL, bytes INTEGER NOT NULL CHECK (bytes > 0)
        ) STRICT;
        CREATE TABLE IF NOT EXISTS bloques (
          segmento INTEGER NOT NULL REFERENCES segmentos(id) ON DELETE CASCADE,
          epoca INTEGER NOT NULL REFERENCES epocas(id), nivel INTEGER NOT NULL, t0 INTEGER NOT NULL, t1 INTEGER NOT NULL,
          offset INTEGER NOT NULL CHECK (offset >= 0), bytes INTEGER NOT NULL CHECK (bytes > 0),
          crc INTEGER NOT NULL, fotogramas INTEGER NOT NULL CHECK (fotogramas > 0),
          PRIMARY KEY (epoca,nivel,t0), UNIQUE (segmento,offset)
        ) STRICT;
        CREATE TABLE IF NOT EXISTS bifurcaciones (
          epoca INTEGER PRIMARY KEY REFERENCES epocas(id), desde INTEGER NOT NULL, hasta INTEGER NOT NULL, motivo TEXT NOT NULL
        ) STRICT;
        CREATE TABLE IF NOT EXISTS lagunas (
          epoca INTEGER NOT NULL REFERENCES epocas(id), t0 INTEGER NOT NULL, t1 INTEGER NOT NULL,
          PRIMARY KEY (epoca,t0)
        ) STRICT;
        CREATE TABLE IF NOT EXISTS lagunas_poda (
          epoca INTEGER NOT NULL REFERENCES epocas(id), nivel INTEGER NOT NULL CHECK (nivel BETWEEN 0 AND 4),
          t0 INTEGER NOT NULL, t1 INTEGER NOT NULL CHECK (t1 > t0),
          PRIMARY KEY (epoca,nivel,t0)
        ) STRICT;
        CREATE TABLE IF NOT EXISTS serie (
          epoca INTEGER NOT NULL REFERENCES epocas(id), t INTEGER NOT NULL, poblacion INTEGER NOT NULL,
          nacimientos INTEGER NOT NULL, muertes INTEGER NOT NULL, fauna INTEGER NOT NULL, estructuras INTEGER NOT NULL,
          sustancias INTEGER NOT NULL, hz REAL NOT NULL, PRIMARY KEY (epoca,t)
        ) STRICT;
        CREATE TABLE IF NOT EXISTS hitos (
          epoca INTEGER NOT NULL REFERENCES epocas(id), t INTEGER NOT NULL, tipo TEXT NOT NULL,
          id TEXT NOT NULL, importancia REAL NOT NULL, cuerpo TEXT NOT NULL, PRIMARY KEY (epoca,tipo,id)
        ) STRICT;
        CREATE INDEX IF NOT EXISTS hitos_por_tick ON hitos(epoca,t);
        CREATE TABLE IF NOT EXISTS catalogo (
          epoca INTEGER NOT NULL REFERENCES epocas(id), id INTEGER NOT NULL, t INTEGER NOT NULL,
          sustancia TEXT NOT NULL, PRIMARY KEY (epoca,id)
        ) STRICT;
        CREATE TABLE IF NOT EXISTS marcadores (
          perfil TEXT NOT NULL, en INTEGER NOT NULL, nombre TEXT, epoca INTEGER NOT NULL REFERENCES epocas(id),
          t INTEGER NOT NULL, nivel INTEGER NOT NULL, velocidad REAL NOT NULL, PRIMARY KEY (perfil,en)
        ) STRICT;
        PRAGMA user_version=${VERSION_CATALOGO};
        COMMIT;
      `);
      this.db.exec(`CREATE TABLE IF NOT EXISTS cuarentena (
        segmento INTEGER NOT NULL, offset INTEGER NOT NULL, epoca INTEGER NOT NULL REFERENCES epocas(id),
        nivel INTEGER NOT NULL, t0 INTEGER NOT NULL, t1 INTEGER NOT NULL, motivo TEXT NOT NULL,
        PRIMARY KEY (segmento,offset)
      ) STRICT`);
      // Las páginas dormidas viven en el índice: la cinta se lee sin `world.sqlite`. Sin cambio de versión, como
      // `cuarentena`; un lector de una cinta anterior comprueba que la tabla exista.
      this.db.exec(`CREATE TABLE IF NOT EXISTS paginas_dormidas (
          epoca INTEGER NOT NULL REFERENCES epocas(id),
          clave TEXT NOT NULL,
          t INTEGER NOT NULL,
          cuerpo BLOB NOT NULL,
          PRIMARY KEY (epoca, clave, t)
        ) STRICT;
        CREATE INDEX IF NOT EXISTS paginas_dormidas_clave ON paginas_dormidas(clave, epoca, t);`);
      this.recuperar(verificar);
      sincronizarDirectorio(directorio);
      sincronizarDirectorio(dirname(directorio));
    } catch (error) { this.db.close(); throw error; }
  }

  /** Comprueba el índice, relee segmentos, aísla dañados y borra `seg-*.cnt` huérfanos. */
  private recuperar(verificar: boolean): void {
    if (this.db.prepare('PRAGMA quick_check').all().some(fila => fila.quick_check !== 'ok')
      || this.db.prepare('PRAGMA foreign_key_check').get()) throw new Error('Catálogo de cinta corrupto.');
    const segmentos = this.segmentos();
    const referenciados = new Set(segmentos.map(s => rutaSegmento(this.directorio, s.nivel, s.id)));
    const ultimos = new Set(new Map(segmentos.map(s => [s.nivel, s.id])).values());
    const bloques = this.db.prepare('SELECT * FROM bloques WHERE segmento=? ORDER BY offset');
    const aislados = this.db.prepare('SELECT offset FROM cuarentena WHERE segmento=?');
    const danados: BloqueAislado[] = [];
    for (const s of segmentos) {
      verificarSegmento(rutaSegmento(this.directorio, s.nivel, s.id), s, bloques.all(s.id) as unknown as BloqueCinta[],
        ultimos.has(s.id), new Set(aislados.all(s.id).map(r => Number(r.offset))),
        verificar ? ({ segmento, offset, epoca, nivel, t0, t1 }, motivo) => danados.push({ segmento, offset, epoca, nivel, t0, t1, motivo }) : undefined);
    }
    const solape = this.db.prepare(`SELECT 1 FROM (
      SELECT t0,lag(t1) OVER (PARTITION BY epoca,nivel ORDER BY t0) AS anterior FROM bloques
    ) WHERE t0<=anterior LIMIT 1`).get();
    if (solape) throw new Error('Bloques solapados en una época de la cinta.');
    if (danados.length) this.transaccion(() => {
      const guardar = this.db.prepare('INSERT INTO cuarentena VALUES (?,?,?,?,?,?,?)');
      for (const b of danados) guardar.run(b.segmento, b.offset, b.epoca, b.nivel, b.t0, b.t1, b.motivo);
    });
    for (const nivel of NIVELES) {
      const path = join(this.directorio, `n${nivel}`);
      let borrado = false;
      for (const file of readdirSync(path)) {
        const ruta = join(path, file);
        if (esSegmento(file) && !referenciados.has(ruta)) { unlinkSync(ruta); borrado = true; }
      }
      if (borrado) sincronizarDirectorio(path);
    }
  }

  /** Bloques aislados (CRC o índice incoherente) que el lector debe saltar. */
  cuarentena(): BloqueAislado[] {
    return this.db.prepare('SELECT * FROM cuarentena ORDER BY segmento,offset').all()
      .map(fila => ({ ...fila })) as unknown as BloqueAislado[];
  }

  /** `BEGIN IMMEDIATE` / `COMMIT`; `ROLLBACK` si `escribir` lanza. */
  private transaccion(escribir: () => void): void {
    this.db.exec('BEGIN IMMEDIATE');
    try { escribir(); this.db.exec('COMMIT'); }
    catch (error) { this.db.exec('ROLLBACK'); throw error; }
  }

  /** Época de id más alto, o `undefined` si la cinta está vacía. */
  ultimaEpoca(): EpocaCinta | undefined {
    return this.db.prepare('SELECT * FROM epocas ORDER BY id DESC LIMIT 1').get() as unknown as EpocaCinta | undefined;
  }

  /** Abre una época: registra bifurcación y laguna si el `tMundo` no continúa el último bloque visual. */
  abrir(a: Apertura): number {
    const anterior = this.ultimaEpoca();
    const id = anterior ? Math.max(a.epoca, anterior.id + 1) : a.epoca;
    this.transaccion(() => {
      const ultimoVisual = anterior ? Number(this.db.prepare(`SELECT max(t1) AS t FROM bloques b WHERE epoca=?
        AND NOT EXISTS (SELECT 1 FROM cuarentena c WHERE c.segmento=b.segmento AND c.offset=b.offset)`)
        .get(anterior.id)!.t ?? anterior.tMundo) : 0;
      this.db.prepare('INSERT INTO epocas VALUES (?,?,?,?,?,NULL)').run(id, a.instanciaId, a.tMundo, a.motivo, a.tMundo);
      if (anterior && a.tMundo < anterior.t1) {
        const bifurcacion: Bifurcacion = { epoca: anterior.id, desde: a.tMundo, hasta: anterior.t1, motivo: a.motivo };
        this.db.prepare(`UPDATE epocas SET visibleHasta=min(coalesce(visibleHasta,t1),?) WHERE id<>? AND t1>?`)
          .run(a.tMundo, id, a.tMundo);
        this.db.prepare('INSERT INTO bifurcaciones VALUES (?,?,?,?)').run(anterior.id, a.tMundo, anterior.t1, a.motivo);
        this.hito(id, { t: a.tMundo, tipo: 'bifurcacion', importancia: 1, bifurcacion });
      }
      // La serie y la crónica pueden haber quedado confirmadas por delante del último bloque visual.
      if (a.tMundo > ultimoVisual) {
        const laguna: Laguna = { t0: ultimoVisual, t1: a.tMundo };
        this.db.prepare('INSERT INTO lagunas VALUES (?,?,?)').run(id, laguna.t0, laguna.t1);
        this.hito(id, { t: a.tMundo, tipo: 'laguna', importancia: 1, laguna });
      }
    });
    return id;
  }

  /** Inserta el hito; un conflicto `(epoca,tipo,id)` se ignora. */
  private hito(epoca: number, h: Hito): void {
    const id = h.tipo === 'suceso' ? h.suceso.id : String(h.t);
    this.db.prepare('INSERT INTO hitos VALUES (?,?,?,?,?,?) ON CONFLICT(epoca,tipo,id) DO NOTHING')
      .run(epoca, h.t, h.tipo, id, h.importancia, JSON.stringify(h));
  }

  /** Publica serie, hitos, catálogo de sustancias y filas de páginas dormidas de la época. */
  flujos(epoca: number, serie: readonly SeriePunto[], hitos: readonly Hito[], entradas: readonly EntradaCatalogo[],
    dormidas: readonly FilaDormida[] = []): void {
    this.transaccion(() => {
      // Una página que se duerme de nuevo añade una versión: solo se reemplaza la fila del mismo tick.
      const dormida = this.db.prepare('INSERT OR REPLACE INTO paginas_dormidas VALUES (?,?,?,?)');
      for (const d of dormidas) dormida.run(epoca, d.clave, d.t, d.cuerpo);
      const fila = this.db.prepare('INSERT INTO serie VALUES (?,?,?,?,?,?,?,?,?)');
      for (const s of serie) fila.run(epoca, s.t, s.poblacion, s.nacimientos, s.muertes, s.fauna, s.estructuras, s.sustancias, s.hz);
      for (const h of hitos) {
        if (h.tipo === 'laguna') this.db.prepare('INSERT INTO lagunas VALUES (?,?,?) ON CONFLICT DO NOTHING')
          .run(epoca, h.laguna.t0, h.laguna.t1);
        this.hito(epoca, h);
      }
      const nueva = this.db.prepare('INSERT INTO catalogo VALUES (?,?,?,?) ON CONFLICT(epoca,id) DO NOTHING');
      for (const e of entradas) nueva.run(epoca, e.sustancia.id, e.t, JSON.stringify(e.sustancia));
      let ultimo = serie.at(-1)?.t ?? 0;
      for (const h of hitos) ultimo = Math.max(ultimo, h.t);
      for (const e of entradas) ultimo = Math.max(ultimo, e.t);
      this.db.prepare('UPDATE epocas SET t1=max(t1,?) WHERE id=?').run(ultimo, epoca);
    });
  }

  /**
   * Siembra lo que el mundo ya tenía dormido al abrir la época `epoca` en `tMundo`: cada grupo son las versiones de una
   * clave en orden de tick. Si el linaje ya tiene una fila visible ≤ `tMundo` para la clave, la cinta manda y el grupo
   * se ignora. Cada versión va a la época del linaje que se ve en su tick (la más antigua si es anterior a todas), así
   * que también la historia ya grabada deja de caer al terreno virgen. Un grupo inválido se descarta con un aviso sin
   * abortar los demás; los válidos se escriben por lotes. Devuelve las filas nuevas.
   */
  sembrarDormidas(epoca: number, tMundo: number, grupos: Iterable<readonly PaginaDormida[]>): number {
    const epocas = this.db.prepare('SELECT id,tMundo FROM epocas').all() as unknown as { id: number; tMundo: number }[];
    const cadena = linaje(epocas, epoca);
    if (!cadena.length) throw new Error(`No existe la época ${epoca} de la cinta.`);
    const filas = this.db.prepare('SELECT epoca,t FROM paginas_dormidas WHERE clave=?');
    const guardar = this.db.prepare('INSERT OR IGNORE INTO paginas_dormidas VALUES (?,?,?,?)');
    const destino = (t: number): number => (cadena.find(e => e.tMundo <= t) ?? cadena.at(-1)!).id;
    let nuevas = 0, descartados = 0, primerMotivo = '';
    let lote: { epoca: number; clave: string; t: number; cuerpo: Buffer }[] = [];
    const sembradas = new Set<string>(); // una clave repetida en la misma siembra se trata como si ya estuviera escrita
    const vaciar = () => {
      if (!lote.length) return;
      const filasLote = lote; lote = [];
      this.transaccion(() => { for (const f of filasLote) nuevas += Number(guardar.run(f.epoca, f.clave, f.t, f.cuerpo).changes); });
    };
    for (const grupo of grupos) {
      if (!grupo.length) continue;
      // Cada grupo se valida y se comprime ANTES de la transacción del lote: uno malo se descarta solo y no
      // aborta los válidos que van con él.
      const motivo = motivoGrupoDormidoInvalido(grupo, tMundo);
      if (motivo) { descartados++; primerMotivo ||= motivo; continue; }
      const clave = grupo[0]!.clave;
      if (sembradas.has(clave)) continue;
      const previas = filas.all(clave) as unknown as { epoca: number; t: number }[];
      if (previas.some(f => filaVisible(cadena, f.epoca, f.t, tMundo))) continue;
      let comprimidas: { epoca: number; clave: string; t: number; cuerpo: Buffer }[];
      try { comprimidas = grupo.map(p => ({ epoca: destino(p.t), clave, t: p.t, cuerpo: cuerpoDormida(p.teselas) })); }
      catch (error) { descartados++; primerMotivo ||= `${clave}: ${error instanceof Error ? error.message : String(error)}`; continue; }
      sembradas.add(clave);
      for (const f of comprimidas) lote.push(f);
      if (lote.length >= LOTE_SIEMBRA) vaciar();
    }
    vaciar();
    if (descartados) console.warn(`La siembra de páginas dormidas descartó ${descartados} grupo(s) inválido(s); el primero: ${primerMotivo}.`);
    return nuevas;
  }

  /** Segmentos de todas las épocas, con `visibleHasta` para detectar huérfanos. */
  segmentos(): SegmentoCinta[] {
    return this.db.prepare(`SELECT s.*, e.visibleHasta FROM segmentos s JOIN epocas e ON e.id=s.epoca ORDER BY s.id`)
      .all() as unknown as SegmentoCinta[];
  }

  /** Bytes de `cinta.idx.sqlite` más WAL y SHM, para el presupuesto de poda. */
  bytesIndice(): number {
    let bytes = 0;
    for (const sufijo of ['', '-wal', '-shm']) {
      bytes += statSync(join(this.directorio, INDICE_CINTA + sufijo), { throwIfNoEntry: false })?.size ?? 0;
    }
    return bytes;
  }

  /** Anexa un bloque ya materializado en un `Buffer`. */
  escribirBloque(epoca: number, data: Buffer, segmento: SegmentoCinta | undefined): void {
    this.escribirBloqueLeido(epoca, (offset, bytes) => data.subarray(offset, offset + bytes), data.length, segmento);
  }

  /** El origen debe ser estable. La cabecera sigue en uso durante la lectura del índice. */
  escribirBloqueLeido(epoca: number, leer: LeerBytes, bytes: number, segmento: SegmentoCinta | undefined): void {
    if (segmento && this.db.prepare('SELECT 1 FROM cuarentena WHERE segmento=? LIMIT 1').get(segmento.id)) {
      throw new Error(`No se puede anexar al segmento ${segmento.id}: contiene bloques en cuarentena.`);
    }
    const leerCompleto: LeerBytes = (desde, cantidad) => {
      const buffer = leer(desde, cantidad);
      if (buffer.length !== cantidad) throw new Error(`Lectura incompleta del bloque en ${desde}.`);
      return buffer;
    };
    const b = verificarBloqueLeido(leerCompleto, bytes);
    const id = segmento?.id ?? Number(this.db.prepare("SELECT seq FROM sqlite_sequence WHERE name='segmentos'").get()?.seq ?? 0) + 1;
    const path = rutaSegmento(this.directorio, b.nivel, id);
    const offset = segmento?.bytes ?? 0;
    const fd = openSync(path, segmento ? 'r+' : 'wx');
    try {
      if (this.punto) {
        const mitad = Math.floor(bytes / 2);
        escribir(fd, leerCompleto, offset, 0, mitad);
        this.punto('mitad de bloque');
        escribir(fd, leerCompleto, offset, mitad, bytes);
      } else escribir(fd, leerCompleto, offset, 0, bytes);
      fdatasyncSync(fd);
      if (!segmento) sincronizarDirectorio(join(this.directorio, `n${b.nivel}`));
      this.punto?.('bloque sincronizado');
      // El catálogo solo publica bytes que ya están en disco. Una cola posterior al offset confirmado se trunca al abrir.
      this.transaccion(() => {
        if (segmento) this.db.prepare('UPDATE segmentos SET t1=?,bytes=? WHERE id=?').run(b.t1, offset + bytes, id);
        else this.db.prepare('INSERT INTO segmentos VALUES (?,?,?,?,?,?)').run(id, epoca, b.nivel, b.t0, b.t1, bytes);
        this.db.prepare('INSERT INTO bloques VALUES (?,?,?,?,?,?,?,?,?)')
          .run(id, epoca, b.nivel, b.t0, b.t1, offset, bytes, b.crc, b.fotogramas);
        this.db.prepare('UPDATE epocas SET t1=max(t1,?) WHERE id=?').run(b.t1, epoca);
      });
    } finally { closeSync(fd); }
  }

  /** Quita el segmento del índice (si `protegido` no lo impide) y borra el archivo CNT2. */
  borrarSegmento(s: SegmentoCinta, protegido?: () => boolean, trasBorrar?: () => void): boolean {
    let borrado = false;
    this.transaccion(() => {
      if (protegido?.()) return;
      borrado = Number(this.db.prepare('DELETE FROM segmentos WHERE id=?').run(s.id).changes) > 0;
      if (borrado) trasBorrar?.();
    });
    if (!borrado) return false;
    this.punto?.('catálogo podado');
    try { unlinkSync(rutaSegmento(this.directorio, s.nivel, s.id)); }
    catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error; }
    sincronizarDirectorio(join(this.directorio, `n${s.nivel}`));
    return true;
  }
}
