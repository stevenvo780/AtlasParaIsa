/**
 * Enlace del cliente con el mundo: estados, deltas, gestos, recetas y fichas.
 * El servidor es dueño del mundo; un gesto se reintenta con su id original y no se afirma lo que no llegó.
 */
import { PROTOCOL_VERSION, type ClientMessage, type Gesture, type GestureResult, type PersonDetail, type ServerMessage, type StateDelta, type TechnologyRecipe, type Viewport, type WorldView } from '../shared/types.js';
import { applyStateDelta } from '../shared/deltas.js';

/** Ventana de fusión de cámaras: 6–7 mensajes/s como máximo, bajo el cupo de 120 por 10 s del servidor. */
const VIEWPORT_COALESCE_MS = 150;
/** Estado del enlace con el servidor. */
export type ConnectionStatus = 'connecting' | 'live' | 'offline';
interface Callbacks {
  world: (world: WorldView) => void;
  result: (result: GestureResult) => void;
  status: (status: ConnectionStatus) => void;
  expired: () => void;
  error: (message: string) => void;
  pending: (pending: boolean) => void;
  /** Una definición nula significa que el servidor no pudo servirla, nunca que el procedimiento esté vacío. */
  recipe?: (id: string, recipe: TechnologyRecipe | null) => void;
  /** Una ficha nula significa que esa identidad no está en el mundo servido, nunca que no haya vivido nada. */
  persona?: (id: string, persona: PersonDetail | null) => void;
  /** La cabeza de la cinta avanzó: el servidor la anuncia cuando cambia y sustituye al sondeo de `/api/cinta/meta`. */
  cintaCabeza?: (cabeza: Extract<ServerMessage, { type: 'cintaCabeza' }>) => void;
}

/** El servidor es dueño del mundo. Reintenta un gesto con su id original. */
export class Connection {
  private socket: WebSocket | null = null;
  private retryTimer: ReturnType<typeof setTimeout> | undefined;
  private acknowledgementTimer: ReturnType<typeof setTimeout> | undefined;
  private silenceTimer: ReturnType<typeof setTimeout> | undefined;
  private viewportTimer: ReturnType<typeof setTimeout> | undefined;
  private viewport: Viewport | null = null;
  private viewportSignature = '';
  private retries = 0;
  private stopped = false;
  private sequence = -1;
  private operationalState = '';
  private pending: Gesture | null = null;
  private readonly requesting = new Set<string>();
  private readonly askedRecipes = new Set<string>();
  private readonly askedPeople = new Set<string>();
  private subscribeMs = 0;
  /** Última vista completa aplicada (base de los deltas). A lo sumo un `resync` en vuelo:
   * cada delta perdido nuevo pedía otro, y en un enlace lento eso gasta el cupo de mensajes del
   * servidor antes de que llegue el `state` que ya viene de camino. Lo limpia todo `state` aceptado. */
  private lastWorld: WorldView | null = null;
  private resyncPendiente = false;
  /** Tamaño (en caracteres UTF-16 ≈ bytes del JSON) y hora de llegada de los últimos estados recibidos.
   * Solo se mide; no cambia el protocolo ni lo que se pide al servidor. */
  private readonly received: { size: number; at: number }[] = [];
  /** Un `state` que el servidor manda en trozos (`/ws?ack=1`): cuántos marcos faltan y los recibidos. */
  private trozos: { total: number; partes: string[] } | null = null;
  /** La cámara que viajó en la URL del socket actual: al abrir solo se manda si cambió desde entonces. */
  private urlViewport = 'null';
  private status: ConnectionStatus = 'connecting';
  private browserOffline = false;
  /** Con la cinta activa el mundo llega del DVR; el socket sigue vivo (gestos, recetas, fichas) pero sus estados no se entregan. */
  private tapeMode = false;
  private readonly onOffline = (): void => {
    if (this.stopped) return;
    this.browserOffline = true;
    clearTimeout(this.retryTimer);
    clearTimeout(this.silenceTimer);
    clearTimeout(this.viewportTimer); this.viewportTimer = undefined;
    clearTimeout(this.acknowledgementTimer);
    this.updateStatus('offline');
    const previous = this.socket; this.socket = null; previous?.close();
  };
  private readonly onOnline = (): void => {
    if (this.stopped) return;
    this.browserOffline = false;
    clearTimeout(this.retryTimer);
    this.retries = 0;
    void this.connect();
  };
  constructor(private callbacks: Callbacks) {}

