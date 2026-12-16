/**
 * Estado serializable del mundo y las cotas que comparten la crónica, los checkpoints y `assertWorld`.
 * `RULES_VERSION` es la etiqueta vigente; un número anterior solo entra por migración.
 */
import type { Point } from './geometria.js';
import type { WorldContext as SpatialWorldContext, ChunkMeta } from '../spatial.js';
import type { EcologyExecution } from '../ecosystem-kernel.js';
import type { PersonView, Order, MemoryView, Action, Tile, PlaceView, ChronicleEvent, CommunityView, WorldSample } from '../../shared/types.js';
import type { CompoundLot } from '../../shared/chemistry.js';
import type { Genome } from '../genetics.js';
import type { Culture } from '../society.js';
import type { PolicyGenome, PolicyPlasticity } from '../politica.js';
import type { TechnologyKnowledge, TechnologyState } from '../../shared/technology.js';
import type { DemographicState, LegacyRecord } from '../../shared/demography.js';
import type { ChemistryState } from '../chemistry.js';
import type { WhisperRecord } from '../whispers.js';
import type { ChronicleJournal } from '../chronicle-journal.js';
import type { Chunk } from '../terrain.js';
import type { Animal } from '../animals.js';
import type { PerfilReceta } from '../cultura-lotes.js';
import type { AnimalDynamics, BlueprintView, StructureView, InventionDynamics } from '../../shared/life.js';

/**
 * Cota anticorrupción compartida por la crónica, los checkpoints y `assertWorld` (ruling R17).
 */
export { POPULATION_HARD_LIMIT } from '../../shared/life.js';

/** Observación/partición del anfitrión: no se serializa ni forma parte de las leyes del mundo. */
export type WorldContext = SpatialWorldContext & { ecologyExecution?: EcologyExecution };


/** Etiqueta entera de las reglas vigentes. Un mundo guardado con otro número se migra, no se reinterpreta. */
export const RULES_VERSION = 14;

/** Pasos fijos de 100 ms de tiempo del mundo que componen un día simulado. */
export const TICKS_PER_DAY = 2400;

/** Tope de la ventana visible de la crónica en `world.events`. */
export const MAX_EVENTS = 120;

/** Experiencias recientes que conserva cada persona. */
export const MAX_EXPERIENCES = 8;

/** Hábitos que conserva cada persona. */
export const MAX_HABITS = 3;

/** Alcance local en celdas: percepción, voz y vecindad. */
export const RADIUS = 7;

/** Pasos mínimos entre gestos: 30 × 100 ms = 3 s de tiempo del mundo. */
export const COOLDOWN = 30;

/** Episodio reciente de una persona, anclado a un paso, una causa y un lugar. */
export interface Experience { tick: number; text: string; causeId: string; placeId: string; }

/** Hábito aprendido por observación, con la evidencia que lo sostiene. */
export interface Habit {
  placeId: string; observations: number; strength: number; demonstrator: string;
  sourceEvent: string; repetitions: number;
  evidence: { eventId: string; tick: number; demonstrator: string; recipient: string; food: number }[];
}

