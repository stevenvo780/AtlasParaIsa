/**
 * Arenas virtuales de los lotes de materia, su desborde y, si se pide, la composición aparte.
 */
import { LOTES_POR_BLOQUE } from '../materia/arena.js';
import { PageArena } from '../soa/arena.js';

/** Reserva histórica y mínimo aceptado (2²³ lotes). Es el default de las arenas. */
export const RESERVA_LOTES_HISTORICA = 2 ** 23;
/** Reserva virtual comprobada con SAB crecibles de Node en x64. Los punteros siguen cabiendo en u32. */
export const RESERVA_LOTES_MAXIMA = 2 ** 26;
/** Huecos de desborde reservados por cada lote de la arena principal. */
export const DESBORDES_POR_LOTE = 4;

/** Arenas de lotes y desborde; `contenido` existe solo cuando la composición va aparte. */
export interface ArenasMateria {
  lotes: PageArena;
  desborde: PageArena;
  contenido?: PageArena;
}

/** Exige un entero seguro entre el mínimo histórico y el máximo, múltiplo del bloque de lotes. */
export function validarReservaLotesMateria(lotes: number): void {
  if (!Number.isSafeInteger(lotes) || lotes < RESERVA_LOTES_HISTORICA || lotes > RESERVA_LOTES_MAXIMA
    || lotes % LOTES_POR_BLOQUE !== 0) throw new RangeError('Reserva virtual de lotes de materia inválida.');
}

/** Crea los SAB sin comprometer su capacidad máxima. F0 crece las columnas cuando hacen falta. */
export function crearArenasMateria(lotes = RESERVA_LOTES_HISTORICA, separarComposicion = false): ArenasMateria {
  validarReservaLotesMateria(lotes);
  return { lotes: new PageArena(lotes), desborde: new PageArena(DESBORDES_POR_LOTE * lotes),
    ...(separarComposicion && { contenido: new PageArena(lotes) }) };
}
