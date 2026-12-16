/**
 * Una muestra de reacción aplicada por arena. La ventana es la de las métricas caras de la cinta
 * (`ESTADISTICAS_CARAS_CADA_TICKS` en `world/statistics.ts`, 200 pasos): como mucho un registro
 * nuevo por ventana. Sin otra reacción, se conserva el anterior con su tick y la cabecera no cambia
 * por este campo. No viaja en el guardado: solo el WeakMap de la arena viva.
 */
import type { ReaccionObservada } from '../../shared/reaccion-observada.js';
import { PAGE_CELLS, PAGE_SIDE } from '../soa/region.js';
import { Rol, type ArenaMateria, type LoteRef, type Reaccion } from './tipos.js';

/** Lo que la arena concreta sabe de un lote al aplicar: su celda y su rol (`ArenaLotes.muestra`). */
type UbicacionReaccion = Pick<ReaccionObservada, 'celda' | 'rol' | 'x' | 'y' | 'alcance'>;
type MuestraLote = { ubicacionReaccion?: (l: LoteRef) => UbicacionReaccion; muestra?: (l: LoteRef) => { celda: number; rol: Rol } };
/** Terreno mínimo para convertir una celda de arena en coordenadas del mundo. */
export interface TerrenoUbicacion { paginaX?: Int32Array; paginaY?: Int32Array }

/** Igual que `ESTADISTICAS_CARAS_CADA_TICKS`. El test de muestra lo comprueba contra esa constante. */
export const VENTANA_MUESTRA_REACCION = 200;

const muestra = new WeakMap<ArenaMateria, ReaccionObservada>();
const historial = new WeakMap<ArenaMateria, ReaccionObservada[]>();
/** La misma observación, copiada al mundo reunido: su arena es otra y el WeakMap no viaja. */
const publicada = new WeakMap<object, ReaccionObservada>();
const historialPublicado = new WeakMap<object, ReaccionObservada[]>();
/** Tope del historial de reacciones observadas por arena o por mundo. */
export const MAX_REACCIONES = 8;
function anotarEnHistorial(mapa: WeakMap<object, ReaccionObservada[]>, clave: object, obs: ReaccionObservada): void {
  const prev = mapa.get(clave) ?? [];
  if (prev[0]?.tick === obs.tick && prev[0]?.lote === obs.lote && prev[0]?.a === obs.a && prev[0]?.b === obs.b) return;
  mapa.set(clave, [obs, ...prev.filter(r => !(r.tick === obs.tick && r.lote === obs.lote))].slice(0, MAX_REACCIONES));
}

const ventanaDe = (tick: number): number => Math.floor(tick / VENTANA_MUESTRA_REACCION);

/** Cabe otra muestra: no hay ninguna, o la guardada es de una ventana anterior. */
export function muestraAbierta(arena: ArenaMateria | undefined, tick: number): boolean {
  if (!arena || !Number.isFinite(tick) || tick < 0) return false;
  const previa = muestra.get(arena);
  return !previa || ventanaDe(previa.tick) !== ventanaDe(tick);
}

/** Copia la observación al mundo reunido y la antepone a su historial. */
export function fijarReaccionPublicada(mundo: object, obs: ReaccionObservada): void {
  publicada.set(mundo, obs);
  anotarEnHistorial(historialPublicado, mundo, obs);
}
/** Historial publicado del mundo, de la más reciente a la más antigua (como mucho `MAX_REACCIONES`). */
export function reaccionesPublicadas(mundo: object | undefined): ReaccionObservada[] {
  return mundo ? [...(historialPublicado.get(mundo) ?? (publicada.get(mundo) ? [publicada.get(mundo)!] : []))] : [];
}

/** Última observación copiada al mundo, si hay alguna. */
export function reaccionPublicada(mundo: object | undefined): ReaccionObservada | undefined {
  return mundo ? publicada.get(mundo) : undefined;
}

