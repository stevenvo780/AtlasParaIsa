/**
 * V25 P2: caza con rastro y carne real, ayuda de obra que solo cuenta si avanza, y trueque atómico del mismo dueño.
 * La fauna saciada descansa, el balance de materia cierra exacto y el motor con verificar no acusa violaciones.
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import { codigoForma } from '../src/shared/materia.js';
import { escalon } from '../src/shared/interruptores.js';
import { TOTAL_CAZA_KG, esCarneACuestas, hayTruequeMaterial, trocarMaterialMismoDueno } from '../src/world/actuar/recursos.js';
import { move } from '../src/world/actuar/mover.js';
import { performWork, tieneRastroPresaVigente, destinoRastroPresa } from '../src/world/actuar/trabajo.js';
import { harvestAt, syncFauna } from '../src/world/animals.js';
import { choose } from '../src/world/decision/personas.js';
import {
  AREA_CELDA, decisionVacia, elegirFaunaV23, type AgenteVisto, type CeldaVista, type PercepcionFaunaV23, type YoFauna,
} from '../src/world/decision/fauna.js';
import { createWorld, stepWorld, tileAt } from '../src/world/index.js';
import { comprobarInvariantes } from '../src/world/invariantes.js';
import { celdaPendienteDe, contribuirAyudaObraMaterial, puedeAyudarObraMaterial } from '../src/world/inventions.js';
import { FUNDADORES, genomaFundador } from '../src/world/ley-fauna.js';
import { masaDe, reservaJ } from '../src/world/materia/cuerpo.js';
import { CARGA_VOLUMEN, DENSIDAD_CUERPO } from '../src/shared/naturaleza.js';
import { ErrorFatalMotor } from '../src/world/paralelo/barrera.js';
import { conservacion, sustanciasDe } from '../src/world/materia/ley-mundo.js';
import { celdaObra, estadoObra } from '../src/world/materia/piezas.js';
import { Parte, Rol, type LoteRef } from '../src/world/materia/tipos.js';
import { ctxMateriaDe, refDeOrganismo, type CtxLeyMateria } from '../src/world/motor/acceso.js';
import { duenoSi } from '../src/world/motor/contexto.js';
import { distance } from '../src/world/mundo/geometria.js';
import { slotDe, unSoloDueno } from '../src/world/motor/contratos.js';
import { crearMotor } from '../src/world/motor/coordinador.js';
import { addEvent } from '../src/world/mundo/crear.js';
import type { Person, World } from '../src/world/mundo/tipos.js';
import { parseParams, paramsOf, ley } from '../src/world/params.js';
import { personaMovida } from '../src/world/rejilla.js';
import { aplicarEfectoSocial, cooperate, cooperationOpportunity } from '../src/world/society.js';
import { chunkKey } from '../src/world/terrain.js';

const SEMILLA = 51926;
const MG_A_KG = 1e-6;
const emitir = (m: World) => (e: Parameters<typeof addEvent>[1]) => addEvent(m, e);

// ── Escenas ──────────────────────────────────────────────────────────────────────────────────────────────────

/** Mundo V23 con obra, un solo dueño, sin motor: lo que hace falta para llamar a las leyes una a una. */
function escena(v23 = escalon('intentos')) {
  const mundo = createWorld(7, parseParams({ v23, motor: { hilos: 1, gpu: [] }, construccion: { modular: true } }));
  stepWorld(mundo);
  const c = ctxMateriaDe(mundo), vecinos = mundo.people.filter(p => p.role === 'neighbor');
  return { mundo, c, a: vecinos[0]!, b: vecinos[1]! };
}

/** El frente lee lo que se escribió en la persona: hay que republicarlo tras moverla a mano. */
function colocar(mundo: World, persona: Person, x: number, y: number): void {
  Object.assign(persona, { x, y });
  personaMovida(mundo, persona);
}
function publicar(mundo: World): void {
  const d = duenoSi(mundo)!;
  d.publicarFilas(); d.publicarFrente();
}
const kgPorCuanto = (c: CtxLeyMateria, esp: number): number => c.quimica.sustancia(esp).masa * MG_A_KG;

/** Un lote de `unidades` (de 5 kg) de la sustancia `esp` a cuestas de `persona`, sacado del stock del laboratorio. */
function lote(c: CtxLeyMateria, persona: Person, esp: number, unidades: number, forma = 0): LoteRef {
  const l = c.materia.nuevo(Rol.Objeto, -1, forma);
  c.materia.fuente(l, Float64Array.of(esp, Math.round(unidades * 5 / kgPorCuanto(c, esp))), c.libro);
  (persona.carga ??= []).push(l);
  return l;
}
const CUCHILLO = codigoForma({ largo: .4, ancho: .08, grueso: .015, hueco: 0, filo: .9 });
const JARRA = codigoForma({ largo: .15, ancho: .12, grueso: .14, hueco: .7, filo: 0 });

function balance(c: CtxLeyMateria) { const { esperado, hallado } = conservacion(c); return { esperado, hallado }; }
function cuadra(c: CtxLeyMateria): void { const { esperado, hallado } = balance(c); assert.deepEqual(hallado, esperado); }

// ── 1. Caza: el cazador llega de verdad al cadáver ───────────────────────────────────────────────────────────

async function escenaCaza(t: test.TestContext) {
  const m = createWorld(SEMILLA, parseParams({ v23: escalon('intentos'), motor: { hilos: 1, gpu: [] } }));
  const motor = crearMotor(m, unSoloDueno(SEMILLA));
  t.after(() => motor.cerrar());
  motor.paso([]);
  const c = ctxMateriaDe(m), cazador = m.people[0]!, presa = m.animals.find(a => tileAt(m, a)?.terrain !== 'water')!;
  // A una celda de la presa, dentro del alcance de la mano.
  const vecina = [[1, 0], [-1, 0], [0, 1], [0, -1]].map(([dx, dy]) => tileAt(m, { x: presa.x + dx!, y: presa.y + dy! }))
    .find(tl => tl && tl.terrain !== 'water')!;
  assert.ok(vecina);
  Object.assign(cazador, { action: 'hunt', huntingPreyId: presa.id, hunger: 0.8, target: { x: vecina.x, y: vecina.y }, work: 0, command: null });
  colocar(m, cazador, vecina.x, vecina.y);
  publicar(m);
  return { m, c, cazador, presa, vecina };
}

test('caza V23: la presa muere a una celda, el cazador camina hasta el cadáver y recoge carne real', async t => {
  const { m, c, cazador, presa } = await escenaCaza(t);
  performWork(m, cazador, tileAt(m, cazador)!);              // golpea desde donde está: recuerda dónde cae
  harvestAt(m, presa, cazador.id, undefined, presa.id);       // muere en su celda, a una celda del cazador
  publicar(m);
  assert.ok(Math.hypot(presa.x - cazador.x, presa.y - cazador.y) <= 1.5);
  const caza0 = m.totals[TOTAL_CAZA_KG] ?? 0, antes = balance(c);

  performWork(m, cazador, tileAt(m, cazador)!);
  assert.deepEqual(cazador.target, { x: presa.x, y: presa.y }, 'va a la celda del cadáver');
  // Antes se borraba el rastro al fijar el destino: el tick siguiente, aún en camino, daba la caza por perdida.
  performWork(m, cazador, tileAt(m, cazador)!);
  assert.equal(cazador.huntingPreyId, presa.id, 'sigue con la caza mientras camina');
  assert.deepEqual(cazador.target, { x: presa.x, y: presa.y });
  assert.ok(!/se perdió de vista/.test(cazador.reason));
  assert.equal(m.totals[TOTAL_CAZA_KG] ?? 0, caza0, 'todavía no ha cogido nada');

  for (let i = 0; i < 4 && (cazador.x !== presa.x || cazador.y !== presa.y); i++) move(m, cazador);
  assert.deepEqual({ x: cazador.x, y: cazador.y }, { x: presa.x, y: presa.y });
  performWork(m, cazador, tileAt(m, cazador)!);
  assert.ok((m.totals[TOTAL_CAZA_KG] ?? 0) > caza0, 'v23CazaKg crece');
  const carne = (cazador.carga ?? []).filter(l => esCarneACuestas(cazador, l));
  assert.ok(carne.length > 0 && carne.every(l => c.materia.propio(l) && c.materia.vista(l).masa > 0), 'carne real a cuestas, marcada');
  assert.equal(cazador.huntingPreyId, undefined);
  // La carne sale del cadáver: ni átomos ni julios nuevos.
  assert.deepEqual(balance(c).hallado.length, antes.hallado.length);
  cuadra(c);
});

