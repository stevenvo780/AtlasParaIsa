import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  autopruebaGpu, cargarAddon, disponible, DispositivoGpu, listarDispositivos, PTX_AUTOPRUEBA,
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

test('validacion estricta: negativos, NaN, Infinity, decimales y desborde rechazados', (t) => {
  if (!disponible()) { t.skip('sin CUDA'); return; }
  const addon = cargarAddon()!;
  const apertura = DispositivoGpu.abrir(0); assert.ok(apertura.ok);
  const dev = apertura.dispositivo;
  try {
    for (const malo of [-1, Number.NaN, Number.POSITIVE_INFINITY, 1.5, 9007199254740992]) {
      assert.equal(addon.asignarVram(dev.devId, malo).ok, false, `asignarVram(${malo})`);
      assert.equal(addon.alineacionSab(new SharedArrayBuffer(8192), malo).ok, false, `alineacionSab(${malo})`);
    }
    assert.equal(addon.alineacionSab(new SharedArrayBuffer(8192), 3).ok, false);
    const sab = new SharedArrayBuffer(16384);
    // ArrayBuffer detachable (no compartido) rechazado en registrarHost
    assert.equal(addon.registrarHost(new ArrayBuffer(16384), 0, 4096, dev.devId).ok, false);
    // bytes 0 y fuera de rango
    assert.equal(addon.registrarHost(sab, 0, 0, dev.devId).ok, false);
    assert.equal(addon.registrarHost(sab, 8192, 16384, dev.devId).ok, false);
    // offset cercano al final con bytes que exceden la capacidad restante
    assert.equal(addon.registrarHost(sab, 16384, 4096, dev.devId).ok, false);
    assert.equal(addon.registrarHost(sab, -1, 4096, dev.devId).ok, false);
    assert.equal(addon.registrarHost(sab, 0, Number.NaN, dev.devId).ok, false);
  } finally { dev.cerrar(); }
});

test('rangos en copias: offset+bytes sin desborde y devId cruzado = HANDLE_AJENO', (t) => {
  if (!disponible()) { t.skip('sin CUDA'); return; }
  const addon = cargarAddon()!;
  const a1 = DispositivoGpu.abrir(0); assert.ok(a1.ok);
  const a2 = DispositivoGpu.abrir(0); assert.ok(a2.ok);
  const d1 = a1.dispositivo, d2 = a2.dispositivo;
  try {
    const stagingSab = new SharedArrayBuffer(3 * 4096 + 8192);
    const off = addon.alineacionSab(stagingSab, 4096); assert.ok(off.ok);
    const regR = addon.registrarHost(stagingSab, off.offset, 8192, d1.devId); assert.ok(regR.ok, JSON.stringify(regR));
    const regId = (regR as { regId: number }).regId;
    const vram = d1.asignarVram(4096);
    // offset grande + bytes excede VRAM (sin suma insegura)
    assert.equal(addon.copiarHtoDAsync(d1.devId, vram, 4096, regId, 0, 1, 0).ok, false);
    assert.equal(addon.copiarHtoDAsync(d1.devId, vram, 0, regId, 8192, 1, 0).ok, false);
    assert.equal(addon.copiarHtoDAsync(d1.devId, vram, 9007199254740991, regId, 0, 4096, 0).ok, false);
    assert.equal(addon.copiarDtoHAsync(d1.devId, regId, 0, vram, 4096, 1, 0).ok, false);
    // devId cruzado: vram/reg/stream/evento de d1 usados con d2
    const ev = d1.crearEvento(); const st = d1.crearStream();
    const cruzEvento = addon.grabarEvento(d2.devId, ev, st);
    assert.equal(cruzEvento.ok, false); if (!cruzEvento.ok) assert.equal(cruzEvento.nombre, 'HANDLE_AJENO');
    const cruzCopia = addon.copiarHtoDAsync(d2.devId, vram, 0, regId, 0, 16, st);
    assert.equal(cruzCopia.ok, false); if (!cruzCopia.ok) assert.equal(cruzCopia.nombre, 'HANDLE_AJENO');
    const cruzStream = addon.sincronizarStream(d2.devId, st);
    assert.equal(cruzStream.ok, false); if (!cruzStream.ok) assert.equal(cruzStream.nombre, 'HANDLE_AJENO');
    assert.ok(addon.desregistrarHost(regId).ok);
  } finally { d1.cerrar(); d2.cerrar(); }
});

