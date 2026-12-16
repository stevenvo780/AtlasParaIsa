/**
 * Tipos del contrato entre servidor y cliente: la vista del mundo, los mensajes y las estadísticas de ejecución.
 * Un campo ausente no es un cero inventado: falta la ley, no se pidió, o un cliente viejo debe fallar en abierto.
 */
import type { AnimalView, AnimalDynamics, BlueprintView, StructureView, InventionDynamics } from './life.js';
import type { TechnologyRecipe, TechnologyView } from './technology.js';
import type { OrganizationSummary } from './organization.js';
import type { Salud } from './salud.js';
import type { TelemetriaGpuPercepcion } from '../world/motor/contratos.js';
export type { AnimalView, AnimalMorphology, AnimalDynamics, BlueprintView, StructureView, InventionDynamics } from './life.js';
export type { TechnologyRecipe, TechnologyRecipeSummary } from './technology.js';
export type { ElementSymbol, ElementVector, ThermalPhase, ChemOperator, MaterialProperties, CompoundLot, ChemicalFormulaView, ChemistrySummaryView, StructureMaterialProfile, StructureSynergyView } from './chemistry.js';
/** Versión del contrato de la vista. Un cliente en caché de una versión anterior debe fallar en
 * abierto y no dibujar como cero, ni como lista completa, lo que esta versión omite o recorta.
 * 7: `TechnologyView.recipes` lleva resúmenes; el programa viaja solo si se pide.
 * 8: `PersonView.experiences`, `PersonView.trust` y `TechnologyView.knowledge` no viajan en cada
 * instantánea: el inspector los pide con `{type:'persona', id}`. Las magnitudes de tesela que valen
 * cero se omiten, `VIEW_EVENTS` baja a 40 y `organization` viaja sin el balance por recurso.
 * 9: la proyección de agua v1 omite su unidad fija y el denominador de fugas; el lector pone esas
 * constantes, y las cantidades y la versión del agua siguen explícitas.
 * 10: `people` se recorta a la cámara (el mismo `visible()` que `tiles`, margen de una celda); el
 * censo (`neighbors`, `lifeStage`, `protectedCount`) va en `stats.census`, sobre toda la población.
 * `communities[].members` lleva solo los visibles más `memberCount`; `blueprints`, solo los que
 * referencia una estructura visible. */
export const PROTOCOL_VERSION = 10;
/** Vocabulario único de ausencia: por qué un dato no está en la ficha, nunca un cero inventado. */
export type CausaAusencia = 'ley-apagada' | 'nivel-resumido' | 'fuera-de-camara' | 'no-pedido' | 'no-grabado';
/** Rectángulo de cámara en coordenadas de celda. Una cámara no es un gesto. */
export interface Viewport { x: number; y: number; width: number; height: number; }
export type Biome = 'grassland' | 'forest' | 'desert' | 'mountain' | 'wetland' | 'ocean';
export type Terrain = 'water' | 'soil' | 'meadow' | 'shelter';
export type Feature = 'tree' | 'pine' | 'palm' | 'cactus' | 'reeds' | 'berries' | 'flowers' | 'rock' | 'clay' | 'stump' | 'spring' | 'pool' | 'none';
export type Species = 'hare' | 'deer' | 'boar' | 'fish' | 'wolf' | 'fox';
/** Tesela de terreno que viaja en la vista, recortada a la cámara. Lo que vale cero se omite. */
export interface Tile { x: number; y: number; terrain: Terrain; moisture: number; vegetation: number; food: number; biome?: Biome; elevation?: number; wood?: number; stone?: number; feature?: Feature; variety?: number; growth?: number; fertility?: number; cultivation?: number; traffic?: number; paved?: number; drinkingWater?: number; species?: Species; fauna?: number; life?: number;
  /** Cuantos de roca latente cuando superan el fondo de escala de la vista `stone`. */
  rocaLatente?: number;
  /** Hasta 3 pares [sustancia, fracción de masa] de la superficie y su temperatura en K. Solo existen
   * en la vista que viaja (los pone la proyección): la tesela del mundo no los lleva ni el guardado los escribe. */
  mat?: import('./materia.js').MatTesela; T?: number; }
