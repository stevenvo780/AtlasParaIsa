/**
 * Arena de lotes sobre el SAB crecible: composición en columnas fijas, desborde y saldo de átomos y calor.
 * Solo el dueño muta un lote. Lo que entra o sale del mundo pasa por fuente y sumidero; los cuantos son enteros seguros.
 */
import { huecoDeCodigo, type SustanciaId } from '../../shared/materia.js';
import type { ReaccionObservada } from '../../shared/reaccion-observada.js';
import { CAPACIDAD_ATOMO, KAPPA0, NE, PERCOLACION, R } from '../../shared/naturaleza.js';
import { genDe, refDe, slotDe, type Hilo, type Terreno } from '../motor/contratos.js';
import type { PageArena } from '../soa/arena.js';
import type { LoteGuardado } from './checkpoint.js';
import { balanceDoble, balancePares, prepararAsiento, prepararAsientoDoble } from './libro.js';
import { coordenadasReaccion, type TerrenoUbicacion } from './reaccion-observada.js';
import {
  ENERGIA, Parte, Rol, type ArenaMateria, type Ecuacion, type Libro, type LoteRef, type Pedido,
  type ServicioQuimico, type Sustancia, type Traslado, type VistaLote,
} from './tipos.js';

/** Columnas de una `PageArena`: reservar, soltar y leer campos sobre el SAB. */
export type MemoriaMateria = Pick<PageArena, 'field' | 'reserve' | 'release' | 'slots'>;
/** Lotes de cada bloque físico. El índice de bloque es la ranura desplazada 8 bits. */
export const LOTES_POR_BLOQUE = 256;

/**
 * Vista densa contigua del contenido físico: las mismas columnas del SAB, sin copia ni espejo.
 * Para la ranura física `f` y la especie `k` (0 ≤ k < 8): `esp[baseEsp + (f>>>8)·paso + (f&255)·8 + k]` y
 * `cant[baseCant + (f>>>8)·pasoF64 + (f&255)·8 + k]`; el calor es `calor[baseCalor + (f>>>8)·pasoF64 + (f&255)]`
 * y el puntero de desborde `exceso[baseExceso + (f>>>8)·paso + (f&255)]`. Los cuantos son enteros exactos (< 2⁵³)
 * guardados en f64. Las vistas son de longitud FIJA (una vista sin longitud sobre un SAB crecible sigue su tamaño y
 * V8 compila cada `[i]` con una lectura de `byteLength`: 3-5× más lento). Al crecer el SAB en F0, `vistaDensa()` y
 * `asegurarBloque` las recrean; quien guarde las vistas debe pedir `vistaDensa()` de nuevo tras cada F0.
 *
 * Contrato de vigencia: la vista guardada queda OBSOLETA en cuanto el SAB crece (aunque otra instancia o Worker lo haya
 * hecho y esta instancia aún no haya recreado las suyas): sus arrays solo cubren `bloques` bloques y leer o escribir
 * más allá da `undefined` o descarta la escritura. Un consumidor externo DEBE comprobar `vista.vigente()` antes de
 * usarla (o pedir `vistaDensa()` de nuevo tras cada F0). `generacion` crece de forma monótona con cada recreación.
 */
export interface VistaDensaMateria {
  readonly esp: Uint32Array; readonly cant: Float64Array; readonly calor: Float64Array; readonly exceso: Uint32Array;
  readonly baseEsp: number; readonly baseCant: number; readonly baseCalor: number; readonly baseExceso: number;
  readonly paso: number; readonly pasoF64: number;
  /** Bloques físicos (de `LOTES_POR_BLOQUE` ranuras) que cubren los arrays de esta vista. */
  readonly bloques: number;
  /** Generación monótona de las vistas de la instancia que la creó: crece en cada recreación. */
  readonly generacion: number;
  /** `true` solo si ni la instancia ni el SAB crecieron desde que se creó esta vista; consultarla antes de cada uso. */
  readonly vigente: () => boolean;
}
const MASCARA_BLOQUE = LOTES_POR_BLOQUE - 1;
interface OpcionesArena {
  lotes: MemoriaMateria;
  desborde: MemoriaMateria;
  paginas: MemoriaMateria;
  /** La composición física separada comparte un único espacio de ranuras por época. El coordinador lo amplía en F0. */
  contenido?: MemoriaMateria;
  /** De dueño 0. Composición ya confirmada, en el orden de `muestra`. */
  leerFrio?: (ref: LoteRef, celda: number) => Float64Array;
  terreno: Pick<Terreno, 'chunkDe' | 'duenoChunk'> & TerrenoUbicacion;
  quimica: Pick<ServicioQuimico, 'sustancia'>;
  hilo: Hilo;
  verificar?: boolean;
  agua: SustanciaId;
  digerible: (s: Readonly<Sustancia>, kappa: NonNullable<Pedido['kappa']>) => number;
}

const RANURAS = 8;
const MARCAS = 4;
const BYTES_CONTENIDO = 108;
const BYTES_IDENTIDAD = 12;
const BYTES_POR_LOTE = BYTES_CONTENIDO + BYTES_IDENTIDAD;
const ACTIVO = 1;
const USADO = 2; // Distingue la primera asignación de la reutilización de una ranura.
const GEN_MAX = genDe(Number.MAX_SAFE_INTEGER);
const UINT32_MAX = 0xffffffff;
const CELDAS_PAGINA = 256;
const SIN_LOTES = new Float64Array(0);
const KAPPA_BASE = [KAPPA0, KAPPA0, KAPPA0, KAPPA0] as const;

function natural(n: number, nombre: string, max = Number.MAX_SAFE_INTEGER): number {
  if (!Number.isSafeInteger(n) || n < 0 || n > max) throw new RangeError(`${nombre} inválido: ${n}`);
  return n;
}
const puntero = (slot: number) => natural(slot + 1, 'Puntero de materia', UINT32_MAX);
const DOS53 = 2 ** 53;

/** ⌊a/b⌋ de naturales seguros (b > 0), exacto: en doble si a + b < 2⁵³ (el cociente redondeado no llega a cruzar un
 * entero), si no en bigint. */
const cociente = (a: number, b: number): number => (a + b < DOS53 ? Math.floor(a / b) : Number(BigInt(a) / BigInt(b)));

/**
 * Pares (sustancia, cuantos) en orden de inserción, con el calor como sustancia 0: hace de Map sin asignar memoria por
 * lote (cada arena reutiliza las suyas). Un par que llega a 0 sale y corre los siguientes, y uno nuevo va al final, como
 * en un Map, así que `escribir` deja las ranuras en el mismo orden que antes.
 */
class Lista {
  id = new Float64Array(16);
  q = new Float64Array(16);
  n = 0;
  indiceCalor = -1;

  vaciar(): this { this.n = 0; this.indiceCalor = -1; return this; }
  indice(id: number): number {
    if (id === 0) return this.indiceCalor;
    for (let k = 0; k < this.n; k++) if (this.id[k] === id) return k;
    return -1;
  }
  get(id: number): number {
    const k = this.indice(id);
    return k < 0 ? 0 : this.q[k]!;
  }
  /** El total ha de ser un natural; si es 0, el par sale. */
  sumar(id: number, delta: number): void {
    const k = this.indice(id);
    const total = natural((k < 0 ? 0 : this.q[k]!) + delta, id === 0 ? 'Calor' : 'Cantidad');
    if (total !== 0) {
      if (k >= 0) this.q[k] = total;
      else this.poner(id, total);
    } else if (k >= 0) {
      this.id.copyWithin(k, k + 1, this.n);
      this.q.copyWithin(k, k + 1, this.n);
      this.n--;
      if (id === 0) this.indiceCalor = -1;
      else if (this.indiceCalor > k) this.indiceCalor--;
    }
  }
  /** Añade al final un par que no está. */
  poner(id: number, q: number): void {
    if (this.n === this.id.length) {
      const id2 = new Float64Array(2 * this.n), q2 = new Float64Array(2 * this.n);
      id2.set(this.id); q2.set(this.q);
      this.id = id2; this.q = q2;
    }
    if (id === 0) this.indiceCalor = this.n;
    this.id[this.n] = id;
    this.q[this.n++] = q;
  }
  /** Sustancias, sin el calor. */
  especies(): number { return this.n - (this.indiceCalor >= 0 ? 1 : 0); }
  pares(): Float64Array {
    const out = new Float64Array(2 * this.n);
    for (let k = 0; k < this.n; k++) { out[2 * k] = this.id[k]!; out[2 * k + 1] = this.q[k]!; }
    return out;
  }
  *[Symbol.iterator](): IterableIterator<[number, number]> {
    for (let k = 0; k < this.n; k++) yield [this.id[k]!, this.q[k]!];
  }
}

class LecturaVista {
  readonly pares = new Lista();
  readonly sustancias: Readonly<Sustancia>[] = [];
}

function leerPares(pares: Float64Array, m: Lista): Lista {
  if (pares.length % 2 !== 0) throw new Error('Pares de materia incompletos.');
  m.vaciar();
  for (let i = 0; i < pares.length; i += 2) {
    m.sumar(natural(pares[i], 'Sustancia', UINT32_MAX), natural(pares[i + 1], 'Cantidad'));
  }
  return m;
}

/** Ranuras fuera de línea que requiere una arena vacía al volver a cargar estos lotes. */
export function ranurasDesborde(lotes: readonly LoteGuardado[]): number {
  const pares = new Lista();
  let desborde = 0;
  for (const lote of lotes) desborde += desbordeDeEspecies(leerPares(lote.pares, pares).especies());
  return desborde;
}

/** Especies que no caben en las ocho ranuras en línea y piden desborde. */
export function desbordeDeEspecies(especies: number): number {
  return Math.max(0, especies - RANURAS);
}

/** Entradas y salidas de una ecuación agrupadas por sustancia (id, ν, id, ν…), ya comprobado su balance. */
interface Grupos { entradas: Float64Array; salidas: Float64Array }

function columnasIdentidad(bytes: Uint8Array, bloque: number, ancho: number) {
  const n = LOTES_POR_BLOQUE;
  const base = bytes.byteOffset + ((bloque + 1) * ancho - BYTES_IDENTIDAD) * n;
  const memoria = bytes.buffer;
  return {
    marcas: new Uint8Array(memoria, base, n * MARCAS),
    forma: new Uint32Array(memoria, base + 4 * n, n),
    gen: new Uint32Array(memoria, base + 8 * n, n),
  };
}

