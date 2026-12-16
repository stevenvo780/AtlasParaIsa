/**
 * V36: el trueque físico, en el mismo dueño y entre dueños, cambia alimento, madera, piedra y útiles
 * con conservación exacta, alcance 2,5, anti-ping-pong y rechazo si la carga no cabe.
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import { escalon } from '../src/shared/interruptores.js';
import { codigoForma } from '../src/shared/materia.js';
import { CARGA_VOLUMEN, DENSIDAD_CUERPO, KG_POR_UNIDAD_MATERIAL, RESERVA_OBJETIVO_J_KG } from '../src/shared/naturaleza.js';
import {
  ENFRIAMIENTO_TRUEQUE, esCarneACuestas, hayTruequeMaterial, inventarioTrueque, marcarCarne,
  medidaPierna, trocarMaterialMismoDueno,
} from '../src/world/actuar/recursos.js';
import { ALCANCE_TRUEQUE, sociosTrueque } from '../src/world/actuar/trueque.js';
import { demographicTraits } from '../src/world/demography.js';
import { assertWorld, createWorld, stepWorld } from '../src/world/index.js';
import { comprobarInvariantes } from '../src/world/invariantes.js';
import { decodificarEnVuelo } from '../src/world/materia/checkpoint.js';
import { masaDe, masaLote } from '../src/world/materia/cuerpo.js';
import { conservacion, lotesDeCelda, sustanciasDe } from '../src/world/materia/ley-mundo.js';
import { Rol, type LoteRef } from '../src/world/materia/tipos.js';
import { ctxMateriaDe, type CtxLeyMateria } from '../src/world/motor/acceso.js';
import { duenoSi } from '../src/world/motor/contexto.js';
import { REF_NULA, TipoIntento, slotDe, unSoloDueno } from '../src/world/motor/contratos.js';
import { crearMotor } from '../src/world/motor/coordinador.js';
import { TICKS_PER_DAY, type Person } from '../src/world/mundo/tipos.js';
import { parseParams, setParams } from '../src/world/params.js';
import { cooperate, cooperationOpportunity } from '../src/world/society.js';
import { addEvent } from '../src/world/mundo/crear.js';

const SEMILLA = 51926;
const CALOR_BASE = 439_821;
const CUCHILLO = codigoForma({ largo: .25, ancho: .05, grueso: .01, hueco: 0, filo: .8 });
const JARRA = codigoForma({ largo: .18, ancho: .14, grueso: .14, hueco: .65, filo: 0 });
const HACHA = codigoForma({ largo: .35, ancho: .11, grueso: .03, hueco: 0, filo: .7 });
const ORIGEN = { x: 20, y: 15 };
const OTRO_CERCA = { x: 20, y: 16 };
const OTRO_MEDIO = { x: 20, y: 17 }; // distancia 2.0: > 1.5 anterior, <= ALCANCE_TRUEQUE (2.5)
const OTRO_LEJOS = { x: 20, y: 18 }; // distancia 3.0: > ALCANCE_TRUEQUE (2.5)

function anadirLote(c: CtxLeyMateria, p: Person, partes: readonly [number, number][], forma = 0, calor = CALOR_BASE): LoteRef {
  const lote = c.materia.nuevo(Rol.Objeto, REF_NULA, forma);
  const pares: number[] = [];
  for (const [esp, kg] of partes) {
    const cuantos = Math.round(kg / (c.quimica.sustancia(esp).masa * 1e-6));
    if (cuantos > 0) pares.push(esp, cuantos);
  }
  if (calor > 0) pares.push(0, calor);
  c.materia.fuente(lote, Float64Array.from(pares), c.libro);
  (p.carga ??= []).push(lote);
  return lote;
}

function cuadra(c: CtxLeyMateria): void {
  const { hallado, esperado } = conservacion(c);
  assert.deepEqual(hallado, esperado, 'conservación exacta de átomos por especie y calor');
}

function comprobarSaldoH2(d: NonNullable<ReturnType<typeof duenoSi>>): void {
  const saldo = d.balanceMateria();
  assert.deepEqual(saldo.hallado, saldo.esperado, 'balance de materia y energía exacto en h=2');
  const b = d.balanceBuzones()!;
  assert.equal(b.enviados, b.aplicados + b.devueltos + b.depositados + b.reenviados + b.pendientes);
  assert.ok(b.edadMaxGarantia <= 2);
}

function vivosPropios(c: CtxLeyMateria, p: Person): boolean {
  return (p.carga ?? []).every(l => c.materia.vivo(l) && c.materia.propio(l));
}

function parejaH1() {
  const mundo = createWorld(7, parseParams({ v23: escalon('intentos'), motor: { hilos: 1, gpu: [] } }));
  stepWorld(mundo);
  const c = ctxMateriaDe(mundo);
  const [a, b] = mundo.people.filter(p => p.role === 'neighbor') as [Person, Person];
  assert.ok(a && b);
  a.x = b.x; a.y = b.y;
  a.carga = []; b.carga = [];
  a.lastSocial = b.lastSocial = -1000;
  a.hunger = 0.15; b.hunger = 0.45;
  return { mundo, c, a, b };
}

async function escenaH2(
  t: test.TestContext,
  preparar: (c: CtxLeyMateria, a: Person, b: Person) => { deA: LoteRef; deB: LoteRef },
  opts: { posA?: { x: number; y: number }; posB?: { x: number; y: number }; hambreA?: number; hambreB?: number } = {},
) {
  const params = parseParams({ v23: escalon('duenos'), motor: { hilos: 2, gpu: [] } });
  const mundo = createWorld(SEMILLA, params);
  const [a, b] = mundo.people.filter(p => p.role === 'neighbor');
  assert.ok(a && b);
  const posA = opts.posA ?? ORIGEN;
  const posB = opts.posB ?? OTRO_CERCA;
  Object.assign(a, posA, { action: 'cooperate', target: posA, lastSocial: -35, work: 16, decisionAt: 100 });
  Object.assign(b, posB, { action: 'rest', target: posB, lastSocial: -35, decisionAt: 100 });
  mundo.people = [...mundo.people.filter(p => p.role !== 'neighbor'), a, b];
  for (const p of mundo.people.filter(p => p.role !== 'neighbor')) {
    Object.assign(p, ORIGEN, { action: 'rest', target: ORIGEN, lastSocial: 0, decisionAt: 100 });
  }
  const inicial = crearMotor(mundo, unSoloDueno(SEMILLA));
  inicial.cargar({ world: mundo, materia: null }, 0);
  const c = ctxMateriaDe(mundo);
  const { deA, deB } = preparar(c, a, b);
  const semilla = inicial.instantanea();
  const corte = { ...semilla, world: structuredClone(semilla.world) };
  setParams(corte.world, params);
  await inicial.cerrar();

  const motor = crearMotor(corte.world, { ...unSoloDueno(SEMILLA), hilos: 2, verificar: true });
  t.after(() => motor.cerrar());
  motor.cargar(corte, 0);
  // Ajustar reservas corporales antes del primer paso para fijar hambres deterministas tras F4/F6.
  const ajustarHambre = (p: Person | undefined, objetivo: number | undefined) => {
    if (!p?.cuerpo || objetivo === undefined) return;
    p.hunger = objetivo;
  };
  motor.paso([]);
  const d = duenoSi(corte.world)!, f = d.frente;
  const aSlot = slotDe(d.ref(a.uid!)), bSlot = slotDe(d.ref(b.uid!));
  assert.notEqual(f.dueno[aSlot], f.dueno[bSlot], 'la escena cruza dos dueños reales');
  const localA = d.personas.get(aSlot), localB = d.personas.get(bSlot);
  ajustarHambre(localA, opts.hambreA);
  ajustarHambre(localB, opts.hambreB);
  return { motor, d, localA, localB, a, b, deA, deB, params };
}

/** Ajusta el hambre real del cuerpo (vaciando o llenando su reserva de grasa) antes del corte en `h=2` para que F4 y F6
 * publiquen el hambre deseada de forma física. */
