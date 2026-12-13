/**
 * Partir y reunir el mundo entre dueños (carril m4a; ARQ-motor §3.7). `cabeceraDe` es lo que cada dueño recibe al
 * abrir una época: el mundo sin su contenido espacial (que le llega chunk a chunk como `Migrante`) y sin lo que solo
 * lleva el coordinador (crónica, historia, archivo). `reunir` arma, en una barrera, un `World` de arrays normales con
 * la parte de cada dueño, para `Instantanea`.
 *
 * Cómo se reparte lo que no es espacial (decisión de m4a):
 *  - Contadores y acumulados (`totals`, las dinámicas, `technology`, `chemistry`…): cada dueño parte de la copia de la
 *    cabecera y suma lo suyo; al reunir, el valor es base + Σ (dueño − base), campo a campo (`fundir`).
 *  - Listas con identidad (`memories`, `blueprints`, `places`, `whispers`…): base más lo nuevo de cada dueño.
 *  - Crónica, historia, legado y chunks archivados: los lleva el coordinador (los sucesos le llegan cada tick); los
 *    demás dueños empiezan con ellos vacíos y lo que añadan se suma al reunir.
 *  - Ids: los da el contador común (`Contadores`), y `reunir` deja en el mundo el siguiente de cada uno.
 */
import type { TechnologyExecution, TechnologyRecipe } from '../../shared/technology.js';
import type { Tile } from '../../shared/types.js';
import type { World } from '../mundo/tipos.js';
import { boundParamsOf, setParams } from '../params.js';
import { bindWorldContext, worldContext } from '../spatial.js';
import type { TipoId } from './contadores.js';
import { capturarVistasV23, conservarVistasV23, type VistasV23Corte } from '../proyeccion.js';
import { vincularTecnicaDelCorte } from '../statistics.js';
import { technologyFunctionCode, technologyFunctionCount } from '../technology-catalogue.js';

/** Campos que cada dueño acumula sobre la copia de la cabecera. */
const ADITIVOS = ['totals', 'demographyDynamics', 'animalDynamics', 'inventionDynamics', 'technology', 'chemistry',
  'settlementCount', 'discoveredChunks', 'birthCounter', 'animalCounter', 'blueprintCounter'] as const satisfies readonly (keyof World)[];
/** Listas que todos los dueños reciben enteras y a las que cada uno puede añadir. */
const UNIDAS = ['memories', 'blueprints', 'places', 'whispers', 'invitations', 'reminders'] as const satisfies readonly (keyof World)[];
/** Listas que solo lleva el coordinador: los demás empiezan vacíos. */
const DEL_COORDINADOR = ['legacy', 'retiredLegacy', 'retiredChunks'] as const satisfies readonly (keyof World)[];

const CAMPOS_BASE = [...UNIDAS, ...ADITIVOS] as const;
const CAMPOS_PARTE = ['tick', 'tiles', 'people', 'animals', 'structures', 'chunks', ...ADITIVOS, ...UNIDAS, ...DEL_COORDINADOR] as const;
type TecnologiaSinCheckpoint = Omit<World['technology'], 'checkpoint'>;
export type ParteMundo = Pick<World, Exclude<typeof CAMPOS_PARTE[number], 'technology'>> & {
  technology: TecnologiaSinCheckpoint;
  vistasV23?: VistasV23Corte;
};
export type BaseReunion = Pick<World, typeof CAMPOS_BASE[number]>;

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
/** La técnica que acuñó un dueño durante la época y los objetos suyos del corte (personas y obras, ya propios del corte). */
interface FuenteTecnica { tecnica: Tecnica | undefined; objetos: object[] }

const serial = (id: unknown, prefijo: string): number => typeof id === 'string' && id.startsWith(prefijo) ? Number(id.slice(prefijo.length)) : NaN;

/** Reescribe en el sitio cada texto que sea un id de `mapa`, también como clave de un registro (`competence`). */
function reescribirIds(valor: unknown, mapa: ReadonlyMap<string, string>): unknown {
  if (typeof valor === 'string') return mapa.get(valor) ?? valor;
  if (!valor || typeof valor !== 'object' || ArrayBuffer.isView(valor)) return valor;
  if (Array.isArray(valor)) {
    for (let i = 0; i < valor.length; i++) valor[i] = reescribirIds(valor[i], mapa);
    return valor;
  }
  const o = valor as Record<string, unknown>, claves = Object.keys(o);
  if (!claves.some(k => mapa.has(k))) {
    for (const k of claves) o[k] = reescribirIds(o[k], mapa);
    return o;
  }
  // Con claves renumeradas se reconstruye entero: un id nuevo puede coincidir con otro aún sin renumerar.
  const entradas = claves.map(k => [mapa.get(k) ?? k, reescribirIds(o[k], mapa)] as const);
  for (const k of claves) delete o[k];
  for (const [k, v] of entradas) o[k] = v;
  return o;
}

