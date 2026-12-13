import assert from 'node:assert/strict';
import test from 'node:test';
import { createWorld, stepWorld, type World } from '../src/world/index.js';
import {
  assertChronicleJournal, CHRONICLE_JOURNAL_COMMIT_THRESHOLD, digestCronicaHasta, recordChronicleEvent,
} from '../src/world/chronicle-journal.js';
import { appendTechnologyExecution } from '../src/world/technology-execution.js';
import { assertTechnologyJournal, enableTechnologyJournal, TECHNOLOGY_JOURNAL_COMMIT_THRESHOLD } from '../src/world/technology-journal.js';
import {
  assertTechnologyCatalogueState, enableTechnologyCatalogue, findTechnologyRecipe, registerTechnologyRecipe, resolveTechnologyRecipe,
  TECHNOLOGY_CATALOGUE_COMMIT_THRESHOLD,
} from '../src/world/technology-catalogue.js';
import { defaultTechnologyState, initialTechnologyKnowledge, researchTechnology, type TechnologyActor, type TechnologyHost,
  type TechnologyProgram } from '../src/world/technology.js';
import type { TechnologyRecipe } from '../src/shared/technology.js';
import { crearMotor } from '../src/world/motor/coordinador.js';
import {
  argumentosEncender, crearArchivoDiarios, diariosCercaDeCapacidad, digestoCompleto, drenarDiarios, encender, enlazarArchivoDiarios,
  paramsDeEncender, type ArchivoDiarios,
} from '../scripts/lab/encender.mjs';
import { archivoDeChunks } from '../scripts/lab/poblacion.mjs';
import { PROGRAMA_FILO, proyectoInvestigacion } from './lib/escenas.js';

/**
 * V35: la corrida larga v35-51926 (h = 4) murió el día 56 con «Chronicle journal is full»: `encender.mts` corre sin
 * Store y nunca confirmaba sus diarios. `drenarDiarios` los confirma en memoria, por el contrato del servidor.
 */
const SEMILLA = 51926;

const programas: TechnologyProgram[] = [
  structuredClone(PROGRAMA_FILO),
  { inputs: [{ source: 'raw', material: 'wood', mass: 1000 }], steps: [{ op: 'form', intensity: 4, shape: 'rod' }] },
  { inputs: [{ source: 'raw', material: 'stone', mass: 1000 }], steps: [{ op: 'form', intensity: 3, shape: 'hollow' }, { op: 'compress', intensity: 1 }] },
];

const compresion = (intensity: number): TechnologyProgram =>
  ({ inputs: [{ source: 'raw', material: 'stone', mass: 1000 }], steps: [{ op: 'compress', intensity }] });

/** Recetas pagadas con trabajo físico real (como en technology-catalogue.test.ts), sin estadísticas. */
function recetasPagadas(lista = programas): TechnologyRecipe[] {
  const actor: TechnologyActor = { id: 'maker', x: 0, y: 0, energy: 1, fatigue: 0,
    materials: { wood: 10, stone: 10 }, skills: {}, technology: initialTechnologyKnowledge() };
  const host: TechnologyHost = { seed: 731, tick: 0, people: [actor], technology: defaultTechnologyState() };
  for (const programa of lista) {
    actor.technology.project = proyectoInvestigacion(structuredClone(programa), host.tick);
    while (actor.technology.project) { host.tick++; researchTechnology(host, actor); }
  }
  return host.technology.recipes.map(r => ({ ...structuredClone(r), manufactured: 0, uses: 0, utility: 0 }));
}

function reciboSintetico() {
  return { kind: 'research' as const, actorId: 'synthetic', recipeId: null, programSignature: '', inputs: [], outputs: [],
    residueMass: 0, energy: 0, work: 0, success: true, parentRecipeIds: [], catalysts: [], benefit: 0,
    balance: { opening: [], closing: [], externalInputs: [], externalLoss: [] } };
}

/** Un mundo de laboratorio con el diario técnico y el catálogo abiertos (los abre el Store; aquí, a mano). La ventana
 * residente de recetas es de 1: tras drenar, las recetas expulsadas solo se pueden leer del archivo en memoria. */
