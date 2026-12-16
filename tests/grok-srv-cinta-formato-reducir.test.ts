/**
 * Cinta del servidor: CNT2, reducción por nivel, espejo de teselas y vista del fotograma.
 *
 * Recorre ida y vuelta, lecturas parciales y entradas adversarias (magic y versión
 * ajenos, longitudes cortadas, Zstd, bytes de semilla fija, `NaN`, infinitos, `-0`,
 * prototipos y métodos propios, coordenadas fuera de rango, anillo y sobres rotos).
 * No deja archivos: todo el códec y la vista viven en memoria.
 */
import assert from 'node:assert/strict';
import { serialize } from 'node:v8';
import test from 'node:test';
import { isDeepStrictEqual } from 'node:util';
import { crc32 } from 'node:zlib';
import { claveDeTexto, claveTesela, EspejoTeselas } from '../src/server/cinta/espejo-teselas.js';
import {
  clientDelta, codificarBloque, codificarBloquePorPartes, cotaIndiceBloque, crearCodificadorBloque,
  decodificarBloque, indiceCoincide, leerIndiceBloque, leerLotesVisibles, leerMarcoJson, lineaTesela,
  prepararBloque, sectoresVisibles, verificarBloque, verificarBloqueLeido,
} from '../src/server/cinta/formato.js';
import {
  cuantizadaIgual, cuantizarTeselaCinta, listaLlana, NIVEL_CONSERVA, reducidaIgual, reducir,
  reducirTesela, sinMetodosPropios, teselaIgual,
} from '../src/server/cinta/reducir.js';
import { estadoVista, fotogramaAVista, leerFotograma } from '../src/server/cinta/vista.js';
import { DESCRIPCION_NIVEL, type Nivel } from '../src/shared/cinta.js';
import type { ChemicalFormulaView } from '../src/shared/chemistry.js';
import {
  CONTROL_ENLACE_BYTES, disposicion, enlaceCinta, ESQUEMA_CELDA, ESQUEMA_ORGANISMO,
  RANURA_F64, RANURA_I32, regionesRanura, SERIE_CAMPOS,
  type EnlaceCinta, type Fotograma,
} from '../src/shared/fotograma.js';
import { ClaseSustancia, type SustanciaVista } from '../src/shared/materia.js';
import type { TapeClientDelta } from '../src/shared/tape-delta.js';
import type { TechnologyView } from '../src/shared/technology.js';
import {
  PROTOCOL_VERSION, type AnimalView, type ChronicleEvent, type PersonView, type Tile, type Viewport,
  type WorldStats, type WorldView,
} from '../src/shared/types.js';
import type { LoteVisible } from '../src/shared/vistas-v23.js';
import { ACTIONS } from '../src/world/animals.js';
import { Clase } from '../src/world/motor/contratos.js';
import {
  ACCIONES_PERSONA_FOTOGRAMA, type SucesoFotograma, type SucesosFotogramaDirectos,
} from '../src/world/motor/fotograma.js';
import { phaseAt } from '../src/world/mundo/crear.js';
import { TICKS_PER_DAY } from '../src/world/mundo/tipos.js';
import { VIEW_EVENTS } from '../src/world/proyeccion.js';
import { PAGE_CELLS, PAGE_SIDE } from '../src/world/soa/region.js';

const CHICO = 2 ** 14;
const GRANDE = 2 ** 25;
const UMBRAL_INDICE = 15 * 1024 ** 2;
const org = disposicion(ESQUEMA_ORGANISMO);
const cel = disposicion(ESQUEMA_CELDA);
const accionReposo = ACCIONES_PERSONA_FOTOGRAMA.indexOf('rest');
const accionPasto = ACTIONS.indexOf('graze');

const alCable = (valor: unknown): unknown => JSON.parse(JSON.stringify(valor));
const lectorDe = (datos: Buffer) => (offset: number, bytes: number): Buffer => datos.subarray(offset, offset + bytes);

function firmarIndice(datos: Buffer): void {
  const bytesIndice = datos.readUInt32LE(29);
  const crc = crc32(datos.subarray(33, 33 + bytesIndice), crc32(datos.subarray(29, 33), crc32(datos.subarray(0, 25))));
  datos.writeUInt32LE(crc >>> 0, 25);
}

