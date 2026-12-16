/**
 * Observación y análisis de procesos materiales: recetas, ejecuciones, balances y
 * dependencias. El alcance es el modelo suministrado; nada aquí certifica vida.
 */

/** Cantidad con una sola unidad por recurso, incluido el desgaste de catalizador. */
export interface OrganizationQuantity { resourceId: string; amount: number; }

/** Receta: al menos un input y un output positivos; las fuentes materiales van explícitas. */
export interface OrganizationProcess {
  id: string;
  /** Al menos un input y un output positivos; las fuentes materiales van explícitas. */
  inputs: OrganizationQuantity[];
  outputs: OrganizationQuantity[];
  /** Todos los catalizadores listados se exigen juntos (conjunto, no alternativas). */
  catalysts: string[];
  /** Linaje de recetas progenitoras. */
  parents: string[];
}

/** Ejecución observada, con factor de unidades y desgaste real de catalizadores. */
export interface OrganizationExecution {
  id: string;
  tick: number;
  actorId: string;
  processId: string;
  /** Por defecto 1; los recibos exitosos deben coincidir con las cantidades declaradas por este factor. */
  units?: number;
  inputs: OrganizationQuantity[];
  outputs: OrganizationQuantity[];
  /** Uso real, incluidas herramientas opcionales; el desgaste es un débito de stock. */
  catalysts: { resourceId: string; wear: number }[];
  success: boolean;
}

/** Stock y flujos de un recurso en la ventana de observación. */
export interface OrganizationResource {
  resourceId: string;
  /** Stock en los bordes de la observación, no totales de vida ni stock inicial del mundo. */
  openingStock?: number;
  closingStock?: number;
  /** Llegadas y salidas reales en esta ventana; las transferencias internas se anulan. */
  externalInput: number;
  externalLoss: number;
}

/** Ventana de observación: comida estructural, procesos, ejecuciones y recursos. */
export interface OrganizationObservation {
  window: { startTick: number; endTick: number; complete: boolean };
  /** Entradas ambientales que el modelo estructural admite; los stocks finitos se comprueban igual. */
  food: string[];
  processes: OrganizationProcess[];
  /** El orden cronológico dentro de un tick importa. Los intentos fallidos también debitan materia. */
  executions: OrganizationExecution[];
  resources: OrganizationResource[];
}

/** Balance por recurso derivado de la observación. */
export interface OrganizationResourceBalance extends OrganizationResource {
  food: boolean;
  output: number;
  /** Solo las ejecuciones exitosas y conformes acreditan producción interna. */
  internalProduction: number;
  consumed: number;
  catalystWear: number;
  demand: number;
  replacementCoverage: number | null;
  /** Demanda dividida por el stock inicial; nulo si el stock de partida es desconocido o cero. */
  turnover: number | null;
  netFlow: number;
  residual: number | null;
  /** Cierra, queda sin stock de borde, o no cuadra con la observación. */
  balance: 'verified' | 'unverified' | 'inconsistent';
  /** El recurso se agota en esta ventana (consumo sin reposición suficiente). */
  depleting: boolean;
}

/** Arista productor → consumidor por un recurso, como input o como catalizador. */
export interface OrganizationDependency {
  producerId: string;
  consumerId: string;
  resourceId: string;
  kind: 'input' | 'catalyst';
}

/** Análisis de un proceso: ejecuciones, RAF estructural y constructibilidad desde comida. */
export interface OrganizationProcessAnalysis {
  id: string;
  executions: number;
  fluxPerTick: number;
  foodGenerated: boolean;
  structuralRaf: boolean;
  /** Los catalizadores tienen que estar en cada paso de construcción; más estricto que RAF. */
  constructibleFromFood: boolean;
  viableNow: boolean;
  maintained: boolean;
  /** Impedimentos de constructibilidad o mantenimiento. */
  blockers: string[];
  /** Profundidad del linaje hasta comida; nulo si el linaje no cierra. */
  ancestorDepth: number | null;
}

/** Análisis agregado de la observación. Ningún campo certifica vida. */
export interface OrganizationAnalysis {
  window: OrganizationObservation['window'];
  /** El alcance es el modelo de procesos y materia suministrado. Ningún campo certifica vida. */
  boundary: 'not-modeled';
  /** Siempre false: el análisis no certifica autopoiesis. */
  autopoiesisEstablished: false;
  foodClosure: string[];
  maximalRaf: string[];
  constructibleFromFood: string[];
  processes: OrganizationProcessAnalysis[];
  resources: OrganizationResourceBalance[];
  structuralDependencies: OrganizationDependency[];
  /** Las aristas exigen producción y consumo/uso reales, no solo nombres de receta coincidentes. */
  observedDependencies: OrganizationDependency[];
  structuralComponents: string[][];
  observedComponents: string[][];
  /** Ciclos con reposición verificada de recursos, solo en esta ventana finita. */
  maintainedComponents: string[][];
  /** Recibos aceptados o rechazados y fallos de balance de la ventana. */
  evidence: {
    executed: number;
    successful: number;
    rejected: { executionId: string; reasons: string[] }[];
    ignoredOutsideWindow: number;
    balanced: boolean;
    failures: string[];
  };
  /** Recursos que hay que reponer y huecos de catalizador. */
  maintenance: {
    requiredResources: string[];
    depletedResources: string[];
    externallySuppliedNonFood: string[];
    unproducedCatalysts: string[];
    catalystReplacementCoverage: number | null;
    catalystsWithCompleteTurnover: string[];
  };
  /** Procesos, actores y profundidad de linaje activos en la ventana. */
  diversity: { activeProcesses: number; effectiveProcesses: number; activeActors: number; maxAncestorDepth: number; unresolvedLineage: string[] };
  /** Evidencia de práctica de división del trabajo; este módulo no asigna oficio ni grupo. */
  actorActivity: { actorId: string; processId: string; executions: number }[];
  /** Oficio dominante por actor, medido solo por ejecuciones observadas. */
  actorRoles: { actorId: string; executions: number; dominantProcessId: string; dominantShare: number; effectiveProcesses: number }[];
}

/** Resumen que viaja en el `state`: el balance por recurso (~29 KiB con 256 recetas) no lo dibuja
 * ningún cliente; el análisis completo sigue para laboratorio y pruebas. */
export type OrganizationSummary = Omit<OrganizationAnalysis, 'resources'> & { resources?: OrganizationResourceBalance[] };
