import test from 'node:test';
import assert from 'node:assert/strict';
import {
  AREA_CELDA, GEN, decisionVacia, elegirFaunaV23, prefiereCarne, type AgenteVisto, type CeldaVista, type PercepcionFaunaV23, type YoFauna,
} from '../src/world/decision/fauna.js';
import { FUNDADORES, genomaFundador, golpearAnimal, leyFauna, morder, plantillaFauna } from '../src/world/ley-fauna.js';
import {
  AGUA_CORPORAL, CAPACIDAD_DIGESTIVO, ESCALA_SINTESIS_FAUNA, EXPONENTE_PASTOREO, FRACCION_MASA_MORDISCO, G_SINTESIS, MADUREZ_MASA, SALUD_FERTIL,
  TASA_BEBER, TASA_INGESTA, TASA_PASTOREO, VIDA_EXPONENTE, VIDA_L0,
} from '../src/shared/naturaleza.js';
import { balanceConservacion, paramsDeEncender } from '../scripts/lab/encender.mjs';
import { createWorld, stepWorld, TICKS_PER_DAY } from '../src/world/index.js';
import { syncFauna } from '../src/world/animals.js';
import { beber, crecer, funcionVitalFauna, fundarCuerpo, ingerirSelecto, masaDe, metabolizar, vistaCuerpo } from '../src/world/materia/cuerpo.js';
import { aguaAbiertaDeCelda, aguaPotableDeCelda, lotesDeCelda, sustanciasDe } from '../src/world/materia/ley-mundo.js';
import { Parte, Rol } from '../src/world/materia/tipos.js';
import { ctxMateriaDe } from '../src/world/motor/acceso.js';
import { duenoSi } from '../src/world/motor/contexto.js';
import { DATO_GOLPEAR } from '../src/world/motor/contratos.js';

// ── La dieta: lo que rinde cada kg que pasa por la boca ───────────────────────────────────────────────────────

const azarFijo = (): (() => number) => { let s = 1; return () => (s = (s * 16807) % 2147483647) / 2147483647; };
const agente = (o: Partial<AgenteVisto>): AgenteVisto => ({ ref: 1, uid: 2, persona: false, x: 1, y: 0, d: 1, masa: 1,
  carnivoria: 0, velocidad: 0.3, defensa: 0, afin: false, pareja: false, ...o });
const celda = (o: Partial<CeldaVista>): CeldaVista => ({ celda: 0, x: 0, y: 0, d: 0, comida: 0, agua: 0, habitable: true,
  libre: AREA_CELDA, ...o });
// J/kg medidos en la V23: el pasto de las celdas ronda 10 MJ/kg y el tejido animal 7,5 MJ/kg.
const J_PASTO = 1e7, J_CARNE = 7.5e6;
const percepcion = (agentes: AgenteVisto[], celdas: CeldaVista[]): PercepcionFaunaV23 =>
  ({ agentes, nAgentes: agentes.length, celdas, nCeldas: celdas.length, alarma: 0, jPorComida: 5e7, jPorKgPasto: J_PASTO, carronaJ: 0 });
const yo = (k: number, o: Partial<YoFauna> = {}): YoFauna => ({ uid: 1, x: 0, y: 0, masa: FUNDADORES[k]!.masa,
  genoma: genomaFundador(k), hambre: 0.8, sed: 0, reservaRel: 0.9, reservaJ: 1e7, habituacion: 0, sobresalto: 0,
  fertil: false, jPorKgCarne: J_CARNE, ...o });
const congenere = (k: number): AgenteVisto => agente({ masa: FUNDADORES[k]!.masa, carnivoria: genomaFundador(k)[GEN.carnivoria]!,
  defensa: genomaFundador(k)[GEN.defensa]! });
const pasto = (): CeldaVista[] => [celda({ comida: 1 }), celda({ x: -1, d: 1, celda: 1, comida: 1 })];

