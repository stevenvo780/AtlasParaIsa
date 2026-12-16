/**
 * Límites de admisión y despacho del host: RAM, cgroup, heap de V8, hilos y GPUs CUDA.
 * El motor no consulta la máquina; estos valores se persisten solo al crear un mundo nuevo.
 */
import { execFileSync } from 'node:child_process';
import { constants as bufferConstants } from 'node:buffer';
import { readFileSync } from 'node:fs';
import { availableParallelism, totalmem } from 'node:os';
import { join } from 'node:path';
import { getHeapStatistics } from 'node:v8';
import { admiteBrokerPercepcionGpu } from '../world/gpu/broker-percepcion.js';
import { gpuNvrtcAvailable } from '../world/gpu/puente.js';
import { LOTES_POR_BLOQUE } from '../world/materia/arena.js';
import { CHUNK_SIZE } from '../world/terrain.js';
import { DEFAULT_PARAMS, parseParams, type WorldLimits, type WorldParams } from '../world/params.js';
import type { MotorConfig } from '../world/motor/contratos.js';
import { hilosAuto } from '../world/motor/rebalanceo.js';
import { DESBORDES_POR_LOTE, RESERVA_LOTES_HISTORICA, RESERVA_LOTES_MAXIMA } from '../world/motor/reserva-materia.js';

/** Configuración del motor de este proceso, con el modo `auto` de hilos si el entorno lo pide. */
export type MotorConfigProceso = MotorConfig & {
  auto?: { maximo: number; elegir(medidas: ReadonlyMap<number, number>): number };
};

/** Grupos JSON en el orden de CARTA_MOTOR_GPU. Los dueños sin asignar conservan la ruta CPU. */
function gruposGpuDelProceso(env: NodeJS.ProcessEnv, hilos: MotorConfig['hilos'], gpu: readonly number[]): MotorConfig['gruposPercepcionGpu'] {
  const texto = env.CARTA_MOTOR_GPU_GRUPOS?.trim();
  if (!texto) return undefined;
  if (hilos === 'auto') throw new Error('CARTA_MOTOR_GPU_GRUPOS requiere un CARTA_MOTOR_HILOS explícito.');
  if (env.CARTA_PERCEPCION_DUENOS !== '1' || env.CARTA_PERCEPCION_COSTE_DUENOS !== '1') {
    throw new Error('CARTA_MOTOR_GPU_GRUPOS requiere CARTA_PERCEPCION_DUENOS=1 y CARTA_PERCEPCION_COSTE_DUENOS=1.');
  }
  let grupos: unknown;
  try { grupos = JSON.parse(texto); }
  catch { throw new Error('CARTA_MOTOR_GPU_GRUPOS debe ser una lista JSON de grupos de dueños.'); }
  if (!Array.isArray(grupos) || !admiteBrokerPercepcionGpu(hilos, gpu, undefined, grupos)) {
    throw new Error('CARTA_MOTOR_GPU_GRUPOS requiere un grupo no vacío por GPU compatible, con dueños válidos y disjuntos.');
  }
  return grupos;
}

