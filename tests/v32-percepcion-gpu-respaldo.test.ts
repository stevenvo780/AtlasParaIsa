/**
 * V32: ante CUDA, OOM, eco inválido o candidata corrupta, la percepción cae a CPU en el mismo tick y conserva el libro.
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import { paramsDeEncender, balanceConservacion } from '../scripts/lab/encender.mjs';
import { createWorld, stepWorld } from '../src/world/index.js';
import { TICKS_PER_DAY } from '../src/world/mundo/tipos.js';
import { comprobarInvariantes } from '../src/world/invariantes.js';
import { cerrarGpuPercepcion, gpuPercepcionDe, ligarGpuPercepcion, PercepcionGpu } from '../src/world/gpu-nativo/percepcion.js';
import { DispositivoGpu } from '../src/world/gpu-nativo/dispositivo.js';

for (const fallo of ['CUDA', 'OOM', 'eco'] as const) {
  test(`fauna cae a CPU en el mismo tick ante ${fallo} y conserva el libro`, t => {
    const mundo = createWorld(7, paramsDeEncender({ regimen: 'abierto', hasta: 'duenos' }));
    stepWorld(mundo);
    mundo.tick = TICKS_PER_DAY + 3;
    process.env.CARTA_PERCEPCION_V32_LOTE_MINIMO = '32';
    t.after(() => delete process.env.CARTA_PERCEPCION_V32_LOTE_MINIMO);
    ligarGpuPercepcion(mundo, 2, 3, true);
    t.after(() => cerrarGpuPercepcion(mundo));
    const gpu = gpuPercepcionDe(mundo)!;
    assert.ok(gpu.abrir(), gpu.ultimoError);
    gpu.observarCpu('fauna', 100, 10);
    if (fallo === 'CUDA') t.mock.method(DispositivoGpu.prototype, 'lanzarKernel1D', () => { throw new Error('CUDA_ERROR_LAUNCH_FAILED'); });
    if (fallo === 'OOM') t.mock.method(DispositivoGpu.prototype, 'asignarVramSegura', () => ({
      ok: false, error: { ok: false, codigo: 2, nombre: 'CUDA_ERROR_OUT_OF_MEMORY', mensaje: 'OOM inyectado' },
    }));
    if (fallo === 'eco') {
      const recibir = PercepcionGpu.prototype.recibir;
      t.mock.method(PercepcionGpu.prototype, 'recibir', function (this: PercepcionGpu, ...args: Parameters<typeof recibir>) {
        const salida = recibir.apply(this, args);
        salida.setFloat64(0, args[1] - 1, true);
        return recibir.apply(this, args);
      });
    }
    const tick = mundo.tick + 1;
    stepWorld(mundo);
    assert.equal(mundo.tick, tick);
    assert.ok(gpu.medidas.respaldos >= 64, JSON.stringify(gpu.medidas));
    assert.equal(gpu.medidas.aceptadas, 0);
    assert.match(gpu.ultimoError ?? '', new RegExp(fallo === 'eco' ? 'Eco CUDA inválido' : fallo === 'OOM' ? 'OUT_OF_MEMORY' : 'LAUNCH_FAILED'));
    assert.ok(mundo.animals.some(a => a.lastDecision === tick));
    assert.equal(balanceConservacion(mundo)?.ok, true);
    assert.deepEqual(comprobarInvariantes(mundo).filter(v => v.gravedad === 'dura'), []);
  });
}

test('personas descarta una candidata corrupta y completa F3/F4 en CPU', t => {
  const mundo = createWorld(42, paramsDeEncender({ regimen: 'abierto', hasta: 'duenos' }));
  stepWorld(mundo);
  mundo.tick = TICKS_PER_DAY + 3;
  for (const p of mundo.people) p.decisionAt = mundo.tick;
  ligarGpuPercepcion(mundo, 2, 3, true);
  t.after(() => cerrarGpuPercepcion(mundo));
  const gpu = gpuPercepcionDe(mundo)!;
  assert.ok(gpu.abrir(), gpu.ultimoError);
  t.mock.method(gpu.coste.personas, 'usarGpu', (filas: number) => filas > 0);

  const recibir = gpu.recibir.bind(gpu);
  t.mock.method(gpu, 'recibir', (...args: Parameters<typeof recibir>) => {
    const salida = recibir(...args);
    salida.setUint16(32, 65534, true);
    return salida;
  });

  const tick = mundo.tick + 1;
  stepWorld(mundo);
  assert.equal(mundo.tick, tick);
  assert.ok(gpu.medidas.respaldos > 0);
  assert.equal(gpu.medidas.aceptadas, 0);
  assert.match(gpu.ultimoError ?? '', /Candidata CUDA fuera de la ventana/);
  assert.equal(balanceConservacion(mundo)?.ok, true);
  assert.deepEqual(comprobarInvariantes(mundo).filter(v => v.gravedad === 'dura'), []);
});
