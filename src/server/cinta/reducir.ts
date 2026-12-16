/**
 * Reducción de la vista por nivel de cinta (L0–L4) y comparadores del escritor
 * equivalentes a `isDeepStrictEqual` sin construir la tesela reducida.
 */
import { isDeepStrictEqual } from 'node:util';
import { DESCRIPCION_NIVEL, type DensidadCinta, type Nivel } from '../../shared/cinta.js';
import type { AnimalView, PersonView, Tile, WorldView } from '../../shared/types.js';
import { CHUNK_SIZE } from '../../world/terrain.js';

export type { DensidadCinta } from '../../shared/cinta.js';
/** Qué conserva cada nivel: la descripción compartida de `shared/cinta.ts`, sin deriva entre servidor y cliente. */
export const NIVEL_CONSERVA: Record<Nivel, string> = DESCRIPCION_NIVEL;

type Reducible<T, K extends keyof T> = Pick<T, K> & Partial<T>;

/** Vista decodificada. Los niveles gruesos pueden omitir telemetría y añadir la cabecera de densidades. */
export type VistaCinta = Omit<WorldView, 'people' | 'animals' | 'tiles'> & {
  people: Reducible<PersonView, 'id' | 'x' | 'y' | 'name' | 'role' | 'color' | 'action'>[];
  animals?: Reducible<AnimalView, 'id' | 'x' | 'y' | 'species' | 'action'>[];
  tiles: Reducible<Tile, 'x' | 'y' | 'terrain'>[];
  densidades?: DensidadCinta[];
};

/** Quita las claves cuyo valor es `undefined`. */
function sinAusentes<T extends object>(registro: T): T {
  for (const clave of Object.keys(registro) as (keyof T)[]) {
    if (registro[clave] === undefined) delete registro[clave];
  }
  return registro;
}

/** El contrato congelado de bloques y deltas usa `WorldView` también para las vistas reducidas. */
function enContrato(vista: VistaCinta): WorldView & VistaCinta {
  return sinAusentes(vista) as WorldView & VistaCinta;
}

// Ancho de banda en centésimas, según los cambios significativos de la cinta anterior.
const BANDAS = { cultivation: 4, traffic: 5, food: 12, drinkingWater: 12, vegetation: 12, moisture: 15, growth: 12, fertility: 12 } as const;
const camposBandeados = Object.keys(BANDAS) as (keyof typeof BANDAS)[];

/** Tesela de L1: los campos de `BANDAS` quedan en su ancho de banda, en centésimas. */
function teselaBandeada(tesela: Tile): Tile {
  const reducida = { ...tesela };
  for (const campo of camposBandeados) {
    const valor = tesela[campo];
    if (valor === undefined) continue;
    const ancho = BANDAS[campo];
    const banda = Math.round(valor * 100 / ancho) * ancho / 100;
    reducida[campo] = valor <= 1 ? Math.min(1, banda) : banda;
  }
  return reducida;
}

/** Persona de L2 y L3: identidad, posición, rol y oficio, sin telemetría. */
function estadoPersona({ id, x, y, name, role, color, action, communityId, lifeStage, craftFocus, craftTint }: PersonView) {
  return sinAusentes({ id, x, y, name, role, color, action, craftFocus, craftTint,
    ...(communityId === undefined ? {} : { communityId }), ...(lifeStage === undefined ? {} : { lifeStage }) });
}

