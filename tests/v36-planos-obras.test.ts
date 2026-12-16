/**
 * V36: planos de obra (criterio V35, ensayos pagados, planta compacta) y obras materiales
 * (piezas, cobijo, despensa, empedrado) conservan calor, piedra y el saldo del mundo.
 */
import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { escalon } from '../src/shared/interruptores.js';
import type { StructureView } from '../src/shared/life.js';
import { codigoForma, formaDeCodigo } from '../src/shared/materia.js';
import { CAPACIDAD_ATOMO } from '../src/shared/naturaleza.js';
import { INTERVALO_ECOLOGIA_TICKS } from '../src/world/ecologia-constantes.js';
import { createWorld, tileAt } from '../src/world/index.js';
import { COLOCACION_J_POR_KG, completeConstruction, consumirDepositoObra, empedrar, invent, inventionCandidates, inventionOpportunity,
  paretoCandidates, type PlanoObra } from '../src/world/inventions.js';
import { move } from '../src/world/actuar/mover.js';
import { choose } from '../src/world/decision/personas.js';
import { comprobarInvariantes, comprobarLeyes } from '../src/world/invariantes.js';
import { reservaJ } from '../src/world/materia/cuerpo.js';
import { conservacion, lotesDeCelda, rocaDe, sustanciasDe } from '../src/world/materia/ley-mundo.js';
import { calidadEmpedrado, celdaObra, colocarPieza, depositarEnObra, desgastarEmpedrado, leyObra, lotesEnObra, prestacionesDePiezas, prestacionesObra,
  stockObra, type EstadoObra } from '../src/world/materia/piezas.js';
import { Rol } from '../src/world/materia/tipos.js';
import { ctxMateriaDe } from '../src/world/motor/acceso.js';
import { unSoloDueno } from '../src/world/motor/contratos.js';
import { crearMotor } from '../src/world/motor/coordinador.js';
import { addEvent } from '../src/world/mundo/crear.js';
import { parseParams } from '../src/world/params.js';
import { personaMovida } from '../src/world/rejilla.js';

const forma = (grueso: number, hueco: number) => codigoForma({ largo: 1, ancho: 1, grueso, hueco, filo: 0 });

function escena(t: TestContext, semilla = 51926, x = 24, y = 8) {
  const mundo = createWorld(semilla, parseParams({ v23: escalon('obra') }));
  const persona = mundo.people[2]!;
  const punto = { x, y };
  Object.assign(persona, punto, { target: punto, hunger: 0, thirst: 0.8, fatigue: 0 });
  const motor = crearMotor(mundo, unSoloDueno(semilla));
  t.after(() => motor.cerrar());
  motor.cargar({ world: mundo, materia: null }, 0);
  const c = ctxMateriaDe(mundo), S = sustanciasDe(c);
  const tile = tileAt(mundo, punto)!;
  const celda = celdaObra(c, punto);
  const lote = (esp: number, cuantos: number, geometria = 0, sitio = -1) => {
    const l = c.materia.nuevo(Rol.Objeto, sitio, geometria);
    const atomos = c.quimica.sustancia(esp).atomos.reduce((a, b) => a + b, 0);
    c.materia.fuente(l, Float64Array.of(esp, cuantos, 0, Math.round(290 * cuantos * CAPACIDAD_ATOMO * atomos)), c.libro);
    return l;
  };
  const balance = () => {
    const { esperado, hallado } = conservacion(c);
    assert.deepEqual(hallado, esperado);
    assert.deepEqual([...comprobarInvariantes(mundo), ...comprobarLeyes(mundo, [leyObra])]
      .filter(v => v.gravedad === 'dura'), []);
  };
  return { mundo, persona, punto, c, S, tile, celda, lote, balance, motor };
}

