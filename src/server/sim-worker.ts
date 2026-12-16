/**
 * Hilo `carta-sim`: proyecta el espejo público, lo publica al hilo principal por páginas
 * transferibles y graba la cinta (`GrabadorCinta`) con anillo, créditos y Atomics.
 */
import { aplicarVistasV23, enriquecerReaccion, enriquecerReacciones, teselasV23DelCorte, progresoConstruccion, projectChemistry, projectPaving } from '../world/proyeccion.js';
import { reaccionesObservadasDe } from '../world/materia/reaccion-observada.js';
import { tecnicaMundoDe } from '../world/statistics.js';
import { publicGeologyKey } from '../shared/chemistry.js';
import { PROTOCOL_VERSION, type PersonView, type Tile, type Viewport, type WorldView } from '../shared/types.js';
import type { TechnologyState } from '../shared/technology.js';
import { phaseAt, TICKS_PER_DAY, type Person, type World, type WorldContext } from '../world/index.js';
import { bindWorldContext, projectTerrain, worldContext } from '../world/spatial.js';
import { paramsOf } from '../world/params.js';
import { demographicTraits } from '../world/demography.js';
import { escuchaDe } from '../world/genetics.js';
import { perfilActividad, worldStatistics } from '../world/statistics.js';
import { residentFastAccess, type ResidentFastAccess } from '../world/soa/terreno.js';
import { projectTechnology } from '../world/technology.js';
import { analyzeTechnologyOrganization } from '../world/technology-organization.js';
import { projectCraft } from '../world/projection.js';
import { encodeChunkMinimapCells } from './worldmap-service.js';
import { parseWhisperRequest, whisperView } from '../world/whispers.js';
import type { DivineWhisperRequest } from '../shared/worldmap.js';
import { ctxSi } from '../world/motor/acceso.js';
import { leyesActivas } from '../world/motor/leyes.js';

const clamp = (n: number, max = 1): number => Math.max(0, Math.min(max, n));
const distance = (a: { x: number; y: number }, b: { x: number; y: number }): number => Math.hypot(a.x - b.x, a.y - b.y);

/** Revoca antes de soltar el SAB; ambos hilos dejan de retener sesiones caducadas. */
export function podarSesiones(sesiones: Map<string, { expires: number; flag: Int32Array }>,
  validas?: Set<string>, ahora = Date.now()): void {
  for (const [id, sesion] of sesiones) if (sesion.expires <= ahora) {
    Atomics.store(sesion.flag, 0, 0);
    sesiones.delete(id);
    validas?.delete(id);
  }
}

function specialty(person: Person): string {
  const names: Record<string, string> = { explore: 'exploración', eat: 'recolección de alimento', forage: 'cosecha y provisión', drink: 'búsqueda de agua', hunt: 'caza', rest: 'recuperación', share: 'cuidado', gather: 'materiales', farm: 'cultivo', build: 'construcción', cooperate: 'cooperación' };
  const practiced = Object.entries(person.activity).filter(([, count]) => count >= 3).sort((a, b) => b[1] - a[1]).slice(0, 2);
  return practiced.length ? practiced.map(([action]) => names[action] ?? action).join(' · ') : 'Descubriendo sus aptitudes';
}

/** Lista blanca: ni el PRNG, ni los hábitos internos, ni la procedencia privada ni la sesión cruzan el cable. */
const organizationViews = new WeakMap<World, { tick: number; executionCounter: number; checkpoint: TechnologyState['checkpoint']; value: NonNullable<WorldView['organization']> }>();
/** Ventanas de la proyección, no del mundo: la crónica y la carta conservan sus propios límites. */
export const VIEW_EVENTS = 40, VIEW_MEMORIES = 100;
/** Una instantánea la lee una pantalla: las milésimas son la resolución que dibuja y la que paga el cable.
 * Un dato ausente sigue ausente; redondear nunca inventa un cero. */
const r3 = (n: number): number => Math.round(n * 1000) / 1000;
const viewNumber = <T extends number | undefined>(value: T): T => (typeof value === 'number' ? r3(value) : value) as T;
const nonZero = (n: number | undefined): number | undefined => typeof n === 'number' && n !== 0 ? r3(n) : undefined;
/** Proyección atada al SoA: magnitudes del terreno desde los arreglos compartidos; lo que vive en el objeto ya viene proyectado. */
function projectSoaTile(fast: ResidentFastAccess, cell: number, x: number, y: number, elevation: number | undefined, species: Tile['species'],
  stone: number | undefined, variety: number | undefined, paved: number | undefined, fauna: number | undefined): Tile {
  const tc = fast.terrainArr[cell]!, bc = fast.biomeArr[cell]!, fc = fast.featureArr[cell]!;
  const mo = fast.moistureArr[cell]!, fo = fast.foodArr[cell]!, ve = fast.vegetationArr[cell]!;
  const gr = fast.growthArr[cell]!, fe = fast.fertilityArr[cell]!;
  const out: Tile = {
    x, y,
    terrain: (tc ? fast.TERRAIN_NAMES[tc - 1] : undefined) as Tile['terrain'],
    biome: (bc ? fast.BIOME_NAMES[bc - 1] : undefined) as Tile['biome'],
    elevation,
    moisture: (mo === mo ? r3(mo) : undefined) as number,
    food: (fo === fo ? r3(fo) : undefined) as number,
    vegetation: (ve === ve ? r3(ve) : undefined) as number,
    feature: (fc ? fast.FEATURE_NAMES[fc - 1] : undefined) as Tile['feature'],
    growth: gr === gr ? r3(gr) : undefined,
    fertility: fe === fe ? r3(fe) : undefined,
    species,
  };
  const wo = fast.woodArr[cell]!; if (wo === wo && wo !== 0) out.wood = r3(wo);
  if (stone !== undefined) out.stone = stone;
  if (variety !== undefined) out.variety = variety;
  const cu = fast.cultivationArr[cell]!; if (cu === cu && cu !== 0) out.cultivation = r3(cu);
  const tr = fast.trafficArr[cell]!; if (tr === tr && tr !== 0) out.traffic = r3(tr);
  if (paved !== undefined) out.paved = paved;
  const dw = fast.drinkingWaterArr[cell]!; if (dw === dw && dw !== 0) out.drinkingWater = r3(dw);
  if (fauna !== undefined) out.fauna = fauna;
  const li = fast.lifeArr[cell]!; if (li === li && li !== 0) out.life = r3(li);
  return out;
}
const same = (value: number, projected: number | undefined): boolean => value === value ? r3(value) === projected : projected === undefined;
const optional = (value: number, projected: number | undefined): boolean => value === value && value !== 0 ? r3(value) === projected : projected === undefined;
/** Verdadero si los campos del arreglo compartido de `cell` siguen proyectando exactamente lo que tiene `previous`. */
function soaFieldsEqual(previous: Tile, fast: ResidentFastAccess, cell: number): boolean {
  const tc = fast.terrainArr[cell]!, bc = fast.biomeArr[cell]!, fc = fast.featureArr[cell]!;
  if ((tc ? fast.TERRAIN_NAMES[tc - 1] : undefined) !== previous.terrain || (bc ? fast.BIOME_NAMES[bc - 1] : undefined) !== previous.biome
    || (fc ? fast.FEATURE_NAMES[fc - 1] : undefined) !== previous.feature) return false;
  return same(fast.moistureArr[cell]!, previous.moisture) && same(fast.foodArr[cell]!, previous.food)
    && same(fast.vegetationArr[cell]!, previous.vegetation) && same(fast.growthArr[cell]!, previous.growth)
    && same(fast.fertilityArr[cell]!, previous.fertility) && optional(fast.woodArr[cell]!, previous.wood)
    && optional(fast.cultivationArr[cell]!, previous.cultivation) && optional(fast.trafficArr[cell]!, previous.traffic)
    && optional(fast.drinkingWaterArr[cell]!, previous.drinkingWater) && optional(fast.lifeArr[cell]!, previous.life);
}
/** Mismo objeto de tesela, misma revisión, ranura SoA sellada por una escritura paralela: solo pueden
 * diferir los campos del arreglo compartido; se releen y los del objeto salen de la proyección anterior (sin lecturas del Proxy). */
function refreshSoaTile(previous: Tile, fast: ResidentFastAccess, cell: number): Tile {
  return projectSoaTile(fast, cell, previous.x, previous.y, previous.elevation, previous.species, previous.stone, previous.variety, previous.paved, previous.fauna);
}
/** Las cantidades (existencias, huellas, fauna) no viajan cuando valen 0; el cliente las lee
 * con `?? 0`. Las magnitudes del terreno viajan siempre, porque ahí un cero es un dato. Se asignan
 * directamente (sin objetos ni spreads intermedios por tesela). */
