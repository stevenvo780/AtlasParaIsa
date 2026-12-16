/**
 * Noche de ciencia 2026-09-22 — cuatro leyes CANDIDATAS declaradas como parámetros.
 * `docs/ANALISIS-DINAMICAS-2026-09-21.md` mide tres cierres del mundo vigente: la elección
 * de acción se traba en cooperar (97 % de la cooperación es enseñanza), las disputas por
 * recursos no ocurren jamás (conflictos y turnos = 0) y la pertenencia a una comunidad se
 * decide el día 1 y no vuelve a revisarse. Las trece claves nuevas abren esos cerrojos sin
 * decidir por ellos: sus defaults son las constantes que hoy están escritas en el código.
 *
 * Las cifras literales de este fichero se midieron con un script equivalente a `replica()`
 * (Store temporal adjunto y guardado ANTES del primer paso, como `scripts/lab/replica.ts`,
 * para que rijan las leyes de tecnología de producción y no las del catálogo aislado).
 *
 * Reglas 10, etapa 1 (2026-09-22): los defaults de un mundo NUEVO adoptan cinco de estas leyes.
 * Todo este fichero mide las leyes candidatas A PARTIR DEL MUNDO DE ANTES, así que sus réplicas
 * parten de `HISTORICAL_PARAMS` explícitos (`BASE`): «defaults» aquí significa «params históricos».
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Store } from '../src/server/store.js';
import { createWorld, stepWorld, type Person, type World } from '../src/world/index.js';
import { digestoCanonico } from '../src/world/digesto.js';
import { indiceDiversidad } from '../src/world/diversidad.js';
import { cooperationOpportunity, resourceDispute } from '../src/world/society.js';
import { addEvent } from '../src/world/mundo/crear.js';
import { tileAt } from '../src/world/spatial.js';
import { demographicTraits, initialDemography } from '../src/world/demography.js';
import { fertile, reproduce } from '../src/world/demografia/nacer.js';
import { researchTechnology, technologyWorkCost, type TechnologyProgram } from '../src/world/technology.js';
import { resolveTechnologyRecipe } from '../src/world/technology-catalogue.js';
import { DEFAULT_PARAMS, HISTORICAL_PARAMS, PARAM_DESCRIPTORS, PARAM_RANGES, paramsOf, parseParams, setParams, type WorldParams } from '../src/world/params.js';

const BASE = HISTORICAL_PARAMS;

/** Réplica mínima de laboratorio: Store temporal y `save` antes de simular (como
 * `scripts/lab/replica.ts`). Devuelve el mundo y el tick de CADA nacimiento. */
function replicaDetallada(t: { after(callback: () => void): void }, pasos: number, params?: string, seed = 51926, version?: number): { world: World; nacimientos: number[] } {
  const directory = mkdtempSync(join(tmpdir(), 'atlas-leyes-'));
  const store = new Store(join(directory, 'world.sqlite'));
  t.after(() => { store.close(); rmSync(directory, { recursive: true, force: true }); });
  const world = createWorld(seed, parseParams(params, BASE));
  // Reglas 10 corrige el alias del evento `community`; los controles contra `main` corren
  // el mismo mundo etiquetado V9 para comprobar que la historia V9 se reproduce byte a byte.
  if (version !== undefined) world.version = version;
  store.save(world);
  const nacimientos: number[] = [];
  for (let tick = 1; tick <= pasos; tick++) {
    const antes = world.birthCounter;
    stepWorld(world);
    for (let n = antes; n < world.birthCounter; n++) nacimientos.push(world.tick);
  }
  return { world, nacimientos };
}
function replica(t: { after(callback: () => void): void }, pasos: number, params?: string, version?: number): World {
  return replicaDetallada(t, pasos, params, 51926, version).world;
}
/** Como la réplica, pero archivando CADA paso, igual que el servidor: sólo así se oye si
 * una ley reescribe un evento que ya es durable (`Store.save` exige inmutabilidad). */
