/**
 * V26: edad, metabolismo, sed y clima de la fauna (inanición, hipertermia, escorrentía) conservan el tejido.
 * El saldo de materia cierra al cruzar ventanas de clima y al entregar agua entre dueños.
 */
import assert from 'node:assert/strict';
import { channel } from 'node:diagnostics_channel';
import test from 'node:test';
import { balanceConservacion, paramsDeEncender } from '../scripts/lab/encender.mjs';
import { BASAL_J_KG_TICK, CAPACIDAD_ATOMO } from '../src/shared/naturaleza.js';
import { assertAnimal, materializeAnimals } from '../src/world/animals.js';
import { climaMaterial, exposicionClimatica } from '../src/world/clima.js';
import { bodilyDamage, tileExposure } from '../src/world/decision/sentidos.js';
import { GEN, decisionVacia, elegirFaunaV23, vidaMaxima } from '../src/world/decision/fauna.js';
import { createWorld, stepWorld, TICKS_PER_DAY } from '../src/world/index.js';
import { facilityRestQuality } from '../src/world/inventions.js';
import { genomaFundador, leyFauna, muertesFaunaPorCausa, plantillaFauna } from '../src/world/ley-fauna.js';
import { basalJ, beber, concebir, entorno, funcionVitalFauna, fundarCuerpo, gestar, ingerirSelecto, metabolizar, plantillaDe } from '../src/world/materia/cuerpo.js';
import { aguaPotableDeCelda, lotesDeCelda, sustanciasDe } from '../src/world/materia/ley-mundo.js';
import { CUENTA, MundoMaterial, totalesVacios } from '../src/world/materia/mundo.js';
import { crearServicioQuimico } from '../src/world/materia/servicio.js';
import { Parte, Rol, type LoteRef } from '../src/world/materia/tipos.js';
import { vistaVacia } from '../src/world/materia/vistas.js';
import { ctxMateriaDe, type CtxLeyMateria } from '../src/world/motor/acceso.js';
import { crearMotor } from '../src/world/motor/coordinador.js';
import { duenoSi } from '../src/world/motor/contexto.js';
import { REF_NULA, TipoIntento, unSoloDueno, type Intento } from '../src/world/motor/contratos.js';
import { assertLifeState } from '../src/world/validation.js';
import { advancePopulation, CANAL_EXPOSICION, type MuestraExposicion } from '../src/world/lineage.js';
import { DEFAULT_PARAMS, parseParams } from '../src/world/params.js';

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
  const copia = structuredClone(a);
  assert.doesNotThrow(() => assertAnimal(copia, w.tick, true));
  copia.fauna!.oxidacion!.respiracion = 1;
  assert.throws(() => assertAnimal(copia, w.tick, true), /Animal individual inválido/);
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
  for (let tick = 0; tick < 60 && funcionVitalFauna(c, cu); tick++) {
    w.tick++;
    leyFauna.F2!(c);
    leyFauna.F3!(c);
    leyFauna.F4!(c);
  }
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

for (const causa of ['deshidratación', 'exposición'] as const) {
  test(causa === 'deshidratación' ? 'la deshidratación consume agua del tejido' : 'la hipertermia desnaturaliza proteína tisular', t => {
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
      // Un golpe de calor sin intercambio con el aire se mantiene durante este paso.
      t.mock.method(entorno, 'lotes', (ctx: CtxLeyMateria, celda: number, out: Parameters<typeof lotesDeCelda>[2]) => {
        lotesDeCelda(ctx, celda, out);
        out.aire = REF_NULA;
        return out;
      });
      c.materia.fuente(cu.tejido, Float64Array.of(0, Math.round(c.materia.calor(cu.tejido) / 10)), c.libro);
    }
    assert.ok(funcionVitalFauna(c, cu));
    const antes = c.materia.cuantos(cu.tejido, esp);
    assert.equal(metabolizar(c, cu, c.terreno.celda(adulto.x, adulto.y), 1, adulto.age), causa);
    assert.ok(c.materia.cuantos(cu.tejido, esp) < antes);
    assert.equal(funcionVitalFauna(c, cu), false);
    assert.equal(balanceConservacion(w)?.ok, true);
  });
}