test('la dieta sale de los J por kg de cada alimento para la carnivoría de cada cual', () => {
  const carn = (k: number): number => genomaFundador(k)[GEN.carnivoria]!;
  for (const k of [0, 1, 2]) assert.equal(prefiereCarne(carn(k), J_CARNE, J_PASTO), false, `fundador ${k}`);
  for (const k of [4, 5]) assert.equal(prefiereCarne(carn(k), J_CARNE, J_PASTO), true, `fundador ${k}`);
});

test('un omnívoro hambriento pasta junto a un congénere en vez de morderlo', () => {
  // El jabalí (carnivoría 0,22) veía en otro jabalí 90 kg de carne frente a una celda de pasto y lo perseguía.
  const d = elegirFaunaV23(yo(2), percepcion([congenere(2), congenere(1)], pasto()), azarFijo(), decisionVacia());
  assert.equal(d.accion, 'graze');
  assert.equal(d.presaUid, 0);
  // Sin pasto a la vista busca pasto: tampoco ataca.
  const sinPasto = elegirFaunaV23(yo(2), percepcion([congenere(2)], [celda({}), celda({ x: -1, d: 1, celda: 1 })]), azarFijo(), decisionVacia());
  assert.notEqual(sinPasto.accion, 'hunt');
});

test('un carnívoro hambriento sigue cazando aunque haya pasto', () => {
  const d = elegirFaunaV23(yo(4), percepcion([congenere(1)], pasto()), azarFijo(), decisionVacia());
  assert.equal(d.accion, 'hunt');
});

test('un carnívoro aprovecha carroña accesible de la celda vecina aunque haya una presa', () => {
  const celdas = [celda({}), celda({ x: -1, d: 1, celda: 1, carronaJ: 1e8 })];
  const d = elegirFaunaV23(yo(4), percepcion([congenere(0)], celdas), azarFijo(), decisionVacia());
  assert.equal(d.accion, 'graze');
  assert.equal(d.presaUid, 0);
  assert.equal(d.tx, -1);
});

test('la carroña para un tránsito basta aunque una presa viva rinda más carne', () => {
  const celdas = [celda({}), celda({ x: -3, d: 3, celda: 1, carronaJ: 7e6 })];
  const d = elegirFaunaV23(yo(4), percepcion([congenere(1)], celdas), azarFijo(), decisionVacia());
  assert.equal(d.accion, 'graze');
  assert.equal(d.tx, -3);
});

// ── El mordisco: lo que abarca la boca que muerde ─────────────────────────────────────────────────────────────

test('un mordisco arranca como mucho la boca de quien muerde y el trozo cae en su celda', () => {
  const mundo = createWorld(7, paramsDeEncender({ regimen: 'abierto', hasta: 'fauna' }));
  stepWorld(mundo);
  const c = ctxMateriaDe(mundo), [cazador, presa] = mundo.animals;
  assert.ok(cazador?.cuerpo && presa?.cuerpo && cazador.uid && presa.uid);
  const antes = masaDe(c, presa.cuerpo), boca = FRACCION_MASA_MORDISCO * masaDe(c, cazador.cuerpo);
  const digestivoAntes = c.materia.vista(cazador.cuerpo.digestivo).masa;
  const celdaPresa = c.terreno.celda(presa.x, presa.y);
  const cadaveres = (): number => {
    const buf = new Float64Array(8), n = c.materia.lotes(celdaPresa, Rol.Cadaver, buf);
    let kg = 0;
    for (let k = 0; k < Math.min(n, buf.length); k++) kg += c.materia.vista(buf[k]!).masa;
    return kg;
  };
  const enCelda = cadaveres();
  // Un trabajo que antes desgarraba el cuerpo entero.
  const golpe = new Float64Array(5);
  golpe[DATO_GOLPEAR.trabajo] = 1e10;
  golpe[DATO_GOLPEAR.dureza] = 1;
  golpearAnimal(c, c.ref(cazador.uid), c.ref(presa.uid), golpe);
  leyFauna.F5!(c);
  assert.ok(mundo.animals.includes(presa), 'un bocado no la mata');
  const perdido = antes - masaDe(c, presa.cuerpo);
  assert.ok(perdido > 0 && perdido <= boca * 1.05, `arrancó ${perdido} kg con una boca de ${boca} kg`);
  const tragado = c.materia.vista(cazador.cuerpo.digestivo).masa - digestivoAntes;
  assert.ok(Math.abs(cadaveres() - enCelda + tragado - perdido) < 1e-8, 'todo lo no tragado queda donde está la presa');
  assert.equal(balanceConservacion(mundo)?.ok, true);
});

