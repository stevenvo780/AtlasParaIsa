/**
 * Emisión opt-in de vistas lentas de cinta por dueño.
 *
 * Cada dueño proyecta en F6 (dentro de `escribirFoto`, antes de `emigrar`) sus propias vistas lentas
 * (`pagina`, `estructura`, `persona`, `animal`, `texto`) y un resumen escalar O(1) para cabecera/serie,
 * empaquetando los sucesos en el mismo formato binario del anillo (`[u32 len LE][v8.serialize]`) bajo un
 * límite explícito de bytes por dueño.
 *
 * Invariantes:
 *  - Commit en 2 fases (`confirmado` / `tentativo`) sincronizado por `CTL.fotoDuenosEntregado` y `CTL.fotoDuenosResync`.
 *  - Si un fotograma completo (`f.completo`) o incremental aborta, `confirmado` queda intacto; solo se descarta `tentativo`.
 *  - Ningún dueño emite `pagina: null` al retirar un chunk: el coordinador decide la conservación/baja de `pagina`
 *    según las claves activas de `mundo.chunks` al cerrar el fotograma (semántica exacta de `fuente.ts`).
 *  - En migraciones/cesiones (`destino >= 0`), `A` no emite bajas y transfiere sus firmas `confirmado`/`tentativo`
 *    al receptor `B`, que las reconcilia en F1 contra el estado ya definitivo del tick anterior.
 *    La base de celdas queda local: el nuevo dueño emite una página entera la primera vez que la escribe.
 */
import { hash } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { serialize } from 'node:v8';
import type { LegacyRecord } from '../../shared/demography.js';
import type {
  VistaAnimalFotograma, VistaPaginaFotograma, VistaPersonaFotograma,
} from '../../shared/fotograma.js';
import type { AnimalSpecies, BlueprintView, StructureView } from '../../shared/life.js';
import type { TechnologyKnowledge } from '../../shared/technology.js';
import type { MemoryView, PersonView, PlaceView, Tile, WorldView } from '../../shared/types.js';
import type { DivineWhisper } from '../../shared/worldmap.js';
import { lecturaResidente } from '../agua.js';
import { especieVisual, projectAnimal } from '../animals.js';
import { demographicTraits } from '../demography.js';
import { parcialDiversidad, reducirDiversidad, type ParcialDiversidad } from '../diversidad.js';
import { escuchaDe } from '../genetics.js';
import { paramsOf } from '../params.js';
import { tecnicaVisible } from '../../shared/tecnica-visible.js';
import { selloObra, vistaEstructuraLenta } from '../materia/piezas.js';
import { leerReceta } from '../materia/proceso.js';
import { projectCraft } from '../projection.js';
import { progresoConstruccion, projectTileWithoutPosition, specialty, proyectarPersonaV23, proyectarAnimalV23, proyectarMundoV23, enriquecerReaccion, enriquecerReacciones, type MundoV23 } from '../proyeccion.js';
import { reaccionObservadaDe, reaccionesObservadasDe } from '../materia/reaccion-observada.js';
import { parcialActividad, parcialTecnicaMundo, perfilActividad, reducirActividad, type ParcialActividad, type ParcialTecnicaMundo } from '../statistics.js';
import type { Person, World } from '../mundo/tipos.js';
import type { OrganismosMundo } from '../soa/organismos-mundo.js';
import { PAGE_SIDE } from '../soa/region.js';
import { residentFastAccess } from '../soa/terreno.js';
import { residentBackingArray } from '../soa/topologia.js';
import { tileLookup } from '../tile-index.js';
import type { CtxLey, CtxLeyMateria } from './acceso.js';
import { Clase, REF_NULA, slotDe, type ChunkId, type Hilo, type Terreno } from './contratos.js';
import type { FotogramaEnCurso, SucesoEnlaceCinta, SucesoFotograma } from './fotograma.js';
import { nuevosDe } from './reunir.js';

/** Tope por defecto de bytes pre-serializados que un dueño puede transferir en un fotograma (por debajo del anillo de 256 MiB). */
export const LIMITE_BYTES_FOTO_DUENO_DEFECTO = 32 * 1024 * 1024;
/** Tope combinado por defecto entre todos los dueños en un fotograma antes de caer al fallback reunido. */
export const LIMITE_BYTES_FOTO_TOTAL_DEFECTO = 128 * 1024 * 1024;

/** Campos de texto de persona que la proyección omite cuando valen `undefined`. */
export const CAMPOS_TEXTO_OPCIONALES = ['recentMemory', 'specialty', 'craftTint', 'craftFocus'] as const;
const CAMPOS_TEXTO_OBLIGATORIOS = ['name', 'color', 'reason', 'need'] as const;
const WORKING_ACTIONS: ReadonlySet<string> = new Set(['gather', 'farm', 'build', 'hunt', 'invent', 'repair', 'research', 'craft', 'forage']);
const PROJECT_ACTIONS: ReadonlySet<string> = new Set(['research', 'craft']);
const SKILLED_ACTIONS: ReadonlySet<string> = new Set(['farm', 'hunt']);
const BLOQUES_VACIOS: readonly Uint8Array[] = Object.freeze([]);
const CAPACIDAD_INICIAL_BLOQUE = 8 * 1024;
const CAPACIDAD_OBJETIVO_BLOQUE = 1024 * 1024;
const CHUNK_OFFSET = 2 ** 21;
const CHUNK_STRIDE = 2 ** 22;
const TIERRA = 1;
const AGUA = 2;

const clamp = (n: number, max = 1): number => Math.max(0, Math.min(max, n));
const distance = (a: { x: number; y: number }, b: { x: number; y: number }): number => Math.hypot(a.x - b.x, a.y - b.y);
const q2 = (n: number): number => Math.round(n * 100) / 100;
const q2opt = <T extends number | undefined>(n: T): T => (typeof n === 'number' ? q2(n) : n) as T;

/** Técnica del fotograma sin `checkpoint`: el punto de control es local al heap del dueño. */
export function sinCheckpointTecnologiaFoto(tech: World['technology'] | undefined): unknown {
  if (!tech) return tech;
  const { checkpoint: _checkpoint, ...resto } = tech;
  return resto;
}

function firmaDeBytes(datos: Uint8Array): Uint8Array {
  const firma = hash('sha256', datos, 'buffer');
  return new Uint8Array(firma.buffer, firma.byteOffset, 16);
}

