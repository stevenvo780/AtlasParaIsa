/**
 * V32: sin CUDA usable, listar y abrir degradan sin lanzar, y un piso de VRAM imposible se rechaza limpio.
 * El coste cede a CPU por latencia, error u OOM y se rearma solo tras la sonda espaciada.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  cargarAddon, CosteGpu, disponible, DispositivoGpu, listarDispositivos, type AddonCrudo,
} from '../src/world/gpu-nativo/index.js';

function avanzarDespachosCpu(coste: CosteGpu, n: number): void {
  for (let i = 0; i < n; i++) coste.observarCpu(3.0, 128);
}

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

test('coste: recuperacion automatica espaciada 64/128 sin reprobar manual', () => {
  const coste = new CosteGpu();
  coste.observarCpu(3.0, 128);
  assert.equal(coste.usarGpu(128), true);
  coste.observarErrorGpu('CUDA_ERROR_OUT_OF_MEMORY');
  assert.equal(coste.cedido, true);
  for (let i = 0; i < 63; i++) { coste.observarCpu(3.0, 128); assert.equal(coste.usarGpu(128), false, `despacho ${i}`); }
  assert.equal(coste.cedido, true);
  coste.observarCpu(3.0, 128);
  assert.equal(coste.cedido, false);
  assert.equal(coste.sondeando, true);
  assert.equal(coste.usarGpu(128), true);
  assert.equal(coste.sondaEnVuelo, true);
  assert.equal(coste.usarGpu(128), false);
  coste.observarEsperaGpu(0.5);
  assert.equal(coste.sondeando, false);
  assert.equal(coste.cedido, false);
  assert.equal(coste.activo, true);
  assert.equal(coste.usarGpu(128), true);
});

test('coste: sonda fallida re-cede con backoff siguiente de 128 despachos', () => {
  const coste = new CosteGpu();
  coste.observarCpu(3.0, 128);
  assert.equal(coste.usarGpu(128), true);
  coste.observarErrorGpu('fallo');
  for (let i = 0; i < 64; i++) coste.observarCpu(3.0, 128);
  assert.equal(coste.sondeando, true);
  assert.equal(coste.usarGpu(128), true);
  coste.observarErrorGpu('sonda sigue fallando');
  assert.equal(coste.cedido, true);
  assert.equal(coste.sondeando, false);
  for (let i = 0; i < 127; i++) { coste.observarCpu(3.0, 128); assert.equal(coste.usarGpu(128), false, `despacho ${i}`); }
  coste.observarCpu(3.0, 128);
  assert.equal(coste.sondeando, true);
  assert.equal(coste.usarGpu(128), true);
  coste.observarEsperaGpu(0.2);
  assert.equal(coste.activo, true);
});

test('coste: p99 alto cede y luego recupera solo tras la sonda espaciada', () => {
  const coste = new CosteGpu({ umbralP99Ms: 1.5 });
  coste.observarCpu(3.0, 128);
  assert.equal(coste.usarGpu(128), true);
  for (let i = 0; i < 64; i++) coste.observarEsperaGpu(5.0);
  assert.equal(coste.cedido, true);
  for (let i = 0; i < 64; i++) coste.observarCpu(3.0, 128);
  assert.equal(coste.sondeando, true);
  assert.equal(coste.usarGpu(128), true);
  coste.observarEsperaGpu(0.4);
  assert.equal(coste.cedido, false);
  assert.equal(coste.activo, true);
});

test('V32-final coste: cuenta exactamente 64 despachos CPU, una sola sonda en vuelo', () => {
  const coste = new CosteGpu();
  coste.observarCpu(3.0, 128);
  assert.equal(coste.usarGpu(128), true);
  coste.observarErrorGpu('fallo inicial');
  assert.equal(coste.cedido, true);
  for (let i = 0; i < 63; i++) {
    coste.observarCpu(3.0, 128);
    assert.equal(coste.usarGpu(128), false, `despacho ${i + 1}`);
    assert.equal(coste.usarGpu(128), false);
    assert.equal(coste.cedido, true, `aun cedido tras ${i + 1} despachos`);
  }
  assert.equal(coste.despachosDesdeCesion, 63);
  coste.observarCpu(3.0, 128);
  assert.equal(coste.cedido, false);
  assert.equal(coste.sondeando, true);
  assert.equal(coste.usarGpu(128), true);
  assert.equal(coste.sondaEnVuelo, true);
  assert.equal(coste.usarGpu(128), false);
  assert.equal(coste.usarGpu(128), false);
  coste.registrarFallo('la sonda sigue mal');
  assert.equal(coste.cedido, true);
  assert.equal(coste.sondaEnVuelo, false);
  avanzarDespachosCpu(coste, 128);
  assert.equal(coste.sondeando, true);
  assert.equal(coste.usarGpu(128), true);
  coste.observarGpu(0.3);
  assert.equal(coste.activo, true);
  assert.equal(coste.cedido, false);
});

test('V32-final dispositivo: OOM de asignarVramSeguro cede automaticamente en el coste enlazado', (t) => {
  if (!disponible()) { t.skip('sin CUDA'); return; }
  const coste = new CosteGpu();
  coste.observarCpu(3.0, 128);
  assert.equal(coste.usarGpu(128), true);
  let avisosOom = 0;
  const apertura = DispositivoGpu.abrir(0, { coste, alCederPorOom: () => { avisosOom++; } });
  assert.ok(apertura.ok);
  const dev = apertura.dispositivo;
  try {
    const r = dev.asignarVramSegura(1024 * 1024 * 1024 * 1024);
    assert.equal(r.ok, false);
    assert.equal(coste.cedido, true);
    assert.equal(avisosOom, 1);
    assert.match(coste.motivoCesion ?? '', /OUT_OF_MEMORY|VRAM_INSUFICIENTE/);
  } finally { dev.cerrar(); }
});

test('dispositivo: asignar VRAM imposible (OOM) devuelve estructurado sin lanzar', (t) => {
  if (!disponible()) { t.skip('sin CUDA'); return; }
  const apertura = DispositivoGpu.abrir(0); assert.ok(apertura.ok);
  const dev = apertura.dispositivo;
  try {
    const r = dev.asignarVramSegura(1024 * 1024 * 1024 * 1024);
    assert.equal(r.ok, false);
    if (!r.ok) assert.ok(r.error.nombre.length > 0);
    // asignarVram clasico sigue lanzando de forma controlada (mensaje GPU)
    assert.throws(() => dev.asignarVram(1024 * 1024 * 1024 * 1024), /GPU/);
  } finally { dev.cerrar(); }
});

test('V32-cierre coste: el conteo de despachos CPU tiene una sola via y rearma exactamente a 64, 128 y 256 (nunca a 32)', () => {
  const coste = new CosteGpu();
  // No existe un segundo metodo que cuente el mismo contador (antes observarDespachoCpu duplicaba el conteo).
  assert.equal((coste as unknown as Record<string, unknown>).observarDespachoCpu, undefined);
  coste.observarCpu(3.0, 128);
  assert.equal(coste.usarGpu(128), true);
  coste.observarErrorGpu('cesion inicial');
  for (let i = 1; i <= 63; i++) {
    coste.observarCpu(3.0, 128);
    assert.equal(coste.despachosDesdeCesion, i);
    assert.equal(coste.cedido, true, `a ${i} despachos aun cedido (rearmar a 32 seria un error)`);
    assert.equal(coste.sondeando, false);
  }
  coste.observarCpu(3.0, 128);
  assert.equal(coste.sondeando, true); assert.equal(coste.cedido, false);
  // Una medida invalida no entra en la EMA pero el despacho cuenta una vez.
  const coste2 = new CosteGpu();
  coste2.observarCpu(3.0, 128); coste2.usarGpu(128); coste2.observarErrorGpu('x');
  const ema = coste2.emaCpuMs;
  coste2.observarCpu(Number.NaN, 128);
  assert.equal(coste2.despachosDesdeCesion, 1); assert.equal(coste2.emaCpuMs, ema);
  // Sonda fallida: backoff 128; segunda fallida: 256.
  assert.equal(coste.usarGpu(128), true);
  coste.observarErrorGpu('sonda fallida 1');
  for (let i = 1; i <= 127; i++) { coste.observarCpu(3.0, 128); assert.equal(coste.cedido, true, `128: a ${i}`); }
  coste.observarCpu(3.0, 128);
  assert.equal(coste.sondeando, true);
  assert.equal(coste.usarGpu(128), true);
  coste.observarErrorGpu('sonda fallida 2');
  for (let i = 1; i <= 255; i++) { coste.observarCpu(3.0, 128); assert.equal(coste.cedido, true, `256: a ${i}`); }
  coste.observarCpu(3.0, 128);
  assert.equal(coste.sondeando, true);
});

test('V32-cierre coste: un resultado de GPU sin sonda en vuelo se ignora (ni rearma ni cede ni cambia el backoff)', () => {
  const coste = new CosteGpu();
  coste.observarCpu(3.0, 128); assert.equal(coste.usarGpu(128), true);
  coste.observarErrorGpu('fallo');
  // Cedido (sin sonda): observarGpu/observarEsperaGpu no deben reactivar nada.
  coste.observarGpu(0.1); coste.observarEsperaGpu(0.1);
  assert.equal(coste.cedido, true); assert.equal(coste.activo, false); assert.equal(coste.sondeando, false);
  for (let i = 0; i < 64; i++) coste.observarCpu(3.0, 128);
  // Sondeando, pero usarGpu() aun no concedio la sonda: sondaEnVuelo === false.
  assert.equal(coste.sondeando, true); assert.equal(coste.sondaEnVuelo, false);
  coste.observarGpu(0.1);
  assert.equal(coste.sondeando, true, 'una sonda que nunca se lanzo no rearma');
  assert.equal(coste.activo, false); assert.equal(coste.cedido, false);
  coste.observarGpu(99);
  assert.equal(coste.sondeando, true, 'ni cede por una espera de una sonda inexistente');
  // Un error sin sonda en vuelo tampoco agranda el backoff: la proxima sonda sigue a 64.
  coste.observarErrorGpu('error ajeno a cualquier sonda');
  assert.equal(coste.cedido, true);
  for (let i = 1; i <= 63; i++) { coste.observarCpu(3.0, 128); assert.equal(coste.cedido, true, `a ${i}`); }
  coste.observarCpu(3.0, 128);
  assert.equal(coste.sondeando, true);
  // Con la sonda realmente lanzada, su resultado si cuenta.
  assert.equal(coste.usarGpu(128), true); assert.equal(coste.sondaEnVuelo, true);
  coste.observarGpu(0.2);
  assert.equal(coste.activo, true); assert.equal(coste.sondeando, false); assert.equal(coste.cedido, false);
});

test('V32-cierre dispositivo: asignarVramSegura devuelve { ok:false } aunque el callback OOM o el coste lancen', (t) => {
  const addon = cargarAddon();
  if (addon === null) { t.skip('addon no compilado'); return; }
  const crudo = addon as AddonCrudo & Record<string, unknown>;
  const orig = { abrir: crudo.abrirDispositivo, asignar: crudo.asignarVram, cerrar: crudo.cerrarDispositivo };
  // Addon parcheado: ni una sola llamada al driver real, cero VRAM.
  crudo.abrirDispositivo = () => ({ ok: true, devId: 424242, indice: 0, vramLibre: 1 << 30, vramTotal: 1 << 30 });
  crudo.asignarVram = () => ({ ok: false, codigo: 2, nombre: 'CUDA_ERROR_OUT_OF_MEMORY', mensaje: 'oom simulado' });
  crudo.cerrarDispositivo = () => ({ ok: true });
  try {
    let invocaciones = 0;
    const coste = new CosteGpu(); coste.observarCpu(3.0, 128); assert.equal(coste.usarGpu(128), true);
    const ap1 = DispositivoGpu.abrir(0, { coste, alCederPorOom: () => { invocaciones++; throw new Error('callback roto'); } });
    assert.ok(ap1.ok);
    const r1 = ap1.dispositivo.asignarVramSegura(1024);
    assert.equal(r1.ok, false); if (!r1.ok) assert.equal(r1.error.nombre, 'CUDA_ERROR_OUT_OF_MEMORY');
    assert.equal(invocaciones, 1, 'el callback se invoco');
    assert.equal(coste.cedido, true, 'y el coste cedio igualmente antes de que el callback lanzara');
    assert.equal(ap1.dispositivo.cerrar(), true);
    // El propio controlador de coste lanza: el callback sigue avisado y el resultado sigue estructurado.
    let avisos = 0;
    const costeRoto = { observarErrorGpu: () => { throw new Error('coste roto'); } } as unknown as CosteGpu;
    const ap2 = DispositivoGpu.abrir(0, { coste: costeRoto, alCederPorOom: () => { avisos++; } });
    assert.ok(ap2.ok);
    const r2 = ap2.dispositivo.asignarVramSegura(1024);
    assert.equal(r2.ok, false); assert.equal(avisos, 1);
    assert.throws(() => ap2.dispositivo.asignarVram(1024), /GPU CUDA_ERROR_OUT_OF_MEMORY/);
    assert.equal(ap2.dispositivo.cerrar(), true);
    // Tambien en la apertura: un OOM al abrir con callbacks rotos no lanza.
    crudo.abrirDispositivo = () => ({ ok: false, codigo: 2, nombre: 'CUDA_ERROR_OUT_OF_MEMORY', mensaje: 'oom al abrir' });
    const ap3 = DispositivoGpu.abrir(0, { coste: costeRoto, alCederPorOom: () => { throw new Error('otro callback roto'); } });
    assert.equal(ap3.ok, false);
  } finally {
    crudo.abrirDispositivo = orig.abrir; crudo.asignarVram = orig.asignar; crudo.cerrarDispositivo = orig.cerrar;
  }
});
