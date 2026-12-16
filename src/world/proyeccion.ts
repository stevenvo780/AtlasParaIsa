/**
 * Proyección pública del mundo en el tick de corte: personas, animales, teselas y química,
 * sin contextos de dueño, arenas ni estado privado.
 */
import { PROTOCOL_VERSION, type PersonDetail, type PersonView, type Tile, type Viewport, type WorldView } from '../shared/types.js';
import type { TechnologyState } from '../shared/technology.js';
import { publicGeologyKey, type ChemicalFormulaView, type ChemistrySummaryView } from '../shared/chemistry.js';
import { phaseAt, TICKS_PER_DAY, type Person, type World, type WorldContext } from './index.js';
import { bindWorldContext, projectTerrain, worldContext } from './spatial.js';
import { paramsOf, type WorldParams } from './params.js';
import { demographicTraits } from './demography.js';
import { escuchaDe } from './genetics.js';
import { constructionCost } from './inventions.js';
import { worldStatistics, tecnicaMundoDe, perfilActividad } from './statistics.js';
import { reaccionesObservadasDe, ubicarReaccion, ubicarReacciones, MAX_REACCIONES } from './materia/reaccion-observada.js';
import type { ReaccionObservada } from '../shared/reaccion-observada.js';
import { residentFastAccess, type ResidentFastAccess } from './soa/terreno.js';
import { projectTechnology } from './technology.js';
import { analyzeTechnologyOrganization } from './technology-organization.js';
import { whisperView } from './whispers.js';
import { ctxSi } from './motor/acceso.js';
import { leyesActivas } from './motor/leyes.js';
import { projectAnimal, type Animal } from './animals.js';
import type { CtxLey, CtxLeyMateria } from './motor/acceso.js';
import { Rol, lotesDeRoles } from './materia/tipos.js';
import { estadoObra } from './materia/piezas.js';
import { deserialize } from 'node:v8';
import { TipoIntento, type Intento } from './motor/contratos.js';
import type { Migrante } from './motor/contexto.js';

type PersonaV23 = Pick<PersonView, 'cuerpoVisto' | 'crianza' | 'tecnicaVista'>;
type AnimalV23 = Pick<ReturnType<typeof projectAnimal>, 'cuerpoVisto' | 'v23'>;
type TeselaV23 = Pick<Tile, 'mat' | 'T' | 'paved'>;
/** Campos de mundo que las leyes dejan en el corte público. */
export type MundoV23 = Pick<WorldView, 'lotes' | 'sustancias' | 'aire' | 'reaccionObservada' | 'reacciones' | 'regionesVivas'>;
/** Solo datos públicos, serializables y del tick del corte; nunca contextos/arenas del dueño. */
export interface VistasV23Corte {
  tick: number;
  personas: [string, PersonaV23][];
  animales: [string, AnimalV23][];
  teselas: [string, TeselaV23][];
  estructuras: [string, Pick<NonNullable<WorldView['structures']>[number], 'piezas' | 'water' | 'food' | 'faseObra' | 'cells'>][];
  mundo: MundoV23;
}
const vistasCorte = new WeakMap<World, VistasV23Corte>();

/** Campos públicos de una persona tras los ganchos `proyectar.persona`. */
export function proyectarPersonaV23(c: CtxLey, p: Person): PersonaV23 {
  const vista: PersonView = { id: p.id, name: p.name, role: p.role, x: p.x, y: p.y,
    color: p.color, action: p.action, reason: p.reason, energy: p.energy, hunger: p.hunger,
    fatigue: p.fatigue, need: p.need, recentMemory: p.recentMemory };
  for (const ley of leyesActivas(c.params.v23)) ley.proyectar?.persona?.(c, p, vista);
  return { cuerpoVisto: vista.cuerpoVisto, crianza: vista.crianza, tecnicaVista: vista.tecnicaVista };
}

/** Campos públicos de un animal tras los ganchos `proyectar.animal`. */
export function proyectarAnimalV23(c: CtxLey, a: Animal): AnimalV23 {
  const vista = projectAnimal(a, c.tick);
  for (const ley of leyesActivas(c.params.v23)) ley.proyectar?.animal?.(c, a, vista);
  return { cuerpoVisto: vista.cuerpoVisto, v23: vista.v23 };
}