function replicaConGuardado(t: { after(callback: () => void): void }, pasos: number, params?: string, seed = 51926): { world: World } {
  const directory = mkdtempSync(join(tmpdir(), 'atlas-leyes-durable-'));
  const store = new Store(join(directory, 'world.sqlite'));
  t.after(() => { store.close(); rmSync(directory, { recursive: true, force: true }); });
  const world = createWorld(seed, parseParams(params, BASE));
  store.save(world);
  for (let tick = 1; tick <= pasos; tick++) { stepWorld(world); store.save(world); }
  return { world };
}

/**
 * Digesto del mismo mundo medido con la FORMA de params de `main` (sin las trece claves
 * nuevas). `digestoCanonico` hashea `{world, params}` (T101/T102, docs/REGLAS.md: «añadir
 * configuración cambia su hash aunque el estado físico sea igual»), así que declarar las
 * leyes candidatas mueve el hash completo aunque ninguna actúe. Quitarlas del objeto de
 * params reproduce byte a byte el digesto de `main`: es el control de que el mundo físico
 * no se movió ni un bit.
 */
function digestoConParamsDeMain(world: World): string {
  const vigentes = paramsOf(world);
  const comoMain = structuredClone(HISTORICAL_PARAMS) as unknown as Record<string, unknown>;
  // `social` entero no existe en `main`: con él se van también las claves que las hipótesis de la noche
  // añadieron al grupo (vinculoConvivencia, radioConvivencia y memoriaDisputa, CONFL); con su default no actúan.
  delete comoMain.conducta; delete comoMain.social; delete comoMain.tecnologia;
  // Las claves de natalidad añadidas esa noche tampoco existen en `main`.
  const poblacion = comoMain.poblacion as Record<string, unknown>;
  for (const clave of ['exigeComunidad', 'radioPareja', 'radioLugar', 'comprobacionContinua', 'cortejo', 'radioCortejo', 'natalidadVecindad', 'radioVecindadNatalidad']) delete poblacion[clave];
  delete (comoMain.agua as Record<string, unknown>).memoria;
  for (const clave of ['edadFundadoresMinDias', 'edadFundadoresMaxDias']) delete (comoMain.genes as Record<string, unknown>)[clave];
  setParams(world, comoMain as unknown as WorldParams);
  try { return digestoCanonico(world, { presupuestoMs: 50, senales: ['p95'] }); }
  finally { setParams(world, vigentes); }
}

// V23: sin digestos dorados con valor fijo. «las leyes candidatas apagadas no mueven el mundo» queda como
// reproducibilidad con la forma de params de `main`: dos corridas de lo mismo (misma semilla, un hilo, sin
// tarjeta) dan el mismo digesto físico, y el digesto completo difiere de él sólo por declarar configuración nueva.
test('(i) con los params históricos las leyes candidatas apagadas dejan un mundo reproducible: el digesto físico coincide entre dos corridas', { timeout: 900000 }, t => {
  const a = replica(t, 600, undefined, 9), b = replica(t, 600, undefined, 9);
  const fisico = digestoConParamsDeMain(a);
  assert.equal(digestoConParamsDeMain(b), fisico, 'misma semilla, un hilo: dos corridas dan el mismo estado físico');
  assert.notEqual(digestoCanonico(a), fisico, 'el digesto completo sí cambia, y sólo por declarar configuración nueva (T102)');
});

