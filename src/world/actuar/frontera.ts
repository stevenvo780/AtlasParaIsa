/**
 * Cruce entre dueños (V24, Ola 2): lo que una persona puede saber y hacer con una celda que pertenece a OTRO dueño.
 *
 * Con varios dueños, el heap de cada uno solo tiene las teselas JS de sus chunks; las demás existen únicamente como
 * páginas del terreno compartido (`c.terreno`, los campos de `CAMPOS_PERCEPCION` que su dueño publica en F2 y F6). En
 * F3–F4 esas páginas no se escriben (barreras B2/B3), así que leerlas es determinista. Aquí:
 *  - `pisableAjena`: andar sobre tierra ajena sin tocarla (el paso lo cede `Dueno.emigrar` en F6);
 *  - `teselaAjena`: una vista de solo lectura de la celda ajena, con los mismos escalares que la percepción, para que
 *    `choose` pueda elegir un destino al otro lado de la frontera. Nunca se escribe: `esTeselaAjena` la distingue;
 *  - si la página que pisó alguien se retira en este tick, vuelve a su celda de origen al cerrar el movimiento.
 * Un dueño solo (o sin motor) no tiene celdas ajenas: todo esto devuelve «no» y la conducta es la de siempre.
 */
import type { Terrain, Tile } from '../../shared/types.js';
import type { Point } from '../mundo/geometria.js';
import type { Person, World } from '../mundo/tipos.js';
import { personaMovida } from '../rejilla.js';
import { Clase, REF_NULA, genDe, slotDe, type Terreno } from '../motor/contratos.js';
import type { CtxLey } from '../motor/acceso.js';
import { cercanos } from '../motor/vecinos.js';
import { TERRENOS } from '../decision/planes.js';

/** Lo mínimo que hace falta para decidir si una celda es de otro dueño. */
export interface VistaFrontera { readonly hilo: number; readonly terreno: Terreno }

const AGUA = TERRENOS.indexOf('water') + 1;

/** Celda del terreno compartido si (x, y) está en un chunk asignado a OTRO dueño; −1 si es propia, libre o no residente. */
export function celdaAjena(c: VistaFrontera | undefined, x: number, y: number): number {
  if (!c) return -1;
  const t = c.terreno, celda = t.celda(x, y);
  if (celda < 0) return -1;
  const dueno = t.duenoChunk[t.chunkDe(celda)]!;
  return dueno >= 0 && dueno !== c.hilo ? celda : -1;
}

/** ¿Es `celda` (del terreno compartido) de otro dueño asignado? */
export function esCeldaAjena(c: VistaFrontera | undefined, celda: number): boolean {
  if (!c || celda < 0) return false;
  const dueno = c.terreno.duenoChunk[c.terreno.chunkDe(celda)]!;
  return dueno >= 0 && dueno !== c.hilo;
}

/** Tierra de otro dueño: se puede pisar (el agua no), y el paso se cede a su dueño al cerrar el tick. */
export function pisableAjena(c: VistaFrontera | undefined, x: number, y: number): boolean {
  const celda = celdaAjena(c, x, y);
  return celda >= 0 && c!.terreno.campo('terreno')[celda] !== AGUA;
}

const ajenas = new WeakSet<Tile>();
/** ¿Es una vista de solo lectura de una celda ajena (no una tesela del heap propio)? */
export const esTeselaAjena = (tile: Tile | undefined): boolean => tile !== undefined && ajenas.has(tile);

const numero = (v: number | undefined): number => v !== undefined && v === v ? v : 0;

const cacheAjenas = new WeakMap<Terreno, { tick: number; vistas: Map<number, Tile> }>();

/**
 * Vista de solo lectura de una celda ajena con lo que su dueño publicó: terreno, alimento, agua potable, madera, piedra,
 * humedad y vegetación (los mismos escalares que percibe F2). Sin fauna, bioma ni tráfico: eso no viaja en las páginas.
 * Cuando se pasa `tick`, reutiliza la misma vista por celda durante ese tick para evitar presión de GC en las fronteras.
 */