/** Ubica sin escanear: la celda ya se registró al aplicar la reacción; aquí solo se convierte a coordenadas. */
export function enriquecerReaccion(c: CtxLey, obs: ReaccionObservada): ReaccionObservada {
  return ubicarReaccion(obs, c.terreno);
}
/** Igual que `enriquecerReaccion`, para toda la lista observada. */
export function enriquecerReacciones(c: CtxLey, lista: readonly ReaccionObservada[]): ReaccionObservada[] {
  return ubicarReacciones(lista, c.terreno);
}

/** Ganchos globales sobre una vista vacía y tipada; no calcula estadísticas ni proyecciones heredadas. */
export function proyectarMundoV23(c: CtxLey, estructuras: WorldView['structures'] = c.mundo.structures): WorldView {
  const world = c.mundo;
  const vista: WorldView = { version: PROTOCOL_VERSION, sequence: world.tick, tick: world.tick,
    day: Math.floor(world.tick / TICKS_PER_DAY) + 1, phase: phaseAt(world.tick), weather: world.weather,
    width: 0, height: 0, tiles: [], people: [], animals: [], places: [], events: [], memories: [], structures: estructuras };
  for (const ley of leyesActivas(c.params.v23)) ley.proyectar?.mundo?.(c, vista);
  if (vista.reaccionObservada) vista.reaccionObservada = enriquecerReaccion(c, vista.reaccionObservada);
  if (c.params.v23.materia) {
    const lista = reaccionesObservadasDe((c as CtxLeyMateria).materia);
    if (lista.length) vista.reacciones = enriquecerReacciones(c, lista);
    else if (vista.reaccionObservada) vista.reacciones = [vista.reaccionObservada];
  }
  if (c.params.v23.materia) {
    const cm = c as CtxLeyMateria;
    // Técnica proyecta Objetos y mundo proyecta fuegos. Cadáveres y piezas sueltas tienen roles propios.
    const instaladas = new Set(world.structures.flatMap(s => estadoObra(s)?.piezas.map(p => p.lote) ?? []));
    const lotes = vista.lotes ??= [], sustancias = vista.sustancias ??= [];
    const conocidas = new Set(sustancias.map(s => s.id));
    const roles = [Rol.Cadaver, Rol.Pieza] as const, bufers = [new Float64Array(32), new Float64Array(32)], cuentas = new Int32Array(2);
    for (const t of world.tiles) {
      const celda = c.terreno.celda(t.x, t.y);
      if (celda < 0 || c.terreno.duenoChunk[c.terreno.chunkDe(celda)] !== c.hilo) continue;
      // Una sola vuelta por la lista de lotes de la celda para ambos roles.
      lotesDeRoles(cm.materia, celda, roles, bufers, cuentas);
      for (let j = 0; j < roles.length; j++) {
        const rol = roles[j]!, n = cuentas[j]!;
        if (n > bufers[j]!.length) { bufers[j] = new Float64Array(n); cm.materia.lotes(celda, rol, bufers[j]!); }
        const refs = bufers[j]!;
        for (let i = 0; i < n; i++) {
          if (rol === Rol.Pieza && instaladas.has(refs[i]!)) continue;
          const v = cm.materia.vista(refs[i]!);
          if (!(v.masa > 0)) continue;
          lotes.push({ x: t.x, y: t.y, rol: rol === Rol.Cadaver ? 'cadaver' : 'pieza',
            forma: v.forma, principal: v.principal, masa: v.masa, T: v.T });
          if (v.principal && !conocidas.has(v.principal)) {
            const s = cm.quimica.sustancia(v.principal);
            sustancias.push({ id: s.id, clase: s.clase, atomos: [...s.atomos], enlaces: [...s.enlaces], masa: s.masa, prop: s.prop });
            conocidas.add(s.id);
          }
        }
      }
    }
  }
  return vista;
}

