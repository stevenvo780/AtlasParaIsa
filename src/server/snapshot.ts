/**
 * Códec de la instantánea en línea: tuplas de teselas sin pérdida, parámetros
 * versionados y replay. Bytes ilegibles son error físico; una violación de códec
 * o de parámetros, semántico.
 */
import type { InterruptoresV23 } from '../shared/interruptores.js';
import type { Gesture, GestureResult, Tile } from '../shared/types.js';
import type { Chunk } from '../world/terrain.js';
import { RULES_VERSION, type World } from '../world/index.js';
import { DEFAULT_PARAMS, HISTORICAL_PARAMS, LEGACY_WORLD_LIMITS, PARAMETER_LIMITS_RULES_VERSION, WORLD_LIMIT_KEYS,
  assertWorldLimits, effectiveLimits, paramsOf, parseParams, type WorldLimits, type WorldParams } from '../world/params.js';
import { stringifyExact } from '../shared/exact-json.js';
import { ANCHO_TESELA, SNAPSHOT_TILE_FIELDS, encodeSnapshotTileRows, materializarTuplaTesela, rocaValida } from '../world/teselas-snapshot.js';
import { GOBERNADOR_DIGESTO_HISTORICO, type GobernadorLegado } from '../world/digesto.js';

export { SNAPSHOT_TILE_FIELDS, encodeSnapshotTileRows } from '../world/teselas-snapshot.js';

/** Tuplas JSON sin pérdida: no repiten nombres de campo ni cuantizan flotantes. Las instantáneas objeto antiguas siguen siendo legibles. */
export const SNAPSHOT_TILE_ENCODING = 'tiles-tuple-v1';
/** Los chunks archivados reutilizan la tupla solo en `tiles`; el resto (animales, estructuras, lugares, …)
 * conserva su JSON plano, así que las consultas SQLite sobre `$.animals` y `$.structures` siguen igual. */
export const ARCHIVED_CHUNK_TILE_ENCODING = 'chunk-tiles-tuple-v1';
/** Los `WorldParams` viven en un `WeakMap` por instancia, así que `load()` reconstruía
 * el mundo desde JSON sin ellos y volvía en silencio a `DEFAULT_PARAMS`. Viajan en la
 * instantánea como campo versionado y aparte del `World`: el objeto del mundo sigue
 * sin llevarlos. Una instantánea sin campo usa los valores históricos y declara ahora
 * su modo de admisión histórico.
 *
 * «Valores históricos» son `HISTORICAL_PARAMS`, nunca `DEFAULT_PARAMS`. Desde que los
 * defaults de un mundo nuevo adoptan el paquete de natalidad, completar una instantánea
 * antigua con ellos le cambiaría las leyes en silencio. Los escritores históricos
 * (reglas < 9) omitían el campo cuando los params eran los suyos por defecto, es decir
 * los históricos: `LEGACY_PARAMS_BODY` es ese cuerpo, y un mundo viejo con los defaults
 * nuevos sí declara sus params para no volver al leerse como histórico. */
const PARAMS_ENCODING = 'params-v1';
const LEGACY_PARAMS_BODY = stringifyExact({ ...HISTORICAL_PARAMS, limites: LEGACY_WORLD_LIMITS });
const HISTORICAL_LIMIT_MODE_PARAMS = parseParams('limites.aplicacion=historicos', HISTORICAL_PARAMS);
const PAVED_TILE_RULES_VERSION = 14;
/** Solo unos bytes ilegibles justifican probar automáticamente un checkpoint anterior. */
export class SnapshotPhysicalError extends Error {}
/** Bytes legibles con una violación de códec o de parámetros reconocida de forma explícita. */
export class SnapshotSemanticError extends Error {}

