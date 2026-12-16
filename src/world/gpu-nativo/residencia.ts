/**
 * Tablas residentes en VRAM. La copia HtoD y su evento CUDA van al mismo stream;
 * versionSubida solo se publica cuando ese evento queda confirmado.
 */
import type { DispositivoGpu } from './dispositivo.js';
import type { StagingDoble } from './staging.js';

/** Vista inmutable (copia congelada) de una tabla residente: mutarla no altera el estado interno. */
export interface TablaResidente {
  readonly nombre: string;
  readonly vramId: number;
  readonly bytes: number;
  /** Version completa vigente en VRAM; -1 si no hay ninguna (nunca subida o invalidada por una copia parcial). */
  readonly versionSubida: number;
  readonly versionPendiente: number | null;
  readonly rangosSuciosPendientes: readonly { readonly inicio: number; readonly fin: number }[];
}
interface TablaInterna {
  nombre: string;
  vramId: number;
  bytes: number;
  versionSubida: number;
  versionPendiente: number | null;
  rangosSuciosPendientes: { inicio: number; fin: number }[];
}

/** Token opaco y congelado de una subida pendiente. Solo `id` (un symbol unico). */
export interface TokenSubida { readonly id: symbol }
/** Alias de compatibilidad: el ticket que ve el llamador ES el token opaco. */
export type TicketSubida = TokenSubida;

/** Vista de solo lectura (copia) del estado interno de una subida, para diagnostico. */
export interface InfoSubida {
  readonly tabla: string;
  readonly version: number;
  readonly rango: { readonly inicio: number; readonly fin: number };
  readonly stagingSlot: 0 | 1;
  readonly streamId: number;
  readonly completa: boolean;
  readonly confirmado: boolean;
}

interface TicketInterno {
  readonly token: TokenSubida;
  readonly tabla: string;
  readonly version: number;
  readonly rango: { inicio: number; fin: number };
  readonly stagingSlot: 0 | 1;
  readonly evId: number;
  readonly streamId: number;
  readonly bytes: number;
  readonly completa: boolean;
  confirmado: boolean;
}

/** Resultado de subirSiSucia: copia encolada, ya vigente, o rechazo con ok:false. */
export interface ResultadoSubida {
  subida: boolean;
  bytes: number;
  ticket?: TokenSubida;
  pendiente?: boolean;
  ok?: boolean;
  nombre?: string;
  mensaje?: string;
}

/**
 * Gestor de tablas residentes en VRAM con confirmacion ligada a un evento CUDA
 * que ESTA clase graba en el mismo stream de la copia. subirSiSucia encola la
 * copia y registra inmediatamente el evento; versionSubida solo se publica
 * cuando CUDA confirma ese evento (consultarEvento/esperarEvento). Todo el
 * estado del ticket (tabla, version, rango, slot de staging, evento, stream)
 * vive en un Map privado; el llamador solo recibe un token opaco congelado
 * que no se puede mutar ni ligar a otro evento.
 */
export class ResidenciaVram {
  readonly #dispositivo: DispositivoGpu;
  readonly #tablas = new Map<string, TablaInterna>();
  readonly #tickets = new Map<symbol, TicketInterno>();
  readonly #pendientePorTabla = new Map<string, symbol>();
  readonly #buferesOcupados = new Set<number>();
  readonly #buferesEnvenenados = new Set<number>();
  readonly #eventosLibres: number[] = [];
  #cerrada = false;

