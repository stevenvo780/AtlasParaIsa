/**
 * Persistencia del servidor: páginas de instantánea, tramos de materia, archivo
 * tecnológico y directorio del minimapa. La suite recorre bordes, corrupción,
 * límites y recuperación. Cada base SQLite vive bajo `grok-srv-` en el temporal
 * y se cierra y se borra en `finally`, también cuando la prueba falla.
 */
import assert from 'node:assert/strict';
import { Buffer } from 'node:buffer';
import { createHash } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test, { describe } from 'node:test';
import {
  SNAPSHOT_PAGE_TILES, SnapshotParts, assertSnapshotPartsSchema, hasCanonicalSnapshotPartsPrefix,
  readStoredSnapshot, type SnapshotReuseTicket, type WrittenSnapshot,
} from '../src/server/snapshot-parts.js';
import { MAX_SNAPSHOT_MATTER_PART_BYTES, SnapshotMatterParts } from '../src/server/snapshot-matter-parts.js';
import {
  TECHNOLOGY_CHAIN_EMPTY, TECHNOLOGY_EXECUTION_KINDS, TechnologyArchive, canonicalTechnologyExecutionCounts,
  emptyTechnologyExecutionCounts, legacyTechnologyChainStep, technologyChainStep, technologyPruneSeal,
  type TechnologyArchiveHost,
} from '../src/server/technology-archive.js';
import { buildWorldDirectory, encodeChunkMinimapCells, WorldMapCache } from '../src/server/worldmap-service.js';
import type { AnimalView, CommunityView, PersonView, StructureView, Tile } from '../src/shared/types.js';
import type { TechnologyDefinition, TechnologyStats } from '../src/shared/technology-archive.js';
import { TECHNOLOGY_ARCHIVE_LAWS_VERSION } from '../src/shared/technology-archive.js';
import type { TechnologyExecution, TechnologyProgram } from '../src/shared/technology.js';
import { NE } from '../src/shared/naturaleza.js';
import { codificarCheckpoint, codificarEnVuelo, codificarPaginas } from '../src/world/materia/checkpoint.js';
import type { MateriaCheckpoint } from '../src/world/materia/tipos.js';
import { bindWorldContext, createWorld, worldContext, type Person } from '../src/world/index.js';
import { paramsOf, parseParams } from '../src/world/params.js';
import { activate } from '../src/world/spatial.js';
import { ResidentTopologyOwner } from '../src/world/soa/topologia.js';
import { vincularFaunaCorte } from '../src/world/motor/fauna-corte.js';
import { programSignature } from '../src/world/technology.js';

const sha256 = (body: string | Uint8Array): string => createHash('sha256').update(body).digest('hex');
const PAGINA = 4 * 1024 * 1024;

function conBase(run: (db: DatabaseSync, dir: string) => void): void {
  const dir = mkdtempSync(join(tmpdir(), 'grok-srv-'));
  const db = new DatabaseSync(join(dir, 'datos.sqlite'));
  try {
    run(db, dir);
  } finally {
    db.close();
    rmSync(dir, { recursive: true, force: true });
  }
}

function transaccion<T>(db: DatabaseSync, run: () => T): T {
  db.exec('BEGIN');
  try {
    const result = run();
    db.exec('COMMIT');
    return result;
  } catch (error) {
    if (db.isTransaction) db.exec('ROLLBACK');
    throw error;
  }
}

function filas(db: DatabaseSync, tabla: string): number {
  return (db.prepare(`SELECT COUNT(*) AS n FROM ${tabla}`).get() as { n: number }).n;
}

function sello(db: DatabaseSync): SnapshotReuseTicket {
  const data = db.prepare('PRAGMA data_version').get() as { data_version: number };
  const schema = db.prepare('PRAGMA schema_version').get() as { schema_version: number };
  const temp = db.prepare('PRAGMA temp.schema_version').get() as { schema_version: number };
  return {
    dataVersion: data.data_version,
    schemaCookie: schema.schema_version,
    tempSchemaCookie: temp.schema_version,
  };
}

function instalarPiezas(db: DatabaseSync, version = 5): SnapshotParts {
  db.exec(`CREATE TABLE snapshots (
    slot INTEGER PRIMARY KEY,
    body TEXT NOT NULL,
    digest TEXT NOT NULL,
    saved_at INTEGER NOT NULL
  )`);
  db.exec(`PRAGMA user_version = ${version}`);
  SnapshotParts.install(db);
  return new SnapshotParts(db, version);
}

function publicar(db: DatabaseSync, slot: number, escrito: WrittenSnapshot, savedAt = 11): void {
  db.prepare('INSERT INTO snapshots (slot, body, digest, saved_at) VALUES (?,?,?,?)').run(slot, escrito.body, escrito.digest, savedAt);
}

interface MundoLeido {
  tiles: { x: number; y: number; food: number }[];
  people?: { id: string }[];
  animals?: unknown[];
}

function mundoLeido(db: DatabaseSync, slot = 0): MundoLeido {
  const loaded = readStoredSnapshot(db, slot);
  assert.ok(loaded);
  return loaded.value as MundoLeido;
}

function tesela(x: number, y: number, overrides: Partial<Tile> = {}): Tile {
  return { x, y, terrain: 'meadow', moisture: 0.4, vegetation: 0.4, food: 0.2, biome: 'grassland', ...overrides };
}

function materia(tick: number, registro?: Uint8Array): MateriaCheckpoint {
  const cuenta = Array<bigint>(NE + 1).fill(0n);
  return {
    epoca: 7, tick, sustancias: Uint8Array.of(1, 2, 3),
    registro: registro ?? Uint8Array.from({ length: 45 }, (_, i) => tick + i + 40),
    paginas: codificarPaginas(7, [], []), enVuelo: codificarEnVuelo([]),
    inicial: cuenta, fuentes: cuenta, sumideros: cuenta,
  };
}

const sinSustancias = (): never => { throw new Error('La arena está vacía.'); };

function definicion(id = 1, tick = 10, padre?: TechnologyDefinition): TechnologyDefinition {
  const program: TechnologyProgram = {
    inputs: [{ source: 'raw', material: 'stone', mass: 1000 }],
    steps: [{ op: 'form', intensity: id % 4 + 1, shape: id % 2 === 1 ? 'edge' : 'rod' }],
  };
  if (padre) program.inputs = [{ source: 'product', recipeId: padre.id, mass: 1000 }];
  return {
    lawsVersion: TECHNOLOGY_ARCHIVE_LAWS_VERSION, id: `recipe-${id}`, name: `Diseno ${id}`, program,
    signature: programSignature(program), parents: padre ? [padre.id] : [], generation: padre ? padre.generation + 1 : 1,
    inventorId: 'inventor-1', tick, x: 0, y: 0, novelty: id === 1 ? 'both' : 'program',
    capacities: { cutting: 0.2, storage: 0, insulation: 0, cultivation: 0.1, binding: 0, abrasion: 0.2 },
  };
}

function recibo(serial: number, tick = serial): TechnologyExecution {
  return {
    id: `process-${serial}`, kind: 'research', tick, actorId: 'inventor-1', recipeId: null, programSignature: 'fallo',
    inputs: [], outputs: [], residueMass: 0, energy: 0.001, work: 1, success: false, parentRecipeIds: [], catalysts: [],
    benefit: 0, balance: { opening: [], closing: [], externalInputs: [], externalLoss: [] },
  };
}

function estadistica(n: number): TechnologyStats {
  return { uses: n, utility: n / 10, manufactured: n };
}

function archivoDe(db: DatabaseSync, host: TechnologyArchiveHost | null = null): TechnologyArchive {
  const archive = new TechnologyArchive(db, host);
  transaccion(db, () => archive.installSchema());
  return archive;
}

function persona(parcial: Pick<PersonView, 'id' | 'name' | 'role'> & Partial<PersonView>): PersonView {
  return {
    x: 0, y: 0, color: '#444', action: 'rest', reason: '', energy: 1, hunger: 0, fatigue: 0, need: '',
    recentMemory: null, ...parcial,
  };
}

function animal(x: number, y: number, habituation: number, species: AnimalView['species'] = 'deer'): AnimalView {
  return {
    id: `a-${species}-${x}-${y}`, species, x, y, action: 'graze', reason: '', hunger: 0, thirst: 0, energy: 1,
    fatigue: 0, health: 1, generation: 1, parents: [],
    genes: { speed: 0.5, perception: 0.5, metabolism: 0.5, carnivory: 0, waterEfficiency: 0.5, camouflage: 0.5 },
    age: 3, habituation,
  };
}