/** `ArenaMateria` de un hilo dueño. Liberar un lote con cuantos o calor es fatal (I1). */
export class ArenaLotes implements ArenaMateria {
  private readonly datos: Uint8Array;
  private readonly anchoIdentidad: number;
  private readonly datosContenido: Uint8Array;
  private readonly anchoContenido: number;
  /** Puntero a ranura física. Cero en un lote vivo indica que está aparcado. */
  private readonly fisicas: Uint32Array | null;
  /** Saldo de los lotes aparcados, que permanecen bajo el dueño 0. */
  private readonly saldoFrio: bigint[] | null;
  private readonly bloques: ReturnType<typeof columnasIdentidad>[] = [];
  // Capa densa: vistas planas de longitud fija sobre los bloques físicos ya reservados (ver VistaDensaMateria).
  // Se recrean (`crearVistas`) solo cuando el SAB creció en F0; en el camino caliente no cuestan nada.
  private dEsp!: Uint32Array;
  private dCant!: Float64Array;
  private dCalor!: Float64Array;
  private dExceso!: Uint32Array;
  private readonly dBaseEsp: number;
  private readonly dBaseCant: number;
  private readonly dBaseCalor: number;
  private readonly dBaseExceso: number;
  private readonly dPaso: number;
  private readonly dPasoF64: number;
  private densa!: VistaDensaMateria;
  // Forma (ids en orden) de un lote antes de mutar su Lista, para la escritura en sitio si la forma no cambia.
  private readonly formaA = new Float64Array(16);
  private readonly formaB = new Float64Array(16);
  // PageArena.slots es una cota creciente. Liberar reutiliza la ranura y cambia su generación al reasignarla.
  private finRanurasConocidas = 0;
  private readonly celda: Float64Array;
  private readonly dueno: Uint32Array;
  // Vistas de longitud fija del mismo SAB: ven cada cesión sin volver a leer la longitud variable por consulta.
  private celdasFijas: Float64Array;
  private duenosFijos: Uint32Array;
  private duenosPaginaFijos: Int16Array;
  private readonly siguiente: Uint32Array;
  private readonly primero: Uint32Array;
  private readonly extraEsp: Uint32Array;
  private readonly extraCant: Float64Array;
  private readonly extraSig: Uint32Array;
  private desbordeFijo?: { esp: Uint32Array; cant: Float64Array; siguiente: Uint32Array };
  private readonly retirar: number[] = [];
  private readonly retirarExtra: number[] = [];
  private readonly retirarFisicas: number[] = [];
  // I-B: una garantía se resuelve en dos ticks. Las tres cubetas incluyen el tick en curso.
  private readonly garantizados = [new Set<number>(), new Set<number>(), new Set<number>()];
  private readonly abonados = [new Set<number>(), new Set<number>(), new Set<number>()];
  private turno = 0;
  // De trabajo: el lote que se lee (u origen), el destino de un traslado y la parte o los pares que llegan; el desborde
  // reservado para cada uno; átomos por cuanto de cada sustancia (0: aún sin leer); ecuaciones ya comprobadas.
  private readonly la = new Lista();
  private readonly lb = new Lista();
  private readonly lp = new Lista();
  private readonly lecturaVista = new LecturaVista();
  private vistaEnUso = false;
  private readonly nuevasA: number[] = [];
  private readonly nuevasB: number[] = [];
  private porCuanto = new Float64Array(64);
  private readonly grupos = new WeakMap<Ecuacion, Grupos>();
  private readonly balance = new Float64Array(NE + 1);
  private readonly asiento = new Float64Array(NE + 1);

  constructor(private readonly op: OpcionesArena) {
    const { lotes, paginas, desborde, contenido, leerFrio } = op;
    natural(op.hilo, 'Hilo', UINT32_MAX);
    if (contenido && (contenido === lotes || contenido === desborde || contenido === paginas)) {
      throw new Error('La composición separada requiere una arena física independiente.');
    }
    if (leerFrio && (!contenido || op.hilo !== 0)) throw new Error('El lector frío requiere una arena física y el dueño 0.');
    // M1 reserva bloques completos en F0. Al crecer el SAB las columnas anteriores mantienen su desplazamiento.
    this.anchoIdentidad = contenido ? BYTES_IDENTIDAD : BYTES_POR_LOTE;
    this.anchoContenido = contenido ? BYTES_CONTENIDO : BYTES_POR_LOTE;
    this.datos = lotes.field('materia.lotes', Uint8Array, this.anchoIdentidad);
    this.datosContenido = contenido?.field('materia.contenido', Uint8Array, this.anchoContenido) ?? this.datos;
    this.fisicas = contenido ? lotes.field('materia.fisica', Uint32Array, 1) : null;
    this.saldoFrio = leerFrio ? Array<bigint>(NE + 1).fill(0n) : null;
    const desfase = this.datosContenido.byteOffset;
    // Las bases dBase* ya incorporan el desfase y las vistas se crean sobre `byteOffset` 0: con un desfase se contaría dos
    // veces. Falla cerrado si PageArena cambia algún día.
    if (desfase !== 0) throw new Error(`La capa densa de materia exige contenido con byteOffset 0 (desfase ${desfase}).`);
    this.dPaso = LOTES_POR_BLOQUE * this.anchoContenido / 4;
    this.dPasoF64 = LOTES_POR_BLOQUE * this.anchoContenido / 8;
    this.dBaseEsp = desfase / 4;
    this.dBaseCant = desfase / 8 + 32 * LOTES_POR_BLOQUE / 8;
    this.dBaseCalor = desfase / 8 + 96 * LOTES_POR_BLOQUE / 8;
    this.dBaseExceso = desfase / 4 + 104 * LOTES_POR_BLOQUE / 4;
    this.crearVistas(this.bloquesEnSab());
    this.celda = lotes.field('materia.celda', Float64Array, 1);
    this.dueno = lotes.field('materia.dueno', Uint32Array, 1);
    this.celdasFijas = this.celda.subarray(0, this.celda.length);
    this.duenosFijos = this.dueno.subarray(0, this.dueno.length);
    this.duenosPaginaFijos = op.terreno.duenoChunk.subarray(0, op.terreno.duenoChunk.length);
    this.siguiente = lotes.field('materia.siguiente', Uint32Array, 1);
    this.primero = paginas.field('materia.primero', Uint32Array, CELDAS_PAGINA);
    this.extraEsp = desborde.field('materia.esp', Uint32Array, 1);
    this.extraCant = desborde.field('materia.cant', Float64Array, 1);
    this.extraSig = desborde.field('materia.siguiente', Uint32Array, 1);
    // Una vista que no crece con la memoria pierde en silencio lo que se escribe tras su final: sería materia destruida.
    for (const columna of [this.datos, this.datosContenido, this.fisicas, this.celda, this.dueno, this.siguiente,
      this.primero, this.extraEsp, this.extraCant, this.extraSig]) {
      if (!columna) continue;
      const memoria = columna.buffer;
      if (!(memoria instanceof SharedArrayBuffer) || !memoria.growable) {
        throw new Error('La materia exige columnas sobre un SharedArrayBuffer crecible.');
      }
    }
  }

  /** Comprueba la compacidad del lote en cada mutación de este dueño. */
  activarVerificacion(): void { this.op.verificar = true; }

  private sustancia = (id: SustanciaId): Readonly<Sustancia> => this.op.quimica.sustancia(id);

  private atomosDe(id: SustanciaId): number {
    if (id >= this.porCuanto.length) {
      const t = new Float64Array(Math.max(2 * this.porCuanto.length, id + 1));
      t.set(this.porCuanto);
      this.porCuanto = t;
    }
    let a = this.porCuanto[id]!;
    if (a === 0) {
      const at = this.sustancia(id).atomos;
      for (let e = 0; e < at.length; e++) a += at[e]!;
      this.porCuanto[id] = a;
    }
    return a;
  }

  private bloque(s: number) {
    const i = s >>> 8, b = this.bloques[i];
    if (b !== undefined) return b;
    if (this.datos.byteLength < (i + 1) * LOTES_POR_BLOQUE * this.anchoIdentidad) {
      throw new Error(`Falta el bloque ${i} de materia que debe reservarse en F0.`);
    }
    return this.bloques[i] = columnasIdentidad(this.datos, i, this.anchoIdentidad);
  }

  /** Bloques físicos que cubren las vistas densas (de longitud fija) y que ya están dentro del SAB. */
  private dBloques = 0;
  /** Contador monótono de recreaciones de las vistas densas. */
  private generacionVistas = 0;

  /** Recrea las vistas planas para cubrir `bloques` bloques físicos completos, sin longitud variable. */
  private crearVistas(bloques: number): VistaDensaMateria {
    const memoria = this.datosContenido.buffer as SharedArrayBuffer, desfase = this.datosContenido.byteOffset;
    this.dEsp = new Uint32Array(memoria, desfase, bloques * this.dPaso);
    this.dCant = new Float64Array(memoria, desfase, bloques * this.dPasoF64);
    this.dCalor = new Float64Array(memoria, desfase, bloques * this.dPasoF64);
    this.dExceso = new Uint32Array(memoria, desfase, bloques * this.dPaso);
    this.dBloques = bloques;
    const generacion = ++this.generacionVistas;
    return this.densa = Object.freeze({
      esp: this.dEsp, cant: this.dCant, calor: this.dCalor, exceso: this.dExceso,
      baseEsp: this.dBaseEsp, baseCant: this.dBaseCant, baseCalor: this.dBaseCalor, baseExceso: this.dBaseExceso,
      paso: this.dPaso, pasoF64: this.dPasoF64, bloques, generacion,
      vigente: () => this.dBloques === bloques && this.generacionVistas === generacion && this.bloquesEnSab() === bloques,
    });
  }

  private bloquesEnSab(): number {
    return Math.floor((this.datosContenido.byteLength - this.datosContenido.byteOffset) / (LOTES_POR_BLOQUE * this.anchoContenido));
  }

  /**
   * Garantiza que las vistas cubren el bloque de `fisica`. Una vista de longitud fija devuelve `undefined` (y descarta
   * la escritura) tras su final, que sería materia destruida: se recrean al detectar que el SAB creció en F0. Camino
   * caliente: una comparación.
   */
  private asegurarBloque(fisica: number): void {
    const i = fisica >>> 8;
    if (i < this.dBloques) return;
    const bloques = this.bloquesEnSab();
    if (i >= bloques) throw new Error(`Falta el bloque físico ${i} de materia que debe reservarse en F0.`);
    this.crearVistas(bloques);
  }

