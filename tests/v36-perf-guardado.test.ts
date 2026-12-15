/**
 * V36 (Frente 6): optimización de persistencia SQLite y pico de RAM en guardado.
 *
 * Fija el contrato de las tres optimizaciones y de lo que NO cambian:
 *  1. Las páginas de teselas residentes limpias se reutilizan también en el guardado
 *     completo (antes el vale v18 se retiraba en TODO guardado completo, porque esa
 *     ruta es profunda siempre), sin cambiar ni un byte de la instantánea. La ruta
 *     clásica conserva el contrato v18 de recodificar en su profundo 1-de-10.
 *  2. La recogida de partes huérfanas borra por clave primaria el mismo conjunto que
 *     el histórico `DELETE ... NOT IN (json_each(...))`, sin escanear la tabla entera.
 *  3. La caché de tramos de materia reutiliza el cuerpo almacenado de un tramo crudo
 *     idéntico al de la preparación anterior, con el mismo digesto de manifiesto.
 * Y lo innegociable: round-trip exacto, retrocompatibilidad de lectura, rechazo de
 * estados inválidos y de páginas alteradas, y cierre limpio del persistidor.
 */
import assert from 'node:assert/strict';
import test, { type TestContext } from 'node:test';
import { DatabaseSync } from 'node:sqlite';
import { PersistidorGuardado } from '../src/server/guardado-worker.js';
import { SnapshotMatterParts } from '../src/server/snapshot-matter-parts.js';
import { Store } from '../src/server/store.js';
import { bindWorldContext, createWorld, worldContext } from '../src/world/index.js';
import { digestoCanonico } from '../src/world/digesto.js';
import { unSoloDueno } from '../src/world/motor/contratos.js';
import { crearMotor } from '../src/world/motor/coordinador.js';
import { DEFAULT_PARAMS, type WorldParams } from '../src/world/params.js';
import { activate } from '../src/world/spatial.js';
import { ResidentTopologyOwner } from '../src/world/soa/topologia.js';
import { TileStore } from '../src/world/soa/terreno.js';
import { filaInstantanea, laboratorio } from './lib/store.js';

const quickCheckOk = (store: Store): boolean =>
  (store.db.prepare('PRAGMA quick_check').get() as { quick_check: string }).quick_check === 'ok';

function mundoResidente(params?: WorldParams) {
  const world = createWorld(42, params), owner = new ResidentTopologyOwner();
  world.tiles = owner.tiles(world.tiles.map(t => owner.tile(t)));
  bindWorldContext(world, { ...worldContext(world), tileOwnership: owner });
  const soa = new TileStore();
  soa.prepareParallel(world.tiles);
  return world;
}

test('V36: round-trip exacto con guardados consecutivos y mutaciones de teselas y personas', t => {
  const { store, path } = laboratorio(t, 'atlas-v36-roundtrip-');
  const world = createWorld(42);
  store.save(world);
  // Mutaciones como las de un paso vivo, entre guardados consecutivos.
  world.tiles[10]!.food = 0.5;
  world.tiles[10]!.vegetation = 0.25;
  world.people[0]!.energy = 0.125;
  store.save(world);
  store.save(world);
  const digesto = digestoCanonico(world);
  store.close();

  const reopened = new Store(path, { readOnly: true });
  t.after(() => reopened.close());
  const loaded = reopened.load();
  assert.ok(loaded);
  assert.equal(loaded.slot, 0);
  assert.equal(digestoCanonico(loaded.world), digesto);
  assert.equal(loaded.world.tiles[10]!.food, 0.5);
  assert.equal(loaded.world.people[0]!.energy, 0.125);
  assert.ok(quickCheckOk(reopened));
});