for (const [especie, id, temperatura] of [['liebre en aire frío', 0, 268], ['pez en agua templada', 3, 295]] as const) {
  test(`un día de metabolismo conserva el tejido de ${especie} a ${temperatura} K`, t => {
    const w = mundoFauna();
    stepWorld(w);
    const c = ctxMateriaDe(w), a = w.animals[0]!, celda = c.terreno.celda(a.x, a.y);
    const S = sustanciasDe(c), genoma = genomaFundador(id), pl = plantillaFauna(c, genoma, id);
    const cu = fundarCuerpo(c, pl.id, pl.masaAdulta, 1, 1);
    const dieta = c.materia.nuevo(Rol.Objeto, -1, 0);
    c.materia.fuente(dieta, Float64Array.of(S.CH2, 3000, S.H2O, 15000, 0, 361800), c.libro);
    const lotes = lotesDeCelda(c, celda, { suelo: REF_NULA, agua: REF_NULA, vida: REF_NULA, aire: REF_NULA });
    const termica = { pelaje: genoma[GEN.pelaje]!, acuatico: genoma[GEN.acuatico]! > 0.5 };
    if (termica.acuatico) {
      const tanque = c.materia.nuevo(Rol.Objeto, -1, 0);
      const agua = 10_000_000;
      c.materia.fuente(tanque, Float64Array.of(S.H2O, agua, 0, Math.round(agua * 3 * CAPACIDAD_ATOMO * temperatura)), c.libro);
      t.mock.method(entorno, 'lotes', (_c: CtxLeyMateria, _celda: number, out: typeof lotes) => Object.assign(out, lotes, { agua: tanque }));
    } else {
      const aire = lotes.aire, apartado = c.materia.nuevo(Rol.Objeto, -1, 0);
      c.materia.moverCalor(aire, apartado, Math.round(c.materia.calor(aire) * (1 - temperatura / c.materia.vista(aire).T)));
      assert.ok(Math.abs(entorno.temperatura(c, celda) - temperatura) < 0.1);
    }
    const proteina = c.materia.cuantos(cu.tejido, S.proteina);
    for (let tick = 0; tick < TICKS_PER_DAY; tick++) {
      if (tick % 60 === 0) {
        ingerirSelecto(c, cu, dieta, 0.001);
        beber(c, cu, dieta, 0.004);
      }
      assert.notEqual(metabolizar(c, cu, celda, 1, tick, termica), 'exposición', `exposición a tick ${tick}`);
    }
    assert.ok(funcionVitalFauna(c, cu));
    assert.ok(c.materia.cuantos(cu.tejido, S.proteina) >= 0.98 * proteina);
    assert.ok(basalJ(c, cu, 1, TICKS_PER_DAY) < 3 * BASAL_J_KG_TICK * pl.masaAdulta);
    assert.equal(balanceConservacion(w)?.ok, true);
  });
}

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
  const p = { agentes: [], nAgentes: 0, celdas, nCeldas: 1, alarma: 0, jPorKgPasto: 100000, carronaJ: 0 };
  const a = { uid: 1, x: 0, y: 0, masa: 2.5, genoma: genomaFundador(0), hambre: 0.1, sed: 0.9, reservaRel: 0.9,
    reservaJ: 10000, habituacion: 0, sobresalto: 0, fertil: true, jPorKgCarne: 100000 };
  assert.equal(elegirFaunaV23(a, p, () => 0.4, decisionVacia()).accion, 'roam');
  celdas[0]!.agua = 0.5;
  assert.equal(elegirFaunaV23(a, p, () => 0.4, decisionVacia()).accion, 'drink');
  assert.equal(elegirFaunaV23({ ...a, sed: 0, hambre: 0 }, p, () => 0.4, decisionVacia()).accion, 'rest');
});