test('el criterio V35 encadena 186 crecimientos de padres con cero usos en la misma planta libre', () => {
  // Se mantienen material y necesidad constantes y solo se ofrece la variación de área de V35.
  const servicioPorCelda = 0.5, masaPorCelda = 16;
  let padre = { area: 1, uses: 0 };
  while (padre.area < 187) {
    const area = padre.area + 1;
    const value = servicioPorCelda * area, anterior = servicioPorCelda * padre.area;
    const efficiency = value / (masaPorCelda * area * COLOCACION_J_POR_KG);
    assert.equal(efficiency, servicioPorCelda / (masaPorCelda * COLOCACION_J_POR_KG));
    assert.ok(value > anterior);
    const [aceptado] = paretoCandidates([{ components: [], parents: [String(padre.area)], value, efficiency, novelty: 1 - anterior / value }]);
    assert.ok(aceptado);
    padre = { area, uses: 0 };
  }
  assert.deepEqual(padre, { area: 187, uses: 0 });
});

test('los ensayos pagados agotan los cambios útiles, y repiten sobre servicio observado en vez de seguir al catálogo', t => {
  const { mundo, persona, c, S, lote } = escena(t);
  for (const tile of mundo.tiles) if (tile.x >= 16 && tile.x < 32 && tile.y >= 0 && tile.y < 16) tile.terrain = 'meadow';
  persona.carga = [lote(S.SiO2, 500_000, forma(0.12, 0.25))];
  const base = mundo.blueprints[0]!;
  const agregar = (p: PlanoObra, uses: number) => {
    const id = `blueprint-obra-${1000 + mundo.blueprints.length}`;
    mundo.blueprints.push({ ...base, id, uses, inventorId: persona.id, generation: 1, planoMaterial: p } as typeof base);
    persona.blueprintId = id;
    return id;
  };
  const elefante = agregar({ area: 187, compacto: false, forma: forma(0.12, 0.25) }, 0);
  const propuestas = () => inventionCandidates(mundo, persona);
  assert.ok(propuestas().length > 0);
  assert.ok(propuestas().every(p => !p.parents.includes(elefante)));
  const emitir = (e: Parameters<typeof addEvent>[1]) => addEvent(mundo, e);
  const antes = reservaJ(c, persona.cuerpo!);
  let ensayos = 0;
  while (ensayos < 200 && invent(mundo, persona, emitir)) {
    ensayos++;
    const creado = mundo.blueprints.at(-1)!;
    assert.equal(creado.uses, 0);
    assert.deepEqual(creado.parents, [base.id]);
  }
  assert.ok(ensayos > 0 && ensayos < 200);
  assert.equal(propuestas().length, 0);
  assert.ok(reservaJ(c, persona.cuerpo!) < antes);

  const probado = agregar({ area: 4, compacto: false, forma: forma(0.015, 0.25) }, 3);
  const mutaciones = () => propuestas().filter(p => p.parents.includes(probado)).map(p => p.planoMaterial!);
  persona.thirst = 0; persona.fatigue = 1;
  const cubierta = mutaciones();
  assert.ok(cubierta.some(p => p.area < 4));
  persona.fatigue = 0.4; persona.thirst = 0.8;
  assert.ok(mutaciones().some(p => formaDeCodigo(p.forma).grueso > 0.015));
  assert.ok(propuestas().every(p => p.planoMaterial!.area < 187));
});

test('la demanda de vecinos da servicio marginal a una planta que una sola persona no necesita', t => {
  const { mundo, persona, punto, c, S, lote } = escena(t);
  for (const tile of mundo.tiles) if (tile.x >= 16 && tile.x < 32 && tile.y >= 0 && tile.y < 16) tile.terrain = 'meadow';
  const vecinos = mundo.people.filter(p => p !== persona);
  assert.ok(vecinos.length >= 6);
  for (const p of vecinos) {
    Object.assign(p, { x: punto.x + 10, y: punto.y, hunger: 0, thirst: 0.2, fatigue: 0.6 });
    personaMovida(mundo, p);
  }
  Object.assign(persona, { hunger: 0, thirst: 0.2, fatigue: 0.6, curiosity: 0.8 });
  persona.carga = [lote(S.SiO2, 500_000, forma(0.12, 0.25))];
  assert.ok(inventionCandidates(mundo, persona).every(p => p.planoMaterial!.area <= 1));
  for (const [i, p] of vecinos.slice(0, 8).entries()) {
    Object.assign(p, { x: punto.x + i % 3 - 1, y: punto.y + Math.floor(i / 3) - 1 });
    personaMovida(mundo, p);
  }
  assert.equal(inventionCandidates(mundo, persona)[0]?.planoMaterial?.area, 2);
  assert.ok(inventionOpportunity(mundo, persona)!.score > 0.4);
  Object.assign(persona, { fatigue: 0, thirst: 0.1, hunger: 0 });
  choose(mundo, persona);
  assert.equal(persona.action, 'invent');
  assert.deepEqual(conservacion(c).hallado, conservacion(c).esperado);
});