export function projectMirrorTile(t: ReturnType<typeof projectTerrain>['tiles'][number], fast?: ResidentFastAccess): Tile {
  const cell = fast ? fast.cellOf(t as Tile) : -1;
  const paved = projectPaving(t.paved);
  if (cell >= 0 && fast) return projectSoaTile(fast, cell, t.x, t.y, viewNumber(t.elevation), t.species,
    nonZero(t.stone), nonZero(t.variety), paved, nonZero(t.fauna));
  const out: Tile = { x: t.x, y: t.y, terrain: t.terrain, biome: t.biome, elevation: viewNumber(t.elevation), moisture: viewNumber(t.moisture), food: viewNumber(t.food), vegetation: viewNumber(t.vegetation), feature: t.feature, growth: viewNumber(t.growth), fertility: viewNumber(t.fertility), species: t.species };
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
const q2 = (n: number): number => Math.round(n * 100) / 100;
const q2opt = <T extends number | undefined>(n: T): T => (typeof n === 'number' ? q2(n) : n) as T;
interface MirrorProjection {
  /** Resolución de telemetría del DVR: cuerpos que derivan rápido a 2 decimales, edad animal en cubos de 20 ticks,
   * aplicada en el propio pase de proyección. */
  quantize?: boolean;
  v23?: boolean;
  stats?: WorldView['stats'];
  tecnicaMundo?: WorldView['tecnicaMundo'] | null;
}
/** Proyección pública del mundo para el espejo, sin cuantizar ni aplicar el corte V23 de emisión. */
export function projectMirrorWorld(world: World, _viewport?: Viewport, context: WorldContext = worldContext(world)): WorldView {
  return projectMirror(world, context, {});
}
function projectMirror(world: World, context: WorldContext, options: MirrorProjection): WorldView {
  bindWorldContext(world, context);
  const quantize = !!options.quantize;
  const ctx = options.v23 ? ctxSi(world) : undefined;
  const ganchos = ctx ? leyesActivas(paramsOf(world).v23).flatMap(ley => ley.proyectar ? [ley.proyectar] : []) : [];
  const animals = new Array<ReturnType<typeof projectAnimal>>(world.animals.length);
  for (let i = 0; i < animals.length; i++) {
    const a = projectAnimal(world.animals[i]!, world.tick);
    if (quantize) {
      a.hunger = q2(a.hunger); a.thirst = q2(a.thirst); a.energy = q2(a.energy); a.fatigue = q2(a.fatigue); a.health = q2(a.health);
      if (a.reproReserve !== undefined) a.reproReserve = q2(a.reproReserve);
      if (a.age !== undefined) a.age = Math.floor(a.age / 20) * 20;
    }
    if (ctx) for (const gancho of ganchos) gancho.animal?.(ctx, world.animals[i]!, a);
    animals[i] = a;
  }
  const projected = { tiles: [], places: world.places, animals, structures: world.structures }, v = { x: 0, y: 0, width: 40, height: 28 };
  let organization=organizationViews.get(world);
  if(!organization||organization.tick!==world.tick||organization.executionCounter!==world.technology.executionCounter||organization.checkpoint!==world.technology.checkpoint) {
    organization={tick:world.tick,executionCounter:world.technology.executionCounter,checkpoint:world.technology.checkpoint,value:analyzeTechnologyOrganization(world.technology,world.people,world.tick)};
    organizationViews.set(world,organization);
  }
  // La ley de longevidad del mundo, leída una vez por proyección: decide `lifeStage` de cada persona.
  const cuerpo = paramsOf(world).cuerpo;
  const peopleInView = world.people;
  const visibleIds = new Set(peopleInView.map(p => p.id));
  const view: WorldView = {
    version: PROTOCOL_VERSION, sequence: world.tick, tick: world.tick, geologyKey: publicGeologyKey(world.seed), day: Math.floor(world.tick / TICKS_PER_DAY) + 1,
    phase: phaseAt(world.tick), weather: world.weather, width: v.width, height: v.height,
    originX: v.x, originY: v.y, infinite: true, activeChunks: Object.keys(world.chunks).length, discoveredChunks: world.discoveredChunks, settlementCount: world.settlementCount,
    tiles: [],
    people: peopleInView.map((p): PersonView => {
      const life = demographicTraits(p.genome, cuerpo);
      const view: PersonView = { id: p.id, name: p.name, role: p.role, x: p.x, y: p.y, color: p.color, action: p.action, reason: p.reason,
      energy: quantize ? q2(p.energy) : p.energy, hunger: quantize ? q2(p.hunger) : p.hunger, fatigue: quantize ? q2(p.fatigue) : p.fatigue, thirst: quantize ? q2opt(p.thirst) : p.thirst,
      need: p.need, recentMemory: p.recentMemory, traits: { ...p.traits }, escucha: escuchaDe(p.genome), skills: { ...p.skills }, materials: { ...p.materials }, specialty: specialty(p), perfilActividad: perfilActividad(p), controlMode: p.controlMode, blueprintId:p.blueprintId??null,
      target: { x:p.target.x,y:p.target.y }, foodReserve:quantize ? q2opt(p.inventory) : p.inventory, foodReserveCapacity:0.25, working: !!p.technology.waterPreparation || WORKING_ACTIONS.has(p.action) && distance(p,p.target)<0.5,
      workProgress: p.technology.waterPreparation ? clamp(((p.technology.items.find(item => item.id === p.technology.waterPreparation!.itemId)?.contents?.water ?? 0) - p.technology.waterPreparation.initialQuanta) / (p.technology.waterPreparation.targetQuanta - p.technology.waterPreparation.initialQuanta))
        : PROJECT_ACTIONS.has(p.action) ? (p.technology.project ? clamp(p.technology.project.progress/p.technology.project.requiredWork) : 0) : p.action === 'build' ? progresoConstruccion(world, p) : clamp(p.work / (p.action==='invent'?60:p.action==='repair'?30:SKILLED_ACTIONS.has(p.action)?Math.ceil(45*(1-(p.skills[p.action]??0)*0.25)):Math.ceil(18*(1-(p.skills[p.action]??0)*0.25)))),
      health:quantize ? q2opt(p.demography.health) : p.demography.health,vitality:quantize ? q2opt(p.demography.vitality) : p.demography.vitality,continuityProtected:p.role!=='neighbor',
      lifeStage: p.demography.age < life.maturityAge ? 'juvenile' : p.demography.age < life.senescenceStart ? 'adult' : 'senescent',
      genome: { generation: p.genome.generation, parents: [...p.genome.parents], learningRate: p.genome.learningRate, cooperation: p.genome.cooperation, mutations: p.genome.mutations }, age: world.tick - p.bornAt, communityId: p.communityId, culture: { ...p.culture },
      ...(p.compounds?.length ? { compounds: p.compounds.map(c => ({ ...c, composition: { ...c.composition }, properties: { ...c.properties } })) } : {}) };
      // El espejo vivo y el DVR muestran con qué trabaja cada habitante (sin asignar si está vacío).
      projectCraft(p, view);
      if (ctx) for (const gancho of ganchos) gancho.persona?.(ctx, p, view);
      return view;
    }),
    places: projected.places.map(p => ({ id: p.id, name: p.name, x: p.x, y: p.y, description: p.description, gatherings: p.gatherings })), events: world.events.slice(-VIEW_EVENTS).map(e => ({ id: e.id, tick: e.tick, kind: e.kind, actors: [...e.actors], ...(e.x === undefined ? {} : { x: e.x }), ...(e.y === undefined ? {} : { y: e.y }), text: e.text, cause: e.cause, source: e.source, ...(e.death === undefined ? {} : { death: { ...e.death, previous: [...e.death.previous] } }) })),
    memories: world.memories.slice(-VIEW_MEMORIES).map(m => ({ id: m.id, title: m.title, text: m.text, source: m.source, placeId: m.placeId })),
    animals: projected.animals, structures: projected.structures, blueprints: world.blueprints.map(b=>({id:b.id,name:b.name,components:[...b.components],generation:b.generation,parents:[...b.parents],inventorId:b.inventorId,tick:b.tick,uses:b.uses,usefulness:b.usefulness,cost:{wood:b.cost.wood,stone:b.cost.stone,work:b.cost.work}})),
    stats: options.stats ?? worldStatistics(world), communities: world.communities.map(c => ({ id: c.id, name: c.name, x: c.x, y: c.y, color: c.color, members: c.members.filter(id=>visibleIds.has(id)), memberCount: c.members.length, culture: { ...c.culture }, formedAt: c.formedAt, cooperation: c.cooperation, disputes: c.disputes })),
    technology: projectTechnology(world, peopleInView), organization: (({ resources: _resources, ...summary }) => structuredClone(summary))(organization!.value),
    ...(world.chemistry ? { chemistry: projectChemistry(world) } : {}),
    ...(world.whispers?.length ? { whispers: world.whispers.map(whisperView) } : {}),
    demography: {deaths:world.demographyDynamics.deaths,causes:{...world.demographyDynamics.causes},recent:[...world.legacy].sort((a,b)=>b.diedAt-a.diedAt).slice(0,32).map(p=>({id:p.id,name:p.name,generation:p.generation,parents:[...p.parents],bornAt:p.bornAt,diedAt:p.diedAt,cause:p.cause}))},
  };
  if (ctx) for (const gancho of ganchos) gancho.mundo?.(ctx, view);
  else if (options.v23) aplicarVistasV23(world, view);
  if (ctx) {
    // El espejo comparte el mismo historial proyectado que la proyección viva: reacción ubicada y últimas 8.
    if (view.reaccionObservada) view.reaccionObservada = enriquecerReaccion(ctx, view.reaccionObservada);
    const materia = (ctx as { materia?: Parameters<typeof reaccionesObservadasDe>[0] }).materia;
    if (materia) {
      const lista = reaccionesObservadasDe(materia);
      if (lista.length) view.reacciones = enriquecerReacciones(ctx, lista);
      else if (view.reaccionObservada) view.reacciones = [view.reaccionObservada];
    }
  }
  const tecnicaMundo = options.tecnicaMundo === undefined && options.v23 ? tecnicaMundoDe(world) : options.tecnicaMundo;
  if (tecnicaMundo) view.tecnicaMundo = tecnicaMundo;
  return view;
}

/** Vista que se emite en vivo: mismas leyes de proyección V23, sin la cuantización del fotograma de cinta. */
export function vistaParaEmision(world: World, context: WorldContext = worldContext(world)): WorldView {
  return projectMirror(world, context, { v23: true });
}

/** Teselas públicas agrupadas por trozo 16×16, con lo que añaden las leyes V23 encendidas. */
export function teselasParaEmision(world: World): Map<string, Tile[]> {
  const chunks = new Map<string, Tile[]>();
  const fast = residentFastAccess(world.tiles);
  const ctx = ctxSi(world);
  const proyectadas = !ctx ? teselasV23DelCorte(world) : undefined;
  const ganchos = ctx ? leyesActivas(paramsOf(world).v23).flatMap(ley => ley.proyectar?.tesela ? [ley.proyectar.tesela] : []) : [];
  for (const tesela of world.tiles) {
    const vista = projectMirrorTile(tesela, fast);
    if (ctx) for (const decorar of ganchos) decorar(ctx, tesela, vista);
    else if (proyectadas) Object.assign(vista, proyectadas.get(`${tesela.x},${tesela.y}`));
    const key = `${Math.floor(vista.x / 16)},${Math.floor(vista.y / 16)}`;
    const chunk = chunks.get(key);
    if (chunk) chunk.push(vista);
    else chunks.set(key, [vista]);
  }
  return chunks;
}


import { isMainThread, parentPort, workerData, Worker } from 'node:worker_threads';
import { existsSync } from 'node:fs';
import { totalmem } from 'node:os';
import { serialize } from 'node:v8';
import { createApp, HttpError } from './app.js';
import { Store } from './store.js';
import { ley, setParams } from '../world/params.js';
import { ResidentTopologyOwner, residentBackingArray, residentTileRevision, residentTopologyToken, sameResidentTopology } from '../world/soa/topologia.js';
import { residentSnapshotGate } from '../world/soa/terreno.js';
import { deploymentParams, paramsNuevosDeDespliegue } from './deployment-params.js';
import { resumenDespacho } from './resumen-vivo.js';
import { hostMemory } from './hardware-limits.js';
import { readWorldInstance } from './world-instance.js';
import { projectAnimal } from '../world/animals.js';
import { perfilEscritorHilo } from './cinta/escritor.js';
import { crearEnlaceCortes, type OpcionesHiloCinta, type TapeWorkerMessage, type TapeWorkerRequest, type TapeWorkerReply } from './tape-worker.js';
import { enlaceCinta, regionesRanura, type DescriptorEnlace } from '../shared/fotograma.js';
import type { Apertura, Hito, SeriePunto } from '../shared/cinta.js';
import { registrar } from '../world/invariantes.js';
import { enlazarSucesosDirectos } from '../world/motor/fotograma.js';
import type { AppOptions, SaludServidor } from './app.js';
import type { OperacionSalud } from '../shared/salud.js';
import type { TelemetriaMotor } from '../world/motor/contratos.js';
import type { Gesture, RuntimeStats } from '../shared/types.js';
import type { Chunk } from '../world/terrain.js';

/** Opciones del hilo `carta-sim`: mundo, cadencia, cinta y política de espejo. */
export interface SimWorkerOptions {
  worldPath: string;
  commit?: string;
  seed?: number;
  params?: Exclude<AppOptions['params'], Function>;
  tickMs?: number;
  /** Política de despliegue del hilo principal, evaluada solo dentro del worker de simulación. */
  deployment?: boolean;
  /** Solo pruebas: bloqueo síncrono que ocupa a propósito el bucle del worker. */
  testStepDelayMs?: number;
  /** Un paso por `setImmediate`, con frecuencia propia para el espejo y la cinta. */
  turbo?: boolean;
  turboSaveIntervalMs?: number;
  /** Graba la cinta multirresolución. Por defecto se activa en turbo. */
  tape?: boolean;
  tapeDirectory?: AppOptions['tapeDirectory'];
  tapeTopeBytes?: number;
  /** Tiempo sin que la cinta devuelva un crédito tras el cual se la da por perdida (por defecto, 5 min). */
  tapeSinCreditoMs?: number;
  /** Los habitantes actúan solos; las órdenes directas a un NPC se rechazan. */
  observerOnly?: boolean;
  agencyEnabled?: boolean;
  /** Ruta de fallback: publica espejos completos en cada cadencia aunque no haya demanda demostrable (`CARTA_ESPEJO_SIEMPRE=1`). */
  espejoSiempre?: boolean;
}
/** Sesión compartida con el hilo principal: hash, caducidad y bandera de validez en un SAB. */
export interface SessionMirror { hash: string; expires: number; validity: SharedArrayBuffer; }
/** Campos del espejo que viajan paginados, fuera de un `postMessage` monolítico. */
export type MirrorPageField = 'people' | 'places' | 'animals' | 'structures' | 'blueprints' | 'communities'
  | 'technology.items' | 'technology.recipes' | 'technology.knowledge' | 'pendingChunks';
/** Contadores del observador: espejos, pulsos y omisiones por demanda o por vuelo. */
export interface TrazaObservador {
  /** Llamadas reales a `motor.vista()` hechas por `mundoParaEmision` en este proceso. */
  vistasMotor: number;
  /** Pulsos ligeros (`salud`, `motor`, `runtime`) emitidos sin reunir el mundo. */
  pulsos: number;
  /** Espejos completos (`MirrorUpdate`) enviados a la pasarela. */
  espejos: number;
  /** Cadencias de espejo omitidas por falta de demanda demostrable (sin `motor.vista()`). */
  espejosSinDemanda: number;
  /** Cadencias de espejo aplazadas por contrapresión (ya había un espejo en vuelo). */
  espejosEnVueloOmitidos: number;
  /** Espejos actualmente en vuelo sin acuse `espejoAplicado` de la pasarela. */
  enVuelo: number;
}
/** Pulso ligero de salud, motor y reloj, sin reunir el mundo. */
export interface PulsoWorker {
  type: 'pulso';
  salud: SaludServidor;
  saludMedidaEn: number;
  motor?: TelemetriaMotor;
  runtime: RuntimeStats;
  respaldo: unknown;
  turbo?: boolean;
  grabaCinta?: boolean;
  traza: TrazaObservador;
}
/** Espejo completo publicado al hilo principal, con páginas y trozos transferibles. */
export interface MirrorUpdate {
  type: 'mirror';
  seq: number;
  view: WorldView;
  salud: SaludServidor;
  motor?: TelemetriaMotor;
  turbo?: boolean;
  grabaCinta?: boolean;
  saludMedidaEn: number;
  seed: number;
  cuencas: number;
  activeKeys: string[];
  activeChunks: World['chunks'];
  chunks: { key: string; data: Uint8Array }[];
  /** Trozos retirados que cruzan por primera vez en esta publicación (páginas `pendingChunks`). */
  pendingChunks: Chunk[];
  /** Claves de todo trozo retirado que aún espera archivo; publicaciones anteriores llevaron su contenido. */
  pendingKeys: string[];
  pages: { field: MirrorPageField; data: Uint8Array }[];
  deltas: boolean;
  failed: boolean;
  respaldo: unknown;
  publishMs: number;
  /** Resumen 4×4 de paleta de cada página de trozo de esta publicación (`/api/worldmap`). */
  minimap?: { key: string; cells: string }[];
  traza: TrazaObservador;
}
/** Avisos del hilo principal: el espejo ya se aplicó, o cambió la demanda de visores. */
export type SimControl =
  | { type: 'espejoAplicado'; seq: number }
  | { type: 'demanda'; visoresWs: number; suscriptoresEspejo: number; solicitarEspejo?: boolean };
/** Llamada del hilo principal al de simulación. */
export type SimRpc = { type: 'rpc'; id: number; method: string; args: unknown[] };
/** Respuesta de una RPC, con valor o con error HTTP. */
export type SimReply = { type: 'reply'; id: number; value?: unknown; error?: { status: number; message: string } };
/** La caducidad usa el reloj monotónico común del proceso, las fechas visibles usan tiempo civil. */
export type OperacionWorker = { type: 'operacion'; operacion: OperacionSalud | null; medidaEn: number;
  guardado?: Pick<SaludServidor, 'epoca' | 'ultimoTickGuardado' | 'ultimoGuardado' | 'ultimoGuardadoMs'> };
function packed(value: unknown): Uint8Array<ArrayBuffer> {
  // Almacén transferible propio, nunca un Buffer de piscina (clonaría la losa entera).
  return Uint8Array.from(serialize(value));
}

/** V23: la composición visible de una tesela (`mat`, de la ley w) comparada por valor; la ley rehace el arreglo en cada paso material. */
function matEqual(a: Tile['mat'], b: Tile['mat']): boolean {
  if (a === b) return true;
  if (!a || !b || a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i]![0] !== b[i]![0] || a[i]![1] !== b[i]![1]) return false;
  return true;
}

