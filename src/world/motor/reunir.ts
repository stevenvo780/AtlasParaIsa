/**
 * Partir y reunir el mundo entre dueños (carril m4a; ARQ-motor §3.7). `cabeceraDe` es lo que cada dueño recibe al
 * abrir una época: el mundo sin su contenido espacial (que le llega chunk a chunk como `Migrante`) y sin lo que solo
 * lleva el coordinador (crónica, historia, archivo). `reunir` arma, en una barrera, un `World` de arrays normales con
 * la parte de cada dueño, para `Instantanea`.
 *
 * Cómo se reparte lo que no es espacial:
 *  - Contadores y acumulados (`totals`, las dinámicas, `technology`, `chemistry`…): cada dueño parte de la copia de la
 *    cabecera y suma lo suyo; al reunir, el valor es base + Σ (dueño − base), campo a campo (`fundir`).
 *  - Listas con identidad (`memories`, `blueprints`, `places`, `whispers`…): base más lo nuevo de cada dueño.
 *  - Crónica, historia, legado y chunks archivados: los lleva el coordinador (los sucesos le llegan cada tick); los
 *    demás dueños empiezan con ellos vacíos y lo que añadan se suma al reunir.
 *  - Ids: los da el contador común (`Contadores`), y `reunir` deja en el mundo el siguiente de cada uno.
 */
import type { Tile } from '../../shared/types.js';
import { completarLegadoDePlanos } from '../lineage.js';
import type { World } from '../mundo/tipos.js';
import { boundParamsOf, setParams } from '../params.js';
import { bindWorldContext, worldContext } from '../spatial.js';
import type { TipoId } from './contadores.js';
import { capturarVistasV23, conservarVistasV23, type VistasV23Corte } from '../proyeccion.js';
import { vincularTecnicaDelCorte } from '../statistics.js';
import { technologyFunctionCount } from '../technology-catalogue.js';

/** Campos que cada dueño acumula sobre la copia de la cabecera. */
const ADITIVOS = ['totals', 'demographyDynamics', 'animalDynamics', 'inventionDynamics', 'technology', 'chemistry',
  'settlementCount', 'discoveredChunks', 'birthCounter', 'animalCounter'] as const satisfies readonly (keyof World)[];
/** Listas que todos los dueños reciben enteras y a las que cada uno puede añadir. */
const UNIDAS = ['memories', 'blueprints', 'places', 'whispers', 'invitations', 'reminders'] as const satisfies readonly (keyof World)[];
/** Listas que solo lleva el coordinador: los demás empiezan vacíos. */
const DEL_COORDINADOR = ['legacy', 'retiredLegacy', 'retiredChunks'] as const satisfies readonly (keyof World)[];

const CAMPOS_FUNDIDOS = [...UNIDAS, ...ADITIVOS] as const;
const CAMPOS_BASE = [...CAMPOS_FUNDIDOS, 'blueprintCounter'] as const;
const CAMPOS_PARTE = ['tick', 'tiles', 'people', 'animals', 'structures', 'chunks', ...ADITIVOS, 'blueprintCounter', ...UNIDAS, ...DEL_COORDINADOR] as const;
type TecnologiaSinCheckpoint = Omit<World['technology'], 'checkpoint'>;
/** Mundo parcial de un dueño en el corte, sin el checkpoint técnico de un solo heap. */
export type ParteMundo = Pick<World, Exclude<typeof CAMPOS_PARTE[number], 'technology'>> & {
  technology: TecnologiaSinCheckpoint;
  vistasV23?: VistasV23Corte;
};
/** Valores de la cabecera al abrir la época: la base contra la que `fundir` mide lo que añadió cada dueño. */
export type BaseReunion = Pick<World, typeof CAMPOS_BASE[number]>;

/** Técnica sin `checkpoint`: ese punto describe las personas de un solo heap y no se funde. */
export function sinCheckpointTecnologia(tech: World['technology'] | undefined): TecnologiaSinCheckpoint | undefined {
  if (!tech) return tech;
  const { checkpoint: _checkpoint, ...resto } = tech;
  return resto;
}

/** Selecciona lo que se reúne en el coordinador sin copiar los valores que serializará V8. */
export function parteCorteDeConVistas(mundo: World, incluirVistasV23: boolean): ParteMundo {
  const parte: ParteMundo = Object.fromEntries(CAMPOS_PARTE
    .filter(campo => Object.hasOwn(mundo, campo))
    .map(campo => [campo, mundo[campo]])) as Omit<ParteMundo, 'vistasV23'>;
  const tecnologia = sinCheckpointTecnologia(mundo.technology);
  if (tecnologia) parte.technology = tecnologia;
  if (incluirVistasV23) parte.vistasV23 = capturarVistasV23(mundo);
  return parte;
}

