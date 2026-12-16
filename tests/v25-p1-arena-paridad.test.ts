/** V25 P1 arena: paridad de ArenaLotes bajo, en y sobre las ranuras, sin fugas, y conservación exacta tras 120 ticks en V23. */
import assert from 'node:assert/strict';
import test from 'node:test';
import { ClaseSustancia, TIPOS } from '../src/shared/materia.js';
import { NE, TABLA } from '../src/shared/naturaleza.js';
import { digestoCanonico } from '../src/world/digesto.js';
import { createWorld } from '../src/world/index.js';
import { ArenaLotes, LOTES_POR_BLOQUE } from '../src/world/materia/arena.js';
import { comprobarConservacion, plegarLibros, sumarEnVuelo } from '../src/world/materia/libro.js';
import { Parte, Rol, libroVacio, type ServicioQuimico, type Sustancia } from '../src/world/materia/tipos.js';
import { duenoSi } from '../src/world/motor/contexto.js';
import { unSoloDueno } from '../src/world/motor/contratos.js';
import { crearMotor } from '../src/world/motor/coordinador.js';
import { parseParams } from '../src/world/params.js';
import { PageArena } from '../src/world/soa/arena.js';

const paresPrueba = TIPOS.filter(t => t.k === 1).slice(0, 14);
const sustancias: Sustancia[] = paresPrueba.map(({ e, f, d }, i) => {
  const atomos = new Uint8Array(NE);
  atomos[e]++;
  atomos[f]++;
  return {
    id: i + 1,
    clase: ClaseSustancia.Molecula,
    enlaces: Uint16Array.of(TIPOS.indexOf(paresPrueba[i]!), 1),
    atomos,
    masa: TABLA[e]!.masa + TABLA[f]!.masa,
    energia: -d,
    prop: {
      r: 1, dMedia: d, tFusion: 273, tEbullicion: 373, qOxidacion: 0, dureza: 0,
      tenacidad: 0, flexibilidad: 0, polaridad: 0, densidad: 1, color: 0x888888,
    },
  };
});

const quimica: ServicioQuimico = {
  internar: () => { throw new Error('Solo lectura'); },
  sustancia(id) {
    const s = sustancias[id - 1];
    assert.ok(s, `Sustancia desconocida: ${id}`);
    return s;
  },
  reaccion: () => null,
};

function crearArenaPrueba() {
  const lotes = new PageArena(1024);
  const desborde = new PageArena(1024);
  const paginas = new PageArena(16);
  const duenoChunk = new Int16Array(new SharedArrayBuffer(16 * Int16Array.BYTES_PER_ELEMENT));
  const arena = new ArenaLotes({
    lotes, desborde, paginas, hilo: 0, quimica,
    terreno: { chunkDe: celda => Math.floor(celda / 256), duenoChunk },
    agua: 1,
    digerible: s => s.id === 2 ? 5 : 0,
  });
  lotes.prepararF0(LOTES_POR_BLOQUE, LOTES_POR_BLOQUE);
  desborde.prepararF0(256, 1);
  paginas.prepararF0(4, 1);
  duenoChunk[paginas.reserve()] = 0;
  return { arena, lotes, desborde, libro: libroVacio() };
}

function paresDe(lista: readonly [number, number][]): Float64Array {
  const out = new Float64Array(lista.length * 2);
  for (let i = 0; i < lista.length; i++) {
    out[2 * i] = lista[i]![0];
    out[2 * i + 1] = lista[i]![1];
  }
  return out;
}

function balanceArena(arena: ArenaLotes): bigint[] {
  const total = Array<bigint>(NE + 1).fill(0n);
  for (const m of arena.muestras()) {
    for (let i = 0; i < m.pares.length; i += 2) {
      const id = m.pares[i]!, q = BigInt(m.pares[i + 1]!);
      if (id === 0) { total[NE] = total[NE]! + q; continue; }
      const s = quimica.sustancia(id);
      for (let e = 0; e < NE; e++) total[e] = total[e]! + q * BigInt(s.atomos[e]!);
      total[NE] = total[NE]! + q * BigInt(s.energia);
    }
  }
  return total;
}