test('caza V23: un rastro de más de 600 ticks se da por perdido y el fallo es limpio', async t => {
  const { m, c, cazador, presa } = await escenaCaza(t);
  performWork(m, cazador, tileAt(m, cazador)!);
  harvestAt(m, presa, cazador.id, undefined, presa.id);
  publicar(m);
  m.tick += 601;
  const caza0 = m.totals[TOTAL_CAZA_KG] ?? 0;
  performWork(m, cazador, tileAt(m, cazador)!);
  assert.equal(cazador.huntingPreyId, undefined, 'cierra la caza');
  assert.equal(m.totals[TOTAL_CAZA_KG] ?? 0, caza0);
  assert.ok((cazador.carga ?? []).every(l => !esCarneACuestas(cazador, l)));
  assert.match(cazador.reason, /se perdió de vista/);
  cuadra(c);
});


// ── 1b. Caza: guarda de densidad antes del plan y rastro atado a la presa ────────────────────────────────────

/** Mundo con fauna V23 y un claro de pradera de 15×15 alrededor de la persona; sin motor: `choose` y `performWork` a mano. */
function escenaDensidad(emergente = true) {
  const m = createWorld(SEMILLA, parseParams({ quimica: { emergente }, v23: escalon('fauna') }));
  stepWorld(m);
  Object.assign(m, { weather: 'clear', adaptationEnabled: false, cooperationEnabled: false, reproductionEnabled: false });
  m.places = []; m.structures = []; m.memories = []; m.invitations = [];
  const persona = m.people[2]!, plantilla = m.animals[0]!;
  m.people = [persona];
  const cx = persona.x, cy = persona.y;
  for (let dy = -7; dy <= 7; dy++) for (let dx = -7; dx <= 7; dx++) {
    const t = tileAt(m, { x: cx + dx, y: cy + dy });
    if (t) Object.assign(t, { terrain: 'meadow', biome: 'grassland', food: 0, drinkingWater: 0, wood: 0, stone: 0, fauna: 0, species: undefined });
  }
  const animal = (id: string, dx: number): typeof plantilla => ({
    ...structuredClone(plantilla), id, species: 'deer', x: cx + dx, y: cy, target: { x: cx + dx, y: cy }, health: 1, hunger: 0.2,
    energy: 0.8, fatigue: 0.1, habituation: 0, morphology: { caution: 0.3, size: 0.5, coat: 0.5, defense: 0.3 },
    lastTended: undefined, lastHunted: undefined,
    cuerpo: structuredClone(plantilla.cuerpo), fauna: { ...structuredClone(plantilla.fauna!), habituacion: 0 },
  });
  Object.assign(persona, { target: { x: cx, y: cy }, action: 'explore', work: 0, decisionAt: 0, hunger: 0.7, thirst: 0.05,
    fatigue: 0, energy: 0.95, inventory: 0, compounds: undefined, huntingPreyId: undefined, command: null, controlMode: 'auto' });
  return { m, persona, animal, cx, cy };
}

test('caza autónoma V23: la celda con el último animal no eclipsa otra pagable con ≥ 2 animales', () => {
  const { m, persona, animal, cx, cy } = escenaDensidad();
  m.animals = [animal('a-solo', 1), animal('b-1', 2), animal('b-2', 2)];
  syncFauna(m.tiles, m.animals);
  assert.ok(persona.cuerpo && ley(m, 'fauna') && persona.hunger < 0.8);
  choose(m, persona);
  assert.equal(persona.action, 'hunt');
  assert.deepEqual(persona.target, { x: cx + 2, y: cy }, 'elige la celda de dos, no la del último animal');
  assert.equal(persona.huntingPreyId, 'b-1');
});

test('caza autónoma V23: sin ninguna celda con ≥ 2 animales no hay presa y no se inhibe buscar fauna ajena ni comida', () => {
  const { m, persona, animal } = escenaDensidad();
  m.animals = [animal('a-solo', 1), animal('c-solo', 3)];
  syncFauna(m.tiles, m.animals);
  persona.hunger = 0.7;
  // Sin comida accesible en su celda ni alrededor: lo que decide no puede ser comer ni cosechar allí.
  assert.equal(tileAt(m, persona)?.food ?? 0, 0);
  choose(m, persona);
  assert.notEqual(persona.action, 'hunt', 'no caza el último animal de una celda con hambre moderada');
  assert.notEqual(persona.action, 'forage', 'sin comida en la celda no puede cosechar: lo que hace es buscar');
  assert.equal(persona.huntingPreyId, undefined);
  assert.equal(tieneRastroPresaVigente(persona, m.tick), false, 'sin presa tampoco hay rastro');
});

test('caza V23 con la ley de fauna: la presa elegida queda atada a la decisión y otra acción la suelta', () => {
  const { m, persona, animal } = escenaDensidad(false);   // sin `quimica.emergente`: antes solo ese camino ataba la presa
  m.animals = [animal('b-1', 2), animal('b-2', 2)];
  syncFauna(m.tiles, m.animals);
  assert.ok(ley(m, 'fauna') && !paramsOf(m).quimica.emergente);
  choose(m, persona);
  assert.equal(persona.action, 'hunt');
  assert.equal(persona.huntingPreyId, 'b-1');
  // Pasa a otra cosa (p. ej. beber): la presa deja de estar atada.
  persona.command = { order: 'rest', x: persona.x, y: persona.y }; persona.controlMode = 'directed'; persona.decisionAt = 0;
  choose(m, persona);
  assert.notEqual(persona.action, 'hunt');
  assert.equal(persona.huntingPreyId, undefined);
});

test('caza V23: tras dejar el cadáver A (a beber) y elegir otra presa B no vuelve al cadáver viejo', async t => {
  const { m, c, cazador, presa } = await escenaCaza(t);
  performWork(m, cazador, tileAt(m, cazador)!);              // golpea a A: recuerda dónde está
  harvestAt(m, presa, cazador.id, undefined, presa.id);       // A muere a una celda
  publicar(m);
  assert.ok(Math.hypot(presa.x - cazador.x, presa.y - cazador.y) <= 1.5);
  // Deja el cadáver para beber (`choose` limpia la presa) y más tarde elige cazar otra, B, que ya no se ve.
  Object.assign(cazador, { action: 'drink', huntingPreyId: undefined });
  Object.assign(cazador, { action: 'hunt', huntingPreyId: 'animal-b-ya-no-existe', work: 0 });
  const antes = { x: cazador.x, y: cazador.y }, caza0 = m.totals[TOTAL_CAZA_KG] ?? 0;
  performWork(m, cazador, tileAt(m, cazador)!);
  assert.deepEqual({ x: cazador.x, y: cazador.y }, antes);
  assert.notDeepEqual(cazador.target, { x: presa.x, y: presa.y }, 'no camina al cadáver de A');
  assert.equal(cazador.huntingPreyId, undefined, 'cierra la caza de B');
  assert.equal(m.totals[TOTAL_CAZA_KG] ?? 0, caza0);
  assert.match(cazador.reason, /se perdió de vista/);
  cuadra(c);
});

