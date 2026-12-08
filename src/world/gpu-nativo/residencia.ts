// Gestor de tablas residentes en VRAM con confirmacion ligada a evento:
// subirSiSucia encola la copia pero NO confirma versionSubida; solo
// confirmar()/confirmarConEvento() tras completar el evento la marca.
// Cada subida pendiente lleva un ticket unico ligado a su evento y a
// su slot de staging, y una tabla no admite dos subidas pendientes.
import type { DispositivoGpu } from './dispositivo.js';
import type { StagingDoble } from './staging.js';

export interface TablaResidente {
  nombre: string;
  vramId: number;
  bytes: number;
  versionSubida: number;
  versionPendiente: number | null;
  rangosSuciosPendientes: { inicio: number; fin: number }[];
}
export interface TicketSubida {
  id: number;
  nombre: string;
  tabla: string;
  version: number;
  bufer: 0 | 1;
  stagingSlot: 0 | 1;
  rango: { inicio: number; fin: number };
  evId: number | null;
  bytes: number;
  completa: boolean;
  confirmado: boolean;
}

export interface ResultadoSubida {
  subida: boolean;
  bytes: number;
  ticket?: TicketSubida;
  pendiente?: boolean;
  ok?: boolean;
  nombre?: string;
  mensaje?: string;
}

export class ResidenciaVram {
  readonly #dispositivo: DispositivoGpu;
  readonly #tablas = new Map<string, TablaResidente>();
  readonly #pendientes = new Map<string, TicketSubida>();
  readonly #buferesOcupados = new Set<number>();
  #siguienteTicketId = 1;
  #cerrada = false;

