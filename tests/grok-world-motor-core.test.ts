/**
 * Núcleo del motor de dueños e índices Morton: contadores, registro, rebalanceo,
 * reunión y localidad. Todo es determinista (h = 1, semilla fija, sin Math.random).
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import { NE } from '../src/shared/naturaleza.js';
import {
  cuentaPorDueno, duenoDeVecino, ordenMorton, pesosInicialesPorPoblacion, repartirPorTramos,
} from '../src/world/motor/bloques.js';
import {
  Contadores, crearLibros, registrarInvarianteBuzones, type BalanceBuzones, type TipoId,
} from '../src/world/motor/contadores.js';
import { compararLocalidad } from '../src/world/motor/localidad.js';
import {
  FRACCION_HILOS_MENOS, FRACCION_TRASLADOS_ECO, MARGEN_CARGA_ECO, MARGEN_EMPATE_HZ,
  PERIODO_REBALANCEO_TICKS, PESO_EMA, UMBRAL_DESEQUILIBRIO, VENTANAS_DESEQUILIBRADAS,
  alisarFasesEco, candidatosAuto, costeEcoPagina, desequilibrio, duenoPaginaNueva, hilosAuto,
  limiteTrasladosCarga, mediaMovil, pesoPagina, repartir, repartirPonderado, tiemposRepartoValidos,
  tocaRebalancear, type FasesEco, type MedidaReparto,
} from '../src/world/motor/rebalanceo.js';
import { MAX_BYTES_REGISTRO, RegistroContenido } from '../src/world/motor/registro.js';
import {
  baseReunionDe, cabeceraDe, fundir, fundirTecnologia, nuevosDe, parteCorteDe, parteCorteDeConVistas,
  reunir, sinCheckpointTecnologia,
} from '../src/world/motor/reunir.js';
import { ErrorFatalMotor } from '../src/world/paralelo/barrera.js';
import { listaInvariantes } from '../src/world/registro-invariantes.js';
import { createWorld } from '../src/world/mundo/crear.js';
import type { World } from '../src/world/mundo/tipos.js';
import { mortonCode } from '../src/world/soa/morton.js';

const SEMILLA = 20261216;
const TIPOS = ['uid', 'suceso', 'comunidad', 'estructura', 'nonce'] as const satisfies readonly TipoId[];

/** Generador lineal fijo. Sustituye a Math.random en las propiedades. */
function lcg(semilla: number): () => number {
  let estado = semilla >>> 0;
  return () => {
    estado = (Math.imul(estado, 1664525) + 1013904223) >>> 0;
    return estado;
  };
}

function tomar(contadores: Contadores, n: number): Record<TipoId, number[]> {
  const serie = (tipo: TipoId): number[] => Array.from({ length: n }, () => contadores.id(tipo));
  return {
    uid: serie('uid'), suceso: serie('suceso'), comunidad: serie('comunidad'),
    estructura: serie('estructura'), nonce: serie('nonce'),
  };
}

function balance(parcial: Partial<BalanceBuzones> = {}): BalanceBuzones {
  return {
    enviados: 0, aplicados: 0, devueltos: 0, depositados: 0, reenviados: 0, pendientes: 0, edadMaxGarantia: 0,
    ...parcial,
  };
}

function empaquetar(entradas: readonly Uint8Array[]): Uint8Array {
  const n = entradas.length;
  const total = entradas.reduce((suma, entrada) => suma + entrada.length, 0);
  const salida = new Uint8Array((n + 1) * 8 + total);
  const tabla = new DataView(salida.buffer);
  tabla.setBigUint64(0, BigInt(n), true);
  let acumulado = 0;
  for (let i = 0; i < n; i++) {
    const entrada = entradas[i]!;
    salida.set(entrada, (n + 1) * 8 + acumulado);
    acumulado += entrada.length;
    tabla.setBigUint64((i + 1) * 8, BigInt(acumulado), true);
  }
  return salida;
}

function malla(lado: number, hilos: number, coste: (x: number, y: number) => number, semilla = SEMILLA): MedidaReparto {
  const n = lado * lado;
  const medida: MedidaReparto = {
    chunks: new Int32Array(n), px: new Int32Array(n), py: new Int32Array(n),
    costeMs: new Float64Array(n), dueno: new Int16Array(n).fill(-1), hiloMs: new Float64Array(hilos),
  };
  for (let i = 0; i < n; i++) {
    medida.chunks[i] = semilla + i;
    medida.px[i] = (i % lado) - (lado >> 1);
    medida.py[i] = Math.floor(i / lado) - (lado >> 1);
    medida.costeMs[i] = coste(medida.px[i]!, medida.py[i]!);
  }
  return medida;
}

function cargaDe(medida: MedidaReparto, dueno: Int16Array, hilos: number): number[] {
  const totales = new Array<number>(hilos).fill(0);
  for (let i = 0; i < dueno.length; i++) totales[dueno[i]!]! += medida.costeMs[i]!;
  return totales;
}

function secuenciaMorton(medida: MedidaReparto, dueno: Int16Array): number[] {
  const orden = [...medida.chunks.keys()].sort((a, b) => {
    const ca = mortonCode(medida.px[a]!, medida.py[a]!);
    const cb = mortonCode(medida.px[b]!, medida.py[b]!);
    if (ca < cb) return -1;
    if (ca > cb) return 1;
    return medida.chunks[a]! - medida.chunks[b]!;
  });
  return orden.map(indice => dueno[indice]!);
}

function decodificar(codigo: bigint): [number, number] {
  let a = 0n;
  let b = 0n;
  for (let bit = 0n; bit < 32n; bit++) {
    a |= ((codigo >> (2n * bit)) & 1n) << bit;
    b |= ((codigo >> (2n * bit + 1n)) & 1n) << bit;
  }
  return [Number(a) - 0x80000000, Number(b) - 0x80000000];
}

function bitsEncendidos(palabras: readonly number[]): number {
  let cuenta = 0;
  for (const palabra of palabras) {
    let n = palabra >>> 0;
    while (n) { n &= n - 1; cuenta++; }
  }
  return cuenta;
}

let mundoCache: World | undefined;
function mundoSemilla(): World {
  mundoCache ??= createWorld(SEMILLA);
  return mundoCache;
}

test('contadores: el uid de personas y fauna es denso, y cada tipo avanza solo', () => {
  const local = new Contadores(1);
  const compartido = new Contadores(2);
  assert.equal(local.siguientes().uid, 1);
  assert.equal(compartido.siguientes().uid, 1);
  for (const tipo of TIPOS) {
    if (tipo !== 'uid') assert.equal(local.siguientes()[tipo], 0);
    for (let i = 0; i < 5; i++) assert.equal(local.id(tipo), compartido.id(tipo));
  }
  assert.deepEqual(local.siguientes(), { uid: 6, suceso: 5, comunidad: 5, estructura: 5, nonce: 5 });
  assert.deepEqual(local.siguientes(), compartido.siguientes());
  assert.equal(local.siguienteCronica, 0, 'pedir un id no consume la crónica');
});