// ── 2. constructionHelp real en V23 ──────────────────────────────────────────────────────────────────────────

function escenaObra() {
  const { mundo, c, a: constructor_, b: ayudante } = escena();
  const p = tileAt(mundo, constructor_)!;
  const q = [{ x: p.x + 1, y: p.y }, { x: p.x - 1, y: p.y }, { x: p.x, y: p.y + 1 }].find(z => {
    const tl = tileAt(mundo, z);
    return tl && tl.terrain !== 'water' && chunkKey(z.x, z.y) === chunkKey(p.x, p.y) && celdaObra(c, z) >= 0;
  })!;
  assert.ok(q);
  const plano = mundo.blueprints[0]!;
  const s = { x: p.x, y: p.y, id: `structure-${++mundo.structureCounter}`, name: plano.name, blueprintId: plano.id,
    cells: [{ x: p.x, y: p.y }, q], components: [...plano.components], condition: 1, water: 0, food: 0, uses: 0, builtAt: mundo.tick,
    builderId: constructor_.id, obraMaterial: { piezas: [], pendiente: null, agua: -1, comida: -1, terminada: false } };
  mundo.structures.push(s as never);
  Object.assign(constructor_, { action: 'build', lastSocial: -1000 });
  colocar(mundo, constructor_, p.x, p.y);
  Object.assign(ayudante, { action: 'explore', lastSocial: -1000, hunger: 0.3, thirst: 0.2, command: null });
  colocar(mundo, ayudante, q.x, q.y);
  publicar(mundo);
  lote(c, ayudante, sustanciasDe(c).SiO2, 12);
  return { mundo, c, constructor_, ayudante, p, q, s: s as never as Parameters<typeof puedeAyudarObraMaterial>[2] };
}

test('constructionHelp V23: el ayudante vecino es elegido con la celda pendiente y solo cuenta si la obra avanza de verdad', () => {
  const { mundo, c, constructor_, ayudante, p, s } = escenaObra();
  const emit = emitir(mundo);
  assert.deepEqual(celdaPendienteDe(mundo, s), { x: p.x, y: p.y });
  assert.ok(puedeAyudarObraMaterial(mundo, ayudante, s));
  const oportunidad = cooperationOpportunity(mundo, ayudante);
  assert.equal(oportunidad?.kind, 'site');
  assert.equal(oportunidad?.person, constructor_);
  assert.deepEqual(oportunidad?.siteCell, { x: p.x, y: p.y });

  // La decisión dirigida a cooperar camina hasta la celda pendiente, no hasta la persona.
  ayudante.command = { order: 'cooperate', x: constructor_.x, y: constructor_.y }; ayudante.controlMode = 'directed';
  choose(mundo, ayudante);
  assert.equal(ayudante.action, 'cooperate');
  assert.deepEqual(ayudante.target, { x: p.x, y: p.y });
  ayudante.command = null; ayudante.controlMode = 'auto';

  // Fuera de 0,5: ni avanza la obra ni cuenta.
  const obra = estadoObra(s)!, reserva0 = reservaJ(c, ayudante.cuerpo!), ayuda0 = mundo.totals.constructionHelp ?? 0;
  assert.ok(Math.hypot(ayudante.x - p.x, ayudante.y - p.y) > 0.5);
  assert.equal(cooperate(mundo, ayudante, emit), false);
  assert.equal(contribuirAyudaObraMaterial(mundo, ayudante, s, emit), false);
  assert.equal(mundo.totals.constructionHelp ?? 0, ayuda0);
  assert.deepEqual([obra.piezas.length, obra.pendiente], [0, null]);
  assert.equal(reservaJ(c, ayudante.cuerpo!), reserva0);

  // En la celda pendiente: avanza la obra real, suma una vez y no cobra otra vez en escalares.
  colocar(mundo, ayudante, p.x, p.y); publicar(mundo);
  const energia = ayudante.energy, fatiga = ayudante.fatigue;
  assert.equal(cooperate(mundo, ayudante, emit), true);
  assert.equal(mundo.totals.constructionHelp, ayuda0 + 1);
  assert.ok(obra.piezas.length > 0 || obra.pendiente !== null, 'la obra avanzó');
  assert.ok(reservaJ(c, ayudante.cuerpo!) < reserva0, 'lo pagó el cuerpo');
  assert.equal(ayudante.energy, energia);
  assert.equal(ayudante.fatigue, fatiga);
  cuadra(c);
});

test('constructionHelp V23: sin reserva o sin pieza no se ofrece y un intento sin avance no cuenta', () => {
  const { mundo, c, ayudante, p, s } = escenaObra();
  const emit = emitir(mundo), obra = estadoObra(s)!;
  colocar(mundo, ayudante, p.x, p.y); publicar(mundo);

  // Sin reserva que quemar: el cuerpo no puede pagar la pieza (la reserva se aparta en un lote, no se destruye).
  const reserva = ayudante.cuerpo!.reserva, apartado = c.materia.nuevo(Rol.Objeto, -1, 0);
  c.materia.moverParte(reserva, apartado, { parte: Parte.Todo, esp: 0, cuantos: 0, kappa: null });
  ayudante.carga!.push(apartado);
  assert.equal(reservaJ(c, ayudante.cuerpo!), 0);
  assert.equal(puedeAyudarObraMaterial(mundo, ayudante, s), false);
  const ayuda0 = mundo.totals.constructionHelp ?? 0;
  assert.equal(contribuirAyudaObraMaterial(mundo, ayudante, s, emit), false);
  assert.equal(cooperate(mundo, ayudante, emit), false);
  assert.equal(mundo.totals.constructionHelp ?? 0, ayuda0);
  assert.deepEqual([obra.piezas.length, obra.pendiente], [0, null], 'ni siquiera deja una pieza a medias');
  assert.equal(ayudante.carga!.length, 2, 'la piedra sigue a cuestas');
  cuadra(c);
});


test('constructionHelp V23: con combustible pero sin O₂ el cuerpo no puede pagar: no cuenta ni deja la pieza colgada', () => {
  const { mundo, c, ayudante, p, s } = escenaObra();
  const emit = emitir(mundo), obra = estadoObra(s)!, { O2 } = sustanciasDe(c);
  colocar(mundo, ayudante, p.x, p.y); publicar(mundo);
  // Se aparta TODO el O₂ de la reserva: queda combustible (reservaJ > 0) pero `pagar` devuelve 0.
  const apartado = c.materia.nuevo(Rol.Objeto, -1, 0);
  c.materia.moverParte(ayudante.cuerpo!.reserva, apartado, { parte: Parte.Exacta, esp: O2, cuantos: c.materia.cuantos(ayudante.cuerpo!.reserva, O2), kappa: null });
  ayudante.carga!.push(apartado);
  assert.ok(reservaJ(c, ayudante.cuerpo!) > 0 && c.materia.cuantos(ayudante.cuerpo!.reserva, O2) === 0);
  const ayuda0 = mundo.totals.constructionHelp ?? 0;
  assert.equal(puedeAyudarObraMaterial(mundo, ayudante, s), false);
  assert.equal(contribuirAyudaObraMaterial(mundo, ayudante, s, emit), false);
  assert.equal(cooperate(mundo, ayudante, emit), false);
  assert.equal(mundo.totals.constructionHelp ?? 0, ayuda0);
  assert.deepEqual([obra.piezas.length, obra.pendiente], [0, null], 'ninguna pieza queda colgada');
  assert.equal(ayudante.carga!.length, 2, 'la piedra sigue a cuestas');
  cuadra(c);
});

