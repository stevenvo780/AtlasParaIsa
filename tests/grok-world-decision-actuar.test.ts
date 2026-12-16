/**
 * Decisión, sentidos, actuar y ley de fauna: funciones puras con h = 1, semilla fija y sin Math.random.
 * Los bordes de hambre, sed, fatiga, energía y temperatura quedan finitos, y la guarda V30.1
 * bloquea la sobrecaza salvo abundancia o hambre real.
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test, { describe } from 'node:test';
import { fileURLToPath } from 'node:url';
import type { StructureView } from '../src/shared/life.js';
import { CARGA_MASA, CARGA_VOLUMEN, DENSIDAD_CUERPO } from '../src/shared/naturaleza.js';
import type { PlaceView, Tile } from '../src/shared/types.js';
import { MEMORY_TTL, isHerdAnimal, type Animal, type AnimalWorld } from '../src/world/animals.js';
import {
  HUNT_ORGANIC, canTend, huntWorkDuration, huntable, organicLot, trackedPrey,
} from '../src/world/actuar/caza.js';
import {
  anotarCruce, celdaAjena, esCeldaAjena, esTeselaAjena, pisableAjena, resolverCruces, teselaAjena,
} from '../src/world/actuar/frontera.js';
import { encounters, share } from '../src/world/actuar/interacciones.js';
import { move, roadEffortFactor } from '../src/world/actuar/mover.js';
import {
  ENFRIAMIENTO_TRUEQUE, FORAGE_AMOUNT, MIN_FORAGE_STOCK, cabeDespuesDeIntercambio, contar,
  forageFood, gatherResources, marcarTruequePendiente, nutrientePrioritario, truequePendiente,
} from '../src/world/actuar/recursos.js';
import {
  abandonarCaza, destinoRastroPresa, forageDuration, performWork, tieneRastroPresaVigente, workEffort,
} from '../src/world/actuar/trabajo.js';
import { ALCANCE_TRUEQUE } from '../src/world/actuar/trueque.js';
import {
  CENTRO_VENTANA, CELDAS_VENTANA, DISTANCIA_VENTANA, FUERA, LADO_VENTANA, SIN_RUTA,
  calcularVentana, reservarPercepcion, sellar, type VistaMundo,
} from '../src/world/decision/percepcion.js';
import {
  GEN, GENES_FAUNA, accionFaunaGpu, decisionVacia, decidirFauna, distanciaGenetica, elegirFaunaV23,
  habitableParaPlan, habituar, huella, miedoDe, planFauna, prefiereCarne, presaDe, radioVista,
  rendimientoPresa, velocidadDe, vidaMaxima,
  type AgenteVisto, type CeldaVista, type PercepcionFauna, type PercepcionFaunaV23, type VisibleTile, type YoFauna,
} from '../src/world/decision/fauna.js';
import { explorationTarget, outcome } from '../src/world/decision/personas.js';
import {
  CAMPOS_PERCEPCION, CONSULTA, PLAN, TERRENOS, UMBRAL, f32Abajo, f32Arriba, planesPersonas,
} from '../src/world/decision/planes.js';
import {
  creditCausalOutcome, decideConCerebro, ensurePersonPolicy, localPolicyObservation, prepararCerebros,
  puntuacionesPercibidas,
} from '../src/world/decision/politica-persona.js';
import {
  RASGO_DEL_OFICIO, avoidedDamageScore, bodilyDamage, bodilyNeedRates, bodilyShelter, copyBody, drinkingBody,
  foodStock, immediateMeal, localRestQuality, needRates, personById, placeById, soaCell, tileExposure,
  tileIsDesert, ventajaComparativa,
} from '../src/world/decision/sentidos.js';
import { demographicTraits, initialDemography } from '../src/world/demography.js';
import { ALLELE_COUNT, founderGenome } from '../src/world/genetics.js';
import { CacheCelda, FUNDADORES, genomaFundador, muertesFaunaPorCausa } from '../src/world/ley-fauna.js';
import type { Percepcion, Terreno } from '../src/world/motor/contratos.js';
import { TICKS_PER_DAY, type Person, type World } from '../src/world/mundo/tipos.js';
import { DEFAULT_PARAMS, setParams } from '../src/world/params.js';
import { POLICY_ACTIONS } from '../src/world/politica.js';

const SEMILLA = 20261216;
/** Un tick de demografía, de trabajo o de decisión (h = 1). */
const PASO = 1;
const RASGOS = { curiosity: 0.42, sociability: 0.51, industriousness: 0.33, care: 0.64, resilience: 0.58 };
const GENOMA = founderGenome(SEMILLA, 'p-base', RASGOS, 0);
const FISIO = demographicTraits(GENOMA);
const ACCIONES_FAUNA = new Set(['rest', 'flee', 'drink', 'graze', 'hunt', 'roam']);
const CAUSAS_FAUNA = ['inanición', 'deshidratación', 'exposición', 'senescencia', 'depredación', 'caza humana'] as const;
const HAMBRES = [-0.25, 0, 0.5, 1, 1.4];
const SEDES = [-0.25, 0, 0.5, 1, 1.4];
const FATIGAS = [0, 0.55, 1, 1.5];
const ENERGIAS = [0, 1];

function como<T>(valor: object): T {
  return valor as unknown as T;
}

function unidad(n: number): number {
  return n < 0 ? 0 : n > 1 ? 1 : n;
}

function finito(n: number, etiqueta: string): void {
  assert.equal(Number.isFinite(n), true, etiqueta);
}

function acotado(n: number, lo: number, hi: number, etiqueta: string): void {
  finito(n, etiqueta);
  assert.ok(n >= lo && n <= hi, etiqueta);
}

function tesela(x: number, y: number, extra: Partial<Tile> = {}): Tile {
  return { x, y, terrain: 'soil', moisture: 0.4, vegetation: 0.3, food: 0.1, ...extra };
}

function persona(extra: object = {}): Person {
  return como<Person>({
    id: 'p', name: 'N', x: 0, y: 0, role: 'neighbor',
    hunger: 0.2, thirst: 0.2, fatigue: 0.1, energy: 0.8, inventory: 0.1,
    heading: 0, visited: [], bonds: {}, skills: {}, activity: {}, values: {},
    traits: { ...RASGOS }, genome: GENOMA, demography: initialDemography(1000),
    intentContext: 'ready', decisionAt: 0, lastShared: 0, lastOutcome: 0, lastPracticeMemory: 0,
    work: 0, action: 'rest', target: { x: 0, y: 0 },
    materials: { wood: 0, stone: 0 }, technology: { items: [] },
    ...extra,
  });
}

function mundo(extra: object = {}): World {
  return como<World>({
    seed: SEMILLA, tick: 100, weather: 'clear', tiles: [], structures: [], people: [], places: [],
    animals: [], totals: {}, shelterBenefitEnabled: false, noveltyEnabled: false,
    cooperationEnabled: false, adaptationEnabled: false, learningEnabled: false,
    ...extra,
  });
}

function fauna(extra: object = {}): Animal {
  const genesExtra = 'genes' in extra ? (extra as { genes?: object }).genes : undefined;
  return como<Animal>({
    id: 'a', species: 'hare', x: 0, y: 0, action: 'roam', reason: '',
    hunger: 0.1, thirst: 0.1, energy: 0.8, fatigue: 0.1, health: 1,
    generation: 1, parents: [], age: 100, bornAt: 0, lastBirth: 0, lastBirthAge: 0,
    lastDecision: 0, lastMove: 0, target: { x: 0, y: 0 }, memory: [], work: 0, preyId: null,
    ...extra,
    genes: {
      speed: 0.5, perception: 0.5, metabolism: 0.5, carnivory: 0.04, waterEfficiency: 0.5, camouflage: 0.4,
      ...genesExtra,
    },
  });
}

function mundoFauna(tick = 10): AnimalWorld {
  return {
    seed: SEMILLA, tick, tiles: [], animals: [], animalCounter: 0,
    animalDynamics: { births: 0, deaths: 0, predations: 0, humanHunts: 0, waterConsumed: 0, plantConsumed: 0 },
  };
}

function celdaVisible(x: number, y: number, extra: Partial<VisibleTile> = {}): VisibleTile {
  return { x, y, food: 0, water: 0, brote: 0, novelty: 0, ocupantes: undefined, ...extra };
}

function sentidos(
  visibles: readonly VisibleTile[],
  visto: (dx: number, dy: number) => boolean = () => false,
): PercepcionFauna {
  return {
    visibles: () => visibles,
    ocupantes: (x, y) => visibles.find(t => t.x === x && t.y === y)?.ocupantes,
    residente: () => true,
    visto,
    recordar: () => {},
    resources: [],
    adjacent: [],
    encuentro: false,
    reserva: false,
  };
}

