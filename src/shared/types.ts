import type { AnimalView, AnimalDynamics, BlueprintView, StructureView, InventionDynamics } from './life.js';
import type { TechnologyRecipe, TechnologyView } from './technology.js';
import type { OrganizationSummary } from './organization.js';
import type { Salud } from './salud.js';
import type { TelemetriaGpuPercepcion } from '../world/motor/contratos.js';
export type { AnimalView, AnimalMorphology, AnimalDynamics, BlueprintView, StructureView, InventionDynamics } from './life.js';
export type { TechnologyRecipe, TechnologyRecipeSummary } from './technology.js';
export type { ElementSymbol, ElementVector, ThermalPhase, ChemOperator, MaterialProperties, CompoundLot, ChemicalFormulaView, ChemistrySummaryView, StructureMaterialProfile, StructureSynergyView } from './chemistry.js';
/** 7: `TechnologyView.recipes` carries summaries; the program travels only on request.
 * 8 (T036(h)): dieta del `state`. `PersonView.experiences`, `PersonView.trust` y
 * `TechnologyView.knowledge` ya no viajan en cada instantánea: el inspector los pide con
 * `{type:'persona', id}`. Las magnitudes de tesela que valen cero se omiten, `VIEW_EVENTS` baja a 40 y
 * `organization` viaja sin el balance por recurso. Un cliente antiguo en caché debe fallar a la vista
 * en lugar de dibujar como «cero» lo que sólo está ausente.
 * 9: water projection v1 omits its fixed unit and leakage denominator. The reader
 * supplies those format constants; quantities and the water version stay explicit.
 * A cached older client must fail in the open instead of drawing missing metadata.
 * 10 (T134, FR-026): `people` is trimmed to the camera (same `visible()` as `tiles`, margin one
 * cell); census aggregates (`neighbors`, `lifeStage`, `protectedCount`) move to `stats.census`,
 * computed over the whole population, not the trimmed view. `communities[].members` carries only
 * visible members plus `memberCount`; `blueprints` carries only the ones a visible structure
 * references. A cached older client must fail in the open, not draw a partial roster as complete. */
export const PROTOCOL_VERSION = 10;
/** Vocabulario único de ausencia: por qué un dato no está en la ficha, nunca un cero inventado. */
export type CausaAusencia = 'ley-apagada' | 'nivel-resumido' | 'fuera-de-camara' | 'no-pedido' | 'no-grabado';
export interface Viewport { x: number; y: number; width: number; height: number; }
export type Biome = 'grassland' | 'forest' | 'desert' | 'mountain' | 'wetland' | 'ocean';
export type Terrain = 'water' | 'soil' | 'meadow' | 'shelter';
export type Feature = 'tree' | 'pine' | 'palm' | 'cactus' | 'reeds' | 'berries' | 'flowers' | 'rock' | 'clay' | 'stump' | 'spring' | 'pool' | 'none';
export type Species = 'hare' | 'deer' | 'boar' | 'fish' | 'wolf' | 'fox';
export interface Tile { x: number; y: number; terrain: Terrain; moisture: number; vegetation: number; food: number; biome?: Biome; elevation?: number; wood?: number; stone?: number; feature?: Feature; variety?: number; growth?: number; fertility?: number; cultivation?: number; traffic?: number; paved?: number; drinkingWater?: number; species?: Species; fauna?: number; life?: number;
  /** Cuantos de roca latente cuando superan el fondo de escala de la vista `stone`. */
  rocaLatente?: number;
  /** V23 (`v23.materia`): hasta 3 pares [sustancia, fracción de masa] de la superficie y su temperatura en K. Solo existen
   * en la vista que viaja (los pone la proyección): la tesela del mundo no los lleva ni el guardado los escribe. */
  mat?: import('./materia.js').MatTesela; T?: number; }
