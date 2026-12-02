import assert from 'node:assert/strict';
import test from 'node:test';
import { balanceConservacion, paramsDeEncender } from '../scripts/lab/encender.mjs';
import { materializeAnimals } from '../src/world/animals.js';
import { climaMaterial } from '../src/world/clima.js';
import { decisionVacia, elegirFaunaV23, vidaMaxima } from '../src/world/decision/fauna.js';
import { createWorld, stepWorld, TICKS_PER_DAY } from '../src/world/index.js';
import { genomaFundador, leyFauna, muertesFaunaPorCausa } from '../src/world/ley-fauna.js';
import { basalJ, concebir, funcionVitalFauna, gestar, metabolizar, plantillaDe } from '../src/world/materia/cuerpo.js';
import { sustanciasDe } from '../src/world/materia/ley-mundo.js';
import { CUENTA, MundoMaterial, totalesVacios } from '../src/world/materia/mundo.js';
import { crearServicioQuimico } from '../src/world/materia/servicio.js';
import { Parte, Rol, type LoteRef } from '../src/world/materia/tipos.js';
import { ctxMateriaDe, type CtxLeyMateria } from '../src/world/motor/acceso.js';
import { assertLifeState } from '../src/world/validation.js';

const mundoFauna = () => createWorld(7, paramsDeEncender({ regimen: 'abierto', hasta: 'fauna' }));
const exacta = (esp: number, cuantos: number) => ({ parte: Parte.Exacta, esp, cuantos, kappa: null });
const mover = (c: CtxLeyMateria, de: LoteRef, a: LoteRef, esp: number, cuantos: number) =>
  c.materia.moverParte(de, a, exacta(esp, cuantos));

test('los fundadores materiales tienen edades reproducibles y un salto del reloj no envejece sus cuerpos', () => {
  const w = mundoFauna();
  const tile = { ...w.tiles[0]!, fauna: 32, species: 'hare' as const };
  const edades = (semilla: number) => materializeAnimals(semilla, [tile], 0, true).map(a => a.age);
  assert.deepEqual(edades(7), edades(7));
  assert.notDeepEqual(edades(7), edades(8));
  assert.ok(new Set(edades(7)).size > 20);

  stepWorld(w);
  const a = w.animals[0]!, c = ctxMateriaDe(w), edad = a.age;
  const limiteAnterior = vidaMaxima(plantillaDe(c, a.cuerpo!).masaAdulta);
  w.tick += Math.ceil(limiteAnterior) + TICKS_PER_DAY;
  leyFauna.F5!(c);
  assert.ok(w.animals.includes(a));
  assert.equal(a.age, edad);
  leyFauna.F2!(c);
  leyFauna.F3!(c);
  leyFauna.F4!(c);
  assert.equal(a.age, edad + 1);
  assert.equal(balanceConservacion(w)?.ok, true);
});

test('el basal impagado consume tejido y la muerte se registra aunque se borre la crónica', () => {
  const w = mundoFauna();
  stepWorld(w);
  const a = w.animals[0]!, c = ctxMateriaDe(w), cu = a.cuerpo!, grasa = sustanciasDe(c).CH2;
  const apartado = c.materia.nuevo(Rol.Objeto, -1, 0);
  const g = c.materia.cuantos(cu.tejido, grasa);
  // El cuerpo llega al siguiente metabolismo con agua y oxígeno, combustible libre agotado y poco lípido funcional.
  mover(c, cu.reserva, apartado, grasa, c.materia.cuantos(cu.reserva, grasa));
  c.materia.moverParte(cu.digestivo, apartado, { parte: Parte.Todo, esp: 0, cuantos: 0, kappa: null });
  mover(c, cu.tejido, apartado, grasa, Math.floor(g / 2));
  assert.ok(funcionVitalFauna(c, cu));
  w.tick++;
  leyFauna.F2!(c);
  leyFauna.F3!(c);
  leyFauna.F4!(c);
  assert.ok(c.materia.cuantos(cu.tejido, grasa) < Math.ceil(g / 2));
  assert.equal(funcionVitalFauna(c, cu), false);
  leyFauna.F5!(c);
  assert.ok(!w.animals.includes(a));
  w.events.length = 0;
  assert.equal(muertesFaunaPorCausa(w)['inanición'], 1);
  assert.equal(w.animalDynamics.deaths, 1);
  assert.doesNotThrow(() => assertLifeState(w));
  assert.equal(balanceConservacion(w)?.ok, true);
});

