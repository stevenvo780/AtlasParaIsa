import assert from 'node:assert/strict';
import test from 'node:test';
import { deserialize, serialize } from 'node:v8';
import { Store } from '../src/server/store.js';
import { escalon } from '../src/shared/interruptores.js';
import type { TechnologyRecipe } from '../src/shared/technology.js';
import { createWorld, stepWorld, type World } from '../src/world/index.js';
import { parseParams, setParams } from '../src/world/params.js';
import { crearMotor } from '../src/world/motor/coordinador.js';
import { unSoloDueno } from '../src/world/motor/contratos.js';
import { baseReunionDe, cabeceraDe, fundir, fundirTecnologia, parteCorteDeConVistas, reunir } from '../src/world/motor/reunir.js';
import {
  assertTechnologyCatalogueState, bindTechnologyCatalogue, enableTechnologyCatalogue, registerTechnologyRecipe, technologyFunctionCount,
} from '../src/world/technology-catalogue.js';
import { assertTechnologyJournal, enableTechnologyJournal } from '../src/world/technology-journal.js';
import { appendTechnologyExecution } from '../src/world/technology-execution.js';
import { defaultTechnologyState, initialTechnologyKnowledge, researchTechnology, type TechnologyActor, type TechnologyHost,
  type TechnologyProgram } from '../src/world/technology.js';
import { PROGRAMA_FILO, proyectoInvestigacion } from './lib/escenas.js';

/**
 * V35 (producción): `reunir` fundía `technology.catalogue` con la regla genérica de `fundir`. El mapa de bits de funciones
 * es una lista de longitud fija sin ids y perdía las palabras que cambiaba un dueño; la diversidad funcional y la
 * generación máxima sumaban diferencias. La instantánea quedaba incoherente y `Store.flushTechnology` la rechazaba.
 */
const SEMILLA = 7;
const programas: TechnologyProgram[] = [
  structuredClone(PROGRAMA_FILO),
  { inputs: [{ source: 'raw', material: 'wood', mass: 1000 }], steps: [{ op: 'weave', intensity: 4 }, { op: 'form', intensity: 2, shape: 'sheet' }] },
];
const lectorVacio = { resolve: () => null, findBySignature: () => null };

/** Dos recetas pagadas con trabajo real por `inventor`, con funciones distintas. */
function recetasPagadas(inventor: string): TechnologyRecipe[] {
  const actor: TechnologyActor = { id: inventor, x: 0, y: 0, energy: 1, fatigue: 0,
    materials: { wood: 10, stone: 10 }, skills: {}, technology: initialTechnologyKnowledge() };
  const host: TechnologyHost = { seed: 731, tick: 0, people: [actor], technology: defaultTechnologyState() };
  for (const programa of programas) {
    actor.technology.project = proyectoInvestigacion(structuredClone(programa), host.tick);
    while (actor.technology.project) { host.tick++; researchTechnology(host, actor); }
  }
  const recetas = host.technology.recipes.map(r => ({ ...structuredClone(r), manufactured: 0, uses: 0, utility: 0 }));
  assert.deepEqual(recetas.map(r => r.novelty), ['both', 'both'], 'cada receta abre una función nueva');
  return recetas;
}

function catalogo(palabras: number[], diversidad: number, generacion: number) {
  return { catalogue: { functions: palabras, totals: { recipes: 0, maxGeneration: generacion, manufactured: 0, uses: 0, utility: 0,
    functionalDiversity: diversidad } } };
}

test('fundirTecnologia une el mapa de bits con OR, cuenta su cardinal y toma la generación máxima', () => {
  const base = catalogo([0b1, 0], 1, 1);
  const dueno0 = catalogo([0b1 | 1 << 5, 0], 2, 2);
  const remoto = catalogo([0b1 | 1 << 5, 1 << 9], 3, 3); // la misma función que el dueño 0 y otra en la palabra 1
  const fundida = fundirTecnologia(base, [dueno0, remoto]) as ReturnType<typeof catalogo>;
  assert.deepEqual(fundida.catalogue.functions, [0b1 | 1 << 5, 1 << 9]);
  assert.equal(fundida.catalogue.totals.functionalDiversity, 3);
  assert.equal(fundida.catalogue.totals.maxGeneration, 3);
  const generica = fundir(base, [dueno0, remoto]) as ReturnType<typeof catalogo>;
  assert.deepEqual([generica.catalogue.functions, generica.catalogue.totals.functionalDiversity, generica.catalogue.totals.maxGeneration],
    [[0b1, 0], 4, 4], 'la regla genérica perdía las palabras, contaba dos veces y sumaba generaciones');
  assert.equal(fundirTecnologia(base, [undefined]), base, 'sin dueños con técnica, la base tal cual');
});