/** Configuración del coordinador V23, independiente de los parámetros guardados. */
export function motorConfig(seed: number | undefined, env: NodeJS.ProcessEnv = process.env,
  memoria?: Pick<HostMemory, 'fisicaBytes' | 'cgroupBytes'>): MotorConfigProceso {
  const hilos = env.CARTA_MOTOR_HILOS?.trim() || '1';
  if (hilos !== 'auto' && (!/^\d+$/.test(hilos) || !Number.isSafeInteger(Number(hilos)) || Number(hilos) < 1)) {
    throw new Error('CARTA_MOTOR_HILOS debe ser un entero positivo o auto.');
  }
  const dispositivos = env.CARTA_MOTOR_GPU?.trim();
  const gpu = dispositivos ? dispositivos.split(',').map(token => {
    const indice = Number(token);
    if (!/^\d+$/.test(token.trim()) || !Number.isSafeInteger(indice)) {
      throw new Error('CARTA_MOTOR_GPU debe contener índices CUDA separados por comas.');
    }
    return indice;
  }) : [];
  const gruposPercepcionGpu = gruposGpuDelProceso(env, hilos === 'auto' ? hilos : Number(hilos), gpu);
  const maximo = hilos === 'auto' ? availableParallelism() : undefined;
  const reservaLotesMateria = reservaMateriaHost(memoria ?? hostMemory());
  const confirmarGuardadoVivo = env.CARTA_GUARDADO_VIVO === '1';
  const personasBinarias = env.CARTA_SNAPSHOT_PACKED_PEOPLE === '1' || env.CARTA_SNAPSHOT_PERSONAS_ZSTD === '1'
    || env.CARTA_SNAPSHOT_PESOS_SEPARADOS === '1';
  return { hilos: hilos === 'auto' ? hilos : Number(hilos), gpu: [...new Set(gpu)],
    ...(maximo === undefined ? {} : { auto: { maximo, elegir: medidas => hilosAuto(medidas, maximo) } }),
    ...(gruposPercepcionGpu === undefined ? {} : { gruposPercepcionGpu }),
    ...(reservaLotesMateria > RESERVA_LOTES_HISTORICA ? { reservaLotesMateria } : {}),
    ...(env.CARTA_CORTE_TRANSFERIBLE === '1' ? { instantaneaTransferible: true } : {}),
    ...(env.CARTA_FAUNA_CORTE_SOMBRA === '1' ? { faunaCortePreparada: true } : {}),
    ...(env.CARTA_FAUNA_CORTE_DIRECTA === '1' ? { faunaCorteDirecta: true } : {}),
    ...(env.CARTA_TESELAS_CORTE_DIRECTAS === '1' ? { teselasCorteDirectas: true } : {}),
    ...(env.CARTA_PERSONAS_CORTE_DIRECTAS === '1' && personasBinarias ? { personasCorteDirectas: true } : {}),
    ...(env.CARTA_BASE_PESOS_CORTE === '1' && env.CARTA_PERSONAS_CORTE_DIRECTAS === '1'
      && env.CARTA_SNAPSHOT_PESOS_SEPARADOS === '1' ? { basePesosCorte: true } : {}),
    ...(confirmarGuardadoVivo ? { confirmarGuardadoVivo: true } : {}),
    ...(env.CARTA_MATERIA_FISICA_SEPARADA === '1' ? { materiaFisicaSeparada: true } : {}),
    ...(env.CARTA_FOTOGRAMA_DUENOS === '1' ? { emisionFotogramaDuenos: true } : {}),
    decisionGpu: 'siempre', verificar: false, semilla: seed ?? null };
}

/**
 * T100, fase 4b: los topes de admisión de un mundo NUEVO se resuelven aquí, en el host, y
 * se persisten en sus params. El motor (`src/world`) nunca pregunta por la máquina: una vez
 * escritos, los mismos params y el mismo estado dan la misma ejecución en cualquier torre.
 * Este módulo se llama SOLO cuando `Store.load()` no devuelve mundo; jamás en `load`,
 * `previous`, migración ni validación de respaldos.
 *
 * Es un límite de ADMISIÓN, no una promesa de RSS: dice hasta dónde se acepta un mundo antes
 * de considerarlo corrupto, no que ese mundo quepa cómodo ni que el paso llegue a tiempo:
 * a esa velocidad no la frena ningún software, la pone el hardware.
 */
const TILES_PER_CHUNK = CHUNK_SIZE * CHUNK_SIZE;
/**
 * Coste de admisión por tesela activa, MEDIDO el 2026-09-22 en este árbol con la prueba de
 * escala (`CARTA_TEST_ESCALA=1`, `tests/limites-anticorrupcion.test.ts`, heap 6144 MiB):
 * 2 097 152 teselas y 8192 chunks con cuerpos heterogéneos (y `-0`) ⇒ RSS pico del ESCRITOR
 * 2771 MiB (1386 B/tesela), RSS pico del proceso con el mundo escritor y el recargado a la
 * vez 3779 MiB (1888 B/tesela) y 520 249 344 bytes en SQLite (248 B/tesela).
 * Se toma 2000 B, redondeo del pico de DOS mundos residentes, porque esa es la forma real
 * del servidor de hoy: `motor.clonPorPaso=true` clona el mundo en cada paso con gestos (desde
 * PERF3, 2026-09-23, solo en esos; el pico sigue dándose). Si el clon desaparece del todo, esta
 * constante se vuelve a medir, no se adivina.
 * La medida anterior (1707 B/tesela) mezclaba ambos mundos en un RSS instantáneo sobre
 * 2 M copias de una sola tesela: ni era pico ni era de una fase.
 */
