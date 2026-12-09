/**
 * V32 T04b · Rutas rápidas de `ArenaLotes` (traslado de una sustancia leyendo las columnas, escritura en sitio con
 * desborde): el resultado es EXACTAMENTE el de la ruta general y el de un oráculo independiente —mismas cantidades,
 * mismo orden de sustancias, mismo reparto del calor y 0 de diferencia en el balance—, también con más de 8 sustancias
 * en el origen o en el destino, al vaciar una ranura, al insertar una sustancia nueva, con el calor en bigint, entre
 * bloques distintos y tras crecer el SAB. Con `verificar` cada escritura comprueba la compacidad de las ranuras.
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import { NE } from '../src/shared/naturaleza.js';
import { ArenaLotes, LOTES_POR_BLOQUE } from '../src/world/materia/arena.js';
import { slotDe } from '../src/world/motor/contratos.js';
import { PageArena } from '../src/world/soa/arena.js';
import { Parte, Rol, libroVacio, type Ecuacion, type Libro, type LoteRef, type ServicioQuimico, type Sustancia } from '../src/world/materia/tipos.js';

function sustancia(id: number, atomos: readonly number[], energia: number): Sustancia {
  const a = new Uint8Array(NE);
  for (let e = 0; e < atomos.length; e++) a[e] = atomos[e]!;
  return {
    id: id as Sustancia['id'], clase: 0 as Sustancia['clase'], enlaces: new Uint16Array(0), atomos: a,
    masa: 1, energia, prop: {
      r: 1, dMedia: 1, tFusion: 273, tEbullicion: 373, qOxidacion: 0, dureza: 0,
      tenacidad: 0, flexibilidad: 0, polaridad: 0, densidad: 1, color: 0x888888,
    },
  };
}
const SUSTANCIAS: Sustancia[] = [
  sustancia(1, [2], 0), sustancia(2, [0, 2], 0), sustancia(3, [2, 2], -100), sustancia(4, [1], 0),
  sustancia(5, [0, 0, 3], -30), sustancia(6, [0, 1, 1], 10),
  sustancia(7, [0, 0, 0, 1], 0), sustancia(8, [0, 0, 0, 2], 0), sustancia(9, [0, 0, 0, 3], 0),
  sustancia(10, [0, 0, 0, 4], 0), sustancia(11, [0, 0, 0, 5], 0), sustancia(12, [0, 0, 0, 6], 0),
];
const atomosDe = (id: number): number => SUSTANCIAS[id - 1]!.atomos.reduce((s, n) => s + n, 0);
const quimica: ServicioQuimico = {
  internar: () => { throw new Error('Solo lectura'); },
  sustancia(id) {
    const s = SUSTANCIAS[id - 1];
    assert.ok(s, `Sustancia desconocida: ${id}`);
    return s;
  },
  reaccion: () => null,
};
const t = (id: number, nu: number) => ({ id: id as never, nu });
const E_FORMA: Ecuacion = { entradas: [t(1, 1), t(2, 1)], salidas: [t(3, 1)], dH: -100 };
const E_ROTA: Ecuacion = { entradas: [t(3, 1)], salidas: [t(1, 1), t(2, 1)], dH: 100 };
const E_ALTA: Ecuacion = { entradas: [t(7, 1), t(8, 1)], salidas: [t(9, 1)], dH: 0 }; // sustancias del desborde
const E_BAJA: Ecuacion = { entradas: [t(11, 1)], salidas: [t(8, 1), t(9, 1)], dH: 0 };

function crearArena(op: { verificar?: boolean; bloques?: number } = {}) {
  const bloques = op.bloques ?? 4;
  const lotes = new PageArena(4096), desborde = new PageArena(4096), paginas = new PageArena(16);
  const duenoChunk = new Int16Array(new SharedArrayBuffer(16 * Int16Array.BYTES_PER_ELEMENT));
  const arena = new ArenaLotes({
    lotes, desborde, paginas, hilo: 0, quimica, terreno: { chunkDe: c => Math.floor(c / 256), duenoChunk },
    agua: 1 as never, digerible: s => s.id === 2 ? 5 : 0, verificar: op.verificar ?? false,
  });
  lotes.prepararF0(bloques * LOTES_POR_BLOQUE, LOTES_POR_BLOQUE);
  desborde.prepararF0(1024, 1);
  paginas.prepararF0(4, 1);
  for (let p = 0; p < 4; p++) paginas.reserve();
  return { arena, lotes, desborde };
}

// ── Oráculo: orden de sustancias como la Lista de la arena (nueva al final, la que llega a 0 sale y corre) ──
interface LoteOraculo { orden: number[]; q: Map<number, number>; calor: number }
const loteVacio = (): LoteOraculo => ({ orden: [], q: new Map(), calor: 0 });
function oraSumar(l: LoteOraculo, id: number, delta: number): void {
  if (id === 0) { l.calor += delta; assert.ok(l.calor >= 0); return; }
  const total = (l.q.get(id) ?? 0) + delta;
  assert.ok(total >= 0);
  if (total === 0) { if (l.q.has(id)) { l.q.delete(id); l.orden.splice(l.orden.indexOf(id), 1); } }
  else { if (!l.q.has(id)) l.orden.push(id); l.q.set(id, total); }
}
const oraAtomos = (l: LoteOraculo): number => l.orden.reduce((a, id) => a + l.q.get(id)! * atomosDe(id), 0);
function oraSeleccion(l: LoteOraculo, parte: number, esp: number, cuantos: number): [number, number][] {
  const tomadas: [number, number][] = [];
  let faltan = cuantos, tomados = 0;
  const atomos = oraAtomos(l);
  for (const id of l.orden) {
    const coincide = parte === Parte.Todo ? true : parte === Parte.Exacta ? id === esp
      : parte === Parte.Agua ? id === 1 : id === 2;
    if (parte === Parte.Todo) { tomadas.push([id, l.q.get(id)!]); tomados += l.q.get(id)! * atomosDe(id); }
    else if (coincide && faltan > 0) {
      const n = Math.min(l.q.get(id)!, faltan);
      faltan -= n;
      tomadas.push([id, n]);
      tomados += n * atomosDe(id);
    }
  }
  if (parte === Parte.Todo) return [...tomadas, ...(l.calor ? [[0, l.calor] as [number, number]] : [])];
  if (l.calor && tomados) tomadas.push([0, Math.floor(l.calor * tomados / atomos)]);
  return tomadas;
}
function oraMover(de: LoteOraculo, a: LoteOraculo, tomadas: [number, number][]): void {
  for (const [id, q] of tomadas) { oraSumar(de, id, -q); oraSumar(a, id, q); }
}
function balanceDe(lotes: Iterable<LoteOraculo>): bigint[] {
  const total = Array<bigint>(NE + 1).fill(0n);
  for (const l of lotes) {
    total[NE] = total[NE]! + BigInt(l.calor);
    for (const id of l.orden) {
      const s = SUSTANCIAS[id - 1]!, q = BigInt(l.q.get(id)!);
      for (let e = 0; e < NE; e++) total[e] = total[e]! + q * BigInt(s.atomos[e]!);
      total[NE] = total[NE]! + q * BigInt(s.energia);
    }
  }
  return total;
}
function sumarBalance(total: bigint[], pares: Iterable<[number, number]>, signo: 1n | -1n): void {
  for (const [id, q] of pares) {
    if (id === 0) { total[NE] = total[NE]! + signo * BigInt(q); continue; }
    const s = SUSTANCIAS[id - 1]!;
    for (let e = 0; e < NE; e++) total[e] = total[e]! + signo * BigInt(q) * BigInt(s.atomos[e]!);
    total[NE] = total[NE]! + signo * BigInt(q) * BigInt(s.energia);
  }
}
const pares = (lista: readonly (readonly [number, number])[]): Float64Array =>
  Float64Array.from(lista.flatMap(([id, q]) => [id, q]));
const listaDe = (plano: Float64Array): [number, number][] => {
  const out: [number, number][] = [];
  for (let i = 0; i < plano.length; i += 2) out.push([plano[i]!, plano[i + 1]!]);
  return out;
};

function comprobarLote(arena: ArenaLotes, ref: LoteRef, ora: LoteOraculo): void {
  const ids = new Uint32Array(32), cants = new Float64Array(32);
  const n = arena.especies(ref, ids, cants);
  assert.deepEqual([...ids.subarray(0, n)], ora.orden, `orden de sustancias de ${ref}`);
  for (let k = 0; k < n; k++) assert.equal(cants[k], ora.q.get(ids[k]!), `cuantos de ${ids[k]} en ${ref}`);
  for (const s of SUSTANCIAS) assert.equal(arena.cuantos(ref, s.id), ora.q.get(s.id) ?? 0);
  assert.equal(arena.calor(ref), ora.calor);
}

function azarDe(semilla: number): () => number {
  let s = semilla >>> 0;
  return () => {
    s ^= s << 13; s ^= s >>> 17; s ^= s << 5;
    return (s >>> 0) / 4294967296;
  };
}

/** Cuenta cuántas veces `moverDirecto` resolvió el traslado y cuántas lo cedió a la ruta general. */
function vigilarDirecto(ctx: test.TestContext): { directo: number; cedido: number } {
  const cuenta = { directo: 0, cedido: 0 };
  const prototipo = ArenaLotes.prototype as unknown as Record<string, (this: unknown, ...a: unknown[]) => number>;
  const original = prototipo.moverDirecto!;
  ctx.mock.method(prototipo, 'moverDirecto', function(this: unknown, ...a: unknown[]) {
    const r = original.apply(this, a);
    if (r >= 0) cuenta.directo++; else cuenta.cedido++;
    return r;
  });
  return cuenta;
}

