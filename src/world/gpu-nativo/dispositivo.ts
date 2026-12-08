// Ciclo de vida seguro de un dispositivo GPU: apertura perezosa con
// piso de VRAM libre y cerrar() idempotente que libera todo lo creado
// a traves del asa (modulos, streams, eventos, VRAM y registros host
// asociados) antes de soltar el contexto primario.
import {
  cargarAddon, listarDispositivos, type ArgKernel, type DispositivoInfo,
  type ErrorGpu, type Resultado,
} from './addon.js';

export const VRAM_MIN_LIBRE_DEFECTO = 512 * 1024 * 1024;

export interface OpcionesDispositivo {
  vramMinLibreBytes?: number;
}

export type AperturaDispositivo =
  | { ok: true; dispositivo: DispositivoGpu }
  | { ok: false; error: ErrorGpu & { vramLibre?: number; vramTotal?: number } };

export function listar(): DispositivoInfo[] {
  return listarDispositivos();
}

function errorSinAddon(): ErrorGpu {
  return { ok: false, codigo: -2, nombre: 'ADDON_NO_DISPONIBLE', mensaje: 'atlas_gpu.node no cargado o libcuda ausente' };
}

function exigir<T extends object>(r: Resultado<T>): asserts r is { ok: true } & T {
  if (!r.ok) throw new Error(`GPU ${r.nombre} (${r.codigo}): ${r.mensaje}`);
}

export class DispositivoGpu {
  readonly indice: number;
  readonly devId: number;
  readonly vramLibreAlAbrir: number;
  #cerrado = false;
  readonly #vram = new Set<number>();
  readonly #streams = new Set<number>();
  readonly #eventos = new Set<number>();
  readonly #modulos = new Set<number>();
  readonly #hosts = new Set<number>();

  private constructor(indice: number, devId: number, vramLibre: number) {
    this.indice = indice;
    this.devId = devId;
    this.vramLibreAlAbrir = vramLibre;
  }

