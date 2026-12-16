/**
 * La columna binaria del fotograma trae masa, sustancia principal, carga y temperatura.
 * Un cuerpo lento ya proyectado se actualiza con esos números. Sin él, solo se arma cuerpo
 * si existe una base completa: la columna no conoce masa adulta, reservas ni gestación.
 * Una cinta antigua sin esa base deja el cuerpo ausente, en vez de inventar compartimentos.
 */
import type { CuerpoVisible } from './vistas-v23.js';

/** Masa, sustancia principal, carga y temperatura de la columna binaria del fotograma. */
export interface ColumnaCuerpo {
  masa: number;
  principal: number;
  /** Ausente = el esquema de ese fotograma no tenía el campo. */
  carga?: number;
  T?: number;
}

const fin = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

/** Actualiza un cuerpo ya proyectado con la columna; sin base completa deja el cuerpo ausente. */
export function cuerpoDeColumna(base: CuerpoVisible | undefined, col: ColumnaCuerpo): CuerpoVisible | undefined {
  // Las cintas viejas pudieron persistir cuerpos parciales con un cast; el tipo no valida bytes históricos.
  if (base && ['masa', 'masaAdulta', 'reserva', 'agua', 'digestivo', 'carga', 'T', 'principal']
    .every(campo => fin(Reflect.get(base, campo)))) {
    return {
      ...base,
      ...(fin(col.masa) ? { masa: col.masa } : {}),
      ...(col.principal > 0 ? { principal: col.principal } : {}),
      ...(fin(col.carga) ? { carga: col.carga } : {}),
      ...(fin(col.T) ? { T: col.T } : {}),
    };
  }
  return undefined;
}