test('firma ABI: mismatch de cantidad/tipo/valor rechazado antes del driver, proxy sin deadlock', (t) => {
  if (!disponible()) { t.skip('sin CUDA'); return; }
  const addon = cargarAddon()!;
  const apertura = DispositivoGpu.abrir(0); assert.ok(apertura.ok);
  const dev = apertura.dispositivo;
  try {
    const { fnIdPorNombre } = dev.cargarPtx(PTX_AUTOPRUEBA, [{ nombre: 'autoprueba', args: ['vram', 'vram', 'u32'] }]);
    const fnId = fnIdPorNombre.get('autoprueba')!;
    const v1 = dev.asignarVram(4096); const v2 = dev.asignarVram(4096); const st = dev.crearStream();
    // cantidad
    assert.equal(addon.lanzarKernel1D(dev.devId, fnId, 1, 256, st, [{ tipo: 'vram', vramId: v1 }]).ok, false);
    // tipo: u32 donde va vram
    assert.equal(addon.lanzarKernel1D(dev.devId, fnId, 1, 256, st, [{ tipo: 'u32', valor: 1 }, { tipo: 'vram', vramId: v2 }, { tipo: 'u32', valor: 4 }]).ok, false);
    // valor fuera de rango u32
    assert.equal(addon.lanzarKernel1D(dev.devId, fnId, 1, 256, st, [{ tipo: 'vram', vramId: v1 }, { tipo: 'vram', vramId: v2 }, { tipo: 'u32', valor: -1 }]).ok, false);
    assert.equal(addon.lanzarKernel1D(dev.devId, fnId, 1, 256, st, [{ tipo: 'vram', vramId: v1 }, { tipo: 'vram', vramId: v2 }, { tipo: 'u32', valor: Number.NaN }]).ok, false);
    // grid/block invalidos
    assert.equal(addon.lanzarKernel1D(dev.devId, fnId, 0, 256, st, [{ tipo: 'vram', vramId: v1 }, { tipo: 'vram', vramId: v2 }, { tipo: 'u32', valor: 4 }]).ok, false);
    assert.equal(addon.lanzarKernel1D(dev.devId, fnId, 1, 0, st, [{ tipo: 'vram', vramId: v1 }, { tipo: 'vram', vramId: v2 }, { tipo: 'u32', valor: 4 }]).ok, false);
    assert.equal(addon.lanzarKernel1D(dev.devId, fnId, 1, 999999, st, [{ tipo: 'vram', vramId: v1 }, { tipo: 'vram', vramId: v2 }, { tipo: 'u32', valor: 4 }]).ok, false);
    // Proxy/getter reentrante: el getter llama a disponible() (que toma g_mutex brevemente)
    let llamadasGetter = 0;
    const argProxy: Record<string, unknown> = {};
    Object.defineProperty(argProxy, 'tipo', { enumerable: true, get() { llamadasGetter++; return 'u32'; } });
    Object.defineProperty(argProxy, 'valor', { enumerable: true, get() { llamadasGetter++; const d = addon.disponible(); assert.ok(d.ok); return 4; } });
    const rOk = addon.lanzarKernel1D(dev.devId, fnId, 1, 256, st, [{ tipo: 'vram', vramId: v1 }, { tipo: 'vram', vramId: v2 }, argProxy as never]);
    assert.ok(rOk.ok, JSON.stringify(rOk));
    assert.ok(llamadasGetter >= 2);
    dev.sincronizarStream(st);
  } finally { dev.cerrar(); }
});

test('disponible con ruta mala tras cargar el driver real sigue devolviendo false', (t) => {
  if (!disponible()) { t.skip('sin CUDA'); return; }
  assert.equal(disponible(), true);
  assert.equal(disponible('/no/existe.so'), false);
  assert.equal(disponible(), true);
});