/** Variante de 1 argumento (compatible con `.map(parteCorteDe)`), siempre con vistas V23. */
export function parteCorteDe(mundo: World): ParteMundo {
  return parteCorteDeConVistas(mundo, true);
}

/** La base que usa el guardado se toma en el tick del corte: el F0 poda invitaciones y recordatorios. */
export function baseReunionDe(cabecera: World): BaseReunion {
  const base = Object.fromEntries(CAMPOS_BASE.map(campo => [campo, cabecera[campo]])) as BaseReunion;
  if (base.technology) base.technology = sinCheckpointTecnologia(base.technology)!;
  return base;
}

/** El mundo que recibe cada dueño al abrir la época (se serializa: no comparte nada con `mundo`). */
export function cabeceraDe(mundo: World): World {
  const { recetasLotesPerdidas: _recetasLotesPerdidas, perfilesRecetasLotes: _perfilesRecetasLotes, ...resto } = mundo;
  return {
    ...resto, tiles: [], people: [], animals: [], structures: [], chunks: {}, retiredChunks: [], legacy: [], retiredLegacy: [],
    events: [], history: [], chronicleJournal: undefined,
  };
}

const esObjeto = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v) && !ArrayBuffer.isView(v);
const idDe = (v: unknown): unknown => esObjeto(v) && 'id' in v ? v.id : undefined;

/** Lo que `lista` añade a `base`: por `id` si sus elementos lo tienen; si no, lo que sigue a la longitud de la base. */
export function nuevosDe(base: readonly unknown[], lista: readonly unknown[]): unknown[] {
  if (lista.length && idDe(lista[0]) !== undefined) {
    const vistos = new Set(base.map(idDe));
    return lista.filter(v => !vistos.has(idDe(v)));
  }
  return lista.slice(base.length);
}

/**
 * Funde el valor de un campo en varios dueños que partieron de `base`: los números suman sus diferencias con la base;
 * las listas, la base más lo nuevo de cada dueño (sin repetir un `id`); los objetos, clave a clave; lo demás (textos,
 * banderas) toma el valor del primer dueño que lo cambió.
 */
export function fundir(base: unknown, valores: readonly unknown[]): unknown {
  const presentes = valores.filter(v => v !== undefined);
  if (!presentes.length) return base;
  const muestra = base ?? presentes[0];
  if (typeof muestra === 'number') {
    const b = typeof base === 'number' ? base : 0;
    let suma = b;
    for (const v of presentes) if (typeof v === 'number') suma += v - b;
    return suma;
  }
  if (Array.isArray(muestra)) {
    const b = Array.isArray(base) ? base : [], salida = [...b], vistos = new Set(b.map(idDe));
    for (const v of presentes) if (Array.isArray(v)) for (const nuevo of nuevosDe(b, v)) {
      const id = idDe(nuevo);
      if (id !== undefined) { if (vistos.has(id)) continue; vistos.add(id); }
      salida.push(nuevo);
    }
    return salida;
  }
  if (esObjeto(muestra)) {
    const b = esObjeto(base) ? base : {}, salida: Record<string, unknown> = {};
    const claves = new Set(Object.keys(b));
    for (const v of presentes) if (esObjeto(v)) for (const k of Object.keys(v)) claves.add(k);
    for (const k of claves) salida[k] = fundir(b[k], presentes.map(v => esObjeto(v) ? v[k] : undefined));
    return salida;
  }
  return presentes.find(v => v !== base) ?? base;
}

/**
 * `fundir` para `technology`. Todo se acumula igual salvo el resumen del catálogo, que no es aditivo: el mapa de bits de
 * funciones tiene longitud fija (como lista sin ids perdería las palabras que cambie un dueño) y se une con OR; la
 * diversidad funcional es el cardinal de ese mapa (sumar diferencias contaría dos veces una función que hallen dos
 * dueños) y la generación máxima es el máximo, no la suma de sus aumentos.
 */
