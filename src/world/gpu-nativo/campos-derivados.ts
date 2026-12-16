/**
 * Parches incrementales de la tabla R_DER: estáticas por diferencia y
 * dinámicos (ocupación, carroña, agua) que cambian sin versionVisible.
 */
import type { TerrenoPercepcion } from '../decision/terreno-percepcion.js';
import type { PaquetePercepcion } from './percepcion.js';

const CELDAS = 256;
/** Ocho columnas SoA por celda: terreno estático y ocupación, carroña y agua. */
export const COLUMNAS_DERIVADAS = 8;
// Columnas estaticas/de terreno: se re-suben por pagina solo si cambia su version.
// El agua (potable y abierta) NO es estatica: sale de los cuantos de materia de
// la celda y cambia al beber o al moverse el agua sin subir versionVisible.
const ESTATICAS = [0, 1, 3, 6] as const;
const COL_OCUPACION = 7, COL_CARRONA = 5, COL_AGUA = 2, COL_AGUA_ABIERTA = 4;

interface TablaParches { id: number; marcas: Map<number, number>; capacidad?: number }

/** Terreno publicado, en SoA por pagina. Las paginas ajenas se consumen
 * como las publico su dueno. Una publicacion durante la copia invalida el lote. */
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
    if (version !== Atomics.load(terreno.versionVisible, pagina)) throw new Error('Pagina visible cambio durante la subida');
    tabla.marcas.set(pagina, version);
  }
}

/** Ocupación, carroña y agua del tick. No son columnas estáticas de la página. */
export interface DinamicosDerivados {
  /** Ocupacion actual por celda (solo celdas ocupadas). */
  ocupacion: ReadonlyMap<number, number>;
  /** Carrona actual por celda (solo celdas con cadaveres, ya enumeradas por pagina). */
  carrona: ReadonlyMap<number, number>;
  /** Agua potable actual por celda del halo (fuente: cuantos de materia). */
  aguaPotable: ReadonlyMap<number, number>;
  /** Agua abierta actual por celda del halo (1 si su lote de agua tiene H2O). */
  aguaAbierta: ReadonlyMap<number, number>;
}

/**
 * Derivados R_DER por evento, no por halo:
 * - estaticas (terreno, humedad, dueno, pasto): lectura ligera SoA por celda
 *   distinta del halo (sus fuentes se escriben sin marcar version de pagina)
 *   y parche solo si el valor cambio;
 * - ocupacion: solo celdas ocupadas ahora + limpieza de las del tick anterior;
 * - carrona: solo celdas con cadaveres enumeradas por pagina + limpieza anterior;
 * - agua: desde los cuantos de materia de cada celda del halo, por tick.
 * La copia residente se conserva por celda para parchear solo diferencias.
 */
export class CamposDerivados {
  readonly #residente = new Map<number, Float64Array>();
  #ocupadasAntes = new Set<number>();
  #carronaAntes = new Set<number>();
  // Identidad de la tabla VRAM R_DER a la que pertenece la copia residente:
  // objeto tabla, su vramId y su capacidad. Si cambia cualquiera (reapertura
  // tras fallar() o crecimiento a la siguiente potencia de 2), la VRAM nueva
  // es memoria sin inicializar y la copia residente deja de valer.
  #tablaResidente?: TablaParches;
  #idResidente?: number;
  #capacidadResidente?: number;

  #ligarTabla(tabla: TablaParches): void {
    if (this.#tablaResidente === tabla && this.#idResidente === tabla.id
      && this.#capacidadResidente === tabla.capacidad) return;
    this.#tablaResidente = tabla;
    this.#idResidente = tabla.id;
    this.#capacidadResidente = tabla.capacidad;
    this.#residente.clear();
    this.#ocupadasAntes = new Set();
    this.#carronaAntes = new Set();
  }
  readonly #siguiente = new Float64Array(COLUMNAS_DERIVADAS);
  readonly #uno = new Float64Array(1);