  /** Abre el socket y escucha si el navegador pierde o recupera la red. */
  start(): void {
    if (typeof window !== 'undefined') {
      window.addEventListener('offline', this.onOffline);
      window.addEventListener('online', this.onOnline);
    }
    void this.connect();
  }

  /** Cierra el socket y deja de reintentar. */
  stop(): void {
    this.stopped = true;
    clearTimeout(this.retryTimer);
    clearTimeout(this.acknowledgementTimer);
    clearTimeout(this.silenceTimer);
    clearTimeout(this.viewportTimer); this.viewportTimer = undefined;
    if (typeof window !== 'undefined') {
      window.removeEventListener('offline', this.onOffline);
      window.removeEventListener('online', this.onOnline);
    }
    this.socket?.close();
    this.socket = null;
    this.pending = null;
  }

  /** Envía un gesto si el enlace está en vivo y no hay otro pendiente. Devuelve si quedó en curso. */
  send(gesture: Gesture): boolean {
    if (this.stopped || this.status !== 'live' || this.pending) return false;
    this.pending = gesture;
    this.callbacks.pending(true);
    this.deliver();
    return true;
  }

  /** Con la cinta activa el servidor no empuja el mundo (cadencia de 1/h: el latido de aplicación
   * mantiene vivo el socket) en vez de recibir y descartar el 100 % en `accept`. El socket sigue abierto para
   * `persona`/`recipe`/`viewport`/`ack`, que no dependen de la cadencia. */
  private static readonly TAPE_THROTTLE_MS = 3_600_000;
  /** `true` si el servidor ya aplicó el freno de la cinta (hay que deshacerlo al volver al vivo). */
  private throttleEnviado = false;
  /** `true`: el mundo lo dicta la cinta (DVR). Los estados por WebSocket se siguen acusando y encadenando (el servidor no se
   * atasca) pero NO llegan a `callbacks.world`; recetas y fichas siguen pidiéndose por el mismo socket. Al volver a `false` se
   * restaura la cadencia (o se reabre el socket, que nace a ritmo normal), se pide un estado completo para reanudar
   * el modo vivo y se retransmite la cámara. */
  setTapeMode(enabled: boolean): void {
    if (this.tapeMode === enabled) return;
    this.tapeMode = enabled;
    if (this.stopped) return;
    if (enabled) {
      clearTimeout(this.viewportTimer); this.viewportTimer = undefined;
      // Frena los empujes del mundo; `persona`/`recipe` puntuales siguen pasando por el mismo socket.
      if (this.transmit({ type: 'suscripcion', intervaloMs: Connection.TAPE_THROTTLE_MS })) this.throttleEnviado = true;
      return;
    }
    this.resyncPendiente = false;
    if (this.throttleEnviado) {
      this.throttleEnviado = false;
      if (this.subscribeMs > 0) {
        // Había una cadencia pedida (modo ligero): se restaura sobre el mismo socket.
        this.transmit({ type: 'suscripcion', intervaloMs: this.subscribeMs });
      } else if (this.socket?.readyState === WebSocket.OPEN) {
        // Sin cadencia pedida el protocolo no tiene «volver al ritmo normal»: se reabre el socket,
        // que nace con `subscribeMs = 0` y trae un estado completo al conectar. La cámara viaja en la URL.
        const previo = this.socket; this.socket = null; this.trozos = null;
        previo.close();
        this.retries = 0;
        void this.connect();
        return;
      }
    }
    this.sendViewport();
    this.pedirResync();
  }

