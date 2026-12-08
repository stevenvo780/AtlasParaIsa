import test from 'node:test';
import assert from 'node:assert/strict';
import { Worker } from 'node:worker_threads';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  alineacionSab, cargarAddon, disponible, DispositivoGpu, PTX_AUTOPRUEBA, ResidenciaVram, StagingDoble,
  type DispositivoGpu as TipoDispositivo,
} from '../src/world/gpu-nativo/index.js';

const N = 8192; // 32 KiB de entrada + 32 KiB de salida: ultraligero.

const CODIGO_WORKER = `
const { parentPort, workerData } = require('node:worker_threads');
const entrada = new Float32Array(workerData.sab, workerData.offset, workerData.n);
const salida = new Float32Array(workerData.sab, workerData.offset + workerData.n * 4, workerData.n);
for (let i = 0; i < workerData.n; i++) entrada[i] = (i % 512) * 0.5 - 64;
parentPort.postMessage('escrito');
parentPort.on('message', (m) => {
  if (m !== 'verifica') return;
  let errores = 0;
  for (let i = 0; i < workerData.n; i++) {
    const esperado = 2 * ((i % 512) * 0.5 - 64) + 1;
    if (salida[i] !== esperado) errores++;
  }
  parentPort.postMessage({ errores });
});
`;

test('alineacionSab da un offset real multiplo de 4096 y el registro pinned lo acepta', (t) => {
  if (!disponible()) { t.skip('sin CUDA'); return; }
  const staging = new StagingDoble(128 * 1024);
  assert.equal(staging.alineacionReal, true);
  assert.ok(staging.offsetAlineado >= 0 && staging.offsetAlineado <= 4095);
  assert.equal(alineacionSab(staging.sab, 4096), staging.offsetAlineado);
  // El addon rechaza direcciones no alineadas: registrar con exito
  // prueba que (ptr + offset) % 4096 === 0 sobre el puntero real.
  const apertura = DispositivoGpu.abrir(0);
  assert.ok(apertura.ok);
  try {
    const regId = staging.registrar(apertura.dispositivo);
    assert.ok(regId > 0);
    assert.equal(staging.registrado, true);
    staging.desregistrar();
    assert.equal(staging.registrado, false);
    staging.desregistrar();
  } finally {
    apertura.dispositivo.cerrar();
  }
});

test('doble bufer: b = tick & 1 con vistas disjuntas', () => {
  const staging = new StagingDoble(64 * 1024);
  assert.equal(staging.buferDeTick(0), 0);
  assert.equal(staging.buferDeTick(1), 1);
  assert.equal(staging.buferDeTick(2), 0);
  assert.equal(staging.buferDeTick(7), 1);
  staging.vista(0)[0] = 11;
  staging.vista(1)[0] = 22;
  assert.equal(staging.vista(0)[0], 11);
  assert.equal(staging.vista(1)[0], 22);
  assert.equal(staging.offsetEnRegistro(1, 8), staging.bytesPorBufer + 8);
});

test('Worker escribe al SAB, GPU 0 calcula 2x+1 y el Worker lo lee exacto', async (t) => {
  if (!disponible()) { t.skip('sin CUDA'); return; }
  const staging = new StagingDoble(128 * 1024);
  const apertura = DispositivoGpu.abrir(0);
  assert.ok(apertura.ok);
  const dev = apertura.dispositivo;
  const worker = new Worker(CODIGO_WORKER, {
    eval: true,
    workerData: { sab: staging.sab, offset: staging.offsetAlineado, n: N },
  });
  try {
    staging.registrar(dev);
    const regId = staging.regId!;
    const streamId = dev.crearStream();
    const evId = dev.crearEvento();
    const vramIn = dev.asignarVram(N * 4);
    const vramOut = dev.asignarVram(N * 4);
    const { fnIdPorNombre } = dev.cargarPtx(PTX_AUTOPRUEBA, [{ nombre: 'autoprueba', args: ['vram', 'vram', 'u32'] }]);
    const fnId = fnIdPorNombre.get('autoprueba')!;

    await new Promise<void>((resolve, reject) => {
      worker.once('message', (m: unknown) => (m === 'escrito' ? resolve() : reject(new Error(String(m)))));
      worker.once('error', reject);
    });

    dev.copiarHtoD(vramIn, 0, regId, staging.offsetEnRegistro(0, 0), N * 4, streamId);
    dev.lanzarKernel1D(fnId, Math.ceil(N / 256), 256, streamId, [
      { tipo: 'vram', vramId: vramIn },
      { tipo: 'vram', vramId: vramOut },
      { tipo: 'u32', valor: N },
    ]);
    dev.copiarDtoH(regId, staging.offsetEnRegistro(0, N * 4), vramOut, 0, N * 4, streamId);
    dev.grabarEvento(evId, streamId);
    dev.esperarEvento(evId);
    assert.equal(dev.consultarEvento(evId), true);

    const veredicto = new Promise<{ errores: number }>((resolve, reject) => {
      worker.once('message', (m: { errores: number }) => resolve(m));
      worker.once('error', reject);
    });
    worker.postMessage('verifica');
    const { errores } = await veredicto;
    assert.equal(errores, 0);
  } finally {
    await worker.terminate();
    staging.desregistrar();
    dev.cerrar();
    dev.cerrar();
  }
});

