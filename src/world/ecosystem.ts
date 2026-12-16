/**
 * Ecosistema de teselas: siembra, paso de vida y fauna, extracción, cultivo y pisoteo.
 * Con puente material mueve átomos; sin él siguen los escalares de la tesela.
 */
import type { Feature, Tile, Species } from '../shared/types.js';
import { EcosystemKernel, type EcosystemOptions } from './ecosystem-kernel.js';
import { initialWood } from './forest.js';
import { ruidoCuenca } from './agua.js';
import type { WorldParams } from './params.js';
import { residentBackingArray } from './soa/topologia.js';
import { marcarTesela } from './soa/barrera-percepcion.js';
const clamp = (n: number, maximum = 1): number => Math.max(0, Math.min(maximum, n));
const key = (x: number, y: number): string => `${x},${y}`;
const TREE_FEATURES = new Set<Feature>(['tree', 'pine', 'palm', 'cactus', 'reeds', 'stump']);
/** Comida escalar que rinde una presa de esa especie. La química emergente usa la biomasa. */
export const FOOD_PER_ANIMAL: Record<Species, number> = { hare: 0.12, deer: 0.25, boar: 0.22, fish: 0.1, wolf: 0.2, fox: 0.12 };

/**
 * Lo que el mundo material (ley `w`, `v23.materia`) pone para que las funciones de este fichero, que solo reciben la
 * tesela, muevan átomos en vez de cambiar un escalar que ya es una vista. Cada método dice si la tesela es de su mundo
 * (`undefined` o `false` si no lo es, y entonces vale la ley escalar). Lo liga `materia/ley-mundo.ts` en el hilo del
 * dueño, en cada tick; sin ligar, nada cambia.
 */
export interface PuenteMaterial {
  /** Saca madera o piedra, en unidades de su escalar, y pone al día el escalar. Devuelve lo sacado. */
  extraer(tile: Tile, material: 'wood' | 'stone', cantidad: number): number | undefined;
  /** Pisoteo: esa vegetación (unidades del escalar) cae al suelo. */
  pisar(tile: Tile, vegetacion: number): boolean;
  /** Labrar: aporta esa fertilidad y siembra esa vegetación. */
  cultivar(tile: Tile, fertilidad: number, vegetacion: number): boolean;
}
let puente: PuenteMaterial | undefined;
/** Liga o suelta el puente material en el hilo del dueño. Sin ligar, rigen los escalares. */
export function enlazarMateria(nuevo: PuenteMaterial | undefined): void { puente = nuevo; }

/** Escalares que no son materia (la huella del paso, el firme y el cultivo) y que el paso heredado del ecosistema dejaba
 * decaer cada 10 ticks: lo mismo, para `dt` ticks. Lo llama el mundo material, que sustituye ese paso. */
const PASO_HEREDADO_TICKS = 10, HUELLA_POR_PASO = 0.0005, HUELLA_FIRME_POR_PASO = 0.00005, FIRME_POR_PASO = 0.0005, CULTIVO_POR_PASO = 0.00002;
export function asentarHuella(tile: Tile, dt: number, caminosFisicos: boolean): void {
  const pasos = dt / PASO_HEREDADO_TICKS, traffic = tile.traffic ?? 0, paved = tile.paved ?? 0;
  if (caminosFisicos && paved > 0) {
    tile.traffic = clamp(traffic - HUELLA_FIRME_POR_PASO * pasos);
    if (tile.traffic < 0.05) {
      const queda = Math.max(0, paved - FIRME_POR_PASO * pasos);
      if (queda < 0.001) tile.paved = undefined; else tile.paved = queda;
    }
  } else if (traffic > 0) tile.traffic = clamp(traffic - HUELLA_POR_PASO * pasos);
  if ((tile.cultivation ?? 0) > 0) tile.cultivation = clamp(tile.cultivation! - CULTIVO_POR_PASO * pasos);
}