  /** Si el mundo mostrado lo dicta la cinta y los estados del socket no se entregan. */
  get isTapeMode(): boolean { return this.tapeMode; }

  /** La cámara solo cambia la proyección; la exploración la decide el servidor. */
  setViewport(viewport: Viewport): void {
    if (this.stopped || ![viewport.x, viewport.y, viewport.width, viewport.height].every(Number.isFinite)) return;
    const width = Math.max(1, Math.min(96, Math.ceil(viewport.width)));
    const height = Math.max(1, Math.min(64, Math.ceil(viewport.height)));
    const next = { x: Math.max(-10_000_000, Math.min(10_000_000 - width, Math.floor(viewport.x))), y: Math.max(-10_000_000, Math.min(10_000_000 - height, Math.floor(viewport.y))), width, height };
    if (JSON.stringify(next) === JSON.stringify(this.viewport)) return;
    this.viewport = next;
    if (this.tapeMode) return; // la cámara de la cinta la gestiona el DVR; el socket no proyecta nada que se vaya a mostrar
    // El temporizador no se reinicia con cada movimiento: un arrastre continuo lo rearmaría sin parar
    // y el servidor no vería la cámara hasta soltar (mapa vacío). Sale como mucho cada 150 ms y siempre
    // con la última cámara (los intermedios se funden). El terreno ya visto se pinta desde la caché del cliente.
    if (this.viewportTimer !== undefined) return;
    this.viewportTimer = setTimeout(() => { this.viewportTimer = undefined; this.sendViewport(); }, VIEWPORT_COALESCE_MS);
  }

  /** Modo ligero: pide al servidor una cadencia mínima para este cliente.
   * Se recuerda y se reenvía en cada reconexión, porque el servidor no la conserva entre sockets. */
  suscribir(intervaloMs: number): void {
    if (!Number.isFinite(intervaloMs) || intervaloMs < 0) return;
    this.subscribeMs = Math.floor(intervaloMs);
    if (!this.tapeMode) this.transmit({ type: 'suscripcion', intervaloMs: this.subscribeMs });
  }

  /** Los pasos de un procedimiento no viajan en la instantánea; se pide uno cada vez. */
  requestRecipe(id: string): boolean {
    if (this.stopped || !/^recipe-[1-9]\d{0,9}$/.test(id) || this.askedRecipes.has(id)) return false;
    if (!this.transmit({ type: 'recipe', id })) return false;
    this.askedRecipes.add(id);
    return true;
  }

  /** La consulta de una receta venció sin respuesta: se permite volver a pedirla. */
  releaseRecipe(id: string): void { this.askedRecipes.delete(id); }

  /** Experiencias, confianza y procedimientos recordados no viajan en la instantánea;
   * el inspector pide un habitante cada vez. */
  requestPersona(id: string): boolean {
    if (this.stopped || !/^[A-Za-z0-9_:-]{1,50}$/.test(id) || this.askedPeople.has(id)) return false;
    if (!this.transmit({ type: 'persona', id })) return false;
    this.askedPeople.add(id);
    return true;
  }

  /** Lo que este navegador recibe por actualización (media de las últimas 20) y cuántas llegan por segundo. */
  reception(): { lastBytes: number; meanBytes: number; perSecond: number | null } | null {
    if (!this.received.length) return null;
    const last = this.received.at(-1)!, first = this.received[0]!;
    const meanBytes = this.received.reduce((sum, item) => sum + item.size, 0) / this.received.length;
    const span = last.at - first.at;
    return { lastBytes: last.size, meanBytes, perSecond: this.received.length > 1 && span > 0 ? (this.received.length - 1) * 1000 / span : null };
  }

  private measure(size: number): void {
    this.received.push({ size, at: typeof performance !== 'undefined' ? performance.now() : Date.now() });
    if (this.received.length > 20) this.received.shift();
  }