function fijarHambreFisica(c: CtxLeyMateria, p: Person, hambreObjetivo: number): void {
  const cuerpo = p.cuerpo!;
  const S = sustanciasDe(c);
  const { suelo } = lotesDeCelda(c, c.terreno.celda(p.x, p.y), { suelo: -1, agua: -1, vida: -1, aire: -1 });
  const actual = c.materia.cuantos(cuerpo.reserva, S.CH2);
  const tejido = masaLote(c, cuerpo.tejido);
  const q = c.quimica.sustancia(S.CH2);
  const objetivoJ = Math.max(0, 1 - hambreObjetivo) * RESERVA_OBJETIVO_J_KG * tejido;
  const objetivoCuantos = Math.max(1, Math.round(objetivoJ / Math.max(1, q.prop.qOxidacion)));
  if (actual > objetivoCuantos) {
    c.materia.moverParte(cuerpo.reserva, suelo, { parte: 0, esp: S.CH2, cuantos: actual - objetivoCuantos, kappa: null });
  } else if (actual < objetivoCuantos) {
    c.materia.fuente(cuerpo.reserva, Float64Array.of(S.CH2, objetivoCuantos - actual, 0, (objetivoCuantos - actual) * 20), c.libro);
  }
  p.hunger = hambreObjetivo;
}

// ── 1. Clasificación física y seguridad de inventarioTrueque ──────────────────────────────────────────────────────────

test('V36 trueque: inventarioTrueque clasifica alimento portátil y excluye útiles con forma, agua pura y madera mezclada', () => {
  const { c, a } = parejaH1();
  const S = sustanciasDe(c);
  const comidaVegetal = anadirLote(c, a, [[S.CH2, 0.5]]);
  const carneFresca = anadirLote(c, a, [[S.proteina, 0.35], [S.CH2, 0.15], [S.H2O, 0.40]]);
  marcarCarne(a, carneFresca);
  const jarraComida = anadirLote(c, a, [[S.CH2, 0.4]], JARRA);
  const aguaPura = anadirLote(c, a, [[S.H2O, 1.0]]);
  const maderaSucia = anadirLote(c, a, [[S.madera, 8.0], [S.CH2, 0.01]]);
  const maderaPura = anadirLote(c, a, [[S.madera, 6.0]]);

  const inv = inventarioTrueque(c, a);
  assert.deepEqual(new Set(inv.lotes.food), new Set([comidaVegetal, carneFresca]), 'solo comida portátil sin forma');
  assert.equal(inv.lotes.food[0], comidaVegetal, 'prioriza la porción más ligera >= 0,2 kg');
  assert.ok(Math.abs(inv.comidaKg - 1.4) < 0.02, `comidaKg=${inv.comidaKg}`);
  assert.deepEqual(inv.lotes.wood, [maderaPura]);
  assert.equal(inv.lotes.tool.length, 0, 'la jarra con comida NO entra en tool entregable ni en food');
  assert.equal(inv.utiles, 1, 'la jarra con comida SÍ cuenta como forma llevada');
  assert.equal(inv.conteoForma.get(JARRA), 1);
  assert.ok(!inv.lotes.food.includes(jarraComida));
  assert.ok(!inv.lotes.food.includes(aguaPura));
  assert.ok(!inv.lotes.food.includes(maderaSucia));
  cuadra(c);
});

// ── 2. Mismo dueño (h=1): food ↔ wood, food ↔ stone, food ↔ tool, carne marcada y conservación exacta ──────────────────

