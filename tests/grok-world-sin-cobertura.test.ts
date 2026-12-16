/**
 * Cobertura directa de módulos del mundo sin import previo en tests:
 * actuar, ecología, legado, SoA, teselas y el cimiento GPU sin dispositivo físico.
 */
import assert from 'node:assert/strict';
import { channel } from 'node:diagnostics_channel';
import test from 'node:test';
import { deserialize, serialize } from 'node:v8';
import type { LegacyRecord } from '../src/shared/demography.js';
import type { Gesture, Tile } from '../src/shared/types.js';
import {
  actuarPersona, bodyAndAction, elegirPersona, prepararPaso,
} from '../src/world/actuar/cuerpo.js';
import {
  CAMPOS_OIDO, OIDO_ANCHO, WHISPER_INTENT_LABEL, advanceWhispers, aplicarGestoAct, aplicarOrden,
  applyGesture, enviarGesto, submitWhisper, susurrosPorFrente, validateWhisper,
} from '../src/world/actuar/gestos.js';
import { leyActuar } from '../src/world/actuar/ley-actuar.js';
import { CRECIMIENTO_COMIDA, HAMBRE_POR_PASO, SED_POR_PASO } from '../src/world/ecologia-constantes.js';
import { CLIMATE_STRIDE, runParallelEcology } from '../src/world/ecology-kernel.js';
import { escuchaDe, founderGenome } from '../src/world/genetics.js';
import type { DispositivoGpu } from '../src/world/gpu-nativo/dispositivo.js';
import { PTX_AUTOPRUEBA, autopruebaGpu } from '../src/world/gpu-nativo/autoprueba.js';
import { ResidenciaVram } from '../src/world/gpu-nativo/residencia.js';
import { HOLGURA_SAB, PAGINA, StagingDoble } from '../src/world/gpu-nativo/staging.js';
import { CostePercepcion } from '../src/world/gpu/coste-percepcion.js';
import { demographicTraits } from '../src/world/demography.js';
import type { CtxF0, CtxLey } from '../src/world/motor/acceso.js';
import {
  CAMPOS_CUERPO, CUERPO_ANCHO, Clase, GENOMA_ANCHO, REF_NULA, TipoIntento, slotDe,
  type Intento,
} from '../src/world/motor/contratos.js';
import { CapaLegadoCorte, CustodiaLegado, indexarLegadoCorte } from '../src/world/motor/custodia-legado.js';
import { iniciarPerfilPasoMateria } from '../src/world/motor/perfil-materia.js';
import { createWorld } from '../src/world/mundo/crear.js';
import { ecology } from '../src/world/mundo/ecologia.js';
import { migrateWorld } from '../src/world/mundo/migrar.js';
import type { Person, World } from '../src/world/mundo/tipos.js';
import { DEFAULT_PARAMS, paramsOf, setParams } from '../src/world/params.js';
import { listaInvariantes, registrar } from '../src/world/registro-invariantes.js';
import { PageArena } from '../src/world/soa/arena.js';
import { CAMPOS_FAUNA, COLUMNA_FAUNA, FAUNA_ANCHO, escribirFilaFaunaV23 } from '../src/world/soa/fauna-v23.js';
import { TablaOrganismosSoA } from '../src/world/soa/organismos.js';
import { COLUMNAS_CEREBRO_FRENTE, PersonasSoA } from '../src/world/soa/personas.js';
import { Presence } from '../src/world/soa/presencia.js';
import { worldContext } from '../src/world/spatial.js';
import {
  ANCHO_TESELA, SNAPSHOT_TILE_FIELDS, encodeSnapshotTileRows, materializarTuplaTesela, rocaValida,
} from '../src/world/teselas-snapshot.js';

const SEMILLA = 20261216;
const RASGOS = { curiosity: 0.4, sociability: 0.5, industriousness: 0.6, care: 0.3, resilience: 0.7 };

function clamp01(n: number): number {
  return Math.max(0, Math.min(1, n));
}

/** Lo que queda al volcar un número en una columna `f32`. */
function f32(n: number): number {
  return Math.fround(n);
}

/** Misma aritmética que el bucle serie de `ecology` y el cuerpo sin clima de `runParallelEcology`. */
function pasoEcologia(
  moisture: number, vegetation: number, food: number, light: number, lluvia: boolean, cercaDeAgua: boolean,
  escalas: { lluvia: number; evaporacion: number; crecimiento: number } = { lluvia: 1, evaporacion: 1, crecimiento: 1 },
): { moisture: number; vegetation: number; food: number } {
  const { capacidadBosque, velocidadRegeneracion, decaimientoComida } = DEFAULT_PARAMS.recursos;
  const humedad = clamp01(moisture + (lluvia ? 0.012 * escalas.lluvia : 0) + (cercaDeAgua ? 0.008 : 0)
    - (0.0015 + light * 0.001) * escalas.evaporacion);
  const hueco = 1 - vegetation / capacidadBosque;
  const crecimiento = velocidadRegeneracion * escalas.crecimiento * light * humedad * 0.007 * hueco;
  const vegetacion = clamp01(vegetation + crecimiento - (humedad < 0.15 ? 0.0015 : 0.0001));
  const huecoComida = 1 - food / capacidadBosque;
  const comida = clamp01(food + velocidadRegeneracion * escalas.crecimiento * light * humedad * vegetacion
    * CRECIMIENTO_COMIDA * huecoComida - decaimientoComida);
  return { moisture: humedad, vegetation: vegetacion, food: comida };
}

function uniforme(rng: number): { rng: number; u: number } {
  const siguiente = (Math.imul(rng, 1664525) + 1013904223) >>> 0;
  return { rng: siguiente, u: siguiente / 4294967296 };
}

function comoMundo(parcial: object): World {
  return parcial as World;
}

function comoPersona(parcial: object): Person {
  return parcial as Person;
}

function comoLey(parcial: object): CtxLey {
  return parcial as CtxLey;
}

function suelo(x: number, y: number, vegetation = 0.2): Tile {
  return { x, y, terrain: 'soil', moisture: 0.5, vegetation, food: 0.1, biome: 'forest' };
}