  private transmit(message: ClientMessage): boolean {
    if (this.stopped || this.browserOffline || this.socket?.readyState !== WebSocket.OPEN) return false;
    this.socket.send(JSON.stringify(message));
    return true;
  }

  private sendViewport(): void {
    if (this.viewport) this.transmit({ type: 'viewport', viewport: this.viewport });
  }

  private updateStatus(status: ConnectionStatus): void {
    // Una pregunta hecha a un socket que murió nunca tuvo respuesta; dejarla pendiente silenciaría la siguiente.
    if (status !== 'live') { this.askedRecipes.clear(); this.askedPeople.clear(); }
    this.status = status;
    this.callbacks.status(status);
  }

  private accept(world: WorldView, reconnectSnapshot = false): void {
    const operationalState = `${!!world.paused}:${world.pauseReason ?? ''}`;
    const viewportSignature = `${world.originX ?? 0}:${world.originY ?? 0}:${world.width}:${world.height}`;
    if (this.stopped) return;
    if (world.version !== PROTOCOL_VERSION) {
      this.callbacks.error('Esta versión del mundo necesita que actualices la página.');
      this.stop();
      this.updateStatus('offline');
      return;
    }
    // Un `state` completo con la secuencia vigente (aunque se descarte por duplicado) ya repone la base.
    if (world.sequence >= this.sequence) this.resyncPendiente = false;
    if (!reconnectSnapshot && (world.sequence < this.sequence || (world.sequence === this.sequence && operationalState === this.operationalState && viewportSignature === this.viewportSignature))) return;
    this.sequence = world.sequence;
    this.lastWorld = world;
    this.resyncPendiente = false;
    this.operationalState = operationalState;
    this.viewportSignature = viewportSignature;
    if (this.tapeMode) return; // El mostrado es el de la cinta; con el freno de cadencia casi no llegan (el que llegue en vuelo se descarta aquí)
    this.callbacks.world(world);
  }

  /** Pide un `state` completo de recuperación, una sola vez hasta que llegue y se acepte. Si el
   * envío no salió (socket aún cerrado) no queda marcado: el siguiente delta perdido reintenta y,
   * en una reconexión, `getWorld` ya trae un estado completo que repone la base. */
  private pedirResync(): void {
    if (this.resyncPendiente) return;
    if (this.transmit(this.viewport ? { type: 'resync', viewport: this.viewport } : { type: 'resync' })) this.resyncPendiente = true;
  }

  /** Aplica un delta sobre la base aplicada, sin fugas ni parpadeos: mientras la base no
   * coincida no se emite ningún mundo nuevo (la última vista buena se queda), un delta ya aplicado
   * no se acusa otra vez (un `ack` viejo forzaría un `state` completo en el servidor) y un delta
   * que no se puede aplicar se trata como base perdida, no como mundo a medias. La cadena manda:
   * un delta genuino encadena siempre con `baseSequence` igual a la secuencia aplicada —también el
   * de un mismo paso (pausa al mismo tick), que se aplica y se acusa—, mientras que la repetición
   * del delta que ya nos trajo hasta aquí llega con la base anterior y se descarta en silencio. */
  private acceptDelta(delta: StateDelta, size: number): void {
    if (this.stopped) return;
    if (!Number.isSafeInteger(delta.sequence) || !Number.isSafeInteger(delta.baseSequence)) { this.pedirResync(); return; }
    if (this.lastWorld && delta.sequence < this.sequence) return;
    if (this.lastWorld && delta.sequence === this.sequence && delta.baseSequence !== this.sequence) return;
    if (!this.lastWorld || delta.baseSequence !== this.sequence) { this.pedirResync(); return; }
    let world: WorldView;
    try { world = applyStateDelta(this.lastWorld, delta); } catch { this.pedirResync(); return; }
    this.transmit({ type: 'ack', sequence: delta.sequence });
    this.measure(size);
    this.accept(world);
  }

