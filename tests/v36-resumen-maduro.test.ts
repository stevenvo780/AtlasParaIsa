/**
 * V36: `resumen-mundo-maduro` conserva los campos de la Puerta V30(c), rellena las secciones
 * nuevas sin NaN y el CLI escribe JSON válido; un mundo V23 anula el almacén escalar.
 */
import test, { type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import { escalon } from '../src/shared/interruptores.js';
import { createWorld, RULES_VERSION, TICKS_PER_DAY, type World } from '../src/world/index.js';
import { blueprintCost } from '../src/world/inventions.js';
import { unSoloDueno } from '../src/world/motor/contratos.js';
import { crearMotor } from '../src/world/motor/coordinador.js';
import { parseParams } from '../src/world/params.js';
// El CLI vive en `.mts`; tsc no deja importar esa extensión. tsx sí la resuelve.
// @ts-expect-error TS5097
import { comunidadesDetalle, ecologiaNucleo, evolucion, resumenMundoMaduro, tecnica } from '../scripts/ops/resumen-mundo-maduro.mts';
import { laboratorio, reescribirInstantanea } from './lib/store.js';

const CLAVES_INFORME = ['base', 'tick', 'diaSimulado', 'versionReglas', 'demografia', 'acciones', 'obras', 'economiaCultura', 'fauna', 'territorio'] as const;
const CLAVES_DEMOGRAFIA = ['poblacion', 'poblacionMortal', 'nacimientos', 'muertes', 'muertesPorCausa', 'comunidades'] as const;
const CLAVES_OBRAS = ['total', 'vacia', 'parcial', 'terminada', 'terminadaConCobijo', 'terminadaSinCobijo', 'ruina', 'ruinaConPiezas', 'sinObraMaterial', 'tamanoMaxCeldas', 'conCobijoFuente', 'almacenamientoEscalarDisponible'] as const;
const CLAVES_ECONOMIA = ['trade', 'constructionHelp', 'teaching', 'cooperation', 'conflicts', 'roadsPaved', 'repairs', 'ruins', 'recetasPerdidas', 'recetasRedescubiertas', 'inventionDynamics'] as const;
const CLAVES_FAUNA = ['total', 'porEspecie', 'births', 'deaths', 'razonNacimientosMuertes', 'predations', 'humanHunts'] as const;
const CLAVES_TERRITORIO = ['chunksActivos', 'chunksArchivados', 'chunksSolapeActivosArchivados', 'chunksUnion', 'chunksRetiradosEnMemoria', 'chunksDescubiertos', 'teselas', 'boundingBox', 'compacidadPorcentaje', 'cruz', 'snapshotBytes', 'tamanos'] as const;
const SCRIPT = fileURLToPath(new URL('../scripts/ops/resumen-mundo-maduro.mts', import.meta.url));

type Informe = ReturnType<typeof resumenMundoMaduro>;

function guardar(t: TestContext, world: World, prefijo: string): { path: string; directory: string } {
  const { directory, path, store } = laboratorio(t, prefijo);
  try { store.save(world); }
  finally { store.close(); }
  return { path, directory };
}

function mutarInstantanea(path: string, mutar: (mundo: Record<string, unknown>) => void): void {
  const db = new DatabaseSync(path);
  try {
    const row = db.prepare('SELECT body FROM snapshots WHERE slot=0').get() as { body: string };
    const parsed = JSON.parse(row.body) as Record<string, unknown>;
    const mundo = parsed.world && typeof parsed.world === 'object' && !Array.isArray(parsed.world)
      ? parsed.world as Record<string, unknown> : parsed;
    mutar(mundo);
    reescribirInstantanea(db, JSON.stringify(parsed));
  } finally { db.close(); }
}

function afirmarFinito(valor: unknown, ruta = '$'): void {
  if (valor === null || valor === undefined) return;
  if (typeof valor === 'number') {
    assert.ok(Number.isFinite(valor), `${ruta} no es finito: ${valor}`);
    return;
  }
  if (Array.isArray(valor)) {
    valor.forEach((v, i) => afirmarFinito(v, `${ruta}[${i}]`));
    return;
  }
  if (typeof valor === 'object') {
    for (const [k, v] of Object.entries(valor as Record<string, unknown>)) afirmarFinito(v, `${ruta}.${k}`);
  }
}

function afirmarCompatibilidad(informe: Informe, world: World, path: string): void {
  for (const clave of CLAVES_INFORME) assert.ok(clave in informe, `falta ${clave}`);
  for (const clave of CLAVES_DEMOGRAFIA) assert.ok(clave in informe.demografia, `falta demografia.${clave}`);
  for (const clave of CLAVES_OBRAS) assert.ok(clave in informe.obras, `falta obras.${clave}`);
  for (const clave of CLAVES_ECONOMIA) assert.ok(clave in informe.economiaCultura, `falta economiaCultura.${clave}`);
  for (const clave of CLAVES_FAUNA) assert.ok(clave in informe.fauna, `falta fauna.${clave}`);
  for (const clave of CLAVES_TERRITORIO) assert.ok(clave in informe.territorio, `falta territorio.${clave}`);
  assert.equal(informe.base, path);
  assert.equal(informe.tick, world.tick);
  assert.equal(informe.diaSimulado, Math.round((world.tick / TICKS_PER_DAY) * 100) / 100);
  assert.equal(informe.versionReglas, world.version ?? RULES_VERSION);
  assert.equal(informe.demografia.poblacion, world.people.length);
  assert.equal(informe.demografia.poblacionMortal, world.people.filter(p => p.role === 'neighbor').length);
  assert.equal(informe.demografia.nacimientos, world.totals.births ?? 0);
  assert.equal(informe.demografia.muertes, world.demographyDynamics.deaths);
  assert.equal(informe.demografia.comunidades, world.communities?.length ?? 0);
  assert.equal(informe.obras.conCobijoFuente, 'faseObra.cobijo|condition>0');
  assert.equal(informe.fauna.total, world.animals.length);
  assert.equal(informe.territorio.teselas, world.tiles.length);
  assert.ok(informe.acciones.actual);
  assert.ok(informe.acciones.acumulada);
  afirmarFinito(informe);
}

function receta(generacion: number, id: number) {
  return { id, usada: 0, generacion, padres: [] as number[], vector: [] as number[] };
}

function sembrarEmergencia(world: World) {
  const s = world.people.find(p => p.role === 'S')!;
  const mortales = world.people.filter(p => p.role === 'neighbor');
  const [n1, n2, n3, n4, n5] = mortales;
  assert.ok(n1 && n2 && n3 && n4 && n5);

  s.communityId = 'community-1';
  n1.communityId = 'community-1';
  n2.communityId = 'community-1';
  n3.communityId = 'community-1';
  n4.communityId = 'community-2';
  n5.communityId = 'community-2';
  world.communityCounter = 2;
  world.communities = [
    { id: 'community-1', name: 'Alba', x: 17, y: 13, color: '#aabbcc',
      members: [s.id, n1.id, n2.id, n3.id],
      culture: { sharing: 0.1, stewardship: 0.2, openness: 0.3 }, formedAt: 0, cooperation: 0, disputes: 0 },
    { id: 'community-2', name: 'Vera', x: 25, y: 8, color: '#112233',
      members: [n4.id, n5.id],
      culture: { sharing: 0.8, stewardship: 0.9, openness: 0.4 }, formedAt: 0, cooperation: 0, disputes: 0 },
  ];

  for (const p of mortales) {
    p.traits = { curiosity: 0.4, sociability: 0.5, industriousness: 0.6, care: 0.7, resilience: 0.8 };
    p.genome.cooperation = 0.3;
    p.genome.learningRate = 0.1;
  }
  n1.genome.mutations = 2;
  n2.genome.mutations = 4;

  s.skills = { invent: 0.9 };
  n1.skills = { craft: 0.8 };
  n2.skills = { farm: 0.75 };
  n3.skills = { gather: 0.74 };
  s.agreement = { partner: n1.id, x: s.x, y: s.y, tick: 0, metric: 'hunger', level: s.hunger };
  n1.agreement = { partner: s.id, x: n1.x, y: n1.y, tick: 0, metric: 'thirst', level: n1.thirst };

  n1.technology.tecnica = {
    recetas: [receta(2, 1), receta(5, 2)],
    proceso: { tipo: 'craft', receta: 1, generacion: 2, padres: [], proceso: { lote: 0, pasos: [], i: 0, desde: 0, x: 0, y: 0 } },
    avanzadoEn: -1, intentos: 0, ultimoIntento: -Number.MAX_SAFE_INTEGER,
  };
  n2.technology.tecnica = {
    recetas: [receta(3, 3)], proceso: null,
    avanzadoEn: -1, intentos: 0, ultimoIntento: -Number.MAX_SAFE_INTEGER,
  };

  const componentes = ['frame', 'roof', 'cistern', 'granary'] as const;
  world.blueprintCounter = 2;
  world.blueprints.push(
    { id: 'blueprint-1', name: 'Refugio · cisterna · granero', components: [...componentes], generation: 1,
      parents: ['blueprint-base'], inventorId: n1.id, tick: 0, uses: 11, usefulness: 0,
      cost: blueprintCost([...componentes]) } as World['blueprints'][number],
    { id: 'blueprint-obra-2', name: 'Obra de 6 celdas', components: [], generation: 1,
      parents: ['blueprint-base'], inventorId: n1.id, tick: 0, uses: 3, usefulness: 0,
      cost: { wood: 0, stone: 0, work: 0 },
      planoMaterial: { area: 6, compacto: true, forma: 0 } } as World['blueprints'][number],
  );
  (world.blueprints[1] as { cells?: Array<{ x: number; y: number }> }).cells = [
    { x: 0, y: 0 }, { x: 1, y: 0 }, { x: 1, y: 1 }, { x: 0, y: 1 },
  ];

  const cisterna = world.blueprints[1]!;
  const base = world.blueprints[0]!;
  const ocupadas = new Set(world.places.map(p => `${p.x},${p.y}`));
  const libres = world.tiles.filter(t => t.terrain !== 'water' && t.terrain !== 'shelter' && !ocupadas.has(`${t.x},${t.y}`));
  assert.ok(libres.length >= 4, 'hacen falta cuatro teselas libres para las obras');
  const cargas: Array<{ water: number; food: number; blueprint: typeof base }> = [
    { water: 0.5, food: 0, blueprint: cisterna },
    { water: 0, food: 0.7, blueprint: cisterna },
    { water: 0.1, food: 0.25, blueprint: cisterna },
    { water: 0, food: 0, blueprint: base },
  ];
  world.structureCounter = cargas.length;
  for (const [i, carga] of cargas.entries()) {
    const tile = libres[i]!;
    tile.terrain = 'shelter';
    world.structures.push({
      id: `structure-${i + 1}`, x: tile.x, y: tile.y, blueprintId: carga.blueprint.id, name: carga.blueprint.name,
      components: [...carga.blueprint.components], condition: 1, water: carga.water, food: carga.food,
      uses: 0, builtAt: 0, builderId: null,
    });
  }

  const tierra = world.tiles.filter(t => t.terrain !== 'water' && Math.hypot(t.x, t.y) <= 120);
  for (const t of tierra) {
    t.food = 0; t.vegetation = 0; t.cultivation = 0; t.traffic = 0; t.paved = 0;
  }
  for (let i = 0; i < 10; i++) { tierra[i]!.food = 0.5; tierra[i]!.vegetation = 0.2; }
  for (let i = 0; i < 3; i++) tierra[i]!.cultivation = 0.1;
  for (let i = 0; i < 4; i++) tierra[i]!.traffic = 0.3;
  for (let i = 0; i < 2; i++) tierra[i]!.paved = 0.5;

  return { tierra: tierra.length, poblacion: world.people.length, mortales: mortales.length };
}

test('V36 resumen: un mundo recién creado conserva los campos de la Puerta V30(c) y rellena las secciones nuevas sin NaN', t => {
  const world = createWorld(51926);
  const { path } = guardar(t, world, 'atlas-v36-resumen-vacio-');
  const informe = resumenMundoMaduro(path);
  afirmarCompatibilidad(informe, world, path);

  assert.deepEqual(informe.comunidadesDetalle, {
    total: 0,
    afiliados: { mortalesAfiliados: 0, porcentajeMortalesAfiliados: 0 },
    tamano: null,
    culturaRango: null,
    acuerdosVigentes: 0,
  });
  assert.equal(informe.obras.almacenamientoEscalarDisponible, true);
  assert.equal(informe.obras.conAguaAlmacenada, 0);
  assert.equal(informe.obras.aguaAlmacenadaTotal, 0);
  assert.equal(informe.obras.conComidaAlmacenada, 0);
  assert.equal(informe.obras.comidaAlmacenadaTotal, 0);
  assert.deepEqual(informe.obras.planos, { total: 1, areaMaxima: null, usosMaximo: 0, generacionMaxima: 0 });
  assert.equal(informe.evolucion.generacion?.min, 0);
  assert.equal(informe.evolucion.generacion?.mediana, 0);
  assert.equal(informe.evolucion.generacion?.max, 0);
  assert.equal(informe.evolucion.mutacionesMedia, 0);
  assert.ok(informe.evolucion.rasgosMedios);
  assert.deepEqual(informe.tecnica, {
    personasConRecetasV23: { n: 0, porcentaje: 0 },
    maxRecetasPorPersona: 0,
    generacionMaxRecetaV23: 0,
    procesosEnCurso: 0,
    especialistas: { n: 0, porcentaje: 0 },
    denominador: 'mortales',
  });
  assert.equal(informe.ecologiaNucleo.radio, 120);
  assert.ok(informe.ecologiaNucleo.teselasTierra > 0);
});

test('V36 resumen: calcula exactamente comunidades, obras, evolución, técnica y ecología de un mundo sembrado', t => {
  const world = createWorld(51926);
  const { tierra, mortales } = sembrarEmergencia(world);
  const { path } = guardar(t, world, 'atlas-v36-resumen-lleno-');
  mutarInstantanea(path, mundo => {
    const people = mundo.people as Array<{ role?: string; genome?: { generation?: number } }>;
    const mortalesGuardados = people.filter(p => p.role === 'neighbor');
    mortalesGuardados[0]!.genome!.generation = 1;
    mortalesGuardados[1]!.genome!.generation = 1;
  });
  const informe = resumenMundoMaduro(path);
  afirmarCompatibilidad(informe, world, path);

  assert.equal(informe.demografia.comunidades, 2);
  assert.deepEqual(informe.comunidadesDetalle, {
    total: 2,
    afiliados: { mortalesAfiliados: 5, porcentajeMortalesAfiliados: 35.71 },
    tamano: { min: 2, mediana: 4, max: 4 },
    culturaRango: {
      sharing: { min: 0.1, max: 0.8 },
      stewardship: { min: 0.2, max: 0.9 },
      openness: { min: 0.3, max: 0.4 },
    },
    acuerdosVigentes: 2,
  });

  assert.equal(informe.obras.total, world.structures.length);
  assert.equal(informe.obras.sinObraMaterial, world.structures.length);
  assert.equal(world.structures.length, 7);
  assert.equal(informe.obras.almacenamientoEscalarDisponible, true);
  assert.equal(informe.obras.conAguaAlmacenada, 2);
  assert.equal(informe.obras.aguaAlmacenadaTotal, 0.6);
  assert.equal(informe.obras.conComidaAlmacenada, 2);
  assert.equal(informe.obras.comidaAlmacenadaTotal, 0.95);
  assert.deepEqual(informe.obras.planos, { total: 3, areaMaxima: 6, usosMaximo: 11, generacionMaxima: 1 });

  assert.deepEqual(informe.evolucion.generacion, { min: 0, mediana: 0, max: 1 });
  assert.equal(informe.evolucion.mutacionesMedia, 0.4286);
  assert.deepEqual(informe.evolucion.rasgosMedios, {
    resilience: 0.8, curiosity: 0.4, sociability: 0.5, care: 0.7, industriousness: 0.6,
    cooperation: 0.3, learningRate: 0.1,
  });

  assert.deepEqual(informe.tecnica, {
    personasConRecetasV23: { n: 2, porcentaje: 14.29 },
    maxRecetasPorPersona: 2,
    generacionMaxRecetaV23: 5,
    procesosEnCurso: 1,
    especialistas: { n: 2, porcentaje: 14.29 },
    denominador: 'mortales',
  });
  assert.equal(informe.tecnica.personasConRecetasV23.porcentaje, Math.round((2 / mortales) * 10000) / 100);
  assert.equal(informe.tecnica.especialistas.porcentaje, Math.round((2 / mortales) * 10000) / 100);
  assert.equal(mortales, 14);

  assert.equal(informe.ecologiaNucleo.radio, 120);
  assert.equal(informe.ecologiaNucleo.teselasTierra, tierra);
  assert.equal(informe.ecologiaNucleo.comidaMedia, Math.round((5 / tierra) * 10000) / 10000);
  assert.equal(informe.ecologiaNucleo.vegetacionMedia, Math.round((2 / tierra) * 10000) / 10000);
  assert.equal(informe.ecologiaNucleo.porcentajeConComida, Math.round((10 / tierra) * 10000) / 100);
  assert.equal(informe.ecologiaNucleo.cultivadas, 3);
  assert.equal(informe.ecologiaNucleo.senderos, 4);
  assert.equal(informe.ecologiaNucleo.pavimentadas, 2);
});

test('V36 resumen: 0 mortales, 0 recetas y comunidades vacías no producen NaN ni Infinity', t => {
  const world = createWorld(51926);
  const keep = world.people.filter(p => p.role === 'S' || p.role === 'I');
  world.people = keep;
  for (const p of keep) { p.communityId = null; p.bonds = {}; p.skills = {}; }
  world.communities = [];
  const { path } = guardar(t, world, 'atlas-v36-resumen-sin-mortales-');
  const informe = resumenMundoMaduro(path);
  afirmarCompatibilidad(informe, world, path);
  assert.equal(informe.demografia.poblacion, 2);
  assert.equal(informe.demografia.poblacionMortal, 0);
  assert.deepEqual(informe.comunidadesDetalle.afiliados, { mortalesAfiliados: 0, porcentajeMortalesAfiliados: 0 });
  assert.equal(informe.comunidadesDetalle.tamano, null);
  assert.equal(informe.comunidadesDetalle.culturaRango, null);
  assert.equal(informe.evolucion.generacion, null);
  assert.equal(informe.evolucion.mutacionesMedia, null);
  assert.equal(informe.evolucion.rasgosMedios, null);
  assert.equal(informe.tecnica.personasConRecetasV23.n, 0);
  assert.equal(informe.tecnica.generacionMaxRecetaV23, 0);
  assert.equal(informe.tecnica.maxRecetasPorPersona, 0);
  assert.equal(informe.tecnica.procesosEnCurso, 0);
  assert.equal(informe.tecnica.denominador, 'mortales');
});

test('V36 resumen: una instantánea antigua sin planos, comunidades ni teselas de tierra rellena ceros y null', t => {
  const world = createWorld(51926);
  const { path } = guardar(t, world, 'atlas-v36-resumen-antigua-');
  mutarInstantanea(path, mundo => {
    mundo.blueprints = [];
    delete mundo.communities;
    mundo.tiles = [];
  });
  const informe = resumenMundoMaduro(path);
  afirmarFinito(informe);
  assert.deepEqual(informe.obras.planos, { total: 0, areaMaxima: null, usosMaximo: 0, generacionMaxima: 0 });
  assert.equal(informe.comunidadesDetalle.total, 0);
  assert.equal(informe.comunidadesDetalle.tamano, null);
  assert.equal(informe.comunidadesDetalle.culturaRango, null);
  assert.equal(informe.comunidadesDetalle.acuerdosVigentes, 0);
  assert.equal(informe.ecologiaNucleo.teselasTierra, 0);
  assert.equal(informe.ecologiaNucleo.comidaMedia, 0);
  assert.equal(informe.ecologiaNucleo.vegetacionMedia, 0);
  assert.equal(informe.ecologiaNucleo.porcentajeConComida, 0);
  assert.equal(informe.ecologiaNucleo.cultivadas, 0);
  assert.equal(informe.ecologiaNucleo.senderos, 0);
  assert.equal(informe.ecologiaNucleo.pavimentadas, 0);
});

test('V36 resumen: un mundo V23 real guardado por el motor anula el almacén escalar y coincide con el vivo', { timeout: 180_000 }, async t => {
  const mundo = createWorld(7, parseParams({ v23: escalon('duenos') }));
  const motor = crearMotor(mundo, unSoloDueno(7));
  t.after(() => motor.cerrar());
  for (let i = 0; i < 300; i++) motor.paso([]);
  const instantanea = motor.instantanea(true);
  const vivo = instantanea.world;
  const { path, store } = laboratorio(t, 'atlas-v36-resumen-v23-');
  store.guardar(instantanea);
  store.close();
  const informe = resumenMundoMaduro(path);
  afirmarCompatibilidad(informe, vivo, path);
  assert.equal(informe.obras.almacenamientoEscalarDisponible, false);
  assert.equal(informe.obras.conAguaAlmacenada, null);
  assert.equal(informe.obras.aguaAlmacenadaTotal, null);
  assert.equal(informe.obras.conComidaAlmacenada, null);
  assert.equal(informe.obras.comidaAlmacenadaTotal, null);
  assert.deepEqual(informe.tecnica, tecnica(vivo));
  assert.deepEqual(informe.evolucion, evolucion(vivo));
  assert.deepEqual(informe.ecologiaNucleo, ecologiaNucleo(vivo));
  assert.equal(informe.comunidadesDetalle.acuerdosVigentes, comunidadesDetalle(vivo).acuerdosVigentes);
  assert.equal(informe.comunidadesDetalle.acuerdosVigentes, vivo.people.filter(p => p.agreement !== undefined).length);
  assert.equal(informe.tecnica.denominador, 'mortales');
  afirmarFinito(informe);
});

test('V36 resumen: el CLI escribe JSON válido con --base y --salida y sale 0', t => {
  const world = createWorld(51926);
  const { path, directory } = guardar(t, world, 'atlas-v36-resumen-cli-');
  const salida = join(directory, 'informe.json');
  const cli = spawnSync(process.execPath, ['--import', 'tsx', SCRIPT, '--base', path, '--salida', salida], {
    encoding: 'utf8', timeout: 60000, env: { ...process.env, CARTA_DATA_DIR: directory },
  });
  assert.equal(cli.status, 0, cli.stderr);
  const json = JSON.parse(readFileSync(salida, 'utf8')) as Informe;
  assert.equal(json.base, path);
  assert.equal(json.tick, 0);
  assert.ok(json.comunidadesDetalle);
  assert.ok(json.evolucion);
  assert.ok(json.tecnica);
  assert.ok(json.ecologiaNucleo);
  afirmarFinito(json);
});
