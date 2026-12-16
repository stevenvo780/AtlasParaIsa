/**
 * Vida del mundo: genoma diploide, diversidad de conducta, linaje, censo y proyección.
 * Cada caso es determinista (semilla fija, un paso h = 1, sin Math.random).
 */
import assert from 'node:assert/strict';
import test, { describe } from 'node:test';
import type { ChemicalFormulaView, CompoundLot, ElementVector, MaterialProperties } from '../src/shared/chemistry.js';
import type { LegacyRecord } from '../src/shared/demography.js';
import type { SustanciaVista } from '../src/shared/materia.js';
import type { ReaccionObservada } from '../src/shared/reaccion-observada.js';
import type { ChronicleEvent, CommunityView, Tile, WorldView } from '../src/shared/types.js';
import type { Animal } from '../src/world/animals.js';
import { demographicTraits, initialDemography } from '../src/world/demography.js';
import {
  CONDUCTA_DIMENSIONS, indiceDiversidad, parcialDiversidad, reducirDiversidad, vectorConducta,
} from '../src/world/diversidad.js';
import {
  ALLELE_COUNT, DEFAULT_MUTATION_RATE, GENE_COUNT, assertGenome, escuchaDe, expressGenome, founderGenome,
  inheritGenome, localRandom, type Genome,
} from '../src/world/genetics.js';
import { createWorld, type Person, type World } from '../src/world/index.js';
import {
  RECENT_LEGACY_COUNT, advancePopulation, assertLegacyRecord, assertPopulation, completarLegadoDePlanos,
  genealogiaValida, pruneBonds, referencedLegacy, retainLegacy,
} from '../src/world/lineage.js';
import { MAX_REACCIONES } from '../src/world/materia/reaccion-observada.js';
import { Rol } from '../src/world/materia/tipos.js';
import { desenlazarCtx, enlazarCtx, type CtxLey } from '../src/world/motor/acceso.js';
import {
  VIEW_EVENTS, VIEW_MEMORIES, aplicarVistasV23, capturarVistasV23, conservarVistasV23, enriquecerReaccion,
  personDetail, projectChemistry, projectPaving, projectTile, projectTileWithoutPosition, projectWorld,
  proyectarAnimalV23, proyectarMundoV23, proyectarPersonaV23, type VistasV23Corte,
} from '../src/world/proyeccion.js';
import { PAGE_CELLS, PAGE_SIDE } from '../src/world/soa/region.js';
import { bindWorldContext } from '../src/world/spatial.js';
import {
  TOTAL_KEYS, TOTALS_CAP, censoFauna, count, distanciaMediaAgua, emptyTotals, estadisticasFotograma,
  fraccionCeldasConComida, saturateTotal, worldStatistics, type EstadisticasCaras,
} from '../src/world/statistics.js';
import type { Chunk } from '../src/world/terrain.js';

const SEMILLA = 20261216;
/** Un paso de herencia, de censo o de demografía (h = 1). */
const PASO = 1;
const GENERACIONES = 3000;
const RASGOS = { curiosity: 0.42, sociability: 0.51, industriousness: 0.33, care: 0.64, resilience: 0.58 };
const CERO = { conducta: 0, oficios: 0, total: 0 };
const VECTOR: ElementVector = { C: 0.5, Si: 0.1, Ca: 0.1, Fe: 0.1, S: 0.1, H: 0.1 };
const PROPS: MaterialProperties = {
  hardness: 0.2, toughness: 0.3, seal: 0.4, insulation: 0.5, fuelPower: 0.6, colorHex: '#345678',
};

const MUNDO = createWorld(SEMILLA);

function cerrar(genome: Genome): void {
  genome.learningRate = 0.04 + ((genome.alleles[10]! + genome.alleles[11]!) / 2) * 0.16;
  genome.cooperation = (genome.alleles[12]! + genome.alleles[13]!) / 2;
}

function genomaCon(id: string, escribir: (alleles: number[]) => void): Genome {
  const genome = founderGenome(SEMILLA, id, RASGOS, 0);
  escribir(genome.alleles);
  cerrar(genome);
  assertGenome(genome);
  return genome;
}

function alelosEsperados(
  seed: number, childId: string, parents: { id: string; genome: Genome }[], mutationRate: number,
): { alleles: number[]; mutations: number } {
  const random = localRandom(seed, `inherit:${childId}`);
  const alleles: number[] = [];
  let mutations = 0;
  for (let gene = 0; gene < GENE_COUNT; gene++) {
    for (const parent of parents) {
      let value = parent.genome.alleles[gene * 2 + Math.floor(random() * 2)]!;
      if (random() < mutationRate) {
        value = Math.max(0, Math.min(1, value + (random() - 0.5) * 0.16));
        mutations += 1;
      }
      alleles.push(value);
    }
  }
  return { alleles, mutations };
}

function norma2(valores: readonly number[]): number {
  let suma = 0;
  for (const valor of valores) suma += valor * valor;
  return Math.sqrt(suma);
}

function personaConducta(actividad: Record<string, number>, habilidades: Record<string, number>, lugar: string): Person {
  const persona = structuredClone(MUNDO.people[2]!);
  persona.activity = actividad;
  persona.skills = habilidades;
  persona.experiences = lugar === '' ? [] : [{ tick: 0, text: 'vio', causeId: 'causa', placeId: lugar }];
  persona.technology = {
    ...persona.technology,
    knownRecipes: [],
    items: [],
    competence: {},
    residue: { wood: 0, stone: 0, water: 0 },
  };
  return persona;
}

function diversidadDe(people: readonly Person[]): { conducta: number; oficios: number; total: number } {
  return indiceDiversidad({ people } as World);
}

function legado(id: string, diedAt: number, causa: LegacyRecord['cause'] = 'dehydration'): LegacyRecord {
  const genome = founderGenome(SEMILLA, id, RASGOS, 0);
  return {
    id, name: `Antecesor ${id}`, role: 'neighbor', generation: 0, parents: [], bornAt: -4800, diedAt,
    cause: causa, genome, traits: demographicTraits(genome), communityId: null,
  };
}

function escena(): World {
  const people = MUNDO.people.slice(0, 4).map((persona) => {
    const copia = structuredClone(persona);
    copia.inventory = 0;
    copia.materials = { wood: 0, stone: 0 };
    copia.hunger = 0.1;
    copia.thirst = 0.1;
    copia.fatigue = 0.1;
    copia.energy = 0.9;
    copia.communityId = null;
    copia.bonds = {};
    copia.demography = initialDemography(0 - copia.bornAt);
    copia.technology = { ...copia.technology, items: [], residue: { wood: 0, stone: 0, water: 0 } };
    return copia;
  });
  return {
    version: 14, seed: SEMILLA, tick: 0, weather: 'clear', tiles: [], people, structures: [],
    shelterBenefitEnabled: false, communities: [], blueprints: [{ inventorId: null }],
    technology: { recipes: [] }, legacy: [], retiredLegacy: [], eventCounter: 0, events: [],
    demographyDynamics: {
      deaths: 0, causes: { starvation: 0, dehydration: 0, exposure: 0, senescence: 0 },
      foodLost: 0, woodLost: 0, stoneLost: 0,
    },
  } as unknown as World;
}

function emitirDe(world: World): (event: Omit<ChronicleEvent, 'id' | 'tick'>) => void {
  return (event) => {
    world.eventCounter += 1;
    world.events.push({ ...event, id: `e${world.eventCounter}`, tick: world.tick });
  };
}

