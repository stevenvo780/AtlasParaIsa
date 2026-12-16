/**
 * V32: el staging de doble búfer alinea el SAB y la residencia publica la versión solo al completar el evento CUDA.
 * Al salir el último worker, el .node sigue mapeado y el registro pinned huérfano se reintenta.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { Worker } from 'node:worker_threads';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { correrConDriverFalso } from './fixtures/driver-falso.js';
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
// Instala SUS listeners al llamarla (no al await): se pueden crear varias antes de esperar ninguna.
function esperarMensaje(worker: Worker, pred: (m: unknown) => boolean): Promise<unknown> {
  return new Promise((resolve, reject) => {
    const limpiar = () => { worker.off('message', onMsg); worker.off('error', onErr); worker.off('exit', onExit); };
    const onMsg = (m: unknown) => { if (pred(m)) { limpiar(); resolve(m); } };
    const onErr = (e: unknown) => { limpiar(); reject(e); };
    const onExit = (code: number) => { limpiar(); reject(new Error(`el worker salio (${code}) antes del mensaje esperado`)); };
    worker.on('message', onMsg); worker.on('error', onErr); worker.on('exit', onExit);
  });
}

test('2 Workers concurrentes: al salir uno, el otro y el principal quedan intactos y su SAB se desregistra', async (t) => {
  if (!disponible()) { t.skip('sin CUDA'); return; }
  const addon = cargarAddon()!;
  const apertura = DispositivoGpu.abrir(0); assert.ok(apertura.ok);
  const devMain = apertura.dispositivo;
  const workers: Worker[] = [];
  const erroresWorker: unknown[] = [];
  try {
    const streamMain = devMain.crearStream(); const evMain = devMain.crearEvento();
    devMain.grabarEvento(evMain, streamMain);
    const sabA = new SharedArrayBuffer(4096 + 8192); const sabB = new SharedArrayBuffer(4096 + 8192);
    const wA = new Worker(codigoWorkerGpu(), { eval: true, workerData: { rutaAddon: RUTA_ADDON, sab: sabA } });
    workers.push(wA);
    const wB = new Worker(codigoWorkerGpu(), { eval: true, workerData: { rutaAddon: RUTA_ADDON, sab: sabB } });
    workers.push(wB);
    for (const w of workers) w.on('error', (e) => { erroresWorker.push(e); });
    type Info = { devId: number; streamId: number; evId: number; regId: number; offset: number; error?: string };
    const listo = (m: unknown) => (m as { listo?: boolean }).listo === true || 'error' in (m as object);
    // Los listeners de AMBOS workers quedan instalados antes de esperar cualquiera de los dos mensajes.
    const promA = esperarMensaje(wA, listo); const promB = esperarMensaje(wB, listo);
    const [infoA, infoB] = (await Promise.all([promA, promB])) as [Info, Info];
    assert.ok(!infoA.error, infoA.error); assert.ok(!infoB.error, infoB.error);
    // Desde el principal, handles ajenos (otro env) = HANDLE_AJENO
    const ajeno = addon.consultarEvento(infoA.devId, infoA.evId);
    assert.equal(ajeno.ok, false); if (!ajeno.ok) assert.equal(ajeno.nombre, 'HANDLE_AJENO');
    // terminate() resuelve en 'exit', y los hooks de cierre del Environment corren ANTES: sin dormir.
    await wA.terminate();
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
    assert.deepEqual(erroresWorker, []);
  } finally {
    await Promise.allSettled(workers.map((w) => w.terminate()));
    devMain.cerrar();
  }
});

// ---- Residencia: eventos reales del dispositivo, ticket privado y token congelado ----
interface EventoFake { streamId: number | null; completo: boolean }
function dispositivoFalso(opciones: { esperaCompleta?: boolean; esperaLanza?: boolean; grabarLanza?: boolean; sincLanza?: boolean } = {}) {
  const eventos = new Map<number, EventoFake>(); const traza: string[] = [];
  let vramSeq = 100; let evSeq = 500;
  const disp = {
    asignarVramSegura: (b: number) => ({ ok: true as const, vramId: vramSeq++, bytes: b }),
    copiarHtoD: (_v: number, _o: number, _r: number, _h: number, bytes: number, streamId: number) => { traza.push(`copiar:${bytes}@${streamId}`); },
    crearEvento: () => { const id = evSeq++; eventos.set(id, { streamId: null, completo: false }); traza.push(`crear:${id}`); return id; },
    grabarEvento: (evId: number, streamId = 0) => { if (opciones.grabarLanza) throw new Error('grabar fallo'); const e = eventos.get(evId)!; e.streamId = streamId; e.completo = false; traza.push(`grabar:${evId}@${streamId}`); },
    consultarEvento: (evId: number) => { traza.push(`consultar:${evId}`); return eventos.get(evId)!.completo; },
    esperarEvento: (evId: number) => { traza.push(`esperar:${evId}`); if (opciones.esperaLanza) throw new Error('esperar fallo'); if (opciones.esperaCompleta) eventos.get(evId)!.completo = true; },
    sincronizarStream: (_s: number) => { traza.push('sincronizar'); if (opciones.sincLanza) throw new Error('sync fallo'); },
    liberarVram: (_id: number) => true,
  };
  return { disp: disp as unknown as TipoDispositivo, eventos, traza };
}
const stagingFalso = () => ({
  regId: 77, bytesPorBufer: 4096,
  vista: (_b: 0 | 1) => new Uint8Array(new ArrayBuffer(4096)),
  offsetEnRegistro: (b: 0 | 1, o = 0) => b * 4096 + o,
}) as never;

test('residencia: graba el evento en el MISMO stream de la copia y no publica hasta que CUDA lo completa', () => {
  const { disp, eventos, traza } = dispositivoFalso();
  const residencia = new ResidenciaVram(disp);
  residencia.definirTabla('t', 8);
  const datos = new Uint8Array(8).fill(7);
  const r = residencia.subirSiSucia('t', 5, datos, stagingFalso(), 0, 3);
  assert.equal(r.subida, true); assert.equal(r.pendiente, true); assert.ok(r.ticket);
  // Orden y stream: copia y luego evento grabado, ambos en el stream 3.
  const iCopia = traza.indexOf('copiar:8@3'); const iGraba = traza.findIndex((x) => x.startsWith('grabar:'));
  assert.ok(iCopia >= 0 && iGraba > iCopia, traza.join(','));
  assert.match(traza[iGraba]!, /@3$/);
  const info = residencia.inspeccionar(r.ticket!)!;
  assert.equal(info.stagingSlot, 0); assert.equal(info.streamId, 3); assert.equal(info.tabla, 't');
  assert.deepEqual(info.rango, { inicio: 0, fin: 8 });
  assert.equal([...eventos.values()].filter((e) => e.streamId === 3).length, 1);
  // El evento aun no completo: ni version ni slot cambian.
  assert.equal(residencia.confirmar(r.ticket!), false);
  assert.equal(residencia.tabla('t').versionSubida, -1);
  assert.equal(residencia.estaSucia('t', 5), true);
  assert.equal(residencia.buferOcupado(0), true);
  const segunda = residencia.subirSiSucia('t', 6, datos, stagingFalso(), 1, 3);
  assert.equal(segunda.subida, false); assert.equal(segunda.ok, false); assert.equal(segunda.nombre, 'SUBIDA_PENDIENTE');
  // CUDA completa el evento real: ahora si se publica y se libera el slot.
  for (const e of eventos.values()) e.completo = true;
  assert.equal(residencia.confirmar(r.ticket!), true);
  assert.equal(residencia.tabla('t').versionSubida, 5);
  assert.equal(residencia.estaSucia('t', 5), false);
  assert.equal(residencia.buferOcupado(0), false);
  assert.equal(residencia.confirmar(r.ticket!), false, 'un ticket confirmado no se reutiliza');
  assert.deepEqual(residencia.subirSiSucia('t', 5, datos, stagingFalso(), 0, 3), { subida: false, bytes: 0 });
  assert.equal(traza.filter((x) => x.startsWith('copiar:')).length, 1);
});

test('residencia: el token es opaco y congelado; ni mutarlo, clonarlo ni forjarlo publica la version', () => {
  const { disp, eventos } = dispositivoFalso();
  const residencia = new ResidenciaVram(disp);
  residencia.definirTabla('m', 8);
  const r = residencia.subirSiSucia('m', 7, new Uint8Array(8), stagingFalso(), 0, 0);
  const token = r.ticket!;
  assert.equal(Object.isFrozen(token), true);
  assert.deepEqual(Object.keys(token), ['id']);
  assert.equal(typeof token.id, 'symbol');
  // Imposible mutar el token ni inyectarle un evento posterior.
  assert.throws(() => { (token as unknown as Record<string, unknown>).evId = 999; }, TypeError);
  assert.throws(() => { (token as unknown as Record<string, unknown>).id = Symbol('otro'); }, TypeError);
  assert.throws(() => { delete (token as unknown as Record<string, unknown>).id; }, TypeError);
  // El evento ligado completo; clones y falsificaciones siguen sin valer.
  for (const e of eventos.values()) e.completo = true;
  assert.equal(residencia.confirmar({ ...token }), false, 'un clon con el mismo symbol no es el token emitido');
  assert.equal(residencia.confirmar({ id: Symbol('forjado') }), false);
  assert.equal(residencia.confirmar(null as never), false);
  assert.equal(residencia.confirmar('m' as never), false, 'ya no se confirma por nombre de tabla');
  assert.equal(residencia.tabla('m').versionSubida, -1);
  assert.equal(residencia.buferOcupado(0), true);
  assert.ok(!('evId' in residencia.inspeccionar(token)!), 'la vista de diagnostico no expone el evento');
  assert.equal(residencia.confirmar(token), true);
  assert.equal(residencia.tabla('m').versionSubida, 7);
  assert.equal(residencia.inspeccionar(token), null);
  // Ya no existe API publica para ligar un evId ajeno.
  for (const metodo of ['confirmarConEvento', 'confirmarSubida', 'confirmarEvento', 'registrarSubidaPendiente']) {
    assert.equal((residencia as unknown as Record<string, unknown>)[metodo], undefined, metodo);
  }
});

test('residencia: esperarYConfirmar solo publica si el evento ligado completo de verdad', () => {
  // La espera "vuelve" pero CUDA sigue sin dar el evento por completado: no se publica.
  const a = dispositivoFalso({ esperaCompleta: false });
  const resA = new ResidenciaVram(a.disp); resA.definirTabla('e', 8);
  const tA = resA.subirSiSucia('e', 3, new Uint8Array(8), stagingFalso(), 1, 0).ticket!;
  assert.equal(resA.esperarYConfirmar(tA), false);
  assert.equal(resA.tabla('e').versionSubida, -1); assert.equal(resA.buferOcupado(1), true);
  // Una espera que lanza tampoco publica.
  const b = dispositivoFalso({ esperaLanza: true });
  const resB = new ResidenciaVram(b.disp); resB.definirTabla('e', 8);
  const tB = resB.subirSiSucia('e', 3, new Uint8Array(8), stagingFalso(), 1, 0).ticket!;
  assert.equal(resB.esperarYConfirmar(tB), false);
  assert.equal(resB.tabla('e').versionSubida, -1);
  // Con el evento completado tras esperar, publica y libera el slot.
  const c = dispositivoFalso({ esperaCompleta: true });
  const resC = new ResidenciaVram(c.disp); resC.definirTabla('e', 8);
  const tC = resC.subirSiSucia('e', 3, new Uint8Array(8), stagingFalso(), 1, 0).ticket!;
  assert.equal(resC.esperarYConfirmar(tC), true);
  assert.equal(resC.tabla('e').versionSubida, 3); assert.equal(resC.buferOcupado(1), false);
  // El evento se recicla (no se crea otro) en la siguiente subida de la misma residencia.
  resC.subirSiSucia('e', 4, new Uint8Array(8), stagingFalso(), 0, 0);
  assert.equal(c.traza.filter((x) => x.startsWith('crear:')).length, 1);
});

test('residencia: si no se puede grabar el evento tras encolar la copia, drena el stream o envenena el slot', () => {
  const a = dispositivoFalso({ grabarLanza: true });
  const resA = new ResidenciaVram(a.disp); resA.definirTabla('g', 8);
  assert.throws(() => resA.subirSiSucia('g', 1, new Uint8Array(8), stagingFalso(), 0, 2), /grabar fallo/);
  assert.ok(a.traza.includes('sincronizar'));
  assert.equal(resA.buferOcupado(0), false); assert.equal(resA.ticketPendiente('g'), null);
  assert.equal(resA.tabla('g').versionSubida, -1);
  const b = dispositivoFalso({ grabarLanza: true, sincLanza: true });
  const resB = new ResidenciaVram(b.disp); resB.definirTabla('g', 8);
  assert.throws(() => resB.subirSiSucia('g', 1, new Uint8Array(8), stagingFalso(), 0, 2), /grabar fallo/);
  assert.equal(resB.buferOcupado(0), true, 'sin poder acotar la copia el slot no se reutiliza');
  assert.equal(resB.tabla('g').versionSubida, -1);
});

test('residencia: subida parcial nunca marca la version como vigente y registra rango sucio', () => {
  const { disp, eventos } = dispositivoFalso();
  const residencia = new ResidenciaVram(disp);
  residencia.definirTabla('p', 16);
  const r = residencia.subirSiSucia('p', 9, new Uint8Array(4), stagingFalso(), 1, 0);
  assert.ok(r.ticket); assert.equal(residencia.inspeccionar(r.ticket!)!.completa, false);
  for (const e of eventos.values()) e.completo = true;
  assert.equal(residencia.confirmar(r.ticket!), true);
  assert.equal(residencia.tabla('p').versionSubida, -1);
  assert.deepEqual(residencia.tabla('p').rangosSuciosPendientes, [{ inicio: 4, fin: 16 }]);
});

test('residencia: liberar una tabla con subida pendiente espera su evento y conserva la tabla si falla', () => {
  const a = dispositivoFalso({ esperaLanza: true });
  const resA = new ResidenciaVram(a.disp); resA.definirTabla('l', 8);
  resA.subirSiSucia('l', 1, new Uint8Array(8), stagingFalso(), 0, 0);
  assert.equal(resA.liberarTabla('l'), false);
  assert.deepEqual(resA.nombres(), ['l']);
  const b = dispositivoFalso({ esperaCompleta: true });
  const resB = new ResidenciaVram(b.disp); resB.definirTabla('l', 8);
  const tk = resB.subirSiSucia('l', 1, new Uint8Array(8), stagingFalso(), 0, 0).ticket!;
  assert.equal(resB.liberarTabla('l'), true);
  assert.deepEqual(resB.nombres(), []);
  assert.equal(resB.inspeccionar(tk), null);
  assert.equal(resB.buferOcupado(0), false);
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

// ---- Hallazgo 1: el .node sobrevive a dlclose cuando sale el ULTIMO Worker con un registro pinned huerfano ----
const SCRIPT_ULTIMO_WORKER = `
const { Worker } = require('node:worker_threads');
const fs = require('node:fs');
// El hilo PRINCIPAL nunca carga el addon: solo los Workers lo hacen, asi que cuando sale el 1.o se hace dlclose.
const flag = process.env.FAKE_CUDA_DIR + '/fail_unregister';
const leer = () => fs.readFileSync(process.env.FAKE_CUDA_LOG, 'utf8').split('\\n').filter(Boolean);
const codigo1 = \`
const { parentPort, workerData } = require('node:worker_threads');
const addon = require(workerData.addon);
const dev = addon.abrirDispositivo(0, 0);
const sab = new SharedArrayBuffer(3 * 4096 + 8192);
const off = addon.alineacionSab(sab, 4096).offset;
new Uint8Array(sab)[off + 64] = 0xAB;
const reg = addon.registrarHost(sab, off, 4096, dev.devId);
parentPort.postMessage({ devOk: dev.ok, regOk: reg.ok, diag: addon.diagnostico() });
\`;
const codigo2 = \`
const { parentPort, workerData } = require('node:worker_threads');
const addon = require(workerData.addon);
const antes = addon.diagnostico();
const nuevo = addon.abrirDispositivo(0, 0);
const despues = addon.diagnostico();
const cierre = addon.cerrarDispositivo(nuevo.devId);
parentPort.postMessage({ antes, despues, nuevoOk: nuevo.ok, cierre });
\`;
fs.writeFileSync(flag, '');                                 // cuMemHostUnregister fallara cuando el Worker 1 salga
const w1 = new Worker(codigo1, { eval: true, workerData: { addon: process.env.ADDON } });
let msg1 = null; w1.once('message', (m) => { msg1 = m; });
w1.once('exit', () => {
  const trasSalir = leer();
  fs.unlinkSync(flag);                                      // el driver ya deja desregistrar
  const w2 = new Worker(codigo2, { eval: true, workerData: { addon: process.env.ADDON } });
  let msg2 = null; w2.once('message', (m) => { msg2 = m; });
  w2.once('exit', () => console.log('RESULTADO:' + JSON.stringify({ msg1, msg2, trasSalir, trasReintento: leer() })));
});
`;

test('V32-cierre dlclose: al salir el ultimo Worker con un registro pinned huerfano, el .node sigue mapeado y el siguiente Worker reintenta', () => {
  const { resultado, status } = correrConDriverFalso<{
    msg1: { devOk: boolean; regOk: boolean; diag: { bibliotecaFijada: boolean; registrosHost: number } };
    msg2: { antes: { bibliotecaFijada: boolean; registrosHuerfanos: number; registrosHost: number; reintentosHuerfanos: number; dispositivosHuerfanos: number };
            despues: { registrosHost: number; reintentosHuerfanos: number }; nuevoOk: boolean; cierre: { ok: boolean } };
    trasSalir: string[]; trasReintento: string[];
  }>(SCRIPT_ULTIMO_WORKER, { env: { FAKE_PROBE_MAGIC: '1' } });
  assert.equal(status, 0);
  assert.deepEqual([resultado.msg1.devOk, resultado.msg1.regOk, resultado.msg1.diag.bibliotecaFijada], [true, true, true]);
  // Al salir el Worker 1 el driver rechazo el desregistro y NO se libero el contexto primario.
  assert.ok(resultado.trasSalir.includes('hostUnregister FAIL'), resultado.trasSalir.join('|'));
  assert.equal(resultado.trasSalir.filter((l) => l.startsWith('ctxRelease')).length, 0);
  // El Worker 2 (otro Environment) ve el registro huerfano del Worker 1: la tabla estatica NO se destruyo con el dlclose.
  const { antes, despues } = resultado.msg2;
  assert.equal(antes.bibliotecaFijada, true);
  assert.equal(antes.registrosHuerfanos, 1, 'el registro huerfano sobrevivio al dlclose del ultimo Worker');
  assert.equal(antes.dispositivosHuerfanos, 1);
  assert.equal(antes.reintentosHuerfanos, 0);
  // Al abrir el dispositivo el barrido reintenta DE VERDAD el desregistro, con el respaldo intacto (marca 0xAB = 171).
  assert.ok(despues.reintentosHuerfanos > 0, `reintentos=${despues.reintentosHuerfanos}`);
  assert.equal(despues.registrosHost, 0);
  const iFail = resultado.trasReintento.indexOf('hostUnregister FAIL');
  const iMarca = resultado.trasReintento.indexOf('hostUnregister magic=171');
  assert.ok(iFail >= 0 && iMarca > iFail, resultado.trasReintento.join('|'));
  assert.ok(resultado.trasReintento.indexOf('ctxRelease') > iMarca, 'el contexto del propietario se libera solo tras desregistrar con exito');
  assert.equal(resultado.msg2.nuevoOk, true); assert.equal(resultado.msg2.cierre.ok, true);
});

// ---- Hallazgo 2: publicacion exclusiva por evento, vista inmutable, copia parcial coherente ----
test('residencia: tabla() devuelve una copia congelada; mutarla no altera el estado interno', () => {
  const { disp, eventos } = dispositivoFalso();
  const residencia = new ResidenciaVram(disp);
  const definida = residencia.definirTabla('i', 16);
  assert.equal(Object.isFrozen(definida), true);
  const vista = residencia.tabla('i');
  assert.equal(Object.isFrozen(vista), true);
  assert.equal(Object.isFrozen(vista.rangosSuciosPendientes), true);
  assert.notEqual(vista, residencia.tabla('i'), 'cada llamada entrega una copia nueva');
  const mutable = vista as unknown as Record<string, unknown>;
  assert.throws(() => { mutable.versionSubida = 99; }, TypeError);
  assert.throws(() => { mutable.vramId = 1; }, TypeError);
  assert.throws(() => { (vista.rangosSuciosPendientes as unknown as unknown[]).push({ inicio: 0, fin: 1 }); }, TypeError);
  assert.equal(residencia.tabla('i').versionSubida, -1);
  assert.equal(residencia.estaSucia('i', 99), true);
  // Una copia tomada antes de confirmar NO cambia retroactivamente (es una foto), la nueva si.
  const antes = residencia.tabla('i');
  const r = residencia.subirSiSucia('i', 4, new Uint8Array(16), stagingFalso(), 0, 0);
  for (const e of eventos.values()) e.completo = true;
  assert.equal(residencia.confirmar(r.ticket!), true);
  assert.equal(antes.versionSubida, -1);
  assert.equal(residencia.tabla('i').versionSubida, 4);
});

test('residencia: ya no existe publicacion directa de versionSubida; solo confirmar el evento ligado la publica', () => {
  const { disp, eventos } = dispositivoFalso();
  const residencia = new ResidenciaVram(disp);
  residencia.definirTabla('d', 8);
  assert.equal((residencia as unknown as Record<string, unknown>).marcarVersionSubida, undefined);
  for (const metodo of Object.getOwnPropertyNames(Object.getPrototypeOf(residencia))) {
    assert.ok(!/marcar|publicar|fijarVersion/i.test(metodo), `metodo publico sospechoso: ${metodo}`);
  }
  // Ni mutando la vista, ni con un evento sin completar: la version sigue sin publicarse.
  assert.throws(() => { (residencia.tabla('d') as unknown as Record<string, unknown>).versionSubida = 3; }, TypeError);
  const tk = residencia.subirSiSucia('d', 3, new Uint8Array(8), stagingFalso(), 0, 0).ticket!;
  assert.equal(residencia.confirmar(tk), false);
  assert.equal(residencia.tabla('d').versionSubida, -1);
  for (const e of eventos.values()) e.completo = true;
  assert.equal(residencia.confirmar(tk), true);
  assert.equal(residencia.tabla('d').versionSubida, 3);
});

test('residencia: una copia parcial invalida la version completa previa (al encolarse y tras confirmar)', () => {
  const { disp, eventos } = dispositivoFalso();
  const residencia = new ResidenciaVram(disp);
  residencia.definirTabla('c', 16);
  // 1) subida completa v5 confirmada: es la version vigente.
  const completa = residencia.subirSiSucia('c', 5, new Uint8Array(16), stagingFalso(), 0, 0).ticket!;
  for (const e of eventos.values()) e.completo = true;
  assert.equal(residencia.confirmar(completa), true);
  assert.equal(residencia.tabla('c').versionSubida, 5);
  assert.equal(residencia.estaSucia('c', 5), false);
  // 2) copia PARCIAL de la v6: parte de los bytes de VRAM cambia; la v5 completa ya no es vigente.
  for (const e of eventos.values()) e.completo = false;
  const parcial = residencia.subirSiSucia('c', 6, new Uint8Array(4), stagingFalso(), 1, 0).ticket!;
  assert.equal(residencia.tabla('c').versionSubida, -1, 'invalidada en cuanto la copia parcial queda encolada');
  for (const e of eventos.values()) e.completo = true;
  assert.equal(residencia.confirmar(parcial), true);
  const tras = residencia.tabla('c');
  assert.equal(tras.versionSubida, -1, 'tras confirmar la copia parcial la v5 completa NO figura como vigente');
  assert.equal(residencia.estaSucia('c', 5), true);
  assert.equal(residencia.estaSucia('c', 6), true);
  assert.deepEqual(tras.rangosSuciosPendientes, [{ inicio: 4, fin: 16 }]);
  // 3) una subida completa posterior restablece la version vigente.
  const completa2 = residencia.subirSiSucia('c', 7, new Uint8Array(16), stagingFalso(), 0, 0).ticket!;
  for (const e of eventos.values()) e.completo = true;
  assert.equal(residencia.confirmar(completa2), true);
  assert.equal(residencia.tabla('c').versionSubida, 7);
  assert.deepEqual(residencia.tabla('c').rangosSuciosPendientes, []);
});

test('residencia: una copia COMPLETA encolada invalida la version anterior hasta confirmar su evento', () => {
  const { disp, eventos } = dispositivoFalso();
  const residencia = new ResidenciaVram(disp);
  residencia.definirTabla('f', 16);
  const v5 = residencia.subirSiSucia('f', 5, new Uint8Array(16), stagingFalso(), 0, 0).ticket!;
  for (const e of eventos.values()) e.completo = true;
  assert.equal(residencia.confirmar(v5), true);
  assert.equal(residencia.estaSucia('f', 5), false);
  for (const e of eventos.values()) e.completo = false;
  const v6 = residencia.subirSiSucia('f', 6, new Uint8Array(16), stagingFalso(), 1, 0).ticket!;
  assert.equal(residencia.tabla('f').versionSubida, -1, 'la copia completa en vuelo invalida la v5 de inmediato');
  assert.equal(residencia.estaSucia('f', 5), true, 'mientras el evento esta pendiente la v5 ya no figura vigente');
  assert.equal(residencia.estaSucia('f', 6), true, 'la v6 aun no esta confirmada');
  assert.equal(residencia.confirmar(v6), false);
  assert.equal(residencia.estaSucia('f', 6), true);
  for (const e of eventos.values()) e.completo = true;
  assert.equal(residencia.confirmar(v6), true);
  assert.equal(residencia.tabla('f').versionSubida, 6);
  assert.equal(residencia.estaSucia('f', 6), false, 'solo tras confirmar el evento la v6 es vigente');
  assert.equal(residencia.estaSucia('f', 5), true);
});