/** Un mundo con catálogo y una receta (la base de la época) y un dueño remoto deserializado de su cabecera. */
function epoca() {
  const mundo = createWorld(SEMILLA);
  enableTechnologyJournal(mundo.technology);
  enableTechnologyCatalogue(mundo.technology);
  bindTechnologyCatalogue(mundo.technology, lectorVacio);
  const [primera, segunda] = recetasPagadas(mundo.people[0]!.id);
  while (mundo.tick < segunda!.tick) stepWorld(mundo);
  registerTechnologyRecipe(mundo, structuredClone(primera!));
  // Como el motor: la cabecera se serializa al abrir la época y no comparte nada con el coordinador.
  const cabecera = deserialize(serialize(cabeceraDe(mundo))) as World;
  const remoto = deserialize(serialize(cabecera)) as World;
  setParams(remoto, parseParams(undefined));
  bindTechnologyCatalogue(remoto.technology, lectorVacio);
  return { mundo, remoto, base: baseReunionDe(cabecera), segunda: segunda! };
}

for (const quien of ['el dueño 0', 'un dueño remoto'] as const) {
  test(`una función nueva en ${quien} reúne un catálogo coherente que el Store guarda`, () => {
    const { mundo, remoto, base, segunda } = epoca();
    registerTechnologyRecipe(quien === 'el dueño 0' ? mundo : { technology: remoto.technology, tick: mundo.tick }, structuredClone(segunda));
    const reunido = reunir(mundo, base, [parteCorteDeConVistas(remoto, false)],
      { uid: mundo.siguienteUid ?? 1, suceso: 0, comunidad: mundo.communityCounter, estructura: mundo.structureCounter, nonce: 0 }, false, false);
    const catalogo = reunido.technology.catalogue!;
    assert.equal(reunido.technology.recipeCounter, 2);
    assert.equal(catalogo.totals.functionalDiversity, 2);
    assert.equal(technologyFunctionCount(catalogo.functions), 2);
    assert.doesNotThrow(() => assertTechnologyCatalogueState(reunido));
    // Con la regla genérica, la misma reunión era la que rechazaba el Store.
    const generica = { ...reunido, technology: fundir(base.technology, [mundo.technology, remoto.technology]) as World['technology'] };
    assert.throws(() => assertTechnologyCatalogueState(generica), /aggregate counters/);
    const store = new Store(':memory:');
    try { assert.doesNotThrow(() => store.save(reunido)); }
    finally { store.close(); }
  });
}

test('h = 2: una función nueva del dueño 0 a mitad de época deja una instantánea que el Store guarda', async () => {
  const mundo = createWorld(SEMILLA, parseParams({ v23: escalon('duenos'), motor: { hilos: 2 } }));
  enableTechnologyJournal(mundo.technology);
  enableTechnologyCatalogue(mundo.technology);
  bindTechnologyCatalogue(mundo.technology, lectorVacio);
  const [primera, segunda] = recetasPagadas(mundo.people[0]!.id);
  registerTechnologyRecipe(mundo, { ...primera!, tick: 0 });
  const motor = crearMotor(mundo, { ...unSoloDueno(SEMILLA), hilos: 2 });
  const store = new Store(':memory:');
  try {
    motor.cargar({ world: mundo, materia: null }, 0);
    while (mundo.tick < segunda!.tick) motor.paso([]);
    registerTechnologyRecipe(mundo, structuredClone(segunda!));
    motor.paso([]);
    const instantanea = motor.instantanea();
    assert.equal(instantanea.world.technology.catalogue!.totals.functionalDiversity, 2);
    assert.doesNotThrow(() => assertTechnologyCatalogueState(instantanea.world));
    assert.doesNotThrow(() => store.guardar(instantanea));
  } finally { store.close(); await motor.cerrar(); }
});

/** Dos dueños desde la misma base vacía: cada uno acuña `process-1` y `recipe-1` en la misma época. */
function epocaVacia() {
  const mundo = createWorld(SEMILLA);
  enableTechnologyJournal(mundo.technology);
  enableTechnologyCatalogue(mundo.technology);
  bindTechnologyCatalogue(mundo.technology, lectorVacio);
  const recetas = recetasPagadas(mundo.people[0]!.id);
  while (mundo.tick < Math.max(...recetas.map(r => r.tick))) stepWorld(mundo);
  const cabecera = deserialize(serialize(cabeceraDe(mundo))) as World;
  const remoto = deserialize(serialize(cabecera)) as World;
  setParams(remoto, parseParams(undefined));
  bindTechnologyCatalogue(remoto.technology, lectorVacio);
  // Una persona vive en el dueño remoto y conoce lo que acuñó allí.
  remoto.people = mundo.people.splice(1, 1);
  return { mundo, remoto, base: baseReunionDe(cabecera), recetas };
}

const recibo = ({ signature }: TechnologyRecipe, recipeId: string) => ({ kind: 'research' as const, actorId: 'synthetic', recipeId,
  programSignature: signature, inputs: [],
  outputs: [], residueMass: 0, energy: 0, work: 0, success: true, parentRecipeIds: [], catalysts: [], benefit: 0,
  balance: { opening: [], closing: [], externalInputs: [], externalLoss: [] } });

