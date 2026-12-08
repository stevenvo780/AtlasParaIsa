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

test('V32-final ABI: cargarPtx rechaza firma omitida y firma que no coincide con el .entry del PTX', (t) => {
  if (!disponible()) { t.skip('sin CUDA'); return; }
  const addon = cargarAddon()!;
  const apertura = DispositivoGpu.abrir(0); assert.ok(apertura.ok);
  const dev = apertura.dispositivo;
  try {
    const comoCadena = addon.cargarPtx(dev.devId, PTX_AUTOPRUEBA, ['autoprueba'] as never);
    assert.equal(comoCadena.ok, false); if (!comoCadena.ok) assert.equal(comoCadena.nombre, 'ABI_KERNEL_INVALIDA');
    const sinArgs = addon.cargarPtx(dev.devId, PTX_AUTOPRUEBA, [{ nombre: 'autoprueba' } as never]);
    assert.equal(sinArgs.ok, false); if (!sinArgs.ok) assert.equal(sinArgs.nombre, 'ABI_KERNEL_INVALIDA');
    const cantidad = addon.cargarPtx(dev.devId, PTX_AUTOPRUEBA, [{ nombre: 'autoprueba', args: ['vram', 'vram'] }]);
    assert.equal(cantidad.ok, false); if (!cantidad.ok) assert.equal(cantidad.nombre, 'ABI_KERNEL_INVALIDA');
    const ancho = addon.cargarPtx(dev.devId, PTX_AUTOPRUEBA, [{ nombre: 'autoprueba', args: ['vram', 'vram', 'f32'] }]);
    assert.equal(ancho.ok, false); if (!ancho.ok) assert.equal(ancho.nombre, 'ABI_KERNEL_INVALIDA');
    const sinEntry = addon.cargarPtx(dev.devId, PTX_AUTOPRUEBA, [{ nombre: 'no_existe', args: [] }]);
    assert.equal(sinEntry.ok, false); if (!sinEntry.ok) assert.equal(sinEntry.nombre, 'ABI_KERNEL_INVALIDA');
    const buena = addon.cargarPtx(dev.devId, PTX_AUTOPRUEBA, [{ nombre: 'autoprueba', args: ['vram', 'vram', 'u32'] }]);
    assert.ok(buena.ok, JSON.stringify(buena));
    if (buena.ok) assert.ok(addon.descargarModulo(buena.modId).ok);
  } finally { dev.cerrar(); }
});

test('V32-final brand SAB: rechaza ArrayBuffer aun mutando globalThis.SharedArrayBuffer y exige devId propietario', (t) => {
  if (!disponible()) { t.skip('sin CUDA'); return; }
  const addon = cargarAddon()!;
  const apertura = DispositivoGpu.abrir(0); assert.ok(apertura.ok);
  const otra = DispositivoGpu.abrir(0); assert.ok(otra.ok);
  const dev = apertura.dispositivo; const dev2 = otra.dispositivo;
  const SAB = globalThis.SharedArrayBuffer;
  const sab = new SAB(16384);
  const offR = addon.alineacionSab(sab, 4096); assert.ok(offR.ok);
  const off = (offR as { offset: number }).offset;
  try {
    assert.equal(addon.registrarHost(sab, off, 4096, 0).ok, false);
    assert.equal(addon.registrarHost(sab, off, 4096, 999999).ok, false);
    assert.equal(addon.registrarHost(new ArrayBuffer(16384), 0, 4096, dev.devId).ok, false);
    const original = globalThis.SharedArrayBuffer;
    globalThis.SharedArrayBuffer = ArrayBuffer as never;
    try {
      assert.equal(addon.registrarHost(new ArrayBuffer(16384), 0, 4096, dev.devId).ok, false);
      const sabReal = new SAB(16384);
      const offReal = addon.alineacionSab(sabReal, 4096); assert.ok(offReal.ok);
      const regReal = addon.registrarHost(sabReal, (offReal as { offset: number }).offset, 4096, dev.devId);
      assert.ok(regReal.ok, JSON.stringify(regReal));
      if (regReal.ok) assert.ok(addon.desregistrarHost(regReal.regId).ok);
      const proxy = new Proxy(sabReal, {});
      assert.equal(addon.registrarHost(proxy as never, 0, 4096, dev.devId).ok, false);
    } finally { globalThis.SharedArrayBuffer = original; }
    const regR = addon.registrarHost(sab, off, 4096, dev.devId); assert.ok(regR.ok, JSON.stringify(regR));
    const regId = (regR as { regId: number }).regId;
    const vram2 = dev2.asignarVram(4096);
    const cruzada = addon.copiarHtoDAsync(dev2.devId, vram2, 0, regId, 0, 16, 0);
    assert.equal(cruzada.ok, false); if (!cruzada.ok) assert.equal(cruzada.nombre, 'HANDLE_AJENO');
    const cruzadaDtoH = addon.copiarDtoHAsync(dev2.devId, regId, 0, vram2, 0, 16, 0);
    assert.equal(cruzadaDtoH.ok, false); if (!cruzadaDtoH.ok) assert.equal(cruzadaDtoH.nombre, 'HANDLE_AJENO');
    assert.ok(addon.desregistrarHost(regId).ok);
  } finally { dev.cerrar(); dev2.cerrar(); }
});