/** Habitante: la vista pública más el estado que las leyes leen y escriben. */
export interface Person extends PersonView {
  /** V23: identidad durable en la tabla de organismos (`World.siguienteUid`); ninguna ley la lee. */
  uid?: number;
  /** V23 (`v23.cuerpos`): cuerpo de átomos y lotes que lleva a cuestas (`LoteRef` de objetos y montones). Quien crea a la
   * persona con la ley encendida los pone al crearla (nunca después: regla h de la oleada); ausentes sin la ley. */
  cuerpo?: import('../materia/tipos.js').Cuerpo; carga?: number[];
  /** V23 (v23.natalidad sin v23.cuerpos): gestación del mundo escalar. */
  gestacion?: import('../natalidad.js').EnCurso;
  huntingPreyId?: string;
  /** Última celda vista de la presa. Si el directorio aún no conoce su id, `preyId` guarda `uid:<uid>`. */
  ultimaPresa?: { x: number; y: number; tick: number; preyId: string };
  tending?: { id: string; work: number };
  compounds?: CompoundLot[];
  inventory: number; curiosity: number; sociability: number; generosity: number;
  closeness: number; socialLoad: number; target: Point; decisionAt: number;
  lastMeeting: number; lastShared: number; experiences: Experience[]; habits: Habit[];
  traits: NonNullable<PersonView['traits']>; skills: Record<string, number>; materials: { wood: number; stone: number };
  activity: Record<string, number>; values: Record<string, number>; visited: string[]; heading: number;
  command: { order: Exclude<Order, 'auto'>; x: number; y: number } | null;
  work: number; lastOutcome: number; intentContext: 'hungry' | 'thirsty' | 'tired' | 'ready'; controlMode: 'auto' | 'directed';
  thirst: number; genome: Genome; bornAt: number; lastBirth: number; lastSocial: number; lastDispute: number; lastPracticeMemory: number;
  culture: Culture; communityId: string | null; bonds: Record<string, number>;
  lastInvention?: number;
  home?: { x: number; y: number; quality: number; observedAt: number };
  /** Ley candidata `agua.memoria`: último lugar donde bebió agua del entorno. Sólo existe con la ley activa. */
  waterMemory?: { x: number; y: number };
  /** Ley candidata `social.memoriaDisputa` (CONFL): fuente donde cedió su última disputa y paso en que la cedió.
   * Sólo existe con la ley activa; se olvida un día después. */
  conflictMemory?: { x: number; y: number; tick: number };
  /** V19/S (`social.acuerdosMateriales`): turno acordado ante una fuente escasa que quien cedió espera ver cumplido.
   * `level` es su hambre o sed al firmar; se resuelve con el cambio corporal real (`society.ts` → `settleAgreement`).
   * Adquirido, nunca heredable: se borra al nacer. */
  agreement?: { partner: string; x: number; y: number; tick: number; metric: 'hunger' | 'thirst'; level: number };
  /** Ley V16 (`social.vinculoEncuentro > 0`): último punto de encuentro o rastro recordado de S/I. */
  partnerMemory?: { x: number; y: number; tick: number };
  /** Ley evolutiva V12 (`conducta.politicaPeso > 0`): red de política local 12→8→12 heredable. */
  policy?: PolicyGenome;
  /** Plasticidad adquirida en vida (efecto Baldwin, nunca heredable): sesgo y traza por familia de acción. */
  policyPlasticity?: PolicyPlasticity;
  technology: TechnologyKnowledge; demography: DemographicState;
}

/** Recuerdo de muestra o aprobado que puede pesar en una decisión. */
export interface Memory extends MemoryView {
  context: 'partner-tired' | 'shelter-tired' | 'food-hungry' | 'rain-shelter' | 'irrelevant';
  action: Action; weight: number; roles: ('S' | 'I')[];
}

/** Mundo completo de una versión de reglas: terreno, habitantes, crónica, técnica y demografía. */
export interface World {
  chemistry?: ChemistryState;
  /** V24: Mensajes Divinos asíncronos. Ausente (o vacío) en todo mundo que nunca recibió uno: entonces el
   * paso no hace NI UNA operación ni sorteo extra y los digestos históricos no cambian. */
  whispers?: WhisperRecord[];
  version: number; seed: number; rng: number; tick: number; width: number; height: number;
  weather: 'clear' | 'rain'; tiles: Tile[]; people: Person[]; places: PlaceView[];
  memories: Memory[]; events: ChronicleEvent[]; eventCounter: number; chronicleJournal?: ChronicleJournal;
  invitations: { id: string; x: number; y: number; until: number }[];
  reminders: { memoryId: string; until: number }[];
  lastGestureTick: number; learningEnabled: boolean;
  chunks: Record<string, ChunkMeta>; retiredChunks: Chunk[]; discoveredChunks: number; settlementCount: number;
  adaptationEnabled: boolean; noveltyEnabled: boolean; shelterBenefitEnabled: boolean;
  cooperationEnabled: boolean; reproductionEnabled: boolean; communities: CommunityView[]; communityCounter: number; birthCounter: number;
  history: WorldSample[]; totals: Record<string, number>;
  /** Recetas de lotes que quedaron sin portadores en un paso observado. Ausente en guardados previos. */
  recetasLotesPerdidas?: Record<number, true>;
  /** Último perfil de cada receta perdida alguna vez. Se reemplaza al perderla de nuevo. */
  perfilesRecetasLotes?: Record<number, PerfilReceta>;
  animals: Animal[]; animalCounter: number; animalDynamics: AnimalDynamics;
  /** V23: el próximo uid de la tabla de organismos, común a personas y fauna (ausente hasta la primera alta). */
  siguienteUid?: number;
  blueprints: BlueprintView[]; structures: StructureView[]; blueprintCounter: number; structureCounter: number; inventionDynamics: InventionDynamics;
  technology: TechnologyState; legacy: LegacyRecord[]; retiredLegacy: LegacyRecord[];
  demographyDynamics: { deaths: number; causes: Record<LegacyRecord['cause'], number>; foodLost: number; woodLost: number; stoneLost: number };
}
