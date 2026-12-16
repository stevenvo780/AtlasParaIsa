/** La instantánea conserva el cero con signo y los bytes históricos solo omiten params cuando son los de entonces. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Store } from '../src/server/store.js';
import { decodeSnapshot, encodeSnapshot, takeSnapshotParams } from '../src/server/snapshot.js';
import { assertWorld, createWorld, type World } from '../src/world/index.js';
import { digestoCanonico } from '../src/world/digesto.js';
import { DEFAULT_PARAMS, HISTORICAL_PARAMS, paramsOf, parseParams, setParams } from '../src/world/params.js';

function restore(body: string): World {
  const world = decodeSnapshot(body) as World;
  setParams(world, takeSnapshotParams(world));
  return world;
}

for (const configuration of ['recursos.velocidadRegeneracion=-0', 'persistencia.ventanaEventosTicks=-0', 'motor.gpu=[-0]']) {
  test(`snapshot preserves signed zero in ${configuration}`, t => {
    const directory = mkdtempSync(join(tmpdir(), 'atlas-snapshot-numbers-')), path = join(directory, 'world.sqlite');
    t.after(() => rmSync(directory, { recursive: true, force: true }));
    const world = createWorld(51926, parseParams(configuration));
    let committed: string;
    const first = new Store(path);
    try { first.save(world); committed = digestoCanonico(world); }
    finally { first.close(); }
    const reopened = new Store(path);
    try {
      const loaded = reopened.load()!.world;
      assert.deepEqual(paramsOf(loaded), paramsOf(world));
      assert.equal(digestoCanonico(loaded), committed);
    } finally { reopened.close(); }
  });
}

test('snapshot preserves signed zero in tile, person and community values', () => {
  const world = createWorld(51926), person = world.people[0]!;
  world.tiles.find(t => t.x === 0)!.x = -0;
  person.inventory = -0;
  person.communityId = 'community-1'; world.communityCounter = 1;
  world.communities = [{ id: person.communityId, name: 'Synthetic', x: -0, y: person.y,
    color: '#ffffff', members: [person.id], culture: { ...person.culture }, formedAt: 0, cooperation: 0, disputes: 0 }];
  assertWorld(world);
  const restored = restore(encodeSnapshot(world, paramsOf(world)));
  assertWorld(restored);
  assert.equal(digestoCanonico(restored), digestoCanonico(world));
  assert.ok(Object.is(restored.tiles.find(t => t.x === 0)!.x, -0));
  assert.ok(Object.is(restored.people[0]!.inventory, -0));
  assert.ok(Object.is(restored.communities[0]!.x, -0));
});

test('complete save preserves the sign of a community center rounded from below zero', t => {
  const world = createWorld(51926, parseParams('v23.guardadoCompleto=true,persistencia.ventanaEventosTicks=-0'));
  const person = world.people[0]!;
  person.communityId = 'community-1';
  world.communityCounter = 1;
  world.communities = [{ id: person.communityId, name: 'Synthetic', x: person.x, y: Math.round(-0.25),
    color: '#ffffff', members: [person.id], culture: { ...person.culture }, formedAt: 0, cooperation: 0, disputes: 0 }];
  const store = new Store(':memory:');
  t.after(() => store.close());
  const decoded = restore(encodeSnapshot(world, paramsOf(world)));
  assert.ok(Object.is(decoded.communities[0]!.y, -0));
  assert.deepEqual(paramsOf(decoded), paramsOf(world));
  store.guardar({ world, materia: null });
  const loaded = store.cargarGuardadoCompleto()!.instantanea.world;
  assert.ok(Object.is(loaded.communities[0]!.y, -0));
  assert.equal(digestoCanonico(loaded), digestoCanonico(world));
});

test('ordinary compact bytes declare parameters and limits profile; historical bytes stay compatible', () => {
  // Reglas 10, etapa 1: los escritores históricos (reglas < 9) omitían el campo cuando los params eran
  // los suyos por defecto, que son `HISTORICAL_PARAMS`; un mundo viejo con los defaults NUEVOS sí los
  // declara, porque sin campo se leería como histórico.
  for (const params of [HISTORICAL_PARAMS, DEFAULT_PARAMS, parseParams('agua.cuencas=0.9,motor.gpu=[2,0]')]) {
    const world = createWorld(51926, params);
    const tiles = world.tiles.map(t => [t.x,t.y,t.terrain,t.moisture,t.vegetation,t.food,t.biome,t.elevation,
      t.wood,t.stone,t.feature,t.variety,t.growth,t.fertility,t.cultivation,t.traffic,t.drinkingWater,t.species,t.fauna,t.life,t.paved]);
    const expected = { ...world, retiredChunks: [], retiredLegacy: [], tiles, tileEncoding: 'tiles-tuple-v1',
      ...(params === HISTORICAL_PARAMS ? {} : { paramsEncoding: 'params-v1', params }) };
    const { aplicacion, ...numericLimits } = params.limites;
    assert.ok(encodeSnapshot(world, params) === JSON.stringify({ ...expected, paramsEncoding: 'params-v1', params,
      limitsProfile: { version: 2, aplicacion, ...numericLimits } }), 'current bytes declare exact parameters and limits profile');
    assert.equal(digestoCanonico(restore(encodeSnapshot(world, params))), digestoCanonico(world));
    const historical = { ...world, version: 8 };
    const historicalExpected = { ...expected, version: 8,
      ...(params === HISTORICAL_PARAMS ? {} : { params: { ...params, limites: numericLimits } }) };
    assert.ok(encodeSnapshot(historical, params) === JSON.stringify(historicalExpected), 'historical writers preserve ordinary bytes and never emit a new mode without its profile');
  }
});