export type Action = 'explore' | 'eat' | 'forage' | 'drink' | 'hunt' | 'rest' | 'approach' | 'accompany' | 'retreat' | 'share' | 'gather' | 'farm' | 'build' | 'cooperate' | 'invent' | 'repair' | 'research' | 'craft';
export interface PerfilActividad {
  /** Probabilidad de obtener el mismo tipo al tomar dos acciones del historial con reemplazo. */
  concentracion: number;
  reparto: Record<string, number>;
}
export interface ActividadPoblacion {
  conActividad: number;
  concentracionMedia: number | null;
  /** Media de los perfiles individuales. Cada persona con actividad aporta el mismo peso. */
  reparto: Record<string, number>;
}
export type Order = 'move' | 'explore' | 'forage' | 'gather' | 'farm' | 'build' | 'hunt' | 'drink' | 'rest' | 'cooperate' | 'invent' | 'repair' | 'research' | 'craft' | 'auto';
export interface GenomeView { generation: number; parents: string[]; learningRate: number; cooperation: number; mutations: number; }
export interface PersonView {
  perfilActividad?: PerfilActividad;
  id: string; name: string; role: 'S' | 'I' | 'neighbor'; x: number; y: number;
  color: string; action: Action; reason: string;
  energy: number; hunger: number; fatigue: number; need: string;
  recentMemory: string | null; thirst?: number;
  specialty?: string; controlMode?: 'auto' | 'directed';
  traits?: { curiosity: number; sociability: number; industriousness: number; care: number; resilience: number};
  /** Disposición heredable a hacer caso de un mensaje (locus 8 del genoma), en [0, 1]. */
  escucha?: number;
  skills?: Record<string, number>; materials?: { wood: number; stone: number };
  genome?: GenomeView; age?: number;
  /** T036(h): fuera del `state`; llegan con `{type:'persona'}`. Ausente = «todavía no pedido», nunca «no tiene». */
  experiences?: { tick: number; text: string; causeId: string }[];
  communityId?: string | null; culture?: { sharing: number; stewardship: number; openness: number };
  /** T036(h): fuera del `state`; llega con `{type:'persona'}`. Ausente = «todavía no pedido», nunca «sin vínculos». */
  trust?: { id: string; value: number }[];
  blueprintId?: string | null;
  target?: { x: number; y: number }; working?: boolean; workProgress?: number;
  foodReserve?: number; foodReserveCapacity?: number;
  health?: number; vitality?: number; continuityProtected?: boolean;
  /** Server-derived inherited age thresholds; absence means unknown, not reproductive readiness. */
  lifeStage?: 'juvenile' | 'adult' | 'senescent';
  /** V20: conserved chemical compound lots carried by this inhabitant. */
  compounds?: import('./chemistry.js').CompoundLot[];
  /** V23 (`v23.cuerpos`, `v23.natalidad`): cuerpo de átomos y crianza. Ausentes sin la ley. */
  cuerpoVisto?: import('./vistas-v23.js').CuerpoVisible; crianza?: import('./vistas-v23.js').CrianzaVisible;
  /** V23: emergent craft colorHex (dominant compound/tool tint) and continuous vocation focus derived from real deeds & chemistry. */
  craftTint?: string;
  craftFocus?: string;
  /** V23 (`v23.tecnica`): recetas de lotes de esta persona. Ausente = no grabado. No lleva el tick del fotograma. */
  tecnicaVista?: import('./tecnica-visible.js').TecnicaVisible;
}
/** T036(h): lo que el inspector pide por habitante y no viaja en cada `state`. */
export interface PersonDetail {
  id: string;
  experiences: { tick: number; text: string; causeId: string }[];
  trust: { id: string; value: number }[];
  /** Repertorio de procedimientos que recuerda; antes `TechnologyView.knowledge`. */
  recipeIds: string[];
  /** M3 (persona-extra, opcionales): nombre y posición exacta para encontrar a alguien fuera de la cámara.
   * `vivo` es true cuando la ficha sale de las vidas del mundo servido. Ausentes en servidores antiguos. */
  name?: string; x?: number; y?: number; vivo?: boolean;
  /** M4: si puede criar ahora y, si no, la primera causa con las condiciones de la ley (juventud, vejez,
   * enfriamiento tras su última cría, cuerpo, reserva de alimento, comunidad exigida, natalidad local o pausa manual). */
  fertil?: { ahora: boolean; bloqueo: 'no-vecino' | 'joven' | 'vejez' | 'enfriamiento' | 'cuerpo' | 'reserva' | 'comunidad' | 'pausa-manual' | null;
    faltanPasos?: number; cuerpo?: string[]; reserva: number; necesita: number };
  /** M4: a quién busca si su intención es de cortejo o de crianza (nombre único en el mundo vivo). */
  busca?: { id: string; name: string; motivo: 'cortejo' | 'reunion' | 'prepara' };
  /** M8: progenitores e hijos con nombre en todo el mundo servido (vivos y difuntos registrados). `nombre`
   * y `vivo` null = el mundo ya no conserva ese registro. `hijos` nombra como mucho 24; `totalHijos` cuenta
   * todos los que el mundo aún registra (los difuntos se archivan con el tiempo: es lo conocido). */
  familia?: { progenitores: { id: string; nombre: string | null; vivo: boolean | null; generacion: number | null }[];
    hijos: { id: string; nombre: string | null; vivo: boolean | null; generacion: number | null }[]; totalHijos: number; hijosVivos: number };
  /** M8: edad corporal y umbrales de su cuerpo (demographicTraits), en pasos de edad. */
  edades?: { edad: number; madurez: number; vejez: number; maxima: number };
  /** M9: origen de los primeros 32 procedimientos que recuerda (el orden de `recipeIds`) y cuántas definiciones
   * residentes inventó. `sin-registro` = el mundo no conserva de dónde vino; nunca se supone. */
  procedimientos?: { id: string; origen: 'invento' | 'aprendido' | 'sin-registro'; tick?: number; maestro?: { id: string; nombre: string | null } }[];
  inventadas?: number;
}
export interface PlaceView { id: string; name: string; x: number; y: number; description: string; gatherings: number; }
export interface ChronicleEvent {
  id: string; tick: number; kind: 'ecology' | 'meeting' | 'care' | 'learning' | 'adaptation' | 'memory' | 'gesture' | 'pause' | 'discovery' | 'settlement' | 'cooperation' | 'birth' | 'community' | 'conflict' | 'animal' | 'invention' | 'death';
  actors: string[]; text: string; cause: string; x?: number; y?: number; source: 'simulation' | 'sample' | 'approved';
  /** FR-006: only on kind 'death'. Explicit place, tick and up to 3 prior events of the same actor,
   * so the inspector can show legible context beyond the free-text `cause`. */
  death?: { cause: string; tick: number; x: number; y: number; previous: string[] };
}
export interface MemoryView { id: string; title: string; text: string; source: 'sample' | 'approved'; placeId: string; }
export interface WorldView {
  version: number; sequence: number; tick: number; day: number;
  phase: 'dawn' | 'day' | 'dusk' | 'night'; weather: 'clear' | 'rain';
  width: number; height: number; tiles: Tile[]; people: PersonView[]; places: PlaceView[];
  events: ChronicleEvent[]; memories: MemoryView[];
  paused?: boolean; pauseReason?: string;
  originX?: number; originY?: number; infinite?: boolean;
  discoveredChunks?: number; settlementCount?: number; activeChunks?: number;
  stats?: WorldStats; performance?: RuntimeStats;
  communities?: CommunityView[];
  animals?: AnimalView[]; blueprints?: BlueprintView[]; structures?: StructureView[];
  technology?: TechnologyView; organization?: OrganizationSummary;
  /** V20: one-way hashed geology key for deterministic latent tile geology in client visuals/inspector (zero per-tile wire cost, never leaks world.seed). */
  geologyKey?: number;
  /** V20: emergent algebraic chemistry summary (discovered formulas, active lots, highest temperature tier). */
  chemistry?: import('./chemistry.js').ChemistrySummaryView;
  /** V23: materia del mundo (panel «Materia»), lotes con forma visibles en la cámara, sustancias que esta vista
   * referencia, aire de las páginas visibles (clave «px,py», páginas de 16×16 teselas: `Math.floor(x / 16)`) y reparto
   * de dueños (mismas páginas). Cada uno ausente sin su ley. */
  materia?: import('./vistas-v23.js').MateriaMundoVisible; lotes?: import('./vistas-v23.js').LoteVisible[];
  sustancias?: import('./vistas-v23.js').SustanciasVisibles; aire?: Record<string, import('./vistas-v23.js').AireVisible>;
  reparto?: import('./vistas-v23.js').RepartoVisible;
  /** V24: active/recent asynchronous Divine Whispers (non-coercive inspirations awaiting reception). */
  whispers?: import('./worldmap.js').DivineWhisper[];
  /** Primera reacción que la arena aplicó. Ausente = esta vista no la trae. No se infiere de las sustancias. */
  reaccionObservada?: import('./reaccion-observada.js').ReaccionObservada;
  /** Últimas 8 reacciones aplicadas, de más reciente a más antigua, con celda si se localizó. */
  reacciones?: import('./reaccion-observada.js').ReaccionObservada[];
  /** Técnica V23 agregada de mundo entero (cadencia 200 ticks). Ausente sin la ley o en niveles que no la conservan. */
  tecnicaMundo?: import('./vistas-v23.js').TecnicaMundoVisible;
  /** Densidades por chunk de 16×16 (fauna/personas) en niveles resumidos de cinta. */
  densidades?: import('./cinta.js').DensidadCinta[];
  /** Solo cinta: claves «x,y» de teselas servidas desde el fondo reconstruido del lector, no grabadas en el fotograma. */
  teselasFondo?: string[];
  /** Identity of the served world; the projection omits it and the server adds it. */
  instanceId?: string;
  /** M10: claves «cx,cy» (regiones de 16 × 16) que el servidor simula ahora dentro de esta ventana; el resto
   * de las teselas recibidas son estado guardado o vista previa. La añade el servidor, como `instanceId`;
   * como mucho 35 claves. Ausente = no se conoce la residencia de estas regiones. */
  regionesVivas?: string[];
  demography?: { deaths: number; causes: Record<string, number>; recent: { id: string; name: string; generation: number; parents: string[]; bornAt: number; diedAt: number; cause: string }[] };
}
/** `CommunityView` es a la vez la entidad interna (`World.communities`, `members` completo, sin
 * `memberCount`) y la forma que viaja por la red (T134/FR-026: `members` recortado a la cámara,
 * `memberCount` con el total real). `memberCount` queda opcional para no forzar al productor
 * interno; `projectWorld` SIEMPRE lo rellena, así que el cliente lo trata como presente. */