/** Técnica visible de L1: recetas, proceso sin pasos e intentos. */
function resumenTecnicaL1(persona: PersonView): PersonView['tecnicaVista'] {
  const t = persona.tecnicaVista; if (!t) return undefined;
  return { recetas: t.recetas.map(r => ({ id: r.id, generacion: r.generacion, usada: r.usada, padres: [...r.padres] })),
    omitidas: t.omitidas,
    proceso: t.proceso ? { tipo: t.proceso.tipo, receta: t.proceso.receta, paso: t.proceso.paso, total: t.proceso.total, desde: t.proceso.desde, pasos: [] } : null,
    intentos: t.intentos };
}
/** Persona de L1: estado, motivo, memoria, oficio y técnica resumida. */
function personaSinTelemetria(persona: PersonView) {
  const { reason, need, recentMemory, specialty, controlMode, blueprintId, working, target, craftTint, craftFocus } = persona;
  const tecnicaVista = resumenTecnicaL1(persona);
  return sinAusentes({ ...estadoPersona(persona), reason, need, recentMemory, specialty,
    controlMode, blueprintId, working, target, craftTint, craftFocus, ...(tecnicaVista ? { tecnicaVista } : {}) });
}

/** Animal de L1: especie, posición, acción, motivo, generación, padres, genes y morfología. */
function animalSinTelemetria({ id, species, x, y, action, reason, generation, parents, genes, morphology }: AnimalView) {
  return sinAusentes({ id, species, x, y, action, reason, generation, parents, genes, morphology });
}

/** Tesela de L2: coordenadas, terreno y bioma si lo hay. */
function terreno({ x, y, terrain, biome }: Tile) {
  return biome === undefined ? { x, y, terrain } : { x, y, terrain, biome };
}

/** Cuentas por chunk: personas y fauna por especie, ordenadas por `chunkY` y `chunkX`. */
function densidades(personas: readonly PersonView[], fauna: readonly AnimalView[]): DensidadCinta[] {
  const celdas = new Map<string, DensidadCinta>();
  function celda({ x, y }: { x: number; y: number }): DensidadCinta {
    const chunkX = Math.floor(x / CHUNK_SIZE), chunkY = Math.floor(y / CHUNK_SIZE);
    const clave = `${chunkX},${chunkY}`;
    const anterior = celdas.get(clave);
    if (anterior) return anterior;
    const nueva = { chunkX, chunkY };
    celdas.set(clave, nueva);
    return nueva;
  }
  for (const persona of personas) {
    const fila = celda(persona);
    fila.personas = (fila.personas ?? 0) + 1;
  }
  for (const animal of fauna) {
    const fila = celda(animal);
    const especies = fila.fauna ??= {};
    especies[animal.species] = (especies[animal.species] ?? 0) + 1;
  }
  return [...celdas.values()].sort((a, b) => a.chunkY - b.chunkY || a.chunkX - b.chunkX);
}

/** Campos que el paisaje y el inspector leen en centésimas o más gruesos (`landscape.ts` distingue 1/12). */
const CENTESIMAS = ['vegetation', 'moisture', 'food', 'drinkingWater', 'fertility', 'growth', 'cultivation', 'traffic', 'paved'] as const;
const centesima = (v: number): number => Math.round(v * 100) / 100 || 0;

/**
 * V33 · La tesela tal como la guarda L0: lo que el mapa y el inspector distinguen, sin la deriva de los flotantes.
 * Los campos de `CENTESIMAS` y las fracciones de `mat` van a pasos de 0,01; `T`, a medio kelvin. Una calzada que
 * queda en 0 deja de ser calzada (como en la proyección). Pura e idempotente; devuelve la misma tesela si ya está.
 * Sin ella, un chunk vivo reemite sus 256 teselas en cada fotograma por cambios en la decimoséptima cifra.
 * Un valor no finito (`NaN`, `±Infinity`) pasa tal cual: la cinta no enmascara un fallo aguas arriba como un 0 (ni
 * borra una calzada por un `-Infinity`).
 */
