/**
 * Buzones MPSC del tick: enrutan cada intento a las colas M, A, B, C o F0 según fase y tipo.
 * Con varios hilos viven en SAB crecible; con un solo dueño, en arreglos locales del coordinador.
 */
import { ErrorFatalMotor } from '../paralelo/barrera.js';
import { crecerSAB, crearSAB } from '../soa/arena.js';
import type { Buzon, Cola, Hilo, Intento } from './contratos.js';
import { ORDEN, TipoIntento } from './contratos.js';

/** Fase del tick en curso (F0–F6), la misma para todos los dueños. */
export type FaseMotor = 0 | 1 | 2 | 3 | 4 | 5 | 6;
const FASE_LECTURA = { M: 1, A: 5, B: 1, C: 6, F0: 0 } as const;
const PALABRA = Float64Array.BYTES_PER_ELEMENT;
const CABECERA = 10;
/** Tope por cola si el anfitrión no da otro. Es reserva virtual, no memoria usada: 28 dueños × 4 colas
 * caben de sobra en los 128 TiB de direcciones. Las leyes no preguntan a la máquina, así que el
 * anfitrión que quiera el límite físico lo pasa al construir `Buzones`. */
export const MAX_BYTES_COLA = 2 ** 36;

function colaDe(fase: FaseMotor, tipo: Intento['tipo']): Cola {
  if (tipo === TipoIntento.Migrante) return 'M';
  if (tipo === TipoIntento.Activar || tipo === TipoIntento.Global) return 'F0';
  if (tipo === TipoIntento.Admitido || (tipo === TipoIntento.LiquidarTrueque && fase === 5)) return 'C';
  return fase >= 1 && fase <= 4 ? 'A' : 'B';
}

function barajar<T>(lote: T[], azar: () => number): void {
  for (let i = lote.length - 1; i > 0; i--) {
    const j = Math.floor(azar() * (i + 1));
    [lote[i], lote[j]] = [lote[j], lote[i]];
  }
}

interface ColaCompartida {
  readonly cursores: BigUint64Array;
  readonly datos: SharedArrayBuffer;
  readonly listos: Uint8Array;
}

/** Fase compartida, cola F0 del coordinador y colas M/A/B/C de cada dueño. */
export interface MemoriaBuzones {
  readonly fase: Int32Array;
  readonly f0: ColaCompartida;
  readonly duenos: readonly Record<Exclude<Cola, 'F0'>, ColaCompartida>[];
}

function crearCola(maxBytes: number): ColaCompartida {
  return {
    cursores: new BigUint64Array(new SharedArrayBuffer(2 * BigUint64Array.BYTES_PER_ELEMENT)),
    datos: crearSAB(0, maxBytes),
    listos: new Uint8Array(crearSAB(0, maxBytes / PALABRA)),
  };
}

const capacidad = (n: number, actual: number, max: number) => Math.min(max, Math.max(n, 512, 2 * actual));

function enviar(cola: ColaCompartida, i: Intento): void {
  const m = i.materia?.length ?? -1, d = i.dato?.length ?? -1, b = i.bytes?.length ?? -1;
  const palabras = CABECERA + Math.max(0, m) + Math.max(0, d);
  const tam = palabras + Math.ceil(Math.max(0, b) / PALABRA);
  const inicio = Number(Atomics.add(cola.cursores, 0, BigInt(tam)));
  const fin = inicio + tam;
  const maxBytes = cola.datos.maxByteLength;
  if (fin * PALABRA > maxBytes) throw new ErrorFatalMotor('Buzón sin memoria para el paso.');
  if (fin * PALABRA > cola.datos.byteLength) {
    crecerSAB(cola.datos, capacidad(fin * PALABRA, cola.datos.byteLength, maxBytes));
  }
  if (fin > cola.listos.length) {
    crecerSAB(cola.listos.buffer as SharedArrayBuffer, capacidad(fin, cola.listos.length, maxBytes / PALABRA));
  }
  const fila = new Float64Array(cola.datos, inicio * PALABRA, palabras);
  fila[0] = i.tipo; fila[1] = i.de; fila[2] = i.a; fila[3] = i.celda; fila[4] = i.lote; fila[5] = i.nonce;
  fila[6] = m; fila[7] = d; fila[8] = b;
  fila[9] = i.tickOrigen ?? -1;
  if (i.materia) fila.set(i.materia, CABECERA);
  if (i.dato) fila.set(i.dato, CABECERA + Math.max(0, m));
  if (i.bytes) new Uint8Array(cola.datos, (inicio + palabras) * PALABRA, b).set(i.bytes);
  Atomics.store(cola.listos, inicio, 1);
}

