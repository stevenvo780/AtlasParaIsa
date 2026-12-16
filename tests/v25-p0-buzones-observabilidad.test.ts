/** V25 P0 buzones: conservación y terreno con varios dueños, garantías al recargar, reenvío cruzado y la presa abatida contada una vez. */
import assert from 'node:assert/strict';
import test from 'node:test';
import { escalon } from '../src/shared/interruptores.js';
import { TOTAL_CAZA_KG } from '../src/world/actuar/recursos.js';
import { performWork } from '../src/world/actuar/trabajo.js';
import { harvestAt } from '../src/world/animals.js';
import { comprobarInvariantes, fijarLectorBuzones, listaInvariantes } from '../src/world/invariantes.js';
import { decodificarEnVuelo } from '../src/world/materia/checkpoint.js';
import { sustanciasDe } from '../src/world/materia/ley-mundo.js';
import { Parte, Rol } from '../src/world/materia/tipos.js';
import { ctxMateriaDe } from '../src/world/motor/acceso.js';
import { duenoSi } from '../src/world/motor/contexto.js';
import type { BalanceBuzones } from '../src/world/motor/contadores.js';
import { REF_NULA, TipoIntento, unSoloDueno } from '../src/world/motor/contratos.js';
import { crearMotor } from '../src/world/motor/coordinador.js';
import { createWorld } from '../src/world/mundo/crear.js';
import type { World } from '../src/world/mundo/tipos.js';
import { parseParams } from '../src/world/params.js';
import { tileAt } from '../src/world/spatial.js';

const SEMILLA = 51926;
const IDS_BUZONES = ['motor-garantias', 'motor-buzones'];
const IDS_MOTOR = [...IDS_BUZONES, 'motor.terreno'];
const mundoCon = (hilos: number) => createWorld(SEMILLA, parseParams({
  v23: { ...escalon('intentos'), duenos: hilos > 1 }, motor: { hilos, gpu: [] },
}));

function cuadran(b: BalanceBuzones, tick: number): void {
  assert.ok(Object.values(b).every(n => Number.isSafeInteger(n) && n >= 0), `tick ${tick}`);
  assert.equal(b.enviados, b.aplicados + b.devueltos + b.depositados + b.reenviados + b.pendientes, `tick ${tick}`);
  assert.ok(b.edadMaxGarantia <= 2, `tick ${tick}, edad ${b.edadMaxGarantia}`);
}

function enviarDeposito(m: World, destino: number): number {
  const c = ctxMateriaDe(m), donante = m.people[0]!;
  const materia = c.materia.garantizar(donante.cuerpo!.reserva,
    { parte: Parte.Exacta, esp: sustanciasDe(c).H2O, cuantos: 12, kappa: null }, c.libro);
  assert.ok(materia.length > 0);
  const nonce = c.id('nonce'), celda = c.terreno.celda(donante.x, donante.y);
  assert.equal(c.terreno.duenoChunk[c.terreno.chunkDe(celda)], c.hilo);
  c.buzon.enviar(destino, { tipo: TipoIntento.Depositar, de: REF_NULA, a: REF_NULA, nonce, materia,
    celda, lote: REF_NULA, dato: Float64Array.of(Rol.Suelo, 0), bytes: null });
  return nonce;
}