function personaBase(id: string, x: number, y: number, action: Person['action'] = 'explore'): Person {
  return comoPersona({
    id, name: id === 's' ? 'S' : 'Nara', role: id === 's' ? 'S' : 'neighbor',
    x, y, hunger: 0.2, thirst: 0.1, fatigue: action === 'rest' ? 0.4 : 0.2, energy: 0.8,
    action, target: { x, y }, decisionAt: 80, closeness: 0.1, socialLoad: 0.2,
    genome: founderGenome(SEMILLA, id, RASGOS, 0), inventory: 0, command: null, lastDispute: -30,
    work: 3, controlMode: 'auto', experiences: [],
    technology: { items: [], waterPreparation: { pendiente: true }, project: undefined },
  });
}

function mundoPlano(tick: number, tiles: Tile[], people: Person[], rng = SEMILLA): World {
  const mundo = comoMundo({
    tick, weather: 'clear', seed: SEMILLA, rng, tiles, people,
    events: [], eventCounter: 0, lastGestureTick: -30,
    places: [{ id: 'claro', x: tiles[0]?.x ?? 0, y: tiles[0]?.y ?? 0 }],
    memories: [{ id: 'm1', title: 'El claro', placeId: 'claro', source: 'sample' }],
    invitations: [], reminders: [], whispers: [], structures: [],
    shelterBenefitEnabled: false, adaptationEnabled: false,
  });
  setParams(mundo, DEFAULT_PARAMS);
  assert.equal(paramsOf(mundo).motor.hilos, 1);
  assert.deepEqual(paramsOf(mundo).motor.gpu, []);
  return mundo;
}

function intentoGesto(bytes: Uint8Array | null, a: number): Intento {
  return {
    tipo: TipoIntento.Gesto, de: REF_NULA, a, celda: -1, lote: REF_NULA,
    nonce: 1, materia: null, dato: null, bytes,
  };
}

function legadoDe(): LegacyRecord {
  const genome = founderGenome(SEMILLA, 'legado', RASGOS, 0);
  return {
    id: 'legado-grok', name: 'Vecina de archivo', role: 'neighbor', generation: 0, parents: [],
    bornAt: 0, diedAt: 0, cause: 'exposure', genome, traits: demographicTraits(genome), communityId: null,
  };
}

test('prepararPaso, elegir y actuar avanzan el cuerpo sin redecidir en h=1', () => {
  const persona = personaBase('s', 4, 5);
  const mundo = mundoPlano(1, [suelo(4, 5)], [persona]);
  const paso = prepararPaso(mundo, persona, undefined, null, 4);
  assert.equal(paso.chunkInicio, 4);
  assert.equal(paso.fast, undefined);
  assert.equal(paso.tile.x, 4);
  assert.equal(paso.tile.y, 5);
  assert.equal(paso.physiology.resilience, RASGOS.resilience);
  const hambre = persona.hunger;
  const sed = persona.thirst;
  const energia = persona.energy;
  const fatiga = persona.fatigue;
  assert.equal(elegirPersona(mundo, persona, paso), true);
  assert.equal(persona.technology.waterPreparation, undefined);
  assert.equal(persona.decisionAt, 80);
  assert.equal(persona.hunger, clamp01(hambre + HAMBRE_POR_PASO * paso.physiology.foodDemand));
  assert.equal(persona.thirst, clamp01(sed + SED_POR_PASO * paso.physiology.waterDemand));
  assert.equal(persona.energy, clamp01(energia - 0.00007));
  assert.equal(persona.fatigue, clamp01(fatiga + 0.00009));
  assert.equal(persona.closeness, 0.1 + 0.0001);
  assert.equal(persona.socialLoad, 0.2 - 0.0008);
  actuarPersona(mundo, persona, paso);
  assert.equal(persona.need, 'Recorrer');
  assert.equal(persona.x, 4);

  const descansa = personaBase('nara', 4, 5, 'rest');
  const mundoDescanso = mundoPlano(1, [suelo(4, 5)], [descansa]);
  const pasoDescanso = prepararPaso(mundoDescanso, descansa);
  assert.equal(pasoDescanso.chunkInicio, null);
  const fatigaAntes = descansa.fatigue;
  actuarPersona(mundoDescanso, descansa, pasoDescanso);
  assert.equal(descansa.fatigue, clamp01(fatigaAntes - 0.0018 * 0.55));
  assert.ok(descansa.energy > 0.8);

  const otra = personaBase('i', 4, 5);
  const mundoOtra = mundoPlano(1, [suelo(4, 5)], [otra]);
  const hambreAntes = otra.hunger;
  bodyAndAction(mundoOtra, otra, undefined, undefined, null);
  assert.ok(otra.hunger > hambreAntes);
  assert.equal(otra.need, 'Recorrer');
  assert.equal(otra.decisionAt, 80);
});