function abrirDiarios(hilos = 1): { mundo: World; archivo: ArchivoDiarios } {
  const mundo = createWorld(SEMILLA, paramsDeEncender({ regimen: 'defecto', hasta: 'intentos', hilos }));
  const archivo = crearArchivoDiarios();
  enlazarArchivoDiarios(mundo, archivo);
  enableTechnologyJournal(mundo.technology);
  enableTechnologyCatalogue(mundo.technology);
  mundo.technology.budgets.maxRecipes = 1;
  return { mundo, archivo };
}

/** Avanza hasta poder registrar las recetas pagadas y deja algo pendiente en los tres diarios. */
function sembrarDiarios(mundo: World, avanzar: () => void): TechnologyRecipe[] {
  const recetas = recetasPagadas();
  while (mundo.tick < Math.max(...recetas.map(r => r.tick))) avanzar();
  for (const receta of recetas) registerTechnologyRecipe(mundo, structuredClone(receta));
  for (let i = 0; i < 5; i++) appendTechnologyExecution(mundo, reciboSintetico());
  return recetas;
}

function mundoConDiarios(): { mundo: World; recetas: TechnologyRecipe[]; archivo: ArchivoDiarios } {
  const { mundo, archivo } = abrirDiarios();
  return { mundo, archivo, recetas: sembrarDiarios(mundo, () => stepWorld(mundo)) };
}

function pendientes(m: World) {
  return { cronica: m.chronicleJournal?.pending.length ?? 0, tecnologia: m.technology.journal?.pending.length ?? 0,
    catalogo: m.technology.catalogue?.pending.length ?? 0 };
}

function diariosConfirmados(m: World): void {
  assertChronicleJournal(m);
  assertTechnologyJournal(m.technology, m.tick);
  assertTechnologyCatalogueState(m);
  assert.deepEqual(pendientes(m), { cronica: 0, tecnologia: 0, catalogo: 0 });
  assert.equal(m.chronicleJournal!.committedThrough, m.eventCounter);
  assert.equal(m.technology.journal!.committedThrough, m.technology.executionCounter);
  assert.equal(m.technology.catalogue!.committedThrough, m.technology.recipeCounter);
}

test('la presión de cualquiera de los tres diarios pide drenar en su umbral del 75 %, no antes', () => {
  const casi = (cronica: number, tecnologia: number, catalogo: number) => ({
    chronicleJournal: { pending: { length: cronica } },
    technology: { journal: { pending: { length: tecnologia } }, catalogue: { pending: { length: catalogo } } },
  }) as unknown as World;
  const [c, t, k] = [CHRONICLE_JOURNAL_COMMIT_THRESHOLD, TECHNOLOGY_JOURNAL_COMMIT_THRESHOLD, TECHNOLOGY_CATALOGUE_COMMIT_THRESHOLD];
  assert.equal(diariosCercaDeCapacidad(casi(c - 1, t - 1, k - 1)), false);
  assert.equal(diariosCercaDeCapacidad(casi(c, 0, 0)), true);
  assert.equal(diariosCercaDeCapacidad(casi(0, t, 0)), true);
  assert.equal(diariosCercaDeCapacidad(casi(0, 0, k)), true);
});

