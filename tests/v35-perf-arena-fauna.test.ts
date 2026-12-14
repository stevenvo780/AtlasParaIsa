/**
 * Rutas rápidas de V35 (perf arena/libro/cuerpo/fauna, sin cambios de física): cada una debe dar EXACTAMENTE lo mismo
 * que la ruta que sustituye y seguir rechazando la materia corrupta (Principio VI: nada negativo, nada NaN/Infinity,
 * conservación exacta).
 */
import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { NE } from '../src/shared/naturaleza.js';
import { AGUA_OBJETIVO_KG_KG, CAPACIDAD_ATOMO, REPARTO_AGUA_TUBO, RESERVA_OBJETIVO_J_KG } from '../src/shared/naturaleza.js';
import { CacheCelda } from '../src/world/ley-fauna.js';
import { balanceDoble, balancePares } from '../src/world/materia/libro.js';
import {
  entorno, fundarCuerpo, masaLote, plantillaHumana, reservaJ, sedFauna, vistaCuerpo,
} from '../src/world/materia/cuerpo.js';
import { RegistroContenido } from '../src/world/motor/registro.js';
import type { CtxLeyMateria } from '../src/world/motor/acceso.js';
import { Rol, type ArenaMateria, type Cuerpo, type LoteRef, type Sustancia, type VistaCuerpo } from '../src/world/materia/tipos.js';
import { materiaReal, azarSembrado } from './lib/materia-real.js';

// ── CacheCelda ──────────────────────────────────────────────────────────────────────────────────────────────

test('CacheCelda guarda y devuelve lo mismo que un Map, y se vacía con clear()', () => {
  const cache = new CacheCelda(), mapa = new Map<number, number>();
  const azar = azarSembrado(11);
  for (let i = 0; i < 5_000; i++) {
    const celda = Math.floor(azar() * 70_000), valor = azar() < 0.1 ? 0 : azar() * 3 - 1;
    assert.equal(cache.get(celda), mapa.get(celda), `antes de guardar ${celda}`);
    if (azar() < 0.5) { cache.set(celda, valor); mapa.set(celda, valor); }
    if (i % 1_000 === 999) { cache.clear(); mapa.clear(); }
  }
  for (const [celda, valor] of mapa) assert.equal(cache.get(celda), valor);
});

test('CacheCelda: claves negativas, no enteras o desmesuradas van al Map de reserva sin perderse', () => {
  const cache = new CacheCelda();
  const raras = [-1, -256, 1.5, 2 ** 31, 2 ** 40, Number.NaN];
  raras.forEach((celda, i) => cache.set(celda, i + 0.25));
  raras.forEach((celda, i) => assert.equal(cache.get(celda), i + 0.25, `clave ${celda}`));
  cache.set(3, Number.NaN);
  assert.ok(Number.isNaN(cache.get(3)!), 'un valor NaN se guarda tal cual (como un Map)');
  cache.clear();
  raras.forEach(celda => assert.equal(cache.get(celda), undefined));
  assert.equal(cache.get(3), undefined);
});

test('CacheCelda reserva solo las páginas consultadas: una celda en la página 100 000 cuesta un bloque y clear() lo suelta', () => {
  const cache = new CacheCelda(), celda = 100_000 * 256 + 17;
  assert.equal(cache.bytesReservados(), 0);
  assert.equal(cache.get(celda), undefined);
  assert.equal(cache.bytesReservados(), 0, 'consultar una página vacía no reserva nada');
  cache.set(celda, 0.5);
  assert.equal(cache.get(celda), 0.5);
  assert.equal(cache.get(celda + 1), undefined, 'otra celda del mismo bloque sigue sin valor');
  assert.equal(cache.get(celda - 256), undefined, 'la misma celda de la página anterior, tampoco');
  const bytes = cache.bytesReservados();
  assert.ok(bytes > 0 && bytes <= 4 * 1024, `un bloque de 256 celdas (~2,3 KB), no la matriz hasta el índice: ${bytes} B`);
  cache.set(celda + 200, 1);
  assert.equal(cache.bytesReservados(), bytes, 'otra celda de la misma página no reserva más');
  cache.clear();
  assert.equal(cache.bytesReservados(), 0, 'clear() suelta los bloques');
  assert.equal(cache.get(celda), undefined);
});