function tileEqual(a: Tile | undefined, b: Tile | undefined): boolean {
  if (a === b) return true;
  if (!a || !b) return false;
  return a.x === b.x && a.y === b.y && a.terrain === b.terrain && a.T === b.T && matEqual(a.mat, b.mat)
    && a.moisture === b.moisture && a.vegetation === b.vegetation && a.food === b.food
    && a.biome === b.biome && a.elevation === b.elevation
    && a.wood === b.wood && a.stone === b.stone && a.feature === b.feature
    && a.variety === b.variety && a.growth === b.growth && a.fertility === b.fertility
    && a.cultivation === b.cultivation && a.traffic === b.traffic && a.paved === b.paved
    && a.drinkingWater === b.drinkingWater && a.species === b.species
    && a.fauna === b.fauna && a.life === b.life;
}

/** Resultado de un barrido: trozos proyectados, teselas que cambiaron y si el mundo ya no es comparable. */
export interface TileObservation {
  /** Proyección pública de cada tesela residente, agrupada por trozo 16×16 en orden residente. La posee el
   * observador y los barridos posteriores la mutan: hay que consumirla (copiar, serializar, publicar) antes del siguiente. */
  chunks: ReadonlyMap<string, readonly Tile[]>;
  /** Teselas proyectadas cuyo valor público cambió desde el barrido anterior (todas si `force`), en orden de trozo. */
  changed: Tile[];
  /** Trozos con al menos una tesela en `changed`. */
  dirty: ReadonlySet<string>;
  /** Mundo, almacén o época residente nuevos: nada del barrido anterior es comparable. */
  force: boolean;
}

