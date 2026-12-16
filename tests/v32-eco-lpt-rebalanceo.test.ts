/**
 * V32 T04a-1: el paso material (`eco`) de cada página cae en una fase que solo depende de sus coordenadas
 * (`faseDePagina`), y el rebalanceo separa entre dueños las páginas que coinciden (`alisarFasesEco`).
 * Las pruebas de motor cubren lo que no puede salir mal: dt acotado tras cesiones y altas, balance exacto y h=1 idéntico.
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import { balanceConservacion } from '../scripts/lab/encender.mjs';
import { digestoCanonico } from '../src/world/digesto.js';
import { faseDePagina } from '../src/world/materia/ley-mundo.js';
import { MundoMaterial, type Forzamiento } from '../src/world/materia/mundo.js';
import { repartirPorTramos } from '../src/world/motor/bloques.js';
import { ORDEN, duenoSi } from '../src/world/motor/contexto.js';
import { unSoloDueno } from '../src/world/motor/contratos.js';
import { crearMotor } from '../src/world/motor/coordinador.js';
import {
  FRACCION_TRASLADOS_ECO, MARGEN_CARGA_ECO, alisarFasesEco, costeEcoPagina, limiteTrasladosCarga, pesoPagina, repartirPonderado, type FasesEco,
} from '../src/world/motor/rebalanceo.js';
import { createWorld } from '../src/world/mundo/crear.js';
import { DEFAULT_PARAMS } from '../src/world/params.js';

const K = 60;

// ── La fase: pura, estable y repartida ───────────────────────────────────────────────────────────────────

test('faseDePagina: está en [0, K), no depende de nada más que las coordenadas y K = 1 da siempre 0', () => {
  for (const periodo of [1, 2, 3, 6, 30, 60, 100, 2400]) {
    for (let x = -70; x <= 70; x += 7) for (let y = -70; y <= 70; y += 5) {
      const f = faseDePagina(x, y, periodo);
      assert.ok(Number.isInteger(f) && f >= 0 && f < Math.max(1, periodo), `K=${periodo} (${x},${y}) → ${f}`);
      assert.equal(f, faseDePagina(x, y, periodo));
    }
  }
  assert.equal(faseDePagina(123, -456, 1), 0);
  assert.equal(faseDePagina(0, 0, K), 0);
});

test('faseDePagina: una fila de K páginas recorre las K fases y dos páginas a menos de 7 de distancia nunca coinciden (K = 60)', () => {
  for (const periodo of [2, 3, 6, 30, 60, 100]) {
    for (const y of [-9, 0, 4]) {
      const fases = new Set<number>();
      for (let x = -17; x < periodo - 17; x++) fases.add(faseDePagina(x, y, periodo));
      assert.equal(fases.size, periodo, `K=${periodo}, fila ${y}`);
    }
  }
  for (const [x0, y0] of [[0, 0], [-33, 21], [101, -7]] as const) {
    const vistas = new Set<number>();
    for (let dx = 0; dx < 7; dx++) for (let dy = 0; dy < 7; dy++) vistas.add(faseDePagina(x0 + dx, y0 + dy, K));
    assert.equal(vistas.size, 49, `ventana 7×7 en (${x0},${y0})`);
  }
});

// ── El reparto: fases separadas entre dueños ─────────────────────────────────────────────────────────────

/** `n` páginas en filas de `ancho = K`, de la fila 0 hacia abajo: cada fila recorre las K fases. */
function filas(n: number): { px: Int32Array; py: Int32Array } {
  return { px: Int32Array.from({ length: n }, (_, i) => i % K), py: Int32Array.from({ length: n }, (_, i) => Math.floor(i / K)) };
}

function eco(px: Int32Array, py: Int32Array, coste: Float64Array, periodo = K): FasesEco {
  return { periodo, fase: Int32Array.from(px, (x, i) => faseDePagina(x, py[i]!, periodo)), coste };
}