export function cuantizarTeselaCinta(tesela: Tile): Tile {
  let r: Tile | undefined;
  for (const campo of CENTESIMAS) {
    const valor = tesela[campo];
    if (typeof valor !== 'number' || !Number.isFinite(valor)) continue;
    const q = centesima(valor);
    if (q === valor) continue;
    r ??= { ...tesela };
    if (campo === 'paved' && q <= 0) delete r.paved;
    else r[campo] = q;
  }
  if (typeof tesela.T === 'number' && Number.isFinite(tesela.T)) {
    const q = Math.round(tesela.T * 2) / 2 || 0;
    if (q !== tesela.T) (r ??= { ...tesela }).T = q;
  }
  const mat = tesela.mat;
  if (mat?.some(([, f]) => typeof f === 'number' && Number.isFinite(f) && centesima(f) !== f)) {
    (r ??= { ...tesela }).mat = mat.map(([id, f]) => [id, typeof f === 'number' && Number.isFinite(f) ? centesima(f) : f]);
  }
  return r ?? tesela;
}

// Comparadores del escritor. Cada uno responde exactamente `isDeepStrictEqual(previa, f(tesela))` para su
// reducción `f` (cuantizar, bandear, terreno o la identidad) sin construir la tesela reducida: en una página viva la
// mayoría de las celdas no cambian lo que la cinta graba, y construirla y compararla con el comparador genérico de Node
// costaba más que todo lo demás del fotograma. Fuera de la forma de una tesela (prototipo que no es `Object.prototype`,
// `mat` que no es una lista de pares), delegan en la reducción y el comparador originales.
const PROTOTIPO = Object.prototype;
const plana = (o: object): boolean => Object.getPrototypeOf(o) === PROTOTIPO;
type Registro = Record<string, unknown>;

const primitivo = (v: unknown): boolean => v === null || (typeof v !== 'object' && typeof v !== 'function');

/**
 * Una lista llana: prototipo `Array.prototype`, sin huecos y sin más propiedades propias que sus índices y `length`
 * (ni `toJSON`, ni otras con o sin enumerar, ni símbolos). Solo entre listas llanas un «iguales» del camino rápido
 * equivale a `isDeepStrictEqual`; si alguna no lo es, decide él.
 */
export function listaLlana(a: unknown): a is unknown[] {
  if (!Array.isArray(a) || Object.getPrototypeOf(a) !== Array.prototype) return false;
  // Todos los índices propios, más `length`, y nada más: ni huecos ni claves extra (un hueco y un `toJSON` se compensan
  // en la cuenta de `ownKeys`, por eso se miran los índices uno a uno).
  for (let i = 0; i < a.length; i++) if (!Object.hasOwn(a, i)) return false;
  return Reflect.ownKeys(a).length === a.length + 1;
}

/**
 * Lo que `cuantizarTeselaCinta` usa de `mat` y de sus pares sale de `Array.prototype`: `some`, `map` y su `constructor`
 * (la especie del resultado de `map`) en `mat`, y el iterador que desestructura cada par. Uno propio cambia el resultado.
 */
export function sinMetodosPropios(mat: object): boolean {
  return !Object.hasOwn(mat, 'map') && !Object.hasOwn(mat, 'some') && !Object.hasOwn(mat, 'constructor')
    && !Object.hasOwn(mat, Symbol.iterator);
}

/** Con el prototipo (y el iterador) de `Array`. Los huecos se descubren al leer: un hueco se lee `undefined`. */
const deArray = (a: unknown): a is unknown[] => Array.isArray(a) && Object.getPrototypeOf(a) === Array.prototype;

/**
 * Dos listas de primitivos o de listas de primitivos (la forma de `mat`): `true`/`false`, o `undefined` si deben decidir
 * el comparador original. Un «distintas» por valor o longitud es exacto sin mirar la forma (`isDeepStrictEqual` también
 * lo da); un «iguales» solo vale si todas las listas son llanas. `propias`: las dos son de teselas que el escritor
 * construyó (llanas por construcción, véase `apropiar` en `espejo-teselas.ts`), y no hace falta verificarlas.
 */