function techo(x: number, y: number, condition: number, components: StructureView['components']): StructureView {
  return {
    id: `s-${x}-${y}`, x, y, blueprintId: 'b', name: 'techo', components, condition,
    water: 0, food: 0, uses: 0, builtAt: 0, builderId: null,
  };
}

function terrenoDe(dueno: number, codigo: number, recurso: number, comida = recurso): Terreno {
  const nombres = ['terreno', 'comida', 'aguaPotable', 'madera', 'piedra', 'humedad', 'vegetacion'];
  const columnas = new Map<string, Float64Array>();
  for (const nombre of nombres) {
    const valor = nombre === 'terreno' ? codigo : nombre === 'comida' ? comida : recurso;
    columnas.set(nombre, Float64Array.of(valor));
  }
  return {
    paginas: 1, paginaX: Int32Array.of(0), paginaY: Int32Array.of(0),
    versionPagina: Uint32Array.of(0), versionVisible: Uint32Array.of(0), duenoChunk: Int16Array.of(dueno),
    campos: nombres,
    celda: (x, y) => (x === 0 && y === 0 ? 0 : -1),
    chunkDe: () => 0,
    campo: (nombre) => columnas.get(nombre) ?? Float64Array.of(0),
  };
}

/** La misma composición que `choose`: abundancia y, si pasa, `huntable`. */
function admiteCaza(tieneCuerpo: boolean, faunaCelda: number, hambre: number, habituacion: number | undefined): boolean {
  const abundancia = !tieneCuerpo || faunaCelda >= 2 || hambre > 0.8;
  if (!abundancia) return false;
  return huntable(fauna({ habituation: habituacion }), hambre);
}

function yoDe(masa: number, genoma: readonly number[], hambre: number, sed: number): YoFauna {
  return {
    uid: 1, x: 0, y: 0, masa, genoma, hambre, sed, reservaRel: 0.4, reservaJ: 100,
    habituacion: 0.2, sobresalto: 0, fertil: false, jPorKgCarne: 800, huecoDigestivo: 1,
  };
}

function percepcionV23(agua: number, comida: number): PercepcionFaunaV23 {
  const celda: CeldaVista = {
    celda: 0, x: 0, y: 0, d: 0, comida, agua, habitable: true, libre: 1000,
  };
  return { agentes: [], nAgentes: 0, celdas: [celda], nCeldas: 1, alarma: 0, jPorKgPasto: 400, carronaJ: 0 };
}