test('CacheCelda alterna páginas sin confundir sus celdas (memo de la última página)', () => {
  const cache = new CacheCelda();
  for (let k = 0; k < 4; k++) cache.set(k * 256 + 5, k);
  for (let vuelta = 0; vuelta < 3; vuelta++) for (let k = 3; k >= 0; k--) {
    assert.equal(cache.get(k * 256 + 5), k);
    assert.equal(cache.get(k * 256 + 6), undefined);
  }
  assert.equal(cache.get(-0), undefined);
  cache.set(0, 9);
  assert.equal(cache.get(-0), 9, '-0 y 0 son la misma clave, como en un Map');
});

test('CacheCelda conserva lo guardado al crecer en la misma generación', () => {
  const cache = new CacheCelda();
  cache.set(10, 7);
  cache.set(50_000, 8);
  cache.set(3_000_000, 9);
  assert.equal(cache.get(10), 7);
  assert.equal(cache.get(50_000), 8);
  assert.equal(cache.get(3_000_000), 9);
  assert.equal(cache.get(11), undefined);
});

// ── balancePares: ruta plana en doble frente a la iterable en bigint ─────────────────────────────────────────

const sustanciasLibro: Sustancia[] = [];
function sustanciaLibro(id: number): Readonly<Sustancia> {
  const s = sustanciasLibro[id - 1];
  if (!s) throw new Error(`desconocida ${id}`);
  return s;
}
for (let id = 1; id <= 12; id++) {
  const atomos = new Uint8Array(NE);
  for (let e = 0; e < NE; e++) atomos[e] = (id * 7 + e * 3) % 5;
  sustanciasLibro.push({ id, atomos, energia: -(id * 1_000 + 17), masa: id, prop: {} } as unknown as Sustancia);
}
const planos = (pares: [number, number][]) => ({ id: Float64Array.from(pares.map(p => p[0])), q: Float64Array.from(pares.map(p => p[1])), n: pares.length });

test('balancePares con pares planos da el mismo balance que la ruta iterable en bigint', () => {
  const azar = azarSembrado(5);
  for (let caso = 0; caso < 400; caso++) {
    const pares: [number, number][] = [];
    const usados = new Set<number>();
    const n = 1 + Math.floor(azar() * 10);
    for (let k = 0; k < n; k++) {
      const id = azar() < 0.15 ? 0 : 1 + Math.floor(azar() * 12);
      if (usados.has(id)) continue;
      usados.add(id);
      // Cantidades pequeñas (ruta en doble) y enormes (cota ≥ 2⁵² → ruta bigint).
      const q = caso % 4 === 3 ? Number.MAX_SAFE_INTEGER - Math.floor(azar() * 1e6) : Math.floor(azar() * 1e9);
      pares.push([id, q]);
    }
    assert.deepEqual(balancePares(planos(pares), sustanciaLibro), balancePares(pares, sustanciaLibro), `caso ${caso}`);
  }
});

test('balancePares plano rechaza cantidades y sustancias corruptas igual que la ruta bigint', () => {
  const malos: [number, number][][] = [
    [[1, Number.NaN]], [[1, Number.POSITIVE_INFINITY]], [[1, -5]], [[1, 1.5]], [[0, -1]], [[0, Number.NaN]],
    [[1, 2 ** 60]], [[-1, 3]], [[1.5, 3]], [[99, 3]], [[2 ** 33, 1]],
  ];
  for (const pares of malos) {
    assert.throws(() => balancePares(pares, sustanciaLibro), Error, `iterable ${JSON.stringify(pares)}`);
    assert.throws(() => balancePares(planos(pares), sustanciaLibro), Error, `plano ${JSON.stringify(pares)}`);
  }
  assert.throws(() => balancePares({ id: new Float64Array(1), q: new Float64Array(1), n: 2 }, sustanciaLibro), /Pares de materia inválidos/);
  assert.throws(() => balancePares({ id: new Float64Array(1), q: new Float64Array(1), n: -1 }, sustanciaLibro), /Pares de materia inválidos/);
});

