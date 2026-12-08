// Ayudas de prueba para el addon atlas-gpu con un libcuda.so.1 SIMULADO
// (tests/fixtures/fake-libcuda.cc): permite inyectar fallos del driver
// (cuMemHostUnregister, cuDevicePrimaryCtxRelease, cuModuleGetFunction,
// metadatos de parametros) sin tocar la GPU real ni asignar VRAM.
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const RAIZ = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
export const RUTA_ADDON = join(RAIZ, 'native/atlas-gpu/build/atlas_gpu.node');
const FUENTE = join(RAIZ, 'tests/fixtures/fake-libcuda.cc');

const base = mkdtempSync(join(tmpdir(), 'atlas-fake-cuda-'));
process.on('exit', () => { try { rmSync(base, { recursive: true, force: true }); } catch { /* best effort */ } });
const compilados = new Map<boolean, string>();

/** Compila (una vez por proceso y variante) el driver simulado y devuelve su directorio. */
export function directorioDriverFalso(conParamInfo: boolean): string {
  const previo = compilados.get(conParamInfo);
  if (previo !== undefined) return previo;
  const dir = join(base, conParamInfo ? 'con-paraminfo' : 'sin-paraminfo');
  mkdirSync(dir, { recursive: true });
  const args = ['-shared', '-fPIC', '-O1', '-std=c++17', ...(conParamInfo ? ['-DCON_PARAMINFO'] : []), FUENTE, '-o', join(dir, 'libcuda.so.1')];
  const r = spawnSync('g++', args, { encoding: 'utf8' });
  if (r.status !== 0) throw new Error(`no compila el driver simulado: ${r.stderr}`);
  compilados.set(conParamInfo, dir);
  return dir;
}

export interface OpcionesScript {
  conParamInfo?: boolean;
  env?: Record<string, string>;
}
export interface SalidaScript<T> {
  resultado: T;
  log: string[];
  stdout: string;
  stderr: string;
  status: number | null;
}

/**
 * Ejecuta `script` (CommonJS) en un proceso `node` nuevo cuyo libcuda.so.1 es el simulado.
 * El script ve ADDON y FAKE_CUDA_DIR en process.env, y debe imprimir una linea `RESULTADO:<json>`.
 * Los ficheros-bandera de FAKE_CUDA_DIR (fail_unregister, fail_release) se pueden crear/borrar en vivo.
 */
export function correrConDriverFalso<T = unknown>(script: string, opciones: OpcionesScript = {}): SalidaScript<T> {
  if (!existsSync(RUTA_ADDON)) throw new Error('addon no compilado');
  const dirDriver = directorioDriverFalso(opciones.conParamInfo ?? true);
  const ejecucion = mkdtempSync(join(base, 'ejec-'));
  const ctl = join(ejecucion, 'ctl'); mkdirSync(ctl);
  const logRuta = join(ejecucion, 'driver.log'); writeFileSync(logRuta, '');
  const rutaScript = join(ejecucion, 'script.cjs'); writeFileSync(rutaScript, script);
  const r = spawnSync(process.execPath, [rutaScript], {
    encoding: 'utf8', timeout: 60_000,
    env: {
      ...process.env,
      LD_LIBRARY_PATH: `${dirDriver}${process.env.LD_LIBRARY_PATH ? `:${process.env.LD_LIBRARY_PATH}` : ''}`,
      ADDON: RUTA_ADDON, FAKE_CUDA_DIR: ctl, FAKE_CUDA_LOG: logRuta,
      ...opciones.env,
    },
  });
  const linea = r.stdout.split('\n').find((l) => l.startsWith('RESULTADO:'));
  if (linea === undefined) throw new Error(`el script no imprimio RESULTADO (status=${r.status}): ${r.stdout}\n${r.stderr}`);
  const log = readFileSync(logRuta, 'utf8').split('\n').filter((l) => l.length > 0);
  return { resultado: JSON.parse(linea.slice('RESULTADO:'.length)) as T, log, stdout: r.stdout, stderr: r.stderr, status: r.status };
}