/** Acción en curso de una persona, distinta de la orden (`Order`) que un gesto puede imponer. */
export type Action = 'explore' | 'eat' | 'forage' | 'drink' | 'hunt' | 'rest' | 'approach' | 'accompany' | 'retreat' | 'share' | 'gather' | 'farm' | 'build' | 'cooperate' | 'invent' | 'repair' | 'research' | 'craft';
/** Concentración y reparto de las acciones recientes de una persona. */
export interface PerfilActividad {
  /** Probabilidad de obtener el mismo tipo al tomar dos acciones del historial con reemplazo. */
  concentracion: number;
  reparto: Record<string, number>;
}
/** Agregado de los perfiles de actividad de la población con historial. */
export interface ActividadPoblacion {
  conActividad: number;
  concentracionMedia: number | null;
  /** Media de los perfiles individuales. Cada persona con actividad aporta el mismo peso. */
  reparto: Record<string, number>;
}
/** Orden de un gesto. `auto` devuelve las decisiones a la persona. */
export type Order = 'move' | 'explore' | 'forage' | 'gather' | 'farm' | 'build' | 'hunt' | 'drink' | 'rest' | 'cooperate' | 'invent' | 'repair' | 'research' | 'craft' | 'auto';
/** Genoma visible: generación, progenitores y rasgos heredables que la vista publica. */
export interface GenomeView { generation: number; parents: string[]; learningRate: number; cooperation: number; mutations: number; }
/** Habitante en la vista. Desde el protocolo 10 solo viajan los de la cámara; la biografía larga se pide aparte. */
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
  /** Fuera del `state`; llegan con `{type:'persona'}`. Ausente = «todavía no pedido», nunca «no tiene». */
  experiences?: { tick: number; text: string; causeId: string }[];
  communityId?: string | null; culture?: { sharing: number; stewardship: number; openness: number };
  /** Fuera del `state`; llega con `{type:'persona'}`. Ausente = «todavía no pedido», nunca «sin vínculos». */
  trust?: { id: string; value: number }[];
  blueprintId?: string | null;
  target?: { x: number; y: number }; working?: boolean; workProgress?: number;
  foodReserve?: number; foodReserveCapacity?: number;
  health?: number; vitality?: number; continuityProtected?: boolean;
  /** Umbrales de edad heredados que calcula el servidor. Ausente = desconocido, no aptitud reproductiva. */
  lifeStage?: 'juvenile' | 'adult' | 'senescent';
  /** Lotes de compuesto químico conservados que porta este habitante. */
  compounds?: import('./chemistry.js').CompoundLot[];
  /** Cuerpo de átomos y crianza. Ausentes sin la ley que los produce. */
  cuerpoVisto?: import('./vistas-v23.js').CuerpoVisible; crianza?: import('./vistas-v23.js').CrianzaVisible;
  /** Color de oficio emergente (tinte del compuesto o la herramienta dominante) y foco de vocación, salidos de los hechos y la química reales. */
  craftTint?: string;
  craftFocus?: string;
  /** Recetas de lotes de esta persona. Ausente = no grabado. No lleva el tick del fotograma. */
  tecnicaVista?: import('./tecnica-visible.js').TecnicaVisible;
}
/** Lo que el inspector pide por habitante y no viaja en cada `state`. */
export interface PersonDetail {
  id: string;
  experiences: { tick: number; text: string; causeId: string }[];
  trust: { id: string; value: number }[];
  /** Repertorio de procedimientos que recuerda; antes `TechnologyView.knowledge`. */
  recipeIds: string[];
  /** Nombre y posición exacta para encontrar a alguien fuera de la cámara.
   * `vivo` es true cuando la ficha sale de las vidas del mundo servido. Ausentes en servidores antiguos. */
  name?: string; x?: number; y?: number; vivo?: boolean;
  /** Si puede criar ahora y, si no, la primera causa con las condiciones de la ley (juventud, vejez,
   * enfriamiento tras su última cría, cuerpo, reserva de alimento, comunidad exigida, natalidad local o pausa manual). */
  fertil?: { ahora: boolean; bloqueo: 'no-vecino' | 'joven' | 'vejez' | 'enfriamiento' | 'cuerpo' | 'reserva' | 'comunidad' | 'pausa-manual' | null;
    faltanPasos?: number; cuerpo?: string[]; reserva: number; necesita: number };
  /** A quién busca si su intención es de cortejo o de crianza (nombre único en el mundo vivo). */
  busca?: { id: string; name: string; motivo: 'cortejo' | 'reunion' | 'prepara' };
  /** Progenitores e hijos con nombre en todo el mundo servido (vivos y difuntos registrados). `nombre`
   * y `vivo` null = el mundo ya no conserva ese registro. `hijos` nombra como mucho 24; `totalHijos` cuenta
   * todos los que el mundo aún registra (los difuntos se archivan con el tiempo: es lo conocido). */
  familia?: { progenitores: { id: string; nombre: string | null; vivo: boolean | null; generacion: number | null }[];
    hijos: { id: string; nombre: string | null; vivo: boolean | null; generacion: number | null }[]; totalHijos: number; hijosVivos: number };
  /** Edad corporal y umbrales de su cuerpo (demographicTraits), en pasos de edad. */
  edades?: { edad: number; madurez: number; vejez: number; maxima: number };
  /** Origen de los primeros 32 procedimientos que recuerda (el orden de `recipeIds`) y cuántas definiciones
   * residentes inventó. `sin-registro` = el mundo no conserva de dónde vino; nunca se supone. */
  procedimientos?: { id: string; origen: 'invento' | 'aprendido' | 'sin-registro'; tick?: number; maestro?: { id: string; nombre: string | null } }[];
  inventadas?: number;
}
/** Lugar con nombre en la vista. */
export interface PlaceView { id: string; name: string; x: number; y: number; description: string; gatherings: number; }
/** Suceso de la crónica. El detalle estructurado de una muerte viaja solo en `death`. */
export interface ChronicleEvent {
  id: string; tick: number; kind: 'ecology' | 'meeting' | 'care' | 'learning' | 'adaptation' | 'memory' | 'gesture' | 'pause' | 'discovery' | 'settlement' | 'cooperation' | 'birth' | 'community' | 'conflict' | 'animal' | 'invention' | 'death';
  actors: string[]; text: string; cause: string; x?: number; y?: number; source: 'simulation' | 'sample' | 'approved';
  /** Solo con kind 'death'. Lugar, tick y hasta 3 sucesos previos del mismo actor,
   * para que el inspector muestre contexto legible más allá del `cause` en texto libre. */
  death?: { cause: string; tick: number; x: number; y: number; previous: string[] };
}
/** Recuerdo de muestra o aprobado, ligado a un lugar. */
export interface MemoryView { id: string; title: string; text: string; source: 'sample' | 'approved'; placeId: string; }
/** Instantánea que viaja en un mensaje `state`, completa o recortada a la cámara. */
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
  /** Clave de geología en un solo sentido: geología latente determinista en el cliente, sin coste por tesela y sin revelar `world.seed`. */
  geologyKey?: number;
  /** Resumen de la química algebraica emergente: fórmulas halladas, lotes activos y el tramo de temperatura más alto. */
  chemistry?: import('./chemistry.js').ChemistrySummaryView;
  /** Materia del mundo (panel «Materia»), lotes con forma visibles en la cámara, sustancias que esta vista
   * referencia, aire de las páginas visibles (clave «px,py», páginas de 16×16 teselas: `Math.floor(x / 16)`) y reparto
   * de dueños (mismas páginas). Cada uno ausente sin su ley. */
  materia?: import('./vistas-v23.js').MateriaMundoVisible; lotes?: import('./vistas-v23.js').LoteVisible[];
  sustancias?: import('./vistas-v23.js').SustanciasVisibles; aire?: Record<string, import('./vistas-v23.js').AireVisible>;
  reparto?: import('./vistas-v23.js').RepartoVisible;
  /** Mensajes Divinos activos o recientes: inspiraciones no coercitivas a la espera de ser oídas. */
  whispers?: import('./worldmap.js').DivineWhisper[];
  /** Primera reacción que la arena aplicó. Ausente = esta vista no la trae. No se infiere de las sustancias. */
  reaccionObservada?: import('./reaccion-observada.js').ReaccionObservada;
  /** Últimas 8 reacciones aplicadas, de más reciente a más antigua, con celda si se localizó. */
  reacciones?: import('./reaccion-observada.js').ReaccionObservada[];
  /** Técnica agregada de mundo entero (cadencia de 200 ticks). Ausente sin la ley o en niveles que no la conservan. */
  tecnicaMundo?: import('./vistas-v23.js').TecnicaMundoVisible;
  /** Densidades por chunk de 16×16 (fauna/personas) en niveles resumidos de cinta. */
  densidades?: import('./cinta.js').DensidadCinta[];
  /** Solo cinta: claves «x,y» de teselas servidas desde el fondo reconstruido del lector, no grabadas en el fotograma. */
  teselasFondo?: string[];
  /** Identidad del mundo servido. La proyección la omite y el servidor la añade. */
  instanceId?: string;
  /** Claves «cx,cy» (regiones de 16 × 16) que el servidor simula ahora dentro de esta ventana; el resto
   * de las teselas recibidas son estado guardado o vista previa. La añade el servidor, como `instanceId`;
   * como mucho 35 claves. Ausente = no se conoce la residencia de estas regiones. */
  regionesVivas?: string[];
  demography?: { deaths: number; causes: Record<string, number>; recent: { id: string; name: string; generation: number; parents: string[]; bornAt: number; diedAt: number; cause: string }[] };
}
/** `CommunityView` es a la vez la entidad interna (`World.communities`, `members` completo, sin
 * `memberCount`) y la forma que viaja por la red (`members` recortado a la cámara,
 * `memberCount` con el total real). `memberCount` queda opcional para no forzar al productor
 * interno; `projectWorld` SIEMPRE lo rellena, así que el cliente lo trata como presente. */
