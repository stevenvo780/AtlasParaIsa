import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  autopruebaGpu, cargarAddon, disponible, DispositivoGpu, listarDispositivos, PTX_AUTOPRUEBA,
} from '../src/world/gpu-nativo/index.js';
import { correrConDriverFalso } from './fixtures/driver-falso.js';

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
    // En la GPU 0 real el driver expone cuFuncGetParamInfo y es quien valida la firma de `autoprueba`.
    if (buena.ok) assert.equal(buena.abiDriver, true, 'cuFuncGetParamInfo del driver real valido la ABI');
    if (buena.ok) assert.ok(addon.descargarModulo(buena.modId).ok);
    // Rechazos previos al driver: un // .entry en comentario y un parametro array no engañan a la validacion.
    const falsoComentario = addon.cargarPtx(dev.devId, '.version 8.0\n// .entry fake(.param .u64 a)\n.visible .entry otra() { ret; }\n', [{ nombre: 'fake', args: ['vram'] }]);
    assert.equal(falsoComentario.ok, false); if (!falsoComentario.ok) assert.equal(falsoComentario.nombre, 'ABI_KERNEL_INVALIDA');
    const arreglo = addon.cargarPtx(dev.devId, '.version 8.0\n.visible .entry k(.param .u8 a[16]) { ret; }\n', [{ nombre: 'k', args: ['vram'] }]);
    assert.equal(arreglo.ok, false); if (!arreglo.ok) assert.equal(arreglo.nombre, 'ABI_KERNEL_INVALIDA');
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

// ---------------------------------------------------------------------------------------------
// V32-cierre: pruebas con un libcuda.so.1 SIMULADO (tests/fixtures/fake-libcuda.cc). Sin GPU real,
// sin VRAM: ejercitan fallos del driver que la GPU real no deja inyectar.
// ---------------------------------------------------------------------------------------------
const b64 = (t: string) => Buffer.from(t, 'utf8').toString('base64');

const SCRIPT_BRAND = `
const SAB = globalThis.SharedArrayBuffer;            // genuino, capturado antes de nada
const sab = new SAB(16384);
globalThis.SharedArrayBuffer = ArrayBuffer;           // mutado ANTES de cargar el addon
const addon = require(process.env.ADDON);
const dev = addon.abrirDispositivo(0, 0);
const off = addon.alineacionSab(sab, 4096).offset;
const r = {};
const reg = (clave, buf, o) => { const x = addon.registrarHost(buf, o, 4096, dev.devId); r[clave] = x.ok ? 'ok' : x.nombre; if (x.ok) addon.desregistrarHost(x.regId); };
reg('sabGenuino', sab, off);
reg('vistaGenuina', new Uint8Array(sab, off, 8192), 0);
reg('dataViewGenuino', new DataView(sab, off, 8192), 0);
reg('arrayBuffer', new ArrayBuffer(16384), 0);
reg('vistaSobreArrayBuffer', new Uint8Array(new ArrayBuffer(16384)), 0);
reg('proxyDeSab', new Proxy(sab, {}), off);
reg('prototipoFalso', Object.create(SAB.prototype), 0);
// ... y mutado/saboteado DESPUES de cargar.
globalThis.SharedArrayBuffer = function () {};
Object.defineProperty(SAB.prototype, 'byteLength', { get() { return -1; } });
reg('sabGenuinoTrasSabotaje', sab, off);
reg('arrayBufferTrasSabotaje', new ArrayBuffer(16384), 0);
r.alineacionArrayBufferGenerica = addon.alineacionSab(new ArrayBuffer(8192), 4096).ok;
addon.cerrarDispositivo(dev.devId);
console.log('RESULTADO:' + JSON.stringify(r));
`;

test('V32-cierre brand SAB nativo: globalThis.SharedArrayBuffer = ArrayBuffer ANTES de cargar el addon no cambia nada', () => {
  const { resultado, status } = correrConDriverFalso<Record<string, unknown>>(SCRIPT_BRAND);
  assert.equal(status, 0);
  assert.deepEqual(resultado, {
    sabGenuino: 'ok', vistaGenuina: 'ok', dataViewGenuino: 'ok',
    arrayBuffer: 'ARGUMENTO_INVALIDO', vistaSobreArrayBuffer: 'ARGUMENTO_INVALIDO',
    proxyDeSab: 'ARGUMENTO_INVALIDO', prototipoFalso: 'ARGUMENTO_INVALIDO',
    sabGenuinoTrasSabotaje: 'ok', arrayBufferTrasSabotaje: 'ARGUMENTO_INVALIDO',
    alineacionArrayBufferGenerica: true,
  });
});