  private fisica(s: number): number { return this.fisicas ? Atomics.load(this.fisicas, s) - 1 : s; }

  /**
   * La vista densa del contenido físico (las mismas columnas, sin copia). De longitud fija y
   * al día en el momento de la llamada (recrea las vistas si el SAB creció, también por otra instancia); el consumidor
   * debe comprobar `vigente()` o volver a pedirla tras cada F0.
   */
  vistaDensa(): VistaDensaMateria {
    const bloques = this.bloquesEnSab();
    if (bloques > this.dBloques) this.crearVistas(bloques);
    return this.densa;
  }

  /** Generación actual de las vistas densas (monótona); permite a un consumidor detectar una recreación. */
  generacionVistaDensa(): number { return this.generacionVistas; }

  private iEsp(fisica: number): number {
    return this.dBaseEsp + (fisica >>> 8) * this.dPaso + (fisica & MASCARA_BLOQUE) * RANURAS;
  }
  private iCant(fisica: number): number {
    return this.dBaseCant + (fisica >>> 8) * this.dPasoF64 + (fisica & MASCARA_BLOQUE) * RANURAS;
  }
  private iCalor(fisica: number): number {
    return this.dBaseCalor + (fisica >>> 8) * this.dPasoF64 + (fisica & MASCARA_BLOQUE);
  }
  private iExceso(fisica: number): number {
    return this.dBaseExceso + (fisica >>> 8) * this.dPaso + (fisica & MASCARA_BLOQUE);
  }

  /**
   * Copia en `forma` las sustancias de `m` (sin el calor, que no ocupa ranura) en su orden y devuelve cuántas son; −1 si
   * no caben. Con la misma secuencia de sustancias las ranuras y el desborde ya tienen la forma que escribiría
   * `escribirFisico` (el desborde sigue a las ocho ranuras en orden), así que solo hay que escribir los cuantos y el calor.
   */
  private capturarForma(fisica: number, m: Lista, forma: Float64Array): number {
    this.asegurarBloque(fisica);
    let n = 0;
    for (let k = 0; k < m.n; k++) {
      const id = m.id[k]!;
      if (id === 0) continue;
      if (n === forma.length) return -1;
      forma[n++] = id;
    }
    return n;
  }
  private mismaForma(m: Lista, n0: number, forma: Float64Array): boolean {
    let j = 0;
    for (let k = 0; k < m.n; k++) {
      const id = m.id[k]!;
      if (id === 0) continue;
      if (j === n0 || id !== forma[j]) return false;
      j++;
    }
    return j === n0;
  }
  /** Escribe solo los cuantos y el calor: la forma (sustancias y su orden, ranuras y desborde) ya es la de `m`. */
  private escribirEnSitio(fisica: number, m: Lista): void {
    const cant = this.dCant, i = this.iCant(fisica), { id, q, n, indiceCalor } = m;
    let j = 0, p = 0;
    for (let k = 0; k < n; k++) {
      if (id[k] === 0) continue;
      if (j < RANURAS) cant[i + j] = q[k]!;
      else {
        if (j === RANURAS) p = this.dExceso[this.iExceso(fisica)]!;
        this.extraCant[p - 1] = q[k]!;
        p = this.extraSig[p - 1]!;
      }
      j++;
    }
    this.dCalor[this.iCalor(fisica)] = indiceCalor < 0 ? 0 : q[indiceCalor]!;
    if (this.op.verificar) this.verificarCompacidad(fisica);
  }

  private celdaDe(celda: number, rol: Rol): number {
    if (celda === -1) return celda;
    natural(celda, 'Celda');
    if (celda >= this.primero.length) throw new RangeError(`Celda material fuera del terreno: ${celda}`);
    return rol === Rol.Aire || rol === Rol.Mar || rol === Rol.Cielo ? this.op.terreno.chunkDe(celda) * CELDAS_PAGINA : celda;
  }

  private duenoDe(s: number): Hilo {
    let celda = this.celdasFijas[s];
    if (celda === undefined) {
      const longitud = this.celda.length;
      if (!(s >= 0 && s < longitud)) return -1;
      this.celdasFijas = this.celda.subarray(0, longitud);
      this.duenosFijos = this.dueno.subarray(0, this.dueno.length);
      celda = this.celdasFijas[s]!;
    }
    if (celda === -1) return this.duenosFijos[s]!;
    const terreno = this.op.terreno, pagina = terreno.chunkDe(celda);
    const dueno = this.duenosPaginaFijos[pagina];
    if (dueno !== undefined) return dueno;
    const duenos = terreno.duenoChunk;
    const longitud = duenos.length;
    if (!(pagina >= 0 && pagina < longitud)) return -1;
    this.duenosPaginaFijos = duenos.subarray(0, longitud);
    return this.duenosPaginaFijos[pagina]!;
  }

  private activo(s: number): boolean {
    return Atomics.load(this.bloque(s).marcas, (s & MASCARA_BLOQUE) * MARCAS + ACTIVO) === 1;
  }

  private instalar(s: number, rol: Rol, celda: number, forma: number, dueno: Hilo): void {
    const b = this.bloque(s), i = s & MASCARA_BLOQUE;
    this.celda[s] = celda;
    this.dueno[s] = dueno;
    b.forma[i] = forma;
    b.marcas[i * MARCAS] = rol;
    b.marcas[i * MARCAS + USADO] = 1;
    if (celda !== -1) {
      this.siguiente[s] = Atomics.load(this.primero, celda);
      Atomics.store(this.primero, celda, puntero(s));
    }
    Atomics.store(b.marcas, i * MARCAS + ACTIVO, 1);
  }

  nuevo(rol: Rol, celda: number, forma: number): LoteRef {
    natural(rol, 'Rol', Rol.Cielo);
    natural(forma, 'Forma', UINT32_MAX);
    celda = this.celdaDe(celda, rol);
    if (celda !== -1 && this.op.terreno.duenoChunk[this.op.terreno.chunkDe(celda)] !== this.op.hilo) {
      throw new Error(`Celda ajena: ${celda}`);
    }
    if (celda !== -1 && (rol <= Rol.Aire || rol === Rol.Mar || rol === Rol.Cielo) && this.lotes(celda, rol, SIN_LOTES)) {
      throw new Error(`Lote de rol ${rol} duplicado en celda ${celda}.`);
    }
    const fisica = this.op.contenido?.reserve();
    let s: number;
    try { s = this.op.lotes.reserve(); }
    catch (error) {
      if (fisica !== undefined) this.op.contenido!.release(fisica);
      throw error;
    }
    puntero(s);
    const b = this.bloque(s), i = s & MASCARA_BLOQUE;
    if (b.marcas[i * MARCAS + USADO]) b.gen[i] = natural(b.gen[i] + 1, 'Generación de lote', GEN_MAX);
    if (fisica !== undefined) Atomics.store(this.fisicas!, s, puntero(fisica));
    this.instalar(s, rol, celda, forma, this.op.hilo);
    return refDe(s, b.gen[i]);
  }

  liberar(l: LoteRef): void {
    const s = this.propioLogico(l), fisica = this.exigirFisica(s, l);
    if (this.op.verificar) this.verificarCompacidad(fisica, s);
    const b = this.bloque(s), i = s & MASCARA_BLOQUE;
    this.asegurarBloque(fisica);
    if (this.dCalor[this.iCalor(fisica)] !== 0 || this.dEsp[this.iEsp(fisica)] || this.dExceso[this.iExceso(fisica)]) {
      throw new Error(`No se puede liberar un lote con materia o calor: ${l}`);
    }
    Atomics.store(b.marcas, i * MARCAS + ACTIVO, 0);
    const celda = this.celda[s];
    if (celda !== -1) {
      let anterior = -1;
      for (let p = Atomics.load(this.primero, celda); p !== puntero(s); p = Atomics.load(this.siguiente, anterior)) {
        if (p === 0) throw new Error(`El lote ${l} no figura en la celda ${celda}.`);
        anterior = p - 1;
      }
      const sig = this.siguiente[s];
      if (anterior === -1) Atomics.store(this.primero, celda, sig);
      else Atomics.store(this.siguiente, anterior, sig);
    }
    if (this.fisicas) {
      Atomics.store(this.fisicas, s, 0);
      this.retirarFisicas.push(fisica);
    }
    if (b.gen[i] < GEN_MAX) this.retirar.push(s);
  }

  /** Una vez por tick en F0, con todos los dueños fuera de las fases de escritura. */
  barrera(): void {
    for (const s of this.retirar) this.op.lotes.release(s);
    for (const s of this.retirarExtra) this.op.desborde.release(s);
    for (const s of this.retirarFisicas) this.op.contenido!.release(s);
    this.retirar.length = 0;
    this.retirarExtra.length = 0;
    this.retirarFisicas.length = 0;
    this.turno = (this.turno + 1) % this.garantizados.length;
    this.garantizados[this.turno].clear();
    this.abonados[this.turno].clear();
  }

  private ranura(l: LoteRef): number {
    if (!Number.isSafeInteger(l) || l < 0) return -1;
    const s = l >>> 0;
    if (s < this.finRanurasConocidas) return s;
    this.finRanurasConocidas = this.op.lotes.slots;
    return s < this.finRanurasConocidas ? s : -1;
  }
  private vigente(l: LoteRef, b: ReturnType<typeof columnasIdentidad>, i: number): boolean {
    return Atomics.load(b.marcas, i * MARCAS + ACTIVO) === 1 && b.gen[i] === genDe(l);
  }
  private slotVivo(l: LoteRef): number {
    const s = this.ranura(l);
    return s >= 0 && this.vigente(l, this.bloque(s), s & MASCARA_BLOQUE) ? s : -1;
  }
  vivo(l: LoteRef): boolean { return this.slotVivo(l) >= 0; }
  propio(l: LoteRef): boolean {
    const s = this.slotVivo(l);
    return s >= 0 && this.duenoDe(s) === this.op.hilo;
  }
  adoptar(l: LoteRef): void {
    const s = this.vivoSlot(l);
    if (this.celda[s] !== -1) throw new Error(`Solo se adopta materia ligada a un organismo: ${l}`);
    if (this.op.verificar) {
      const fisica = this.fisica(s);
      if (fisica >= 0) this.verificarCompacidad(fisica, s);
    }
    this.dueno[s] = this.op.hilo;
  }

