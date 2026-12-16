/**
 * Reproductor de la cinta de toda la vida del mundo. Presentación pura: sin DOM, sin red propia.
 *
 * Quien lo usa le inyecta `fetchMeta`/`fetchChunk` (HTTP en el navegador con `crearRedCinta`, simulados en las pruebas)
 * y recibe los fotogramas por `onFrame`. `advance(nowMs)` se llama en cada `requestAnimationFrame`.
 *
 * La cinta tiene 5 niveles de paso fijo (`CINTA.pasos`): el reproductor pide siempre `nivel: 'auto'` (el más fino que
 * cubra el tick pedido) y cada fotograma de la cola lleva el nivel que lo sirvió. El modo por defecto es «Paseo»:
 * un tick de mundo por segundo de pared («Tiempo real» es 1 s de reloj de mundo por 1 s de pared: en L0 un fotograma
 * cada 144 s, escena inmóvil). No usa los Hz del motor, el refresco ni el atraso. Los ritmos `0,5×`…
 * `25×` siguen contando fotogramas: a 1× son `CINTA.fpsNormal` fotogramas por segundo del nivel en curso. «Borde vivo»
 * solo si la persona lo elige. En ritmo, un fotograma de otro nivel se entrega sin esperar y con `discontinuity: true`.
 *
 * Invariantes:
 *  - El cabezal nunca supera lo cargado: con la cola vacía espera, no salta ni retrocede.
 *  - Una sola petición vigente. Un salto o una cámara nueva pueden cancelar la anterior. La cola ya recibida
 *    sigue dando fotogramas de la escena anterior mientras llega la nueva proyección.
 *  - El paso atrás NO reconstruye hacia atrás: pide el fotograma anterior exacto (`n = 1`, `t = currentTick - 1`) y la
 *    cinta devuelve el último fotograma ≤ t.
 *  - La cola no pasa de `DVR_LIMITS.maxFrames` fotogramas y los deltas se expanden al cruzarlos, no al llegar.
 *  - Lo grabado solo se sirve sin lagunas ni huecos: el reproductor las salta y lo avisa (`onMarca`).
 */
import { DEMOGRAPHY_TICKS_PER_DAY } from '../shared/demography.js';
import { leerAlmacenCinta, type AlmacenCinta } from './cinta-telemetria.js';
import { CAMARA_CINTA_MAX, CINTA, type Bifurcacion, type ChunkReq, type ChunkResp, type CintaMeta, type Laguna, type Marcador, type Nivel, type SeriePunto } from '../shared/cinta.js';
import { applyClientTapeDelta, decodificarTeselasBase, indexTiles, type TapeClientDelta, type TilesColumnar } from '../shared/tape-delta.js';
import type { Tile, Viewport, WorldView } from '../shared/types.js';

/** Ticks de mundo por día (unidad: tick). */
export const TICKS_POR_DIA = DEMOGRAPHY_TICKS_PER_DAY;
/** Segundos de reloj de mundo por tick: un día son 86 400 s repartidos en `TICKS_POR_DIA` ticks (36 s). */
export const SEGUNDOS_POR_TICK = 86_400 / TICKS_POR_DIA;
/** Ritmos que admite el contrato de la cinta (`CINTA.velocidades`). */
export const VELOCIDADES = CINTA.velocidades;
/** Un ritmo de esa lista. Cualquier otro valor se ignora. */
export type Velocidad = (typeof CINTA.velocidades)[number];
/** «Paseo» es el arranque (un tick de mundo por segundo): «tiempo-real» (144 s por foto en L0) dejaba la escena inmóvil. «Borde vivo» sigue la cinta. «Ritmo» es un múltiplo de `CINTA.fpsNormal`. */
export type ModoReloj = 'tiempo-real' | 'paseo' | 'borde-vivo' | 'ritmo';

/** Cola, tamaño de trozo, cámara y cadencia de sondeo del reproductor. */
export const DVR_LIMITS = {
  /** Tamaño de la cola de fotogramas por delante del cabezal (fotogramas). */
  maxFrames: 360,
  /** Fotogramas por trozo: normal / a velocidades ≥ `fastSpeed` (el tope por respuesta es `CINTA.maxFotogramas`). */
  chunkCount: 90, fastChunkCount: CINTA.maxFotogramas, fastSpeed: 10,
  /** Se pide el siguiente trozo cuando quedan menos de estos fotogramas por delante (≈ 7 s a 1×). */
  prefetchBelow: 45,
  /** «Presente» deja el cabezal tantos ticks por detrás del último grabado (ticks). */
  liveMargin: 30,
  /** «Presente» = a lo sumo estos ticks por detrás del último grabado (ticks). */
  liveEdgeTicks: 60,
  /** En «Borde vivo» solo un hueco mayor que esto (ticks, o 2 bloques L0) merece un `jump()` con discontinuidad; si no, la cola se drena en orden. */
  bordeJumpTicks: 300,
  /** Respaldo lento del sondeo de `/api/cinta/meta` (la cabeza llega por WebSocket, `cintaCabeza`) y fusión de cambios de cámara (ms). */
  metaPollMs: 15_000, viewportCoalesceMs: 200,
  /** Cada cuánto de reproducción se guarda el marcador (ms). */
  marcadorCadaMs: 5000,
  /** Tamaño máximo de la ventana de cámara que se pide a la cinta, en teselas: `CAMARA_CINTA_MAX`, lo que admite `/api/cinta/chunk`
   * (el mundo en vivo sigue en 96×64). */
  camaraMaxAncho: CAMARA_CINTA_MAX.ancho, camaraMaxAlto: CAMARA_CINTA_MAX.alto, camaraMaxArea: CAMARA_CINTA_MAX.area,
  /** Ventana de la escena de un enlace del archivo y ventana de respaldo si aún no hay cámara: la del mundo en vivo. */
  escenaAncho: 96, escenaAlto: 64,
  /** Teselas de margen por lado de la cámara de arranque (se alinea luego a múltiplos de 16). */
  margenInicial: 16,
  /** A partir de este tamaño la ventana es ancha y el trozo se acota para no chocar con el tope de respuesta (8 MB). */
  ventanaAnchaAncho: 128, ventanaAnchaAlto: 96,
  /** Fotogramas por trozo con una ventana ancha: 48 hasta `anchaMinArea`, 32 desde `anchaMaxArea`, lineal entre medias. */
  anchaChunkMax: 48, anchaChunkMin: 32, anchaMinArea: 24_576, anchaMaxArea: 49_152,
  /** `n` cuenta desde la clave del bloque L0 (16 fotogramas); un trozo de reproducción nunca pide menos de 2 bloques,
   * así un salto a mitad de bloque (hasta 15 fotogramas antes de `t`) siempre deja fotogramas útiles tras `t`. */
  bloqueL0: 16, minChunkCount: 32,
  /** Teselas del trozo en columnas (`fmt=col`): el mismo contenido en ≈ la mitad de bytes gzip. */
  formatoTrozo: 'col',
} as const;

/**
 * Tick que se pide al abrir sin marcador. Si la cinta tiene historia por detrás del borde vivo, cae ahí (el fotograma
 * que aterrice queda fuera de `liveEdgeTicks`). Si toda la cinta cabe en el borde, el primer tick grabado.
 */
export function tickDeHistoria(minTick: number, maxTick: number, margen = DVR_LIMITS.liveEdgeTicks): number {
  const min = Math.floor(minTick), max = Math.floor(Math.max(minTick, maxTick));
  if (!(max > min)) return min;
  const fuera = max - margen - 1;
  return fuera > min ? fuera : min;
}

/** Por qué se emitió el fotograma: arranque, reproducción, salto, paso o cámara nueva. */
export type DvrFrameReason = 'start' | 'play' | 'seek' | 'step' | 'refresh';
/** Lo que acompaña a cada fotograma en `onFrame`: ritmo visual, saltos y teselas que cambiaron. */
export interface DvrFrameInfo {
  reason: DvrFrameReason;
  /** El fotograma pertenece a la época vigente y está junto al borde de la cinta viva. */
  presente: boolean;
  /** Duración visual de un fotograma a la velocidad actual (ms): alimenta el reloj de `Landscape`. */
  tickIntervalMs: number;
  /** Fotogramas intermedios que el cabezal cruzó en este mismo paso y no se emitieron (velocidades altas). */
  skipped: number;
  /** `true` si el cabezal saltó de sitio (salto, nivel, laguna): el colchón visual debe colapsarse, no interpolar. */
  discontinuity: boolean;
  /** Nivel de la cinta que sirvió este fotograma y su paso (ticks entre fotogramas). */
  nivel: Nivel; paso: number;
  /** `true` si este fotograma es de otro nivel que el anterior (el cliente puede fundir). */
  cambioDeNivel: boolean;
  /** Teselas que cambiaron respecto al fotograma emitido antes; ausente = fotograma completo (`frame.tiles`). */
  changedTiles?: Tile[];
  /** Época de la cinta de este fotograma: sella `(epoca, tick)` en la caché de teselas y en el paisaje. */
  epoca: number;
}

/** Lo que el cabezal cruza y merece una línea en la crónica o un aviso. */
export type DvrMarca =
  | { tipo: 'bifurcacion'; bifurcacion: Bifurcacion; texto: string }
  | { tipo: 'laguna'; laguna: Laguna; texto: string };

/** Cadena de decodificación de un trozo: cada delta se aplica sobre el último fotograma decodificado de SU trozo. */
interface DeltaChain { frame: WorldView | null; tileIndex: Map<string, number> | null; }
/** Entrada de la cola: un fotograma completo (base) o un delta aún sin expandir, con el nivel que lo sirvió. */
interface QueuedFrame { tick: number; nivel: Nivel; paso: number; epoca: number; viewport: Viewport | null; full?: WorldView; delta?: TapeClientDelta; chain?: DeltaChain; }
type FramePosition = Pick<QueuedFrame, 'tick' | 'nivel' | 'paso' | 'epoca' | 'viewport'>;
const MAX_CAMERA_VIEWS = 4;

/** Petición de trozo con la señal que aborta solo esa consulta. */
export interface DvrChunkRequest extends ChunkReq { signal: AbortSignal; }

/** Instantánea de solo lectura para la barra y `onStateChange`. */
export interface DvrState {
  enabled: boolean;
  /** `'error'`: la cinta dejó de grabar (el motor sigue); se muestra en la barra. */
  estado: CintaMeta['estado'];
  playing: boolean; speed: Velocidad; modoReloj: ModoReloj;
  /** Cabezal continuo: el último fotograma emitido más la fracción hacia el siguiente. */
  playTick: number; currentTick: number;
  /** Primer y último tick grabado (`t0`/`t1` de la meta); `maxTick` es «el presente». */
  minTick: number; maxTick: number;
  latestDay: number; simHz: number;
  /** Época de la cinta viva y la que se está viendo (`epocaVista` solo si se pidió una huérfana). */
  epoca: number; epocaVista: number | null;
  /** Nivel y paso del fotograma en pantalla (null antes del primero) y el nivel pedido. */
  nivel: Nivel | null; paso: number | null; nivelPedido: Nivel | 'auto';
  /** Distancia al próximo fotograma conocido del mismo nivel y época. */
  pasoSiguiente: number | null;
  niveles: CintaMeta['niveles'];
  /** Tamaño en disco frente al tope y datos del grabador, tal como los dio la última meta. null = la meta no los trajo. */
  almacen?: AlmacenCinta | null;
  serie: SeriePunto[]; bifurcaciones: Bifurcacion[]; lagunas: Laguna[];
  bufferedAhead: number; aheadOfPlayhead: number; atLiveEdge: boolean; loading: boolean;
  presenteConfirmado: boolean;
  error: string | null;
  tramo: { desde: number; hasta: number } | null;
}

/** Red, avisos y cámara que el reproductor no posee: se los inyecta quien lo crea. */
export interface DvrPlayerOptions {
  /** `signal` se aborta en `stop()`: una meta en vuelo no sobrevive al reproductor. */
  fetchMeta: (signal?: AbortSignal) => Promise<CintaMeta>;
  fetchChunk: (request: DvrChunkRequest) => Promise<ChunkResp>;
  onFrame: (frame: WorldView, info: DvrFrameInfo) => void;
  onStateChange?: (state: DvrState) => void;
  /** Línea breve para el usuario («Retomando en el día 41…», «No hay cinta en ese punto»). */
  onAviso?: (texto: string) => void;
  /** El cabezal cruzó una bifurcación o una laguna: una línea para la crónica. */
  onMarca?: (marca: DvrMarca) => void;
  /** Perfil y marcadores: sin él no se retoma ni se guarda nada. */
  marcadores?: PerfilCinta;
  /** 0 desactiva el sondeo automático (las pruebas llaman a `pollMeta()`). */
  metaPollMs?: number;
  /** Una grabación cerrada se abre pausada en su primer fotograma. */
  abrirEnInicio?: boolean;
  escenaArchivo?: EscenaArchivo;
  viewportCoalesceMs?: number;
  /** Meta ya conocida (sin serie) que viaja en el HTML: el arranque no la pide por HTTP. La meta completa llega después de pintar. */
  metaInicial?: CintaMeta;
  /** Cámara con la que se pide el primer trozo, antes de que el paisaje exista. Sin ella, una ventana de respaldo (nunca el mundo entero). */
  viewportInicial?: Viewport;
}

