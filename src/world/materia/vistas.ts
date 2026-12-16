/**
 * Vistas del mundo material: funciones puras que, de los lotes de una tesela, dan los escalares que leen las leyes
 * (`Tile` de shared/types.ts y LAYOUT de soa/terreno.ts): agua potable, humedad, vegetación, alimento, madera y piedra.
 * No escriben nada.
 *
 * La Vida de una tesela es un solo lote (la arena no admite dos del mismo rol en una celda) con tres órganos que se
 * distinguen por su composición: hoja (la cobertura, `vegetation`), fruto (lo comestible, `food`) y tronco (`wood`).
 * Crecen y caen siempre por unidades enteras de su plantilla, así que la composición es una combinación entera exacta
 * de las tres unidades y se descompone resolviendo un sistema 3 × 3 en tres sustancias marcadoras.
 */
import type { SustanciaId } from '../../shared/materia.js';
import type { LoteRef } from './tipos.js';

/** Cuantos (o unidades de plantilla) que vale una unidad de cada escalar de la tesela. */
export interface Escalas {
  agua: number;       // cuantos de H₂O del lote Agua por unidad de `drinkingWater`
  humedad: number;    // cuantos de H₂O del Suelo por unidad de `moisture`
  vegetacion: number; // unidades de hoja por unidad de `vegetation`
  alimento: number;   // unidades de fruto por unidad de `food`
  madera: number;     // unidades de tronco por unidad de `wood`
  piedra: number;     // cuantos de roca latente por unidad de `stone`
}

/** Sustancias marcadoras (filas) y cuantos de cada una por unidad de cada órgano (columnas). */
export interface Organos {
  marcas: readonly [SustanciaId, SustanciaId, SustanciaId];
  hoja: readonly [number, number, number];
  fruto: readonly [number, number, number];
  tronco: readonly [number, number, number];
}

/** Unidades enteras de hoja, fruto y tronco en un lote Vida. */
export interface Unidades { hoja: number; fruto: number; tronco: number }

/** Lotes de una tesela. `agua` vale −1 si no hay charca; `latente` son cuantos de roca, no un lote. */
export interface LotesTesela { suelo: LoteRef; agua: LoteRef /* −1: sin charca */; vida: LoteRef; latente: number }

/** Escalares que leen las leyes: agua potable, humedad, vegetación, alimento, madera y piedra. */
export interface VistaTesela {
  drinkingWater: number; moisture: number; vegetation: number; food: number; wood: number; stone: number;
}

/** Cuantos de una sustancia en un lote. */
export type Cuantos = (l: LoteRef, id: SustanciaId) => number;

const det3 = (a: readonly number[], b: readonly number[], c: readonly number[]) =>
  a[0]! * (b[1]! * c[2]! - b[2]! * c[1]!) - b[0]! * (a[1]! * c[2]! - a[2]! * c[1]!) + c[0]! * (a[1]! * b[2]! - a[2]! * b[1]!);

/** Unidades de cada órgano en el lote Vida `l` (regla de Cramer; exactas mientras solo se mueven unidades enteras). */
export function unidadesVida(cuantos: Cuantos, l: LoteRef, o: Organos, out: Unidades): Unidades {
  return descomponerVida([cuantos(l, o.marcas[0]), cuantos(l, o.marcas[1]), cuantos(l, o.marcas[2])], o, out);
}

/** Unidades de hoja, fruto y tronco que resuelven el sistema 3×3 de las sustancias marcadoras (regla de Cramer). */
export function descomponerVida(y: readonly number[], o: Organos, out: Unidades): Unidades {
  const d = det3(o.hoja, o.fruto, o.tronco);
  out.hoja = Math.max(0, Math.round(det3(y, o.fruto, o.tronco) / d));
  out.fruto = Math.max(0, Math.round(det3(o.hoja, y, o.tronco) / d));
  out.tronco = Math.max(0, Math.round(det3(o.hoja, o.fruto, y) / d));
  return out;
}

/** Escalares de la tesela reconstruidos de sus lotes. */
export function vistaTesela(cuantos: Cuantos, t: LotesTesela, agua: SustanciaId, e: Escalas, o: Organos,
  out: VistaTesela, u: Unidades): VistaTesela {
  unidadesVida(cuantos, t.vida, o, u);
  out.drinkingWater = t.agua >= 0 ? cuantos(t.agua, agua) / e.agua : 0;
  out.moisture = cuantos(t.suelo, agua) / e.humedad;
  out.vegetation = u.hoja / e.vegetacion;
  out.food = u.fruto / e.alimento;
  out.wood = u.tronco / e.madera;
  out.stone = t.latente / e.piedra;
  return out;
}

/** El aire de una página: humedad relativa de su capa límite (1 = saturada: nube o niebla) y lo que llovió y lo que se
 * fue por el desagüe en el último paso, en unidades de humedad por tesela. */
export interface VistaAire { humedadRelativa: number; lluvia: number; desague: number }

/** Aire de página sin humedad, lluvia ni desagüe. */
export const vistaAireVacia = (): VistaAire => ({ humedadRelativa: 0, lluvia: 0, desague: 0 });
/** Tesela sin agua, vida ni piedra. */
export const vistaVacia = (): VistaTesela => ({ drinkingWater: 0, moisture: 0, vegetation: 0, food: 0, wood: 0, stone: 0 });
/** Ninguna unidad de hoja, fruto ni tronco. */
export const unidadesVacias = (): Unidades => ({ hoja: 0, fruto: 0, tronco: 0 });
