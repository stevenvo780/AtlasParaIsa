/**
 * Puente GPU de la ecología: paridad estadística con la CPU, subida dispersa
 * acotada, caída limpia del subproceso y reparto Dual-GPU en la costura.
 */
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { createWorld, stepWorld, phaseAt } from '../src/world/index.js';
import { parseParams, paramsOf } from '../src/world/params.js';
import { closeEcosystemWorkers, ecosystemGpuDiagnostics, killGpuSubprocessForTest } from '../src/world/ecosystem.js';
import { stepEcosystem, stepLocalEcology } from '../src/world/ecosystem.js';
import { gpuNvrtcAvailable, ResidentGpuBridge, GPU_FIELDS } from '../src/world/gpu/puente.js';
import { dispositivosGpuApagados, EcosystemKernel, runParallelEcosystem } from '../src/world/ecosystem-kernel.js';
import { DEFAULT_PARAMS } from '../src/world/params.js';
import type { SharedTerrain } from '../src/world/soa/terreno.js';
import type { EcosystemBarrierEvent } from '../src/world/ecosystem-kernel.js';
import { TOLERANCIA_ECOLOGIA, asegurarParecidas, asegurarTeselasParecidas, diferencias } from './hardware/ecologia-gpu.js';

const available = gpuNvrtcAvailable();
const skip = available ? false : 'Sin NVRTC/CUDA: COMPUTE_NVRTC no está definido y /opt/cuda/lib64/libnvrtc.so no existe; backend GPU omitido (skip, nunca pass).';
after(async () => { await closeEcosystemWorkers(); });

function worldWith(gpu: readonly number[]) {
  return createWorld(51926, parseParams(gpu.length ? `motor.gpu=[${gpu.join(',')}],motor.hilos=1` : 'motor.hilos=1'));
}

for (const gpu of [[0], [1], [0, 1]] as const) {
  test(`T122 GPU residente gpu=[${gpu.join(',')}] y CPU 1 hilo coinciden por estadística en 600 pasos`, { skip }, t => {
    // Uno tras otro: el núcleo de la ecología es uno por proceso.
    const cpu = worldWith([]);
    for (let i = 0; i < 600; i++) stepWorld(cpu);
    const gpuWorld = worldWith(gpu);
    for (let i = 0; i < 600; i++) stepWorld(gpuWorld);
    assert.ok(ecosystemGpuDiagnostics(), 'la ecología pasó por la GPU');
    asegurarTeselasParecidas(t, cpu.tiles, gpuWorld.tiles);
  });
}

test('T122 subida dispersa <= 1 MB/paso y subida/bajada medidas por separado', { skip }, () => {
  const world = worldWith([0]);
  for (let i = 0; i < 20; i++) stepWorld(world);
  // Cambio local de actor: una sola tesela (una página) entre ticks ecológicos.
  const tile = world.tiles.find(t => t.terrain !== 'water')!;
  tile.food = Math.min(1, tile.food + 0.01);
  const events: EcosystemBarrierEvent[] = [];
  stepLocalEcology(world.tiles, 30, world.weather, phaseAt(30), paramsOf(world).recursos,
    { gpu: [0], hilos: 1, onBarrier: e => events.push(e) });
  assert.equal(events.length, 1);
  const pass1 = events[0]!.gpuStats!;
  assert.ok(pass1.uploadedBytes > 0 && pass1.uploadedBytes <= 1_000_000, `uploadedBytes=${pass1.uploadedBytes}`);
  assert.ok(pass1.downloadedBytes > 0, `downloadedBytes=${pass1.downloadedBytes}`);
  assert.notEqual(pass1.uploadedBytes, pass1.downloadedBytes);
  stepEcosystem(world.tiles, 30, world.weather, phaseAt(30), false,
    { gpu: [0], hilos: 1, seed: world.seed, cuencas: paramsOf(world).agua.cuencas,
      decaimientoFertilidad: paramsOf(world).recursos.decaimientoFertilidad, onBarrier: e => events.push(e) });
  assert.equal(events.length, 2);
  const pass2 = events[1]!.gpuStats!;
  assert.ok(pass2.uploadedBytes <= 1_000_000, `pass2 uploadedBytes=${pass2.uploadedBytes}`);
  assert.ok(pass2.downloadedBytes > 0);
  assert.ok(ecosystemGpuDiagnostics());
});