export interface CommunityView { id: string; name: string; x: number; y: number; color: string; members: string[]; memberCount?: number; culture: { sharing: number; stewardship: number; openness: number }; formedAt: number; cooperation: number; disputes: number; }
export interface WorldSample { tick: number; population: number; energy: number; hunger: number; fatigue: number; thirst: number; discoveries: number; settlements: number; cooperation: number; births: number; }
export interface WorldStats { population: number; meanEnergy: number; meanHunger: number; meanFatigue: number; meanThirst: number; materials: { wood: number; stone: number }; actions: Record<string, number>; biomes: Record<string, number>; features: Record<string, number>; totals: Record<string, number>; generations: Record<string, number>; history: WorldSample[]; scope: 'active-regions'; wildlife: Record<string, number>; freshWater: number; cultivatedTiles: number; trailTiles: number; animalDynamics?: AnimalDynamics; structures?: Record<string, number>; blueprints?: number; inventionDynamics?: InventionDynamics;
  /** Cuerpos en regiones dormidas y censo conjunto, cuando la fuente cubre el archivo.
   * `wildlife` conserva el desglose activo. */
  faunaArchivada?: number;
  faunaTotal?: number;
  /** T019/T036(e): diversidad de conducta y de oficios de la población viva (0..1 cada una). */
  diversidad?: { conducta: number; oficios: number; total: number };
  actividadPracticada?: ActividadPoblacion;
  /** R1 (SC-004, T035/T036e): métricas de recursos/agua declaradas para que crucen el tipo del
   * cable (antes viajaban en runtime vía WorldStatsRecursos pero eran invisibles al cliente). */
  giniRecursosPorRegion?: number; fraccionCeldasConComida?: number;
  /** Distancia BFS media (celdas) desde tierra cargada hasta agua POTABLE conectada; centinela
   * `-1` sin ninguna fuente potable en las celdas cargadas (nunca cuenta el mar). SC-004 parte 3. */
  distanciaMediaAgua?: number;
  /** Fracción [0,1] de regiones con tierra sin ninguna celda de agua potable superficial; las
   * regiones 100% océano no cuentan. SC-004 parte 2 (objetivo ≥ 0,30). */
  regionesSinAgua?: number;
  /** T134 (FR-026): censo sobre TODA la población, ajeno al viewport de `people`. `neighbors` y
   * `identities` cuentan por rol; `lifeStage` solo suma vecinos, con `unknown` para los que no
   * tienen edad registrada; `protectedCount` son las identidades S/I (siempre protegidas por rol). */
  census?: { neighbors: number; identities: number; protectedCount: number;
    lifeStage: { juvenile: number; adult: number; senescent: number; unknown: number } };
  /** Paso en que se midieron las estadísticas caras (diversidad, agua, reparto de comida): se recalculan
   * cada 200 pasos y entre medias se reutiliza el último valor (statistics.ts). Ya viajaba; aquí se declara. */
  statsTick?: number;
  /** V20: physical roads, polyomino buildings, inter-structure synergies, and emergent chemical formulas. */
  pavedTiles?: number; polyominoStructures?: number; synergyLinks?: number; chemicalFormulas?: number; }