export const BYTES_PER_ACTIVE_TILE = 2000;
/** Mitad de la RAM física: la otra mitad queda para SO, caché de páginas, SQLite y el resto del proceso. */
export const HOST_RAM_SHARE = 0.5;
/** Del heap de V8 configurado, la fracción que puede ocupar el mundo residente: el paso, el clon
 * acotado y el cuerpo de la instantánea necesitan el resto: la prueba de 2 M usó 2771 MiB para el
 * mundo escritor y 3779 MiB de pico con el recargado encima, de un heap configurado de 6192 MiB. */
export const HEAP_SHARE = 0.6;

/** RAM física, tope de heap de V8 y, si se pudo leer, el `memory.max` efectivo del cgroup. */
export interface HostMemory { fisicaBytes: number; heapBytes: number; cgroupBytes?: number }

/** Cota finita mayor que cero, o `Infinity` si el valor no sirve como límite. */
const positive = (value: number | undefined): number => Number.isFinite(value) && (value as number) > 0 ? value as number : Infinity;

/**
 * cgroup v2: un `MemoryMax` manda sobre la RAM física de la torre. Leer
 * `/sys/fs/cgroup/memory.max` NO sirve: ese es el cgroup RAÍZ, que nunca declara el fichero
 * (comprobado en esta torre el 2026-09-22: «No existe el fichero»). El límite efectivo del
 * proceso es el MÍNIMO de `memory.max` de su propio cgroup —el de la línea `0::` de
 * `/proc/self/cgroup`— y el de TODOS sus ancestros, que es donde vive el `MemoryMax=` de un
 * servicio de usuario como `atlas-servidor.service`.
 * cgroup v1 (`N:memory:/…` + `memory.limit_in_bytes`) no se interpreta: la torre y el
 * despliegue son unificados. Sin lectura fiable se devuelve `undefined` y manda la RAM física.
 */
export function cgroupMemory(mount = '/sys/fs/cgroup', self = '/proc/self/cgroup'): number | undefined {
  let own: string | undefined;
  try { own = readFileSync(self, 'utf8').split('\n').find(line => line.startsWith('0::'))?.slice(3); }
  catch { return undefined; }
  if (own === undefined || !own.startsWith('/')) return undefined;
  const segments = own.split('/').filter(Boolean);
  let limit = Infinity;
  for (let depth = segments.length; depth >= 0; depth--) {
    let raw: string;
    try { raw = readFileSync(join(mount, ...segments.slice(0, depth), 'memory.max'), 'utf8').trim(); }
    catch { continue; } // Un ancestro sin el fichero (la raíz, siempre) no acota nada.
    if (raw !== 'max') limit = Math.min(limit, positive(Number(raw)));
  }
  return Number.isFinite(limit) ? limit : undefined;
}

/** Memoria que ve el proceso: RAM física, heap de V8 y cota de cgroup si existe. */
export function hostMemory(): HostMemory {
  return { fisicaBytes: totalmem(), heapBytes: getHeapStatistics().heap_size_limit, cgroupBytes: cgroupMemory() };
}

/** Presupuesto de esta arena (1/8 de la RAM efectiva) para coexistir con el heap, las copias GPU y
 * la caché de archivos. La reserva se fija por época y solo compromete bytes cuando crece en F0. */
