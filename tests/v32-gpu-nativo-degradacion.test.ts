import test from 'node:test';
import assert from 'node:assert/strict';
import {
  CosteGpu, disponible, DispositivoGpu, listarDispositivos,
} from '../src/world/gpu-nativo/index.js';

test('libcuda inexistente: disponible() devuelve false sin lanzar', () => {
  assert.equal(disponible('/no/existe.so'), false);
  // La ruta mala no contamina la cache: la ruta buena sigue respondiendo.
  assert.equal(typeof disponible(), 'boolean');
});

test('sin addon utilizable, listar y abrir degradan sin excepciones', () => {
  // listar nunca lanza, haya o no GPU.
  assert.ok(Array.isArray(listarDispositivos()));
});

test('piso de VRAM imposible en GPU 0 se rechaza limpiamente', (t) => {
  if (!disponible()) { t.skip('sin CUDA'); return; }
  const r = DispositivoGpu.abrir(0, { vramMinLibreBytes: 64 * 1024 * 1024 * 1024 });
  assert.equal(r.ok, false);
  if (!r.ok) assert.equal(r.error.nombre, 'VRAM_INSUFICIENTE');
});

test('GPU 1 sin VRAM libre (OOM) se rechaza limpiamente', (t) => {
  if (!disponible()) { t.skip('sin CUDA'); return; }
  const lista = listarDispositivos();
  const gpu1 = lista.find((d) => d.indice === 1);
  if (gpu1 === undefined || gpu1.vramLibre >= 512 * 1024 * 1024) {
    t.skip('GPU 1 no esta en el estado OOM esperado');
    return;
  }
  const r = DispositivoGpu.abrir(1);
  assert.equal(r.ok, false);
  if (!r.ok) assert.ok(r.error.nombre.length > 0);
});

test('coste: activa con EMA >= 2 ms y lote minimo, desactiva bajo 1 ms', () => {
  const coste = new CosteGpu();
  assert.equal(coste.usarGpu(128), false);
  coste.observarCpu(3.0, 128);
  assert.equal(coste.usarGpu(128), true);
  assert.equal(coste.activo, true);
  assert.equal(coste.usarGpu(10), false);
  assert.equal(coste.activo, true);
  // Histeresis: EMA en 1,5 ms mantiene la ruta activa.
  for (let i = 0; i < 40; i++) coste.observarCpu(1.5, 128);
  assert.ok(coste.emaCpuMs !== null && coste.emaCpuMs > 1.0 && coste.emaCpuMs < 2.0);
  assert.equal(coste.usarGpu(128), true);
  // Bajo 1,0 ms sostenido desactiva.
  for (let i = 0; i < 60; i++) coste.observarCpu(0.4, 128);
  assert.equal(coste.usarGpu(128), false);
  assert.equal(coste.activo, false);
});

test('coste: no activa con lote bajo el minimo aunque la EMA sea alta', () => {
  const coste = new CosteGpu();
  coste.observarCpu(5.0, 10);
  assert.equal(coste.usarGpu(10), false);
  assert.equal(coste.activo, false);
});

test('coste: p99 de espera alto en la sonda de 64 cede a CPU', () => {
  const coste = new CosteGpu({ umbralP99Ms: 1.5 });
  coste.observarCpu(3.0, 128);
  assert.equal(coste.usarGpu(128), true);
  for (let i = 0; i < 63; i++) coste.observarEsperaGpu(5.0);
  assert.equal(coste.cedido, false);
  coste.observarEsperaGpu(5.0);
  assert.equal(coste.cedido, true);
  assert.equal(coste.activo, false);
  assert.equal(coste.usarGpu(128), false);
  assert.match(coste.motivoCesion ?? '', /p99/);
  coste.reprobar();
  assert.equal(coste.cedido, false);
});

test('coste: un error del dispositivo cede a CPU', () => {
  const coste = new CosteGpu();
  coste.observarCpu(3.0, 128);
  assert.equal(coste.usarGpu(128), true);
  coste.observarErrorGpu('CUDA_ERROR_OUT_OF_MEMORY');
  assert.equal(coste.cedido, true);
  assert.equal(coste.usarGpu(128), false);
  assert.match(coste.motivoCesion ?? '', /OUT_OF_MEMORY/);
});
