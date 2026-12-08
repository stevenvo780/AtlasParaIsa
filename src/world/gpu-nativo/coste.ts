// Controlador adaptativo de coste (diseno 5.7): activa la ruta GPU
// con EMA de CPU >= 2,0 ms y lote minimo, desactiva por debajo de
// 1,0 ms (histeresis), sondea cada 64 despachos y cede a CPU si el
// p99 de espera supera el umbral o si el dispositivo devuelve error.

export interface OpcionesCoste {
  umbralActivacionMs?: number;
  umbralDesactivacionMs?: number;
  loteMinimo?: number;
  sondeoCada?: number;
  umbralP99Ms?: number;
  alfaEma?: number;
}

const DEFECTO: Required<OpcionesCoste> = {
  umbralActivacionMs: 2.0,
  umbralDesactivacionMs: 1.0,
  loteMinimo: 64,
  sondeoCada: 64,
  umbralP99Ms: 1.5,
  alfaEma: 0.25,
};

function p99(muestras: readonly number[]): number {
  if (muestras.length === 0) return 0;
  const ordenadas = [...muestras].sort((a, b) => a - b);
  return ordenadas[Math.min(ordenadas.length - 1, Math.ceil(0.99 * ordenadas.length) - 1)]!;
}

export class CosteGpu {
  readonly #op: Required<OpcionesCoste>;
  #emaCpuMs: number | null = null;
  #activo = false;
  #cedido = false;
  #motivoCesion: string | null = null;
  #despachos = 0;
  #esperas: number[] = [];

  constructor(opciones: OpcionesCoste = {}) {
    this.#op = { ...DEFECTO, ...opciones };
  }

  get activo(): boolean { return this.#activo; }
  get cedido(): boolean { return this.#cedido; }
  get motivoCesion(): string | null { return this.#motivoCesion; }
  get emaCpuMs(): number | null { return this.#emaCpuMs; }
  get despachos(): number { return this.#despachos; }

  /** Alimenta la EMA con el coste CPU medido de un subsistema. */
  observarCpu(msCpu: number, lote: number): void {
    if (!Number.isFinite(msCpu) || msCpu < 0) return;
    this.#emaCpuMs = this.#emaCpuMs === null
      ? msCpu
      : (1 - this.#op.alfaEma) * this.#emaCpuMs + this.#op.alfaEma * msCpu;
    void lote;
  }

  /**
   * Decide si un lote va a GPU. Activa al cruzar el umbral con lote
   * suficiente; desactiva bajo la banda de histeresis.
   */
  usarGpu(lote: number): boolean {
    if (this.#cedido) return false;
    if (this.#emaCpuMs === null) return false;
    if (!this.#activo) {
      if (this.#emaCpuMs >= this.#op.umbralActivacionMs && lote >= this.#op.loteMinimo) {
        this.#activo = true;
        this.#despachos = 0;
        this.#esperas = [];
      } else return false;
    } else if (this.#emaCpuMs < this.#op.umbralDesactivacionMs) {
      this.#activo = false;
      return false;
    }
    // Un lote suelto bajo el minimo va a CPU sin desactivar la ruta.
    return lote >= this.#op.loteMinimo;
  }

  /** Registra la espera de un despacho GPU; cada sondeoCada evalua p99. */
  observarEsperaGpu(msEspera: number): void {
    if (!this.#activo || !Number.isFinite(msEspera)) return;
    this.#esperas.push(msEspera);
    this.#despachos++;
    if (this.#despachos % this.#op.sondeoCada !== 0) return;
    const valor = p99(this.#esperas);
    this.#esperas = [];
    if (valor > this.#op.umbralP99Ms) this.#ceder(`p99 de espera ${valor.toFixed(3)} ms > ${this.#op.umbralP99Ms} ms`);
  }

  /** Un error u OOM del dispositivo cede a CPU de forma automatica. */
  observarErrorGpu(mensaje: string): void {
    this.#ceder(`error del dispositivo: ${mensaje}`);
  }

  #ceder(motivo: string): void {
    this.#activo = false;
    this.#cedido = true;
    this.#motivoCesion = motivo;
    this.#esperas = [];
  }

  /** Permite volver a sondear tras una cesion (p. ej. nuevo tick o sonda). */
  reprobar(): void {
    this.#cedido = false;
    this.#motivoCesion = null;
    this.#despachos = 0;
    this.#esperas = [];
  }
}