/** Cambio del anfitrión en su tick real, después de la mutación y antes del paso siguiente. La salida numérica de la simulación nunca es una página sucia. */
export interface SnapshotReplayChange { tick: number; path: string[]; present: boolean; value?: unknown; }
/** Cabecera común del replay: reglas, tick, profundidad y raíz SHA-256. */
export interface SnapshotReplayBase { snapshotReplay: 1; rules: number; tick: number; depth: number; root: string; }
/** Checkpoint completo o delta contra el padre, con entradas, cambios y diarios. */
export type SnapshotReplay = SnapshotReplayBase & (
  { kind: 'checkpoint'; body: string }
  | { kind: 'delta'; parent: string; inputs: { gesture: Gesture; result: GestureResult }[];
    changes: SnapshotReplayChange[]; journals: { chronicle: World['chronicleJournal']; technology: World['technology']['journal'] } }
);
const replayObject = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value);
const replayDigest = (value: unknown) => typeof value === 'string' && /^[0-9a-f]{64}$/.test(value);
/** Rechaza una ruta vacía, con `__proto__`, `prototype` o `constructor`, o que pise un campo reservado de la instantánea. */
export function assertReplayPath(path: unknown): asserts path is string[] {
  if (!Array.isArray(path) || !path.length || path.some(key => typeof key !== 'string' || !key.length
    || ['__proto__', 'prototype', 'constructor'].includes(key))
    || ['tick', 'version', 'chronicleJournal', 'snapshotReplay', 'snapshotEncoding', 'params', 'paramsEncoding'].includes(path[0]))
    throw new SnapshotSemanticError('Invalid replay dirty path. Explicit recovery required.');
}
/** Lee el valor actual de `path`. `$params` viaja con `stringifyExact` de los params del mundo. */
export function captureReplayChange(world: World, path: string[]): SnapshotReplayChange {
  assertReplayPath(path);
  if (path.length === 1 && path[0] === '$params')
    return { tick: world.tick, path: [...path], present: true, value: JSON.parse(stringifyExact(paramsOf(world))) };
  let value: unknown = world;
  for (const key of path.slice(0, -1)) {
    if (!replayObject(value) && !Array.isArray(value) || !Object.hasOwn(value as object, key))
      throw new SnapshotSemanticError('Missing replay dirty parent. Explicit recovery required.');
    value = (value as Record<string, unknown>)[key];
  }
  if (!replayObject(value) && !Array.isArray(value)) throw new SnapshotSemanticError('Invalid replay dirty parent.');
  const key = path.at(-1)!, present = Object.hasOwn(value, key);
  return { tick: world.tick, path: [...path], present,
    ...(present ? { value: JSON.parse(stringifyExact((value as Record<string, unknown>)[key])) } : {}) };
}
/** El lector durable resuelve el padre y simula. Un lector JSON ordinario no acepta este transporte como mundo. */
export function readSnapshotReplay(value: unknown): SnapshotReplay | null {
  if (!replayObject(value) || !Object.hasOwn(value, 'snapshotReplay')) return null;
  const fail = (): never => { throw new SnapshotSemanticError('Invalid snapshot replay. Explicit recovery required.'); };
  const fields = value.kind === 'checkpoint' ? ['snapshotReplay','rules','kind','tick','depth','root','body']
    : ['snapshotReplay','rules','kind','tick','depth','root','parent','inputs','changes','journals'];
  if (value.snapshotReplay !== 1 || Object.keys(value).length !== fields.length || fields.some(key => !Object.hasOwn(value, key))
    || !Number.isSafeInteger(value.rules) || (value.rules as number) < 1 || (value.rules as number) > RULES_VERSION
    || !Number.isSafeInteger(value.tick) || (value.tick as number) < 0 || !replayDigest(value.root)
    || !Number.isSafeInteger(value.depth) || (value.depth as number) < 0 || (value.depth as number) > 99) fail();
  if (value.kind === 'checkpoint') {
    if (value.depth !== 0 || typeof value.body !== 'string') fail();
  } else {
    if (value.kind !== 'delta' || value.depth === 0 || !replayDigest(value.parent) || !Array.isArray(value.inputs)
      || !Array.isArray(value.changes) || !replayObject(value.journals)
      || Object.keys(value.journals).sort().join(',') !== 'chronicle,technology') fail();
    for (const input of value.inputs as unknown[]) {
      if (!replayObject(input) || Object.keys(input).sort().join(',') !== 'gesture,result'
        || !replayObject(input.gesture) || typeof input.gesture.id !== 'string' || !replayObject(input.result)
        || !Number.isSafeInteger(input.result.tick) || !Number.isSafeInteger(input.result.order)) fail();
    }
    for (const change of value.changes as unknown[]) {
      if (!replayObject(change) || !Number.isSafeInteger(change.tick) || typeof change.present !== 'boolean'
        || Object.keys(change).sort().join(',') !== (change.present ? 'path,present,tick,value' : 'path,present,tick')) fail();
      assertReplayPath((change as Record<string, unknown>).path);
    }
  }
  return value as unknown as SnapshotReplay;
}