/**
 * T107 (perfil por fase y fracción serial): nombres fijos de las fases medidas del paso.
 * `maintainRegions`…`muestreo` se miden dentro de `stepWorld` (`world/index.ts`); `save` y
 * `broadcast` se miden en `stepOnce` (`server/app.ts`). El clon del paso ya tiene su propio
 * campo (`cloneMs`) y queda fuera a propósito: FR-021/D21 piden la fracción serial de las
 * fases nombradas, no del `stepOnce` entero (que además incluye E/S de red).
 */
export type FaseNombre = 'maintainRegions' | 'ecologia' | 'kernel' | 'fauna' | 'personas' | 'encuentros' | 'demografia' | 'comunidades' | 'reproduccion' | 'checkpoint' | 'muestreo' | 'save' | 'broadcast';
/** `tickHz`: ritmo real medido en reloj de pared sobre los últimos pasos, no el ritmo pedido.
 * `tickHzObjetivo` (M2, opcional): el ritmo pedido (1000 / tickMs), fijado al arrancar; permite decir
 * «más lento de lo normal» sin suponer 10 Hz. Ausente = el servidor no lo informa. */
export interface RuntimeStats { stepMs: number; p95StepMs: number; saveMs?: number; projectionMs: number; snapshotBytes: number; activeTiles: number; processRssMiB: number; tickHz: number; tickHzObjetivo?: number;
  /** Motor de dueños activo. Sus fases se publican en /api/motor. */
  motorActivo?: boolean;
  /** Bucle sin frecuencia objetivo. El valor legado de tickHzObjetivo es 0. */
  turbo?: boolean;
  /** Las 13 fases legadas describen un paso instrumentado de stepWorld. */
  fasesMedidas?: boolean;
  /** Guardado periódico delegado al persistidor. saveMs mide el tiempo de guardado que bloqueó el paso, incluida la espera del acuse. */
  guardadoEnHilo?: boolean;
  /** Tiempo de pared en ms para preparar y escribir el último guardado confirmado cuando hay persistidor.
   * En hilo suma materialización y escritura, sin contar la captura ni el traslado al hilo. En el respaldo síncrono mide todo el guardado local. */
  ultimoGuardadoMs?: number;
  /** Coste del borrador y de las leyes, separado del guardado del mismo paso. */
  cloneMs?: number; simulationMs?: number;
  /**
   * T107: ms por fase (cero cuando esa fase no corrió en el paso, p.ej. `broadcast` fuera de
   * su cadencia) y fracción de esas fases que es serial **por diseño** (fases 0/D/E de
   * `plan.md`, lista irreducible de `research.md` D21) sobre la suma de las 13 fases — no
   * sobre `stepMs`, que además incluye el clon (ver arriba). Disponible como medición salvo si
   * `fasesMedidas` es false. Con 320 hilos manda Amdahl: un
   * 5 % de fracción serial topa la aceleración en 20×, un 10 % en 10×.
   */
  fases: Record<FaseNombre, number>; fraccionSerial: number;
  /** T151: fracción serial real medida: 1 con `motor.hilos === 1` y sin GPU; con workers/GPU,
   * tiempo fuera del tramo paralelo efectivo sobre el total medido. Opcional para que un
   * servidor anterior pueda omitirla sin romper el cliente. */
  fraccionSerialReal?: number;
  /** T151: ocupación media real de los workers del último despacho del pool, en [0,1].
   * 0 con `motor.hilos === 1` (sin pool) y antes del primer despacho paralelo. */
  ocupacionWorkers?: number;
  /** T151: espera de barrera y despacho (ms). Con dueños, la media móvil del motor. */
  tiempoBarreraMs?: number;
  /** T151: duración de pared del último tramo paralelo (ms). */
  tiempoParaleloMs?: number;
  /** M4 (resumen-vivo.ts, cada 50 pasos, O(población), tamaño constante): vecinos fértiles ahora, quién
   * corteja, prepara reservas o se reúne para criar (por el `reason` que escribe la ley) y la ley de
   * natalidad de este mundo en números. `tick` = paso medido. */
  natalidad?: { tick: number; fertiles: number; cortejando: number; preparando: number; reuniendose: number;
    /** `cupo` = `poblacion.nacimientosPorComprobacion` por ventana de `ventana` =
     * `poblacion.intervaloComprobacionTicks` pasos; `continua` = `poblacion.comprobacionContinua` (ventana
     * móvil mirada cada paso, o una comprobación por ventana). `maxima` = `poblacion.maxima` SOLO si limita
     * por debajo del tope anticorrupción `POPULATION_HARD_LIMIT`; ausente = no hay tope propio del mundo
     * (o un servidor anterior no lo informa); los servidores anteriores pueden omitirlas por completo. */
    ley: { radioPareja: number; radioLugar: number; radioCortejo: number; exigeComunidad: boolean; reserva: number;
      cupo?: number; ventana?: number; continua?: boolean; maxima?: number } };
  /** Mismo ritmo que `natalidad`: `conducta.habituacion` del mundo servido (0 = ley apagada), para no afirmar
   * en la interfaz una ley de conducta que ese mundo no aplica. */
  conducta?: { habituacion: number };
  /** M7 (resumen-vivo.ts, mismo ritmo): veces que se compartió comida en los lugares de las regiones vivas. */
  comidaCompartida?: number;
}
export type SaludServidor = Salud & {
  epoca?: number;
  ultimoTickGuardado?: number;
  /** V34: lo que costó el guardado de `ultimoTickGuardado` (preparar y escribir), medido por el servidor. Solo telemetría; viaja con su paso y su hora para no mezclar guardados. */
  ultimoGuardadoMs?: number;
  gpuPercepcion?: TelemetriaGpuPercepcion;
};
/** T135/T137: delta tras la cuantización `r3` de `projectWorld`. Solo viajan los campos
 * cambiados de cada tesela (con `x,y`); un campo que desaparece viaja como `null` y el cliente
 * lo borra. `tileUpserts` también se acepta como `Record<"x,y", Partial<Tile>>`. */
