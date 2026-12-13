import assert from 'node:assert/strict';
import test from 'node:test';
import { diariosPidenGuardar } from '../src/server/app.js';
import { escalon } from '../src/shared/interruptores.js';
import type { TechnologyExecution } from '../src/shared/technology.js';
import { createWorld } from '../src/world/index.js';
import { parseParams } from '../src/world/params.js';
import { crearMotor } from '../src/world/motor/coordinador.js';
import { unSoloDueno } from '../src/world/motor/contratos.js';
import {
  assertTechnologyJournal, markTechnologyJournalCommitted, technologyJournalNearCapacity, TECHNOLOGY_JOURNAL_COMMIT_THRESHOLD,
} from '../src/world/technology-journal.js';

/**
 * V35 (producción): `presionDiarios` (app.ts) solo miraba el mundo del coordinador. Con dueños, `technology` se reparte
 * como acumulado y el diario técnico de un dueño remoto podía llegar a su umbral sin adelantar el guardado.
 * Cada dueño publica ahora su presión al cerrar el paso y `motor.presionDiarios()` la reúne.
 */
function mundoDuenos(conDiarioLleno: boolean) {
  const mundo = createWorld(7, parseParams({ v23: escalon('duenos'), motor: { hilos: 2 } }));
  if (conDiarioLleno) {
    // Recibos mínimos (solo identidad y tick): el umbral real cuesta 750 000 objetos, no su contenido.
    const n = TECHNOLOGY_JOURNAL_COMMIT_THRESHOLD, t = mundo.technology;
    t.journal = { version: 1, startsAfter: 0, committedThrough: 0,
      pending: Array.from({ length: n }, (_, i) => ({ id: `process-${i + 1}`, tick: 0 }) as TechnologyExecution) };
    t.executionCounter = n; t.historyDropped = n; t.history = [];
    assertTechnologyJournal(t, 0);
  }
  return mundo;
}

test('h = 2: un dueño remoto con el diario técnico en su umbral pide guardar aunque el coordinador no lo vea', async () => {
  const mundo = mundoDuenos(true);
  const motor = crearMotor(mundo, { ...unSoloDueno(7), hilos: 2, verificar: false });
  try {
    // La cabecera lleva el diario a cada dueño; el dueño 0 lo confirma y solo el remoto sigue en el umbral.
    motor.cargar({ world: mundo, materia: null }, 0);
    markTechnologyJournalCommitted(mundo.technology);
    motor.paso([]);
    assert.equal(technologyJournalNearCapacity(mundo.technology), false);
    assert.equal(diariosPidenGuardar(mundo), false, 'el mundo del coordinador no ve el diario remoto');
    assert.equal(motor.presionDiarios?.(), true, 'el dueño remoto avisó al cerrar su paso');
    assert.equal(diariosPidenGuardar(mundo, motor), true, 'el servidor adelanta el guardado');
    // Una época nueva desde un guardado ya confirmado no hereda la presión de la anterior.
    motor.cargar({ world: mundoDuenos(false), materia: null }, 1);
    assert.equal(motor.presionDiarios?.(), false);
  } finally { await motor.cerrar(); }
});

test('h = 2: sin diarios en su umbral, ningún dueño pide guardar', async () => {
  const mundo = mundoDuenos(false);
  const motor = crearMotor(mundo, { ...unSoloDueno(7), hilos: 2, verificar: false });
  try {
    motor.cargar({ world: mundo, materia: null }, 0);
    for (let i = 0; i < 3; i++) motor.paso([]);
    assert.equal(motor.presionDiarios?.(), false);
    assert.equal(diariosPidenGuardar(mundo, motor), false);
  } finally { await motor.cerrar(); }
});
