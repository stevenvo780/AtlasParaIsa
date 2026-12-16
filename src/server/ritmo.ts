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

/** Tope de marcas y horizonte temporal de la ventana del medidor. */
export interface OpcionesMedidorRitmo {
  /** Marcas que guarda como mucho (2 … `MAX_PASOS_RITMO_TOPE`). Por defecto 240; fuera de rango, el defecto. */
  maxPasos?: number;
  /** Horizonte temporal de la ventana, en ms (> 0). Por defecto 10 000. */
  ventanaMs?: number;
}

/** Marcas por defecto: 240. A 500 Hz la ventana cubre un ciclo de guardado de 200 ticks. */
export const MAX_PASOS_RITMO = 240;
/** Horizonte por defecto de la ventana, en milisegundos. */
export const VENTANA_RITMO_MS = 10_000;
/** Tope de `maxPasos`: la cola es un `Float64Array` reservado de una vez (512 KiB como mucho). */
export const MAX_PASOS_RITMO_TOPE = 65_536;

/** Ritmo de una ventana de `cantidad` marcas que abarca `span` ms; 0 si no hay intervalo o no es finito. */
function ritmoDe(cantidad: number, span: number): number {
  if (cantidad < 2 || !(span > 0)) return 0;
  const hz = (cantidad - 1) * 1000 / span;
  return Number.isFinite(hz) && hz > 0 ? hz : 0;
}

/** Ritmo neto de pared: pasos confirmados partidos por el tiempo que cubre la ventana. */
export class MedidorRitmo {
  readonly maxPasos: number;
  readonly ventanaMs: number;
  /** Cola circular de marcas monótonas (ms). */
  readonly #marcas: Float64Array;
  #inicio = 0;
  #cantidad = 0;

  constructor(opciones: OpcionesMedidorRitmo = {}) {
    const max = opciones.maxPasos;
    this.maxPasos = typeof max === 'number' && Number.isFinite(max) && max >= 2 && max <= MAX_PASOS_RITMO_TOPE ? Math.floor(max) : MAX_PASOS_RITMO;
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
    return ritmoDe(this.#cantidad, this.#marca(this.#cantidad - 1) - this.#marca(0));
  }

  /**
   * Lo que devolvería `registrar(ahoraMs)`, sin anotar nada: para quien necesita el ritmo de un paso que aún
   * no se confirmó (el fotograma de cinta que se corta dentro del paso). Puro: no toca la ventana.
   */
  proyectar(ahoraMs: number): number {
    if (!Number.isFinite(ahoraMs)) return this.hz();
    const n = this.#cantidad;
    if (n === 0 || ahoraMs < this.#marca(n - 1)) return 0; // `registrar` reiniciaría: una sola marca.
    let primera = n === this.maxPasos ? 1 : 0;
    let cantidad = n - primera + 1;
    while (cantidad > 2 && ahoraMs - this.#marca(primera) > this.ventanaMs) { primera++; cantidad--; }
    return ritmoDe(cantidad, ahoraMs - this.#marca(primera));
  }

  /** Olvida todas las marcas: tras una pausa o una recarga, el primer paso nuevo no se divide por la pausa. */
  reiniciar(): void {
    this.#inicio = 0;
    this.#cantidad = 0;
  }
}