  constructor(dispositivo: DispositivoGpu) { this.#dispositivo = dispositivo; }

  /** Reserva VRAM y deja la tabla con versionSubida -1 (nada confirmado aun). */
  definirTabla(nombre: string, bytes: number): TablaResidente {
    if (this.#cerrada) throw new Error('ResidenciaVram cerrada');
    if (this.#tablas.has(nombre)) throw new Error(`tabla residente duplicada: ${nombre}`);
    const seg = this.#dispositivo.asignarVramSegura(bytes);
    if (!seg.ok) throw new Error(`GPU ${seg.error.nombre} (${seg.error.codigo}): ${seg.error.mensaje}`);
    const tabla: TablaInterna = { nombre, vramId: seg.vramId, bytes, versionSubida: -1, versionPendiente: null, rangosSuciosPendientes: [] };
    this.#tablas.set(nombre, tabla);
    return this.#vista(tabla);
  }
  /** Igual que definirTabla, pero devuelve ok:false en vez de lanzar. */
  definirTablaSegura(nombre: string, bytes: number): { ok: true; tabla: TablaResidente } | { ok: false; error: { nombre: string; mensaje: string } } {
    try { return { ok: true, tabla: this.definirTabla(nombre, bytes) }; } catch (e) { return { ok: false, error: { nombre: 'OOM_O_ERROR', mensaje: e instanceof Error ? e.message : String(e) } }; }
  }
  /** Copia congelada del estado de la tabla; el llamador nunca recibe el objeto interno. */
  tabla(nombre: string): TablaResidente { return this.#vista(this.#interna(nombre)); }
  /** Nombres de las tablas definidas, en orden de alta. */
  nombres(): string[] { return [...this.#tablas.keys()]; }
  /** true si la version confirmada en VRAM no es versionActual. */
  estaSucia(nombre: string, versionActual: number): boolean { return this.#interna(nombre).versionSubida !== versionActual; }
  // `versionSubida` solo la publica #publicar, tras confirmar el evento CUDA ligado a una subida completa:
  // no existe ninguna API publica para fijarla a mano.
  #interna(nombre: string): TablaInterna {
    const t = this.#tablas.get(nombre);
    if (t === undefined) throw new Error(`tabla residente desconocida: ${nombre}`);
    return t;
  }
  #vista(t: TablaInterna): TablaResidente {
    return Object.freeze({
      nombre: t.nombre, vramId: t.vramId, bytes: t.bytes, versionSubida: t.versionSubida, versionPendiente: t.versionPendiente,
      rangosSuciosPendientes: Object.freeze(t.rangosSuciosPendientes.map((r) => Object.freeze({ inicio: r.inicio, fin: r.fin }))),
    });
  }
  /** Token de la subida pendiente de la tabla, o null. */
  ticketPendiente(nombre: string): TokenSubida | null {
    const id = this.#pendientePorTabla.get(nombre);
    return id === undefined ? null : (this.#tickets.get(id)?.token ?? null);
  }
  /** Copia de solo lectura del estado de una subida; null si el token no es de una subida viva. */
  inspeccionar(token: TokenSubida): InfoSubida | null {
    const t = this.#resolver(token);
    if (t === null) return null;
    return Object.freeze({
      tabla: t.tabla, version: t.version, rango: Object.freeze({ inicio: t.rango.inicio, fin: t.rango.fin }),
      stagingSlot: t.stagingSlot, streamId: t.streamId, completa: t.completa, confirmado: t.confirmado,
    });
  }
  /** true si el slot de staging tiene una subida en vuelo o quedo envenenado. */
  buferOcupado(b: 0 | 1): boolean { return this.#buferesOcupados.has(b) || this.#buferesEnvenenados.has(b); }

  /** Resuelve un token a su ticket interno: solo el objeto exacto que emitimos (no copias ni clones). */
  #resolver(token: TokenSubida | null | undefined): TicketInterno | null {
    if (token === null || token === undefined || typeof token !== 'object') return null;
    const t = this.#tickets.get(token.id);
    if (t === undefined || t.token !== token || t.confirmado) return null;
    return t;
  }
  #tomarEvento(): number {
    const e = this.#eventosLibres.pop();
    return e !== undefined ? e : this.#dispositivo.crearEvento();
  }
  #publicar(t: TicketInterno): boolean {
    const tabla = this.#tablas.get(t.tabla);
    if (tabla === undefined) return false;
    if (t.completa) { tabla.versionSubida = t.version; tabla.rangosSuciosPendientes = []; }
    else {
      // Una copia parcial ya mutó parte de los bytes en VRAM: la version completa anterior deja de ser vigente
      // hasta que otra subida completa se confirme.
      if (t.version !== tabla.versionSubida) tabla.versionSubida = -1;
      tabla.rangosSuciosPendientes = [{ inicio: t.bytes, fin: tabla.bytes }];
    }
    tabla.versionPendiente = null;
    t.confirmado = true;
    this.#tickets.delete(t.token.id);
    this.#pendientePorTabla.delete(t.tabla);
    this.#buferesOcupados.delete(t.stagingSlot);
    this.#eventosLibres.push(t.evId);
    return true;
  }

  /**
   * Confirma sin bloquear: SOLO si CUDA informa que el evento ligado a la subida
   * ya completo. Si el evento no completo (o la consulta falla) no publica la
   * version ni libera el slot de staging.
   */
  confirmar(token: TokenSubida): boolean {
    const t = this.#resolver(token);
    if (t === null) return false;
    let completado: boolean;
    try { completado = this.#dispositivo.consultarEvento(t.evId); } catch { return false; }
    if (completado !== true) return false;
    return this.#publicar(t);
  }
  /** Espera (bloqueando) el evento ligado y confirma solo si CUDA confirma que completo. */
  esperarYConfirmar(token: TokenSubida): boolean {
    const t = this.#resolver(token);
    if (t === null) return false;
    try { this.#dispositivo.esperarEvento(t.evId); } catch { return false; }
    let completado: boolean;
    try { completado = this.#dispositivo.consultarEvento(t.evId); } catch { return false; }
    if (completado !== true) return false;
    return this.#publicar(t);
  }

  /**
   * Encola el HtoD si versionActual no esta vigente y graba el evento en el mismo stream.
   * No publica versionSubida: eso queda para confirmar o esperarYConfirmar.
   */
  subirSiSucia(
    nombre: string,
    versionActual: number,
    datos: Uint8Array,
    staging: StagingDoble,
    bufer: 0 | 1,
    streamId = 0,
  ): ResultadoSubida {
    const t = this.#interna(nombre);
    if (this.#pendientePorTabla.has(nombre)) {
      return { ok: false, nombre: 'SUBIDA_PENDIENTE', mensaje: `la tabla ${nombre} ya tiene una subida pendiente sin confirmar`, subida: false, bytes: 0 };
    }
    if (t.versionSubida === versionActual) return { subida: false, bytes: 0 };
    if (datos.byteLength > t.bytes) throw new Error(`datos mayores que la tabla ${nombre}`);
    if (datos.byteLength > staging.bytesPorBufer) throw new Error(`datos mayores que el staging para ${nombre}`);
    if (this.buferOcupado(bufer)) throw new Error(`bufer de staging ${bufer} ocupado por subida pendiente`);
    const regId = staging.regId;
    if (regId === null) throw new Error('staging no registrado: llama a staging.registrar() primero');
    // El evento se obtiene ANTES de encolar (un fallo aqui no deja copias sueltas) y se graba en el
    // MISMO stream justo despues de la copia: marca exactamente el final de esta subida.
    const evId = this.#tomarEvento();
    staging.vista(bufer).set(datos.subarray(0, datos.byteLength));
    try {
      this.#dispositivo.copiarHtoD(t.vramId, 0, regId, staging.offsetEnRegistro(bufer), datos.byteLength, streamId);
    } catch (e) {
      this.#eventosLibres.push(evId); // nada se encolo: el evento sigue sin grabar y es reutilizable
      throw e;
    }
    // Desde que una copia PARCIAL esta encolada, los bytes de la tabla pueden ser una mezcla: la version completa
    // previa ya no se puede dar por vigente (ni mientras la copia vuela, ni si luego falla grabar su evento).
    t.versionSubida = -1; // cualquier copia encolada (completa o parcial) sobrescribe VRAM: la version anterior deja de ser vigente hasta confirmar su evento
    try {
      this.#dispositivo.grabarEvento(evId, streamId);
    } catch (e) {
      // La copia ya esta en vuelo y no hay evento que la acote: se drena el stream; si tampoco se puede,
      // el slot queda envenenado (nunca se reutiliza) para no pisar un staging que el DMA aun lee.
      let drenado = false;
      try { this.#dispositivo.sincronizarStream(streamId); drenado = true; } catch { /* envenenar */ }
      if (drenado) this.#eventosLibres.push(evId); else this.#buferesEnvenenados.add(bufer);
      throw e;
    }
    const token: TokenSubida = Object.freeze({ id: Symbol(`subida:${nombre}:${versionActual}`) });
    const completa = datos.byteLength >= t.bytes;
    const ticket: TicketInterno = {
      token, tabla: nombre, version: versionActual, rango: { inicio: 0, fin: datos.byteLength }, stagingSlot: bufer,
      evId, streamId, bytes: datos.byteLength, completa, confirmado: false,
    };
    this.#tickets.set(token.id, ticket);
    this.#pendientePorTabla.set(nombre, token.id);
    this.#buferesOcupados.add(bufer);
    t.versionPendiente = versionActual;
    if (!completa) t.rangosSuciosPendientes = [{ inicio: datos.byteLength, fin: t.bytes }];
    return { subida: true, bytes: datos.byteLength, ticket: token, pendiente: true };
  }

  /** Espera la copia pendiente, si la hay, y libera la VRAM. false si CUDA no termina. */
  liberarTabla(nombre: string): boolean {
    const t = this.#tablas.get(nombre);
    if (t === undefined) return true;
    const id = this.#pendientePorTabla.get(nombre);
    const pend = id === undefined ? undefined : this.#tickets.get(id);
    // Con una subida pendiente la VRAM no se libera hasta que su copia termino de verdad.
    if (pend !== undefined) { try { this.#dispositivo.esperarEvento(pend.evId); } catch { return false; } }
    const ok = this.#dispositivo.liberarVram(t.vramId);
    if (!ok) return false;
    if (pend !== undefined) {
      this.#buferesOcupados.delete(pend.stagingSlot);
      this.#tickets.delete(pend.token.id);
      this.#eventosLibres.push(pend.evId);
    }
    this.#pendientePorTabla.delete(nombre);
    this.#tablas.delete(nombre);
    return true;
  }
  /** Libera todas las tablas. false si alguna copia no pudo esperarse. */
  cerrar(): boolean {
    if (this.#cerrada) return true;
    let todoOk = true;
    for (const nombre of [...this.#tablas.keys()]) { if (!this.liberarTabla(nombre)) todoOk = false; }
    if (!todoOk) return false;
    this.#cerrada = true;
    return true;
  }
}