  private vivoSlot(l: LoteRef): number {
    const s = this.slotVivo(l);
    if (s < 0) throw new Error(`Lote caducado: ${l}`);
    return s;
  }
  private propioLogico(l: LoteRef): number {
    const s = this.vivoSlot(l);
    if (this.duenoDe(s) !== this.op.hilo) throw new Error(`Lote ajeno: ${l}`);
    return s;
  }
  private exigirFisica(s: number, l: LoteRef): number {
    const fisica = this.fisica(s);
    if (fisica < 0) throw new Error(`Hay que reponer el lote aparcado antes de mutarlo: ${l}`);
    return fisica;
  }
  private fisicaPropia(l: LoteRef): number {
    const s = this.propioLogico(l), fisica = this.exigirFisica(s, l);
    if (this.op.verificar) this.verificarCompacidad(fisica, s);
    return fisica;
  }

  /** El lote sigue vivo y su composición ya no ocupa ranura física. */
  estaAparcado(l: LoteRef): boolean {
    const s = this.slotVivo(l);
    return s >= 0 && this.fisica(s) < 0;
  }

  private paresFrios(s: number): Float64Array {
    const ref = refDe(s, this.bloque(s).gen[s & MASCARA_BLOQUE]);
    if (!this.op.leerFrio) throw new Error(`Falta el lector de la composición fría del lote ${ref}.`);
    return this.op.leerFrio(ref, this.celda[s]);
  }

  private ajustarSaldoFrio(parcial: readonly bigint[], sumar: boolean): void {
    const saldo = this.saldoFrio!;
    for (let i = 0; i < saldo.length; i++) saldo[i] += sumar ? parcial[i] : -parcial[i];
  }

  /** Solo en barrera, después de confirmar la copia durable. Valida la secuencia exacta antes de soltar memoria. */
  aparcar(l: LoteRef): void {
    if (!this.fisicas || !this.op.contenido) throw new Error('Falta la arena física de la materia fría.');
    const s = this.propioLogico(l), fisica = this.exigirFisica(s, l);
    if (this.op.verificar) this.verificarCompacidad(fisica, s);
    const contenido = this.contenidoFisico(fisica, this.la);
    const esperado = contenido.pares(), guardado = this.paresFrios(s);
    if (esperado.length !== guardado.length || !esperado.every((v, i) => Object.is(v, guardado[i]))) {
      throw new Error(`La copia fría del lote ${l} no coincide con la composición residente.`);
    }
    const saldo = balancePares(contenido, this.sustancia);
    const previas = this.retirarExtra.length;
    this.escribirFisico(fisica, this.la.vaciar(), this.nuevasA);
    Atomics.store(this.fisicas, s, 0);
    this.ajustarSaldoFrio(saldo, true);
    for (let i = previas; i < this.retirarExtra.length; i++) this.op.desborde.release(this.retirarExtra[i]!);
    this.retirarExtra.length = previas;
    this.op.contenido.release(fisica);
  }

  /** Solo en F0, con espacio físico y de desborde reservado. Publica el enlace después de rellenar la composición. */
  reponer(l: LoteRef): void {
    if (!this.fisicas || !this.op.contenido) throw new Error('Falta la arena física de la materia fría.');
    const s = this.propioLogico(l);
    if (this.fisica(s) >= 0) return;
    const m = leerPares(this.paresFrios(s), this.la);
    const saldo = balancePares(m, this.sustancia);
    const fisica = this.op.contenido.reserve(), nuevas = this.nuevasA;
    nuevas.length = 0;
    try { this.reservarEn(fisica, m, nuevas); }
    catch (error) {
      for (const extra of nuevas) this.op.desborde.release(extra);
      nuevas.length = 0;
      this.op.contenido.release(fisica);
      throw error;
    }
    this.escribirFisico(fisica, m, nuevas);
    Atomics.store(this.fisicas, s, puntero(fisica));
    this.ajustarSaldoFrio(saldo, false);
  }

  /**
   * Igual que llamar a `lotes(celda, roles[j], destinos[j])` para cada `j`, con una sola vuelta por la lista de la celda
   * (que lleva todos sus lotes: suelo, agua, vida, objetos…) para los roles que viven en ella. `cuentas[j]` recibe cuántos
   * lotes tiene el rol `j`, aunque pasen de la capacidad de su destino (que solo recibe los que caben), y el orden dentro
   * de cada rol es el de la lista. Un rol repetido llena todos sus destinos. Los roles que no se anclan a la propia celda
   * (aire, mar y cielo viven en la celda de su página) se resuelven con `lotes`, que es lo que los define.
   */
  lotesPorRol(celda: number, roles: readonly Rol[], destinos: readonly Float64Array[], cuentas: Int32Array): void {
    const k = roles.length;
    for (let j = 0; j < k; j++) cuentas[j] = 0;
    if (!Number.isSafeInteger(celda) || celda < 0 || celda >= this.primero.length) return;
    // Máscara de los roles propios de la celda (sin reservar memoria); con más de 31 roles se pregunta rol a rol.
    if (k > 31) { for (let j = 0; j < k; j++) cuentas[j] = this.lotes(celda, roles[j]!, destinos[j]!); return; }
    let propios = 0;
    for (let j = 0; j < k; j++) {
      if (this.celdaDe(celda, roles[j]!) === celda) propios |= 1 << j;
      else cuentas[j] = this.lotes(celda, roles[j]!, destinos[j]!);
    }
    if (propios === 0) return;
    let restantes = this.op.lotes.slots;
    for (let p = Atomics.load(this.primero, celda); p && restantes-- > 0; p = Atomics.load(this.siguiente, p - 1)) {
      const s = p - 1;
      const b = this.bloque(s), i = s & MASCARA_BLOQUE;
      if (Atomics.load(b.marcas, i * MARCAS + ACTIVO) !== 1) continue;
      const rol = b.marcas[i * MARCAS];
      for (let j = 0; j < k; j++) {
        if ((propios & (1 << j)) === 0 || roles[j] !== rol) continue;
        const n = cuentas[j]!;
        const destino = destinos[j]!;
        if (n < destino.length) destino[n] = refDe(s, b.gen[i]);
        cuentas[j] = n + 1;
      }
    }
  }

  lotes(celda: number, rol: Rol, destino: Float64Array): number {
    if (!Number.isSafeInteger(celda) || celda < 0 || celda >= this.primero.length) return 0;
    celda = this.celdaDe(celda, rol);
    let n = 0;
    let restantes = this.op.lotes.slots;
    for (let p = Atomics.load(this.primero, celda); p && restantes-- > 0; p = Atomics.load(this.siguiente, p - 1)) {
      const s = p - 1;
      const b = this.bloque(s), i = s & MASCARA_BLOQUE;
      if (Atomics.load(b.marcas, i * MARCAS + ACTIVO) === 1 && b.marcas[i * MARCAS] === rol) {
        if (n < destino.length) destino[n] = refDe(s, b.gen[i]);
        n++;
      }
    }
    return n;
  }

  /** Cuenta los lotes anclados a la página durante F0, sin leer composiciones. */
  contarLotesPagina(pagina: number): number {
    let n = 0;
    const inicio = pagina * CELDAS_PAGINA, fin = inicio + CELDAS_PAGINA;
    const slots = this.op.lotes.slots;
    for (let celda = inicio; celda < fin; celda++) {
      let restantes = slots;
      for (let p = this.primero[celda]!; p; p = this.siguiente[p - 1]!) {
        if (restantes-- === 0 || this.celda[p - 1] !== celda) throw new Error(`Enlace inválido de lotes en celda ${celda}.`);
        // Entre barreras no queda ningún lote liberado enlazado a su celda.
        n++;
      }
    }
    return n;
  }

  /** Lo que hay en la ranura s en `m`: sus ranuras y su desborde en orden, y el calor al final si no es 0. */
  private contenido(s: number, m: Lista, enBarrera = false): Lista {
    const fisica = this.fisica(s);
    if (fisica >= 0) {
      if (this.op.verificar && (enBarrera || this.duenoDe(s) === this.op.hilo)) this.verificarCompacidad(fisica, s);
      return this.contenidoFisico(fisica, m);
    }
    leerPares(this.paresFrios(s), m);
    // VMAT admite el calor en cualquier posición. La arena física siempre lo emite al final.
    const indice = m.indiceCalor, ultimo = m.n - 1;
    if (indice >= 0 && indice < ultimo) {
      const calor = m.q[indice]!;
      m.id.copyWithin(indice, indice + 1, m.n);
      m.q.copyWithin(indice, indice + 1, m.n);
      m.id[ultimo] = 0;
      m.q[ultimo] = calor;
      m.indiceCalor = ultimo;
    }
    return m;
  }