test('contadores: unir por siguientes o por la misma memoria no repite ni deja huecos', () => {
  const origen = new Contadores(1);
  const primeros = tomar(origen, 4);
  const foto = origen.siguientes();
  assert.deepEqual(foto, { uid: 5, suceso: 4, comunidad: 4, estructura: 4, nonce: 4 });
  assert.deepEqual(origen.siguientes(), foto);
  const continuo = new Contadores(1, foto);
  const segundos = tomar(continuo, 4);
  for (const tipo of TIPOS) {
    const unidos = [...primeros[tipo], ...segundos[tipo]];
    const inicio = tipo === 'uid' ? 1 : 0;
    assert.equal(new Set(unidos).size, unidos.length);
    assert.deepEqual(unidos, Array.from({ length: 8 }, (_, i) => inicio + i));
  }

  const vistaA = new Contadores(2);
  assert.ok(vistaA.memoria);
  const vistaB = new Contadores(vistaA.memoria);
  assert.deepEqual([vistaA.id('uid'), vistaB.id('uid'), vistaA.id('uid'), vistaB.id('uid')], [1, 2, 3, 4]);
  assert.deepEqual([vistaB.id('nonce'), vistaA.id('nonce'), vistaB.id('nonce')], [0, 1, 2]);
  assert.equal(vistaA.siguientes().uid, vistaB.siguientes().uid);
  assert.equal(vistaB.id('suceso'), 0);
  assert.equal(vistaA.siguienteCronica, 0);
});

test('contadores: la crónica es otra celda, y el tope 2^53 o un inicio inválido son fatales', () => {
  const local = new Contadores(1);
  local.fijarCronica(8);
  assert.equal(local.siguienteCronica, 8);
  assert.equal(local.cronica(), 8);
  assert.equal(local.cronica(), 9);
  assert.equal(local.siguientes().suceso, 0);
  const compartido = new Contadores(2);
  compartido.fijarCronica(3);
  assert.equal(compartido.cronica(), 3);
  assert.equal(compartido.siguienteCronica, 4);

  const alTope = new Contadores(1, { estructura: 2 ** 53 });
  assert.throws(() => alTope.id('estructura'), ErrorFatalMotor);
  assert.equal(alTope.siguientes().estructura, 2 ** 53);
  const compartidoAlTope = new Contadores(2, { nonce: 2 ** 53 });
  assert.throws(() => compartidoAlTope.id('nonce'), ErrorFatalMotor);
  assert.equal(compartidoAlTope.siguientes().nonce, 2 ** 53);

  assert.throws(() => new Contadores(0), RangeError);
  assert.throws(() => new Contadores(1.5), RangeError);
  assert.throws(() => new Contadores(1, { uid: 0 }), RangeError);
  assert.throws(() => new Contadores(1, { nonce: -1 }), RangeError);
  assert.throws(() => new Contadores(1, { suceso: 1.5 }), RangeError);
  assert.throws(() => new Contadores(1, { comunidad: 2 ** 54 }), RangeError);
  assert.throws(() => new Contadores(1).fijarCronica(-1), RangeError);
  assert.throws(() => new Contadores(1).fijarCronica(Number.NaN), RangeError);
});

test('crearLibros: un libro por hilo, vistas aisladas y ancho NE + 1', () => {
  const ancho = NE + 1;
  const bytes = ancho * Float64Array.BYTES_PER_ELEMENT;
  const local = crearLibros(1);
  assert.equal(local.length, 1);
  assert.equal(local[0]!.enVuelo.buffer instanceof SharedArrayBuffer, false);
  assert.equal(local[0]!.enVuelo.buffer, local[0]!.fuentes.buffer);
  assert.equal(local[0]!.fuentes.byteOffset, bytes);
  assert.equal(local[0]!.sumideros.byteOffset, 2 * bytes);

  const libros = crearLibros(3);
  assert.equal(libros.length, 3);
  assert.ok(libros[0]!.enVuelo.buffer instanceof SharedArrayBuffer);
  assert.equal(libros[0]!.enVuelo.buffer.byteLength, 3 * 3 * bytes);
  assert.equal(libros[2]!.sumideros.buffer, libros[0]!.enVuelo.buffer);
  assert.equal(libros[2]!.sumideros.byteOffset, (2 * 3 + 2) * bytes);
  for (const libro of libros) {
    assert.equal(libro.enVuelo.length, ancho);
    assert.equal(libro.fuentes.length, ancho);
    assert.equal(libro.sumideros.length, ancho);
  }
  libros[0]!.enVuelo[0] = 1;
  libros[1]!.fuentes[1] = 2;
  libros[2]!.sumideros[2] = 3;
  assert.equal(libros[1]!.enVuelo[0], 0);
  assert.equal(libros[0]!.fuentes[1], 0);
  assert.equal(libros[0]!.sumideros[2], 0);
  assert.equal(libros[2]!.sumideros[2], 3);
  assert.throws(() => crearLibros(0), RangeError);
  assert.throws(() => crearLibros(Number.NaN), RangeError);
});

test('registrarInvarianteBuzones: el saldo cuadra, la garantía no pasa de dos ticks y el lector nulo calla', () => {
  assert.equal(listaInvariantes().some(entrada => entrada.id === 'motor-buzones'), false);
  let actual: BalanceBuzones | null = balance();
  const retirar = registrarInvarianteBuzones(() => actual);
  try {
    const inv = listaInvariantes().find(entrada => entrada.id === 'motor-buzones');
    assert.ok(inv);
    assert.equal(inv.carril, 'M1');
    assert.equal(inv.gravedad, 'dura');
    assert.equal(inv.cadaTicks, 60);
    assert.deepEqual(inv.comprobar({ tick: 4 } as World), []);
    actual = balance({ enviados: 5, aplicados: 2, devueltos: 1, depositados: 1, reenviados: 1 });
    assert.deepEqual(inv.comprobar({ tick: 4 } as World), []);
    actual = balance({ enviados: 1, aplicados: 1, edadMaxGarantia: 2 });
    assert.deepEqual(inv.comprobar({ tick: 4 } as World), []);

    actual = null;
    assert.deepEqual(inv.comprobar({ tick: 4 } as World), []);

    actual = balance({ enviados: 5, aplicados: 1 });
    const saldo = inv.comprobar({ tick: 19 } as World);
    assert.equal(saldo.length, 1);
    assert.equal(saldo[0]!.tick, 19);
    assert.match(saldo[0]!.detalle, /no cuadra/);
    assert.equal(saldo[0]!.esperado, 5);
    assert.equal(saldo[0]!.observado, 1);

    actual = balance({ enviados: 1, aplicados: 1, edadMaxGarantia: 4 });
    const edad = inv.comprobar({ tick: 7 } as World);
    assert.equal(edad.length, 1);
    assert.match(edad[0]!.detalle, /garantía/);
    assert.equal(edad[0]!.esperado, 2);
    assert.equal(edad[0]!.observado, 4);

    actual = balance({ enviados: 3, aplicados: 1, edadMaxGarantia: 3 });
    const ambos = inv.comprobar({ tick: 1 } as World);
    assert.equal(ambos.length, 2);
    assert.match(ambos[0]!.detalle, /no cuadra/);
    assert.match(ambos[1]!.detalle, /garantía/);

    for (const invalido of [balance({ pendientes: -1 }), balance({ enviados: 1.5 }), balance({ aplicados: Number.NaN }),
      balance({ depositados: Number.POSITIVE_INFINITY }), balance({ reenviados: 2 ** 53 + 1 })]) {
      actual = invalido;
      const hallazgo = inv.comprobar({ tick: 2 } as World);
      assert.equal(hallazgo.length, 1);
      assert.match(hallazgo[0]!.detalle, /inválido/);
    }
    assert.throws(() => registrarInvarianteBuzones(() => null), /motor-buzones/);
  } finally {
    retirar();
  }
  assert.equal(listaInvariantes().some(entrada => entrada.id === 'motor-buzones'), false);
});