function fatal(persona: Person): void {
  persona.thirst = 1;
  persona.demography = { ...persona.demography, health: 1e-8, vitality: 0.1 };
}

function alinear(world: World, tick: number): void {
  world.tick = tick;
  for (const persona of world.people) persona.demography.age = tick - persona.bornAt;
}

function identidad(id: string, bornAt: number, generation: number, diedAt?: number): {
  id: string; bornAt: number; genome: Genome; diedAt?: number;
} {
  const genome = founderGenome(SEMILLA, id, RASGOS, 0);
  genome.generation = generation;
  return diedAt === undefined ? { id, bornAt, genome } : { id, bornAt, genome, diedAt };
}

function tesela(parcial: Pick<Tile, 'x' | 'y' | 'terrain' | 'food'> & Partial<Tile>): Tile {
  return { moisture: 0.4, vegetation: 0.2, ...parcial };
}

function chunkFauna(key: string, fauna: number): Chunk {
  return {
    key, cx: 0, cy: 0, tiles: [], discovered: true, places: [], lastTick: 0,
    animals: Array.from({ length: fauna }, () => ({ id: `${key}-${fauna}` })),
  } as unknown as Chunk;
}

function formula(id: string, operator: ChemicalFormulaView['operator'], tier: 0 | 1 | 2): ChemicalFormulaView {
  return {
    id, signature: id, name: id, composition: { ...VECTOR }, phase: 'raw', temperatureTier: tier, operator,
    discoveredAt: 0, discovererId: null, uses: 1, properties: { ...PROPS },
  };
}

function lote(id: string): CompoundLot {
  return { id, formulaId: 'f', composition: { ...VECTOR }, phase: 'raw', mass: 1, properties: { ...PROPS } };
}

function animalMinimo(): Animal {
  return {
    id: 'animal-liebre', species: 'hare', x: 4, y: 5, action: 'graze', reason: 'come',
    hunger: 0.2, thirst: 0.1, energy: 0.8, fatigue: 0.1, health: 0.9, generation: 0, parents: [],
    genes: { speed: 0.4, perception: 0.5, metabolism: 0.6, carnivory: 0.1, waterEfficiency: 0.7, camouflage: 0.3 },
    age: 12, bornAt: -12, lastBirth: -12, lastBirthAge: 0, lastDecision: 0, lastMove: 0,
    target: { x: 4, y: 5 }, memory: [], work: 0, preyId: null,
  };
}

function leyMinima(
  mundo: World,
  terreno: { paginaX?: Int32Array; paginaY?: Int32Array } = { paginaX: Int32Array.of(0, 1), paginaY: Int32Array.of(0, 2) },
): CtxLey {
  return { mundo, tick: mundo.tick, params: { v23: { materia: false } }, terreno } as unknown as CtxLey;
}

function reaccion(tick: number, loteId: number, veces = 1): ReaccionObservada {
  return { tick, veces, a: loteId, b: 0, nivel: 1, lote: loteId };
}

