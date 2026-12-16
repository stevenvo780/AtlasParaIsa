/**
 * Contabilidad fisiológica compartida por personas y fauna.
 * Hambre, sed y energía salen de la vista del cuerpo; la fatiga sigue siendo un escalar.
 */
import { advanceBody, type BodyState, type BodyRates } from './body.js';
import type { VistaCuerpo } from './materia/tipos.js';
/** Estado corporal que avanza con las tasas de un tick. */
export type NeedsBody = BodyState;
/** Tasas por tick de simulación (hambre, sed, energía y fatiga). */
export type NeedsRates = BodyRates;

/** The same physiological accounting is used by people and wildlife; rates are per simulation tick. */
export function advanceNeeds(body: NeedsBody, rates: NeedsRates, dt = 1): void {
  advanceBody(body, rates, dt);
}

const unidad = (n: number): number => (n > 0 ? (n < 1 ? n : 1) : 0);

/** V23 (`v23.cuerpos`): hambre, sed y energía pasan a ser las vistas del cuerpo de átomos (`VistaCuerpo`). La fatiga no
 * se toca: sigue siendo escalar. */
export function necesidadesDeVista(body: NeedsBody, vista: Readonly<Pick<VistaCuerpo, 'hambre' | 'sed' | 'energia'>>): void {
  body.hunger = unidad(vista.hambre); body.thirst = unidad(vista.sed); body.energy = unidad(vista.energia);
}
