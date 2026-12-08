import assert from 'node:assert/strict';
import test from 'node:test';
import { balanceConservacion, paramsDeEncender } from '../scripts/lab/encender.mjs';
import { createWorld, stepWorld, TICKS_PER_DAY } from '../src/world/index.js';
import {
  AREA_CELDA, decisionVacia, elegirFaunaV23, type AgenteVisto, type CeldaVista, type PercepcionFaunaV23, type YoFauna,
} from '../src/world/decision/fauna.js';
import { FUNDADORES, genomaFundador, leyFauna, morder } from '../src/world/ley-fauna.js';
import { beber, concebir, gestar, ingerirSelecto, metabolizar, plantillaDe, reservaJ, sedFauna } from '../src/world/materia/cuerpo.js';
import { aguaAbiertaDeCelda, lotesDeCelda, sustanciasDe } from '../src/world/materia/ley-mundo.js';
import { Parte, Rol } from '../src/world/materia/tipos.js';
import { ctxMateriaDe } from '../src/world/motor/acceso.js';
import { syncFauna } from '../src/world/animals.js';
import { duenoSi } from '../src/world/motor/contexto.js';
import { TASA_BEBER, TASA_PASTOREO, EXPONENTE_PASTOREO } from '../src/shared/naturaleza.js';

const celda = (x: number, y: number, opciones: Partial<CeldaVista> = {}): CeldaVista => ({
  celda: 0, x, y, d: Math.hypot(x, y), comida: 0, agua: 0, habitable: true, libre: AREA_CELDA, ...opciones,
});

const liebre: AgenteVisto = { ref: 1, uid: 2, x: 1, y: 0, d: 1, persona: false,
  masa: 2.5, carnivoria: 0.04, velocidad: 0.35, defensa: 0.15, afin: false, pareja: false };

function decidir(linaje: number, ajustes: Partial<YoFauna>, celdas: CeldaVista[], agentes: AgenteVisto[] = [],
  carronaJ = 0) {
  const yo: YoFauna = { uid: 1, x: 0, y: 0, masa: FUNDADORES[linaje]!.masa, genoma: genomaFundador(linaje),
    hambre: 0.8, sed: 0, reservaRel: 0.85, reservaJ: 1e6, habituacion: 0, sobresalto: 0, fertil: false,
    jPorKgCarne: 7.5e6, ...ajustes };
  const percibido: PercepcionFaunaV23 = { agentes, nAgentes: agentes.length, celdas, nCeldas: celdas.length,
    alarma: 0, jPorComida: 1e6, jPorKgPasto: 1e7, carronaJ };
  return elegirFaunaV23(yo, percibido, () => 0.25, decisionVacia());
}

test('la sed urgente hace buscar agua por una ruta transitable incluso con hambre plena', () => {
  const celdas = [celda(0, 0, { comida: 1 }), celda(1, 0, { habitable: false }), celda(2, 0, { agua: 1 }),
    celda(0, -1, { libre: 0 }), celda(0, 1), celda(1, 1), celda(2, 1)];
  const d = decidir(0, { sed: 0.8, hambre: 1 }, celdas);
  assert.equal(d.accion, 'drink');
  assert.deepEqual([d.tx, d.ty], [0, 1], 'el primer paso rodea el obstáculo');
  const sinRuta = decidir(0, { sed: 0.8, hambre: 1 }, celdas.slice(0, 3));
  assert.equal(sinRuta.accion, 'graze', 'el agua inaccesible no impide obtener alimento');
});

test('sin agua a la vista explora hacia un bebedero recordado por suelo transitable', () => {
  const celdas = [celda(0, 0), celda(1, 0, { humedad: 0.9 }), celda(-1, 0, { humedad: 0.1 })];
  const d = decidir(0, { sed: 1, aguaRecordada: { x: -8, y: 0 } }, celdas);
  assert.equal(d.accion, 'roam');
  assert.equal(d.tx, -1);
});