/** Captura durante una barrera que ya iba a reunir el mundo, nunca provoca una nueva reunión. */
export function capturarVistasV23(world: World): VistasV23Corte | undefined {
  const c = ctxSi(world);
  if (!c) return vistasCorte.get(world);
  const ganchos = leyesActivas(c.params.v23).flatMap(ley => ley.proyectar ? [ley.proyectar] : []);
  if (!ganchos.length) return undefined;
  const vista = proyectarMundoV23(c);
  const { lotes, sustancias, aire, reaccionObservada, reacciones } = vista;
  const personas = new Map(world.people.map(p => [p.id, p])), animales = new Map(world.animals.map(a => [a.id, a]));
  // F6 ya retiró del array a los migrantes; el corte los incorpora después de `reunir`.
  // La barrera permite leer sus lotes compartidos antes de F1, aunque el dueño de origen ya los haya cedido.
  const dueno = c as CtxLey & Partial<{ pendientes(): readonly Intento[] }>;
  const materia = (c as Partial<CtxLeyMateria>).materia;
  if (materia && dueno.pendientes) for (const i of dueno.pendientes()) {
    if (i.tipo !== TipoIntento.Migrante || !i.bytes) continue;
    const m = deserialize(i.bytes) as Migrante;
    for (const p of m.tipo === 'chunk' ? m.personas.map(p => p.persona) : m.persona ? [m.persona.persona] : [])
      if (p.cuerpo) personas.set(p.id, p);
    for (const a of m.tipo === 'chunk' ? m.animals : m.animal ? [m.animal.animal] : [])
      if (a.cuerpo) animales.set(a.id, a);
  }
  // El transporte ya serializa al terminar esta barrera: no duplica primero todo el corte remoto.
  // El coordinador separa sus referencias vivas en `reunir`, una sola vez.
  return { tick: world.tick,
    personas: ganchos.some(g => g.persona) ? [...personas.values()].map(p => [p.id, proyectarPersonaV23(c, p)]) : [],
    animales: ganchos.some(g => g.animal) ? [...animales.values()].map(a => [a.id, proyectarAnimalV23(c, a)]) : [],
    teselas: ganchos.some(g => g.tesela) ? world.tiles.map(t => {
      const v = projectTile(t);
      for (const gancho of ganchos) gancho.tesela?.(c, t, v);
      return [`${t.x},${t.y}`, { mat: v.mat, T: v.T, paved: v.paved }];
    }) : [], estructuras: (vista.structures ?? []).map(s => [s.id, { piezas: s.piezas, water: s.water, food: s.food, faseObra: s.faseObra, ...(s.cells && { cells: s.cells }) }]),
    mundo: { lotes, sustancias, aire, reaccionObservada, reacciones, regionesVivas: Object.keys(world.chunks).sort() },
  };
}

/** Reduce las vistas públicas de todos los dueños, preservando la observación más reciente. */
export function conservarVistasV23(world: World, partes: readonly (VistasV23Corte | undefined)[]): void {
  const vigentes = partes.filter((p): p is VistasV23Corte => p !== undefined && p.tick === world.tick);
  if (!vigentes.length) return;
  const sustancias = new Map(vigentes.flatMap(p => p.mundo.sustancias ?? []).map(s => [s.id, s]));
  const reaccionObservada = vigentes.flatMap(p => p.mundo.reaccionObservada ? [p.mundo.reaccionObservada] : [])
    .sort((a, b) => b.tick - a.tick)[0];
  const reaccionesMap = new Map<string, ReaccionObservada>();
  for (const r of vigentes.flatMap(p => p.mundo.reacciones ?? (p.mundo.reaccionObservada ? [p.mundo.reaccionObservada] : [])))
    reaccionesMap.set(`${r.tick}:${r.lote}:${r.a}:${r.b}`, r);
  const reacciones = [...reaccionesMap.values()].sort((a, b) => b.tick - a.tick).slice(0, MAX_REACCIONES);
  vistasCorte.set(world, { tick: world.tick,
    personas: vigentes.flatMap(p => p.personas), animales: vigentes.flatMap(p => p.animales),
    teselas: vigentes.flatMap(p => p.teselas), estructuras: vigentes.flatMap(p => p.estructuras),
    mundo: { lotes: vigentes.flatMap(p => p.mundo.lotes ?? []), sustancias: [...sustancias.values()],
      aire: Object.assign({}, ...vigentes.map(p => p.mundo.aire)), reaccionObservada,
      ...(reacciones.length ? { reacciones } : {}),
      regionesVivas: Object.keys(world.chunks).sort() },
  });
}

