/**
 * V23: la fauna cruza la frontera entre dueños sin exceder el área de la celda de destino, y un alta o una retirada de chunk no deja el cuerpo en quien ya no lo tiene.
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import { escalon } from '../src/shared/interruptores.js';
import { hostOpenWorldParams } from '../src/server/hardware-limits.js';
import { syncFauna, type Animal } from '../src/world/animals.js';
import { AREA_CELDA, huella } from '../src/world/decision/fauna.js';
import { masaDe } from '../src/world/materia/cuerpo.js';
import { ctxMateriaDe } from '../src/world/motor/acceso.js';
import { duenoSi, ORDEN } from '../src/world/motor/contexto.js';
import { unSoloDueno } from '../src/world/motor/contratos.js';
import { crearMotor } from '../src/world/motor/coordinador.js';
import { createWorld } from '../src/world/mundo/crear.js';
import { parseParams } from '../src/world/params.js';
import { chunkKey } from '../src/world/terrain.js';
import { tileLookup } from '../src/world/tile-index.js';

test('la fauna cruza entre dueños sin superar el área de la celda de destino', async () => {
  const semilla = 2321171583;
  const base = hostOpenWorldParams();
  const params = parseParams({ v23: escalon('duenos'), motor: { ...base.motor, hilos: 2, gpu: [] } }, base);
  const mundo = createWorld(semilla, params);
  const motor = crearMotor(mundo, { hilos: 2, gpu: [], decisionGpu: 'siempre', verificar: true, semilla });
  try {
    for (let tick = 0; tick < 120; tick++) motor.paso([]);
    const c = ctxMateriaDe(mundo);
    const { world } = motor.instantanea();
    const ocupacion = new Map<string, number>();
    for (const animal of world.animals) {
      assert.ok(animal.cuerpo);
      const celda = `${animal.x},${animal.y}`;
      const total = (ocupacion.get(celda) ?? 0) + huella(masaDe(c, animal.cuerpo));
      assert.ok(total <= AREA_CELDA * (1 + 1e-9), `${celda} ocupa ${total} m²`);
      ocupacion.set(celda, total);
    }
    const { enviados, recibidos, pendientes } = duenoSi(mundo)!.balanceIntentos();
    assert.equal(enviados, recibidos + pendientes);
    assert.ok(motor.telemetria().migraciones > 0);
  } finally {
    await motor.cerrar();
  }
});

test('al retirarse un chunk junto a la frontera, cada animal residente conserva su tesela', async () => {
  const semilla = 51926;
  const params = parseParams({ v23: escalon('duenos'), motor: { hilos: 2, gpu: [] } });
  const origen = { x: 20, y: 15 }, destino = { x: 20, y: 16 };
  const claveDestino = chunkKey(destino.x, destino.y);
  for (const retirar of [false, true]) {
    const mundo = createWorld(semilla, params);
    const animal = mundo.animals.find(a => a.x === origen.x && a.y === origen.y);
    assert.ok(animal);
    mundo.animals = [animal];
    syncFauna(mundo.tiles, mundo.animals);
    // La banda queda detrás del animal y su halo mantiene ambos chunks. Huir en línea recta cruza al otro dueño.
    const banda = { x: origen.x, y: origen.y - 2 };
    for (const p of mundo.people) {
      Object.assign(p, banda, { action: 'rest', target: banda, decisionAt: 3 });
    }
    const motor = crearMotor(mundo, { ...unSoloDueno(semilla), hilos: 2 });
    try {
      motor.paso([]);
      assert.ok(animal.fauna);
      assert.deepEqual({ x: animal.x, y: animal.y }, origen);
      animal.fauna.avance = 1;
      const d = duenoSi(mundo)!, t = d.terrenoPercibido;
      const paginaOrigen = t.chunkDe(t.celda(origen.x, origen.y));
      const paginaDestino = t.chunkDe(t.celda(destino.x, destino.y));
      assert.equal(t.duenoChunk[paginaOrigen], 0);
      assert.equal(t.duenoChunk[paginaDestino], 1);
      if (retirar) d.ordenar(t.duenoChunk[paginaDestino]!, [ORDEN.ceder, paginaDestino, -1]);
      motor.paso([]);
      const { world } = motor.instantanea();
      assert.equal(world.retiredChunks.some(chunk => chunk.key === claveDestino), retirar);
      assert.equal(Object.hasOwn(world.chunks, claveDestino), !retirar);
      const tesela = tileLookup(world.tiles);
      for (const a of world.animals) {
        assert.ok(tesela(a.x, a.y), `${a.id} quedó en una celda no residente (${a.x}, ${a.y})`);
      }
      const observado = world.animals.find(a => a.id === animal.id);
      assert.ok(observado);
      assert.deepEqual(observado.target, destino);
      assert.deepEqual({ x: observado.x, y: observado.y }, retirar ? origen : destino);
    } finally {
      await motor.cerrar();
    }
  }
});

test('un alta sin fila no deja al dueño anterior actuando sobre un cuerpo cedido', async () => {
  const semilla = 51926;
  const base = hostOpenWorldParams();
  const params = parseParams({ v23: escalon('duenos'), motor: { ...base.motor, hilos: 2, gpu: [] } }, base);
  const mundo = createWorld(semilla, params);
  const saliente = mundo.animals[0];
  assert.ok(saliente);
  mundo.animals = [saliente];
  const motor = crearMotor(mundo, { ...unSoloDueno(semilla), hilos: 2 });
  try {
    motor.paso([]);
    const d = duenoSi(mundo)!;
    assert.ok(d.materia);
    const t = d.terrenoPercibido, origen = chunkKey(saliente.x, saliente.y);
    const chunk = t.chunkDe(t.celda(saliente.x, saliente.y));
    assert.equal(t.duenoChunk[chunk], 0);
    const habitat = tileLookup(mundo.tiles)(saliente.x, saliente.y)?.terrain;
    const tesela = mundo.tiles.find(t => t.terrain === habitat && chunkKey(t.x, t.y) !== origen);
    assert.ok(tesela);
    const entrante: Animal = { ...structuredClone(saliente), id: 'animal-entrante',
      uid: undefined, cuerpo: undefined, fauna: undefined, x: tesela.x, y: tesela.y };

    d.ordenar(0, [ORDEN.ceder, chunk, 1]);
    t.duenoSiguiente[chunk] = 1;
    motor.paso([]);
    t.asignar(chunk, 1);
    t.duenoSiguiente[chunk] = -1;
    assert.ok(!mundo.animals.includes(saliente));
    // Con un alta sin fila, el número de animales vuelve a coincidir con el de filas del tick anterior.
    mundo.animals.push(entrante);
    motor.paso([]);

    const { world } = motor.instantanea();
    const cuerpoCedido = world.animals.find(a => a.id === saliente.id)?.cuerpo;
    assert.ok(cuerpoCedido && entrante.cuerpo);
    assert.ok(d.materia.vivo(cuerpoCedido.digestivo));
    assert.equal(d.materia.propio(cuerpoCedido.digestivo), false);
    assert.ok(d.materia.propio(entrante.cuerpo.digestivo));
  } finally {
    await motor.cerrar();
  }
});