export function fundirTecnologia(base: unknown, valores: readonly unknown[]): unknown {
  const fundida = fundir(base, valores) as World['technology'] | undefined;
  type Catalogo = NonNullable<World['technology']['catalogue']>;
  const catalogos = [base, ...valores].map(t => (t as World['technology'] | undefined)?.catalogue).filter((c): c is Catalogo => c !== undefined);
  const catalogo = fundida?.catalogue;
  if (!catalogo || !valores.some(v => v !== undefined)) return fundida;
  const funciones = catalogo.functions.map((_, i) => catalogos.reduce((palabra, c) => (palabra | (c.functions[i] ?? 0)) >>> 0, 0));
  return { ...fundida, catalogue: { ...catalogo, functions: funciones, totals: { ...catalogo.totals,
    functionalDiversity: technologyFunctionCount(funciones), maxGeneration: Math.max(...catalogos.map(c => c.totals.maxGeneration)) } } };
}

type Tecnica = World['technology'] | TecnologiaSinCheckpoint;
type Receta = World['technology']['recipes'][number];

/** Quién escribió la técnica clásica en la época: el único dueño que avanzó los recibos y, por receta de la base, la
 * versión de su único autor. */
interface EscritorTecnico { recibos?: number; recetas: Map<string, Receta> }

/**
 * Los recibos (`process-N`), las recetas (`recipe-N`) y los productos (`product-N`) los numera cada dueño con su propio
 * contador sobre la base de la época, y una receta de la base cambiada en dos dueños tiene dos versiones: `fundir` se
 * quedaría con una sin decirlo. Si en una época escriben dos dueños en la misma serie o en la misma receta de la base, el
 * corte se rechaza en vez de salir corrupto. Con dueños, hoy la técnica clásica no corre (`act` sustituye a `personas`).
 */
function exigirTecnicaDeUnDueno(base: Tecnica | undefined, tecnicas: readonly (Tecnica | undefined)[]): EscritorTecnico {
  const escritor: EscritorTecnico = { recetas: new Map() };
  if (!base) return escritor;
  for (const contador of ['executionCounter', 'recipeCounter', 'itemCounter'] as const) {
    const duenos = tecnicas.flatMap((t, hilo) => t && t[contador] !== base[contador] ? [hilo] : []);
    if (duenos.length > 1) throw new Error(`Reunión técnica: los dueños ${duenos.join(', ')} avanzaron ${contador} en la misma época.`);
    if (contador === 'executionCounter') escritor.recibos = duenos[0];
  }
  const enBase = new Map<string, string>();
  for (const r of [...base.recipes, ...base.catalogue?.pending ?? []]) enBase.set(r.id, JSON.stringify(r));
  const cambiadas = (t: Tecnica): Map<string, Receta> => {
    const versiones = new Map<string, Receta>();
    const distinta = (r: Receta) => enBase.has(r.id) && enBase.get(r.id) !== JSON.stringify(r);
    for (const r of t.recipes) if (distinta(r)) versiones.set(r.id, r);
    // Una receta de la base archivada solo vuelve a pendientes si el dueño la cambió; la pendiente es la que vale.
    for (const r of t.catalogue?.pending ?? []) if (distinta(r) || !enBase.has(r.id) && Number(r.id.slice(7)) <= base.recipeCounter) versiones.set(r.id, r);
    return versiones;
  };
  const autor = new Map<string, number>();
  tecnicas.forEach((t, hilo) => {
    if (t) for (const [id, receta] of cambiadas(t)) {
      const otro = autor.get(id);
      if (otro !== undefined) throw new Error(`Reunión técnica: los dueños ${otro} y ${hilo} cambiaron ${id} en la misma época.`);
      autor.set(id, hilo);
      escritor.recetas.set(id, receta);
    }
  });
  return escritor;
}

/** Con un único escritor no hay nada que fundir: su ventana de recibos (con sus descartes y su diario) y su versión de
 * cada receta de la base que cambió son las del corte. `fundir` volvía a meter en la historia los recibos de la base que
 * el escritor ya había expulsado y dejaba en `recipes` la versión de la base junto a la nueva en `catalogue.pending`. */
function conEscritorUnico(t: World['technology'] | undefined, tecnicas: readonly (Tecnica | undefined)[],
  { recibos, recetas }: EscritorTecnico): World['technology'] | undefined {
  if (!t) return t;
  const salida = { ...t }, escritor = recibos === undefined ? undefined : tecnicas[recibos];
  if (escritor) {
    salida.history = structuredClone(escritor.history);
    salida.historyDropped = escritor.historyDropped;
    salida.executionCounter = escritor.executionCounter;
    if (escritor.journal) salida.journal = structuredClone(escritor.journal);
  }
  if (recetas.size) {
    const copias = new Map<string, Receta>();
    for (const [id, r] of recetas) copias.set(id, structuredClone(r));
    const version = (r: Receta) => copias.get(r.id) ?? r;
    salida.recipes = salida.recipes.map(version);
    if (salida.catalogue) salida.catalogue = { ...salida.catalogue, pending: salida.catalogue.pending.map(version) };
  }
  return salida;
}