describe('decisión, actuar y ley de fauna', { concurrency: 1 }, () => {
  test('alometría, dieta y planes de fauna son finitos y monótonos', () => {
    assert.equal(vidaMaxima(0), 0);
    assert.equal(vidaMaxima(-4), 0);
    assert.ok(vidaMaxima(80) > vidaMaxima(2.5));
    assert.equal(huella(0), 0);
    assert.equal(huella(-3), 0);
    assert.ok(huella(80) > huella(2.5));
    assert.ok(velocidadDe(-10, -1) > 0);
    assert.ok(velocidadDe(80, 0.5) > velocidadDe(2.5, 0.5));
    assert.equal(radioVista(-1), 2);
    assert.equal(radioVista(0), 2);
    assert.equal(radioVista(1), 6);
    assert.equal(radioVista(2), 6);
    assert.ok(radioVista(0.25) < radioVista(0.75));
    assert.equal(GENES_FAUNA, 11);
    assert.equal(GEN.velocidad, 0);
    assert.equal(GEN.acuatico, 10);
    assert.equal(GEN.lnMasa, 7);

    const liebre = genomaFundador(0);
    const copia = liebre.slice();
    assert.equal(distanciaGenetica(liebre, copia), 0);
    copia[GEN.lnMasa] = liebre[GEN.lnMasa]! + 1;
    assert.ok(Math.abs(distanciaGenetica(liebre, copia) - 1) < 1e-12);
    const pez = genomaFundador(3);
    assert.ok(distanciaGenetica(liebre, pez) >= 2 * Math.abs(liebre[GEN.acuatico]! - pez[GEN.acuatico]!));
    assert.equal(distanciaGenetica([], []), 0);

    const bajo = miedoDe(0.8, 0.2, 0, 0, 0);
    const amenaza = miedoDe(0.8, 0.2, 1, 0, 0);
    const alarma = miedoDe(0.8, 0.2, 1, 0.5, 0);
    const habituado = miedoDe(0.8, 0.9, 1, 0.5, 0);
    assert.ok(amenaza >= bajo);
    assert.ok(alarma >= amenaza);
    assert.ok(habituado <= alarma);
    assert.equal(miedoDe(2, -1, -5, -1, -1), 0);
    finito(miedoDe(1, 0, 10, 10, 10), 'miedo saturado');
    assert.ok(miedoDe(1, 0, 10, 10, 10) > 1);

    const calma = habituar(0.5, 0.5, false, 0);
    acotado(calma, 0, 1, 'habituación en calma');
    assert.ok(calma < 0.5);
    const susto = habituar(0.5, 0.5, false, 0.5);
    assert.ok(susto < calma);
    const junto = habituar(0.5, 0, true, 0);
    assert.ok(junto > 0.5 && junto <= 1);
    assert.equal(habituar(1, 0, true, 0), 1);
    assert.equal(habituar(-1, 0, false, 0), 0);

    assert.equal(presaDe('wolf', 'hare'), true);
    assert.equal(presaDe('wolf', 'deer'), true);
    assert.equal(presaDe('fox', 'hare'), true);
    assert.equal(presaDe('fox', 'deer'), false);
    assert.equal(presaDe('hare', 'wolf'), false);
    assert.equal(presaDe('WOLF', 'hare'), false);

    const liebrePlan = planFauna(fauna({ id: 'memo', species: 'hare' }), 2);
    assert.equal(liebrePlan, planFauna(fauna({ id: 'memo', species: 'hare' }), 2));
    assert.notEqual(liebrePlan, planFauna(fauna({ id: 'memo', species: 'hare' }), 3));
    assert.equal(liebrePlan.radio, 4);
    assert.equal(liebrePlan.organismos[0]!.radio, 3);
    assert.equal(habitableParaPlan(liebrePlan, false, false), true);
    assert.equal(habitableParaPlan(liebrePlan, true, false), false);
    assert.equal(habitableParaPlan(liebrePlan, false, true), false);
    const pezPlan = planFauna(fauna({ species: 'fish' }), 0);
    assert.equal(habitableParaPlan(pezPlan, true, false), true);
    assert.equal(habitableParaPlan(pezPlan, false, false), false);
    assert.equal(habitableParaPlan(pezPlan, false, true), false);

    assert.equal(prefiereCarne(1, 10, 0), true);
    assert.equal(prefiereCarne(0, 10, 5), false);
    assert.equal(prefiereCarne(0.5, 4, 4), false);
    assert.equal(prefiereCarne(0.5, 5, 4), true);
    const yo = yoDe(40, genomaFundador(4), 0.5, 0);
    const cerca: AgenteVisto = {
      ref: 1, uid: 2, persona: false, x: 1, y: 0, d: 1, masa: 2, carnivoria: 0.1, velocidad: 0.4, defensa: 0,
      afin: false, pareja: false,
    };
    const lejos = { ...cerca, d: 5, x: 5 };
    const rCerca = rendimientoPresa(yo, cerca);
    const rLejos = rendimientoPresa(yo, lejos);
    finito(rCerca, 'rendimiento cerca');
    finito(rLejos, 'rendimiento lejos');
    assert.ok(rCerca > rLejos);
  });

  test('decidirFauna huye, bebe, pasta, descansa o caza sin azar', () => {
    const lobo = fauna({
      id: 'lobo', species: 'wolf', x: 1, y: 0, genes: { carnivory: 0.96 },
    });
    const liebre = fauna({ id: 'liebre', species: 'hare', work: 4, action: 'graze' });
    decidirFauna(liebre, mundoFauna(), sentidos([
      celdaVisible(1, 0, { ocupantes: [lobo] }),
      celdaVisible(-1, 0),
    ]), planFauna(liebre, 0));
    assert.equal(liebre.action, 'flee');
    assert.equal(liebre.target.x, -1);
    assert.equal(liebre.target.y, 0);
    assert.equal(liebre.preyId, null);
    assert.equal(liebre.work, 0);
    assert.equal(liebre.lastDecision, 10);
    liebre.work = 7;
    decidirFauna(liebre, mundoFauna(), sentidos([
      celdaVisible(1, 0, { ocupantes: [lobo] }),
      celdaVisible(-1, 0),
    ]), planFauna(liebre, 0));
    assert.equal(liebre.action, 'flee');
    assert.equal(liebre.work, 7);

    const acorralada = fauna({ id: 'acorralada', species: 'hare' });
    decidirFauna(acorralada, mundoFauna(), sentidos([
      celdaVisible(1, 0, { ocupantes: [lobo] }),
    ]), planFauna(acorralada, 0));
    assert.equal(acorralada.action, 'flee');
    assert.equal(acorralada.target.x, 0);
    assert.equal(acorralada.target.y, 0);

    const sedienta = fauna({ id: 'sed', thirst: 0.5, hunger: 0.1, energy: 0.9 });
    decidirFauna(sedienta, mundoFauna(), sentidos([celdaVisible(2, 0, { water: 0.5 })]), planFauna(sedienta, 0));
    assert.equal(sedienta.action, 'drink');
    assert.equal(sedienta.target.x, 2);
    assert.equal(sedienta.target.y, 0);

    const hambrienta = fauna({ id: 'hambre', hunger: 0.5, thirst: 0.1, energy: 0.9, genes: { carnivory: 0.04 } });
    decidirFauna(hambrienta, mundoFauna(), sentidos([celdaVisible(1, 0, { food: 0.2 })]), planFauna(hambrienta, 0));
    assert.equal(hambrienta.action, 'graze');
    assert.equal(hambrienta.target.x, 1);

    const cansada = fauna({ id: 'cansada', hunger: 0.1, thirst: 0.1, energy: 0.2, fatigue: 0.1 });
    decidirFauna(cansada, mundoFauna(), sentidos([celdaVisible(1, 0)]), planFauna(cansada, 0));
    assert.equal(cansada.action, 'rest');

    const cazador = fauna({ id: 'cazador', species: 'wolf', hunger: 0.5, thirst: 0.1, genes: { carnivory: 0.96 } });
    const presa = fauna({ id: 'presa-liebre', species: 'hare', x: 2, y: 0, health: 1 });
    decidirFauna(cazador, mundoFauna(), sentidos([
      celdaVisible(2, 0, { ocupantes: [presa] }),
    ]), planFauna(cazador, 0));
    assert.equal(cazador.action, 'hunt');
    assert.equal(cazador.preyId, 'presa-liebre');
    assert.equal(cazador.target.x, 2);

    const recuerda = fauna({
      id: 'recuerda', thirst: 0.5, hunger: 0.1, energy: 0.9,
      memory: [{ x: 5, y: 0, tick: 100, food: 0, water: 0.4, visited: false }],
    });
    decidirFauna(recuerda, mundoFauna(100), sentidos([]), planFauna(recuerda, 0));
    assert.equal(recuerda.action, 'drink');
    assert.equal(recuerda.target.x, 5);
    assert.equal(recuerda.target.y, 0);

    const vigente = fauna({
      id: 'vigente', thirst: 0.5, hunger: 0.1, energy: 0.9,
      memory: [{ x: 5, y: 0, tick: 100 - MEMORY_TTL, food: 0, water: 0.4, visited: false }],
    });
    decidirFauna(vigente, mundoFauna(100), sentidos([]), planFauna(vigente, 0));
    assert.equal(vigente.action, 'drink');

    const caducado = fauna({
      id: 'caducado', thirst: 0.5, hunger: 0.1, energy: 0.9,
      memory: [{ x: 5, y: 0, tick: 100 - MEMORY_TTL - 1, food: 0, water: 0.4, visited: false }],
    });
    decidirFauna(caducado, mundoFauna(100), sentidos([]), planFauna(caducado, 0));
    assert.equal(caducado.action, 'roam');

    const visto = fauna({
      id: 'visto', thirst: 0.5, hunger: 0.1, energy: 0.9,
      memory: [{ x: 5, y: 0, tick: 100, food: 0, water: 0.4, visited: false }],
    });
    decidirFauna(visto, mundoFauna(100), sentidos([], () => true), planFauna(visto, 0));
    assert.equal(visto.action, 'roam');
  });

  test('elegirFaunaV23 y el código de GPU cubren reposo, bebida y pares inválidos', () => {
    const saciado = elegirFaunaV23(yoDe(2.5, genomaFundador(0), 0, 0), percepcionV23(0, 0), () => 0.25, decisionVacia());
    assert.equal(saciado.accion, 'rest');
    assert.equal(saciado.razon, 'Saciado, descansa.');
    acotado(saciado.miedo, 0, 3, 'miedo saciado');
    acotado(saciado.habituacion, 0, 1, 'habituación saciada');

    const sed = elegirFaunaV23(yoDe(2.5, genomaFundador(0), 0, 0.9), percepcionV23(0.4, 0), () => 0.25, decisionVacia());
    assert.equal(sed.accion, 'drink');
    assert.equal(sed.tx, 0);
    assert.equal(sed.ty, 0);

    const par = accionFaunaGpu(0, 0);
    assert.equal(par.accion, 'rest');
    assert.equal(par.razon, 'Saciado, descansa.');
    const huida = accionFaunaGpu(1, 1);
    assert.equal(huida.accion, 'flee');
    assert.throws(() => accionFaunaGpu(0, 1), /Acción de fauna CUDA inválida/);
    assert.throws(() => accionFaunaGpu(9, 0), /Acción de fauna CUDA inválida/);
  });

  test('genoma fundador, caché de celda y muertes por causa', () => {
    assert.equal(FUNDADORES.length, 6);
    const masas = [2.5, 80, 90, 1.5, 40, 6];
    for (let k = 0; k < FUNDADORES.length; k++) {
      const g = genomaFundador(k);
      assert.equal(g.length, GENES_FAUNA);
      assert.equal(FUNDADORES[k]!.masa, masas[k]);
      assert.equal(g[GEN.lnMasa], Math.log(FUNDADORES[k]!.masa));
      assert.equal(g[GEN.acuatico], k === 3 ? 1 : 0);
      for (const gen of g) finito(gen, `gen ${k}`);
      assert.ok(vidaMaxima(FUNDADORES[k]!.masa) > 0);
      assert.ok(huella(FUNDADORES[k]!.masa) > 0);
      assert.ok(velocidadDe(FUNDADORES[k]!.masa, g[GEN.velocidad]!) > 0);
    }
    assert.equal(FUNDADORES[4]!.genes[GEN.carnivoria], 0.96);
    assert.equal(FUNDADORES[5]!.genes[GEN.carnivoria], 0.85);
    assert.throws(() => genomaFundador(6));

    const cache = new CacheCelda();
    const bytesBloque = 256 * (8 + 1);
    assert.equal(cache.get(0), undefined);
    cache.set(1.5, 7);
    assert.equal(cache.get(1.5), 7);
    assert.equal(cache.get(1), undefined);
    assert.equal(cache.bytesReservados(), 0);
    cache.set(-3, 4);
    assert.equal(cache.get(-3), 4);
    assert.equal(cache.bytesReservados(), 0);
    cache.set(0, 1);
    cache.set(255, 2);
    assert.equal(cache.bytesReservados(), bytesBloque);
    assert.equal(cache.get(0), 1);
    assert.equal(cache.get(255), 2);
    cache.set(256, 3);
    assert.equal(cache.bytesReservados(), bytesBloque * 2);
    assert.equal(cache.get(256), 3);
    cache.clear();
    assert.equal(cache.bytesReservados(), 0);
    assert.equal(cache.get(0), undefined);
    assert.equal(cache.get(1.5), undefined);

    const w = mundo();
    const bajas = muertesFaunaPorCausa(w);
    for (const causa of CAUSAS_FAUNA) assert.equal(bajas[causa], 0);
    const mutable = bajas as { inanición: number };
    mutable.inanición = 9;
    assert.equal(muertesFaunaPorCausa(w).inanición, 0);
  });

  test('ventana, umbrales y planes de percepción de personas', () => {
    assert.equal(LADO_VENTANA, 15);
    assert.equal(CELDAS_VENTANA, 225);
    assert.equal(SIN_RUTA, -1);
    assert.equal(FUERA, -2);
    assert.equal(DISTANCIA_VENTANA[CENTRO_VENTANA], 0);
    assert.equal(UMBRAL.comida, 0.025);
    assert.equal(UMBRAL.agua, 0.005);
    assert.equal(UMBRAL.material, 1);
    assert.equal(UMBRAL.vegetacionCultivo, 0.8);
    assert.deepEqual(Object.values(CONSULTA), [0, 1, 2, 3, 4, 5, 6]);
    assert.equal(PLAN.conCerebro, 0);
    assert.equal(PLAN.sinCerebro, 1);
    assert.equal(TERRENOS[0], 'water');
    assert.ok(f32Abajo(UMBRAL.comida) <= UMBRAL.comida);
    assert.ok(Math.abs(f32Abajo(UMBRAL.comida) - UMBRAL.comida) < 1e-6);
    assert.ok(f32Arriba(UMBRAL.vegetacionCultivo) >= UMBRAL.vegetacionCultivo);
    for (const x of [0, 1, 0.025, -1, 0.8]) {
      finito(f32Abajo(x), 'f32 abajo');
      finito(f32Arriba(x), 'f32 arriba');
      assert.ok(f32Abajo(x) <= x);
      assert.ok(f32Arriba(x) >= x);
    }

    const planes = planesPersonas(CAMPOS_PERCEPCION);
    assert.equal(planes.length, 2);
    assert.equal(planes[0]!.id, PLAN.conCerebro);
    assert.equal(planes[1]!.id, PLAN.sinCerebro);
    assert.equal(planes[0]!.transitable.length, 3);
    assert.throws(() => planesPersonas(['terreno']), /comida/);

    const terreno = new Float64Array(256);
    terreno.fill(TERRENOS.indexOf('soil') + 1);
    terreno[(8 << 4) | 9] = TERRENOS.indexOf('water') + 1;
    const pagina: Terreno = {
      paginas: 1, paginaX: Int32Array.of(0), paginaY: Int32Array.of(0),
      versionPagina: Uint32Array.of(1), versionVisible: Uint32Array.of(1), duenoChunk: Int16Array.of(0),
      campos: [...CAMPOS_PERCEPCION],
      celda: (x, y) => (x >= 0 && x < 16 && y >= 0 && y < 16 ? (y << 4) | x : -1),
      chunkDe: () => 0,
      campo: () => terreno,
    };
    const pasos = new Int16Array(CELDAS_VENTANA);
    const celdas = new Int32Array(CELDAS_VENTANA);
    calcularVentana(pagina, 8, 8, planes[0]!.transitable, pasos, celdas, 0);
    assert.equal(pasos[CENTRO_VENTANA], 0);
    assert.equal(pasos[CENTRO_VENTANA + 1], FUERA);
    assert.equal(pasos[CENTRO_VENTANA - 1], 1);
    assert.equal(pasos[CELDAS_VENTANA - 1], FUERA);
    const salida = reservarPercepcion(1, planes);
    sellar(salida, { tick: 7, despacho: 3, slots: new Int32Array(), plan: new Uint16Array() });
    assert.equal(salida.tick, 7);
    assert.equal(salida.despacho, 3);
  });

  test('ventaja, política, observación y daño evitable', () => {
    assert.equal(RASGO_DEL_OFICIO.hunt, 'resilience');
    assert.equal(RASGO_DEL_OFICIO.eat, undefined);
    const iguales = { curiosity: 0.5, sociability: 0.5, industriousness: 0.5, care: 0.5, resilience: 0.5 };
    assert.equal(ventajaComparativa(iguales, 'gather'), 0);
    assert.equal(ventajaComparativa(iguales, 'eat'), 0);
    assert.equal(ventajaComparativa(iguales, 'forage'), 0);
    const cazador = { curiosity: 0, sociability: 0, industriousness: 0, care: 0, resilience: 1 };
    assert.equal(ventajaComparativa(cazador, 'hunt'), 0.8);
    const rasgos = { curiosity: 0.2, sociability: 0.4, industriousness: 0.6, care: 0.8, resilience: 1 };
    const media = (0.2 + 0.4 + 0.6 + 0.8 + 1) / 5;
    const suma = rasgos.curiosity + rasgos.sociability + rasgos.industriousness + rasgos.care + rasgos.resilience - 5 * media;
    assert.ok(Math.abs(suma) < 1e-12);
    assert.equal(ventajaComparativa(rasgos, 'drink'), 0);
    assert.equal(ventajaComparativa(rasgos, 'hunt'), rasgos.resilience - media);

    assert.equal(soaCell(undefined, 0, 0), -1);
    assert.equal(tileIsDesert(tesela(0, 0, { biome: 'desert' }), -1), true);
    assert.equal(tileIsDesert(tesela(0, 0, { biome: 'grassland' }), -1), false);

    const comodo = persona({ hunger: 0, thirst: 0, decisionAt: 0 });
    assert.equal(decideConCerebro(mundo({ tick: 100 }), comodo), false);
    const conPeso = mundo({ tick: 100 });
    const params = structuredClone(DEFAULT_PARAMS);
    params.conducta.politicaPeso = 1;
    setParams(conPeso, params);
    assert.equal(decideConCerebro(conPeso, persona({ hunger: 0.75, thirst: 0.75, decisionAt: 100 })), true);
    assert.equal(decideConCerebro(conPeso, persona({ hunger: 0.76, thirst: 0, decisionAt: 0 })), false);
    assert.equal(decideConCerebro(conPeso, persona({ hunger: 0, thirst: 0.76, decisionAt: 0 })), false);
    assert.equal(decideConCerebro(conPeso, persona({ hunger: 0, thirst: 0, decisionAt: 101 })), false);

    const titular = persona({ id: 'ana' });
    const red = ensurePersonPolicy(mundo({ seed: SEMILLA }), titular);
    const otra = ensurePersonPolicy(mundo({ seed: SEMILLA, people: [titular] }).people.length ? mundo({ seed: SEMILLA }) : mundo(), titular);
    assert.equal(red.genome, ensurePersonPolicy(como<World>({ seed: SEMILLA }), titular).genome);
    assert.equal(red.plasticity, otra.plasticity);
    assert.equal(red.genome.weights.length > 0, true);
    for (const peso of red.genome.weights) acotado(peso, -1, 1, 'peso');
    creditCausalOutcome(mundo({ tick: 20, seed: SEMILLA }), titular, 'rest', 0);
    assert.equal(titular.policyPlasticity!.at, 20);
    assert.equal(titular.policyPlasticity!.body!.length, 4);
    for (const sesgo of titular.policyPlasticity!.bias) acotado(sesgo, -0.5, 0.5, 'sesgo');

    prepararCerebros(
      mundo(), como<VistaMundo>({}),
      { tick: 1, despacho: 0, slots: new Int32Array(0), plan: new Uint16Array(0) },
      () => undefined,
    );
    const gente = persona({ id: 'ana' });
    const util = new Float32Array(POLICY_ACTIONS.length);
    util[0] = 0.25;
    const salida = como<Percepcion>({
      a: POLICY_ACTIONS.length, q: 0, v: 0, tick: 1, despacho: 1, utilidad: util,
      celda: new Int32Array(), pasos: new Int16Array(), valor: new Float32Array(), organismo: new Float64Array(),
    });
    const lote = { tick: 1, slots: Int32Array.of(0), plan: Uint16Array.of(PLAN.conCerebro) };
    const puntuaciones = puntuacionesPercibidas(mundo({ people: [gente] }), lote, salida);
    assert.equal(puntuaciones.get('ana')?.length, POLICY_ACTIONS.length);
    assert.equal(puntuaciones.get('ana')?.[0], 0.25);
    assert.equal(puntuacionesPercibidas(mundo({ people: [gente] }), lote, como<Percepcion>({ ...salida, a: 0 })).size, 0);
    const sinCerebro = { tick: 1, slots: Int32Array.of(0), plan: Uint16Array.of(PLAN.sinCerebro) };
    assert.equal(puntuacionesPercibidas(mundo({ people: [gente] }), sinCerebro, salida).size, 0);

    const observador = persona({ x: 0, y: 0, inventory: 0.1, visited: [], bonds: {}, hunger: 0.2, thirst: 0.2, fatigue: 0.1, energy: 0.8 });
    const obs = localPolicyObservation(mundo(), observador, () => undefined, undefined, undefined, 0, []);
    assert.equal(obs.length, 12);
    for (const valor of obs) acotado(valor, -1, 1, 'observación');

    const primero = persona({ id: 'x', name: 'A' });
    const repetido = persona({ id: 'x', name: 'B' });
    const genteIndice = [primero, repetido, persona({ id: 'y' })];
    const indice = mundo({ people: genteIndice });
    assert.equal(personById(indice, 'x'), primero);
    assert.equal(personById(indice, 'y')?.id, 'y');
    assert.equal(personById(indice, 'z'), undefined);
    genteIndice.push(persona({ id: 'z' }));
    assert.equal(personById(indice, 'z')?.id, 'z');
    const lugar = (id: string): PlaceView => ({ id, name: id, x: 0, y: 0, description: '', gatherings: 0 });
    const lugares = [lugar('p'), lugar('p'), lugar('q')];
    const sitios = mundo({ places: lugares });
    assert.equal(placeById(sitios, 'p'), lugares[0]);
    lugares.push(lugar('r'));
    assert.equal(placeById(sitios, 'r')?.id, 'r');

    const desde = { hunger: 0.2, thirst: 0.3, fatigue: 0.4, energy: 0.5 };
    const hacia = { hunger: 0, thirst: 0, fatigue: 0, energy: 0 };
    assert.equal(copyBody(desde, hacia), hacia);
    desde.hunger = 0.9;
    assert.equal(hacia.hunger, 0.2);
    assert.equal(hacia.thirst, 0.3);

    const bebedor = persona({ thirst: 0.9, x: 1, y: 1, technology: { items: [] } });
    const cuerpo = drinkingBody(mundo({ structures: [], tiles: [] }), bebedor, { x: 1, y: 1 });
    assert.equal(bebedor.thirst, 0.9);
    assert.equal(cuerpo.thirst, 0.9);
    acotado(cuerpo.hunger, 0, 1, 'hambre al beber');
    acotado(cuerpo.energy, 0, 1, 'energía al beber');

    const sano = persona();
    const alto = avoidedDamageScore(sano, 0.5, 0.1, 0);
    const bajo = avoidedDamageScore(sano, 0.2, 0.1, 0);
    assert.ok(alto >= bajo);
    assert.ok(alto > 0 && alto < 3.1);
    assert.equal(avoidedDamageScore(sano, 0.1, 0.5, 0), 0);
    assert.equal(avoidedDamageScore(sano, 0.5, 0.1, TICKS_PER_DAY), 0);
    const critico = persona();
    critico.demography.health = 0;
    assert.equal(avoidedDamageScore(critico, 1, 0, 0), 3.1);
    finito(avoidedDamageScore(sano, 0.5, 0.1, -10), 'retraso negativo');
    assert.equal(PASO, 1);
  });

  test('bordes de hambre, sed, fatiga, energía y temperatura', () => {
    assert.ok(FISIO.foodDemand > 0 && FISIO.foodDemand <= 3);
    assert.ok(FISIO.waterDemand > 0 && FISIO.waterDemand <= 3);
    assert.equal(GENOMA.alleles.length, ALLELE_COUNT);
    const claro = mundo({ weather: 'clear' });
    const lluvia = mundo({ weather: 'rain' });
    const cuerpo = persona({ role: 'neighbor' });
    const dano = (w: World, hambre: number, sed: number, fatiga: number, energia: number, abrigo: number) =>
      bodilyDamage(w, cuerpo, { hunger: hambre, thirst: sed, fatigue: fatiga, energy: energia }, abrigo);

    assert.equal(dano(claro, 0, 0, 0, 1, 0), 0);
    assert.equal(dano(claro, 0.5, 0, 0, 1, 0), 0);
    const hambreAlta = dano(claro, 0.8, 0, 0, 1, 0);
    const hambrePlena = dano(claro, 1, 0, 0, 1, 0);
    assert.ok(hambreAlta > 0);
    assert.ok(hambrePlena > hambreAlta);
    const sedAlta = dano(claro, 0, 0.9, 0, 1, 0);
    const sedPlena = dano(claro, 0, 1, 0, 1, 0);
    assert.ok(sedAlta > 0);
    assert.ok(sedPlena > sedAlta);
    assert.ok(dano(claro, 1, 0, 0.8, 0, 0) >= dano(claro, 1, 0, 0.8, 1, 0));
    assert.ok(dano(claro, 1, 0, 1, 0.5, 0) >= dano(claro, 1, 0, 0, 0.5, 0));
    assert.equal(dano(claro, 0, 0, 0, 1, 0), 0);
    assert.equal(dano(lluvia, 0, 0, 0, 1, 1), 0);
    assert.ok(dano(lluvia, 0, 0, 0, 1, 0) > dano(lluvia, 0, 0, 0, 1, 1));
    for (const valor of [hambreAlta, hambrePlena, sedAlta, sedPlena, dano(lluvia, 0, 0, 0, 1, 0)]) {
      acotado(valor, 0, 1, 'daño de un tick');
    }
    assert.throws(() => dano(claro, -0.1, 0, 0, 1, 0), RangeError);
    assert.throws(() => dano(claro, 1.1, 0, 0, 1, 0), RangeError);
    assert.throws(() => dano(claro, 0, -0.1, 0, 1, 0), RangeError);
    assert.throws(() => dano(claro, 0, 0, 1.5, 1, 0), RangeError);
    assert.throws(() => dano(claro, 0, 0, 0, -0.01, 0), RangeError);

    assert.equal(foodStock(undefined, -1), 0);
    const sinComida = tesela(0, 0);
    delete (sinComida as { food?: number }).food;
    assert.equal(foodStock(sinComida, -1), 0);
    assert.equal(foodStock(tesela(0, 0, { food: 1e6 }), -1), 1e6);
    finito(foodStock(tesela(0, 0, { food: 1e6 }), -1), 'reserva grande');

    const seco = { hunger: 0, thirst: 0, energy: 0, stressEnergy: 0, fatigue: 0 };
    const llano = needRates(claro, false, 0, FISIO, { ...seco });
    const arido = needRates(claro, true, 0, FISIO, { ...seco });
    const mojado = needRates(claro, false, 1, FISIO, { ...seco });
    assert.ok(arido.thirst > llano.thirst);
    assert.ok(mojado.fatigue > llano.fatigue);
    assert.equal(llano.energy, 0.00007);
    assert.equal(llano.stressEnergy, 0.00015);
    assert.equal(llano.fatigue, 0.00009);
    for (const tasas of [llano, arido, mojado]) {
      acotado(tasas.hunger, 0, 1, 'tasa de hambre');
      acotado(tasas.thirst, 0, 1, 'tasa de sed');
      acotado(tasas.fatigue, 0, 1, 'tasa de fatiga');
      finito(tasas.energy, 'tasa de energía');
    }
    const pradera = tesela(0, 0, { biome: 'grassland', terrain: 'soil' });
    const desierto = tesela(0, 0, { biome: 'desert', terrain: 'soil' });
    const una = bodilyNeedRates(claro, pradera, FISIO);
    const dos = bodilyNeedRates(claro, pradera, FISIO);
    assert.notEqual(una, dos);
    assert.equal(una.hunger, dos.hunger);
    assert.ok(bodilyNeedRates(claro, desierto, FISIO).thirst > una.thirst);
    assert.ok(bodilyNeedRates(lluvia, pradera, FISIO).fatigue > una.fatigue);

    const suelo = tesela(0, 0, { terrain: 'soil' });
    const refugio = tesela(0, 0, { terrain: 'shelter' });
    assert.equal(tileExposure(claro, suelo, -1), 0);
    assert.equal(tileExposure(lluvia, suelo, -1), 1);
    assert.equal(tileExposure(lluvia, refugio, -1), 0);
    assert.equal(localRestQuality(claro, persona()), 0.55);
    assert.equal(localRestQuality(lluvia, persona()), 0.2);
    assert.ok(localRestQuality(lluvia, persona()) <= localRestQuality(claro, persona()));

    const punto = { x: 2, y: 3 };
    const conTecho = mundo({
      shelterBenefitEnabled: true,
      structures: [techo(2, 3, 0.8, ['roof'])],
    });
    assert.equal(bodilyShelter(conTecho, punto, () => tesela(2, 3, { terrain: 'shelter' })), 0.8);
    assert.equal(bodilyShelter(conTecho, punto, () => tesela(2, 3, { terrain: 'water' })), 0);
    assert.equal(bodilyShelter(mundo({ shelterBenefitEnabled: false, structures: conTecho.structures }), punto, () => tesela(2, 3, { terrain: 'shelter' })), 0);
    const sinCubierta = mundo({
      shelterBenefitEnabled: true,
      structures: [techo(2, 3, 0.8, ['frame'])],
    });
    assert.equal(bodilyShelter(sinCubierta, punto, () => tesela(2, 3, { terrain: 'shelter' })), 0);
    const roto = mundo({
      shelterBenefitEnabled: true,
      structures: [techo(2, 3, 0.1, ['roof'])],
    });
    assert.equal(bodilyShelter(roto, punto, () => tesela(2, 3, { terrain: 'shelter' })), 0);

    const comida = tesela(0, 0, { food: 1 });
    const racion = immediateMeal(claro, { x: 0, y: 0, inventory: 0, hunger: 0 }, () => comida);
    assert.ok(Math.abs(racion - 0.002625) < 1e-12);
    const deBolsa = immediateMeal(claro, { x: 0, y: 0, inventory: 0.01, hunger: 0.5 }, () => tesela(0, 0, { food: 0 }));
    assert.ok(Math.abs(deBolsa - 0.002) < 1e-12);
    let previo = -1;
    for (const food of [0, 0.001, 0.002, 0.0035]) {
      const ahora = immediateMeal(claro, { x: 0, y: 0, inventory: 0, hunger: 0 }, () => tesela(0, 0, { food }));
      assert.ok(ahora >= previo);
      finito(ahora, 'ración');
      assert.ok(ahora >= 0);
      previo = ahora;
    }
  });

  test('guarda anti-sobrecaza V30.1: abundancia, hambre real y habituación', () => {
    const personasTs = readFileSync(fileURLToPath(new URL('../src/world/decision/personas.ts', import.meta.url)), 'utf8');
    const cazaTs = readFileSync(fileURLToPath(new URL('../src/world/actuar/caza.ts', import.meta.url)), 'utf8');
    assert.match(personasTs, /const abundancia = !cuerpo \|\| \(tile\.fauna \?\? 0\) >= 2 \|\| person\.hunger > 0\.8;/);
    assert.match(cazaTs, /\(a\.habituation \?\? 0\) < 0\.45 \|\| hunger > 0\.78/);

    const casos: Array<[boolean, number, number, number | undefined, boolean]> = [
      [true, 1, 0.3, 0, false],
      [true, 2, 0.3, 0, true],
      [true, 1, 0.81, 0, true],
      [true, 1, 0.8, 0, false],
      [true, 2, 0.3, 0.45, false],
      [true, 2, 0.79, 0.45, true],
      [true, 1, 0.79, 0, false],
      [true, 1, 0.79, 0.9, false],
      [false, 1, 0.1, 0.9, false],
      [false, 0, 0, 0, true],
      [true, 2, 0.3, undefined, true],
    ];
    for (const [cuerpo, faunaCelda, hambre, hab, espera] of casos) {
      assert.equal(admiteCaza(cuerpo, faunaCelda, hambre, hab), espera);
    }
    assert.equal(huntable(fauna({ habituation: 0.449 }), 0), true);
    assert.equal(huntable(fauna({ habituation: 0.45 }), 0.78), false);
    assert.equal(huntable(fauna({ habituation: 0.45 }), 0.78 + 1e-12), true);
    assert.equal(huntable(fauna({ habituation: undefined }), 0), true);
    assert.equal(huntable(fauna({ habituation: 1 }), 0), false);
    assert.equal(huntable(fauna({ habituation: 1 }), 0.79), true);
    assert.equal(huntable(fauna({ habituation: Number.NaN }), 0), false);
    assert.equal(huntable(fauna({ habituation: Number.NaN }), 1), true);

    const cerca = persona({ x: 0, y: 0 });
    const manada = (extra: object = {}) => fauna({
      id: 'ciervo', species: 'deer', health: 1, hunger: 0.2, energy: 0.5, habituation: 0.45, x: 2, y: 0, ...extra,
    });
    assert.equal(canTend(manada(), cerca, 1000), true);
    assert.equal(canTend(manada({ species: 'wolf', id: 'lobo' }), cerca, 1000), false);
    assert.equal(canTend(manada({ habituation: 0.449 }), cerca, 1000), false);
    assert.equal(canTend(manada({ hunger: 0.45 }), cerca, 1000), false);
    assert.equal(canTend(manada({ energy: 0.35 }), cerca, 1000), false);
    assert.equal(canTend(manada({ health: 0 }), cerca, 1000), false);
    assert.equal(canTend(manada({ x: 2, y: 1 }), cerca, 1000), false);
    assert.equal(canTend(manada({ lastTended: 1000 - 479 }), cerca, 1000), false);
    assert.equal(canTend(manada({ lastTended: 1000 - 480 }), cerca, 1000), true);
    assert.equal(canTend(manada({ lastHunted: 1000 - 119 }), cerca, 1000), false);
    assert.equal(canTend(manada({ lastHunted: 1000 - 120 }), cerca, 1000), true);
    assert.equal(isHerdAnimal(fauna({ species: 'deer' })), true);
    assert.equal(isHerdAnimal(fauna({ species: 'boar' })), true);
    assert.equal(isHerdAnimal(fauna({ species: 'hare' })), true);
    assert.equal(isHerdAnimal(fauna({ species: 'wolf' })), false);
    assert.equal(isHerdAnimal(fauna({ species: 'fox' })), false);
    assert.equal(isHerdAnimal(fauna({ species: 'fish' })), false);

    const presa = fauna({ id: 'presa', x: 3, y: 0, health: 1, habituation: 0 });
    const cazador = persona({ x: 0, y: 0, huntingPreyId: 'presa', hunger: 0.2 });
    assert.equal(trackedPrey([presa], cazador)?.id, 'presa');
    assert.equal(trackedPrey([fauna({ id: 'presa', x: 3, y: 0, health: 0, habituation: 0 })], cazador), undefined);
    assert.equal(trackedPrey([fauna({ id: 'presa', x: 8, y: 0, health: 1, habituation: 0 })], cazador), undefined);
    const domestica = fauna({ id: 'presa', x: 1, y: 0, health: 1, habituation: 0.45 });
    assert.equal(trackedPrey([domestica], cazador), undefined);
    assert.equal(trackedPrey([domestica], persona({ x: 0, y: 0, huntingPreyId: 'presa', hunger: 0.79 }))?.id, 'presa');

    const morfologia = { caution: 0.5, size: 0.3, coat: 0.4, defense: 0.2 };
    const lenta = fauna({ genes: { speed: 0 }, morphology: morfologia });
    const novato = persona({ skills: { hunt: 0 }, technology: { items: [] } });
    assert.equal(huntWorkDuration(novato, lenta), 19);
    assert.equal(huntWorkDuration(persona({ skills: { hunt: 1 }, technology: { items: [] } }), lenta), 14);
    assert.equal(huntWorkDuration(novato, fauna({ genes: { speed: 100 }, morphology: morfologia })), 34);
    assert.equal(Number.isInteger(huntWorkDuration(novato, lenta)), true);
  });

  test('movimiento, trabajo, trueque, frontera e interacciones conservan saldos', () => {
    assert.equal(roadEffortFactor(undefined), 1);
    assert.equal(roadEffortFactor({ traffic: 0, paved: 0 }), 1);
    assert.ok(Math.abs(roadEffortFactor({ traffic: 2, paved: 2 }) - 0.45) < 1e-9);
    assert.equal(roadEffortFactor({ traffic: -1, paved: -1 }), 1);
    const medio = roadEffortFactor({ traffic: 0.2, paved: 0.2 });
    assert.ok(medio < 1 && medio > 0.45);
    finito(medio, 'esfuerzo de camino');

    const flojo = persona({ traits: { ...RASGOS, resilience: 0 } });
    const firme = persona({ traits: { ...RASGOS, resilience: 1 } });
    const esfuerzoFlojo = workEffort(flojo, 2);
    const esfuerzoFirme = workEffort(firme, 2);
    assert.ok(esfuerzoFlojo.energy > 0 && esfuerzoFlojo.fatigue > 0);
    assert.ok(esfuerzoFirme.fatigue > 0 && esfuerzoFirme.fatigue < esfuerzoFlojo.fatigue);
    assert.equal(workEffort(flojo, 0).energy, 0);
    assert.equal(forageDuration(persona({ skills: { forage: 0 } })), 18);
    assert.equal(forageDuration(persona({ skills: { forage: 1 } })), 14);
    finito(forageDuration(persona({ skills: { forage: 5 } })), 'forrajeo extremo');
    assert.ok(forageDuration(persona({ skills: {} })) >= 1);
    assert.ok(MIN_FORAGE_STOCK > 0 && FORAGE_AMOUNT > MIN_FORAGE_STOCK);

    const trabajador = persona({ action: 'gather', work: 0, energy: 0.8, fatigue: 0.1, skills: { gather: 0 } });
    const energia = trabajador.energy;
    performWork(mundo({ totals: {} }), trabajador, tesela(0, 0, { wood: 3 }));
    assert.equal(trabajador.work, 1);
    acotado(trabajador.energy, 0, 1, 'energía tras un tick');
    assert.ok(trabajador.energy < energia);
    acotado(trabajador.fatigue, 0.1, 1, 'fatiga tras un tick');
    assert.equal(trabajador.materials.wood, 0);

    const bosque = tesela(1, 2, { wood: 3, stone: 0, vegetation: 0.4 });
    const recolector = persona({ materials: { wood: 0, stone: 0 }, technology: { items: [] } });
    const mundoRecogida = mundo({ totals: {} });
    assert.equal(gatherResources(mundoRecogida, recolector, bosque), true);
    assert.ok(recolector.materials.wood > 0);
    assert.ok(recolector.materials.stone >= 0);
    assert.ok((bosque.wood ?? 0) >= 0 && (bosque.wood ?? 0) < 3);
    assert.ok((mundoRecogida.totals.woodGathered ?? 0) >= 0);
    const escaso = tesela(0, 0, { wood: 0.5, stone: 0, vegetation: 0.2 });
    const manosVacias = persona({ materials: { wood: 0, stone: 0 }, technology: { items: [] } });
    assert.equal(gatherResources(mundo({ totals: {} }), manosVacias, escaso), false);
    assert.equal(manosVacias.materials.wood, 0);
    assert.equal(escaso.wood, 0.5);
    const lleno = persona({ materials: { wood: 12, stone: 0 }, technology: { items: [] } });
    const otraMadera = tesela(0, 0, { wood: 3, stone: 0 });
    assert.equal(gatherResources(mundo({ totals: {} }), lleno, otraMadera), false);
    assert.equal(lleno.materials.wood, 12);
    assert.equal(lleno.materials.stone, 0);

    const pasto = tesela(0, 0, { food: 0.2, vegetation: 0.3 });
    const forrajero = persona({ inventory: 0 });
    const mundoForraje = mundo({ totals: {} });
    assert.equal(forageFood(mundoForraje, forrajero, pasto), true);
    acotado(forrajero.inventory, 0, 0.25, 'inventario');
    assert.ok(pasto.food >= 0 && pasto.food < 0.2);
    assert.ok(pasto.vegetation >= 0);
    assert.ok((mundoForraje.totals.foodHarvested ?? 0) >= 0);
    const colmado = persona({ inventory: 0.3 });
    const intacto = tesela(0, 0, { food: 0.2, vegetation: 0.3 });
    assert.equal(forageFood(mundo({ totals: {} }), colmado, intacto), false);
    assert.equal(colmado.inventory, 0.3);
    assert.equal(intacto.food, 0.2);

    const quimico = persona();
    organicLot(mundo({ tick: 3 }), quimico, 0.2, HUNT_ORGANIC);
    const lote = quimico.compounds![0]!;
    finito(lote.mass, 'masa orgánica');
    assert.ok(lote.mass > 0);
    let fraccion = 0;
    for (const valor of Object.values(HUNT_ORGANIC)) {
      finito(valor, 'fracción');
      assert.ok(valor > 0);
      fraccion += valor;
    }
    assert.ok(Math.abs(fraccion - 1) < 1e-12);
    for (const valor of Object.values(lote.composition)) {
      finito(valor, 'componente');
      assert.ok(valor >= 0);
    }

    const cuentas = mundo({ totals: {} });
    contar(cuentas, 'v23DietaKg', 0);
    contar(cuentas, 'v23DietaKg', -3);
    assert.equal(cuentas.totals.v23DietaKg, undefined);
    contar(cuentas, 'v23DietaKg', 1.5);
    contar(cuentas, 'v23DietaKg', 0.5);
    assert.equal(cuentas.totals.v23DietaKg, 2);

    const quieto = persona({ x: 2, y: 3, target: { x: 2.4, y: 3 } });
    move(mundo(), quieto);
    assert.equal(quieto.x, 2);
    assert.equal(quieto.y, 3);

    const pobre = persona({ inventory: 0.01, hunger: 0.1 });
    share(mundo({ tick: 100 }), pobre);
    assert.equal(pobre.inventory, 0.01);
    const hambriento = persona({ inventory: 0.1, hunger: 0.5 });
    share(mundo({ tick: 100 }), hambriento);
    assert.equal(hambriento.inventory, 0.1);
    const reciente = persona({ inventory: 0.1, hunger: 0.1, lastShared: 80 });
    share(mundo({ tick: 100 }), reciente);
    assert.equal(reciente.inventory, 0.1);
    encounters(mundo({ people: [persona({ role: 'neighbor' })] }));

    const carga = { kg: 1, volumen: 0.2, masaCorporal: 70 };
    const sale = { kg: 0.5, liberaLitros: 0.1 };
    const entra = { kg: 0.4, litros: 0.1 };
    assert.equal(cabeDespuesDeIntercambio(carga, entra, sale), true);
    const kg = carga.kg - sale.kg + entra.kg;
    const litros = carga.volumen - sale.liberaLitros + entra.litros;
    assert.ok(kg >= 0 && litros >= 0);
    assert.ok(kg <= CARGA_MASA * carga.masaCorporal);
    assert.ok(litros <= CARGA_VOLUMEN * carga.masaCorporal / DENSIDAD_CUERPO);
    assert.equal(cabeDespuesDeIntercambio(carga, { kg: 1000, litros: 0.1 }, sale), false);
    assert.equal(cabeDespuesDeIntercambio({ kg: 0, volumen: 0, masaCorporal: 0 }, { kg: 0.1, litros: 0 }, { kg: 0, liberaLitros: 0 }), false);

    const socio = persona();
    marcarTruequePendiente(socio, 5);
    assert.equal(truequePendiente(socio, 5), true);
    assert.equal(truequePendiente(socio, 6), false);
    assert.equal(ENFRIAMIENTO_TRUEQUE, 30);
    assert.equal(ALCANCE_TRUEQUE, 2.5);

    const rastreador = persona({
      huntingPreyId: 'presa-1', ultimaPresa: { x: 4, y: 5, tick: 10, preyId: 'presa-1' },
    });
    assert.equal(tieneRastroPresaVigente(rastreador, 10), true);
    assert.equal(tieneRastroPresaVigente(rastreador, 610), true);
    assert.equal(tieneRastroPresaVigente(rastreador, 611), false);
    assert.deepEqual(destinoRastroPresa(rastreador, 610), { x: 4, y: 5 });
    assert.equal(destinoRastroPresa(rastreador, 611), undefined);
    rastreador.huntingPreyId = 'otra';
    assert.equal(tieneRastroPresaVigente(rastreador, 10), false);
    rastreador.huntingPreyId = undefined;
    rastreador.ultimaPresa = { x: 4, y: 5, tick: 10, preyId: 'uid:9' };
    assert.equal(tieneRastroPresaVigente(rastreador, 10), true);
    rastreador.ultimaPresa = { x: 4, y: 5, tick: 10, preyId: 'animal-1' };
    assert.equal(tieneRastroPresaVigente(rastreador, 10), false);
    abandonarCaza(persona({ huntingPreyId: 'presa-1', ultimaPresa: { x: 1, y: 2, tick: 3, preyId: 'presa-1' } }));
    const suelta = persona({ huntingPreyId: 'presa-1', ultimaPresa: { x: 1, y: 2, tick: 3, preyId: 'presa-1' } });
    abandonarCaza(suelta);
    assert.equal(suelta.huntingPreyId, undefined);
    assert.equal(suelta.ultimaPresa, undefined);

    const explorador = persona({ x: 0, y: 0, heading: 0, id: 'explora', visited: [] });
    const rumbo = explorationTarget(mundo({ noveltyEnabled: false, cooperationEnabled: false, seed: SEMILLA, tick: 4 }), explorador, [
      tesela(4, 0), tesela(0, 4), tesela(1, 0), tesela(10, 0),
    ]);
    assert.equal(rumbo.x, 4);
    assert.equal(rumbo.y, 0);
    assert.equal(explorador.heading, 0);
    const empate = explorationTarget(mundo({ noveltyEnabled: false, cooperationEnabled: false, seed: SEMILLA, tick: 4 }), explorador, [
      tesela(4, 2), tesela(4, 1),
    ]);
    assert.equal(empate.x, 4);
    assert.equal(empate.y, 1);

    const adapta = mundo({ adaptationEnabled: true, cooperationEnabled: false, tick: 80 });
    const aprendiz = persona({ intentContext: 'ready', values: {}, skills: {}, activity: {}, lastPracticeMemory: 80 });
    outcome(adapta, aprendiz, 'gather', 0.2, true);
    assert.equal(aprendiz.lastOutcome, 80);
    acotado(aprendiz.values['ready:gather'] ?? 0, -0.3, 0.3, 'valor');
    assert.ok((aprendiz.skills.gather ?? 0) >= 0.008);
    const habilidad = aprendiz.skills.gather;
    outcome(adapta, aprendiz, 'gather', -10, false);
    acotado(aprendiz.values['ready:gather'] ?? 0, -0.3, 0.3, 'valor negativo');
    assert.equal(aprendiz.skills.gather, habilidad);
    const fijo = mundo({ adaptationEnabled: false, tick: 9 });
    const estatico = persona({ values: { 'ready:rest': 0.1 }, skills: { rest: 0.2 } });
    outcome(fijo, estatico, 'rest', 1, true);
    assert.equal(estatico.lastOutcome, 9);
    assert.equal(estatico.values['ready:rest'], 0.1);
    assert.ok(Math.abs((estatico.skills.rest ?? 0) - 0.208) < 1e-12);

    const ajeno = terrenoDe(1, TERRENOS.indexOf('soil') + 1, 0.2, Number.NaN);
    const vista = { hilo: 0, terreno: ajeno };
    assert.equal(celdaAjena(vista, 0, 0), 0);
    assert.equal(celdaAjena({ hilo: 1, terreno: ajeno }, 0, 0), -1);
    assert.equal(celdaAjena(undefined, 0, 0), -1);
    assert.equal(esCeldaAjena(undefined, 0), false);
    assert.equal(esCeldaAjena(vista, -1), false);
    assert.equal(pisableAjena(vista, 0, 0), true);
    assert.equal(pisableAjena({ hilo: 0, terreno: terrenoDe(1, TERRENOS.indexOf('water') + 1, 0) }, 0, 0), false);
    assert.equal(pisableAjena(undefined, 0, 0), false);
    const lectura = teselaAjena(ajeno, 0);
    assert.equal(lectura.food, 0);
    assert.equal(esTeselaAjena(lectura), true);
    assert.ok((lectura.wood ?? 0) >= 0);
    assert.ok((lectura.drinkingWater ?? 0) >= 0);
    assert.ok((lectura.stone ?? 0) >= 0);
    assert.equal(lectura.terrain, 'soil');
    assert.equal(esTeselaAjena(undefined), false);
    assert.equal(esTeselaAjena(tesela(0, 0)), false);

    const cruzo = persona({ x: 3, y: 4 });
    const frontera = mundo();
    anotarCruce(frontera, cruzo, { x: 1, y: 2 });
    anotarCruce(frontera, cruzo, { x: 8, y: 8 });
    cruzo.x = 9;
    cruzo.y = 9;
    resolverCruces(frontera, () => false);
    assert.equal(cruzo.x, 1);
    assert.equal(cruzo.y, 2);
    const seQueda = persona({ x: 3, y: 4 });
    const otra = mundo();
    anotarCruce(otra, seQueda, { x: 1, y: 2 });
    seQueda.x = 9;
    seQueda.y = 9;
    resolverCruces(otra, () => true);
    assert.equal(seQueda.x, 9);
    assert.equal(seQueda.y, 9);

    const limitante = nutrientePrioritario({ apetito: 0.9, nutriente: 'proteina' }, 0.2, 1e7, 70, 1000);
    assert.equal(limitante, 'proteina');
    assert.equal(nutrientePrioritario({ apetito: 0.1, nutriente: 'P' }, 0.8, 1e7, 70, 1000), null);
  });

  test('doscientas combinaciones extremas quedan finitas y acotadas', () => {
    const barrido = mundo({ structures: [], shelterBenefitEnabled: false });
    const cuerpo = persona({ role: 'neighbor' });
    const descanso = persona({ x: 0, y: 0 });
    const oficio = persona();
    const suelo = tesela(0, 0, { terrain: 'soil', biome: 'grassland', food: 0 });
    const presa: AgenteVisto = {
      ref: 1, uid: 3, persona: false, x: 1, y: 0, d: 1, masa: 2, carnivoria: 0.2, velocidad: 0.4, defensa: 0.1,
      afin: false, pareja: false,
    };
    const tasas = { hunger: 0, thirst: 0, energy: 0, stressEnergy: 0, fatigue: 0 };
    const decision = decisionVacia();
    let vistos = 0;
    for (let i = 0; i < 200; i++) {
      const hambre = HAMBRES[i % 5]!;
      const sed = SEDES[Math.floor(i / 5) % 5]!;
      const fatiga = FATIGAS[Math.floor(i / 25) % 4]!;
      const energia = ENERGIAS[Math.floor(i / 100) % 2]!;
      const cautela = (i % 11) / 10;
      const hab = (i % 7) / 6;
      const masa = FUNDADORES[i % 6]!.masa;
      const genoma = genomaFundador(i % 6);
      const lluvia = i % 2 === 0;
      barrido.weather = lluvia ? 'rain' : 'clear';
      suelo.terrain = i % 4 === 0 ? 'shelter' : 'soil';
      suelo.food = (i % 5) / 4;
      const amenaza = (i % 3) / 2;
      const alarma = i % 2;

      acotado(miedoDe(cautela, hab, amenaza, alarma, 0), 0, 3, 'miedo');
      acotado(habituar(hab, cautela, i % 2 === 0, alarma), 0, 1, 'habituar');
      assert.ok(vidaMaxima(masa) >= 0 && Number.isFinite(vidaMaxima(masa)));
      assert.ok(huella(masa) >= 0 && Number.isFinite(huella(masa)));
      assert.ok(velocidadDe(masa, cautela) > 0 && Number.isFinite(velocidadDe(masa, cautela)));
      acotado(radioVista(cautela), 2, 6, 'vista');
      const distancia = distanciaGenetica(genoma, genomaFundador((i + 1) % 6));
      assert.ok(distancia >= 0 && Number.isFinite(distancia));
      assert.equal(typeof huntable(fauna({ habituation: hab }), unidad(hambre)), 'boolean');
      assert.equal(typeof prefiereCarne(genoma[GEN.carnivoria] ?? 0, 800, 400), 'boolean');
      finito(rendimientoPresa(yoDe(masa, genoma, unidad(hambre), unidad(sed)), { ...presa, d: 1 + (i % 4) }), 'rendimiento');

      const exposicion = tileExposure(barrido, suelo, -1);
      const esperada = suelo.terrain === 'shelter' ? 0 : lluvia ? 1 : 0;
      assert.equal(exposicion, esperada);
      acotado(exposicion, 0, 1, 'exposición');
      acotado(foodStock(suelo, -1), 0, 1, 'comida');
      const tasasAhora = needRates(barrido, i % 3 === 0, exposicion, FISIO, tasas);
      acotado(tasasAhora.hunger, 0, 1, 'hambre de barrido');
      acotado(tasasAhora.thirst, 0, 1, 'sed de barrido');
      acotado(tasasAhora.fatigue, 0, 1, 'fatiga de barrido');
      finito(tasasAhora.energy, 'energía de barrido');
      const dano = bodilyDamage(barrido, cuerpo, {
        hunger: unidad(hambre), thirst: unidad(sed), fatigue: unidad(fatiga), energy: energia,
      }, 0);
      acotado(dano, 0, 1, 'daño de barrido');
      acotado(avoidedDamageScore(cuerpo, unidad(hambre), unidad(sed) * 0.5, 0), 0, 3.1, 'daño evitado');
      const racion = immediateMeal(barrido, { x: 0, y: 0, inventory: 0, hunger: hambre }, () => suelo);
      acotado(racion, 0, 0.01, 'ración de barrido');
      const reposo = localRestQuality(barrido, descanso);
      assert.equal(reposo, lluvia ? 0.2 : 0.55);
      acotado(reposo, 0.2, 0.55, 'reposo');

      oficio.traits.resilience = cautela;
      const esfuerzo = workEffort(oficio, 1);
      assert.ok(esfuerzo.energy >= 0 && Number.isFinite(esfuerzo.energy));
      finito(esfuerzo.fatigue, 'fatiga de oficio');
      assert.ok(esfuerzo.fatigue >= 0 && esfuerzo.fatigue < 0.001);
      const camino = roadEffortFactor({ traffic: (i % 5) / 4, paved: (i % 4) / 3 });
      finito(camino, 'camino');
      assert.ok(camino >= 0.45 - 1e-9 && camino <= 1, 'camino');
      const entraKg = (i % 5) * 0.02;
      const carga = { kg: 0.2, volumen: 0.05, masaCorporal: 70 };
      const sale = { kg: 0.05, liberaLitros: 0.01 };
      const entra = { kg: entraKg, litros: 0.01 };
      const cabe = cabeDespuesDeIntercambio(carga, entra, sale);
      assert.equal(typeof cabe, 'boolean');
      if (cabe) {
        assert.ok(carga.kg - sale.kg + entra.kg >= 0);
        assert.ok(carga.volumen - sale.liberaLitros + entra.litros >= 0);
      }
      const nutriente = nutrientePrioritario(
        { apetito: (i % 5) / 4, nutriente: i % 2 === 0 ? 'proteina' : 'P' },
        unidad(hambre), 1e6, masa, 1000,
      );
      assert.equal(nutriente === null || typeof nutriente === 'string', true);

      const elegida = elegirFaunaV23(
        yoDe(masa, genoma, unidad(hambre), unidad(sed)),
        percepcionV23(lluvia ? 0.2 : 0, unidad(hambre)),
        () => 0.25,
        decision,
      );
      assert.equal(ACCIONES_FAUNA.has(elegida.accion), true);
      finito(elegida.tx, 'tx');
      finito(elegida.ty, 'ty');
      assert.ok(elegida.miedo >= 0 && Number.isFinite(elegida.miedo));
      acotado(elegida.habituacion, 0, 1, 'habituación elegida');
      vistos += 1;
    }
    assert.equal(vistos, 200);
  });
});