test('constructionHelp V23: con 1–2 cuantos de O₂ (insuficientes para una reacción de quemar) no arranca pieza ni cuenta', () => {
  for (const quedan of [1, 2]) {
    const { mundo, c, ayudante, p, s } = escenaObra();
    const emit = emitir(mundo), obra = estadoObra(s)!, { O2 } = sustanciasDe(c);
    colocar(mundo, ayudante, p.x, p.y); publicar(mundo);
    // Se aparta todo el O₂ salvo `quedan` cuantos: hay combustible y «algo» de oxígeno, pero no una vez estequiométrica.
    const apartado = c.materia.nuevo(Rol.Objeto, -1, 0), reserva = ayudante.cuerpo!.reserva;
    c.materia.moverParte(reserva, apartado, { parte: Parte.Exacta, esp: O2, cuantos: c.materia.cuantos(reserva, O2) - quedan, kappa: null });
    ayudante.carga!.push(apartado);
    assert.ok(reservaJ(c, ayudante.cuerpo!) > 0 && c.materia.cuantos(reserva, O2) === quedan);
    const reserva0 = reservaJ(c, ayudante.cuerpo!), ayuda0 = mundo.totals.constructionHelp ?? 0;
    assert.equal(puedeAyudarObraMaterial(mundo, ayudante, s), false, `${quedan} cuantos`);
    assert.equal(contribuirAyudaObraMaterial(mundo, ayudante, s, emit), false);
    assert.equal(cooperate(mundo, ayudante, emit), false);
    assert.equal(mundo.totals.constructionHelp ?? 0, ayuda0);
    assert.deepEqual([obra.piezas.length, obra.pendiente], [0, null], 'ninguna pieza queda a medias');
    assert.equal(reservaJ(c, ayudante.cuerpo!), reserva0, 'no se quemó nada');
    assert.equal(ayudante.carga!.length, 2, 'la piedra sigue a cuestas');
    cuadra(c);
  }
});

test('constructionHelp V23: preparar una pieza sin pagar nada no es avance; pagar sí', () => {
  const { mundo, c, ayudante, p, s } = escenaObra();
  const emit = emitir(mundo), obra = estadoObra(s)!;
  colocar(mundo, ayudante, p.x, p.y); publicar(mundo);
  const ayuda0 = mundo.totals.constructionHelp ?? 0;
  // Con reserva y O₂ el primer intento paga el primer paso (cortar la pieza) y cuenta una vez, con avance verificable.
  assert.equal(cooperate(mundo, ayudante, emit), true);
  assert.equal(mundo.totals.constructionHelp, ayuda0 + 1);
  assert.ok(obra.piezas.length > 0 || (obra.pendiente !== null && (obra.pendiente.trabajoJ > 0 || (obra.pendiente.proceso?.i ?? 0) > 0)),
    'lo que cuenta es trabajo o un paso pagados, no la mera existencia de la pendiente');
  cuadra(c);
});


// ── 3. Trueque material atómico, mismo dueño ─────────────────────────────────────────────────────────────────

function pareja(v23 = escalon('intentos')) {
  const { mundo, c, a, b } = escena(v23);
  colocar(mundo, a, a.x, a.y); colocar(mundo, b, a.x, a.y);
  Object.assign(a, { lastSocial: -1000, action: 'explore', command: null, hunger: 0.2, thirst: 0.2 });
  b.lastSocial = -1000;
  publicar(mundo);
  return { mundo, c, a, b };
}
const vivos = (c: CtxLeyMateria, p: Person): boolean => (p.carga ?? []).every(l => c.materia.vivo(l) && c.materia.propio(l));

test('trueque V23: madera por piedra con moverParte, balance idéntico al átomo y vistas refrescadas', () => {
  const { mundo, c, a, b } = pareja();
  const { madera, SiO2 } = sustanciasDe(c);
  lote(c, a, madera, 2.4); lote(c, b, SiO2, 2.4);
  (a.carga ??= []); (b.carga ??= []);
  const emit = emitir(mundo);
  const antes = balance(c), formaAntes = JSON.stringify([a.materials, b.materials]);
  assert.ok(hayTruequeMaterial(mundo, a, b));
  const oportunidad = cooperationOpportunity(mundo, a);
  assert.equal(oportunidad?.kind, 'trade');
  assert.equal(oportunidad?.person, b);

  assert.equal(cooperate(mundo, a, emit), true);
  assert.equal(mundo.totals.trade, 1);
  const despues = balance(c);
  assert.deepEqual(despues.hallado, antes.hallado, 'ningún átomo ni julio nace o muere');
  assert.deepEqual(despues.hallado, despues.esperado);
  assert.ok(vivos(c, a) && vivos(c, b), 'ningún lote caducado en la carga');
  assert.notEqual(JSON.stringify([a.materials, b.materials]), formaAntes);
  assert.ok(Math.abs(a.materials.wood - 1.4) < 0.01 && Math.abs(a.materials.stone - 1) < 0.01, JSON.stringify(a.materials));
  assert.ok(Math.abs(b.materials.stone - 1.4) < 0.01 && Math.abs(b.materials.wood - 1) < 0.01, JSON.stringify(b.materials));
});

test('trueque V23: un útil cambia entero por materia prima y conserva su forma y el balance', () => {
  const { mundo, c, a, b } = pareja();
  const { madera, SiO2 } = sustanciasDe(c);
  const cuchillo = lote(c, a, SiO2, 0.3, CUCHILLO), jarra = lote(c, a, SiO2, 0.3, JARRA);
  lote(c, b, madera, 2);
  const antes = balance(c), masaCuchillo = c.materia.vista(cuchillo).masa;
  assert.equal(cooperationOpportunity(mundo, a)?.kind, 'trade');

  assert.equal(cooperate(mundo, a, emitir(mundo)), true);
  assert.equal(mundo.totals.trade, 1);
  assert.ok(b.carga!.includes(cuchillo), 'el LoteRef entero pasa a la otra carga');
  assert.ok(!a.carga!.includes(cuchillo) && a.carga!.includes(jarra));
  const vista = c.materia.vista(cuchillo);
  assert.equal(vista.forma, CUCHILLO, 'la forma no se toca');
  assert.equal(vista.masa, masaCuchillo);
  assert.ok(a.materials.wood > 0.9, 'a recibió una unidad de madera');
  assert.deepEqual(balance(c).hallado, antes.hallado);
  cuadra(c);
  assert.ok(vivos(c, a) && vivos(c, b));
});

test('trueque V23: con otro dueño o sin carencia complementaria no se muta nada ni se cuenta', () => {
  const { mundo, c, a, b } = pareja();
  const { madera, SiO2 } = sustanciasDe(c);
  lote(c, a, madera, 2.4); lote(c, b, SiO2, 2.4);
  const antes = balance(c), cargas = JSON.stringify([a.carga, b.carga]), vistas = JSON.stringify([a.materials, b.materials]);
  const slotB = slotDe(refDeOrganismo(c, b)), propio = c.frente.dueno[slotB]!;

  const dueno = c.frente.dueno as unknown as Int32Array;
  dueno[slotB] = propio + 1;                                   // B es de otro dueño
  try {
    assert.equal(hayTruequeMaterial(mundo, a, b), false);
    assert.notEqual(cooperationOpportunity(mundo, a)?.kind, 'trade');
    assert.equal(trocarMaterialMismoDueno(mundo, a, b), false);
  } finally { dueno[slotB] = propio; }
  assert.equal(mundo.totals.trade ?? 0, 0);
  assert.deepEqual(balance(c), antes);
  assert.equal(JSON.stringify([a.carga, b.carga]), cargas);
  assert.equal(JSON.stringify([a.materials, b.materials]), vistas);

  // Los dos con madera de sobra y ninguno con piedra: nada que cambiarse.
  const { mundo: m2, c: c2, a: a2, b: b2 } = pareja();
  lote(c2, a2, sustanciasDe(c2).madera, 2.4); lote(c2, b2, sustanciasDe(c2).madera, 2.4);
  assert.equal(hayTruequeMaterial(m2, a2, b2), false);
  assert.equal(trocarMaterialMismoDueno(m2, a2, b2), false);
  assert.equal(m2.totals.trade ?? 0, 0);
});