export function reservaMateriaHost(memory: Pick<HostMemory, 'fisicaBytes' | 'cgroupBytes'>, arquitectura = process.arch,
  maxBytesColumna = bufferConstants.MAX_LENGTH): number {
  if (arquitectura !== 'x64' && arquitectura !== 'arm64') return RESERVA_LOTES_HISTORICA;
  const efectiva = Math.min(positive(memory.fisicaBytes), positive(memory.cgroupBytes));
  if (!Number.isFinite(efectiva) || !Number.isSafeInteger(maxBytesColumna) || maxBytesColumna <= 0)
    return RESERVA_LOTES_HISTORICA;
  // Las columnas usan SAB fuera del heap. Hasta 148 B por lote (identidad y contenido frío) más desborde.
  const bytesPorLote = 148 + DESBORDES_POR_LOTE * 20;
  // La mayor columna es materia.lotes en caliente, con 120 B por ranura.
  const maximo = Math.min(efectiva / (8 * bytesPorLote), maxBytesColumna / 120, RESERVA_LOTES_MAXIMA);
  const alineado = Math.floor(maximo / LOTES_POR_BLOQUE) * LOTES_POR_BLOQUE;
  return Math.max(RESERVA_LOTES_HISTORICA, alineado);
}

/**
 * Fórmula: `presupuesto = min(RAM física, cgroup) · 0,5` acotado por `heap de V8 · 0,6`;
 * de ahí salen regiones ENTERAS (`presupuesto / (BYTES_PER_ACTIVE_TILE · 256 teselas)`).
 * El perfil histórico admite tantas comunidades como teselas y seis animales por tesela.
 * Con las leyes nuevas esos campos se conservan para leer el esquema del guardado.
 */
export function hostLimits(memory: HostMemory, base = DEFAULT_PARAMS): WorldLimits {
  const budget = Math.min(Math.min(positive(memory.fisicaBytes), positive(memory.cgroupBytes)) * HOST_RAM_SHARE,
    positive(memory.heapBytes) * HEAP_SHARE);
  const chunks = Math.max(DEFAULT_PARAMS.limites.chunks,
    Number.isFinite(budget) ? Math.floor(budget / (BYTES_PER_ACTIVE_TILE * TILES_PER_CHUNK)) : 0);
  const teselasActivas = chunks * TILES_PER_CHUNK;
  return { teselasActivas, chunks,
    comunidades: base.v23.comunidades ? base.limites.comunidades : teselasActivas,
    fauna: base.v23.fauna ? base.limites.fauna : teselasActivas * 6 };
}

/** Precedencia: defaults deterministas → límites resueltos aquí → overrides explícitos del
 * operador (que se aplican DESPUÉS, en `deploymentParams`, aunque repitan el default). */
export function hostParams(base: WorldParams = DEFAULT_PARAMS, memory: HostMemory = hostMemory()): WorldParams {
  return parseParams({ limites: hostLimits(memory, base) }, base);
}

/** Timeout corto para consultar los índices CUDA con `nvidia-smi` sin bloquear el arranque. */
export const NVIDIA_SMI_TIMEOUT_MS = 2000;
/** Tope de hilos del despacho recomendado, independiente de los núcleos detectados. */
const MAX_MOTOR_HILOS = 512;

/** Hilos de CPU, RAM total y dispositivos CUDA utilizables con NVRTC. */
export interface HostHardware {
  cpuThreads: number;
  totalRamBytes: number;
  cudaDevices: number[];
}

/** Sustitutos de las lecturas del host para pruebas deterministas, sin tocar la GPU real. */
export interface HostHardwareProbe {
  cpuThreads?: () => number;
  totalRamBytes?: () => number;
  nvrtcAvailable?: () => boolean;
  /** Consulta de índices CUDA (por defecto `nvidia-smi --query-gpu=index --format=csv,noheader`). */
  nvidiaSmi?: () => string | null | undefined;
  /** Permite fijar la memoria completa del anfitrión en pruebas deterministas de `hostFullHardwareParams`. */
  memory?: () => HostMemory;
}

/** Despacho que `recommendedMotorForHost` deriva del hardware: hilos, GPUs y clon por paso. */
export type RecommendedHostMotor = Pick<
  WorldParams['motor'],
  'hilos' | 'gpu' | 'soaTerreno' | 'particionarPersonas' | 'clonPorPaso'
>;