test('h = 1: drena los tres diarios en el sitio, sella la cadena y deja el archivo legible', () => {
  const { mundo, recetas, archivo } = mundoConDiarios();
  const antes = pendientes(mundo);
  assert.ok(antes.cronica > 0 && antes.tecnologia === 5 && antes.catalogo === recetas.length, JSON.stringify(antes));
  const diario = mundo.chronicleJournal!;
  const sello = digestCronicaHasta(diario.committedDigest, diario.pending);
  const visibles = structuredClone(mundo.events), legado = mundo.retiredLegacy.slice();

  const { origen, drenaje } = drenarDiarios(mundo, archivo);
  assert.equal(origen, mundo);
  assert.deepEqual(drenaje, { via: 'directo', tick: mundo.tick, ...antes, legado: 0 });
  diariosConfirmados(mundo);
  assert.equal(mundo.chronicleJournal!.committedDigest, sello);
  assert.deepEqual(mundo.events, visibles, 'los sucesos recientes siguen a la vista');
  assert.deepEqual(mundo.retiredLegacy, legado, 'h = 1 no toca la cola de legado');
  assert.deepEqual(mundo.technology.recipes.map(r => r.id), [recetas.at(-1)!.id], 'la ventana residente es de una receta');
  for (const receta of recetas) {
    assert.deepEqual(resolveTechnologyRecipe(mundo, receta.id, { cache: false }), receta, `${receta.id} se lee del archivo`);
    assert.equal(findTechnologyRecipe(mundo, receta.signature)?.id, receta.id);
  }
  for (let i = 0; i < 30; i++) stepWorld(mundo);
  assert.ok(pendientes(mundo).cronica > 0, 'el diario vuelve a crecer desde cero');
  assertChronicleJournal(mundo);
});

test('h = 1: con la crónica en su umbral real, drenar deja seguir el paso que antes moría', () => {
  const mundo = createWorld(SEMILLA, paramsDeEncender({ regimen: 'defecto', hasta: 'intentos' }));
  stepWorld(mundo);
  const faltan = CHRONICLE_JOURNAL_COMMIT_THRESHOLD - (mundo.chronicleJournal?.pending.length ?? 0);
  for (let i = 0; i < faltan; i++) {
    recordChronicleEvent(mundo, { kind: 'ecology', actors: [], text: 'Observación sintética.', cause: 'v35 drenaje.', source: 'simulation' });
  }
  assert.equal(diariosCercaDeCapacidad(mundo), true);
  const { drenaje } = drenarDiarios(mundo, crearArchivoDiarios());
  assert.equal(drenaje.cronica, CHRONICLE_JOURNAL_COMMIT_THRESHOLD);
  assert.equal(diariosCercaDeCapacidad(mundo), false);
  assertChronicleJournal(mundo);
  assert.equal(mundo.chronicleJournal!.pending.length, 0);
  for (let i = 0; i < 10; i++) stepWorld(mundo);
  assertChronicleJournal(mundo);
});

test('h = 1: el digesto completo es el mismo bit a bit drenando o sin drenar, con los tres diarios abiertos', () => {
  const correr = (drenarCada?: number): { digesto: string; drenajes: number } => {
    const { mundo, archivo } = mundoConDiarios();
    let drenajes = 0;
    for (let t = 1; t <= 90; t++) {
      stepWorld(mundo);
      if (t % 30 === 15) appendTechnologyExecution(mundo, reciboSintetico());
      if (drenarCada && t % drenarCada === 0) { drenarDiarios(mundo, archivo); drenajes++; }
    }
    const digesto = digestoCompleto(mundo, new Map(), undefined, archivo.recetas);
    assert.equal(digestoCompleto(mundo, new Map(), undefined, archivo.recetas), digesto, 'calcular el digesto no lo cambia');
    return { digesto, drenajes };
  };
  const sin = correr(), con = correr(20);
  assert.equal(con.drenajes, 4);
  assert.equal(con.digesto, sin.digesto);
});

test('encender h = 1: la corrida con --drenar-cada da el mismo digesto que sin drenar', async () => {
  const correr = async (extra: string[]) => {
    const filas: Record<string, unknown>[] = [];
    const o = argumentosEncender(['--semilla', String(SEMILLA), '--regimen', 'defecto', '--hasta', 'intentos', '--ticks', '240',
      '--cada', '60', '--digesto', ...extra]);
    assert.equal(await encender(o, fila => filas.push(fila)), 0);
    return filas;
  };
  const sin = await correr([]), con = await correr(['--drenar-cada', '60']);
  const drenajes = con.filter(f => f.tipo === 'drenaje');
  assert.deepEqual(drenajes.map(f => [f.via, f.tick]), [['directo', 60], ['directo', 120], ['directo', 180], ['directo', 240]]);
  assert.ok(drenajes.every(f => (f.cronica as number) > 0), JSON.stringify(drenajes));
  const finSin = sin.at(-1)!, finCon = con.at(-1)!;
  assert.deepEqual([finSin.estado, finSin.duras, finSin.drenajes], ['completo', 0, 0]);
  assert.deepEqual([finCon.estado, finCon.duras, finCon.drenajes], ['completo', 0, 4]);
  assert.match(String(finCon.digesto), /^[0-9a-f]{64}$/);
  assert.equal(finCon.digesto, finSin.digesto);
});

