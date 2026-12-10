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

function sinAusentes<T extends object>(registro: T): T {
  for (const clave of Object.keys(registro) as (keyof T)[]) {
    if (registro[clave] === undefined) delete registro[clave];
  }
  return registro;
}

// El contrato congelado de bloques y deltas usa WorldView también para las vistas reducidas.
function enContrato(vista: VistaCinta): WorldView & VistaCinta {
  return sinAusentes(vista) as WorldView & VistaCinta;
}

// Ancho de banda en centésimas, según los cambios significativos de la cinta anterior.
const BANDAS = { cultivation: 4, traffic: 5, food: 12, drinkingWater: 12, vegetation: 12, moisture: 15, growth: 12, fertility: 12 } as const;
const camposBandeados = Object.keys(BANDAS) as (keyof typeof BANDAS)[];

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

function estadoPersona({ id, x, y, name, role, color, action, communityId, lifeStage, craftFocus, craftTint }: PersonView) {
  return sinAusentes({ id, x, y, name, role, color, action, craftFocus, craftTint,
    ...(communityId === undefined ? {} : { communityId }), ...(lifeStage === undefined ? {} : { lifeStage }) });
}

function resumenTecnicaL1(persona: PersonView): PersonView['tecnicaVista'] {
  const t = persona.tecnicaVista; if (!t) return undefined;
  return { recetas: t.recetas.map(r => ({ id: r.id, generacion: r.generacion, usada: r.usada, padres: [...r.padres] })),
    omitidas: t.omitidas,
    proceso: t.proceso ? { tipo: t.proceso.tipo, receta: t.proceso.receta, paso: t.proceso.paso, total: t.proceso.total, desde: t.proceso.desde, pasos: [] } : null,
    intentos: t.intentos };
}
function personaSinTelemetria(persona: PersonView) {
  const { reason, need, recentMemory, specialty, controlMode, blueprintId, working, target, craftTint, craftFocus } = persona;
  const tecnicaVista = resumenTecnicaL1(persona);
  return sinAusentes({ ...estadoPersona(persona), reason, need, recentMemory, specialty,
    controlMode, blueprintId, working, target, craftTint, craftFocus, ...(tecnicaVista ? { tecnicaVista } : {}) });
}

function animalSinTelemetria({ id, species, x, y, action, reason, generation, parents, genes, morphology }: AnimalView) {
  return sinAusentes({ id, species, x, y, action, reason, generation, parents, genes, morphology });
}

function terreno({ x, y, terrain, biome }: Tile) {
  return biome === undefined ? { x, y, terrain } : { x, y, terrain, biome };
}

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
