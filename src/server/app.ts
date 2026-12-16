/**
 * Servidor HTTP y WebSocket del mundo: sesión, pasos, guardado durable y cinta.
 * `createApp` simula en este proceso; `createReadOnlyApp` solo reenvía a una pasarela.
 */
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { createHash, randomBytes } from 'node:crypto';
import { readFileSync, statSync } from 'node:fs';
import { dirname, join, resolve, extname, sep } from 'node:path';
import { anotarFalloGuardado } from './fallo-guardado.js';
import { isIP, type Socket } from 'node:net';
import type { Duplex } from 'node:stream';
import { gunzipSync, gzip, gzipSync } from 'node:zlib';
import { promisify } from 'node:util';
import { WebSocketServer, WebSocket, type RawData } from 'ws';
import { TICKS_PER_DAY, createWorld, stepWorld, submitWhisper, validateWhisper, projectWorld, normalizeViewport, cloneWorld, puntoDeRestauracion, fraccionSerial, bindWorldContext, worldContext, closePolicyGpuBatchers, type PuntoDeRestauracion, type World, type Person, type FaseMedicion } from '../world/index.js';
import { closeEcosystemWorkers } from '../world/ecosystem.js';
// Registra los percibidores del proceso: con motor.hilos > 1 o motor.gpu, F2 se reparte por la piscina y las tarjetas.
import { cerrarPercibidores } from '../world/decision/despacho.js';
import { ResidentTopologyOwner } from '../world/soa/topologia.js';
import { dispositivosGpuApagados } from '../world/ecosystem-kernel.js';
import { gpuNvrtcAvailable } from '../world/gpu/puente.js';
import { calcularFraccionSerialReal } from '../world/paralelo/piscina.js';
export { aceleracionAmdahlTeorica } from '../world/paralelo/piscina.js';
import { ley, paramsOf, setParams, type WorldParams } from '../world/params.js';
import { crearMotor } from '../world/motor/coordinador.js';
import { ctxSi } from '../world/motor/acceso.js';
import type { Instantanea, Motor, TelemetriaMotor } from '../world/motor/contratos.js';
import { motorConfig } from './hardware-limits.js';
import { deploymentParams } from './deployment-params.js';
import { technologyRecipeDetail } from '../world/technology.js';
import { technologyCatalogueNearCapacity } from '../world/technology-catalogue.js';
import { technologyJournalNearCapacity } from '../world/technology-journal.js';
import { chronicleJournalNearCapacity } from '../world/chronicle-journal.js';
import type { ChronicleEvent, ClientMessage, Gesture, GestureResult, PersonDetail, ServerMessage, Tile, Viewport, WorldView, RuntimeStats, FaseNombre, SaludServidor } from '../shared/types.js';
import type { DiagnosticoSalud, OperacionSalud, Salud } from '../shared/salud.js';
import { computeStateDelta } from '../shared/deltas.js';
import { Store, fingerprint, GestureConflict, SessionRevoked, type LoadedSnapshot } from './store.js';
import {
  PersistidorGuardado, RechazoBasePesosGuardadoError,
  type GuardadoConfirmado, type ResultadoAutorizacionTicket,
} from './guardado-worker.js';
import type { CapturaCorteTransferido } from '../world/motor/corte-transferido.js';
import { inspeccionarReferenciasCorte } from '../world/motor/mensajes-corte.js';
import { Muestreador } from './diagnostico.js';
import { cookie, hashToken, makeToken, passwordVerifier, sessionHash } from './auth.js';
import { readWorldInstance } from './world-instance.js';
import { enriquecerPersona } from './persona-extra.js';
import { CADA_PASOS, resumenVivo } from './resumen-vivo.js';
import { clavesVivasEn } from './regiones-vivas.js';

import { cintaDeMundo, perfilEscritorHilo } from './cinta/escritor.js';
import { LectoresCinta, type PeticionCinta, type RespuestaCinta } from './cinta/lector-worker.js';
import { ColaMarcadores, leerMarcador } from './cinta/marcadores.js';
import { CAMARA_CINTA_MAX, CINTA, type ChunkReq, type CintaMeta, type Corte, type Hito, type Nivel } from '../shared/cinta.js';
import { chronicleSerial } from '../world/chronicle-journal.js';
import { fuenteFotograma, serieDeCinta } from './cinta/fuente.js';
import { captureReplayChange, type SnapshotReplayChange } from './snapshot.js';
import type { Chunk } from '../world/terrain.js';
import { GrabadorCinta, createTileObserver, demografiaDeCinta, fijarBaseDemograficaCinta,
  projectMirrorWorld, projectTapeFrame, teselasParaEmision, TURBO_MIRROR_MS, vistaParaEmision } from './sim-worker.js';
import { parseWhisperRequest, whisperView } from '../world/whispers.js';
import { buildWorldDirectory, encodeChunkMinimapCells, WorldMapCache } from './worldmap-service.js';
import { MedidorRitmo } from './ritmo.js';
import type { DivineWhisper, DivineWhisperRequest, WorldDirectoryResponse, WorldMapChunkSummary, WorldMapResponse } from '../shared/worldmap.js';
/** Error HTTP: el código y el mensaje salen tal cual al cliente. */
export class HttpError extends Error { constructor(readonly status: number, message: string) { super(message); } }
/** La consulta puede quedar esperando un dueño pausado; libera siempre el temporizador y el cliente. */
export async function conPlazoDetalle<T>(consulta: Promise<T>, timeoutMs = 5000): Promise<T> {
  let temporizador: NodeJS.Timeout | undefined;
  try {
    return await Promise.race([consulta, new Promise<never>((_resolve, reject) => {
      temporizador = setTimeout(() => reject(new HttpError(503, 'El detalle de la persona no respondió a tiempo.')), timeoutMs);
    })]);
  } finally { clearTimeout(temporizador); }
}
/** Un dueño parado conserva como máximo 32 solicitudes; los reintentos comparten también el timeout. */
export class ConsultasDetalle<T> {
  private epoca = -1;
  private readonly pendientes = new Map<number, Promise<T>>();
  constructor(private readonly timeoutMs = 5000, private readonly limite = 32) {}
  pedir(uid: number, epoca: number, consultar: () => Promise<T>): Promise<T> {
    if (epoca !== this.epoca) { this.pendientes.clear(); this.epoca = epoca; }
    const anterior = this.pendientes.get(uid);
    if (anterior) return anterior;
    if (this.pendientes.size >= this.limite) return Promise.reject(new HttpError(503, 'Hay demasiados detalles pendientes.'));
    const consulta = consultar(), resultado = conPlazoDetalle(consulta, this.timeoutMs);
    this.pendientes.set(uid, resultado);
    const liberar = () => { if (this.pendientes.get(uid) === resultado) this.pendientes.delete(uid); };
    // Un timeout no añade otro resolver al motor ni otro listener a su promesa pendiente.
    void consulta.then(liberar, liberar);
    return resultado;
  }
}
export interface AppOptions {
  store: Store; password?: string; credentialPath?: string; origin: string;
  commit?: string;
  /** Orígenes HTTPS adicionales permitidos explícitamente por el operador (p. ej. acceso LAN/VPN).
   * Nunca relajan la validación: cada solicitud debe emparejar exactamente Host ↔ Origin. */
  extraOrigins?: readonly string[];
  secure?: boolean; staticDir?: string; tickMs?: number; seed?: number; manual?: boolean;
  /** Params con los que se GENERA un mundo nuevo (R6: antes llegaban después de que
   * `createApp` ya hubiera generado el terreno). Un mundo cargado conserva los suyos,
   * los de su instantánea; quien quiera imponerlos llama `setParams` después.
   * Una función se evalúa SOLO si no hay mundo que cargar: así el
   * resolver de límites del host no se consulta en `load`, `previous` ni migración. */
  params?: WorldParams | (() => WorldParams);
  deployment?: boolean;
  /** Instance-local monotonic clock; tests can measure work without patching global timers. */
  monotonicNow?: () => number;
  /** Alterna la compresión del `WebSocketServer`. `true` comprime todo mensaje a todo
   * cliente; `false` no la negocia. Sin valor (producción): se negocia y solo se comprimen
   * los `state` hacia clientes con acuse (`/ws?ack=1`) cuyo enlace no es de LAN. */
  perMessageDeflate?: boolean;
  /** Worker lifecycle hooks; never change simulation inputs or arithmetic. `afterStep` receives the
   * live simulation rate (EMA of steps per wall-clock second). Returning false from beforeStep
   * yields one scheduling turn for bounded recorder backpressure without dropping a tick. */
  beforeStep?: () => void | boolean;
  afterStep?: (simHz: number) => void;
  onOperacion?: (tipo: 'guardando' | 'recargando' | null) => void;
  /** Salida del proceso cuando el paso ya no puede atravesar el tick guardado (código 75:
   * systemd reinicia sobre ese mismo guardado). Por defecto `process.exit`; las pruebas la
   * sustituyen para observar la salida sin morirse. */
  onFatalExit?: (code: number) => void;
  /** V21: uncapped loop. `tickMs = 0` (also implied by `tickMs: 0`): one step per `setImmediate`,
   * never an idle sleep, so I/O still interleaves between steps. Steps never clone the world. */
  turbo?: boolean;
  /** Minimum wall-clock spacing of routine turbo saves; gestures and close always persist. */
  turboSaveIntervalMs?: number;
  /** Graba la cinta en el hilo `carta-tape` y sirve `/api/cinta/*` y su alias `/api/tape/*` (por defecto, con `turbo`). */
  tape?: boolean;
  /** V33: cada cuánto se comprueba si la cabeza de la cinta avanzó para avisar por WebSocket (`cintaCabeza`). Por defecto 2000 ms. */
  tapeHeadMs?: number;
  /** Directorio absoluto y exclusivo de este mundo. Por defecto, cinta/ junto a world.sqlite. */
  tapeDirectory?: string;
  /** Bytes que puede ocupar la cinta (por defecto `CINTA.topeBytes`). */
  tapeTopeBytes?: number;
  tapeSinCreditoMs?: number;
  onEstadoCinta?: (error: string | null) => void;
  /** V21: observer-only mode. Inhabitants act autonomously: direct NPC orders are rejected (410). */
  observerOnly?: boolean;
  /** V26 Q6B: authenticated agency. With a valid session, direct orders are allowed even in observer-only worlds. */
  agencyEnabled?: boolean;
  /** Laboratorio: confirma guardados rutinarios en los dueños vivos cuando la época no cambia (apagada por defecto). */
  confirmarGuardadoVivo?: boolean;
  /** Laboratorio: reconstruye y escribe el corte rutinario en un hilo de persistencia. */
  guardadoEnHilo?: Omit<ConstructorParameters<typeof PersistidorGuardado>[0], 'path' | 'probarCabeza'> & {
    maxTicksSolapados?: number; reusarCabezaInicial?: boolean;
  };
}
/** Segundos sin completar un paso tras los cuales el mundo se declara `parado`. */
export const PASO_PARADO_S = 60;
/** Diagnóstico de `/health` cuando no hay bitácora que resumir. */
export const DIAGNOSTICO_VACIO: DiagnosticoSalud = {
  duras24h: 0, blandas24h: 0, ultimaViolacion: null, errorBitacora: null, registrosSinBitacora: 0,
};
/** `/health` no exige sesión: del fallo de la bitácora solo sale el código del sistema, nunca rutas ni texto del error. */
function errorPublico(error: string | undefined): string | null {
  return error === undefined ? null : /\bE[A-Z0-9]{2,}\b/.exec(error)?.[0] ?? 'ERROR';
}
/** `cpu`: la tarjeta cayó en este proceso y su trabajo va por CPU. `sin`: pedida pero no utilizable. */
function estadoGpu(dispositivos: readonly number[]): Salud['gpu'] {
  const hayNvrtc = gpuNvrtcAvailable();
  return dispositivos.map(dispositivo => ({ dispositivo,
    estado: dispositivosGpuApagados.has(dispositivo) ? 'cpu' : hayNvrtc ? 'ok' : 'sin' }));
}
/** Shared HTTP/WS security and transport, without a World or a SQLite writer. */
export interface ReadOnlyBackend {
  sessions: Pick<Store, 'sessionValid' | 'addSession' | 'revoke'>;
  view(viewport?: Viewport): WorldView;
  gesture(gesture: Gesture, hash: string): Promise<GestureResult>;
  person(id: string): Promise<Extract<ServerMessage, { type: 'persona' }>['persona']>;
  recipe(id: string): Promise<Extract<ServerMessage, { type: 'recipe' }>['recipe']>;
  regions(): unknown;
  salud(): SaludServidor;
  motor?(): TelemetriaMotor | undefined;
  readonly ready: boolean;
  readonly runtime: RuntimeStats;
  readonly deltas: boolean;
  readonly failed: boolean;
  readonly turbo?: boolean;
  readonly respaldo: unknown;
  /** Lectura de la cinta en sus hilos (nunca una RPC a la simulación). Ausente si la cinta está apagada. */
  cinta?: ServicioCinta;
  /** V24: discovered-terrain minimap, global directory and Mensajes Divinos. Each read returns the SAME
   * object while nothing changed, so the HTTP layer reuses its encoded (and gzipped) body. */
  worldmap?(): WorldMapResponse;
  directory?(): WorldDirectoryResponse;
  whispers?(): WhispersResponse;
  whisper?(request: DivineWhisperRequest, hash: string): Promise<DivineWhisper>;
  /** Los sockets del visor pueden anunciar la cinta antes de sumar demanda de espejo. */
  readonly espejoEspaciado?: boolean;
  /** En observación, `sinDemanda` cuenta sockets esperando un aviso o reproduciendo la cinta. */
  onClientesWs?(total: number, sinDemanda: number): void;
  /** Pide actualizar el espejo compartido tras una consulta explícita que usa su copia en caché. */
  solicitarEspejo?(): void;
}
export type { SaludServidor } from '../shared/types.js';

type Recibos = NonNullable<Parameters<Store['save']>[1]>;

/** Lee el guardado completo o, si no hay, el eslabón clásico. Rechaza cambiar `v23.guardadoCompleto`. */
function cargarGuardado(store: Store, deployment: boolean | undefined): (LoadedSnapshot & Omit<Instantanea, 'world'> & { epoca: number | null }) | null {
  const carga = store.cargarGuardadoCompleto();
  const base = carga ? { ...carga.metadatos, world: carga.instantanea.world } : store.load();
  if (!base) return null;
  const params = paramsOf(base.world);
  if (params.v23.guardadoCompleto !== paramsDelArranque(params, deployment).v23.guardadoCompleto) {
    throw new Error('Cambiar v23.guardadoCompleto requiere un mundo nuevo.');
  }
  return { ...base, materia: carga?.instantanea.materia ?? null, epoca: carga?.epoca ?? null };
}

/** En despliegue aplica `deploymentParams`; si no, deja los params del mundo cargado. */
function paramsDelArranque(params: WorldParams, deployment: boolean | undefined): WorldParams {
  return deployment ? deploymentParams(params) : params;
}

/** Guardar ya, sin esperar la cadencia: un diario (crónica, recibos técnicos o catálogo) llegó a su umbral. Con dueños,
 * los diarios técnicos viven repartidos y `draft` es solo el mundo del coordinador: `motor.presionDiarios` suma los
 * pendientes de todos los dueños, como los llevará el corte reunido. */
export function diariosPidenGuardar(draft: World, motor?: Pick<Motor, 'presionDiarios'>): boolean {
  return technologyJournalNearCapacity(draft.technology) || chronicleJournalNearCapacity(draft)
    || technologyCatalogueNearCapacity(draft.technology) || motor?.presionDiarios?.() === true;
}

/** Copia la telemetría con `ocupacion` como array, para poder serializarla a JSON. */
export function telemetriaEnJson(telemetria: TelemetriaMotor): Omit<TelemetriaMotor, 'ocupacion'> & { ocupacion: number[] } {
  return { ...telemetria, ocupacion: Array.from(telemetria.ocupacion) };
}
/** Mensajes Divinos visibles en un tick. */
export interface WhispersResponse { tick: number; whispers: DivineWhisper[] }
/** La respuesta ya serializada (y comprimida si se pide) en un hilo lector: el HTTP solo la escribe. */
export interface ServicioCinta {
  directorio?: string;
  estado?(): CintaMeta['estado'];
  leer(peticion: PeticionCinta, gzip: boolean, senal?: AbortSignal): Promise<RespuestaCinta>;
}

/**
 * V24 — Last known 4×4 palette summary of every chunk this process has seen: resident chunks refresh
 * as they change; a chunk that leaves the resident set keeps its last summary (it is still discovered
 * terrain), and pending retired chunks are encoded once. `version` moves on any change, so a caller can
 * cache the response built from `chunks()`.
 */
export class MinimapAtlas {
  private readonly summaries = new Map<string, WorldMapChunkSummary>();
  private readonly activeKeys = new Set<string>();
  version = 0;
  setActive(key: string, cells: string): void {
    const previous = this.summaries.get(key);
    this.activeKeys.add(key);
    if (previous?.cells === cells && previous.active) return;
    const [cx, cy] = key.split(',').map(Number) as [number, number];
    this.summaries.set(key, { cx, cy, cells, active: true });
    this.version++;
  }
  /** Chunks outside `active` keep their last summary, marked as not simulated. */
  retainActive(active: Iterable<string>): void {
    const next = new Set(active);
    for (const key of this.activeKeys) {
      if (next.has(key)) continue;
      this.activeKeys.delete(key);
      const summary = this.summaries.get(key);
      if (summary) { this.summaries.set(key, { cx: summary.cx, cy: summary.cy, cells: summary.cells }); this.version++; }
    }
  }
  /** A retired chunk (pending archive) whose terrain this atlas never summarized. */
  addKnown(chunk: Pick<Chunk, 'key' | 'cx' | 'cy' | 'tiles'>): void {
    if (this.summaries.has(chunk.key)) return;
    this.summaries.set(chunk.key, { cx: chunk.cx, cy: chunk.cy, cells: encodeChunkMinimapCells(chunk.tiles, chunk.cx, chunk.cy) });
    this.version++;
  }
  has(key: string): boolean { return this.summaries.has(key); }
  get activeCount(): number { return this.activeKeys.size; }
  chunks(): WorldMapChunkSummary[] { return [...this.summaries.values()]; }
  private archiveQueue: string[] | undefined;
  private archiveScheduled = false;
  /** True once every chunk archived in `store` has a summary. */
  get archiveFilled(): boolean { return !!this.archiveQueue && this.archiveQueue.length === 0; }
  /**
   * Chunks the world retired to its archive (before this process started, too) are discovered terrain.
   * The archive is read once, in bounded turns (`budgetMs` each) that continue on the event loop, so
   * neither the first request nor a large world stalls HTTP.
   */
  fillFromArchive(store: Pick<Store, 'db' | 'loadChunk'>, tick: number, budgetMs = 8): void {
    if (this.archiveFilled || this.archiveScheduled) return;
    try {
      if (!this.archiveQueue) {
        let keys: { key: string }[] = [];
        try { keys = store.db.prepare('SELECT key FROM chunks GROUP BY key ORDER BY key').all() as { key: string }[]; }
        catch { /* A V1 database has no chunk archive. */ }
        this.archiveQueue = keys.map(row => row.key).reverse();
      }
      // At least one chunk per turn, then as many as fit in the budget.
      const started = performance.now();
      do {
        const key = this.archiveQueue.pop();
        if (key === undefined || this.summaries.has(key)) continue;
        const chunk = store.loadChunk(key, tick);
        if (chunk) this.addKnown(chunk);
      } while (this.archiveQueue.length && performance.now() - started < budgetMs);
    } catch { this.archiveQueue = []; return; }
    if (this.archiveQueue.length) {
      this.archiveScheduled = true;
      setImmediate(() => { this.archiveScheduled = false; this.fillFromArchive(store, tick, budgetMs); });
    }
  }
}
/** Encoded JSON bodies, keyed by the response object: unchanged reads cost neither stringify nor gzip. */
const cuerposJson = new WeakMap<object, { raw: Buffer; gzip?: Promise<Buffer> }>();
/** Escribe `data` en JSON y reutiliza el cuerpo (y el gzip) mientras el objeto no cambie. */
async function jsonCacheable(req: IncomingMessage, res: ServerResponse, status: number, data: object) {
  let cuerpo = cuerposJson.get(data);
  if (!cuerpo) { cuerpo = { raw: Buffer.from(JSON.stringify(data)) }; cuerposJson.set(data, cuerpo); }
  if (!aceptaGzip(req)) {
    res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', Vary: 'Accept-Encoding' });
    return res.end(cuerpo.raw);
  }
  cuerpo.gzip ??= gzipAsync(cuerpo.raw, { level: 3 });
  const comprimido = await cuerpo.gzip;
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Content-Encoding': 'gzip', Vary: 'Accept-Encoding' });
  return res.end(comprimido);
}
/** Opciones de la pasarela: las de `AppOptions` menos el almacén y los ganchos del paso. */
export type GatewayAppOptions = Omit<AppOptions, 'store' | 'params' | 'beforeStep' | 'afterStep'>;
/** HTTP de solo lectura sobre `gateway`: no abre mundo ni escritor SQLite. */
export function createReadOnlyApp(options: GatewayAppOptions, gateway: ReadOnlyBackend) {
  return createServerApp({ ...options, manual: true, gateway });
}
type Compresion = 'nunca' | 'flujo' | 'siempre';
/** Contrapresión de `state` por cliente con acuse: como máximo uno en vuelo. */
interface Flujo {
  /** El `state` enviado y aún sin acuse. Nunca hay más de uno. */
  enVuelo: { sequence: number; sentAt: number; bytes: number } | null;
  /** Hubo una difusión o un cambio de cámara mientras había un `state` en vuelo: al llegar el
   * acuse se proyecta y se manda el mundo de ESE momento, no los intermedios. */
  pendiente: boolean;
  enviados: number; aplazados: number; acuses: number;
  /** Del último acuse: cuánto tardó el `state` en salir, cruzar el enlace y volver confirmado. */
  ultimoAcuseMs: number | null;
  /** Lo mismo sin el tiempo en que el hilo principal estuvo ocupado en pasos o proyecciones
   * (ahí esperan el envío de trozos y la lectura del acuse): lo que tarda el ENLACE. */
  ultimoEnlaceMs: number | null;
  /** Compresión adaptativa: empieza comprimiendo (lo seguro para un enlace lento) y pasa a texto
   * plano cuando el enlace demuestra ser de LAN; vuelve a comprimir si deja de serlo. */
  comprimir: boolean; rapidos: number; lentos: number;
}
/** Enlace de LAN: un `state` grande comprimido va y vuelve en menos de esto (sin el tiempo del hilo
 * ocupado) tres veces seguidas. Por el dominio el RTT torre↔VPS ya es de 88 ms: nunca pasa. */
