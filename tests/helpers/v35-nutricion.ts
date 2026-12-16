/** Nutrición del cuerpo (V35 P4–P5): la ración conserva los julios, el fósforo cierra el tejido y la cría elige nutriente o calorías según el hambre y lo que tiene al alcance. */
import assert from 'node:assert/strict';
import test, { type TestContext } from 'node:test';
import { escalon } from '../../src/shared/interruptores.js';
import { codigoForma } from '../../src/shared/materia.js';
import { BOCADO_KG, ETA, EXPONENTE_BOCADO, G_SINTESIS, T_CUERPO, TRANSITO_TICKS, UNIDAD_HUMANA } from '../../src/shared/naturaleza.js';
import type { StructureView } from '../../src/shared/types.js';
import { choose } from '../../src/world/decision/personas.js';
import { comerConCuerpo, comerDeCarga, escalaBocado, marcarCarne, TOTAL_DIETA_FAUNA_KG, TOTAL_DIETA_KG } from '../../src/world/actuar/recursos.js';
import { syncFauna } from '../../src/world/animals.js';
import { createWorld, stepWorld } from '../../src/world/index.js';
import {
  beber, concebir, crecer, energiaAlimento, entorno, fundarCuerpo, gestar, hambreDeTejido, ingerirSelecto, masaLote, metabolizar,
  plantillaHumana, provecho,
} from '../../src/world/materia/cuerpo.js';
import { conservacion, lotesDeCelda, sustanciasDe } from '../../src/world/materia/ley-mundo.js';
import { colocarPieza, depositarEnObra, prestacionesObra, type EstadoObra } from '../../src/world/materia/piezas.js';
import { Parte, Rol } from '../../src/world/materia/tipos.js';
import { ctxMateriaDe, type CtxLeyMateria } from '../../src/world/motor/acceso.js';
import { RegistroContenido } from '../../src/world/motor/registro.js';
import { parseParams } from '../../src/world/params.js';
import { PAGE_CELLS } from '../../src/world/soa/region.js';
import { azarSembrado, materiaReal } from '../lib/materia-real.js';

const SEMILLA = 51926;

function cajaNutricion(t: TestContext, ambiente = T_CUERPO, semilla = SEMILLA) {
  const m = materiaReal({ capacidad: 16_384 });
  t.after(() => m.cerrar());
  const c = {
    tick: 0, hilo: 0, materia: m.arena, quimica: m.quimica, libro: m.libro, azar: azarSembrado(semilla),
    globales: { registro: new RegistroContenido(1) },
  } as unknown as CtxLeyMateria & { tick: number };
  // Columna finita de una página material. El 0,96 % restante es vapor de agua.
  const aire = m.lote({
    N2: 7_800_000 * PAGE_CELLS, O2: 2_100_000 * PAGE_CELLS,
    CO2: 4_000 * PAGE_CELLS, H2O: 96_000 * PAGE_CELLS,
  }, ambiente, Rol.Aire);
  const suelo = m.lote({ SiO2: 100_000 }, ambiente, Rol.Suelo);
  t.mock.method(entorno, 'sustancias', () => m.S);
  t.mock.method(entorno, 'lotes', (_c: unknown, _celda: number, out: ReturnType<typeof entorno.lotes>) => {
    out.suelo = suelo; out.aire = aire; out.agua = -1; out.vida = -1;
    return out;
  });
  t.mock.method(entorno, 'temperatura', () => ambiente);
  const exacto = () => assert.deepEqual(Array.from(m.arena.saldo(), v => BigInt(v)), m.esperado());
  return { m, c, exacto, aire };
}