/** Cambia `metodo` de `objeto` por `f(original)` mientras dura `cuerpo`; lo restaura siempre. */
function conFallo<T extends object, R>(objeto: T, metodo: keyof T, falla: (original: (...a: never[]) => unknown) => (...a: never[]) => unknown, cuerpo: () => R): R {
  const original = (objeto[metodo] as unknown as (...a: never[]) => unknown).bind(objeto);
  (objeto as Record<string, unknown>)[metodo as string] = falla(original);
  try { return cuerpo(); } finally { delete (objeto as Record<string, unknown>)[metodo as string]; }
}
const fotoCargas = (c: CtxLeyMateria, ...ps: Person[]) => JSON.stringify(ps.map(p => (p.carga ?? []).map(l => [l, c.materia.vivo(l), c.materia.vista(l).masa, c.materia.calor(l)])));

test('trueque V23: si la 2.ª reserva de lote falla no queda nada a medias ni se cuenta', () => {
  const { mundo, c, a, b } = pareja();
  const { madera, SiO2 } = sustanciasDe(c);
  lote(c, a, madera, 2.4); lote(c, b, SiO2, 2.4);
  const antes = balance(c), cargas = fotoCargas(c, a, b), vistas = JSON.stringify([a.materials, b.materials]);
  let llamadas = 0;
  const resultado = conFallo(c.materia, 'nuevo', orig => (...args) => { if (++llamadas === 2) throw new Error('fallo inyectado en la 2.ª pierna'); return orig(...args); },
    () => trocarMaterialMismoDueno(mundo, a, b));
  assert.equal(resultado, false);
  assert.ok(llamadas >= 2, 'el fallo se inyectó de verdad');
  assert.equal(mundo.totals.trade ?? 0, 0);
  assert.equal(fotoCargas(c, a, b), cargas, 'cada lote conserva su masa y su calor, ninguno nuevo en las cargas');
  assert.equal(JSON.stringify([a.materials, b.materials]), vistas);
  assert.deepEqual(balance(c), antes);
  cuadra(c);
  assert.equal(trocarMaterialMismoDueno(mundo, a, b), true, 'sin el fallo, el trueque sí se hace');
  cuadra(c);
});

test('trueque V23: si falla el traslado de la 2.ª pierna se devuelve la 1.ª (materia y calor) y no se cuenta', () => {
  const { mundo, c, a, b } = pareja();
  const { madera, SiO2 } = sustanciasDe(c);
  lote(c, a, madera, 2.4); lote(c, b, SiO2, 2.4);
  const antes = balance(c), cargas = fotoCargas(c, a, b);
  let llamadas = 0;
  const resultado = conFallo(c.materia, 'moverParte', orig => (...args) => { if (++llamadas === 2) throw new Error('fallo inyectado al mover'); return orig(...args); },
    () => trocarMaterialMismoDueno(mundo, a, b));
  assert.equal(resultado, false);
  assert.ok(llamadas >= 2);
  assert.equal(mundo.totals.trade ?? 0, 0);
  assert.equal(fotoCargas(c, a, b), cargas, 'la 1.ª pierna volvió a su origen');
  assert.deepEqual(balance(c), antes);
  cuadra(c);
});

test('trueque V23: con lotes calientes conserva átomos y energía exactos', () => {
  const { mundo, c, a, b } = pareja();
  const { madera, SiO2 } = sustanciasDe(c);
  const lm = lote(c, a, madera, 2.4), ls = lote(c, b, SiO2, 2.4);
  // Calor propio de cada lote (energía en la partida doble de la arena): lo que se mueva se lleva su parte.
  c.materia.fuente(lm, Float64Array.of(0, 5000), c.libro); c.materia.fuente(ls, Float64Array.of(0, 7000), c.libro);
  assert.ok(c.materia.calor(lm) > 0 && c.materia.calor(ls) > 0);
  const antes = balance(c);
  assert.equal(trocarMaterialMismoDueno(mundo, a, b), true);
  assert.equal(mundo.totals.trade, 1);
  assert.deepEqual(balance(c).hallado, antes.hallado, 'ningún átomo ni julio nace o muere');
  cuadra(c);
  assert.ok(vivos(c, a) && vivos(c, b));
});

test('trueque V23: dos personas no se devuelven los útiles en el mismo tick (2 trueques falsos)', () => {
  const { mundo, c, a, b } = pareja();
  const { SiO2 } = sustanciasDe(c);
  const HACHA = codigoForma({ largo: .3, ancho: .1, grueso: .03, hueco: 0, filo: .7 });
  // Útil ↔ útil: cada uno da una forma que lleva DUPLICADA y recibe una que no tenía.
  lote(c, a, SiO2, 0.3, CUCHILLO); lote(c, a, SiO2, 0.3, CUCHILLO);
  lote(c, b, SiO2, 0.3, HACHA); lote(c, b, SiO2, 0.3, HACHA);
  assert.equal(trocarMaterialMismoDueno(mundo, a, b), true);
  assert.equal(mundo.totals.trade, 1);
  const antes = balance(c), cargas = fotoCargas(c, a, b);
  // Ahora cada uno lleva una forma que el otro no tiene: sin enfriamiento se las devolverían ese mismo tick.
  assert.equal(hayTruequeMaterial(mundo, b, a), false);
  assert.equal(trocarMaterialMismoDueno(mundo, b, a), false);
  assert.equal(trocarMaterialMismoDueno(mundo, a, b), false);
  assert.equal(mundo.totals.trade, 1);
  assert.equal(fotoCargas(c, a, b), cargas);
  assert.deepEqual(balance(c), antes);
  // Pasado el enfriamiento tampoco, exactamente en el tick +30 y también en +31: cada uno lleva ahora UNA de cada forma,
  // nadie tiene un duplicado que dar.
  const t0 = mundo.tick;
  for (const dt of [30, 31]) {
    mundo.tick = t0 + dt;
    assert.equal(hayTruequeMaterial(mundo, a, b), false, `+${dt}`);
    assert.equal(hayTruequeMaterial(mundo, b, a), false, `+${dt}`);
    assert.equal(trocarMaterialMismoDueno(mundo, a, b), false, `+${dt}`);
    assert.equal(trocarMaterialMismoDueno(mundo, b, a), false, `+${dt}`);
    assert.equal(mundo.totals.trade, 1, `+${dt}`);
    assert.equal(fotoCargas(c, a, b), cargas, `+${dt}`);
  }
  cuadra(c);
});

test('trueque V23: un útil único no se da a cambio (solo el excedente)', () => {
  const { mundo, c, a, b } = pareja();
  const { madera } = sustanciasDe(c);
  lote(c, a, sustanciasDe(c).SiO2, 0.3, CUCHILLO);       // su único útil
  lote(c, b, madera, 2);
  assert.equal(hayTruequeMaterial(mundo, a, b), false);
  assert.equal(trocarMaterialMismoDueno(mundo, a, b), false);
  assert.equal(mundo.totals.trade ?? 0, 0);
});

