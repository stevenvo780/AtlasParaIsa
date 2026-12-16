/**
 * Espejo de teselas del escritor: una entrada por coordenada (L0, grabadas L1/L2 y sucias)
 * para que cada fotograma cueste lo que cambió, conservando el orden que fijan los bytes CNT2.
 */
import type { Tile } from '../../shared/types.js';
import { lineaTesela } from './formato.js';
import { listaLlana, sinMetodosPropios } from './reducir.js';

/**
 * V36 · Clave de una tesela en el espejo del escritor: un entero para cualquier coordenada entera de ±2²⁵ (en ±2¹⁴, un
 * entero pequeño de V8, sin caja) y, fuera de ese rango o con coordenadas no enteras, la cadena `"x,y"` de siempre. Los
 * números y las cadenas no colisionan en un `Map`, y las dos franjas numéricas no se solapan.
 */
export type ClaveTesela = number | string;
const CHICO = 2 ** 14, GRANDE = 2 ** 25;
/** Clave numérica compacta en ±2²⁵ enteros; fuera de rango, `"x,y"`. */
export function claveTesela(x: number, y: number): ClaveTesela {
  if (x >= -CHICO && x < CHICO && y >= -CHICO && y < CHICO && Number.isInteger(x) && Number.isInteger(y)) {
    return (y + CHICO) * 2 ** 15 + (x + CHICO);
  }
  return Number.isInteger(x) && Number.isInteger(y) && x >= -GRANDE && x < GRANDE && y >= -GRANDE && y < GRANDE
    ? 2 ** 30 + (y + GRANDE) * 2 ** 26 + (x + GRANDE) : `${x},${y}`;
}
/** La clave de una baja `"x,y"`. Un texto que no es la forma canónica de su coordenada no nombra ninguna tesela. */
export function claveDeTexto(texto: string): ClaveTesela {
  const coma = texto.indexOf(',');
  if (coma < 0) return texto;
  const x = Number(texto.slice(0, coma)), y = Number(texto.slice(coma + 1));
  return `${x},${y}` === texto ? claveTesela(x, y) : texto;
}

/** Lo que el escritor recuerda de una coordenada: la tesela de L0, lo último grabado en L1 y L2, y sus marcas. */
interface Entrada {
  /** La tesela de L0; `undefined` solo en una entrada retirada (que ya no está en el mapa). */
  t0: Tile | undefined;
  /** `lineaTesela(t0)` ya armada, si `t0` es propia. */
  l0: string | undefined;
  /** Nada de lo que `t0` serializa lo comparte con quien la envió: nadie más la muta y su línea se puede conservar. */
  propia: boolean;
  t1: Tile | undefined;
  /** `t1` salió de una `t0` propia: sus listas también son del escritor. */
  p1: boolean;
  t2: Tile | undefined;
  /** Generación de la lista de sucias de cada nivel en la que está la entrada (0: en ninguna). */
  s0: number;
  s1: number;
  s2: number;
  viva: boolean;
}

const primitivo = (v: unknown): boolean => v === null || (typeof v !== 'object' && typeof v !== 'function');

/**
 * ¿`t0` (lo que `reducir(original)` devolvió) no comparte nada mutable con `original`? Una copia de `cuantizar` es una
 * copia superficial: si no reconstruyó `mat`, la lista y sus pares siguen siendo los del llamador, que puede mutarlos
 * después. Entonces, si esa lista es llana (sin huecos, `toJSON` ni otras propiedades: su JSON es el de sus pares), se
 * clona en la copia para que la tesela sea del escritor. Con cualquier otro campo no primitivo, o un `mat` de otra forma,
 * la tesela no es propia y su línea se arma cada vez, como antes de V36. Las listas de una tesela propia son llanas por
 * construcción: los comparadores no vuelven a verificar su forma (`previaPropia`, `propias`).
 *
 * Supone que `reducir` es `cuantizarTeselaCinta`: una lista `mat` distinta de la recibida es su `mat.map` a pares nuevos.
 */
function apropiar(t0: Tile, original: Tile): boolean {
  if (t0 === original) return false;
  const r = t0 as unknown as Record<string, unknown>;
  for (const campo in r) {
    const v = r[campo];
    if (primitivo(v)) continue;
    if (campo !== 'mat' || !Array.isArray(v) || Object.getPrototypeOf(v) !== Array.prototype) return false;
    if (v === original.mat) {
      // La del llamador: solo una lista llana de pares llanos de primitivos se puede clonar sin cambiar su JSON.
      if (!listaLlana(v) || !v.every(par => listaLlana(par) && par.every(primitivo))) return false;
      r.mat = v.map(par => (par as unknown[]).slice());
      continue;
    }
    // Reconstruida por `cuantizar` (`mat.map` a pares nuevos `[id, f]`): llana salvo huecos, que `map` conserva. Solo si
    // ese `map` es el de `Array.prototype` (sin `map`, `constructor` ni iterador propios en la lista recibida): uno propio
    // podría devolver una lista compartida.
    const recibida: unknown = original.mat;
    if (!Array.isArray(recibida) || Object.getPrototypeOf(recibida) !== Array.prototype || !sinMetodosPropios(recibida)) return false;
    for (let i = 0; i < v.length; i++) {
      const par = v[i]; // un hueco se lee `undefined` y no es una lista
      if (!Array.isArray(par) || !par.every(primitivo)) return false;
    }
  }
  return true;
}