for (const hilos of [1, 2]) {
  test(`${hilos} dueño(s): 200 ticks con buzones, terreno y conservación exacta; la fauna come y bebe`, async t => {
    const m = mundoCon(hilos);
    const motor = crearMotor(m, { ...unSoloDueno(SEMILLA), hilos, verificar: true });
    t.after(() => motor.cerrar());
    const inicial = listaInvariantes().length;
    let ultimoEnvio = 0;
    for (let paso = 0; paso < 200; paso++) {
      motor.paso([]);
      const balance = duenoSi(m)?.balanceBuzones();
      assert.ok(balance);
      cuadran(balance, m.tick);
      assert.ok(balance.enviados >= ultimoEnvio);
      ultimoEnvio = balance.enviados;
      assert.deepEqual(comprobarInvariantes(m, { ids: IDS_MOTOR }), [], `tick ${m.tick}`);
    }
    assert.ok(ultimoEnvio > 0);
    const d = duenoSi(m)!;
    const { hallado, esperado } = d.balanceMateria();
    assert.deepEqual(hallado, esperado);
    const fauna = motor.vista().animalDynamics;
    assert.ok(fauna.plantConsumed > 0);
    assert.ok(fauna.waterConsumed > 0);
    if (hilos > 1) {
      assert.ok(fauna.plantConsumed > m.animalDynamics.plantConsumed, 'el otro dueño también aporta plantas');
      assert.ok(fauna.waterConsumed > m.animalDynamics.waterConsumed, 'el otro dueño también aporta agua');
    }
    assert.equal(listaInvariantes().length, inicial);
    for (const id of IDS_MOTOR) assert.equal(listaInvariantes().filter(i => i.id === id).length, 1, id);
  });
}

test('ambos invariantes leen la misma inyección y detectan descuadre y garantías vencidas', t => {
  const m = mundoCon(1);
  t.after(() => fijarLectorBuzones());
  const b: BalanceBuzones = { enviados: 1, aplicados: 0, devueltos: 0, depositados: 0, reenviados: 0,
    pendientes: 0, edadMaxGarantia: 0 };
  fijarLectorBuzones(() => b);
  const comprobar = () => comprobarInvariantes(m, { ids: IDS_BUZONES });
  assert.deepEqual(comprobar().map(v => [v.id, v.gravedad, v.esperado, v.observado]), [['motor-buzones', 'dura', 1, 0]]);
  b.pendientes = 1;
  b.edadMaxGarantia = 3;
  const vencidas = comprobar();
  assert.deepEqual(vencidas.map(v => v.id).sort(), [...IDS_BUZONES].sort());
  assert.ok(vencidas.every(v => v.gravedad === 'dura' && v.esperado === 2 && v.observado === 3));
  fijarLectorBuzones(null);
  assert.deepEqual(comprobar(), []);
});

test('motor.terreno detecta un dueño inexistente y un índice incoherente', async t => {
  const m = mundoCon(1), motor = crearMotor(m, unSoloDueno(SEMILLA));
  t.after(() => motor.cerrar());
  motor.paso([]);
  const terreno = duenoSi(m)!.terrenoPercibido;
  const comprobar = () => comprobarInvariantes(m, { ids: ['motor.terreno'] });
  assert.deepEqual(comprobar(), []);
  const pagina = terreno.duenoChunk.findIndex(hilo => hilo === 0);
  assert.ok(pagina >= 0);
  terreno.duenoChunk[pagina] = 1;
  try {
    const [v] = comprobar();
    assert.equal(v?.gravedad, 'dura');
    assert.equal(v?.contexto?.hilo, 1);
  } finally { terreno.duenoChunk[pagina] = 0; }
  const x = terreno.paginaX[pagina]!;
  terreno.paginaX[pagina] = x + 1;
  try {
    const [v] = comprobar();
    assert.equal(v?.gravedad, 'dura');
    assert.equal(v?.contexto?.chunk, pagina);
    assert.match(v.detalle, /dueño o índice incoherente/);
  } finally { terreno.paginaX[pagina] = x; }
});