test('h = 2: confirma los tres diarios por motor.confirmarGuardado sin reabrir la época', async () => {
  const { mundo, archivo } = abrirDiarios(2);
  const { archivar } = archivoDeChunks(mundo);
  // `reunir` funde el mapa de bits `catalogue.functions` como lista sin ids y pierde las palabras que cambia un dueño:
  // una función nueva durante la época no se puede confirmar en vivo (ver el informe V35). Aquí la función se abre
  // y se confirma antes de la época, y durante ella se paga otro programa con la misma función.
  const [primera, , misma] = recetasPagadas([compresion(1), compresion(3), compresion(2)]);
  registerTechnologyRecipe(mundo, { ...primera!, tick: 0 });
  drenarDiarios(mundo, archivo);
  const motor = crearMotor(mundo, { hilos: 2, gpu: [], decisionGpu: 'siempre', verificar: true, semilla: SEMILLA, confirmarGuardadoVivo: true });
  try {
    while (mundo.tick < misma!.tick) motor.paso([]);
    assert.equal(misma!.novelty, 'program');
    registerTechnologyRecipe(mundo, { ...misma!, id: 'recipe-2' });
    for (let i = 0; i < 3; i++) appendTechnologyExecution(mundo, reciboSintetico());
    for (let i = 0; i < 5; i++) motor.paso([]);
    const antes = pendientes(mundo);
    assert.ok(antes.cronica > 0 && antes.tecnologia > 0 && antes.catalogo > 0, JSON.stringify(antes));
    const { origen, drenaje } = drenarDiarios(mundo, archivo, motor, archivar);
    assert.equal(drenaje.via, 'confirmar');
    assert.equal(origen, mundo, 'el coordinador sigue siendo el mismo objeto');
    assert.deepEqual({ cronica: drenaje.cronica, tecnologia: drenaje.tecnologia, catalogo: drenaje.catalogo }, antes);
    diariosConfirmados(mundo);
    assert.equal(mundo.retiredLegacy.length, 0);
    assert.equal(mundo.retiredChunks.length, 0);
    for (let i = 0; i < 20; i++) motor.paso([]);
    const vista = motor.vista();
    assert.ok(pendientes(vista).cronica > 0);
    assertChronicleJournal(vista);
    assertTechnologyJournal(vista.technology, vista.tick);
  } finally { await motor.cerrar(); }
});

test('encender h = 2: sin diario técnico el motor rechaza la confirmación y el drenaje recarga la época', async () => {
  const filas: Record<string, unknown>[] = [];
  const o = argumentosEncender(['--semilla', String(SEMILLA), '--regimen', 'defecto', '--hasta', 'intentos', '--hilos', '2',
    '--ticks', '120', '--cada', '40', '--drenar-cada', '40']);
  assert.equal(await encender(o, fila => filas.push(fila)), 0);
  const drenajes = filas.filter(f => f.tipo === 'drenaje');
  assert.deepEqual(drenajes.map(f => [f.via, f.tick]), [['recarga', 40], ['recarga', 80], ['recarga', 120]]);
  assert.ok(drenajes.every(f => (f.cronica as number) > 0), JSON.stringify(drenajes));
  assert.deepEqual(filas.filter(f => f.tipo === 'violacion'), []);
  const fin = filas.at(-1)!;
  assert.deepEqual([fin.estado, fin.duras, fin.drenajes, fin.tick], ['completo', 0, 3, 120]);
});