export interface CommunityView { id: string; name: string; x: number; y: number; color: string; members: string[]; memberCount?: number; culture: { sharing: number; stewardship: number; openness: number }; formedAt: number; cooperation: number; disputes: number; }
/** Una fila de la serie histórica de `WorldStats.history`. */
export interface WorldSample { tick: number; population: number; energy: number; hunger: number; fatigue: number; thirst: number; discoveries: number; settlements: number; cooperation: number; births: number; }
/** Agregados del mundo servido. El censo cubre toda la población; varias medias se reutilizan cada 200 pasos. */
export interface WorldStats { population: number; meanEnergy: number; meanHunger: number; meanFatigue: number; meanThirst: number; materials: { wood: number; stone: number }; actions: Record<string, number>; biomes: Record<string, number>; features: Record<string, number>; totals: Record<string, number>; generations: Record<string, number>; history: WorldSample[]; scope: 'active-regions'; wildlife: Record<string, number>; freshWater: number; cultivatedTiles: number; trailTiles: number; animalDynamics?: AnimalDynamics; structures?: Record<string, number>; blueprints?: number; inventionDynamics?: InventionDynamics;
  /** Cuerpos en regiones dormidas y censo conjunto, cuando la fuente cubre el archivo.
   * `wildlife` conserva el desglose activo. */
  faunaArchivada?: number;
  faunaTotal?: number;
  /** Diversidad de conducta y de oficios de la población viva (0..1 cada una). */
  diversidad?: { conducta: number; oficios: number; total: number };
  actividadPracticada?: ActividadPoblacion;
  /** Reparto que cruza el tipo del cable: Gini de recursos por región y fracción de celdas con comida. */
  giniRecursosPorRegion?: number; fraccionCeldasConComida?: number;
  /** Distancia BFS media (celdas) desde tierra cargada hasta agua POTABLE conectada; centinela
   * `-1` sin ninguna fuente potable en las celdas cargadas (nunca cuenta el mar). */
  distanciaMediaAgua?: number;
  /** Fracción [0,1] de regiones con tierra sin ninguna celda de agua potable superficial; las
   * regiones 100% océano no cuentan (objetivo ≥ 0,30). */
  regionesSinAgua?: number;
  /** Censo sobre TODA la población, ajeno al viewport de `people`. `neighbors` y
   * `identities` cuentan por rol; `lifeStage` solo suma vecinos, con `unknown` para los que no
   * tienen edad registrada; `protectedCount` son las identidades S/I (siempre protegidas por rol). */
  census?: { neighbors: number; identities: number; protectedCount: number;
    lifeStage: { juvenile: number; adult: number; senescent: number; unknown: number } };
  /** Paso en que se midieron las estadísticas caras (diversidad, agua, reparto de comida): se recalculan
   * cada 200 pasos y entre medias se reutiliza el último valor (`statistics.ts`). */
  statsTick?: number;
  /** Caminos físicos, edificios de poliomino, sinergias entre estructuras y fórmulas químicas emergentes. */
  pavedTiles?: number; polyominoStructures?: number; synergyLinks?: number; chemicalFormulas?: number; }