  constructor(dispositivo: DispositivoGpu) { this.#dispositivo = dispositivo; }

  definirTabla(nombre: string, bytes: number): TablaResidente {
    if (this.#cerrada) throw new Error('ResidenciaVram cerrada');
    if (this.#tablas.has(nombre)) throw new Error(`tabla residente duplicada: ${nombre}`);
    const seg = this.#dispositivo.asignarVramSegura(bytes);
    if (!seg.ok) throw new Error(`GPU ${seg.error.nombre} (${seg.error.codigo}): ${seg.error.mensaje}`);
    const tabla: TablaResidente = { nombre, vramId: seg.vramId, bytes, versionSubida: -1, versionPendiente: null, rangosSuciosPendientes: [] };
    this.#tablas.set(nombre, tabla);
    return tabla;
  }
  definirTablaSegura(nombre: string, bytes: number): { ok: true; tabla: TablaResidente } | { ok: false; error: { nombre: string; mensaje: string } } {
    try { return { ok: true, tabla: this.definirTabla(nombre, bytes) }; } catch (e) { return { ok: false, error: { nombre: 'OOM_O_ERROR', mensaje: e instanceof Error ? e.message : String(e) } }; }
  }
  tabla(nombre: string): TablaResidente {
    const t = this.#tablas.get(nombre);
    if (t === undefined) throw new Error(`tabla residente desconocida: ${nombre}`);
    return t;
  }
  nombres(): string[] { return [...this.#tablas.keys()]; }
  estaSucia(nombre: string, versionActual: number): boolean { return this.tabla(nombre).versionSubida !== versionActual; }
  marcarVersionSubida(nombre: string, version: number): void { this.tabla(nombre).versionSubida = version; }
  ticketPendiente(nombre: string): TicketSubida | null { return this.#pendientes.get(nombre) ?? null; }
  buferOcupado(b: 0 | 1): boolean { return this.#buferesOcupados.has(b); }

  registrarSubidaPendiente(nombre: string, version: number, bufer: 0 | 1, bytes: number, completa = true, evId: number | null = null): TicketSubida {
    const t = this.tabla(nombre);
    if (this.#pendientes.has(nombre)) {
      const e = new Error(`SUBIDA_PENDIENTE: la tabla ${nombre} ya tiene una subida pendiente sin confirmar`) as Error & { nombre: string; ok: boolean };
      e.nombre = 'SUBIDA_PENDIENTE'; e.ok = false;
      throw e;
    }
    const ticket: TicketSubida = {
      id: this.#siguienteTicketId++, nombre, tabla: nombre, version, bufer, stagingSlot: bufer,
      rango: { inicio: 0, fin: bytes }, evId, bytes, completa, confirmado: false,
    };
    this.#pendientes.set(nombre, ticket);
    t.versionPendiente = version;
    if (!completa) t.rangosSuciosPendientes = [{ inicio: bytes, fin: t.bytes }];
    this.#buferesOcupados.add(bufer);
    return ticket;
  }
  #identidadValida(ticketOrNombre: TicketSubida | string, ticket: TicketSubida): boolean {
    if (typeof ticketOrNombre === 'string') return ticketOrNombre === ticket.tabla;
    if (ticketOrNombre.id !== ticket.id) return false;
    const tablaRef = ticketOrNombre.tabla ?? ticketOrNombre.nombre;
    if (tablaRef !== ticket.tabla) return false;
    if (ticketOrNombre.stagingSlot !== undefined && ticketOrNombre.stagingSlot !== ticket.stagingSlot) return false;
    if (ticketOrNombre.bufer !== undefined && ticketOrNombre.bufer !== ticket.bufer) return false;
    if (ticketOrNombre.evId !== null && ticketOrNombre.evId !== undefined && ticket.evId !== null && ticketOrNombre.evId !== ticket.evId) return false;
    return true;
  }
  /** Confirma solo si listo=true y la identidad del ticket es exacta. Libera el slot. */
  confirmar(ticketOrNombre: TicketSubida | string, listo = true): boolean {
    const nombre = typeof ticketOrNombre === 'string' ? ticketOrNombre : (ticketOrNombre.tabla ?? ticketOrNombre.nombre);
    const ticket = this.#pendientes.get(nombre);
    if (ticket === undefined) return false;
    if (!this.#identidadValida(ticketOrNombre, ticket)) return false;
    if (!listo) return false;
    if (ticket.evId !== null && !this.#dispositivo.consultarEvento(ticket.evId)) return false;
    const t = this.tabla(nombre);
    if (ticket.completa) { t.versionSubida = ticket.version; t.rangosSuciosPendientes = []; }
    else { t.rangosSuciosPendientes = [{ inicio: ticket.bytes, fin: t.bytes }]; }
    t.versionPendiente = null;
    ticket.confirmado = true;
    this.#pendientes.delete(nombre);
    this.#buferesOcupados.delete(ticket.stagingSlot);
    return true;
  }
  confirmarConEvento(ticketOrNombre: TicketSubida | string, evId: number): boolean {
    const nombre = typeof ticketOrNombre === 'string' ? ticketOrNombre : (ticketOrNombre.tabla ?? ticketOrNombre.nombre);
    const ticket = this.#pendientes.get(nombre);
    if (ticket === undefined) return false;
    if (!this.#identidadValida(ticketOrNombre, ticket)) return false;
    if (ticket.evId !== null && ticket.evId !== evId) return false;
    if (ticket.evId === null) ticket.evId = evId;
    const listo = this.#dispositivo.consultarEvento(evId);
    return this.confirmar(ticket, listo);
  }
  confirmarSubida(ticketOrNombre: TicketSubida | string, evId?: number): boolean {
    return evId === undefined ? this.confirmar(ticketOrNombre, true) : this.confirmarConEvento(ticketOrNombre, evId);
  }
  confirmarEvento(ticketOrNombre: TicketSubida | string, evId: number): boolean { return this.confirmarConEvento(ticketOrNombre, evId); }

  subirSiSucia(
    nombre: string,
    versionActual: number,
    datos: Uint8Array,
    staging: StagingDoble,
    bufer: 0 | 1,
    streamId = 0,
    evId: number | null = null,
  ): ResultadoSubida {
    const t = this.tabla(nombre);
    if (this.#pendientes.has(nombre)) {
      return { ok: false, nombre: 'SUBIDA_PENDIENTE', mensaje: `la tabla ${nombre} ya tiene una subida pendiente sin confirmar`, subida: false, bytes: 0 };
    }
    if (t.versionSubida === versionActual) return { subida: false, bytes: 0 };
    if (datos.byteLength > t.bytes) throw new Error(`datos mayores que la tabla ${nombre}`);
    if (datos.byteLength > staging.bytesPorBufer) throw new Error(`datos mayores que el staging para ${nombre}`);
    if (this.#buferesOcupados.has(bufer)) throw new Error(`bufer de staging ${bufer} ocupado por subida pendiente`);
    const regId = staging.regId;
    if (regId === null) throw new Error('staging no registrado: llama a staging.registrar() primero');
    staging.vista(bufer).set(datos.subarray(0, datos.byteLength));
    this.#dispositivo.copiarHtoD(t.vramId, 0, regId, staging.offsetEnRegistro(bufer), datos.byteLength, streamId);
    const completa = datos.byteLength >= t.bytes;
    const ticket = this.registrarSubidaPendiente(nombre, versionActual, bufer, datos.byteLength, completa, evId);
    return { subida: true, bytes: datos.byteLength, ticket, pendiente: true };
  }

  liberarTabla(nombre: string): boolean {
    const t = this.#tablas.get(nombre);
    if (t === undefined) return true;
    const ok = this.#dispositivo.liberarVram(t.vramId);
    if (!ok) return false;
    const pend = this.#pendientes.get(nombre);
    if (pend !== undefined) this.#buferesOcupados.delete(pend.stagingSlot);
    this.#tablas.delete(nombre);
    this.#pendientes.delete(nombre);
    return true;
  }
  cerrar(): boolean {
    if (this.#cerrada) return true;
    let todoOk = true;
    for (const nombre of [...this.#tablas.keys()]) { if (!this.liberarTabla(nombre)) todoOk = false; }
    if (!todoOk) return false;
    this.#cerrada = true;
    return true;
  }
}
