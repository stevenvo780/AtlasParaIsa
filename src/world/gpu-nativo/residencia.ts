// Gestor de tablas residentes en VRAM: cada tabla guarda la version
// ya subida (versionSubida); solo se empaqueta hacia staging[b] lo
// que cambio desde esa version. Sin bitmaps nuevos en la arena.
import type { DispositivoGpu } from './dispositivo.js';
import type { StagingDoble } from './staging.js';

export interface TablaResidente {
  nombre: string;
  vramId: number;
  bytes: number;
  versionSubida: number;
}

export class ResidenciaVram {
  readonly #dispositivo: DispositivoGpu;
  readonly #tablas = new Map<string, TablaResidente>();
  #cerrada = false;

  constructor(dispositivo: DispositivoGpu) {
    this.#dispositivo = dispositivo;
  }

  /** Define una tabla y reserva su VRAM (alineada a 256 B en el addon). */
  definirTabla(nombre: string, bytes: number): TablaResidente {
    if (this.#cerrada) throw new Error('ResidenciaVram cerrada');
    if (this.#tablas.has(nombre)) throw new Error(`tabla residente duplicada: ${nombre}`);
    const vramId = this.#dispositivo.asignarVram(bytes);
    const tabla: TablaResidente = { nombre, vramId, bytes, versionSubida: -1 };
    this.#tablas.set(nombre, tabla);
    return tabla;
  }

  tabla(nombre: string): TablaResidente {
    const t = this.#tablas.get(nombre);
    if (t === undefined) throw new Error(`tabla residente desconocida: ${nombre}`);
    return t;
  }

  nombres(): string[] { return [...this.#tablas.keys()]; }

  /** true si versionActual difiere de la ultima version subida. */
  estaSucia(nombre: string, versionActual: number): boolean {
    return this.tabla(nombre).versionSubida !== versionActual;
  }

  marcarVersionSubida(nombre: string, version: number): void {
    this.tabla(nombre).versionSubida = version;
  }

  /**
   * Empaqueta datos en staging[bufer] y los sube a la tabla si la
   * version cambio. Devuelve los bytes subidos (0 si estaba limpia).
   */
  subirSiSucia(
    nombre: string,
    versionActual: number,
    datos: Uint8Array,
    staging: StagingDoble,
    bufer: 0 | 1,
    streamId = 0,
  ): { subida: boolean; bytes: number } {
    const t = this.tabla(nombre);
    if (t.versionSubida === versionActual) return { subida: false, bytes: 0 };
    if (datos.byteLength > t.bytes) throw new Error(`datos mayores que la tabla ${nombre}`);
    if (datos.byteLength > staging.bytesPorBufer) throw new Error(`datos mayores que el staging para ${nombre}`);
    const regId = staging.regId;
    if (regId === null) throw new Error('staging no registrado: llama a staging.registrar() primero');
    staging.vista(bufer).set(datos.subarray(0, datos.byteLength));
    this.#dispositivo.copiarHtoD(t.vramId, 0, regId, staging.offsetEnRegistro(bufer), datos.byteLength, streamId);
    t.versionSubida = versionActual;
    return { subida: true, bytes: datos.byteLength };
  }

  liberarTabla(nombre: string): void {
    const t = this.#tablas.get(nombre);
    if (t === undefined) return;
    this.#tablas.delete(nombre);
    this.#dispositivo.liberarVram(t.vramId);
  }

  /** Idempotente: libera la VRAM de todas las tablas. */
  cerrar(): void {
    if (this.#cerrada) return;
    this.#cerrada = true;
    for (const nombre of [...this.#tablas.keys()]) this.liberarTabla(nombre);
  }
}