/** Páginas que vencen juntas en un mismo dueño y tick: el máximo y la carga (suma de costes) máxima por celda. */
function celdas(dueno: Int16Array, fase: Int32Array, coste: Float64Array, hilos: number): { maxPaginas: number; maxCoste: number } {
  const paginas = new Map<number, number>(), costes = new Map<number, number>();
  dueno.forEach((d, i) => {
    const c = d * K + fase[i]!;
    paginas.set(c, (paginas.get(c) ?? 0) + 1);
    costes.set(c, (costes.get(c) ?? 0) + coste[i]!);
  });
  assert.ok(hilos > 0);
  return { maxPaginas: Math.max(...paginas.values()), maxCoste: Math.max(...costes.values()) };
}

/** Repite el reparto como el coordinador (una ronda por ventana) hasta que no mueve nada. */
function estabilizar(m: { px: Int32Array; py: Int32Array; pesos: Float64Array; dueno: Int16Array; eco: FasesEco }, hilos: number): { dueno: Int16Array; rondas: number; traslados: number } {
  let dueno = m.dueno, rondas = 0, traslados = 0;
  for (; rondas < 200; rondas++) {
    const nuevo = repartirPonderado({ ...m, dueno }, hilos);
    if (nuevo === dueno) break;
    traslados += nuevo.reduce((suma, d, i) => suma + (d !== dueno[i] ? 1 : 0), 0);
    dueno = nuevo;
  }
  return { dueno, rondas, traslados };
}

for (const N of [12, 60, 150]) {
  test(`el rebalanceo reparte las fases de eco: ${N} páginas por dueño → como mucho ⌈${N}/${K}⌉ vencen juntas`, () => {
    const hilos = 4, n = hilos * N, { px, py } = filas(n);
    const coste = new Float64Array(n).fill(1), pesos = new Float64Array(n).fill(10);
    const fase = eco(px, py, coste).fase;
    // El peor arranque: las páginas que vencen en el mismo tick están todas con el mismo dueño.
    const dueno = Int16Array.from(fase, f => Math.min(hilos - 1, Math.floor(f * hilos / K)));
    const antes = celdas(dueno, fase, coste, hilos);
    const { dueno: final, traslados } = estabilizar({ px, py, pesos, dueno, eco: eco(px, py, coste) }, hilos);
    const despues = celdas(final, fase, coste, hilos);
    assert.equal(despues.maxPaginas, Math.ceil(N / K), `páginas por tick: antes ${antes.maxPaginas}`);
    assert.equal(despues.maxCoste, Math.ceil(N / K), 'carga máxima por tick');
    assert.ok(despues.maxPaginas <= antes.maxPaginas);
    const cargas = new Float64Array(hilos);
    final.forEach((d, i) => { cargas[d]! += pesos[i]!; });
    assert.ok(Math.max(...cargas) <= n * 10 / hilos * MARGEN_CARGA_ECO + 1e-9, `carga por dueño ${[...cargas]}`);
    // Mueve solo lo necesario para esto: ni una página de más cuando ya no hay colisiones.
    assert.ok(traslados <= antes.maxPaginas * n, `traslados ${traslados}`);
  });
}

test('alisarFasesEco: con costes distintos conserva la página más cara y separa las demás; cada llamada mueve a lo sumo el 10 %', () => {
  const n = 40, px = new Int32Array(n), py = new Int32Array(n);
  for (let i = 0; i < n; i++) px[i] = i * K;                       // todas en la fase 0
  // Las páginas 7 y 11 son las caras y comparten dueño (i % 4 = 3) y tick.
  const coste = Float64Array.from({ length: n }, (_, i) => (i === 7 ? 50 : i === 11 ? 30 : 1 + (i % 3)));
  // Con pesos iguales cada dueño admite una página más del 10 % de margen: el reparto se queda donde el límite lo deja.
  const pesos = new Float64Array(n).fill(1), dueno = Int16Array.from({ length: n }, (_, i) => i % 4);
  const m = { px, py, pesos, dueno, eco: eco(px, py, coste) };
  const una = repartirPonderado(m, 4);
  const movidas = una.reduce((s, d, i) => s + (d !== dueno[i] ? 1 : 0), 0);
  assert.ok(movidas >= 1 && movidas <= Math.ceil(n * FRACCION_TRASLADOS_ECO), `${movidas} traslados`);
  assert.equal(una[7], 3, 'la más cara se queda');
  const antes = celdas(dueno, m.eco.fase, coste, 4);
  const { dueno: final } = estabilizar(m, 4);
  assert.equal(final[7], 3);
  assert.notEqual(final[11], final[7], 'la segunda más cara no comparte tick con la primera');
  const despues = celdas(final, m.eco.fase, coste, 4);
  assert.ok(despues.maxCoste < antes.maxCoste, `carga máxima por tick ${antes.maxCoste} → ${despues.maxCoste}`);
});