function listaPlanaIgual(a: unknown[], b: unknown[], propias: boolean, profundidad = 0): boolean | undefined {
  if (a.length !== b.length) return false;
  let anidadas = false;
  for (let i = 0; i < a.length; i++) {
    const x = a[i], y = b[i];
    if (primitivo(x) && primitivo(y)) { if (!Object.is(x, y)) return false; continue; }
    if (profundidad > 0 || !Array.isArray(x) || !Array.isArray(y)) return undefined;
    const igual = listaPlanaIgual(x, y, propias, 1);
    if (igual !== true) return igual;
    anidadas = true;
  }
  if (propias) return true;
  if (!listaLlana(a) || !listaLlana(b)) return undefined;
  if (anidadas) for (let i = 0; i < a.length; i++) if (!listaLlana(a[i]) || !listaLlana(b[i])) return undefined;
  return true;
}

/** `isDeepStrictEqual` de dos valores de un campo: los primitivos por `Object.is`, como el modo estricto. */
function valorIgual(a: unknown, b: unknown, propias = false): boolean {
  if (Object.is(a, b)) return true;
  if (typeof a !== 'object' || a === null || typeof b !== 'object' || b === null) return false;
  const rapida = Array.isArray(a) && Array.isArray(b) ? listaPlanaIgual(a, b, propias) : undefined;
  return rapida ?? isDeepStrictEqual(a, b);
}

/** Claves enumerables propias. Un hueco de array no cuenta. */
function cuentaClaves(o: object): number {
  let n = 0;
  for (const _ in o) n++;
  return n;
}

/** El campo entra en `CENTESIMAS` y `cuantizarTeselaCinta` lo redondea a 0,01. */
function esCentesima(campo: string): boolean {
  switch (campo) {
    case 'vegetation': case 'moisture': case 'food': case 'drinkingWater': case 'fertility': case 'growth':
    case 'cultivation': case 'traffic': case 'paved': return true;
    default: return false;
  }
}

/**
 * `mat` cuantizado contra el grabado: `true`/`false`, o `undefined` si debe decidir el comparador original.
 *
 * `cuantizar` lee `mat` con `some`/`map` y desestructura cada par: con una lista sin huecos de `Array` y pares de dos
 * primitivos, se sabe exactamente qué valores tendrá la cuantizada. Entonces un «distintas» por valor es exacto. Un
 * «iguales» exige además que lo comparado sea llano: lo grabado siempre, y la lista recibida solo si `cuantizar` la
 * conserva (si la reconstruye, la cuantizada es una lista nueva y llana).
 */
function matCuantizadoIgual(mat: readonly unknown[], previo: unknown, previoPropio: boolean): boolean | undefined {
  if (!deArray(mat) || !sinMetodosPropios(mat)) return undefined;
  let cambia = false;
  for (let i = 0; i < mat.length; i++) {
    const par = mat[i]; // un hueco de `mat` se lee `undefined` y no es una lista
    if (!deArray(par) || par.length !== 2 || Object.hasOwn(par, Symbol.iterator)) return undefined;
    const id: unknown = par[0], f: unknown = par[1];
    if ((id === undefined && !(0 in par)) || (f === undefined && !(1 in par))) return undefined;
    if (!primitivo(id) || !primitivo(f)) return undefined;
    if (typeof f === 'number' && Number.isFinite(f) && centesima(f) !== f) cambia = true;
  }
  if (!Array.isArray(previo)) return false; // la cuantizada lleva una lista
  if (previo.length !== mat.length) return false;
  for (let i = 0; i < mat.length; i++) {
    const par = mat[i] as unknown[], id = par[0], f = par[1], p: unknown = previo[i];
    if (!Array.isArray(p) || p.length !== 2) return false;
    const q = cambia && typeof f === 'number' && Number.isFinite(f) ? centesima(f) : f;
    if (!Object.is(p[0], id) || !Object.is(p[1], q)) return false;
  }
  if (!previoPropio && (!listaLlana(previo) || !previo.every(listaLlana))) return undefined;
  if (!cambia && (!listaLlana(mat) || !mat.every(listaLlana))) return undefined;
  return true;
}