test('gestos, susurros y la ley act cubren orden, rechazo y oído', () => {
  assert.equal(WHISPER_INTENT_LABEL.travel, 'viajar hasta allí');
  assert.equal(WHISPER_INTENT_LABEL.explore, 'explorar esa región');
  assert.equal(WHISPER_INTENT_LABEL.gather, 'recolectar materiales allí');
  assert.equal(WHISPER_INTENT_LABEL.build, 'construir allí');
  assert.equal(WHISPER_INTENT_LABEL.craft, 'trabajar un oficio allí');
  assert.equal(WHISPER_INTENT_LABEL.tend, 'cuidar a los animales de allí');

  const persona = personaBase('s', 2, 3);
  const tierra = suelo(2, 3, 0.2);
  const agua: Tile = { x: 8, y: 8, terrain: 'water', moisture: 1, vegetation: 0, food: 0, biome: 'ocean' };
  const mundo = mundoPlano(0, [tierra, agua], [persona]);

  const fuera = applyGesture(mundo, { id: 'g0', kind: 'plant', x: 1.5, y: 2 }, 1);
  assert.equal(fuera.accepted, false);
  assert.equal(fuera.tick, 0);
  assert.equal(fuera.order, 1);
  assert.match(fuera.message, /coordenadas/);

  const desconocida = applyGesture(mundo, { id: 'g1', kind: 'command', x: 2, y: 3, agentId: 'nadie', order: 'rest' }, 2);
  assert.equal(desconocida.accepted, false);
  const lejos = applyGesture(mundo, { id: 'g2', kind: 'command', x: 5000, y: 3, agentId: 's', order: 'rest' }, 3);
  assert.equal(lejos.accepted, false);
  assert.match(lejos.message, /4096/);

  const plantado = applyGesture(mundo, { id: 'g3', kind: 'plant', x: 2, y: 3 }, 4);
  assert.equal(plantado.accepted, true);
  assert.equal(tierra.vegetation, 0.32);
  assert.equal(mundo.lastGestureTick, 0);
  assert.equal(mundo.events.length, 1);

  const cubierto = suelo(6, 6, 0.96);
  const mundoCubierto = mundoPlano(0, [cubierto], [personaBase('s', 6, 6)]);
  const rechazoPlanta = applyGesture(mundoCubierto, { id: 'g4', kind: 'plant', x: 6, y: 6 }, 1);
  assert.equal(rechazoPlanta.accepted, false);

  mundo.tick = 40;
  const invitada = applyGesture(mundo, { id: 'g5', kind: 'invite', x: 2, y: 3 }, 5);
  assert.equal(invitada.accepted, true);
  assert.equal(mundo.invitations.length, 1);
  assert.equal(persona.decisionAt, 41);
  const recuerdo = applyGesture(mundo, { id: 'g6', kind: 'remember', x: 2, y: 3, memoryId: 'm1' }, 6);
  assert.equal(recuerdo.accepted, false);
  mundo.lastGestureTick = -30;
  const recordado = applyGesture(mundo, { id: 'g7', kind: 'remember', x: 2, y: 3, memoryId: 'm1' }, 7);
  assert.equal(recordado.accepted, true);
  assert.equal(mundo.reminders.length, 1);
  const inventado = applyGesture(mundo, { id: 'g8', kind: 'no-existe' as Gesture['kind'], x: 2, y: 3 }, 8);
  assert.equal(inventado.accepted, false);

  assert.throws(() => validateWhisper(mundo, { x: 1.2, y: 3, intent: 'travel' }), /fuera del mundo/);
  assert.throws(() => validateWhisper(mundo, { x: 8, y: 8, intent: 'explore' }), /agua/);
  assert.throws(() => validateWhisper(mundo, { personId: 'muerta', x: 2, y: 3, intent: 'gather' }), /ya no vive/);
  assert.equal(validateWhisper(mundo, { personId: 's', x: 2, y: 3, intent: 'craft' })?.id, 's');
  const susurro = submitWhisper(mundo, { personId: 's', intent: 'build', x: 2, y: 3, note: '  casa  ' });
  assert.equal(susurro.status, 'latent');
  assert.equal(susurro.id, `w-${mundo.tick}-1`);
  assert.equal(susurro.personName, 'S');
  assert.equal(susurro.note, '  casa  ');
  const eventos = mundo.events.length;
  advanceWhispers(mundo);
  assert.equal(susurro.status, 'latent');
  mundo.tick = 47;
  advanceWhispers(mundo);
  assert.equal(susurro.status, 'latent');
  assert.equal(mundo.events.length, eventos);

  const sucesos: string[] = [];
  aplicarOrden(mundo, persona, 'rest', 9, 10, evento => { sucesos.push(evento.text); return evento; });
  assert.equal(persona.command?.order, 'rest');
  assert.equal(persona.command?.x, 9);
  assert.equal(persona.controlMode, 'directed');
  assert.equal(persona.work, 0);
  assert.equal(persona.decisionAt, mundo.tick);
  assert.equal(sucesos.length, 1);
  aplicarOrden(mundo, persona, 'auto', 0, 0, () => undefined);
  assert.equal(persona.command === null, true);
  assert.equal(persona.controlMode, 'auto');

  const enviados: Intento[] = [];
  const dueno = new Int32Array([4]);
  enviarGesto(comoLey({
    frente: { dueno },
    buzon: { enviar(destino: number, i: Intento) { enviados.push({ ...i, destino } as Intento); } },
    id: () => 42,
  }), 0, { act: 'despertar' });
  assert.equal(enviados.length, 1);
  assert.equal(enviados[0]!.tipo, TipoIntento.Gesto);
  assert.equal(enviados[0]!.nonce, 42);
  assert.equal((deserialize(enviados[0]!.bytes!) as { act: string }).act, 'despertar');

  persona.uid = 3;
  persona.decisionAt = 100;
  const ctx = comoLey({
    personas: new Map([[0, persona]]),
    ref: (uid: number) => uid === 3 ? 0 : REF_NULA,
    mundo, suceso: () => 'e9',
  });
  assert.equal(aplicarGestoAct(ctx, intentoGesto(null, 0)), 'paso');
  assert.equal(aplicarGestoAct(ctx, intentoGesto(serialize(1), 0)), 'paso');
  assert.equal(aplicarGestoAct(ctx, intentoGesto(serialize({ sin: true }), 0)), 'paso');
  assert.equal(aplicarGestoAct(ctx, intentoGesto(serialize({ act: 'despertar' }), 5)), 'rechazo');
  assert.equal(aplicarGestoAct(ctx, intentoGesto(serialize({ act: 'despertar' }), 0)), 'hecho');
  assert.equal(persona.decisionAt, mundo.tick + 1);
  assert.equal(aplicarGestoAct(ctx, intentoGesto(serialize({ act: 'orden', order: 'gather', x: 1, y: 1 }), 0)), 'hecho');
  assert.equal(persona.command?.order, 'gather');
  const oido = aplicarGestoAct(ctx, intentoGesto(serialize({
    act: 'susurro', que: 'oido', tick: 3,
    registro: { id: 'w-0-9', createdTick: 0, intent: 'travel', x: 2, y: 3, note: 'norte', status: 'heard' },
  }), 0));
  assert.equal(oido, 'hecho');
  assert.equal(mundo.whispers?.some(w => w.id === 'w-0-9'), true);
  assert.equal(persona.recentMemory, 'Un susurro le llamó a otro lugar.');

  const vacio = comoMundo({ tick: 3, whispers: [{ status: 'latent' }] });
  susurrosPorFrente(comoLey({ mundo: vacio }) as CtxF0);
  assert.equal(vacio.tick, 3);
  const sinPendientes = comoMundo({ tick: 10, whispers: [] });
  susurrosPorFrente(comoLey({ mundo: sinPendientes }) as CtxF0);

  assert.equal(leyActuar.id, 'act');
  assert.equal(leyActuar.interruptor, 'intentos');
  assert.deepEqual(leyActuar.sustituye, ['personas', 'susurros']);
  assert.deepEqual(leyActuar.columnas, [['act.oido', 'f32', OIDO_ANCHO]]);
  assert.equal(leyActuar.F0, susurrosPorFrente);
  assert.equal(leyActuar.aplicar?.Gesto, aplicarGestoAct);
  const fase = comoMundo({ tick: 4, people: [] });
  leyActuar.F3!(comoLey({ mundo: fase }));
  leyActuar.F4!(comoLey({ mundo: fase }));
  const oidoFrente = new Float32Array(OIDO_ANCHO);
  let filas = 0;
  leyActuar.F6!(comoLey({
    personas: new Map([[0, persona]]),
    escritura: {
      fila() { filas += 1; },
      f32(nombre: string) {
        assert.equal(nombre, 'act.oido');
        return oidoFrente;
      },
    },
  }));
  assert.equal(filas, 1);
  assert.equal(oidoFrente[CAMPOS_OIDO.fatiga], f32(persona.fatigue));
  assert.equal(oidoFrente[CAMPOS_OIDO.explora], persona.action === 'explore' ? 1 : 0);
  assert.equal(oidoFrente[CAMPOS_OIDO.objetivoX], persona.target.x);
  assert.equal(oidoFrente[CAMPOS_OIDO.objetivoY], persona.target.y);
  assert.equal(oidoFrente[CAMPOS_OIDO.escucha], f32(escuchaDe(persona.genome)));
});

