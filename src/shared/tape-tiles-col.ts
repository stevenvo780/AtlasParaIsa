/**
 * Teselas de la cinta en columnas (`formato: 'col'`). Isomorfo: lo codifica el lector y lo decodifica el
 * reproductor. Una lista de teselas pasa a una columna por campo:
 *
 * - `x`, `y`: enteros en diferencias con la tesela anterior (un encuadre por filas queda en 1 y 0 casi siempre).
 * - texto (`terrain`, `biome`, `feature`, `species`…): paleta e índices.
 * - números: enteros con escala (`v / s`) cuando todos los valores de la columna vuelven exactos con ella; si no, tal cual.
 * - lo demás (`mat`, …): el valor JSON tal cual.
 *
 * Un campo que no llevan todas las teselas es disperso: `i` guarda, en diferencias, qué teselas lo llevan. La ida y
 * vuelta es exacta tras JSON en el cable: `decodeTilesCol(JSON.parse(JSON.stringify(encodeTilesCol(t))))` es igual en
 * profundidad a `JSON.parse(JSON.stringify(t))`, campos opcionales y coordenadas negativas incluidos. Igual que
 * `JSON.stringify`, una clave con valor `undefined` explícito se omite (no vuelve como clave presente); el orden de las
 * claves de cada tesela puede cambiar (x e y van primero).
 */
import type { Tile } from './types.js';

/** Columna de un campo. `t`: `p` paleta, `q` entero escalado, `n` número, `j` JSON. */
export interface ColumnaTeselas {
  k: string;
  t: 'p' | 'q' | 'n' | 'j';
  /** Posiciones (en diferencias) de las teselas que llevan el campo; ausente = todas. */
  i?: number[];
  /** Paleta de textos cuando `t === 'p'`. */
  p?: string[];
  /** Escala de enteros cuando `t === 'q'`; ausente = 1. */
  s?: number;
  v: unknown[];
}

/** Encuadre en columnas: cuántas teselas, coordenadas en diferencias y una columna por campo. */
export interface TilesColumnar {
  n: number;
  x: number[];
  y: number[];
  c: ColumnaTeselas[];
}

/** Escalas que se prueban en orden: la primera exacta gana. */
const ESCALAS = [1, 2, 4, 10, 20, 32, 100, 1000] as const;

/** Diferencias respecto al valor anterior; el primero queda como absoluto (`previo = 0`). */
function diferencias(valores: readonly number[]): number[] {
  const r = new Array<number>(valores.length);
  let previo = 0;
  for (let i = 0; i < valores.length; i++) { r[i] = valores[i]! - previo; previo = valores[i]!; }
  return r;
}

/** Suma acumulada de las diferencias; inversa de `diferencias`. */
function acumulados(difs: readonly number[]): number[] {
  const r = new Array<number>(difs.length);
  let suma = 0;
  for (let i = 0; i < difs.length; i++) { suma += difs[i]!; r[i] = suma; }
  return r;
}

/** Primera escala de `ESCALAS` con la que todos los valores vuelven exactos (un valor repetido seguido no se repasa). */
function escalaExacta(valores: readonly number[]): number | undefined {
  let mascara = (1 << ESCALAS.length) - 1, previo = NaN;
  for (const v of valores) {
    if (v === previo) continue;
    previo = v;
    for (let e = 0; e < ESCALAS.length; e++) {
      if (!(mascara & (1 << e))) continue;
      const s = ESCALAS[e]!, k = Math.round(v * s);
      if (!Number.isSafeInteger(k) || k / s !== v) mascara &= ~(1 << e);
    }
    if (!mascara) return undefined;
  }
  for (let e = 0; e < ESCALAS.length; e++) if (mascara & (1 << e)) return ESCALAS[e];
  return undefined;
}

/** Recolección de un campo: posiciones, valores y si todos son texto o número. */
interface Recogida { pos: number[]; val: unknown[]; textos: boolean; numeros: boolean }

/** Pasa la lista de teselas al formato en columnas. Con `decodeTilesCol`, la ida y vuelta tras JSON es exacta. */
export function encodeTilesCol(tiles: readonly Tile[]): TilesColumnar {
  const n = tiles.length;
  const xs = new Array<number>(n), ys = new Array<number>(n);
  // Campo → posiciones y valores, en el orden en que aparecen por primera vez; el tipo se decide al recoger.
  const campos = new Map<string, Recogida>();
  let ultimaClave = '', ultima: Recogida | undefined;
  for (let i = 0; i < n; i++) {
    const t = tiles[i]! as unknown as Record<string, unknown>;
    xs[i] = t.x as number; ys[i] = t.y as number;
    for (const k in t) {
      if (k === 'x' || k === 'y') continue;
      const v = t[k];
      if (v === undefined) continue;
      let c = k === ultimaClave ? ultima : campos.get(k);
      if (!c) campos.set(k, c = { pos: [], val: [], textos: true, numeros: true });
      ultimaClave = k; ultima = c;
      c.pos.push(i); c.val.push(v);
      if (typeof v !== 'string') c.textos = false;
      if (typeof v !== 'number' || !Number.isFinite(v)) c.numeros = false;
    }
  }
  const columnas: ColumnaTeselas[] = [];
  for (const [k, { pos, val, textos, numeros }] of campos) {
    const col: ColumnaTeselas = { k, t: 'j', v: val };
    if (pos.length !== n) col.i = diferencias(pos);
    if (textos) {
      const paleta = new Map<string, number>();
      col.t = 'p';
      col.v = (val as string[]).map(v => {
        let j = paleta.get(v);
        if (j === undefined) paleta.set(v, j = paleta.size);
        return j;
      });
      col.p = [...paleta.keys()];
    } else if (numeros) {
      const s = escalaExacta(val as number[]);
      if (s === undefined) col.t = 'n';
      else {
        col.t = 'q';
        if (s !== 1) col.s = s;
        col.v = s === 1 ? val : (val as number[]).map(v => Math.round(v * s));
      }
    }
    columnas.push(col);
  }
  return { n, x: diferencias(xs), y: diferencias(ys), c: columnas };
}

/** Reconstruye las teselas. Falla si faltan coordenadas o valores, o si una posición cae fuera de rango. */
export function decodeTilesCol(col: TilesColumnar): Tile[] {
  const { n } = col;
  const xs = acumulados(col.x), ys = acumulados(col.y);
  if (xs.length !== n || ys.length !== n) throw new Error('Teselas en columnas con coordenadas incompletas.');
  const tiles = new Array<Record<string, unknown>>(n);
  for (let i = 0; i < n; i++) tiles[i] = { x: xs[i], y: ys[i] };
  for (const c of col.c) {
    const pos = c.i ? acumulados(c.i) : undefined;
    const total = pos ? pos.length : n;
    if (c.v.length !== total) throw new Error(`Columna de teselas incompleta: ${c.k}.`);
    const s = c.s ?? 1;
    for (let j = 0; j < total; j++) {
      const i = pos ? pos[j]! : j;
      const tesela = tiles[i];
      if (!tesela) throw new Error(`Posición de tesela fuera de rango en la columna ${c.k}.`);
      const v = c.v[j];
      tesela[c.k] = c.t === 'p' ? c.p![v as number] : c.t === 'q' ? (v as number) / s : v;
    }
  }
  return tiles as unknown as Tile[];
}