/** Rastreador de cambios por observador sobre las teselas residentes y su proyección pública.
 * Nunca drena el canal de cambios del TileStore: las revisiones y la compuerta SAB son sellos de solo lectura.
 *
 * Una tesela se reproyecta solo si su revisión se movió, o el núcleo paralelo selló su ranura SoA,
 * y se informa solo si esa proyección difiere de la cacheada (`tileEqual`, la misma igualdad de la cinta).
 * El agrupado 16×16 se rehace solo cuando cambia el conjunto residente (otro objeto de tesela o
 * coordenadas en alguna ranura). Un barrido sin escrituras es un pase sin asignaciones sobre las ranuras. */
/** `v23`: las teselas proyectadas llevan además lo que añaden las leyes V23 encendidas (`mat`, `T`), como en
 * `teselasParaEmision`. La cinta lo necesita: sin ello, el cliente que mira la cinta no ve la materia. */
export function createTileObserver(opciones: { v23?: boolean } = {}) {
  let lastWorld: World | undefined;
  let lastGate: ReturnType<typeof residentSnapshotGate>;
  let lastGateSerial = 0;
  let lastToken: ReturnType<typeof residentTopologyToken>;
  let slotTiles: Tile[] = [], slotX = new Float64Array(0), slotY = new Float64Array(0), slotRevision = new Float64Array(0);
  let slotChunk = new Int32Array(0), slotIndex = new Int32Array(0), changedFlag = new Uint8Array(0);
  let chunkKeys: string[] = [], chunkSlots: Int32Array[] = [], chunkTiles: Tile[][] = [];
  let chunks = new Map<string, Tile[]>();
  /** Rehace el agrupado. Un objeto de tesela que sigue en las mismas coordenadas conserva revisión y
   * proyección; las proyecciones anteriores por coordenada hacen que un objeto reemplazado informe solo cambios reales. */
  function regroup(raw: readonly Tile[]): Map<string, Tile> {
    const previous = new Map<string, Tile>(), survivors = new Map<Tile, number>();
    for (const tiles of chunkTiles) for (const tile of tiles) if (tile) previous.set(`${tile.x},${tile.y}`, tile);
    for (let j = 0; j < slotTiles.length; j++) survivors.set(slotTiles[j]!, j);
    const old = { slotX, slotY, slotRevision, slotChunk, slotIndex, chunkTiles };
    const n = raw.length, index = new Map<string, number>(), members: number[][] = [];
    slotTiles = raw.slice(); slotX = new Float64Array(n); slotY = new Float64Array(n); slotRevision = new Float64Array(n).fill(NaN);
    slotChunk = new Int32Array(n); slotIndex = new Int32Array(n); changedFlag = new Uint8Array(n);
    chunkKeys = [];
    const carried: (Tile | undefined)[] = new Array(n);
    for (let i = 0; i < n; i++) {
      const tile = raw[i]!, x = tile.x, y = tile.y, key = `${Math.floor(x / 16)},${Math.floor(y / 16)}`;
      let c = index.get(key);
      if (c === undefined) { c = chunkKeys.length; index.set(key, c); chunkKeys.push(key); members.push([]); }
      slotX[i] = x; slotY[i] = y; slotChunk[i] = c; slotIndex[i] = members[c]!.length; members[c]!.push(i);
      const j = survivors.get(tile);
      if (j !== undefined && old.slotX[j] === x && old.slotY[j] === y) {
        slotRevision[i] = old.slotRevision[j]!; carried[i] = old.chunkTiles[old.slotChunk[j]!]![old.slotIndex[j]!];
      }
    }
    chunkSlots = members.map(list => Int32Array.from(list));
    chunkTiles = members.map(list => list.map(i => carried[i]!));
    chunks = new Map(chunkKeys.map((key, c) => [key, chunkTiles[c]!]));
    return previous;
  }
  return {
    scan(world: World): TileObservation {
      const gate = residentSnapshotGate(world.tiles);
      const raw = residentBackingArray(world.tiles);
      const fast = residentFastAccess(world.tiles);
      const force = lastWorld !== world || gate?.identity !== lastGate?.identity || gate?.epoch !== lastGate?.epoch;
      const parallelChanged = !!gate && gate.serial !== lastGateSerial;
      // El token de topología del dueño se mueve con cualquier escritura de arreglo o de coordenada: si no cambió,
      // el conjunto residente es el ya agrupado, sin tocar cada tesela (las lecturas del Proxy no son gratis).
      const token = residentTopologyToken(world.tiles as Tile[]);
      let same = !force && raw.length === slotTiles.length;

      if (same && !sameResidentTopology(token, lastToken)) for (let i = 0; same && i < raw.length; i++) {
        const tile = raw[i]!;
        if (tile !== slotTiles[i] || tile.x !== slotX[i] || tile.y !== slotY[i]) same = false;
      }
      const previous = same ? undefined : regroup(raw);
      const ctx = opciones.v23 ? ctxSi(world) : undefined;
      const decorar = ctx ? leyesActivas(paramsOf(world).v23).flatMap(ley => ley.proyectar?.tesela ? [ley.proyectar.tesela] : []) : [];
      const conMateria = decorar.length > 0;
      let any = false;
      for (let i = 0; i < raw.length; i++) {
        const tile = raw[i]!;
        // `undefined` (tesela no observada) nunca iguala el NaN recordado: se reproyecta en cada barrido, como antes.
        const revision = residentTileRevision(tile) ?? NaN;
        const cached = chunkTiles[slotChunk[i]!]![slotIndex[i]!];
        // El sello del SAB cubre escrituras del núcleo y de la ecología que se saltan los setters de JS.
        const moved = revision !== slotRevision[i];
        if (!conMateria && cached && !moved && !(parallelChanged && gate!.stampOfTile(tile) > lastGateSerial)) continue;
        slotRevision[i] = revision;
        const cell = cached && !moved && fast ? fast.cellOf(tile) : -1;
        // Solo sellada: los campos del objeto no pudieron moverse; primero se comparan los del arreglo compartido.
        if (!conMateria && cell >= 0 && !force && soaFieldsEqual(cached!, fast!, cell)) continue;
        const projected = cell >= 0 ? refreshSoaTile(cached!, fast!, cell) : projectMirrorTile(tile, fast);
        if (ctx) for (const gancho of decorar) gancho(ctx, tile, projected);
        const before = cached ?? previous?.get(`${projected.x},${projected.y}`);
        if (!force && before && tileEqual(before, projected)) { if (!cached) chunkTiles[slotChunk[i]!]![slotIndex[i]!] = before; continue; }
        chunkTiles[slotChunk[i]!]![slotIndex[i]!] = projected;
        changedFlag[i] = 1; any = true;
      }
      const changed: Tile[] = [], dirty = new Set<string>();
      if (any) for (let c = 0; c < chunkSlots.length; c++) {
        const slots = chunkSlots[c]!;
        for (let j = 0; j < slots.length; j++) if (changedFlag[slots[j]!]) {
          changedFlag[slots[j]!] = 0; changed.push(chunkTiles[c]![j]!); dirty.add(chunkKeys[c]!);
        }
      }
      lastWorld = world; lastGate = gate; lastGateSerial = gate?.serial ?? 0; lastToken = token;
      return { chunks, changed, dirty, force };
    },
  };
}