test('un vaso vaciado pierde su señal de agua local antes del siguiente parte de terreno', () => {
  const w = mundoFauna();
  stepWorld(w);
  const c = ctxMateriaDe(w), aviso = c.terreno.campo('aguaPotable');
  const tile = w.tiles.find(t => aviso[c.terreno.celda(t.x, t.y)]! > 0)!;
  const celda = c.terreno.celda(tile.x, tile.y);
  const { agua } = lotesDeCelda(c, celda, { suelo: REF_NULA, agua: REF_NULA, vida: REF_NULA, aire: REF_NULA });
  const H2O = sustanciasDe(c).H2O, apartado = c.materia.nuevo(Rol.Objeto, -1, 0);
  const antes = aviso[celda]!;
  assert.ok(aguaPotableDeCelda(c, celda) > 0);
  mover(c, agua, apartado, H2O, c.materia.cuantos(agua, H2O));
  assert.equal(aguaPotableDeCelda(c, celda), 0);
  assert.equal(aviso[celda], antes);
  assert.equal(balanceConservacion(w)?.ok, true);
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

test('el parte del claro no daña a quien está seco y la llovizna predice la misma lesión que la demografía', () => {
  const mundo = createWorld(25103, parseParams({ v23: { materia: true } }));
  const local = (x: number, y: number) => climaMaterial(mundo.seed, mundo.tick, x, y, 0).lluviaEscala;
  while (local(16, 16) < 0.3 && mundo.tick < 15 * TICKS_PER_DAY) mundo.tick++;
  mundo.weather = 'rain';
  const seco = mundo.tiles.find(p => p.terrain === 'meadow' && local(p.x, p.y) === 0)!;
  const humedo = mundo.tiles.find(p => p.terrain === 'meadow' && local(p.x, p.y) > 0.1 && local(p.x, p.y) < 0.2)!;
  assert.ok(seco && humedo && local(16, 16) >= 0.3);
  const vecinos = mundo.people.filter(p => p.role === 'neighbor');
  const personas = [vecinos[0]!, vecinos[1]!];
  const intensidades = [seco, humedo].map((punto, i) => {
    const persona = personas[i]!;
    Object.assign(persona, { x: punto.x, y: punto.y, hunger: 0, thirst: 0, fatigue: 0, energy: 1 });
    const intensidad = local(persona.x, persona.y);
    assert.equal(exposicionClimatica(mundo, persona), intensidad);
    assert.equal(tileExposure(mundo, punto, -1), intensidad);
    assert.ok(Math.abs(facilityRestQuality(mundo, persona) - (0.55 - 0.35 * intensidad)) < 1e-12);
    return intensidad;
  });
  const seca = personas[0]!, mojada = personas[1]!;
  assert.equal(bodilyDamage(mundo, mojada, mojada, 0, seco), 0);
  const esperado = personas.map(persona => bodilyDamage(mundo, persona, persona, 0));
  const muestras: MuestraExposicion[] = [], sonda = channel(CANAL_EXPOSICION);
  const observar = (muestra: unknown) => muestras.push(muestra as MuestraExposicion);
  sonda.subscribe(observar);
  try { advancePopulation(mundo, { emit() {} }); }
  finally { sonda.unsubscribe(observar); }
  for (const [i, persona] of personas.entries()) {
    const muestra = muestras.find(m => m.id === persona.id)!;
    assert.equal(muestra.intensidadLluvia, intensidades[i]);
    assert.equal(muestra.lluvia, i === 1);
    assert.equal(muestra.dano.exposure, esperado[i]);
  }
  assert.equal(esperado[0], 0);
  assert.ok(esperado[1]! > 0);
  assert.equal(exposicionClimatica({ seed: mundo.seed, tick: mundo.tick, weather: 'rain' }, seca), 1);
});

test('las semillas de control conservan períodos secos y no tienen diluvios de cinco días', () => {
  // Las ocho semillas del panel y 25105, mencionada en el rango 25101..25106.
  const semillas = [25101, 25102, 25103, 25104, 25105, 25106, 19105, 51926, 99999];
  const { amplitudEstacional, periodoEstacionalDias, escalaClimaticaCeldas } = DEFAULT_PARAMS.ecologia;
  const ticks = 60 * TICKS_PER_DAY;
  for (const semilla of semillas) {
    let fraccion = 0;
    for (const [x, y] of [[16, 16], [-32, 48], [64, -16]] as const) {
      let mojados = 0, racha = 0, max = 0;
      for (let tick = 0; tick < ticks; tick++) {
        const { lluvia } = climaMaterial(semilla, tick, x, y, amplitudEstacional, periodoEstacionalDias, escalaClimaticaCeldas);
        racha = lluvia ? racha + 1 : 0;
        max = Math.max(max, racha);
        mojados += Number(lluvia);
      }
      assert.ok(max < 5 * TICKS_PER_DAY, `semilla ${semilla}, (${x}, ${y}): ${max / TICKS_PER_DAY} días`);
      fraccion += mojados / ticks;
    }
    assert.ok(fraccion / 3 >= 0.28 && fraccion / 3 <= 0.48, `semilla ${semilla}: ${fraccion / 3}`);
  }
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

test('el agua sostiene producción durante doce días y mantiene un gradiente entre pradera y cuenca', async () => {
  const origen = createWorld(7).tiles[0]!;
  const tiles = Array.from({ length: 48 }, (_, x) => ({
    ...origen, x, y: 0, terrain: 'meadow' as const, biome: 'grassland' as const, feature: undefined,
    elevation: (48 - x) / 48, moisture: 0.55, vegetation: 0.7, food: 0.35, wood: 0, drinkingWater: 0, fertility: 0.8,
  })).map(t => t.x === 47 ? { ...t, terrain: 'water' as const, biome: 'ocean' as const } : t);
  const q = crearServicioQuimico({ modo: 'inmediato' });
  try {
    const m = MundoMaterial.levantar(tiles, q, { semilla: 19105 }), tot = totalesVacios(), v = vistaVacia();
    m.plegar(tot);
    const humedad: number[] = [], alimento: number[] = [];
    for (let dia = 0; dia < 12; dia++) {
      for (let t = 0; t < TICKS_PER_DAY; t += 60) {
        const tick = dia * TICKS_PER_DAY + t, k = climaMaterial(19105, tick, 24, 0, 0.25);
        m.prepararPaso();
        m.pasar({ dt: 60, luz: t < 1200 ? 1 : 0, ...k });
      }
      m.plegar(tot);
      assert.deepEqual(m.saldo(), tot.esperado, `día ${dia + 1}`);
      humedad.push(m.vista(0, v).moisture);
      alimento.push(m.vista(0, v).food);
    }
    const interior = humedad.at(-1)!;
    const cuenca = m.vista(46, v).moisture;
    assert.ok(interior > 0.15 && interior < 0.85, JSON.stringify({ humedad, alimento }));
    assert.ok(cuenca - interior > 0.12, JSON.stringify({ cuenca, humedad }));
    assert.ok(alimento.slice(-3).every(f => f > 0.1), JSON.stringify({ humedad, alimento }));
    assert.equal(m.arena.cuantos(m.mar[0]!, m.S.H2O), 0);
    assert.ok(tot.cuentas[CUENTA.TRANSPIRACION]! > 0n);
  } finally {
    await q.cerrar();
  }
});

test('la escorrentía de una página interior cruza el borde cuesta abajo con sus átomos y calor', async () => {
  const origen = createWorld(7).tiles[0]!;
  const alta = { ...origen, x: 15, y: 0, terrain: 'meadow' as const, biome: 'grassland' as const,
    feature: undefined, elevation: 0.7, moisture: 1.5, drinkingWater: 0, food: 0, vegetation: 0, wood: 0 };
  const baja = { ...alta, x: 16, elevation: 0.3, moisture: 0.2 };
  const q = crearServicioQuimico({ modo: 'inmediato' });
  try {
    for (const hilos of [1, 2]) {
      const m = MundoMaterial.levantar([alta, baja], q, { semilla: 7, hilos }), tot = totalesVacios();
      const dueños = hilos === 1 ? [m] : [m, MundoMaterial.conectar(m.d, 1)];
      const { H2O } = m.S, antes = m.arena.cuantos(m.suelo[1]!, H2O);
      m.plegar(tot);
      m.prepararPaso();
      for (const dueño of dueños) dueño.pasarLocal({ dt: 60, luz: 0, lluvia: false });
      for (const dueño of dueños) dueño.recibir();
      m.plegar(tot);
      assert.ok(tot.cuentas[CUENTA.ESCORRENTIA]! > 0n, `h = ${hilos}`);
      assert.ok(m.arena.cuantos(m.suelo[1]!, H2O) > antes);
      assert.equal(m.arena.cuantos(m.mar[0]!, H2O), 0);
      assert.deepEqual(m.saldo(), tot.esperado);
    }
  } finally {
    await q.cerrar();
  }
});

test('un depósito interior antiguo devuelve el agua acumulada a la depresión superficial', async () => {
  const origen = { ...createWorld(7).tiles[0]!, x: 0, y: 0, terrain: 'meadow' as const, biome: 'grassland' as const,
    feature: undefined, elevation: 0.7, moisture: 0.4, drinkingWater: 0 };
  const tiles = [origen, { ...origen, x: 1, elevation: 0.3 }];
  const q = crearServicioQuimico({ modo: 'inmediato' });
  try {
    const aguaEnDepresion = (embalsada: number) => {
      const m = MundoMaterial.levantar(tiles, q, { semilla: 7 }), tot = totalesVacios(), { H2O } = m.S;
      const deposito = m.mar[0]!;
      if (embalsada > 0) m.arena.fuente(deposito, Float64Array.of(H2O, embalsada, 0, 108000), m.libro);
      m.plegar(tot);
      m.prepararPaso();
      m.pasar({ dt: 1, luz: 0, lluvia: false, evapScale: 0 });
      m.plegar(tot);
      assert.equal(m.arena.cuantos(deposito, H2O), 0);
      assert.deepEqual(m.saldo(), tot.esperado);
      return m.arena.cuantos(m.suelo[1]!, H2O);
    };
    assert.equal(aguaEnDepresion(5000) - aguaEnDepresion(0), 5000);
  } finally {
    await q.cerrar();
  }
});

for (const hilos of [1, 2]) {
  test(`saldo exacto de materia con h=${hilos} al atravesar ventanas de clima y fauna`, async () => {
    const semilla = 19105;
    const origen = createWorld(semilla, paramsDeEncender({ regimen: 'abierto', hasta: 'intentos', hilos }));
    const motor = crearMotor(origen, { ...unSoloDueno(semilla), hilos, verificar: true });
    try {
      for (let tick = 1; tick <= 240; tick++) {
        assert.equal(motor.paso([]).tick, tick);
        if (tick % 60 === 0) {
          const { esperado, hallado } = duenoSi(origen)!.balanceMateria();
          assert.deepEqual(hallado, esperado, `tick ${tick}`);
          assert.equal(balanceConservacion(origen)?.ok, true);
        }
      }
      const dueños = new Set(motor.reparto()?.paginas.map(p => p[2]) ?? [0]);
      assert.equal(dueños.size, hilos);
    } finally {
      await motor.cerrar();
    }
  });
}

test('el buzón entrega agua y calor al suelo de otro dueño sin descuadrar el libro', async t => {
  const semilla = 19105, hilos = 2;
  const w = createWorld(semilla, paramsDeEncender({ regimen: 'abierto', hasta: 'intentos', hilos }));
  for (const tile of w.tiles) {
    if (tile.x === 31 && tile.y === 8) tile.elevation = 0.99;
    else if (tile.x === 30 && tile.y === 8 || tile.x === 31 && Math.abs(tile.y - 8) === 1) tile.elevation = 1;
  }
  const motor = crearMotor(w, { ...unSoloDueno(semilla), hilos, verificar: true });
  try {
    motor.paso([]);
    const c = ctxMateriaDe(w), a = c.terreno.celda(31, 8), b = c.terreno.celda(32, 8), H2O = sustanciasDe(c).H2O;
    assert.equal(c.terreno.duenoChunk[c.terreno.chunkDe(a)], 0);
    assert.equal(c.terreno.duenoChunk[c.terreno.chunkDe(b)], 1);
    const { suelo } = lotesDeCelda(c, a, { suelo: REF_NULA, agua: REF_NULA, aire: REF_NULA, vida: REF_NULA });
    const destino = new Float64Array(1);
    assert.equal(c.materia.lotes(b, Rol.Suelo, destino), 1);
    const antes = c.materia.cuantos(destino[0]!, H2O);
    const garantias: Float64Array[] = [], enviar = c.buzon.enviar.bind(c.buzon);
    t.mock.method(c.buzon, 'enviar', (dueno: number, i: Intento) => {
      if (dueno === 1 && i.tipo === TipoIntento.Depositar && i.celda === b && i.dato?.[0] === Rol.Suelo && i.materia)
        garantias.push(i.materia.slice());
      enviar(dueno, i);
    });
    c.materia.fuente(suelo, Float64Array.of(H2O, 12_000_000, 0, 261_000_000), c.libro);
    for (let tick = 0; tick < 80; tick++) motor.paso([]);
    assert.ok(garantias.some(g => g.some((id, k) => k % 2 === 0 && id === H2O && g[k + 1]! > 0)
      && g.some((id, k) => k % 2 === 0 && id === 0 && g[k + 1]! > 0)));
    assert.ok(c.materia.cuantos(destino[0]!, H2O) > antes);
    assert.equal(balanceConservacion(w)?.ok, true);
  } finally {
    await motor.cerrar();
  }
});
