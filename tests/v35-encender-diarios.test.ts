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
import { duenoSi, ORDEN } from '../src/world/motor/contexto.js';
import { REF_NULA, TipoIntento, unSoloDueno } from '../src/world/motor/contratos.js';
import { ctxMateriaDe } from '../src/world/motor/acceso.js';
import { comprobarInvariantes } from '../src/world/invariantes.js';
import { chunkKey } from '../src/world/terrain.js';
import {
  argumentosEncender, balanceConservacion, crearArchivoDiarios, diariosCercaDeCapacidad, digestoCompleto, drenarDiarios, encender,
  enlazarArchivoDiarios, paramsDeEncender, type ArchivoDiarios,
} from '../scripts/lab/encender.mjs';
import { PROGRAMA_FILO, proyectoInvestigacion } from './lib/escenas.js';

/**
 * V35: la corrida larga v35-51926 (h = 4) murió el día 56 con «Chronicle journal is full»: `encender.mts` corre sin
 * Store y nunca confirmaba sus diarios. `drenarDiarios` los confirma en memoria: con un hilo en el sitio, con dueños por
 * `motor.confirmarCronicaEnMemoria()` sin recargar la época.
 */
const SEMILLA = 51926;

const programas: TechnologyProgram[] = [
  structuredClone(PROGRAMA_FILO),
  { inputs: [{ source: 'raw', material: 'wood', mass: 1000 }], steps: [{ op: 'form', intensity: 4, shape: 'rod' }] },
  { inputs: [{ source: 'raw', material: 'stone', mass: 1000 }], steps: [{ op: 'form', intensity: 3, shape: 'hollow' }, { op: 'compress', intensity: 1 }] },
];

