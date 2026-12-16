/**
 * Modelo físico acotado de tecnología: lotes, programas, recetas, agua contenida y técnica viva.
 * Una unidad de material son 1000 cuantos de masa; la composición se conserva exactamente.
 * Los programas no viajan en la proyección pública: el cliente pide una definición para leerlos.
 */
/** Material del modelo. Una unidad son 1000 cuantos de masa. */
export type Material = 'wood' | 'stone' | 'water';
/** Masa por material, en cuantos. Se conserva exactamente. */
export type Composition = Record<Material, number>;
/** Capacidad que un lote puede prestar: corte, guarda, aislamiento, cultivo, atado o abrasión. */
export type Capability = 'cutting' | 'storage' | 'insulation' | 'cultivation' | 'binding' | 'abrasion';
/** Operación física de un programa. */
export type PhysicalOperation = 'combine' | 'separate' | 'form' | 'abrade' | 'heat' | 'cool' | 'compress' | 'weave';
/** Forma que una operación puede imponer al material. */
export type MaterialShape = 'edge' | 'hollow' | 'sheet' | 'rod' | 'granular';
/** Propiedades físicas de un lote: dureza, filo, contención, cohesión, temperatura y las demás del modelo. */
export interface MaterialProperties {
  hardness: number; toughness: number; porosity: number; flexibility: number;
  edge: number; containment: number; insulation: number; leverage: number;
  cohesion: number; temperature: number; alignment: number; firing: number;
}
/** Lote con composición, masa y procedencia. `contents` es líquido libre y no entra en la composición. */
export interface MaterialBatch {
  id: string; recipeId: string | null; composition: Composition; mass: number;
  properties: MaterialProperties; generation: number; madeAt: number;
  parentItems: string[]; initialMass: number;
  /** Líquido libre de V6: nunca es `composition.water`. Una unidad de agua ambiental son
   * 50 unidades de material (50 000 cuantos); los coeficientes se simulan, no están calibrados. */
  contents?: ContainedWater;
  /** Procedencia de aleación o compuesto químico emergente forjada en esta herramienta, vasija o fardo (`colorHex` y propiedades reales). */
  materialTint?: string;
  /** Fórmula química emergente forjada en este lote; ausente si no hay aleación. */
  chemFormulaId?: string;
  /** Fase térmica del compuesto emergente, si hay fórmula. */
  chemPhase?: import('./chemistry.js').ThermalPhase;
}
/** Agua contenida en un lote: cuantos, resto de fuga y último tick. */
export interface ContainedWater { version: 1; water: number; leakRemainder: number; lastTick: number; }
/** Libro de agua: llenado, consumo, pérdida ambiental, trabajo y energía. */
export interface WaterLedger {
  version: 1; policyVersion: 1; filled: number; consumed: number; environmentalLoss: number; work: number; energy: number;
}
/** Stock de líquido de un ítem, en cuantos. */
export interface WaterStock { itemId: string; quanta: number; }
/** Sobre de líquido independiente. Los sobres secos heredados y las firmas de definición conservan su sentido. */
export interface WaterExecution {
  version: 1; policyVersion: 1; action: 'fill' | 'drink' | 'leak' | 'spill' | 'transfer' | 'carry';
  opening: WaterStock[]; closing: WaterStock[]; filled: number; consumed: number; lost: number; received: number; sent: number;
  /** Fuente geográfica del líquido; ausente si la acción no ancla una celda. */
  source?: { x: number; y: number; opening: number; closing: number };
}
/** Exigencia de masa de una entrada: materia prima, producto o residuo. */
export interface MaterialRequirement {
  source: 'raw' | 'product' | 'residue'; material?: Material;
  recipeId?: string; mass: number;
}
/** Un paso del programa: operación, intensidad y, si aplica, forma, material y catalizador. `requiredCatalyst` se exige; `catalyst` es el que se usa. */
export interface OperationInstruction {
  op: PhysicalOperation; intensity: number; shape?: MaterialShape; material?: Material;
  catalyst?: Capability; requiredCatalyst?: Capability;
}
/** Programa: entradas y pasos. Es lo que una definición sabe hacer. */
export interface TechnologyProgram { inputs: MaterialRequirement[]; steps: OperationInstruction[]; }
/** Receta descubierta: programa, firma, linaje, capacidades y contadores de uso. `novelty` distingue programa nuevo, función nueva o ambos. */
export interface TechnologyRecipe {
  id: string; name: string; program: TechnologyProgram; signature: string;
  parents: string[]; generation: number; inventorId: string; tick: number;
  x: number; y: number; novelty: 'program' | 'function' | 'both';
  capacities: Record<Capability, number>; uses: number; utility: number; manufactured: number;
}
/** Lo que una instantánea puede decir de una definición: quién es y qué puede hacer, nunca su programa.
 * Los pasos viajan solo cuando un cliente pide un procedimiento; la ausencia no es un programa vacío. */