test('V35 P4: una ración adulta de 0,1 kg conserva los julios de la carne', t => {
  const { m, c, exacto } = cajaNutricion(t, T_CUERPO, 1), S = m.S, p = plantillaHumana(c);
  const adulto = fundarCuerpo(c, p.id, p.masaAdulta, 1, 1);
  assert.ok(masaLote(c, adulto.tejido) >= p.masaAdulta);
  assert.equal(adulto.gestacion, undefined);
  assert.deepEqual(hambreDeTejido(c, adulto), { apetito: 0, nutriente: null });
  const tejido = { H2O: 25_000_000, CH2: 5_000_000, proteina: 5_000_000 };
  const carne = m.lote({ ...tejido, CaHPO4: 500_000 }, T_CUERPO, Rol.Cadaver);
  const control = m.lote(tejido, T_CUERPO, Rol.Cadaver);
  const previsto = energiaAlimento(c, adulto, carne, 0.1);
  assert.equal(previsto, energiaAlimento(c, adulto, control, 0.1));
  assert.equal(provecho(c, p, S.CaHPO4, adulto), 0);
  ingerirSelecto(c, adulto, carne, 0.1);
  assert.equal(c.materia.cuantos(adulto.digestivo, S.CaHPO4), 0);
  const ingerido = [S.CH2, S.proteina].reduce((j, id) =>
    j + c.materia.cuantos(adulto.digestivo, id) * c.quimica.sustancia(id).prop.qOxidacion, 0);
  assert.equal(ingerido, 1_982_988);
  const cria = fundarCuerpo(c, p.id, p.m0, 1, 1);
  c.materia.fuente(cria.digestivo, Float64Array.of(S.orgP, 40_000), c.libro);
  assert.equal(provecho(c, p, S.CaHPO4, cria), 0);
  exacto();
  t.diagnostic(`${ingerido} J ingeridos, ${previsto} J previstos y 0 cuantos de CaHPO₄`);
});

test('V35 P4: la última fracción de tejido pide exactamente una unidad de fósforo', t => {
  const { m, c, exacto } = cajaNutricion(t, 298), S = m.S, p = plantillaHumana(c);
  const unidadKg = p.partes.reduce((kg, parte) => kg + parte.nu * c.quimica.sustancia(parte.id).masa, 0) * 1e-6;
  const cria = fundarCuerpo(c, p.id, p.masaAdulta - unidadKg, 1, 1);
  const faltante = (p.masaAdulta - masaLote(c, cria.tejido)) / unidadKg;
  assert.equal(Math.round(faltante * 1_000), 775, `fracción faltante: ${faltante}`);
  assert.deepEqual(hambreDeTejido(c, cria), { apetito: 1, nutriente: 'P' });
  assert.equal(provecho(c, p, S.CaHPO4, cria), 1);
  c.materia.fuente(cria.digestivo, Float64Array.of(S.CaHPO4, UNIDAD_HUMANA.orgP), c.libro);
  assert.equal(provecho(c, p, S.CaHPO4, cria), 0);
  exacto();
});

test('V35 P4: una cría con fósforo suficiente en el tubo conserva todos los julios del bocado', t => {
  const { m, c, exacto } = cajaNutricion(t, T_CUERPO, 1), S = m.S, p = plantillaHumana(c), a = c.materia;
  const cria = fundarCuerpo(c, p.id, 10, 1, 1);
  const unidades = a.cuantos(cria.tejido, S.orgP) / UNIDAD_HUMANA.orgP;
  const demanda = Math.ceil(unidades * G_SINTESIS * TRANSITO_TICKS) * UNIDAD_HUMANA.orgP;
  a.fuente(cria.digestivo, Float64Array.of(S.orgP, demanda - 1), c.libro);
  assert.equal(provecho(c, p, S.CaHPO4, cria), 1);
  a.fuente(cria.digestivo, Float64Array.of(S.CaHPO4, 1), c.libro);
  assert.equal(provecho(c, p, S.CaHPO4, cria), 0);

  const tejido = { H2O: 25_000_000, CH2: 5_000_000, proteina: 5_000_000 };
  const carne = m.lote({ ...tejido, CaHPO4: 500_000 }, T_CUERPO, Rol.Cadaver);
  const control = m.lote(tejido, T_CUERPO, Rol.Cadaver);
  assert.equal(energiaAlimento(c, cria, carne, 0.1), energiaAlimento(c, cria, control, 0.1));
  ingerirSelecto(c, cria, carne, 0.1);
  assert.equal(a.cuantos(cria.digestivo, S.CaHPO4), 1, '0 cuantos extra en el bocado');
  const julios = [S.CH2, S.proteina].reduce((j, id) =>
    j + a.cuantos(cria.digestivo, id) * c.quimica.sustancia(id).prop.qOxidacion, 0);
  assert.equal(julios, 1_982_988);
  exacto();
  t.diagnostic(`Demanda ${demanda}: ${demanda - 1} orgP + 1 CaHPO₄, 0 CaHPO₄ extra y ${julios} J en 0,1 kg.`);
});