test('ecología serie y paralela coinciden con la misma aritmética y semilla', () => {
  assert.equal(CLIMATE_STRIDE, 3);
  const quieta = suelo(0, 0);
  const humedadQuieta = quieta.moisture;
  const mundoQuieto = mundoPlano(1, [quieta], []);
  ecology(mundoQuieto);
  assert.equal(quieta.moisture, humedadQuieta);
  assert.equal(mundoQuieto.weather, 'clear');
  assert.equal(mundoQuieto.rng, SEMILLA);

  const tierra = suelo(0, 0);
  const mar: Tile = { x: 1, y: 0, terrain: 'water', moisture: 0.9, vegetation: 0, food: 0, biome: 'ocean' };
  const mundo = mundoPlano(300, [tierra, mar], []);
  const esperado = pasoEcologia(0.5, 0.2, 0.1, 1, false, true);
  ecology(mundo);
  assert.equal(tierra.moisture, esperado.moisture);
  assert.equal(tierra.vegetation, esperado.vegetation);
  assert.equal(tierra.food, esperado.food);
  assert.equal(mar.moisture, 0.9);

  const otraTierra = suelo(0, 0);
  const otroMar: Tile = { ...mar };
  const repeticion = mundoPlano(300, [otraTierra, otroMar], []);
  ecology(repeticion);
  assert.equal(otraTierra.moisture, tierra.moisture);
  assert.equal(otraTierra.vegetation, tierra.vegetation);
  assert.equal(otraTierra.food, tierra.food);

  const sorteo = uniforme(1);
  const lluviosa = suelo(0, 0);
  const mundoLluvia = mundoPlano(600, [lluviosa, { ...mar }], [], 1);
  ecology(mundoLluvia);
  const llueve = sorteo.u < 0.4;
  assert.equal(mundoLluvia.weather, llueve ? 'rain' : 'clear');
  assert.equal(mundoLluvia.rng, sorteo.rng);
  assert.equal(mundoLluvia.events.length, llueve ? 1 : 0);
  const conLluvia = pasoEcologia(0.5, 0.2, 0.1, 1, llueve, true);
  assert.equal(lluviosa.moisture, conLluvia.moisture);

  const celdas = 2;
  const sab = (bytes: number) => new SharedArrayBuffer(bytes);
  const f64 = () => sab(celdas * 8);
  const moisture = new Float64Array(f64());
  const vegetation = new Float64Array(f64());
  const food = new Float64Array(f64());
  const wood = new Float64Array(f64());
  const growth = new Float64Array(f64());
  moisture[0] = 0.5; vegetation[0] = 0.2; food[0] = 0.1; wood[0] = 4.5; wood[1] = 1; growth[0] = 0.25;
  moisture[1] = 0.3;
  const terrain = new Uint8Array(sab(celdas));
  const biome = new Uint8Array(sab(celdas));
  terrain[1] = 1; biome[0] = 2;
  const stamps = new Uint32Array(sab(celdas * 4));
  stamps[0] = 7; stamps[1] = 7;
  const around = new Int32Array(sab(9 * 4));
  around.fill(-1); around[4] = 0;
  const cells = new Int32Array(sab(celdas * 4));
  cells[0] = 0; cells[1] = 1;
  const dirty = new Uint8Array(sab(4));
  const cola = new Int32Array(sab(4));
  const clima = new Float64Array(sab(CLIMATE_STRIDE * 8));
  clima[0] = 2; clima[1] = 1; clima[2] = 0.5;
  const cero = () => sab(celdas * 8);
  const u8 = () => sab(celdas);
  const buffers = {
    cells: cells.buffer, stamps: stamps.buffer, around: around.buffer,
    moisture: moisture.buffer, moistureBack: f64(), vegetation: vegetation.buffer, vegetationBack: f64(),
    food: food.buffer, foodBack: f64(), wood: wood.buffer, woodBack: f64(),
    growth: growth.buffer, growthBack: f64(), fertility: cero(), fertilityBack: cero(),
    cultivation: cero(), cultivationBack: cero(), traffic: cero(), trafficBack: cero(),
    drinkingWater: cero(), drinkingWaterBack: cero(), life: cero(), lifeBack: cero(),
    terrain: terrain.buffer, terrainBack: u8(), biome: biome.buffer, biomeBack: u8(),
    feature: u8(), featureBack: u8(), dirty: dirty.buffer, woodAddedQueue: cola.buffer,
  };
  runParallelEcology({
    regions: [{ id: 'p0', begin: 0, end: 2 }], buffers, workerIndex: 0,
    params: { phase: 'ecologia', weather: 'clear', light: 1, version: 7, recursos: DEFAULT_PARAMS.recursos },
  });
  const espaldaHumedad = new Float64Array(buffers.moistureBack);
  const espaldaVegetacion = new Float64Array(buffers.vegetationBack);
  const espaldaComida = new Float64Array(buffers.foodBack);
  const espaldaMadera = new Float64Array(buffers.woodBack);
  const espaldaCrecimiento = new Float64Array(buffers.growthBack);
  assert.equal(espaldaHumedad[0], esperado.moisture);
  assert.equal(espaldaVegetacion[0], esperado.vegetation);
  assert.equal(espaldaComida[0], esperado.food);
  assert.equal(espaldaHumedad[1], 0.3);
  assert.equal(espaldaMadera[0], 4.5);
  assert.equal(espaldaMadera[1], 1);
  assert.equal(espaldaCrecimiento[0], 0.25);
  assert.equal(dirty[0], 1);
  assert.equal(cola[0], 1);

  const conClima = pasoEcologia(0.5, 0.2, 0.1, 0.4, true, true, { lluvia: 2, evaporacion: 1, crecimiento: 0.5 });
  runParallelEcology({
    regions: [{ id: 'p0', begin: 0, end: 1 }], workerIndex: 0,
    buffers: { ...buffers, climate: clima.buffer },
    params: { phase: 'ecologia', weather: 'rain', light: 0.4, version: 7, recursos: DEFAULT_PARAMS.recursos },
  });
  assert.equal(new Float64Array(buffers.moistureBack)[0], conClima.moisture);
  assert.equal(new Float64Array(buffers.vegetationBack)[0], conClima.vegetation);
  assert.equal(new Float64Array(buffers.foodBack)[0], conClima.food);
});