/** La versión de reglas es un entero seguro entre 1 y `RULES_VERSION`. */
function assertSnapshotRulesVersion(record: Record<string, unknown>): void {
  if (!Number.isSafeInteger(record.version) || (record.version as number) < 1 || (record.version as number) > RULES_VERSION)
    throw new SnapshotSemanticError('Invalid snapshot rules version. Explicit recovery required.');
}

/** La admisión se comprueba antes de expandir tuplas o páginas. El perfil es transporte; las leyes efectivas siguen siendo los params completos que cubre el digesto. */
export function readSnapshotLimits(record: Record<string, unknown>, params?: WorldParams | null): Readonly<WorldLimits> {
  assertSnapshotRulesVersion(record);
  if (params === undefined) params = readSnapshotParams(record);
  const declaredMode = hasSnapshotLimitMode(record);
  if (!Object.hasOwn(record, 'limitsProfile')) {
    if (declaredMode) throw new SnapshotSemanticError('Missing snapshot limits profile for declared application mode. Explicit recovery required.');
    return LEGACY_WORLD_LIMITS;
  }
  const profile = record.limitsProfile;
  if (!profile || typeof profile !== 'object' || Array.isArray(profile)
    || ![1, 2].includes((profile as { version: number }).version)
    || Object.keys(profile).length !== WORLD_LIMIT_KEYS.length + ((profile as { version: number }).version === 2 ? 2 : 1)
    || !Number.isSafeInteger(record.version) || (record.version as number) < PARAMETER_LIMITS_RULES_VERSION)
    throw new SnapshotSemanticError('Invalid snapshot limits profile. Explicit recovery required.');
  const version = (profile as { version: number }).version;
  const application = version === 1 ? 'parametros' : (profile as { aplicacion?: unknown }).aplicacion;
  if (version === 2 && (!declaredMode || typeof application !== 'string' || !['historicos', 'parametros'].includes(application))
    || params && params.limites.aplicacion !== application)
    throw new SnapshotSemanticError('Invalid snapshot limits application mode. Explicit recovery required.');
  const limits = { ...profile } as Record<string, unknown>; delete limits.version;
  if (version === 2) delete limits.aplicacion;
  try { assertWorldLimits(limits); }
  catch (error) { throw new SnapshotSemanticError('Invalid snapshot limits profile. Explicit recovery required.', { cause: error }); }
  if (params && WORLD_LIMIT_KEYS.some(key => limits[key] !== effectiveLimits(params)[key]))
    throw new SnapshotSemanticError('Snapshot limits disagree with parameters. Explicit recovery required.');
  return limits;
}