/**
 * Proyección DVR de toda la población (sin campos privados), más las teselas cambiadas o residentes del llamador.
 * Hay que consumirla antes del paso siguiente: `postMessage` hace la única copia entre hilos, y el
 * `TapeWriter` del mismo hilo copia su entrada de forma síncrona dentro de `record()`.
 * La telemetría continua que deriva rápido se cuantiza a 2 decimales (la edad animal, a cubos de 20 ticks)
 * para que habitantes en reposo y cientos de fauna pastando no reescriban entidades intactas en cada tick de delta.
 */
export function projectTapeFrame(world: World, runtime: RuntimeStats, instanceId: string | undefined, tiles: Tile[], stats?: WorldView['stats'],
  tecnicaMundo?: WorldView['tecnicaMundo'] | null): WorldView {
  const view = projectMirror(world, worldContext(world), { quantize: true, v23: true, stats, tecnicaMundo });
  if (instanceId !== undefined) view.instanceId = instanceId;
  view.performance = { ...runtime };
  // Consumo síncrono: `postMessage` clona las estructuras vivas exactamente una vez antes del paso siguiente.
  view.tiles = tiles;
  return view;
}


/** Separación mínima entre publicaciones del espejo vivo mientras el bucle turbo corre sin tope. */
export const TURBO_MIRROR_MS = 250;
/** En observación con cinta, las consultas vivas comparten una caché de pared, incluso en turbo. */
export const OBSERVER_MIRROR_MS = 5000;

/** Censo que la cinta contrasta: población, nacimientos y muertes del mundo. */
export function demografiaDeCinta(world: World) {
  return { poblacion: world.people.length, nacimientos: world.birthCounter, muertes: world.demographyDynamics.deaths };
}

const basesDemografia = new WeakMap<World, ReturnType<typeof demografiaDeCinta>>();
/** Fija la base demográfica de la época contra la que el invariante de la cinta comprueba el balance. */
export function fijarBaseDemograficaCinta(world: World, base: ReturnType<typeof demografiaDeCinta>): void {
  basesDemografia.set(world, base);
}

registrar({ id: 'cinta.serie-demografia', carril: 'C1a', gravedad: 'dura', alcance: 'global', cadaTicks: 200,
  comprobar(world) {
    const base = basesDemografia.get(world);
    if (!base) return [];
    const { poblacion, nacimientos, muertes } = demografiaDeCinta(world);
    const esperado = base.poblacion + nacimientos - base.nacimientos - (muertes - base.muertes);
    if (poblacion === esperado && nacimientos >= base.nacimientos && muertes >= base.muertes) return [];
    return [{ id: 'cinta.serie-demografia', gravedad: 'dura', tick: world.tick, esperado, observado: poblacion,
      detalle: 'La serie no conserva el balance demográfico de su época.' }];
  },
});

const REINTENTO_CINTA_MS = 1000;
const ANILLO_SUCESOS_BYTES = 256 * 1024 * 1024;
const DIVISOR_RAM_SUCESOS_DIRECTOS = 24;
const CINTA_SIN_CREDITO_MS = 300_000;

type EstadoGrabacion = Pick<TapeWorkerReply, 'frames' | 'latestTick'>;
type HiloCinta = { worker: Worker; enlace: ReturnType<typeof enlaceCinta>; descriptor: DescriptorEnlace; salida: Promise<void> };

/** Enlace de la cinta: ranuras crecederas y anillo de sucesos, o presupuesto de sucesos directos por el puerto. */
export function descriptorCinta(binario: boolean, sucesosDirectosBytes?: number): DescriptorEnlace {
  const base = crearEnlaceCortes();
  if (!binario) return base;
  const control = enlaceCinta(base);
  const cabecera = regionesRanura(0, 0).total;
  const maxByteLength = Math.max(cabecera, totalmem());
  const ranuras = Array.from({ length: Atomics.load(control.creditos, 0) },
    () => new SharedArrayBuffer(cabecera, { maxByteLength }));
  return { control: base.control, ranuras,
    ...(sucesosDirectosBytes === undefined ? { sucesos: new SharedArrayBuffer(ANILLO_SUCESOS_BYTES) }
      : { sucesos: null, sucesosDirectosBytes }),
    versiones: new SharedArrayBuffer(0, { maxByteLength }) };
}

export { BLOQUE_L0_HILO } from './cinta/escritor.js';

/**
 * Graba la cinta en el hilo `carta-tape`. Créditos, entregas y saturación se leen por Atomics;
 * un fallo pone el anillo a cero y reintenta sin bloquear el paso de simulación.
 */
export class GrabadorCinta {
  private hilo?: HiloCinta;
  private esperaSalida?: Promise<void>;
  private reintentoEn = -Infinity;
  private sinCreditoDesde?: number;
  private ultimoEntregado = 0n;
  private ultimosSucesosLeidos = 0n;
  private siguiente = 0;
  private cerrando = false;
  private enError = false;
  private motivoError?: Error;
  private reintento?: ReturnType<typeof setTimeout>;
  private readonly llamadas = new Map<number, { resolve(value: EstadoGrabacion): void; reject(error: Error): void }>();

  /** V33 · `mundo`: el `world.sqlite` cuyas páginas ya dormidas siembra la cinta al abrir cada época. Por defecto, el
   * del hilo de simulación; sin él (pruebas en el hilo principal) no hay siembra. */
  constructor(private readonly directorio: string, private readonly topeBytes: number | undefined,
    private readonly binario: boolean, private readonly avisar: (error: string | null) => void,
    private readonly reabrir: () => void,
    private readonly mundo: string | undefined = workerData?.role === 'carta-sim' ? workerData.options?.worldPath : undefined) {}

  /** `ok`, o `error` si el hilo de cinta falló y aún no confirmó una reapertura. */
  get estado() { return this.enError ? 'error' as const : 'ok' as const; }
  /** Enlace Atomics del hilo vivo, si lo hay. */
  get activo() { return this.hilo?.enlace; }
  /** SAB compartido con `carta-tape`, si el hilo está arriba. */
  get descriptor() { return this.hilo?.descriptor; }

