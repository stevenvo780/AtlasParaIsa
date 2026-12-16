/**
 * Invariante duro `m3.percepcion`, cada 60 ticks: decisiones de fauna válidas y lote
 * de percepción del tick alineado en celdas, referencias y utilidades.
 */
import { registrar } from '../registro-invariantes.js';
import { REF_NULA, type LotePercepcion, type Percepcion } from '../motor/contratos.js';
import type { World } from '../mundo/tipos.js';

import type { DecisionFaunaV23 } from '../decision/fauna.js';

const muestrasFauna = new WeakMap<World, { tick: number; decisiones: readonly DecisionFaunaV23[] }>();
/** Guarda las decisiones de fauna de este tick para el invariante `m3.percepcion`. */
export function observarFaunaGpu(mundo: World, decisiones: readonly DecisionFaunaV23[]): void {
  muestrasFauna.set(mundo, { tick: mundo.tick, decisiones });
}

const muestras = new WeakMap<World, { tick: number; actores: number; percepcion: Percepcion }>();

/** B2 entrega la muestra al diagnóstico, que la lee en la barrera de publicación. */
export function observarPercepcionGpu(mundo: World, lote: LotePercepcion, percepcion: Percepcion): void {
  muestras.set(mundo, { tick: lote.tick, actores: lote.slots.length, percepcion });
}

registrar({
  id: 'm3.percepcion', carril: 'M3', gravedad: 'dura', alcance: 'global', cadaTicks: 60,
  comprobar(mundo) {
    const fauna = muestrasFauna.get(mundo);
    if (fauna?.tick === mundo.tick) for (const [indice, d] of fauna.decisiones.entries()) {
      if (!Number.isInteger(d.tx) || !Number.isInteger(d.ty) || !Number.isFinite(d.miedo) || d.miedo < 0 ||
        !(d.habituacion >= 0 && d.habituacion <= 1) || !Number.isSafeInteger(d.presa) || d.presa < REF_NULA) {
        return [{ id: 'm3.percepcion', tick: mundo.tick, gravedad: 'dura', detalle: 'Decisión de fauna inválida.', contexto: { indice } }];
      }
    }
    const muestra = muestras.get(mundo);
    if (!muestra || muestra.tick !== mundo.tick) return [];
    const { actores, percepcion: p } = muestra;
    const fallo = (detalle: string, indice?: number) => [
      { id: 'm3.percepcion', tick: mundo.tick, gravedad: 'dura' as const, detalle, contexto: { actores, indice } },
    ];
    if (p.celda.length !== actores * p.q || p.pasos.length !== p.celda.length || p.valor.length !== p.celda.length
      || p.organismo.length !== actores * p.v || p.utilidad.length !== actores * p.a)
      return fallo('Lote de percepción desalineado.');
    for (let i = 0; i < p.celda.length; i++) {
      if (p.celda[i] === -1 ? p.pasos[i] !== -1 || p.valor[i] !== Infinity
        : p.celda[i]! < 0 || p.pasos[i]! < -1 || !Number.isFinite(p.valor[i]))
        return fallo('Resultado de celda inválido.', i);
    }
    for (let i = 0; i < p.organismo.length; i++) {
      const ref = p.organismo[i]!;
      if (ref !== REF_NULA && (!Number.isSafeInteger(ref) || ref < 0))
        return fallo('Referencia de percepción inválida.', i);
    }
    for (let i = 0; i < p.utilidad.length; i++)
      if (!Number.isFinite(p.utilidad[i])) return fallo('Utilidad de percepción no finita.', i);
    return [];
  },
});