/** Rechaza teselas, chunks, comunidades o fauna por encima del límite de admisión de la instantánea. */
export function assertSnapshotCounts(record: Record<string, unknown>, limits: Readonly<WorldLimits>, v23: Readonly<InterruptoresV23>, tileCount?: number): void {
  if (tileCount !== undefined && tileCount > (record.version === 1 ? 1120 : limits.teselasActivas))
    throw new SnapshotSemanticError('Invalid snapshot tile encoding. Explicit recovery required.');
  if (record.chunks && typeof record.chunks === 'object' && Object.keys(record.chunks).length > limits.chunks
    || !v23.comunidades && Array.isArray(record.communities) && record.communities.length > limits.comunidades
    || !v23.fauna && Array.isArray(record.animals) && record.animals.length > limits.fauna)
    throw new SnapshotSemanticError('Invalid snapshot collection limit. Explicit recovery required.');
}
/** Arma el registro durable: teselas aparte, params versionados y perfil de límites. Un campo reservado del mundo impide escribir. */
export function snapshotRecord(world: World, params: WorldParams, tiles: unknown): Record<string, unknown> {
  if (Object.hasOwn(world, 'snapshotReplay')) throw new Error('Reserved snapshot replay field. Snapshot was not written.');
  if (Object.hasOwn(world, 'snapshotEncoding')) throw new Error('Reserved snapshot encoding field. Snapshot was not written.');
  if (Object.hasOwn(world, 'limitsProfile')) throw new Error('Reserved snapshot limits profile. Snapshot was not written.');
  assertWorldLimits(params.limites, true);
  const limits = world.version < PARAMETER_LIMITS_RULES_VERSION ? LEGACY_WORLD_LIMITS : effectiveLimits(params);
  assertSnapshotCounts(world as unknown as Record<string, unknown>, limits, params.v23, world.tiles.length);
  const current = world.version >= PARAMETER_LIMITS_RULES_VERSION;
  const serializedParams = current ? params : { ...params, limites: Object.fromEntries(WORLD_LIMIT_KEYS.map(key => [key, params.limites[key]])) };
  const encoded: Record<string, unknown> = { ...world, retiredChunks: [], retiredLegacy: [], tiles, tileEncoding: SNAPSHOT_TILE_ENCODING };
  // Las instantáneas actuales declaran el modo aunque sea el de defecto; los
  // codificadores viejos conservan su convención de omitirlo.
  delete encoded.params; delete encoded.paramsEncoding;
  if (current || stringifyExact(serializedParams) !== LEGACY_PARAMS_BODY) { encoded.paramsEncoding = PARAMS_ENCODING; encoded.params = serializedParams; }
  if (current) encoded.limitsProfile = { version: 2, aplicacion: params.limites.aplicacion,
    ...Object.fromEntries(WORLD_LIMIT_KEYS.map(key => [key, limits[key]])) };
  return encoded;
}
/** Serializa el mundo. Las teselas usan el JSON nativo ya validado; el resto, `stringifyExact`. */
export function encodeSnapshot(world: World, params: WorldParams = DEFAULT_PARAMS): string {
  const encoded = snapshotRecord(world, params, undefined);
  const nativo = params.v23.guardadoCompleto;
  encoded.tiles = encodeSnapshotTileRows(world.tiles, 0, world.tiles.length, nativo);
  // Los escalares de tesela ya se comprobaron. Su serializador nativo evita un
  // replacer JS por cada escalar. Los metadatos siguen con el escritor exacto.
  // El orden de propiedades y los bytes ordinarios no cambian.
  const fields: string[] = [];
  for (const [key, value] of Object.entries(encoded)) {
    const fragment = key === 'tiles' ? JSON.stringify(value) : stringifyExact(value);
    if (fragment !== undefined) fields.push(`${JSON.stringify(key)}:${fragment}`);
  }
  return `{${fields.join(',')}}`;
}
/** Una instantánea declara su modo de admisión de límites dentro de sus params. */
function hasSnapshotLimitMode(record: Record<string, unknown>): boolean {
  const params = record.params as Record<string, unknown> | undefined;
  return !!params && (Object.hasOwn(params, 'limites.aplicacion') || !!params.limites && typeof params.limites === 'object'
    && Object.hasOwn(params.limites, 'aplicacion'));
}

/** Conserva la interpretación de un perfil v1 cuando se retira su marca de transporte. */
function retainSnapshotLimitMode(record: Record<string, unknown>): void {
  if (Object.hasOwn(record, 'limitsProfile') && !hasSnapshotLimitMode(record)) {
    const params = readSnapshotParams(record);
    record.params = { ...record.params as Record<string, unknown>, 'limites.aplicacion': params.limites.aplicacion };
    record.paramsEncoding = PARAMS_ENCODING;
  }
}

