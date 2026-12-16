/**
 * Caracterización de la auditoría Grok V36 sobre el commit `dbe45d72`.
 * Cada caso afirma el comportamiento actual del fallo, medido contra el código
 * real. Cuando V37 corrija un hallazgo, la aserción marcada en su comentario
 * tiene que dejar de cumplirse: hoy todas pasan y no deben romper `npm test`.
 */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtempSync, rmSync, statfsSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { deserialize, serialize } from 'node:v8';
import test from 'node:test';
import { DvrPlayer, DVR_LIMITS, type DvrFrameInfo } from '../src/client/dvr-player.js';
import { Connection } from '../src/client/connection.js';
import { ClientTileCache } from '../src/client/tile-cache.js';
import { escalon } from '../src/shared/interruptores.js';
import {
  AGUA_OBJETIVO_KG_KG, BASAL_J_KG_TICK, C_MOVER, REPARTO_AGUA_TUBO, RESERVA_OBJETIVO_J_KG, TASA_BEBER,
} from '../src/shared/naturaleza.js';
import { codigoForma } from '../src/shared/materia.js';
import { CINTA, type ChunkResp, type CintaMeta } from '../src/shared/cinta.js';
import { PROTOCOL_VERSION, type Gesture, type Tile, type WorldView } from '../src/shared/types.js';
import type { BlueprintView, StructureView } from '../src/shared/life.js';
import { performWork } from '../src/world/actuar/trabajo.js';
import { applyGesture } from '../src/world/actuar/gestos.js';
import { move } from '../src/world/actuar/mover.js';
import { restBody } from '../src/world/body.js';
import {
  applyChemOperator, assertChemistryState, defaultChemistryState, extractGeologyLot,
} from '../src/world/chemistry.js';
import {
  AREA_CELDA, decisionVacia, decidirFauna, elegirFaunaV23, planFauna, velocidadDe,
  type AgenteVisto, type CeldaVista, type PercepcionFauna, type PercepcionFaunaV23, type VisibleTile, type YoFauna,
} from '../src/world/decision/fauna.js';
import { choose } from '../src/world/decision/personas.js';
import { percepcionDe } from '../src/world/decision/percepcion.js';
import { PLAN } from '../src/world/decision/planes.js';
import { createWorld, stepWorld, tileAt, type World } from '../src/world/index.js';
import { REST_ENERGY_RATE, REST_FATIGUE_RATE } from '../src/world/inventions.js';
import { FUNDADORES, genomaFundador } from '../src/world/ley-fauna.js';
import { sustanciasDe } from '../src/world/materia/ley-mundo.js';
import { calidadEmpedrado, celdaObra, registrarEmpedrado, trasladarLoteObra } from '../src/world/materia/piezas.js';
import { Rol } from '../src/world/materia/tipos.js';
import { ctxMateriaDe } from '../src/world/motor/acceso.js';
import { REF_NULA, unSoloDueno } from '../src/world/motor/contratos.js';
import { crearMotor } from '../src/world/motor/coordinador.js';
import {
  baseReunionDe, cabeceraDe, parteCorteDeConVistas, reunir, type ParteMundo,
} from '../src/world/motor/reunir.js';
import { assertWorld } from '../src/world/mundo/validar.js';
import { COOLDOWN } from '../src/world/mundo/tipos.js';
import { parseParams, setParams } from '../src/world/params.js';
import { chunkKey } from '../src/world/terrain.js';
import { tileLookup } from '../src/world/tile-index.js';
import { enqueueWhisper, MAX_RETAINED_WHISPERS } from '../src/world/whispers.js';
import type { Animal, AnimalWorld } from '../src/world/animals.js';
import { MinimapAtlas } from '../src/server/app.js';
import { acquireLock } from '../src/server/lock.js';
import { CatalogoCinta, INDICE_CINTA } from '../src/server/cinta/catalogo.js';
import { EscritorCinta } from '../src/server/cinta/escritor.js';
import { prepararBloque } from '../src/server/cinta/formato.js';
import { LectorCinta } from '../src/server/cinta/lector.js';
import { fijadosEn } from '../src/server/cinta/marcadores.js';
import { podar, RESERVA_DISCO } from '../src/server/cinta/poda.js';
import { Store } from '../src/server/store.js';

function clonar(mundo: World): World {
  return deserialize(serialize(mundo)) as World;
}

function conParams(mundo: World): World {
  setParams(mundo, parseParams(undefined));
  return mundo;
}

function parteVacia(mundo: World, gente: World['people'] = []): ParteMundo {
  const parte = parteCorteDeConVistas(mundo, false);
  parte.tiles = [];
  parte.people = gente;
  parte.animals = [];
  parte.structures = [];
  parte.chunks = {};
  parte.legacy = [];
  parte.retiredLegacy = [];
  parte.retiredChunks = [];
  return parte;
}

function reunirDos(coord: World, cabecera: World, remoto: World, gente: World['people'] = []): World {
  return reunir(coord, baseReunionDe(cabecera), [parteVacia(remoto, gente)], {
    uid: coord.siguienteUid ?? 1,
    suceso: 0,
    comunidad: coord.communityCounter,
    estructura: coord.structureCounter,
    nonce: 0,
  }, false, false);
}

function textoDe(fn: () => void): string {
  try {
    fn();
    return 'pasa';
  } catch (error) {
    return error instanceof Error ? error.message : String(error);
  }
}

/** Relleno pseudoaleatorio repetible. Cada bloque es SHA-256 del anterior: incompresible para zstd. */
function bytesSemilla(n: number, semilla: string): Buffer {
  const salida = Buffer.alloc(n);
  let bloque = createHash('sha256').update(semilla).digest();
  for (let escrito = 0; escrito < n;) {
    const trozo = Math.min(bloque.length, n - escrito);
    bloque.copy(salida, escrito, 0, trozo);
    escrito += trozo;
    bloque = createHash('sha256').update(bloque).digest();
  }
  return salida;
}

