/**
 * Materia y química: formas, termodinámica, fractura, flujo, libro, arena y V20.
 * Todo es determinista (semilla fija, un paso h = 1, sin Math.random).
 */
import assert from 'node:assert/strict';
import test, { describe } from 'node:test';
import {
  ELEMENTS, emptyVector, evaluateMaterialProperties, vectorMass,
  type ChemicalFormulaView, type CompoundLot, type ElementVector, type ThermalPhase,
} from '../src/shared/chemistry.js';
import type { StructureView } from '../src/shared/life.js';
import {
  ATOMOS_POR_UNIDAD, ClaseSustancia, TIPOS, codigoForma, formaDeCodigo, huecoDeCodigo,
  type Forma, type Propiedades,
} from '../src/shared/materia.js';
import {
  CAPACIDAD_ATOMO, E_HID_IONICO, ELEMENTOS, EPSILON_G, EPS_TENACIDAD, FRACTURA, NE, S_GAS,
} from '../src/shared/naturaleza.js';
import { areaPortantePorForma } from '../src/shared/obra-material.js';
import {
  FORMULA_PRUNE_TARGET, FORMULA_PRUNE_TRIGGER, MAX_FORMULAS, PROJECTED_FORMULAS, WASH_WATER,
  applyChemOperator, defaultChemistryState, pruneFormulaCatalog,
} from '../src/world/chemistry.js';
import { desbordeDeEspecies, ranurasDesborde } from '../src/world/materia/arena.js';
import { fluir, fluirCalor } from '../src/world/materia/fluir.js';
import {
  balanceDoble, balancePares, comprobarConservacion, plegarLibros, prepararAsiento, prepararAsientoDoble,
  sumarEnVuelo,
} from '../src/world/materia/libro.js';
import {
  AREA_OBRA_M2, COBERTURA_COBIJO, T_HOGAR_K, areaPortante, estadoObra, faseObraDe, prestacionesDePiezas,
  type EstadoObra,
} from '../src/world/materia/piezas.js';
import {
  ContextoSolver, atomosDeEnlaces, claveEnlaces, compararEnlaces, construirSustancia, dGA, energiaRed,
  energiaSustancia, esEnlaceCanonico, esGasA, familiaCatalitica, favorableA, grafoElementosConexo,
  indiceTipoEnlace, normalizarEnlaces, productos, productosCon, propiedadesSustancia, realizable,
  type ResultadoProductos,
} from '../src/world/materia/quimica.js';
import { desprender, puedeQuemar, quemar, reparto, romper } from '../src/world/materia/romper.js';
import {
  ENERGIA, NIVELES_T, Parte, Rol, T_NIVEL_MAX, T_NIVEL_MIN, libroVacio, nivelDeLote, nivelDeT, tDeNivel,
  tFronteraNivel,
  type Libro, type LoteRef, type Sustancia, type VistaLote,
} from '../src/world/materia/tipos.js';
import { DATO_GOLPEAR, genDe, slotDe } from '../src/world/motor/contratos.js';
import { azarSembrado, materiaReal, type Contenido, type MateriaReal } from './lib/materia-real.js';

const SEMILLA = 20261216;
/** Un paso de integración (h = 1). */
const PASO = 1;
const OPERACIONES = 500;
const TOPE_VIVOS = 18;

const PROP: Propiedades = {
  r: 0, dMedia: 1, tFusion: 0, tEbullicion: 1, qOxidacion: 0,
  dureza: 0, tenacidad: 0, flexibilidad: 0, polaridad: 0, densidad: 1, color: 0,
};

function tipo(e: number, f: number, k: 1 | 2 | 3 = 1): number {
  const t = indiceTipoEnlace(e, f, k);
  assert.ok(t >= 0, `enlace ${e}-${f} orden ${k}`);
  return t;
}

function enlaces(pares: readonly (readonly [number, number])[]): Uint16Array {
  const out = new Uint16Array(pares.length * 2);
  for (let i = 0; i < pares.length; i++) {
    const par = pares[i]!;
    out[i * 2] = par[0];
    out[i * 2 + 1] = par[1];
  }
  return out;
}

function cerosBig(): bigint[] {
  return Array.from({ length: NE + 1 }, () => 0n);
}

function falsa(id: number, atomos: readonly number[], energia: number): Sustancia {
  return {
    id, clase: ClaseSustancia.Molecula, enlaces: new Uint16Array(),
    atomos: Uint8Array.from(atomos), masa: 1, energia, prop: PROP,
  };
}

function golpeDe(trabajo: number, filo: number, tenacidad: number, esbeltez: number, dureza: number): Float64Array {
  const g = new Float64Array(5);
  g[DATO_GOLPEAR.trabajo] = trabajo;
  g[DATO_GOLPEAR.filo] = filo;
  g[DATO_GOLPEAR.tenacidad] = tenacidad;
  g[DATO_GOLPEAR.esbeltez] = esbeltez;
  g[DATO_GOLPEAR.dureza] = dureza;
  return g;
}

function vistaDe(sobre: Pick<VistaLote, 'forma' | 'masa' | 'fase' | 'dureza' | 'tenacidad'> & Partial<VistaLote>): VistaLote {
  return {
    T: 300, sellado: 0, aislamiento: 0, energia: 0, digerible: 0, agua: 0, color: 0, principal: 1,
    ...sobre,
  };
}

function obraBase(sobre: Partial<EstadoObra> = {}): EstadoObra {
  return { piezas: [], pendiente: null, agua: -1, comida: -1, terminada: false, ...sobre };
}

function estructura(obra: EstadoObra | undefined, cells?: { x: number; y: number }[]): StructureView {
  const s = {
    id: 's', x: 0, y: 0, blueprintId: 'b', name: 'n', components: ['frame' as const],
    condition: 1, water: 0, food: 0, uses: 0, builtAt: 0, builderId: null,
    ...(cells ? { cells } : {}),
  };
  if (obra) (s as StructureView & { obraMaterial: EstadoObra }).obraMaterial = obra;
  return s as StructureView;
}

function vectorLote(m: MateriaReal, l: LoteRef): bigint[] {
  const v = Array.from({ length: NE }, () => 0n);
  let ids = new Uint32Array(16);
  let qs = new Float64Array(16);
  let n = m.arena.especies(l, ids, qs);
  if (n > ids.length) {
    ids = new Uint32Array(n);
    qs = new Float64Array(n);
    n = m.arena.especies(l, ids, qs);
  }
  for (let i = 0; i < n; i++) {
    const s = m.quimica.sustancia(ids[i]!);
    const q = BigInt(qs[i]!);
    for (let e = 0; e < NE; e++) v[e] += q * BigInt(s.atomos[e]!);
  }
  return v;
}

function sumaBig(a: readonly bigint[], b: readonly bigint[]): bigint[] {
  return a.map((v, i) => v + b[i]!);
}

function gasesDe(
  r: { entradas: readonly { id: number; nu: number }[]; salidas: readonly { id: number; nu: number }[] },
  T: number,
  buscar: (id: number) => Pick<Sustancia, 'clase' | 'prop'>,
): number {
  let gases = 0;
  for (const t of r.salidas) if (esGasA(buscar(t.id), T)) gases += t.nu;
  for (const t of r.entradas) if (esGasA(buscar(t.id), T)) gases -= t.nu;
  return gases;
}

function atomosLado(lados: readonly { s: Sustancia; nu: number }[]): number[] {
  const v = Array.from({ length: NE }, () => 0);
  for (const { s, nu } of lados) for (let e = 0; e < NE; e++) v[e] += nu * s.atomos[e]!;
  return v;
}

function copiaVector(v: ElementVector): ElementVector {
  return { C: v.C, Si: v.Si, Ca: v.Ca, Fe: v.Fe, S: v.S, H: v.H };
}

function loteQuimico(id: string, composition: ElementVector, phase: ThermalPhase = 'raw'): CompoundLot {
  return {
    id, formulaId: 'x', composition, phase, mass: vectorMass(composition),
    properties: evaluateMaterialProperties(composition, phase),
  };
}

/** La suma de producto + subproducto + H evaporado cuadra con la entrada (1 ulp de margen en los coeficientes 0.65/0.40). */
function conservaSeis(
  entradas: readonly ElementVector[],
  r: { product: CompoundLot; byproduct?: ElementVector; evaporatedH: number },
): void {
  for (const e of ELEMENTS) {
    let inn = 0;
    for (const v of entradas) inn += v[e];
    const out = r.product.composition[e] + (r.byproduct?.[e] ?? 0) + (e === 'H' ? r.evaporatedH : 0);
    if (out !== inn) assert.ok(Math.abs(out - inn) <= 1e-9, `${e}: ${inn} frente a ${out}`);
    assert.ok((r.byproduct?.[e] ?? 0) >= 0);
  }
  assert.ok(r.evaporatedH >= 0);
  assert.equal(r.product.mass, vectorMass(r.product.composition));
}

function formulaSintetica(i: number, phase: ThermalPhase, propiedades: ChemicalFormulaView['properties']): ChemicalFormulaView {
  return {
    id: `F${i}`,
    signature: `${phase}:X${i}`,
    name: `f${i}`,
    composition: emptyVector(),
    phase,
    temperatureTier: 0,
    operator: 'grind',
    discoveredAt: i,
    discovererId: null,
    uses: 1,
    properties: propiedades,
  };
}