test('balanceDoble rechaza una sustancia con átomos no enteros o energía insegura en vez de redondearla', () => {
  const rota = { id: 1, atomos: Float64Array.from({ length: NE }, (_, e) => (e === 0 ? 1.5 : 0)), energia: -1 } as unknown as Sustancia;
  const out = new Float64Array(NE + 1);
  assert.throws(() => balanceDoble([1], [3], 1, () => rota, out), /Sustancia inválida/);
  assert.throws(() => balancePares([[1, 3]], () => rota), RangeError, 'la ruta bigint también la rechaza');
  const insegura = { ...sustanciasLibro[0]!, energia: 2 ** 60 } as Sustancia;
  assert.throws(() => balancePares(planos([[1, 3]]), () => insegura), /energía de enlace/);
  assert.throws(() => balancePares([[1, 3]], () => insegura), /energía de enlace/);
});

test('balancePares es reentrante: un resolvedor que pide otro balance no pisa el saldo exterior', () => {
  const pares = planos([[1, 3], [2, 5], [0, 11]]), interiores = planos([[3, 7], [4, 2]]);
  const esperado = balancePares(pares, sustanciaLibro), esperadoInterior = balancePares(interiores, sustanciaLibro);
  let anidados = 0;
  const resolvedor = (id: number) => {
    // Cada resolución pide un balance completo antes de devolver la sustancia (p. ej. una química que valida otra).
    anidados++;
    assert.deepEqual(balancePares(interiores, sustanciaLibro), esperadoInterior);
    return sustanciaLibro(id);
  };
  assert.deepEqual(balancePares(pares, resolvedor), esperado);
  assert.ok(anidados >= 2, 'el resolvedor anidó llamadas');
  assert.deepEqual(balancePares(pares, sustanciaLibro), esperado, 'tras anidar, el búfer compartido sigue libre');
  assert.throws(() => balancePares(planos([[1, Number.NaN]]), sustanciaLibro), Error);
  assert.deepEqual(balancePares(pares, sustanciaLibro), esperado, 'y tras un error dentro, también');
});

// ── vistaCuerpo y sedFauna: una lectura por lote frente a las lecturas por llamada ──────────────────────────

const m = materiaReal({ capacidad: 1024 });
after(() => m.cerrar());
const c = {
  tick: 100, hilo: 0, materia: m.arena, quimica: m.quimica, libro: m.libro, azar: azarSembrado(3),
  globales: { registro: new RegistroContenido(1), lugares: new Map(), comunidades: new Map(), version: 0 },
  terreno: { duenoChunk: Int16Array.of(0), chunkDe: (celda: number) => celda >> 8 },
  buzon: { enviar: () => {} }, id: () => 1,
} as unknown as CtxLeyMateria;
entorno.sustancias = () => m.S as unknown as ReturnType<typeof entorno.sustancias>;
const vistaVacia = (): VistaCuerpo => ({ hambre: 0, sed: 0, energia: 0, salud: 0, masa: 0, carga: 0, T: 0 });