  private contenidoFisico(fisica: number, m: Lista): Lista {
    this.asegurarBloque(fisica);
    const esp = this.dEsp, cant = this.dCant, inicio = this.iEsp(fisica), cInicio = this.iCant(fisica);
    // Lista nace con 16 pares y solo crece: caben las ocho ranuras y el calor sin ampliar capacidad.
    const { id: ids, q } = m;
    let n = 0;
    for (; n < RANURAS; n++) {
      const id = esp[inicio + n]!;
      if (id === 0) break;
      ids[n] = id;
      q[n] = cant[cInicio + n]!;
    }
    m.n = n;
    m.indiceCalor = -1;
    // escribirFisico empaqueta las especies en orden. Solo una línea llena puede tener desborde.
    if (n === RANURAS) {
      let p = this.dExceso[this.iExceso(fisica)]!;
      if (p !== 0) {
        for (let restantes = this.op.desborde.slots; p && restantes-- > 0; p = Atomics.load(this.extraSig, p - 1)) {
          const id = this.extraEsp[p - 1]!;
          if (id !== 0) m.poner(id, this.extraCant[p - 1]!);
        }
      }
    }
    const calor = this.dCalor[this.iCalor(fisica)]!;
    if (calor !== 0) m.poner(0, calor);
    return m;
  }
  /** Con `calor` obtiene también los J del lote sin volver a resolver su referencia ni su composición fría. */
  especies(l: LoteRef, ids: Uint32Array, cantidades?: Float64Array, calor?: Float64Array): number {
    const s = this.vivoSlot(l), fisica = this.fisica(s);
    const limite = cantidades ? Math.min(ids.length, cantidades.length) : ids.length;
    let n = 0;
    if (fisica < 0) {
      const m = leerPares(this.paresFrios(s), this.la);
      if (calor) calor[0] = m.get(0);
      for (let k = 0; k < m.n; k++) {
        const id = m.id[k]!;
        if (id === 0) continue;
        if (n < limite) {
          ids[n] = id;
          if (cantidades) cantidades[n] = m.q[k]!;
        }
        n++;
      }
      return n;
    }
    if (this.op.verificar && this.duenoDe(s) === this.op.hilo) this.verificarCompacidad(fisica, s);
    this.asegurarBloque(fisica);
    const esp = this.dEsp, cant = this.dCant, inicio = this.iEsp(fisica), cInicio = this.iCant(fisica);
    if (calor) calor[0] = this.dCalor[this.iCalor(fisica)]!;
    const copiar = Math.min(limite, RANURAS);
    for (; n < copiar; n++) {
      const id = esp[inicio + n]!;
      if (id === 0) return n;
      ids[n] = id;
      if (cantidades) cantidades[n] = cant[cInicio + n]!;
    }
    for (; n < RANURAS; n++) if (esp[inicio + n] === 0) return n;
    let p = this.dExceso[this.iExceso(fisica)]!;
    if (!p) return n;
    for (let restantes = this.op.desborde.slots; p && restantes-- > 0; p = Atomics.load(this.extraSig, p - 1)) {
      const id = this.extraEsp[p - 1]!;
      if (id === 0) continue;
      if (n < limite) {
        ids[n] = id;
        if (cantidades) cantidades[n] = this.extraCant[p - 1]!;
      }
      n++;
    }
    return n;
  }
  cuantos(l: LoteRef, id: SustanciaId): number {
    const s = this.vivoSlot(l);
    if (id === 0) return 0; // el calor no es una sustancia: `calor`
    const fisica = this.fisica(s);
    if (fisica < 0) return leerPares(this.paresFrios(s), this.la).get(id);
    if (this.op.verificar && this.duenoDe(s) === this.op.hilo) this.verificarCompacidad(fisica, s);
    this.asegurarBloque(fisica);
    const esp = this.dEsp, inicio = this.iEsp(fisica), fin = inicio + RANURAS, cInicio = this.iCant(fisica);
    for (let j = inicio; j < fin; j++) {
      const especie = esp[j]!;
      if (especie === 0) return 0;
      if (especie === id) return this.dCant[cInicio + (j - inicio)]!;
    }
    let p = this.dExceso[this.iExceso(fisica)]!;
    if (p === 0) return 0;
    for (let restantes = this.op.desborde.slots; p && restantes-- > 0; p = Atomics.load(this.extraSig, p - 1)) {
      if (this.extraEsp[p - 1] === id) return this.extraCant[p - 1]!;
    }
    return 0;
  }
  calor(l: LoteRef): number {
    const s = this.vivoSlot(l), fisica = this.fisica(s);
    if (fisica < 0) return leerPares(this.paresFrios(s), this.la).get(0);
    if (this.op.verificar && this.duenoDe(s) === this.op.hilo) this.verificarCompacidad(fisica, s);
    this.asegurarBloque(fisica);
    return this.dCalor[this.iCalor(fisica)]!;
  }

  /** Solo el dueño o una lectura en barrera pueden distinguir un hueco de una escritura en curso. */
  private verificarCompacidad(fisica: number, s?: number): void {
    this.asegurarBloque(fisica);
    const esp = this.dEsp, cant = this.dCant, inicio = this.iEsp(fisica), cInicio = this.iCant(fisica);
    let vacia = 0;
    for (; vacia < RANURAS; vacia++) {
      const id = esp[inicio + vacia]!;
      if (id === 0) break;
      const cuantos = cant[cInicio + vacia]!;
      if (!(cuantos > 0)) {
        this.errorCompacidad(fisica, s, `ranura ${vacia}: sustancia ${id} con cantidad no positiva (${cuantos})`);
      }
    }
    for (let i = vacia; i < RANURAS; i++) {
      const id = esp[inicio + i]!, cuantos = cant[cInicio + i]!;
      if (id !== 0) this.errorCompacidad(fisica, s, `ranura ${i}: sustancia ${id} después del hueco en ${vacia}`);
      if (cuantos !== 0) this.errorCompacidad(fisica, s, `ranura ${i}: id 0 con ${cuantos} cuantos`);
    }
    const exceso = this.dExceso[this.iExceso(fisica)]!;
    if (exceso !== 0) {
      if (vacia < RANURAS) {
        this.errorCompacidad(fisica, s, `desborde ${exceso} con ranura ${vacia} vacía`);
      }
      this.verificarDesborde(exceso, fisica, s);
    }
  }

  private verificarDesborde(p: number, fisica: number, s?: number): void {
    // El segundo cursor avanza a la mitad de la velocidad para detectar ciclos sin asignar memoria.
    const slots = this.op.desborde.slots;
    let vista = this.desbordeFijo;
    if (!vista || vista.esp.length < slots) {
      // El SAB crece en F0. Las vistas fijas evitan consultar su longitud en cada enlace.
      vista = this.desbordeFijo = {
        esp: this.extraEsp.subarray(0, this.extraEsp.length),
        cant: this.extraCant.subarray(0, this.extraCant.length),
        siguiente: this.extraSig.subarray(0, this.extraSig.length),
      };
    }
    const { esp, cant, siguiente } = vista;
    let lento = p, pasos = 0;
    while (p !== 0) {
      if (p > slots || !esp[p - 1] || !(cant[p - 1]! > 0)) {
        this.errorCompacidad(fisica, s, `enlace de desborde inválido o libre: ${p}`);
      }
      p = siguiente[p - 1]!;
      if (pasos++ & 1) lento = siguiente[lento - 1]!;
      if (p !== 0 && p === lento) this.errorCompacidad(fisica, s, `ciclo en el desborde: enlace ${p}`);
    }
  }

  private errorCompacidad(fisica: number, s: number | undefined, motivo: string): never {
    const lote = s === undefined ? '' : ` lote ${refDe(s, this.bloque(s).gen[s & MASCARA_BLOQUE])},`;
    const dueno = s === undefined ? this.op.hilo : this.duenoDe(s);
    throw new Error(`Compacidad de materia:${lote} ranura física ${fisica}, dueño ${dueno}, ${motivo}.`);
  }

  /** Reserva el desborde de ambos lotes antes de escribir. Lo reservado y sin enlazar vuelve en barrera. */
  private reservar(fisica: number, m: Lista, destino: number, md: Lista | null): void {
    this.nuevasA.length = 0;
    this.nuevasB.length = 0;
    try {
      this.reservarEn(fisica, m, this.nuevasA);
      if (md) this.reservarEn(destino, md, this.nuevasB);
    } catch (error) {
      this.retirarExtra.push(...this.nuevasA, ...this.nuevasB);
      throw error;
    }
  }
  private reservarEn(fisica: number, m: Lista, nuevas: number[]): void {
    let faltan = m.especies() - RANURAS;
    if (faltan <= 0) return;
    this.asegurarBloque(fisica);
    for (let p = this.dExceso[this.iExceso(fisica)]!; p && faltan > 0; p = this.extraSig[p - 1]) faltan--;
    while (nuevas.length < faltan) {
      nuevas.push(this.op.desborde.reserve());
      puntero(nuevas[nuevas.length - 1]);
    }
  }

  private escribirUno(fisica: number, m: Lista): void {
    this.reservar(fisica, m, -1, null);
    this.escribirFisico(fisica, m, this.nuevasA);
  }

  private escribirFisico(fisica: number, m: Lista, nuevas: number[]): void {
    this.asegurarBloque(fisica);
    const esp = this.dEsp, cant = this.dCant, exceso = this.dExceso;
    const { id: ids, q, n, indiceCalor } = m;
    let i = this.iEsp(fisica), c = this.iCant(fisica);
    const fin = i + RANURAS;
    let k = 0;
    for (; k < n && i < fin; k++) {
      const id = ids[k]!;
      if (id === 0) continue;
      esp[i] = id;
      cant[c++] = q[k]!;
      i++;
    }
    let p = exceso[this.iExceso(fisica)];
    let anterior = -1;
    for (; k < n; k++) {
      const id = ids[k]!;
      if (id === 0) continue;
      let extra: number;
      if (p === 0) extra = nuevas.pop()!;
      else {
        extra = p - 1;
        p = this.extraSig[extra];
      }
      this.extraEsp[extra] = id;
      this.extraCant[extra] = q[k]!;
      this.enlazarExtra(exceso, this.iExceso(fisica), anterior, puntero(extra));
      anterior = extra;
    }
    if (anterior !== -1 || p !== 0) this.enlazarExtra(exceso, this.iExceso(fisica), anterior, 0);
    while (p !== 0) {
      const extra = p - 1;
      p = this.extraSig[extra];
      this.extraSig[extra] = 0;
      if (this.op.verificar) this.extraEsp[extra] = 0;
      this.retirarExtra.push(extra);
    }
    // El dueño es el único escritor. Las lecturas ajenas concurrentes siguen siendo aproximadas.
    for (; i < fin && esp[i] !== 0; i++, c++) {
      esp[i] = 0;
      cant[c] = 0;
    }
    this.dCalor[this.iCalor(fisica)] = indiceCalor < 0 ? 0 : q[indiceCalor]!;
    if (this.op.verificar) this.verificarCompacidad(fisica);
  }

  /** Enlaza el desborde; un enlace que ya vale p no se vuelve a escribir (el almacén atómico es lo caro). */
  private enlazarExtra(exceso: Uint32Array, i: number, anterior: number, p: number): void {
    if (anterior === -1) {
      if (exceso[i] !== p) Atomics.store(exceso, i, p);
    } else if (this.extraSig[anterior] !== p) Atomics.store(this.extraSig, anterior, p);
  }

  formar(l: LoteRef, forma: number): void {
    const s = this.propioLogico(l);
    this.exigirFisica(s, l);
    this.bloque(s).forma[s & MASCARA_BLOQUE] = natural(forma, 'Forma', UINT32_MAX);
  }