const RAIZ_STAGING = join(dirname(fileURLToPath(import.meta.url)), '..');
const RUTA_ADDON = join(RAIZ_STAGING, 'native/atlas-gpu/build/atlas_gpu.node');
function codigoWorkerGpu(): string {
  return `
const { parentPort, workerData } = require('node:worker_threads');
const addon = require(workerData.rutaAddon);
const sab = workerData.sab;
const offR = addon.alineacionSab(sab, 4096);
if (!offR.ok) { parentPort.postMessage({ error: 'alineacion ' + JSON.stringify(offR) }); }
else {
  const devR = addon.abrirDispositivo(0, 0);
  if (!devR.ok) parentPort.postMessage({ error: 'abrir ' + JSON.stringify(devR) });
  else {
    const devId = devR.devId;
    const st = addon.crearStream(devId);
    const ev = addon.crearEvento(devId);
    const vr = addon.asignarVram(devId, 4096);
    const rg = addon.registrarHost(sab, offR.offset, 4096, devId);
    if (!st.ok || !ev.ok || !vr.ok || !rg.ok) parentPort.postMessage({ error: JSON.stringify({st,ev,vr,rg}) });
    else {
      parentPort.postMessage({ listo: true, devId, streamId: st.streamId, evId: ev.evId, vramId: vr.vramId, regId: rg.regId, offset: offR.offset });
      parentPort.on('message', (m) => {
        if (m !== 'verifica') return;
        const q = addon.consultarEvento(devId, ev.evId);
        const s = addon.sincronizarStream(devId, st.streamId);
        parentPort.postMessage({ verifica: true, consultarOk: q.ok, sincOk: s.ok });
      });
    }
  }
}
`;
}
function esperarMensaje(worker: Worker, pred: (m: unknown) => boolean): Promise<unknown> {
  return new Promise((resolve, reject) => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const onMsg = (m: any) => { if (pred(m)) { worker.off('message', onMsg); resolve(m); } };
    worker.on('message', onMsg); worker.once('error', reject);
  });
}