for (const semilla of [1, 2, 3, 4, SEMILLA]) {
  test(`V35 P4: la cría madura con solo carne a 298 K y 21 % de O₂ (semilla ${semilla})`, t => {
    const { m, c, exacto, aire } = cajaNutricion(t, 298, semilla), S = m.S, p = plantillaHumana(c);
    const cria = fundarCuerpo(c, p.id, p.m0, 1, 1);
    const escalaLote = semilla === SEMILLA ? 10 : 1;
    const carne = m.lote({
      H2O: 25_000_000 * escalaLote, CH2: 5_000_000 * escalaLote,
      proteina: 5_000_000 * escalaLote, CaHPO4: 500_000 * escalaLote,
    }, T_CUERPO, Rol.Cadaver);
    assert.equal(provecho(c, p, S.CaHPO4, cria), 1);
    assert.equal(c.materia.cuantos(carne, S.orgP), 0);
    assert.ok(ingerirSelecto(c, cria, carne, 0.1) > 0);
    assert.ok(c.materia.cuantos(cria.digestivo, S.CaHPO4) > 0);
    assert.ok(c.materia.cuantos(cria.digestivo, S.proteina) > 0);
    assert.equal(c.materia.cuantos(cria.digestivo, S.orgP), 0);
    exacto();

    const oxigenoInicial = c.materia.cuantos(aire, S.O2);
    const alimentar = () => {
      const escala = (masaLote(c, cria.tejido) / p.masaAdulta) ** EXPONENTE_BOCADO;
      ingerirSelecto(c, cria, carne, BOCADO_KG * escala);
      beber(c, cria, carne, 0.03 * escala);
      metabolizar(c, cria, 0, 1);
      c.tick++;
    };
    const pInicial = c.materia.cuantos(cria.tejido, S.orgP);
    for (; c.tick < 30_000 && masaLote(c, cria.tejido) < p.masaAdulta;) {
      alimentar();
      crecer(c, cria, 1, false);
    }
    const masa = masaLote(c, cria.tejido), madurez = Math.min(1, masa / p.masaAdulta), maduroEn = c.tick;
    exacto();
    assert.equal(madurez, 1, `madurez al tick ${c.tick}: ${madurez}, masa=${masa}`);
    assert.ok(masa >= p.masaAdulta);
    assert.ok(c.materia.cuantos(cria.tejido, S.orgP) > pInicial);
    assert.equal(c.materia.cuantos(cria.digestivo, S.orgP), 0);
    const oxigenoMadurez = c.materia.cuantos(aire, S.O2);
    assert.ok(oxigenoMadurez < oxigenoInicial && oxigenoMadurez > 0);
    t.diagnostic(`semilla ${semilla}, madurez ${madurez} a ${maduroEn} ticks, masa ${masa} kg, balance 0 exacto`);

    if (semilla !== SEMILLA) return;
    concebir(c, cria, { inicio: c.tick, otro: 0, genoma: [], politica: [] });
    let embrion = 0;
    for (; c.tick < maduroEn + 6_000 && embrion < p.m0;) {
      alimentar();
      embrion = gestar(c, cria, 1);
    }
    assert.ok(embrion >= p.m0, `embrión tras ${c.tick - maduroEn} ticks: ${embrion} kg`);
    assert.ok(c.materia.cuantos(cria.gestacion!.embrion, S.orgP) > 0);
    exacto();
    const oxigenoFinal = c.materia.cuantos(aire, S.O2);
    assert.ok(oxigenoFinal < oxigenoInicial && oxigenoFinal > 0);
    t.diagnostic(`embrión de ${embrion} kg en ${c.tick - maduroEn} ticks, O₂ en el aire ${oxigenoInicial} → ${oxigenoFinal} cuantos`);
  });
}