/**
 * V36 · El espejo de teselas del escritor de cinta. Sustituye al `Map` de L0, a los dos `Map` de lo grabado en L1 y L2 y
 * a los tres `Set` de sucias, todos indexados por `"x,y"`: una tesela que cambia cuesta una búsqueda, no cinco
 * operaciones de hash sobre tablas de cientos de miles de claves, y vaciar las sucias de un nivel no reconstruye su tabla.
 *
 * Conserva exactamente los órdenes que fijan los bytes de la cinta:
 *  · la base de L0 recorre las coordenadas en el orden en que entraron (el del `Map` de antes: actualizar no mueve,
 *    retirar y volver a entrar pone al final);
 *  · la de L1 y L2, en el orden en que se grabaron por primera vez en su nivel;
 *  · el parche de cada nivel, en el orden en que cada coordenada se ensució por primera vez desde el parche anterior.
 */
export class EspejoTeselas {
  private readonly mapa = new Map<ClaveTesela, Entrada>();
  private readonly sucias: [Entrada[], Entrada[], Entrada[]] = [[], [], []];
  private readonly generacion = [1, 1, 1];
  /** Orden de entrada en L1 y L2; las entradas retiradas se compactan cuando pasan de la mitad. */
  private readonly orden: [Entrada[], Entrada[]] = [[], []];
  private readonly muertas = [0, 0];

  /** Coordenadas vivas en el mapa (incluye sucias; no las retiradas). */
  get tamano(): number { return this.mapa.size; }

  /** Tesela L0 viva de la coordenada, si sigue en el mapa. */
  tesela(clave: ClaveTesela): Tile | undefined {
    return this.mapa.get(clave)?.t0;
  }

  /** Vacía mapa, sucias y órdenes de L1/L2 (cambio de época o fotograma completo). */
  limpiar(): void {
    this.mapa.clear();
    for (let n = 0; n < 3; n++) { this.sucias[n]!.length = 0; this.generacion[n]!++; }
    this.orden[0].length = this.orden[1].length = 0;
    this.muertas[0] = this.muertas[1] = 0;
  }

  /**
   * Ingresa una tesela recibida. `igual(previa, original, previaPropia)` dice si lo que grabaría L0 no cambió; si cambió, se guarda
   * `reducir(original)` y la coordenada queda sucia en L0, L1 y L2.
   */
  ingresar(clave: ClaveTesela, original: Tile, igual: (previa: Tile | undefined, t: Tile, previaPropia: boolean) => boolean,
    reducir: (t: Tile) => Tile): void {
    const e = this.mapa.get(clave);
    if (e === undefined) {
      const t0 = reducir(original);
      const nueva: Entrada = { t0, l0: undefined, propia: apropiar(t0, original), t1: undefined, p1: false, t2: undefined, s0: 0, s1: 0, s2: 0, viva: true };
      this.mapa.set(clave, nueva);
      this.ensuciar(nueva);
      return;
    }
    if (igual(e.t0, original, e.propia)) return;
    e.t0 = reducir(original);
    e.propia = apropiar(e.t0, original);
    e.l0 = undefined;
    this.ensuciar(e);
  }

  private ensuciar(e: Entrada): void {
    const [g0, g1, g2] = this.generacion as [number, number, number];
    if (e.s0 !== g0) { e.s0 = g0; this.sucias[0].push(e); }
    if (e.s1 !== g1) { e.s1 = g1; this.sucias[1].push(e); }
    if (e.s2 !== g2) { e.s2 = g2; this.sucias[2].push(e); }
  }

  /**
   * Retira una coordenada de todos los niveles y de las sucias. Devuelve la última tesela de L0 (o `undefined`) y en qué
   * niveles estaba (bit 0: L0, bit 1: L1, bit 2: L2).
   */
  retirar(clave: ClaveTesela): { final: Tile | undefined; niveles: number } {
    const e = this.mapa.get(clave);
    if (e === undefined) return { final: undefined, niveles: 0 };
    this.mapa.delete(clave);
    e.viva = false;
    e.s0 = e.s1 = e.s2 = 0;
    const final = e.t0;
    let niveles = 1;
    if (e.t1 !== undefined) niveles |= 2;
    if (e.t2 !== undefined) niveles |= 4;
    // La entrada queda solo como marca en el orden de L1/L2 hasta compactar: suelta ya sus teselas y su línea.
    e.t0 = e.t1 = e.t2 = undefined;
    e.l0 = undefined;
    if (niveles & 2) { this.muertas[0]!++; this.compactar(0, false); }
    if (niveles & 4) { this.muertas[1]!++; this.compactar(1, false); }
    return { final, niveles };
  }