export type TechnologyRecipeSummary = Pick<TechnologyRecipe, 'id' | 'name' | 'generation' | 'capacities'>;
/** Proyecto en curso: investigar un programa nuevo o fabricar una receta conocida. */
export interface TechnologyProject {
  kind: 'research' | 'craft'; program: TechnologyProgram; parents: string[];
  recipeId: string | null; progress: number; requiredWork: number; energyPaid: number;
  startedAt: number;
}
/** Lo que una persona sabe y tiene: recetas, lotes, residuo, proyecto y competencia. */
export interface TechnologyKnowledge {
  knownRecipes: string[]; items: MaterialBatch[]; residue: Composition;
  attempts: number; lastAttempt: number; project: TechnologyProject | null;
  learnedFrom: { recipeId: string; teacherId: string; tick: number }[];
  competence: Record<string, { attempts: number; successes: number; work: number; benefit: number }>;
  /** Como máximo una acción finita de manejo de líquido por actor y tick de simulación. */
  waterActionAt?: number;
  /** Tick de la última acción de acarreo de líquido de este actor. */
  waterCarryAt?: number;
  /** Preparación autónoma acotada en una fuente local percibida; no se reserva líquido por adelantado. */
  waterPreparation?: { itemId: string; sourceX: number; sourceY: number; initialQuanta: number; targetQuanta: number; startedAt: number };
  /** V23 (`v23.tecnica`): recetas recordadas y proceso en curso sobre lotes. Ausente con la ley apagada. */
  tecnica?: TecnicaPersona;
}

/** Paso de un proceso técnico tal como se guarda: la misma forma que `Paso` de `world/materia/tipos.ts`. */
export type PasoTecnico =
  | { op: 'romper'; forma: import('./materia.js').Forma }
  | { op: 'unir'; insumo: number; forma: number; masa: number }
  | { op: 'calentar' | 'mojar'; hasta: { T?: number; ticks?: number } };
/** `ProcesoMaterial` (world/materia/tipos.ts) tal como se guarda en la persona. */
export interface ProcesoTecnicoDatos { lote: number; pasos: readonly PasoTecnico[]; i: number; desde: number; x: number; y: number }
/** Una receta que alguien recuerda. Su fuerza es e^(−(tick − usada)/τ): usarla, aprenderla o enseñarla la pone a 1 y
 * se olvida cuando baja de `OLVIDO_RECETA` (shared/naturaleza.ts). `vector` es lo que hizo la última vez
 * (propiedades del lote × forma, en el orden de `CLAVES_FUNCIONALES` de world/materia/proceso.ts). */