test('V35 P4: un solo presupuesto de síntesis con prioridad orgánica y ΔH mineral pagado', t => {
  const { m, c, exacto } = cajaNutricion(t), S = m.S, p = plantillaHumana(c);
  const madre = fundarCuerpo(c, p.id, p.masaAdulta, 1, 1);
  concebir(c, madre, { inicio: c.tick, otro: 0, genoma: [], politica: [] });
  const embrion = madre.gestacion!.embrion, a = c.materia;
  const grano = p.partes.reduce((kg, t) => kg + t.nu * c.quimica.sustancia(t.id).masa, 0) * 1e-6;
  const dt = 4 * grano / (G_SINTESIS * p.m0);
  a.fuente(madre.digestivo, Float64Array.of(S.orgP, 2, S.CaHPO4, 10, S.proteina, 28, S.H2O, 160, S.CH2, 48), c.libro);
  const oxigeno = a.cuantos(madre.reserva, S.O2);
  const quemar = a.aplicar.bind(a);
  let calorSintesis = 0, calorOxidacion = 0;
  t.mock.method(a, 'aplicar', (...args: Parameters<typeof quemar>) => {
    const [lote, ecuacion] = args, veces = quemar(...args);
    if (lote === embrion) calorSintesis += veces * ecuacion.dH;
    if (lote === madre.reserva) calorOxidacion -= veces * ecuacion.dH;
    return veces;
  });
  gestar(c, madre, dt);
  assert.equal(a.cuantos(embrion, S.orgP), 4);
  assert.equal(a.cuantos(madre.digestivo, S.orgP), 0);
  assert.equal(a.cuantos(madre.digestivo, S.CaHPO4), 8);
  assert.equal(a.cuantos(madre.digestivo, S.CO2), 0);
  assert.equal(a.cuantos(madre.digestivo, S.CaCO3), 2);
  assert.equal(a.cuantos(madre.digestivo, S.O2), 0);
  assert.equal(calorSintesis, 2 * 343);
  const bloque = 2 * c.quimica.sustancia(S.CH2).prop.qOxidacion;
  assert.equal(calorOxidacion, Math.ceil(calorSintesis / ETA / bloque) * bloque);
  assert.equal(a.cuantos(madre.reserva, S.O2), oxigeno - 3 * calorOxidacion / bloque + 2);
  exacto();
  t.diagnostic(`4 unidades, 2 de cada variante, ΔH ${calorSintesis} J, combustible liberó ${calorOxidacion} J`);
});

test('V35 P4: el fósforo mineral no forma tejido si falta oxidante', t => {
  const { m, c, exacto, aire } = cajaNutricion(t), S = m.S, p = plantillaHumana(c), a = c.materia;
  const madre = fundarCuerpo(c, p.id, p.masaAdulta, 1, 1);
  concebir(c, madre, { inicio: c.tick, otro: 0, genoma: [], politica: [] });
  const apartado = a.nuevo(Rol.Objeto, -1, 0);
  for (const lote of [aire, madre.reserva, madre.digestivo]) {
    const cuantos = a.cuantos(lote, S.O2);
    if (cuantos > 0) a.moverParte(lote, apartado, { parte: Parte.Exacta, esp: S.O2, cuantos, kappa: null });
  }
  const mineral = 20;
  a.fuente(madre.digestivo, Float64Array.of(S.CaHPO4, mineral, S.proteina, 140, S.H2O, 800, S.CH2, 240, S.CO2, 40), c.libro);
  assert.equal(gestar(c, madre, 60), 0);
  assert.equal(a.cuantos(madre.digestivo, S.CaHPO4), mineral);
  assert.equal(a.cuantos(madre.digestivo, S.CaCO3), 0);
  exacto();
});