test('trueque V23: un ErrorFatalMotor tras un rollback limpio se relanza, no se absorbe como «sin trueque»', () => {
  const { mundo, c, a, b } = pareja();
  const { madera, SiO2 } = sustanciasDe(c);
  lote(c, a, madera, 2.4); lote(c, b, SiO2, 2.4);
  const antes = balance(c), cargas = fotoCargas(c, a, b);
  let llamadas = 0;
  assert.throws(() => conFallo(c.materia, 'moverParte', orig => (...args) => { if (++llamadas === 2) throw new ErrorFatalMotor('worker caído'); return orig(...args); },
    () => trocarMaterialMismoDueno(mundo, a, b)), (e: unknown) => e instanceof ErrorFatalMotor && /worker caído/.test((e as Error).message));
  assert.ok(llamadas >= 3, 'el rollback devolvió la 1.ª pierna');
  assert.equal(mundo.totals.trade ?? 0, 0);
  assert.equal(fotoCargas(c, a, b), cargas, 'rollback limpio: cada lote como estaba');
  assert.deepEqual(balance(c), antes);
  cuadra(c);
});

test('trueque V23: si falla también el rollback lanza con las dos causas, nunca devuelve false con materia huérfana', () => {
  const { mundo, c, a, b } = pareja();
  const { madera, SiO2 } = sustanciasDe(c);
  lote(c, a, madera, 2.4); lote(c, b, SiO2, 2.4);
  let llamadas = 0;
  let capturado: unknown;
  try {
    conFallo(c.materia, 'moverParte', orig => (...args) => {
      if (++llamadas === 2) throw new ErrorFatalMotor('fallo al mover');
      if (llamadas === 3) throw new Error('fallo al deshacer');
      return orig(...args);
    }, () => trocarMaterialMismoDueno(mundo, a, b));
  } catch (e) { capturado = e; }
  assert.ok(capturado instanceof Error, 'lanza en vez de devolver false');
  const { original, rollback } = (capturado as Error).cause as { original: unknown; rollback: unknown };
  assert.ok(original instanceof ErrorFatalMotor && /fallo al mover/.test((original as Error).message));
  assert.match((rollback as Error).message, /fallo al deshacer/);
  assert.equal(mundo.totals.trade ?? 0, 0);
  cuadra(c);                                            // la materia sigue existiendo (en el lote destino), no se perdió
});

test('trueque V23: el rollback con lotes calientes devuelve materia y calor exactos al origen', () => {
  const { mundo, c, a, b } = pareja();
  const { madera, SiO2 } = sustanciasDe(c);
  const lm = lote(c, a, madera, 2.4), ls = lote(c, b, SiO2, 2.4);
  c.materia.fuente(lm, Float64Array.of(0, 5000), c.libro); c.materia.fuente(ls, Float64Array.of(0, 7000), c.libro);
  const calorA = c.materia.calor(lm), calorB = c.materia.calor(ls);
  assert.ok(calorA > 0 && calorB > 0);
  const antes = balance(c), cargas = fotoCargas(c, a, b);
  let llamadas = 0;
  const resultado = conFallo(c.materia, 'moverParte', orig => (...args) => { if (++llamadas === 2) throw new Error('fallo inyectado al mover'); return orig(...args); },
    () => trocarMaterialMismoDueno(mundo, a, b));
  assert.equal(resultado, false);
  assert.ok(llamadas >= 3, 'se devolvió la 1.ª pierna');
  assert.equal(c.materia.calor(lm), calorA, 'el calor de la madera volvió entero');
  assert.equal(c.materia.calor(ls), calorB);
  assert.equal(fotoCargas(c, a, b), cargas);
  assert.deepEqual(balance(c), antes);
  assert.equal(mundo.totals.trade ?? 0, 0);
  cuadra(c);
});

test('trueque V23: el cupo de volumen usa el exacto con lotes calientes (rechazo solo por volumen)', () => {
  const montar = (aguaL: number) => {
    const e = pareja(), { c, a, b } = e, { madera, SiO2, H2O } = sustanciasDe(c);
    // A da piedra CALIENTE (por encima de su ebullición: su vapor no ocupa volumen en la carga) y recibe madera.
    const piedra = lote(c, a, SiO2, 1.6), s = c.quimica.sustancia(SiO2);
    const atomos = (c.materia.cuantos(piedra, SiO2) * s.atomos.reduce((x, y) => x + y, 0));
    c.materia.fuente(piedra, Float64Array.of(0, Math.round(atomos * 0.025 * (s.prop.tEbullicion + 100))), c.libro);
    assert.ok(c.materia.vista(piedra).T >= s.prop.tEbullicion, 'la piedra de A hierve');
    lote(c, b, madera, 2.4);
    if (aguaL > 0) lote(c, a, H2O, aguaL / 5);          // agua a cuestas: ocupa volumen y masa, pero no es material
    return { ...e, capL: CARGA_VOLUMEN * masaDe(c, a.cuerpo!) / DENSIDAD_CUERPO };
  };
  const { capL } = montar(0);
  assert.ok(capL > 6);
  // Holgado: con 5 L menos que el tope cabe y el trueque se hace.
  const holgado = montar(capL - 5);
  assert.equal(hayTruequeMaterial(holgado.mundo, holgado.a, holgado.b), true);
  // Al borde: A recibe 5 kg de madera (≈ 4,3 L) y no devuelve volumen (su piedra caliente no contaba). Una resta
  // aproximada «kg/densidad» de lo que sale lo daría por bueno; la exacta no.
  const justo = montar(capL - 3.2);
  assert.ok(Math.abs(justo.a.carga!.reduce((m, l) => m + justo.c.materia.vista(l).masa, 0) - 5 * 1.6 - (capL - 3.2)) < 0.01);
  assert.equal(hayTruequeMaterial(justo.mundo, justo.a, justo.b), false);
  assert.equal(trocarMaterialMismoDueno(justo.mundo, justo.a, justo.b), false);
  assert.equal(justo.mundo.totals.trade ?? 0, 0);
  cuadra(justo.c);
});

test('trueque V23: una jarra llena cuenta como forma ya llevada y no recibe otra igual', () => {
  const { mundo, c, a, b } = pareja();
  const { madera, SiO2, H2O } = sustanciasDe(c);
  lote(c, a, SiO2, 0.3, JARRA); lote(c, a, SiO2, 0.3, JARRA);       // dos jarras: una es excedente
  lote(c, b, madera, 2);
  // Con B sin jarra, el útil excedente se cambia por la madera que A no tiene.
  assert.equal(hayTruequeMaterial(mundo, a, b), true);
  // B lleva una jarra con agua dentro: no entra en el inventario de útiles dados, pero SÍ cuenta como forma que ya lleva.
  const llena = lote(c, b, H2O, 0.1, JARRA);
  assert.equal(c.materia.vista(llena).forma, JARRA);
  assert.ok(c.materia.vista(llena).agua > 0);
  assert.equal(hayTruequeMaterial(mundo, a, b), false);
  assert.equal(trocarMaterialMismoDueno(mundo, a, b), false);
  assert.equal(mundo.totals.trade ?? 0, 0);
  cuadra(c);
});

test('trueque V23: útil ↔ útil exige una forma duplicada en cada dador (no vuelve en el tick +30)', () => {
  const { mundo, c, a, b } = pareja();
  const { SiO2 } = sustanciasDe(c);
  const HACHA = codigoForma({ largo: .3, ancho: .1, grueso: .03, hueco: 0, filo: .7 });
  lote(c, a, SiO2, 0.3, CUCHILLO); lote(c, a, SiO2, 0.3, JARRA);     // dos útiles distintos: ninguno duplicado
  lote(c, b, SiO2, 0.3, HACHA); lote(c, b, SiO2, 0.3, HACHA);        // B sí tiene una forma duplicada
  assert.equal(hayTruequeMaterial(mundo, a, b), false, 'A no tiene ninguna forma duplicada que dar');
  lote(c, a, SiO2, 0.3, CUCHILLO);                                   // ahora el cuchillo está duplicado
  assert.equal(hayTruequeMaterial(mundo, a, b), true);
  assert.equal(trocarMaterialMismoDueno(mundo, a, b), true);
  mundo.tick += 31;
  assert.equal(hayTruequeMaterial(mundo, a, b), false);
  assert.equal(hayTruequeMaterial(mundo, b, a), false);
  cuadra(c);
});