const SCRIPT_WORKER_SALE = `
const { Worker } = require('node:worker_threads');
const fs = require('node:fs');
const addon = require(process.env.ADDON);
const flag = process.env.FAKE_CUDA_DIR + '/fail_unregister';
const leer = () => fs.readFileSync(process.env.FAKE_CUDA_LOG, 'utf8').split('\\n').filter(Boolean);
const codigo = \`
const { parentPort, workerData } = require('node:worker_threads');
const addon = require(workerData.addon);
const dev = addon.abrirDispositivo(0, 0);
const sab = new SharedArrayBuffer(3 * 4096 + 8192);
const off = addon.alineacionSab(sab, 4096).offset;
new Uint8Array(sab)[off + 64] = 0xAB;                      // marca dentro de la region pinned
const reg = addon.registrarHost(sab, off, 4096, dev.devId);
parentPort.postMessage({ devOk: dev.ok, regOk: reg.ok });
\`;
fs.writeFileSync(flag, '');                                 // cuMemHostUnregister fallara al salir el Worker
const w = new Worker(codigo, { eval: true, workerData: { addon: process.env.ADDON } });
let msg = null; w.once('message', (m) => { msg = m; });
w.once('exit', () => {
  const trasSalir = leer();
  fs.unlinkSync(flag);                                      // el driver ya deja desregistrar
  const nuevo = addon.abrirDispositivo(0, 0);               // barrido de huerfanos
  const trasReintento = leer();
  const cierre = addon.cerrarDispositivo(nuevo.devId);
  console.log('RESULTADO:' + JSON.stringify({ msg, trasSalir, trasReintento, nuevoOk: nuevo.ok, cierre }));
});
`;

test('V32-cierre Worker que sale con cuMemHostUnregister fallando: conserva dispositivo y respaldo, y reintenta', () => {
  const { resultado, log, status } = correrConDriverFalso<{
    msg: { devOk: boolean; regOk: boolean }; trasSalir: string[]; trasReintento: string[]; nuevoOk: boolean; cierre: { ok: boolean };
  }>(SCRIPT_WORKER_SALE, { env: { FAKE_PROBE_MAGIC: '1' } });
  assert.equal(status, 0);
  assert.deepEqual(resultado.msg, { devOk: true, regOk: true });
  // Al salir el Worker: el driver rechazo el desregistro y NO se libero el contexto primario del propietario.
  assert.ok(resultado.trasSalir.includes('hostUnregister FAIL'), resultado.trasSalir.join('|'));
  assert.equal(resultado.trasSalir.filter((l) => l.startsWith('ctxRelease')).length, 0, 'no se llamo cuDevicePrimaryCtxRelease con un registro vivo');
  // Reintento: el respaldo (std::shared_ptr<BackingStore>) seguia vivo con la marca intacta (0xAB = 171) cuando el
  // driver por fin desregistro; solo despues se libero el contexto del propietario.
  const iMarca = resultado.trasReintento.indexOf('hostUnregister magic=171');
  assert.ok(iMarca > resultado.trasReintento.indexOf('hostUnregister FAIL'), resultado.trasReintento.join('|'));
  const iRelease = resultado.trasReintento.indexOf('ctxRelease');
  assert.ok(iRelease > iMarca, 'ctxRelease solo tras desregistrar con exito');
  assert.equal(resultado.nuevoOk, true); assert.equal(resultado.cierre.ok, true);
  assert.equal(log.filter((l) => l === 'ctxRetain').length, 2); // Worker + apertura nueva
  assert.equal(log.filter((l) => l === 'ctxRelease').length, 2);
});