test('(i) los params históricos declaran las leyes candidatas apagadas y los defaults adoptan sólo las de reglas 10 y 11', t => {
  const world = replica(t, 0, undefined, 9);
  assert.deepEqual(paramsOf(world), HISTORICAL_PARAMS, 'la réplica corre con los params históricos explícitos');
  // Sólo las claves originales de cada ley: las hipótesis posteriores añaden claves a los mismos
  // grupos y comparar el objeto entero rompía el test con cada una sin que nada cambiara.
  assert.equal(HISTORICAL_PARAMS.conducta.habituacion, 0);
  const social = HISTORICAL_PARAMS.social as unknown as Record<string, unknown>;
  for (const [clave, valor] of Object.entries({ maxComunidades: 8, disputaNecesidad: 0.65, disputaEscasez: 1, disputaRadio: 2, disputaDestino: 0.5,
    disputaEspera: 180, ensenanzaRareza: 0, confianzaSalida: 0.35, distanciaAlternativa: 0.2 })) assert.equal(social[clave], valor, `histórico de social.${clave}`);
  const poblacion = HISTORICAL_PARAMS.poblacion as unknown as Record<string, unknown>;
  for (const [clave, valor] of Object.entries({ maxima: 1_000_000, intervaloComprobacionTicks: 120, nacimientosPorComprobacion: 2,
    exigeComunidad: true, radioPareja: 3, radioLugar: 4, comprobacionContinua: false, cortejo: 0, radioCortejo: 24 })) assert.equal(poblacion[clave], valor, `histórico de poblacion.${clave}`);
  // Reglas 10 adopta cinco leyes; reglas 11 adopta además el paquete B de conflicto.
  assert.deepEqual({ ...DEFAULT_PARAMS.poblacion }, { ...HISTORICAL_PARAMS.poblacion, cortejo: 2, radioCortejo: 128, exigeComunidad: false, comprobacionContinua: true });
  assert.deepEqual({ ...DEFAULT_PARAMS.social }, { ...HISTORICAL_PARAMS.social, disputaNecesidad: 0.45, disputaEscasez: 3, disputaRadio: 3, memoriaDisputa: 8 });
  assert.equal(DEFAULT_PARAMS.conducta.habituacion, 0.35);
});

test('(ii) conducta.habituacion=0.35 cambia el mundo y no reduce la diversidad de conducta', { timeout: 600000 }, t => {
  const sin = replica(t, 2400, undefined, 9), con = replica(t, 2400, 'conducta.habituacion=0.35', 9);
  assert.notEqual(digestoCanonico(con), digestoCanonico(sin), 'con 0,35 la saciedad sí elige distinto');

  // Medido (2400 pasos, seed 51926): total 0,3506 → 0,3985 (oficios 0,2742 → 0,4452;
  // conducta 0,4271 → 0,3517). La entropía de oficios sube mucho más de lo que baja la
  // distancia media entre vectores: se reparten más oficios distintos y, por eso mismo,
  // los repertorios se parecen algo más entre sí. Cooperaciones 58 → 90, enseñanzas 49 → 82.
  const base = indiceDiversidad(sin), abierto = indiceDiversidad(con);
  assert.ok(abierto.total >= base.total, `diversidad total ${abierto.total} < ${base.total} con habituacion=0.35`);
  assert.ok(abierto.oficios > base.oficios, `entropía de oficios ${abierto.oficios} <= ${base.oficios}`);
});

const UMBRAL_DISPUTA = 'social.disputaNecesidad=0.45,social.disputaEscasez=3,social.disputaRadio=3';

// Se fijan las condiciones que antes aparecían por azar en una trayectoria concreta.
function disputa(params?: string, desfaseDestino = 0, calma = 180) {
  const world = createWorld(61001, parseParams(params, BASE));
  world.tick = 240;
  const [a, b] = world.people.slice(2, 4) as [Person, Person];
  world.people = [a, b];
  const { x, y } = world.places[0]!;
  tileAt(world, { x, y })!.food = 0.1;
  Object.assign(a, { x, y, target: { x, y }, action: 'eat', hunger: 0.55, thirst: 0.1,
    lastDispute: world.tick - calma, communityId: 'a', bonds: { [b.id]: 0.6 } });
  Object.assign(b, { x: x + 3, y, target: { x: x + desfaseDestino, y }, action: 'eat', hunger: 0.55, thirst: 0.1,
    lastDispute: world.tick - calma, communityId: 'b' });
  resourceDispute(world, a, event => addEvent(world, event));
  return { conflictos: world.totals.conflicts ?? 0, turnos: world.events.filter(event => event.text.includes('acordaron turnarse')).length };
}