test('2 Workers concurrentes: al salir uno, el otro y el principal quedan intactos y su SAB se desregistra', async (t) => {
  if (!disponible()) { t.skip('sin CUDA'); return; }
  const addon = cargarAddon()!;
  const apertura = DispositivoGpu.abrir(0); assert.ok(apertura.ok);
  const devMain = apertura.dispositivo;
  const streamMain = devMain.crearStream(); const evMain = devMain.crearEvento();
  devMain.grabarEvento(evMain, streamMain);
  const sabA = new SharedArrayBuffer(4096 + 8192); const sabB = new SharedArrayBuffer(4096 + 8192);
  const wA = new Worker(codigoWorkerGpu(), { eval: true, workerData: { rutaAddon: RUTA_ADDON, sab: sabA } });
  const wB = new Worker(codigoWorkerGpu(), { eval: true, workerData: { rutaAddon: RUTA_ADDON, sab: sabB } });
  try {
    const infoA = await esperarMensaje(wA, (m) => (m as { listo?: boolean }).listo === true || 'error' in (m as object)) as { devId: number; streamId: number; evId: number; regId: number; offset: number; error?: string };
    const infoB = await esperarMensaje(wB, (m) => (m as { listo?: boolean }).listo === true || 'error' in (m as object)) as typeof infoA;
    assert.ok(!infoA.error, infoA.error); assert.ok(!infoB.error, infoB.error);
    // Desde el principal, handles ajenos (otro env) = HANDLE_AJENO
    const ajeno = addon.consultarEvento(infoA.devId, infoA.evId);
    assert.equal(ajeno.ok, false); if (!ajeno.ok) assert.equal(ajeno.nombre, 'HANDLE_AJENO');
    await wA.terminate();
    await new Promise((r) => setTimeout(r, 300));
    // El Worker B sigue intacto en su propio env
    const promVerifica = esperarMensaje(wB, (m) => (m as { verifica?: boolean }).verifica === true);
    wB.postMessage('verifica');
    const ver = await promVerifica as { consultarOk: boolean; sincOk: boolean };
    assert.equal(ver.consultarOk, true); assert.equal(ver.sincOk, true);
    // El principal sigue intacto
    assert.equal(devMain.consultarEvento(evMain), true);
    devMain.sincronizarStream(streamMain);
    // El SAB del Worker saliente quedo desregistrado: re-registrar en main funciona (<=4 KiB)
    const offA = addon.alineacionSab(sabA, 4096); assert.ok(offA.ok);
    const reReg = addon.registrarHost(sabA, offA.offset, 4096, devMain.devId);
    assert.ok(reReg.ok, JSON.stringify(reReg));
    if (reReg.ok) assert.ok(addon.desregistrarHost(reReg.regId).ok);
  } finally { await wB.terminate(); devMain.cerrar(); }
});

test('residencia: no confirma version antes de completar el evento y libera el bufer al confirmar', () => {
  let eventoListo = false; let vramSeq = 100; const copias: number[] = [];
  const fakeDisp = {
    asignarVramSegura: (b: number) => ({ ok: true as const, vramId: vramSeq++, bytes: b }),
    copiarHtoD: (_v: number, _o: number, _r: number, _h: number, bytes: number) => { copias.push(bytes); },
    consultarEvento: (_ev: number) => eventoListo,
    liberarVram: (_id: number) => true,
  } as unknown as TipoDispositivo;
  const residencia = new ResidenciaVram(fakeDisp);
  residencia.definirTabla('t', 8);
  const stagingFake = {
    regId: 77, bytesPorBufer: 4096,
    vista: (_b: 0 | 1) => new Uint8Array(new ArrayBuffer(4096)),
    offsetEnRegistro: (b: 0 | 1, o = 0) => b * 4096 + o,
  } as never;
  const datos = new Uint8Array(8).fill(7);
  const r = residencia.subirSiSucia('t', 5, datos, stagingFake, 0, 0);
  assert.equal(r.subida, true); assert.equal(r.pendiente, true);
  assert.equal(residencia.tabla('t').versionSubida, -1);
  assert.equal(residencia.estaSucia('t', 5), true);
  assert.equal(residencia.buferOcupado(0), true);
  const segunda = residencia.subirSiSucia('t', 6, datos, stagingFake, 1, 0);
  assert.equal(segunda.subida, false);
  if ('ok' in segunda) { assert.equal(segunda.ok, false); assert.equal(segunda.nombre, 'SUBIDA_PENDIENTE'); }
  assert.equal(residencia.confirmarConEvento(r.ticket!, 999), false);
  assert.equal(residencia.tabla('t').versionSubida, -1);
  eventoListo = true;
  assert.equal(residencia.confirmarConEvento(r.ticket!, 999), true);
  assert.equal(residencia.tabla('t').versionSubida, 5);
  assert.equal(residencia.estaSucia('t', 5), false);
  assert.equal(residencia.buferOcupado(0), false);
  // subida limpia no copia
  assert.deepEqual(residencia.subirSiSucia('t', 5, datos, stagingFake, 0, 0), { subida: false, bytes: 0 });
  assert.equal(copias.length, 1);
});

test('residencia: subida parcial nunca marca la version como vigente y registra rango sucio', () => {
  const fakeDisp = {
    asignarVramSegura: (b: number) => ({ ok: true as const, vramId: 55, bytes: b }),
    copiarHtoD: () => undefined,
    consultarEvento: () => true,
    liberarVram: () => true,
  } as unknown as TipoDispositivo;
  const residencia = new ResidenciaVram(fakeDisp);
  residencia.definirTabla('p', 16);
  const stagingFake = { regId: 78, bytesPorBufer: 4096, vista: () => new Uint8Array(new ArrayBuffer(4096)), offsetEnRegistro: (b: 0 | 1, o = 0) => b * 4096 + o } as never;
  const r = residencia.subirSiSucia('p', 9, new Uint8Array(4), stagingFake, 1, 0);
  assert.ok(r.ticket); assert.equal(r.ticket!.completa, false);
  assert.equal(residencia.confirmar(r.ticket!, true), true);
  assert.equal(residencia.tabla('p').versionSubida, -1);
  assert.deepEqual(residencia.tabla('p').rangosSuciosPendientes, [{ inicio: 4, fin: 16 }]);
});