export interface RecetaRecordada { id: number; usada: number; generacion: number; padres: number[]; vector: number[] }
/** Un proceso de investigación (receta nueva que aún no se sabe si sirve) o de fabricación (una receta recordada). */
export interface ProcesoEnCurso {
  tipo: 'research' | 'craft'; receta: number; generacion: number; padres: number[]; proceso: ProcesoTecnicoDatos;
  /** Investigación: la receta tal como se propuso (el proceso lleva una copia que unir va gastando); se registra solo
   * si su producto resulta una novedad. En fabricación, `receta` es el id del registro y esto falta. */
  original?: readonly PasoTecnico[];
}
/** Técnica de una persona: recetas que recuerda, proceso en curso e intentos. */
export interface TecnicaPersona {
  recetas: RecetaRecordada[];
  proceso: ProcesoEnCurso | null;
  /** Último tick en que alguien avanzó su proceso: un proceso avanza a lo sumo una vez por tick. */
  avanzadoEn: number;
  intentos: number;
  /** Tick del último intento de investigación o fabricación. */
  ultimoIntento: number;
}
/** Masa de un recurso citada en una ejecución. */
export interface ResourceMass { resourceId: string; mass: number; }
/** Recibo de una ejecución: entradas, salidas, energía, éxito y balance de stocks. */
export interface TechnologyExecution {
  id: string; kind: 'research' | 'craft' | 'use' | 'recycle' | 'estate' | 'transfer' | 'water'; tick: number; actorId: string;
  transferId?: string; counterpartyId?: string;
  recipeId: string | null; programSignature: string; inputs: ResourceMass[]; outputs: ResourceMass[];
  residueMass: number; energy: number; work: number; success: boolean;
  parentRecipeIds: string[];
  catalysts: { executionId: string; itemId: string; recipeId: string | null; wear: number; required: boolean }[];
  benefit: number;
  /** Recibos anidados exactos incluidos entre el stock de apertura y el de cierre de esta transacción. */
  nestedExecutionIds?: string[];
  /** Recibo de líquido de esta ejecución, si `kind === 'water'`. */
  water?: WaterExecution;
  balance: { opening: ResourceMass[]; closing: ResourceMass[]; externalInputs: ResourceMass[]; externalLoss: ResourceMass[] };
}
/** Topes del modelo: recetas, pasos, entradas, ítems, historia, generación y masa por entrada. */
export interface TechnologyBudgets {
  maxRecipes: number; maxSteps: number; maxInputs: number; maxItems: number;
  maxHistory: number; maxGeneration: number; maxMassPerInput: number;
}
/** Stock físico al cierre de un tick. Los recibos anteriores a esta frontera quedan fuera. */
export interface TechnologyCheckpoint {
  version: 1; tick: number; executionCounter: number;
  reason: 'initial' | 'migration' | 'history-gap' | 'roster-change';
  inventories: { actorId: string; items: Pick<MaterialBatch, 'id' | 'recipeId' | 'mass' | 'composition' | 'contents'>[]; residue: Composition }[];
  water?: WaterLedger;
}
/** Estado durable de la tecnología del mundo: recetas, historia, punto de control y libros. */
export interface TechnologyState {
  version: 1; recipes: TechnologyRecipe[]; history: TechnologyExecution[]; historyDropped: number;
  /** Opcional solo al cargar instantáneas V5 antiguas y anfitriones sueltos sin ancla. */
  checkpoint?: TechnologyCheckpoint;
  /** La cobertura durable de recibos empieza después de este serial; los pendientes comparten los objetos vivos hasta el commit. */
  journal?: TechnologyJournal;
  /** Las recetas residentes son una caché acotada cuando este catálogo durable está presente. */
  catalogue?: TechnologyCatalogueState;
  /** Lo exigen las reglas de mundo V6; ausente en instantáneas históricas V5. */
  water?: WaterLedger;
  recipeCounter: number; itemCounter: number; executionCounter: number;
  ledger: { imported: Composition; estateLoss: Composition; work: number; energy: number; fuelMass: number;
    attempts: number; failures: number; crafted: number; toolUses: number; shared: number; recycled: number };
  budgets: TechnologyBudgets;
}
/** Diario de recibos: serial de arranque, último comprometido y pendientes de commit. */
export interface TechnologyJournal {
  version: 1;
  startsAfter: number;
  committedThrough: number;
  pending: TechnologyExecution[];
}
/** Totales agregados del catálogo durable de definiciones. */
export interface TechnologyCatalogueTotals {
  recipes: number; maxGeneration: number; manufactured: number; uses: number;
  utility: number; functionalDiversity: number;
}
/** Catálogo durable: definiciones ya comprometidas, pendientes de COMMIT y mapa de funciones. */
export interface TechnologyCatalogueState {
  version: 1;
  /** Todas las definiciones hasta esta identidad ya se comprometieron en el archivo del anfitrión. */
  committedThrough: number;
  /** Registros nuevos o modificados completos, independientes del desalojo; se reconocen solo tras COMMIT. */
  pending: TechnologyRecipe[];
  totals: TechnologyCatalogueTotals;
  /** Mapa de bits fijo de las seis coordenadas de capacidad cuantizadas, no nombres de inventos. */
  functions: number[];
  /** Capacidad de memoria del catálogo residente (recetas en caché). */
  memoryCapacity: number;
}
/** Proyección pública. Los programas no viajan aquí: el resumen dice quién es la definición y qué puede hacer. */
export interface TechnologyView {
  /** Solo resúmenes; el cliente pide al servidor una definición para leer su programa. */
  recipes: TechnologyRecipeSummary[];
  /** Solo las instrucciones aprendidas de cada actor presente, aparte de la muestra de detalle. */
  knowledge?: { actorId: string; recipeIds: string[] }[];
  items: { id: string; ownerId: string; x: number; y: number; recipeId: string | null; mass: number; generation: number; capacities: Record<Capability, number>;
    /** Ausente en proyecciones antiguas; no se infiere un recipiente vacío de un dato que falta.
     * En la versión 1 las constantes opcionales valen 50000 y 1000000.
     * El protocolo 9 las omite; los lectores también aceptan la representación completa anterior. */
    water?: { version: 1; quanta: number; capacityQuanta: number; quantaPerUnit?: 50000; leakageNumerator: number; leakageDenominator?: 1000000 };
    /** Color y procedencia del compuesto químico emergente forjado en este artefacto. */
    materialTint?: string;
    chemFormulaId?: string;
    chemPhase?: import('./chemistry.js').ThermalPhase;
  }[];
  dynamics: { attempts: number; failures: number; recipes: number; products: number; generations: number;
    toolUses: number; observedUtility: number; shared: number; importedMass: number; productMass: number;
    residueMass: number; massError: number; work: number; energy: number; programDiversity: number;
    functionalDiversity: number; reusedProducts: number; historyDropped: number; estateLostMass: number };
  budgets: TechnologyBudgets;
}
