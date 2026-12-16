/**
 * V23: el trabajo, el cobijo, la herencia y la bebida pagan y gastan materia real del cuerpo, y el guardado admite un pago parcial.
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import { channel } from 'node:diagnostics_channel';
import { choose } from '../src/world/decision/personas.js';
import { advancePopulation, CANAL_EXPOSICION, type MuestraExposicion } from '../src/world/lineage.js';
import { exposicionClimatica, calidadReposoAlAireLibre } from '../src/world/clima.js';
import { escalon } from '../src/shared/interruptores.js';
import { assertWorld, createWorld, stepWorld, TICKS_PER_DAY } from '../src/world/index.js';
import { parseParams, setParams } from '../src/world/params.js';
import { codigoForma } from '../src/shared/materia.js';
import { beberConCuerpo, recogerACuestas } from '../src/world/actuar/recursos.js';
import { performWork } from '../src/world/actuar/trabajo.js';
import { bodilyDamage, bodilyShelter } from '../src/world/decision/sentidos.js';
import { transferEstate } from '../src/world/demografia/morir.js';
import { constructionCost, facilityRestQuality, waterAvailable } from '../src/world/inventions.js';
import { conservacion, lotesDeCelda, sustanciasDe } from '../src/world/materia/ley-mundo.js';
import { estadoObra } from '../src/world/materia/piezas.js';
import { Rol } from '../src/world/materia/tipos.js';
import { ctxMateriaDe, type CtxLeyMateria } from '../src/world/motor/acceso.js';
import { conductorDe } from '../src/world/motor/contexto.js';

test('el guardado admite el trabajo pagado parcialmente por un cuerpo', () => {
  const mundo = createWorld(7, parseParams({ v23: escalon('cuerpos') }));
  const persona = mundo.people[0]!;
  persona.cuerpo = { tejido: 0, reserva: 1, digestivo: 2, plantilla: 3 };
  persona.action = 'gather';
  persona.work = 2.5;
  assertWorld(mundo);

  for (const invalido of [-0.5, 600.5, Infinity, NaN]) {
    persona.work = invalido;
    assert.throws(() => assertWorld(mundo), /Estado procedural inválido/);
  }

  setParams(mundo, parseParams({ v23: escalon('guardadoCompleto') }));
  persona.work = 2.5;
  assert.throws(() => assertWorld(mundo), /Estado procedural inválido/);
  persona.work = 2;
  assertWorld(mundo);
});

function escenarioMaterial(seed = 51926, overrides: Parameters<typeof parseParams>[0] = {}) {
  const params = parseParams(overrides, parseParams({
    v23: escalon('intentos'), motor: { hilos: 1, gpu: [] },
    construccion: { modular: true },
  }));
  const mundo = createWorld(seed, params);
  stepWorld(mundo);
  const c = ctxMateriaDe(mundo);
  const persona = mundo.people.find(p => p.role === 'neighbor')!;
  assert.ok(persona.cuerpo && persona.carga);
  return { mundo, c, persona, cuerpo: persona.cuerpo, carga: persona.carga };
}

function comprobarBalance(c: CtxLeyMateria) {
  const { esperado, hallado } = conservacion(c);
  assert.deepEqual(hallado, esperado, 'cada elemento y la energía cuadran de forma exacta');
}

function cargarPieza(c: CtxLeyMateria, carga: number[], esp: number, cuantos: number, forma: number) {
  const lote = c.materia.nuevo(Rol.Objeto, -1, forma);
  c.materia.fuente(lote, Float64Array.of(esp, cuantos), c.libro);
  carga.push(lote);
  return lote;
}

test('gather y farm pagan madera real aunque el cuerpo ya lleve piedra y una herramienta', () => {
  const { mundo, c, persona, cuerpo, carga } = escenarioMaterial();
  const { madera, SiO2 } = sustanciasDe(c);
  const util = cargarPieza(c, carga, SiO2, 40_000, codigoForma({ largo: .4, ancho: .08, grueso: .015, hueco: 0, filo: .9 }));
  assert.ok(constructionCost(mundo, persona).stone > 0, 'la herramienta pequeña no es una pieza portante');
  cargarPieza(c, carga, SiO2, 60_000, 0);
  assert.equal(constructionCost(mundo, persona).stone, 0);
  const bosque = mundo.tiles.find(t => (t.wood ?? 0) >= 3 && t.terrain !== 'water')!;
  const tierra = mundo.tiles.find(t => t.terrain === 'meadow' && t.moisture > .25 && t.vegetation < .8)!;
  assert.ok(bosque && tierra);
  const celdaBosque = c.terreno.celda(bosque.x, bosque.y), celdaTierra = c.terreno.celda(tierra.x, tierra.y);
  const { vida } = lotesDeCelda(c, celdaBosque, { agua: -1, suelo: -1, vida: -1, aire: -1 });
  const { suelo } = lotesDeCelda(c, celdaTierra, { agua: -1, suelo: -1, vida: -1, aire: -1 });
  const maderaAntes = c.materia.cuantos(vida, madera), masaUtil = c.materia.vista(util).masa;
  persona.x = bosque.x; persona.y = bosque.y;
  Object.assign(persona, { hunger: .2, thirst: .2, fatigue: .2, values: { 'ready:gather': 5 } });
  choose(mundo, persona);
  assert.equal(persona.action, 'gather', 'la piedra que ya lleva no bloquea la búsqueda de madera');
  assert.ok(recogerACuestas(mundo, persona, cuerpo, bosque));
  assert.ok(c.materia.cuantos(vida, madera) < maderaAntes);
  assert.ok(persona.materials.wood >= 1);
  assert.ok(c.materia.vista(util).masa < masaUtil, 'la extracción desgasta el útil real');
  comprobarBalance(c);

  persona.x = tierra.x; persona.y = tierra.y;
  persona.values = { 'ready:farm': 5 };
  choose(mundo, persona);
  assert.equal(persona.action, 'farm');
  persona.work = 45;
  const antes = tierra.cultivation ?? 0, maderaEnSuelo = c.materia.cuantos(suelo, madera);
  const fuentes = c.libro.fuentes.slice(), masaTrasRecoger = c.materia.vista(util).masa;
  performWork(mundo, persona, tierra);
  assert.ok((tierra.cultivation ?? 0) > antes + .18, 'el útil real mejora el cultivo');
  assert.ok(c.materia.vista(util).masa < masaTrasRecoger);
  assert.ok(c.materia.cuantos(suelo, madera) > maderaEnSuelo);
  assert.deepEqual(c.libro.fuentes, fuentes);
  comprobarBalance(c);

  persona.materials.wood = 12;
  const preparado = tierra.cultivation, maderaTrasLabrar = c.materia.cuantos(suelo, madera);
  persona.work = 45;
  performWork(mundo, persona, tierra);
  assert.equal(tierra.cultivation, preparado, 'la vista escalar no paga otro cultivo');
  assert.equal(c.materia.cuantos(suelo, madera), maderaTrasLabrar);
  comprobarBalance(c);
});

test('MundoMaterial produce más biomasa con cultivo y conserva sus átomos', () => {
  function fruto(cultivation: number) {
    const { mundo, c } = escenarioMaterial(7);
    const vidas = mundo.tiles.filter(t => t.x < 16 && t.y < 16 && t.terrain === 'meadow' && t.vegetation > .3 && t.moisture > .25)
      .map(tile => {
        tile.cultivation = cultivation;
        return lotesDeCelda(c, c.terreno.celda(tile.x, tile.y), { agua: -1, suelo: -1, vida: -1, aire: -1 }).vida;
      });
    assert.ok(vidas.length);
    const biomasa = () => vidas.reduce((sum, vida) => sum + c.materia.vista(vida).masa, 0);
    const inicial = biomasa();
    for (let i = 0; i < 60; i++) stepWorld(mundo);
    comprobarBalance(c);
    return biomasa() - inicial;
  }
  const control = fruto(0), cultivado = fruto(1);
  assert.ok(cultivado > control, `biomasa cultivada ${cultivado} frente al control ${control}`);
});

test('las tres cubiertas iniciales tienen piezas propias, cobijo y descanso material', () => {
  const { mundo, c, persona } = escenarioMaterial();
  const iniciales = mundo.structures.filter(s => s.id.startsWith('structure-legacy-'));
  assert.equal(iniciales.length, 3);
  for (const s of iniciales) {
    const obra = estadoObra(s);
    assert.ok(obra?.terminada && obra.piezas.length === 1);
    assert.ok(c.materia.propio(obra.piezas[0]!.lote));
    assert.ok(bodilyShelter(mundo, s) > 0);
    persona.x = s.x; persona.y = s.y;
    assert.ok(facilityRestQuality(mundo, persona) > calidadReposoAlAireLibre(mundo, persona));
  }
  comprobarBalance(c);
});

test('la herencia de un cuerpo deja carga y cadáver sin transferencias escalares', () => {
  const { mundo, c, persona, carga } = escenarioMaterial();
  const receptor = mundo.people.find(p => p !== persona && p.role === 'neighbor')!;
  receptor.x = persona.x; receptor.y = persona.y;
  const { SiO2 } = sustanciasDe(c);
  cargarPieza(c, carga, SiO2, 30_000, 0);
  const celda = c.terreno.celda(persona.x, persona.y);
  const nCadaveres = c.materia.lotes(celda, Rol.Cadaver, new Float64Array(0));
  const nObjetos = c.materia.lotes(celda, Rol.Objeto, new Float64Array(0));
  const perdidas = { ...mundo.demographyDynamics };
  persona.inventory = 0.2;
  persona.materials = { wood: 5, stone: 7 };
  receptor.inventory = 0;
  receptor.materials = { wood: 0, stone: 0 };
  transferEstate(mundo, persona, () => assert.fail('herencia escalar inesperada'));
  assert.equal(receptor.inventory, 0);
  assert.deepEqual(receptor.materials, { wood: 0, stone: 0 });
  assert.deepEqual(mundo.demographyDynamics, perdidas);
  assert.equal(persona.cuerpo, undefined);
  assert.equal(carga.length, 0);
  assert.equal(c.materia.lotes(celda, Rol.Cadaver, new Float64Array(0)), nCadaveres + 1);
  assert.equal(c.materia.lotes(celda, Rol.Objeto, new Float64Array(0)), nObjetos + 1);
  comprobarBalance(c);
});

test('el habitante llena y bebe de una vasija material sin objetos escalares', () => {
  const { mundo, c, persona, cuerpo, carga } = escenarioMaterial(7, { agua: { cuencas: 0.36 } });
  const { SiO2, H2O } = sustanciasDe(c);
  const jarra = cargarPieza(c, carga, SiO2, 20_000, codigoForma({ largo: .15, ancho: .12, grueso: .14, hueco: .7, filo: 0 }));
  const fuente = mundo.tiles.find(t => t.terrain !== 'water' && waterAvailable(mundo, t) > 1)!;
  assert.ok(fuente);
  const humedas = mundo.tiles.filter(t => waterAvailable(mundo, t) > 0);
  const seco = mundo.tiles.find(t => t.terrain === 'meadow' && humedas.every(h => Math.hypot(h.x - t.x, h.y - t.y) > 10))!;
  assert.ok(seco);
  persona.x = fuente.x; persona.y = fuente.y;
  persona.action = 'drink'; persona.target = { x: fuente.x, y: fuente.y };
  const d = conductorDe(mundo)!;
  d.publicarFilas(); d.organismos.tabla.publicar(mundo.tick);
  persona.thirst = 0.1;
  persona.command = null;
  assert.equal(persona.technology.items.length, 0);
  assert.ok(beberConCuerpo(mundo, persona, cuerpo, fuente) > 0);
  const guardado = c.materia.cuantos(jarra, H2O);
  assert.ok(guardado > 0);

  persona.x = seco.x; persona.y = seco.y;
  persona.thirst = 0.9;
  choose(mundo, persona);
  assert.equal(persona.action, 'drink');
  assert.deepEqual(persona.target, { x: seco.x, y: seco.y });
  assert.ok(beberConCuerpo(mundo, persona, cuerpo, seco) > 0);
  assert.ok(c.materia.cuantos(jarra, H2O) < guardado);
  comprobarBalance(c);
});

test('el abrigo a cuestas reduce la exposición y pierde materia por desgaste', () => {
  const { mundo, c, persona, carga } = escenarioMaterial();
  const { madera } = sustanciasDe(c);
  const manto = cargarPieza(c, carga, madera, 60_000, codigoForma({ largo: 1.1, ancho: 1.1, grueso: .005, hueco: .45, filo: 0 }));
  const expuesta = mundo.tiles.find(t => t.terrain === 'meadow' && bodilyShelter(mundo, t) === 0)!;
  persona.x = expuesta.x; persona.y = expuesta.y;
  mundo.tick = 10;
  while (exposicionClimatica(mundo, persona) < 0.4 && mundo.tick < 15 * TICKS_PER_DAY) mundo.tick += 10;
  assert.ok(exposicionClimatica(mundo, persona) >= 0.4);
  for (const p of mundo.people) p.demography.age = mundo.tick - p.bornAt;
  const muestra: MuestraExposicion[] = [], canal = channel(CANAL_EXPOSICION);
  const observar = (dato: unknown) => muestra.push(dato as MuestraExposicion);
  canal.subscribe(observar);
  const masa = c.materia.vista(manto).masa;
  const previsto = bodilyDamage(mundo, persona, persona, 0);
  try { advancePopulation(mundo, { emit() {} }); } finally { canal.unsubscribe(observar); }
  const propio = muestra.find(m => m.id === persona.id);
  assert.ok(propio && propio.aportePrenda > 0);
  assert.equal(previsto, propio.dano.starvation + propio.dano.dehydration + propio.dano.exposure);
  assert.ok(propio.dano.exposure < propio.exposicionSoloTecho);
  assert.ok(c.materia.vista(manto).masa < masa);
  comprobarBalance(c);
});

test('la caza consulta provisión comestible a cuestas bajo cuerpos', () => {
  const { mundo, c, persona, carga } = escenarioMaterial();
  const presa = mundo.animals.find(a => {
    const t = mundo.tiles.find(t => t.x === a.x && t.y === a.y);
    return a.health > 0 && (t?.fauna ?? 0) >= 1 && t?.terrain !== 'water';
  })!;
  assert.ok(presa);
  Object.assign(persona, { x: presa.x, y: presa.y, inventory: .25, hunger: .4, thirst: .2, fatigue: .2,
    values: { 'ready:hunt': 5 } });
  choose(mundo, persona);
  assert.equal(persona.action, 'hunt', 'el inventario escalar lleno no bloquea la caza');
  const { CH2 } = sustanciasDe(c);
  cargarPieza(c, carga, CH2, 60_000, 0);
  persona.inventory = 0;
  choose(mundo, persona);
  assert.notEqual(persona.action, 'hunt', 'la provisión física suficiente evita otra caza');
  comprobarBalance(c);
});

test('una visita de cuidado depende de comida real a cuestas', () => {
  const { mundo, c, persona, carga } = escenarioMaterial();
  const lugar = mundo.places[0]!, otro = mundo.people.find(p => p !== persona && p.role === 'neighbor')!;
  Object.assign(otro, { x: lugar.x, y: lugar.y, hunger: .4 });
  Object.assign(persona, { x: lugar.x, y: lugar.y, inventory: .25, hunger: .15, thirst: .2, fatigue: .2,
    values: { 'ready:approach': 5 }, habits: [{ placeId: lugar.id, strength: 1, observations: 2,
      demonstrator: otro.id, sourceEvent: 'cuidado', repetitions: 0, evidence: [] }] });
  const d = conductorDe(mundo)!;
  d.publicarFilas(); d.organismos.tabla.publicar(mundo.tick);
  choose(mundo, persona);
  assert.doesNotMatch(persona.reason, /Recuerda el cuidado compartido/);
  persona.inventory = 0;
  cargarPieza(c, carga, sustanciasDe(c).CH2, 60_000, 0);
  choose(mundo, persona);
  assert.match(persona.reason, /Recuerda el cuidado compartido/);
  comprobarBalance(c);
});