test('(iii) necesidad, escasez y distancia deben admitir el mismo reclamo para que produzca un turno', () => {
  assert.deepEqual(disputa(), { conflictos: 0, turnos: 0 });
  for (const clave of ['Necesidad', 'Escasez', 'Radio']) {
    const sinAbrir = UMBRAL_DISPUTA.split(',').filter(param => !param.startsWith(`social.disputa${clave}=`)).join(',');
    assert.deepEqual(disputa(sinAbrir), { conflictos: 0, turnos: 0 }, `el límite histórico de ${clave} sigue en pie`);
  }
  assert.deepEqual(disputa(UMBRAL_DISPUTA), { conflictos: 0, turnos: 1 });
});

/** Ninguna ventana de `intervalo` pasos consecutivos supera el techo por ventana. Basta
 * mirar las ventanas que ARRANCAN en un nacimiento: cualquier otra está contenida en una
 * de ésas o tiene menos nacimientos. */
function techoPorVentana(nacimientos: readonly number[], intervalo = DEFAULT_PARAMS.poblacion.intervaloComprobacionTicks): number {
  return Math.max(0, ...nacimientos.map(inicio => nacimientos.filter(tick => tick >= inicio && tick < inicio + intervalo).length));
}

const DIA = 2400;

test('(viii) abrir el embudo permite nacimientos de parejas fértiles distantes sin levantar el calendario', () => {
  // Tres parejas sin comunidad se tienen confianza a veinte celdas. Cada persona tiene
  // reservas y un lugar cercano. Sus posiciones no dependen de la trayectoria de exploración.
  const nacimientosCon = (params?: string) => {
    const world = createWorld(7, parseParams(params, BASE));
    world.tick = 6000;
    world.people = world.people.slice(2, 8);
    const { x, y } = world.places[0]!;
    world.places = [{ ...world.places[0]!, x, y: y + 1 }];
    for (const [i, p] of world.people.entries()) {
      const traits = demographicTraits(p.genome);
      Object.assign(p, { x: x + (i % 2) * 20, y: y + Math.floor(i / 2),
        communityId: null, hunger: 0.1, thirst: 0.1, fatigue: 0.1, energy: 0.9, inventory: 0.3,
        demography: initialDemography(Math.ceil(traits.maturityAge)),
        lastBirth: world.tick - traits.fertilityCooldown,
        bonds: { [world.people[i ^ 1]!.id]: 0.5 } });
      assert.ok(fertile(world, p));
    }
    const nacimientos: number[] = [];
    const inicio = world.tick;
    const intervalo = BASE.poblacion.intervaloComprobacionTicks;
    for (; world.tick <= inicio + intervalo; world.tick++) {
      const antes = world.birthCounter;
      reproduce(world);
      for (let n = antes; n < world.birthCounter; n++) nacimientos.push(world.tick - inicio);
    }
    assert.equal(world.birthCounter, nacimientos.length);
    return nacimientos;
  };
  const base = 'poblacion.radioLugar=8,poblacion.comprobacionContinua=true';
  assert.deepEqual(nacimientosCon(), []);
  assert.deepEqual(nacimientosCon(`${base},poblacion.radioPareja=28`), [], 'aún se exige comunidad');
  assert.deepEqual(nacimientosCon(`${base},poblacion.exigeComunidad=false,poblacion.radioPareja=6`), [], 'el radio de pareja no alcanza');
  const abierto = nacimientosCon(`${base},poblacion.exigeComunidad=false,poblacion.radioPareja=28`);
  const { intervaloComprobacionTicks, nacimientosPorComprobacion } = BASE.poblacion;
  assert.deepEqual(abierto, [0, 0, intervaloComprobacionTicks]);
  assert.equal(techoPorVentana(abierto), nacimientosPorComprobacion);
});