function estructura(id: string, cells: number, kilnTier: 0 | 1 | 2, condition = 0.5): StructureView {
  return {
    id, x: 1, y: 2, blueprintId: 'bp', name: id, components: ['frame'], condition, water: 0, food: 0, uses: 0,
    builtAt: 1, builderId: null,
    cells: Array.from({ length: cells }, (_, i) => ({ x: i, y: 0 })),
    synergy: { sharedEdges: 0, heated: false, irrigated: false, workshopBonus: 0, kilnTier },
    materialProfile: cells > 2 ? { strength: 0.5, insulation: 0.2, seal: 0.2, tint: '#abc' } : undefined,
  };
}

describe('grok-srv snapshots, materia, archivo y minimapa', { concurrency: false }, () => {
  test('el prefijo canónico y el esquema de páginas rechazan sombras, huecos y topes', () => {
    for (const version of ['v1', 'v2', 'v3', 'v4', 'v5']) {
      const cuerpo = `{"snapshotEncoding":"snapshot-parts-${version}","world":{`;
      assert.equal(hasCanonicalSnapshotPartsPrefix(cuerpo), true);
      assert.equal(hasCanonicalSnapshotPartsPrefix(`${cuerpo}}`), true);
    }
    for (const cuerpo of [
      '',
      ' {"snapshotEncoding":"snapshot-parts-v1","world":{',
      '{"snapshotEncoding":"snapshot-parts-v6","world":{',
      '{"snapshotEncoding":"snapshot-parts-v1","world":',
      '{"snapshotEncoding": "snapshot-parts-v1","world":{',
      '{"world":{},"snapshotEncoding":"snapshot-parts-v1","world":{',
      '{"snapshotEncoding":"snapshot-parts-v1","world":[',
    ]) assert.equal(hasCanonicalSnapshotPartsPrefix(cuerpo), false);

    conBase(db => {
      assert.throws(() => assertSnapshotPartsSchema(db), /schema is incomplete/);
      assert.throws(() => new SnapshotParts(db, 5, undefined, 1), /organism page byte limit/);
      assert.throws(() => new SnapshotParts(db, 5, undefined, 0), /organism page byte limit/);
      assert.throws(() => new SnapshotParts(db, 5, undefined, 2.5), /organism page byte limit/);
      assert.throws(() => new SnapshotParts(db, 5, undefined, PAGINA + 1), /organism page byte limit/);
      const partes = new SnapshotParts(db, 5, undefined, 2);
      assert.throws(() => partes.write({ tiles: [], nativo: false }), /coherent transaction/);
      assert.throws(() => partes.read('{}'), /coherent transaction/);
      assert.throws(() => partes.collect(), /coherent transaction/);
      assert.throws(() => readStoredSnapshot(db, 3), /Invalid snapshot slot/);
      db.exec('CREATE TABLE snapshots (slot INTEGER PRIMARY KEY, body TEXT NOT NULL, digest TEXT NOT NULL, saved_at INTEGER NOT NULL)');
      assert.equal(readStoredSnapshot(db, 1), null);

      SnapshotParts.install(db);
      assertSnapshotPartsSchema(db);
      assert.throws(() => SnapshotParts.install(db), /already exists/);
      db.exec('BEGIN');
      db.exec('CREATE TEMP TABLE snapshot_parts (digest TEXT)');
      assert.throws(() => assertSnapshotPartsSchema(db), /temporary object shadows/);
      db.exec('ROLLBACK');
      assertSnapshotPartsSchema(db);

      db.exec('PRAGMA user_version = 9');
      db.prepare('INSERT INTO snapshots VALUES (0, ?, ?, 1)').run('{}', sha256('{}'));
      assert.throws(() => readStoredSnapshot(db, 0), /schema version/);
      assert.equal(db.isTransaction, false);
    });
  });

  test('las páginas planas se reconstruyen, y un fallo de digesto, clave o cuerpo no borra de más', () => {
    conBase(db => {
      const world = createWorld(42);
      const params = paramsOf(world);
      const partes = instalarPiezas(db);
      const enLinea = partes.prepare(world, params, world.tiles.length);
      assert.equal(typeof enLinea.inline, 'string');
      assert.equal(hasCanonicalSnapshotPartsPrefix(enLinea.inline ?? ''), false);
      const preparado = partes.prepare(world, params, 0);
      assert.equal(preparado.inline, undefined);
      assert.equal(typeof preparado.metadata, 'string');
      assert.equal(preparado.nativo, false);
      assert.equal(world.tiles.length <= SNAPSHOT_PAGE_TILES, true);

      let avances = 0;
      const conAviso = new SnapshotParts(db, 5, () => { avances += 1; });
      db.exec('BEGIN');
      assert.throws(() => conAviso.write({ tiles: world.tiles, nativo: false }), /metadata missing/);
      const escrito = conAviso.write(preparado);
      assert.equal(hasCanonicalSnapshotPartsPrefix(escrito.body), true);
      assert.equal(escrito.digest, sha256(escrito.body));
      assert.equal(escrito.pages.length, 1);
      assert.equal(avances, 1);
      assert.deepEqual(conAviso.pageStats, { reused: 0, encoded: 1 });
      publicar(db, 0, escrito, 17);
      conAviso.assertWritten(escrito);
      conAviso.verify(escrito.body);
      conAviso.collect();
      db.exec('COMMIT');
      conAviso.confirmPendingPages();

      const loaded = readStoredSnapshot(db, 0);
      assert.ok(loaded);
      assert.equal(loaded.bodyDigest, escrito.digest);
      assert.equal(loaded.savedAt, 17);
      assert.equal(loaded.bodyBytes, Buffer.byteLength(escrito.body));
      assert.equal(loaded.snapshotBytes, escrito.bytes);
      assert.ok(loaded.snapshotBytes > loaded.bodyBytes);
      const valor = loaded.value as MundoLeido;
      assert.equal(valor.tiles.length, world.tiles.length);
      assert.equal(valor.tiles[0]?.x, world.tiles[0]?.x);
      assert.equal(valor.tiles[0]?.y, world.tiles[0]?.y);
      assert.equal(valor.tiles[0]?.food, world.tiles[0]?.food);
      assert.equal(valor.tiles.at(-1)?.x, world.tiles.at(-1)?.x);
      assert.deepEqual(valor.people?.map(person => person.id), world.people.map(person => person.id));
      assert.equal(readStoredSnapshot(db, 2), null);

      const ticket = sello(db);
      db.exec('BEGIN');
      const segunda = conAviso.write(preparado, ticket);
      assert.equal(segunda.body, escrito.body);
      assert.equal(conAviso.pageStats.reused, 0);
      assert.equal(conAviso.pageStats.encoded, 2);
      db.exec('ROLLBACK');
      conAviso.discardPendingPages();

      db.exec('BEGIN');
      db.exec('CREATE TEMP TABLE snapshot_parts (digest TEXT)');
      assert.throws(() => conAviso.write(preparado), /temporary object shadows/);
      db.exec('ROLLBACK');
      assert.equal(filas(db, 'snapshot_parts'), 1);

      db.exec('BEGIN');
      const duplicada = escrito.body.replace('"world":', '"tiles":null,"world":');
      assert.throws(() => conAviso.verify(duplicada), /duplicate metadata key/);
      db.prepare('UPDATE snapshot_parts SET body=? WHERE digest=?').run('[]', escrito.pages[0]);
      assert.throws(() => conAviso.write(preparado), /existing page disagrees/);
      db.exec('ROLLBACK');
      db.exec('BEGIN');
      conAviso.verify(escrito.body);
      conAviso.verifyRetained();
      db.prepare('DELETE FROM snapshot_parts').run();
      assert.throws(() => conAviso.assertWritten(escrito), /Snapshot page missing or checksum mismatch/);
      assert.throws(() => conAviso.verify(escrito.body), /Snapshot page missing or checksum mismatch/);
      db.exec('ROLLBACK');

      const huerfano = 'ab'.repeat(32);
      db.exec('BEGIN');
      db.prepare('INSERT INTO snapshot_parts (digest, body) VALUES (?, ?)').run(huerfano, '[]');
      conAviso.collect(ticket);
      assert.equal(filas(db, 'snapshot_parts'), 1);
      assert.equal((db.prepare('SELECT digest FROM snapshot_parts').get() as { digest: string }).digest, escrito.pages[0]);
      db.exec('COMMIT');

      db.exec('BEGIN');
      db.prepare('INSERT INTO snapshot_parts (digest, body) VALUES (?, ?)').run(huerfano, '[]');
      const vigente = db.prepare('SELECT body FROM snapshots WHERE slot=0').get() as { body: string };
      db.prepare('UPDATE snapshots SET body=? WHERE slot=0').run(`${vigente.body.slice(0, 24)}X${vigente.body.slice(25)}`);
      conAviso.collect(ticket);
      assert.equal(filas(db, 'snapshot_parts'), 1);
      db.exec('ROLLBACK');

      db.exec('BEGIN');
      db.prepare('INSERT INTO snapshot_parts (digest, body) VALUES (?, ?)').run(huerfano, '[]');
      const sana = db.prepare('SELECT body FROM snapshots WHERE slot=0').get() as { body: string };
      const rota = `${sana.body.slice(0, 24)}X${sana.body.slice(25)}`;
      db.prepare('UPDATE snapshots SET body=? WHERE slot=0').run(rota);
      conAviso.collect();
      assert.equal(filas(db, 'snapshot_parts'), 2);
      db.exec('ROLLBACK');

      db.exec('BEGIN');
      db.prepare('INSERT INTO snapshot_parts (digest, body) VALUES (?, ?)').run(huerfano, '[]');
      conAviso.collect();
      assert.equal(filas(db, 'snapshot_parts'), 1);
      db.prepare('UPDATE snapshots SET digest=? WHERE slot=0').run('0'.repeat(64));
      assert.throws(() => conAviso.verifyRetained(), /Retained snapshot checksum mismatch/);
      db.exec('ROLLBACK');
      assert.equal(mundoLeido(db).tiles.length, world.tiles.length);

      db.exec('BEGIN');
      const cuerpo = '{';
      db.prepare('UPDATE snapshots SET body=?, digest=? WHERE slot=0').run(cuerpo, sha256(cuerpo));
      db.prepare('INSERT INTO snapshot_parts (digest, body) VALUES (?, ?)').run(huerfano, '[]');
      conAviso.collect();
      assert.equal(filas(db, 'snapshot_parts'), 2);
      db.exec('ROLLBACK');
      assert.equal(filas(db, 'snapshot_parts'), 1);
    });
  });

  test('dos páginas conservan el corte de 4096 y un valle ajeno no reutiliza teselas planas', () => {
    conBase(db => {
      const world = createWorld(42);
      for (let cx = 10; cx < 21; cx += 1) activate(world, cx * 16, 0);
      assert.ok(world.tiles.length > SNAPSHOT_PAGE_TILES);
      const partes = instalarPiezas(db);
      const preparado = partes.prepare(world, paramsOf(world), 0);
      db.exec('BEGIN');
      const escrito = partes.write(preparado);
      const manifiesto = JSON.parse(escrito.body) as { tiles: { count: number; pages: { index: number; count: number; digest: string; bytes: number }[] } };
      assert.equal(manifiesto.tiles.count, world.tiles.length);
      assert.equal(manifiesto.tiles.pages.length, Math.ceil(world.tiles.length / SNAPSHOT_PAGE_TILES));
      assert.equal(manifiesto.tiles.pages[0]?.count, SNAPSHOT_PAGE_TILES);
      assert.equal(manifiesto.tiles.pages[0]?.index, 0);
      assert.equal(manifiesto.tiles.pages.at(-1)?.count, world.tiles.length - SNAPSHOT_PAGE_TILES);
      let vistas = 0;
      for (const page of manifiesto.tiles.pages) {
        const row = db.prepare('SELECT body FROM snapshot_parts WHERE digest=?').get(page.digest) as { body: string };
        assert.equal(sha256(row.body), page.digest);
        assert.equal(Buffer.byteLength(row.body), page.bytes);
        vistas += (JSON.parse(row.body) as unknown[]).length;
      }
      assert.equal(vistas, world.tiles.length);
      publicar(db, 0, escrito);
      partes.collect();
      db.exec('COMMIT');
      partes.confirmPendingPages();
      const valor = mundoLeido(db);
      assert.equal(valor.tiles.length, world.tiles.length);
      assert.equal(valor.tiles[SNAPSHOT_PAGE_TILES]?.x, world.tiles[SNAPSHOT_PAGE_TILES]?.x);
      assert.equal(valor.tiles.at(-1)?.y, world.tiles.at(-1)?.y);

      const ticket = sello(db);
      db.exec('BEGIN');
      db.prepare('DELETE FROM snapshot_parts WHERE digest=?').run(escrito.pages[1]);
      assert.throws(() => readStoredSnapshot(db, 0), /Snapshot page missing or checksum mismatch/);
      assert.equal(db.isTransaction, true);
      const reescrita = partes.write(partes.prepare(world, paramsOf(world), 0), ticket);
      assert.equal(reescrita.pages[1], escrito.pages[1]);
      assert.equal(filas(db, 'snapshot_parts'), escrito.pages.length);
      db.exec('ROLLBACK');
      assert.equal(filas(db, 'snapshot_parts'), escrito.pages.length);
    });
  });

  test('el vale reutiliza teselas residentes y se rinde ante sello, hueco, revisión o identidad ajena', () => {
    conBase(db => {
      const world = createWorld(3);
      const owner = new ResidentTopologyOwner();
      world.tiles = owner.tiles(world.tiles.map(tile => owner.tile(tile)));
      bindWorldContext(world, { ...worldContext(world), tileOwnership: owner });
      const partes = instalarPiezas(db);
      const params = paramsOf(world);
      const preparado = (): ReturnType<SnapshotParts['prepare']> => partes.prepare(world, params, 0);
      const paginas = Math.ceil(world.tiles.length / SNAPSHOT_PAGE_TILES);
      assert.equal(paginas, 1);
      db.exec('BEGIN');
      const primero = partes.write(preparado());
      publicar(db, 0, primero);
      partes.collect();
      db.exec('COMMIT');
      partes.confirmPendingPages();
      assert.deepEqual(partes.pageStats, { reused: 0, encoded: paginas });
      const ticket = sello(db);

      db.exec('BEGIN');
      const limpio = partes.write(preparado(), ticket);
      assert.equal(limpio.body, primero.body);
      assert.equal(partes.pageStats.reused, paginas);
      assert.equal(partes.pageStats.encoded, paginas);
      db.exec('ROLLBACK');
      partes.discardPendingPages();

      db.exec('BEGIN');
      const viejo = partes.write(preparado(), { ...ticket, dataVersion: ticket.dataVersion + 9 });
      assert.equal(viejo.body, primero.body);
      assert.equal(partes.pageStats.encoded, paginas * 2);
      db.exec('ROLLBACK');
      partes.discardPendingPages();

      db.exec('BEGIN');
      db.prepare('DELETE FROM snapshot_parts').run();
      const repuesta = partes.write(preparado(), ticket);
      assert.equal(repuesta.body, primero.body);
      assert.equal(filas(db, 'snapshot_parts'), primero.pages.length);
      assert.equal(partes.pageStats.encoded, paginas * 3);
      db.exec('ROLLBACK');
      partes.discardPendingPages();
      assert.equal(filas(db, 'snapshot_parts'), primero.pages.length);

      partes.invalidatePageCache();
      db.exec('BEGIN');
      assert.equal(partes.write(preparado(), ticket).body, primero.body);
      assert.equal(partes.pageStats.encoded, paginas * 4);
      partes.collect();
      db.exec('COMMIT');
      partes.confirmPendingPages();

      const comida = world.tiles[0]?.food ?? 0;
      world.tiles[0]!.food = comida === 0.25 ? 0.5 : comida + 0.125;
      db.exec('BEGIN');
      const sucia = partes.write(preparado(), sello(db));
      assert.notEqual(sucia.digest, primero.digest);
      assert.equal(partes.pageStats.reused, paginas);
      db.prepare('UPDATE snapshots SET body=?, digest=?, saved_at=? WHERE slot=0').run(sucia.body, sucia.digest, 18);
      partes.collect();
      db.exec('COMMIT');
      partes.confirmPendingPages();
      assert.equal(mundoLeido(db).tiles[0]?.food, world.tiles[0]?.food);

      const previa = sucia.body;
      world.tiles[0] = { ...world.tiles[0]! };
      db.exec('BEGIN');
      const ajena = partes.write(preparado(), sello(db));
      assert.equal(ajena.body, previa);
      assert.equal(partes.pageStats.encoded, paginas * 6);
      db.exec('ROLLBACK');
      partes.discardPendingPages();
    });
  });

  test('el guardado completo pagina organismos, y un corte roto se deshace sin dejar páginas', () => {
    conBase(db => {
      const params = parseParams('v23.guardadoCompleto=true');
      const world = createWorld(4, params);
      const partes = instalarPiezas(db);
      vincularFaunaCorte(world.animals, [{ desde: 0, bloques: [{ filas: 1, cuerpo: Uint8Array.of(0xff) }] }]);
      const preparado = partes.prepare(world, params, 0);
      assert.equal(preparado.nativo, true);
      db.exec('BEGIN');
      const escrito = partes.write(preparado);
      assert.equal(escrito.body.startsWith('{"snapshotEncoding":"snapshot-parts-v2","world":{'), true);
      assert.ok(partes.faunaCorteStats.rejected >= 1);
      assert.equal(partes.faunaCorteStats.accepted, 0);
      publicar(db, 0, escrito, 4);
      partes.collect();
      db.exec('COMMIT');
      const valor = mundoLeido(db);
      assert.equal(valor.tiles.length, world.tiles.length);
      assert.deepEqual(valor.people?.map(person => person.id), world.people.map(person => person.id));
      assert.equal(valor.animals?.length, world.animals.length);

      const estrechas = new SnapshotParts(db, 5, undefined, 2);
      db.exec('BEGIN');
      const menuda = estrechas.write(estrechas.prepare(world, params, 0));
      const organismos = JSON.parse(menuda.body) as { people: { count: number; pages: unknown[] }; animals: { count: number } };
      assert.equal(organismos.people.count, world.people.length);
      assert.equal(organismos.people.pages.length, world.people.length);
      assert.equal(organismos.animals.count, world.animals.length);
      db.exec('ROLLBACK');

      const empaquetadas = new SnapshotParts(db, 5, undefined, PAGINA, true, false, false);
      db.exec('BEGIN');
      const v3 = empaquetadas.write(empaquetadas.prepare(world, params, 0));
      assert.equal(v3.body.startsWith('{"snapshotEncoding":"snapshot-parts-v3","world":{'), true);
      empaquetadas.verify(v3.body);
      db.exec('ROLLBACK');

      const comprimidas = new SnapshotParts(db, 5, undefined, PAGINA, false, true, false);
      db.exec('BEGIN');
      const v4 = comprimidas.write(comprimidas.prepare(world, params, 0));
      assert.equal(v4.body.startsWith('{"snapshotEncoding":"snapshot-parts-v4","world":{'), true);
      comprimidas.verify(v4.body);
      db.exec('ROLLBACK');

      const sueltas = new SnapshotParts(db, 5, undefined, PAGINA, false, false, true);
      db.exec('BEGIN');
      const v5 = sueltas.write(sueltas.prepare(world, params, 0));
      assert.equal(v5.body.startsWith('{"snapshotEncoding":"snapshot-parts-v5","world":{'), true);
      assert.ok(Array.isArray(sueltas.leerPaginasPoliticaDurables(v5.body)));
      assert.equal(new SnapshotParts(db, 4).leerPaginasPoliticaDurables(v5.body), undefined);
      sueltas.verify(v5.body);
      assert.throws(() => new SnapshotParts(db, 4).read(v5.body), /encoding requires schema 5/);
      db.exec('ROLLBACK');

      db.exec('BEGIN');
      const teselasRotas = partes.prepare(world, params, 0, undefined, {
        tramos: [{ desde: -1, filas: ['[0]'] }],
        modificadas: new Set<Tile>(),
      });
      assert.throws(() => partes.write(teselasRotas), /verified tile range/);
      assert.equal(filas(db, 'snapshot_parts'), escrito.pages.length);
      const comida = world.tiles[0]?.food ?? 0;
      world.tiles[0]!.food = comida + 0.01;
      const personasRotas = new SnapshotParts(db, 5, undefined, PAGINA, true).prepare(world, params, 0, undefined, undefined, {
        tramos: [{ desde: 0, filas: [] }],
        modificadas: new Set<Person>(),
      });
      const antes = filas(db, 'snapshot_parts');
      assert.throws(() => new SnapshotParts(db, 5, undefined, PAGINA, true).write(personasRotas), /verified people range/);
      assert.ok(filas(db, 'snapshot_parts') > antes);
      db.exec('ROLLBACK');
      world.tiles[0]!.food = comida;
      assert.equal(filas(db, 'snapshot_parts'), escrito.pages.length);

      db.exec('BEGIN');
      const faunaRota = partes.prepare(world, params, 0, undefined, undefined, undefined);
      faunaRota.faunaVerificada = [{ desde: world.animals.length, filas: ['{}'] }];
      assert.throws(() => partes.write(faunaRota), /verified fauna range/);
      db.exec('ROLLBACK');
      assert.equal(mundoLeido(db).animals?.length, world.animals.length);
    });
  });

  test('los tramos de materia reutilizan caché, rechazan corrupción y no dejan partes huérfanas', () => {
    assert.equal(MAX_SNAPSHOT_MATTER_PART_BYTES, PAGINA);
    SnapshotMatterParts.clearTramoCache();
    const bueno = materia(4);
    const antes = SnapshotMatterParts.tramoReuseStats();
    const primero = SnapshotMatterParts.prepare(bueno, 1024);
    const trasUno = SnapshotMatterParts.tramoReuseStats();
    assert.ok(trasUno.misses > antes.misses);
    assert.equal(trasUno.hits, antes.hits);
    const segundo = SnapshotMatterParts.prepare(bueno, 1024);
    const trasDos = SnapshotMatterParts.tramoReuseStats();
    assert.equal(trasDos.hits - trasUno.hits, trasUno.misses - antes.misses);
    assert.equal(segundo.digest, primero.digest);
    assert.equal(segundo.longitud, primero.longitud);
    assert.throws(() => SnapshotMatterParts.prepare(bueno, 0), /Límite de bytes/);
    assert.throws(() => SnapshotMatterParts.prepare(bueno, 1.5), /Límite de bytes/);
    assert.throws(() => SnapshotMatterParts.prepare(bueno, MAX_SNAPSHOT_MATTER_PART_BYTES + 1), /Límite de bytes/);
    const trasTope = SnapshotMatterParts.tramoReuseStats();
    assert.equal(SnapshotMatterParts.prepare(bueno, 1024).digest, primero.digest);
    assert.ok(SnapshotMatterParts.tramoReuseStats().hits > trasTope.hits);
    const roto = { ...bueno, registro: 'no' as unknown as Uint8Array };
    assert.throws(() => SnapshotMatterParts.prepare(roto, 1024), /Falta un bloque/);
    const trasFallo = SnapshotMatterParts.tramoReuseStats();
    assert.equal(SnapshotMatterParts.prepare(bueno, 1024).digest, primero.digest);
    assert.equal(SnapshotMatterParts.tramoReuseStats().hits, trasFallo.hits);

    conBase(db => {
      const parts = new SnapshotMatterParts(db);
      assert.equal(SnapshotMatterParts.installed(db), false);
      assert.throws(() => SnapshotMatterParts.install(db), /transacción/);
      assert.throws(() => parts.write(primero), /transacción/);
      assert.throws(() => parts.decode(null, sinSustancias), /transacción/);
      assert.throws(() => parts.collect([]), /transacción/);
      const legado = codificarCheckpoint(bueno);
      db.exec('BEGIN');
      assert.deepEqual(parts.decode(null, sinSustancias), { materia: null, digest: null });
      assert.equal(parts.verify(null), null);
      assert.equal(parts.verify(legado), sha256(legado));
      assert.deepEqual(SnapshotMatterParts.references(legado), []);
      assert.deepEqual(SnapshotMatterParts.references(null), []);
      assert.throws(() => SnapshotMatterParts.references(Uint8Array.of(1, 2, 3, 4)), /manifiesto/);
      SnapshotMatterParts.install(db);
      SnapshotMatterParts.install(db);
      assert.equal(SnapshotMatterParts.installed(db), true);
      const fino = SnapshotMatterParts.prepare(materia(4), 8);
      assert.throws(() => parts.write({ ...fino }), /preparación válida/);
      const manifiesto = parts.write(fino);
      assert.deepEqual(parts.write(fino), manifiesto);
      const refs = SnapshotMatterParts.references(manifiesto);
      assert.ok(refs.length >= 2);
      assert.equal(parts.verify(manifiesto), primero.digest);
      assert.deepEqual(codificarCheckpoint(parts.decode(manifiesto, sinSustancias).materia!), legado);
      db.prepare('INSERT INTO snapshot_matter_parts VALUES (?, ?)').run('aa', new Uint8Array(3));
      const extra = filas(db, 'snapshot_matter_parts');
      assert.throws(() => parts.collect([Uint8Array.of(9, 9, 9, 9)]), /manifiesto/);
      assert.equal(filas(db, 'snapshot_matter_parts'), extra);
      parts.collect([manifiesto, null, legado]);
      assert.deepEqual(
        db.prepare('SELECT digest FROM snapshot_matter_parts ORDER BY digest').all().map(row => (row as { digest: string }).digest),
        [...new Set(refs)].sort(),
      );
      const guardado = db.prepare('SELECT body FROM snapshot_matter_parts WHERE digest=?');
      const primeroDigest = refs[0];
      assert.ok(primeroDigest);
      const original = guardado.get(primeroDigest) as { body: Uint8Array };
      db.exec('SAVEPOINT choque');
      db.prepare('UPDATE snapshot_matter_parts SET body=? WHERE digest=?').run(Uint8Array.of(7, 7, 7), primeroDigest);
      assert.throws(() => parts.write(fino), /retenida no coincide/);
      db.exec('ROLLBACK TO choque');
      assert.equal(parts.verify(manifiesto), primero.digest);
      db.prepare('DELETE FROM snapshot_matter_parts WHERE digest=?').run(primeroDigest);
      assert.throws(() => parts.decode(manifiesto, sinSustancias), /Falta la parte de materia 0/);
      db.exec('ROLLBACK TO choque');
      db.prepare('UPDATE snapshot_matter_parts SET body=? WHERE digest=?').run(Uint8Array.of(9, 8, 7), primeroDigest);
      assert.throws(() => parts.verify(manifiesto), /parte de materia 0.*SHA-256/);
      db.exec('ROLLBACK TO choque');
      assert.deepEqual(new Uint8Array(original.body), new Uint8Array((guardado.get(primeroDigest) as { body: Uint8Array }).body));

      const reordenado = manifiesto.slice();
      const entrada = 36;
      reordenado.set(manifiesto.subarray(48, 48 + entrada), 48 + entrada);
      reordenado.set(manifiesto.subarray(48 + entrada, 48 + entrada * 2), 48);
      assert.throws(() => parts.verify(reordenado), /SHA-256 del VMAT/);
      const vista = new DataView(manifiesto.buffer, manifiesto.byteOffset, manifiesto.byteLength);
      vista.setUint32(4, 99, true);
      assert.throws(() => parts.verify(manifiesto), /Versión del manifiesto/);
      vista.setUint32(4, 1, true);
      assert.throws(() => parts.verify(manifiesto.subarray(0, manifiesto.length - 1)), /truncado/);
      db.exec('RELEASE choque');
      db.exec('COMMIT');

      const grande = materia(8, Buffer.alloc(200_000, 23));
      const canonico = codificarCheckpoint(grande);
      const comprimido = SnapshotMatterParts.prepare(grande, 96 * 1024);
      grande.registro.fill(1);
      db.exec('BEGIN');
      const vmpt2 = parts.write(comprimido);
      const cabecera = new DataView(vmpt2.buffer, vmpt2.byteOffset, vmpt2.byteLength);
      assert.equal(cabecera.getUint32(0, true), 0x54504d56);
      assert.equal(cabecera.getUint32(4, true), 2);
      assert.equal(comprimido.digest, sha256(canonico));
      assert.equal(parts.verify(vmpt2), comprimido.digest);
      assert.deepEqual(codificarCheckpoint(parts.decode(vmpt2, sinSustancias).materia!), canonico);
      const marca = 0x8000_0000;
      let posZ = 48;
      let tramas = 0;
      for (let pos = 48; pos < vmpt2.length; pos += entrada) {
        if (cabecera.getUint32(pos, true) >= marca) {
          if (tramas === 0) posZ = pos;
          tramas += 1;
        }
      }
      assert.ok(tramas >= 1);
      const digestZ = Buffer.from(vmpt2.subarray(posZ + 4, posZ + entrada)).toString('hex');
      const trama = (db.prepare('SELECT body FROM snapshot_matter_parts WHERE digest=?').get(digestZ) as { body: Uint8Array }).body;
      const ilegible = Uint8Array.of(1, 2, 3, 4);
      db.exec('SAVEPOINT zstd');
      db.prepare('UPDATE snapshot_matter_parts SET body=? WHERE digest=?').run(ilegible, digestZ);
      assert.throws(() => parts.verify(vmpt2), /SHA-256|trama Zstd/);
      db.exec('ROLLBACK TO zstd');
      const falso = vmpt2.slice();
      const digestoIlegible = sha256(ilegible);
      db.prepare('INSERT INTO snapshot_matter_parts VALUES (?, ?)').run(digestoIlegible, ilegible);
      falso.set(Buffer.from(digestoIlegible, 'hex'), posZ + 4);
      assert.throws(() => parts.verify(falso), /trama Zstd inválida/);
      db.exec('ROLLBACK TO zstd');
      assert.equal(sha256(new Uint8Array(trama)), digestZ);
      parts.collect([vmpt2]);
      assert.deepEqual(
        [...new Set(SnapshotMatterParts.references(vmpt2))].sort(),
        db.prepare('SELECT digest FROM snapshot_matter_parts ORDER BY digest').all().map(row => (row as { digest: string }).digest),
      );
      parts.collect([null]);
      assert.equal(filas(db, 'snapshot_matter_parts'), 0);
      db.exec('ROLLBACK');
      assert.ok(filas(db, 'snapshot_matter_parts') > 0);

      const unico = SnapshotMatterParts.prepare(materia(6), MAX_SNAPSHOT_MATTER_PART_BYTES);
      db.exec('BEGIN');
      const simple = parts.write(unico);
      const refsSimple = SnapshotMatterParts.references(simple);
      assert.ok(refsSimple.length >= 2);
      const leerParte = db.prepare('SELECT body FROM snapshot_matter_parts WHERE digest=?');
      const cuerpos = refsSimple.map(digest => new Uint8Array((leerParte.get(digest) as { body: Uint8Array }).body));
      const ultimo = cuerpos[cuerpos.length - 1]!.slice();
      ultimo[ultimo.length - 1] ^= 1;
      const digestoUltimo = sha256(ultimo);
      const crc = simple.slice();
      crc.set(Buffer.from(sha256(Buffer.concat([...cuerpos.slice(0, -1), ultimo])), 'hex'), 16);
      crc.set(Buffer.from(digestoUltimo, 'hex'), 48 + (refsSimple.length - 1) * 36 + 4);
      db.prepare('INSERT INTO snapshot_matter_parts VALUES (?, ?)').run(digestoUltimo, ultimo);
      assert.throws(() => parts.verify(crc), /CRC32 del VMAT/);
      assert.throws(() => parts.decode(crc, sinSustancias), /CRC32/);
      db.exec('ROLLBACK');
      assert.throws(() => db.prepare('INSERT INTO snapshot_matter_parts VALUES (?, ?)').run('bb', new Uint8Array(MAX_SNAPSHOT_MATTER_PART_BYTES + 1)), /CHECK/);
      assert.throws(() => db.prepare('INSERT INTO snapshot_matter_parts VALUES (?, ?)').run('cc', new Uint8Array()), /CHECK/);
    });
  });

  test('la cadena tecnológica, la poda y la compactación fallan cerradas y se recuperan', () => {
    const vacios = emptyTechnologyExecutionCounts();
    assert.deepEqual(vacios, { research: 0, craft: 0, use: 0, recycle: 0, estate: 0, transfer: 0, water: 0 });
    assert.deepEqual(Object.keys(JSON.parse(canonicalTechnologyExecutionCounts(vacios))), [...TECHNOLOGY_EXECUTION_KINDS]);
    const digesto = 'ab'.repeat(32);
    assert.equal(technologyChainStep(TECHNOLOGY_CHAIN_EMPTY, digesto, 4), sha256(`${TECHNOLOGY_CHAIN_EMPTY}\n${digesto}\n4`));
    assert.equal(legacyTechnologyChainStep(TECHNOLOGY_CHAIN_EMPTY, digesto), sha256(`${TECHNOLOGY_CHAIN_EMPTY}\n${digesto}`));
    assert.notEqual(technologyChainStep(TECHNOLOGY_CHAIN_EMPTY, digesto, 0), legacyTechnologyChainStep(TECHNOLOGY_CHAIN_EMPTY, digesto));
    const selloBase = {
      startsAfter: 0, through: 2, tick: 2, digest: digesto, count: 2, byKind: { ...vacios, research: 2 },
    };
    const selloUno = technologyPruneSeal(selloBase);
    assert.equal(selloUno, technologyPruneSeal({ ...selloBase, byKind: { ...selloBase.byKind } }));
    assert.notEqual(selloUno, technologyPruneSeal({ ...selloBase, count: 3 }));
    assert.notEqual(selloUno, technologyPruneSeal({ ...selloBase, byKind: { ...vacios, research: 1, craft: 1 } }));
    assert.equal(TECHNOLOGY_CHAIN_EMPTY, '0'.repeat(64));

    conBase((db, dir) => {
      const archive = archivoDe(db);
      assert.equal(archive.hasPerformanceIndexes(), true);
      assert.equal(archive.getHistoryOrigin(), null);
      assert.equal(archive.latestTick(), -1);
      assert.equal(archive.readEpoch() === null, false);
      assert.match(archive.readEpoch() ?? '', /^\d+:\d+:\d+:\d+$/);
      db.exec('BEGIN');
      assert.equal(archive.readEpoch(), null);
      archive.beginHostTransaction();
      assert.throws(() => archive.beginHostTransaction(), /nested host transaction/);
      db.exec('ROLLBACK');
      assert.throws(() => archive.beginHostTransaction(), /host transaction/);
      archive.acknowledgeHostCommit();
      for (const acto of [
        () => archive.initializeHistory(0), () => archive.putDefinition(definicion()),
        () => archive.putStats('recipe-1', 10, estadistica(1)), () => archive.putExecution(recibo(1)),
        () => archive.truncateAfter(0), () => archive.pruneExecutions(0, 1, TECHNOLOGY_CHAIN_EMPTY),
        () => archive.compactStats(1, 1),
      ]) assert.throws(acto, /host transaction/);

      transaccion(db, () => { archive.initializeHistory(3); archive.initializeHistory(3); });
      assert.deepEqual(archive.getHistoryOrigin(), { version: 1, startsAfter: 3 });
      assert.throws(() => transaccion(db, () => archive.initializeHistory(2)), /immutable history origin conflict/);
      db.exec('BEGIN');
      db.prepare('UPDATE technology_origin SET digest=?').run('0'.repeat(64));
      assert.throws(() => archive.getHistoryOrigin(), /checksum/);
      db.exec('ROLLBACK');

      const madre = definicion();
      const hija = definicion(2, 20, madre);
      transaccion(db, () => {
        assert.throws(() => archive.putDefinition(hija), /missing definition parent/);
        archive.putDefinition(madre);
        archive.putDefinition(madre);
        assert.throws(() => archive.putDefinition({ ...madre, name: 'Otra' }), /immutable definition conflict/);
        assert.throws(() => archive.putDefinition({ ...madre, id: 'recipe-3' }), /duplicate definition signature/);
        assert.throws(() => archive.putDefinition({ ...hija, tick: 9 }), /parent chronology/);
        assert.throws(() => archive.putDefinition({ ...hija, generation: 4 }), /definition generation/);
        archive.putDefinition(hija);
        assert.throws(() => archive.summarizeDefinitions(20), /summary statistics coverage/);
        archive.putStats(madre.id, 10, estadistica(1));
        archive.putStats(madre.id, 30, estadistica(3));
        assert.throws(() => archive.putStats(madre.id, 20, estadistica(4)), /regression/);
        archive.putStats(madre.id, 20, estadistica(2));
        assert.throws(() => archive.putStats(madre.id, 20, estadistica(3)), /immutable statistics conflict/);
        archive.putStats(hija.id, 20, estadistica(1));
        const oficio = { ...recibo(1, 12), kind: 'craft' as const, recipeId: madre.id, programSignature: 'no-es' };
        assert.throws(() => archive.putExecution(oficio), /program signature/);
        const dig = archive.putExecution({ ...oficio, programSignature: madre.signature });
        assert.equal(dig, sha256(JSON.stringify({ ...oficio, programSignature: madre.signature })));
        assert.throws(() => archive.putExecution({ ...oficio, programSignature: madre.signature, benefit: 1 }), /immutable execution conflict/);
      });
      assert.equal(archive.getDefinition(madre.id, 9), null);
      assert.equal(archive.getDefinition(madre.id, 10)?.id, madre.id);
      assert.equal(archive.findDefinitionBySignature(hija.signature, 19), null);
      assert.equal(archive.findDefinitionBySignature(hija.signature, 20)?.id, hija.id);
      assert.throws(() => archive.getDefinition('recipe-02'), /definition lookup/);
      assert.throws(() => archive.findDefinitionBySignature('', 10), /signature lookup/);
      assert.deepEqual(archive.getStats(madre.id, 19), { recipeId: madre.id, tick: 10, ...estadistica(1) });
      const resumen = archive.summarizeDefinitions(30);
      assert.equal(resumen.recipes, 2);
      assert.equal(resumen.uses, 4);
      assert.equal(archive.summarizeDefinitions(10).recipes, 1);
      assert.equal(archive.latestTick(), 30);

      db.exec('DROP INDEX technology_stats_tick');
      assert.equal(archive.hasPerformanceIndexes(), false);
      transaccion(db, () => archive.ensurePerformanceIndexes());
      assert.equal(archive.hasPerformanceIndexes(), true);

      db.exec('BEGIN');
      archive.beginHostTransaction();
      assert.throws(() => archive.beginHostTransaction(), /nested host transaction/);
      assert.throws(() => archive.observeHostWrites(() => Promise.resolve(1)), /asynchronous host writes/);
      db.exec('ROLLBACK');
      archive.invalidateVerification();

      db.exec('BEGIN');
      const previa = db.prepare('SELECT body, digest FROM technology_stats ORDER BY tick LIMIT 1').get() as { body: string; digest: string };
      db.prepare('UPDATE technology_stats SET body=? WHERE digest=?').run(`${previa.body} `, previa.digest);
      assert.throws(() => archive.compactStats(30, 10), /checksum/);
      db.exec('ROLLBACK');
      assert.equal(filas(db, 'technology_stats'), 4);

      const borradas = transaccion(db, () => archive.compactStats(30, 10));
      assert.equal(borradas, 2);
      assert.equal(filas(db, 'technology_stats'), 2);
      assert.equal(transaccion(db, () => archive.compactStats(30, 10)), 0);
      assert.equal(transaccion(db, () => archive.compactStats(0, 1)), 0);
      assert.throws(() => transaccion(db, () => archive.compactStats(30, 0)), /compact limit/);
      db.exec('BEGIN');
      const fila = db.prepare('SELECT recipeId, tick, body, digest FROM technology_stats ORDER BY tick LIMIT 1').get() as { recipeId: string; tick: number; body: string; digest: string };
      db.prepare('UPDATE technology_stats SET body=? WHERE digest=?').run(`${fila.body} `, fila.digest);
      assert.throws(() => archive.getStats(fila.recipeId, fila.tick), /checksum/);
      db.exec('ROLLBACK');
      assert.equal(filas(db, 'technology_stats'), 2);

      transaccion(db, () => archive.truncateAfter(10));
      assert.equal(archive.getDefinition(hija.id), null);
      assert.equal(archive.getDefinition(madre.id)?.tick, 10);
      assert.equal(archive.getExecution('process-1'), null);
      assert.equal(filas(db, 'technology_stats'), 0);

      const mala = new DatabaseSync(join(dir, 'esquema.sqlite'));
      try {
        mala.exec('CREATE TABLE technology_definitions (id TEXT PRIMARY KEY NOT NULL, tick INTEGER NOT NULL, signature TEXT NOT NULL, body TEXT NOT NULL, digest TEXT NOT NULL)');
        assert.throws(() => transaccion(mala, () => new TechnologyArchive(mala).installSchema()), /schema uniqueness/);
      } finally {
        mala.close();
      }
    });
  });

  test('podar exige serie contigua y la frontera del anfitrión solo cubre el prefijo declarado', () => {
    conBase(db => {
      let frontera: number | null = null;
      const archive = archivoDe(db, { prunedThrough: () => frontera });
      const transfer: TechnologyExecution = {
        ...recibo(1, 2), kind: 'transfer', transferId: 'transfer-1', counterpartyId: 'actor-2',
      };
      const agua: TechnologyExecution = {
        ...recibo(2, 3), kind: 'water', energy: 0, work: 0, benefit: 0,
        water: {
          version: 1, policyVersion: 1, action: 'leak', filled: 0, consumed: 0, lost: 2, received: 0, sent: 0,
          opening: [{ itemId: 'product-1', quanta: 3 }], closing: [{ itemId: 'product-1', quanta: 1 }],
        },
      };
      const final = recibo(3, 4);
      let cabeza = TECHNOLOGY_CHAIN_EMPTY;
      const digestos: string[] = [];
      transaccion(db, () => archive.initializeHistory(0));
      transaccion(db, () => {
        for (const pieza of [transfer, agua, final]) {
          const digest = archive.putExecution(pieza);
          cabeza = technologyChainStep(cabeza, digest, pieza.tick);
          digestos.push(digest);
        }
        assert.throws(() => archive.pruneExecutions(0, 0, TECHNOLOGY_CHAIN_EMPTY), /prune interval/);
        assert.throws(() => archive.pruneExecutions(0, 2, 'zz'), /prune interval/);
      });
      const podado = transaccion(db, () => archive.pruneExecutions(0, 2, TECHNOLOGY_CHAIN_EMPTY));
      assert.equal(podado.count, 2);
      assert.equal(podado.tick, 3);
      assert.equal(podado.byKind.transfer, 1);
      assert.equal(podado.byKind.water, 1);
      assert.equal(podado.byKind.research, 0);
      assert.equal(podado.digest, technologyChainStep(technologyChainStep(TECHNOLOGY_CHAIN_EMPTY, digestos[0]!, 2), digestos[1]!, 3));
      assert.equal(archive.getExecution('process-1'), null);
      assert.equal(archive.getExecution('process-3')?.kind, 'research');
      assert.equal(archive.listExecutionRecords().length, 1);
      assert.equal(archive.listExecutionRecords()[0]?.digest, digestos[2]);
      assert.throws(() => archive.listExecutions({ limit: 0 }), /execution page limit/);
      assert.throws(() => archive.listExecutions({ limit: 10001 }), /execution page limit/);
      assert.notEqual(technologyPruneSeal({
        startsAfter: 0, through: 2, tick: podado.tick, digest: podado.digest, count: podado.count, byKind: podado.byKind,
      }), technologyPruneSeal({
        startsAfter: 0, through: 2, tick: podado.tick, digest: TECHNOLOGY_CHAIN_EMPTY, count: podado.count, byKind: podado.byKind,
      }));

      db.exec('BEGIN');
      const hueco = { ...recibo(5, 8) };
      const cuerpoHueco = JSON.stringify(hueco);
      db.prepare('INSERT INTO technology_executions VALUES (?,?,?,?,?)').run(hueco.id, 5, hueco.tick, cuerpoHueco, sha256(cuerpoHueco));
      assert.throws(() => archive.pruneExecutions(2, 5, podado.digest), /prune interval has a gap/);
      db.exec('ROLLBACK');
      assert.equal(filas(db, 'technology_executions'), 1);

      db.exec('BEGIN');
      db.prepare('UPDATE technology_executions SET body=? WHERE id=?').run(`${JSON.stringify(final)} `, final.id);
      assert.throws(() => archive.pruneExecutions(2, 3, podado.digest), /checksum/);
      db.exec('ROLLBACK');
      assert.equal(archive.getExecution(final.id)?.tick, 4);

      db.exec('BEGIN');
      const invertido = { ...recibo(4, 1) };
      const cuerpoInv = JSON.stringify(invertido);
      db.prepare('INSERT INTO technology_executions VALUES (?,?,?,?,?)').run(invertido.id, 4, invertido.tick, cuerpoInv, sha256(cuerpoInv));
      assert.throws(() => archive.listExecutions(), /execution chronology/);
      db.exec('ROLLBACK');
      assert.deepEqual(archive.listExecutions().map(item => item.id), [final.id]);

      const anidado = { ...recibo(6, 9), nestedExecutionIds: ['process-4'] };
      assert.throws(() => transaccion(db, () => archive.putExecution(anidado)), /missing nested execution/);
      assert.throws(() => transaccion(db, () => archive.initializeHistory(1)), /immutable history origin conflict/);
      frontera = 4;
      transaccion(db, () => archive.putExecution(anidado));
      assert.equal(archive.getExecution(anidado.id)?.nestedExecutionIds?.[0], 'process-4');
      frontera = 3;
      assert.throws(() => archive.getExecution(anidado.id), /missing nested execution/);
      frontera = 4;
      assert.equal(archive.getExecution(anidado.id, 8), null);
      assert.equal(archive.getExecution(anidado.id, 9)?.id, anidado.id);

      transaccion(db, () => archive.truncateAfter(4));
      assert.equal(archive.getExecution(anidado.id), null);
      assert.equal(archive.getExecution(final.id)?.id, final.id);
      assert.equal(cabeza.length, 64);
    });
  });

  test('el minimapa prioriza el bloque, la caché caduca y el directorio recorta y ordena', () => {
    const bloques: Partial<Tile>[] = [
      { terrain: 'water', biome: 'ocean' },
      { terrain: 'water', biome: 'grassland' },
      { biome: 'desert' },
      {},
      { biome: 'forest' },
      { biome: 'wetland' },
      { biome: 'mountain', elevation: 0.81 },
      { cultivation: 0.2, biome: 'forest' },
      { paved: 0.35, terrain: 'water', biome: 'ocean' },
      { terrain: 'shelter', paved: 1 },
      { biome: 'mountain', elevation: 0.82 },
      { terrain: 'soil', feature: 'clay' },
      { wood: 0.6 },
      { feature: 'spring' },
      { feature: 'pool', paved: 0.34, cultivation: 0.19 },
    ];
    const tiles = bloques.map((overrides, index) => tesela((index % 4) * 4, Math.floor(index / 4) * 4, overrides));
    tiles.push(tesela(16, 0, { terrain: 'shelter' }));
    tiles.push(tesela(-1, -1, { terrain: 'shelter' }));
    const cells = encodeChunkMinimapCells(tiles, 0, 0);
    assert.equal(cells, '0123456789abc11f');
    assert.equal(encodeChunkMinimapCells([], -2, 3), 'f'.repeat(16));
    assert.equal(encodeChunkMinimapCells([tesela(16, 0, { terrain: 'shelter' })], 1, 0)[0], '9');
    const empate = [tesela(0, 0, { biome: 'desert' }), tesela(1, 1)];
    assert.equal(encodeChunkMinimapCells(empate, 0, 0)[0], '2');
    assert.equal(encodeChunkMinimapCells([tesela(1, 1), tesela(0, 0, { biome: 'desert' })], 0, 0)[0], '3');
    assert.equal(encodeChunkMinimapCells([tesela(0, 0, { biome: 'grassland', wood: 2.2 })], 0, 0)[0], '4');

    const cache = new WorldMapCache();
    const activo = cache.setChunk('0,0', 0, 0, [tesela(0, 0)], true, 100);
    assert.equal(activo.active, true);
    assert.equal(cache.setChunk('0,0', 0, 0, [tesela(0, 0, { terrain: 'shelter' })], true, 159), activo);
    const renovado = cache.setChunk('0,0', 0, 0, [tesela(0, 0, { terrain: 'shelter' })], true, 160);
    assert.equal(renovado.cells[0], '9');
    assert.notEqual(renovado, activo);
    const archivo = cache.setChunk('1,0', 1, 0, [tesela(16, 0)], false, 1);
    assert.equal(Object.hasOwn(archivo, 'active'), false);
    assert.equal(cache.setChunk('1,0', 1, 0, [tesela(16, 0, { terrain: 'shelter' })], false, 999).cells, archivo.cells);
    const archivadoDespues = cache.setChunk('0,0', 0, 0, [tesela(0, 0, { biome: 'desert' })], false, 161);
    assert.equal(archivadoDespues.cells[0], '2');
    assert.equal(cache.setChunk('0,0', 0, 0, [tesela(0, 0, { terrain: 'shelter' })], true, 170).cells[0], '9');

    const respuesta = cache.buildResponse({
      tick: 170, day: 3, discoveredChunks: 2, activeChunks: 1, chunks: [
        { cx: 4, cy: -3, cells: 'f'.repeat(16) },
        { cx: -1, cy: 2, cells: '0'.repeat(16) },
      ],
      people: [
        { id: 'n', name: 'Nube', role: 'neighbor', x: 1.2, y: 2.6 },
        { id: 's', name: 'S', role: 'S', x: 0.4, y: -1.2 },
      ],
      communities: [
        { id: 'vacia', name: 'Nadie', x: 1, y: 1, color: '#111', members: ['a'], memberCount: 0, culture: { sharing: 0, stewardship: 0, openness: 0 }, formedAt: 1, cooperation: 0, disputes: 0 },
        { id: 'c', name: 'Alba', x: 1.6, y: 2.4, color: '#abc', members: [], memberCount: 4, culture: { sharing: 0, stewardship: 0, openness: 0 }, formedAt: 1, cooperation: 2, disputes: 1 },
      ],
      animals: [animal(1, 2, 0.449), animal(1, 3, 0.45), animal(15, 15, 0.9), animal(16, 0, 0.5)],
      whispers: [
        { id: 'w1', createdTick: 1, createdDay: 1, personId: null, intent: 'explore', x: 8, y: 9, note: '', status: 'latent' },
        { id: 'w2', createdTick: 1, createdDay: 1, personId: null, intent: 'build', x: 1, y: 1, note: 'mira', status: 'heard' },
        { id: 'w3', createdTick: 1, createdDay: 1, personId: null, intent: 'tend', x: 1, y: 1, note: 'no', status: 'faded' },
        { id: 'w4', createdTick: 1, createdDay: 1, personId: null, intent: 'craft', x: 1, y: 1, note: 'ya', status: 'fulfilled' },
      ],
    });
    assert.deepEqual(respuesta.bounds, { minCx: -1, maxCx: 4, minCy: -3, maxCy: 2 });
    assert.deepEqual(respuesta.markers.map(marker => marker.kind), ['community', 'herd', 'herd', 'whisper', 'whisper', 'S']);
    assert.equal(respuesta.markers[0]?.count, 4);
    assert.equal(respuesta.markers[0]?.x, 2);
    assert.equal(respuesta.markers.find(marker => marker.kind === 'whisper' && marker.id === 'w1')?.name, 'explore');
    assert.equal(respuesta.markers.find(marker => marker.id === 'w2')?.name, 'mira');
    const rebano = respuesta.markers.find(marker => marker.id === 'herd-0,0');
    assert.equal(rebano?.count, 2);
    assert.equal(rebano?.name, 'Rebaño (2)');
    const vacio = cache.buildResponse({
      tick: 0, day: 0, discoveredChunks: 0, activeChunks: 0, chunks: [], people: [],
    });
    assert.deepEqual(vacio.bounds, { minCx: 0, maxCx: 0, minCy: 0, maxCy: 0 });
    assert.deepEqual(vacio.markers, []);

    const comunidades: CommunityView[] = [
      { id: 'b', name: 'B', x: 1.2, y: 2.2, color: '#222', members: ['p'], culture: { sharing: 0, stewardship: 0, openness: 0 }, formedAt: 1, cooperation: 1, disputes: 0 },
      { id: 'a', name: 'A', x: 0, y: 0, color: '#111', members: ['p', 'q'], memberCount: 5, culture: { sharing: 0, stewardship: 0, openness: 0 }, formedAt: 1, cooperation: 3, disputes: 2 },
    ];
    const grandes: StructureView[] = [];
    for (let i = 0; i < 201; i += 1) grandes.push(estructura(`x${i}`, 201 - i, 0));
    const animals = [animal(0, 0, 0.8), animal(1, 1, 0.2)];
    for (let i = 0; i < 90; i += 1) animals.push(animal(i * 24, 48, 0.6, 'hare'));
    const directorio = buildWorldDirectory({
      tick: 9, day: 1,
      people: [
        persona({ id: 'z', name: 'Zoe', role: 'neighbor', hunger: 1 / 3, energy: 0.256, health: 0.335, age: 1.6, communityId: 'a', lifeStage: 'adult', genome: { generation: 4, parents: [], learningRate: 0, cooperation: 0, mutations: 0 } }),
        persona({ id: 'i', name: 'I', role: 'I', craftFocus: 'Agua', craftTint: '#123' }),
        persona({ id: 'ana', name: 'Ana', role: 'neighbor' }),
        persona({ id: 's', name: 'S', role: 'S' }),
      ],
      communities: comunidades,
      structures: grandes,
      animals,
    });
    assert.deepEqual(directorio.people.map(person => person.name), ['S', 'I', 'Ana', 'Zoe']);
    assert.equal(directorio.people[1]?.craftFocus, 'Agua');
    assert.equal(directorio.people[3]?.health, 0.34);
    assert.equal(directorio.people[3]?.hunger, 0.33);
    assert.equal(directorio.people[3]?.energy, 0.26);
    assert.equal(directorio.people[3]?.age, 2);
    assert.equal(directorio.people[3]?.generation, 4);
    assert.equal(directorio.people[2]?.communityId, null);
    assert.equal(directorio.people[2]?.generation, 0);
    assert.deepEqual(directorio.communities.map(item => item.id), ['a', 'b']);
    assert.equal(directorio.communities[1]?.memberCount, 1);
    assert.equal(directorio.structures.length, 200);
    assert.equal(directorio.structures[0]?.id, 'x0');
    assert.equal(directorio.structures[0]?.cells, 201);
    assert.equal(directorio.structures[0]?.tint, '#abc');
    assert.equal(directorio.totalPeople, 4);
    assert.equal(directorio.totalStructures, 201);
    assert.equal(directorio.totalPolyominoes, 200);
    const menudas = buildWorldDirectory({
      tick: 1, day: 1, people: [],
      structures: [estructura('s1', 2, 0, 0.333), estructura('s2', 2, 2, 1.006), estructura('s0', 1, 0), estructura('s3', 3, 1)],
    });
    assert.deepEqual(menudas.structures.map(item => item.id), ['s3', 's2', 's1', 's0']);
    assert.equal(menudas.structures.find(item => item.id === 's2')?.kilnTier, 2);
    assert.ok(menudas.structures.findIndex(item => item.id === 's2') < menudas.structures.findIndex(item => item.id === 's1'));
    assert.equal(menudas.structures.find(item => item.id === 's1')?.condition, 0.33);
    assert.equal(menudas.structures.find(item => item.id === 's2')?.condition, 1.01);
    assert.equal(menudas.structures.find(item => item.id === 's3')?.tint, '#abc');
    assert.equal(Object.hasOwn(menudas.structures[2] ?? {}, 'tint'), false);
    assert.equal(menudas.totalStructures, 4);
    assert.equal(menudas.totalPolyominoes, 3);
    assert.equal(directorio.totalAnimals, 92);
    assert.equal(directorio.totalTameAnimals, 91);
    assert.equal(directorio.herds.length, 80);
    assert.equal(directorio.herds[0]?.count, 2);
    assert.equal(directorio.herds[0]?.tameCount, 1);
    assert.equal(directorio.herds[0]?.avgHabituation, 0.5);
    const hueco = buildWorldDirectory({ tick: 0, day: 0, people: [] });
    assert.equal(hueco.totalPeople, 0);
    assert.equal(hueco.totalAnimals, 0);
    assert.deepEqual(hueco.herds, []);
    assert.deepEqual(hueco.structures, []);
    assert.deepEqual(hueco.communities, []);
  });
});