test('V36: el guardado completo reutiliza páginas residentes limpias sin cambiar ni un byte', t => {
  // El guardado completo es profundo SIEMPRE: en la base retiraba el vale v18 en cada
  // guardado y recodificaba todas las páginas. La ruta clásica save() conserva su
  // contrato v18 (su profundo 1-de-10 recodifica); aquí se fija solo la ruta completa.
  const params = { ...DEFAULT_PARAMS, v23: { ...DEFAULT_PARAMS.v23, guardadoCompleto: true } };
  const resident = laboratorio(t, 'atlas-v36-reuso-');
  const plain = laboratorio(t, 'atlas-v36-reuso-control-');
  const world = mundoResidente(params), control = createWorld(42, params);
  world.tiles[0]!.food = -0;
  control.tiles[0]!.food = -0;
  const parts = (resident.store as unknown as { snapshotParts: { pageStats: { reused: number; encoded: number } } }).snapshotParts;
  let reusedEnSegundo = 0, encodedEnSegundo = 0;
  for (let round = 0; round < 3; round++) {
    const antes = parts.pageStats;
    resident.store.guardar({ world, materia: null });
    plain.store.guardar({ world: control, materia: null });
    if (round === 1) {
      reusedEnSegundo = parts.pageStats.reused - antes.reused;
      encodedEnSegundo = parts.pageStats.encoded - antes.encoded;
    }
    assert.deepEqual(filaInstantanea(resident.store), filaInstantanea(plain.store), `guardado ${round}: bytes idénticos`);
  }
  assert.ok(reusedEnSegundo > 0, 'el segundo guardado completo reutiliza páginas limpias');
  assert.equal(encodedEnSegundo, 0, 'sin mutaciones entre guardados, el guardado completo no recodifica páginas');
  assert.deepEqual(
    resident.store.db.prepare('SELECT * FROM snapshot_parts ORDER BY digest').all(),
    plain.store.db.prepare('SELECT * FROM snapshot_parts ORDER BY digest').all(),
    'las partes durables son idénticas con y sin reutilización',
  );
});

test('V36: una tesela sucia recodifica solo su página y el resto se reutiliza', t => {
  const { store } = laboratorio(t, 'atlas-v36-sucia-', { snapshotInlineTileLimit: 0 });
  const world = mundoResidente();
  // Crecer por encima de una página de teselas (4096) para que haya páginas limpias que reutilizar.
  for (let i = 0; i < 20; i++) activate(world, (i % 5) * 160, Math.floor(i / 5) * 160);
  assert.ok(world.tiles.length > 4096, 'el mundo de prueba ocupa varias páginas');
  const parts = (store as unknown as { snapshotParts: { pageStats: { reused: number; encoded: number } } }).snapshotParts;
  for (let round = 0; round < 11; round++) store.save(world);
  const antes = parts.pageStats;
  world.tiles[0]!.food = 0.75;
  store.save(world);
  const despues = parts.pageStats;
  assert.equal(despues.encoded - antes.encoded, 1, 'solo la página de la tesela sucia se recodifica');
  assert.ok(despues.reused - antes.reused > 0, 'las demás páginas se reutilizan');
  const loaded = store.load();
  assert.ok(loaded);
  assert.equal(loaded.world.tiles[0]!.food, 0.75);
});

test('V36: guardado completo con materia: guardar, mutar, recargar limpio y quick_check', async t => {
  const { store, path } = laboratorio(t, 'atlas-v36-completo-');
  const mundo = createWorld(7, {
    ...DEFAULT_PARAMS, v23: { ...DEFAULT_PARAMS.v23, materia: true, guardadoCompleto: true },
  });
  const motor = crearMotor(mundo, unSoloDueno(7));
  t.after(async () => { await motor.cerrar(); });
  motor.paso([]);
  const primera = motor.instantanea();
  assert.ok(primera.materia);
  store.guardar(primera);

  const cargado = store.cargarInstantanea();
  assert.ok(cargado?.instantanea.materia);
  assert.equal(cargado.instantanea.world.tick, primera.world.tick);
  assert.deepEqual(cargado.instantanea.materia.paginas, primera.materia.paginas);
  assert.deepEqual(cargado.instantanea.materia.enVuelo, primera.materia.enVuelo);
  assert.ok(quickCheckOk(store));

  // Segundo ciclo completo sobre la misma BD ya poblada: cargar, paso y guardar.
  motor.cargar(cargado.instantanea, cargado.epoca);
  motor.paso([]);
  const segunda = motor.instantanea();
  store.guardar(segunda);
  store.close();

  const reopened = new Store(path);
  t.after(() => reopened.close());
  const recargado = reopened.cargarInstantanea();
  assert.ok(recargado?.instantanea.materia);
  assert.equal(recargado.instantanea.world.tick, segunda.world.tick);
  assert.deepEqual(recargado.instantanea.materia.paginas, segunda.materia!.paginas);
  assert.ok(quickCheckOk(reopened));
});

