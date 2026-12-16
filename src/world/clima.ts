/** Campo climático regional puro: hash entero, ruido suave y fase estacional sin estado ni RNG; y el sorteo del tiempo. */
import type { ChronicleEvent } from '../shared/types.js';
import { PROB_LLUVIA } from './ecologia-constantes.js';
import { TICKS_PER_DAY } from './mundo/tipos.js';
import { paramsOf } from './params.js';

const HASH_SALT = 0x6d2b79f5;
const TAU = 2 * Math.PI;

function hash(seed: number, x: number, y: number): number {
  let value = seed ^ HASH_SALT ^ Math.imul(x, 0x9e3779b1) ^ Math.imul(y, 0x85ebca77);
  value = Math.imul(value ^ (value >>> 16), 0x7feb352d);
  value = Math.imul(value ^ (value >>> 15), 0x846ca68b);
  return (value ^ (value >>> 16)) >>> 0;
}
const unit = (seed: number, x: number, y: number): number => hash(seed, x, y) / 0x1_0000_0000;
const fade = (t: number): number => t * t * t * (t * (t * 6 - 15) + 10);
const lerp = (a: number, b: number, t: number): number => a + (b - a) * t;

function spatialNoise(seed: number, x: number, y: number, scale: number): number {
  const gx = Math.floor(x / scale), gy = Math.floor(y / scale);
  const fx = fade((x - gx * scale) / scale), fy = fade((y - gy * scale) / scale);
  const a = lerp(unit(seed, gx, gy), unit(seed, gx + 1, gy), fx);
  const b = lerp(unit(seed, gx, gy + 1), unit(seed, gx + 1, gy + 1), fx);
  return lerp(a, b, fy) * 2 - 1;
}

/**
 * Forzamiento estacional regional. El campo espacial desplaza la fase de forma continua; el seno y el
 * coseno emparejados tienen media temporal nula, así que la lluvia y la evaporación externas conservan media uno.
 */
export function regionalClimateFactor(seed: number, tick: number, x: number, y: number,
  amplitud: number, periodoDias = 20, escalaCeldas = 64): { rainScale: number; evapScale: number; growthScale: number } {
  if (amplitud === 0) return { rainScale: 1, evapScale: 1, growthScale: 1 };
  if (!Number.isFinite(amplitud) || amplitud < 0 || amplitud > 1
    || !Number.isSafeInteger(tick) || !Number.isFinite(x) || !Number.isFinite(y)
    || !Number.isSafeInteger(periodoDias) || periodoDias <= 0
    || !Number.isSafeInteger(escalaCeldas) || escalaCeldas <= 0) throw new RangeError('Invalid regional climate input');
  const period = periodoDias * TICKS_PER_DAY;
  const regionalPhase = spatialNoise(seed, x, y, escalaCeldas) * 0.25;
  const phase = TAU * ((tick % period) / period + regionalPhase);
  const seasonal = Math.sin(phase);
  const productive = Math.cos(phase);
  return {
    rainScale: 1 + amplitud * seasonal,
    evapScale: 1 - amplitud * seasonal,
    growthScale: 1 + amplitud * productive,
  };
}

/** Tiempo material en un punto: lluvia, escalas de caudal, evaporación y crecimiento, y el viento del frente. */
export interface ClimaMaterial {
  lluvia: boolean;
  lluviaEscala: number;
  evapScale: number;
  growthScale: number;
  viento: readonly [number, number];
}

/** Un frente cruza su longitud característica en 15 horas. La estación modula el caudal tras condensar. */
export function climaMaterial(seed: number, tick: number, x: number, y: number,
  amplitud: number, periodoDias = 20, escalaCeldas = 64): ClimaMaterial {
  const { rainScale, evapScale, growthScale } = regionalClimateFactor(seed, tick, x, y, amplitud, periodoDias, escalaCeldas);
  const angulo = TAU * unit(seed, 0, 0), vx = Math.cos(angulo), vy = Math.sin(angulo);
  const escalaFrente = escalaCeldas / 2, deriva = tick * (1.6 * escalaFrente / TICKS_PER_DAY);
  const frente = spatialNoise(seed ^ 0x5241_494e, x - vx * deriva, y - vy * deriva, escalaFrente);
  // Solo condensa por encima de la saturación. Se concentra el caudal en los tramos húmedos del frente.
  const lluviaEscala = Math.max(0, frente - 0.18) * 1.8 * rainScale;
  return { lluvia: lluviaEscala > 0, lluviaEscala, evapScale, growthScale, viento: [vx, vy] };
}

type TiempoMundo = { seed: number; tick: number; weather: 'clear' | 'rain' };
type PuntoClima = { x: number; y: number };

/** Fracción de lluvia en el punto, en [0, 1]. Sin materia V23, 1 si el tiempo sorteado es lluvia y 0 si está despejado. */
export function exposicionClimatica(world: TiempoMundo, { x, y }: PuntoClima): number {
  const params = paramsOf(world);
  if (!params.v23.materia) return world.weather === 'rain' ? 1 : 0;
  const { amplitudEstacional, periodoEstacionalDias, escalaClimaticaCeldas } = params.ecologia;
  const { lluviaEscala } = climaMaterial(world.seed, world.tick, x, y, amplitudEstacional, periodoEstacionalDias, escalaClimaticaCeldas);
  return Math.min(1, lluviaEscala);
}

/** Calidad del descanso al aire libre, en [0, 1]: 0,55 en seco y 0,2 con lluvia plena. */
export function calidadReposoAlAireLibre(world: TiempoMundo, punto: PuntoClima): number {
  const lluvia = exposicionClimatica(world, punto);
  return lluvia === 1 ? 0.2 : lerp(0.55, 0.2, lluvia);
}

/**
 * El tiempo del mundo: cada INTERVALO_TIEMPO_TICKS se sortea si llueve (`sorteo` uniforme en [0, 1), contra PROB_LLUVIA) y
 * el cambio se cuenta en la crónica con `avisar`. Lo usa la ecología escalar con el azar guardado del mundo.
 */
export function sortearTiempo(world: { weather: 'clear' | 'rain' }, sorteo: number, avisar: (e: Omit<ChronicleEvent, 'id' | 'tick'>) => void,
  cause = 'Cambio de tiempo del generador guardado; la lluvia aporta agua, no alimento instantáneo.'): void {
  const previous = world.weather;
  world.weather = sorteo < PROB_LLUVIA ? 'rain' : 'clear';
  if (world.weather !== previous) avisar({
    kind: 'ecology', actors: [], source: 'simulation',
    text: world.weather === 'rain' ? 'La lluvia humedece la tierra; el alimento crecerá si también hay luz.' : 'La lluvia deja paso al cielo abierto.',
    cause,
  });
}