/** El rasgo que se ve sigue a la madera que hay: un tocón con madera vuelve a ser árbol y un árbol sin madera, tocón. */
export function rasgoPorMadera(tile: Tile): void {
  const wood = tile.wood ?? 0, feature = tile.feature ?? 'none';
  if (feature === 'stump') { if (wood >= 1) tile.feature = tile.biome === 'mountain' ? 'pine' : 'tree'; }
  else if (wood === 0 && TREE_FEATURES.has(feature)) tile.feature = feature === 'reeds' || feature === 'cactus' ? 'none' : 'stump';
}
/** Sin piedra, una roca o un barro dejan de verse. */
export function rasgoPorPiedra(tile: Tile): void {
  if ((tile.stone ?? 0) === 0 && (tile.feature === 'rock' || tile.feature === 'clay')) tile.feature = 'none';
}

function hash(seed: number, x: number, y: number, salt: number): number {
  let n = seed ^ Math.imul(x, 0x9e3779b1) ^ Math.imul(y, 0x85ebca77) ^ salt;
  n = Math.imul(n ^ (n >>> 16), 0x7feb352d);
  n = Math.imul(n ^ (n >>> 15), 0x846ca68b);
  return (n ^ (n >>> 16)) >>> 0;
}

/**
 * Solo campos nuevos: un cero guardado significa agotado, nunca permiso para rellenar el parche.
 * `cuencas` por defecto es el neutro literal `1` (nunca gatea), no el default global del agua:
 * quien no lo pasa conserva el comportamiento actual aunque ese default se recalibre. El valor
 * de una partida viene de `paramsOf(world).agua.cuencas`.
 */
export function initializeEcosystem(seed: number, tile: Tile, cuencas = 1): Tile {
  const result: Tile = { ...tile };
  const newFauna = result.fauna === undefined;
  const patch = hash(seed, Math.floor(tile.x / 8), Math.floor(tile.y / 8), 1201);
  const local = hash(seed, tile.x, tile.y, 1202);
  const wet = tile.biome === 'wetland';
  const ocean = tile.biome === 'ocean';
  const water = tile.terrain === 'water';
  const spring = !water && tile.moisture > 0.4 && patch % 5 === 0
    && tile.x - Math.floor(tile.x / 8) * 8 === (patch >>> 3) % 8
    && tile.y - Math.floor(tile.y / 8) * 8 === (patch >>> 6) % 8;
  const depression = hash(seed, Math.floor(tile.x / 4), Math.floor(tile.y / 4), 1203);
  const pool = !water && !wet && tile.moisture > 0.18 && (tile.elevation ?? 0) < 0.72 && depression % 2 === 0
    && tile.x - Math.floor(tile.x / 4) * 4 === (depression >>> 3) % 4
    && tile.y - Math.floor(tile.y / 4) * 4 === (depression >>> 5) % 4;
  if (result.wood === undefined) result.wood = initialWood(seed, tile);
  if (result.stone === undefined) result.stone = tile.biome === 'mountain' ? 4 + local % 5 : 0;
  if (result.feature === undefined) {
    result.feature = water ? 'none' : spring ? 'spring' : pool ? 'pool'
      : tile.biome === 'forest' && result.wood > 0 ? (tile.moisture > 0.75 && (tile.elevation ?? 0) < 0.6 && local % 4 === 0 ? 'palm' : (tile.elevation ?? 0) > 0.64 || local % 3 === 0 ? 'pine' : 'tree')
      : tile.biome === 'forest' ? (result.stone > 0 && local % 9 === 0 ? 'rock'
        : tile.food > 0.15 && local % 13 === 0 ? 'berries' : local % 19 === 0 ? 'flowers' : 'none')
      : tile.biome === 'desert' ? (local % 5 === 0 ? 'cactus' : result.stone > 0 ? 'rock' : 'none')
      : wet ? (local % 4 === 0 ? 'clay' : 'reeds')
      : tile.biome === 'mountain' ? (result.stone > 0 ? 'rock' : 'none')
      : result.wood > 0 ? (tile.moisture > 0.68 ? 'palm' : 'tree')
      : result.stone > 0 && local % 4 === 0 ? 'rock'
      : tile.food > 0.15 && local % 3 === 0 ? 'berries' : local % 3 === 1 ? 'flowers' : 'none';
  }
  if (result.variety === undefined) result.variety = local % 4;
  if (result.growth === undefined) result.growth = water ? 0.15 + (local % 20) / 100 : tile.vegetation;
  if (result.fertility === undefined) result.fertility = clamp(water ? 0.35 : 0.12 + tile.moisture * 0.55 + tile.vegetation * 0.25);
  if (result.cultivation === undefined) result.cultivation = 0;
  if (result.traffic === undefined) result.traffic = 0;
  if (result.drinkingWater === undefined) {
    // Cuencas: el agua potable de origen (manantial, charca o humedal) solo se
    // conserva dentro de una cuenca (ruido de baja frecuencia < agua.cuencas); fuera de ella la
    // tesela queda seca de agua potable (la humedad general, `tile.moisture`, no cambia aquí). El
    // mar (`ocean`) no entra en el ruido: sigue sin agua potable, como siempre.
    const potable = result.feature === 'spring' ? 0.65
      : result.feature === 'pool' ? 0.22 + tile.moisture * 0.2 : wet ? 0.25 + tile.moisture * 0.35 : water ? 0.7 : 0;
    result.drinkingWater = ocean ? 0 : potable > 0 && ruidoCuenca(seed, tile.x, tile.y) >= cuencas ? 0 : potable;
  }
  if (result.life === undefined) result.life = local % 5 === 0 ? 0.65 : 0.03;
  if (result.fauna === undefined) {
    const viable = water || (tile.vegetation > 0.15 && tile.moisture > 0.3 && tile.terrain !== 'shelter');
    result.fauna = viable && patch % 7 === 0 && local % 6 === 0 ? 1 + (local >>> 8) % 3 : 0;
  }
  if (result.species === undefined && result.fauna > 0) result.species = water ? 'fish'
    : newFauna && (local >>> 12) % 13 === 0 ? 'wolf'
    : newFauna && (local >>> 12) % 13 === 1 ? 'fox'
    : tile.biome === 'forest' ? (patch % 3 === 0 ? 'boar' : 'deer')
    : wet ? 'boar' : 'hare';
  return result;
}