test('(x) comprobacionContinua no reescribe un evento ya archivado al meter al recién nacido en el censo', { timeout: 900000 }, t => {
  // El evento de fundación de una comunidad comparte el arreglo con `group.members`
  // (society.ts). Con la comprobación periódica el nacimiento cae en el MISMO paso y la
  // extensión viaja con el evento; con `comprobacionContinua` cae 1..119 pasos después y
  // empujar reescribiría un evento ya durable: `Store.save` lo rechaza. La semilla 42 lo
  // reproducía en el paso 167. El censo del grupo tiene que seguir incluyendo a la cría.
  const { world } = replicaConGuardado(t, 400, 'poblacion.comprobacionContinua=true', 42);
  assert.ok(world.birthCounter > 0, 'la semilla 42 tiene que parir dentro de los 400 pasos');
  const censados = world.communities.flatMap(group => group.members);
  for (const person of world.people) if (person.communityId) assert.ok(censados.includes(person.id), `${person.id} no figura en su comunidad`);
});

test('(ix) comprobacionContinua sola cambia el muestreo, no el calendario máximo', { timeout: 900000 }, t => {
  const continua = replicaDetallada(t, DIA, 'poblacion.comprobacionContinua=true');
  // Techo del calendario en 2400 pasos: 2400/120 × 2 = 40. V23: sin topes de fauna, la semilla 51926 pare 6 con la
  // comprobación periódica y 5 con la continua (744da87; hasta 98e750c la continua daba al menos 6): muestrear cada paso cambia la
  // trayectoria y no asegura más nacimientos, así que se exigen los techos y que siga habiendo nacimientos.
  assert.ok(continua.world.birthCounter <= DIA / DEFAULT_PARAMS.poblacion.intervaloComprobacionTicks * DEFAULT_PARAMS.poblacion.nacimientosPorComprobacion,
    `${continua.world.birthCounter} nacimientos superan el techo de 40`);
  assert.ok(continua.world.birthCounter > 0, 'con la comprobación continua sigue naciendo alguien');
  assert.ok(techoPorVentana(continua.nacimientos) <= DEFAULT_PARAMS.poblacion.nacimientosPorComprobacion,
    `alguna ventana de 120 pasos supera el techo: ${JSON.stringify(continua.nacimientos)}`);
});

test('(vii) la tolerancia de destino y la espera actúan cuando el reclamo cruza esos límites', () => {
  const destino = `${UMBRAL_DISPUTA},social.disputaDestino=1.5`;
  const espera = 'social.disputaEspera=60';
  const ambos = `${destino},${espera}`;
  assert.deepEqual(disputa(ambos), disputa(UMBRAL_DISPUTA), 'si ambos criterios ya se cumplen, abrirlos no cambia el turno');
  assert.deepEqual(disputa(destino, 1, 60), { conflictos: 0, turnos: 0 }, 'aún no se cumple la espera de 180');
  assert.deepEqual(disputa(`${UMBRAL_DISPUTA},${espera}`, 1, 60), { conflictos: 0, turnos: 0 }, 'aún no coinciden los destinos');
  assert.deepEqual(disputa(ambos, 1, 60), { conflictos: 0, turnos: 1 });
});

const edge: TechnologyProgram = { inputs: [{ source: 'raw', material: 'stone', mass: 1000 }],
  steps: [{ op: 'form', intensity: 4, shape: 'edge' }, { op: 'compress', intensity: 2 }] };