function cajaEleccionNutriente(nutriente: 'P' | 'proteina') {
  const mundo = createWorld(SEMILLA, parseParams({ v23: escalon('intentos'), motor: { hilos: 1, gpu: [] } }));
  stepWorld(mundo);
  const c = ctxMateriaDe(mundo), a = c.materia, S = sustanciasDe(c), p = plantillaHumana(c);
  const persona = mundo.people.find(q => q.role === 'neighbor')!;
  const centro = mundo.tiles.find(tile => tile.terrain === 'meadow'
    && mundo.tiles.some(q => q.x === tile.x + 1 && q.y === tile.y && q.terrain === 'meadow')
    && mundo.tiles.some(q => q.x === tile.x - 1 && q.y === tile.y && q.terrain === 'meadow')
    && !mundo.animals.some(q => Math.max(Math.abs(q.x - tile.x), Math.abs(q.y - tile.y)) <= 9));
  assert.ok(centro);
  const cuerpo = fundarCuerpo(c, p.id, p.m0, 1, 1);
  Object.assign(persona, { x: centro.x, y: centro.y, cuerpo, hunger: 0.2, thirst: 0, fatigue: 0, energy: 1 });
  // Aparta la rociada inicial del disco al lote de control. Así solo compiten las dos fuentes preparadas.
  const apartado = a.nuevo(Rol.Objeto, -1, 0), moverTodo = { parte: Parte.Todo, esp: 0, cuantos: 0, kappa: null };
  for (const tile of mundo.tiles) {
    if (Math.hypot(centro.x - tile.x, centro.y - tile.y) > 7) continue;
    const vida = lotesDeCelda(c, c.terreno.celda(tile.x, tile.y), { suelo: -1, agua: -1, vida: -1, aire: -1 }).vida;
    if (vida >= 0) a.moverParte(vida, apartado, moverTodo);
  }
  const xCalorias = centro.x - 1, xNutriente = centro.x + 1;
  const sinNutriente = a.nuevo(Rol.Cadaver, c.terreno.celda(xCalorias, centro.y), 0);
  const conNutriente = a.nuevo(Rol.Cadaver, c.terreno.celda(xNutriente, centro.y), 0);
  a.fuente(sinNutriente, Float64Array.of(S.CH2, 80_000), c.libro);
  a.fuente(conNutriente, Float64Array.of(nutriente === 'P' ? S.CaHPO4 : S.proteina, 100), c.libro);
  a.fuente(cuerpo.digestivo, Float64Array.of(nutriente === 'P' ? S.proteina : S.CaHPO4, 40_000), c.libro);
  assert.deepEqual(hambreDeTejido(c, cuerpo), { apetito: 1, nutriente });
  return { mundo, c, a, S, persona, cuerpo, centro, xCalorias, xNutriente, sinNutriente, conNutriente, apartado, moverTodo };
}