/** Guarda la reacción si la ventana de muestra sigue abierta. La celda se lee de la arena al aplicar. */
export function anotarReaccionAplicada(arena: ArenaMateria, reaccion: Reaccion, veces: number, lote: LoteRef, tick: number): void {
  if (!(veces > 0) || !muestraAbierta(arena, tick)) return;
  // La celda y el rol se registran AHORA, al aplicar, desde la propia arena — nunca escaneando teselas al proyectar.
  let ubicacion: UbicacionReaccion | undefined;
  try {
    const a = arena as MuestraLote;
    if (a.ubicacionReaccion) ubicacion = a.ubicacionReaccion(lote);
    else {
      const m = a.muestra?.(lote);
      if (m && Number.isSafeInteger(m.celda)) ubicacion = { celda: m.celda, rol: m.rol };
    }
  } catch { /* lote ya liberado: la observación queda sin celda */ }
  const obs: ReaccionObservada = { tick, veces, a: reaccion.a, b: reaccion.b, nivel: reaccion.nivelT, lote, ...ubicacion };
  muestra.set(arena, obs);
  anotarEnHistorial(historial, arena, obs);
}

/**
 * Los depósitos de aire, mar y cielo pertenecen a toda la página. Sus coordenadas identifican la página
 * con su origen. Los demás lotes con celda usan el desplazamiento dentro de ella.
 */
export function coordenadasReaccion(celda: number, rol: number | undefined, terreno: TerrenoUbicacion): Pick<ReaccionObservada, 'x' | 'y' | 'alcance'> | undefined {
  if (celda < 0) return undefined;
  const pagina = Math.floor(celda / PAGE_CELLS), px = terreno.paginaX?.[pagina], py = terreno.paginaY?.[pagina];
  if (px === undefined || py === undefined) return undefined;
  const x = px * PAGE_SIDE, y = py * PAGE_SIDE;
  if (rol === Rol.Aire || rol === Rol.Mar || rol === Rol.Cielo) return { x, y, alcance: 'pagina' };
  const local = celda % PAGE_CELLS;
  return { x: x + local % PAGE_SIDE, y: y + Math.floor(local / PAGE_SIDE), alcance: 'lote' };
}

/** Rellena x, y y alcance a partir de la celda, si la observación aún no tiene coordenadas. */
export function ubicarReaccion(obs: ReaccionObservada, terreno: TerrenoUbicacion): ReaccionObservada {
  if (obs.celda === undefined || obs.x !== undefined) return obs;
  const ubicacion = coordenadasReaccion(obs.celda, obs.rol, terreno);
  return ubicacion ? { ...obs, ...ubicacion } : obs;
}
/** Localiza cada observación y recorta la lista a `MAX_REACCIONES`. */
export function ubicarReacciones(lista: readonly ReaccionObservada[], terreno: TerrenoUbicacion): ReaccionObservada[] {
  return lista.slice(0, MAX_REACCIONES).map(o => ubicarReaccion(o, terreno));
}

/**
 * Arma el callback solo si esta ventana todavía no tiene muestra. Tras guardarla, el callback se quita
 * y el paso deja de llamarlo. `tickActual` se lee al aplicar, no al armar.
 */
export function rearmarMuestraReaccion(
  ctx: { anotar?: (reaccion: Reaccion, veces: number, lote: LoteRef) => void },
  arena: ArenaMateria,
  tickActual: () => number,
): void {
  if (ctx.anotar || !muestraAbierta(arena, tickActual())) return;
  ctx.anotar = (reaccion, veces, lote) => {
    const tick = tickActual();
    anotarReaccionAplicada(arena, reaccion, veces, lote, tick);
    if (!muestraAbierta(arena, tick)) ctx.anotar = undefined;
  };
}

/** Última muestra de la arena viva, si hay alguna. */
export function reaccionObservadaDe(arena: ArenaMateria | undefined): ReaccionObservada | undefined {
  return arena ? muestra.get(arena) : undefined;
}
/** Historial de la arena viva; si no hay historial, la última muestra. */
export function reaccionesObservadasDe(arena: ArenaMateria | undefined): ReaccionObservada[] {
  if (!arena) return [];
  const h = historial.get(arena);
  if (h?.length) return [...h];
  const m = muestra.get(arena);
  return m ? [m] : [];
}
/** Copia con la celda del lote localizada; sin celda devuelve la misma observación. */
export function conCoordenadas(obs: ReaccionObservada, x: number | undefined, y: number | undefined): ReaccionObservada {
  return x === undefined || y === undefined ? obs : { ...obs, x, y };
}