test('un plano salido del registro se construye con piezas pagadas y entrega cobijo', t => {
  const { mundo, persona, c, S, tile, lote, balance } = escena(t);
  for (const vecino of mundo.tiles) if (vecino.x >= 16 && vecino.x < 32 && vecino.y >= 0 && vecino.y < 16) vecino.terrain = 'meadow';
  const muestra = lote(S.SiO2, 500_000, forma(0.12, 0.25));
  persona.carga = [muestra];
  const emitir = (e: Parameters<typeof addEvent>[1]) => addEvent(mundo, e);
  assert.ok(invent(mundo, persona, emitir));
  const elegido = mundo.blueprints.at(-1)! as typeof mundo.blueprints[number] & { planoMaterial: PlanoObra };
  const corte = elegido.planoMaterial;
  persona.carga.unshift(lote(S.SiO2, 500_000, corte.forma));
  const anterior = reservaJ(c, persona.cuerpo!);
  const s = completeConstruction(mundo, persona, tile, emitir);
  assert.ok(s);
  for (const punto of s.cells!.slice(1)) {
    Object.assign(persona, punto);
    personaMovida(mundo, persona);
    persona.carga.unshift(lote(S.SiO2, 500_000, corte.forma));
    assert.equal(completeConstruction(mundo, persona, tileAt(mundo, punto)!, emitir), s);
  }
  assert.equal(s.blueprintId, elegido.id);
  assert.equal(s.cells!.length, corte.area);
  assert.ok(s.condition >= 0.5 && prestacionesObra(c, s).cobijo > 0);
  assert.ok(reservaJ(c, persona.cuerpo!) < anterior);
  balance();
});

test('a igual superficie la planta compacta reduce el perímetro expuesto de una obra probada', t => {
  const { mundo, persona, S, lote } = escena(t);
  for (const tile of mundo.tiles) if (tile.x >= 16 && tile.x < 32 && tile.y >= 0 && tile.y < 16) tile.terrain = 'meadow';
  Object.assign(persona, { fatigue: 0.8, thirst: 0 });
  const seccion = forma(0.064, 0);
  persona.carga = [lote(S.SiO2, 500_000, seccion)];
  // Ya se conocen los cambios de tamaño y la compacidad se ensaya a igual área, incluso por encima de seis celdas.
  const base = mundo.blueprints[0]!;
  const area = 8;
  for (const [i, planoMaterial] of [
    { area, compacto: false, forma: seccion },
    { area: area - 1, compacto: false, forma: seccion },
    { area: 1, compacto: true, forma: seccion },
    { area: 1, compacto: true, forma: forma(0.12, formaDeCodigo(forma(0.12, 0.25)).hueco / 2) },
  ].entries()) {
    mundo.blueprints.push({ ...base, id: `blueprint-obra-${i + 10}`, inventorId: persona.id,
      uses: i === 0 ? 1 : 0, planoMaterial } as typeof base);
  }
  const propuestas = inventionCandidates(mundo, persona);
  assert.ok(propuestas.some(p => p.parents.includes('blueprint-obra-10')
    && p.planoMaterial!.area === area && p.planoMaterial!.compacto));
});