function igualFirma(a: Uint8Array | undefined, b: Uint8Array): boolean {
  if (!a || a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}

/** Campos escalares de la proyección de cinta. Los opcionales se omiten cuando valen undefined. */
export function mismaCelda(a: VistaPaginaFotograma[number], b: VistaPaginaFotograma[number]): boolean {
  return a.terrain === b.terrain && a.biome === b.biome && a.feature === b.feature && a.species === b.species
    && Object.is(a.elevation, b.elevation) && Object.is(a.moisture, b.moisture) && Object.is(a.food, b.food)
    && Object.is(a.vegetation, b.vegetation) && Object.is(a.growth, b.growth) && Object.is(a.fertility, b.fertility)
    && Object.is(a.wood, b.wood) && Object.is(a.stone, b.stone) && Object.is(a.variety, b.variety)
    && Object.is(a.cultivation, b.cultivation) && Object.is(a.traffic, b.traffic) && Object.is(a.paved, b.paved)
    && Object.is(a.drinkingWater, b.drinkingWater) && Object.is(a.fauna, b.fauna) && Object.is(a.life, b.life);
}

interface FirmaPersona {
  readonly vista: Uint8Array;
  readonly textos: Readonly<Record<string, string>>;
}

interface FirmaAnimal {
  readonly vista: Uint8Array;
  readonly reason: string;
}

/** Estado compacto de cinta que acompaña a un organismo en `MigranteOrganismo` (solo firmas y textos). */
export interface EstadoCintaOrganismo {
  readonly epoca: number;
  readonly resync: number;
  readonly esperadoGen: number;
  readonly confirmado: FirmaPersona | FirmaAnimal | null;
  readonly tentativo?: FirmaPersona | FirmaAnimal | null;
}

/** Estado compacto de cinta que acompaña a un chunk cedido (`destino >= 0`) en `MigranteChunk`. */
export interface EstadoCintaChunk {
  readonly epoca: number;
  readonly resync: number;
  readonly esperadoGen: number;
  readonly estructuras: readonly { id: string; confirmado: Uint8Array | null; tentativo?: Uint8Array | null }[];
  readonly personas: readonly { uid: number; confirmado: FirmaPersona | null; tentativo?: FirmaPersona | null }[];
  readonly animales: readonly { uid: number; confirmado: FirmaAnimal | null; tentativo?: FirmaAnimal | null }[];
}

/** Conteos y sumas del dueño que alimentan las estadísticas de la cinta. */
export interface ResumenStatsDueno {
  readonly population: number;
  readonly hunger: number;
  readonly energy: number;
  readonly fatigue: number;
  readonly thirst: number;
  readonly materials: { wood: number; stone: number };
  readonly actions: Record<string, number>;
  readonly biomes: Record<string, number>;
  readonly features: Record<string, number>;
  readonly generations: Record<string, number>;
  readonly wildlife: Record<string, number>;
  readonly structures: Record<string, number>;
  readonly freshWater: number;
  readonly cultivatedTiles: number;
  readonly trailTiles: number;
  readonly pavedTiles: number;
  readonly polyominoStructures: number;
  readonly synergyLinks: number;
  readonly neighbors: number;
  readonly identities: number;
  readonly protectedCount: number;
  readonly lifeStage: { juvenile: number; adult: number; senescent: number; unknown: number };
}

/** Resumen escalar O(1) del dueño para la cabecera y la serie, medido antes de emigrar. */
export interface ResumenFotoDueno {
  readonly poblacion: number;
  readonly faunaViva: number;
  readonly estructurasVivas: number;
  readonly birthCounter: number;
  readonly discoveredChunks: number;
  readonly settlementCount: number;
  readonly demographyDynamics: World['demographyDynamics'];
  readonly animalDynamics: World['animalDynamics'];
  readonly inventionDynamics: World['inventionDynamics'];
  readonly totals: World['totals'];
  readonly legacy: readonly LegacyRecord[];
  readonly bajasTick: readonly LegacyRecord[];
  readonly nuevos: {
    readonly places: readonly PlaceView[];
    readonly memories: readonly MemoryView[];
    readonly blueprints: readonly BlueprintView[];
    readonly whispers: readonly DivineWhisper[];
  };
  readonly stats: ResumenStatsDueno;
  readonly diversidad?: ParcialDiversidad;
  readonly actividadPracticada?: ParcialActividad;
  /** Observación pública de este dueño; el coordinador elige la más reciente. */
  readonly reaccionObservada?: WorldView['reaccionObservada'];
  readonly reacciones?: WorldView['reacciones'];
  readonly tecnicaMundo?: ParcialTecnicaMundo;
  readonly mundoV23?: MundoV23;
  /** Habitantes con inventario o residuo técnico no vacío antes de `emigrar`, en todos los dueños. */
  readonly actoresConInventario?: readonly {
    readonly id: string;
    readonly x: number;
    readonly y: number;
    readonly technology: Pick<TechnologyKnowledge, 'items' | 'residue'>;
  }[];
}

/** Animal propio cuya posición tras F6 `aplicar('C')` cayó en un chunk ajeno (para sincronizar destino sin reunir). */
export interface CruceFaunaSaliente {
  readonly key: string;
  readonly indice: number;
  readonly especie: AnimalSpecies;
}

/** Página sucia con cruce de fauna entrante admitido en F5: el coordinador le aplica las llegadas F6 antes de emitirla. */
export interface PaginaPendienteCruce {
  readonly key: string;
  readonly celdas: Omit<Tile, 'x' | 'y' | 'mat' | 'T'>[];
}

/** Parte de fotograma de un dueño: bloques de altas y bajas, páginas escritas y el resumen, o el aviso de desborde. */
export interface ParteFotoDueno {
  readonly hilo: Hilo;
  readonly tick: number;
  readonly desbordado: boolean;
  readonly compatFallback: boolean;
  readonly trasFallback: boolean;
  readonly bytes: number;
  readonly bajasBloques: readonly Uint8Array[];
  readonly altasBloques: readonly Uint8Array[];
  readonly paginasEscritas: readonly string[];
  readonly estructurasAltasIds: readonly string[];
  readonly estructurasBajasIds: readonly string[];
  readonly crucesFaunaSalientes: readonly CruceFaunaSaliente[];
  readonly paginasPendientesCruce: readonly PaginaPendienteCruce[];
  readonly resumen: ResumenFotoDueno | null;
}

/** Partes de todos los dueños, la cabecera y las claves de chunk con las que el coordinador cierra el fotograma. */
export interface LoteFotoDuenos {
  readonly hilos: number;
  readonly cabecera: World;
  readonly partes: readonly ParteFotoDueno[];
  readonly clavesActivas: ReadonlySet<string>;
  readonly chunksActivos: readonly ChunkId[];
  readonly conCaras: boolean;
  readonly limiteBytesTotal: number;
  readonly bajasConfirmadas: readonly LegacyRecord[];
  readonly altasTick?: ReadonlyMap<number, string>;
}

/** Contadores de diagnóstico de la emisión por dueño (límites, abortos, bytes). No alteran la física. */
export interface TrazaFotogramaDuenos {
  emitidos: number;
  fallbacksLimite: number;
  fallbacksCompat: number;
  abortos: number;
  completosAbortados: number;
  reunionesEvitadas: number;
  bytesEmitidos: number;
  migrantesTransferidos: number;
}

/** Traza de fotograma con todos los contadores en cero. */
export function trazaFotogramaDuenosVacia(): TrazaFotogramaDuenos {
  return {
    emitidos: 0, fallbacksLimite: 0, fallbacksCompat: 0, abortos: 0,
    completosAbortados: 0, reunionesEvitadas: 0, bytesEmitidos: 0, migrantesTransferidos: 0,
  };
}

interface ConfirmadoDueno {
  epoca: number;
  readonly personas: Map<number, FirmaPersona>;
  readonly animales: Map<number, FirmaAnimal>;
  readonly estructuras: Map<string, Uint8Array>;
  readonly paginas: Map<string, VistaPaginaFotograma>;
}

interface TentativoDueno {
  readonly tick: number;
  readonly epoca: number;
  readonly resync: number;
  readonly esperadoGen: number;
  readonly reemplazaConfirmado: boolean;
  readonly personas: Map<number, FirmaPersona | null>;
  readonly animales: Map<number, FirmaAnimal | null>;
  readonly estructuras: Map<string, Uint8Array | null>;
  readonly paginas: Map<string, VistaPaginaFotograma | null>;
}

interface PresupuestoEmpaquetado {
  readonly limite: number;
  usados: number;
  desbordado: boolean;
}

class EmpaquetadorSucesos {
  readonly #bloques: Uint8Array[] = [];
  #actual: { bytes: Uint8Array; cabecera: DataView } | null = null;
  #usadosBloque = 0;
  #capacidadSiguiente = CAPACIDAD_INICIAL_BLOQUE;

  constructor(readonly presupuesto: PresupuestoEmpaquetado) {}

  agregarBytes(cuerpo: Uint8Array): boolean {
    if (this.presupuesto.desbordado) return false;
    const total = 4 + cuerpo.byteLength;
    if (cuerpo.byteLength > 0xffffffff || this.presupuesto.usados + total > this.presupuesto.limite) {
      this.presupuesto.desbordado = true;
      return false;
    }
    let bloque = this.#actual;
    if (!bloque || this.#usadosBloque + total > bloque.bytes.byteLength) {
      this.#cerrarBloque();
      const capacidad = Math.min(this.presupuesto.limite - this.presupuesto.usados, Math.max(total, this.#capacidadSiguiente));
      const buffer = new ArrayBuffer(capacidad);
      bloque = this.#actual = { bytes: new Uint8Array(buffer), cabecera: new DataView(buffer) };
      if (capacidad <= CAPACIDAD_OBJETIVO_BLOQUE) {
        this.#capacidadSiguiente = Math.min(capacidad * 2, CAPACIDAD_OBJETIVO_BLOQUE);
      }
    }
    bloque.cabecera.setUint32(this.#usadosBloque, cuerpo.byteLength, true);
    bloque.bytes.set(cuerpo, this.#usadosBloque + 4);
    this.#usadosBloque += total;
    this.presupuesto.usados += total;
    return true;
  }

  agregar(suceso: SucesoEnlaceCinta): boolean {
    if (this.presupuesto.desbordado) return false;
    return this.agregarBytes(serialize(suceso));
  }

  #cerrarBloque(): void {
    if (!this.#actual) return;
    const { bytes } = this.#actual;
    // La vista debe cubrir el buffer entero para cederlo sin copiar en el transporte.
    const usados = this.#usadosBloque;
    this.#bloques.push(usados === bytes.byteLength ? bytes : bytes.slice(0, usados));
    this.#actual = null;
    this.#usadosBloque = 0;
  }

  sellar(): readonly Uint8Array[] {
    this.#cerrarBloque();
    return this.#bloques;
  }
}

function proyectarPersonaLenta(world: World, p: Person, cuerpo: ReturnType<typeof paramsOf>['cuerpo']): {
  vista: VistaPersonaFotograma;
  textos: Record<string, string>;
} {
  const life = demographicTraits(p.genome, cuerpo);
  const vista: VistaPersonaFotograma = {
    id: p.id, role: p.role,
    fatigue: q2(p.fatigue),
    traits: { ...p.traits }, escucha: escuchaDe(p.genome),
    skills: { ...p.skills }, materials: { ...p.materials },
    perfilActividad: perfilActividad(p),
    controlMode: p.controlMode, blueprintId: p.blueprintId ?? null,
    target: { x: p.target.x, y: p.target.y },
    foodReserve: q2opt(p.inventory), foodReserveCapacity: 0.25,
    working: !!p.technology.waterPreparation || WORKING_ACTIONS.has(p.action) && distance(p, p.target) < 0.5,
    workProgress: p.technology.waterPreparation
      ? clamp(((p.technology.items.find(item => item.id === p.technology.waterPreparation!.itemId)?.contents?.water ?? 0) - p.technology.waterPreparation.initialQuanta) / (p.technology.waterPreparation.targetQuanta - p.technology.waterPreparation.initialQuanta))
      : PROJECT_ACTIONS.has(p.action)
        ? (p.technology.project ? clamp(p.technology.project.progress / p.technology.project.requiredWork) : 0)
        : p.action === 'build'
          ? progresoConstruccion(world, p)
          : clamp(p.work / (p.action === 'invent' ? 60 : p.action === 'repair' ? 30 : SKILLED_ACTIONS.has(p.action) ? Math.ceil(45 * (1 - (p.skills[p.action] ?? 0) * 0.25)) : Math.ceil(18 * (1 - (p.skills[p.action] ?? 0) * 0.25)))),
    vitality: q2opt(p.demography.vitality),
    continuityProtected: p.role !== 'neighbor',
    lifeStage: p.demography.age < life.maturityAge ? 'juvenile' : p.demography.age < life.senescenceStart ? 'adult' : 'senescent',
    genome: { generation: p.genome.generation, parents: [...p.genome.parents], learningRate: p.genome.learningRate, cooperation: p.genome.cooperation, mutations: p.genome.mutations },
    age: world.tick - p.bornAt, communityId: p.communityId, culture: { ...p.culture },
    ...(p.compounds?.length ? { compounds: p.compounds.map(comp => ({ ...comp, composition: { ...comp.composition }, properties: { ...comp.properties } })) } : {}),
  };
  const craftHolder = {} as PersonView;
  projectCraft(p, craftHolder);
  const textos: Record<string, string> = {
    name: p.name, color: p.color, reason: p.reason, need: p.need,
    specialty: specialty(p),
  };
  if (p.recentMemory != null) textos.recentMemory = p.recentMemory;
  if (craftHolder.craftTint != null) textos.craftTint = craftHolder.craftTint;
  if (craftHolder.craftFocus != null) textos.craftFocus = craftHolder.craftFocus;
  return { vista, textos };
}

function proyectarAnimalLento(animal: World['animals'][number], tick: number): {
  vista: VistaAnimalFotograma;
  reason: string;
} {
  const a = projectAnimal(animal, tick);
  a.fatigue = q2(a.fatigue);
  if (a.reproReserve !== undefined) a.reproReserve = q2(a.reproReserve);
  if (a.age !== undefined) a.age = Math.floor(a.age / 20) * 20;
  const { reason, x: _x, y: _y, action: _accion, energy: _energia, hunger: _hambre, thirst: _sed, health: _salud, ...vista } = a;
  return { vista, reason };
}

function esCompatRemoto(
  hilo: Hilo,
  m: World,
  tecnologiaInicial: unknown,
  quimicaInicial: unknown,
  personasVivas: readonly Person[],
  estructurasVivas: readonly StructureView[],
): boolean {
  if (hilo === 0) return false;
  if (!isDeepStrictEqual(sinCheckpointTecnologiaFoto(m.technology), tecnologiaInicial)) return true;
  for (const p of personasVivas) {
    if (p.compounds?.length) return true;
  }
  for (const s of estructurasVivas) {
    if (s.installed?.length || s.storedCompounds?.length) return true;
  }
  if (m.chemistry !== undefined || quimicaInicial !== undefined) {
    if (!isDeepStrictEqual(m.chemistry, quimicaInicial)) return true;
  }
  return false;
}

const SELLO_IDS = new Uint32Array(32);
const SELLO_Q = new Float64Array(32);

function selloLote(c: CtxLeyMateria, lote: number): string {
  if (lote < 0 || !c.materia.propio(lote)) return `${lote}:-`;
  const n = c.materia.especies(lote, SELLO_IDS, SELLO_Q);
  let s = `${lote}:${c.materia.calor(lote)}#${n}:`;
  for (let i = 0; i < n && i < SELLO_IDS.length; i++) s += `${SELLO_IDS[i]}=${SELLO_Q[i]},`;
  return s;
}

function selloCuerpoPersona(c: CtxLey, p: Person): string {
  let s = '';
  if (p.cuerpo && 'materia' in c && (c as CtxLeyMateria).materia) {
    const m = c as CtxLeyMateria, cu = p.cuerpo;
    s += `${cu.plantilla}|${selloLote(m, cu.tejido)}|${selloLote(m, cu.reserva)}|${selloLote(m, cu.digestivo)}`;
    if (cu.gestacion) s += `|g:${cu.gestacion.otro}:${selloLote(m, cu.gestacion.embrion)}`;
    if (p.carga?.length) {
      s += `|c:${p.carga.length}`;
      for (const l of p.carga) s += `:${selloLote(m, l)}`;
    }
  }
  if (p.crianza) s += `|cr:${p.crianza.madurez}:${p.crianza.cuidadores.join(',')}`;
  return s;
}

function selloCuerpoAnimal(c: CtxLey, a: World['animals'][number]): string {
  let s = '';
  if (a.cuerpo && 'materia' in c && (c as CtxLeyMateria).materia) {
    const m = c as CtxLeyMateria, cu = a.cuerpo;
    s += `${cu.plantilla}|${selloLote(m, cu.tejido)}|${selloLote(m, cu.reserva)}|${selloLote(m, cu.digestivo)}`;
    if (cu.gestacion) s += `|g:${cu.gestacion.otro}:${selloLote(m, cu.gestacion.embrion)}`;
  }
  const fa = a.fauna;
  if (fa) s += `|f:${fa.miedo}:${fa.persigue}:${fa.huyeDe}:${fa.extraido?.que ?? ''}:${fa.extraido?.tick ?? -1}:${fa.extraido?.por ?? -1}`;
  return s;
}

/** Emite las vistas lentas de un dueño en F6 y reconcilia el commit en dos fases (`confirmado` / `tentativo`). */
export class EmisorFotoDueno {
  readonly #limiteBytes: number;
  readonly #tecnologiaInicial: unknown;
  readonly #quimicaInicial: unknown;
  readonly #baseListas: {
    readonly places: readonly PlaceView[];
    readonly memories: readonly MemoryView[];
    readonly blueprints: readonly BlueprintView[];
    readonly whispers: readonly DivineWhisper[];
  };
  readonly #confirmado: ConfirmadoDueno = {
    epoca: -1,
    personas: new Map(),
    animales: new Map(),
    estructuras: new Map(),
    paginas: new Map(),
  };
  #tentativo: TentativoDueno | null = null;
  /** Piezas ya proyectadas. El sello solo mira los lotes de esa obra; si no cambia, no se vuelve a leer la vista. */
  #obras = new Map<string, { sello: string; condition: number; water: number; food: number; uses: number; vista: StructureView }>();
  /** Vistas V23 cacheadas por uid (sello por lotes sin llamar a `materia.vista` si el cuerpo no cambió). */
  #personasV23 = new Map<number, { sello: string; vista: ReturnType<typeof proyectarPersonaV23> }>();
  #animalesV23 = new Map<number, { sello: string; vista: ReturnType<typeof proyectarAnimalV23> }>();
  #resyncVisto = 0;
  #trasFallback = false;

  /** Diagnóstico acotado del acumulador de vistas, sin exponer las piezas ni las firmas. */
  get obrasEnCache(): number { return this.#obras.size; }

  constructor(cabecera: World, opciones: { limiteBytes?: number } = {}) {
    this.#limiteBytes = Math.max(1, opciones.limiteBytes ?? LIMITE_BYTES_FOTO_DUENO_DEFECTO);
    this.#tecnologiaInicial = sinCheckpointTecnologiaFoto(structuredClone(cabecera.technology));
    this.#quimicaInicial = structuredClone(cabecera.chemistry);
    this.#baseListas = {
      places: structuredClone(cabecera.places),
      memories: structuredClone(cabecera.memories),
      blueprints: structuredClone(cabecera.blueprints),
      whispers: structuredClone(cabecera.whispers ?? []),
    };
  }

  /** Reconcilia el último `tentativo` contra `genEntregado` y `resync` publicados en `control`.
   * Si `incluirTickActual` es `false` (durante `emigrar` del mismo tick), deja intacto un `tentativo` aún en vuelo. */
  reconciliar(tickActual: number, epoca: number, genEntregado: number, resync: number, incluirTickActual = true): void {
    if (this.#confirmado.epoca !== epoca) {
      this.#confirmado.epoca = epoca;
      this.#confirmado.personas.clear();
      this.#confirmado.animales.clear();
      this.#confirmado.estructuras.clear();
      this.#confirmado.paginas.clear();
      this.#obras.clear();
      this.#personasV23.clear();
      this.#animalesV23.clear();
      this.#tentativo = null;
      this.#resyncVisto = resync;
      this.#trasFallback = false;
      return;
    }
    const t = this.#tentativo;
    if (t && (incluirTickActual || t.tick < tickActual)) {
      if (t.epoca === epoca && t.resync === resync && genEntregado >= t.esperadoGen) {
        this.#aplicarTentativo(t);
        this.#trasFallback = false;
      }
      // Si abortó (`genEntregado < t.esperadoGen`) —incluso si `t.reemplazaConfirmado` (f.completo)—
      // descartamos solo `t` y conservamos `#confirmado` íntegro.
      this.#tentativo = null;
    }
    if (resync !== this.#resyncVisto) {
      if (this.#tentativo && this.#tentativo.resync !== resync) this.#tentativo = null;
      this.#resyncVisto = resync;
      this.#trasFallback = true;
    }
  }

  #aplicarTentativo(t: TentativoDueno): void {
    if (t.reemplazaConfirmado) {
      this.#confirmado.personas.clear();
      this.#confirmado.animales.clear();
      this.#confirmado.estructuras.clear();
      this.#confirmado.paginas.clear();
    }
    for (const [uid, f] of t.personas) if (f === null) this.#confirmado.personas.delete(uid); else this.#confirmado.personas.set(uid, f);
    for (const [uid, f] of t.animales) if (f === null) this.#confirmado.animales.delete(uid); else this.#confirmado.animales.set(uid, f);
    for (const [id, f] of t.estructuras) if (f === null) this.#confirmado.estructuras.delete(id); else this.#confirmado.estructuras.set(id, f);
    for (const [key, f] of t.paginas) if (f === null) this.#confirmado.paginas.delete(key); else this.#confirmado.paginas.set(key, f);
  }

  /** Obra con piezas: relee los lotes solo si su composición o su calor cambiaron. */
  #vistaEstructura(c: CtxLey, s: StructureView): StructureView {
    if (!('materia' in c) || !(c as CtxLeyMateria).materia) return s;
    const ley = c as CtxLeyMateria;
    const sello = selloObra(ley, s);
    if (!sello) { this.#obras.delete(s.id); return c.params.v23.obra ? { ...s, piezas: [] } : s; }
    const previa = this.#obras.get(s.id);
    if (previa && previa.sello === sello && previa.condition === s.condition && previa.water === s.water && previa.food === s.food && previa.uses === s.uses) return previa.vista;
    const vista = vistaEstructuraLenta(ley, s);
    this.#obras.set(s.id, { sello, condition: s.condition, water: s.water, food: s.food, uses: s.uses, vista });
    return vista;
  }

  /** F6 (`escribirFoto`, tras `escribirFotograma` exitoso y antes de `emigrar`): produce el lote del dueño. */
  emitir(
    c: CtxLey,
    f: FotogramaEnCurso,
    chunksEscritos: readonly ChunkId[],
    organismos: OrganismosMundo,
    paginaDeCoord: (px: number, py: number) => ChunkId,
    genEntregado: number,
    resync: number,
    conCaras: boolean,
    crucesFaunaEntrantes: ReadonlySet<ChunkId> = new Set(),
  ): ParteFotoDueno {
    this.reconciliar(c.tick, f.epoca, genEntregado, resync, true);
    const m = c.mundo, t = c.terreno, w = c.escritura;
    const vivo = w.u8('vivo'), dueno = w.i32('dueno'), paginaDe = w.i32('chunk');
    const hayRetiradas = c.chunks.some(chunk => c.retiraChunk(chunk));
    const retiraPos = hayRetiradas ? (x: number, y: number): boolean => {
      const ch = paginaDeCoord(x >> 4, y >> 4);
      return ch >= 0 && c.retiraChunk(ch);
    } : undefined;

    const personasVivas: Person[] = [];
    for (const [s, p] of organismos.personas.mapa) {
      if (p.uid === undefined || dueno[s] !== c.hilo || vivo[s] !== 1) continue;
      personasVivas.push(p as Person);
    }
    const animalesVivos: World['animals'] = [];
    for (const a of m.animals) {
      if (a.uid === undefined) continue;
      const ref = organismos.fauna.ref(a);
      if (ref === REF_NULA) continue;
      const s = slotDe(ref);
      if (dueno[s] !== c.hilo || vivo[s] !== 1 || c.retiraChunk(paginaDe[s]!)) continue;
      animalesVivos.push(a);
    }
    const estructurasVivas: StructureView[] = [];
    for (const s of m.structures) {
      if (retiraPos?.(s.x, s.y)) continue;
      estructurasVivas.push(s);
    }
    const obrasVivas = new Set(estructurasVivas.map(s => s.id));
    for (const id of this.#obras.keys()) if (!obrasVivas.has(id)) this.#obras.delete(id);

    const compatFallback = esCompatRemoto(c.hilo, m, this.#tecnologiaInicial, this.#quimicaInicial, personasVivas, estructurasVivas);
    if (compatFallback) {
      // No creamos tentativo: el coordinador caerá a `#reunirMundo()` y avanzará `resync` si confirma.
      return {
        hilo: c.hilo, tick: c.tick, desbordado: false, compatFallback: true, trasFallback: this.#trasFallback,
        bytes: 0, bajasBloques: BLOQUES_VACIOS, altasBloques: BLOQUES_VACIOS,
        paginasEscritas: [], estructurasAltasIds: [], estructurasBajasIds: [],
        crucesFaunaSalientes: [], paginasPendientesCruce: [], resumen: null,
      };
    }

    const completo = f.completo;
    const trasFallback = this.#trasFallback;
    const emitirTodo = completo || trasFallback;
    const presupuesto: PresupuestoEmpaquetado = { limite: this.#limiteBytes, usados: 0, desbordado: false };
    const bajas = new EmpaquetadorSucesos(presupuesto);
    const altas = new EmpaquetadorSucesos(presupuesto);
    const tentativo: TentativoDueno = {
      tick: c.tick, epoca: f.epoca, resync, esperadoGen: genEntregado + 1,
      reemplazaConfirmado: completo || trasFallback,
      personas: new Map(), animales: new Map(), estructuras: new Map(), paginas: new Map(),
    };
    const paginasEscritas: string[] = [];
    const estructurasAltasIds: string[] = [];
    const estructurasBajasIds: string[] = [];

    // 1. Estructuras (en orden estable local)
    const idsEstructurasVivas = new Set<string>();
    for (const s of estructurasVivas) {
      idsEstructurasVivas.add(s.id);
      const suceso: SucesoFotograma = { tipo: 'estructura', id: s.id, vista: this.#vistaEstructura(c, s) };
      const bytes = serialize(suceso);
      const firma = firmaDeBytes(bytes);
      const previa = emitirTodo ? undefined : this.#confirmado.estructuras.get(s.id);
      if (emitirTodo || !igualFirma(previa, firma)) {
        if (!altas.agregarBytes(bytes)) break;
      }
      if (emitirTodo || !this.#confirmado.estructuras.has(s.id)) estructurasAltasIds.push(s.id);
      tentativo.estructuras.set(s.id, firma);
    }
    if (!presupuesto.desbordado && !emitirTodo) {
      for (const id of this.#confirmado.estructuras.keys()) {
        if (idsEstructurasVivas.has(id)) continue;
        if (!bajas.agregar({ tipo: 'estructura', id, vista: null })) break;
        estructurasBajasIds.push(id);
        tentativo.estructuras.set(id, null);
      }
    }

    // 2. Personas + textos
    const cuerpo = paramsOf(m).cuerpo;
    const uidsPersonasVivas = new Set<number>();
    if (!presupuesto.desbordado) {
      for (const p of personasVivas) {
        const uid = p.uid!;
        uidsPersonasVivas.add(uid);
        const { vista, textos } = proyectarPersonaLenta(m, p, cuerpo);
        const selloP = selloCuerpoPersona(c, p);
        const cacheP = this.#personasV23.get(uid);
        const v23P = cacheP && cacheP.sello === selloP ? cacheP.vista : proyectarPersonaV23(c, p);
        if (!cacheP || cacheP.sello !== selloP) this.#personasV23.set(uid, { sello: selloP, vista: v23P });
        Object.assign(vista, v23P);
        if (p.technology.tecnica) vista.tecnicaVista = tecnicaVisible(p.technology.tecnica, id => leerReceta(c.globales.registro, id));
        const suceso: SucesoFotograma = { tipo: 'persona', id: String(uid), vista };
        const bytes = serialize(suceso);
        const firmaVista = firmaDeBytes(bytes);
        const previa = emitirTodo ? undefined : this.#confirmado.personas.get(uid);
        if (emitirTodo || !igualFirma(previa?.vista, firmaVista)) {
          if (!altas.agregarBytes(bytes)) break;
        }
        const textosPrevios = previa?.textos;
        let cambios: Record<string, string> | undefined;
        for (const campo of CAMPOS_TEXTO_OBLIGATORIOS) {
          const valor = textos[campo]!;
          if (emitirTodo || textosPrevios?.[campo] !== valor) {
            (cambios ??= {})[campo] = valor;
          }
        }
        for (const campo of CAMPOS_TEXTO_OPCIONALES) {
          const valor = textos[campo];
          if (valor !== undefined) {
            if (emitirTodo || textosPrevios?.[campo] !== valor) {
              (cambios ??= {})[campo] = valor;
            }
          } else if (!completo && (trasFallback || textosPrevios?.[campo] !== undefined)) {
            if (!bajas.agregar({ tipo: 'texto', uid, campo, valor: null })) break;
          }
        }
        if (presupuesto.desbordado) break;
        if (cambios && !altas.agregar({ tipo: 'textosPersona', uid, textos: cambios })) break;
        tentativo.personas.set(uid, { vista: firmaVista, textos });
      }
    }
    // Bajas de personas: `vista.ts:149-150` las poda automáticamente desde `f.organismos`;
    // aquí solo se marcan en `tentativo` para limpiar `#confirmado` al confirmar.
    if (!presupuesto.desbordado && !emitirTodo) {
      for (const uid of this.#confirmado.personas.keys()) {
        if (!uidsPersonasVivas.has(uid)) tentativo.personas.set(uid, null);
      }
    }

    for (const uid of this.#personasV23.keys()) if (!uidsPersonasVivas.has(uid)) this.#personasV23.delete(uid);

    // 3. Animales + texto `reason`
    const uidsAnimalesVivos = new Set<number>();
    if (!presupuesto.desbordado) {
      for (const a of animalesVivos) {
        const uid = a.uid!;
        uidsAnimalesVivos.add(uid);
        const { vista, reason } = proyectarAnimalLento(a, m.tick);
        const selloA = selloCuerpoAnimal(c, a);
        const cacheA = this.#animalesV23.get(uid);
        const v23A = cacheA && cacheA.sello === selloA ? cacheA.vista : proyectarAnimalV23(c, a);
        if (!cacheA || cacheA.sello !== selloA) this.#animalesV23.set(uid, { sello: selloA, vista: v23A });
        Object.assign(vista, v23A);
        const suceso: SucesoFotograma = { tipo: 'animal', id: String(uid), vista };
        const bytes = serialize(suceso);
        const firmaVista = firmaDeBytes(bytes);
        const previa = emitirTodo ? undefined : this.#confirmado.animales.get(uid);
        if (emitirTodo || !igualFirma(previa?.vista, firmaVista)) {
          if (!altas.agregarBytes(bytes)) break;
        }
        if (emitirTodo || previa?.reason !== reason) {
          if (!altas.agregar({ tipo: 'texto', uid, campo: 'reason', valor: reason })) break;
        }
        tentativo.animales.set(uid, { vista: firmaVista, reason });
      }
    }
    if (!presupuesto.desbordado && !emitirTodo) {
      for (const uid of this.#confirmado.animales.keys()) {
        if (!uidsAnimalesVivos.has(uid)) tentativo.animales.set(uid, null);
      }
    }

    for (const uid of this.#animalesV23.keys()) if (!uidsAnimalesVivos.has(uid)) this.#animalesV23.delete(uid);

    // 4. Páginas escritas en `f.paginas` por este dueño (conservando en `#confirmado.paginas` las no sucias;
    //    la baja `pagina: null` la decide el coordinador según `mundo.chunks` / claves activas).
    //    Con `v23.fauna`, `aplicar('C')` en F6 pudo mover fauna tras el `syncFauna` de F5: recalculamos conteo y
    //    especie visual mínima desde las posiciones exactas publicadas (`animalesVivos`), difiriendo al coordinador
    //    solo las páginas sucias que admitieron un cruce entrante en F5.
    const conFaunaV23 = paramsOf(m).v23.fauna;
    const faunaLocal = conFaunaV23 ? new Map<number, { count: number; species: AnimalSpecies }>() : undefined;
    const crucesFaunaSalientes: CruceFaunaSaliente[] = [];
    const paginasPendientesCruce: PaginaPendienteCruce[] = [];
    if (conFaunaV23 && faunaLocal && !presupuesto.desbordado) {
      for (const a of animalesVivos) {
        const celda = t.celda(a.x, a.y);
        if (celda < 0) {
          // Posición fuera de celdas residentes: fail-closed al camino reunido.
          return {
            hilo: c.hilo, tick: c.tick, desbordado: false, compatFallback: true, trasFallback,
            bytes: 0, bajasBloques: BLOQUES_VACIOS, altasBloques: BLOQUES_VACIOS,
            paginasEscritas: [], estructurasAltasIds: [], estructurasBajasIds: [],
            crucesFaunaSalientes: [], paginasPendientesCruce: [], resumen: null,
          };
        }
        const ch = t.chunkDe(celda);
        if (c.retiraChunk(ch)) continue;
        const indice = celda & 255;
        const especie = especieVisual(a.species);
        if (t.duenoChunk[ch] === c.hilo) {
          const prev = faunaLocal.get(celda);
          if (prev) {
            prev.count++;
            if (especie < prev.species) prev.species = especie;
          } else {
            faunaLocal.set(celda, { count: 1, species: especie });
          }
        } else {
          crucesFaunaSalientes.push({ key: `${t.paginaX[ch]},${t.paginaY[ch]}`, indice, especie });
        }
      }
      if (crucesFaunaSalientes.length > 0) {
        const bytesCruces = serialize(crucesFaunaSalientes).byteLength;
        if (presupuesto.usados + bytesCruces > presupuesto.limite) presupuesto.desbordado = true;
        else presupuesto.usados += bytesCruces;
      }
    }

    if (!presupuesto.desbordado && chunksEscritos.length > 0) {
      const tileIn = tileLookup(m.tiles), fast = residentFastAccess(m.tiles);
      for (const chunk of chunksEscritos) {
        const px = t.paginaX[chunk]!, py = t.paginaY[chunk]!, key = `${px},${py}`;
        paginasEscritas.push(key);
        const celdas: Omit<Tile, 'x' | 'y' | 'mat' | 'T'>[] = [];
        const baseCelda = chunk << 8;
        for (let y = py * PAGE_SIDE, indice = 0; y < (py + 1) * PAGE_SIDE; y++) {
          for (let x = px * PAGE_SIDE; x < (px + 1) * PAGE_SIDE; x++, indice++) {
            const tile = tileIn(x, y);
            if (!tile) throw new Error(`Falta la tesela ${x},${y} de la página del fotograma.`);
            const celda = projectTileWithoutPosition(tile, fast);
            if (faunaLocal) {
              const fCelda = faunaLocal.get(baseCelda + indice);
              if (fCelda) { celda.fauna = fCelda.count; celda.species = fCelda.species; }
              else { delete celda.fauna; celda.species = undefined; }
            }
            celdas.push(celda);
          }
        }
        if (conFaunaV23 && crucesFaunaEntrantes.has(chunk)) {
          const bytesPendiente = 4 + serialize({ tipo: 'pagina', id: key, vista: celdas } as SucesoFotograma).byteLength;
          if (presupuesto.usados + bytesPendiente > presupuesto.limite) {
            presupuesto.desbordado = true;
            break;
          }
          presupuesto.usados += bytesPendiente;
          paginasPendientesCruce.push({ key, celdas });
          // El coordinador emite la página ya parcheada con los cruces entrantes; invalidamos la firma local.
          tentativo.paginas.set(key, null);
        } else {
          const previa = emitirTodo ? undefined : this.#confirmado.paginas.get(key);
          if (previa) {
            const cambios: [number, VistaPaginaFotograma[number]][] = [];
            for (let i = 0; i < celdas.length; i++) {
              if (!mismaCelda(previa[i]!, celdas[i]!)) cambios.push([i, celdas[i]!]);
              else celdas[i] = previa[i]!;
            }
            if (!cambios.length) continue;
            if (cambios.length * 2 < celdas.length) {
              if (!altas.agregar({ tipo: 'parchePagina', id: key, celdas: cambios })) break;
              tentativo.paginas.set(key, celdas);
              continue;
            }
          }
          if (!altas.agregar({ tipo: 'pagina', id: key, vista: celdas })) break;
          tentativo.paginas.set(key, celdas);
        }
      }
    }

    if (presupuesto.desbordado) {
      // Límite de transferencia rebasado: no tocamos `#confirmado` ni guardamos `#tentativo`.
      return {
        hilo: c.hilo, tick: c.tick, desbordado: true, compatFallback: false, trasFallback,
        bytes: 0, bajasBloques: BLOQUES_VACIOS, altasBloques: BLOQUES_VACIOS,
        paginasEscritas: [], estructurasAltasIds: [], estructurasBajasIds: [],
        crucesFaunaSalientes: [], paginasPendientesCruce: [], resumen: null,
      };
    }

    const resumen = this.#resumenDueno(c, personasVivas, animalesVivos, estructurasVivas, retiraPos, conCaras);
    // También los lotes visibles y la atmósfera están sujetos al presupuesto de transferencia.
    presupuesto.usados += serialize(resumen).byteLength;
    if (presupuesto.usados > presupuesto.limite) return {
      hilo: c.hilo, tick: c.tick, desbordado: true, compatFallback: false, trasFallback,
      bytes: 0, bajasBloques: BLOQUES_VACIOS, altasBloques: BLOQUES_VACIOS,
      paginasEscritas: [], estructurasAltasIds: [], estructurasBajasIds: [],
      crucesFaunaSalientes: [], paginasPendientesCruce: [], resumen: null,
    };
    const bajasBloques = bajas.sellar();
    const altasBloques = altas.sellar();
    this.#tentativo = tentativo;
    return {
      hilo: c.hilo, tick: c.tick, desbordado: false, compatFallback: false, trasFallback,
      bytes: presupuesto.usados,
      bajasBloques, altasBloques,
      paginasEscritas, estructurasAltasIds, estructurasBajasIds,
      crucesFaunaSalientes, paginasPendientesCruce,
      resumen,
    };
  }

  #resumenDueno(
    c: CtxLey,
    personasVivas: readonly Person[],
    animalesVivos: World['animals'],
    estructurasVivas: readonly StructureView[],
    retiraPos: ((x: number, y: number) => boolean) | undefined,
    conCaras: boolean,
  ): ResumenFotoDueno {
    const m = c.mundo, cuerpo = paramsOf(m).cuerpo;
    // Las piezas de estructuras ya usan la caché #obras. Los lotes visibles y el aire se proyectan en cada fotograma: antes se
    // guardaban bajo un sello de todos los lotes del dueño, pero cualquier cambio de temperatura lo invalidaba en cada paso
    // (0 aciertos en 100 pasos de cada uno de los 16 dueños del mundo V30.1 maduro) y armarlo costaba más que proyectar.
    const { lotes, sustancias, aire } = proyectarMundoV23(c, []);
    const actions: Record<string, number> = {}, biomes: Record<string, number> = {}, features: Record<string, number> = {};
    const generations: Record<string, number> = {}, wildlife: Record<string, number> = {}, structures: Record<string, number> = {};
    const materials = { wood: 0, stone: 0 };
    const lifeStage = { juvenile: 0, adult: 0, senescent: 0, unknown: 0 };
    let hunger = 0, energy = 0, fatigue = 0, thirst = 0;
    let neighbors = 0, identities = 0, protectedCount = 0;
    for (const p of personasVivas) {
      hunger += p.hunger; energy += p.energy; fatigue += p.fatigue; thirst += p.thirst;
      actions[p.action] = (actions[p.action] ?? 0) + 1;
      generations[p.genome.generation] = (generations[p.genome.generation] ?? 0) + 1;
      materials.wood += p.materials.wood; materials.stone += p.materials.stone;
      if (p.role === 'neighbor') {
        neighbors++;
        const traits = demographicTraits(p.genome, cuerpo);
        const age = p.demography.age;
        if (typeof age !== 'number') lifeStage.unknown++;
        else if (age < traits.maturityAge) lifeStage.juvenile++;
        else if (age < traits.senescenceStart) lifeStage.adult++;
        else lifeStage.senescent++;
      } else {
        identities++; protectedCount++;
      }
    }

    let freshWater = 0, cultivatedTiles = 0, trailTiles = 0, pavedTiles = 0;
    const tiles = residentBackingArray(m.tiles), lectura = lecturaResidente(m.tiles);
    if (lectura) {
      const { fast, cells } = lectura;
      const biomeArr = fast.biomeArr, featureArr = fast.featureArr, waterArr = fast.drinkingWaterArr;
      const cultArr = fast.cultivationArr, trafficArr = fast.trafficArr;
      const biomeNames = fast.BIOME_NAMES, featureNames = fast.FEATURE_NAMES;
      for (let i = 0; i < tiles.length; i++) {
        const tile = tiles[i]!;
        if (retiraPos?.(tile.x, tile.y)) continue;
        if ((tile.paved ?? 0) >= 0.5) pavedTiles++;
        const cell = cells[i]!;
        if (cell >= 0) {
          const bcode = biomeArr[cell]!, biome = bcode ? biomeNames[bcode - 1]! : 'grassland';
          const fcode = featureArr[cell]!, feature = fcode ? featureNames[fcode - 1]! : 'none';
          biomes[biome] = (biomes[biome] ?? 0) + 1;
          features[feature] = (features[feature] ?? 0) + 1;
          const water = waterArr[cell]!;
          freshWater += water === water ? water : 0;
          if (cultArr[cell]! > 0.1) cultivatedTiles++;
          if (trafficArr[cell]! > 0.15) trailTiles++;
        } else {
          const biome = tile.biome ?? 'grassland', feature = tile.feature ?? 'none';
          biomes[biome] = (biomes[biome] ?? 0) + 1;
          features[feature] = (features[feature] ?? 0) + 1;
          freshWater += tile.drinkingWater ?? 0;
          if ((tile.cultivation ?? 0) > 0.1) cultivatedTiles++;
          if ((tile.traffic ?? 0) > 0.15) trailTiles++;
        }
      }
    } else {
      for (const tile of tiles) {
        if (retiraPos?.(tile.x, tile.y)) continue;
        if ((tile.paved ?? 0) >= 0.5) pavedTiles++;
        const biome = tile.biome ?? 'grassland', feature = tile.feature ?? 'none';
        biomes[biome] = (biomes[biome] ?? 0) + 1;
        features[feature] = (features[feature] ?? 0) + 1;
        freshWater += tile.drinkingWater ?? 0;
        if ((tile.cultivation ?? 0) > 0.1) cultivatedTiles++;
        if ((tile.traffic ?? 0) > 0.15) trailTiles++;
      }
    }

    for (const animal of animalesVivos) {
      const especie = especieVisual(animal.species);
      wildlife[especie] = (wildlife[especie] ?? 0) + 1;
    }

    let polyominoStructures = 0, synergyLinks = 0;
    for (const structure of estructurasVivas) {
      freshWater += structure.water;
      for (const component of structure.components) structures[component] = (structures[component] ?? 0) + 1;
      if ((structure.cells?.length ?? ((structure.footprint?.width ?? 1) * (structure.footprint?.height ?? 1))) > 1) polyominoStructures++;
      const synergy = structure.synergy;
      synergyLinks += (synergy?.sharedEdges ?? 0) + (synergy?.heated ? 1 : 0) + (synergy?.irrigated ? 1 : 0) + ((synergy?.workshopBonus ?? 0) > 0 ? 1 : 0);
    }

    return {
      poblacion: personasVivas.length,
      faunaViva: animalesVivos.length,
      estructurasVivas: estructurasVivas.length,
      birthCounter: m.birthCounter,
      discoveredChunks: m.discoveredChunks,
      settlementCount: m.settlementCount,
      demographyDynamics: { ...m.demographyDynamics, causes: { ...m.demographyDynamics.causes } },
      animalDynamics: { ...m.animalDynamics },
      inventionDynamics: { ...m.inventionDynamics },
      totals: { ...m.totals },
      legacy: [...m.legacy].sort((a, b) => b.diedAt - a.diedAt).slice(0, 32),
      bajasTick: m.retiredLegacy.filter(p => p.diedAt === m.tick),
      nuevos: {
        places: nuevosDe(this.#baseListas.places, m.places) as PlaceView[],
        memories: nuevosDe(this.#baseListas.memories, m.memories) as MemoryView[],
        blueprints: nuevosDe(this.#baseListas.blueprints, m.blueprints) as BlueprintView[],
        whispers: nuevosDe(this.#baseListas.whispers, m.whispers ?? []) as DivineWhisper[],
      },
      stats: {
        population: personasVivas.length, hunger, energy, fatigue, thirst, materials,
        actions, biomes, features, generations, wildlife, structures,
        freshWater, cultivatedTiles, trailTiles, pavedTiles, polyominoStructures, synergyLinks,
        neighbors, identities, protectedCount, lifeStage,
      },
      ...(conCaras ? { diversidad: parcialDiversidad(personasVivas), actividadPracticada: parcialActividad(personasVivas) } : {}),
      ...(conCaras && paramsOf(m).v23.tecnica ? { tecnicaMundo: parcialTecnicaMundo(personasVivas) } : {}),
      ...(reaccionObservadaDe((c as Partial<CtxLeyMateria>).materia)
        ? { reaccionObservada: enriquecerReaccion(c, reaccionObservadaDe((c as Partial<CtxLeyMateria>).materia)!),
            reacciones: enriquecerReacciones(c, reaccionesObservadasDe((c as Partial<CtxLeyMateria>).materia)) } : {}),
      mundoV23: { lotes: retiraPos ? lotes?.filter(l => !retiraPos(l.x, l.y)) : lotes, sustancias, aire },
        actoresConInventario: personasVivas
          .filter(p => p.technology.items.length > 0 || p.technology.residue.wood !== 0 || p.technology.residue.stone !== 0 || p.technology.residue.water !== 0)
          .map(p => ({ id: p.id, x: p.x, y: p.y, technology: { items: p.technology.items, residue: p.technology.residue } })),
    };
  }

  /** F6 (`emigrar`): extrae y transfiere el estado de cinta de un organismo que cruza a `destino >= 0` sin emitir baja. */
  extraerOrganismo(
    uid: number,
    clase: Clase,
    tickActual: number,
    epoca: number,
    genEntregado: number,
    resync: number,
  ): EstadoCintaOrganismo {
    this.reconciliar(tickActual, epoca, genEntregado, resync, false);
    const t = this.#tentativo;
    const mapaC = clase === Clase.Persona ? this.#confirmado.personas : this.#confirmado.animales;
    const mapaT = t ? (clase === Clase.Persona ? t.personas : t.animales) : undefined;
    const confirmado = mapaC.get(uid) ?? null;
    mapaC.delete(uid);
    let tentativo: FirmaPersona | FirmaAnimal | null | undefined;
    if (mapaT && mapaT.has(uid)) {
      tentativo = mapaT.get(uid) ?? null;
      mapaT.delete(uid);
    }
    return {
      epoca: this.#confirmado.epoca,
      resync: this.#resyncVisto,
      esperadoGen: t?.esperadoGen ?? 0,
      confirmado,
      ...(tentativo !== undefined ? { tentativo } : {}),
    };
  }

  /** F6 (`emigrar`): extrae y transfiere el estado de cinta de un chunk cedido (`destino >= 0`) sin emitir bajas. */
  extraerChunkCedido(
    key: string,
    estructurasIds: readonly string[],
    personasUids: readonly number[],
    animalesUids: readonly number[],
    tickActual: number,
    epoca: number,
    genEntregado: number,
    resync: number,
  ): EstadoCintaChunk {
    this.reconciliar(tickActual, epoca, genEntregado, resync, false);
    const t = this.#tentativo;
    this.#confirmado.paginas.delete(key);
    t?.paginas.delete(key);
    const estructuras = estructurasIds.map(id => {
      const confirmado = this.#confirmado.estructuras.get(id) ?? null;
      this.#confirmado.estructuras.delete(id);
      const tieneT = !!t && t.estructuras.has(id);
      const tentativo = tieneT ? (t!.estructuras.get(id) ?? null) : undefined;
      if (tieneT) t!.estructuras.delete(id);
      return tieneT ? { id, confirmado, tentativo } : { id, confirmado };
    });
    const personas = personasUids.map(uid => {
      const confirmado = this.#confirmado.personas.get(uid) ?? null;
      this.#confirmado.personas.delete(uid);
      const tieneT = !!t && t.personas.has(uid);
      const tentativo = tieneT ? (t!.personas.get(uid) ?? null) : undefined;
      if (tieneT) t!.personas.delete(uid);
      return tieneT ? { uid, confirmado, tentativo } : { uid, confirmado };
    });
    const animales = animalesUids.map(uid => {
      const confirmado = this.#confirmado.animales.get(uid) ?? null;
      this.#confirmado.animales.delete(uid);
      const tieneT = !!t && t.animales.has(uid);
      const tentativo = tieneT ? (t!.animales.get(uid) ?? null) : undefined;
      if (tieneT) t!.animales.delete(uid);
      return tieneT ? { uid, confirmado, tentativo } : { uid, confirmado };
    });
    return {
      epoca: this.#confirmado.epoca,
      resync: this.#resyncVisto,
      esperadoGen: t?.esperadoGen ?? 0,
      estructuras, personas, animales,
    };
  }

  /** F6 (`emigrar`): cuando un chunk se archiva (`destino < 0`), el dueño olvida su base local de `pagina`
   * (la baja `pagina: null` la decide el coordinador según `mundo.chunks`), pero conserva las firmas de estructuras
   * en `#confirmado.estructuras` hasta que su baja se confirme. */
  alRetirarChunk(key: string, tickActual: number, epoca: number, genEntregado: number, resync: number): void {
    this.reconciliar(tickActual, epoca, genEntregado, resync, false);
    this.#confirmado.paginas.delete(key);
    this.#tentativo?.paginas.delete(key);
  }

  /** F1 (`#adoptar`): reconcilia el estado de cinta de un organismo migrado directamente en `#confirmado` del receptor. */
  adoptarOrganismo(
    uid: number,
    clase: Clase,
    estado: EstadoCintaOrganismo | undefined,
    tickActual: number,
    epoca: number,
    genEntregado: number,
    resync: number,
  ): void {
    this.reconciliar(tickActual, epoca, genEntregado, resync, true);
    if (!estado || estado.epoca !== epoca || estado.resync !== resync) return;
    const confirmo = estado.esperadoGen > 0 && genEntregado >= estado.esperadoGen;
    const elegido = confirmo && estado.tentativo !== undefined ? estado.tentativo : estado.confirmado;
    if (!elegido) return;
    if (clase === Clase.Persona) this.#confirmado.personas.set(uid, elegido as FirmaPersona);
    else this.#confirmado.animales.set(uid, elegido as FirmaAnimal);
  }

  /** F1 (`#adoptar`): reconcilia el estado de cinta de un chunk cedido directamente en `#confirmado` del receptor. */
  adoptarChunk(
    key: string,
    estado: EstadoCintaChunk | undefined,
    tickActual: number,
    epoca: number,
    genEntregado: number,
    resync: number,
  ): void {
    this.reconciliar(tickActual, epoca, genEntregado, resync, true);
    this.#confirmado.paginas.delete(key);
    if (!estado || estado.epoca !== epoca || estado.resync !== resync) return;
    const confirmo = estado.esperadoGen > 0 && genEntregado >= estado.esperadoGen;
    for (const e of estado.estructuras) {
      const f = confirmo && e.tentativo !== undefined ? e.tentativo : e.confirmado;
      if (f) this.#confirmado.estructuras.set(e.id, f);
    }
    for (const p of estado.personas) {
      const f = confirmo && p.tentativo !== undefined ? p.tentativo : p.confirmado;
      if (f) this.#confirmado.personas.set(p.uid, f);
    }
    for (const a of estado.animales) {
      const f = confirmo && a.tentativo !== undefined ? a.tentativo : a.confirmado;
      if (f) this.#confirmado.animales.set(a.uid, f);
    }
  }
}

/** Métricas caras de la cinta, ya reducidas en el coordinador. */
export interface EstadisticasCarasCinta {
  readonly statsTick: number;
  readonly giniRecursosPorRegion: number;
  readonly fraccionCeldasConComida: number;
  readonly distanciaMediaAgua: number;
  readonly regionesSinAgua: number;
  readonly diversidad: { conducta: number; oficios: number; total: number };
  readonly actividadPracticada: ReturnType<typeof reducirActividad>;
  /** Agregado global confirmado que el llamador calculó en este muestreo (se reutiliza hasta el siguiente). */
  readonly tecnicaMundo?: import('../../shared/vistas-v23.js').TecnicaMundoVisible;
}

/** Calcula las 5 métricas caras de `worldStatistics` en el coordinador leyendo directamente `TerrenoPercepcion` SAB
 * y reduciendo los parciales de diversidad enviados por cada dueño (cero serialización de teselas). */
export function estadisticasCarasDesdeTerreno(
  terreno: Terreno,
  chunksActivos: readonly ChunkId[],
  diversidadParciales: readonly ParcialDiversidad[],
  actividadParciales: readonly ParcialActividad[],
  tick: number,
  tecnicaMundo?: import('../../shared/vistas-v23.js').TecnicaMundoVisible,
): EstadisticasCarasCinta {
  const nChunks = chunksActivos.length;
  const terrCol = terreno.campo('terreno') as Float64Array;
  const foodCol = terreno.campo('comida') as Float64Array;
  const aguaCol = terreno.campo('aguaPotable') as Float64Array;
  const valoresGini = new Array<number>(nChunks);
  let landFood = 0, withFood = 0;
  let regionesConTierra = 0, regionesSecas = 0;

  // 1. Gini, fracción con comida y regiones sin agua (16×16 = 1 chunk).
  const totalCeldas = nChunks * 256;
  const distances = new Int32Array(totalCeldas).fill(-1);
  const queue = new Int32Array(totalCeldas);
  let tail = 0;
  for (let k = 0; k < nChunks; k++) {
    const chunk = chunksActivos[k]!, base = chunk << 8;
    let foodChunk = 0, mask = 0;
    for (let s = 0; s < 256; s++) {
      const cell = base + s;
      const tc = terrCol[cell]!, fo = foodCol[cell]!, dw = aguaCol[cell]!;
      foodChunk += fo;
      if (tc > 1) {
        landFood++;
        if (fo > 0.1) withFood++;
        mask |= TIERRA;
      }
      if (dw > 0) {
        mask |= AGUA;
        const idx = (k << 8) | s;
        distances[idx] = 0;
        queue[tail++] = idx;
      }
    }
    valoresGini[k] = foodChunk;
    if (mask & TIERRA) {
      regionesConTierra++;
      if (!(mask & AGUA)) regionesSecas++;
    }
  }

  valoresGini.sort((a, b) => a - b);
  let sumGini = 0, weighted = 0;
  for (let i = 0; i < nChunks; i++) { const v = valoresGini[i]!; sumGini += v; weighted += (i + 1) * v; }
  const giniRecursosPorRegion = nChunks === 0 || sumGini === 0 ? 0 : 2 * weighted / (nChunks * sumGini) - (nChunks + 1) / nChunks;
  const fraccionCeldasConComida = landFood === 0 ? 0 : withFood / landFood;
  const regionesSinAgua = regionesConTierra === 0 ? 0 : regionesSecas / regionesConTierra;

  // 2. Distancia media a agua potable (mismo BFS 4-vecinos N, O, E, S por chunks que `statistics.ts`).
  let distanciaMediaAgua = -1;
  if (tail > 0) {
    const index = new Map<number, number>();
    const around = new Int32Array(nChunks * 4).fill(-1);
    const key = (px: number, py: number): number => (px + CHUNK_OFFSET) * CHUNK_STRIDE + (py + CHUNK_OFFSET);
    for (let k = 0; k < nChunks; k++) {
      const chunk = chunksActivos[k]!;
      index.set(key(terreno.paginaX[chunk]!, terreno.paginaY[chunk]!), k);
    }
    for (let k = 0; k < nChunks; k++) {
      const chunk = chunksActivos[k]!, px = terreno.paginaX[chunk]!, py = terreno.paginaY[chunk]!;
      around[k * 4] = index.get(key(px, py - 1)) ?? -1;
      around[k * 4 + 1] = index.get(key(px - 1, py)) ?? -1;
      around[k * 4 + 2] = index.get(key(px + 1, py)) ?? -1;
      around[k * 4 + 3] = index.get(key(px, py + 1)) ?? -1;
    }
    for (let head = 0; head < tail; head++) {
      const origin = queue[head]!, next = distances[origin]! + 1, k = origin >> 8, s = origin & 255;
      let neighbor: number, other: number;
      if (s >= 16) neighbor = origin - 16; else { other = around[k * 4]!; neighbor = other >= 0 ? (other << 8) | (s + 240) : -1; }
      if (neighbor >= 0 && distances[neighbor]! < 0) { distances[neighbor] = next; queue[tail++] = neighbor; }
      if ((s & 15) !== 0) neighbor = origin - 1; else { other = around[k * 4 + 1]!; neighbor = other >= 0 ? (other << 8) | (s + 15) : -1; }
      if (neighbor >= 0 && distances[neighbor]! < 0) { distances[neighbor] = next; queue[tail++] = neighbor; }
      if ((s & 15) !== 15) neighbor = origin + 1; else { other = around[k * 4 + 2]!; neighbor = other >= 0 ? (other << 8) | (s - 15) : -1; }
      if (neighbor >= 0 && distances[neighbor]! < 0) { distances[neighbor] = next; queue[tail++] = neighbor; }
      if (s < 240) neighbor = origin + 16; else { other = around[k * 4 + 3]!; neighbor = other >= 0 ? (other << 8) | (s - 240) : -1; }
      if (neighbor >= 0 && distances[neighbor]! < 0) { distances[neighbor] = next; queue[tail++] = neighbor; }
    }
    let land = 0, total = 0;
    for (let k = 0; k < nChunks; k++) {
      const base = chunksActivos[k]! << 8, off = k << 8;
      for (let s = 0; s < 256; s++) {
        const d = distances[off + s]!;
        if (d >= 0 && terrCol[base + s]! > 1) { land++; total += d; }
      }
    }
    distanciaMediaAgua = land === 0 ? 0 : total / land;
  }

  return {
    statsTick: tick,
    giniRecursosPorRegion,
    fraccionCeldasConComida,
    distanciaMediaAgua,
    regionesSinAgua,
    diversidad: reducirDiversidad(diversidadParciales),
    actividadPracticada: reducirActividad(actividadParciales),
    ...(tecnicaMundo ? { tecnicaMundo } : {}),
  };
}