test('registro: la misma clave publica un solo id, la lectura es una copia y guardar/cargar es estable', () => {
  assert.equal(MAX_BYTES_REGISTRO, 2 ** 36);
  assert.equal(new RegistroContenido(1).memoria, null);
  assert.ok(new RegistroContenido(2, 1024).memoria);
  assert.throws(() => new RegistroContenido(0), RangeError);
  assert.throws(() => new RegistroContenido(1.2), RangeError);

  for (const hilos of [1, 2]) {
    const registro = new RegistroContenido(hilos, 1 << 16);
    const receta = new Uint8Array([4, 5, 6]);
    const id = registro.insertar(receta);
    receta[0] = 0;
    assert.equal(registro.insertar(Uint8Array.of(4, 5, 6)), id);
    assert.equal(registro.insertar(Uint8Array.of(7)), id + 1);
    assert.equal(registro.insertar(new Uint8Array()), id + 2);
    assert.equal(registro.n, 3);
    const leido = registro.leer(id);
    assert.ok(leido);
    assert.deepEqual([...leido], [4, 5, 6]);
    leido[0] = 9;
    assert.deepEqual([...registro.leer(id)!], [4, 5, 6]);
    assert.equal(registro.leer(-1), undefined);
    assert.equal(registro.leer(1.5), undefined);
    assert.equal(registro.leer(99), undefined);
    const guardado = registro.guardar();
    assert.deepEqual(registro.guardar(), guardado);
    const copia = new RegistroContenido(hilos, 1 << 16);
    copia.cargar(guardado);
    assert.equal(copia.n, 3);
    assert.deepEqual([...copia.leer(1)!], [7]);
    assert.equal(copia.insertar(Uint8Array.of(4, 5, 6)), id);
    assert.equal(copia.insertar(Uint8Array.of(8)), 3);
    assert.throws(() => copia.cargar(guardado), /vacío/);
  }
});

test('registro: insertarNuevo es idempotente, el tope es fatal y un paquete corrupto no entra', () => {
  const registro = new RegistroContenido(1);
  let aceptados = 0;
  const firma = Uint8Array.of(1, 2, 3);
  assert.equal(registro.insertarNuevo(firma, () => { aceptados++; return true; }), 0);
  firma[0] = 9;
  assert.deepEqual([...registro.leer(0)!], [1, 2, 3]);
  assert.equal(registro.insertarNuevo(Uint8Array.of(1, 2, 3), () => { aceptados++; return true; }), undefined);
  assert.equal(aceptados, 1);
  assert.equal(registro.insertarNuevo(Uint8Array.of(4), () => false), undefined);
  assert.equal(registro.n, 1);
  assert.equal(registro.insertarNuevo(Uint8Array.of(4), () => true), 1);
  assert.equal(registro.n, 2);

  const chico = new RegistroContenido(2, 512);
  for (let i = 0; i < 12; i++) {
    const bytes = Uint8Array.of(i, i + 1, 7);
    assert.equal(chico.insertar(bytes), i);
    bytes[0] = 255;
  }
  assert.equal(chico.n, 12);
  for (let i = 0; i < 12; i++) assert.deepEqual([...chico.leer(i)!], [i, i + 1, 7]);
  assert.throws(() => chico.insertar(new Uint8Array(600)), ErrorFatalMotor);
  assert.equal(chico.n, 12);
  assert.deepEqual([...chico.leer(11)!], [11, 12, 7]);

  const vacio = new RegistroContenido(1);
  assert.throws(() => vacio.cargar(Uint8Array.of(1, 2, 3)), /truncado/);
  assert.throws(() => vacio.cargar(new Uint8Array(0)), /truncado/);
  const indiceCorto = new Uint8Array(8);
  new DataView(indiceCorto.buffer).setBigUint64(0, 2n, true);
  assert.throws(() => vacio.cargar(indiceCorto), /Índice/);
  const rango = empaquetar([Uint8Array.of(1)]);
  new DataView(rango.buffer).setBigUint64(8, 50n, true);
  assert.throws(() => vacio.cargar(rango), /Rango inválido/);
  assert.throws(() => vacio.cargar(empaquetar([Uint8Array.of(1, 2), Uint8Array.of(1, 2)])), /duplicada/);
  const sobra = empaquetar([Uint8Array.of(3)]);
  const conCola = new Uint8Array(sobra.length + 1);
  conCola.set(sobra);
  assert.throws(() => vacio.cargar(conCola), /Sobran/);
  assert.equal(vacio.n, 0);
});

test('mediaMovil y desequilibrio: la muestra arranca la media y lo no finito no pesa', () => {
  assert.equal(PESO_EMA, 0.25);
  assert.equal(mediaMovil(0, 5), 5);
  assert.equal(mediaMovil(-2, 5), 5);
  assert.equal(mediaMovil(Number.POSITIVE_INFINITY, 5), 5);
  assert.equal(mediaMovil(0, -3), 0);
  assert.equal(mediaMovil(0, Number.NaN), 0);
  assert.equal(mediaMovil(8, 4), 7);
  assert.equal(mediaMovil(8, Number.NaN), 6);
  assert.equal(mediaMovil(8, -1), 6);
  assert.equal(mediaMovil(8, Number.POSITIVE_INFINITY), 6);
  assert.equal(mediaMovil(4, 0), 3);
  let convergente = 1;
  for (let paso = 0; paso < 80; paso++) convergente = mediaMovil(convergente, 10);
  assert.ok(Math.abs(convergente - 10) < 1e-6);
  const recorrer = (semilla: number): number => {
    const siguiente = lcg(semilla);
    let ema = 0;
    for (let paso = 0; paso < 24; paso++) ema = mediaMovil(ema, siguiente() % 17);
    return ema;
  };
  assert.equal(recorrer(SEMILLA), recorrer(SEMILLA));
  assert.ok(Number.isFinite(recorrer(SEMILLA)) && recorrer(SEMILLA) >= 0);

  assert.equal(desequilibrio({ hiloMs: Float64Array.of(5, 5, 5, 5) }), 1);
  assert.equal(desequilibrio({ hiloMs: Float64Array.of(8, 4, 4, 4) }), 1.6);
  assert.equal(desequilibrio({ hiloMs: new Float64Array(0) }), 1);
  assert.equal(desequilibrio({ hiloMs: Float64Array.of(0, -4, Number.NaN) }), 1);
  assert.equal(desequilibrio({ hiloMs: Float64Array.of(10, Number.NaN, -3, 0, 10) }), 2.5);
});

test('tiemposRepartoValidos: rechaza negativos, NaN e infinitos; el cero y un largo distinto no corrigen', () => {
  assert.equal(tiemposRepartoValidos(Float64Array.of(0, 1, 2.5)), true);
  assert.equal(tiemposRepartoValidos(new Float64Array(0)), true);
  assert.equal(tiemposRepartoValidos(Float64Array.of(-0)), true);
  for (const malo of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY, -0.01]) {
    assert.equal(tiemposRepartoValidos(Float64Array.of(1, malo, 0)), false, String(malo));
  }

  const n = 40;
  const dueno = Int16Array.from({ length: n }, (_, i) => Math.floor(i / 10));
  const medida = {
    px: Int32Array.from({ length: n }, (_, i) => i),
    py: new Int32Array(n),
    pesos: new Float64Array(n).fill(12),
    dueno,
  };
  assert.equal(repartirPonderado(medida, 4), dueno);
  for (const hiloMs of [Float64Array.of(80, Number.NaN, 20, 20), Float64Array.of(80, -1, 20, 20),
    Float64Array.of(80, Number.POSITIVE_INFINITY, 20, 20), Float64Array.of(80, 20), new Float64Array(4)]) {
    assert.equal(repartirPonderado({ ...medida, hiloMs }, 4), dueno);
  }
  const sesgo = repartirPonderado({ ...medida, hiloMs: Float64Array.of(80, 20, 20, 20) }, 4);
  const movidas = [...sesgo].filter((hilo, i) => hilo !== dueno[i]).length;
  assert.ok([...sesgo].filter(hilo => hilo === 0).length < 10);
  assert.ok(movidas >= 1 && movidas <= limiteTrasladosCarga(n, 4));
  assert.equal([...sesgo].length, n);
});