for (const especie of ['wolf', 'fox'] as const) {
  test(`${especie} abate una liebre alimentada con mordidas pagadas y conserva el tejido`, t => {
    const mundo = createWorld(71001, paramsDeEncender({ regimen: 'abierto', hasta: 'fauna' }));
    const cazador = mundo.animals.find(a => a.species === especie), presa = mundo.animals.find(a => a.species === 'hare');
    assert.ok(cazador && presa);
    const terreno = mundo.tiles.find(t => t.terrain === 'meadow' && mundo.tiles.some(v =>
      v.x === t.x + 1 && v.y === t.y && v.terrain === 'meadow'));
    assert.ok(terreno);
    Object.assign(presa, { x: terreno.x, y: terreno.y, hunger: 0, thirst: 0 });
    Object.assign(cazador, { x: terreno.x + 1, y: terreno.y, hunger: 0, thirst: 0 });
    mundo.animals = [cazador, presa];
    syncFauna(mundo.tiles, mundo.animals);
    stepWorld(mundo);
    assert.ok(cazador.cuerpo && presa.cuerpo && presa.uid);
    const c = ctxMateriaDe(mundo), referencia = c.ref(presa.uid);
    const celda = c.terreno.celda(presa.x, presa.y), vecina = c.terreno.celda(cazador.x, cazador.y);
    assert.notEqual(celda, vecina);
    const { vida } = lotesDeCelda(c, celda, { suelo: -1, agua: -1, vida: -1, aire: -1 });
    assert.ok(vida >= 0);
    const perdidas = mundo.animalDynamics.predations;
    const trozos = new Float64Array(8);
    let contactos = 0, comido = 0, tragado = 0;
    while (mundo.animals.includes(presa) && contactos < 120) {
      mundo.tick++;
      const masaPresa = masaDe(c, presa.cuerpo), masaCazador = masaDe(c, cazador.cuerpo);
      const libre = CAPACIDAD_DIGESTIVO * masaPresa - c.materia.vista(presa.cuerpo.digestivo).masa;
      comido += ingerirSelecto(c, presa.cuerpo, vida, Math.min(libre, TASA_PASTOREO * masaPresa ** EXPONENTE_PASTOREO));
      metabolizar(c, presa.cuerpo, celda, 1, presa.age + contactos);
      crecer(c, presa.cuerpo, 1, false, presa.age + contactos);
      assert.ok(funcionVitalFauna(c, presa.cuerpo), 'el metabolismo por sí solo no la mata');
      metabolizar(c, cazador.cuerpo, vecina, 1, cazador.age + contactos);
      leyFauna.F2!(c);
      const digestivo = c.materia.vista(cazador.cuerpo.digestivo).masa;
      morder(c, cazador, masaCazador, referencia);
      leyFauna.F5!(c);
      const bocado = c.materia.vista(cazador.cuerpo.digestivo).masa - digestivo;
      assert.ok(bocado <= TASA_INGESTA * masaCazador ** 0.75 + 1e-8);
      tragado += bocado;
      contactos++;
    }
    assert.ok(comido > 0, 'tuvo acceso a vegetación real durante la prueba');
    assert.ok(!mundo.animals.includes(presa), `la liebre sigue viva tras ${contactos} contactos`);
    assert.ok(tragado > 0, 'la boca admite parte del tejido durante el contacto');
    t.diagnostic(`${contactos} contactos; ${(1000 * tragado).toFixed(2)} g tragados`);
    assert.equal(mundo.animalDynamics.predations, perdidas + 1);
    assert.ok(c.materia.lotes(celda, Rol.Cadaver, trozos) > 0);
    assert.equal(c.materia.lotes(vecina, Rol.Cadaver, trozos), 0);
    assert.equal(balanceConservacion(mundo)?.ok, true);
  });
}

