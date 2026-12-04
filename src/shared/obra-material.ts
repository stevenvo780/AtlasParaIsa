import type { Forma } from './materia.js';

export const AREA_OBRA_M2 = 1;
export const MASA_PORTANTE_KG_M2 = 8;
export const COBERTURA_COBIJO = 0.5;

/** Límite geométrico. La ley comprueba aparte que la materia pueda soportar carga. */
export function areaPortantePorForma(forma: Pick<Forma, 'largo' | 'ancho' | 'grueso'>, masa: number): number {
  return forma.grueso > 0 ? Math.min(forma.largo * forma.ancho, masa / MASA_PORTANTE_KG_M2) : 0;
}
