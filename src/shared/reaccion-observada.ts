/**
 * Una reacción que `ArenaMateria.aplicar` ejecutó de verdad. No se infiere de una fórmula ni de
 * comparar dos fotos. Ausente en la vista = este fotograma no trae la observación.
 */
export interface ReaccionObservada {
  /** Paso del mundo en que se aplicó. */
  tick: number;
  /** Veces que esa aplicación consumió. */
  veces: number;
  /** Sustancia de entrada. `b === 0` es unaria. */
  a: number;
  b: number;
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
  alcance?: 'lote' | 'pagina';
}
