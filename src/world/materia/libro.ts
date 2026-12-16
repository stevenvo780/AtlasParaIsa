/**
 * Libro de conservación: balances exactos de átomos y energía de enlace, asientos y el pliegue en F0.
 * Σ lotes + Σ enVuelo = inicial + fuentes − sumideros, en bigint (I1, I2, I-C).
 */
import { ELEMENTOS, NE } from '../../shared/naturaleza.js';
import type { registrar } from '../invariantes.js';
import { TICKS_PER_DAY, type World } from '../mundo/tipos.js';
import { ENERGIA, type Libro, type MateriaCheckpoint, type Sustancia } from './tipos.js';

const ANCHO = NE + 1;
const MAX_SEGURO = BigInt(Number.MAX_SAFE_INTEGER);
/** Cuentas del mundo ya plegadas: inicial, fuentes y sumideros, un entero por elemento y otro para la energía. */
export type TotalesMateria = Pick<MateriaCheckpoint, 'inicial' | 'fuentes' | 'sumideros'>;

function entero(v: number, campo: string): bigint {
  if (!Number.isSafeInteger(v)) throw new Error(`Entero inseguro en ${campo}: ${v}.`);
  return BigInt(v);
}

function comoNumero(v: bigint, campo: string): number {
  if (typeof v !== 'bigint' || v < -MAX_SEGURO || v > MAX_SEGURO) throw new Error(`Entero inseguro en ${campo}: ${v}.`);
  return Number(v);
}

function validarBalance(vector: readonly bigint[], campo: string): void {
  if (vector.length !== ANCHO) throw new Error(`Ancho inválido en ${campo}.`);
  for (let i = 0; i < ANCHO; i++) {
    const v = vector[i]!;
    if (typeof v !== 'bigint' || i !== ENERGIA && v < 0n) throw new Error(`Balance inválido en ${campo}[${i}]: ${v}.`);
  }
}

/** Pares (sustancia, cuantos) en dos columnas planas: los `n` primeros de `id` y `q` (la `Lista` de la arena). */
export interface ParesPlanos { readonly id: ArrayLike<number>; readonly q: ArrayLike<number>; readonly n: number }

const esPlanos = (p: Iterable<readonly [number, number]> | ParesPlanos): p is ParesPlanos =>
  typeof (p as ParesPlanos).n === 'number' && (p as ParesPlanos).id !== undefined && (p as ParesPlanos).q !== undefined;

const DELTA_DOBLE = new Float64Array(ANCHO);
/** `DELTA_DOBLE` está ocupado por un `balancePares` en curso: una llamada anidada (un resolvedor de sustancias que vuelva a
 * pedir un balance) usa un búfer propio en vez de pisar el saldo de la exterior. Coste cero sin anidar. */
let deltaEnUso = false;

/** Σ de átomos y energía de enlace de unos pares, exacto en bigint. Con pares planos suma en doble mientras la cota de
 * `balanceDoble` garantiza que cada suma parcial es un entero exacto (el resultado es el mismo) y si no, en bigint. */
export function balancePares(
  pares: Iterable<readonly [number, number]> | ParesPlanos, sustancia: (id: number) => Readonly<Sustancia>,
): bigint[] {
  if (esPlanos(pares)) {
    const { id: ids, q, n } = pares;
    if (!Number.isSafeInteger(n) || n < 0 || n > ids.length || n > q.length) throw new Error(`Pares de materia inválidos: ${n}.`);
    const delta = deltaEnUso ? new Float64Array(ANCHO) : (deltaEnUso = true, DELTA_DOBLE);
    try {
      if (balanceDoble(ids, q, n, sustancia, delta)) {
        const balance = Array<bigint>(ANCHO);
        for (let i = 0; i < ANCHO; i++) balance[i] = BigInt(delta[i]!);
        return balance;
      }
    } finally {
      if (delta === DELTA_DOBLE) deltaEnUso = false;
    }
    const balance = Array<bigint>(ANCHO).fill(0n);
    for (let k = 0; k < n; k++) sumarPar(balance, ids[k]!, q[k]!, sustancia);
    return balance;
  }
  const balance = Array<bigint>(ANCHO).fill(0n);
  for (const [id, cantidad] of pares) sumarPar(balance, id, cantidad, sustancia);
  return balance;
}