export interface StateDelta {
  type: 'state-delta'; baseSequence: number; sequence: number;
  tileUpserts: Array<Partial<Tile> & { x: number; y: number }> | Record<string, Partial<Tile>>;
  tileRemovals: string[]; peopleUpserts: PersonView[]; peopleRemovals: string[];
  worldPatch: Partial<WorldView>;
}
export type GestureKind = 'plant' | 'invite' | 'remember' | 'command';
export interface Gesture { id: string; kind: GestureKind; x: number; y: number; memoryId?: string; agentId?: string; order?: Order; }
export interface GestureResult {
  id: string; accepted: boolean; tick: number; order: number; message: string;
}
/** Everything a client may send upstream. A camera or a query is never a gesture. */
export type ClientMessage =
  | { type: 'gesture'; gesture: Gesture }
  | { type: 'viewport'; viewport: Viewport }
  | { type: 'recipe'; id: string }
  /** T036(h): la biografía de un solo habitante, pedida al abrir su ficha. */
  | { type: 'persona'; id: string }
  /** Modo ligero móvil (T024): cadencia mínima pedida por ese cliente; el servidor acota a 1000 ms. */
  | { type: 'suscripcion'; intervaloMs: number }
  /** Contrapresión (2026-09-22): acuse de un `state` ya recibido entero. Solo lo manda el cliente
   * que abrió `/ws?ack=1`; con él el servidor nunca tiene más de un `state` en vuelo hacia ese
   * cliente y, al llegar el acuse, le manda el más reciente. */
  | { type: 'ack'; sequence: number }
  /** T135/T137: el cliente perdió la base del delta (o pide la primera vista); el servidor
   * responde con un `state` completo acotado al viewport. */
  | { type: 'resync'; viewport?: Viewport };