test('V36 trueque h=1: food ↔ wood conserva átomos y calor exactos y evita ping-pong', () => {
  const { mundo, c, a, b } = parejaH1();
  const S = sustanciasDe(c);
  const comidaA = anadirLote(c, a, [[S.CH2, 0.6]]);
  const maderaB = anadirLote(c, b, [[S.madera, 6.0]]); // 1.2 unidades -> entrega 0.5 u (2.5 kg)
  const antes = conservacion(c);
  const ch2Antes = c.materia.cuantos(comidaA, S.CH2);
  const madAntes = c.materia.cuantos(maderaB, S.madera);
  const calorAntes = c.materia.calor(comidaA) + c.materia.calor(maderaB);

  assert.equal(hayTruequeMaterial(mundo, a, b), true);
  assert.equal(cooperationOpportunity(mundo, a)?.kind, 'trade');
  assert.equal(trocarMaterialMismoDueno(mundo, a, b), true);
  assert.equal(mundo.totals.trade, 1);

  assert.ok(b.carga!.includes(comidaA), 'el lote entero de comida pasó a B');
  assert.ok(!a.carga!.includes(comidaA));
  const madRecibidaA = a.carga!.find(l => c.materia.cuantos(l, S.madera) > 0)!;
  assert.ok(madRecibidaA !== undefined);
  assert.equal(c.materia.cuantos(comidaA, S.CH2), ch2Antes);
  assert.equal(c.materia.cuantos(maderaB, S.madera) + c.materia.cuantos(madRecibidaA, S.madera), madAntes);
  assert.equal(c.materia.calor(comidaA) + c.materia.calor(maderaB) + c.materia.calor(madRecibidaA), calorAntes);
  assert.deepEqual(conservacion(c).hallado, antes.hallado);
  cuadra(c);
  assert.ok(vivosPropios(c, a) && vivosPropios(c, b));

  // Anti-pingpong inmediato y pasado el enfriamiento
  assert.equal(hayTruequeMaterial(mundo, a, b), false);
  assert.equal(hayTruequeMaterial(mundo, b, a), false);
  mundo.tick += ENFRIAMIENTO_TRUEQUE + 2;
  assert.equal(hayTruequeMaterial(mundo, a, b), false, 'pasado el enfriamiento no se repite');
  assert.equal(hayTruequeMaterial(mundo, b, a), false, 'B no devuelve la comida a A');
  assert.equal(trocarMaterialMismoDueno(mundo, b, a), false);
});

test('V36 trueque h=1: food ↔ stone con carne marcada multi-especie (proteína+CH2+H2O) transfiere marca y conserva exacto', () => {
  const { mundo, c, a, b } = parejaH1();
  const S = sustanciasDe(c);
  // Carne fresca multi-especie con agua tisular y calor real
  const carneA = anadirLote(c, a, [[S.proteina, 0.45], [S.CH2, 0.20], [S.H2O, 0.85]], 0, 512_000);
  marcarCarne(a, carneA);
  const piedraB = anadirLote(c, b, [[S.SiO2, 10.0]], 0, 620_000);
  const p0 = c.materia.cuantos(carneA, S.proteina), g0 = c.materia.cuantos(carneA, S.CH2), w0 = c.materia.cuantos(carneA, S.H2O);
  const s0 = c.materia.cuantos(piedraB, S.SiO2);
  const calor0 = c.materia.calor(carneA) + c.materia.calor(piedraB);
  const antes = conservacion(c);

  assert.equal(hayTruequeMaterial(mundo, a, b), true);
  assert.equal(trocarMaterialMismoDueno(mundo, a, b), true);

  assert.ok(b.carga!.includes(carneA), 'la carne multi-especie <= 2.5 kg se transfiere íntegra');
  assert.equal(esCarneACuestas(b, carneA), true, 'el receptor hereda la marca de carne');
  assert.equal(esCarneACuestas(a, carneA), false, 'el origen ya no conserva marca muerta');
  assert.equal(c.materia.cuantos(carneA, S.proteina), p0);
  assert.equal(c.materia.cuantos(carneA, S.CH2), g0);
  assert.equal(c.materia.cuantos(carneA, S.H2O), w0);
  const piedraA = a.carga!.find(l => c.materia.cuantos(l, S.SiO2) > 0)!;
  assert.equal(c.materia.cuantos(piedraB, S.SiO2) + c.materia.cuantos(piedraA, S.SiO2), s0);
  assert.equal(c.materia.calor(carneA) + c.materia.calor(piedraB) + c.materia.calor(piedraA), calor0);
  assert.deepEqual(conservacion(c).hallado, antes.hallado);
  cuadra(c);

  mundo.tick += ENFRIAMIENTO_TRUEQUE + 1;
  assert.equal(hayTruequeMaterial(mundo, a, b), false);
  assert.equal(hayTruequeMaterial(mundo, b, a), false);
});

test('V36 trueque h=1: food ↔ tool cambia alimento por útil excedente de forma nueva, conserva forma y bloquea ping-pong', () => {
  const { mundo, c, a, b } = parejaH1();
  const S = sustanciasDe(c);
  const comidaA = anadirLote(c, a, [[S.proteina, 0.5]], 0, 310_000);
  const cuchilloB = anadirLote(c, b, [[S.SiO2, 0.35]], CUCHILLO, 120_000);
  const jarraB = anadirLote(c, b, [[S.SiO2, 0.35]], JARRA, 120_000);
  // A también lleva un hacha (útil distinto): tras recibir el cuchillo tendrá 2 útiles,
  // pero el gradiente de hambre impide que B le devuelva comida por el cuchillo o el hacha.
  anadirLote(c, a, [[S.SiO2, 0.35]], HACHA, 120_000);
  const antes = conservacion(c);

  assert.equal(hayTruequeMaterial(mundo, a, b), true);
  assert.equal(trocarMaterialMismoDueno(mundo, a, b), true);
  assert.ok(a.carga!.includes(cuchilloB), 'A recibió el cuchillo entero');
  assert.equal(c.materia.vista(cuchilloB).forma, CUCHILLO);
  assert.ok(b.carga!.includes(jarraB) && b.carga!.includes(comidaA));
  assert.deepEqual(conservacion(c).hallado, antes.hallado);
  cuadra(c);

  mundo.tick += ENFRIAMIENTO_TRUEQUE + 5;
  assert.equal(hayTruequeMaterial(mundo, a, b), false);
  assert.equal(hayTruequeMaterial(mundo, b, a), false, 'sin ping-pong en food ↔ tool');
});

