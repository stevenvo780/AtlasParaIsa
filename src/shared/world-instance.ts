/**
 * Identidad pública de una ejecución guardada, distinta de la semilla, las reglas y el navegador.
 * No es una credencial y no concede acceso al mundo.
 */
/** Id de esa ejecución, si ya existe, y el tick servido. */
export interface WorldInstanceView { instanceId?: string; tick: number; }
/** Verdadero solo si el valor es un UUID v4 en hexadecimales minúsculos. */
export function validWorldInstanceId(value: unknown): value is string {
  return typeof value === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(value);
}
