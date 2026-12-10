import assert from 'node:assert/strict';
import test from 'node:test';
import { Store } from '../../src/server/store.js';
import { materializeAnimals, syncFauna } from '../../src/world/animals.js';
import { bindWorldContext, createWorld } from '../../src/world/index.js';
import { activate, archivarChunk, evictColdChunks } from '../../src/world/spatial.js';
import { estadisticasFotograma, worldStatistics } from '../../src/world/statistics.js';
import { generateChunk } from '../../src/world/terrain.js';

test('V35 P6 conserva el total al archivar, guardar y despertar fauna', t => {
  const store = new Store(':memory:');
  t.after(() => store.close());
  const world = createWorld(42);
  bindWorldContext(world, store.context);
  const inicial = worldStatistics(world);
  const activos = world.animals.length;
  assert.equal(inicial.faunaArchivada, 0);
  assert.equal(inicial.faunaTotal, activos);

  const chunk = generateChunk(world.seed, 100, 100);
  for (const tile of chunk.tiles) if (tile.fauna !== undefined) tile.fauna = 0;
  const claro = chunk.tiles.find(tile => tile.terrain === 'meadow' || tile.terrain === 'soil')!;
  claro.species = 'deer';
  claro.fauna = 2;
  chunk.animals = materializeAnimals(world.seed, chunk.tiles, world.tick);
  assert.equal(chunk.animals.length, 2);
  archivarChunk(world, chunk);

  const enCola = estadisticasFotograma(world, null).stats;
  assert.equal(enCola.faunaArchivada, 2);
  assert.equal(enCola.faunaTotal, activos + 2);
  assert.deepEqual(enCola.wildlife, inicial.wildlife);
  store.save(world);
  const guardado = store.load()!.world;
  assert.equal(guardado.retiredChunks.length, 0);
  assert.deepEqual(worldStatistics(guardado).wildlife, inicial.wildlife);
  assert.equal(worldStatistics(guardado).faunaArchivada, 2);
  assert.equal(worldStatistics(guardado).faunaTotal, activos + 2);

  const paginasIniciales = Object.keys(guardado.chunks).length;
  activate(guardado, claro.x, claro.y);
  const despierto = estadisticasFotograma(guardado, null).stats;
  assert.equal(despierto.faunaArchivada, 0);
  assert.equal(despierto.faunaTotal, activos + 2);
  assert.equal(despierto.wildlife.deer, (inicial.wildlife.deer ?? 0) + 2);

  guardado.tick++;
  for (const persona of guardado.people) persona.demography.age = guardado.tick - persona.bornAt;
  guardado.animals = guardado.animals.filter(animal => animal.id !== chunk.animals![0]!.id);
  syncFauna(guardado.tiles, guardado.animals);
  assert.deepEqual(evictColdChunks(guardado, { maxActiveChunks: paginasIniciales }), [chunk.key]);
  assert.equal(estadisticasFotograma(guardado, null).stats.faunaArchivada, 1);
  store.save(guardado);

  assert.equal(worldStatistics(store.load()!.world).faunaTotal, activos + 1);
  assert.equal(store.context.censoFaunaArchivada!(0).porChunk.get(chunk.key), 2);
});
