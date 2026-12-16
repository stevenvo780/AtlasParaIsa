/**
 * Transporte del hilo principal. Solo cruza una proyección autenticada e inmutable desde el
 * worker de simulación. El archivo se abre en WAL y solo lectura: aquí nunca se carga ni se guarda un World.
 */
import { Worker } from 'node:worker_threads';
import { existsSync } from 'node:fs';
import { EventEmitter } from 'node:events';
import { deserialize } from 'node:v8';
import { createReadOnlyApp, DIAGNOSTICO_VACIO, HttpError, MinimapAtlas, PASO_PARADO_S, type GatewayAppOptions, type ReadOnlyBackend, type WhispersResponse } from './app.js';
import { buildWorldDirectory, WorldMapCache } from './worldmap-service.js';
import { TICKS_PER_DAY } from '../world/index.js';
import type { DivineWhisper, DivineWhisperRequest, WorldDirectoryResponse, WorldMapResponse } from '../shared/worldmap.js';
import { Store } from './store.js';
import { normalizeViewport } from '../world/spatial.js';
import { CHUNK_SIZE, generateChunk, legacyStructures, type Chunk } from '../world/terrain.js';
import { initializeEcosystem } from '../world/ecosystem.js';
import { projectAnimal } from '../world/animals.js';
import { clavesVivasEn } from './regiones-vivas.js';
import { cintaDeMundo, perfilEscritorHilo } from './cinta/escritor.js';
import { LectoresCinta } from './cinta/lector-worker.js';
import { CINTA } from '../shared/cinta.js';
import { podarSesiones, projectMirrorTile, TURBO_MIRROR_MS, type MirrorUpdate, type OperacionWorker, type PulsoWorker, type SessionMirror, type SimControl, type SimReply, type SimRpc, type SimWorkerOptions, type TrazaObservador } from './sim-worker.js';
import type { RuntimeStats, SaludServidor, Tile, Viewport, WorldView } from '../shared/types.js';
import type { TelemetriaMotor } from '../world/motor/contratos.js';
import type { World } from '../world/index.js';

/** La estructura entra en la ventana si la toca un vértice, una celda o su huella, con un margen de una casilla. */
export function estructuraVisible(s: NonNullable<WorldView['structures']>[number], v: Viewport): boolean {
  const visible = (p: { x: number; y: number }) => p.x >= v.x - 1 && p.y >= v.y - 1
    && p.x < v.x + v.width + 1 && p.y < v.y + v.height + 1;
  if (visible(s) || s.cells?.some(visible)) return true;
  const huella = s.footprint;
  return !!huella && s.x < v.x + v.width + 1 && s.y < v.y + v.height + 1
    && s.x + huella.width > v.x - 1 && s.y + huella.height > v.y - 1;
}

/** Opciones del gateway: la app de solo lectura, el worker de simulación y el retardo de prueba del espejo. */
export interface WorkerGatewayOptions extends GatewayAppOptions, SimWorkerOptions {
  /** Solo pruebas: demora asíncrona dentro de `applyMirror` para verificar contrapresión de 1 espejo en vuelo. */
  testMirrorApplyDelayMs?: number;
}
type Session = { expires: number; flag: Int32Array };
type TilePage = { data: Uint8Array; tiles?: Tile[] };

type MedicionSalud = Pick<MirrorUpdate, 'salud' | 'saludMedidaEn'>;
/** Salud que ve HTTP: envejece la medición del espejo con el reloj de pared y con la operación de guardado en curso. */
export function saludDelEspejo(medicion: MedicionSalud, avance: OperacionWorker, detenido: boolean, ahora: number): SaludServidor {
  const { operacion, medidaEn } = avance;
  const segundos = medicion.salud.segundosDesdeUltimoPaso + Math.max(0, ahora - medicion.saludMedidaEn) / 1000;
  const desdeOperacion = Math.max(0, ahora - medidaEn) / 1000;
  // Un guardado rutinario es parte del ritmo normal: solo degrada si deja el paso sin completar más de `PASO_PARADO_S`.
  // Tras una operación hay margen para completar el siguiente paso sin alterar la edad del tick.
  const silencio = operacion ? desdeOperacion : Math.min(segundos, desdeOperacion);
  const estado = detenido || silencio > PASO_PARADO_S ? 'parado'
    : operacion && operacion.tipo !== 'guardando' || segundos > PASO_PARADO_S || medicion.salud.estado === 'degradado' ? 'degradado' : 'ok';
  const guardado = medidaEn >= medicion.saludMedidaEn ? avance.guardado : undefined;
  // Paso, hora y coste del guardado viajan juntos; si llega un guardado nuevo sin coste medido, el de la lectura anterior no se queda.
  const { ultimoGuardadoMs: _anterior, ...base } = medicion.salud;
  return { ...(guardado ? base : medicion.salud), ...guardado, segundosDesdeUltimoPaso: segundos, estado, operacion };
}

