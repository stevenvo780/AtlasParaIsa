import assert from 'node:assert/strict';
import test from 'node:test';
import { setTimeout as pausa } from 'node:timers/promises';
import { paramsDeEncender } from '../scripts/lab/encender.mjs';
import { createWorld, stepWorld, TICKS_PER_DAY } from '../src/world/index.js';
import { crearMotor, perfilPercepcionV32 } from '../src/world/motor/coordinador.js';
import { digestoCanonico } from '../src/world/digesto.js';
import { parseParams } from '../src/world/params.js';
import { PercepcionGpu } from '../src/world/gpu-nativo/percepcion.js';

const params = paramsDeEncender({ regimen: 'abierto', hasta: 'duenos' });

test('un mundo de día 1 con V32 abre cero contextos CUDA', async () => {
  const mundo = createWorld(7, parseParams({ motor: { hilos: 2, percepcionV32: true } }, params));
  const motor = crearMotor(mundo, { hilos: 2, gpu: [], decisionGpu: 'siempre', verificar: false, semilla: 7, medirPaso: true });
  try {
    for (let i = 0; i < 4; i++) motor.paso([]);
    const perfil = perfilPercepcionV32(motor);
    assert.equal(perfil.length, 2);
    assert.equal(perfil.reduce((s, fila) => s + fila[4]!, 0), 0);
  } finally { await motor.cerrar(); }
});

test('lote maduro abre GPU 0 después de superar tamaño y EMA', async () => {
  const gpu = new PercepcionGpu(2, 1, true);
  try {
    const tick = TICKS_PER_DAY;
    gpu.observarCpu('fauna', 63, 1);
    assert.equal(gpu.usar('fauna', tick, 63), false);
    assert.equal(gpu.usar('fauna', tick, 90), false);
    gpu.observarCpu('fauna', 90, 10);
    assert.equal(gpu.usar('fauna', tick, 63), false);
    assert.equal(gpu.medidas.aperturas, 0);
    assert.equal(gpu.usar('fauna', tick, 90), false, 'la apertura vive en segundo plano');
    const limite = performance.now() + 12000;
    while (!gpu.usar('fauna', tick, 90)) {
      assert.ok(performance.now() < limite, gpu.ultimoError || 'GPU 0 no quedó lista');
      await pausa(25);
    }
    assert.equal(gpu.medidas.aperturas, 1);
  } finally { gpu.cerrar(); }
});

test('h=1 con V32 habilitado produce el mismo digesto canónico que CPU', () => {
  const mundos = [false, true].map(percepcionV32 =>
    createWorld(7, parseParams({ motor: { hilos: 1, gpu: [], percepcionV32 } }, params)));
  for (const mundo of mundos) for (let i = 0; i < 4; i++) stepWorld(mundo);
  assert.equal(digestoCanonico(mundos[0]!), digestoCanonico(mundos[1]!));
});
