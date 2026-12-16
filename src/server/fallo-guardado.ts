/**
 * Pausa por un guardado rechazado: anota el fallo junto al mundo y, pasado el plazo,
 * sale con 75 para que el servicio reinicie sobre el último guardado verificado.
 */
import { appendFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';

/** Segundos que el mundo puede seguir en pausa por un guardado rechazado antes de reiniciar el servicio (`CARTA_PAUSA_MAX_S`). */
export const PAUSA_GUARDADO_MAX_S = 600;

/** Cuántos eslabones de `cause` se siguen antes de cortar: una cadena real no pasa de unos pocos. */
const PROFUNDIDAD_MAX_CAUSAS = 16;

/** `String(v)` que no lanza: un objeto sin prototipo, un `toString` roto o un proxy hostil no pueden ocultar el fallo. */
function textoSeguro(valor: unknown): string {
  try { return String(valor); } catch { /* sin conversión directa */ }
  try { return Object.prototype.toString.call(valor); } catch { return '[valor ilegible]'; }
}
/** Lee una propiedad sin que un getter roto la convierta en otro fallo. */
function leer(objeto: object, clave: string): unknown {
  try { return (objeto as Record<string, unknown>)[clave]; } catch { return undefined; }
}

/**
 * Texto completo del fallo (nombre, mensaje, pila y causas): lo que el rechazo dice de verdad, sin recortes. Sigue la cadena
 * de `cause` sin recursión, con los nodos ya vistos y un tope de profundidad, y nunca lanza: anotar un fallo no puede ser otro.
 */
export function textoDeFallo(error: unknown): string {
  const vistos = new Set<unknown>();
  let texto = '', prefijo = '';
  let actual = error;
  for (let profundidad = 0; ; profundidad++) {
    if (vistos.has(actual)) { texto += `${prefijo}[causa cíclica]`; break; }
    if (profundidad >= PROFUNDIDAD_MAX_CAUSAS) { texto += `${prefijo}[profundidad máxima]`; break; }
    if (!(actual instanceof Error)) { texto += prefijo + textoSeguro(actual); break; }
    vistos.add(actual);
    const nombre = textoSeguro(leer(actual, 'name')), mensaje = textoSeguro(leer(actual, 'message')), pila = leer(actual, 'stack');
    texto += `${prefijo}${nombre}: ${mensaje}${pila ? `\n${textoSeguro(pila)}` : ''}`;
    const causa = leer(actual, 'cause');
    if (causa === undefined) break;
    prefijo = '\ncausa: ';
    actual = causa;
  }
  return texto;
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

/** Mayor plazo en segundos que cabe en un `setTimeout` de Node (entero de 32 bits en ms): más allá se dispararía al instante. */
export const PAUSA_GUARDADO_TOPE_S = Math.floor(2_147_483_647 / 1000);

/**
 * Lee `CARTA_PAUSA_MAX_S` una sola vez, al arrancar: omitida o vacía → `PAUSA_GUARDADO_MAX_S`; `0` → desactivada (el mundo
 * se queda en pausa sin salir con 75); entero positivo → ese plazo, acotado a `PAUSA_GUARDADO_TOPE_S`. Cualquier otra cosa
 * (negativo, decimal, texto) es un error de configuración y lanza: no debe aflorar más tarde disfrazado de caída del worker.
 */
export function resolverPausaGuardadoMaxS(env: Readonly<Record<string, string | undefined>>): number {
  const crudo = env.CARTA_PAUSA_MAX_S;
  if (crudo === undefined || crudo.trim() === '') return PAUSA_GUARDADO_MAX_S;
  const texto = crudo.trim();
  if (!/^\d+$/.test(texto)) throw new Error('CARTA_PAUSA_MAX_S debe ser un entero no negativo (0 desactiva el reinicio automático).');
  return Math.min(Number(texto), PAUSA_GUARDADO_TOPE_S);
}

export interface ReinicioPorPausa {
  /** Programa la salida con 75 para dentro del plazo. Devuelve si programó algo: no lo hace con plazo 0, con una pausa ya
   * en cuenta atrás ni después de `cancelar()`. */
  alPausar(aviso: { tick?: number; motivo?: string }): boolean;
  /** Apaga el temporizador y cierra la puerta a otros nuevos: el apagado controlado nunca debe acabar en `salir(75)`. */
  cancelar(): void;
  readonly activo: boolean;
}

/** La cuenta atrás de una pausa por guardado rechazado: un solo temporizador, sin retener el proceso y cancelable. */
export function programarReinicioPorPausa(opciones: {
  plazoS: number; salir: (codigo: number) => void; registrar?: (mensaje: string) => void;
}): ReinicioPorPausa {
  const { plazoS, salir } = opciones;
  const registrar = opciones.registrar ?? ((mensaje: string) => console.error(mensaje));
  let temporizador: ReturnType<typeof setTimeout> | undefined;
  let cancelado = false;
  return {
    alPausar(aviso) {
      if (cancelado || temporizador !== undefined) return false;
      if (plazoS === 0) {
        registrar(`El mundo quedó en pausa en el paso ${aviso.tick ?? '?'} (${aviso.motivo ?? 'sin motivo'}); el reinicio automático está desactivado (CARTA_PAUSA_MAX_S=0).`);
        return false;
      }
      registrar(`El mundo quedó en pausa en el paso ${aviso.tick ?? '?'} (${aviso.motivo ?? 'sin motivo'}); reinicio con 75 en ${plazoS} s.`);
      temporizador = setTimeout(() => {
        temporizador = undefined;
        registrar('Plazo de pausa agotado: salgo con 75 para que el servicio reinicie.');
        salir(75);
      }, plazoS * 1000);
      temporizador.unref();
      return true;
    },
    cancelar() {
      cancelado = true;
      if (temporizador !== undefined) clearTimeout(temporizador);
      temporizador = undefined;
    },
    get activo() { return temporizador !== undefined; },
  };
}