function reunirAmbos(mundo: World, remoto: World, base: ReturnType<typeof baseReunionDe>) {
  return reunir(mundo, base, [parteCorteDeConVistas(remoto, false)],
    { uid: mundo.siguienteUid ?? 1, suceso: 0, comunidad: mundo.communityCounter, estructura: mundo.structureCounter, nonce: 0 }, false, false);
}

test('dos dueños que acuñan process-1 y recipe-1 desde la misma base se reúnen renumerados y el Store los guarda', () => {
  const { mundo, remoto, base, recetas: [primera, segunda] } = epocaVacia();
  registerTechnologyRecipe(mundo, structuredClone(primera!));
  appendTechnologyExecution(mundo, recibo(primera!, 'recipe-1'));
  registerTechnologyRecipe(remoto, { ...structuredClone(segunda!), id: 'recipe-1' });
  appendTechnologyExecution(remoto, recibo(segunda!, 'recipe-1'));
  const persona = remoto.people[0]!;
  persona.technology.knownRecipes = ['recipe-1'];
  persona.technology.competence['recipe-1'] = { attempts: 1, successes: 1, work: 0, benefit: 0 };
  // Sin renumerar, el diario reunido tiene dos recibos contados y uno solo visible.
  assert.throws(() => assertTechnologyJournal(fundirTecnologia(base.technology, [mundo.technology, remoto.technology]) as World['technology'], mundo.tick));

  const reunido = reunirAmbos(mundo, remoto, base);
  const t = reunido.technology;
  assert.equal(t.executionCounter, 2);
  assert.deepEqual(t.journal!.pending.map(r => [r.id, r.recipeId]), [['process-1', 'recipe-1'], ['process-2', 'recipe-2']]);
  assert.equal(t.recipeCounter, 2);
  assert.deepEqual(t.catalogue!.pending.map(r => [r.id, r.signature]), [['recipe-1', primera!.signature], ['recipe-2', segunda!.signature]]);
  assert.equal(t.catalogue!.totals.functionalDiversity, 2);
  const enCorte = reunido.people.find(p => p.id === persona.id)!;
  assert.deepEqual(enCorte.technology.knownRecipes, ['recipe-2'], 'la persona del remoto conoce su receta renumerada');
  assert.deepEqual(Object.keys(enCorte.technology.competence), ['recipe-2']);
  assert.equal(mundo.technology.journal!.pending[0]!.id, 'process-1', 'el coordinador vivo no se toca');
  assert.doesNotThrow(() => assertTechnologyJournal(t, reunido.tick));
  assert.doesNotThrow(() => assertTechnologyCatalogueState(reunido));
  const store = new Store(':memory:');
  try { assert.doesNotThrow(() => store.save(reunido)); }
  finally { store.close(); }
});

test('dos dueños que pagan el mismo programa en la misma época quedan en una receta con sus estadísticas', () => {
  const { mundo, remoto, base, recetas: [primera] } = epocaVacia();
  registerTechnologyRecipe(mundo, structuredClone(primera!));
  registerTechnologyRecipe(remoto, structuredClone(primera!));
  remoto.people[0]!.technology.knownRecipes = ['recipe-1'];
  const reunido = reunirAmbos(mundo, remoto, base);
  assert.equal(reunido.technology.recipeCounter, 1);
  assert.deepEqual(reunido.technology.catalogue!.pending.map(r => r.id), ['recipe-1']);
  assert.equal(reunido.technology.catalogue!.totals.functionalDiversity, 1);
  assert.doesNotThrow(() => assertTechnologyCatalogueState(reunido));
  const store = new Store(':memory:');
  try { assert.doesNotThrow(() => store.save(reunido)); }
  finally { store.close(); }
});

test('recetas acuñadas en dos dueños y recibos en uno solo: el recibo cita la receta renumerada', () => {
  const { mundo, remoto, base, recetas: [primera, segunda] } = epocaVacia();
  registerTechnologyRecipe(mundo, structuredClone(primera!));
  registerTechnologyRecipe(remoto, { ...structuredClone(segunda!), id: 'recipe-1' });
  appendTechnologyExecution(remoto, recibo(segunda!, 'recipe-1'));
  const reunido = reunirAmbos(mundo, remoto, base);
  const t = reunido.technology;
  assert.deepEqual(t.journal!.pending.map(r => [r.id, r.recipeId, r.programSignature]), [['process-1', 'recipe-2', segunda!.signature]]);
  assert.equal(remoto.technology.journal!.pending[0]!.recipeId, 'recipe-1', 'la parte del dueño no se reescribe en su técnica');
  assert.doesNotThrow(() => assertTechnologyJournal(t, reunido.tick));
  assert.doesNotThrow(() => assertTechnologyCatalogueState(reunido));
  const store = new Store(':memory:');
  try { assert.doesNotThrow(() => store.save(reunido)); }
  finally { store.close(); }
});