test('V32-final alineacionSab: offset fuera de capacidad devuelve RANGO_INVALIDO', (t) => {
  if (!disponible()) { t.skip('sin CUDA'); return; }
  const addon = cargarAddon()!;
  const SAB = globalThis.SharedArrayBuffer;
  const vistaPequena = new Uint8Array(new SAB(8192), 8184, 8);
  const r = addon.alineacionSab(vistaPequena, 4096);
  assert.equal(r.ok, false); if (!r.ok) assert.equal(r.nombre, 'RANGO_INVALIDO');
  const cero = addon.alineacionSab(new SAB(0), 4096);
  assert.equal(cero.ok, false); if (!cero.ok) assert.equal(cero.nombre, 'RANGO_INVALIDO');
});

test('V32-final cerrar: desregistra host antes de destruir streams y conserva handles si el desregistro falla', (t) => {
  if (!disponible()) { t.skip('sin CUDA'); return; }
  const addon = cargarAddon()!;
  const apertura = DispositivoGpu.abrir(0); assert.ok(apertura.ok);
  const dev = apertura.dispositivo;
  const orden: string[] = [];
  const origDesreg = addon.desregistrarHost.bind(addon);
  const origDestruir = addon.destruirStream.bind(addon);
  let fallarDesreg = true;
  (addon as { desregistrarHost: unknown }).desregistrarHost = (regId: number) => { orden.push('host'); if (fallarDesreg) return { ok: false, codigo: -99, nombre: 'FALLO_INYECTADO', mensaje: 'fallo inyectado de desregistro' }; return origDesreg(regId); };
  (addon as { destruirStream: unknown }).destruirStream = (streamId: number) => { orden.push('stream'); return origDestruir(streamId); };
  try {
    const stagingSab = new SharedArrayBuffer(3 * 4096 + 8192);
    const off = addon.alineacionSab(stagingSab, 4096); assert.ok(off.ok);
    dev.registrarHost(stagingSab, (off as { offset: number }).offset, 4096);
    dev.crearStream();
    assert.equal(dev.cerrar(), false);
    assert.equal(dev.cerrado, false);
    assert.deepEqual(orden, ['host']);
    fallarDesreg = false; orden.length = 0;
    assert.equal(dev.cerrar(), true);
    assert.equal(dev.cerrado, true);
    assert.deepEqual(orden, ['host', 'stream']);
  } finally {
    (addon as { desregistrarHost: unknown }).desregistrarHost = origDesreg;
    (addon as { destruirStream: unknown }).destruirStream = origDestruir;
    if (!dev.cerrado) { fallarDesreg = false; dev.cerrar(); }
  }
});