test('alisarFasesEco: determinista, estable, no toca nada sin colisiones y respeta el modo sin eco', () => {
  const n = 96, { px, py } = filas(n), coste = Float64Array.from({ length: n }, (_, i) => 1 + (i * 7) % 5);
  const pesos = Float64Array.from({ length: n }, (_, i) => 3 + (i * 11) % 7);
  const dueno = Int16Array.from({ length: n }, (_, i) => i % 3);
  const m = { px, py, pesos, dueno, eco: eco(px, py, coste) };
  // Sin colisiones (una página por fase): devuelve el mismo arreglo.
  assert.equal(alisarFasesEco(dueno, pesos, m.eco, 3), dueno);
  // Con colisiones: dos corridas dan lo mismo y el resultado es un punto fijo.
  const colision = Int16Array.from({ length: n }, (_, i) => Math.floor(i / 32));
  const cm = { ...m, dueno: colision, eco: eco(px, py, coste) };
  const a = estabilizar(cm, 3), b = estabilizar(cm, 3);
  assert.deepEqual(a.dueno, b.dueno);
  assert.equal(repartirPonderado({ ...cm, dueno: a.dueno }, 3), a.dueno);
  // Sin `eco` (o con costes nulos) `repartirPonderado` es el de siempre.
  const sin = repartirPonderado({ px, py, pesos, dueno: colision }, 3);
  assert.deepEqual(repartirPonderado({ px, py, pesos, dueno: colision, eco: { ...cm.eco, coste: new Float64Array(n) } }, 3), sin);
  // Un dueño solo, o columnas desalineadas, no hacen nada.
  const unico = new Int16Array(n);
  assert.equal(alisarFasesEco(unico, pesos, m.eco, 1), unico);
  assert.equal(alisarFasesEco(colision, pesos, { ...m.eco, coste: new Float64Array(3) }, 3), colision);
});

test('la carga persistente medida corrige pesos empatados con un número acotado de cesiones', () => {
  const hilos = 4, n = 120;
  const { px, py } = filas(n);
  const pesos = new Float64Array(n).fill(12);
  const dueno = Int16Array.from(px, (_x, i) => Math.floor(i / 30));
  const medida = { px, py, pesos, dueno };
  assert.equal(repartirPonderado(medida, hilos), dueno);
  const nuevo = repartirPonderado({ ...medida, hiloMs: Float64Array.of(64, 40, 40, 40) }, hilos);
  assert.ok(nuevo.filter(h => h === 0).length < 30);
  assert.ok(nuevo.every(h => h >= 0 && h < hilos));
  assert.ok(nuevo.filter((h, i) => h !== dueno[i]).length <= limiteTrasladosCarga(n, hilos));
});

test('una medición inválida descarta toda la ventana de tiempos', () => {
  const n = 120, { px, py } = filas(n);
  const pesos = new Float64Array(n).fill(12);
  const dueno = Int16Array.from(px, (_, i) => Math.floor(i / 30));
  const medida = { px, py, pesos, dueno };
  for (const invalido of [NaN, Infinity, -Infinity, -1]) {
    const hiloMs = Float64Array.of(64, 40, 40, invalido);
    assert.equal(repartirPonderado({ ...medida, hiloMs }, 4), dueno, String(invalido));
  }
});