describe('genetics', () => {
  test('localRandom repite la sucesión y la mantiene en [0, 1)', () => {
    const primera = localRandom(SEMILLA, 'genoma');
    const segunda = localRandom(SEMILLA, 'genoma');
    const otraSal = localRandom(SEMILLA, 'otra');
    const valores: number[] = [];
    const repeticion: number[] = [];
    const distinta: number[] = [];
    for (let i = 0; i < 8; i++) {
      valores.push(primera());
      repeticion.push(segunda());
      distinta.push(otraSal());
    }
    assert.deepEqual(valores, repeticion);
    assert.notDeepEqual(valores, distinta);
    for (const valor of valores) assert.ok(valor >= 0 && valor < 1);
    assert.deepEqual(
      [localRandom(-1, 'sal')(), localRandom(-1, 'sal')()],
      [localRandom(0xffffffff, 'sal')(), localRandom(0xffffffff, 'sal')()],
    );
  });

  test('el fundador es diploide, homocigoto y expresa la media de cada locus', () => {
    const fundador = founderGenome(SEMILLA, 'fundador', RASGOS, 0);
    const cooperacion = 0.2 + localRandom(SEMILLA, 'genome:fundador')() * 0.65;
    const escucha = 0.2 + localRandom(SEMILLA, 'escucha:fundador')() * 0.6;
    assert.equal(fundador.alleles.length, ALLELE_COUNT);
    assert.equal(ALLELE_COUNT, GENE_COUNT * 2);
    assert.equal(fundador.generation, 0);
    assert.deepEqual(fundador.parents, []);
    assert.equal(fundador.mutations, 0);
    for (let gene = 0; gene < GENE_COUNT; gene++) {
      assert.equal(fundador.alleles[gene * 2], fundador.alleles[gene * 2 + 1]);
    }
    assert.deepEqual(expressGenome(fundador), RASGOS);
    assert.equal(fundador.learningRate, 0.04 + 0.5 * 0.16);
    assert.equal(fundador.cooperation, cooperacion);
    assert.equal(fundador.alleles[12], cooperacion);
    assert.equal(escuchaDe(fundador), escucha);
    assert.equal(fundador.alleles[14], escucha);
    assertGenome(fundador);
  });

  test('la herencia toma un alelo de cada progenitor y conserva la longitud', () => {
    const madre = genomaCon('madre', (alleles) => {
      for (let gene = 0; gene < GENE_COUNT; gene++) alleles[gene * 2] = alleles[gene * 2 + 1] = (gene + 1) / 20;
    });
    const padre = genomaCon('padre', (alleles) => {
      for (let gene = 0; gene < GENE_COUNT; gene++) alleles[gene * 2] = alleles[gene * 2 + 1] = (gene + 1) / 40;
    });
    const progenitores = [{ id: 'madre', genome: madre }, { id: 'padre', genome: padre }];
    const copiaMadre = madre.alleles.slice();
    const hijo = inheritGenome(SEMILLA, 'hijo', progenitores, 0);
    const esperado = alelosEsperados(SEMILLA, 'hijo', progenitores, 0);
    assert.deepEqual(hijo.alleles, esperado.alleles);
    assert.equal(hijo.mutations, 0);
    assert.equal(hijo.alleles.length, ALLELE_COUNT);
    assert.equal(hijo.generation, PASO);
    assert.deepEqual(hijo.parents, ['madre', 'padre']);
    for (let gene = 0; gene < GENE_COUNT; gene++) {
      assert.equal(hijo.alleles[gene * 2], madre.alleles[gene * 2]);
      assert.equal(hijo.alleles[gene * 2 + 1], padre.alleles[gene * 2]);
    }
    assert.equal(hijo.learningRate, 0.04 + ((hijo.alleles[10]! + hijo.alleles[11]!) / 2) * 0.16);
    assert.equal(hijo.cooperation, (hijo.alleles[12]! + hijo.alleles[13]!) / 2);
    assert.deepEqual(expressGenome(hijo).curiosity, (hijo.alleles[0]! + hijo.alleles[1]!) / 2);
    assert.deepEqual(madre.alleles, copiaMadre);
    assert.notEqual(hijo.alleles, madre.alleles);
    assertGenome(hijo);
  });

  test('en heterocigosis cada alelo parental aparece y la mutación por defecto coincide con el LCG', () => {
    const madre = genomaCon('het-m', (alleles) => {
      for (let i = 0; i < ALLELE_COUNT; i++) alleles[i] = i % 2 === 0 ? 0.2 : 0.8;
    });
    const padre = genomaCon('het-p', (alleles) => {
      for (let i = 0; i < ALLELE_COUNT; i++) alleles[i] = i % 2 === 0 ? 0.3 : 0.7;
    });
    const progenitores = [{ id: 'het-m', genome: madre }, { id: 'het-p', genome: padre }];
    const vistosMadre = Array.from({ length: GENE_COUNT }, () => new Set<number>());
    const vistosPadre = Array.from({ length: GENE_COUNT }, () => new Set<number>());
    for (let n = 0; n < 64; n++) {
      const id = `c${n}`;
      const hijo = inheritGenome(SEMILLA + n, id, progenitores, 0);
      assert.deepEqual(hijo.alleles, alelosEsperados(SEMILLA + n, id, progenitores, 0).alleles);
      for (let gene = 0; gene < GENE_COUNT; gene++) {
        vistosMadre[gene]!.add(hijo.alleles[gene * 2]!);
        vistosPadre[gene]!.add(hijo.alleles[gene * 2 + 1]!);
      }
    }
    for (let gene = 0; gene < GENE_COUNT; gene++) {
      assert.deepEqual([...vistosMadre[gene]!].sort(), [0.2, 0.8]);
      assert.deepEqual([...vistosPadre[gene]!].sort(), [0.3, 0.7]);
    }
    const id = 'mut';
    const mutado = inheritGenome(SEMILLA, id, progenitores, DEFAULT_MUTATION_RATE);
    const esperado = alelosEsperados(SEMILLA, id, progenitores, DEFAULT_MUTATION_RATE);
    assert.deepEqual(mutado.alleles, esperado.alleles);
    assert.equal(mutado.mutations, esperado.mutations);
    assertGenome(mutado);
  });

  test('miles de generaciones con mutación segura siguen en [0, 1] y son repetibles', () => {
    const inicialA = founderGenome(SEMILLA, 'a0', RASGOS, 0);
    const inicialB = founderGenome(SEMILLA + 1, 'b0', RASGOS, 0);
    let idA1 = 'a0';
    let idB1 = 'b0';
    let genA1 = inicialA;
    let genB1 = inicialB;
    let idA2 = 'a0';
    let idB2 = 'b0';
    let genA2 = structuredClone(inicialA);
    let genB2 = structuredClone(inicialB);
    for (let g = 1; g <= GENERACIONES; g++) {
      const id = `h${g}`;
      const marca = genA1.alleles[0];
      const hijo = inheritGenome(SEMILLA + g, id, [{ id: idA1, genome: genA1 }, { id: idB1, genome: genB1 }], 1);
      const gemelo = inheritGenome(SEMILLA + g, id, [{ id: idA2, genome: genA2 }, { id: idB2, genome: genB2 }], 1);
      assert.deepEqual(hijo, gemelo);
      assert.equal(genA1.alleles[0], marca);
      assert.equal(hijo.alleles.length, ALLELE_COUNT);
      assert.equal(hijo.generation, g);
      assert.equal(hijo.mutations, ALLELE_COUNT);
      assert.deepEqual(hijo.parents, [idA1, idB1]);
      for (const alelo of hijo.alleles) assert.ok(Number.isFinite(alelo) && alelo >= 0 && alelo <= 1);
      assert.equal(expressGenome(hijo).resilience, (hijo.alleles[8]! + hijo.alleles[9]!) / 2);
      assert.equal(escuchaDe(hijo), (hijo.alleles[14]! + hijo.alleles[15]!) / 2);
      assertGenome(hijo);
      idB1 = idA1;
      genB1 = genA1;
      idA1 = id;
      genA1 = hijo;
      idB2 = idA2;
      genB2 = genA2;
      idA2 = id;
      genA2 = gemelo;
    }
    assert.equal(genA1.generation, GENERACIONES);
  });

  test('rechaza progenitores inválidos, tasa fuera de rango y genomas rotos', () => {
    const madre = founderGenome(SEMILLA, 'm', RASGOS, 0);
    const padre = founderGenome(SEMILLA, 'p', RASGOS, 0);
    const par = [{ id: 'm', genome: madre }, { id: 'p', genome: padre }];
    assert.throws(() => inheritGenome(SEMILLA, 'h', [par[0]!, { id: 'm', genome: padre }]), /Herencia requiere/);
    assert.throws(() => inheritGenome(SEMILLA, 'h', [par[0]!]), /Herencia requiere/);
    assert.throws(() => inheritGenome(SEMILLA, 'h', par, 1 + PASO), /Herencia requiere/);
    assert.throws(() => inheritGenome(SEMILLA, 'h', par, Number.NaN), /Herencia requiere/);
    const corto = founderGenome(SEMILLA, 'corto', RASGOS, 0);
    corto.alleles = corto.alleles.slice(0, (GENE_COUNT - 1) * 2);
    assert.throws(() => assertGenome(corto), /no migra/);
    const nan = founderGenome(SEMILLA, 'nan', RASGOS, 0);
    nan.alleles[3] = Number.NaN;
    assert.throws(() => assertGenome(nan), /inválido/);
    const infinito = founderGenome(SEMILLA, 'inf', RASGOS, 0);
    infinito.alleles[4] = Number.POSITIVE_INFINITY;
    assert.throws(() => assertGenome(infinito), /inválido/);
    const genealogia = founderGenome(SEMILLA, 'gen', RASGOS, 0);
    genealogia.generation = 0;
    genealogia.parents = ['a', 'b'];
    assert.throws(() => assertGenome(genealogia), /inválida/);
  });
});

describe('diversidad', () => {
  test('el vector tiene dimensión fija, norma 1 si hay conducta y no depende del mundo', () => {
    const persona = personaConducta({ hunt: 4, rest: 4 }, { hunt: 0.5 }, 'rio');
    const actividad = structuredClone(persona.activity);
    const vector = vectorConducta(persona, {} as World);
    assert.equal(vector.length, CONDUCTA_DIMENSIONS);
    assert.deepEqual(vector, vectorConducta(persona, MUNDO));
    assert.deepEqual(persona.activity, actividad);
    for (const valor of vector) assert.ok(Number.isFinite(valor) && valor >= 0);
    assert.ok(Math.abs(norma2(vector) - 1) < 1e-12);
    const vacia = vectorConducta(personaConducta({}, {}, ''), {} as World);
    assert.equal(vacia.length, CONDUCTA_DIMENSIONS);
    assert.ok(vacia.every((valor) => valor === 0));
  });

  test('población homogénea vale 0, la diversa es positiva y 0 o 1 persona es el borde', () => {
    const igualA = personaConducta({ hunt: 6 }, { hunt: 0.4 }, '');
    const igualB = personaConducta({ hunt: 6 }, { hunt: 0.4 }, '');
    assert.deepEqual(diversidadDe([igualA, igualB]), CERO);
    assert.deepEqual(diversidadDe([]), CERO);
    assert.deepEqual(diversidadDe([igualA]), CERO);
    assert.deepEqual(reducirDiversidad([]), CERO);
    assert.deepEqual(reducirDiversidad([parcialDiversidad([])]), CERO);
    assert.deepEqual(reducirDiversidad([parcialDiversidad([igualA])]), CERO);
    const diversa = diversidadDe([
      personaConducta({ hunt: 8 }, { hunt: 0.9 }, 'rio'),
      personaConducta({ farm: 8 }, { farm: 0.8 }, 'huerta'),
    ]);
    assert.ok(diversa.conducta > 0 && diversa.conducta <= 1);
    assert.ok(diversa.oficios > 0 && diversa.oficios <= 1);
    assert.equal(diversa.total, (diversa.conducta + diversa.oficios) / 2);
  });

  test('reducirDiversidad es asociativa entre particiones y coincide con el índice', () => {
    const gente = [
      personaConducta({ hunt: 8 }, { hunt: 0.9 }, 'rio'),
      personaConducta({ farm: 8 }, { farm: 0.8 }, 'huerta'),
      personaConducta({ gather: 5, forage: 3 }, { gather: 0.4 }, 'bosque'),
      personaConducta({ build: 6, repair: 2 }, { hunt: 0.1 }, 'casa'),
    ];
    const completo = parcialDiversidad(gente);
    const directo = reducirDiversidad([completo]);
    assert.deepEqual(directo, diversidadDe(gente));
    const cortes = [
      [gente.slice(0, 2), gente.slice(2)],
      [gente.slice(0, 1), gente.slice(1)],
      [gente.slice(0, 3), gente.slice(3)],
      [gente.slice(0, 1), gente.slice(1, 2), gente.slice(2)],
      [gente.slice(0, 2), [], gente.slice(2)],
    ];
    for (const partes of cortes) {
      assert.deepEqual(reducirDiversidad(partes.map((parte) => parcialDiversidad(parte))), directo);
    }
  });
});