/**
 * Arma el `World` de una instantánea. `coordinador` es el mundo del dueño 0 (que además lleva la crónica y el archivo),
 * `cabecera` la base de la que partieron todos y `partes` los mundos parciales de los demás dueños, ya deserializados.
 * `siguientes` son los contadores comunes. El coordinador vivo conserva sus objetos y el corte recibe copias.
 * Un coordinador deserializado exclusivamente para este corte ya es del receptor y sus arrays se pueden adoptar.
 */
export function reunir(coordinador: World, cabecera: BaseReunion, partes: readonly ParteMundo[], siguientes: Record<TipoId, number>,
  adoptarCoordinador = false, incluirVistasV23 = true): World {
  const todos = [coordinador, ...partes];
  const copia = <T>(v: T): T => adoptarCoordinador ? v : structuredClone(v);
  const mundo: World = { ...coordinador };
  if (coordinador.recetasLotesPerdidas) mundo.recetasLotesPerdidas = copia(coordinador.recetasLotesPerdidas);
  if (coordinador.perfilesRecetasLotes) mundo.perfilesRecetasLotes = copia(coordinador.perfilesRecetasLotes);
  mundo.tiles = adoptarCoordinador ? coordinador.tiles : coordinador.tiles.map(t => ({ ...t }) as Tile);
  mundo.people = copia(coordinador.people);
  mundo.animals = copia(coordinador.animals);
  mundo.structures = copia(coordinador.structures);
  // Los arrays de destino ya son del corte. Los objetos remotos se deserializaron para este corte.
  for (const parte of partes) {
    for (const tile of parte.tiles) mundo.tiles.push(tile);
    for (const persona of parte.people) mundo.people.push(persona);
    for (const animal of parte.animals) mundo.animals.push(animal);
    for (const estructura of parte.structures) mundo.structures.push(estructura);
  }
  mundo.chunks = Object.assign({}, ...todos.map(p => copia(p.chunks)));
  mundo.communities = copia(coordinador.communities);
  mundo.events = copia(coordinador.events);
  mundo.history = copia(coordinador.history);
  if (coordinador.chronicleJournal) mundo.chronicleJournal = copia(coordinador.chronicleJournal);
  const campos = mundo as unknown as Record<string, unknown>;
  for (const k of DEL_COORDINADOR) campos[k] = [...copia(coordinador[k]), ...partes.flatMap(p => p[k] as unknown[])];
  const tecnicas = todos.map(m => m.technology), escritor = exigirTecnicaDeUnDueno(cabecera.technology, tecnicas);
  for (const k of CAMPOS_FUNDIDOS) if (todos.some(m => m[k] !== undefined))
    campos[k] = (k === 'technology' ? fundirTecnologia : fundir)(copia(cabecera[k]), todos.map(m => m[k]));
  // El serial material viene del registro compartido: cada dueño conserva un máximo, no un delta de altas.
  mundo.blueprintCounter = todos.reduce((maximo, dueno) => Math.max(maximo, dueno.blueprintCounter), cabecera.blueprintCounter);
  // El punto de control técnico describe a las personas de un solo heap: el siguiente paso lo vuelve a capturar.
  if (mundo.technology) mundo.technology = { ...conEscritorUnico(mundo.technology, tecnicas, escritor)!, checkpoint: undefined };
  mundo.siguienteUid = siguientes.uid;
  mundo.communityCounter = Math.max(coordinador.communityCounter, siguientes.comunidad);
  mundo.structureCounter = Math.max(coordinador.structureCounter, siguientes.estructura);
  // Es otro objeto: lleva los parámetros y las capacidades del anfitrión del mundo del que sale.
  const params = boundParamsOf(coordinador);
  if (params) setParams(mundo, params);
  bindWorldContext(mundo, worldContext(coordinador));
  if (partes.length) completarLegadoDePlanos(mundo);
  if (incluirVistasV23) {
    vincularTecnicaDelCorte(mundo, coordinador);
    conservarVistasV23(mundo, [structuredClone(capturarVistasV23(coordinador)), ...partes.map(p => p.vistasV23)]);
  }
  return mundo;
}