/** Encuadre de un enlace del archivo: tick, tesela y, si viene, el tramo que debe contener ese tick. */
export interface EscenaArchivo {
  tick: number;
  x: number;
  y: number;
  tramo?: { desde: number; hasta: number };
}

/** El enlace del archivo usa coordenadas de tesela. Un tramo, si se indica, contiene el fotograma de apertura. */
export function leerEscenaArchivo(query: URLSearchParams): EscenaArchivo | undefined {
  const entero = (clave: string, minimo = 0, maximo = Number.MAX_SAFE_INTEGER): number | undefined => {
    const texto = query.get(clave);
    if (!texto || !/^-?\d+$/.test(texto)) return undefined;
    const n = Number(texto);
    return Number.isSafeInteger(n) && n >= minimo && n <= maximo ? n : undefined;
  };
  const tick = entero('t'), x = entero('x', -9_999_950, 9_999_949), y = entero('y', -9_999_950, 9_999_949);
  if (tick === undefined || x === undefined || y === undefined) return undefined;
  if (!query.has('desde') && !query.has('hasta')) return { tick, x, y };
  const desde = entero('desde'), hasta = entero('hasta');
  if (desde === undefined || hasta === undefined || desde >= hasta || tick < desde || tick > hasta) return undefined;
  return { tick, x, y, tramo: { desde, hasta } };
}

const clamp = (value: number, low: number, high: number): number => Math.min(high, Math.max(low, value));

/** Enteros y tamaño acotado: la ventana de cámara que se pide a la cinta. Al acotar el tamaño se conserva el **centro** de la ventana pedida
 * (no la esquina): una cámara enorme no se queda mirando un rincón. */
export function normalizeViewport(viewport: Viewport): Viewport | null {
  if (![viewport.x, viewport.y, viewport.width, viewport.height].every(Number.isFinite)) return null;
  const rawW = Math.max(1, Math.ceil(viewport.width)), rawH = Math.max(1, Math.ceil(viewport.height));
  const width = clamp(rawW, 1, DVR_LIMITS.camaraMaxAncho);
  const height = Math.min(clamp(rawH, 1, DVR_LIMITS.camaraMaxAlto), Math.max(1, Math.floor(DVR_LIMITS.camaraMaxArea / width)));
  const x = clamp(Math.floor(viewport.x + (rawW - width) / 2), -10_000_000, 10_000_000 - width);
  const y = clamp(Math.floor(viewport.y + (rawH - height) / 2), -10_000_000, 10_000_000 - height);
  return { x, y, width, height };
}

/** `fuera` cabe entera dentro de `dentro`. */
function contiene(dentro: Viewport, fuera: Viewport): boolean {
  return fuera.x >= dentro.x && fuera.y >= dentro.y && fuera.x + fuera.width <= dentro.x + dentro.width && fuera.y + fuera.height <= dentro.y + dentro.height;
}

/**
 * Cámara de arranque, antes de que el paisaje exista: el encuadre de la pantalla (al zoom inicial del paisaje: 32 px por tesela, 24 en
 * pantallas < 600 px) centrado en el foco, con 16 teselas de margen por lado y alineada a múltiplos de 16, nunca menor que la ventana
 * que el paisaje acabará pidiendo (96×64) para que ese primer informe quepa dentro y no cueste otro viaje. Acotada a 320×240 y 65 536 teselas.
 */
export function ventanaInicialCinta(pantalla: { ancho: number; alto: number }, foco?: { x: number; y: number } | null, tilePx?: number): Viewport {
  const tile = tilePx && tilePx > 0 ? tilePx : pantalla.ancho < 600 ? 24 : 32;
  const visible = (px: number, minimo: number): number => Math.max(minimo, Number.isFinite(px) && px > 0 ? Math.ceil(px / tile) + 6 : minimo);
  const centro = foco && Number.isFinite(foco.x) && Number.isFinite(foco.y) ? foco : { x: 0, y: 0 };
  const eje = (c: number, necesario: number, tope: number): { origen: number; largo: number } => {
    let mitad = Math.ceil(necesario / 2) + DVR_LIMITS.margenInicial;
    for (;;) {
      const origen = Math.floor((c - mitad) / 16) * 16, fin = Math.ceil((c + mitad) / 16) * 16;
      if (fin - origen <= tope || mitad <= DVR_LIMITS.margenInicial) return { origen, largo: Math.min(fin - origen, tope) };
      mitad -= 16;
    }
  };
  let x = eje(centro.x, visible(pantalla.ancho, DVR_LIMITS.escenaAncho), DVR_LIMITS.camaraMaxAncho);
  let y = eje(centro.y, visible(pantalla.alto, DVR_LIMITS.escenaAlto), DVR_LIMITS.camaraMaxAlto);
  while (x.largo * y.largo > DVR_LIMITS.camaraMaxArea) { if (x.largo >= y.largo) x = { ...x, largo: x.largo - 16 }; else y = { ...y, largo: y.largo - 16 }; }
  return normalizeViewport({ x: x.origen, y: y.origen, width: x.largo, height: y.largo }) ?? { x: -48, y: -32, width: DVR_LIMITS.escenaAncho, height: DVR_LIMITS.escenaAlto };
}

/**
 * Cámara de arranque que ya cubre la primera ventana que pedirá el paisaje (`computeTapeRequestWindow` al zoom
 * inicial y centrada en el foco), para que ese primer informe caiga dentro (`setViewport` no repide) y no cueste otro
 * viaje. Si `inicial` ya la contiene, queda igual; si no, la envolvente alineada a 16 cuando cabe en `CAMARA_CINTA_MAX`;
 * si tampoco cabe, exactamente la del paisaje (misma ventana = ningún refresco).
 */
export function ventanaArranqueQueCubre(inicial: Viewport, paisaje: Viewport): Viewport {
  if (contiene(inicial, paisaje)) return inicial;
  const x0 = Math.floor(Math.min(inicial.x, paisaje.x) / 16) * 16, y0 = Math.floor(Math.min(inicial.y, paisaje.y) / 16) * 16;
  const x1 = Math.ceil(Math.max(inicial.x + inicial.width, paisaje.x + paisaje.width) / 16) * 16;
  const y1 = Math.ceil(Math.max(inicial.y + inicial.height, paisaje.y + paisaje.height) / 16) * 16;
  const w = x1 - x0, h = y1 - y0;
  if (w <= DVR_LIMITS.camaraMaxAncho && h <= DVR_LIMITS.camaraMaxAlto && w * h <= DVR_LIMITS.camaraMaxArea) return { x: x0, y: y0, width: w, height: h };
  return normalizeViewport(paisaje) ?? inicial;
}

function mismaVentana(a: Viewport | null, b: Viewport | null): boolean {
  return a === b || a !== null && b !== null && a.x === b.x && a.y === b.y && a.width === b.width && a.height === b.height;
}

/** Días de mundo (con un decimal y coma) de una duración en ticks. */
export function diasDeTicks(ticks: number): string {
  const dias = Math.max(0, ticks) / TICKS_POR_DIA;
  return (Math.round(dias * 10) / 10).toString().replace('.', ',');
}

/** Línea de la crónica al cruzar una bifurcación (restauración o reinicio). */
export function textoBifurcacion(b: Bifurcacion): string {
  const perdidos = diasDeTicks(b.hasta - b.desde);
  return b.motivo === 'restauracion'
    ? `Se restauró una copia anterior del mundo: se perdieron ${perdidos} días de historia.`
    : `El mundo se reinició: se perdieron ${perdidos} días no guardados.`;
}

/** Línea de la crónica al cruzar una laguna (el mundo estuvo apagado). */
export function textoLaguna(l: Laguna): string {
  return `La cinta no grabó ${diasDeTicks(l.t1 - l.t0)} días (el mundo estuvo apagado).`;
}

/**
 * Cabezal de la cinta: pide trozos, expande los deltas y entrega cada fotograma por `onFrame`.
 * No pinta ni abre la red; quien lo crea inyecta `fetchMeta`, `fetchChunk` y la cámara.
 */
export class DvrPlayer {
  enabled = false;
  estado: CintaMeta['estado'] = 'ok';
  playing = true;
  speed: Velocidad = 1;
  /** Arranque normal: paseo (fluido, 1 tick/s). El archivo (`abrirEnInicio`) pasa a ritmo 1× al abrir, pausado. */
  modoReloj: ModoReloj = 'paseo';
  /** Cabezal continuo (fraccionario), en ticks del mundo. */
  playTick = 0;
  /** Último tick emitido (entero). */
  currentTick = 0;
  /** Época del fotograma emitido (`entry.epoca`). Null hasta que hay fotograma. */
  epocaFotograma: number | null = null;
  minTick = 0;
  maxTick = 0;
  latestDay = 0;
  simHz = 0;
  epoca = 0;
  epocaVista: number | null = null;
  nivel: Nivel | null = null;
  paso: number | null = null;
  nivelPedido: Nivel | 'auto' = 'auto';
  niveles: CintaMeta['niveles'] = [];
  almacen: AlmacenCinta | null = null;
  serie: SeriePunto[] = [];
  bifurcaciones: Bifurcacion[] = [];
  lagunas: Laguna[] = [];
  tramo: { desde: number; hasta: number } | null = null;
  escenaInicial?: EscenaArchivo;
  loading = false;
  error: string | null = null;

  /** Fotogramas ya cargados que aún no se han emitido, en orden de tick (todos > `currentTick`). */
  private frames: QueuedFrame[] = [];
  /** Deltas expandidos hasta ahora (diagnóstico y pruebas: la decodificación es perezosa). */
  decodedDeltas = 0;
  private viewport: Viewport | null = null;
  private pendingViewport: Viewport | null = null;
  private viewportFotograma: Viewport | null = null;
  private cameraViews: { position: FramePosition; frame: WorldView }[] = [];
  private viewportTimer: ReturnType<typeof setTimeout> | undefined;
  /** Un único refresco de cámara tras un salto cuyo respaldo n = 1 falló con la cámara movida (se cancela con otro salto, otra cámara o `stop()`). */
  private recuperaTimer: ReturnType<typeof setTimeout> | undefined;
  private metaTimer: ReturnType<typeof setInterval> | undefined;
  private generacion = 0;
  /** Cuántas veces se llamó a `stop()`: a diferencia de `generacion` (que también sube con cada salto) solo cambia al desmontar. */
  private paradas = 0;
  private peticion: { aborter: AbortController; viewport: Viewport | null; fija: boolean } | null = null;
  private metaPedida = 0;
  private metaLeida = 0;
  /** Hay un salto (seek/arranque/paso atrás) esperando su fotograma: el cabezal no corre. */
  private jumping = false;
  /** La cámara cambió y falta pedir el trozo con la ventana nueva. */
  private refreshPending = false;
  private refreshReintentos = 0;
  private started = false;
  private lastNow: number | null = null;
  /** Fotogramas de reloj acumulados sin entregar (fracción del siguiente), solo en ritmo. */
  private credito = 0;
  /** Ticks de mundo acumulados, con fracción, todavía no entregados. Tiempo real no lo trunca a entero. */
  private creditoTicks = 0;
  /** Último segundo de mundo ya publicado en la barra. */
  private ultimoSegundo = Number.NaN;
  /** `false` mientras la pestaña está oculta o la página se va. El hueco no se reproduce al volver. */
  private paginaVisible = true;
  /** Una meta que hubo que pedir (cabeza nueva) mientras la pestaña estaba oculta: se pide al volver. */
  private metaPendiente = false;
  /** Aborta la meta en vuelo al parar. */
  private metaAborter: AbortController | null = null;
  private cargando: Promise<void> | null = null;
  private polling: Promise<void> | null = null;
  private pasos: Promise<void> = Promise.resolve();
  private secuenciaPasos = 0;
  /** Último `maxTick` con el que un trozo no trajo nada nuevo: no se repide hasta que la cinta crezca. */
  private agotado: { cargado: number; presente: number } | null = null;
  private msReproduciendo = 0;
  private marcadorEnVuelo = false;
  /** Meta del HTML sin consumir, y si falta traer la completa (con la serie) una vez pintado el primer fotograma. */
  private metaInicial: CintaMeta | undefined;
  private serieDiferida = false;
  /** Cámara de arranque aún vigente: un informe del paisaje que cabe dentro de ella no cuesta otro viaje. */
  private viewportInicial: Viewport | null = null;
  /** Última cabeza de cinta recibida por WebSocket (`Date.now()`); con una reciente el sondeo HTTP de la meta se salta. */
  private cabezaWsEn = 0;