test('repartir: conserva chunks, corta en Morton y respeta hilos = 1, hilos > páginas y el umbral', () => {
  const semilla = (origen: number): MedidaReparto => {
    const siguiente = lcg(origen);
    return malla(5, 3, () => 1 + (siguiente() % 7), origen);
  };
  const primera = semilla(SEMILLA);
  const costes = [...primera.costeMs];
  const duenosPrevios = [...primera.dueno];
  const asignacion = repartir(primera, 3);
  assert.deepEqual(repartir(semilla(SEMILLA), 3), asignacion);
  assert.deepEqual([...primera.costeMs], costes);
  assert.deepEqual([...primera.dueno], duenosPrevios);
  assert.ok(asignacion.every(dueno => dueno >= 0 && dueno < 3));
  const orden = secuenciaMorton(primera, asignacion);
  for (let k = 1; k < orden.length; k++) assert.ok(orden[k]! >= orden[k - 1]!);
  assert.deepEqual([...new Set(orden)], [0, 1, 2]);
  const total = [...primera.costeMs].reduce((a, b) => a + b, 0);
  assert.equal(cargaDe(primera, asignacion, 3).reduce((a, b) => a + b, 0), total);

  const desigual = malla(6, 3, (x, y) => (x < 0 && y < 0 ? 10 : 1));
  const porDesigual = cargaDe(desigual, repartir(desigual, 3), 3);
  const media = porDesigual.reduce((a, b) => a + b, 0) / 3;
  const topeChunk = Math.max(...desigual.costeMs);
  for (const coste of porDesigual) assert.ok(Math.abs(coste - media) <= topeChunk, `${coste} frente a ${media}`);

  const estableBase = malla(4, 3, () => 2);
  const parejo = repartir(estableBase, 3);
  const estable = { ...estableBase, dueno: parejo, hiloMs: Float64Array.of(10, 10, 10) };
  assert.ok(desequilibrio(estable) <= UMBRAL_DESEQUILIBRIO);
  assert.deepEqual(repartir(estable, 3), parejo);
  const inestable = { ...estableBase, dueno: parejo, hiloMs: Float64Array.of(40, 5, 5) };
  assert.ok(desequilibrio(inestable) > UMBRAL_DESEQUILIBRIO);
  assert.notDeepEqual(repartir(inestable, 3), parejo);
  const corto = { ...estableBase, dueno: parejo, hiloMs: Float64Array.of(40, 5) };
  assert.deepEqual(repartir(corto, 3), parejo);

  const pocos: MedidaReparto = {
    chunks: Int32Array.of(1, 2, 3), px: Int32Array.of(0, 1, 0), py: Int32Array.of(0, 0, 1),
    costeMs: Float64Array.of(1, 1, 1), dueno: Int16Array.of(-1, -1, -1), hiloMs: new Float64Array(8),
  };
  assert.deepEqual([...repartir(pocos, 1)], [0, 0, 0]);
  assert.deepEqual([...repartir(pocos, 8)], [1, 4, 6]);
  assert.ok(repartir(pocos, 8).every(dueno => dueno >= 0 && dueno < 8));
  const vacio: MedidaReparto = {
    chunks: new Int32Array(0), px: new Int32Array(0), py: new Int32Array(0),
    costeMs: new Float64Array(0), dueno: new Int16Array(0), hiloMs: new Float64Array(4),
  };
  assert.equal(repartir(vacio, 4).length, 0);
  assert.throws(() => repartir(vacio, 0), RangeError);
  assert.throws(() => repartir(vacio, 1.5), RangeError);
  assert.throws(() => repartir(vacio, -2), RangeError);
  assert.throws(() => repartir(vacio, Number.NaN), RangeError);

  const retrasado = malla(8, 4, () => 1);
  const pareja = repartir(retrasado, 4);
  const antes = cargaDe(retrasado, pareja, 4);
  retrasado.dueno = pareja;
  retrasado.hiloMs = Float64Array.from(antes.map((coste, hilo) => (hilo === 2 ? coste * 4 : coste)));
  const despues = cargaDe(retrasado, repartir(retrasado, 4), 4);
  assert.ok(despues[2]! < antes[2]!);
  assert.equal(despues.reduce((a, b) => a + b, 0), antes.reduce((a, b) => a + b, 0));
});

test('peso, eco y traslados: la página pesada no se parte y cada llamada cede como mucho su cupo', () => {
  assert.equal(FRACCION_TRASLADOS_ECO, 0.1);
  assert.equal(MARGEN_CARGA_ECO, 1.1);
  assert.equal(costeEcoPagina(0), 0);
  assert.equal(costeEcoPagina(-64), 0);
  assert.equal(costeEcoPagina(64), 1);
  assert.equal(costeEcoPagina(1), 1 / 64);
  assert.equal(pesoPagina(0, 0, 0), 12);
  assert.equal(pesoPagina(1, 2, 64), 19);
  assert.equal(pesoPagina(3, 0, -8), 24);
  assert.equal(pesoPagina(0, 0, 1), 12 + 1 / 64);
  assert.equal(limiteTrasladosCarga(0, 1), 0);
  assert.equal(limiteTrasladosCarga(0, 4), 3);
  assert.equal(limiteTrasladosCarga(10, 2), 1);
  assert.equal(limiteTrasladosCarga(25, 2), 3);
  assert.equal(limiteTrasladosCarga(3, 8), 7);

  const duenoUnico = Int16Array.of(0, 0);
  const medidaUnica = {
    px: Int32Array.of(0, 1), py: new Int32Array(2), pesos: Float64Array.of(1, 100), dueno: duenoUnico,
  };
  assert.equal(repartirPonderado(medidaUnica, 1), duenoUnico);
  const sola = Int16Array.of(3);
  assert.equal(repartirPonderado({
    px: Int32Array.of(0), py: Int32Array.of(0), pesos: Float64Array.of(9), dueno: sola,
  }, 6), sola);

  const n = 8;
  const dueno = new Int16Array(n);
  const pesos = Float64Array.from({ length: n }, (_, i) => (i === 0 ? 100 : 1));
  const nuevo = repartirPonderado({
    px: Int32Array.from({ length: n }, (_, i) => i), py: new Int32Array(n), pesos, dueno,
  }, 4);
  assert.equal(nuevo[0], 0);
  assert.ok([...nuevo].some((hilo, i) => i !== 0 && hilo !== 0));
  const movidas = [...nuevo].filter((hilo, i) => hilo !== dueno[i]).length;
  assert.ok(movidas >= 1 && movidas <= limiteTrasladosCarga(n, 4));
  assert.equal([...nuevo].reduce((suma, hilo) => suma + (hilo >= 0 && hilo < 4 ? 1 : 0), 0), n);

  const dos = Int16Array.of(0, 0);
  const conHueco = repartirPonderado({
    px: Int32Array.of(0, 1), py: Int32Array.of(0, 0), pesos: Float64Array.of(50, 1), dueno: dos,
  }, 5);
  assert.equal(conHueco[0], 0);
  assert.ok(conHueco[1]! > 0 && conHueco[1]! < 5);
  assert.equal([...conHueco].filter((hilo, i) => hilo !== dos[i]).length, 1);

  const muchas = 30;
  const todos = new Int16Array(muchas);
  const fases: FasesEco = {
    fase: new Int32Array(muchas), periodo: 4, coste: new Float64Array(muchas).fill(1),
  };
  const pesosIguales = new Float64Array(muchas).fill(1);
  const cupo = Math.max(1, Math.ceil(muchas * FRACCION_TRASLADOS_ECO));
  const una = alisarFasesEco(todos, pesosIguales, fases, 4);
  const otra = alisarFasesEco(new Int16Array(muchas), pesosIguales, fases, 4);
  assert.deepEqual(una, otra);
  assert.deepEqual([...todos], new Array<number>(muchas).fill(0));
  assert.equal(una[0], 0);
  assert.equal([...una].filter(hilo => hilo !== 0).length, cupo);
  const segunda = alisarFasesEco(una, pesosIguales, fases, 4);
  const extra = [...segunda].filter((hilo, i) => hilo !== una[i]).length;
  assert.ok(extra >= 1 && extra <= cupo);
  assert.notEqual(segunda, una);

  const quieto = Int16Array.of(0, 0, 1, 1);
  const sinChoque: FasesEco = { fase: Int32Array.of(0, 1, 0, 1), periodo: 2, coste: Float64Array.of(1, 1, 1, 1) };
  assert.equal(alisarFasesEco(quieto, Float64Array.of(1, 1, 1, 1), sinChoque, 2), quieto);
  assert.equal(alisarFasesEco(quieto, Float64Array.of(1, 1, 1, 1), { ...sinChoque, periodo: 0 }, 2), quieto);
  assert.equal(alisarFasesEco(quieto, Float64Array.of(1, 1, 1, 1), { ...sinChoque, coste: new Float64Array(2) }, 2), quieto);
  const unico = new Int16Array(4);
  assert.equal(alisarFasesEco(unico, Float64Array.of(1, 1, 1, 1), {
    fase: new Int32Array(4), periodo: 4, coste: Float64Array.of(1, 1, 1, 1),
  }, 1), unico);
});

