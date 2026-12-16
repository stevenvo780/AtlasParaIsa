/**
 * Carga perezosa de atlas-gpu: si falta el .node o libcuda.so.1 devuelve null
 * y el motor sigue en CPU sin excepciones (Constitución VI). CARTA_GPU_NATIVO_RUTA
 * apunta a otro .node de prueba.
 */
import { existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

/** Error estructurado del addon (`ok: false`). El contrato no usa excepciones. */
export interface ErrorGpu {
  ok: false;
  codigo: number;
  nombre: string;
  mensaje: string;
}
/** Éxito con carga útil, o ErrorGpu. */
export type Resultado<T extends object = object> = ({ ok: true } & T) | ErrorGpu;

/** Dispositivo CUDA visible: nombre, VRAM, compute capability e id PCI. */
export interface DispositivoInfo {
  indice: number;
  nombre: string;
  vramTotal: number;
  vramLibre: number;
  ccMayor: number;
  ccMenor: number;
  pciBusId: string;
}

/** Argumento de kernel: puntero VRAM (con o sin `tipo`) o escalar con tipo de firma. */
export type ArgKernel =
  | { tipo: 'vram'; vramId: number }
  | { vramId: number }
  | { tipo: 'u32' | 'i32' | 'f32' | 'f64' | 'i64'; valor: number };

/** Tipos de firma PTX que el addon contrasta al cargar el módulo. */
export type TipoFirma = 'vram' | 'u32' | 'i32' | 'f32' | 'f64' | 'i64';
/** Función a resolver en el PTX: nombre y orden de argumentos. */
export type FuncionSpec = { nombre: string; args: TipoFirma[] };

/** Superficie cruda del .node. Cada método devuelve Resultado. */
export interface AddonCrudo {
  disponible(rutaLib?: string): Resultado<{ disponible: boolean }>;
  listarDispositivos(): Resultado<{ dispositivos: DispositivoInfo[] }>;
  abrirDispositivo(indice: number, vramMinLibreBytes?: number): Resultado<{
    devId: number; indice: number; vramLibre: number; vramTotal: number;
  }>;
  cerrarDispositivo(devId: number): Resultado;
  alineacionSab(buffer: unknown, alineacion: number): Resultado<{ offset: number }>;
  registrarHost(buffer: unknown, offsetBytes: number, longitudBytes: number, devId: number): Resultado<{ regId: number }>;
  desregistrarHost(regId: number): Resultado;
  asignarVram(devId: number, bytes: number): Resultado<{ vramId: number; bytes: number }>;
  liberarVram(vramId: number): Resultado;
  crearStream(devId: number): Resultado<{ streamId: number }>;
  destruirStream(streamId: number): Resultado;
  crearEvento(devId: number): Resultado<{ evId: number }>;
  destruirEvento(evId: number): Resultado;
  ptxPercepcion?(kernel: number): string;
  cargarPtx(devId: number, ptx: string, funciones: FuncionSpec[]): Resultado<{
    modId: number; funciones: { nombre: string; fnId: number }[];
    /** true si el driver valido la ABI con cuFuncGetParamInfo (ademas del PTX). */
    abiDriver: boolean;
  }>;
  descargarModulo(modId: number): Resultado;
  copiarHtoDAsync(devId: number, vramId: number, vramOffset: number, regId: number, hostOffset: number, bytes: number, streamId: number): Resultado;
  copiarDtoHAsync(devId: number, regId: number, hostOffset: number, vramId: number, vramOffset: number, bytes: number, streamId: number): Resultado;
  lanzarKernel1D(devId: number, fnId: number, gridX: number, blockX: number, streamId: number, args: ArgKernel[]): Resultado;
  grabarEvento(devId: number, evId: number, streamId: number): Resultado;
  esperarEvento(devId: number, evId: number): Resultado;
  tiempoEventos?(devId: number, desde: number, hasta: number): Resultado<{ ms: number }>;
  consultarEvento(devId: number, evId: number): Resultado<{ listo: boolean }>;
  esperarEventoEnStream(devId: number, streamId: number, evId: number): Resultado;
  sincronizarStream(devId: number, streamId: number): Resultado;
  /** Estado interno del addon (sin punteros): puente V8, recursos huerfanos y reintentos de liberacion. */
  diagnostico?(): Resultado<{
    puenteV8Ok: boolean; accesosV8: number; bibliotecaFijada: boolean; fallosCleanup: number; reintentosHuerfanos: number;
    registrosHost: number; registrosHuerfanos: number; modulos: number; modulosPendientes: number; modulosHuerfanos: number;
    dispositivos: number; dispositivosHuerfanos: number;
  }>;
  autoprueba(devId: number, elementos?: number): Resultado<{
    elementos: number; errores: number; bytes: number;
    h2dUs: number; kernelUs: number; dtohUs: number; totalUs: number;
  }>;
}

let cache: AddonCrudo | null | undefined;
let rutaCargada: string | undefined;
let errorCarga: string | null = null;

function candidatos(): string[] {
  const aqui = dirname(fileURLToPath(import.meta.url));
  const lista: string[] = [];
  const env = process.env.CARTA_GPU_NATIVO_RUTA;
  if (env) lista.push(env);
  lista.push(join(aqui, '../../../native/atlas-gpu/build/atlas_gpu.node'));
  lista.push(join(aqui, '../../../../native/atlas-gpu/build/atlas_gpu.node'));
  lista.push(join(process.cwd(), 'native/atlas-gpu/build/atlas_gpu.node'));
  return lista;
}

/** Carga el addon una sola vez; null si no esta disponible. Nunca lanza. */
export function cargarAddon(): AddonCrudo | null {
  if (cache !== undefined) return cache;
  const req = createRequire(import.meta.url);
  for (const ruta of candidatos()) {
    if (!existsSync(ruta)) continue;
    try {
      cache = req(ruta) as AddonCrudo;
      rutaCargada = ruta;
      errorCarga = null;
      return cache;
    } catch (e) {
      errorCarga = e instanceof Error ? e.message : String(e);
    }
  }
  if (errorCarga === null) errorCarga = 'atlas_gpu.node no encontrado (compila con scripts/gpu/compilar-addon.sh)';
  cache = null;
  return null;
}

/** Ultimo error de carga del .node, o null si cargo bien. */
export function errorCargaAddon(): string | null {
  if (cache === undefined) cargarAddon();
  return errorCarga;
}

/** Reinicia la cache (solo para pruebas). */
export function reiniciarCacheAddon(): void {
  cache = undefined;
  errorCarga = null;
}

/**
 * true si la CUDA Driver API responde. Con rutaLib explicita prueba esa
 * libreria (degradacion limpia ante rutas inexistentes). Nunca lanza.
 */
export function disponible(rutaLib?: string): boolean {
  const addon = cargarAddon();
  if (addon === null) return false;
  try {
    const r = rutaLib === undefined ? addon.disponible() : addon.disponible(rutaLib);
    return r.ok && r.disponible;
  } catch {
    return false;
  }
}

/** Lista dispositivos; [] si el addon o CUDA no estan. Nunca lanza. */
export function listarDispositivos(): DispositivoInfo[] {
  const addon = cargarAddon();
  if (addon === null) return [];
  try {
    const r = addon.listarDispositivos();
    return r.ok ? r.dispositivos : [];
  } catch {
    return [];
  }
}

/** Offset (<= alineacion-1) que alinea la base real del buffer. -1 si no hay addon. */
export function alineacionSab(buffer: SharedArrayBuffer | ArrayBuffer | ArrayBufferView, alineacion = 4096): number {
  const addon = cargarAddon();
  if (addon === null) return -1;
  try {
    const r = addon.alineacionSab(buffer, alineacion);
    return r.ok ? r.offset : -1;
  } catch {
    return -1;
  }
}

/** Predicado de ErrorGpu sobre un Resultado. */
export function esError(r: Resultado): r is ErrorGpu {
  return !r.ok;
}

/** Ruta del .node en caché, o undefined si no cargó. */
export function rutaAddonCargado(): string | undefined { cargarAddon(); return rutaCargada; }