test('V36 trueque h=1: lote mono-especie grande de carne (> 1 kg) se parte exactamente y mantiene marca en ambos', () => {
  const { mundo, c, a, b } = parejaH1();
  const S = sustanciasDe(c);
  const carneGrande = anadirLote(c, a, [[S.proteina, 2.2]], 0, 440_000);
  marcarCarne(a, carneGrande);
  anadirLote(c, b, [[S.madera, 8.0]], 0, 300_000);
  const protAntes = c.materia.cuantos(carneGrande, S.proteina);
  const medida = medidaPierna(c, { tipo: 'food', lote: carneGrande });
  assert.equal(medida.entero, false);
  assert.ok(medida.kg > 0.95 && medida.kg <= 1.01, `ración=${medida.kg} kg`);

  const antes = conservacion(c);
  assert.equal(trocarMaterialMismoDueno(mundo, a, b), true);
  const recibidaB = b.carga!.find(l => c.materia.cuantos(l, S.proteina) > 0)!;
  assert.ok(recibidaB !== undefined);
  assert.equal(c.materia.cuantos(carneGrande, S.proteina) + c.materia.cuantos(recibidaB, S.proteina), protAntes);
  assert.equal(esCarneACuestas(a, carneGrande), true, 'A conserva resto de carne marcado');
  assert.equal(esCarneACuestas(b, recibidaB), true, 'B recibe porción marcada como carne');
  assert.deepEqual(conservacion(c).hallado, antes.hallado);
  cuadra(c);
});

test('V36 trueque h=1: wood ↔ stone con umbral calibrado (1.0 u cada uno) intercambia 0.5 u sin ping-pong', () => {
  const { mundo, c, a, b } = parejaH1();
  const S = sustanciasDe(c);
  anadirLote(c, a, [[S.madera, KG_POR_UNIDAD_MATERIAL]]); // 1.0 u = 5 kg
  anadirLote(c, b, [[S.SiO2, KG_POR_UNIDAD_MATERIAL]]);   // 1.0 u = 5 kg
  const antes = conservacion(c);

  assert.equal(hayTruequeMaterial(mundo, a, b), true, '1.0 unidad ya permite trueque');
  assert.equal(cooperate(mundo, a, ev => addEvent(mundo, ev)), true);
  assert.equal(mundo.totals.trade, 1);
  assert.ok(Math.abs(a.materials.wood - 0.5) < 0.01 && Math.abs(a.materials.stone - 0.5) < 0.01, JSON.stringify(a.materials));
  assert.ok(Math.abs(b.materials.wood - 0.5) < 0.01 && Math.abs(b.materials.stone - 0.5) < 0.01, JSON.stringify(b.materials));
  assert.deepEqual(conservacion(c).hallado, antes.hallado);
  cuadra(c);

  mundo.tick += ENFRIAMIENTO_TRUEQUE + 2;
  assert.equal(hayTruequeMaterial(mundo, a, b), false, 'sin ping-pong tras media unidad');
  assert.equal(hayTruequeMaterial(mundo, b, a), false, 'sin ping-pong en sentido contrario');
  assert.equal(trocarMaterialMismoDueno(mundo, a, b), false);
  assert.equal(trocarMaterialMismoDueno(mundo, b, a), false);
});

test('V36 trueque h=1: carne compuesta > 2,5 kg (0,5 kg proteína + 2,6 kg agua) nunca separa especies gratis ni bloquea lotes menores', () => {
  const { mundo, c, a, b } = parejaH1();
  const S = sustanciasDe(c);
  const carneGrande = anadirLote(c, a, [[S.proteina, 0.5], [S.H2O, 2.6]], 0, 480_000);
  marcarCarne(a, carneGrande);
  anadirLote(c, b, [[S.madera, 8.0]], 0, 300_000);
  const prot0 = c.materia.cuantos(carneGrande, S.proteina);
  const agua0 = c.materia.cuantos(carneGrande, S.H2O);

  // Medida directa rechaza fraccionar un compuesto > 2,5 kg (cero deshidratación gratuita).
  assert.equal(medidaPierna(c, { tipo: 'food', lote: carneGrande }).kg, 0);
  const invSoloGrande = inventarioTrueque(c, a);
  assert.ok(invSoloGrande.comidaKg > 3.0, 'cuenta comidaKg real en carga');
  assert.equal(invSoloGrande.lotes.food.length, 0, 'el compuesto > 2,5 kg no entra en lotes.food');
  assert.equal(hayTruequeMaterial(mundo, a, b), false);
  assert.equal(trocarMaterialMismoDueno(mundo, a, b), false);
  assert.equal(c.materia.cuantos(carneGrande, S.proteina), prot0);
  assert.equal(c.materia.cuantos(carneGrande, S.H2O), agua0);
  assert.equal(esCarneACuestas(a, carneGrande), true);

  // Si A lleva además un lote menor entregable (<= 2,5 kg), el grande NO lo bloquea y queda intacto.
  const carneChica = anadirLote(c, a, [[S.proteina, 0.3], [S.CH2, 0.2], [S.H2O, 0.3]], 0, 210_000);
  marcarCarne(a, carneChica);
  const antes = conservacion(c);
  assert.equal(hayTruequeMaterial(mundo, a, b), true);
  assert.equal(trocarMaterialMismoDueno(mundo, a, b), true);
  assert.ok(b.carga!.includes(carneChica), 'se entregó el lote menor compuesto entero');
  assert.equal(esCarneACuestas(b, carneChica), true);
  assert.equal(esCarneACuestas(a, carneChica), false);
  assert.equal(c.materia.cuantos(carneGrande, S.proteina), prot0, 'el compuesto > 2,5 kg permanece intacto');
  assert.equal(c.materia.cuantos(carneGrande, S.H2O), agua0);
  assert.deepEqual(conservacion(c).hallado, antes.hallado);
  cuadra(c);
});