test('T122 matar el subproceso GPU no lanza: la fase termina por CPU y la tarjeta queda apagada', { skip }, () => {
  const world = worldWith([0]);
  for (let i = 0; i < 20; i++) stepWorld(world);
  // Gemelo de referencia: la misma fase ecológica sobre la piscina de CPU de 2 hilos.
  const gemelo = world.tiles.map(t => ({ ...t }));
  stepLocalEcology(gemelo, 30, world.weather, phaseAt(30), paramsOf(world).recursos, { hilos: 2 });
  killGpuSubprocessForTest();
  const events: EcosystemBarrierEvent[] = [];
  assert.doesNotThrow(() => stepLocalEcology(world.tiles, 30, world.weather, phaseAt(30), paramsOf(world).recursos,
    { gpu: [0], hilos: 1, onBarrier: e => events.push(e) }));
  assert.equal(events.length, 1, 'la barrera llegó por la vía de CPU');
  assert.equal(events[0]!.gpuStats, undefined);
  assert.ok(dispositivosGpuApagados.has(0), 'la tarjeta 0 queda apagada para el proceso');
  assert.deepStrictEqual(world.tiles.map(t => ({ ...t })), gemelo);
  // El tick ecológico siguiente: la tarjeta ya está apagada y con un solo hilo la CPU sigue en serie.
  stepLocalEcology(gemelo, 40, world.weather, phaseAt(40), paramsOf(world).recursos, { hilos: 2 });
  assert.doesNotThrow(() => stepLocalEcology(world.tiles, 40, world.weather, phaseAt(40), paramsOf(world).recursos, { gpu: [0], hilos: 1 }));
  assert.deepStrictEqual(world.tiles.map(t => ({ ...t })), gemelo);
});

test('un fallo del puente abandona los buffers compartidos: la CPU no reutiliza los que el hilo GPU pudo no soltar', { skip }, async () => {
  dispositivosGpuApagados.clear();
  const kernel = new EcosystemKernel(), world = worldWith([0]), recursos = paramsOf(world).recursos;
  try {
    for (let i = 0; i < 20; i++) stepWorld(world);
    kernel.stepEcology(world.tiles, 30, world.weather, phaseAt(30), recursos, { gpu: [0], hilos: 1 });
    const antes = kernel.soaStore;
    assert.ok(antes, 'el puente trabajó sobre un almacén compartido');
    kernel.killGpuSubprocessForTest();
    kernel.stepEcology(world.tiles, 40, world.weather, phaseAt(40), recursos, { gpu: [0], hilos: 1 });
    assert.ok(dispositivosGpuApagados.has(0));
    assert.notEqual(kernel.soaStore, antes, 'la CPU trabajó sobre un almacén nuevo');
  } finally { dispositivosGpuApagados.clear(); await kernel.closeParallelPool(); }
});