  private transferir(de: number, a: number, origen: Lista, parte: Lista, indiceOrigen: number): void {
    if (de === a || parte.n === 0) return;
    if (this.transferirSinReordenar(de, a, origen, parte, indiceOrigen)) return;
    const destino = this.contenidoFisico(a, this.lb);
    const formaDe = this.capturarForma(de, origen, this.formaA), formaA = this.capturarForma(a, destino, this.formaB);
    for (let k = 0; k < parte.n; k++) {
      const id = parte.id[k]!, q = parte.q[k]!;
      origen.sumar(id, -q);
      destino.sumar(id, q);
    }
    const enSitioDe = formaDe >= 0 && this.mismaForma(origen, formaDe, this.formaA);
    const enSitioA = formaA >= 0 && this.mismaForma(destino, formaA, this.formaB);
    if (enSitioDe && enSitioA) {
      this.escribirEnSitio(de, origen);
      this.escribirEnSitio(a, destino);
      return;
    }
    // Reservar antes de escribir (como `reservar`): si falta desborde, ningún lote cambia.
    this.nuevasA.length = 0;
    this.nuevasB.length = 0;
    try {
      if (!enSitioDe) this.reservarEn(de, origen, this.nuevasA);
      if (!enSitioA) this.reservarEn(a, destino, this.nuevasB);
    } catch (error) {
      this.retirarExtra.push(...this.nuevasA, ...this.nuevasB);
      throw error;
    }
    if (enSitioDe) this.escribirEnSitio(de, origen);
    else this.escribirFisico(de, origen, this.nuevasA);
    if (enSitioA) this.escribirEnSitio(a, destino);
    else this.escribirFisico(a, destino, this.nuevasB);
  }

  /** Los llamadores ya resolvieron ambas ranuras físicas y validaron su dueño.
   * Si se conserva la composición en línea, solo cambian los dos cuantos y el calor ya seleccionado. */
  private transferirSinReordenar(de: number, a: number, origen: Lista, parte: Lista, indiceOrigen: number): boolean {
    const id = parte.id[0]!;
    if (id === 0 || (parte.n !== 1 && (parte.n !== 2 || parte.id[1] !== 0))) return false;
    const cuantos = parte.q[0]!;
    const cantidadOrigen = origen.q[indiceOrigen]! - cuantos;
    if (!(cantidadOrigen > 0)) return false;
    this.asegurarBloque(de);
    this.asegurarBloque(a);
    if (this.dExceso[this.iExceso(de)] !== 0 || this.dExceso[this.iExceso(a)] !== 0) return false;
    const eDestino = this.iEsp(a), cDestino = this.iCant(a);
    let kDestino = 0;
    for (; kDestino < RANURAS; kDestino++) {
      const especie = this.dEsp[eDestino + kDestino]!;
      if (especie === 0) return false;
      if (especie === id) break;
    }
    if (kDestino === RANURAS) return false;

    // Las ranuras en línea son compactas y el calor va al final de origen. Validar todo antes de tocar columnas.
    const nuevaCantidadOrigen = natural(cantidadOrigen, 'Cantidad');
    const nuevaCantidadDestino = natural(this.dCant[cDestino + kDestino]! + cuantos, 'Cantidad');
    if (parte.n === 2) {
      const calor = parte.q[1]!;
      const nuevoCalorOrigen = natural(this.dCalor[this.iCalor(de)]! - calor, 'Calor');
      const nuevoCalorDestino = natural(this.dCalor[this.iCalor(a)]! + calor, 'Calor');
      this.dCalor[this.iCalor(de)] = nuevoCalorOrigen;
      this.dCalor[this.iCalor(a)] = nuevoCalorDestino;
    }
    this.dCant[this.iCant(de) + indiceOrigen] = nuevaCantidadOrigen;
    this.dCant[cDestino + kDestino] = nuevaCantidadDestino;
    return true;
  }

  /** Dónde está `id` (≠ 0) en las columnas de `fisica`: su ranura (0–7), `RANURAS + n` si está en la ranura `n` del desborde, o −1. */
  private buscar(fisica: number, id: number): number {
    const esp = this.dEsp, inicio = this.iEsp(fisica);
    for (let k = 0; k < RANURAS; k++) {
      const e = esp[inicio + k]!;
      if (e === id) return k;
      if (e === 0) return -1;
    }
    let p = this.dExceso[this.iExceso(fisica)]!;
    for (let restantes = this.op.desborde.slots; p && restantes-- > 0; p = Atomics.load(this.extraSig, p - 1)) {
      if (this.extraEsp[p - 1] === id) return RANURAS + p - 1;
    }
    return -1;
  }

  /**
   * Traslada hasta `solicitados` cuantos de UNA sustancia `esp` (≠ 0) entre dos lotes físicos distintos leyendo y escribiendo
   * las columnas, sin armar listas ni reescribir los lotes: es lo que hacen `moverParte` Exacta/Agua (con `conCalor`: su parte
   * proporcional del calor, ⌊calor·átomos tomados/átomos del lote⌋) y `mover` (sin calor), con el mismo resultado exacto.
   * Sirve mientras la composición de los dos lotes no cambie (la sustancia sigue en el origen y ya está en el destino), con
   * o sin desborde. Devuelve los cuantos movidos, o −1 si hay que reordenar (se agota en el origen, falta en el destino) o el
   * reparto del calor necesita bigint: en ese caso NO ha escrito nada y sigue la ruta general.
   */
  private moverDirecto(s: number, d: number, esp: number, solicitados: number, conCalor: boolean): number {
    if (!(solicitados > 0)) return 0;
    this.asegurarBloque(s);
    this.asegurarBloque(d);
    const ids = this.dEsp, cant = this.dCant, extraCant = this.extraCant;
    const inicio = this.iEsp(s), cInicio = this.iCant(s);
    // Mismo orden de suma que `seleccionar` sobre la lista: ranuras y luego desborde.
    let atomos = 0, posO = -1, cantO = 0, k = 0;
    for (; k < RANURAS; k++) {
      const id = ids[inicio + k]!;
      if (id === 0) break;
      if (conCalor) atomos += cant[cInicio + k]! * this.atomosDe(id);
      if (id === esp) { posO = k; cantO = cant[cInicio + k]!; }
    }
    if (k === RANURAS) {
      let p = this.dExceso[this.iExceso(s)]!;
      for (let restantes = this.op.desborde.slots; p && restantes-- > 0; p = Atomics.load(this.extraSig, p - 1)) {
        const id = this.extraEsp[p - 1]!;
        if (id === 0) continue;
        if (conCalor) atomos += extraCant[p - 1]! * this.atomosDe(id);
        if (id === esp) { posO = RANURAS + p - 1; cantO = extraCant[p - 1]!; }
      }
    }
    if (posO < 0) return 0;
    const n = Math.min(cantO, solicitados), resto = cantO - n;
    if (!(resto > 0)) return -1;
    let parteCalor = 0;
    if (conCalor) {
      const calorO = this.dCalor[this.iCalor(s)]!, tomados = n * this.atomosDe(esp);
      if (calorO && tomados) {
        const ct = calorO * tomados;
        if (!(atomos < DOS53 && ct < DOS53 && ct + atomos < DOS53)) return -1;
        parteCalor = Math.floor(ct / atomos);
      }
    }
    const posD = this.buscar(d, esp);
    if (posD < 0) return -1;
    const cDestino = this.iCant(d);
    const cantD = posD < RANURAS ? cant[cDestino + posD]! : extraCant[posD - RANURAS]!;
    // Validar todo antes de escribir.
    const nuevaO = natural(resto, 'Cantidad'), nuevaD = natural(cantD + n, 'Cantidad');
    if (parteCalor > 0) {
      const iCo = this.iCalor(s), iCd = this.iCalor(d);
      const nuevoCalorO = natural(this.dCalor[iCo]! - parteCalor, 'Calor');
      const nuevoCalorD = natural(this.dCalor[iCd]! + parteCalor, 'Calor');
      this.dCalor[iCo] = nuevoCalorO;
      this.dCalor[iCd] = nuevoCalorD;
    }
    if (posO < RANURAS) cant[cInicio + posO] = nuevaO; else extraCant[posO - RANURAS] = nuevaO;
    if (posD < RANURAS) cant[cDestino + posD] = nuevaD; else extraCant[posD - RANURAS] = nuevaD;
    return n;
  }

  mover({ de, a, esp, cuantos }: Traslado): number {
    const s = this.fisicaPropia(de), d = this.fisicaPropia(a);
    natural(esp, 'Sustancia', UINT32_MAX);
    if (!esp) throw new Error('Mover calor requiere moverCalor.');
    natural(cuantos, 'Cuantos');
    if (s !== d) {
      const movidos = this.moverDirecto(s, d, esp, cuantos, false);
      if (movidos >= 0) return movidos;
    }
    const origen = this.contenidoFisico(s, this.la);
    const i = origen.indice(esp);
    const usar = i < 0 ? 0 : Math.min(cuantos, origen.q[i]!);
    if (s === d || !usar) return 0;
    const parte = this.lp.vaciar();
    parte.poner(esp, usar);
    this.transferir(s, d, origen, parte, i);
    return usar;
  }

  moverCalor(de: LoteRef, a: LoteRef, j: number): number {
    const origenFisico = this.fisicaPropia(de), destinoFisico = this.fisicaPropia(a);
    this.asegurarBloque(origenFisico);
    this.asegurarBloque(destinoFisico);
    const i = this.iCalor(origenFisico), k = this.iCalor(destinoFisico);
    const usar = Math.min(natural(j, 'Calor'), this.dCalor[i]!);
    if (origenFisico === destinoFisico || !usar) return 0;
    const calor = natural(this.dCalor[k]! + usar, 'Calor');
    this.dCalor[i] = this.dCalor[i]! - usar;
    this.dCalor[k] = calor;
    return usar;
  }