test('el coste de percepción muestrea, pospone y sonda con el mismo plan', () => {
  const coste = new CostePercepcion();
  const planes = [] as const;
  const rutas: number[][] = [[1], [2]];
  const elegidas: number[][] = [];
  for (let i = 0; i < 64; i++) {
    const elegida = coste.elegir(planes, 4, rutas);
    elegidas.push([...elegida.tarjetas]);
    elegida.observar(elegida.tarjetas[0] === 2 ? 4 : 40);
  }
  assert.deepEqual(elegidas[0], [1]);
  assert.deepEqual(elegidas[1], [2]);
  assert.deepEqual(elegidas[2], [1]);
  assert.deepEqual(elegidas[3], [2]);
  assert.deepEqual(elegidas[4], [2]);
  assert.deepEqual(elegidas[62], [2]);
  assert.deepEqual(elegidas[63], [1]);

  const cerca = new CostePercepcion();
  const planesCerca = [] as const;
  const ajustadas: number[][] = [];
  for (let i = 0; i < 5; i++) {
    const elegida = cerca.elegir(planesCerca, 4, rutas);
    ajustadas.push([...elegida.tarjetas]);
    elegida.observar(elegida.tarjetas[0] === 2 ? 38.4 : 40);
  }
  assert.deepEqual(ajustadas[4], [1]);

  const pospuesta = new CostePercepcion();
  const clave = [] as const;
  pospuesta.elegir(clave, 4, [[9]]).posponer();
  assert.deepEqual(pospuesta.elegir(clave, 4, [[9], [8]]).tarjetas, [8]);
  const unica = new CostePercepcion();
  const sola = [] as const;
  unica.elegir(sola, 4, [[9]]).posponer();
  assert.deepEqual(unica.elegir(sola, 4, [[9]]).tarjetas, [9]);

  const bandas = new CostePercepcion();
  const compartido = [] as const;
  bandas.elegir(compartido, 4, rutas).observar(40);
  assert.deepEqual(bandas.elegir(compartido, 1024, rutas).tarjetas, [1]);
});

test('la custodia separa el legado y la capa lo revoca', () => {
  const registro = legadoDe();
  const mundo = { retiredLegacy: [registro] };
  const custodia = new CustodiaLegado(mundo);
  const token = { solicitud: 1n, epoca: 2, tick: 0 };
  assert.throws(() => custodia.separar(token), /no pertenece/);
  const copia = custodia.capturar(token);
  assert.equal(copia[0], registro);
  const renovada = custodia.capturar(token);
  assert.equal(renovada[0], registro);
  mundo.retiredLegacy.push(legadoDe());
  mundo.retiredLegacy[1]!.id = 'legado-extra';
  assert.throws(() => custodia.separar(token), /cambió/);
  mundo.retiredLegacy.pop();
  custodia.separar(token);
  assert.equal(mundo.retiredLegacy.length, 0);
  assert.throws(() => custodia.capturar(token), /pendiente/);
  custodia.descartarCandidato();
  mundo.retiredLegacy.push(registro);
  custodia.resolver(token, true);
  assert.equal(mundo.retiredLegacy[0], registro);
  assert.equal(mundo.retiredLegacy[1], registro);
  assert.throws(() => custodia.resolver(token, false), /no pertenece/);

  const otra = new CustodiaLegado(mundo);
  const token2 = { solicitud: 2n, epoca: 2, tick: 0 };
  otra.capturar(token2);
  otra.descartarCandidato();
  assert.throws(() => otra.separar(token2), /no pertenece/);

  const mapa = indexarLegadoCorte([[registro]], 0);
  const clon = mapa.get(registro.id);
  assert.ok(clon);
  assert.notEqual(clon, registro);
  clon.name = 'Otra';
  assert.equal(registro.name, 'Vecina de archivo');
  assert.throws(() => indexarLegadoCorte([[registro], [structuredClone(registro)]], 0), /repetida/);
  assert.throws(() => indexarLegadoCorte([[{ id: 'x' } as LegacyRecord]], 0), /inválido/);

  const anfitrion = comoMundo({});
  const capa = new CapaLegadoCorte(anfitrion, mapa);
  const leer = worldContext(anfitrion).loadLegacy;
  assert.equal(typeof leer, 'function');
  const leido = leer!(registro.id, 0);
  assert.equal(leido?.id, registro.id);
  assert.notEqual(leido, registro);
  assert.equal(leer!(registro.id, -1), null);
  assert.equal(leer!('ausente', 0), null);
  capa.desvincular();
  assert.equal(worldContext(anfitrion).loadLegacy, undefined);
  assert.equal(leer!(registro.id, 0)?.name, 'Otra');
  capa.revocar();
  assert.equal(leer!(registro.id, 0), null);
});

test('el perfil de materia solo publica si hay quien escuche', () => {
  assert.equal(iniciarPerfilPasoMateria(), undefined);
  const canal = channel('atlas:materia:paso');
  const vistos: { paginas: number; paginasCpu: number; fallos: number; ms: number }[] = [];
  const oir = (mensaje: unknown): void => {
    vistos.push(mensaje as { paginas: number; paginasCpu: number; fallos: number; ms: number });
  };
  canal.subscribe(oir);
  try {
    const cerrar = iniciarPerfilPasoMateria();
    assert.equal(typeof cerrar, 'function');
    cerrar!(4, 2, 1);
    assert.equal(vistos.length, 1);
    assert.equal(vistos[0]!.paginas, 4);
    assert.equal(vistos[0]!.paginasCpu, 2);
    assert.equal(vistos[0]!.fallos, 1);
    assert.ok(vistos[0]!.ms >= 0);
  } finally {
    canal.unsubscribe(oir);
  }
  assert.equal(iniciarPerfilPasoMateria(), undefined);
});