test('T122 VRAM sharded Dual-GPU [0,1] (70/30) coincide por estadística con CPU 1 hilo con mutaciones sobre la costura', { skip }, async t => {
  const N = 65_536, pages = N / 256, gridW = 16, VERSION = 1, TICK = 100;
  const makeTerrain = (): SharedTerrain => {
    const sab = (b: number) => new SharedArrayBuffer(b);
    const cells = new Int32Array(sab(N * 4));
    for (let i = 0; i < N; i++) cells[i] = i;
    const stamps = new Uint32Array(sab(N * 4)); stamps.fill(VERSION);
    const pageX = new Int32Array(sab(pages * 4)), pageY = new Int32Array(sab(pages * 4));
    for (let s = 0; s < pages; s++) { pageX[s] = s % gridW; pageY[s] = Math.floor(s / gridW); }
    const around = new Int32Array(sab(pages * 9 * 4));
    for (let s = 0; s < pages; s++) {
      const px = pageX[s]!, py = pageY[s]!;
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        const nx = px + dx, ny = py + dy;
        around[s * 9 + (dy + 1) * 3 + (dx + 1)] = (nx < 0 || ny < 0 || nx >= gridW) ? -1 : (ny * gridW + nx < pages ? ny * gridW + nx : -1);
      }
    }
    const buffers: Record<string, SharedArrayBuffer> = {
      cells: cells.buffer as SharedArrayBuffer, stamps: stamps.buffer as SharedArrayBuffer,
      around: around.buffer as SharedArrayBuffer, pageX: pageX.buffer as SharedArrayBuffer,
      pageY: pageY.buffer as SharedArrayBuffer,
      dirty: sab(pages), woodAdded: sab(pages), woodAddedQueue: sab((pages + 2) * 4),
    };
    for (let fi = 0; fi < GPU_FIELDS.length; fi++) {
      const f = GPU_FIELDS[fi]!;
      const front = f.bytes === 8 ? new Float64Array(sab(N * 8)) : new Uint8Array(sab(N));
      const back = f.bytes === 8 ? new Float64Array(sab(N * 8)) : new Uint8Array(sab(N));
      if (f.name === 'terrain') { (front as Uint8Array).fill(2); for (let i = 0; i < N; i += 89) (front as Uint8Array)[i] = 1; }
      else if (f.name === 'biome') { (front as Uint8Array).fill(1); for (let i = 0; i < N; i += 7) (front as Uint8Array)[i] = 2; }
      else if (f.name === 'feature') { (front as Uint8Array).fill(13); for (let i = 0; i < N; i += 53) (front as Uint8Array)[i] = 1; }
      else for (let i = 0; i < N; i++) (front as Float64Array)[i] = (((i * 2654435761 + (fi + 1) * 40503) >>> 0) % 10000) / 10000;
      buffers[f.name] = front.buffer as SharedArrayBuffer;
      buffers[`${f.name}Back`] = back.buffer as SharedArrayBuffer;
    }
    return { regions: [{ id: 0, begin: 0, end: N }], buffers, version: VERSION };
  };
  const swap = (t: SharedTerrain) => {
    for (const f of GPU_FIELDS) { const x = t.buffers[f.name]!; t.buffers[f.name] = t.buffers[`${f.name}Back`]!; t.buffers[`${f.name}Back`] = x; }
  };
  const R = DEFAULT_PARAMS.recursos;
  const p1Cpu = { phase: 'ecologia' as const, weather: 'clear' as const, light: 1, version: VERSION, recursos: R };
  const p1Gpu = { version: VERSION, rain: 0, light: 1, capacidadBosque: R.capacidadBosque, capacidadPastizal: R.capacidadPastizal, capacidadOtros: R.capacidadOtros, velocidadRegeneracion: R.velocidadRegeneracion, decaimientoComida: R.decaimientoComida };
  const p2Gpu = { tick: TICK, version: VERSION, rain: 0, light: 1, decaimientoFertilidad: R.decaimientoFertilidad, seed: 7, cuencas: 1 };
  const tCpu = makeTerrain(), tGpu = makeTerrain();
  const bridge = new ResidentGpuBridge([0, 1], { sharded: true, weights: [0.70, 0.30] });
  const seam = Math.floor(pages * 0.70);
  const dirtySlots = [0, seam - 1, seam, seam + 1, pages - 1];
  try {
    for (let s = 0; s < 20; s++) {
      const tick = TICK + s * 10;
      if (s === 8) {
        for (const t of [tCpu, tGpu]) {
          const m = new Float64Array(t.buffers.moisture!), l = new Float64Array(t.buffers.life!), d = new Uint8Array(t.buffers.dirty!);
          for (const slot of dirtySlots) { m[slot * 256 + 11] = 0.77; l[slot * 256 + 11] = 0.88; d[slot] = 1; }
        }
      }
      runParallelEcosystem({ regions: tCpu.regions, buffers: tCpu.buffers, params: p1Cpu, workerIndex: 0 }); swap(tCpu);
      runParallelEcosystem({ regions: tCpu.regions, buffers: tCpu.buffers, params: { tick, weather: 'clear', light: 1, decaimientoFertilidad: R.decaimientoFertilidad, seed: 7, cuencas: 1, version: VERSION }, workerIndex: 0 }); swap(tCpu);
      bridge.runTick(tGpu, 0, p1Gpu, { ...p2Gpu, tick }, 256, { downloadSlots: dirtySlots });
    }
    bridge.flushToHost(tGpu);
  } finally {
    await bridge.close();
  }
  const vistas = [tCpu, tGpu].map(terreno => Object.fromEntries(GPU_FIELDS.map(f =>
    [f.name, f.bytes === 8 ? new Float64Array(terreno.buffers[f.name]!) : new Uint8Array(terreno.buffers[f.name]!)])));
  asegurarParecidas(t, diferencias(GPU_FIELDS.map(f => f.name), N, (lado, campo, i) => vistas[lado]![campo]![i]));
  // La costura del reparto 70/30 no es un lugar especial: las celdas mutadas allí coinciden como las demás.
  for (const slot of dirtySlots) for (const f of GPU_FIELDS) if (f.bytes === 8)
    assert.ok(Math.abs(vistas[0]![f.name]![slot * 256 + 11]! - vistas[1]![f.name]![slot * 256 + 11]!) <= TOLERANCIA_ECOLOGIA, `${f.name} en la página ${slot}`);
});