test('la cría aprovecha el fósforo al alcance y caza si desaparece la fuente', () => {
  const { mundo, c, a, persona, centro, xCalorias, xNutriente, sinNutriente, conNutriente, apartado, moverTodo } = cajaEleccionNutriente('P');
  const presas = mundo.animals.filter(animal => animal.health > 0).slice(0, 2);
  assert.equal(presas.length, 2);
  for (const animal of presas) Object.assign(animal, { x: xCalorias, y: centro.y, habituation: 0 });
  syncFauna(mundo.tiles, mundo.animals);

  choose(mundo, persona);
  assert.equal(persona.action, 'eat');
  assert.deepEqual(persona.target, { x: xNutriente, y: centro.y });

  a.moverParte(conNutriente, apartado, moverTodo);
  choose(mundo, persona);
  assert.equal(persona.action, 'hunt');
  assert.deepEqual(persona.target, { x: xCalorias, y: centro.y });

  a.moverParte(sinNutriente, apartado, moverTodo);
  persona.hunger = 0.95;
  choose(mundo, persona);
  assert.equal(persona.action, 'hunt');
  const balance = conservacion(c);
  assert.deepEqual(balance.hallado, balance.esperado);
});

for (const nutriente of ['P', 'proteina'] as const) {
  test(`V35 P5: la cría busca ${nutriente} cuando domina la demanda de tejido y calorías cuando domina el hambre`, () => {
    const { mundo, c, a, S, persona, cuerpo, centro, xCalorias, xNutriente, conNutriente, moverTodo } = cajaEleccionNutriente(nutriente);
    choose(mundo, persona);
    assert.equal(persona.action, 'eat');
    assert.deepEqual(persona.target, { x: xNutriente, y: centro.y });

    for (const hambre of [0.85, 0.95, 1]) {
      persona.hunger = hambre;
      choose(mundo, persona);
      assert.equal(persona.action, 'eat');
      assert.deepEqual(persona.target, { x: xCalorias, y: centro.y }, `hambre ${hambre}`);
    }

    if (nutriente === 'P') {
      const carga = a.nuevo(Rol.Objeto, -1, 0);
      a.moverParte(conNutriente, carga, moverTodo);
      persona.carga = [carga];
      assert.ok(comerDeCarga(c, persona, cuerpo, 0.02, c.terreno.celda(persona.x, persona.y)).kg > 0);
      assert.equal(a.cuantos(cuerpo.digestivo, S.CaHPO4), 100);
    }
    const balance = conservacion(c);
    assert.deepEqual(balance.hallado, balance.esperado);
  });
}