function conTemporal(prefijo: string, cuerpo: (dir: string) => void): void {
  const dir = mkdtempSync(join(tmpdir(), prefijo));
  try {
    cuerpo(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

test('P1-01 fundir conserva uses 0 de un plano ya conocido', () => {
  const mundo = createWorld(7);
  const basePlano = mundo.blueprints.find(b => b.id === 'blueprint-base');
  assert.ok(basePlano);
  const cabecera = clonar(cabeceraDe(mundo));
  const remoto = conParams(clonar(mundo));
  const enCoord = mundo.blueprints.find(b => b.id === 'blueprint-base');
  const enRemoto = remoto.blueprints.find(b => b.id === 'blueprint-base');
  assert.ok(enCoord && enRemoto);
  enCoord.uses += 4;
  enCoord.usefulness = 0.4;
  enRemoto.uses += 3;
  enRemoto.usefulness = 0.3;
  const nuevo: BlueprintView = {
    ...structuredClone(basePlano),
    id: 'blueprint-obra-9', name: 'Obra de prueba', generation: 1, parents: ['blueprint-base'],
    inventorId: mundo.people[0]!.id, tick: 10, uses: 0, usefulness: 0,
  };
  remoto.blueprints.push(nuevo);
  remoto.blueprintCounter = 9;
  const obra = { id: 'structure-1', x: 17, y: 13, blueprintId: 'blueprint-obra-9', uses: 0 } as StructureView;
  mundo.structures.push(obra);
  const catalogoDelQueUsa = mundo.blueprints.find(b => b.id === obra.blueprintId);
  if (catalogoDelQueUsa) {
    catalogoDelQueUsa.uses++;
    catalogoDelQueUsa.usefulness = 0.2;
  }
  obra.uses++;
  const reunido = reunirDos(mundo, cabecera, remoto);
  const planos = reunido.blueprints.map(b => ({ id: b.id, uses: b.uses, usefulness: b.usefulness }));
  // V37: el plano base debe reunir los usos (4 y 3) y el plano nuevo debe conservar el objeto del inventor.
  assert.equal(catalogoDelQueUsa, undefined);
  assert.deepEqual(planos.filter(b => b.id === 'blueprint-base' || b.id === 'blueprint-obra-9'), [
    { id: 'blueprint-base', uses: 0, usefulness: 0 },
    { id: 'blueprint-obra-9', uses: 0, usefulness: 0 },
  ]);
  assert.equal(reunido.structures.find(s => s.id === 'structure-1')?.uses, 1);
});

test('P1-02 un susurro oído vuelve a latente y el corte supera 32', () => {
  const mundo = createWorld(11);
  mundo.whispers = [];
  for (let i = 0; i < MAX_RETAINED_WHISPERS; i++) {
    enqueueWhisper(mundo.whispers, { intent: 'travel', x: 17, y: 13, note: `n${i}`, personId: null }, 0, 1);
  }
  const cabecera = clonar(cabeceraDe(mundo));
  const remoto = conParams(clonar(mundo));
  const vivo = mundo.whispers.find(w => w.id === 'w-0-20');
  assert.ok(vivo);
  vivo.status = 'heard';
  vivo.heardTick = 0;
  vivo.heardById = mundo.people[0]!.id;
  const desplazado = mundo.whispers[0]!.id;
  const creado = enqueueWhisper(mundo.whispers, { intent: 'explore', x: 17, y: 13, note: 'nuevo', personId: null }, 0, 1);
  const reunido = reunirDos(mundo, cabecera, remoto);
  const otraVez = reunido.whispers?.find(w => w.id === vivo.id);
  assert.ok(otraVez);
  const recortado = clonar(reunido);
  recortado.whispers = reunido.whispers?.filter(w => w.id !== desplazado);
  // V37: el oído sigue oído, el id expulsado no resucita y assertWorld pasa con 32.
  assert.equal(mundo.whispers.length, 32);
  assert.equal(mundo.whispers.some(w => w.id === desplazado), false);
  assert.equal(creado.id, 'w-0-33');
  assert.equal(reunido.whispers?.length, 33);
  assert.equal(otraVez.status, 'latent');
  assert.equal(otraVez.heardTick, undefined);
  assert.equal(reunido.whispers?.some(w => w.id === desplazado), true);
  assert.equal(textoDe(() => assertWorld(reunido)), 'Estado procedural inválido.');
  assert.equal(textoDe(() => assertWorld(recortado)), 'pasa');
});

test('P1-03 el recordatorio no alarga su plazo y la invitación expulsada revive', () => {
  const mundo = createWorld(13);
  for (let i = 0; i < 8; i++) mundo.invitations.push({ id: `inv-${i}`, x: 17, y: 13, until: 5000 });
  mundo.reminders.push({ memoryId: 'sample-accompany', until: 100 });
  const cabecera = clonar(cabeceraDe(mundo));
  const remoto = conParams(clonar(mundo));
  const recordar: Gesture = { id: 'g-recordar', kind: 'remember', x: 17, y: 13, memoryId: 'sample-accompany' };
  const invitar: Gesture = { id: 'g-invitar', kind: 'invite', x: 17, y: 13 };
  const rRecordar = applyGesture(mundo, recordar, 0);
  const rInvitar = applyGesture(remoto, invitar, 1);
  const reunido = reunirDos(mundo, cabecera, remoto);
  const sinLaResucitada = clonar(reunido);
  sinLaResucitada.invitations = reunido.invitations.filter(i => i.id !== 'inv-0');
  // V37: until reunido es 600 y las invitaciones quedan en 8, sin inv-0.
  assert.equal(rRecordar.accepted, true);
  assert.deepEqual(mundo.reminders.map(r => r.until), [600]);
  assert.deepEqual(reunido.reminders.map(r => r.until), [100]);
  assert.equal(rInvitar.accepted, true);
  assert.deepEqual(remoto.invitations.map(i => i.id), ['inv-1', 'inv-2', 'inv-3', 'inv-4', 'inv-5', 'inv-6', 'inv-7', 'g-invitar']);
  assert.deepEqual(reunido.invitations.map(i => i.id), ['inv-0', 'inv-1', 'inv-2', 'inv-3', 'inv-4', 'inv-5', 'inv-6', 'inv-7', 'g-invitar']);
  assert.equal(textoDe(() => assertWorld(reunido)), 'Estado del mundo inválido o versión de reglas incompatible.');
  assert.equal(textoDe(() => assertWorld(sinLaResucitada)), 'pasa');
});

test('P1-04 lastGestureTick no se funde y dos gestos caben en el mismo tick', () => {
  const origen = createWorld(17);
  origen.tick = 80;
  const cabecera = clonar(cabeceraDe(origen));
  const cabeceraViva = conParams(clonar(origen));
  const remoto = conParams(clonar(origen));
  const a0 = applyGesture(cabeceraViva, { id: 'g-coord', kind: 'invite', x: 17, y: 13 }, 0);
  const a1 = applyGesture(remoto, { id: 'g-remoto', kind: 'invite', x: 17, y: 13 }, 1);
  const reunido = reunirDos(cabeceraViva, cabecera, remoto);
  const quieto = conParams(clonar(origen));
  const soloRemoto = conParams(clonar(origen));
  const aSolo = applyGesture(soloRemoto, { id: 'g-solo-remoto', kind: 'invite', x: 17, y: 13 }, 0);
  const reunidoSolo = reunirDos(quieto, cabecera, soloRemoto);
  // V37: el segundo gesto del mismo tick se rechaza y el corte toma el máximo de lastGestureTick.
  assert.equal(COOLDOWN, 30);
  assert.equal(a0.accepted, true);
  assert.equal(a1.accepted, true);
  assert.equal(cabeceraViva.lastGestureTick, 80);
  assert.equal(remoto.lastGestureTick, 80);
  assert.deepEqual(reunido.invitations.map(i => i.id), ['g-coord', 'g-remoto']);
  assert.equal(aSolo.accepted, true);
  assert.equal(soloRemoto.lastGestureTick, 80);
  assert.equal(quieto.lastGestureTick, -30);
  assert.equal(reunidoSolo.lastGestureTick, -30);
  assert.deepEqual(quieto.invitations.map(i => i.id), []);
  assert.deepEqual(reunidoSolo.invitations.map(i => i.id), ['g-solo-remoto']);
});

test('P1-05 places.gatherings y el nombre vuelven a la cabecera', () => {
  const mundo = createWorld(5);
  const cabecera = clonar(cabeceraDe(mundo));
  const remoto = conParams(clonar(mundo));
  const claro = mundo.places.find(p => p.id === 'claro');
  const claroRemoto = remoto.places.find(p => p.id === 'claro');
  assert.ok(claro && claroRemoto);
  claro.gatherings = Math.min(1_000_000, claro.gatherings + 4);
  claro.name = 'El claro después de la obra';
  claroRemoto.gatherings = Math.min(1_000_000, claroRemoto.gatherings + 3);
  const reunido = reunirDos(mundo, cabecera, remoto);
  const lugar = reunido.places.find(p => p.id === 'claro');
  const enChunk = reunido.chunks[chunkKey(17, 13)]?.places.find(p => p.id === 'claro');
  assert.ok(lugar && enChunk);
  // V37: gatherings reúne 7, el nombre nuevo queda en el lugar y el chunk apunta al mismo objeto.
  assert.equal(cabecera.places.find(p => p.id === 'claro')?.gatherings, 0);
  assert.equal(lugar.gatherings, 0);
  assert.equal(lugar.name, 'El claro de las vueltas');
  assert.equal(enChunk.gatherings, 4);
  assert.equal(enChunk.name, 'El claro después de la obra');
  assert.equal(lugar === enChunk, false);
  assert.equal(textoDe(() => assertWorld(reunido)), 'pasa');
});

test('P1-06 chemistry.maxTemperatureTier se suma hasta 3', () => {
  function calentar(mundo: World, tier: 1 | 2): void {
    const madera = extractGeologyLot(mundo.seed, 0, 0, 'forest', 'tree', 1, mundo.chemistry!);
    applyChemOperator('heat', madera, { temperatureTier: tier, tick: mundo.tick }, mundo.chemistry!);
  }
  const mundo = createWorld(6);
  mundo.chemistry = defaultChemistryState();
  const cabecera = clonar(cabeceraDe(mundo));
  const remoto = conParams(clonar(mundo));
  calentar(mundo, 2);
  calentar(remoto, 1);
  const reunido = reunirDos(mundo, cabecera, remoto);
  const solo = createWorld(6);
  solo.chemistry = defaultChemistryState();
  const cabeceraSolo = clonar(cabeceraDe(solo));
  const remotoQuieto = conParams(clonar(solo));
  calentar(solo, 2);
  const reunidoSolo = reunirDos(solo, cabeceraSolo, remotoQuieto);
  // V37: el tramo reunido es max(2, 1) = 2 y assertChemistryState pasa.
  assert.equal(mundo.chemistry.maxTemperatureTier, 2);
  assert.equal(remoto.chemistry!.maxTemperatureTier, 1);
  assert.equal(reunido.chemistry?.maxTemperatureTier, 3);
  assert.equal(reunido.chemistry?.byOperator.heat, 2);
  assert.equal(textoDe(() => assertChemistryState(reunido.chemistry, reunido.tick)), 'chemistry.maxTemperatureTier inválido');
  assert.equal(textoDe(() => assertWorld(reunido)), 'chemistry.maxTemperatureTier inválido');
  assert.equal(reunidoSolo.chemistry?.maxTemperatureTier, 2);
  assert.equal(textoDe(() => assertChemistryState(reunidoSolo.chemistry, reunidoSolo.tick)), 'pasa');
});

test('P1-07 dos dueños emiten el mismo F1 y el mismo L2', () => {
  const mundo = createWorld(8);
  mundo.chemistry = defaultChemistryState();
  const cabecera = clonar(cabeceraDe(mundo));
  const remoto = conParams(clonar(mundo));
  const madera = extractGeologyLot(mundo.seed, 0, 0, 'forest', 'tree', 1, mundo.chemistry);
  const roca = extractGeologyLot(remoto.seed, 4, 9, 'mountain', 'rock', 1, remoto.chemistry!);
  const hechoA = applyChemOperator('heat', madera, { temperatureTier: 1, tick: 0, actorId: 'a' }, mundo.chemistry);
  const hechoB = applyChemOperator('heat', roca, { temperatureTier: 1, tick: 0, actorId: 'b' }, remoto.chemistry!);
  const idPersonaB = remoto.people[1]!.id;
  mundo.people = mundo.people.filter(p => p.id !== idPersonaB);
  mundo.people[0]!.compounds = [hechoA.product];
  remoto.people[1]!.compounds = [hechoB.product];
  const reunido = reunirDos(mundo, cabecera, remoto, [remoto.people[1]!]);
  const formula = reunido.chemistry!.formulas[0]!;
  const loteB = reunido.people.find(p => p.id === idPersonaB)?.compounds?.[0];
  const conUsos = createWorld(8);
  conUsos.chemistry = defaultChemistryState();
  const semilla = extractGeologyLot(conUsos.seed, 4, 9, 'mountain', 'rock', 1, conUsos.chemistry);
  applyChemOperator('grind', semilla, { temperatureTier: 0, tick: 0 }, conUsos.chemistry);
  const usosTrasAlta = conUsos.chemistry.formulas[0]!.uses;
  const cabeceraUsos = clonar(cabeceraDe(conUsos));
  const remotoUsos = conParams(clonar(conUsos));
  const otraA = extractGeologyLot(conUsos.seed, 4, 9, 'mountain', 'rock', 1, conUsos.chemistry);
  const otraB = extractGeologyLot(remotoUsos.seed, 4, 9, 'mountain', 'rock', 1, remotoUsos.chemistry!);
  applyChemOperator('grind', otraA, { temperatureTier: 0, tick: 0 }, conUsos.chemistry);
  applyChemOperator('grind', otraB, { temperatureTier: 0, tick: 0 }, remotoUsos.chemistry!);
  const reunidoUsos = reunirDos(conUsos, cabeceraUsos, remotoUsos);
  // V37: sobreviven las dos firmas con ids distintos y uses reúne 3.
  assert.equal(hechoA.formula.id, 'F1');
  assert.equal(hechoB.formula.id, 'F1');
  assert.equal(hechoA.formula.signature === hechoB.formula.signature, false);
  assert.equal(reunido.chemistry!.formulas.length, 1);
  assert.equal(formula.signature, hechoA.formula.signature);
  assert.equal(loteB?.formulaId, 'F1');
  assert.equal(loteB?.id, 'L2');
  assert.equal(hechoA.product.id, 'L2');
  assert.equal(textoDe(() => assertWorld(reunido)), 'pasa');
  assert.equal(usosTrasAlta, 1);
  assert.equal(conUsos.chemistry.formulas[0]!.uses, 2);
  assert.equal(remotoUsos.chemistry!.formulas[0]!.uses, 2);
  assert.equal(reunidoUsos.chemistry!.formulas[0]!.uses, 1);
});

test('P2-01 la caza ignora el noveno cadáver, que es el que tiene la carne', () => {
  const mundo = createWorld(42, parseParams({ v23: escalon('fauna') }));
  const persona = mundo.people[2]!;
  const motor = crearMotor(mundo, unSoloDueno(42));
  try {
    motor.cargar({ world: mundo, materia: null }, 0);
    const c = ctxMateriaDe(mundo);
    const { CH2, SiO2 } = sustanciasDe(c);
    const celda = c.terreno.celda(persona.x, persona.y);
    const comida = c.materia.nuevo(Rol.Cadaver, celda, 0);
    c.materia.fuente(comida, Float64Array.of(CH2, 100_000), c.libro);
    for (let i = 0; i < 8; i++) {
      const lote = c.materia.nuevo(Rol.Cadaver, celda, 0);
      c.materia.fuente(lote, Float64Array.of(SiO2, 1_000), c.libro);
    }
    const corto = new Float64Array(8);
    const nCorto = c.materia.lotes(celda, Rol.Cadaver, corto);
    const largo = new Float64Array(16);
    const nLargo = c.materia.lotes(celda, Rol.Cadaver, largo);
    persona.action = 'hunt';
    persona.huntingPreyId = 'presa-muerta';
    persona.ultimaPresa = { x: persona.x, y: persona.y, tick: mundo.tick, preyId: 'presa-muerta' };
    persona.carga = [];
    const tile = tileAt(mundo, { x: persona.x, y: persona.y });
    assert.ok(tile);
    performWork(mundo, persona, tile);
    const enCorto = Array.from(corto);
    const enLargo = Array.from(largo).slice(0, nLargo);
    // V37: performWork carga CH2 del lote más viejo y no borra la caza con ese motivo.
    assert.equal(nCorto, 9);
    assert.equal(nLargo, 9);
    assert.equal(enCorto.includes(comida), false);
    assert.equal(enLargo.at(-1), comida);
    assert.equal(c.materia.cuantos(comida, CH2), 100_000);
    assert.equal(persona.reason, 'La presa se perdió de vista sin dejar un cadáver al alcance.');
    assert.equal(persona.huntingPreyId ?? null, null);
    assert.equal(persona.ultimaPresa ?? null, null);
    assert.deepEqual(persona.carga ?? [], []);
  } finally {
    motor.cerrar();
  }
});

test('P2-02 el empedrado solo se desgasta con el último abono del paso', () => {
  function probar(modo: 'goteo' | 'golpe'): { suelo: number; pieza: number; calor: number; ch2: number; y: number } {
    const mundo = createWorld(42, parseParams({ terreno: { caminosFisicos: true }, v23: escalon('obra') }));
    for (let y = 10; y <= 20; y++) for (let x = 16; x <= 24; x++) {
      const sueloTile = tileAt(mundo, { x, y });
      assert.ok(sueloTile);
      Object.assign(sueloTile, { terrain: 'meadow', biome: 'grassland', traffic: 0 });
    }
    const persona = mundo.people[2]!;
    Object.assign(persona, { x: 16, y: 13, action: 'explore', target: { x: 16, y: 18 }, decisionAt: 0 });
    const motor = crearMotor(mundo, unSoloDueno(42));
    try {
      motor.cargar({ world: mundo, materia: null }, 0);
      const c = ctxMateriaDe(mundo);
      const { O2, SiO2, CH2 } = sustanciasDe(c);
      const forma = codigoForma({ largo: 1, ancho: 1, grueso: 0.2, hueco: 0, filo: 0 });
      const piedra = c.materia.nuevo(Rol.Objeto, REF_NULA, forma);
      c.materia.fuente(piedra, Float64Array.of(SiO2, 500_000, 0, 2_000_000), c.libro);
      const tile = tileAt(mundo, { x: 16, y: 14 });
      assert.ok(tile);
      const celda = celdaObra(c, tile);
      const pieza = trasladarLoteObra(c, piedra, Rol.Pieza, celda, forma);
      registrarEmpedrado(c, celda);
      assert.ok(calidadEmpedrado(c, tile) > 0);
      const sueloBuf = new Float64Array(4);
      const nSuelo = c.materia.lotes(celda, Rol.Suelo, sueloBuf);
      assert.ok(nSuelo > 0);
      const suelo = sueloBuf[0]!;
      const cuerpo = persona.cuerpo;
      assert.ok(cuerpo);
      const o2Inicial = c.materia.cuantos(cuerpo.reserva, O2);
      if (modo === 'goteo' && o2Inicial > 3) c.materia.sumidero(cuerpo.reserva, Float64Array.of(O2, o2Inicial - 3), c.libro);
      const antesPieza = c.materia.cuantos(pieza, SiO2);
      const antesSuelo = c.materia.cuantos(suelo, SiO2);
      const antesCalor = c.materia.calor(cuerpo.reserva);
      const antesCH2 = c.materia.cuantos(cuerpo.reserva, CH2);
      for (let i = 0; i < 8; i++) {
        const y0 = persona.y;
        move(mundo, persona);
        if (persona.y !== y0 || persona.x !== 16) break;
        if (modo === 'goteo') c.materia.fuente(cuerpo.reserva, Float64Array.of(O2, 3), c.libro);
      }
      return {
        suelo: c.materia.cuantos(suelo, SiO2) - antesSuelo,
        pieza: antesPieza - c.materia.cuantos(pieza, SiO2),
        calor: c.materia.calor(cuerpo.reserva) - antesCalor,
        ch2: antesCH2 - c.materia.cuantos(cuerpo.reserva, CH2),
        y: persona.y,
      };
    } finally {
      motor.cerrar();
    }
  }
  const goteo = probar('goteo');
  const golpe = probar('golpe');
  // V37: el goteo fractura la misma sílice que el golpe (4), porque el desgaste usa el acumulado del paso.
  assert.equal(goteo.y, 14);
  assert.equal(golpe.y, 14);
  assert.equal(goteo.calor, 3870);
  assert.equal(golpe.calor, 3870);
  assert.equal(goteo.ch2, 10);
  assert.equal(golpe.ch2, 10);
  assert.equal(goteo.suelo, 0);
  assert.equal(goteo.pieza, 0);
  assert.equal(golpe.suelo, 4);
  assert.equal(golpe.pieza, 4);
  assert.ok(C_MOVER > 0);
});

test('P3-01 sed ≥ 0,5 cancela el pastoreo aunque el hambre sea mayor', () => {
  const azar = (): number => 0.99;
  const celda = (o: Partial<CeldaVista>): CeldaVista => ({
    celda: 0, x: 0, y: 0, d: 0, comida: 0, agua: 0, habitable: true, libre: AREA_CELDA, ...o,
  });
  const percepcion = (celdas: CeldaVista[], agentes: AgenteVisto[] = []): PercepcionFaunaV23 =>
    ({ agentes, nAgentes: agentes.length, celdas, nCeldas: celdas.length, alarma: 0, jPorKgPasto: 1e5, carronaJ: 0 });
  const yo = (k: number, o: Partial<YoFauna> = {}): YoFauna => ({
    uid: 1, x: 0, y: 0, masa: FUNDADORES[k]!.masa, genoma: genomaFundador(k),
    hambre: 0.99, hambreVital: 0.99, sed: 0.51, reservaRel: 0.01, reservaJ: 1e6,
    habituacion: 0, sobresalto: 0, fertil: false, jPorKgCarne: 5e6, saciedad: 0, huecoDigestivo: 1, ...o,
  });
  const decidir = (animal: YoFauna, celdas: CeldaVista[], agentes: AgenteVisto[] = []) =>
    elegirFaunaV23(animal, percepcion(celdas, agentes), azar, decisionVacia());
  const aquiConPasto = celda({ comida: 2, agua: 0 });
  const aguaAlLado = celda({ x: 1, d: 1, celda: 1, comida: 0, agua: 1 });
  const sueloAlLado = celda({ x: 1, d: 1, celda: 1, comida: 2, agua: 0 });
  const ciervo = yo(1);
  const conAgua = decidir(ciervo, [aquiConPasto, aguaAlLado]);
  const sinAgua = decidir(yo(1), [aquiConPasto, celda({ x: 1, d: 1, celda: 1, comida: 0, agua: 0 })]);
  const bajoUmbral = decidir(yo(1, { sed: 0.49 }), [aquiConPasto, aguaAlLado]);
  const presa: AgenteVisto = {
    ref: 3, uid: 3, persona: false, x: 1, y: 0, d: 1, masa: 2.5, carnivoria: 0.04,
    velocidad: 0.3, defensa: 0, afin: false, pareja: false,
  };
  const lobo = decidir(yo(4), [aquiConPasto, aguaAlLado], [presa]);
  const loboSinAgua = decidir(yo(4), [aquiConPasto, sueloAlLado], [presa]);
  // Escena empírica de una sola llamada a elegirFaunaV23: prioridad de drink
  // sobre graze/hunt con sed 0,51 y hambre 0,99, comida en la celda actual y
  // agua en (1, 0). No es una corrida multi-tick hasta la muerte.
  // ticksBasal y ticksCamino no se simulan: son la cota analítica derivada de
  // las constantes del motor. ticksBasal (48) es la reserva al 1 %.
  // ticksCamino = 0,3 / dropSed + 6 / v es el escenario teórico de referencia
  // en que la sed baja de 0,80 a 0,50 y el agua está a 6 celdas.
  const masa = FUNDADORES[1]!.masa;
  const v = velocidadDe(masa, FUNDADORES[1]!.genes[0]!);
  const dropSed = TASA_BEBER * masa ** -0.25 / (AGUA_OBJETIVO_KG_KG * (1 + REPARTO_AGUA_TUBO));
  const ticksBasal = 0.01 * RESERVA_OBJETIVO_J_KG / BASAL_J_KG_TICK;
  const ticksCamino = 0.3 / dropSed + 6 / v;
  // V37: con hambre 0,99 y agua en otra celda la acción es graze (o hunt), no drink.
  assert.equal(conAgua.accion, 'drink');
  assert.equal(conAgua.tx, 1);
  assert.equal(sinAgua.accion, 'graze');
  assert.equal(bajoUmbral.accion, 'graze');
  assert.equal(lobo.accion, 'drink');
  assert.equal(loboSinAgua.accion, 'hunt');
  assert.equal(REPARTO_AGUA_TUBO, 0.05);
  assert.ok(Math.abs(ticksBasal - 48) < 1e-9);
  assert.ok(ticksCamino > ticksBasal);
});

test('P3-02 con la ley de fauna apagada, sed > 0,42 bebe aunque haya comida', () => {
  const tile = (o: Partial<VisibleTile>): VisibleTile => ({
    x: 0, y: 0, food: 0, water: 0, brote: 0, novelty: 1, ocupantes: undefined, ...o,
  });
  function animal(o: Partial<Animal> = {}): Animal {
    return {
      id: 'animal-ciervo', species: 'deer', x: 0, y: 0,
      hunger: 0.99, thirst: 0.43, energy: 0.8, fatigue: 0.1, health: 1,
      action: 'roam', preyId: null, work: 0, memory: [],
      genes: {
        speed: 0.5, perception: 0.55, metabolism: 0.5, carnivory: 0.04, waterEfficiency: 0.5,
        camouflage: 0.4, caution: 0.6, size: 0.5, coat: 0.4, defense: 0.4,
      },
      target: { x: 0, y: 0 },
      ...o,
    } as Animal;
  }
  function correr(a: Animal, visibles: VisibleTile[]): Animal {
    const plan = planFauna(a, 0);
    const state = {
      visibles: () => visibles,
      ocupantes: () => undefined,
      residente: () => true,
      visto: (dx: number, dy: number) => visibles.some(t => t.x === a.x + dx && t.y === a.y + dy),
      recordar: () => undefined,
      resources: [], adjacent: [], encuentro: false, reserva: false,
    } as unknown as PercepcionFauna;
    decidirFauna(a, { tick: 1000, seed: 1 } as AnimalWorld, state, plan);
    return a;
  }
  const pasto = tile({ food: 2, brote: 0.4 });
  const agua = tile({ x: 1, y: 0, water: 1, brote: 0 });
  const conAgua = correr(animal(), [pasto, agua]);
  const sinAgua = correr(animal(), [pasto, tile({ x: 1, y: 0, food: 0.2, brote: 0.2 })]);
  const umbral = correr(animal({ thirst: 0.42 }), [pasto, agua]);
  const recuerdo = correr(animal({
    memory: [{ x: 20, y: 0, tick: 1000, food: 0, water: 1, visited: true }],
  }), [pasto]);
  // V37: si el hambre supera a la sed, la acción es graze aunque haya agua recordada.
  assert.equal(conAgua.action, 'drink');
  assert.deepEqual(conAgua.target, { x: 1, y: 0 });
  assert.equal(sinAgua.action, 'graze');
  assert.equal(umbral.action, 'graze');
  assert.equal(recuerdo.action, 'drink');
  assert.deepEqual(recuerdo.target, { x: 20, y: 0 });
});

test('P3-03 con fatiga en 1 y sin cuerpo material la persona no come', () => {
  const world = createWorld(7);
  stepWorld(world);
  const persona = world.people.find(p => p.role === 'neighbor') ?? world.people[0]!;
  const slot = world.people.indexOf(persona);
  const tileIn = tileLookup(world.tiles);
  const origen = tileIn(persona.x, persona.y);
  assert.ok(origen);
  for (const t of world.tiles) {
    if (Math.hypot(t.x - origen.x, t.y - origen.y) <= 8) { t.food = 0; t.drinkingWater = 0; }
  }
  origen.food = 1;
  function elegir(): void {
    const percepcion = percepcionDe(world);
    percepcion.percibir(world.people, world.tick, {
      tick: world.tick, slots: Int32Array.of(slot), plan: Uint16Array.of(PLAN.sinCerebro),
    }, tileIn, undefined, () => undefined);
    try { choose(world, persona); }
    finally { percepcion.cerrar(); }
  }
  Object.assign(persona, {
    hunger: 0.95, thirst: 0.1, fatigue: 1, energy: 0, inventory: 0,
    action: 'explore', decisionAt: 0, socialLoad: 0,
  });
  elegir();
  assert.equal(persona.action, 'rest');
  assert.equal(persona.reason, 'El cansancio hace valiosa una pausa bajo techo.');
  Object.assign(persona, { hunger: 0.95, fatigue: 0, energy: 1, action: 'explore', decisionAt: 0 });
  origen.food = 1;
  elegir();
  assert.equal(persona.action, 'eat');
  Object.assign(persona, {
    x: origen.x, y: origen.y, hunger: 0.95, thirst: 0.1, fatigue: 1, energy: 0, inventory: 0,
    action: 'explore', decisionAt: 0, socialLoad: 0,
  });
  origen.food = 1;
  const acciones = new Set<string>();
  let comio = false;
  for (let i = 0; i < 48; i++) {
    world.tick += 1;
    elegir();
    const dist = Math.hypot(persona.target.x - persona.x, persona.target.y - persona.y);
    acciones.add(persona.action);
    if (persona.action === 'eat' || persona.action === 'hunt') { comio = true; break; }
    if (world.tick % 6 === 0 && !(persona.action === 'accompany' && dist <= 1.5)) move(world, persona, tileIn, null);
    const dist2 = Math.hypot(persona.target.x - persona.x, persona.target.y - persona.y);
    if (persona.action === 'rest' && dist2 < 0.5) restBody(persona, { fatigue: REST_FATIGUE_RATE, energy: REST_ENERGY_RATE });
  }
  // V37: con fatiga exactamente 1 el bocado de 0 pasos sigue siendo pagable y la acción es eat.
  assert.equal(comio, false);
  assert.equal(persona.fatigue, 1);
  assert.deepEqual([...acciones].sort(), ['explore', 'rest']);
  const material = createWorld(7, parseParams({ v23: { materia: true, natalidad: true, cuerpos: true } }));
  stepWorld(material);
  const cuerpo = material.people.find(p => p.role === 'neighbor') ?? material.people[0]!;
  const indice = material.people.indexOf(cuerpo);
  const busca = tileLookup(material.tiles);
  const aqui = busca(cuerpo.x, cuerpo.y);
  assert.ok(aqui && cuerpo.cuerpo);
  for (const t of material.tiles) {
    if (Math.hypot(t.x - aqui.x, t.y - aqui.y) <= 8) { t.food = 0; t.drinkingWater = 0; }
  }
  aqui.food = 1;
  Object.assign(cuerpo, {
    hunger: 0.95, thirst: 0.1, fatigue: 1, energy: 0, inventory: 0,
    action: 'explore', decisionAt: 0, socialLoad: 0,
  });
  const vista = percepcionDe(material);
  vista.percibir(material.people, material.tick, {
    tick: material.tick, slots: Int32Array.of(indice), plan: Uint16Array.of(PLAN.sinCerebro),
  }, busca, undefined, () => undefined);
  try { choose(material, cuerpo); }
  finally { vista.cerrar(); }
  assert.equal(cuerpo.action, 'eat');
});

test('P4-01 la siembra de páginas dormidas ignora el tope y deja la cinta sin poder abrirse', () => {
  conTemporal('grok-p4-siembra-', raiz => {
    const directorio = join(raiz, 'cinta');
    const topeBytes = 900_000;
    const disco = statfsSync(raiz);
    const bytesLibres = disco.bavail * disco.bsize;
    const minimo = RESERVA_DISCO + topeBytes * 2;
    assert.ok(
      bytesLibres >= minimo,
      `P4-01: tmpdir tiene ${bytesLibres} bytes libres y hacen falta ${minimo} (RESERVA_DISCO + topeBytes * 2); si falta espacio, podar falla por el disco antes de probar el tope`,
    );
    const escritor = new EscritorCinta({ directorio, topeBytes });
    const epoca = escritor.abrir({ instanciaId: 'repro-p4', epoca: 0, tMundo: 0, motivo: 'reinicio' });
    const grupos = Array.from({ length: 40 }, (_, cx) => {
      const ruido = bytesSemilla(24_000, `p4-01-pagina-${cx}`).toString('base64');
      const teselas: Tile[] = [];
      for (let i = 0; i < 4; i++) {
        teselas.push({ x: cx * 16 + i, y: 0, terrain: 'soil', moisture: 0, vegetation: 0, food: 0, ruido } as Tile);
      }
      return [{ clave: `${cx},0`, t: 0, teselas }];
    });
    let sembradas = 0;
    let errorSiembra: string | undefined;
    try { sembradas = escritor.sembrarDormidas(grupos); }
    catch (error) { errorSiembra = error instanceof Error ? error.message : String(error); }
    const db = new DatabaseSync(join(directorio, INDICE_CINTA), { readOnly: true });
    const filas = Number(db.prepare('SELECT count(*) AS n FROM paginas_dormidas').get()!.n);
    db.close();
    const bytesIdx = ['', '-wal', '-shm'].reduce((n, s) => {
      return n + (statSync(join(directorio, INDICE_CINTA + s), { throwIfNoEntry: false })?.size ?? 0);
    }, 0);
    let errorFlush: string | undefined;
    try {
      escritor.registrarSerie(epoca, { t: 0, poblacion: 1, nacimientos: 0, muertes: 0, fauna: 0, estructuras: 0, sustancias: 0, hz: 1 });
      escritor.flush();
    } catch (error) { errorFlush = error instanceof Error ? error.message : String(error); }
    escritor.close(false);
    let errorReabrir: string | undefined;
    const otro = new EscritorCinta({ directorio, topeBytes });
    try { otro.abrir({ instanciaId: 'repro-p4', epoca: 1, tMundo: 0, motivo: 'reinicio' }); }
    catch (error) { errorReabrir = error instanceof Error ? error.message : String(error); }
    finally {
      try { otro.close(false); }
      catch (error) { assert.ok(error instanceof Error); }
    }
    const presupuesto = 'La cinta agotó su presupuesto (el tope) conservando los últimos fotogramas y los segmentos fijados.';
    // V37: la siembra se detiene al llegar al tope y un escritor nuevo vuelve a abrir.
    assert.equal(errorSiembra, undefined);
    assert.equal(sembradas, 40);
    assert.equal(filas, 40);
    assert.ok(bytesIdx > topeBytes);
    assert.equal(errorFlush, presupuesto);
    assert.equal(errorReabrir, presupuesto);
  });
});

test('P4-02 meta() no publica los huecos de lagunas_poda', () => {
  conTemporal('grok-p4-lagunas-', raiz => {
    const directorio = join(raiz, 'cinta');
    const catalogo = new CatalogoCinta(directorio);
    const epoca = catalogo.abrir({ instanciaId: 'repro-p4', epoca: 0, tMundo: 0, motivo: 'reinicio' });
    const bloque = (tick: number): Buffer => {
      const vista: WorldView = {
        version: PROTOCOL_VERSION, sequence: tick, tick, day: 1, phase: 'day', weather: 'clear',
        width: 1, height: 1, tiles: [], people: [], places: [], events: [], memories: [],
      };
      return prepararBloque(0, vista, [])();
    };
    for (const tick of [0, 40_000, 50_000]) catalogo.escribirBloque(epoca, bloque(tick), undefined);
    const ahora = Date.now();
    catalogo.db.prepare('INSERT INTO marcadores (perfil,en,nombre,epoca,t,nivel,velocidad) VALUES (?,?,?,?,?,?,?)')
      .run('11111111-1111-1111-1111-111111111111', ahora, null, epoca, 0, 0, 1);
    catalogo.db.prepare('INSERT INTO cuarentena VALUES (?,?,?,?,?,?,?)')
      .run(999, 0, epoca, 2, 49_999, 50_001, 'repro nivel 2');
    catalogo.db.exec('PRAGMA wal_checkpoint(TRUNCATE)');
    const antes = catalogo.segmentos().map(s => ({ id: s.id, bytes: s.bytes }));
    const total = antes.reduce((n, s) => n + s.bytes, 0);
    const medio = antes[1]!.bytes;
    const tope = catalogo.bytesIndice() + total - medio;
    let errorPoda = '';
    try { podar(catalogo, tope, undefined, 0, { margen: 0 }); }
    catch (error) { errorPoda = error instanceof Error ? error.message : String(error); }
    const despues = catalogo.segmentos().map(s => s.id);
    const poda = catalogo.db.prepare('SELECT epoca,nivel,t0,t1 FROM lagunas_poda').all().map(fila => {
      const f = fila as { epoca: number; nivel: number; t0: number; t1: number };
      return { epoca: f.epoca, nivel: f.nivel, t0: f.t0, t1: f.t1 };
    });
    const pins = fijadosEn(catalogo.db, ahora);
    catalogo.db.close();
    const lector = new LectorCinta(directorio);
    try {
      const meta = lector.meta();
      const resumir = (raw: string): { t0: number; tickBase: number | null } => {
        const j = JSON.parse(raw) as { t0: number; baseFrame?: { tick?: number } };
        return { t0: j.t0, tickBase: j.baseFrame?.tick ?? null };
      };
      const hueco = resumir(lector.chunk({ t: 40_000, n: 1, nivel: 0 }));
      const siguiente = resumir(lector.chunk({ t: 1, n: 8, nivel: 0 }));
      // V37: meta.lagunas incluye (0, 50000) con nivel 0 y el cliente puede saltar el hueco.
      assert.deepEqual(despues, [1, 3]);
      assert.deepEqual(poda, [{ epoca: 0, nivel: 0, t0: 0, t1: 50_000 }]);
      assert.equal(meta.lagunas.some(l => l.t0 === 0 && l.t1 === 50_000), false);
      assert.deepEqual(meta.lagunas, [{ t0: 49_999, t1: 50_001 }]);
      assert.equal(meta.niveles[0]?.t0, 0);
      assert.equal(meta.niveles[0]?.t1, 50_000);
      assert.equal(hueco.tickBase, 0);
      assert.equal(siguiente.t0, 50_000);
      assert.equal(pins.length, 1);
      // El tope justo cabe el primer segmento y el último. Al borrar el del medio el
      // índice crece (WAL) y `podar` lanza igual, con el hueco ya escrito.
      assert.equal(errorPoda, 'La cinta agotó su presupuesto (el tope) conservando los últimos fotogramas y los segmentos fijados.');
    } finally {
      lector.close();
    }
  });
});

test('P4-03 un world.lock corrupto se informa como otra instancia', () => {
  conTemporal('grok-p4-lock-', raiz => {
    const candado = join(raiz, 'mundo', 'world.lock');
    const suelta = acquireLock(candado);
    let segunda = '';
    try { acquireLock(candado); segunda = 'NO lanzó'; }
    catch (error) { segunda = error instanceof Error ? error.message : String(error); }
    const ajena = new DatabaseSync(candado);
    let exclusivaAjena = '';
    try { ajena.exec('BEGIN IMMEDIATE'); exclusivaAjena = 'adquirió BEGIN IMMEDIATE'; }
    catch (error) { exclusivaAjena = error instanceof Error ? error.message : String(error); }
    ajena.close();
    suelta();
    let disfrazDirectorio = '';
    try { acquireLock(raiz); disfrazDirectorio = 'NO lanzó'; }
    catch (error) { disfrazDirectorio = error instanceof Error ? error.message : String(error); }
    const corrupto = join(raiz, 'corrupto.lock');
    writeFileSync(corrupto, 'esto no es sqlite');
    let disfrazCorrupto = '';
    try { acquireLock(corrupto); disfrazCorrupto = 'NO lanzó'; }
    catch (error) { disfrazCorrupto = error instanceof Error ? error.message : String(error); }
    // V37: el fichero corrupto relanza el mensaje de SQLite y no el de otra instancia.
    assert.equal(segunda, 'Another service instance is using this world.');
    assert.equal(exclusivaAjena, 'database is locked');
    assert.equal(disfrazDirectorio, 'unable to open database file');
    assert.equal(disfrazCorrupto, 'Another service instance is using this world.');
  });
});

test('P4-04 un chunk archivado con digest malo da por lleno el minimapa', () => {
  conTemporal('grok-p4-atlas-', raiz => {
    const store = new Store(join(raiz, 'world.sqlite'));
    try {
      const cuerpo = (cx: number): string => {
        const tiles = [];
        for (let i = 0; i < 256; i++) {
          tiles.push({ x: cx * 16 + (i % 16), y: Math.floor(i / 16), terrain: 'soil', moisture: 0, vegetation: 0, food: 0 });
        }
        return JSON.stringify({ key: `${cx},0`, cx, cy: 0, tiles, discovered: true, places: [], lastTick: 0 });
      };
      const bueno = cuerpo(0);
      const insertar = store.db.prepare('INSERT INTO chunks (key,tick,body,digest) VALUES (?,?,?,?)');
      insertar.run('0,0', 0, bueno, createHash('sha256').update(bueno).digest('hex'));
      insertar.run('1,0', 0, cuerpo(1), 'digest-que-no-cierra');
      insertar.run('2,0', 0, cuerpo(2), createHash('sha256').update(cuerpo(2)).digest('hex'));
      let errorLoad = '';
      try { store.loadChunk('1,0', 10); }
      catch (error) { errorLoad = error instanceof Error ? error.message : String(error); }
      const atlas = new MinimapAtlas();
      atlas.fillFromArchive(store, 10);
      const claves = atlas.chunks().map(c => `${c.cx},${c.cy}`);
      atlas.fillFromArchive(store, 10);
      const reintento = atlas.chunks().map(c => `${c.cx},${c.cy}`);
      // V37: 2,0 entra en el atlas y archiveFilled sigue en falso mientras 1,0 no cierre.
      assert.equal(errorLoad, 'Archived chunk checksum or version mismatch. Explicit recovery required.');
      assert.equal(atlas.archiveFilled, true);
      assert.deepEqual(claves, ['0,0']);
      assert.deepEqual(reintento, ['0,0']);
    } finally {
      store.close();
    }
  });
});

test('P5-01 un tick que retrocede no se acusa ni pide resync', async () => {
  class FakeWS {
    static OPEN = 1;
    static CLOSED = 3;
    readyState = 0;
    onopen: (() => void) | null = null;
    onmessage: ((ev: { data: string }) => void) | null = null;
    onerror: (() => void) | null = null;
    onclose: ((ev: { code: number }) => void) | null = null;
    url: string;
    constructor(url: string) {
      this.url = url;
      sock = this;
      queueMicrotask(() => { this.readyState = FakeWS.OPEN; this.onopen?.(); });
    }
    send(m: string): void { sent.push(m); }
    close(): void { this.readyState = FakeWS.CLOSED; }
  }
  const flush = (): Promise<void> => new Promise(resolve => { setImmediate(resolve); });
  const worlds: { seq: number; tag: string }[] = [];
  const sent: string[] = [];
  let sock: FakeWS | null = null;
  let httpSeq = 1000;
  const previoWs = globalThis.WebSocket;
  const previoFetch = globalThis.fetch;
  const globalConLugar = globalThis as { location?: { protocol: string; host: string } };
  const previoLugar = globalConLugar.location;
  const conexiones: Connection[] = [];
  try {
    globalThis.WebSocket = FakeWS as unknown as typeof WebSocket;
    globalConLugar.location = { protocol: 'http:', host: 'lab.local' };
    const frame = (seq: number, tag: string): WorldView => ({
      version: PROTOCOL_VERSION, sequence: seq, tick: seq, day: 1, phase: 'day', weather: 'clear',
      width: 2, height: 2, originX: 0, originY: 0, paused: false,
      tiles: [{ x: 0, y: 0, terrain: 'meadow', food: 0, moisture: 0.5, vegetation: 0.5 }],
      people: [{
        id: 'p', name: tag, role: 'neighbor', x: 0, y: 0, color: '#fff', action: 'explore',
        reason: '', energy: 1, hunger: 0, fatigue: 0, need: '', recentMemory: null,
      }],
      animals: [], structures: [], places: [], events: [], memories: [],
    });
    globalThis.fetch = (async () => ({
      ok: true, status: 200, json: async () => frame(httpSeq, 'http'),
    })) as unknown as typeof fetch;
    async function boot(): Promise<Connection> {
      worlds.length = 0;
      sent.length = 0;
      sock = null;
      const c = new Connection({
        world: w => { worlds.push({ seq: w.sequence, tag: w.people[0]!.name }); },
        result: () => undefined, status: () => undefined, expired: () => undefined,
        error: () => undefined, pending: () => undefined,
      });
      conexiones.push(c);
      c.start();
      for (let i = 0; i < 8; i++) await flush();
      return c;
    }
    const delta = (sequence: number, baseSequence: number) => ({
      type: 'state-delta' as const, baseSequence, sequence,
      tileUpserts: [], tileRemovals: [], peopleUpserts: [], peopleRemovals: [],
      worldPatch: { sequence, tick: sequence },
    });
    await boot();
    sock!.onmessage!({ data: JSON.stringify(delta(800, 1000)) });
    sock!.onmessage!({ data: JSON.stringify(delta(801, 800)) });
    // V37: el delta 800 acusa esa secuencia y pide resync; la vista no se queda en el tick 1000.
    assert.deepEqual(worlds, [{ seq: 1000, tag: 'http' }]);
    assert.deepEqual(sent, []);
    httpSeq = 1000;
    await boot();
    sock!.onmessage!({ data: JSON.stringify({ type: 'state', world: frame(800, 'restaurado') }) });
    sock!.onmessage!({ data: JSON.stringify({ type: 'state', world: frame(1000, 'igual-contenido-nuevo') }) });
    assert.deepEqual(worlds, [{ seq: 1000, tag: 'http' }]);
    assert.deepEqual(sent, ['{"type":"ack","sequence":800}', '{"type":"ack","sequence":1000}']);
    sock!.onmessage!({ data: JSON.stringify({ type: 'state', world: frame(1001, 'siguiente') }) });
    assert.deepEqual(worlds.map(w => w.tag), ['http', 'siguiente']);
    httpSeq = 1000;
    await boot();
    sock!.onmessage!({ data: JSON.stringify(delta(1005, 999)) });
    assert.deepEqual(sent, ['{"type":"resync"}']);
    assert.equal(DVR_LIMITS.liveMargin > 0, true);
  } finally {
    for (const c of conexiones) c.stop();
    globalThis.WebSocket = previoWs;
    globalThis.fetch = previoFetch;
    if (previoLugar === undefined) delete globalConLugar.location;
    else globalConLugar.location = previoLugar;
  }
});

test('P5-02 el borde vivo no entrega un fotograma que salta más de dos pasos', async () => {
  const flush = (): Promise<void> => new Promise(resolve => { setImmediate(resolve); });
  const PASO = 4;
  const CORTE = 100;
  const REANUDA = 112;
  let t1 = 130;
  const ticks = (hasta: number): number[] => {
    const out: number[] = [];
    for (let t = 0; t <= Math.min(CORTE, hasta); t += PASO) out.push(t);
    if (hasta >= REANUDA) for (let t = REANUDA; t <= hasta; t += PASO) out.push(t);
    return out;
  };
  const frame = (tick: number): WorldView => ({
    version: PROTOCOL_VERSION, sequence: tick, tick, day: 1, phase: 'day', weather: 'clear',
    width: 2, height: 2, originX: 0, originY: 0,
    tiles: [{ x: 0, y: 0, terrain: 'meadow', food: 0, moisture: 0.5, vegetation: 0.5 }],
    people: [{
      id: 'p', name: 'P', role: 'neighbor', x: 0, y: 0, color: '#fff', action: 'explore',
      reason: '', energy: 1, hunger: 0, fatigue: 0, need: '', recentMemory: null,
    }],
    animals: [], structures: [], places: [], events: [], memories: [],
  });
  const emitted: { tick: number; reason: string; discontinuity: boolean }[] = [];
  const player = new DvrPlayer({
    metaPollMs: 0,
    fetchMeta: async (): Promise<CintaMeta> => {
      const todos = ticks(t1);
      return {
        version: 3, estado: 'ok', epoca: 1, t0: 0, t1, hz: 120, bytes: 1, topeBytes: CINTA.topeBytes,
        niveles: [{ nivel: 0, paso: PASO, t0: 0, t1, bytes: 1, fotogramas: todos.length }],
        bifurcaciones: [],
        lagunas: [{ t0: CORTE, t1: REANUDA }],
        serie: [{ t: 0, poblacion: 1, nacimientos: 0, muertes: 0, fauna: 0, estructuras: 0, sustancias: 0, hz: 120 }],
      };
    },
    fetchChunk: async (req): Promise<ChunkResp> => {
      const lado = req.t <= CORTE ? ticks(t1).filter(t => t <= CORTE) : ticks(t1).filter(t => t >= REANUDA);
      let i0 = 0;
      for (let i = 0; i < lado.length; i++) if (lado[i]! <= req.t) i0 = i;
      if (!lado.length || (lado[i0]! > req.t && req.t < REANUDA)) {
        return { nivel: 0, paso: PASO, epoca: 1, t0: req.t, t1: req.t, hayMas: false, deltas: [] };
      }
      const elegidos = lado.slice(i0, i0 + Math.max(1, req.n));
      const primero = elegidos[0]!;
      return {
        nivel: 0, paso: PASO, epoca: 1, t0: primero, t1: elegidos.at(-1)!, hayMas: elegidos.at(-1)! < t1,
        baseFrame: frame(primero),
        deltas: elegidos.slice(1).map(t => ({ tick: t, sequence: t, day: 1, phase: 'day' as const, weather: 'clear' as const })),
      };
    },
    onFrame: (vista, info: DvrFrameInfo) => {
      emitted.push({ tick: vista.tick, reason: info.reason, discontinuity: info.discontinuity });
    },
  });
  try {
    await player.start();
    await flush();
    await player.jumpToLiveEdge();
    await flush();
    await flush();
    assert.equal(player.modoReloj, 'borde-vivo');
    assert.equal(player.currentTick, 100);
    t1 = 200;
    await player.pollMeta();
    await flush();
    emitted.length = 0;
    for (let i = 0; i < 40; i++) {
      player.advance(1_000 + i * 16);
      await flush();
    }
    // V37: el fotograma 112, ya en cola, se entrega con discontinuity aunque el salto pase de paso*2.
    assert.equal(player.currentTick, 100);
    assert.equal(emitted.length, 0);
    assert.equal(player.bufferedAhead, 23);
    assert.ok(player.snapshot().maxTick - DVR_LIMITS.liveMargin - player.currentTick <= DVR_LIMITS.bordeJumpTicks);
    t1 = 500;
    await player.pollMeta();
    await flush();
    emitted.length = 0;
    for (let i = 0; i < 30; i++) {
      player.advance(5_000 + i * 16);
      await flush();
    }
    assert.equal(player.currentTick, 468);
    assert.deepEqual(emitted, [{ tick: 468, reason: 'seek', discontinuity: true }]);
  } finally {
    player.stop();
  }
});

test('P5-03 el sello de tesela Int32 niega el tick 2^31', () => {
  const tile: Tile = { x: 0, y: 0, terrain: 'meadow', food: 0, moisture: 0.5, vegetation: 0.5 };
  function probe(tick: number): { sello: number | undefined; sin: number; stale: number; con: number } {
    const cache = new ClientTileCache();
    cache.ingest([tile], tick, 3);
    const sinVivo = cache.composeCoherentViewport(0, 0, 1, 1, tick, 3);
    const conVivo = cache.composeCoherentViewport(0, 0, 1, 1, tick, 3, [tile]);
    return {
      sello: cache.peekStamp(0, 0)?.tick,
      sin: sinVivo.tiles.length,
      stale: sinVivo.staleCount,
      con: conVivo.tiles.length,
    };
  }
  const ok = probe(2 ** 31 - 1);
  const envuelto = probe(2 ** 31);
  // V37: el sello de 2^31 es 2147483648 y la ventana sin liveTiles compone esa tesela.
  assert.equal(ok.sello, 2147483647);
  assert.equal(ok.sin, 1);
  assert.equal(ok.stale, 0);
  assert.equal(envuelto.sello, -2147483648);
  assert.equal(envuelto.sin, 0);
  assert.equal(envuelto.stale, 1);
  assert.equal(envuelto.con, 1);
});