export const ENLACE_RAPIDO_MS = 60;
/** En texto plano, dos idas y vueltas por encima de esto (un `state` de escritorio a < ~25 Mbit/s)
 * vuelven a comprimir. */
export const ENLACE_LENTO_MS = 250;
type ClienteWs = {
  hash: string; alive: boolean; messages: number; window: number; viewport?: Viewport; lastView?: WorldView;
  subscribeMs: number; lastBroadcastAt: number;
  /** Última cabeza de cinta anunciada a este socket (`epoca:t1:estado`). */
  cabeza?: string;
  esperaSuscripcion?: ReturnType<typeof setTimeout>;
  /** Último envío de cualquier mensaje: decide cuándo toca un latido de aplicación. */
  lastSentAt: number;
  /** `null` = cliente sin acuse (pestaña con el cliente anterior): conserva el camino de siempre. */
  flujo: Flujo | null;
  /** Estado de deltas por socket; `null` hasta que `red.deltas` lo activa para este socket. */
  delta: { prev: WorldView | null; buffer: WorldView[]; ackedSequence: number; needFull: boolean; viewportKey: string } | null;
};
/** Estadística de un socket vivo, para bancos y pruebas; no expone sesión ni contenido. */
export interface FlujoCliente { remotePort: number | null; acuse: boolean; subscribeMs: number; enVuelo: boolean; enviados: number; aplazados: number; acuses: number; ultimoAcuseMs: number | null; ultimoEnlaceMs: number | null; comprime: boolean; bufferedAmount: number }
/** Un `state` más largo que esto (unidades UTF-16 del JSON) viaja en trozos hacia `/ws?ack=1`. */
export const TROZO_WS = 64 * 1024;
/** Trozo cuando se comprime: cada mensaje comprimido cuesta al menos dos idas y vueltas por el hilo
 * principal (escribir y vaciar el deflate del threadpool), y con el hilo ocupado por pasos seguidos
 * cada una espera un paso entero. Menos trozos y más grandes: 256 Ki unidades comprimen a ~35 KiB,
 * que a 0,1 Mbit/s siguen llegando en ~3 s, lejos de los 8 s de silencio del cliente. */
export const TROZO_WS_COMPRIMIDO = 256 * 1024;
/** Un delta de menos unidades que esto viaja en claro aunque el enlace sea lento: deflate no compensa. */
const DELTA_MIN_COMPRIMIDO = 2048;
/** Sin nada que mandar durante este tiempo (y sin `state` en vuelo), el servidor manda un latido.
 * Holgado frente a los 8 s de silencio que tolera `src/client/connection.ts`. */
export const LATIDO_WS_MS = 3000;
/** Cadencia que ya anuncia el reproductor DVR al abrir su socket de control. */
const INTERVALO_WS_CINTA_MS = 3_600_000;
/** Deja llegar el aviso que el reproductor envía en `onopen`, también en una reconexión. */
const ESPERA_SUSCRIPCION_WS_MS = 1_200;
/** Edad máxima, en pasos, de la vista de reserva cuando nadie mira (ver `renovarReserva` en `createApp`):
 * 10 s a ritmo nominal, por una proyección con la cámara por defecto cada tantos pasos. */
export const VISTA_RESERVA_PASOS = 100;
/** Con clientes WS, citas de 1 ms que el planificador cede siempre tras un paso que se pasó del intervalo, haya
 * o no E/S a la vista (ver `tic`). Lo que manda el navegador llega comprimido y `ws` solo lo entrega tras
 * inflarlo en el threadpool, en idas y vueltas que nada público deja ver. La segunda cita deja al menos 1 ms
 * de bucle libre para que esas vueltas regresen. */
export const VUELTAS_CON_CLIENTES_WS = 2;
/** Parte `text` en trozos de a lo sumo `size` unidades sin separar nunca un par sustituto
 * (un trozo con medio carácter no sería UTF-8 válido y el navegador cerraría la conexión). */
export function trocear(text: string, size = TROZO_WS): string[] {
  const partes: string[] = [];
  for (let i = 0; i < text.length;) {
    let fin = Math.min(text.length, i + size);
    if (fin < text.length) { const c = text.charCodeAt(fin - 1); if (c >= 0xd800 && c <= 0xdbff) fin--; }
    partes.push(text.slice(i, fin)); i = fin;
  }
  return partes;
}
const CAMARA_WS = ['x', 'y', 'width', 'height'] as const;
/** `/ws` (cliente anterior, sin acuse) o `/ws?ack=1[&x=&y=&width=&height=]` (cliente con acuse; la
 * cámara en la URL evita mandar primero la vista por defecto). Cualquier otra cosa se rechaza. */
export function solicitudWs(url: string | undefined): { acuse: boolean; viewport?: Viewport } {
  const raw = url ?? '', q = raw.indexOf('?');
  if ((q < 0 ? raw : raw.slice(0, q)) !== '/ws') throw new HttpError(403, 'Ruta no autorizada.');
  if (q < 0) return { acuse: false };
  const params = new URLSearchParams(raw.slice(q + 1));
  const keys = [...params.keys()];
  if (new Set(keys).size !== keys.length || keys.some(k => k !== 'ack' && !(CAMARA_WS as readonly string[]).includes(k)) || params.get('ack') !== '1') throw new HttpError(403, 'Ruta no autorizada.');
  const camara = CAMARA_WS.filter(k => params.has(k));
  if (!camara.length) return { acuse: true };
  if (camara.length !== CAMARA_WS.length || CAMARA_WS.some(k => !/^-?\d{1,8}$/.test(params.get(k)!))) throw new HttpError(400, 'Ventana de cámara no válida.');
  try { return { acuse: true, viewport: normalizeViewport({ x: Number(params.get('x')), y: Number(params.get('y')), width: Number(params.get('width')), height: Number(params.get('height')) }) }; }
  catch { throw new HttpError(400, 'Ventana de cámara no válida.'); }
}
/** El acuse que libera el `state` en vuelo: exactamente `{type:'ack', sequence}` con SU secuencia. */
function esAcuse(data: RawData, sequence: number): boolean {
  let parsed: unknown;
  try { parsed = JSON.parse(data.toString()); } catch { return false; }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return false;
  const m = parsed as Record<string, unknown>;
  return m.type === 'ack' && m.sequence === sequence && Object.keys(m).length === 2;
}
/** Si este socket negoció permessage-deflate (lo ofrece todo navegador; decide el servidor). */
function deflateNegociado(socket: WebSocket): boolean { return socket.extensions.includes('permessage-deflate'); }
const gzipAsync = promisify(gzip);
/** Reloj real de la contrapresión y de los tramos ocupados, fijado al cargar el módulo. La medición de
 * fases del paso llama a `performance.now()` y las pruebas de restauración lo sustituyen para contar en
 * qué fase va el paso: una llamada más desde `stepOnce` correría esa cuenta y el fallo inyectado caería
 * fuera de la fase que se quería probar. */
const relojReal = performance.now.bind(performance);
function aceptaGzip(req: IncomingMessage): boolean {
  const header = req.headers['accept-encoding'];
  if (typeof header !== 'string') return false;
  return header.split(',').some(part => { const [token, ...rest] = part.trim().split(';'); return token!.trim().toLowerCase() === 'gzip' && !rest.some(p => /^\s*q\s*=\s*0(\.0*)?\s*$/.test(p)); });
}
/** V33: activos de Vite con hash en el nombre (`/assets/index-Bx3_a9Zk.js`): el contenido nunca cambia bajo el mismo nombre.
 * El hash de Vite son exactamente 8 caracteres `[A-Za-z0-9_]` tras el último guion, con alguna mayúscula, dígito o `_`: un nombre
 * descriptivo (`manual-larguisimo.js`, `mi-foto-grande.png`) no lo cumple y no se marca como inmutable. */