for (const nutriente of ['P', 'proteina'] as const) {
  test(`sin ${nutriente} al alcance, la cría valora las calorías por hambre real`, () => {
    const { mundo, a, persona, centro, xCalorias, conNutriente, apartado, moverTodo } = cajaEleccionNutriente(nutriente);
    a.moverParte(conNutriente, apartado, moverTodo);

    choose(mundo, persona);
    assert.notEqual(persona.action, 'eat', 'el apetito de tejido no infla la búsqueda calórica con hambre 0,2');
    persona.hunger = 0.5;
    choose(mundo, persona);
    assert.equal(persona.action, 'eat');
    assert.deepEqual(persona.target, { x: xCalorias, y: centro.y });
    assert.match(persona.reason, /hambre/);
  });

  test(`el bocado de una cría toma ${nutriente} aunque un cadáver calórico esté primero en la misma celda`, () => {
    const { mundo, c, a, S, persona, cuerpo, centro, xNutriente, conNutriente } = cajaEleccionNutriente(nutriente);
    const destino = mundo.tiles.find(t => t.x === xNutriente && t.y === centro.y)!;
    const celda = c.terreno.celda(destino.x, destino.y);
    const cadaverCalorico = a.nuevo(Rol.Cadaver, celda, 0);
    a.fuente(cadaverCalorico, Float64Array.of(S.CH2, 10_000_000), c.libro);
    const id = nutriente === 'P' ? S.CaHPO4 : S.proteina;
    const obtener = () => a.cuantos(cuerpo.digestivo, id);
    const orden = new Float64Array(4);
    assert.equal(a.lotes(celda, Rol.Cadaver, orden), 2);
    assert.equal(orden[0], cadaverCalorico);

    choose(mundo, persona);
    assert.equal(persona.action, 'eat');
    assert.deepEqual(persona.target, { x: destino.x, y: destino.y });
    Object.assign(persona, { x: destino.x, y: destino.y });
    const antes = obtener(), tope = escalaBocado(c, cuerpo) * BOCADO_KG;
    const comido = comerConCuerpo(mundo, persona, cuerpo, destino);
    assert.ok(comido > 0 && comido <= tope + 1e-12);
    assert.ok(obtener() > antes);
    assert.equal(obtener() - antes, 100 - a.cuantos(conNutriente, id));

    const balance = conservacion(c);
    assert.deepEqual(balance.hallado, balance.esperado);
  });

  test(`con hambre aguda la cría toma combustible aunque el cadáver con ${nutriente} esté primero`, () => {
    const { mundo, c, a, S, persona, cuerpo, centro, xCalorias } = cajaEleccionNutriente(nutriente);
    const destino = mundo.tiles.find(t => t.x === xCalorias && t.y === centro.y)!;
    const celda = c.terreno.celda(destino.x, destino.y);
    const cadaverSinCombustible = a.nuevo(Rol.Cadaver, celda, 0);
    const id = nutriente === 'P' ? S.CaHPO4 : S.proteina;
    a.fuente(cadaverSinCombustible, Float64Array.of(id, 100_000), c.libro);
    const orden = new Float64Array(4);
    assert.equal(a.lotes(celda, Rol.Cadaver, orden), 2);
    assert.equal(orden[0], cadaverSinCombustible);

    persona.hunger = 0.95;
    choose(mundo, persona);
    assert.equal(persona.action, 'eat');
    assert.deepEqual(persona.target, { x: destino.x, y: destino.y });
    Object.assign(persona, { x: destino.x, y: destino.y });
    const tope = escalaBocado(c, cuerpo) * BOCADO_KG;
    const comido = comerConCuerpo(mundo, persona, cuerpo, destino);
    assert.ok(comido > 0 && comido <= tope + 1e-12);
    assert.ok(a.cuantos(cuerpo.digestivo, id) <= 1, 'el nutriente solo puede entrar en el resto del bocado calórico');
    const kgCombustible = a.cuantos(cuerpo.digestivo, S.CH2) * c.quimica.sustancia(S.CH2).masa * 1e-6;
    assert.ok(kgCombustible > tope * 0.99);
    const balance = conservacion(c);
    assert.deepEqual(balance.hallado, balance.esperado);
  });
}

test('con hambre aguda la cría elige combustible frente a una fuente de proteína con más julios brutos', () => {
  const { mundo, c, a, S, persona, cuerpo, centro, xCalorias, sinNutriente, conNutriente, apartado } = cajaEleccionNutriente('proteina');
  a.moverParte(sinNutriente, apartado, { parte: Parte.Exacta, esp: S.CH2, cuantos: 79_000, kappa: null });
  a.fuente(conNutriente, Float64Array.of(S.proteina, 100_000), c.libro);
  assert.ok(energiaAlimento(c, cuerpo, conNutriente, 0.1) > energiaAlimento(c, cuerpo, sinNutriente, 0.1));
  persona.hunger = 0.95;
  choose(mundo, persona);
  assert.equal(persona.action, 'eat');
  assert.deepEqual(persona.target, { x: xCalorias, y: centro.y });
});