/**
 * `isDeepStrictEqual(previa, cuantizarTeselaCinta(tesela))`, sin construir la cuantizada cuando no hace falta.
 * `previaPropia`: `previa` es una tesela que el escritor construyó y apropió (sus listas son llanas por construcción).
 */
export function cuantizadaIgual(previa: Tile | undefined, tesela: Tile, previaPropia = false): boolean {
  if (previa === undefined) return false;
  if (!plana(previa) || !plana(tesela)) return isDeepStrictEqual(previa, cuantizarTeselaCinta(tesela));
  const p = previa as unknown as Registro, t = tesela as unknown as Registro;
  let n = 0;
  for (const campo in t) {
    const valor = t[campo];
    let q = valor;
    if (typeof valor === 'number' && Number.isFinite(valor)) {
      // Como `cuantizarTeselaCinta`: si el valor ya está cuantizado (`===`, así que también un -0) queda tal cual.
      if (campo === 'T') {
        const c = Math.round(valor * 2) / 2 || 0;
        if (c !== valor) q = c;
      } else if (esCentesima(campo)) {
        const c = centesima(valor);
        if (c !== valor) {
          // Una calzada que queda en 0 sale de la tesela cuantizada.
          if (campo === 'paved' && c <= 0) {
            if (Object.hasOwn(p, 'paved')) return false;
            continue;
          }
          q = c;
        }
      }
    } else if (campo === 'mat' && valor !== undefined && valor !== null) {
      const igual = Array.isArray(valor) ? matCuantizadoIgual(valor, p.mat, previaPropia) : undefined;
      if (igual === undefined) return isDeepStrictEqual(previa, cuantizarTeselaCinta(tesela));
      if (!igual) return false;
      n++;
      continue;
    }
    if (q === undefined ? !Object.hasOwn(p, campo) || p[campo] !== undefined : !valorIgual(q, p[campo])) return false;
    n++;
  }
  return cuentaClaves(p) === n;
}

/** `isDeepStrictEqual(previa, tesela)` para teselas planas (el escritor sin cuantizar). */
export function teselaIgual(previa: Tile | undefined, tesela: Tile): boolean {
  if (previa === undefined) return false;
  if (previa === tesela) return true;
  if (!plana(previa) || !plana(tesela)) return isDeepStrictEqual(previa, tesela);
  const p = previa as unknown as Registro, t = tesela as unknown as Registro;
  let n = 0;
  for (const campo in t) {
    const valor = t[campo];
    if (valor === undefined ? !Object.hasOwn(p, campo) || p[campo] !== undefined : !valorIgual(valor, p[campo])) return false;
    n++;
  }
  return cuentaClaves(p) === n;
}

/**
 * `isDeepStrictEqual(previa, reducirTesela(nivel, tesela))` para L1 (bandeada) y L2 (terreno). `propias`: las dos
 * teselas son del escritor (la viva apropiada y la grabada derivada de una apropiada).
 */
export function reducidaIgual(nivel: 1 | 2, previa: Tile | undefined, tesela: Tile, propias = false): boolean {
  if (previa === undefined) return false;
  if (!plana(previa) || !plana(tesela)) return isDeepStrictEqual(previa, reducirTesela(nivel, tesela));
  const p = previa as unknown as Registro, t = tesela as unknown as Registro;
  if (nivel === 2) {
    const { x, y, terrain, biome } = tesela;
    // `terreno()` da exactamente {x, y, terrain} o {x, y, terrain, biome}.
    return valorIgual(x, p.x) && valorIgual(y, p.y) && valorIgual(terrain, p.terrain)
      && Object.hasOwn(p, 'x') && Object.hasOwn(p, 'y') && Object.hasOwn(p, 'terrain')
      && (biome === undefined ? !Object.hasOwn(p, 'biome') && cuentaClaves(p) === 3
        : Object.hasOwn(p, 'biome') && valorIgual(biome, p.biome) && cuentaClaves(p) === 4);
  }
  let n = 0;
  for (const campo in t) {
    const valor = t[campo];
    let q = valor;
    if (valor !== undefined) {
      const ancho = anchoBanda(campo);
      if (ancho) {
        const banda = Math.round((valor as number) * 100 / ancho) * ancho / 100;
        q = (valor as number) <= 1 ? Math.min(1, banda) : banda;
      }
    }
    if (q === undefined ? !Object.hasOwn(p, campo) || p[campo] !== undefined : !valorIgual(q, p[campo], propias)) return false;
    n++;
  }
  return cuentaClaves(p) === n;
}