interface CellState {
  tile: Tile; x: number; y: number; growth: number; fertility: number; life: number;
  moisture: number; drinkingWater: number; cultivation: number; traffic: number;
  fauna: number; species?: Species;
}

function state(tile: Tile): CellState {
  return { tile, x: tile.x, y: tile.y, growth: tile.growth ?? tile.vegetation, fertility: tile.fertility ?? 0,
    life: tile.life ?? 0, moisture: tile.moisture, drinkingWater: tile.drinkingWater ?? 0,
    cultivation: tile.cultivation ?? 0, traffic: tile.traffic ?? 0, fauna: tile.fauna ?? 0, species: tile.species };
}

const ecosystemKernel = new EcosystemKernel();
/** Liberación explícita para bancos/procesos de laboratorio; el motor mantiene los pools entre ticks. */
export const closeEcosystemWorkers = (): Promise<void> => ecosystemKernel.closeParallelPool();
/** Cierra los puentes GPU residentes del kernel de ecosistema. */
export const closeGpuBridges = (): Promise<void> => ecosystemKernel.closeGpuBridges();
/** Diagnóstico del último pool de workers del ecosistema. */
export const ecosystemWorkerDiagnostics = () => ecosystemKernel.parallelDiagnostics;
/** Estadísticas del último puente GPU usado por el ecosistema. */
export const ecosystemGpuDiagnostics = () => ecosystemKernel.gpuDiagnostics;
/** Mata el subproceso GPU activo. Solo para la prueba de aborto. */
export const killGpuSubprocessForTest = (): void => ecosystemKernel.killGpuSubprocessForTest();

/**
 * Regla suave de vecinos, inspirada en autómatas celulares; no implementa Conway ni Lenia.
 * Igual que `initializeEcosystem`, `cuencas=1` no gatea la recarga por lluvia: bit a bit igual
 * si el llamador no pasa semilla ni cuencas. Quien pasa `world.seed` y `agua.cuencas` hace la
 * cuenca durable: fuera de ella el depósito no se rellena con la lluvia.
 */
