/**
 * Geometría de una celda de obra: área, masa portante por m² y cobertura mínima
 * de cobijo. La ley comprueba aparte que la materia aguante la carga.
 */
import type { Forma } from './materia.js';

/** Área de una celda de obra, en m². */
export const AREA_OBRA_M2 = 1;
/** Masa que una pieza necesita por m² para contar como portante. */
export const MASA_PORTANTE_KG_M2 = 8;
/** Fracción de área portante a partir de la cual hay cobijo. */
export const COBERTURA_COBIJO = 0.5;

/** Área portante (m²): min(largo×ancho, masa / MASA_PORTANTE) si grueso > 0; si no, 0.
 * Límite geométrico. La ley comprueba aparte que la materia pueda soportar carga. */
export function areaPortantePorForma(forma: Pick<Forma, 'largo' | 'ancho' | 'grueso'>, masa: number): number {
  return forma.grueso > 0 ? Math.min(forma.largo * forma.ancho, masa / MASA_PORTANTE_KG_M2) : 0;
}
