/**
 * scripts/perf/banco-arena-fauna.mts — banco controlado del paso en h = 1 (sin motor, CPU), para medir antes/después de
 * una optimización del camino caliente de materia y fauna (arena, libro, cuerpo, ley-fauna, paso) sin cambiar la física.
 *
 *   node --import tsx scripts/perf/banco-arena-fauna.mts --semilla 51926 --calentar 24000 --medir 2400 [--hasta intentos]
 *        [--n N] [--perfil salida.cpuprofile] [--salida resultado.json]
 *
 * Crea el mundo como `encender.mts` (mismos params, mismo archivo de chunks y drenaje de diarios), avanza `--calentar`
 * ticks sin medir y mide los `--medir` siguientes: CPU (user+system) y pared por paso, con la mediana y el p90 de pared.
 * Con `--perfil` graba un perfil V8 SOLO de la ventana medida (inspector), legible con `scripts/perf/cpuprof.ts resumen`.
 * Al final imprime el digesto completo del mundo para comprobar que antes y después simularon lo mismo.
 */
import { writeFileSync } from 'node:fs';
import { Session } from 'node:inspector/promises';
import { createWorld, stepWorld, TICKS_PER_DAY } from '../../src/world/index.js';
import { cerrarMateriaGpu } from '../../src/world/materia/ley-mundo.js';
import type { Interruptor } from '../../src/shared/interruptores.js';
import { archivoDeChunks, poblar } from '../lab/poblacion.mjs';
import { crearArchivoDiarios, diariosCercaDeCapacidad, digestoCompleto, drenarDiarios, enlazarArchivoDiarios,
  paramsDeEncender } from '../lab/encender.mjs';

const arg = (flag: string): string | undefined => {
  const i = process.argv.indexOf(flag);
  return i < 0 ? undefined : process.argv[i + 1];
};
const entero = (flag: string, defecto: number): number => {
  const v = arg(flag);
  if (v === undefined) return defecto;
  const n = Number(v);
  if (!Number.isSafeInteger(n) || n < 0) throw new Error(`${flag}: se esperaba un natural`);
  return n;
};

const semilla = entero('--semilla', 51926), calentar = entero('--calentar', 0), medir = entero('--medir', 600);
const n = arg('--n') === undefined ? undefined : entero('--n', 0);
const hasta = (arg('--hasta') ?? 'intentos') as Interruptor;
const perfil = arg('--perfil'), salida = arg('--salida');

const params = paramsDeEncender({ regimen: 'abierto', hasta, hilos: 1, gpu: [] });
const mundo = createWorld(semilla, params);
const { archivo, archivar } = archivoDeChunks(mundo);
const diarios = crearArchivoDiarios();
enlazarArchivoDiarios(mundo, diarios);
if (n !== undefined) poblar(mundo, { n, zona: { x: 0, y: 0, ancho: 48, alto: 32 }, siembra: semilla });

const cpuMs = (): number => { const { user, system } = process.cpuUsage(); return (user + system) / 1000; };
const paso = (): void => {
  stepWorld(mundo);
  if (diariosCercaDeCapacidad(mundo)) drenarDiarios(mundo, diarios);
  if (mundo.tick % TICKS_PER_DAY === 0) archivar();
};

try {
  const t0 = performance.now();
  for (let t = 0; t < calentar; t++) paso();
  const calentamientoS = (performance.now() - t0) / 1000;
  const sesion = perfil ? new Session() : undefined;
  if (sesion) {
    sesion.connect();
    await sesion.post('Profiler.enable');
    await sesion.post('Profiler.setSamplingInterval', { interval: 200 });
    await sesion.post('Profiler.start');
  }
  const pared: number[] = [];
  const cpu0 = cpuMs(), p0 = performance.now();
  for (let t = 0; t < medir; t++) {
    const inicio = performance.now();
    paso();
    pared.push(performance.now() - inicio);
  }
  const msCpu = cpuMs() - cpu0, msPared = performance.now() - p0;
  if (sesion) {
    const { profile } = await sesion.post('Profiler.stop');
    writeFileSync(perfil!, JSON.stringify(profile));
    sesion.disconnect();
  }
  const orden = [...pared].sort((a, b) => a - b);
  const cuantil = (q: number) => orden[Math.min(orden.length - 1, Math.floor(q * orden.length))] ?? 0;
  const resultado = {
    semilla, hasta, n: n ?? null, calentar, medir, tick: mundo.tick, calentamientoS,
    mortales: mundo.people.filter(p => p.role === 'neighbor').length, fauna: mundo.animals.length,
    msCpuPorPaso: msCpu / Math.max(1, medir), msParedPorPaso: msPared / Math.max(1, medir),
    msParedMediana: cuantil(0.5), msParedP90: cuantil(0.9), digesto: digestoCompleto(mundo, archivo, undefined, diarios),
  };
  const texto = JSON.stringify(resultado);
  process.stdout.write(`${texto}\n`);
  if (salida) writeFileSync(salida, `${texto}\n`);
} finally {
  cerrarMateriaGpu(mundo);
}
