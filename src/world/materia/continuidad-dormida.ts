/**
 * Continuidad de un chunk dormido: ventanas macro del intervalo y luz media entre dos ticks.
 * El desborde de especies cubre las altas transitorias de cada despertar.
 */
import { LUZ_CREPSCULO } from '../ecologia-constantes.js';
import { TICKS_PER_DAY } from '../mundo/tipos.js';
import type { ChunkMeta } from '../spatial.js';

const DT_MACRO = 240;
const MAX_VENTANAS = 3;

/** Holgura de arena para las altas transitorias de especies durante los subpasos de cada página. */
export const DESBORDE_POR_DESPERTAR = MAX_VENTANAS * 16 * 256;

/** Los chunks generados en el instante no llevan ni sello de archivo ni fecha de retiro. */
export function requiereReservaDormida({ lastTick, lifeVersion }: ChunkMeta, tick: number): boolean {
  return lastTick < tick && (lastTick > 0 || lifeVersion !== undefined);
}

/** Divide todo el intervalo, ampliando la ventana cuando el archivo abarca muchos días. */
export function ventanasDormidas(dt: number): number {
  return Math.min(MAX_VENTANAS, Math.ceil(dt / DT_MACRO));
}

/** Luz acumulada en el resto de un día. El tick que cierra el día ya es amanecer. */
function dosis(resto: number): number {
  const dia = Math.max(0, Math.min(1200, resto - 299));
  const crepusculo = Math.min(299, resto) + Math.max(0, Math.min(300, resto - 1499))
    + Math.max(0, resto - (TICKS_PER_DAY - 1));
  return dia + crepusculo * LUZ_CREPSCULO;
}

/** Media en (desde, hasta], ponderando por la fracción de tick en cada extremo. */
export function luzDormida(desde: number, hasta: number): number {
  const dias = Math.floor(hasta / TICKS_PER_DAY) - Math.floor(desde / TICKS_PER_DAY);
  const luz = dias * (1200 + 600 * LUZ_CREPSCULO) + dosis(hasta % TICKS_PER_DAY) - dosis(desde % TICKS_PER_DAY);
  return Math.max(0, Math.min(1, luz / (hasta - desde)));
}