  constructor(private readonly options: DvrPlayerOptions) { this.metaInicial = options.metaInicial; }

  /* ---------------------------------------------------------------- */
  /* Estado derivado                                                  */
  /* ---------------------------------------------------------------- */

  /** Fotogramas ya descargados que el cabezal todavía no ha emitido. */
  get bufferedAhead(): number { return this.frames.length; }
  /** Ventana de cámara con la que se sirvió el fotograma que está en pantalla. */
  get camaraFotograma(): Readonly<Viewport> | null { return this.viewportFotograma; }
  /** Ticks que faltan desde el cabezal hasta el último grabado. */
  get aheadOfPlayhead(): number { return Math.max(0, this.maxTick - this.currentTick); }
  /** El cabezal está en el presente: a lo sumo `liveEdgeTicks` por detrás, o en el último tick si es un archivo. */
  get atLiveEdge(): boolean { return this.aheadOfPlayhead <= (this.options.abrirEnInicio ? 0 : DVR_LIMITS.liveEdgeTicks); }
  /** Borde vivo de verdad: época vigente, sin salto pendiente y cabezal en el borde. */
  get presenteConfirmado(): boolean {
    return this.modoReloj === 'borde-vivo' && !this.jumping && this.epocaVista === null
      && this.epocaFotograma === this.epoca && this.atLiveEdge;
  }
  /** Último tick cargado (emitido o en cola): el cabezal no puede pasar de aquí. */
  get maxLoadedTick(): number { return this.frames.length ? this.frames[this.frames.length - 1]!.tick : this.currentTick; }
  private get pasoSiguiente(): number | null {
    const siguiente = this.frames[0];
    return siguiente && siguiente.nivel === this.nivel && siguiente.epoca === this.epocaFotograma
      ? siguiente.tick - this.currentTick : null;
  }
  /** Duración visual de un fotograma. Tiempo real: paso × 36 s. Paseo: paso × 1 s (un tick por segundo). */
  get tickIntervalMs(): number {
    const paso = Math.max(1, this.pasoSiguiente ?? this.paso ?? 1);
    if (this.modoReloj === 'tiempo-real') return paso * SEGUNDOS_POR_TICK * 1000;
    if (this.modoReloj === 'paseo') return paso * 1000;
    if (this.modoReloj === 'borde-vivo') return 0;
    return 1000 / (CINTA.fpsNormal * this.speed);
  }

  /** Copia del estado que ve la barra. No incluye la cola de fotogramas. */
  snapshot(): DvrState {
    return {
      enabled: this.enabled, estado: this.estado, playing: this.playing, speed: this.speed, modoReloj: this.modoReloj,
      playTick: this.playTick, currentTick: this.currentTick, minTick: this.minTick, maxTick: this.maxTick,
      latestDay: this.latestDay, simHz: this.simHz, epoca: this.epoca, epocaVista: this.epocaVista,
      nivel: this.nivel, paso: this.paso, nivelPedido: this.nivelPedido, pasoSiguiente: this.pasoSiguiente, niveles: this.niveles, almacen: this.almacen,
      serie: this.serie, bifurcaciones: this.bifurcaciones, lagunas: this.lagunas,
      bufferedAhead: this.bufferedAhead, aheadOfPlayhead: this.aheadOfPlayhead, atLiveEdge: this.atLiveEdge,
      presenteConfirmado: this.presenteConfirmado,
      loading: this.loading, error: this.error, tramo: this.tramo,
    };
  }

  /* ---------------------------------------------------------------- */
  /* Ciclo de vida                                                    */
  /* ---------------------------------------------------------------- */

  /**
   * Lee la meta y coloca el cabezal. Con historia, el primer fotograma sale ya (no espera al reloj) y no se engancha
   * al borde vivo. El modo guardado manda; si no hay, paseo. `false` si la cinta no responde.
   */
  async start(): Promise<boolean> {
    this.stopTimers();
    const gen = this.generacion, parada = this.paradas;
    try {
      const inicial = this.metaInicial; this.metaInicial = undefined;
      if (inicial && this.usarMetaInicial(inicial)) this.serieDiferida = true;
      else if (!await this.leerMeta(gen)) return false;
    }
    catch (error) { this.error = describe(error); this.notify(); return false; }
    if (!this.enabled) { this.notify(); return false; }
    const poll = this.options.metaPollMs ?? DVR_LIMITS.metaPollMs;
    if (poll > 0) this.metaTimer = setInterval(() => { if (Date.now() - this.cabezaWsEn >= poll && this.paginaEsVisible()) void this.pollMeta(); }, poll);
    if (this.hasFrames()) {
      this.asegurarVentana();
      await this.arrancar();
    } else this.notify();
    // La serie de 400 puntos (11 KB) no frena el primer fotograma: se trae cuando ya hay algo que ver.
    // Una lectura completa ya en vuelo (p. ej. Rendimiento se abrió durante el arranque) trae la misma serie: se comparte, no se encola otra.
    if (this.serieDiferida) { this.serieDiferida = false; if (parada === this.paradas && !this.polling) this.pedirMeta(); } // `generacion` ya subió con el salto de arranque: solo `stop()` cancela
    return true;
  }

  /** Guarda el marcador, aborta la meta y el trozo en vuelo, y suelta la cola. */
  stop(): void {
    this.guardarMarcador(true);
    this.stopTimers();
    this.metaAborter?.abort(); this.metaAborter = null; this.metaPendiente = false;
    this.paradas++; this.generacion++; this.secuenciaPasos++; this.cancelarTrozo(); this.jumping = false; this.refreshPending = false;
    this.metaLeida = this.metaPedida;
    this.frames = [];
    this.cameraViews = [];
  }

  /** Aplica la meta del HTML si describe una cinta con fotogramas; si no, el arranque pide la suya. */
  private usarMetaInicial(meta: CintaMeta): boolean {
    if (!meta || meta.version !== 3 || meta.estado === 'error' || !Array.isArray(meta.niveles) || !meta.niveles.length) return false;
    this.metaPedida++; this.metaLeida = this.metaPedida;
    this.applyMeta(meta);
    return this.hasFrames();
  }

  /** La cámara de la primera petición: la que dio el paisaje si ya la hay; si no la de arranque, o una de respaldo. Nunca ninguna. */
  private asegurarVentana(): void {
    if (this.viewport) return;
    this.viewport = normalizeViewport(this.options.viewportInicial ?? { x: -48, y: -32, width: DVR_LIMITS.escenaAncho, height: DVR_LIMITS.escenaAlto })
      ?? { x: -48, y: -32, width: DVR_LIMITS.escenaAncho, height: DVR_LIMITS.escenaAlto };
    this.viewportInicial = this.viewport;
  }

  /**
   * La cabeza de la cinta llegó por el socket (`cintaCabeza`): se mueve el borde sin pedir la meta. Una época nueva, una cinta que
   * rotó o una que aún no tenía fotogramas sí traen la meta entera (bifurcaciones, lagunas, niveles).
   */
  actualizarCabeza(cabeza: { epoca: number; t0: number; t1: number; hz: number; estado: CintaMeta['estado'] }): void {
    if (!this.enabled || ![cabeza.epoca, cabeza.t0, cabeza.t1, cabeza.hz].every(Number.isFinite) || cabeza.epoca < this.epoca) return;
    this.cabezaWsEn = Date.now();
    const mismaEpoca = cabeza.epoca === this.epoca;
    const cambioDeCinta = !mismaEpoca || cabeza.t0 !== this.minTick || !this.started && !this.hasFrames();
    this.estado = cabeza.estado === 'error' ? 'error' : 'ok';
    this.epoca = cabeza.epoca; this.minTick = cabeza.t0; this.simHz = cabeza.hz;
    this.maxTick = mismaEpoca ? Math.max(this.maxTick, cabeza.t1) : cabeza.t1;
    this.latestDay = Math.floor(this.maxTick / TICKS_POR_DIA) + 1;
    if (cambioDeCinta) {
      // Con la pestaña oculta no se pide nada; la cabeza del socket ya movió el borde y la meta entera se pide al volver.
      this.pedirMeta();
      return;
    }
    this.prefetch();
    this.notify();
  }

  /**
   * Pide una lectura de la meta respetando la visibilidad de la pestaña. `metaPendiente` solo se consume cuando arranca una lectura nueva:
   * con la página oculta, o con un GET de una época anterior todavía en vuelo (cuya respuesta ya no describe la cabeza actual),
   * queda marcada y `pollMeta` la dispara al terminar esa consulta, en vez de perderla.
   */
  private pedirMeta(): void {
    if (!this.paginaEsVisible() || this.polling) { this.metaPendiente = true; return; }
    this.metaPendiente = false;
    void this.pollMeta();
  }

  /** Vuelve a leer `/api/cinta/meta`: refresca límites, serie, bifurcaciones y lagunas, y rellena el búfer si hace falta. */
  pollMeta(): Promise<void> {
    if (this.polling) return this.polling;
    const run = (async () => {
      try {
        const conocidas = new Set(this.bifurcaciones.map(b => b.epoca));
        if (!await this.leerMeta()) return;
        this.error = null;
        if (!this.enabled) { this.notify(); return; }
        const nuevas = this.bifurcaciones.filter(b => !conocidas.has(b.epoca));
        if (!this.started && !this.jumping && this.hasFrames()) await this.arrancar();
        else if (this.started && !this.jumping && this.currentTick < this.minTick) await this.jump(this.minTick, 'seek', 1); // la cinta rotó bajo el cabezal
        else if (this.started && !this.jumping && nuevas.length && await this.invalidarHuerfanos(nuevas)) return this.notify();
        else this.prefetch();
      } catch (error) { this.error = describe(error); }
      this.notify();
    })();
    this.polling = run.finally(() => {
      this.polling = null;
      // Una lectura que se pidió con otra en vuelo (o con la página oculta) se reprograma ahora, no se pierde.
      if (this.metaPendiente && this.enabled && this.paginaEsVisible()) this.pedirMeta();
    });
    return this.polling;
  }

  /* ---------------------------------------------------------------- */
  /* Reproducción                                                     */
  /* ---------------------------------------------------------------- */

  /**
   * Un paso del reloj (`nowMs`: tiempo monotónico). Con la pestaña visible se acumula el intervalo entero,
   * también 200 o 500 ms. Oculta, el intervalo no cuenta: al volver, `lastNow` está vacío y no hay salto.
   * La fracción por debajo de un tick se queda.
   */
  advance(nowMs: number): void {
    if (!this.paginaVisible) this.lastNow = null;
    const transcurrido = !this.paginaVisible || this.lastNow === null || !Number.isFinite(nowMs) ? 0 : nowMs - this.lastNow;
    const dt = transcurrido > 0 ? transcurrido : 0;
    if (this.paginaVisible && Number.isFinite(nowMs)) this.lastNow = nowMs;
    if (!this.enabled || !this.started) return;
    if (this.playing && !this.jumping) {
      let seguir = true;
      if (this.modoReloj === 'borde-vivo') {
        if (dt > 0 || this.aheadOfPlayhead > DVR_LIMITS.liveMargin) this.seguirBorde();
      } else if (dt > 0 && this.esRelojDeTicks()) seguir = this.avanzarReloj(dt);
      else if (dt > 0) seguir = this.avanzarRitmo(dt);
      if (!seguir) return;
      if (dt > 0) {
        this.msReproduciendo += dt;
        if (this.msReproduciendo >= DVR_LIMITS.marcadorCadaMs) { this.msReproduciendo = 0; this.guardarMarcador(false); }
      }
    }
    if (this.refreshPending) void this.refresh();
    this.prefetch();
  }

