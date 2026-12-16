/**
 * Servicios auxiliares y de vista del servidor.
 *
 * Cubre los resúmenes vivos (mundo vacío, fertilidad, cortejo, reunión,
 * preparación, reserva para criar, ausentes y muertos, despacho), la ficha
 * de persona (topes, parientes faltantes, procedimientos, dueño alternativo
 * e identidad ausente), las regiones vivas de un viewport (exacto, frontera
 * de chunk, negativo, vacío, enorme), el medidor de ritmo (saturación,
 * ventana y bordes de reloj), la visibilidad de estructuras y la salud del
 * espejo, y las páginas WGP1 / WPF1 / WPD1 / WZP1 ante buffers truncados,
 * conteos inválidos y datos corruptos.
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import { PASO_PARADO_S } from '../src/server/app.js';
import { estructuraVisible, saludDelEspejo } from '../src/server/gateway.js';
import {
  MAX_HIJOS_NOMBRADOS, MAX_PROCEDIMIENTOS, enriquecerPersona, familia, tecnica,
} from '../src/server/persona-extra.js';
import { clavesVivasEn } from '../src/server/regiones-vivas.js';
import {
  CADA_PASOS, RAZON_CORTEJO, RAZON_PREPARA, RAZON_REUNION, RESERVA_PARA_CRIAR,
  aQuienBusca, comidaCompartida, fertilidad, resumenDespacho, resumenNatalidad, resumenVivo,
} from '../src/server/resumen-vivo.js';
import {
  MAX_PASOS_RITMO, MAX_PASOS_RITMO_TOPE, VENTANA_RITMO_MS, MedidorRitmo,
} from '../src/server/ritmo.js';
import { SnapshotPhysicalError, SnapshotSemanticError } from '../src/server/snapshot.js';
import {
  conservarFilasWpf1, conservarPesosWpf1, copyPackedPersonWeights, decodePackedPeoplePage,
  decodeStoredDetachedPackedPeoplePage, decodeStoredPackedPeoplePage, encodeDetachedPackedPeoplePage,
  encodePackedPeoplePage, encodeStoredPackedPeoplePage, esPoliticaBasePesosValida, hasPackedPersonWeights,
  isPackedPersonWeight, marcarPoliticaBasePesos, olvidarPoliticaBasePesos, packedPeoplePageBytes,
  prepareInlinePerson, preparePackedPerson, retainPackedPersonWeights, WPF1_WEIGHT_BYTES, WPF1_WEIGHT_COUNT,
  type PackedPersonRow, type PackedPersonWeights,
} from '../src/server/snapshot-packed-people.js';
import {
  POLICY_UIDS_PER_PAGE, decodePolicyWeightPage, decodePolicyWeights, encodePolicyWeightPage, policyWeightPageBytes,
} from '../src/server/snapshot-policy-pages.js';
import type { OperacionSalud, Salud } from '../src/shared/salud.js';
import type { LegacyRecord } from '../src/shared/demography.js';
import type { StructureView } from '../src/shared/life.js';
import type { TechnologyRecipe } from '../src/shared/technology.js';
import type { SaludServidor, Viewport } from '../src/shared/types.js';
import type { OperacionWorker } from '../src/server/sim-worker.js';
import { demographicTraits } from '../src/world/demography.js';
import { ALLELE_COUNT } from '../src/world/genetics.js';
import type { Person, World } from '../src/world/index.js';
import { paramsOf, parseParams, setParams } from '../src/world/params.js';
import type { ChunkMeta } from '../src/world/spatial.js';
import { CHUNK_SIZE } from '../src/world/terrain.js';

const FILA_POLITICA = 8 + WPF1_WEIGHT_BYTES;

function esSemantico(fragmento: string): (error: unknown) => boolean {
  return error => error instanceof SnapshotSemanticError && error.message.includes(fragmento);
}

function esFisico(fragmento: string): (error: unknown) => boolean {
  return error => error instanceof SnapshotPhysicalError && error.message.includes(fragmento);
}

function metaChunk(clave: string): ChunkMeta {
  const [cx, cy] = clave.split(',').map(Number);
  return { key: clave, cx: cx ?? 0, cy: cy ?? 0, discovered: true, places: [], lastTick: 0 };
}

function pesosDe(valor: number, toques: (pesos: number[]) => void = () => undefined): number[] {
  const pesos = Array<number>(WPF1_WEIGHT_COUNT).fill(valor);
  toques(pesos);
  return pesos;
}

function persona(parcial: {
  id?: string; name?: string; role?: Person['role']; x?: number; y?: number;
  action?: Person['action']; reason?: string; inventory?: number;
  energy?: number; hunger?: number; thirst?: number; fatigue?: number;
  lastBirth?: number; communityId?: string | null; bonds?: Record<string, number>;
  age?: number; health?: number; vitality?: number; deathCause?: Person['demography']['deathCause'];
  parents?: string[]; generation?: number; knownRecipes?: string[];
  learnedFrom?: Person['technology']['learnedFrom']; experiences?: Person['experiences'];
} = {}): Person {
  return {
    id: parcial.id ?? 'p',
    name: parcial.name ?? 'Nube',
    role: parcial.role ?? 'neighbor',
    x: parcial.x ?? 3,
    y: parcial.y ?? 4,
    action: parcial.action ?? 'explore',
    reason: parcial.reason ?? 'Camina',
    inventory: parcial.inventory ?? RESERVA_PARA_CRIAR,
    energy: parcial.energy ?? 0.9,
    hunger: parcial.hunger ?? 0.1,
    thirst: parcial.thirst ?? 0.1,
    fatigue: parcial.fatigue ?? 0.05,
    lastBirth: parcial.lastBirth ?? -1_000_000,
    communityId: parcial.communityId === undefined ? 'aldea' : parcial.communityId,
    bonds: parcial.bonds ?? {},
    experiences: parcial.experiences ?? [],
    genome: {
      generation: parcial.generation ?? 1,
      parents: parcial.parents ?? [],
      learningRate: 0.1,
      cooperation: 0.5,
      mutations: 0,
      alleles: Array.from({ length: ALLELE_COUNT }, () => 0.5),
    },
    demography: {
      age: parcial.age ?? 12_000,
      health: parcial.health ?? 1,
      vitality: parcial.vitality ?? 1,
      deathCause: parcial.deathCause ?? null,
    },
    technology: {
      knownRecipes: parcial.knownRecipes ?? [],
      learnedFrom: parcial.learnedFrom ?? [],
    },
  } as Person;
}

function mundo(parcial: {
  tick?: number; people?: Person[]; places?: { gatherings?: number }[];
  legacy?: LegacyRecord[]; retiredLegacy?: LegacyRecord[]; recipes?: TechnologyRecipe[];
  reproductionEnabled?: boolean;
} = {}): World {
  return {
    tick: parcial.tick ?? 20_000,
    people: parcial.people ?? [],
    places: parcial.places ?? [],
    legacy: parcial.legacy ?? [],
    retiredLegacy: parcial.retiredLegacy ?? [],
    technology: { recipes: parcial.recipes ?? [] },
    reproductionEnabled: parcial.reproductionEnabled ?? true,
  } as World;
}

function difunto(parcial: { id: string; name: string; generation: number; parents: string[] }): LegacyRecord {
  return {
    role: 'neighbor', bornAt: 0, diedAt: 10, cause: 'senescence', communityId: null,
    genome: { generation: parcial.generation, parents: [], learningRate: 0.1, cooperation: 0.5, mutations: 0, alleles: [] },
    traits: { resilience: 0.5, foodDemand: 1, waterDemand: 1, maturityAge: 1, fertilityCooldown: 1, senescenceStart: 2, maximumAge: 3 },
    ...parcial,
  } as LegacyRecord;
}

function receta(id: string, inventorId: string, tick = 7): TechnologyRecipe {
  return { id, inventorId, tick } as TechnologyRecipe;
}

function estructura(parcial: Partial<StructureView>): StructureView {
  return {
    id: 'est', x: 0, y: 0, blueprintId: 'plano', name: 'casa', components: [],
    condition: 1, water: 0, food: 0, uses: 0, builtAt: 0, builderId: null,
    ...parcial,
  };
}

function saludBase(parcial: Partial<SaludServidor> = {}): SaludServidor {
  const diagnostico: Salud['diagnostico'] = {
    duras24h: 1, blandas24h: 2, ultimaViolacion: null, errorBitacora: null, registrosSinBitacora: 0,
  };
  return {
    estado: 'ok', tick: 40, ticksPorSegundo: 12, segundosDesdeUltimoPaso: 1,
    ultimoGuardado: 1_700_000_000_000, gpu: [{ dispositivo: 0, estado: 'ok' }], recargas: 0,
    diagnostico, operacion: null, ultimoGuardadoMs: 40, ultimoTickGuardado: 39, epoca: 2,
    ...parcial,
  };
}

function operacion(tipo: OperacionSalud['tipo'], medidaEn: number, guardado?: OperacionWorker['guardado']): OperacionWorker {
  return {
    type: 'operacion',
    operacion: { tipo, inicio: medidaEn, progresoEn: medidaEn },
    medidaEn,
    ...(guardado ? { guardado } : {}),
  };
}

test('el resumen vivo de un mundo vacío es cero y publica la ley por defecto', () => {
  assert.equal(CADA_PASOS, 50);
  assert.equal(RESERVA_PARA_CRIAR, 0.1);
  const vacio = mundo({ tick: 0 });
  const natalidad = resumenNatalidad(vacio);
  const ley = paramsOf(vacio).poblacion;
  assert.equal(natalidad.tick, 0);
  assert.equal(natalidad.fertiles, 0);
  assert.equal(natalidad.cortejando, 0);
  assert.equal(natalidad.preparando, 0);
  assert.equal(natalidad.reuniendose, 0);
  assert.equal(Object.hasOwn(natalidad.ley, 'maxima'), false);
  assert.deepEqual(natalidad.ley, {
    radioPareja: ley.radioPareja, radioLugar: ley.radioLugar,
    radioCortejo: ley.cortejo > 0 ? ley.radioCortejo : 0,
    exigeComunidad: ley.exigeComunidad, reserva: RESERVA_PARA_CRIAR,
    cupo: ley.nacimientosPorComprobacion, ventana: ley.intervaloComprobacionTicks, continua: ley.comprobacionContinua,
  });
  assert.equal(comidaCompartida(vacio), 0);
  assert.deepEqual(resumenVivo(vacio), {
    natalidad, comidaCompartida: 0, conducta: { habituacion: paramsOf(vacio).conducta.habituacion },
  });
  assert.equal(aQuienBusca(vacio, persona()), undefined);
  assert.equal(familia(vacio, 'nadie'), undefined);
  assert.equal(tecnica(vacio, 'nadie'), undefined);
  assert.equal(enriquecerPersona(vacio, 'nadie'), undefined);
});

test('la comida compartida suma solo gatherings finitos, también negativos', () => {
  const world = mundo({ places: [
    { gatherings: 2 }, { gatherings: 3.5 }, { gatherings: Number.NaN }, { gatherings: Number.POSITIVE_INFINITY },
    { gatherings: -1 }, {},
  ] });
  assert.equal(comidaCompartida(world), 4.5);
});

test('fértiles, infértiles, reserva y pausa se separan de la aptitud corporal', () => {
  const rasgos = demographicTraits(persona().genome);
  assert.ok(rasgos.maturityAge < 12_000 && 12_000 < rasgos.senescenceStart);
  const listo = persona();
  const joven = persona({ id: 'joven', age: rasgos.maturityAge - 1 });
  const viejo = persona({ id: 'viejo', age: rasgos.senescenceStart });
  const frio = persona({ id: 'frio', lastBirth: 20_000 - rasgos.fertilityCooldown + 1 });
  const sinReserva = persona({ id: 'sin-reserva', inventory: RESERVA_PARA_CRIAR - 1e-10 });
  const justo = persona({ id: 'justo', inventory: RESERVA_PARA_CRIAR, health: 0.55, vitality: 0.5, hunger: 0.45, thirst: 0.45, energy: 0.6, fatigue: 0.65 });
  const muerto = persona({ id: 'muerto', health: 0, deathCause: 'starvation', vitality: 1 });
  const ese = persona({ id: 's', role: 'S', name: 'S' });
  const isa = persona({ id: 'i', role: 'I', name: 'I' });
  const world = mundo({ people: [listo, joven, viejo, frio, sinReserva, justo, muerto, ese, isa] });
  const natalidad = resumenNatalidad(world);
  assert.equal(natalidad.fertiles, 3);
  assert.deepEqual(fertilidad(world, listo), { ahora: true, bloqueo: null, reserva: listo.inventory, necesita: RESERVA_PARA_CRIAR });
  assert.deepEqual(fertilidad(world, justo), { ahora: true, bloqueo: null, reserva: RESERVA_PARA_CRIAR, necesita: RESERVA_PARA_CRIAR });
  assert.deepEqual(fertilidad(world, joven), {
    ahora: false, bloqueo: 'joven', faltanPasos: 1, reserva: joven.inventory, necesita: RESERVA_PARA_CRIAR,
  });
  assert.equal(fertilidad(world, viejo).bloqueo, 'vejez');
  assert.equal(fertilidad(world, frio).bloqueo, 'enfriamiento');
  assert.equal(fertilidad(world, frio).faltanPasos, 1);
  assert.equal(fertilidad(world, sinReserva).bloqueo, 'reserva');
  assert.equal(fertilidad(world, sinReserva).ahora, false);
  const cuerpo = fertilidad(world, muerto);
  assert.equal(cuerpo.bloqueo, 'cuerpo');
  assert.deepEqual(cuerpo.cuerpo, ['salud']);
  assert.equal(fertilidad(world, ese).bloqueo, 'no-vecino');
  assert.equal(fertilidad(world, isa).bloqueo, 'no-vecino');
  assert.equal(fertilidad(world, ese).reserva, ese.inventory);

  const futuro = mundo({ tick: 0, people: [persona({ lastBirth: 100, age: rasgos.maturityAge })] });
  const enfriamiento = fertilidad(futuro, futuro.people[0]!);
  assert.equal(enfriamiento.bloqueo, 'enfriamiento');
  assert.equal(enfriamiento.faltanPasos, rasgos.fertilityCooldown + 100);
  const prioritario = mundo({ tick: 20_000, people: [persona({ age: 0, lastBirth: 20_000 })] });
  assert.equal(fertilidad(prioritario, prioritario.people[0]!).bloqueo, 'joven');
  const senil = mundo({ tick: 20_000, people: [persona({ age: rasgos.senescenceStart, lastBirth: 20_000 })] });
  assert.equal(fertilidad(senil, senil.people[0]!).bloqueo, 'vejez');

  const mal = persona({
    health: 0.54, vitality: 0.49, hunger: 0.46, thirst: 0.46, energy: 0.59, fatigue: 0.66, inventory: 0,
  });
  assert.deepEqual(fertilidad(mundo({ people: [mal] }), mal).cuerpo, ['salud', 'vitalidad', 'hambre', 'sed', 'energía', 'cansancio']);

  const pausa = mundo({ reproductionEnabled: false, people: [persona()] });
  assert.equal(resumenNatalidad(pausa).fertiles, 1);
  assert.equal(fertilidad(pausa, pausa.people[0]!).bloqueo, 'pausa-manual');
});

test('cortejo, reunión y preparación cuentan la acción y nombran a quién, no a un ausente', () => {
  const sol = persona({ id: 'sol', name: 'Sol', action: 'approach', reason: `${RAZON_CORTEJO}Solsticio`, bonds: { solsticio: 0.3, iris: 0.3 } });
  const solsticio = persona({ id: 'solsticio', name: 'Solsticio', bonds: { sol: 0.9 } });
  const iris = persona({ id: 'iris', name: 'Iris', bonds: { otra: 1 } });
  const otraIris = persona({ id: 'iris-2', name: 'Iris', bonds: {} });
  const reune = persona({ id: 'reune', name: 'Reune', action: 'approach', reason: `${RAZON_REUNION}Iris`, bonds: { iris: 0.29, 'iris-2': 0.3 } });
  const prepara = persona({ id: 'prepara', name: 'Prepara', action: 'forage', reason: `${RAZON_PREPARA}Sol`, bonds: { sol: 0.8 } });
  const accionAjena = persona({ id: 'ajena', action: 'forage', reason: `${RAZON_CORTEJO}Sol`, bonds: { sol: 1 } });
  const prefijoTarde = persona({ id: 'tarde', action: 'approach', reason: `Hoy ${RAZON_CORTEJO}Sol`, bonds: { sol: 1 } });
  const muerto = persona({
    id: 'muerto', action: 'rest', reason: `${RAZON_CORTEJO}Nadie`, bonds: { nadie: 1 },
    health: 0, deathCause: 'dehydration',
  });
  const muertoAndando = persona({
    id: 'muerto-anda', action: 'approach', reason: `${RAZON_CORTEJO}Sol`, bonds: { sol: 1 },
    health: 0, deathCause: 'dehydration',
  });
  const ese = persona({ id: 's', role: 'S', action: 'approach', reason: `${RAZON_REUNION}Sol`, bonds: { sol: 1 } });
  const world = mundo({
    people: [sol, solsticio, iris, otraIris, reune, prepara, accionAjena, prefijoTarde, muerto, muertoAndando, ese],
    legacy: [difunto({ id: 'nadie', name: 'Nadie', generation: 2, parents: [] })],
  });
  const natalidad = resumenNatalidad(world);
  assert.equal(natalidad.cortejando, 2);
  assert.equal(natalidad.reuniendose, 2);
  assert.equal(natalidad.preparando, 1);
  assert.equal(natalidad.fertiles >= 1, true);
  assert.deepEqual(aQuienBusca(world, sol), { id: 'solsticio', name: 'Solsticio', motivo: 'cortejo' });
  assert.deepEqual(aQuienBusca(world, reune), { id: 'iris-2', name: 'Iris', motivo: 'reunion' });
  assert.deepEqual(aQuienBusca(world, prepara), { id: 'sol', name: 'Sol', motivo: 'prepara' });
  assert.equal(aQuienBusca(world, accionAjena)?.motivo, 'cortejo');
  assert.equal(aQuienBusca(world, prefijoTarde), undefined);
  assert.equal(aQuienBusca(world, muerto), undefined);
  assert.deepEqual(aQuienBusca(world, muertoAndando), { id: 'sol', name: 'Sol', motivo: 'cortejo' });
  const empate = persona({ id: 'empate', reason: `${RAZON_CORTEJO}Iris`, bonds: { iris: 0.3, 'iris-2': 0.3 } });
  assert.equal(aQuienBusca(mundo({ people: [empate, iris, otraIris] }), empate), undefined);
  const solo = persona({ id: 'solo', name: 'Sol', reason: `${RAZON_CORTEJO}Sol`, bonds: { solo: 1 } });
  assert.equal(aQuienBusca(mundo({ people: [solo] }), solo), undefined);
});

test('el despacho copia hilos, GPU y leyes, y la natalidad pagada omite el resumen', () => {
  const vacio = mundo();
  const base = resumenDespacho(vacio);
  const motor = paramsOf(vacio).motor;
  assert.deepEqual(base, {
    hilos: motor.hilos, gpu: [...motor.gpu], soaTerreno: motor.soaTerreno, particionarPersonas: motor.particionarPersonas,
    natalidadVecindad: paramsOf(vacio).poblacion.natalidadVecindad,
    radioVecindadNatalidad: paramsOf(vacio).poblacion.radioVecindadNatalidad,
    maxComunidades: paramsOf(vacio).social.maxComunidades,
  });
  base.gpu.push(9);
  assert.deepEqual(resumenDespacho(vacio).gpu, [...motor.gpu]);

  const ajustado = mundo({ places: [{ gatherings: 6 }], people: [persona({ communityId: null })] });
  setParams(ajustado, parseParams({
    motor: { hilos: 4, gpu: [1, 0], soaTerreno: true, particionarPersonas: true },
    poblacion: { maxima: 40, natalidadVecindad: true, radioVecindadNatalidad: 8, exigeComunidad: true, cortejo: 0 },
    social: { maxComunidades: 3 },
    conducta: { habituacion: 0 },
    v23: { natalidad: true },
  }));
  assert.deepEqual(resumenDespacho(ajustado), {
    hilos: 4, gpu: [1, 0], soaTerreno: true, particionarPersonas: true,
    natalidadVecindad: true, radioVecindadNatalidad: 8, maxComunidades: 3,
  });
  const vivo = resumenVivo(ajustado);
  assert.equal(vivo.natalidad, undefined);
  assert.equal(vivo.comidaCompartida, 6);
  assert.deepEqual(vivo.conducta, { habituacion: 0 });
  const ley = resumenNatalidad(ajustado).ley;
  assert.equal(ley.maxima, 40);
  assert.equal(ley.radioCortejo, 0);
  assert.equal(ley.exigeComunidad, true);
  assert.equal(fertilidad(ajustado, ajustado.people[0]!).bloqueo, 'comunidad');
  const conAldea = persona({ communityId: 'aldea' });
  const exigente = mundo({ people: [conAldea], reproductionEnabled: false });
  setParams(exigente, parseParams({ poblacion: { exigeComunidad: true } }));
  assert.equal(fertilidad(exigente, conAldea).bloqueo, 'pausa-manual');
  const sinComida = persona({ communityId: null, inventory: 0 });
  const reservaPrimero = mundo({ people: [sinComida], reproductionEnabled: false });
  setParams(reservaPrimero, parseParams({ poblacion: { exigeComunidad: true } }));
  assert.equal(fertilidad(reservaPrimero, sinComida).bloqueo, 'reserva');
});

test('la familia nombra vivos y difuntos, trunca el listado y no inventa ausentes', () => {
  assert.equal(MAX_HIJOS_NOMBRADOS, 24);
  const padre = persona({ id: 'padre', name: 'Padre', parents: ['vivo-p', 'muerto-p', 'nadie'], generation: 2 });
  const vivoP = persona({ id: 'vivo-p', name: 'Vivo', generation: 1 });
  const hijos = Array.from({ length: 25 }, (_, i) => persona({
    id: `h${i}`, name: `Hijo ${i}`, parents: ['padre'], generation: 3,
  }));
  const repetido = persona({ id: 'h0', name: 'Hijo vivo', parents: ['padre'], generation: 4 });
  const legacy = [
    difunto({ id: 'muerto-p', name: 'Del legado', generation: 1, parents: [] }),
    difunto({ id: 'd0', name: 'Difunto 0', generation: 3, parents: ['padre'] }),
    difunto({ id: 'h0', name: 'Hijo archivado', generation: 9, parents: ['padre'] }),
    difunto({ id: 'repetido-legado', name: 'Nombre legado', generation: 1, parents: [] }),
  ];
  const retired = [
    difunto({ id: 'repetido-legado', name: 'Nombre retirado', generation: 8, parents: ['padre'] }),
    difunto({ id: 'd1', name: 'Difunto 1', generation: 3, parents: ['padre'] }),
    difunto({ id: 'd2', name: 'Difunto 2', generation: 3, parents: ['otro'] }),
  ];
  const world = mundo({ people: [padre, vivoP, ...hijos, repetido], legacy, retiredLegacy: retired });
  const ficha = familia(world, 'padre', padre);
  assert.ok(ficha);
  assert.deepEqual(ficha.progenitores, [
    { id: 'vivo-p', nombre: 'Vivo', vivo: true, generacion: 1 },
    { id: 'muerto-p', nombre: 'Del legado', vivo: false, generacion: 1 },
    { id: 'nadie', nombre: null, vivo: null, generacion: null },
  ]);
  assert.equal(ficha.hijos.length, MAX_HIJOS_NOMBRADOS);
  assert.deepEqual(ficha.hijos.map(hijo => hijo.id), hijos.slice(0, MAX_HIJOS_NOMBRADOS).map(hijo => hijo.id));
  assert.equal(ficha.hijos.every(hijo => hijo.vivo === true), true);
  assert.equal(ficha.totalHijos, 29);
  assert.equal(ficha.hijosVivos, 26);
  assert.equal(ficha.hijos.some(hijo => hijo.id === 'd0'), false);
  const corto = familia(mundo({
    people: [padre, vivoP],
    legacy: [difunto({ id: 'muerto-p', name: 'Del legado', generation: 1, parents: [] }), difunto({ id: 'h0', name: 'Archivado', generation: 3, parents: ['padre'] })],
    retiredLegacy: [difunto({ id: 'd1', name: 'Retirado', generation: 3, parents: ['padre'] })],
  }), 'padre');
  assert.deepEqual(corto?.hijos.map(hijo => [hijo.id, hijo.nombre, hijo.vivo]), [
    ['h0', 'Archivado', false],
    ['d1', 'Retirado', false],
  ]);
  assert.equal(corto?.totalHijos, 2);
  assert.equal(corto?.hijosVivos, 0);
  const homonimo = familia(mundo({
    people: [persona({ id: 'padre', name: 'Padre' }), persona({ id: 'hijo', name: 'Vivo', parents: ['padre'] })],
    legacy: [difunto({ id: 'repetido-legado', name: 'Nombre legado', generation: 4, parents: ['padre'] })],
    retiredLegacy: [difunto({ id: 'repetido-legado', name: 'Nombre retirado', generation: 9, parents: ['padre'] })],
  }), 'padre');
  assert.deepEqual(homonimo?.hijos.map(hijo => [hijo.id, hijo.nombre, hijo.vivo]), [
    ['hijo', 'Vivo', true],
    ['repetido-legado', 'Nombre legado', false],
  ]);
  assert.equal(familia(world, 'ausente'), undefined);
});

test('la técnica trunca a 32, distingue invento, aprendizaje y silencio, y hereda el nombre del maestro', () => {
  assert.equal(MAX_PROCEDIMIENTOS, 32);
  const ids = Array.from({ length: 33 }, (_, i) => `r${i}`);
  const maestro = persona({ id: 'maestro', name: 'Maestro vivo' });
  const alumno = persona({
    id: 'alumno',
    knownRecipes: ids,
    learnedFrom: [
      { recipeId: 'r1', teacherId: 'maestro', tick: 3 },
      { recipeId: 'r1', teacherId: 'tarde', tick: 1 },
      { recipeId: 'r2', teacherId: 'retirado', tick: 11 },
      { recipeId: 'r3', teacherId: 'fantasma', tick: 12 },
      { recipeId: 'r5', teacherId: 'maestro', tick: 6 },
      { recipeId: 'dup', teacherId: 'primero', tick: 1 },
      { recipeId: 'dup', teacherId: 'segundo', tick: 9 },
    ],
  });
  const recipes = [
    receta('r0', 'alumno', 4),
    receta('r1', 'otro', 5),
    receta('r5', 'alumno', 8),
    receta('extra', 'alumno', 15),
    receta('dup', 'nadie', 1),
  ];
  const world = mundo({
    people: [alumno, maestro, persona({ id: 'segundo', name: 'Segundo' })],
    legacy: [difunto({ id: 'maestro', name: 'Nombre archivado', generation: 1, parents: [] })],
    retiredLegacy: [difunto({ id: 'retirado', name: 'Maestro muerto', generation: 1, parents: [] })],
    recipes,
  });
  const origen = tecnica(world, 'alumno');
  assert.ok(origen);
  const procedimientos = origen.procedimientos;
  assert.ok(procedimientos);
  assert.equal(procedimientos.length, 32);
  assert.equal(procedimientos.some(item => item.id === 'r32'), false);
  assert.deepEqual(procedimientos[0], { id: 'r0', origen: 'invento', tick: 4 });
  assert.deepEqual(procedimientos[1], { id: 'r1', origen: 'aprendido', tick: 1, maestro: { id: 'tarde', nombre: null } });
  assert.deepEqual(procedimientos[2], { id: 'r2', origen: 'aprendido', tick: 11, maestro: { id: 'retirado', nombre: 'Maestro muerto' } });
  assert.deepEqual(procedimientos[3], { id: 'r3', origen: 'aprendido', tick: 12, maestro: { id: 'fantasma', nombre: null } });
  assert.equal(procedimientos[4]?.origen, 'sin-registro');
  assert.deepEqual(procedimientos[5], { id: 'r5', origen: 'invento', tick: 8 });
  assert.equal(origen.inventadas, 3);
  alumno.technology.knownRecipes = ['dup'];
  assert.deepEqual(tecnica(world, 'alumno')?.procedimientos, [
    { id: 'dup', origen: 'aprendido', tick: 9, maestro: { id: 'segundo', nombre: 'Segundo' } },
  ]);
  assert.equal(tecnica(world, 'ausente'), undefined);
});

test('enriquecerPersona lee al dueño alternativo, redondea vínculos y calla la natalidad pagada', () => {
  const residente = persona({
    id: 'residente', name: 'Residente', x: 1, y: 1,
    experiences: [{ tick: 2, text: 'vio el río', causeId: 'c', placeId: 'lugar' }],
    bonds: { otro: 1 / 3, leve: 0.0004 },
    knownRecipes: ['propia'],
    reason: `${RAZON_CORTEJO}Buscada`,
    parents: ['padre-vivo'],
  });
  const buscada = persona({ id: 'buscada', name: 'Buscada' });
  residente.bonds.buscada = 0.8;
  const dueno = persona({
    id: 'dueno', name: 'Dueño', x: 9, y: 8,
    experiences: [{ tick: 6, text: 'aprendió', causeId: 'd', placeId: 'omitido' }],
    bonds: { a: 0.5 },
    knownRecipes: ['por-pedido', 'por-dueno'],
    parents: ['padre-legado'],
    reason: `${RAZON_PREPARA}Buscada`,
    inventory: 0,
  });
  dueno.bonds.buscada = 1;
  const hijo = persona({ id: 'hijo', name: 'Hijo', parents: ['pedido'] });
  const world = mundo({
    people: [residente, buscada, persona({ id: 'padre-vivo', name: 'Padre vivo', generation: 0 }), hijo],
    legacy: [difunto({ id: 'padre-legado', name: 'Padre legado', generation: 0, parents: [] })],
    recipes: [receta('por-pedido', 'pedido', 4), receta('por-dueno', 'dueno', 5), receta('propia', 'residente', 2)],
  });
  const directa = enriquecerPersona(world, 'residente');
  assert.ok(directa);
  assert.equal(directa.name, 'Residente');
  assert.equal(directa.x, 1);
  assert.equal(directa.y, 1);
  assert.equal(directa.vivo, true);
  assert.deepEqual(directa.experiences, [{ tick: 2, text: 'vio el río', causeId: 'c' }]);
  assert.deepEqual(directa.trust, [{ id: 'otro', value: 0.333 }, { id: 'leve', value: 0 }, { id: 'buscada', value: 0.8 }]);
  assert.deepEqual(directa.recipeIds, ['propia']);
  directa.recipeIds.push('otra');
  assert.deepEqual(residente.technology.knownRecipes, ['propia']);
  assert.equal(directa.fertil?.ahora, true);
  assert.deepEqual(directa.busca, { id: 'buscada', name: 'Buscada', motivo: 'cortejo' });
  assert.equal(directa.familia?.progenitores[0]?.nombre, 'Padre vivo');
  assert.equal(directa.edades?.edad, residente.demography.age);
  assert.equal(directa.inventadas, 1);
  assert.equal(directa.procedimientos?.[0]?.origen, 'invento');

  const alternativa = enriquecerPersona(world, 'pedido', dueno);
  assert.ok(alternativa);
  assert.equal(alternativa.id, 'dueno');
  assert.equal(alternativa.name, 'Dueño');
  assert.equal(alternativa.x, 9);
  assert.equal(alternativa.y, 8);
  assert.deepEqual(alternativa.experiences, [{ tick: 6, text: 'aprendió', causeId: 'd' }]);
  assert.equal(alternativa.familia?.progenitores[0]?.nombre, 'Padre legado');
  assert.deepEqual(alternativa.familia?.hijos.map(item => item.id), ['hijo']);
  assert.equal(alternativa.procedimientos?.find(item => item.id === 'por-pedido')?.origen, 'invento');
  assert.equal(alternativa.procedimientos?.find(item => item.id === 'por-dueno')?.origen, 'sin-registro');
  assert.equal(alternativa.inventadas, 1);
  assert.equal(alternativa.fertil?.bloqueo, 'reserva');
  assert.equal(alternativa.busca?.motivo, 'prepara');

  const larga = 'x'.repeat(51);
  const conIdLargo = persona({ id: larga, name: 'Larga' });
  assert.equal(enriquecerPersona(mundo({ people: [conIdLargo] }), larga), undefined);
  assert.equal(enriquecerPersona(mundo(), larga, conIdLargo)?.name, 'Larga');
  assert.equal(enriquecerPersona(world, 'no-esta'), undefined);

  setParams(world, parseParams({ v23: { natalidad: true } }));
  const callada = enriquecerPersona(world, 'residente');
  assert.ok(callada);
  assert.equal(Object.hasOwn(callada, 'fertil'), false);
  assert.equal(Object.hasOwn(callada, 'busca'), false);
  assert.equal(callada.familia?.progenitores.length, 1);
});

test('clavesVivasEn nombra solo chunks propios que toca la ventana', () => {
  assert.equal(CHUNK_SIZE, 16);
  const chunks: Record<string, ChunkMeta> = {};
  for (const clave of ['0,0', '1,0', '0,1', '1,1', '-1,-1', '2,0']) chunks[clave] = metaChunk(clave);
  const mundoChunks = { chunks };
  const exacta: Viewport = { x: 0, y: 0, width: CHUNK_SIZE, height: CHUNK_SIZE };
  assert.deepEqual(clavesVivasEn(mundoChunks, exacta), ['0,0']);
  assert.deepEqual(clavesVivasEn(mundoChunks, { x: CHUNK_SIZE, y: 0, width: CHUNK_SIZE, height: 1 }), ['1,0']);
  assert.deepEqual(clavesVivasEn(mundoChunks, { x: 15, y: 15, width: 2, height: 2 }), ['0,0', '1,0', '0,1', '1,1']);
  assert.deepEqual(clavesVivasEn(mundoChunks, { x: -1, y: -1, width: 1, height: 1 }), ['-1,-1']);
  assert.deepEqual(clavesVivasEn(mundoChunks, { x: -17, y: 0, width: 2, height: 1 }), []);
  assert.deepEqual(clavesVivasEn({ chunks: {} }, exacta), []);
  assert.deepEqual(clavesVivasEn(mundoChunks, { x: 0, y: 0, width: 0, height: 0 }), []);
  assert.deepEqual(clavesVivasEn(mundoChunks, { x: 16, y: 0, width: 0.5, height: 1 }), []);
  assert.deepEqual(clavesVivasEn(mundoChunks, { x: 15.5, y: 0, width: 1.6, height: 1 }), ['0,0', '1,0']);
  const heredado = Object.create({ '0,0': metaChunk('0,0') }) as Record<string, ChunkMeta>;
  heredado['1,0'] = metaChunk('1,0');
  assert.deepEqual(clavesVivasEn({ chunks: heredado }, { x: 0, y: 0, width: 32, height: 1 }), ['1,0']);

  const enormeX = 2 ** 40;
  const clave = `${enormeX / CHUNK_SIZE},0`;
  assert.deepEqual(clavesVivasEn({ chunks: { [clave]: metaChunk(clave) } }, { x: enormeX, y: 0, width: CHUNK_SIZE, height: 1 }), [clave]);
  const ancho = 96;
  const alto = 64;
  const origenX = -100_000;
  const origenY = -80_000;
  const cx0 = Math.floor(origenX / CHUNK_SIZE);
  const cx1 = Math.floor((origenX + ancho - 1) / CHUNK_SIZE);
  const cy0 = Math.floor(origenY / CHUNK_SIZE);
  const cy1 = Math.floor((origenY + alto - 1) / CHUNK_SIZE);
  const todas: Record<string, ChunkMeta> = {};
  const esperadas: string[] = [];
  for (let cy = cy0; cy <= cy1; cy++) {
    for (let cx = cx0; cx <= cx1; cx++) {
      const claveViva = `${cx},${cy}`;
      todas[claveViva] = metaChunk(claveViva);
      esperadas.push(claveViva);
    }
  }
  todas['99999,99999'] = metaChunk('99999,99999');
  assert.deepEqual(clavesVivasEn({ chunks: todas }, { x: origenX, y: origenY, width: ancho, height: alto }), esperadas);
  assert.ok(esperadas.length <= 35);
  assert.deepEqual(clavesVivasEn(mundoChunks, { x: 300, y: 300, width: 12, height: 8 }), []);
});

test('MedidorRitmo mide la ventana, se satura y aguanta el reloj en 0, hacia atrás y de un salto', () => {
  assert.equal(MAX_PASOS_RITMO, 240);
  assert.equal(VENTANA_RITMO_MS, 10_000);
  assert.equal(MAX_PASOS_RITMO_TOPE, 65_536);
  const defecto = new MedidorRitmo();
  assert.equal(defecto.maxPasos, MAX_PASOS_RITMO);
  assert.equal(defecto.ventanaMs, VENTANA_RITMO_MS);
  assert.equal(defecto.hz(), 0);
  assert.equal(defecto.registrar(0), 0);
  assert.equal(defecto.cantidad, 1);
  assert.equal(defecto.registrar(0), 0);
  assert.equal(defecto.registrar(250), 8);
  assert.equal(new MedidorRitmo({ maxPasos: 4.9 }).maxPasos, 4);
  assert.equal(new MedidorRitmo({ maxPasos: MAX_PASOS_RITMO_TOPE }).maxPasos, MAX_PASOS_RITMO_TOPE);
  for (const maxPasos of [1, 0, -3, 1.5, Number.NaN, Number.POSITIVE_INFINITY, MAX_PASOS_RITMO_TOPE + 1]) {
    assert.equal(new MedidorRitmo({ maxPasos }).maxPasos, MAX_PASOS_RITMO);
  }
  assert.equal(new MedidorRitmo({ ventanaMs: 0 }).ventanaMs, VENTANA_RITMO_MS);
  assert.equal(new MedidorRitmo({ ventanaMs: -5 }).ventanaMs, VENTANA_RITMO_MS);
  assert.equal(new MedidorRitmo({ ventanaMs: Number.NaN }).ventanaMs, VENTANA_RITMO_MS);

  const lleno = new MedidorRitmo({ maxPasos: 3, ventanaMs: 10_000 });
  for (const marca of [0, 10, 20, 30, 40]) lleno.registrar(marca);
  assert.equal(lleno.cantidad, 3);
  assert.equal(lleno.hz(), 100);

  const ventana = new MedidorRitmo({ maxPasos: 10, ventanaMs: 100 });
  ventana.registrar(0);
  ventana.registrar(50);
  ventana.registrar(100);
  assert.equal(ventana.cantidad, 3);
  assert.equal(ventana.hz(), 20);
  ventana.registrar(100.5);
  assert.equal(ventana.cantidad, 3);
  assert.equal(ventana.hz(), 2_000 / 50.5);

  const estrecha = new MedidorRitmo({ maxPasos: 10, ventanaMs: Number.MIN_VALUE });
  estrecha.registrar(0);
  estrecha.registrar(1);
  estrecha.registrar(2);
  assert.equal(estrecha.cantidad, 2);
  assert.equal(estrecha.hz(), 1_000);

  const salto = new MedidorRitmo({ maxPasos: 5, ventanaMs: 1_000 });
  salto.registrar(0);
  salto.registrar(100);
  salto.registrar(200);
  assert.equal(salto.registrar(50_200), 1_000 / 50_000);
  assert.equal(salto.cantidad, 2);
  const enorme = new MedidorRitmo();
  enorme.registrar(0);
  const hzEnorme = enorme.registrar(Number.MAX_VALUE);
  assert.equal(Number.isFinite(hzEnorme) && hzEnorme > 0, true);
  assert.equal(enorme.registrar(Number.NaN), hzEnorme);
  assert.equal(enorme.registrar(Number.POSITIVE_INFINITY), hzEnorme);
  assert.equal(enorme.registrar(Number.NEGATIVE_INFINITY), hzEnorme);
  assert.equal(enorme.cantidad, 2);
  assert.equal(enorme.proyectar(Number.NEGATIVE_INFINITY), hzEnorme);
  assert.equal(enorme.cantidad, 2);

  const retroceso = new MedidorRitmo();
  retroceso.registrar(0);
  retroceso.registrar(100);
  assert.equal(retroceso.hz(), 10);
  assert.equal(retroceso.registrar(-5), 0);
  assert.equal(retroceso.cantidad, 1);
  assert.equal(retroceso.registrar(495), 2);
  retroceso.reiniciar();
  assert.equal(retroceso.cantidad, 0);
  retroceso.registrar(1_000_000);
  retroceso.registrar(1_000_100);
  assert.equal(retroceso.hz(), 10);

  const estable = new MedidorRitmo({ maxPasos: 4, ventanaMs: 10_000 });
  for (const marca of [0, 10, 20, 30]) estable.registrar(marca);
  const cantidad = estable.cantidad;
  const actual = estable.hz();
  assert.equal(estable.proyectar(Number.NaN), actual);
  assert.equal(estable.proyectar(-1), 0);
  assert.equal(estable.cantidad, cantidad);
  assert.equal(estable.hz(), actual);
  const gemelo = new MedidorRitmo({ maxPasos: 4, ventanaMs: 10_000 });
  for (const marca of [0, 10, 20, 30]) gemelo.registrar(marca);
  assert.equal(estable.proyectar(40), gemelo.registrar(40));
  assert.equal(estable.cantidad, 4);
  assert.equal(estable.registrar(40), gemelo.hz());
  assert.equal(new MedidorRitmo().proyectar(10), 0);
});

test('estructuraVisible incluye el margen de una casilla, las celdas y la huella', () => {
  const camara: Viewport = { x: 10, y: 20, width: 4, height: 6 };
  assert.equal(estructuraVisible(estructura({ x: 10, y: 20 }), camara), true);
  assert.equal(estructuraVisible(estructura({ x: 9, y: 19 }), camara), true);
  assert.equal(estructuraVisible(estructura({ x: 14, y: 26 }), camara), true);
  assert.equal(estructuraVisible(estructura({ x: 15, y: 26 }), camara), false);
  assert.equal(estructuraVisible(estructura({ x: 14, y: 27 }), camara), false);
  assert.equal(estructuraVisible(estructura({ x: 8, y: 20 }), camara), false);
  assert.equal(estructuraVisible(estructura({ x: 100, y: 100, cells: [{ x: 9, y: 19 }] }), camara), true);
  assert.equal(estructuraVisible(estructura({ x: 100, y: 100, cells: [{ x: 15, y: 19 }] }), camara), false);
  assert.equal(estructuraVisible(estructura({ x: 100, y: 100, cells: [] }), camara), false);
  assert.equal(estructuraVisible(estructura({ x: 8, y: 18, footprint: { width: 2, height: 2 } }), camara), true);
  assert.equal(estructuraVisible(estructura({ x: 8, y: 18, footprint: { width: 1, height: 1 } }), camara), false);
  assert.equal(estructuraVisible(estructura({ x: 15, y: 26, footprint: { width: 2, height: 2 } }), camara), false);
  assert.equal(estructuraVisible(estructura({
    x: 8, y: 18, cells: [{ x: 0, y: 0 }], footprint: { width: 2, height: 2 },
  }), camara), true);
  const nula: Viewport = { x: 10, y: 10, width: 0, height: 0 };
  assert.equal(estructuraVisible(estructura({ x: 9, y: 9 }), nula), true);
  assert.equal(estructuraVisible(estructura({ x: 10, y: 10 }), nula), true);
  assert.equal(estructuraVisible(estructura({ x: 11, y: 9 }), nula), false);
  const negativa: Viewport = { x: -4, y: -8, width: 3, height: 2 };
  assert.equal(estructuraVisible(estructura({ x: -5, y: -9 }), negativa), true);
  assert.equal(estructuraVisible(estructura({ x: -5, y: -5 }), negativa), false);
  assert.equal(estructuraVisible(estructura({ x: 0, y: -9 }), negativa), false);
  assert.equal(estructuraVisible(estructura({ x: 1_000_000, y: -1_000_000 }), camara), false);
});

test('saludDelEspejo envejece la medición, degrada el guardado largo y suelta el coste huérfano', () => {
  const medidaEn = 5_000;
  const medicion = { salud: saludBase(), saludMedidaEn: medidaEn };
  const quieto = saludDelEspejo(medicion, { type: 'operacion', operacion: null, medidaEn }, false, medidaEn);
  assert.equal(quieto.estado, 'ok');
  assert.equal(quieto.segundosDesdeUltimoPaso, 1);
  assert.equal(quieto.operacion, null);
  assert.equal(quieto.ultimoGuardadoMs, 40);
  assert.equal(quieto.tick, 40);

  const atras = saludDelEspejo(medicion, { type: 'operacion', operacion: null, medidaEn }, false, 0);
  assert.equal(atras.estado, 'ok');
  assert.equal(atras.segundosDesdeUltimoPaso, 1);
  assert.equal(saludDelEspejo(medicion, { type: 'operacion', operacion: null, medidaEn: 0 }, true, medidaEn).estado, 'parado');

  assert.equal(saludDelEspejo(medicion, operacion('arrancando', medidaEn), false, medidaEn).estado, 'degradado');
  assert.equal(saludDelEspejo(medicion, operacion('recargando', medidaEn), false, medidaEn).estado, 'degradado');
  assert.equal(saludDelEspejo(medicion, operacion('guardando', medidaEn), false, medidaEn).estado, 'ok');
  assert.equal(saludDelEspejo(medicion, operacion('arrancando', 0), false, PASO_PARADO_S * 1000 + 1).estado, 'parado');
  const reloj = { salud: saludBase({ segundosDesdeUltimoPaso: 0 }), saludMedidaEn: 0 };
  assert.equal(saludDelEspejo(reloj, operacion('guardando', 0), false, PASO_PARADO_S * 1000).estado, 'ok');
  assert.equal(saludDelEspejo(reloj, operacion('guardando', 0), false, PASO_PARADO_S * 1000 + 1).estado, 'parado');

  const pasoViejo = { salud: saludBase({ segundosDesdeUltimoPaso: PASO_PARADO_S + 10 }), saludMedidaEn: medidaEn };
  assert.equal(saludDelEspejo(pasoViejo, operacion('guardando', medidaEn), false, medidaEn).estado, 'degradado');
  assert.equal(saludDelEspejo(pasoViejo, { type: 'operacion', operacion: null, medidaEn }, false, medidaEn).estado, 'degradado');
  const ambosViejos = { salud: saludBase({ segundosDesdeUltimoPaso: 0 }), saludMedidaEn: 0 };
  assert.equal(saludDelEspejo(ambosViejos, { type: 'operacion', operacion: null, medidaEn: 0 }, false, PASO_PARADO_S * 1000).estado, 'ok');
  assert.equal(saludDelEspejo(ambosViejos, { type: 'operacion', operacion: null, medidaEn: 0 }, false, PASO_PARADO_S * 1000 + 1).estado, 'parado');

  const yaDegradado = { salud: saludBase({ estado: 'degradado' }), saludMedidaEn: medidaEn };
  assert.equal(saludDelEspejo(yaDegradado, { type: 'operacion', operacion: null, medidaEn }, false, medidaEn).estado, 'degradado');
  const deciaParado = { salud: saludBase({ estado: 'parado' }), saludMedidaEn: medidaEn };
  assert.equal(saludDelEspejo(deciaParado, { type: 'operacion', operacion: null, medidaEn }, false, medidaEn).estado, 'ok');

  const conCoste = saludDelEspejo(medicion, operacion('guardando', medidaEn, {
    epoca: 7, ultimoTickGuardado: 41, ultimoGuardado: 1_800, ultimoGuardadoMs: 12,
  }), false, medidaEn + 500);
  assert.equal(conCoste.estado, 'ok');
  assert.equal(conCoste.segundosDesdeUltimoPaso, 1.5);
  assert.equal(conCoste.epoca, 7);
  assert.equal(conCoste.ultimoTickGuardado, 41);
  assert.equal(conCoste.ultimoGuardado, 1_800);
  assert.equal(conCoste.ultimoGuardadoMs, 12);
  assert.equal(conCoste.operacion?.tipo, 'guardando');

  const sinCoste = saludDelEspejo(medicion, operacion('guardando', medidaEn, {
    epoca: 7, ultimoTickGuardado: 41, ultimoGuardado: 1_800,
  }), false, medidaEn);
  assert.equal(sinCoste.ultimoGuardado, 1_800);
  assert.equal(sinCoste.ultimoGuardadoMs, undefined);
  const viejo = saludDelEspejo(medicion, operacion('guardando', medidaEn - 1, {
    epoca: 9, ultimoTickGuardado: 1, ultimoGuardado: 2, ultimoGuardadoMs: 99,
  }), false, medidaEn);
  assert.equal(viejo.ultimoGuardadoMs, 40);
  assert.equal(viejo.ultimoGuardado, medicion.salud.ultimoGuardado);
  assert.equal(viejo.epoca, 2);

  const cero = { salud: saludBase({ segundosDesdeUltimoPaso: 0, ultimoGuardadoMs: undefined }), saludMedidaEn: 0 };
  const enCero = saludDelEspejo(cero, { type: 'operacion', operacion: null, medidaEn: 0 }, false, 0);
  assert.equal(enCero.estado, 'ok');
  assert.equal(enCero.segundosDesdeUltimoPaso, 0);
});

test('WGP1 ida y vuelta conserva el cubo, el orden y los pesos en el borde de [-1, 1]', () => {
  assert.equal(POLICY_UIDS_PER_PAGE, 1024);
  const primeros = pesosDe(0, pesos => { pesos[0] = -0; pesos[1] = 1; pesos[2] = -1; pesos[3] = Number.MIN_VALUE; });
  const segundos = pesosDe(0.5);
  const cuerpo = encodePolicyWeightPage([
    { uid: 1, weights: { weights: primeros } },
    { uid: 1023, weights: { weights: segundos } },
  ]);
  assert.equal(cuerpo.toString('ascii', 0, 4), 'WGP1');
  assert.equal(cuerpo.byteLength, policyWeightPageBytes(2));
  const envuelto = new Uint8Array(cuerpo.byteLength + 3);
  envuelto.set(cuerpo, 1);
  const vista = envuelto.subarray(1, 1 + cuerpo.byteLength);
  const pagina = decodePolicyWeightPage(vista, 2);
  assert.equal(pagina.bucket, 0);
  assert.deepEqual(pagina.entries.map(entrada => entrada.uid), [1, 1023]);
  assert.equal(pagina.entries[0]?.offset, 16);
  assert.equal(pagina.entries[1]?.offset, 16 + FILA_POLITICA);
  assert.deepEqual(decodePolicyWeights(vista, pagina.entries[0]!.offset), primeros);
  assert.equal(Object.is(decodePolicyWeights(vista, pagina.entries[0]!.offset)[0], -0), true);
  const cuboSiguiente = encodePolicyWeightPage([
    { uid: 1024, weights: { weights: segundos } },
    { uid: 2047, weights: { weights: primeros } },
  ]);
  assert.equal(decodePolicyWeightPage(cuboSiguiente, 2).bucket, 1);
  const extremo = encodePolicyWeightPage([{ uid: Number.MAX_SAFE_INTEGER, weights: { weights: segundos } }]);
  assert.equal(decodePolicyWeightPage(extremo, 1).entries[0]?.uid, Number.MAX_SAFE_INTEGER);

  const capturados = new Uint8Array(WPF1_WEIGHT_BYTES);
  const datos = new DataView(capturados.buffer);
  for (let i = 0; i < WPF1_WEIGHT_COUNT; i++) datos.setFloat64(i * 8, i === 4 ? -1 : 0.25, true);
  const fila = conservarPesosWpf1(capturados)('{"policy":{"weights":[]}}', 0).fila;
  capturados.fill(0);
  const desdeBinario = encodePolicyWeightPage([{ uid: 4, weights: fila }]);
  const leidos = decodePolicyWeights(desdeBinario, decodePolicyWeightPage(desdeBinario, 1).entries[0]!.offset);
  assert.equal(leidos[4], -1);
  assert.equal(leidos[0], 0.25);
});

test('WGP1 rechaza conteos, UID, orden, cubo, offsets y pesos corruptos', () => {
  assert.throws(() => policyWeightPageBytes(0), esSemantico('row count'));
  assert.throws(() => policyWeightPageBytes(1025), esSemantico('row count'));
  assert.throws(() => policyWeightPageBytes(1.5), esSemantico('row count'));
  assert.throws(() => policyWeightPageBytes(Number.NaN), esSemantico('row count'));
  assert.throws(() => encodePolicyWeightPage([]), esSemantico('row count'));
  const muestra = { uid: 1, weights: { weights: pesosDe(0) } };
  assert.throws(() => encodePolicyWeightPage(Array.from({ length: 1025 }, () => muestra)), esSemantico('row count'));
  for (const uid of [0, -1, 1.5, Number.NaN, Number.POSITIVE_INFINITY, Number.MAX_SAFE_INTEGER + 1]) {
    assert.throws(() => encodePolicyWeightPage([{ uid, weights: { weights: pesosDe(0) } }]), esSemantico('UID'));
  }
  assert.throws(() => encodePolicyWeightPage([
    { uid: 5, weights: { weights: pesosDe(0) } },
    { uid: 4, weights: { weights: pesosDe(0) } },
  ]), esSemantico('UID order'));
  assert.throws(() => encodePolicyWeightPage([
    { uid: 5, weights: { weights: pesosDe(0) } },
    { uid: 5, weights: { weights: pesosDe(0) } },
  ]), esSemantico('UID order'));
  assert.throws(() => encodePolicyWeightPage([
    { uid: 1023, weights: { weights: pesosDe(0) } },
    { uid: 1024, weights: { weights: pesosDe(0) } },
  ]), esSemantico('UID bucket'));
  assert.throws(() => encodePolicyWeightPage([{ uid: 1, weights: {} }]), esSemantico('missing weights'));
  assert.throws(() => encodePolicyWeightPage([{ uid: 1, weights: { weights: [0] } }]), esSemantico('weight count'));
  assert.throws(() => encodePolicyWeightPage([{ uid: 1, weights: { weights: pesosDe(1.0001) } }]), esSemantico('weight value'));

  const cuerpo = Buffer.from(encodePolicyWeightPage([
    { uid: 2, weights: { weights: pesosDe(0) } },
    { uid: 3, weights: { weights: pesosDe(-0.5) } },
  ]));
  assert.throws(() => decodePolicyWeightPage(cuerpo.subarray(0, cuerpo.length - 1), 2), esSemantico('byte count'));
  assert.throws(() => decodePolicyWeightPage(Buffer.concat([cuerpo, Buffer.of(0)]), 2), esSemantico('byte count'));
  assert.throws(() => decodePolicyWeightPage(cuerpo, 1), esSemantico('byte count'));
  const magia = Buffer.from(cuerpo);
  magia[0] = 0;
  assert.throws(() => decodePolicyWeightPage(magia, 2), esSemantico('header'));
  const conteo = Buffer.from(cuerpo);
  conteo.writeUInt32LE(1, 4);
  assert.throws(() => decodePolicyWeightPage(conteo, 2), esSemantico('row count'));
  const desordenado = Buffer.from(cuerpo);
  desordenado.writeDoubleLE(2, 8 + FILA_POLITICA);
  assert.throws(() => decodePolicyWeightPage(desordenado, 2), esSemantico('UID order'));
  const otroCubo = Buffer.from(cuerpo);
  otroCubo.writeDoubleLE(1024, 8 + FILA_POLITICA);
  assert.throws(() => decodePolicyWeightPage(otroCubo, 2), esSemantico('UID bucket'));
  const fraccion = Buffer.from(cuerpo);
  fraccion.writeDoubleLE(2.5, 8);
  assert.throws(() => decodePolicyWeightPage(fraccion, 2), esSemantico('UID'));
  const offset = decodePolicyWeightPage(cuerpo, 2).entries[0]!.offset;
  assert.throws(() => decodePolicyWeights(cuerpo, offset - 1), esSemantico('weight offset'));
  assert.throws(() => decodePolicyWeights(cuerpo, 15), esSemantico('weight offset'));
  assert.throws(() => decodePolicyWeights(cuerpo, Number.NaN), esSemantico('weight offset'));
  assert.throws(() => decodePolicyWeights(cuerpo, offset + WPF1_WEIGHT_BYTES), esSemantico('weight offset'));
  const nan = Buffer.from(cuerpo);
  nan.writeDoubleLE(Number.NaN, offset);
  assert.throws(() => decodePolicyWeights(nan, offset), esSemantico('weight value'));
  const infinito = Buffer.from(cuerpo);
  infinito.writeDoubleLE(Number.POSITIVE_INFINITY, offset + 8);
  assert.throws(() => decodePolicyWeights(infinito, offset), esSemantico('weight value'));
  assert.equal(isPackedPersonWeight(-1) && isPackedPersonWeight(1) && isPackedPersonWeight(0), true);
  assert.equal(isPackedPersonWeight(1.0001) || isPackedPersonWeight(Number.NaN) || isPackedPersonWeight('0'), false);
});

test('WPF1 extrae pesos planos, deja intacto lo que no es empaquetable y reinyecta el bloque', () => {
  const pesos = pesosDe(0.125, valores => { valores[0] = -0; valores[1] = 1; valores[211] = -1; });
  const original = { id: 'niño', policy: { weights: pesos }, after: -0 };
  const preparada = preparePackedPerson(original);
  assert.deepEqual(preparada.weights, pesos);
  assert.notStrictEqual(preparada.weights, pesos);
  assert.equal(preparada.json, '{"id":"niño","policy":{"weights":[]},"after":-0}');
  assert.equal(preparada.bytes, Buffer.byteLength(preparada.json) + WPF1_WEIGHT_BYTES);
  pesos[1] = 0;
  assert.equal(preparada.weights?.[1], 1);
  const enLinea = prepareInlinePerson({ policy: { weights: pesosDe(0.3) } });
  assert.equal(enLinea.weights, undefined);
  assert.equal(hasPackedPersonWeights(enLinea), false);

  const conSimbolo: Record<string | symbol, unknown> = { policy: { weights: pesosDe(0.2) } };
  conSimbolo[Symbol('extra')] = 1;
  assert.equal(preparePackedPerson(conSimbolo).weights, undefined);
  const conGetter: Record<string, unknown> = { policy: { weights: pesosDe(0.2) } };
  Object.defineProperty(conGetter, 'extra', { enumerable: true, get: () => 1 });
  assert.equal(preparePackedPerson(conGetter).weights, undefined);
  assert.equal(preparePackedPerson(new Proxy({ policy: { weights: pesosDe(0.2) } }, {})).weights, undefined);
  const conToJson = { policy: { weights: pesosDe(0.2) }, toJSON: () => ({ id: 1 }) };
  assert.equal(preparePackedPerson(conToJson).weights, undefined);
  const hueco = pesosDe(0.2);
  delete hueco[3];
  assert.equal(preparePackedPerson({ policy: { weights: hueco } }).weights, undefined);
  assert.equal(preparePackedPerson({ policy: { weights: new Float64Array(WPF1_WEIGHT_COUNT) } }).weights, undefined);
  assert.equal(preparePackedPerson({ policy: { weights: pesosDe(0.2), extra: true } }).weights, undefined);
  const nulo = Object.assign(Object.create(null) as Record<string, unknown>, { uid: 3, policy: { weights: pesosDe(0.2) } });
  const filaNula = preparePackedPerson(nulo);
  assert.equal(filaNula.weights?.[0], 0.2);
  assert.equal(filaNula.json.includes('"weights":[]'), true);

  const policy = { weights: [] as number[] };
  const copiar = (destino: Buffer, offset: number): void => { destino.writeDoubleLE(0.25, offset); };
  marcarPoliticaBasePesos(policy, uid => uid === 7, copiar);
  assert.equal(esPoliticaBasePesosValida(policy, 7), true);
  assert.equal(esPoliticaBasePesosValida(policy, 8), false);
  assert.equal(esPoliticaBasePesosValida(new Proxy(policy, {}), 7), false);
  assert.equal(esPoliticaBasePesosValida([policy], 7), false);
  const marcada = preparePackedPerson({ uid: 7, name: 'A', policy });
  assert.equal(marcada.weights, undefined);
  assert.equal(hasPackedPersonWeights(marcada), true);
  const destino = Buffer.alloc(WPF1_WEIGHT_BYTES);
  assert.equal(copyPackedPersonWeights(marcada, destino, 0), true);
  assert.equal(destino.readDoubleLE(0), 0.25);
  const retenida = retainPackedPersonWeights(marcada);
  destino.fill(0);
  assert.equal(copyPackedPersonWeights(retenida, destino, 0), true);
  assert.equal(destino.readDoubleLE(0), 0.25);
  olvidarPoliticaBasePesos(policy);
  assert.equal(esPoliticaBasePesosValida(policy, 7), false);
  assert.equal(hasPackedPersonWeights(preparePackedPerson({ uid: 7, policy })), false);

  const registros: Record<string, unknown>[] = [{ id: 'a', policy: { weights: pesos } }];
  for (let i = 1; i < 9; i++) registros.push({ id: i, nombre: i === 8 ? 'Ñandú' : 'fila' });
  registros[8] = { id: 8, nombre: 'Ñandú', policy: { weights: pesosDe(-0.5) } };
  const filas = registros.map(preparePackedPerson);
  const cuerpo = encodePackedPeoplePage(filas);
  assert.equal(cuerpo.toString('ascii', 0, 4), 'WPF1');
  assert.equal(cuerpo.readUInt32LE(8), 9);
  assert.equal(cuerpo.readUInt32LE(12), 2);
  assert.deepEqual([...cuerpo.subarray(16, 18)], [0b0000_0001, 0b0000_0001]);
  const alrededor = new Uint8Array(cuerpo.byteLength + 2);
  alrededor.set(cuerpo, 1);
  const decodificado = decodePackedPeoplePage(alrededor.subarray(1, 1 + cuerpo.byteLength), 9, JSON.parse) as Record<string, unknown>[];
  assert.equal(decodificado.length, 9);
  const politica = decodificado[0]?.policy as { weights: number[] };
  assert.deepEqual(politica.weights, pesos);
  assert.equal(Object.is(politica.weights[0], -0), true);
  assert.equal((decodificado[8]?.policy as { weights: number[] }).weights[0], -0.5);
  assert.equal(decodificado[8]?.nombre, 'Ñandú');
  assert.deepEqual(decodePackedPeoplePage(encodePackedPeoplePage([]), 0, JSON.parse), []);
});

test('conservar pesos y filas WPF1 retiene bytes privados y rechaza rangos rotos', () => {
  const crudo = new Uint8Array(WPF1_WEIGHT_BYTES);
  const vista = new DataView(crudo.buffer);
  for (let i = 0; i < WPF1_WEIGHT_COUNT; i++) vista.setFloat64(i * 8, i === 0 ? -0 : 0.5, true);
  const conservar = conservarPesosWpf1(crudo);
  const intacto = new Uint8Array(crudo);
  crudo.fill(7);
  const capturada = conservar('{"id":1}', 0);
  assert.equal(Object.is(capturada.pesos[0], -0), true);
  assert.equal(capturada.pesos[1], 0.5);
  assert.equal(hasPackedPersonWeights(capturada.fila), true);
  const destino = Buffer.alloc(WPF1_WEIGHT_BYTES);
  assert.equal(copyPackedPersonWeights(capturada.fila, destino, 0), true);
  assert.equal(Object.is(destino.readDoubleLE(0), -0), true);
  assert.throws(() => conservar('{"id":1}', 1), /Rango de pesos/);
  assert.throws(() => conservar('{"id":1}', WPF1_WEIGHT_BYTES), /Rango de pesos/);
  const corto = new Uint8Array(8);
  assert.throws(() => conservarPesosWpf1(corto)('{}', 0), /Rango de pesos/);
  const nan = new Uint8Array(WPF1_WEIGHT_BYTES);
  new DataView(nan.buffer).setFloat64(0, Number.NaN, true);
  assert.throws(() => conservarPesosWpf1(nan)('{}', 0), /Peso de persona directa/);
  const ajeno = new Uint8Array(WPF1_WEIGHT_BYTES + 8);
  assert.throws(() => conservarPesosWpf1(ajeno.subarray(0, WPF1_WEIGHT_BYTES), true), /ArrayBuffer/);
  const propio = new Uint8Array(intacto);
  const transferido = conservarPesosWpf1(propio, true)('{"id":2}', 0);
  assert.equal(transferido.pesos[1], 0.5);
  assert.equal(copyPackedPersonWeights({}, destino, 0), false);
  assert.throws(() => copyPackedPersonWeights(capturada.fila, destino, 1), esSemantico('weight byte range'));
  assert.throws(() => copyPackedPersonWeights(capturada.fila, destino, -1), esSemantico('weight byte range'));
  assert.throws(() => copyPackedPersonWeights({ weights: [0] }, destino, 0), esSemantico('weight count'));
  assert.throws(() => copyPackedPersonWeights({ weights: pesosDe(2) }, destino, 0), esSemantico('weight value'));

  const linea1 = '{"id":1}';
  const linea2 = '{"id":2}';
  const texto = `${linea1}\n${linea2}\n`;
  const mascara = new Uint8Array([0b0000_0010]);
  const cuerpo = new Uint8Array(mascara.length + Buffer.byteLength(texto));
  cuerpo.set(mascara, 0);
  cuerpo.set(Buffer.from(texto), mascara.length);
  const bloque = new Uint8Array(WPF1_WEIGHT_BYTES);
  new DataView(bloque.buffer).setFloat64(0, -1, true);
  const lector = conservarFilasWpf1(cuerpo, mascara.length, bloque, { transferirCuerpo: false, transferirPesos: false });
  assert.equal(lector.texto, texto);
  assert.equal(lector.marcada(0), false);
  assert.equal(lector.marcada(1), true);
  const primera = lector.fila(mascara.length, linea1.length, linea1.length, false);
  assert.equal(primera.fila.json, linea1);
  assert.equal(primera.siguienteLinea, mascara.length + linea1.length + 1);
  const segunda = lector.fila(primera.siguienteLinea, linea2.length, linea2.length, false, 0);
  assert.equal(segunda.fila.json, linea2);
  assert.equal(segunda.pesos?.[0], -1);
  assert.equal(hasPackedPersonWeights(segunda.fila), true);
  const copiados: number[] = [];
  const conCopia = lector.fila(mascara.length, linea1.length, linea1.length, false, 0, (salida, offset) => {
    copiados.push(offset);
    salida.writeDoubleLE(0.5, offset);
  });
  const salida = Buffer.alloc(WPF1_WEIGHT_BYTES);
  assert.equal(copyPackedPersonWeights(conCopia.fila, salida, 0), true);
  assert.equal(salida.readDoubleLE(0), 0.5);
  assert.deepEqual(copiados, [0]);
  assert.throws(() => lector.fila(0, linea1.length, linea1.length, false), /Rango JSON/);
  assert.throws(() => lector.fila(mascara.length, linea1.length, 1, false), /Rango JSON/);
  assert.throws(() => conservarFilasWpf1(cuerpo, mascara.length, new Uint8Array(), {
    transferirCuerpo: false, transferirPesos: false,
  }).fila(mascara.length, linea1.length, linea1.length, false, 0), TypeError);

  const json = '{"id":3}';
  const ausente = `X${json},\tnota\n`;
  const mixto = new Uint8Array(1 + Buffer.byteLength(ausente));
  mixto[0] = 0;
  mixto.set(Buffer.from(ausente), 1);
  const lectorAusente = conservarFilasWpf1(mixto, 1, new Uint8Array(), { transferirCuerpo: false, transferirPesos: false });
  const filaAusente = lectorAusente.fila(1, Buffer.byteLength(ausente) - 1, json.length, true);
  assert.equal(filaAusente.fila.json, json);
  const sinComa = new Uint8Array(Buffer.from(`\u0000${json}\n`));
  const lectorSinComa = conservarFilasWpf1(sinComa, 0, new Uint8Array(), { transferirCuerpo: false, transferirPesos: false });
  assert.throws(() => lectorSinComa.fila(0, json.length + 1, json.length, true), /Rango JSON/);

  const multibyte = Buffer.from('{"n":"ñ"}\n');
  const conEñe = new Uint8Array(multibyte.byteLength);
  conEñe.set(multibyte, 0);
  const lectorEñe = conservarFilasWpf1(conEñe, 0, new Uint8Array(), { transferirCuerpo: false, transferirPesos: false });
  assert.equal(lectorEñe.texto, '{"n":"ñ"}\n');
  assert.equal(lectorEñe.fila(0, 0, 0, false).fila.json, '{"n":"ñ"}');
  assert.throws(() => conservarFilasWpf1(new Uint8Array([0, 0xff]), 1, new Uint8Array(), {
    transferirCuerpo: false, transferirPesos: false,
  }), TypeError);
  const transferible = new Uint8Array(cuerpo);
  const transferidoCuerpo = conservarFilasWpf1(transferible, 1, new Uint8Array(), { transferirCuerpo: true, transferirPesos: false });
  assert.equal(transferidoCuerpo.texto, texto);
  assert.throws(() => conservarFilasWpf1(Buffer.from(cuerpo), 1, new Uint8Array(), {
    transferirCuerpo: true, transferirPesos: false,
  }), /ArrayBuffer/);
});

test('WPF1, WPD1 y WZP1 rechazan páginas truncadas, conteos inválidos y tramas corruptas', () => {
  assert.throws(() => packedPeoplePageBytes(-1, 0), esSemantico('byte count'));
  assert.throws(() => packedPeoplePageBytes(1.5, 0), esSemantico('byte count'));
  assert.throws(() => packedPeoplePageBytes(0, -1), esSemantico('byte count'));
  assert.throws(() => packedPeoplePageBytes(Number.MAX_SAFE_INTEGER + 1, 0), esSemantico('byte count'));
  assert.throws(() => encodePackedPeoplePage([{ json: '[]', bytes: 2 }]), esSemantico('row byte count'));
  const json = '{"policy":{"weights":[]}}';
  const bytes = Buffer.byteLength(json) + WPF1_WEIGHT_BYTES;
  assert.throws(() => encodePackedPeoplePage([{ json, weights: [0], bytes }]), esSemantico('weight count'));
  assert.throws(() => encodePackedPeoplePage([{ json, weights: pesosDe(2), bytes }]), esSemantico('weight value'));
  assert.throws(() => encodePackedPeoplePage([{ json, bytes: Buffer.byteLength(json) - 1 }]), esSemantico('row byte count'));

  const pesos = pesosDe(0.25);
  const cruda = encodePackedPeoplePage([
    preparePackedPerson({ id: 'a', policy: { weights: pesos } }),
    preparePackedPerson({ id: 'b' }),
  ]);
  const count = 2;
  assert.throws(() => decodePackedPeoplePage(cruda.subarray(0, 15), count, JSON.parse), esSemantico('header'));
  assert.throws(() => decodePackedPeoplePage(cruda.subarray(0, cruda.length - 1), count, JSON.parse), esSemantico('byte count'));
  assert.throws(() => decodePackedPeoplePage(Buffer.concat([cruda, Buffer.of(0)]), count, JSON.parse), esSemantico('byte count'));
  const magia = Buffer.from(cruda);
  magia[0] = 0;
  assert.throws(() => decodePackedPeoplePage(magia, count, JSON.parse), esSemantico('header'));
  const filasMal = Buffer.from(cruda);
  filasMal.writeUInt32LE(9, 8);
  assert.throws(() => decodePackedPeoplePage(filasMal, count, JSON.parse), esSemantico('row count'));
  assert.throws(() => decodePackedPeoplePage(cruda, count - 1, JSON.parse), esSemantico('row count'));
  const relleno = Buffer.from(cruda);
  const ultimaMascara = 16 + Math.ceil(count / 8) - 1;
  relleno[ultimaMascara] = 0b1000_0001;
  assert.throws(() => decodePackedPeoplePage(relleno, count, JSON.parse), esSemantico('mask padding'));
  const utf = Buffer.from(cruda);
  const jsonStart = 16 + Math.ceil(count / 8);
  utf[jsonStart] = 0xff;
  assert.throws(() => decodePackedPeoplePage(utf, count, JSON.parse), esSemantico('UTF-8'));
  const sintaxis = Buffer.from(cruda);
  sintaxis[jsonStart] = 0x3f;
  assert.throws(() => decodePackedPeoplePage(sintaxis, count, JSON.parse), esSemantico('JSON'));
  assert.throws(() => decodePackedPeoplePage(cruda, count, () => []), esSemantico('JSON row count'));
  assert.throws(() => decodePackedPeoplePage(cruda, count, () => [null, null]), esSemantico('JSON row'));
  const fisico = new SnapshotPhysicalError('corte físico');
  const semantico = new SnapshotSemanticError('corte semántico');
  assert.throws(() => decodePackedPeoplePage(cruda, count, () => { throw fisico; }), error => error === fisico);
  assert.throws(() => decodePackedPeoplePage(cruda, count, () => { throw semantico; }), error => error === semantico);
  const nan = Buffer.from(cruda);
  nan.writeDoubleLE(Number.NaN, nan.length - 8);
  assert.throws(() => decodePackedPeoplePage(nan, count, JSON.parse), esSemantico('weight value'));

  const suelta = encodeDetachedPackedPeoplePage([preparePackedPerson({ uid: 0, policy: { weights: pesos } })]);
  let consultas = 0;
  assert.throws(() => decodeStoredDetachedPackedPeoplePage(suelta, 1, JSON.parse, () => {
    consultas += 1;
    return pesos;
  }), esSemantico('detached policy uid'));
  assert.equal(consultas, 0);
  const valida = encodeDetachedPackedPeoplePage([preparePackedPerson({ uid: 9, policy: { weights: pesos } })]);
  assert.equal(Buffer.from(valida).toString('ascii', 0, 4), 'WPD1');
  assert.throws(() => decodePackedPeoplePage(valida, 1, JSON.parse), esSemantico('header'));
  assert.throws(() => decodeStoredDetachedPackedPeoplePage(valida, 1, JSON.parse, () => []), esSemantico('detached policy weight count'));
  const heredado = (texto: string): unknown => {
    const filas = JSON.parse(texto) as Record<string, unknown>[];
    const fila = filas[0]!;
    delete fila.uid;
    return [Object.setPrototypeOf(fila, { uid: 9 })];
  };
  assert.throws(() => decodeStoredDetachedPackedPeoplePage(valida, 1, heredado, () => pesos), esSemantico('detached policy uid'));
  const recuperada = decodeStoredDetachedPackedPeoplePage(valida, 1, JSON.parse, uid => {
    assert.equal(uid, 9);
    return pesos;
  }) as { policy: { weights: number[] } }[];
  assert.deepEqual(recuperada[0]?.policy.weights, pesos);

  const guardada = Buffer.from(encodeStoredPackedPeoplePage(cruda));
  assert.equal(guardada.toString('ascii', 0, 4), 'WZP1');
  assert.equal(guardada.readUInt32LE(4), cruda.length);
  assert.ok(guardada.length < cruda.length);
  assert.deepEqual(decodeStoredPackedPeoplePage(guardada, count, JSON.parse), decodePackedPeoplePage(cruda, count, JSON.parse));
  assert.deepEqual(decodeStoredPackedPeoplePage(cruda, count, JSON.parse), decodePackedPeoplePage(cruda, count, JSON.parse));
  const vacia = encodePackedPeoplePage([]);
  assert.equal(vacia.byteLength, 18);
  const vaciaGuardada = encodeStoredPackedPeoplePage(vacia);
  assert.deepEqual(decodeStoredPackedPeoplePage(vaciaGuardada, 0, JSON.parse), []);
  assert.throws(() => decodeStoredPackedPeoplePage(Buffer.from('WZP1'), 1, JSON.parse), esFisico('header'));
  assert.throws(() => decodeStoredPackedPeoplePage(guardada.subarray(0, 7), count, JSON.parse), esFisico('header'));
  assert.throws(() => decodeStoredPackedPeoplePage(guardada.subarray(0, guardada.length - 1), count, JSON.parse), esFisico('WZP1'));
  const declarada = Buffer.from(guardada);
  declarada.writeUInt32LE(cruda.length + 1, 4);
  assert.throws(() => decodeStoredPackedPeoplePage(declarada, count, JSON.parse), esFisico('WZP1'));
  const trama = Buffer.from(guardada);
  trama[8] = 0;
  assert.throws(() => decodeStoredPackedPeoplePage(trama, count, JSON.parse), esFisico('WZP1'));
  const interior = Buffer.from(cruda);
  interior.writeDoubleLE(Number.NaN, interior.length - 8);
  assert.throws(() => decodeStoredPackedPeoplePage(encodeStoredPackedPeoplePage(interior), count, JSON.parse), esSemantico('weight value'));
});

test('una fila empaquetada a mano exige el hueco de política y un tamaño que cierre', () => {
  const jsonFila = '{"id":1,"policy":{"weights":[]}}';
  const pesos = pesosDe(-0.25);
  const fila: PackedPersonRow = { json: jsonFila, weights: pesos, bytes: Buffer.byteLength(jsonFila) + WPF1_WEIGHT_BYTES };
  const cuerpo = encodePackedPeoplePage([fila, { json: '{"id":2}', bytes: Buffer.byteLength('{"id":2}') }]);
  const leido = decodePackedPeoplePage(cuerpo, 2, JSON.parse) as { id: number; policy?: { weights: number[] } }[];
  assert.equal(leido[0]?.id, 1);
  assert.deepEqual(leido[0]?.policy?.weights, pesos);
  assert.equal(leido[1]?.policy, undefined);
  const jsonStart = 16 + 1;
  const jsonBytes = cuerpo.readUInt32LE(4);
  const pesosInicio = jsonStart + jsonBytes;
  const reemplazo = '[{"id":1},{"id":2}]';
  const cabecera = Buffer.alloc(jsonStart);
  cuerpo.copy(cabecera, 0, 0, jsonStart);
  cabecera.writeUInt32LE(Buffer.byteLength(reemplazo), 4);
  const mala = Buffer.concat([cabecera, Buffer.from(reemplazo), cuerpo.subarray(pesosInicio)]);
  assert.throws(() => decodePackedPeoplePage(mala, 2, JSON.parse), esSemantico('policy placeholder'));
  const weights: PackedPersonWeights = { weights: pesos };
  assert.throws(() => copyPackedPersonWeights(weights, Buffer.alloc(WPF1_WEIGHT_BYTES), WPF1_WEIGHT_BYTES), esSemantico('weight byte range'));
});