export function teselaAjena(terreno: Terreno, celda: number, tick?: number): Tile {
  let entrada = tick !== undefined ? cacheAjenas.get(terreno) : undefined;
  if (tick !== undefined) {
    if (!entrada || entrada.tick !== tick) {
      entrada = { tick, vistas: new Map() };
      cacheAjenas.set(terreno, entrada);
    } else {
      const cacheada = entrada.vistas.get(celda);
      if (cacheada) return cacheada;
    }
  }
  const chunk = terreno.chunkDe(celda), o = celda & 255;
  const x = (terreno.paginaX[chunk]! << 4) + (o & 15), y = (terreno.paginaY[chunk]! << 4) + (o >> 4);
  const codigo = numero(terreno.campo('terreno')[celda]);
  const terrain: Terrain = TERRENOS[codigo - 1] ?? 'soil';
  // Sin congelar: una escritura por error se pierde con la vista, nunca llega al heap del otro dueño.
  const tile: Tile = {
    x, y, terrain,
    food: numero(terreno.campo('comida')[celda]), drinkingWater: numero(terreno.campo('aguaPotable')[celda]),
    wood: numero(terreno.campo('madera')[celda]), stone: numero(terreno.campo('piedra')[celda]),
    moisture: numero(terreno.campo('humedad')[celda]), vegetation: numero(terreno.campo('vegetacion')[celda]),
  };
  ajenas.add(tile);
  entrada?.vistas.set(celda, tile);
  return tile;
}

const cruces = new WeakMap<World, Map<Person, Point>>();
/** Recuerda el origen de `persona` al cruzar a tierra ajena; la primera anotación del tick es la que vale. */
export function anotarCruce(mundo: World, persona: Person, origen: Point): void {
  let pendientes = cruces.get(mundo);
  if (!pendientes) cruces.set(mundo, pendientes = new Map());
  if (!pendientes.has(persona)) pendientes.set(persona, { x: origen.x, y: origen.y });
}

/** Fin de F4: se conoce el reparto para el siguiente tick y ningún dueño ha retirado todavía sus páginas.
 * Así la demografía, el frente y el fotograma ven todos la posición definitiva. */
export function resolverCruces(mundo: World, tieneDestino: (p: Point) => boolean): void {
  const pendientes = cruces.get(mundo);
  if (!pendientes) return;
  for (const [persona, origen] of pendientes) {
    if (tieneDestino(persona)) continue;
    persona.x = origen.x; persona.y = origen.y;
    personaMovida(mundo, persona);
  }
  pendientes.clear();
}

// ── Organismos al otro lado (por el frente: un tick atrás, nunca el objeto del otro heap) ──────────────────────────

/** Organismos de `clase` a ≤ `radio` de (x, y) que el frente da a OTRO dueño. */
export function ajenosCerca(c: CtxLey, x: number, y: number, radio: number, clase: Clase,
  f: (slot: number, d2: number) => void): void {
  const frente = c.frente;
  cercanos(c, x, y, radio, clase, (slot, d2) => {
    const dueno = frente.dueno[slot]!;
    if (dueno >= 0 && dueno !== c.hilo) f(slot, d2);
  });
}

/** Cuántas personas de otro dueño hay a ≤ `radio` (compañía que se ve al otro lado de la frontera). */
export function personasAjenasCerca(c: CtxLey, x: number, y: number, radio: number): number {
  let n = 0;
  ajenosCerca(c, x, y, radio, Clase.Persona, () => { n++; });
  return n;
}

/** Dónde está, según el frente, la otra mitad de S/I cuando la tiene otro dueño a ≤ `radio`. */
export function parejaAjena(c: CtxLey, person: Person, radio: number): Point | undefined {
  if (person.role !== 'S' && person.role !== 'I') return undefined;
  const uid = c.uidDe(person.role === 'S' ? 'i' : 's');
  if (!(uid > 0)) return undefined;
  const ref = c.ref(uid);
  if (ref === REF_NULA) return undefined;
  const f = c.frente, s = slotDe(ref);
  if (s >= f.alta || f.vivo[s] !== 1 || f.gen[s] !== genDe(ref)) return undefined;
  const dueno = f.dueno[s]!;
  if (dueno < 0 || dueno === c.hilo) return undefined;
  const x = f.x[s]!, y = f.y[s]!;
  return Math.hypot(x - person.x, y - person.y) <= radio ? { x, y } : undefined;
}

/** El animal de otro dueño más cercano en pasos (luego en distancia y en (x, y)), entre los que `pasos` alcanza. */
export function faunaAjena(c: CtxLey, person: Person, radio: number,
  pasos: (p: Point) => number | undefined): { x: number; y: number; pasos: number } | undefined {
  let mejor: { x: number; y: number; pasos: number; d2: number } | undefined;
  const f = c.frente;
  ajenosCerca(c, person.x, person.y, radio, Clase.Animal, (slot, d2) => {
    const x = f.x[slot]!, y = f.y[slot]!, p = pasos({ x, y });
    if (p === undefined) return;
    if (!mejor || p < mejor.pasos || (p === mejor.pasos && (d2 < mejor.d2
      || (d2 === mejor.d2 && (x < mejor.x || (x === mejor.x && y < mejor.y)))))) mejor = { x, y, pasos: p, d2 };
  });
  return mejor ? { x: mejor.x, y: mejor.y, pasos: mejor.pasos } : undefined;
}
