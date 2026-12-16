/**
 * Fachada del mundo: contexto espacial, tipos, creación, paso, ecología,
 * acciones y validación. Cada símbolo está definido en su módulo.
 */
export { bindWorldContext, tileAt, normalizeViewport, worldContext } from './spatial.js';
export type { Animal } from './animals.js';
export { closePolicyGpuBatchers } from './gpu/politica-gpu.js';
export { cloneWorld, puntoDeRestauracion, type PuntoDeRestauracion } from './clon.js';
export { projectWorld, personDetail, VIEW_EVENTS, VIEW_MEMORIES } from './projection.js';
export { POPULATION_HARD_LIMIT } from './mundo/tipos.js';
export { type WorldContext, RULES_VERSION, TICKS_PER_DAY, MAX_EVENTS, MAX_EXPERIENCES, type Experience, type Habit, type Person, type Memory, type World } from './mundo/tipos.js';
export { phaseAt, deathContext, createWorld } from './mundo/crear.js';
export { ecology } from './mundo/ecologia.js';
export { ventajaComparativa, bodilyNeedRates } from './decision/sentidos.js';
export { roadEffortFactor } from './actuar/mover.js';
export { huntWorkDuration } from './actuar/caza.js';
export { validateWhisper, submitWhisper } from './actuar/gestos.js';
export { type FaseMedicion, FASES_SERIALES, fraccionSerial, stepWorld } from './mundo/paso.js';
export { assertWorld } from './mundo/validar.js';
export { migrateWorld } from './mundo/migrar.js';