test('V36 trueque h=1: borde 1,4999 unidades de madera entrega media unidad y conserva >= 0,5 unidades sin ping-pong', () => {
  const { mundo, c, a, b } = parejaH1();
  const S = sustanciasDe(c);
  const masaBorde = 1.4999 * KG_POR_UNIDAD_MATERIAL; // 7.4995 kg (< 7.5 kg)
  const madA = anadirLote(c, a, [[S.madera, masaBorde]], 0, 320_000);
  const pieB = anadirLote(c, b, [[S.SiO2, masaBorde]], 0, 320_000);
  const mA = medidaPierna(c, { tipo: 'wood', lote: madA });
  const mB = medidaPierna(c, { tipo: 'stone', lote: pieB });
  assert.equal(mA.entero, false);
  assert.ok(Math.abs(mA.kg - 0.5 * KG_POR_UNIDAD_MATERIAL) < 0.01, `mA.kg=${mA.kg}`);
  assert.ok(Math.abs(mB.kg - 0.5 * KG_POR_UNIDAD_MATERIAL) < 0.01, `mB.kg=${mB.kg}`);

  const antes = conservacion(c);
  assert.equal(trocarMaterialMismoDueno(mundo, a, b), true);
  assert.ok(a.materials.wood >= 0.5 && Math.abs(a.materials.wood - 0.9999) < 0.01, JSON.stringify(a.materials));
  assert.ok(a.materials.stone >= 0.499 && Math.abs(a.materials.stone - 0.5) < 0.01, JSON.stringify(a.materials));
  assert.ok(b.materials.stone >= 0.5 && Math.abs(b.materials.stone - 0.9999) < 0.01, JSON.stringify(b.materials));
  assert.ok(b.materials.wood >= 0.499 && Math.abs(b.materials.wood - 0.5) < 0.01, JSON.stringify(b.materials));
  assert.deepEqual(conservacion(c).hallado, antes.hallado);
  cuadra(c);

  mundo.tick += ENFRIAMIENTO_TRUEQUE + 2;
  assert.equal(hayTruequeMaterial(mundo, a, b), false);
  assert.equal(hayTruequeMaterial(mundo, b, a), false);
});

// ── 3. Entre dueños (h=2): alcance 2.5, food ↔ wood/stone/tool, cause, marca de carne y anti-pingpong ────────────────

test('V36 trueque h=2: ALCANCE_TRUEQUE = 2.5, food ↔ wood con carne marcada a distancia 2.0, cause y anti-pingpong', async t => {
  assert.equal(ALCANCE_TRUEQUE, 2.5);
  const { motor, d, localA, a, b, deA, deB } = await escenaH2(t, (c, pA, pB) => {
    const S = sustanciasDe(c);
    fijarHambreFisica(c, pA, 0.10);
    fijarHambreFisica(c, pB, 0.50);
    const carne = anadirLote(c, pA, [[S.proteina, 0.4], [S.CH2, 0.25], [S.H2O, 0.5]], 0, 410_000);
    const madera = anadirLote(c, pB, [[S.madera, 8.0]], 0, 520_000);
    return { deA: carne, deB: madera };
  }, { posA: ORIGEN, posB: OTRO_MEDIO });

  assert.ok(localA);
  marcarCarne(localA, deA);
  const m = d.materia!, S = sustanciasDe(ctxMateriaDe(d.mundo));
  const p0 = m.cuantos(deA, S.proteina), g0 = m.cuantos(deA, S.CH2), w0 = m.cuantos(deA, S.H2O);
  const mad0 = m.cuantos(deB, S.madera);
  const calorA0 = m.calor(deA), calorB0 = m.calor(deB);

  const socios = sociosTrueque(d.mundo, localA, ALCANCE_TRUEQUE);
  assert.ok(socios.some(s => s.id === b.id), 'B a distancia 2.0 es visible dentro de ALCANCE_TRUEQUE=2.5');
  assert.equal(cooperationOpportunity(d.mundo, localA)?.truequeEntreDuenos, true);

  motor.paso([]);
  const corte = motor.instantanea();
  const finalA = corte.world.people.find(p => p.id === a.id)!;
  const finalB = corte.world.people.find(p => p.id === b.id)!;
  const recibidaA = finalA.carga!.find(l => m.cuantos(l, S.madera) > 0)!;
  const recibidaB = finalB.carga!.find(l => m.cuantos(l, S.proteina) > 0)!;

  assert.ok(recibidaA !== undefined && recibidaB !== undefined);
  assert.ok(!finalA.carga!.includes(deA), 'el lote de carne entero vaciado se liberó de A');
  assert.equal(esCarneACuestas(localA, deA), false, 'la marca de carne se limpió al liberar el origen');
  assert.equal(m.cuantos(recibidaB, S.proteina), p0);
  assert.equal(m.cuantos(recibidaB, S.CH2), g0);
  assert.equal(m.cuantos(recibidaB, S.H2O), w0);
  assert.equal(m.cuantos(deB, S.madera) + m.cuantos(recibidaA, S.madera), mad0);
  assert.equal(m.calor(recibidaB), calorA0);
  assert.equal(m.calor(deB) + m.calor(recibidaA), calorB0);
  assert.equal(corte.world.totals.trade, 1);
  assert.equal(corte.world.totals.cooperation, 1);

  const suceso = corte.world.events.find(e => e.kind === 'cooperation')!;
  assert.ok(suceso, 'hay evento de cooperación');
  assert.ok(suceso.cause.startsWith('Trueque físico entre dueños: '), `cause=${suceso.cause}`);
  assert.equal(decodificarEnVuelo(corte.materia!.enVuelo).length, 0);
  comprobarSaldoH2(d);

  // Anti-pingpong tras enfriamiento: avanzamos 32 ticks sin darles nuevos excedentes
  for (let i = 0; i < ENFRIAMIENTO_TRUEQUE + 2; i++) motor.paso([]);
  const trasEspera = motor.instantanea();
  assert.equal(trasEspera.world.totals.trade, 1, 'no hay trueque de vuelta tras ENFRIAMIENTO_TRUEQUE');
  assert.equal(decodificarEnVuelo(trasEspera.materia!.enVuelo).length, 0);
  comprobarSaldoH2(d);
});