/** Reaplica solo campos públicos, sin enlazar un contexto mutable a una instantánea. */
export function aplicarVistasV23(world: World, vista: WorldView): void {
  const datos = vistasCorte.get(world);
  if (!datos || datos.tick !== world.tick) return;
  const personas = new Map(datos.personas), animales = new Map(datos.animales);
  const estructuras = new Map(datos.estructuras);
  for (const p of vista.people) Object.assign(p, structuredClone(personas.get(p.id) ?? {}));
  for (const a of vista.animals ?? []) Object.assign(a, structuredClone(animales.get(a.id) ?? {}));
  vista.structures = vista.structures?.map(s => ({ ...s, ...structuredClone(estructuras.get(s.id) ?? {}) }));
  Object.assign(vista, structuredClone(datos.mundo));
  const teselas = new Map(datos.teselas);
  for (const t of vista.tiles) Object.assign(t, structuredClone(teselas.get(`${t.x},${t.y}`) ?? {}));
}

/** Variante por lote para la emisión separada de teselas del servidor. */
export function teselasV23DelCorte(world: World): ReadonlyMap<string, TeselaV23> | undefined {
  const datos = vistasCorte.get(world);
  return datos?.tick === world.tick ? new Map(datos.teselas) : undefined;
}

const clamp = (n: number, max = 1): number => Math.max(0, Math.min(max, n));
/** Fracción de obra en [0, 1]. Con la ley de obra el trabajo ya es esa fracción: el coste de una pieza es uno y la vista no abre los lotes del dueño. */
export function progresoConstruccion(world: World, persona: Person): number {
  return clamp(paramsOf(world).v23.obra ? persona.work : persona.work / constructionCost(world, persona).work);
}

const distance = (a: { x: number; y: number }, b: { x: number; y: number }): number => Math.hypot(a.x - b.x, a.y - b.y);

/** Oficio visible: hasta dos acciones practicadas al menos tres veces. */
export function specialty(person: Person): string {
  const names: Record<string, string> = { explore: 'exploración', eat: 'recolección de alimento', forage: 'cosecha y provisión', drink: 'búsqueda de agua', hunt: 'caza', rest: 'recuperación', share: 'cuidado', gather: 'materiales', farm: 'cultivo', build: 'construcción', cooperate: 'cooperación' };
  const practiced = Object.entries(person.activity).filter(([, count]) => count >= 3).sort((a, b) => b[1] - a[1]).slice(0, 2);
  return practiced.length ? practiced.map(([action]) => names[action] ?? action).join(' · ') : 'Descubriendo sus aptitudes';
}

/** Explicit allow-list: no PRNG, habit internals, private provenance or session data cross the wire. */
const organizationViews = new WeakMap<World, { tick: number; executionCounter: number; checkpoint: TechnologyState['checkpoint']; value: NonNullable<WorldView['organization']> }>();
/** Windows of the projection, not of the world: the chronicle and the letter keep their own bounds. */
export const VIEW_EVENTS = 40, VIEW_MEMORIES = 100;
/** A snapshot is read by a screen: thousandths are the resolution it draws and the one the wire pays for.
 * An absent datum stays absent; rounding never invents a zero. */
const r3 = (n: number): number => Math.round(n * 1000) / 1000;
const viewNumber = <T extends number | undefined>(value: T): T => (typeof value === 'number' ? r3(value) : value) as T;
/** El empedrado pequeño viaja con tres cifras significativas y la calzada se dibuja a partir de 0,5. */
export function projectPaving(paved: number | undefined): number | undefined {
  if (typeof paved !== 'number' || paved === 0) return undefined;
  if (paved > 0 && paved < 0.001) return Number(paved.toPrecision(3));
  const rounded = r3(paved);
  return paved < 0.5 && rounded === 0.5 ? paved : rounded;
}
/** Las cantidades (existencias, huellas, fauna) no viajan cuando valen 0; el cliente las lee
 * con `?? 0`. Las magnitudes del terreno viajan siempre, porque ahí un cero es un dato. Se asignan
 * directamente (sin objetos ni spreads intermedios por tesela). */