test('sin una fuente visible la sed tampoco bloquea cazar una presa accesible', () => {
  const d = decidir(5, { sed: 1, hambre: 1 }, [celda(0, 0), celda(1, 0)], [liebre]);
  assert.equal(d.accion, 'hunt');
});

test('la sed urgente permite beber fuera del contacto con una amenaza', () => {
  const lobo: AgenteVisto = { ...liebre, masa: 40, carnivoria: 0.96, x: 2, d: 2 };
  const celdas = [celda(0, 0, { agua: 1 }), celda(-1, 0), celda(1, 0)];
  const lejos = decidir(0, { sed: 0.9 }, celdas, [lobo]);
  assert.equal(lejos.accion, 'drink');
  const contacto = decidir(0, { sed: 0.9 }, celdas, [{ ...lobo, x: 1, d: 1 }]);
  assert.equal(contacto.accion, 'flee');
});

for (const [linaje, nombre] of [[4, 'lobo'], [5, 'zorro']] as const) {
  test(`el ${nombre} caza con hambre y espacio, usa la carroña y deja de cazar durante la digestión`, () => {
    const celdas = [celda(0, 0), celda(1, 0)];
    assert.equal(decidir(linaje, {}, celdas, [liebre]).accion, 'hunt');
    assert.equal(decidir(linaje, {}, celdas, [liebre], 1e7).accion, 'graze');
    assert.equal(decidir(linaje, {}, celdas, [liebre], 1e7).presaUid, 0);
    assert.notEqual(decidir(linaje, { saciedad: 1 }, celdas, [liebre]).accion, 'hunt');
    assert.notEqual(decidir(linaje, { huecoDigestivo: 0 }, celdas, [liebre]).accion, 'hunt');
  });
}

test('se paga el mordisco que falla al salir la presa del alcance antes de recibir el golpe', () => {
  const mundo = createWorld(71001, paramsDeEncender({ regimen: 'abierto', hasta: 'fauna' }));
  const cazador = mundo.animals.find(a => a.species === 'wolf')!;
  const presa = mundo.animals.find(a => a.species === 'hare')!;
  const sitio = mundo.tiles.find(t => t.terrain === 'meadow' && mundo.tiles.some(v =>
    v.terrain === 'meadow' && v.x === t.x + 2 && v.y === t.y))!;
  Object.assign(cazador, { x: sitio.x, y: sitio.y, hunger: 0, thirst: 0 });
  Object.assign(presa, { x: sitio.x + 1, y: sitio.y, hunger: 0, thirst: 0 });
  mundo.animals = [cazador, presa];
  syncFauna(mundo.tiles, mundo.animals);
  stepWorld(mundo);
  const c = ctxMateriaDe(mundo);
  const energiaAntes = reservaJ(c, cazador.cuerpo!);
  const tejido = c.materia.vista(presa.cuerpo!.tejido).masa;
  morder(c, cazador, FUNDADORES[4]!.masa, c.ref(presa.uid!), true);
  presa.x = cazador.x + 2;
  presa.y = cazador.y;
  leyFauna.F5!(c);
  assert.ok(reservaJ(c, cazador.cuerpo!) < energiaAntes);
  assert.equal(c.materia.vista(presa.cuerpo!.tejido).masa, tejido);
  assert.equal(balanceConservacion(mundo)?.ok, true);
});

test('un congénere carnívoro fértil puede acercarse sin confundir a su pareja con una amenaza', () => {
  const pareja: AgenteVisto = { ...liebre, x: 7, d: 7, afin: true, pareja: true, masa: 40, carnivoria: 0.96 };
  const celdas = [celda(0, 0), celda(1, 0)];
  assert.equal(decidir(4, { hambre: 0.1, sed: 0.05, fertil: true }, celdas, [pareja]).pareja, pareja.uid);
  assert.equal(decidir(4, { hambre: 0.1, sed: 0.05, fertil: false }, celdas, [pareja]).pareja, 0);
  assert.equal(decidir(4, { hambre: 0.1, sed: 0.95, fertil: true }, celdas, [pareja]).pareja, 0);
});