test('agua y alimento ocupan volúmenes físicos independientes y salen al cuerpo o al suelo con su calor', t => {
  const { mundo, persona, punto, c, S, celda, lote, balance } = escena(t);
  const obra: EstadoObra = { piezas: [], pendiente: null, agua: -1, comida: -1, terminada: true };
  const s: StructureView & { obraMaterial: EstadoObra } = {
    ...punto, id: `structure-${++mundo.structureCounter}`, blueprintId: 'blueprint-base', cells: [punto],
    name: 'Obra', components: [], condition: 1, water: 0, food: 0, uses: 0, builtAt: 0, builderId: persona.id, obraMaterial: obra,
  };
  mundo.structures.push(s);
  colocarPieza(c, s.id, lote(S.SiO2, 500_000, forma(0.12, 0.25), celda), celda);
  const agua = lote(S.H2O, 4_000_000);
  const llena = depositarEnObra(c, s, 'agua', agua, 100);
  const capacidadAgua = prestacionesObra(c, s).volumen * 1000;
  assert.ok(llena > capacidadAgua - 0.0001 && llena <= capacidadAgua);
  const madera = lote(S.madera, Math.ceil(6e6 / c.quimica.sustancia(S.madera).masa));
  const maderaAntes = c.materia.cuantos(madera, S.madera);
  const destino = { x: punto.x + 1, y: punto.y };
  tileAt(mundo, punto)!.terrain = tileAt(mundo, destino)!.terrain = 'meadow';
  const pasar = () => {
    Object.assign(persona, destino, { action: 'explore', target: punto, hunger: 0 });
    personaMovida(mundo, persona);
    move(mundo, persona, (x, y) => tileAt(mundo, { x, y }));
    assert.deepEqual({ x: persona.x, y: persona.y }, punto);
  };
  persona.carga = [madera];
  pasar();
  assert.equal(stockObra(c, s, 'comida'), 0);
  assert.equal(mundo.inventionDynamics.foodStored, 0);

  const comida = lote(S.CH2, 100_000);
  c.materia.fuente(comida, Float64Array.of(S.madera, 100), c.libro);
  persona.carga.push(comida);
  pasar();
  Object.assign(persona, punto);
  personaMovida(mundo, persona);
  assert.ok(stockObra(c, s, 'comida') > 0);
  assert.ok(c.materia.vista(comida).masa >= 0.5);
  assert.equal(c.materia.cuantos(obra.comida, S.madera), 0);
  assert.equal(c.materia.cuantos(madera, S.madera), maderaAntes);
  assert.equal(c.materia.cuantos(comida, S.madera), 100);
  const cuantosAgua = c.materia.cuantos(obra.agua, S.H2O);
  assert.equal(cuantosAgua + c.materia.cuantos(agua, S.H2O), 4_000_000);
  const comer = consumirDepositoObra(c, persona, 'comida', 0.1);
  const beber = consumirDepositoObra(c, persona, 'agua', 0.1);
  assert.ok(comer > 0 && beber > 0);
  assert.ok(c.materia.cuantos(obra.agua, S.H2O) < cuantosAgua);
  assert.equal(s.uses, 2);
  balance();
  obra.enRuinas = true;
  mundo.tick = INTERVALO_ECOLOGIA_TICKS;
  for (const p of mundo.people) p.demography.age = mundo.tick - p.bornAt;
  leyObra.F4!(c);
  assert.equal(obra.comida, -1);
  assert.equal(obra.agua, -1);
  balance();
});