/** Las cuentas de antes (`masaLote`, `reservaJ`, `cuantos`, `temperaturaLote`), lote a lote. */
function referencia(cuerpo: Cuerpo) {
  const a = m.arena, q = m.quimica, S = m.S, p = plantillaHumana(c);
  const tejido = masaLote(c, cuerpo.tejido), hay = tejido > 0, j = reservaJ(c, cuerpo);
  let masaMg = 0;
  for (const t of p.partes) masaMg += t.nu * q.sustancia(t.id).masa;
  let u = Infinity;
  for (const t of p.partes) u = Math.min(u, a.cuantos(cuerpo.tejido, t.id) / t.nu);
  const ids = new Uint32Array(64), n = a.especies(cuerpo.tejido, ids);
  let atomos = 0;
  for (let i = 0; i < n; i++) atomos += a.cuantos(cuerpo.tejido, ids[i]!) * q.sustancia(ids[i]!).atomos.reduce((s, v) => s + v, 0);
  let marco = 0, aguaPorUnidad = 0;
  for (const { id, nu } of p.partes) {
    if (id === S.H2O) aguaPorUnidad = nu;
    else marco = Math.max(marco, a.cuantos(cuerpo.tejido, id) / nu);
  }
  const clamp01 = (x: number) => (x > 0 ? (x < 1 ? x : 1) : 0);
  const sed = !(tejido > 0) ? 1 : clamp01(1 + (Math.max(0, Math.floor(marco * aguaPorUnidad) - a.cuantos(cuerpo.tejido, S.H2O))
    - (a.cuantos(cuerpo.reserva, S.H2O) + a.cuantos(cuerpo.digestivo, S.H2O)) / (1 + REPARTO_AGUA_TUBO))
    / (AGUA_OBJETIVO_KG_KG * tejido / (q.sustancia(S.H2O).masa * 1e-6)));
  return {
    masa: tejido + masaLote(c, cuerpo.reserva) + masaLote(c, cuerpo.digestivo),
    T: atomos > 0 ? a.calor(cuerpo.tejido) / (CAPACIDAD_ATOMO * atomos) : 0,
    hambre: hay ? 1 - clamp01(j / (RESERVA_OBJETIVO_J_KG * tejido)) : 1,
    sed: hay ? 1 - clamp01(a.cuantos(cuerpo.reserva, S.H2O) * q.sustancia(S.H2O).masa * 1e-6 / (AGUA_OBJETIVO_KG_KG * tejido)) : 1,
    salud: clamp01(u * masaMg * 1e-6 / p.masaAdulta),
    sedFauna: sed,
  };
}

/** La misma arena tras una fachada que no es `ArenaLotes`: `vistaCuerpo` lee el calor aparte. */
const fachada = (a: ArenaMateria): ArenaMateria => ({
  especies: (l: LoteRef, ids: Uint32Array, q?: Float64Array) => a.especies(l, ids, q),
  cuantos: (l: LoteRef, id: number) => a.cuantos(l, id), calor: (l: LoteRef) => a.calor(l),
}) as unknown as ArenaMateria;

test('vistaCuerpo y sedFauna con una lectura por lote dan lo mismo bit a bit que las lecturas por llamada', () => {
  const humana = plantillaHumana(c);
  const cuerpos = [
    fundarCuerpo(c, humana.id, 60, 1, 1), fundarCuerpo(c, humana.id, 30, 0.25, 0.5), fundarCuerpo(c, humana.id, 4, 0, 0),
    fundarCuerpo(c, humana.id, 75, 0.9, 0.1),
  ];
  for (const [i, cuerpo] of cuerpos.entries()) {
    const ref = referencia(cuerpo), v = vistaCuerpo(c, cuerpo, vistaVacia());
    for (const k of ['masa', 'T', 'hambre', 'sed', 'salud'] as const) assert.ok(Object.is(v[k], ref[k]), `cuerpo ${i}: ${k} ${v[k]} ≠ ${ref[k]}`);
    assert.ok(Object.is(sedFauna(c, cuerpo), ref.sedFauna), `cuerpo ${i}: sedFauna`);
    const otra = vistaCuerpo({ ...c, materia: fachada(m.arena) } as CtxLeyMateria, cuerpo, vistaVacia());
    assert.deepEqual(otra, v, `cuerpo ${i}: misma vista sin ArenaLotes`);
  }
});