test('migrateWorld conserva el mundo vigente con h=1 y rechaza uno ajeno', () => {
  assert.throws(() => migrateWorld(null), /Estado del mundo inválido/);
  assert.throws(() => migrateWorld({ version: 99 }), /Estado del mundo inválido/);
  const mundo = createWorld(SEMILLA);
  assert.equal(paramsOf(mundo).motor.hilos, 1);
  assert.equal(mundo.seed, SEMILLA);
  const migrado = migrateWorld(mundo);
  assert.equal(migrado, mundo);
  assert.equal(migrado.version, 14);
  assert.equal(migrado.technology.checkpoint?.reason, 'initial');
  assert.ok(migrado.chronicleJournal);
  assert.equal(migrado.people.length >= 2, true);
});

test('el registro de invariantes acepta, lista y retira', () => {
  const id = 'grok-sin-cobertura';
  const quitar = registrar({
    id, carril: 'act', gravedad: 'blanda', cadaTicks: 1, alcance: 'global',
    comprobar: () => [],
  });
  try {
    const hallada = listaInvariantes().find(entrada => entrada.id === id);
    assert.ok(hallada);
    assert.equal(hallada.gravedad, 'blanda');
    assert.deepEqual(hallada.comprobar(comoMundo({}), { chunkX: 0, chunkY: 0 }), []);
    assert.throws(() => { hallada.carril = 'otro'; });
    assert.throws(() => registrar({
      id, carril: 'act', gravedad: 'dura', cadaTicks: 1, alcance: 'region', comprobar: () => [],
    }), /duplicado/);
    assert.throws(() => registrar({
      id: '', carril: 'act', gravedad: 'dura', cadaTicks: 1, alcance: 'global', comprobar: () => [],
    }), /inválido/);
    assert.throws(() => registrar({
      id: 'grok-cadencia', carril: 'act', gravedad: 'dura', cadaTicks: 0, alcance: 'global', comprobar: () => [],
    }), /inválido/);
  } finally {
    quitar();
  }
  assert.equal(listaInvariantes().some(entrada => entrada.id === id), false);
});

test('personas y fauna escriben su fila en el frente', () => {
  assert.equal(COLUMNAS_CEREBRO_FRENTE.length, 3);
  assert.equal(FAUNA_ANCHO, 4);
  assert.equal(COLUMNA_FAUNA, 'fauna');
  const tabla = new TablaOrganismosSoA();
  let siguiente = 1;
  const personas = new PersonasSoA(tabla, () => siguiente++, 0);
  tabla.columna(COLUMNA_FAUNA, 'f32', FAUNA_ANCHO);
  const persona = { id: 's', x: 3, y: 4, hunger: 0.2, thirst: 0.1, energy: 0.8, decisionAt: 9 };
  assert.equal(personas.slot(persona), -1);
  assert.equal(personas.ref(persona), REF_NULA);
  const ref = personas.registrar(persona);
  const slot = slotDe(ref);
  assert.equal(personas.slot(persona), slot);
  assert.equal(personas.persona(slot), persona);
  assert.equal(personas.sincronizar([persona]), false);
  assert.equal(personas.pesosAlDia(slot, 0), true);
  assert.deepEqual([...personas.ranurasSinPesos], [slot]);
  personas.marcarPesosPublicados(slot, 0);
  assert.deepEqual([...personas.ranurasSinPesos], []);
  const escritura = tabla.escritura(0);
  personas.escribir(escritura);
  personas.sellar(escritura);
  assert.equal(escritura.f32('x')[slot], 3);
  assert.equal(escritura.f32('y')[slot], 4);
  assert.equal(escritura.f64('uid')[slot], 1);
  assert.equal(escritura.f64('decideEn')[slot], 9);
  assert.equal(escritura.f32('cuerpo')[slot * CUERPO_ANCHO + CAMPOS_CUERPO.hambre], f32(0.2));
  assert.equal(escritura.f32('cuerpo')[slot * CUERPO_ANCHO + CAMPOS_CUERPO.sed], f32(0.1));
  assert.equal(escritura.f32('cuerpo')[slot * CUERPO_ANCHO + CAMPOS_CUERPO.energia], f32(0.8));
  assert.equal(personas.alDia([persona]), false);
  const segunda = { id: 'i', x: 1, y: 2, hunger: 0, thirst: 0, energy: 1, decisionAt: 2 };
  assert.equal(personas.sincronizar([persona, segunda]), true);
  assert.equal(personas.sincronizar([segunda]), true);
  assert.equal(personas.slot(persona), -1);
  const soltada = personas.soltar(segunda);
  assert.notEqual(soltada, REF_NULA);
  assert.equal(personas.ref(segunda), REF_NULA);
  personas.adoptar(segunda, soltada);
  assert.equal(personas.slot(segunda), slotDe(soltada));
  assert.equal(personas.retirar(soltada), true);
  assert.equal(personas.retirar(soltada), false);
  assert.equal(personas.soltar(persona), REF_NULA);
  assert.ok(tabla.lectura().columnas.includes('observacion'));
  assert.ok(tabla.lectura().columnas.includes(COLUMNA_FAUNA));

  const fauna = new TablaOrganismosSoA();
  fauna.columna(COLUMNA_FAUNA, 'f32', FAUNA_ANCHO);
  const refFauna = fauna.alta(0, Clase.Animal);
  const slotFauna = slotDe(refFauna);
  const frente = fauna.escritura(0);
  escribirFilaFaunaV23(frente, {
    slot: slotFauna, uid: 8, x: 6, y: 7, chunk: 1, objetivo: 12, accion: -3, tick: 11, fertil: false,
    vista: { hambre: 0.2, sed: 0.3, energia: 0.4, salud: 0.5, masa: 60, carga: 1.5, T: 310 },
    genoma: [0.1, 0.2], miedo: 0.7, habituacion: 0.2, huella: 3, velocidad: 1.25,
  });
  assert.equal(frente.f64('uid')[slotFauna], 8);
  assert.equal(frente.f32('x')[slotFauna], 6);
  assert.equal(frente.i32('chunk')[slotFauna], 1);
  assert.equal(frente.i32('objetivo')[slotFauna], 12);
  assert.equal(frente.u8('accion')[slotFauna], 0);
  assert.equal(frente.f64('decideEn')[slotFauna], 12);
  assert.equal(frente.f64('pareja')[slotFauna], -1);
  const base = slotFauna * CUERPO_ANCHO;
  assert.equal(frente.f32('cuerpo')[base + CAMPOS_CUERPO.salud], f32(0.5));
  assert.equal(frente.f32('cuerpo')[base + CAMPOS_CUERPO.T], f32(310));
  assert.equal(frente.f32('genoma')[slotFauna * GENOMA_ANCHO], f32(0.1));
  assert.equal(frente.f32('genoma')[slotFauna * GENOMA_ANCHO + 2], 0);
  const faunaBase = slotFauna * FAUNA_ANCHO;
  assert.equal(frente.f32(COLUMNA_FAUNA)[faunaBase + CAMPOS_FAUNA.miedo], f32(0.7));
  assert.equal(frente.f32(COLUMNA_FAUNA)[faunaBase + CAMPOS_FAUNA.velocidad], f32(1.25));
});