  /** Arranca `carta-tape` si no hay hilo, cierre ni espera de salida, y no estamos en la ventana de reintento. */
  iniciar() {
    if (this.cerrando || this.hilo || this.esperaSalida || performance.now() < this.reintentoEn) return;
    try {
      const directos = this.binario && process.env.CARTA_CINTA_SUCESOS_DIRECTOS === '1';
      const memoria = directos ? hostMemory() : undefined;
      const presupuesto = memoria === undefined ? undefined
        : Math.max(1, Math.floor(Math.min(memoria.fisicaBytes, memoria.cgroupBytes ?? Infinity) / DIVISOR_RAM_SUCESOS_DIRECTOS));
      const descriptor = descriptorCinta(this.binario, presupuesto);
      let moduleURL = new URL('./tape-worker.js', import.meta.url);
      const sourceLoader = new URL(import.meta.url).pathname.endsWith('.ts');
      if (sourceLoader && !existsSync(moduleURL)) moduleURL = new URL('./tape-worker.ts', import.meta.url);
      const worker = new Worker(`
        const { workerData } = require('node:worker_threads');
        (async () => {
          if (workerData.loaderURL) (await import(workerData.loaderURL)).register();
          await import(workerData.moduleURL);
        })().catch(error => { setImmediate(() => { throw error; }); });
      `, { eval: true, execArgv: [], name: 'carta-tape', workerData: {
        role: 'carta-tape', moduleURL: moduleURL.href,
        loaderURL: sourceLoader ? import.meta.resolve('tsx/esm/api') : undefined,
        descriptor, options: { directorio: this.directorio, topeBytes: this.topeBytes, ...perfilEscritorHilo(),
          ...(this.mundo ? { mundo: this.mundo } : {}) } satisfies OpcionesHiloCinta,
      } });
      const enlace = enlaceCinta(descriptor);
      if (directos) enlazarSucesosDirectos(descriptor.control, (lote, transferibles) => worker.postMessage(lote, transferibles));
      const salida = new Promise<void>(resolve => worker.once('exit', code => {
        if (this.hilo?.worker === worker) {
          if (!this.cerrando || code !== 0 || this.llamadas.size) this.fallar(new Error(`El hilo de la cinta terminó (código ${code}).`));
          else this.hilo = undefined;
        }
        resolve();
      }));
      this.hilo = { worker, enlace, descriptor, salida };
      worker.on('error', error => { if (this.hilo?.worker === worker) this.fallar(error); });
      worker.on('message', (mensaje: TapeWorkerMessage) => {
        if (this.hilo?.worker !== worker) return;
        if (mensaje.type === 'estado') {
          if (mensaje.estado === 'error') this.fallar(new Error(mensaje.motivo));
          else this.confirmarApertura();
          return;
        }
        const llamada = this.llamadas.get(mensaje.id);
        this.llamadas.delete(mensaje.id);
        if (mensaje.error !== undefined) llamada?.reject(new Error(mensaje.error));
        else llamada?.resolve({ frames: mensaje.frames, latestTick: mensaje.latestTick });
      });
      return { descriptor, recuperada: this.enError };
    } catch (error) { this.fallar(error); return undefined; }
  }

  /** Pide al hilo abrir la época con los hitos previos y, si viene, la serie inicial. */
  abrir(apertura: Apertura, hitosPrevios: readonly Hito[], serieInicial?: SeriePunto): void {
    this.enviar({ type: 'abrir', apertura, hitosPrevios, serieInicial });
  }

  private confirmarApertura(): void {
    if (!this.enError) return;
    this.enError = false;
    this.motivoError = undefined;
    this.avisar(null);
  }

  /** `postMessage` al hilo de cinta. Falla si el hilo está detenido. */
  enviar(mensaje: TapeWorkerRequest): void {
    if (!this.hilo) throw new Error('La cinta está detenida.');
    this.hilo.worker.postMessage(mensaje);
  }

  /** Lee por Atomics créditos, entregas y anillo o puerto. Falla si no hay avance dentro del plazo. */
  comprobarCredito(plazo = CINTA_SIN_CREDITO_MS): void {
    if (!this.hilo) return;
    if (Atomics.load(this.hilo.enlace.saturado, 0)) {
      const via = this.hilo.enlace.sucesosDirectosBytes === undefined ? 'El anillo' : 'El puerto';
      this.fallar(new Error(`${via} de sucesos de cinta se saturó.`));
      return;
    }
    const entregados = Atomics.load(this.hilo.enlace.entregados, 0);
    let huboAvance = entregados !== this.ultimoEntregado;
    let pendientesPorPuerto = false;
    this.ultimoEntregado = entregados;
    if (this.hilo.enlace.sucesosDirectosBytes !== undefined) {
      const escritos = Atomics.load(this.hilo.enlace.sucesosEscritos, 0);
      const leidos = Atomics.load(this.hilo.enlace.sucesosLeidos, 0);
      pendientesPorPuerto = escritos > leidos;
      huboAvance ||= leidos !== this.ultimosSucesosLeidos;
      this.ultimosSucesosLeidos = leidos;
    }
    if (huboAvance || !pendientesPorPuerto && Atomics.load(this.hilo.enlace.creditos, 0) > 0) {
      this.sinCreditoDesde = undefined;
      return;
    }
    const ahora = performance.now();
    if (ahora - (this.sinCreditoDesde ??= ahora) >= plazo) {
      this.fallar(new Error(`La cinta no devolvió ningún corte en ${Math.ceil(plazo / 1000)} s.`));
    }
  }

  /** Termina el hilo, pone a cero créditos y lecturas del anillo, y programa el reintento. */
  fallar(causa: unknown): void {
    const error = causa instanceof Error ? causa : new Error(String(causa));
    const hilo = this.hilo;
    this.hilo = undefined;
    this.sinCreditoDesde = undefined;
    this.ultimoEntregado = 0n;
    this.ultimosSucesosLeidos = 0n;
    this.reintentoEn = performance.now() + REINTENTO_CINTA_MS;
    if (hilo) {
      Atomics.store(hilo.enlace.sucesosLeidos, 0, -1n);
      Atomics.store(hilo.enlace.creditos, 0, 0);
      this.esperaSalida = hilo.salida;
      void hilo.worker.terminate().catch(() => undefined);
      void hilo.salida.then(() => {
        Atomics.store(hilo.enlace.creditos, 0, 0);
        this.esperaSalida = undefined;
        this.programarReintento();
      });
    } else this.programarReintento();
    for (const llamada of this.llamadas.values()) llamada.reject(error);
    this.llamadas.clear();
    const avisar = !this.enError;
    this.enError = true;
    this.motivoError = error;
    if (avisar) this.avisar(error.message);
  }

  private programarReintento(): void {
    if (this.cerrando) return;
    clearTimeout(this.reintento);
    this.reintento = setTimeout(this.reabrir, Math.ceil(Math.max(1, this.reintentoEn - performance.now())));
    this.reintento.unref();
  }

  private orden(tipo: 'flush' | 'close'): Promise<EstadoGrabacion> {
    const id = ++this.siguiente;
    return new Promise((resolve, reject) => {
      this.enviar({ type: tipo, id });
      this.llamadas.set(id, { resolve, reject });
    });
  }

  /** Pide volcar la cinta. Sin hilo responde desactivada; con error previo lo relanza. */
  async flush(): Promise<EstadoGrabacion & { enabled: boolean }> {
    if (this.motivoError) throw this.motivoError;
    if (!this.hilo) return { enabled: false, frames: 0, latestTick: -1 };
    return { enabled: true, ...await this.orden('flush') };
  }

  /** Ordena `close` al hilo y espera su salida. No reintenta. */
  async cerrar(): Promise<void> {
    this.cerrando = true;
    clearTimeout(this.reintento);
    const hilo = this.hilo;
    if (hilo) {
      try { await this.orden('close'); }
      catch (error) { if (this.hilo === hilo) this.fallar(error); }
    }
    await (hilo?.salida ?? this.esperaSalida);
  }
}