test('pastorear sin charca incorpora agua del suelo al tubo y la debita cuanto por cuanto', t => {
  const mundo = createWorld(71001, paramsDeEncender({ regimen: 'abierto', hasta: 'fauna' }));
  const animal = mundo.animals.find(a => a.species === 'hare')!;
  const sitio = mundo.tiles.find(t => t.terrain === 'meadow' && t.moisture > 0.5 && t.vegetation > 0.25
    && !mundo.tiles.some(v => Math.abs(v.x - t.x) + Math.abs(v.y - t.y) <= 1
      && (v.terrain === 'water' || (v.drinkingWater ?? 0) > 0)));
  assert.ok(sitio);
  Object.assign(animal, { x: sitio.x, y: sitio.y, hunger: 1, thirst: 1 });
  mundo.animals = [animal];
  syncFauna(mundo.tiles, mundo.animals);
  stepWorld(mundo);
  assert.ok(animal.cuerpo);
  const c = ctxMateriaDe(mundo), { H2O } = sustanciasDe(c);
  const mover = c.materia.moverParte.bind(c.materia);
  const digestivo = animal.cuerpo.digestivo;
  let aguaDeSuelo = 0;
  t.mock.method(c.materia, 'moverParte', (...args: Parameters<typeof mover>) => {
    const [origen, destino, pedido] = args;
    if (destino !== digestivo || pedido.parte !== Parte.Agua) return mover(...args);
    const actual = c.terreno.celda(animal.x, animal.y);
    const local = lotesDeCelda(c, actual, { suelo: -1, agua: -1, vida: -1, aire: -1 }).suelo;
    if (origen !== local) return mover(...args);
    const stock = c.materia.cuantos(origen, H2O), tubo = c.materia.cuantos(destino, H2O);
    const movido = mover(...args);
    assert.equal(stock - c.materia.cuantos(origen, H2O), movido);
    assert.equal(c.materia.cuantos(destino, H2O) - tubo, movido);
    aguaDeSuelo += movido;
    return movido;
  });
  for (let paso = 0; paso < 12 && aguaDeSuelo === 0; paso++) stepWorld(mundo);
  assert.ok(aguaDeSuelo > 0);
  assert.equal(balanceConservacion(mundo)?.ok, true);
});

test('el agua del tubo cuenta para la sed y rehidrata tejido con los mismos cuantos', () => {
  const mundo = createWorld(71001, paramsDeEncender({ regimen: 'abierto', hasta: 'fauna' }));
  stepWorld(mundo);
  const c = ctxMateriaDe(mundo), animal = mundo.animals.find(a => a.species === 'hare')!;
  const cuerpo = animal.cuerpo!, { H2O } = sustanciasDe(c);
  const apartado = c.materia.nuevo(Rol.Objeto, -1, 0);
  for (const desde of [cuerpo.reserva, cuerpo.digestivo]) {
    const cuantos = c.materia.cuantos(desde, H2O);
    c.materia.moverParte(desde, apartado, { parte: Parte.Exacta, esp: H2O, cuantos, kappa: null });
  }
  const antes = c.materia.cuantos(cuerpo.tejido, H2O);
  c.materia.moverParte(cuerpo.tejido, apartado, { parte: Parte.Exacta, esp: H2O, cuantos: Math.floor(antes / 20), kappa: null });
  const deshidratado = c.materia.cuantos(cuerpo.tejido, H2O);
  assert.equal(sedFauna(c, cuerpo), 1);
  const racion = c.materia.cuantos(apartado, H2O);
  c.materia.moverParte(apartado, cuerpo.digestivo, { parte: Parte.Exacta, esp: H2O, cuantos: racion, kappa: null });
  assert.ok(sedFauna(c, cuerpo) < 1);
  for (let i = 0; i < 20; i++) metabolizar(c, cuerpo, c.terreno.celda(animal.x, animal.y), 1, animal.age + i);
  assert.ok(c.materia.cuantos(cuerpo.tejido, H2O) > deshidratado);
  assert.equal(balanceConservacion(mundo)?.ok, true);
  assert.deepEqual(leyFauna.comprobar!(c), []);
});

