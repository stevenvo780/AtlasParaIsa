import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  autopruebaGpu, disponible, DispositivoGpu, listarDispositivos,
} from '../src/world/gpu-nativo/index.js';

const RAIZ = join(dirname(fileURLToPath(import.meta.url)), '..');

test('el addon compila con compilar-addon.sh y carga', () => {
  const r = spawnSync('bash', ['scripts/gpu/compilar-addon.sh'], { cwd: RAIZ, encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr || r.stdout);
  assert.equal(disponible(), true);
});

test('lista dispositivos con nombre, VRAM y capacidad de computo', (t) => {
  if (!disponible()) { t.skip('sin CUDA'); return; }
  const lista = listarDispositivos();
  assert.ok(lista.length >= 1);
  const gpu0 = lista.find((d) => d.indice === 0);
  assert.ok(gpu0);
  assert.match(gpu0.nombre, /NVIDIA/);
  assert.ok(gpu0.vramTotal > 1_000_000_000);
  assert.ok(gpu0.ccMayor >= 7);
  assert.ok(gpu0.pciBusId.length > 0);
});

test('autoprueba ligera 16384 floats en GPU 0: y = 2x + 1 sin errores', (t) => {
  if (!disponible()) { t.skip('sin CUDA'); return; }
  const r = autopruebaGpu(0, 16384);
  assert.ok(r.ok, r.ok ? '' : `${r.error.nombre}: ${r.error.mensaje}`);
  assert.equal(r.medicion.elementos, 16384);
  assert.equal(r.medicion.bytes, 65536);
  assert.equal(r.medicion.errores, 0);
  assert.ok(r.medicion.totalUs > 0);
  console.log(
    `autoprueba us: h2d=${r.medicion.h2dUs.toFixed(1)} kernel=${r.medicion.kernelUs.toFixed(1)} ` +
    `dtoh=${r.medicion.dtohUs.toFixed(1)} total=${r.medicion.totalUs.toFixed(1)}`,
  );
});

test('ciclo abrir/cerrar repetido sin fuga ni excepcion', (t) => {
  if (!disponible()) { t.skip('sin CUDA'); return; }
  for (let i = 0; i < 3; i++) {
    const apertura = DispositivoGpu.abrir(0);
    assert.ok(apertura.ok);
    apertura.dispositivo.cerrar();
    apertura.dispositivo.cerrar();
    assert.equal(apertura.dispositivo.cerrado, true);
  }
});