  #parcheColumna(celda: number, columna: number, valor: number, tabla: TablaParches, paquete: PaquetePercepcion): void {
    const residente = this.#residente.get(celda);
    if (residente && Object.is(residente[columna], valor)) return;
    this.#uno[0] = valor;
    const base = (celda >> 8) * CELDAS * COLUMNAS_DERIVADAS + (celda & 255) + columna * CELDAS;
    paquete.parche(tabla.id, base, this.#uno, CELDAS);
    if (residente) residente[columna] = valor;
    else { const fila = new Float64Array(COLUMNAS_DERIVADAS).fill(NaN); fila[columna] = valor; this.#residente.set(celda, fila); }
  }

  /**
   * Sube el lote: estáticas por lectura ligera, dinámicos del tick y limpieza
   * de ocupación o carroña que ya no está. Si la tabla VRAM cambió, tira la copia.
   */
  actualizarLote(celdas: ReadonlySet<number>, paginas: ReadonlySet<number>, terreno: TerrenoPercepcion,
    tabla: TablaParches, paquete: PaquetePercepcion,
    leer: (celda: number, salida: Float64Array) => void, dinamicos: DinamicosDerivados,
    leerEstaticas?: (celda: number, salida: Float64Array) => void): void {
    void paginas; void terreno;
    this.#ligarTabla(tabla);
    // Las fuentes SoA de las estaticas se escriben a veces sin marcar la version
    // de la pagina (humedad, pasto): la garantia 0-drift manda re-leerlas con la
    // lectura ligera (solo arrays SoA, sin materia) y parchear solo diferencias.
    // Sin lectura ligera se cae a leer() completo la primera vez que se ve la celda.
    for (const celda of celdas) {
      const residente = this.#residente.get(celda);
      if (leerEstaticas) {
        leerEstaticas(celda, this.#siguiente);
        for (const columna of ESTATICAS) this.#parcheColumna(celda, columna, this.#siguiente[columna]!, tabla, paquete);
      } else if (!residente || Number.isNaN(residente[0]!)) {
        leer(celda, this.#siguiente);
        for (const columna of ESTATICAS) this.#parcheColumna(celda, columna, this.#siguiente[columna]!, tabla, paquete);
      }
      this.#parcheColumna(celda, COL_OCUPACION, dinamicos.ocupacion.get(celda) ?? 0, tabla, paquete);
      this.#parcheColumna(celda, COL_CARRONA, dinamicos.carrona.get(celda) ?? 0, tabla, paquete);
      this.#parcheColumna(celda, COL_AGUA, dinamicos.aguaPotable.get(celda) ?? 0, tabla, paquete);
      this.#parcheColumna(celda, COL_AGUA_ABIERTA, dinamicos.aguaAbierta.get(celda) ?? 0, tabla, paquete);
    }
    // Limpieza dinamica O(N): lo ocupado/con carrona ayer que hoy ya no lo esta.
    for (const celda of this.#ocupadasAntes) {
      if (!dinamicos.ocupacion.has(celda)) this.#parcheColumna(celda, COL_OCUPACION, 0, tabla, paquete);
    }
    for (const celda of this.#carronaAntes) {
      if (!dinamicos.carrona.has(celda)) this.#parcheColumna(celda, COL_CARRONA, 0, tabla, paquete);
    }
    // Celdas ocupadas/con carrona fuera del halo tambien deben quedar en VRAM por si entran manana.
    for (const [celda, valor] of dinamicos.ocupacion) {
      if (!celdas.has(celda)) this.#parcheColumna(celda, COL_OCUPACION, valor, tabla, paquete);
    }
    for (const [celda, valor] of dinamicos.carrona) {
      if (!celdas.has(celda)) this.#parcheColumna(celda, COL_CARRONA, valor, tabla, paquete);
    }
    this.#ocupadasAntes = new Set(dinamicos.ocupacion.keys());
    this.#carronaAntes = new Set(dinamicos.carrona.keys());
  }

  /** Comprobacion 0-drift: residente incremental contra leer() celda a celda. */
  verificar(celdas: Iterable<number>, leer: (celda: number, salida: Float64Array) => void,
    dinamicos?: DinamicosDerivados): void {
    const esperado = new Float64Array(COLUMNAS_DERIVADAS);
    for (const celda of celdas) {
      leer(celda, esperado);
      if (dinamicos) {
        esperado[COL_OCUPACION] = dinamicos.ocupacion.get(celda) ?? 0;
        esperado[COL_CARRONA] = dinamicos.carrona.get(celda) ?? 0;
        esperado[COL_AGUA] = dinamicos.aguaPotable.get(celda) ?? 0;
        esperado[COL_AGUA_ABIERTA] = dinamicos.aguaAbierta.get(celda) ?? 0;
      }
      const residente = this.#residente.get(celda);
      if (!residente) throw new Error(`Derivados sin residente en celda ${celda}`);
      for (let k = 0; k < COLUMNAS_DERIVADAS; k++) {
        if (!Object.is(residente[k], esperado[k])) {
          throw new Error(`Derivados difieren en celda ${celda} columna ${k}: residente ${residente[k]} != clasico ${esperado[k]}`);
        }
      }
    }
  }
}