test('una gestación completa debita la ración local y otra sin ración no repone una cría', () => {
  const mundo = createWorld(71001, paramsDeEncender({ regimen: 'abierto', hasta: 'fauna' }));
  stepWorld(mundo);
  const c = ctxMateriaDe(mundo), [madre, pareja, sinRacion] = mundo.animals.filter(a => a.species === 'hare');
  assert.ok(madre?.cuerpo && pareja?.uid && sinRacion?.cuerpo);
  const cuerpo = madre.cuerpo;
  const plantilla = plantillaDe(c, cuerpo);
  for (const a of [madre, sinRacion]) {
    concebir(c, a.cuerpo!, { otro: pareja.uid, genoma: a.fauna!.genoma, inicio: c.tick });
  }
  const celdaMadre = c.terreno.celda(madre.x, madre.y);
  const celdaSinRacion = c.terreno.celda(sinRacion.x, sinRacion.y);
  const { H2O, proteina } = sustanciasDe(c);
  const pasturas: number[] = [];
  const vasos: number[] = [];
  for (const t of mundo.tiles) {
    const celda = c.terreno.celda(t.x, t.y);
    if (celda < 0) continue;
    const lotes = lotesDeCelda(c, celda, { suelo: -1, agua: -1, aire: -1, vida: -1 });
    const agua = t.terrain === 'water' ? aguaAbiertaDeCelda(c, celda) : lotes.agua;
    if (agua >= 0 && c.materia.cuantos(agua, H2O) > 0) vasos.push(agua);
    if (lotes.vida >= 0 && c.materia.cuantos(lotes.vida, proteina) > 100) pasturas.push(lotes.vida);
  }
  assert.ok(vasos.length > 0 && pasturas.length > 0);
  const aguaEnVasos = () => vasos.reduce((suma, agua) => suma + c.materia.cuantos(agua, H2O), 0);
  const aguaInicial = aguaEnVasos();
  let vaso = 0;
  let masaEmbrion = 0, masaSinRacion = 0, pastura = 0, kgIngeridos = 0;
  for (let tick = 0; tick < 12 * TICKS_PER_DAY && masaEmbrion < plantilla.m0; tick++) {
    if (tick % (TICKS_PER_DAY / 5) === 0) duenoSi(mundo)?.reservarMateria(0);
    const fuente = pasturas[pastura];
    if (fuente !== undefined) {
      kgIngeridos += ingerirSelecto(c, cuerpo, fuente, TASA_PASTOREO * plantilla.masaAdulta ** EXPONENTE_PASTOREO);
      if (c.materia.cuantos(fuente, proteina) < 30) pastura++;
    }
    const agua = vasos[vaso];
    if (agua !== undefined && sedFauna(c, cuerpo) > 0.05) {
      beber(c, cuerpo, agua, TASA_BEBER * plantilla.masaAdulta ** 0.75);
      if (c.materia.cuantos(agua, H2O) === 0) vaso++;
    }
    metabolizar(c, cuerpo, celdaMadre, 1, madre.age + tick);
    if (sinRacion.cuerpo.gestacion) {
      metabolizar(c, sinRacion.cuerpo, celdaSinRacion, 1, sinRacion.age + tick);
      masaSinRacion = gestar(c, sinRacion.cuerpo, 1, sinRacion.age + tick);
    }
    masaEmbrion = gestar(c, cuerpo, 1, madre.age + tick);
  }
  assert.ok(kgIngeridos > 0 && aguaEnVasos() < aguaInicial);
  assert.ok(masaEmbrion >= plantilla.m0, `el embrión solo alcanzó ${masaEmbrion} kg de ${plantilla.m0} kg`);
  assert.ok(masaSinRacion < plantilla.m0);
  stepWorld(mundo);
  assert.ok(mundo.animals.some(a => a.generation === 1 && a.parents.includes(madre.id)));
  assert.equal(balanceConservacion(mundo)?.ok, true);
  assert.deepEqual(leyFauna.comprobar!(ctxMateriaDe(mundo)), []);
});
