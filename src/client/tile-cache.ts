/**
 * Caché espacial LRU de teselas del cliente. Sin DOM.
 *
 * El servidor sigue siendo la única verdad: cada `state`/`delta` que llega SOBRESCRIBE lo guardado.
 * La caché sólo evita que el mapa quede en blanco mientras el servidor termina un paso (a 8 000+
 * habitantes, 0,6–3 s) y contesta a la cámara nueva: lo ya visitado se pinta al instante con la
 * última verdad conocida y el servidor lo repone enseguida.
 *
 * Estructura: trozos de 16×16 teselas indexados por `(x >> 4, y >> 4)`. Un `Map` de JavaScript
 * conserva el orden de inserción, de modo que «promover a más reciente» (borrar + insertar) y
 * «expulsar el menos reciente» (`keys().next()`) cuestan O(1).
 */

import type { Tile } from '../shared/types.js';
import type { MatTesela, SustanciaId, SustanciaVista } from '../shared/materia.js';
import { aPaleta, brilloTermico, escarcha, rgbDeEntero, type Rgb } from './terrain-field.js';

/** Desplazamiento de trozo: el índice es `x >> CHUNK_SHIFT` y cada trozo mide 16 casillas. */
export const CHUNK_SHIFT = 4;
/** Casillas de lado de un trozo de la caché. */
export const CHUNK_SIZE = 1 << CHUNK_SHIFT;
/** Tope de trozos vivos por defecto. */
export const DEFAULT_MAX_CHUNKS = 256; // 256 × 256 = 65 536 teselas

interface CacheChunk {
  cx: number;
  cy: number;
  /** Último `tick` del servidor que tocó este trozo (diagnóstico; el último que llega manda). */
  tick: number;
  /** Última época que tocó este trozo. */
  epoca: number;
  tiles: (Tile | undefined)[];
  /** Tick en que se ingirió cada casilla (`-1` = nunca). */
  tileTicks: Int32Array;
  /** Época en que se ingirió cada casilla (`-1` = nunca). */
  tileEpocas: Int32Array;
  count: number;
}

/** Teselas de una ventana y fracción de celdas conocidas (0..1). */
export interface ComposedViewport { tiles: Tile[]; coverage: number; }

/**
 * Aviso de que cambió lo guardado en un trozo de la caché (`cx`, `cy` en unidades de `CHUNK_SIZE`): teselas nuevas,
 * teselas reemplazadas o el trozo expulsado. `null` = se vació todo. Quien hornea arte que lee la caché (bordes de trozo,
 * niebla) invalida con esto lo que dependía de esas teselas.
 */
export type TileCacheListener = (change: { cx: number; cy: number } | null) => void;

/** Clave numérica única para (cx, cy); |cx|,|cy| < 2^20 cubre ±16 M de teselas. */
function chunkKey(cx: number, cy: number): number { return (cx + 1_048_576) * 2_097_152 + (cy + 1_048_576); }

/**
 * LRU de teselas por trozos de 16×16. La verdad del servidor pisa lo guardado.
 * `knowledgeRevision` sube solo cuando cambia qué casillas se conocen.
 */
export class ClientTileCache {
  private readonly chunks = new Map<number, CacheChunk>();
  /** Teselas guardadas ahora (suma de los trozos vivos). */
  private stored = 0;
  /**
   * Sube cada vez que cambia QUÉ se conoce (una casilla vacía recibe tesela, se expulsa un trozo o se vacía todo), no
   * cuando solo cambia el valor de una casilla ya conocida. La máscara de niebla del paisaje se rehace con él.
   */
  knowledgeRevision = 0;
  private readonly listeners = new Set<TileCacheListener>();

  private _maxChunks: number;

  constructor(maxChunks = DEFAULT_MAX_CHUNKS) {
    if (!Number.isInteger(maxChunks) || maxChunks < 1) throw new RangeError('maxChunks debe ser un entero ≥ 1.');
    this._maxChunks = maxChunks;
  }

  get maxChunks(): number { return this._maxChunks; }