  /** Ritmo `0,5×`…`25×`: fotogramas del nivel en curso, no segundos de mundo. */
  private avanzarRitmo(dt: number): boolean {
    this.credito += dt / 1000 * CINTA.fpsNormal * this.speed;
    // Con la cola vacía el reloj espera sin acumular deuda: al llegar el trozo no se entrega un racimo.
    if (!this.frames.length) this.credito = Math.min(this.credito, 1);
    const batch: QueuedFrame[] = [];
    let cambio = false;
    let fueraDelTramo = false;
    while (this.frames.length) {
      const next = this.frames[0]!;
      if (this.tramo && next.tick > this.tramo.hasta) { fueraDelTramo = true; break; }
      const previo = batch.length ? batch[batch.length - 1]!.nivel : this.nivel;
      const otroNivel = previo !== null && next.nivel !== previo;
      if (otroNivel) { if (!batch.length) { batch.push(this.frames.shift()!); cambio = true; this.credito = Math.max(0, this.credito - 1); } break; }
      if (this.credito + 1e-9 < 1) break;
      batch.push(this.frames.shift()!); this.credito = Math.max(0, this.credito - 1);
    }
    // A 10×–25× se cruzan varios fotogramas por rAF: solo el último se entrega. Los deltas intermedios sí se aplican.
    if (batch.length && !this.deliver(batch, 'play', batch.length - 1, cambio)) return false;
    this.cerrarReproduccion(fueraDelTramo);
    this.actualizarCabezal();
    return true;
  }

  /** Tiempo real: 1/36 ticks por segundo de pared. Paseo: 1 tick por segundo. El nivel no cambia esa cadencia. */
  private ticksPorSegundo(): number {
    return this.modoReloj === 'paseo' ? 1 : 1 / SEGUNDOS_POR_TICK;
  }

  private esRelojDeTicks(): boolean {
    return this.modoReloj === 'tiempo-real' || this.modoReloj === 'paseo';
  }

  /**
   * El hueco hasta el fotograma siguiente es su tick real (decimación), no `CINTA.fpsNormal`. La fracción que no llega
   * al siguiente tick permanece. Con la cola vacía no se guarda más de un fotograma de crédito.
   */
  private avanzarReloj(dt: number): boolean {
    this.creditoTicks += dt / 1000 * this.ticksPorSegundo();
    const batch: QueuedFrame[] = [];
    let cambio = false;
    let fueraDelTramo = false;
    while (this.frames.length) {
      const next = this.frames[0]!;
      if (this.tramo && next.tick > this.tramo.hasta) { fueraDelTramo = true; break; }
      const desde = batch.length ? batch[batch.length - 1]!.tick : this.currentTick;
      const span = next.tick - desde;
      const previo = batch.length ? batch[batch.length - 1]!.nivel : this.nivel;
      const otroNivel = previo !== null && next.nivel !== previo;
      if (otroNivel && batch.length) break;
      if (span > this.creditoTicks + 1e-9) break;
      if (span > 0) this.creditoTicks -= span;
      batch.push(this.frames.shift()!);
      if (otroNivel) { cambio = true; break; }
    }
    if (!batch.length && !this.frames.length) {
      const tope = Math.max(1, this.paso ?? 1);
      if (this.creditoTicks > tope) this.creditoTicks = tope;
    }
    if (batch.length && !this.deliver(batch, 'play', batch.length - 1, cambio)) return false;
    this.cerrarReproduccion(fueraDelTramo);
    this.actualizarCabezal();
    this.notificarSegundo();
    return true;
  }

  /** Borde vivo: la cola se drena en orden y sin discontinuidad; solo un hueco grande salta al borde de un golpe. */
  private seguirBorde(): void {
    if (this.jumping) return;
    const objetivo = this.liveTick();
    if (this.currentTick >= objetivo) return;
    const siguiente = this.frames[0];
    const paso = Math.max(1, siguiente?.paso ?? this.paso ?? 1);
    const umbralSalto = Math.max(DVR_LIMITS.bordeJumpTicks, paso * 64);
    // Hueco contenido (hasta 2 bloques L0 completos): se drena en orden y sin
    // discontinuidad a 60 avances/s. Un hueco grande no se drena: salta de un golpe (abajo).
    if (siguiente && siguiente.tick <= objetivo && siguiente.tick - this.currentTick <= paso * 2
      && objetivo - this.currentTick <= umbralSalto) {
      const next = this.frames.shift()!;
      const cambio = this.nivel !== null && next.nivel !== this.nivel;
      this.deliver([next], 'play', 0, cambio);
      return;
    }
    // Sin el fotograma siguiente a mano solo un hueco grande merece un salto; si no, se espera al trozo
    // en vuelo en vez de meter una discontinuidad en cada sondeo de la meta.
    if (objetivo - this.currentTick <= umbralSalto) return;
    void this.jump(objetivo, 'seek', 1);
  }

  private cerrarReproduccion(fueraDelTramo: boolean): void {
    if (this.tramo && (fueraDelTramo || this.currentTick >= this.tramo.hasta ||
        (!this.frames.length && this.currentTick >= this.maxTick))) {
      this.tramo = null; this.playing = false; this.credito = 0; this.creditoTicks = 0;
      this.options.onAviso?.('Terminó el tramo.'); this.notify();
    } else if (this.options.abrirEnInicio && this.currentTick >= this.maxTick) {
      this.playing = false; this.credito = 0; this.creditoTicks = 0; this.notify();
    }
  }

  /** Publica el reloj de la barra cuando cambia el segundo de mundo, sin esperar al fotograma siguiente. */
  private notificarSegundo(): void {
    if (!this.esRelojDeTicks()) return;
    const segundo = Math.floor(Math.max(0, this.playTick) * SEGUNDOS_POR_TICK + 1e-9);
    if (segundo === this.ultimoSegundo) return;
    this.ultimoSegundo = segundo;
    this.notify();
  }

  /* ---------------------------------------------------------------- */
  /* Controles                                                        */
  /* ---------------------------------------------------------------- */

  /** Pausa o reanuda. Al reanudar, el hueco de la pausa no se reproduce. */
  setPlaying(playing: boolean): void {
    if (this.playing === playing) return;
    this.playing = playing;
    if (playing) this.lastNow = null; // el hueco de la pausa, o de una pestaña dormida, no se reproduce
    else this.guardarMarcador(false);
    this.notify();
  }

  /** Pausa si estaba en marcha y reanuda si estaba en pausa. */
  togglePlaying(): void { this.setPlaying(!this.playing); }

  /**
   * Pide un trozo sin mover el cabezal, sin vaciar la cola y sin emitir fotograma.
   * La señal es de quien llama: cancelar esta consulta no corta la reproducción, ni al revés.
   */
  consultarAparte(req: ChunkReq, signal: AbortSignal): Promise<ChunkResp> {
    return this.options.fetchChunk({ ...req, signal });
  }

  /** Ritmo explícito (`0,5×`…`25×`). Sale de tiempo real y del borde vivo. Ignora lo que no está en el contrato. */
  setSpeed(speed: Velocidad): void {
    if (!VELOCIDADES.includes(speed)) return;
    if (this.modoReloj === 'ritmo' && this.speed === speed) return;
    this.modoReloj = 'ritmo';
    this.speed = speed;
    this.credito = 0;
    this.prefetch();
    this.guardarMarcador(false);
    this.notify();
  }

  /** La pestaña pasó a oculta o volvió. El hueco intermedio no se reproduce. */
  setPaginaVisible(visible: boolean): void {
    if (this.paginaVisible === visible) return;
    this.paginaVisible = visible;
    this.lastNow = null;
    if (visible && this.metaPendiente && this.enabled) this.pedirMeta();
  }

  /** ¿Se puede pedir algo por la red? Ni la pestaña oculta ni el reproductor avisado de que la página se va. */
  private paginaEsVisible(): boolean {
    return this.paginaVisible && (typeof document === 'undefined' || document.visibilityState === 'visible');
  }

  /** Vuelve a 1 s de mundo por 1 s de pared, en el fotograma actual, sin saltar al borde. */
  entrarEnTiempoReal(): void {
    this.entrarReloj('tiempo-real');
  }

  /** Un tick de mundo por segundo de pared, en cualquier nivel. En detalle, un fotograma cada 4 s. */
  entrarEnPaseo(): void {
    this.entrarReloj('paseo');
  }

  private entrarReloj(modo: 'tiempo-real' | 'paseo'): void {
    if (this.modoReloj === modo) return;
    this.modoReloj = modo;
    this.credito = 0;
    this.creditoTicks = 0;
    this.lastNow = null;
    this.actualizarCabezal();
    this.prefetch();
    this.guardarMarcador(false);
    this.notify();
  }

  /** Un seek o un paso sueltan el borde vivo: si no, el siguiente fotograma desharía la búsqueda. */
  private soltarBorde(): void {
    if (this.modoReloj !== 'borde-vivo') return;
    this.modoReloj = 'tiempo-real';
    this.creditoTicks = 0;
    this.lastNow = null;
    this.guardarMarcador(false);
  }

  /** `'auto'` (por defecto) o un nivel fijo: se repite lo cargado en el tick actual con el nivel pedido. */
  setNivel(nivel: Nivel | 'auto'): Promise<void> {
    if (this.nivelPedido === nivel) return Promise.resolve();
    this.nivelPedido = nivel;
    return this.started ? this.seek(this.currentTick) : (this.notify(), Promise.resolve());
  }

  /** Mira la historia huérfana de una época (`null` vuelve a lo visible) desde `tick`. */
  verEpoca(epoca: number | null, tick = this.currentTick): Promise<void> {
    this.epocaVista = epoca;
    return this.started ? this.seek(tick) : (this.notify(), Promise.resolve());
  }

  /** Salta a `tick` (acotado a la cinta y fuera de las lagunas), descarta lo cargado y emite el fotograma en cuanto llega. */
  async seek(tick: number): Promise<void> {
    if (!this.enabled || !Number.isFinite(tick)) return;
    this.tramo = null;
    this.soltarBorde();
    await this.jump(tick, 'seek', Math.sign(tick - this.currentTick) || 1);
  }

  /** Un fotograma atrás (-1) o adelante (+1). Pausa si estaba reproduciendo. */
  step(delta: -1 | 1): Promise<void> {
    if (!this.enabled || !this.started) return Promise.resolve();
    this.tramo = null;
    this.soltarBorde();
    if (this.playing) { this.playing = false; this.notify(); }
    if (delta > 0) { this.secuenciaPasos++; return this.adelantar(); }
    // Varios clics seguidos se encadenan: cada uno parte del fotograma en que dejó el anterior.
    const pedido = this.secuenciaPasos;
    const run = this.pasos.then(() => pedido === this.secuenciaPasos ? this.retroceder() : undefined);
    this.pasos = run.catch(() => undefined);
    return run;
  }

  /** Reproduce hasta el último fotograma disponible dentro del intervalo elegido. */
  async reproducirTramo(desde: number, hasta: number): Promise<void> {
    if (!this.enabled || !Number.isFinite(desde) || !Number.isFinite(hasta)) return;
    const inicio = clamp(Math.floor(desde), this.minTick, this.maxTick);
    const fin = clamp(Math.floor(hasta), this.minTick, this.maxTick);
    if (fin <= inicio) { this.options.onAviso?.('El final debe estar después del inicio.'); return; }
    const tramo = { desde: inicio, hasta: fin };
    this.tramo = tramo;
    this.soltarBorde();
    this.playing = false;
    const ok = await this.jump(inicio, 'seek', 1, { tramo });
    if (this.tramo !== tramo) return; // Otro salto o tramo sustituyó a este mientras llegaba el corte.
    if (!ok) { this.tramo = null; this.notify(); return; }
    this.playing = true; this.lastNow = null; this.notify();
  }

  /** Borde vivo, a propósito: salta al presente de la cinta y lo sigue. En archivo es el último fotograma, pausado. */
  async jumpToLiveEdge(): Promise<void> {
    this.tramo = null;
    this.playing = !this.options.abrirEnInicio;
    if (!this.enabled) { this.notify(); return; }
    this.epocaVista = null;
    const seguir = !this.options.abrirEnInicio;
    if (seguir) this.modoReloj = 'borde-vivo';
    // La meta puede tener varios segundos: el motor y la reproducción tienen relojes distintos.
    // Una orden posterior del usuario invalida esta consulta, incluso antes de pedir el trozo.
    if (seguir) {
      this.secuenciaPasos++;
      const gen = this.iniciarSalto();
      try { await this.leerMeta(gen); } catch { /* Se puede buscar con la última meta conocida. */ }
      if (gen !== this.generacion) return;
      if (this.modoReloj !== 'borde-vivo') { this.terminarSalto(); this.notify(); this.prefetch(); return; }
    }
    if (await this.jump(this.liveTick(), 'seek', 1, { alPresente: seguir })) this.guardarMarcador(false);
  }