/** `nvidia-smi --query-gpu=index`, con el timeout corto de arranque. */
function defaultNvidiaSmi(): string {
  return execFileSync('nvidia-smi', ['--query-gpu=index', '--format=csv,noheader'], {
    encoding: 'utf8',
    timeout: NVIDIA_SMI_TIMEOUT_MS,
    stdio: ['ignore', 'pipe', 'ignore'],
  });
}

/** Parsea índices CUDA no negativos devueltos por `nvidia-smi`, deduplicados y ordenados. */
export function parseNvidiaSmiIndices(output: string | null | undefined): number[] {
  if (typeof output !== 'string' || output.trim() === '') return [];
  const seen = new Set<number>();
  for (const token of output.split(/[\r\n,]+/)) {
    const trimmed = token.trim();
    if (!/^\d+$/.test(trimmed)) continue;
    const index = Number(trimmed);
    if (Number.isSafeInteger(index) && index >= 0) seen.add(index);
  }
  return [...seen].sort((a, b) => a - b);
}

/**
 * Detecta los recursos físicos de cómputo del anfitrión (hilos de CPU, RAM total y GPUs CUDA
 * utilizables con NVRTC). Admite `probe` inyectable para pruebas deterministas sin tocar GPU real.
 * Vive únicamente en `src/server/`: el motor (`src/world`) jamás inspecciona el hardware (T171).
 */
export function detectHostHardware(probe?: HostHardwareProbe): HostHardware {
  const rawThreads = probe?.cpuThreads ? probe.cpuThreads() : availableParallelism();
  const cpuThreads = Number.isFinite(rawThreads) && rawThreads >= 1 ? Math.floor(rawThreads) : 1;
  const rawRam = probe?.totalRamBytes ? probe.totalRamBytes() : totalmem();
  const totalRamBytes = Number.isFinite(rawRam) && rawRam > 0 ? Math.floor(rawRam) : 0;

  let cudaDevices: number[] = [];
  const hasNvrtc = probe?.nvrtcAvailable ? probe.nvrtcAvailable() : gpuNvrtcAvailable();
  if (hasNvrtc) {
    try {
      const rawOutput = probe?.nvidiaSmi ? probe.nvidiaSmi() : defaultNvidiaSmi();
      cudaDevices = parseNvidiaSmiIndices(rawOutput);
    } catch {
      cudaDevices = [];
    }
  }
  return { cpuThreads, totalRamBytes, cudaDevices };
}

/**
 * Función pura que deriva el despacho recomendado del motor a partir del hardware detectado:
 * todos los hilos de la máquina y todas las GPUs CUDA disponibles, sin reservas.
 */
export function recommendedMotorForHost(hw: HostHardware): RecommendedHostMotor {
  const cpuThreads = Number.isFinite(hw.cpuThreads) && hw.cpuThreads >= 1 ? Math.floor(hw.cpuThreads) : 1;
  const seenGpu = new Set<number>();
  const gpu: number[] = [];
  for (const device of hw.cudaDevices) {
    if (Number.isSafeInteger(device) && device >= 0 && !seenGpu.has(device)) {
      seenGpu.add(device);
      gpu.push(device);
    }
  }
  const hilos = Math.min(MAX_MOTOR_HILOS, Math.max(1, cpuThreads));
  return {
    hilos,
    gpu,
    soaTerreno: cpuThreads > 1 || gpu.length > 0,
    particionarPersonas: cpuThreads >= 4,
    // PERF3 (`app.ts`): `clonPorPaso: true` corre en el sitio con 0 ms de clon en pasos sin gestos
    // y conserva la residencia de `TileStore` + VRAM entre pasos (`false` invocaría `puntoDeRestauracion`).
    clonPorPaso: true,
  };
}

/**
 * Combina los límites de admisión del anfitrión (`hostParams`) con el despacho real para todos los
 * chips detectados y la cadencia de persistencia de producción.
 */