  get cerrado(): boolean { return this.#cerrado; }

  /** Apertura perezosa: devuelve { ok:false } sin lanzar si no hay VRAM o CUDA. */
  static abrir(indice = 0, opciones: OpcionesDispositivo = {}): AperturaDispositivo {
    const addon = cargarAddon();
    if (addon === null) return { ok: false, error: errorSinAddon() };
    let r: ReturnType<typeof addon.abrirDispositivo>;
    try {
      r = addon.abrirDispositivo(indice, opciones.vramMinLibreBytes ?? VRAM_MIN_LIBRE_DEFECTO);
    } catch (e) {
      return { ok: false, error: { ok: false, codigo: -3, nombre: 'EXCEPCION', mensaje: e instanceof Error ? e.message : String(e) } };
    }
    if (!r.ok) return { ok: false, error: r as ErrorGpu & { vramLibre?: number } };
    return { ok: true, dispositivo: new DispositivoGpu(r.indice, r.devId, r.vramLibre) };
  }

  #addon() {
    const addon = cargarAddon();
    if (addon === null || this.#cerrado) throw new Error('DispositivoGpu cerrado o addon ausente');
    return addon;
  }

  asignarVram(bytes: number): number {
    const r = this.#addon().asignarVram(this.devId, bytes); exigir(r);
    this.#vram.add(r.vramId); return r.vramId;
  }
  liberarVram(vramId: number): void {
    if (this.#cerrado) return;
    this.#vram.delete(vramId);
    cargarAddon()?.liberarVram(vramId);
  }
  crearStream(): number {
    const r = this.#addon().crearStream(this.devId); exigir(r);
    this.#streams.add(r.streamId); return r.streamId;
  }
  destruirStream(streamId: number): void {
    if (this.#cerrado) return;
    this.#streams.delete(streamId);
    cargarAddon()?.destruirStream(streamId);
  }
  crearEvento(): number {
    const r = this.#addon().crearEvento(this.devId); exigir(r);
    this.#eventos.add(r.evId); return r.evId;
  }
  destruirEvento(evId: number): void {
    if (this.#cerrado) return;
    this.#eventos.delete(evId);
    cargarAddon()?.destruirEvento(evId);
  }
  cargarPtx(ptx: string, funciones: string[]): { modId: number; fnIdPorNombre: Map<string, number> } {
    const r = this.#addon().cargarPtx(this.devId, ptx, funciones); exigir(r);
    this.#modulos.add(r.modId);
    return { modId: r.modId, fnIdPorNombre: new Map(r.funciones.map((f) => [f.nombre, f.fnId])) };
  }
  descargarModulo(modId: number): void {
    if (this.#cerrado) return;
    this.#modulos.delete(modId);
    cargarAddon()?.descargarModulo(modId);
  }
  registrarHost(buffer: SharedArrayBuffer | ArrayBuffer | ArrayBufferView, offsetBytes: number, longitudBytes: number): number {
    const r = this.#addon().registrarHost(buffer, offsetBytes, longitudBytes, this.devId); exigir(r);
    this.#hosts.add(r.regId); return r.regId;
  }
  desregistrarHost(regId: number): void {
    if (this.#cerrado) return;
    this.#hosts.delete(regId);
    cargarAddon()?.desregistrarHost(regId);
  }
  copiarHtoD(vramId: number, vramOffset: number, regId: number, hostOffset: number, bytes: number, streamId = 0): void {
    exigir(this.#addon().copiarHtoDAsync(this.devId, vramId, vramOffset, regId, hostOffset, bytes, streamId));
  }
  copiarDtoH(regId: number, hostOffset: number, vramId: number, vramOffset: number, bytes: number, streamId = 0): void {
    exigir(this.#addon().copiarDtoHAsync(this.devId, regId, hostOffset, vramId, vramOffset, bytes, streamId));
  }
  lanzarKernel1D(fnId: number, gridX: number, blockX: number, streamId: number, args: ArgKernel[]): void {
    exigir(this.#addon().lanzarKernel1D(this.devId, fnId, gridX, blockX, streamId, args));
  }
  grabarEvento(evId: number, streamId = 0): void {
    exigir(this.#addon().grabarEvento(this.devId, evId, streamId));
  }
  esperarEvento(evId: number): void {
    exigir(this.#addon().esperarEvento(this.devId, evId));
  }
  consultarEvento(evId: number): boolean {
    const r = this.#addon().consultarEvento(this.devId, evId); exigir(r);
    return r.listo;
  }
  esperarEventoEnStream(streamId: number, evId: number): void {
    exigir(this.#addon().esperarEventoEnStream(this.devId, streamId, evId));
  }
  sincronizarStream(streamId = 0): void {
    exigir(this.#addon().sincronizarStream(this.devId, streamId));
  }
  autoprueba(elementos = 16384): Resultado<{
    elementos: number; errores: number; bytes: number;
    h2dUs: number; kernelUs: number; dtohUs: number; totalUs: number;
  }> {
    const addon = cargarAddon();
    if (addon === null || this.#cerrado) return errorSinAddon();
    try { return addon.autoprueba(this.devId, elementos); }
    catch (e) { return { ok: false, codigo: -3, nombre: 'EXCEPCION', mensaje: e instanceof Error ? e.message : String(e) }; }
  }

  /** Idempotente: libera hijos en orden y suelta el contexto primario. */
  cerrar(): void {
    if (this.#cerrado) return;
    this.#cerrado = true;
    const addon = cargarAddon();
    if (addon === null) return;
    for (const id of [...this.#modulos]) { try { addon.descargarModulo(id); } catch { /* cierre best-effort */ } }
    for (const id of [...this.#streams]) { try { addon.destruirStream(id); } catch { /* idem */ } }
    for (const id of [...this.#eventos]) { try { addon.destruirEvento(id); } catch { /* idem */ } }
    for (const id of [...this.#vram]) { try { addon.liberarVram(id); } catch { /* idem */ } }
    for (const id of [...this.#hosts]) { try { addon.desregistrarHost(id); } catch { /* idem */ } }
    this.#modulos.clear(); this.#streams.clear(); this.#eventos.clear();
    this.#vram.clear(); this.#hosts.clear();
    try { addon.cerrarDispositivo(this.devId); } catch { /* el contexto se libera al salir */ }
  }
}
