import test from 'node:test';
import assert from 'node:assert/strict';
import { Worker } from 'node:worker_threads';
import {
  alineacionSab, disponible, DispositivoGpu, PTX_AUTOPRUEBA, StagingDoble,
} from '../src/world/gpu-nativo/index.js';

const N = 8192; // 32 KiB de entrada + 32 KiB de salida: ultraligero.

const CODIGO_WORKER = `
const { parentPort, workerData } = require('node:worker_threads');
const entrada = new Float32Array(workerData.sab, workerData.offset, workerData.n);
const salida = new Float32Array(workerData.sab, workerData.offset + workerData.n * 4, workerData.n);
for (let i = 0; i < workerData.n; i++) entrada[i] = (i % 512) * 0.5 - 64;
parentPort.postMessage('escrito');
parentPort.on('message', (m) => {
  if (m !== 'verifica') return;
  let errores = 0;
  for (let i = 0; i < workerData.n; i++) {
    const esperado = 2 * ((i % 512) * 0.5 - 64) + 1;
    if (salida[i] !== esperado) errores++;
  }
  parentPort.postMessage({ errores });
});
`;

test('alineacionSab da un offset real multiplo de 4096 y el registro pinned lo acepta', (t) => {
  if (!disponible()) { t.skip('sin CUDA'); return; }
  const staging = new StagingDoble(128 * 1024);
  assert.equal(staging.alineacionReal, true);
  assert.ok(staging.offsetAlineado >= 0 && staging.offsetAlineado <= 4095);
  assert.equal(alineacionSab(staging.sab, 4096), staging.offsetAlineado);
  // El addon rechaza direcciones no alineadas: registrar con exito
  // prueba que (ptr + offset) % 4096 === 0 sobre el puntero real.
  const apertura = DispositivoGpu.abrir(0);
  assert.ok(apertura.ok);
  try {
    const regId = staging.registrar(apertura.dispositivo);
    assert.ok(regId > 0);
    assert.equal(staging.registrado, true);
    staging.desregistrar();
    assert.equal(staging.registrado, false);
    staging.desregistrar();
  } finally {
    apertura.dispositivo.cerrar();
  }
});

test('doble bufer: b = tick & 1 con vistas disjuntas', () => {
  const staging = new StagingDoble(64 * 1024);
  assert.equal(staging.buferDeTick(0), 0);
  assert.equal(staging.buferDeTick(1), 1);
  assert.equal(staging.buferDeTick(2), 0);
  assert.equal(staging.buferDeTick(7), 1);
  staging.vista(0)[0] = 11;
  staging.vista(1)[0] = 22;
  assert.equal(staging.vista(0)[0], 11);
  assert.equal(staging.vista(1)[0], 22);
  assert.equal(staging.offsetEnRegistro(1, 8), staging.bytesPorBufer + 8);
});

test('Worker escribe al SAB, GPU 0 calcula 2x+1 y el Worker lo lee exacto', async (t) => {
  if (!disponible()) { t.skip('sin CUDA'); return; }
  const staging = new StagingDoble(128 * 1024);
  const apertura = DispositivoGpu.abrir(0);
  assert.ok(apertura.ok);
  const dev = apertura.dispositivo;
  const worker = new Worker(CODIGO_WORKER, {
    eval: true,
    workerData: { sab: staging.sab, offset: staging.offsetAlineado, n: N },
  });
  try {
    staging.registrar(dev);
    const regId = staging.regId!;
    const streamId = dev.crearStream();
    const evId = dev.crearEvento();
    const vramIn = dev.asignarVram(N * 4);
    const vramOut = dev.asignarVram(N * 4);
    const { fnIdPorNombre } = dev.cargarPtx(PTX_AUTOPRUEBA, ['autoprueba']);
    const fnId = fnIdPorNombre.get('autoprueba')!;

    await new Promise<void>((resolve, reject) => {
      worker.once('message', (m: unknown) => (m === 'escrito' ? resolve() : reject(new Error(String(m)))));
      worker.once('error', reject);
    });

    dev.copiarHtoD(vramIn, 0, regId, staging.offsetEnRegistro(0, 0), N * 4, streamId);
    dev.lanzarKernel1D(fnId, Math.ceil(N / 256), 256, streamId, [
      { tipo: 'vram', vramId: vramIn },
      { tipo: 'vram', vramId: vramOut },
      { tipo: 'u32', valor: N },
    ]);
    dev.copiarDtoH(regId, staging.offsetEnRegistro(0, N * 4), vramOut, 0, N * 4, streamId);
    dev.grabarEvento(evId, streamId);
    dev.esperarEvento(evId);
    assert.equal(dev.consultarEvento(evId), true);

    const veredicto = new Promise<{ errores: number }>((resolve, reject) => {
      worker.once('message', (m: { errores: number }) => resolve(m));
      worker.once('error', reject);
    });
    worker.postMessage('verifica');
    const { errores } = await veredicto;
    assert.equal(errores, 0);
  } finally {
    await worker.terminate();
    staging.desregistrar();
    dev.cerrar();
    dev.cerrar();
  }
});
