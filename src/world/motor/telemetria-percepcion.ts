/**
 * Telemetría de percepción en un SAB: una fila por dueño, leída por el coordinador tras publicar.
 */
import { cargarAddon, errorCargaAddon } from '../gpu-nativo/addon.js';
import { loteMinimoV32, type MedidasPercepcion, type PercepcionGpu } from '../gpu-nativo/percepcion.js';
import type { TelemetriaGpuPercepcion } from './contratos.js';

// Orden de prioridad entre dueños: un fallo visible prevalece sobre la ruta de los demás.
const ESTADOS = ['reposo', 'cpu', 'ok', 'error'] as const;
const CAMPOS = ['aperturas', 'aceptadas', 'rechazadas', 'respaldos', 'esperas',
  'subidaBytes', 'bajadaBytes', 'vramBytes', 'cudaMs', 'paredMs', 'esperaMs'] as const satisfies readonly (keyof MedidasPercepcion)[];
const MEDIDAS = 3;
const ANCHO = MEDIDAS + CAMPOS.length;

/** Una fila por hilo: estado, sesión y lote mínimo, y a continuación las medidas de percepción. */
export function reservarTelemetriaPercepcion(hilos: number): Float64Array<SharedArrayBuffer> {
  return new Float64Array(new SharedArrayBuffer(hilos * ANCHO * Float64Array.BYTES_PER_ELEMENT));
}

/** Cada dueño escribe solo su fila. El coordinador la lee tras la barrera de publicación. */
export function publicarTelemetriaPercepcion(ranuras: Float64Array, hilo: number, gpu: PercepcionGpu): void {
  const inicio = hilo * ANCHO;
  ranuras[inicio] = ESTADOS.indexOf(gpu.estadoTelemetria);
  ranuras[inicio + 1] = Number(gpu.sesionAbierta);
  ranuras[inicio + 2] = gpu.loteMinimo;
  for (let i = 0; i < CAMPOS.length; i++) ranuras[inicio + MEDIDAS + i] = gpu.medidas[CAMPOS[i]!];
}

/** Suma las filas publicadas. Con un solo hilo no carga el addon: la telemetría queda en CPU. */
export function reunirTelemetriaPercepcion(habilitada: boolean, hilos: number, ranuras?: Float64Array): TelemetriaGpuPercepcion {
  const addonCargado = habilitada && hilos > 1 && cargarAddon() !== null;
  const gpu: TelemetriaGpuPercepcion = {
    habilitada, addonCargado, dispositivo: 0, estado: 'cpu', loteMinimo: loteMinimoV32(), duenosActivos: 0,
    aperturas: 0, aceptadas: 0, rechazadas: 0, respaldos: 0, esperas: 0, subidaBytes: 0, bajadaBytes: 0,
    vramBytes: 0, cudaMs: 0, paredMs: 0, esperaMs: 0,
  };
  let estado = 0;
  if (ranuras) {
    for (let inicio = 0; inicio < ranuras.length; inicio += ANCHO) {
      estado = Math.max(estado, ranuras[inicio]!);
      gpu.duenosActivos += ranuras[inicio + 1]!;
      gpu.loteMinimo = ranuras[inicio + 2] || gpu.loteMinimo;
      for (let i = 0; i < CAMPOS.length; i++) gpu[CAMPOS[i]!] += ranuras[inicio + MEDIDAS + i]!;
    }
  }
  if (habilitada && hilos > 1 && process.env.CARTA_PERCEPCION_V32_SOLO_CPU !== '1') {
    gpu.estado = addonCargado ? ESTADOS[estado]!
      : errorCargaAddon()?.startsWith('atlas_gpu.node no encontrado') ? 'no-compilado' : 'error';
  }
  return gpu;
}