test('duenoPaginaNueva, tocaRebalancear y hilosAuto: margen local, periodo y empate por el menor', () => {
  assert.equal(duenoPaginaNueva(Float64Array.of(10, 1, 40), 0, 3), 0);
  assert.equal(duenoPaginaNueva(Float64Array.of(10, 1, 40), 2, 3), 1);
  assert.equal(duenoPaginaNueva(Float64Array.of(20, 0), 0, 5), 1);
  assert.equal(duenoPaginaNueva(Float64Array.of(4, 4), 1, 1), 1);
  assert.equal(duenoPaginaNueva(Float64Array.of(0, 10), 1, 0), 0);

  assert.equal(PERIODO_REBALANCEO_TICKS, 240);
  assert.equal(VENTANAS_DESEQUILIBRADAS, 3);
  assert.equal(UMBRAL_DESEQUILIBRIO, 1.3);
  assert.equal(tocaRebalancear(0, []), false);
  assert.equal(tocaRebalancear(240, []), true);
  assert.equal(tocaRebalancear(480, [1]), true);
  assert.equal(tocaRebalancear(239, []), false);
  assert.equal(tocaRebalancear(61, [2, 2]), false);
  assert.equal(tocaRebalancear(61, [2, 2, 2]), true);
  assert.equal(tocaRebalancear(61, [9, 1.31, 1.31, 1.31]), true);
  assert.equal(tocaRebalancear(61, [1.31, 1.31, 1.3]), false);
  assert.equal(tocaRebalancear(61, [1.3, 1.3, 1.3]), false);

  assert.equal(FRACCION_HILOS_MENOS, 0.75);
  assert.equal(MARGEN_EMPATE_HZ, 0.02);
  assert.deepEqual(candidatosAuto(28), [28, 21]);
  assert.deepEqual(candidatosAuto(4), [4, 3]);
  assert.deepEqual(candidatosAuto(1), [1]);
  assert.deepEqual(candidatosAuto(0), [1]);
  assert.equal(hilosAuto(new Map(), 8.9), 8);
  assert.equal(hilosAuto(new Map([[8, 100], [4, 98], [6, 97]]), 8), 4);
  assert.equal(hilosAuto(new Map([[8, Number.NaN], [3, 0], [2, -5]]), 8), 8);
  assert.equal(hilosAuto(new Map([[40, 90], [8, 10]]), 8), 8);
  assert.equal(hilosAuto(new Map([[1.5, 100]]), 8), 8);
  assert.equal(hilosAuto(new Map([[1.5, 100], [4, 50]]), 8), 4);
});

interface TotalesTech {
  recipes: number; maxGeneration: number; manufactured: number; uses: number; utility: number; functionalDiversity: number;
}
interface TechMin {
  memories: { id: string; text: string }[];
  discoveries: Record<string, number>;
  points: number;
  recipes: { id: string; version: number }[];
  catalogue: { functions: number[]; totals: TotalesTech };
}

function totalesTech(maxGeneration: number): TotalesTech {
  return { recipes: 0, maxGeneration, manufactured: 0, uses: 0, utility: 0, functionalDiversity: 99 };
}

test('nuevosDe y fundir: solo lo nuevo, por id o por longitud, sin perder el orden de la base', () => {
  const baseIds = [{ id: 'a' }];
  const lista = [{ id: 'a' }, { id: 'b' }];
  assert.deepEqual(nuevosDe(baseIds, lista), [{ id: 'b' }]);
  assert.equal(baseIds.length, 1);
  assert.equal(lista.length, 2);
  assert.deepEqual(nuevosDe([], []), []);
  assert.deepEqual(nuevosDe([], [1, 2]), [1, 2]);
  assert.deepEqual(nuevosDe([{ id: 'a' }], []), []);
  assert.deepEqual(nuevosDe([], [{ id: 'a' }]), [{ id: 'a' }]);
  assert.deepEqual(nuevosDe([1, 2, 3], [9, 9, 9, 4]), [4]);
  assert.deepEqual(nuevosDe([{ id: 'a' }, { id: 'b' }], [{ id: 'b' }, { id: 'c' }, { id: 'a' }]), [{ id: 'c' }]);
  assert.deepEqual(fundir([1, 2], [[1, 2, 3], [1, 2, 3, 4]]), [1, 2, 3, 3, 4]);
  assert.equal(fundir('x', ['x', 'y', 'z']), 'y');
  assert.equal(fundir(false, [false, false]), false);
  assert.equal(fundir(false, [false, true]), true);
  assert.equal(fundir(undefined, [undefined, 3, 4]), 7);
  assert.equal(fundir(1, []), 1);
  assert.deepEqual(fundir({ n: 1, sub: { k: 1 } }, [{ n: 2, sub: { k: 1, q: 3 } }, { n: 1, sub: { k: 4 } }]),
    { n: 2, sub: { k: 4, q: 3 } });
  const punto = { points: 1 };
  assert.equal(fundir(punto, [undefined]), punto);
  assert.equal(fundirTecnologia(punto, [undefined]), punto);
});