  /** La cámara cambió: se fusiona ~200 ms y se refresca el trozo en `currentTick` sin perder la posición. */
  setViewport(viewport: Viewport): void {
    const next = normalizeViewport(viewport);
    if (!next) return;
    if (mismaVentana(next, this.pendingViewport ?? this.viewport)) return;
    // Lo que el paisaje pide por primera vez ya está dentro de la ventana de arranque (más ancha): no cuesta otro viaje.
    if (this.viewportInicial && !this.pendingViewport && mismaVentana(this.viewport, this.viewportInicial)
      && contiene(this.viewportInicial, next)) return;
    this.viewportInicial = null;
    this.pendingViewport = next;
    clearTimeout(this.recuperaTimer); this.recuperaTimer = undefined; // la cámara nueva se aplica por su propio debounce
    // Puede haber un fotograma aún sin emitir para una cámara intermedia. Conserva sólo la cola de la escena visible
    // y la de la última ventana solicitada, también durante los milisegundos de fusión de la cámara.
    this.frames = this.frames.filter(frame => mismaVentana(frame.viewport, this.viewportFotograma) || mismaVentana(frame.viewport, next));
    if (!this.started && !this.jumping) { this.viewport = next; this.pendingViewport = null; return; }
    if (this.viewportTimer !== undefined) return; // la ventana no se rearma con cada movimiento: sale con la última cámara
    this.viewportTimer = setTimeout(() => { this.viewportTimer = undefined; void this.applyViewport(); }, this.options.viewportCoalesceMs ?? DVR_LIMITS.viewportCoalesceMs);
  }

  /** Aplica ya la cámara pendiente (las pruebas lo usan en lugar de esperar el temporizador). */
  flushViewport(): Promise<void> {
    clearTimeout(this.viewportTimer); this.viewportTimer = undefined;
    return this.applyViewport();
  }

  /** Guarda el marcador ya (al salir de la página: `keepalive`, porque `sendBeacon` no puede hacer PUT). */
  guardarAlSalir(): void { this.guardarMarcador(true); }

  /* ---------------------------------------------------------------- */
  /* Arranque y marcadores                                            */
  /* ---------------------------------------------------------------- */

  private async arrancar(): Promise<void> {
    if (this.options.abrirEnInicio) {
      this.modoReloj = 'ritmo';
      this.speed = 1;
      this.playing = false;
      const escena = this.escenaDisponible();
      if (escena) {
        const generacionEscena = this.generacion + 1;
        if (await this.jump(escena.tick, 'start', 1, { escena })) return;
        if (this.generacion !== generacionEscena) return; // El reproductor se cerró o el usuario eligió otro fotograma.
      }
      await this.jump(this.minTick, 'start', 1);
      return;
    }
    const guardado = this.options.marcadores?.leerModo() ?? null;
    if (guardado?.modo === 'borde-vivo') this.modoReloj = 'borde-vivo';
    else if (guardado?.modo === 'tiempo-real') this.modoReloj = 'tiempo-real';
    else if (guardado?.modo === 'ritmo') { this.modoReloj = 'ritmo'; this.speed = guardado.velocidad; }
    else this.modoReloj = 'paseo';
    if (this.modoReloj === 'borde-vivo') {
      await this.jump(this.liveTick(), 'start', 1, { alPresente: true });
      this.options.onAviso?.('Borde vivo: sigues el presente de la cinta.');
      return;
    }
    let marcador: Marcador | null = null;
    try { marcador = await this.options.marcadores?.ultimo() ?? null; } catch { marcador = null; }
    if (marcador && this.maxTick >= marcador.t) {
      const objetivo = clamp(marcador.t, this.minTick, this.maxTick);
      if (await this.jump(objetivo, 'start', 1)) {
        const dia = Math.floor(this.currentTick / TICKS_POR_DIA) + 1;
        const resto = this.maxTick - this.currentTick;
        this.options.onAviso?.(resto <= DVR_LIMITS.liveEdgeTicks
          ? `Retomando en el día ${dia} · estás en el presente`
          : `Retomando en el día ${dia} · el presente está a ${diasDeTicks(resto)} días`);
        return;
      }
    }
    // Historia navegable, ya. No se espera al reloj ni se engancha el borde vivo a la velocidad del motor.
    await this.jump(tickDeHistoria(this.minTick, this.maxTick), 'start', 1);
  }

  private escenaDisponible(): EscenaArchivo | undefined {
    const escena = this.options.escenaArchivo, nivel = this.niveles.find(n => n.nivel === 0);
    if (!escena || !nivel) return undefined;
    const desde = escena.tramo?.desde ?? escena.tick, hasta = escena.tramo?.hasta ?? escena.tick;
    // El paso del nivel es nominal. Un reinicio puede desplazar la fase de los fotogramas reales.
    if (desde < Math.max(this.minTick, nivel.t0) || hasta > Math.min(this.maxTick, nivel.t1)
      || this.lagunas.some(l => (l.nivel === undefined || l.nivel === 0) && l.t0 < hasta && l.t1 > desde)) return undefined;
    return escena;
  }

  private guardarMarcador(alSalir: boolean): void {
    const perfil = this.options.marcadores;
    if (!perfil || !this.started || this.marcadorEnVuelo && !alSalir) return;
    this.marcadorEnVuelo = true;
    perfil.guardarModo({ modo: this.modoReloj, velocidad: this.speed });
    // El servidor solo admite los múltiplos de `CINTA.velocidades`. El modo vive en el almacén local.
    const velocidad = this.modoReloj === 'ritmo' ? this.speed : 1;
    void perfil.guardar({ epoca: this.epocaFotograma ?? this.epoca, t: this.currentTick, nivel: this.nivel ?? 0, velocidad }, alSalir)
      .catch(() => undefined).finally(() => { this.marcadorEnVuelo = false; });
  }

  /* ---------------------------------------------------------------- */
  /* Internos                                                         */
  /* ---------------------------------------------------------------- */

  /**
   * La cámara nueva NO congela la reproducción. Lo ya cargado (recortado para la cámara anterior) sigue
   * reproduciéndose; se cancela lo aún no recibido para la cámara anterior y se pide su recambio desde el cabezal.
   */
  private applyViewport(): Promise<void> {
    const next = this.pendingViewport; this.pendingViewport = null;
    if (!next) return Promise.resolve();
    if (mismaVentana(next, this.viewport)
        && (mismaVentana(next, this.viewportFotograma) || this.peticion)) return Promise.resolve();
    this.viewport = next;
    if (this.peticion && !this.peticion.fija && !mismaVentana(this.peticion.viewport, next)) this.cancelarTrozo();
    if (!this.enabled || !this.started || this.jumping) return Promise.resolve();
    this.refreshPending = !mismaVentana(next, this.viewportFotograma); this.refreshReintentos = 0;
    this.agotado = null;
    if (this.refreshPending) this.error = null;
    return this.refresh();
  }

  /** Trozo con la cámara actual desde `currentTick`; espera su turno si ya hay una petición en vuelo. */
  private async refresh(): Promise<void> {
    if (!this.refreshPending || this.peticion || this.jumping || this.pendingViewport || this.error || !this.enabled || !this.started) return;
    this.refreshPending = false;
    const gen = this.generacion, viewport = this.viewport;
    const cached = !this.playing && this.cameraViews.find(({ position }) => position.tick === this.currentTick
      && position.nivel === this.nivel && this.epocaValida(position.epoca, position.tick)
      && position.tick >= this.minTick && mismaVentana(position.viewport, viewport));
    if (cached) {
      this.frames = this.frames.filter(frame => mismaVentana(frame.viewport, viewport));
      this.emit(cached.frame, 'refresh', 0, false, cached.position, undefined);
      this.prefetch();
      return;
    }
    // En pausa o paseo interesa la primera imagen de la cámara. El resto se puede pedir después.
    const n = !this.playing || this.esRelojDeTicks() ? 1 : this.chunkCount();
    const pedido = this.fetchChunk(this.currentTick, n, gen);
    this.notify();
    const chunk = await pedido;
    if (gen !== this.generacion) return; // un salto lo reemplazó
    if (!chunk) {
      if (mismaVentana(viewport, this.pendingViewport ?? this.viewport) && this.refreshReintentos++ < 3) this.refreshPending = true;
      this.notify(); return;
    }
    this.applyChunkBounds(chunk); this.error = null;
    // El cabezal siguió avanzando mientras volaba: el trozo se corta en el tick que se ve ahora.
    const list = DvrPlayer.ordered(chunk, this.currentTick - 1, viewport);
    const first = list.shift();
    if (!first) { // el cabezal ya pasó este trozo: se reintenta con la cámara actual (unas pocas veces)
      if (this.refreshReintentos++ < 3) this.refreshPending = true;
      this.notify(); return;
    }
    if (first.tick !== this.currentTick) {
      this.frames = [...this.frames.filter(frame => frame.tick < first.tick), first, ...list].slice(0, DVR_LIMITS.maxFrames);
      this.notify(); return; // sin fotograma en el tick actual: la nueva cámara comienza en el siguiente disponible
    }
    let decoded: { frame: WorldView };
    try { decoded = this.decode(first); }
    catch (error) { this.error = describe(error); this.notify(); return; }
    this.frames = list.slice(0, DVR_LIMITS.maxFrames);
    // Mismo tick con la ventana nueva: se repinta sin discontinuidad (los cuerpos siguen su interpolación).
    this.emit(decoded.frame, 'refresh', 0, false, first, undefined);
    this.prefetch();
  }

  private hasFrames(): boolean { return this.niveles.length > 0 && this.maxTick >= this.minTick; }
  private liveTick(): number { return this.options.abrirEnInicio ? this.maxTick : Math.max(this.minTick, this.maxTick - DVR_LIMITS.liveMargin); }
  /** Fotogramas por trozo. Con una ventana ancha (> 128×96) cada fotograma pesa más: 48 a 32 según el área, para no rozar el tope de 8 MB;
   * nunca menos de `minChunkCount` (2 bloques L0 de 16). */
  private chunkCount(): number {
    const base = this.modoReloj === 'ritmo' && this.speed >= DVR_LIMITS.fastSpeed ? DVR_LIMITS.fastChunkCount : DVR_LIMITS.chunkCount;
    const v = this.viewport;
    if (!v || v.width <= DVR_LIMITS.ventanaAnchaAncho && v.height <= DVR_LIMITS.ventanaAnchaAlto) return Math.max(DVR_LIMITS.minChunkCount, base);
    const { anchaChunkMax, anchaChunkMin, anchaMinArea, anchaMaxArea, minChunkCount } = DVR_LIMITS;
    const t = clamp((v.width * v.height - anchaMinArea) / (anchaMaxArea - anchaMinArea), 0, 1);
    return Math.max(minChunkCount, Math.min(base, Math.round(anchaChunkMax - t * (anchaChunkMax - anchaChunkMin))));
  }
  /** Colchón mínimo por delante antes de pedir más: ≥ 45 fotogramas y, a velocidad alta, ≈ 1,5 s de reproducción. */
  private prefetchThreshold(): number { return Math.max(DVR_LIMITS.prefetchBelow, Math.ceil(CINTA.fpsNormal * this.speed * 1.5)); }

  private stopTimers(): void {
    clearInterval(this.metaTimer); this.metaTimer = undefined;
    clearTimeout(this.viewportTimer); this.viewportTimer = undefined;
    clearTimeout(this.recuperaTimer); this.recuperaTimer = undefined;
  }

  private async leerMeta(gen?: number): Promise<boolean> {
    const pedido = ++this.metaPedida;
    const signal = (this.metaAborter ??= new AbortController()).signal;
    let meta: CintaMeta;
    try { meta = await this.options.fetchMeta(signal); }
    catch (error) { if (signal.aborted) return false; throw error; }
    if (signal.aborted) return false;
    if (pedido <= this.metaLeida || gen !== undefined && gen !== this.generacion || this.enabled && meta.epoca < this.epoca) return false;
    this.metaLeida = pedido;
    this.applyMeta(meta);
    this.serieDiferida = false; // una meta completa aceptada ya trae la serie: la lectura diferida del arranque sobra (`metaPendiente` se conserva para cabeza/época)
    return true;
  }

  private applyMeta(meta: CintaMeta): void {
    const mismaEpoca = this.enabled && meta.epoca === this.epoca;
    this.enabled = true;
    this.estado = meta.estado === 'error' ? 'error' : 'ok';
    if (Number.isFinite(meta.epoca)) this.epoca = meta.epoca;
    if (Number.isFinite(meta.t0)) this.minTick = meta.t0;
    if (Number.isFinite(meta.t1)) this.maxTick = mismaEpoca ? Math.max(this.maxTick, meta.t1) : meta.t1;
    if (Number.isFinite(meta.hz)) this.simHz = meta.hz;
    this.latestDay = Math.floor(this.maxTick / TICKS_POR_DIA) + 1;
    this.niveles = Array.isArray(meta.niveles) ? meta.niveles : [];
    this.almacen = leerAlmacenCinta(meta);
    this.bifurcaciones = Array.isArray(meta.bifurcaciones) ? meta.bifurcaciones : [];
    this.lagunas = Array.isArray(meta.lagunas) ? meta.lagunas : [];
    this.serie = Array.isArray(meta.serie) ? meta.serie : [];
    this.cameraViews = this.cameraViews.filter(({ position: { tick, nivel, epoca } }) =>
      this.epocaValida(epoca, tick)
      && this.niveles.some(n => n.nivel === nivel && n.t0 <= tick && tick <= n.t1)
      && !this.lagunas.some(l => (l.nivel === undefined || l.nivel === nivel) && l.t0 < tick && tick < l.t1));
    this.frames = this.frames.filter(frame => this.epocaValida(frame.epoca, frame.tick) && frame.tick >= this.minTick);
    if (this.tramo && (this.tramo.desde < this.minTick || this.tramo.hasta > this.maxTick)) {
      this.tramo = null; this.playing = false;
      this.options.onAviso?.('El tramo ya no está completo en la cinta.');
    }
  }

