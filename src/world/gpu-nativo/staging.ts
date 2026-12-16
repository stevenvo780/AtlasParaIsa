/**
 * Doble bufer pinned sobre SharedArrayBuffer alineado a pagina.
 * El SAB de V8 puede arrancar en base % 4096 === 16, asi que hay 8 KiB de
 * holgura y alineacionSab deja (ptr + offset) % 4096 === 0.
 */
import { alineacionSab, cargarAddon } from './addon.js';
import type { DispositivoGpu } from './dispositivo.js';

/** Pagina de alineado del registro pinned (4096 bytes). */
export const PAGINA = 4096;
/** Holgura para corregir la base del SAB de V8 antes del alineado a pagina. */
export const HOLGURA_SAB = 8192;

function redondearPagina(bytes: number): number {
  return Math.ceil(bytes / PAGINA) * PAGINA;
}

/** Dos bufers pinned contiguos; el tick elige el slot con `tick & 1`. */
export class StagingDoble {
  readonly sab: SharedArrayBuffer;
  /** Bytes utiles por bufer (multiplo de 4096). */
  readonly bytesPorBufer: number;
  /** Offset dentro del SAB donde empieza la zona alineada a 4096. */
  readonly offsetAlineado: number;
  /** true si offsetAlineado viene del puntero real via addon nativo. */
  readonly alineacionReal: boolean;
  #regId: number | null = null;
  #dispositivo: DispositivoGpu | null = null;

  constructor(bytesPorBufer: number) {
    if (!Number.isFinite(bytesPorBufer) || bytesPorBufer <= 0) {
      throw new Error('bytesPorBufer debe ser positivo');
    }
    this.bytesPorBufer = redondearPagina(bytesPorBufer);
    this.sab = new SharedArrayBuffer(this.bytesPorBufer * 2 + HOLGURA_SAB);
    const off = alineacionSab(this.sab, PAGINA);
    this.alineacionReal = off >= 0;
    // Sin addon no se conoce la direccion virtual: 0 es solo marcador,
    // porque sin addon tampoco hay registro pinned posible.
    this.offsetAlineado = off >= 0 ? off : 0;
    if (this.offsetAlineado + this.bytesPorBufer * 2 > this.sab.byteLength) {
      throw new Error('SAB de staging sin espacio tras alinear');
    }
  }

  /** Indice de bufer para un tick: b = tick & 1. */
  buferDeTick(tick: number): 0 | 1 {
    return (tick & 1) as 0 | 1;
  }

  /** Vista de bytes del bufer b (0 o 1). */
  vista(b: 0 | 1): Uint8Array {
    return new Uint8Array(this.sab, this.offsetAlineado + b * this.bytesPorBufer, this.bytesPorBufer);
  }

  /** Vista f32 del bufer b. */
  vistaF32(b: 0 | 1): Float32Array {
    return new Float32Array(this.sab, this.offsetAlineado + b * this.bytesPorBufer, this.bytesPorBufer / 4);
  }

  /** true si la zona alineada ya tiene un regId pinned. */
  get registrado(): boolean { return this.#regId !== null; }
  /** Identificador del registro host, o null si aun no se registro. */
  get regId(): number | null { return this.#regId; }

  /**
   * Registra una sola vez toda la zona alineada (2 x bytesPorBufer).
   * El hostOffset de las copias nativas es relativo a offsetAlineado.
   */
  registrar(dispositivo?: DispositivoGpu): number {
    if (this.#regId !== null) return this.#regId;
    if (!this.alineacionReal) throw new Error('sin addon nativo no hay alineacion real del SAB');
    if (dispositivo !== undefined) {
      this.#regId = dispositivo.registrarHost(this.sab, this.offsetAlineado, this.bytesPorBufer * 2);
      this.#dispositivo = dispositivo;
      return this.#regId;
    }
    throw new Error('registrar staging exige un DispositivoGpu (devId propietario explicito)');
  }

  /** Offset dentro del registro pinned para (bufer, offset local). */
  offsetEnRegistro(b: 0 | 1, offsetLocal = 0): number {
    return b * this.bytesPorBufer + offsetLocal;
  }

  /** Solo suelta regId si el addon confirma ok:true; reintentable si falla. */
  desregistrar(): boolean {
    if (this.#regId === null) return true;
    const regId = this.#regId;
    let ok = false;
    if (this.#dispositivo !== null) {
      ok = this.#dispositivo.desregistrarHost(regId);
    } else {
      const addon = cargarAddon();
      if (addon === null) ok = false;
      else { try { ok = addon.desregistrarHost(regId).ok; } catch { ok = false; } }
    }
    if (!ok) return false;
    this.#regId = null;
    this.#dispositivo = null;
    return true;
  }
}