test('una despensa hueca heredada conserva el grano al reabrir una instantánea', t => {
  const { mundo, persona, punto, c, S, celda, lote, motor } = escena(t);
  const obra: EstadoObra = { piezas: [], pendiente: null, agua: -1, comida: -1, terminada: true };
  const s: StructureView & { obraMaterial: EstadoObra } = {
    ...punto, id: `structure-${++mundo.structureCounter}`, blueprintId: 'blueprint-base', cells: [punto],
    name: 'Obra heredada', components: [], condition: 1, water: 0, food: 0, uses: 0, builtAt: 0,
    builderId: persona.id, obraMaterial: obra,
  };
  mundo.structures.push(s);
  colocarPieza(c, s.id, lote(S.SiO2, 500_000, forma(4, 0.6), celda), celda);
  const servicio = prestacionesObra(c, s);
  const pieza = c.materia.vista(obra.piezas[0]!.lote);
  const fina = { ...pieza, forma: forma(0.12, 0.6) };
  assert.equal(prestacionesDePiezas([fina], 1).volumenSeco, prestacionesDePiezas([pieza], 1).volumenSeco);
  assert.ok(servicio.volumen > servicio.volumenSeco);
  const masa = (servicio.volumen + servicio.volumenSeco) * 750 / 2;
  const cuantos = Math.floor(masa * 1e6 / c.quimica.sustancia(S.CH2).masa);
  obra.comida = lote(S.CH2, cuantos, 0, celda);
  const corte = motor.instantanea();
  motor.cargar(corte, mundo.tick);
  const reabierto = ctxMateriaDe(mundo);
  const cargada = reabierto.mundo.structures.find(estructura => estructura.id === s.id)! as typeof s;
  reabierto.mundo.tick = INTERVALO_ECOLOGIA_TICKS;
  leyObra.F4!(reabierto);
  assert.equal(reabierto.materia.cuantos(cargada.obraMaterial.comida, S.CH2), cuantos);
  const { hallado, esperado } = conservacion(reabierto);
  assert.deepEqual(hallado, esperado);
});

test('el tráfico paga piedra disponible y la abrasión deja fragmentos sin borrar enseguida el firme', t => {
  const { mundo, persona, c, S, tile, celda, lote, balance } = escena(t, 42, 24, 8);
  tile.terrain = 'meadow';
  assert.ok(tile.stone! > 0);
  const losa = lote(S.SiO2, 500_000, forma(0.12, 0));
  persona.carga = [losa];
  persona.action = 'build';
  tile.traffic = 0;
  assert.equal(empedrar(c, persona, tile, true), false);
  const rocaLatente = tile.stone!;
  const antes = reservaJ(c, persona.cuerpo!);
  tile.traffic = 0.5;
  assert.ok(empedrar(c, persona, tile, true));
  assert.ok(reservaJ(c, persona.cuerpo!) < antes);
  assert.ok(tile.stone! < rocaLatente);
  assert.deepEqual(persona.carga, [losa]);
  assert.equal(c.materia.cuantos(losa, S.SiO2), 500_000);
  const calidad = calidadEmpedrado(c, tile);
  assert.ok(calidad > 0);
  const [piedra] = lotesEnObra(c, celda, Rol.Pieza);
  const { suelo } = lotesDeCelda(c, celda, { suelo: -1, agua: -1, vida: -1, aire: -1 });
  const masaPieza = c.materia.cuantos(piedra!, S.SiO2), masaSuelo = c.materia.cuantos(suelo, S.SiO2);
  for (let i = 0; i < 150; i++) desgastarEmpedrado(c, tile, 3500);
  const erosion = masaPieza - c.materia.cuantos(piedra!, S.SiO2);
  assert.ok(erosion > 0);
  assert.equal(c.materia.cuantos(suelo, S.SiO2), masaSuelo + erosion);
  assert.ok(calidadEmpedrado(c, tile) > calidad / 2);
  mundo.tick = INTERVALO_ECOLOGIA_TICKS;
  for (const p of mundo.people) p.demography.age = mundo.tick - p.bornAt;
  leyObra.F4!(c);
  assert.ok(calidadEmpedrado(c, tile) > 0);
  balance();
});

test('una vista de roca obsoleta no cobra trabajo si la extracción no entrega material', t => {
  const { persona, c, tile, celda, balance } = escena(t, 42, 24, 8);
  tile.terrain = 'meadow';
  while (rocaDe(c, celda, 1e6) >= 0) { /* agotar la reserva por el débito normal */ }
  tile.stone = 8;
  tile.traffic = 0.5;
  const reserva = reservaJ(c, persona.cuerpo!);
  assert.equal(empedrar(c, persona, tile, true), false);
  assert.equal(reservaJ(c, persona.cuerpo!), reserva);
  balance();
});