function sumarPar(balance: bigint[], id: number, cantidad: number, sustancia: (id: number) => Readonly<Sustancia>): void {
  if (!Number.isInteger(id) || id < 0 || id > 0xffffffff) throw new Error(`Sustancia inválida: ${id}.`);
  const cuantos = entero(cantidad, 'cantidad');
  if (cuantos < 0n) throw new Error(`Cantidad negativa: ${cuantos}.`);
  if (id === 0) {
    balance[ENERGIA] += cuantos;
    return;
  }
  const s = sustancia(id);
  if (!s || s.id !== id || s.atomos.length !== NE) throw new Error(`Sustancia inválida: ${id}.`);
  for (let i = 0; i < NE; i++) balance[i] += cuantos * BigInt(s.atomos[i]!);
  balance[ENERGIA] += cuantos * entero(s.energia, 'energía de enlace');
}

/** Cota de Σ|términos| bajo la que un balance en doble es exacto (la mitad de 2⁵³: margen para el redondeo de la cota). */
const COTA_DOBLE = 2 ** 52;

/**
 * `balancePares` en doble para el camino caliente (fuentes, sumideros, garantías): las mismas comprobaciones con los mismos
 * errores, en `out`. Devuelve false si alguna suma parcial pudiera dejar de ser exacta; entonces vale `balancePares`.
 */
export function balanceDoble(ids: ArrayLike<number>, cant: ArrayLike<number>, n: number,
  sustancia: (id: number) => Readonly<Sustancia>, out: Float64Array): boolean {
  out.fill(0);
  let cota = 0;
  for (let k = 0; k < n; k++) {
    const id = ids[k]!, cuantos = cant[k]!;
    if (!Number.isInteger(id) || id < 0 || id > 0xffffffff) throw new Error(`Sustancia inválida: ${id}.`);
    if (!Number.isSafeInteger(cuantos)) throw new Error(`Entero inseguro en cantidad: ${cuantos}.`);
    if (cuantos < 0) throw new Error(`Cantidad negativa: ${cuantos}.`);
    if (id === 0) {
      out[ENERGIA]! += cuantos;
      cota += cuantos;
      continue;
    }
    const s = sustancia(id);
    if (!s || s.id !== id || s.atomos.length !== NE) throw new Error(`Sustancia inválida: ${id}.`);
    if (!Number.isSafeInteger(s.energia)) throw new Error(`Entero inseguro en energía de enlace: ${s.energia}.`);
    let atomos = 0;
    for (let i = 0; i < NE; i++) {
      const a = s.atomos[i]!;
      // Como `BigInt(a)` en `balancePares`: un recuento de átomos no entero es una sustancia corrupta, no se redondea.
      if (!Number.isSafeInteger(a)) throw new Error(`Sustancia inválida: ${id}.`);
      out[i]! += cuantos * a;
      atomos += Math.abs(a);
    }
    out[ENERGIA]! += cuantos * s.energia;
    cota += cuantos * (atomos + Math.abs(s.energia));
  }
  return cota < COTA_DOBLE;
}

/** `prepararAsiento` con un delta de `balanceDoble`, en `out`: las mismas comprobaciones y errores. */
export function prepararAsientoDoble(cuenta: Float64Array, delta: Float64Array, signo: 1 | -1, out: Float64Array): Float64Array {
  if (cuenta.length !== ANCHO || delta.length !== ANCHO) throw new Error('Ancho de asiento inválido.');
  for (let i = 0; i < ANCHO; i++) {
    const v = cuenta[i]!;
    if (!Number.isSafeInteger(v)) throw new Error(`Entero inseguro en cuenta[${i}]: ${v}.`);
    // Si la suma exacta pasa de 2⁵³ − 1, la redondeada también: el error es el mismo que en bigint.
    const r = v + signo * delta[i]!;
    if (!(Math.abs(r) <= Number.MAX_SAFE_INTEGER)) {
      throw new Error(`Entero inseguro en cuenta[${i}]: ${BigInt(v) + BigInt(signo) * BigInt(delta[i]!)}.`);
    }
    out[i] = r;
  }
  return out;
}

/** Valida el asiento entero antes de modificar el lote o el libro. */
export function prepararAsiento(cuenta: Float64Array, delta: readonly bigint[], signo: 1 | -1 = 1): Float64Array {
  if (cuenta.length !== ANCHO || delta.length !== ANCHO) throw new Error('Ancho de asiento inválido.');
  const factor = BigInt(signo);
  return cuenta.map((v, i) => {
    const cambio = delta[i]!;
    comoNumero(cambio, `asiento[${i}]`);
    return comoNumero(entero(v, `cuenta[${i}]`) + factor * cambio, `cuenta[${i}]`);
  });
}

