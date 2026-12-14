/**
 * V35: ritmo real del paso en reloj de pared, sin sesgo de Jensen.
 *
 * Una media móvil sobre `1000 / dt` estima `E[1/dt]`, que por la desigualdad de Jensen es mayor que
 * `1 / E[dt]` en cuanto los pasos varían: en producción publicó 17,43 Hz mientras el reloj avanzaba a
 * 12,06 Hz netos. Este medidor cuenta pasos confirmados en una ventana y divide por el tiempo de pared
 * que cubren (`Δticks / Δt`), que es por construcción el ritmo neto, sin sesgo.
 *
 * La ventana es híbrida: a lo sumo `maxPasos` marcas y a lo sumo `ventanaMs` de horizonte, pero nunca
 * menos de dos marcas, para que un paso más largo que la ventana se mida como `1000 / dt` exacto. A
 * 500 Hz cubre 240 pasos (0,48 s, un ciclo de guardado de 200 ticks); a 12 Hz, ≈ 120 pasos en 10 s; a
 * 2 Hz, ≈ 20 pasos sin un minuto de rezago.
 *
 * Nunca devuelve `NaN`, `Infinity` ni negativos (Principio VI): una marca no finita se ignora y un
 * retroceso del reloj reinicia la ventana en esa marca.
 */

export interface OpcionesMedidorRitmo {
  /** Marcas que guarda como mucho (≥ 2). Por defecto 240. */
  maxPasos?: number;
  /** Horizonte temporal de la ventana, en ms (> 0). Por defecto 10 000. */
  ventanaMs?: number;
}

export const MAX_PASOS_RITMO = 240;
export const VENTANA_RITMO_MS = 10_000;

export class MedidorRitmo {
  readonly maxPasos: number;
  readonly ventanaMs: number;
  /** Cola circular de marcas monótonas (ms). */
  readonly #marcas: Float64Array;
  #inicio = 0;
  #cantidad = 0;

  constructor(opciones: OpcionesMedidorRitmo = {}) {
    const max = opciones.maxPasos;
    this.maxPasos = typeof max === 'number' && Number.isFinite(max) && max >= 2 ? Math.floor(max) : MAX_PASOS_RITMO;
    const ventana = opciones.ventanaMs;
    this.ventanaMs = typeof ventana === 'number' && Number.isFinite(ventana) && ventana > 0 ? ventana : VENTANA_RITMO_MS;
    this.#marcas = new Float64Array(this.maxPasos);
  }

  /** Marcas en la ventana (pruebas y diagnóstico). */
  get cantidad(): number { return this.#cantidad; }

  #marca(i: number): number { return this.#marcas[(this.#inicio + i) % this.maxPasos]!; }

  #descartarPrimera(): void {
    this.#inicio = (this.#inicio + 1) % this.maxPasos;
    this.#cantidad--;
  }

  /** Anota un paso confirmado en `ahoraMs` (reloj monótono) y devuelve el ritmo resultante en Hz. */
  registrar(ahoraMs: number): number {
    if (!Number.isFinite(ahoraMs)) return this.hz();
    if (this.#cantidad > 0 && ahoraMs < this.#marca(this.#cantidad - 1)) this.reiniciar();
    if (this.#cantidad === this.maxPasos) this.#descartarPrimera();
    this.#marcas[(this.#inicio + this.#cantidad) % this.maxPasos] = ahoraMs;
    this.#cantidad++;
    while (this.#cantidad > 2 && ahoraMs - this.#marca(0) > this.ventanaMs) this.#descartarPrimera();
    return this.hz();
  }

  /** Pasos por segundo de pared en la ventana: `(n − 1) · 1000 / (última − primera)`, o 0 sin intervalo. */
  hz(): number {
    if (this.#cantidad < 2) return 0;
    const span = this.#marca(this.#cantidad - 1) - this.#marca(0);
    if (!(span > 0)) return 0;
    const hz = (this.#cantidad - 1) * 1000 / span;
    return Number.isFinite(hz) && hz > 0 ? hz : 0;
  }

  /** Olvida todas las marcas: tras una pausa o una recarga, el primer paso nuevo no se divide por la pausa. */
  reiniciar(): void {
    this.#inicio = 0;
    this.#cantidad = 0;
  }
}
