/**
 * V32 T04a-2 · Paridad exacta de la capa densa de `ArenaLotes`: cada operación (cuantos, especies, moverParte,
 * transferir, aplicar, garantizar/abonar, fuente/sumidero, checkpoint y cesión entre dueños) da los mismos
 * cuantos, el mismo orden de especies y el mismo calor que un oráculo independiente, con 0 de diferencia en el
 * balance de conservación, y la vista densa (`vistaDensa`) refleja las columnas tras cada operación.
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import { NE } from '../src/shared/naturaleza.js';
import { ArenaLotes, LOTES_POR_BLOQUE } from '../src/world/materia/arena.js';
import { slotDe } from '../src/world/motor/contratos.js';
import { PageArena } from '../src/world/soa/arena.js';
import { MundoMaterial, totalesVacios, type Forzamiento } from '../src/world/materia/mundo.js';
import { Parte, Rol, libroVacio, type Ecuacion, type Libro, type LoteRef, type ServicioQuimico, type Sustancia } from '../src/world/materia/tipos.js';
import { createWorld } from '../src/world/mundo/crear.js';
import { crearServicioQuimico } from '../src/world/materia/servicio.js';
import type { Tile } from '../src/shared/types.js';

// Sustancias de juguete: átomos y energía elegidos para ecuaciones balanceadas exactas.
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

const E_FORMA: Ecuacion = { entradas: [{ id: 1 as never, nu: 1 }, { id: 2 as never, nu: 1 }], salidas: [{ id: 3 as never, nu: 1 }], dH: -100 };
const E_ROTA: Ecuacion = { entradas: [{ id: 3 as never, nu: 1 }], salidas: [{ id: 1 as never, nu: 1 }, { id: 2 as never, nu: 1 }], dH: 100 };
const E_DOBLE: Ecuacion = { entradas: [{ id: 4 as never, nu: 2 }], salidas: [{ id: 1 as never, nu: 1 }], dH: 0 };

function crearArena(op: { verificar?: boolean; contenido?: PageArena; hilo?: number; duenoChunk?: Int16Array } = {}) {
  const lotes = new PageArena(4096), desborde = new PageArena(4096), paginas = new PageArena(16);
  const duenoChunk = op.duenoChunk ?? new Int16Array(new SharedArrayBuffer(16 * Int16Array.BYTES_PER_ELEMENT));
  const arena = new ArenaLotes({
    lotes, desborde, paginas, ...(op.contenido ? { contenido: op.contenido } : {}),
    hilo: op.hilo ?? 0, quimica, terreno: { chunkDe: c => Math.floor(c / 256), duenoChunk },
    agua: 1 as never, digerible: s => s.id === 2 ? 5 : 0, verificar: op.verificar ?? false,
  });
  lotes.prepararF0(4 * LOTES_POR_BLOQUE, LOTES_POR_BLOQUE);
  desborde.prepararF0(1024, 1);
  paginas.prepararF0(4, 1);
  if (op.contenido) op.contenido.prepararF0(4 * LOTES_POR_BLOQUE, LOTES_POR_BLOQUE);
  for (let p = 0; p < 4; p++) { const r = paginas.reserve(); if (duenoChunk[r] === 0 && (op.hilo ?? 0) !== 0) duenoChunk[r] = op.hilo ?? 0; }
  return { arena, lotes, desborde, paginas, duenoChunk };
}

// ── Oráculo: orden de especies como la Lista de la arena (nueva al final, la que llega a 0 sale y corre) ──
interface LoteOraculo { orden: number[]; q: Map<number, number>; calor: number }
const loteVacio = (): LoteOraculo => ({ orden: [], q: new Map(), calor: 0 });
function oraSumar(l: LoteOraculo, id: number, delta: number): void {
  if (id === 0) { l.calor += delta; assert.ok(l.calor >= 0); return; }
  const total = (l.q.get(id) ?? 0) + delta;
  assert.ok(total >= 0);
  if (total === 0) { if (l.q.has(id)) { l.q.delete(id); l.orden.splice(l.orden.indexOf(id), 1); } }
  else { if (!l.q.has(id)) l.orden.push(id); l.q.set(id, total); }
}
function oraAtomos(l: LoteOraculo): number {
  let a = 0;
  for (const id of l.orden) a += l.q.get(id)! * atomosDe(id);
  return a;
}
/** Parte que `seleccionar` tomaría de `l` (sin mutar): pares en orden y calor proporcional. */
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

