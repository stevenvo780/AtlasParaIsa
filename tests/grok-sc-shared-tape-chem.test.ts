/**
 * Ida y vuelta de la cinta compartida: columnas de teselas, deltas del reproductor,
 * contratos de `tape` y `cinta`, química elemental conservada y técnica visible.
 * Todo es determinista, puro y no toca el mundo publicado.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { decodeTilesCol, encodeTilesCol, type TilesColumnar } from '../src/shared/tape-tiles-col.js';
import {
  applyClientTapeDelta,
  applyTapeEntityPatch,
  applyTapeObjectPatch,
  decodificarTeselasBase,
  indexTiles,
  type TapeClientDelta,
} from '../src/shared/tape-delta.js';
import {
  applyClientTapeDelta as aplicarDeltaCinta,
  indexTiles as indexarTeselasCinta,
  type TapeChunkResponse,
  type TapeMetaResponse,
  type TapeTimelinePoint,
} from '../src/shared/tape.js';
import {
  ELEMENTS,
  emptyVector,
  evaluateMaterialProperties,
  geologyAt,
  normalizeVector,
  publicGeologyKey,
  vectorMass,
  type ElementSymbol,
  type ElementVector,
  type MaterialProperties,
  type ThermalPhase,
} from '../src/shared/chemistry.js';
import {
  CAMARA_CINTA_MAX,
  CINTA,
  DESCRIPCION_NIVEL,
  extraerDetalleCelda,
  type Apertura,
  type Bifurcacion,
  type ChunkReq,
  type ChunkResp,
  type CintaMeta,
  type Corte,
  type DensidadCinta,
  type EntradaCatalogo,
  type Hito,
  type Laguna,
  type Marcador,
  type Nivel,
  type RutasCinta,
  type SeriePunto,
} from '../src/shared/cinta.js';
import { claveTecnica, resumenTecnica, tecnicaVisible, textoPaso } from '../src/shared/tecnica-visible.js';
import type {
  Capability,
  PasoTecnico,
  ProcesoEnCurso,
  RecetaRecordada,
  TecnicaPersona,
  TechnologyView,
} from '../src/shared/technology.js';
import type {
  ChronicleEvent,
  CommunityView,
  PersonView,
  PlaceView,
  Tile,
  WorldStats,
  WorldView,
} from '../src/shared/types.js';
import type { AnimalView, BlueprintView, StructureView } from '../src/shared/life.js';
import { SERIE_CAMPOS, type CampoSerie } from '../src/shared/fotograma.js';
import type { SustanciaVista } from '../src/shared/materia.js';

const FASES: readonly ThermalPhase[] = ['raw', 'ground', 'washed', 'fired', 'smelted', 'vitrified'];
const BIOMAS = ['grassland', 'forest', 'desert', 'mountain', 'wetland', 'ocean'] as const;
const RASGOS = ['rock', 'clay', 'tree', 'pine', 'palm', 'stump', 'spring', 'pool', 'reeds', 'berries', 'flowers', 'cactus', 'none'] as const;
const TERRENOS = ['water', 'soil', 'meadow', 'shelter'] as const;
const CAPACIDADES: readonly Capability[] = ['cutting', 'storage', 'insulation', 'cultivation', 'binding', 'abrasion'];

function aleatorio(semilla: number): () => number {
  let x = semilla >>> 0;
  return () => {
    x = (Math.imul(1664525, x) + 1013904223) >>> 0;
    return x / 4294967296;
  };
}

function exige(mensaje: string): (err: unknown) => boolean {
  return (err: unknown) => {
    assert.ok(err instanceof Error);
    assert.equal(err.message, mensaje);
    return true;
  };
}

function porCable<T>(valor: T): T {
  return JSON.parse(JSON.stringify(valor)) as T;
}

function casi(actual: number, esperado: number, eps = 1e-9): void {
  assert.ok(Number.isFinite(actual) && Math.abs(actual - esperado) <= eps, `${actual} frente a ${esperado}`);
}

function tesela(x: number, y: number, extra?: Partial<Tile>): Tile {
  return { x, y, terrain: 'soil', moisture: 0, vegetation: 0, food: 0, ...extra };
}

function persona(id: string, x = 0, y = 0, extra?: Partial<PersonView>): PersonView {
  return {
    id, name: id, role: 'neighbor', x, y, color: '#abc', action: 'rest', reason: 'quieto',
    energy: 1, hunger: 0, fatigue: 0, need: 'nada', recentMemory: null, ...extra,
  };
}

function suceso(id: string, tick = 1): ChronicleEvent {
  return { id, tick, kind: 'ecology', actors: [], text: id, cause: 'causa', source: 'simulation' };
}

function lugar(id: string, x = 0, y = 0): PlaceView {
  return { id, name: id, x, y, description: id, gatherings: 0 };
}

function animal(id: string, x = 0, y = 0): AnimalView {
  return {
    id, species: 'hare', x, y, action: 'rest', reason: '', hunger: 0, thirst: 0, energy: 1,
    fatigue: 0, health: 1, generation: 0, parents: [], age: 1,
    genes: { speed: 0, perception: 0, metabolism: 0, carnivory: 0, waterEfficiency: 0, camouflage: 0 },
  };
}

function obra(id: string, x: number, y: number, extra?: Partial<StructureView>): StructureView {
  return {
    id, x, y, blueprintId: 'b', name: id, components: ['frame'], condition: 1, water: 0, food: 0,
    uses: 0, builtAt: 0, builderId: null, ...extra,
  };
}

function plano(id: string): BlueprintView {
  return {
    id, name: id, components: ['frame'], generation: 0, parents: [], inventorId: null, tick: 0,
    uses: 0, usefulness: 0, cost: { wood: 0, stone: 0, work: 0 },
  };
}

function comunidad(id: string): CommunityView {
  return {
    id, name: id, x: 1, y: 2, color: '#fff', members: [id], memberCount: 1, formedAt: 3,
    cooperation: 0, disputes: 0, culture: { sharing: 0.5, stewardship: 0.5, openness: 0.5 },
  };
}

function estadisticas(population = 0): WorldStats {
  return {
    population, meanEnergy: 0, meanHunger: 0, meanFatigue: 0, meanThirst: 0,
    materials: { wood: 0, stone: 0 }, actions: {}, biomes: {}, features: {}, totals: {},
    generations: {}, history: [{ tick: 0, population, energy: 0, hunger: 0, fatigue: 0, thirst: 0, discoveries: 0, settlements: 0, cooperation: 0, births: 0 }],
    scope: 'active-regions', wildlife: {}, freshWater: 0, cultivatedTiles: 0, trailTiles: 0,
  };
}

function capacidades(valor = 0): Record<Capability, number> {
  const caps = {} as Record<Capability, number>;
  for (const cap of CAPACIDADES) caps[cap] = valor;
  return caps;
}

function tecnologia(): TechnologyView {
  return {
    recipes: [{ id: 'r1', name: 'R1', generation: 1, capacities: capacidades() }],
    items: [{ id: 'i1', ownerId: 'p1', x: 0, y: 0, recipeId: 'r1', mass: 2, generation: 1, capacities: capacidades(0.1), materialTint: '#111' }],
    knowledge: [{ actorId: 'p1', recipeIds: ['r1'] }],
    dynamics: {
      attempts: 1, failures: 0, recipes: 1, products: 0, generations: 1, toolUses: 0, observedUtility: 0,
      shared: 0, importedMass: 0, productMass: 0, residueMass: 0, massError: 0, work: 0, energy: 0,
      programDiversity: 0, functionalDiversity: 0, reusedProducts: 0, historyDropped: 0, estateLostMass: 0,
    },
    budgets: { maxRecipes: 8, maxSteps: 4, maxInputs: 3, maxItems: 6, maxHistory: 5, maxGeneration: 2, maxMassPerInput: 10 },
  };
}

function vista(parcial: Partial<WorldView> = {}): WorldView {
  return {
    version: 10, sequence: 1, tick: 1, day: 1, phase: 'day', weather: 'clear', width: 16, height: 16,
    tiles: [], people: [], places: [], events: [], memories: [], ...parcial,
  };
}

function deltaDe(tick: number, extra: Omit<TapeClientDelta, 'tick' | 'sequence' | 'day' | 'phase' | 'weather'> & Partial<TapeClientDelta> = {}): TapeClientDelta {
  return { tick, sequence: tick, day: 1, phase: 'day', weather: 'clear', ...extra };
}

function vector(parcial: Partial<ElementVector> = {}): ElementVector {
  return { C: 0, Si: 0, Ca: 0, Fe: 0, S: 0, H: 0, ...parcial };
}

function parte(v: ElementVector, claves: readonly ElementSymbol[]): number {
  let suma = 0;
  for (const clave of claves) suma += v[clave];
  return suma;
}

function receta(id: number, usada: number, generacion = 1, padres: number[] = []): RecetaRecordada {
  return { id, usada, generacion, padres, vector: [] };
}

function tecnica(parcial: Partial<TecnicaPersona> & Pick<TecnicaPersona, 'recetas'>): TecnicaPersona {
  return { proceso: null, avanzadoEn: 0, intentos: 0, ultimoIntento: 0, ...parcial };
}

function procesoDe(pasos: readonly PasoTecnico[], x = 0, y = 0, tipo: 'research' | 'craft' = 'craft'): ProcesoEnCurso {
  return { tipo, receta: 4, generacion: 2, padres: [1], proceso: { lote: 8, pasos, i: 0, desde: 6, x, y } };
}

function serieCero(hz = 1): Record<CampoSerie, number> {
  const fila = {} as Record<CampoSerie, number>;
  for (const campo of SERIE_CAMPOS) fila[campo] = campo === 'hz' ? hz : 0;
  return fila;
}

function sustanciaVista(id: number): SustanciaVista {
  return {
    id, clase: 1, atomos: [1, 0, 2], enlaces: [0, 1], masa: 18,
    prop: { r: 1, dMedia: 2, tFusion: 273, tEbullicion: 373, qOxidacion: 4, dureza: 0.1, tenacidad: 0.2, flexibilidad: 0.3, polaridad: 0.4, densidad: 1, color: 0x112233 },
  };
}

const MUESTRA = vector({ C: 0.4, Si: 0.2, Ca: 0.1, Fe: 0.1, S: 0.05, H: 0.15 });

test('columnas: vacío, una tesela y el ejemplo de paleta, escala y campo disperso', () => {
  assert.deepEqual(encodeTilesCol([]), { n: 0, x: [], y: [], c: [] });
  assert.deepEqual(decodeTilesCol({ n: 0, x: [], y: [], c: [] }), []);

  const sola = [tesela(4, -2, { terrain: 'water', moisture: 1, biome: 'ocean' })];
  const ida = encodeTilesCol(sola);
  assert.deepEqual(ida.x, [4]);
  assert.deepEqual(ida.y, [-2]);
  assert.equal(ida.c.find(c => c.k === 'biome')?.i, undefined);
  assert.deepEqual(decodeTilesCol(ida), sola);
  assert.notEqual(decodeTilesCol(ida)[0], sola[0]);

  const par = [
    tesela(1, 2, { terrain: 'soil', moisture: 0.5, food: 0.1, biome: 'forest' }),
    tesela(2, 2, { terrain: 'water', moisture: 1, food: 0 }),
  ];
  assert.deepEqual(encodeTilesCol(par), {
    n: 2,
    x: [1, 1],
    y: [2, 0],
    c: [
      { k: 'terrain', t: 'p', v: [0, 1], p: ['soil', 'water'] },
      { k: 'moisture', t: 'q', v: [1, 2], s: 2 },
      { k: 'vegetation', t: 'q', v: [0, 0] },
      { k: 'food', t: 'q', v: [1, 0], s: 10 },
      { k: 'biome', t: 'p', v: [0], i: [0], p: ['forest'] },
    ],
  });
  assert.deepEqual(Object.keys(decodeTilesCol(encodeTilesCol(par))[0]!), ['x', 'y', 'terrain', 'moisture', 'vegetation', 'food', 'biome']);
});

test('columnas: escalas en orden, enteros seguros, 1/3 crudo y valores repetidos', () => {
  const cod = (moisture: number, food = 0): TilesColumnar => encodeTilesCol([tesela(0, 0, { moisture, food })]);
  const col = (enc: TilesColumnar, k: string) => enc.c.find(c => c.k === k)!;

  assert.equal(col(cod(0.5), 'moisture').s, 2);
  assert.deepEqual(col(cod(0.5), 'moisture').v, [1]);
  assert.equal(col(cod(0.25), 'moisture').s, 4);
  assert.equal(col(cod(0.1), 'moisture').s, 10);
  assert.equal(col(cod(0.01), 'moisture').s, 100);
  assert.equal(col(cod(0.001), 'moisture').s, 1000);
  assert.equal(col(cod(0.2), 'moisture').s, 10);
  assert.equal(col(cod(4), 'moisture').s, undefined);
  assert.deepEqual(col(cod(4), 'moisture').v, [4]);
  assert.equal(col(cod(-0.5), 'moisture').s, 2);
  assert.deepEqual(col(cod(-0.5), 'moisture').v, [-1]);
  assert.equal(col(cod(-1.5), 'moisture').s, 2);
  assert.equal(decodeTilesCol(cod(-1.5))[0]!.moisture, -1.5);

  const mixto = cod(0.5, 0.25);
  assert.equal(col(mixto, 'moisture').s, 2);
  assert.equal(col(mixto, 'food').s, 4);
  const ambos = encodeTilesCol([tesela(0, 0, { moisture: 0.5, vegetation: 0.25 })]);
  assert.equal(col(ambos, 'vegetation').t, 'q');
  assert.equal(col(ambos, 'vegetation').s, 4);

  const tercio = [0, 1, 2].map(x => tesela(x, 0, { moisture: 1 / 3 }));
  assert.equal(col(encodeTilesCol(tercio), 'moisture').t, 'n');
  assert.equal(decodeTilesCol(encodeTilesCol(tercio))[1]!.moisture, 1 / 3);

  const repetidos = Array.from({ length: 40 }, () => 0.5);
  const tileRep = repetidos.map((moisture, i) => tesela(i, 0, { moisture }));
  const encRep = encodeTilesCol(tileRep);
  assert.equal(col(encRep, 'moisture').s, 2);
  assert.equal(col(encRep, 'moisture').v.length, 40);
  assert.deepEqual(decodeTilesCol(encRep).map(t => t.moisture), repetidos);

  const seguro = Number.MAX_SAFE_INTEGER;
  assert.equal(col(cod(seguro), 'moisture').t, 'q');
  assert.equal(col(cod(seguro), 'moisture').s, undefined);
  assert.equal(decodeTilesCol(cod(seguro))[0]!.moisture, seguro);
  const noSeguro = Number.MAX_SAFE_INTEGER + 2;
  assert.equal(Number.isSafeInteger(noSeguro), false);
  assert.equal(col(cod(noSeguro), 'moisture').t, 'n');
  assert.equal(decodeTilesCol(cod(noSeguro))[0]!.moisture, noSeguro);
});

test('columnas: -0, NaN, infinitos, null, texto vacío y claves ausentes', () => {
  const cero = [tesela(-0, -0, { moisture: -0, food: -0 })];
  const enc = encodeTilesCol(cero);
  assert.equal(Object.is(enc.x[0], -0), true);
  assert.equal(Object.is(enc.y[0], -0), true);
  const hum = enc.c.find(c => c.k === 'moisture')!;
  assert.equal(hum.t, 'q');
  assert.equal(Object.is(hum.v[0], -0), true);
  const directa = decodeTilesCol(enc)[0]!;
  assert.equal(Object.is(directa.x, 0), true);
  assert.equal(Object.is(directa.y, 0), true);
  assert.equal(Object.is(directa.moisture, -0), true);
  const porJson = decodeTilesCol(porCable(enc))[0]!;
  assert.equal(Object.is(porJson.moisture, 0), true);
  assert.deepEqual(porJson, porCable(cero)[0]);

  const raros = [
    tesela(0, 0, { moisture: Number.NaN, food: Number.POSITIVE_INFINITY, T: Number.NEGATIVE_INFINITY }),
    tesela(1, 0, { moisture: 1, food: 2, T: 3 }),
  ];
  const encR = encodeTilesCol(raros);
  assert.equal(encR.c.find(c => c.k === 'moisture')?.t, 'j');
  assert.equal(encR.c.find(c => c.k === 'food')?.t, 'j');
  assert.equal(encR.c.find(c => c.k === 'T')?.t, 'j');
  const decR = decodeTilesCol(encR);
  assert.equal(Number.isNaN(decR[0]!.moisture), true);
  assert.equal(decR[0]!.food, Number.POSITIVE_INFINITY);
  assert.equal(decR[0]!.T, Number.NEGATIVE_INFINITY);
  assert.equal(decR[1]!.moisture, 1);
  const jsonR = decodeTilesCol(porCable(encR));
  assert.equal(jsonR[0]!.moisture, null);
  assert.equal(jsonR[0]!.food, null);
  assert.equal(jsonR[0]!.T, null);
  assert.deepEqual(jsonR, porCable(raros));

  const marcado = [Object.assign(tesela(3, 4, { biome: 'desert', feature: 'rock' }), { marca: null, vacio: '' })];
  const decM = decodeTilesCol(encodeTilesCol(marcado));
  assert.equal((decM[0] as { marca?: null }).marca, null);
  assert.equal((decM[0] as { vacio?: string }).vacio, '');
  assert.deepEqual(decodeTilesCol(porCable(encodeTilesCol(marcado))), porCable(marcado));

  const conHueco = [tesela(0, 0), tesela(1, 0, { biome: undefined, species: 'wolf' })];
  assert.equal(encodeTilesCol(conHueco).c.some(c => c.k === 'biome'), false);
  assert.deepEqual(decodeTilesCol(porCable(encodeTilesCol(conHueco))), porCable(conHueco));

  const sinX = [{ y: 2, terrain: 'soil', moisture: 0, vegetation: 0, food: 0 } as unknown as Tile];
  const decX = decodeTilesCol(encodeTilesCol(sinX))[0]!;
  assert.equal(Number.isNaN(decX.x), true);
  assert.equal(decX.y, 2);
  assert.equal(decX.terrain, 'soil');
});

test('columnas: objetos compartidos, inmutabilidad, herencia y miles de teselas', () => {
  const mat: NonNullable<Tile['mat']> = [[7, 0.25]];
  const origen = [tesela(0, 0, { mat }), tesela(1, 0)];
  const congelado = structuredClone(origen);
  Object.freeze(origen);
  Object.freeze(origen[0]);
  Object.freeze(origen[1]);
  const enc = encodeTilesCol(origen);
  assert.deepEqual(origen, congelado);
  const colMat = enc.c.find(c => c.k === 'mat')!;
  assert.equal(colMat.t, 'j');
  assert.equal(colMat.v[0], mat);
  assert.deepEqual(colMat.i, [0]);
  mat[0]![1] = 0.75;
  assert.equal((colMat.v[0] as NonNullable<Tile['mat']>)[0]![1], 0.75);
  const dec = decodeTilesCol(enc);
  assert.equal(dec[0]!.mat, mat);
  assert.equal(dec[1]!.mat, undefined);
  dec[0]!.x = 99;
  assert.equal(origen[0]!.x, 0);

  const proto = { heredado: 'si' };
  const hijo = Object.assign(Object.create(proto), tesela(2, 3)) as Tile;
  const decH = decodeTilesCol(encodeTilesCol([hijo]))[0] as Tile & { heredado?: string };
  assert.equal(decH.heredado, 'si');
  const oculto = tesela(0, 0);
  Object.defineProperty(oculto, 'secreto', { value: 1, enumerable: false });
  assert.equal(encodeTilesCol([oculto]).c.some(c => c.k === 'secreto'), false);

  const n = 4000;
  const muchas: Tile[] = new Array(n);
  for (let i = 0; i < n; i++) {
    const extra: Partial<Tile> = {
      terrain: TERRENOS[i % TERRENOS.length],
      moisture: (i % 5) / 4,
      food: i % 17 === 0 ? 0.1 : 0,
      vegetation: i % 2 === 0 ? 0.5 : 0,
    };
    if (i % 10 === 0) extra.biome = BIOMAS[i % BIOMAS.length];
    if (i % 25 === 0) extra.mat = [[i % 9, 0.5]];
    if (i % 40 === 0) extra.species = 'deer';
    muchas[i] = tesela(i - 20, (i * 3) % 97 - 40, extra);
  }
  const t0 = Date.now();
  const cable = porCable(encodeTilesCol(muchas));
  const vuelta = decodeTilesCol(cable);
  assert.ok(Date.now() - t0 < 2000);
  assert.equal(vuelta.length, n);
  assert.deepEqual(vuelta, porCable(muchas));
  assert.equal(vuelta[0]!.x, -20);
  assert.equal(vuelta[n - 1]!.x, n - 21);
  assert.equal(vuelta[10]!.biome, BIOMAS[10 % BIOMAS.length]);
  assert.equal(vuelta[1]!.biome, undefined);
});

test('columnas: la propiedad aleatoria sobrevive al cable y el decodificador rechaza cortes', () => {
  const rng = aleatorio(20261216);
  for (let caso = 0; caso < 30; caso++) {
    const n = Math.floor(rng() * 24);
    const tiles: Tile[] = [];
    for (let i = 0; i < n; i++) {
      const tile = tesela(Math.floor(rng() * 400) - 200, Math.floor(rng() * 400) - 200, {
        terrain: TERRENOS[Math.floor(rng() * TERRENOS.length)]!,
        moisture: Math.round(rng() * 1000) / 1000,
        vegetation: rng() > 0.5 ? 0 : Math.round(rng() * 4) / 4,
        food: rng() > 0.66 ? 1 / 3 : 0,
      });
      if (rng() > 0.45) tile.biome = BIOMAS[Math.floor(rng() * BIOMAS.length)]!;
      if (rng() > 0.7) tile.feature = RASGOS[Math.floor(rng() * RASGOS.length)]!;
      if (rng() > 0.55) tile.mat = [[Math.floor(rng() * 12), Math.round(rng() * 100) / 100]];
      if (rng() > 0.8) tile.T = 250 + Math.floor(rng() * 80);
      if (rng() < 0.05) tile.moisture = -0;
      if (rng() > 0.92) tile.species = 'fox';
      tiles.push(tile);
    }
    assert.deepEqual(decodeTilesCol(porCable(encodeTilesCol(tiles))), porCable(tiles));
  }

  assert.throws(() => decodeTilesCol({ n: 2, x: [0], y: [0, 1], c: [] }), exige('Teselas en columnas con coordenadas incompletas.'));
  assert.throws(() => decodeTilesCol({ n: 1, x: [0, 1], y: [0], c: [] }), exige('Teselas en columnas con coordenadas incompletas.'));
  assert.throws(() => decodeTilesCol({ n: Number.NaN, x: [], y: [], c: [] }), exige('Teselas en columnas con coordenadas incompletas.'));
  assert.throws(
    () => decodeTilesCol({ n: 2, x: [0, 1], y: [0, 0], c: [{ k: 'food', t: 'n', v: [1] }] }),
    exige('Columna de teselas incompleta: food.'),
  );
  assert.throws(
    () => decodeTilesCol({ n: 1, x: [0], y: [0], c: [{ k: 'terrain', t: 'p', v: [0], p: ['soil'], i: [5] }] }),
    exige('Posición de tesela fuera de rango en la columna terrain.'),
  );
  assert.throws(
    () => decodeTilesCol({ n: 1, x: [0], y: [0], c: [{ k: 'terrain', t: 'p', v: [0], p: ['soil'], i: [-1] }] }),
    exige('Posición de tesela fuera de rango en la columna terrain.'),
  );
  assert.throws(
    () => decodeTilesCol({ n: 0, x: [], y: [], c: [{ k: 'food', t: 'n', v: [1], i: [0] }] }),
    exige('Posición de tesela fuera de rango en la columna food.'),
  );
  assert.throws(
    () => decodeTilesCol({ n: 1, x: [1], y: [1], c: [{ k: 'terrain', t: 'p', v: [0], i: undefined }] }),
    (err: unknown) => err instanceof TypeError,
  );

  const doble = decodeTilesCol({
    n: 1, x: [4], y: [5],
    c: [{ k: 'food', t: 'n', v: [1, 9], i: [0, 0] }, { k: 'x', t: 'n', v: [7] }],
  });
  assert.equal(doble[0]!.food, 9);
  assert.equal(doble[0]!.x, 7);
  assert.equal(doble[0]!.y, 5);

  const escalaImplicita = decodeTilesCol({ n: 1, x: [2], y: [-3], c: [{ k: 'moisture', t: 'q', v: [15], s: 10 }] });
  assert.equal(escalaImplicita[0]!.moisture, 1.5);
  const sinEscala = decodeTilesCol({ n: 1, x: [0], y: [0], c: [{ k: 'moisture', t: 'q', v: [4] }] });
  assert.equal(sinEscala[0]!.moisture, 4);
  const paletaRota = decodeTilesCol({ n: 1, x: [0], y: [0], c: [{ k: 'terrain', t: 'p', v: [3], p: ['a'] }] });
  assert.equal('terrain' in paletaRota[0]!, true);
  assert.equal(paletaRota[0]!.terrain, undefined);
  const tipoRaro = decodeTilesCol({ n: 1, x: [8], y: [9], c: [{ k: 'food', t: 'z' as 'j', v: ['crudo'] }] });
  assert.equal(tipoRaro[0]!.food as unknown as string, 'crudo');

  const mala: TilesColumnar = { n: 1, x: [0], y: [0], c: [{ k: 'a', t: 'n', v: [1, 2] }] };
  const copia = porCable(mala);
  assert.throws(() => decodeTilesCol(mala), exige('Columna de teselas incompleta: a.'));
  assert.deepEqual(mala, copia);
});

test('tape reexporta el mismo delta y los contratos sobreviven al cable', () => {
  assert.equal(aplicarDeltaCinta, applyClientTapeDelta);
  assert.equal(indexarTeselasCinta, indexTiles);

  const punto: TapeTimelinePoint = {
    tick: 40, day: 2, phase: 'dusk', weather: 'rain', pop: 3, births: 1, deaths: 0, structures: 2, formulas: 1, paved: 4, simHz: 80,
  };
  const meta: TapeMetaResponse = {
    enabled: true, observerOnly: true, turbo: true, minTick: 0, maxTick: 40, latestDay: 2, totalFrames: 11,
    keyframeInterval: 4, simHz: 80, keyframeTicks: [0, 4], timeline: [punto],
  };
  assert.deepEqual(porCable(meta), meta);
  const vacia: TapeMetaResponse = {
    enabled: false, observerOnly: true, turbo: false, minTick: 0, maxTick: 0, latestDay: 0, totalFrames: 0,
    keyframeInterval: 1, simHz: 0, keyframeTicks: [], timeline: [],
  };
  assert.deepEqual(porCable(vacia), vacia);

  const base = vista({ tick: 4, tiles: [tesela(0, 0, { moisture: 0.25 })], people: [persona('p')] });
  const completo: TapeChunkResponse = {
    fromTick: 4, toTick: 4, minTick: 0, maxTick: 4, simHz: 10, hasMore: false, encoding: 'full', frames: [base],
  };
  assert.deepEqual(porCable(completo), completo);
  const parcial: TapeChunkResponse = {
    fromTick: 4, toTick: 8, minTick: 0, maxTick: 20, simHz: 10, hasMore: true, encoding: 'delta', frames: [],
    baseFrame: base,
    deltas: [deltaDe(8, { day: 2, phase: 'night', weather: 'rain', tilesPatchCol: encodeTilesCol([tesela(0, 0, { moisture: 0.5 })]) })],
  };
  const recuperado = porCable(parcial);
  assert.deepEqual(recuperado, parcial);
  const aplicado = applyClientTapeDelta(recuperado.baseFrame!, recuperado.deltas![0]!).frame;
  assert.equal(aplicado.tick, 8);
  assert.equal(aplicado.phase, 'night');
  assert.equal(aplicado.tiles[0]!.moisture, 0.5);
  assert.equal(aplicado.people[0]!.id, 'p');
});

test('parches de entidades y de objeto: orden, bajas, fusión, alias e inmutabilidad', () => {
  type Ent = { id: string; name: string; note?: string; nest?: { v: number } };
  const a: Ent = Object.freeze({ id: 'a', name: 'A', note: 'n', nest: Object.freeze({ v: 1 }) });
  const c: Ent = { id: 'c', name: 'C' };
  const actual = Object.freeze([a, c]);
  const fusion = applyTapeEntityPatch(actual, {
    upserts: [{ id: 'a', _p: 1 as const, name: 'B', _u: ['note'] }],
    removed: [],
  });
  assert.equal(a.name, 'A');
  assert.equal(fusion[0]!.name, 'B');
  assert.equal('note' in fusion[0]!, false);
  assert.equal(fusion[0]!.nest, a.nest);
  assert.equal(fusion[1], c);
  assert.notEqual(fusion[0], a);

  const reemplazo = { id: 'a', name: 'Z', nest: { v: 9 } };
  const pleno = applyTapeEntityPatch(actual, { upserts: [reemplazo], removed: [] });
  assert.equal(pleno[0], reemplazo);

  const reorden = applyTapeEntityPatch(actual, {
    upserts: [{ id: 'a', _p: 1 as const, name: 'A2' }],
    removed: ['a'],
    order: ['c', 'falta', 'a', 'a'],
  });
  assert.deepEqual(reorden.map(e => e.id), ['c', 'a', 'a']);
  assert.equal(reorden[1], reorden[2]);
  assert.equal(reorden[1]!.name, 'A2');
  assert.deepEqual(applyTapeEntityPatch(actual, { upserts: [], removed: [], order: [] }), []);
  assert.deepEqual(applyTapeEntityPatch([], { upserts: [{ id: 'n', _p: 1 as const, name: 'N' }], removed: ['nadie'] }).map(e => e.name), ['N']);

  const ganaBorrado = applyTapeEntityPatch(actual, {
    upserts: [{ id: 'a', _p: 1 as const, name: 'queda', _u: ['name', 'id'] }],
    removed: [],
  })[0]!;
  assert.equal('name' in ganaBorrado, false);
  assert.equal('id' in ganaBorrado, false);

  const marcado = applyTapeEntityPatch(actual, { upserts: [{ id: 'a', _p: 0, name: 'no-fusion' } as Ent], removed: [] });
  assert.equal((marcado[0] as Ent & { _p?: number })._p, 0);

  const duplicado = applyTapeEntityPatch(
    [{ id: 'a', name: '1' }, { id: 'a', name: '2' }, { id: 'b', name: 'B' }],
    { upserts: [], removed: [] },
  );
  assert.deepEqual(duplicado.map(e => [e.id, e.name]), [['a', '2'], ['b', 'B']]);

  const previo: Record<string, unknown> = { population: 1, trailTiles: 4, history: [1], extra: { k: 1 } };
  const copia = { ...previo, history: previo.history, extra: previo.extra };
  const parche = applyTapeObjectPatch(previo, { set: { population: 3, nuevo: true, populationBorrada: 1 }, unset: ['trailTiles', 'populationBorrada', 'ausente'] });
  assert.equal(parche.population, 3);
  assert.equal(parche.nuevo, true);
  assert.equal('trailTiles' in parche, false);
  assert.equal('populationBorrada' in parche, false);
  assert.equal(parche.history, previo.history);
  assert.equal(parche.extra, previo.extra);
  assert.deepEqual(previo, copia);
  const conUndefined = applyTapeObjectPatch({ a: 1 }, { set: { a: undefined } });
  assert.equal(conUndefined.a, undefined);
  assert.equal('a' in conUndefined, true);
  const vacio = applyTapeObjectPatch({ a: 1 }, { set: {}, unset: [] });
  assert.notEqual(vacio, { a: 1 } as { a: number });
  assert.deepEqual(vacio, { a: 1 });
});

test('índice de teselas, base columnar y delta no mutan el fotograma previo', () => {
  assert.equal(indexTiles([]).size, 0);
  const repetidas = [tesela(1, 2, { moisture: 0.1 }), tesela(1, 2, { moisture: 0.2 }), tesela(-1, 0), tesela(1.5, -2)];
  const indice = indexTiles(repetidas);
  assert.equal(indice.get('1,2'), 1);
  assert.equal(indice.get('-1,0'), 2);
  assert.equal(indice.get('1.5,-2'), 3);
  assert.equal(indice.size, 3);
  const muchas = Array.from({ length: 3000 }, (_, i) => tesela(i, i % 50));
  const grande = indexTiles(muchas);
  assert.equal(grande.size, 3000);
  assert.equal(grande.get('2999,49'), 2999);
  assert.deepEqual(repetidas.map(t => t.moisture), [0.1, 0.2, 0, 0]);

  const base = vista({ tiles: [tesela(9, 9)], people: [persona('p')] });
  assert.equal(decodificarTeselasBase(base), base);
  const conCol = { ...base, tilesCol: encodeTilesCol([tesela(1, 2), tesela(3, 4, { biome: 'forest' })]) };
  const dec = decodificarTeselasBase(conCol);
  assert.equal('tilesCol' in dec, false);
  assert.equal(dec.tiles.length, 2);
  assert.equal(dec.tiles[1]!.biome, 'forest');
  assert.equal(dec.people, conCol.people);
  assert.equal(conCol.tiles[0]!.x, 9);
  assert.throws(
    () => decodificarTeselasBase({ ...base, tilesCol: { n: 1, x: [], y: [], c: [] } }),
    exige('Teselas en columnas con coordenadas incompletas.'),
  );

  const previa = vista({
    tick: 3, width: 8, tiles: [tesela(0, 0, { moisture: 0.1 }), tesela(1, 0, { moisture: 0.2 })],
    people: [persona('p1', 0, 0), persona('p2', 1, 0)],
    places: [lugar('casa')], events: [suceso('e1', 3)], memories: [{ id: 'm', title: 'm', text: 'm', source: 'sample', placeId: 'casa' }],
    stats: estadisticas(2), technology: tecnologia(), structures: [obra('s1', 0, 0)],
  });
  const semilla = { ...previa, seed: 99, geologyKey: 7 };
  const antes = structuredClone(semilla);
  const parcheTeselas = [tesela(1, 0, { moisture: 0.8 }), tesela(5, 5, { terrain: 'meadow', moisture: 1 })];
  const indiceVivo = indexTiles(semilla.tiles);
  const delta = deltaDe(9, {
    day: 4, phase: 'dawn', weather: 'rain', version: 10, width: 32, paused: true, geologyKey: 123,
    pauseReason: undefined, unset: ['pauseReason'],
    tilesPatch: parcheTeselas,
    peoplePatch: {
      upserts: [{ id: 'p1', _p: 1 as const, name: 'Ana', _u: ['need'] }, persona('p3', 5, 5)],
      removed: ['p2'],
      order: ['p3', 'p1'],
    },
    animalsPatch: { upserts: [animal('a1', 0, 0)], removed: [] },
    structuresPatch: { upserts: [{ id: 's1', _p: 1 as const, condition: 0.25 }], removed: [] },
    placesPatch: { upserts: [lugar('pozo', 2, 2)], removed: [], order: ['pozo', 'casa'] },
    blueprintsPatch: { upserts: [plano('plano')], removed: [] },
    communitiesPatch: { upserts: [comunidad('aldea')], removed: [] },
    newEvents: [suceso('e2', 9)],
    eventOrder: ['e2', 'e1'],
    techPatch: { dynamics: { ...tecnologia().dynamics, attempts: 6 }, budgets: { ...tecnologia().budgets, maxRecipes: 12 } },
    statsPatch: { set: { population: 4 }, unset: ['trailTiles'] },
  });
  const { frame, changedTiles } = applyClientTapeDelta(semilla, delta, indiceVivo);
  assert.deepEqual(semilla, antes);
  assert.equal(changedTiles, parcheTeselas);
  assert.equal(frame.tick, 9);
  assert.equal(frame.day, 4);
  assert.equal(frame.phase, 'dawn');
  assert.equal(frame.weather, 'rain');
  assert.equal(frame.width, 32);
  assert.equal(frame.paused, true);
  assert.equal('pauseReason' in frame, false);
  assert.equal('seed' in frame, false);
  assert.equal(frame.geologyKey, 123);
  assert.equal(frame.tiles.length, 3);
  assert.equal(frame.tiles[1], parcheTeselas[0]);
  assert.equal(frame.tiles[2], parcheTeselas[1]);
  assert.equal(indiceVivo.get('5,5'), 2);
  assert.equal(indiceVivo.get('1,0'), 1);
  assert.deepEqual(frame.people.map(p => p.id), ['p3', 'p1']);
  assert.equal(frame.people[1]!.name, 'Ana');
  assert.equal('need' in frame.people[1]!, false);
  assert.equal(frame.people[0], delta.peoplePatch!.upserts[1]);
  assert.equal(frame.animals?.[0]!.id, 'a1');
  assert.equal(frame.structures?.[0]!.condition, 0.25);
  assert.equal(frame.structures?.[0]!.name, 's1');
  assert.deepEqual(frame.places.map(p => p.id), ['pozo', 'casa']);
  assert.equal(frame.blueprints?.[0]!.id, 'plano');
  assert.equal(frame.communities?.[0]!.id, 'aldea');
  assert.deepEqual(frame.events.map(e => e.id), ['e2', 'e1']);
  assert.equal(frame.memories, semilla.memories);
  assert.equal(frame.technology?.items, semilla.technology?.items);
  assert.equal(frame.technology?.dynamics.attempts, 6);
  assert.equal(frame.technology?.budgets.maxRecipes, 12);
  assert.equal(frame.technology?.knowledge?.[0]!.actorId, 'p1');
  assert.equal(frame.stats?.population, 4);
  assert.equal(frame.stats !== undefined && 'trailTiles' in frame.stats, false);
  assert.equal(frame.stats?.history, semilla.stats?.history);
  assert.equal(semilla.stats?.trailTiles, 0);

  const lento = applyClientTapeDelta(semilla, deltaDe(9, { tilesPatch: parcheTeselas })).frame;
  assert.deepEqual(lento.tiles, frame.tiles);
  assert.notEqual(lento.tiles, semilla.tiles);
  const quieto = applyClientTapeDelta(semilla, deltaDe(4, { sequence: 4 }));
  assert.equal(quieto.frame.tiles, semilla.tiles);
  assert.deepEqual(quieto.changedTiles, []);
  assert.equal(quieto.frame.tick, 4);
});

test('delta: columnas, bajas, índice, eventos, técnica y cabeceras que se pisan', () => {
  const previa = vista({
    tiles: [tesela(0, 0, { moisture: 0.2 }), tesela(1, 0, { moisture: 0.3 }), tesela(0, 0, { moisture: 0.4 })],
    people: [persona('p')], places: [lugar('a')], events: [suceso('e1'), suceso('e2')],
    animals: [animal('z', 1, 1)], structures: [obra('s', 2, 2)], blueprints: [plano('b')],
    communities: [comunidad('c')], technology: tecnologia(), stats: estadisticas(1),
  });
  const cambiadas = [tesela(0, 0, { moisture: 0.9, biome: 'wetland' })];
  const porLista = applyClientTapeDelta(previa, deltaDe(2, { tilesPatch: cambiadas })).frame;
  const porCol = applyClientTapeDelta(previa, deltaDe(2, { tilesPatchCol: encodeTilesCol(cambiadas) })).frame;
  assert.deepEqual(porLista.tiles.map(t => [t.x, t.y, t.moisture, t.biome]), porCol.tiles.map(t => [t.x, t.y, t.moisture, t.biome]));
  assert.deepEqual(porLista.tiles.map(t => [t.x, t.y, t.moisture]), [[0, 0, 0.9], [1, 0, 0.3]]);
  assert.equal(porLista.tiles[0]!.biome, 'wetland');

  const ambos = applyClientTapeDelta(previa, deltaDe(2, {
    tilesPatch: cambiadas,
    tilesPatchCol: encodeTilesCol([tesela(4, 4, { moisture: 1 })]),
  })).frame;
  assert.equal(ambos.tiles.some(t => t.x === 4), false);
  assert.equal(ambos.tiles[0]!.moisture, 0.9);

  const indiceRapido = indexTiles(previa.tiles);
  const rapido = applyClientTapeDelta(previa, deltaDe(2, { tilesPatch: cambiadas }), indiceRapido).frame;
  assert.equal(rapido.tiles.length, 3);
  assert.equal(rapido.tiles[0]!.moisture, 0.2);
  assert.equal(rapido.tiles[2]!.moisture, 0.9);
  assert.equal(rapido.tiles[2]!.biome, 'wetland');
  assert.equal(indiceRapido.get('0,0'), 2);

  const indice = indexTiles(previa.tiles);
  const movido = applyClientTapeDelta(previa, deltaDe(2, { tilesPatch: [tesela(7, 7, { moisture: 1 })] }), indice).frame;
  assert.equal(movido.tiles.length, 4);
  assert.equal(movido.tiles[3]!.x, 7);
  assert.equal(indice.get('7,7'), 3);
  assert.equal(indice.get('0,0'), 2);

  const bajas = applyClientTapeDelta(previa, deltaDe(3, {
    removedTiles: ['1,0', 'no-esta'],
    tilesPatch: [tesela(1, 0, { moisture: 0.1, feature: 'clay' })],
  }), indice);
  assert.deepEqual(bajas.frame.tiles.map(t => `${t.x},${t.y}:${t.moisture}`), ['0,0:0.4', '1,0:0.1']);
  assert.equal(bajas.frame.tiles[1]!.feature, 'clay');
  assert.equal(indice.has('1,0'), true);
  assert.equal(indice.has('7,7'), false);
  assert.deepEqual([...indice.values()], [0, 1]);

  const sinClave = applyClientTapeDelta(previa, deltaDe(3, { removedTiles: ['8,8'] }), indexTiles(previa.tiles));
  assert.notEqual(sinClave.frame.tiles, previa.tiles);
  assert.deepEqual(sinClave.frame.tiles.map(t => [t.x, t.y, t.moisture]), [[0, 0, 0.4], [1, 0, 0.3]]);

  const eventos = applyClientTapeDelta(previa, deltaDe(5, {
    newEvents: [suceso('e2', 5), suceso('e3', 5)],
    eventOrder: ['e3', 'ausente'],
  })).frame;
  assert.deepEqual(eventos.events.map(e => [e.id, e.tick]), [['e3', 5]]);
  const suma = applyClientTapeDelta(previa, deltaDe(5, { newEvents: [suceso('e3', 5)] })).frame;
  assert.deepEqual(suma.events.map(e => e.id), ['e1', 'e2', 'e3']);
  const igual = applyClientTapeDelta(previa, deltaDe(5, { newEvents: [] })).frame;
  assert.equal(igual.events, previa.events);
  const vaciado = applyClientTapeDelta(previa, deltaDe(5, { eventOrder: [] })).frame;
  assert.deepEqual(vaciado.events, []);

  const tech = applyClientTapeDelta(previa, deltaDe(6, {
    techPatch: {
      itemsPatch: { upserts: [{ id: 'i1', _p: 1 as const, mass: 9, _u: ['materialTint'] }], removed: [] },
      recipesPatch: { upserts: [{ id: 'r2', name: 'R2', generation: 2, capacities: capacidades(1) }], removed: ['r1'] },
      unsetKnowledge: true,
      dynamics: { ...tecnologia().dynamics, failures: 3 },
    },
  })).frame;
  assert.equal(tech.technology?.items[0]!.mass, 9);
  assert.equal('materialTint' in tech.technology!.items[0]!, false);
  assert.equal(tech.technology?.items[0]!.recipeId, 'r1');
  assert.deepEqual(tech.technology?.recipes.map(r => r.id), ['r2']);
  assert.equal(tech.technology !== undefined && 'knowledge' in tech.technology, false);
  assert.equal(tech.technology?.dynamics.failures, 3);
  assert.equal(previa.technology?.knowledge?.[0]!.actorId, 'p1');
  assert.equal(previa.technology?.items[0]!.mass, 2);

  const conserva = applyClientTapeDelta(previa, deltaDe(6, {
    techPatch: { knowledge: [{ actorId: 'p2', recipeIds: [] }] },
  })).frame;
  assert.equal(conserva.technology?.knowledge?.[0]!.actorId, 'p2');
  assert.equal(conserva.technology?.dynamics, previa.technology?.dynamics);

  const sinTech = applyClientTapeDelta(vista({ tiles: [tesela(0, 0)] }), deltaDe(1, {
    techPatch: { unsetKnowledge: true, dynamics: tecnologia().dynamics },
    statsPatch: { set: { population: 9 } },
  })).frame;
  assert.equal(sinTech.technology, undefined);
  assert.equal(sinTech.stats, undefined);

  const borrada = applyClientTapeDelta(previa, deltaDe(7, {
    unset: ['technology', 'stats', 'animals', 'people', 'tiles'],
    techPatch: { unsetKnowledge: true },
    peoplePatch: { upserts: [persona('q')], removed: [] },
    tilesPatch: [tesela(2, 2)],
  })).frame;
  assert.equal('technology' in borrada, false);
  assert.equal('stats' in borrada, false);
  assert.equal('animals' in borrada, false);
  assert.deepEqual(borrada.people.map(p => p.id), ['p', 'q']);
  assert.equal(borrada.tiles.at(-1)!.x, 2);

  const fauna = applyClientTapeDelta(vista(), deltaDe(1, {
    animalsPatch: { upserts: [animal('a')], removed: ['a'], order: ['a'] },
    structuresPatch: { upserts: [], removed: [], order: [] },
    blueprintsPatch: { upserts: [plano('b')], removed: [] },
    communitiesPatch: { upserts: [], removed: ['c'] },
  })).frame;
  assert.equal(fauna.animals?.[0]!.id, 'a');
  assert.equal(fauna.animals?.length, 1);
  assert.deepEqual(fauna.structures, []);
  assert.equal(fauna.blueprints?.[0]!.id, 'b');
  assert.deepEqual(fauna.communities, []);
});

test('cinta: constantes, contratos por cable y detalle de celda sin inventar ausentes', () => {
  assert.deepEqual([...CINTA.pasos], [4, 32, 300, 2400, 24000]);
  assert.equal(CINTA.fpsNormal, 6);
  assert.deepEqual([...CINTA.velocidades], [0.5, 1, 2, 5, 10, 25]);
  assert.equal(CINTA.topeBytes, 50e9);
  assert.deepEqual([...CINTA.cuotas], [0.48, 0.24, 0.12, 0.08, 0.06]);
  assert.equal(CINTA.maxFotogramas, 120);
  assert.equal(CINTA.seriePaso, 200);
  casi([...CINTA.cuotas].reduce((s, c) => s + c, 0), 0.98, 1e-12);
  casi([...CINTA.cuotas].reduce((s, c) => s + c, 0) * CINTA.topeBytes, 0.98 * 50e9, 1e-3);
  for (let i = 0; i < CINTA.pasos.length; i++) {
    assert.equal(Number.isInteger(CINTA.pasos[i]), true);
    assert.ok(CINTA.pasos[i]! > 0);
    assert.ok(CINTA.cuotas[i]! > 0);
    if (i > 0) assert.ok(CINTA.pasos[i]! > CINTA.pasos[i - 1]!);
  }
  for (const velocidad of CINTA.velocidades) assert.ok(velocidad > 0);

  const textos: Record<Nivel, string> = {
    0: 'detalle completo',
    1: 'identidad, posición, terreno bandeado, oficio emergente y resumen de técnica sin pasos; sin telemetría corporal ni cuerpo',
    2: 'identidad, posición, terreno, oficio emergente, obras, densidades, estadísticas y resúmenes de técnica y química; sin cuerpos ni teselas detalladas',
    3: 'solo personas notables entre las fichas individuales, además de obras, densidades, estadísticas y resúmenes de técnica y química; sin teselas ni fauna individual',
    4: 'obras, densidades, estadísticas y resúmenes de técnica y química; sin personas ni fauna individuales ni teselas',
  };
  assert.deepEqual(DESCRIPCION_NIVEL, textos);
  assert.equal(Object.keys(DESCRIPCION_NIVEL).length, 5);
  assert.deepEqual(CAMARA_CINTA_MAX, { ancho: 320, alto: 240, area: 65536 });
  assert.ok(CAMARA_CINTA_MAX.ancho * CAMARA_CINTA_MAX.alto > CAMARA_CINTA_MAX.area);

  const apertura: Apertura = { instanciaId: 'mundo-1', epoca: 2, tMundo: 100, motivo: 'restauracion' };
  const bifurcacion: Bifurcacion = { epoca: 1, desde: 0, hasta: 80, motivo: 'reinicio' };
  const laguna: Laguna = { t0: 10, t1: 40, nivel: 0 };
  const lagunaSinNivel: Laguna = { t0: 10, t1: 40 };
  const hitos: Hito[] = [
    { t: 12, importancia: 1, tipo: 'suceso', suceso: suceso('nace', 12) },
    { t: 80, importancia: 3, tipo: 'bifurcacion', bifurcacion },
    { t: 40, importancia: 2, tipo: 'laguna', laguna: lagunaSinNivel },
  ];
  const catalogo: EntradaCatalogo[] = [{ t: 12, sustancia: sustanciaVista(3) }];
  const corte: Corte = {
    seq: 7, epoca: 2, t: 120, vista: vista({ tick: 120 }), tilesCambiadas: 'todas', hitos, catalogo,
    serie: { ...serieCero(40), poblacion: 5, nacimientos: 2, muertes: 1 }, hz: 40,
  };
  assert.deepEqual(porCable(apertura), apertura);
  assert.deepEqual(porCable(corte), corte);
  assert.equal(porCable(laguna).nivel, 0);
  assert.equal('nivel' in porCable(lagunaSinNivel), false);
  assert.deepEqual(SERIE_CAMPOS, ['poblacion', 'nacimientos', 'muertes', 'fauna', 'estructuras', 'sustancias', 'hz']);

  const meta: CintaMeta = {
    version: 3, estado: 'ok', epoca: 2, t0: 0, t1: 120, hz: 40, bytes: 1000, topeBytes: CINTA.topeBytes,
    niveles: [0, 1, 2, 3, 4].map(nivel => ({ nivel: nivel as Nivel, paso: CINTA.pasos[nivel]!, t0: 0, t1: 120, bytes: 10, fotogramas: 1 })),
    bifurcaciones: [bifurcacion], lagunas: [laguna, { t0: 1, t1: 2 }],
    serie: [{ t: 0, ...serieCero(40) }, { t: 200, ...serieCero(40), poblacion: 5 }] satisfies SeriePunto[],
    paginasDormidas: 0, formatoColumnar: true, bloqueL0: 16, cuantizada: false,
  };
  assert.deepEqual(porCable(meta), meta);
  const metaError: CintaMeta = { ...meta, estado: 'error', paginasDormidas: undefined, formatoColumnar: undefined, bloqueL0: undefined, cuantizada: undefined };
  assert.equal(porCable(metaError).estado, 'error');
  assert.equal('paginasDormidas' in porCable(metaError), false);

  const pedido: ChunkReq = { t: 120, n: 2, nivel: 'auto', epoca: 2, x: -4, y: 0, w: 320, h: 240, formato: 'col' };
  const respuesta: ChunkResp = {
    nivel: 0, paso: 4, epoca: 2, t0: 0, t1: 120, hayMas: true, cambioDeNivelEn: 200,
    baseFrame: vista({ tick: 116, tiles: [tesela(0, 0)] }),
    deltas: [deltaDe(120, { tilesPatch: [tesela(0, 0, { moisture: 1 })] })],
  };
  assert.deepEqual(porCable(pedido), pedido);
  assert.deepEqual(porCable(respuesta), respuesta);
  const marcador: Marcador = { perfil: 'uuid', nombre: 'Isa', epoca: 2, t: 120, nivel: 1, velocidad: 0.5, en: 1_700_000_000_000 };
  const anonimo: Marcador = { perfil: 'uuid-2', epoca: 2, t: 0, nivel: 4, velocidad: 25, en: 0 };
  assert.deepEqual(porCable(marcador), marcador);
  assert.equal('nombre' in porCable(anonimo), false);
  const ruta: RutasCinta['PUT /api/cinta/marcador'] = { cuerpo: marcador, respuesta: { ok: true } };
  assert.deepEqual(porCable(ruta), ruta);
  const densidad: DensidadCinta = { chunkX: -1, chunkY: 2, personas: 0, fauna: { hare: 3 } };
  assert.deepEqual(porCable(densidad), densidad);
  assert.equal([{ chunkX: 0, chunkY: 0 } as DensidadCinta].find(d => d.chunkX === 9), undefined);

  const gente = [
    persona('lejos', 3.9, 4.2),
    persona('ana', -1.1, 4),
    persona('otra', -1.1, 4),
  ];
  const faunaCelda = [animal('liebre', 3.2, 4.8), animal('lobo', 3.9, 4.1)];
  const estructuras = [
    obra('marco', 0, 0, { cells: [{ x: 5, y: 5 }], footprint: { width: 2, height: 2 } }),
    obra('huella', 2, 2, { footprint: { width: 2, height: 2 }, cells: [] }),
    obra('punto', 2, 2, { cells: [{ x: 2, y: 2 }, { x: 2, y: 3 }] }),
  ];
  const mundo = vista({
    tiles: [tesela(3, 4, { feature: 'clay' }), tesela(2, 2)],
    people: gente,
    animals: faunaCelda,
    structures: estructuras,
  });
  const antes = structuredClone(mundo);
  const detalle = extraerDetalleCelda(mundo, 3, 4);
  assert.equal(detalle.persona, gente[0]);
  assert.equal(detalle.animal, faunaCelda[0]);
  assert.equal(detalle.tesela, mundo.tiles[0]);
  assert.deepEqual(detalle.estructuras, []);
  assert.equal(detalle.estructura, undefined);
  assert.deepEqual(mundo, antes);

  const negativa = extraerDetalleCelda(mundo, -2, 4);
  assert.equal(negativa.persona, gente[1]);
  assert.equal(extraerDetalleCelda(mundo, -1, 4).persona, undefined);
  const lobo = extraerDetalleCelda(mundo, 3, 4, { animal: 'lobo' });
  assert.equal(lobo.animal?.id, 'lobo');
  assert.equal(extraerDetalleCelda(mundo, 3, 4, { animal: '' }).animal, undefined);
  assert.equal(extraerDetalleCelda(mundo, 3, 4, { animal: 'liebre' }).animal?.id, 'liebre');

  const esquina = extraerDetalleCelda(mundo, 3, 3);
  assert.equal(esquina.estructura?.id, 'huella');
  assert.deepEqual(esquina.estructuras.map(s => s.id), ['huella']);
  assert.equal(extraerDetalleCelda(mundo, 4, 2).estructura, undefined);
  assert.equal(extraerDetalleCelda(mundo, 2, 2, { obra: 'punto' }).estructura?.id, 'punto');
  assert.equal(extraerDetalleCelda(mundo, 2, 3).estructuras.map(s => s.id).join(','), 'huella,punto');
  assert.equal(extraerDetalleCelda(mundo, 0, 0).estructura, undefined);
  assert.equal(extraerDetalleCelda(mundo, 5, 5).estructura?.id, 'marco');
  assert.equal(extraerDetalleCelda(mundo, 2, 2, { obra: 'marco' }).estructura, undefined);
  assert.equal(extraerDetalleCelda(mundo, 3.2, 4).tesela, undefined);
  assert.equal(extraerDetalleCelda(mundo, Number.NaN, 4).persona, undefined);
  assert.equal(extraerDetalleCelda(mundo, Number.POSITIVE_INFINITY, 0).tesela, undefined);
  const sinListas = extraerDetalleCelda({ people: [], tiles: [], animals: undefined, structures: undefined }, 0, 0);
  assert.equal(sinListas.persona, undefined);
  assert.equal(sinListas.animal, undefined);
  assert.deepEqual(sinListas.estructuras, []);
  assert.equal(sinListas.tesela, undefined);
});

test('química: vectores, clave pública y geología determinista que suma 1', () => {
  assert.deepEqual([...ELEMENTS], ['C', 'Si', 'Ca', 'Fe', 'S', 'H']);
  const a = emptyVector();
  const b = emptyVector();
  assert.notEqual(a, b);
  a.C = 4;
  assert.equal(b.C, 0);
  assert.equal(vectorMass(emptyVector()), 0);
  const menosCero = vector({ C: -0, Si: -0, Ca: -0, Fe: -0, S: -0, H: -0 });
  assert.equal(Object.is(vectorMass(menosCero), -0), true);
  assert.deepEqual(normalizeVector(menosCero), emptyVector());
  assert.deepEqual(normalizeVector(vector()), emptyVector());
  assert.deepEqual(normalizeVector(vector({ C: -1, Si: -2 })), emptyVector());
  assert.deepEqual(normalizeVector(vector({ C: Number.NaN, Fe: 1 })), emptyVector());
  assert.deepEqual(normalizeVector(vector({ C: Number.POSITIVE_INFINITY, H: Number.NEGATIVE_INFINITY })), emptyVector());

  const mezcla = vector({ C: 2, Si: -1 });
  const copia = { ...mezcla };
  const normal = normalizeVector(mezcla);
  assert.deepEqual(mezcla, copia);
  assert.notEqual(normal, mezcla);
  casi(vectorMass(normal), 1);
  assert.equal(normal.C, 2);
  assert.equal(normal.Si, -1);
  const positivo = vector({ C: 1, Si: 1, Ca: 1, Fe: 1, S: 1, H: 1 });
  const nPos = normalizeVector(positivo);
  for (const e of ELEMENTS) casi(nPos[e] * vectorMass(positivo), positivo[e]);
  assert.deepEqual(normalizeVector(positivo), normalizeVector(vector({ C: 5, Si: 5, Ca: 5, Fe: 5, S: 5, H: 5 })));
  const enorme = normalizeVector(vector({ C: 1e308, Si: 1 }));
  assert.equal(enorme.C, 1);
  assert.equal(enorme.Si, 1 / 1e308);
  assert.equal(enorme.Ca, 0);
  const solo = normalizeVector(vector({ Fe: 3 }));
  assert.equal(solo.Fe, 1);
  assert.equal(vectorMass(solo), 1);

  const claves: Array<[number, number]> = [
    [0, 81344647], [1, 2101414338], [-1, 2771675082], [42, 650299375], [4821, 3756894444],
    [2147483647, 4157750359], [-2147483648, 1019213466],
  ];
  for (const [semilla, clave] of claves) {
    assert.equal(publicGeologyKey(semilla), clave);
    assert.equal(publicGeologyKey(semilla), publicGeologyKey(semilla));
  }
  assert.equal(publicGeologyKey(1.9), publicGeologyKey(1));
  assert.equal(publicGeologyKey(Number.NaN), publicGeologyKey(0));
  assert.equal(publicGeologyKey(Number.POSITIVE_INFINITY), publicGeologyKey(0));
  assert.equal(publicGeologyKey(Number.NEGATIVE_INFINITY), publicGeologyKey(0));
  for (let semilla = -20; semilla <= 40; semilla++) {
    const clave = publicGeologyKey(semilla);
    assert.equal(Number.isInteger(clave), true);
    assert.ok(clave >= 0 && clave < 4294967296);
  }

  const oro = geologyAt(4821, 3, 4, 'forest');
  assert.deepEqual(oro, {
    C: 0.4063602136040453, Si: 0.21285534998307135, Ca: 0.10642767499153567,
    Fe: 0.04837621590524349, S: 0.07117665461932501, H: 0.15480389089677918,
  });
  assert.notEqual(geologyAt(4821, 3, 4, 'forest'), oro);
  assert.deepEqual(geologyAt(Number.NaN, 3, 4, 'forest'), geologyAt(0, 3, 4, 'forest'));
  assert.deepEqual(geologyAt(1.9, -4, 8), geologyAt(1, -4, 8));

  const puntos: Array<[number, number]> = [[-30, -12], [-1, 0], [0, 0], [0.2, 0.2], [3, 4], [23, 24], [24, 25], [1000, -7], [1e6, 1.5]];
  const semillas = [0, 1, -7, 42, 4821];
  const directos = puntos.map(([x, y]) => geologyAt(42, x, y, 'desert', 'cactus'));
  const reverso = puntos.slice().reverse().map(([x, y]) => geologyAt(42, x, y, 'desert', 'cactus')).reverse();
  assert.deepEqual(directos, reverso);
  for (const semilla of semillas) {
    for (const [x, y] of puntos) {
      for (const bioma of [undefined, 'grassland', 'tundra', ...BIOMAS]) {
        for (const rasgo of [undefined, ...RASGOS]) {
          const g = geologyAt(semilla, x, y, bioma, rasgo);
          casi(vectorMass(g), 1, 1e-12);
          for (const e of ELEMENTS) {
            assert.ok(g[e] >= 0 && g[e] <= 1);
            assert.equal(Number.isFinite(g[e]), true);
          }
        }
      }
      assert.deepEqual(geologyAt(semilla, x, y), geologyAt(semilla, x, y, 'grassland'));
      assert.deepEqual(geologyAt(semilla, x, y), geologyAt(semilla, x, y, 'tundra'));
      assert.deepEqual(geologyAt(semilla, x, y, 'forest'), geologyAt(semilla, x, y, 'forest', 'none'));
      assert.deepEqual(geologyAt(semilla, x, y, 'forest', 'tree'), geologyAt(semilla, x, y, 'forest', 'pine'));
      assert.deepEqual(geologyAt(semilla, x, y, 'forest', 'tree'), geologyAt(semilla, x, y, 'forest', 'palm'));
      assert.deepEqual(geologyAt(semilla, x, y, 'forest', 'tree'), geologyAt(semilla, x, y, 'forest', 'stump'));
      assert.deepEqual(geologyAt(semilla, x, y, 'wetland', 'spring'), geologyAt(semilla, x, y, 'wetland', 'pool'));
      assert.deepEqual(geologyAt(semilla, x, y, 'wetland', 'reeds'), geologyAt(semilla, x, y, 'wetland', 'berries'));
      assert.deepEqual(geologyAt(semilla, x, y, 'wetland', 'reeds'), geologyAt(semilla, x, y, 'wetland', 'flowers'));
      const base = geologyAt(semilla, x, y, 'mountain');
      const roca = geologyAt(semilla, x, y, 'mountain', 'rock');
      const arbol = geologyAt(semilla, x, y, 'forest', 'tree');
      const bosque = geologyAt(semilla, x, y, 'forest');
      assert.ok(parte(roca, ['Si', 'Fe', 'Ca']) > parte(base, ['Si', 'Fe', 'Ca']));
      assert.ok(parte(arbol, ['C', 'H']) > parte(bosque, ['C', 'H']));
      assert.ok(geologyAt(semilla, x, y, 'ocean').H > geologyAt(semilla, x, y, 'mountain').H);
      assert.ok(geologyAt(semilla, x, y, 'forest').C > geologyAt(semilla, x, y, 'desert').C);
    }
  }
});

test('química: propiedades de fase, bordes no finitos y conservación de la firma', () => {
  const esperadas: Record<ThermalPhase, MaterialProperties> = {
    raw: { hardness: 0.221, toughness: 0.311, seal: 0.123, insulation: 0.357, fuelPower: 0.085, fertility: 0.239, lightness: 0.352, colorHex: '#90816e' },
    ground: { hardness: 0.271, toughness: 0.311, seal: 0.123, insulation: 0.397, fuelPower: 0.018, fertility: 0.379, lightness: 0.212, colorHex: '#90816e' },
    washed: { hardness: 0.321, toughness: 0.361, seal: 0.183, insulation: 0.377, fuelPower: 0.018, fertility: 0.239, lightness: 0.352, colorHex: '#90816e' },
    fired: { hardness: 0.461, toughness: 0.481, seal: 0.403, insulation: 0.497, fuelPower: 0.338, fertility: 0.379, lightness: 0.212, colorHex: '#aa7b58' },
    smelted: { hardness: 0.641, toughness: 0.721, seal: 0.343, insulation: 0.317, fuelPower: 0.018, fertility: 0, lightness: 0, colorHex: '#706962' },
    vitrified: { hardness: 0.561, toughness: 0.381, seal: 0.563, insulation: 0.377, fuelPower: 0.018, fertility: 0, lightness: 0.212, colorHex: '#7e9390' },
  };
  const congelada = Object.freeze({ ...MUESTRA });
  for (const fase of FASES) {
    assert.deepEqual(evaluateMaterialProperties(congelada, fase), esperadas[fase]);
    assert.deepEqual(evaluateMaterialProperties(congelada, fase), evaluateMaterialProperties(vector({ C: 0.8, Si: 0.4, Ca: 0.2, Fe: 0.2, S: 0.1, H: 0.3 }), fase));
  }
  assert.deepEqual(MUESTRA, vector({ C: 0.4, Si: 0.2, Ca: 0.1, Fe: 0.1, S: 0.05, H: 0.15 }));
  assert.deepEqual(evaluateMaterialProperties(emptyVector(), 'raw'), {
    hardness: 0, toughness: 0.03, seal: 0.04, insulation: 0.1, fuelPower: 0, fertility: 0, lightness: 0.14, colorHex: '#a2947c',
  });
  assert.deepEqual(evaluateMaterialProperties(vector({ C: Number.NaN, Fe: 1 }), 'raw'), evaluateMaterialProperties(emptyVector(), 'raw'));
  assert.deepEqual(evaluateMaterialProperties(vector({ C: Number.NEGATIVE_INFINITY }), 'fired'), evaluateMaterialProperties(emptyVector(), 'fired'));
  assert.equal(evaluateMaterialProperties(vector({ C: Number.POSITIVE_INFINITY, H: 1 }), 'fired').colorHex, '#NaNNaNNaN');
  for (const clave of ['hardness', 'toughness', 'seal', 'insulation', 'fuelPower', 'fertility', 'lightness'] as const) {
    assert.equal(evaluateMaterialProperties(vector({ C: Number.POSITIVE_INFINITY, H: 1 }), 'fired')[clave], 0);
  }

  const puroC = vector({ C: 1 });
  const puroFe = vector({ Fe: 1 });
  assert.equal(evaluateMaterialProperties(puroC, 'raw').fuelPower, 0.72);
  assert.equal(evaluateMaterialProperties(puroC, 'fired').fuelPower, 1);
  assert.equal(evaluateMaterialProperties(puroC, 'smelted').fuelPower, 0.55);
  assert.equal(evaluateMaterialProperties(puroFe, 'raw').hardness, 0.85);
  assert.equal(evaluateMaterialProperties(puroFe, 'smelted').hardness, 1);
  assert.ok(evaluateMaterialProperties(puroC, 'fired').fuelPower > evaluateMaterialProperties(puroC, 'raw').fuelPower);
  assert.ok(evaluateMaterialProperties(puroFe, 'smelted').hardness >= evaluateMaterialProperties(puroFe, 'fired').hardness);

  const rgb = (hex: string): [number, number, number] => [parseInt(hex.slice(1, 3), 16), parseInt(hex.slice(3, 5), 16), parseInt(hex.slice(5, 7), 16)];
  const vacio = rgb(evaluateMaterialProperties(emptyVector(), 'raw').colorHex);
  const carbon = rgb(evaluateMaterialProperties(puroC, 'raw').colorHex);
  assert.ok(carbon[0] < vacio[0] && carbon[1] < vacio[1] && carbon[2] < vacio[2]);
  const crudo = rgb(esperadas.raw.colorHex);
  const cocido = rgb(esperadas.fired.colorHex);
  const vitreo = rgb(esperadas.vitrified.colorHex);
  assert.ok(cocido[0] > crudo[0]);
  assert.ok(vitreo[2] > crudo[2]);

  const rng = aleatorio(77);
  const props = ['hardness', 'toughness', 'seal', 'insulation', 'fuelPower', 'fertility', 'lightness'] as const;
  for (let i = 0; i < 80; i++) {
    const comp = vector();
    for (const e of ELEMENTS) comp[e] = rng() * 4 - 1;
    for (const fase of FASES) {
      const p = evaluateMaterialProperties(comp, fase);
      assert.match(p.colorHex, /^#[0-9a-f]{6}$/);
      const canales = rgb(p.colorHex);
      for (const canal of canales) assert.ok(canal >= 38 && canal <= 228);
      for (const clave of props) {
        const valor = p[clave];
        assert.equal(typeof valor, 'number');
        assert.ok(valor !== undefined && valor >= 0 && valor <= 1);
        assert.ok(Math.abs(valor * 1000 - Math.round(valor * 1000)) < 1e-6);
      }
    }
  }

  const t0 = Date.now();
  let suma = 0;
  for (let i = 0; i < 5000; i++) {
    const g = geologyAt(i % 97, (i % 200) - 50, (i * 3) % 180, BIOMAS[i % BIOMAS.length], RASGOS[i % RASGOS.length]);
    suma += g.C + g.Fe;
    evaluateMaterialProperties(g, FASES[i % FASES.length]!);
  }
  assert.ok(Date.now() - t0 < 2000);
  assert.ok(suma > 0);
});

test('técnica visible: texto de cada paso, ceros, no finitos y locale', () => {
  const completo: PasoTecnico = {
    op: 'romper',
    forma: { filo: 0.5, hueco: 0.25, largo: 1.5, ancho: 0.001, grueso: 1000 },
  };
  assert.equal(textoPaso(completo), 'Romper con filo 50 %, hueco 25 %, largo 1,5 m, ancho 0,001 m, grueso 1.000 m');
  assert.equal(textoPaso({ op: 'romper', forma: { filo: 0.5, hueco: 0, largo: 0, ancho: 0, grueso: 0 } }), 'Romper con filo 50 %');
  assert.equal(textoPaso({ op: 'romper', forma: { filo: 0.105, hueco: 0, largo: 0, ancho: 0, grueso: 0 } }), 'Romper con filo 11 %');
  assert.equal(
    textoPaso({ op: 'romper', forma: { filo: 1e-12, hueco: 0, largo: 0, ancho: 0, grueso: 0 } }),
    'Romper con filo 0 %',
  );
  assert.equal(
    textoPaso({ op: 'romper', forma: { filo: 0, hueco: -1, largo: Number.NaN, ancho: Number.POSITIVE_INFINITY, grueso: -0 } }),
    'Romper (la forma registrada no trae medidas)',
  );
  assert.equal(textoPaso({ op: 'unir', insumo: 3, forma: 1, masa: 1.5 }), 'Unir 1,5 kg del insumo nº 3');
  assert.equal(textoPaso({ op: 'unir', insumo: 0, forma: 0, masa: 0 }), 'Unir 0 kg del insumo nº 0');
  assert.equal(textoPaso({ op: 'unir', insumo: 3, forma: 1, masa: -0 }), 'Unir -0 kg del insumo nº 3');
  assert.equal(textoPaso({ op: 'unir', insumo: 3, forma: 1, masa: Number.NaN }), 'Unir masa no grabada del insumo nº 3');
  assert.equal(textoPaso({ op: 'unir', insumo: Number.POSITIVE_INFINITY, forma: 1, masa: 1.5 }), 'Unir 1,5 kg del insumo no grabado');
  assert.equal(
    textoPaso({ op: 'unir', insumo: Number.NEGATIVE_INFINITY, forma: 1, masa: Number.NaN }),
    'Unir masa no grabada del insumo no grabado',
  );
  assert.equal(textoPaso({ op: 'calentar', hasta: { T: 300, ticks: 10 } }), 'Calentar hasta 300 K, durante 10 ticks');
  assert.equal(textoPaso({ op: 'calentar', hasta: { T: 300 } }), 'Calentar hasta 300 K');
  assert.equal(textoPaso({ op: 'mojar', hasta: { ticks: 10 } }), 'Mojar durante 10 ticks');
  assert.equal(textoPaso({ op: 'calentar', hasta: { ticks: 0 } }), 'Calentar durante 0 ticks');
  assert.equal(textoPaso({ op: 'mojar', hasta: { ticks: 1000 } }), 'Mojar durante 1.000 ticks');
  assert.equal(textoPaso({ op: 'mojar', hasta: { ticks: -3 } }), 'Mojar durante -3 ticks');
  assert.equal(textoPaso({ op: 'calentar', hasta: { T: 0 } }), 'Calentar hasta 0 K');
  assert.equal(textoPaso({ op: 'calentar', hasta: {} }), 'Calentar (el límite no vino grabado)');
  assert.equal(textoPaso({ op: 'mojar', hasta: { T: Number.NaN, ticks: Number.POSITIVE_INFINITY } }), 'Mojar (el límite no vino grabado)');
  assert.equal(textoPaso({ op: 'calentar', hasta: undefined as unknown as { T?: number } }), 'Calentar (el límite no vino grabado)');
});

test('técnica visible: huella, orden, tope de 8, copia y caché', () => {
  const vacia = tecnica({ recetas: [], intentos: 3 });
  assert.equal(claveTecnica(vacia), '3||');
  const padres = [2, 1];
  const r10 = receta(10, 1, 4, padres);
  const r2 = receta(2, 9, 1, [1]);
  const suelta = tecnica({ recetas: [r10, r2], intentos: 0 });
  assert.equal(claveTecnica(suelta), '0|10:1:4:2.1,2:9:1:1|');
  r10.vector.push(0.2);
  suelta.avanzadoEn = 50;
  suelta.ultimoIntento = 50;
  assert.equal(claveTecnica(suelta), '0|10:1:4:2.1,2:9:1:1|');
  padres.push(8);
  assert.equal(claveTecnica(suelta), '0|10:1:4:2.1.8,2:9:1:1|');

  const pasos: PasoTecnico[] = [
    { op: 'romper', forma: { largo: 1, ancho: 2, grueso: 3, hueco: 0.4, filo: 0.5 } },
    { op: 'unir', insumo: 6, forma: 7, masa: 0.25 },
    { op: 'calentar', hasta: { T: 300 } },
    { op: 'mojar', hasta: {} },
  ];
  const conProceso = tecnica({
    recetas: [receta(1, 1)],
    intentos: 4,
    proceso: procesoDe(pasos, 3, 4, 'research'),
  });
  assert.equal(
    claveTecnica(conProceso),
    '4|1:1:1:|research:4:0:6:r1,2,3,0.4,0.5;u6,7,0.25;calentar:300,;mojar:,',
  );
  conProceso.proceso!.proceso.x = 90;
  conProceso.proceso!.proceso.lote = 99;
  conProceso.proceso!.original = [{ op: 'mojar', hasta: { ticks: 1 } }];
  assert.equal(claveTecnica(conProceso).includes('research:4:0:6:'), true);
  assert.equal(claveTecnica(conProceso).includes('90'), false);

  const resumenVacio = resumenTecnica(tecnica({ recetas: [] }));
  assert.deepEqual(resumenVacio.recetas, []);
  assert.equal(resumenVacio.omitidas, 0);
  assert.equal(resumenVacio.proceso, null);
  assert.equal(resumenVacio.intentos, 0);

  const orden = [receta(3, 5), receta(1, 5), receta(2, 9), receta(4, Number.POSITIVE_INFINITY), receta(8, Number.NaN), receta(7, Number.NEGATIVE_INFINITY)];
  const vistaOrden = resumenTecnica(tecnica({ recetas: orden, intentos: -3 }));
  assert.deepEqual(vistaOrden.recetas.map(r => r.id), [4, 2, 1, 3, 7, 8]);
  assert.equal(vistaOrden.intentos, -3);
  assert.equal(orden[0]!.id, 3);

  const muchas = Array.from({ length: 1000 }, (_, i) => receta(i + 1, 1));
  const t0 = Date.now();
  const cortada = resumenTecnica(tecnica({ recetas: muchas, intentos: 1000 }));
  assert.ok(Date.now() - t0 < 2000);
  assert.deepEqual(cortada.recetas.map(r => r.id), [1, 2, 3, 4, 5, 6, 7, 8]);
  assert.equal(cortada.omitidas, 992);
  assert.equal(muchas[0]!.id, 1);

  const recientes = Array.from({ length: 10 }, (_, i) => receta(i + 1, (i + 1) * 10));
  const top = resumenTecnica(tecnica({ recetas: recientes }));
  assert.deepEqual(top.recetas.map(r => r.id), [10, 9, 8, 7, 6, 5, 4, 3]);
  assert.equal(top.omitidas, 2);

  const fuente = [receta(4, 3, 2, [9, 8])];
  let lecturas = 0;
  const leer = (id: number): readonly PasoTecnico[] | null => {
    lecturas += 1;
    if (id !== 4) return null;
    return [{ op: 'unir', insumo: 2, forma: 3, masa: 1.5 }];
  };
  const citada = resumenTecnica(tecnica({
    recetas: fuente,
    proceso: procesoDe([{ op: 'mojar', hasta: { ticks: 2 } }], Number.NaN, 4, 'research'),
  }), () => null);
  assert.equal(citada.recetas[0]!.pasos, undefined);
  assert.notEqual(citada.recetas[0]!.padres, fuente[0]!.padres);
  assert.deepEqual(citada.recetas[0]!.padres, [9, 8]);
  fuente[0]!.padres.push(1);
  assert.deepEqual(citada.recetas[0]!.padres, [9, 8]);
  assert.equal(citada.proceso?.pasos[0]!.texto, 'Mojar durante 2 ticks');
  assert.equal('x' in citada.proceso!, false);
  assert.equal(citada.proceso?.y, 4);
  assert.equal(citada.proceso?.paso, 0);
  assert.equal(citada.proceso?.total, 1);
  assert.equal(citada.proceso?.desde, 6);
  assert.equal(citada.proceso?.tipo, 'research');
  assert.equal(citada.proceso?.receta, 4);
  assert.deepEqual(Object.keys(citada.proceso!).sort(), ['desde', 'paso', 'pasos', 'receta', 'tipo', 'total', 'y']);

  const conPasos = resumenTecnica(tecnica({ recetas: [receta(4, 3)] }), leer);
  assert.equal(lecturas, 1);
  assert.equal(conPasos.recetas[0]!.pasos?.[0]!.op, 'unir');
  assert.equal(conPasos.recetas[0]!.pasos?.[0]!.texto, 'Unir 1,5 kg del insumo nº 2');
  const vacios = resumenTecnica(tecnica({ recetas: [receta(4, 3)] }), () => []);
  assert.deepEqual(vacios.recetas[0]!.pasos, []);
  const sinLector = resumenTecnica(tecnica({ recetas: [receta(4, 3)] }));
  assert.equal('pasos' in sinLector.recetas[0]!, false);

  const extremo = resumenTecnica(tecnica({
    recetas: [],
    proceso: procesoDe([], -0, Number.POSITIVE_INFINITY),
  }));
  assert.equal(Object.is(extremo.proceso?.x, -0), true);
  assert.equal('y' in extremo.proceso!, false);

  const viva = tecnica({
    recetas: [receta(4, 8, 1, [1])],
    intentos: 2,
    proceso: procesoDe([{ op: 'romper', forma: { filo: 0.5, hueco: 0, largo: 0, ancho: 0, grueso: 0 } }], 1, 2),
  });
  let llamadas = 0;
  const leerUna = (id: number): readonly PasoTecnico[] | null => {
    llamadas += 1;
    assert.equal(id, 4);
    return [{ op: 'calentar', hasta: { T: 300, ticks: 0 } }];
  };
  const primera = tecnicaVisible(viva, leerUna);
  const segunda = tecnicaVisible(viva, () => {
    llamadas += 10;
    return null;
  });
  assert.equal(segunda, primera);
  assert.equal(llamadas, 1);
  assert.equal(primera.recetas[0]!.pasos?.[0]!.texto, 'Calentar hasta 300 K, durante 0 ticks');
  assert.equal(primera.proceso?.x, 1);
  primera.intentos = 999;
  assert.equal(tecnicaVisible(viva).intentos, 999);
  viva.proceso!.proceso.x = 9;
  assert.equal(tecnicaVisible(viva).proceso?.x, 1);
  viva.intentos = 3;
  const renovada = tecnicaVisible(viva, leerUna);
  assert.notEqual(renovada, primera);
  assert.equal(renovada.proceso?.x, 9);
  assert.equal(renovada.intentos, 3);
  assert.equal(llamadas, 2);
  const gemela = tecnica({ recetas: [receta(4, 8, 1, [1])], intentos: 3, proceso: viva.proceso });
  tecnicaVisible(gemela, leerUna);
  assert.equal(llamadas, 3);

  const explosiva = tecnica({ recetas: [receta(1, 1)] });
  assert.throws(() => tecnicaVisible(explosiva, () => { throw new Error('lectura'); }), exige('lectura'));
  let trasError = 0;
  const leerTrasError = (): readonly PasoTecnico[] | null => {
    trasError += 1;
    return null;
  };
  tecnicaVisible(explosiva, leerTrasError);
  tecnicaVisible(explosiva, leerTrasError);
  assert.equal(trasError, 1);
  assert.equal(resumenTecnica(explosiva, leerTrasError).recetas.length, 1);
  assert.equal(trasError, 2);
});

test('un tramo columnar largo se aplica igual que la lista de teselas', () => {
  const n = 1500;
  const baseTiles: Tile[] = new Array(n);
  for (let i = 0; i < n; i++) baseTiles[i] = tesela(i % 200, Math.floor(i / 200), { moisture: (i % 8) / 4, food: i % 11 === 0 ? 0.25 : 0 });
  const previa = vista({ tick: 10, tiles: baseTiles, people: [persona('s', 1, 1)] });
  const marco = decodificarTeselasBase({ ...previa, tiles: [], tilesCol: encodeTilesCol(baseTiles) });
  assert.deepEqual(marco.tiles, baseTiles);
  const cambios: Tile[] = [tesela(0, 0, { moisture: 1, biome: 'ocean' }), tesela(199, 7, { terrain: 'shelter', moisture: 0.5 })];
  const bajas = ['3,0', '4,0'];
  const porColumna = applyClientTapeDelta(marco, deltaDe(11, { tilesPatchCol: encodeTilesCol(cambios), removedTiles: bajas })).frame;
  const porLista = applyClientTapeDelta(marco, deltaDe(11, { tilesPatch: cambios, removedTiles: bajas })).frame;
  assert.deepEqual(porColumna.tiles, porLista.tiles);
  assert.equal(porColumna.tiles.length, n - 1);
  assert.equal(porColumna.tiles.find(t => t.x === 0 && t.y === 0)?.biome, 'ocean');
  assert.equal(porColumna.tiles.some(t => t.x === 3 && t.y === 0), false);
  assert.equal(porColumna.people[0]!.id, 's');
  assert.equal(marco.tiles.length, n);
  const cable = porCable(deltaDe(11, { tilesPatchCol: encodeTilesCol(cambios), removedTiles: bajas }));
  assert.deepEqual(applyClientTapeDelta(marco, cable).frame.tiles, porLista.tiles);
});