test('la deshidratación y el frío deterioran constituyentes distintos del tejido', () => {
  for (const causa of ['deshidratación', 'exposición'] as const) {
    const w = mundoFauna();
    stepWorld(w);
    const c = ctxMateriaDe(w);
    const adulto = w.animals.reduce((a, b) => c.materia.vista(a.cuerpo!.tejido).masa >= c.materia.vista(b.cuerpo!.tejido).masa ? a : b);
    const cu = adulto.cuerpo!, { H2O, proteina } = sustanciasDe(c);
    const apartado = c.materia.nuevo(Rol.Objeto, -1, 0);
    const esp = causa === 'deshidratación' ? H2O : proteina;
    const cantidad = c.materia.cuantos(cu.tejido, esp);
    mover(c, cu.tejido, apartado, esp, Math.floor(cantidad * (esp === H2O ? 0.2 : 0.5)));
    if (causa === 'deshidratación') {
      for (const fuente of [cu.reserva, cu.digestivo]) mover(c, fuente, apartado, H2O, c.materia.cuantos(fuente, H2O));
    } else {
      c.materia.moverCalor(cu.tejido, apartado, Math.round(c.materia.calor(cu.tejido) / 4));
    }
    assert.ok(funcionVitalFauna(c, cu));
    const antes = c.materia.cuantos(cu.tejido, esp);
    assert.equal(metabolizar(c, cu, c.terreno.celda(adulto.x, adulto.y), 1, adulto.age), causa);
    assert.ok(c.materia.cuantos(cu.tejido, esp) < antes);
    assert.equal(funcionVitalFauna(c, cu), false);
    assert.equal(balanceConservacion(w)?.ok, true);
  }
});

test('el parto a término precede a la baja por desgaste senescente', () => {
  const w = mundoFauna();
  stepWorld(w);
  const madre = w.animals[0]!, padre = w.animals[1]!, c = ctxMateriaDe(w), cu = madre.cuerpo!;
  const plantilla = plantillaDe(c, cu), unidadKg = plantilla.partes.reduce((kg, t) =>
    kg + c.quimica.sustancia(t.id).masa * t.nu / 1e6, 0);
  concebir(c, cu, { genoma: madre.fauna!.genoma, otro: padre.uid!, inicio: c.tick });
  for (const { id, nu } of plantilla.partes) {
    mover(c, cu.tejido, cu.gestacion!.embrion, id, nu * Math.ceil(plantilla.m0 / unidadKg));
  }
  const { proteina } = sustanciasDe(c);
  const apartado = c.materia.nuevo(Rol.Objeto, -1, 0);
  mover(c, cu.tejido, apartado, proteina, Math.floor(c.materia.cuantos(cu.tejido, proteina) / 2));
  assert.ok(funcionVitalFauna(c, cu));
  madre.age = Math.ceil(1.5 * vidaMaxima(plantilla.masaAdulta));
  w.tick = madre.age;
  assert.ok(basalJ(c, cu, 1, madre.age) > basalJ(c, cu, 1, 0));
  leyFauna.F2!(c);
  leyFauna.F3!(c);
  leyFauna.F4!(c);
  leyFauna.F5!(c);
  assert.ok(w.animals.some(a => a.parents[0] === madre.id));
  assert.ok(!w.animals.includes(madre));
  assert.equal(muertesFaunaPorCausa(w).senescencia, 1);
  assert.equal(balanceConservacion(w)?.ok, true);
});

test('gestar requiere energía y agua por encima del mantenimiento inmediato', () => {
  const w = mundoFauna();
  stepWorld(w);
  const madre = w.animals[0]!, c = ctxMateriaDe(w), cu = madre.cuerpo!, p = plantillaDe(c, cu);
  const { CH2, H2O } = sustanciasDe(c), apartado = c.materia.nuevo(Rol.Objeto, -1, 0);
  concebir(c, cu, { genoma: madre.fauna!.genoma, otro: w.animals[1]!.uid!, inicio: c.tick });
  for (const { id, nu } of p.partes) mover(c, cu.tejido, cu.digestivo, id, 20 * nu);
  const combustible = c.materia.cuantos(cu.reserva, CH2), agua = c.materia.cuantos(cu.reserva, H2O);
  mover(c, cu.reserva, apartado, CH2, combustible);
  assert.equal(gestar(c, cu, 1, madre.age), 0);
  if (!cu.gestacion) concebir(c, cu, { genoma: madre.fauna!.genoma, otro: w.animals[1]!.uid!, inicio: c.tick });
  mover(c, apartado, cu.reserva, CH2, combustible);
  mover(c, cu.reserva, apartado, H2O, agua);
  assert.equal(gestar(c, cu, 1, madre.age), 0);
  if (!cu.gestacion) concebir(c, cu, { genoma: madre.fauna!.genoma, otro: w.animals[1]!.uid!, inicio: c.tick });
  mover(c, apartado, cu.reserva, H2O, agua);
  metabolizar(c, cu, c.terreno.celda(madre.x, madre.y), 1, madre.age);
  assert.ok(gestar(c, cu, 60, madre.age) > 0);
  assert.equal(balanceConservacion(w)?.ok, true);
});