  /** Sube la capacidad si hace falta (p. ej. ventanas de cinta de 320×240); nunca la baja. */
  ensureCapacity(minChunks: number): void {
    if (!Number.isFinite(minChunks)) return;
    const target = Math.floor(minChunks);
    if (target < 1) return;
    this._maxChunks = Math.max(this._maxChunks, target);
  }

  get chunkCount(): number { return this.chunks.size; }
  get tileCount(): number { return this.stored; }

  /** Claves `cx:cy` del menos al más reciente (para diagnóstico y pruebas). */
  chunkOrder(): string[] { return [...this.chunks.values()].map(chunk => `${chunk.cx}:${chunk.cy}`); }

  has(cx: number, cy: number): boolean { return this.chunks.has(chunkKey(cx, cy)); }

  /** Se suscribe a altas, cambios y expulsiones por trozo. Devuelve la baja. */
  subscribe(listener: TileCacheListener): () => void { this.listeners.add(listener); return () => { this.listeners.delete(listener); }; }

  private notify(change: { cx: number; cy: number } | null): void { for (const listener of this.listeners) listener(change); }

  /** Última tesela conocida en (x, y), sin alterar el orden LRU. */
  peek(x: number, y: number): Tile | undefined {
    const fx = Math.floor(x), fy = Math.floor(y);
    return this.chunks.get(chunkKey(fx >> CHUNK_SHIFT, fy >> CHUNK_SHIFT))?.tiles[(fy & (CHUNK_SIZE - 1)) * CHUNK_SIZE + (fx & (CHUNK_SIZE - 1))];
  }

  /** Tesela conocida en (x, y) con su sello temporal, sin alterar el orden LRU. */
  peekStamp(x: number, y: number): { tile: Tile; tick: number; epoca: number } | undefined {
    const fx = Math.floor(x), fy = Math.floor(y);
    const chunk = this.chunks.get(chunkKey(fx >> CHUNK_SHIFT, fy >> CHUNK_SHIFT));
    if (!chunk) return undefined;
    const slot = (fy & (CHUNK_SIZE - 1)) * CHUNK_SIZE + (fx & (CHUNK_SIZE - 1));
    const tile = chunk.tiles[slot];
    return tile ? { tile, tick: chunk.tileTicks[slot]!, epoca: chunk.tileEpocas[slot]! } : undefined;
  }

  /** Guarda la verdad más reciente del servidor. Los trozos tocados pasan a ser los más recientes. */
  ingest(tiles: readonly Tile[], tick: number, epoca = 0): void {
    if (!tiles.length) return;
    const touched = new Map<number, CacheChunk>();
    /** Trozos en los que alguna casilla recibió otra tesela (alta o reemplazo): lo que se avisa. */
    const changed = new Set<CacheChunk>();
    let last: CacheChunk | undefined;
    for (const tile of tiles) {
      const x = Math.floor(tile.x), y = Math.floor(tile.y);
      if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
      const cx = x >> CHUNK_SHIFT, cy = y >> CHUNK_SHIFT;
      let chunk = last && last.cx === cx && last.cy === cy ? last : undefined;
      if (!chunk) {
        const key = chunkKey(cx, cy);
        chunk = this.chunks.get(key);
        if (!chunk) {
          chunk = { cx, cy, tick, epoca, tiles: new Array<Tile | undefined>(CHUNK_SIZE * CHUNK_SIZE),
            tileTicks: new Int32Array(CHUNK_SIZE * CHUNK_SIZE).fill(-1), tileEpocas: new Int32Array(CHUNK_SIZE * CHUNK_SIZE).fill(-1), count: 0 };
          this.chunks.set(key, chunk);
        }
        touched.set(key, chunk);
        last = chunk;
      }
      const slot = (y & (CHUNK_SIZE - 1)) * CHUNK_SIZE + (x & (CHUNK_SIZE - 1));
      const before = chunk.tiles[slot];
      if (!before) { chunk.count++; this.stored++; this.knowledgeRevision++; }
      if (before !== tile) changed.add(chunk);
      chunk.tiles[slot] = tile;
      chunk.tileTicks[slot] = tick;
      chunk.tileEpocas[slot] = epoca;
      chunk.tick = tick;
      chunk.epoca = epoca;
    }
    for (const [key, chunk] of touched) { this.chunks.delete(key); this.chunks.set(key, chunk); }
    this.evict();
    // Tras expulsar: un trozo recién tocado que salió en la misma tanda ya avisó como expulsado (y lo nuevo se perdió).
    if (this.listeners.size) for (const chunk of changed) if (this.chunks.get(chunkKey(chunk.cx, chunk.cy)) === chunk) this.notify({ cx: chunk.cx, cy: chunk.cy });
  }