test('V25 P1 ArenaLotes: < RANURAS, === RANURAS (8), desborde (12) y contracción sin residuos ni fugas', () => {
  const { arena, desborde, libro } = crearArenaPrueba();
  const lA = arena.nuevo(Rol.Suelo, 0, 0);
  const lB = arena.nuevo(Rol.Suelo, 1, 0);
  const ids = new Uint32Array(16);
  const cants = new Float64Array(16);

  // 1) < RANURAS (5 especies + calor)
  arena.fuente(lA, paresDe([[1, 10], [2, 20], [3, 30], [4, 40], [5, 50], [0, 500]]), libro);
  assert.equal(arena.especies(lA, ids, cants), 5);
  assert.deepEqual([...ids.subarray(0, 5)], [1, 2, 3, 4, 5]);
  assert.deepEqual([...cants.subarray(0, 5)], [10, 20, 30, 40, 50]);
  assert.equal(arena.cuantos(lA, 0), 0);
  assert.equal(arena.cuantos(lA, 3), 30);
  assert.equal(arena.cuantos(lA, 9), 0);
  assert.equal(arena.calor(lA), 500);
  assert.equal(desborde.used, 0);

  // 2) === RANURAS (8 especies exactas + calor)
  arena.fuente(lA, paresDe([[6, 60], [7, 70], [8, 80]]), libro);
  assert.equal(arena.especies(lA, ids, cants), 8);
  assert.deepEqual([...ids.subarray(0, 8)], [1, 2, 3, 4, 5, 6, 7, 8]);
  assert.equal(arena.cuantos(lA, 8), 80);
  assert.equal(arena.cuantos(lA, 9), 0);
  assert.equal(arena.calor(lA), 500);
  assert.equal(desborde.used, 0);

  // Fast-path transferirSinReordenar en línea (lB ya tiene especie 2, lA conserva > 0)
  arena.fuente(lB, paresDe([[2, 5], [0, 10]]), libro);
  assert.equal(arena.mover({ de: lA, a: lB, esp: 2, cuantos: 5 }), 5);
  assert.equal(arena.cuantos(lA, 2), 15);
  assert.equal(arena.cuantos(lB, 2), 10);

  // 3) Desborde: 12 especies + calor (8 en línea + 4 en desborde)
  arena.fuente(lA, paresDe([[9, 90], [10, 100], [11, 110], [12, 120]]), libro);
  assert.equal(desborde.used, 4);
  assert.equal(arena.especies(lA, ids, cants), 12);
  assert.deepEqual([...ids.subarray(0, 12)], [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]);
  assert.equal(arena.cuantos(lA, 12), 120);
  assert.equal(arena.cuantos(lA, 13), 0);
  // Búfer corto devuelve el total real (12) y llena solo las primeras ranuras.
  const corto = new Uint32Array(8);
  assert.equal(arena.especies(lA, corto), 12);
  assert.deepEqual([...corto], [1, 2, 3, 4, 5, 6, 7, 8]);
  assert.equal(arena.calor(lA), 500);

  // 4) Contracción 12 -> 2 especies: limpia ranuras sobrantes y devuelve desborde en barrera()
  for (let esp = 3; esp <= 12; esp++) {
    const cant = arena.cuantos(lA, esp);
    assert.equal(arena.mover({ de: lA, a: lB, esp, cuantos: cant }), cant);
  }
  assert.equal(arena.especies(lA, ids, cants), 2);
  assert.deepEqual([...ids.subarray(0, 2)], [1, 2]);
  assert.deepEqual([...cants.subarray(0, 2)], [10, 15]);
  for (let esp = 3; esp <= 12; esp++) assert.equal(arena.cuantos(lA, esp), 0);
  assert.equal(arena.calor(lA), 500);

  // lB ahora tiene especies 2..12 (11 especies -> 3 de desborde); los 4 viejos de lA se liberan en barrera().
  arena.barrera();
  assert.equal(desborde.used, 3);
  const slotsAntes = desborde.slots;

  // Contracción 11 -> 0 en lB y 2 -> 0 en lA, liberación de ambos lotes y barrera()
  const vacioB = arena.muestra(lB).pares;
  arena.sumidero(lB, vacioB, libro);
  assert.equal(arena.especies(lB, ids), 0);
  assert.equal(arena.calor(lB), 0);
  arena.liberar(lB);

  const vacioA = arena.muestra(lA).pares;
  arena.sumidero(lA, vacioA, libro);
  assert.equal(arena.especies(lA, ids), 0);
  assert.equal(arena.calor(lA), 0);
  arena.liberar(lA);

  arena.barrera();
  assert.equal(desborde.used, 0);

  // Re-crear con 12 especies reutiliza los slots de desborde sin fuga de crecimiento
  const lC = arena.nuevo(Rol.Suelo, 0, 0);
  arena.fuente(lC, paresDe([
    [0, 333], // calor al principio para probar indiceCalor al insertar/eliminar
    [1, 1], [2, 2], [3, 3], [4, 4], [5, 5], [6, 6],
    [7, 7], [8, 8], [9, 9], [10, 10], [11, 11], [12, 12],
  ]), libro);
  assert.equal(desborde.used, 4);
  assert.equal(desborde.slots, slotsAntes);
  assert.equal(arena.especies(lC, ids), 12);
  assert.equal(arena.calor(lC), 333);
  const vista = arena.vista(lC);
  assert.ok(vista.masa > 0 && vista.T > 0);

  // Mover todo con moverParte y comprobar conservación exacta de átomos y energía
  const lD = arena.nuevo(Rol.Suelo, 2, 0);
  arena.moverParte(lC, lD, { parte: Parte.Todo, esp: 0, cuantos: 0, kappa: null });
  assert.equal(arena.especies(lC, ids), 0);
  assert.equal(arena.calor(lC), 0);
  assert.equal(arena.especies(lD, ids), 12);
  assert.equal(arena.calor(lD), 333);
  arena.barrera();
  assert.equal(desborde.used, 4);

  const cero = Array<bigint>(NE + 1).fill(0n);
  const totales = plegarLibros([libro], { inicial: cero, fuentes: [...cero], sumideros: [...cero] });
  comprobarConservacion(totales, balanceArena(arena), sumarEnVuelo([libro]));
});

test('V25 P1 paridad determinista y conservación exacta tras 120 ticks en V23', () => {
  const params = parseParams('v23.materia=true');
  const correr = () => {
    const mundo = createWorld(19105, params);
    const motor = crearMotor(mundo, unSoloDueno(19105));
    try {
      for (let i = 0; i < 120; i++) motor.paso([]);
      const balance = duenoSi(mundo)!.balanceMateria();
      assert.deepEqual(balance.hallado, balance.esperado);
      return digestoCanonico(mundo);
    } finally {
      motor.cerrar();
    }
  };
  assert.equal(correr(), correr());
});