const pedido = (parte: number, esp: number, cuantos: number) => ({ parte, esp: esp as never, cuantos, kappa: null }) as never;

for (const semilla of [51926, 7, 99173]) {
  test(`batería aleatoria con desborde (semilla ${semilla}): ranura, desborde, vaciado, inserción y calor exactos frente al oráculo`, ctx => {
    const cuenta = vigilarDirecto(ctx);
    const { arena } = crearArena({ verificar: true });
    const libro: Libro = libroVacio();
    const refs: LoteRef[] = [arena.nuevo(Rol.Suelo, 0, 0), arena.nuevo(Rol.Tejido, -1, 0), arena.nuevo(Rol.Reserva, 1, 0), arena.nuevo(Rol.Suelo, 2, 0)];
    const ora: LoteOraculo[] = refs.map(loteVacio);
    const neto = Array<bigint>(NE + 1).fill(0n);
    const azar = azarDe(semilla);
    const comprobarTodo = () => {
      for (let i = 0; i < refs.length; i++) comprobarLote(arena, refs[i]!, ora[i]!);
      assert.deepEqual(arena.saldo(), balanceDe(ora), 'saldo de lotes frente al oráculo');
      assert.deepEqual(balanceDe(ora), neto, 'lotes frente a fuentes − sumideros');
    };
    const siembra = (i: number, ids: number[]) => {
      const dados: [number, number][] = [...ids.map((id): [number, number] => [id, 20 + Math.floor(azar() * 180)]), [0, 4000 + Math.floor(azar() * 9000)]];
      arena.fuente(refs[i]!, pares(dados), libro);
      for (const [id, q] of dados) oraSumar(ora[i]!, id, q);
      sumarBalance(neto, dados, 1n);
    };
    siembra(0, [1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);          // 10 sustancias: 2 en el desborde
    siembra(1, [12, 11, 10, 9, 8, 7, 6, 5, 4, 3, 2, 1]);  // 12: 4 en el desborde y otro orden
    siembra(2, [2, 5, 9]);                                 // sin desborde
    siembra(3, [3, 1, 4, 7, 12, 2, 6, 8, 9]);              // 9: una en el desborde
    comprobarTodo();
    for (let paso = 0; paso < 700; paso++) {
      const op = Math.floor(azar() * 9);
      const i = Math.floor(azar() * refs.length);
      const j = (i + 1 + Math.floor(azar() * (refs.length - 1))) % refs.length;
      const esp = 1 + Math.floor(azar() * 12);
      const cuantos = azar() < 0.2 ? 150 + Math.floor(azar() * 300) : Math.floor(azar() * 60);
      if (op <= 1) { // moverParte Exacta (la ruta que más se usa en el motor)
        const tomadas = oraSeleccion(ora[i]!, Parte.Exacta, esp, cuantos);
        const movidos = arena.moverParte(refs[i]!, refs[j]!, pedido(Parte.Exacta, esp, cuantos));
        assert.equal(movidos, tomadas.filter(([id]) => id !== 0).reduce((s, [, q]) => s + q, 0));
        oraMover(ora[i]!, ora[j]!, tomadas);
      } else if (op === 2) { // mover sin calor
        const usar = Math.min(cuantos, ora[i]!.q.get(esp) ?? 0);
        assert.equal(arena.mover({ de: refs[i]!, a: refs[j]!, esp: esp as never, cuantos }), usar);
        if (usar) { oraSumar(ora[i]!, esp, -usar); oraSumar(ora[j]!, esp, usar); }
      } else if (op === 3) { // moverParte Agua / Digerible / Todo
        const parte = [Parte.Agua, Parte.Digerible, Parte.Agua, Parte.Todo][Math.floor(azar() * 4)]!;
        const tomadas = oraSeleccion(ora[i]!, parte, esp, cuantos);
        const movidos = arena.moverParte(refs[i]!, refs[j]!, pedido(parte, esp, cuantos));
        assert.equal(movidos, tomadas.filter(([id]) => id !== 0).reduce((s, [, q]) => s + q, 0));
        oraMover(ora[i]!, ora[j]!, tomadas);
      } else if (op === 4) { // aplicar, con ecuaciones sobre sustancias del desborde
        const e = [E_FORMA, E_ROTA, E_ALTA, E_BAJA, E_ALTA][Math.floor(azar() * 5)]!;
        let veces = cuantos % 9;
        for (const x of e.entradas) veces = Math.min(veces, Math.floor((ora[i]!.q.get(x.id) ?? 0) / x.nu));
        if (e.dH > 0) veces = Math.min(veces, Math.floor(ora[i]!.calor / e.dH));
        assert.equal(arena.aplicar(refs[i]!, e, cuantos % 9), veces);
        if (veces) {
          for (const x of e.entradas) oraSumar(ora[i]!, x.id, -veces * x.nu);
          for (const x of e.salidas) oraSumar(ora[i]!, x.id, veces * x.nu);
          ora[i]!.calor -= veces * e.dH;
        }
      } else if (op === 5) { // fuente y sumidero declarados (asentar en sitio con desborde)
        const dados: [number, number][] = [[esp, 1 + cuantos], [0, cuantos * 3]];
        arena.fuente(refs[i]!, pares(dados), libro);
        for (const [id, q] of dados) oraSumar(ora[i]!, id, q);
        sumarBalance(neto, dados, 1n);
        const pedidoS: [number, number][] = [[esp, cuantos], [0, cuantos]];
        const salio = listaDe(arena.sumidero(refs[i]!, pares(pedidoS), libro));
        const esperado: [number, number][] = pedidoS
          .map(([id, q]): [number, number] => [id, Math.min(q, id === 0 ? ora[i]!.calor : ora[i]!.q.get(id) ?? 0)])
          .filter(([, q]) => q > 0);
        assert.deepEqual(salio, esperado);
        for (const [id, q] of salio) oraSumar(ora[i]!, id, -q);
        sumarBalance(neto, salio, -1n);
      } else if (op === 6) { // garantizar y abonar
        const tomadas = oraSeleccion(ora[i]!, Parte.Exacta, esp, cuantos);
        const garantia = listaDe(arena.garantizar(refs[i]!, pedido(Parte.Exacta, esp, cuantos), libro));
        assert.deepEqual(garantia, tomadas.filter(([, q]) => q > 0));
        for (const [id, q] of garantia) oraSumar(ora[i]!, id, -q);
        arena.abonar(refs[j]!, pares(garantia), libro);
        for (const [id, q] of garantia) oraSumar(ora[j]!, id, q);
      } else if (op === 7) { // moverCalor
        const usar = Math.min(cuantos * 10, ora[i]!.calor);
        assert.equal(arena.moverCalor(refs[i]!, refs[j]!, cuantos * 10), usar);
        ora[i]!.calor -= usar; ora[j]!.calor += usar;
      } else { // el mismo lote como destino: no se mueve nada
        const antes = structuredClone(ora[i]!);
        assert.equal(arena.moverParte(refs[i]!, refs[i]!, pedido(Parte.Exacta, esp, cuantos)), 0);
        assert.equal(arena.mover({ de: refs[i]!, a: refs[i]!, esp: esp as never, cuantos }), 0);
        assert.deepEqual(ora[i]!, antes);
      }
      comprobarTodo();
    }
    // La batería recorre las dos salidas: traslado directo y cesión a la ruta general (vaciado o sustancia nueva).
    assert.ok(cuenta.directo > 100, `traslados directos: ${cuenta.directo}`);
    assert.ok(cuenta.cedido > 20, `cedidos a la ruta general: ${cuenta.cedido}`);
  });
}

// ── Casos puntuales ──────────────────────────────────────────────────────────────────────────────────────

function dosLotes(origen: [number, number][], destino: [number, number][], calorO: number, calorD: number) {
  const { arena } = crearArena({ verificar: true });
  const libro = libroVacio();
  const a = arena.nuevo(Rol.Suelo, 0, 0), b = arena.nuevo(Rol.Suelo, 1, 0);
  arena.fuente(a, pares([...origen, [0, calorO]]), libro);
  arena.fuente(b, pares([...destino, [0, calorD]]), libro);
  const oa = loteVacio(), ob = loteVacio();
  for (const [id, q] of [...origen, [0, calorO] as [number, number]]) oraSumar(oa, id, q);
  for (const [id, q] of [...destino, [0, calorD] as [number, number]]) oraSumar(ob, id, q);
  return { arena, a, b, oa, ob };
}
const veinte = (n: number, k = 100): [number, number][] => Array.from({ length: n }, (_, i): [number, number] => [i + 1, k + i]);

test('una sustancia del desborde del origen y del destino se traslada con su parte del calor, sin tocar el resto', ctx => {
  const cuenta = vigilarDirecto(ctx);
  const { arena, a, b, oa, ob } = dosLotes(veinte(11), veinte(10, 40), 12345, 678);
  const tomadas = oraSeleccion(oa, Parte.Exacta, 10, 55);
  assert.equal(arena.moverParte(a, b, pedido(Parte.Exacta, 10, 55)), 55);
  oraMover(oa, ob, tomadas);
  comprobarLote(arena, a, oa); comprobarLote(arena, b, ob);
  assert.equal(cuenta.directo, 1);
  assert.equal(cuenta.cedido, 0);
  assert.ok(tomadas.some(([id, q]) => id === 0 && q > 0), 'el calor proporcional no es 0');
});

test('vaciar una sustancia del origen compacta ranuras y desborde en el orden de la Lista (ruta general)', ctx => {
  const cuenta = vigilarDirecto(ctx);
  const { arena, a, b, oa, ob } = dosLotes(veinte(11), veinte(3, 5), 999, 1);
  for (const esp of [3, 11, 1]) { // ranura intermedia, última del desborde y primera
    const hay = oa.q.get(esp)!;
    const tomadas = oraSeleccion(oa, Parte.Exacta, esp, hay + 50);
    assert.equal(arena.moverParte(a, b, pedido(Parte.Exacta, esp, hay + 50)), hay);
    oraMover(oa, ob, tomadas);
    comprobarLote(arena, a, oa); comprobarLote(arena, b, ob);
  }
  assert.equal(cuenta.directo, 0);
  assert.equal(cuenta.cedido, 3);
  assert.deepEqual(arena.saldo(), balanceDe([oa, ob]));
});

test('una sustancia que falta en el destino se inserta al final (ruta general); si ya está, el traslado es directo', ctx => {
  const cuenta = vigilarDirecto(ctx);
  const { arena, a, b, oa, ob } = dosLotes(veinte(12), [[1, 5], [2, 5], [3, 5], [4, 5], [5, 5], [6, 5], [7, 5], [8, 5], [9, 5]], 5000, 300);
  for (const esp of [12, 11, 9, 2]) {
    const tomadas = oraSeleccion(oa, Parte.Exacta, esp, 7);
    assert.equal(arena.moverParte(a, b, pedido(Parte.Exacta, esp, 7)), 7);
    oraMover(oa, ob, tomadas);
    comprobarLote(arena, a, oa); comprobarLote(arena, b, ob);
  }
  assert.deepEqual(ob.orden.slice(-2), [12, 11], 'las nuevas van al final y en el orden en que llegaron');
  assert.equal(cuenta.cedido, 2);
  assert.equal(cuenta.directo, 2);
});

test('mover sin calor: del desborde al desborde, recorta a las existencias y la sustancia ausente no mueve nada', ctx => {
  const cuenta = vigilarDirecto(ctx);
  const { arena, a, b, oa, ob } = dosLotes(veinte(12), veinte(12, 7), 5000, 300);
  assert.equal(arena.mover({ de: a, a: b, esp: 11 as never, cuantos: 4 }), 4);
  oraSumar(oa, 11, -4); oraSumar(ob, 11, 4);
  assert.equal(arena.mover({ de: a, a: b, esp: 12 as never, cuantos: 0 }), 0);
  assert.equal(arena.mover({ de: a, a: b, esp: 12 as never, cuantos: 1e9 }), oa.q.get(12)!);
  oraSumar(ob, 12, oa.q.get(12)!); oraSumar(oa, 12, -oa.q.get(12)!);
  assert.equal(arena.mover({ de: a, a: b, esp: 12 as never, cuantos: 5 }), 0, 'ya no hay');
  comprobarLote(arena, a, oa); comprobarLote(arena, b, ob);
  assert.equal(cuenta.directo, 3);
  assert.equal(cuenta.cedido, 1);
  assert.equal(oa.calor, 5000, 'mover no lleva calor');
});

test('cuando los átomos del lote pasan de 2^53 el reparto del calor sigue en bigint y es exacto', ctx => {
  const cuenta = vigilarDirecto(ctx);
  const grande = 2 ** 48;
  const { arena, a, b } = dosLotes([[12, grande], [11, grande], [9, 10]], [[12, 3], [9, 3]], 3_000_000_007, 11);
  const calorO = 3_000_000_007, mover = 2 ** 47;
  const atomosO = BigInt(grande) * 6n + BigInt(grande) * 5n + 30n;
  const esperado = Number(BigInt(calorO) * (BigInt(mover) * 6n) / atomosO);
  assert.equal(arena.moverParte(a, b, pedido(Parte.Exacta, 12, mover)), mover);
  assert.equal(arena.calor(a), calorO - esperado);
  assert.equal(arena.calor(b), 11 + esperado);
  assert.equal(arena.cuantos(a, 12), grande - mover);
  assert.equal(arena.cuantos(b, 12), 3 + mover);
  assert.equal(cuenta.directo, 0, 'no es de la ruta directa: pasa por bigint');
  assert.equal(cuenta.cedido, 1);
});

test('pedido inválido o del mismo lote: lanza o devuelve 0 antes de escribir', () => {
  const { arena, a, b, oa, ob } = dosLotes(veinte(10), veinte(10), 100, 100);
  assert.throws(() => arena.moverParte(a, b, pedido(Parte.Exacta, 3, -1)), /Cuantos solicitados/);
  assert.throws(() => arena.moverParte(a, b, pedido(Parte.Exacta, 3, Number.NaN)), /Cuantos solicitados/);
  assert.equal(arena.moverParte(a, a, pedido(Parte.Exacta, 3, 5)), 0);
  assert.equal(arena.moverParte(a, b, pedido(Parte.Exacta, 0, 5)), 0, 'la sustancia 0 no es materia');
  assert.equal(arena.moverParte(a, b, pedido(Parte.Exacta, 99 as never, 5)), 0, 'sustancia que el lote no tiene');
  comprobarLote(arena, a, oa); comprobarLote(arena, b, ob);
});

test('entre bloques físicos distintos y tras crecer el SAB en F0, los traslados directos siguen exactos', ctx => {
  const cuenta = vigilarDirecto(ctx);
  const { arena, lotes } = crearArena({ verificar: true, bloques: 2 });
  const libro = libroVacio();
  const refs: LoteRef[] = [];
  for (let i = 0; i < 2 * LOTES_POR_BLOQUE; i++) refs.push(arena.nuevo(Rol.Tejido, -1, 0));
  const primero = refs[3]!, ultimo = refs[refs.length - 1]!;
  assert.ok((slotDe(ultimo) >>> 8) !== (slotDe(primero) >>> 8), 'bloques distintos');
  const oa = loteVacio(), ob = loteVacio();
  for (const [lote, ora, k] of [[primero, oa, 100], [ultimo, ob, 40]] as const) {
    const dados: [number, number][] = [...veinte(11, k), [0, 777]];
    arena.fuente(lote, pares(dados), libro);
    for (const [id, q] of dados) oraSumar(ora, id, q);
  }
  const mueve = (de: LoteRef, a: LoteRef, od: LoteOraculo, oA: LoteOraculo, esp: number, n: number) => {
    const tomadas = oraSeleccion(od, Parte.Exacta, esp, n);
    assert.equal(arena.moverParte(de, a, pedido(Parte.Exacta, esp, n)), n);
    oraMover(od, oA, tomadas);
  };
  mueve(primero, ultimo, oa, ob, 10, 9);
  // El SAB crece: un lote nuevo cae en el bloque 2 y recibe de otro de los viejos (vista recreada sobre la marcha).
  lotes.prepararF0(2 * LOTES_POR_BLOQUE, LOTES_POR_BLOQUE);
  const nuevo = arena.nuevo(Rol.Tejido, -1, 0);
  assert.ok((slotDe(nuevo) >>> 8) >= 2);
  const on = loteVacio();
  arena.fuente(nuevo, pares([...veinte(10, 3), [0, 5]]), libro);
  for (const [id, q] of [...veinte(10, 3), [0, 5] as [number, number]]) oraSumar(on, id, q);
  mueve(ultimo, nuevo, ob, on, 9, 11);
  mueve(nuevo, primero, on, oa, 10, 2);
  comprobarLote(arena, primero, oa); comprobarLote(arena, ultimo, ob); comprobarLote(arena, nuevo, on);
  assert.equal(cuenta.cedido, 0);
  assert.equal(cuenta.directo, 3);
  assert.deepEqual(arena.saldo(), balanceDe([oa, ob, on]));
});