export function hostFullHardwareParams(base: WorldParams = DEFAULT_PARAMS, probe?: HostHardwareProbe): WorldParams {
  const hw = detectHostHardware(probe);
  const memory: HostMemory = probe?.memory
    ? probe.memory()
    : probe?.totalRamBytes
      ? { ...hostMemory(), fisicaBytes: hw.totalRamBytes }
      : hostMemory();
  const withLimits = hostParams(base, memory);
  const motor = recommendedMotorForHost(hw);
  return parseParams({
    motor,
    persistencia: { ...base.persistencia, cadaTicks: 100, ventanaEventosTicks: 24000 },
  }, withLimits);
}

/**
 * V17 (`RULES_VERSION 12`): modo de evolución abierta limitada únicamente por el hardware físico.
 * Activa todos los chips detectados (`hostFullHardwareParams`) junto con:
 * - presión ecológica realista (`recursos.*`, `agua.cuencas=0.36`, `agua.memoria=1`) para imponer
 *   selección malthusiana real y migración sin colapso;
 * - natalidad local (`natalidadVecindad=true`) y comunidades vivas sin tope ficticio (`maxComunidades=0`)
 *   con fisión tipo Dunbar, nombres ricos, deriva cultural bidireccional (`derivaCultural=1`) y
 *   ancla narrativa de largo alcance para S e I (`vinculoEncuentro=1`);
 * - especialización adaptativa de oficios (`aptitud=0.85`) + política neuronal autónoma y plasticidad
 *   Baldwin (`politicaPeso=0.80`, `politicaAutonomia=0.65`);
 * - tecnología funcional de alto cociente señal/ruido (`mejoraLocal=0.08`, `dosisCuanto=100`, `efectosHerramientas=true`);
 * - V19 fase 1 (`RULES_VERSION 13`): aprendizaje causal (L), acuerdos materiales (S) y fauna F/R/M.
 */
export function hostOpenWorldParams(base: WorldParams = DEFAULT_PARAMS, probe?: HostHardwareProbe): WorldParams {
  const full = hostFullHardwareParams(base, probe);
  const { v23 } = full;
  return parseParams({
    // La materia tiene su propio integrador. Cuencas, estaciones y caminos aún alimentan las leyes V23.
    recursos: v23.materia ? full.recursos : {
      ...full.recursos,
      capacidadBosque: 0.74,
      capacidadPastizal: 0.52,
      capacidadOtros: 0.24,
      velocidadRegeneracion: 0.66,
      decaimientoFertilidad: 0.0022,
    },
    agua: { ...full.agua, cuencas: 0.36, memoria: 1 },
    // Sin obra, openWorldCaps todavía usa natalidadVecindad como marca del perfil abierto.
    poblacion: { ...full.poblacion, natalidadVecindad: !v23.natalidad || !v23.obra, radioVecindadNatalidad: 16 },
    // El grafo V23 sustituye afiliación y disolución. Los actos sociales conservan sus propios parámetros.
    social: { ...full.social, radioConvivencia: v23.comunidades ? 0 : 12, disolucion: v23.comunidades ? 0 : 1,
      maxComunidades: 0, derivaCultural: 1, vinculoEncuentro: 1,
      acuerdosMateriales: true, memoriaResultadosDias: 10 },
    conducta: { ...full.conducta, aptitud: 0.85, politicaPeso: 0.8, politicaAutonomia: 0.65,
      aprendizajeCausal: true, memoriaResultadoTicks: 2400 },
    fauna: { ...full.fauna, contactoContinuo: !v23.fauna, reservaReproductiva: !v23.fauna, fraccionReservaCria: 0.15, encuentroFertil: !v23.fauna },
    construccion: { ...full.construccion, modular: !v23.obra, poliminosYSinergia: !v23.obra },
    terreno: { ...full.terreno, caminosFisicos: true },
    // La química escalar todavía aporta caza y compuestos en los escalones parciales.
    quimica: { ...full.quimica, emergente: !(v23.obra && v23.fauna) },
    ecologia: { ...full.ecologia, amplitudEstacional: 0.25, periodoEstacionalDias: 20, escalaClimaticaCeldas: 64 },
    tecnologia: { ...full.tecnologia, evitarNoOp: !v23.tecnica, dosisCuanto: 100, mejoraLocal: 0.08,
      enfriamiento: 240, efectosHerramientas: !v23.tecnica, obrasPorPropiedades: !v23.obra },
  }, full);
}
