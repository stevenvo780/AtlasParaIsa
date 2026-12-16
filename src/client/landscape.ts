/**
 * Renderizador del paisaje. El mundo es autoritativo en el servidor: este cliente no simula.
 * `performance.now()` solo alimenta el vaivén decorativo y la interpolación entre snapshots.
 * Tick, día, fase, clima y eventos no se derivan del reloj local.
 */
import { sanitizeGraphicsSettings, PRESET_SETTINGS, type GraphicsSettings } from './graphics-settings.js';
import { CAPAS_V23, MAP_LAYER_CATALOG, colorDeDueno, isMapLayerId, type MapLayerId } from './layers-control.js';
import { valorCrudo, posicionEnRampa, type Capa as LegacyCapa } from './calor.js';
import { CAMARA_CINTA_MAX } from '../shared/cinta.js';
import { geologyAt } from '../shared/chemistry.js';
import { PROTOCOL_VERSION } from '../shared/types.js';
import type { AnimalView, ChronicleEvent, PersonView, PlaceView, StructureView, Tile, Viewport, WorldView } from '../shared/types.js';
import { BoundedCache, GpuTerrain, buildMipChain, mipBytes, mipLevel, type GpuStatus, type TerrainRaster } from './gpu-terrain.js';
import { animalActions, paintAnimal, paintStructure, paintTree, treeForm, type TreeForm, type AnimalVisualTraits,
  escalaDeCuerpo, escalaDeFauna, extraccionVisible, fraccionGestacion, madurezDeFauna, nombreDeFauna, paintEmbarazo, paintMarcaExtraccion,
  paintMiedo, pelajeDeLinaje, planDeFauna } from './life-art.js';
import { bodySeed, animalPose, daylightAt, intensidadLluvia, newEventAccents, AtmosphereSmoother, CadenceEstimator, MotionTracker, PlaybackBuffer, VISUAL_BUDGET, EVENT_LIFETIME_MS, type EventAccent } from './visual-state.js';
import { CHUNK_SIZE as TILE_CACHE_CHUNK, firmaMat, mismaMat, PaletaSustancias, type ClientTileCache } from './tile-cache.js';
import type { AireVisible, CuerpoVisible, LoteVisible } from '../shared/vistas-v23.js';
import type { PasoVisible, ProcesoVisible } from '../shared/tecnica-visible.js';
import type { Capability } from '../shared/technology.js';
import { decidirModo, rendererProfile, type Modo } from './modo.js';
import { dibujarCalor, type Capa, type RangoCalor } from './calor.js';
import { claveRegion, LADO_REGION } from './regiones.js';
import { cropSignature, cropStage, cropWorkMode, drawCropWork, paintCropField } from './crop-art.js';
import { losasEmpedrado, paintEmpedradoIncipiente, paintGeologyVeins, paintRoadTile, paintVetasComposicion } from './road-geology-art.js';
import { footprintBox, footprintCells, isModular, paintCompactAccessories, paintConstructionSite, paintModularHall, structureExtent, type ExtendedStructure,
  claveLote, figuraDeLote, humoDeFuego, paintFuego, paintLote, LOTE_SPRITE, materialStructureAt, materialStructureGeometry,
  extentExistencias, nivelExistencias, paintCaballete, pieReparacion, paintStructureFromPieces, paintStructureOverview, paintPiezasColocadas, structureCoversBody, type FiguraLote, type StructureLayer } from './structure-art.js';
import { brilloTermico, classifyTerrainPixel, colorCuerpoNegro, escarcha, hash3, materialNoise, newFieldPixel, prepareTerrainStencil, rnd,
  sustanciaDelPixel, umbralBayer as umbralTrama, waterDepthTone, type FieldSample, type Rgb } from './terrain-field.js';

/** Solo entran en la clave del sprite cubos discretos de fenotipo; el ruido genético continuo no. */
export function animalVisualTraits(v: AnimalView): AnimalVisualTraits {
  const bucket = (n: number | undefined): 0 | 1 | 2 => n === undefined || !Number.isFinite(n) ? 1 : n < .35 ? 0 : n >= .65 ? 2 : 1;
  const base = animalVisualTraitsBase(v, bucket);
  // V23: sin especie en las reglas, el pelaje sale del linaje fundador y la madurez de la masa sobre la adulta.
  return v.v23 ? { ...base, maturity: madurezDeFauna(v) ?? base.maturity, pelaje: pelajeDeLinaje(v.v23.linaje) } : base;
}
function animalVisualTraitsBase(v: AnimalView, bucket: (n: number | undefined) => 0 | 1 | 2): AnimalVisualTraits {
  return {
    camouflage: v.genes?.camouflage > .56 ? 2 : v.genes?.camouflage < .44 ? 0 : 1,
    agile: v.genes?.speed > .56 || v.genes?.perception > .56 || (v.morphology?.caution ?? 0) >= .65 ? 1 : 0,
    fierce: v.genes?.carnivory > .54 ? 1 : 0,
    maturity: (v.age ?? 1200) < 700 ? 0 : (v.generation ?? 0) >= 3 ? 2 : 1,
    size: bucket(v.morphology?.size), coat: bucket(v.morphology?.coat), defense: bucket(v.morphology?.defense),
    tame: (v.habituation ?? 0) >= .75 ? 2 : (v.habituation ?? 0) >= .45 ? 1 : 0,
  };
}
/** Clave de sprite. Beber/pastar y vagar/huir/cazar comparten silueta en una pose dada. */
export function animalSpriteKey(v: AnimalView, pose: number, traits = animalVisualTraits(v), plan: AnimalView['species'] = v.species): string {
  const action = v.action === 'rest' ? 'rest' : v.action === 'drink' || v.action === 'graze' ? 'graze' : 'roam';
  return `animal:${plan}:${action}:${pose}:${Object.values(traits).join(':')}`;
}
const chemicalColor = (v: string | undefined): string | undefined => v && /^#(?:[\da-f]{3}|[\da-f]{6})$/i.test(v) ? v : undefined;
type ForgedItem = NonNullable<WorldView['technology']>['items'][number];
/** Tinte y brillo de lo que lleva una persona: oficio, herramienta o química a cuestas. */
export interface CraftVisual { tint?: string; glint: boolean; packTint?: string; lightPack: boolean }
/** Elección en el snapshot, compartida con las pruebas: oficio propio, luego la mejor herramienta forjada, luego la química que carga. */
export function personCraftVisual(person: PersonView, items: readonly ForgedItem[] = []): CraftVisual {
  let best: ForgedItem | undefined, score = -Infinity;
  for (const item of items) {
    if (item.ownerId !== person.id || item.mass <= 0 || !chemicalColor(item.materialTint)) continue;
    const utility = Math.max(0, ...Object.values(item.capacities));
    if (utility > score || utility === score && item.mass > (best?.mass ?? 0)) { best = item; score = utility; }
  }
  let lot: NonNullable<PersonView['compounds']>[number] | undefined;
  for (const candidate of person.compounds ?? []) if (candidate.mass > 0 && chemicalColor(candidate.properties.colorHex) && (!lot || candidate.mass > lot.mass)) lot = candidate;
  const tint = chemicalColor(person.craftTint) ?? chemicalColor(best?.materialTint) ?? lot?.properties.colorHex;
  const phase = best?.chemPhase ?? lot?.phase;
  return { tint, glint: phase === 'smelted' || phase === 'vitrified', packTint: lot?.properties.colorHex, lightPack: (lot?.properties.lightness ?? 0) >= .65 };
}
/** V24-1C: el batido de trabajo/cultivo/humo/pastoreo. En vivo manda la cadencia de llegada; con la cinta en marcha
 * no hay corte fijo de 7 s (el reproductor ya la pausó al pausar): solo mundo pausado o corte la apagan. */
export function accionActiva(args: { cutArchive: boolean; paused: boolean | undefined; dvrMode: boolean; dvrPlaying: boolean; ahoraMs: number; ultimoFotogramaMs: number; intervaloMs: number }): boolean {
  if (args.cutArchive || args.paused) return false;
  if (args.dvrMode) return args.dvrPlaying;
  return args.ahoraMs - args.ultimoFotogramaMs < Math.max(1200, args.intervaloMs * 2);
}

/** V24-1C/Ola 4: con `technology.items` vacío la CNT2 no trae herramienta forjada, pero el habitante con carga real
 * (`cuerpoVisto.carga > 0`) o técnica V23 activa (`recetas` o `proceso`) sí lleva útil; sin pruebas no se inventa. */
export function muestraHerramientaEnMano(args: { hayVistaInventario: boolean; productoReal: boolean; inventarioVacio: boolean; usaTecnica: boolean; llevaCarga: boolean }): boolean {
  if (!args.hayVistaInventario || args.productoReal) return true;
  return args.inventarioVacio && (args.llevaCarga || args.usaTecnica);
}

/** V36: kilos a cuestas (`cuerpoVisto.carga`) en tres tallas de sprite: 0 sin carga, 1 fardo ligero, 2 pesado (desde 3 kg). */
export const FARDO_PESADO_KG = 3;
/** Tinte del fardo a cuestas. */
export const FARDO = '#9a7146';
/** 0 sin carga, 1 fardo ligero, 2 desde `FARDO_PESADO_KG`. */
export function nivelCarga(kg: number | undefined): 0 | 1 | 2 {
  if (!(typeof kg === 'number' && kg > 0 && Number.isFinite(kg))) return 0;
  return kg >= FARDO_PESADO_KG ? 2 : 1;
}

/** Colores de las señales de paso técnico, exportados para distinguirlos en las pruebas. */
export const BRASA = '#ffe3a1', GOTA_REMOJO = '#4f8fb8', CHISPA_ROMPER = '#efe4c8', VIRUTA_UNIR = '#c9a06a';
/** Paso técnico pintable: operación, celda y avance `paso` de `total`. */
export interface SenalProceso { op: PasoVisible['op']; x: number; y: number; paso: number; total: number }
/** V36: el paso técnico en curso en su celda, si quien lo hace está a ≤ 1,5 celdas. Calentar solo con un fuego ardiendo en la
 * celda y mojar solo con agua en un vaso de tierra: el motor deja esos pasos en espera sin su fuente, y no se pintan. */
export function senalProceso(proceso: ProcesoVisible | null | undefined, persona: { x: number; y: number },
  hayCalor: (x: number, y: number) => boolean, hayAgua: (x: number, y: number) => boolean): SenalProceso | null {
  const op = proceso?.pasos[proceso.paso]?.op;
  if (!proceso || !op) return null;
  const x = Math.floor(proceso.x ?? Math.round(persona.x)), y = Math.floor(proceso.y ?? Math.round(persona.y));
  if (Math.hypot(x - persona.x, y - persona.y) > 1.5) return null;
  if (op === 'calentar' ? !hayCalor(x, y) : op === 'mojar' && !hayAgua(x, y)) return null;
  return { op, x, y, paso: proceso.paso, total: proceso.total };
}

/** V36: caza humana activa hacia su objetivo real, ni encima (≤ 0,6) ni lejos (> 10 celdas). */
export function lineaDeCaza(view: Pick<PersonView, 'action' | 'x' | 'y' | 'target'>): { x: number; y: number } | null {
  if (view.action !== 'hunt' || !view.target || !Number.isFinite(view.target.x) || !Number.isFinite(view.target.y)) return null;
  const d = Math.hypot(view.target.x - view.x, view.target.y - view.y);
  return d > .6 && d <= 10 ? view.target : null;
}

/** Clase de vínculo entre personas que un evento de la crónica puede enseñar en el mapa. */
export type ClaseVinculo = 'conflict' | 'learning' | 'trade' | 'site' | 'agreement' | 'cooperate' | 'bond';
/** Causas exactas que emite el motor: el trueque de lotes (`actuar/trueque.ts`: «Trueque físico entre dueños: …» desde
 * V36 F7, «Cada lote salió de una carga…» en grabaciones anteriores) y el turno acordado (`society.ts`). */
const CAUSA_TRUEQUE_LOTES = /^(?:trueque físico entre dueños:|cada lote salió de una carga y pagó el otro\.)/i;
const CAUSA_ACUERDO = 'Confianza o apertura aprendida permiten coordinar el acceso';
/** V36: qué vínculo enseña un evento de la crónica. `cooperate()` emite `cooperation` con `Estrategia <tipo>;` al inicio:
 * `teach` es enseñanza, `trade`/`tools` trueque y `site` ayuda en obra. `null` = no es un vínculo entre personas. */
export function claseVinculo(ev: Pick<ChronicleEvent, 'kind' | 'cause'>): ClaseVinculo | null {
  if (ev.kind === 'conflict' || ev.kind === 'learning') return ev.kind;
  if (ev.kind === 'meeting') return 'bond';
  if (ev.kind === 'care') return 'cooperate';
  if (ev.kind !== 'cooperation') return null;
  const estrategia = /^Estrategia (\w+);/.exec(ev.cause)?.[1];
  if (estrategia === 'trade' || estrategia === 'tools' || CAUSA_TRUEQUE_LOTES.test(ev.cause)) return 'trade';
  if (estrategia === 'teach') return 'learning';
  if (estrategia === 'site') return 'site';
  return ev.cause.startsWith(CAUSA_ACUERDO) ? 'agreement' : 'cooperate';
}

const tintBucket = (tint: string | undefined): string => chemicalColor(tint)?.replace(/[\da-f]/gi, c => Math.floor(parseInt(c, 16) / 4).toString(16)) ?? '';

/* ------------------------------------------------------------------ */
/* Tipos públicos                                                      */
/* ------------------------------------------------------------------ */

/** Capa de humedad o de alimento sobre el terreno; `none` no superpone nada. */
export type OverlayLayer = 'none' | 'moisture' | 'food';

/** Qué señaló el puntero: una persona, un animal o una tesela. */
export type Selection =
  | { kind: 'person'; id: string }
  | { kind: 'animal'; id: string }
  | { kind: 'tile'; x: number; y: number };

/** Selección que el paisaje comunica al resto del cliente. */
export type LandscapeSelection = Selection;

/** Aviso al elegir algo en el mapa. */
export type SelectHandler = (selection: LandscapeSelection) => void;
/** Un vínculo de confianza de la persona seleccionada: con quién, cuánto (0–1) y el color de la comunidad de ese otro. */
export interface VinculoMapa { id: string; peso: number; color: string }

/* ------------------------------------------------------------------ */
/* Constantes de arte                                                  */
/* ------------------------------------------------------------------ */

/** Píxeles de arte por tile: la resolución nativa del pixel-art. */
const ART = 16;
/** Lo que aún no llegó es niebla cálida y oscura, no un mar verde azulado. */
export const NIEBLA = '#3b4233';
/** Zoom (px CSS por casilla) desde el cual también se pintan los restos fríos de menos de `LOTE_MASA_RESUMEN_KG`. */
export const LOTE_DETALLE_ZOOM = 36;
/** Por debajo de este kilo, y con menos zoom que `LOTE_DETALLE_ZOOM`, el resto frío no se pinta (salvo la casilla elegida o Geología). */
export const LOTE_MASA_RESUMEN_KG = 1;
const CHUNK_ART_TILES = 8;
/** V24: rasters de 128×128 (64 KiB). Debe superar a los trozos visibles del nivel lejano (`FAR_CHUNK_CAP`): con menos, la LRU
 * expulsaba trozos aún visibles (lienzos de 0×0) y el bucle de dibujo moría al alejar. */
const TERRAIN_CACHE_LIMIT = 1100;
const SPRITE_CACHE_LIMIT = 320; // At most 1.875 MiB of 32 × 48 RGBA sprites.
/** Acercamiento máximo, en px CSS por tesela. */
export const MAX_ZOOM = 84;
/** Radio de acierto al tocar una persona, en tiles. */
const PERSON_HIT = 0.65;
const FOCUS_MS = 380;
/** Teselas que recorre un cuerpo entre dos medios pasos de su zancada (andar sereno, ligado a la distancia real). */
const STRIDE_TILES = .3;
const ANIMAL_STEP_TILES = .17;
/** Un destino ordenado se marca al instante y se retira al llegar o pasado este tiempo. */
const DESTINATION_MS = 12_000;
/** Ventana compuesta desde la caché: alineada a trozos de arte y con holgura para que arrastrar no la rehaga cada fotograma. */
const WINDOW_ALIGN = CHUNK_ART_TILES, WINDOW_MARGIN = 8;
/** Retraso mínimo antes de mostrar «cargando» (un instante no merece aviso) y vigencia máxima del aviso. */
const LOADING_DELAY_MS = 250, LOADING_MAX_MS = 6000;
/** V22: por debajo de estos px/tesela (zoom lejano) no se dibujan recortes, vaivenes ni sombras y el arbolado va en una capa estática. */
const FAR_ZOOM = 14;
const DETAIL_ZOOM = 48;
/** V36: como mucho tantos pasos técnicos con brasa, gota o chispas por fotograma, y sus puntos de progreso desde este zoom. */
const PRESUPUESTO_OFICIOS = 48;
const ZOOM_PROGRESO_OFICIO = 24;
/** Como mucho tantas líneas de caza humana por fotograma (multitudes). */
const PRESUPUESTO_CAZA = 24;
/** Color de la línea de acecho y de la ayuda en obra. */
export const ACECHO = '#c9783c', AYUDA_OBRA = 'rgba(169,196,106,.9)';
/**
 * V24 — nivel «mapa»: por debajo de estos px/tesela, o si el nivel lejano necesitaría más de `FAR_CHUNK_CAP` trozos de suelo
 * visibles, el suelo y el arbolado se vuelcan por bloques de `MAP_BLOCK` teselas y los cuerpos como puntos. V31: el bloque es
 * el nivel 1 de la cadena de mips del MISMO raster canónico (suelo + copas a 8 px/tesela), con sus propios mips; ya no se
 * reclasifica el suelo con un color por tesela (`coarseGround`, retirado).
 */
const MAP_ZOOM = 7;
/**
 * V24: el nivel cercano (escena a 16 px/tesela con vaivén, sombras y recortes, rehecha en cada fotograma en que algo se
 * mueve) solo si lo visible no pasa de tantas teselas (a 1080p, desde ≈ 18 px/tesela). Más allá, el lejano: el mismo
 * pixel-art (copas a escala 1) sin vaivén ni sombras. Así el coste cercano lo acota la pantalla y no el zoom.
 */
const NEAR_TILE_CAP = 6400;
/** Teselas de más por eje que puede tener la rejilla de cerca antes de recomponerla (≥ 2·WINDOW_MARGIN + 2·alineación). */
const NEAR_GRID_SLACK = 48;
const FAR_CHUNK_CAP = 900;
/** V31: px/tesela de un bloque del mapa = nivel 1 de la cadena de mips del trozo (16 → 8). */
const MAP_ART = ART / 2;
/** Bloques del mapa de 32×32 teselas (256×256 px): a 1080p y 4 px/tesela, ≈ 180 volcados por fotograma en vez de 2.000. */
const MAP_BLOCK = 32;
/** 256×256 RGBA con mips ≈ 341 KiB cada uno. Solo hay bloques donde la caché de teselas (640 trozos de 16×16) sabe algo. */
const MAP_CACHE_LIMIT = 256;
/** V31: piezas del mapa por trozo de 8×8 (suelo 16 KiB + copas ≤ 30 KiB): lo que cabe en la caché de teselas y algo más. */
const MAP_PIECE_LIMIT = 3072;
/** V31: sellos recordados de trozos fuera de la ventana (100 referencias cada uno). */
const SEAL_MEMORY_LIMIT = 8192;
/** V24: copas del nivel lejano por trozo de 8×8 (holgura para copas altas y anchas). V31: a escala 1 con su cadena de mips;
 *  los márgenes son pares (el nivel 1 cae en píxel entero dentro de un bloque del mapa). */
const CANOPY_PAD = { left: 16, right: 16, top: 44, bottom: 4 } as const;
const CANOPY_CACHE_LIMIT = 1100;
/**
 * V31: tope en bytes de los lienzos cacheados del terreno (suelo, copas, bloques del mapa y piezas por trozo, con sus mips):
 * capacidad de cada caché × el mayor lienzo que guarda. Solo se supera mientras lo VISIBLE no cabe en el tope nominal
 * (`BoundedCache.protect`), y vuelve a él en cuanto esa parte deja de verse.
 */
export const TERRAIN_CANVAS_BUDGET_BYTES = TERRAIN_CACHE_LIMIT * mipBytes(CHUNK_ART_TILES * ART, CHUNK_ART_TILES * ART)
  + CANOPY_CACHE_LIMIT * mipBytes(CHUNK_ART_TILES * ART + CANOPY_PAD.left + CANOPY_PAD.right, CHUNK_ART_TILES * ART + CANOPY_PAD.top + CANOPY_PAD.bottom)
  + MAP_CACHE_LIMIT * mipBytes(MAP_BLOCK * MAP_ART, MAP_BLOCK * MAP_ART)
  + MAP_PIECE_LIMIT * 4 * ((CHUNK_ART_TILES * ART / 2) ** 2 + (CHUNK_ART_TILES * ART + CANOPY_PAD.left + CANOPY_PAD.right) / 2 * (CHUNK_ART_TILES * ART + CANOPY_PAD.top + CANOPY_PAD.bottom) / 2);
/** V31: niebla anclada al mundo: la máscara cubre lo visible más este margen (≥ alcance del velo + 1), alineada a la rejilla. */
const FOG_MARGIN = 10, FOG_ALIGN = 32;
/** V24: horneado de suelo por fotograma (ms) cuando hay muchos trozos pendientes; el resto espera al siguiente fotograma. */
const BAKE_BUDGET_MS = 6;
/** V31: en el mapa no hay escena cercana que pintar; el fotograma cede más tiempo a hornear los trozos que faltan. */
const MAP_BAKE_BUDGET_MS = 10;
/** V24: hasta tantos trozos sucios se rehornean en el mismo `update` (un tick normal toca muy pocos). */
const BAKE_SYNC_CHUNKS = 24;
/** V24: ventana completa horneada de golpe (primer encuadre, pruebas) si no pasa de tantos trozos. */
const BAKE_SYNC_WINDOW = 320;
/** V24: sprites de persona por identidad + pose (32×32 RGBA = 4 KiB). */
const PERSON_SPRITE_LIMIT = 3072;
/** V23: sprites de lotes (32×36 RGBA ≈ 4,5 KiB cada uno). */
const LOTE_CACHE_LIMIT = 1024;
/** V23: lado de una página del motor en teselas (`Fotograma.paginas`: páginas 16×16). */
const PAGINA = 16;
/** V23: lo que dura el destello de una página que cambió de dueño (ms). */
const MIGRACION_DESTELLO_MS = 1500;
const PERSON_SPRITE = { w: 32, h: 32, ox: 16, oy: 22 } as const;
/** V33: ventana pedida en vivo por WS (la mayor que acepta `spatial.ts:normalizeViewport`): solo en modo vivo. */
export const LIVE_REQUEST_WINDOW = { w: 96, h: 64 } as const;
/** V33: límites de la ventana pedida a la cinta (modo DVR): cubre la vista real más un trozo de margen. La cota es
 * `CAMARA_CINTA_MAX`, la misma que validan el servidor y el lector. */
export const TAPE_REQUEST_LIMITS = { maxW: CAMARA_CINTA_MAX.ancho, maxH: CAMARA_CINTA_MAX.alto, maxArea: CAMARA_CINTA_MAX.area, marginTiles: 16, snap: 16 } as const;

/** V33: ventana de cinta que cubre el 100 % de la vista (`viewportWidthPx × viewportHeightPx` a `tileSizePx` px/tesela) más `marginTiles` por lado, alineada a bloques de `snap` y acotada a `maxW × maxH` / `maxArea`. Pura. */
export function computeTapeRequestWindow(centerX: number, centerY: number, viewportWidthPx: number, viewportHeightPx: number, tileSizePx: number): Viewport {
  const { maxW, maxH, maxArea, marginTiles, snap } = TAPE_REQUEST_LIMITS;
  const validTile = Number.isFinite(tileSizePx) && tileSizePx > 0;
  const visibleW = validTile && Number.isFinite(viewportWidthPx) && viewportWidthPx > 0 ? Math.ceil(viewportWidthPx / tileSizePx) : (validTile ? 0 : maxW);
  const visibleH = validTile && Number.isFinite(viewportHeightPx) && viewportHeightPx > 0 ? Math.ceil(viewportHeightPx / tileSizePx) : (validTile ? 0 : maxH);
  let w = Math.min(maxW, Math.max(snap, Math.ceil((visibleW + marginTiles * 2) / snap) * snap));
  let h = Math.min(maxH, Math.max(snap, Math.ceil((visibleH + marginTiles * 2) / snap) * snap));
  if (w * h > maxArea) {
    const scale = Math.sqrt(maxArea / (w * h));
    w = Math.max(snap, Math.floor((w * scale) / snap) * snap);
    h = Math.max(snap, Math.floor((h * scale) / snap) * snap);
    while (w * h > maxArea && (w > snap || h > snap)) {
      if (w >= h && w > snap) w -= snap; else if (h > snap) h -= snap; else break;
    }
  }
  const cx = Number.isFinite(centerX) ? centerX : 0, cy = Number.isFinite(centerY) ? centerY : 0;
  const x = Math.floor((cx - w / 2) / snap) * snap, y = Math.floor((cy - h / 2) / snap) * snap;
  return { x, y, width: w, height: h };
}
/** V22/V24: la animación de los salones modulares (humo, brasas) se re-pinta a esta cadencia, no en cada fotograma. */
const HALL_POSES_PER_SEC = 12;
const HALL_SLOT_LIMIT = 192;
/** Holgura (px de arte) alrededor de `structureExtent` para humo, chimeneas, bodega y contrafuertes del salón cacheado. */
const HALL_PAD = { x: 14, top: 30, bottom: 14 } as const;
/** Margen (teselas) de la rejilla espacial de cuerpos para `behind()`. */
const BODY_GRID_MARGIN = 6;

/* ------------------------------------------------------------------ */
/* Utilidades de color                                                 */
/* ------------------------------------------------------------------ */

interface RGB {
  r: number;
  g: number;
  b: number;
}

interface GroundMaterial extends FieldSample {
  soil: RGB; leaf: RGB; cover: number; moisture: number; traffic: number;
  /** Pigmentos locales; la humedad se aplica con el mismo interpolador que oscurece el suelo. */
  mat: { colores: RGB[]; fracciones: number[]; escarcha: number; calor: number; emision: RGB | null } | null;
  /** Versión de la paleta con que se calculó (una sustancia aprendida después rehace el material). */
  paleta: number;
}

/** El raster y su clave de caché observan los mismos cubos del estado recibido. */
const TERRAIN_SIG: Record<string, number> = { water: 1, soil: 2, meadow: 3, shelter: 4 };
const BIOME_SIG: Record<string, number> = { grassland: 1, forest: 2, desert: 3, mountain: 4, wetland: 5, ocean: 6 };
const FEATURE_SIG: Record<string, number> = { tree: 1, pine: 2, palm: 3, cactus: 4, reeds: 5, berries: 6, flowers: 7, rock: 8, clay: 9, stump: 10, spring: 11, pool: 12, none: 13 };
const PUDDLE_W3 = new Float32Array(9);
const PUDDLE_DEPR = new Float32Array(25);
const PUDDLE_GRID = new Float32Array(ART * ART);

function groundBucket(value: number): number { return Math.round(clamp01(value) * 12); }
function groundValue(value: number): number { return groundBucket(value) / 12; }

function rgb(r: number, g: number, b: number): RGB {
  return { r, g, b };
}

function css(c: RGB, a = 1): string {
  const r = Math.max(0, Math.min(255, Math.round(c.r)));
  const g = Math.max(0, Math.min(255, Math.round(c.g)));
  const b = Math.max(0, Math.min(255, Math.round(c.b)));
  return a >= 1 ? `rgb(${r},${g},${b})` : `rgba(${r},${g},${b},${a})`;
}

function mix(a: RGB, b: RGB, t: number): RGB {
  const k = Math.max(0, Math.min(1, t));
  return rgb(a.r + (b.r - a.r) * k, a.g + (b.g - a.g) * k, a.b + (b.b - a.b) * k);
}

const WHITE = rgb(255, 255, 255);
/** V23: color de la escarcha y del hielo sobre suelo o agua por debajo de la fusión. */
const ESCARCHA = rgb(226, 236, 242);
/** V23: humo y color de un lote cuya sustancia aún no tiene ficha (gris neutro de piedra). */
const HUMO = rgb(104, 100, 96);
const LOTE_SIN_FICHA: Rgb = [136, 128, 120];
const deRgb = (c: Rgb): RGB => rgb(c[0], c[1], c[2]);
const BLACK = rgb(0, 0, 0);

function lighten(c: RGB, t: number): RGB {
  return mix(c, WHITE, t);
}

function darken(c: RGB, t: number): RGB {
  return mix(c, BLACK, t);
}

const HEX6 = /^#?([0-9a-fA-F]{6})$/;
const HEX3 = /^#?([0-9a-fA-F]{3})$/;

/** Parseo defensivo: `person.color` viene de la red, nunca se confía a ciegas. */
function parseColor(input: string, fallback: RGB): RGB {
  const six = HEX6.exec(input);
  if (six) {
    const h = six[1];
    if (h !== undefined) {
      const n = Number.parseInt(h, 16);
      return rgb((n >> 16) & 255, (n >> 8) & 255, n & 255);
    }
  }
  const three = HEX3.exec(input);
  if (three) {
    const h = three[1];
    if (h !== undefined && h.length === 3) {
      const r = h.charAt(0);
      const g = h.charAt(1);
      const b = h.charAt(2);
      const n = Number.parseInt(`${r}${r}${g}${g}${b}${b}`, 16);
      return rgb((n >> 16) & 255, (n >> 8) & 255, n & 255);
    }
  }
  return fallback;
}

/* ------------------------------------------------------------------ */
/* Paleta                                                              */
/* ------------------------------------------------------------------ */

const P = {
  seaDeep: rgb(19, 62, 71),
  seaBand: rgb(24, 74, 83),
  waterDeep: rgb(28, 92, 112),
  water: rgb(36, 122, 134),
  waterShallow: rgb(74, 166, 160),
  waterGleam: rgb(176, 228, 214),

  sageLow: rgb(156, 182, 108),
  mossHigh: rgb(72, 122, 64),
  grassLight: rgb(196, 214, 134),
  grassDark: rgb(52, 92, 54),

  soil: rgb(172, 128, 84),
  soilDark: rgb(132, 94, 62),
  soilLight: rgb(198, 160, 112),

  sand: rgb(232, 211, 160),
  sandDark: rgb(208, 182, 132),

  shelterGround: rgb(184, 160, 124),
  hutGlow: rgb(238, 186, 108),

  trunk: rgb(74, 58, 44),
  trunkLight: rgb(96, 76, 56),
  canopyDark: rgb(46, 79, 53),
  canopyMid: rgb(74, 111, 66),
  canopyLight: rgb(122, 154, 92),
  canopySage: rgb(138, 158, 108),

  reed: rgb(112, 137, 88),
  reedLight: rgb(158, 178, 118),

  berryLeaf: rgb(70, 104, 62),
  berry: rgb(180, 62, 74),
  berryLight: rgb(214, 104, 106),

  stone: rgb(198, 188, 166),
  stoneShade: rgb(164, 150, 128),

  shadow: rgb(20, 34, 26),
  skin: rgb(226, 190, 158),
  hair: rgb(66, 50, 40),
  neutralCloth: rgb(138, 133, 118),

  amber: rgb(217, 146, 46),
  amberDeep: rgb(178, 112, 30),
  coral: rgb(226, 114, 91),
  coralDeep: rgb(186, 84, 68),

  paper: rgb(247, 242, 231),
  ink: rgb(46, 42, 34),
  rule: rgb(185, 173, 147),
} as const;

interface Tint {
  color: string;
  alpha: number;
}

const RAIN_TINT: Tint = { color: 'rgb(159,179,189)', alpha: 0.2 };

/** Fusiona dos listas ya ordenadas por `sortY`; a igualdad gana `first` (el orden estable de antes de V22). */
function mergeBySortY<T extends { sortY: number }>(first: readonly T[], second: readonly T[]): T[] {
  if (!second.length) return first as T[];
  const out = new Array<T>(first.length + second.length);
  let i = 0, j = 0, k = 0;
  while (i < first.length && j < second.length) out[k++] = second[j]!.sortY < first[i]!.sortY ? second[j++]! : first[i++]!;
  while (i < first.length) out[k++] = first[i++]!;
  while (j < second.length) out[k++] = second[j++]!;
  return out;
}

/** V23: uid del frente con que `FaunaVisible.persigue`/`huyeDe` nombran a alguien. Viaja en `CuerpoVisible.uid` (pedido
 * al integrador); sin él la línea de persecución o huida no se dibuja (no se adivina a quién). */
function uidVisible(v: { cuerpoVisto?: CuerpoVisible }): number | undefined {
  const uid = (v.cuerpoVisto as (CuerpoVisible & { uid?: unknown }) | undefined)?.uid;
  return typeof uid === 'number' && Number.isFinite(uid) ? uid : undefined;
}

/** Clave numérica de una celda (|coordenada| < 2^24): evita construir cadenas `x,y` en el camino caliente. */
function cellKey(x: number, y: number): number { return (x + 16777216) * 33554432 + (y + 16777216); }

/** V24: misma tesela por valor (un fotograma completo de la cinta trae objetos nuevos aunque nada haya cambiado). */
function sameTile(a: Tile, b: Tile): boolean {
  const ka = Object.keys(a), kb = Object.keys(b);
  if (ka.length !== kb.length) return false;
  const ra = a as unknown as Record<string, unknown>, rb = b as unknown as Record<string, unknown>;
  for (const key of ka) if (ra[key] !== rb[key] && !(key === 'mat' && mismaMat(a.mat, b.mat))) return false;
  return true;
}

function sameRefs(a: readonly unknown[], b: readonly unknown[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}

function formKey(form: TreeForm | null | undefined): string { return form ? `${form.kind}:${form.variant}:${form.height}:${form.width}:${form.foliage}` : ''; }

/** `#rrggbb` → [r, g, b] (las capas del catálogo son constantes; un color raro cae a gris). */
function hexRgb(hex: string): [number, number, number] {
  const m = /^#([\da-f]{6})$/i.exec(hex); const n = m ? Number.parseInt(m[1]!, 16) : 0x808080;
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

function clamp01(v: number): number {
  return Number.isFinite(v) ? clamp(v, 0, 1) : 0;
}

/** Texto que viene del servidor: se dibuja con fillText (nunca innerHTML) y se acota. */
function sanitizeLabel(raw: string, max: number): string {
  // eslint-disable-next-line no-control-regex
  const clean = raw.replace(/[\u0000-\u001F\u007F-\u009F]/g, ' ').replace(/\s+/g, ' ').trim();
  if (clean.length === 0) return '—';
  return clean.length > max ? `${clean.slice(0, max - 1)}…` : clean;
}

/* ------------------------------------------------------------------ */
/* Primitivas de pixel-art (bordes duros, sin antialias)               */
/* ------------------------------------------------------------------ */

function px(g: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, color: string): void {
  if (w <= 0 || h <= 0) return;
  g.fillStyle = color;
  g.fillRect(Math.round(x), Math.round(y), Math.round(w), Math.round(h));
}

/** Elipse rellena por scanlines: cada píxel de arte queda entero, sin suavizado. */
function ellipse(
  g: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  rx: number,
  ry: number,
  color: string,
): void {
  if (rx <= 0 || ry <= 0) return;
  g.fillStyle = color;
  const y0 = Math.floor(cy - ry);
  const y1 = Math.ceil(cy + ry);
  for (let y = y0; y < y1; y++) {
    const dy = (y + 0.5 - cy) / ry;
    if (dy * dy >= 1) continue;
    const half = rx * Math.sqrt(1 - dy * dy);
    const x0 = Math.round(cx - half);
    const x1 = Math.round(cx + half);
    if (x1 > x0) g.fillRect(x0, y, x1 - x0, 1);
  }
}

/* ------------------------------------------------------------------ */
/* Estructuras internas                                                */
/* ------------------------------------------------------------------ */

interface Camera {
  x: number;
  y: number;
  zoom: number;
}

interface RenderPerson {
  view: PersonView;
  x: number;
  y: number;
  moving: boolean;
  seed: number;
  /** Teselas recorridas: la fase de la zancada sale de la distancia, no del reloj. */
  stride: number;
}
interface RenderAnimal { view: AnimalView; x: number; y: number; moving: boolean; left: boolean; stride: number; }
interface ViewBounds { x0: number; x1: number; y0: number; y1: number; }

/** V22: decoración por tesela que se anima (ondas, destellos, cañas), precalculada una vez por cambio de rejilla/vista. */
interface AnimatedTile { kind: 0 | 1 | 2; tile: Tile; x: number; y: number; }
/** V22: todo lo que `drawScene` deriva SOLO de la rejilla, las estructuras y la ventana visible (no del reloj ni de los cuerpos). */
interface SceneProps {
  key: string;
  visibleTiles: number;
  animated: AnimatedTile[];
  /** Árboles + cabañas + fauna antigua, ya ordenados por `sortY` (orden estable de inserción por teselas). */
  sprites: Sprite[];
  /** Solo árboles y cabañas (lo que va a la capa estática en zoom lejano). */
  props: Sprite[];
  fauna: Sprite[];
}
interface HallSlot { canvas: HTMLCanvasElement; sig: string; pose: number; left: number; top: number; }
/** Contadores de reconstrucción de cachés y de trabajo que el nivel de detalle evitó. */
export interface PerfCounters {
  dvrMode: boolean; farLod: boolean; lod: LodTier;
  personSpriteBuilds: number; personSprites: number; terrainBakes: number; canopyChunkBuilds: number; mapChunkBuilds: number;
  windowComposes: number; tilePatches: number; farFrames: number; bodiesDrawn: number;
  structuredTileBuilds: number; scenePropsBuilds: number; canopyBuilds: number; canopyBlits: number;
  hallBuilds: number; hallBlits: number; sceneBuilds: number;
  bodyGridBuilds: number; behindQueries: number; behindCandidateTests: number; behindSkipped: number;
  gridRevision: number; spritesSorted: number;
}

const enum SpriteKind {
  Tree = 0,
  Person = 2,
  Fauna = 3,
  Animal = 4,
  Structure = 5,
  Lote = 6,
  Reparacion = 7,
}

interface Sprite {
  kind: SpriteKind;
  sortY: number;
  ax: number;
  ay: number;
  seed: number;
  size: number;
  person: RenderPerson | null;
  feature?: Tile['feature'];
  tile?: Tile;
  animal?: RenderAnimal;
  structure?: StructureView;
  structureLayer?: StructureLayer;
  /** V36: celda `faseObra.reparando`; su caballete se ordena a la profundidad de esa celda. */
  reparacion?: { x: number; y: number };
  tree?: TreeForm;
  lote?: LoteVisible;
  figuraLote?: FiguraLote;
}

/** Fotogramas, backend detectado y volumen visible. El tiempo es de envío a CPU, no un temporizador de GPU. */
export interface RenderDiagnostics {
  fps: number; frameMs: number; backend: 'webgl2' | 'canvas2d-cached'; gpuStatus: GpuStatus; gpuLabel?: string;
  visibleTiles: number; drawCalls: number; cacheBuilds: number; cacheEntries: number; cacheBytes: number;
  textureUploads: number; gpuTextureBytes: number;
  terrainBuilds: number; spriteBuilds: number;
  visibleAnimals: number; visibleStructures: number;
  bodyCutaways: number;
  effects: { water: number; vegetation: number; rain: number; events: number; shadows: number };
  effectBudget: typeof VISUAL_BUDGET;
}

type GroundCoverage = Uint32Array | null;
/** V31: `mips[i]` = nivel i+1 de la cadena (64, 32 … 1 px por lado), promediado al hornear; nunca se rehace por zoom. */
interface GroundChunk extends TerrainRaster { signature: number; stamp: number; paletteVersion: number; coverage: GroundCoverage; mips: HTMLCanvasElement[]; }
/** V24: copas de un trozo (nivel lejano). `canvas` nulo = trozo sin árboles ni cabañas. V31: a escala 1 + su cadena de mips. */
interface CanopyChunk { sig: string; stamp: number; structureRevision: number; canvas: HTMLCanvasElement | null; mips: HTMLCanvasElement[]; }
/** V31: suelo + copas de un bloque de `MAP_BLOCK` teselas a `MAP_ART` px/tesela (nivel 1 de los trozos) + su cadena de mips. */
interface MapChunk { signature: string; canvas: HTMLCanvasElement; mips: HTMLCanvasElement[]; x: number; y: number; }
/** V31: milisegundos de horneado que quedan en este fotograma (solo cuenta hornear, no volcar). */
interface BakeBudget { left: number }
/** V31: nivel 1 del suelo (64×64) y de las copas (80×88) de un trozo, con los sellos con que se copiaron. */
interface MapPiece { groundStamp: number; paletteVersion: number; canopyStamp: number; structureRevision: number; ground: HTMLCanvasElement | null; canopy: HTMLCanvasElement | null; }
/** Nivel de detalle: escena cercana, pixel-art lejano o bloques de mapa. */
export type LodTier = 'near' | 'far' | 'map';
interface LayerImage { canvas: HTMLCanvasElement; ctx: CanvasRenderingContext2D; data: ImageData; key: string; x: number; y: number; w: number; h: number; }
/** V24: con más teselas parcheadas que esto entre dos fotogramas, la imagen de capas se rehace entera. */
const LAYER_DIRTY_LIMIT = 8192;

interface PointerState {
  x: number;
  y: number;
  startX: number;
  startY: number;
  startedAt: number;
  moved: boolean;
}

/* ------------------------------------------------------------------ */
/* Landscape                                                           */
/* ------------------------------------------------------------------ */

/**
 * Pinta el mapa de calor (T033) sobre el lienzo de escena, que ya está trasladado
 * al origen del mundo: una tesela ocupa `ART` px en ese sistema. Con `capa === null`
 * no emite ninguna orden de dibujo.
 */
export function pintarCalor(g: CanvasRenderingContext2D, tiles: readonly Tile[], capa: Capa | null, rango?: RangoCalor | null): void {
  if (!capa || tiles.length === 0) return;
  const previo = g.fillStyle;
  dibujarCalor(g, tiles, capa, { x0: 0, y0: 0, tileSize: ART, scale: 1 }, 0.55, rango);
  g.fillStyle = previo;
}

/**
 * Lienzo del mundo: terreno cacheado, cuerpos interpolados y capas.
 * Pinta snapshots del servidor; no avanza la simulación.
 */
export class Landscape {
  private readonly canvas: HTMLCanvasElement;
  private readonly ctx: CanvasRenderingContext2D;
  private readonly onSelect: SelectHandler;
  private readonly labels = document.createElement('canvas');
  private readonly labelCtx: CanvasRenderingContext2D;
  private readonly phaseLayer = document.createElement('div');
  private readonly rainLayer = document.createElement('div');

  /** T036(a): en modo observador no se instancia GpuTerrain; el dibujado cae al Canvas 2D cacheado. */
  private readonly gpu: GpuTerrain | null;
  private readonly terrainCache = new BoundedCache<GroundChunk>(TERRAIN_CACHE_LIMIT, (chunk, key) => {
    this.gpu?.drop(key); chunk.canvas.width = chunk.canvas.height = 0;
    for (const mip of chunk.mips) mip.width = mip.height = 0;
    chunk.mips = [];
  });
  private readonly groundStamp = Object.assign(document.createElement('canvas'), { width: ART, height: ART });
  private readonly groundStampContext = this.groundStamp.getContext('2d')!;
  private readonly groundPixels = this.groundStampContext.createImageData(ART, ART);
  private groundMaterials = new WeakMap<Tile, GroundMaterial>();
  private biomeFractions = new WeakMap<Tile, number>();
  private treeForms = new WeakMap<Tile, TreeForm>();
  private spriteBytes = 0;
  private readonly spriteCache = new BoundedCache<HTMLCanvasElement>(SPRITE_CACHE_LIMIT, canvas => { this.spriteBytes -= canvas.width * canvas.height * 4; canvas.width = canvas.height = 0; });
  private chunks: GroundChunk[] = [];
  private cacheBuilds = 0;
  // Banco de fenotipos acotado e independiente: árboles y edificios no expulsan a las manadas.
  private readonly animalCache = new BoundedCache<HTMLCanvasElement>(2048, canvas => { this.spriteBytes -= canvas.width * canvas.height * 4; canvas.width = canvas.height = 0; });
  private spriteBuilds = 0;
  private frameMs = 0;
  private fps = 0;
  private fpsAt = 0;
  private fpsFrames = 0;
  private visibleTiles = 0;
  private visibleAnimals = 0;
  private visibleStructures = 0;
  private bodyCutaways = 0;
  private drawCalls = 0;
  private sceneRevision = 0;
  private dvrMode = false;
  /** V33: época/generación DVR vigente (0 por defecto; sube en cortes). Solo teselas con este sello y el tick actual son vigentes en cinta. */
  private dvrEpoch = 0;
  /** V33: posiciones de `curr.tiles` vigentes en cinta (lo recién llegado del tick actual, incluido lo acarreado por delta). */
  private dvrLiveKeys: ReadonlySet<number> | null = null;
  /** V33: `(tick, epoca)` ya podado de la rejilla; evita repodar en cada fotograma del mismo instante. */
  private dvrPrunedKey = '';
  /** V33: rectángulo vigente en cinta cuando `world.tiles` lo cubre entero: estar dentro basta, sin `Set` de posiciones. */
  private dvrLiveRect: { x: number; y: number; w: number; h: number } | null = null;
  /** V33: último rectángulo ya podado y última referencia `world.tiles` podada (salto O(1) si la ventana no cambió). */
  private dvrPrunedRect: { x: number; y: number; w: number; h: number } | null = null;
  private dvrPrunedTilesRef: readonly Tile[] | null = null;
  /** V24-1C: la cinta avisa si está reproduciendo; en pausa el batido de trabajo también se apaga. */
  private dvrPlaying = true;
  /** Hueco hasta el próximo fotograma de la cinta, solo si es corto (Paseo). 0 = el deslizamiento medido. */
  private dvrHoldMs = 0;
  private gridRevision = 0;
  private gridTilesRef: readonly Tile[] | null = null;
  private bakedSeed: number | undefined;
  private gridOriginX = 0;
  private gridOriginY = 0;
  private structuresRef: readonly StructureView[] | undefined | null = null;
  private structureRevision = 0;
  private footprintRevision = 0;
  private structuredTiles = new Set<number>();
  private sceneProps: SceneProps | null = null;
  private staticPropsCanvas: HTMLCanvasElement | null = null;
  private staticPropsOwner: SceneProps | null = null;
  private readonly hallSlots = new Map<string, HallSlot>();
  private readonly hallSigs = new WeakMap<object, string>();
  private bodyHead = new Int32Array(0);
  private bodyNext = new Int32Array(0);
  /** Sello de contenido por trozo de 8×8 (`cx:cy`): sube cuando cambia una de sus teselas o de su borde de 1 tesela. */
  private readonly chunkStamp = new Map<string, number>();
  private fogMask: HTMLCanvasElement | null = null;
  private readonly obraRasters = new WeakMap<object, Map<string, HTMLCanvasElement>>();
  private fogKey = '';
  private fogImage: ImageData | null = null;
  private fogDist: Uint8Array | null = null;
  private edgeStamp: HTMLCanvasElement | null = null;
  private edgeCut: ImageData | null = null;
  private edgeVeil: ImageData | null = null;
  /** Teselas (con borde) con las que se selló cada trozo de la ventana: una ventana nueva solo re-sella lo que cambió. */
  private chunkRefs = new Map<string, (Tile | undefined)[]>();
  private windowChunkKeys: string[] = [];
  /** Trozos de una recomposición de cámara cuya firma aún no se miró: se reparte entre fotogramas. */
  private pendingPrep: { cx: number; cy: number }[] | null = null;
  private stampCounter = 0;
  /** Sube si cambia algo que `SceneProps` deriva de la rejilla (árboles, cabañas, agua, rasgos), no con cada tesela. */
  private propsRevision = 0;
  /** Sube con cada parche de teselas (capas de datos del nivel lejano). */
  private tileRevision = 0;
  private readonly canopyCache = new BoundedCache<CanopyChunk>(CANOPY_CACHE_LIMIT, chunk => { if (chunk.canvas) chunk.canvas.width = chunk.canvas.height = 0; for (const mip of chunk.mips) mip.width = mip.height = 0; chunk.mips = []; });
  private readonly mapCache = new BoundedCache<MapChunk>(MAP_CACHE_LIMIT, chunk => { chunk.canvas.width = chunk.canvas.height = 0; for (const mip of chunk.mips) mip.width = mip.height = 0; chunk.mips = []; });
  /** V31: sello y teselas de los trozos que salieron de la ventana (para reconocerlos iguales al volver). */
  private readonly sealMemory = new BoundedCache<{ refs: (Tile | undefined)[]; stamp: number }>(SEAL_MEMORY_LIMIT, () => {});
  private readonly mapPieces = new BoundedCache<MapPiece>(MAP_PIECE_LIMIT, piece => { for (const c of [piece.ground, piece.canopy]) if (c) c.width = c.height = 0; piece.ground = piece.canopy = null; });
  /** V31: queda suelo (o bloque del mapa) por hornear en lo visible: hasta entonces ahí se ve niebla, nunca otra paleta. */
  private bakePending = false;
  /** V31: la última copa pedida esperó al presupuesto del fotograma. */
  private canopyDeferred = false;
  /** V31: claves que cada caché de lienzos protege ahora (lo que se ve): el recorte por bytes no las toca. */
  private readonly shielded: { terrain: ReadonlySet<string> | null; canopy: ReadonlySet<string> | null; map: ReadonlySet<string> | null } = { terrain: null, canopy: null, map: null };
  /** V31: tope de bytes de los lienzos del terreno (las pruebas lo bajan para ejercitar el recorte). */
  private canvasBudgetBytes = TERRAIN_CANVAS_BUDGET_BYTES;
  private trimMark = '';
  /** V31: el último recorte por bytes no pudo bajar del tope (todo lo que queda se ve): la firma incluye entonces lo protegido. */
  private trimOver = false;
  /**
   * V31: presupuesto de trabajo del fotograma en curso (ms), compartido por la recomposición/firma de la ventana, el
   * horneado de suelo y copas, las copias de piezas y la composición de bloques del mapa. `null` fuera de `frame`.
   */
  private frameBudget: BakeBudget | null = null;
  /** V31: trozos de arte (`cx:cy`) cuyas teselas pudo cambiar la caché (alta, cambio o expulsión); `'all'` tras vaciarla. */
  private cacheChanges: Set<string> | 'all' | null = null;
  private unsubscribeCache: (() => void) | null = null;
  /** V31: sube cuando cambia lo que se conoce de la caché (la niebla se rehace con él, igual que firmas y rasters). */
  private knowledgeRevision = 0;
  private personSprites: BoundedCache<HTMLCanvasElement> | null = null;
  private spriteHits = 0; private spriteDirect = 0; private spriteFresh = 0;
  private communityColors = new Map<string, string>();
  private readonly layerImages: Record<'data' | 'legacy', LayerImage | null> = { data: null, legacy: null };
  private heatImage: { canvas: HTMLCanvasElement; ctx: CanvasRenderingContext2D; key: string; x: number; y: number; w: number; h: number } | null = null;
  /** Teselas parcheadas desde el último fotograma lejano (para las imágenes de capas); se vacía en cada fotograma. */
  private layerDirty: Tile[] = [];
  private reportedWindow: Viewport | null = null;
  private frameStamp = 0;
  private perf: PerfCounters = { dvrMode: false, farLod: false, lod: 'near', personSpriteBuilds: 0, personSprites: 0, terrainBakes: 0, canopyChunkBuilds: 0, mapChunkBuilds: 0,
    windowComposes: 0, tilePatches: 0, farFrames: 0, bodiesDrawn: 0, structuredTileBuilds: 0, scenePropsBuilds: 0, canopyBuilds: 0, canopyBlits: 0, hallBuilds: 0, hallBlits: 0, sceneBuilds: 0, bodyGridBuilds: 0, behindQueries: 0, behindCandidateTests: 0, behindSkipped: 0, gridRevision: 0, spritesSorted: 0 };
  /** V20: semilla del mundo para la geología latente (veta de hierro/cal/sal) horneada en el suelo. */
  private worldSeed: number | undefined;
  private sceneKey = '';
  /** Identidad de la rejilla retenida. Si no cambia, un paneo no vuelve a pintar la escena. */
  private ambientKey = '';
  private eventAccents: EventAccent[] = [];
  private effects = { water: 0, vegetation: 0, rain: 0, events: 0, shadows: 0 };
  /** V36: señales de paso técnico pintadas en este fotograma (tope `PRESUPUESTO_OFICIOS`) y celdas con calor del fotograma. */
  private senalesOficio = 0;
  private celdasConCalor: { lotes: readonly LoteVisible[]; celdas: Set<number> } | null = null;
  private actionActive = false;
  private lighting = { shadowX: 4, shadowY: 3, shadowAlpha: .14 };
  private craftVisuals = new Map<string, CraftVisual>();
  private carriedProducts = new Map<string, Capability | 'material'>();
  private secondaryProducts = new Map<string, Capability | 'material'>();
  private carriedWater = new Map<string, boolean>();
  /** Escena completa por frame, también a resolución de arte. */
  private scene: HTMLCanvasElement;
  private sceneCtx: CanvasRenderingContext2D;

  private prev: WorldView | null = null;
  private curr: WorldView | null = null;
  private currAt = 0;
  private interval = 500;
  /** V18: cadencia real del servidor, trayectorias visuales de personas y animales, luz/lluvia suavizadas. */
  private readonly cadence = new CadenceEstimator();
  private readonly peopleMotion = new MotionTracker(this.cadence);
  private readonly animalMotion = new MotionTracker(this.cadence);
  private readonly atmosphere = new AtmosphereSmoother();
  /** V18 capa 1.5: colchón de 3–6 s de fotogramas recibidos; los cuerpos se reproducen A→B dentro de él. */
  private readonly playback = new PlaybackBuffer<WorldView>();
  /** Reloj de muestreo de los cuerpos en este fotograma (`playback.visualMs`). */
  private motionClock = 0;
  /** V18: caché espacial del cliente (la posee `game.ts`). Sin ella el paisaje se comporta como antes. */
  private tileCache: ClientTileCache | null = null;
  /** Ventana (en teselas) que el servidor envió; la cuadrícula puede ser mayor si se compuso desde la caché. */
  private serverWindow: { x: number; y: number; w: number; h: number } | null = null;
  private viewCoverage = 1;
  private coverageAt = 0;
  private cameraMovedAt = 0;
  private loadingSince = 0;
  private loadingAlpha = 0;
  private destination: { x: number; y: number; id: string; bornAt: number } | null = null;

  private worldW = 0;
  private worldH = 0;
  private originX = 0;
  private originY = 0;
  private reportedViewport = '';
  private followedId: string | null = null;
  private home: { x: number; y: number } | null = null;
  /** M10: regiones que el servidor simula en la ventana recibida (null = no lo dijo). */
  private vivas: Set<string> | null = null;
  private vivasKey = '';
  /** V23: color y densidad de las sustancias vistas (los ids son estables en un mundo). */
  private readonly paleta = new PaletaSustancias();
  /** V26: primera fertilidad recibida por tesela (base de la capa «Agotamiento») y densidades de cinta. */
  private readonly fertilidadInicial = new Map<number, number>();
  private readonly densidadPorChunk = new Map<number, number>();
  private readonly conoceSustancia = (id: number): boolean => this.paleta.conoce(id);
  private readonly colorSustancia = (id: number): Rgb | undefined => this.paleta.color(id);
  private readonly atomosSustancia = (id: number): readonly number[] => this.paleta.atomos(id);
  private mundoV23: string | undefined;
  /** V23: aire de las páginas visibles (clave «px,py») y dueño de cada página; null = la vista no lo trae. */
  private aire: Map<number, AireVisible> | null = null;
  private aireKey = '';
  private reparto: Map<number, number> | null = null;
  private repartoKey = '';
  private readonly coloresHilo = new Map<number, string>();
  /** Páginas que cambiaron de dueño y cuándo (ms de `performance.now`): destello de la migración en la capa «Hilos». */
  private readonly migraciones = new Map<number, number>();
  private readonly loteCache = new BoundedCache<HTMLCanvasElement>(LOTE_CACHE_LIMIT, canvas => { canvas.width = canvas.height = 0; });
  private lotesDeEscena?: { world: WorldView; key: string; sprites: Sprite[] };
  private grid: (Tile | undefined)[] = [];
  /** V31: 1 = la celda de `grid` es la tesela vigente del servidor; 0 = copia de la caché (o vacía): se actualiza al instante con ella. */
  private gridServer = new Uint8Array(0);
  private prevPeople = new Map<string, PersonView>();
  private lastProjection: WorldView | null = null;
  private readonly tapeStructureWindows = new Map<string, { structures: readonly StructureView[]; blueprints: WorldView['blueprints'] }>();
  private prevAnimals = new Map<string, AnimalView>();
  private followedKind: 'person' | 'animal' = 'person';
  private groundBaked = false;
  /** Celdas conocidas de la rejilla. */
  private gridCount = 0;

  private cam: Camera = { x: 0, y: 0, zoom: 24 };
  private minZoom = 8;
  private graphicsSettings: GraphicsSettings = { ...PRESET_SETTINGS.equilibrado };
  private activeLayers: ReadonlySet<MapLayerId> = new Set();
  private focusFrom: Camera | null = null;
  private focusTo: { x: number; y: number } | null = null;
  private focusStart = 0;

  private layer: OverlayLayer = 'none';
  private capaCalor: Capa | null = null;
  private rangoCalor: RangoCalor | null = null;
  private rangoCalorKey = '';
  private selection: LandscapeSelection | null = null;
  private revelarCubiertaSeleccion = true;
  private pickMode: 'ground' | 'inspect' = 'ground';
  private pendingTarget: { x: number; y: number } | null = null;
  private vinculos: { origen: string; aristas: readonly VinculoMapa[] } | null = null;

  private dpr = 1;
  private cssW = 0;
  private cssH = 0;
  // Se decide una vez por instancia. Manda `options.modo`; si no viene, `decidirModo()`.
  // Se asigna en el constructor: el inicializador de campo aún no ve `options`.
  private readonly modo: Modo;
  private readonly cutArchive: boolean;
  private lastFrameAt = 0;

  private pointers = new Map<number, PointerState>();
  private pinchDist = 0;
  private pinchZoom = 0;
  private suppressClick = false;

  private raf = 0;
  private destroyed = false;
  private reduceMotion = false;
  private readonly motionQuery: MediaQueryList | null;
  private readonly resizeObserver: ResizeObserver | null;
  private warnedVersion = false;

  private readonly onPointerDown = (e: PointerEvent): void => this.handlePointerDown(e);
  private readonly onPointerMove = (e: PointerEvent): void => this.handlePointerMove(e);
  private readonly onPointerUp = (e: PointerEvent): void => this.handlePointerUp(e);
  private readonly onWheel = (e: WheelEvent): void => this.handleWheel(e);
  private readonly onKeyDown = (e: KeyboardEvent): void => this.handleKeyDown(e);
  private readonly onWindowResize = (): void => this.resize();
  private readonly onMotionChange = (e: MediaQueryListEvent): void => {
    this.reduceMotion = this.cutArchive || e.matches;
  };

  /** Prepara el lienzo 2D, el terreno WebGL salvo en modo observador, y el bucle de pintado. */
  constructor(canvas: HTMLCanvasElement, onSelect: SelectHandler, private readonly onViewport?: (viewport: Viewport) => void, private readonly onManualCamera?: () => void, options: { allowSoftwareWebGL?: boolean; modo?: 'completo' | 'observador'; cutArchive?: boolean } = {}) {
    this.canvas = canvas;
    this.onSelect = onSelect;
    this.modo = options.modo ?? decidirModo();
    this.cutArchive = !!options.cutArchive;

    const ctx = canvas.getContext('2d', { alpha: true });
    if (!ctx) throw new Error('Landscape: este navegador no expone un contexto 2D.');
    this.ctx = ctx;

    this.gpu = this.modo === 'observador' ? null : new GpuTerrain(canvas, options.allowSoftwareWebGL);
    // La multiplicación ocurre después de componer el navegador: teñir solo una capa 2D
    // transparente aclararía el terreno WebGL de noche. Las etiquetas quedan encima.
    for (const layer of [this.phaseLayer, this.rainLayer]) {
      layer.dataset.landscapeLayer = 'atmosphere'; layer.setAttribute('aria-hidden', 'true');
      layer.style.cssText = 'position:absolute;inset:0;pointer-events:none;mix-blend-mode:multiply;opacity:0;z-index:1';
    }
    this.labels.dataset.landscapeLayer = 'labels'; this.labels.setAttribute('aria-hidden', 'true');
    this.labels.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;pointer-events:none;z-index:2';
    canvas.after(this.phaseLayer, this.rainLayer, this.labels);
    const labelCtx = this.labels.getContext('2d');
    if (!labelCtx) throw new Error('Landscape: no se pudo crear el lienzo de etiquetas.');
    this.labelCtx = labelCtx;

    this.scene = document.createElement('canvas');
    const sc = this.scene.getContext('2d');
    if (!sc) throw new Error('Landscape: no se pudo crear el lienzo de escena.');
    this.sceneCtx = sc;

    canvas.style.touchAction = 'none';
    canvas.style.cursor = 'grab';
    canvas.tabIndex = 0;
    canvas.setAttribute('role', 'img');
    canvas.setAttribute(
      'aria-label',
      `${this.cutArchive ? 'Corte guardado del mundo' : 'Mundo vivo'}. Arrastra o usa las flechas para recorrer, más y menos para acercar, Inicio para volver. También puedes seleccionar habitantes y fauna desde el panel Población.`,
    );

    this.motionQuery =
      typeof window.matchMedia === 'function' ? window.matchMedia('(prefers-reduced-motion: reduce)') : null;
    this.reduceMotion = this.cutArchive || (this.motionQuery?.matches ?? false);
    if (this.motionQuery) {
      this.motionQuery.addEventListener('change', this.onMotionChange);
    }

    canvas.addEventListener('pointerdown', this.onPointerDown);
    canvas.addEventListener('pointermove', this.onPointerMove);
    canvas.addEventListener('pointerup', this.onPointerUp);
    canvas.addEventListener('pointercancel', this.onPointerUp);
    canvas.addEventListener('wheel', this.onWheel, { passive: false });
    canvas.addEventListener('keydown', this.onKeyDown);
    window.addEventListener('resize', this.onWindowResize);

    this.resizeObserver =
      typeof ResizeObserver === 'function'
        ? new ResizeObserver(() => {
            this.resize();
          })
        : null;
    this.resizeObserver?.observe(canvas);

    this.resize();
    this.raf = requestAnimationFrame((t) => this.frame(t));
  }

  /* ---------------------------------------------------------------- */
  /* API pública                                                      */
  /* ---------------------------------------------------------------- */

  /**
   * Recibe un snapshot del servidor. Guarda el anterior para interpolar. V24: `changedTiles` (de la cinta delta) dice qué
   * teselas cambiaron; sin él se compara por valor. Solo se re-sellan y rehornean los trozos de 8×8 afectados.
   */
  update(world: WorldView, changedTiles?: readonly Tile[], discontinuity = false): void {
    if (this.destroyed) return;

    if (world.version !== PROTOCOL_VERSION && !this.warnedVersion) {
      this.warnedVersion = true;
      console.warn(
        `Landscape: versión de protocolo ${world.version}, esperada ${PROTOCOL_VERSION}. Se dibuja igualmente.`,
      );
    }
    const now = performance.now();
    const previous = this.curr;
    const first = previous === null;
    const cut = previous !== null && (this.cutArchive || discontinuity
      || world.tick < previous.tick || world.instanceId !== previous.instanceId);
    if (cut) {
      // Un salto puede llegar como delta. La cadena ya entrega el fotograma completo y
      // solo sus teselas pueden iniciar la caché del nuevo tramo.
      this.clearCut();
      this.tileCache?.clear();
      this.tileCache?.ingest(world.tiles, world.tick, this.dvrEpoch);
      changedTiles = undefined;
    }
    const resubmitted = this.lastProjection === world; // el mismo objeto otra vez: su contenido pudo mutarse en sitio
    const projected = this.keepTapeStructures(world);
    this.lastProjection = world;
    // Un eco de cámara (misma `sequence`) no es un paso del servidor: no mide cadencia.
    if (!this.cutArchive) {
      this.cadence.observe(world.sequence, world.tick, now);
      this.interval = this.cadence.tickIntervalMs;
      // V22: el DVR ya entrega los fotogramas a su ritmo exacto. Los cuerpos interpolan sin el colchón V18.
      if (this.dvrMode) {
        if (!this.reduceMotion) {
          this.peopleMotion.ingest(world.people, now); this.animalMotion.ingest(world.animals ?? [], now);
          if (this.dvrHoldMs > 0) { this.peopleMotion.prolongar(this.dvrHoldMs, now); this.animalMotion.prolongar(this.dvrHoldMs, now); }
        }
      }
      else this.playback.push(world, world.sequence, world.tick, now);
    }

    // A new camera window at the same tick must not restart body interpolation.
    if (!this.curr || this.curr.tick !== world.tick) {
      this.prevPeople.clear();
      this.prevAnimals.clear();
      if (this.curr && world.tick > this.curr.tick) {
        for (const p of this.curr.people) this.prevPeople.set(p.id, p);
        for (const a of this.curr.animals ?? []) this.prevAnimals.set(a.id, a);
      }
      this.prev = this.curr && world.tick > this.curr.tick ? this.curr : null;
      this.currAt = now;
    }
    const newAccents = newEventAccents(this.curr, world, now);
    this.eventAccents = [...this.eventAccents.filter(event => now - event.bornAt < EVENT_LIFETIME_MS), ...newAccents].slice(-VISUAL_BUDGET.events);
    this.curr = projected;
    this.worldSeed = world.geologyKey;
    this.vivas = world.regionesVivas ? new Set(world.regionesVivas) : null;
    this.vivasKey = world.regionesVivas ? world.regionesVivas.join(';') : '';
    this.craftVisuals.clear();
    const forgedByOwner = new Map<string, ForgedItem[]>();
    for (const item of world.technology?.items ?? []) {
      const group = forgedByOwner.get(item.ownerId);
      if (group) group.push(item); else forgedByOwner.set(item.ownerId, [item]);
    }
    for (const person of world.people) this.craftVisuals.set(person.id, personCraftVisual(person, forgedByOwner.get(person.id)));
    this.carriedProducts.clear();
    this.secondaryProducts.clear();
    this.carriedWater.clear();
    for (const item of world.technology?.items ?? []) {
      if (item.mass <= 0) continue;
      const w = (item as { water?: { quanta?: number } }).water;
      if (w && typeof w.quanta === 'number' && w.quanta > 0) {
        this.carriedWater.set(item.ownerId, true);
      }
      const dominant = (Object.entries(item.capacities) as [Capability,number][]).sort((a,b)=>b[1]-a[1])[0];
      if (!dominant) continue;
      const cap: Capability | 'material' = dominant[1] > .08 ? dominant[0] : 'material';
      if (!this.carriedProducts.has(item.ownerId)) {
        this.carriedProducts.set(item.ownerId, cap);
      } else if (!this.secondaryProducts.has(item.ownerId) && this.carriedProducts.get(item.ownerId) !== cap) {
        this.secondaryProducts.set(item.ownerId, cap);
      }
    }
    this.communityColors.clear();
    for (const community of world.communities ?? []) this.communityColors.set(community.id, community.color);
    this.ingestV23(world, this.fertilidadInicial.size ? changedTiles ?? world.tiles : world.tiles);
    this.sceneRevision++;
    this.syncStructures(projected);

    this.serverWindow = { x: world.originX ?? 0, y: world.originY ?? 0, w: Math.max(0, Math.floor(world.width)), h: Math.max(0, Math.floor(world.height)) };
    // V33: en cinta, lo que la rejilla guardaba de otro tick/época se retira antes de parchear/componer/hornear.
    if (this.dvrMode && !cut) this.pruneStaleDvrGrid(projected);
    else if (this.dvrMode) {
      this.noteDvrLiveFrame(projected);
      const rect = this.dvrRectOf(projected);
      this.dvrPrunedKey = `${world.tick}:${this.dvrEpoch}:${rect.x}:${rect.y}:${rect.w}:${rect.h}`;
      this.dvrPrunedRect = rect;
      this.dvrPrunedTilesRef = projected.tiles;
    }
    // La cámara pudo moverse mientras el servidor terminaba el paso: si su ventana ya no cubre lo que se ve,
    // se compone con la caché (verdad fresca encima) en vez de dejar el hueco hasta el siguiente estado.
    const view = !first && !this.cutArchive && this.tileCache ? this.visibleBounds() : null;
    // V24: si la rejilla ya cubre la cámara y la ventana del servidor, un tick solo parchea sus teselas (antes cada tick
    // recomponía/rehorneaba la ventana entera: al alejar, decenas de miles de teselas 6 veces por segundo).
    if (!first && !resubmitted && this.canPatch(world, view)) this.patchTiles(changedTiles ?? world.tiles, changedTiles === undefined, world.tiles);
    else if (view && !this.windowCovers(this.serverWindow, view)) this.composeWindow(view, world.tiles);
    else if (this.rebuildGrid(world, resubmitted)) {
      if (first) this.fitWorld();
      const budget = this.tileCache && !this.cutArchive ? BAKE_BUDGET_MS : undefined;
      this.bakeGround(resubmitted, budget);
    }
  }

  /** Las obras ya leídas siguen visibles fuera del recorte si la cinta conserva el mismo fotograma. */
  private keepTapeStructures(world: WorldView): WorldView {
    const previous = this.lastProjection;
    if (!this.dvrMode || !world.structures || !previous?.structures || previous.tick !== world.tick) {
      this.tapeStructureWindows.clear();
      return world;
    }
    const key = (frame: WorldView): string => `${frame.originX ?? 0}:${frame.originY ?? 0}:${frame.width}:${frame.height}`;
    const windows = this.tapeStructureWindows;
    if (windows.size === 0) windows.set(key(previous), { structures: previous.structures, blueprints: previous.blueprints });
    const current = key(world);
    windows.delete(current);
    windows.set(current, { structures: world.structures, blueprints: world.blueprints });
    if (windows.size > 4) windows.delete(windows.keys().next().value!);
    if (windows.size === 1) return world;

    const structures = new Map(world.structures.map(s => [s.id, s]));
    for (const window of windows.values()) for (const structure of window.structures) {
      if (!structures.has(structure.id)) structures.set(structure.id, structure);
    }
    if (structures.size === world.structures.length) return world;
    const blueprints = new Map(world.blueprints?.map(blueprint => [blueprint.id, blueprint]));
    for (const window of windows.values()) for (const blueprint of window.blueprints ?? []) {
      if (!blueprints.has(blueprint.id)) blueprints.set(blueprint.id, blueprint);
    }
    return { ...world, structures: [...structures.values()], ...(blueprints.size ? { blueprints: [...blueprints.values()] } : {}) };
  }

  /** Un corte reemplaza la escena completa, incluida la información que una vista continua puede heredar. */
  private clearCut(): void {
    // V33: un corte vacía caché y rasters pero mantiene la época del reproductor: `game.ts` sigue
    // pasando `epoca = 0` hasta que `setDvrEpoch` fije otra; subirla aquí desajustaría los sellos.
    this.dvrLiveKeys = null;
    this.dvrLiveRect = null;
    this.dvrPrunedKey = '';
    this.dvrPrunedRect = null;
    this.dvrPrunedTilesRef = null;
    this.curr = this.prev = null;
    this.lastProjection = null;
    this.tapeStructureWindows.clear();
    this.eventAccents = [];
    this.playback.clear(); this.peopleMotion.clear(); this.animalMotion.clear();
    this.atmosphere.reset();

    this.paleta.clear(); this.aire = null; this.aireKey = '';
    this.reparto = null; this.repartoKey = ''; this.migraciones.clear(); this.loteCache.clear(); this.lotesDeEscena = undefined;
    this.fertilidadInicial.clear(); this.densidadPorChunk.clear();

    this.sceneKey = ''; this.ambientKey = ''; this.fogKey = '';
    this.sceneProps = null; this.staticPropsOwner = null;
    this.spriteCache.clear(); this.animalCache.clear(); this.personSprites?.clear(); this.hallSlots.clear();
    this.layerImages.data = this.layerImages.legacy = null; this.heatImage = null; this.layerDirty = [];
    this.terrainCache.clear(); this.canopyCache.clear(); this.mapCache.clear(); this.mapPieces.clear();
    this.chunks = []; this.groundBaked = false; this.gridTilesRef = null;
    this.chunkRefs.clear(); this.chunkStamp.clear(); this.sealMemory.clear(); this.windowChunkKeys = []; this.pendingPrep = null;
  }

  /** Una orden directa se presenta sobre el estado más reciente. */
  flushPlayback(): void { this.playback.flushToLatest(); }

  /** El reproductor avisa cuánto falta para el fotograma siguiente. Más de 8 s no se estira: el terreno espera. */
  setDvrHold(ms: number): void { this.dvrHoldMs = Number.isFinite(ms) && ms > 0 && ms <= 8_000 ? ms : 0; }

  /** V33: fija la época/generación DVR vigente. Al cambiar, lo horneado con otro sello deja de valer. */
  setDvrEpoch(epoca: number): void {
    if (!Number.isFinite(epoca)) return;
    const next = Math.floor(epoca);
    if (next === this.dvrEpoch) return;
    this.dvrEpoch = next;
    this.dvrPrunedKey = '';
    this.dvrPrunedRect = null;
    this.dvrPrunedTilesRef = null;
    this.invalidateDvrTerrain();
  }

  /** V33: con ventanas de cinta de hasta 320×240 la caché de teselas necesita ≥ 1024 trozos para no expulsar lo visible. */
  private ensureDvrCacheCapacity(): void {
    this.tileCache?.ensureCapacity(1024);
  }

  /** V33: invalida firmas, rasters, copas, piezas, bloques y niebla que leían teselas ya no vigentes en cinta. */
  private invalidateDvrTerrain(): void {
    this.knowledgeRevision++;
    this.cacheChanges = 'all';
    this.fogKey = '';
    this.sealMemory.clear();
    this.sceneKey = '';
  }

  /** V33: tesela de caché vigente en cinta solo si su sello es `(epoca, tick)` actual; en vivo, la última conocida. */
  private coherentCacheTile(x: number, y: number): Tile | undefined {
    const cache = this.tileCache;
    if (!cache) return undefined;
    if (!this.dvrMode) return cache.peek(x, y);
    const curr = this.curr;
    if (!curr) return undefined;
    const stamp = cache.peekStamp(x, y);
    return stamp && stamp.tick === curr.tick && stamp.epoca === this.dvrEpoch ? stamp.tile : undefined;
  }

  /**
   * `true` cuando el reproductor de cinta conduce la reproducción. El colchón de fotogramas se puentea
   * (el ritmo ya es regular), pero el movimiento sigue interpolando entre ticks consecutivos.
   */
  setDvrMode(active: boolean): void {
    if (this.dvrMode === active) { if (active) this.ensureDvrCacheCapacity(); return; }
    this.dvrMode = active; this.perf.dvrMode = active;
    if (active) { this.dvrPlaying = true; this.ensureDvrCacheCapacity(); this.dvrPrunedKey = ''; this.dvrPrunedRect = null; this.dvrPrunedTilesRef = null; if (this.curr) this.noteDvrLiveFrame(this.curr); }
    this.playback.clear(); this.peopleMotion.clear(); this.animalMotion.clear();
    this.tapeStructureWindows.clear();
    // V33: la ventana pedida en un modo no vale en el otro (96×64 en vivo frente a la visible real en cinta).
    this.reportedWindow = null; this.reportedViewport = '';
    if (!active && this.lastProjection && this.curr !== this.lastProjection) {
      this.curr = this.lastProjection;
      this.syncStructures(this.curr);
    }
    this.sceneKey = '';
    if (active && this.curr && !this.reduceMotion) { const now = performance.now(); this.peopleMotion.ingest(this.curr.people, now); this.animalMotion.ingest(this.curr.animals ?? [], now); }
  }

  /** V24-1C: la cinta avisa si está reproduciendo (`game.ts` lo cablea al estado del reproductor). */
  setDvrPlaying(playing: boolean): void { this.dvrPlaying = playing; }

  /** V22: contadores internos (pruebas y diagnóstico): cuántas veces se rehízo cada caché y cuánto trabajo evitó el LOD. */
  getPerfCounters(): PerfCounters {
    return { ...this.perf, dvrMode: this.dvrMode, farLod: this.lodTier() !== 'near', lod: this.lodTier(), gridRevision: this.gridRevision, personSprites: this.personSprites?.size ?? 0 };
  }

  /** V18: la caché espacial del cliente (null la desactiva). */
  setTileCache(cache: ClientTileCache | null): void {
    if (cache === this.tileCache) return;
    this.unsubscribeCache?.(); this.unsubscribeCache = null;
    this.tileCache = cache;
    // V31: lo que la caché aprende, cambia u olvida invalida —por la misma vía que un parche de teselas— las firmas, los
    // rasters, las copas, las piezas y bloques del mapa y la niebla de los trozos que leían esas teselas (borde incluido).
    if (cache) this.unsubscribeCache = cache.subscribe(change => this.noteCacheChange(change));
    if (this.dvrMode) this.ensureDvrCacheCapacity();
    this.cacheChanges = 'all'; this.knowledgeRevision++;
    this.refreshCachedCells(this.originX, this.originY, this.originX + this.worldW, this.originY + this.worldH);
  }

  /**
   * V31: vuelve a leer de la caché las celdas de la rejilla (en `[x0, x1) × [y0, y1)`, coordenadas del mundo) que NO son la
   * verdad vigente del servidor: una copia cambiada se sustituye y una expulsada se retira. Las teselas que el servidor manda
   * ahora (dentro de su ventana) no se tocan: mandan sobre la caché.
   */
  private refreshCachedCells(x0: number, y0: number, x1: number, y1: number): boolean {
    const cache = this.tileCache, w = this.worldW, h = this.worldH;
    if (!cache || !w || !h || this.grid.length !== w * h) return false;
    const sw = this.serverWindow;
    let changed = false;
    for (let y = Math.max(y0, this.originY); y < Math.min(y1, this.originY + h); y++) {
      const row = (y - this.originY) * w - this.originX;
      const live = !!sw && y >= sw.y && y < sw.y + sw.h;
      for (let x = Math.max(x0, this.originX); x < Math.min(x1, this.originX + w); x++) {
        const i = row + x;
        if (this.gridServer[i] && live && x >= sw!.x && x < sw!.x + sw!.w) continue;
        if (this.dvrMode && this.dvrIsLive(x, y)) continue;
        const fresh = this.dvrMode ? this.coherentCacheTile(x, y) : cache.peek(x, y), old = this.grid[i];
        if (fresh === old) continue;
        this.grid[i] = fresh; this.gridServer[i] = 0;
        if (!old) this.gridCount++; else if (!fresh) this.gridCount--;
        changed = true;
      }
    }
    if (changed) { this.gridRevision++; this.sceneKey = ''; }
    return changed;
  }

  /** V33: rectángulo que declara el fotograma de cinta (`originX/originY/width/height`). */
  private dvrRectOf(world: WorldView): { x: number; y: number; w: number; h: number } {
    return { x: Math.floor(world.originX ?? 0), y: Math.floor(world.originY ?? 0), w: Math.max(0, Math.floor(world.width)), h: Math.max(0, Math.floor(world.height)) };
  }

  /** V33: ¿sigue vigente `(x, y)` en cinta? Rectángulo completo O(1); caso parcial, el `Set` del fotograma. */
  private dvrIsLive(x: number, y: number): boolean {
    if (this.dvrLiveKeys) return this.dvrLiveKeys.has(cellKey(x, y));
    const r = this.dvrLiveRect;
    return !!r && x >= r.x && x < r.x + r.w && y >= r.y && y < r.y + r.h;
  }

  /** V33: anota lo vigente del fotograma sin `Set` cuando `tiles` cubre el rectángulo entero. */
  private noteDvrLiveFrame(world: WorldView): void {
    const rect = this.dvrRectOf(world);
    this.dvrLiveRect = rect;
    if (rect.w > 0 && rect.h > 0 && world.tiles.length === rect.w * rect.h) this.dvrLiveKeys = null;
    else this.dvrLiveKeys = new Set(world.tiles.map(t => cellKey(Math.floor(t.x), Math.floor(t.y))));
  }

  /**
   * V33: en cinta, al cambiar `(tick, epoca)` las celdas de rejilla que no están en `world.tiles` ni tienen sello
   * cacheado vigente dejan de ser terreno actual: se retiran (niebla hasta que el fotograma las cubra) y sus trozos
   * horneados se invalidan, sin dejar cuadrados de 16×16 de otro instante.
   */
  private pruneStaleDvrGrid(world: WorldView): void {
    if (!this.dvrMode) return;
    const rect = this.dvrRectOf(world);
    const frameKey = `${world.tick}:${this.dvrEpoch}:${rect.x}:${rect.y}:${rect.w}:${rect.h}`;
    // O(1): el mismo fotograma ya se podó; se comprueba antes de crear ningún `Set` ni recorrer la rejilla.
    if (frameKey === this.dvrPrunedKey && world.tiles === this.dvrPrunedTilesRef) return;
    const isFullRect = rect.w > 0 && rect.h > 0 && world.tiles.length === rect.w * rect.h;
    const prevRect = this.dvrPrunedRect;
    const rectUnchanged = !!prevRect && prevRect.x === rect.x && prevRect.y === rect.y && prevRect.w === rect.w && prevRect.h === rect.h;
    // O(1) por tick delta: la ventana no cambió y la rejilla ya está podada a ella; no hay celda fuera que retirar.
    if (rectUnchanged && isFullRect) {
      this.dvrPrunedKey = frameKey;
      this.dvrPrunedTilesRef = world.tiles;
      this.dvrPrunedRect = rect;
      this.dvrLiveRect = rect;
      this.dvrLiveKeys = null;
      return;
    }
    // O(1): mismo `(tick, epoca, rectángulo)` ya podado, antes de crear ningún `Set`.
    if (frameKey === this.dvrPrunedKey) return;
    // Fotograma distinto que sí hay que podar: lo vigente se anota una sola vez (sin `Set` si cubre el rectángulo).
    this.dvrLiveRect = rect;
    if (isFullRect) this.dvrLiveKeys = null;
    else if (world.tiles !== this.dvrPrunedTilesRef || !this.dvrLiveKeys)
      this.dvrLiveKeys = new Set(world.tiles.map(t => cellKey(Math.floor(t.x), Math.floor(t.y))));
    this.dvrPrunedKey = frameKey;
    this.dvrPrunedRect = rect;
    this.dvrPrunedTilesRef = world.tiles;
    const w = this.worldW, h = this.worldH;
    if (!w || !h || this.grid.length !== w * h) return;
    const cache = this.tileCache;
    const dirty = new Set<string>();
    const touched = new Set<string>();
    let changed = false;
    for (let ly = 0; ly < h; ly++) for (let lx = 0; lx < w; lx++) {
      const i = ly * w + lx, tile = this.grid[i];
      if (!tile) continue;
      const x = this.originX + lx, y = this.originY + ly;
      if (this.dvrIsLive(x, y)) continue;
      const stamp = cache?.peekStamp(x, y);
      if (stamp && stamp.tick === world.tick && stamp.epoca === this.dvrEpoch) {
        if (stamp.tile !== tile) {
          this.grid[i] = stamp.tile; this.gridServer[i] = 0; changed = true;
          for (let cy = Math.floor((y - 1) / CHUNK_ART_TILES); cy <= Math.floor((y + 1) / CHUNK_ART_TILES); cy++)
            for (let cx = Math.floor((x - 1) / CHUNK_ART_TILES); cx <= Math.floor((x + 1) / CHUNK_ART_TILES); cx++) touched.add(`${cx}:${cy}`);
        }
        continue;
      }
      this.grid[i] = undefined; this.gridServer[i] = 0; this.gridCount--; changed = true;
      for (let cy = Math.floor((y - 1) / CHUNK_ART_TILES); cy <= Math.floor((y + 1) / CHUNK_ART_TILES); cy++)
        for (let cx = Math.floor((x - 1) / CHUNK_ART_TILES); cx <= Math.floor((x + 1) / CHUNK_ART_TILES); cx++) dirty.add(`${cx}:${cy}`);
    }
    if (!changed) return;
    this.gridRevision++; this.propsRevision++; this.tileRevision++; this.sceneKey = ''; this.fogKey = '';
    for (const chunkKey of dirty) {
      if (!this.chunkRefs.has(chunkKey)) continue;
      const sep = chunkKey.indexOf(':'), x0 = Number(chunkKey.slice(0, sep)) * CHUNK_ART_TILES, y0 = Number(chunkKey.slice(sep + 1)) * CHUNK_ART_TILES;
      this.chunkRefs.set(chunkKey, this.chunkTileRefs(x0, y0));
      this.chunkStamp.set(chunkKey, ++this.stampCounter);
      this.terrainCache.delete(chunkKey); this.canopyCache.delete(chunkKey); this.mapPieces.delete(chunkKey);
      this.refreshChunkForms(x0, y0);
    }
    // Solo se anotan los trozos que perdieron (dirty) o recibieron (touched) celda; nunca `'all'` por tick.
    const noted = new Set<string>([...dirty, ...touched]);
    if (noted.size && this.cacheChanges !== 'all') {
      const set: Set<string> = this.cacheChanges ?? new Set<string>();
      for (const key of noted) set.add(key);
      this.cacheChanges = set;
    }
    // Un bloque del mapa que contenía teselas retiradas tampoco conserva su composición vieja.
    if (dirty.size) this.mapCache.clear();
  }

  /** V31: anota los trozos de arte que leen el trozo `change` de la caché (con el borde de 1 tesela de su firma). */
  private noteCacheChange(change: { cx: number; cy: number } | null): void {
    if (this.destroyed) return;
    this.knowledgeRevision++; // la niebla (lo que se conoce) se rehace
    // La rejilla compuesta guarda COPIAS de la caché fuera de lo que el servidor manda ahora: lo que la caché cambia o expulsa
    // se actualiza (o se retira) en ellas al instante, antes de volver a firmar los trozos que las leen y sus bordes.
    if (change) this.refreshCachedCells(change.cx * TILE_CACHE_CHUNK, change.cy * TILE_CACHE_CHUNK, (change.cx + 1) * TILE_CACHE_CHUNK, (change.cy + 1) * TILE_CACHE_CHUNK);
    else this.refreshCachedCells(this.originX, this.originY, this.originX + this.worldW, this.originY + this.worldH);
    if (!change || this.cacheChanges === 'all') { this.cacheChanges = 'all'; return; }
    const set: Set<string> = this.cacheChanges ?? new Set<string>();
    this.cacheChanges = set;
    const x0 = change.cx * TILE_CACHE_CHUNK - 1, x1 = (change.cx + 1) * TILE_CACHE_CHUNK, y0 = change.cy * TILE_CACHE_CHUNK - 1, y1 = (change.cy + 1) * TILE_CACHE_CHUNK;
    for (let cy = Math.floor(y0 / CHUNK_ART_TILES); cy <= Math.floor(y1 / CHUNK_ART_TILES); cy++)
      for (let cx = Math.floor(x0 / CHUNK_ART_TILES); cx <= Math.floor(x1 / CHUNK_ART_TILES); cx++) set.add(`${cx}:${cy}`);
  }

  /**
   * V31: aplica los cambios anotados de la caché. Cada trozo afectado de la ventana se vuelve a firmar con la fuente anclada
   * al mundo; si sus teselas (borde incluido) ya no son las mismas, recibe un sello nuevo y con él caducan su raster, su
   * cadena de mips, sus copas, sus piezas y los bloques del mapa que lo contienen. Los sellos recordados de esos trozos se
   * olvidan (se vuelven a firmar al regresar) y la niebla se rehace. Coste: los trozos tocados, no la ventana.
   */
  private applyCacheChanges(): void {
    const changes = this.cacheChanges;
    if (!changes) return;
    this.cacheChanges = null;
    if (changes === 'all') this.sealMemory.clear(); else for (const key of changes) this.sealMemory.delete(key);
    if (!this.groundBaked || this.worldW === 0) return;
    let restamped = false, formsChanged = false;
    // V31: volver a firmar un trozo es trabajo diferible: se cobra al presupuesto del fotograma y, agotado (o a 0), el resto
    // queda anotado para el siguiente (`bakePending` lo mantiene vivo).
    const budget = this.frameBudget, start = performance.now();
    const todo = changes === 'all' ? [...this.chunkRefs.keys()] : [...changes];
    for (let n = 0; n < todo.length; n++) {
      const key = todo[n]!;
      if (budget && (budget.left <= 0 || performance.now() - start >= budget.left)) {
        const rest: Set<string> = this.cacheChanges ?? new Set<string>();
        for (let m = n; m < todo.length; m++) rest.add(todo[m]!);
        this.cacheChanges = rest;
        break;
      }
      const previous = this.chunkRefs.get(key);
      if (!previous) continue; // fuera de la ventana: se firma al entrar
      const sep = key.indexOf(':'), x0 = Number(key.slice(0, sep)) * CHUNK_ART_TILES, y0 = Number(key.slice(sep + 1)) * CHUNK_ART_TILES;
      const next = this.chunkTileRefs(x0, y0);
      if (sameRefs(previous, next)) continue;
      this.chunkRefs.set(key, next);
      this.chunkStamp.set(key, ++this.stampCounter);
      // V33: un delta legítimo conserva su raster hasta que `bakeGround` lo rehornee y sustituya (como V31);
      // solo `pruneStaleDvrGrid` (celdas retiradas) y `clearCut` (todo) borran rasters en cinta.
      if (this.refreshChunkForms(x0, y0)) formsChanged = true;
      restamped = true;
    }
    if (restamped) { this.propsRevision++; this.tileRevision++; this.sceneKey = ''; }
    if (formsChanged) this.propsRevision++;
  }

  /** V18: marca al instante a dónde se ordenó ir (antes de que el servidor aplique la orden en su siguiente paso). */
  markDestination(position: { x: number; y: number } | null, personId = ''): void {
    this.destination = position ? { x: position.x, y: position.y, id: personId, bornAt: performance.now() } : null;
  }

  /**
   * Centra la cámara en una coordenada del mundo (en tiles). `offsetX` (V34, px de pantalla, por defecto 0) desplaza el
   * encuadre para que el objetivo quede en el centro del área visible y no del lienzo entero (un cajón abierto tapa parte).
   * Con 0 la cuenta es exactamente la de siempre.
   */
  focus(x: number, y: number, offsetX = 0): void {
    if (this.destroyed) return;
    const corrimiento = offsetX !== 0 && Number.isFinite(offsetX) ? offsetX / this.cam.zoom : 0;
    const tx = clamp(corrimiento === 0 ? x + 0.5 : x + 0.5 - corrimiento, -9_999_950, 9_999_950);
    const ty = clamp(y + 0.5, -9_999_950, 9_999_950);
    if (this.reduceMotion) {
      this.cam.x = tx;
      this.cam.y = ty;
      this.focusTo = null;
      this.clampCamera();
      return;
    }
    this.focusFrom = { ...this.cam };
    this.focusTo = { x: tx, y: ty };
    this.focusStart = performance.now();
  }

  /** delta en «pasos»: +1 acerca un escalón (×1.18), −1 aleja uno. */
  zoom(delta: number): void {
    if (this.destroyed || !Number.isFinite(delta)) return;
    this.focusTo = null;
    this.setZoom(this.cam.zoom * Math.pow(1.18, delta), this.cssW / 2, this.cssH / 2);
  }

  /** Preferencias de dibujo. No muta el mundo; invalida cachés para que cada ajuste valga ya. */
  setGraphicsSettings(settings: GraphicsSettings): void {
    this.graphicsSettings = sanitizeGraphicsSettings(settings);
    this.sceneKey = ''; this.ambientKey = ''; this.staticPropsOwner = null;
    this.spriteCache.clear(); this.hallSlots.clear();
    this.phaseLayer.style.opacity = '0'; this.rainLayer.style.opacity = '0';
    this.resize();
  }

  /** Capas del catálogo de mapa activas. Apaga la superposición y el calor, e invalida la escena. */
  setActiveLayers(layers: ReadonlySet<MapLayerId>): void {
    this.activeLayers = new Set([...layers].filter(isMapLayerId));
    this.layer = 'none'; this.capaCalor = null; this.sceneKey = '';
  }

  /** Superpone humedad o alimento; `none` la quita. */
  setOverlay(layer: OverlayLayer): void { this.setLayer(layer); }
  /** Enciende el mapa de calor de recursos, o lo apaga con `null`. */
  setHeatMode(capa: Capa | null): void { this.setCapaCalor(capa); }
  /** Deja de seguir a un cuerpo y centra esa tesela. */
  focusTile(x: number, y: number, offsetX = 0): void {
    if (!Number.isFinite(x) || !Number.isFinite(y)) return;
    this.follow(null); this.focus(x, y, offsetX);
  }
  /** Rectángulo del mundo visible ahora, en teselas. */
  getViewportBounds(): { minX: number; minY: number; maxX: number; maxY: number } {
    const halfW = this.cssW / this.cam.zoom / 2, halfH = this.cssH / this.cam.zoom / 2;
    return { minX: this.cam.x - halfW, minY: this.cam.y - halfH, maxX: this.cam.x + halfW, maxY: this.cam.y + halfH };
  }

  /** Capa de datos superpuesta (`moisture`, `food` o `none`). */
  setLayer(layer: OverlayLayer): void {
    this.layer = layer;
  }

  /** Mapa de calor de recursos (T033). `null` lo apaga. Invalida la escena cacheada. M10: `rango` estira la
   * rampa entre el mínimo y el máximo realmente recibidos (la leyenda muestra esos valores). */
  setCapaCalor(capa: Capa | null, rango: RangoCalor | null = null): void {
    const key = rango ? `${rango.min}:${rango.max}` : '';
    if (this.capaCalor === capa && this.rangoCalorKey === key) return;
    this.capaCalor = capa; this.rangoCalor = rango; this.rangoCalorKey = key;
    this.sceneKey = '';
  }

  /** Capa de calor activa, o `null` si está apagada. */
  capaDeCalor(): Capa | null { return this.capaCalor; }

  /** La cámara sigue a esa persona o animal; `null` suelta el seguimiento. */
  follow(id: string | null, kind: 'person' | 'animal' = 'person'): void { this.followedId = id; this.followedKind = kind; }

  /** Marca geográfica de una orden aún no aplicada por el servidor. */
  setPendingTarget(position: { x: number; y: number } | null): void { this.pendingTarget = position; }
  /** Aristas de confianza de `origen` que se dibujan mientras siga seleccionado; sin aristas no se dibuja nada. */
  setVinculos(origen: string | null, aristas: readonly VinculoMapa[] = []): void { this.vinculos = origen && aristas.length ? { origen, aristas } : null; }

  /** Copia del encuadre actual: centro en teselas y zoom. */
  camera(): { x: number; y: number; zoom: number } { return { ...this.cam }; }

  /** Las órdenes conservan el blanco geográfico. Solo la inspección explícita sigue una copa hasta su raíz. */
  setPickMode(mode: 'ground' | 'inspect'): void { this.pickMode = mode; }

  /** V31: bytes de los lienzos de las cuatro cachés del terreno (nivel 0 + mips), medidos sobre los lienzos vivos. */
  private terrainCanvasBytes(): number {
    let bytes = 0;
    const add = (canvas: HTMLCanvasElement | null | undefined): void => { if (canvas) bytes += canvas.width * canvas.height * 4; };
    for (const [, chunk] of this.terrainCache.entries()) { add(chunk.canvas); for (const mip of chunk.mips) add(mip); }
    for (const [, entry] of this.canopyCache.entries()) { add(entry.canvas); for (const mip of entry.mips) add(mip); }
    for (const [, block] of this.mapCache.entries()) { add(block.canvas); for (const mip of block.mips) add(mip); }
    for (const [, piece] of this.mapPieces.entries()) { add(piece.ground); add(piece.canopy); }
    return bytes;
  }

  /**
   * V31: recorte ACTIVO por bytes. Las cuatro cachés de lienzos se acotan por número de entradas, pero lo visible puede
   * superarlas (se protege): si los bytes vivos pasan del tope, se expulsa lo MENOS reciente que no se ve (piezas, copas,
   * bloques y suelo, por ese orden) hasta cabir. Lo visible nunca se expulsa, aunque por sí solo no quepa.
   */
  private trimCanvasBytes(): void {
    // Con trabajo en curso (bloques a medio componer) lo que se expulsa habría que volver a hornear: se recorta al converger.
    if (this.bakePending || this.pendingPrep?.length) return;
    const c = this.perf;
    // Con el tope superado, el conjunto protegido también es parte de la firma: si la cámara deja de ver un bloque sin que
    // cambien los tamaños ni los contadores, ese bloque pasa a ser expulsable y hay que recortar.
    const signature = (): string => `${c.terrainBakes}:${c.canopyChunkBuilds}:${c.mapChunkBuilds}:${this.terrainCache.size}:${this.canopyCache.size}:${this.mapCache.size}:${this.mapPieces.size}:${this.canvasBudgetBytes}`
      + (this.trimOver ? `|${[...(this.shielded.terrain ?? [])].join(',')}/${[...(this.shielded.canopy ?? [])].join(',')}/${[...(this.shielded.map ?? [])].join(',')}/${this.chunks.map(chunk => chunk.key).join(',')}` : '');
    if (signature() === this.trimMark) return;
    let bytes = this.terrainCanvasBytes();
    this.trimOver = bytes > this.canvasBudgetBytes;
    if (this.trimOver) {
      const size = (...canvases: (HTMLCanvasElement | null | undefined)[]): number => { let n = 0; for (const canvas of canvases) if (canvas) n += canvas.width * canvas.height * 4; return n; };
      const drawn = new Set(this.chunks.map(chunk => chunk.key));
      const sweep = <T>(cache: BoundedCache<T>, keep: (key: string) => boolean, weight: (value: T) => number): void => {
        for (const [key, value] of [...cache.entries()]) {
          if (bytes <= this.canvasBudgetBytes) return;
          if (keep(key)) continue;
          bytes -= weight(value); cache.delete(key);
        }
      };
      sweep(this.mapPieces, () => false, piece => size(piece.ground, piece.canopy));
      sweep(this.canopyCache, key => !!this.shielded.canopy?.has(key), entry => size(entry.canvas, ...entry.mips));
      sweep(this.mapCache, key => !!this.shielded.map?.has(key), block => size(block.canvas, ...block.mips));
      sweep(this.terrainCache, key => !!this.shielded.terrain?.has(key) || drawn.has(key), chunk => size(chunk.canvas, ...chunk.mips));
      this.trimOver = bytes > this.canvasBudgetBytes;
    }
    this.trimMark = signature();
  }

  /** Tiempo de envío a CPU, cadencia real del RAF y backend detectado; no es un temporizador de GPU. */
  getDiagnostics(): RenderDiagnostics {
    return { fps: this.fps, frameMs: this.frameMs, backend: this.gpu?.active ? 'webgl2' : 'canvas2d-cached', gpuStatus: this.gpu?.status ?? 'unavailable', gpuLabel: this.gpu?.label || undefined,
      visibleTiles: this.visibleTiles, drawCalls: this.drawCalls + (this.gpu?.drawCalls ?? 0), cacheBuilds: this.cacheBuilds + this.spriteBuilds,
      // V31: los bytes reales de los cuatro lienzos cacheados del terreno (suelo, copas, bloques del mapa y piezas por trozo,
      // cada uno con su cadena de mips) más los sprites; la textura de GPU lleva su propia cuenta.
      cacheEntries: this.terrainCache.size + this.canopyCache.size + this.mapCache.size + this.mapPieces.size + this.spriteCache.size + this.animalCache.size,
      cacheBytes: this.terrainCanvasBytes() + this.spriteBytes,
      textureUploads: this.gpu?.uploads ?? 0, gpuTextureBytes: this.gpu?.textureBytes ?? 0, terrainBuilds: this.cacheBuilds, spriteBuilds: this.spriteBuilds, visibleAnimals: this.visibleAnimals, visibleStructures: this.visibleStructures,
      bodyCutaways: this.bodyCutaways, effects: { ...this.effects }, effectBudget: VISUAL_BUDGET };
  }

  /** Extra pequeño: permite que la barra lateral resalte a quien se elige en una tarjeta. */
  fit(): void { this.initialCamera = null; this.fitWorld(); }

  /** Recentra la cámara (centro en teselas) con el zoom de encuadre de siempre: lo que se hace al descubrir que la cámara
   * guardada era de otro mundo y no hay una persona S a la vista a la que encuadrar. */
  recenter(x: number, y: number): void {
    if (!Number.isFinite(x) || !Number.isFinite(y)) return;
    this.recomputeMinZoom();
    this.initialCamera = null;
    this.cam.zoom = Math.max(this.minZoom, this.cssW < 600 ? 24 : 32);
    this.cam.x = x; this.cam.y = y;
    this.clampCamera();
  }

  /** M3: última posición conocida de S (en cuadro, o la que trajo su ficha a demanda). `fit()` y la tecla
   * Inicio vuelven a ella aunque S no esté en `people`, que llega recortado a la cámara. */
  setHome(position: { x: number; y: number } | null): void {
    this.home = position && Number.isFinite(position.x) && Number.isFinite(position.y) ? { x: position.x, y: position.y } : null;
  }

  /** Selecciona persona, animal o tesela. Con cubierta revelada se abre el recorte de inspección. */
  select(selection: Selection, revelarCubierta = true): void { this.setSelection(selection, revelarCubierta); }

  /** Igual que `select`; `null` quita la selección. */
  setSelection(selection: LandscapeSelection | null, revelarCubierta = true): void {
    this.selection = selection;
    this.revelarCubiertaSeleccion = revelarCubierta;
  }

  /** Ajusta el lienzo al tamaño CSS y al tope de DPR del modo. */
  resize(): void {
    if (this.destroyed) return;
    const rect = this.canvas.getBoundingClientRect();
    const w = Math.max(1, Math.round(rect.width));
    const h = Math.max(1, Math.round(rect.height));
    // Techo de DPR según `rendererProfile(this.modo)`, sin mirar el DOM: completo hasta 3×,
    // observador ≤ 1,5× (sin techo, un móvil de DPR 3 redibujaba más de 3 MPx por fotograma).
    this.dpr = clamp(window.devicePixelRatio || 1, 1, Math.min(this.graphicsSettings.maxDpr, rendererProfile(this.modo).dprCeiling));
    this.cssW = w;
    this.cssH = h;
    const dw = Math.round(w * this.dpr);
    const dh = Math.round(h * this.dpr);
    if (this.canvas.width !== dw) this.canvas.width = dw;
    if (this.canvas.height !== dh) this.canvas.height = dh;
    if (this.labels.width !== dw) this.labels.width = dw;
    if (this.labels.height !== dh) this.labels.height = dh;
    this.ctx.imageSmoothingEnabled = false;

    this.recomputeMinZoom();
    if (this.cam.zoom < this.minZoom) this.cam.zoom = this.minZoom;
    this.clampCamera();
  }

  /** Detiene el bucle, suelta oyentes y vacía los lienzos cacheados. */
  destroy(): void {
    if (this.destroyed) return;
    this.destroyed = true;
    this.destination = null; this.tileCache = null; this.peopleMotion.clear(); this.animalMotion.clear(); this.playback.clear();
    cancelAnimationFrame(this.raf);
    this.canvas.removeEventListener('pointerdown', this.onPointerDown);
    this.canvas.removeEventListener('pointermove', this.onPointerMove);
    this.canvas.removeEventListener('pointerup', this.onPointerUp);
    this.canvas.removeEventListener('pointercancel', this.onPointerUp);
    this.canvas.removeEventListener('wheel', this.onWheel);
    this.canvas.removeEventListener('keydown', this.onKeyDown);
    window.removeEventListener('resize', this.onWindowResize);
    this.resizeObserver?.disconnect();
    this.motionQuery?.removeEventListener('change', this.onMotionChange);
    this.pointers.clear();
    this.prevPeople.clear();
    this.grid = []; this.gridServer = new Uint8Array(0); this.gridTilesRef = null; this.serverWindow = null; this.cacheChanges = null;
    this.shielded.terrain = this.shielded.canopy = this.shielded.map = null; this.chunks = [];
    this.prev = null;
    this.curr = null;
    this.lastProjection = null;
    this.tapeStructureWindows.clear();
    this.terrainCache.clear(); this.canopyCache.clear(); this.mapCache.clear(); this.mapPieces.clear(); this.spriteCache.clear(); this.animalCache.clear(); this.chunks = []; this.gpu?.destroy();
    // V31: nada de lo firmado sobrevive: sellos, referencias, memoria de sellos, ventana, preparación pendiente y avisos.
    this.unsubscribeCache?.(); this.unsubscribeCache = null; this.cacheChanges = null;
    this.chunkRefs.clear(); this.chunkStamp.clear(); this.sealMemory.clear(); this.windowChunkKeys = []; this.pendingPrep = null;
    this.groundBaked = false; this.bakePending = false; this.frameBudget = null;
    this.layerImages.data = this.layerImages.legacy = null; this.heatImage = null; this.layerDirty = [];
    if (this.fogMask) this.fogMask.width = this.fogMask.height = 0;
    this.fogMask = null; this.fogImage = null; this.fogDist = null; this.fogKey = '';
    for (const slot of this.hallSlots.values()) slot.canvas.width = slot.canvas.height = 0;
    this.hallSlots.clear(); this.sceneProps = null; this.staticPropsOwner = null; if (this.staticPropsCanvas) this.staticPropsCanvas.width = this.staticPropsCanvas.height = 0;
    this.groundStamp.width = this.groundStamp.height = 0;
    this.scene.width = this.scene.height = 0;
    this.labels.width = this.labels.height = 0; this.labels.remove(); this.phaseLayer.remove(); this.rainLayer.remove();
  }

  /* ---------------------------------------------------------------- */
  /* Mundo y rejilla                                                  */
  /* ---------------------------------------------------------------- */

  /**
   * `false` si la rejilla ya era exactamente `world.tiles` (mismo arreglo y ventana en un fotograma NUEVO, p. ej. un tick de
   * la cinta sin cambios de teselas): no hay nada que rehornear. Reenviar el mismo objeto fuerza el rehorneado completo.
   */
  private rebuildGrid(world: WorldView, force = false): boolean {
    const ox = world.originX ?? 0, oy = world.originY ?? 0, w = Math.max(0, Math.floor(world.width)), h = Math.max(0, Math.floor(world.height));
    if (!force && this.groundBaked && this.bakedSeed === this.worldSeed && world.tiles === this.gridTilesRef && ox === this.originX && oy === this.originY && w === this.worldW && h === this.worldH) return false;
    this.setWindow(ox, oy, w, h, world.tiles, 'server');
    if (force) this.gridRevision++;
    return true;
  }

  /** V22: celdas ocupadas por estructuras, una vez por cambio de `world.structures` (no 60×/s en `drawScene`). */
  private syncStructures(world: WorldView): void {
    const structures = world.structures;
    if (structures === this.structuresRef) return;
    this.structuresRef = structures; this.structureRevision++; this.perf.structuredTileBuilds++;
    const cells = new Set<number>();
    for (const structure of structures ?? []) {
      const ocupadas = structure.faseObra || structure.piezas?.length
        ? structure.piezas ?? []
        : footprintCells(structure as ExtendedStructure);
      for (const cell of ocupadas) cells.add(cellKey(cell.x, cell.y));
    }
    if (cells.size !== this.structuredTiles.size || [...cells].some(cell => !this.structuredTiles.has(cell))) this.footprintRevision++;
    this.structuredTiles = cells;
  }

  /**
   * `source` dice de dónde vienen las teselas: `'server'` (por defecto: todas son la verdad que se da por vigente), `'cache'`
   * (copias de la caché) o el conjunto de las teselas vivas del servidor entre ellas (el resto son copias de la caché).
   */
  private setWindow(originX: number, originY: number, w: number, h: number, tiles: readonly Tile[], source: 'server' | 'cache' | ReadonlySet<Tile> = 'server'): void {
    this.originX = originX;
    this.originY = originY;
    if (w !== this.worldW || h !== this.worldH) {
      // V24: el lienzo de escena (16 px/tesela) solo existe en el nivel cercano; `drawScene` lo dimensiona.
      this.worldW = w;
      this.worldH = h;
      this.groundBaked = false;
      this.recomputeMinZoom();
    }
    const cells = w * h;
    const previous = this.grid;
    const next = new Array<Tile | undefined>(cells), server = new Uint8Array(cells);
    let count = 0;
    for (const t of tiles) {
      const tx = Math.floor(t.x) - this.originX;
      const ty = Math.floor(t.y) - this.originY;
      if (tx < 0 || ty < 0 || tx >= w || ty >= h) continue;
      if (!next[ty * w + tx]) count++;
      next[ty * w + tx] = t;
      server[ty * w + tx] = source === 'server' || (source !== 'cache' && source.has(t)) ? 1 : 0;
    }
    this.gridCount = count;
    // V22: la revisión solo avanza si cambió alguna tesela (identidad) o la ventana; las cachés de escena cuelgan de ella.
    let changed = previous.length !== cells || originX !== this.gridOriginX || originY !== this.gridOriginY;
    for (let i = 0; !changed && i < cells; i++) if (previous[i] !== next[i]) changed = true;
    if (changed) this.gridRevision++;
    this.gridOriginX = originX; this.gridOriginY = originY;
    this.grid = next; this.gridServer = server; this.gridTilesRef = tiles;
  }

  /** Teselas que `drawScene` pinta con la cámara de ahora (misma holgura que allí: copas altas). */
  private visibleBounds(): ViewBounds {
    const halfW = this.cssW / this.cam.zoom / 2, halfH = this.cssH / this.cam.zoom / 2;
    return { x0: Math.floor(this.cam.x - halfW) - 1, x1: Math.ceil(this.cam.x + halfW) + 1, y0: Math.floor(this.cam.y - halfH) - 3, y1: Math.ceil(this.cam.y + halfH) + 3 };
  }

  private windowCovers(win: { x: number; y: number; w: number; h: number }, view: ViewBounds): boolean {
    return view.x0 >= win.x && view.x1 <= win.x + win.w - 1 && view.y0 >= win.y && view.y1 <= win.y + win.h - 1;
  }

  /** Cuadrícula = lo visible + holgura, alineada a trozos: verdad fresca del servidor encima, el resto de la caché. */
  private composeWindow(view: ViewBounds, live: readonly Tile[]): void {
    const cache = this.tileCache; if (!cache) return;
    // V24: lejos la holgura crece con la vista (¼ por lado): pasear o alejar no recompone la ventana en cada fotograma.
    const near = this.lodTier() === 'near';
    const mx = near ? WINDOW_MARGIN : Math.max(WINDOW_MARGIN, Math.ceil((view.x1 - view.x0) / 4)), my = near ? WINDOW_MARGIN : Math.max(WINDOW_MARGIN, Math.ceil((view.y1 - view.y0) / 4));
    const x = Math.floor((view.x0 - mx) / WINDOW_ALIGN) * WINDOW_ALIGN, y = Math.floor((view.y0 - my) / WINDOW_ALIGN) * WINDOW_ALIGN;
    const w = Math.ceil((view.x1 + 1 + mx) / WINDOW_ALIGN) * WINDOW_ALIGN - x, h = Math.ceil((view.y1 + 1 + my) / WINDOW_ALIGN) * WINDOW_ALIGN - y;
    const composeStart = performance.now();
    // V33: en cinta la composición es estricta: fuera del tick/época actual no entra terreno, entra niebla.
    const composed = this.dvrMode && this.curr
      ? cache.composeCoherentViewport(x, y, w, h, this.curr.tick, this.dvrEpoch, live)
      : cache.composeViewport(x, y, w, h, live);
    this.perf.windowComposes++;
    this.setWindow(x, y, w, h, composed.tiles, new Set(live));
    // Componer ya gastó parte del presupuesto del fotograma: el suelo solo recibe lo que quede (0 = se difiere al siguiente).
    const composeMs = performance.now() - composeStart;
    // Paneo, teclado o zoom: la rejilla nueva entra ya, pero los trozos que faltan se hornean por tandas.
    // Hornearlos todos aquí clavaba el fotograma (cientos de ms al alejar). Lo ya visto sigue en la caché.
    this.bakeGround(false, this.frameBudget ? Math.max(0, Math.min(BAKE_BUDGET_MS, this.frameBudget.left - composeMs)) : BAKE_BUDGET_MS);
    this.sceneKey = '';
    this.measureCoverage(view, performance.now());
  }

  /** V24: ¿basta con parchear las teselas del tick sobre la rejilla actual? */
  private canPatch(world: WorldView, view: ViewBounds | null): boolean {
    const win = this.serverWindow;
    if (!win || !this.groundBaked || this.bakedSeed !== this.worldSeed || this.worldW === 0) return false;
    if (!this.tileCache) return win.x === this.originX && win.y === this.originY && win.w === this.worldW && win.h === this.worldH && world.tiles.length === this.gridCount;
    const grid = { x: this.originX, y: this.originY, w: this.worldW, h: this.worldH };
    return (!view || this.windowCovers(grid, view)) && win.x >= grid.x && win.y >= grid.y && win.x + win.w <= grid.x + grid.w && win.y + win.h <= grid.y + grid.h;
  }

  /**
   * V24: aplica las teselas de un tick a la rejilla. Con `byValue` (fotograma completo) una tesela igual por valor conserva
   * el objeto anterior (sus cachés siguen valiendo). Solo los trozos tocados (y sus vecinos, por el borde de 1 tesela) se
   * re-sellan; los demás no se miran.
   */
  private patchTiles(tiles: readonly Tile[], byValue: boolean, frameTiles: readonly Tile[]): void {
    this.gridTilesRef = frameTiles;
    const w = this.worldW, h = this.worldH;
    const dirty = new Set<string>();
    const pairs: [Tile | undefined, Tile][] = [];
    let propsChanged = false, presence = false;
    for (const t of tiles) {
      const lx = Math.floor(t.x) - this.originX, ly = Math.floor(t.y) - this.originY;
      if (lx < 0 || ly < 0 || lx >= w || ly >= h) continue;
      const i = ly * w + lx, old = this.grid[i];
      // La celda ya es la verdad vigente del servidor aunque el objeto sea el mismo que puso la caché: se anota la procedencia
      // ANTES de salir por igualdad (si no, una expulsión posterior de la caché retiraría una tesela vigente).
      this.gridServer[i] = 1;
      if (old === t || (byValue && old !== undefined && sameTile(old, t))) continue;
      this.grid[i] = t; pairs.push([old, t]);
      if (!old) { this.gridCount++; presence = true; }
      if (this.layerDirty.length < LAYER_DIRTY_LIMIT) this.layerDirty.push(t);
      const x = lx + this.originX, y = ly + this.originY;
      for (let cy = Math.floor((y - 1) / CHUNK_ART_TILES); cy <= Math.floor((y + 1) / CHUNK_ART_TILES); cy++)
        for (let cx = Math.floor((x - 1) / CHUNK_ART_TILES); cx <= Math.floor((x + 1) / CHUNK_ART_TILES); cx++) dirty.add(`${cx}:${cy}`);
    }
    if (!pairs.length) return;
    this.perf.tilePatches += pairs.length; this.tileRevision++;
    const touched = new Set<string>();
    for (const key of dirty) {
      if (!this.chunkRefs.has(key)) continue; // borde fuera de la ventana
      const sep = key.indexOf(':'), x0 = Number(key.slice(0, sep)) * CHUNK_ART_TILES, y0 = Number(key.slice(sep + 1)) * CHUNK_ART_TILES;
      this.chunkRefs.set(key, this.chunkTileRefs(x0, y0));
      this.chunkStamp.set(key, ++this.stampCounter);
      if (this.refreshChunkForms(x0, y0)) propsChanged = true;
      touched.add(key);
    }
    // Tras recalcular las formas: una tesela de bosque cuyo alimento cambió no rehace la decoración.
    if (!propsChanged) for (const [old, t] of pairs) if (this.propKey(old) !== this.propKey(t)) { propsChanged = true; break; }
    if (presence) this.gridRevision++;
    if (propsChanged || presence) this.propsRevision++;
    // Los trozos tocados por el tick se rehornean ya (si son pocos); lo demás que falte, por tandas.
    this.syncTerrain(BAKE_BUDGET_MS, touched.size <= BAKE_SYNC_CHUNKS ? touched : undefined);
  }

  /** Lo que `SceneProps`/copas derivan de una tesela: si no cambia, el parche no rehace la decoración. */
  private propKey(tile: Tile | undefined): string {
    if (!tile) return '';
    return `${tile.terrain}|${tile.feature ?? ''}|${(tile.drinkingWater ?? 0) > .04 ? 1 : 0}|${tile.species ?? ''}|${(tile.fauna ?? 0) > .04 ? 1 : 0}|${formKey(this.treeForms.get(tile))}`;
  }

  /** Fracción de lo visible que ya se conoce (0..1). Sólo importa mientras el servidor aún no cubre la cámara. */
  private measureCoverage(view: ViewBounds, now: number): void {
    this.coverageAt = now;
    let known = 0, total = 0;
    for (let y = view.y0 + 3; y <= view.y1 - 3; y++) for (let x = view.x0 + 1; x <= view.x1 - 1; x++) { total++; if (this.tileAt(x, y)) known++; }
    this.viewCoverage = total ? known / total : 1;
  }

  /** Cada fotograma: si la cámara salió de la cuadrícula, se pinta YA lo visitado desde la caché (0 ms de espera al servidor). */
  private ensureWindow(now: number): void {
    const world = this.curr;
    if (!world || !this.groundBaked || !this.tileCache || !this.serverWindow) return;
    const view = this.visibleBounds();
    const grid = { x: this.originX, y: this.originY, w: this.worldW, h: this.worldH };
    // Al volver a acercar, una rejilla compuesta lejos sigue «cubriendo» la cámara pero haría un lienzo de escena de cientos de MiB:
    // se recompone a la medida de lo visible (la holgura cercana es de ±WINDOW_MARGIN + alineación a trozos).
    const oversized = this.lodTier() === 'near' && (grid.w > view.x1 - view.x0 + NEAR_GRID_SLACK || grid.h > view.y1 - view.y0 + NEAR_GRID_SLACK);
    // Recomponer la ventana es trabajo diferible: con el presupuesto del fotograma agotado (o a 0) espera al siguiente.
    if ((oversized || !this.windowCovers(grid, view)) && !(this.frameBudget && this.frameBudget.left <= 0)) this.composeWindow(view, world.tiles);
    if (this.windowCovers(this.serverWindow, view)) { this.viewCoverage = 1; this.loadingSince = 0; return; }
    if (now - this.coverageAt > 250) this.measureCoverage(view, now);
    if (this.viewCoverage < 1 && now - this.cameraMovedAt < LOADING_MAX_MS) { if (!this.loadingSince) this.loadingSince = now; } else this.loadingSince = 0;
  }

  /** Teselas existentes dentro de la ventana visible ya calculada por `drawScene`. */
  private teselasVisibles(x0: number, x1: number, y0: number, y1: number): Tile[] {
    if (!this.capaCalor) return [];
    const teselas: Tile[] = [];
    for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) { const tile = this.tileAt(x, y); if (tile) teselas.push(tile); }
    return teselas;
  }

  private tileAt(x: number, y: number): Tile | undefined {
    const localX = x - this.originX, localY = y - this.originY;
    if (localX < 0 || localY < 0 || localX >= this.worldW || localY >= this.worldH) return undefined;
    return this.grid[localY * this.worldW + localX];
  }

  /**
   * V31 — la fuente de teselas del ARTE, anclada al mundo: la rejilla (verdad del servidor de este fotograma) y, fuera de
   * ella, la caché de teselas. Todo lo que se hornea (suelo, bordes, caminos, cultivos, charcos, copas, firma del trozo) y la
   * máscara de niebla leen de aquí, así que el mismo dato da el mismo píxel sea cual sea el tamaño o la posición de la
   * rejilla compuesta (que depende del historial de zoom y paneo).
   */
  private terrainNeighbour(x: number, y: number): Tile | undefined {
    const gridTile = this.tileAt(x, y);
    if (!this.dvrMode) return gridTile ?? this.tileCache?.peek(x, y);
    // V33: en cinta ni la rejilla ni la caché pintan teselas de otro tick/época como terreno vigente.
    if (gridTile) {
      if (!this.tileCache) return gridTile;
      if (this.dvrIsLive(Math.floor(x), Math.floor(y))) return gridTile;
      const curr = this.curr;
      if (!curr) return undefined;
      const stamp = this.tileCache.peekStamp(x, y);
      return stamp && stamp.tick === curr.tick && stamp.epoca === this.dvrEpoch ? gridTile : undefined;
    }
    return this.coherentCacheTile(x, y);
  }

  private touchesLand(x: number, y: number): boolean {
    return (this.terrainNeighbour(x, y - 1)?.terrain ?? 'water') !== 'water'
      || (this.terrainNeighbour(x, y + 1)?.terrain ?? 'water') !== 'water'
      || (this.terrainNeighbour(x - 1, y)?.terrain ?? 'water') !== 'water'
      || (this.terrainNeighbour(x + 1, y)?.terrain ?? 'water') !== 'water';
  }

  /** V31: dentro y en el borde del trozo, la misma fuente anclada al mundo (antes, dentro solo la rejilla). */
  private chunkSample(x: number, y: number, _startX: number, _startY: number): Tile | undefined {
    return this.terrainNeighbour(x, y);
  }

  private chunkSignature(startX: number, startY: number): number {
    let h = 2166136261;
    if (this.worldSeed !== undefined) h = Math.imul(h ^ (this.worldSeed | 0), 16777619) >>> 0; // otra semilla = otras vetas
    // Include the one-cell border: a neighbouring coastline change invalidates both chunks.
    for (let y = startY - 1; y <= startY + CHUNK_ART_TILES; y++) for (let x = startX - 1; x <= startX + CHUNK_ART_TILES; x++) {
      const t = this.chunkSample(x, y, startX, startY);
      if (!t) { h = Math.imul(h ^ -1, 16777619) >>> 0; continue; }
      const typeCode = (TERRAIN_SIG[t.terrain] ?? 0) | ((BIOME_SIG[t.biome ?? ''] ?? 0) << 4) | ((FEATURE_SIG[t.feature ?? ''] ?? 0) << 8);
      h = Math.imul(h ^ typeCode, 16777619) >>> 0;
      const growth = t.growth ?? 1, cult = t.cultivation ?? 0, dw = t.drinkingWater ?? 0;
      const foodTier = t.food < .3 ? 0 : Math.round(clamp01(t.food) * 3);
      const b1 = groundBucket(t.moisture) | (groundBucket(t.vegetation) << 4) | (foodTier << 8)
        | (groundBucket(growth) << 12) | ((t.fertility === undefined ? 31 : groundBucket(t.fertility)) << 16)
        | (groundBucket(cult) << 20) | (groundBucket(t.traffic ?? 0) << 24) | (groundBucket(dw) << 28);
      h = Math.imul(h ^ b1, 16777619) >>> 0;
      // Etapa del cultivo (arada → brote → hojas → madura): el trozo solo se rehornea al cruzar un umbral visual.
      h = Math.imul(h ^ (cropSignature(t) + 1), 16777619) >>> 0;
      // Preserve visible on/off boundaries even when both values share a coarse color bucket.
      const gEff = t.growth ?? t.vegetation;
      const flags = (cult > .08 ? 1 : 0) | (dw > .04 ? 2 : 0) | (t.moisture > .65 ? 4 : 0)
        | (gEff > .15 ? 8 : 0) | (gEff > .25 ? 16 : 0) | (t.vegetation > .04 ? 32 : 0)
        | ((t.life ?? 0) > .45 ? 64 : 0) | (t.vegetation > .25 ? 128 : 0)
        | (t.food > .3 ? 256 : 0) | (t.food > .72 ? 512 : 0)
        | ((t.wood ?? 0) > 0 ? 1024 : 0) | ((t.wood ?? 0) > .05 ? 2048 : 0)
        | (gEff > .55 && t.moisture > .35 ? 4096 : 0)
        | ((t.traffic ?? 0) >= .25 ? 8192 : 0) | ((t.paved ?? 0) >= .5 ? 16384 : 0) | ((t.paved ?? 0) > 0 ? 32768 : 0) | (losasEmpedrado(t) << 16);
      h = Math.imul(h ^ flags, 16777619) >>> 0;
      const stock = (Math.round((t.wood ?? 0) * 2) & 0xff) | ((Math.round((t.stone ?? 0) * 2) & 0xff) << 8)
        | (((t.variety ?? 0) & 0xff) << 16) | ((t.elevation !== undefined ? Math.round(t.elevation * 32) & 0xff : 0) << 24);
      h = Math.imul(h ^ stock, 16777619) >>> 0;
      // V23: composición, brillo térmico y escarcha en pasos visibles (0 sin materia: la huella de siempre).
      const materia = firmaMat(t.mat, t.T, t.moisture, this.conoceSustancia);
      if (materia) {
        h = Math.imul(h ^ materia, 16777619) >>> 0;
        for (const [id] of t.mat ?? []) {
          const color = this.paleta.color(id);
          if (color) h = Math.imul(h ^ (color[0] << 16 | color[1] << 8 | color[2]), 16777619) >>> 0;
        }
      }
    }
    return h;
  }

  /* ---------------------------------------------------------------- */
  /* Horneado del suelo                                               */
  /* ---------------------------------------------------------------- */

  /**
   * V24: re-sella los trozos de la ventana cuyas teselas (con borde) cambiaron de identidad y hornea los que hacen falta.
   * Las memorias por tesela (material, borde de bioma, forma de árbol) duran mientras dure el objeto tesela; `force`
   * (el mismo objeto reenviado, quizá mutado en sitio) o una semilla nueva las vacían.
   */
  private bakeGround(force = false, syncBudget?: number): void {
    if (this.worldW === 0 || this.worldH === 0) return;
    const first = !this.groundBaked || force;
    if (force || this.bakedSeed !== this.worldSeed) {
      this.groundMaterials = new WeakMap(); this.biomeFractions = new WeakMap(); this.treeForms = new WeakMap();
      this.chunkRefs = new Map(); this.chunkStamp.clear(); this.sealMemory.clear();
    }
    const budgeted = syncBudget !== undefined && Number.isFinite(syncBudget);
    const prepStart = performance.now();
    const refs = new Map<string, (Tile | undefined)[]>(), keys: string[] = [];
    const pending: { cx: number; cy: number }[] = [], zonas: { cx: number; cy: number }[] = [];
    for (let cy = Math.floor(this.originY / CHUNK_ART_TILES); cy <= Math.floor((this.originY + this.worldH - 1) / CHUNK_ART_TILES); cy++) {
      for (let cx = Math.floor(this.originX / CHUNK_ART_TILES); cx <= Math.floor((this.originX + this.worldW - 1) / CHUNK_ART_TILES); cx++) {
        zonas.push({ cx, cy });
      }
    }
    if (budgeted) {
      const x = this.cam.x / CHUNK_ART_TILES - .5, y = this.cam.y / CHUNK_ART_TILES - .5;
      const distancia = ({ cx, cy }: { cx: number; cy: number }) => Math.abs(cx - x) + Math.abs(cy - y);
      zonas.sort((a, b) => distancia(a) - distancia(b));
    }
    let prepOpen = true;
    for (const { cx, cy } of zonas) {
      const key = `${cx}:${cy}`;
      let previous = this.chunkRefs.get(key);
      // V31: un trozo que vuelve a la ventana recupera su sello si sus teselas son las mismas: sus rasters, copas, piezas y
      // bloques del mapa siguen valiendo (antes, salir y volver de un nivel lo rehorneaba todo).
      if (!previous) { const sealed = this.sealMemory.get(key); if (sealed) { previous = sealed.refs; this.chunkStamp.set(key, sealed.stamp); } }
      if (budgeted && prepOpen && performance.now() - prepStart >= (syncBudget ?? 0)) prepOpen = false;
      if (prepOpen) this.prepareChunk(cx, cy, previous, refs, keys);
      else {
        if (previous && this.chunkStamp.has(key)) { refs.set(key, previous); keys.push(key); }
        pending.push({ cx, cy });
      }
    }
    for (const [key, stamp] of this.chunkStamp) if (!refs.has(key)) {
      const sealed = this.chunkRefs.get(key);
      if (sealed) this.sealMemory.set(key, { refs: sealed, stamp });
      this.chunkStamp.delete(key);
    }
    this.chunkRefs = refs; this.windowChunkKeys = keys;
    this.pendingPrep = pending.length ? pending : null;
    this.propsRevision++;
    // El primer encuadre y una ventana pequeña se hornean de una vez (las pruebas leen el suelo en el mismo fotograma).
    // Una recomposición de cámara trae su propio presupuesto: el resto lo sigue `frame` → `resumePrep`.
    const budget = syncBudget ?? (first || keys.length <= BAKE_SYNC_WINDOW ? Infinity : BAKE_BUDGET_MS);
    const left = budget === Infinity ? Infinity : Math.max(0, budget - (performance.now() - prepStart));
    if (left > 0) this.syncTerrain(left);
    this.groundBaked = true; this.bakedSeed = this.worldSeed;
  }

  /** Firma de un trozo (y sus formas de árbol) y lo anota en la ventana que se dibuja. `true` si hay decoración nueva. */
  private prepareChunk(cx: number, cy: number, previous: (Tile | undefined)[] | undefined, refs: Map<string, (Tile | undefined)[]>, keys: string[]): boolean {
    const x0 = cx * CHUNK_ART_TILES, y0 = cy * CHUNK_ART_TILES, key = `${cx}:${cy}`;
    const next = this.chunkTileRefs(x0, y0);
    let changed = false;
    if (!previous || !sameRefs(previous, next) || !this.chunkStamp.has(key)) {
      this.chunkStamp.set(key, ++this.stampCounter);
      changed = this.refreshChunkForms(x0, y0) || !previous;
    }
    if (!refs.has(key)) keys.push(key);
    refs.set(key, next);
    return changed;
  }

  /** Sigue la firma aplazada por un paneo o un zoom, sin ocupar el fotograma. */
  private resumePrep(budgetMs: number): void {
    const pending = this.pendingPrep;
    if (!pending?.length || budgetMs <= 0) return;
    const start = performance.now();
    const refs = this.chunkRefs, keys = this.windowChunkKeys;
    const still: { cx: number; cy: number }[] = [];
    let open = true, changed = false;
    for (const item of pending) {
      if (open && performance.now() - start >= budgetMs) open = false;
      if (!open) { still.push(item); continue; }
      changed = this.prepareChunk(item.cx, item.cy, refs.get(`${item.cx}:${item.cy}`), refs, keys) || changed;
    }
    this.pendingPrep = still.length ? still : null;
    if (changed) { this.propsRevision++; this.sceneKey = ''; }
  }

  /** Teselas de un trozo con su borde de 1 (lo que mira su firma): 10×10 referencias. */
  private chunkTileRefs(x0: number, y0: number): (Tile | undefined)[] {
    const out = new Array<Tile | undefined>((CHUNK_ART_TILES + 2) * (CHUNK_ART_TILES + 2));
    let i = 0;
    for (let y = y0 - 1; y <= y0 + CHUNK_ART_TILES; y++) for (let x = x0 - 1; x <= x0 + CHUNK_ART_TILES; x++) out[i++] = this.chunkSample(x, y, x0, y0);
    return out;
  }

  /** Formas de árbol de un trozo (dependen del borde de bioma). `true` si alguna forma ya conocida cambió. */
  private refreshChunkForms(x0: number, y0: number): boolean {
    let changed = false;
    for (let y = y0; y < y0 + CHUNK_ART_TILES; y++) for (let x = x0; x < x0 + CHUNK_ART_TILES; x++) {
      const tile = this.terrainNeighbour(x, y);
      if (!tile) continue;
      const before = this.treeForms.get(tile);
      this.biomeFractions.delete(tile);
      const form = (tile.wood ?? 0) > .05 ? treeForm(tile, this.biomeEdgeFraction(tile)) : null;
      if (form) this.treeForms.set(tile, form); else this.treeForms.delete(tile);
      if (before && formKey(before) !== formKey(form)) changed = true;
    }
    return changed;
  }

  /** Trozos de la ventana que se dibujan ahora: todos si la ventana es normal; si es enorme (lejos), solo los visibles. */
  private neededChunkKeys(): string[] {
    if (this.windowChunkKeys.length <= BAKE_SYNC_WINDOW) return this.windowChunkKeys;
    const v = this.visibleBounds(), out: string[] = [];
    const cx0 = Math.floor(Math.max(v.x0, this.originX) / CHUNK_ART_TILES), cx1 = Math.floor(Math.min(v.x1, this.originX + this.worldW - 1) / CHUNK_ART_TILES);
    const cy0 = Math.floor(Math.max(v.y0, this.originY) / CHUNK_ART_TILES), cy1 = Math.floor(Math.min(v.y1, this.originY + this.worldH - 1) / CHUNK_ART_TILES);
    for (let cy = cy0; cy <= cy1; cy++) for (let cx = cx0; cx <= cx1; cx++) { const key = `${cx}:${cy}`; if (this.chunkRefs.has(key)) out.push(key); }
    return out;
  }

  /**
   * V24: pone al día los trozos de suelo que se ven (dentro de `budgetMs`) y fija `this.chunks`. Un trozo con el sello viejo
   * se sigue dibujando hasta rehornearse; uno nunca horneado espera (niebla) en vez de bloquear el fotograma. En el nivel
   * mapa los trozos no se vuelcan uno a uno: `drawMapChunks` hornea los que falten y compone sus bloques (V31).
   * V31: se hornea primero lo más cercano al centro de la cámara.
   */
  private syncTerrain(budgetMs: number, priority?: ReadonlySet<string>): void {
    if (this.worldW === 0 || this.worldH === 0) return;
    this.applyCacheChanges();
    if (this.lodTier() === 'map') { this.chunks = []; this.terrainCache.protect(null); this.shielded.terrain = null; return; }
    const start = performance.now();
    const needed = this.neededChunkKeys();
    // V31: lo que se dibuja en este fotograma no se expulsa para hornear otro trozo (la caché crece si hace falta).
    const shield = new Set(needed); this.terrainCache.protect(shield); this.shielded.terrain = shield;
    // Se hornea primero lo tocado por el tick y, después, lo más cercano al centro; se dibuja en el orden estable de la ventana.
    const ordered = this.byCameraDistance(needed);
    const keys = priority ? [...ordered.filter(key => priority.has(key)), ...ordered.filter(key => !priority.has(key))] : ordered;
    let atrasados = false, missing = 0;
    for (const key of keys) {
      const chunk = this.terrainCache.get(key);
      const stamp = this.chunkStamp.get(key) ?? 0;
      if ((!chunk || chunk.stamp !== stamp || chunk.paletteVersion !== this.paleta.version || chunk.canvas.width === 0)
          && (budgetMs === Infinity || !this.tileCache && priority?.has(key) || performance.now() - start < budgetMs)) {
        this.bakeChunk(key, chunk, stamp);
      }
    }
    const chunks: GroundChunk[] = [];
    for (const key of needed) {
      const chunk = this.terrainCache.get(key);
      if (chunk && chunk.canvas.width > 0) { chunks.push(chunk); atrasados ||= chunk.stamp !== (this.chunkStamp.get(key) ?? 0); }
      else missing++;
    }
    // V31: un trozo visible que aún espera su firma (paneo, zoom o rehorneado forzado) conserva su horneado anterior.
    if (this.pendingPrep?.length) {
      const v = this.visibleBounds(), have = new Set(needed);
      const cx0 = Math.floor(Math.max(v.x0, this.originX) / CHUNK_ART_TILES), cx1 = Math.floor(Math.min(v.x1, this.originX + this.worldW - 1) / CHUNK_ART_TILES);
      const cy0 = Math.floor(Math.max(v.y0, this.originY) / CHUNK_ART_TILES), cy1 = Math.floor(Math.min(v.y1, this.originY + this.worldH - 1) / CHUNK_ART_TILES);
      for (let cy = cy0; cy <= cy1; cy++) for (let cx = cx0; cx <= cx1; cx++) {
        const key = `${cx}:${cy}`;
        if (have.has(key)) continue;
        const chunk = this.terrainCache.get(key);
        if (chunk && chunk.canvas.width > 0) { chunks.push(chunk); atrasados = true; }
      }
    }
    this.chunks = chunks;
    this.bakePending = !!this.pendingPrep?.length || atrasados || missing > 0 || this.cacheChanges !== null;
  }

  /** V31: claves `cx:cy` de trozos ordenadas por distancia al centro de la cámara (el centro se hornea antes). */
  private byCameraDistance(keys: readonly string[]): string[] {
    const x = this.cam.x / CHUNK_ART_TILES - .5, y = this.cam.y / CHUNK_ART_TILES - .5;
    return keys.map(key => { const sep = key.indexOf(':'); return { key, d: Math.abs(Number(key.slice(0, sep)) - x) + Math.abs(Number(key.slice(sep + 1)) - y) }; })
      .sort((a, b) => a.d - b.d).map(item => item.key);
  }

  private bakeChunk(key: string, chunk: GroundChunk | undefined, stamp: number): GroundChunk {
    const sep = key.indexOf(':'), x0 = Number(key.slice(0, sep)) * CHUNK_ART_TILES, y0 = Number(key.slice(sep + 1)) * CHUNK_ART_TILES;
    const signature = this.chunkSignature(x0, y0);
    const paletteVersion = this.paleta.version;
    if (chunk && chunk.signature === signature && chunk.canvas.width > 0) { chunk.stamp = stamp; chunk.paletteVersion = paletteVersion; return chunk; }
    const canvas = chunk && chunk.canvas.width > 0 ? chunk.canvas : document.createElement('canvas');
    // Un lienzo nuevo mide 300×150: se dimensiona siempre al trozo (si no, Canvas2D lo comprimiría y deformaría el suelo).
    if (canvas.width !== CHUNK_ART_TILES * ART || canvas.height !== CHUNK_ART_TILES * ART) canvas.width = canvas.height = CHUNK_ART_TILES * ART;
    const g = canvas.getContext('2d')!;
    const rows = new Uint32Array(CHUNK_ART_TILES);
    g.clearRect(0, 0, canvas.width, canvas.height); g.save(); g.translate(-x0 * ART, -y0 * ART);
    for (let y = y0; y < y0 + CHUNK_ART_TILES; y++) for (let x = x0; x < x0 + CHUNK_ART_TILES; x++) {
      if (!this.terrainNeighbour(x, y)) continue;
      rows[y - y0] = rows[y - y0]! | (1 << (x - x0));
      this.bakeTileBase(g, x, y);
    }
    for (let y = y0; y < y0 + CHUNK_ART_TILES; y++) for (let x = x0; x < x0 + CHUNK_ART_TILES; x++) {
      const tile = this.terrainNeighbour(x, y);
      if (tile) { this.bakeV20Ground(g, tile); this.bakeFeatures(g, tile); }
    }
    g.restore();
    this.perf.terrainBakes++;
    const coverage = rows.every(row => row === 0xff) ? null : rows;
    // V31: la cadena de mips se promedia una vez, al hornear; lejos y en el mapa se dibuja el nivel que pide la escala.
    const mips = buildMipChain(canvas, undefined, chunk?.mips);
    if (chunk && chunk.canvas === canvas) { chunk.signature = signature; chunk.stamp = stamp; chunk.paletteVersion = paletteVersion; chunk.coverage = coverage; chunk.mips = mips; chunk.revision = ++this.cacheBuilds; return chunk; }
    const fresh: GroundChunk = { key, signature, stamp, paletteVersion, coverage, mips, revision: ++this.cacheBuilds, canvas, x: x0, y: y0 };
    this.terrainCache.set(key, fresh);
    return fresh;
  }

  private groundMaterial(tile: Tile): GroundMaterial {
    const cached = this.groundMaterials.get(tile);
    if (cached && (cached.paleta === this.paleta.version || !tile.mat?.length)) return cached;
    const fertility = tile.fertility === undefined ? undefined : groundValue(tile.fertility), moisture = groundValue(tile.moisture);
    const cultivation = groundValue(tile.cultivation ?? 0), traffic = groundValue(tile.traffic ?? 0);
    const mineral = tile.biome === 'desert' ? P.sand : tile.biome === 'mountain' ? P.stoneShade : P.soilLight;
    const humus = tile.biome === 'wetland' ? mix(P.soilDark, P.mossHigh, .55) : darken(P.soil, .26);
    const green = tile.biome === 'wetland' ? mix(P.mossHigh, P.waterShallow, .25)
      : tile.biome === 'forest' ? mix(P.mossHigh, P.sageLow, .3) : mix(P.sageLow, P.mossHigh, .32);
    // Sin fertilidad recibida, sin tinte de fertilidad: el suelo queda mineral, no una fertilidad media inventada.
    const soil = fertility === undefined ? darken(mineral, moisture * .16) : darken(mix(mineral, humus, fertility * .6), moisture * .16);
    const mat = this.materiaDeTesela(tile, moisture);
    const material: GroundMaterial = {
      soil,
      leaf: mix(green, P.sandDark, (1 - moisture) * .6),
      cover: tile.terrain === 'water' ? 0 : groundValue(tile.vegetation) * (1 - cultivation * .6) * (1 - traffic * .88) * (tile.terrain === 'shelter' ? .25 : 1),
      moisture, traffic: tile.terrain === 'water' ? 0 : traffic,
      biome: tile.biome ?? 'grassland', water: tile.terrain === 'water',
      mat, paleta: this.paleta.version,
    };
    this.groundMaterials.set(tile, material); return material;
  }

  /**
   * El color mineral tiñe el suelo del bioma. La temperatura puede llevarlo al rojo
   * y la humedad determina cuánto se ve la escarcha bajo la temperatura de fusión.
   */
  private materiaDeTesela(tile: Tile, moisture: number): GroundMaterial['mat'] {
    if (!tile.mat?.length && tile.T === undefined) return null;
    const colores: RGB[] = [], fracciones: number[] = [];
    for (const [id, fraccion] of tile.mat ?? []) {
      const color = this.paleta.color(id);
      if (!color || !(fraccion > 0)) continue;
      colores.push(deRgb(color));
      fracciones.push(fraccion);
    }
    const calor = brilloTermico(tile.T);
    return { colores, fracciones, escarcha: escarcha(tile.T, moisture), calor, emision: calor > 0 ? deRgb(colorCuerpoNegro(tile.T!)) : null };
  }

  /** V23: aprende de la vista las sustancias, el aire y el reparto. Lo ausente deja el mapa como hoy. */
  private ingestV23(world: WorldView, tiles: readonly Tile[]): void {
    if (world.instanceId !== undefined && world.instanceId !== this.mundoV23) {
      if (this.mundoV23 !== undefined) { this.paleta.clear(); this.reparto = null; this.repartoKey = ''; this.loteCache.clear(); }
      this.mundoV23 = world.instanceId;
    }
    // La densidad corresponde a este fotograma, aun en las vistas sin teselas de L3 y L4.
    this.densidadPorChunk.clear();
    for (const d of world.densidades ?? []) {
      const n = Object.values(d.fauna ?? {}).reduce((a, b) => a + (b ?? 0), 0);
      if (n > 0) this.densidadPorChunk.set(cellKey(d.chunkX, d.chunkY), n);
    }
    const limite = (this.tileCache?.maxChunks ?? 64) * LADO_REGION ** 2;
    for (const tile of tiles) if (tile.fertility !== undefined && Number.isFinite(tile.fertility)) {
      const k = cellKey(tile.x, tile.y);
      if (!this.fertilidadInicial.has(k)) {
        if (this.fertilidadInicial.size >= limite) {
          const primera = this.fertilidadInicial.keys().next().value;
          if (primera !== undefined) this.fertilidadInicial.delete(primera);
        }
        this.fertilidadInicial.set(k, tile.fertility);
      }
    }
    this.paleta.ingest(world.sustancias);
    if (world.aire) {
      const aire = new Map<number, AireVisible>(), partes: string[] = [];
      for (const [clave, a] of Object.entries(world.aire)) {
        const [px, py] = clave.split(',').map(Number);
        if (!Number.isInteger(px) || !Number.isInteger(py)) continue;
        aire.set(cellKey(px!, py!), a);
        partes.push(`${clave}:${Math.round(clamp01(a.humedadRelativa) * 20)}:${Math.round(intensidadLluvia(a.lluvia) * 10)}`);
      }
      this.aire = aire; this.aireKey = partes.join(';');
    } else { this.aire = null; this.aireKey = ''; }
    // El reparto viaja solo en los fotogramas completos: entre uno y otro vale el último conocido de este mundo.
    if (world.reparto?.paginas.length) {
      const reparto = new Map<number, number>(), partes: string[] = [];
      const ahora = performance.now(), previo = this.reparto;
      for (const [px, py, dueno] of world.reparto.paginas) {
        const key = cellKey(px, py), antes = previo?.get(key);
        reparto.set(key, dueno); partes.push(`${px},${py}:${dueno}`);
        if (antes !== undefined && antes !== dueno) this.migraciones.set(key, ahora);
      }
      for (const [key, at] of this.migraciones) if (ahora - at > MIGRACION_DESTELLO_MS) this.migraciones.delete(key);
      this.reparto = reparto; this.repartoKey = partes.join(';');
    }
  }

  private biomeEdgeFraction(tile: Tile): number {
    const cached = this.biomeFractions.get(tile); if (cached !== undefined) return cached;
    if (!tile.biome) return 1;
    let same = 0;
    for (const [dx, dy] of [[0, -1], [0, 1], [-1, 0], [1, 0]] as const) {
      const neighbour = this.terrainNeighbour(tile.x + dx, tile.y + dy);
      if (!neighbour || neighbour.biome === tile.biome) same++;
    }
    const fraction = Math.max(.4, same / 4);
    this.biomeFractions.set(tile, fraction);
    return fraction;
  }

  private bakeTileBase(g: CanvasRenderingContext2D, x: number, y: number): void {
    const tile = this.terrainNeighbour(x, y);
    if (!tile) return;
    const owner = this.groundMaterial(tile), samples: GroundMaterial[] = [];
    let unknown = 0;
    // Only the immediate 3 × 3 neighbours affect this cell and its one-pixel edges.
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
      const neighbour = this.terrainNeighbour(x + dx, y + dy);
      if (!neighbour && dx * dy === 0 && dx + dy !== 0) unknown |= dx < 0 ? 1 : dx > 0 ? 2 : dy < 0 ? 4 : 8;
      samples.push(neighbour ? this.groundMaterial(neighbour) : owner);
    }
    this.bakeTileBaseInner(g, x, y, tile, owner, samples);
    if (unknown) this.fadeUnknownEdge(g, x, y, unknown);
  }

  /** V30: contra lo no descubierto el suelo se deshace en un borde tramado e irregular, nunca en un corte recto.
   *  Se compone con `drawImage` (respeta la traslación del trozo y el recorte de la casilla inspeccionada):
   *  los píxeles cortados se borran con `destination-out` y la franja intermedia se vela de niebla. */
  private fadeUnknownEdge(g: CanvasRenderingContext2D, x: number, y: number, unknown: number): void {
    if (typeof document === 'undefined') return;
    const borde = this.edgeStamp ??= Object.assign(document.createElement('canvas'), { width: ART, height: ART });
    const bctx = borde.getContext('2d')!, corte = this.edgeCut ??= bctx.createImageData(ART, ART), velo = this.edgeVeil ??= bctx.createImageData(ART, ART);
    corte.data.fill(0); velo.data.fill(0);
    const ox = x * ART, oy = y * ART;
    let cortes = 0, velos = 0;
    for (let by = 0; by < ART; by++) for (let bx = 0; bx < ART; bx++) {
      let dist = ART;
      if (unknown & 1) dist = Math.min(dist, bx); if (unknown & 2) dist = Math.min(dist, ART - 1 - bx);
      if (unknown & 4) dist = Math.min(dist, by); if (unknown & 8) dist = Math.min(dist, ART - 1 - by);
      if (dist >= 9) continue;
      const wx = ox + bx, wy = oy + by, n = rnd(wx >> 2, wy >> 2, 777) * .65 + rnd(wx, wy, 778) * .35, t = dist / 9, o = (by * ART + bx) * 4;
      if (n > t + .18) { corte.data[o + 3] = 255; cortes++; }
      else if (n > t - .12) { velo.data[o] = 59; velo.data[o + 1] = 66; velo.data[o + 2] = 51; velo.data[o + 3] = 97; velos++; }
    }
    g.save();
    if (cortes) { bctx.putImageData(corte, 0, 0); g.globalCompositeOperation = 'destination-out'; g.drawImage(borde, ox, oy); }
    if (velos) { bctx.putImageData(velo, 0, 0); g.globalCompositeOperation = 'source-over'; g.drawImage(borde, ox, oy); }
    g.restore();
  }

  private bakeTileBaseInner(g: CanvasRenderingContext2D, x: number, y: number, tile: Tile, owner: GroundMaterial, samples: GroundMaterial[]): void {
    const ox = x * ART;
    const oy = y * ART;
    if (owner.water && samples.every(sample => sample.water)) {
      px(g, ox, oy, ART, ART, css(P.waterDeep));
      for (let i = 0; i < 2; i++) {
        const rx = ox + Math.floor(rnd(x, y, 10 + i) * ART);
        const ry = oy + Math.floor(rnd(x, y, 40 + i) * ART);
        px(g, rx, ry, 1 + Math.floor(rnd(x, y, 90 + i) * 2), 1, css(lighten(P.waterDeep, .1)));
      }
      // V23: agua por debajo de la fusión: placas de hielo tramadas (sin degradado).
      const helada = owner.mat?.escarcha ?? 0;
      if (helada > 0) for (let by = 0; by < ART; by++) for (let bx = 0; bx < ART; bx++) {
        if (umbralTrama(ox + bx, oy + by) < helada) px(g, ox + bx, oy + by, 1, 1, css(ESCARCHA, .85));
      }
      return;
    }
    const stencil = prepareTerrainStencil(samples);
    const waveX0 = Math.floor(rnd(x, y, 10) * ART), waveY0 = Math.floor(rnd(x, y, 40) * ART);
    const waveX1 = Math.floor(rnd(x, y, 11) * ART), waveY1 = Math.floor(rnd(x, y, 41) * ART);
    const slopeShade = tile.elevation !== undefined
      ? clamp(Math.round(((this.terrainNeighbour(x - 1, y - 1)?.elevation ?? tile.elevation) - (this.terrainNeighbour(x + 1, y + 1)?.elevation ?? tile.elevation)) * 32), -7, 7)
      : 0;
    const pixel = newFieldPixel();
    const data = this.groundPixels.data;
    for (let by = 0; by < ART; by++) for (let bx = 0; bx < ART; bx++) {
      const wx = ox + bx, wy = oy + by;
      classifyTerrainPixel(wx, wy, x, y, stencil, pixel);
      const offset = (by * ART + bx) * 4;
      if (pixel.water) {
        const tone = waterDepthTone(wx, wy, x, y, stencil, pixel.waterValue);
        let color = mix(P.waterShallow, P.waterDeep, tone / 3);
        if ((bx === waveX0 && by === waveY0) || (bx === waveX1 && by === waveY1)) color = lighten(color, .1);
        if (owner.mat && owner.mat.escarcha > 0 && umbralTrama(wx, wy) < owner.mat.escarcha) color = ESCARCHA;
        data[offset] = color.r; data[offset + 1] = color.g; data[offset + 2] = color.b; data[offset + 3] = 255;
        continue;
      }
      if (pixel.sand) {
        const color = pixel.sandEdge ? P.sandDark : P.sand;
        data[offset] = color.r; data[offset + 1] = color.g; data[offset + 2] = color.b; data[offset + 3] = 255;
        continue;
      }
      let soilR = 0, soilG = 0, soilB = 0, leafR = 0, leafG = 0, leafB = 0, moisture = 0, total = 0;
      // La composición es local. El pigmento y la tierra comparten el oscurecimiento por humedad interpolada.
      const sustancia = owner.mat ? owner.mat.colores[sustanciaDelPixel(owner.mat.fracciones, wx, wy)] : undefined;
      for (let j = 0; j < 4; j++) {
        const sample = samples[pixel.corners[j]!]!;
        if (sample.water || sample.biome !== pixel.biome) continue;
        const weight = pixel.weights[j]!;
        soilR += sample.soil.r * weight; soilG += sample.soil.g * weight; soilB += sample.soil.b * weight;
        leafR += sample.leaf.r * weight; leafG += sample.leaf.g * weight; leafB += sample.leaf.b * weight;
        moisture += sample.moisture * weight;
        total += weight;
      }
      if (total > 0) { soilR /= total; soilG /= total; soilB /= total; leafR /= total; leafG /= total; leafB /= total; moisture /= total; }
      else { soilR = owner.soil.r; soilG = owner.soil.g; soilB = owner.soil.b; leafR = owner.leaf.r; leafG = owner.leaf.g; leafB = owner.leaf.b; moisture = owner.moisture; }
      if (sustancia) {
        // V30: el pigmento mineral vela el suelo (14 %); al 28 % la sílice convertía toda la tierra en barro gris.
        const pigmento = .14 * (1 - moisture * .2);
        soilR = soilR * .86 + sustancia.r * pigmento;
        soilG = soilG * .86 + sustancia.g * pigmento;
        soilB = soilB * .86 + sustancia.b * pigmento;
      }
      if (owner.mat?.emision) {
        const { calor, emision } = owner.mat;
        soilR += (emision.r - soilR) * calor;
        soilG += (emision.g - soilG) * calor;
        soilB += (emision.b - soilB) * calor;
      }
      const grainSeed = rnd(wx, wy, 358);
      const pigment = pixel.grass && !pixel.wear ? 1 : pixel.grass && pixel.wear ? .35 : 0;
      const grain = (grainSeed - .5) * (pixel.wear ? 1 : 4);
      // Sparse fibres and granules live on a world lattice incommensurate with
      // cells. They symbolize existing cover/soil, never countable extra plants.
      const fx = Math.floor(wx / 5), fy = Math.floor(wy / 7);
      const tx = fx * 5 + Math.floor(rnd(fx, fy, 364) * 5), ty = fy * 7 + 2 + Math.floor(rnd(fx, fy, 365) * 4);
      const fibre = pixel.grass && !pixel.wear && rnd(fx, fy, 366) < pixel.cover * .8 && wx === tx && wy >= ty - 1 && wy <= ty;
      const granule = !pixel.grass && grainSeed < .035 ? (owner.moisture > .5 ? -8 : 8) : 0;
      const relief = Math.round((pixel.fine - .5) * 3) * 3 + (pixel.fine - .5) * 6 + grain + granule + (fibre ? 15 : 0) + slopeShade;
      const edge = pixel.grassEdge ? -12 : pixel.wearEdge ? -9 : 0;
      data[offset] = soilR + (leafR - soilR) * pigment + (pixel.wear ? 9 : 0) + relief + edge;
      data[offset + 1] = soilG + (leafG - soilG) * pigment + (pixel.wear ? 6 : 0) + relief + edge;
      data[offset + 2] = soilB + (leafB - soilB) * pigment + (pixel.wear ? 3 : 0) + relief + edge;
      data[offset + 3] = 255;
      if (owner.mat && owner.mat.escarcha > 0 && umbralTrama(wx, wy) < owner.mat.escarcha) {
        data[offset] = ESCARCHA.r; data[offset + 1] = ESCARCHA.g; data[offset + 2] = ESCARCHA.b;
      }
    }
    this.groundStampContext.putImageData(this.groundPixels, 0, 0);
    g.drawImage(this.groundStamp, ox, oy);
  }

  /** V20: vetas minerales y caminos (senda/calzada) sobre el suelo; se hornean con el trozo, cero coste por fotograma. */
  private bakeV20Ground(g: CanvasRenderingContext2D, tile: Tile): void {
    // V23: con composición servida las vetas salen de ella; `paintGeologyVeins` ya no pinta la geología latente.
    if (tile.mat?.length) paintVetasComposicion(g, tile, this.colorSustancia);
    else paintGeologyVeins(g, tile, this.worldSeed);
    // V31 (S2): los vecinos del camino salen de la fuente anclada al mundo, como la firma del trozo: un borde de ventana no
    // hornea un camino roto que la firma luego da por bueno.
    paintRoadTile(g, tile, { n: this.terrainNeighbour(tile.x, tile.y - 1), e: this.terrainNeighbour(tile.x + 1, tile.y), s: this.terrainNeighbour(tile.x, tile.y + 1), w: this.terrainNeighbour(tile.x - 1, tile.y) });
    paintEmpedradoIncipiente(g, tile);
  }

  private isCropAt(x: number, y: number): boolean { const t = this.terrainNeighbour(x, y); return t !== undefined && cropStage(t) !== null; }

  /** Resource art follows server stock/growth. Depleted resources do not remain lush props. */
  private bakeFeatures(g: CanvasRenderingContext2D, tile: Tile): void {
    const { x, y } = tile, ox = x * ART, oy = y * ART;
    const growth = clamp01(tile.growth ?? tile.vegetation);
    if (tile.terrain === 'water') { this.drawReeds(g, x, y, ox, oy, 0); return; }
    const edge = this.biomeEdgeFraction(tile);
    const stage = cropStage(tile);
    if (stage !== null) {
      const inGrid = this.terrainNeighbour(x, y) === tile;
      paintCropField(g, tile, stage, ART, inGrid && this.isCropAt(x - 1, y), inGrid && this.isCropAt(x + 1, y));
    }
    const water = clamp01(tile.drinkingWater ?? 0);
    const reservoir = tile.feature === 'spring' || tile.feature === 'pool';
    if (water > .04 && (reservoir || tile.biome === 'wetland' || tile.moisture > .65)) {
      this.bakePuddleField(g, tile, ox, oy, water, reservoir);
    }
    const feature = tile.feature;
    if (reservoir && water <= .04) {
      ellipse(g, ox+9, oy+10, 5, 3, css(P.soilDark)); ellipse(g, ox+9, oy+9, 4, 2, css(P.soilLight));
      px(g,ox+8,oy+8,1,3,css(P.soilDark)); px(g,ox+6,oy+10,3,1,css(P.soilDark));
    }
    if (feature === 'stump') {
      ellipse(g, ox+8, oy+12, 4, 1.5, css(P.shadow,.22));
      px(g, ox+5, oy+8, 6, 4, css(P.trunk)); px(g, ox+6, oy+8, 4, 2, css(P.soilLight)); px(g, ox+7, oy+8, 2, 1, css(P.trunkLight));
      if (growth > .25) px(g,ox+11,oy+6,1,4,css(P.reedLight));
    } else if (feature === 'cactus') {
      const h = Math.max(2, Math.round((3 + growth*8) * edge)), color = css(mix(P.canopyDark,P.reed,growth));
      px(g,ox+7,oy+12-h,3,h,color);
      if (h >= 7) {
        const leftY = oy + 12 - Math.round(h * .45), rightY = oy + 12 - Math.round(h * .27);
        px(g,ox+4,leftY,4,2,color); px(g,ox+4,leftY-3,2,4,color);
        px(g,ox+9,rightY,4,2,color); px(g,ox+11,rightY-3,2,4,color);
      }
      px(g,ox+8,oy+13-h,1,h-2,css(P.reedLight));
      if (tile.food > .3) px(g,ox+7,oy+11-h,2,1,css(P.berryLight));
    } else if (feature === 'rock' || feature === 'clay') {
      const stock = feature === 'rock' ? (tile.stone ?? 0) : (tile.fertility ?? 0) * 8;
      if (stock > .2) {
        const size = Math.min(5, 2 + Math.min(stock / 3, 2.5) + rnd(x,y,2600) - .5) * edge;
        const cx = ox + 4 + Math.floor(rnd(x,y,2601)*9);
        const cy = oy + 5 + Math.floor(rnd(x,y,2602)*7);
        const aspect = .55 + rnd(x,y,2603)*.28;
        const color = feature === 'clay' ? mix(P.soilDark,P.coralDeep,.22) : P.stone;
        ellipse(g,cx,cy+2,size+1,Math.max(1,1.8*edge),css(P.shadow,.2));
        ellipse(g,cx,cy,size,size*aspect,css(darken(color,.2)));
        ellipse(g,cx-1,cy-1,size*.8,size*aspect*.72,css(color));
        px(g,cx-2,cy-2,Math.max(1,Math.round(size*.6)),1,css(lighten(color,.2)));
      }
    } else if (feature === 'reeds') {
      const count = Math.max(1, Math.round((3 + growth * 2) * edge));
      for (let i = 0; i < count; i++) {
        const h = 3 + Math.round(growth * 4) + (hash3(x, y, 801 + i) & 1);
        const rx = ox + 2 + Math.floor(rnd(x, y, 810 + i * 11) * 12);
        const ry = oy + 5 + Math.floor(rnd(x, y, 825 + i * 13) * 9);
        const lean = (hash3(x, y, 840 + i) % 3) - 1;
        px(g, rx, ry - h + 2, 1, Math.max(1, h - 2), css(P.reed));
        px(g, rx + lean, ry - h, 1, 2, css(P.reedLight));
        if (hash3(x, y, 860 + i) % 3 === 0) {
          px(g, rx + lean, ry - h + 1, 1, 2, '#6b4c2b');
        }
      }
    } else if (feature === 'flowers') {
      // V30: un macizo, no confeti: flores agrupadas sobre su mata, en tonos de pétalo que conviven con la hierba.
      const n = Math.max(1, Math.round((2 + growth * 3) * edge)), cx = ox + 4 + Math.floor(rnd(x, y, 1799) * 8), cy = oy + 6 + Math.floor(rnd(x, y, 1798) * 6);
      ellipse(g, cx, cy + 1, 3.5, 2, css(P.berryLeaf, .55));
      for (let i = 0; i < n; i++) { const fx = cx - 3 + Math.floor(rnd(x, y, 1800 + i) * 7), fy = cy - 2 + Math.floor(rnd(x, y, 1850 + i) * 4); px(g, fx, fy, 2, 1, css(i % 3 === 0 ? mix(P.paper, P.amber, .25) : i % 3 === 1 ? mix(P.paper, P.coral, .45) : mix(P.paper, P.berryLight, .35))); px(g, fx, fy - 1, 1, 1, css(P.paper, .85)); }
    }
    if (feature === 'berries' || (!feature && tile.food > .3)) this.drawBerries(g,x,y,ox,oy,tile.food,0);
    // A reservoir, bare patch or building may retain legacy wood without a living
    // tree feature. Show the actual deposit; never turn its water/rock into a tree.
    if ((tile.wood ?? 0) > 0 && !treeForm(tile) && !['stump', 'reeds', 'cactus'].includes(feature ?? 'none')) {
      const stock = Math.min(12, Math.round(tile.wood! * 2) / 2);
      const jx = Math.floor(rnd(x, y, 2701) * 7), jy = Math.floor(rnd(x, y, 2702) * 4);
      if (stock <= .5) px(g, ox + 1 + jx, oy + 10 + jy, 1, 1, css(P.trunk, .32));
      else {
        // V30: leña apilada (troncos con testa clara y sombra), no rayas sueltas; el tamaño sigue siendo la reserva.
        const logs = Math.min(3, Math.ceil(stock / 4)), width = Math.round(3 + Math.sqrt(stock / 12) * 4);
        const rx = ox + 1 + (jx % 4), ry = oy + 12 + (jy % 2);
        ellipse(g, rx + width / 2 + 1, ry + 2.5, width / 2 + 1.5, 1.2, css(P.shadow, .22));
        // Troncos apilados en escalera, siempre dentro de su casilla.
        for (let i = 0; i < logs; i++) {
          const lx = rx + i, ly = ry - i * 2;
          px(g, lx + 1, ly, width, 2, css(mix(P.trunk, P.amberDeep, .18)));
          px(g, lx + 1, ly, width, 1, css(mix(P.trunkLight, P.amber, .2)));
          px(g, lx, ly, 2, 2, css(mix(P.soilLight, P.amber, .25)));
        }
      }
    }
    if ((tile.life ?? 0) > .45 && tile.vegetation > .25) {
      for(let i=0;i<3;i++) px(g, ox+2+Math.floor(rnd(x,y,1900+i)*12), oy+2+Math.floor(rnd(x,y,1920+i)*12), 1, 1, css(P.grassLight,.8));
    }
  }

  /**
   * Continuous 3×3 surface-water puddle field ("charcos").
   * Neighboring tiles with potable surface water coalesce across cell edges via shared 2×2 corner
   * bilinear weights + world-space basin micro-topography, while isolated pools/springs (and standalone
   * unit-test calls where `tile` is not in `this.grid`) retain a guaranteed local pool away from the
   * bottom-left wood deposit (`bx <= 7, by >= 12`).
   */
  private bakePuddleField(
    g: CanvasRenderingContext2D,
    tile: Tile,
    ox: number,
    oy: number,
    water: number,
    reservoir: boolean,
  ): void {
    const { x, y } = tile;
    const inGrid = this.terrainNeighbour(x, y) === tile;
    const cellStrength = (t: Tile | undefined): number => {
      if (!t) return 0;
      if (t.terrain === 'water') return 0.85;
      const w = clamp01(t.drinkingWater ?? 0);
      const res = t.feature === 'spring' || t.feature === 'pool';
      if (w <= 0.04 || !(res || t.biome === 'wetland' || t.moisture > 0.65)) return 0;
      return Math.min(1, (res ? 0.38 : 0.14) + Math.sqrt(w) * 0.48);
    };
    const w3 = PUDDLE_W3;
    w3.fill(0);
    w3[4] = Math.min(1, (reservoir ? 0.38 : 0.14) + Math.sqrt(water) * 0.48);
    let neighborCount = 0;
    if (inGrid) {
      let idx = 0;
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++, idx++) {
          if (idx === 4) continue;
          const s = cellStrength(this.terrainNeighbour(x + dx, y + dy));
          w3[idx] = s;
          if (s > 0) neighborCount++;
        }
      }
    }

    const mudColor = css(P.soilDark, 0.82);
    const shallowColor = css(P.waterShallow);
    const deepColor = css(mix(P.waterShallow, P.waterDeep, 0.45));
    const gleamColor = css(P.waterGleam, 0.65);

    // Local spring/pool kernel center (kept in upper-right quadrant around (10,9) so bottom-left wood deposits stay visible)
    const cx = 9.8 + (rnd(x, y, 503) - 0.5) * 2.2;
    const cy = 8.8 + (rnd(x, y, 507) - 0.5) * 2.0;
    const rx = 2.5 + water * 3.2;
    const ry = 1.7 + water * 2.2;
    const hasCore = reservoir || neighborCount === 0;
    const coreScale = 0.54 + water * 0.34;

    // Precompute the smooth low-frequency basin wave (28px & 11px lattices) on a 5×5 corner lattice
    // (step 4px → 25 evaluations instead of 256) and bilinearly interpolate across each 4×4 pixel block.
    const depr = PUDDLE_DEPR;
    for (let gy = 0; gy <= 4; gy++) {
      const wy = oy + gy * 4;
      for (let gx = 0; gx <= 4; gx++) {
        const wx = ox + gx * 4;
        depr[gy * 5 + gx] = materialNoise(wx, wy, 28, 509) * 0.64 + materialNoise(wx, wy, 11, 521) * 0.36;
      }
    }

    const fieldAt = (bx: number, by: number, depression: number): number => {
      const wx = ox + bx, wy = oy + by;
      const left = bx < 8 ? 0 : 1, top = by < 8 ? 0 : 1;
      const u = (bx + 8.5) / ART - left;
      const v = (by + 8.5) / ART - top;
      const i0 = top * 3 + left;
      const a = w3[i0]!, b = w3[i0 + 1]!, c = w3[i0 + 3]!, d = w3[i0 + 4]!;
      const wa = (1 - u) * (1 - v), wb = u * (1 - v), wc = (1 - u) * v, wd = u * v;
      let base = a * wa + b * wb + c * wc + d * wd;
      if (a > 0 && d > 0 && b === 0 && c === 0) {
        base = Math.max(base, Math.min(a, d) * (0.58 - Math.abs(u - v) * 0.42));
      } else if (b > 0 && c > 0 && a === 0 && d === 0) {
        base = Math.max(base, Math.min(b, c) * (0.58 - Math.abs(u + v - 1) * 0.42));
      }
      const fine = rnd(wx, wy, 533) - 0.5;
      let val = base * 0.88 + (depression - 0.54) * 0.82 + fine * 0.08;

      // Local pool core guarantees springs/pools and isolated puddle tiles always show a distinct water pool
      if (hasCore) {
        const dx = (bx + 0.5 - cx) / rx;
        const dy = (by + 0.5 - cy) / ry;
        const dist2 = dx * dx + dy * dy;
        if (dist2 < 1.32) {
          const core = (1.14 - dist2) * coreScale + fine * 0.07;
          if (core > val) val = core;
        }
      }
      return val;
    };

    const grid = PUDDLE_GRID;
    for (let by = 0; by < ART; by++) {
      const gy = by >> 2, ty = (by & 3) * 0.25, r0 = gy * 5, r1 = r0 + 5;
      for (let bx = 0; bx < ART; bx++) {
        const gx = bx >> 2, tx = (bx & 3) * 0.25;
        const d00 = depr[r0 + gx]!, d10 = depr[r0 + gx + 1]!, d01 = depr[r1 + gx]!, d11 = depr[r1 + gx + 1]!;
        const depression = (d00 + (d10 - d00) * tx) * (1 - ty) + (d01 + (d11 - d01) * tx) * ty;
        grid[by * ART + bx] = fieldAt(bx, by, depression);
      }
    }

    for (let by = 0; by < ART; by++) {
      for (let bx = 0; bx < ART; bx++) {
        const f = grid[by * ART + bx]!;
        if (f <= 0.33) continue;
        const wx = ox + bx, wy = oy + by;
        if (f <= 0.40) {
          px(g, wx, wy, 1, 1, mudColor);
        } else if (f <= 0.52) {
          px(g, wx, wy, 1, 1, shallowColor);
          const above = by > 0
            ? grid[(by - 1) * ART + bx]!
            : fieldAt(bx, -1, materialNoise(wx, wy - 1, 28, 509) * 0.64 + materialNoise(wx, wy - 1, 11, 521) * 0.36);
          if (above <= 0.40 && (wx & 1) === 0 && (hash3(wx >> 1, wy, 541) % 5) === 0) {
            px(g, wx, wy, 1, 1, gleamColor);
          }
        } else {
          px(g, wx, wy, 1, 1, deepColor);
        }
      }
    }
  }

  /* ---------------------------------------------------------------- */
  /* Cámara                                                           */
  /* ---------------------------------------------------------------- */

  private recomputeMinZoom(): void {
    // Preferencia de cámara del usuario; el tope de la ventana pedida sigue acotando el trabajo del servidor.
    this.minZoom = this.graphicsSettings.minZoom;
  }

  /** V33: cámara con la que arranca el paisaje en cinta (la última del perfil): `fitWorld` la usa una vez, en vez de centrar
   * en la persona `S` del primer fotograma, que en un marcador histórico puede estar lejos y pediría otra cámara. */
  private initialCamera: Camera | null = null;
  /** Cámara de arranque en cinta. `null` vuelve al encuadre por defecto del primer fotograma. */
  setInitialCamera(camera: Camera | null): void {
    this.initialCamera = camera && Number.isFinite(camera.x) && Number.isFinite(camera.y) && Number.isFinite(camera.zoom) && camera.zoom > 0
      ? { x: camera.x, y: camera.y, zoom: camera.zoom } : null;
  }
  /** Cámara actual (centro en teselas y px/tesela), para recordarla entre visitas. */
  getCamera(): Camera { return { x: this.cam.x, y: this.cam.y, zoom: this.cam.zoom }; }

  /** Encuadre inicial: llena el panel y, aun así, cabe la isla entera. */
  private fitWorld(): void {
    this.recomputeMinZoom();
    const previa = this.initialCamera;
    this.initialCamera = null;
    if (previa) {
      this.cam.zoom = clamp(previa.zoom, this.minZoom, MAX_ZOOM);
      this.cam.x = previa.x; this.cam.y = previa.y;
      this.clampCamera();
      return;
    }
    this.cam.zoom = Math.max(this.minZoom, this.cssW < 600 ? 24 : 32);
    const person = this.curr?.people.find(p => p.role === 'S') ?? this.home;
    this.cam.x = person ? person.x + 0.5 : this.originX + this.worldW / 2;
    this.cam.y = person ? person.y + 0.5 : this.originY + this.worldH / 2;
    this.clampCamera();
  }

  private setZoom(next: number, anchorCssX: number, anchorCssY: number): void {
    const z = clamp(next, this.minZoom, MAX_ZOOM);
    if (z === this.cam.zoom) return;
    const before = this.screenToWorld(anchorCssX, anchorCssY);
    this.cam.zoom = z;
    const after = this.screenToWorld(anchorCssX, anchorCssY);
    this.cam.x += before.x - after.x;
    this.cam.y += before.y - after.y;
    this.clampCamera();
  }

  private clampCamera(): void {
    this.cam.x = clamp(this.cam.x, -9_999_950, 9_999_950);
    this.cam.y = clamp(this.cam.y, -9_999_950, 9_999_950);
  }

  /**
   * V24: pide al servidor la ventana más grande que acepta (`REQUEST_WINDOW`) centrada en la cámara y solo vuelve a pedir
   * cuando lo que se ve se sale de la última pedida (o, si la vista es mayor que la ventana, cuando el centro se desplaza
   * más de ⅙ de ella). Antes cada paso de paneo o de zoom repedía y la cinta se congelaba al alejar.
   */
  private reportViewport(): void {
    if (!this.curr) return;
    // V33: en cinta se pide la ventana visible real; en vivo se conserva exactamente 96×64 (límite del WS).
    if (this.dvrMode) {
      const desired = computeTapeRequestWindow(this.cam.x, this.cam.y, this.cssW, this.cssH, this.cam.zoom);
      const last = this.reportedWindow;
      if (last) {
        const v = this.visibleBounds(), m = TAPE_REQUEST_LIMITS.marginTiles;
        const insideMargin = v.x0 >= last.x + m && v.y0 >= last.y + m && v.x1 < last.x + last.width - m && v.y1 < last.y + last.height - m;
        const exceeds = desired.width > last.width || desired.height > last.height
          || v.x1 - v.x0 + 1 > last.width || v.y1 - v.y0 + 1 > last.height;
        const excessivelyLarge = last.width * last.height > desired.width * desired.height * 2
          || last.width > desired.width * 1.5 + TAPE_REQUEST_LIMITS.snap || last.height > desired.height * 1.5 + TAPE_REQUEST_LIMITS.snap;
        if (insideMargin && !exceeds && !excessivelyLarge) return;
        // Sin salir del margen y sin cambio de escala relevante, la ventana pedida sigue valiendo.
        if (!exceeds && !excessivelyLarge && v.x0 >= last.x && v.y0 >= last.y && v.x1 < last.x + last.width && v.y1 < last.y + last.height) return;
      }
      const signature = JSON.stringify(desired);
      if (signature === this.reportedViewport) return;
      this.reportedViewport = signature; this.reportedWindow = desired;
      this.cameraMovedAt = performance.now();
      this.onViewport?.(desired);
      return;
    }
    const viewW = Math.ceil(this.cssW / this.cam.zoom) + 6, viewH = Math.ceil(this.cssH / this.cam.zoom) + 6;
    const last = this.reportedWindow;
    if (last) {
      const v = this.visibleBounds();
      const fits = viewW <= LIVE_REQUEST_WINDOW.w && viewH <= LIVE_REQUEST_WINDOW.h;
      const inside = v.x0 >= last.x && v.y0 >= last.y && v.x1 < last.x + last.width && v.y1 < last.y + last.height;
      const drift = Math.abs(this.cam.x - (last.x + last.width / 2)) <= last.width / 6 && Math.abs(this.cam.y - (last.y + last.height / 2)) <= last.height / 6;
      if (fits ? inside : drift) return;
    }
    const width = LIVE_REQUEST_WINDOW.w, height = LIVE_REQUEST_WINDOW.h;
    const viewport = { x: Math.floor(this.cam.x - width / 2), y: Math.floor(this.cam.y - height / 2), width, height };
    const signature = JSON.stringify(viewport);
    if (signature === this.reportedViewport) return;
    this.reportedViewport = signature; this.reportedWindow = viewport;
    this.cameraMovedAt = performance.now();
    this.onViewport?.(viewport);
  }

  /** V24: nivel de detalle según los px por tesela y los trozos de suelo que harían falta para cubrir la pantalla. */
  private lodTier(): LodTier {
    const zoom = this.cam.zoom;
    if (zoom >= FAR_ZOOM && Math.ceil(this.cssW / zoom) * Math.ceil(this.cssH / zoom) <= NEAR_TILE_CAP) return 'near';
    // V31: el mapa es el nivel 1 de la cadena de mips del suelo. Mientras la escala FÍSICA (px de pantalla por tesela ×
    // DPR) pida el nivel 0, se sigue en «lejos»: a DPR 2, z6,99 dibujaba el nivel 1 en el mapa cuando z7,01 (lejos) y la
    // propia regla pedían el 0. Así el cruce far→map ocurre siempre con el mismo nivel a ambos lados.
    if (this.terrainLevel() < 1) return 'far';
    if (zoom < MAP_ZOOM) return 'map';
    const chunks = (Math.ceil(this.cssW / zoom / CHUNK_ART_TILES) + 2) * (Math.ceil(this.cssH / zoom / CHUNK_ART_TILES) + 2);
    return chunks > FAR_CHUNK_CAP ? 'map' : 'far';
  }

  /** V31: nivel de mip del raster de suelo (16 px/tesela) que pide la escala física actual; la misma regla en 2D, WebGL2 y mapa. */
  private terrainLevel(): number { return mipLevel(ART, this.cam.zoom * this.dpr, Infinity); }

  private screenToWorld(sx: number, sy: number): { x: number; y: number } {
    return {
      x: (sx - this.cssW / 2) / this.cam.zoom + this.cam.x,
      y: (sy - this.cssH / 2) / this.cam.zoom + this.cam.y,
    };
  }

  private worldToScreen(wx: number, wy: number): { x: number; y: number } {
    return {
      x: (wx - this.cam.x) * this.cam.zoom + this.cssW / 2,
      y: (wy - this.cam.y) * this.cam.zoom + this.cssH / 2,
    };
  }

  private tickFocus(now: number): void {
    const to = this.focusTo;
    const from = this.focusFrom;
    if (!to || !from) return;
    const k = clamp01((now - this.focusStart) / FOCUS_MS);
    const e = 1 - Math.pow(1 - k, 3);
    this.cam.x = from.x + (to.x - from.x) * e;
    this.cam.y = from.y + (to.y - from.y) * e;
    this.clampCamera();
    if (k >= 1) {
      this.focusTo = null;
      this.focusFrom = null;
    }
  }

  /* ---------------------------------------------------------------- */
  /* Interpolación                                                    */
  /* ---------------------------------------------------------------- */

  /**
   * V18: cada cuerpo se desliza desde DONDE SE VE hacia su casilla nueva durante la duración medida del paso
   * del servidor (`MotionTracker`); ya no «salta» cuando llega un estado. Con movimiento reducido se coloca.
   */
  private interpolatePeople(now: number): RenderPerson[] {
    const world = this.curr;
    if (!world) return [];
    const smooth = !this.reduceMotion;
    const out: RenderPerson[] = [];
    for (const p of world.people) {
      const shown = smooth ? this.peopleMotion.sample(p.id, now) : undefined; // `now` = reloj virtual del colchón
      out.push({ view: p, x: shown ? shown.x : p.x, y: shown ? shown.y : p.y, moving: shown ? shown.moving : false, seed: shown ? shown.seed : bodySeed(p.id), stride: shown ? shown.stride : 0 });
    }
    return out;
  }

  private interpolateAnimals(now: number): RenderAnimal[] {
    const smooth = !this.reduceMotion;
    return (this.curr?.animals ?? []).map(view => {
      const shown = smooth ? this.animalMotion.sample(view.id, now) : undefined;
      if (shown) return { view, x: shown.x, y: shown.y, moving: shown.moving, left: shown.left, stride: shown.stride };
      const before = this.prevAnimals.get(view.id), dx = before ? view.x - before.x : 0;
      const defaultLeft = (hash3(view.id.length, view.id.charCodeAt(0) | 0, view.id.charCodeAt(view.id.length - 1) | 0) & 1) === 1;
      return { view, x: view.x, y: view.y, moving: false, left: dx !== 0 ? dx < 0 : defaultLeft, stride: 0 };
    });
  }

  /** Posición visual de un cuerpo seguido por la cámara (sin construir la lista de todos). */
  private bodyPosition(id: string, kind: 'person' | 'animal', now: number): { x: number; y: number } | undefined {
    const shown = this.reduceMotion ? undefined : (kind === 'animal' ? this.animalMotion : this.peopleMotion).sample(id, now);
    if (shown) return shown;
    return kind === 'animal' ? this.curr?.animals?.find(a => a.id === id) : this.curr?.people.find(p => p.id === id);
  }

  /* ---------------------------------------------------------------- */
  /* Bucle de dibujo                                                  */
  /* ---------------------------------------------------------------- */

  private frame(now: number): void {
    if (this.destroyed) return;
    this.frameStamp++;
    // V31: ya no hay «zoom asentado». Suelo y copas se dibujan en el mismo fotograma desde su cadena de mips (horneada una vez
    // por contenido): lo que se ve durante el gesto es exactamente lo que queda al soltar la rueda.
    // Se conserva la fase del límite de FPS aunque el reloj de pantalla oscile.
    // El modo Ligero interpola estados recibidos salvo preferencia de movimiento reducido.
    const fpsCap = rendererProfile(this.modo).fpsCap;
    if (fpsCap !== null && this.lastFrameAt) {
      const periodo = 1000 / fpsCap;
      const periodos = Math.floor((now - this.lastFrameAt + .5) / periodo);
      if (periodos < 1) { this.raf = requestAnimationFrame((t) => this.frame(t)); return; }
      this.lastFrameAt += periodos * periodo;
    } else this.lastFrameAt = now;
    const renderAt = performance.now();
    this.tickFocus(now);
    if (!this.reduceMotion && !this.dvrMode) {
      this.playback.advance(now, this.cadence.tickIntervalMs);
      // Los fotogramas que el colchón libera alimentan a los rastreadores: cada casilla se reparte en ≈ 5,2 pasos y el servidor, aunque se atrase, no deja a nadie parado.
      for (const frame of this.playback.takeReleased()) {
        this.peopleMotion.ingest(frame.view.people, this.playback.visualMs);
        this.animalMotion.ingest(frame.view.animals ?? [], this.playback.visualMs);
      }
    }
    // Reloj con el que se muestrean los cuerpos (el virtual del colchón); con movimiento reducido no se interpola.
    this.motionClock = this.dvrMode ? performance.now() : this.playback.visualMs;
    if (this.followedId) {
      const body = this.bodyPosition(this.followedId, this.followedKind, this.motionClock);
      if (body) { this.cam.x = body.x + 0.5; this.cam.y = body.y + 0.5; }
    }
    this.reportViewport();
    // V31: un solo presupuesto por fotograma para todo el trabajo diferible (recomponer y firmar la ventana, hornear suelo y
    // copas, copiar piezas y componer bloques del mapa). En el mapa no hay escena cercana: cede algo más a hornear.
    const budget: BakeBudget = this.frameBudget = { left: this.lodTier() === 'map' ? MAP_BAKE_BUDGET_MS : BAKE_BUDGET_MS };
    const spend = (t0: number): void => { budget.left -= performance.now() - t0; };
    let t0 = performance.now();
    this.applyCacheChanges(); spend(t0);
    // El resellado ya consumió parte (o todo) el presupuesto: ensureWindow solo recompone con lo que queda.
    t0 = performance.now(); this.ensureWindow(now); spend(t0);
    t0 = performance.now(); this.resumePrep(Math.min(budget.left, BAKE_BUDGET_MS / 2)); spend(t0);
    t0 = performance.now(); this.syncTerrain(Math.max(0, budget.left)); spend(t0);
    this.render(now);
    this.trimCanvasBytes();
    this.frameBudget = null;
    const elapsed = performance.now() - renderAt;
    this.frameMs = this.frameMs === 0 ? elapsed : this.frameMs * .9 + elapsed * .1;
    if (this.fpsAt) this.fpsFrames++;
    else this.fpsAt = now;
    if (now - this.fpsAt >= 750) { this.fps = this.fpsFrames * 1000 / (now - this.fpsAt); this.fpsFrames = 0; this.fpsAt = now; }
    this.raf = requestAnimationFrame((t) => this.frame(t));
  }

  private render(now: number): void {
    const ctx = this.ctx;
    const cw = this.canvas.width;
    const ch = this.canvas.height;
    if (cw === 0 || ch === 0) return;

    // Neutral fog means this part of the projection has not arrived. It is never invented sea.
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    this.drawCalls = 0;
    const tier = this.lodTier();
    // V31: cerca y lejos, WebGL2 recibe el raster canónico del trozo (16 px/tesela) con mipmaps reales y elige el nivel con
    // `mipLevel`; Canvas2D vuelca el mismo nivel de la cadena horneada. Ni raster reducido por escala ni espera a que el zoom
    // se asiente. En el mapa, los bloques (mips del mismo raster) van por Canvas2D en ambos caminos.
    const rasters = tier === 'map' ? [] : this.chunks;
    // Fuera del mapa sus bloques dejan de estar a la vista: la caché vuelve a su tope nominal.
    if (tier !== 'map') { this.mapCache.protect(null); this.shielded.map = null; }
    if (tier !== 'far') { this.canopyCache.protect(null); this.shielded.canopy = null; }
    const accelerated = this.gpu?.render(rasters, { ...this.cam, width: this.cssW, height: this.cssH, dpr: this.dpr }) ?? false;
    ctx.clearRect(0, 0, cw, ch);
    this.labelCtx.setTransform(1,0,0,1,0,0); this.labelCtx.clearRect(0,0,cw,ch);
    if (tier === 'map') {
      ctx.fillStyle = NIEBLA; ctx.fillRect(0, 0, cw, ch);
      this.drawMapChunks(ctx);
    } else if (!accelerated) {
      ctx.fillStyle = NIEBLA; ctx.fillRect(0, 0, cw, ch);
      // Lado del trozo en pantalla SIN redondear: todos los trozos del fotograma toman el mismo nivel.
      const level = this.terrainLevel();
      ctx.imageSmoothingEnabled = level > 0; ctx.imageSmoothingQuality = 'low';
      for (const chunk of this.chunks) {
        if (chunk.canvas.width === 0) continue;
        const x = Math.round((this.cssW/2+(chunk.x-this.cam.x)*this.cam.zoom)*this.dpr);
        const y = Math.round((this.cssH/2+(chunk.y-this.cam.y)*this.cam.zoom)*this.dpr);
        const x1 = Math.round((this.cssW/2+(chunk.x+CHUNK_ART_TILES-this.cam.x)*this.cam.zoom)*this.dpr);
        const y1 = Math.round((this.cssH/2+(chunk.y+CHUNK_ART_TILES-this.cam.y)*this.cam.zoom)*this.dpr);
        if (x1 < 0 || y1 < 0 || x > cw || y > ch) continue;
        const source = level === 0 ? chunk.canvas : chunk.mips[Math.min(level, chunk.mips.length) - 1];
        if (!source || source.width === 0) continue;
        ctx.drawImage(source, x, y, x1 - x, y1 - y); this.drawCalls++;
      }
      ctx.imageSmoothingEnabled = false;
    }

    const world = this.curr;
    if (world && this.groundBaked && this.worldW > 0) {
      const t = now / 1000;
      this.actionActive = accionActiva({ cutArchive: this.cutArchive, paused: world.paused, dvrMode: this.dvrMode, dvrPlaying: this.dvrPlaying, ahoraMs: now, ultimoFotogramaMs: this.currAt, intervaloMs: this.interval });
      // V18: la fase del día y la lluvia se acercan a lo recibido en ~1,5 s en vez de saltar entre amanecer/día/noche.
      if (this.reduceMotion) this.atmosphere.reset();
      // Con colchón, la luz y la lluvia siguen al mismo instante A→B que se dibuja (no al más reciente).
      const shownTime = this.reduceMotion || this.dvrMode ? null : this.playback.bracket();
      const shownTick = this.reduceMotion || this.dvrMode ? world.tick : this.playback.shownTick(world.tick);
      const shownWeather = shownTime ? (shownTime.alpha < .5 ? shownTime.a.view : shownTime.b.view).weather : world.weather;
      // V23: con el aire servido, la lluvia es la de las páginas que se ven, no un tiempo global.
      const light = this.atmosphere.step(daylightAt(shownTick), this.aire ? this.lluviaVisible() : shownWeather === 'rain', now);
      this.lighting = { shadowX: light.shadowX, shadowY: light.shadowY, shadowAlpha: light.shadowAlpha * (1 - .6 * light.rain) };
      const people = this.interpolatePeople(this.motionClock);
      const animals = this.interpolateAnimals(this.motionClock);
      if (tier === 'near') {
        // Las imágenes de capas del nivel lejano no se mantienen de cerca: se rehacen al volver a alejar.
        if (this.layerImages) { this.layerDirty.length = 0; this.layerImages.data = this.layerImages.legacy = null; this.heatImage = null; }
        const bounds = this.sceneBounds();
        const { x0, x1, y0, y1 } = bounds;
        this.drawScene(world, people, animals, t, bounds);
        if (x1 >= x0 && y1 >= y0) {
          // Al cambiar el tamaño de la ventana, la misma zona mantiene el mismo rectángulo de muestreo.
          const a = this.worldToScreen(x0, y0), b = this.worldToScreen(x1 + 1, y1 + 1);
          const left = Math.round(a.x * this.dpr), top = Math.round(a.y * this.dpr);
          ctx.imageSmoothingEnabled = false;
          ctx.drawImage(this.scene, (x0 - this.originX) * ART, (y0 - this.originY) * ART,
            (x1 - x0 + 1) * ART, (y1 - y0 + 1) * ART,
            left, top, Math.round(b.x * this.dpr) - left, Math.round(b.y * this.dpr) - top);
          this.drawCalls++;
        }
      } else {
        // V24: lejos no hay lienzo de escena a 16 px/tesela (decenas de megapíxeles): todo va directo al panel.
        if (this.scene.width > 1) { this.scene.width = this.scene.height = 1; this.sceneKey = ''; }
        this.drawFar(world, people, animals, t, tier);
      }

      this.featherUnknown(ctx);
      if (this.graphicsSettings.atmosphere) this.drawAmbient(cw, ch, now, light);
      else { this.effects.rain = 0; this.drawEventAccents(now); }
      this.drawOverlaysScreen(people, animals, tier);
    }
  }

  /** V30: lo no recibido se funde en la niebla. Máscara de un píxel por casilla (más un margen): niebla plena donde no hay
   *  casilla y, hacia dentro, un velo que cae con la distancia al vacío (8 casillas), con algo de ruido para que el borde no
   *  sea recto. Cada fotograma es un único `drawImage` escalado con suavizado.
   *  V31: la máscara se ancla al MUNDO, no a la rejilla compuesta: cubre lo visible más `FOG_MARGIN` casillas, alineado a
   *  `FOG_ALIGN`, y «conocida» es la misma fuente que hornea el suelo (`terrainNeighbour`: rejilla ∪ caché). Así la misma
   *  cámara con los mismos datos da el mismo velo tanto si se llega directo como tras acercar y alejar (antes, 17,9 % de
   *  píxeles distintos a z32 tras 32→64→32). Fuera de la máscara no se mira: el margen supera el alcance del velo. */
  private featherUnknown(ctx: CanvasRenderingContext2D): void {
    if (typeof document === 'undefined' || !this.worldW || !this.worldH) return;
    const ALCANCE = 8 * 3, v = this.visibleBounds();
    const x0 = Math.floor((v.x0 - FOG_MARGIN) / FOG_ALIGN) * FOG_ALIGN, y0 = Math.floor((v.y0 - FOG_MARGIN) / FOG_ALIGN) * FOG_ALIGN;
    const w = Math.ceil((v.x1 + 1 + FOG_MARGIN) / FOG_ALIGN) * FOG_ALIGN - x0, h = Math.ceil((v.y1 + 1 + FOG_MARGIN) / FOG_ALIGN) * FOG_ALIGN - y0;
    // V31: la misma revisión que invalida firmas y rasters cuando la caché aprende, cambia u olvida teselas.
    this.applyCacheChanges();
    const knowledge = this.tileCache ? `c${this.knowledgeRevision}:${this.gridRevision}` : `g${this.gridRevision}`;
    const dvrStamp = this.dvrMode ? `:d${this.dvrEpoch}:${this.curr?.tick ?? -1}` : '';
    const key = `${x0}:${y0}:${w}:${h}:${knowledge}${dvrStamp}`;
    const mask = this.fogMask ??= document.createElement('canvas');
    if (this.fogKey !== key) {
      this.fogKey = key;
      if (mask.width !== w || mask.height !== h) { mask.width = w; mask.height = h; this.fogImage = null; }
      const mctx = mask.getContext('2d')!;
      const img = this.fogImage ??= mctx.createImageData(w, h), d = img.data;
      if (!this.fogDist || this.fogDist.length < w * h) this.fogDist = new Uint8Array(w * h);
      const dist = this.fogDist;
      // Distancia de chaflán 3-4 al vacío más cercano, en dos pasadas.
      for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) dist[y * w + x] = this.terrainNeighbour(x0 + x, y0 + y) ? 255 : 0;
      for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
        const i = y * w + x; let v = dist[i]!; if (!v) continue;
        if (x > 0) v = Math.min(v, dist[i - 1]! + 3);
        if (y > 0) { v = Math.min(v, dist[i - w]! + 3); if (x > 0) v = Math.min(v, dist[i - w - 1]! + 4); if (x < w - 1) v = Math.min(v, dist[i - w + 1]! + 4); }
        dist[i] = v;
      }
      for (let y = h - 1; y >= 0; y--) for (let x = w - 1; x >= 0; x--) {
        const i = y * w + x; let v = dist[i]!; if (!v) continue;
        if (x < w - 1) v = Math.min(v, dist[i + 1]! + 3);
        if (y < h - 1) { v = Math.min(v, dist[i + w]! + 3); if (x < w - 1) v = Math.min(v, dist[i + w + 1]! + 4); if (x > 0) v = Math.min(v, dist[i + w - 1]! + 4); }
        dist[i] = v;
      }
      for (let i = 0; i < w * h; i++) {
        const v = dist[i]!, o = i * 4;
        d[o] = 59; d[o + 1] = 66; d[o + 2] = 51;
        if (v >= ALCANCE) { d[o + 3] = 0; continue; }
        const t = v / ALCANCE, ruido = .8 + .4 * rnd(x0 + i % w, y0 + Math.floor(i / w), 779);
        d[o + 3] = v === 0 ? 255 : Math.round(225 * Math.pow(1 - t, 1.6) * ruido);
      }
      mctx.putImageData(img, 0, 0);
    }
    const a = this.worldToScreen(x0 + .5, y0 + .5), b = this.worldToScreen(x0 + w - .5, y0 + h - .5);
    ctx.save(); ctx.imageSmoothingEnabled = true; ctx.imageSmoothingQuality = 'medium';
    // Los centros de píxel caen en los centros de casilla.
    ctx.drawImage(mask, .5, .5, w - 1, h - 1, a.x * this.dpr, a.y * this.dpr, (b.x - a.x) * this.dpr, (b.y - a.y) * this.dpr);
    ctx.restore();
  }

  private sceneBounds(): ViewBounds {
    const v = this.visibleBounds();
    return { x0: Math.max(this.originX, v.x0), x1: Math.min(this.originX + this.worldW - 1, v.x1),
      y0: Math.max(this.originY, v.y0), y1: Math.min(this.originY + this.worldH - 1, v.y1) };
  }

  private drawScene(world: WorldView, people: RenderPerson[], animals: RenderAnimal[], t: number, bounds = this.sceneBounds()): void {
    const g = this.sceneCtx;
    const { x0, x1, y0, y1 } = bounds;
    // Quien se desliza entre dos ticks rehace lo visible cada fotograma. Si nadie se mueve, la rejilla
    // retenida se pinta una vez y el paneo solo mueve el volcado; la pose (8/s) refresca lo que se ve.
    const glide = people.some(person => person.moving) || animals.some(animal => animal.moving);
    const pose = glide ? t : this.reduceMotion ? 0 : Math.floor(t * 8);
    const selectedBody = this.selection?.kind !== 'tile' ? this.selection : null;
    const selectedTile = this.selection?.kind === 'tile' ? this.selection : null;
    const far = this.cam.zoom < FAR_ZOOM; // solo en llamadas directas (pruebas): `render` usa `drawFar` lejos
    const regiones = this.activeLayers?.has('activeRegions') ? this.vivasKey : '';
    const gridId = `${this.originX}:${this.originY}:${this.worldW}:${this.worldH}:${this.gridRevision}:${this.propsRevision}:${this.structureRevision}:${regiones}:${[...(this.activeLayers ?? [])].join(',')}:${this.layer}:${this.capaCalor ?? ''}:${far ? 'far' : 'near'}:${this.minVisibleLot()}:${this.cam.zoom < LOTE_DETALLE_ZOOM}`;
    const sceneKey = `${gridId}:${this.sceneRevision}:${x0}:${x1}:${y0}:${y1}:${pose}:${this.cam.zoom >= DETAIL_ZOOM}:${selectedBody?.kind}:${selectedBody?.id}:${this.revelarCubiertaSeleccion}:${selectedTile?.x}:${selectedTile?.y}:${this.followedKind}:${this.followedId}`;
    // V24: el lienzo de escena (16 px/tesela sobre la ventana) solo vive en el nivel cercano.
    const sceneW = Math.max(1, this.worldW * ART), sceneH = Math.max(1, this.worldH * ART);
    if (this.scene.width !== sceneW || this.scene.height !== sceneH) { this.scene.width = sceneW; this.scene.height = sceneH; this.sceneCtx.imageSmoothingEnabled = false; this.sceneKey = ''; }
    if (sceneKey === this.sceneKey) return;
    this.sceneKey = sceneKey;
    this.perf.sceneBuilds++;
    // V24: solo se borra lo que se va a volcar (lo visible con la holgura de copas); el resto del lienzo nunca se ve.
    {
      const cx0 = Math.max(0, (x0 - this.originX - 1) * ART), cy0 = Math.max(0, (y0 - this.originY - 1) * ART);
      const cx1 = Math.min(this.scene.width, (x1 - this.originX + 2) * ART), cy1 = Math.min(this.scene.height, (y1 - this.originY + 2) * ART);
      if (cx1 > cx0 && cy1 > cy0) g.clearRect(cx0, cy0, cx1 - cx0, cy1 - cy0);
    }
    g.save(); g.translate(-this.originX * ART, -this.originY * ART);

    // Mapa de calor: sobre el terreno ya pintado (los chunks van al lienzo principal)
    // y debajo de decoración, animales y personas de esta escena.
    this.drawActiveLayers(g, x0, x1, y0, y1);
    pintarCalor(g, this.teselasVisibles(x0, x1, y0, y1), this.capaCalor, this.rangoCalor);

    this.effects.water = this.effects.vegetation = this.effects.shadows = 0; this.senalesOficio = 0;
    this.visibleAnimals = 0; this.visibleStructures = 0;
    // V22: lo que solo depende de rejilla + estructuras + ventana se calcula una vez por cambio, no por fotograma.
    const props = this.scenePropsFor(world, x0, x1, y0, y1);
    this.visibleTiles = props.visibleTiles;
    for (const item of props.animated) {
      if (item.kind === 0) {
        if (this.graphicsSettings.waterRipples && this.effects.water < VISUAL_BUDGET.water) { this.drawRipples(g, item.x, item.y, item.x * ART, item.y * ART, t); this.effects.water++; }
      } else if (item.kind === 1) {
        if (this.graphicsSettings.waterRipples && this.effects.water < VISUAL_BUDGET.water) {
          const shift = this.reduceMotion ? 0 : Math.floor(t * 2 + rnd(item.x, item.y, 917) * 4) % 3;
          px(g, item.x * ART + 8 + shift, item.y * ART + 10, 2, 1, css(P.waterGleam, .55)); this.effects.water++;
        }
      // V24: la decoración sobrevive a los parches que no la cambian; el crecimiento/vegetación se lee de la tesela actual.
      } else if (!far && this.graphicsSettings.vegetationSway) this.drawPlantMovement(g, this.tileAt(item.x, item.y) ?? item.tile, t); // < 14 px/tesela una caña de 1 px no se distingue
    }

    this.drawPlaces(g, world.places, x0, x1, y0, y1);

    // Sprites vivos: estructuras, animales y personas (y la fauna antigua en zoom lejano, que sí se anima por reloj).
    const dynamic: Sprite[] = far ? props.fauna.slice() : [];
    this.pushStructures(g, world, dynamic, { x0, x1, y0, y1 });
    this.pushLotes(world, dynamic, x0, x1, y0, y1);
    for (const animal of animals) {
      if (animal.x < x0 || animal.x > x1 || animal.y < y0 || animal.y > y1) continue;
      this.visibleAnimals++;
      dynamic.push({ kind: SpriteKind.Animal, sortY: animal.y * ART + 12, ax: animal.x * ART + 8, ay: animal.y * ART + 12, seed: 0, size: 0, person: null, animal });
    }

    for (const p of people) {
      if (p.x < x0 - 2 || p.x > x1 + 2 || p.y < y0 - 2 || p.y > y1 + 2) continue;
      const ax = p.x * ART + ART / 2;
      const ay = p.y * ART + ART / 2 + 4;
      dynamic.push({ kind: SpriteKind.Person, sortY: ay, ax, ay, seed: p.seed, size: 0, person: p });
    }

    // Y-sort: quien está más al sur tapa a quien está al norte. Lo estático ya viene ordenado: solo se ordena lo vivo (≈ cientos)
    // y se fusiona (a igualdad de `sortY` gana lo estático, igual que el orden de inserción de antes).
    dynamic.sort((a, b) => a.sortY - b.sortY);
    let sprites: Sprite[];
    if (far) {
      // Zoom lejano: una capa estática de arbolado y encima lo que se mueve o cambia.
      this.blitCanopy(g, props, x0, x1, y0, y1);
      sprites = dynamic;
    } else sprites = mergeBySortY(props.sprites, dynamic);
    this.perf.spritesSorted += dynamic.length;
    if (this.graphicsSettings.shadows && this.cam.zoom >= 18) {
      for (const sprite of sprites) if (this.effects.shadows < VISUAL_BUDGET.shadows && (sprite.kind === SpriteKind.Structure || sprite.kind === SpriteKind.Person)) this.drawCastShadow(g, sprite);
      for (const sprite of sprites) if (this.effects.shadows < VISUAL_BUDGET.shadows && sprite.kind === SpriteKind.Tree && sprite.seed % 13 === 0) this.drawCastShadow(g, sprite);
    }
    const inspectedAnimal = selectedBody?.kind === 'animal' ? animals.find(a => a.view.id === selectedBody.id) : undefined;
    const inspectedStructures = selectedTile ? (world.structures ?? []).filter(s => !s.faseObra && !s.piezas?.length
      && footprintCells(s as ExtendedStructure).some(c => c.x === selectedTile.x && c.y === selectedTile.y)) : [];
    const siteTile = selectedTile ? this.tileAt(selectedTile.x, selectedTile.y) : undefined;
    const inspectedWater = siteTile && !inspectedStructures.length && !this.structuredTiles.has(cellKey(siteTile.x, siteTile.y)) && (siteTile.terrain === 'water'
      || (siteTile.drinkingWater ?? 0) > 0 && (siteTile.feature === 'pool' || siteTile.feature === 'spring')) ? siteTile : undefined;
    const site = selectedTile && (inspectedStructures.length || inspectedWater) ? {
      left: selectedTile.x * ART + (inspectedStructures.length ? -8 : 0),
      right: selectedTile.x * ART + (inspectedStructures.length ? 24 : 16),
      top: selectedTile.y * ART + (inspectedStructures.length ? -16 : 0), bottom: selectedTile.y * ART + 16,
      foot: selectedTile.y * ART + 13,
    } : null;
    const revealedBodies: (RenderPerson | RenderAnimal)[] = inspectedAnimal ? [...people, inspectedAnimal] : people;
    const coveredPeople = new Set<string>();
    const opaquePeople = new Set<string>();
    const focusedBodies: (RenderPerson | RenderAnimal)[] = [];
    if (this.graphicsSettings.cutaways && !far) {
      const foco = this.revelarCubiertaSeleccion ? selectedBody : null;
      const inspected = foco?.kind === 'person' ? people.find(p => p.view.id === foco.id) : foco ? inspectedAnimal : undefined;
      if (inspected) focusedBodies.push(inspected);
      if (this.followedId && (this.followedId !== foco?.id || this.followedKind !== foco.kind)) {
        const followed = (this.followedKind === 'animal' ? animals : people).find(b => b.view.id === this.followedId);
        if (followed) focusedBodies.push(followed);
      }
    }
    const coveredAnimals = new Set<string>();
    const occluded = (sprite: Sprite, height: number, width: number, body: RenderPerson | RenderAnimal): boolean => {
      const x = body.x * ART + 8, foot = body.y * ART + 12;
      return sprite.structureLayer ? structureCoversBody(sprite.structureLayer, x, foot)
        : foot < sprite.ay && Math.abs(x - sprite.ax) < width / 2 + 4 && foot + 2 > sprite.ay - height && foot - 14 < sprite.ay - 8;
    };
    // En el arbolado se conserva el recorte automático, con vecinos de la rejilla espacial.
    // En zoom lejano (< 14 px/tesela) los recortes miden menos de un píxel: se omiten (queda el recorte de la selección).
    if (!far) this.indexBodies(revealedBodies, x0, x1, y0, y1);
    const bodyGrid = this.bodyGridInfo;
    const visitBodies = (left: number, top: number, right: number, bottom: number, visit: (body: RenderPerson | RenderAnimal) => void): void => {
      this.perf.behindQueries++;
      const cx0 = Math.floor(left / ART) - bodyGrid.gx0, cx1 = Math.floor(right / ART) - bodyGrid.gx0;
      const cy0 = Math.floor(top / ART) - bodyGrid.gy0, cy1 = Math.floor(bottom / ART) - bodyGrid.gy0;
      const test = (i: number): void => { this.perf.behindCandidateTests++; visit(revealedBodies[i]!); };
      for (let cy = Math.max(0, cy0); cy <= Math.min(bodyGrid.gh - 1, cy1); cy++) for (let cx = Math.max(0, cx0); cx <= Math.min(bodyGrid.gw - 1, cx1); cx++) {
        for (let i = this.bodyHead[cy * bodyGrid.gw + cx]!; i >= 0; i = this.bodyNext[i]!) test(i);
      }
      if (cx0 < 0 || cy0 < 0 || cx1 >= bodyGrid.gw || cy1 >= bodyGrid.gh) for (const i of bodyGrid.outside) test(i);
    };
    const behind = (sprite: Sprite, height: number, width: number) => {
      if (this.graphicsSettings?.cutaways === false) return false;
      let intersects = !!site && sprite.ay > site.foot && sprite.ax + width / 2 > site.left
        && sprite.ax - width / 2 < site.right && sprite.ay > site.top && sprite.ay - height < site.bottom;
      if (far) { this.perf.behindSkipped++; return intersects; }
      const halfW = width / 2 + 4;
      visitBodies(sprite.ax - halfW, sprite.ay - height - 2, sprite.ax + halfW, sprite.ay, body => {
        if (occluded(sprite, height, width, body)) {
          intersects = true;
          if ('role' in body.view) coveredPeople.add(body.view.id);
        }
      });
      return intersects;
    };
    for (const s of sprites) {
      if (s.kind === SpriteKind.Tree) {
        this.drawCachedTree(g, s, t, behind(s, s.tree!.height, s.tree!.width));
      }
      else if (s.animal) this.drawAnimal(g, s.animal, t);
      else if (s.reparacion) paintCaballete(g, s.reparacion);
      else if (s.structure) {
        const extent = s.structureLayer?.extent ?? structureExtent(s.structure);
        const height = Math.max(28, extent.foot - extent.top), width = Math.max(30, extent.right - extent.left);
        let recorte = false;
        for (const body of focusedBodies) if (occluded(s, height, width, body)) {
          recorte = true;
          if ('role' in body.view) coveredPeople.add(body.view.id);
          else coveredAnimals.add(body.view.id);
        }
        const layer = s.structureLayer;
        const legacyRoof = !layer && s.structure.components.includes('roof') && (!s.structure.site || s.structure.site.expansion);
        if (!recorte && !far && this.graphicsSettings.cutaways && (layer?.tramos.length || legacyRoof)) {
          // La cuadrícula indexa centros. La silueta se extiende cuatro píxeles por lado.
          visitBodies(s.ax - width / 2 - 4, s.ay - height - 2, s.ax + width / 2 + 4, s.ay, body => {
            if ('role' in body.view && occluded(s, height, width, body)) opaquePeople.add(body.view.id);
          });
        }
        const recorteLegacy = recorte && !s.structureLayer;
        if (recorteLegacy) { g.save(); g.globalAlpha = .45; }
        this.drawStructure(g, s.structure, t, false, s.structureLayer, recorte);
        if (recorteLegacy) g.restore();
      }
      else if (s.lote) this.drawLote(g, s.lote, s.ax, s.ay, t, s.figuraLote);
      else if (s.tile) this.drawFauna(g, s.tile, t);
      else if (s.person) this.drawPerson(g, s.person, t);
    }
    this.settlePersonSprites();
    // A selected facility or water patch is a local cutaway, like the existing body reveal.
    // Redraw received material within its footprint; no state, roots or hit targets change.
    if (site && this.graphicsSettings.cutaways) {
      g.save(); g.beginPath(); g.rect(site.left, site.top, site.right - site.left, site.bottom - site.top); g.clip();
      if (inspectedWater) { this.bakeTileBase(g, inspectedWater.x, inspectedWater.y); this.bakeFeatures(g, inspectedWater); }
      for (const structure of inspectedStructures) this.drawStructure(g, structure, t);
      // Preserve bodies in front of the inspected object after the local reveal.
      for (const s of sprites) if (s.ay >= site.foot) {
        if (s.person) this.drawPerson(g, s.person, t); else if (s.animal) this.drawAnimal(g, s.animal, t);
      }
      g.restore();
    }
    // Los cuerpos siguen en su posición. El contorno los separa del arbolado y de una cubierta abierta al inspeccionar.
    this.bodyCutaways = 0;
    for (const person of people) if (coveredPeople.has(person.view.id) && !opaquePeople.has(person.view.id)) {
      this.bodyCutaways++;
      const x = Math.round(person.x * ART + 8), y = Math.round(person.y * ART + 12);
      g.save(); g.lineJoin = 'round'; g.beginPath();
      g.moveTo(x - 3, y - 14); g.lineTo(x + 3, y - 14); g.lineTo(x + 3, y - 9);
      g.lineTo(x + 5, y - 9); g.lineTo(x + 4, y + 1); g.lineTo(x - 4, y + 1);
      g.lineTo(x - 5, y - 9); g.lineTo(x - 3, y - 9); g.closePath();
      g.strokeStyle = css(P.ink, .8); g.lineWidth = 3; g.stroke();
      g.strokeStyle = css(P.paper, .9); g.lineWidth = 1; g.stroke();
      this.drawPerson(g, person, t); g.restore();
    }
    for (const animal of animals) if (coveredAnimals.has(animal.view.id)) this.drawAnimal(g, animal, t);
    // Data stays visible over canopy, with people badges preserved above it.
    if (this.layer !== 'none') {
      for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
        const tile = this.tileAt(x, y);
        if (tile) this.drawLayerCell(g, tile, x * ART, y * ART);
      }
    }
    g.restore();
  }

  /* ------------------ lotes con forma ------------------ */

  /** Tres píxeles CSS de lado para que el lote se distinga de una mota del suelo. */
  private minVisibleLot(): number { return Math.max(1, Math.ceil(3 * ART / this.cam.zoom)); }

  /** Agrupa fragmentos compatibles en la misma celda. La vista conserva los lotes originales para la ficha. */
  private pushLotes(world: WorldView, dynamic: Sprite[], x0: number, x1: number, y0: number, y1: number): void {
    const ladoMinimo = this.minVisibleLot();
    // V30: por debajo de LOTE_DETALLE_ZOOM los restos fríos de menos de un kilo no se pintan, salvo en la casilla
    // elegida o con la capa de materia del suelo (Geología): la ficha y el recuento conservan todos los lotes.
    const tile = this.selection?.kind === 'tile' ? this.selection : null;
    const resumir = this.cam.zoom < LOTE_DETALLE_ZOOM && !this.activeLayers?.has('geology');
    const key = `${x0}:${x1}:${y0}:${y1}:${ladoMinimo}:${this.paleta.version}:${resumir ? `r${tile ? `${tile.x},${tile.y}` : ''}` : ''}`;
    const cached = this.lotesDeEscena;
    if (cached?.world === world && cached.key === key) {
      for (const sprite of cached.sprites) dynamic.push(sprite);
      return;
    }
    const sprites: Sprite[] = [];
    const enCelda = new Map<number, number>(), grupos = new Map<string, { lote: LoteVisible; masa: number; cantidad: number }>();
    const frios = new Map<number, { lote: LoteVisible; f: FiguraLote }[]>();
    const visible = (lote: LoteVisible): boolean => lote.x >= x0 && lote.x <= x1 && lote.y >= y0 && lote.y <= y1 && lote.masa > 0;
    const figura = (lote: LoteVisible): FiguraLote => figuraDeLote(lote, this.paleta.densidad(lote.principal));
    const lado = (f: FiguraLote): number => Math.max(f.largo, f.alto, f.fondo);
    const colocar = (lote: LoteVisible, f: FiguraLote): void => {
      const cx = Math.floor(lote.x), cy = Math.floor(lote.y), key = cellKey(cx, cy), k = enCelda.get(key) ?? 0;
      const margen = Math.max(0, Math.min(4, Math.floor((ART - f.largo) / 2) - 1));
      const ax = cx * ART + 8 + (k === 0 ? 0 : (k % 2 ? -1 : 1) * Math.min(margen, 2 + k % 3));
      const ay = cy * ART + [12, 10, 14][k % 3]!;
      enCelda.set(key, k + 1);
      sprites.push({ kind: SpriteKind.Lote, sortY: ay, ax, ay, seed: 0, size: 0, person: null, lote, figuraLote: f });
    };
    const frio = (lote: LoteVisible, f: FiguraLote): void => {
      if (lado(f) < ladoMinimo) return;
      if (resumir && lote.masa < LOTE_MASA_RESUMEN_KG && !(tile && Math.floor(lote.x) === tile.x && Math.floor(lote.y) === tile.y)) return;
      const key = cellKey(Math.floor(lote.x), Math.floor(lote.y));
      const anteriores = frios.get(key);
      if (!anteriores) frios.set(key, [{ lote, f }]);
      else {
        anteriores.push({ lote, f });
        anteriores.sort((a, b) => lado(b.f) - lado(a.f) || b.lote.masa - a.lote.masa);
        if (anteriores.length > 3) anteriores.pop();
      }
    };
    for (const lote of world.lotes ?? []) {
      if (!visible(lote)) continue;
      const caliente = lote.rol === 'fuego' || brilloTermico(lote.T) > 0, f = figura(lote);
      if (caliente) { colocar(lote, f); continue; }
      if (lote.rol !== 'objeto' || lote.forma > 0 && lado(f) > Math.max(2, ladoMinimo - 1)) {
        frio(lote, f);
        continue;
      }
      const key = `${cellKey(Math.floor(lote.x), Math.floor(lote.y))}:${lote.principal}:${lote.forma}`;
      const grupo = grupos.get(key);
      if (grupo) { grupo.masa += lote.masa; grupo.cantidad++; }
      else grupos.set(key, { lote, masa: lote.masa, cantidad: 1 });
    }
    for (const { lote, masa, cantidad } of grupos.values()) {
      const deposito = cantidad === 1 ? lote : { ...lote, masa, forma: 0 };
      frio(deposito, figura(deposito));
    }
    for (const cell of frios.values()) for (const { lote, f } of cell) colocar(lote, f);
    for (const structure of world.structures ?? []) {
      // La geometría de la obra ya dibuja las piezas instaladas. Solo se superpone su brillo térmico.
      for (const pieza of structure.piezas ?? []) if (visible(pieza) && brilloTermico(pieza.T) > 0) colocar(pieza, figura(pieza));
    }
    this.lotesDeEscena = { world, key, sprites };
    for (const sprite of sprites) dynamic.push(sprite);
  }

  /** Un lote desde su sprite en caché (fuego con su llama por pose, y su humo encima, que sí cambia con el reloj). */
  private drawLote(g: CanvasRenderingContext2D, lote: LoteVisible, ax: number, ay: number, t: number,
    figura = figuraDeLote(lote, this.paleta.densidad(lote.principal))): void {
    const color = this.paleta.color(lote.principal) ?? LOTE_SIN_FICHA;
    const pose = this.reduceMotion ? 0 : Math.floor(t * 8) & 3;
    const pintar = (ctx: CanvasRenderingContext2D, x: number, y: number) => lote.rol === 'fuego'
      ? paintFuego(ctx, lote, color, x, y, pose) : paintLote(ctx, lote, figura, color, x, y);
    if (typeof document === 'undefined') pintar(g, ax, ay);
    else {
      const key = claveLote(lote, figura, color, pose);
      let sprite = this.loteCache.get(key);
      if (!sprite) {
        sprite = document.createElement('canvas'); sprite.width = LOTE_SPRITE.w; sprite.height = LOTE_SPRITE.h;
        pintar(sprite.getContext('2d')!, LOTE_SPRITE.ox, LOTE_SPRITE.oy);
        this.loteCache.set(key, sprite);
      }
      g.drawImage(sprite, Math.round(ax) - LOTE_SPRITE.ox, Math.round(ay) - LOTE_SPRITE.oy); this.drawCalls++;
    }
    if (lote.rol === 'fuego' && this.graphicsSettings.atmosphere) {
      for (const humo of humoDeFuego(lote, this.reduceMotion ? 0 : t)) {
        px(g, Math.round(ax + humo.dx - humo.lado / 2), Math.round(ay + humo.dy), humo.lado, humo.lado, css(HUMO, humo.alfa));
      }
    }
  }

  /** En el nivel mapa, el calor ocupa un punto del color de cuerpo negro de su T. */
  private drawLotesCalientes(g: CanvasRenderingContext2D, world: WorldView, x0: number, x1: number, y0: number, y1: number): void {
    const brillan = (l: LoteVisible) => l.rol === 'fuego' || brilloTermico(l.T) > 0;
    const pinta = (l: LoteVisible): void => {
      if (l.x < x0 || l.x > x1 || l.y < y0 || l.y > y1 || !brillan(l)) return;
      const [r, gr, b] = colorCuerpoNegro(l.T), cx = Math.floor(l.x) * ART, cy = Math.floor(l.y) * ART;
      g.fillStyle = `rgba(${r},${gr},${b},${(.25 + .5 * Math.max(brilloTermico(l.T), l.rol === 'fuego' ? .6 : 0)).toFixed(3)})`;
      g.fillRect(cx + ART / 4, cy + ART / 4, ART / 2, ART / 2);
      this.drawCalls++;
    };
    for (const lote of world.lotes ?? []) pinta(lote);
    for (const structure of world.structures ?? []) for (const pieza of structure.piezas ?? []) pinta(pieza);
  }

  /* ------------------ aire, lluvia y reparto por página ------------------ */

  private paginaDe(x: number, y: number): number { return cellKey(Math.floor(x / PAGINA), Math.floor(y / PAGINA)); }

  /** Intensidad media [0, 1] de la lluvia en las páginas visibles (las que el aire servido trae). */
  private lluviaVisible(): number {
    if (!this.aire?.size) return 0;
    const b = this.getViewportBounds();
    let suma = 0, n = 0;
    for (let py = Math.floor(b.minY / PAGINA); py <= Math.floor(b.maxY / PAGINA); py++) for (let px = Math.floor(b.minX / PAGINA); px <= Math.floor(b.maxX / PAGINA); px++) {
      const a = this.aire?.get(cellKey(px, py));
      if (a) { suma += intensidadLluvia(a.lluvia); n++; }
    }
    return n ? suma / n : 0;
  }

  /** Lluvia [0, 1] de la página bajo un punto de pantalla; `null` sin aire servido (llueve en todo el cuadro, como hoy). */
  private lluviaEnPantalla(sx: number, sy: number): number | null {
    if (!this.aire) return null;
    const w = this.screenToWorld(sx, sy), a = this.aire?.get(this.paginaDe(w.x, w.y));
    return a ? intensidadLluvia(a.lluvia) : 0;
  }

  /** Capas V23 activas cuyo dato trae la vista, en el orden del catálogo. */
  private capasV23Activas(): typeof CAPAS_V23[number][] {
    return CAPAS_V23.filter(meta => this.activeLayers?.has(meta.id) && (meta.id === 'hilos' ? this.reparto !== null : this.aire !== null));
  }

  /** Color CSS del dueño de una página (capa «Hilos»), memorizado por dueño. */
  private colorHilo(dueno: number): string {
    let c = this.coloresHilo.get(dueno);
    if (!c) { const [r, g, b] = colorDeDueno(dueno); c = `rgb(${r},${g},${b})`; this.coloresHilo.set(dueno, c); }
    return c;
  }

  /** Capas V23 del nivel cercano: un rectángulo por página (no por tesela) y un borde de 1 px donde cambia el dueño. */
  private drawCapasV23(g: CanvasRenderingContext2D, x0: number, x1: number, y0: number, y1: number, total: number): void {
    const capas = this.capasV23Activas();
    if (!capas.length) return;
    const alfa = Math.min(.36, .7 / Math.sqrt(Math.max(1, total)));
    g.save();
    for (const meta of capas) for (let py = Math.floor(y0 / PAGINA); py <= Math.floor(y1 / PAGINA); py++) for (let pxp = Math.floor(x0 / PAGINA); pxp <= Math.floor(x1 / PAGINA); pxp++) {
      const key = cellKey(pxp, py), left = Math.max(x0, pxp * PAGINA), top = Math.max(y0, py * PAGINA);
      const w = Math.min(x1 + 1, (pxp + 1) * PAGINA) - left, h = Math.min(y1 + 1, (py + 1) * PAGINA) - top;
      if (w <= 0 || h <= 0) continue;
      if (meta.id === 'hilos') {
        const dueno = this.reparto?.get(key);
        if (dueno === undefined) continue;
        g.globalAlpha = alfa; g.fillStyle = this.colorHilo(dueno); g.fillRect(left * ART, top * ART, w * ART, h * ART);
        g.globalAlpha = .8;
        if (this.reparto?.get(cellKey(pxp + 1, py)) !== dueno && (pxp + 1) * PAGINA <= x1 + 1) g.fillRect((pxp + 1) * PAGINA * ART - 1, top * ART, 1, h * ART);
        if (this.reparto?.get(cellKey(pxp, py + 1)) !== dueno && (py + 1) * PAGINA <= y1 + 1) g.fillRect(left * ART, (py + 1) * PAGINA * ART - 1, w * ART, 1);
        const migro = this.migraciones.get(key);
        if (migro !== undefined) {
          const vida = 1 - (performance.now() - migro) / MIGRACION_DESTELLO_MS;
          if (vida > 0) { g.globalAlpha = .45 * vida; g.fillStyle = css(P.paper); g.fillRect(left * ART, top * ART, w * ART, h * ART); }
        }
      } else {
        const a = this.aire?.get(key);
        if (!a) continue;
        g.globalAlpha = clamp01(a.humedadRelativa) * alfa; g.fillStyle = meta.color; g.fillRect(left * ART, top * ART, w * ART, h * ART);
        const lluvia = intensidadLluvia(a.lluvia);
        // Donde llueve, trazos de agua tramados en la página (fijos: la lluvia animada va en la atmósfera).
        if (lluvia > 0) {
          g.globalAlpha = .5; g.fillStyle = css(P.waterShallow);
          for (let y = top; y < top + h; y++) for (let x = left; x < left + w; x++) if (rnd(x, y, 1777) < lluvia * .35) g.fillRect(x * ART + 5, y * ART + 3, 1, 4);
        }
      }
    }
    g.restore();
  }

  /* ----------------- cachés de escena (lejos) ---------------- */

  private bodyGridInfo = { gx0: 0, gy0: 0, gw: 0, gh: 0, outside: [] as number[] };

  /** Rejilla de cubos por tesela con los cuerpos que pueden tapar/ser tapados: una vez por fotograma, O(cuerpos). */
  private indexBodies(bodies: readonly (RenderPerson | RenderAnimal)[], x0: number, x1: number, y0: number, y1: number): void {
    const gx0 = x0 - BODY_GRID_MARGIN, gy0 = y0 - BODY_GRID_MARGIN, gw = x1 - x0 + 1 + 2 * BODY_GRID_MARGIN, gh = y1 - y0 + 1 + 2 * BODY_GRID_MARGIN;
    if (this.bodyHead.length < gw * gh) this.bodyHead = new Int32Array(gw * gh);
    if (this.bodyNext.length < bodies.length) this.bodyNext = new Int32Array(Math.max(bodies.length, this.bodyNext.length * 2));
    this.bodyHead.fill(-1, 0, gw * gh);
    const outside: number[] = [];
    for (let i = 0; i < bodies.length; i++) {
      const body = bodies[i]!;
      const cx = Math.floor((body.x * ART + 8) / ART) - gx0, cy = Math.floor((body.y * ART + 12) / ART) - gy0;
      if (!(cx >= 0 && cy >= 0 && cx < gw && cy < gh)) { outside.push(i); continue; }
      this.bodyNext[i] = this.bodyHead[cy * gw + cx]!; this.bodyHead[cy * gw + cx] = i;
    }
    this.bodyGridInfo = { gx0, gy0, gw, gh, outside };
    this.perf.bodyGridBuilds++;
  }

  /** Decoración por tesela de la ventana visible: se rehace solo si cambia la rejilla, las estructuras o los límites. */
  private scenePropsFor(world: WorldView, x0: number, x1: number, y0: number, y1: number): SceneProps {
    const key = `${this.gridRevision}:${this.propsRevision}:${this.structureRevision}:${x0}:${x1}:${y0}:${y1}:${world.animals === undefined ? 1 : 0}`;
    const cached = this.sceneProps;
    if (cached && cached.key === key) return cached;
    this.perf.scenePropsBuilds++;
    const sprites: Sprite[] = [], animated: AnimatedTile[] = [];
    let visibleTiles = 0;
    for (let y = y0; y <= y1; y++) {
      for (let x = x0; x <= x1; x++) {
        const tile = this.tileAt(x, y);
        if (!tile) continue;
        visibleTiles++;
        const ox = x * ART, oy = y * ART;
        if (tile.terrain === 'water') {
          if (rnd(x, y, 712) > .6) animated.push({ kind: 0, tile, x, y });
        } else {
          if ((tile.feature === 'pool' || tile.feature === 'spring') && (tile.drinkingWater ?? 0) > .04) animated.push({ kind: 1, tile, x, y });
          if (tile.feature === 'reeds' || tile.feature === 'flowers') animated.push({ kind: 2, tile, x, y });
          if (tile.terrain !== 'shelter' && !this.structuredTiles.has(cellKey(x, y))) this.collectTrees(sprites, x, y, ox, oy);
        }
        if (world.animals === undefined && tile.species && (tile.fauna ?? 0) > .04) sprites.push({ kind: SpriteKind.Fauna, sortY: oy + 11, ax: ox + 8, ay: oy + 11, seed: 0, size: 0, person: null, tile });
      }
    }
    sprites.sort((a, b) => a.sortY - b.sortY);
    const props = sprites.filter(sprite => sprite.kind === SpriteKind.Tree);
    const fauna = sprites.filter(sprite => sprite.kind === SpriteKind.Fauna);
    return this.sceneProps = { key, visibleTiles, animated, sprites, props, fauna };
  }

  /** Capa estática de arbolado (pose fija, sin recortes): se repinta solo cuando cambia su `SceneProps`. */
  private blitCanopy(g: CanvasRenderingContext2D, props: SceneProps, x0: number, x1: number, y0: number, y1: number): void {
    const canvas = this.staticPropsCanvas ?? (this.staticPropsCanvas = document.createElement('canvas'));
    if (this.staticPropsOwner !== props || canvas.width !== this.scene.width || canvas.height !== this.scene.height) {
      if (canvas.width !== this.scene.width || canvas.height !== this.scene.height) { canvas.width = this.scene.width; canvas.height = this.scene.height; }
      const c = canvas.getContext('2d')!;
      c.imageSmoothingEnabled = false;
      c.clearRect(0, 0, canvas.width, canvas.height);
      c.save(); c.translate(-this.originX * ART, -this.originY * ART);
      for (const sprite of props.props) {
        c.drawImage(this.treeRaster(sprite.tree!, 1), Math.round(sprite.ax) - 16, Math.round(sprite.ay) - 44);
      }
      c.restore();
      this.staticPropsOwner = props; this.perf.canopyBuilds++;
    }
    // Solo la banda visible (con la misma holgura de copas altas que `visibleBounds`).
    const sx = Math.max(0, (x0 - this.originX - 1) * ART), sy = Math.max(0, (y0 - this.originY) * ART);
    const ex = Math.min(canvas.width, (x1 - this.originX + 2) * ART), ey = Math.min(canvas.height, (y1 - this.originY + 1) * ART + ART);
    if (ex > sx && ey > sy) { g.drawImage(canvas, sx, sy, ex - sx, ey - sy, sx + this.originX * ART, sy + this.originY * ART, ex - sx, ey - sy); this.drawCalls++; this.perf.canopyBlits++; }
  }

  /**
   * Salón modular (polyomino o rectangular) como un único `drawImage`: se hornea en un lienzo propio y solo se repinta si cambió
   * la estructura (firma completa) o, con animación, la pose de humo/brasas (≈ 12/s). Pixel a pixel igual que pintarlo directo.
   */
  private drawModularHall(g: CanvasRenderingContext2D, ext: ExtendedStructure, t: number, animate: boolean): void {
    const animated = animate && this.cam.zoom >= FAR_ZOOM;
    const pose = animated ? Math.floor(t * HALL_POSES_PER_SEC) : -1;
    let sig = this.hallSigs.get(ext);
    if (sig === undefined) { sig = `${tintBucket(ext.materialProfile?.tint)}:${ext.synergy?.kilnTier ?? 0}:${JSON.stringify(ext)}`; this.hallSigs.set(ext, sig); }
    const extent = structureExtent(ext);
    const left = extent.left - HALL_PAD.x, top = extent.top - HALL_PAD.top;
    const width = extent.right + HALL_PAD.x - left, height = extent.bottom + HALL_PAD.bottom - top;
    let slot = this.hallSlots.get(ext.id);
    if (!slot) {
      slot = { canvas: document.createElement('canvas'), sig: '', pose: -2, left, top };
      this.hallSlots.set(ext.id, slot);
      if (this.hallSlots.size > HALL_SLOT_LIMIT) { const oldest = this.hallSlots.keys().next().value!; const dead = this.hallSlots.get(oldest)!; dead.canvas.width = dead.canvas.height = 0; this.hallSlots.delete(oldest); }
    }
    if (slot.sig !== sig || slot.pose !== pose || slot.left !== left || slot.top !== top || slot.canvas.width !== width) {
      const canvas = slot.canvas;
      canvas.width = width; canvas.height = height; // redimensionar también limpia
      const c = canvas.getContext('2d')!;
      c.imageSmoothingEnabled = false;
      c.translate(-left, -top);
      paintModularHall(c, ext, pose >= 0 ? pose / HALL_POSES_PER_SEC : 0, animated);
      slot.sig = sig; slot.pose = pose; slot.left = left; slot.top = top;
      this.perf.hallBuilds++;
    }
    g.drawImage(slot.canvas, left, top); this.drawCalls++; this.perf.hallBlits++;
  }

  /* -------------------------- decorado vivo ------------------------ */

  private drawCastShadow(g: CanvasRenderingContext2D, sprite: Sprite): void {
    if (sprite.structure?.faseObra || sprite.structure?.piezas?.length) return;
    const height = sprite.kind === SpriteKind.Tree ? sprite.size : sprite.kind === SpriteKind.Structure ? 1.8 : .65;
    const width = sprite.kind === SpriteKind.Person ? 2.5 : 4;
    const { shadowX, shadowY, shadowAlpha } = this.lighting;
    g.fillStyle = css(P.shadow, shadowAlpha); g.beginPath();
    g.moveTo(sprite.ax - width, sprite.ay); g.lineTo(sprite.ax + width, sprite.ay);
    g.lineTo(sprite.ax + width + shadowX * height, sprite.ay + shadowY * height);
    g.lineTo(sprite.ax - width + shadowX * height, sprite.ay + shadowY * height); g.closePath(); g.fill();
    this.effects.shadows++;
  }

  private drawPlantMovement(g: CanvasRenderingContext2D, tile: Tile, t: number): void {
    if (this.reduceMotion || (tile.growth ?? tile.vegetation) < .25 || this.effects.vegetation >= VISUAL_BUDGET.vegetation || hash3(tile.x, tile.y, 813) % 3) return;
    const sway = Math.round(Math.sin(t * .8 + tile.x * .13 + tile.y * .07));
    const x = tile.x * ART + 8, y = tile.y * ART + 9;
    px(g, x, y - 3, 1, 4, css(P.reed)); px(g, x + sway, y - 5, 1, 3, css(P.reedLight));
    this.effects.vegetation++;
  }

  private drawAnimal(g: CanvasRenderingContext2D, animal: RenderAnimal, t: number): void {
    const v = animal.view;
    const phase = hash3(v.id.length, v.id.charCodeAt(v.id.length-1), 48) % 13;
    // En marcha la pose avanza con la distancia recorrida (una pose cada ANIMAL_STEP_TILES), no con el reloj.
    const rate = v.action === 'flee' || v.action === 'hunt' ? 10 : 6;
    const pose = animalPose(v, animal.moving, (animal.moving ? animal.stride / ANIMAL_STEP_TILES / rate : t) + phase, this.reduceMotion, this.actionActive || animal.moving);
    const traits = animalVisualTraits(v);
    // V23: sin especie, el cuerpo dibujado sale de la masa, la carnivoría y el agua; la talla, de la masa real.
    const plan = planDeFauna(v, this.tileAt(Math.round(animal.x), Math.round(animal.y))?.terrain === 'water');
    const escala = escalaDeFauna(v, plan);
    const key = animalSpriteKey(v, pose, traits, plan);
    let art = this.animalCache.get(key);
    if (!art) {
      art = document.createElement('canvas');
      art.width = art.height = 32;
      paintAnimal(art.getContext('2d')!, plan, v.action, pose, traits);
      this.cacheSprite(key, art, this.animalCache);
    }
    const x = Math.round(animal.x * ART + 8), y = Math.round(animal.y * ART + 12);
    g.save(); g.translate(x, y); if (animal.left) g.scale(-1, 1);
    if (escala === 1) g.drawImage(art, -16, -26);
    else g.drawImage(art, Math.round(-16 * escala), Math.round(-26 * escala), Math.round(32 * escala), Math.round(32 * escala));
    g.restore(); this.drawCalls++;
    if (!v.v23) return;
    const extraido = extraccionVisible(v, this.curr?.tick ?? 0);
    if (extraido) paintMarcaExtraccion(g, x + Math.round(5 * escala), y - Math.round(14 * escala), extraido);
    paintMiedo(g, x, y - Math.round(24 * escala), v.v23.miedo);
  }

  private structureRaster(structure: StructureView): HTMLCanvasElement {
    const blueprint = this.curr?.blueprints?.find(b => b.id === structure.blueprintId);
    const materials = blueprint?.cost;
    const generation = blueprint?.generation;
    // `stepStructures` irrigates the 4 cardinal neighbor tiles around a garden structure; check own cell + 4 neighbors.
    let ground = this.tileAt(structure.x, structure.y);
    for (const [dx, dy] of [[0, -1], [-1, 0], [1, 0], [0, 1]] as const) {
      const nb = this.tileAt(structure.x + dx, structure.y + dy);
      if (!nb) continue;
      const nbPlanted = (nb.cultivation ?? 0) > .08 && nb.vegetation > .1 && (nb.growth ?? nb.vegetation) > .15;
      const curPlanted = ground && (ground.cultivation ?? 0) > .08 && ground.vegetation > .1 && (ground.growth ?? ground.vegetation) > .15;
      if (nbPlanted && (!curPlanted || nb.moisture > (ground?.moisture ?? 0))) {
        ground = nb;
      }
    }
    let communityColor: string | undefined;
    let culture: { sharing: number; stewardship: number; openness: number } | undefined;
    if (structure.builderId && this.curr?.communities?.length) {
      const builder = this.curr.people.find(p => p.id === structure.builderId);
      const comm = builder?.communityId
        ? this.curr.communities.find(c => c.id === builder.communityId)
        : undefined;
      if (comm) { communityColor = comm.color; culture = comm.culture; }
    }
    if (!communityColor && this.curr?.communities?.length) {
      let bestDist = 18 * 18;
      for (const c of this.curr.communities) {
        const d2 = (c.x - structure.x) ** 2 + (c.y - structure.y) ** 2;
        if (d2 < bestDist) { bestDist = d2; communityColor = c.color; culture = c.culture; }
      }
    }
    const cisterns = structure.components.filter(c=>c==='cistern').length, granaries = structure.components.filter(c=>c==='granary').length;
    const waterLevel = clamp(Math.ceil(structure.water / Math.max(1, cisterns) / .6 * 6), 0, 6);
    const foodLevel = clamp(Math.ceil(structure.food / Math.max(1, granaries) / .7 * 4), 0, 4);
    const planted = ground && (ground.cultivation ?? 0) > .08 && ground.vegetation > .1 && (ground.growth ?? ground.vegetation) > .15;
    const cultKey = culture ? `${culture.sharing > .52 ? 1 : 0}${culture.stewardship > .52 ? 1 : 0}${culture.openness > .52 ? 1 : 0}` : '';
    const materialKey = `${tintBucket(structure.materialProfile?.tint)}:${structure.materialProfile?.tint ?? ''}:${(structure.materialProfile?.strength ?? 0) >= .65}:${(structure.materialProfile?.seal ?? 0) >= .65}:${structure.synergy?.kilnTier ?? 0}:${(structure.storedCompounds ?? []).filter(l => l.mass > 0).slice(0, 3).map(l => l.properties.colorHex).join(',')}`;
    const key = `structure:${materialKey}:${structure.components.slice().sort().join(',')}:${structure.condition < .3 ? 0 : structure.condition < .65 ? 1 : 2}:${waterLevel}:${foodLevel}:${materials?.wood ?? 0}:${materials?.stone ?? 0}:${generation ?? -1}:${communityColor ?? ''}:${cultKey}:${!!planted}:${(ground?.moisture ?? 0) > .3}`;
    let art = this.spriteCache.get(key);
    if (!art) { art = document.createElement('canvas'); art.width = art.height = 32; paintStructure(art.getContext('2d')!, structure, {materials,ground,generation,communityColor,culture}); this.cacheSprite(key, art); }
    return art;
  }

  private pushStructures(g: CanvasRenderingContext2D, world: WorldView, sprites: Sprite[], bounds: ViewBounds): void {
    const { x0, x1, y0, y1 } = bounds;
    const selected = this.selection?.kind === 'tile' ? this.selection : null;
    for (const structure of world.structures ?? []) {
      const ext = structure as ExtendedStructure, phase = ext.faseObra;
      const material = !ext.site && (phase || ext.piezas?.length);
      if (material && !ext.piezas?.length && !phase?.reparando && !selected) continue;
      const box = footprintBox(ext);
      if (box.x0 + box.w < x0 || box.x0 > x1 + 1 || box.y0 + box.h < y0 || box.y0 > y1 + 2) continue;
      const push = (extent: ReturnType<typeof structureExtent>, structureLayer?: StructureLayer): void => {
        const { left, right, top, bottom, foot } = extent;
        if (right <= x0 * ART || left >= (x1 + 1) * ART || bottom <= y0 * ART || top >= (y1 + 1) * ART) return;
        sprites.push({ kind: SpriteKind.Structure, sortY: foot, ax: (left + right) / 2, ay: foot, seed: 0, size: 0, person: null, structure, structureLayer });
      };
      if (material) {
        const count = sprites.length;
        if (ext.piezas?.length) {
          // La tinaja y la despensa van en la capa delantera: su caja entra en el descarte, el pie sigue siendo el de la capa.
          const { extent, layers } = materialStructureGeometry(ext), existencias = extentExistencias(ext);
          for (const layer of layers) {
            const e = layer.extent, delantera = existencias && e.foot === extent.foot;
            push(delantera ? { left: Math.min(e.left, existencias.left), right: Math.max(e.right, existencias.right),
              top: Math.min(e.top, existencias.top), bottom: Math.max(e.bottom, existencias.bottom), foot: e.foot } : e, layer);
          }
        }
        const reparando = phase?.reparando;
        if (reparando && reparando.x + 1 >= x0 && reparando.x <= x1 + 1 && reparando.y + 1 >= y0 && reparando.y <= y1 + 1) {
          const pie = pieReparacion(reparando);
          sprites.push({ kind: SpriteKind.Reparacion, sortY: pie, ax: reparando.x * ART + 8, ay: pie, seed: 0, size: 0, person: null, reparacion: reparando });
        }
        if (phase && selected && footprintCells(ext).some(c => c.x === selected.x && c.y === selected.y)) {
          if (phase.enRuinas) this.drawStructureMark(g, selected, 'ruin');
          else if (!phase.terminada) {
            this.drawStructureMark(g, selected, 'site');
            for (const cell of phase.pendientes) if (cell.x !== selected.x || cell.y !== selected.y) this.drawStructureMark(g, cell, 'site');
          }
        }
        if (sprites.length > count) this.visibleStructures++;
      } else {
        push(structureExtent(ext)); this.visibleStructures++;
      }
    }
  }

  /** V30: la cubierta, el andamio y las piezas de una obra se pintan una vez por capa y se vuelcan con un `drawImage`
   *  mientras la vista conserve el mismo objeto (entre ticks); antes cada fotograma repetía cientos de rellenos. */
  private drawObraMaterial(g: CanvasRenderingContext2D, ext: ExtendedStructure, vista: typeof paintStructureOverview,
    colorPieza: (id: number) => string, layer: StructureLayer | undefined, recorte: boolean): void {
    const capa = layer ?? materialStructureGeometry(ext);
    if (typeof document === 'undefined' || !Number.isFinite(capa.extent.left)) { vista(g, ext, colorPieza, layer, recorte, this.atomosSustancia); return; }
    const agua = nivelExistencias(ext.water), comida = nivelExistencias(ext.food);
    const MARGEN = 18, clave = `${vista === paintStructureFromPieces ? 'd' : 'p'}:${recorte ? 1 : 0}:${this.paleta.version}:${agua}:${comida}`;
    let porCapa = this.obraRasters.get(capa);
    if (!porCapa) { porCapa = new Map(); this.obraRasters.set(capa, porCapa); }
    // El andamio de una obra en montaje cubre toda su huella, no solo las piezas colocadas: los límites la incluyen.
    // Igual la tinaja y la despensa, que se apoyan en la fila delantera aunque esta aún no tenga pieza.
    const huella = ext.faseObra?.terminada === false || agua || comida ? footprintCells(ext) : [];
    const xs = huella.map(c => c.x), ys = huella.map(c => c.y);
    const ex = huella.length
      ? { left: Math.min(capa.extent.left, Math.min(...xs) * ART), right: Math.max(capa.extent.right, (Math.max(...xs) + 1) * ART),
        top: Math.min(capa.extent.top, Math.min(...ys) * ART - ART), bottom: Math.max(capa.extent.bottom, (Math.max(...ys) + 1) * ART) }
      : capa.extent;
    const left = Math.floor(ex.left) - MARGEN, top = Math.floor(ex.top) - MARGEN;
    let raster = porCapa.get(clave);
    if (!raster) {
      raster = document.createElement('canvas');
      raster.width = Math.ceil(ex.right) + MARGEN - left; raster.height = Math.ceil(ex.bottom) + MARGEN - top;
      const rg = raster.getContext('2d')!; rg.translate(-left, -top);
      vista(rg, ext, colorPieza, layer, recorte, this.atomosSustancia);
      porCapa.set(clave, raster);
    }
    g.drawImage(raster, left, top);
  }

  private drawStructure(g: CanvasRenderingContext2D, structure: StructureView, t = 0, still = false, layer?: StructureLayer, recorte = false): void {
    const ext = structure as ExtendedStructure, animate = !still && !this.reduceMotion && this.actionActive;
    const colorPieza = (id: number): string => css(deRgb(this.paleta.color(id) ?? LOTE_SIN_FICHA));
    if (!ext.site && (ext.faseObra || ext.piezas?.length)) {
      if (!ext.piezas?.length) return;
      const vista = still || this.cam.zoom < DETAIL_ZOOM ? paintStructureOverview : paintStructureFromPieces;
      this.drawObraMaterial(g, ext, vista, colorPieza, layer, recorte);
      this.drawCalls++;
      if (vista === paintStructureFromPieces && !ext.faseObra?.enRuinas && ext.faseObra?.terminada !== false
        && (!layer || layer.extent.foot === materialStructureGeometry(ext).extent.foot)) paintCompactAccessories(g, ext, t, animate, true);
      return;
    }
    if (ext.site) {
      paintConstructionSite(g, ext, ext.site, t, animate); this.drawCalls++;
      // Solo las piezas colocadas; las celdas sin pieza quedan como silueta pendiente, nunca como edificio terminado.
      if (ext.piezas?.length) paintPiezasColocadas(g, ext, colorPieza);
      const colocadas = new Set((ext.piezas ?? []).map(pz => `${pz.x},${pz.y}`));
      for (const cell of footprintCells(ext)) {
        if (colocadas.has(`${cell.x},${cell.y}`)) continue;
        g.save(); g.globalAlpha = .3; g.strokeStyle = css(P.paper); g.strokeRect(cell.x * ART + 1, cell.y * ART + 1, ART - 2, ART - 2); g.restore();
      }
      return;
    }
    if (isModular(ext)) { this.drawModularHall(g, ext, t, animate); return; }
    const art = this.structureRaster(structure);
    g.drawImage(art, Math.round(structure.x * ART + 8) - 16, Math.round(structure.y * ART + 13) - 29); this.drawCalls++;
    paintCompactAccessories(g, ext, t, animate, true);
    if (still) return;
    const previous = this.prev?.structures?.find(s => s.id === structure.id);
    if (!this.reduceMotion && this.actionActive && this.curr?.weather === 'rain' && previous && structure.water > previous.water
      && structure.components.includes('cistern') && this.effects.water < VISUAL_BUDGET.water) {
      const drop = Math.floor(t * 8) % 5;
      px(g, structure.x * ART + 19, structure.y * ART - 3 + drop, 1, 2, css(P.waterGleam));
      this.effects.water++;
    }
  }

  private drawStructureMark(g: CanvasRenderingContext2D, cell: { x: number; y: number }, kind: 'ruin' | 'site'): void {
    const x = cell.x * ART, y = cell.y * ART;
    const color = css(kind === 'ruin' ? P.trunk : P.paper, .8);
    for (const dx of [3, 10]) {
      px(g, x + dx, y + 12, 3, 1, color);
      if (kind !== 'ruin') px(g, x + dx + (dx === 3 ? 0 : 2), y + 10, 1, 3, color);
    }
  }

  private drawRipples(g: CanvasRenderingContext2D, x: number, y: number, ox: number, oy: number, t: number): void {
    const gleam = css(P.waterGleam, 0.32);
    for (let i = 0; i < 2; i++) {
      const base = rnd(x, y, 700 + i);
      const py = oy + 3 + Math.floor(rnd(x, y, 740 + i) * 10);
      const drift = this.reduceMotion ? 0 : Math.floor((t * 2.1 + base * 9) % 7);
      const pxs = ox + ((Math.floor(base * ART) + drift) % (ART - 3));
      px(g, pxs, py, 3, 1, gleam);
      px(g, pxs + 1, py + 1, 1, 1, css(P.waterGleam, 0.22));
    }
  }

  private drawReeds(g: CanvasRenderingContext2D, x: number, y: number, ox: number, oy: number, t: number): void {
    // Sólo en el agua que toca tierra: la orilla es donde crece el junco.
    if (!this.touchesLand(x, y)) return;
    const n = Math.floor(rnd(x, y, 810) * 4);
    for (let i = 0; i < n; i++) {
      const rx = ox + 2 + Math.floor(rnd(x, y, 830 + i) * (ART - 4));
      const ry = oy + 6 + Math.floor(rnd(x, y, 860 + i) * 6);
      const hgt = 4 + Math.floor(rnd(x, y, 890 + i) * 4);
      const phase = rnd(x, y, 920 + i) * 6.283;
      const sway = this.reduceMotion ? 0 : Math.round(Math.sin(t * 1.5 + phase));
      px(g, rx, ry - hgt, 1, hgt, css(P.reed));
      px(g, rx + sway, ry - hgt - 2, 1, 2, css(P.reedLight));
    }
  }

  private drawBerries(
    g: CanvasRenderingContext2D,
    x: number,
    y: number,
    ox: number,
    oy: number,
    food: number,
    t: number,
  ): void {
    const f = clamp01(food);
    if (f < 0.3) return;
    const bushes = f > 0.72 ? 2 : 1;
    for (let b = 0; b < bushes; b++) {
      const bx = ox + 3 + Math.floor(rnd(x, y, 950 + b) * (ART - 7));
      const by = oy + 6 + Math.floor(rnd(x, y, 980 + b) * 7);
      ellipse(g, bx + 2, by + 3, 3, 1.4, css(P.shadow, 0.16));
      ellipse(g, bx + 2, by, 3, 2.4, css(P.berryLeaf));
      ellipse(g, bx + 1, by - 1, 2, 1.4, css(lighten(P.berryLeaf, 0.18)));
      const berries = 2 + Math.round(f * 3);
      for (let i = 0; i < berries; i++) {
        const dx = bx + Math.floor(rnd(x, y, 1010 + b * 8 + i) * 5);
        const dy = by - 1 + Math.floor(rnd(x, y, 1050 + b * 8 + i) * 4);
        const twinkle = !this.reduceMotion && (Math.floor(t * 1.1 + i + b) & 3) === 0;
        px(g, dx, dy, 1, 1, css(twinkle ? P.berryLight : P.berry));
      }
    }
  }

  private collectTrees(sprites: Sprite[], x: number, y: number, ox: number, oy: number): void {
    const tile = this.tileAt(x, y);
    if (!tile) return;
    const sprite = this.treeSprite(tile, ox, oy);
    if (sprite) sprites.push(sprite);
  }

  private treeSprite(tile: Tile, ox = tile.x * ART, oy = tile.y * ART): Sprite | null {
    const form = this.treeForms.get(tile);
    if (!form) return null;
    const {x,y} = tile;
    // One visible woody patch per occupied cell; coordinate/variety jitter is stable while stocks change.
    const seed = hash3(x, y, 1220 + form.variant * 83);
    const patch = rnd(Math.floor(x / 3), Math.floor(y / 3), 1141);
    const ax = ox + 2 + Math.round(rnd(x, y, 1100 + form.variant) * 8 + patch * 3);
    const ay = oy + 6 + Math.round(rnd(x, y, 1140 + form.variant) * 7);
    return { kind: SpriteKind.Tree, sortY: ay, ax, ay, seed, size: form.height / ART,
      person: null, feature: form.kind, tree: form, tile };
  }

  private cacheSprite(key: string, canvas: HTMLCanvasElement, cache = this.spriteCache): void {
    this.spriteBytes += canvas.width * canvas.height * 4;
    cache.set(key, canvas); this.spriteBuilds++;
  }

  private treeRaster(form: TreeForm, pose: number): HTMLCanvasElement {
    const key = `tree:${form.kind}:${form.variant}:${form.height}:${form.width}:${form.foliage}:${pose}`;
    let art = this.spriteCache.get(key);
    if (!art) {
      art = document.createElement('canvas'); art.width = 32; art.height = 48;
      paintTree(art.getContext('2d')!, form, pose); this.cacheSprite(key, art);
    }
    return art;
  }

  private drawCachedTree(g: CanvasRenderingContext2D, sprite: Sprite, t: number, occluded = false): void {
    const moving = this.graphicsSettings?.vegetationSway !== false && !this.reduceMotion && sprite.seed % 11 === 0 && this.effects.vegetation < VISUAL_BUDGET.vegetation;
    if (moving) this.effects.vegetation++;
    const pose = moving ? Math.round(Math.sin(t * .65 + sprite.ax * .013 + sprite.ay * .007) + 1) : 1;
    const art = this.treeRaster(sprite.tree!, pose);
    // A cutaway is a viewing aid: the body, stock, position and hit target remain unchanged.
    if (occluded) { g.save(); g.globalAlpha = .38; }
    g.drawImage(art, Math.round(sprite.ax) - 16, Math.round(sprite.ay) - 44); this.drawCalls++;
    if (occluded) g.restore();
  }

  /** At most two representatives per occupied cell; stock and migration remain server data. */
  private drawFauna(g: CanvasRenderingContext2D, tile: Tile, t: number): void {
    const species = tile.species, stock = tile.fauna ?? 0;
    if (!species || stock <= .04) return;
    const count = stock > .65 ? 2 : 1;
    for (let i=0;i<count;i++) {
      const x = tile.x*ART+4+Math.floor(rnd(tile.x,tile.y,2010+i)*8), y = tile.y*ART+7+i*5;
      const pose = this.reduceMotion ? 0 : Math.floor(t*1.6 + rnd(tile.x,tile.y,2040+i)*4)%2;
      if (species === 'fish') {
        ellipse(g,x,y,3,1.5,css(P.waterGleam,.8)); px(g,x-4,y-1+pose,2,2,css(P.waterGleam,.7)); px(g,x+2,y,1,1,css(P.waterDeep));
      } else if (species === 'hare') {
        ellipse(g,x,y+2,3,1,css(P.shadow,.2)); ellipse(g,x,y,3,2,css(P.soilLight));px(g,x+1,y-4-pose,1,3,css(P.paper));px(g,x+3,y-4,1,3,css(P.soilLight));px(g,x+2,y-1,1,1,css(P.ink));px(g,x-3,y,1,1,css(P.paper));
      } else {
        const deer = species === 'deer', coat = deer ? P.soil : P.trunkLight;
        ellipse(g,x,y+4,5,1.5,css(P.shadow,.2));ellipse(g,x,y,4,2.5,css(coat));
        px(g,x-3,y+1,1,3,css(darken(coat,.25)));px(g,x+2,y+1,1,3,css(darken(coat,.25)));
        px(g,x+3,y-3,3,3,css(lighten(coat,.12)));px(g,x+4,y-2,1,1,css(P.ink));
        if(deer){px(g,x+3,y-6,1,3,css(P.trunk));px(g,x+5,y-6,1,3,css(P.trunk));px(g,x+2,y-6,4,1,css(P.trunk));}
        else {px(g,x+5,y,2,1,css(P.paper));px(g,x-4,y-1-pose,1,2,css(P.trunk));}
      }
    }
  }

  private drawPlaces(
    g: CanvasRenderingContext2D,
    places: readonly PlaceView[],
    x0: number,
    x1: number,
    y0: number,
    y1: number,
  ): void {
    if (this.cam.zoom < DETAIL_ZOOM) return;
    for (const place of places) {
      const px0 = Math.floor(place.x);
      const py0 = Math.floor(place.y);
      if (px0 < x0 || px0 > x1 || py0 < y0 || py0 > y1) continue;
      const cx = place.x * ART + ART / 2;
      const cy = place.y * ART + ART / 2;
      if (place.gatherings <= 0 || this.structuredTiles.has(cellKey(px0, py0))) continue;
      ellipse(g, cx, cy, 3, 2, css(P.shadow, .35));
      px(g, Math.round(cx) - 1, Math.round(cy) - 1, 2, 2, css(P.amber, .72));
    }
  }

  private capasTeselaActivas(): (typeof MAP_LAYER_CATALOG)[number][] {
    return MAP_LAYER_CATALOG.filter(({ id }) => id !== 'densidad-fauna' && id !== 'oficios' && id !== 'reacciones' && this.activeLayers?.has(id));
  }

  private drawActiveLayers(g: CanvasRenderingContext2D, x0: number, x1: number, y0: number, y1: number): void {
    const layers = this.capasTeselaActivas();
    const v23 = this.capasV23Activas().length;
    if (layers.length) {
      g.save();
      for (const meta of layers) {
        g.fillStyle = meta.color;
        for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
          const tile = this.tileAt(x, y); if (!tile) continue;
          const intensity = this.layerIntensity(meta, tile, x, y);
          if (intensity === null) continue;
          g.globalAlpha = clamp01(intensity) * Math.min(.36, .7 / Math.sqrt(layers.length + v23));
          g.fillRect(x * ART, y * ART, ART, ART);
        }
      }
      g.restore();
    }
    if (v23) this.drawCapasV23(g, x0, x1, y0, y1, layers.length + v23);
  }

  /** Intensidad 0..1 de una capa en una tesela; `null` = sin evidencia (geología sin semilla recibida): no se pinta. */
  private layerIntensity(meta: (typeof MAP_LAYER_CATALOG)[number], tile: Tile, x: number, y: number): number | null {
    if (meta.id === 'moisture') return tile.moisture;
    if (meta.id === 'activeRegions') return this.vivas?.has(claveRegion(x, y)) ? 1 : 0;
    if (meta.id === 'geology') {
      if (this.worldSeed === undefined) return null;
      const geology = geologyAt(this.worldSeed, x, y, tile.biome, tile.feature);
      return Math.max(geology.Fe, geology.Ca, geology.S);
    }
    if (meta.id === 'hilos') return this.reparto?.has(this.paginaDe(x, y)) ? 1 : null;
    if (meta.id === 'aire') { const a = this.aire?.get(this.paginaDe(x, y)); return a ? a.humedadRelativa : null; }
    if (meta.id === 'agotamiento') {
      if (tile.fertility === undefined || !Number.isFinite(tile.fertility)) return null;
      const base = this.fertilidadInicial?.get(cellKey(tile.x, tile.y));
      return base === undefined ? null : Math.max(0, base - tile.fertility);
    }
    if (meta.legacyCapa) { const capa = meta.legacyCapa as LegacyCapa; return posicionEnRampa(valorCrudo(tile, capa), capa); }
    return 0;
  }

  /* ------------------ niveles lejano y mapa ------------------ */

  /**
   * Nivel lejano y mapa: todo se dibuja directo en el panel con la transformación arte→pantalla (sin lienzo de escena).
   * Capas de datos (una imagen de 1 px por tesela), lugares, copas por trozos (lejano), estructuras quietas y cuerpos
   * cacheados (lejano) o puntos (mapa). El coste por fotograma lo acotan los trozos y cuerpos visibles, no las teselas.
   */
  private drawFar(world: WorldView, people: RenderPerson[], animals: RenderAnimal[], t: number, tier: LodTier): void {
    const ctx = this.ctx, k = this.cam.zoom * this.dpr / ART;
    const v = this.visibleBounds();
    const x0 = Math.max(this.originX, v.x0), x1 = Math.min(this.originX + this.worldW - 1, v.x1);
    const y0 = Math.max(this.originY, v.y0), y1 = Math.min(this.originY + this.worldH - 1, v.y1);
    this.perf.farFrames++;
    this.visibleTiles = Math.max(0, x1 - x0 + 1) * Math.max(0, y1 - y0 + 1);
    this.effects.water = this.effects.vegetation = this.effects.shadows = 0; this.senalesOficio = 0;
    this.bodyCutaways = 0;
    ctx.save();
    ctx.setTransform(k, 0, 0, k, (this.cssW / 2 - this.cam.x * this.cam.zoom) * this.dpr, (this.cssH / 2 - this.cam.y * this.cam.zoom) * this.dpr);
    ctx.imageSmoothingEnabled = false;
    this.drawLayerImage(ctx, 'data');
    this.drawHeatImage(ctx);
    this.drawPlaces(ctx, world.places, x0, x1, y0, y1);
    if (tier === 'far') this.drawCanopy(ctx, x0, x1, y0, y1, k);
    this.visibleStructures = 0;
    const sprites: Sprite[] = [];
    this.pushStructures(ctx, world, sprites, { x0, x1, y0, y1 });
    if (tier === 'far') this.pushLotes(world, sprites, x0, x1, y0, y1);
    else this.drawLotesCalientes(ctx, world, x0, x1, y0, y1);
    this.visibleAnimals = 0;
    for (const animal of animals) if (animal.x >= x0 && animal.x <= x1 && animal.y >= y0 && animal.y <= y1) {
      this.visibleAnimals++;
      const ay = animal.y * ART + 12;
      sprites.push({ kind: SpriteKind.Animal, sortY: ay, ax: animal.x * ART + 8, ay, seed: 0, size: 0, person: null, animal });
    }
    for (const person of people) if (person.x >= x0 - 2 && person.x <= x1 + 2 && person.y >= y0 - 2 && person.y <= y1 + 2) {
      const ay = person.y * ART + 12;
      sprites.push({ kind: SpriteKind.Person, sortY: ay, ax: person.x * ART + 8, ay, seed: person.seed, size: 0, person });
    }
    sprites.sort((a, b) => a.sortY - b.sortY);
    for (const s of sprites) {
      if (s.structure) this.drawStructure(ctx, s.structure, t, true, s.structureLayer);
      else if (s.reparacion) paintCaballete(ctx, s.reparacion);
      else if (s.lote) this.drawLote(ctx, s.lote, s.ax, s.ay, t, s.figuraLote);
      else if (s.person || s.animal) {
        this.perf.bodiesDrawn++;
        if (tier === 'map') this.drawBodyDot(ctx, s, Math.max(2 / k, 4));
        else if (s.person) this.drawPerson(ctx, s.person, t);
        else this.drawAnimal(ctx, s.animal!, t);
      }
    }
    if (tier === 'far') this.settlePersonSprites();
    this.drawLayerImage(ctx, 'legacy');
    this.layerDirty.length = 0;
    ctx.restore();
  }

  /** Mapa: un punto con contorno por cuerpo (≥ 2 px de pantalla). */
  private drawBodyDot(g: CanvasRenderingContext2D, { ax, ay, person, animal }: Sprite, unit: number): void {
    const view = animal?.view, species = view?.species;
    const fill = person ? this.personDotColor(person.view) : view?.v23 ? pelajeDeLinaje(view.v23.linaje)
      : species === 'deer' ? css(P.soil) : species === 'boar' || species === 'wolf' ? css(P.trunkLight) : css(P.soilLight);
    const size = person ? unit * 1.5 : unit, y = ay - 4;
    g.fillStyle = '#231710'; g.fillRect(ax - size / 2 - unit / 4, y - size - unit / 4, size + unit / 2, size + unit / 2);
    g.fillStyle = fill; g.fillRect(ax - size / 2, y - size, size, size);
    this.drawCalls++;
  }
  /** Color de un habitante en el mapa: S e I con sus colores; el resto, el de su comunidad o el de su ropa. */
  private personDotColor(view: PersonView): string {
    if (view.role === 'S') return css(P.amber);
    if (view.role === 'I') return css(P.coral);
    const community = view.communityId ? this.communityColors.get(view.communityId) : undefined;
    return css(parseColor(community ?? view.color ?? '', P.neutralCloth));
  }

  /**
   * Copas de un trozo de 8×8, cacheadas por contenido. V31: se hornean una sola vez a escala 1 (el pixel-art de cerca) con
   * su cadena de mips, y se vuelca el nivel que pide la escala con la misma regla que el suelo (`mipLevel`): sin escala
   * cuantizada en octavos ni rehorneado al asentar el zoom.
   */
  private drawCanopy(g: CanvasRenderingContext2D, x0: number, x1: number, y0: number, y1: number, _k: number): void {
    const level = this.terrainLevel();
    // Las copas suben hasta ~2,5 teselas por encima de su casilla: se incluye una fila de trozos más abajo.
    const cx0 = Math.floor(Math.max(x0 - 1, this.originX) / CHUNK_ART_TILES), cx1 = Math.floor(Math.min(x1 + 1, this.originX + this.worldW - 1) / CHUNK_ART_TILES);
    const cy0 = Math.floor(Math.max(y0, this.originY) / CHUNK_ART_TILES), cy1 = Math.floor(Math.min(y1 + 3, this.originY + this.worldH - 1) / CHUNK_ART_TILES);
    // Una ventana chica (el encuadre de prueba, o un pueblo) se hornea entera: el pixel-art lejano coincide con el cercano.
    // Una ventana grande se reparte: un zoom no hornea cientos de copas en el mismo fotograma. V31: el presupuesto cuenta solo
    // el tiempo de hornear (no el de volcar), si no, con fotogramas lentos las últimas filas no se horneaban nunca.
    // V31: una ventana grande comparte el presupuesto del fotograma (el que dejó el suelo); lo visible no se expulsa.
    // V31: todo el horneado de copas del fotograma (también el de un encuadre pequeño) sale del presupuesto compartido; solo
    // fuera de un fotograma (las pruebas que dibujan a mano) una ventana pequeña se hornea entera.
    const budget: BakeBudget = this.frameBudget ?? ((cx1 - cx0 + 1) * (cy1 - cy0 + 1) <= 128 ? { left: Infinity } : { left: BAKE_BUDGET_MS });
    const visible = new Set<string>();
    for (let cy = cy0; cy <= cy1; cy++) for (let cx = cx0; cx <= cx1; cx++) visible.add(`${cx}:${cy}`);
    this.canopyCache.protect(visible); this.shielded.canopy = visible;
    g.imageSmoothingEnabled = level > 0; g.imageSmoothingQuality = 'low';
    let deferred = false;
    for (let cy = cy0; cy <= cy1; cy++) for (let cx = cx0; cx <= cx1; cx++) {
      const entry = this.canopyFor(cx, cy, budget);
      if (this.canopyDeferred) { deferred = true; this.canopyDeferred = false; }
      if (!entry?.canvas) continue;
      const source = level === 0 ? entry.canvas : entry.mips[Math.min(level, entry.mips.length) - 1];
      if (!source || source.width === 0) continue;
      g.drawImage(source, cx * CHUNK_ART_TILES * ART - CANOPY_PAD.left, cy * CHUNK_ART_TILES * ART - CANOPY_PAD.top,
        CHUNK_ART_TILES * ART + CANOPY_PAD.left + CANOPY_PAD.right, CHUNK_ART_TILES * ART + CANOPY_PAD.top + CANOPY_PAD.bottom);
      this.drawCalls++; this.perf.canopyBlits++;
    }
    // Copas que esperan presupuesto: el fotograma siguiente las sigue horneando (el trabajo pendiente no se da por terminado).
    if (deferred) this.bakePending = true;
    g.imageSmoothingEnabled = false;
  }

  /** V31: copas vigentes del trozo `cx:cy`, horneándolas si hace falta y queda presupuesto de horneado. */
  private canopyFor(cx: number, cy: number, budget: BakeBudget): CanopyChunk | undefined {
    const key = `${cx}:${cy}`, stamp = this.chunkStamp.get(key);
    if (stamp === undefined) return undefined;
    let entry = this.canopyCache.get(key);
    if (!entry || entry.stamp !== stamp || entry.structureRevision !== this.footprintRevision) {
      if (budget.left > 0) {
        const t0 = performance.now();
        entry = this.buildCanopy(key, cx * CHUNK_ART_TILES, cy * CHUNK_ART_TILES, stamp, entry);
        budget.left -= performance.now() - t0;
      } else this.canopyDeferred = true;
    }
    return entry;
  }

  private buildCanopy(cacheKey: string, x0: number, y0: number, stamp: number, entry: CanopyChunk | undefined): CanopyChunk {
    const sprites: Sprite[] = [];
    let sig = '';
    for (let y = y0; y < y0 + CHUNK_ART_TILES; y++) for (let x = x0; x < x0 + CHUNK_ART_TILES; x++) {
      const tile = this.terrainNeighbour(x, y);
      if (!tile || tile.terrain === 'water' || tile.terrain === 'shelter' || this.structuredTiles.has(cellKey(x, y))) continue;
      const tree = this.treeSprite(tile);
      if (tree) { sprites.push(tree); sig += `${x},${y}:${formKey(tree.tree)};`; }
    }
    const result: CanopyChunk = entry ?? { sig: '', stamp, structureRevision: this.footprintRevision, canvas: null, mips: [] };
    result.stamp = stamp; result.structureRevision = this.footprintRevision;
    if (entry && entry.sig === sig && (entry.canvas === null || entry.canvas.width > 0)) return entry;
    result.sig = sig;
    if (!sprites.length) {
      if (result.canvas) result.canvas.width = result.canvas.height = 0;
      for (const mip of result.mips) mip.width = mip.height = 0;
      result.canvas = null; result.mips = [];
    } else {
      const width = CHUNK_ART_TILES * ART + CANOPY_PAD.left + CANOPY_PAD.right, height = CHUNK_ART_TILES * ART + CANOPY_PAD.top + CANOPY_PAD.bottom;
      const canvas = result.canvas && result.canvas.width > 0 ? result.canvas : document.createElement('canvas');
      canvas.width = width; canvas.height = height; // también limpia
      const c = canvas.getContext('2d')!;
      c.imageSmoothingEnabled = false;
      c.setTransform(1, 0, 0, 1, -(x0 * ART - CANOPY_PAD.left), -(y0 * ART - CANOPY_PAD.top));
      sprites.sort((a, b) => a.sortY - b.sortY);
      for (const sprite of sprites) {
        c.drawImage(this.treeRaster(sprite.tree!, 1), Math.round(sprite.ax) - 16, Math.round(sprite.ay) - 44);
      }
      c.setTransform(1, 0, 0, 1, 0, 0);
      result.canvas = canvas;
      result.mips = buildMipChain(canvas, undefined, result.mips);
      this.perf.canopyBuilds++;
    }
    this.perf.canopyChunkBuilds++;
    if (!entry) this.canopyCache.set(cacheKey, result);
    return result;
  }

  /**
   * Nivel mapa (V31): bloques de `MAP_BLOCK` teselas a `MAP_ART` px/tesela, compuestos con el nivel 1 de la cadena de mips
   * de cada trozo (suelo + copas: el MISMO raster canónico que se ve cerca y lejos) y volcados con su propia cadena de mips,
   * elegida con la misma regla (`mipLevel`) que el suelo lejano. Un bloque al que aún le falta algún trozo por hornear no se
   * inventa: se sigue viendo su composición anterior o, si nunca la tuvo, niebla. Se compone primero lo del centro.
   */
  private drawMapChunks(ctx: CanvasRenderingContext2D): void {
    this.applyCacheChanges();
    if (!this.worldW || !this.worldH) { this.bakePending = false; this.mapCache.protect(null); this.shielded.map = null; return; }
    // V31: el mismo presupuesto del fotograma (lo que dejaron la ventana y la firma); fuera de `frame`, uno propio.
    const v = this.visibleBounds(), budget: BakeBudget = this.frameBudget ?? { left: MAP_BAKE_BUDGET_MS };
    const bx0 = Math.floor(Math.max(v.x0, this.originX) / MAP_BLOCK), bx1 = Math.floor(Math.min(v.x1, this.originX + this.worldW - 1) / MAP_BLOCK);
    const by0 = Math.floor(Math.max(v.y0, this.originY) / MAP_BLOCK), by1 = Math.floor(Math.min(v.y1, this.originY + this.worldH - 1) / MAP_BLOCK);
    const zoom = this.cam.zoom, dpr = this.dpr;
    // Nivel del trozo (16 px/tesela) que pide la escala; el bloque ya es su nivel 1 (`lodTier` garantiza que es ≥ 1).
    const level = Math.max(0, this.terrainLevel() - 1);
    const mx = this.cam.x / MAP_BLOCK - .5, my = this.cam.y / MAP_BLOCK - .5, order: { bx: number; by: number; d: number }[] = [];
    for (let by = by0; by <= by1; by++) for (let bx = bx0; bx <= bx1; bx++) order.push({ bx, by, d: Math.abs(bx - mx) + Math.abs(by - my) });
    order.sort((a, b) => a.d - b.d);
    // V31: los bloques a la vista no se expulsan para componer otro (a 4K y z4 hay ≈ 510 frente a un tope de 256): la caché
    // crece mientras se vean y solo desaloja bloques fuera del encuadre. Antes la LRU tiraba bloques visibles y los volvía a
    // componer en el fotograma siguiente, sin fin, con la cámara quieta.
    const shield = new Set(order.map(({ bx, by }) => `${bx}:${by}`)); this.mapCache.protect(shield); this.shielded.map = shield;
    ctx.save();
    ctx.imageSmoothingEnabled = true; ctx.imageSmoothingQuality = 'low';
    // V31: UNA transformación continua (mundo → píxel físico) para todos los bloques, sin redondear cada borde. Con bordes
    // redondeados uno a uno, un cambio de zoom ínfimo (z5 frente a z5·(1+1e-9)) movía en bloque medio píxel y cambiaba el
    // 60 % de los píxeles. Canvas2D no suaviza el borde de un `drawImage` alineado a los ejes: dos bloques que comparten
    // arista cubren cada píxel exactamente una vez (sin juntas ni solapes) y el interior se muestrea igual que una imagen.
    ctx.setTransform(zoom * dpr, 0, 0, zoom * dpr, (this.cssW / 2 - this.cam.x * zoom) * dpr, (this.cssH / 2 - this.cam.y * zoom) * dpr);
    let pending = false;
    for (const { bx, by } of order) {
      const signature = this.mapBlockSignature(bx, by), key = `${bx}:${by}`;
      let block = this.mapCache.get(key);
      if (signature === null) {
        // Sin sellos todavía (la ventana se está firmando): se conserva la composición anterior; si no, nada conocido.
        if (!this.pendingPrep?.length || !block) continue;
        pending = true;
      } else if (!block || block.signature !== signature) {
        // Con el presupuesto agotado (también si es 0) no se prepara, hornea, copia ni compone nada más este fotograma.
        const built = budget.left > 0 ? this.buildMapBlock(key, bx, by, signature, block, budget) : null;
        if (built) block = built; else pending = true;
      }
      if (!block || block.canvas.width === 0) continue;
      const source = level === 0 ? block.canvas : block.mips[Math.min(level, block.mips.length) - 1];
      if (!source || source.width === 0) continue;
      ctx.drawImage(source, block.x, block.y, MAP_BLOCK, MAP_BLOCK); this.drawCalls++;
    }
    ctx.restore();
    this.bakePending = pending || !!this.pendingPrep?.length || this.cacheChanges !== null;
  }

  /** V31: trozos (en unidades de trozo) cuyo arte cae dentro de un bloque: los suyos y un anillo (copas que desbordan). */
  private mapBlockRange(bx: number, by: number): { cx0: number; cx1: number; cy0: number; cy1: number; core: { cx0: number; cx1: number; cy0: number; cy1: number } } {
    const per = MAP_BLOCK / CHUNK_ART_TILES, cx0 = bx * per, cy0 = by * per;
    return { cx0: cx0 - 1, cx1: cx0 + per, cy0: cy0 - 1, cy1: cy0 + per, core: { cx0, cx1: cx0 + per - 1, cy0, cy1: cy0 + per - 1 } };
  }

  /** Firma de un bloque: paleta, huellas de obra y sellos de sus trozos y del anillo. `null` = nada conocido en el bloque. */
  private mapBlockSignature(bx: number, by: number): string | null {
    const r = this.mapBlockRange(bx, by), stamps: number[] = [];
    let known = false;
    for (let cy = r.cy0; cy <= r.cy1; cy++) for (let cx = r.cx0; cx <= r.cx1; cx++) {
      const key = `${cx}:${cy}`, stamp = this.chunkStamp.get(key) ?? 0;
      stamps.push(stamp);
      if (!known && stamp && cx >= r.core.cx0 && cx <= r.core.cx1 && cy >= r.core.cy0 && cy <= r.core.cy1 && this.chunkKnown(key)) known = true;
    }
    return known ? `${this.paleta.version}:${this.footprintRevision}:${stamps.join(',')}` : null;
  }

  /** ¿Tiene el trozo alguna tesela conocida? (sus referencias selladas, sin el borde). */
  private chunkKnown(key: string): boolean {
    const refs = this.chunkRefs.get(key);
    if (!refs) return false;
    const n = CHUNK_ART_TILES + 2;
    for (let y = 1; y <= CHUNK_ART_TILES; y++) for (let x = 1; x <= CHUNK_ART_TILES; x++) if (refs[y * n + x]) return true;
    return false;
  }

  /**
   * V31: piezas del mapa de un trozo (nivel 1 de su suelo y de sus copas), vigentes para su sello. Hornea el trozo y sus copas
   * si hace falta y queda tiempo; `null` si no llegó (`deadline`). Se guardan aparte del raster completo para que un tick que
   * toca un trozo no obligue a rehornear los otros quince del bloque.
   */
  private mapPiece(cx: number, cy: number, ground: boolean, canopy: boolean, budget: BakeBudget): MapPiece | null {
    const key = `${cx}:${cy}`, stamp = this.chunkStamp.get(key);
    let piece = this.mapPieces.get(key);
    if (!piece) { piece = { groundStamp: -1, paletteVersion: -1, canopyStamp: -1, structureRevision: -1, ground: null, canopy: null }; this.mapPieces.set(key, piece); }
    if (stamp === undefined) return piece.ground || piece.canopy ? (this.clearPiece(piece), piece) : piece;
    if (ground && (piece.groundStamp !== stamp || piece.paletteVersion !== this.paleta.version)) {
      if (!this.chunkKnown(key)) piece.ground = this.copyInto(piece.ground, null);
      else {
        let chunk = this.terrainCache.get(key);
        if (!chunk || chunk.stamp !== stamp || chunk.paletteVersion !== this.paleta.version || chunk.canvas.width === 0) {
          if (budget.left <= 0) return null;
          const t0 = performance.now();
          chunk = this.bakeChunk(key, chunk, stamp);
          budget.left -= performance.now() - t0;
        }
        // V31: la copia también se cobra al presupuesto del fotograma (y no se hace con él agotado).
        if (budget.left <= 0) return null;
        const t0 = performance.now();
        piece.ground = this.copyInto(piece.ground, chunk.mips[0] ?? null);
        budget.left -= performance.now() - t0;
      }
      piece.groundStamp = stamp; piece.paletteVersion = this.paleta.version;
    }
    if (canopy && (piece.canopyStamp !== stamp || piece.structureRevision !== this.footprintRevision)) {
      if (budget.left <= 0) return null;
      const entry = this.canopyFor(cx, cy, budget);
      if (entry?.stamp !== stamp || entry.structureRevision !== this.footprintRevision) return null;
      if (budget.left <= 0 && entry.canvas) return null;
      const t0 = performance.now();
      piece.canopy = this.copyInto(piece.canopy, entry.canvas ? entry.mips[0] ?? null : null);
      budget.left -= performance.now() - t0;
      piece.canopyStamp = stamp; piece.structureRevision = this.footprintRevision;
    }
    return piece;
  }

  private clearPiece(piece: MapPiece): void {
    piece.ground = this.copyInto(piece.ground, null); piece.canopy = this.copyInto(piece.canopy, null);
    piece.groundStamp = piece.canopyStamp = piece.paletteVersion = piece.structureRevision = -1;
  }

  /** Copia `source` en `target` (reutilizándolo); `null` libera `target`. */
  private copyInto(target: HTMLCanvasElement | null, source: HTMLCanvasElement | null): HTMLCanvasElement | null {
    if (!source || source.width === 0) { if (target) target.width = target.height = 0; return null; }
    const canvas = target ?? document.createElement('canvas');
    if (canvas.width !== source.width || canvas.height !== source.height) { canvas.width = source.width; canvas.height = source.height; }
    const c = canvas.getContext('2d')!;
    c.globalCompositeOperation = 'copy'; c.imageSmoothingEnabled = false; c.drawImage(source, 0, 0); c.globalCompositeOperation = 'source-over';
    return canvas;
  }

  /** Compone un bloque del mapa si todas sus piezas están listas (si no, `null` y se sigue viendo el anterior o niebla). */
  private buildMapBlock(key: string, bx: number, by: number, signature: string, block: MapChunk | undefined, budget: BakeBudget): MapChunk | null {
    const r = this.mapBlockRange(bx, by), grounds: { cx: number; cy: number; canvas: HTMLCanvasElement }[] = [], canopies: { cx: number; cy: number; canvas: HTMLCanvasElement }[] = [];
    for (let cy = r.core.cy0; cy <= r.core.cy1; cy++) for (let cx = r.core.cx0; cx <= r.core.cx1; cx++) {
      const piece = this.mapPiece(cx, cy, true, false, budget);
      if (!piece) return null;
      if (piece.ground) grounds.push({ cx, cy, canvas: piece.ground });
    }
    for (let cy = r.cy0; cy <= r.cy1; cy++) for (let cx = r.cx0; cx <= r.cx1; cx++) {
      const piece = this.mapPiece(cx, cy, false, true, budget);
      if (!piece) return null;
      if (piece.canopy) canopies.push({ cx, cy, canvas: piece.canopy });
    }
    // V31: componer el bloque y promediar sus mips también se cobra al presupuesto; agotado, se sigue el fotograma siguiente.
    if (budget.left <= 0) return null;
    const composeAt = performance.now();
    const size = MAP_BLOCK * MAP_ART, x0 = bx * MAP_BLOCK, y0 = by * MAP_BLOCK, half = ART / MAP_ART;
    const canvas = block && block.canvas.width > 0 ? block.canvas : document.createElement('canvas');
    if (canvas.width !== size || canvas.height !== size) { canvas.width = size; canvas.height = size; }
    const c = canvas.getContext('2d')!;
    c.setTransform(1, 0, 0, 1, 0, 0); c.clearRect(0, 0, size, size); c.imageSmoothingEnabled = false;
    for (const ground of grounds) c.drawImage(ground.canvas, (ground.cx * CHUNK_ART_TILES - x0) * MAP_ART, (ground.cy * CHUNK_ART_TILES - y0) * MAP_ART);
    // Mismo orden que `drawCanopy` (filas de trozos, de arriba abajo): las copas solapadas se tapan igual que lejos.
    for (const canopy of canopies) c.drawImage(canopy.canvas, ((canopy.cx * CHUNK_ART_TILES - x0) * ART - CANOPY_PAD.left) / half, ((canopy.cy * CHUNK_ART_TILES - y0) * ART - CANOPY_PAD.top) / half);
    const mips = buildMipChain(canvas, undefined, block?.mips);
    this.perf.mapChunkBuilds++;
    budget.left -= performance.now() - composeAt;
    if (block && block.canvas === canvas) { block.signature = signature; block.mips = mips; return block; }
    const fresh: MapChunk = { signature, canvas, mips, x: x0, y: y0 };
    this.mapCache.set(key, fresh);
    return fresh;
  }

  /**
   * Capas de datos como una imagen de 1 px por tesela de la ventana, parcheada tesela a tesela con cada tick: `data` (las del
   * catálogo, bajo el arbolado, como `drawActiveLayers`) o `legacy` (la capa clásica de agua/comida, encima, como
   * `drawLayerCell`). Mismos colores y alfas que el dibujo por tesela del nivel cercano.
   */
  private drawLayerImage(g: CanvasRenderingContext2D, which: 'data' | 'legacy'): void {
    const layers = which === 'data' ? [...this.capasTeselaActivas(), ...this.capasV23Activas()] : [];
    const legacy = which === 'legacy' ? this.layer : 'none';
    if ((which === 'data' ? !layers.length : legacy === 'none') || !this.worldW || !this.worldH) { this.layerImages[which] = null; return; }
    const v23Key = layers.some(meta => meta.id === 'hilos') ? this.repartoKey : '', aireKey = layers.some(meta => meta.id === 'aire') ? this.aireKey : '';
    const regiones = layers.some(meta => meta.id === 'activeRegions') ? this.vivasKey : '';
    const key = `${which === 'data' ? layers.map(meta => meta.id).join(',') : legacy}:${this.gridRevision}:${regiones}:${this.worldSeed}:${this.originX}:${this.originY}:${this.worldW}:${this.worldH}:${v23Key}:${aireKey}`;
    const colors = layers.map(meta => hexRgb(meta.color)), base = Math.min(.36, .7 / Math.sqrt(Math.max(1, layers.length)));
    const legacyColor = legacy === 'moisture' ? P.waterShallow : P.amber;
    const paint = (img: LayerImage, tile: Tile): void => {
      const lx = Math.floor(tile.x) - img.x, ly = Math.floor(tile.y) - img.y;
      if (lx < 0 || ly < 0 || lx >= img.w || ly >= img.h) return;
      let r = 0, gr = 0, b = 0, a = 0; // premultiplicado: mismas capas, mismo orden y alfa que el dibujo por tesela
      if (which === 'legacy') {
        const v = clamp01(legacy === 'moisture' ? tile.moisture : tile.food);
        if (v >= .05) { a = v * (legacy === 'moisture' ? .45 : .42); r = legacyColor.r * a; gr = legacyColor.g * a; b = legacyColor.b * a; }
      } else layers.forEach((meta, i) => {
        const intensity = this.layerIntensity(meta, tile, tile.x, tile.y);
        if (intensity === null) return;
        const alpha = clamp01(intensity) * base;
        const [cr, cg, cb] = meta.id === 'hilos' ? colorDeDueno(this.reparto!.get(this.paginaDe(tile.x, tile.y))!) : colors[i]!;
        r = cr * alpha + r * (1 - alpha); gr = cg * alpha + gr * (1 - alpha); b = cb * alpha + b * (1 - alpha); a = alpha + a * (1 - alpha);
      });
      const o = (ly * img.w + lx) * 4, d = img.data.data;
      if (a <= 0) { d[o + 3] = 0; return; }
      d[o] = Math.round(r / a); d[o + 1] = Math.round(gr / a); d[o + 2] = Math.round(b / a); d[o + 3] = Math.round(a * 255);
    };
    let image = this.layerImages[which];
    if (!image || image.key !== key || this.layerDirty.length >= LAYER_DIRTY_LIMIT) {
      const canvas = image?.canvas ?? document.createElement('canvas');
      canvas.width = this.worldW; canvas.height = this.worldH;
      const ctx = canvas.getContext('2d')!;
      image = { canvas, ctx, data: ctx.createImageData(this.worldW, this.worldH), key, x: this.originX, y: this.originY, w: this.worldW, h: this.worldH };
      for (let i = 0; i < this.grid.length; i++) { const tile = this.grid[i]; if (tile) paint(image, tile); }
      ctx.putImageData(image.data, 0, 0);
      this.layerImages[which] = image;
    } else if (this.layerDirty.length) {
      let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
      for (const tile of this.layerDirty) {
        paint(image, tile);
        const lx = Math.floor(tile.x) - image.x, ly = Math.floor(tile.y) - image.y;
        minX = Math.min(minX, lx); minY = Math.min(minY, ly); maxX = Math.max(maxX, lx); maxY = Math.max(maxY, ly);
      }
      minX = Math.max(0, minX); minY = Math.max(0, minY); maxX = Math.min(image.w - 1, maxX); maxY = Math.min(image.h - 1, maxY);
      if (maxX >= minX && maxY >= minY) image.ctx.putImageData(image.data, 0, 0, minX, minY, maxX - minX + 1, maxY - minY + 1);
    }
    g.drawImage(image.canvas, image.x * ART, image.y * ART, image.w * ART, image.h * ART); this.drawCalls++;
  }

  /** Mapa de calor (T033) del nivel lejano: 1 px por tesela con `dibujarCalor`, parcheado con las teselas del tick. */
  private drawHeatImage(g: CanvasRenderingContext2D): void {
    const capa = this.capaCalor;
    if (!capa || !this.worldW || !this.worldH) { this.heatImage = null; return; }
    const key = `${capa}:${this.rangoCalorKey}:${this.gridRevision}:${this.originX}:${this.originY}:${this.worldW}:${this.worldH}`;
    const view = { x0: this.originX, y0: this.originY, tileSize: 1, scale: 1 };
    let image = this.heatImage;
    if (!image || image.key !== key || this.layerDirty.length >= LAYER_DIRTY_LIMIT) {
      const canvas = image?.canvas ?? document.createElement('canvas');
      canvas.width = this.worldW; canvas.height = this.worldH; // también limpia
      const ctx = canvas.getContext('2d')!;
      dibujarCalor(ctx, this.grid.filter((tile): tile is Tile => tile !== undefined), capa, view, .55, this.rangoCalor);
      image = this.heatImage = { canvas, ctx, key, x: this.originX, y: this.originY, w: this.worldW, h: this.worldH };
    } else if (this.layerDirty.length) {
      for (const tile of this.layerDirty) image.ctx.clearRect(Math.floor(tile.x) - image.x, Math.floor(tile.y) - image.y, 1, 1);
      dibujarCalor(image.ctx, this.layerDirty, capa, view, .55, this.rangoCalor);
    }
    g.drawImage(image.canvas, image.x * ART, image.y * ART, image.w * ART, image.h * ART); this.drawCalls++;
  }

  private drawLayerCell(g: CanvasRenderingContext2D, tile: Tile, ox: number, oy: number): void {
    if (this.layer === 'none') return;
    if (this.layer === 'moisture') {
      const v = clamp01(tile.moisture);
      if (v < 0.05) return;
      px(g, ox, oy, ART, ART, css(P.waterShallow, v * 0.45));
    } else {
      const v = clamp01(tile.food);
      if (v < 0.05) return;
      px(g, ox, oy, ART, ART, css(P.amber, v * 0.42));
    }
  }

  /* ---------------------------- personas --------------------------- */

  /**
   * V24: un habitante se pinta una vez por identidad + pose (ropa, oficio, acción, paso, golpe de trabajo, avisos) en un
   * sprite de 32×32 y luego se copia. El pintado es el mismo que antes, desplazado un número entero de píxeles: mismos
   * píxeles. La barra de trabajo y la labor agrícola (dependen del zoom y del tiempo) se pintan encima, como antes.
   */
  private drawPerson(g: CanvasRenderingContext2D, p: RenderPerson, t: number): void {
    const view = p.view;
    const senescent = view.lifeStage === 'senescent';
    const ax = Math.round(p.x * ART + ART / 2);
    const ay = Math.round(p.y * ART + ART / 2 + 4);
    const baseY = view.action === 'rest' ? ay + 2 : ay;
    // Balanceo de paso: sólo si el servidor la movió de verdad.
    // V18: el paso sale de la distancia recorrida (mayores caminan a zancada más corta): andar sereno, nunca a trompicones.
    const step = !this.reduceMotion && p.moving ? (Math.floor(p.stride / (senescent ? STRIDE_TILES * 1.3 : STRIDE_TILES) + p.seed) & 1) : 0;
    const atTarget = view.target ? Math.hypot(view.x - view.target.x, view.y - view.target.y) < .5 : false;
    const working = view.working === true || (view.working === undefined && atTarget);
    const previous = this.prevPeople.get(view.id);
    const consuming = view.action === 'drink' ? previous?.thirst !== undefined && view.thirst !== undefined && previous.thirst > view.thirst
      : view.action === 'eat' && previous !== undefined && previous.hunger > view.hunger;
    const beat = !this.reduceMotion && this.actionActive && !p.moving && (working || consuming) ? Math.floor(t * 3 + p.seed) % 2 : 0;
    // V19: labor agrícola sobre el cultivo real de la casilla (azada al arar, hoz al cosechar, gavilla al comer).
    const cropWork = cropWorkMode(view.action, working, p.moving, this.tileAt(Math.round(p.x), Math.round(p.y)));
    const pose = { step, beat };
    if (typeof document === 'undefined') this.paintPerson(g, p, ax, ay, pose);
    else {
      const craft = this.craftVisuals.get(view.id), glint = this.graphicsSettings?.chemicalGlint !== false;
      const community = view.communityId ? this.communityColors?.get(view.communityId) : undefined;
      const health = view.health !== undefined && view.health < .45 ? Math.max(1, Math.round(clamp01(view.health) * 8)) : 0;
      const key = `${p.seed}|${view.color ?? ''}|${view.role}|${view.lifeStage ?? ''}|${view.action}|${p.moving ? 1 : 0}|${step}|${beat}|${community ?? ''}`
        + `|${craft ? `${craft.tint ?? ''},${craft.packTint ?? ''},${craft.lightPack ? 1 : 0},${craft.glint && glint ? 1 : 0}` : ''}`
        + `|${this.carriedProducts.get(view.id) ?? ''}|${this.secondaryProducts.get(view.id) ?? ''}|${this.carriedWater.get(view.id) ? 1 : 0}`
        + `|${this.curr?.technology?.items !== undefined ? 1 : 0}|${(this.curr?.technology?.items?.length ?? 0) === 0 ? 1 : 0}|${(view.tecnicaVista?.recetas.length ?? 0) > 0 || view.tecnicaVista?.proceso ? 1 : 0}|${nivelCarga(view.cuerpoVisto?.carga)}|${(view.materials?.stone ?? 0) > 0 ? 1 : 0}|${(view.foodReserve ?? 0) > 0 ? 1 : 0}`
        + `|${view.controlMode === 'directed' ? 1 : 0}|${(view.thirst ?? 0) >= .82 ? 1 : (view.hunger ?? 0) >= .82 ? 2 : 0}|${health}`;
      const cache = this.personSprites ??= new BoundedCache<HTMLCanvasElement>(PERSON_SPRITE_LIMIT, canvas => { canvas.width = canvas.height = 0; });
      let sprite = cache.get(key);
      // V23: el sprite de su etapa, a la talla de su masa (cuantizada: pocas tallas, píxeles enteros).
      const escala = escalaDeCuerpo(view.cuerpoVisto, view.lifeStage);
      const blit = (art: HTMLCanvasElement): void => {
        if (escala === 1) g.drawImage(art, ax - PERSON_SPRITE.ox, ay - PERSON_SPRITE.oy);
        else g.drawImage(art, Math.round(ax - PERSON_SPRITE.ox * escala), Math.round(ay - PERSON_SPRITE.oy * escala), Math.round(PERSON_SPRITE.w * escala), Math.round(PERSON_SPRITE.h * escala));
      };
      if (sprite && sprite.width > 0) { this.spriteHits++; blit(sprite); this.drawCalls++; }
      else if (cache.size >= cache.capacity) {
        // Caché llena: un recorrido cíclico más largo que ella la expulsaría entera en cada fotograma (0 aciertos).
        // Lo que no cabe se pinta directo y lo ya guardado se conserva; `settlePersonSprites` la vacía si solo quedan obsoletos.
        this.spriteDirect++; this.paintPerson(g, p, ax, ay, pose);
      } else {
        sprite = document.createElement('canvas'); sprite.width = PERSON_SPRITE.w; sprite.height = PERSON_SPRITE.h;
        this.paintPerson(sprite.getContext('2d')!, p, PERSON_SPRITE.ox, PERSON_SPRITE.oy, pose);
        cache.set(key, sprite);
        this.perf.personSpriteBuilds++; this.spriteFresh++;
        blit(sprite); this.drawCalls++;
      }
    }
    const gestacion = fraccionGestacion(view.cuerpoVisto);
    if (gestacion !== null) paintEmbarazo(g, ax, baseY, gestacion, escalaDeCuerpo(view.cuerpoVisto, view.lifeStage));
    if (working && view.workProgress !== undefined && view.workProgress > 0 && this.cam.zoom >= 18) {
      px(g,ax-5,baseY+4,10,2,css(P.ink,.65)); px(g,ax-5,baseY+4,Math.max(1,Math.round(clamp01(view.workProgress)*10)),1,css(P.amber));
    }
    if (cropWork) drawCropWork(g, { mode: cropWork, ax, baseY, t, seed: p.seed, animate: !this.reduceMotion && this.actionActive, workProgress: view.workProgress, ring: this.cam.zoom >= 18 });
    if (view.tecnicaVista?.proceso) this.drawProcesoTecnico(g, view, t, p.seed);
  }

  /** ¿Arde un fuego en la celda (`rol: 'fuego'`, lo que busca `fuegoEn`)? Un objeto caliente no basta. Se indexa una vez por lista. */
  private hayCalorEn(x: number, y: number): boolean {
    const lotes = this.curr?.lotes;
    if (!lotes?.length) return false;
    if (this.celdasConCalor?.lotes !== lotes) {
      const celdas = new Set<number>();
      for (const l of lotes) if (l.rol === 'fuego') celdas.add(cellKey(Math.floor(l.x), Math.floor(l.y)));
      this.celdasConCalor = { lotes, celdas };
    }
    return this.celdasConCalor.celdas.has(cellKey(x, y));
  }

  /** Agua en un vaso de tierra (`drinkingWater > 0`, nunca el mar): el lote de agua en el que el motor moja. */
  private hayAguaEn(x: number, y: number): boolean {
    const tile = this.tileAt(x, y);
    return !!tile && tile.terrain !== 'water' && (tile.drinkingWater ?? 0) > 0;
  }

  private senalDeProceso(view: PersonView): SenalProceso | null {
    return senalProceso(view.tecnicaVista?.proceso, view, (x, y) => this.hayCalorEn(x, y), (x, y) => this.hayAguaEn(x, y));
  }

  /** V36: el paso técnico en curso sobre su celda: brasa al calentar junto a un fuego real, gota al mojar en agua real,
   * chispas al romper y virutas al unir. Con «reducir movimiento» queda quieto. */
  private drawProcesoTecnico(g: CanvasRenderingContext2D, view: PersonView, t: number, seed: number): void {
    if (this.senalesOficio >= PRESUPUESTO_OFICIOS) return;
    const senal = this.senalDeProceso(view);
    if (!senal) return;
    this.senalesOficio++;
    const animar = !this.reduceMotion && this.actionActive, fase = animar ? Math.floor(t * 6 + seed) % 3 : 1;
    const cx = senal.x * ART + 8, pie = senal.y * ART + 13;
    g.save();
    if (senal.op === 'calentar') {
      px(g, cx - 5, pie - 2, 11, 4, `rgba(255,140,48,${(.16 + fase * .05).toFixed(2)})`);
      px(g, cx - 3, pie - 1, 7, 2, `rgba(255,186,92,${(.38 + fase * .08).toFixed(2)})`);
      px(g, cx - 1, pie - 1, 3, 1, BRASA);
      px(g, cx - 2 + fase, pie - 4 - fase, 1, 1, '#ffb347');
    } else if (senal.op === 'mojar') {
      const caida = animar ? fase : 0;
      px(g, cx - 2, pie, 5, 1, 'rgba(111,184,224,.55)');
      px(g, cx, pie - 5 + caida, 1, 1, '#bfe6f2');
      px(g, cx - 1, pie - 4 + caida, 3, 2, GOTA_REMOJO);
    } else {
      const color = senal.op === 'romper' ? CHISPA_ROMPER : VIRUTA_UNIR;
      for (let i = 0; i < 3; i++) px(g, cx + [-4, 3, -1][i]!, pie + [-3, -4, -6][(i + fase) % 3]!, 1, 1, color);
      if (senal.op === 'unir') px(g, cx - 2, pie - 1, 5, 1, 'rgba(201,160,106,.8)');
    }
    g.restore();
  }

  /** Tras dibujar los cuerpos: si la caché está llena, no acertó ni una vez y no admitió ninguna pose nueva, solo guarda poses obsoletas y se vacía. */
  private settlePersonSprites(): void {
    if (this.spriteDirect > 0 && this.spriteHits === 0 && this.spriteFresh === 0) this.personSprites?.clear();
    this.spriteHits = this.spriteDirect = this.spriteFresh = 0;
  }

  /** Cuerpo de un habitante con su pie en (`ax`, `ay`) de arte (sin barra de trabajo ni labor agrícola). */
  private paintPerson(g: CanvasRenderingContext2D, p: RenderPerson, ax: number, ay: number, pose: { step: number; beat: number }): void {
    const view = p.view;
    const resting = view.action === 'rest';
    const stage = view.lifeStage;
    const juvenile = stage === 'juvenile';
    const senescent = stage === 'senescent';

    // Deterministic 32-bit identity seed combining FNV-1a(id) and view.color
    let h = p.seed >>> 0;
    const rawColor = view.color ?? '';
    for (let i = 0; i < rawColor.length; i++) {
      h = Math.imul(h ^ rawColor.charCodeAt(i), 16777619) >>> 0;
    }

    // 8 high-contrast personal garment palettes that never dissolve into brown soil (#a8825c) or sage grass (#96aa7c)
    const ROPA = [
      rgb(194, 59, 46),   // 0: crimson madder
      rgb(47, 109, 181),  // 1: indigo blue
      rgb(224, 165, 38),  // 2: saffron gold
      rgb(107, 63, 160),  // 3: plum violet
      rgb(31, 138, 122),  // 4: deep teal
      rgb(217, 106, 30),  // 5: rust terracotta
      rgb(59, 74, 140),   // 6: slate navy
      rgb(184, 51, 106),  // 7: berry rose
    ] as const;
    const SKINS = [
      rgb(241, 210, 180),
      rgb(226, 190, 158),
      rgb(201, 154, 114),
      rgb(164, 116, 79),
      rgb(126, 86, 58),
    ] as const;
    const HAIRS = [
      rgb(30, 22, 18),
      rgb(74, 44, 26),
      rgb(138, 75, 34),
      rgb(196, 132, 54),
      rgb(226, 202, 134),
      rgb(92, 76, 68),
    ] as const;

    const communityColor = view.communityId ? this.communityColors?.get(view.communityId) ?? this.curr?.communities?.find(group => group.id === view.communityId)?.color : undefined;
    const community = communityColor !== undefined;
    const commRgb = community ? parseColor(communityColor, P.amber) : parseColor(view.color, P.amber);
    const mainIdx = h % 8;
    const secIdx = (mainIdx + 3 + ((h >>> 3) % 3)) % 8;
    const mainRgb = view.role === 'I' ? P.coral : view.role === 'S' ? rgb(44, 79, 138) : ROPA[mainIdx]!;
    const secRgb = view.role === 'I' ? P.coralDeep : view.role === 'S' ? P.amber : ROPA[secIdx]!;
    const claraHex = '#efe6d2';
    const mainHex = css(mainRgb);
    const mainDarkHex = css(darken(mainRgb, 0.25));
    const secHex = css(secRgb);
    const comHex = css(commRgb);
    const pantsHex = css(darken(secRgb, 0.42));
    const bootHex = '#3a2618';
    const outlineHex = '#231710';

    const skinRgb = view.role === 'S' || view.role === 'I' ? P.skin : SKINS[(h >>> 6) % SKINS.length]!;
    const skinHex = css(skinRgb);
    const skinLightHex = css(lighten(skinRgb, 0.28));
    const cheekHex = css(mix(skinRgb, rgb(217, 119, 106), 0.35));
    const hairRgb = senescent ? rgb(210, 206, 198) : view.role === 'S' || view.role === 'I' ? rgb(58, 36, 24) : HAIRS[(h >>> 9) % HAIRS.length]!;
    const hairHex = css(hairRgb);
    const hairLightHex = css(lighten(hairRgb, 0.24));
    const hairDarkHex = css(darken(hairRgb, 0.25));

    const step = pose.step;
    const bob = resting ? 0 : step === 1 ? -1 : 0;
    const baseY = resting ? ay + 2 : ay;

    // Ground shadow & community ring
    ellipse(g, ax, baseY + 1, view.role === 'S' || view.role === 'I' ? 4.8 : juvenile ? 3.5 : 4.2, 1.7, css(P.shadow, 0.36));
    if (community) ellipse(g, ax, baseY + 2, juvenile ? 4.4 : 5.4, 1.35, css(commRgb, .9));

    const torsoH = juvenile ? 4 : 5;
    const legH = juvenile ? 2 : 3;
    const torsoTop = baseY - legH - torsoH;
    const headTop = (resting ? baseY - 10 : torsoTop - 4 + (senescent ? 1 : 0)) + bob;
    const headX = ax + (senescent && !resting ? 1 : 0);

    // 2-pass pixel buffer: pass 1 paints a 1px dark silhouette contour (#231710) around outlined rects;
    // pass 2 paints the interior colors in exact layer order.
    const rects: { x: number; y: number; w: number; h: number; color: string; outline: boolean }[] = [];
    const add = (x: number, y: number, w: number, h: number, color: string, outline = true): void => {
      if (w > 0 && h > 0) rects.push({ x: Math.round(x), y: Math.round(y), w: Math.round(w), h: Math.round(h), color, outline });
    };

    // Determine hairstyle/headwear (0..7) and garment style (0..5) uniformly from 32-bit identity hash
    const headStyle = view.role === 'S' || view.role === 'I' ? -1 : (h >>> 12) % 8;
    const garmentStyle = (h >>> 15) % 6;

    // Back hair layer (for long flowing hair style 3)
    if (!resting && headStyle === 3) {
      add(headX - 3, headTop, 1, 5, hairDarkHex, true);
      add(headX + 2, headTop, 1, 5, hairDarkHex, true);
    }

    if (resting) {
      add(ax - 4, baseY - 3, 8, 3, mainDarkHex, true);
      add(ax - 3, baseY - 6, 6, 4, mainHex, true);
      add(ax - 2, baseY - 6, 4, 1, comHex, false);
    } else {
      // Legs & outward-pointing boots
      const leftLegH = legH;
      const rightLegH = Math.max(1, legH - step);
      add(ax - 2, baseY - leftLegH, 2, leftLegH, pantsHex, true);
      add(ax, baseY - rightLegH, 2, rightLegH, pantsHex, true);
      add(ax - 3, baseY - 1, 2, 1, bootHex, true);
      add(ax + 1, baseY - 1 + (legH - rightLegH), 2, 1, bootHex, true);

      // Torso base & arms
      add(ax - 3, torsoTop, 6, torsoH, mainHex, true);
      add(ax - 3, baseY - legH - 1, 6, 1, mainDarkHex, false);
      // Short sleeves + skin forearms
      const armH = Math.max(2, torsoH - 2);
      add(ax - 4, torsoTop + bob, 1, 1, mainHex, true);
      add(ax - 4, torsoTop + 1 + bob, 1, armH - 1, skinHex, true);
      add(ax + 3, torsoTop - bob, 1, 1, mainHex, true);
      add(ax + 3, torsoTop + 1 - bob, 1, armH - 1, skinHex, true);

      if (view.role !== 'S' && view.role !== 'I') {
        // 6 distinctive garment silhouettes
        if (garmentStyle === 0) {
          // A: Open vest over cream linen shirt
          add(ax - 1, torsoTop + 1, 2, torsoH - 1, claraHex, false);
          add(ax - 3, torsoTop, 2, torsoH, mainHex, false);
          add(ax + 1, torsoTop, 2, torsoH, mainHex, false);
          add(ax - 2, torsoTop, 4, 1, comHex, false);
        } else if (garmentStyle === 1) {
          // B: Wide V-neck poncho
          add(ax - 4, torsoTop + 1, 8, Math.min(3, torsoH - 1), mainHex, true);
          add(ax - 1, torsoTop, 2, 2, comHex, false);
          add(ax - 3, torsoTop + Math.min(3, torsoH - 1), 6, 1, secHex, false);
        } else if (garmentStyle === 2) {
          // C: Craftsman leather apron over tunic
          add(ax - 2, torsoTop + 1, 4, torsoH - 1, '#7a4a28', false);
          add(ax - 3, torsoTop + 2, 6, 1, secHex, false);
          add(ax - 2, torsoTop, 4, 1, comHex, false);
        } else if (garmentStyle === 3) {
          // D: Crossed tunic with wide community waist sash
          add(ax - 2, torsoTop, 4, 1, claraHex, false);
          add(ax - 3, torsoTop + Math.max(1, torsoH - 3), 6, 2, comHex, false);
        } else if (garmentStyle === 4) {
          // E: One-shoulder cloak with community brooch
          add(ax - 4, torsoTop, 3, Math.min(4, torsoH), secHex, true);
          add(ax - 1, torsoTop, 2, 1, comHex, false);
        } else {
          // F: Work suspenders over shirt
          add(ax - 2, torsoTop, 1, torsoH, secHex, false);
          add(ax + 1, torsoTop, 1, torsoH, secHex, false);
          add(ax - 1, torsoTop, 2, 1, comHex, false);
        }
      }
    }

    // Face & crisp eyes
    add(headX - 2, headTop, 4, 4, skinHex, true);
    add(headX - 2, headTop + 1, 1, 1, skinLightHex, false);
    add(headX - 2, headTop + 3, 1, 1, cheekHex, false);
    add(headX - 1, headTop + 2, 1, 1, '#1c1410', false);
    add(headX + 1, headTop + 2, 1, 1, '#1c1410', false);

    if (view.role === 'S') {
      // S: dark hair + iconic amber scarf with fluttering tail
      add(headX - 2, headTop - 1, 4, 2, hairHex, true);
      add(headX - 3, headTop, 1, 2, hairHex, true);
      add(headX + 2, headTop, 1, 2, hairHex, true);
      const neck = headTop + 4;
      add(ax - 4, neck, 8, 2, css(P.amber), true);
      add(ax - 4, neck + 1, 8, 1, css(P.amberDeep), false);
      const tail = this.reduceMotion || !p.moving ? 0 : step;
      add(ax + 3 + tail, neck + 1, 2, 4, css(P.amber), true);
      add(ax + 3 + tail, neck + 4, 2, 1, css(P.amberDeep), false);
    } else if (view.role === 'I') {
      // I: coral hooded cloak & dress with cream sash
      add(ax - 4, baseY - 9, 8, 7, css(P.coral), true);
      add(ax - 5, baseY - 3, 10, 2, css(P.coral), true);
      add(ax - 5, baseY - 2, 10, 1, css(P.coralDeep), false);
      add(ax - 3, baseY - 6, 6, 1, claraHex, false);
      add(headX - 3, headTop - 2, 6, 3, css(P.coral), true);
      add(headX - 3, headTop - 2, 6, 1, css(lighten(P.coral, 0.25)), false);
      add(headX - 2, headTop, 4, 3, skinHex, false);
      add(headX - 1, headTop + 1, 1, 1, '#1c1410', false);
      add(headX + 1, headTop + 1, 1, 1, '#1c1410', false);
    } else {
      // 8 distinct head / hairstyle / headwear silhouettes for neighbors
      if (headStyle === 0 && !juvenile) {
        // 0: Wide-brimmed straw sun hat with community band
        add(headX - 4, headTop - 1, 8, 1, '#e3c26a', true);
        add(headX - 2, headTop - 3, 4, 2, '#d4b052', true);
        add(headX - 2, headTop - 2, 4, 1, comHex, false);
      } else if (headStyle === 1) {
        // 1: Explorer headband + feather
        add(headX - 2, headTop - 1, 4, 1, hairHex, true);
        add(headX - 2, headTop, 4, 1, comHex, false);
        add(headX + 2, headTop - 3, 1, 3, claraHex, true);
        add(headX + 2, headTop - 3, 1, 1, css(ROPA[0]), false);
      } else if (headStyle === 2) {
        // 2: High top-knot / bun
        add(headX - 2, headTop - 1, 4, 1, hairHex, true);
        add(headX - 1, headTop - 3, 2, 2, hairHex, true);
        add(headX - 1, headTop - 1, 2, 1, comHex, false);
      } else if (headStyle === 3) {
        // 3: Long flowing hair
        add(headX - 2, headTop - 1, 4, 2, hairHex, true);
        add(headX - 1, headTop - 1, 2, 1, hairLightHex, false);
      } else if (headStyle === 4) {
        // 4: Full curly / textured crown
        add(headX - 3, headTop - 2, 6, 3, hairHex, true);
        add(headX - 2, headTop - 2, 1, 1, hairLightHex, false);
        add(headX, headTop - 1, 1, 1, hairLightHex, false);
        add(headX + 2, headTop - 2, 1, 1, hairLightHex, false);
      } else if (headStyle === 5) {
        // 5: Side braid with community ribbon tie
        add(headX - 2, headTop - 1, 4, 2, hairHex, true);
        add(headX + 2, headTop + 1, 1, 4, hairDarkHex, true);
        add(headX + 2, headTop + 4, 1, 1, comHex, false);
      } else if (headStyle === 6 && !juvenile) {
        // 6: Artisan knit cap with pom-pom & visible hair fringe
        add(headX - 2, headTop - 2, 4, 2, secHex, true);
        add(headX - 2, headTop - 1, 4, 1, comHex, false);
        add(headX - 2, headTop, 1, 1, hairHex, false);
        add(headX + 1, headTop, 1, 1, hairHex, false);
        add(headX, headTop - 3, 1, 1, claraHex, true);
      } else {
        // 7: Classic cropped cut with sideburns
        add(headX - 2, headTop - 1, 4, 2, hairHex, true);
        add(headX - 3, headTop, 1, 2, hairHex, true);
        add(headX + 2, headTop, 1, 2, hairHex, true);
      }
    }

    const craft = this.craftVisuals.get(view.id);
    const toolHex = craft?.tint ?? css(P.stone);
    if (craft?.tint) {
      // A narrow sash/apron retains the inhabitant's own clothes and community colors.
      add(ax - 1, baseY - legH - 4, 1, 4, craft.tint, false);
      add(ax, baseY - legH - 2, 2, 2, craft.tint, false);
    }
    if (craft?.packTint) {
      const height = craft.lightPack ? 3 : 5;
      add(ax - 6, baseY - legH - height, craft.lightPack ? 3 : 4, height, craft.packTint, true);
      add(ax - 5, baseY - legH - height, 1, height, '#d9bf8c', false);
    }
    // V23: la carga física real a la espalda cuando no hay lote químico que ya la pinte; el pesado sube y lleva correa.
    const carga = craft?.packTint ? 0 : nivelCarga(view.cuerpoVisto?.carga);
    if (carga) {
      const alto = carga === 2 ? 6 : 3, ancho = carga === 2 ? 4 : 3, x = ax - 3 - ancho, y = baseY - legH - alto - (carga === 2 ? 1 : 0);
      add(x, y, ancho, alto, FARDO, true);
      add(x + 1, y + Math.floor(alto / 2), ancho - 1, 1, '#d9bf8c', false);
      if (carga === 2) add(ax - 2, torsoTop, 1, torsoH, '#5c3d22', false);
    }
    const product = this.carriedProducts.get(view.id);
    const secondary = this.secondaryProducts.get(view.id);
    if (secondary) {
      const sx = ax - 5, sy = baseY - legH - 2;
      add(sx, sy, 2, 2, toolHex, true);
    }
    if (product) {
      const x = ax - 7, y = baseY - 5;
      if (product === 'material') {
        add(x, y, 4, 3, toolHex, true); add(x, y, 3, 1, toolHex, false);
      } else if (product === 'storage') {
        add(x, y, 4, 4, craft?.tint ?? css(P.soil), true); add(x + 1, y - 1, 2, 1, css(P.soilLight), true);
        if (this.carriedWater.get(view.id)) {
          add(x + 1, y, 2, 2, css(P.waterShallow), false);
          add(x + 1, y, 2, 1, css(P.waterGleam), false);
        }
      } else if (product === 'insulation') {
        add(x, y, 4, 3, craft?.tint ?? css(P.sand), true); add(x, y + 1, 4, 1, css(P.soilLight), false);
      } else if (product === 'binding') {
        add(x, y, 3, 3, craft?.tint ?? css(P.trunkLight), true); add(x + 1, y - 1, 1, 5, css(P.sand), false);
      } else if (product === 'cultivation') {
        add(x + 1, y - 3, 1, 7, css(P.trunkLight), true); add(x, y - 3, 3, 1, toolHex, true); add(x + 2, y - 2, 1, 2, toolHex, false);
      } else if (product === 'abrasion') {
        add(x, y - 1, 4, 3, toolHex, true); add(x + 1, y - 2, 2, 1, css(P.paper), false);
      } else {
        add(x + 1, y - 3, 1, 7, css(P.trunkLight), true); add(x, y - 4, 3, 3, toolHex, true); add(x, y - 4, 1, 2, css(P.paper), false);
      }
    }

    if (product && (this.graphicsSettings?.chemicalGlint !== false && craft?.glint)) add(ax - 7, baseY - 5, 1, 1, '#f4ffff', false);

    const items = this.curr?.technology?.items;
    const hasInventoryView = items !== undefined;
    const hasRealTool = product !== undefined && product !== 'material';
    // CNT2 manda `technology.items: []`: con inventario vacío solo se dibuja útil cuando hay pruebas
    // reales en la vista (carga física en `cuerpoVisto` o técnica V23 con recetas/proceso).
    const usaTecnica = Boolean(view.tecnicaVista && (view.tecnicaVista.recetas.length > 0 || view.tecnicaVista.proceso !== null));
    const llevaCarga = (view.cuerpoVisto?.carga ?? 0) > 0;
    const showActionTool = muestraHerramientaEnMano({ hayVistaInventario: hasInventoryView, productoReal: hasRealTool, inventarioVacio: hasInventoryView && items!.length === 0, usaTecnica, llevaCarga });
    const beat = pose.beat;
    const cropWork = cropWorkMode(view.action, view.working === true || (view.working === undefined && (view.target ? Math.hypot(view.x - view.target.x, view.y - view.target.y) < .5 : false)), p.moving, this.tileAt(Math.round(p.x), Math.round(p.y)));

    if (view.action === 'hunt') {
      if (showActionTool) {
        add(ax + 5 + beat, baseY - 13 + beat * 3, 1, 13, css(P.trunkLight), true);
        add(ax + 4 + beat, baseY - 15 + beat * 3, 3, 3, toolHex, true);
        add(ax + 5 + beat, baseY - 16 + beat * 3, 1, 1, (this.graphicsSettings?.chemicalGlint !== false && craft?.glint) ? '#f4ffff' : toolHex, false);
      } else {
        add(ax + 3 + beat, baseY - 7 + beat * 2, 3, 2, skinHex, true);
      }
    } else if (view.action === 'drink') {
      const lift = p.moving ? 4 : beat;
      add(ax + 3, headTop + 3 + lift, 3, 3, craft?.tint ?? css(P.waterGleam), true);
      if ((this.graphicsSettings?.chemicalGlint !== false && craft?.glint)) add(ax + 3, headTop + 3 + lift, 1, 1, '#f4ffff', false);
      add(ax + 3, headTop + 5 + lift, 3, 1, css(P.water), false);
    } else if (view.action === 'eat') {
      add(ax + 3, headTop + 4 + beat, 2, 2, css(P.amber), true);
      add(ax + 2, headTop + 5 + beat, 2, 1, skinHex, false);
    } else if (view.action === 'forage') {
      const reach = beat * 3;
      add(ax + 3 + reach, baseY - 6 + beat * 3, 3, 1, skinHex, true);
      add(ax + 3, baseY - 3, 4, 3, css(P.trunkLight), true);
      add(ax + 3, baseY - 1, 4, 1, css(P.soil), false);
      add(ax + 4, baseY - 4, 2, 1, css(P.soil), true);
      if ((view.foodReserve ?? 0) > 0) {
        add(ax + 4, baseY - 3, 2, 1, css(P.amber), false);
        add(ax + 5, baseY - 4, 1, 1, css(P.grassLight), false);
      }
    } else if (view.action === 'build' || view.action === 'repair' || view.action === 'invent' || view.action === 'research' || view.action === 'craft') {
      const hand = baseY - 6 - beat * 4;
      add(ax + 3, hand, 3, 1, skinHex, true);
      if (showActionTool) {
        add(ax + 6, hand - 3, 1, 5, css(P.trunkLight), true);
        add(ax + 5, hand - 4, 4, 2, toolHex, true);
        if ((this.graphicsSettings?.chemicalGlint !== false && craft?.glint)) add(ax + 5, hand - 4, 1, 1, '#f4ffff', false);
      } else {
        const hasStone = (view.materials?.stone ?? 0) > 0;
        add(ax + 5, hand - 2, 3, 2, css(hasStone ? P.stone : P.trunkLight), true);
      }
    } else if ((view.action === 'farm' && !cropWork) || view.action === 'gather') {
      const hand = baseY - 6 + beat * 2;
      add(ax + 3, hand, 3, 1, skinHex, true);
      if (showActionTool) {
        add(ax + 6, hand - 1, 1, 7, css(P.trunkLight), true);
        add(ax + 6, hand + 5, 4, 1, toolHex, true);
      } else {
        add(ax + 5, hand, 2, 2, css(P.soilLight), true);
      }
    } else if (view.action === 'cooperate' || view.action === 'share') {
      add(ax + 3, baseY - 6, 4, 4, css(P.soil), true);
      add(ax + 3, baseY - 7, 4, 1, css(P.grassLight), false);
    }

    // Pass 1: 1px dark silhouette outline (#231710)
    for (const r of rects) {
      if (r.outline) px(g, r.x - 1, r.y - 1, r.w + 2, r.h + 2, outlineHex);
    }
    // Pass 2: interior fill in layer order
    for (const r of rects) {
      px(g, r.x, r.y, r.w, r.h, r.color);
    }

    // Discrete body distress & manual control cues (drawn above outline)
    if (view.controlMode === 'directed') {
      px(g, headX - 2, headTop - 5, 4, 4, outlineHex);
      px(g, headX - 1, headTop - 4, 2, 2, '#f4d18b');
      px(g, headX, headTop - 5, 1, 1, '#fff6d6');
    }
    if ((view.thirst ?? 0) >= 0.82) {
      px(g, headX + 3, headTop - 1, 4, 5, outlineHex);
      px(g, headX + 4, headTop, 2, 3, css(P.waterGleam));
      px(g, headX + 4, headTop + 2, 2, 1, css(P.water));
    } else if ((view.hunger ?? 0) >= 0.82) {
      px(g, headX + 3, headTop - 1, 4, 5, outlineHex);
      px(g, headX + 4, headTop, 2, 2, css(P.coral));
      px(g, headX + 4, headTop + 2, 2, 1, css(P.coralDeep));
    }
    if (view.health !== undefined && view.health < 0.45) {
      px(g, ax - 4, baseY + 3, 8, 1, '#2b1414');
      px(g, ax - 4, baseY + 3, Math.max(1, Math.round(clamp01(view.health) * 8)), 1, '#e05252');
    }
  }

  /* ------------------------ capas de pantalla ---------------------- */

  private drawAmbient(cw: number, ch: number, now: number, tint: { color: string; alpha: number; rain: number }): void {
    const ctx = this.labelCtx;
    // El suavizado ya ocurre por fotograma (AtmosphereSmoother): sin transiciones CSS que lo contradigan.
    const rainAlpha = (RAIN_TINT.alpha * tint.rain).toFixed(3);
    const key = `${tint.color}:${tint.alpha.toFixed(3)}:${rainAlpha}`;
    if (key !== this.ambientKey) {
      this.ambientKey = key;
      this.phaseLayer.style.transition = 'none'; this.rainLayer.style.transition = 'none';
      this.phaseLayer.style.backgroundColor = tint.color; this.phaseLayer.style.opacity = tint.alpha.toFixed(3);
      this.rainLayer.style.backgroundColor = RAIN_TINT.color; this.rainLayer.style.opacity = rainAlpha;
    }
    // Viñeta muy leve: acerca el mapa al papel sin degradados pesados.
    const v = ctx.createRadialGradient(
      cw / 2,
      ch / 2,
      Math.min(cw, ch) * 0.42,
      cw / 2,
      ch / 2,
      Math.max(cw, ch) * 0.72,
    );
    v.addColorStop(0, 'rgba(0,0,0,0)');
    v.addColorStop(1, 'rgba(24,30,26,0.16)');
    ctx.fillStyle = v;
    ctx.fillRect(0, 0, cw, ch);
    this.drawRain(tint.rain, now);
    this.drawEventAccents(now);
  }

  private drawRain(intensity: number, now: number): void {
    this.effects.rain = 0;
    if (intensity < .02) return;
    const g = this.labelCtx, count = Math.min(VISUAL_BUDGET.rain, Math.ceil(Math.ceil(this.cssW * this.cssH / 12500) * Math.min(1, intensity)));
    const time = this.reduceMotion ? 0 : Math.floor(now / 85) * .085;
    g.save(); g.scale(this.dpr, this.dpr); g.strokeStyle = intensity >= .98 ? 'rgba(211,232,223,.30)' : `rgba(211,232,223,${(.3 * Math.min(1, intensity)).toFixed(3)})`; g.lineWidth = 1; g.beginPath();
    for (let i = 0; i < count; i++) {
      const x = (rnd(i, 0, 991) * this.cssW + time * 38) % this.cssW;
      const y = (rnd(i, 1, 993) * this.cssH + time * 210) % this.cssH;
      // V23: con aire servido, cada gota cae solo si en su página llueve (en proporción a su lluvia sobre la media).
      const local = this.lluviaEnPantalla(x, y);
      if (local !== null && rnd(i, 2, 997) * intensity >= local) continue;
      g.moveTo(x, y); g.lineTo(x + 2, y + 8); this.effects.rain++;
    }
    g.stroke(); g.restore();
  }

  private drawEventAccents(now: number): void {
    this.effects.events = 0;
    this.eventAccents = this.eventAccents.filter(event => now - event.bornAt < EVENT_LIFETIME_MS);
    const g = this.labelCtx;
    g.save(); g.scale(this.dpr, this.dpr);
    for (const event of this.eventAccents) {
      const screen = this.worldToScreen(event.x + .5, event.y + .5);
      if (screen.x < -30 || screen.y < -30 || screen.x > this.cssW + 30 || screen.y > this.cssH + 30) continue;
      const progress = clamp01((now - event.bornAt) / EVENT_LIFETIME_MS);
      const radius = this.reduceMotion ? 12 : 10 + progress * 14;
      const isConflict = event.kind === 'conflict';
      const isMeeting = event.kind === 'meeting';
      const strokeRgb = isConflict ? '224,88,72'
        : isMeeting ? '238,148,118'
        : event.kind === 'birth' || event.kind === 'care' ? '168,224,132'
        : event.kind === 'invention' || event.kind === 'learning' ? '132,214,218'
        : event.kind === 'discovery' ? '232,158,120' : '239,208,136';
      const fillRgb = isConflict ? '250,165,152'
        : isMeeting ? '252,208,188'
        : event.kind === 'birth' || event.kind === 'care' ? '210,245,180'
        : event.kind === 'invention' || event.kind === 'learning' ? '190,242,245'
        : event.kind === 'discovery' ? '248,204,176' : '249,231,181';
      g.strokeStyle = `rgba(${strokeRgb},${(1 - progress) * .85})`; g.lineWidth = isConflict ? 2 : 1.5; g.beginPath();
      g.ellipse(screen.x, screen.y, radius, radius * .46, 0, 0, Math.PI * 2); g.stroke();
      if (isConflict) {
        g.beginPath();
        g.ellipse(screen.x, screen.y, radius * .68, radius * .31, 0, 0, Math.PI * 2);
        g.stroke();
      }
      // Four small marks read as an acknowledgement, not sparks, births or physical light.
      g.fillStyle = `rgba(${fillRgb},${1 - progress})`;
      for (const side of [-1, 1]) g.fillRect(screen.x + side * radius - 1, screen.y - radius * .5 - 3, 2, 3);
      this.effects.events++;
    }
    g.restore();
  }

  /**
   * Visualizes active interpersonal debates/disputes (`conflict`), teachings (`learning`),
   * cooperation/sharing (`cooperate`, `share`, `care`), and S↔I / close meetings on the overlay canvas.
   */
  private drawSocialLinks(people: RenderPerson[]): void {
    if (people.length < 2 || !this.curr) return;
    const ctx = this.labelCtx;
    const byId = new Map<string, RenderPerson>();
    for (const p of people) byId.set(p.view.id, p);
    const drawnPairs = new Set<string>();
    const drawArc = (a: RenderPerson, b: RenderPerson, kind: Exclude<ClaseVinculo, 'site'>): void => {
      const pairKey = a.view.id < b.view.id ? `${a.view.id}:${b.view.id}` : `${b.view.id}:${a.view.id}`;
      if (drawnPairs.has(pairKey)) return;
      const dist = Math.hypot(a.x - b.x, a.y - b.y);
      if (dist > 5.5) return;
      drawnPairs.add(pairKey);
      const sa = this.worldToScreen(a.x + 0.5, a.y + 0.35);
      const sb = this.worldToScreen(b.x + 0.5, b.y + 0.35);
      if ((sa.x < -40 && sb.x < -40) || (sa.x > this.cssW + 40 && sb.x > this.cssW + 40)) return;
      const mx = (sa.x + sb.x) / 2;
      const my = Math.min(sa.y, sb.y) - Math.max(8, Math.min(22, dist * this.cam.zoom * 0.22));
      ctx.save();
      ctx.strokeStyle = kind === 'conflict' ? 'rgba(224,92,74,0.82)'
        : kind === 'learning' ? 'rgba(132,214,218,0.82)'
        : kind === 'trade' ? 'rgba(217,164,65,0.9)'
        : kind === 'bond' ? 'rgba(232,134,108,0.78)' : 'rgba(176,214,132,0.78)';
      ctx.lineWidth = kind === 'conflict' ? 1.75 : 1.35;
      if (kind === 'conflict' || kind === 'learning') ctx.setLineDash([3, 2]);
      ctx.beginPath();
      ctx.moveTo(sa.x, sa.y);
      ctx.quadraticCurveTo(mx, my, sb.x, sb.y);
      ctx.stroke();
      ctx.setLineDash([]);
      // Midpoint dialogue/interaction glyph
      const gx = Math.round(mx), gy = Math.round((sa.y + sb.y) / 4 + my / 2);
      ctx.fillStyle = '#1f1a15d9';
      ctx.fillRect(gx - 4, gy - 4, 8, 8);
      ctx.fillStyle = kind === 'conflict' ? '#f2725c'
        : kind === 'trade' ? '#d9a441'
        : kind === 'learning' ? '#8ce0e6'
        : kind === 'bond' ? '#f4a88e' : '#b8e288';
      if (kind === 'conflict') {
        ctx.fillRect(gx - 3, gy - 2, 2, 4);
        ctx.fillRect(gx + 1, gy - 2, 2, 4);
      } else if (kind === 'learning') {
        ctx.fillRect(gx - 1, gy - 3, 2, 6);
        ctx.fillRect(gx - 3, gy - 1, 6, 2);
      } else if (kind === 'trade') {
        // Dos piezas que cambian de mano.
        ctx.fillRect(gx - 3, gy - 3, 3, 3);
        ctx.fillRect(gx, gy, 3, 3);
      } else if (kind === 'agreement') {
        // Turno acordado: dos barras iguales.
        ctx.fillRect(gx - 3, gy - 2, 6, 2);
        ctx.fillRect(gx - 3, gy + 1, 6, 2);
      } else {
        ctx.fillRect(gx - 2, gy - 2, 4, 4);
      }
      ctx.restore();
    };

    // Entre los eventos visibles del par, conservar el último intercambio mientras dure su marca (el trueque manda).
    const recentCutoff = this.curr.tick - 30;
    const ultimoPorPar = new Map<string, { tick: number; clase: ClaseVinculo; a: string; b: string }>();
    for (const ev of this.curr.events) {
      if (ev.tick < recentCutoff || ev.tick > this.curr.tick || ev.actors.length < 2) continue;
      const clase = claseVinculo(ev);
      // Quien aprende por observación es el último actor: el evento cita también a quien compartió.
      const a = ev.actors[0]!, b = ev.actors[ev.actors.length - 1]!;
      if (!clase || a === b) continue;
      const par = a < b ? `${a}:${b}` : `${b}:${a}`, previo = ultimoPorPar.get(par), trueque = clase === 'trade';
      if (!previo || (trueque !== (previo.clase === 'trade') ? trueque : ev.tick >= previo.tick)) ultimoPorPar.set(par, { tick: ev.tick, clase, a, b });
    }
    for (const { clase, a, b } of ultimoPorPar.values()) {
      const pa = byId.get(a), pb = byId.get(b);
      if (pa && pb) drawArc(pa, pb, clase === 'site' ? 'cooperate' : clase);
    }

    // 2. Acciones vivas (compartir, cooperar, acompañar, acercarse) y la cercanía S↔I.
    // El radio es 3,2 teselas: una rejilla de 4 y su vecindad 3×3 encuentra al mismo más cercano, sin recorrer a todos.
    const CELL = 4;
    const view = this.visibleBounds();
    const xLo = view.x0 - 6, xHi = view.x1 + 6, yLo = view.y0 - 6, yHi = view.y1 + 6;
    const bucketKey = (x: number, y: number): number => (Math.floor(x / CELL) + 8_388_608) * 16_777_216 + (Math.floor(y / CELL) + 8_388_608);
    const buckets = new Map<number, RenderPerson[]>();
    for (const p of people) {
      if (p.x < xLo || p.x > xHi || p.y < yLo || p.y > yHi) continue;
      const key = bucketKey(p.x, p.y);
      const list = buckets.get(key);
      if (list) list.push(p); else buckets.set(key, [p]);
    }
    const visitNear = (p: RenderPerson, fn: (other: RenderPerson) => void): void => {
      const cx = Math.floor(p.x / CELL), cy = Math.floor(p.y / CELL);
      for (let y = cy - 1; y <= cy + 1; y++) for (let x = cx - 1; x <= cx + 1; x++) {
        const list = buckets.get((x + 8_388_608) * 16_777_216 + (y + 8_388_608));
        if (list) for (const other of list) fn(other);
      }
    };
    for (const p of people) {
      const act = p.view.action;
      if (act !== 'share' && act !== 'cooperate' && act !== 'accompany' && act !== 'approach' && p.view.role !== 'S') continue;
      if (p.x < xLo || p.x > xHi || p.y < yLo || p.y > yHi) continue;
      const best: { person: RenderPerson | null; d: number } = { person: null, d: 3.2 };
      visitNear(p, other => {
        if (other.view.id === p.view.id) return;
        if (p.view.role === 'S' && act !== 'share' && act !== 'cooperate' && act !== 'accompany' && act !== 'approach' && other.view.role !== 'I') return;
        const d = Math.hypot(p.x - other.x, p.y - other.y);
        if (d < best.d) { best.d = d; best.person = other; }
      });
      if (best.person) {
        const kind = (p.view.role === 'S' && best.person.view.role === 'I') || act === 'accompany' || act === 'approach' ? 'bond' : 'cooperate';
        drawArc(p, best.person, kind);
      }
    }
  }

  /** Una marca por región visible, independiente del terreno grabado o cacheado. */
  private drawDensidadFauna(ctx: CanvasRenderingContext2D): void {
    if (!this.activeLayers.has('densidad-fauna') || !this.densidadPorChunk.size) return;
    const { x0, x1, y0, y1 } = this.visibleBounds();
    const lado = this.cam.zoom * LADO_REGION;
    ctx.save();
    ctx.fillStyle = '#7fb069';
    for (let cy = Math.floor(y0 / LADO_REGION); cy <= Math.floor(y1 / LADO_REGION); cy++) {
      for (let cx = Math.floor(x0 / LADO_REGION); cx <= Math.floor(x1 / LADO_REGION); cx++) {
        const n = this.densidadPorChunk.get(cellKey(cx, cy));
        if (!n) continue;
        const s = this.worldToScreen(cx * LADO_REGION, cy * LADO_REGION);
        ctx.globalAlpha = Math.min(.4, .05 * Math.sqrt(n));
        ctx.fillRect(s.x, s.y, lado, lado);
      }
    }
    ctx.restore();
  }

  /** V26: reacción (≤40 pasos), procesos con capa Oficios, trueque, ayuda a obra y persecución, en píxeles de pantalla. */
  private drawMarcadoresV26(people: RenderPerson[]): void {
    const world = this.curr; if (!world) return;
    const ctx = this.labelCtx;
    const tick = world.tick;
    const { x0, x1, y0, y1 } = this.visibleBounds();
    // Reacciones: anillo que se apaga con la edad en pasos del mundo (solo con su capa activa).
    for (const r of this.activeLayers.has('reacciones') ? (world.reacciones ?? (world.reaccionObservada ? [world.reaccionObservada] : [])) : []) {
      if (r.x === undefined || r.y === undefined || tick - r.tick < 0 || tick - r.tick > 40) continue;
      const region = r.alcance === 'pagina' ? LADO_REGION : 1;
      if (r.x + region < x0 || r.x > x1 || r.y + region < y0 || r.y > y1) continue;
      const edad = (tick - r.tick) / 40;
      ctx.save(); ctx.strokeStyle = `rgba(224,207,90,${0.85 * (1 - edad)})`; ctx.lineWidth = 1.5;
      if (r.alcance === 'pagina') {
        const s = this.worldToScreen(r.x, r.y), lado = this.cam.zoom * LADO_REGION;
        ctx.fillStyle = `rgba(224,207,90,${0.14 * (1 - edad)})`;
        ctx.fillRect(s.x, s.y, lado, lado);
        ctx.strokeRect(s.x, s.y, lado, lado);
      } else {
        const s = this.worldToScreen(r.x + .5, r.y + .5);
        ctx.beginPath(); ctx.arc(s.x, s.y, 6 + edad * 8, 0, Math.PI * 2); ctx.stroke();
      }
      ctx.restore();
    }
    // Procesos técnicos solo con la capa Oficios.
    if (this.activeLayers.has('oficios')) for (const p of people) {
      const pr = p.view.tecnicaVista?.proceso; if (!pr || pr.x === undefined || pr.y === undefined) continue;
      const s = this.worldToScreen(pr.x + .5, pr.y + .5);
      ctx.save(); ctx.fillStyle = 'rgba(217,164,65,.9)'; ctx.beginPath(); ctx.arc(s.x, s.y - 10, 3, 0, Math.PI * 2); ctx.fill(); ctx.restore();
    }
    // Paso técnico en curso: puntos de progreso (hechos, el actual en el color de su operación, pendientes) bajo su celda.
    if (this.cam.zoom >= ZOOM_PROGRESO_OFICIO) {
      let n = 0;
      for (const p of people) {
        if (n >= PRESUPUESTO_OFICIOS) break;
        const senal = p.view.tecnicaVista?.proceso ? this.senalDeProceso(p.view) : null;
        if (!senal || senal.total < 1 || senal.x < x0 - 1 || senal.x > x1 + 1 || senal.y < y0 - 1 || senal.y > y1 + 1) continue;
        n++;
        const s = this.worldToScreen(senal.x + .5, senal.y + 1), actual = Math.min(senal.paso, senal.total - 1);
        const color = { calentar: '#ff9a3c', mojar: '#6fb8e0', romper: '#efe4c8', unir: '#c9a06a' }[senal.op];
        ctx.save();
        if (senal.total <= 8) {
          const ancho = senal.total * 4 - 1, x = Math.round(s.x - ancho / 2), y = Math.round(s.y) + 2;
          ctx.fillStyle = '#1f1a15cc'; ctx.fillRect(x - 1, y - 1, ancho + 2, 5);
          for (let i = 0; i < senal.total; i++) {
            ctx.fillStyle = i < actual ? '#d9a441' : i === actual ? color : 'rgba(242,223,176,.35)';
            ctx.fillRect(x + i * 4, y, 3, 3);
          }
        } else {
          const x = Math.round(s.x) - 12, y = Math.round(s.y) + 2;
          ctx.fillStyle = '#1f1a15cc'; ctx.fillRect(x - 1, y - 1, 26, 4);
          ctx.fillStyle = color; ctx.fillRect(x, y, Math.max(1, Math.round(24 * (actual + 1) / senal.total)), 2);
        }
        ctx.restore();
      }
    }
    // Ayuda en obra: solo el ayudante y la celda acreditados por el evento (la cinta anterior no identifica la celda).
    const porId = new Map(people.map(p => [p.view.id, p]));
    for (const ev of world.events) {
      if (ev.kind !== 'cooperation' || tick - ev.tick < 0 || tick - ev.tick > 30 || !ev.cause.startsWith('Estrategia site; celda de obra registrada;')) continue;
      if (ev.x === undefined || ev.y === undefined || ev.x < x0 - 2 || ev.x > x1 + 2 || ev.y < y0 - 2 || ev.y > y1 + 2) continue;
      const b = this.worldToScreen(ev.x + .5, ev.y + .5), p = porId.get(ev.actors[0]!), lado = Math.round(Math.max(8, Math.min(18, this.cam.zoom * .6)));
      ctx.save(); ctx.strokeStyle = AYUDA_OBRA; ctx.lineWidth = 1.5;
      if (p) {
        const a = this.worldToScreen(p.x + .5, p.y + .5);
        ctx.setLineDash([3, 3]); ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.stroke(); ctx.setLineDash([]);
      }
      ctx.strokeRect(Math.round(b.x - lado / 2) + .5, Math.round(b.y - lado / 2) + .5, lado, lado);
      ctx.restore();
    }
    // Persecución fauna→presa: ya la dibuja drawCuerposV23 desde v23.persigue (flecha tenue al uid).
  }

  /** V36: caza humana activa: línea de acecho discontinua hacia su objetivo real cercano, con punta. Acotada en multitudes. */
  private drawCazaHumana(people: RenderPerson[]): void {
    const ctx = this.labelCtx;
    let n = 0;
    for (const p of people) {
      if (n >= PRESUPUESTO_CAZA) break;
      const objetivo = lineaDeCaza(p.view);
      if (!objetivo) continue;
      const a = this.worldToScreen(p.x + .5, p.y + .6), b = this.worldToScreen(objetivo.x + .5, objetivo.y + .6);
      if (Math.max(a.x, b.x) < -20 || Math.min(a.x, b.x) > this.cssW + 20 || Math.max(a.y, b.y) < -20 || Math.min(a.y, b.y) > this.cssH + 20) continue;
      const dx = b.x - a.x, dy = b.y - a.y, d = Math.hypot(dx, dy);
      if (d < 4) continue;
      n++;
      const ux = dx / d, uy = dy / d;
      ctx.save(); ctx.lineCap = 'round'; ctx.setLineDash([4, 3]);
      ctx.beginPath(); ctx.moveTo(Math.round(a.x), Math.round(a.y)); ctx.lineTo(Math.round(b.x - ux * 3), Math.round(b.y - uy * 3));
      ctx.globalAlpha = .45; ctx.strokeStyle = '#1f1a15'; ctx.lineWidth = 2.5; ctx.stroke();
      ctx.globalAlpha = .9; ctx.strokeStyle = ACECHO; ctx.lineWidth = 1.25; ctx.stroke();
      ctx.setLineDash([]); ctx.globalAlpha = 1; ctx.fillStyle = ACECHO;
      ctx.beginPath(); ctx.moveTo(b.x, b.y);
      ctx.lineTo(b.x - ux * 6 - uy * 3, b.y - uy * 6 + ux * 3); ctx.lineTo(b.x - ux * 6 + uy * 3, b.y - uy * 6 - ux * 3);
      ctx.closePath(); ctx.fill();
      ctx.restore();
    }
  }

  /** Selección e insignias: en píxeles de pantalla, para que el texto no se pixele. */
  private drawOverlaysScreen(people: RenderPerson[], animals: RenderAnimal[], tier: LodTier = 'near'): void {
    const ctx = this.labelCtx;
    ctx.save();
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);

    this.drawDensidadFauna(ctx);
    if (tier !== 'map') this.drawSocialLinks(people); // en el mapa los arcos medirían unos pocos píxeles
    this.drawMarcadoresV26(people);
    this.drawVinculos(people);
    if (tier !== 'map') this.drawCuerposV23(people, animals, tier === 'near');
    if (tier !== 'map') this.drawCazaHumana(people);

    if (this.pendingTarget) {
      const mark = this.worldToScreen(this.pendingTarget.x + .5, this.pendingTarget.y + .5);
      ctx.strokeStyle = '#f4d18b'; ctx.fillStyle = '#ddb25533'; ctx.lineWidth = 2;
      ctx.setLineDash([4, 3]); ctx.beginPath(); ctx.arc(mark.x, mark.y, Math.max(9, this.cam.zoom * .42), 0, Math.PI * 2); ctx.fill(); ctx.stroke(); ctx.setLineDash([]);
      this.drawChip(mark.x, mark.y - 23, 'Pendiente', P.ink, P.amber, 'meta');
    }
    this.drawDestination(people);

    const sel = this.selection;
    if (sel && sel.kind === 'tile') {
      const a = this.worldToScreen(sel.x, sel.y);
      ctx.strokeStyle = css(P.paper, 0.9);
      ctx.lineWidth = 1.5;
      ctx.setLineDash([4, 3]);
      ctx.strokeRect(
        Math.round(a.x) + 0.5,
        Math.round(a.y) + 0.5,
        Math.round(this.cam.zoom) - 1,
        Math.round(this.cam.zoom) - 1,
      );
      ctx.setLineDash([]);
    }

    for (const p of people) {
      const s = this.worldToScreen(p.x + 0.5, p.y + 0.75);
      if (s.x < -60 || s.x > this.cssW + 60 || s.y < -60 || s.y > this.cssH + 60) continue;

      if (sel && sel.kind === 'person' && sel.id === p.view.id) {
        ctx.beginPath();
        ctx.ellipse(s.x, s.y, this.cam.zoom * 0.42, this.cam.zoom * 0.2, 0, 0, Math.PI * 2);
        ctx.strokeStyle = css(P.paper, 0.95);
        ctx.lineWidth = 1.5;
        ctx.stroke();
        // V30: S e I ya llevan su marcador encima; el nombre debajo solo nombra a los demás.
        if (p.view.role !== 'S' && p.view.role !== 'I') this.drawChip(s.x, s.y + 14, sanitizeLabel(p.view.name, 22), P.ink, P.rule, 'meta');
      }

      if (p.view.role === 'S' || p.view.role === 'I') {
        const top = this.worldToScreen(p.x + 0.5, p.y + 0.5).y - Math.max(16, this.cam.zoom * 0.62);
        this.drawRoleMarker(s.x, top, p.view.role, p.view.role === 'S' ? P.amber : P.coral, p.view.role === 'S' ? P.amberDeep : P.coralDeep);
      }
    }
    if (sel?.kind === 'animal') {
      const animal = animals.find(a => a.view.id === sel.id);
      if (animal) {
        const s = this.worldToScreen(animal.x + .5, animal.y + .75);
        if (s.x >= -60 && s.x <= this.cssW + 60 && s.y >= -60 && s.y <= this.cssH + 60) {
          ctx.beginPath(); ctx.ellipse(s.x, s.y, this.cam.zoom * .42, this.cam.zoom * .2, 0, 0, Math.PI * 2); ctx.strokeStyle = '#f2dfb0'; ctx.lineWidth = 1.5; ctx.stroke();
          this.drawChip(s.x, s.y + 15, `${nombreDeFauna(animal.view)} · ${animalActions[animal.view.action]}`, P.ink, P.rule, 'meta');
        }
      }
    }
    this.drawLoading();
    ctx.restore();
  }

  /** Red de confianza de la persona seleccionada: grosor y opacidad según el peso, color de la comunidad del otro y un
   * píxel en su extremo. Una pasada por `people` (O(n + k)); los vínculos con quien está fuera de cuadro se cuentan. */
  private drawVinculos(people: RenderPerson[]): void {
    const v = this.vinculos, sel = this.selection;
    if (!v || sel?.kind !== 'person' || sel.id !== v.origen) return;
    const pesos = new Map(v.aristas.map(a => [a.id, a]));
    let origen: RenderPerson | undefined;
    const presentes: [RenderPerson, VinculoMapa][] = [];
    for (const p of people) {
      if (p.view.id === v.origen) origen = p;
      else { const arista = pesos.get(p.view.id); if (arista) presentes.push([p, arista]); }
    }
    if (!origen) return;
    const ctx = this.labelCtx, a = this.worldToScreen(origen.x + .5, origen.y + .6);
    ctx.save();
    ctx.lineCap = 'square';
    for (const [otro, arista] of presentes) {
      const b = this.worldToScreen(otro.x + .5, otro.y + .6), peso = clamp01(arista.peso);
      const ancho = 1 + 3 * peso;
      ctx.beginPath(); ctx.moveTo(Math.round(a.x), Math.round(a.y)); ctx.lineTo(Math.round(b.x), Math.round(b.y));
      // Contorno de tinta debajo, como el de los sprites: la línea se lee sobre hierba, agua o roca.
      ctx.globalAlpha = .45 + .4 * peso; ctx.strokeStyle = '#1f1a15'; ctx.lineWidth = ancho + 2; ctx.stroke();
      ctx.globalAlpha = .55 + .45 * peso; ctx.strokeStyle = arista.color; ctx.lineWidth = ancho; ctx.stroke();
      ctx.globalAlpha = 1; ctx.fillStyle = '#1f1a15'; ctx.fillRect(Math.round(b.x) - 3, Math.round(b.y) - 3, 6, 6);
      ctx.fillStyle = arista.color; ctx.fillRect(Math.round(b.x) - 2, Math.round(b.y) - 2, 4, 4);
    }
    ctx.restore();
    const fuera = v.aristas.length - presentes.length;
    this.drawChip(a.x, a.y + 34, `${presentes.length} vínculos aquí${fuera ? ` · ${fuera} fuera` : ''}`, P.ink, P.rule, 'meta');
  }

  /**
   * V23: persecución (línea de la cazadora a su presa, con remate en la presa), huida (trazos de carrera del lado de la
   * amenaza) y, de cerca, la crianza (hilo cálido punteado de cada cría a sus cuidadores a la vista). O(n + k).
   */
  private drawCuerposV23(people: RenderPerson[], animals: RenderAnimal[], near: boolean): void {
    const fauna = animals.some(a => a.view.v23 && (a.view.v23.persigue !== undefined || a.view.v23.huyeDe !== undefined));
    const persona = this.selection?.kind === 'person' ? this.selection.id : undefined;
    const crias = near && persona !== undefined;
    if (!fauna && !crias) return;
    const ctx = this.labelCtx;
    ctx.save(); ctx.lineCap = 'square';
    if (fauna) {
      const porUid = new Map<number, RenderPerson | RenderAnimal>();
      for (const a of animals) { const uid = uidVisible(a.view); if (uid !== undefined) porUid.set(uid, a); }
      for (const p of people) { const uid = uidVisible(p.view); if (uid !== undefined) porUid.set(uid, p); }
      for (const a of animals) {
        const f = a.view.v23;
        if (!f) continue;
        const o = this.worldToScreen(a.x + .5, a.y + .6);
        const presa = f.persigue !== undefined ? porUid.get(f.persigue) : undefined;
        if (presa) {
          const b = this.worldToScreen(presa.x + .5, presa.y + .6);
          ctx.setLineDash([5, 3]);
          ctx.beginPath(); ctx.moveTo(Math.round(o.x), Math.round(o.y)); ctx.lineTo(Math.round(b.x), Math.round(b.y));
          ctx.globalAlpha = .55; ctx.strokeStyle = '#1f1a15'; ctx.lineWidth = 3; ctx.stroke();
          ctx.globalAlpha = .9; ctx.strokeStyle = '#c8553d'; ctx.lineWidth = 1.5; ctx.stroke();
          ctx.setLineDash([]); ctx.globalAlpha = 1;
          ctx.fillStyle = '#1f1a15'; ctx.fillRect(Math.round(b.x) - 3, Math.round(b.y) - 3, 6, 6);
          ctx.fillStyle = '#c8553d'; ctx.fillRect(Math.round(b.x) - 2, Math.round(b.y) - 2, 4, 4);
        }
        const amenaza = f.huyeDe !== undefined ? porUid.get(f.huyeDe) : undefined;
        if (amenaza) {
          const b = this.worldToScreen(amenaza.x + .5, amenaza.y + .6), dx = b.x - o.x, dy = b.y - o.y, d = Math.hypot(dx, dy);
          if (d > 1) {
            const ux = dx / d, uy = dy / d, paso = Math.max(4, this.cam.zoom * .25);
            ctx.globalAlpha = .4 + .5 * clamp01(f.miedo); ctx.strokeStyle = '#f2dfb0'; ctx.lineWidth = 1.5;
            for (let i = -1; i <= 1; i++) {
              const sx = o.x + ux * paso - uy * i * 3, sy = o.y + uy * paso + ux * i * 3;
              ctx.beginPath(); ctx.moveTo(Math.round(sx), Math.round(sy)); ctx.lineTo(Math.round(sx + ux * paso), Math.round(sy + uy * paso)); ctx.stroke();
            }
            ctx.globalAlpha = 1;
          }
        }
      }
    }
    if (crias) {
      const porId = new Map(people.map(p => [p.view.id, p]));
      ctx.setLineDash([2, 3]); ctx.lineWidth = 1.5;
      for (const p of people) {
        const c = p.view.crianza;
        if (!c || p.view.id !== persona && !c.cuidadores.includes(persona)) continue;
        const a = this.worldToScreen(p.x + .5, p.y + .6);
        // Cuanto más depende la cría (menos madura), más se ve el hilo.
        ctx.globalAlpha = .35 + .5 * (1 - clamp01(c.madurez)); ctx.strokeStyle = '#e9b07a';
        for (const id of c.cuidadores) {
          if (p.view.id !== persona && id !== persona) continue;
          const q = porId.get(id);
          if (!q) continue;
          const b = this.worldToScreen(q.x + .5, q.y + .6);
          ctx.beginPath(); ctx.moveTo(Math.round(a.x), Math.round(a.y)); ctx.lineTo(Math.round(b.x), Math.round(b.y)); ctx.stroke();
        }
      }
      ctx.setLineDash([]); ctx.globalAlpha = 1;
    }
    ctx.restore();
  }

  /** V18: pulso local en el destino ordenado, visible desde el clic aunque el servidor aplique la orden un paso (o varios segundos) después. */
  private drawDestination(people: RenderPerson[]): void {
    const d = this.destination;
    if (!d) return;
    const now = performance.now(), age = now - d.bornAt;
    const body = d.id ? people.find(p => p.view.id === d.id) : undefined;
    const arrived = !!body && age > 500 && Math.hypot(body.x - d.x, body.y - d.y) < .3 && !body.moving;
    if (age > DESTINATION_MS || arrived) { this.destination = null; return; }
    const mark = this.worldToScreen(d.x + .5, d.y + .5);
    if (mark.x < -40 || mark.x > this.cssW + 40 || mark.y < -40 || mark.y > this.cssH + 40) return;
    const ctx = this.labelCtx, phase = this.reduceMotion ? .5 : (age % 1100) / 1100;
    const fade = clamp01(1 - Math.max(0, age - (DESTINATION_MS - 1500)) / 1500);
    ctx.save();
    ctx.strokeStyle = '#f4d18b'; ctx.fillStyle = '#f4d18b'; ctx.lineWidth = 2;
    ctx.globalAlpha = (1 - phase) * .85 * fade; ctx.beginPath(); ctx.arc(mark.x, mark.y, this.cam.zoom * (.18 + .42 * phase), 0, Math.PI * 2); ctx.stroke();
    ctx.globalAlpha = .9 * fade; ctx.beginPath(); ctx.arc(mark.x, mark.y, Math.max(2.5, this.cam.zoom * .09), 0, Math.PI * 2); ctx.fill();
    ctx.restore();
  }

  /** V18: aviso sereno y no bloqueante mientras llega terreno que el cliente todavía no conoce. */
  private drawLoading(): void {
    const now = performance.now();
    const wanted = this.loadingSince > 0 && now - this.loadingSince > LOADING_DELAY_MS;
    this.loadingAlpha += ((wanted ? 1 : 0) - this.loadingAlpha) * .12;
    if (this.loadingAlpha < .03) { this.loadingAlpha = 0; return; }
    const ctx = this.labelCtx;
    ctx.save(); ctx.globalAlpha = this.loadingAlpha * .85;
    this.drawChip(this.cssW / 2, this.cssH - 26, 'Explorando el terreno…', P.ink, P.rule, 'meta');
    ctx.restore();
  }

  /** V30: un solo marcador cálido para S e I: medallón con la inicial y una punta que señala el cuerpo. */
  private drawRoleMarker(cx: number, cy: number, role: string, fill: RGB, deep: RGB): void {
    const ctx = this.labelCtx, r = 9;
    const x = clamp(Math.round(cx), r + 2, Math.max(r + 2, this.cssW - r - 2)), y = clamp(Math.round(cy), r + 2, Math.max(r + 2, this.cssH - r - 8));
    ctx.save();
    ctx.shadowColor = 'rgba(18,28,20,.45)'; ctx.shadowBlur = 4; ctx.shadowOffsetY = 1;
    ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.moveTo(x - 4, y + r - 2); ctx.lineTo(x, y + r + 5); ctx.lineTo(x + 4, y + r - 2); ctx.closePath();
    ctx.fillStyle = css(deep); ctx.fill();
    ctx.shadowColor = 'transparent';
    ctx.beginPath(); ctx.arc(x, y, r - 1.5, 0, Math.PI * 2); ctx.fillStyle = css(fill); ctx.fill();
    ctx.beginPath(); ctx.arc(x - 2, y - 3, r - 5, Math.PI, Math.PI * 1.75); ctx.strokeStyle = css(P.paper, .55); ctx.lineWidth = 1.2; ctx.stroke();
    ctx.font = '700 12px ui-serif, Georgia, "Times New Roman", serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillStyle = css(P.paper); ctx.fillText(role, x, y + .5);
    ctx.restore();
  }

  private drawChip(cx: number, cy: number, text: string, ink: RGB, accent: RGB, style: 'serif' | 'meta'): void {
    const ctx = this.labelCtx;
    ctx.font =
      style === 'serif'
        ? '600 12px ui-serif, Georgia, "Times New Roman", serif'
        : '600 9px ui-sans-serif, system-ui, -apple-system, sans-serif';
    if (style === 'meta') ctx.letterSpacing = '0.08em';
    const w = Math.ceil(ctx.measureText(text).width) + 12;
    const h = style === 'serif' ? 17 : 15;
    const x = clamp(Math.round(cx - w / 2), 2, Math.max(2, this.cssW - w - 2));
    const y = clamp(Math.round(cy - h / 2), 2, Math.max(2, this.cssH - h - 2));
    const r = 3;

    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + w, y, x + w, y + h, r);
    ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r);
    ctx.arcTo(x, y, x + w, y, r);
    ctx.closePath();
    ctx.fillStyle = css(P.paper, 0.96);
    ctx.fill();
    ctx.strokeStyle = css(accent, 0.8);
    ctx.lineWidth = 1;
    ctx.stroke();
    ctx.fillStyle = css(accent, 0.9);
    ctx.fillRect(x + 3, y + h - 2, w - 6, 1);
    ctx.fillStyle = css(ink);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(text, x + w / 2, y + h / 2 + (style === 'serif' ? 0.5 : 0));
    ctx.letterSpacing = '0px';
  }

  /* ---------------------------------------------------------------- */
  /* Interacción                                                      */
  /* ---------------------------------------------------------------- */

  private localPoint(e: PointerEvent | WheelEvent): { x: number; y: number } {
    const r = this.canvas.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  }

  private handlePointerDown(e: PointerEvent): void {
    this.followedId = null; this.onManualCamera?.();
    const pt = this.localPoint(e);
    this.canvas.setPointerCapture(e.pointerId);
    this.canvas.focus({ preventScroll: true });
    this.pointers.set(e.pointerId, {
      x: pt.x,
      y: pt.y,
      startX: pt.x,
      startY: pt.y,
      startedAt: performance.now(),
      moved: false,
    });
    if (this.pointers.size === 2) {
      this.pinchDist = this.pointerDistance();
      this.pinchZoom = this.cam.zoom;
      this.suppressClick = true;
    }
    this.canvas.style.cursor = 'grabbing';
    this.focusTo = null;
  }

  private handlePointerMove(e: PointerEvent): void {
    const state = this.pointers.get(e.pointerId);
    if (!state) return;
    const pt = this.localPoint(e);
    const dx = pt.x - state.x;
    const dy = pt.y - state.y;
    state.x = pt.x;
    state.y = pt.y;
    if (Math.abs(pt.x - state.startX) > 4 || Math.abs(pt.y - state.startY) > 4) state.moved = true;

    if (this.pointers.size >= 2) {
      // Pellizco: escala por la razón de distancias, anclada al punto medio.
      const dist = this.pointerDistance();
      const mid = this.pointerMidpoint();
      if (this.pinchDist > 8 && dist > 8) {
        this.setZoom(this.pinchZoom * (dist / this.pinchDist), mid.x, mid.y);
      }
      return;
    }

    this.cam.x -= dx / this.cam.zoom;
    this.cam.y -= dy / this.cam.zoom;
    this.clampCamera();
  }

  private handlePointerUp(e: PointerEvent): void {
    const state = this.pointers.get(e.pointerId);
    this.pointers.delete(e.pointerId);
    if (this.canvas.hasPointerCapture(e.pointerId)) this.canvas.releasePointerCapture(e.pointerId);
    if (this.pointers.size < 2) this.pinchDist = 0;
    this.canvas.style.cursor = 'grab';
    if (!state) return;
    if (this.pointers.size > 0) return;

    const wasPinch = this.suppressClick;
    this.suppressClick = false;
    if (wasPinch || state.moved || e.type === 'pointercancel') return;
    if (performance.now() - state.startedAt > 700) return;
    this.pick(state.x, state.y);
  }

  private pointerDistance(): number {
    const list = [...this.pointers.values()];
    const a = list[0];
    const b = list[1];
    if (!a || !b) return 0;
    return Math.hypot(a.x - b.x, a.y - b.y);
  }

  private pointerMidpoint(): { x: number; y: number } {
    const list = [...this.pointers.values()];
    const a = list[0];
    const b = list[1];
    if (!a || !b) return { x: this.cssW / 2, y: this.cssH / 2 };
    return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
  }

  private handleWheel(e: WheelEvent): void {
    this.followedId = null; this.onManualCamera?.();
    e.preventDefault();
    const pt = this.localPoint(e);
    const unit = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? 200 : 1;
    const notches = clamp((-e.deltaY * unit) / 120, -3, 3);
    this.focusTo = null;
    this.setZoom(this.cam.zoom * Math.pow(1.18, notches), pt.x, pt.y);
  }

  private handleKeyDown(e: KeyboardEvent): void {
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    const step = e.shiftKey ? 6 : 2;
    let handled = true;
    switch (e.key) {
      case 'ArrowLeft':
        this.cam.x -= step;
        break;
      case 'ArrowRight':
        this.cam.x += step;
        break;
      case 'ArrowUp':
        this.cam.y -= step;
        break;
      case 'ArrowDown':
        this.cam.y += step;
        break;
      case '+':
      case '=':
        this.zoom(1);
        break;
      case '-':
      case '_':
        this.zoom(-1);
        break;
      case 'Home': {
        const s = this.curr?.people.find((p) => p.role === 'S') ?? this.home;
        if (s) this.focus(s.x, s.y);
        else this.focus(this.worldW / 2, this.worldH / 2);
        break;
      }
      default:
        handled = false;
    }
    if (handled) {
      this.followedId = null; this.onManualCamera?.();
      e.preventDefault();
      if (e.key !== 'Home') this.focusTo = null;
      this.clampCamera();
    }
  }

  /** Primero las personas (radio 0,65 tiles); si no hay nadie cerca, el tile. */
  private pick(sx: number, sy: number): void {
    const world = this.curr;
    if (!world) return;
    const w = this.screenToWorld(sx, sy);

    let best: Selection | null = null;
    let bestD = PERSON_HIT * PERSON_HIT;
    // El mismo reloj del render (L2079): con `performance.now()` la hitbox iba por delante de lo dibujado en vivo.
    for (const p of this.interpolatePeople(this.motionClock)) {
      const dx = p.x + 0.5 - w.x;
      const dy = p.y + 0.5 - w.y;
      const d = dx * dx + dy * dy;
      if (d <= bestD) {
        bestD = d;
        best = { kind: 'person', id: p.view.id };
      }
    }
    for (const animal of this.interpolateAnimals(this.motionClock)) {
      const d = (animal.x + .5 - w.x) ** 2 + (animal.y + .5 - w.y) ** 2;
      if (d < bestD) { bestD = d; best = { kind: 'animal', id: animal.view.id }; }
    }

    if (best) {
      this.select(best);
      this.onSelect(best);
      return;
    }

    // Tall artwork belongs to its root cell; overlays explicitly inspect the ground beneath it.
    if (this.pickMode === 'inspect' && this.layer === 'none' && !this.activeLayers.size) {
      const decorations: { x: number; y: number; foot: number; contains: () => boolean }[] = [];
      const cellX = Math.floor(w.x), cellY = Math.floor(w.y);
      const artX = Math.floor(w.x * ART), artY = Math.floor(w.y * ART);
      const containsRaster = (art: HTMLCanvasElement, left: number, top: number): boolean => {
        const x = artX - left, y = artY - top;
        return x >= 0 && y >= 0 && x < art.width && y < art.height
          && art.getContext('2d')!.getImageData(x, y, 1, 1).data[3]! >= 96;
      };
      for (let y = cellY; y <= cellY + 3; y++) for (let x = cellX - 1; x <= cellX + 1; x++) {
        const tile = this.tileAt(x, y), sprite = tile ? this.treeSprite(tile) : null;
        if (sprite) decorations.push({ x, y, foot: sprite.ay,
          contains: () => containsRaster(this.treeRaster(sprite.tree!, 1), Math.round(sprite.ax) - 16, Math.round(sprite.ay) - 44) });
      }
      for (const structure of world.structures ?? []) {
        if (structure.faseObra || structure.piezas?.length) {
          if (!structure.piezas?.length) continue;
          for (const layer of materialStructureGeometry(structure).layers) {
            const extent = layer.extent;
            if (artX < extent.left || artX >= extent.right || artY < extent.top || artY >= extent.bottom) continue;
            decorations.push({ x: structure.x, y: structure.y, foot: extent.foot,
              contains: () => materialStructureAt(structure, artX, artY, layer) });
          }
          continue;
        }
        if (Math.abs(structure.x-cellX)>1 || structure.y<cellY || structure.y>cellY+1) continue;
        decorations.push({ x: structure.x, y: structure.y, foot: structure.y * ART + 13,
          contains: () => containsRaster(this.structureRaster(structure), structure.x * ART - 8, structure.y * ART - 16) });
      }
      decorations.sort((a,b)=>b.foot-a.foot);
      for (const decoration of decorations) {
        if (!decoration.contains()) continue;
        this.selection = {kind:'tile',x:decoration.x,y:decoration.y}; this.onSelect(this.selection); return;
      }
    }

    const tx = Math.floor(w.x);
    const ty = Math.floor(w.y);
    if (!this.tileAt(tx, ty)) return;
    this.selection = { kind: 'tile', x: tx, y: ty };
    this.onSelect(this.selection);
  }
}