function entregar(datos: Float64Array, inicio: number, f: (i: Intento) => void): void {
  const m = datos[inicio + 6], d = datos[inicio + 7], b = datos[inicio + 8];
  const materia = inicio + CABECERA, datum = materia + Math.max(0, m);
  const tickOrigen = datos[inicio + 9];
  f({ tipo: datos[inicio] as Intento['tipo'], de: datos[inicio + 1], a: datos[inicio + 2],
    celda: datos[inicio + 3], lote: datos[inicio + 4], nonce: datos[inicio + 5],
    materia: m < 0 ? null : datos.subarray(materia, materia + m),
    dato: d < 0 ? null : datos.subarray(datum, datum + d),
    bytes: b < 0 ? null : new Uint8Array(datos.buffer, (datum + Math.max(0, d)) * PALABRA, b),
    ...(tickOrigen >= 0 ? { tickOrigen } : {}),
  });
}

function esAltaDirectorio(datos: Float64Array, inicio: number): boolean {
  return datos[inicio] === TipoIntento.Gesto && datos[inicio + 7]! > 0
    && datos[inicio + CABECERA + Math.max(0, datos[inicio + 6]!)] === ORDEN.directorio;
}

function vaciar(cola: ColaCompartida, f: (i: Intento) => void, azar?: () => number, priorizarDirectorio = false): number {
  const datos = new Float64Array(cola.datos);
  const fin = Atomics.load(cola.cursores, 0);
  let inicio = Number(Atomics.load(cola.cursores, 1));
  const orden = azar ? [] as number[] : null;
  let tieneAltas = false, n = 0;
  // Un envío reserva su rango antes de copiarlo. Solo el prefijo publicado es legible.
  while (inicio < Number(fin) && inicio < cola.listos.length && Atomics.load(cola.listos, inicio) === 1) {
    if (orden) {
      orden.push(inicio);
      if (priorizarDirectorio && !tieneAltas) tieneAltas = esAltaDirectorio(datos, inicio);
    } else entregar(datos, inicio, f);
    Atomics.store(cola.listos, inicio, 0);
    inicio += CABECERA + Math.max(0, datos[inicio + 6]) + Math.max(0, datos[inicio + 7])
      + Math.ceil(Math.max(0, datos[inicio + 8]) / PALABRA);
    n++;
  }
  if (orden && azar) {
    barajar(orden, azar);
    if (tieneAltas) {
      // En F1, los intentos (p. ej. Vincular al nacer) pueden consultar un UID del paso anterior.
      // Barajamos la misma cola y adelantamos sus altas sin cambiar los sorteos ni el orden de los demás mensajes.
      let pendientes = 0;
      for (const posicion of orden) {
        if (esAltaDirectorio(datos, posicion)) entregar(datos, posicion, f);
        else orden[pendientes++] = posicion;
      }
      orden.length = pendientes;
    }
    for (const posicion of orden) entregar(datos, posicion, f);
  }
  const leidos = BigInt(inicio);
  // Se recicla el espacio solo tras la última entrega y si ningún productor añadió un rango.
  const reciclar = leidos === fin && Atomics.compareExchange(cola.cursores, 0, fin, 0n) === fin;
  Atomics.store(cola.cursores, 1, reciclar ? 0n : leidos);
  return n;
}

/** Copia de los intentos publicados y aún sin leer de una cola, sin consumirlos (con los dueños detenidos). */
function pendientesDe(cola: ColaCompartida, salida: Intento[]): void {
  const datos = new Float64Array(cola.datos), fin = Number(Atomics.load(cola.cursores, 0));
  let inicio = Number(Atomics.load(cola.cursores, 1));
  while (inicio < fin && inicio < cola.listos.length && Atomics.load(cola.listos, inicio) === 1) {
    entregar(datos, inicio, i => salida.push({ ...i, materia: i.materia && new Float64Array(i.materia),
      dato: i.dato && new Float64Array(i.dato), bytes: i.bytes && new Uint8Array(i.bytes) }));
    inicio += CABECERA + Math.max(0, datos[inicio + 6]!) + Math.max(0, datos[inicio + 7]!)
      + Math.ceil(Math.max(0, datos[inicio + 8]!) / PALABRA);
  }
}

