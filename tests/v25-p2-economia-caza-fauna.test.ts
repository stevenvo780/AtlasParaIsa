import assert from 'node:assert/strict';
import test from 'node:test';
import { codigoForma } from '../src/shared/materia.js';
import { escalon } from '../src/shared/interruptores.js';
import { TOTAL_CAZA_KG, esCarneACuestas, hayTruequeMaterial, trocarMaterialMismoDueno } from '../src/world/actuar/recursos.js';
import { move } from '../src/world/actuar/mover.js';
import { performWork } from '../src/world/actuar/trabajo.js';
import { harvestAt } from '../src/world/animals.js';
import { choose } from '../src/world/decision/personas.js';
import {
  AREA_CELDA, decisionVacia, elegirFaunaV23, type AgenteVisto, type CeldaVista, type PercepcionFaunaV23, type YoFauna,
} from '../src/world/decision/fauna.js';
import { createWorld, stepWorld, tileAt } from '../src/world/index.js';
import { comprobarInvariantes } from '../src/world/invariantes.js';
import { celdaPendienteDe, contribuirAyudaObraMaterial, puedeAyudarObraMaterial } from '../src/world/inventions.js';
import { FUNDADORES, genomaFundador } from '../src/world/ley-fauna.js';
import { reservaJ } from '../src/world/materia/cuerpo.js';
import { conservacion, sustanciasDe } from '../src/world/materia/ley-mundo.js';
import { celdaObra, estadoObra } from '../src/world/materia/piezas.js';
import { Parte, Rol, type LoteRef } from '../src/world/materia/tipos.js';
import { ctxMateriaDe, refDeOrganismo, type CtxLeyMateria } from '../src/world/motor/acceso.js';
import { duenoSi } from '../src/world/motor/contexto.js';
import { slotDe, unSoloDueno } from '../src/world/motor/contratos.js';
import { crearMotor } from '../src/world/motor/coordinador.js';
import { addEvent } from '../src/world/mundo/crear.js';
import type { Person, World } from '../src/world/mundo/tipos.js';
import { parseParams } from '../src/world/params.js';
import { personaMovida } from '../src/world/rejilla.js';
import { cooperate, cooperationOpportunity } from '../src/world/society.js';
import { chunkKey } from '../src/world/terrain.js';

const SEMILLA = 51926;
const MG_A_KG = 1e-6;
const emitir = (m: World) => (e: Parameters<typeof addEvent>[1]) => addEvent(m, e);

// ── Escenas ──────────────────────────────────────────────────────────────────────────────────────────────────

/** Mundo V23 con obra, un solo dueño, sin motor: lo que hace falta para llamar a las leyes una a una. */
function escena() {
  const mundo = createWorld(7, parseParams({ v23: escalon('intentos'), motor: { hilos: 1, gpu: [] }, construccion: { modular: true } }));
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

// ── 3. Trueque material atómico, mismo dueño ─────────────────────────────────────────────────────────────────

function pareja() {
  const { mundo, c, a, b } = escena();
  colocar(mundo, a, a.x, a.y); colocar(mundo, b, a.x, a.y);
  Object.assign(a, { lastSocial: -1000, action: 'explore', command: null, hunger: 0.2, thirst: 0.2 });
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

// ── 4. Fauna: buscar pareja a baja densidad ──────────────────────────────────────────────────────────────────

const agente = (o: Partial<AgenteVisto>): AgenteVisto => ({ ref: 1, uid: 2, persona: false, x: 0, y: 0, d: 1, masa: 1,
  carnivoria: 0, velocidad: 0.3, defensa: 0, pareja: false, ...o });
const celda = (o: Partial<CeldaVista>): CeldaVista => ({ celda: 0, x: 0, y: 0, d: 0, comida: 0, agua: 0, habitable: true,
  libre: AREA_CELDA, ...o });
const percepcion = (agentes: AgenteVisto[], celdas: CeldaVista[]): PercepcionFaunaV23 =>
  ({ agentes, nAgentes: agentes.length, celdas, nCeldas: celdas.length, alarma: 0, jPorComida: 1e5, carronaJ: 0 });
const yo = (o: Partial<YoFauna> = {}): YoFauna => ({ uid: 1, x: 0, y: 0, masa: FUNDADORES[0]!.masa, genoma: genomaFundador(0),
  hambre: 0, sed: 0, reservaRel: 0.6, reservaJ: 1e6, habituacion: 0, sobresalto: 0, fertil: false, jPorKgCarne: 5e6, ...o });
const vecinas = (): CeldaVista[] => [celda({}), celda({ x: 1, d: 1, celda: 1 }), celda({ x: -1, d: 1, celda: 2 }),
  celda({ y: 1, d: 1, celda: 3 }), celda({ y: -1, d: 1, celda: 4 })];
const azar = (): (() => number) => { let s = 1; return () => (s = (s * 16807) % 2147483647) / 2147483647; };

test('fauna V23: la fértil saciada sin pareja a la vista recorre el terreno; la que no es fértil descansa', () => {
  const fertil = elegirFaunaV23(yo({ fertil: true }), percepcion([], vecinas()), azar(), decisionVacia());
  assert.equal(fertil.accion, 'roam');
  assert.match(fertil.razon, /Fértil sin pareja/);
  assert.equal(elegirFaunaV23(yo({ fertil: false }), percepcion([], vecinas()), azar(), decisionVacia()).accion, 'rest');
  // Fértil pero sin reserva para criar: descansa en vez de gastar lo que no tiene.
  assert.equal(elegirFaunaV23(yo({ fertil: true, reservaRel: 0 }), percepcion([], vecinas()), azar(), decisionVacia()).accion, 'rest');
  // Con pareja a la vista la crianza sigue mandando: se acerca o descansa a su lado.
  const conPareja = elegirFaunaV23(yo({ fertil: true }), percepcion([agente({ pareja: true, d: 1, uid: 9 })], vecinas()), azar(), decisionVacia());
  assert.equal(conPareja.pareja, 9);
});

test('fauna V23: el hambre y la sed siguen mandando sobre buscar pareja', () => {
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