test('trueque V23: el enfriamiento mira a los dos: basta que el RECEPTOR esté marcado', () => {
  const { mundo, c, a, b } = pareja();
  const { madera, SiO2 } = sustanciasDe(c);
  lote(c, a, madera, 2.4); lote(c, b, SiO2, 2.4);
  a.lastSocial = -1000; b.lastSocial = mundo.tick;
  assert.equal(hayTruequeMaterial(mundo, a, b), false);
  assert.notEqual(cooperationOpportunity(mundo, a)?.kind, 'trade');
  assert.equal(trocarMaterialMismoDueno(mundo, a, b), false);
  assert.equal(mundo.totals.trade ?? 0, 0);
  b.lastSocial = -1000;
  assert.equal(hayTruequeMaterial(mundo, a, b), true);
  assert.equal(trocarMaterialMismoDueno(mundo, a, b), true);
});

test('cooperación V23: una obra inalcanzable no eclipsa un trueque viable', () => {
  const { mundo, c, constructor_, ayudante, s } = escenaObra();
  const { madera, SiO2 } = sustanciasDe(c);
  // El ayudante lleva 12 unidades de piedra (60 kg), más de lo que su cuerpo carga: se aparta el 75 % para que quepa un cambio.
  const piedra = ayudante.carga![0]!, aparte = c.materia.nuevo(Rol.Objeto, -1, 0);
  c.materia.moverParte(piedra, aparte, { parte: Parte.Exacta, esp: SiO2, cuantos: Math.floor(c.materia.cuantos(piedra, SiO2) * 0.75), kappa: null });
  lote(c, constructor_, madera, 2.4);                    // el constructor lleva madera y el ayudante, piedra de sobra
  assert.ok(puedeAyudarObraMaterial(mundo, ayudante, s));
  assert.ok(hayTruequeMaterial(mundo, ayudante, constructor_));
  assert.equal(cooperationOpportunity(mundo, ayudante)?.kind, 'site', 'sin filtro de alcance gana la obra (0,3 > 0,26)');
  const inalcanzable = cooperationOpportunity(mundo, ayudante, () => false);
  assert.equal(inalcanzable?.kind, 'trade', 'sin camino a la celda pendiente, el trueque sigue ofrecido');
  assert.equal(inalcanzable?.person, constructor_);
  assert.equal(cooperationOpportunity(mundo, ayudante, () => true)?.kind, 'site');
});

test('caza V23: el rastro del cadáver no sobrevive a abandonar la caza', async t => {
  const { m, cazador, presa } = await escenaCaza(t);
  performWork(m, cazador, tileAt(m, cazador)!);              // golpea y deja el rastro de la presa
  assert.equal(tieneRastroPresaVigente(cazador, m.tick), true);
  harvestAt(m, presa, cazador.id, undefined, presa.id);
  publicar(m);
  // Cambia a otra cosa: ni la presa ni su rastro siguen atados.
  cazador.command = { order: 'rest', x: cazador.x, y: cazador.y }; cazador.controlMode = 'directed'; cazador.decisionAt = 0;
  choose(m, cazador);
  assert.notEqual(cazador.action, 'hunt');
  assert.equal(cazador.huntingPreyId, undefined);
  assert.equal(tieneRastroPresaVigente(cazador, m.tick), false);
  // Si luego se le ata la misma presa a mano, ya no hay un cadáver viejo al que volver.
  Object.assign(cazador, { action: 'hunt', huntingPreyId: presa.id, work: 0 });
  assert.equal(tieneRastroPresaVigente(cazador, m.tick), false);
});

test('caza V23: renovar la caza (o una orden dirigida) camino al cadáver conserva la presa y el destino, y al llegar recoge carne', async t => {
  const { m, c, cazador, presa } = await escenaCaza(t);
  performWork(m, cazador, tileAt(m, cazador)!);
  harvestAt(m, presa, cazador.id, undefined, presa.id);
  m.animals = []; syncFauna(m.tiles, m.animals);
  publicar(m);
  performWork(m, cazador, tileAt(m, cazador)!);               // fija el destino del cadáver
  const cadaver = { x: presa.x, y: presa.y };
  assert.deepEqual(cazador.target, cadaver);
  assert.deepEqual(destinoRastroPresa(cazador, m.tick), cadaver);
  const caza0 = m.totals[TOTAL_CAZA_KG] ?? 0;
  // Renueva la decisión con una orden dirigida a cazar LEJOS del cadáver: no pisa el destino ni suelta la presa.
  cazador.command = { order: 'hunt', x: cadaver.x + 9, y: cadaver.y + 9 }; cazador.controlMode = 'directed'; cazador.decisionAt = 0;
  choose(m, cazador);
  assert.equal(cazador.action, 'hunt');
  assert.equal(cazador.huntingPreyId, presa.id, 'conserva la presa');
  assert.deepEqual(cazador.target, cadaver, 'sigue yendo al cadáver, no al destino de la orden');
  for (let i = 0; i < 4 && (cazador.x !== cadaver.x || cazador.y !== cadaver.y); i++) move(m, cazador);
  assert.deepEqual({ x: cazador.x, y: cazador.y }, cadaver);
  performWork(m, cazador, tileAt(m, cazador)!);
  assert.ok((m.totals[TOTAL_CAZA_KG] ?? 0) > caza0, 'v23CazaKg crece');
  cuadra(c);
});

test('caza V23: una retirada fuera de choose() limpia el rastro y volver a cazar no persigue el cadáver viejo', async t => {
  const { m, cazador, presa } = await escenaCaza(t);
  performWork(m, cazador, tileAt(m, cazador)!);
  harvestAt(m, presa, cazador.id, undefined, presa.id);
  publicar(m);
  assert.equal(tieneRastroPresaVigente(cazador, m.tick), true);
  aplicarEfectoSocial(m, cazador, 'otro', { retirada: 5 }, m.tick);   // cede un turno: retreat sin pasar por choose()
  assert.equal(cazador.action, 'retreat');
  assert.equal(cazador.huntingPreyId, undefined);
  assert.equal(tieneRastroPresaVigente(cazador, m.tick), false);
  // Vuelve a hunt atándose a la misma presa a mano: no hay cadáver viejo al que volver.
  Object.assign(cazador, { action: 'hunt', huntingPreyId: presa.id, work: 0 });
  assert.equal(destinoRastroPresa(cazador, m.tick), undefined);
  const antes = { x: cazador.x, y: cazador.y };
  performWork(m, cazador, tileAt(m, cazador)!);
  assert.deepEqual({ x: cazador.x, y: cazador.y }, antes);
  assert.notDeepEqual(cazador.target, { x: presa.x, y: presa.y });
});

test('cooperación V23: con la obra inalcanzable choose() coopera con el socio y cooperate() materializa el trueque', () => {
  const { mundo, c, constructor_, ayudante, p, q } = escenaObra();
  const { madera, SiO2 } = sustanciasDe(c);
  const piedra = ayudante.carga![0]!, aparte = c.materia.nuevo(Rol.Objeto, -1, 0);
  c.materia.moverParte(piedra, aparte, { parte: Parte.Exacta, esp: SiO2, cuantos: Math.floor(c.materia.cuantos(piedra, SiO2) * 0.75), kappa: null });
  lote(c, constructor_, madera, 2.4);
  assert.ok(hayTruequeMaterial(mundo, ayudante, constructor_));
  // La celda pendiente (la del constructor, a 1 del ayudante) queda aislada por agua: sin camino hasta ella.
  const tp = tileAt(mundo, p)!;
  tp.terrain = 'water';
  assert.ok(distance(ayudante, p) > 0.5 && distance(ayudante, constructor_) <= 1.5);
  ayudante.decisionAt = 0;
  ayudante.command = { order: 'cooperate', x: constructor_.x, y: constructor_.y }; ayudante.controlMode = 'directed';
  choose(mundo, ayudante);
  ayudante.command = null; ayudante.controlMode = 'auto';
  assert.equal(ayudante.action, 'cooperate', 'elige cooperar con el socio');
  assert.deepEqual(ayudante.target, { x: constructor_.x, y: constructor_.y }, 'va al socio, no a la obra inalcanzable');
  const antes = balance(c), trade0 = mundo.totals.trade ?? 0;
  assert.equal(cooperate(mundo, ayudante, emitir(mundo)), true);
  assert.equal((mundo.totals.trade ?? 0) - trade0, 1, 'el trueque se materializa');
  assert.deepEqual(balance(c).hallado, antes.hallado);
  cuadra(c);
  void q;
});

