/**
 * Contadores de las leyes V23 en `world.totals`. `mundo/validar.ts` los admite junto a los heredados. Módulo hoja: el
 * validador no puede importar las leyes sin cerrar ciclos.
 */
export const TOTALES_V23 = [
  'v23DietaKg', 'v23DietaFaunaKg', 'v23CazaKg', 'v23BebidaKg', 'v23ForrajeoKg', 'v23RecogidaKg', 'v23CargaKgTick', 'v23MasaKgTick',
  'recetasPerdidas', 'recetasRedescubiertas',
] as const;
/** Nombre de un contador V23 admitido en `world.totals`. */
export type TotalV23 = (typeof TOTALES_V23)[number];
