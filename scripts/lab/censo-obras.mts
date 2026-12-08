/**
 * scripts/lab/censo-obras.mts — corre el mundo de `encender` y al cierre de cada día clasifica las obras materiales
 * (v23.obra) como en el diagnóstico de V30.1: vacía, parcial, terminada con cobijo, ruina con piezas, ruina sin piezas.
 * Solo mide: no cambia nada del mundo. Comprueba invariantes y conservación cada `--cada` ticks (240 por defecto).
 *
 *   tsx scripts/lab/censo-obras.mts --semilla 51926 --hasta intentos --regimen abierto --hilos 4 --dias 20 [--cada 240] [--salida f.jsonl]
 *
 * Una fila `{tipo:'dia'}` por día con `obras`, otra `{tipo:'fin'}` con violaciones duras y el balance exacto.
 */
import { appendFileSync, writeFileSync } from 'node:fs';
import { createWorld, stepWorld, TICKS_PER_DAY, worldContext, type World } from '../../src/world/index.js';
import { paramsOf } from '../../src/world/params.js';
import { crearComprobador, comprobarLeyes } from '../../src/world/invariantes.js';
import { LEYES } from '../../src/world/motor/leyes.js';
import { ctxSi, enlazarCtx } from '../../src/world/motor/acceso.js';
import { duenoSi } from '../../src/world/motor/contexto.js';
import { crearMotor } from '../../src/world/motor/coordinador.js';
import { estadoObra } from '../../src/world/materia/piezas.js';
import { COBERTURA_COBIJO } from '../../src/shared/obra-material.js';
import { archivoDeChunks } from './poblacion.mjs';
import { argumentosEncender, balanceConservacion, paramsDeEncender } from './encender.mjs';

export interface CensoObras {
  total: number; vacia: number; vaciaSinPendiente: number; parcial: number; terminada: number; conCobijo: number;
  ruinaConPiezas: number; ruinaSinPiezas: number; fraccionVaciasRuinas: number; fraccionConCobijo: number;
  piezas: number; reparaciones: number; ruinasAcumuladas: number; intentos: number; aceptadas: number;
  edadMedianaDias: Record<string, number | null>;
}

const mediana = (xs: number[]): number | null => {
  if (!xs.length) return null;
  const o = [...xs].sort((a, b) => a - b);
  return +o[Math.floor(o.length / 2)]!.toFixed(3);
};

/** Clasifica cada estructura con estado material. Una obra «vacía» no está terminada, ni arruinada, ni tiene una pieza asentada. */
export function censarObras(mundo: World): CensoObras {
  const c: Record<string, number> = { total: 0, vaciaSinPendiente: 0, vacia: 0, parcial: 0, terminada: 0, conCobijo: 0, ruinaConPiezas: 0, ruinaSinPiezas: 0, piezas: 0 };
  const edades: Record<string, number[]> = { vacia: [], parcial: [], terminada: [], ruinaConPiezas: [], ruinaSinPiezas: [] };
  for (const s of mundo.structures) {
    const obra = estadoObra(s);
    if (!obra) continue;
    c.total++;
    c.piezas += obra.piezas.length;
    const edad = (mundo.tick - s.builtAt) / TICKS_PER_DAY;
    let clase: keyof typeof edades;
    if (obra.enRuinas) clase = obra.piezas.length ? 'ruinaConPiezas' : 'ruinaSinPiezas';
    else if (obra.terminada) { clase = 'terminada'; if (s.condition >= COBERTURA_COBIJO) c.conCobijo++; }
    else clase = obra.piezas.length ? 'parcial' : 'vacia';
    c[clase]!++;
    if (clase === 'vacia' && !obra.pendiente) c.vaciaSinPendiente!++;
    edades[clase]!.push(edad);
  }
  const dyn = mundo.inventionDynamics;
  return { ...c as Omit<CensoObras, 'fraccionVaciasRuinas' | 'fraccionConCobijo' | 'reparaciones' | 'ruinasAcumuladas' | 'intentos' | 'aceptadas' | 'edadMedianaDias'>,
    fraccionVaciasRuinas: c.total ? +((c.vacia! + c.ruinaConPiezas! + c.ruinaSinPiezas!) / c.total).toFixed(4) : 0,
    fraccionConCobijo: c.total ? +(c.conCobijo! / c.total).toFixed(4) : 0,
    reparaciones: dyn.repairs, ruinasAcumuladas: dyn.ruins ?? 0, intentos: dyn.attempts, aceptadas: dyn.accepted,
    edadMedianaDias: Object.fromEntries(Object.entries(edades).map(([k, v]) => [k, mediana(v)])) };
}

async function main(): Promise<number> {
  const args = process.argv.slice(2);
  const iCada = args.indexOf('--cada');
  const cada = iCada >= 0 ? Number(args.splice(iCada, 2)[1]) : 240;
  const o = argumentosEncender(args);
  if (o.salida) writeFileSync(o.salida, '');
  const fila = (x: Record<string, unknown>) => {
    const linea = JSON.stringify(x) + '\n';
    process.stdout.write(linea);
    if (o.salida) appendFileSync(o.salida, linea);
  };
  process.title = 'atlas-censo-obras';
  const params = paramsDeEncender(o);
  const origen = createWorld(o.semilla, params);
  const { archivar } = archivoDeChunks(origen);
  const { hilos, gpu } = params.motor;
  const motor = hilos > 1 ? crearMotor(origen, { hilos, gpu, decisionGpu: 'siempre', verificar: false, semilla: o.semilla }) : undefined;
  const contexto = worldContext(origen);
  const leyes = LEYES.filter(l => params.v23[l.interruptor]);
  const comprobador = crearComprobador({ cadencia: false });
  let mundo = origen, duras = 0, violaciones = 0;
  const ticks = o.ticks ?? o.dias * TICKS_PER_DAY;
  const reunir = () => {
    if (!motor) return;
    mundo = motor.vista();
    enlazarCtx(mundo, duenoSi(origen)!);
  };
  const revisar = () => {
    for (const v of [...comprobador(mundo), ...comprobarLeyes(origen, leyes)]) {
      violaciones++;
      if (v.gravedad === 'dura') { duras++; fila({ tipo: 'violacion', tick: v.tick, id: v.id, detalle: v.detalle }); }
    }
  };
  fila({ tipo: 'inicio', semilla: o.semilla, hilos, interruptores: params.v23, cada });
  const t0 = performance.now();
  try {
    for (let tick = 0; tick < ticks;) {
      tick = motor ? motor.paso([]).tick : (stepWorld(origen, [], contexto), origen.tick);
      if (tick % cada === 0) { reunir(); revisar(); }
      if (tick % TICKS_PER_DAY === 0 || tick === ticks) {
        reunir(); archivar();
        const vecinos = mundo.people.filter(p => p.role === 'neighbor');
        fila({ tipo: 'dia', dia: Math.ceil(tick / TICKS_PER_DAY), tick, poblacion: vecinos.length, fauna: mundo.animals.length,
          segundos: +((performance.now() - t0) / 1000).toFixed(1), duras, obras: censarObras(mundo),
          balance: balanceConservacion(mundo)?.ok ?? null });
        if (!vecinos.length) break;
      }
    }
    reunir();
    fila({ tipo: 'fin', tick: mundo.tick, duras, violaciones, balance: balanceConservacion(mundo), ctx: !!ctxSi(mundo) });
  } finally {
    if (motor) await motor.cerrar();
  }
  return duras ? 2 : 0;
}

if (process.argv[1]?.endsWith('censo-obras.mts')) main().then(c => { process.exitCode = c; }, e => { console.error(e); process.exitCode = 1; });
