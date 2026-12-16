/**
 * V36: el legado de un plano nacido en otro dueño se archiva al reunir y se recupera de SQLite
 * sin reencolar la baja; generación, fecha del padre o autoría inválidas se rechazan.
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import { Store } from '../src/server/store.js';
import { escalon } from '../src/shared/interruptores.js';
import type { LegacyRecord } from '../src/shared/demography.js';
import type { BlueprintView } from '../src/shared/life.js';
import { createWorld, type Person, type World } from '../src/world/index.js';
import { blueprintCap, blueprintCost, type PlanoObra } from '../src/world/inventions.js';
import { advancePopulation, RECENT_LEGACY_COUNT, retainLegacy } from '../src/world/lineage.js';
import { Contadores } from '../src/world/motor/contadores.js';
import { RegistroContenido } from '../src/world/motor/registro.js';
import { baseReunionDe, cabeceraDe, parteCorteDeConVistas, reunir } from '../src/world/motor/reunir.js';
import { appendWorldEvent } from '../src/world/mundo/crear.js';
import { DEFAULT_PARAMS, paramsOf, parseParams, setParams } from '../src/world/params.js';
import { bindWorldContext } from '../src/world/spatial.js';

const TICK = 202600;
const RECHAZO = /Generación, orden temporal o autoría de un plano derivado/;

function epoca(material: boolean, prepararBase?: (mundo: World) => void) {
  const params = material
    ? parseParams(undefined, DEFAULT_PARAMS, { v23: { ...escalon('duenos'), guardadoCompleto: false }, motor: { hilos: 2 } })
    : DEFAULT_PARAMS;
  const local = createWorld(51926, params);
  local.tick = TICK;
  local.shelterBenefitEnabled = false;
  for (const persona of local.people) persona.bornAt = TICK - persona.demography.age;
  prepararBase?.(local);
  const cabecera = structuredClone(cabeceraDe(local));
  const remoto = structuredClone(cabecera);
  setParams(remoto, paramsOf(local));
  const contadores = new Contadores(2, { uid: local.siguienteUid, suceso: local.eventCounter, comunidad: local.communityCounter,
    estructura: local.structureCounter });
  const corte = () => reunir(local, baseReunionDe(cabecera), [parteCorteDeConVistas(structuredClone(remoto), false)],
    contadores.siguientes(), false, false);
  return { local, remoto, corte };
}

function planoObra(mundo: World, registro: RegistroContenido, autor: string, codigo: number, padre = mundo.blueprints[0]!) {
  const planoMaterial: PlanoObra = { area: 1 + codigo % 4, compacto: true, forma: codigo };
  const { area, compacto, forma } = planoMaterial;
  const serial = registro.insertarNuevo(new TextEncoder().encode(JSON.stringify(['obra-v23', area, compacto, forma])), () => true);
  assert.ok(serial !== undefined);
  const plano = { ...padre, id: `blueprint-obra-${serial}`, inventorId: autor, generation: padre.generation + 1,
    tick: mundo.tick, parents: [padre.id], cost: { wood: 0, stone: 0, work: 0 }, planoMaterial };
  mundo.blueprints.push(plano);
  mundo.blueprintCounter = Math.max(mundo.blueprintCounter, serial);
  return plano;
}

function muere(dueno: World, autor: Person, cronica = dueno) {
  autor.demography.health = 1e-10;
  autor.thirst = 1;
  autor.energy = 0;
  autor.inventory = 0;
  autor.materials = { wood: 0, stone: 0 };
  for (const persona of dueno.people) persona.demography.age--;
  advancePopulation(dueno, { emit: evento => { appendWorldEvent(cronica, evento); } });
  const registro = dueno.retiredLegacy.find(p => p.id === autor.id);
  assert.ok(registro);
  return registro;
}

function llenarVentanaReciente(dueno: World, registro: LegacyRecord) {
  for (let i = 0; i < RECENT_LEGACY_COUNT; i++) {
    dueno.retiredLegacy.push({ ...registro, id: `a-${i}`, diedAt: dueno.tick });
    dueno.demographyDynamics.deaths++;
    dueno.demographyDynamics.causes[registro.cause]++;
  }
  retainLegacy(dueno);
  assert.ok(!dueno.legacy.some(p => p.id === registro.id));
}

for (const destino of [0, 1]) test(`T202600: el dueño ${destino} archiva al autor de un plano creado en otro dueño`, t => {
  const store = new Store(':memory:');
  t.after(() => store.close());
  const compartido = new RegistroContenido(2);
  const remotoRegistro = new RegistroContenido(compartido.memoria!);
  const { local, remoto, corte } = epoca(true, mundo => {
    for (let i = 1; i < 400; i++) planoObra(mundo, compartido, mundo.people[0]!.id, i);
  });
  const autor = local.people[2]!;
  assert.equal(blueprintCap(local), Infinity);
  assert.equal(local.blueprints.length, 400);
  const escritor = destino === 0 ? remoto : local;
  const receptor = destino === 0 ? local : remoto;
  if (escritor === remoto) remoto.people.push(...local.people.splice(2, 1));
  const hijo = planoObra(escritor, escritor === local ? compartido : remotoRegistro, autor.id, 400, escritor.blueprints.at(-1)!);
  receptor.people.push(...escritor.people.splice(escritor.people.indexOf(autor), 1));
  const baja = muere(receptor, autor, local);
  llenarVentanaReciente(receptor, baja);
  if (receptor === remoto) remoto.people.push(...local.people.splice(2, 1));
  const otroPlano = planoObra(receptor, receptor === local ? compartido : remotoRegistro, receptor.people[0]!.id, 401);
  const reunido = corte();
  assert.deepEqual(reunido.retiredLegacy.find(p => p.id === autor.id), baja);
  store.save(reunido);
  assert.equal(receptor.legacy.length, RECENT_LEGACY_COUNT);
  const recarga = store.load()!.world;
  assert.equal(recarga.tick, TICK);
  assert.equal(recarga.blueprints.length, 402);
  assert.deepEqual(recarga.blueprints.find(p => p.id === hijo.id), hijo);
  assert.deepEqual(recarga.blueprints.find(p => p.id === otroPlano.id), otroPlano);
  assert.equal(recarga.blueprintCounter, receptor.blueprintCounter);
  assert.deepEqual(recarga.legacy.find(p => p.id === autor.id), baja);
  assert.deepEqual(store.loadLegacy(autor.id), baja);
});

test('el corte siguiente recupera de SQLite la baja ya confirmada sin volver a encolarla', t => {
  const store = new Store(':memory:');
  t.after(() => store.close());
  const { local, remoto, corte } = epoca(false);
  const autor = local.people[2]!;
  const components = ['frame', 'roof', 'cistern'] as const;
  const plano: BlueprintView = { ...local.blueprints[0]!, id: 'blueprint-1', inventorId: autor.id, generation: 1,
    parents: ['blueprint-base'], tick: TICK, components: [...components], cost: blueprintCost(components) };
  remoto.blueprints.push(plano);
  remoto.blueprintCounter = 1;
  const baja = muere(local, autor);
  const confirmado = corte();
  store.save(confirmado);
  // Como tras el acuse durable, los heaps vacían sus colas. El dueño 0
  // sigue sin conocer el plano remoto cuando llegan nuevas bajas.
  local.retiredLegacy = [];
  local.chronicleJournal = confirmado.chronicleJournal;
  bindWorldContext(local, store.context);
  local.tick++;
  remoto.tick++;
  for (const persona of local.people) persona.demography.age++;
  llenarVentanaReciente(local, baja);
  const reunido = corte();
  assert.equal(reunido.retiredLegacy.length, RECENT_LEGACY_COUNT);
  assert.ok(!reunido.retiredLegacy.some(p => p.id === autor.id));
  store.save(reunido);
  const recarga = store.load()!.world;
  assert.deepEqual(recarga.legacy.find(p => p.id === baja.id), baja);
  assert.deepEqual(recarga.blueprints.at(-1), plano);
  assert.equal(recarga.demographyDynamics.deaths, RECENT_LEGACY_COUNT + 1);
});

test('SQLite rechaza generación, fecha del padre y autoría inválidas tras reunir', t => {
  const store = new Store(':memory:');
  t.after(() => store.close());
  const registro = new RegistroContenido(2);
  const { local, remoto, corte } = epoca(true, mundo => planoObra(mundo, registro, mundo.people[0]!.id, 1));
  const padre = local.blueprints[1]!;
  const autor = local.people[2]!.id;
  const hijo = planoObra(remoto, new RegistroContenido(registro.memoria!), autor, 2, padre);
  const baja = muere(local, local.people[2]!);
  llenarVentanaReciente(local, baja);
  const corruptos: Partial<BlueprintView>[] = [
    { generation: hijo.generation + 1 },
    { tick: padre.tick - 1 },
    { inventorId: 'autor-ausente' },
  ];
  for (const cambio of corruptos) {
    remoto.blueprints[2] = { ...hijo, ...cambio };
    assert.throws(() => store.save(corte()), RECHAZO);
  }
  // Un registro real de otro tick tampoco acredita una acción posterior.
  local.retiredLegacy[0] = { ...baja, diedAt: TICK - 1 };
  remoto.blueprints[2] = hijo;
  assert.throws(() => store.save(corte()), RECHAZO);
  assert.equal(store.load(), null);
});
