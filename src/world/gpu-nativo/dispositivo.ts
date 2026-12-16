/**
 * Ciclo de vida de un dispositivo GPU: apertura perezosa con piso de VRAM
 * libre. cerrar(), si tiene éxito, libera módulos, streams, eventos, VRAM
 * y registros host antes de soltar el contexto primario.
 */
import {
  cargarAddon, listarDispositivos, type ArgKernel, type DispositivoInfo,
  type ErrorGpu, type FuncionSpec, type Resultado,
} from './addon.js';
import type { CosteGpu } from './coste.js';

/** Piso de VRAM libre al abrir (512 MiB). Por debajo, la apertura se rechaza. */
export const VRAM_MIN_LIBRE_DEFECTO = 512 * 1024 * 1024;

/**
 * Índice CUDA de la GPU que abre el motor: `CARTA_GPU_DISPOSITIVO`, 0 si no está. Un valor que no es un entero
 * entre 0 y 63 devuelve un error estructurado y la apertura degrada a CPU (como una GPU ausente), en vez de caer en
 * silencio sobre la GPU 0, que puede ser justo la que el operador quiso evitar. Un índice que no existe lo rechaza el
 * driver al abrir y también degrada. El modo reproducible (`h=1`) no abre GPU, sea cual sea este valor.
 */
export function indiceGpuConfigurado(env: NodeJS.ProcessEnv = process.env): { ok: true; indice: number } | { ok: false; error: ErrorGpu } {
  const crudo = env.CARTA_GPU_DISPOSITIVO?.trim();
  if (crudo === undefined || crudo === '') return { ok: true, indice: 0 };
  const indice = /^\d{1,2}$/.test(crudo) ? Number(crudo) : NaN;
  if (Number.isSafeInteger(indice) && indice >= 0 && indice < 64) return { ok: true, indice };
  return { ok: false, error: { ok: false, codigo: -4, nombre: 'DISPOSITIVO_INVALIDO',
    mensaje: `CARTA_GPU_DISPOSITIVO=${JSON.stringify(env.CARTA_GPU_DISPOSITIVO)} no es un índice de GPU (entero 0–63); sigo en CPU` } };
}

/** Piso de VRAM, controlador de coste y aviso cuando un OOM cede a CPU. */
export interface OpcionesDispositivo {
  vramMinLibreBytes?: number;
  coste?: CosteGpu;
  alCederPorOom?: (error: ErrorGpu) => void;
}

/** Falta de memoria CUDA, piso de VRAM libre o código 2 del driver. */
export function esOomGpu(error: ErrorGpu): boolean {
  return error.nombre === 'CUDA_ERROR_OUT_OF_MEMORY' || error.nombre === 'VRAM_INSUFICIENTE' || error.codigo === 2;
}

/** Dispositivo abierto, o error estructurado con VRAM libre y total si el driver las trae. */
export type AperturaDispositivo =
  | { ok: true; dispositivo: DispositivoGpu }
  | { ok: false; error: ErrorGpu & { vramLibre?: number; vramTotal?: number } };

/** Dispositivos CUDA visibles. Lista vacía si el addon o la biblioteca no están. Nunca lanza. */
export function listar(): DispositivoInfo[] {
  return listarDispositivos();
}

/** Avisa del OOM al controlador de coste y al callback del llamador; ninguno de los dos puede romper el resultado estructurado. */
function avisarOom(coste: CosteGpu | null, callback: ((error: ErrorGpu) => void) | null, error: ErrorGpu): void {
  try { coste?.observarErrorGpu(`${error.nombre}: ${error.mensaje}`); } catch { /* el OOM ya se devuelve estructurado */ }
  try { callback?.(error); } catch { /* un callback defectuoso no cuesta el resultado */ }
}

function errorSinAddon(): ErrorGpu {
  return { ok: false, codigo: -2, nombre: 'ADDON_NO_DISPONIBLE', mensaje: 'atlas_gpu.node no cargado o libcuda ausente' };
}

function exigir<T extends object>(r: Resultado<T>): asserts r is { ok: true } & T {
  if (!r.ok) throw new Error(`GPU ${r.nombre} (${r.codigo}): ${r.mensaje}`);
}