test('fundirTecnologia: une memorias y recetas sin duplicar, OR de funciones y generación máxima', () => {
  const base: TechMin = {
    memories: [{ id: 'm0', text: 'base' }],
    discoveries: { fuego: 1, rueda: 0 },
    points: 2,
    recipes: [{ id: 'r1', version: 0 }],
    catalogue: { functions: [0b1, 0], totals: totalesTech(1) },
  };
  const duenoA: TechMin = {
    memories: [{ id: 'm0', text: 'base' }, { id: 'm1', text: 'a' }],
    discoveries: { fuego: 2, rueda: 0 },
    points: 5,
    recipes: [{ id: 'r1', version: 0 }, { id: 'r2', version: 1 }],
    catalogue: { functions: [0b100001, 0], totals: totalesTech(2) },
  };
  const duenoB: TechMin = {
    memories: [{ id: 'm0', text: 'base' }, { id: 'm1', text: 'dup' }, { id: 'm2', text: 'b' }],
    discoveries: { fuego: 1, agua: 4 },
    points: 3,
    recipes: [{ id: 'r2', version: 2 }, { id: 'r3', version: 1 }],
    catalogue: { functions: [0b1, 1 << 9], totals: totalesTech(4) },
  };
  const unida = fundirTecnologia(base, [duenoA, duenoB]) as TechMin;
  assert.deepEqual(unida.memories, [
    { id: 'm0', text: 'base' }, { id: 'm1', text: 'a' }, { id: 'm2', text: 'b' },
  ]);
  assert.deepEqual(unida.discoveries, { fuego: 2, rueda: 0, agua: 4 });
  assert.equal(unida.points, 6);
  assert.deepEqual(unida.recipes, [
    { id: 'r1', version: 0 }, { id: 'r2', version: 1 }, { id: 'r3', version: 1 },
  ]);
  assert.deepEqual(unida.catalogue.functions, [0b100001, 1 << 9]);
  assert.equal(unida.catalogue.totals.functionalDiversity, 3);
  assert.equal(unida.catalogue.totals.functionalDiversity, bitsEncendidos(unida.catalogue.functions));
  assert.equal(unida.catalogue.totals.maxGeneration, 4);
  const generica = fundir(base, [duenoA, duenoB]) as TechMin;
  assert.deepEqual(generica.catalogue.functions, [0b1, 0]);
  assert.equal(generica.catalogue.totals.functionalDiversity, 99);
  assert.equal(generica.catalogue.totals.maxGeneration, 5);

  const alReves = fundirTecnologia(base, [duenoB, duenoA]) as TechMin;
  assert.deepEqual(alReves.memories.map(memoria => memoria.id), ['m0', 'm1', 'm2']);
  assert.equal(alReves.memories[1]!.text, 'dup');
  assert.equal(alReves.recipes.find(receta => receta.id === 'r2')!.version, 2);
  assert.deepEqual(alReves.recipes.map(receta => receta.id), ['r1', 'r2', 'r3']);
  assert.deepEqual(alReves.catalogue.functions, unida.catalogue.functions);
  assert.equal(alReves.catalogue.totals.functionalDiversity, unida.catalogue.totals.functionalDiversity);
  assert.equal(alReves.catalogue.totals.maxGeneration, unida.catalogue.totals.maxGeneration);
  assert.equal(alReves.points, 6);
  assert.deepEqual(alReves.discoveries, unida.discoveries);
  assert.equal(new Set(unida.memories.map(memoria => memoria.id)).size, unida.memories.length);
  assert.equal(new Set(unida.recipes.map(receta => receta.id)).size, unida.recipes.length);
  assert.equal(fundirTecnologia(base, [undefined, undefined]), base);
  assert.equal(fundirTecnologia(undefined, [undefined]), undefined);
});

test('cabecera, parte y base: el corte limpio vacía el espacio y quita el checkpoint', () => {
  const mundo = mundoSemilla();
  assert.equal(mundo.seed, SEMILLA);
  assert.equal(mundo.tick, 0);
  assert.ok(mundo.technology.checkpoint);
  const cabecera = cabeceraDe(mundo);
  assert.notEqual(cabecera, mundo);
  assert.deepEqual(cabecera.tiles, []);
  assert.notEqual(cabecera.tiles, mundo.tiles);
  assert.equal(cabecera.people.length, 0);
  assert.equal(cabecera.animals.length, 0);
  assert.notEqual(cabecera.animals, mundo.animals);
  assert.equal(cabecera.structures.length, 0);
  assert.equal(Object.keys(cabecera.chunks).length, 0);
  assert.equal(cabecera.retiredChunks.length, 0);
  assert.equal(cabecera.legacy.length, 0);
  assert.equal(cabecera.retiredLegacy.length, 0);
  assert.equal(cabecera.events.length, 0);
  assert.equal(cabecera.history.length, 0);
  assert.equal(cabecera.chronicleJournal, undefined);
  assert.equal(cabecera.seed, SEMILLA);
  assert.equal(cabecera.technology, mundo.technology);
  assert.equal(cabecera.memories, mundo.memories);
  const clon = structuredClone(cabecera);
  clon.memories.push({ ...clon.memories[0]!, id: 'solo-clon' });
  assert.equal(mundo.memories.some(memoria => memoria.id === 'solo-clon'), false);

  const sinPunto = sinCheckpointTecnologia(mundo.technology);
  assert.ok(sinPunto);
  assert.equal(Object.hasOwn(sinPunto, 'checkpoint'), false);
  assert.equal(sinPunto.recipeCounter, mundo.technology.recipeCounter);
  assert.equal(sinPunto.recipes, mundo.technology.recipes);
  assert.ok(mundo.technology.checkpoint);
  assert.equal(sinCheckpointTecnologia(undefined), undefined);

  const base = baseReunionDe(cabecera);
  assert.equal(Object.hasOwn(base.technology, 'checkpoint'), false);
  assert.ok(cabecera.technology.checkpoint);
  const parte = parteCorteDe(mundo);
  assert.equal(Object.hasOwn(parte.technology, 'checkpoint'), false);
  assert.equal(parte.people, mundo.people);
  assert.equal(Object.hasOwn(parte, 'vistasV23'), true);
  assert.equal(parte.vistasV23, undefined);
  const sinVistas = parteCorteDeConVistas(mundo, false);
  assert.equal(Object.hasOwn(sinVistas, 'vistasV23'), false);
  assert.equal(Object.hasOwn(sinVistas.technology, 'checkpoint'), false);
});

test('reunir en un borde limpio (h = 1): suma un solo escritor y no duplica ni pierde', () => {
  const mundo = mundoSemilla();
  const personas = mundo.people.length;
  const memorias = mundo.memories.map(memoria => memoria.id);
  const teselas = mundo.tiles.length;
  const claves = Object.keys(mundo.chunks).sort();
  const cabecera = cabeceraDe(mundo);
  const base = baseReunionDe(cabecera);
  const parte = structuredClone(parteCorteDeConVistas(cabecera, false));
  const memoria = structuredClone(mundo.memories[0]!);
  memoria.id = 'memoria-h1';
  parte.memories.push(memoria);
  const persona = structuredClone(mundo.people[0]!);
  persona.id = 'persona-h1';
  parte.people.push(persona);
  const tesela = structuredClone(mundo.tiles[0]!);
  tesela.x = 400;
  tesela.y = -400;
  parte.tiles.push(tesela);
  const claveChunk = claves[0]!;
  parte.chunks['40,-40'] = structuredClone(mundo.chunks[claveChunk]!);
  parte.discoveredChunks = mundo.discoveredChunks + 3;
  parte.birthCounter = mundo.birthCounter + 4;
  parte.technology.recipeCounter = base.technology.recipeCounter + 2;
  parte.blueprintCounter = 11;
  const siguientes = { uid: 40, suceso: 1, comunidad: 9, estructura: 6, nonce: 2 };
  const reunido = reunir(mundo, base, [parte], siguientes, false, false);
  const otraVez = reunir(mundo, base, [structuredClone(parte)], siguientes, false, false);
  assert.deepEqual(reunido.people.map(p => p.id), otraVez.people.map(p => p.id));
  assert.deepEqual(reunido.memories.map(m => m.id), otraVez.memories.map(m => m.id));
  assert.equal(reunido.technology.recipeCounter, otraVez.technology.recipeCounter);
  assert.equal(reunido.people.length, personas + 1);
  assert.equal(new Set(reunido.people.map(p => p.id)).size, reunido.people.length);
  assert.ok(reunido.people.some(p => p.id === 'persona-h1'));
  assert.deepEqual(reunido.memories.map(m => m.id), [...memorias, 'memoria-h1']);
  assert.equal(new Set(reunido.memories.map(m => m.id)).size, reunido.memories.length);
  assert.equal(reunido.tiles.length, teselas + 1);
  assert.equal(reunido.tiles[reunido.tiles.length - 1]!.x, 400);
  assert.deepEqual(Object.keys(reunido.chunks).sort(), [...claves, '40,-40'].sort());
  assert.equal(reunido.discoveredChunks, mundo.discoveredChunks + 3);
  assert.equal(reunido.birthCounter, mundo.birthCounter + 4);
  assert.equal(reunido.technology.recipeCounter, base.technology.recipeCounter + 2);
  assert.equal(reunido.technology.checkpoint, undefined);
  assert.equal(reunido.blueprintCounter, 11);
  assert.equal(reunido.siguienteUid, 40);
  assert.equal(reunido.communityCounter, Math.max(mundo.communityCounter, 9));
  assert.equal(reunido.structureCounter, Math.max(mundo.structureCounter, 6));
  assert.equal(reunido.tick, 0);
  assert.equal(reunido.seed, SEMILLA);
  assert.equal(reunido.events.length, mundo.events.length);
  assert.equal(mundo.people.length, personas);
  assert.ok(mundo.technology.checkpoint);
  assert.deepEqual(reunido.animalDynamics, mundo.animalDynamics);
});