export function projectTile(t: Tile, fast?: ResidentFastAccess): Tile {
  return projectTileFields(t, fast, { x: t.x, y: t.y } as Tile);
}

/** Las páginas de cinta ya llevan la posición en la cabecera de la página. */
export function projectTileWithoutPosition(t: Tile, fast?: ResidentFastAccess): Omit<Tile, 'x' | 'y'> {
  return projectTileFields(t, fast, {} as Omit<Tile, 'x' | 'y'>);
}

function projectTileFields<V extends Omit<Tile, 'x' | 'y'>>(t: Tile, fast: ResidentFastAccess | undefined, out: V): V {
  const cell = fast ? fast.cellOf(t) : -1;
  const paved = projectPaving(t.paved);
  if (cell >= 0 && fast) {
    const tc = fast.terrainArr[cell]!, bc = fast.biomeArr[cell]!, fc = fast.featureArr[cell]!;
    const mo = fast.moistureArr[cell]!, fo = fast.foodArr[cell]!, ve = fast.vegetationArr[cell]!;
    const gr = fast.growthArr[cell]!, fe = fast.fertilityArr[cell]!;
    out.terrain = (tc ? fast.TERRAIN_NAMES[tc - 1] : undefined) as Tile['terrain'];
    out.biome = (bc ? fast.BIOME_NAMES[bc - 1] : undefined) as Tile['biome'];
    out.elevation = viewNumber(t.elevation);
    out.moisture = (mo === mo ? r3(mo) : undefined) as number;
    out.food = (fo === fo ? r3(fo) : undefined) as number;
    out.vegetation = (ve === ve ? r3(ve) : undefined) as number;
    out.feature = (fc ? fast.FEATURE_NAMES[fc - 1] : undefined) as Tile['feature'];
    out.growth = gr === gr ? r3(gr) : undefined;
    out.fertility = fe === fe ? r3(fe) : undefined;
    out.species = t.species;
    const wo = fast.woodArr[cell]!; if (wo === wo && wo !== 0) out.wood = r3(wo);
    if (typeof t.stone === 'number' && t.stone !== 0) out.stone = r3(t.stone);
    if (typeof t.variety === 'number' && t.variety !== 0) out.variety = r3(t.variety);
    const cu = fast.cultivationArr[cell]!; if (cu === cu && cu !== 0) out.cultivation = r3(cu);
    const tr = fast.trafficArr[cell]!; if (tr === tr && tr !== 0) out.traffic = r3(tr);
    if (paved !== undefined) out.paved = paved;
    const dw = fast.drinkingWaterArr[cell]!; if (dw === dw && dw !== 0) out.drinkingWater = r3(dw);
    if (typeof t.fauna === 'number' && t.fauna !== 0) out.fauna = r3(t.fauna);
    const li = fast.lifeArr[cell]!; if (li === li && li !== 0) out.life = r3(li);
    return out;
  }
  out.terrain = t.terrain;
  out.biome = t.biome;
  out.elevation = viewNumber(t.elevation);
  out.moisture = viewNumber(t.moisture);
  out.food = viewNumber(t.food);
  out.vegetation = viewNumber(t.vegetation);
  out.feature = t.feature;
  out.growth = viewNumber(t.growth);
  out.fertility = viewNumber(t.fertility);
  out.species = t.species;
  if (typeof t.wood === 'number' && t.wood !== 0) out.wood = r3(t.wood);
  if (typeof t.stone === 'number' && t.stone !== 0) out.stone = r3(t.stone);
  if (typeof t.variety === 'number' && t.variety !== 0) out.variety = r3(t.variety);
  if (typeof t.cultivation === 'number' && t.cultivation !== 0) out.cultivation = r3(t.cultivation);
  if (typeof t.traffic === 'number' && t.traffic !== 0) out.traffic = r3(t.traffic);
  if (paved !== undefined) out.paved = paved;
  if (typeof t.drinkingWater === 'number' && t.drinkingWater !== 0) out.drinkingWater = r3(t.drinkingWater);
  if (typeof t.fauna === 'number' && t.fauna !== 0) out.fauna = r3(t.fauna);
  if (typeof t.life === 'number' && t.life !== 0) out.life = r3(t.life);
  return out;
}
/** Acciones de trabajo y de proyecto, fuera de la proyección para no crear un arreglo por persona. */
const WORKING_ACTIONS: ReadonlySet<string> = new Set(['gather', 'farm', 'build', 'hunt', 'invent', 'repair', 'research', 'craft', 'forage']);
const PROJECT_ACTIONS: ReadonlySet<string> = new Set(['research', 'craft']);
const SKILLED_ACTIONS: ReadonlySet<string> = new Set(['farm', 'hunt']);