const SCRIPT_CIERRE_FALLA = `
const fs = require('node:fs');
const addon = require(process.env.ADDON);
const ctl = process.env.FAKE_CUDA_DIR;
const leer = () => fs.readFileSync(process.env.FAKE_CUDA_LOG, 'utf8').split('\\n').filter(Boolean);
const dev = addon.abrirDispositivo(0, 0);
const sab = new SharedArrayBuffer(3 * 4096 + 8192);
const off = addon.alineacionSab(sab, 4096).offset;
const reg = addon.registrarHost(sab, off, 4096, dev.devId);
const r = {};
// 1) cuMemHostUnregister falla durante cerrarDispositivo -> ok:false, nada liberado.
fs.writeFileSync(ctl + '/fail_unregister', '');
const c1 = addon.cerrarDispositivo(dev.devId);
r.c1 = { ok: c1.ok, nombre: c1.nombre };
r.ctxReleaseTras1 = leer().filter((l) => l.startsWith('ctxRelease')).length;
fs.unlinkSync(ctl + '/fail_unregister');
// 2) cuDevicePrimaryCtxRelease falla -> ok:false y el dispositivo se conserva (sigue usable).
fs.writeFileSync(ctl + '/fail_release', '');
const c2 = addon.cerrarDispositivo(dev.devId);
r.c2 = { ok: c2.ok, nombre: c2.nombre };
r.sigueUsable = addon.asignarVram(dev.devId, 4096).ok;
// 3) el driver se recupera: el reintento cierra de verdad y el handle deja de existir.
fs.unlinkSync(ctl + '/fail_release');
const c3 = addon.cerrarDispositivo(dev.devId);
r.c3 = { ok: c3.ok };
r.tras = addon.asignarVram(dev.devId, 4096).nombre;
r.regTras = addon.desregistrarHost(reg.regId).nombre;
console.log('RESULTADO:' + JSON.stringify(r));
`;

test('V32-cierre cerrarDispositivo: devuelve ok:false (nunca ok:true) si falla el desregistro o cuDevicePrimaryCtxRelease', () => {
  const { resultado, log, status } = correrConDriverFalso<Record<string, unknown>>(SCRIPT_CIERRE_FALLA);
  assert.equal(status, 0);
  assert.deepEqual(resultado.c1, { ok: false, nombre: 'FAKE_ERROR_999' });
  assert.equal(resultado.ctxReleaseTras1, 0);
  assert.deepEqual(resultado.c2, { ok: false, nombre: 'FAKE_ERROR_999' });
  assert.equal(resultado.sigueUsable, true);
  assert.deepEqual(resultado.c3, { ok: true });
  assert.equal(resultado.tras, 'DISPOSITIVO_NO_ABIERTO');
  assert.equal(resultado.regTras, 'REGISTRO_NO_EXISTE');
  assert.deepEqual(log.filter((l) => l.startsWith('ctxRelease')), ['ctxRelease FAIL', 'ctxRelease']);
});

const SCRIPT_ABI = `
const addon = require(process.env.ADDON);
const ptx = Buffer.from(process.env.PTX_B64, 'base64').toString('utf8');
const fns = JSON.parse(process.env.FNS);
const dev = addon.abrirDispositivo(0, 0);
const x = addon.cargarPtx(dev.devId, ptx, fns);
const r = x.ok ? { ok: true, abiDriver: x.abiDriver, funciones: x.funciones.length } : { ok: false, nombre: x.nombre };
// Ningun fnId de 1..60 debe existir tras un fallo (rollback completo de funciones).
const existentes = [];
for (let id = 1; id <= 60; id++) { const l = addon.lanzarKernel1D(dev.devId, id, 1, 1, 0, []); if (l.nombre !== 'FUNCION_NO_EXISTE') existentes.push(id); }
r.fnIdsVivos = existentes.length;
addon.cerrarDispositivo(dev.devId);
console.log('RESULTADO:' + JSON.stringify(r));
`;
const PTX_DOS = '.version 8.0\n.target sm_75\n.address_size 64\n.visible .entry k1(.param .u64 k1_p0, .param .u32 k1_p1)\n{\n ret;\n}\n.visible .entry k2(.param .u64 k2_p0)\n{\n ret;\n}\n';
const FNS_DOS = JSON.stringify([{ nombre: 'k1', args: ['vram', 'u32'] }, { nombre: 'k2', args: ['vram'] }]);
const cuenta = (log: string[], l: string) => log.filter((x) => x === l).length;

test('V32-cierre ABI por metadatos del driver: cuFuncGetParamInfo exige ancho y cantidad exactos de parametros', () => {
  const ptxAuto = PTX_AUTOPRUEBA; const fnsAuto = JSON.stringify([{ nombre: 'autoprueba', args: ['vram', 'vram', 'u32'] }]);
  const corre = (params: string) => correrConDriverFalso<{ ok: boolean; nombre?: string; abiDriver?: boolean; fnIdsVivos: number }>(SCRIPT_ABI, { env: { PTX_B64: b64(ptxAuto), FNS: fnsAuto, FAKE_PARAMS: `autoprueba:${params}` } });
  const buena = corre('8,8,4');
  assert.equal(buena.resultado.ok, true); assert.equal(buena.resultado.abiDriver, true);
  assert.equal(cuenta(buena.log, 'moduleUnload'), 1, 'el modulo cargado se descarga una sola vez (al cerrar)');
  // Ancho distinto, un parametro de mas y uno de menos: el driver los delata aunque el PTX encaje.
  for (const [params, motivo] of [['8,8,8', 'ancho del u32'], ['8,4,4', 'ancho del vram'], ['8,8,4,4', 'parametro de mas'], ['8,8', 'parametro de menos']] as const) {
    const mala = corre(params);
    assert.equal(mala.resultado.ok, false, motivo); assert.equal(mala.resultado.nombre, 'ABI_KERNEL_INVALIDA', motivo);
    assert.equal(cuenta(mala.log, 'moduleLoad'), 1, motivo);
    assert.equal(cuenta(mala.log, 'moduleUnload'), 1, `${motivo}: rollback descarga el modulo exactamente una vez y cerrar no lo vuelve a descargar`);
    assert.equal(mala.resultado.fnIdsVivos, 0, motivo);
  }
});