  /** Llena `parte` con el pedido y el calor proporcional. Devuelve el índice de la primera sustancia tomada. */
  private seleccionar(origen: Lista, p: Pedido, parte: Lista): number {
    let faltan = natural(p.cuantos, 'Cuantos solicitados');
    parte.vaciar();
    if (p.parte === Parte.Todo) {
      for (let k = 0; k < origen.n; k++) parte.poner(origen.id[k]!, origen.q[k]!);
      return 0;
    }
    if (p.parte !== Parte.Exacta && p.parte !== Parte.Agua && p.parte !== Parte.Digerible) {
      throw new Error(`Selección de materia inválida: ${p.parte}`);
    }
    // En doble: términos ≥ 0, así que si el total queda bajo 2⁵³ todas las sumas fueron exactas.
    let atomos = 0, tomados = 0, primera = -1;
    for (let k = 0; k < origen.n; k++) {
      const id = origen.id[k]!, q = origen.q[k]!;
      if (id === 0) continue;
      const porCuanto = this.atomosDe(id);
      atomos += q * porCuanto;
      const coincide = p.parte === Parte.Exacta ? id === p.esp : p.parte === Parte.Agua ? id === this.op.agua
        : this.op.digerible(this.sustancia(id), p.kappa ?? KAPPA_BASE) > 0;
      if (coincide && faltan > 0) {
        if (primera < 0) primera = k;
        const n = Math.min(q, faltan);
        faltan -= n;
        parte.poner(id, n);
        tomados += n * porCuanto;
      }
    }
    const calor = origen.get(0);
    if (calor && tomados) {
      const ct = calor * tomados;
      parte.sumar(0, atomos < DOS53 && ct < DOS53 && ct + atomos < DOS53 ? Math.floor(ct / atomos)
        : Number(BigInt(calor) * this.atomosBig(parte) / this.atomosBig(origen)));
    }
    return primera;
  }
  private atomosBig(m: Lista): bigint {
    let a = 0n;
    for (let k = 0; k < m.n; k++) if (m.id[k] !== 0) a += BigInt(m.q[k]!) * BigInt(this.atomosDe(m.id[k]!));
    return a;
  }

  moverParte(de: LoteRef, a: LoteRef, p: Pedido): number {
    const s = this.fisicaPropia(de), d = this.fisicaPropia(a);
    if (p.parte === Parte.Exacta || p.parte === Parte.Agua) {
      const esp = p.parte === Parte.Exacta ? p.esp : this.op.agua;
      const solicitados = natural(p.cuantos, 'Cuantos solicitados');
      if (esp !== 0) {
        if (s === d) return 0;
        const movidos = this.moverDirecto(s, d, esp, solicitados, true);
        if (movidos >= 0) return movidos;
      }
    }
    const origen = this.contenidoFisico(s, this.la);
    const parte = this.lp, primera = this.seleccionar(origen, p, parte);
    if (s === d) return 0;
    let cuantos = 0;
    for (let k = 0; k < parte.n; k++) if (parte.id[k] !== 0) cuantos = natural(cuantos + parte.q[k]!, 'Cuantos movidos');
    this.transferir(s, d, origen, parte, primera);
    return cuantos;
  }

  aplicar(l: LoteRef, e: Ecuacion, veces: number): number {
    const fisica = this.fisicaPropia(l);
    natural(veces, 'Veces');
    if (!Number.isSafeInteger(e.dH)) throw new Error(`Energía de reacción inválida: ${e.dH}`);
    const { entradas, salidas } = this.grupos.get(e) ?? this.agrupar(e);
    const m = this.contenidoFisico(fisica, this.la);
    const calor = m.get(0);
    for (let k = 0; k < entradas.length; k += 2) veces = Math.min(veces, cociente(m.get(entradas[k]!), entradas[k + 1]!));
    if (e.dH > 0) veces = Math.min(veces, cociente(calor, e.dH));
    if (!veces) return 0;
    const forma = this.capturarForma(fisica, m, this.formaA);
    for (let k = 0; k < entradas.length; k += 2) m.sumar(entradas[k]!, -veces * entradas[k + 1]!);
    for (let k = 0; k < salidas.length; k += 2) m.sumar(salidas[k]!, natural(veces * salidas[k + 1]!, 'Producción'));
    m.sumar(0, -veces * e.dH);
    if (forma >= 0 && this.mismaForma(m, forma, this.formaA)) this.escribirEnSitio(fisica, m);
    else this.escribirUno(fisica, m);
    return veces;
  }

  /** Agrupa por sustancia las entradas y salidas de `e` y comprueba (en bigint, una vez por ecuación) que se balancea. */
  private agrupar(e: Ecuacion): Grupos {
    const grupos = (partes: Ecuacion['entradas']) => {
      const m = new Lista();
      for (const { id, nu } of partes) {
        if (!natural(id, 'Sustancia', UINT32_MAX) || !natural(nu, 'Coeficiente')) throw new Error('Coeficiente o sustancia nulos.');
        m.sumar(id, nu);
      }
      return m;
    };
    const entradas = grupos(e.entradas), salidas = grupos(e.salidas);
    const antes = balancePares(entradas, this.sustancia), despues = balancePares(salidas, this.sustancia);
    if (antes.some((n, i) => despues[i] - n !== (i === ENERGIA ? BigInt(e.dH) : 0n))) {
      throw new Error('La ecuación de materia no está balanceada.');
    }
    const g = { entradas: entradas.pares(), salidas: salidas.pares() };
    this.grupos.set(e, g);
    return g;
  }

  private asentar(fisica: number, m: Lista, pares: Lista, cuenta: Float64Array, signo: 1 | -1, cambio: 1 | -1): void {
    const forma = this.capturarForma(fisica, m, this.formaA);
    for (let k = 0; k < pares.n; k++) m.sumar(pares.id[k]!, cambio * pares.q[k]!);
    const asiento = balanceDoble(pares.id, pares.q, pares.n, this.sustancia, this.balance)
      ? prepararAsientoDoble(cuenta, this.balance, signo, this.asiento)
      : prepararAsiento(cuenta, balancePares(pares, this.sustancia), signo);
    if (pares.n) {
      if (forma >= 0 && this.mismaForma(m, forma, this.formaA)) this.escribirEnSitio(fisica, m);
      else this.escribirUno(fisica, m);
    }
    cuenta.set(asiento);
  }

  garantizar(l: LoteRef, p: Pedido, libro: Libro): Float64Array {
    const fisica = this.fisicaPropia(l);
    const m = this.contenidoFisico(fisica, this.la);
    const parte = this.lp;
    this.seleccionar(m, p, parte);
    this.asentar(fisica, m, parte, libro.enVuelo, 1, -1);
    return parte.pares();
  }

  abonar(l: LoteRef, garantia: Float64Array, libro: Libro): void {
    const fisica = this.fisicaPropia(l);
    this.asentar(fisica, this.contenidoFisico(fisica, this.la), leerPares(garantia, this.lp), libro.enVuelo, -1, 1);
  }

  /** Garantiza una sola vez por nonce dentro de la ventana de dos ticks (I-B). */
  garantizarUna(nonce: number, l: LoteRef, p: Pedido, libro: Libro): Float64Array | null {
    natural(nonce, 'Nonce');
    if (this.garantizados.some(vistos => vistos.has(nonce))) return null;
    const g = this.garantizar(l, p, libro);
    this.garantizados[this.turno].add(nonce);
    return g;
  }

  /** M5 enruta cada nonce a un único dueño de abono, incluidos los retornos a Suelo. */
  abonarUna(nonce: number, l: LoteRef, garantia: Float64Array, libro: Libro): boolean {
    natural(nonce, 'Nonce');
    if (this.abonados.some(vistos => vistos.has(nonce))) return false;
    this.abonar(l, garantia, libro);
    this.abonados[this.turno].add(nonce);
    return true;
  }

  fuente(l: LoteRef, pares: Float64Array, libro: Libro): void {
    const fisica = this.fisicaPropia(l);
    if (pares.length === 2 && pares[0] === 0 && pares[1]! > 0 && Number.isSafeInteger(pares[1])) {
      this.asentarCalor(fisica, pares[1]!, libro.fuentes, true);
      return;
    }
    this.asentar(fisica, this.contenidoFisico(fisica, this.la), leerPares(pares, this.lp), libro.fuentes, 1, 1);
  }

  sumidero(l: LoteRef, pares: Float64Array, libro: Libro): Float64Array {
    const fisica = this.fisicaPropia(l);
    if (pares.length === 2 && pares[0] === 0 && pares[1]! > 0 && Number.isSafeInteger(pares[1])) {
      const j = this.asentarCalor(fisica, pares[1]!, libro.sumideros, false);
      return j ? Float64Array.of(0, j) : new Float64Array(0);
    }
    const m = this.contenidoFisico(fisica, this.la);
    const salida = leerPares(pares, this.lp);
    // Cada par baja a lo que hay; el que queda a 0 sale y el siguiente ocupa su sitio.
    for (let k = 0; k < salida.n;) {
      const n = salida.n, id = salida.id[k]!, q = salida.q[k]!;
      salida.sumar(id, Math.min(q, m.get(id)) - q);
      if (salida.n === n) k++;
    }
    this.asentar(fisica, m, salida, libro.sumideros, 1, -1);
    return salida.pares();
  }

  /** El calor ocupa su propia columna. Se valida el asiento entero antes de cambiar la columna o el libro. */
  private asentarCalor(fisica: number, pedido: number, cuenta: Float64Array, fuente: boolean): number {
    this.asegurarBloque(fisica);
    const i = this.iCalor(fisica), antes = natural(this.dCalor[i]!, 'Calor');
    const j = fuente ? pedido : Math.min(pedido, antes);
    const despues = natural(fuente ? antes + j : antes - j, 'Calor');
    const delta = this.balance;
    delta.fill(0);
    delta[ENERGIA] = j;
    const asiento = prepararAsientoDoble(cuenta, delta, 1, this.asiento);
    if (j !== 0) this.dCalor[i] = despues;
    cuenta.set(asiento);
    return j;
  }

  vista(l: LoteRef): VistaLote {
    // La química puede consultar la arena mientras se calcula lo digerible.
    if (this.vistaEnUso) return this.leerVista(l, new LecturaVista());
    this.vistaEnUso = true;
    try { return this.leerVista(l, this.lecturaVista); }
    finally { this.vistaEnUso = false; }
  }