/** Recetas pagadas con trabajo físico real (como en technology-catalogue.test.ts), sin estadísticas. */
function recetasPagadas(): TechnologyRecipe[] {
  const actor: TechnologyActor = { id: 'maker', x: 0, y: 0, energy: 1, fatigue: 0,
    materials: { wood: 10, stone: 10 }, skills: {}, technology: initialTechnologyKnowledge() };
  const host: TechnologyHost = { seed: 731, tick: 0, people: [actor], technology: defaultTechnologyState() };
  for (const programa of programas) {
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

function diariosConfirmadosCronica(m: World): void {
  assertChronicleJournal(m);
  assert.equal(m.chronicleJournal!.pending.length, 0);
  assert.equal(m.chronicleJournal!.committedThrough, m.eventCounter);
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

  const recibos = digestCronicaHasta('0'.repeat(64), mundo.technology.journal!.pending as never[]);
  assert.deepEqual(drenarDiarios(mundo, archivo), { via: 'directo', tick: mundo.tick, ...antes });
  diariosConfirmados(mundo);
  assert.equal(mundo.chronicleJournal!.committedDigest, sello);
  assert.equal(archivo.selloRecibos, recibos, 'los recibos confirmados quedan sellados por su prefijo');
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
  assert.equal(drenarDiarios(mundo, crearArchivoDiarios()).cronica, CHRONICLE_JOURNAL_COMMIT_THRESHOLD);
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
    const digesto = digestoCompleto(mundo, new Map(), undefined, archivo);
    assert.equal(digestoCompleto(mundo, new Map(), undefined, archivo), digesto, 'calcular el digesto no lo cambia');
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

test('el digesto distingue un recibo técnico pendiente que ya salió del historial, y el mismo confirmado', () => {
  const preparar = (otro: boolean) => {
    const { mundo, archivo } = mundoConDiarios();
    mundo.technology.budgets.maxHistory = 2;
    for (let i = 0; i < 4; i++) appendTechnologyExecution(mundo, reciboSintetico());
    const journal = mundo.technology.journal!;
    const fuera = journal.pending.find(r => !mundo.technology.history.includes(r))!;
    assert.ok(fuera, 'hay un recibo pendiente fuera de la ventana de historia');
    if (otro) fuera.energy = 1;
    return { mundo, archivo };
  };
  const a = preparar(false), b = preparar(true);
  const digesto = ({ mundo, archivo }: ReturnType<typeof preparar>) => digestoCompleto(mundo, new Map(), undefined, archivo);
  assert.notEqual(digesto(b), digesto(a), 'pendiente');
  drenarDiarios(a.mundo, a.archivo); drenarDiarios(b.mundo, b.archivo);
  assert.notEqual(digesto(b), digesto(a), 'confirmado');
  const c = preparar(false);
  drenarDiarios(c.mundo, c.archivo);
  assert.equal(digesto(c), digesto(a), 'el mismo recibo da el mismo digesto');
});

const SITIO = { x: 9, y: 9 }, CLAVE = chunkKey(SITIO.x, SITIO.y);

function saldoExacto(mundo: World, etapa: string): void {
  const saldo = balanceConservacion(mundo);
  assert.ok(saldo?.ok, `${etapa}: ${JSON.stringify(saldo?.diferencias)}`);
  assert.deepEqual(comprobarInvariantes(mundo, { ids: ['motor-conservacion'] }), [], etapa);
}

test('h = 2: confirma la crónica en vivo sin perder un intento sin carga en vuelo, con saldo exacto al retirar y despertar', async () => {
  const mundo = createWorld(7, paramsDeEncender({ regimen: 'abierto', hasta: 'intentos', hilos: 2 }));
  const motor = crearMotor(mundo, { ...unSoloDueno(7), hilos: 2, verificar: true, sellarCronicaEnMemoria: true });
  const piscina = () => (motor as { diagnosticoPiscina?: { threadIds: number[] } }).diagnosticoPiscina?.threadIds;
  const archivo = crearArchivoDiarios();
  try {
    motor.paso([]);
    const d = duenoSi(mundo)!, c = ctxMateriaDe(mundo);
    const hilos = piscina();
    assert.equal(new Set(motor.reparto()?.paginas.map(p => p[2])).size, 2);
    const [px, py] = motor.reparto()!.paginas.find(p => p[2] === 1)!;
    const emisor = [...d.personas.values()][0]!;
    const nonce = c.id('nonce');
    d.buzon.enviar(1, { tipo: TipoIntento.Vincular, de: d.ref(emisor.uid!), a: REF_NULA, celda: c.terreno.celda(px * 16 + 8, py * 16 + 8),
      lote: REF_NULA, nonce, materia: null, dato: null, bytes: null });
    const enVuelo = () => d.pendientes().filter(i => i.nonce === nonce);
    const antes = structuredClone(enVuelo());
    assert.equal(antes.length, 1);
    const libro = c.libro.enVuelo.slice();
    saldoExacto(mundo, 'antes de drenar');

    const pendientes = mundo.chronicleJournal!.pending.length;
    assert.ok(pendientes > 0);
    assert.deepEqual(drenarDiarios(mundo, archivo, motor), { via: 'en-vivo', tick: mundo.tick, cronica: pendientes, tecnologia: 0, catalogo: 0 });
    diariosConfirmadosCronica(mundo);
    assert.deepEqual(enVuelo(), antes, 'el intento sigue intacto en su buzón');
    assert.deepEqual(c.libro.enVuelo, libro);
    assert.deepEqual(piscina(), hilos, 'sin recarga: los mismos workers');
    assert.equal(duenoSi(mundo), d);
    saldoExacto(mundo, 'tras drenar');

    const celda = c.terreno.celda(SITIO.x, SITIO.y), chunk = c.terreno.chunkDe(celda);
    assert.equal(c.terreno.duenoChunk[chunk], 0);
    d.ordenar(0, [ORDEN.ceder, chunk, -1]);
    motor.paso([]);
    assert.deepEqual(enVuelo(), [], 'el intento se entregó en el paso siguiente');
    assert.ok(mundo.retiredChunks.some(p => p.key === CLAVE), 'la página se retiró');
    saldoExacto(mundo, 'al retirar');
    assert.equal(drenarDiarios(mundo, archivo, motor).via, 'en-vivo');
    for (let i = 0; i < 5 && !Object.hasOwn(d.mundo.chunks, CLAVE); i++) motor.paso([]);
    assert.ok(Object.hasOwn(d.mundo.chunks, CLAVE), 'la página despertó');
    saldoExacto(mundo, 'al despertar');
    assert.ok(mundo.chronicleJournal!.committedThrough > pendientes);
    assertChronicleJournal(mundo);
    assertChronicleJournal(motor.vista());
    // El laboratorio no abre diario técnico ni catálogo: con dueños no hay nada técnico que confirmar ni tope que temer.
    assert.equal(mundo.technology.journal, undefined);
    assert.equal(mundo.technology.catalogue, undefined);
    assert.equal(diariosCercaDeCapacidad(mundo), false);
  } finally { await motor.cerrar(); }
});

test('confirmarCronicaEnMemoria es solo del laboratorio sin Store: sin la opción lanza sin tocar la crónica', async () => {
  const unico = createWorld(7, paramsDeEncender({ regimen: 'defecto', hasta: 'intentos' }));
  const repartido = createWorld(7, paramsDeEncender({ regimen: 'defecto', hasta: 'intentos', hilos: 2 }));
  for (const [mundo, hilos] of [[unico, 1], [repartido, 2]] as const) {
    const motor = crearMotor(mundo, { ...unSoloDueno(7), hilos });
    try {
      motor.paso([]);
      const antes = structuredClone(mundo.chronicleJournal);
      assert.ok(antes!.pending.length > 0);
      assert.throws(() => motor.confirmarCronicaEnMemoria!(), /sellarCronicaEnMemoria/, `h = ${hilos}`);
      assert.deepEqual(mundo.chronicleJournal, antes, `h = ${hilos}: el diario sigue intacto`);
    } finally { await motor.cerrar(); }
  }
  for (const hilos of [1, 2]) assert.throws(() => crearMotor(createWorld(7, paramsDeEncender({ regimen: 'defecto', hasta: 'intentos', hilos })),
    { ...unSoloDueno(7), hilos, sellarCronicaEnMemoria: true, confirmarGuardadoVivo: true }), /laboratorio sin Store/);
});

test('h = 2: con diario técnico o catálogo abiertos (solo los abre el Store) el drenaje lanza en vez de perderlos', async () => {
  const mundo = createWorld(7, paramsDeEncender({ regimen: 'defecto', hasta: 'intentos', hilos: 2 }));
  enableTechnologyJournal(mundo.technology);
  const motor = crearMotor(mundo, { ...unSoloDueno(7), hilos: 2 });
  try {
    motor.paso([]);
    assert.throws(() => drenarDiarios(mundo, crearArchivoDiarios(), motor), /solo los confirma el Store/);
  } finally { await motor.cerrar(); }
});

test('encender h = 2: la corrida drena la crónica en vivo y termina sin violaciones', async () => {
  const filas: Record<string, unknown>[] = [];
  const o = argumentosEncender(['--semilla', String(SEMILLA), '--regimen', 'defecto', '--hasta', 'intentos', '--hilos', '2',
    '--ticks', '120', '--cada', '40', '--drenar-cada', '40']);
  assert.equal(await encender(o, fila => filas.push(fila)), 0);
  const drenajes = filas.filter(f => f.tipo === 'drenaje');
  assert.deepEqual(drenajes.map(f => [f.via, f.tick]), [['en-vivo', 40], ['en-vivo', 80], ['en-vivo', 120]]);
  assert.ok(drenajes.every(f => (f.cronica as number) > 0), JSON.stringify(drenajes));
  assert.deepEqual(filas.filter(f => f.tipo === 'violacion'), []);
  const fin = filas.at(-1)!;
  assert.deepEqual([fin.estado, fin.duras, fin.drenajes, fin.tick], ['completo', 0, 3, 120]);
});