test('V32-cierre rollback de cargarPtx: un fallo en la 2.a funcion descarga el modulo y borra TODAS las funciones', () => {
  const ok = correrConDriverFalso<{ ok: boolean; abiDriver?: boolean; funciones?: number; fnIdsVivos: number }>(SCRIPT_ABI, { env: { PTX_B64: b64(PTX_DOS), FNS: FNS_DOS, FAKE_PARAMS: 'k1:8,4;k2:8' } });
  assert.equal(ok.resultado.ok, true); assert.equal(ok.resultado.funciones, 2); assert.equal(ok.resultado.abiDriver, true);
  assert.equal(ok.resultado.fnIdsVivos, 2);
  // (a) el driver reporta una ABI distinta para la 2.a funcion (la 1.a ya estaba insertada en g_funcs)
  const abi = correrConDriverFalso<{ ok: boolean; nombre?: string; fnIdsVivos: number }>(SCRIPT_ABI, { env: { PTX_B64: b64(PTX_DOS), FNS: FNS_DOS, FAKE_PARAMS: 'k1:8,4;k2:4' } });
  assert.equal(abi.resultado.ok, false); assert.equal(abi.resultado.nombre, 'ABI_KERNEL_INVALIDA');
  assert.equal(abi.resultado.fnIdsVivos, 0);
  assert.equal(cuenta(abi.log, 'moduleUnload'), 1);
  // (b) cuModuleGetFunction falla en la 2.a funcion
  const gf = correrConDriverFalso<{ ok: boolean; nombre?: string; fnIdsVivos: number }>(SCRIPT_ABI, { env: { PTX_B64: b64(PTX_DOS), FNS: FNS_DOS, FAKE_PARAMS: 'k1:8,4;k2:8', FAKE_FAIL_GETFUNC_AT: '2' } });
  assert.equal(gf.resultado.ok, false); assert.equal(gf.resultado.nombre, 'FAKE_ERROR_500');
  assert.equal(gf.resultado.fnIdsVivos, 0);
  assert.equal(cuenta(gf.log, 'moduleLoad'), 1); assert.equal(cuenta(gf.log, 'moduleUnload'), 1);
});

const SCRIPT_CASOS_PTX = `
const addon = require(process.env.ADDON);
const casos = JSON.parse(Buffer.from(process.env.CASOS_B64, 'base64').toString('utf8'));
const dev = addon.abrirDispositivo(0, 0);
const out = casos.map((c) => {
  const x = addon.cargarPtx(dev.devId, c.ptx, [{ nombre: c.nombre, args: c.args }]);
  if (x.ok) addon.descargarModulo(x.modId);
  return x.ok ? { ok: true, abiDriver: x.abiDriver } : { ok: false, nombre: x.nombre };
});
addon.cerrarDispositivo(dev.devId);
console.log('RESULTADO:' + JSON.stringify(out));
`;