/**
 * Asa del contexto primario. Anota cada VRAM, stream, evento, módulo y
 * registro host que crea para liberarlos en cerrar() antes del contexto.
 */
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
  #coste: CosteGpu | null;
  #alCederPorOom: ((error: ErrorGpu) => void) | null;

  private constructor(indice: number, devId: number, vramLibre: number, coste: CosteGpu | null = null, alCederPorOom: ((error: ErrorGpu) => void) | null = null) {
    this.indice = indice;
    this.devId = devId;
    this.vramLibreAlAbrir = vramLibre;
    this.#coste = coste;
    this.#alCederPorOom = alCederPorOom;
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
    if (!r.ok) {
      const err = r as ErrorGpu & { vramLibre?: number };
      if (esOomGpu(err)) avisarOom(opciones.coste ?? null, opciones.alCederPorOom ?? null, err);
      return { ok: false, error: err };
    }
    return { ok: true, dispositivo: new DispositivoGpu(r.indice, r.devId, r.vramLibre, opciones.coste ?? null, opciones.alCederPorOom ?? null) };
  }

  #addon() {
    const addon = cargarAddon();
    if (addon === null || this.#cerrado) throw new Error('DispositivoGpu cerrado o addon ausente');
    return addon;
  }

  /** Reserva VRAM y lanza si CUDA rechaza la asignación. Para un OOM sin excepción, asignarVramSegura. */
  asignarVram(bytes: number): number {
    const r = this.asignarVramSegura(bytes);
    if (!r.ok) throw new Error(`GPU ${r.error.nombre} (${r.error.codigo}): ${r.error.mensaje}`);
    return r.vramId;
  }
  /** Asignacion sin excepcion: OOM devuelve { ok:false } estructurado. */
  asignarVramSegura(bytes: number): { ok: true; vramId: number; bytes: number } | { ok: false; error: ErrorGpu } {
    let r: Resultado<{ vramId: number; bytes: number }>;
    try { r = this.#addon().asignarVram(this.devId, bytes); } catch (e) {
      return { ok: false, error: { ok: false, codigo: -3, nombre: 'EXCEPCION', mensaje: e instanceof Error ? e.message : String(e) } };
    }
    if (!r.ok) {
      if (esOomGpu(r)) avisarOom(this.#coste, this.#alCederPorOom, r);
      return { ok: false, error: r };
    }
    this.#vram.add(r.vramId); return { ok: true, vramId: r.vramId, bytes: r.bytes };
  }
  /** Enlaza un controlador de coste para que un OOM posterior ceda a CPU. */
  enlazarCoste(coste: CosteGpu, alCederPorOom?: (error: ErrorGpu) => void): void {
    this.#coste = coste;
    if (alCederPorOom !== undefined) this.#alCederPorOom = alCederPorOom;
  }
  liberarVram(vramId: number): boolean {
    if (this.#cerrado) return false;
    const addon = cargarAddon(); if (addon === null) return false;
    let r: Resultado; try { r = addon.liberarVram(vramId); } catch { return false; }
    if (!r.ok) return false;
    this.#vram.delete(vramId); return true;
  }
  crearStream(): number {
    const r = this.#addon().crearStream(this.devId); exigir(r);
    this.#streams.add(r.streamId); return r.streamId;
  }
  destruirStream(streamId: number): boolean {
    if (this.#cerrado) return false;
    const addon = cargarAddon(); if (addon === null) return false;
    let r: Resultado; try { r = addon.destruirStream(streamId); } catch { return false; }
    if (!r.ok) return false;
    this.#streams.delete(streamId); return true;
  }
  crearEvento(): number {
    const r = this.#addon().crearEvento(this.devId); exigir(r);
    this.#eventos.add(r.evId); return r.evId;
  }
  destruirEvento(evId: number): boolean {
    if (this.#cerrado) return false;
    const addon = cargarAddon(); if (addon === null) return false;
    let r: Resultado; try { r = addon.destruirEvento(evId); } catch { return false; }
    if (!r.ok) return false;
    this.#eventos.delete(evId); return true;
  }
  /** Carga el PTX y resuelve las firmas. `abiDriver` dice si el driver contrastó la ABI. */
  cargarPtx(ptx: string, funciones: FuncionSpec[]): { modId: number; fnIdPorNombre: Map<string, number>; abiDriver: boolean } {
    const r = this.#addon().cargarPtx(this.devId, ptx, funciones); exigir(r);
    this.#modulos.add(r.modId);
    return { modId: r.modId, abiDriver: r.abiDriver, fnIdPorNombre: new Map(r.funciones.map((f) => [f.nombre, f.fnId])) };
  }
  descargarModulo(modId: number): boolean {
    if (this.#cerrado) return false;
    const addon = cargarAddon(); if (addon === null) return false;
    let r: Resultado; try { r = addon.descargarModulo(modId); } catch { return false; }
    if (!r.ok) return false;
    this.#modulos.delete(modId); return true;
  }
  registrarHost(buffer: SharedArrayBuffer | ArrayBuffer | ArrayBufferView, offsetBytes: number, longitudBytes: number): number {
    const r = this.#addon().registrarHost(buffer, offsetBytes, longitudBytes, this.devId); exigir(r);
    this.#hosts.add(r.regId); return r.regId;
  }
  desregistrarHost(regId: number): boolean {
    if (this.#cerrado) return false;
    const addon = cargarAddon(); if (addon === null) return false;
    let r: Resultado; try { r = addon.desregistrarHost(regId); } catch { return false; }
    if (!r.ok) return false;
    this.#hosts.delete(regId); return true;
  }
  /** Copia host→VRAM asíncrona en el stream (0 es el stream por defecto del contexto). */
  copiarHtoD(vramId: number, vramOffset: number, regId: number, hostOffset: number, bytes: number, streamId = 0): void {
    exigir(this.#addon().copiarHtoDAsync(this.devId, vramId, vramOffset, regId, hostOffset, bytes, streamId));
  }
  /** Copia VRAM→host asíncrona en el stream (0 es el stream por defecto del contexto). */
  copiarDtoH(regId: number, hostOffset: number, vramId: number, vramOffset: number, bytes: number, streamId = 0): void {
    exigir(this.#addon().copiarDtoHAsync(this.devId, regId, hostOffset, vramId, vramOffset, bytes, streamId));
  }
  /** Lanza un kernel 1D ya cargado. Los argumentos siguen ArgKernel del addon. */
  lanzarKernel1D(fnId: number, gridX: number, blockX: number, streamId: number, args: ArgKernel[]): void {
    exigir(this.#addon().lanzarKernel1D(this.devId, fnId, gridX, blockX, streamId, args));
  }
  grabarEvento(evId: number, streamId = 0): void {
    exigir(this.#addon().grabarEvento(this.devId, evId, streamId));
  }
  esperarEvento(evId: number): void {
    exigir(this.#addon().esperarEvento(this.devId, evId));
  }
  tiempoEventos(desde: number, hasta: number): number | undefined {
    const r = this.#addon().tiempoEventos?.(this.devId, desde, hasta);
    return r?.ok ? r.ms : undefined;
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
  /** y = 2x + 1 sobre el dispositivo abierto. Devuelve Resultado y no lanza. */
  autoprueba(elementos = 16384): Resultado<{
    elementos: number; errores: number; bytes: number;
    h2dUs: number; kernelUs: number; dtohUs: number; totalUs: number;
  }> {
    const addon = cargarAddon();
    if (addon === null || this.#cerrado) return errorSinAddon();
    try { return addon.autoprueba(this.devId, elementos); }
    catch (e) { return { ok: false, codigo: -3, nombre: 'EXCEPCION', mensaje: e instanceof Error ? e.message : String(e) }; }
  }

  /** Idempotente si tiene exito: conserva handles si el cierre falla (reintentable). */
  cerrar(): boolean {
    if (this.#cerrado) return true;
    const addon = cargarAddon();
    if (addon === null) { this.#cerrado = true; return true; }
    let todoOk = true;
    for (const id of [...this.#hosts]) { let r: Resultado; try { r = addon.desregistrarHost(id); } catch { todoOk = false; continue; } if (r.ok) this.#hosts.delete(id); else todoOk = false; }
    if (!todoOk) return false;
    for (const id of [...this.#modulos]) { let r: Resultado; try { r = addon.descargarModulo(id); } catch { todoOk = false; continue; } if (r.ok) this.#modulos.delete(id); else todoOk = false; }
    for (const id of [...this.#streams]) { let r: Resultado; try { r = addon.destruirStream(id); } catch { todoOk = false; continue; } if (r.ok) this.#streams.delete(id); else todoOk = false; }
    for (const id of [...this.#eventos]) { let r: Resultado; try { r = addon.destruirEvento(id); } catch { todoOk = false; continue; } if (r.ok) this.#eventos.delete(id); else todoOk = false; }
    for (const id of [...this.#vram]) { let r: Resultado; try { r = addon.liberarVram(id); } catch { todoOk = false; continue; } if (r.ok) this.#vram.delete(id); else todoOk = false; }
    if (!todoOk) return false;
    let rc: Resultado; try { rc = addon.cerrarDispositivo(this.devId); } catch { return false; }
    if (!rc.ok) return false;
    this.#cerrado = true; return true;
  }
}