function comprobarLote(arena: ArenaLotes, ref: LoteRef, ora: LoteOraculo, densa = true): void {
  const ids = new Uint32Array(32), cants = new Float64Array(32);
  const n = arena.especies(ref, ids, cants);
  assert.deepEqual([...ids.subarray(0, n)], ora.orden, `orden de especies de ${ref}`);
  for (let k = 0; k < n; k++) assert.equal(cants[k], ora.q.get(ids[k]!), `cuantos de ${ids[k]} en ${ref}`);
  for (const s of SUSTANCIAS) assert.equal(arena.cuantos(ref, s.id), ora.q.get(s.id) ?? 0);
  assert.equal(arena.calor(ref), ora.calor);
  if (densa) {
    const v = arena.vistaDensa(), f = slotDe(ref);
    const eBase = v.baseEsp + (f >>> 8) * v.paso + (f & 255) * 8;
    const cBase = v.baseCant + (f >>> 8) * v.pasoF64 + (f & 255) * 8;
    const enRanuras = Math.min(n, 8);
    for (let k = 0; k < enRanuras; k++) {
      assert.equal(v.esp[eBase + k], ids[k]);
      assert.equal(v.cant[cBase + k], cants[k]);
    }
    if (n < 8) assert.equal(v.esp[eBase + n], 0);
    assert.equal(v.calor[v.baseCalor + (f >>> 8) * v.pasoF64 + (f & 255)], ora.calor);
  }
}

function azarDe(semilla: number): () => number {
  let s = semilla >>> 0;
  return () => {
    s ^= s << 13; s ^= s >>> 17; s ^= s << 5;
    return (s >>> 0) / 4294967296;
  };
}