test('un herbívoro terrestre bebe desde la orilla y debita la lámina de agua que percibe', () => {
  const mundo = createWorld(71001, paramsDeEncender({ regimen: 'abierto', hasta: 'fauna' }));
  const animal = mundo.animals.find(a => a.species === 'hare');
  assert.ok(animal);
  const x = 2, y = 2;
  const alrededor = mundo.tiles.filter(t => Math.abs(t.x - x) + Math.abs(t.y - y) <= 1);
  assert.equal(alrededor.length, 5);
  for (const t of alrededor) {
    const agua = t.x === x + 1;
    t.terrain = agua ? 'water' : 'meadow';
    t.biome = agua ? 'ocean' : 'grassland';
    t.drinkingWater = 0;
    t.feature = undefined;
  }
  Object.assign(animal, { x, y, target: { x, y }, hunger: 0, thirst: 0.9 });
  mundo.animals = [animal];
  syncFauna(mundo.tiles, mundo.animals);
  stepWorld(mundo);
  assert.ok(animal.cuerpo);
  assert.deepEqual({ x: animal.x, y: animal.y }, { x, y });

  const c = ctxMateriaDe(mundo), { H2O } = sustanciasDe(c);
  const lamina = aguaAbiertaDeCelda(c, c.terreno.celda(x + 1, y));
  assert.ok(lamina >= 0);
  assert.ok(alrededor.every(t => aguaPotableDeCelda(c, c.terreno.celda(t.x, t.y)) === 0));
  const { digestivo, reserva } = animal.cuerpo, apartado = c.materia.nuevo(Rol.Objeto, -1, 0);
  for (const desde of [digestivo, reserva]) {
    c.materia.moverParte(desde, apartado, { parte: Parte.Exacta, esp: H2O, cuantos: c.materia.cuantos(desde, H2O), kappa: null });
  }
  const antes = c.materia.cuantos(lamina, H2O);
  mundo.tick++;
  leyFauna.F2!(c);
  leyFauna.F3!(c);
  leyFauna.F4!(c);
  leyFauna.F5!(c);

  assert.equal(animal.action, 'drink');
  assert.deepEqual(animal.target, { x, y });
  assert.deepEqual({ x: animal.x, y: animal.y }, { x, y });
  const bebido = c.materia.cuantos(digestivo, H2O);
  assert.ok(bebido > 0);
  assert.equal(antes - c.materia.cuantos(lamina, H2O), bebido);
  assert.equal(balanceConservacion(mundo)?.ok, true);
});