test('T122 regresión SHM resize: crecer el territorio por encima de 1 MiB -> 4 MiB -> 8 MiB no falla por exported pointers', { skip }, async () => {
  const R = DEFAULT_PARAMS.recursos;
  const p1 = { version: 1, rain: 0, light: 1, capacidadBosque: R.capacidadBosque, capacidadPastizal: R.capacidadPastizal, capacidadOtros: R.capacidadOtros, velocidadRegeneracion: R.velocidadRegeneracion, decaimientoComida: R.decaimientoComida };
  const p2 = { tick: 100, version: 1, rain: 0, light: 1, decaimientoFertilidad: R.decaimientoFertilidad, seed: 7, cuencas: 1 };
  const mk = (pages: number, version: number): SharedTerrain => {
    const N = pages * 256, gridW = Math.ceil(Math.sqrt(pages));
    const sab = (b: number) => new SharedArrayBuffer(b);
    const cells = new Int32Array(sab(N * 4)); for (let i = 0; i < N; i++) cells[i] = i;
    const stamps = new Uint32Array(sab(N * 4)); stamps.fill(version);
    const pageX = new Int32Array(sab(pages * 4)), pageY = new Int32Array(sab(pages * 4));
    for (let s = 0; s < pages; s++) { pageX[s] = s % gridW; pageY[s] = Math.floor(s / gridW); }
    const around = new Int32Array(sab(pages * 9 * 4)).fill(-1);
    const buffers: Record<string, SharedArrayBuffer> = {
      cells: cells.buffer as SharedArrayBuffer, stamps: stamps.buffer as SharedArrayBuffer,
      around: around.buffer as SharedArrayBuffer, pageX: pageX.buffer as SharedArrayBuffer,
      pageY: pageY.buffer as SharedArrayBuffer, dirty: sab(pages), woodAdded: sab(pages), woodAddedQueue: sab((pages + 2) * 4),
    };
    for (const f of GPU_FIELDS) {
      buffers[f.name] = sab(N * f.bytes);
      buffers[`${f.name}Back`] = sab(N * f.bytes);
      if (f.name === 'terrain') new Uint8Array(buffers[f.name]!).fill(2);
    }
    return { regions: [{ id: 0, begin: 0, end: N }], buffers, version };
  };
  const bridge = new ResidentGpuBridge([0, 1]);
  try {
    // 16 páginas (< 1 MiB) -> 128 páginas (> 2 MiB) -> 512 páginas (> 11 MiB): fuerza 2 resizes de SHM.mm
    for (const [idx, pages] of ([16, 128, 512] as const).entries()) {
      const t = mk(pages, idx + 1);
      bridge.run(t, idx + 1, 'ecologia', { ...p1, version: idx + 1 });
      bridge.run(t, idx + 1, 'kernel', { ...p2, version: idx + 1 });
      bridge.runTick(t, idx + 10, { ...p1, version: idx + 1 }, { ...p2, version: idx + 1 }, 256, { downloadSlots: [0] });
      bridge.flushToHost(t);
    }
  } finally {
    await bridge.close();
  }
});