test('la presencia sella celdas y reinicia al agotar la versión', () => {
  const arena = new PageArena(4);
  const presencia = new Presence(arena);
  arena.prepararF0(1);
  presencia.refresh();
  assert.equal(presencia.next(), 1);
  assert.equal(presencia.mark(0), true);
  assert.equal(presencia.mark(0), false);
  assert.equal(presencia.present(0), true);
  assert.equal(presencia.present(1), false);
  assert.equal(presencia.markPage(0), true);
  assert.equal(presencia.markPage(0), false);
  assert.equal(presencia.pagePresent(0), true);
  assert.equal(presencia.pagePresent(1), false);
  assert.equal(presencia.stamps[0], 1);
  assert.equal(presencia.next(), 2);
  assert.equal(presencia.present(0), false);
  presencia.version = 0xffffffff;
  assert.equal(presencia.next(), 1);
  assert.equal(presencia.present(0), false);
  assert.equal(presencia.stamps[0], 0);
  assert.equal(presencia.mark(3), true);
  assert.equal(presencia.present(3), true);
});

test('la tupla de tesela guarda, rechaza y materializa el mismo orden', () => {
  assert.equal(ANCHO_TESELA, SNAPSHOT_TILE_FIELDS.length - 1);
  assert.equal(rocaValida(0), true);
  assert.equal(rocaValida(3), true);
  assert.equal(rocaValida(-1), false);
  assert.equal(rocaValida(1.5), false);
  assert.equal(rocaValida(Number.NaN), false);
  const tesela = suelo(1, 2);
  tesela.elevation = 3;
  tesela.wood = 0.4;
  tesela.stone = 1;
  tesela.feature = 'tree';
  tesela.variety = 2;
  tesela.growth = 0.1;
  tesela.fertility = 0.8;
  tesela.cultivation = 0;
  tesela.traffic = 0.01;
  tesela.drinkingWater = 0.2;
  tesela.species = 'hare';
  tesela.fauna = 1;
  tesela.life = 0.3;
  tesela.paved = 0;
  const otra = suelo(5, 6);
  const filas = encodeSnapshotTileRows([tesela, otra], 1, 1);
  assert.equal(filas.length, 1);
  assert.equal(filas[0]!.length, ANCHO_TESELA);
  assert.equal(filas[0]![0], 5);
  const completa = encodeSnapshotTileRows([tesela])[0]!;
  assert.equal(completa.length, ANCHO_TESELA);
  assert.deepEqual(completa.slice(0, 6), [1, 2, 'soil', 0.5, 0.2, 0.1]);
  const material = materializarTuplaTesela(completa);
  assert.equal(material.x, 1);
  assert.equal(material.terrain, 'soil');
  assert.equal(material.biome, 'forest');
  assert.equal(material.feature, 'tree');
  tesela.rocaLatente = 3;
  const conRoca = encodeSnapshotTileRows([tesela])[0]!;
  assert.equal(conRoca.length, ANCHO_TESELA + 1);
  assert.equal(conRoca[ANCHO_TESELA], 3);
  assert.equal(materializarTuplaTesela(conRoca).rocaLatente, 3);
  tesela.rocaLatente = -1;
  assert.throws(() => encodeSnapshotTileRows([tesela]), /roca latente/);
  tesela.rocaLatente = undefined;
  tesela.moisture = Number.NaN;
  assert.throws(() => encodeSnapshotTileRows([tesela]), /required numeric/);
  tesela.moisture = 0.5;
  tesela.wood = Number.POSITIVE_INFINITY;
  assert.throws(() => encodeSnapshotTileRows([tesela]), /optional tile/);
  tesela.wood = 0.4;
  tesela.elevation = -0;
  const conSigno = encodeSnapshotTileRows([tesela])[0]!;
  assert.equal(typeof conSigno[7], 'object');
  const conNulo = [...completa];
  conNulo[6] = null;
  const sinBioma = materializarTuplaTesela(conNulo);
  assert.equal(sinBioma.biome, undefined);
  assert.equal(sinBioma.x, 1);
});

