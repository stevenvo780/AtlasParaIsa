/**
 * V35 (producción): `presionDiarios` (app.ts) solo miraba el mundo del coordinador. Con dueños, `technology` se reparte
 * como acumulado: el corte reunido lleva los pendientes técnicos de todos. Cada dueño publica al cerrar el paso cuántos
 * añadió desde la cabecera y `motor.presionDiarios()` compara la suma con el umbral, como la verá el Store.
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import { diariosPidenGuardar } from '../src/server/app.js';
import { escalon } from '../src/shared/interruptores.js';
import { createWorld } from '../src/world/index.js';
import { parseParams } from '../src/world/params.js';
import { crearMotor, inyectarRecibosRemotosParaPrueba } from '../src/world/motor/coordinador.js';
import { unSoloDueno } from '../src/world/motor/contratos.js';
import { agregarRecibosDePrueba } from '../src/world/motor/dueno-worker.js';
import { enableTechnologyJournal, technologyJournalNearCapacity, TECHNOLOGY_JOURNAL_COMMIT_THRESHOLD } from '../src/world/technology-journal.js';

const UMBRAL = TECHNOLOGY_JOURNAL_COMMIT_THRESHOLD;
const CASI_LA_MITAD = Math.ceil(UMBRAL * 0.6); // 45 % del tope de 1e6 = 60 % del umbral del 75 %

async function conMotor(recibos: { remoto: number; coordinador: number }, revisar: (r: { presion: boolean; local: boolean; app: boolean;
  appSinMotor: boolean }) => void) {
  const mundo = createWorld(7, parseParams({ v23: escalon('duenos'), motor: { hilos: 2 } }));
  enableTechnologyJournal(mundo.technology);
  if (recibos.remoto) inyectarRecibosRemotosParaPrueba(1, recibos.remoto);
  const motor = crearMotor(mundo, { ...unSoloDueno(7), hilos: 2, verificar: false });
  try {
    motor.cargar({ world: mundo, materia: null }, 0);
    if (recibos.coordinador) agregarRecibosDePrueba(mundo, recibos.coordinador);
    motor.paso([]);
    revisar({ presion: motor.presionDiarios!(), local: technologyJournalNearCapacity(mundo.technology),
      app: diariosPidenGuardar(mundo, motor), appSinMotor: diariosPidenGuardar(mundo) });
    // Una época nueva no hereda ni la presión ni la inyección de prueba.
    motor.cargar({ world: createWorld(7, parseParams({ v23: escalon('duenos'), motor: { hilos: 2 } })), materia: null }, 1);
    assert.equal(motor.presionDiarios!(), false);
  } finally { await motor.cerrar(); }
}

test('h = 2: un dueño remoto en el umbral técnico pide guardar aunque el coordinador no lo vea', async () => {
  await conMotor({ remoto: UMBRAL, coordinador: 0 }, r => {
    assert.deepEqual(r, { presion: true, local: false, app: true, appSinMotor: false });
  });
});

test('h = 2: dos dueños por debajo del umbral cada uno (45 % + 45 % del tope) suman presión en el corte reunido', async () => {
  assert.ok(CASI_LA_MITAD < UMBRAL && 2 * CASI_LA_MITAD >= UMBRAL);
  await conMotor({ remoto: CASI_LA_MITAD, coordinador: CASI_LA_MITAD }, r => {
    assert.deepEqual(r, { presion: true, local: false, app: true, appSinMotor: false });
  });
});

test('h = 2: un dueño a medias o ninguno con pendientes no pide guardar', async () => {
  for (const recibos of [{ remoto: CASI_LA_MITAD, coordinador: 0 }, { remoto: 0, coordinador: 0 }]) {
    await conMotor(recibos, r => assert.deepEqual(r, { presion: false, local: false, app: false, appSinMotor: false }));
  }
});