  /**
   * Las teselas de la ventana `[originX, originX+width) × [originY, originY+height)` en orden de filas.
   * La verdad recién llegada (`liveTiles`) manda; el resto sale de la caché. `coverage` es la fracción
   * de celdas conocidas (0..1). Los trozos leídos pasan a ser los más recientes: lo que se mira no se expulsa.
   */
  composeViewport(originX: number, originY: number, width: number, height: number, liveTiles?: readonly Tile[],
    coherent?: { tick: number; epoca?: number }): ComposedViewport & { staleCount?: number } {
    if (coherent) return this.composeCoherentViewport(originX, originY, width, height, coherent.tick, coherent.epoca ?? 0, liveTiles);
    const w = Math.max(0, Math.floor(width)), h = Math.max(0, Math.floor(height));
    const x0 = Math.floor(originX), y0 = Math.floor(originY);
    if (!w || !h) return { tiles: [], coverage: 1 };
    const x1 = x0 + w, y1 = y0 + h, mask = CHUNK_SIZE - 1;
    const live = new Map<number, Map<number, Tile>>();
    for (const tile of liveTiles ?? []) {
      const x = Math.floor(tile.x), y = Math.floor(tile.y);
      if (!(x >= x0 && y >= y0 && x < x1 && y < y1)) continue;
      const key = chunkKey(x >> CHUNK_SHIFT, y >> CHUNK_SHIFT);
      let cells = live.get(key);
      if (!cells) { cells = new Map(); live.set(key, cells); }
      cells.set((y & mask) * CHUNK_SIZE + (x & mask), tile);
    }
    const out: Tile[] = [];
    const read = new Map<number, CacheChunk>();
    for (let cy = y0 >> CHUNK_SHIFT; cy <= ((y1 - 1) >> CHUNK_SHIFT); cy++) {
      const columns: { key: number; chunk?: CacheChunk; fresh?: Map<number, Tile>; from: number; to: number }[] = [];
      for (let cx = x0 >> CHUNK_SHIFT; cx <= ((x1 - 1) >> CHUNK_SHIFT); cx++) {
        const key = chunkKey(cx, cy), chunk = this.chunks.get(key), fresh = live.get(key);
        if (!chunk && !fresh) continue;
        const left = cx * CHUNK_SIZE;
        columns.push({ key, chunk, fresh, from: Math.max(0, x0 - left), to: Math.min(CHUNK_SIZE, x1 - left) });
      }
      if (!columns.length) continue;
      const top = cy * CHUNK_SIZE;
      for (let y = Math.max(0, y0 - top); y < Math.min(CHUNK_SIZE, y1 - top); y++) {
        const row = y * CHUNK_SIZE;
        for (const { key, chunk, fresh, from, to } of columns) for (let x = from; x < to; x++) {
          const slot = row + x, tile = fresh?.get(slot);
          if (tile) out.push(tile);
          else if (chunk) {
            const cached = chunk.tiles[slot];
            if (cached) out.push(cached);
            if (!read.has(key)) read.set(key, chunk);
          }
        }
      }
    }
    for (const [key, chunk] of read) { this.chunks.delete(key); this.chunks.set(key, chunk); }
    return { tiles: out, coverage: out.length / (w * h) };
  }