/** Mulberry32. La misma semilla reproduce los mismos bytes. */
function mulberry32(semilla: number): () => number {
  let a = semilla >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function bytesAleatorios(rng: () => number, n: number): Buffer {
  const datos = Buffer.alloc(n);
  for (let i = 0; i < n; i++) datos[i] = Math.floor(rng() * 256);
  return datos;
}

function vista(tick: number, extra: Partial<WorldView> = {}): WorldView {
  return {
    version: PROTOCOL_VERSION, sequence: tick, tick, day: 1, phase: 'day', weather: 'clear',
    width: 8, height: 8, tiles: [], people: [], places: [], events: [], memories: [],
    ...extra,
  };
}

function tesela(x: number, y: number, extra: Partial<Tile> = {}): Tile {
  return { x, y, terrain: 'meadow', moisture: 0.4, vegetation: 0.5, food: 0.25, ...extra };
}

function persona(id: string, x: number, y: number, extra: Partial<PersonView> = {}): PersonView {
  return {
    id, name: id, role: 'neighbor', x, y, color: '#fff', action: 'rest', reason: 'quieto',
    energy: 0.8, hunger: 0.1, fatigue: 0.2, need: 'agua', recentMemory: null, thirst: 0.3, health: 0.9,
    ...extra,
  };
}

function animal(id: string, x: number, y: number, species: AnimalView['species'] = 'hare'): AnimalView {
  return {
    id, species, x, y, action: 'roam', reason: 'pasa', hunger: 0.2, thirst: 0.2, energy: 0.8,
    fatigue: 0.1, health: 0.9, generation: 2, parents: ['p'],
    genes: { speed: 1, perception: 1, metabolism: 1, carnivory: 0, waterEfficiency: 1, camouflage: 1 },
    age: 10, morphology: { caution: 0.2, size: 0.4, coat: 0.5, defense: 0.1 },
  };
}

function stats(population: number, census = false): WorldStats {
  return {
    population, meanEnergy: 0, meanHunger: 0, meanFatigue: 0, meanThirst: 0,
    materials: { wood: 0, stone: 0 }, actions: {}, biomes: {}, features: {}, totals: {}, generations: {},
    history: [], scope: 'active-regions', wildlife: {}, freshWater: 0, cultivatedTiles: 0, trailTiles: 0,
    ...(census ? { census: { neighbors: population, identities: 0, protectedCount: 0,
      lifeStage: { juvenile: 0, adult: population, senescent: 0, unknown: 0 } } } : {}),
  };
}

function dinamica(attempts: number): TechnologyView['dynamics'] {
  return {
    attempts, failures: 0, recipes: 0, products: 0, generations: 0, toolUses: 0, observedUtility: 0,
    shared: 0, importedMass: 0, productMass: 0, residueMass: 0, massError: 0, work: 0, energy: 0,
    programDiversity: 0, functionalDiversity: 0, reusedProducts: 0, historyDropped: 0, estateLostMass: 0,
  };
}

function tecnica(attempts: number, knowledge?: TechnologyView['knowledge']): TechnologyView {
  const caps = { cutting: 0, storage: 0, insulation: 0, cultivation: 0, binding: 0, abrasion: 0 };
  return {
    recipes: [{ id: 'r', name: 'r', generation: 0, capacities: caps }], items: [],
    dynamics: dinamica(attempts),
    budgets: { maxRecipes: 1, maxSteps: 1, maxInputs: 1, maxItems: 1, maxHistory: 1, maxGeneration: 1, maxMassPerInput: 1 },
    ...(knowledge ? { knowledge } : {}),
  };
}

function lote(x: number, y: number): LoteVisible {
  return { x, y, rol: 'fuego', forma: 0, principal: 1, masa: 1, T: 300 };
}

function evento(id: string, text: string, kind: ChronicleEvent['kind'] = 'pause'): ChronicleEvent {
  return { id, tick: 1, kind, actors: [], text, cause: 'c', source: 'simulation' };
}

function sustancia(id: number): SustanciaVista {
  return {
    id, clase: ClaseSustancia.Molecula, atomos: [1, 0], enlaces: [1, 2], masa: 18,
    prop: { r: 1, dMedia: 1, tFusion: 1, tEbullicion: 2, qOxidacion: 1, dureza: 0, tenacidad: 0,
      flexibilidad: 0, polaridad: 0, densidad: 1, color: 0xff },
  };
}

function empacar(registros: readonly unknown[]): Buffer {
  const partes = registros.map(registro => {
    const cuerpo = serialize(registro);
    const cabecera = Buffer.alloc(4);
    cabecera.writeUInt32LE(cuerpo.length);
    return Buffer.concat([cabecera, cuerpo]);
  });
  return Buffer.concat(partes);
}

function volcar(anillo: Uint8Array, datos: Buffer, desde: number): number {
  for (let i = 0; i < datos.length; i++) anillo[(desde + i) % anillo.length] = datos[i]!;
  return desde + datos.length;
}

test('lineaTesela, bloques vacíos y varios deltas coinciden entre los tres codificadores', () => {
  const t = tesela(2, -3, { biome: 'forest' });
  assert.equal(lineaTesela(t), `2,-3:${JSON.stringify(t)}`);
  const base = vista(0, { tiles: [t, tesela(4, 4)], people: [persona('a', 1, 1)] });
  const medio = vista(4, { tiles: [tesela(4, 4, { food: 0.9 })], people: [persona('a', 6, 1, { reason: 'camina' })] });
  const fin = vista(8, { tiles: [], people: [] });
  const deltas = [clientDelta(base, medio), clientDelta(medio, fin)];
  const solo = codificarBloque(0, base, []);
  assert.deepEqual(decodificarBloque(solo).deltas, []);
  assert.equal(verificarBloque(solo).fotogramas, 1);
  assert.deepEqual(decodificarBloque(solo).baseFrame, alCable(base));
  const datos = codificarBloque(2, base, deltas);
  const partes: Buffer[] = [];
  const porPartes = codificarBloquePorPartes(2, base, deltas, parte => { partes.push(parte); });
  assert.deepEqual(Buffer.concat([porPartes.indice, ...partes], porPartes.bytes), datos);
  const listo = prepararBloque(2, base, deltas);
  assert.deepEqual(listo(), datos);
  assert.deepEqual(listo(0), datos);
  const leido = decodificarBloque(datos);
  assert.deepEqual(verificarBloque(datos), { nivel: 2, t0: 0, t1: 8, fotogramas: 3, crc: leido.crc });
  assert.deepEqual(verificarBloqueLeido(lectorDe(datos), datos.length), verificarBloque(datos));
  assert.deepEqual(leido.baseFrame, alCable(base));
  assert.deepEqual(leido.deltas, alCable(deltas));
  const movido = decodificarBloque(listo(100));
  assert.equal(movido.t0, 100);
  assert.equal(movido.t1, 108);
  assert.equal(movido.baseFrame.tick, 100);
  assert.equal(movido.baseFrame.sequence, base.sequence);
  assert.equal(movido.deltas[1]!.tick, 108);
  assert.throws(() => listo(-1), /Tick/);
  assert.throws(() => prepararBloque(0, base, deltas)(Number.MAX_SAFE_INTEGER), /Tick/);
  assert.throws(() => codificarBloque(5 as Nivel, base, []), /Nivel o tick/);
  assert.throws(() => codificarBloque(0, vista(-1), []), /Nivel o tick/);
  assert.throws(() => codificarBloque(0, base, [clientDelta(base, base)]), /orden/);
});

test('el codificador usa las líneas pedidas, se cierra dos veces y un tick repetido lo deja inutilizable', () => {
  const t = tesela(3, 4);
  const linea = lineaTesela({ ...t, food: 0.99 });
  const partes: Buffer[] = [];
  const cod = crearCodificadorBloque(0, vista(0, { tiles: [t] }), parte => { partes.push(parte); }, [linea]);
  const primera = cod.cerrar();
  assert.deepEqual(cod.cerrar(), primera);
  const datos = Buffer.concat([primera.indice, ...partes], primera.bytes);
  assert.equal(decodificarBloque(datos).baseFrame.tiles[0]!.food, 0.99);
  assert.throws(() => cod.agregar(clientDelta(vista(0), vista(4))), /Estado del codificador/);

  const caidas: Buffer[] = [];
  const roto = crearCodificadorBloque(0, vista(0, { tiles: [t, tesela(1, 1)] }), parte => { caidas.push(parte); }, ['no-es-linea']);
  const cerrado = roto.cerrar();
  const recuperado = decodificarBloque(Buffer.concat([cerrado.indice, ...caidas], cerrado.bytes));
  assert.deepEqual(recuperado.baseFrame.tiles.map(fila => fila.x), [3, 1]);

  const malas: Buffer[] = [];
  const malo = crearCodificadorBloque(0, vista(0, { tiles: [t] }), parte => { malas.push(parte); }, ['3,4:{']);
  const cierreMalo = malo.cerrar();
  assert.throws(() => decodificarBloque(Buffer.concat([cierreMalo.indice, ...malas], cierreMalo.bytes)));

  const partesDelta: Buffer[] = [];
  const conDelta = crearCodificadorBloque(0, vista(0, { tiles: [t] }), parte => { partesDelta.push(parte); });
  const parche = clientDelta(vista(0, { tiles: [t] }), vista(4, { tiles: [tesela(8, 8)] }));
  conDelta.agregar(parche, [lineaTesela(tesela(8, 8, { food: 0.11 }))]);
  const cerradoDelta = conDelta.cerrar();
  const delta = decodificarBloque(Buffer.concat([cerradoDelta.indice, ...partesDelta], cerradoDelta.bytes)).deltas[0]!;
  assert.equal(delta.tilesPatch?.[0]?.food, 0.11);
  const fallido = crearCodificadorBloque(1, vista(4), () => undefined);
  assert.throws(() => fallido.agregar(clientDelta(vista(4), vista(4))), /orden/);
  assert.throws(() => fallido.cerrar(), /Estado del codificador/);
});

test('clientDelta arma parciales, bajas, orden, técnica, estadísticas y sucesos', () => {
  const previa = persona('a', 1, 2, { specialty: 'tela' });
  const base = vista(0, {
    tiles: [tesela(0, 0), tesela(1, 0), tesela(2, 0)],
    people: [previa, persona('b', 3, 3)],
    animals: [animal('h', 1, 1)],
    pauseReason: 'pausa',
    stats: stats(2, true),
    technology: tecnica(1, [{ actorId: 'a', recipeIds: ['r'] }]),
    events: [evento('e1', 'uno'), evento('e2', 'dos')],
  });
  const igual = clientDelta(base, { ...base, tick: 4, sequence: 4 });
  assert.equal(igual.tilesPatch, undefined);
  assert.equal(igual.peoplePatch, undefined);
  assert.equal(igual.unset, undefined);
  assert.equal(igual.newEvents, undefined);

  const sinOficio = persona('a', 9, 2);
  const siguiente = vista(4, {
    tiles: [tesela(0, 0), tesela(2, 0), tesela(1, 0, { food: 0.8 })],
    people: [persona('b', 3, 3), sinOficio],
    pauseReason: undefined,
    stats: stats(4),
    technology: tecnica(5),
    events: [evento('e2', 'dos'), evento('e1', 'cambió'), evento('e3', 'tres', 'birth')],
  });
  const delta = clientDelta(base, siguiente);
  assert.deepEqual(delta.removedTiles, ['1,0']);
  assert.deepEqual(delta.tilesPatch?.map(fila => [fila.x, fila.food]), [[1, 0.8]]);
  assert.deepEqual(delta.peoplePatch?.removed, []);
  assert.deepEqual(delta.peoplePatch?.order, ['b', 'a']);
  const parcial = delta.peoplePatch?.upserts[0];
  assert.ok(parcial && '_p' in parcial);
  assert.equal(parcial.x, 9);
  assert.deepEqual(parcial._u, ['specialty']);
  assert.ok(delta.unset?.includes('animals'));
  assert.ok(delta.unset?.includes('pauseReason'));
  assert.equal(delta.statsPatch?.set.population, 4);
  assert.deepEqual(delta.statsPatch?.unset, ['census']);
  assert.equal(delta.techPatch?.unsetKnowledge, true);
  assert.equal(delta.techPatch?.dynamics?.attempts, 5);
  assert.equal(delta.technology, undefined);
  assert.deepEqual(delta.newEvents?.map(item => item.id), ['e1', 'e3']);
  assert.deepEqual(delta.eventOrder, ['e2', 'e1', 'e3']);

  const alta = clientDelta(vista(0), vista(0, { animals: [animal('z', 2, 2)], technology: tecnica(0), stats: stats(1) }));
  assert.equal(alta.animalsPatch?.upserts.length, 1);
  assert.equal(alta.animalsPatch?.removed.length, 0);
  assert.equal(alta.technology?.dynamics.attempts, 0);
  assert.equal(alta.techPatch, undefined);
  assert.equal(alta.stats?.population, 1);
  assert.equal(alta.statsPatch, undefined);

  const ida = codificarBloque(0, base, [delta]);
  assert.deepEqual(decodificarBloque(ida).deltas[0], alCable(delta));
  const nan = vista(0, { people: [persona('n', Number.NaN, 1)], tiles: [tesela(0, 0, { moisture: -0 })] });
  const infinito = vista(4, { people: [persona('n', Number.POSITIVE_INFINITY, 1)], tiles: [tesela(0, 0, { moisture: Number.POSITIVE_INFINITY })] });
  const bloqueRaro = codificarBloque(0, nan, [clientDelta(nan, infinito)]);
  assert.deepEqual(decodificarBloque(bloqueRaro).baseFrame, alCable(nan));
  assert.equal(decodificarBloque(bloqueRaro).baseFrame.tiles[0]!.moisture, 0);
});

test('la cota del índice admite parciales y se niega al pasar el umbral de sectores', () => {
  const base = vista(0, { people: [persona('p', 0, 0)] });
  const cota = cotaIndiceBloque(base);
  const parcial: TapeClientDelta = {
    tick: 4, sequence: 4, day: 1, phase: 'day', weather: 'clear',
    peoplePatch: { upserts: [{ id: 'p', _p: 1 as const, x: 0 }], removed: [] },
  };
  const upsert = parcial.peoplePatch!.upserts[0]!;
  let parciales = true;
  for (let i = 0; i < 200_000; i++) {
    if ('_p' in upsert) upsert.x = i * 64;
    parciales = cota(parcial);
  }
  assert.equal(parciales, true);
  assert.equal(cotaIndiceBloque(vista(0))({
    tick: 4, sequence: 4, day: 1, phase: 'day', weather: 'clear', removedTiles: ['NaN,1', '1,2,3', 'no-coma'],
  }), true);

  const t = tesela(0, 0);
  const delta: TapeClientDelta = { tick: 4, sequence: 4, day: 1, phase: 'day', weather: 'clear', tilesPatch: [t] };
  const crecer = cotaIndiceBloque(vista(0));
  let acepta = true;
  let llamadas = 0;
  while (acepta && llamadas < 300_000) {
    t.x = llamadas * 64;
    acepta = crecer(delta);
    llamadas += 1;
  }
  assert.equal(acepta, false);
  assert.equal(llamadas, 194_181);
  assert.ok(36 + 81 * 194_180 <= UMBRAL_INDICE);
  assert.ok(36 + 81 * 194_181 > UMBRAL_INDICE);
});

test('un bloque sano rechaza magic, versión, ticks, índice, partes y lecturas cortas', () => {
  const base = vista(2, { pauseReason: 'comprimible '.repeat(800), tiles: [tesela(0, 0), tesela(80, 3)] });
  const datos = codificarBloque(0, base, [clientDelta(base, vista(6, { pauseReason: base.pauseReason, tiles: [tesela(80, 3)] }))]);
  const indice = leerIndiceBloque(lectorDe(datos), datos.length);
  assert.equal(indiceCoincide(lectorDe(datos), indice), true);
  const tocado = Buffer.from(datos);
  const parte = indice.marcos[0]!.partes[0]!;
  tocado[parte.offset] = tocado[parte.offset]! ^ 1;
  assert.equal(indiceCoincide(lectorDe(tocado), indice), true);
  assert.throws(() => verificarBloque(tocado), /CRC32/);

  const magic = Buffer.from(datos);
  magic.write('XXXX', 0);
  assert.equal(indiceCoincide(lectorDe(magic), indice), false);
  assert.throws(() => verificarBloque(magic), /Cabecera/);
  assert.throws(() => verificarBloque(Buffer.alloc(0)), /Tamaño de bloque/);
  assert.throws(() => verificarBloque(Buffer.from('CNT2')), /Tamaño de bloque/);
  assert.throws(() => verificarBloque(datos.subarray(0, 32)), /Tamaño de bloque/);
  assert.throws(() => verificarBloque(datos.subarray(0, datos.length - 1)), /CNT2/);

  let lecturas = 0;
  assert.throws(() => leerIndiceBloque(() => { lecturas += 1; return Buffer.alloc(0); }, 32), /Tamaño de bloque/);
  assert.equal(lecturas, 0);
  assert.throws(() => leerIndiceBloque(() => Buffer.alloc(0), 100), /Cabecera/);
  assert.throws(() => leerIndiceBloque(() => Buffer.from('CNT2'), 80), RangeError);

  const version = Buffer.from(datos);
  version[4] = 9;
  firmarIndice(version);
  assert.throws(() => verificarBloque(version), /Metadatos/);
  const ceroMarcos = Buffer.from(datos);
  ceroMarcos.writeUInt32LE(0, 5);
  firmarIndice(ceroMarcos);
  assert.throws(() => leerIndiceBloque(lectorDe(ceroMarcos), ceroMarcos.length), /Metadatos/);
  const ticks = Buffer.from(datos);
  ticks.writeDoubleLE(9, 9);
  ticks.writeDoubleLE(1, 17);
  firmarIndice(ticks);
  assert.throws(() => leerIndiceBloque(lectorDe(ticks), ticks.length), /Metadatos/);

  const indiceCorto = Buffer.from(datos);
  indiceCorto.writeUInt32LE(3, 29);
  assert.throws(() => leerIndiceBloque(lectorDe(indiceCorto), indiceCorto.length), /Tamaño de índice/);
  const indiceMinimo = Buffer.from(datos);
  indiceMinimo.writeUInt32LE(4, 29);
  firmarIndice(indiceMinimo);
  assert.throws(() => leerIndiceBloque(lectorDe(indiceMinimo), indiceMinimo.length), /Índice/);

  const tickMarco = Buffer.from(datos);
  const offsetTick = 33 + 4 + 33 * indice.sectores.length;
  tickMarco.writeDoubleLE(indice.t0 + 1, offsetTick);
  firmarIndice(tickMarco);
  assert.throws(() => leerIndiceBloque(lectorDe(tickMarco), tickMarco.length), /Índice de fotograma/);

  const comprimida = indice.marcos.flatMap(m => m.partes).find(p => p.bytes + 1 < p.crudos);
  assert.ok(comprimida);
  let cursorParte = offsetTick;
  let offsetCrudos = -1;
  for (const marco of indice.marcos) {
    cursorParte += 16;
    for (const candidata of marco.partes) {
      if (candidata === comprimida) offsetCrudos = cursorParte + 8;
      cursorParte += 16;
    }
  }
  assert.ok(offsetCrudos > 0);
  const crudo = Buffer.from(datos);
  crudo.writeUInt32LE(comprimida.crudos + 1, offsetCrudos);
  firmarIndice(crudo);
  assert.throws(() => decodificarBloque(crudo), /Longitud descomprimida/);
  const estrecho = Buffer.from(datos);
  estrecho.writeUInt32LE(comprimida.bytes + 1, offsetCrudos);
  firmarIndice(estrecho);
  let codigo: string | undefined;
  try {
    decodificarBloque(estrecho);
  } catch (error: unknown) {
    if (typeof error === 'object' && error !== null && 'code' in error && typeof error.code === 'string') codigo = error.code;
  }
  assert.equal(codigo, 'ERR_BUFFER_TOO_LARGE');

  assert.throws(() => verificarBloqueLeido((offset, bytes) => {
    const trozo = datos.subarray(offset, offset + bytes);
    return offset > indice.bytesIndice ? trozo.subarray(0, Math.max(0, trozo.length - 1)) : trozo;
  }, datos.length), /CRC32/);
});

test('bytes aleatorios de semilla fija y cada bit volteado de un bloque sano son CNT2 inválido', () => {
  const rng = mulberry32(0xc1a7a);
  for (const largo of [0, 1, 32, 33, 34, 100, 256, 1024]) {
    assert.throws(() => verificarBloque(bytesAleatorios(rng, largo)), /CNT2/, `largo ${largo}`);
  }
  for (let i = 0; i < 16; i++) {
    const largo = Math.floor(rng() * 400);
    assert.throws(() => verificarBloque(bytesAleatorios(rng, largo)), /CNT2/);
  }
  const sano = codificarBloque(4, vista(0, { tiles: [tesela(-3, 5)] }), []);
  for (let k = 0; k < 48; k++) {
    const copia = Buffer.from(sano);
    const i = Math.floor(rng() * copia.length);
    copia[i] = copia[i]! ^ (1 + Math.floor(rng() * 255));
    assert.throws(() => verificarBloque(copia), /CNT2/);
  }
});

test('sectores, lotes y lectura parcial respetan la cámara y pueden omitir los lotes', () => {
  const refugio = {
    id: 's', x: 1, y: 1, name: 'Casa', blueprintId: 'b', components: [], condition: 1, water: 0, food: 0,
    uses: 0, builtAt: 0, builderId: null, footprint: { width: 2 as const, height: 1 as const },
    cells: [{ x: 1, y: 1 }, { x: 2, y: 1 }],
  };
  const base = vista(0, {
    tiles: [tesela(63, 0), tesela(-70, 2), tesela(-10, 2)],
    people: [persona('p', 63, 0)],
    structures: [refugio],
    lotes: [lote(1, 2), lote(9, 2), lote(1, 9)],
  });
  const lejos = { ...refugio, x: 200, cells: [{ x: 200, y: 1 }, { x: 201, y: 1 }] };
  const delta = clientDelta(base, vista(4, { ...base, tick: 4, structures: [lejos] }));
  const datos = codificarBloque(0, base, [delta]);
  const indice = leerIndiceBloque(lectorDe(datos), datos.length);
  const camaraCerca: Viewport = { x: 64, y: 0, width: 1, height: 1 };
  const cerca = JSON.parse(leerMarcoJson(indice, 0, lectorDe(datos), sectoresVisibles(indice, camaraCerca))) as WorldView;
  assert.equal(cerca.tiles.length, 0);
  assert.equal(cerca.people.length, 1);
  const oeste: Viewport = { x: -20, y: 0, width: 30, height: 8 };
  const alOeste = JSON.parse(leerMarcoJson(indice, 0, lectorDe(datos), sectoresVisibles(indice, oeste))) as WorldView;
  // El sector 0 (x 0..63) solapa la cámara en [0, 10); -70 cae en el sector -2, fuera.
  assert.deepEqual(alOeste.tiles.map(fila => fila.x).sort((a, b) => a - b), [-10, 63]);
  const camaraLejos: Viewport = { x: 200, y: 0, width: 16, height: 16 };
  const baseLejos = JSON.parse(leerMarcoJson(indice, 0, lectorDe(datos), sectoresVisibles(indice, camaraLejos))) as WorldView;
  assert.equal(baseLejos.structures?.[0]?.id, 's');
  const fuera: Viewport = { x: 200, y: 500, width: 16, height: 16 };
  const baseFuera = JSON.parse(leerMarcoJson(indice, 0, lectorDe(datos), sectoresVisibles(indice, fuera))) as WorldView;
  assert.deepEqual(baseFuera.structures, []);

  const recibidos: string[] = [];
  const sinLotes = JSON.parse(leerMarcoJson(indice, 0, lectorDe(datos), new Set([0]), undefined, {
    diferirLotes: json => { recibidos.push(typeof json === 'string' ? json : json.toString('utf8')); },
  })) as WorldView;
  assert.deepEqual(sinLotes.lotes, []);
  assert.equal(recibidos.length, 1);
  assert.deepEqual(leerLotesVisibles(recibidos[0]!, { x: 0, y: 0, width: 8, height: 8 }), [lote(1, 2)]);
  assert.deepEqual(leerLotesVisibles(recibidos[0]!, { x: 50, y: 50, width: 1, height: 1 }), []);
  const jsonLotes = JSON.stringify([lote(0, 0), lote(8, 0), lote(1, 8)]);
  assert.deepEqual(leerLotesVisibles(jsonLotes, { x: 0, y: 0, width: 8, height: 8 }), [lote(0, 0)]);
  assert.deepEqual(leerLotesVisibles('[]', { x: 0, y: 0, width: 1, height: 1 }), []);
  assert.deepEqual(leerLotesVisibles('[{"x":1,"y":2,"x":3}]', { x: 0, y: 0, width: 1, height: 1 }), [{ x: 3, y: 2 }]);
  assert.throws(() => leerLotesVisibles('[{', { x: 0, y: 0, width: 1, height: 1 }), SyntaxError);

  const flags: boolean[] = [];
  const vistas: string[] = [];
  leerMarcoJson(indice, 1, lectorDe(datos), sectoresVisibles(indice, camaraLejos), (x, y, json) => {
    vistas.push(`${x},${y}:${json}`);
  }, {
    diferirLotes: () => undefined,
    lineasParte: (parte, decodificar, sinLote) => {
      flags.push(sinLote && parte.sector === 0);
      return decodificar();
    },
  });
  assert.equal(flags.filter(Boolean).length, 1);
  assert.deepEqual(vistas, []);
  const soloGlobal = JSON.parse(leerMarcoJson(indice, 0, lectorDe(datos), new Set([0]))) as WorldView;
  assert.equal(soloGlobal.tiles.length, 0);
  assert.equal(soloGlobal.people.length, 0);
  assert.equal(soloGlobal.version, PROTOCOL_VERSION);
});

test('cuantizar conserva no finitos y -0, y redondea centésimas, pavimento y materia', () => {
  assert.equal(isDeepStrictEqual(NIVEL_CONSERVA, DESCRIPCION_NIVEL), true);
  const limpia = tesela(1, 2, { paved: 0, T: 300, mat: [[1, 0.5]] });
  assert.equal(cuantizarTeselaCinta(limpia), limpia);
  assert.equal(Object.is(cuantizarTeselaCinta(tesela(0, 0, { moisture: -0 })).moisture, -0), true);
  const nan = tesela(0, 0, { moisture: Number.NaN });
  assert.equal(cuantizarTeselaCinta(nan), nan);
  const infinita = tesela(0, 0, { moisture: Number.POSITIVE_INFINITY, T: Number.NEGATIVE_INFINITY, mat: [[1, Number.NaN]] });
  assert.equal(cuantizarTeselaCinta(infinita), infinita);

  const sucia = tesela(3, 4, { vegetation: 0.333, paved: 0.004, T: 300.24, mat: [[7, 0.335], [8, 0.5]] });
  const q = cuantizarTeselaCinta(sucia);
  assert.equal(sucia.vegetation, 0.333);
  assert.equal(q.vegetation, 0.33);
  assert.equal(Object.hasOwn(q, 'paved'), false);
  assert.equal(q.T, 300);
  assert.deepEqual(q.mat, [[7, 0.34], [8, 0.5]]);
  assert.equal(cuantizarTeselaCinta(q), q);
  assert.equal(Object.hasOwn(cuantizarTeselaCinta(tesela(0, 0, { paved: 0.006 })), 'paved'), true);
  assert.equal(cuantizarTeselaCinta(tesela(0, 0, { paved: 0.006 })).paved, 0.01);
  assert.equal(Object.hasOwn(cuantizarTeselaCinta(tesela(0, 0, { paved: -0.001 })), 'paved'), false);
  assert.equal(Object.hasOwn(cuantizarTeselaCinta(tesela(0, 0, { paved: -0 })), 'paved'), true);
  const rara = Object.assign(Object.create({ marca: true }) as Tile, tesela(4, 5, { vegetation: 0.339 }));
  assert.equal(Object.getPrototypeOf(cuantizarTeselaCinta(rara)), Object.prototype);
});

test('listaLlana y sinMetodosPropios rechazan huecos, prototipos y métodos propios', () => {
  assert.equal(listaLlana([]), true);
  assert.equal(listaLlana([1, 'a', null, -0]), true);
  assert.equal(listaLlana('no'), false);
  assert.equal(listaLlana({ length: 0 }), false);
  const hueco = [1, 2, 3];
  delete hueco[1];
  assert.equal(listaLlana(hueco), false);
  const extra = Object.assign([1, 2], { sobra: 3 });
  assert.equal(listaLlana(extra), false);
  const conJson = [1, 2];
  Object.defineProperty(conJson, 'toJSON', { value: () => [9] });
  assert.equal(listaLlana(conJson), false);
  const conSimbolo = [1];
  Object.defineProperty(conSimbolo, Symbol('s'), { value: 1 });
  assert.equal(listaLlana(conSimbolo), false);
  class Lista extends Array<number> {}
  assert.equal(listaLlana(new Lista(1, 2)), false);

  assert.equal(sinMetodosPropios([]), true);
  assert.equal(sinMetodosPropios({}), true);
  for (const clave of ['map', 'some', 'constructor'] as const) {
    const propio: object = [];
    Object.defineProperty(propio, clave, { value: () => undefined });
    assert.equal(sinMetodosPropios(propio), false);
  }
  const iterable: object = {};
  Object.defineProperty(iterable, Symbol.iterator, { value: () => undefined });
  assert.equal(sinMetodosPropios(iterable), false);
});

test('los comparadores coinciden con la reducción real ante -0, NaN y formas raras', () => {
  const pares: [Tile | undefined, Tile][] = [
    [undefined, tesela(0, 0)],
    [tesela(0, 0), tesela(0, 0)],
    [tesela(0, 0, { moisture: 0 }), tesela(0, 0, { moisture: -0 })],
    [tesela(0, 0, { food: Number.NaN }), tesela(0, 0, { food: Number.NaN })],
    [tesela(0, 0, { food: Number.NaN }), tesela(0, 0, { food: 1 })],
    [tesela(0, 0, { moisture: Number.POSITIVE_INFINITY }), tesela(0, 0, { moisture: Number.POSITIVE_INFINITY })],
    [cuantizarTeselaCinta(tesela(1, 2, { vegetation: 0.331 })), tesela(1, 2, { vegetation: 0.334 })],
    [cuantizarTeselaCinta(tesela(1, 2, { vegetation: 0.331 })), tesela(1, 2, { vegetation: 0.34 })],
    [tesela(0, 0), tesela(0, 0, { paved: 0.004 })],
    [tesela(0, 0, { paved: 0 }), tesela(0, 0, { paved: 0.004 })],
    [tesela(0, 0, { mat: [[1, 0.33]] }), tesela(0, 0, { mat: [[1, 0.333]] })],
    [tesela(0, 0, { T: 300 }), tesela(0, 0, { T: 300.24 })],
    [tesela(0, 0, { T: 300.5 }), tesela(0, 0, { T: 300.25 })],
  ];
  for (const [previa, actual] of pares) {
    assert.equal(cuantizadaIgual(previa, actual), isDeepStrictEqual(previa, cuantizarTeselaCinta(actual)));
    assert.equal(teselaIgual(previa, actual), isDeepStrictEqual(previa, actual));
    assert.equal(reducidaIgual(1, previa, actual), isDeepStrictEqual(previa, reducirTesela(1, actual)));
    assert.equal(reducidaIgual(2, previa, actual), isDeepStrictEqual(previa, reducirTesela(2, actual)));
  }
  const mentirosa = [[1, 0.333]] as [number, number][];
  Object.defineProperty(mentirosa, 'map', { value: () => [[1, 0]] });
  const conMapa = tesela(0, 0, { mat: mentirosa });
  const guardada = tesela(0, 0, { mat: [[1, 0]] });
  assert.equal(cuantizadaIgual(guardada, conMapa), isDeepStrictEqual(guardada, cuantizarTeselaCinta(conMapa)));
  const anidada = tesela(0, 0, { mat: [[1, [2] as unknown as number]] });
  assert.equal(teselaIgual(anidada, anidada), true);
  assert.equal(teselaIgual(tesela(0, 0), anidada), isDeepStrictEqual(tesela(0, 0), anidada));
  const agujereada = tesela(0, 0, { mat: [[1, 0.5], [2, 0.333]] });
  delete (agujereada.mat as unknown[])[0];
  const qHueco = cuantizarTeselaCinta(agujereada);
  assert.notEqual(qHueco, agujereada);
  assert.equal(Object.hasOwn(qHueco.mat as object, 0), false);
  assert.deepEqual((qHueco.mat as [number, number][])[1], [2, 0.33]);
  assert.equal(cuantizadaIgual(qHueco, agujereada), isDeepStrictEqual(qHueco, cuantizarTeselaCinta(agujereada)));
  assert.equal(cuantizadaIgual(tesela(0, 0), agujereada), isDeepStrictEqual(tesela(0, 0), cuantizarTeselaCinta(agujereada)));
  const rara = Object.assign(Object.create({ marca: true }) as Tile, tesela(2, 2, { vegetation: 0.339 }));
  assert.equal(cuantizadaIgual(rara, rara), isDeepStrictEqual(rara, cuantizarTeselaCinta(rara)));
  assert.equal(teselaIgual(tesela(2, 2), rara), false);
  assert.equal(reducidaIgual(1, undefined, tesela(0, 0)), false);
  assert.equal(teselaIgual(tesela(0, 0), tesela(0, 0)), true);
});

test('reducirTesela y reducir recortan por nivel, notables y densidades sin mutar el origen', () => {
  const origen = tesela(6, 7, { biome: 'forest', moisture: 0.2, vegetation: 0.337, cultivation: 0.021 });
  assert.equal(reducirTesela(0, origen), origen);
  const l1 = reducirTesela(1, origen);
  assert.ok(l1);
  assert.notEqual(l1, origen);
  assert.equal(l1.cultivation, 0.04);
  assert.equal(l1.vegetation, 0.36);
  assert.equal(origen.vegetation, 0.337);
  const l2 = reducirTesela(2, origen);
  assert.deepEqual(l2, { x: 6, y: 7, terrain: 'meadow', biome: 'forest' });
  assert.deepEqual(reducirTesela(2, tesela(1, 1)), { x: 1, y: 1, terrain: 'meadow' });
  assert.equal(reducirTesela(3, origen), undefined);
  assert.equal(reducirTesela(4, origen), undefined);
  assert.equal(reducidaIgual(2, l2, origen), true);
  assert.equal(reducidaIgual(2, tesela(6, 7, { biome: 'forest', moisture: 1 }), origen), false);

  const padres = [1, 2];
  const genteS = persona('S', 1, 1, {
    role: 'S', communityId: null, lifeStage: 'adult', craftFocus: 'horno',
    tecnicaVista: {
      recetas: [{ id: 3, generacion: 1, usada: 10, padres }],
      omitidas: 4,
      proceso: { tipo: 'craft', receta: 3, paso: 1, total: 4, desde: 8, pasos: [{ op: 'calentar', texto: 'cuece' }], x: 2, y: 3 },
      intentos: 6,
    },
  });
  const gente = persona('vecina', 20, 1);
  const fauna = [animal('h', 1, 20, 'hare'), animal('z', 20, 20, 'fox')];
  const comunidad = {
    id: 'c', name: 'N', x: 0, y: 0, color: '#000', members: ['S', 'vecina'],
    culture: { sharing: 0, stewardship: 0, openness: 0 }, formedAt: 0, cooperation: 0, disputes: 0,
  };
  const porOperador = { grind: 1, wash: 0, heat: 2, bind: 0 };
  const formulas = [{ id: 'f' } as ChemicalFormulaView];
  const mundo = vista(12, {
    originX: 0, originY: -1, infinite: false, geologyKey: 3, instanceId: 'mundo',
    pauseReason: 'alto', tiles: [origen], people: [genteS, gente], animals: fauna,
    places: [{ id: 'pozo', name: 'Pozo', x: 1, y: 1, description: 'agua', gatherings: 1 }],
    events: [evento('e', 'nació', 'birth')],
    memories: [{ id: 'm', title: 't', text: 'x', source: 'sample', placeId: 'pozo' }],
    structures: [{ id: 's', x: 1, y: 1, name: 'Casa', blueprintId: 'b', components: [], condition: 1, water: 0, food: 0, uses: 0, builtAt: 0, builderId: null }],
    blueprints: [{ id: 'b', name: 'Techo', components: ['roof'], generation: 0, parents: [], inventorId: null, tick: 0, uses: 0, usefulness: 0, cost: { wood: 1, stone: 0, work: 1 } }],
    communities: [comunidad], stats: stats(2), technology: tecnica(1),
    tecnicaMundo: { tick: 12, recetasRecordadas: 2, conRecetas: 1, procesosEnCurso: 0, intentos: 3, porGeneracion: [[1, 2]] },
    chemistry: { formulas, totalFormulas: 4, totalLots: 5, maxTemperatureTier: 1, byOperator: porOperador },
  });
  const copia = structuredClone(mundo);
  assert.equal(reducir(0, mundo), mundo);
  const fino = reducir(1, mundo);
  assert.deepEqual(mundo, copia);
  assert.equal(Object.hasOwn(fino.people[0]!, 'energy'), false);
  assert.equal(fino.people[0]!.reason, 'quieto');
  assert.equal(fino.people[0]!.tecnicaVista?.proceso?.pasos.length, 0);
  assert.equal(Object.hasOwn(fino.people[0]!.tecnicaVista?.proceso ?? {}, 'x'), false);
  assert.deepEqual(fino.people[0]!.tecnicaVista?.recetas[0]?.padres, [1, 2]);
  padres.push(9);
  assert.deepEqual(fino.people[0]!.tecnicaVista?.recetas[0]?.padres, [1, 2]);
  genteS.tecnicaVista!.recetas[0]!.padres.pop();
  assert.equal(Object.hasOwn(fino.animals?.[0] ?? {}, 'hunger'), false);
  assert.equal(fino.animals?.[0]?.genes.speed, 1);
  assert.equal(fino.pauseReason, 'alto');
  assert.equal(fino.blueprints?.length, 1);

  const diario = reducir(2, mundo);
  assert.equal(diario.tiles[0]?.moisture, undefined);
  assert.equal(diario.tiles[0]?.biome, 'forest');
  assert.equal(Object.hasOwn(diario.people[0]!, 'reason'), false);
  assert.equal(diario.people[0]!.communityId, null);
  assert.equal(diario.people[0]!.lifeStage, 'adult');
  assert.equal(diario.people.length, 2);
  assert.deepEqual(diario.densidades?.map(fila => [fila.chunkX, fila.chunkY, fila.personas, fila.fauna]), [[0, 1, undefined, { hare: 1 }], [1, 1, undefined, { fox: 1 }]]);
  assert.equal(diario.pauseReason, undefined);
  assert.equal(diario.technology, undefined);
  assert.equal(diario.blueprints, undefined);
  assert.equal(diario.stats, mundo.stats);
  assert.equal(diario.tecnicaMundo, mundo.tecnicaMundo);
  assert.deepEqual(diario.chemistry?.formulas, []);
  assert.equal(diario.chemistry?.totalFormulas, 4);
  porOperador.grind = 9;
  assert.equal(diario.chemistry?.byOperator.grind, 1);
  assert.deepEqual(diario.places, []);
  assert.deepEqual(diario.events, []);
  assert.deepEqual(diario.memories, []);
  assert.equal(diario.structures?.[0]?.id, 's');
  assert.equal(diario.communities?.[0]?.members.length, 2);

  const notables = reducir(3, mundo, new Set(['S']));
  assert.deepEqual(notables.tiles, []);
  assert.deepEqual(notables.people.map(p => p.id), ['S']);
  assert.deepEqual(notables.communities?.[0]?.members, []);
  assert.equal(notables.communities?.[0]?.memberCount, 2);
  assert.deepEqual(reducir(3, mundo).people, []);
  assert.deepEqual(reducir(3, mundo, new Set(['nadie'])).people, []);
  const conCuenta = reducir(3, vista(0, { communities: [{ ...comunidad, memberCount: 9 }] }));
  assert.equal(conCuenta.communities?.[0]?.memberCount, 9);

  const grueso = reducir(4, mundo);
  assert.deepEqual(grueso.people, []);
  assert.deepEqual(grueso.densidades?.map(fila => [fila.chunkX, fila.chunkY, fila.personas ?? 0, fila.fauna ?? {}]), [
    [0, 0, 1, {}], [1, 0, 1, {}], [0, 1, 0, { hare: 1 }], [1, 1, 0, { fox: 1 }],
  ]);
  const negativos = reducir(4, vista(0, {
    people: [persona('a', -1, -1), persona('b', 0, -1), persona('c', -1, 0)], animals: [],
  }));
  assert.deepEqual(negativos.densidades?.map(fila => [fila.chunkX, fila.chunkY]), [[-1, -1], [0, -1], [-1, 0]]);
  const ceroNeg = reducir(4, vista(0, { people: [persona('z', -0, -0)], animals: [] }));
  assert.equal(Object.is(ceroNeg.densidades?.[0]?.chunkX, -0), true);
  assert.equal(Object.is(ceroNeg.densidades?.[0]?.chunkY, -0), true);
  const noNum = reducir(4, vista(0, { people: [persona('n', Number.NaN, 0)], animals: [] }));
  assert.equal(noNum.densidades?.[0]?.chunkX, Number.NaN);
  const infinito = reducir(4, vista(0, { people: [persona('i', Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY)], animals: [] }));
  assert.equal(infinito.densidades?.[0]?.chunkX, Number.POSITIVE_INFINITY);
  assert.equal(infinito.densidades?.[0]?.chunkY, Number.NEGATIVE_INFINITY);
});

test('la clave de tesela separa el rango chico, el grande y el texto', () => {
  const chica = (x: number, y: number): number => (y + CHICO) * 2 ** 15 + (x + CHICO);
  const grande = (x: number, y: number): number => 2 ** 30 + (y + GRANDE) * 2 ** 26 + (x + GRANDE);
  assert.equal(claveTesela(0, 0), chica(0, 0));
  assert.equal(claveTesela(-CHICO, CHICO - 1), chica(-CHICO, CHICO - 1));
  assert.equal(claveTesela(CHICO - 1, CHICO - 1), 2 ** 30 - 1);
  assert.equal(claveTesela(CHICO, 0), grande(CHICO, 0));
  assert.equal(claveTesela(-GRANDE, -GRANDE), 2 ** 30);
  assert.equal(claveTesela(-GRANDE, GRANDE - 1), grande(-GRANDE, GRANDE - 1));
  assert.equal(claveTesela(GRANDE, 0), `${GRANDE},0`);
  assert.equal(claveTesela(-GRANDE - 1, 0), `${-GRANDE - 1},0`);
  assert.equal(claveTesela(1.5, -2), '1.5,-2');
  assert.equal(claveTesela(Number.NaN, 1), 'NaN,1');
  assert.equal(claveTesela(Number.POSITIVE_INFINITY, 0), 'Infinity,0');
  assert.equal(claveTesela(-0, -0), claveTesela(0, 0));
  assert.equal(typeof claveTesela(0, 0), 'number');
  assert.equal(typeof claveTesela(CHICO, 0), 'number');
  assert.equal(claveDeTexto('0,0'), claveTesela(0, 0));
  assert.equal(claveDeTexto(`${CHICO},0`), claveTesela(CHICO, 0));
  assert.equal(claveDeTexto('01,0'), '01,0');
  assert.equal(claveDeTexto('0,0,1'), '0,0,1');
  assert.equal(claveDeTexto('-0,0'), '-0,0');
  assert.equal(claveDeTexto('1.0,2'), '1.0,2');
  assert.equal(claveDeTexto('sin'), 'sin');
  assert.equal(claveDeTexto(''), '');
});

test('el espejo conserva orden, niveles y la separación entre clave numérica y texto', () => {
  const espejo = new EspejoTeselas();
  const nunca = () => false;
  const identidad = (t: Tile): Tile => t;
  assert.deepEqual(espejo.retirar(claveTesela(0, 0)), { final: undefined, niveles: 0 });
  assert.deepEqual(espejo.parche(0), []);
  espejo.ingresar(claveTesela(0, 0), tesela(0, 0), nunca, identidad);
  espejo.ingresar(claveTesela(1, 0), tesela(1, 0), nunca, identidad);
  espejo.ingresar(claveTesela(0, 0), tesela(0, 0, { food: 0.9 }), nunca, identidad);
  assert.equal(espejo.tamano, 2);
  assert.deepEqual(espejo.valores(0).map(t => t.x), [0, 1]);
  assert.equal(espejo.inspeccion(0).size, 2);
  assert.equal(espejo.inspeccion(0).has('0,0'), true);
  assert.equal(espejo.inspeccion(0).has('9,9'), false);
  assert.equal(espejo.inspeccion(0, true).size, 0);
  assert.equal(espejo.inspeccion(0, true).has('0,0'), true);
  assert.deepEqual(espejo.parche(0).map(t => t.food), [0.9, 0.25]);
  assert.equal(espejo.inspeccion(0, true).has('0,0'), false);
  espejo.ingresar(claveTesela(0, 0), tesela(0, 0), () => true, identidad);
  assert.equal(espejo.inspeccion(0, true).has('0,0'), false);
  espejo.ingresar(claveTesela(0, 0), tesela(0, 0), nunca, identidad);
  assert.equal(espejo.inspeccion(0, true).has('0,0'), true);

  const niveles = new EspejoTeselas();
  niveles.ingresar(claveTesela(-2, 4), tesela(-2, 4), nunca, identidad);
  niveles.ingresar(claveTesela(1, -1), tesela(1, -1), nunca, identidad);
  const primera = niveles.parche(1, () => false, t => ({ ...t, moisture: 0.1 }));
  assert.deepEqual(primera.map(t => t.x), [-2, 1]);
  assert.deepEqual(niveles.parche(1, (grabada) => grabada !== undefined, identidad), []);
  niveles.ingresar(claveTesela(-2, 4), tesela(-2, 4, { food: 0.7 }), nunca, identidad);
  assert.equal(niveles.parche(1, () => false, t => t).length, 1);
  assert.deepEqual(niveles.valores(1).map(t => t.x), [-2, 1]);
  niveles.parche(2, () => false, t => reducirTesela(2, t)!);
  const baja = niveles.retirar(claveTesela(-2, 4));
  assert.equal(baja.final?.food, 0.7);
  assert.equal(baja.niveles, 1 | 2 | 4);
  assert.deepEqual(niveles.retirar(claveTesela(-2, 4)), { final: undefined, niveles: 0 });
  niveles.ingresar(claveTesela(-2, 4), tesela(-2, 4, { food: 0.1 }), nunca, identidad);
  assert.deepEqual(niveles.valores(0).map(t => t.x), [1, -2]);
  assert.deepEqual(niveles.valores(1).map(t => t.x), [1]);
  niveles.parche(1, () => false, identidad);
  assert.deepEqual(niveles.valores(1).map(t => t.x), [1, -2]);
  niveles.limpiar();
  assert.equal(niveles.tamano, 0);
  assert.deepEqual(niveles.valores(0), []);
  assert.deepEqual(niveles.valores(2), []);

  const tres = new EspejoTeselas();
  for (const x of [0, 1, 2]) tres.ingresar(claveTesela(x, 0), tesela(x, 0), nunca, identidad);
  tres.parche(1, () => false, identidad);
  tres.retirar(claveTesela(0, 0));
  tres.retirar(claveTesela(1, 0));
  assert.equal(tres.inspeccion(1).size, 1);
  assert.deepEqual(tres.valores(1).map(t => t.x), [2]);

  const claves = new EspejoTeselas();
  claves.ingresar('0,0', tesela(0, 0), nunca, identidad);
  claves.ingresar(claveTesela(0, 0), tesela(5, 5), nunca, identidad);
  claves.ingresar(claveTesela(GRANDE, -1), tesela(GRANDE, -1), nunca, identidad);
  claves.ingresar(claveTesela(1.5, -2), tesela(1.5, -2), nunca, identidad);
  assert.equal(claves.tamano, 4);
  assert.equal(claves.tesela('0,0')?.x, 0);
  assert.equal(claves.tesela(claveTesela(0, 0))?.x, 5);
  assert.equal(claves.inspeccion(0).has('0,0'), true);
  assert.equal(claves.tesela(claveDeTexto(`${GRANDE},-1`))?.y, -1);
  assert.equal(claves.inspeccion(0).has('1.5,-2'), true);
});

test('el espejo clona la materia compartida y congela la línea de una tesela propia', () => {
  const espejo = new EspejoTeselas();
  const original = tesela(2, 3, { vegetation: 0.123, mat: [[1, 0.5], [2, 0.25]] });
  espejo.ingresar(claveTesela(2, 3), original, () => false, cuantizarTeselaCinta);
  const guardada = espejo.tesela(claveTesela(2, 3));
  assert.ok(guardada);
  assert.equal(guardada.vegetation, 0.12);
  original.vegetation = 9;
  original.mat?.[0]?.splice(1, 1, 0.99);
  assert.equal(guardada.vegetation, 0.12);
  assert.equal(guardada.mat?.[0]?.[1], 0.5);
  const linea = espejo.parcheL0().lineas[0]!;
  guardada.food = 7;
  assert.equal(espejo.baseL0().lineas[0], linea);
  assert.equal(linea.includes('"food":0.25'), true);
  assert.notEqual(linea, lineaTesela(guardada));
  const limpia = tesela(8, 8);
  espejo.ingresar(claveTesela(8, 8), limpia, () => false, cuantizarTeselaCinta);
  assert.equal(espejo.tesela(claveTesela(8, 8)), limpia);
  limpia.food = 0.9;
  assert.equal(espejo.tesela(claveTesela(8, 8))?.food, 0.9);
  const fresca = cuantizarTeselaCinta(tesela(4, 4, { vegetation: 0.123 }));
  espejo.ingresar(claveTesela(4, 4), fresca, cuantizadaIgual, cuantizarTeselaCinta);
  espejo.parche(0);
  espejo.ingresar(claveTesela(4, 4), tesela(4, 4, { vegetation: 0.124 }), cuantizadaIgual, cuantizarTeselaCinta);
  assert.deepEqual(espejo.parche(0), []);
  espejo.ingresar(claveTesela(4, 4), tesela(4, 4, { vegetation: 0.5 }), cuantizadaIgual, cuantizarTeselaCinta);
  assert.equal(espejo.parche(0)[0]?.vegetation, 0.5);
});

const serieBase = [1, 2, 3, 4, 5, 6, 7];
interface RegionesRanura { serie: number; organismos: number; paginas: number; celdas: number; reparto: number; total: number }
interface FilaBinaria {
  uid: number; clase: number; x: number; y: number; accion: number;
  hambre: number; sed: number; energia: number; salud: number; masa: number; principal: number;
  fatiga: number; carga: number; temperatura: number; escucha: number;
}
interface PedidoMarco {
  tick: number; epoca: number; completo: boolean;
  paginas: readonly (readonly [number, number])[];
  filas: readonly FilaBinaria[];
  sucesos: readonly object[];
  serie?: readonly number[];
  saltados?: number;
  dueno?: number;
  pintar?: (sab: SharedArrayBuffer, regiones: RegionesRanura) => void;
}

function filaPersona(x: number, y: number): FilaBinaria {
  return {
    uid: 7, clase: Clase.Persona, x, y, accion: accionReposo, hambre: 51, sed: 0, energia: 255, salud: 255,
    masa: 40.25, principal: 0, fatiga: Number.NaN, carga: 1.5, temperatura: 310, escucha: 128,
  };
}

function filaAnimal(x: number, y: number): FilaBinaria {
  return {
    uid: 8, clase: Clase.Animal, x, y, accion: accionPasto, hambre: 0, sed: 0, energia: 255, salud: 128,
    masa: 3, principal: 4, fatiga: 0.1, carga: 0, temperatura: 300, escucha: 0,
  };
}

function escribirFila(sab: SharedArrayBuffer, regiones: RegionesRanura, i: number, fila: FilaBinaria): void {
  const bin = new DataView(sab);
  const b = regiones.organismos + i * org.ancho;
  const d = org.desde;
  bin.setFloat64(b + d.uid!, fila.uid, true);
  bin.setUint8(b + d.clase!, fila.clase);
  bin.setFloat32(b + d.x!, fila.x, true);
  bin.setFloat32(b + d.y!, fila.y, true);
  bin.setUint8(b + d.accion!, fila.accion);
  bin.setUint8(b + d.hambre!, fila.hambre);
  bin.setUint8(b + d.sed!, fila.sed);
  bin.setUint8(b + d.energia!, fila.energia);
  bin.setUint8(b + d.salud!, fila.salud);
  bin.setFloat32(b + d.masa!, fila.masa, true);
  bin.setUint32(b + d.principal!, fila.principal, true);
  bin.setFloat32(b + d.fatiga!, fila.fatiga, true);
  bin.setFloat32(b + d.carga!, fila.carga, true);
  bin.setFloat32(b + d.T!, fila.temperatura, true);
  bin.setUint8(b + d.escucha!, fila.escucha);
}

interface SesionVista {
  enlace: EnlaceCinta;
  anillo: Uint8Array;
  ranura: SharedArrayBuffer;
  regiones: RegionesRanura;
  cursor: number;
  entregados: number;
}

function nuevaSesion(anchoAnillo = 65536): SesionVista {
  const regiones = regionesRanura(4, 2);
  const ranura = new SharedArrayBuffer(regiones.total);
  const anillo = new SharedArrayBuffer(anchoAnillo);
  return {
    enlace: enlaceCinta({ control: new SharedArrayBuffer(CONTROL_ENLACE_BYTES), ranuras: [ranura], sucesos: anillo }),
    anillo: new Uint8Array(anillo), ranura, regiones, cursor: 0, entregados: 0,
  };
}

function publicar(sesion: SesionVista, pedido: PedidoMarco): void {
  const { ranura, regiones } = sesion;
  const i32 = new Int32Array(ranura);
  const f64 = new Float64Array(ranura);
  i32[RANURA_I32.n] = pedido.filas.length;
  i32[RANURA_I32.paginas] = pedido.paginas.length;
  i32[RANURA_I32.completo] = pedido.completo ? 1 : 0;
  i32[RANURA_I32.saltados] = pedido.saltados ?? 0;
  i32[RANURA_I32.capOrganismos] = 4;
  i32[RANURA_I32.capPaginas] = 2;
  f64[RANURA_F64.tick] = pedido.tick;
  f64[RANURA_F64.epoca] = pedido.epoca;
  const paquete = empacar(pedido.sucesos);
  const desde = sesion.cursor;
  const hasta = volcar(sesion.anillo, paquete, desde);
  sesion.cursor = hasta;
  f64[RANURA_F64.sucesosDesde] = desde;
  f64[RANURA_F64.sucesosHasta] = hasta;
  new Float64Array(ranura, regiones.serie, SERIE_CAMPOS.length).set(pedido.serie ?? serieBase);
  const pags = new Int32Array(ranura, regiones.paginas, pedido.paginas.length * 2);
  pedido.paginas.forEach(([x, y], i) => { pags[2 * i] = x; pags[2 * i + 1] = y; });
  const bin = new DataView(ranura);
  for (let i = 0; i < pedido.paginas.length * PAGE_CELLS; i++) {
    const b = regiones.celdas + i * cel.ancho;
    bin.setFloat32(b + cel.desde.T!, Number.NaN, true);
    bin.setFloat32(b + cel.desde.paved!, Number.NaN, true);
  }
  pedido.pintar?.(ranura, regiones);
  if (pedido.completo && pedido.paginas.length > 0) new Int16Array(ranura, regiones.reparto, pedido.paginas.length).fill(pedido.dueno ?? 3);
  pedido.filas.forEach((fila, i) => escribirFila(ranura, regiones, i, fila));
  Atomics.store(sesion.enlace.sucesosEscritos, 0, BigInt(hasta));
  sesion.entregados += 1;
  Atomics.store(sesion.enlace.entregados, 0, BigInt(sesion.entregados));
}

const celdaSuelo = { terrain: 'soil' as const, moisture: 0.4, vegetation: 0.1, food: 0.3 };
const pagina = Array.from({ length: PAGE_CELLS }, () => ({ ...celdaSuelo }));
const fichaPersona = {
  id: 'ada', role: 'neighbor' as const, fatigue: 0.416,
  cuerpoVisto: { masa: 32, masaAdulta: 45, reserva: 0.5, agua: 0.5, digestivo: 0, carga: 0, T: 300, principal: 12 },
};
const fichaAnimal = {
  id: 'liebre', species: 'hare' as const, fatigue: 0.2, generation: 1, parents: [] as string[],
  genes: { speed: 0.5, perception: 0.5, metabolism: 0.5, carnivory: 0.1, waterEfficiency: 0.5, camouflage: 0.5 },
  age: 57,
};

function sucesosIniciales(extra: SucesoFotograma[] = []): SucesoFotograma[] {
  return [
    { tipo: 'mundo', id: '', vista: { width: 32, height: 32, instanceId: 'prueba', originX: 0, originY: 0 } },
    { tipo: 'clima', id: '', vista: 'rain' },
    { tipo: 'pagina', id: '0,0', vista: pagina },
    { tipo: 'persona', id: '7', vista: fichaPersona },
    { tipo: 'animal', id: '8', vista: fichaAnimal },
    { tipo: 'textosPersona', uid: 7, textos: { name: 'Ada', color: '#abc', reason: 'quieta', need: 'agua', recentMemory: 'ayer', specialty: 'tela' } } as unknown as SucesoFotograma,
    { tipo: 'texto', uid: 8, campo: 'reason', valor: 'pasta' },
    { tipo: 'lugar', id: 'pozo', vista: { id: 'pozo', name: 'Pozo', x: 3, y: 4, description: 'agua', gatherings: 2 } },
    { tipo: 'cronica', evento: evento('nace', 'Nació', 'birth') },
    { tipo: 'sustancia', sustancia: sustancia(9) },
    { tipo: 'sustancia', sustancia: sustancia(2) },
    ...extra,
  ];
}

test('la vista exige el fotograma completo de su época y proyecta columnas, sucesos y reparto', () => {
  assert.equal(estadoVista(0).epoca, 0);
  assert.equal(estadoVista(-3).epoca, -3);
  assert.ok(accionReposo >= 0);
  assert.ok(accionPasto >= 0);
  const ajena = estadoVista(1);
  const sesion = nuevaSesion();
  let uso = false;
  assert.equal(leerFotograma(sesion.enlace, 0n, () => { uso = true; }), false);
  assert.equal(uso, false);
  publicar(sesion, {
    tick: 400, epoca: 1, completo: false, paginas: [[0, 0]], filas: [filaPersona(2, 3)], sucesos: sucesosIniciales(),
  });
  assert.throws(() => leerFotograma(sesion.enlace, 0n, (f, sucesos) => { fotogramaAVista(ajena, f, sucesos, 1); }), /fotograma completo/);
  assert.throws(() => fotogramaAVista({ epoca: 1 }, undefined as unknown as Fotograma, [], 1), /fotograma completo/);

  const buena = nuevaSesion();
  const estado = estadoVista(1);
  const otra = estadoVista(1);
  publicar(buena, {
    tick: 400, epoca: 1, completo: true, paginas: [[0, 0]], filas: [filaPersona(2, 3), filaAnimal(-1, 5)],
    sucesos: sucesosIniciales(), dueno: 3, saltados: 2,
    pintar: sab => {
      const bin = new DataView(sab);
      const b = buena.regiones.celdas;
      bin.setFloat32(b + cel.desde.T!, 300.5, true);
      bin.setUint32(b + cel.desde.mat0!, 7, true);
      bin.setUint8(b + cel.desde.fr0!, 128);
      bin.setFloat32(b + cel.desde.paved!, 0.5, true);
      const b1 = b + cel.ancho;
      bin.setFloat32(b1 + cel.desde.T!, Number.NaN, true);
      bin.setFloat32(b1 + cel.desde.paved!, 0, true);
    },
  });
  assert.equal(Atomics.load(buena.enlace.creditos, 0), 0);
  let corteCompleto: ReturnType<typeof fotogramaAVista> | undefined;
  assert.ok(leerFotograma(buena.enlace, 0n, (f, sucesos) => {
    assert.equal(Atomics.load(buena.enlace.sucesosLeidos, 0), BigInt(f.sucesos[1]));
    assert.equal(f.saltados, 2);
    corteCompleto = fotogramaAVista(estado, f, sucesos, 5);
    const corteAjeno = fotogramaAVista(otra, f, sucesos, 1);
    assert.notEqual(corteAjeno.vista.people, corteCompleto.vista.people);
    assert.equal(corteAjeno.vista.people[0]!.name, 'Ada');
    assert.throws(() => fotogramaAVista(estadoVista(2), f, sucesos, 1), /fotograma completo/);
  }));
  assert.equal(Atomics.load(buena.enlace.creditos, 0), 1);
  assert.ok(corteCompleto);
  assert.equal(corteCompleto.seq, 5);
  assert.equal(corteCompleto.epoca, 1);
  assert.equal(corteCompleto.t, 400);
  assert.equal(corteCompleto.tilesCambiadas, 'todas');
  assert.deepEqual(corteCompleto.tilesRetiradas, []);
  assert.equal(corteCompleto.vista.version, PROTOCOL_VERSION);
  assert.equal(corteCompleto.vista.tick, 400);
  assert.equal(corteCompleto.vista.day, Math.floor(400 / TICKS_PER_DAY) + 1);
  assert.equal(corteCompleto.vista.phase, phaseAt(400));
  assert.equal(corteCompleto.vista.weather, 'rain');
  assert.equal(corteCompleto.vista.instanceId, 'prueba');
  assert.deepEqual(corteCompleto.serie, { poblacion: 1, nacimientos: 2, muertes: 3, fauna: 4, estructuras: 5, sustancias: 6, hz: 7 });
  assert.equal(corteCompleto.hz, 7);
  assert.equal(corteCompleto.vista.tiles.length, PAGE_CELLS);
  assert.equal(corteCompleto.vista.tiles[0]!.x, 0);
  assert.equal(corteCompleto.vista.tiles[0]!.y, 0);
  assert.equal(corteCompleto.vista.tiles[0]!.T, 300.5);
  assert.equal(corteCompleto.vista.tiles[0]!.paved, 0.5);
  assert.deepEqual(corteCompleto.vista.tiles[0]!.mat, [[7, 128 / 255]]);
  assert.equal(corteCompleto.vista.tiles[1]!.terrain, 'soil');
  assert.equal(Object.hasOwn(corteCompleto.vista.tiles[1]!, 'T'), false);
  assert.equal(Object.hasOwn(corteCompleto.vista.tiles[1]!, 'paved'), false);
  assert.equal(corteCompleto.vista.tiles[PAGE_SIDE]!.x, 0);
  assert.equal(corteCompleto.vista.tiles[PAGE_SIDE]!.y, 1);
  const personaVista = corteCompleto.vista.people[0]!;
  assert.equal(personaVista.id, 'ada');
  assert.equal(personaVista.name, 'Ada');
  assert.equal(personaVista.action, 'rest');
  assert.equal(personaVista.hunger, 0.2);
  assert.equal(personaVista.energy, 1);
  assert.equal(personaVista.fatigue, 0.42);
  assert.equal(personaVista.escucha, 128 / 255);
  assert.equal(personaVista.specialty, 'tela');
  assert.equal(personaVista.cuerpoVisto?.masa, 40.25);
  assert.equal(personaVista.cuerpoVisto?.principal, 12);
  assert.equal(personaVista.cuerpoVisto?.carga, 1.5);
  assert.equal(personaVista.cuerpoVisto?.T, 310);
  const faunaVista = corteCompleto.vista.animals?.[0];
  assert.equal(faunaVista?.action, 'graze');
  assert.equal(faunaVista?.age, 40);
  assert.equal(faunaVista?.reason, 'pasta');
  assert.equal(corteCompleto.vista.places[0]?.name, 'Pozo');
  assert.deepEqual(corteCompleto.hitos, [{ tipo: 'suceso', t: 1, importancia: 1, suceso: evento('nace', 'Nació', 'birth') }]);
  assert.deepEqual(corteCompleto.catalogo.map(item => item.sustancia.id), [9, 2]);
  assert.deepEqual(corteCompleto.vista.sustancias?.map(item => item.id), [2, 9]);
  assert.deepEqual(corteCompleto.vista.reparto?.paginas, [[0, 0, 3]]);
  assert.deepEqual(corteCompleto.vista.reparto?.msPorHilo, []);
});

test('los deltas acumulan sucesos, retiran teselas y un completo de otra época no reutiliza la caché', () => {
  const sesion = nuevaSesion();
  const estado = estadoVista(1);
  publicar(sesion, {
    tick: 400, epoca: 1, completo: true, paginas: [[0, 0]], filas: [filaPersona(2, 3), filaAnimal(1, 1)],
    sucesos: sucesosIniciales(),
  });
  assert.ok(leerFotograma(sesion.enlace, 0n, (f, sucesos) => { fotogramaAVista(estado, f, sucesos, 1); }));
  publicar(sesion, {
    tick: 404, epoca: 1, completo: false, paginas: [], filas: [filaPersona(6, 7)],
    sucesos: [
      { tipo: 'pagina', id: '0,0', vista: null },
      { tipo: 'pagina', id: '9,9', vista: null },
      { tipo: 'lugar', id: 'pozo', vista: null },
      { tipo: 'texto', uid: 7, campo: 'recentMemory', valor: null },
      { tipo: 'cronica', evento: evento('pausa', 'Alto', 'pause') },
      { tipo: 'sustancia', sustancia: sustancia(9) },
    ],
    serie: [2, 2, 3, 4, 5, 6, 8],
  });
  let delta: ReturnType<typeof fotogramaAVista> | undefined;
  assert.ok(leerFotograma(sesion.enlace, 1n, (f, sucesos) => {
    assert.equal(f.completo, false);
    delta = fotogramaAVista(estado, f, sucesos, 2);
  }));
  assert.ok(delta);
  assert.deepEqual(delta.tilesCambiadas, []);
  assert.equal(delta.vista.tiles.length, 0);
  assert.equal(delta.tilesRetiradas?.length, PAGE_CELLS * 2);
  assert.ok(delta.tilesRetiradas?.includes('0,0'));
  assert.ok(delta.tilesRetiradas?.includes(`${PAGE_SIDE - 1},${PAGE_SIDE - 1}`));
  assert.ok(delta.tilesRetiradas?.includes(`${9 * PAGE_SIDE},${9 * PAGE_SIDE}`));
  assert.equal(delta.vista.people.length, 1);
  assert.equal(delta.vista.people[0]!.x, 6);
  assert.equal(delta.vista.people[0]!.recentMemory, null);
  assert.equal(delta.vista.people[0]!.specialty, 'tela');
  assert.deepEqual(delta.vista.animals, []);
  assert.deepEqual(delta.vista.places, []);
  assert.equal(delta.vista.events.length, 2);
  assert.equal(delta.vista.events[1]!.kind, 'pause');
  assert.deepEqual(delta.hitos.map(h => h.importancia), [0]);
  assert.deepEqual(delta.catalogo, []);
  assert.deepEqual(delta.vista.sustancias?.map(item => item.id), [2, 9]);
  assert.equal(delta.vista.reparto?.paginas[0]?.[2], 3);
  assert.equal(delta.hz, 8);
  assert.equal(Atomics.load(sesion.enlace.creditos, 0), 2);

  publicar(sesion, {
    tick: 408, epoca: 2, completo: true, paginas: [], filas: [], sucesos: sucesosIniciales(),
  });
  assert.throws(() => leerFotograma(sesion.enlace, 2n, (f, sucesos) => { fotogramaAVista(estado, f, sucesos, 3); }), /fotograma completo/);
  const nueva = estadoVista(2);
  const otraRanura = nuevaSesion();
  publicar(otraRanura, {
    tick: 408, epoca: 2, completo: true, paginas: [[-1, 2]], filas: [filaPersona(0, 0)],
    sucesos: sucesosIniciales().map(s => s.tipo === 'pagina' ? { ...s, id: '-1,2' } : s),
  });
  assert.ok(leerFotograma(otraRanura.enlace, 0n, (f, sucesos) => {
    const corte = fotogramaAVista(nueva, f, sucesos, 1);
    assert.equal(corte.epoca, 2);
    assert.equal(corte.vista.tiles[0]!.x, -PAGE_SIDE);
    assert.equal(corte.vista.tiles[0]!.y, 2 * PAGE_SIDE);
  }));
});

test('un completo olvida las páginas que no reenvía, el parche valida celdas y la crónica tiene tope', () => {
  const sesion = nuevaSesion();
  const estado = estadoVista(4);
  publicar(sesion, {
    tick: 10, epoca: 4, completo: true, paginas: [[0, 0]], filas: [filaPersona(1, 1)], sucesos: sucesosIniciales(),
  });
  assert.ok(leerFotograma(sesion.enlace, 0n, (f, sucesos) => { fotogramaAVista(estado, f, sucesos, 1); }));
  const agua = { terrain: 'water' as const, moisture: 1, vegetation: 0, food: 0 };
  publicar(sesion, {
    tick: 14, epoca: 4, completo: false, paginas: [[0, 0]], filas: [filaPersona(1, 1)],
    sucesos: [{ tipo: 'parchePagina', id: '0,0', celdas: [[3, agua]] }],
  });
  assert.ok(leerFotograma(sesion.enlace, 1n, (f, sucesos) => {
    const corte = fotogramaAVista(estado, f, sucesos, 2);
    assert.ok(Array.isArray(corte.tilesCambiadas));
    const cambiadas = corte.tilesCambiadas as Tile[];
    assert.equal(cambiadas[3]!.terrain, 'water');
    assert.equal(cambiadas[0]!.terrain, 'soil');
    assert.equal(corte.vista.tiles.length, 0);
    assert.deepEqual(corte.tilesRetiradas, []);
  }));
  assert.throws(() => {
    const suelta = nuevaSesion();
    publicar(suelta, {
      tick: 4, epoca: 4, completo: true, paginas: [], filas: [filaPersona(0, 0)],
      sucesos: [{ tipo: 'mundo', id: '', vista: { width: 1, height: 1 } }, { tipo: 'clima', id: '', vista: 'clear' },
        { tipo: 'persona', id: '7', vista: fichaPersona },
        { tipo: 'textosPersona', uid: 7, textos: { name: 'Ada', color: '#abc', reason: 'r', need: 'n' } } as unknown as SucesoFotograma,
        { tipo: 'parchePagina', id: '0,0', celdas: [[0, agua]] }],
    });
    leerFotograma(suelta.enlace, 0n, (f, sucesos) => { fotogramaAVista(estadoVista(4), f, sucesos, 1); });
  }, /no tiene una base válida/);
  publicar(sesion, {
    tick: 18, epoca: 4, completo: false, paginas: [[0, 0]], filas: [filaPersona(1, 1)],
    sucesos: [{ tipo: 'parchePagina', id: '0,0', celdas: [[2, agua], [1, agua]] }],
  });
  assert.throws(() => leerFotograma(sesion.enlace, 2n, (f, sucesos) => { fotogramaAVista(estado, f, sucesos, 3); }), /Celda inválida/);

  const tope = nuevaSesion();
  const vistaTope = estadoVista(4);
  const cronicas: SucesoFotograma[] = Array.from({ length: VIEW_EVENTS + 2 }, (_, i) => ({ tipo: 'cronica' as const, evento: evento(`e${i}`, `t${i}`, 'birth') }));
  publicar(tope, {
    tick: 20, epoca: 4, completo: true, paginas: [], filas: [filaPersona(0, 0)],
    sucesos: [sucesosIniciales()[0]!, sucesosIniciales()[1]!, sucesosIniciales()[3]!, sucesosIniciales()[5]!, ...cronicas],
  });
  assert.ok(leerFotograma(tope.enlace, 0n, (f, sucesos) => {
    const corte = fotogramaAVista(vistaTope, f, sucesos, 1);
    assert.equal(corte.hitos.length, VIEW_EVENTS + 2);
    assert.equal(corte.vista.events.length, VIEW_EVENTS);
    assert.equal(corte.vista.events[0]!.id, 'e2');
    assert.equal(corte.vista.events.at(-1)!.id, `e${VIEW_EVENTS + 1}`);
  }));
  publicar(tope, {
    tick: 24, epoca: 4, completo: false, paginas: [], filas: [filaPersona(0, 0)],
    sucesos: [{ tipo: 'cronicaVista', id: '', vista: [evento('sola', 'una', 'discovery'), evento('eco', 'baja', 'ecology')] }],
  });
  assert.ok(leerFotograma(tope.enlace, 1n, (f, sucesos) => {
    const corte = fotogramaAVista(vistaTope, f, sucesos, 2);
    assert.deepEqual(corte.vista.events.map(item => item.id), ['sola', 'eco']);
    assert.deepEqual(corte.hitos, []);
  }));

  const olvido = nuevaSesion();
  const estadoOlvido = estadoVista(4);
  publicar(olvido, {
    tick: 30, epoca: 4, completo: true, paginas: [[0, 0]], filas: [filaPersona(1, 1)], sucesos: sucesosIniciales(),
  });
  assert.ok(leerFotograma(olvido.enlace, 0n, (f, sucesos) => { fotogramaAVista(estadoOlvido, f, sucesos, 1); }));
  publicar(olvido, {
    tick: 34, epoca: 4, completo: true, paginas: [], filas: [filaPersona(1, 1)],
    sucesos: sucesosIniciales().filter(s => s.tipo !== 'pagina'),
  });
  assert.ok(leerFotograma(olvido.enlace, 1n, (f, sucesos) => {
    const corte = fotogramaAVista(estadoOlvido, f, sucesos, 2);
    assert.equal(corte.vista.tiles.length, 0);
    assert.equal(corte.tilesRetiradas?.length, PAGE_CELLS);
    assert.ok(corte.tilesRetiradas?.includes('0,0'));
    assert.ok(corte.tilesRetiradas?.includes(`${PAGE_SIDE - 1},${PAGE_SIDE - 1}`));
  }));
});

test('el enlace rechaza ranuras, rangos, anillos y sobres directos rotos o truncados', () => {
  const vacio = enlaceCinta({ control: new SharedArrayBuffer(CONTROL_ENLACE_BYTES), ranuras: [], sucesos: new SharedArrayBuffer(32) });
  Atomics.store(vacio.entregados, 0, 1n);
  assert.throws(() => leerFotograma(vacio, 0n, () => undefined), /No hay ranura/);
  assert.throws(() => leerFotograma(vacio, -1n, () => undefined), /No hay ranura/);

  const rango = nuevaSesion();
  publicar(rango, { tick: 4, epoca: 1, completo: false, paginas: [], filas: [], sucesos: [] });
  const f64 = new Float64Array(rango.ranura);
  f64[RANURA_F64.sucesosDesde] = 5;
  f64[RANURA_F64.sucesosHasta] = 4;
  assert.throws(() => leerFotograma(rango.enlace, 0n, () => undefined), /Rango de sucesos/);
  f64[RANURA_F64.sucesosDesde] = Number.NaN;
  f64[RANURA_F64.sucesosHasta] = Number.NaN;
  assert.throws(() => leerFotograma(rango.enlace, 0n, () => undefined), /Rango de sucesos/);
  f64[RANURA_F64.sucesosDesde] = 0;
  f64[RANURA_F64.sucesosHasta] = 4;
  Atomics.store(rango.enlace.sucesosEscritos, 0, 0n);
  assert.throws(() => leerFotograma(rango.enlace, 0n, () => undefined), /Rango de sucesos/);

  const corto = nuevaSesion(64);
  const basura = Buffer.alloc(8);
  basura.writeUInt32LE(20, 0);
  volcar(corto.anillo, basura, 0);
  const cabCorto = new Float64Array(corto.ranura);
  const capsCorto = new Int32Array(corto.ranura);
  capsCorto[RANURA_I32.capOrganismos] = 4;
  capsCorto[RANURA_I32.capPaginas] = 2;
  cabCorto[RANURA_F64.tick] = 4;
  cabCorto[RANURA_F64.epoca] = 1;
  cabCorto[RANURA_F64.sucesosDesde] = 0;
  cabCorto[RANURA_F64.sucesosHasta] = 8;
  Atomics.store(corto.enlace.sucesosEscritos, 0, 8n);
  Atomics.store(corto.enlace.sucesosLeidos, 0, 0n);
  Atomics.store(corto.enlace.entregados, 0, 1n);
  assert.throws(() => leerFotograma(corto.enlace, 0n, () => undefined), /truncado/);
  const vacioReg = Buffer.alloc(4);
  vacioReg.writeUInt32LE(0, 0);
  volcar(corto.anillo, vacioReg, 0);
  cabCorto[RANURA_F64.sucesosHasta] = 4;
  Atomics.store(corto.enlace.sucesosEscritos, 0, 4n);
  assert.throws(() => leerFotograma(corto.enlace, 0n, () => undefined), /vacío/);
  const registroRoto = empacar([3]);
  volcar(corto.anillo, registroRoto, 0);
  cabCorto[RANURA_F64.sucesosHasta] = registroRoto.length;
  Atomics.store(corto.enlace.sucesosEscritos, 0, BigInt(registroRoto.length));
  assert.throws(() => leerFotograma(corto.enlace, 0n, () => undefined), /Registro de sucesos inválido/);

  const envuelve = nuevaSesion(256);
  const paquete = empacar([{ tipo: 'cronica', evento: evento('w', 'vuelta', 'discovery') }]);
  assert.ok(paquete.length > 8 && paquete.length < envuelve.anillo.length);
  const desde = envuelve.anillo.length - 8;
  const hasta = volcar(envuelve.anillo, paquete, desde);
  const cab = new Float64Array(envuelve.ranura);
  cab[RANURA_F64.tick] = 4;
  cab[RANURA_F64.epoca] = 1;
  cab[RANURA_F64.sucesosDesde] = desde;
  cab[RANURA_F64.sucesosHasta] = hasta;
  new Int32Array(envuelve.ranura)[RANURA_I32.capOrganismos] = 4;
  new Int32Array(envuelve.ranura)[RANURA_I32.capPaginas] = 2;
  Atomics.store(envuelve.enlace.sucesosEscritos, 0, BigInt(hasta));
  Atomics.store(envuelve.enlace.sucesosLeidos, 0, BigInt(desde));
  Atomics.store(envuelve.enlace.entregados, 0, 1n);
  assert.ok(leerFotograma(envuelve.enlace, 0n, (_f, sucesos) => {
    assert.equal(sucesos[0]?.tipo, 'cronica');
  }));

  const enorme = nuevaSesion(16);
  const ancho = new Float64Array(enorme.ranura);
  ancho[RANURA_F64.sucesosDesde] = 0;
  ancho[RANURA_F64.sucesosHasta] = 40;
  new Int32Array(enorme.ranura)[RANURA_I32.capOrganismos] = 4;
  new Int32Array(enorme.ranura)[RANURA_I32.capPaginas] = 2;
  Atomics.store(enorme.enlace.sucesosEscritos, 0, 40n);
  Atomics.store(enorme.enlace.entregados, 0, 1n);
  assert.throws(() => leerFotograma(enorme.enlace, 0n, () => undefined), /no cabe/);

  const sinAnillo = enlaceCinta({ control: new SharedArrayBuffer(CONTROL_ENLACE_BYTES), ranuras: [new SharedArrayBuffer(regionesRanura(1, 1).total)], sucesos: null });
  const ranuraSin = sinAnillo.ranuras[0]!;
  new Int32Array(ranuraSin)[RANURA_I32.capOrganismos] = 1;
  new Int32Array(ranuraSin)[RANURA_I32.capPaginas] = 1;
  const marcas = new Float64Array(ranuraSin);
  marcas[RANURA_F64.sucesosDesde] = 0;
  marcas[RANURA_F64.sucesosHasta] = 4;
  Atomics.store(sinAnillo.sucesosEscritos, 0, 4n);
  Atomics.store(sinAnillo.entregados, 0, 1n);
  assert.throws(() => leerFotograma(sinAnillo, 0n, () => undefined), /no cabe/);

  const directo = enlaceCinta({
    control: new SharedArrayBuffer(CONTROL_ENLACE_BYTES),
    ranuras: [new SharedArrayBuffer(regionesRanura(1, 1).total)],
    sucesos: null,
    sucesosDirectosBytes: 4096,
  });
  const ranuraDirecta = directo.ranuras[0]!;
  new Int32Array(ranuraDirecta)[RANURA_I32.capOrganismos] = 1;
  new Int32Array(ranuraDirecta)[RANURA_I32.capPaginas] = 1;
  Atomics.store(directo.entregados, 0, 1n);
  assert.equal(leerFotograma(directo, 0n, () => undefined), false);
  const cuerpo = empacar([{ tipo: 'cronica', evento: evento('d', 'directo', 'birth') }]);
  const loteDirecto: SucesosFotogramaDirectos = {
    type: 'sucesos-directos', secuencia: 0n, epoca: 0, tick: 0, desde: 0, hasta: cuerpo.length, bloques: [new Uint8Array(cuerpo)],
  };
  const cabeceraDirecta = new Float64Array(ranuraDirecta);
  cabeceraDirecta[RANURA_F64.tick] = 0;
  cabeceraDirecta[RANURA_F64.epoca] = 0;
  cabeceraDirecta[RANURA_F64.sucesosDesde] = 0;
  cabeceraDirecta[RANURA_F64.sucesosHasta] = cuerpo.length;
  Atomics.store(directo.sucesosEscritos, 0, BigInt(cuerpo.length));
  assert.throws(() => leerFotograma(directo, 0n, () => undefined, { ...loteDirecto, type: 'otro' as 'sucesos-directos' }), /sobre/);
  assert.throws(() => leerFotograma(directo, 0n, () => undefined, { ...loteDirecto, secuencia: 1n }), /sobre/);
  assert.throws(() => leerFotograma(directo, 0n, () => undefined, { ...loteDirecto, bloques: 'no' as unknown as Uint8Array[] }), /sobre/);
  assert.throws(() => leerFotograma(directo, 0n, () => undefined, { ...loteDirecto, hasta: 4 }), /sobre/);
  const chico = enlaceCinta({
    control: new SharedArrayBuffer(CONTROL_ENLACE_BYTES),
    ranuras: [ranuraDirecta], sucesos: null, sucesosDirectosBytes: 4,
  });
  Atomics.store(chico.entregados, 0, 1n);
  Atomics.store(chico.sucesosEscritos, 0, BigInt(cuerpo.length));
  cabeceraDirecta[RANURA_F64.sucesosHasta] = 8;
  assert.throws(() => leerFotograma(chico, 0n, () => undefined, { ...loteDirecto, hasta: 8 }), /excede el límite/);
  cabeceraDirecta[RANURA_F64.sucesosHasta] = cuerpo.length + 4;
  Atomics.store(directo.sucesosEscritos, 0, BigInt(cuerpo.length + 4));
  assert.throws(() => leerFotograma(directo, 0n, () => undefined, {
    ...loteDirecto, hasta: cuerpo.length + 4, bloques: [new Uint8Array(cuerpo)],
  }), /no coinciden/);
  cabeceraDirecta[RANURA_F64.sucesosHasta] = cuerpo.length;
  Atomics.store(directo.sucesosEscritos, 0, BigInt(cuerpo.length));
  assert.throws(() => leerFotograma(directo, 0n, () => undefined, { ...loteDirecto, bloques: [new Uint8Array([1, 2, 3])] }), /Cabecera/);
  assert.throws(() => leerFotograma(directo, 0n, () => undefined, {
    ...loteDirecto, bloques: [new Uint8Array(Buffer.from([8, 0, 0, 0]))],
  }), /vacío o truncado/);
  assert.throws(() => leerFotograma(directo, 0n, () => undefined, {
    ...loteDirecto, bloques: [new DataView(new ArrayBuffer(4)) as unknown as Uint8Array],
  }), /Bloque de sucesos directos/);
  const invalido = empacar([{ tipo: 3 }]);
  cabeceraDirecta[RANURA_F64.sucesosHasta] = invalido.length;
  Atomics.store(directo.sucesosEscritos, 0, BigInt(invalido.length));
  assert.throws(() => leerFotograma(directo, 0n, () => undefined, {
    ...loteDirecto, hasta: invalido.length, bloques: [new Uint8Array(invalido)],
  }), /Registro V8/);
  cabeceraDirecta[RANURA_F64.sucesosHasta] = cuerpo.length;
  Atomics.store(directo.sucesosEscritos, 0, BigInt(cuerpo.length));
  assert.ok(leerFotograma(directo, 0n, (_f, sucesos) => {
    assert.equal(sucesos.length, 1);
    assert.equal(sucesos[0]?.tipo, 'cronica');
  }, loteDirecto));
  assert.equal(Atomics.load(directo.creditos, 0), 1);
  assert.equal(Atomics.load(directo.sucesosLeidos, 0), BigInt(cuerpo.length));

  const abandonado = nuevaSesion();
  publicar(abandonado, { tick: 4, epoca: 1, completo: false, paginas: [], filas: [], sucesos: [] });
  assert.ok(leerFotograma(abandonado.enlace, 0n, () => { Atomics.store(abandonado.enlace.sucesosLeidos, 0, -1n); }));
  assert.equal(Atomics.load(abandonado.enlace.creditos, 0), 0);

  const directoAbandono = enlaceCinta({
    control: new SharedArrayBuffer(CONTROL_ENLACE_BYTES), ranuras: [ranuraDirecta], sucesos: null, sucesosDirectosBytes: 1024,
  });
  Atomics.store(directoAbandono.entregados, 0, 2n);
  Atomics.store(directoAbandono.sucesosLeidos, 0, BigInt(cuerpo.length));
  cabeceraDirecta[RANURA_F64.sucesosDesde] = cuerpo.length;
  cabeceraDirecta[RANURA_F64.sucesosHasta] = cuerpo.length;
  Atomics.store(directoAbandono.sucesosEscritos, 0, BigInt(cuerpo.length));
  const loteVacio: SucesosFotogramaDirectos = { ...loteDirecto, desde: cuerpo.length, hasta: cuerpo.length, bloques: [], secuencia: 1n };
  assert.ok(leerFotograma(directoAbandono, 1n, () => { Atomics.store(directoAbandono.sucesosLeidos, 0, -1n); }, loteVacio));
  assert.equal(Atomics.load(directoAbandono.creditos, 0), 0);

  const desbordada = nuevaSesion();
  publicar(desbordada, { tick: 4, epoca: 1, completo: false, paginas: [], filas: [], sucesos: [] });
  const huecoOrganismos = desbordada.ranura.byteLength - desbordada.regiones.organismos;
  new Int32Array(desbordada.ranura)[RANURA_I32.n] = Math.floor(huecoOrganismos / org.ancho) + 1;
  assert.throws(() => leerFotograma(desbordada.enlace, 0n, () => undefined), RangeError);
  const paginasDeMas = nuevaSesion();
  publicar(paginasDeMas, { tick: 4, epoca: 1, completo: false, paginas: [], filas: [], sucesos: [] });
  const huecoPaginas = paginasDeMas.ranura.byteLength - paginasDeMas.regiones.paginas;
  new Int32Array(paginasDeMas.ranura)[RANURA_I32.paginas] = Math.floor(huecoPaginas / 8) + 1;
  assert.throws(() => leerFotograma(paginasDeMas.enlace, 0n, () => undefined), RangeError);
});