/**
 * Nombres fijos de las fases medidas del paso.
 * `maintainRegions`…`muestreo` se miden dentro de `stepWorld` (`world/index.ts`); `save` y
 * `broadcast` se miden en `stepOnce` (`server/app.ts`). El clon del paso ya tiene su propio
 * campo (`cloneMs`) y queda fuera a propósito: la fracción serial es la de las
 * fases nombradas, no la de `stepOnce` entero (que además incluye E/S de red).
 */
export type FaseNombre = 'maintainRegions' | 'ecologia' | 'kernel' | 'fauna' | 'personas' | 'encuentros' | 'demografia' | 'comunidades' | 'reproduccion' | 'checkpoint' | 'muestreo' | 'save' | 'broadcast';
/** `tickHz`: ritmo real medido en reloj de pared sobre los últimos pasos, no el ritmo pedido.
 * `tickHzObjetivo` (opcional): el ritmo pedido (1000 / tickMs), fijado al arrancar; permite decir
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
   * Milisegundos por fase (cero cuando esa fase no corrió en el paso, p.ej. `broadcast` fuera de
   * su cadencia) y fracción de esas fases que es serial por diseño (fases 0/D/E de
   * `plan.md`, lista irreducible de `research.md` D21) sobre la suma de las 13 fases, no
   * sobre `stepMs`, que además incluye el clon. Disponible como medición salvo si
   * `fasesMedidas` es false. Con 320 hilos manda Amdahl: un
   * 5 % de fracción serial topa la aceleración en 20×, un 10 % en 10×.
   */
  fases: Record<FaseNombre, number>; fraccionSerial: number;
  /** Fracción serial real medida: 1 con `motor.hilos === 1` y sin GPU; con workers/GPU,
   * tiempo fuera del tramo paralelo efectivo sobre el total medido. Opcional para que un
   * servidor anterior pueda omitirla sin romper el cliente. */
  fraccionSerialReal?: number;
  /** Ocupación media real de los workers del último despacho del pool, en [0,1].
   * 0 con `motor.hilos === 1` (sin pool) y antes del primer despacho paralelo. */
  ocupacionWorkers?: number;
  /** Espera de barrera y despacho (ms). Con dueños, la media móvil del motor. */
  tiempoBarreraMs?: number;
  /** Duración de pared del último tramo paralelo (ms). */
  tiempoParaleloMs?: number;
  /** Cada 50 pasos, O(población) y tamaño constante (`resumen-vivo.ts`): vecinos fértiles ahora, quién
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
  /** Mismo ritmo (`resumen-vivo.ts`): veces que se compartió comida en los lugares de las regiones vivas. */
  comidaCompartida?: number;
}
/** Salud del proceso, más la época, el último tick guardado y la telemetría de la GPU de percepción. */
export type SaludServidor = Salud & {
  epoca?: number;
  ultimoTickGuardado?: number;
  /** Lo que costó el guardado de `ultimoTickGuardado` (preparar y escribir), medido por el servidor. Solo telemetría; viaja con su paso y su hora para no mezclar guardados. */
  ultimoGuardadoMs?: number;
  gpuPercepcion?: TelemetriaGpuPercepcion;
};
/** Delta tras la cuantización `r3` de `projectWorld`. Solo viajan los campos
 * cambiados de cada tesela (con `x,y`); un campo que desaparece viaja como `null` y el cliente
 * lo borra. `tileUpserts` también se acepta como `Record<"x,y", Partial<Tile>>`. */