/** Extrae la configuración retirada del payload durable sin modificar los bytes que valida el replay. */
export function separarGobernadorLegado(
  original: Record<string, unknown>, base: GobernadorLegado = GOBERNADOR_DIGESTO_HISTORICO,
): { params: Record<string, unknown>; gobernador: GobernadorLegado } {
  const params: Record<string, unknown> = Object.create(null), hojas: Record<string, unknown> = Object.create(null);
  const invalido = (): never => { throw new SnapshotSemanticError('Invalid snapshot parameters: invalid legacy governor. Explicit recovery required.'); };
  for (const [clave, valor] of Object.entries(original)) {
    if (clave === 'gobernador') {
      if (!valor || typeof valor !== 'object' || Array.isArray(valor)) return invalido();
      Object.assign(hojas, valor);
    } else if (clave.startsWith('gobernador.')) hojas[clave.slice('gobernador.'.length)] = valor;
    else params[clave] = valor;
  }
  let { presupuestoMs, senales, politica } = base;
  for (const [clave, valor] of Object.entries(hojas)) {
    if (clave === 'presupuestoMs') {
      const numero = typeof valor === 'string' && valor.trim() ? Number(valor) : valor;
      if (typeof numero !== 'number' || !Number.isFinite(numero) || numero < 5 || numero > 5000) return invalido();
      presupuestoMs = numero;
    } else if (clave === 'senales') {
      let lista = valor;
      if (typeof valor === 'string') {
        try { lista = JSON.parse(valor); } catch { return invalido(); }
      }
      if (!Array.isArray(lista) || !lista.length || new Set(lista).size !== lista.length
        || lista.some(senal => !['p95', 'max', 'rss', 'colaRed', 'saveMs'].includes(senal))) return invalido();
      senales = lista;
    } else if (clave === 'politica' && (valor === 'apagar' || valor === 'techo')) politica = valor;
    else return invalido();
  }
  return { params, gobernador: { presupuestoMs, senales, politica } };
}

/** Natalidad local y vocación: con su valor inerte se sueltan al cargar; con otro valor la instantánea se rechaza. */
const CLAVES_PODADAS_INERTES: readonly (readonly [string, string, unknown])[] = [
  ['poblacion', 'natalidadLocal', 0],
  ['poblacion', 'radioProvision', 16],
  ['conducta', 'vocacion', 0],
  ['conducta', 'vocacionTope', 0.9],
];
/** Copia los params y quita solo las claves podadas que siguen en su valor inerte. */
function sinClavesPodadas(params: Record<string, unknown>): Record<string, unknown> {
  const clon = structuredClone(params);
  for (const [seccion, hoja, inerte] of CLAVES_PODADAS_INERTES) {
    const grupo = clon[seccion];
    if (grupo !== null && typeof grupo === 'object' && !Array.isArray(grupo)
      && (grupo as Record<string, unknown>)[hoja] === inerte) {
      delete (grupo as Record<string, unknown>)[hoja];
    }
    const punteada = `${seccion}.${hoja}`;
    if (clon[punteada] === inerte) delete clon[punteada];
  }
  return clon;
}
/**
 * Valida los parámetros sin modificar la instantánea. El `World` recibe sus leyes
 * con `setParams`, después de extraerlas. Sin campo ni perfil, params históricos
 * con modo explícito; no se activa una opción reservada al migrar. Un campo presente
 * se valida contra `PARAM_RANGES` como cualquier entrada: un digesto recalculado no
 * legitima un parámetro imposible. Las claves que el campo no nombra se completan
 * siempre con `HISTORICAL_PARAMS` (reglas 10 y 11), sea cual sea la versión de reglas:
 * una instantánea solo omite una clave si se escribió antes de que existiera.
 *
 * Las claves de natalidad local y vocación que una instantánea antigua nombre con su
 * valor inerte se sueltan al cargar (nunca decidieron nada); con otro valor esa
 * instantánea usó la ley de verdad y se rechaza (recuperación explícita).
 */