export function stepEcosystem(tiles: Tile[], tick: number, weather: 'clear' | 'rain', phase: string, updateFauna = true, options?: EcosystemOptions & { caminosFisicos?: boolean }): void {
  if (tick % 10 !== 0) return;
  if (options?.caminosFisicos) {
    // Traffic decays in the life kernel, not the local moisture/food pass. Paving is an
    // ordinary optional Tile field, outside TileStore's resident arrays. Save only paved
    // cells and write through their normal setters after the CPU/GPU barrier, so the
    // resident traffic array and dirty-page bookkeeping receive the same authoritative value.
    const roads: { tile: Tile; traffic: number }[] = [];
    for (const tile of residentBackingArray(tiles)) if ((tile.paved ?? 0) > 0) roads.push({ tile, traffic: tile.traffic ?? 0 });
    let settled = false;
    const settle = (): void => {
      if (settled) return;
      settled = true;
      for (const { tile, traffic } of roads) {
        tile.traffic = clamp(traffic - 0.00005);
        if (tile.traffic < 0.05) {
          const paved = Math.max(0, tile.paved! - 0.0005);
          if (paved < 0.001) tile.paved = undefined; else tile.paved = paved;
        }
      }
    };
    ecosystemKernel.step(tiles, tick, weather, phase, { ...options, onBarrier: event => { settle(); options.onBarrier?.(event); } });
    settle();
  } else ecosystemKernel.step(tiles, tick, weather, phase, options);
  if (updateFauna && tick % 50 === 0) stepFauna(tiles, tick);
}

/** Misma autoridad y el mismo pool que `stepEcosystem`. El clima ya viene decidido. */
export function stepLocalEcology(tiles: Tile[], tick: number, weather: 'clear' | 'rain', phase: string,
  recursos: WorldParams['recursos'], options: EcosystemOptions): void {
  ecosystemKernel.stepEcology(tiles, tick, weather, phase, recursos, options);
}

function animalWater(cell: CellState, species: Species): number {
  // Herbivores also get a small amount of water from moist plants; humans cannot drink this soil.
  return species === 'fish' ? cell.moisture : cell.drinkingWater + cell.moisture * 0.1;
}

function stepFauna(tiles: Tile[], tick: number): void {
  const cells = tiles.map(state).sort((a, b) => a.y - b.y || a.x - b.x);
  const byPosition = new Map(cells.map(cell => [key(cell.x, cell.y), cell]));
  const populations = new Map(cells.map(cell => [cell, cell.fauna]));
  const speciesAt = new Map(cells.map(cell => [cell, cell.species]));
  const proposals: { source: CellState; target: CellState; species: Species; improvement: number }[] = [];
  for (const source of cells) {
    if (source.fauna === 0 || !source.species) continue;
    const species = source.species;
    if (source.growth >= 0.12 && animalWater(source, species) >= 0.015) continue;
    const sourceQuality = source.growth + animalWater(source, species) * 0.8;
    const targets: { cell: CellState; quality: number }[] = [];
    for (const [dx, dy] of [[0, -1], [-1, 0], [1, 0], [0, 1]] as const) {
      const target = byPosition.get(key(source.x + dx, source.y + dy));
      if (!target || target.fauna >= 6 || (target.fauna > 0 && target.species !== species)
        || (species === 'fish' ? target.tile.terrain !== 'water' : target.tile.terrain === 'water' || target.tile.terrain === 'shelter')) continue;
      const quality = target.growth + animalWater(target, species) * 0.8;
      if (quality > sourceQuality + 0.05) targets.push({ cell: target, quality });
    }
    targets.sort((a, b) => b.quality - a.quality || a.cell.y - b.cell.y || a.cell.x - b.cell.x);
    const choice = targets[0];
    if (choice) proposals.push({ source, target: choice.cell, species, improvement: choice.quality - sourceQuality });
  }
  // Competing arrivals resolve from a canonical proposal order; every accepted move has one debit and credit.
  proposals.sort((a, b) => b.improvement - a.improvement || a.source.y - b.source.y || a.source.x - b.source.x);
  for (const proposal of proposals) {
    const destinationCount = populations.get(proposal.target)!;
    if (destinationCount >= 6 || (destinationCount > 0 && speciesAt.get(proposal.target) !== proposal.species)) continue;
    populations.set(proposal.source, populations.get(proposal.source)! - 1);
    populations.set(proposal.target, destinationCount + 1); speciesAt.set(proposal.target, proposal.species);
  }
  for (const cell of cells) {
    const tile = cell.tile, species = speciesAt.get(cell);
    let count = populations.get(cell)!;
    if (!species || count === 0) { tile.fauna = 0; tile.species = undefined; continue; }
    let growth = tile.growth ?? 0;
    const availableWater = animalWater(cell, species);
    let water = availableWater;
    const survivors = Math.min(count, Math.floor(growth / 0.004), Math.floor(water / 0.0015));
    if (survivors < count) tile.fertility = clamp((tile.fertility ?? 0) + (count - survivors) * 0.015);
    count = survivors; growth = clamp(growth - count * 0.004); water = Math.max(0, water - count * 0.0015);
    if (tile.terrain !== 'water') tile.vegetation = clamp(tile.vegetation - count * 0.002);
    if (tick % 200 === 0 && count >= 2 && count < 6 && growth >= 0.12 && water >= 0.025) {
      growth -= 0.12; water -= 0.025; count++;
    }
    tile.growth = growth; tile.fauna = count;
    if (species === 'fish') tile.moisture = water;
    else {
      const consumed = availableWater - water;
      const potable = Math.min(cell.drinkingWater, consumed);
      tile.drinkingWater = clamp(cell.drinkingWater - potable);
      tile.moisture = clamp(cell.moisture - (consumed - potable) / 0.1);
    }
    if (count === 0) tile.species = undefined; else tile.species = species;
  }
}

