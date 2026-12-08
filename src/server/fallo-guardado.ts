import { appendFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';

/** Segundos que el mundo puede seguir en pausa por un guardado rechazado antes de reiniciar el servicio (`CARTA_PAUSA_MAX_S`). */
export const PAUSA_GUARDADO_MAX_S = 600;

/** Texto completo del fallo (nombre, mensaje, pila y causa): lo que el rechazo dice de verdad, sin recortes. */
export function textoDeFallo(error: unknown): string {
  if (!(error instanceof Error)) return String(error);
  const causa = error.cause === undefined ? '' : `\ncausa: ${textoDeFallo(error.cause)}`;
  return `${error.name}: ${error.message}${error.stack ? `\n${error.stack}` : ''}${causa}`;
}

/**
 * Deja el fallo de un guardado en `guardado-fallido.log`, junto al mundo. El diario del sistema rota en horas y el mundo
 * público estuvo doce horas en pausa sin que quedara dicho por qué se rechazó el paso 140600: este archivo no rota.
 * Nunca lanza: anotar el fallo no puede ser otro fallo.
 */
export function anotarFalloGuardado(rutaMundo: string, tick: number, error: unknown, ahora = new Date()): string | undefined {
  if (!rutaMundo || rutaMundo === ':memory:') return undefined;
  const archivo = resolve(dirname(rutaMundo), 'guardado-fallido.log');
  try {
    appendFileSync(archivo, `${ahora.toISOString()} paso=${tick}\n${textoDeFallo(error)}\n\n`, { mode: 0o600 });
    return archivo;
  } catch { return undefined; }
}