/**
 * Los recibos (`process-N`), las recetas (`recipe-N`) y los productos (`product-N`) los numera cada dueño con su propio
 * contador sobre la base de la época, así que dos dueños que acuñan en la misma época repiten números y `fundir` se
 * quedaba con uno. Cuando una serie la acuñaron dos o más, se renumera en un orden común —recibos y recetas por (tick,
 * dueño, número local), el orden que exige el diario; productos por dueño— y se reescriben sus referencias en la técnica
 * nueva y en las personas y obras de ese dueño. Dos recetas del mismo programa quedan en una, con sus estadísticas
 * sumadas. Supone que un id nuevo en un dueño lo acuñó ese dueño (una persona que cambia de dueño a mitad de época
 * llevaría ids ajenos sin traducir). Con dueños, hoy la técnica clásica no corre (`act` sustituye a `personas`).
 */
function renumerarTecnica(t: World['technology'], base: Tecnica | undefined, fuentes: readonly FuenteTecnica[]): World['technology'] {
  if (!base) return t;
  const mapas = fuentes.map(() => new Map<string, string>());
  const acunados = (contador: 'executionCounter' | 'recipeCounter' | 'itemCounter') =>
    fuentes.map(f => Math.max(0, (f.tecnica?.[contador] ?? base[contador]) - base[contador]));
  const nuevos = <T extends { id: string; tick: number }>(prefijo: string, contador: number, listas: (f: Tecnica) => readonly T[][]) => {
    const porFuente = fuentes.map(f => {
      const vistos = new Map<string, T>();
      if (f.tecnica) for (const lista of listas(f.tecnica)) for (const x of lista) if (serial(x.id, prefijo) > contador && !vistos.has(x.id)) vistos.set(x.id, x);
      return [...vistos.values()];
    });
    return porFuente.flatMap((lista, k) => lista.map(x => ({ x, k })))
      .sort((a, b) => a.x.tick - b.x.tick || a.k - b.k || serial(a.x.id, prefijo) - serial(b.x.id, prefijo));
  };
  const variosAcunaron = (n: number[]) => n.filter(x => x > 0).length > 1;
  const suma = (n: number[]) => n.reduce((a, x) => a + x, 0);

  const recibos = acunados('executionCounter'), recetas = acunados('recipeCounter'), productos = acunados('itemCounter');
  const recibosNuevos = nuevos<TechnologyExecution>('process-', base.executionCounter, f => [f.journal?.pending ?? [], f.history]);
  const recetasVistas = nuevos<TechnologyRecipe>('recipe-', base.recipeCounter, f => [f.catalogue?.pending ?? [], f.recipes]);
  // Los recibos que un dueño sin diario ya sacó de su ventana se dan por anteriores a todos los conocidos.
  const primerRecibo = base.executionCounter + suma(recibos) - recibosNuevos.length;
  if (variosAcunaron(recibos)) recibosNuevos.forEach(({ x, k }, i) => mapas[k]!.set(x.id, `process-${primerRecibo + i + 1}`));
  if (variosAcunaron(recetas)) {
    if (recetasVistas.length !== suma(recetas)) throw new Error(`Reunión: se acuñaron ${suma(recetas)} recetas y solo se ven ${recetasVistas.length}.`);
    const porFirma = new Map<string, string>();
    for (const { x, k } of recetasVistas) {
      const id = porFirma.get(x.signature) ?? `recipe-${base.recipeCounter + porFirma.size + 1}`;
      porFirma.set(x.signature, id);
      mapas[k]!.set(x.id, id);
    }
  }
  if (variosAcunaron(productos)) {
    let desde = base.itemCounter;
    productos.forEach((n, k) => {
      for (let i = 1; i <= n; i++) mapas[k]!.set(`product-${base.itemCounter + i}`, `product-${desde + i}`);
      desde += n;
    });
  }
  if (mapas.every(m => m.size === 0)) return t;

  // Con algún id renumerado se rehace toda la técnica nueva, porque cualquier recibo o receta puede citarlo. Se copia antes
  // de reescribirla: la del coordinador sigue viva en su dueño.
  fuentes.forEach((f, k) => { for (const o of f.objetos) reescribirIds(o, mapas[k]!); });
  const salida = { ...t };
  if (recibosNuevos.length) {
    const todos = recibosNuevos.map(({ x, k }) => reescribirIds(structuredClone(x), mapas[k]!) as TechnologyExecution);
    salida.executionCounter = base.executionCounter + suma(recibos);
    // La ventana queda en el tramo contiguo final: si faltan recibos, los de la base ya no la continúan.
    const conocidos = [...structuredClone(base.history), ...todos];
    let desde = conocidos.length - 1;
    while (desde > 0 && serial(conocidos[desde - 1]!.id, 'process-') === serial(conocidos[desde]!.id, 'process-') - 1) desde--;
    salida.history = conocidos.slice(Math.max(desde, conocidos.length - Math.max(1, t.budgets.maxHistory)));
    salida.historyDropped = salida.executionCounter - salida.history.length;
    if (t.journal && base.journal) salida.journal = { ...t.journal, committedThrough: base.journal.committedThrough,
      pending: [...structuredClone(base.journal.pending), ...todos.filter(x => serial(x.id, 'process-') > base.journal!.committedThrough)] };
  }
  if (recetasVistas.length) {
    const porId = new Map<string, TechnologyRecipe>(), residentes = new Set<string>(), nuevas: TechnologyRecipe[] = [];
    fuentes.forEach((f, k) => { for (const r of f.tecnica?.recipes ?? []) residentes.add(mapas[k]!.get(r.id) ?? r.id); });
    const funciones = new Set((base.catalogue ? [] : base.recipes).map(r => technologyFunctionCode(r.capacities)));
    const conFuncion = (codigo: number) => funciones.has(codigo)
      || !!base.catalogue && (base.catalogue.functions[codigo >>> 5]! & (1 << (codigo & 31))) !== 0;
    for (const { x, k } of recetasVistas) {
      const id = mapas[k]!.get(x.id) ?? x.id, previa = porId.get(id);
      if (previa) {
        previa.manufactured += x.manufactured; previa.uses += x.uses; previa.utility += x.utility;
        continue;
      }
      const receta = reescribirIds(structuredClone(x), mapas[k]!) as TechnologyRecipe;
      const codigo = technologyFunctionCode(receta.capacities);
      receta.novelty = conFuncion(codigo) ? 'program' : 'both';
      funciones.add(codigo);
      porId.set(id, receta);
      nuevas.push(receta);
    }
    const deBase = (lista: readonly TechnologyRecipe[]) => lista.filter(r => serial(r.id, 'recipe-') <= base.recipeCounter);
    salida.recipeCounter = base.recipeCounter + nuevas.length;
    salida.recipes = [...deBase(t.recipes), ...(t.catalogue ? nuevas.filter(r => residentes.has(r.id)) : nuevas)];
    if (t.catalogue) salida.catalogue = { ...t.catalogue, pending: [...deBase(t.catalogue.pending), ...nuevas],
      totals: { ...t.catalogue.totals, recipes: salida.recipeCounter } };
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
  // Personas y obras de cada dueño en el corte (el coordinador primero): la técnica que acuñó cada uno se renumera en ellas.
  const fuentes: FuenteTecnica[] = [{ tecnica: coordinador.technology, objetos: [...mundo.people, ...mundo.structures] }];
  for (const parte of partes) {
    for (const tile of parte.tiles) mundo.tiles.push(tile);
    for (const persona of parte.people) mundo.people.push(persona);
    for (const animal of parte.animals) mundo.animals.push(animal);
    for (const estructura of parte.structures) mundo.structures.push(estructura);
    fuentes.push({ tecnica: parte.technology, objetos: [...parte.people, ...parte.structures] });
  }
  mundo.chunks = Object.assign({}, ...todos.map(p => copia(p.chunks)));
  mundo.communities = copia(coordinador.communities);
  mundo.events = copia(coordinador.events);
  mundo.history = copia(coordinador.history);
  if (coordinador.chronicleJournal) mundo.chronicleJournal = copia(coordinador.chronicleJournal);
  const campos = mundo as unknown as Record<string, unknown>;
  for (const k of DEL_COORDINADOR) campos[k] = [...copia(coordinador[k]), ...partes.flatMap(p => p[k] as unknown[])];
  for (const k of CAMPOS_BASE) if (todos.some(m => m[k] !== undefined))
    campos[k] = (k === 'technology' ? fundirTecnologia : fundir)(copia(cabecera[k]), todos.map(m => m[k]));
  // El punto de control técnico describe a las personas de un solo heap: el siguiente paso lo vuelve a capturar.
  if (mundo.technology) mundo.technology = renumerarTecnica({ ...mundo.technology, checkpoint: undefined }, cabecera.technology, fuentes);
  mundo.siguienteUid = siguientes.uid;
  mundo.communityCounter = Math.max(coordinador.communityCounter, siguientes.comunidad);
  mundo.structureCounter = Math.max(coordinador.structureCounter, siguientes.estructura);
  // Es otro objeto: lleva los parámetros y las capacidades del anfitrión del mundo del que sale.
  const params = boundParamsOf(coordinador);
  if (params) setParams(mundo, params);
  bindWorldContext(mundo, worldContext(coordinador));
  if (incluirVistasV23) {
    vincularTecnicaDelCorte(mundo, coordinador);
    conservarVistasV23(mundo, [structuredClone(capturarVistasV23(coordinador)), ...partes.map(p => p.vistasV23)]);
  }
  return mundo;
}