  /** Quita del orden de L1 o L2 las entradas retiradas cuando pasan de la mitad (o de 4.096 al retirar). */
  private compactar(k: 0 | 1, siempre: boolean): void {
    const orden = this.orden[k], muertas = this.muertas[k]!;
    if (muertas * 2 <= orden.length || (!siempre && muertas < 4096)) return;
    let j = 0;
    for (const e of orden) if (e.viva) orden[j++] = e;
    orden.length = j;
    this.muertas[k] = 0;
  }

  /**
   * Las teselas del nivel que cambiaron desde su parche anterior, y vacía sus sucias. En L1 y L2, `igual(grabada, t0, propias)`
   * descarta lo que el nivel ya tiene grabado y `reducir(t0)` construye lo que entra al parche (y queda grabado).
   */
  parche(nivel: 0 | 1 | 2, igual?: (grabada: Tile | undefined, t0: Tile, propias: boolean) => boolean, reducir?: (t0: Tile) => Tile): Tile[] {
    const lista = this.sucias[nivel], g = this.generacion[nivel]!, parche: Tile[] = [];
    for (let i = 0; i < lista.length; i++) {
      const e = lista[i]!;
      // Retirada (o retirada y vuelta a entrar como otra entrada) después de ensuciarse: ya no está en las sucias.
      if ((nivel === 0 ? e.s0 : nivel === 1 ? e.s1 : e.s2) !== g) continue;
      if (nivel === 0) { parche.push(e.t0!); continue; }
      const grabada = nivel === 1 ? e.t1 : e.t2;
      if (igual!(grabada, e.t0!, nivel === 1 && e.propia && e.p1)) continue;
      const tesela = reducir!(e.t0!);
      if (grabada === undefined) this.orden[nivel - 1]!.push(e);
      if (nivel === 1) { e.t1 = tesela; e.p1 = e.propia; } else e.t2 = tesela;
      parche.push(tesela);
    }
    lista.length = 0;
    this.generacion[nivel] = g + 1;
    return parche;
  }

  /** Inspección (pruebas): las coordenadas que el nivel tiene grabadas, o las sucias del nivel, por su texto `"x,y"`. */
  inspeccion(nivel: 0 | 1 | 2, sucias = false): { readonly size: number; has(texto: string): boolean } {
    const entrada = (texto: string) => this.mapa.get(claveDeTexto(texto));
    const g = this.generacion[nivel]!;
    const marca = (e: Entrada) => nivel === 0 ? e.s0 : nivel === 1 ? e.s1 : e.s2;
    if (sucias) {
      return { get size() { return 0; }, has: texto => { const e = entrada(texto); return !!e && marca(e) === g; } };
    }
    if (nivel === 0) return { size: this.mapa.size, has: texto => !!entrada(texto) };
    const k = nivel - 1;
    return { size: this.orden[k]!.length - this.muertas[k]!,
      has: texto => (nivel === 1 ? entrada(texto)?.t1 : entrada(texto)?.t2) !== undefined };
  }

  /**
   * La línea de cada tesela de L0 (`lineaTesela`), para el códec: la de una tesela propia se arma una vez y sirve al
   * parche y a todas las bases siguientes mientras no cambie; la de una recibida tal cual se arma cada vez, como antes.
   */
  private linea(e: Entrada): string {
    if (!e.propia) return lineaTesela(e.t0!);
    return e.l0 ??= lineaTesela(e.t0!);
  }

  /** El parche de L0 y la línea de cada tesela. */
  parcheL0(): { teselas: Tile[]; lineas: string[] } {
    const lista = this.sucias[0], g = this.generacion[0]!, teselas: Tile[] = [], lineas: string[] = [];
    for (let i = 0; i < lista.length; i++) {
      const e = lista[i]!;
      if (e.s0 !== g) continue;
      teselas.push(e.t0!);
      lineas.push(this.linea(e));
    }
    lista.length = 0;
    this.generacion[0] = g + 1;
    return { teselas, lineas };
  }

  /** La base de L0 y la línea de cada tesela. */
  baseL0(): { teselas: Tile[]; lineas: string[] } {
    const teselas = new Array<Tile>(this.mapa.size), lineas = new Array<string>(this.mapa.size);
    let i = 0;
    for (const e of this.mapa.values()) { teselas[i] = e.t0!; lineas[i++] = this.linea(e); }
    return { teselas, lineas };
  }

  /** Lo que tiene el nivel, en su orden de entrada (la base de un bloque nuevo). */
  valores(nivel: 0 | 1 | 2): Tile[] {
    if (nivel === 0) {
      const teselas = new Array<Tile>(this.mapa.size);
      let i = 0;
      for (const e of this.mapa.values()) teselas[i++] = e.t0!;
      return teselas;
    }
    const k = nivel === 1 ? 0 : 1, orden = this.orden[k];
    this.compactar(k, true);
    const teselas: Tile[] = [];
    for (const e of orden) if (e.viva) teselas.push(nivel === 1 ? e.t1! : e.t2!);
    return teselas;
  }
}