  private applyChunkBounds(chunk: ChunkResp): void {
    if (chunk.baseFrame && this.epocaVista === null && chunk.epoca === this.epoca && Number.isFinite(chunk.t1) && chunk.t1 > this.maxTick) {
      this.maxTick = chunk.t1;
      this.latestDay = Math.floor(this.maxTick / TICKS_POR_DIA) + 1;
    }
  }

  private epocaValida(epoca: number, tick: number): boolean {
    if (this.epocaVista !== null) return epoca === this.epocaVista;
    return epoca <= this.epoca && !this.bifurcaciones.some(b => epoca <= b.epoca && tick >= b.desde);
  }

  /** Un tick dentro de una laguna salta a su borde: hacia delante a `t1`, hacia atrás a `t0`. */
  private fueraDeLaguna(tick: number, direccion: number): number {
    for (const l of this.lagunas) if (tick > l.t0 && tick < l.t1) return direccion >= 0 ? l.t1 : l.t0;
    return tick;
  }

  /** El siguiente tick que pedir tras `cargado`, saltando la laguna que haya delante. */
  private siguienteT(cargado: number): number { return this.fueraDeLaguna(cargado + 1, 1); }

  /**
   * Una bifurcación nueva hace huérfano lo que viene después de su punto (`desde`): los fotogramas en cola de ese
   * tramo ya no son lo visible y se descartan. Si el cabezal estaba dentro de lo olvidado, vuelve al punto de la
   * bifurcación. Devuelve si hizo un salto.
   */
  private async invalidarHuerfanos(nuevas: Bifurcacion[]): Promise<boolean> {
    if (this.epocaVista !== null || !nuevas.length) return false;
    const desde = Math.min(...nuevas.map(b => b.desde));
    if (this.currentTick >= desde) { await this.jump(desde, 'seek', -1); return true; }
    const antes = this.frames.length;
    this.frames = this.frames.filter(f => f.tick <= desde);
    this.agotado = null;
    if (this.frames.length !== antes) this.prefetch();
    return false;
  }

  /**
   * Expande (si hace falta) la tanda de entradas cruzadas por el cabezal y entrega la última. Devuelve `false` si un
   * delta corrupto obligó a descartar la cola (el error queda en `error` y se repide desde el tick actual).
   */
  private deliver(batch: QueuedFrame[], reason: DvrFrameReason, skipped: number, cambioDeNivel: boolean): boolean {
    let frame: WorldView | null = null, changed: Tile[] | undefined = [];
    try {
      for (const entry of batch) {
        const decoded = this.decode(entry);
        frame = decoded.frame;
        if (decoded.changedTiles === undefined || !mismaVentana(entry.viewport, this.viewportFotograma)) changed = undefined;
        else if (changed) { for (const tile of decoded.changedTiles) changed.push(tile); }
      }
    } catch (error) {
      this.error = describe(error); this.frames = []; this.notify();
      return false;
    }
    if (!frame) return true;
    this.emit(frame, reason, skipped, cambioDeNivel, batch[batch.length - 1]!, changed);
    return true;
  }

  /** Un fotograma de la cola → `WorldView`. Los completos pasan tal cual; un delta se aplica sobre su cadena. */
  private decode(entry: QueuedFrame): { frame: WorldView; changedTiles?: Tile[] } {
    if (entry.full) {
      if (entry.chain) { entry.chain.frame = entry.full; entry.chain.tileIndex = null; }
      return { frame: entry.full };
    }
    const chain = entry.chain, delta = entry.delta;
    if (!chain?.frame || !delta) throw new Error('Delta de la cinta sin fotograma base.');
    if ((delta.tilesPatch?.length || delta.tilesPatchCol?.n || delta.removedTiles?.length) && !chain.tileIndex) chain.tileIndex = indexTiles(chain.frame.tiles);
    const { frame, changedTiles } = applyClientTapeDelta(chain.frame, delta, chain.tileIndex ?? undefined);
    chain.frame = frame; this.decodedDeltas++;
    return delta.removedTiles?.length ? { frame } : { frame, changedTiles };
  }

  /**
   * Entrega un fotograma. `cambioDeNivel`: el nivel de `entry` difiere del anterior (se calcula aquí si el llamador no
   * lo sabe: un salto siempre es discontinuo). Cruzar una laguna es discontinuo; cruzar una bifurcación solo avisa,
   * porque el mundo restaurado continúa desde el mismo punto.
   */
  private emit(frame: WorldView, reason: DvrFrameReason, skipped: number, cambioDeNivel: boolean | 'salto', entry: FramePosition, changedTiles: Tile[] | undefined): void {
    const previo = this.currentTick, habiaFotograma = this.started;
    const salto = cambioDeNivel === 'salto';
    const cambio = cambioDeNivel === true || this.nivel !== null && this.nivel !== entry.nivel;
    let discontinuity = salto || cambio || habiaFotograma && this.epocaFotograma !== entry.epoca;
    this.currentTick = frame.tick; this.started = true; this.epocaFotograma = entry.epoca;
    this.viewportFotograma = entry.viewport;
    this.nivel = entry.nivel; this.paso = entry.paso;
    if (!salto && habiaFotograma && frame.tick > previo) {
      for (const l of this.lagunas) if (previo <= l.t0 && frame.tick >= l.t1) { discontinuity = true; this.options.onMarca?.({ tipo: 'laguna', laguna: l, texto: textoLaguna(l) }); }
      for (const b of this.bifurcaciones) if (previo < b.desde && frame.tick >= b.desde) this.options.onMarca?.({ tipo: 'bifurcacion', bifurcacion: b, texto: textoBifurcacion(b) });
    }
    this.actualizarCabezal();
    // En pausa se puede volver a una cámara ya decodificada en este mismo instante grabado.
    if (discontinuity || frame.tick !== previo) this.cameraViews = [];
    const { tick, nivel, paso, epoca, viewport } = entry;
    this.cameraViews = [{ frame, position: { tick, nivel, paso, epoca, viewport } },
      ...this.cameraViews.filter(view => !mismaVentana(view.position.viewport, viewport))].slice(0, MAX_CAMERA_VIEWS);
    const presente = !this.options.abrirEnInicio && this.epocaVista === null && entry.epoca === this.epoca && this.atLiveEdge;
    this.options.onFrame(frame, { reason, presente, tickIntervalMs: this.tickIntervalMs, skipped, discontinuity, nivel: entry.nivel, paso: entry.paso, cambioDeNivel: cambio, epoca: entry.epoca, ...(changedTiles ? { changedTiles } : {}) });
    this.notify();
  }

  /** `playTick`: el último fotograma más la fracción de reloj hacia el siguiente. En tiempo real la fracción es en ticks. */
  private actualizarCabezal(): void {
    if (this.esRelojDeTicks() && !this.jumping) {
      const siguiente = this.frames[0];
      const bruto = this.currentTick + Math.max(0, this.creditoTicks);
      this.playTick = siguiente ? Math.min(bruto, siguiente.tick) : this.currentTick;
      return;
    }
    const siguiente = this.frames[0];
    this.playTick = siguiente && this.playing && !this.jumping
      ? this.currentTick + clamp(this.credito, 0, 1) * (siguiente.tick - this.currentTick)
      : this.currentTick;
  }

  private notify(): void { this.options.onStateChange?.(this.snapshot()); }

  private cancelarTrozo(): void {
    this.peticion?.aborter.abort();
    this.peticion = null; this.cargando = null; this.loading = false;
  }

  /** `x, y, w, h` de toda petición de trozo: la cámara pedida o, si aún no hay ninguna, la de arranque o la de respaldo. Jamás el mundo entero. */
  private camaraDePeticion(v: Viewport | null): Pick<ChunkReq, 'x' | 'y' | 'w' | 'h'> {
    if (!v) { this.asegurarVentana(); v = this.viewport; }
    return v ? { x: v.x, y: v.y, w: v.width, h: v.height } : {};
  }

  private async fetchChunk(t: number, n: number, gen: number,
    { v = this.viewport, fija = false }: {
      v?: Viewport | null; fija?: boolean;
    } = {}): Promise<ChunkResp | null> {
    const aborter = new AbortController();
    const peticion = { aborter, viewport: v, fija };
    this.peticion = peticion; this.loading = true;
    const vigente = () => gen === this.generacion && !aborter.signal.aborted
      && (fija || mismaVentana(v, this.pendingViewport ?? this.viewport));
    let alAbortar!: () => void;
    const cancelada = new Promise<null>(resolve => {
      alAbortar = () => resolve(null);
      aborter.signal.addEventListener('abort', alAbortar, { once: true });
    });
    try {
      const chunk = await Promise.race([cancelada, this.options.fetchChunk({
        t, n, nivel: this.nivelPedido, ...(this.epocaVista !== null ? { epoca: this.epocaVista } : {}),
        ...this.camaraDePeticion(v), formato: DVR_LIMITS.formatoTrozo, signal: aborter.signal,
      })]);
      return chunk && vigente() && this.epocaValida(chunk.epoca, chunk.t1) ? chunk : null;
    } catch (error) {
      if (vigente()) this.error = describe(error);
      return null;
    } finally {
      aborter.signal.removeEventListener('abort', alAbortar);
      if (this.peticion === peticion) { this.peticion = null; this.loading = false; }
    }
  }

  /**
   * Fotogramas de un trozo en orden de tick y sin repetidos, a partir de `after` (exclusivo): una base completa (el
   * fotograma clave ≤ t) y sus deltas sin expandir. Lo anterior a `after` se aplica ya a la cadena (son pocos: un
   * bloque) para que siga siendo exacta.
   */
  private static ordered(chunk: ChunkResp, after: number, viewport: Viewport | null): QueuedFrame[] {
    const out: QueuedFrame[] = [];
    if (!chunk.baseFrame && !chunk.deltas?.length) return out;
    const chain: DeltaChain = { frame: null, tileIndex: null };
    const meta = { nivel: chunk.nivel, paso: chunk.paso, epoca: chunk.epoca, viewport };
    const entries: QueuedFrame[] = [];
    // Con `fmt=col` la base trae `tilesCol`; se decodifica aquí, una vez (las deltas `tilesPatchCol` las decodifica `applyClientTapeDelta`).
    if (chunk.baseFrame) {
      const full = decodificarTeselasBase(chunk.baseFrame as WorldView & { tilesCol?: TilesColumnar });
      entries.push({ tick: full.tick, full, chain, ...meta });
    }
    for (const delta of [...(chunk.deltas ?? [])].sort((a, b) => a.tick - b.tick)) entries.push({ tick: delta.tick, delta, chain, ...meta });
    for (const entry of entries) {
      if (!Number.isFinite(entry.tick) || (out.length && out[out.length - 1]!.tick === entry.tick)) continue;
      if (entry.tick <= after) { DvrPlayer.foldIntoChain(entry); continue; }
      out.push(entry);
    }
    return out;
  }

  /** Aplica a la cadena una entrada que no se pondrá en cola (anterior al punto de corte). */
  private static foldIntoChain(entry: QueuedFrame): void {
    const chain = entry.chain; if (!chain) return;
    if (entry.full) { chain.frame = entry.full; chain.tileIndex = null; return; }
    if (!chain.frame || !entry.delta) return;
    chain.frame = applyClientTapeDelta(chain.frame, entry.delta).frame; chain.tileIndex = null;
  }

  private iniciarSalto(): number {
    const gen = ++this.generacion;
    clearTimeout(this.recuperaTimer); this.recuperaTimer = undefined;
    this.cancelarTrozo();
    this.frames = []; this.jumping = true; this.loading = true; this.refreshPending = false;
    this.cameraViews = [];
    this.credito = 0; this.creditoTicks = 0; this.agotado = null;
    this.notify();
    return gen;
  }

  private terminarSalto(): void {
    this.jumping = false; this.loading = false; this.lastNow = null;
  }

