/**
 * Archivo de definiciones tecnológicas: versión de la gramática, contadores de uso
 * y la consulta paginada de ejecuciones. La firma no depende de las reglas del mundo.
 */
import type { TechnologyRecipe } from './technology.js';

/** Versión inmutable de la gramática y la firma, independiente de la versión de reglas del mundo. */
export const TECHNOLOGY_ARCHIVE_LAWS_VERSION = 1 as const;
/** Definición archivada: la receta sin contadores de uso, con la versión de leyes de esta gramática. */
export type TechnologyDefinition = Omit<TechnologyRecipe, 'uses' | 'utility' | 'manufactured'> & {
  lawsVersion: typeof TECHNOLOGY_ARCHIVE_LAWS_VERSION;
};
/** Contadores de uso, utilidad y fabricación de una definición. */
export interface TechnologyStats { uses: number; utility: number; manufactured: number; }
/** Esos contadores anclados a una receta y a un tick. */
export interface TechnologyStatsRecord extends TechnologyStats { recipeId: string; tick: number; }
/** Los seriales hasta esta frontera nunca se reclamaron como observaciones conservadas. */
export interface TechnologyHistoryOrigin { version: 1; startsAfter: number; }
/** Consulta de ejecuciones archivadas. `afterSerial` y `asOfTick` acotan qué entra en la lectura. */
export interface TechnologyExecutionQuery {
  /** Solo recibos con serial posterior a este. */
  afterSerial?: number;
  /** Solo recibos con tick ≤ este. */
  asOfTick?: number;
  /** La paginación acota cada lectura, no el número de recibos archivados a lo largo de la vida. */
  limit?: number;
}