function sumarCampo(libros: readonly Libro[], campo: keyof Libro): bigint[] {
  const suma = Array<bigint>(ANCHO).fill(0n);
  for (const libro of libros) {
    const cuenta = libro[campo];
    if (cuenta.length !== ANCHO) throw new Error(`Ancho inválido en ${campo}.`);
    for (let i = 0; i < ANCHO; i++) {
      const v = entero(cuenta[i]!, `${campo}[${i}]`);
      // Un abono puede dejar negativo el delta local de enVuelo hasta F0.
      if (campo !== 'enVuelo' && i !== ENERGIA && v < 0n) throw new Error(`Cuenta negativa en ${campo}[${i}].`);
      suma[i] += v;
    }
  }
  return suma;
}

/** Suma `enVuelo` de los hilos. Un abono puede dejar negativo el delta local hasta el pliegue en F0. */
export function sumarEnVuelo(libros: readonly Libro[]): bigint[] {
  const suma = sumarCampo(libros, 'enVuelo');
  validarBalance(suma, 'enVuelo');
  return suma;
}

function acumular(libros: readonly Libro[], totales: TotalesMateria): TotalesMateria {
  validarBalance(totales.inicial, 'inicial');
  validarBalance(totales.fuentes, 'fuentes');
  validarBalance(totales.sumideros, 'sumideros');
  const fuentes = sumarCampo(libros, 'fuentes').map((v, i) => totales.fuentes[i]! + v);
  const sumideros = sumarCampo(libros, 'sumideros').map((v, i) => totales.sumideros[i]! + v);
  return { inicial: totales.inicial, fuentes, sumideros };
}

/** Solo en F0 con todos los dueños detenidos. Devuelve los acumulados que sustituyen a los del mundo. */
export function plegarLibros(libros: readonly Libro[], totales: TotalesMateria): TotalesMateria {
  if (libros.length === 0) throw new Error('Falta el libro del hilo 0.');
  const nuevosTotales = acumular(libros, totales);
  const vuelos = sumarEnVuelo(libros).map((v, i) => comoNumero(v, `enVuelo[${i}]`));
  for (const libro of libros) {
    libro.enVuelo.fill(0);
    libro.fuentes.fill(0);
    libro.sumideros.fill(0);
  }
  libros[0]!.enVuelo.set(vuelos);
  return nuevosTotales;
}

function desbalances(totales: TotalesMateria, lotes: readonly bigint[], enVuelo: readonly bigint[]) {
  validarBalance(totales.inicial, 'inicial');
  validarBalance(totales.fuentes, 'fuentes');
  validarBalance(totales.sumideros, 'sumideros');
  validarBalance(lotes, 'lotes');
  validarBalance(enVuelo, 'enVuelo');
  const errores: { magnitud: string; esperado: bigint; observado: bigint }[] = [];
  for (let i = 0; i < ANCHO; i++) {
    const esperado = totales.inicial[i]! + totales.fuentes[i]! - totales.sumideros[i]!;
    const observado = lotes[i]! + enVuelo[i]!;
    if (esperado !== observado) errores.push({ magnitud: ELEMENTOS[i] ?? 'energía', esperado, observado });
  }
  return errores;
}

/** Falla si lotes + enVuelo no igualan inicial + fuentes − sumideros, elemento a elemento y en energía. */
export function comprobarConservacion(totales: TotalesMateria, lotes: readonly bigint[], enVuelo: readonly bigint[]): void {
  const [error] = desbalances(totales, lotes, enVuelo);
  if (error) throw new Error(`No se conserva ${error.magnitud}: se esperaba ${error.esperado}, hay ${error.observado}.`);
}

/** Invariante global de carril A y gravedad dura: la misma igualdad, una vez por día. */
export function registrarConservacion(
  alta: typeof registrar,
  leer: (mundo: World) => { totales: TotalesMateria; lotes: readonly bigint[]; libros: readonly Libro[] } | null,
): () => void {
  const id = 'materia.conservacion';
  return alta({
    id, carril: 'A', gravedad: 'dura', alcance: 'global', cadaTicks: TICKS_PER_DAY,
    comprobar(mundo) {
      const lectura = leer(mundo);
      if (!lectura) return [];
      const { totales, lotes, libros } = lectura;
      return desbalances(acumular(libros, totales), lotes, sumarEnVuelo(libros)).map(({ magnitud, esperado, observado }) => ({
        id, gravedad: 'dura', tick: mundo.tick, detalle: `No se conserva ${magnitud}.`,
        contexto: { magnitud, esperado: String(esperado), observado: String(observado) },
      }));
    },
  });
}