test('batería aleatoria contra el oráculo: cuantos, orden, calor, vista densa y conservación exactos', () => {
  const { arena } = crearArena();
  const libro: Libro = libroVacio();
  const refs: LoteRef[] = [
    arena.nuevo(Rol.Suelo, 0, 0), arena.nuevo(Rol.Tejido, -1, 0), arena.nuevo(Rol.Reserva, 1, 0),
  ];
  const ora: LoteOraculo[] = [loteVacio(), loteVacio(), loteVacio()];
  const neto = Array<bigint>(NE + 1).fill(0n); // fuentes − sumideros declarados
  let enVuelo: [number, number][] = [];
  const azar = azarDe(51926);
  const comprobarTodo = () => {
    for (let i = 0; i < refs.length; i++) comprobarLote(arena, refs[i]!, ora[i]!);
    const esperado = balanceDe(ora);
    sumarBalance(esperado, enVuelo, 1n);
    assert.deepEqual(arena.saldo(), esperado, 'saldo de lotes frente al oráculo');
    assert.deepEqual(esperado, neto, 'lotes + en vuelo frente a fuentes − sumideros');
  };
  // Siembra inicial por la fuente declarada.
  const siembra: [number, number][][] = [
    [[1, 500], [2, 300], [4, 120], [0, 5000]],
    [[2, 200], [5, 90], [0, 3000]],
    [[3, 150], [6, 40], [0, 2000]],
  ];
  for (let i = 0; i < refs.length; i++) {
    arena.fuente(refs[i]!, pares(siembra[i]!), libro);
    for (const [id, q] of siembra[i]!) oraSumar(ora[i]!, id, q);
    sumarBalance(neto, siembra[i]!, 1n);
  }
  comprobarTodo();
  for (let paso = 0; paso < 400; paso++) {
    const op = Math.floor(azar() * 9);
    const i = Math.floor(azar() * refs.length);
    const j = (i + 1 + Math.floor(azar() * (refs.length - 1))) % refs.length;
    const esp = 1 + Math.floor(azar() * 6);
    const cuantos = Math.floor(azar() * 60);
    if (op === 0) { // moverParte Exacta (inserta, vacía y recorta a existencias)
      const tomadas = oraSeleccion(ora[i]!, Parte.Exacta, esp, cuantos);
      const movidos = arena.moverParte(refs[i]!, refs[j]!, { parte: Parte.Exacta, esp: esp as never, cuantos, kappa: null });
      assert.equal(movidos, tomadas.filter(([id]) => id !== 0).reduce((s, [, q]) => s + q, 0));
      oraMover(ora[i]!, ora[j]!, tomadas);
    } else if (op === 1) { // mover sin calor
      const hay = ora[i]!.q.get(esp) ?? 0, usar = Math.min(cuantos, hay);
      assert.equal(arena.mover({ de: refs[i]!, a: refs[j]!, esp: esp as never, cuantos }), usar);
      if (usar) { oraSumar(ora[i]!, esp, -usar); oraSumar(ora[j]!, esp, usar); }
    } else if (op === 2) { // moverParte Digerible / Agua / Todo
      const parte = [Parte.Digerible, Parte.Agua, Parte.Todo][Math.floor(azar() * 3)]!;
      const tomadas = oraSeleccion(ora[i]!, parte, esp, cuantos);
      const movidos = arena.moverParte(refs[i]!, refs[j]!, { parte, esp: esp as never, cuantos, kappa: null });
      assert.equal(movidos, tomadas.filter(([id]) => id !== 0).reduce((s, [, q]) => s + q, 0));
      oraMover(ora[i]!, ora[j]!, tomadas);
    } else if (op === 3) { // moverCalor
      const usar = Math.min(cuantos * 10, ora[i]!.calor);
      assert.equal(arena.moverCalor(refs[i]!, refs[j]!, cuantos * 10), usar);
      ora[i]!.calor -= usar; ora[j]!.calor += usar;
    } else if (op === 4) { // aplicar las tres ecuaciones
      const e = [E_FORMA, E_ROTA, E_DOBLE][Math.floor(azar() * 3)]!;
      let veces = cuantos % 7;
      for (const t of e.entradas) veces = Math.min(veces, Math.floor((ora[i]!.q.get(t.id) ?? 0) / t.nu));
      if (e.dH > 0) veces = Math.min(veces, Math.floor(ora[i]!.calor / e.dH));
      assert.equal(arena.aplicar(refs[i]!, e, cuantos % 7), veces);
      if (veces) {
        for (const t of e.entradas) oraSumar(ora[i]!, t.id, -veces * t.nu);
        for (const t of e.salidas) oraSumar(ora[i]!, t.id, veces * t.nu);
        ora[i]!.calor -= veces * e.dH;
      }
    } else if (op === 5) { // fuente y sumidero declarados
      const dados: [number, number][] = [[esp, 1 + cuantos], [0, cuantos * 3]];
      arena.fuente(refs[i]!, pares(dados), libro);
      for (const [id, q] of dados) oraSumar(ora[i]!, id, q);
      sumarBalance(neto, dados, 1n);
      const pedido: [number, number][] = [[esp, cuantos], [0, cuantos]];
      const salio = listaDe(arena.sumidero(refs[i]!, pares(pedido), libro));
      const esperado: [number, number][] = pedido
        .map(([id, q]): [number, number] => [id, Math.min(q, id === 0 ? ora[i]!.calor : ora[i]!.q.get(id) ?? 0)])
        .filter(([, q]) => q > 0);
      assert.deepEqual(salio, esperado);
      for (const [id, q] of salio) oraSumar(ora[i]!, id, -q);
      sumarBalance(neto, salio, -1n);
    } else if (op === 6) { // garantizar y abonar en otro lote
      const tomadas = oraSeleccion(ora[i]!, Parte.Exacta, esp, cuantos);
      const garantia = listaDe(arena.garantizar(refs[i]!, { parte: Parte.Exacta, esp: esp as never, cuantos, kappa: null }, libro));
      assert.deepEqual(garantia, tomadas.filter(([, q]) => q > 0));
      for (const [id, q] of garantia) oraSumar(ora[i]!, id, -q);
      enVuelo = garantia;
      arena.abonar(refs[j]!, Float64Array.from(garantia.flatMap(([id, q]) => [id, q])), libro);
      for (const [id, q] of garantia) oraSumar(ora[j]!, id, q);
      enVuelo = [];
    } else if (op === 7) { // el mismo lote como destino: no se mueve nada
      const antes = structuredClone(ora[i]!);
      assert.equal(arena.moverParte(refs[i]!, refs[i]!, { parte: Parte.Exacta, esp: esp as never, cuantos, kappa: null }), 0);
      assert.deepEqual(ora[i]!, antes);
    } else { // lecturas: especies con búfer corto y vista
      const idsCortos = new Uint32Array(2), cantCortas = new Float64Array(2);
      const n = arena.especies(refs[i]!, idsCortos, cantCortas);
      assert.equal(n, ora[i]!.orden.length);
      assert.deepEqual([...idsCortos.subarray(0, Math.min(2, n))], ora[i]!.orden.slice(0, 2));
      assert.ok(arena.vivo(refs[i]!));
      arena.vista(refs[i]!);
    }
    comprobarTodo();
  }
});

