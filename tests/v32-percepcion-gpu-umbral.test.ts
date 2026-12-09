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

test('lote maduro abre GPU 0 después de superar tamaño y EMA', async () => {
  const gpu = new PercepcionGpu(2, 1, true);
  try {
    const tick = TICKS_PER_DAY;
    gpu.observarCpu('fauna', 159, 1);
    assert.equal(gpu.usar('fauna', tick, 159), false);
    assert.equal(gpu.usar('fauna', tick, 200), false);
    gpu.observarCpu('fauna', 200, 10);
    assert.equal(gpu.usar('fauna', tick, 159), false, 'loteMinimo de fauna es 160');
    assert.equal(gpu.usar('fauna', tick, 86), false, 'a 1x (~86/dueno) no se activa la GPU');
    assert.equal(gpu.medidas.aperturas, 0);
    assert.equal(gpu.usar('fauna', tick, 160), false, 'la apertura vive en segundo plano');
    const limite = performance.now() + 12000;
    while (!gpu.usar('fauna', tick, 160)) {
      assert.ok(performance.now() < limite, gpu.ultimoError || 'GPU 0 no quedó lista');
      await pausa(25);
    }
    assert.equal(gpu.medidas.aperturas, 1);
  } finally { gpu.cerrar(); }
});

test('umbral 160 por defecto, configurable, y cesion si la pared GPU supera a la CPU', () => {
  assert.equal(loteMinimoV32(), 160);
  assert.equal(loteMinimoV32(32), 32);
  process.env.CARTA_PERCEPCION_V32_LOTE_MINIMO = '48';
  try { assert.equal(loteMinimoV32(), 48); } finally { delete process.env.CARTA_PERCEPCION_V32_LOTE_MINIMO; }
  const gpu = new PercepcionGpu(2, 1, true);
  try {
    gpu.observarCpu('fauna', 200, 10);
    gpu.observarCpu('personas', 200, 10);
    assert.equal(gpu.coste.fauna.puedeUsar(159), false);
    assert.equal(gpu.coste.fauna.puedeUsar(160), true);
    assert.equal(gpu.coste.personas.puedeUsar(86), false);
    assert.equal(gpu.coste.personas.puedeUsar(160), true);
  } finally { gpu.cerrar(); }
  const coste = new CosteGpu({ loteMinimo: 160 });
  coste.observarCpu(10, 200);
  assert.equal(coste.usarGpu(159), false);
  assert.equal(coste.usarGpu(160), true);
  for (let i = 0; i < 64; i++) coste.observarParedGpu(20);
  assert.equal(coste.cedido, true);
  assert.equal(coste.activo, false);
  assert.match(coste.motivoCesion ?? '', /pared GPU .* > EMA CPU/);
  assert.equal(coste.usarGpu(200), false, 'cedido no vuelve a GPU sin sonda');
  // Tras el backoff, la sonda se juzga por pared: si sigue por encima de la
  // EMA CPU vuelve a ceder con backoff mayor, sin reactivar en ciclos.
  for (let i = 0; i < 64; i++) coste.observarCpu(10, 200);
  assert.equal(coste.sondeando, true);
  assert.equal(coste.usarGpu(200), true, 'sonda concedida');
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
  gpu.observarCpu('fauna', 200, 10);
  const limite = performance.now() + 12000;
  while (!gpu.ultimoError) {
    assert.equal(gpu.usar('fauna', TICKS_PER_DAY, 200), false);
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
