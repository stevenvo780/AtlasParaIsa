/** V25 P0 organismos: el alta cedida se sella y publica en F6, sobrevive al crecimiento, y encender valida materiaGpu. */
import assert from 'node:assert/strict';
import test from 'node:test';
import { paramsDeEncender } from '../scripts/lab/encender.mjs';
import type { Animal } from '../src/world/animals.js';
import { duenoSi } from '../src/world/motor/contexto.js';
import { Clase, REF_NULA, slotDe, unSoloDueno } from '../src/world/motor/contratos.js';
import { crearMotor } from '../src/world/motor/coordinador.js';
import { createWorld } from '../src/world/mundo/crear.js';
import { TablaOrganismosSoA } from '../src/world/soa/organismos.js';

test('el creador sella el alta cedida y el receptor la escribe desde el tick siguiente', () => {
  const coordinador = new TablaOrganismosSoA(true, { reservaFilas: 2048 });
  const creador = TablaOrganismosSoA.conectar(coordinador.compartirTabla(), 1);
  const ref = creador.alta(1, Clase.Animal), slot = slotDe(ref);
  creador.escritura(1).fila(slot);
  creador.ceder(1, ref, 0);

  assert.equal(coordinador.publicar(1).dueno[slot], 0);
  assert.equal(coordinador.recienNacidosCedidos, 1);
  coordinador.escritura(0).fila(slot);
  assert.equal(coordinador.publicar(2).dueno[slot], 0);
  assert.equal(coordinador.recienNacidosCedidos, 1);
});

test('un alta cedida sin sello falla con el diagnóstico de la fila', () => {
  const tabla = new TablaOrganismosSoA(true);
  const ref = tabla.alta(1, Clase.Persona);
  tabla.ceder(1, ref, 0);

  assert.throws(() => tabla.publicar(1), {
    message: /slot=0, escritoPor=-1, esperado=1, actualVivo=0, actualDueno=-1, sigDueno=0, cedidoPor=1, altas=1, capacidad=1\./,
  });
  assert.equal(tabla.recienNacidosCedidos, 0);
  tabla.escritura(1).fila(slotDe(ref));
  assert.equal(tabla.publicar(1).dueno[slotDe(ref)], 0);
  assert.equal(tabla.recienNacidosCedidos, 1);
});

test('el receptor no puede sellar ni ceder el alta durante el mismo F6', () => {
  const creador = new TablaOrganismosSoA(true, { reservaFilas: 2048 });
  const receptor = TablaOrganismosSoA.conectar(creador.compartirTabla(), 1);
  const ref = creador.alta(0, Clase.Persona), slot = slotDe(ref);
  creador.escritura(0).fila(slot);
  creador.ceder(0, ref, 1);

  const error = /El hilo 1 no es dueño de la fila 0/;
  assert.throws(() => receptor.escritura(1).fila(slot), error);
  assert.throws(() => receptor.ceder(1, ref, 0), error);
  assert.equal(creador.publicar(1).dueno[slot], 1);
});

test('los sellos y los cedentes sobreviven al crecimiento compartido después de la fila 1024', () => {
  const coordinador = new TablaOrganismosSoA(true, { reservaFilas: 2048 });
  const dueños = [coordinador, TablaOrganismosSoA.conectar(coordinador.compartirTabla(), 1)];
  const escritura = dueños.map((tabla, hilo) => tabla.escritura(hilo));
  for (let i = 0; i < 1100; i++) {
    const hilo = i % 2, tabla = dueños[hilo]!;
    const ref = tabla.alta(hilo, Clase.Animal), slot = slotDe(ref);
    assert.equal(slot, i);
    escritura[hilo]!.fila(slot);
    if (slot === 0 || slot === 1025 || slot === 1098) tabla.ceder(hilo, ref, 1 - hilo);
  }
  const frente = coordinador.publicar(1);
  assert.equal(frente.alta, 1100);
  assert.deepEqual([frente.dueno[0], frente.dueno[1025], frente.dueno[1098]], [1, 0, 1]);
  assert.equal(coordinador.recienNacidosCedidos, 3);
});

test('el motor de dos dueños publica y cuenta un alta preparada al entrar en F6', async t => {
  const semilla = 99999, hilos = 2;
  const mundo = createWorld(semilla, paramsDeEncender({ regimen: 'defecto', hasta: 'intentos', hilos }));
  const teselas = mundo.tiles, plantilla = mundo.animals[0];
  assert.ok(plantilla);
  const motor = crearMotor(mundo, { ...unSoloDueno(semilla), hilos, verificar: true });
  try {
    motor.paso([]);
    const d = duenoSi(mundo);
    assert.ok(d);
    const terreno = d.terrenoPercibido, tabla = d.organismos.tabla;
    const destino = teselas.find(t => t.terrain !== 'water' && terreno.duenoChunk[terreno.celda(t.x, t.y) >> 8] === 1);
    assert.ok(destino);
    const alta: Animal = { ...structuredClone(plantilla), id: 'animal-alta-v25', uid: undefined,
      x: destino.x, y: destino.y, age: 0 };
    const publicarFilas = d.publicarFilas.bind(d);
    t.mock.method(d, 'publicarFilas', () => {
      d.mundo.animals.push(alta);
      publicarFilas();
    });
    const antes = tabla.recienNacidosCedidos;
    motor.paso([]);
    assert.ok(alta.uid !== undefined);
    const ref = tabla.refPublicada(alta.uid);
    assert.notEqual(ref, REF_NULA);
    assert.equal(tabla.lectura().dueno[slotDe(ref)], 1);
    assert.equal(tabla.recienNacidosCedidos, antes + 1);
  } finally {
    await motor.cerrar();
  }
});

test('encender valida materiaGpu después de aplicar --hasta intentos', () => {
  const { v23, motor } = paramsDeEncender({
    regimen: 'abierto', hasta: 'intentos', params: 'v23.materiaGpu=true', hilos: 2, gpu: [],
  });
  assert.equal(v23.materia, true);
  assert.equal(v23.intentos, true);
  assert.equal(v23.materiaGpu, true);
  assert.equal(v23.duenos, true);
  assert.equal(motor.hilos, 2);
  assert.deepEqual(motor.gpu, []);
});

test('el escalón tiene prioridad sobre los interruptores que enciende y conserva los adicionales', () => {
  const { v23, motor } = paramsDeEncender({
    regimen: 'defecto', hasta: 'intentos', hilos: 2, gpu: [0],
    params: '{"v23":{"materia":false,"rebalanceo":true,"cadenciaMateria":42},"motor":{"hilos":1,"gpu":[1]}}',
  });
  assert.equal(v23.materia, true);
  assert.equal(v23.rebalanceo, true);
  assert.equal(v23.cadenciaMateria, 42);
  assert.equal(v23.materiaGpu, true);
  assert.equal(motor.hilos, 2);
  assert.deepEqual(motor.gpu, [0]);
  assert.throws(() => paramsDeEncender({ regimen: 'defecto', params: 'v23.materiaGpu=true' }), /v23\.materiaGpu exige v23\.materia/);
});