describe('lineage', () => {
  test('assertLegacyRecord acepta el registro y rechaza ciclos, futuro y rasgos incoherentes', () => {
    const valido = legado('muerto-4', 4);
    assert.doesNotThrow(() => assertLegacyRecord(valido, 4));
    const hijo = structuredClone(valido);
    hijo.generation = 1;
    hijo.parents = ['padre-a', 'madre-b'];
    hijo.genome = { ...hijo.genome, generation: 1, parents: ['padre-a', 'madre-b'] };
    assert.doesNotThrow(() => assertLegacyRecord(hijo, 4));
    const casos: ((record: LegacyRecord) => void)[] = [
      (record) => { record.diedAt = 6; },
      (record) => { record.id = 'id con espacio'; },
      (record) => { record.genome.alleles[8] = Number.NaN; },
      (record) => { record.traits.foodDemand += 0.01; },
      (record) => { record.parents = [record.id, 'madre-b']; record.generation = 1; record.genome.generation = 1; record.genome.parents = [record.id, 'madre-b']; },
      (record) => { record.parents = ['padre-a', 'padre-a']; record.generation = 1; record.genome.generation = 1; record.genome.parents = ['padre-a', 'padre-a']; },
      (record) => { record.cause = 'senescence'; },
      (record) => { (record as unknown as Record<string, unknown>).extra = true; },
    ];
    for (const cambiar of casos) {
      const corrupto = structuredClone(valido);
      cambiar(corrupto);
      assert.throws(() => assertLegacyRecord(corrupto, 5));
    }
    assert.throws(() => assertLegacyRecord(valido, -1));
  });

  test('genealogiaValida exige un ancestro anterior y generación exactamente mayor en un paso', () => {
    const hijo = identidad('nacido-3', 100, 2);
    const gestante = identidad('madre', 40, 1);
    const otro = identidad('padre', 50, 1, 100);
    assert.equal(genealogiaValida(hijo, [], true), true);
    assert.equal(genealogiaValida(hijo, [gestante, otro], true), true);
    assert.equal(genealogiaValida(hijo, [gestante, identidad('padre', 50, 1, 99)], true), true);
    assert.equal(genealogiaValida(hijo, [identidad('madre', 40, 1, 99), otro], true), false);
    assert.equal(genealogiaValida(hijo, [gestante, identidad('padre', 50, 1, 99)], false), false);
    assert.equal(genealogiaValida(identidad('hijo', 100, 2), [gestante, identidad('padre', 50, 1, 99)], true), false);
    assert.equal(genealogiaValida(hijo, [identidad('madre', 100, 1), otro], false), false);
    assert.equal(genealogiaValida(hijo, [hijo, otro], false), false);
    assert.equal(genealogiaValida(hijo, [identidad('madre', 40, 2), otro], false), false);
    assert.equal(genealogiaValida(identidad('hijo', 100, 3), [identidad('madre', 10, 0), identidad('padre', 20, 1)], false), false);
    assert.equal(genealogiaValida(identidad('hijo', 100, 2), [identidad('madre', 10, 0), identidad('padre', 20, 1)], false), true);
    assert.equal(genealogiaValida(hijo, [undefined], false), false);
  });

  test('referencedLegacy conserva muertos citados y suelta a los vivos', () => {
    const vivo = structuredClone(MUNDO.people[0]!);
    const hijo = structuredClone(MUNDO.people[2]!);
    hijo.genome = { ...hijo.genome, generation: 1, parents: ['muerto-a', vivo.id] };
    hijo.gestacion = { otroId: 'muerto-b' } as NonNullable<Person['gestacion']>;
    const world = {
      people: [vivo, hijo],
      blueprints: [{ inventorId: 'muerto-c' }, { inventorId: null }, { inventorId: vivo.id }],
      technology: { recipes: [{ inventorId: 'muerto-d' }, { inventorId: hijo.id }] },
      legacy: [{ id: 'ajeno' }],
    } as unknown as World;
    assert.deepEqual([...referencedLegacy(world)].sort(), ['muerto-a', 'muerto-b', 'muerto-c', 'muerto-d']);
  });

  test('retainLegacy guarda citados y las fichas recientes sin tocar la cola', () => {
    const world = escena();
    alinear(world, 2000);
    const records = Array.from({ length: 40 }, (_, index) => legado(`d${String(index).padStart(3, '0')}`, index + 1));
    world.legacy = [...records];
    world.retiredLegacy = [...records];
    world.demographyDynamics.deaths = 40;
    world.demographyDynamics.causes.dehydration = 40;
    const hijo = world.people[2]!;
    hijo.genome = { ...hijo.genome, generation: 1, parents: ['d000', 'd001'] };
    world.blueprints = [{ inventorId: 'd002' }] as unknown as World['blueprints'];
    world.technology = { recipes: [{ inventorId: 'd003' }] } as unknown as World['technology'];
    const cola = world.retiredLegacy;
    const citada = referencedLegacy(world);
    retainLegacy(world);
    assert.equal(citada.size, 4);
    assert.equal(world.legacy.length, citada.size + RECENT_LEGACY_COUNT);
    for (const id of citada) assert.ok(world.legacy.some((record) => record.id === id));
    for (const record of records.slice(-RECENT_LEGACY_COUNT)) assert.ok(world.legacy.includes(record));
    assert.equal(world.retiredLegacy, cola);
    assert.equal(world.retiredLegacy.length, 40);
    const unaVez = [...world.legacy];
    retainLegacy(world);
    assert.deepEqual(world.legacy, unaVez);
    assertPopulation(world);
    const repetido = structuredClone(records[0]!);
    world.legacy = [records[0]!, repetido];
    assert.throws(() => retainLegacy(world));
  });

  test('completarLegadoDePlanos reincorpora al inventor citado y no altera la cola', () => {
    const world = escena();
    const inventor = legado('inventor', 0);
    const cola = [inventor];
    world.retiredLegacy = cola;
    world.blueprints = [{ inventorId: 'inventor' }, { inventorId: world.people[0]!.id }] as unknown as World['blueprints'];
    world.version = 4;
    completarLegadoDePlanos(world);
    assert.equal(world.legacy.length, 0);
    world.version = 14;
    completarLegadoDePlanos(world);
    assert.deepEqual(world.legacy, [inventor]);
    assert.equal(world.retiredLegacy, cola);
    completarLegadoDePlanos(world);
    assert.equal(world.legacy.length, 1);
    world.blueprints = [{ inventorId: 'archivo' }] as unknown as World['blueprints'];
    const archivado = legado('archivo', 0);
    bindWorldContext(world, { loadLegacy: (id) => (id === 'archivo' ? archivado : null) });
    completarLegadoDePlanos(world);
    assert.equal(world.legacy[1], archivado);
    assert.equal(world.retiredLegacy.length, 1);
    world.blueprints = [{ inventorId: 'ajeno' }] as unknown as World['blueprints'];
    bindWorldContext(world, { loadLegacy: () => legado('otro', 0) });
    assert.throws(() => completarLegadoDePlanos(world));
    assert.equal(world.legacy.length, 2);
  });

  test('assertPopulation cierra vivos, archivo y causas', () => {
    const world = escena();
    assert.doesNotThrow(() => assertPopulation(world));
    const persona = world.people[0]!;
    const edad = persona.demography.age;
    persona.demography.age = edad + PASO;
    assert.throws(() => assertPopulation(world));
    persona.demography.age = edad;
    persona.demography.health = 0;
    assert.throws(() => assertPopulation(world));
    persona.demography.health = 1;
    const record = legado('muerto-x', 0);
    assertLegacyRecord(record, world.tick);
    world.legacy.push(record);
    assert.throws(() => assertPopulation(world));
    world.demographyDynamics.deaths = 1;
    world.demographyDynamics.causes.dehydration = 1;
    assert.doesNotThrow(() => assertPopulation(world));
    world.legacy.push(record);
    assert.throws(() => assertPopulation(world));
    world.legacy.pop();
    world.demographyDynamics.foodLost = Number.NaN;
    assert.throws(() => assertPopulation(world));
    world.demographyDynamics.foodLost = 0;
    world.demographyDynamics.causes.starvation = 1;
    assert.throws(() => assertPopulation(world));
  });

  test('pruneBonds quita a los fallecidos y no deja claves huérfanas', () => {
    const quieta = { id: 'quieta', bonds: { vivo: 1 } } as unknown as Person;
    const vinculosQuietos = quieta.bonds;
    const tocada = { id: 'tocada', bonds: { muerto: 0, vivo: 0.5 } } as unknown as Person;
    const llamadas: string[] = [];
    pruneBonds([quieta, tocada], [{ id: 'muerto' }], (persona) => llamadas.push(persona.id));
    assert.deepEqual(llamadas, ['tocada']);
    assert.equal(quieta.bonds, vinculosQuietos);
    assert.deepEqual(tocada.bonds, { vivo: 0.5 });
    assert.equal(Object.hasOwn(tocada.bonds, 'muerto'), false);
    const muchos = Array.from({ length: 20 }, (_, index) => ({ id: `m${index}` }));
    const superviviente = { id: 's', bonds: { m0: 0.2, m19: 0.4, queda: 0.8 } } as unknown as Person;
    pruneBonds([superviviente], muchos);
    assert.deepEqual(superviviente.bonds, { queda: 0.8 });
    for (const id of Object.keys(superviviente.bonds)) assert.equal(muchos.some((persona) => persona.id === id), false);
    const intacto = { id: 's', bonds: { queda: 0.8 } } as unknown as Person;
    const mismos = intacto.bonds;
    pruneBonds([intacto], []);
    assert.equal(intacto.bonds, mismos);
  });

  test('advancePopulation archiva, poda vínculos y exige liquidar el patrimonio', () => {
    const world = escena();
    const [s, i, vecino, otro] = world.people as [Person, Person, Person, Person];
    i.bonds = { [vecino.id]: 0.7, [s.id]: 0.4 };
    const sola: CommunityView = {
      id: 'sola', name: 'sola', x: 0, y: 0, color: '#abcdef', members: [vecino.id],
      culture: { sharing: 0.5, stewardship: 0.5, openness: 0.5 }, formedAt: 0, cooperation: 0, disputes: 0,
    };
    const mixta: CommunityView = { ...sola, id: 'mixta', name: 'mixta', members: [i.id, vecino.id] };
    world.communities = [sola, mixta];
    i.communityId = 'mixta';
    otro.communityId = 'sola';
    fatal(s);
    fatal(vecino);
    vecino.inventory = 0.2;
    world.tick += PASO;
    const antes = structuredClone(vecino.demography);
    assert.throws(() => advancePopulation(world, { emit: emitirDe(world) }), /liquidación explícita/);
    assert.deepEqual(vecino.demography, antes);
    assert.equal(world.legacy.length, 0);
    assert.ok(world.people.includes(vecino));
    advancePopulation(world, {
      emit: emitirDe(world),
      beforeDeath: (_world, persona) => { persona.inventory = 0; },
    });
    assert.deepEqual(world.people.map((persona) => persona.id), [s.id, i.id, otro.id]);
    assert.equal(s.demography.deathCause, null);
    assert.ok(s.demography.health > 0);
    assert.equal(i.bonds[s.id], 0.4);
    assert.equal(Object.hasOwn(i.bonds, vecino.id), false);
    assert.equal(otro.communityId, null);
    assert.deepEqual(world.communities.map((grupo) => grupo.id), ['mixta']);
    assert.deepEqual(world.communities[0]!.members, [i.id]);
    assert.equal(world.demographyDynamics.deaths, 1);
    assert.equal(world.demographyDynamics.causes.dehydration, 1);
    assert.equal(world.legacy[0], world.retiredLegacy[0]);
    assert.equal(world.legacy[0]!.id, vecino.id);
    const alelo = vecino.genome.alleles[0];
    vecino.genome.alleles[0] = 0.123;
    assert.notEqual(world.legacy[0]!.genome.alleles[0], vecino.genome.alleles[0]);
    vecino.genome.alleles[0] = alelo;
    assertLegacyRecord(world.legacy[0], world.tick);
    assertPopulation(world);
    world.people.push(vecino);
    assert.throws(() => advancePopulation(world, { emit: emitirDe(world) }), /reapareció/);
    assert.ok(world.people.includes(vecino));
    assert.equal(world.legacy.length, 1);
  });
});