test('reunir sin partes adopta o copia al coordinador y escribe los contadores', () => {
  const fresco = createWorld(SEMILLA);
  const base = baseReunionDe(cabeceraDe(fresco));
  const siguientes = { uid: 3, suceso: 1, comunidad: 2, estructura: 4, nonce: 5 };
  const copiado = reunir(fresco, base, [], siguientes, false, false);
  assert.notEqual(copiado.people, fresco.people);
  assert.notEqual(copiado.tiles, fresco.tiles);
  copiado.people[0]!.name = 'copia';
  assert.notEqual(fresco.people[0]!.name, 'copia');
  assert.equal(copiado.people.length, fresco.people.length);
  assert.equal(copiado.siguienteUid, 3);
  assert.equal(copiado.communityCounter, Math.max(fresco.communityCounter, 2));
  assert.equal(copiado.structureCounter, Math.max(fresco.structureCounter, 4));
  assert.equal(copiado.technology.checkpoint, undefined);
  assert.ok(fresco.technology.checkpoint);
  const adoptado = reunir(fresco, base, [], siguientes, true, false);
  assert.equal(adoptado.people, fresco.people);
  assert.equal(adoptado.tiles, fresco.tiles);
  assert.equal(adoptado.siguienteUid, 3);
});

test('Morton: ida y vuelta en int32, bloque alineado contiguo y cuadrante Z', () => {
  assert.equal(mortonCode(-0x80000000, -0x80000000), 0n);
  assert.equal(mortonCode(0x7fffffff, 0x7fffffff), 2n ** 64n - 1n);
  assert.notEqual(mortonCode(0, 1), mortonCode(1, 0));
  const puntos: [number, number][] = [
    [0, 0], [0x7fffffff, 0x7fffffff], [-0x80000000, -0x80000000], [0x7fffffff, -0x80000000],
    [0x40000000, -0x40000000], [0x40000000 - 1, 0x40000000], [-1, 0], [1 << 20, -(1 << 20)],
  ];
  for (let y = -4; y <= 4; y++) for (let x = -4; x <= 4; x++) puntos.push([x, y]);
  const siguiente = lcg(SEMILLA);
  for (let i = 0; i < 128; i++) puntos.push([(siguiente() % 2001) - 1000, (siguiente() % 2001) - 1000]);
  const unicos = new Map<string, [number, number]>();
  for (const punto of puntos) unicos.set(`${punto[0]},${punto[1]}`, punto);
  const codigos = [...unicos.values()].map(([x, y]) => mortonCode(x, y));
  assert.equal(new Set(codigos.map(codigo => codigo.toString())).size, unicos.size);
  let i = 0;
  for (const [x, y] of unicos.values()) {
    const codigo = codigos[i]!;
    assert.ok(codigo >= 0n && codigo < 2n ** 64n);
    assert.deepEqual(decodificar(codigo), [x, y]);
    i++;
  }
  const bloque = (x0: number, y0: number, k: number): void => {
    const lado = 1 << k;
    const rango: bigint[] = [];
    for (let dy = 0; dy < lado; dy++) for (let dx = 0; dx < lado; dx++) {
      const codigo = mortonCode(x0 + dx, y0 + dy);
      assert.deepEqual(decodificar(codigo), [x0 + dx, y0 + dy]);
      rango.push(codigo);
    }
    rango.sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
    const span = BigInt(lado * lado);
    assert.equal(rango[0]! % span, 0n);
    for (let j = 1; j < rango.length; j++) assert.equal(rango[j]! - rango[j - 1]!, 1n);
  };
  bloque(0, 0, 3);
  bloque(-8, -8, 3);
  bloque(0x40000000, 0x40000000, 2);
  bloque(0x40000000, -0x40000000, 2);
  bloque(-0x80000000, -0x80000000, 1);
  bloque(0x7ffffffc, 0x7ffffffc, 2);
  const cuadrante = (x: number, y: number): void => {
    const a = mortonCode(x, y);
    const b = mortonCode(x + 1, y);
    const c = mortonCode(x, y + 1);
    const d = mortonCode(x + 1, y + 1);
    assert.ok(a < b && b < c && c < d);
    assert.equal(d - a, 3n);
  };
  cuadrante(0, 0);
  cuadrante(-2, -4);
  cuadrante(0x40000000, -0x40000000);
  cuadrante(0x7ffffffe, 0x7ffffffe);
  for (const [x, y] of [[0.5, 0], [0, -0.5], [Number.NaN, 0], [Number.POSITIVE_INFINITY, 1],
    [0x80000000, 0], [0, -0x80000001], [-0x80000001, -0x80000000]] as const) {
    assert.throws(() => mortonCode(x, y), RangeError);
  }
});