describe('materia y química', { concurrency: false }, () => {
  test('codigoForma ida y vuelta en los bordes', () => {
    for (let campo = 0; campo < 5; campo++) {
      for (let q = 0; q < 64; q++) {
        const codigo = q * 64 ** campo;
        assert.equal(codigoForma(formaDeCodigo(codigo)), codigo);
        if (campo === 3) assert.equal(huecoDeCodigo(codigo), q / 63);
      }
    }
    const lleno = 64 ** 5 - 1;
    assert.equal(codigoForma(formaDeCodigo(0)), 0);
    assert.equal(codigoForma(formaDeCodigo(1)), 1);
    assert.equal(codigoForma(formaDeCodigo(lleno)), lleno);
    assert.equal(codigoForma(formaDeCodigo(64 ** 5)), 0);
    const enorme: Forma = { largo: 1e9, ancho: 1e9, grueso: 1e9, hueco: 2, filo: 2 };
    assert.equal(codigoForma(enorme), lleno);
    const soloLargo = codigoForma({ largo: Number.POSITIVE_INFINITY, ancho: 0, grueso: 0, hueco: 0, filo: 0 });
    assert.equal(soloLargo, 63);
    assert.equal(codigoForma(formaDeCodigo(soloLargo)), soloLargo);
    assert.equal(codigoForma({ largo: -1, ancho: 0, grueso: -5, hueco: -0.2, filo: 0 }), 0);
    const medio = codigoForma({ largo: 0, ancho: 0, grueso: 0, hueco: 0.5, filo: 0 });
    assert.equal(medio, Math.round(0.5 * 63) * 64 ** 3);
    assert.equal(codigoForma(formaDeCodigo(medio)), medio);
    assert.equal(huecoDeCodigo(medio), formaDeCodigo(medio).hueco);
    const negativo = formaDeCodigo(-1);
    const largoNeg = 0.001 * 2 ** ((-1 - 1) / 3);
    assert.equal(negativo.largo, largoNeg);
    assert.equal(negativo.ancho, largoNeg);
    assert.equal(negativo.grueso, largoNeg);
    assert.equal(negativo.hueco, -1 / 63);
    assert.equal(negativo.filo, -1 / 63);
    assert.equal(huecoDeCodigo(-1), -1 / 63);
    assert.ok(Number.isNaN(formaDeCodigo(Number.NaN).largo));
    assert.ok(Number.isNaN(huecoDeCodigo(Number.NaN)));
    assert.ok(Number.isNaN(formaDeCodigo(Number.POSITIVE_INFINITY).largo));
    assert.ok(Number.isNaN(formaDeCodigo(Number.POSITIVE_INFINITY).hueco));
  });

  test('niveles de temperatura monótonos y acotados', () => {
    assert.equal(tFronteraNivel(0), T_NIVEL_MIN);
    assert.equal(tFronteraNivel(NIVELES_T), T_NIVEL_MAX);
    for (let nivel = 0; nivel < NIVELES_T; nivel++) {
      const bajo = tFronteraNivel(nivel);
      const alto = tFronteraNivel(nivel + 1);
      assert.ok(bajo < alto);
      assert.equal(nivelDeT(bajo), nivel);
      const centro = tDeNivel(nivel);
      assert.ok(centro > bajo && centro < alto);
      assert.equal(nivelDeT(centro), nivel);
    }
    assert.equal(nivelDeT(T_NIVEL_MAX), NIVELES_T - 1);
    assert.equal(nivelDeT(T_NIVEL_MAX + 0.1), NIVELES_T - 1);
    assert.equal(nivelDeT(1e9), NIVELES_T - 1);
    assert.equal(nivelDeT(Number.POSITIVE_INFINITY), NIVELES_T - 1);
    assert.equal(nivelDeT(0), 0);
    assert.equal(nivelDeT(-10), 0);
    assert.equal(nivelDeT(Number.NaN), 0);
    assert.equal(nivelDeT(T_NIVEL_MIN - 1), 0);
    assert.equal(nivelDeT(T_NIVEL_MIN), 0);
    assert.equal(nivelDeT(295), 2);
    assert.equal(nivelDeT(310), 2);
    assert.equal(nivelDeLote(310, [1, 1, 1, 1]), 2);
    assert.equal(nivelDeT(400), 4);
    let previo = nivelDeT(0);
    for (let t = 0; t <= 4000; t++) {
      const n = nivelDeT(t);
      assert.ok(n === previo || n === previo + 1);
      assert.ok(n >= 0 && n < NIVELES_T);
      previo = n;
    }
  });

  test('enlaces canónicos, valencia y energía de red', () => {
    const hh = tipo(0, 0);
    const ho = tipo(0, 3);
    const oo = tipo(3, 3, 2);
    const hc = tipo(0, 1);
    const co = tipo(1, 3, 2);
    const cc = tipo(1, 1, 2);
    const osi = tipo(3, 5);
    const oca = tipo(3, 6);
    const cn = tipo(1, 2);
    const csimple = tipo(1, 1);
    assert.equal(familiaCatalitica(tipo(1, 3)), 0);
    assert.equal(familiaCatalitica(cn), 1);
    assert.equal(familiaCatalitica(csimple), 2);
    assert.equal(familiaCatalitica(hc), 2);
    assert.equal(familiaCatalitica(hh), 3);
    assert.equal(familiaCatalitica(oo), -1);
    const aguaE = enlaces([[ho, 2]]);
    const permutada = normalizarEnlaces(enlaces([[ho, 1], [ho, 1]]));
    const reorden = normalizarEnlaces(new Uint16Array([oca, 2, ho, 2]));
    const reorden2 = normalizarEnlaces(new Uint16Array([ho, 2, oca, 2]));
    assert.equal(compararEnlaces(permutada, aguaE), 0);
    assert.equal(compararEnlaces(reorden, reorden2), 0);
    assert.equal(claveEnlaces(reorden), claveEnlaces(reorden2));
    assert.equal(esEnlaceCanonico(reorden), true);
    assert.equal(esEnlaceCanonico(new Uint16Array()), false);
    assert.equal(esEnlaceCanonico(new Uint16Array([ho])), false);
    assert.equal(esEnlaceCanonico(new Uint16Array([ho, 0])), false);
    const cruzados = ho < oca ? new Uint16Array([oca, 1, ho, 1]) : new Uint16Array([ho, 1, oca, 1]);
    assert.equal(esEnlaceCanonico(cruzados), false);
    assert.equal(claveEnlaces(aguaE), `${ho}:2`);
    assert.equal(compararEnlaces(aguaE, reorden), -compararEnlaces(reorden, aguaE));
    assert.deepEqual(Array.from(atomosDeEnlaces(permutada)!), Array.from(atomosDeEnlaces(aguaE)!));
    assert.equal(atomosDeEnlaces(new Uint16Array()), null);
    assert.equal(atomosDeEnlaces(new Uint16Array([ho])), null);
    assert.equal(atomosDeEnlaces(enlaces([[ho, 1]])), null);
    assert.ok(10 > ATOMOS_POR_UNIDAD);
    assert.equal(atomosDeEnlaces(enlaces([[hh, 5]])), null);
    assert.throws(() => normalizarEnlaces(new Uint16Array([hh, 1, 0])), /impar/);
    assert.throws(() => normalizarEnlaces(new Uint16Array([65535, 1])), /fuera de rango/);
    const h2 = construirSustancia(1, enlaces([[hh, 1]]));
    const o2 = construirSustancia(2, enlaces([[oo, 1]]));
    const agua = construirSustancia(3, aguaE);
    const ch4 = construirSustancia(4, enlaces([[hc, 4]]));
    const sio2 = construirSustancia(5, enlaces([[osi, 4]]));
    const caoE = enlaces([[oca, 2]]);
    const cao = construirSustancia(6, caoE);
    const caoh = construirSustancia(7, reorden);
    assert.deepEqual(Array.from(h2.atomos), [2, 0, 0, 0, 0, 0, 0, 0]);
    assert.deepEqual(Array.from(agua.atomos), [2, 0, 0, 1, 0, 0, 0, 0]);
    assert.deepEqual(Array.from(ch4.atomos), [4, 1, 0, 0, 0, 0, 0, 0]);
    assert.equal(sio2.atomos[5], 1);
    assert.equal(sio2.atomos[3], 2);
    assert.equal(cao.atomos[6], 1);
    assert.equal(cao.atomos[3], 1);
    assert.equal(caoh.atomos[0], 2);
    assert.equal(caoh.atomos[3], 2);
    assert.equal(caoh.atomos[6], 1);
    assert.equal(grafoElementosConexo(h2.enlaces, h2.atomos), true);
    assert.equal(grafoElementosConexo(agua.enlaces, agua.atomos), true);
    assert.equal(realizable(h2.enlaces), true);
    assert.equal(realizable(o2.enlaces), true);
    assert.equal(realizable(agua.enlaces), true);
    assert.equal(realizable(ch4.enlaces), true);
    assert.equal(realizable(sio2.enlaces), false);
    assert.equal(realizable(caoE), false);
    assert.equal(h2.clase, ClaseSustancia.Molecula);
    assert.equal(sio2.clase, ClaseSustancia.Unidad);
    assert.equal(cao.clase, ClaseSustancia.Unidad);
    assert.equal(energiaRed(h2.enlaces), 0);
    assert.equal(energiaRed(caoE), 0);
    assert.equal(cao.energia, -1304);
    assert.equal(energiaRed(caoh.enlaces), 100);
    assert.equal(energiaRed(caoh.enlaces), 2 * E_HID_IONICO);
    const doble = new Uint16Array(caoh.enlaces.length);
    for (let i = 0; i < caoh.enlaces.length; i += 2) {
      doble[i] = caoh.enlaces[i]!;
      doble[i + 1] = caoh.enlaces[i + 1]! * 2;
    }
    assert.equal(energiaRed(doble), 200);
    assert.equal(h2.energia, -TIPOS[hh]!.d);
    assert.equal(h2.energia, energiaSustancia(h2.enlaces, ClaseSustancia.Molecula));
    assert.equal(caoh.clase, ClaseSustancia.Unidad);
    assert.equal(caoh.energia, energiaSustancia(caoh.enlaces, ClaseSustancia.Unidad));
    assert.equal(
      energiaSustancia(caoh.enlaces, ClaseSustancia.Molecula),
      energiaSustancia(caoh.enlaces, ClaseSustancia.Unidad) + energiaRed(caoh.enlaces),
    );
    const prop = propiedadesSustancia(agua.enlaces, agua.atomos, agua.clase, agua.energia);
    assert.equal(prop.tEbullicion, agua.prop.tEbullicion);
    assert.equal(prop.dureza, 0);
    assert.equal(h2.prop.dureza, 0);
    assert.ok(prop.tFusion < prop.tEbullicion);
    assert.ok(sio2.prop.dureza >= 0 && sio2.prop.dureza <= 1);
    assert.ok(sio2.prop.tEbullicion >= T_NIVEL_MAX * 2);
    assert.equal(esGasA(sio2, 1e6), false);
    assert.equal(esGasA(sio2, 1e7), false);
    assert.equal(esGasA(agua, agua.prop.tEbullicion), false);
    assert.equal(esGasA(agua, agua.prop.tEbullicion + 1e-6), true);
    assert.equal(esGasA(agua, 295), false);
    assert.equal(esGasA(agua, 450), true);
    assert.ok(agua.prop.tFusion < 295 && 295 < agua.prop.tEbullicion);
    assert.equal(esGasA(h2, 295), true);
    assert.equal(esGasA(o2, 295), true);
    assert.equal(esGasA(ch4, 295), true);
    const G = (s: Sustancia, T: number) => s.energia - (esGasA(s, T) ? T * S_GAS : 0);
    assert.equal(G(agua, 295), agua.energia);
    assert.equal(G(agua, 450), agua.energia - 450 * S_GAS);
    assert.equal(G(h2, 295), h2.energia - 295 * S_GAS);
    assert.equal(G(sio2, 1e6), sio2.energia);
    const disco = normalizarEnlaces(enlaces([[cc, 3], [oo, 1]]));
    const atomosDisco = atomosDeEnlaces(disco);
    assert.ok(atomosDisco);
    assert.equal(grafoElementosConexo(disco, atomosDisco), false);
    assert.equal(realizable(disco), false);
    assert.throws(() => construirSustancia(0, h2.enlaces), /SustanciaId/);
    assert.throws(() => construirSustancia(-1, h2.enlaces), /SustanciaId/);
    assert.throws(() => construirSustancia(1.5, h2.enlaces), /SustanciaId/);
    assert.throws(() => construirSustancia(8, enlaces([[ho, 1]])), /no saturados/);
    assert.throws(() => construirSustancia(9, disco), /disconexo/);
    assert.equal(co >= 0, true);
  });

  test('mínimo de G, cambio de fase y conservación en productos', () => {
    const ctx = new ContextoSolver();
    const h2 = construirSustancia(1, enlaces([[tipo(0, 0), 1]]));
    const o2 = construirSustancia(2, enlaces([[tipo(3, 3, 2), 1]]));
    const agua = construirSustancia(3, enlaces([[tipo(0, 3), 2]]));
    const ch4 = construirSustancia(4, enlaces([[tipo(0, 1), 4]]));
    const co2 = construirSustancia(5, enlaces([[tipo(1, 3, 2), 2]]));
    const nivel = nivelDeT(295);
    const r = productos(h2, o2, nivel, ctx);
    assert.ok(r);
    assert.equal(r.nu[0], 2);
    assert.equal(r.nu[1], 1);
    assert.equal(r.dH, -382);
    assert.equal(r.catalisis, 3);
    assert.equal(r.paresCatalisis, 1);
    assert.equal(r.productos.length, 1);
    assert.equal(compararEnlaces(r.productos[0]!.enlaces, agua.enlaces), 0);
    assert.equal(r.productos[0]!.nu, 2);
    const inv = productos(o2, h2, nivel, ctx);
    assert.ok(inv);
    assert.equal(inv.nu[0], 1);
    assert.equal(inv.nu[1], 2);
    assert.equal(inv.dH, r.dH);
    assert.equal(compararEnlaces(inv.productos[0]!.enlaces, agua.enlaces), 0);
    const caliente = productos(h2, o2, nivelDeT(450), ctx);
    assert.ok(caliente);
    assert.equal(caliente.nu[0], 2);
    assert.equal(caliente.nu[1], 1);
    assert.equal(caliente.dH, r.dH);
    const fijo = productosCon(h2, o2, 2, 1, nivel, ctx);
    assert.ok(fijo);
    assert.equal(fijo.dH, r.dH);
    assert.equal(fijo.nu[0], 2);
    assert.equal(fijo.nu[1], 1);
    const medir = (res: ResultadoProductos, a: Sustancia, b: Sustancia) => {
      const tabla = new Map<number, Sustancia>([[a.id, a], [b.id, b]]);
      const salidas = res.productos.map((p, i) => {
        const s = construirSustancia(100 + i, p.enlaces);
        tabla.set(s.id, s);
        return { id: s.id, nu: p.nu, s };
      });
      const entradas = [
        { id: a.id, nu: res.nu[0], s: a },
        { id: b.id, nu: res.nu[1], s: b },
      ];
      const ecuacion = { dH: res.dH, entradas, salidas };
      const buscar = (id: number) => {
        const s = tabla.get(id);
        if (!s) throw new Error(`falta ${id}`);
        return s;
      };
      assert.deepEqual(atomosLado(entradas), atomosLado(salidas));
      let eReac = 0;
      let eProd = 0;
      for (const lado of entradas) eReac += lado.nu * lado.s.energia;
      for (const lado of salidas) eProd += lado.nu * lado.s.energia;
      assert.equal(res.dH, eProd - eReac);
      for (const T of [295, 450, tDeNivel(nivel)]) {
        const gases = gasesDe(ecuacion, T, buscar);
        assert.equal(dGA(ecuacion, T, buscar), res.dH - T * S_GAS * gases);
      }
      assert.equal(favorableA(ecuacion, 295, buscar), true);
      assert.equal(favorableA(ecuacion, 450, buscar), true);
      assert.ok(dGA(ecuacion, tDeNivel(nivel), buscar) < -EPSILON_G);
      return { ecuacion, buscar };
    };
    const aguaMedida = medir(r, h2, o2);
    assert.equal(gasesDe(aguaMedida.ecuacion, 295, aguaMedida.buscar), -3);
    assert.equal(gasesDe(aguaMedida.ecuacion, 450, aguaMedida.buscar), -1);
    const combustion = productos(ch4, o2, nivelDeT(310), ctx);
    assert.ok(combustion);
    assert.equal(combustion.nu[0], 1);
    assert.equal(combustion.nu[1], 2);
    assert.equal(combustion.dH, -554);
    const nuDe = (esperado: Sustancia) => {
      const hit = combustion.productos.find((p) => compararEnlaces(p.enlaces, esperado.enlaces) === 0);
      assert.ok(hit);
      return hit.nu;
    };
    assert.equal(nuDe(co2), 1);
    assert.equal(nuDe(agua), 2);
    medir(combustion, ch4, o2);
    assert.throws(() => productos(h2, o2, NIVELES_T, ctx), RangeError);
    assert.throws(() => productos(h2, o2, -1, ctx), RangeError);
  });

  test('reparto, fractura y combustión conservan átomos', async () => {
    const igual = reparto(golpeDe(100, 0, 0, 0, 1), { dureza: 1, tenacidad: 0 });
    assert.equal(igual.blanco, 100 / EPS_TENACIDAD);
    assert.equal(igual.util, 100);
    const duro = reparto(golpeDe(100, 0, 0, 0, 2), { dureza: 1, tenacidad: 0 });
    assert.equal(duro.blanco, 100 / EPS_TENACIDAD);
    assert.equal(duro.util, 25);
    const blando = reparto(golpeDe(100, 0, 0, 0, 1), { dureza: 2, tenacidad: 0 });
    assert.equal(blando.blanco, 25 / EPS_TENACIDAD);
    assert.equal(blando.util, 100);
    const sinDureza = reparto(golpeDe(100, 0, 0, 0, 1), { dureza: 0, tenacidad: 0 });
    assert.equal(sinDureza.blanco, 100 / EPS_TENACIDAD);
    assert.equal(sinDureza.util, 0);
    const afilado = reparto(golpeDe(10, 1, 0.5, 2, 0.4), { dureza: 0.4, tenacidad: 0.5 });
    assert.equal(afilado.util, 20);
    assert.equal(afilado.blanco, 40 / (0.5 + EPS_TENACIDAD));
    const masDuro = reparto(golpeDe(10, 1, 0.5, 2, 0.8), { dureza: 0.4, tenacidad: 0.5 });
    assert.ok(masDuro.blanco >= afilado.blanco);
    assert.ok(masDuro.util <= afilado.util);

    const m = materiaReal({ capacidad: 64 });
    try {
      const blanco = m.lote({ SiO2: 10 }, 400);
      const fragmento = m.arena.nuevo(Rol.Objeto, -1, 0);
      const sust = m.quimica.sustancia(m.S.SiO2);
      const cuantos = m.arena.cuantos(blanco, m.S.SiO2);
      const cohesion = FRACTURA * cuantos * sust.prop.dMedia;
      const j = cohesion / 2;
      const f = Math.min(1, j / cohesion);
      const esperado = Math.floor(cuantos * f);
      const calor = m.arena.calor(blanco);
      const atomos = m.atomos(blanco);
      const saldo = m.arena.saldoPropio().slice();
      const antes = vectorLote(m, blanco);
      const movidos = desprender(m.arena, m.quimica, blanco, fragmento, j, () => 0);
      const atomosMovidos = movidos * (atomos / cuantos);
      const calorMovido = Number(BigInt(calor) * BigInt(atomosMovidos) / BigInt(atomos));
      assert.equal(movidos, esperado);
      assert.ok(movidos > 0 && movidos < cuantos);
      assert.equal(m.arena.cuantos(blanco, m.S.SiO2) + m.arena.cuantos(fragmento, m.S.SiO2), cuantos);
      assert.equal(m.arena.calor(fragmento), calorMovido);
      assert.equal(m.arena.calor(blanco) + m.arena.calor(fragmento), calor);
      assert.ok(m.arena.calor(blanco) >= 0 && m.arena.calor(fragmento) >= 0);
      assert.deepEqual(sumaBig(vectorLote(m, blanco), vectorLote(m, fragmento)), antes);
      assert.deepEqual(m.arena.saldoPropio(), saldo);

      const roca = m.lote({ SiO2: 8 }, 350);
      const pedazo = m.arena.nuevo(Rol.Objeto, -1, 0);
      const golpe = golpeDe(1e6, 0.5, 0.2, 2, 0.9);
      const vista = m.arena.vista(roca);
      const previsto = reparto(golpe, vista);
      const q0 = m.arena.cuantos(roca, m.S.SiO2);
      const cohesionRoca = FRACTURA * q0 * m.quimica.sustancia(m.S.SiO2).prop.dMedia;
      const fr = Math.min(1, previsto.blanco / cohesionRoca);
      const calorRoca = m.arena.calor(roca);
      const saldoRoca = m.arena.saldoPropio().slice();
      const atomosRoca = vectorLote(m, roca);
      const roto = romper(m.arena, m.quimica, roca, pedazo, golpe, () => 0);
      assert.equal(roto.cuantos, Math.floor(q0 * fr));
      assert.equal(roto.cuantos, 8);
      assert.equal(roto.desgaste, previsto.util);
      assert.ok(roto.desgaste >= 0);
      assert.equal(m.arena.cuantos(roca, m.S.SiO2) + m.arena.cuantos(pedazo, m.S.SiO2), q0);
      assert.equal(m.arena.calor(roca) + m.arena.calor(pedazo), calorRoca);
      assert.ok(m.arena.calor(roca) >= 0 && m.arena.calor(pedazo) >= 0);
      assert.deepEqual(sumaBig(vectorLote(m, roca), vectorLote(m, pedazo)), atomosRoca);
      assert.deepEqual(m.arena.saldoPropio(), saldoRoca);

      const hoguera = m.lote({ CH4: 20, O2: 40 }, 310);
      const calor0 = m.arena.calor(hoguera);
      const saldoFuego = m.arena.saldoPropio().slice();
      const atomosFuego = vectorLote(m, hoguera);
      assert.equal(puedeQuemar(m.arena, m.quimica, hoguera, m.S.O2), true);
      assert.equal(quemar(m.arena, m.quimica, hoguera, m.S.O2, 0), 0);
      assert.equal(quemar(m.arena, m.quimica, hoguera, m.S.O2, Number.NaN), 0);
      assert.equal(m.arena.calor(hoguera), calor0);
      const liberado = quemar(m.arena, m.quimica, hoguera, m.S.O2, 1000);
      assert.equal(liberado, 1108);
      assert.equal(m.arena.calor(hoguera) - calor0, liberado);
      assert.equal(m.arena.cuantos(hoguera, m.S.CH4), 18);
      assert.equal(m.arena.cuantos(hoguera, m.S.O2), 36);
      assert.equal(puedeQuemar(m.arena, m.quimica, hoguera, m.S.O2), true);
      assert.deepEqual(vectorLote(m, hoguera), atomosFuego);
      assert.deepEqual(m.arena.saldoPropio(), saldoFuego);
      const resto = quemar(m.arena, m.quimica, hoguera, m.S.O2, Number.MAX_SAFE_INTEGER);
      assert.ok(resto > 0);
      assert.equal(puedeQuemar(m.arena, m.quimica, hoguera, m.S.O2), false);
      assert.equal(m.arena.cuantos(hoguera, m.S.CH4), 0);
      assert.equal(m.arena.cuantos(hoguera, m.S.O2), 0);
      assert.deepEqual(vectorLote(m, hoguera), atomosFuego);
      assert.deepEqual(m.arena.saldoPropio(), saldoFuego);
      assert.ok(m.arena.calor(hoguera) >= 0);
      const inerte = m.lote({ SiO2: 4 }, 310);
      assert.equal(puedeQuemar(m.arena, m.quimica, inerte, m.S.O2), false);
      const mezcla = m.lote({ SiO2: 4, O2: 4 }, 310);
      assert.equal(puedeQuemar(m.arena, m.quimica, mezcla, m.S.O2), false);
    } finally {
      await m.cerrar();
    }
  });

  test('fluir y fluirCalor conservan sustancia y calor', async () => {
    const m = materiaReal({ capacidad: 32 });
    try {
      const origen = m.lote({ H2O: 100 }, 400);
      const destino = m.arena.nuevo(Rol.Objeto, -1, 0);
      const saldo = m.arena.saldoPropio().slice();
      const calor0 = m.arena.calor(origen);
      const ctx = m.ctx(SEMILLA);
      const movidos = fluir(ctx, origen, destino, m.S.H2O, 1e6, 10, 10, 0, PASO);
      assert.equal(movidos, 50);
      assert.equal(m.arena.cuantos(origen, m.S.H2O), 50);
      assert.equal(m.arena.cuantos(destino, m.S.H2O), 50);
      assert.equal(m.arena.calor(origen) + m.arena.calor(destino), calor0);
      assert.equal(m.arena.calor(origen), 1500);
      assert.equal(m.arena.calor(destino), 1500);
      assert.ok(m.arena.calor(origen) >= 0 && m.arena.calor(destino) >= 0);
      assert.deepEqual(m.arena.saldoPropio(), saldo);
      const cuantos = m.arena.cuantos(origen, m.S.H2O);
      assert.equal(fluir(ctx, origen, destino, m.S.H2O, 0, 10, 10, 0, PASO), 0);
      assert.equal(fluir(ctx, origen, destino, m.S.H2O, 1, 0, 10, 0, PASO), 0);
      assert.equal(fluir(ctx, origen, destino, m.S.H2O, -1, 10, 10, 0, PASO), 0);
      assert.equal(m.arena.cuantos(origen, m.S.H2O), cuantos);
      assert.deepEqual(m.arena.saldoPropio(), saldo);

      const caliente = m.lote({ H2O: 10 }, 400);
      const frio = m.lote({ H2O: 10 }, 200);
      const qa = m.arena.calor(caliente);
      const qb = m.arena.calor(frio);
      const diferencia = Math.abs(qa - qb);
      const pasado = fluirCalor(m.ctx(SEMILLA), caliente, frio, 1e6, PASO);
      assert.equal(pasado, 75);
      assert.equal(m.arena.calor(caliente), 225);
      assert.equal(m.arena.calor(frio), 225);
      assert.equal(m.arena.calor(caliente) + m.arena.calor(frio), qa + qb);
      assert.ok(Math.abs(m.arena.calor(caliente) - m.arena.calor(frio)) < diferencia);
      assert.ok(m.arena.calor(caliente) >= 0 && m.arena.calor(frio) >= 0);
      assert.deepEqual(m.arena.saldoPropio(), m.esperado());
      const quieto = m.arena.calor(caliente);
      assert.equal(fluirCalor(m.ctx(SEMILLA), caliente, frio, 0, PASO), 0);
      assert.equal(fluirCalor(m.ctx(SEMILLA), caliente, frio, -3, PASO), 0);
      assert.equal(m.arena.calor(caliente), quieto);
    } finally {
      await m.cerrar();
    }
  });

  test('piezas: estado, área portante y prestaciones', () => {
    assert.equal(estadoObra(estructura(undefined)), undefined);
    assert.equal(faseObraDe(estructura(undefined)), undefined);
    const vacia = obraBase();
    assert.equal(estadoObra(estructura(vacia)), vacia);
    const cells = [{ x: 0, y: 0 }, { x: 1, y: 0 }];
    const enCurso = faseObraDe(estructura(obraBase({ piezas: [{ x: 0, y: 0, lote: 1 }] }), cells));
    assert.ok(enCurso);
    assert.equal(enCurso.terminada, false);
    assert.deepEqual(enCurso.pendientes, [{ x: 1, y: 0 }]);
    assert.equal(enCurso.reparando, undefined);
    const reparacion = faseObraDe(estructura(obraBase({
      terminada: true,
      piezas: [{ x: 0, y: 0, lote: 1 }],
      pendiente: { x: 0, y: 0, lote: 2, proceso: null, trabajoJ: 4 },
    }), cells));
    assert.ok(reparacion);
    assert.deepEqual(reparacion.pendientes, [{ x: 1, y: 0 }]);
    assert.deepEqual(reparacion.reparando, { x: 0, y: 0 });
    const ruina = faseObraDe(estructura(obraBase({
      enRuinas: true,
      piezas: [{ x: 0, y: 0, lote: 1 }],
    }), cells));
    assert.equal(ruina?.enRuinas, true);
    assert.equal(ruina?.reparando, undefined);
    const ampliacion = faseObraDe(estructura(obraBase({
      terminada: true,
      ampliando: true,
      piezas: [{ x: 0, y: 0, lote: 1 }],
      pendiente: { x: 1, y: 0, lote: 3, proceso: null, trabajoJ: 1 },
    }), cells));
    assert.equal(ampliacion?.reparando, undefined);
    assert.deepEqual(ampliacion?.pendientes, [{ x: 1, y: 0 }]);

    const codigo = codigoForma({ largo: 2, ancho: 1, grueso: 0.2, hueco: 0.25, filo: 0 });
    const solida = vistaDe({
      forma: codigo, masa: 24, fase: 0, dureza: 0.8, tenacidad: 0.3, T: 400, sellado: 0.7, aislamiento: 0.2,
    });
    const area = areaPortante(solida);
    assert.equal(area, areaPortantePorForma(formaDeCodigo(codigo), solida.masa));
    assert.ok(area > 0);
    const liquida = vistaDe({ forma: codigo, masa: 5, fase: 1, dureza: 0.9, tenacidad: 0.9 });
    assert.equal(areaPortante(liquida), 0);
    assert.equal(areaPortante(vistaDe({ ...solida, fase: 2 })), 0);
    assert.equal(areaPortante(vistaDe({ ...solida, dureza: 0, tenacidad: 0 })), 0);
    const plana = codigoForma({ largo: 2, ancho: 1, grueso: 0, hueco: 0, filo: 0 });
    assert.equal(areaPortante(vistaDe({ ...solida, forma: plana })), 0);
    const servicio = prestacionesDePiezas([solida, liquida], 1);
    assert.equal(servicio.masa, solida.masa + liquida.masa);
    assert.equal(servicio.cobertura, Math.min(1, Math.min(area, Infinity) / (1 * AREA_OBRA_M2)));
    assert.ok(servicio.cobertura >= COBERTURA_COBIJO);
    assert.equal(servicio.sellado, solida.sellado);
    assert.equal(servicio.cobijo, servicio.cobertura * servicio.sellado);
    assert.equal(servicio.calor, (area * solida.dureza * (solida.T - T_HOGAR_K)) / area);
    const fria = prestacionesDePiezas([vistaDe({ ...solida, T: T_HOGAR_K })], 1);
    assert.ok(fria.cobertura >= COBERTURA_COBIJO);
    assert.equal(fria.calor, 0);
    const amplia = prestacionesDePiezas([solida], 100);
    assert.ok(amplia.cobertura < COBERTURA_COBIJO);
    assert.equal(amplia.cobijo, 0);
    assert.equal(amplia.calor, 0);
    assert.equal(amplia.volumen, 0);
    assert.equal(amplia.masa, solida.masa);
  });

  test('libro: reentrada, bigint, cancelación y conservación', () => {
    const s1 = falsa(1, [2, 0, 0, 0, 0, 0, 0, 0], 10);
    const s2 = falsa(2, [0, 3, 0, 0, 0, 0, 0, 0], 20);
    const tabla = new Map<number, Sustancia>([[1, s1], [2, s2]]);
    const pedir = (id: number): Sustancia => {
      const s = tabla.get(id);
      if (!s) throw new Error(`falta ${id}`);
      return s;
    };
    let anidado: bigint[] | null = null;
    const resolver = (id: number): Sustancia => {
      if (id === 1 && anidado === null) {
        anidado = balancePares({ id: Float64Array.of(2), q: Float64Array.of(5), n: 1 }, pedir);
      }
      return pedir(id);
    };
    const externo = balancePares({ id: Float64Array.of(1, 2), q: Float64Array.of(4, 7), n: 2 }, resolver);
    assert.ok(anidado);
    assert.equal(anidado[1], 15n);
    assert.equal(anidado[ENERGIA], 100n);
    assert.equal(externo[0], 8n);
    assert.equal(externo[1], 21n);
    assert.equal(externo[ENERGIA], 180n);
    for (let e = 2; e < NE; e++) assert.equal(externo[e], 0n);
    anidado = null;
    const iterable = balancePares([[1, 4], [2, 7]], resolver);
    assert.ok(anidado);
    assert.equal(anidado[1], 15n);
    assert.deepEqual(iterable, externo);
    let llamadas = 0;
    const soloEnergia = balancePares([[0, 15]], () => {
      llamadas += 1;
      return falsa(0, [1, 0, 0, 0, 0, 0, 0, 0], 0);
    });
    assert.equal(llamadas, 0);
    assert.equal(soloEnergia[ENERGIA], 15n);
    assert.equal(soloEnergia[0], 0n);
    assert.throws(() => balancePares([[1, -1]], () => s1), /Cantidad negativa/);
    assert.throws(() => balancePares([[1, 1]], () => falsa(2, [1, 0, 0, 0, 0, 0, 0, 0], 0)), /Sustancia inválida/);

    const maximo = Number.MAX_SAFE_INTEGER;
    const tres = falsa(1, [3, 0, 0, 0, 0, 0, 0, 0], 1);
    const grande = balancePares([[1, maximo]], () => tres);
    assert.equal(grande[0], 3n * BigInt(maximo));
    assert.equal(grande[ENERGIA], BigInt(maximo));
    const cuantos = 2 ** 52;
    const pesada = falsa(1, [3, 0, 0, 0, 0, 0, 0, 0], -11);
    const out = new Float64Array(NE + 1);
    assert.equal(balanceDoble(Float64Array.of(1), Float64Array.of(cuantos), 1, () => pesada, out), false);
    const exacto = balancePares({ id: Float64Array.of(1), q: Float64Array.of(cuantos), n: 1 }, () => pesada);
    assert.equal(exacto[0], 3n * BigInt(cuantos));
    assert.equal(exacto[ENERGIA], -11n * BigInt(cuantos));

    const cuenta = new Float64Array(NE + 1);
    cuenta[0] = 40;
    cuenta[ENERGIA] = 7;
    const delta = cerosBig();
    delta[0] = 15n;
    delta[ENERGIA] = 4n;
    const copia = Float64Array.from(cuenta);
    const mas = prepararAsiento(cuenta, delta, 1);
    assert.deepEqual(Array.from(cuenta), Array.from(copia));
    assert.equal(mas[0], 55);
    assert.equal(mas[ENERGIA], 11);
    const menos = prepararAsiento(mas, delta, -1);
    for (let i = 0; i < menos.length; i++) assert.equal(menos[i], cuenta[i]);
    const ceros = new Float64Array(NE + 1);
    const deltaCero = cerosBig();
    deltaCero[3] = 9n;
    const ida = prepararAsiento(ceros, deltaCero, 1);
    const vuelta = prepararAsiento(ida, deltaCero, -1);
    for (let i = 0; i < vuelta.length; i++) assert.equal(vuelta[i], 0);
    assert.throws(() => prepararAsiento(new Float64Array(NE), cerosBig(), 1), /Ancho/);
    const insegura = new Float64Array(NE + 1);
    insegura[0] = 2 ** 53;
    assert.throws(() => prepararAsiento(insegura, cerosBig(), 1), /inseguro/);
    const deltaInseguro = cerosBig();
    deltaInseguro[0] = BigInt(maximo) + 1n;
    assert.throws(() => prepararAsiento(new Float64Array(NE + 1), deltaInseguro, 1), /inseguro/);
    const dobleCuenta = new Float64Array(NE + 1);
    dobleCuenta[2] = 9;
    const dobleDelta = new Float64Array(NE + 1);
    dobleDelta[2] = 4;
    const dobleOut = new Float64Array(NE + 1);
    assert.equal(prepararAsientoDoble(dobleCuenta, dobleDelta, 1, dobleOut), dobleOut);
    assert.equal(dobleCuenta[2], 9);
    assert.equal(dobleOut[2], 13);
    const dobleBack = new Float64Array(NE + 1);
    prepararAsientoDoble(dobleOut, dobleDelta, -1, dobleBack);
    for (let i = 0; i < dobleBack.length; i++) assert.equal(dobleBack[i], dobleCuenta[i]);
    assert.throws(() => prepararAsientoDoble(new Float64Array(1), dobleDelta, 1, dobleOut), /Ancho/);

    const vuelo = (valor: number, indice = 0): Libro => {
      const libro = libroVacio();
      libro.enVuelo[indice] = valor;
      return libro;
    };
    assert.equal(sumarEnVuelo([vuelo(maximo), vuelo(maximo)])[0], 2n * BigInt(maximo));
    const cancelado = sumarEnVuelo([vuelo(maximo), vuelo(maximo), vuelo(-maximo), vuelo(-maximo)]);
    for (let i = 0; i < cancelado.length; i++) assert.equal(cancelado[i], 0n);
    assert.equal(sumarEnVuelo([vuelo(-5, ENERGIA), vuelo(-3, ENERGIA)])[ENERGIA], -8n);
    assert.throws(() => sumarEnVuelo([vuelo(-1)]), /Balance inválido/);

    const b0 = libroVacio();
    b0.fuentes[0] = 4;
    b0.enVuelo[0] = 2;
    const b1 = libroVacio();
    b1.fuentes[0] = 6;
    b1.sumideros[0] = 1;
    b1.enVuelo[0] = 3;
    const inicial = cerosBig();
    inicial[0] = 5n;
    const plegado = plegarLibros([b0, b1], { inicial, fuentes: cerosBig(), sumideros: cerosBig() });
    assert.equal(plegado.inicial[0], 5n);
    assert.equal(inicial[0], 5n);
    assert.equal(plegado.fuentes[0], 10n);
    assert.equal(plegado.sumideros[0], 1n);
    assert.equal(b0.enVuelo[0], 5);
    assert.equal(b0.fuentes[0], 0);
    assert.equal(b0.sumideros[0], 0);
    assert.equal(b1.enVuelo[0], 0);
    assert.equal(b1.fuentes[0], 0);
    assert.equal(b1.sumideros[0], 0);
    assert.throws(() => plegarLibros([], { inicial: cerosBig(), fuentes: cerosBig(), sumideros: cerosBig() }), /Falta el libro/);

    const ini = cerosBig();
    ini[0] = 10n;
    const fuentes = cerosBig();
    fuentes[0] = 3n;
    const sumideros = cerosBig();
    sumideros[0] = 1n;
    const lotes = cerosBig();
    lotes[0] = 12n;
    const totales = { inicial: ini, fuentes, sumideros };
    comprobarConservacion(totales, lotes, cerosBig());
    const conVuelo = cerosBig();
    conVuelo[0] = 11n;
    const enVuelo = cerosBig();
    enVuelo[0] = 1n;
    comprobarConservacion(totales, conVuelo, enVuelo);
    const mal = lotes.slice();
    mal[0] = 11n;
    assert.throws(() => comprobarConservacion(totales, mal, cerosBig()), /No se conserva H/);
    assert.equal(ELEMENTOS[0], 'H');
    const enorme = 2n * BigInt(maximo);
    const iniE = cerosBig();
    iniE[ENERGIA] = enorme;
    const lotesE = cerosBig();
    lotesE[ENERGIA] = enorme;
    comprobarConservacion({ inicial: iniE, fuentes: cerosBig(), sumideros: cerosBig() }, lotesE, cerosBig());
    const malE = lotesE.slice();
    malE[ENERGIA] = enorme - 1n;
    assert.throws(
      () => comprobarConservacion({ inicial: iniE, fuentes: cerosBig(), sumideros: cerosBig() }, malE, cerosBig()),
      /No se conserva energía/,
    );
  });

  test('arena: alta, baja, reciclaje, mezcla, división y desborde', async () => {
    const m = materiaReal({ capacidad: 64 });
    try {
      const primero = m.arena.nuevo(Rol.Objeto, -1, 0);
      assert.equal(genDe(primero), 0);
      assert.equal(m.arena.vivo(primero), true);
      m.arena.liberar(primero);
      assert.equal(m.arena.vivo(primero), false);
      m.arena.barrera();
      const segundo = m.arena.nuevo(Rol.Objeto, -1, 0);
      assert.equal(slotDe(segundo), slotDe(primero));
      assert.equal(genDe(segundo), genDe(primero) + 1);
      assert.equal(m.arena.vivo(primero), false);
      assert.equal(m.arena.vivo(segundo), true);

      const ocupado = m.lote({ O2: 1 }, 280);
      assert.throws(() => m.arena.liberar(ocupado), /materia o calor/);
      const vacio = m.arena.nuevo(Rol.Objeto, -1, 0);
      const qO2 = m.arena.cuantos(ocupado, m.S.O2);
      const calorO2 = m.arena.calor(ocupado);
      m.arena.moverParte(ocupado, vacio, { parte: Parte.Todo, esp: 0, cuantos: 0, kappa: null });
      assert.equal(m.arena.especies(ocupado, new Uint32Array(8)), 0);
      assert.equal(m.arena.calor(ocupado), 0);
      assert.equal(m.arena.cuantos(vacio, m.S.O2), qO2);
      assert.equal(m.arena.calor(vacio), calorO2);
      const slot = slotDe(ocupado);
      const gen = genDe(ocupado);
      m.arena.liberar(ocupado);
      m.arena.barrera();
      const reuso = m.arena.nuevo(Rol.Objeto, -1, 0);
      assert.equal(slotDe(reuso), slot);
      assert.equal(genDe(reuso), gen + 1);
      assert.equal(m.arena.vivo(ocupado), false);
      assert.equal(m.arena.vivo(reuso), true);

      const a = m.lote({ H2O: 10 }, 400);
      const b = m.lote({ SiO2: 4 }, 200);
      const ca = m.arena.calor(a);
      const cb = m.arena.calor(b);
      const qa = m.arena.cuantos(a, m.S.H2O);
      const movidos = m.arena.mover({ de: a, a: b, esp: m.S.H2O, cuantos: 3 });
      assert.equal(movidos, 3);
      assert.equal(m.arena.cuantos(a, m.S.H2O), qa - 3);
      assert.equal(m.arena.cuantos(b, m.S.H2O), 3);
      assert.equal(m.arena.calor(a), ca);
      assert.equal(m.arena.calor(b), cb);
      assert.throws(() => m.arena.mover({ de: a, a: b, esp: 0, cuantos: 1 }), /moverCalor/);

      const c = m.lote({ CO2: 8 }, 280);
      const d = m.arena.nuevo(Rol.Objeto, -1, 0);
      const calorC = m.arena.calor(c);
      const atomos = m.atomos(c);
      const k = 3;
      const parte = m.arena.moverParte(c, d, { parte: Parte.Exacta, esp: m.S.CO2, cuantos: k, kappa: null });
      const calorParte = Number(BigInt(calorC) * BigInt(k * (atomos / 8)) / BigInt(atomos));
      assert.equal(parte, k);
      assert.equal(m.arena.calor(d), calorParte);
      assert.equal(m.arena.calor(c), calorC - calorParte);
      assert.ok(m.arena.calor(c) >= 0 && m.arena.calor(d) >= 0);
      assert.equal(m.arena.cuantos(c, m.S.CO2) + m.arena.cuantos(d, m.S.CO2), 8);

      const claves = ['H2', 'O2', 'N2', 'H2O', 'CO2', 'NH3', 'CH4', 'C2H6', 'SiO2'] as const;
      const contenido: Contenido = {};
      for (const clave of claves) contenido[clave] = 1;
      const mezcla = m.lote(contenido, 300);
      const muestra = m.arena.muestra(mezcla);
      let especies = 0;
      for (let i = 0; i < muestra.pares.length; i += 2) if (muestra.pares[i] !== 0) especies += 1;
      assert.equal(especies, 9);
      assert.equal(desbordeDeEspecies(especies), 1);
      assert.equal(desbordeDeEspecies(8), 0);
      assert.equal(desbordeDeEspecies(0), 0);
      assert.equal(ranurasDesborde([muestra]), 1);
      assert.equal(ranurasDesborde([]), 0);

      const templado = m.lote({ H2O: 4 }, 300);
      const nAtomos = m.atomos(templado);
      const calorT = m.arena.calor(templado);
      assert.ok(nAtomos > 0);
      assert.equal(calorT, Math.round(300 * CAPACIDAD_ATOMO * nAtomos));
      assert.equal(m.arena.vista(templado).T, calorT / (CAPACIDAD_ATOMO * nAtomos));
      const soloCalor = m.arena.nuevo(Rol.Objeto, -1, 0);
      m.arena.fuente(soloCalor, Float64Array.of(0, 10), m.libro);
      assert.equal(m.arena.calor(soloCalor), 10);
      assert.equal(m.arena.vista(soloCalor).T, 0);

      const x = m.lote({ N2: 4 }, 300);
      const y = m.lote({ N2: 4 }, 300);
      const sx = m.arena.calor(x);
      const sy = m.arena.calor(y);
      const pasado = m.arena.moverCalor(x, y, sx + 50);
      assert.equal(pasado, sx);
      assert.equal(m.arena.calor(x), 0);
      assert.equal(m.arena.calor(y), sy + sx);
      assert.ok(m.arena.calor(x) >= 0);
      assert.deepEqual(m.arena.saldoPropio(), m.esperado());
    } finally {
      await m.cerrar();
    }
  });

  test('arena: 500 operaciones con conservación exacta', async () => {
    const m = materiaReal({ capacidad: 128 });
    const azar = azarSembrado(SEMILLA);
    const vivos: LoteRef[] = [];
    const claves = ['H2O', 'SiO2', 'CO2', 'N2', 'CH4', 'O2', 'CaO', 'Fe2O3', 'NH3', 'C'] as const;
    const marca = { fuente: false };
    const entero = (n: number) => Math.floor(azar() * n);
    const crear = () => {
      const nEsp = 1 + entero(3);
      const orden = [...claves];
      const contenido: Contenido = {};
      for (let i = 0; i < nEsp; i++) {
        const j = i + entero(orden.length - i);
        const tmp = orden[i]!;
        orden[i] = orden[j]!;
        orden[j] = tmp;
        contenido[orden[i]!] = 1 + entero(12);
      }
      vivos.push(m.lote(contenido, 250 + entero(80)));
      marca.fuente = true;
    };
    const otro = (de: LoteRef): LoteRef | undefined => {
      if (vivos.length < 2) return undefined;
      const i = vivos.indexOf(de);
      let j = entero(vivos.length - 1);
      if (j >= i) j += 1;
      return vivos[j];
    };
    const unaEspecie = (l: LoteRef): { id: number; q: number } | null => {
      let ids = new Uint32Array(16);
      let qs = new Float64Array(16);
      let n = m.arena.especies(l, ids, qs);
      if (n > ids.length) {
        ids = new Uint32Array(n);
        qs = new Float64Array(n);
        n = m.arena.especies(l, ids, qs);
      }
      if (n === 0) return null;
      const k = entero(n);
      const q = qs[k]!;
      if (!(q >= 1)) return null;
      return { id: ids[k]!, q };
    };
    const vaciar = (i: number): { slot: number; gen: number } | null => {
      if (vivos.length < 2) return null;
      const victima = vivos[i]!;
      const destino = otro(victima);
      if (destino === undefined) return null;
      m.arena.moverParte(victima, destino, { parte: Parte.Todo, esp: 0, cuantos: 0, kappa: null });
      assert.equal(m.arena.calor(victima), 0);
      assert.equal(m.arena.especies(victima, new Uint32Array(4)), 0);
      const slot = slotDe(victima);
      const gen = genDe(victima);
      m.arena.liberar(victima);
      assert.equal(m.arena.vivo(victima), false);
      m.arena.barrera();
      return { slot, gen };
    };
    const bajar = () => {
      if (vivos.length < 2) return false;
      const i = entero(vivos.length);
      if (!vaciar(i)) return false;
      vivos.splice(i, 1);
      return true;
    };
    const reciclar = () => {
      if (vivos.length < 2) return false;
      const i = entero(vivos.length);
      const libre = vaciar(i);
      if (!libre) return false;
      const reusado = m.arena.nuevo(Rol.Objeto, -1, 0);
      assert.equal(slotDe(reusado), libre.slot);
      assert.equal(genDe(reusado), libre.gen + 1);
      assert.equal(m.arena.vivo(reusado), true);
      vivos[i] = reusado;
      return true;
    };
    const mezclar = () => {
      if (vivos.length < 2) return false;
      const i0 = entero(vivos.length);
      for (let k = 0; k < vivos.length; k++) {
        const de = vivos[(i0 + k) % vivos.length]!;
        const esp = unaEspecie(de);
        if (!esp) continue;
        const a = otro(de);
        if (a === undefined) return false;
        const n = 1 + entero(esp.q);
        const calor = m.arena.calor(de);
        const mov = m.arena.mover({ de, a, esp: esp.id, cuantos: n });
        if (mov <= 0) continue;
        assert.equal(m.arena.calor(de), calor);
        assert.ok(mov >= 1 && mov <= n);
        return true;
      }
      return false;
    };
    const trasladar = (cuantosDe: (q: number) => number) => {
      if (vivos.length < 2) return false;
      const i0 = entero(vivos.length);
      for (let k = 0; k < vivos.length; k++) {
        const de = vivos[(i0 + k) % vivos.length]!;
        const esp = unaEspecie(de);
        if (!esp) continue;
        const a = otro(de);
        if (a === undefined) return false;
        const n = cuantosDe(esp.q);
        const suma = m.arena.calor(de) + m.arena.calor(a);
        const mov = m.arena.moverParte(de, a, { parte: Parte.Exacta, esp: esp.id, cuantos: n, kappa: null });
        if (mov <= 0) continue;
        assert.ok(m.arena.calor(de) >= 0 && m.arena.calor(a) >= 0);
        assert.equal(m.arena.calor(de) + m.arena.calor(a), suma);
        return true;
      }
      return false;
    };
    const calentar = () => {
      if (vivos.length < 2) return false;
      let mejorI = -1;
      let mejorC = 0;
      for (let i = 0; i < vivos.length; i++) {
        const c = m.arena.calor(vivos[i]!);
        if (c > mejorC) {
          mejorC = c;
          mejorI = i;
        }
      }
      if (mejorI < 0) return false;
      const de = vivos[mejorI]!;
      let j = entero(vivos.length - 1);
      if (j >= mejorI) j += 1;
      const a = vivos[j]!;
      const cDe = m.arena.calor(de);
      const cA = m.arena.calor(a);
      const pedido = 1 + entero(cDe);
      const mov = m.arena.moverCalor(de, a, pedido);
      assert.ok(mov >= 1 && mov <= pedido);
      assert.ok(m.arena.calor(de) < cDe);
      assert.ok(m.arena.calor(a) > cA);
      assert.equal(m.arena.calor(de) + m.arena.calor(a), cDe + cA);
      assert.ok(m.arena.calor(de) >= 0);
      return true;
    };
    const balance = (paso: number): bigint[] => {
      const saldo = Array.from({ length: NE + 1 }, () => 0n);
      for (const l of vivos) {
        assert.equal(m.arena.vivo(l), true, `paso ${paso}`);
        let ids = new Uint32Array(16);
        let qs = new Float64Array(16);
        let n = m.arena.especies(l, ids, qs);
        if (n > ids.length) {
          ids = new Uint32Array(n);
          qs = new Float64Array(n);
          n = m.arena.especies(l, ids, qs);
        }
        for (let i = 0; i < n; i++) {
          const q = qs[i]!;
          assert.equal(Number.isSafeInteger(q), true, `paso ${paso}`);
          assert.ok(q >= 0);
          const s = m.quimica.sustancia(ids[i]!);
          const qb = BigInt(q);
          for (let e = 0; e < NE; e++) saldo[e] += qb * BigInt(s.atomos[e]!);
          saldo[ENERGIA] += qb * BigInt(s.energia);
        }
        const calor = m.arena.calor(l);
        assert.equal(Number.isSafeInteger(calor), true, `paso ${paso}`);
        assert.ok(calor >= 0);
        saldo[ENERGIA] += BigInt(calor);
      }
      return saldo;
    };
    try {
      for (let paso = 0; paso < OPERACIONES; paso++) {
        const antes = m.arena.saldoPropio().slice();
        marca.fuente = false;
        if (vivos.length >= TOPE_VIVOS) assert.equal(bajar(), true, `paso ${paso}`);
        const dado = azar();
        if (vivos.length === 0 || dado < 1 / 6) crear();
        else if (dado < 2 / 6) { if (!mezclar()) crear(); }
        else if (dado < 3 / 6) { if (!trasladar((q) => Math.max(1, Math.floor(q / 2)))) crear(); }
        else if (dado < 4 / 6) { if (!trasladar((q) => 1 + entero(q))) crear(); }
        else if (dado < 5 / 6) { if (!reciclar()) crear(); }
        else if (!calentar()) crear();
        const saldo = m.arena.saldoPropio();
        const manual = balance(paso);
        assert.deepEqual(saldo, m.esperado(), `paso ${paso}`);
        assert.deepEqual(saldo, manual, `paso ${paso}`);
        if (marca.fuente) {
          let subio = false;
          for (let e = 0; e < NE; e++) if (saldo[e]! > antes[e]!) subio = true;
          assert.equal(subio, true, `paso ${paso}`);
        } else {
          assert.deepEqual(saldo, antes, `paso ${paso}`);
        }
      }
      assert.equal(vivos.length > 0 && vivos.length <= TOPE_VIVOS + 1, true);
      assert.deepEqual(m.arena.saldoPropio(), m.esperado());
    } finally {
      await m.cerrar();
    }
  });

  test('química V20: seis especies, subproductos y poda del catálogo', () => {
    assert.equal(FORMULA_PRUNE_TRIGGER, MAX_FORMULAS - 16);
    assert.equal(FORMULA_PRUNE_TARGET, MAX_FORMULAS - 64);
    assert.ok(FORMULA_PRUNE_TARGET >= PROJECTED_FORMULAS);
    assert.ok(FORMULA_PRUNE_TRIGGER < MAX_FORMULAS);
    const fresco = defaultChemistryState();
    assert.equal(fresco.formulas.length, 0);
    assert.equal(fresco.maxTemperatureTier, 0);
    assert.equal(vectorMass({ C: 1, Si: 2, Ca: 3, Fe: 4, S: 5, H: 6 }), 21);

    const mineral = { C: 0.2, Si: 0.15, Ca: 0.15, Fe: 0.1, S: 0.2, H: 0.2 };
    const estado = defaultChemistryState();
    const crudo = loteQuimico('crudo', copiaVector(mineral));
    const antes = copiaVector(crudo.composition);
    const molido = applyChemOperator('grind', crudo, { temperatureTier: 0 }, estado);
    assert.deepEqual(crudo.composition, antes);
    assert.equal(crudo.phase, 'raw');
    assert.equal(molido.product.phase, 'ground');
    assert.equal(molido.byproduct, undefined);
    assert.equal(molido.evaporatedH, 0);
    assert.equal(molido.isNew, true);
    for (const e of ELEMENTS) assert.equal(molido.product.composition[e], mineral[e]);
    conservaSeis([mineral], molido);
    assert.equal(estado.byOperator.grind, 1);

    assert.throws(() => applyChemOperator('wash', molido.product, { temperatureTier: 0 }, estado), /agua/);
    assert.throws(
      () => applyChemOperator('wash', molido.product, { temperatureTier: 0, waterAvailable: WASH_WATER - 0.001 }, estado),
      /agua/,
    );
    const lavado = applyChemOperator('wash', molido.product, { temperatureTier: 0, waterAvailable: WASH_WATER }, estado);
    assert.equal(lavado.waterConsumed, WASH_WATER);
    assert.equal(lavado.byproduct!.S, molido.product.composition.S * 0.65);
    assert.equal(lavado.byproduct!.H, molido.product.composition.H * 0.5);
    assert.equal(lavado.product.composition.S, molido.product.composition.S - molido.product.composition.S * 0.65);
    assert.equal(lavado.product.composition.H, molido.product.composition.H - molido.product.composition.H * 0.5);
    assert.equal(lavado.evaporatedH, 0);
    conservaSeis([mineral], {
      product: lavado.product,
      byproduct: {
        C: lavado.byproduct!.C,
        Si: lavado.byproduct!.Si,
        Ca: lavado.byproduct!.Ca,
        Fe: lavado.byproduct!.Fe,
        S: lavado.byproduct!.S,
        H: lavado.byproduct!.H,
      },
      evaporatedH: lavado.evaporatedH,
    });

    assert.throws(() => applyChemOperator('heat', lavado.product, { temperatureTier: 0 }, estado), /temperatureTier/);
    const secado = applyChemOperator('heat', lavado.product, { temperatureTier: 1 }, estado);
    assert.equal(secado.byproduct, undefined);
    assert.equal(secado.product.phase, 'fired');
    assert.equal(secado.evaporatedH, lavado.product.composition.H * 0.85);
    assert.equal(secado.product.composition.H, lavado.product.composition.H - lavado.product.composition.H * 0.85);
    conservaSeis([mineral], {
      product: secado.product,
      byproduct: lavado.byproduct,
      evaporatedH: secado.evaporatedH,
    });

    const aglomerante = loteQuimico('cal', { C: 0.3, Si: 0.05, Ca: 0.2, Fe: 0.05, S: 0.1, H: 0.3 });
    assert.throws(() => applyChemOperator('bind', secado.product, { temperatureTier: 0 }, estado), /segundo lote/);
    assert.throws(
      () => applyChemOperator('bind', secado.product, { temperatureTier: 0, b: secado.product }, estado),
      /consigo mismo/,
    );
    const copiaAgl = copiaVector(aglomerante.composition);
    const unido = applyChemOperator('bind', secado.product, { temperatureTier: 0, b: aglomerante }, estado);
    assert.deepEqual(aglomerante.composition, copiaAgl);
    for (const e of ELEMENTS) {
      assert.equal(unido.product.composition[e], secado.product.composition[e] + aglomerante.composition[e]);
    }
    conservaSeis([mineral, aglomerante.composition], {
      product: unido.product,
      byproduct: lavado.byproduct,
      evaporatedH: secado.evaporatedH,
    });

    const horno = defaultChemistryState();
    const hogar = { C: 0.2, Si: 0.2, Ca: 0.1, Fe: 0.1, S: 0.1, H: 0.3 };
    const t1 = applyChemOperator('heat', loteQuimico('hogar', hogar), { temperatureTier: 1 }, horno);
    assert.equal(t1.byproduct, undefined);
    assert.equal(t1.evaporatedH, hogar.H * 0.85);
    assert.equal(t1.product.phase, 'fired');
    conservaSeis([hogar], t1);
    const cargaT2 = { ...hogar, H: 0.3 };
    const t2 = applyChemOperator('heat', loteQuimico('seco', cargaT2), { temperatureTier: 2 }, horno);
    assert.equal(t2.evaporatedH, cargaT2.H * 0.98);
    assert.equal(t2.byproduct, undefined);
    conservaSeis([cargaT2], t2);

    const mena = { C: 0.05, Si: 0.3, Ca: 0.05, Fe: 0.4, S: 0.1, H: 0.1 };
    const carbon = { C: 0.9, Si: 0, Ca: 0, Fe: 0, S: 0, H: 0.1 };
    const fundido = applyChemOperator('heat', loteQuimico('mena', mena), {
      temperatureTier: 2, b: loteQuimico('carbon', carbon),
    }, horno);
    const cargaC = mena.C + carbon.C;
    const cargaSi = mena.Si + carbon.Si;
    const cargaH = mena.H + carbon.H;
    assert.equal(fundido.product.phase, 'smelted');
    assert.equal(fundido.byproduct!.Si, cargaSi * 0.55);
    assert.equal(fundido.byproduct!.C, cargaC * 0.4);
    assert.equal(fundido.byproduct!.Fe, 0);
    assert.equal(fundido.byproduct!.Ca, 0);
    assert.equal(fundido.product.composition.Si, cargaSi - cargaSi * 0.55);
    assert.equal(fundido.product.composition.C, cargaC - cargaC * 0.4);
    assert.equal(fundido.evaporatedH, cargaH * 0.98);
    assert.equal(fundido.product.composition.H, cargaH - cargaH * 0.98);
    conservaSeis([mena, carbon], fundido);

    const vidrio = { C: 0.03, Si: 0.5, Ca: 0.1, Fe: 0.02, S: 0.2, H: 0.15 };
    const vitreo = applyChemOperator('heat', loteQuimico('vidrio', vidrio), { temperatureTier: 2 }, horno);
    assert.equal(vitreo.product.phase, 'vitrified');
    assert.equal(vitreo.byproduct, undefined);
    assert.equal(vitreo.evaporatedH, vidrio.H * 0.98);
    conservaSeis([vidrio], vitreo);

    const propiedades = evaluateMaterialProperties(emptyVector(), 'ground');
    const chico = defaultChemistryState();
    for (let i = 0; i < 10; i++) chico.formulas.push(formulaSintetica(i, 'ground', propiedades));
    assert.equal(pruneFormulaCatalog(chico, 10), 0);
    assert.equal(chico.formulas.length, 10);
    const catalogo = defaultChemistryState();
    for (let i = 0; i < FORMULA_PRUNE_TRIGGER; i++) catalogo.formulas.push(formulaSintetica(i, 'ground', propiedades));
    const desalojadas = pruneFormulaCatalog(catalogo);
    assert.equal(desalojadas, FORMULA_PRUNE_TRIGGER - FORMULA_PRUNE_TARGET);
    assert.equal(catalogo.formulas.length, FORMULA_PRUNE_TARGET);
    const ids = new Set(catalogo.formulas.map((f) => f.id));
    for (let i = 0; i < PROJECTED_FORMULAS; i++) assert.equal(ids.has(`F${i}`), true);
    assert.equal(ids.has(`F${FORMULA_PRUNE_TRIGGER - 1}`), true);
    const primeraVictima = PROJECTED_FORMULAS;
    const despues = PROJECTED_FORMULAS + (FORMULA_PRUNE_TRIGGER - FORMULA_PRUNE_TARGET);
    for (let i = primeraVictima; i < despues; i++) assert.equal(ids.has(`F${i}`), false);
    assert.equal(ids.has(`F${despues}`), true);
    assert.equal(pruneFormulaCatalog(catalogo), 0);
    assert.equal(catalogo.formulas.length, FORMULA_PRUNE_TARGET);

    const lleno = defaultChemistryState();
    for (let i = 0; i < MAX_FORMULAS; i++) lleno.formulas.push(formulaSintetica(i, 'raw', propiedades));
    lleno.formulaCounter = MAX_FORMULAS;
    const usos = lleno.formulas.reduce((s, f) => s + f.uses, 0);
    const nuevo = loteQuimico('nuevo', { C: 1.7, Si: 0.31, Ca: 0.11, Fe: 0.21, S: 0.41, H: 0.51 });
    const copiaNuevo = copiaVector(nuevo.composition);
    const absorbido = applyChemOperator('grind', nuevo, { temperatureTier: 0 }, lleno);
    assert.equal(absorbido.isNew, false);
    assert.equal(lleno.formulas.length, MAX_FORMULAS);
    assert.equal(lleno.formulas.reduce((s, f) => s + f.uses, 0), usos + 1);
    assert.deepEqual(nuevo.composition, copiaNuevo);
    assert.ok(lleno.formulas.length <= MAX_FORMULAS);
  });
});