test('aplicar: veces recortadas a existencias y al calor, con el orden de especies intacto', () => {
  const { arena } = crearArena();
  const libro = libroVacio();
  const l = arena.nuevo(Rol.Suelo, 0, 0);
  arena.fuente(l, pares([[1, 10], [2, 4], [4, 9], [0, 250]]), libro);
  assert.equal(arena.aplicar(l, E_FORMA, 99), 4); // manda el 2: quedan 1:6, 3:4 y calor 650
  assert.equal(arena.aplicar(l, E_DOBLE, 99), 4); // manda ⌊9/2⌋: quedan 4:1 y 1:10
  assert.equal(arena.aplicar(l, E_ROTA, 99), 4); // mandan el 3 (4) y el calor (650): quedan 1:14, 2:4 y calor 250
  const ids = new Uint32Array(8), cants = new Float64Array(8);
  const n = arena.especies(l, ids, cants);
  assert.deepEqual(listaDe(Float64Array.from([...ids.subarray(0, n)].flatMap((id, k) => [id, cants[k]!]))),
    [[1, 14], [4, 1], [2, 4]]);
  assert.equal(arena.calor(l), 250);
});

test('desborde: más de 8 especies conservan orden, cuantos y traslados exactos', () => {
  const { arena } = crearArena();
  const libro = libroVacio();
  const a = arena.nuevo(Rol.Suelo, 0, 0), b = arena.nuevo(Rol.Suelo, 1, 0);
  const diez: [number, number][] = Array.from({ length: 10 }, (_, k) => [k + 1, (k + 1) * 100]);
  arena.fuente(a, pares([...diez, [0, 9000]]), libro);
  arena.fuente(b, pares([[1, 5], [0, 100]]), libro);
  const ids = new Uint32Array(16), cants = new Float64Array(16);
  assert.equal(arena.especies(a, ids, cants), 10);
  assert.deepEqual([...ids.subarray(0, 10)], [1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
  for (let k = 0; k < 10; k++) assert.equal(cants[k], (k + 1) * 100);
  assert.equal(arena.cuantos(a, 12 - 2), 1000);
  // Mover una especie del desborde y otra de las ranuras: el orden resultante es el de la Lista.
  assert.equal(arena.moverParte(a, b, { parte: Parte.Exacta, esp: 10 as never, cuantos: 400, kappa: null }), 400);
  assert.equal(arena.moverParte(a, b, { parte: Parte.Exacta, esp: 1 as never, cuantos: 100, kappa: null }), 100);
  assert.equal(arena.cuantos(a, 1), 0);
  assert.equal(arena.especies(a, ids, cants), 9);
  assert.deepEqual([...ids.subarray(0, 9)], [2, 3, 4, 5, 6, 7, 8, 9, 10]);
  assert.deepEqual(arena.saldo(), balanceDe([
    { orden: [2, 3, 4, 5, 6, 7, 8, 9, 10], q: new Map(diez.slice(1).map(([id, q]) => [id, id === 10 ? q - 400 : q] as [number, number])), calor: arena.calor(a) },
    { orden: [1, 10], q: new Map([[1, 105], [10, 400]] as [number, number][]), calor: arena.calor(b) },
  ]));
});

test('checkpoint: guardar y cargar reproducen muestras, saldo y operaciones siguientes', () => {
  const { arena } = crearArena();
  const libro = libroVacio();
  const a = arena.nuevo(Rol.Suelo, 0, 0), b = arena.nuevo(Rol.Tejido, -1, 0);
  arena.fuente(a, pares([[1, 300], [2, 200], [3, 50], [0, 4000]]), libro);
  arena.fuente(b, pares([[4, 80], [0, 900]]), libro);
  arena.moverParte(a, b, { parte: Parte.Exacta, esp: 1 as never, cuantos: 120, kappa: null });
  const guardado = arena.guardar();
  const { arena: cargada } = crearArena();
  cargada.cargar(guardado.lotes, guardado.libres);
  assert.deepEqual(Array.from(cargada.muestras()), Array.from(arena.muestras()));
  assert.deepEqual(cargada.saldo(), arena.saldo());
  // La misma operación tras la carga da el mismo resultado en las dos arenas.
  assert.equal(cargada.moverParte(cargada.muestra(a).ref, cargada.muestra(b).ref,
    { parte: Parte.Exacta, esp: 2 as never, cuantos: 30, kappa: null }),
    arena.moverParte(a, b, { parte: Parte.Exacta, esp: 2 as never, cuantos: 30, kappa: null }));
  assert.deepEqual(Array.from(cargada.muestras()), Array.from(arena.muestras()));
});

test('cesión entre dueños: el lote cedido lo opera el nuevo dueño y el anterior ya no', () => {
  const duenoChunk = new Int16Array(new SharedArrayBuffer(16 * Int16Array.BYTES_PER_ELEMENT));
  const lotes = new PageArena(4096), desborde = new PageArena(4096), paginas = new PageArena(16);
  const terreno = { chunkDe: (c: number) => Math.floor(c / 256), duenoChunk };
  const mk = (hilo: number) => new ArenaLotes({
    lotes, desborde, paginas, hilo, quimica, terreno, agua: 1 as never, digerible: s => s.id === 2 ? 5 : 0,
  });
  const a0 = mk(0), a1 = mk(1);
  lotes.prepararF0(4 * LOTES_POR_BLOQUE, LOTES_POR_BLOQUE);
  desborde.prepararF0(1024, 1);
  paginas.prepararF0(4, 1);
  for (let p = 0; p < 4; p++) paginas.reserve();
  duenoChunk[0] = 0;
  const libro = libroVacio();
  const suelo = a0.nuevo(Rol.Suelo, 0, 0), tejido = a0.nuevo(Rol.Tejido, -1, 0);
  a0.fuente(suelo, pares([[1, 100], [2, 50], [0, 1000]]), libro);
  a0.fuente(tejido, pares([[4, 20], [0, 100]]), libro);
  // Cesión de la página (como en corte-transferido) y adopción del lote ligado a organismo.
  duenoChunk[0] = 1;
  a1.adoptar(tejido);
  assert.throws(() => a0.moverParte(suelo, tejido, { parte: Parte.Exacta, esp: 1 as never, cuantos: 1, kappa: null }), /Lote ajeno/);
  assert.equal(a1.moverParte(suelo, tejido, { parte: Parte.Exacta, esp: 1 as never, cuantos: 40, kappa: null }), 40);
  assert.equal(a1.cuantos(suelo, 1), 60);
  assert.deepEqual(a1.muestra(suelo), a0.muestra(suelo));
  assert.deepEqual(a1.saldoPropio(), balanceDe([
    { orden: [1, 2], q: new Map([[1, 60], [2, 50]] as [number, number][]), calor: a1.calor(suelo) },
    { orden: [4, 1], q: new Map([[4, 20], [1, 40]] as [number, number][]), calor: a1.calor(tejido) },
  ]));
  assert.deepEqual(a0.saldoPropio(), Array<bigint>(NE + 1).fill(0n));
});

test('contenido separado: la vista densa suma lo mismo que las muestras', () => {
  const contenido = new PageArena(4096);
  const { arena } = crearArena({ contenido });
  const libro = libroVacio();
  const a = arena.nuevo(Rol.Suelo, 0, 0), b = arena.nuevo(Rol.Suelo, 1, 0);
  arena.fuente(a, pares([[1, 300], [2, 200], [0, 4000]]), libro);
  arena.fuente(b, pares([[3, 50], [0, 900]]), libro);
  arena.moverParte(a, b, { parte: Parte.Exacta, esp: 1 as never, cuantos: 120, kappa: null });
  arena.aplicar(b, E_FORMA, 0); // sin existencias de 2 en b: no aplica, no rompe la vista
  const porEspecie = new Map<number, number>();
  let calorTotal = 0;
  for (const m of arena.muestras()) for (let i = 0; i < m.pares.length; i += 2) {
    if (m.pares[i] === 0) calorTotal += m.pares[i + 1]!;
    else porEspecie.set(m.pares[i]!, (porEspecie.get(m.pares[i]!) ?? 0) + m.pares[i + 1]!);
  }
  const v = arena.vistaDensa();
  const denso = new Map<number, number>();
  let calorDenso = 0;
  for (let f = 0; f < contenido.slots; f++) {
    const eBase = v.baseEsp + (f >>> 8) * v.paso + (f & 255) * 8;
    const cBase = v.baseCant + (f >>> 8) * v.pasoF64 + (f & 255) * 8;
    for (let k = 0; k < 8; k++) {
      const id = v.esp[eBase + k]!;
      if (id) denso.set(id, (denso.get(id) ?? 0) + v.cant[cBase + k]!);
    }
    calorDenso += v.calor[v.baseCalor + (f >>> 8) * v.pasoF64 + (f & 255)]!;
  }
  assert.deepEqual(denso, porEspecie);
  assert.equal(calorDenso, calorTotal);
});

test('con verificar: la batería corta pasa la comprobación de compacidad en cada escritura', () => {
  const { arena } = crearArena({ verificar: true });
  const libro = libroVacio();
  const a = arena.nuevo(Rol.Suelo, 0, 0), b = arena.nuevo(Rol.Suelo, 1, 0);
  arena.fuente(a, pares([[1, 100], [2, 80], [4, 40], [0, 3000]]), libro);
  arena.fuente(b, pares([[3, 10], [0, 500]]), libro);
  assert.equal(arena.aplicar(a, E_FORMA, 5), 5);
  assert.equal(arena.moverParte(a, b, { parte: Parte.Exacta, esp: 1 as never, cuantos: 30, kappa: null }), 30);
  assert.equal(arena.moverCalor(a, b, 100), 100);
  assert.deepEqual(arena.saldo(), balanceDe([
    { orden: [1, 2, 4, 3], q: new Map([[1, 65], [2, 75], [4, 40], [3, 5]] as [number, number][]), calor: arena.calor(a) },
    { orden: [3, 1], q: new Map([[3, 10], [1, 30]] as [number, number][]), calor: arena.calor(b) },
  ]));
});

test('mundo integrado: dos levantamientos dan el mismo saldo y la conservación es exacta paso a paso', async () => {
  const tiles: Tile[] = createWorld(7).tiles.filter(t => t.x >= 0 && t.y >= 0 && t.x < 16 && t.y < 16);
  const CLIMA: Forzamiento[] = [{ dt: 10, luz: 1, lluvia: false }, { dt: 10, luz: 0.4, lluvia: true }, { dt: 10, luz: 0, lluvia: false }];
  const correr = async () => {
    const q = crearServicioQuimico({ modo: 'inmediato' });
    const m = MundoMaterial.levantar(tiles, q, { semilla: 7 });
    const tot = totalesVacios();
    m.plegar(tot);
    for (let k = 0; k < 12; k++) {
      m.prepararPaso();
      m.pasar(CLIMA[k % CLIMA.length]!);
      m.plegar(tot);
      assert.ok(m.saldo().every((x, i) => x === tot.esperado[i]), `conservación en el paso ${k}`);
    }
    const saldo = m.saldo();
    await q.cerrar();
    return saldo;
  };
  assert.deepEqual(await correr(), await correr());
});


test('las vistas densas son de longitud fija y se refrescan cuando el SAB crece en F0', () => {
  const { arena, lotes, desborde } = crearArena();
  const libro = libroVacio();
  const v0 = arena.vistaDensa();
  assert.equal(v0.esp.length, 4 * v0.paso, 'cubre los bloques reservados');
  const ultimo = 4 * LOTES_POR_BLOQUE - 1;
  // Ocupa todos los lotes del primer tramo y sigue: los nuevos exigen crecer en F0.
  const refs: LoteRef[] = [];
  for (let i = 0; i <= ultimo; i++) refs.push(arena.nuevo(Rol.Tejido, -1, 0));
  lotes.prepararF0(4 * LOTES_POR_BLOQUE, LOTES_POR_BLOQUE);
  desborde.prepararF0(1024, 1);
  const cola = arena.nuevo(Rol.Tejido, -1, 0);
  assert.ok(slotDe(cola) >= 4 * LOTES_POR_BLOQUE);
  arena.fuente(cola, pares([[1, 77], [0, 5]]), libro);
  // Sin contenido separado la capa densa vive en la misma memoria que las identidades.
  assert.equal(arena.cuantos(cola, 1), 77);
  assert.equal(arena.calor(cola), 5);
  const v1 = arena.vistaDensa();
  assert.ok(v1.esp.length > v0.esp.length, 'las vistas se recrearon con más longitud');
  assert.equal(v1.esp.length % v1.paso, 0);
  const f = slotDe(cola);
  assert.equal(v1.esp[v1.baseEsp + (f >>> 8) * v1.paso + (f & 255) * 8], 1);
  assert.equal(v1.cant[v1.baseCant + (f >>> 8) * v1.pasoF64 + (f & 255) * 8], 77);
  // Y las operaciones sobre lotes de bloques antiguos y nuevos siguen conservando.
  assert.equal(arena.moverParte(cola, refs[0]!, { parte: Parte.Exacta, esp: 1 as never, cuantos: 7, kappa: null }), 7);
  assert.equal(arena.cuantos(refs[0]!, 1), 7);
  assert.equal(arena.cuantos(cola, 1), 70);
});

// ── Crecimiento real entre instancias (simula 2 Workers sobre la misma memoria) ──
function dosInstancias() {
  const lotes = new PageArena(8192), desborde = new PageArena(4096), paginas = new PageArena(16), contenido = new PageArena(8192);
  const duenoChunk = new Int16Array(new SharedArrayBuffer(16 * Int16Array.BYTES_PER_ELEMENT));
  lotes.prepararF0(4 * LOTES_POR_BLOQUE, LOTES_POR_BLOQUE);
  contenido.prepararF0(4 * LOTES_POR_BLOQUE, LOTES_POR_BLOQUE);
  desborde.prepararF0(1024, 1);
  paginas.prepararF0(4, 1);
  for (let p = 0; p < 4; p++) paginas.reserve();
  const crear = () => new ArenaLotes({
    lotes, desborde, paginas, contenido, hilo: 0, quimica, terreno: { chunkDe: c => Math.floor(c / 256), duenoChunk },
    agua: 1 as never, digerible: s => s.id === 2 ? 5 : 0, verificar: false,
  });
  return { lotes, desborde, contenido, A: crear(), B: crear() };
}

test('crecimiento multi-instancia: la vista guardada por B deja de ser vigente al instante y B se refresca con desborde en el bloque 4', () => {
  const { lotes, contenido, A, B } = dosInstancias();
  const libro = libroVacio();
  const v1 = B.vistaDensa();
  assert.equal(v1.bloques, 4);
  assert.equal(v1.esp.length, 4 * v1.paso);
  assert.equal(v1.vigente(), true);
  assert.ok(Object.isFrozen(v1));
  assert.equal(B.vistaDensa(), v1, 'sin crecimiento devuelve la misma vista');

  // A ocupa el primer tramo y crece a 8 bloques en F0.
  for (let i = 0; i < 4 * LOTES_POR_BLOQUE; i++) A.nuevo(Rol.Tejido, -1, 0);
  lotes.prepararF0(4 * LOTES_POR_BLOQUE, LOTES_POR_BLOQUE);
  contenido.prepararF0(4 * LOTES_POR_BLOQUE, LOTES_POR_BLOQUE);
  const grande = A.nuevo(Rol.Tejido, -1, 0);
  assert.ok(slotDe(grande) >= 4 * LOTES_POR_BLOQUE, 'el lote cae en el bloque físico 4');
  const diez: [number, number][] = [];
  for (let id = 1; id <= 10; id++) diez.push([id, 10 * id]);
  A.fuente(grande, pares([...diez, [0, 7]]), libro);

  // Obsoleta de inmediato, sin que B llame a nada ni recree sus vistas.
  assert.equal(v1.vigente(), false);
  assert.equal(B.generacionVistaDensa(), v1.generacion, 'B aún no ha recreado');

  // B lee, escribe y libera el lote con desborde: se refresca sola, sin perder materia ni lanzar.
  for (let id = 1; id <= 10; id++) assert.equal(B.cuantos(grande, id), 10 * id);
  assert.equal(B.calor(grande), 7);
  const destino = A.nuevo(Rol.Tejido, -1, 0);
  assert.equal(B.moverParte(grande, destino, { parte: Parte.Exacta, esp: 9 as never, cuantos: 40, kappa: null }), 40);
  assert.equal(B.cuantos(grande, 9), 50);
  assert.equal(B.cuantos(destino, 9), 40);
  B.fuente(grande, pares([[10, 1]]), libro);
  assert.equal(A.cuantos(grande, 10), 101);
  assert.equal(B.moverParte(destino, grande, { parte: Parte.Exacta, esp: 9 as never, cuantos: 40, kappa: null }), 40);
  B.liberar(destino);
  assert.equal(A.cuantos(grande, 9), 90, 'la materia sigue íntegra');

  const v2 = B.vistaDensa();
  assert.ok(v2.generacion > v1.generacion);
  assert.ok(v2.bloques >= 8);
  assert.equal(v2.vigente(), true);
  assert.equal(v1.vigente(), false, 'la vieja sigue obsoleta');
  assert.equal(v2.esp.length, v2.bloques * v2.paso);
  const f = slotDe(grande);
  assert.ok(v2.cant[v2.baseCant + (f >>> 8) * v2.pasoF64 + (f & 255) * 8]! > 0);
});

test('la capa densa rechaza un contenido con byteOffset distinto de 0', () => {
  const lotes = new PageArena(4096), desborde = new PageArena(4096), paginas = new PageArena(16);
  const contenido = new PageArena(4096);
  lotes.prepararF0(LOTES_POR_BLOQUE, LOTES_POR_BLOQUE);
  contenido.prepararF0(LOTES_POR_BLOQUE, LOTES_POR_BLOQUE);
  const fieldOriginal = contenido.field.bind(contenido);
  const falso = {
    field: ((nombre: string, tipo: never, ancho: number) => {
      const real = fieldOriginal(nombre as never, tipo, ancho) as Uint8Array;
      return nombre === 'materia.contenido' ? new Uint8Array(real.buffer, 8) : real;
    }) as PageArena['field'],
    reserve: () => contenido.reserve(), release: (s: number) => contenido.release(s), get slots() { return contenido.slots; },
  };
  assert.throws(() => new ArenaLotes({
    lotes, desborde, paginas, contenido: falso as never, hilo: 0, quimica,
    terreno: { chunkDe: c => c, duenoChunk: new Int16Array(new SharedArrayBuffer(32)) },
    agua: 1 as never, digerible: () => 0,
  }), /byteOffset 0/);
});
