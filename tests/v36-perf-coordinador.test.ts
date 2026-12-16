/**
 * V36: la carga fija del coordinador descarga páginas sin subir el máximo efectivo, y el corte
 * transferible concurrente conserva el checkpoint y los residentes del mismo tick.
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import { escalon } from '../src/shared/interruptores.js';
import { digestoCanonico } from '../src/world/digesto.js';
import { createWorld } from '../src/world/mundo/crear.js';
import { materializarCorteTransferido } from '../src/world/motor/corte-transferido.js';
import { crearMotor } from '../src/world/motor/coordinador.js';
import { unSoloDueno } from '../src/world/motor/contratos.js';
import { limiteTrasladosCarga, repartirPonderado } from '../src/world/motor/rebalanceo.js';
import { parseParams } from '../src/world/params.js';
import { worldContext } from '../src/world/spatial.js';

test('la carga fija descarga páginas del coordinador sin aumentar el máximo efectivo', () => {
  const hilos = 4, paginas = 40;
  const dueno = Int16Array.from({ length: paginas }, (_, pagina) => Math.floor(pagina / 10));
  const medida = {
    px: Int32Array.from({ length: paginas }, (_, pagina) => pagina),
    py: new Int32Array(paginas),
    pesos: new Float64Array(paginas).fill(1),
    dueno,
    hiloMs: new Float64Array(hilos).fill(10),
  };
  assert.equal(repartirPonderado(medida, hilos), dueno);
  for (const cargaFijaCoordinador of [4, 20]) {
    const nuevo = repartirPonderado({ ...medida, cargaFijaCoordinador }, hilos);
    const cargas = [cargaFijaCoordinador, 0, 0, 0];
    let movidas = 0;
    for (let i = 0; i < paginas; i++) {
      cargas[nuevo[i]!]!++;
      if (nuevo[i] !== dueno[i]) movidas++;
    }
    assert.ok(cargas[0]! < 10 + cargaFijaCoordinador);
    assert.ok(Math.max(...cargas) < 10 + cargaFijaCoordinador);
    assert.ok(cargas[0]! > cargaFijaCoordinador);
    assert.ok(movidas <= limiteTrasladosCarga(paginas, hilos));
  }
});

test('el corte transferible concurrente conserva el checkpoint y los residentes del mismo tick', async t => {
  const semilla = 51926, epoca = 7;
  const mundo = createWorld(semilla, parseParams({ v23: escalon('rebalanceo'), motor: { hilos: 4 } }));
  const motor = crearMotor(mundo, {
    ...unSoloDueno(semilla), hilos: 4, instantaneaTransferible: true,
    faunaCorteDirecta: true, teselasCorteDirectas: true, personasCorteDirectas: true,
  });
  t.after(() => motor.cerrar());
  motor.cargar({ world: mundo, materia: null }, epoca);
  for (let i = 0; i < 5; i++) motor.paso([]);

  const captura = motor.capturarCorteTransferido?.();
  assert.ok(captura?.corte.materia);
  const copia = structuredClone(captura.corte, { transfer: captura.transferibles });
  const transferida = materializarCorteTransferido(copia, worldContext(mundo)).instantanea;
  const reunida = motor.instantanea();
  assert.equal(transferida.world.tick, reunida.world.tick);
  assert.equal(transferida.world.eventCounter, reunida.world.eventCounter);
  // El corte binario omite campos opcionales con valor undefined. El digesto conserva el orden de las filas.
  const residentes = ({ world: { people, animals } }: typeof reunida) => digestoCanonico({ ...mundo, people, animals });
  assert.equal(residentes(transferida), residentes(reunida));
  assert.deepEqual(transferida.world.people.map(p => p.uid), reunida.world.people.map(p => p.uid));
  assert.deepEqual(transferida.world.animals.map(a => a.uid), reunida.world.animals.map(a => a.uid));
  assert.deepEqual(transferida.materia, reunida.materia);
  assert.equal(motor.paso([]).tick, reunida.world.tick + 1);
});