  /** Mantiene el destino temporal al cambiar de cámara durante el salto. */
  private async fetchSalto(t: number, n: number, gen: number, escena?: Viewport | null): Promise<{ chunk: ChunkResp | null; viewport: Viewport | null }> {
    for (;;) {
      const viewport = escena ?? this.pendingViewport ?? this.viewport;
      const chunk = await this.fetchChunk(t, n, gen, { v: viewport, fija: !!escena });
      if (gen !== this.generacion || escena || mismaVentana(viewport, this.pendingViewport ?? this.viewport)) return { chunk, viewport };
    }
  }

  /**
   * Salto: invalida lo cargado y lo pedido, repide desde `t` y emite el fotograma en que cae. El primer pintado sale
   * de la base del trozo (el fotograma clave ≤ t) y, si hay deltas hasta `t`, se aplican de una vez para aterrizar en
   * el último fotograma ≤ t en vez de reproducir el tramo desde el fotograma clave. Devuelve si pintó algo.
   */
  private async jump(t: number, reason: DvrFrameReason, direccion: number,
    { tramo, alPresente, escena }: { tramo?: Readonly<{ desde: number; hasta: number }>; alPresente?: boolean; escena?: EscenaArchivo } = {}): Promise<boolean> {
    const target = this.fueraDeLaguna(clamp(Math.floor(t), this.minTick, Math.max(this.minTick, this.maxTick)), direccion);
    this.secuenciaPasos++;
    const gen = this.iniciarSalto();
    const { escenaAncho, escenaAlto } = DVR_LIMITS;
    const ventanaEscena = escena ? normalizeViewport({ x: escena.x - escenaAncho / 2, y: escena.y - escenaAlto / 2,
      width: escenaAncho, height: escenaAlto }) : null;
    const n = reason === 'start' && !alPresente && !this.options.abrirEnInicio ? 1 : this.chunkCount();
    let { chunk, viewport } = await this.fetchSalto(target, n, gen, ventanaEscena);
    if (gen !== this.generacion) return false; // otro salto lo reemplazó
    // Después de restaurar, el margen puede quedar en la rama anterior aunque ya haya fotos de la época viva.
    if (alPresente && chunk && chunk.epoca !== this.epoca && target < this.maxTick) {
      ({ chunk, viewport } = await this.fetchSalto(this.maxTick, 1, gen, ventanaEscena));
      if (gen !== this.generacion) return false;
    }
    // Con `fmt=col` y n > 1 el tramo arranca en el primer fotograma ≥ t (sin reenviar los anteriores). Si t cae entre dos
    // fotogramas, el aterrizaje ≤ t se pide aparte (n = 1: el último fotograma ≤ t) y el tramo queda como cola.
    let previo: QueuedFrame | undefined;
    let colaVieja = false; // la cámara cambió durante el respaldo n = 1: el tramo `list` sigue recortado para la cámara anterior
    let viewportAterrizaje = viewport; // la cámara del fotograma en que se cae (la del respaldo n = 1 si lo hubo)
    let respaldoSinCamara = false; // el respaldo n = 1 falló y la cámara ya no es la del tramo: aterrizar pintaría la cámara vieja
    if (chunk && n > 1 && !tramo && !alPresente && !ventanaEscena) {
      const primero = chunk.baseFrame?.tick ?? chunk.deltas?.[0]?.tick;
      if (primero !== undefined && primero > target) {
        const exacto = await this.fetchSalto(target, 1, gen, ventanaEscena);
        if (gen !== this.generacion) return false;
        colaVieja = !mismaVentana(exacto.viewport, viewport);
        const entrada = exacto.chunk && exacto.chunk.epoca === chunk.epoca && exacto.chunk.nivel === chunk.nivel
          ? DvrPlayer.ordered(exacto.chunk, Number.NEGATIVE_INFINITY, exacto.viewport)[0] : undefined;
        if (entrada && entrada.tick <= target) { previo = entrada; viewportAterrizaje = exacto.viewport; }
        else respaldoSinCamara = !mismaVentana(viewport, this.pendingViewport ?? this.viewport);
      }
    }
    this.terminarSalto();
    if (!chunk) { this.notify(); return false; }
    // Sin respaldo y con la cámara movida no se emite el fotograma ≥ t del tramo viejo (x anterior): se conserva el
    // cabezal y la cámara vigente (pendiente o ya aplicada) lo repone después con `refresh()`/`prefetch()`.
    if (respaldoSinCamara) { this.frames = []; this.notify(); this.programarRecuperacion(gen); return false; }
    this.applyChunkBounds(chunk); this.error = null;
    const list = DvrPlayer.ordered(chunk, Number.NEGATIVE_INFINITY, viewport);
    if (previo && list.length) list.unshift(previo);
    if (!list.length) { // nada en ese punto (podado o fuera de lo grabado): se queda donde estaba
      if (reason === 'seek' || reason === 'step') this.options.onAviso?.('No hay cinta en ese punto.');
      this.notify(); return false;
    }
    let aterriza = 0;
    if (tramo) {
      aterriza = list.findIndex(entry => entry.tick >= target);
      if (aterriza < 0 || list[aterriza]!.tick > tramo.hasta) {
        this.options.onAviso?.('No hay cinta en ese tramo.'); this.notify(); return false;
      }
    } else if (alPresente) aterriza = list.length - 1;
    else while (aterriza + 1 < list.length && list[aterriza + 1]!.tick <= target) aterriza++;
    let frame: WorldView | null = null;
    try { for (let i = 0; i <= aterriza; i++) frame = this.decode(list[i]!).frame; }
    catch (error) { this.error = describe(error); this.frames = []; this.notify(); return false; }
    if (escena) {
      if (list[aterriza]!.nivel !== 0 || frame?.tick !== escena.tick
        || !frame.tiles.some(tesela => tesela.x === escena.x && tesela.y === escena.y)) return false;
      this.viewport = viewport;
      this.escenaInicial = escena;
    }
    // Con la cámara cambiada la cola no se conserva (tiene la ventana vieja): `prefetch()` la repide con la vigente.
    this.frames = colaVieja ? [] : list.slice(aterriza + 1, aterriza + 1 + DVR_LIMITS.maxFrames);
    this.emit(frame!, reason, 0, 'salto', list[aterriza]!, undefined);
    // Si la cámara pendiente ya es la del aterrizaje, se aplica ya (su fusión de 200 ms se cumplió durante el respaldo):
    // con `pendingViewport` puesto `prefetch()` y `cargarMas()` no piden nada y el primer «siguiente» quedaría en vacío.
    if (!escena && this.pendingViewport && mismaVentana(viewportAterrizaje, this.pendingViewport)) this.aplicarCamaraYa();
    this.msReproduciendo = 0;
    this.prefetch();
    return true;
  }

  /** Paso atrás: el fotograma anterior exacto, sin reconstruir nada hacia atrás. */
  private async retroceder(): Promise<void> {
    if (!this.enabled || !this.started || this.currentTick <= this.minTick) return;
    const gen = this.iniciarSalto();
    const { chunk, viewport } = await this.fetchSalto(this.currentTick - 1, 1, gen);
    if (gen !== this.generacion) return;
    this.terminarSalto();
    const entrada = chunk ? DvrPlayer.ordered(chunk, Number.NEGATIVE_INFINITY, viewport)[0] : undefined;
    if (!entrada || entrada.tick >= this.currentTick) { this.notify(); return; } // no hay nada anterior
    this.applyChunkBounds(chunk!); this.error = null;
    let decoded: { frame: WorldView };
    try { decoded = this.decode(entrada); }
    catch (error) { this.error = describe(error); this.notify(); return; }
    this.emit(decoded.frame, 'step', 0, 'salto', entrada, undefined);
  }

  /**
   * El respaldo n = 1 del salto falló con la cámara ya movida y el cabezal se conservó con la cámara vieja en pantalla: pide
   * UNA vez la cámara vigente en el tick conservado, tras el mismo debounce. Con `error` puesto (`fetchChunk` lo fija al fallar)
   * `refresh()`, `prefetch()` y `cargarMas()` no piden nada más, y `refreshReintentos = 3` impide que `refresh()` se rearme:
   * si el fallo es permanente termina en error sin bucle.
   */
  private programarRecuperacion(gen: number): void {
    clearTimeout(this.recuperaTimer);
    if (!this.enabled || !this.started || this.pendingViewport || this.currentTick < 0) return;
    this.recuperaTimer = setTimeout(() => {
      this.recuperaTimer = undefined;
      if (gen !== this.generacion || !this.enabled || !this.started || this.jumping || this.pendingViewport) return;
      this.refreshPending = !mismaVentana(this.viewport, this.viewportFotograma);
      this.refreshReintentos = 3; // un solo intento
      if (!this.refreshPending) return;
      this.error = null; this.agotado = null;
      void this.refresh();
    }, this.options.viewportCoalesceMs ?? DVR_LIMITS.viewportCoalesceMs);
  }

  /** Adopta ya la cámara pendiente (cancela su fusión): a efectos de pedir trozos es la vigente. */
  private aplicarCamaraYa(): void {
    clearTimeout(this.viewportTimer); this.viewportTimer = undefined;
    this.viewport = this.pendingViewport; this.pendingViewport = null;
  }

  /** Paso adelante: el siguiente fotograma de la cola; con la cola vacía, lo pide. */
  private async adelantar(): Promise<void> {
    const gen = this.generacion;
    // Un «siguiente» explícito no espera los 200 ms de fusión de la cámara: con la cola vacía la adopta y pide ya.
    if (!this.frames.length && !this.jumping && this.pendingViewport) {
      this.aplicarCamaraYa(); this.agotado = null;
      if (this.peticion && !this.peticion.fija && !mismaVentana(this.peticion.viewport, this.viewport)) this.cancelarTrozo();
    }
    if (!this.frames.length && !this.jumping) await this.cargarMas();
    if (gen !== this.generacion) return;
    const next = this.frames.shift();
    if (!next) return;
    const cambio = this.nivel !== null && next.nivel !== this.nivel;
    this.credito = 0; this.creditoTicks = 0;
    if (this.deliver([next], 'step', 0, cambio)) this.prefetch();
  }

  /** Pide el siguiente trozo si quedan pocos fotogramas por delante y la cinta tiene más. */
  private prefetch(): void {
    if (!this.enabled || !this.started || this.peticion || this.jumping || this.error || this.refreshPending || this.pendingViewport) return;
    const count = this.chunkCount();
    if (this.frames.length >= this.prefetchThreshold() || this.frames.length + count > DVR_LIMITS.maxFrames) return;
    void this.cargarMas();
  }

  /** Trae el trozo que sigue a lo cargado y lo añade a la cola. Una sola petición a la vez. */
  private cargarMas(): Promise<void> {
    if (this.cargando) return this.cargando;
    if (!this.enabled || !this.started || this.peticion || this.jumping || this.pendingViewport) return Promise.resolve();
    const cargado = this.maxLoadedTick;
    if (cargado >= this.maxTick) return Promise.resolve();
    if (this.agotado && this.agotado.cargado === cargado && this.agotado.presente === this.maxTick) return Promise.resolve();
    const gen = this.generacion;
    const viewport = this.viewport;
    const run = (async () => {
      const chunk = await this.fetchChunk(this.siguienteT(cargado), this.chunkCount(), gen, { v: viewport });
      if (!chunk || gen !== this.generacion) { this.notify(); return false; }
      this.applyChunkBounds(chunk); this.error = null;
      const fresh = DvrPlayer.ordered(chunk, this.maxLoadedTick, viewport);
      if (!fresh.length) this.agotado = { cargado, presente: this.maxTick };
      this.frames.push(...fresh.slice(0, Math.max(0, DVR_LIMITS.maxFrames - this.frames.length)));
      this.notify();
      if (this.refreshPending) void this.refresh();
      return true;
    })();
    const rastreada = run.then(reponer => {
      if (this.cargando !== rastreada) return;
      this.cargando = null;
      if (reponer) this.prefetch();
    }, error => {
      if (this.cargando !== rastreada) return;
      this.cargando = null; this.error = describe(error); this.notify();
    });
    this.cargando = rastreada;
    return rastreada;
  }
}

function describe(error: unknown): string { return error instanceof Error ? error.message : 'La cinta no respondió.'; }

/* ------------------------------------------------------------------ */
/* Perfil y marcadores                                                 */
/* ------------------------------------------------------------------ */

/** Lo mínimo de `localStorage` que se usa (inyectable: en un navegador privado o bloqueado puede faltar o lanzar). */
export interface AlmacenLocal { getItem(clave: string): string | null; setItem(clave: string, valor: string): void; }

/** Rutas `GET`/`PUT /api/cinta/marcador`. `null`/`false` = la ruta no existe (404): se usa solo el almacén local. */
export interface RedMarcadores {
  leer(perfil: string): Promise<Marcador[] | null>;
  escribir(marcador: Marcador, alSalir: boolean): Promise<boolean>;
}