test('V32-final residencia: segunda subida en la misma tabla se rechaza y confirmar exige ticket y evento exactos', () => {
  const eventosListos = new Set<number>([41]);
  const fakeDisp = {
    asignarVramSegura: (b: number) => ({ ok: true as const, vramId: 900, bytes: b }),
    copiarHtoD: () => undefined,
    consultarEvento: (ev: number) => eventosListos.has(ev),
    liberarVram: () => true,
  } as unknown as TipoDispositivo;
  const residencia = new ResidenciaVram(fakeDisp);
  residencia.definirTabla('m', 8);
  const stagingFake = { regId: 88, bytesPorBufer: 4096, vista: () => new Uint8Array(new ArrayBuffer(4096)), offsetEnRegistro: (b: 0 | 1, o = 0) => b * 4096 + o } as never;
  const datos = new Uint8Array(8).fill(3);
  const r1 = residencia.subirSiSucia('m', 7, datos, stagingFake, 0, 0, 41);
  assert.equal(r1.subida, true); assert.ok(r1.ticket);
  assert.equal(r1.ticket!.tabla, 'm'); assert.equal(r1.ticket!.stagingSlot, 0); assert.equal(r1.ticket!.evId, 41);
  assert.deepEqual(r1.ticket!.rango, { inicio: 0, fin: 8 });
  const r2 = residencia.subirSiSucia('m', 8, datos, stagingFake, 1, 0, 41);
  assert.equal(r2.subida, false); assert.equal(r2.ok, false); assert.equal(r2.nombre, 'SUBIDA_PENDIENTE');
  const ticketFalso = { ...r1.ticket!, id: 9999 };
  assert.equal(residencia.confirmar(ticketFalso, true), false);
  assert.equal(residencia.tabla('m').versionSubida, -1);
  assert.equal(residencia.buferOcupado(0), true);
  assert.equal(residencia.confirmarConEvento(r1.ticket!, 42), false);
  assert.equal(residencia.tabla('m').versionSubida, -1);
  assert.equal(residencia.confirmarSubida(r1.ticket!, 41), true);
  assert.equal(residencia.tabla('m').versionSubida, 7);
  assert.equal(residencia.buferOcupado(0), false);
  const r3 = residencia.subirSiSucia('m', 8, datos, stagingFake, 1, 0, 41);
  assert.equal(r3.subida, true);
  assert.equal(residencia.confirmarConEvento(r3.ticket!, 41), true);
  assert.equal(residencia.tabla('m').versionSubida, 8);
});

test('staging y residencia: el cierre conserva handles si el addon no confirma ok:true', () => {
  let desregOk = false;
  const fakeDisp = {
    registrarHost: () => 4242,
    desregistrarHost: () => desregOk,
  } as unknown as TipoDispositivo;
  const staging = new StagingDoble(4096);
  staging.registrar(fakeDisp);
  assert.equal(staging.registrado, true);
  assert.equal(staging.desregistrar(), false);
  assert.equal(staging.registrado, true);
  desregOk = true;
  assert.equal(staging.desregistrar(), true);
  assert.equal(staging.registrado, false);
  // Residencia: liberar que falla no pierde la tabla
  let libOk = false;
  const fakeDisp2 = {
    asignarVramSegura: (b: number) => ({ ok: true as const, vramId: 88, bytes: b }),
    copiarHtoD: () => undefined, consultarEvento: () => true, liberarVram: () => libOk,
  } as unknown as TipoDispositivo;
  const residencia = new ResidenciaVram(fakeDisp2);
  residencia.definirTabla('x', 8);
  assert.equal(residencia.cerrar(), false);
  assert.deepEqual(residencia.nombres(), ['x']);
  libOk = true;
  assert.equal(residencia.cerrar(), true);
  assert.deepEqual(residencia.nombres(), []);
});