  private result(result: GestureResult): void {
    if (this.stopped || result.id !== this.pending?.id) return;
    clearTimeout(this.acknowledgementTimer);
    this.pending = null;
    this.callbacks.pending(false);
    this.callbacks.result(result);
  }

  private expire(): void {
    if (this.stopped) return;
    this.stop();
    this.callbacks.expired();
  }

  private async getWorld(): Promise<boolean> {
    const query = this.viewport ? `?${new URLSearchParams(Object.entries(this.viewport).map(([key, value]) => [key, String(value)]))}` : '';
    const response = await fetch(`/api/world${query}`, { credentials: 'same-origin', cache: 'no-store', signal: AbortSignal.timeout(10_000) });
    if (response.status === 401 || response.status === 403) { this.expire(); return false; }
    if (!response.ok) throw new Error('El mundo no está disponible todavía.');
    this.accept(await response.json() as WorldView, true);
    return !this.stopped;
  }

  private async connect(): Promise<void> {
    if (this.stopped || this.browserOffline) return;
    this.updateStatus(this.retries ? 'offline' : 'connecting');
    try {
      // En cinta el primer fotograma y la sesión los comprueba el DVR. El socket
      // trae su propia base inicial, así que la instantánea HTTP se descartaría.
      if ((!this.tapeMode && !await this.getWorld()) || this.stopped || this.browserOffline) return;
      const protocol = location.protocol === 'https:' ? 'wss:' : 'ws:';
      // `ack=1`: este cliente acusa cada `state` y el servidor nunca le tiene más de uno en vuelo
      // (contrapresión: por un enlace lento recibe menos estados, siempre el más reciente, en vez
      // de acumular retraso hasta que el latido corta). La cámara ya conocida viaja en la URL para
      // que el primer `state` sea el de esta pantalla y no la vista por defecto.
      const query = new URLSearchParams({ ack: '1', ...(this.viewport ? Object.fromEntries(Object.entries(this.viewport).map(([key, value]) => [key, String(value)])) : {}) });
      const socket = new WebSocket(`${protocol}//${location.host}/ws?${query}`);
      this.socket = socket;
      this.trozos = null; this.urlViewport = JSON.stringify(this.viewport);
      this.watchSilence();
      socket.onopen = () => {
        if (this.stopped || this.socket !== socket) { socket.close(); return; }
        this.retries = 0;
        this.updateStatus('live');
        this.watchSilence();
        // Con la cinta activa el freno va primero (una reconexión en cinta nace a ritmo normal).
        if (this.tapeMode) { if (this.transmit({ type: 'suscripcion', intervaloMs: Connection.TAPE_THROTTLE_MS })) this.throttleEnviado = true; }
        else if (this.subscribeMs) this.transmit({ type: 'suscripcion', intervaloMs: this.subscribeMs });
        // La cámara de la URL ya sirvió el primer `state`; repetirla pediría otro igual.
        if (!this.tapeMode && JSON.stringify(this.viewport) !== this.urlViewport) this.sendViewport();
        if (this.pending) this.deliver();
      };
      socket.onmessage = (event: MessageEvent<string>) => {
        if (this.stopped || this.socket !== socket) return;
        // Cualquier marco rearma el silencio: un trozo de un `state` grande o un latido demuestran
        // que la conexión vive aunque el `state` entero tarde más de 8 s por un enlace lento.
        this.watchSilence();
        let data = event.data;
        if (this.trozos) {
          this.trozos.partes.push(data);
          if (this.trozos.partes.length < this.trozos.total) return;
          data = this.trozos.partes.join(''); this.trozos = null;
        }
        try {
          const message = JSON.parse(data) as ServerMessage;
          if (message.type === 'trozos') {
            if (Number.isInteger(message.partes) && message.partes > 0 && message.partes <= 4096) this.trozos = { total: message.partes, partes: [] };
            return;
          }
          if (message.type === 'state') {
            // El acuse sale antes de dibujar: mide el enlace, no el render, y libera el siguiente.
            this.transmit({ type: 'ack', sequence: message.world.sequence });
            // Se mide el `state` entero ya reensamblado, no el último trozo que lo completó.
            this.measure(data.length); this.accept(message.world);
          }
          else if (message.type === 'state-delta') this.acceptDelta(message, data.length);
          else if (message.type === 'result') this.result(message.result);
          else if (message.type === 'recipe') { this.askedRecipes.delete(message.id); this.callbacks.recipe?.(message.id, message.recipe); }
          else if (message.type === 'persona') { this.askedPeople.delete(message.id); this.callbacks.persona?.(message.id, message.persona); }
          else if (message.type === 'cintaCabeza') this.callbacks.cintaCabeza?.(message);
          else if (message.type === 'error') this.callbacks.error(message.message);
        } catch { this.callbacks.error('No pudimos leer una actualización. Esperamos la siguiente.'); }
      };
      socket.onerror = () => socket.close();
      socket.onclose = (event) => {
        if (this.stopped || this.socket !== socket) return;
        clearTimeout(this.silenceTimer);
        this.socket = null; this.trozos = null;
        if (event.code === 1008 || event.code === 4001 || event.code === 4401) { this.expire(); return; }
        this.scheduleReconnect();
      };
    } catch {
      if (!this.stopped) this.scheduleReconnect();
    }
  }