test('el tiempo total conserva un reparto equilibrado entre eco y organismos', () => {
  const { px, py } = filas(100);
  const dueno = Int16Array.from(px, (_, i) => Number(i >= 50));
  const lotes = Int32Array.from(dueno, h => h === 0 ? 768 : 0);
  const pesos = Float64Array.from(dueno, (h, i) => pesoPagina(h === 0 ? 0 : 3, 0, lotes[i]!));
  const fases = eco(px, py, Float64Array.from(lotes, costeEcoPagina));
  const medida = { px, py, pesos, dueno, eco: fases };

  // El dueño 0 invierte la mitad de su tiempo medio en eco. El dueño 1 lo invierte en organismos.
  assert.equal(repartirPonderado({ ...medida, hiloMs: Float64Array.of(24, 24) }, 2), dueno);
  const conSesgo = repartirPonderado({ ...medida, hiloMs: Float64Array.of(12, 24) }, 2);
  assert.ok(conSesgo.some((h, i) => dueno[i] === 1 && h === 0), 'restar eco desplaza carga hacia el dueño equivocado');
});

test('las páginas de menos del 2 % de la media alivian un dueño sobrecargado', () => {
  const hilos = 4, n = 600, { px, py } = filas(n);
  const pesos = new Float64Array(n).fill(1);
  const dueno = Int16Array.from(px, (_, i) => i < 300 ? 0 : 1 + Math.floor((i - 300) / 100));
  const nuevo = repartirPonderado({ px, py, pesos, dueno }, hilos);
  const movidas = nuevo.filter((h, i) => h !== dueno[i]).length;
  assert.ok(movidas > 0 && movidas <= limiteTrasladosCarga(n, hilos));
  assert.ok(nuevo.filter(h => h === 0).length < 300);
});

test('pesoPagina cuenta trabajo fijo de una página aparte de organismos y lotes', () => {
  assert.equal(pesoPagina(2, 5, 640), 12 + 8 + 5 + 10);
  assert.equal(costeEcoPagina(640), 10);
  assert.equal(costeEcoPagina(0), 0);
  assert.equal(costeEcoPagina(-3), 0);
});

// ── El motor: dt acotado, balance exacto y h=1 idéntico ──────────────────────────────────────────────────

interface Paso { tick: number; pagina: number; dt: number }

/** Observa cada paso material del dueño del hilo que llama (el 0; con `hilos: 1` es el único). */
function vigilarPasos(t: test.TestContext, lectura: () => number): Paso[] {
  const pasos: Paso[] = [], pasarAntes = MundoMaterial.prototype.pasarAntes;
  t.mock.method(MundoMaterial.prototype, 'pasarAntes', function(this: MundoMaterial, p: number, f: Forzamiento) {
    pasos.push({ tick: lectura(), pagina: p, dt: f.dt });
    pasarAntes.call(this, p, f);
  });
  return pasos;
}