export interface StateDelta {
  type: 'state-delta'; baseSequence: number; sequence: number;
  tileUpserts: Array<Partial<Tile> & { x: number; y: number }> | Record<string, Partial<Tile>>;
  tileRemovals: string[]; peopleUpserts: PersonView[]; peopleRemovals: string[];
  worldPatch: Partial<WorldView>;
}
/** Clase de gesto: plantar, invitar, recordar o dar una orden. */
export type GestureKind = 'plant' | 'invite' | 'remember' | 'command';
/** Gesto que el cliente propone. No mueve la cámara ni pide una ficha. */
export interface Gesture { id: string; kind: GestureKind; x: number; y: number; memoryId?: string; agentId?: string; order?: Order; }
/** Acuse de un gesto: si se aceptó, en qué tick y en qué puesto entre los del paso. */
export interface GestureResult {
  id: string; accepted: boolean; tick: number; order: number; message: string;
}
/** Todo lo que un cliente puede enviar. Una cámara o una consulta nunca es un gesto. */
export type ClientMessage =
  | { type: 'gesture'; gesture: Gesture }
  | { type: 'viewport'; viewport: Viewport }
  | { type: 'recipe'; id: string }
  /** Biografía de un solo habitante, pedida al abrir su ficha. */
  | { type: 'persona'; id: string }
  /** Modo ligero móvil: cadencia mínima pedida por ese cliente; el servidor acota a 1000 ms. */
  | { type: 'suscripcion'; intervaloMs: number }
  /** Acuse de un `state` ya recibido entero. Solo lo manda el cliente
   * que abrió `/ws?ack=1`; con él el servidor nunca tiene más de un `state` en vuelo hacia ese
   * cliente y, al llegar el acuse, le manda el más reciente. */
  | { type: 'ack'; sequence: number }
  /** El cliente perdió la base del delta (o pide la primera vista); el servidor
   * responde con un `state` completo acotado al viewport. */
  | { type: 'resync'; viewport?: Viewport };
/** Todo lo que el servidor puede enviar por el websocket. */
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
  /** Cabeza de la cinta (sin la serie de 400 puntos). Solo se manda cuando cambia `t1`, `epoca` o `estado`: sustituye al sondeo
   * HTTP de `/api/cinta/meta` cada 2 s. */
  | { type: 'cintaCabeza'; epoca: number; t0: number; t1: number; hz: number; estado: 'ok' | 'error' }
  | { type: 'result'; result: GestureResult }
  /** Definición nula: el servidor no puede servir ese programa ahora; nunca significa que esté vacío. */
  | { type: 'recipe'; id: string; recipe: TechnologyRecipe | null }
  /** Persona nula: esa identidad no está en el mundo servido ahora; nunca significa que no haya vivido nada. */
  | { type: 'persona'; id: string; persona: PersonDetail | null }
  | { type: 'error'; message: string };