test('la sed impulsa búsqueda en territorio seco y aprovecha un agua alcanzable', () => {
  const celdas = [{ celda: 1, x: 1, y: 0, d: 1, comida: 1, agua: 0, habitable: true, libre: 100 }];
  const p = { agentes: [], nAgentes: 0, celdas, nCeldas: 1, alarma: 0, jPorComida: 100000, carronaJ: 0 };
  const a = { uid: 1, x: 0, y: 0, masa: 2.5, genoma: genomaFundador(0), hambre: 0.1, sed: 0.9, reservaRel: 0.9,
    reservaJ: 10000, habituacion: 0, sobresalto: 0, fertil: true, jPorKgCarne: 100000 };
  assert.equal(elegirFaunaV23(a, p, () => 0.4, decisionVacia()).accion, 'roam');
  celdas[0]!.agua = 0.5;
  assert.equal(elegirFaunaV23(a, p, () => 0.4, decisionVacia()).accion, 'drink');
  assert.equal(elegirFaunaV23({ ...a, sed: 0, hambre: 0 }, p, () => 0.4, decisionVacia()).accion, 'rest');
});

test('en el mismo tick conviven un frente húmedo y una región seca, con persistencia y modulación estacional', () => {
  const clima = (tick: number, x: number, y: number, amplitud = 0.25) => climaMaterial(7, tick, x, y, amplitud);
  const campo = [-96, -64, -32, 0, 32, 64, 96].flatMap(x => [-64, 0, 64].map(y => ({ x, y, k: clima(0, x, y) })));
  const humeda = campo.find(p => p.k.lluviaEscala > 0.3)!;
  const seca = campo.find(p => !p.k.lluvia)!;
  assert.ok(humeda && seca);
  assert.ok(clima(600, humeda.x, humeda.y).lluvia);
  assert.ok(!clima(600, seca.x, seca.y).lluvia);
  const templada = clima(0, humeda.x, humeda.y, 0);
  assert.notEqual(humeda.k.evapScale, templada.evapScale);
  assert.notEqual(humeda.k.growthScale, templada.growthScale);
  assert.notEqual(humeda.k.lluviaEscala, templada.lluviaEscala);
});

test('el interior seco carece de mar propio y las plantas pasan agua real al aire', async () => {
  const origen = createWorld(7).tiles[0]!;
  const suelo = { ...origen, x: 0, y: 0, terrain: 'meadow' as const, biome: 'grassland' as const,
    feature: undefined, moisture: 0.35, vegetation: 0.7, wood: 0, drinkingWater: 0, fertility: 0.8 };
  const costa = { ...suelo, x: 16, terrain: 'water' as const, biome: 'ocean' as const, drinkingWater: 1 };
  const q = crearServicioQuimico({ modo: 'inmediato' });
  try {
    const balances = [false, true].map(sol => {
      const m = MundoMaterial.levantar([suelo, costa], q, { semilla: 7 }), tot = totalesVacios();
      const H2O = m.S.H2O;
      assert.equal(m.arena.cuantos(m.mar[0]!, H2O), 0);
      assert.ok(m.arena.cuantos(m.mar[1]!, H2O) > 0);
      m.plegar(tot);
      for (let i = 0; i < 12; i++) {
        m.prepararPaso();
        m.pasarLocal({ dt: 60, luz: sol ? 1 : 0, lluvia: false });
        m.recibir();
        m.plegar(tot);
        assert.deepEqual(m.saldo(), tot.esperado);
      }
      assert.equal(m.arena.cuantos(m.mar[0]!, H2O), 0);
      return tot.cuentas[CUENTA.TRANSPIRACION]!;
    });
    assert.equal(balances[0], 0n);
    assert.ok(balances[1]! > 0n);
  } finally {
    await q.cerrar();
  }
});
