/**
 * V32: bajo 256 filas no hay contexto CUDA ni VRAM; el lote maduro abre GPU 0 y cede si la pared supera a la CPU.
 * Apagada por defecto, el digesto de h=1 coincide con CPU y un rechazo de asa suelta el precalentamiento.
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import { setTimeout as pausa } from 'node:timers/promises';
import { paramsDeEncender } from '../scripts/lab/encender.mjs';
import { createWorld, stepWorld, TICKS_PER_DAY } from '../src/world/index.js';
import { crearMotor, perfilPercepcionV32 } from '../src/world/motor/coordinador.js';
import { digestoCanonico } from '../src/world/digesto.js';
import { parseParams } from '../src/world/params.js';
import { cargarAddon } from '../src/world/gpu-nativo/addon.js';
import { DispositivoGpu } from '../src/world/gpu-nativo/dispositivo.js';
import { PercepcionGpu, gpuPercepcionDe, loteMinimoV32 } from '../src/world/gpu-nativo/percepcion.js';
import { CosteGpu } from '../src/world/gpu-nativo/coste.js';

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

test('con lotes < 256 hay 0 contextos CUDA abiertos y 0 MiB de VRAM', () => {
  const diagnostico = cargarAddon()!.diagnostico!;
  const antes = diagnostico();
  assert.ok(antes.ok);
  const gpu = new PercepcionGpu(2, 1, true);
  try {
    assert.equal(gpu.loteMinimo, 256);
    // EMA alta a proposito: ni con coste CPU alto se precalienta bajo el umbral.
    gpu.observarCpu('fauna', 255, 10);
    gpu.observarCpu('personas', 255, 10);
    for (const filas of [1, 86, 160, 255]) {
      assert.equal(gpu.usar('fauna', TICKS_PER_DAY, filas), false);
      assert.equal(gpu.usar('personas', TICKS_PER_DAY, filas), false);
    }
    assert.equal(gpu.medidas.aperturas, 0, 'ningun precalentamiento bajo 256');
    assert.equal(gpu.medidas.vramBytes, 0, '0 MiB de VRAM bajo 256');
    const despues = diagnostico();
    assert.ok(despues.ok);
    assert.equal(despues.dispositivos, antes.dispositivos, '0 contextos CUDA abiertos bajo 256');
  } finally { gpu.cerrar(); }
});

test('lote maduro abre GPU 0 después de superar tamaño y EMA', async () => {
  const gpu = new PercepcionGpu(2, 1, true);
  try {
    const tick = TICKS_PER_DAY;
    gpu.observarCpu('fauna', 255, 1);
    assert.equal(gpu.usar('fauna', tick, 255), false);
    assert.equal(gpu.usar('fauna', tick, 300), false);
    gpu.observarCpu('fauna', 300, 10);
    assert.equal(gpu.usar('fauna', tick, 255), false, 'loteMinimo de fauna es 256');
    assert.equal(gpu.usar('fauna', tick, 86), false, 'a 1x (~86/dueno) no se activa la GPU');
    assert.equal(gpu.medidas.aperturas, 0);
    assert.equal(gpu.medidas.vramBytes, 0);
    assert.equal(gpu.usar('fauna', tick, 256), false, 'la apertura vive en segundo plano');
    const limite = performance.now() + 12000;
    while (!gpu.usar('fauna', tick, 256)) {
      assert.ok(performance.now() < limite, gpu.ultimoError || 'GPU 0 no quedó lista');
      await pausa(25);
    }
    assert.equal(gpu.medidas.aperturas, 1);
  } finally { gpu.cerrar(); }
});

test('umbral 256 por defecto, configurable, y cesion si la pared GPU supera a la CPU', () => {
  assert.equal(loteMinimoV32(), 256);
  assert.equal(loteMinimoV32(32), 32);
  process.env.CARTA_PERCEPCION_V32_LOTE_MINIMO = '48';
  try { assert.equal(loteMinimoV32(), 48); } finally { delete process.env.CARTA_PERCEPCION_V32_LOTE_MINIMO; }
  const gpu = new PercepcionGpu(2, 1, true);
  try {
    gpu.observarCpu('fauna', 300, 10);
    gpu.observarCpu('personas', 300, 10);
    assert.equal(gpu.coste.fauna.puedeUsar(255), false);
    assert.equal(gpu.coste.fauna.puedeUsar(256), true);
    assert.equal(gpu.coste.personas.puedeUsar(86), false);
    assert.equal(gpu.coste.personas.puedeUsar(256), true);
  } finally { gpu.cerrar(); }
  const coste = new CosteGpu({ loteMinimo: 256 });
  coste.observarCpu(10, 300);
  assert.equal(coste.usarGpu(255), false);
  assert.equal(coste.usarGpu(256), true);
  for (let i = 0; i < 64; i++) coste.observarParedGpu(20);
  assert.equal(coste.cedido, true);
  assert.equal(coste.activo, false);
  assert.match(coste.motivoCesion ?? '', /pared GPU .* > EMA CPU/);
  assert.equal(coste.usarGpu(300), false, 'cedido no vuelve a GPU sin sonda');
  // Tras el backoff, la sonda se juzga por pared: si sigue por encima de la
  // EMA CPU vuelve a ceder con backoff mayor, sin reactivar en ciclos.
  for (let i = 0; i < 64; i++) coste.observarCpu(10, 300);
  assert.equal(coste.sondeando, true);
  assert.equal(coste.usarGpu(300), true, 'sonda concedida');
  coste.observarParedGpu(20);
  assert.equal(coste.cedido, true);
  assert.equal(coste.activo, false);
  assert.match(coste.motivoCesion ?? '', /sonda por pared/);
  assert.equal(coste.proximaSondaEn, 128);
});

test('sin percepcionV32 no se liga ninguna GPU (apagada por defecto)', async () => {
  const mundo = createWorld(7, parseParams({ motor: { hilos: 2, gpu: [] } }, params));
  const motor = crearMotor(mundo, { hilos: 2, gpu: [], decisionGpu: 'siempre', verificar: false, semilla: 7, medirPaso: true });
  try {
    for (let i = 0; i < 2; i++) motor.paso([]);
    assert.equal(gpuPercepcionDe(mundo), undefined);
  } finally { await motor.cerrar(); }
});

test('h=1 con V32 habilitado produce el mismo digesto canónico que CPU', () => {
  const mundos = [false, true].map(percepcionV32 =>
    createWorld(7, parseParams({ motor: { hilos: 1, gpu: [], percepcionV32 } }, params)));
  for (const mundo of mundos) for (let i = 0; i < 4; i++) stepWorld(mundo);
  assert.equal(digestoCanonico(mundos[0]!), digestoCanonico(mundos[1]!));
});

test('un rechazo al abrir el asa del dueño libera el contexto de precalentamiento', async t => {
  const diagnosticados = () => {
    const d = cargarAddon()!.diagnostico!();
    assert.ok(d.ok);
    return d.dispositivos;
  };
  const iniciales = diagnosticados();
  const gpu = new PercepcionGpu(2, 1, true);
  t.after(() => gpu.cerrar());
  t.mock.method(DispositivoGpu, 'abrir', () => ({
    ok: false, error: { ok: false, codigo: 2, nombre: 'CUDA_ERROR_OUT_OF_MEMORY', mensaje: 'rechazo de apertura inyectado' },
  }));
  gpu.observarCpu('fauna', 300, 10);
  const limite = performance.now() + 12000;
  while (!gpu.ultimoError) {
    assert.equal(gpu.usar('fauna', TICKS_PER_DAY, 300), false);
    assert.ok(performance.now() < limite);
    await pausa(25);
  }
  assert.equal(gpu.ultimoError, 'rechazo de apertura inyectado');
  const liberacion = performance.now() + 12000;
  while (diagnosticados() !== iniciales) {
    assert.ok(performance.now() < liberacion, 'el Worker de precalentamiento retuvo el contexto');
    await pausa(25);
  }
});