/** Extrae madera o piedra. Con puente, delega en él; si no, descuenta el escalar y ajusta el rasgo. */
export function harvestMaterial(tile: Tile, material: 'wood' | 'stone', amount: number): number {
  if (!Number.isFinite(amount) || amount < 0) throw new RangeError('La extracción requiere una cantidad finita no negativa.');
  const sacado = puente?.extraer(tile, material, amount);
  if (sacado !== undefined) {
    marcarTesela(tile);
    if (sacado > 0) { if (material === 'wood') rasgoPorMadera(tile); else rasgoPorPiedra(tile); }
    return sacado;
  }
  const harvested = Math.min(tile[material] ?? 0, amount);
  tile[material] = Math.max(0, (tile[material] ?? 0) - harvested);
  marcarTesela(tile);
  if (harvested <= 0) return 0;
  if (material === 'wood') {
    tile.growth = clamp((tile.growth ?? tile.vegetation) - harvested * 0.035);
    tile.vegetation = clamp(tile.vegetation - harvested * 0.025);
    if (tile.wood === 0 && TREE_FEATURES.has(tile.feature ?? 'none')) tile.feature = tile.feature === 'reeds' || tile.feature === 'cactus' ? 'none' : 'stump';
  } else if (tile.stone === 0 && (tile.feature === 'rock' || tile.feature === 'clay')) tile.feature = 'none';
  return harvested;
}

/** Labra tierra firme y húmeda: sube el cultivo y, sin puente, fertilidad y vegetación. */
export function cultivateTile(tile: Tile): boolean {
  if (tile.terrain === 'water' || tile.terrain === 'shelter' || tile.moisture <= 0.25 || (tile.cultivation ?? 0) >= 0.95) return false;
  tile.cultivation = clamp((tile.cultivation ?? 0) + 0.18);
  if (!puente?.cultivar(tile, 0.06, 0.04)) {
    tile.fertility = clamp((tile.fertility ?? 0) + 0.06);
    tile.growth = clamp((tile.growth ?? tile.vegetation) + 0.03);
    tile.vegetation = clamp(tile.vegetation + 0.04);
  }
  marcarTesela(tile);
  if (tile.feature === 'none' || tile.feature === 'stump') tile.feature = 'flowers';
  return true;
}

/** Pisoteo en tierra: sube la huella y, sin puente, baja crecimiento, vegetación y vida. */
export function trampleTile(tile: Tile): void {
  if (tile.terrain === 'water') return;
  tile.traffic = clamp((tile.traffic ?? 0) + 0.025);
  if (!puente?.pisar(tile, 0.003)) {
    tile.growth = clamp((tile.growth ?? tile.vegetation) - 0.006);
    tile.vegetation = clamp(tile.vegetation - 0.003);
  }
  tile.life = clamp((tile.life ?? 0) - 0.01);
  marcarTesela(tile);
}