export const ASSET_CON_HASH = /^\/assets\/[^/]+-(?=[A-Za-z0-9_]*[A-Z0-9_])[A-Za-z0-9_]{8}\.[a-z0-9]+$/;
/** Rutas `/assets/...` que cita el `index.html` compilado (por si Vite emitiera un hash de 8 caracteres en minúsculas o con `-`). */
const referenciasDeIndice = new WeakMap<Estatico, Set<string>>();
function citadoEnIndice(indice: Estatico | undefined, ruta: string): boolean {
  if (!indice) return false;
  let refs = referenciasDeIndice.get(indice);
  if (!refs) { refs = new Set(indice.raw.toString('utf8').match(/\/assets\/[^\s"'<>()\\]+/g) ?? []); referenciasDeIndice.set(indice, refs); }
  return refs.has(ruta);
}
/** JSON para incrustar en un `<script type="application/json">`: ningún campo puede cerrar la etiqueta ni abrir otra. */
export function jsonSeguroParaHtml(valor: unknown): string {
  return JSON.stringify(valor).replace(/[<>&\u2028\u2029]/g, c => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`);
}
/** `If-None-Match` contra el ETag actual (comparación débil, lista o `*`). */
function coincideEtag(req: IncomingMessage, etag: string): boolean {
  const header = req.headers['if-none-match'];
  if (typeof header !== 'string') return false;
  const actual = etag.replace(/^W\//, '');
  return header.split(',').some(parte => { const t = parte.trim(); return t === '*' || t.replace(/^W\//, '') === actual; });
}
/** Perfil de cinta del navegador (cookie no sensible `atlas_perfil=<uuid>`); `null` si falta o ninguna es un UUID.
 * Con la cookie repetida se recorren todas y gana la primera válida: una `atlas_perfil=malo` previa no tapa a una buena. */
function perfilDeCookie(req: IncomingMessage): string | null {
  for (const par of req.headers.cookie?.split(';') ?? []) {
    const igual = par.indexOf('=');
    if (igual < 0 || par.slice(0, igual).trim() !== 'atlas_perfil') continue;
    const valor = par.slice(igual + 1).trim();
    if (PERFIL_CINTA.test(valor)) return valor;
  }
  return null;
}
/** Espera a `promesa` a lo sumo `ms`: pasado ese tiempo devuelve `null` y la lectura sigue por su cuenta. */
async function conTiempo<T>(promesa: Promise<T>, ms: number): Promise<T | null> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try { return await Promise.race([promesa, new Promise<null>(resolve => { timer = setTimeout(() => resolve(null), ms); })]); }
  catch { return null; }
  finally { clearTimeout(timer); }
}
/** Estáticos: caché en memoria por ruta, validada contra `(mtimeMs, size)`, con gzip precalculado para
 * los tipos de texto. Acotada: al llenarse se descarta la entrada más antigua. */
export const ESTATICOS_MAX = 64;
const COMPRESIBLES = new Set(['.html', '.js', '.css', '.svg']);
type Estatico = { mtimeMs: number; size: number; raw: Buffer; gzip: Buffer | null; etag: string };
const estaticos = new Map<string, Estatico>();
/** Entradas vivas de la caché de estáticos (pruebas). */
export const estaticosEnCache = (): number => estaticos.size;
function estatico(path: string, ext: string): Estatico {
  const stat = statSync(path);
  if (!stat.isFile()) throw new Error('no es un fichero');
  const hit = estaticos.get(path);
  if (hit && hit.mtimeMs === stat.mtimeMs && hit.size === stat.size) return hit;
  const raw = readFileSync(path);
  let comprimido: Buffer | null = null;
  if (COMPRESIBLES.has(ext) && raw.length > 512) { const g = gzipSync(raw, { level: 6 }); if (g.length < raw.length) comprimido = g; }
  const entry: Estatico = { mtimeMs: stat.mtimeMs, size: stat.size, raw, gzip: comprimido, etag: `"${createHash('sha256').update(raw).digest('base64url').slice(0, 27)}"` };
  estaticos.delete(path);
  if (estaticos.size >= ESTATICOS_MAX) estaticos.delete(estaticos.keys().next().value!);
  estaticos.set(path, entry);
  return entry;
}
type Pending = { gesture: Gesture; hash: string; resolve: (r: GestureResult) => void; reject: (e: Error) => void; promise: Promise<GestureResult> };
/** V24: a Mensaje Divino waiting for its step. Like a gesture, it enters the world at the start of a step and
 * is confirmed only once that step's save committed (with its session checked inside the transaction). */
type PendingWhisper = { request: DivineWhisperRequest; hash: string; resolve: (w: DivineWhisper) => void; reject: (e: Error) => void; promise: Promise<DivineWhisper> };
export function parseGesture(value: unknown): Gesture {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new HttpError(400, 'Gesto no válido.');
  const g = value as Record<string, unknown>;
  if (typeof g.id !== 'string' || !/^[A-Za-z0-9_-]{8,80}$/.test(g.id) || typeof g.kind !== 'string' || !['plant', 'invite', 'remember', 'command'].includes(g.kind) ||
    !Number.isInteger(g.x) || !Number.isInteger(g.y) || (g.x as number) < -10_000_000 || (g.y as number) < -10_000_000 || (g.x as number) >= 10_000_000 || (g.y as number) >= 10_000_000 ||
    (g.memoryId !== undefined && (typeof g.memoryId !== 'string' || g.memoryId.length > 80)) ||
    (g.kind === 'command' && (typeof g.agentId !== 'string' || g.agentId.length > 50 || typeof g.order !== 'string' || !['move','explore','gather','farm','build','rest','hunt','drink','cooperate','invent','repair','research','craft','forage','auto'].includes(g.order))) || (g.kind !== 'command' && (g.agentId !== undefined || g.order !== undefined)) ||
    Object.keys(g).some(k => !['id', 'kind', 'x', 'y', 'memoryId', 'agentId', 'order'].includes(k))) throw new HttpError(400, 'La forma o el destino del gesto no es válido.');
  return { id: g.id, kind: g.kind as Gesture['kind'], x: g.x as number, y: g.y as number, ...(g.memoryId === undefined ? {} : { memoryId: g.memoryId as string }), ...(g.kind === 'command' ? { agentId: g.agentId as string, order: g.order as Gesture['order'] } : {}) };
}
/** V21: what an observer-only world answers to a direct order to an inhabitant. */
export const MENSAJE_MODO_OBSERVADOR = 'Modo observador: los habitantes actúan de forma autónoma sin órdenes directas.';
/** Direct NPC control: the `command` gesture (an `order` to one inhabitant), and the V21 alias `order`. */
function esOrdenDirecta(value: unknown): boolean {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const kind = (value as { kind?: unknown }).kind;
  return kind === 'command' || kind === 'order';
}
/** Ventana de cámara opcional en la consulta (`x`, `y`, `width`, `height`): o las cuatro o ninguna. */
function camaraDeConsulta(params: URLSearchParams, ancho = 'width', alto = 'height'): Viewport | undefined {
  const keys = ['x', 'y', ancho, alto];
  const present = keys.filter(k => params.has(k));
  if (!present.length) return undefined;
  if (present.length !== keys.length) throw new HttpError(400, 'Ventana de cámara no válida.');
  try { return normalizeViewport({ x: Number(params.get('x')), y: Number(params.get('y')), width: Number(params.get(ancho)), height: Number(params.get(alto)) }); }
  catch { throw new HttpError(400, 'Ventana de cámara no válida.'); }
}
/** Ventana de cámara de `/api/cinta/chunk`: más ancha que la del mundo en vivo (`normalizeViewport`, 96×64), que no cambia.
 * El arranque pide el encuadre de la pantalla de una vez (`CAMARA_CINTA_MAX`: ≤ 320×240 y ≤ 65 536 teselas). O las cuatro
 * claves o ninguna. */
function camaraDeCinta(params: URLSearchParams, ancho = 'w', alto = 'h'): Viewport | undefined {
  const keys = ['x', 'y', ancho, alto];
  const present = keys.filter(k => params.has(k));
  if (!present.length) return undefined;
  if (present.length !== keys.length || keys.some(k => !/^-?\d{1,8}$/.test(params.get(k)!))) throw new HttpError(400, 'Ventana de cámara no válida.');
  const x = Number(params.get('x')), y = Number(params.get('y')), width = Number(params.get(ancho)), height = Number(params.get(alto));
  if (width < 1 || width > CAMARA_CINTA_MAX.ancho || height < 1 || height > CAMARA_CINTA_MAX.alto || width * height > CAMARA_CINTA_MAX.area
    || ![x, y, x + width - 1, y + height - 1].every(n => Number.isSafeInteger(n) && n >= -10_000_000 && n < 10_000_000)) throw new HttpError(400, 'Ventana de cámara no válida.');
  return { x, y, width, height };
}
const RUTAS_CINTA = new Set(['/api/cinta/meta', '/api/cinta/chunk', '/api/tape/meta', '/api/tape/chunk']);
const PERFIL_CINTA = /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i;
/** Consulta de `RutasCinta` (`shared/cinta.ts`) o del alias `/api/tape/*`, validada antes de ir a un lector. */
function consultaCinta(url: URL): PeticionCinta {
  const q = url.searchParams, MAX = Number.MAX_SAFE_INTEGER;
  const opcional = (k: string) => q.has(k) ? enteroDeConsulta(q, k, 0, MAX) : undefined;
  if (url.pathname === '/api/tape/meta') return { tipo: 'meta-antigua' };
  if (url.pathname === '/api/tape/chunk') {
    const encoding = q.get('encoding') ?? 'full';
    if (encoding !== 'full' && encoding !== 'delta') throw new HttpError(400, 'Codificación de cinta no válida.');
    return { tipo: 'chunk-antiguo', fromTick: enteroDeConsulta(q, 'fromTick', 0, MAX, 0), count: enteroDeConsulta(q, 'count', 1, 240, 60),
      camara: camaraDeConsulta(q), encoding };
  }
  if (url.pathname === '/api/cinta/meta') {
    // V33: `sinSerie=1` omite la serie (los ≤ 400 puntos son lo que pesa) y el lector no la lee ni la decima.
    const sinSerie = q.get('sinSerie');
    if (sinSerie !== null && !['1', 'true', '0', 'false'].includes(sinSerie)) throw new HttpError(400, 'Parámetro sinSerie no válido.');
    return { tipo: 'meta', t0: opcional('t0'), t1: opcional('t1'), ...(sinSerie === '1' || sinSerie === 'true' ? { sinSerie: true } : {}) };
  }
  const nivel = q.get('nivel') ?? 'auto';
  if (!['auto', '0', '1', '2', '3', '4'].includes(nivel)) throw new HttpError(400, 'Nivel de cinta no válido.');
  const camara = camaraDeCinta(q, 'w', 'h');
  // V33: `fmt=col` manda las teselas en columnas (`shared/tape-tiles-col.ts`); `fmt=json` o sin `fmt`, la respuesta clásica.
  const fmt = q.get('fmt') ?? 'json';
  if (fmt !== 'json' && fmt !== 'col') throw new HttpError(400, 'Formato de cinta no válido.');
  const req: ChunkReq = { t: enteroDeConsulta(q, 't', 0, MAX), n: enteroDeConsulta(q, 'n', 1, CINTA.maxFotogramas),
    nivel: nivel === 'auto' ? 'auto' : Number(nivel) as Nivel, epoca: opcional('epoca'),
    ...(camara ? { x: camara.x, y: camara.y, w: camara.width, h: camara.height } : {}), ...(fmt === 'col' ? { formato: 'col' as const } : {}) };
  return { tipo: 'chunk', req };
}
/** Entero de la consulta dentro de [min, max]; `fallback` si falta. */
function enteroDeConsulta(params: URLSearchParams, key: string, min: number, max: number, fallback?: number): number {
  const raw = params.get(key);
  if (raw === null) {
    if (fallback === undefined) throw new HttpError(400, `Falta el parámetro ${key}.`);
    return fallback;
  }
  if (!/^\d{1,15}$/.test(raw)) throw new HttpError(400, `Parámetro ${key} no válido.`);
  const value = Number(raw);
  if (!Number.isSafeInteger(value) || value < min || value > max) throw new HttpError(400, `Parámetro ${key} no válido.`);
  return value;
}
/** Cuerpo JSON de a lo sumo 4 KiB. Otro `Content-Type` responde 415. */
async function body(req: IncomingMessage) {
  if (!req.headers['content-type']?.startsWith('application/json')) throw new HttpError(415, 'Se requiere JSON.');
  let size = 0;
  const chunks: Buffer[] = [];
  for await (const chunk of req) {
    size += chunk.length;
    if (size > 4096) throw new HttpError(413, 'Solicitud demasiado grande.');
    chunks.push(chunk);
  }
  try { return JSON.parse(Buffer.concat(chunks).toString('utf8')) as unknown; }
  catch { throw new HttpError(400, 'JSON no válido.'); }
}
function json(res: ServerResponse, status: number, data: unknown) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' }); res.end(JSON.stringify(data));
}
const LOOPBACK = new Set(['127.0.0.1', '::1', '::ffff:127.0.0.1']);
/** Proxies de confianza para `X-Forwarded-For`.
 * El despliegue escucha en la IP de malla (`HOST=100.64.0.1`) y el par del socket es el Caddy
 * del VPS (`100.64.0.11`), no loopback: `CARTA_PROXY_IP` (lista separada por comas) amplía el
 * conjunto; sin ella, solo loopback. */
export function trustedProxiesFromEnv(env: NodeJS.ProcessEnv = process.env): ReadonlySet<string> {
  const extra = (env.CARTA_PROXY_IP ?? '').split(',').map(s => s.trim()).filter(Boolean);
  return extra.length ? new Set([...LOOPBACK, ...extra]) : LOOPBACK;
}
/** Último token de `X-Forwarded-For`: lo añade el proxy de confianza (añade, no reemplaza).
 * El primer token lo controla el cliente y no debe usarse como clave del limitador. */
function lastForwardedFor(xff: string | string[]): string | undefined {
  const raw = Array.isArray(xff) ? xff.join(',') : xff;
  const parts = raw.split(',');
  return parts[parts.length - 1]?.trim() || undefined;
}
/** Clave del límite de login: el cliente reenviado solo si el par es un proxy de confianza. */
export function loginKey(remoteAddress: string | undefined, xff: string | string[] | undefined, trusted: ReadonlySet<string> = LOOPBACK): string {
  if (xff !== undefined && remoteAddress !== undefined && trusted.has(remoteAddress)) {
    const candidate = lastForwardedFor(xff);
    if (candidate && isIP(candidate) !== 0) return candidate;
  }
  return remoteAddress ?? 'local';
}
/** Ventana fija por clave. Con 2048 claves vivas, una clave nueva responde 429. */
export function rate(map: Map<string, { count: number; reset: number }>, key: string, max: number, interval: number) {
  const now = Date.now();
  for (const [k, v] of map) if (v.reset <= now) map.delete(k);
  const row = map.get(key) ?? { count: 0, reset: now + interval };
  if (map.size >= 2048 && !map.has(key)) throw new HttpError(429, 'Demasiadas solicitudes. Intenta más tarde.');
  row.count++; map.set(key, row);
  if (row.count > max) throw new HttpError(429, 'Espera un momento antes de intentarlo de nuevo.');
}

/**
 * Suelta las piscinas de proceso (GPU de políticas, ecología y percepción).
 * Son globales: un `createApp` que avanzó con `motor.hilos > 1` o con GPU las deja vivas
 * aunque el llamador solo cierre el HTTP. Cada cierre es idempotente. Un rechazo no se traga
 * en silencio ni impide intentar las demás.
 */
export async function cerrarPiscinasDeComputo(): Promise<void> {
  const errores: unknown[] = [];
  const paso = async (fn: () => unknown) => { try { await fn(); } catch (error) { errores.push(error); } };
  await paso(() => closePolicyGpuBatchers());
  await paso(() => closeEcosystemWorkers());
  await paso(() => cerrarPercibidores());
  if (errores.length === 1) throw errores[0];
  if (errores.length > 1) throw new AggregateError(errores, 'No se pudieron cerrar todas las piscinas de cómputo.');
}
/** Mundo en este proceso: HTTP, WebSocket, bucle de pasos, guardado y cinta. */
export function createApp(options: AppOptions) {
  return createServerApp(options);
}
/** Arma el servidor. Con `gateway` no simula: reexpone el backend de solo lectura. */
function createServerApp(options: Omit<AppOptions, 'store'> & { store?: Store; gateway?: ReadOnlyBackend }) {
  const store = options.store!, gateway = options.gateway;
  const muestreador = !gateway && store.path !== ':memory:'
    ? new Muestreador({ directorio: dirname(store.path), commit: options.commit }) : undefined;
  const sessions = gateway?.sessions ?? store;
  /** V21. `tickMs: 0` is the uncapped loop too; the tape follows turbo unless it is set explicitly. */
  const turboSolicitado = !!options.turbo || options.tickMs === 0;
  const observerOnly = !!options.observerOnly;
  const agencyEnabled = !!options.agencyEnabled;
  const bloqueaOrdenes = observerOnly && !agencyEnabled;
  const monotonicNow = options.monotonicNow ?? (() => performance.now());
  const verifyPassword = passwordVerifier(options);
  const primaryUrl = new URL(options.origin);
  const origin = primaryUrl.origin;
  if (options.secure && !origin.startsWith('https://')) throw new Error('Private hosted access requires an HTTPS origin.');
  const allowedOriginByHost = new Map<string, string>([[primaryUrl.host, origin]]);
  for (const rawExtra of options.extraOrigins ?? []) {
    const extraUrl = new URL(rawExtra);
    const extraOrigin = extraUrl.origin;
    if (options.secure && !extraOrigin.startsWith('https://')) throw new Error('Private hosted access requires an HTTPS origin.');
    const existing = allowedOriginByHost.get(extraUrl.host);
    if (existing && existing !== extraOrigin) throw new Error('Conflicting origins for the same host.');
    allowedOriginByHost.set(extraUrl.host, extraOrigin);
  }
  /** Cambios del anfitrión sobre el mundo (arranque, recarga, pausa manual) que el próximo guardado debe registrar
   * para que `persistencia.paginasSucias` pueda reproducir ese mundo. */
  const cambiosPendientes: SnapshotReplayChange[] = [];
  /** Pausa manual de los nacimientos, solo de este proceso: nada la persiste, así que un mundo guardado con
   * `reproductionEnabled` en falso (p. ej. por el gobernador antiguo) se rehabilita al cargarlo. */
  let reproduccionManual: boolean | null = null;
  /** Deja `reproductionEnabled` en lo que manda la pausa manual (por defecto, permitido) y lo anota para el guardado. */
  function normalizarReproduccion(): void {
    const deseado = reproduccionManual ?? true;
    if (world.reproductionEnabled === deseado) return;
    world.reproductionEnabled = deseado;
    if (!ley(world, 'guardadoCompleto')) cambiosPendientes.push(captureReplayChange(world, ['reproductionEnabled']));
  }
  const loaded = gateway ? null : cargarGuardado(store, options.deployment);
  const existingInstanceId = gateway ? undefined : readWorldInstance(store.db);
  const paramsNuevos = !gateway && !loaded ? (typeof options.params === 'function' ? options.params() : options.params) : undefined;
  const semillaNueva = paramsNuevos?.v23.fotograma || paramsNuevos?.v23.duenos || paramsNuevos?.v23.guardadoCompleto
    ? randomBytes(4).readUInt32LE() : 51926;
  let world = gateway ? undefined! as World : loaded?.world ?? createWorld(options.seed ?? semillaNueva, paramsNuevos);
  if (!gateway && !loaded) bindWorldContext(world, store.context);
  if (loaded && options.deployment) {
    const params = paramsDelArranque(paramsOf(world), options.deployment);
    if (params.v23.duenos || params.v23.fotograma || params.v23.guardadoCompleto) setParams(world, params);
  }
  const usaMotor = !gateway && (ley(world, 'fotograma') || ley(world, 'duenos') || ley(world, 'guardadoCompleto') && ley(world, 'materia'));
  const turbo = turboSolicitado || !gateway && (ley(world, 'fotograma') || ley(world, 'duenos'));
  const binario = !gateway && ley(world, 'fotograma');
  const tapeRequested = options.tape ?? (binario || turboSolicitado);
  const directorioCinta = !gateway && tapeRequested && store.path !== ':memory:'
    ? cintaDeMundo(store.path, options.tapeDirectory) : undefined;
  const baseConfig = usaMotor ? motorConfig(options.seed) : undefined;
  const confirmarGuardadoVivo = options.confirmarGuardadoVivo ?? baseConfig?.confirmarGuardadoVivo ?? false;
  const basePesosCorte = !gateway && options.guardadoEnHilo
    ? (options.guardadoEnHilo.basePesosCorte ?? baseConfig?.basePesosCorte ?? false) : false;
  const maxTicksSolapados = options.guardadoEnHilo?.maxTicksSolapados ?? 0;
  if (!Number.isSafeInteger(maxTicksSolapados) || maxTicksSolapados < 0)
    throw new Error('El adelanto de guardado debe ser una cantidad entera no negativa de ticks.');
  const config = baseConfig
    ? { ...baseConfig, confirmarGuardadoVivo, solapeGuardado: maxTicksSolapados > 0, basePesosCorte,
      // El corte transferible lleva las vistas públicas V23 de todos los dueños, además del World reunido.
      ...(baseConfig.hilos !== 1 ? { instantaneaTransferible: true } : {}) } : undefined;
  const conDuenos = usaMotor && config!.hilos !== 1;
  if (!gateway && options.guardadoEnHilo && (!conDuenos || !confirmarGuardadoVivo || !config?.instantaneaTransferible
    || !ley(world, 'guardadoCompleto') || store.path === ':memory:')) {
    throw new Error('El guardado en hilo requiere guardado completo en disco, dueños y corte transferible con confirmación viva.');
  }
  if (basePesosCorte && (!config?.personasCorteDirectas || !options.guardadoEnHilo?.snapshotSplitPeopleWeights)) {
    throw new Error('La base F64 compartida requiere personas directas en el corte y pesos de política separados.');
  }
  let epoca = loaded?.epoca ?? 0;
  let tickMotor = world?.tick ?? 0;
  let lecturaMotor: World | undefined;
  let ultimaLecturaMotor = -Infinity;
  if (conDuenos && !ley(world, 'duenos')) throw new Error('CARTA_MOTOR_HILOS con varios dueños requiere v23.duenos.');
  // Arrancar desde un respaldo es un retroceso: la crónica que Isa lee no puede decir que
  // el mundo «retoma desde su último momento guardado», y el operador tiene que ver que el
  // eslabón vigente está podrido. El retroceso solo se puede medir en tiempo de servicio:
  // el cuerpo que superaba al respaldo es ilegible, así que sus pasos no se saben.
  const respaldo = loaded && loaded.slot > 0
    ? { slot: loaded.slot, retrocesoSegundos: loaded.supersededAt === null ? null : Math.max(0, Math.round((loaded.supersededAt - loaded.savedAt) / 1000)) }
    : null;
  if (respaldo) console.warn(`El último momento guardado no se pudo leer; el mundo arranca desde el respaldo ${respaldo.slot}`
    + `${respaldo.retrocesoSegundos === null ? '' : `, ${respaldo.retrocesoSegundos} s atrás`}. Motivo: ${loaded!.skipped.join('; ')}.`);
  if (loaded) {
    normalizarReproduccion();
    // Sin número cuando la fila del eslabón dañado ni siquiera estaba: decirlo sin cifra
    // es honesto; inventarla, no. En pasos nunca se puede medir (el cuerpo es ilegible).
    const perdido = respaldo === null ? '' : respaldo.retrocesoSegundos === null
      ? 'lo simulado después de él' : `lo simulado en los ${respaldo.retrocesoSegundos} s siguientes`;
    world.events.push({ id: `pause-${world.tick}-${makeToken().slice(0,12)}`, tick: world.tick, kind: 'pause', actors: [],
      text: respaldo ? 'El servicio estuvo en pausa. El último momento guardado no se pudo leer y el mundo retoma desde un respaldo anterior.'
        : 'El servicio estuvo en pausa. El mundo retoma desde su último momento guardado.',
      cause: respaldo ? `Reinicio del servicio; se adoptó el respaldo ${respaldo.slot} de la cadena y se perdió ${perdido}.`
        : 'Reinicio del servicio; sin avance retrospectivo.', source: 'simulation' });
    world.events = world.events.slice(-120);
    if (!ley(world, 'guardadoCompleto')) cambiosPendientes.push(captureReplayChange(world, ['events']));
  }
  const motor = config && crearMotor(world, config);
  const consultasDetalle = new ConsultasDetalle<Person | null>();
  let vistasGlobalesMotor = 0;
  /** Mundo para proyectar. Con varios dueños reúne `motor.vista()` como mucho cada `TURBO_MIRROR_MS`. */
  function mundoParaEmision(forzar = false): World {
    if (!motor || !conDuenos) return world;
    const ahora = performance.now();
    if (!lecturaMotor || lecturaMotor.tick !== tickMotor && (forzar || ahora - ultimaLecturaMotor >= TURBO_MIRROR_MS)) {
      lecturaMotor = leerDuranteGuardado(() => motor.vista());
      vistasGlobalesMotor++;
      ultimaLecturaMotor = ahora;
      Object.assign(runtime, resumenVivo(lecturaMotor));
    }
    return lecturaMotor;
  }
  let ultimoTickGuardado = world?.tick ?? 0;
  let ultimoCorteSinSolape = ultimoTickGuardado;
  let ultimoGuardadoEn: number | null = gateway ? null : loaded?.savedAt ?? null;
  /** Lo que costó el guardado de `ultimoTickGuardado` (V34): se anota junto a su paso y su hora, así `/health` los entrega del mismo guardado. */
  let ultimoGuardadoMsSalud: number | undefined;
  let persistidor: PersistidorGuardado | undefined;
  let pasoEnCurso: Promise<void> | undefined;
  let reaperturaCintaPendiente = false;
  let guardadoEnVuelo: {
    tick: number;
    fin: Promise<undefined>;
    recuperacion?: { error: unknown; tick: number };
  } | undefined;
  /** Promesa del paso o del guardado que aún no terminó. */
  function esperarGuardado() { return pasoEnCurso ?? guardadoEnVuelo?.fin; }
  /** Espera a que no quede un guardado en vuelo y entonces ejecuta `accion`. */
  async function despuesDeGuardados<T>(accion: () => T): Promise<T> {
    for (let vuelo = esperarGuardado(); vuelo; vuelo = esperarGuardado()) await vuelo;
    return accion();
  }
  /** Durante un guardado solapado lee por la conexión que el almacén reserva al paso. */
  function leerDuranteGuardado<T>(leer: () => T): T {
    return guardadoEnVuelo ? store.leerPasoSolapado(leer) : leer();
  }
  /** Escribe el corte o el mundo en SQLite y avanza la cabeza durable de este proceso. */
  function guardarMundo(draft: World, recibos: Recibos = [], sesiones: string[] = [], cambios: readonly SnapshotReplayChange[] = []): Instantanea | undefined {
    const completo = ley(draft, 'guardadoCompleto');
    const sello = completo ? motor?.corteGuardadoSellado?.() : undefined;
    let instantanea: Instantanea | undefined;
    if (sello) instantanea = store.guardarCorteSellado(sello, recibos, sesiones);
    else {
      instantanea = motor?.instantanea(completo);
      if (completo) store.guardarConEntradas(instantanea ?? { world: draft, materia: null }, recibos, sesiones);
      else store.save(instantanea?.world ?? draft, recibos, sesiones, cambios);
    }
    const duradero = instantanea?.world ?? draft;
    ultimoTickGuardado = ultimoCorteSinSolape = duradero.tick;
    ultimoGuardadoEn = Date.now();
    ultimoGuardadoMsSalud = undefined; // su coste se anota cuando se mide; el del guardado anterior ya no es de este
    if (basePesosCorte) {
      persistidor?.revocarBasePesos();
      motor?.publicarBasePesosCorte?.(undefined);
    }
    return instantanea;
  }
  /** Confirma el guardado en los dueños vivos o carga la instantánea que recibió el almacén. */
  function adoptarGuardado(guardado: Instantanea | undefined): void {
    if (!motor || !guardado || guardado.world === world) return;
    // Los diarios y las colas de archivo se confirman sobre la instantánea que recibió Store.
    if (confirmarGuardadoVivo && motor.confirmarGuardado(guardado)) {
      lecturaMotor = undefined;
      return;
    }
    motor.cargar(guardado, epoca);
    world = guardado.world;
    lecturaMotor = undefined;
  }
  /** Instala el acuse del persistidor en vivo o reconstruye la época desde el mismo COMMIT. */
  function adoptarGuardadoEnHilo(acuse: GuardadoConfirmado): void {
    lecturaMotor = undefined;
    if (motor?.confirmarCorteTransferido?.(acuse)) {
      if (basePesosCorte) {
        motor.publicarBasePesosCorte?.(acuse.basePesos?.epoca === epoca ? acuse.basePesos : undefined);
      }
      return;
    }
    if (acuse.tick !== tickMotor) throw new Error('El motor no pudo confirmar el prefijo durable del corte anterior.');
    // El motor sigue en el tick del corte. Si el acuse no se puede instalar en vivo,
    // se reconstruye la época desde el mismo COMMIT, como en el guardado local.
    if (basePesosCorte) persistidor?.revocarBasePesos();
    const carga = cargarGuardado(store, options.deployment);
    if (!motor || !carga || carga.slot !== 0 || carga.world.tick !== acuse.tick || carga.epoca === null
      || carga.materia && carga.materia.epoca !== acuse.epoca) {
      throw new Error('El corte confirmado por el persistidor no coincide con la cabeza durable.');
    }
    motor.cargar({ world: carga.world, materia: carga.materia }, carga.epoca);
    epoca = carga.epoca;
    world = carga.world;
  }
  /** Anota en salud y en `runtime` el tick y el coste del acuse del persistidor. */
  function anotarGuardadoEnHilo(acuse: GuardadoConfirmado, solapado = false): void {
    ultimoTickGuardado = acuse.tick;
    if (!solapado) ultimoCorteSinSolape = acuse.tick;
    ultimoGuardadoEn = acuse.guardadoEn;
    store.lastSnapshotBytes = acuse.snapshotBytes;
    lastWorldSaveAt = monotonicNow();
    const { materializar, guardar } = acuse.perfilPersistidor;
    runtime.ultimoGuardadoMs = ultimoGuardadoMsSalud = materializar.paredMs + guardar.paredMs;
  }
  /** Encola el corte en el persistidor y sigue el paso; el acuse se adopta al volver. */
  function iniciarGuardadoSolapado(captura: CapturaCorteTransferido, tokenAutorizacion?: string): void {
    const tick = captura.corte.tick;
    const respuesta = persistidor!.guardar(captura, true, tokenAutorizacion);
    const vuelo: NonNullable<typeof guardadoEnVuelo> = {
      tick,
      fin: respuesta.then(acuse => {
        guardadoEnVuelo = undefined;
        anotarGuardadoEnHilo(acuse, true);
        if (vuelo.recuperacion) recuperarPaso(vuelo.recuperacion.error, false, vuelo.recuperacion.tick);
        else {
          try { adoptarGuardadoEnHilo(acuse); }
          catch (error) { recuperarPaso(error, false, tickMotor); }
        }
        return undefined;
      }, (error: unknown) => {
        guardadoEnVuelo = undefined;
        if (basePesosCorte && error instanceof RechazoBasePesosGuardadoError) {
          motor?.publicarBasePesosCorte?.(undefined);
        }
        let parcial = !!vuelo.recuperacion;
        if (!parcial) {
          try { motor?.cancelarCorteSolapado?.(); }
          catch { parcial = true; }
        }
        pausarPorGuardado(error, tick, parcial);
        acabarPaso();
        return undefined;
      }).finally(() => { options.onOperacion?.(null); }),
    };
    guardadoEnVuelo = vuelo;
  }
  let stopped = false;
  /** El hilo `carta-tape` abre el catálogo, comprime y sincroniza los bloques fuera de la simulación. */
  const grabador = directorioCinta ? new GrabadorCinta(directorioCinta, options.tapeTopeBytes, binario, error => {
    if (options.onEstadoCinta) options.onEstadoCinta(error);
    else if (error) console.warn(`La cinta dejó de grabar: ${error}.`);
  }, () => {
    if (stopped) return;
    if (pasoEnCurso) { reaperturaCintaPendiente = true; return; }
    try { prepararCinta(); grabarCinta(); }
    catch (error) { recuperarPaso(error, false, tickMotor); }
  // V33: también en `createApp` directo (sin la pasarela `sim-worker`) la cinta siembra las páginas ya archivadas del mundo.
  }, store.path !== ':memory:' ? store.path : undefined) : undefined;
  /** Carga el motor, guarda el arranque y devuelve el id de instancia. Un fallo cierra cinta y motor. */
  function iniciarMundo(): string {
    try {
      // Los dueños reciben las ranuras al nacer. La fuente se instala tras el guardado inicial, con el mismo descriptor.
      if (binario && grabador && motor && motor.telemetria().hilos > 1) {
        const arranque = grabador.iniciar();
        if (arranque) motor.enlazar(arranque.descriptor);
      }
      motor?.cargar({ world, materia: loaded?.materia ?? null }, epoca);
      if (options.guardadoEnHilo?.reusarCabezaInicial) store.solicitarPruebaSiguienteGuardado();
      adoptarGuardado(guardarMundo(world, [], [], cambiosPendientes));
      cambiosPendientes.length = 0;
      return existingInstanceId ?? store.ensureWorldInstance();
    } catch (error) {
      stopped = true;
      void grabador?.cerrar().catch(() => undefined);
      void motor?.cerrar().catch(() => undefined);
      throw error;
    }
  }
  const instanceId = gateway ? undefined : iniciarMundo();
  let lastWorldSaveAt = monotonicNow();
  /** Salud operacional y recuperación (reloj real, no el inyectable de las cuentas de paso). */
  let ultimoPasoEn = relojReal();
  let recargas = 0;
  /** Tick que el paso no logra superar y cuántas veces ha fallado. Sobrevive a una recarga (que devuelve el mundo
   * a un tick anterior) y solo se olvida cuando el mundo pasa de ese tick. */
  let fallo: { tick: number; intentos: number } | null = null;
  const salirFatal = options.onFatalExit ?? ((codigo: number) => process.exit(codigo));
  const turboSaveIntervalMs = Math.max(0, options.turboSaveIntervalMs ?? 30_000);
  let failed = false;
  /** `failed` con `world` a medio paso (un paso sin reserva, o un punto que no se pudo
   * restaurar, que falló). Terminal como `failed`; además, `world` ya no se proyecta ni se consulta. */
  let aMedioPaso = false;
  /** La última vista proyectada (a cualquier cliente, por `/api/world` o de reserva; ver `renovarReserva`).
   * Con el mundo a medio paso es lo único honesto que se puede enseñar: un estado que existió, marcado en
   * pausa y con su paso. Recargar el último estado durable del Store no lo es menos, pero sobre la copia
   * pública (3,3 GB) `load()` tardó 140–330 s con el hilo bloqueado (2026-09-23), y el fallo que pausó puede
   * ser del disco. Solo es `null` si ni la proyección del arranque pudo leer su región. */
  let ultimaVista: WorldView | null = null;
  const pending = new Map<string, Pending>();
  const pendingWhispers: PendingWhisper[] = [];
  /** True while the last step applied (and saved) a Mensaje Divino: the worker posts its mirror at once. */
  let susurrosEnUltimoPaso = false;
  // `subscribeMs` es la cadencia mínima que pidió un cliente (0 = la de siempre). `lastBroadcastAt` la cumple en `broadcast`.
  const clients = new Map<WebSocket, ClienteWs>();
  const loginAttempts = new Map<string, { count: number; reset: number }>();
  const gestureAttempts = new Map<string, { count: number; reset: number }>();
  const whisperAttempts = new Map<string, { count: number; reset: number }>();
  const loginGlobal = new Map<string, { count: number; reset: number }>();
  const trustedProxies = trustedProxiesFromEnv();
  // Por defecto se negocia la compresión y solo se comprimen los `state` hacia clientes con
  // acuse, a lo sumo uno en vuelo, y solo mientras el enlace no sea de LAN (`ENLACE_RAPIDO_MS`):
  // en LAN cada trozo comprimido espera al hilo principal. El cliente sin acuse sigue en claro.
  // `perMessageDeflate: true` comprime todo mensaje a todo cliente.
  const compresion: Compresion = options.perMessageDeflate === undefined ? 'flujo' : options.perMessageDeflate ? 'siempre' : 'nunca';
  const ws = new WebSocketServer({ noServer: true, maxPayload: 4096,
    // `chunkSize` 128 KiB: la salida de un trozo (~35 KiB) cabe en un solo viaje al threadpool
    // (con los 16 KiB por defecto, zlib vuelve al hilo principal por cada 16 KiB de salida).
    perMessageDeflate: compresion === 'nunca' ? false : compresion === 'siempre' ? true : { zlibDeflateOptions: { level: 3, chunkSize: 128 * 1024 } } });
  const staticDir = resolve(options.staticDir ?? 'dist/client');
  /** El `index.html` compilado (en caché por mtime), o `undefined` si aún no existe. */
  const indiceEstatico = (): Estatico | undefined => { try { return estatico(join(staticDir, 'index.html'), '.html'); } catch { return undefined; } };
  const context = gateway ? {} : store.context;
  /** Duraciones de los últimos 120 pasos: de aquí sale el p95 que publica la telemetría. */
  const duracionesPaso: number[] = [];
  /** Guarda la duración y devuelve el p95 de los últimos 120 pasos. */
  function registrarPaso(ms: number): number {
    duracionesPaso.push(ms); if (duracionesPaso.length > 120) duracionesPaso.shift();
    const ordenadas = [...duracionesPaso].sort((a, b) => a - b);
    return ordenadas[Math.min(ordenadas.length - 1, Math.floor(ordenadas.length * 0.95))]!;
  }
  // Nombres fijos de `FaseNombre`: el registro se crea de nuevo en cada paso.
  const FASE_NOMBRES: readonly FaseNombre[] = ['maintainRegions', 'ecologia', 'kernel', 'fauna', 'personas', 'encuentros', 'demografia', 'comunidades', 'reproduccion', 'checkpoint', 'muestreo', 'save', 'broadcast'];
  const fasesEnCero = (): Record<FaseNombre, number> => Object.fromEntries(FASE_NOMBRES.map(nombre => [nombre, 0])) as Record<FaseNombre, number>;
  const guardadoEnHilo = !!options.guardadoEnHilo;
  const runtime: RuntimeStats = gateway ? gateway.runtime : { stepMs: 0, p95StepMs: 0, cloneMs: 0, simulationMs: 0, projectionMs: 0, snapshotBytes: 0, activeTiles: world.tiles.length, processRssMiB: process.memoryUsage.rss() / 1048576, tickHz: 0, tickHzObjetivo: turbo ? 0 : 1000 / (options.tickMs ?? 100),
    motorActivo: conDuenos, turbo, fasesMedidas: false, guardadoEnHilo, ...(!guardadoEnHilo && { saveMs: 0 }),
    fases: fasesEnCero(), fraccionSerial: 0, fraccionSerialReal: 1, ocupacionWorkers: 0, tiempoBarreraMs: 0, tiempoParaleloMs: 0 };
  /** Estado público de `/health`: parado, degradado u ok. La bitácora solo aporta su código. */
  function salud(): SaludServidor {
    if (gateway) return gateway.salud();
    const segundos = Math.max(0, (relojReal() - ultimoPasoEn) / 1000);
    const telemetria = !failed ? motor?.telemetria() : undefined;
    const gpuEstado = telemetria?.gpuEstado;
    const gpuPercepcion = telemetria?.gpuPercepcion;
    const gpu = config ? config.gpu.map((dispositivo, i) => ({ dispositivo, estado: gpuEstado?.[i] ?? 'sin' }))
      : estadoGpu(paramsOf(world).motor.gpu);
    const parado = failed || stopped || segundos > PASO_PARADO_S;
    const resumen = muestreador?.resumen();
    const diagnostico = resumen ? { duras24h: resumen.duras24h, blandas24h: resumen.blandas24h,
      ultimaViolacion: resumen.ultimaViolacion ?? null, errorBitacora: errorPublico(resumen.errorBitacora),
      registrosSinBitacora: resumen.registrosSinBitacora, historialBitacora: resumen.historialBitacora,
      ...(resumen.errorLecturaBitacora && { errorLecturaBitacora: errorPublico(resumen.errorLecturaBitacora) ?? 'ERROR' }) } : DIAGNOSTICO_VACIO;
    const degradado = diagnostico.duras24h > 0 || !!diagnostico.errorBitacora
      || (resumen && resumen.historialBitacora !== 'completo') || gpu.some(g => g.estado !== 'ok')
      || gpuPercepcion?.habilitada && gpuPercepcion.estado === 'error';
    return { estado: parado ? 'parado' : degradado ? 'degradado' : 'ok',
      tick: motor ? tickMotor : world.tick, ticksPorSegundo: runtime.tickHz, segundosDesdeUltimoPaso: segundos,
      ultimoGuardado: ultimoGuardadoEn, gpu, ...(gpuPercepcion && { gpuPercepcion }),
      ...(ultimoGuardadoMsSalud !== undefined && { ultimoGuardadoMs: ultimoGuardadoMsSalud }),
      recargas, diagnostico, operacion: null, epoca, ultimoTickGuardado };
  }
  let muestreoFallido = false;
  let ultimoTickMuestreado = world?.tick ?? 0;
  let ultimaMuestraParedMs = relojReal();
  let bucleActivo = !gateway && !options.manual;
  /** El diagnóstico observa el paso ya confirmado: un fallo suyo no puede saltarse la difusión ni la telemetría. */
  function muestrear(mundo = world): void {
    ultimoTickMuestreado = mundo.tick;
    ultimaMuestraParedMs = relojReal();
    try {
      if (options.onEstadoCinta && grabador?.activo && baseDemografia) fijarBaseDemograficaCinta(mundo, baseDemografia);
      muestreador?.paso(mundo, runtime.stepMs);
    }
    catch (error) {
      if (muestreoFallido) return;
      muestreoFallido = true;
      console.warn(`El muestreador de invariantes falló y no detiene el mundo: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
  /** Marca en salud `guardando` o `recargando` mientras corre `ejecutar`. */
  function duranteOperacion<T>(tipo: Exclude<OperacionSalud['tipo'], 'arrancando'>, ejecutar: () => T): T {
    options.onOperacion?.(tipo);
    try { return ejecutar(); } finally { options.onOperacion?.(null); }
  }
  const proyectar = (viewport?: Viewport) => leerDuranteGuardado(() => {
    const start = monotonicNow(), fuente = mundoParaEmision(), projected = projectWorld(fuente, viewport, context);
    if (projected.lotes) {
      const { x, y, width, height } = normalizeViewport(viewport);
      projected.lotes = projected.lotes.filter(l => l.x >= x && l.x < x + width && l.y >= y && l.y < y + height);
    }
    const reparto = motor?.reparto();
    if (reparto) projected.reparto = reparto;
    runtime.projectionMs = monotonicNow() - start;
    return { ...projected, instanceId, regionesVivas: clavesVivasEn(fuente, { x: projected.originX ?? 0, y: projected.originY ?? 0, width: projected.width, height: projected.height }), performance: { ...runtime }, ...(failed ? { paused: true, pauseReason: 'No se pudo guardar. El mundo está en pausa para proteger lo ya vivido.' } : {}) };
  });
  const view = (viewport?: Viewport): WorldView => {
    if (gateway) return gateway.view(viewport);
    if (!aMedioPaso) return ultimaVista = proyectar(viewport);
    // Ni la cámara pedida ni un mundo a medio paso: la última vista que existió, sea cual sea su cámara.
    if (!ultimaVista) throw new HttpError(503, 'El mundo está en pausa: un paso falló a medias y no hay un estado anterior que mostrar.');
    const pauseReason = 'El mundo está en pausa: un paso falló a medias. '
      + `Se muestra el último estado completo que se conserva (paso ${ultimaVista.tick}).`;
    return { ...ultimaVista, paused: true, pauseReason };
  };
  /** Vista de reserva, con la cámara por defecto: al arrancar y cada `VISTA_RESERVA_PASOS` pasos que nadie
   * mira. El servicio pasa horas sin visores, y sin ella un paso sin reserva que fallara entonces dejaba
   * `/api/world` en 503 para siempre: el cliente lo toma por «sin conexión» y reintenta sin fin, cuando la
   * base servía el mundo en pausa. Una región ilegible no puede impedir el
   * arranque ni pausar un paso ya confirmado: si esta proyección falla, se conserva la vista anterior y se
   * reintenta a los `VISTA_RESERVA_PASOS` pasos, no en cada paso. */
  let intentoReserva = gateway ? 0 : world.tick;
  /** Proyecta la cámara por defecto. Si la región no se lee, conserva la vista anterior. */
  function renovarReserva() {
    intentoReserva = world.tick;
    try { ultimaVista = proyectar(); } catch { /* se conserva la anterior */ }
  }
  if (!gateway) renovarReserva();
  let observadorCinta: ReturnType<typeof createTileObserver> | undefined;
  let epocaCinta = -1, seqCinta = 0, ultimoCorte = -Infinity, serialCronica = 0;
  let ultimoPuntoSerie = -1;
  let baseDemografia: ReturnType<typeof demografiaDeCinta> | undefined;
  const hitosCinta: Hito[] = [];
  const eventoGuardado = directorioCinta ? store.db.prepare('SELECT body FROM events WHERE id=?') : undefined;
  /** Suceso de la crónica ya archivado en SQLite (`events.id = e{serial}`). */
  function leerEventoGrabado(serial: number): ChronicleEvent | undefined {
    const cuerpo = eventoGuardado?.get(`e${serial}`)?.body;
    return typeof cuerpo === 'string' ? JSON.parse(cuerpo) as ChronicleEvent : undefined;
  }
  /** V35: ritmo real en reloj de pared (`Δticks / Δt` de pasos confirmados), sin el sesgo de Jensen de la
   * antigua EMA sobre `1000 / dt`. Es el mismo valor para `runtime.tickHz` (`/health`) y para la cinta (`simHz`). */
  const ritmo = new MedidorRitmo();
  let simHz = 0;
  /** Olvida el ritmo (recarga, arranque, cierre): ni `/health`, ni `runtime`, ni la época nueva de la cinta
   * arrastran el Hz del mundo descartado, y el primer paso nuevo no se divide por la pausa. */
  function reiniciarRitmo(): void {
    ritmo.reiniciar(); simHz = 0;
    if (!gateway) runtime.tickHz = 0;
  }
  let ultimaDifusionTurbo = -Infinity;
  function hitoCinta(suceso: ChronicleEvent): Hito {
    const importancia = Number(['birth', 'death', 'community', 'settlement', 'discovery', 'invention'].includes(suceso.kind));
    return { tipo: 'suceso', t: suceso.tick, importancia, suceso };
  }
  /** Abre o reabre la época de la cinta. Si el paso o un guardado siguen en vuelo, lo deja pendiente. */
  function prepararCinta(): void {
    // Reabrir la cinta puede enlazar otra época. El escritor debe haber soltado el corte anterior.
    if (pasoEnCurso) { reaperturaCintaPendiente = true; return; }
    if (!grabador || failed || aMedioPaso || guardadoEnVuelo) return;
    grabador.comprobarCredito(options.tapeSinCreditoMs);
    const arranque = grabador.iniciar();
    if (!grabador.activo || !arranque && epocaCinta === epoca) return;
    if (arranque?.recuperada) {
      const nuevaEpoca = epoca + 1;
      if (binario && motor) {
        try {
          const instantanea = motor.instantanea();
          motor.cargar(instantanea, nuevaEpoca);
          world = instantanea.world;
          lecturaMotor = undefined;
        } catch (error) { grabador.fallar(error); throw error; }
      }
      epoca = nuevaEpoca;
    }
    const muestra = mundoParaEmision(true);
    const baseInicial = demografiaDeCinta(muestra);
    try {
      const motivo = epocaCinta < 0 && respaldo ? 'restauracion' : 'reinicio';
      grabador.abrir({ instanciaId: instanceId!, epoca, tMundo: motor ? tickMotor : world.tick, motivo },
        epocaCinta < 0 || arranque ? [] : hitosCinta,
        binario ? { t: motor ? tickMotor : world.tick, ...serieDeCinta(muestra, baseInicial, simHz, ctxSi(world)) } : undefined);
    } catch (error) { grabador.fallar(error); return; }
    epocaCinta = epoca;
    baseDemografia = baseInicial;
    ultimoPuntoSerie = -1;
    if (binario && motor) {
      try {
        // Contrato del Hz de la cinta binaria (V35). Por el protocolo sin bloqueos V24/V33, el fotograma del tick N se
        // corta dentro de `motor.paso()`, ANTES de `store.save(N)` (y con `guardadoEnHilo` el guardado ni siquiera
        // bloquea el paso); ese protocolo no se cambia por esto. Por eso:
        // - `runtime.tickHz` y `/health` (`ticksPorSegundo`) anotan el paso al confirmarse: reflejan el guardado
        //   síncrono de N en el propio tick N.
        // - La serie binaria graba `proyectar(ahora)`: el ritmo exacto hasta el corte de N, con todos los pasos y
        //   guardados confirmados antes (sin el tick de retraso del antiguo `simHz`). El guardado de N entra a partir
        //   del fotograma siguiente.
        motor.enlazar(grabador.descriptor!, fuenteFotograma(muestra, epoca, instanceId!, runtime, () => ritmo.proyectar(monotonicNow()), leerEventoGrabado));
      }
      catch (error) { grabador.fallar(error); throw error; }
      return;
    }
    hitosCinta.length = 0;
    ultimoCorte = -Infinity; observadorCinta = createTileObserver({ v23: true });
    serialCronica = muestra.eventCounter;
    Atomics.store(grabador.activo.pedirCompleto, 0, 1);
    for (const suceso of muestra.events) if (suceso.tick === muestra.tick && (epocaCinta === 0 || chronicleSerial(suceso.id) === null)) {
      hitosCinta.push(hitoCinta(suceso));
    }
  }
  function recogerCronica(muestra: World) {
    const diario = muestra.chronicleJournal;
    while (serialCronica < muestra.eventCounter) {
      const serial = ++serialCronica;
      // En un paso que guardó, Store ya pasó los nuevos sucesos del diario al archivo.
      const suceso = diario?.pending[serial - diario.committedThrough - 1];
      const evento = suceso ?? leerEventoGrabado(serial);
      if (!evento) throw new Error(`Falta el suceso ${serial} de la crónica.`);
      hitosCinta.push(hitoCinta(evento));
    }
  }
  /** Envía serie o corte al hilo `carta-tape`. La cinta binaria ya viaja en las ranuras del motor. */
  function grabarCinta(forzar = false): void {
    const enlace = grabador?.activo;
    if (!grabador || !enlace || failed || aMedioPaso || !baseDemografia) return;
    // Las ranuras ya traen la serie del corte, calculada con la química real de sus dueños.
    if (binario) return;
    const tick = motor ? tickMotor : world.tick;
    const completo = ultimoCorte < 0;
    const punto = ultimoPuntoSerie < 0 || tick > ultimoPuntoSerie && tick % CINTA.seriePaso === 0;
    const corta = !binario && tick > ultimoCorte && (forzar || completo || Atomics.load(enlace.creditos, 0) > 0
      && tick - ultimoCorte >= Atomics.load(enlace.cadencia, 0));
    if (!punto && !corta) return;
    try {
      const muestra = mundoParaEmision(true);
      if (!binario) recogerCronica(muestra);
      const serie = serieDeCinta(muestra, baseDemografia, simHz);
      if (punto) {
        grabador.enviar({ type: 'serie', epoca, punto: { t: tick, ...serie } });
        ultimoPuntoSerie = tick;
      }
      if (corta) {
        const { chunks, changed } = observadorCinta!.scan(muestra);
        const tiles: Tile[] = [];
        if (completo) for (const chunk of chunks.values()) for (const tile of chunk) tiles.push(tile);
        const corte: Corte = { seq: ++seqCinta, epoca, t: tick, vista: projectTapeFrame(muestra, runtime, instanceId, tiles),
          tilesCambiadas: completo ? 'todas' : changed, hitos: hitosCinta.splice(0), catalogo: [], hz: simHz, serie };
        Atomics.sub(enlace.creditos, 0, 1);
        Atomics.add(enlace.entregados, 0, 1n);
        grabador.enviar({ type: 'corte', corte });
        Atomics.store(enlace.pedirCompleto, 0, 0);
        ultimoCorte = tick;
      }
    } catch (error) { grabador.fallar(error); }
  }
  /** Fuerza el último corte de la cinta de texto, si el mundo está entero, y cierra el escritor. */
  async function cerrarCinta() {
    if (!grabador) return;
    if (!binario && !aMedioPaso && !failed) {
      await grabador.flush().catch(() => undefined);
      grabarCinta(true);
    }
    await grabador.cerrar();
  }
  prepararCinta();
  grabarCinta();
  const lectores = directorioCinta && !options.onEstadoCinta ? new LectoresCinta({ directorio: directorioCinta, mundo: store.path,
    topeBytes: options.tapeTopeBytes ?? CINTA.topeBytes, observerOnly, turbo, perfilGrabacion: perfilEscritorHilo() }) : undefined;
  const cintaDirecta: ServicioCinta | undefined = lectores && {
    directorio: directorioCinta!,
    estado: () => grabador!.estado,
    leer: (peticion, gzip, senal) => lectores.leer(peticion, { gzip, estado: grabador!.estado, instancia: instanceId,
      fondo: { seed: world.seed, cuencas: paramsOf(world).agua.cuencas } }, senal),
  };
  const servicioCinta = () => gateway ? gateway.cinta : cintaDirecta;
  let colaMarcadores: ColaMarcadores | undefined;
  /** V33: la meta sin serie (los 400 puntos son lo que pesa: 11 KB gzip), compartida por el HTML de arranque y por el aviso
   * `cintaCabeza` a los sockets. Una sola lectura a la vez en los hilos lectores; `GET /` nunca espera más de `esperaMs`. */
  let metaLigera: { meta: CintaMeta; en: number } | null = null;
  let metaLigeraEnVuelo: Promise<CintaMeta | null> | null = null;
  const METAS_LIGERA_FRESCA_MS = 1000, METAS_LIGERA_VIEJA_MS = 30_000;
  /** Lee la meta de cinta sin serie. Las llamadas coincidentes comparten la misma lectura. */
  function refrescarMetaLigera(): Promise<CintaMeta | null> {
    const cinta = servicioCinta();
    if (!cinta) return Promise.resolve(null);
    return metaLigeraEnVuelo ??= (async () => {
      try {
        // `sinSerie`: el lector no lee ni decima la tabla `serie` (sus ≤ 400 puntos no viajan en el HTML de arranque).
        const r = await cinta.leer({ tipo: 'meta', sinSerie: true }, false);
        const meta = JSON.parse((r.gzip ? gunzipSync(r.cuerpo) : r.cuerpo).toString('utf8')) as CintaMeta;
        meta.serie = [];
        metaLigera = { meta, en: Date.now() };
        return meta;
      } catch { return null; }
      finally { metaLigeraEnVuelo = null; }
    })();
  }
  /** Meta ligera del HTML: la fresca, o la última de menos de 30 s si la lectura no llega a tiempo. */
  async function metaParaArranque(esperaMs: number): Promise<CintaMeta | null> {
    if (metaLigera && Date.now() - metaLigera.en < METAS_LIGERA_FRESCA_MS) return metaLigera.meta;
    const nueva = await conTiempo(refrescarMetaLigera(), esperaMs);
    if (nueva) return nueva;
    return metaLigera && Date.now() - metaLigera.en < METAS_LIGERA_VIEJA_MS ? metaLigera.meta : null;
  }
  /** Dónde mira la cámara al abrir: la persona `S` (como el paisaje) o el centro de la vista. Sin vista, sin foco. */
  let focoCache: { foco: { x: number; y: number } | null; en: number } | null = null;
  function focoInicial(): { x: number; y: number } | null {
    if (focoCache && Date.now() - focoCache.en < 10_000) return focoCache.foco;
    let foco: { x: number; y: number } | null = null;
    try {
      const vista = gateway ? gateway.view() : ultimaVista;
      if (vista) {
        const persona = vista.people.find(p => p.role === 'S') ?? vista.people[0];
        const x = persona ? persona.x + 0.5 : (vista.originX ?? 0) + vista.width / 2, y = persona ? persona.y + 0.5 : (vista.originY ?? 0) + vista.height / 2;
        if (Number.isFinite(x) && Number.isFinite(y)) foco = { x: Math.floor(x), y: Math.floor(y) };
      }
    } catch { foco = null; }
    focoCache = { foco, en: Date.now() };
    return foco;
  }
  /** Lo mismo que responde `/api/session`. */
  function estadoDeSesion(hash: string | null) {
    return { authenticated: !!hash && sessions.sessionValid(hash),
      ...(observerOnly ? { observerOnly: true } : {}), ...(agencyEnabled ? { agencyEnabled: true } : {}), ...(servicioCinta() ? { tapeEnabled: true } : {}),
      ...((gateway?.turbo ?? turbo) ? { turbo: true } : {}) };
  }
  /** `#atlas-bootstrap`: sesión, foco, meta ligera y marcadores del perfil. Con `script-src 'self'` no hay script en línea:
   * viaja como dato JSON. Nada de aquí bloquea `GET /` más de unas decenas de ms. */
  async function bootstrapDeIndice(req: IncomingMessage): Promise<Record<string, unknown>> {
    const session = estadoDeSesion(sessionHash(req));
    const boot: Record<string, unknown> = { session };
    // Quien aún no entró va a entrar: la lectura de la meta (que arranca el hilo lector en frío) se adelanta mientras escribe la clave.
    if (!session.authenticated) { if (session.tapeEnabled && (!metaLigera || Date.now() - metaLigera.en >= METAS_LIGERA_FRESCA_MS)) void refrescarMetaLigera(); return boot; }
    const foco = focoInicial();
    if (foco) boot.foco = foco;
    // La instancia del mundo servido: una cámara guardada de otra instancia no vale para este mapa.
    let instancia = instanceId;
    if (!instancia) { try { instancia = (gateway ? gateway.view() : ultimaVista)?.instanceId; } catch { instancia = undefined; } }
    if (instancia) boot.instanceId = instancia;
    if (!session.tapeEnabled) return boot;
    const perfil = perfilDeCookie(req), directorio = servicioCinta()?.directorio;
    const [meta, marcadores] = await Promise.all([
      metaParaArranque(80),
      perfil && directorio ? conTiempo((colaMarcadores ??= new ColaMarcadores(directorio)).leer(perfil), 50) : Promise.resolve(null),
    ]);
    if (meta) boot.meta = meta;
    if (marcadores) boot.marcadores = marcadores;
    return boot;
  }
  /** `GET /`: el HTML lleva el bootstrap privado de la sesión, así que ni un proxy ni el navegador lo guardan. */
  async function servirIndice(req: IncomingMessage, res: ServerResponse, content: Estatico, mime: string): Promise<void> {
    const html = content.raw.toString('utf8');
    const corte = html.indexOf('</head>');
    const etiqueta = `<script type="application/json" id="atlas-bootstrap">${jsonSeguroParaHtml(await bootstrapDeIndice(req))}</script>`;
    const cuerpo = Buffer.from(corte < 0 ? html : html.slice(0, corte) + etiqueta + html.slice(corte));
    const cabeceras = { 'Content-Type': mime, 'Cache-Control': 'private, no-store', Vary: 'Cookie, Accept-Encoding' };
    if (aceptaGzip(req) && cuerpo.length > 512) {
      const comprimido = await gzipAsync(cuerpo, { level: 6 });
      res.writeHead(200, { ...cabeceras, 'Content-Encoding': 'gzip', 'Content-Length': comprimido.length });
      res.end(req.method === 'HEAD' ? undefined : comprimido);
    } else {
      res.writeHead(200, { ...cabeceras, 'Content-Length': cuerpo.length });
      res.end(req.method === 'HEAD' ? undefined : cuerpo);
    }
  }
  const reservaVieja = () => world.tick - Math.max(ultimaVista?.tick ?? 0, intentoReserva) >= VISTA_RESERVA_PASOS;
  /** Consultas de solo lectura sobre `world` (biografías, recetas): nunca sobre un mundo a medio paso. */
  function mundoConsultable(): World {
    if (aMedioPaso) throw new HttpError(503, 'El mundo está en pausa: un paso falló a medias y no se puede consultar.');
    return mundoParaEmision();
  }
  /** Biografía de un habitante. Con motor la pide al dueño, con el cupo de `ConsultasDetalle`. */
  async function detallePersona(id: string): Promise<PersonDetail | null> {
    if (gateway) return gateway.person(id);
    const mundo = mundoConsultable();
    if (stopped || failed) throw new HttpError(503, 'El mundo está en pausa.');
    if (!motor) return enriquecerPersona(mundo, id) ?? null;
    const uid = mundo.people.find(persona => persona.id === id)?.uid;
    if (uid === undefined) return null;
    const epocaConsulta = epoca;
    const persona = await consultasDetalle.pedir(uid, epocaConsulta, () => motor.detalle(uid));
    return epocaConsulta === epoca && persona
      ? leerDuranteGuardado(() => enriquecerPersona(mundoConsultable(), id, persona) ?? null) : null;
  }
  /** V24 direct mode (no gateway): minimap, directory and whispers read the live `world` between steps,
   * rebuilt at most once per simulated tick (the same object is served while the tick does not move). */
  const atlas = new MinimapAtlas(), atlasBuilder = new WorldMapCache();
  let atlasObserver: ReturnType<typeof createTileObserver> | undefined;
  let mapaDirecto: { tick: number; version: number; value: WorldMapResponse } | undefined;
  let directorioDirecto: { tick: number; value: WorldDirectoryResponse } | undefined;
  let susurrosDirectos: { tick: number; count: number; value: WhispersResponse } | undefined;
  /** Minimapa del terreno descubierto, rehecho como mucho una vez por tick. */
  function worldmapDirecto(): WorldMapResponse {
    const mundo = mundoConsultable();
    if (mapaDirecto?.tick !== mundo.tick) {
      // Every chunk the scan reports as changed is re-encoded now: a change is reported only once.
      const observado = binario ? undefined : (atlasObserver ??= createTileObserver()).scan(mundo);
      const chunks = observado?.chunks ?? teselasParaEmision(mundo);
      const dirty = observado?.dirty ?? chunks.keys();
      for (const key of dirty) {
        const comma = key.indexOf(',');
        atlas.setActive(key, encodeChunkMinimapCells(chunks.get(key)!, Number(key.slice(0, comma)), Number(key.slice(comma + 1))));
      }
      atlas.retainActive(chunks.keys());
      for (const chunk of mundo.retiredChunks) atlas.addKnown(chunk);
    }
    atlas.fillFromArchive(store, mundo.tick);
    if (mapaDirecto?.tick === mundo.tick && mapaDirecto.version === atlas.version) return mapaDirecto.value;
    const value = atlasBuilder.buildResponse({ tick: mundo.tick, day: Math.floor(mundo.tick / TICKS_PER_DAY) + 1,
      discoveredChunks: mundo.discoveredChunks, activeChunks: Object.keys(mundo.chunks).length, chunks: atlas.chunks(),
      // Read-only inputs: the response copies only ids, names, rounded positions and counts.
      people: mundo.people, communities: mundo.communities, animals: mundo.animals, whispers: mundo.whispers });
    mapaDirecto = { tick: mundo.tick, version: atlas.version, value };
    return value;
  }
  /** Directorio global del mundo, rehecho como mucho una vez por tick. */
  function directorioDirectoFn(): WorldDirectoryResponse {
    const mundo = mundoConsultable();
    if (directorioDirecto?.tick !== mundo.tick) directorioDirecto = {
      tick: mundo.tick, value: buildWorldDirectory(binario ? vistaParaEmision(mundo, context) : projectMirrorWorld(mundo, undefined, context)),
    };
    return directorioDirecto.value;
  }
  /** Mensajes Divinos visibles; se rehacen si cambia el tick o la cantidad. */
  function susurrosDirectosFn(): WhispersResponse {
    const mundo = mundoConsultable();
    const count = mundo.whispers?.length ?? 0;
    if (susurrosDirectos?.tick !== mundo.tick || susurrosDirectos.count !== count)
      susurrosDirectos = { tick: mundo.tick, count, value: { tick: mundo.tick, whispers: (mundo.whispers ?? []).map(whisperView) } };
    return susurrosDirectos.value;
  }
  /**
   * V24 Mensajes Divinos (direct app, and the simulation worker behind the gateway). The message waits for
   * the next step: it enters the world at that step's tick, recorded as a replay change, and the 201 comes
   * only after that step's save committed — with the session checked again inside the save transaction.
   * A crash before the reply loses an unconfirmed message, never a confirmed one.
   */
  function requestWhisper(request: DivineWhisperRequest, hash: string): Promise<DivineWhisper> {
    if (gateway) return gateway.whisper!(request, hash);
    if (!sessions.sessionValid(hash)) throw new HttpError(401, 'La sesión terminó.');
    if (failed || stopped) throw new HttpError(503, 'El mundo está en pausa.');
    if (pendingWhispers.length >= 16) throw new HttpError(429, 'Hay varios mensajes en camino. Espera un momento.');
    // What only the world knows (a living listener, a land destination) fails at once, not a step later.
    try { validateWhisper(mundoConsultable(), request); }
    catch (error) { if (error instanceof HttpError) throw error; throw new HttpError(400, error instanceof Error ? error.message : 'Mensaje divino no válido.'); }
    let resolve!: PendingWhisper['resolve'], reject!: PendingWhisper['reject'];
    const promise = new Promise<DivineWhisper>((yes, no) => { resolve = yes; reject = no; });
    pendingWhispers.push({ request, hash, resolve, reject, promise });
    return promise;
  }
  /** Rechaza los Mensajes Divinos en espera que cumplan `which`. */
  function rejectWhispers(error: HttpError, which: (item: PendingWhisper) => boolean = () => true) {
    for (let i = pendingWhispers.length - 1; i >= 0; i--) {
      const item = pendingWhispers[i]!;
      if (!which(item)) continue;
      pendingWhispers.splice(i, 1); item.promise.catch(() => undefined); item.reject(error);
    }
  }
  /** Exige cookie de sesión vigente. Si falta o caducó, responde 401. */
  function authorized(req: IncomingMessage) {
    const hash = sessionHash(req);
    if (!hash || !sessions.sessionValid(hash)) throw new HttpError(401, 'Entra con la contraseña de la carta.');
    return hash;
  }
  /** Origen permitido para el `Host`. Un host que no está en la lista es 403. */
  function requestOrigin(req: IncomingMessage, errorMessage = 'Host no autorizado.'): string {
    const host = req.headers.host;
    const expected = typeof host === 'string' ? allowedOriginByHost.get(host) : undefined;
    if (!expected) throw new HttpError(403, errorMessage);
    return expected;
  }
  /** El `Origin` tiene que coincidir exactamente con el origen de ese host. */
  function checkOrigin(req: IncomingMessage, expectedOrigin: string) {
    if (req.headers.origin !== expectedOrigin) throw new HttpError(403, 'Origen no autorizado.');
  }
  // Tramos en que el hilo principal estuvo ocupado (pasos y proyecciones fuera de ellos), en reloj
  // real (`relojReal`): nunca `monotonicNow`, que las pruebas inyectan para contar el paso.
  const ocupado: [number, number][] = [];
  let enPaso = false;
  function anotarOcupado(desde: number) { ocupado.push([desde, relojReal()]); if (ocupado.length > 256) ocupado.shift(); }
  function ocupadoEntre(desde: number, hasta: number) {
    let total = 0;
    for (const [a, b] of ocupado) total += Math.max(0, Math.min(b, hasta) - Math.max(a, desde));
    return total;
  }
  /** Solicitudes HTTP con la respuesta sin terminar (incluida la lectura de su cuerpo). */
  let solicitudesEnCurso = 0;
  /** Gracia breve tras servir un recurso de arranque de página (`/`, activos, `/api/session`, `/api/world`,
   * login 200): el navegador encadena esas 5 peticiones con 5–30 ms de parseo entre ellas; sin esta ventana,
   * con pasos largos (> tickMs) cada recurso tropezaba con otro paso entero. Acotada por `TOPE_CARGA_MS` por
   * paso y desarmada en cuanto se abre el WebSocket. */
  const GRACIA_CARGA_MS = 80;
  const TOPE_CARGA_MS = 250;
  let graciaCargaHasta = 0;
  let limiteCargaHasta = 0;
  function armarGraciaCarga() { graciaCargaHasta = relojReal() + GRACIA_CARGA_MS; }
  /** Conexiones aceptadas que aún no trajeron su primera solicitud (o su `upgrade`): libuv acepta en una vuelta
   * del bucle y lee en la siguiente, así que entre las dos todavía no hay solicitud que contar. Una que nunca
   * habla la cierra `headersTimeout`; mientras tanto el planificador cede, como mucho `tickMs` por paso. */
  const conexionesNuevas = new Set<Duplex>();
  /** Queda E/S que necesita al hilo principal: una conexión o una solicitud HTTP sin responder del todo, o un
   * socket WS con bytes sin entregar al kernel (`bufferedAmount` cuenta lo que `ws` aún está comprimiendo). Lo
   * que `ws` está inflando no se ve: lo cubre `VUELTAS_CON_CLIENTES_WS`. */
  function ioEnCurso(): boolean {
    if (solicitudesEnCurso > 0 || conexionesNuevas.size > 0) return true;
    for (const socket of clients.keys()) if (socket.bufferedAmount > 0) return true;
    return false;
  }
  /** Único envío: anota la hora para el latido. Lo pequeño no se comprime salvo `perMessageDeflate: true`. */
  function emitir(socket: WebSocket, text: string, compress: boolean) {
    socket.send(text, { compress: compress || compresion === 'siempre' });
    const client = clients.get(socket); if (client) client.lastSentAt = Date.now();
  }
  /** Corte de seguridad ante un par que no lee: más de 2 MiB retenidos por `ws` además del `state`
   * en vuelo (con acuse, uno como mucho; sin acuse, ninguno cuenta: la regla de siempre). */
  function saturado(socket: WebSocket): boolean {
    return socket.bufferedAmount > 2 * 1024 * 1024 + (clients.get(socket)?.flujo?.enVuelo?.bytes ?? 0);
  }
  /** Entrega un mensaje. Un `state` pasa por la contrapresión; un par que retiene de más se corta. */
  function send(socket: WebSocket, message: ServerMessage) {
    if (socket.readyState !== WebSocket.OPEN) return;
    if (saturado(socket)) { socket.terminate(); return; }
    if (message.type === 'state') { sendState(socket, message.world); return; }
    emitir(socket, JSON.stringify(message), false);
  }
  /** Un `state` hacia `socket`.
   *
   * Sin acuse (cliente anterior): lo de siempre — se descarta si `ws` retiene más de 256 KiB. Esa
   * regla no ve el búfer de envío del kernel (hasta 4 MiB) ni los del VPS: por un enlace más lento
   * que la demanda el retraso crecía hasta 10–30 s y el latido de 20 s acababa cortando.
   *
   * Con acuse: nunca más de un `state` en vuelo. Si el anterior aún no llegó, se apunta que hay uno
   * más reciente y se manda al llegar su acuse (`liberar`): el ritmo lo pone lo que el enlace de ESE
   * cliente drena y lo que recibe siempre es el mundo más reciente. `forzar` salta la espera: solo
   * para el aviso terminal de pausa, tras el cual no habrá más difusiones. */
  function sendState(socket: WebSocket, world: WorldView, forzar = false) {
    if (socket.readyState !== WebSocket.OPEN) return;
    if (saturado(socket)) { socket.terminate(); return; }
    const flujo = clients.get(socket)?.flujo;
    if (!flujo) {
      if (socket.bufferedAmount > 256 * 1024) return;
      emitir(socket, JSON.stringify({ type: 'state', world } satisfies ServerMessage), false);
      return;
    }
    if (flujo.enVuelo && !forzar) { flujo.pendiente = true; flujo.aplazados++; return; }
    const text = JSON.stringify({ type: 'state', world } satisfies ServerMessage);
    // Solo si el par negoció permessage-deflate: si no (un proxy que quita la cabecera), `ws` manda
    // en claro y el trozo debe ser el de texto plano para seguir rearmando el silencio a tiempo.
    const compress = compresion !== 'nunca' && flujo.comprimir && deflateNegociado(socket);
    const trozo = compress ? TROZO_WS_COMPRIMIDO : TROZO_WS;
    if (text.length <= trozo) emitir(socket, text, compress);
    else {
      // Todos los trozos se encolan en este mismo turno: ningún otro mensaje puede colarse entre ellos.
      const partes = trocear(text, trozo);
      emitir(socket, JSON.stringify({ type: 'trozos', partes: partes.length } satisfies ServerMessage), false);
      for (const parte of partes) emitir(socket, parte, compress);
    }
    flujo.enVuelo = { sequence: world.sequence, sentAt: relojReal(), bytes: Buffer.byteLength(text) };
    flujo.pendiente = false; flujo.enviados++;
  }
  /** Llegó el acuse del `state` en vuelo: si mientras tanto hubo difusión o cámara nueva, se manda
   * ya el mundo de ahora (uno solo, por muchas difusiones que se hayan saltado). */
  function liberar(socket: WebSocket, flujo: Flujo) {
    const enVuelo = flujo.enVuelo!, ahora = relojReal();
    flujo.enVuelo = null; flujo.acuses++;
    flujo.ultimoAcuseMs = ahora - enVuelo.sentAt;
    flujo.ultimoEnlaceMs = Math.max(0, flujo.ultimoAcuseMs - ocupadoEntre(enVuelo.sentAt, ahora));
    // Solo un `state` grande dice algo del enlace; uno pequeño va y vuelve rápido por cualquiera.
    if (compresion === 'flujo' && enVuelo.bytes >= TROZO_WS) {
      if (flujo.comprimir) {
        flujo.rapidos = flujo.ultimoEnlaceMs < ENLACE_RAPIDO_MS ? flujo.rapidos + 1 : 0;
        if (flujo.rapidos >= 3) { flujo.comprimir = false; flujo.lentos = 0; }
      } else {
        flujo.lentos = flujo.ultimoEnlaceMs > ENLACE_LENTO_MS ? flujo.lentos + 1 : 0;
        if (flujo.lentos >= 2) { flujo.comprimir = true; flujo.rapidos = 0; }
      }
    }
    if (flujo.pendiente) sendView(socket);
  }
  /** Difunde la vista a los visores con sesión vigente, respetando su cadencia. */
  function broadcast() {
    const now = Date.now();
    for (const [socket, client] of clients) {
      if (!sessions.sessionValid(client.hash)) { socket.close(4001, 'La sesión terminó.'); continue; }
      // Un cliente suscrito con `intervaloMs` no recibe empujes más seguido que eso.
      if (client.subscribeMs && now - client.lastBroadcastAt < client.subscribeMs) continue;
      if (gateway?.espejoEspaciado && client.esperaSuscripcion) continue;
      sendView(socket);
    }
  }
  /** Avisa a la pasarela cuántos sockets hay y cuántos no piden espejo. */
  function notificarClientesWs() {
    if (!gateway?.onClientesWs) return;
    let sinDemanda = 0;
    for (const client of clients.values()) {
      if (client.esperaSuscripcion || client.subscribeMs === INTERVALO_WS_CINTA_MS) sinDemanda++;
    }
    gateway.onClientesWs(clients.size, sinDemanda);
  }
  /** Proyecta la cámara del socket y manda `state` o un delta. Un fallo de lectura no toca la simulación. */
  function sendView(socket: WebSocket) {
    const client = clients.get(socket); if (!client) return;
    // Con un `state` en vuelo no se proyecta: se proyectará el mundo de cuando llegue el acuse.
    if (client.flujo?.enVuelo) { client.flujo.pendiente = true; client.flujo.aplazados++; return; }
    const desde = relojReal();
    try {
      const projected = view(client.viewport);
      client.lastView = projected;
      client.lastBroadcastAt = Date.now();
      // Con `red.deltas=false` (por defecto) el camino es el de siempre: un `state` completo.
      if (!(gateway ? gateway.deltas : paramsOf(world).red.deltas)) { send(socket, { type: 'state', world: projected }); return; }
      if (!client.delta) client.delta = { prev: null, buffer: [], ackedSequence: -1, needFull: true, viewportKey: '' };
      const deltaState = client.delta;
      const viewportKey = client.viewport ? `${client.viewport.x},${client.viewport.y},${client.viewport.width},${client.viewport.height}` : '';
      if (viewportKey !== deltaState.viewportKey) { deltaState.viewportKey = viewportKey; deltaState.needFull = true; deltaState.prev = null; }
      if (deltaState.needFull || !deltaState.prev) {
        // `state` completo acotado al viewport: solo con el socket drenado o dentro del límite seguro.
        if (socket.bufferedAmount > 256 * 1024) { if (client.flujo) client.flujo.pendiente = true; return; }
        send(socket, { type: 'state', world: projected });
        if (socket.readyState === WebSocket.OPEN) {
          deltaState.prev = projected; deltaState.buffer = [projected]; deltaState.needFull = false;
        }
        return;
      }
      const delta = computeStateDelta(deltaState.prev, projected);
      const text = JSON.stringify(delta);
      if (client.flujo) {
        // Misma política adaptativa que `sendState`: un delta pequeño (< 2 KiB) nunca paga deflate, y uno
        // grande (tick ecológico, ciudad densa) se comprime si el enlace es lento y se trocea si hace falta.
        const flujo = client.flujo;
        const compress = compresion !== 'nunca' && flujo.comprimir && deflateNegociado(socket) && text.length > DELTA_MIN_COMPRIMIDO;
        const trozo = compress ? TROZO_WS_COMPRIMIDO : TROZO_WS;
        if (text.length <= trozo) emitir(socket, text, compress);
        else {
          const partes = trocear(text, trozo);
          emitir(socket, JSON.stringify({ type: 'trozos', partes: partes.length } satisfies ServerMessage), false);
          for (const parte of partes) emitir(socket, parte, compress);
        }
        flujo.enVuelo = { sequence: delta.sequence, sentAt: relojReal(), bytes: Buffer.byteLength(text) };
        flujo.pendiente = false; flujo.enviados++;
      } else {
        if (socket.bufferedAmount > 256 * 1024) return;
        emitir(socket, text, false);
      }
      deltaState.prev = projected;
      deltaState.buffer.push(projected); if (deltaState.buffer.length > 8) deltaState.buffer.shift();
    } catch (error) {
      // A camera read is not a simulation transaction. Never retry the failing archive in a fallback.
      // `HttpError`: un mundo a medio paso sin vista anterior (ver `view`), no una región ilegible.
      const message = error instanceof HttpError ? error.message
        : 'No se pudo leer esa región guardada. Elige otra zona; su estado se conserva para recuperación.';
      send(socket, { type: 'error', message });
    } finally { if (!enPaso) anotarOcupado(desde); }
  }
  /** Acepta un gesto para el próximo paso, o devuelve el resultado ya guardado con el mismo id. */
  function requestGesture(gesture: Gesture, hash: string): Promise<GestureResult> {
    if (bloqueaOrdenes && esOrdenDirecta(gesture)) throw new HttpError(410, MENSAJE_MODO_OBSERVADOR);
    if (gateway) return gateway.gesture(gesture, hash);
    if (!sessions.sessionValid(hash)) throw new HttpError(401, 'La sesión terminó.');
    let saved: GestureResult | null;
    try { saved = store.result(gesture); }
    catch (error) { if (error instanceof GestureConflict) throw new HttpError(409, error.message); throw error; }
    if (saved) return Promise.resolve(saved);
    if (failed || stopped) throw new HttpError(503, 'El mundo está en pausa. Este gesto sigue sin confirmación.');
    const existing = pending.get(gesture.id);
    if (existing) {
      if (fingerprint(existing.gesture) !== fingerprint(gesture)) throw new HttpError(409, 'Ese identificador ya se usó para otro gesto.');
      return existing.promise;
    }
    rate(gestureAttempts, hash, 64, 10_000);
    if (pending.size >= 32) throw new HttpError(429, 'Hay varios gestos en camino. Espera un momento.');
    let resolve!: Pending['resolve'], reject!: Pending['reject'];
    const promise = new Promise<GestureResult>((yes, no) => { resolve = yes; reject = no; });
    pending.set(gesture.id, { gesture, hash, resolve, reject, promise });
    return promise;
  }
  /** Avanza un paso. Si hay guardado solapado que no puede adelantarse, espera su acuse. */
  function stepOnce() {
    if (pasoEnCurso) return pasoEnCurso;
    const desde = relojReal();
    if (gateway) throw new Error('Read-only gateway cannot advance the simulation.');
    const vuelo = guardadoEnVuelo;
    if (vuelo && (vuelo.recuperacion || pending.size > 0 || pendingWhispers.length > 0
      || tickMotor - vuelo.tick >= maxTicksSolapados
      || (tickMotor + 1) % paramsOf(world).persistencia.cadaTicks === 0)) {
      const barrera: Promise<void> = vuelo.fin.then(() => {
        pasoEnCurso = undefined;
        if (!stopped && !failed) return stepOnce();
        return undefined;
      });
      pasoEnCurso = barrera;
      return barrera;
    }
    // A saturated recorder yields this event-loop turn without advancing or dropping a tick.
    if (options.beforeStep?.() === false) return;
    const avance = avanzar();
    enPaso = true;
    let tramo;
    try { tramo = avance.next(); } finally { enPaso = false; anotarOcupado(desde); }
    if (tramo.done) { acabarPaso(); return; }
    pasoEnCurso = seguirTrasPausa(tramo.value).finally(() => {
      pasoEnCurso = undefined;
      if (!reaperturaCintaPendiente || stopped) return;
      reaperturaCintaPendiente = false;
      // Si aún sigue un `guardadoEnVuelo`, `prepararCinta()` vuelve a omitirse sin error y el siguiente `acabarPaso()` la reintenta.
      try { prepararCinta(); leerDuranteGuardado(grabarCinta); }
      catch (error) { recuperarPaso(error, false, tickMotor); }
    });
    return pasoEnCurso;

    function seguirTrasPausa(pausa: Promise<GuardadoConfirmado | ResultadoAutorizacionTicket | undefined>): Promise<void> {
      return pausa.then(acuse => reanudar(() => avance.next(acuse)), error => reanudar(() => avance.throw(error)));
    }
    function reanudar(continuar: () => ReturnType<typeof avance.next>): void | Promise<void> {
      const desde = relojReal();
      enPaso = true;
      let tramo;
      try { tramo = continuar(); } finally { enPaso = false; anotarOcupado(desde); }
      if (!tramo.done) return seguirTrasPausa(tramo.value);
      acabarPaso();
    }
  }
  /** Cierra el paso: reabre la cinta si quedó pendiente, graba y avisa `afterStep`. */
  function acabarPaso() {
    if (guardadoEnVuelo?.recuperacion) return;
    try {
      prepararCinta();
      leerDuranteGuardado(grabarCinta);
      options.afterStep?.(simHz);
    } catch (error) {
      if (!motor) throw error;
      recuperarPaso(error, false, tickMotor);
    }
  }
  /** Un paso: aplica entradas, simula y, si toca, guarda. Un fallo se deshace o se recarga. */
  function* avanzar(): Generator<
    Promise<GuardadoConfirmado | ResultadoAutorizacionTicket | undefined>,
    void,
    GuardadoConfirmado | ResultadoAutorizacionTicket | undefined
  > {
    susurrosEnUltimoPaso = false;
    if (failed || stopped) return;
    const stepStarted = monotonicNow();
    let saveMs = guardadoEnHilo ? undefined : 0;
    const batch = [...pending.values()];
    const valid: Pending[] = [];
    /** Tick que este paso intenta alcanzar: el que cuenta `recuperarPaso` si falla. */
    const tickObjetivo = (motor ? tickMotor : world.tick) + 1;
    // Sin clon, el paso corre sobre el mundo vigente y la atomicidad la sostiene el punto de restauración.
    let punto: PuntoDeRestauracion | null = null;
    // El paso corre sobre el mundo vigente sin nada con que deshacerlo. Mientras siga en
    // `true`, un fallo deja `world` a medio paso (ver el `catch`).
    let sinReserva = false;
    /** El paso ya es el mundo vigente (y durable si tocaba guardar): un fallo posterior no lo deshace. */
    let confirmado = false;
    /** El fallo vino del propio `store.save`: seguir simulando sin guardar no se recupera aquí. */
    let guardando = false;
    try {
      for (const [socket, client] of clients) if (!sessions.sessionValid(client.hash)) socket.close(4001, 'La sesión terminó.');
      for (const item of batch) {
        if (sessions.sessionValid(item.hash)) valid.push(item);
        else { item.reject(new HttpError(401, 'La sesión terminó antes de aplicar el gesto.')); pending.delete(item.gesture.id); }
      }
      rejectWhispers(new HttpError(401, 'La sesión terminó antes de dejar el mensaje.'), item => !sessions.sessionValid(item.hash));
      const whisperBatch = pendingWhispers.slice();
      // A Mensaje Divino is a host input like a gesture: its step keeps an undo and saves at once.
      const conEntradas = valid.length > 0 || whisperBatch.length > 0;
      const cloneStarted = monotonicNow();
      // La reserva sirve para deshacer el paso y seguir: `SessionRevoked` se reintenta tal cual,
      // un fallo de paso deshecho (o recargado, sin reserva) sigue vía `recuperarPaso`, y solo un
      // fallo del propio guardado pausa el mundo (`failed`, ver el `catch`).
      // · `motor.clonPorPaso=true` (por defecto): con gestos se simula sobre un clon y el mundo
      //   vigente no se toca hasta que el guardado confirma; sin gestos se simula en el sitio y un
      //   fallo deja el mundo a medio paso hasta recargar el guardado.
      // · `false`: punto de restauración en todo paso y simulación sobre el mundo vigente.
      // `cloneMs` mide lo que costó reservar la vuelta atrás (0 sin reserva).
      // V21: turbo and observer-only steps never copy the world (`clonPorPaso` off). A step with gestures
      // still keeps its undo (`SessionRevoked`) with a restoration point; one without runs in place.
      const sinClon = turbo || observerOnly;
      const clonar = !motor && !sinClon && paramsOf(world).motor.clonPorPaso;
      if (motor) sinReserva = true;
      else if (sinClon) { if (conEntradas) punto = puntoDeRestauracion(world); else sinReserva = true; }
      else if (!clonar) punto = puntoDeRestauracion(world);
      else sinReserva = !conEntradas;
      const antesDeSusurros = whisperBatch.length && motor ? motor.instantanea() : null;
      const draft = antesDeSusurros?.world ?? (clonar && !sinReserva ? cloneWorld(world, context) : world);
      const cloneMs = monotonicNow() - cloneStarted;
      // V24: queued Mensajes Divinos enter the world at this step's tick, before it is simulated. The whole
      // `whispers` list is recorded as a replay change at that tick (`persistencia.paginasSucias`), so a
      // replayed save rebuilds exactly this world. A message the world rejects (its listener died, the
      // destination is water) is answered 400 and never touches the world.
      const susurrosAplicados: { item: PendingWhisper; whisper: DivineWhisper }[] = [];
      const cambios: SnapshotReplayChange[] = [...cambiosPendientes];
      for (const item of whisperBatch) {
        try { susurrosAplicados.push({ item, whisper: whisperView(submitWhisper(draft, item.request)) }); }
        catch (error) {
          rejectWhispers(new HttpError(400, error instanceof Error ? error.message : 'Mensaje divino no válido.'), other => other === item);
        }
      }
      if (susurrosAplicados.length) {
        if (antesDeSusurros) {
          motor!.cargar(antesDeSusurros, epoca);
          world = draft;
        }
        if (!ley(draft, 'guardadoCompleto')) cambios.push(captureReplayChange(draft, ['whispers']));
      }
      const simulationStarted = monotonicNow();
      // `medicion.fases` empieza vacío en cada paso (nunca se arrastra el del anterior).
      // Reloj propio, **no** `monotonicNow`: perfilar por fase es observabilidad de hardware
      // real, nunca la variable de la que dependen las cuentas exactas de paso con reloj
      // inyectado en pruebas; compartir el contador falso haría que instrumentar sumara
      // ticks fantasma a `simulationMs`/`stepMs`.
      const medicion: FaseMedicion = { clock: () => performance.now(), fases: {} };
      // Ocupación del pool en las barreras ecológicas, sin tocar el mundo:
      // se encadena cualquier `onBarrier` previo del contexto y solo se acumulan ms.
      let paraleloCapturadoMs = 0, barreraCapturadaMs = 0, ocupacionPonderada = 0;
      const ejecucionPrevia = context.ecologyExecution;
      const contextoPaso: typeof context = {
        ...context,
        tileOwnership: worldContext(draft).tileOwnership ?? context.tileOwnership,
        ecologyExecution: { ...ejecucionPrevia,
          onBarrier: evento => { ejecucionPrevia?.onBarrier?.(evento); const d = evento.diagnostics; if (d && d.tiempoParaleloMs > 0) { paraleloCapturadoMs += d.tiempoParaleloMs; barreraCapturadaMs += d.tiempoBarreraMs; ocupacionPonderada += d.ocupacionWorkers * d.tiempoParaleloMs; } } },
      };
      const gestos = valid.map(item => item.gesture);
      const corteEnVuelo = guardadoEnVuelo;
      const pasoMotor = motor && (corteEnVuelo ? store.leerPasoSolapado(() => {
        if (tickMotor === corteEnVuelo.tick) motor.prepararPasoSolapado?.();
        return motor.paso(gestos);
      }) : motor.paso(gestos));
      if (pasoMotor) tickMotor = pasoMotor.tick;
      const results = pasoMotor?.resultados ?? stepWorld(draft, gestos, contextoPaso, medicion);
      const simulationMs = monotonicNow() - simulationStarted;
      if (results.length !== valid.length) throw new Error('Gesture result count mismatch');
      // C3/C12: persistir es una transacción por cadencia, no por tick. Un gesto
      // confirmado nunca espera: obliga a guardar en su propio paso. Lo que se
      // arriesga entre guardados son los pasos de la cadencia, jamás un gesto.
      // Tercera razón para guardar ya, sin esperar la cadencia
      // ni un gesto — los diarios o el catálogo se acercan a su tope de pendientes. Con
      // población grande, esperar `cadaTicks` pasos puede acumular más recibos de los que caben
      // entre guardados (ver `technologyJournalNearCapacity`/`chronicleJournalNearCapacity`); esto
      // es lo que de verdad evita morir, no solo el tope más alto de esos módulos.
      // El gesto (`valid.length > 0`) sigue forzando el guardado en su propio paso,
      // sin tocar esa invariante.
      const tick = pasoMotor?.tick ?? draft.tick;
      let guardado: Instantanea | undefined;
      let acuse: GuardadoConfirmado | undefined;
      const routineSaveDue = tick % paramsOf(draft).persistencia.cadaTicks === 0
        && (ley(draft, 'guardadoCompleto') || !turbo || monotonicNow() - lastWorldSaveAt >= turboSaveIntervalMs);
      const guardarEntradas = valid.length > 0 || susurrosAplicados.length > 0;
      const presionDiarios = !guardarEntradas && diariosPidenGuardar(draft, motor);
      if (guardarEntradas || routineSaveDue || presionDiarios) {
        if (guardadoEnVuelo) {
          // La presión descubierta dentro del paso exige instalar el prefijo anterior antes de escribir.
          const epocaDelPaso = epoca;
          yield guardadoEnVuelo.fin;
          if (failed || epoca !== epocaDelPaso) return;
        }
        const saveStarted = monotonicNow();
        guardando = true;
        let solapado = false;
        if (options.guardadoEnHilo && !guardarEntradas && !presionDiarios) {
          options.onOperacion?.('guardando');
          try {
            const ventana = paramsOf(draft).persistencia.ventanaEventosTicks;
            const requiereMantenimiento = ventana > 0 && tick - ultimoCorteSinSolape >= ventana;
            const habilitarSolape = maxTicksSolapados > 0 && !requiereMantenimiento && store.admiteGuardadoSolapado();
            let captura = motor?.capturarCorteTransferido?.(habilitarSolape);
            if (captura) {
              const { maxTicksSolapados: _adelanto, reusarCabezaInicial, ...opcionesPersistidor } = options.guardadoEnHilo;
              persistidor ??= new PersistidorGuardado({ ...opcionesPersistidor, ...(basePesosCorte && { basePesosCorte: true }),
                path: store.path, ...(reusarCabezaInicial && { probarCabeza: () => store.exportarPruebaCabeza() }) });
              let tokenAutorizacion: string | undefined;
              if (captura.admiteSolape && basePesosCorte) {
                const refs = inspeccionarReferenciasCorte(captura.corte.remoto);
                if (refs.totalRefs > 0) {
                  let autorizado = false;
                  if (!refs.inconsistente && refs.identidad) {
                    const respuesta = (yield persistidor.autorizarTicket(
                      { solicitud: captura.corte.solicitud, epoca: captura.corte.epoca, tick: captura.corte.tick,
                        eventCounter: captura.corte.eventCounter },
                      refs.identidad,
                    )) as ResultadoAutorizacionTicket | undefined;
                    if (respuesta?.autorizado && typeof respuesta.tokenAutorizacion === 'string') {
                      autorizado = true;
                      tokenAutorizacion = respuesta.tokenAutorizacion;
                    }
                  }
                  if (!autorizado) {
                    // Sin ticket seguro: fallback FULL preventivo antes de desprender buffers o avanzar el motor.
                    motor?.publicarBasePesosCorte?.(undefined);
                    const preventiva = motor?.capturarCorteTransferido?.(habilitarSolape, true);
                    if (!preventiva || preventiva.corte.tick !== captura.corte.tick || preventiva.corte.epoca !== captura.corte.epoca
                      || preventiva.corte.eventCounter !== captura.corte.eventCounter) {
                      throw new Error('No se pudo recapturar el corte con pesos completos tras denegar el ticket REF.');
                    }
                    captura = preventiva;
                  }
                }
              }
              if (captura.admiteSolape) {
                try {
                  iniciarGuardadoSolapado(captura, tokenAutorizacion);
                  solapado = true;
                } catch (error) {
                  if (tokenAutorizacion !== undefined) {
                    persistidor.abortarTicket(
                      { solicitud: captura.corte.solicitud, epoca: captura.corte.epoca, tick: captura.corte.tick,
                        eventCounter: captura.corte.eventCounter },
                      tokenAutorizacion,
                    );
                  }
                  throw error;
                }
              } else {
                try {
                  acuse = (yield persistidor.guardar(captura, false, tokenAutorizacion)) as GuardadoConfirmado | undefined;
                } catch (error) {
                  if (tokenAutorizacion !== undefined) {
                    persistidor.abortarTicket(
                      { solicitud: captura.corte.solicitud, epoca: captura.corte.epoca, tick: captura.corte.tick,
                        eventCounter: captura.corte.eventCounter },
                      tokenAutorizacion,
                    );
                  }
                  if (basePesosCorte && error instanceof RechazoBasePesosGuardadoError) {
                    motor?.publicarBasePesosCorte?.(undefined);
                    const reintento = motor?.capturarCorteTransferido?.(false, true);
                    if (!reintento || reintento.corte.tick !== captura.corte.tick || reintento.corte.epoca !== captura.corte.epoca
                      || reintento.corte.eventCounter !== captura.corte.eventCounter) throw error;
                    acuse = (yield persistidor.guardar(reintento, false)) as GuardadoConfirmado | undefined;
                  } else throw error;
                }
                if (!acuse) throw new Error('Falta el acuse del escritor de guardado.');
                anotarGuardadoEnHilo(acuse);
              }
            }
          } finally { if (!solapado) options.onOperacion?.(null); }
        }
        if (!acuse && !solapado) guardado = duranteOperacion('guardando', () => guardarMundo(draft,
          valid.map((item, i) => ({ gesture: item.gesture, result: results[i] })),
          [...valid.map(item => item.hash), ...susurrosAplicados.map(({ item }) => item.hash)], cambios));
        guardando = false; cambiosPendientes.length = 0;
        if (!solapado) saveMs = monotonicNow() - saveStarted;
        if (!acuse && !solapado) {
          lastWorldSaveAt = monotonicNow();
          if (guardadoEnHilo) runtime.ultimoGuardadoMs = ultimoGuardadoMsSalud = saveMs;
        }
      }
      if (!motor) world = draft;
      // Desde aquí el paso es el mundo vigente (y, si tocaba guardar, ya es durable): un fallo en lo
      // que queda (métricas, difusión) pausa el mundo pero no puede deshacerlo, igual que
      // con el clon, donde `world` ya es el borrador. Sin esto la memoria volvería a un tick que el
      // disco ya dejó atrás y los gestos resueltos en este paso quedarían fuera del mundo en memoria.
      // Tampoco lo deja a medio paso: sin reserva, lo que falle desde aquí cae sobre un paso entero.
      punto = null; sinReserva = false; confirmado = true;
      // Confirmado y durable: se responde a gestos y mensajes antes de la telemetría, para que un
      // fallo de esta nunca deje un gesto ya guardado sin respuesta (se reaplicaría al paso siguiente).
      for (let i=0; i<valid.length; i++) { pending.delete(valid[i].gesture.id); valid[i].resolve(results[i]); }
      // Durable now: confirm each Mensaje Divino as it entered the world.
      for (const { item, whisper } of susurrosAplicados) {
        const index = pendingWhispers.indexOf(item);
        if (index >= 0) pendingWhispers.splice(index, 1);
        item.resolve(whisper);
      }
      susurrosEnUltimoPaso = susurrosAplicados.length > 0;
      try { if (acuse) adoptarGuardadoEnHilo(acuse); else adoptarGuardado(guardado); }
      catch (error) { recuperarPaso(error, false, tick); return; }
      const confirmadoEn = monotonicNow();
      runtime.stepMs = confirmadoEn - stepStarted;
      // Ritmo real en reloj de pared, anotado al confirmarse el paso: un paso deshecho nunca cuenta y un
      // guardado lento se ve en su propio tick. Sin dos pasos confirmados no se afirma nada (0).
      simHz = ritmo.registrar(confirmadoEn);
      Object.assign(runtime, { cloneMs, simulationMs, saveMs, tickHz: simHz });
      const medidaMotor = pasoMotor?.medicion;
      if (medidaMotor) {
        const { serialMs, paraleloMs, ocupacionWorkers, tiempoBarreraMs } = medidaMotor;
        runtime.ocupacionWorkers = ocupacionWorkers;
        runtime.tiempoParaleloMs = paraleloMs;
        runtime.tiempoBarreraMs = tiempoBarreraMs;
        const totalMs = serialMs + paraleloMs;
        runtime.fraccionSerialReal = totalMs > 0 ? serialMs / totalMs : undefined;
      }
      if (!conDuenos) muestrear();
      else if (muestreador) {
        const yaReunido = lecturaMotor?.tick === tickMotor && tickMotor !== ultimoTickMuestreado;
        const retroceso = tickMotor < ultimoTickMuestreado;
        // Sin clientes: acredita el tiempo de los pasos saltados y solo reúne con crédito real para una ronda
        // (y al menos cada 5 s de pared con el bucle activo, para no disparar `motor.vista()` en ráfaga).
        const periodoParedCumplido = !bucleActivo || relojReal() - ultimaMuestraParedMs >= 5_000;
        const tocaPeriodica = tickMotor - ultimoTickMuestreado >= 60 && periodoParedCumplido
          && muestreador.quiereMuestra(tickMotor, runtime.stepMs);
        if (yaReunido) muestrear(lecturaMotor!);
        else if (retroceso || tocaPeriodica) muestrear(mundoParaEmision(true));
        else muestreador.acumularPaso(runtime.stepMs);
      }
      runtime.p95StepMs = registrarPaso(runtime.stepMs);
      if (!conDuenos && (tick % CADA_PASOS === 0 || !runtime.natalidad && !ley(world, 'natalidad'))) Object.assign(runtime, resumenVivo(world));
      if (!conDuenos) runtime.activeTiles = world.tiles.length;
      runtime.processRssMiB = process.memoryUsage.rss() / 1048576; runtime.snapshotBytes = store.lastSnapshotBytes;
      // `broadcast` mide su propio tramo porque corre después de que `stepMs` ya cerró
      // (siempre corrió así; instrumentarlo no adelanta ni retrasa el envío ni cambia su cadencia).
      // Reloj real, no `monotonicNow` — mismo motivo que `medicion` arriba.
      const fases = conDuenos ? undefined : Object.assign(fasesEnCero(), medicion.fases, { save: saveMs ?? 0 });
      // Turbo: a step every event-loop turn would project for every viewer at 100–300 Hz; viewers get
      // the live world at most every `TURBO_MIRROR_MS` (the DVR tape keeps every tick).
      const entradas = valid.length > 0 || susurrosEnUltimoPaso;
      const difundir = turbo ? entradas || relojReal() - ultimaDifusionTurbo >= TURBO_MIRROR_MS : tick % 5 === 0 || entradas;
      if (difundir) {
        if (turbo) ultimaDifusionTurbo = relojReal();
        const broadcastStarted = performance.now();
        if (conDuenos) {
          if (clients.size > 0) {
            const lectura = mundoParaEmision(true);
            muestrear(lectura);
            runtime.activeTiles = lectura.tiles.length;
          } else {
            // Sin clientes WS directos (incluido dentro de sim-worker): evita reunir todo el mundo cada 250 ms.
            runtime.activeTiles = (motor?.reparto()?.paginas.length ?? 0) * 256;
          }
        }
        broadcast();
        if (fases) fases.broadcast = performance.now() - broadcastStarted;
      }
      // Con visores, `broadcast` ya la renovó; sin ellos, una proyección cada `VISTA_RESERVA_PASOS` pasos.
      if (!motor && reservaVieja()) renovarReserva();
      ultimoPasoEn = relojReal(); if (fallo && tick > fallo.tick) fallo = null;
      if (!fases) return;
      runtime.fases = fases;
      runtime.fraccionSerial = fraccionSerial(fases);
      runtime.fasesMedidas = !motor;
      // Fracción real y ocupación. `fraccionSerial` conserva la lectura por diseño de fases
      // (compatibilidad con perfil-fases/lab); la real vale 1 sin workers ni GPU y, con
      // tramo paralelo, es el tiempo fuera de ese tramo sobre el total de fases del paso.
      const motorAnterior = paramsOf(world).motor;
      const hayGpu = !motor && motorAnterior.gpu.length > 0, hayParalelo = !motor && (motorAnterior.hilos > 1 || hayGpu);
      const totalFases = FASE_NOMBRES.reduce((suma, nombre) => suma + fases[nombre], 0);
      // Solo un despacho real (o la pared GPU, sin diagnósticos de pool) actualiza el trío
      // paralelo/barrera/ocupación; entre ticks ecológicos se conserva el último despacho.
      const paraleloPasoMs = paraleloCapturadoMs > 0 ? paraleloCapturadoMs : hayGpu ? fases.ecologia + fases.kernel : 0;
      if (!hayParalelo) { runtime.fraccionSerialReal = 1; runtime.ocupacionWorkers = 0; runtime.tiempoParaleloMs = 0; runtime.tiempoBarreraMs = 0; }
      else {
        runtime.fraccionSerialReal = calcularFraccionSerialReal(Math.max(0, totalFases - paraleloPasoMs), paraleloPasoMs, motorAnterior.hilos, motorAnterior.gpu.length);
        if (paraleloCapturadoMs > 0) { runtime.ocupacionWorkers = Math.max(0, Math.min(1, ocupacionPonderada / paraleloCapturadoMs)); runtime.tiempoParaleloMs = paraleloCapturadoMs; runtime.tiempoBarreraMs = barreraCapturadaMs; }
        else if (hayGpu && paraleloPasoMs > 0) { runtime.tiempoParaleloMs = paraleloPasoMs; runtime.tiempoBarreraMs = 0; }
      }
    } catch (error) {
      // Deshacer va primero, y vale para las dos salidas. Sin clon, llegar aquí con punto
      // significa que el mundo vigente está a medio paso; un mundo que no se pudo deshacer ya no
      // puede seguir avanzando aunque el error fuera recuperable.
      // Sin reserva no hay nada que restaurar: el mundo se queda a medio paso.
      let restaurado = !sinReserva;
      if (punto) { try { punto.restaurar(); } catch { restaurado = false; } }
      if (motor && error instanceof SessionRevoked) {
        restaurado = duranteOperacion('recargando', () => recargar('La sesión terminó antes de guardar.'));
        if (!restaurado) return;
      }
      if (restaurado && error instanceof SessionRevoked) {
        // La sesión se revocó entre aceptar el gesto y confirmarlo: el mundo no avanza con un
        // gesto aplicado y no guardado, así que este paso queda deshecho y se reintenta el siguiente.
        for (const item of pending.values()) if (!sessions.sessionValid(item.hash)) {
          item.reject(new HttpError(401, 'La sesión terminó antes de guardar el gesto.')); pending.delete(item.gesture.id);
        }
        // The undone step also undid its Mensajes Divinos: those with a live session wait for the retry.
        rejectWhispers(new HttpError(401, 'La sesión terminó antes de guardar el mensaje.'), item => !sessions.sessionValid(item.hash));
        return;
      }
      const motivo = error instanceof Error ? error.message : String(error);
      if (confirmado) {
        // El paso ya es durable y el mundo está entero: falló la telemetría o la difusión, no el paso.
        console.warn(`Un fallo tras confirmar el paso ${world.tick} no detiene el mundo: ${motivo}`);
        ultimoPasoEn = relojReal(); if (fallo && world.tick > fallo.tick) fallo = null;
        return;
      }
      if (guardando) {
        pausarPorGuardado(error, tickObjetivo, !restaurado);
        return;
      }
      recuperarPaso(error, restaurado, tickObjetivo);
    }
  }
  let motivoPausa: string | undefined;
  /** El guardado falló: pausa el mundo, anota el fallo y avisa a los visores con la última vista. */
  function pausarPorGuardado(error: unknown, tick: number, parcial: boolean): void {
    const motivo = error instanceof Error ? error.message : String(error);
    console.error(`El guardado del paso ${tick} falló: ${motivo}`);
    motivoPausa = `guardado del paso ${tick}: ${motivo}`;
    anotarFalloGuardado(store.path, tick, error);
    failed = true;
    aMedioPaso = parcial;
    lecturaMotor = undefined;
    for (const item of pending.values()) item.reject(new HttpError(503, 'No se pudo guardar; el gesto no fue confirmado.'));
    pending.clear();
    rejectWhispers(new HttpError(503, 'No se pudo guardar; el mensaje no fue confirmado.'));
    for (const socket of clients.keys()) {
      send(socket, { type: 'error', message: 'No se pudo guardar. El mundo está en pausa.' });
      const previous = clients.get(socket)?.lastView;
      if (previous) sendState(socket, { ...previous, paused: true, pauseReason: 'El mundo está en pausa: no se pudo confirmar el siguiente paso. Se muestra el último estado recibido.' }, true);
    }
  }
  /**
   * Un paso de simulación que lanzó ya no pausa el mundo para siempre: el paso quedó deshecho
   * (clon o punto de restauración) o, si iba sin reserva, el mundo en memoria se descarta y se
   * recarga el último guardado; en ambos casos el mundo sigue. Tres fallos seguidos intentando
   * superar el mismo tick (aunque entre uno y otro una recarga haya devuelto el mundo a un tick
   * anterior) son un estado que el paso no puede atravesar: se sale con 75 y systemd reinicia el
   * servicio sobre ese mismo guardado. También se sale con 75 sin recargar cuando se cayó una
   * piscina de cómputo: su fallo es permanente y solo un proceso nuevo las vuelve a crear.
   */
  function recuperarPaso(error: unknown, restaurado: boolean, tickObjetivo: number): void {
    if (guardadoEnVuelo) {
      // La recuperación abre una época y puede escribir en SQLite. Primero debe resolver el dueño de la escritura actual.
      guardadoEnVuelo.recuperacion ??= { error, tick: tickObjetivo };
      aMedioPaso ||= !restaurado;
      return;
    }
    const motivo = error instanceof Error ? error.message : String(error);
    if (fallo?.tick === tickObjetivo) fallo.intentos++; else fallo = { tick: tickObjetivo, intentos: 1 };
    const piscinaCaida = !motor && motivo.includes('StaticWorkerPool');
    if (fallo.intentos >= 3 || piscinaCaida) {
      console.error(piscinaCaida
        ? `El paso ${tickObjetivo} falló porque una piscina de cómputo cayó (${motivo}): salgo con 75 para que el servicio reinicie.`
        : `Tres fallos seguidos intentando superar el paso ${tickObjetivo} (último: ${motivo}): salgo con 75 para que el servicio reinicie.`);
      failed = true; aMedioPaso = !restaurado; salirFatal(75); return;
    }
    if (!restaurado && !duranteOperacion('recargando', () => recargar(motivo, tickObjetivo))) return;
    if (motor && !restaurado && muestreador) {
      const { hilos, gpuEstado } = motor.telemetria();
      muestreador.recuperacion(world, epoca, tickObjetivo, { motivo, intentos: fallo.intentos, hilosEnEjecucion: hilos, gpuEstado });
    }
    if (restaurado) {
      console.warn(`El paso ${tickObjetivo} falló (${motivo}); quedó deshecho y el mundo sigue desde el paso ${world.tick}.`);
    }
    // Ni los gestos ni los mensajes del lote llegaron a aplicarse ni a guardarse: esperan al paso
    // siguiente como con `SessionRevoked`, salvo los de sesiones que ya terminaron.
    for (const item of pending.values()) if (!sessions.sessionValid(item.hash)) {
      item.reject(new HttpError(401, 'La sesión terminó antes de guardar el gesto.')); pending.delete(item.gesture.id);
    }
    rejectWhispers(new HttpError(401, 'La sesión terminó antes de guardar el mensaje.'), item => !sessions.sessionValid(item.hash));
    broadcast();
  }
  /** Descarta la memoria y reabre el último guardado legible en una época nueva. Sin él, sale con 75. */
  function recargar(motivo: string, tickObjetivo?: number): boolean {
    let cargado: ReturnType<typeof cargarGuardado> = null;
    try { cargado = cargarGuardado(store, options.deployment); } catch { cargado = null; }
    if (!cargado) {
      console.error(`El paso falló (${motivo}) y no hay un guardado legible desde el que recargar: salgo con 75.`);
      failed = true; aMedioPaso = true; salirFatal(75); return false;
    }
    // El arranque (main.ts, sim-worker.ts) envuelve las teselas con la propiedad residente cuando el motor es
    // paralelo; el mundo recién cargado no la trae y se le da igual que al descartado.
    const conPropiedad = !motor && !!worldContext(world).tileOwnership;
    world = cargado.world;
    if (options.deployment && (motor || ley(world, 'guardadoCompleto'))) setParams(world, paramsDelArranque(paramsOf(world), true));
    if (conPropiedad) {
      const tileOwnership = new ResidentTopologyOwner();
      world.tiles = tileOwnership.tiles(world.tiles.map(tile => tileOwnership.tile(tile)));
      bindWorldContext(world, { ...worldContext(world), tileOwnership });
    }
    // Las cachés por tick describían el mundo descartado; la cinta abre una época, que bifurca lo ya grabado.
    mapaDirecto = undefined; directorioDirecto = undefined; susurrosDirectos = undefined;
    // Lo que quedó por registrar describía el mundo descartado; lo del mundo recargado se anota de nuevo.
    cambiosPendientes.length = 0;
    normalizarReproduccion();
    const sinPerdida = tickObjetivo !== undefined && world.tick === tickObjetivo;
    world.events.push({ id: `pause-${world.tick}-${makeToken().slice(0,12)}`, tick: world.tick, kind: 'pause', actors: [],
      text: sinPerdida
        ? 'La confirmación viva tras el guardado falló y el mundo reabrió el último momento guardado.'
        : 'Un paso falló y el mundo retomó desde su último momento guardado.',
      cause: sinPerdida
        ? 'Recuperación automática sobre el último guardado confirmado; sin pérdida de pasos.'
        : 'Recuperación automática; se perdió lo simulado desde ese guardado.', source: 'simulation' });
    world.events = world.events.slice(-120);
    if (!ley(world, 'guardadoCompleto')) cambiosPendientes.push(captureReplayChange(world, ['events']));
    const nuevaEpoca = Math.max(epoca + 1, cargado.epoca ?? 0);
    // Antes de que el motor y la cinta abran la época nueva: no heredan el Hz del mundo descartado.
    reiniciarRitmo();
    if (basePesosCorte) persistidor?.revocarBasePesos();
    try { motor?.cargar({ world, materia: cargado.materia }, nuevaEpoca); }
    catch (error) {
      console.error(`El motor no pudo cargar el último guardado tras el fallo del paso (${motivo}).`, error);
      failed = true; aMedioPaso = true; salirFatal(75); return false;
    }
    epoca = nuevaEpoca;
    lecturaMotor = undefined;
    tickMotor = ultimoTickGuardado = world.tick;
    ultimoCorteSinSolape = Math.min(ultimoCorteSinSolape, tickMotor);
    ultimoGuardadoEn = cargado.savedAt; ultimoGuardadoMsSalud = undefined;
    recargas++; aMedioPaso = false;
    renovarReserva();
    console.warn(`El paso falló (${motivo}); el mundo se recargó desde su último guardado (paso ${world.tick}, recarga ${recargas}) y sigue.`);
    return true;
  }
  /** HTTP: `/health` sin sesión; el resto de `/api/*` con sesión; POST y PUT exigen el origen del host. */
  const server = createServer(async (req, res) => {
    // Hasta que la respuesta termina (o se corta): el planificador cede a ella tras un paso largo.
    solicitudesEnCurso++; res.once('close', () => { solicitudesEnCurso--; }); conexionesNuevas.delete(req.socket);
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Content-Security-Policy', "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'");
    if (options.secure) res.setHeader('Strict-Transport-Security', 'max-age=31536000');
    try {
      const expectedOrigin = requestOrigin(req);
      const url = new URL(req.url ?? '/', expectedOrigin);
      if (req.method === 'GET' && url.pathname === '/health') {
        // 503 solo en `parado`: silencio de la simulación o una pausa protectora.
        const estado = salud();
        return json(res, estado.estado === 'parado' ? 503 : 200,
          { ...estado, status: estado.estado === 'parado' ? 'paused' : 'ok', ...((gateway?.respaldo ?? respaldo) ? { respaldo: gateway?.respaldo ?? respaldo } : {}) });
      }
      if (gateway && !gateway.ready) throw new HttpError(503, 'El mundo todavía no está disponible.');
      if (req.method === 'GET' && url.pathname === '/api/session') {
        const hash = sessionHash(req);
        armarGraciaCarga();
        // V21 flags travel only when set: a classic world answers exactly what it always did.
        return json(res, 200, estadoDeSesion(hash));
      }
      if (req.method === 'POST' || req.method === 'PUT') checkOrigin(req, expectedOrigin);
      if (req.method === 'POST' && url.pathname === '/api/login') {
        rate(loginAttempts, loginKey(req.socket.remoteAddress, req.headers['x-forwarded-for'], trustedProxies), 6, 60_000);
        // Cortafuegos ante una avalancha real, no un segundo límite por-persona: con el cupo
        // por clave (6/60s) ya aplicado arriba, 600/60s solo actúa si hay ~100 claves distintas
        // atacando a la vez. Un umbral bajo (p. ej. 60) repetía el daño de C7: cualquier tercero
        // sin sesión bloqueaba a la dueña de la carta.
        rate(loginGlobal, '*', 600, 60_000);
        const value = await body(req) as { password?: unknown } | null;
        if (!value || typeof value.password !== 'string' || !verifyPassword(value.password)) throw new HttpError(401, 'La contraseña no coincide.');
        const token = await despuesDeGuardados(() => {
          if (stopped) throw new HttpError(503, 'El servicio se está cerrando.');
          const oldHash = sessionHash(req); if (oldHash) sessions.revoke(oldHash);
          const token = makeToken(); sessions.addSession(hashToken(token), Date.now() + 14 * 86400_000);
          return token;
        });
        res.setHeader('Set-Cookie', cookie(token, !!options.secure));
        armarGraciaCarga();
        return json(res, 200, { ok: true });
      }
      if (url.pathname.startsWith('/api/')) {
        const hash = authorized(req);
        if (req.method === 'POST' && url.pathname === '/api/logout') {
          await despuesDeGuardados(() => {
            if (stopped) throw new HttpError(503, 'El servicio se está cerrando.');
            sessions.revoke(hash);
          });
          res.setHeader('Set-Cookie', cookie('', !!options.secure, 0));
          for (const [socket, client] of clients) if (client.hash === hash) socket.close(4001, 'La sesión terminó.');
          return json(res, 200, { ok: true });
        }
        if (req.method === 'GET' && url.pathname === '/api/world') {
          let viewport: Viewport | undefined;
          if (url.search) {
            try { viewport = normalizeViewport({ x: Number(url.searchParams.get('x')), y: Number(url.searchParams.get('y')), width: Number(url.searchParams.get('width')), height: Number(url.searchParams.get('height')) }); }
            catch { throw new HttpError(400, 'Ventana de cámara no válida.'); }
          }
          gateway?.solicitarEspejo?.();
          // Sin comprimir pesaba 0,45–1,4 MB y el cliente lo aborta a los 10 s: por un enlace lento
          // la reconexión fallaba en bucle. gzip lo deja ~8× menor y corre en el threadpool.
          if (!aceptaGzip(req)) { armarGraciaCarga(); return json(res, 200, view(viewport)); }
          const cuerpo = await gzipAsync(Buffer.from(JSON.stringify(view(viewport))), { level: 3 });
          armarGraciaCarga();
          res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Content-Encoding': 'gzip', Vary: 'Accept-Encoding' });
          return res.end(cuerpo);
        }
        if (gateway && req.method === 'GET' && url.pathname === '/api/regiones') return json(res, 200, gateway.regions());
        if (req.method === 'GET' && url.pathname === '/api/motor') {
          const telemetria = gateway ? gateway.motor?.() : !failed && motor ? motor.telemetria() : undefined;
          if (telemetria) return json(res, 200, telemetriaEnJson(telemetria));
          // Con motor pero caído o a medio recargar: no hay lectura ahora, sí más tarde.
          if (!gateway && motor) throw new HttpError(503, 'La telemetría del motor no está disponible ahora.');
          // Sin motor (paso heredado): la ruta existe y no hay nada que medir. 204 y no 404, que el navegador anota
          // como un error de carga en la consola; el panel Motor usa entonces el paso y /health.
          res.writeHead(204); res.end(); return;
        }
        if (url.pathname === '/api/cinta/marcador' && (req.method === 'GET' || req.method === 'PUT')) {
          const directorio = servicioCinta()?.directorio;
          if (!directorio) throw new HttpError(404, 'Los marcadores de cinta no están disponibles.');
          if (req.method === 'GET') {
            const perfil = url.searchParams.get('perfil');
            if (!perfil || !PERFIL_CINTA.test(perfil)) throw new HttpError(400, 'Perfil de cinta no válido.');
            const marcadores = colaMarcadores ??= new ColaMarcadores(directorio);
            return json(res, 200, await marcadores.leer(perfil));
          }
          const crudo = await body(req);
          let marcador: ReturnType<typeof leerMarcador>;
          try { marcador = leerMarcador(crudo); }
          catch (error) { throw new HttpError(400, error instanceof Error ? error.message : 'Marcador no válido.'); }
          if (!sessions.sessionValid(hash)) throw new HttpError(401, 'La sesión terminó.');
          const marcadores = colaMarcadores ??= new ColaMarcadores(directorio);
          await marcadores.guardar(marcador);
          return json(res, 200, { ok: true });
        }
        // Cinta: solo lectura, en los hilos lectores (nunca una RPC a la simulación). `/api/tape/*` es el alias del
        // reproductor actual hasta la ola 2.
        if (req.method === 'GET' && RUTAS_CINTA.has(url.pathname)) {
          const cinta = servicioCinta();
          if (!cinta) throw new HttpError(404, 'La cinta no está activada en este mundo.');
          const peticion = consultaCinta(url);
          // Un cliente que se va (arrastrar el cabezal cancela el salto anterior) retira lo que aún espera hilo.
          const cancelada = new AbortController();
          res.once('close', () => cancelada.abort());
          let r: RespuestaCinta;
          try { r = await cinta.leer(peticion, aceptaGzip(req), cancelada.signal); }
          catch {
            if (peticion.tipo === 'meta' && cinta.estado?.() === 'error') {
              return json(res, 200, { version: 3, estado: 'error', epoca: salud().epoca ?? 0, t0: 0, t1: 0, hz: 0,
                bytes: 0, topeBytes: options.tapeTopeBytes ?? CINTA.topeBytes, niveles: [], bifurcaciones: [], lagunas: [], serie: [] } satisfies CintaMeta);
            }
            throw new HttpError(503, 'La cinta no se pudo leer ahora.');
          }
          res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', ...(r.gzip ? { 'Content-Encoding': 'gzip', Vary: 'Accept-Encoding' } : {}) });
          return res.end(r.cuerpo);
        }
        // V24: discovered-terrain minimap and global directory (whole world, never clipped to a camera).
        if (req.method === 'GET' && (url.pathname === '/api/worldmap' || url.pathname === '/api/world/map')) {
          if (gateway && !gateway.worldmap) throw new HttpError(404, 'Ruta no encontrada.');
          return jsonCacheable(req, res, 200, gateway ? gateway.worldmap!() : worldmapDirecto());
        }
        if (req.method === 'GET' && url.pathname === '/api/directory') {
          if (gateway && !gateway.directory) throw new HttpError(404, 'Ruta no encontrada.');
          return jsonCacheable(req, res, 200, gateway ? gateway.directory!() : directorioDirectoFn());
        }
        if (req.method === 'GET' && url.pathname === '/api/whispers') {
          if (gateway && !gateway.whispers) throw new HttpError(404, 'Ruta no encontrada.');
          return jsonCacheable(req, res, 200, gateway ? gateway.whispers!() : susurrosDirectosFn());
        }
        // V24 Mensajes Divinos: allowed in observer-only worlds — they are asynchronous inspiration that an
        // inhabitant may hear later, when calm, never a direct order (those stay 410 in that mode).
        if (req.method === 'POST' && url.pathname === '/api/whisper') {
          if (gateway && !gateway.whisper) throw new HttpError(404, 'Ruta no encontrada.');
          rate(whisperAttempts, loginKey(req.socket.remoteAddress, req.headers['x-forwarded-for'], trustedProxies), 20, 60_000);
          const raw = await body(req);
          let request: DivineWhisperRequest;
          try { request = parseWhisperRequest(raw); }
          catch (error) { throw new HttpError(400, error instanceof Error ? error.message : 'Mensaje divino no válido.'); }
          // The session may have ended while the body arrived: `requestWhisper` checks it again (and the
          // save transaction, a third time, before anything is confirmed).
          const whisper = await requestWhisper(request, hash);
          return json(res, 201, { ok: true, whisper });
        }
        if (req.method === 'POST' && (url.pathname === '/api/gesture' || (gateway && url.pathname === '/api/gestures'))) {
          const raw = await body(req);
          if (bloqueaOrdenes && esOrdenDirecta(raw)) throw new HttpError(410, MENSAJE_MODO_OBSERVADOR);
          const gesture = parseGesture(raw);
          return json(res, 200, await requestGesture(gesture, hash));
        }
        throw new HttpError(404, 'Ruta no encontrada.');
      }
      if (req.method !== 'GET' && req.method !== 'HEAD') throw new HttpError(405, 'Método no permitido.');
      const path = resolve(staticDir, '.' + decodeURIComponent(url.pathname === '/' ? '/index.html' : url.pathname));
      const mimes: Record<string, string> = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon', '.woff2': 'font/woff2' };
      if (!path.startsWith(staticDir + sep) || !mimes[extname(path)]) throw new HttpError(404, 'Ruta no encontrada.');
      let content: Estatico;
      try { content = estatico(path, extname(path)); }
      catch { throw new HttpError(404, 'La interfaz aún no está compilada. Ejecuta npm run build.'); }
      armarGraciaCarga();
      if (url.pathname === '/' || url.pathname === '/index.html') return await servirIndice(req, res, content, mimes[extname(path)]!);
      // V33: lo que lleva hash en el nombre se guarda un año y se revalida por ETag; el resto sigue con `no-store`.
      const inmutable = ASSET_CON_HASH.test(url.pathname) || citadoEnIndice(indiceEstatico(), url.pathname);
      const cache = inmutable ? { 'Cache-Control': 'public, max-age=31536000, immutable', ETag: `W/${content.etag}` } : {};
      if (inmutable && coincideEtag(req, content.etag)) {
        res.writeHead(304, { ...cache, ...(content.gzip ? { Vary: 'Accept-Encoding' } : {}) });
        return res.end();
      }
      if (content.gzip && aceptaGzip(req)) {
        res.writeHead(200, { ...cache, 'Content-Type': mimes[extname(path)]!, 'Content-Encoding': 'gzip', Vary: 'Accept-Encoding', 'Content-Length': content.gzip.length });
        res.end(req.method === 'HEAD' ? undefined : content.gzip);
      } else {
        res.writeHead(200, { ...cache, 'Content-Type': mimes[extname(path)]!, ...(content.gzip ? { Vary: 'Accept-Encoding' } : {}), 'Content-Length': content.raw.length });
        res.end(req.method === 'HEAD' ? undefined : content.raw);
      }
    } catch (error) {
      if (!res.headersSent) json(res, error instanceof HttpError ? error.status : 503, { error: error instanceof HttpError ? error.message : 'El servicio no pudo completar la solicitud.' });
      else res.end();
    }
  });
  // Al empezar a escuchar se calienta la lectura de la meta (arranca el hilo lector): la primera visita no la encuentra en frío.
  server.once('listening', () => { void refrescarMetaLigera(); });
  server.requestTimeout = 10_000;
  server.headersTimeout = 10_000;
  server.on('connection', (socket: Socket) => {
    conexionesNuevas.add(socket); socket.once('close', () => conexionesNuevas.delete(socket));
  });
  /** WebSocket `/ws`: el mismo origen y la misma sesión que el HTTP, con a lo sumo 12 visores. */
  server.on('upgrade', (req, socket, head) => {
    conexionesNuevas.delete(socket);
    try {
      const expectedOrigin = requestOrigin(req, 'Ruta no autorizada.');
      checkOrigin(req, expectedOrigin);
      if (gateway && !gateway.ready) throw new HttpError(503, 'El mundo todavía no está disponible.');
      const solicitud = solicitudWs(req.url);
      const hash = authorized(req);
      if (clients.size >= 12) throw new HttpError(429, 'Demasiadas conexiones.');
      ws.handleUpgrade(req, socket, head, client => {
        const info: ClienteWs = { hash, alive: true, messages: 0, window: Date.now(), subscribeMs: 0, lastBroadcastAt: 0, lastSentAt: Date.now(),
          ...(solicitud.viewport ? { viewport: solicitud.viewport } : {}),
          flujo: solicitud.acuse ? { enVuelo: null, pendiente: false, enviados: 0, aplazados: 0, acuses: 0, ultimoAcuseMs: null, ultimoEnlaceMs: null, comprimir: compresion !== 'nunca', rapidos: 0, lentos: 0 } : null, delta: null };
        if (gateway?.espejoEspaciado) {
          info.esperaSuscripcion = setTimeout(() => {
            info.esperaSuscripcion = undefined;
            notificarClientesWs();
          }, ESPERA_SUSCRIPCION_WS_MS);
          info.esperaSuscripcion.unref();
        }
        clients.set(client, info);
        notificarClientesWs();
        client.on('error', () => client.terminate());
        client.on('pong', () => { const info = clients.get(client); if (info) info.alive = true; });
        client.on('close', () => {
          clearTimeout(info.esperaSuscripcion);
          clients.delete(client);
          notificarClientesWs();
        });
        client.on('message', async (data, binary) => {
          try {
            // Cualquier mensaje prueba que el par vive: el pong puede venir detrás de un `state` grande.
            info.alive = true;
            if (!sessions.sessionValid(hash)) { client.close(4001, 'La sesión terminó.'); return; }
            if (Date.now() - info.window >= 10_000) { info.window = Date.now(); info.messages = 0; }
            // El acuse que libera el `state` en vuelo no gasta cupo: cada uno responde a un `state`
            // que el servidor eligió mandar. Un acuse suelto o repetido sí cuenta (y no libera nada).
            if (!binary && info.flujo?.enVuelo && esAcuse(data, info.flujo.enVuelo.sequence)) {
              if (info.delta) { info.delta.ackedSequence = info.flujo.enVuelo.sequence; if (info.delta.buffer.length && info.delta.ackedSequence < info.delta.buffer[0]!.sequence) info.delta.needFull = true; }
              liberar(client, info.flujo); return;
            }
            if (++info.messages > 120) { client.close(4008, 'Demasiados mensajes.'); return; }
            if (binary) throw new HttpError(400, 'Se requiere JSON.');
            const parsed = JSON.parse(data.toString()) as Partial<ClientMessage> & { gesture?: unknown; viewport?: Viewport; id?: unknown; intervaloMs?: unknown };
            if (parsed?.type === 'ack') {
              // Un `ack` demasiado viejo (fuera del buffer corto) fuerza un `state` completo.
              if (info.delta && typeof (parsed as { sequence?: unknown }).sequence === 'number') {
                const seq = (parsed as { sequence: number }).sequence;
                info.delta.ackedSequence = seq;
                if (info.delta.buffer.length && seq < info.delta.buffer[0]!.sequence) info.delta.needFull = true;
              }
              return;
            }
            if (['viewport', 'persona', 'recipe', 'receta', 'regiones'].includes(parsed?.type ?? '')) armarGraciaCarga();
            if (gateway && (parsed as { type?: string })?.type === 'regiones') { emitir(client, JSON.stringify({ type: 'regiones', regiones: gateway.regions() }), false); return; }
            if (parsed?.type === 'resync') {
              const req = parsed as { viewport?: Viewport };
              if (req.viewport) { try { info.viewport = normalizeViewport(req.viewport); } catch { throw new HttpError(400, 'Ventana de cámara no válida.'); } }
              if (info.delta) { info.delta.prev = null; info.delta.buffer = []; info.delta.needFull = true; }
              if (info.flujo) info.flujo.enVuelo = null;
              gateway?.solicitarEspejo?.();
              sendView(client); return;
            }
            if (parsed?.type === 'viewport') {
              try { info.viewport = normalizeViewport(parsed.viewport); } catch { throw new HttpError(400, 'Ventana de cámara no válida.'); }
              if (info.delta) { info.delta.prev = null; info.delta.needFull = true; }
              // Con acuse, si hay un `state` en vuelo esto solo lo apunta: al llegar el acuse sale uno
              // con la cámara más reciente, por muchas que hayan llegado entretanto.
              gateway?.solicitarEspejo?.();
              sendView(client); return;
            }
            // Una biografía por mensaje, solo lectura: la instantánea ya no la trae.
            if (parsed?.type === 'persona') {
              if (typeof parsed.id !== 'string' || !/^[A-Za-z0-9_:-]{1,50}$/.test(parsed.id)) throw new HttpError(400, 'Identificador de habitante no válido.');
              send(client, { type: 'persona', id: parsed.id, persona: await detallePersona(parsed.id) });
              return;
            }
            // One definition at a time, read-only: the snapshot carries summaries and this query never advances the world.
            if (parsed?.type === 'recipe' || (parsed as { type?: string })?.type === 'receta') {
              if (typeof parsed.id !== 'string' || !/^recipe-[1-9]\d{0,9}$/.test(parsed.id)) throw new HttpError(400, 'Identificador de procedimiento no válido.');
              const id = parsed.id;
              send(client, { type: 'recipe', id, recipe: gateway ? await gateway.recipe(id)
                : leerDuranteGuardado(() => technologyRecipeDetail(mundoConsultable(), id) ?? null) });
              return;
            }
            if (parsed?.type === 'suscripcion') {
              // Modo ligero móvil (P1): el cliente pide una cadencia más espaciada; 1000 ms es el piso.
              if (typeof parsed.intervaloMs !== 'number' || !Number.isFinite(parsed.intervaloMs) || parsed.intervaloMs < 0) throw new HttpError(400, 'Intervalo de suscripción no válido.');
              info.subscribeMs = Math.max(1000, Math.floor(parsed.intervaloMs));
              clearTimeout(info.esperaSuscripcion);
              info.esperaSuscripcion = undefined;
              notificarClientesWs();
              return;
            }
            if (!parsed || parsed.type !== 'gesture') throw new HttpError(400, 'Mensaje desconocido.');
            if (bloqueaOrdenes && esOrdenDirecta(parsed.gesture)) throw new HttpError(410, MENSAJE_MODO_OBSERVADOR);
            const result = await requestGesture(parseGesture(parsed.gesture), hash);
            if (sessions.sessionValid(hash)) send(client, { type: 'result', result });
          } catch (error) { send(client, { type: 'error', message: error instanceof HttpError ? error.message : 'No se pudo aplicar el gesto.' }); }
        });
        graciaCargaHasta = 0;
        sendView(client);
      });
    } catch (error) { socket.end(`HTTP/1.1 ${error instanceof HttpError ? error.status : 503} Rejected\r\nConnection: close\r\n\r\n`); }
  });
  // Planificador con compensación de deriva: el próximo paso se cita en `next +=
  // tickMs`, no «tickMs después de terminar», así un paso lento no desplaza para
  // siempre el reloj del mundo. Tras una pausa larga se recita, nunca se recupera
  // el retraso con una ráfaga de pasos: el mundo no salta hacia atrás ni adelante.
  const tickMs = turbo ? 0 : options.tickMs ?? 100;
  let timer: ReturnType<typeof setTimeout> | undefined;
  /** V21 turbo: the pending `setImmediate` of the uncapped loop (one step per event-loop turn). */
  let inmediato: ReturnType<typeof setImmediate> | undefined;
  let bucleTurbo = false;
  let next = monotonicNow() + tickMs;
  /** Tras un paso que se pasó del intervalo: hasta cuándo puede esperar el siguiente a que acabe la E/S. */
  let cederHasta: number | null = null;
  /** Citas cedidas desde ese paso: con clientes WS, nunca menos de `VUELTAS_CON_CLIENTES_WS`. */
  let cedidas = 0;
  /** Agenda el siguiente `tic`: `setImmediate` en turbo, o un temporizador de `ms`. */
  function citar(ms: number) {
    if (turbo) { bucleTurbo = true; inmediato = setImmediate(tic); return; }
    timer = setTimeout(tic, ms); timer.unref();
  }
  /** Un paso del bucle. En turbo no duerme; si no, compensa la deriva y cede a la E/S en curso. */
  function tic() {
    if (stopped) return;
    if (turbo) {
      // Uncapped: never an idle sleep. `setImmediate` runs after the poll phase, so every step leaves
      // a full event-loop turn to HTTP, WS and worker RPCs. A failed world stops spinning.
      inmediato = undefined;
      const paso = stepOnce();
      const siguiente = () => { if (!stopped && !failed) citar(0); };
      if (paso) void paso.then(siguiente); else siguiente();
      return;
    }
    // Ceder a la E/S en curso: se vuelve a mirar cada milisegundo; entretanto el bucle atiende el poll.
    const enGraciaCarga = graciaCargaHasta > 0 && (() => {
      const ahora = relojReal();
      return ahora < limiteCargaHasta && (ahora < graciaCargaHasta || solicitudesEnCurso > 0);
    })();
    if (cederHasta !== null
      && ((monotonicNow() < cederHasta && (cedidas < (clients.size > 0 ? VUELTAS_CON_CLIENTES_WS : 0) || ioEnCurso()))
        || enGraciaCarga)) { cedidas++; citar(1); return; }
    cederHasta = null; cedidas = 0; graciaCargaHasta = 0;
    next += tickMs;
    stepOnce();
    // El corte se juzga después del paso. Si el paso ya se pasó del intervalo, el siguiente no espera
    // `tickMs` ociosos: solo a que acabe la E/S en curso (`ioEnCurso`), y como mucho `tickMs`. Sin esa
    // espera, el gzip de `/api/world`, el deflate de cada trozo WS o el cuerpo de un login se quedan con
    // una vuelta de bucle por paso y pueden pasar el aborto de 10 s del cliente. Lo que llega por WS se
    // infla sin dejarse ver: con clientes se ceden además `VUELTAS_CON_CLIENTES_WS` citas. Nunca una
    // ráfaga: un paso por callback, y el retraso acumulado no se recupera.
    const now = monotonicNow();
    if (next < now) { next = now; cederHasta = now + tickMs; limiteCargaHasta = relojReal() + TOPE_CARGA_MS; }
    if (!stopped) citar(Math.max(0, next - monotonicNow()));
  }
  if (!gateway && !options.manual) citar(Math.max(0, next - monotonicNow()));
  const heartbeat = setInterval(() => {
    for (const [socket, client] of clients) {
      if (!client.alive || !sessions.sessionValid(client.hash)) { socket.terminate(); continue; }
      client.alive = false; socket.ping();
    }
  }, 20_000);
  heartbeat.unref();
  // Latido de aplicación: sin él, un mundo en pausa (sin difusiones) o una suscripción lenta dejaban
  // al cliente 8 s sin noticias y lo mostraban «Sin conexión». Nunca se encola detrás de un `state`
  // en vuelo: ahí lo que demuestra que la conexión vive son sus trozos.
  const latido = setInterval(() => {
    const now = Date.now();
    for (const [socket, client] of clients) {
      if (socket.readyState !== WebSocket.OPEN || now - client.lastSentAt < LATIDO_WS_MS) continue;
      if (client.flujo ? client.flujo.enVuelo : socket.bufferedAmount > 0) continue;
      emitir(socket, JSON.stringify({ type: 'latido' } satisfies ServerMessage), false);
    }
  }, 1000);
  latido.unref();
  // V33: la cabeza de la cinta llega por el socket (cada vez que cambia `t1`, la época o el estado) y no por un sondeo HTTP de la
  // meta cada 2 s por visor. Una sola lectura ligera por tic, repartida a todos; un socket con un `state` en vuelo espera al siguiente.
  const cabezaCinta = setInterval(() => {
    if (stopped || !clients.size || !servicioCinta()) return;
    void refrescarMetaLigera().then(meta => {
      if (!meta || stopped) return;
      const estado = servicioCinta()?.estado?.() ?? meta.estado;
      const clave = `${meta.epoca}:${meta.t0}:${meta.t1}:${Math.round(meta.hz * 10)}:${estado}`;
      let texto: string | undefined;
      for (const [socket, client] of clients) {
        if (socket.readyState !== WebSocket.OPEN || client.cabeza === clave) continue;
        if ((client.flujo ? client.flujo.enVuelo : socket.bufferedAmount > 0) || saturado(socket)) continue;
        texto ??= JSON.stringify({ type: 'cintaCabeza', epoca: meta.epoca, t0: meta.t0, t1: meta.t1, hz: meta.hz, estado } satisfies ServerMessage);
        // Directo, sin `emitir`: no cuenta como el último envío del socket, así que el latido de aplicación sigue su ritmo de siempre.
        // La cabeza solo se da por entregada si el envío no lanzó: si falla, el siguiente tic lo reintenta.
        try { socket.send(texto, { compress: false }); client.cabeza = clave; } catch { /* socket cerrándose: el siguiente tic decide */ }
      }
    });
  }, Math.max(50, options.tapeHeadMs ?? 2000));
  cabezaCinta.unref();
  let cierre: Promise<void> | undefined;
  return {
    /** `world` es el mundo vivo, para `main.ts` al arrancar (antes de ningún paso), bancos y pruebas. Tras un
     * paso sin reserva que falló es el mundo a medio paso: muerto, nadie lo proyecta ni lo guarda, y
     * lo que se le haga ya no llega a ninguna parte; las pruebas lo leen justo para comprobarlo. */
    server, stepOnce, broadcast, requestGesture, requestWhisper, view, salud, detallePersona, mundoParaEmision,
    esperarGuardado, despuesDeGuardados, leerDuranteGuardado,
    get guardadoEnBarrera() { return pasoEnCurso !== undefined; },
    get usaMotor() { return usaMotor; },
    get turbo() { return turbo; },
    get grabaCinta() { return !!grabador; },
    get guardado() { return { epoca, ultimoTickGuardado, ultimoGuardado: ultimoGuardadoEn, ...(ultimoGuardadoMsSalud !== undefined && { ultimoGuardadoMs: ultimoGuardadoMsSalud }) }; },
    flushTape: () => grabador?.flush() ?? Promise.resolve({ enabled: false, frames: 0, latestTick: -1 }),
    get telemetriaMotor() { return !failed && !aMedioPaso ? motor?.telemetria() : undefined; },
    get repartoMotor() { return motor?.reparto(); },
    /** Llamadas reales a `motor.vista()` hechas por `mundoParaEmision` en este proceso. */
    get vistasMotor() { return vistasGlobalesMotor; },
    /** V24: Mensajes Divinos waiting for their step (tests and benches), and whether the last step applied one. */
    get susurrosPendientes() { return pendingWhispers.length; },
    get susurrosEnUltimoPaso() { return susurrosEnUltimoPaso; },
    get respaldo() { return respaldo; },
    /** Arranca el bucle de pasos cuando `createApp` se creó con `manual: true` (p. ej. tras la autoprueba GPU). */
    start() { if (!gateway && !stopped && !timer && !bucleTurbo) { bucleActivo = true; reiniciarRitmo(); next = monotonicNow() + tickMs; citar(Math.max(0, next - monotonicNow())); } },
    get world() { return world; }, get failed() { return failed; },
    /** Por qué el mundo quedó en pausa (guardado rechazado), con el mensaje completo del validador. */
    get motivoPausa() { return motivoPausa; },
    /** Gestos aceptados que esperan su paso (bancos y pruebas: saber que un gesto ya está en el lote
     * del paso siguiente sin adivinarlo por tiempo). */
    get gestosPendientes() { return pending.size; },
    /** Contrapresión por socket vivo (bancos y pruebas). */
    get flujo(): FlujoCliente[] {
      return [...clients].map(([socket, c]) => ({ remotePort: (socket as unknown as { _socket?: { remotePort?: number } })._socket?.remotePort ?? null,
        acuse: !!c.flujo, subscribeMs: c.subscribeMs, enVuelo: !!c.flujo?.enVuelo, enviados: c.flujo?.enviados ?? 0, aplazados: c.flujo?.aplazados ?? 0,
        acuses: c.flujo?.acuses ?? 0, ultimoAcuseMs: c.flujo?.ultimoAcuseMs ?? null, ultimoEnlaceMs: c.flujo?.ultimoEnlaceMs ?? null,
        comprime: deflateNegociado(socket) && (compresion === 'siempre' || !!c.flujo?.comprimir), bufferedAmount: socket.bufferedAmount }));
    },
    /** Copia de las métricas vivas; solo lectura. */
    get runtime(): RuntimeStats { if (gateway) return gateway.runtime; return { ...runtime }; },
    /** Pausa manual de los nacimientos: `false` los detiene; `true` y `null` los permiten. Es de este proceso
     * y la única mano que escribe `reproductionEnabled`: al reiniciar, el mundo vuelve a permitirlos. */
    setReproduccionManual(value: boolean | null) { reproduccionManual = value; normalizarReproduccion(); },
    close() {
      if (cierre) return cierre;
      stopped = true; if (timer) clearTimeout(timer); if (inmediato) clearImmediate(inmediato); clearInterval(heartbeat); clearInterval(latido); clearInterval(cabezaCinta);
      reiniciarRitmo();
      for (const item of pending.values()) { item.promise.catch(() => undefined); item.reject(new HttpError(503, 'El servicio se está cerrando.')); }
      pending.clear();
      rejectWhispers(new HttpError(503, 'El servicio se está cerrando.'));
      for (const socket of clients.keys()) socket.terminate();
      for (const socket of conexionesNuevas) socket.destroy();
      conexionesNuevas.clear();
      ws.close();
      // Un keep-alive ocioso dejaba `server.close()` esperando hasta `headersTimeout` (10 s)
      // y, con él, las piscinas y el candado del mundo.
      server.closeIdleConnections();
      server.closeAllConnections();
      cierre = (async () => {
        try {
          if (server.listening) await new Promise<void>((yes, no) => server.close(error => error ? no(error) : yes()));
        } finally {
          try {
            if (!gateway) {
              try { for (let vuelo = esperarGuardado(); vuelo; vuelo = esperarGuardado()) await vuelo; }
              finally { await persistidor?.cerrar(); }
              if (!failed && !aMedioPaso) duranteOperacion('guardando', () => guardarMundo(world));
            }
          } finally {
            try {
              try { await cerrarCinta(); } finally {
                try { await lectores?.close(); } finally { await colaMarcadores?.cerrar(); }
              }
            } finally {
              try { await muestreador?.vaciar(); }
              catch (error) { console.warn(`La bitácora de invariantes no se pudo escribir: ${error instanceof Error ? error.message : String(error)}`); }
              finally { if (!gateway) { try { await motor?.cerrar(); } finally { await cerrarPiscinasDeComputo(); } } }
            }
          }
        }
      })();
      return cierre;
    }
  };
}
