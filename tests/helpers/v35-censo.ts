/** Censo de fauna archivada (V35 P6): el total se conserva al archivar, guardar y despertar, y el escritor WAL lo avanza sin releer los chunks del tick frontera. */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { encodeArchivedChunk } from '../../src/server/snapshot.js';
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

test('V35 P6: el escritor WAL avanza el censo sin volver a leer los chunks antiguos', t => {
  const dir = mkdtempSync(join(tmpdir(), 'carta-v35-censo-')), archivo = join(dir, 'world.sqlite');
  const store = new Store(archivo), escritor = new DatabaseSync(archivo);
  t.after(() => { escritor.close(); store.close(); rmSync(dir, { recursive: true }); });
  const insertar = escritor.prepare('INSERT OR REPLACE INTO chunks VALUES (?,?,?,?)');
  const archivar = (x: number, tick: number, fauna: number) => {
    const chunk = generateChunk(42, x, 0);
    for (const tile of chunk.tiles) tile.fauna = 0;
    const claro = chunk.tiles[0]!;
    claro.terrain = 'meadow';
    claro.fauna = fauna;
    claro.species = 'deer';
    chunk.animals = materializeAnimals(42, chunk.tiles, tick);
    assert.equal(chunk.animals.length, fauna);
    const body = encodeArchivedChunk(chunk);
    insertar.run(chunk.key, tick, body, createHash('sha256').update(body).digest('hex'));
  };
  const version = () => Number(store.db.prepare('PRAGMA data_version').get()!.data_version);
  const censo = store.context.censoFaunaArchivada!, n = 429;
  escritor.exec('BEGIN');
  archivar(500, 0, 2);
  for (let i = 1; i < n; i++) archivar(500 + i, 519, 1);
  escritor.exec('COMMIT');
  assert.deepEqual([censo(519).total, censo(519).porChunk.size], [430, 429]);

  const parse = JSON.parse, vistos: string[] = [];
  t.mock.method(JSON, 'parse', (body: string) => {
    const resultado = parse(body);
    if (resultado?.tileEncoding) vistos.push(resultado.key);
    return resultado;
  });
  const sello = version();
  escritor.exec("INSERT INTO events VALUES ('ajeno',519,'{}')");
  assert.notEqual(version(), sello);
  assert.equal(censo(519).total, 430);
  assert.deepEqual(vistos, [], 'un commit sin chunks decodifica 0 de las 428 filas del tick frontera');
  t.diagnostic('Commit ajeno en events: 0 de 428 filas frontera decodificadas.');

  escritor.exec('BEGIN');
  archivar(929, 519, 2);
  archivar(502, 519, 3);
  escritor.exec('COMMIT');
  assert.equal(censo(519).total, 434);
  assert.deepEqual(vistos.splice(0).sort(), ['502,0', '929,0']);

  escritor.exec('BEGIN');
  archivar(501, 600, 0);
  archivar(930, 601, 3);
  archivar(930, 602, 4);
  escritor.exec('COMMIT');
  const ahora = censo(602);
  assert.deepEqual(vistos.sort(), ['501,0', '930,0']);
  assert.equal(ahora.total, 437);
  assert.equal(ahora.porChunk.get('929,0'), 2);
  assert.equal(ahora.porChunk.get('930,0'), 4);
  assert.equal(ahora.porChunk.has('501,0'), false);
  for (let i = 0; i < 5; i++) {
    vistos.length = 0;
    assert.equal(censo(0).total, 2);
    assert.deepEqual(vistos, ['500,0']);
    assert.equal(censo(602), ahora);
    assert.deepEqual(vistos, ['500,0']);
  }

  // El COMMIT concurrente entre el sello y max(tick) se verá en la lectura siguiente.
  escritor.exec('BEGIN');
  archivar(931, 603, 1);
  escritor.exec('COMMIT');
  const preparar = store.db.prepare.bind(store.db);
  let intercalado = false;
  t.mock.method(store.db, 'prepare', (sql: string) => {
    if (!intercalado && sql.includes('SELECT max(tick)')) {
      intercalado = true;
      archivar(932, 604, 2);
    }
    return preparar(sql);
  });
  assert.equal(censo(604).total, 438);
  assert.ok(intercalado);
  assert.equal(censo(604).total, 440);

  escritor.exec('DELETE FROM chunks WHERE tick > 519');
  assert.equal(censo(604).total, 434);
  escritor.exec("UPDATE chunks SET digest='mal' WHERE key='500,0'");
  assert.equal(censo(0).total, 2);
  assert.throws(() => store.loadChunk('500,0'), /checksum/);
});
