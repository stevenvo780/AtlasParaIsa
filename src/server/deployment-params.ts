/**
 * Params del despliegue, el escalón más alto sobre los defaults o la instantánea.
 * `CARTA_PARAMS` solo pisa las claves que nombra; un mundo cargado no recibe leyes nuevas.
 */
import { DEFAULT_PARAMS, parseParams, type WorldParams } from '../world/params.js';
import { hostFullHardwareParams, hostOpenWorldParams, hostParams } from './hardware-limits.js';

/**
 * Configuración explícita del despliegue: el escalón más alto de la precedencia
 * (`DEFAULT_PARAMS` → params de la instantánea → esto). Un mundo nuevo parte de
 * `DEFAULT_PARAMS`; uno cargado, de su instantánea, cuyas claves ausentes ya completó
 * `readSnapshotParams` con `HISTORICAL_PARAMS`. El despliegue no inyecta una ley que
 * `CARTA_PARAMS` no nombre. Vive fuera de `main.ts` para que las pruebas ejerciten la
 * receta real de producción en vez de una copia parecida.
 *
 * Por defecto se guarda cada 100 pasos y siempre que llega un gesto. `CARTA_PARAMS`
 * permite ajustar los parámetros admitidos, incluida la cadencia de guardado y la ventana de poda.
 */
export const PRODUCTION_PARAMS = 'persistencia.cadaTicks=100,persistencia.ventanaEventosTicks=24000';

/**
 * Los overrides del despliegue aplicados encima de `base`, clave a clave. Para un mundo
 * nuevo `base` son los defaults (`DEFAULT_PARAMS`); para un mundo cargado son los
 * params de su instantánea (completados con `HISTORICAL_PARAMS`),
 * que solo ceden en las claves que el operador nombra de verdad. Reemplazar el objeto entero
 * por los overrides haría que un mundo generado con `agua.cuencas=1` se recargara, se midiera y
 * se volviera a guardar con 0,4 sin decir nada, simulando un régimen distinto del que lo generó.
 */
export function deploymentParams(base: WorldParams = DEFAULT_PARAMS, carta = process.env.CARTA_PARAMS): WorldParams {
  return parseParams(`${PRODUCTION_PARAMS}${carta ? `,${carta}` : ''}`, base);
}

/**
 * Params de un mundo nuevo: perfil del host y, encima, `deploymentParams`.
 * `CARTA_OPEN_WORLD=1` usa el mundo abierto. Si no, `CARTA_FULL_HARDWARE=1` reparte
 * todos los chips, salvo dueños o fotograma V23, que quedan en los límites de `hostParams`.
 */
export function paramsNuevosDeDespliegue(): WorldParams {
  const carta = process.env.CARTA_PARAMS;
  const arranque = deploymentParams(DEFAULT_PARAMS, carta);
  const v23 = arranque.v23.duenos || arranque.v23.fotograma;
  const sinDespachoHeredado = v23 ? { nvrtcAvailable: () => false, cpuThreads: () => 1 } : undefined;
  const leyes = parseParams({ v23: arranque.v23 }, DEFAULT_PARAMS);
  const base = process.env.CARTA_OPEN_WORLD === '1' ? hostOpenWorldParams(leyes, sinDespachoHeredado)
    : process.env.CARTA_FULL_HARDWARE === '1' && !v23 ? hostFullHardwareParams(leyes) : hostParams(leyes);
  return deploymentParams(base, carta);
}