test('una garantía material conserva su origen al recargar y entra en el balance de la nueva época', async t => {
  const m = mundoCon(1), motor = crearMotor(m, unSoloDueno(SEMILLA));
  t.after(() => motor.cerrar());
  motor.paso([]);
  const d = duenoSi(m)!, nonce = enviarDeposito(m, 0);
  assert.equal(d.pendientes().find(i => i.nonce === nonce)?.tickOrigen, m.tick);
  m.tick++;
  const corte = motor.instantanea().materia;
  assert.ok(corte);
  assert.equal(decodificarEnVuelo(corte.enVuelo).find(i => i.nonce === nonce)?.tickOrigen, m.tick - 1);
  const recargado = mundoCon(1);
  Object.assign(recargado, structuredClone(m));
  motor.cargar({ world: recargado, materia: corte }, 1);
  const nuevo = duenoSi(recargado)!;
  const balance = nuevo.balanceBuzones();
  assert.ok(balance);
  assert.equal(balance.edadMaxGarantia, 1);
  assert.ok(balance.pendientes > 0);
  cuadran(balance, recargado.tick);
  assert.deepEqual(comprobarInvariantes(recargado, { ids: IDS_BUZONES }), []);
  recargado.tick += 2;
  try {
    const vencidas = comprobarInvariantes(recargado, { ids: IDS_BUZONES });
    assert.deepEqual(vencidas.map(v => v.id).sort(), [...IDS_BUZONES].sort());
    assert.ok(vencidas.every(v => v.gravedad === 'dura' && v.observado === 3));
  } finally { recargado.tick -= 2; }
  nuevo.fase(1);
  nuevo.aplicar('B');
  const saldado = nuevo.balanceBuzones()!;
  assert.ok(saldado.depositados > 0);
  assert.equal(saldado.pendientes, 0);
  cuadran(saldado, recargado.tick);
  const { hallado, esperado } = nuevo.balanceMateria();
  assert.deepEqual(hallado, esperado);
});

test('el reenvío cruzado conserva la edad y acredita ambas entregas en el balance compartido', async t => {
  const m = mundoCon(2), motor = crearMotor(m, { ...unSoloDueno(SEMILLA), hilos: 2 });
  t.after(() => motor.cerrar());
  motor.paso([]);
  const d = duenoSi(m)!, tickOrigen = m.tick, antes = d.balanceBuzones()!;
  d.fase(4);
  // El suelo es de 0. La primera entrega, en A del dueño 1, debe abrir otra en B del dueño 0.
  const nonce = enviarDeposito(m, 1);
  assert.equal(d.pendientes().find(i => i.nonce === nonce)?.tickOrigen, tickOrigen);
  motor.paso([]);
  const trasReenvio = d.balanceBuzones()!;
  assert.ok(trasReenvio.reenviados > antes.reenviados);
  assert.ok(trasReenvio.enviados >= antes.enviados + 2);
  assert.equal(d.pendientes().find(i => i.nonce === nonce)?.tickOrigen, tickOrigen);
  cuadran(trasReenvio, m.tick);
  motor.paso([]);
  const trasDeposito = d.balanceBuzones()!;
  assert.ok(trasDeposito.depositados > trasReenvio.depositados);
  assert.ok(d.pendientes().every(i => i.nonce !== nonce));
  cuadran(trasDeposito, m.tick);
  const { hallado, esperado } = d.balanceMateria();
  assert.deepEqual(hallado, esperado);
});

test('V23 cuenta la presa abatida una vez aunque se recoja carne después', async t => {
  const m = mundoCon(1), motor = crearMotor(m, unSoloDueno(SEMILLA));
  t.after(() => motor.cerrar());
  motor.paso([]);
  const cazador = m.people[0]!, presa = m.animals.find(a => tileAt(m, a)?.terrain !== 'water')!;
  const tesela = tileAt(m, presa)!;
  const cazas = m.animalDynamics.humanHunts, carne = m.totals[TOTAL_CAZA_KG] ?? 0;
  harvestAt(m, presa, cazador.id, undefined, presa.id);
  assert.equal(m.animalDynamics.humanHunts, cazas + 1);
  assert.equal(m.totals.hunts, m.animalDynamics.humanHunts);
  assert.equal(m.totals[TOTAL_CAZA_KG] ?? 0, carne);
  const d = duenoSi(m)!;
  d.publicarFilas();
  d.publicarFrente();
  Object.assign(cazador, { action: 'hunt', x: tesela.x, y: tesela.y, huntingPreyId: presa.id });
  performWork(m, cazador, tesela);
  assert.ok(m.totals[TOTAL_CAZA_KG] > carne);
  assert.equal(m.totals.hunts, cazas + 1);
  assert.equal(m.totals.hunts, m.animalDynamics.humanHunts);
});