for (const [nombre, linaje] of [['liebre', 0], ['ciervo', 1]] as const) {
  test(`una cría de ${nombre} alcanza la madurez con pasto y agua debitados`, () => {
    const mundo = createWorld(71002, paramsDeEncender({ regimen: 'abierto', hasta: 'fauna' }));
    stepWorld(mundo);
    const c = ctxMateriaDe(mundo), { H2O, proteina } = sustanciasDe(c);
    const genoma = genomaFundador(linaje), p = plantillaFauna(c, genoma, linaje);
    const cria = fundarCuerpo(c, p.id, p.m0, 1, 1);
    const termica = { pelaje: genoma[GEN.pelaje]!, acuatico: false, oxidacion: { respiracion: 0, basal: 0 } };
    const lotes = { suelo: -1, agua: -1, vida: -1, aire: -1 };
    const pasturas: number[] = [];
    let celda = -1;
    for (const t of mundo.tiles) {
      const k = c.terreno.celda(t.x, t.y);
      if (k < 0) continue;
      const { vida } = lotesDeCelda(c, k, lotes);
      if (vida < 0 || c.materia.cuantos(vida, proteina) <= 100) continue;
      if (celda < 0) celda = k;
      pasturas.push(vida);
    }
    assert.ok(celda >= 0);
    // Hay acceso continuo a vegetación del terreno y a un tanque de agua finito, declarado en el libro de la prueba.
    const agua = c.materia.nuevo(Rol.Agua, -1, 0), aguaInicial = 10_000_000;
    c.materia.fuente(agua, Float64Array.of(H2O, aguaInicial), c.libro);
    const escalaVida = VIDA_L0 * p.masaAdulta ** VIDA_EXPONENTE;
    const ritmo = Math.min(G_SINTESIS, ESCALA_SINTESIS_FAUNA / escalaVida);
    // La longevidad de referencia integra el desgaste cuadrático hasta perder la mitad de la proteína, sin reparación.
    const vida = Math.log(p.masaAdulta / p.m0) / ritmo + Math.cbrt(3 * Math.log(2)) * escalaVida;
    // La síntesis añade unidades enteras de tejido con redondeo estocástico: el crecimiento a ritmo máximo es un
    // proceso de nacimiento puro (Yule) de N0 = m0/unidad a N = MADUREZ·adulto/unidad. Su tiempo medio es
    // ln(N/N0)/ritmo con desviación √(1/N0 − 1/N)/ritmo. La cota inferior es ese mínimo físico menos 3 σ: ni la
    // cría más rápida puede sintetizar tejido por encima del ritmo de la plantilla. Con N0 ≈ 85 en la liebre la σ
    // relativa es ≈ 4 %; en el ciervo (N0 ≈ 2.700) es < 1 %.
    let unidadKg = 0;
    for (const { id, nu } of p.partes) unidadKg += nu * c.quimica.sustancia(id).masa * 1e-6;
    const n0 = p.m0 / unidadKg, nMadura = MADUREZ_MASA * p.masaAdulta / unidadKg;
    const minimaFisica = (Math.log(nMadura / n0) - 3 * Math.sqrt(1 / n0 - 1 / nMadura)) / ritmo / vida;
    const vista = { hambre: 0, sed: 0, energia: 0, salud: 0, masa: 0, carga: 0, T: 0 };
    let edad = 0, pastura = 0, comido = 0;
    while (edad < vida * 0.35) {
      // La sonda ejecuta solo el cuerpo, por lo que reserva su arena explícitamente en vez de avanzar las otras leyes.
      if (edad % (TICKS_PER_DAY / 5) === 0) duenoSi(mundo)?.reservarMateria(0);
      vistaCuerpo(c, cria, vista);
      const libre = CAPACIDAD_DIGESTIVO * vista.masa - c.materia.vista(cria.digestivo).masa;
      const fuente = pasturas[pastura];
      if (fuente !== undefined && libre > 0) {
        comido += ingerirSelecto(c, cria, fuente, Math.min(libre, TASA_PASTOREO * vista.masa ** EXPONENTE_PASTOREO));
        if (c.materia.cuantos(fuente, proteina) < 30) pastura++;
      }
      if (vista.sed > 0.05) beber(c, cria, agua, Math.min(TASA_BEBER * vista.masa ** 0.75, vista.sed * vista.masa * AGUA_CORPORAL));
      metabolizar(c, cria, celda, 1, edad, termica);
      crecer(c, cria, 1, false, ++edad);
      if (!funcionVitalFauna(c, cria)) break;
      if (c.materia.vista(cria.tejido).masa >= MADUREZ_MASA * p.masaAdulta && vista.salud >= SALUD_FERTIL) break;
    }
    assert.ok(funcionVitalFauna(c, cria));
    assert.ok(c.materia.vista(cria.tejido).masa >= MADUREZ_MASA * p.masaAdulta);
    assert.ok(edad / vida >= minimaFisica && edad / vida <= 0.35,
      `madurez al ${(100 * edad / vida).toFixed(1)} % de la vida (mínimo físico ${(100 * minimaFisica).toFixed(1)} %)`);
    assert.ok(comido > 0 && c.materia.cuantos(agua, H2O) < aguaInicial);
    assert.equal(balanceConservacion(mundo)?.ok, true);
  });
}
