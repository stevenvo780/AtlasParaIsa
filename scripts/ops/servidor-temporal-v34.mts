/**
 * Levanta `dist/server/server/main.js` en 127.0.0.1 con `CARTA_DATA_DIR` temporal, contraseña al azar y GPU 0.
 * `conServidorTemporal({ puerto?, loteMinimo }, fn)` espera `/health`, pasa `{ url, password, signal }` y al salir mata el proceso y borra los datos.
 * No tiene CLI: lo importa `puerta-verdad-ui-v34.mts`.
 */
import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as esperar } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';

const raiz = fileURLToPath(new URL('../../', import.meta.url));
const host = '127.0.0.1';

async function comprobarPuerto(puerto = 0): Promise<number> {
  const prueba = createServer();
  const ocupado = await new Promise<number>((resolve, reject) => {
    prueba.once('error', reject);
    prueba.listen(puerto, host, () => {
      const direccion = prueba.address();
      if (!direccion || typeof direccion === 'string') {
        prueba.close(() => reject(new Error('No se obtuvo un puerto TCP.')));
        return;
      }
      prueba.close(error => error ? reject(error) : resolve(direccion.port));
    });
  });
  return ocupado;
}

export async function conServidorTemporal<T>(
  opciones: { puerto?: number; loteMinimo: number },
  ejecutar: (servidor: { url: string; password: string; signal: AbortSignal }) => Promise<T>,
): Promise<T> {
  const puerto = await comprobarPuerto(opciones.puerto);
  const url = `http://${host}:${puerto}`;
  const password = randomBytes(24).toString('hex');
  const datos = await mkdtemp(join(tmpdir(), 'carta-puerta-v34-'));
  const entorno = Object.fromEntries(Object.entries(process.env).filter(([clave]) =>
    !clave.startsWith('CARTA_') && !['CUDA_VISIBLE_DEVICES', 'CUDA_DEVICE_ORDER', 'COMPUTE_NVRTC'].includes(clave)));
  const abortar = new AbortController();
  const detener = () => abortar.abort(new Error('Puerta interrumpida'));
  process.once('SIGINT', detener);
  process.once('SIGTERM', detener);
  try {
    const servidor = spawn('bash', ['-c', `
      set -euo pipefail
      source scripts/systemd/torre/perfil-v24.sh
      source scripts/systemd/torre/perfil-presentacion-v32.sh
      exec nice -n 19 "$1" dist/server/server/main.js
    `, 'servidor-v34', process.execPath], {
      cwd: raiz,
      env: { ...entorno, HOST: host, PORT: String(puerto), CARTA_ORIGIN: url, CARTA_DATA_DIR: datos,
        CARTA_PASSWORD: password, CARTA_CINTA: '1', CARTA_PERCEPCION_V32_LOTE_MINIMO: String(opciones.loteMinimo),
        CUDA_DEVICE_ORDER: 'PCI_BUS_ID', CUDA_VISIBLE_DEVICES: '0',
        NODE_ENV: 'production', NODE_OPTIONS: '--max-old-space-size=4096' },
      stdio: ['ignore', 'ignore', 'pipe'],
    });
    let diagnostico = '';
    servidor.stderr?.setEncoding('utf8').on('data', (dato: string) => { diagnostico = (diagnostico + dato).slice(-3000); });
    const cerrado = new Promise<void>(resolve => servidor.once('close', () => resolve()));
    servidor.once('error', error => abortar.abort(error));
    let escuchando = false;
    try {
      const limite = Date.now() + 60_000;
      while (Date.now() < limite) {
        abortar.signal.throwIfAborted();
        if (servidor.exitCode !== null || servidor.signalCode !== null) break;
        const respuesta = await fetch(`${url}/health`, { signal: AbortSignal.timeout(2000) }).catch(() => null);
        if (respuesta) {
          await respuesta.body?.cancel();
          escuchando = true;
          break;
        }
        await esperar(350, undefined, { signal: abortar.signal });
      }
      if (!escuchando) throw new Error(`El servidor temporal no abrió el puerto ${puerto}. ${diagnostico}`);
      return await ejecutar({ url, password, signal: abortar.signal });
    } finally {
      servidor.kill('SIGTERM');
      const forzar = setTimeout(() => servidor.kill('SIGKILL'), 15_000);
      try {
        await cerrado;
        await comprobarPuerto(puerto);
      } finally { clearTimeout(forzar); }
    }
  } finally {
    process.removeListener('SIGINT', detener);
    process.removeListener('SIGTERM', detener);
    await rm(datos, { force: true, recursive: true });
  }
}