test('V36 trueque h=2: food ↔ stone y food ↔ tool entre dueños conservan átomos, forma y calor', async t => {
  // 1) food ↔ stone
  {
    const { motor, d, a, b, deA, deB } = await escenaH2(t, (c, pA, pB) => {
      const S = sustanciasDe(c);
      fijarHambreFisica(c, pA, 0.12);
      fijarHambreFisica(c, pB, 0.48);
      const comida = anadirLote(c, pA, [[S.CH2, 0.7]], 0, 300_000);
      const piedra = anadirLote(c, pB, [[S.SiO2, 6.0]], 0, 350_000);
      return { deA: comida, deB: piedra };
    });
    const m = d.materia!, S = sustanciasDe(ctxMateriaDe(d.mundo));
    const ch20 = m.cuantos(deA, S.CH2), sio20 = m.cuantos(deB, S.SiO2);
    const calA = m.calor(deA), calB = m.calor(deB);
    motor.paso([]);
    const corte = motor.instantanea();
    const finalA = corte.world.people.find(p => p.id === a.id)!;
    const finalB = corte.world.people.find(p => p.id === b.id)!;
    const pA = finalA.carga!.find(l => m.cuantos(l, S.SiO2) > 0)!;
    const cB = finalB.carga!.find(l => m.cuantos(l, S.CH2) > 0)!;
    assert.equal(m.cuantos(cB, S.CH2), ch20);
    assert.equal(m.cuantos(deB, S.SiO2) + m.cuantos(pA, S.SiO2), sio20);
    assert.equal(m.calor(cB), calA);
    assert.equal(m.calor(deB) + m.calor(pA), calB);
    assert.equal(corte.world.totals.trade, 1);
    assert.ok(corte.world.events.find(e => e.kind === 'cooperation')!.cause.startsWith('Trueque físico entre dueños: '));
    comprobarSaldoH2(d);
  }
  // 2) food ↔ tool
  {
    const { motor, d, a, b, deA, deB } = await escenaH2(t, (c, pA, pB) => {
      const S = sustanciasDe(c);
      fijarHambreFisica(c, pA, 0.10);
      fijarHambreFisica(c, pB, 0.52);
      const comida = anadirLote(c, pA, [[S.proteina, 0.55]], 0, 290_000);
      const cuchillo = anadirLote(c, pB, [[S.SiO2, 0.35]], CUCHILLO, 140_000);
      anadirLote(c, pB, [[S.SiO2, 0.35]], JARRA, 140_000);
      return { deA: comida, deB: cuchillo };
    });
    const m = d.materia!, S = sustanciasDe(ctxMateriaDe(d.mundo));
    const prot0 = m.cuantos(deA, S.proteina), sio20 = m.cuantos(deB, S.SiO2);
    const calA = m.calor(deA), calB = m.calor(deB);
    motor.paso([]);
    const corte = motor.instantanea();
    const finalA = corte.world.people.find(p => p.id === a.id)!;
    const finalB = corte.world.people.find(p => p.id === b.id)!;
    const utilA = finalA.carga!.find(l => m.vista(l).forma === CUCHILLO)!;
    const comidaB = finalB.carga!.find(l => m.cuantos(l, S.proteina) > 0)!;
    assert.ok(utilA !== undefined && comidaB !== undefined);
    assert.equal(m.cuantos(utilA, S.SiO2), sio20);
    assert.equal(m.calor(utilA), calB);
    assert.equal(m.cuantos(comidaB, S.proteina), prot0);
    assert.equal(m.calor(comidaB), calA);
    assert.equal(corte.world.totals.trade, 1);
    comprobarSaldoH2(d);
  }
});

test('V36 trueque h=2: fuera de ALCANCE_TRUEQUE (distancia 3.0) no se ofrece ni se ejecuta', async t => {
  const { motor, d, localA, b } = await escenaH2(t, (c, pA, pB) => {
    const S = sustanciasDe(c);
    fijarHambreFisica(c, pA, 0.10);
    fijarHambreFisica(c, pB, 0.50);
    const comida = anadirLote(c, pA, [[S.CH2, 0.6]]);
    const madera = anadirLote(c, pB, [[S.madera, 8.0]]);
    return { deA: comida, deB: madera };
  }, { posA: ORIGEN, posB: OTRO_LEJOS });

  assert.ok(localA);
  assert.equal(sociosTrueque(d.mundo, localA, ALCANCE_TRUEQUE).some(s => s.id === b.id), false);
  motor.paso([]);
  const corte = motor.instantanea();
  assert.equal(corte.world.totals.trade ?? 0, 0);
  comprobarSaldoH2(d);
});

// ── 4. Resiliencia entre dueños (h=2): muerte de B en F5 y rechazo por carga/volumen ─────────────────────────────────

test('V36 trueque h=2 resiliencia: si B muere en F5, la carne de A vuelve íntegra al mismo lote con calor y marca', async t => {
  // B vive en dueño 0 (ORIGEN) y A en dueño 1 (OTRO_CERCA) para controlar a B localmente antes de F5.
  const { motor, d, localB, a, deA, params } = await escenaH2(t, (c, pA, pB) => {
    const S = sustanciasDe(c);
    fijarHambreFisica(c, pA, 0.10);
    fijarHambreFisica(c, pB, 0.50);
    const carne = anadirLote(c, pA, [[S.proteina, 0.45], [S.CH2, 0.20], [S.H2O, 0.35]], 0, 480_000);
    const madera = anadirLote(c, pB, [[S.madera, 8.0]], 0, 500_000);
    return { deA: carne, deB: madera };
  }, { posA: OTRO_CERCA, posB: ORIGEN });

  assert.ok(localB, 'B es local en dueño 0');
  const traits = demographicTraits(localB.genome, params.cuerpo);
  const edad = Math.ceil(traits.maximumAge * 3);
  localB.bornAt = d.tick - edad;
  localB.demography.age = edad;
  localB.demography.health = 1e-12;

  const m = d.materia!, S = sustanciasDe(ctxMateriaDe(d.mundo));
  const p0 = m.cuantos(deA, S.proteina), g0 = m.cuantos(deA, S.CH2), w0 = m.cuantos(deA, S.H2O), cal0 = m.calor(deA);
  let devoluciones = 0;
  const enviar = d.buzon.enviar.bind(d.buzon);
  d.buzon.enviar = (destino, i) => {
    if (i.tipo === TipoIntento.LiquidarTrueque && i.lote === deA && i.bytes === null) devoluciones++;
    enviar(destino, i);
  };

  motor.paso([]);
  const corte = motor.instantanea();
  assert.equal(corte.world.people.some(p => p.id === localB.id), false, 'B murió en F5');
  const finalA = corte.world.people.find(p => p.id === a.id)!;
  assert.ok(finalA.carga!.includes(deA), 'A recuperó su lote original');
  assert.equal(m.cuantos(deA, S.proteina), p0);
  assert.equal(m.cuantos(deA, S.CH2), g0);
  assert.equal(m.cuantos(deA, S.H2O), w0);
  assert.equal(m.calor(deA), cal0);
  assert.equal(devoluciones, 1);
  assert.equal(corte.world.totals.trade ?? 0, 0);
  assert.equal(decodificarEnVuelo(corte.materia!.enVuelo).length, 0);
  comprobarSaldoH2(d);
});