  /**
   * Como `composeViewport`, pero solo incluye teselas vigentes en `(tick, epoca)`: las de `liveTiles` y las
   * cacheadas con ese sello exacto. Las cacheadas de otro tick u otra época nunca se componen como actuales:
   * se cuentan en `staleCount`. Solo se promueven en LRU los trozos leídos con teselas vigentes.
   */
  composeCoherentViewport(originX: number, originY: number, width: number, height: number, tick: number, epoca = 0,
    liveTiles?: readonly Tile[]): ComposedViewport & { staleCount: number } {
    const w = Math.max(0, Math.floor(width)), h = Math.max(0, Math.floor(height));
    const x0 = Math.floor(originX), y0 = Math.floor(originY);
    if (!w || !h) return { tiles: [], coverage: 1, staleCount: 0 };
    const x1 = x0 + w, y1 = y0 + h, mask = CHUNK_SIZE - 1;
    const live = new Map<number, Map<number, Tile>>();
    for (const tile of liveTiles ?? []) {
      const x = Math.floor(tile.x), y = Math.floor(tile.y);
      if (!(x >= x0 && y >= y0 && x < x1 && y < y1)) continue;
      const key = chunkKey(x >> CHUNK_SHIFT, y >> CHUNK_SHIFT);
      let cells = live.get(key);
      if (!cells) { cells = new Map(); live.set(key, cells); }
      cells.set((y & mask) * CHUNK_SIZE + (x & mask), tile);
    }
    const out: Tile[] = [];
    let staleCount = 0;
    const read = new Map<number, CacheChunk>();
    for (let cy = y0 >> CHUNK_SHIFT; cy <= ((y1 - 1) >> CHUNK_SHIFT); cy++) {
      const columns: { key: number; chunk?: CacheChunk; fresh?: Map<number, Tile>; from: number; to: number }[] = [];
      for (let cx = x0 >> CHUNK_SHIFT; cx <= ((x1 - 1) >> CHUNK_SHIFT); cx++) {
        const key = chunkKey(cx, cy), chunk = this.chunks.get(key), fresh = live.get(key);
        if (!chunk && !fresh) continue;
        const left = cx * CHUNK_SIZE;
        columns.push({ key, chunk, fresh, from: Math.max(0, x0 - left), to: Math.min(CHUNK_SIZE, x1 - left) });
      }
      if (!columns.length) continue;
      const top = cy * CHUNK_SIZE;
      for (let y = Math.max(0, y0 - top); y < Math.min(CHUNK_SIZE, y1 - top); y++) {
        const row = y * CHUNK_SIZE;
        for (const { key, chunk, fresh, from, to } of columns) for (let x = from; x < to; x++) {
          const slot = row + x, tile = fresh?.get(slot);
          if (tile) { out.push(tile); continue; }
          if (!chunk) continue;
          const cached = chunk.tiles[slot];
          if (!cached) continue;
          if (chunk.tileEpocas[slot] === epoca && chunk.tileTicks[slot] === tick) {
            out.push(cached);
            if (!read.has(key)) read.set(key, chunk);
          } else staleCount++;
        }
      }
    }
    for (const [key, chunk] of read) { this.chunks.delete(key); this.chunks.set(key, chunk); }
    return { tiles: out, coverage: out.length / (w * h), staleCount };
  }

  /** Cierre de sesión o cambio de mundo: nada de lo guardado vale ya. */
  clear(): void { this.chunks.clear(); this.stored = 0; this.knowledgeRevision++; this.notify(null); }

  private evict(): void {
    while (this.chunks.size > this.maxChunks) {
      const oldest = this.chunks.entries().next().value as [number, CacheChunk];
      this.chunks.delete(oldest[0]);
      this.stored -= oldest[1].count;
      this.knowledgeRevision++;
      this.notify({ cx: oldest[1].cx, cy: oldest[1].cy });
    }
  }
}

/* Composición de la tesela y paleta de sustancias. */

/** Pasos de fracción que el ojo distingue en una tesela de 16×16 (256 píxeles: 1/16 ≈ 16 píxeles de tramado). */
export const PASOS_FRACCION = 16;
/** Pasos del brillo térmico entre el punto de Draper y el brillo pleno que cambian el horneado. */
export const PASOS_BRILLO = 8;