export function readSnapshotParams(value: unknown): WorldParams {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return HISTORICAL_PARAMS;
  const record = value as Record<string, unknown>;
  const base = !Object.hasOwn(record, 'limitsProfile') && !hasSnapshotLimitMode(record) ? HISTORICAL_LIMIT_MODE_PARAMS : HISTORICAL_PARAMS;
  if (!('params' in record) && !('paramsEncoding' in record)) return base;
  const { params, paramsEncoding } = record;
  if (paramsEncoding !== PARAMS_ENCODING || !params || typeof params !== 'object' || Array.isArray(params)) throw new SnapshotSemanticError('Invalid snapshot parameter encoding. Explicit recovery required.');
  const vigentes = separarGobernadorLegado(params as Record<string, unknown>).params;
  try { return parseParams(sinClavesPodadas(vigentes), base); }
  catch (error) {
    if (!(error instanceof Error) || error.constructor !== Error || 'code' in error) throw error;
    throw new SnapshotSemanticError(`Invalid snapshot parameters: ${error.message} Explicit recovery required.`, { cause: error });
  }
}
/** Lee los params y los retira del valor, para que el mundo no los conserve como campos propios. */
export function takeSnapshotParams(value: unknown): WorldParams {
  const params = readSnapshotParams(value);
  if (value && typeof value === 'object' && !Array.isArray(value)) {
    delete (value as Record<string, unknown>).params; delete (value as Record<string, unknown>).paramsEncoding;
  }
  return params;
}
/** `JSON.parse`. Un `SyntaxError` pasa a error físico; el resto de excepciones se propaga. */
export function parseSnapshotJSON(body: string): unknown {
  let value: unknown;
  try { value = JSON.parse(body); }
  catch (error) {
    if (error instanceof SyntaxError) throw new SnapshotPhysicalError(error.message, { cause: error });
    throw error;
  }
  return value;
}
/** Materializa tuplas de tesela. Sin versión, o con reglas anteriores al pavimento, admite el ancho histórico. */
export function decodeSnapshotTileRows(rows: unknown[], rulesVersion?: number): Tile[] {
  // Los chunks archivados no llevan versión de reglas y también pueden contener tuplas históricas.
  const allowLegacyWidth = rulesVersion === undefined || rulesVersion < PAVED_TILE_RULES_VERSION;
  return rows.map(row => {
    if (!Array.isArray(row) || row.length !== ANCHO_TESELA
      && !(row.length === SNAPSHOT_TILE_FIELDS.length && rocaValida(row[ANCHO_TESELA]))
      && !(allowLegacyWidth && row.length === ANCHO_TESELA - 1))
      throw new SnapshotSemanticError('Invalid snapshot tile tuple. Explicit recovery required.');
    return materializarTuplaTesela(row);
  });
}
/** Admite la instantánea en línea: params, límites, conteos y tuplas. El replay y las partes exigen el lector durable. */
export function decodeSnapshotValue(value: unknown): unknown {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return value;
  const record = value as Record<string, unknown>;
  if ('snapshotReplay' in record) throw new SnapshotSemanticError('Snapshot replay requires a durable reader. Explicit recovery required.');
  if ('snapshotEncoding' in record) throw new SnapshotSemanticError('Snapshot parts require a durable reader. Explicit recovery required.');
  const params = readSnapshotParams(record);
  const limits = readSnapshotLimits(record, params);
  assertSnapshotCounts(record, limits, params.v23, Array.isArray(record.tiles) ? record.tiles.length : undefined);
  if ('tileEncoding' in record) {
    if (record.tileEncoding !== SNAPSHOT_TILE_ENCODING || !Array.isArray(record.tiles)) throw new SnapshotSemanticError('Invalid snapshot tile encoding. Explicit recovery required.');
    record.tiles = decodeSnapshotTileRows(record.tiles, record.version as number);
  }
  finishDecodedRecord(record);
  return value;
}
/** Último paso común de las lecturas en línea y por partes: quita las marcas de transporte
 * (codificación de teselas y perfil de límites) conservando el modo que declaraba un perfil v1. */