  private scheduleReconnect(): void {
    clearTimeout(this.retryTimer);
    clearTimeout(this.acknowledgementTimer);
    this.updateStatus('offline');
    if (this.browserOffline || this.stopped) return;
    const delay = Math.min(30_000, 1000 * 2 ** Math.min(this.retries++, 5));
    this.retryTimer = setTimeout(() => void this.connect(), delay);
  }

  private watchSilence(): void {
    clearTimeout(this.silenceTimer);
    this.silenceTimer = setTimeout(() => {
      if (this.stopped || this.browserOffline) return;
      const previous = this.socket; this.socket = null; previous?.close();
      this.scheduleReconnect();
    }, 8000);
  }

  private deliver(): void {
    if (!this.pending || this.stopped) return;
    if (this.transmit({ type: 'gesture', gesture: this.pending })) {
      clearTimeout(this.acknowledgementTimer);
      this.acknowledgementTimer = setTimeout(() => void this.deliverHttp(), 6000);
    } else void this.deliverHttp();
  }

  private async deliverHttp(): Promise<void> {
    if (!this.pending || this.stopped || this.requesting.has(this.pending.id)) return;
    const gesture = this.pending;
    this.requesting.add(gesture.id);
    try {
      const response = await fetch('/api/gesture', {
        method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(gesture),
        signal: AbortSignal.timeout(10_000),
      });
      if (this.stopped || this.pending?.id !== gesture.id) return;
      if (response.status === 401 || response.status === 403) { this.expire(); return; }
      const body = await response.json() as GestureResult & { error?: string };
      if (this.stopped || this.pending?.id !== gesture.id) return;
      if (typeof body.accepted === 'boolean' && body.id === gesture.id) this.result(body);
      else {
        // Una petición mal formada no es un gesto persistido; nunca se afirma que se aplicó.
        if (response.status >= 400 && response.status < 500) {
          this.pending = null;
          this.callbacks.pending(false);
          this.callbacks.error(body.error ?? 'El servidor no pudo aceptar este gesto.');
        } else throw new Error('El gesto sigue sin confirmación.');
      }
    } catch {
      if (this.stopped || this.pending?.id !== gesture.id) return;
      this.callbacks.error('Aún no tenemos confirmación. Al reconectar consultaremos el mismo gesto, sin duplicarlo.');
      if (this.socket) this.socket.close();
      else this.scheduleReconnect();
    } finally { this.requesting.delete(gesture.id); }
  }
}