test('autoprueba, staging y residencia cubren el borde sin CUDA', () => {
  assert.match(PTX_AUTOPRUEBA, /\.visible \.entry autoprueba/);
  assert.match(PTX_AUTOPRUEBA, /0f40000000/);
  assert.match(PTX_AUTOPRUEBA, /0f3F800000/);
  assert.match(PTX_AUTOPRUEBA, /\.target sm_75/);
  const previo = process.env.CARTA_GPU_DISPOSITIVO;
  process.env.CARTA_GPU_DISPOSITIVO = 'no-es-gpu';
  try {
    const resultado = autopruebaGpu();
    if (resultado.ok) throw new Error('la autoprueba no debía abrir la GPU');
    assert.ok(resultado.error.nombre === 'CUDA_NO_DISPONIBLE' || resultado.error.nombre === 'DISPOSITIVO_INVALIDO');
    assert.equal(typeof resultado.error.mensaje, 'string');
    assert.equal(typeof resultado.error.codigo, 'number');
  } finally {
    if (previo === undefined) delete process.env.CARTA_GPU_DISPOSITIVO;
    else process.env.CARTA_GPU_DISPOSITIVO = previo;
  }

  assert.equal(PAGINA, 4096);
  assert.equal(HOLGURA_SAB, 8192);
  assert.throws(() => new StagingDoble(0), /positivo/);
  assert.throws(() => new StagingDoble(Number.NaN), /positivo/);
  const staging = new StagingDoble(100);
  assert.equal(staging.bytesPorBufer, PAGINA);
  assert.equal(staging.sab.byteLength, PAGINA * 2 + HOLGURA_SAB);
  assert.equal(staging.buferDeTick(0), 0);
  assert.equal(staging.buferDeTick(1), 1);
  assert.equal(staging.buferDeTick(8), 0);
  assert.equal(staging.registrado, false);
  assert.equal(staging.regId, null);
  assert.equal(staging.offsetEnRegistro(1, 8), PAGINA + 8);
  assert.equal(staging.desregistrar(), true);
  if (staging.alineacionReal) assert.equal(staging.offsetAlineado % PAGINA, 0);
  else assert.equal(staging.offsetAlineado, 0);
  staging.vista(0)[0] = 7;
  assert.equal(staging.vista(0)[0], 7);
  assert.equal(staging.vista(1)[0], 0);
  assert.equal(staging.vistaF32(0).length, PAGINA / 4);

  let vram = 3;
  let evento = 1;
  const listos = new Set<number>();
  const dispositivo = {
    asignarVramSegura(bytes: number) {
      return { ok: true as const, vramId: vram++, bytes };
    },
    crearEvento() { return evento++; },
    consultarEvento(id: number) { return listos.has(id); },
    esperarEvento(id: number) { listos.add(id); },
    grabarEvento(id: number) { listos.add(id); },
    copiarHtoD() { /* copia simulada: el evento la confirma */ },
    sincronizarStream() { /* el stream falso ya está quieto */ },
    liberarVram() { return true; },
    registrarHost() { return 7; },
    desregistrarHost() { return true; },
  } as unknown as DispositivoGpu;
  if (!staging.alineacionReal) assert.throws(() => staging.registrar(dispositivo), /sin addon nativo/);
  else {
    assert.equal(staging.registrar(dispositivo), 7);
    assert.equal(staging.registrar(dispositivo), 7);
    assert.equal(staging.registrado, true);
  }

  const residencia = new ResidenciaVram(dispositivo);
  assert.equal(residencia.liberarTabla('ausente'), true);
  const tabla = residencia.definirTabla('fauna', 8192);
  assert.equal(tabla.nombre, 'fauna');
  assert.equal(tabla.bytes, 8192);
  assert.equal(tabla.versionSubida, -1);
  assert.equal(tabla.versionPendiente, null);
  assert.deepEqual(residencia.nombres(), ['fauna']);
  assert.equal(residencia.estaSucia('fauna', 0), true);
  assert.equal(residencia.ticketPendiente('fauna'), null);
  assert.equal(residencia.buferOcupado(0), false);
  assert.equal(residencia.buferOcupado(1), false);
  assert.equal(residencia.inspeccionar({ id: Symbol('ajeno') }), null);
  assert.throws(() => residencia.definirTabla('fauna', 8), /duplicada/);
  const duplicada = residencia.definirTablaSegura('fauna', 8);
  assert.equal(duplicada.ok, false);
  if (!duplicada.ok) assert.match(duplicada.error.mensaje, /duplicada/);
  assert.throws(() => residencia.subirSiSucia('fauna', 1, new Uint8Array(8193), staging, 0), /mayores que la tabla/);
  const chica = new StagingDoble(100);
  assert.throws(() => residencia.subirSiSucia('fauna', 1, new Uint8Array(5000), chica, 0), /mayores que el staging/);
  assert.throws(() => residencia.tabla('no-esta'), /desconocida/);
  if (staging.regId === null) {
    assert.throws(() => residencia.subirSiSucia('fauna', 1, new Uint8Array(16), staging, 0), /no registrado/);
  } else {
    const parcial = residencia.subirSiSucia('fauna', 1, new Uint8Array(100), staging, 0, 0);
    assert.equal(parcial.subida, true);
    assert.equal(parcial.pendiente, true);
    assert.ok(parcial.ticket);
    assert.equal(residencia.ticketPendiente('fauna'), parcial.ticket);
    assert.equal(residencia.buferOcupado(0), true);
    const info = residencia.inspeccionar(parcial.ticket);
    assert.equal(info?.tabla, 'fauna');
    assert.equal(info?.completa, false);
    assert.equal(residencia.inspeccionar({ id: parcial.ticket.id }), null);
    const repetida = residencia.subirSiSucia('fauna', 2, new Uint8Array(100), staging, 1);
    assert.equal(repetida.ok, false);
    assert.equal(repetida.nombre, 'SUBIDA_PENDIENTE');
    assert.equal(residencia.confirmar(parcial.ticket), true);
    assert.equal(residencia.tabla('fauna').versionSubida, -1);
    assert.equal(residencia.ticketPendiente('fauna'), null);
    assert.equal(residencia.confirmar(parcial.ticket), false);
    const llena = new Uint8Array(8192);
    llena[0] = 9;
    const completa = residencia.subirSiSucia('fauna', 2, llena, staging, 0);
    assert.equal(completa.subida, true);
    assert.equal(residencia.esperarYConfirmar(completa.ticket!), true);
    assert.equal(residencia.tabla('fauna').versionSubida, 2);
    assert.equal(residencia.estaSucia('fauna', 2), false);
    assert.deepEqual(residencia.tabla('fauna').rangosSuciosPendientes, []);
    const vigente = residencia.subirSiSucia('fauna', 2, llena, staging, 1);
    assert.equal(vigente.subida, false);
    assert.equal(vigente.bytes, 0);
    assert.equal(staging.vista(0)[0], 9);
    assert.equal(staging.desregistrar(), true);
    assert.equal(staging.regId, null);
  }
  assert.equal(residencia.cerrar(), true);
  assert.equal(residencia.cerrar(), true);
  assert.deepEqual(residencia.nombres(), []);
  const cerrada = residencia.definirTablaSegura('otra', 8);
  assert.equal(cerrada.ok, false);

  const sinMemoria = new ResidenciaVram({
    asignarVramSegura: () => ({ ok: false, error: { ok: false, codigo: 2, nombre: 'CUDA_ERROR_OUT_OF_MEMORY', mensaje: 'sin vram' } }),
  } as unknown as DispositivoGpu);
  const oom = sinMemoria.definirTablaSegura('oom', 8);
  assert.equal(oom.ok, false);
  if (!oom.ok) assert.match(oom.error.mensaje, /sin vram/);
  assert.equal(sinMemoria.cerrar(), true);
});