export function finishDecodedRecord(record: Record<string, unknown>): void {
  delete record.tileEncoding;
  retainSnapshotLimitMode(record);
  delete record.limitsProfile;
}
/** Parsea y decodifica una instantánea en línea. */
export function decodeSnapshot(body: string): unknown { return decodeSnapshotValue(parseSnapshotJSON(body)); }
/** Codifica un chunk retirado con sus teselas en tuplas (las mismas filas sin pérdida que
 * `tiles-tuple-v1`); el resto de campos viaja como lo escribió `stringifyExact`. */
export function encodeArchivedChunk(chunk: Chunk): string {
  if (!chunk || typeof chunk !== 'object' || !Array.isArray(chunk.tiles))
    throw new Error('Invalid archived chunk tiles. Snapshot was not written.');
  let rows = encodeSnapshotTileRows(chunk.tiles);
  // Las coordenadas van implícitas en el chunk: la tesela i está en
  // (cx*16 + i%16, cy*16 + i/16), como exige `assertChunk`. Si todas coinciden,
  // se omiten los dos primeros campos y el decodificador los reconstruye desde la
  // cuadrícula. La fila con roca latente mantiene x e y para que su ancho no
  // coincida con el de una tupla histórica completa.
  if (Number.isSafeInteger(chunk.cx) && Number.isSafeInteger(chunk.cy)) {
    const x0 = chunk.cx * 16, y0 = chunk.cy * 16;
    if (rows.every((row, i) => row[0] === x0 + i % 16 && row[1] === y0 + Math.floor(i / 16)))
      rows = rows.map(row => row.length === ANCHO_TESELA ? row.slice(2) : row);
  }
  const encoded: Record<string, unknown> = { ...(chunk as unknown as Record<string, unknown>),
    tiles: rows, tileEncoding: ARCHIVED_CHUNK_TILE_ENCODING };
  // El mismo camino que `encodeSnapshot`: teselas ya validadas y serializador nativo,
  // para que sobrevivan las filas con `-0`; el resto usa el escritor exacto.
  const fields: string[] = [];
  for (const [key, value] of Object.entries(encoded)) {
    const fragment = key === 'tiles' ? JSON.stringify(value) : stringifyExact(value);
    if (fragment !== undefined) fields.push(`${JSON.stringify(key)}:${fragment}`);
  }
  return `{${fields.join(',')}}`;
}
/** Acepta el JSON plano histórico y `chunk-tiles-tuple-v1`, y devuelve el mismo `Chunk` (mismas claves y valores). */
export function decodeArchivedChunk(body: string): Chunk {
  const value: unknown = JSON.parse(body);
  if (!value || typeof value !== 'object' || Array.isArray(value)) return value as Chunk;
  const record = value as Record<string, unknown>;
  if (!('tileEncoding' in record)) return value as Chunk;
  if (record.tileEncoding !== ARCHIVED_CHUNK_TILE_ENCODING || !Array.isArray(record.tiles))
    throw new SnapshotSemanticError('Invalid archived chunk tile encoding. Explicit recovery required.');
  // Las tuplas de dos campos menos toman x e y de la posición en la cuadrícula del chunk.
  if (Number.isSafeInteger(record.cx) && Number.isSafeInteger(record.cy)) {
    const x0 = (record.cx as number) * 16, y0 = (record.cy as number) * 16;
    record.tiles = (record.tiles as unknown[]).map((row, i) => Array.isArray(row) && (row.length === ANCHO_TESELA - 2 || row.length === ANCHO_TESELA - 3)
      ? [x0 + i % 16, y0 + Math.floor(i / 16), ...row] : row);
  }
  record.tiles = decodeSnapshotTileRows(record.tiles as unknown[]);
  delete record.tileEncoding;
  return value as Chunk;
}