test('vistaCuerpo tras una fachada pide calor() solo si el tejido tiene átomos (como temperaturaLote)', () => {
  const humana = plantillaHumana(c), cuerpo = fundarCuerpo(c, humana.id, 10, 1, 1);
  const vacio = m.lote({}, 300, Rol.Objeto), sinTejido = { ...cuerpo, tejido: vacio } as Cuerpo;
  const pedidos: LoteRef[] = [];
  const base = fachada(m.arena), contadora = { ...base, calor: (l: LoteRef) => { pedidos.push(l); return base.calor(l); } } as ArenaMateria;
  const ctx = { ...c, materia: contadora } as CtxLeyMateria;
  const v = vistaCuerpo(ctx, sinTejido, vistaVacia());
  assert.equal(v.T, 0);
  assert.deepEqual(pedidos, [], 'sin átomos no se pide el calor');
  const lleno = vistaCuerpo(ctx, cuerpo, vistaVacia());
  assert.deepEqual(pedidos, [cuerpo.tejido], 'con átomos, una vez y del tejido');
  assert.deepEqual(lleno, vistaCuerpo(c, cuerpo, vistaVacia()));
});

test('vistaCuerpo de un cuerpo sin tejido: todo lo que falta, falta entero', () => {
  const humana = plantillaHumana(c), cuerpo = fundarCuerpo(c, humana.id, 10, 1, 1);
  const vacio = m.lote({}, 300, Rol.Objeto);
  const sinTejido = { ...cuerpo, tejido: vacio } as Cuerpo;
  const v = vistaCuerpo(c, sinTejido, vistaVacia()), ref = referencia(sinTejido);
  assert.equal(v.hambre, 1);
  assert.equal(v.sed, 1);
  assert.equal(v.energia, 0);
  assert.equal(v.salud, 0);
  assert.equal(v.T, 0);
  assert.ok(Object.is(v.masa, ref.masa));
  assert.equal(sedFauna(c, sinTejido), 1);
});

// ── formaDeCodigo: tabla de longitudes y hueco sin armar la forma ──────────────────────────────────────────

test('formaDeCodigo y huecoDeCodigo dan los mismos dobles que la fórmula de siempre', async () => {
  const { formaDeCodigo, huecoDeCodigo, codigoForma } = await import('../src/shared/materia.js');
  const referencia = (codigo: number) => {
    const campo = (i: number) => Math.floor(codigo / 64 ** i) % 64;
    const longitud = (q: number) => q === 0 ? 0 : 0.001 * 2 ** ((q - 1) / 3);
    return { largo: longitud(campo(0)), ancho: longitud(campo(1)), grueso: longitud(campo(2)), hueco: campo(3) / 63, filo: campo(4) / 63 };
  };
  const azar = azarSembrado(9);
  const codigos = [0, 1, 63, 64 ** 5 - 1, codigoForma({ largo: 1.2, ancho: 0.3, grueso: 0.05, hueco: 0.4, filo: 0.9 })];
  for (let i = 0; i < 2_000; i++) codigos.push(Math.floor(azar() * 64 ** 5));
  // Fuera de 0..63 por campo: la fórmula, nunca `undefined`.
  codigos.push(-1, -(64 ** 3) - 5, Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY, 64 ** 5 + 3, 2.5);
  for (const codigo of codigos) {
    const f = formaDeCodigo(codigo), r = referencia(codigo);
    for (const k of ['largo', 'ancho', 'grueso', 'hueco', 'filo'] as const) {
      assert.ok(Object.is(f[k], r[k]), `${codigo}.${k}: ${f[k]} ≠ ${r[k]}`);
      assert.equal(typeof f[k], 'number', `${codigo}.${k}`);
    }
    assert.ok(Object.is(huecoDeCodigo(codigo), r.hueco), `${codigo}.hueco`);
  }
});