test('V32-cierre validacion PTX estricta (autoridad en un driver sin cuFuncGetParamInfo): comentarios, arrays y entradas ambiguas', () => {
  const E = '.version 8.0\n.target sm_75\n.address_size 64\n';
  const casos: { clave: string; ptx: string; nombre: string; args: string[]; esperado: 'ok' | 'ABI_KERNEL_INVALIDA' | 'ARGUMENTO_INVALIDO' }[] = [
    { clave: 'autoprueba real', ptx: PTX_AUTOPRUEBA, nombre: 'autoprueba', args: ['vram', 'vram', 'u32'], esperado: 'ok' },
    { clave: '// .entry falso: el nombre solo existe en un comentario', ptx: `${E}// .entry fake(.param .u64 a)\n.visible .entry otra() { ret; }\n`, nombre: 'fake', args: ['vram'], esperado: 'ABI_KERNEL_INVALIDA' },
    { clave: 'el comentario no despista a la entrada real', ptx: `${E}// .entry real(.param .u64 a, .param .u64 b)\n.visible .entry real(.param .u64 a) { ret; }\n`, nombre: 'real', args: ['vram'], esperado: 'ok' },
    { clave: 'el comentario con 2 params no vale como firma', ptx: `${E}// .entry k(.param .u64 a, .param .u64 b)\n.visible .entry k(.param .u64 a) { ret; }\n`, nombre: 'k', args: ['vram', 'vram'], esperado: 'ABI_KERNEL_INVALIDA' },
    { clave: '/* bloque */ falso', ptx: `${E}/* .entry k(.param .u64 a, .param .u64 b) */\n.visible .entry k(.param .u64 a) { ret; }\n`, nombre: 'k', args: ['vram', 'vram'], esperado: 'ABI_KERNEL_INVALIDA' },
    { clave: 'parametro array .u8 a[16]', ptx: `${E}.visible .entry k(.param .u8 a[16]) { ret; }\n`, nombre: 'k', args: ['vram'], esperado: 'ABI_KERNEL_INVALIDA' },
    { clave: 'parametro array .align .b8 a[8]', ptx: `${E}.visible .entry k(.param .align 8 .b8 a[8]) { ret; }\n`, nombre: 'k', args: ['vram'], esperado: 'ABI_KERNEL_INVALIDA' },
    { clave: 'parametro vectorial', ptx: `${E}.visible .entry k(.param .v2 .u32 a) { ret; }\n`, nombre: 'k', args: ['u32', 'u32'], esperado: 'ABI_KERNEL_INVALIDA' },
    { clave: 'token desconocido tras el nombre', ptx: `${E}.visible .entry k(.param .u64 a extra) { ret; }\n`, nombre: 'k', args: ['vram'], esperado: 'ABI_KERNEL_INVALIDA' },
    { clave: 'dos .entry con el mismo nombre', ptx: `${E}.visible .entry k(.param .u64 a) { ret; }\n.visible .entry k(.param .u64 a) { ret; }\n`, nombre: 'k', args: ['vram'], esperado: 'ABI_KERNEL_INVALIDA' },
    { clave: '.entry dentro de un cuerpo no cuenta', ptx: `${E}.visible .entry outer() { .entry k(.param .u64 a) ret; }\n`, nombre: 'k', args: ['vram'], esperado: 'ABI_KERNEL_INVALIDA' },
    { clave: '.ptr con espacio y alineacion', ptx: `${E}.visible .entry k(.param .u64 .ptr .global .align 4 a, .param .s32 n) { ret; }\n`, nombre: 'k', args: ['vram', 'i32'], esperado: 'ok' },
    { clave: 'cero parametros con ()', ptx: `${E}.visible .entry k() { ret; }\n`, nombre: 'k', args: [], esperado: 'ok' },
    { clave: 'cero parametros sin parentesis', ptx: `${E}.visible .entry k { ret; }\n`, nombre: 'k', args: [], esperado: 'ok' },
    { clave: 'una coma colgante', ptx: `${E}.visible .entry k(.param .u64 a, ) { ret; }\n`, nombre: 'k', args: ['vram'], esperado: 'ABI_KERNEL_INVALIDA' },
    { clave: 'cadena con // no es comentario', ptx: `${E}.file 1 "a//b.cu"\n.visible .entry k(.param .u32 a) { ret; }\n`, nombre: 'k', args: ['u32'], esperado: 'ok' },
    { clave: 'NUL embebido (el driver veria otro texto)', ptx: `${E}.visible .entry k(.param .u64 a) { ret; }\n\0// ${'.entry z()'}\n`, nombre: 'k', args: ['vram'], esperado: 'ARGUMENTO_INVALIDO' },
  ];
  const { resultado, status } = correrConDriverFalso<{ ok: boolean; nombre?: string; abiDriver?: boolean }[]>(SCRIPT_CASOS_PTX, {
    conParamInfo: false, env: { CASOS_B64: b64(JSON.stringify(casos.map(({ ptx, nombre, args }) => ({ ptx, nombre, args })))) },
  });
  assert.equal(status, 0);
  casos.forEach((c, i) => {
    const r = resultado[i]!;
    if (c.esperado === 'ok') { assert.equal(r.ok, true, c.clave); assert.equal(r.abiDriver, false, `${c.clave}: sin cuFuncGetParamInfo la validacion PTX es la autoridad`); }
    else { assert.equal(r.ok, false, c.clave); assert.equal(r.nombre, c.esperado, c.clave); }
  });
});