test('V36 trueque h=2 resiliencia: si B no cabe en masa/volumen, la comida de A vuelve íntegra sin perder un átomo', async t => {
  const { motor, d, localB, a, deA } = await escenaH2(t, (c, pA, pB) => {
    const S = sustanciasDe(c);
    fijarHambreFisica(c, pA, 0.10);
    fijarHambreFisica(c, pB, 0.50);
    const comida = anadirLote(c, pA, [[S.proteina, 0.5], [S.CH2, 0.5]], 0, 390_000);
    const cuchillo = anadirLote(c, pB, [[S.SiO2, 0.3]], CUCHILLO, 100_000);
    anadirLote(c, pB, [[S.SiO2, 0.3]], JARRA, 100_000);
    return { deA: comida, deB: cuchillo };
  }, { posA: OTRO_CERCA, posB: ORIGEN });

  assert.ok(localB);
  const c = ctxMateriaDe(d.mundo), m = c.materia, S = sustanciasDe(c);
  // Llenamos el volumen de B casi al tope justo antes del paso: B sale con 0.3 kg de sílice (~0.11 L) pero no le cabe 1 kg de comida (~1 L).
  const capL = CARGA_VOLUMEN * masaDe(c, localB.cuerpo!) / DENSIDAD_CUERPO;
  anadirLote(c, localB, [[S.H2O, Math.max(0.5, capL - 0.5)]], 0, 100_000);

  const p0 = m.cuantos(deA, S.proteina), g0 = m.cuantos(deA, S.CH2), cal0 = m.calor(deA);
  motor.paso([]);
  const corte = motor.instantanea();
  const finalA = corte.world.people.find(p => p.id === a.id)!;
  assert.ok(finalA.carga!.includes(deA));
  assert.equal(m.cuantos(deA, S.proteina), p0);
  assert.equal(m.cuantos(deA, S.CH2), g0);
  assert.equal(m.calor(deA), cal0);
  assert.equal(corte.world.totals.trade ?? 0, 0);
  assert.equal(decodificarEnVuelo(corte.materia!.enVuelo).length, 0);
  comprobarSaldoH2(d);
});

test('V36 trueque h=2 resiliencia: si A se sobrecarga antes de F6 tras rechazo de carne, queda a sus pies y se limpia marca', async t => {
  const { motor, d, localA, a, deA } = await escenaH2(t, (c, pA, pB) => {
    const S = sustanciasDe(c);
    fijarHambreFisica(c, pA, 0.10);
    fijarHambreFisica(c, pB, 0.50);
    const carne = anadirLote(c, pA, [[S.proteina, 0.5], [S.CH2, 0.4]], 0, 380_000);
    const madera = anadirLote(c, pB, [[S.madera, 8.0]], 0, 400_000);
    return { deA: carne, deB: madera };
  });

  assert.ok(localA);
  marcarCarne(localA, deA);
  const c = ctxMateriaDe(d.mundo), m = c.materia, S = sustanciasDe(c);
  const p0 = m.cuantos(deA, S.proteina), g0 = m.cuantos(deA, S.CH2), cal0 = m.calor(deA);
  // Inyectamos caducidad en el destinatario para forzar rechazo y llenamos a A antes de F6.
  const enviar = d.buzon.enviar.bind(d.buzon);
  d.buzon.enviar = (destino, i) => enviar(destino, i.tipo === TipoIntento.OfrecerTrueque
    ? { ...i, a: i.a + 2 ** 32 } : i);
  const vaciar = d.buzon.vaciar.bind(d.buzon);
  let inyectado = REF_NULA;
  d.buzon.vaciar = (cola, aplicar) => vaciar(cola, i => {
    if (cola === 'C' && i.tipo === TipoIntento.LiquidarTrueque && !i.bytes) {
      inyectado = anadirLote(c, localA, [[S.SiO2, 300]], 0, 100_000);
    }
    aplicar(i);
  });

  const celda = c.terreno.celda(localA.x, localA.y), antes = new Float64Array(16);
  const nAntes = m.lotes(celda, Rol.Objeto, antes);
  motor.paso([]);
  const corte = motor.instantanea();
  const finalA = corte.world.people.find(p => p.id === a.id)!;
  assert.ok(inyectado !== REF_NULA);
  assert.deepEqual(finalA.carga, [inyectado], 'el lote de carne vaciado se liberó al depositarse en el suelo');
  assert.equal(esCarneACuestas(localA, deA), false, 'sin marca muerta tras liberar el lote');
  const despues = new Float64Array(16), n = m.lotes(celda, Rol.Objeto, despues);
  const suelto = despues.subarray(0, n).filter(lote => !antes.subarray(0, nAntes).includes(lote));
  assert.equal(suelto.length, 1);
  assert.equal(m.cuantos(suelto[0]!, S.proteina), p0);
  assert.equal(m.cuantos(suelto[0]!, S.CH2), g0);
  assert.equal(m.calor(suelto[0]!), cal0);
  assert.equal(corte.world.totals.trade ?? 0, 0);
  assert.equal(decodificarEnVuelo(corte.materia!.enVuelo).length, 0);
  comprobarSaldoH2(d);
});