function abrirBuzon(hilo: Hilo, azar: () => number, fase: () => FaseMotor,
  poner: (destino: Hilo, cola: Cola, i: Intento) => void,
  sacar: (cola: Cola, f: (i: Intento) => void, azar?: () => number) => number): Buzon {
  const vaciando = new Set<Cola>();
  let fallo = false;
  return {
    enviar(destino, i) {
      if (fallo) throw new ErrorFatalMotor('Buzón abortado.');
      const cola = colaDe(fase(), i.tipo);
      try { poner(cola === 'F0' ? 0 : destino, cola, i); }
      catch (error) { fallo = true; throw error instanceof ErrorFatalMotor ? error : new ErrorFatalMotor(error); }
    },
    vaciar(cola, f) {
      if (fallo) throw new ErrorFatalMotor('Buzón abortado.');
      if (FASE_LECTURA[cola] !== fase() || cola === 'F0' && hilo !== 0 || vaciando.has(cola)) {
        throw new Error(`Vaciado de ${cola} inválido en F${fase()} por el hilo ${hilo}.`);
      }
      vaciando.add(cola);
      try { return sacar(cola, f, cola === 'A' || cola === 'B' ? azar : undefined); }
      catch (error) { fallo = true; throw error instanceof ErrorFatalMotor ? error : new ErrorFatalMotor(error); }
      finally { vaciando.delete(cola); }
    },
  };
}

/** Abre el buzón de un hilo sobre la memoria compartida ya creada. */
export function conectarBuzon(memoria: MemoriaBuzones, hilo: Hilo, azar: () => number): Buzon {
  const propio = memoria.duenos[hilo];
  if (!propio) throw new RangeError(`Hilo sin buzón: ${hilo}.`);
  return abrirBuzon(hilo, azar, () => Atomics.load(memoria.fase, 0) as FaseMotor, (destino, cola, i) => {
    const entrada = cola === 'F0' ? memoria.f0 : memoria.duenos[destino]?.[cola];
    if (!entrada) throw new RangeError(`Destino sin buzón: ${destino}.`);
    enviar(entrada, i);
  }, (cola, f, rng) => vaciar(cola === 'F0' ? memoria.f0 : propio[cola], f, rng, cola === 'B'));
}

/** Buzones de la época: uno por hilo, o arreglos locales si el motor tiene un solo dueño. */
export class Buzones {
  readonly memoria: MemoriaBuzones | null;
  private fase: FaseMotor = 0;
  private local: Record<Cola, Intento[]> = { F0: [], M: [], A: [], B: [], C: [] };

  constructor(hilos: number, maxBytesCola = MAX_BYTES_COLA) {
    if (!Number.isSafeInteger(hilos) || hilos < 1) throw new RangeError(`Cantidad de hilos inválida: ${hilos}.`);
    if (!Number.isSafeInteger(maxBytesCola) || maxBytesCola < PALABRA) throw new RangeError(`Tope de cola inválido: ${maxBytesCola}.`);
    const max = Math.floor(maxBytesCola / PALABRA) * PALABRA;
    this.memoria = hilos === 1 ? null : {
      fase: new Int32Array(new SharedArrayBuffer(Int32Array.BYTES_PER_ELEMENT)),
      f0: crearCola(max),
      duenos: Array.from({ length: hilos }, () => ({ M: crearCola(max), A: crearCola(max), B: crearCola(max), C: crearCola(max) })),
    };
  }

  /** Los intentos que siguen en las colas (para `MateriaCheckpoint.enVuelo` y para reponerlos al cargar): en barrera,
   * con todos los dueños detenidos. No los consume. */
  pendientes(): Intento[] {
    const salida: Intento[] = [];
    if (this.memoria) {
      pendientesDe(this.memoria.f0, salida);
      for (const d of this.memoria.duenos) for (const cola of Object.values(d)) pendientesDe(cola, salida);
    } else {
      for (const cola of Object.values(this.local)) for (const intento of cola) salida.push(intento);
    }
    return salida;
  }

  /** Fase visible: la celda compartida si hay varios hilos, o la local si hay uno. */
  get faseActual(): FaseMotor { return this.memoria ? Atomics.load(this.memoria.fase, 0) as FaseMotor : this.fase; }

  /** El coordinador publica la fase en cada barrera, antes de que los dueños vacíen. */
  fijarFase(fase: FaseMotor): void {
    if (this.memoria) Atomics.store(this.memoria.fase, 0, fase);
    else this.fase = fase;
  }

  /** Buzón de ese hilo. Con un solo dueño solo existe el hilo 0. */
  dueno(hilo: Hilo, azar: () => number): Buzon {
    if (this.memoria) return conectarBuzon(this.memoria, hilo, azar);
    if (hilo !== 0) throw new RangeError(`Hilo sin buzón: ${hilo}.`);
    return abrirBuzon(0, azar, () => this.fase, (destino, cola, i) => {
      if (destino !== 0) throw new RangeError(`Destino sin buzón: ${destino}.`);
      this.local[cola].push({ ...i, materia: i.materia && new Float64Array(i.materia),
        dato: i.dato && new Float64Array(i.dato), bytes: i.bytes && new Uint8Array(i.bytes) });
    }, (cola, f, rng) => {
      const lote = this.local[cola];
      this.local[cola] = [];
      if (rng) barajar(lote, rng);
      for (const i of lote) f(i);
      return lote.length;
    });
  }
}