/** Escena local de dos personas (mismo molde que `tests/cultural-transmission.test.ts`). */
function aula() {
  const world = createWorld(51926), teacher = world.people[2]!, learner = world.people[3]!;
  for (const person of world.people) {
    person.x = 10; person.y = 20; person.target = { x: 10, y: 20 }; person.action = 'rest';
    person.skills = {}; person.materials = { wood: 0, stone: 0 }; person.lastSocial = -30;
    person.energy = 1; person.fatigue = person.hunger = person.thirst = 0; person.decisionAt = 1_000_000;
  }
  for (const person of [teacher, learner]) { person.x = 36; person.y = 12; person.target = { x: 36, y: 12 }; }
  teacher.materials = { wood: 12, stone: 8 };
  const discover = (person: Person, program = edge) => {
    person.technology.project = { kind: 'research', program: structuredClone(program), parents: [], recipeId: null,
      progress: 0, requiredWork: technologyWorkCost(program), energyPaid: 0, startedAt: world.tick };
    while (person.technology.project) { world.tick++; researchTechnology(world, person); }
    return world.technology.recipes.at(-1)!;
  };
  return { world, teacher, learner, discover };
}

test('(iv) social.ensenanzaRareza ordena por difusión cuando el gain empata', () => {
  const { world, teacher, learner, discover } = aula();
  const difundida = discover(teacher);
  const variante = structuredClone(edge); variante.steps[1]!.intensity = 3;
  const rara = discover(teacher, variante);
  // Fixture sintético: mismas capacidades ⇒ el MISMO `gain` (el aprendiz no recuerda nada,
  // así que `powers` es 0 y `gain` es el máximo de las capacidades). Sólo difieren en id y
  // en cuánta gente las conoce; el filtro `gain > 0.12` y los desempates no se tocan.
  Object.assign(resolveTechnologyRecipe(world, rara.id)!.capacities, difundida.capacities);
  world.tick += 30;
  assert.deepEqual(learner.technology.knownRecipes, [], 'el aprendiz no recuerda ninguna de las dos');

  assert.equal(cooperationOpportunity(world, teacher)?.recipeId, difundida.id,
    'con el default 0 el empate lo rompe el beneficio del maestro y luego el id, como siempre');
  for (const person of world.people) if (person !== teacher && person !== learner) person.technology.knownRecipes.push(difundida.id);
  assert.equal(world.people.filter(p => p.technology.knownRecipes.includes(difundida.id)).length, 15);
  assert.equal(world.people.filter(p => p.technology.knownRecipes.includes(rara.id)).length, 1);
  assert.equal(cooperationOpportunity(world, teacher)?.recipeId, difundida.id,
    'la difusión por sí sola no cambia el orden mientras la rareza valga 0');

  setParams(world, parseParams('social.ensenanzaRareza=0.5'));
  assert.equal(cooperationOpportunity(world, teacher)?.recipeId, rara.id,
    'con 0,5 la receta que sólo recuerda el maestro adelanta a la que ya conocen 15 de 16');
});