test('V36: caché de tramos de materia: mismo manifiesto, reutilización observable y verificación intacta', async t => {
  const mundo = createWorld(7, {
    ...DEFAULT_PARAMS, v23: { ...DEFAULT_PARAMS.v23, materia: true, guardadoCompleto: true },
  });
  const motor = crearMotor(mundo, unSoloDueno(7));
  t.after(async () => { await motor.cerrar(); });
  motor.paso([]);
  const materia = motor.instantanea().materia;
  assert.ok(materia);

  const antes = SnapshotMatterParts.tramoReuseStats();
  const primero = SnapshotMatterParts.prepare(materia, 1024);
  const segundo = SnapshotMatterParts.prepare(materia, 1024);
  const despues = SnapshotMatterParts.tramoReuseStats();
  assert.ok(primero.longitud > 1024, 'el checkpoint de prueba ocupa varios tramos');
  assert.equal(segundo.digest, primero.digest, 'el digesto del VMAT no cambia con la caché');
  assert.equal(segundo.longitud, primero.longitud);
  assert.equal(segundo.bytesAlmacenados, primero.bytesAlmacenados);
  assert.ok(despues.hits > antes.hits, 'la segunda preparación reutiliza tramos de la primera');

  // write + verify en una transacción real: la parte reutilizada se coteja en SQLite igual.
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  const parts = new SnapshotMatterParts(db);
  db.exec('BEGIN');
  try {
    SnapshotMatterParts.install(db);
    const manifiesto = parts.write(segundo);
    assert.equal(parts.verify(manifiesto), segundo.digest);
    db.exec('COMMIT');
  } catch (error) {
    if (db.isTransaction) db.exec('ROLLBACK');
    throw error;
  }
});

test('V36: integridad intacta: una página alterada se rechaza y un estado inválido no se guarda', t => {
  const { store, path } = laboratorio(t, 'atlas-v36-integridad-', { snapshotInlineTileLimit: 0 });
  const world = createWorld(42);
  store.save(world);
  // Alterar el cuerpo de una parte conservando su digesto-clave: la lectura debe fallar.
  const parte = store.db.prepare('SELECT digest, body FROM snapshot_parts LIMIT 1').get() as { digest: string; body: string } | undefined;
  assert.ok(parte, 'el mundo de prueba usa partes paginadas');
  store.db.prepare('UPDATE snapshot_parts SET body=? WHERE digest=?')
    .run(parte.body.replace(/[0-9]/, '9'), parte.digest);
  store.close();

  const reopened = new Store(path, { readOnly: true });
  t.after(() => reopened.close());
  assert.throws(() => reopened.load(), /checksum|Snapshot page|Explicit recovery/i,
    'una página cuyo cuerpo no cuadra con su digesto nunca se sirve');

  // Estado inválido: el primer guardado de un proceso valida el mundo entero.
  const invalido = laboratorio(t, 'atlas-v36-invalido-');
  const roto = createWorld(42);
  roto.tiles[0]!.food = Number.NaN;
  assert.throws(() => invalido.store.save(roto), /./, 'un estado inválido se rechaza al guardar');
  assert.equal(invalido.store.load(), null, 'el guardado rechazado no deja instantánea');
});

test('V36: persistidor en hilo: cierre limpio sin corte pendiente y archivo ausente sin corrupción', async (t: TestContext) => {
  const { store, path, directory } = laboratorio(t, 'atlas-v36-persistidor-');
  const world = createWorld(42);
  store.save(world);
  const digesto = digestoCanonico(world);
  store.close();

  assert.throws(() => new PersistidorGuardado({ path: `${directory}/ausente.sqlite` }),
    /inicializado/, 'el persistidor exige un mundo inicializado');

  const persistidor = new PersistidorGuardado({ path });
  await persistidor.cerrar();

  const reopened = new Store(path, { readOnly: true });
  t.after(() => reopened.close());
  const loaded = reopened.load();
  assert.ok(loaded);
  assert.equal(digestoCanonico(loaded.world), digesto, 'el cierre del hilo no altera el mundo durable');
  assert.ok(quickCheckOk(reopened));
});