test('una cesión y un alta mantienen dt = K, ninguna página se queda sin paso y el balance cierra con 0 diferencias', async t => {
  const periodo = 6, semilla = 7, hilos = 2;
  const mundo = createWorld(semilla, {
    ...DEFAULT_PARAMS, motor: { ...DEFAULT_PARAMS.motor, hilos },
    v23: { ...DEFAULT_PARAMS.v23, materia: true, duenos: true, cadenciaMateria: periodo },
  });
  // Dos personas en dos páginas que el reparto por tramos da al dueño 1: así quedan residentes con él.
  const paginas = Object.values(mundo.chunks), repartidas = repartirPorTramos(paginas.map(p => p.cx), paginas.map(p => p.cy), hilos);
  const delUno = paginas.filter((_, i) => repartidas[i] === 1).slice(0, 2);
  assert.equal(delUno.length, 2);
  delUno.forEach((pagina, i) => {
    const persona = mundo.people[i]!, x = pagina.cx * 16 + 8, y = pagina.cy * 16 + 8;
    persona.x = x; persona.y = y; persona.target = { x, y };
  });
  const motor = crearMotor(mundo, { ...unSoloDueno(semilla), hilos });
  const pasos = vigilarPasos(t, () => duenoSi(mundo)?.tick ?? 0);
  try {
    motor.paso([]);
    const d = duenoSi(mundo);
    assert.ok(d?.materia);
    const terreno = d.terrenoPercibido;
    const ajenas = delUno.map(p => terreno.paginaDe(p.cx, p.cy));
    for (const c of ajenas) assert.equal(terreno.duenoChunk[c], 1, 'la página es del dueño 1');
    const sinDiferencias = (): void => assert.deepEqual(balanceConservacion(mundo)?.diferencias, {});
    const avanzar = (ticks: number): void => { for (let i = 0; i < ticks; i++) { motor.paso([]); sinDiferencias(); } };
    const ceder = (c: number, destino: number): void => {
      d.ordenar(terreno.duenoChunk[c]!, [ORDEN.ceder, c, destino]);
      terreno.duenoSiguiente[c] = destino;
      motor.paso([]);
      terreno.asignar(c, destino);
      terreno.duenoSiguiente[c] = -1;
      sinDiferencias();
    };
    avanzar(2 * periodo);
    // Dos cesiones en ticks de residuos distintos (una justo en la fase de una página, otra a mitad de ciclo).
    const cedidas = ajenas.slice(0, 2);
    ceder(cedidas[0]!, 0);
    avanzar(1);
    ceder(cedidas[1]!, 0);
    avanzar(4 * periodo);
    for (const c of cedidas) {
      assert.equal(terreno.duenoChunk[c], 0);
      const suyos = pasos.filter(p => p.pagina === c);
      assert.ok(suyos.length >= 3, `la página ${c} cedida da pasos en su nuevo dueño (${suyos.length})`);
      for (const p of suyos) assert.equal(p.dt, periodo, `dt de la página cedida ${c} en el tick ${p.tick}`);
    }
    // Toda página del dueño 0 da su paso al menos una vez por ciclo y con dt acotado.
    const hasta = d.tick;
    for (const c of d.chunks) {
      const suyos = pasos.filter(p => p.pagina === c);
      assert.ok(suyos.length > 0, `la página ${c} nunca dio un paso`);
      assert.ok(hasta - suyos[suyos.length - 1]!.tick < periodo, `la página ${c} lleva ${hasta - suyos[suyos.length - 1]!.tick} ticks sin paso`);
    }
    for (const p of pasos) assert.ok(p.dt >= 1 && p.dt <= periodo, `dt ${p.dt} fuera de [1, ${periodo}]`);
    // El paso de cada página cae en su fase.
    for (const p of pasos) {
      assert.equal(p.tick % periodo, faseDePagina(terreno.paginaX[p.pagina]!, terreno.paginaY[p.pagina]!, periodo), `página ${p.pagina}`);
    }
  } finally { await motor.cerrar(); }
});

test('una página dada de alta entra en su fase con dt entre 1 y K y el balance cierra', async t => {
  const periodo = 6, semilla = 7;
  const mundo = createWorld(semilla, { ...DEFAULT_PARAMS, v23: { ...DEFAULT_PARAMS.v23, materia: true, cadenciaMateria: periodo } });
  const motor = crearMotor(mundo, unSoloDueno(semilla));
  const pasos = vigilarPasos(t, () => duenoSi(mundo)?.tick ?? 0);
  const origen = mundo.people.map(persona => ({ persona, x: persona.x, y: persona.y }));
  try {
    motor.paso([]);
    const d = duenoSi(mundo);
    assert.ok(d);
    const antes = new Set(d.chunks);
    for (const { persona, x, y } of origen) { persona.x = x + 192; persona.y = y; persona.target = { x: persona.x, y }; }
    for (let i = 0; i < 4 * periodo; i++) {
      motor.paso([]);
      assert.deepEqual(balanceConservacion(mundo)?.diferencias, {});
    }
    const nuevas = [...d.chunks].filter(c => !antes.has(c));
    assert.ok(nuevas.length > 0, 'el halo pide páginas nuevas');
    for (const c of nuevas) {
      const suyos = pasos.filter(p => p.pagina === c);
      assert.ok(suyos.length >= 2, `la página nueva ${c} da pasos (${suyos.length})`);
      for (const p of suyos) assert.ok(p.dt >= 1 && p.dt <= periodo);
    }
    // Ninguna página salta un ciclo mientras da pasos (las que el halo retira dejan de darlos, y eso es otra cosa).
    for (const c of new Set(pasos.map(p => p.pagina))) {
      const ticks = pasos.filter(p => p.pagina === c).map(p => p.tick);
      for (let i = 1; i < ticks.length; i++) assert.equal(ticks[i]! - ticks[i - 1]!, periodo, `página ${c}: pasos en ${ticks}`);
    }
  } finally { await motor.cerrar(); }
});