const CLAVE_PERFIL = 'carta.cinta.perfil';
const CLAVE_MARCADORES = 'carta.cinta.marcadores';
const CLAVE_MODO = 'carta.cinta.modo';
/** Se guardan los 5 últimos por perfil, igual que el servidor (marcadores). */
const MARCADORES_POR_PERFIL = 5;

/** El valor tiene la forma de un marcador de la cinta (perfil, época, tick, nivel 0–4 y velocidad finitos). */
export function esMarcador(valor: unknown): valor is Marcador {
  const m = valor as Partial<Marcador> | null;
  return !!m && typeof m === 'object' && typeof m.perfil === 'string' && [m.epoca, m.t, m.velocidad, m.en].every(n => typeof n === 'number' && Number.isFinite(n))
    && typeof m.nivel === 'number' && m.nivel >= 0 && m.nivel <= 4;
}

function uuidV4(): string {
  const c = (globalThis as { crypto?: Crypto }).crypto;
  if (c?.randomUUID) { try { return c.randomUUID(); } catch { /* contexto no seguro: se genera a mano */ } }
  const hex = (n: number): string => Array.from({ length: n }, () => Math.floor(Math.random() * 16).toString(16)).join('');
  return `${hex(8)}-${hex(4)}-4${hex(3)}-${(8 + Math.floor(Math.random() * 4)).toString(16)}${hex(3)}-${hex(12)}`;
}

function almacenDelNavegador(): AlmacenLocal | null {
  try { return (globalThis as { localStorage?: AlmacenLocal }).localStorage ?? null; } catch { return null; }
}

/**
 * Última cámara del paisaje en modo cinta, por perfil: `{ x, y, zoom }` (centro en teselas, px/tesela) y, si se
 * conoce, la instancia del mundo. Al reanudar un marcador el paisaje arranca ahí en vez de centrarse en la persona `S`
 * del fotograma histórico (que puede estar lejos del foco del presente y costaría una segunda descarga de cámara).
 */
export interface CamaraGuardada { x: number; y: number; zoom: number; instanceId?: string }
const CLAVE_CAMARA = 'carta.cinta.camara';

/** Última cámara guardada de este perfil, o `null` si no hay una válida. */
export function leerCamaraGuardada(perfil: string, almacen: AlmacenLocal | null = almacenDelNavegador()): CamaraGuardada | null {
  try {
    const crudo = almacen?.getItem(`${CLAVE_CAMARA}.${perfil}`);
    const c = crudo ? JSON.parse(crudo) as Partial<CamaraGuardada> | null : null;
    if (!c || typeof c !== 'object' || !Number.isFinite(c.x) || !Number.isFinite(c.y) || !Number.isFinite(c.zoom) || c.zoom! <= 0) return null;
    return { x: c.x!, y: c.y!, zoom: c.zoom!, ...(typeof c.instanceId === 'string' && c.instanceId ? { instanceId: c.instanceId } : {}) };
  } catch { return null; }
}

/** Recuerda el centro y el zoom del paisaje para este perfil. */
export function guardarCamara(perfil: string, camara: CamaraGuardada, almacen: AlmacenLocal | null = almacenDelNavegador()): void {
  if (![camara.x, camara.y, camara.zoom].every(Number.isFinite) || camara.zoom <= 0) return;
  try {
    almacen?.setItem(`${CLAVE_CAMARA}.${perfil}`, JSON.stringify({ x: Math.round(camara.x * 100) / 100, y: Math.round(camara.y * 100) / 100,
      zoom: Math.round(camara.zoom * 100) / 100, ...(camara.instanceId ? { instanceId: camara.instanceId } : {}) }));
  } catch { /* sin almacén o lleno: la cámara no se recuerda */ }
}

/**
 * Perfil de navegador (UUID en `localStorage`) y su marcador: dónde se quedó mirando. El servidor guarda los 5 últimos;
 * el almacén local siempre se escribe y manda si el servidor no responde. Si la ruta no existe (404) no se vuelve a pedir.
 */
export class PerfilCinta {
  private readonly almacen: AlmacenLocal | null;
  private readonly red: RedMarcadores | undefined;
  private readonly uuid: () => string;
  private readonly ahora: () => number;
  private id: string | null = null;
  private servidor = true;
  private nuevo = false;
  /** Marcadores que el servidor ya mandó dentro del HTML: sustituyen a la primera lectura por HTTP. */
  private iniciales: Marcador[] | null = null;

  constructor(opciones: { red?: RedMarcadores; almacen?: AlmacenLocal | null; uuid?: () => string; ahora?: () => number } = {}) {
    this.red = opciones.red;
    this.almacen = opciones.almacen === undefined ? almacenDelNavegador() : opciones.almacen;
    this.uuid = opciones.uuid ?? uuidV4;
    this.ahora = opciones.ahora ?? Date.now;
  }

  /** UUID de este navegador. Si no existía, lo crea y lo deja en el almacén local. */
  get perfil(): string {
    if (this.id) return this.id;
    let id: string | null = null;
    try { id = this.almacen?.getItem(CLAVE_PERFIL) ?? null; } catch { id = null; }
    if (!id) {
      id = this.uuid(); this.nuevo = true;
      try { this.almacen?.setItem(CLAVE_PERFIL, id); } catch { /* sin almacén: el perfil dura lo que la página */ }
    }
    return this.id = id;
  }

  /** `true` si este navegador acaba de estrenar el perfil: el servidor no puede tener nada suyo. */
  get esNuevo(): boolean { void this.perfil; return this.nuevo; }

  /** El servidor ya entregó los marcadores de este perfil (en el HTML): la primera lectura no sale a la red. */
  fijarIniciales(marcadores: Marcador[]): void { this.iniciales = marcadores; }

  private locales(): Marcador[] {
    try {
      const crudo = this.almacen?.getItem(CLAVE_MARCADORES);
      const lista = crudo ? JSON.parse(crudo) as unknown : [];
      return Array.isArray(lista) ? lista.filter(esMarcador).filter(m => m.perfil === this.perfil) : [];
    } catch { return []; }
  }

  /** Modo de reloj de este perfil. `null` si no hay uno guardado: el arranque usa paseo. */
  leerModo(): { modo: ModoReloj; velocidad: Velocidad } | null {
    try {
      const crudo = this.almacen?.getItem(`${CLAVE_MODO}.${this.perfil}`);
      if (!crudo) return null;
      const dato = JSON.parse(crudo) as { modo?: unknown; velocidad?: unknown };
      if (dato.modo !== 'tiempo-real' && dato.modo !== 'paseo' && dato.modo !== 'borde-vivo' && dato.modo !== 'ritmo') return null;
      const velocidad = VELOCIDADES.includes(dato.velocidad as Velocidad) ? dato.velocidad as Velocidad : 1;
      return { modo: dato.modo, velocidad };
    } catch { return null; }
  }

  /** El modo se guarda solo en local: el servidor rechaza una velocidad que no esté en `CINTA.velocidades`. */
  guardarModo(modo: { modo: ModoReloj; velocidad: Velocidad }): void {
    try { this.almacen?.setItem(`${CLAVE_MODO}.${this.perfil}`, JSON.stringify(modo)); } catch { /* almacén lleno o bloqueado */ }
  }

  /** El marcador más reciente entre el servidor y el almacén local, o `null` si no hay ninguno. */
  async ultimo(): Promise<Marcador | null> {
    const todos = this.locales();
    const iniciales = this.iniciales; this.iniciales = null;
    if (iniciales) todos.push(...iniciales.filter(esMarcador).filter(m => m.perfil === this.perfil));
    else if (this.red && this.servidor) {
      try {
        const remotos = await this.red.leer(this.perfil);
        if (remotos === null) this.servidor = false;
        else todos.push(...remotos.filter(esMarcador).filter(m => m.perfil === this.perfil));
      } catch { /* sin respuesta: manda lo local */ }
    }
    return todos.reduce<Marcador | null>((mejor, m) => !mejor || m.en > mejor.en ? m : mejor, null);
  }

  /** Guarda dónde se quedó el perfil: siempre en local y, si la ruta existe, en el servidor. */
  async guardar(datos: Omit<Marcador, 'perfil' | 'en'>, alSalir = false): Promise<void> {
    const marcador: Marcador = { perfil: this.perfil, epoca: Math.floor(datos.epoca), t: Math.floor(datos.t), nivel: datos.nivel, velocidad: datos.velocidad, en: Math.floor(this.ahora()) };
    try {
      const lista = [marcador, ...this.locales().filter(m => m.en !== marcador.en)].slice(0, MARCADORES_POR_PERFIL);
      this.almacen?.setItem(CLAVE_MARCADORES, JSON.stringify(lista));
    } catch { /* almacén lleno o bloqueado */ }
    if (this.red && this.servidor) {
      if (!await this.red.escribir(marcador, alSalir)) this.servidor = false;
    }
  }
}

/* ------------------------------------------------------------------ */
/* Red: /api/cinta/*                                                   */
/* ------------------------------------------------------------------ */

/** `fetch` de la página, aviso de sesión caducada y tope de espera de las rutas de la cinta. */
export interface OpcionesRedCinta {
  fetch?: typeof fetch;
  /** 401/403: la sesión terminó (el cliente muestra el acceso). */
  alSesionTerminada?: () => void;
  timeoutMs?: number;
}

/** Meta, trozos y marcadores: lo que `DvrPlayer` y `PerfilCinta` piden a `/api/cinta/*`. */
export interface RedCinta {
  fetchMeta: DvrPlayerOptions['fetchMeta'];
  fetchChunk: DvrPlayerOptions['fetchChunk'];
  marcadores: RedMarcadores;
}

/** Consulta de `GET /api/cinta/chunk` con los campos de `ChunkReq` que vengan definidos. */
export function consultaChunk(req: ChunkReq): string {
  const q = new URLSearchParams({ t: String(Math.floor(req.t)), n: String(Math.floor(req.n)), nivel: String(req.nivel ?? 'auto') });
  if (req.epoca !== undefined) q.set('epoca', String(req.epoca));
  for (const clave of ['x', 'y', 'w', 'h'] as const) { const v = req[clave]; if (v !== undefined) q.set(clave, String(v)); }
  // Solo `col` viaja: sin `formato` (o con `json`) la consulta es la de siempre.
  if (req.formato === 'col') q.set('fmt', 'col');
  return q.toString();
}

/** Las cuatro rutas de `RutasCinta` sobre `fetch` con la sesión de la página. */
export function crearRedCinta(opciones: OpcionesRedCinta = {}): RedCinta {
  const llamar = opciones.fetch ?? ((...args: Parameters<typeof fetch>) => fetch(...args));
  const timeout = opciones.timeoutMs ?? 10_000;
  const pedir = async (url: string, init: RequestInit): Promise<Response> => {
    const respuesta = await llamar(url, { credentials: 'same-origin', cache: 'no-store', ...init });
    if (respuesta.status === 401 || respuesta.status === 403) { opciones.alSesionTerminada?.(); throw new Error('Sesión terminada.'); }
    return respuesta;
  };
  const cinta = async <T>(url: string, signal?: AbortSignal): Promise<T> => {
    const limite = AbortSignal.timeout(timeout);
    const respuesta = await pedir(url, { signal: signal ? AbortSignal.any([signal, limite]) : limite });
    if (!respuesta.ok) throw new Error('La cinta del mundo no está disponible todavía.');
    return await respuesta.json() as T;
  };
  return {
    fetchMeta: signal => cinta<CintaMeta>('/api/cinta/meta', signal),
    fetchChunk: ({ signal, ...req }) => cinta<ChunkResp>(`/api/cinta/chunk?${consultaChunk(req)}`, signal),
    marcadores: {
      async leer(perfil) {
        const respuesta = await pedir(`/api/cinta/marcador?perfil=${encodeURIComponent(perfil)}`, { signal: AbortSignal.timeout(timeout) });
        if (respuesta.status === 404) return null;
        if (!respuesta.ok) throw new Error('Los marcadores no respondieron.');
        const lista = await respuesta.json() as unknown;
        return Array.isArray(lista) ? lista.filter(esMarcador) : [];
      },
      async escribir(marcador, alSalir) {
        // `sendBeacon` solo hace POST: al salir de la página se usa `keepalive`, que sobrevive igual al cierre.
        const respuesta = await pedir('/api/cinta/marcador', {
          method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify(marcador),
          ...(alSalir ? { keepalive: true } : { signal: AbortSignal.timeout(timeout) }),
        });
        if (respuesta.status === 404) return false;
        if (!respuesta.ok) throw new Error('El marcador no se guardó.');
        await respuesta.arrayBuffer().catch(() => undefined);
        return true;
      },
    },
  };
}
