import type { TerrenoPercepcion } from '../decision/terreno-percepcion.js';
import type { PaquetePercepcion } from './percepcion.js';

const CELDAS = 256;
export const COLUMNAS_DERIVADAS = 8;

interface TablaParches { id: number; marcas: Map<number, number> }

/** Terreno publicado, en SoA por página. Las páginas ajenas se consumen
 * como las publicó su dueño. Una publicación durante la copia invalida el lote. */
export function parchearTerreno(terreno: TerrenoPercepcion, paginas: Iterable<number>, tabla: TablaParches,
  paquete: PaquetePercepcion): void {
  for (const pagina of paginas) {
    const version = Atomics.load(terreno.versionVisible, pagina);
    if (tabla.marcas.get(pagina) === version) continue;
    for (let i = 0; i < terreno.valores.length; i++) {
      const valores = terreno.valores[i]!;
      paquete.parche(tabla.id, (pagina * terreno.valores.length + i) * CELDAS,
        valores.subarray(pagina * CELDAS, (pagina + 1) * CELDAS));
    }
    if (version !== Atomics.load(terreno.versionVisible, pagina)) throw new Error('Página visible cambió durante la subida');
    tabla.marcas.set(pagina, version);
  }
}

/** Un halo puede tocar la misma celda desde muchos animales. Se evalúa una
 * vez por tick y se dispersan solo valores distintos de la copia residente.
 * Las lecturas de vaso vivo no se deducen de versionVisible. */
export class CamposDerivados {
  readonly #tabla = new Map<number, { tick: number; valores: Float64Array }>();
  readonly #siguiente = new Float64Array(COLUMNAS_DERIVADAS);

  actualizar(celda: number, tick: number, tabla: TablaParches, paquete: PaquetePercepcion,
    leer: (celda: number, salida: Float64Array) => void): void {
    const anterior = this.#tabla.get(celda);
    if (anterior?.tick === tick && tabla.marcas.has(celda)) return;
    leer(celda, this.#siguiente);
    const base = (celda >> 8) * CELDAS * COLUMNAS_DERIVADAS + (celda & 255);
    if (!tabla.marcas.has(celda) || this.#siguiente.some((v, k) => !Object.is(anterior?.valores[k], v))) {
      paquete.parche(tabla.id, base, this.#siguiente, CELDAS);
    }
    tabla.marcas.set(celda, tick);
    if (anterior) { anterior.valores.set(this.#siguiente); anterior.tick = tick; }
    else this.#tabla.set(celda, { tick, valores: this.#siguiente.slice() });
  }
}
