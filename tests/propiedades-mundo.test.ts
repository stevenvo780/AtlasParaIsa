/** Propiedades del mundo a un hilo y sin GPU: las invariantes aguantan cada paso y la ida y vuelta del guardado, y la semilla repite el digesto. */
import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { Store } from '../src/server/store.js';
import { createWorld, stepWorld, closePolicyGpuBatchers } from '../src/world/index.js';
import { closeEcosystemWorkers } from '../src/world/ecosystem.js';
import { parseParams } from '../src/world/params.js';
import { comprobarInvariantes, crearComprobador } from '../src/world/invariantes.js';
import { digestoCanonico } from '../src/world/digesto.js';
import { propiedad } from './lib/propiedades.js';

after(async () => { await Promise.all([closePolicyGpuBatchers(), closeEcosystemWorkers()]); });

propiedad('mundos pequeños aleatorios preservan las invariantes en cada paso, T=1 sin GPU',
  { casos: 4, semilla: 230024, repeticiones: 3 },
  (azar, semilla) => ({ semilla, ticks: azar.entero(200, 260),
    params: parseParams({ motor: { hilos: 1, gpu: [] },
      agua: { cuencas: azar.elegir([0.6, 0.8, 1]) },
      social: { radioConvivencia: azar.entero(0, 4) },
      genes: { varianzaFundadores: azar.elegir([0.2, 0.5, 0.8]) } }) }),
  ({ semilla, ticks, params }) => {
    const mundo = createWorld(semilla, params), comprobar = crearComprobador();
    assert.deepEqual(comprobar(mundo), []);
    for (let tick = 1; tick <= ticks; tick++) {
      stepWorld(mundo);
      assert.deepEqual(comprobar(mundo), [], `semilla=${semilla}, tick=${tick}`);
    }
  });

propiedad('guardar y cargar devuelve el mismo mundo y sigue cumpliendo las invariantes',
  { casos: 3, semilla: 230025, repeticiones: 1 },
  (azar, semilla) => ({ semilla, ticks: azar.entero(60, 150), params: parseParams({ motor: { hilos: 1, gpu: [] }, agua: { cuencas: azar.elegir([0.6, 1]) } }) }),
  ({ semilla, ticks, params }) => {
    mkdirSync('/tmp/atlas-v23-0c', { recursive: true });
    const directorio = mkdtempSync('/tmp/atlas-v23-0c/propiedad-'), store = new Store(join(directorio, 'world.sqlite'));
    try {
      const mundo = createWorld(semilla, params);
      for (let tick = 1; tick <= ticks; tick++) stepWorld(mundo);
      store.save(mundo);
      const cargado = store.load();
      assert.ok(cargado, 'el guardado debe poder cargarse');
      assert.equal(digestoCanonico(cargado.world), digestoCanonico(mundo));
      assert.deepEqual(comprobarInvariantes(cargado.world), []);
    } finally { store.close(); rmSync(directorio, { recursive: true, force: true }); }
  });

test('misma semilla explícita en T=1 produce el mismo digesto entre dos corridas', () => {
  const correr = () => {
    const mundo = createWorld(19104, parseParams({ motor: { hilos: 1, gpu: [] } }));
    for (let i = 0; i < 240; i++) stepWorld(mundo);
    return digestoCanonico(mundo);
  };
  assert.equal(correr(), correr());
});