test('la cría comparte el bocado entre depósito, carga y cadáver con contabilidad material', () => {
  const mundo = createWorld(SEMILLA, parseParams({ v23: escalon('intentos'), motor: { hilos: 1, gpu: [] } }));
  stepWorld(mundo);
  const c = ctxMateriaDe(mundo), a = c.materia, S = sustanciasDe(c), p = plantillaHumana(c);
  const persona = mundo.people.find(q => q.role === 'neighbor' && !mundo.structures.some(s => s.x === q.x && s.y === q.y))!;
  const punto = { x: persona.x, y: persona.y };
  const destino = mundo.tiles.find(t => t.x === punto.x && t.y === punto.y)!;
  const celda = c.terreno.celda(punto.x, punto.y);
  const cuerpo = fundarCuerpo(c, p.id, p.m0, 1, 1);
  const carga = a.nuevo(Rol.Objeto, -1, 0);
  Object.assign(persona, { cuerpo, carga: [carga], action: 'eat', target: punto, hunger: 0.2 });
  a.fuente(cuerpo.digestivo, Float64Array.of(S.proteina, 40_000), c.libro);
  a.fuente(carga, Float64Array.of(S.CaHPO4, 3), c.libro);
  marcarCarne(persona, carga);

  const obra: EstadoObra = { piezas: [], pendiente: null, agua: -1, comida: -1, terminada: true };
  const s: StructureView & { obraMaterial: EstadoObra } = {
    ...punto, id: `structure-${++mundo.structureCounter}`, name: 'Depósito de prueba', blueprintId: 'blueprint-base',
    cells: [punto], condition: 0, components: [], water: 0, food: 0, uses: 0, builtAt: mundo.tick,
    builderId: persona.id, obraMaterial: obra,
  };
  mundo.structures.push(s);
  const forma = codigoForma({ largo: 1, ancho: 1, grueso: 0.2, hueco: 0.4, filo: 0 });
  const pieza = a.nuevo(Rol.Objeto, celda, forma);
  a.fuente(pieza, Float64Array.of(S.SiO2, 120_000, 0, 2_640_000), c.libro);
  colocarPieza(c, s.id, pieza, celda);
  s.condition = prestacionesObra(c, s).cobertura;
  const alimento = a.nuevo(Rol.Objeto, celda, 0);
  a.fuente(alimento, Float64Array.of(S.orgP, 2, S.CH2, 10), c.libro);
  assert.ok(depositarEnObra(c, s, 'comida', alimento, 0.1) > 0);
  const cadaver = a.nuevo(Rol.Cadaver, celda, 0);
  a.fuente(cadaver, Float64Array.of(S.CH2, 1_000_000), c.libro);
  const vida = lotesDeCelda(c, celda, { suelo: -1, agua: -1, vida: -1, aire: -1 }).vida;
  if (vida >= 0) a.moverParte(vida, alimento, { parte: Parte.Todo, esp: 0, cuantos: 0, kappa: null });

  const tope = BOCADO_KG * escalaBocado(c, cuerpo);
  const masaDeposito = masaLote(c, obra.comida), masaCarga = masaLote(c, carga), masaCadaver = masaLote(c, cadaver);
  const usoAntes = s.uses, retiradoAntes = mundo.inventionDynamics.foodTaken;
  const dietaAntes = mundo.totals[TOTAL_DIETA_KG] ?? 0, faunaAntes = mundo.totals[TOTAL_DIETA_FAUNA_KG] ?? 0;
  const comido = comerConCuerpo(mundo, persona, cuerpo, destino);
  assert.ok(comido > 0 && comido <= tope + 1e-12);
  assert.equal(a.cuantos(cuerpo.digestivo, S.orgP), 2);
  assert.equal(a.cuantos(cuerpo.digestivo, S.CaHPO4), 3);
  assert.deepEqual(persona.carga, []);
  assert.equal(s.uses, usoAntes + 1);
  const consumoObra = mundo.inventionDynamics.foodTaken - retiradoAntes;
  assert.ok(Math.abs(consumoObra - masaDeposito) < 1e-12);
  assert.ok(Math.abs((mundo.totals[TOTAL_DIETA_KG] ?? 0) - dietaAntes - comido) < 1e-12);
  const consumoFauna = (mundo.totals[TOTAL_DIETA_FAUNA_KG] ?? 0) - faunaAntes;
  assert.ok(Math.abs(consumoFauna - (masaCarga + masaCadaver - masaLote(c, cadaver))) < 1e-12);
  const balance = conservacion(c);
  assert.deepEqual(balance.hallado, balance.esperado);
});