export type ServerMessage =
  | { type: 'state'; world: WorldView }
  | StateDelta
  /** Solo hacia `/ws?ack=1`: el siguiente `state` llega partido en `partes` marcos de texto
   * consecutivos que, concatenados, son su JSON. Así cada trozo que llega demuestra que la
   * conexión vive aunque el `state` entero tarde más que el silencio tolerado. */
  | { type: 'trozos'; partes: number }
  /** Latido de aplicación: el servidor vive pero no tiene nada que mandar (mundo en pausa,
   * suscripción lenta). Nunca se manda mientras hay un `state` en vuelo. */
  | { type: 'latido' }
  /** V33: cabeza de la cinta (sin la serie de 400 puntos). Solo se manda cuando cambia `t1`, `epoca` o `estado`: sustituye al sondeo
   * HTTP de `/api/cinta/meta` cada 2 s. */
  | { type: 'cintaCabeza'; epoca: number; t0: number; t1: number; hz: number; estado: 'ok' | 'error' }
  | { type: 'result'; result: GestureResult }
  /** A null definition means the server cannot serve that program now, never that it is empty. */
  | { type: 'recipe'; id: string; recipe: TechnologyRecipe | null }
  /** A null persona means that identity is not in the served world now, never that it lived nothing. */
  | { type: 'persona'; id: string; persona: PersonDetail | null }
  | { type: 'error'; message: string };