/** Structural boundary for the chemistry worktree: only public summary fields cross the wire.
 * Internal ledgers/provenance remain private; every nested public value is detached. */
export function projectChemistry(world: World): ChemistrySummaryView {
  const state = (world.chemistry && typeof world.chemistry === 'object' ? world.chemistry : {}) as Partial<ChemistrySummaryView>;
  const formulas: ChemicalFormulaView[] = (Array.isArray(state.formulas) ? state.formulas : []).map(f => ({
    id: f.id, signature: f.signature, name: f.name, composition: { ...f.composition }, phase: f.phase,
    temperatureTier: f.temperatureTier, operator: f.operator, discoveredAt: f.discoveredAt,
    discovererId: f.discovererId, uses: f.uses, properties: { ...f.properties },
  }));
  const byOperator: ChemistrySummaryView['byOperator'] = { grind: 0, wash: 0, heat: 0, bind: 0 };
  let maxTemperatureTier: ChemistrySummaryView['maxTemperatureTier'] = 0;
  for (const f of formulas) {
    if (Object.hasOwn(byOperator, f.operator)) byOperator[f.operator]++;
    if (f.temperatureTier > maxTemperatureTier) maxTemperatureTier = f.temperatureTier;
  }
  if (state.byOperator) for (const op of ['grind', 'wash', 'heat', 'bind'] as const) byOperator[op] = state.byOperator[op] ?? byOperator[op];
  let lots = 0;
  for (const p of world.people) lots += p.compounds?.length ?? 0;
  for (const s of world.structures) lots += s.storedCompounds?.length ?? 0;
  return { formulas, totalFormulas: state.totalFormulas ?? formulas.length, totalLots: state.totalLots ?? lots,
    maxTemperatureTier: state.maxTemperatureTier ?? maxTemperatureTier, byOperator };
}