test('h = 1: dos corridas idénticas de 5 ciclos dan el mismo digesto y el paso material sí ocurrió', async t => {
  const periodo = 6, semilla = 7;
  const correr = async (): Promise<{ digesto: string; pasos: number }> => {
    const mundo = createWorld(semilla, { ...DEFAULT_PARAMS, v23: { ...DEFAULT_PARAMS.v23, materia: true, cadenciaMateria: periodo } });
    const motor = crearMotor(mundo, unSoloDueno(semilla));
    const pasos = vigilarPasos(t, () => duenoSi(mundo)?.tick ?? 0);
    try {
      for (let i = 0; i < 5 * periodo; i++) motor.paso([]);
      assert.deepEqual(balanceConservacion(mundo)?.diferencias, {});
      return { digesto: digestoCanonico(motor.vista()), pasos: pasos.length };
    } finally { await motor.cerrar(); t.mock.restoreAll(); }
  };
  const a = await correr(), b = await correr();
  assert.ok(a.pasos > 0);
  assert.equal(a.pasos, b.pasos);
  assert.equal(a.digesto, b.digesto);
});

test('una página que nunca dio un paso eco y se cede al tick siguiente integra desde su activación (no K de más)', async t => {
  const periodo = 24, semilla = 7, hilos = 2;
  const mundo = createWorld(semilla, {
    ...DEFAULT_PARAMS, motor: { ...DEFAULT_PARAMS.motor, hilos },
    v23: { ...DEFAULT_PARAMS.v23, materia: true, duenos: true, cadenciaMateria: periodo },
  });
  // Una página del dueño 1 cuya fase aún no ha llegado cuando se cede (en el tick 2): nunca ha dado un paso con su primer dueño.
  const paginas = Object.values(mundo.chunks), repartidas = repartirPorTramos(paginas.map(p => p.cx), paginas.map(p => p.cy), hilos);
  const candidata = paginas.find((p, i) => repartidas[i] === 1 && faseDePagina(p.cx, p.cy, periodo) >= 4);
  assert.ok(candidata, 'hay una página del dueño 1 con fase ≥ 4');
  const fase = faseDePagina(candidata.cx, candidata.cy, periodo);
  const persona = mundo.people[0]!, x = candidata.cx * 16 + 8, y = candidata.cy * 16 + 8;
  persona.x = x; persona.y = y; persona.target = { x, y };
  const activadaEn = mundo.tick;
  const motor = crearMotor(mundo, { ...unSoloDueno(semilla), hilos });
  const pasos = vigilarPasos(t, () => duenoSi(mundo)?.tick ?? 0);
  try {
    motor.paso([]);
    const d = duenoSi(mundo);
    assert.ok(d?.materia);
    const terreno = d.terrenoPercibido, pagina = terreno.paginaDe(candidata.cx, candidata.cy);
    assert.equal(terreno.duenoChunk[pagina], 1, 'la página es del dueño 1');
    // Cesión al dueño 0 recién arrancada: ningún paso eco de la página antes de ceder.
    d.ordenar(1, [ORDEN.ceder, pagina, 0]);
    terreno.duenoSiguiente[pagina] = 0;
    motor.paso([]);
    terreno.asignar(pagina, 0);
    terreno.duenoSiguiente[pagina] = -1;
    assert.equal(pasos.filter(p => p.pagina === pagina).length, 0, 'sin pasos antes de llegar a su fase');
    for (let i = 0; i < periodo + 2 && d.tick <= fase + 1; i++) motor.paso([]);
    const primero = pasos.find(p => p.pagina === pagina);
    assert.ok(primero, 'la página cedida da su primer paso en el dueño 0');
    assert.equal(primero.tick, fase, 'cae en su fase');
    assert.equal(primero.dt, primero.tick - activadaEn, `integra exactamente desde su activación (${activadaEn}), no K = ${periodo}`);
    assert.ok(primero.dt < periodo);
  } finally { await motor.cerrar(); }
});