describe('statistics', () => {
  test('saturateTotal topa en TOTALS_CAP y deja pasar negativos y NaN', () => {
    assert.equal(saturateTotal(undefined, 3), 3);
    assert.equal(saturateTotal(undefined, 0), 0);
    assert.equal(saturateTotal(TOTALS_CAP - 5, 10), TOTALS_CAP);
    assert.equal(saturateTotal(TOTALS_CAP, 0), TOTALS_CAP);
    assert.equal(saturateTotal(0, TOTALS_CAP + 5), TOTALS_CAP);
    assert.equal(saturateTotal(0, Number.POSITIVE_INFINITY), TOTALS_CAP);
    assert.equal(saturateTotal(5, -2), 3);
    assert.equal(saturateTotal(undefined, -2), -2);
    assert.equal(saturateTotal(-5, 2), -3);
    assert.equal(saturateTotal(0, Number.NEGATIVE_INFINITY), Number.NEGATIVE_INFINITY);
    assert.equal(Number.isNaN(saturateTotal(Number.NaN, 1)), true);
    assert.equal(Number.isNaN(saturateTotal(1, Number.NaN)), true);
  });

  test('emptyTotals y count parten de cero y saturan la clave pedida', () => {
    const primero = emptyTotals();
    const segundo = emptyTotals();
    assert.notEqual(primero, segundo);
    assert.deepEqual(Object.keys(primero), [...TOTAL_KEYS]);
    for (const clave of TOTAL_KEYS) assert.equal(primero[clave], 0);
    primero.births = 3;
    assert.equal(segundo.births, 0);
    const world = { totals: emptyTotals() } as World;
    count(world, 'births');
    count(world, 'births', 4);
    assert.equal(world.totals.births, 5);
    count(world, 'roadsPaved', TOTALS_CAP);
    count(world, 'roadsPaved', 10);
    assert.equal(world.totals.roadsPaved, TOTALS_CAP);
    count(world, 'trade', -2);
    assert.equal(world.totals.trade, -2);
    count(world, 'conflicts', Number.NaN);
    assert.equal(Number.isNaN(world.totals.conflicts), true);
  });

  test('fracción de comida y distancia al agua potable ignoran el mar', () => {
    const tierra = [
      tesela({ x: 0, y: 0, terrain: 'water', food: 1, drinkingWater: 0 }),
      tesela({ x: 1, y: 0, terrain: 'soil', food: 0.2 }),
      tesela({ x: 2, y: 0, terrain: 'soil', food: 0.1 }),
      tesela({ x: 3, y: 0, terrain: 'soil', food: 0.1000001 }),
    ];
    assert.equal(fraccionCeldasConComida(tierra), 2 / 3);
    assert.equal(fraccionCeldasConComida(tierra, 0.5), 0);
    assert.equal(fraccionCeldasConComida([]), 0);
    assert.equal(fraccionCeldasConComida([tesela({ x: 0, y: 0, terrain: 'water', food: 1 })]), 0);
    const linea = [
      tesela({ x: 0, y: 0, terrain: 'soil', food: 0, drinkingWater: 1 }),
      tesela({ x: 1, y: 0, terrain: 'soil', food: 0 }),
      tesela({ x: 2, y: 0, terrain: 'soil', food: 0 }),
      tesela({ x: 0, y: 1, terrain: 'soil', food: 0 }),
    ];
    assert.equal(distanciaMediaAgua(linea), 1);
    assert.equal(distanciaMediaAgua([
      tesela({ x: 0, y: 0, terrain: 'water', food: 0, drinkingWater: 1 }),
      tesela({ x: 1, y: 0, terrain: 'soil', food: 0 }),
    ]), 1);
    assert.equal(distanciaMediaAgua([
      tesela({ x: 0, y: 0, terrain: 'soil', food: 0 }),
      tesela({ x: 1, y: 0, terrain: 'water', food: 0, drinkingWater: 0 }),
    ]), -1);
    assert.equal(distanciaMediaAgua([tesela({ x: 0, y: 0, terrain: 'water', food: 0, drinkingWater: 1 })]), 0);
    assert.equal(distanciaMediaAgua([]), -1);
    assert.equal(distanciaMediaAgua([tesela({ x: 0, y: 0, terrain: 'soil', food: 0, drinkingWater: Number.NaN })]), -1);
  });

  test('worldStatistics y estadisticasFotograma describen el mundo sin mutarlo ni pisar la caché', () => {
    const hambre = MUNDO.people.reduce((suma, persona) => suma + persona.hunger, 0);
    const comida = MUNDO.tiles[0]!.food;
    const stats = worldStatistics(MUNDO);
    const censo = stats.census;
    assert.ok(censo);
    assert.equal(stats.population, MUNDO.people.length);
    assert.equal(censo.neighbors + censo.identities, stats.population);
    assert.equal(censo.identities, censo.protectedCount);
    const etapas = censo.lifeStage;
    assert.equal(etapas.juvenile + etapas.adult + etapas.senescent + etapas.unknown, censo.neighbors);
    assert.equal(stats.meanHunger, hambre / MUNDO.people.length);
    assert.equal(stats.statsTick, MUNDO.tick);
    assert.equal(stats.fraccionCeldasConComida, fraccionCeldasConComida(MUNDO.tiles));
    assert.equal(stats.distanciaMediaAgua, distanciaMediaAgua(MUNDO.tiles));
    assert.ok(Number.isFinite(stats.giniRecursosPorRegion));
    assert.deepEqual(stats.diversidad, indiceDiversidad(MUNDO));
    assert.equal(stats.faunaTotal, (stats.faunaArchivada ?? 0) + MUNDO.animals.length);
    assert.equal(worldStatistics(MUNDO), stats);
    const muestra: EstadisticasCaras = {
      statsTick: 40, giniRecursosPorRegion: 0.125, fraccionCeldasConComida: 0.5, distanciaMediaAgua: 3,
      regionesSinAgua: 2, diversidad: { conducta: 0, oficios: 0, total: 0 },
      actividadPracticada: { conActividad: 0, concentracionMedia: null, reparto: {} },
    };
    const foto = estadisticasFotograma(MUNDO, muestra);
    assert.equal(foto.caras, muestra);
    assert.equal(foto.stats.giniRecursosPorRegion, 0.125);
    assert.equal(foto.stats.fraccionCeldasConComida, 0.5);
    assert.equal(foto.stats.distanciaMediaAgua, 3);
    assert.equal(foto.stats.regionesSinAgua, 2);
    assert.equal(foto.stats.statsTick, 40);
    assert.notEqual(foto.stats, stats);
    assert.equal(worldStatistics(MUNDO), stats);
    const fresca = estadisticasFotograma(MUNDO, null);
    assert.equal(fresca.caras.statsTick, MUNDO.tick);
    assert.equal(fresca.stats.fraccionCeldasConComida, stats.fraccionCeldasConComida);
    assert.equal(fresca.stats.distanciaMediaAgua, stats.distanciaMediaAgua);
    assert.equal(MUNDO.tiles[0]!.food, comida);
    assert.equal(MUNDO.people.reduce((suma, persona) => suma + persona.hunger, 0), hambre);
  });

  test('censoFauna suma archivada y activa de forma exacta', () => {
    const world = {
      tick: 3,
      chunks: { a: { key: 'a' } },
      retiredChunks: [chunkFauna('b', 5), chunkFauna('a', 9), chunkFauna('c', 2)],
      animals: [],
    } as unknown as World;
    const simple = censoFauna(world, 4);
    assert.equal(simple.faunaArchivada, 7);
    assert.equal(simple.faunaTotal, 4 + simple.faunaArchivada!);
    bindWorldContext(world, {
      censoFaunaArchivada: () => ({ total: 10, porChunk: new Map([['a', 4], ['b', 3], ['c', 3]]) }),
    });
    world.retiredChunks = [chunkFauna('b', 3)];
    const durable = censoFauna(world, 4, new Set(['a']));
    assert.equal(durable.faunaArchivada, 6);
    assert.equal(durable.faunaTotal, 10);
    assert.equal(durable.faunaTotal, 4 + durable.faunaArchivada!);
    const worldCiego = { tick: 1, chunks: {}, retiredChunks: [], animals: [] } as unknown as World;
    bindWorldContext(worldCiego, { loadChunk: () => null });
    assert.deepEqual(censoFauna(worldCiego, 4), {});
  });
});

