/**
 * Observación de una reacción que `ArenaMateria.aplicar` ejecutó de verdad. Viaja
 * en la vista; ausente = este fotograma no trae la observación.
 */

/** Reacción aplicada. No se infiere de una fórmula ni de comparar dos fotos. */
export interface ReaccionObservada {
  /** Paso del mundo en que se aplicó. */
  tick: number;
  /** Veces que esa aplicación consumió. */
  veces: number;
  /** Sustancia de entrada. `b === 0` es unaria. */
  a: number;
  b: number;
  /** Nivel de temperatura al aplicar. */
  nivel: number;
  /** Lote en el que corrió. Alcance: ese lote, no la casa ni el mundo entero. */
  lote: number;
  /** Celda del lote, si la proyección pudo localizarla. Ausente = no localizada, nunca 0,0. */
  x?: number;
  y?: number;
  /** Celda de arena del lote registrada al aplicar la reacción (sin escaneos en la proyección). */
  celda?: number;
  /** Rol del lote al aplicar; el aire se representa con alcance de página, no de una tesela. */
  rol?: number;
  /** Alcance espacial de la observación. */
  alcance?: 'lote' | 'pagina';
}