  private leerVista(l: LoteRef, lectura: LecturaVista): VistaLote {
    const s = this.ranura(l);
    if (s < 0) throw new Error(`Lote caducado: ${l}`);
    const b = this.bloque(s), i = s & MASCARA_BLOQUE;
    if (!this.vigente(l, b, i)) throw new Error(`Lote caducado: ${l}`);
    const forma = b.forma[i];
    const mezcla = this.contenido(s, lectura.pares), sustancias = lectura.sustancias;
    const especies = mezcla.especies();
    let atomos = 0;
    for (let k = 0; k < especies; k++) {
      const id = mezcla.id[k]!;
      sustancias[k] = this.sustancia(id);
      // Átomos por cuanto de la caché `atomosDe` (la misma suma de sus elementos, en el mismo orden).
      atomos += mezcla.q[k]! * this.atomosDe(id);
    }
    const T = atomos ? (especies < mezcla.n ? mezcla.q[especies]! : 0) / (CAPACIDAD_ATOMO * atomos) : 0;
    let masa = 0, energia = 0, digerible = 0, agua = 0, principal = 0, masaPrincipal = 0;
    let volumen = 0, rigido = 0, dura = 0, tenaz = 0, permeable = 0, conductancia = 0;
    let rojo = 0, verde = 0, azul = 0;
    let solido = 0, liquido = 0, gas = 0;
    for (let k = 0; k < especies; k++) {
      const esp = sustancias[k]!, q = mezcla.q[k]!;
      const { prop, id } = esp;
      const m = q * esp.masa / 1e6;
      const fase = T < prop.tFusion ? 0 : T < prop.tEbullicion ? 1 : 2;
      const v = fase === 2 ? q * R * T / 101.325 : m / prop.densidad;
      if (fase === 0) solido += v;
      else if (fase === 1) liquido += v;
      else gas += v;
      volumen += v;
      masa += m;
      energia += q * prop.qOxidacion;
      digerible += q * this.op.digerible(esp, KAPPA_BASE);
      if (id === this.op.agua) agua = q;
      if (m > masaPrincipal) { principal = id; masaPrincipal = m; }
      if (fase === 0 && prop.dureza > 0) {
        rigido += v;
        dura += v * prop.dureza;
      }
      tenaz += v * prop.tenacidad;
      permeable += fase === 2 ? v : 0;
      conductancia += fase === 0 ? v : 0;
      rojo += m * (prop.color >> 16 & 255);
      verde += m * (prop.color >> 8 & 255);
      azul += m * (prop.color & 255);
    }
    const mezcladas = Number(solido > 0) + Number(liquido > 0) + Number(gas > 0);
    const fase = mezcladas > 1 ? 3 : gas > 0 ? 2 : liquido > 0 ? 1 : 0;
    return { masa, T, fase, dureza: rigido && rigido >= PERCOLACION * volumen ? dura / rigido : 0,
      tenacidad: volumen ? tenaz / volumen : 0, sellado: volumen && forma ? (1 - huecoDeCodigo(forma)) * (1 - permeable / volumen) : 0,
      aislamiento: volumen ? 1 - conductancia / volumen : 0, energia, digerible, agua, forma, principal,
      color: masa ? (Math.round(rojo / masa) * 256 + Math.round(verde / masa)) * 256 + Math.round(azul / masa) : 0 };
  }

  private muestraDeRanura(s: number, enBarrera = false): LoteGuardado {
    const b = this.bloque(s), i = s & MASCARA_BLOQUE;
    return { ref: refDe(s, b.gen[i]), celda: this.celda[s], rol: b.marcas[i * MARCAS] as Rol, forma: b.forma[i],
      dueno: this.duenoDe(s), pares: this.contenido(s, this.la, enBarrera).pares() };
  }

  /** Composición de un lote vivo, con el calor. */
  muestra(ref: LoteRef): LoteGuardado { return this.muestraDeRanura(this.vivoSlot(ref)); }

  /** Fija la ubicación mientras el lote y su página aún corresponden a esta reacción. */
  ubicacionReaccion(ref: LoteRef): Pick<ReaccionObservada, 'celda' | 'rol' | 'x' | 'y' | 'alcance'> {
    const slot = this.vivoSlot(ref);
    const celda = this.celda[slot]!, rol = this.bloque(slot).marcas[(slot & MASCARA_BLOQUE) * MARCAS] as Rol;
    return { celda, rol, ...coordenadasReaccion(celda, rol, this.op.terreno) };
  }

  /** Lotes vivos de todos los hilos, en barrera. */
  *muestras(): IterableIterator<LoteGuardado> {
    for (let s = 0; s < this.op.lotes.slots; s++) if (this.activo(s)) yield this.muestraDeRanura(s, true);
  }

  /** Conserva la primera visita por ranura. El archivo aporta el tamaño de las composiciones frías. */
  *medirComposiciones(): IterableIterator<{ celda: number; pares: number | null }> {
    for (let s = 0; s < this.op.lotes.slots; s++) if (this.activo(s)) {
      const fisica = this.fisica(s);
      if (this.op.verificar && fisica >= 0) this.verificarCompacidad(fisica, s);
      yield { celda: this.celda[s]!, pares: fisica < 0 ? null : this.contenidoFisico(fisica, this.la).n };
    }
  }

  /** En barrera. Los enlaces de celda dan pertenencia, y el orden canónico lo da la ranura lógica. */
  *muestrasDePagina(pagina: number): IterableIterator<LoteGuardado> {
    if (pagina === -1) {
      for (let s = 0; s < this.op.lotes.slots; s++) if (this.celda[s] === -1 && this.activo(s)) yield this.muestraDeRanura(s, true);
      return;
    }
    const ranuras: number[] = [];
    const inicio = pagina * CELDAS_PAGINA, fin = inicio + CELDAS_PAGINA;
    for (let celda = inicio; celda < fin; celda++) {
      let restantes = this.op.lotes.slots;
      for (let p = Atomics.load(this.primero, celda); p; p = Atomics.load(this.siguiente, p - 1)) {
        if (restantes-- === 0 || this.celda[p - 1] !== celda) throw new Error(`Enlace inválido de lotes en celda ${celda}.`);
        if (this.activo(p - 1)) ranuras.push(p - 1);
      }
    }
    ranuras.sort((a, b) => a - b);
    for (const s of ranuras) yield this.muestraDeRanura(s, true);
  }

  /** Ranuras retiradas y aún no reutilizadas, con la generación con la que quedaron. */
  *libres(): IterableIterator<LoteRef> {
    for (let s = 0; s < this.op.lotes.slots; s++) if (!this.activo(s)) {
      yield refDe(s, this.bloque(s).gen[s & MASCARA_BLOQUE]);
    }
  }

  /** Todos los lotes vivos y las ranuras retiradas, para el punto de control (en barrera). La celda va tal
   * como la guarda la arena (la de `Terreno.celda`; el aire, en la primera celda de su página). */
  guardar(): { lotes: LoteGuardado[]; libres: LoteRef[] } {
    return { lotes: Array.from(this.muestras()), libres: Array.from(this.libres()) };
  }

  /** Σ de todos los lotes vivos, de todos los hilos (laboratorio y pruebas). */
  saldo(): bigint[] { return this.sumar(false); }

  saldoPropio(): bigint[] { return this.sumar(true); }

  private sumar(soloPropios: boolean): bigint[] {
    const saldo = this.saldoFrio?.slice() ?? Array<bigint>(NE + 1).fill(0n);
    for (let s = 0; s < this.op.lotes.slots; s++) if (this.activo(s) && (!soloPropios || this.duenoDe(s) === this.op.hilo)) {
      const fisica = this.fisica(s);
      if (fisica < 0) continue;
      if (this.op.verificar) this.verificarCompacidad(fisica, s);
      const parcial = balancePares(this.contenidoFisico(fisica, this.la), this.sustancia);
      for (let i = 0; i < saldo.length; i++) saldo[i] += parcial[i];
    }
    return saldo;
  }

  /** Carga una arena vacía en el orden de ranuras del punto de control. */
  cargar(lotes: readonly LoteGuardado[], libres: readonly LoteRef[]): void {
    if (this.op.lotes.slots !== 0) throw new Error('La carga de materia exige una arena vacía.');
    const porSlot = new Map(lotes.map(l => [slotDe(l.ref), l]));
    const retirados = new Map(libres.map(ref => [slotDe(ref), ref]));
    this.cargarPorRanura(lotes.length + libres.length, s => porSlot.get(s) ?? retirados.get(s));
  }

  /** Instala en el mismo orden de encadenado que la carga desde arrays. Si `fria` devuelve true, el llamador ya
   * archivó la composición exacta de ese lote bajo `leerFrio`. La carga no reserva espacio físico para esos lotes. */
  cargarPorRanura(cantidad: number, leer: (ranura: number) => LoteGuardado | LoteRef | undefined,
    fria?: (lote: LoteGuardado) => boolean): void {
    if (this.op.lotes.slots !== 0) throw new Error('La carga de materia exige una arena vacía.');
    let primerLibre = cantidad, ultimoLibre = -1;
    for (let s = 0; s < cantidad; s++) {
      const lote = leer(s);
      if (lote === undefined) throw new Error(`Falta la ranura ${s} de materia.`);
      const celda = typeof lote === 'number' ? -1 : this.celdaDe(lote.celda, lote.rol);
      const saldoFrio = typeof lote !== 'number' && fria?.(lote) ? this.saldoDeCargaFria(s, lote, celda) : null;
      if (this.op.lotes.reserve() !== s) throw new Error('Ranuras de materia no consecutivas durante la carga.');
      const b = this.bloque(s), i = s & MASCARA_BLOQUE;
      if (typeof lote === 'number') {
        const gen = genDe(lote);
        b.gen[i] = gen;
        b.marcas[i * MARCAS + USADO] = 1;
        if (gen < GEN_MAX) {
          primerLibre = Math.min(primerLibre, s);
          ultimoLibre = s;
        }
      } else {
        b.gen[i] = genDe(lote.ref);
        if (saldoFrio) this.ajustarSaldoFrio(saldoFrio, true);
        else {
          const fisica = this.fisicas ? this.op.contenido!.reserve() : s;
          if (this.fisicas) Atomics.store(this.fisicas, s, puntero(fisica));
          this.escribirUno(fisica, leerPares(lote.pares, this.lp));
        }
        this.instalar(s, lote.rol, celda, lote.forma, lote.dueno);
      }
    }
    // Se devuelven después de asignar todas las ranuras. El asignador LIFO las reutiliza en orden descendente.
    for (let s = primerLibre; s <= ultimoLibre; s++) {
      const b = this.bloque(s), i = s & MASCARA_BLOQUE;
      if (b.marcas[i * MARCAS + ACTIVO] === 0 && b.gen[i] < GEN_MAX) this.op.lotes.release(s);
    }
  }

  private saldoDeCargaFria(s: number, lote: LoteGuardado, celda: number): bigint[] {
    if (!this.saldoFrio || !this.fisicas) throw new Error('La carga fría requiere una arena física y un lector.');
    if (slotDe(natural(lote.ref, 'Referencia de lote')) !== s || celda < 0
      || this.op.terreno.duenoChunk[this.op.terreno.chunkDe(celda)] !== this.op.hilo) {
      throw new Error(`El lote ${lote.ref} no identifica una ranura propia con celda para la carga fría.`);
    }
    return balancePares(leerPares(lote.pares, this.lp), this.sustancia);
  }
}