describe('proyeccion', () => {
  test('projectTile redondea, omite ceros y no muta la tesela', () => {
    const origen = tesela({
      x: 3, y: 4, terrain: 'soil', moisture: 0.123456, vegetation: 0.5, food: 0.2, biome: 'forest',
      elevation: 1.2344, wood: 0, stone: 0, feature: 'reeds', growth: 0.2, fertility: 0.3, variety: 0,
      cultivation: 0, traffic: 0.2, paved: 0.0004, drinkingWater: 0, species: 'hare', fauna: 0, life: 0.3336,
    });
    const copia = structuredClone(origen);
    assert.equal(projectPaving(0), undefined);
    assert.equal(projectPaving(undefined), undefined);
    assert.equal(projectPaving(0.0004), Number((0.0004).toPrecision(3)));
    assert.equal(projectPaving(0.4996), 0.4996);
    assert.equal(projectPaving(0.5), 0.5);
    const vista = projectTile(origen);
    const sinPosicion = projectTileWithoutPosition(origen);
    assert.deepEqual(origen, copia);
    assert.equal(vista.x, 3);
    assert.equal(vista.y, 4);
    assert.equal(vista.moisture, 0.123);
    assert.equal(vista.elevation, 1.234);
    assert.equal(vista.life, 0.334);
    assert.equal(vista.species, 'hare');
    assert.equal(vista.paved, Number((0.0004).toPrecision(3)));
    assert.equal('wood' in vista, false);
    assert.equal('stone' in vista, false);
    assert.equal('fauna' in vista, false);
    const { x, y, ...resto } = vista;
    assert.equal(x, origen.x);
    assert.equal(y, origen.y);
    assert.deepEqual(sinPosicion, resto);
    assert.equal('x' in sinPosicion, false);
  });

  test('projectChemistry desprende fórmulas y cuenta lotes sin escribir el mundo', () => {
    const formulas = [formula('calor', 'heat', 2)];
    const persona = { compounds: [lote('a'), lote('b')] } as Person;
    const estructura = { storedCompounds: [lote('c')] } as World['structures'][number];
    const world = {
      people: [persona],
      structures: [estructura, {} as World['structures'][number]],
      chemistry: { formulas, formulaCounter: 1, lotCounter: 0 },
    } as World;
    const vista = projectChemistry(world);
    assert.equal(vista.totalFormulas, 1);
    assert.equal(vista.totalLots, 3);
    assert.equal(vista.maxTemperatureTier, 2);
    assert.equal(vista.byOperator.heat, 1);
    assert.equal(vista.byOperator.grind, 0);
    assert.notEqual(vista.formulas[0], formulas[0]);
    vista.formulas[0]!.composition.C = 9;
    vista.formulas[0]!.properties.hardness = 9;
    assert.equal(formulas[0]!.composition.C, 0.5);
    assert.equal(formulas[0]!.properties.hardness, 0.2);
    assert.equal(persona.compounds![0]!.mass, 1);
  });

  test('projectWorld recorta sucesos y recuerdos y no muta el estado interno', () => {
    const comida = MUNDO.tiles[0]!.food;
    const padres = MUNDO.people[0]!.genome.parents.slice();
    const eventos = MUNDO.events.length;
    const recuerdos = MUNDO.memories.length;
    const vista = projectWorld(MUNDO);
    const otra = projectWorld(MUNDO);
    assert.deepEqual(vista, otra);
    assert.equal(vista.tick, MUNDO.tick);
    assert.equal(vista.people.length, MUNDO.people.length);
    assert.ok(vista.events.length <= VIEW_EVENTS);
    assert.ok(vista.memories.length <= VIEW_MEMORIES);
    assert.equal(vista.events.length, eventos);
    for (const publicada of vista.people) {
      const persona = MUNDO.people.find((candidata) => candidata.id === publicada.id)!;
      assert.equal(publicada.escucha, escuchaDe(persona.genome));
      assert.equal(publicada.specialty, 'Descubriendo sus aptitudes');
      assert.notEqual(publicada.genome!.parents, persona.genome.parents);
    }
    const publicada = vista.people[0]!;
    publicada.genome!.parents.push('fantasma');
    publicada.traits!.curiosity = -1;
    const teselaVista = vista.tiles.find((candidata) => candidata.x === MUNDO.tiles[0]!.x && candidata.y === MUNDO.tiles[0]!.y)!;
    assert.notEqual(teselaVista, MUNDO.tiles[0]);
    teselaVista.food = -1;
    assert.equal(MUNDO.tiles[0]!.food, comida);
    assert.deepEqual(MUNDO.people[0]!.genome.parents, padres);
    assert.equal(MUNDO.events.length, eventos);
    assert.equal(MUNDO.memories.length, recuerdos);
  });

  test('la ventana de la proyección se queda en VIEW_EVENTS y VIEW_MEMORIES', () => {
    const world = createWorld(SEMILLA);
    const base = world.memories[0]!;
    while (world.events.length < VIEW_EVENTS + 5) {
      world.events.push({
        id: `ev-${world.events.length}`, tick: 0, kind: 'memory', actors: [], text: 'nota', cause: 'prueba', source: 'sample',
      });
    }
    while (world.memories.length < VIEW_MEMORIES + 7) {
      world.memories.push({ ...base, id: `mem-${world.memories.length}` });
    }
    const antesEventos = world.events.length;
    const antesRecuerdos = world.memories.length;
    const vista = projectWorld(world);
    assert.equal(vista.events.length, VIEW_EVENTS);
    assert.equal(vista.memories.length, VIEW_MEMORIES);
    assert.equal(vista.events[0]!.id, world.events[antesEventos - VIEW_EVENTS]!.id);
    assert.equal(vista.events.at(-1)!.id, world.events.at(-1)!.id);
    assert.equal(vista.memories[0]!.id, world.memories[antesRecuerdos - VIEW_MEMORIES]!.id);
    assert.equal(world.events.length, antesEventos);
    assert.equal(world.memories.length, antesRecuerdos);
  });

  test('personDetail copia biografía y rechaza una identidad ausente', () => {
    const persona = structuredClone(MUNDO.people[1]!);
    persona.experiences = [{ tick: 2, text: 'el claro', causeId: 'c1', placeId: 'claro' }];
    persona.bonds = { s: 0.123456 };
    persona.technology = { ...persona.technology, knownRecipes: ['receta-1'] };
    const world = { people: [persona] } as World;
    const detalle = personDetail(world, persona.id)!;
    assert.deepEqual(detalle.experiences, [{ tick: 2, text: 'el claro', causeId: 'c1' }]);
    assert.deepEqual(detalle.trust, [{ id: 's', value: 0.123 }]);
    assert.deepEqual(detalle.recipeIds, ['receta-1']);
    detalle.recipeIds.push('intrusa');
    detalle.trust[0]!.value = 0;
    assert.deepEqual(persona.technology.knownRecipes, ['receta-1']);
    assert.equal(persona.bonds.s, 0.123456);
    assert.equal(personDetail(world, 'nadie'), undefined);
    assert.equal(personDetail(world, 'x'.repeat(51)), undefined);
    assert.equal(personDetail(world, 3 as unknown as string), undefined);
  });

  test('las vistas V23 localizan reacciones y no escriben el mundo', () => {
    const persona = structuredClone(MUNDO.people[0]!);
    const hambre = persona.hunger;
    const mundo = { tick: 4, weather: 'rain' as const, tiles: [], structures: [], people: [persona], chunks: {} };
    const ctx = leyMinima(mundo as unknown as World);
    const proyectada = proyectarPersonaV23(ctx, persona);
    assert.deepEqual(proyectada, { cuerpoVisto: undefined, crianza: undefined, tecnicaVista: undefined });
    assert.equal(persona.hunger, hambre);
    const animal = animalMinimo();
    const salud = animal.health;
    assert.deepEqual(proyectarAnimalV23(ctx, animal), { cuerpoVisto: undefined, v23: undefined });
    assert.equal(animal.health, salud);
    const estructuras = mundo.structures;
    const vistaMundo = proyectarMundoV23(ctx, estructuras);
    assert.equal(vistaMundo.tick, 4);
    assert.equal(vistaMundo.weather, 'rain');
    assert.equal(vistaMundo.tiles.length, 0);
    assert.equal(vistaMundo.structures, estructuras);
    assert.equal(mundo.tiles.length, 0);
    const suelta: ReaccionObservada = { tick: 4, veces: 2, a: 1, b: 0, nivel: 1, lote: 7, x: 3, y: 4 };
    assert.equal(enriquecerReaccion(ctx, suelta), suelta);
    const celda = PAGE_CELLS + 17;
    const local: ReaccionObservada = { tick: 4, veces: 1, a: 1, b: 0, nivel: 1, lote: 7, celda, rol: Rol.Suelo };
    const ubicada = enriquecerReaccion(ctx, local);
    assert.notEqual(ubicada, local);
    assert.equal(local.x, undefined);
    assert.equal(ubicada.x, 1 * PAGE_SIDE + (17 % PAGE_SIDE));
    assert.equal(ubicada.y, 2 * PAGE_SIDE + Math.floor(17 / PAGE_SIDE));
    assert.equal(ubicada.alcance, 'lote');
    const aire = enriquecerReaccion(ctx, { ...local, rol: Rol.Aire });
    assert.deepEqual({ x: aire.x, y: aire.y, alcance: aire.alcance }, { x: PAGE_SIDE, y: 2 * PAGE_SIDE, alcance: 'pagina' });
    const sinMapa = leyMinima(mundo as unknown as World, {});
    const sinCelda: ReaccionObservada = { tick: 4, veces: 1, a: 1, b: 0, nivel: 1, lote: 7 };
    assert.equal(enriquecerReaccion(sinMapa, sinCelda), sinCelda);
  });

  test('capturar, conservar y aplicar vistas del corte no mutan personas ni teselas vivas', () => {
    const world = {
      tick: 6,
      chunks: { '1,0': {}, '0,1': {} },
      people: [],
      animals: [],
      tiles: [],
      structures: [],
    } as unknown as World;
    assert.equal(capturarVistasV23(world), undefined);
    const cuerpo = { masa: 60, masaAdulta: 70, reserva: 0.5, agua: 0.5, digestivo: 0, carga: 0, T: 310, principal: 1 };
    const sustancia = { id: 3, clase: 'molecula', atomos: [1], enlaces: [], masa: 18, prop: {} } as unknown as SustanciaVista;
    const reacciones = Array.from({ length: MAX_REACCIONES + 2 }, (_, index) => reaccion(index + 1, index + 1));
    const repetida = reaccion(4, 4, 9);
    const partes: VistasV23Corte[] = [
      {
        tick: world.tick,
        personas: [['s', { cuerpoVisto: cuerpo }]],
        animales: [['animal-liebre', { v23: { miedo: 0.25, linaje: 1 } }]],
        teselas: [['1,2', { mat: [[1, 1]], T: 290, paved: 0.5 }]],
        estructuras: [['st', { piezas: [], water: 0, food: 1, faseObra: { terminada: true, pendientes: [] } }]],
        mundo: {
          lotes: [{ x: 1, y: 2, rol: 'pieza', forma: 0, principal: 1, masa: 1, T: 300 }],
          sustancias: [sustancia],
          aire: { '0,0': { humedadRelativa: 0.2, lluvia: 0, T: 280 } },
          reaccionObservada: reaccion(2, 2),
          reacciones: [reaccion(4, 4, 1)],
          regionesVivas: [],
        },
      },
      {
        tick: world.tick + PASO,
        personas: [['tarde', { crianza: undefined }]],
        animales: [],
        teselas: [],
        estructuras: [],
        mundo: { sustancias: [{ ...sustancia, id: 99 }], reaccionObservada: reaccion(99, 1) },
      },
      {
        tick: world.tick,
        personas: [['i', {}]],
        animales: [],
        teselas: [['1,2', { T: 291 }]],
        estructuras: [],
        mundo: {
          sustancias: [{ ...sustancia, masa: 20 }],
          aire: { '0,0': { humedadRelativa: 0.4, lluvia: 1, T: 285 } },
          reaccionObservada: reaccion(5, 5),
          reacciones,
          regionesVivas: ['no-cuenta'],
        },
      },
    ];
    partes[2]!.mundo.reacciones = [...reacciones, repetida];
    conservarVistasV23(world, []);
    assert.equal(capturarVistasV23(world), undefined);
    conservarVistasV23(world, partes);
    const capturada = capturarVistasV23(world)!;
    assert.deepEqual(capturada.personas.map(([id]) => id), ['s', 'i']);
    assert.deepEqual(capturada.mundo.regionesVivas, ['0,1', '1,0']);
    assert.equal(capturada.mundo.sustancias![0]!.masa, 20);
    assert.equal(capturada.mundo.aire!['0,0']!.lluvia, 1);
    assert.equal(capturada.mundo.reaccionObservada!.tick, 5);
    assert.equal(capturada.mundo.reacciones!.length, MAX_REACCIONES);
    assert.equal(capturada.mundo.reacciones![0]!.tick, MAX_REACCIONES + 2);
    assert.equal(capturada.mundo.reacciones!.find((item) => item.lote === 4)!.veces, 9);
    const personaViva = { id: 's', hunger: 0.2 };
    const worldVivo = { people: [personaViva], tiles: [{ x: 1, y: 2, food: 0.4 }], tick: world.tick } as unknown as World;
    const vista = {
      people: [{ id: 's', name: 'S' }, { id: 'ausente', name: 'Nadie' }],
      animals: [{ id: 'animal-liebre' }],
      tiles: [{ x: 1, y: 2, terrain: 'soil', moisture: 0, vegetation: 0, food: 0.4 }],
      structures: [{ id: 'st', food: 0 }],
    } as unknown as WorldView;
    aplicarVistasV23(world, vista);
    assert.equal(vista.people[0]!.cuerpoVisto!.masa, 60);
    assert.equal(vista.tiles[0]!.T, 291);
    assert.equal(vista.structures![0]!.food, 1);
    assert.deepEqual(vista.regionesVivas, ['0,1', '1,0']);
    vista.people[0]!.cuerpoVisto!.masa = 1;
    const limpia = { people: [{ id: 's' }], animals: [], tiles: [], structures: [] } as unknown as WorldView;
    aplicarVistasV23(world, limpia);
    assert.equal(limpia.people[0]!.cuerpoVisto!.masa, 60);
    assert.equal(personaViva.hunger, 0.2);
    assert.equal(worldVivo.tiles[0]!.food, 0.4);
    world.tick += PASO;
    const ignorada = { people: [{ id: 's', name: 'S' }], tiles: [], animals: [], structures: [] } as unknown as WorldView;
    aplicarVistasV23(world, ignorada);
    assert.equal(ignorada.people[0]!.cuerpoVisto, undefined);
    assert.equal(capturarVistasV23(world)!.tick, world.tick - PASO);
    world.tick -= PASO;
    const ctx = leyMinima(world);
    enlazarCtx(world, ctx);
    try {
      assert.equal(capturarVistasV23(world), undefined);
    } finally {
      desenlazarCtx(world, ctx);
    }
    assert.equal(capturarVistasV23(world)!.tick, world.tick);
  });
});