/** `Tile.mat` igual por valor (cada vista trae arreglos nuevos aunque nada haya cambiado). Ausente solo iguala a ausente. */
export function mismaMat(a: MatTesela | undefined, b: MatTesela | undefined): boolean {
  if (a === b) return true;
  if (!a || !b || a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i]![0] !== b[i]![0] || a[i]![1] !== b[i]![1]) return false;
  return true;
}

/** Huella de lo que de `mat` y `T` se ve en el suelo horneado: sustancias, fracción en pasos visibles, brillo y escarcha.
 * 0 si la tesela no trae materia: el trozo se hornea como hoy. `conoce` dice si la paleta ya tiene el color de un id. */
export function firmaMat(mat: MatTesela | undefined, T: number | undefined, humedad: number, conoce?: (id: SustanciaId) => boolean): number {
  if (!mat?.length && T === undefined) return 0;
  let h = 2166136261;
  for (const [id, fraccion] of mat ?? []) {
    h = Math.imul(h ^ (id | 0), 16777619) >>> 0;
    h = Math.imul(h ^ (Math.round(Math.max(0, Math.min(1, fraccion)) * PASOS_FRACCION) | (conoce && !conoce(id) ? 256 : 0)), 16777619) >>> 0;
  }
  const brillo = Math.round(brilloTermico(T) * PASOS_BRILLO), helada = Math.round(escarcha(T, humedad) * 4);
  h = Math.imul(h ^ (brillo | (helada << 8) | 0x10000), 16777619) >>> 0;
  return h || 1;
}

interface FichaColor { rgb: Rgb; densidad: number; atomos: readonly number[] }

/**
 * Color y densidad de cada sustancia vista (de `WorldView.sustancias`, que trae solo las referenciadas por esa vista).
 * Los ids son estables en un mundo: lo aprendido se conserva entre vistas y `version` sube solo al aprender algo nuevo,
 * así que lo horneado con un id desconocido se rehace una sola vez cuando llega su ficha.
 */
export class PaletaSustancias {
  private readonly fichas = new Map<SustanciaId, FichaColor>();
  private ultima: readonly SustanciaVista[] | undefined;
  version = 0;

  get size(): number { return this.fichas.size; }

  /** Aprende las sustancias de una vista. Devuelve `true` si alguna era nueva o cambió de color. */
  ingest(sustancias: readonly SustanciaVista[] | undefined): boolean {
    if (!sustancias?.length || sustancias === this.ultima) return false;
    this.ultima = sustancias;
    let cambio = false;
    for (const s of sustancias) {
      const rgb = aPaleta(rgbDeEntero(s.prop?.color ?? 0)), densidad = s.prop?.densidad ?? 0;
      const previa = this.fichas.get(s.id);
      if (previa && previa.rgb[0] === rgb[0] && previa.rgb[1] === rgb[1] && previa.rgb[2] === rgb[2]) continue;
      this.fichas.set(s.id, { rgb, densidad: Number.isFinite(densidad) && densidad > 0 ? densidad : 0, atomos: s.atomos ?? [] });
      cambio = true;
    }
    if (cambio) this.version++;
    return cambio;
  }

  /** Si esta visita ya aprendió el id. */
  conoce(id: SustanciaId): boolean { return this.fichas.has(id); }
  /** Átomos por unidad en el orden de `ELEMENTOS`; vacío si no se conoce. */
  atomos(id: SustanciaId): readonly number[] { return this.fichas.get(id)?.atomos ?? []; }
  /** Color en paleta, o `undefined` si el id no llegó. */
  color(id: SustanciaId): Rgb | undefined { return this.fichas.get(id)?.rgb; }
  /** kg/L en fase condensada; `undefined` si no se conoce. */
  densidad(id: SustanciaId): number | undefined { const d = this.fichas.get(id)?.densidad; return d ? d : undefined; }
  /** Cambio de mundo: los ids de otro mundo no valen. */
  clear(): void { this.fichas.clear(); this.ultima = undefined; this.version++; }
}
