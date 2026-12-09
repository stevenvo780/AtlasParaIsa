// Controlador adaptativo de coste (diseno 5.7): activa la ruta GPU
// con EMA de CPU >= 2,0 ms y lote minimo (32 filas), desactiva por debajo de
// 1,0 ms (histeresis), sondea cada 64 despachos y cede a CPU solo si el
// p99 de espera supera 5 ms (contencion real) o si el dispositivo devuelve error.
// Tras ceder, programa sonda automatica espaciada por despachos CPU
// con backoff 64,128,256... sin depender de reprobar() manual.
// Cada despacho CPU se cuenta UNA sola vez y por UNA sola via:
// observarCpu() (no existe otro metodo que incremente ese contador);
// usarGpu() solo decide y nunca cuenta. Al vencer el backoff (64, 128,
// 256 despachos, nunca 32) se admite una unica sonda en vuelo, y el
// resultado de una sonda que nunca se lanzo se ignora.

export interface OpcionesCoste {
  umbralActivacionMs?: number;
  umbralDesactivacionMs?: number;
  loteMinimo?: number;
  sondeoCada?: number;
  umbralP99Ms?: number;
  alfaEma?: number;
  backoffDespachos?: number[];
}

const DEFECTO: Required<OpcionesCoste> = {
  umbralActivacionMs: 2.0,
  umbralDesactivacionMs: 1.0,
  loteMinimo: 32,
  sondeoCada: 64,
  umbralP99Ms: 5,
  alfaEma: 0.25,
  backoffDespachos: [64, 128, 256],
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
  #despachosDesdeCesion = 0;
  #indiceBackoff = 0;
  #sondeando = false;
  #sondaEnVuelo = false;

  constructor(opciones: OpcionesCoste = {}) {
    this.#op = { ...DEFECTO, ...opciones, backoffDespachos: opciones.backoffDespachos ?? [...DEFECTO.backoffDespachos] };
  }

  get activo(): boolean { return this.#activo; }
  get cedido(): boolean { return this.#cedido; }
  get sondeando(): boolean { return this.#sondeando; }
  get sondaEnVuelo(): boolean { return this.#sondaEnVuelo; }
  get motivoCesion(): string | null { return this.#motivoCesion; }
  get emaCpuMs(): number | null { return this.#emaCpuMs; }
  get despachos(): number { return this.#despachos; }
  get despachosDesdeCesion(): number { return this.#despachosDesdeCesion; }
  get proximaSondaEn(): number { const b = this.#op.backoffDespachos[Math.min(this.#indiceBackoff, this.#op.backoffDespachos.length - 1)] ?? 256; return Math.max(0, b - this.#despachosDesdeCesion); }

  /** Via UNICA de conteo: cada llamada es un despacho CPU. Una medida invalida no entra en la EMA pero el despacho cuenta. */
  observarCpu(msCpu: number, lote: number): void {
    if (Number.isFinite(msCpu) && msCpu >= 0) {
      this.#emaCpuMs = this.#emaCpuMs === null ? msCpu : (1 - this.#op.alfaEma) * this.#emaCpuMs + this.#op.alfaEma * msCpu;
    }
    void lote;
    if (this.#cedido) this.#contarDespachoCpu();
  }
  #contarDespachoCpu(): void {
    this.#despachosDesdeCesion++;
    const umbral = this.#op.backoffDespachos[Math.min(this.#indiceBackoff, this.#op.backoffDespachos.length - 1)] ?? 256;
    if (this.#despachosDesdeCesion >= umbral) {
      this.#cedido = false;
      this.#sondeando = true;
      this.#sondaEnVuelo = false;
      this.#activo = false;
      this.#despachos = 0;
      this.#esperas = [];
      this.#despachosDesdeCesion = 0;
    }
  }

  /** Consulta sin reservar la sonda. El contexto CUDA puede seguir arrancando. */
  puedeUsar(lote: number): boolean {
    if (lote < this.#op.loteMinimo) return false;
    if (this.#sondeando) return !this.#sondaEnVuelo;
    if (this.#cedido || this.#emaCpuMs === null) return false;
    return this.#emaCpuMs >= (this.#activo ? this.#op.umbralDesactivacionMs : this.#op.umbralActivacionMs);
  }

  usarGpu(lote: number): boolean {
    if (this.#sondeando) {
      if (this.#sondaEnVuelo) return false;
      if (lote < this.#op.loteMinimo) return false;
      this.#sondaEnVuelo = true;
      return true;
    }
    if (this.#cedido) return false;
    if (this.#emaCpuMs === null) return false;
    if (!this.#activo) {
      if (this.#emaCpuMs >= this.#op.umbralActivacionMs && lote >= this.#op.loteMinimo) {
        this.#activo = true; this.#despachos = 0; this.#esperas = [];
      } else return false;
    } else if (this.#emaCpuMs < this.#op.umbralDesactivacionMs) {
      this.#activo = false; return false;
    }
    return lote >= this.#op.loteMinimo;
  }

  observarEsperaGpu(msEspera: number): void {
    if (!Number.isFinite(msEspera)) return;
    if (this.#sondeando) {
      // Una sonda que nunca se lanzo (usarGpu no la concedio) no puede aportar resultado alguno.
      if (!this.#sondaEnVuelo) return;
      if (msEspera > this.#op.umbralP99Ms) { this.#ceder(`sonda fallida: espera ${msEspera.toFixed(3)} ms`, true); return; }
      this.#sondeando = false; this.#sondaEnVuelo = false; this.#activo = true; this.#motivoCesion = null; this.#indiceBackoff = 0; this.#despachosDesdeCesion = 0; this.#esperas = []; this.#despachos = 0;
      return;
    }
    if (!this.#activo) return;
    this.#esperas.push(msEspera); this.#despachos++;
    if (this.#despachos % this.#op.sondeoCada !== 0) return;
    const valor = p99(this.#esperas); this.#esperas = [];
    if (valor > this.#op.umbralP99Ms) this.#ceder(`p99 de espera ${valor.toFixed(3)} ms > ${this.#op.umbralP99Ms} ms`, false);
  }
  observarGpu(msEspera: number): void { this.observarEsperaGpu(msEspera); }

  #paredes: number[] = [];
  #despachosPared = 0;
  /** Pared GPU por despacho: cada sondeoCada despachos, si la media supera la
   * EMA de CPU, cede limpiamente a CPU (la pared manda, no solo la espera). */
  observarParedGpu(msPared: number): void {
    if (!Number.isFinite(msPared) || msPared < 0) return;
    if (this.#sondeando) {
      // La sonda tambien se juzga por pared: si supera la EMA CPU cede con
      // backoff creciente en vez de reactivar la GPU en ciclos.
      if (!this.#sondaEnVuelo) return;
      if (this.#emaCpuMs !== null && msPared > this.#emaCpuMs) {
        this.#ceder(`sonda por pared ${msPared.toFixed(3)} ms > EMA CPU ${this.#emaCpuMs.toFixed(3)} ms`, true);
        return;
      }
      this.#sondeando = false; this.#sondaEnVuelo = false; this.#activo = true; this.#motivoCesion = null;
      this.#indiceBackoff = 0; this.#despachosDesdeCesion = 0; this.#esperas = []; this.#despachos = 0;
      this.#paredes = []; this.#despachosPared = 0;
      return;
    }
    if (!this.#activo) return;
    this.#paredes.push(msPared); this.#despachosPared++;
    if (this.#despachosPared % this.#op.sondeoCada !== 0) return;
    const media = this.#paredes.reduce((a, b) => a + b, 0) / this.#paredes.length;
    this.#paredes = [];
    if (this.#emaCpuMs !== null && media > this.#emaCpuMs) {
      this.#ceder(`pared GPU ${media.toFixed(3)} ms > EMA CPU ${this.#emaCpuMs.toFixed(3)} ms`, false);
    }
  }

  observarErrorGpu(mensaje: string): void { this.#ceder(`error del dispositivo: ${mensaje}`, this.#sondeando && this.#sondaEnVuelo); }
  registrarFallo(mensaje: string): void { this.observarErrorGpu(mensaje); }

  #ceder(motivo: string, eraSonda: boolean): void {
    this.#activo = false; this.#cedido = true; this.#motivoCesion = motivo; this.#esperas = [];
    this.#paredes = []; this.#despachosPared = 0;
    this.#sondeando = false; this.#sondaEnVuelo = false; this.#despachosDesdeCesion = 0;
    if (eraSonda) this.#indiceBackoff = Math.min(this.#indiceBackoff + 1, this.#op.backoffDespachos.length - 1);
  }

  reprobar(): void {
    this.#cedido = false; this.#motivoCesion = null; this.#despachos = 0; this.#esperas = [];
    this.#despachosDesdeCesion = 0; this.#indiceBackoff = 0; this.#sondeando = false; this.#sondaEnVuelo = false;
  }
}