test('V36 trueque h=2 resiliencia: si A muere en F5 tras ofrecer carne, B la recibe íntegra y el contravalor cae en la celda de A', async t => {
  const { motor, d, localA, a, b, deA, deB, params } = await escenaH2(t, (c, pA, pB) => {
    const S = sustanciasDe(c);
    fijarHambreFisica(c, pA, 0.10);
    fijarHambreFisica(c, pB, 0.50);
    const carne = anadirLote(c, pA, [[S.proteina, 0.45], [S.CH2, 0.25], [S.H2O, 0.40]], 0, 460_000);
    const madera = anadirLote(c, pB, [[S.madera, 8.0]], 0, 510_000);
    return { deA: carne, deB: madera };
  });

  assert.ok(localA, 'A es local en dueño 0');
  marcarCarne(localA, deA);
  const traits = demographicTraits(localA.genome, params.cuerpo);
  const edad = Math.ceil(traits.maximumAge * 3);
  localA.bornAt = d.tick - edad;
  localA.demography.age = edad;
  localA.demography.health = 1e-12;

  const c = ctxMateriaDe(d.mundo), m = c.materia, S = sustanciasDe(c);
  const { suelo } = lotesDeCelda(c, c.terreno.celda(localA.x, localA.y), { suelo: -1, agua: -1, vida: -1, aire: -1 });
  const p0 = m.cuantos(deA, S.proteina), g0 = m.cuantos(deA, S.CH2), w0 = m.cuantos(deA, S.H2O), calA0 = m.calor(deA);
  const mad0 = m.cuantos(deB, S.madera), calB0 = m.calor(deB), sueloMad0 = m.cuantos(suelo, S.madera);
  const garantiasSuelo: Float64Array[] = [];
  const abonar = m.abonar.bind(m);
  m.abonar = (lote, garantia, libro) => {
    if (lote === suelo) garantiasSuelo.push(garantia.slice());
    abonar(lote, garantia, libro);
  };
  const depositados0 = d.balanceBuzones()!.depositados;

  motor.paso([]);
  const corte = motor.instantanea();
  assert.equal(corte.world.people.some(p => p.id === a.id), false, 'A murió en F5');
  assert.ok(corte.world.events.some(e => e.kind === 'death' && e.actors.includes(a.id)));
  const finalB = corte.world.people.find(p => p.id === b.id)!;
  const carneB = finalB.carga!.find(l => m.cuantos(l, S.proteina) > 0)!;
  assert.ok(carneB !== undefined, 'B recibió la carne ofrecida');
  assert.equal(m.cuantos(carneB, S.proteina), p0);
  assert.equal(m.cuantos(carneB, S.CH2), g0);
  assert.equal(m.cuantos(carneB, S.H2O), w0);
  assert.equal(m.calor(carneB), calA0);
  assert.equal(corte.world.totals.trade, 1);
  assert.equal(d.balanceBuzones()!.depositados - depositados0, 1);
  const madEnviada = mad0 - m.cuantos(deB, S.madera);
  assert.ok(madEnviada > 0);
  assert.equal(m.cuantos(suelo, S.madera) - sueloMad0, madEnviada);
  assert.deepEqual(garantiasSuelo, [Float64Array.of(S.madera, madEnviada, 0, calB0 - m.calor(deB))]);
  assert.equal(decodificarEnVuelo(corte.materia!.enVuelo).length, 0);
  comprobarSaldoH2(d);
});

// ── 5. Simulación corta real (h=1 y h=2): 0 violaciones duras y trueques reales en ejecución ─────────────────────────

test('V36 simulación real corta en h=1 y h=2: 0 violaciones duras y trueques físicos ejecutados', { timeout: 420_000 }, async t => {
  async function correr(hilos: 1 | 2, ticks: number) {
    const params = parseParams({ v23: escalon('duenos'), motor: { hilos, gpu: [] } });
    const mundo = createWorld(SEMILLA, params);
    const inicial = crearMotor(mundo, unSoloDueno(SEMILLA));
    inicial.cargar({ world: mundo, materia: null }, 0);
    // Sembramos un excedente inicial natural en vecinos (comida en unos, madera/piedra en otros) para activar comercio real en ventana corta.
    const c = ctxMateriaDe(mundo), S = sustanciasDe(c);
    const vecinos = mundo.people.filter(p => p.role === 'neighbor');
    for (let i = 0; i < vecinos.length; i++) {
      const p = vecinos[i]!;
      if (i % 2 === 0) anadirLote(c, p, [[S.CH2, 0.7], [S.proteina, 0.3]], 0, 200_000);
      else anadirLote(c, p, [[i % 4 === 1 ? S.madera : S.SiO2, 6.0]], 0, 200_000);
    }
    const semilla = inicial.instantanea();
    const corteInicial = { ...semilla, world: structuredClone(semilla.world) };
    setParams(corteInicial.world, params);
    await inicial.cerrar();

    const motor = crearMotor(corteInicial.world, { ...unSoloDueno(SEMILLA), hilos, verificar: false });
    t.after(() => motor.cerrar());
    motor.cargar(corteInicial, 0);
    const d = duenoSi(corteInicial.world)!;
    const ids = ['motor-conservacion', 'motor-garantias', 'motor-buzones', 'motor.terreno', 'motor-nacimientos', 'motor-referencias'];
    for (let i = 0; i < ticks; i++) {
      motor.paso([]);
      if ((i + 1) % TICKS_PER_DAY === 0) {
        const saldoDia = d.balanceMateria();
        assert.deepEqual(saldoDia.hallado, saldoDia.esperado, `h=${hilos} día ${(i + 1) / TICKS_PER_DAY}: balance exacto`);
      }
    }
    const corte = motor.instantanea();
    assert.doesNotThrow(() => assertWorld(corte.world));
    const saldo = d.balanceMateria();
    assert.deepEqual(saldo.hallado, saldo.esperado, `h=${hilos}: conservación exacta tras ${ticks} ticks`);
    const buzones = d.balanceBuzones()!;
    assert.equal(buzones.enviados, buzones.aplicados + buzones.devueltos + buzones.depositados + buzones.reenviados + buzones.pendientes);
    assert.ok(buzones.edadMaxGarantia <= 2);
    const violaciones = comprobarInvariantes(corte.world, { ids });
    assert.deepEqual(violaciones, [], `h=${hilos}: cero violaciones duras`);
    return {
      hilos, ticks, trade: corte.world.totals.trade ?? 0,
      cooperaciones: corte.world.totals.cooperation ?? 0,
      poblacion: corte.world.people.length,
    };
  }

  // 2 días reales (4800 ticks) en h=1 y 2 días reales (4800 ticks) en h=2
  const r1 = await correr(1, 2 * TICKS_PER_DAY);
  const r2 = await correr(2, 2 * TICKS_PER_DAY);
  t.diagnostic(JSON.stringify({ r1, r2 }));
  assert.ok(r1.trade > 0, `h=1 ejecutó trueques reales (${r1.trade})`);
  assert.ok(r2.trade > 0, `h=2 ejecutó trueques reales (${r2.trade})`);
});