/** Vista de protocolo para la cámara: terreno, gente en cuadro y resúmenes públicos. */
export function projectWorld(world: World, viewport?: Viewport, context: WorldContext = worldContext(world),
  decorarPersona?: (persona: Person, vista: PersonView) => void): WorldView {
  bindWorldContext(world, context);
  const c = ctxSi(world);
  const ganchos = c ? leyesActivas(paramsOf(world).v23).flatMap(l => l.proyectar ? [l.proyectar] : []) : [];
  const animales = ganchos.some(l => l.animal) ? new Map<string, Animal>() : undefined;
  const loadChunk = context.loadChunk;
  // La proyección del terreno también puede encontrar fauna archivada en el almacén.
  const contextoTerreno = animales && loadChunk ? { ...context, loadChunk(key: string, tick: number, v23?: WorldParams['v23']) {
    const chunk = loadChunk.call(context, key, tick, v23);
    for (const a of chunk?.animals ?? []) animales.set(a.id, a);
    return chunk;
  } } : context;
  const projected = projectTerrain(world, viewport, contextoTerreno), v = projected.viewport;
  if (animales) {
    for (const chunk of world.retiredChunks) for (const a of chunk.animals ?? []) animales.set(a.id, a);
    for (const a of world.animals) animales.set(a.id, a);
  }
  let organization=organizationViews.get(world);
  if(!organization||organization.tick!==world.tick||organization.executionCounter!==world.technology.executionCounter||organization.checkpoint!==world.technology.checkpoint) {
    organization={tick:world.tick,executionCounter:world.technology.executionCounter,checkpoint:world.technology.checkpoint,value:analyzeTechnologyOrganization(world.technology,world.people,world.tick)};
    organizationViews.set(world,organization);
  }
  // La ley de longevidad del mundo, leída una vez por proyección: decide `lifeStage` de cada persona.
  const cuerpo = paramsOf(world).cuerpo;
  // `people` se recorta con la misma prueba de cámara que `projectTerrain` aplica a `tiles`,
  // con una celda de margen para que nadie parpadee al entrar en cuadro. El censo (`stats.census`)
  // sigue viendo toda la población.
  const visible = (p: { x: number; y: number }, margin: number): boolean =>
    p.x >= v.x - margin && p.y >= v.y - margin && p.x < v.x + v.width + margin && p.y < v.y + v.height + margin;
  const peopleInView = world.people.filter(p => visible(p, 1));
  const visibleIds = new Set(peopleInView.map(p => p.id));
  // Solo viajan los planos que referencia alguna estructura visible; el resto se pide a demanda.
  const referencedBlueprintIds = new Set(projected.structures.map(s => s.blueprintId).filter((id): id is string => typeof id === 'string'));
  const fastTiles = residentFastAccess(world.tiles);
  const vista: WorldView = {
    version: PROTOCOL_VERSION, sequence: world.tick, tick: world.tick, geologyKey: publicGeologyKey(world.seed), day: Math.floor(world.tick / TICKS_PER_DAY) + 1,
    phase: phaseAt(world.tick), weather: world.weather, width: v.width, height: v.height,
    originX: v.x, originY: v.y, infinite: true, activeChunks: Object.keys(world.chunks).length, discoveredChunks: world.discoveredChunks, settlementCount: world.settlementCount,
    tiles: projected.tiles.map(t => {
      const vista = projectTile(t, fastTiles);
      if (c) for (const l of ganchos) l.tesela?.(c, t, vista);
      return vista;
    }),
    people: peopleInView.map((p): PersonView => {
      const life = demographicTraits(p.genome, cuerpo);
      const vista: PersonView = { id: p.id, name: p.name, role: p.role, x: p.x, y: p.y, color: p.color, action: p.action, reason: p.reason, energy: p.energy, hunger: p.hunger, fatigue: p.fatigue, thirst: p.thirst, need: p.need, recentMemory: p.recentMemory, traits: { ...p.traits }, escucha: escuchaDe(p.genome), skills: { ...p.skills }, materials: { ...p.materials }, specialty: specialty(p), perfilActividad: perfilActividad(p), controlMode: p.controlMode, blueprintId:p.blueprintId??null,
      target: { x:p.target.x,y:p.target.y }, foodReserve:p.inventory, foodReserveCapacity:0.25, working: !!p.technology.waterPreparation || WORKING_ACTIONS.has(p.action) && distance(p,p.target)<0.5,
      workProgress: p.technology.waterPreparation ? clamp(((p.technology.items.find(item => item.id === p.technology.waterPreparation!.itemId)?.contents?.water ?? 0) - p.technology.waterPreparation.initialQuanta) / (p.technology.waterPreparation.targetQuanta - p.technology.waterPreparation.initialQuanta))
        : PROJECT_ACTIONS.has(p.action) ? (p.technology.project ? clamp(p.technology.project.progress/p.technology.project.requiredWork) : 0) : p.action === 'build' ? progresoConstruccion(world, p) : clamp(p.work / (p.action==='invent'?60:p.action==='repair'?30:SKILLED_ACTIONS.has(p.action)?Math.ceil(45*(1-(p.skills[p.action]??0)*0.25)):Math.ceil(18*(1-(p.skills[p.action]??0)*0.25)))),
      health:p.demography.health,vitality:p.demography.vitality,continuityProtected:p.role!=='neighbor',
      lifeStage: p.demography.age < life.maturityAge ? 'juvenile' : p.demography.age < life.senescenceStart ? 'adult' : 'senescent',
      genome: { generation: p.genome.generation, parents: [...p.genome.parents], learningRate: p.genome.learningRate, cooperation: p.genome.cooperation, mutations: p.genome.mutations }, age: world.tick - p.bornAt, communityId: p.communityId, culture: { ...p.culture },
      ...(p.compounds?.length ? { compounds: p.compounds.map(c => ({ ...c, composition: { ...c.composition }, properties: { ...c.properties } })) } : {}) };
      decorarPersona?.(p, vista);
      if (c) for (const l of ganchos) l.persona?.(c, p, vista);
      return vista;
    }),
    places: projected.places.map(p => ({ id: p.id, name: p.name, x: p.x, y: p.y, description: p.description, gatherings: p.gatherings })), events: world.events.slice(-VIEW_EVENTS).map(e => ({ id: e.id, tick: e.tick, kind: e.kind, actors: [...e.actors], ...(e.x === undefined ? {} : { x: e.x }), ...(e.y === undefined ? {} : { y: e.y }), text: e.text, cause: e.cause, source: e.source, ...(e.death === undefined ? {} : { death: { ...e.death, previous: [...e.death.previous] } }) })),
    memories: world.memories.slice(-VIEW_MEMORIES).map(m => ({ id: m.id, title: m.title, text: m.text, source: m.source, placeId: m.placeId })),
    animals: projected.animals, structures: projected.structures, blueprints: world.blueprints.filter(b=>referencedBlueprintIds.has(b.id)).map(b=>({id:b.id,name:b.name,components:[...b.components],generation:b.generation,parents:[...b.parents],inventorId:b.inventorId,tick:b.tick,uses:b.uses,usefulness:b.usefulness,cost:{wood:b.cost.wood,stone:b.cost.stone,work:b.cost.work}})),
    stats: worldStatistics(world), communities: world.communities.map(c => ({ id: c.id, name: c.name, x: c.x, y: c.y, color: c.color, members: c.members.filter(id=>visibleIds.has(id)), memberCount: c.members.length, culture: { ...c.culture }, formedAt: c.formedAt, cooperation: c.cooperation, disputes: c.disputes })),
    technology: projectTechnology(world, peopleInView), organization: (({ resources: _resources, ...summary }) => structuredClone(summary))(organization.value),
    ...(world.chemistry ? { chemistry: projectChemistry(world) } : {}),
    // V24: los Mensajes Divinos son públicos para quien observa (copias, nunca el estado vivo).
    ...(world.whispers?.length ? { whispers: world.whispers.map(whisperView) } : {}),
    demography: {deaths:world.demographyDynamics.deaths,causes:{...world.demographyDynamics.causes},recent:world.legacy.slice(0,32).map(p=>({id:p.id,name:p.name,generation:p.generation,parents:[...p.parents],bornAt:p.bornAt,diedAt:p.diedAt,cause:p.cause}))},
  };
  if (c && animales) for (const a of projected.animals) {
    const origen = animales.get(a.id);
    if (origen) for (const l of ganchos) l.animal?.(c, origen, a);
  }
  if (c) for (const l of ganchos) l.mundo?.(c, vista);
  const tecnicaMundo = tecnicaMundoDe(world);
  if (tecnicaMundo) vista.tecnicaMundo = tecnicaMundo;
  if (c && vista.reaccionObservada) vista.reaccionObservada = enriquecerReaccion(c, vista.reaccionObservada);
  if (c && paramsOf(world).v23.materia && !vista.reacciones) {
    const lista = reaccionesObservadasDe((c as CtxLeyMateria).materia);
    if (lista.length) vista.reacciones = enriquecerReacciones(c, lista);
    else if (vista.reaccionObservada) vista.reacciones = [vista.reaccionObservada];
  }
  if (!c) aplicarVistasV23(world, vista);
  return vista;
}

/** Biografía de un habitante, a petición y de sólo lectura.
 * Una identidad que ya no vive devuelve `undefined`: ausente, no vacía. */
export function personDetail(world: World, id: string): PersonDetail | undefined {
  if (typeof id !== 'string' || id.length > 50) return undefined;
  const person = world.people.find(p => p.id === id);
  if (!person) return undefined;
  return { id: person.id,
    experiences: person.experiences.map(e => ({ tick: e.tick, text: e.text, causeId: e.causeId })),
    trust: Object.entries(person.bonds).map(([other, value]) => ({ id: other, value: viewNumber(value) })),
    recipeIds: [...person.technology.knownRecipes] };
}