test('bloques: pesos por población, tramos Morton, vecino de Chebyshev y hilos de más', () => {
  const pesos = pesosInicialesPorPoblacion(['0,0', '1,0', '-1,2'], [
    { x: 0, y: 0 }, { x: 15.9, y: 15 }, { x: 16, y: 0 }, { x: -0.2, y: 47 }, { x: 1e12, y: 0 }, { x: 3, y: -1 },
  ]);
  assert.deepEqual([...pesos], [3, 2, 2]);
  assert.equal(pesosInicialesPorPoblacion([], []).length, 0);
  const repetidos = ordenMorton(Int32Array.of(1, 1, 0), Int32Array.of(2, 2, 0));
  assert.deepEqual([...repetidos], [2, 0, 1]);
  assert.ok(mortonCode(0, 0) < mortonCode(1, 2));

  const px: number[] = [];
  const py: number[] = [];
  for (let y = 0; y < 4; y++) for (let x = 0; x < 4; x++) { px.push(x - 2); py.push(y - 2); }
  const dueno = repartirPorTramos(px, py, 4);
  assert.deepEqual([...cuentaPorDueno(dueno, 4)], [4, 4, 4, 4]);
  const secuencia = [...ordenMorton(px, py)].map(indice => dueno[indice]!);
  for (let k = 1; k < secuencia.length; k++) assert.ok(secuencia[k]! >= secuencia[k - 1]!);
  assert.ok([...repartirPorTramos(px, py, 1)].every(hilo => hilo === 0));
  assert.equal(repartirPorTramos([], [], 4).length, 0);
  const orden = ordenMorton(px, py);
  const peso = px.map(() => 1);
  peso[orden[0]!] = 100;
  const pesado = repartirPorTramos(px, py, 4, peso);
  assert.ok(cuentaPorDueno(pesado, 4)[pesado[orden[0]!]!]! < 4);
  const linea = [0, 1, 2, 3];
  const ceros = [0, 0, 0, 0];
  assert.deepEqual(repartirPorTramos(linea, ceros, 2, [0, -2, 6, 6]), repartirPorTramos(linea, ceros, 2, [6, 6, 6, 6]));
  assert.deepEqual(repartirPorTramos(linea, ceros, 2, [-1, 0, -5, 0]), repartirPorTramos(linea, ceros, 2));
  const deMas = repartirPorTramos([0, 1, 2], ceros.slice(0, 3), 5);
  assert.equal(deMas.length, 3);
  assert.ok([...deMas].every(hilo => hilo >= 0 && hilo < 5));
  const ordenDeMas = [...ordenMorton([0, 1, 2], [0, 0, 0])].map(indice => deMas[indice]!);
  for (let k = 1; k < ordenDeMas.length; k++) assert.ok(ordenDeMas[k]! >= ordenDeMas[k - 1]!);
  assert.equal([...cuentaPorDueno(deMas, 5)].reduce((a, b) => a + b, 0), 3);
  assert.deepEqual([...cuentaPorDueno(Int16Array.of(-1, 0, 0, 2), 4)], [2, 0, 1, 0]);
  assert.throws(() => repartirPorTramos([0], [0], 0), RangeError);
  assert.throws(() => repartirPorTramos([0], [0], 1.5), RangeError);
  assert.throws(() => repartirPorTramos([0], [0], 0x8000), RangeError);

  assert.equal(duenoDeVecino(5, 5, [], [], [], 7), 7);
  assert.equal(duenoDeVecino(0, 0, [10], [0], [-1], 3), 3);
  assert.equal(duenoDeVecino(0, 0, [3, 1], [0, 0], [1, 2], 0), 2);
  assert.equal(duenoDeVecino(0, 0, [2, 3], [2, 0], [8, 9], 0), 8);
  assert.equal(duenoDeVecino(1, 0, [0, 2], [0, 0], [4, 5], 5), 5);
  assert.equal(duenoDeVecino(1, 0, [0, 2], [0, 0], [4, 6], 5), 4);
});

test('compararLocalidad: Morton contra el reparto vigente, dominios, cesión y entradas inválidas', () => {
  const medida: MedidaReparto = {
    chunks: Int32Array.of(1, 2), px: Int32Array.of(0, 1), py: Int32Array.of(0, 0),
    costeMs: Float64Array.of(4, 6), dueno: Int16Array.of(0, 0), hiloMs: Float64Array.of(10, 1),
  };
  const antes = medida.dueno.slice();
  const comparado = compararLocalidad(medida, 2, {
    calibracion: { pasos: 10, serieMs: 1, haloMsPorExtremo: 1, otroDominioMsPorExtremo: 0, cesionMsPorExtremo: 10 },
    presupuestoPasoMs: 20, pasoObservadoMs: 11,
  });
  assert.deepEqual(medida.dueno, antes);
  assert.equal(comparado.chunksMedidos, 2);
  assert.equal(comparado.desequilibrioObservado, 20 / 11);
  assert.equal(comparado.holguraObservadaMs, 9);
  const vigente = comparado.planes.find(plan => plan.nombre === 'vigente');
  const morton = comparado.planes.find(plan => plan.nombre === 'morton');
  assert.ok(vigente && morton);
  assert.deepEqual(morton.dueños, repartir(medida, 2));
  assert.equal(vigente.paresDeHalo, 0);
  assert.equal(vigente.cargaCriticaMs, 10);
  assert.equal(morton.paresDeHalo, 1);
  assert.equal(morton.chunksCedidos, 1);
  assert.ok((morton.pasoEstimadoMs ?? 0) < (vigente.pasoEstimadoMs ?? 0));
  assert.equal(comparado.preferido, 'morton');

  const separado: MedidaReparto = {
    chunks: Int32Array.of(1, 2), px: Int32Array.of(0, 1), py: Int32Array.of(0, 0),
    costeMs: Float64Array.of(4, 6), dueno: Int16Array.of(0, 1), hiloMs: Float64Array.of(4, 6),
  };
  const dominios = compararLocalidad(separado, 2, {
    dominioPorHilo: [0, 1], presupuestoPasoMs: 12, pasoObservadoMs: 11,
    calibracion: { pasos: 10, serieMs: 1, haloMsPorExtremo: 1, otroDominioMsPorExtremo: 2, cesionMsPorExtremo: 40 },
  });
  const plan = dominios.planes[0]!;
  assert.equal(plan.nombre, 'vigente');
  assert.equal(plan.paresDeHalo, 1);
  assert.equal(plan.paresEntreDominios, 1);
  assert.deepEqual(plan.haloMsPorHilo, [3, 3]);
  assert.equal(plan.chunksCedidos, 0);
  assert.equal(plan.pasoEstimadoMs, 10);
  assert.equal(plan.holguraEstimadaMs, 2);
  assert.equal(dominios.holguraObservadaMs, 1);
  assert.equal(plan.desequilibrio, 1.2);
  const mismoDominio = compararLocalidad(separado, 2, { dominioPorHilo: [0, 0] });
  assert.equal(mismoDominio.planes[0]!.paresEntreDominios, 0);
  assert.equal(mismoDominio.planes[0]!.pasoEstimadoMs, null);

  const nuevo: MedidaReparto = { ...separado, costeMs: Float64Array.of(0, 6) };
  const suplente = compararLocalidad(nuevo, 2);
  assert.equal(suplente.chunksMedidos, 1);
  for (const candidato of suplente.planes) assert.deepEqual(candidato.cargaMsPorHilo, [6, 6]);

  const sinDueno: MedidaReparto = { ...separado, costeMs: Float64Array.of(4, 6), dueno: Int16Array.of(-1, -1) };
  const nombres = compararLocalidad(sinDueno, 2).planes.map(planLocal => planLocal.nombre);
  assert.deepEqual(nombres, ['morton', 'mortonTranspuesto']);

  assert.throws(() => compararLocalidad(separado, 0), RangeError);
  assert.throws(() => compararLocalidad(separado, 0x8001), RangeError);
  assert.throws(() => compararLocalidad({ ...separado, px: Int32Array.of(0) }, 2), RangeError);
  assert.throws(() => compararLocalidad({
    ...separado, px: Int32Array.of(0, 0), py: Int32Array.of(1, 1),
  }, 2), /Página repetida: 0,1/);
  assert.throws(() => compararLocalidad(separado, 2, { dominioPorHilo: [0] }), RangeError);
  assert.throws(() => compararLocalidad(separado, 2, {
    calibracion: { pasos: 1.5, serieMs: 0, haloMsPorExtremo: 0, otroDominioMsPorExtremo: 0, cesionMsPorExtremo: 0 },
  }), RangeError);
  assert.throws(() => compararLocalidad(separado, 2, {
    calibracion: { pasos: 1, serieMs: 0, haloMsPorExtremo: 0, otroDominioMsPorExtremo: 1, cesionMsPorExtremo: 0 },
  }), RangeError);
  assert.throws(() => compararLocalidad(separado, 2, { presupuestoPasoMs: -1 }), RangeError);
  assert.throws(() => compararLocalidad(separado, 2, { pasoObservadoMs: Number.NaN }), RangeError);
});
