/**
 * V36: ecología de la lámina y sociedad local. Forraje, saciedad, caza, convivencia y ayuda en obra
 * conservan átomos y calor; un vínculo unilateral no cuenta como apoyo.
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Tile } from '../src/shared/types.js';
import { CAPACIDAD_ATOMO, RADIO_CONVIVENCIA_CELDAS, TAU_VINCULO, THETA_VINCULO, T_CUERPO } from '../src/shared/naturaleza.js';
import { createWorld, stepWorld, TICKS_PER_DAY } from '../src/world/index.js';
import { syncFauna } from '../src/world/animals.js';
import { paramsDeEncender } from '../scripts/lab/encender.mjs';
import { ctxMateriaDe } from '../src/world/motor/acceso.js';
import { apetitoDeTejido, fundarCuerpo, masaLote, plantillaHumana, reservaJ, saciedadEnTransito } from '../src/world/materia/cuerpo.js';
import { conservacion, lotesDeCelda, masaPastoDeCelda, sustanciasDe } from '../src/world/materia/ley-mundo.js';
import { MundoMaterial, totalesVacios } from '../src/world/materia/mundo.js';
import { crearServicioQuimico } from '../src/world/materia/servicio.js';
import { Parte, Rol } from '../src/world/materia/tipos.js';
import { unidadesVacias, vistaVacia } from '../src/world/materia/vistas.js';
import { apoyoDeVecindad, cooperate, cooperationOpportunity } from '../src/world/society.js';
import { choose } from '../src/world/decision/personas.js';
import { actualizarLado, componentes } from '../src/world/comunidades.js';
import { addEvent } from '../src/world/mundo/crear.js';
import { estadoObra } from '../src/world/materia/piezas.js';
import { personaMovida } from '../src/world/rejilla.js';

const tesela = (x: number, overrides: Partial<Tile> = {}): Tile => ({
  x, y: 0, terrain: 'meadow', biome: 'grassland', elevation: 0.6,
  moisture: 0.7, fertility: 0.6, vegetation: 0.075, food: 0, ...overrides,
});

test('una cubierta rala repone hojas bajo luz sin introducir N, P o energía sin asiento', () => {
  const q = crearServicioQuimico({ modo: 'inmediato' });
  const m = MundoMaterial.levantar([tesela(0)], q, { semilla: 51926 });
  const saldo = totalesVacios(), u = unidadesVacias();
  m.plegar(saldo);
  const hojas = m.unidades(0, u).hoja;
  for (let i = 0; i < 24; i++) {
    m.prepararPaso();
    m.pasar({ dt: 60, luz: 1, lluvia: false });
    m.plegar(saldo);
  }
  assert.ok(m.unidades(0, u).hoja > hojas);
  assert.deepEqual(m.saldo(), saldo.esperado);
});

test('la lámina sostiene forraje material accesible y su producción responde a la profundidad', () => {
  const q = crearServicioQuimico({ modo: 'inmediato' });
  const orilla: Partial<Tile> = { terrain: 'water', biome: 'ocean', moisture: 1, vegetation: 0, growth: 0.2, elevation: 0.36 };
  const m = MundoMaterial.levantar([tesela(0, orilla), tesela(1, { ...orilla, elevation: 0.02 })], q, { semilla: 51926 });
  const saldo = totalesVacios(), u = unidadesVacias();
  m.plegar(saldo);
  assert.ok(m.masaPasto(0) > 0);
  const hojasIniciales = m.unidades(0, u).hoja;
  for (let i = 0; i < 30; i++) {
    m.prepararPaso();
    m.pasar({ dt: 60, luz: 1, lluvia: false });
    m.plegar(saldo);
  }
  const someras = m.unidades(0, u).hoja;
  assert.ok(someras > hojasIniciales && someras > m.unidades(1, u).hoja);
  assert.equal(m.vista(0, vistaVacia()).drinkingWater, 0);
  const boca = m.arena.nuevo(Rol.Digestivo, -1, 0);
  const anterior = m.masaPasto(0);
  assert.ok(m.pastorear(0, boca, 0.2, 0.2, () => 0.5) > 0);
  assert.ok(m.masaPasto(0) < anterior);
  assert.deepEqual(m.saldo(), saldo.esperado);
});

test('la saciedad anticipa únicamente lo ingerido y no modifica la reserva ni el libro', () => {
  const mundo = createWorld(51926, paramsDeEncender({ regimen: 'abierto', hasta: 'intentos' }));
  stepWorld(mundo);
  const c = ctxMateriaDe(mundo), a = c.materia, { CH2, H2O } = sustanciasDe(c);
  const pl = plantillaHumana(c), cuerpo = fundarCuerpo(c, pl.id, pl.masaAdulta, 0.7, 0.2);
  const masa = masaLote(c, cuerpo.tejido);
  assert.deepEqual(saciedadEnTransito(c, cuerpo, masa, 30), { hambre: 0, sed: 0 });
  const calor = Math.round(T_CUERPO * CAPACIDAD_ATOMO * 45_000);
  a.fuente(cuerpo.digestivo, Float64Array.of(0, calor, CH2, 5_000, H2O, 10_000), c.libro);
  const reservaAntes = [a.cuantos(cuerpo.reserva, CH2), a.cuantos(cuerpo.reserva, H2O)];
  const corta = saciedadEnTransito(c, cuerpo, masa, 30), larga = saciedadEnTransito(c, cuerpo, masa, 60);
  assert.ok(corta.hambre > 0 && larga.hambre > corta.hambre);
  assert.ok(corta.sed > 0 && larga.sed > corta.sed);
  assert.deepEqual([a.cuantos(cuerpo.reserva, CH2), a.cuantos(cuerpo.reserva, H2O)], reservaAntes);
  assert.equal(apetitoDeTejido(c, fundarCuerpo(c, pl.id, pl.m0, 0.7, 0.2)), 1);
  const { esperado, hallado } = conservacion(c);
  assert.deepEqual(hallado, esperado);
});

test('el apoyo local exige un vínculo recíproco y acumula convivencias reales', () => {
  const p = { id: 'a', bonds: { b: 0.6, c: 0.6, d: 0.9 } };
  const b = { id: 'b', bonds: { a: 0.6 } }, c = { id: 'c', bonds: { a: 0.4 } };
  const unilateral = { id: 'd', bonds: {} };
  assert.equal(apoyoDeVecindad(p, [unilateral]), 0);
  assert.ok(apoyoDeVecindad(p, [b, c, unilateral]) > apoyoDeVecindad(p, [b]));
  assert.equal(apoyoDeVecindad(p, [b, unilateral]), apoyoDeVecindad(p, [b]));
});

test('un pez come biomasa en agua y su ingesta conserva el saldo del mundo', () => {
  const mundo = createWorld(71001, paramsDeEncender({ regimen: 'abierto', hasta: 'fauna' }));
  const pez = mundo.animals.find(a => a.species === 'hare')!;
  for (const t of mundo.tiles) if (Math.abs(t.x - 3) <= 3 && Math.abs(t.y - 3) <= 3) {
    Object.assign(t, tesela(t.x, { y: t.y, terrain: 'water', biome: 'ocean', elevation: 0.36,
      vegetation: 0, growth: 0.3, moisture: 1, drinkingWater: 0 }));
  }
  Object.assign(pez, { x: 3, y: 3, species: 'fish', target: { x: 3, y: 3 }, hunger: 0.8, thirst: 0 });
  mundo.animals = [pez];
  syncFauna(mundo.tiles, mundo.animals);
  stepWorld(mundo);
  const c = ctxMateriaDe(mundo);
  assert.ok(masaPastoDeCelda(c, c.terreno.celda(3, 3)) > 0);
  for (let i = 0; i < 20; i++) stepWorld(mundo);
  assert.equal(pez.species, 'fish');
  assert.ok(mundo.animalDynamics.plantConsumed > 0);
  assert.ok(pez.health > 0);
  const { esperado, hallado } = conservacion(c);
  assert.deepEqual(hallado, esperado);
});

test('la caza de una presa solitaria exige hambre real extrema y rendimiento positivo', () => {
  const mundo = createWorld(71001, paramsDeEncender({ regimen: 'abierto', hasta: 'fauna' }));
  const animal = mundo.animals.find(a => a.species === 'hare')!;
  mundo.animals = [animal];
  syncFauna(mundo.tiles, mundo.animals);
  stepWorld(mundo);
  assert.ok(animal.cuerpo);
  const persona = mundo.people[2]!, c = ctxMateriaDe(mundo);
  const apartado = c.materia.nuevo(Rol.Objeto, -1, 0), lotes = { suelo: -1, agua: -1, vida: -1, aire: -1 };
  for (const t of mundo.tiles) if (Math.hypot(t.x - animal.x, t.y - animal.y) <= 8) {
    const celda = c.terreno.celda(t.x, t.y);
    if (celda >= 0) {
      const { vida } = lotesDeCelda(c, celda, lotes);
      if (vida >= 0) c.materia.moverParte(vida, apartado, { parte: Parte.Todo, esp: 0, cuantos: 0, kappa: null });
    }
  }
  Object.assign(mundo, { places: [], structures: [], cooperationEnabled: false, adaptationEnabled: false, reproductionEnabled: false });
  Object.assign(persona, { x: animal.x, y: animal.y, hunger: 0.72, thirst: 0.1, fatigue: 0.1, command: null });
  choose(mundo, persona);
  assert.notEqual(persona.action, 'hunt');
  persona.hunger = 0.86;
  choose(mundo, persona);
  assert.equal(persona.action, 'hunt', persona.reason);
  assert.equal(persona.huntingPreyId, animal.id);
  const { esperado, hallado } = conservacion(c);
  assert.deepEqual(hallado, esperado);
});

test('el agua de la lámina repone el poro sumergido sin añadir átomos ni transformarla en agua potable', () => {
  const q = crearServicioQuimico({ modo: 'inmediato' });
  const agua = tesela(0, { terrain: 'water', biome: 'ocean', elevation: 0.36, moisture: 0, vegetation: 0, growth: 0.2 });
  const m = MundoMaterial.levantar([agua], q, { semilla: 51926 });
  const tot = totalesVacios(), lote = m.aguaAbierta(0, agua);
  m.plegar(tot);
  assert.ok(lote >= 0);
  const antes = m.arena.cuantos(lote, m.S.H2O);
  m.prepararPaso();
  m.pasar({ dt: 120, luz: 0, lluvia: false });
  m.plegar(tot);
  const vista = m.vista(0, vistaVacia());
  assert.ok(vista.moisture > 0);
  assert.equal(vista.drinkingWater, 0);
  assert.ok(m.arena.cuantos(lote, m.S.H2O) < antes);
  assert.deepEqual(m.saldo(), tot.esperado);
});

test('la convivencia cierra dos tríadas locales y un contacto entre barrios no las fusiona', () => {
  const r = RADIO_CONVIVENCIA_CELDAS;
  const xs = [0, r / 2, r, 2 * r, 2.5 * r, 3 * r];
  const lados = xs.map((): Record<string, number> => ({}));
  const cercanos = xs.map((x, i) => new Set(xs.flatMap((otro, j) => i !== j && Math.abs(otro - x) <= r ? [String(j + 1)] : [])));
  const ticks = Math.ceil(-TAU_VINCULO * TICKS_PER_DAY * Math.log1p(-THETA_VINCULO));
  for (let t = 0; t < ticks; t++) for (let i = 0; i < lados.length; i++) actualizarLado(lados[i]!, cercanos[i]!);
  const registros = xs.map((x, i) => ({ uid: i + 1, id: String(i + 1), nombre: String(i + 1), mortal: true, x, y: 0,
    cultura: [0.5, 0.5, 0.5] as const,
    fuertes: Object.entries(lados[i]!).filter(([, v]) => v >= THETA_VINCULO).map(([id]) => Number(id)) }));
  assert.ok(registros[2]!.fuertes.includes(4) && registros[3]!.fuertes.includes(3));
  assert.deepEqual(componentes(registros).map(c => c.mortales), [3, 3]);
});

test('un vecino ayuda en la obra material pendiente aunque su constructor esté descansando', () => {
  const mundo = createWorld(7, paramsDeEncender({ regimen: 'abierto', hasta: 'intentos' }));
  stepWorld(mundo);
  mundo.learningEnabled = false;
  const [constructor, ayudante] = mundo.people.filter(p => p.role === 'neighbor');
  assert.ok(constructor && ayudante?.cuerpo);
  const c = ctxMateriaDe(mundo), { x, y } = constructor;
  Object.assign(constructor, { action: 'rest', communityId: 'comunidad-test' });
  Object.assign(ayudante, { x, y, lastSocial: -1000, communityId: null });
  personaMovida(mundo, ayudante);
  const lote = c.materia.nuevo(Rol.Objeto, -1, 0), { SiO2 } = sustanciasDe(c);
  c.materia.fuente(lote, Float64Array.of(SiO2, Math.round(60e6 / c.quimica.sustancia(SiO2).masa)), c.libro);
  (ayudante.carga ??= []).push(lote);
  const s = { x, y, id: `structure-${++mundo.structureCounter}`, name: 'Obra del barrio',
    blueprintId: mundo.blueprints[0]!.id, components: [], condition: 0, water: 0, food: 0, uses: 0, builtAt: mundo.tick,
    builderId: constructor.id, obraMaterial: { piezas: [], pendiente: null, agua: -1, comida: -1, terminada: false } };
  mundo.structures.push(s);
  assert.notEqual(cooperationOpportunity(mundo, ayudante)?.kind, 'site');
  ayudante.communityId = constructor.communityId;
  const oportunidad = cooperationOpportunity(mundo, ayudante);
  assert.equal(oportunidad?.kind, 'site');
  assert.equal(oportunidad.siteId, s.id);
  const reserva = reservaJ(c, ayudante.cuerpo), ayudas = mundo.totals.constructionHelp ?? 0;
  assert.ok(cooperate(mundo, ayudante, evento => addEvent(mundo, evento)));
  assert.equal(mundo.totals.constructionHelp, ayudas + 1);
  assert.ok(estadoObra(s)?.pendiente || estadoObra(s)?.piezas.length);
  assert.ok(reservaJ(c, ayudante.cuerpo) < reserva);
  const { esperado, hallado } = conservacion(c);
  assert.deepEqual(hallado, esperado);
});