test('(v) parseParams acota las trece claves nuevas y rechaza lo que cae fuera de rango', () => {
  const claves = ['conducta.habituacion', 'social.disputaNecesidad', 'social.disputaEscasez',
    'social.disputaRadio', 'social.disputaDestino', 'social.disputaEspera',
    'social.ensenanzaRareza', 'social.confianzaSalida', 'social.distanciaAlternativa',
    'poblacion.radioPareja', 'poblacion.radioLugar'] as const;
  assert.deepEqual(claves.map(clave => PARAM_RANGES[clave]),
    [[0, 2], [0.1, 1], [0.1, 20], [1, 8], [0.1, 8], [1, 10000], [0, 5], [0, 1], [0, 1], [1, 32], [1, 64]]);
  for (const clave of claves) {
    const [min, max] = PARAM_RANGES[clave]!;
    assert.throws(() => parseParams(`${clave}=${min - 0.05}`), /rango/i, `${clave} por debajo del mínimo`);
    assert.throws(() => parseParams(`${clave}=${max + 0.05}`), /rango/i, `${clave} por encima del máximo`);
    assert.throws(() => parseParams(`${clave}=mucho`), /num[ée]ric/i, `${clave} no numérico`);
    // Los extremos sí son legales.
    assert.equal(valor(parseParams(`${clave}=${min}`), clave), min, `${clave} en su mínimo`);
    assert.equal(valor(parseParams(`${clave}=${max}`), clave), max, `${clave} en su máximo`);
  }
  // La espera se compara con `world.tick`: es entera, y un decimal se rechaza al parsear.
  assert.throws(() => parseParams('social.disputaEspera=1.5'), /entero/i);
  assert.equal(parseParams('social.disputaEspera=60').social.disputaEspera, 60);
  assert.equal(parseParams('social.disputaDestino=1.5').social.disputaDestino, 1.5);
  // Los dos interruptores del embudo son booleanos estrictos: nada de 0/1 ni 'False'.
  for (const clave of ['poblacion.exigeComunidad', 'poblacion.comprobacionContinua'] as const) {
    assert.equal(PARAM_DESCRIPTORS[clave]!.kind, 'boolean');
    for (const malo of ['0', '1', 'False', 'si', '']) assert.throws(() => parseParams(`${clave}=${malo}`), /true o false/, `${clave}=${malo}`);
    assert.equal(valorBooleano(parseParams(`${clave}=false`), clave), false);
    assert.equal(valorBooleano(parseParams(`${clave}=true`), clave), true);
  }
  assert.throws(() => parseParams('conducta.inexistente=1'), /desconocid/i);
  assert.throws(() => parseParams('poblacion.inexistente=1'), /desconocid/i);
  assert.throws(() => parseParams('social.disputa=1'), /desconocid/i);
  assert.equal(parseParams('social.disputaRadio=8,conducta.habituacion=2').social.disputaRadio, 8);
});

test('(vi) una instantánea anterior a estas leyes las completa con sus valores históricos (patrón T102, reglas 10)', t => {
  const directory = mkdtempSync(join(tmpdir(), 'atlas-leyes-snapshot-'));
  const path = join(directory, 'world.sqlite'), store = new Store(path);
  t.after(() => { store.close(); rmSync(directory, { recursive: true, force: true }); });
  store.save(createWorld(51926, parseParams('agua.cuencas=0.8,social.disputaRadio=4')));
  const saved = JSON.parse((store.db.prepare('SELECT body FROM snapshots WHERE slot=0').get() as { body: string }).body);
  assert.equal(saved.params.social.disputaRadio, 4, 'las claves nuevas viajan en la instantánea como cualquier otra');
  delete saved.params.conducta; delete saved.params.social; // Instantánea escrita antes de esta ley.
  const body = JSON.stringify(saved);
  store.db.prepare('UPDATE snapshots SET body=?,digest=? WHERE slot=0').run(body, createHash('sha256').update(body).digest('hex'));

  const reopened = new Store(path);
  t.after(() => reopened.close());
  const vigentes = paramsOf(reopened.load()!.world);
  // El mundo se creó con los defaults NUEVOS (habituación 0,35), pero su instantánea no nombra
  // `conducta`: al recargar rige el valor histórico 0, nunca el default de un mundo nuevo.
  assert.deepEqual(vigentes.conducta, HISTORICAL_PARAMS.conducta);
  assert.equal(vigentes.conducta.habituacion, 0);
  assert.deepEqual(vigentes.social, HISTORICAL_PARAMS.social, 'sin campo se rellena con el comportamiento de siempre');
  assert.equal(vigentes.poblacion.cortejo, DEFAULT_PARAMS.poblacion.cortejo, 'lo que la instantánea sí nombra se conserva tal cual');
  assert.equal(vigentes.agua.cuencas, 0.8, 'y los overrides históricos sobreviven intactos');
});

function valor(params: WorldParams, clave: string): number {
  const [seccion, hoja] = clave.split('.') as ['conducta' | 'social' | 'poblacion', string];
  return (params[seccion] as unknown as Record<string, number>)[hoja]!;
}
function valorBooleano(params: WorldParams, clave: string): boolean {
  return (params.poblacion as unknown as Record<string, boolean>)[clave.split('.')[1]!]!;
}