/** Arranca el worker de simulación y el HTTP de solo lectura. Las credenciales se validan antes de crear el hilo. */
export function createWorkerGateway(options: WorkerGatewayOptions) {
  let mirror: MirrorUpdate | undefined;
  let archive: Store | undefined;
  /** `tickMs: 0` es turbo; la cinta sigue el turbo salvo que se indique aparte, igual que en el worker. */
  const turbo = !!options.turbo || options.tickMs === 0;
  /** Lectores de la cinta que graba `carta-tape`: el DVR nunca manda una RPC a la simulación. */
  const directorio = cintaDeMundo(options.worldPath, options.tapeDirectory);
  const perfilGrabacion = perfilEscritorHilo();
  let lectores: LectoresCinta | undefined;
  /** El motivo con el que la simulación dio la cinta por perdida. */
  let errorCinta: string | undefined;
  let fatal: Error | undefined;
  const creadoEn = Date.now();
  let avance: OperacionWorker = { type: 'operacion', operacion: { tipo: 'arrancando', inicio: creadoEn, progresoEn: creadoEn }, medidaEn: performance.now() };
  let medicion: MedicionSalud = { saludMedidaEn: avance.medidaEn, salud: {
    estado: 'degradado', tick: 0, ticksPorSegundo: 0, segundosDesdeUltimoPaso: 0,
    ultimoGuardado: null, gpu: [], recargas: 0, diagnostico: DIAGNOSTICO_VACIO, operacion: null,
  } };
  let simulationPaused = false;
  let lastPublishMs = 0;
  let ultimoMotor: TelemetriaMotor | undefined;
  let ultimoRuntime: RuntimeStats | undefined;
  let ultimoRespaldo: unknown;
  let ultimaTraza: TrazaObservador = { vistasMotor: 0, pulsos: 0, espejos: 0, espejosSinDemanda: 0, espejosEnVueloOmitidos: 0, enVuelo: 0 };
  let clientesWs = 0;
  let clientesSinDemanda = 0;
  let suscriptoresEspejo = 0;
  let ultimaSolicitudEspejo = -Infinity;
  let actualizacionSolicitada = false;
  const espejoSiempre = options.espejoSiempre ?? process.env.CARTA_ESPEJO_SIEMPRE === '1';
  const espejoEspaciado = () => !!(options.observerOnly && !options.agencyEnabled && !espejoSiempre && mirror?.grabaCinta && !errorCinta);
  const visoresWs = () => espejoEspaciado() ? clientesWs - clientesSinDemanda : clientesWs;
  let closing = false, started = !options.manual, isReady = false;
  let nextId = 0;
  const calls = new Map<number, { resolve(value: unknown): void; reject(error: Error): void }>();
  const sessions = new Map<string, Session>();
  const validSessionHashes = new Set<string>();
  const pages = new Map<string, TilePage>();
  let activeKeys: World['chunks'] = Object.create(null);
  let pendingChunks = new Map<string, Chunk>();
  const scenery = new Map<string, Chunk>();
  const events = new EventEmitter();
  /** Los resúmenes del minimapa llegan con cada espejo; el worker los calcula desde las páginas proyectadas. */
  const atlas = new MinimapAtlas(), atlasBuilder = new WorldMapCache();
  let worldmapCache: { mirror: MirrorUpdate; version: number; value: WorldMapResponse } | undefined;
  let directoryCache: { mirror: MirrorUpdate; value: WorldDirectoryResponse } | undefined;
  let whispersCache: { mirror: MirrorUpdate; value: WhispersResponse } | undefined;
  function enviarControl(mensaje: SimControl) {
    if (workerExited || closing || fatal) return;
    try { worker.postMessage(mensaje); } catch { /* el worker ya se cerró */ }
  }
  function sincronizarDemanda(solicitarEspejo: boolean) {
    enviarControl({ type: 'demanda', visoresWs: visoresWs(), suscriptoresEspejo, ...(solicitarEspejo ? { solicitarEspejo: true } : {}) });
  }
  function solicitarEspejo() {
    if (!isReady || !started || closing || fatal || workerExited) return;
    const espaciado = espejoEspaciado();
    if (espaciado && actualizacionSolicitada) return;
    const ahora = performance.now();
    if (ahora - ultimaSolicitudEspejo < TURBO_MIRROR_MS) return;
    ultimaSolicitudEspejo = ahora;
    actualizacionSolicitada = espaciado;
    sincronizarDemanda(true);
  }
  events.on('newListener', (nombre: string | symbol) => {
    if (nombre === 'mirror') { suscriptoresEspejo++; sincronizarDemanda(true); }
  });
  events.on('removeListener', (nombre: string | symbol) => {
    if (nombre === 'mirror') { suscriptoresEspejo = Math.max(0, suscriptoresEspejo - 1); sincronizarDemanda(false); }
  });
  function loadedMirror(): MirrorUpdate {
    if (!mirror) throw new HttpError(503, 'El mundo todavía está cargando.');
    return mirror;
  }
  function worldmap(): WorldMapResponse {
    const current = loadedMirror();
    solicitarEspejo();
    // Chunks archived before this process started are discovered terrain too: read once, in bounded turns.
    if (archive) atlas.fillFromArchive(archive, current.view.tick);
    if (worldmapCache?.mirror === current && worldmapCache.version === atlas.version) return worldmapCache.value;
    const source = current.view;
    const value = atlasBuilder.buildResponse({ tick: source.tick, day: source.day ?? Math.floor(source.tick / TICKS_PER_DAY) + 1,
      discoveredChunks: source.discoveredChunks ?? 0, activeChunks: current.activeKeys.length, chunks: atlas.chunks(),
      people: source.people, communities: source.communities, animals: source.animals, whispers: source.whispers });
    worldmapCache = { mirror: current, version: atlas.version, value };
    return value;
  }
  /** El espejo trae la población completa (no se recorta a la cámara): el directorio es global. */
  function directory(): WorldDirectoryResponse {
    const current = loadedMirror();
    solicitarEspejo();
    if (directoryCache?.mirror !== current) directoryCache = { mirror: current, value: buildWorldDirectory(current.view) };
    return directoryCache.value;
  }
  function whispers(): WhispersResponse {
    const current = loadedMirror();
    solicitarEspejo();
    if (whispersCache?.mirror !== current)
      whispersCache = { mirror: current, value: { tick: current.view.tick, whispers: (current.view.whispers ?? []).map(w => ({ ...w })) } };
    return whispersCache.value;
  }
  let applying = Promise.resolve();
  let readyResolve!: () => void, readyReject!: (error: Error) => void;
  const ready = new Promise<void>((yes, no) => { readyResolve = yes; readyReject = no; });
  // Cerrar antes de que alguien espere `ready` no debe dejar un rechazo sin manejar.
  void ready.catch(() => undefined);
  function rpc<T>(method: string, ...args: unknown[]): Promise<T> {
    if (fatal) return Promise.reject(fatal);
    // Tras un cierre limpio nadie responde: una llamada tardía debe resolverse, nunca colgar a quien llama.
    if (workerExited) return Promise.reject(new HttpError(503, 'La simulación ya terminó.'));
    const id = ++nextId;
    return new Promise<T>((resolve, reject) => {
      calls.set(id, { resolve: value => resolve(value as T), reject });
      try { worker.postMessage({ type: 'rpc', id, method, args } satisfies SimRpc); }
      catch (error) { calls.delete(id); reject(error); }
    });
  }
  function fail(error: Error) {
    if (fatal) return;
    fatal = error;
    readyReject(error);
    for (const call of calls.values()) call.reject(error);
    calls.clear();
    for (const session of sessions.values()) Atomics.store(session.flag, 0, 0);
    sessions.clear();
    validSessionHashes.clear();
    events.emit('workerError', error);
    if (mirror) transport.broadcast();
  }
  function valid(hash: string) {
    const session = sessions.get(hash);
    if (fatal || !validSessionHashes.has(hash) || !session || session.expires <= Date.now() || Atomics.load(session.flag, 0) !== 1) {
      if (session) Atomics.store(session.flag, 0, 0);
      sessions.delete(hash); validSessionHashes.delete(hash); return false;
    }
    return true;
  }
  function sessionWrite(method: string, hash: string, ...args: unknown[]) {
    void rpc(method, hash, ...args).catch(error => {
      const session = sessions.get(hash);
      if (session) Atomics.store(session.flag, 0, 0);
      validSessionHashes.delete(hash);
      fail(error instanceof Error ? error : new Error('Session persistence failed.'));
    });
  }
  function chunkAt(key: string, cx: number, cy: number): Chunk {
    const pending = pendingChunks.get(key);
    if (pending) return pending;
    // No se cachean lecturas de archivo entre ticks: el único escritor puede retirar o revisitar una región.
    const saved = archive?.loadChunk(key, mirror!.view.tick);
    if (saved) return saved;
    let generated = scenery.get(key);
    if (!generated) {
      generated = generateChunk(mirror!.seed, cx, cy, mirror!.cuencas);
      if (scenery.size >= 128) scenery.delete(scenery.keys().next().value!);
      scenery.set(key, generated);
    }
    return generated;
  }
  function view(viewport?: Viewport): WorldView {
    if (!mirror) throw new HttpError(503, 'El mundo todavía está cargando.');
    const inicioProyeccion = performance.now();
    const v = normalizeViewport(viewport), source = mirror.view;
    const tiles: Tile[] = [], chunks = new Map<string, Chunk>();
    const places = new Map(source.places.map(p => [p.id, p]));
    for (let y = v.y; y < v.y + v.height; y++) for (let x = v.x; x < v.x + v.width; x++) {
      const cx = Math.floor(x / CHUNK_SIZE), cy = Math.floor(y / CHUNK_SIZE), key = `${cx},${cy}`;
      const index = (y - cy * CHUNK_SIZE) * CHUNK_SIZE + x - cx * CHUNK_SIZE;
      const page = pages.get(key);
      if (page) {
        if (!page.tiles) {
          const decoded = deserialize(page.data) as Tile[];
          page.tiles = [];
          for (const tile of decoded) page.tiles[(tile.y - cy * CHUNK_SIZE) * CHUNK_SIZE + tile.x - cx * CHUNK_SIZE] = tile;
        }
        const tile = page.tiles[index];
        if (tile) { tiles.push(tile); continue; }
      }
      let chunk = chunks.get(key);
      if (!chunk) {
        chunk = chunkAt(key, cx, cy); chunks.set(key, chunk);
        for (const place of chunk.places) places.set(place.id, place);
      }
      tiles.push(projectMirrorTile(initializeEcosystem(mirror.seed, chunk.tiles[index]!, mirror.cuencas)));
    }
    const visible = (p: { x: number; y: number }, margin = 0) => p.x >= v.x - margin && p.y >= v.y - margin
      && p.x < v.x + v.width + margin && p.y < v.y + v.height + margin;
    const people = source.people.filter(p => visible(p, 1)), visibleIds = new Set(people.map(p => p.id));
    const structures = [...source.structures ?? [], ...[...chunks.values()].flatMap(c => c.structures ?? legacyStructures(c.tiles, c.lastTick))].filter(s => estructuraVisible(s, v));
    const blueprintIds = new Set(structures.map(s => s.blueprintId));
    const projected: WorldView = { ...source, width: v.width, height: v.height, originX: v.x, originY: v.y, tiles, people,
      ...(source.lotes && { lotes: source.lotes.filter(l => visible(l)) }),
      places: [...places.values()].filter(p => visible(p)),
      animals: [...source.animals ?? [], ...[...chunks.values()].flatMap(c => (c.animals ?? []).map(a => projectAnimal(a, source.tick)))].filter(a => visible(a)),
      structures, blueprints: source.blueprints?.filter(b => blueprintIds.has(b.id)),
      communities: source.communities?.map(c => ({ ...c, members: c.members.filter(id => visibleIds.has(id)) })),
      technology: source.technology && { ...source.technology, items: source.technology.items.filter(i => visibleIds.has(i.ownerId)),
        ...(source.technology.knowledge ? { knowledge: source.technology.knowledge.filter(k => visibleIds.has(k.actorId)) } : {}) },
      regionesVivas: clavesVivasEn({ chunks: activeKeys }, v),
      ...(espejoEspaciado() && ultimoRuntime && medicion.salud.epoca === mirror.salud.epoca && { performance: ultimoRuntime }),
      ...((fatal || simulationPaused || mirror.failed) ? { paused: true, pauseReason: 'El mundo está en pausa. Se muestra el último paso completo.' } : {}) };
    if (projected.performance) projected.performance = { ...projected.performance, projectionMs: performance.now() - inicioProyeccion };
    return projected;
  }
  const backend: ReadOnlyBackend = {
    sessions: {
      sessionValid: valid,
      addSession(hash, expires) {
        if (!isReady || closing || fatal) throw new HttpError(503, 'El mundo todavía no está disponible.');
        const flag = new Int32Array(new SharedArrayBuffer(4)); flag[0] = 1;
        podarSesiones(sessions, validSessionHashes);
        sessions.set(hash, { expires, flag }); validSessionHashes.add(hash);
        sessionWrite('login', hash, expires, flag.buffer);
      },
      revoke(hash) {
        const hashes = hash ? [hash] : [...sessions.keys()];
        for (const id of hashes) {
          const session = sessions.get(id);
          if (session) Atomics.store(session.flag, 0, 0);
          sessions.delete(id); validSessionHashes.delete(id);
          sessionWrite('logout', id);
        }
      },
    },
    view,
    gesture: (gesture, hash) => {
      if (!valid(hash)) return Promise.reject(new HttpError(401, 'La sesión terminó.'));
      return rpc('gesture', gesture, hash);
    },
    person: id => rpc('personDetail', id),
    recipe: id => rpc('recipeDetail', id),
    regions: () => { solicitarEspejo(); return { tick: mirror?.view.tick ?? 0, regionesVivas: Object.keys(activeKeys) }; },
    motor: () => !simulationPaused && !fatal ? ultimoMotor ?? mirror?.motor : undefined,
    worldmap, directory, whispers,
    solicitarEspejo,
    get espejoEspaciado() { return espejoEspaciado(); },
    onClientesWs(total: number, sinDemanda: number) {
      const previo = visoresWs();
      clientesWs = total;
      clientesSinDemanda = sinDemanda;
      const actual = visoresWs();
      if (previo !== actual) sincronizarDemanda(!espejoEspaciado() && previo === 0 && actual > 0);
    },
    whisper: async (request: DivineWhisperRequest, hash: string): Promise<DivineWhisper> => {
      if (!valid(hash)) throw new HttpError(401, 'La sesión terminó.');
      // El worker vuelve a comprobar la sesión al aplicar el mensaje y dentro de la transacción de guardado,
      // y responde solo cuando ese guardado hizo COMMIT.
      const created = await rpc<DivineWhisper>('whisper', request, hash);
      // El paso que lo aplicó publicó su espejo ANTES de la respuesta (un puerto FIFO): cuando ese espejo
      // ya se aplicó, un GET /api/whispers o /api/worldmap siguiente ya muestra el susurro nuevo.
      await applying;
      return created;
    },
    salud(): SaludServidor {
      return saludDelEspejo(medicion, avance, !!fatal || simulationPaused || closing, performance.now());
    },
    get ready() { return isReady && !closing; },
    get runtime() { return ultimoRuntime ?? mirror?.view.performance ?? {} as RuntimeStats; },
    get deltas() { return mirror?.deltas ?? false; },
    get turbo() { return mirror?.turbo ?? turbo; },
    get failed() { return !!fatal || simulationPaused || !mirror || mirror.failed; },
    get respaldo() { return ultimoRespaldo ?? mirror?.respaldo; },
    // Hasta el primer espejo no se sabe de qué instancia es el mundo: la cinta de otra no se sirve ni un momento.
    get cinta(): ReadOnlyBackend['cinta'] {
      if (!mirror?.grabaCinta || !lectores) return undefined;
      return { directorio, estado: () => errorCinta ? 'error' : 'ok', leer: (peticion, gzip, senal) => lectores!.leer(peticion, { gzip, estado: errorCinta ? 'error' : 'ok',
        instancia: mirror?.view.instanceId, fondo: mirror && { seed: mirror.seed, cuencas: mirror.cuencas } }, senal) };
    },
  };
  // Valida credenciales y orígenes antes de crear el worker, para que un error de configuración no deje un hilo huérfano.
  const transport = createReadOnlyApp(options, backend);
  let moduleURL = new URL('./sim-worker.js', import.meta.url);
  const sourceLoader = new URL(import.meta.url).pathname.endsWith('.ts');
  if (sourceLoader && !existsSync(moduleURL)) moduleURL = new URL('./sim-worker.ts', import.meta.url);
  const worker = new Worker(`
    const { workerData } = require('node:worker_threads');
    (async () => {
      if (workerData.loaderURL) (await import(workerData.loaderURL)).register();
      await import(workerData.moduleURL);
    })().catch(error => { setImmediate(() => { throw error; }); });
  `, { eval: true, execArgv: [], name: 'carta-simulation',
    workerData: { role: 'carta-sim', moduleURL: moduleURL.href,
      loaderURL: sourceLoader ? import.meta.resolve('tsx/esm/api') : undefined,
      options: { worldPath: options.worldPath, commit: options.commit, seed: options.seed, params: options.params, tickMs: options.tickMs,
        deployment: options.deployment, testStepDelayMs: options.testStepDelayMs,
        turbo, tape: options.tape, tapeDirectory: options.tapeDirectory ? directorio : undefined,
        tapeTopeBytes: options.tapeTopeBytes, tapeSinCreditoMs: options.tapeSinCreditoMs,
        turboSaveIntervalMs: options.turboSaveIntervalMs,
        observerOnly: options.observerOnly, agencyEnabled: options.agencyEnabled,
        espejoSiempre } satisfies SimWorkerOptions } });
  let workerExited = false;
  const limpiarSesiones = setInterval(() => podarSesiones(sessions, validSessionHashes), 60_000);
  limpiarSesiones.unref();
  const exited = new Promise<void>(resolve => worker.once('exit', code => {
    clearInterval(limpiarSesiones);
    workerExited = true;
    if (!closing || calls.size) fail(new Error(`Simulation worker exited (code ${code}).`));
    resolve();
  }));
  worker.on('error', fail);
  async function applyMirror(update: MirrorUpdate) {
    try {
      if (options.testMirrorApplyDelayMs) await new Promise<void>(resolve => setTimeout(resolve, options.testMirrorApplyDelayMs));
      // Cede entre páginas acotadas: ni un censo completo puede monopolizar el HTTP.
      for (const page of update.pages) {
        if (closing) return;
        const values = deserialize(page.data) as unknown[];
        let destination: unknown[];
        if (page.field === 'pendingChunks') destination = update.pendingChunks;
        else if (page.field.startsWith('technology.')) {
          const field = page.field.slice('technology.'.length) as 'items' | 'recipes' | 'knowledge';
          destination = update.view.technology![field]!;
        } else destination = update.view[page.field as 'people']!;
        for (const value of values) destination.push(value);
        await new Promise<void>(resolve => setImmediate(resolve));
      }
      const next = Object.create(null) as Record<string, true>;
      for (const key of update.activeKeys) next[key] = true;
      for (const key of pages.keys()) if (!next[key]) pages.delete(key);
      for (const page of update.chunks) pages.set(page.key, { data: page.data });
      // Las regiones retiradas cruzan una vez; las claves dicen cuáles de las anteriores siguen pendientes de archivo.
      const pending = new Map<string, Chunk>();
      for (const key of update.pendingKeys) { const chunk = pendingChunks.get(key); if (chunk) pending.set(key, chunk); }
      for (const chunk of update.pendingChunks) pending.set(chunk.key, chunk);
      pendingChunks = pending;
      for (const entry of update.minimap ?? []) atlas.setActive(entry.key, entry.cells);
      atlas.retainActive(update.activeKeys);
      for (const chunk of update.pendingChunks) atlas.addKnown(chunk);
      activeKeys = update.activeChunks; mirror = update;
      if (update.grabaCinta) lectores ??= new LectoresCinta({ directorio, mundo: options.worldPath,
        topeBytes: options.tapeTopeBytes ?? CINTA.topeBytes, observerOnly: !!options.observerOnly, turbo: update.turbo ?? turbo, perfilGrabacion });
      if (isReady && !closing) transport.broadcast();
      events.emit('mirror', update.view.tick);
    } finally {
      enviarControl({ type: 'espejoAplicado', seq: update.seq });
    }
  }
  worker.on('message', (message: MirrorUpdate | PulsoWorker | SimReply | { type: string; [key: string]: unknown }) => {
    try {
      if (message.type === 'reply') {
        const reply = message as SimReply, call = calls.get(reply.id);
        if (!call) return;
        calls.delete(reply.id);
        if (reply.error) call.reject(new HttpError(reply.error.status, reply.error.message));
        else call.resolve(reply.value);
      } else if (message.type === 'pulso') {
        const pulse = message as PulsoWorker;
        medicion = { salud: pulse.salud, saludMedidaEn: pulse.saludMedidaEn };
        ultimoMotor = pulse.motor;
        ultimoRuntime = pulse.runtime;
        ultimoRespaldo = pulse.respaldo;
        ultimaTraza = pulse.traza;
        events.emit('pulso', pulse.salud.tick);
      } else if (message.type === 'mirror') {
        const update = message as MirrorUpdate;
        actualizacionSolicitada = false;
        // La salud no espera a que se reconstruya la proyección, que puede ocupar muchas vueltas.
        medicion = { salud: update.salud, saludMedidaEn: update.saludMedidaEn };
        ultimoMotor = update.motor;
        ultimoRuntime = update.view.performance;
        ultimoRespaldo = update.respaldo;
        ultimaTraza = update.traza;
        applying = applying.then(() => applyMirror(update));
        void applying.catch(fail);
      } else if (message.type === 'operacion') {
        avance = message as OperacionWorker;
      } else if (message.type === 'ready') {
        applying = applying.then(() => {
          if (!closing) {
            for (const entry of message.sessions as SessionMirror[]) {
              sessions.set(entry.hash, { expires: entry.expires, flag: new Int32Array(entry.validity) });
              validSessionHashes.add(entry.hash);
            }
            archive = new Store(options.worldPath, { readOnly: true });
            isReady = true;
            if (visoresWs() > 0 || suscriptoresEspejo > 0) sincronizarDemanda(false);
            readyResolve();
            if (started) void rpc('start').catch(fail);
          } else { isReady = true; readyResolve(); }
        });
        void applying.catch(fail);
      } else if (message.type === 'paused') {
        simulationPaused = true;
        events.emit('pausada', { tick: message.tick, motivo: message.motivo });
        if (mirror) transport.broadcast();
      } else if (message.type === 'cinta') {
        const previo = visoresWs();
        errorCinta = typeof message.error === 'string' ? message.error : undefined;
        if (previo !== visoresWs()) sincronizarDemanda(false);
      } else if (message.type === 'log') {
        if (options.deployment) {
          const log = message.level === 'warn' ? console.warn : console.info;
          log(JSON.stringify(message.value));
        }
      } else if (message.type === 'published') {
        lastPublishMs = message.ms as number;
      } else if (message.type === 'step-blocked') events.emit('step-blocked', message.tick);
    } catch (error) { fail(error instanceof Error ? error : new Error('Invalid simulation mirror.')); }
  });
  let closePromise: Promise<void> | undefined;
  return {
    server: transport.server, ready, events,
    start() { started = true; if (isReady && !closing) void rpc('start').catch(fail); },
    salud: () => backend.salud(),
    get runtime() { return backend.runtime; },
    get failed() { return backend.failed; },
    get workerThreadId() { return worker.threadId; },
    get workerExited() { return workerExited; },
    get publishMs() { return lastPublishMs; },
    /** Contadores de la ruta de observador (pulso ligero, espejos y contrapresión). */
    get observador(): TrazaObservador { return { ...ultimaTraza }; },
    worldmap, directory, whispers,
    whisper: (request: DivineWhisperRequest, hash: string) => backend.whisper!(request, hash),
    /** El worker escribe ahora los fotogramas de cinta en búfer (pruebas y lectores que necesitan el tick más nuevo). */
    flushTape(): Promise<{ enabled: boolean; frames: number; latestTick: number }> { return rpc('flushTape'); },
    close() {
      if (closePromise) return closePromise;
      closing = true;
      clearInterval(limpiarSesiones);
      closePromise = (async () => {
        try {
          await transport.close();
          await ready;
          if (!workerExited) await rpc('shutdown');
          await exited;
        } finally {
          try { await lectores?.close(); } finally {
            archive?.close();
            if (!workerExited) await worker.terminate();
          }
        }
      })();
      return closePromise;
    },
  };
}