/** Ancho de banda de L1 en centésimas, o 0 si el campo no se bandea. */
function anchoBanda(campo: string): number {
  switch (campo) {
    case 'cultivation': return BANDAS.cultivation;
    case 'traffic': return BANDAS.traffic;
    case 'food': return BANDAS.food;
    case 'drinkingWater': return BANDAS.drinkingWater;
    case 'vegetation': return BANDAS.vegetation;
    case 'moisture': return BANDAS.moisture;
    case 'growth': return BANDAS.growth;
    case 'fertility': return BANDAS.fertility;
    default: return 0;
  }
}

/** La tesela tal como la graba cada nivel; L3 y L4 no graban teselas. */
export function reducirTesela(nivel: Nivel, tesela: Tile): Tile | undefined {
  if (nivel === 0) return tesela;
  if (nivel === 1) return teselaBandeada(tesela);
  return nivel === 2 ? terreno(tesela) as Tile : undefined;
}

/** Los niveles reducidos omiten campos obligatorios de la vista en vivo. El lector debe respetar su escala. */
export function reducir(nivel: Nivel, vista: WorldView, notables?: ReadonlySet<string>): WorldView & VistaCinta {
  if (nivel === 0) return vista;
  if (nivel === 1) {
    return enContrato({ ...vista, people: vista.people.map(personaSinTelemetria), animals: vista.animals?.map(animalSinTelemetria),
      tiles: vista.tiles.map(teselaBandeada) });
  }

  const { version, sequence, tick, day, phase, weather, width, height, originX, originY, infinite, geologyKey, instanceId,
    activeChunks, discoveredChunks, settlementCount, structures, communities } = vista;
  const chemistry = vista.chemistry ? { formulas: [], totalFormulas: vista.chemistry.totalFormulas, totalLots: vista.chemistry.totalLots,
    maxTemperatureTier: vista.chemistry.maxTemperatureTier, byOperator: { ...vista.chemistry.byOperator } } : undefined;
  const base = { version, sequence, tick, day, phase, weather, width, height, originX, originY, infinite, geologyKey, instanceId,
    activeChunks, discoveredChunks, settlementCount, structures, places: [], events: [], memories: [],
    ...(vista.stats ? { stats: vista.stats } : {}), ...(vista.tecnicaMundo ? { tecnicaMundo: vista.tecnicaMundo } : {}),
    ...(chemistry ? { chemistry } : {}), ...(vista.reacciones ? { reacciones: vista.reacciones } : {}),
    ...(vista.reaccionObservada ? { reaccionObservada: vista.reaccionObservada } : {}) };
  if (nivel === 2) {
    return enContrato({ ...base, communities, tiles: vista.tiles.map(terreno), people: vista.people.map(estadoPersona),
      densidades: densidades([], vista.animals ?? []) });
  }

  return enContrato({
    ...base,
    communities: communities?.map(c => ({ ...c, members: [], memberCount: c.memberCount ?? c.members.length })),
    tiles: [],
    people: nivel === 3 ? vista.people.filter(p => notables?.has(p.id)).map(estadoPersona) : [],
    densidades: densidades(vista.people, vista.animals ?? []),
  });
}