async function runSimulation(options: SimWorkerOptions) {
  const port = parentPort!;
  let operacion: OperacionSalud | null = null;
  let ultimoAvance = 0;
  let app: ReturnType<typeof createApp> | undefined;
  function publicarAvance(medidaEn: number) {
    ultimoAvance = medidaEn;
    port.postMessage({ type: 'operacion', operacion, medidaEn, guardado: app?.guardado } satisfies OperacionWorker);
  }
  function publicarOperacion(tipo: OperacionSalud['tipo'] | null) {
    const ahora = Date.now();
    operacion = tipo ? { tipo, inicio: ahora, progresoEn: ahora } : null;
    publicarAvance(performance.now());
  }
  function informarAvance() {
    const ahora = performance.now();
    if (!operacion || ahora - ultimoAvance < 1000) return;
    operacion.progresoEn = Date.now();
    publicarAvance(ahora);
  }
  publicarOperacion('arrancando');
  const opcionesStore = {
    onProgress: informarAvance, snapshotPackedPeople: process.env.CARTA_SNAPSHOT_PACKED_PEOPLE === '1',
    snapshotCompressedPeople: process.env.CARTA_SNAPSHOT_PERSONAS_ZSTD === '1',
    snapshotSplitPeopleWeights: process.env.CARTA_SNAPSHOT_PESOS_SEPARADOS === '1',
  };
  const cpuPersistidor = process.env.CARTA_GUARDADO_CPU_PERSISTIDOR?.trim();
  const store = new Store(options.worldPath, opcionesStore);
  let closing = false;
  const sessionFlags = new Map<string, { expires: number; flag: Int32Array }>();
  const limpiarSesiones = setInterval(() => podarSesiones(sessionFlags), 60_000);
  limpiarSesiones.unref();
  port.once('close', () => clearInterval(limpiarSesiones));
  const realSessionValid = store.sessionValid.bind(store);
  store.sessionValid = hash => {
    podarSesiones(sessionFlags);
    return (!sessionFlags.has(hash) || Atomics.load(sessionFlags.get(hash)!.flag, 0) === 1) && realSessionValid(hash);
  };
  const initialSessions = (store.db.prepare('SELECT hash,expires FROM sessions WHERE expires>?').all(Date.now()) as { hash: string; expires: number }[])
    .map(row => { const validity = new SharedArrayBuffer(4); const flag = new Int32Array(validity); flag[0] = 1; sessionFlags.set(row.hash, { expires: row.expires, flag }); return { ...row, validity }; });
  let observer: ReturnType<typeof createTileObserver> | undefined;
  const turbo = !!options.turbo || options.tickMs === 0;
  const espejoSiempre = options.espejoSiempre ?? process.env.CARTA_ESPEJO_SIEMPRE === '1';
  const permiteEspejoEspaciado = !!options.observerOnly && !options.agencyEnabled && !espejoSiempre;
  let errorCinta = false;
  const espejoEspaciado = () => permiteEspejoEspaciado && !!app?.grabaCinta && !errorCinta;
  let recargaPendiente = false;
  let postedRetired = new WeakSet<Chunk>();
  let lastPostAt = -Infinity;
  // Las cadencias omitidas no rejuvenecen la caché de observación.
  let ultimaCadenciaEspejo = -Infinity;
  let lastPulseAt = -Infinity;
  let lastMirrorTick = -1;
  let seqEspejo = 0;
  let espejosEnVuelo = 0;
  let visoresWs = 0;
  let suscriptoresEspejo = 0;
  let demandaPuntual = false;
  let espejoAplazadoPorVuelo = false;
  let pulsosEmitidos = 0;
  let espejosEmitidos = 0;
  let espejosSinDemanda = 0;
  let espejosEnVueloOmitidos = 0;
  let previousPaused = false;
  let instanceId: string | undefined;
  const trazaActual = (): TrazaObservador => ({
    vistasMotor: app?.vistasMotor ?? 0,
    pulsos: pulsosEmitidos,
    espejos: espejosEmitidos,
    espejosSinDemanda,
    espejosEnVueloOmitidos,
    enVuelo: espejosEnVuelo,
  });
  const tieneDemanda = (): boolean => espejoSiempre || visoresWs > 0 || suscriptoresEspejo > 0 || demandaPuntual;
  function emitirPulso(now: number) {
    const live = app!;
    lastPulseAt = now;
    pulsosEmitidos++;
    port.postMessage({
      type: 'pulso',
      salud: live.salud(),
      saludMedidaEn: performance.now(),
      motor: live.telemetriaMotor,
      runtime: live.runtime,
      respaldo: live.respaldo,
      turbo: live.turbo,
      grabaCinta: live.grabaCinta,
      traza: trazaActual(),
    } satisfies PulsoWorker);
  }
  function atenderDemandaSiLista() {
    if (closing || !app || app.failed || app.guardadoEnBarrera || espejosEnVuelo > 0 || !tieneDemanda()) return;
    const now = performance.now();
    if (espejoEspaciado() && now - lastPostAt < OBSERVER_MIRROR_MS) return;
    if (app.salud().tick <= lastMirrorTick) return;
    if (!app.turbo || demandaPuntual || espejoAplazadoPorVuelo || now - ultimaCadenciaEspejo >= TURBO_MIRROR_MS) publish(false);
  }
  function publish(forcePost = false) {
    const live = app!;
    if (live.failed) {
      if (!previousPaused) { previousPaused = true; port.postMessage({ type: 'paused', tick: live.world.tick, motivo: live.motivoPausa }); }
      return;
    }
    const now = performance.now();
    const forzado = forcePost || recargaPendiente;
    if (!forzado) {
      const espaciado = espejoEspaciado();
      const pulsoDebido = (!live.turbo && !espaciado) || now - lastPulseAt >= TURBO_MIRROR_MS;
      const pausaDeCache = espaciado && now - lastPostAt < OBSERVER_MIRROR_MS;
      const enCadencia = !live.turbo || now - ultimaCadenciaEspejo >= TURBO_MIRROR_MS;
      if (pausaDeCache || !enCadencia && !demandaPuntual && !espejoAplazadoPorVuelo) {
        if (pulsoDebido) emitirPulso(now);
        return;
      }
      if (!tieneDemanda()) {
        // Sin demanda demostrable: evita reunir el mundo y mantiene vivos el reloj y la salud vía pulso ligero.
        espejoAplazadoPorVuelo = false;
        ultimaCadenciaEspejo = now;
        espejosSinDemanda++;
        if (pulsoDebido) emitirPulso(now);
        return;
      }
      if (espejosEnVuelo > 0) {
        // Contrapresión: máximo un espejo rutinario en vuelo; la salud y el reloj siguen llegando por pulso ligero.
        espejoAplazadoPorVuelo = true;
        ultimaCadenciaEspejo = now;
        espejosEnVueloOmitidos++;
        if (pulsoDebido) emitirPulso(now);
        return;
      }
    }
    demandaPuntual = false;
    espejoAplazadoPorVuelo = false;
    const world = live.mundoParaEmision(true);
    instanceId ??= readWorldInstance(store.db)!;
    if (recargaPendiente) {
      observer = undefined;
      postedRetired = new WeakSet();
      recargaPendiente = false;
    }
    lastPostAt = now;
    ultimaCadenciaEspejo = now;
    lastPulseAt = now;
    lastMirrorTick = world.tick;
    const seq = ++seqEspejo;
    espejosEmitidos++;
    espejosEnVuelo++;
    const updates: MirrorUpdate['chunks'] = [];
    const minimap: NonNullable<MirrorUpdate['minimap']> = [];
    const transfers: ArrayBuffer[] = [];
    const observacion = (observer ??= createTileObserver({ v23: true })).scan(world);
    const chunks = observacion.chunks;
    for (const key of observacion.dirty) {
      const tiles = chunks.get(key)!;
      const data = packed(tiles);
      updates.push({ key, data }); transfers.push(data.buffer as ArrayBuffer);
      const comma = key.indexOf(',');
      minimap.push({ key, cells: encodeChunkMinimapCells(tiles, Number(key.slice(0, comma)), Number(key.slice(comma + 1))) });
    }
    const base = live.leerDuranteGuardado(() => vistaParaEmision(world, store.context));
    const reparto = live.repartoMotor;
    const view: WorldView = { ...base, tiles: [], instanceId, performance: live.runtime, ...(reparto && { reparto }),
      ...(base.technology ? { technology: { ...base.technology } } : {}) };
    const pages: MirrorUpdate['pages'] = [];
    function packPages(field: MirrorPageField, values: readonly unknown[], count = 64) {
      for (let offset = 0; offset < values.length; offset += count) {
        const data = packed(values.slice(offset, offset + count));
        pages.push({ field, data }); transfers.push(data.buffer as ArrayBuffer);
      }
    }
    // Sin clones estructurados grandes en `postMessage`, ni un decode monolítico en el bucle HTTP.
    // Quien recibe arma el siguiente espejo inmutable por tandas acotadas y mientras tanto sirve el anterior.
    for (const field of ['people', 'places', 'animals', 'structures', 'blueprints', 'communities'] as const) {
      const values = view[field];
      if (values) { packPages(field, values); view[field] = []; }
    }
    if (view.technology) {
      for (const field of ['items', 'recipes', 'knowledge'] as const) {
        const values = view.technology[field];
        if (values) { packPages(`technology.${field}`, values); view.technology[field] = []; }
      }
    }
    // Un trozo retirado es una instantánea inmutable hasta que un guardado lo archiva: cada uno cruza una vez,
    // y cada publicación nombra las claves aún pendientes para que la pasarela suelte las ya archivadas.
    for (const chunk of world.retiredChunks) {
      if (postedRetired.has(chunk)) continue;
      postedRetired.add(chunk);
      // Los proxies de teselas residentes no pueden pasar a `structuredClone` ni a `v8.serialize`.
      packPages('pendingChunks', [{ ...chunk, tiles: chunk.tiles.map(tile => ({ ...tile })) }], 1);
    }
    const update: MirrorUpdate = { type: 'mirror', seq, view, motor: live.telemetriaMotor, turbo: live.turbo, grabaCinta: live.grabaCinta, salud: live.salud(), saludMedidaEn: performance.now(), seed: world.seed, cuencas: paramsOf(world).agua.cuencas,
      activeKeys: Object.keys(world.chunks), activeChunks: world.chunks, chunks: updates, pendingChunks: [], pendingKeys: world.retiredChunks.map(chunk => chunk.key), pages,
      deltas: paramsOf(world).red.deltas, failed: false, respaldo: live.respaldo, publishMs: 0, minimap, traza: trazaActual() };
    // La preparación del terreno queda fuera del hilo HTTP. Los búferes de trozo se mueven,
    // en vez de clonar cientos de miles de teselas en cada `postMessage`.
    const started = performance.now();
    port.postMessage(update, transfers);
    port.postMessage({ type: 'published', ms: performance.now() - started });
  }
  try {
    app = createApp({ store, commit: options.commit, password: 'worker-private-unused-credential', origin: 'http://127.0.0.1',
      manual: true, seed: options.seed, tickMs: turbo ? 0 : options.tickMs, turbo, observerOnly: options.observerOnly, agencyEnabled: options.agencyEnabled,
      deployment: options.deployment, tape: options.tape, tapeDirectory: options.tapeDirectory,
      tapeTopeBytes: options.tapeTopeBytes, tapeSinCreditoMs: options.tapeSinCreditoMs,
      guardadoEnHilo: process.env.CARTA_GUARDADO_EN_HILO === '1' ? { ...opcionesStore,
        perfilarFases: process.env.CARTA_PERFIL_FASES_GUARDADO === '1',
        reusarCabezaInicial: process.env.CARTA_PRUEBA_CABEZA_INICIAL === '1',
        maxTicksSolapados: Number(process.env.CARTA_GUARDADO_ADELANTO_TICKS ?? '0'),
        ...(cpuPersistidor && { cpuPersistidor: Number(cpuPersistidor) }),
      } : undefined,
      onEstadoCinta: error => {
        errorCinta = error !== null;
        port.postMessage({ type: 'cinta', error });
        if (error) port.postMessage({ type: 'log', level: 'warn', value: { cinta: 'detenida', motivo: error } });
      },
      turboSaveIntervalMs: options.turboSaveIntervalMs,
      onOperacion: tipo => {
        if (tipo === 'recargando') recargaPendiente = true;
        publicarOperacion(tipo);
      },
      params: options.deployment ? paramsNuevosDeDespliegue : options.params,
      beforeStep: options.testStepDelayMs ? () => {
          port.postMessage({ type: 'step-blocked', tick: app!.world.tick });
          Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, options.testStepDelayMs);
      } : undefined,
      // Un paso que aplicó un mensaje divino publica el espejo al momento (y aun así graba su fotograma).
      afterStep: () => publish(app!.susurrosEnUltimoPaso) });
    if (!app.usaMotor) {
      if (options.deployment && !ley(app.world, 'guardadoCompleto')) setParams(app.world, deploymentParams(paramsOf(app.world)));
      const motor = paramsOf(app.world).motor;
      if ((motor.hilos > 1 || motor.gpu.length > 0) && !worldContext(app.world).tileOwnership) {
        const tileOwnership = new ResidentTopologyOwner();
        app.world.tiles = tileOwnership.tiles(app.world.tiles.map(t => tileOwnership.tile(t)));
        bindWorldContext(app.world, { ...worldContext(app.world), tileOwnership });
      }
      port.postMessage({ type: 'log', level: 'info', value: { v15: resumenDespacho(app.world) } });
    }
    informarAvance();
    publish(true);
    port.on('message', (message: SimRpc | SimControl) => { void handle(message); });
    publicarOperacion(null);
    port.postMessage({ type: 'ready', sessions: initialSessions });
    initialSessions.length = 0;
  } catch (error) {
    try { await app?.close(); } finally { store.close(); }
    throw error;
  }
  function despuesDeGuardados<T>(accion: () => T): Promise<T> {
    return app!.despuesDeGuardados(() => {
      if (closing) throw new HttpError(503, 'El servicio se está cerrando.');
      return accion();
    });
  }
  async function handle(message: SimRpc | SimControl) {
    if (message.type === 'espejoAplicado') {
      espejosEnVuelo = Math.max(0, espejosEnVuelo - 1);
      atenderDemandaSiLista();
      return;
    }
    if (message.type === 'demanda') {
      visoresWs = Math.max(0, message.visoresWs);
      suscriptoresEspejo = Math.max(0, message.suscriptoresEspejo);
      if (message.solicitarEspejo) demandaPuntual = true;
      atenderDemandaSiLista();
      return;
    }
    if (message.type !== 'rpc') return;
    const { id, method, args } = message;
    try {
      if (closing) throw new HttpError(503, 'El servicio se está cerrando.');
      let value: unknown;
      switch (method) {
        case 'start': app!.start(); break;
        case 'login': {
          const [hash, expires, validity] = args as [string, number, SharedArrayBuffer];
          await despuesDeGuardados(() => { store.addSession(hash, expires); podarSesiones(sessionFlags); sessionFlags.set(hash, { expires, flag: new Int32Array(validity) }); });
          break;
        }
        case 'logout': {
          const hash = args[0] as string;
          await despuesDeGuardados(() => { store.revoke(hash); sessionFlags.delete(hash); });
          break;
        }
        case 'verifySession': value = store.sessionValid(args[0] as string); break;
        case 'gesture': value = await app!.requestGesture(args[0] as Gesture, args[1] as string); break;
        case 'personDetail': {
          value = await despuesDeGuardados(() => {
            if (app!.failed) throw new HttpError(503, 'El mundo está en pausa.');
            return app!.detallePersona(args[0] as string);
          });
          break;
        }
        case 'recipeDetail': {
          value = await despuesDeGuardados(() => {
            if (app!.failed) throw new HttpError(503, 'El mundo está en pausa.');
            return technologyRecipeDetail(app!.mundoParaEmision(), args[0] as string) ?? null;
          });
          break;
        }
        case 'whisper': {
          // Mensaje divino: cabe en un mundo de solo observación (un habitante lo oye después; nunca es una orden).
          if (app!.failed) throw new HttpError(503, 'El mundo está en pausa.');
          let request: DivineWhisperRequest;
          try { request = parseWhisperRequest(args[0]); }
          catch (error) { throw new HttpError(400, error instanceof Error ? error.message : 'Mensaje divino no válido.'); }
          // Lo aplica el paso siguiente y se confirma tras su guardado (la sesión también se comprueba ahí). Ese paso
          // publica el espejo vivo (`afterStep`) antes de esta respuesta, en el mismo puerto FIFO.
          value = await app!.requestWhisper(request, args[1] as string);
          break;
        }
        case 'flushTape':
          value = await app!.flushTape();
          break;
        case 'shutdown':
          closing = true;
          try { await app!.close(); } finally { store.close(); }
          break;
        default: throw new HttpError(400, 'RPC desconocido.');
      }
      port.postMessage({ type: 'reply', id, value } satisfies SimReply);
      if (method === 'shutdown') port.close();
    } catch (error) {
      port.postMessage({ type: 'reply', id, error: { status: error instanceof HttpError ? error.status : 503,
        message: error instanceof HttpError ? error.message : 'El servicio no pudo completar la solicitud.' } } satisfies SimReply);
      if (method === 'shutdown') port.close();
    }
  }
}
import { technologyRecipeDetail } from '../world/technology.js';
if (!isMainThread && workerData?.role === 'carta-sim') await runSimulation(workerData.options);