test('trueque V23: con tecnica y sin obra no se pisan los escalares de materiales', () => {
  const { mundo, c, a, b } = pareja(escalon('tecnica'));   // v23.tecnica encendida, v23.obra apagada
  const { madera, SiO2 } = sustanciasDe(c);
  lote(c, a, madera, 2.4); lote(c, b, SiO2, 2.4);
  assert.ok(ley(mundo, 'tecnica') && !ley(mundo, 'obra'));
  a.materials = { wood: 7, stone: 7 }; b.materials = { wood: 5, stone: 5 };
  assert.equal(trocarMaterialMismoDueno(mundo, a, b), true);
  assert.deepEqual(a.materials, { wood: 7, stone: 7 }, 'sin la ley de obra no se reescribe `materials`');
  assert.deepEqual(b.materials, { wood: 5, stone: 5 });
  cuadra(c);
});

test('trueque V23: un lote de madera mezclado con grasa o alimento queda fuera', () => {
  for (const mezcla of ['CH2', 'proteina', 'H2O'] as const) {
    const { mundo, c, a, b } = pareja();
    const S = sustanciasDe(c);
    const lm = lote(c, a, S.madera, 2.4);
    // La madera predomina, pero el lote lleva también un poco de algo comestible.
    c.materia.fuente(lm, Float64Array.of(S[mezcla], 40), c.libro);
    lote(c, b, S.SiO2, 2.4);
    assert.equal(c.materia.vista(lm).principal, S.madera, `${mezcla}: la madera sigue siendo la principal`);
    assert.equal(hayTruequeMaterial(mundo, a, b), false, mezcla);
    assert.equal(trocarMaterialMismoDueno(mundo, a, b), false, mezcla);
    assert.equal(mundo.totals.trade ?? 0, 0, mezcla);
  }
});

test('trueque V23: el cupo de carga mira masa y volumen por separado, igual al elegir que al ejecutar', () => {
  const { mundo, c, a, b } = pareja();
  const { madera, SiO2 } = sustanciasDe(c);
  lote(c, a, madera, 2.4); lote(c, b, SiO2, 2.4);
  assert.ok(hayTruequeMaterial(mundo, a, b));
  // B ya va casi al tope de masa: lo que reciba de A no cabe, y tanto la selección como la ejecución lo ven igual.
  lote(c, b, SiO2, 400);
  assert.equal(hayTruequeMaterial(mundo, a, b), false);
  assert.equal(trocarMaterialMismoDueno(mundo, a, b), false);
  assert.equal(mundo.totals.trade ?? 0, 0);
});

// ── 4. Fauna: sin pareja a la vista, saciada, descansa ──────────────────────────────────────────────────────────────────

const agente = (o: Partial<AgenteVisto>): AgenteVisto => ({ ref: 1, uid: 2, persona: false, x: 0, y: 0, d: 1, masa: 1,
  carnivoria: 0, velocidad: 0.3, defensa: 0, afin: false, pareja: false, ...o });
const celda = (o: Partial<CeldaVista>): CeldaVista => ({ celda: 0, x: 0, y: 0, d: 0, comida: 0, agua: 0, habitable: true,
  libre: AREA_CELDA, ...o });
const percepcion = (agentes: AgenteVisto[], celdas: CeldaVista[]): PercepcionFaunaV23 =>
  ({ agentes, nAgentes: agentes.length, celdas, nCeldas: celdas.length, alarma: 0, jPorKgPasto: 1e5, carronaJ: 0 });
const yo = (o: Partial<YoFauna> = {}): YoFauna => ({ uid: 1, x: 0, y: 0, masa: FUNDADORES[0]!.masa, genoma: genomaFundador(0),
  hambre: 0, sed: 0, reservaRel: 0.6, reservaJ: 1e6, habituacion: 0, sobresalto: 0, fertil: false, jPorKgCarne: 5e6, ...o });
const vecinas = (): CeldaVista[] => [celda({}), celda({ x: 1, d: 1, celda: 1 }), celda({ x: -1, d: 1, celda: 2 }),
  celda({ y: 1, d: 1, celda: 3 }), celda({ y: -1, d: 1, celda: 4 })];
const azar = (): (() => number) => { let s = 1; return () => (s = (s * 16807) % 2147483647) / 2147483647; };

test('fauna V23: saciada sin pareja a la vista conserva rest (no sale a explorar: eso duplicaba la depredación)', () => {
  // A/B real en `fedora` (días 1–5): mover a la fértil saciada fuera de zonas seguras duplicó la depredación desde el
  // día 1 y casi redujo a la mitad los nacimientos. La rama se revirtió: fértil o no, saciada descansa.
  for (const fertil of [true, false]) {
    const d = elegirFaunaV23(yo({ fertil }), percepcion([], vecinas()), azar(), decisionVacia());
    assert.equal(d.accion, 'rest', `fertil=${fertil}`);
    assert.equal(d.razon, 'Saciado, descansa.');
  }
  // Con pareja a la vista la crianza sigue mandando: se acerca o descansa a su lado.
  const conPareja = elegirFaunaV23(yo({ fertil: true }), percepcion([agente({ pareja: true, d: 1, uid: 9 })], vecinas()), azar(), decisionVacia());
  assert.equal(conPareja.pareja, 9);
});

test('fauna V23: el hambre y la sed siguen mandando sobre descansar', () => {
  const comida = [...vecinas(), celda({ x: 2, d: 2, celda: 5, comida: 1 })];
  assert.equal(elegirFaunaV23(yo({ fertil: true, hambre: 0.8 }), percepcion([], comida), azar(), decisionVacia()).accion, 'graze');
  const agua = [...vecinas(), celda({ x: 2, d: 2, celda: 5, agua: 1 })];
  assert.equal(elegirFaunaV23(yo({ fertil: true, sed: 0.8 }), percepcion([], agua), azar(), decisionVacia()).accion, 'drink');
});

// ── 5. Integración con el motor ──────────────────────────────────────────────────────────────────────────────

const IDS_MOTOR = ['motor-garantias', 'motor-buzones', 'motor.terreno'];
for (const hilos of [1, 2]) {
  test(`V23 con ${hilos} dueño(s): 300 ticks con verificar:true, sin violaciones y con balance exacto`, async t => {
    const m = createWorld(SEMILLA, parseParams({ v23: { ...escalon('intentos'), duenos: hilos > 1 }, motor: { hilos, gpu: [] } }));
    const motor = crearMotor(m, { ...unSoloDueno(SEMILLA), hilos, verificar: true });
    t.after(() => motor.cerrar());
    for (let paso = 0; paso < 300; paso++) {
      motor.paso([]);
      assert.deepEqual(comprobarInvariantes(m, { ids: IDS_MOTOR }), [], `tick ${m.tick}`);
    }
    const { hallado, esperado } = duenoSi(m)!.balanceMateria();
    assert.deepEqual(hallado, esperado);
  });
}
