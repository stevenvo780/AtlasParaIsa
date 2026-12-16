/**
 * Matemática visual del cliente: cultivos, caminos, vetas, tarjetas de técnica,
 * ajustes gráficos y las vistas de censo, cooperación, linaje, natalidad y salud.
 * Suite unitaria y determinista (propiedades, bordes e invariantes de firma: la
 * caché del terreno se rehornea solo al cruzar un umbral). El lienzo y el
 * almacenamiento se sustituyen en memoria; `globalThis` vuelve a quedar como
 * estaba al terminar cada prueba que lo toca.
 */
import test, { beforeEach, describe } from 'node:test';
import assert from 'node:assert/strict';
import {
  CROP_FOOD,
  CROP_GROWTH_SPROUT,
  CROP_MIN_CULTIVATION,
  CROP_MOIST,
  cropSignature,
  cropStage,
  cropWorkMode,
  drawCropWork,
  paintCropField,
  type CropTile,
  type CropWorkDraw,
  type CropWorkMode,
} from '../src/client/crop-art.js';
import {
  DIRT_TRAFFIC,
  IRON_VEIN,
  LIME_VEIN,
  LOSA,
  PAVED_LEVEL,
  SALT_VEIN,
  VETA_FRACCION_MINIMA,
  hexToRgba,
  losasEmpedrado,
  paintEmpedradoIncipiente,
  paintGeologyVeins,
  paintRoadTile,
  paintVetasComposicion,
  roadKind,
  roadLinks,
  veinsAt,
  vetasDeComposicion,
  type RoadTileLike,
  type VeinKind,
} from '../src/client/road-geology-art.js';
import { hash3, type Rgb } from '../src/client/terrain-field.js';
import { geologyAt } from '../src/shared/chemistry.js';
import {
  etiquetaEnDosLineas,
  notaDiversidadOficios,
  origenReceta,
  carriedWaterCard,
  recipeCard,
  recipeLabel,
  type ConsultaPasos,
} from '../src/client/technology-art.js';
import {
  DPR_OPTIONS,
  GRAPHICS_PRESETS,
  GRAPHICS_STORAGE_KEY,
  MIN_ZOOM_RANGE,
  PRESET_SETTINGS,
  applyPreset,
  loadGraphicsSettings,
  minZoomLabel,
  renderGraphicsSettingsHtml,
  sanitizeGraphicsSettings,
  saveGraphicsSettings,
  type GraphicsPreset,
} from '../src/client/graphics-settings.js';
import {
  MAX_FILAS_LISTA,
  MAX_MIEMBROS_NOMBRADOS,
  ausenteEstado,
  censoDe,
  comunidadesOrdenadas,
  demographicSummary,
  divergenciaCultural,
  ejeDominante,
  ejesCultura,
  miembrosNombrados,
  recuentoPoblacion,
  resumenCultural,
  rotuloRecuento,
  ventanaLista,
  type Censo,
} from '../src/client/censo-view.js';
import { desglose, seccionDesacuerdos, seccionJuntos } from '../src/client/cooperacion-view.js';
import { edadFicha, enDias, genealogiaFicha, generacionMaxima, sinComunidad, vidasQueTerminaron } from '../src/client/linaje-view.js';
import {
  cuerposDeCriar,
  cupoDeNacimientos,
  esMundoV23,
  fertilidadFicha,
  leyPagadaTexto,
  nacimientosPorIntervalo,
  notaAcercamientos,
  seccionNacimientos,
  seccionReservaV23,
} from '../src/client/natalidad-view.js';
import {
  computoUsaPercepcion,
  etiquetaSalud,
  pedirSalud,
  renderPanelSalud,
  textoComputo,
  type SaludVisible,
} from '../src/client/salud-view.js';
import { olvidarVistos, recordarVistos } from '../src/client/vistos.js';
import { number } from '../src/client/ui-catalog.js';
import type { Capability, TechnologyRecipe, TechnologyRecipeSummary, TechnologyView } from '../src/shared/technology.js';
import type { ChronicleEvent, CommunityView, PersonDetail, PersonView, RuntimeStats, Tile, WorldStats, WorldView } from '../src/shared/types.js';
import type { CuerpoVisible } from '../src/shared/vistas-v23.js';
import type { TelemetriaGpuPercepcion } from '../src/world/motor/contratos.js';

/** Generador lineal congruente: mismas semillas, misma secuencia, sin `Math.random`. */
function lcg(semilla: number): () => number {
  let estado = semilla >>> 0;
  return () => {
    estado = (Math.imul(1664525, estado) + 1013904223) >>> 0;
    return estado / 4294967296;
  };
}

interface Trazo { x: number; y: number; w: number; h: number; color: string }

function crearLienzo(): { g: CanvasRenderingContext2D; trazos: Trazo[] } {
  const trazos: Trazo[] = [];
  let fillStyle = '';
  const g = {
    get fillStyle(): string { return fillStyle; },
    set fillStyle(valor: string) { fillStyle = valor; },
    fillRect(x: number, y: number, w: number, h: number): void {
      trazos.push({ x, y, w, h, color: fillStyle });
    },
  };
  return { g: g as unknown as CanvasRenderingContext2D, trazos };
}

/** Firma de los píxeles pintados: misma entrada, misma firma. */
function firmaTrazos(trazos: readonly Trazo[]): string {
  let h = 2166136261;
  for (const trazo of trazos) {
    const s = `${trazo.x},${trazo.y},${trazo.w},${trazo.h},${trazo.color};`;
    for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  }
  return `${trazos.length}:${h >>> 0}`;
}

function cuentaColor(trazos: readonly Trazo[], color: string): number {
  return trazos.filter(trazo => trazo.color === color).length;
}

interface OpsGlobales {
  definir(clave: string, valor: unknown): void;
  getter(clave: string, leer: () => unknown): void;
}

/** Sustituye globales y los deja como estaban, también si `run` lanza. */
function conGlobales(run: (ops: OpsGlobales) => void): void {
  const previos = new Map<string, PropertyDescriptor | undefined>();
  const recordar = (clave: string): void => {
    if (!previos.has(clave)) previos.set(clave, Object.getOwnPropertyDescriptor(globalThis, clave));
  };
  const ops: OpsGlobales = {
    definir: (clave, valor) => {
      recordar(clave);
      Object.defineProperty(globalThis, clave, { configurable: true, writable: true, value: valor });
    },
    getter: (clave, leer) => {
      recordar(clave);
      Object.defineProperty(globalThis, clave, { configurable: true, get: leer });
    },
  };
  try {
    run(ops);
  } finally {
    for (const [clave, desc] of previos) {
      if (desc) Object.defineProperty(globalThis, clave, desc);
      else Reflect.deleteProperty(globalThis, clave);
    }
  }
}

interface Memoria {
  readonly datos: Map<string, string>;
  getItem(clave: string): string | null;
  setItem(clave: string, valor: string): void;
}

function memoria(): Memoria {
  const datos = new Map<string, string>();
  return {
    datos,
    getItem: clave => datos.get(clave) ?? null,
    setItem: (clave, valor) => { datos.set(clave, valor); },
  };
}

function cultivo(extra: Partial<CropTile> = {}): CropTile {
  return { cultivation: 0.4, food: 0, vegetation: 0, moisture: 0.2, growth: 0, ...extra };
}

function tesela(x: number, y: number, extra: Partial<Tile> = {}): Tile {
  return { x, y, terrain: 'soil', moisture: 0.2, vegetation: 0.1, food: 0.1, ...extra };
}

function persona(id: string, extra: Partial<PersonView> = {}): PersonView {
  return {
    id, name: id, role: 'neighbor', x: 1, y: 2, color: '#888888', action: 'rest', reason: 'quieto',
    energy: 0.5, hunger: 0.2, fatigue: 0.1, need: 'Descanso', recentMemory: null, ...extra,
  };
}

function mundo(extra: Partial<WorldView> = {}): WorldView {
  return {
    version: 1, sequence: 1, tick: 100, day: 1, phase: 'day', weather: 'clear',
    width: 16, height: 16, tiles: [], people: [], places: [], events: [], memories: [],
    ...extra,
  };
}

function estadisticas(extra: Partial<WorldStats> = {}): WorldStats {
  return { totals: {}, actions: {}, generations: {}, history: [], ...extra } as WorldStats;
}

function rendimiento(extra: Partial<RuntimeStats> = {}): RuntimeStats {
  return extra as RuntimeStats;
}

function comunidad(name: string, extra: Partial<CommunityView> = {}): CommunityView {
  return {
    id: name, name, x: 0, y: 0, color: '#123456', members: [],
    culture: { sharing: 0.5, stewardship: 0.5, openness: 0.5 },
    formedAt: 0, cooperation: 0, disputes: 0, ...extra,
  };
}

function censo(neighbors: number, identities: number, protectedCount: number, life: Partial<Censo['lifeStage']> = {}): NonNullable<WorldStats['census']> {
  return {
    neighbors, identities, protectedCount,
    lifeStage: { juvenile: 0, adult: 0, senescent: 0, unknown: 0, ...life },
  };
}

function episodio(id: string, extra: Partial<ChronicleEvent> = {}): ChronicleEvent {
  return { id, tick: 1, kind: 'conflict', actors: [], text: 'texto', cause: 'causa', source: 'simulation', ...extra };
}

function capacidades(parcial: Partial<Record<Capability, number>> = {}): Record<Capability, number> {
  return { cutting: 0, storage: 0, insulation: 0, cultivation: 0, binding: 0, abrasion: 0, ...parcial };
}

function resumenReceta(extra: Partial<TechnologyRecipeSummary> = {}): TechnologyRecipeSummary {
  return { id: 'recipe-7', name: 'combine·heat 7', generation: 2, capacities: capacidades(), ...extra };
}

function receta(extra: Partial<TechnologyRecipe> = {}): TechnologyRecipe {
  return {
    id: 'recipe-7', name: 'combine·heat 7', program: { inputs: [], steps: [] }, signature: 'sig',
    parents: [], generation: 2, inventorId: 'inv', tick: 2400, x: 1, y: 2, novelty: 'program',
    capacities: capacidades(), uses: 0, utility: 0, manufactured: 0, ...extra,
  };
}

interface LeyNatal {
  radioPareja: number; radioLugar: number; radioCortejo: number; exigeComunidad: boolean; reserva: number;
  cupo?: number; ventana?: number; continua?: boolean; maxima?: number;
}

function leyNatal(extra: Partial<LeyNatal> = {}): LeyNatal {
  return { radioPareja: 6, radioLugar: 4, radioCortejo: 8, exigeComunidad: false, reserva: 0.5, ...extra };
}

function cuerpoAtomo(reserva: number, embrion = false): CuerpoVisible {
  return {
    masa: 70, masaAdulta: 70, reserva, agua: 1, digestivo: 0, carga: 0, T: 310, principal: 1,
    ...(embrion ? { embrion: { masa: 1, m0: 3, otro: 2 } } : {}),
  };
}

function percepcion(extra: Partial<TelemetriaGpuPercepcion> = {}): TelemetriaGpuPercepcion {
  return {
    habilitada: true, addonCargado: true, dispositivo: 0, estado: 'ok', loteMinimo: 8,
    duenosActivos: 1, aperturas: 2, aceptadas: 4, rechazadas: 1, respaldos: 0, esperas: 0,
    subidaBytes: 10, bajadaBytes: 12, vramBytes: 0, cudaMs: 0, paredMs: 1, esperaMs: 0, ...extra,
  };
}

function saludBase(extra: Partial<SaludVisible> = {}): SaludVisible {
  return { estado: 'ok', tick: 1200, ticksPorSegundo: 9.5, recargas: 0, gpu: [{ dispositivo: 0, estado: 'ok' }], ...extra };
}

function objeto(id: string, water?: unknown): TechnologyView['items'][number] {
  const item = {
    id, ownerId: 'p', x: 0, y: 0, recipeId: null, mass: 1, generation: 1, capacities: capacidades(),
  };
  if (arguments.length > 1) return { ...item, water } as TechnologyView['items'][number];
  return item;
}

describe('cultivos: etapa, firma de caché y labor', () => {
  test('la etapa sigue los umbrales de alimento, crecimiento y labranza', () => {
    assert.equal(cropStage(cultivo({ cultivation: CROP_MIN_CULTIVATION, food: 1, vegetation: 1, growth: 1 })), null);
    assert.equal(cropStage(cultivo({ cultivation: undefined, food: 1, vegetation: 1 })), null);
    assert.equal(cropStage(cultivo({ food: CROP_FOOD.sprout - 1e-4 })), 0);
    assert.equal(cropStage(cultivo({ food: CROP_FOOD.sprout })), 1);
    assert.equal(cropStage(cultivo({ food: CROP_FOOD.leafy - 1e-4 })), 1);
    assert.equal(cropStage(cultivo({ food: CROP_FOOD.leafy })), 2);
    assert.equal(cropStage(cultivo({ food: CROP_FOOD.ripe - 1e-4 })), 2);
    assert.equal(cropStage(cultivo({ food: CROP_FOOD.ripe })), 3);
    assert.equal(cropStage(cultivo({ food: 0, growth: CROP_GROWTH_SPROUT })), 1);
    assert.equal(cropStage(cultivo({ food: 0, growth: undefined, vegetation: CROP_GROWTH_SPROUT })), 1);
    assert.equal(cropStage(cultivo({ food: 0, growth: 0, vegetation: 1 })), 0);
    assert.equal(cropStage(cultivo({ food: 1, growth: 0 })), 3);

    let previa = -1;
    for (let i = 0; i <= 100; i++) {
      const stage = cropStage(cultivo({ food: i / 100 }));
      assert.ok(stage !== null && stage >= previa, `el alimento no retrocede la etapa en i=${i}`);
      previa = stage;
    }
    for (let i = 0; i <= 10; i++) {
      assert.equal(cropStage(cultivo({ cultivation: i / 200, food: 1, vegetation: 1, growth: 1 })), null);
    }
  });

  test('la firma solo cambia al cruzar un umbral visual', () => {
    const legales = new Set([0, 1, 2, 3, 4, 9]);
    const seca = cultivo({ food: 0, moisture: CROP_MOIST });
    const humeda = cultivo({ food: 0, moisture: CROP_MOIST + 1e-6 });
    assert.equal(cropSignature(seca), 1);
    assert.equal(cropSignature(humeda), 9);
    assert.equal(cropSignature(cultivo({ food: CROP_FOOD.ripe, moisture: 0.9 })), cropSignature(cultivo({ food: 1, moisture: 0.1 })));
    assert.notEqual(cropSignature(cultivo({ food: CROP_FOOD.leafy - 1e-4 })), cropSignature(cultivo({ food: CROP_FOOD.leafy })));
    const dentro = cultivo({ food: 0.2, moisture: 0.1 });
    assert.equal(cropSignature(dentro), cropSignature({ ...dentro, food: 0.21, vegetation: 0.9 }));

    const rng = lcg(0xC0A7);
    for (let i = 0; i < 48; i++) {
      const tile = cultivo({
        cultivation: rng(),
        food: rng(),
        vegetation: rng(),
        growth: rng() < 0.3 ? undefined : rng(),
        moisture: rng(),
      });
      const firma = cropSignature(tile);
      assert.ok(legales.has(firma), `firma fuera de rango i=${i}: ${firma}`);
      const stage = cropStage(tile);
      if (stage === null) assert.equal(firma, 0);
      else if (stage === 0) assert.equal(firma, tile.moisture > CROP_MOIST ? 9 : 1);
      else assert.equal(firma, stage + 1);
      assert.equal(cropSignature(tile), firma);
    }
  });

  test('pintar el campo es puro: misma clase visual, mismos píxeles, y la paleta sigue a la etapa', () => {
    const base = { ...cultivo({ food: 0.2, moisture: 0.2 }), x: 3, y: 4 };
    const madura = { ...cultivo({ food: 0.9, moisture: 0.9 }), x: 3, y: 4 };
    const a = crearLienzo();
    const b = crearLienzo();
    paintCropField(a.g, base, 2, 16, false, false);
    paintCropField(b.g, madura, 2, 16, false, false);
    assert.equal(firmaTrazos(a.trazos), firmaTrazos(b.trazos));
    assert.ok(a.trazos.length > 0);

    const otra = crearLienzo();
    paintCropField(otra.g, base, 1, 16, false, false);
    assert.notEqual(firmaTrazos(a.trazos), firmaTrazos(otra.trazos));

    const continua = crearLienzo();
    paintCropField(continua.g, base, 2, 16, true, false);
    assert.notEqual(firmaTrazos(a.trazos), firmaTrazos(continua.trazos));

    const arada = { ...cultivo({ cultivation: 0.4, moisture: 0.2 }), x: 1, y: 1 };
    const seca = crearLienzo();
    paintCropField(seca.g, arada, 0, 16, false, false);
    assert.equal(cuentaColor(seca.trazos, '#7a5434') > 0, true);
    assert.equal(cuentaColor(seca.trazos, 'rgba(190,215,222,.34)'), 0);
    assert.ok(seca.trazos.some(trazo => trazo.color === 'rgba(70,45,28,0.82)'));

    const mojada = { ...arada, moisture: 0.9 };
    const humeda = crearLienzo();
    paintCropField(humeda.g, mojada, 0, 16, false, false);
    assert.ok(cuentaColor(humeda.trazos, 'rgba(190,215,222,.34)') > 0);
    assert.equal(cropSignature(mojada) & 8, 8);
    assert.equal(cropSignature(arada) & 8, 0);

    const brote = crearLienzo();
    paintCropField(brote.g, { ...base, x: 2, y: 2 }, 1, 16, false, false);
    assert.ok(cuentaColor(brote.trazos, '#9be04a') > 0);
    const hoja = crearLienzo();
    paintCropField(hoja.g, { ...base, x: 5, y: 6 }, 2, 16, false, false);
    assert.ok(hoja.trazos.some(trazo => trazo.color === '#3f8a4e' || trazo.color === '#6f8f3a'));
    const espiga = crearLienzo();
    paintCropField(espiga.g, { ...base, x: 7, y: 1 }, 3, 16, false, false);
    assert.ok(cuentaColor(espiga.trazos, '#b8a04a') > 0);
    assert.ok(espiga.trazos.some(trazo => trazo.color === 'rgba(88,58,36,0.65)'));

    const vacio = crearLienzo();
    paintCropField(vacio.g, { ...base, x: 0, y: 0 }, 3, 0, false, false);
    assert.equal(vacio.trazos.length, 0);
  });

  test('la labor sale de la acción y el fotograma fijo no depende del reloj', () => {
    const suelo = cultivo({ food: CROP_FOOD.ripe });
    const casos: { action: string; working: boolean; moving: boolean; ground: CropTile | undefined; espera: CropWorkMode | null }[] = [
      { action: 'farm', working: true, moving: true, ground: suelo, espera: null },
      { action: 'farm', working: true, moving: false, ground: undefined, espera: 'till' },
      { action: 'farm', working: false, moving: false, ground: suelo, espera: null },
      { action: 'forage', working: true, moving: false, ground: suelo, espera: 'harvest' },
      { action: 'eat', working: false, moving: false, ground: suelo, espera: 'eat' },
      { action: 'forage', working: false, moving: false, ground: cultivo({ cultivation: 0 }), espera: null },
      { action: 'eat', working: false, moving: false, ground: undefined, espera: null },
      { action: 'rest', working: true, moving: false, ground: suelo, espera: null },
    ];
    for (const caso of casos) {
      assert.equal(cropWorkMode(caso.action, caso.working, caso.moving, caso.ground), caso.espera, caso.action);
    }

    const dibujar = (parcial: Partial<CropWorkDraw>): Trazo[] => {
      const lienzo = crearLienzo();
      const orden: CropWorkDraw = {
        mode: 'till', ax: 40, baseY: 50, t: 0, seed: 0, animate: false, ring: false, ...parcial,
      };
      drawCropWork(lienzo.g, orden);
      return lienzo.trazos;
    };
    const quietoA = dibujar({ t: 0, seed: 3 });
    const quietoB = dibujar({ t: 9, seed: 90 });
    assert.equal(firmaTrazos(quietoA), firmaTrazos(quietoB));
    assert.ok(cuentaColor(quietoA, '#3e2a1b') > 0);
    assert.equal(cuentaColor(dibujar({ animate: true, t: 0 }), '#3e2a1b'), 0);
    assert.ok(cuentaColor(dibujar({ animate: true, t: 0.3 }), '#3e2a1b') > 0);
    assert.notEqual(firmaTrazos(dibujar({ animate: true, t: 0 })), firmaTrazos(dibujar({ animate: true, t: 0.3 })));

    const anillo = 'rgba(217,146,46,.9)';
    const tinta = 'rgba(46,42,34,.28)';
    const medio = dibujar({ ring: true, workProgress: 0.5 });
    assert.equal(cuentaColor(medio, anillo), 12);
    assert.equal(cuentaColor(medio, tinta), 12);
    assert.equal(cuentaColor(dibujar({ ring: true, workProgress: 1 }), anillo), 24);
    assert.equal(cuentaColor(dibujar({ ring: true, workProgress: 0 }), anillo), 0);
    assert.equal(cuentaColor(dibujar({ ring: true, workProgress: Number.NaN }), anillo), 0);
    assert.equal(cuentaColor(dibujar({ ring: false, workProgress: 1 }), anillo), 0);
    assert.equal(cuentaColor(dibujar({ mode: 'harvest', ring: true, workProgress: 1 }), anillo), 0);
    assert.equal(cuentaColor(dibujar({ mode: 'eat', ring: true, workProgress: 1 }), anillo), 0);
    const comerA = dibujar({ mode: 'eat', animate: false, t: 0 });
    const comerB = dibujar({ mode: 'eat', animate: false, t: 4 });
    assert.equal(firmaTrazos(comerA), firmaTrazos(comerB));
    assert.notEqual(firmaTrazos(dibujar({ mode: 'eat', animate: true, t: 0.1 })), firmaTrazos(dibujar({ mode: 'eat', animate: true, t: 0.7 })));
    assert.ok(dibujar({ mode: 'harvest' }).length > 0);
  });
});

describe('caminos, losas y vetas', () => {
  test('el empedrado manda sobre la senda y el agua nunca es camino', () => {
    assert.equal(roadKind(null), null);
    assert.equal(roadKind(undefined), null);
    assert.equal(roadKind({ terrain: 'water', traffic: 1, paved: 1 }), null);
    assert.equal(roadKind({ terrain: 'soil', traffic: DIRT_TRAFFIC, paved: PAVED_LEVEL }), 'paved');
    assert.equal(roadKind({ terrain: 'soil', traffic: 1, paved: PAVED_LEVEL - 0.001 }), 'dirt');
    assert.equal(roadKind({ terrain: 'meadow', traffic: DIRT_TRAFFIC - 0.001, paved: 0 }), null);
    assert.equal(roadKind({ terrain: 'shelter', traffic: DIRT_TRAFFIC }), 'dirt');
    assert.equal(roadKind({ terrain: 'soil', traffic: Number.POSITIVE_INFINITY, paved: Number.NaN }), null);
    assert.equal(roadKind({ terrain: 'soil' }), null);

    const muestras: (RoadTileLike | null)[] = [
      null,
      { terrain: 'water', traffic: 1, paved: 1 },
      { terrain: 'soil', traffic: 0.2 },
      { terrain: 'soil', paved: PAVED_LEVEL },
      { terrain: 'meadow', traffic: 0.9, paved: 0.1 },
    ];
    for (const n of muestras) for (const e of muestras) for (const s of muestras) for (const w of muestras) {
      const links = roadLinks({ n, e, s, w });
      assert.equal(links.n, roadKind(n) !== null);
      assert.equal(links.e, roadKind(e) !== null);
      assert.equal(links.s, roadKind(s) !== null);
      assert.equal(links.w, roadKind(w) !== null);
    }
  });

  test('las losas crecen con el empedrado medido y se detienen al volverse calzada', () => {
    assert.equal(losasEmpedrado(null), 0);
    assert.equal(losasEmpedrado({ terrain: 'water', paved: 0.2 }), 0);
    assert.equal(losasEmpedrado({ terrain: 'soil', paved: 0 }), 0);
    assert.equal(losasEmpedrado({ terrain: 'soil', paved: PAVED_LEVEL }), 0);
    assert.equal(losasEmpedrado({ terrain: 'soil', paved: Number.NaN }), 0);
    let previa = 0;
    for (let i = 1; i < 50; i++) {
      const n = losasEmpedrado({ terrain: 'soil', paved: i / 100 });
      assert.ok(n >= 1 && n <= 4 && n >= previa, `losas en ${i / 100}`);
      previa = n;
    }
    assert.equal(previa, 4);

    const tile = tesela(2, 3, { paved: 0.3 });
    const losas = losasEmpedrado(tile);
    const lienzo = crearLienzo();
    assert.equal(paintEmpedradoIncipiente(lienzo.g, tile), losas);
    assert.equal(cuentaColor(lienzo.trazos, LOSA), losas);
    assert.equal(cuentaColor(lienzo.trazos, '#d2cbb8'), losas);
    assert.equal(cuentaColor(lienzo.trazos, 'rgba(70,62,48,.55)'), losas);
    assert.equal(lienzo.trazos.length, losas * 3);
    const otra = crearLienzo();
    paintEmpedradoIncipiente(otra.g, tile);
    assert.equal(firmaTrazos(lienzo.trazos), firmaTrazos(otra.trazos));
    const nada = crearLienzo();
    assert.equal(paintEmpedradoIncipiente(nada.g, tesela(0, 0, { paved: 0 })), 0);
    assert.equal(nada.trazos.length, 0);
  });

  test('la senda y la calzada son puras, autoconectadas y usan su paleta', () => {
    const senda = tesela(4, 5, { traffic: DIRT_TRAFFIC });
    const a = crearLienzo();
    const b = crearLienzo();
    assert.equal(paintRoadTile(a.g, senda, {}), 'dirt');
    assert.equal(paintRoadTile(b.g, senda, {}), 'dirt');
    assert.equal(firmaTrazos(a.trazos), firmaTrazos(b.trazos));
    assert.ok(a.trazos.some(trazo => trazo.color === 'rgba(179,148,103,0.28)'));

    const gastada = crearLienzo();
    paintRoadTile(gastada.g, tesela(4, 5, { traffic: 1 }), {});
    assert.ok(gastada.trazos.some(trazo => trazo.color === 'rgba(201,174,130,0.50)'));

    const unida = crearLienzo();
    paintRoadTile(unida.g, senda, { n: { terrain: 'soil', traffic: 1 } });
    assert.notEqual(firmaTrazos(a.trazos), firmaTrazos(unida.trazos));

    const calzada = tesela(1, 1, { traffic: 1, paved: PAVED_LEVEL });
    const piedra = crearLienzo();
    assert.equal(paintRoadTile(piedra.g, calzada, {}), 'paved');
    assert.ok(piedra.trazos.some(trazo => trazo.color === '#b9b2a0' || trazo.color === '#a89f8b' || trazo.color === '#cfc8b5' || trazo.color === '#625c4e'));
    assert.equal(piedra.trazos.some(trazo => trazo.color.startsWith('rgba(179,148,103')), false);

    const agua = crearLienzo();
    assert.equal(paintRoadTile(agua.g, tesela(0, 0, { terrain: 'water', traffic: 1, paved: 1 }), {}), null);
    assert.equal(agua.trazos.length, 0);

    const conMusgo = coordDonde(true);
    const sinMusgo = coordDonde(false);
    const musgo = crearLienzo();
    paintRoadTile(musgo.g, tesela(conMusgo.x, conMusgo.y, { paved: 1 }), {});
    assert.ok(cuentaColor(musgo.trazos, '#7d8a5a') > 0);
    const limpio = crearLienzo();
    paintRoadTile(limpio.g, tesela(sinMusgo.x, sinMusgo.y, { paved: 1 }), {});
    assert.equal(cuentaColor(limpio.trazos, '#7d8a5a'), 0);

    assert.equal(hexToRgba('#aabbcc', 0.5), 'rgba(170,187,204,0.5)');
    assert.equal(hexToRgba('#AABBCC', '.5'), 'rgba(170,187,204,.5)');
    assert.equal(hexToRgba('azul', 1), 'azul');
    assert.equal(hexToRgba('#abc', 1), '#abc');
    assert.equal(hexToRgba('#aabbccdd', 1), '#aabbccdd');
  });

  test('las vetas latentes coinciden con geologyAt y no se mezclan con la composición servida', () => {
    const semilla = 20261216;
    const halladas = casillasDeVeta(semilla);
    const paleta: Record<VeinKind, string> = {
      Fe: 'rgba(156,78,46,.72)',
      Ca: 'rgba(228,223,208,.7)',
      S: '#fff8dc',
    };
    for (const kind of ['Fe', 'Ca', 'S'] as const) {
      const tile = halladas[kind];
      const geo = geologyAt(semilla, tile.x, tile.y, tile.biome, tile.feature);
      const venas = veinsAt(tile, semilla);
      const umbral = kind === 'Fe' ? IRON_VEIN : kind === 'Ca' ? LIME_VEIN : SALT_VEIN;
      assert.ok(geo[kind] >= umbral);
      assert.equal(venas.find(v => v.kind === kind)?.amount, geo[kind]);
      const lienzo = crearLienzo();
      const otra = crearLienzo();
      assert.deepEqual(paintGeologyVeins(lienzo.g, tile, semilla), venas.map(v => v.kind));
      paintGeologyVeins(otra.g, tile, semilla);
      assert.equal(firmaTrazos(lienzo.trazos), firmaTrazos(otra.trazos));
      assert.ok(cuentaColor(lienzo.trazos, paleta[kind]) > 0);
    }

    const desierto = tesela(0, 0, { biome: 'desert', mat: [[1, 0.8], [2, 0.2]] });
    assert.deepEqual(veinsAt(desierto, semilla), []);
    assert.deepEqual(paintGeologyVeins(crearLienzo().g, desierto, semilla), []);
    assert.deepEqual(veinsAt(tesela(1, 1, { terrain: 'water', biome: 'desert' }), semilla), []);
    assert.deepEqual(veinsAt(tesela(1, 1, { terrain: 'shelter', biome: 'mountain', feature: 'rock' }), semilla), []);
    assert.deepEqual(veinsAt(tesela(1, 1, { biome: 'desert' }), undefined), []);
    assert.deepEqual(veinsAt(tesela(1, 1, { biome: 'desert' }), Number.NaN), []);

    assert.deepEqual(vetasDeComposicion(desierto), [{ indice: 1, id: 2, trazos: 1 + Math.round((0.2 - VETA_FRACCION_MINIMA) * 12) }]);
    assert.deepEqual(vetasDeComposicion(tesela(0, 0, { terrain: 'water', mat: [[1, 0.5], [2, 0.5]] })), []);
    assert.deepEqual(vetasDeComposicion(tesela(0, 0, { terrain: 'shelter', mat: [[1, 0.2], [2, 0.8]] })), []);
    assert.deepEqual(vetasDeComposicion(tesela(0, 0)), []);
    const justo = tesela(3, 3, { mat: [[9, 0.5], [4, VETA_FRACCION_MINIMA], [5, VETA_FRACCION_MINIMA - 1e-9], [6, Number.NaN]] });
    assert.deepEqual(vetasDeComposicion(justo).map(v => v.id), [4]);
    assert.equal(vetasDeComposicion(justo)[0]!.trazos, 1);
    const rica = tesela(3, 4, { mat: [[1, 0], [8, 1]] });
    assert.equal(vetasDeComposicion(rica)[0]!.trazos, 1 + Math.round((1 - VETA_FRACCION_MINIMA) * 12));

    const colorDe = (id: number): Rgb | undefined => id === 2 ? [12, 34, 56] : undefined;
    const pintada = crearLienzo();
    const repetida = crearLienzo();
    assert.deepEqual(paintVetasComposicion(pintada.g, desierto, colorDe), [2]);
    paintVetasComposicion(repetida.g, desierto, colorDe);
    assert.equal(firmaTrazos(pintada.trazos), firmaTrazos(repetida.trazos));
    assert.ok(cuentaColor(pintada.trazos, 'rgba(12,34,56,.42)') > 0);
    assert.deepEqual(paintVetasComposicion(crearLienzo().g, desierto, () => undefined), []);
  });
});

function coordDonde(musgo: boolean): { x: number; y: number } {
  for (let y = 0; y < 40; y++) for (let x = 0; x < 40; x++) {
    if ((hash3(x, y, 77) % 4 === 0) === musgo) return { x, y };
  }
  assert.fail('sin casilla de musgo');
}

function casillasDeVeta(seed: number): Record<VeinKind, Tile> {
  const halladas = new Map<VeinKind, Tile>();
  const biomas: Tile['biome'][] = ['mountain', 'desert', 'wetland', 'forest', 'grassland'];
  const rasgos: Tile['feature'][] = ['rock', 'clay', 'spring', 'none'];
  for (const biome of biomas) for (const feature of rasgos) {
    for (let y = 0; y < 16; y++) for (let x = 0; x < 16; x++) {
      const tile = tesela(x, y, { biome, feature });
      for (const vena of veinsAt(tile, seed)) if (!halladas.has(vena.kind)) halladas.set(vena.kind, tile);
      if (halladas.size === 3) return { Fe: halladas.get('Fe')!, Ca: halladas.get('Ca')!, S: halladas.get('S')! };
    }
  }
  assert.fail(`vetas halladas: ${[...halladas.keys()].join(',')}`);
}

describe('tarjetas de técnica', () => {
  beforeEach(() => { olvidarVistos(); });

  test('el agua transportada solo acepta la proyección versión 1', () => {
    assert.match(carriedWaterCard(objeto('a')), /Contenido de agua no recibido/);
    assert.match(carriedWaterCard(objeto('a', null)), /Datos de agua no disponibles/);
    assert.match(carriedWaterCard(objeto('a', [])), /Datos de agua no disponibles/);
    assert.match(carriedWaterCard(objeto('a', { version: 2, quanta: 0, capacityQuanta: 1, leakageNumerator: 0 })), /no disponibles/);
    assert.match(carriedWaterCard(objeto('a', { version: 1, quanta: 1, capacityQuanta: 0, leakageNumerator: 0 })), /no disponibles/);
    assert.match(carriedWaterCard(objeto('a', { version: 1, quanta: 1.5, capacityQuanta: 2, leakageNumerator: 0 })), /no disponibles/);
    assert.match(carriedWaterCard(objeto('a', { version: 1, quanta: Number.MAX_SAFE_INTEGER + 1, capacityQuanta: Number.MAX_SAFE_INTEGER + 1, leakageNumerator: 0 })), /no disponibles/);
    assert.match(carriedWaterCard(objeto('a', { version: 1, quanta: 0, capacityQuanta: 1, leakageNumerator: -1 })), /no disponibles/);
    assert.match(carriedWaterCard(objeto('a', { version: 1, quanta: 0, capacityQuanta: 1, leakageNumerator: 0, quantaPerUnit: 49999 })), /no disponibles/);
    assert.match(carriedWaterCard(objeto('a', { version: 1, quanta: 0, capacityQuanta: 1, leakageNumerator: 0, leakageDenominator: 9 })), /no disponibles/);

    const incapaz = carriedWaterCard(objeto('vaso', { version: 1, quanta: 0, capacityQuanta: 0, leakageNumerator: 0 }));
    assert.match(incapaz, /data-water-state="incapable"/);
    assert.match(incapaz, /no retiene agua/);

    const vacio = carriedWaterCard(objeto('x<y', { version: 1, quanta: 0, capacityQuanta: 50000, leakageNumerator: 0 }));
    assert.match(vacio, /data-water-item="x&lt;y"/);
    assert.match(vacio, /data-water-state="empty"/);
    assert.match(vacio, /data-cero-legitimo="true"/);
    assert.ok(vacio.includes(`${number(0, 5)} u. de agua`));
    assert.ok(vacio.includes(`${number(1, 5)} u. de agua`));

    const parcial = carriedWaterCard(objeto('c', { version: 1, quanta: 75000, capacityQuanta: 100000, leakageNumerator: 2500 }));
    assert.match(parcial, /data-water-state="partial"/);
    assert.equal(parcial.includes('data-cero-legitimo'), false);
    assert.ok(parcial.includes(`${number(1.5, 5)} u. de agua`));
    assert.ok(parcial.includes(`${number(2, 5)} u. de agua`));
    assert.ok(parcial.includes(`${number(0.25, 4)} % por paso`));

    const lleno = carriedWaterCard(objeto('d', { version: 1, quanta: 10, capacityQuanta: 10, leakageNumerator: 1000000 }));
    assert.match(lleno, /data-water-state="full"/);
    assert.ok(lleno.includes(`${number(100, 4)} % por paso`));
    assert.match(carriedWaterCard(objeto('e', { version: 1, quanta: Number.MAX_SAFE_INTEGER, capacityQuanta: Number.MAX_SAFE_INTEGER, leakageNumerator: 0 })), /data-water-state="full"/);
  });

  test('el rótulo traduce operaciones y la etiqueta cabe en dos líneas', () => {
    assert.equal(recipeLabel(resumenReceta()), 'Unir · Calentar 7');
    assert.equal(recipeLabel(resumenReceta({ id: 'recipe-12', name: 'form·abrade·weave 12' })), 'Dar forma · Desgastar · Entrelazar 12');
    assert.equal(recipeLabel(resumenReceta({ id: 'recipe-3', name: 'melt·heat 3' })), 'melt · Calentar 3');
    assert.equal(recipeLabel(resumenReceta({ id: 'recipe-4', name: 'Combine·heat 4' })), 'Combine·heat 4');
    assert.equal(recipeLabel(resumenReceta({ id: 'recipe-4', name: 'combine·heat 4 extra' })), 'combine·heat 4 extra');
    assert.equal(recipeLabel(resumenReceta({ id: 'recipe-9', name: 'heat· 9' })), 'Calentar ·  9');

    assert.deepEqual(etiquetaEnDosLineas('Unir · Separar · Calentar 42'), ['Unir · Separar', 'Calentar 42']);
    assert.deepEqual(etiquetaEnDosLineas('AAAA · BBBB · CCCC · DDDD · EEEE 99', 12), ['AAAA · BBBB', 'CCCC … 99']);
    assert.deepEqual(etiquetaEnDosLineas('uno dos tres cuatro cinco', 10), ['uno dos', 'tres …']);
    assert.deepEqual(etiquetaEnDosLineas('alfa beta gamma delta epsilon', 12), ['alfa beta', 'gamma …']);
    assert.deepEqual(etiquetaEnDosLineas('abcdefghij', 4), ['abcdefghij']);
    assert.deepEqual(etiquetaEnDosLineas(''), ['']);

    const muestras = ['', 'Cortar', 'Unir · Separar', 'uno dos tres cuatro cinco seis', 'AAAA · BBBB · CCCC · DDDD 15'];
    for (const texto of muestras) for (const max of [0, 1, 8, 24, 80]) {
      const lineas = etiquetaEnDosLineas(texto, max);
      assert.ok(lineas.length === 1 || lineas.length === 2, texto);
      const sep = texto.includes(' · ') ? ' · ' : ' ';
      if (texto.length <= max && texto.split(sep).join(sep) === texto) assert.deepEqual(lineas, [texto]);
    }
  });

  test('la tarjeta pide los pasos, pinta el programa recibido y no inventa al autor', () => {
    const resumen = resumenReceta({ name: 'a<b>&"c\'', capacities: capacidades({ cutting: 1.4, insulation: 0.5, cultivation: 0.1, storage: -0.2 }) });
    const pedida = recipeCard(resumen);
    assert.match(pedida, /data-recipe="recipe-7"/);
    assert.ok(pedida.includes('a&lt;b&gt;&amp;&quot;c&#39;'));
    assert.match(pedida, /value="1"/);
    assert.equal(pedida.indexOf('Cortar') < pedida.indexOf('Aislar') && pedida.indexOf('Aislar') < pedida.indexOf('Cultivar'), true);
    assert.equal(pedida.includes('Contener'), false);

    const textos: Record<Exclude<ConsultaPasos, 'disponible'>, string> = {
      pendiente: 'Pidiendo los pasos al servidor…',
      historia: 'Este fotograma histórico no trae los pasos del procedimiento.',
      'no-disponible': 'Pasos no disponibles: el servidor no los tiene ahora.',
    };
    for (const consulta of ['pendiente', 'historia', 'no-disponible'] as const) {
      const html = recipeCard(resumen, undefined, consulta);
      assert.match(html, new RegExp(`data-pasos-estado="${consulta}"`));
      assert.ok(html.includes(textos[consulta]));
      assert.equal(html.includes('Pedir los pasos'), false);
    }

    const detalle = receta({
      parents: ['recipe-3', 'recipe-9'],
      capacities: capacidades({ cutting: 0.2 }),
      program: {
        inputs: [
          { source: 'raw', material: 'wood', mass: 2500 },
          { source: 'residue', mass: 1000 },
          { source: 'product', material: 'stone', mass: 500 },
        ],
        steps: [
          { op: 'heat', intensity: 2, shape: 'edge', requiredCatalyst: 'cutting' },
          { op: 'cool', intensity: 1, catalyst: 'binding' },
          { op: '<script>' as 'heat', intensity: 0, shape: 'blob' as 'edge' },
        ],
      },
    });
    const tech = { recipes: [resumenReceta({ id: 'recipe-3', name: 'Hoz de Duna', generation: 1 })] } as TechnologyView;
    const html = recipeCard(detalle, tech);
    assert.ok(html.includes(`${number(2.5, 2)} u. de madera`));
    assert.ok(html.includes(`${number(1, 2)} u. de residuo`));
    assert.ok(html.includes(`${number(0.5, 2)} u. de piedra`));
    assert.ok(html.includes('Calentar · filo'));
    assert.ok(html.includes(`Intensidad ${number(2, 0)}/4`));
    assert.ok(html.includes('requiere Cortar'));
    assert.ok(html.includes('ayuda: Unir'));
    assert.ok(html.includes('&lt;script&gt;'));
    assert.ok(html.includes('blob'));
    assert.ok(html.includes('Procede de Hoz de Duna, procedimiento 9.'));
    assert.ok(html.includes('Inventada por un habitante que este navegador no ha visto el día 2.'));
    assert.ok(recipeCard(receta({ parents: [] })).includes('Primer procedimiento de esta línea.'));

    assert.equal(origenReceta({}), '');
    assert.equal(origenReceta({ inventorId: 3 as unknown as string }), '');
    assert.equal(origenReceta({ inventorId: 'inv', tick: Number.NaN }), 'Inventada por un habitante que este navegador no ha visto.');
    assert.equal(origenReceta({ inventorId: 'inv', tick: Number.POSITIVE_INFINITY }), 'Inventada por un habitante que este navegador no ha visto.');
    try {
      recordarVistos({ tick: 10, people: [persona('inv', { name: 'Duna' })] });
      assert.equal(origenReceta({ inventorId: 'inv', tick: 0 }), `Inventada por Duna el día ${number(1, 0)}.`);
      assert.equal(origenReceta({ inventorId: 'inv', tick: 2400 }), `Inventada por Duna el día ${number(2, 0)}.`);
    } finally {
      olvidarVistos();
    }
  });

  test('la nota de oficios solo afirma la habituación cuando la ley está encendida', () => {
    const base = 'Reparto de los oficios dominantes (100 % = por igual entre los 18 posibles)';
    const hab = ' · Con habituación: lo que alguien ya practicó mucho le atrae menos, y más cuanto más curioso es';
    assert.equal(notaDiversidadOficios(undefined, undefined), base);
    assert.equal(notaDiversidadOficios(undefined, { habituacion: 0 }), base);
    assert.equal(notaDiversidadOficios(undefined, { habituacion: Number.NaN }), base);
    assert.equal(notaDiversidadOficios(undefined, {} as RuntimeStats['conducta']), base);
    assert.equal(
      notaDiversidadOficios({ statsTick: 2400 } as WorldStats, { habituacion: 0.4 }),
      `${base}${hab} · medido en el paso ${number(2400, 0)}`,
    );
  });
});

describe('ajustes gráficos', () => {
  test('sanear es idempotente, recorta rangos y no muta los perfiles', () => {
    const foto = JSON.stringify(PRESET_SETTINGS);
    for (const id of GRAPHICS_PRESETS) {
      const sane = sanitizeGraphicsSettings(PRESET_SETTINGS[id]);
      assert.deepEqual(sane, PRESET_SETTINGS[id]);
      assert.notEqual(sane, PRESET_SETTINGS[id]);
      sane.minZoom = MIN_ZOOM_RANGE.min;
      assert.equal(PRESET_SETTINGS[id].minZoom === MIN_ZOOM_RANGE.min, id === 'ultra');
    }
    assert.deepEqual(sanitizeGraphicsSettings(undefined), PRESET_SETTINGS.equilibrado);
    assert.deepEqual(sanitizeGraphicsSettings('ultra'), PRESET_SETTINGS.equilibrado);
    assert.deepEqual(sanitizeGraphicsSettings([]), PRESET_SETTINGS.equilibrado);
    assert.equal(sanitizeGraphicsSettings({ minZoom: 7.5 }).minZoom, 8);
    assert.equal(sanitizeGraphicsSettings({ minZoom: 3.6 }).minZoom, MIN_ZOOM_RANGE.min);
    assert.equal(sanitizeGraphicsSettings({ minZoom: 20 }).minZoom, MIN_ZOOM_RANGE.max);
    assert.equal(sanitizeGraphicsSettings({ minZoom: Number.NaN }).minZoom, PRESET_SETTINGS.equilibrado.minZoom);
    assert.equal(sanitizeGraphicsSettings({ maxDpr: 1.2 }).maxDpr, 1);
    assert.equal(sanitizeGraphicsSettings({ maxDpr: 1.25 }).maxDpr, 1);
    assert.equal(sanitizeGraphicsSettings({ maxDpr: 1.26 }).maxDpr, 1.5);
    assert.equal(sanitizeGraphicsSettings({ maxDpr: 1.75 }).maxDpr, 1.5);
    assert.equal(sanitizeGraphicsSettings({ maxDpr: 1.76 }).maxDpr, 2);
    assert.equal(sanitizeGraphicsSettings({ soundVolume: 0.4567 }).soundVolume, 0.46);
    assert.equal(sanitizeGraphicsSettings({ soundVolume: 0.004 }).soundVolume, 0);
    assert.equal(sanitizeGraphicsSettings({ soundVolume: -1 }).soundVolume, 0);
    assert.equal(sanitizeGraphicsSettings({ soundVolume: 2 }).soundVolume, 1);
    assert.equal(sanitizeGraphicsSettings({ soundVolume: Number.POSITIVE_INFINITY }).soundVolume, PRESET_SETTINGS.equilibrado.soundVolume);
    const flags = sanitizeGraphicsSettings({ preset: 'ligero', shadows: true, waterRipples: 'si', cutaways: false });
    assert.equal(flags.preset, 'ligero');
    assert.equal(flags.shadows, true);
    assert.equal(flags.waterRipples, false);
    assert.equal(flags.cutaways, false);
    assert.equal(flags.soundVolume, PRESET_SETTINGS.ligero.soundVolume);

    const rng = lcg(99);
    const presets = ['ultra', 'ligero', 'equilibrado', 'otro', 1] as const;
    for (let i = 0; i < 40; i++) {
      const crudo: unknown = rng() < 0.15 ? null : rng() < 0.25 ? rng() : {
        preset: presets[Math.floor(rng() * presets.length)],
        minZoom: rng() * 40 - 10,
        maxDpr: rng() * 3,
        shadows: rng() < 0.5 ? true : 'si',
        atmosphere: rng() < 0.5,
        soundVolume: rng() * 2 - 0.5,
      };
      const sane = sanitizeGraphicsSettings(crudo);
      assert.deepEqual(sanitizeGraphicsSettings(sane), sane, `i=${i}`);
      assert.ok(GRAPHICS_PRESETS.includes(sane.preset));
      assert.ok(sane.minZoom >= MIN_ZOOM_RANGE.min && sane.minZoom <= MIN_ZOOM_RANGE.max && Number.isInteger(sane.minZoom));
      assert.ok((DPR_OPTIONS as readonly number[]).includes(sane.maxDpr));
      assert.ok(sane.soundVolume >= 0 && sane.soundVolume <= 1);
      assert.equal(Math.round(sane.soundVolume * 100) / 100, sane.soundVolume);
    }
    assert.equal(JSON.stringify(PRESET_SETTINGS), foto);
  });

  test('aplicar un perfil sustituye los controles y conserva el volumen', () => {
    const actual = sanitizeGraphicsSettings({ preset: 'ligero', soundVolume: 0.25, minZoom: 4, shadows: false });
    const ultra = applyPreset('ultra', actual);
    assert.equal(ultra.preset, 'ultra');
    assert.equal(ultra.minZoom, PRESET_SETTINGS.ultra.minZoom);
    assert.equal(ultra.shadows, true);
    assert.equal(ultra.soundVolume, 0.25);
    assert.equal(PRESET_SETTINGS.ultra.soundVolume, 0.6);
    ultra.soundVolume = 0;
    assert.equal(PRESET_SETTINGS.ultra.soundVolume, 0.6);
    const caida = applyPreset('no-existe' as GraphicsPreset, actual);
    assert.equal(caida.preset, 'equilibrado');
    assert.equal(caida.soundVolume, 0.25);
  });

  test('el rótulo de alejamiento y el HTML salen de los valores saneados', () => {
    assert.equal(minZoomLabel(4), 'Muy lejos');
    assert.equal(minZoomLabel(6), 'Muy lejos');
    assert.equal(minZoomLabel(6.4), 'Muy lejos');
    assert.equal(minZoomLabel(7), 'Lejos');
    assert.equal(minZoomLabel(10.4), 'Lejos');
    assert.equal(minZoomLabel(10.6), 'Medio');
    assert.equal(minZoomLabel(13), 'Medio');
    assert.equal(minZoomLabel(14), 'Cerca');
    assert.equal(minZoomLabel(16), 'Cerca');
    assert.equal(minZoomLabel(Number.NaN), 'Lejos');
    assert.equal(minZoomLabel(Number.POSITIVE_INFINITY), 'Lejos');
    assert.equal(minZoomLabel(1), 'Muy lejos');
    assert.equal(minZoomLabel(40), 'Cerca');

    const ligero = renderGraphicsSettingsHtml(PRESET_SETTINGS.ligero);
    assert.equal((ligero.match(/aria-pressed="true"/g) ?? []).length, 1);
    assert.match(ligero, /data-preset="ligero" aria-pressed="true"/);
    assert.match(ligero, /data-setting="shadows">/);
    assert.match(ligero, /data-setting="waterRipples">/);
    assert.match(ligero, /value="0" selected/);
    assert.ok(ligero.includes(`value="${PRESET_SETTINGS.ligero.minZoom}"`));
    assert.ok(ligero.includes('Medio'));
    assert.ok(ligero.includes(`${Math.round(PRESET_SETTINGS.ligero.soundVolume * 100)} %`));

    const ultra = renderGraphicsSettingsHtml(PRESET_SETTINGS.ultra);
    assert.match(ultra, /data-setting="shadows" checked>/);
    assert.match(ultra, /data-setting="chemicalGlint" checked>/);
    assert.match(ultra, /value="2" selected/);
    assert.ok(ultra.includes('Muy lejos'));

    const personal = applyPreset('ultra', sanitizeGraphicsSettings({ soundVolume: 0.15 }));
    const html = renderGraphicsSettingsHtml({ ...personal, preset: 'no' as GraphicsPreset });
    assert.match(html, /data-preset="equilibrado" aria-pressed="true"/);
    const propio = renderGraphicsSettingsHtml(personal);
    assert.match(propio, /data-preset="ultra" aria-pressed="true"/);
    assert.ok(propio.includes('value="0.15"'));
    assert.ok(propio.includes('15 %'));
    assert.equal(propio.includes('<script'), false);
  });

  test('cargar y guardar usan la clave fija y toleran un almacenamiento roto', () => {
    const mem = memoria();
    const sane = sanitizeGraphicsSettings({ preset: 'ultra', minZoom: 5.6, maxDpr: 2, soundVolume: 0.333, shadows: false });
    assert.equal(saveGraphicsSettings(mem, { ...sane, minZoom: 5.6 }), true);
    assert.deepEqual(JSON.parse(mem.datos.get(GRAPHICS_STORAGE_KEY) ?? ''), sane);
    assert.deepEqual(loadGraphicsSettings(mem), sane);
    const otra = loadGraphicsSettings(mem);
    otra.minZoom = 4;
    assert.equal(loadGraphicsSettings(mem).minZoom, sane.minZoom);
    assert.deepEqual([...mem.datos.keys()], [GRAPHICS_STORAGE_KEY]);

    assert.equal(saveGraphicsSettings(undefined, PRESET_SETTINGS.ultra), false);
    const rota = {
      getItem: (): string => { throw new Error('lectura bloqueada'); },
      setItem: (): void => { throw new Error('escritura bloqueada'); },
    };
    const caida = loadGraphicsSettings(rota);
    assert.deepEqual(caida, PRESET_SETTINGS.equilibrado);
    assert.notEqual(caida, PRESET_SETTINGS.equilibrado);
    assert.equal(saveGraphicsSettings(rota, PRESET_SETTINGS.ligero), false);
    mem.datos.set(GRAPHICS_STORAGE_KEY, '{');
    assert.deepEqual(loadGraphicsSettings(mem), PRESET_SETTINGS.equilibrado);
    mem.datos.set(GRAPHICS_STORAGE_KEY, 'null');
    assert.deepEqual(loadGraphicsSettings(mem), PRESET_SETTINGS.equilibrado);
    mem.datos.set(GRAPHICS_STORAGE_KEY, '5');
    assert.deepEqual(loadGraphicsSettings(mem), PRESET_SETTINGS.equilibrado);

    conGlobales(ops => {
      ops.definir('cartaPruebaGlobal', 1);
      const local = memoria();
      ops.definir('localStorage', local);
      assert.equal((globalThis as { cartaPruebaGlobal?: number }).cartaPruebaGlobal, 1);
      assert.deepEqual(loadGraphicsSettings(), PRESET_SETTINGS.equilibrado);
      local.setItem(GRAPHICS_STORAGE_KEY, JSON.stringify({ preset: 'ultra', minZoom: 5, soundVolume: 0.2 }));
      const leido = loadGraphicsSettings();
      assert.equal(leido.preset, 'ultra');
      assert.equal(leido.minZoom, 5);
      assert.equal(leido.soundVolume, 0.2);
      assert.equal(leido.shadows, PRESET_SETTINGS.ultra.shadows);
      assert.equal(saveGraphicsSettings(undefined, PRESET_SETTINGS.ligero), false);
      assert.equal(local.datos.size, 1);
    });
    assert.equal((globalThis as { cartaPruebaGlobal?: number }).cartaPruebaGlobal, undefined);

    conGlobales(ops => {
      ops.getter('localStorage', () => { throw new Error('almacen bloqueado'); });
      assert.deepEqual(loadGraphicsSettings(), PRESET_SETTINGS.equilibrado);
    });
  });
});

describe('censo y cultura', () => {
  test('el censo incompleto no se cuenta como cero y el rótulo separa vista y mundo', () => {
    assert.equal(censoDe(mundo()), null);
    assert.equal(censoDe(mundo({ stats: estadisticas() })), null);
    assert.equal(censoDe(mundo({ stats: estadisticas({ census: { ...censo(1, 0, 0), neighbors: 1.5 } }) })), null);
    assert.equal(censoDe(mundo({ stats: estadisticas({ census: { ...censo(1, 0, 0), neighbors: -1 } }) })), null);
    assert.equal(censoDe(mundo({ stats: estadisticas({ census: { neighbors: 1, identities: 0, protectedCount: 0 } as WorldStats['census'] }) })), null);
    assert.equal(censoDe(mundo({ stats: estadisticas({ census: censo(Number.MAX_SAFE_INTEGER + 1, 0, 0) }) })), null);

    const bueno = censo(3, 2, 2, { juvenile: 1, adult: 2 });
    const vista = mundo({ stats: estadisticas({ census: bueno }), people: [persona('a'), persona('b')] });
    assert.deepEqual(censoDe(vista), {
      total: 5, neighbors: 3, identities: 2, protectedCount: 2,
      lifeStage: { juvenile: 1, adult: 2, senescent: 0, unknown: 0 },
    });
    assert.deepEqual(recuentoPoblacion(vista), { enVista: 2, enMundo: 5 });
    assert.equal(rotuloRecuento(vista), `${number(2)} en esta vista · ${number(5)} en el mundo`);
    assert.equal(rotuloRecuento(mundo({ people: [persona('a')] })), `${number(1)} en esta vista`);
    assert.deepEqual(censoDe(mundo({ stats: estadisticas({ census: censo(0, 0, 0) }) })), {
      total: 0, neighbors: 0, identities: 0, protectedCount: 0,
      lifeStage: { juvenile: 0, adult: 0, senescent: 0, unknown: 0 },
    });
  });

  test('el resumen demográfico no afirma lo que el censo no trajo', () => {
    const vacia = demographicSummary(mundo({ people: [persona('a')] }));
    assert.match(vacia, /censo no recibido/);
    assert.match(vacia, /Sin censo recibido: no se puede evaluar el recambio/);
    assert.match(vacia, /no se afirma cuántas vidas/);
    assert.match(vacia, /Acumulado no recibido/);
    assert.equal(vacia.includes('data-census-scope'), false);

    const cero = demographicSummary(mundo({
      people: [],
      stats: estadisticas({ census: censo(0, 2, 2), totals: { births: 0 } }),
      demography: { deaths: 0, causes: {}, recent: [] },
    }));
    assert.match(cero, /Sin vecinos vivos/);
    assert.match(cero, /No hay vecinos para evaluar el recambio/);
    assert.match(cero, /continuidad de S\/I está protegida/);
    assert.ok(cero.includes(`<strong>${number(0)}</strong>`));

    const desconocida = demographicSummary(mundo({
      people: [persona('a', { cuerpoVisto: cuerpoAtomo(1) })],
      stats: estadisticas({ census: censo(4, 0, 1, { adult: 1, unknown: 2 }), totals: { births: 3 } }),
    }));
    assert.match(desconocida, /Faltan etapas de vida/);
    assert.match(desconocida, /data-life-stage="unknown"/);
    assert.equal(desconocida.includes('no pone cupo'), false);

    const sinRecambio = demographicSummary(mundo({
      stats: estadisticas({ census: censo(3, 0, 0, { adult: 1, senescent: 2 }), totals: {} }),
    }));
    assert.match(sinRecambio, /No hay recambio posible/);

    const cuerpos = demographicSummary(mundo({
      people: [persona('a', { cuerpoVisto: cuerpoAtomo(0.4) })],
      stats: estadisticas({ census: censo(4, 1, 1, { juvenile: 1, adult: 3 }), totals: { births: 2 } }),
    }));
    assert.match(cuerpos, /no pone cupo ni ventana/);
    assert.match(cuerpos, /data-census-scope/);
    assert.match(cuerpos, /continuidad protegida por la configuración/);
    assert.ok(cuerpos.includes(`${number(5)} vidas en el mundo`));

    const una = demographicSummary(mundo({
      people: [persona('a')],
      stats: estadisticas({ census: censo(1, 0, 0, { juvenile: 1, adult: 1 }), totals: { births: 1 } }),
    }));
    assert.ok(una.includes(`${number(1)} vida en el mundo`));
    assert.equal(una.includes('data-census-scope'), false);
    assert.match(una, /también hacen falta salud, recursos/);

    const etapasVacias = demographicSummary(mundo({
      stats: estadisticas({ census: censo(3, 0, 0), totals: {} }),
    }));
    assert.match(etapasVacias, /data-life-stage="adult"/);
    assert.match(etapasVacias, /data-no-aplica="true"/);
    assert.equal(etapasVacias.includes('data-life-stage="unknown"'), false);

    const sinProteccion = demographicSummary(mundo({
      stats: estadisticas({ census: censo(2, 1, 0, { adult: 2 }), totals: {} }),
    }));
    assert.match(sinProteccion, /ninguna identidad tiene continuidad protegida/);
  });

  test('quien no está en cuadro no se da por muerto sin registro', () => {
    const vista = mundo({ demography: { deaths: 1, causes: {}, recent: [{ id: 'd', name: 'D', generation: 1, parents: [], bornAt: 0, diedAt: 1, cause: 'senescence' }] } });
    assert.equal(ausenteEstado(vista, 'd', true), 'difunto');
    assert.equal(ausenteEstado(vista, 'v', true), 'fuera');
    assert.equal(ausenteEstado(vista, 'v', false), 'no-servido');
    assert.equal(ausenteEstado(vista, 'v', undefined), 'comprobando');
    assert.equal(ausenteEstado(mundo(), 'v', undefined), 'comprobando');
  });

  test('los ejes culturales ignoran lo que sale de [0,1] y la divergencia exige dos perfiles completos', () => {
    assert.deepEqual(ejesCultura(undefined).map(eje => eje.clave), ['sharing', 'stewardship', 'openness']);
    assert.deepEqual(ejesCultura(null).map(eje => eje.valor), [null, null, null]);
    assert.deepEqual(ejesCultura({ sharing: 0, stewardship: 1, openness: 1.0001 }).map(eje => eje.valor), [0, 1, null]);
    assert.equal(ejesCultura({ sharing: Number.NaN, stewardship: -0.0001, openness: '0.2' }).every(eje => eje.valor === null), true);
    assert.equal(ejeDominante(undefined), null);
    assert.equal(ejeDominante({ sharing: 0.4, stewardship: 0.4, openness: 0.2 })?.clave, 'sharing');
    assert.equal(ejeDominante({ sharing: 0.2, stewardship: 0.4, openness: 0.4 })?.clave, 'stewardship');
    assert.equal(ejeDominante({ openness: 0.9 })?.clave, 'openness');
    assert.equal(ejeDominante({ sharing: 0, stewardship: 0.1 })?.clave, 'stewardship');

    const completa = (sharing: number, stewardship: number, openness: number): CommunityView =>
      comunidad(`${sharing}`, { culture: { sharing, stewardship, openness } });
    assert.equal(divergenciaCultural(undefined), null);
    assert.equal(divergenciaCultural([]), null);
    assert.equal(divergenciaCultural([completa(0.2, 0.2, 0.2)]), null);
    assert.equal(divergenciaCultural([completa(0.2, 0.2, 0.2), comunidad('rota', { culture: { sharing: 0, stewardship: 0, openness: 2 } })]), null);
    const rango = divergenciaCultural([
      completa(0.1, 0.2, 0.3),
      completa(0.4, 0.2, 0.9),
      comunidad('mala', { culture: { sharing: 0, stewardship: 0, openness: 4 } }),
    ]);
    assert.deepEqual(rango, {
      comunidades: 2,
      rangos: [
        { clave: 'sharing', etiqueta: 'Compartir', min: 0.1, max: 0.4, amplitud: 0.4 - 0.1 },
        { clave: 'stewardship', etiqueta: 'Cuidar el entorno', min: 0.2, max: 0.2, amplitud: 0.2 - 0.2 },
        { clave: 'openness', etiqueta: 'Apertura', min: 0.3, max: 0.9, amplitud: 0.9 - 0.3 },
      ],
    });
    assert.equal(resumenCultural(mundo()), '');
    const html = resumenCultural(mundo({
      communities: [
        comunidad('A', { culture: { sharing: 0, stewardship: 0.25, openness: 1 } }),
        comunidad('B', { culture: { sharing: 0.5, stewardship: 0.25, openness: 1 } }),
      ],
    }));
    assert.match(html, /data-cultural-divergence/);
    assert.match(html, /data-eje="sharing"/);
    assert.match(html, /data-cero-legitimo="true"/);
    assert.ok(html.includes(`${number(2)} comunidades`));
  });

  test('las listas se ordenan sin mutar el estado y respetan la cota de DOM', () => {
    const lista = [
      comunidad('Sur', { memberCount: 2, members: ['a'] }),
      comunidad('Oeste', { memberCount: 5, members: [] }),
      comunidad('Norte', { memberCount: 2, members: ['b', 'c', 'd'] }),
    ];
    const nombres = lista.map(item => item.name);
    assert.deepEqual(comunidadesOrdenadas(lista).map(item => item.name), ['Oeste', 'Norte', 'Sur']);
    assert.deepEqual(lista.map(item => item.name), nombres);
    assert.notEqual(comunidadesOrdenadas(lista), lista);
    assert.deepEqual(comunidadesOrdenadas(undefined), []);
    const porLargo = [
      comunidad('Corta', { members: ['1', '2', '3', '4'] }),
      comunidad('Contada', { memberCount: 1, members: ['a', 'b', 'c', 'd', 'e'] }),
    ];
    assert.deepEqual(comunidadesOrdenadas(porLargo).map(item => item.name), ['Corta', 'Contada']);
    const mezcla = [comunidad('Zona', { memberCount: 1 }), comunidad('Área', { memberCount: 1 }), comunidad('Barro', { memberCount: 3 })];
    const esperado = [...mezcla].sort((a, b) => (b.memberCount ?? b.members.length) - (a.memberCount ?? a.members.length) || a.name.localeCompare(b.name, 'es'));
    assert.deepEqual(comunidadesOrdenadas(mezcla).map(item => item.id), esperado.map(item => item.id));

    const muchos = Array.from({ length: 130 }, (_, i) => i);
    assert.equal(MAX_FILAS_LISTA, 120);
    assert.equal(MAX_MIEMBROS_NOMBRADOS, 24);
    assert.deepEqual(ventanaLista(muchos), { visibles: muchos.slice(0, 120), restantes: 10 });
    assert.deepEqual(ventanaLista([1, 2, 3], 2), { visibles: [1, 2], restantes: 1 });
    assert.deepEqual(ventanaLista([1, 2, 3], 0), { visibles: [], restantes: 3 });
    assert.deepEqual(ventanaLista([1, 2], -1), { visibles: [1, 2], restantes: 0 });
    assert.deepEqual(ventanaLista([1], Number.NaN), { visibles: [1], restantes: 0 });
    assert.deepEqual(ventanaLista([1, 2, 3], 1.2), { visibles: [1, 2, 3], restantes: 0 });
    assert.deepEqual(ventanaLista([], 4), { visibles: [], restantes: 0 });
    const ids = Array.from({ length: 30 }, (_, i) => `p${i}`);
    const nombrados = miembrosNombrados(ids);
    assert.equal(nombrados.nombrados.length, 24);
    assert.equal(nombrados.restantesEnVista, 6);
    assert.notEqual(ventanaLista(ids).visibles, ids);
  });
});

describe('cooperación', () => {
  test('el desglose anula la resta que no cuadra y la sección no inventa un cero de más', () => {
    assert.equal(desglose(mundo()), null);
    assert.equal(desglose(mundo({ stats: estadisticas({ totals: undefined }) })), null);
    assert.deepEqual(desglose(mundo({ stats: estadisticas({ totals: {} }) })), {
      cooperacion: 0, ensenanzas: 0, trueques: 0, ayudas: 0, aportesYTurnos: 0,
    });
    assert.deepEqual(desglose(mundo({ stats: estadisticas({ totals: { cooperation: 10, teaching: 3, trade: 2, constructionHelp: 1 } }) })), {
      cooperacion: 10, ensenanzas: 3, trueques: 2, ayudas: 1, aportesYTurnos: 4,
    });
    assert.equal(desglose(mundo({ stats: estadisticas({ totals: { cooperation: 1, teaching: 5 } }) }))!.aportesYTurnos, null);
    assert.equal(seccionJuntos(mundo(), []), '');

    const eventos = [
      episodio('c1', { kind: 'care', tick: 1 }),
      episodio('c2', { kind: 'care', tick: 2 }),
      episodio('otro', { kind: 'meeting', tick: 3 }),
    ];
    const html = seccionJuntos(mundo({
      stats: estadisticas({
        totals: { cooperation: 10, teaching: 4, trade: 2, constructionHelp: 1, hunts: 8 },
        inventionDynamics: { foodStored: 0, foodTaken: 1.25 } as WorldStats['inventionDynamics'],
      }),
      performance: rendimiento({ comidaCompartida: 0 }),
      tecnicaMundo: { recetasRecordadas: 1, conRecetas: 1 } as WorldView['tecnicaMundo'],
    }), eventos);
    assert.ok(html.includes(`${number(10)} cooperaciones`));
    assert.match(html, /data-together="teaching"/);
    assert.match(html, /width:50\.00%/);
    assert.match(html, /data-together="supply"/);
    assert.match(html, /data-cero-legitimo="true"/);
    assert.ok(html.includes(`Comida compartida que vio este navegador<strong>${number(2)}</strong>`));
    assert.ok(html.includes(number(1.25, 2)));
    assert.match(html, /receta distinta/);
    assert.match(html, /entre 1 persona/);
    assert.equal(html.includes('recetas distintas'), false);

    const plural = seccionJuntos(mundo({
      stats: estadisticas({ totals: { cooperation: 0, teaching: 0, trade: 0, constructionHelp: 0 } }),
      tecnicaMundo: { recetasRecordadas: 0, conRecetas: 2 } as WorldView['tecnicaMundo'],
    }), []);
    assert.match(plural, /width:0\.00%/);
    assert.match(plural, /recetas distintas/);
    assert.equal(plural.includes('data-together="supply"'), true);
    const negativa = seccionJuntos(mundo({ stats: estadisticas({ totals: { cooperation: 1, teaching: 5 } }) }), []);
    assert.equal(negativa.includes('data-together="supply"'), false);
    assert.match(negativa, /data-together="caza"/);
  });

  test('los desacuerdos muestran solo a quien cedió, los últimos cuatro, del más nuevo al más viejo', () => {
    const vacia = seccionDesacuerdos(mundo({ stats: estadisticas({ totals: { conflicts: 3 } }) }), []);
    assert.ok(vacia.includes(`${number(3)} en el mundo`));
    assert.match(vacia, /no ha visto desacuerdos/);

    const recibidos: ChronicleEvent[] = [
      episodio('e1', { tick: 10, actors: ['p1', 'q1'], text: 'primer choque' }),
      episodio('fuera', { tick: 11, kind: 'cooperation', actors: ['x', 'y'], text: 'ayudó en otra cosa' }),
      episodio('solo', { tick: 12, actors: ['z'], text: 'nadie cede' }),
      episodio('e2', { tick: 2400, actors: ['p2', 'q2'], text: 'segundo <fuente>' }),
      episodio('turno', { tick: 2401, kind: 'cooperation', actors: ['p3', 'q3'], text: 'Ana y Bo acordaron turnarse en la fuente' }),
      episodio('e4', { tick: 2402, actors: ['p4', 'q4'], text: 'cuarto' }),
      episodio('e5', { tick: 2403, actors: ['p5', 'q5'], text: 'quinto' }),
    ];
    const html = seccionDesacuerdos(mundo({
      people: [persona('p5', { name: 'Nube' }), persona('p2', { name: 'Ana & Luz' })],
      stats: estadisticas({ totals: { conflicts: 9 } }),
    }), recibidos);
    assert.ok(html.indexOf('data-person-link="p5"') >= 0);
    assert.ok(html.indexOf('data-person-link="p5"') < html.indexOf('data-person-link="p2"'));
    assert.equal(html.includes('data-person-link="p1"'), false);
    assert.equal(html.includes('data-person-link="x"'), false);
    assert.equal(html.includes('data-person-link="z"'), false);
    assert.ok(html.includes('DESACUERDO'));
    assert.ok(html.includes('SE TURNARON'));
    assert.ok(html.includes('&lt;fuente&gt;'));
    assert.ok(html.includes('Ana &amp; Luz'));
    assert.ok(html.includes('Nube'));
    assert.ok(html.includes(number(2403)));
  });
});

describe('linaje', () => {
  test('los días del mundo y la generación máxima salen de los contadores reales', () => {
    assert.equal(enDias(2400), `${number(1, 1)} día`);
    assert.equal(enDias(2496), `${number(2496 / 2400, 1)} día`);
    assert.equal(enDias(2520), `${number(2520 / 2400, 1)} días`);
    assert.equal(enDias(0), `${number(0, 1)} días`);
    assert.equal(enDias(-2400), `${number(-1, 1)} días`);
    assert.equal(generacionMaxima(mundo()), null);
    assert.equal(generacionMaxima(mundo({ stats: estadisticas({ generations: { '0': 0, '2': 3, '5': 1 } }) })), 5);
    assert.equal(generacionMaxima(mundo({ stats: estadisticas({ generations: { '3': 0 } }) })), null);
    assert.equal(generacionMaxima(mundo({ stats: estadisticas({ generations: { no: 4, '4': 1, Infinity: 3 } }) })), 4);
    assert.equal(generacionMaxima(mundo({ stats: estadisticas({ generations: { '0': 5 } }) })), 0);
  });

  test('sin comunidad es la resta que el censo sostiene', () => {
    assert.equal(sinComunidad(mundo()), null);
    const base = { census: censo(10, 2, 2) };
    assert.equal(sinComunidad(mundo({ stats: estadisticas(base) })), 12);
    assert.equal(sinComunidad(mundo({
      stats: estadisticas(base),
      communities: [comunidad('A', { memberCount: 0, members: ['a', 'b', 'c'] })],
    })), 12);
    assert.equal(sinComunidad(mundo({
      stats: estadisticas(base),
      communities: [comunidad('A', { members: ['a', 'b', 'c', 'd'] })],
    })), 8);
    assert.equal(sinComunidad(mundo({
      stats: estadisticas(base),
      communities: [comunidad('A', { memberCount: 13 })],
    })), null);
    assert.equal(sinComunidad(mundo({
      stats: estadisticas(base),
      communities: [comunidad('A', { memberCount: 12 })],
    })), 0);
  });

  test('las vidas que terminaron nombran causa, día y progenitores conocidos', () => {
    assert.match(vidasQueTerminaron(mundo()), /no envió el registro de muertes/);
    const sinCausas = vidasQueTerminaron(mundo({
      demography: { deaths: 0, causes: { starvation: 0, misterio: Number.NaN }, recent: [] },
    }));
    assert.match(sinCausas, /No hay causas de muerte registradas/);
    assert.match(sinCausas, /data-ended-lives/);
    assert.equal(sinCausas.includes('<ol class="ended-lives">'), false);
    assert.ok(sinCausas.includes(`${number(0)} en este mundo`));

    const recent = Array.from({ length: 33 }, (_, i) => ({
      id: `vida-${i}`,
      name: `Vida ${i}`,
      generation: i,
      parents: i === 0 ? ['madre'] : i === 2 ? ['nadie'] : [],
      bornAt: 0,
      diedAt: 2400,
      cause: i === 0 ? 'starvation' : 'misterio',
    }));
    const html = vidasQueTerminaron(mundo({
      people: [persona('madre', { name: 'Luz' })],
      demography: { deaths: 40, causes: { starvation: 2, misterio: 1 }, recent },
    }));
    assert.ok(html.includes('Falta prolongada de alimento.'));
    assert.ok(html.includes('falta prolongada de alimento'));
    assert.ok(html.includes('de Luz'));
    assert.ok(html.includes('población inicial'));
    assert.ok(html.includes(`vivió ${enDias(2400)}`));
    assert.ok(html.includes('día 1'));
    assert.ok(html.includes('día 2'));
    assert.ok(html.includes('Vida 0'));
    assert.ok(html.includes('Vida 31'));
    assert.equal(html.includes('Vida 32'), false);
    assert.ok(html.includes(`Las ${number(32)} más recientes`));
    const filaDesconocida = html.slice(html.indexOf('vida-2'), html.indexOf('vida-3'));
    assert.equal(filaDesconocida.includes('población inicial'), false);
    assert.equal(filaDesconocida.includes(' · de '), false);
  });

  test('la ficha dice progenitores, descendencia y edad sin sustituir el dato que falta', () => {
    const p = persona('yo');
    assert.deepEqual(genealogiaFicha(p, mundo(), undefined), { progenitores: '', descendencia: '' });
    assert.deepEqual(genealogiaFicha(p, mundo(), null), { progenitores: '', descendencia: '' });
    assert.equal(edadFicha(p, undefined), '');
    assert.equal(edadFicha(persona('yo', { age: 7200 }), null), `<p class="agent-age" data-age>Edad: ${enDias(7200)} del mundo. Días del mundo, no años humanos.</p>`);
    const edades = { edad: 4800, madurez: 2400, vejez: 2520, maxima: 9000 };
    assert.equal(
      edadFicha(persona('yo', { age: 1 }), { edades }),
      `<p class="agent-age" data-age>Edad: ${enDias(4800)} del mundo · madura a los ${enDias(2400)} · vejez desde los ${enDias(2520)}. Días del mundo, no años humanos.</p>`,
    );

    type Pariente = NonNullable<PersonDetail['familia']>['progenitores'][number];
    const progenitores: Pariente[] = [
      { id: 'a"b', nombre: 'Ada', vivo: true, generacion: 3 },
      { id: 'muerta', nombre: 'Bo', vivo: false, generacion: null },
      { id: 'lejos', nombre: 'Cio', vivo: null, generacion: 1 },
      { id: 'perdido', nombre: null, vivo: null, generacion: null },
    ];
    const hijos: Pariente[] = [{ id: 'h1', nombre: 'Deo', vivo: true, generacion: 4 }];
    const vista = mundo({ people: [persona('a"b', { name: 'Ada' }), persona('h1', { name: 'Deo' })] });
    const familia = genealogiaFicha(p, vista, { familia: { progenitores, hijos, totalHijos: 3, hijosVivos: 1 } });
    assert.match(familia.progenitores, /data-parent="a&quot;b"/);
    assert.ok(familia.progenitores.includes('Ada'));
    assert.ok(familia.progenitores.includes('G3'));
    assert.equal(familia.progenitores.includes('Ada · fuera'), false);
    assert.ok(familia.progenitores.includes('Bo'));
    assert.ok(familia.progenitores.includes('murió'));
    assert.ok(familia.progenitores.includes('Cio'));
    assert.ok(familia.progenitores.includes('fuera de esta vista'));
    assert.ok(familia.progenitores.includes('Un registro que el mundo ya no conserva'));
    assert.ok(familia.descendencia.includes(`${number(3)} conocidos`));
    assert.ok(familia.descendencia.includes(`${number(1)} vive`));
    assert.ok(familia.descendencia.includes(`y ${number(2)} más`));
    assert.ok(familia.descendencia.includes('Deo'));

    const inicial = genealogiaFicha(p, mundo(), { familia: { progenitores: [], hijos: [], totalHijos: 0, hijosVivos: 0 } });
    assert.match(inicial.progenitores, /Población inicial/);
    assert.match(inicial.descendencia, /Ninguna conocida/);
    const uno = genealogiaFicha(p, mundo(), {
      familia: { progenitores: [], hijos, totalHijos: 1, hijosVivos: 1 },
    });
    assert.ok(uno.descendencia.includes(`${number(1)} conocido`));
    assert.ok(uno.descendencia.includes(`${number(1)} vive`));
    assert.equal(uno.descendencia.includes('más'), false);
  });
});

describe('natalidad', () => {
  test('los nacimientos por intervalo restan el acumulado y no dejan un delta negativo', () => {
    assert.deepEqual(nacimientosPorIntervalo([]), []);
    assert.deepEqual(nacimientosPorIntervalo([{ tick: 0, births: 3 }]), []);
    assert.deepEqual(nacimientosPorIntervalo([
      { tick: 0, births: 1 },
      { tick: 10, births: Number.NaN },
      { tick: 20, births: 4 },
      { tick: 30, births: 3 },
    ]), [{ tick: 30, value: 0 }]);
    assert.deepEqual(nacimientosPorIntervalo([
      { tick: 0, births: 2 },
      { tick: 10, births: 2 },
      { tick: 20, births: 5 },
    ]), [{ tick: 10, value: 0 }, { tick: 20, value: 3 }]);
    const history = Array.from({ length: 12 }, (_, i) => ({ tick: i * 10, births: i * i }));
    const serie = nacimientosPorIntervalo(history);
    assert.equal(serie.reduce((suma, punto) => suma + punto.value, 0), history[11]!.births - history[0]!.births);
    assert.deepEqual(serie.map(punto => punto.tick), history.slice(1).map(punto => punto.tick));
    assert.equal(serie.every(punto => punto.value >= 0), true);
  });

  test('el cupo se dice solo con los números que llegaron', () => {
    assert.equal(cupoDeNacimientos(leyNatal()), '');
    assert.equal(cupoDeNacimientos(leyNatal({ cupo: 0, ventana: 1, continua: true })), ' Este mundo tiene el cupo de nacimientos en 0: nadie puede nacer.');
    assert.equal(
      cupoDeNacimientos(leyNatal({ cupo: 1, ventana: 1 })),
      ` Hay un cupo: una vez cada ${number(1)} paso pueden nacer hasta ${number(1)} vida.`,
    );
    assert.equal(
      cupoDeNacimientos(leyNatal({ cupo: 2, ventana: 3 })),
      ` Hay un cupo: una vez cada ${number(3)} pasos pueden nacer hasta ${number(2)} vidas.`,
    );
    assert.equal(
      cupoDeNacimientos(leyNatal({ cupo: 2, ventana: 3, continua: true })),
      ` Hay un cupo: nace alguien solo si en los últimos ${number(3)} pasos nacieron menos de ${number(2)} vecinos que siguen con vida; se comprueba en cada paso.`,
    );
    assert.equal(cupoDeNacimientos(leyNatal({ cupo: 2 })), '');
    assert.equal(
      cupoDeNacimientos(leyNatal({ maxima: 40 })),
      ` Este mundo tiene un tope de ${number(40)} vidas: con esa población no nace nadie.`,
    );
    const ambos = cupoDeNacimientos(leyNatal({ cupo: 1, ventana: 2, maxima: 9 }));
    assert.match(ambos, /Hay un cupo:/);
    assert.match(ambos, /tope de/);
  });

  test('la escalera, la ficha y la reserva V23 no suplen el dato ausente', () => {
    const sinDato = seccionNacimientos(mundo());
    assert.match(sinDato, /sin resumen/);
    assert.match(sinDato, /data-natality-step="sin-dato"/);
    assert.match(sinDato, /no llegó con este estado/);
    assert.match(sinDato, /Todavía no hay muestras/);
    assert.equal(sinDato.includes('data-natality-reserva'), false);
    assert.equal(notaAcercamientos(mundo()), '');
    assert.equal(notaAcercamientos(mundo({ stats: estadisticas({ actions: { approach: 4 } }) })), '');
    assert.equal(notaAcercamientos(mundo({
      stats: estadisticas({ actions: { approach: 0 } }),
      performance: rendimiento({ natalidad: { tick: 5, fertiles: 1, cortejando: 1, preparando: 0, reuniendose: 0, ley: leyNatal() } }),
    })), '');

    const conLey = seccionNacimientos(mundo({
      stats: estadisticas({
        census: censo(4, 0, 0, { adult: 3 }),
        history: [{ tick: 0, births: 1 }, { tick: 50, births: 4 }] as WorldStats['history'],
        actions: { approach: 6 },
      }),
      performance: rendimiento({
        natalidad: {
          tick: 50, fertiles: 3, cortejando: 1, preparando: 2, reuniendose: 0,
          ley: leyNatal({ radioCortejo: 0, exigeComunidad: true, cupo: 0, ventana: 10 }),
        },
      }),
    }));
    assert.match(conLey, /data-natality-step="edad"/);
    assert.match(conLey, /data-natality-step="fertiles"/);
    assert.ok(conLey.includes(`medido en el paso ${number(50)}`));
    assert.ok(conLey.includes(`Nacimientos por intervalo · ${number(3)} en la ventana`));
    assert.match(conLey, /y con comunidad/);
    assert.match(conLey, /nadie puede nacer/);
    assert.equal(conLey.includes('puede ir a buscar'), false);
    const acercarse = notaAcercamientos(mundo({
      stats: estadisticas({ actions: { approach: 6 } }),
      performance: rendimiento({ natalidad: { tick: 50, fertiles: 3, cortejando: 1, preparando: 2, reuniendose: 0, ley: leyNatal() } }),
    }));
    assert.match(acercarse, /data-approach-breakdown/);
    assert.ok(acercarse.includes(number(1)));

    assert.equal(esMundoV23(mundo()), false);
    assert.equal(esMundoV23(mundo({ people: [persona('a', { cuerpoVisto: undefined })] })), false);
    assert.equal(esMundoV23(mundo({ people: [persona('a'), persona('b', { cuerpoVisto: cuerpoAtomo(1) })] })), true);
    assert.equal(esMundoV23(mundo({ materia: {} as WorldView['materia'] })), true);

    const v23 = mundo({
      people: [persona('a', { cuerpoVisto: cuerpoAtomo(0.8), lifeStage: 'adult' })],
      stats: estadisticas({ totals: { births: 7 } }),
    });
    const reserva = seccionNacimientos(v23);
    assert.match(reserva, /natalidad por reserva/);
    assert.match(reserva, /data-natality-step="reserva-v23"/);
    assert.match(reserva, /data-natality-step="nacidos"/);
    assert.match(reserva, /data-natality-reserva="ok"/);
    assert.match(reserva, /no tiene cupo de nacimientos/);
    const sinNacidos = seccionNacimientos(mundo({ people: [persona('a', { cuerpoVisto: cuerpoAtomo(1), lifeStage: 'adult' })] }));
    assert.equal(sinNacidos.includes('data-natality-step="nacidos"'), false);
    const sinCuerpos = seccionNacimientos(mundo({ materia: {} as WorldView['materia'] }));
    assert.match(sinCuerpos, /data-natality-reserva="sin-dato"/);
    assert.match(sinCuerpos, /Sin cuerpos registrados/);

    assert.equal(leyPagadaTexto(leyNatal(), mundo()), '');
    const libre = leyPagadaTexto(undefined, v23);
    assert.match(libre, /^Este mundo no tiene cupo de nacimientos ni ventana entre comprobaciones ni un tope de vidas\. /);
    assert.match(libre, /La fertilidad sale de la reserva/);
    const conTope = leyPagadaTexto(leyNatal({ cupo: 1, ventana: 2, maxima: 9 }), v23);
    assert.ok(conTope.startsWith('La fertilidad sale de la reserva'));
    assert.equal(conTope.includes('no tiene cupo'), false);
    assert.equal(conTope.includes('tope de vidas'), false);
    const soloCupo = leyPagadaTexto(leyNatal({ cupo: 1, ventana: 2 }), v23);
    assert.match(soloCupo, /^ni un tope de vidas\. /);
    const soloTope = leyPagadaTexto(leyNatal({ maxima: 9 }), v23);
    assert.match(soloTope, /^Este mundo no tiene cupo/);
    assert.equal(soloTope.includes('ni un tope'), false);

    assert.equal(fertilidadFicha(undefined, mundo()), '');
    assert.match(fertilidadFicha(null, mundo()), /data-loading="fertility"/);
    assert.equal(fertilidadFicha({}, mundo()), '');
    const vistaBusca = mundo({ people: [persona('pareja', { name: 'Ana & Luz' })] });
    const si = fertilidadFicha({ fertil: { ahora: true, bloqueo: null, reserva: 1, necesita: 0.5 }, busca: { id: 'pareja', name: 'Ana & Luz', motivo: 'cortejo' } }, vistaBusca);
    assert.match(si, /data-person-fertility="si"/);
    assert.match(si, /Sí\. Le falta una pareja/);
    assert.match(si, /Busca a su pareja/);
    assert.ok(si.includes('Ana &amp; Luz'));
    const reunion = fertilidadFicha({ fertil: { ahora: false, bloqueo: 'vejez', reserva: 0, necesita: 1 }, busca: { id: 'lejos', name: 'Bo', motivo: 'reunion' } }, mundo());
    assert.match(reunion, /Va a reunirse para criar con/);
    assert.match(reunion, /fuera de esta vista/);
    const prepara = fertilidadFicha({ fertil: { ahora: false, bloqueo: 'comunidad', reserva: 0, necesita: 1 }, busca: { id: 'x', name: 'X', motivo: 'prepara' } }, mundo());
    assert.match(prepara, /Prepara reservas para criar con/);
    assert.match(prepara, /data-person-fertility="comunidad"/);

    const joven = fertilidadFicha({ fertil: { ahora: false, bloqueo: 'joven', faltanPasos: 2400, reserva: 0, necesita: 1 } }, mundo());
    assert.ok(joven.includes(`madura en ${enDias(2400)}`));
    const frio = fertilidadFicha({ fertil: { ahora: false, bloqueo: 'enfriamiento', faltanPasos: 4800, reserva: 0, necesita: 1 } }, mundo());
    assert.ok(frio.includes(`faltan ${enDias(4800)}`));
    const cuerpo = fertilidadFicha({ fertil: { ahora: false, bloqueo: 'cuerpo', cuerpo: ['hambre', '<sed>'], reserva: 0, necesita: 1 } }, mundo());
    assert.ok(cuerpo.includes('hambre, &lt;sed&gt;'));
    const poca = fertilidadFicha({ fertil: { ahora: false, bloqueo: 'reserva', reserva: 0.125, necesita: 0.5 } }, mundo());
    assert.ok(poca.includes(`${number(0.125, 2)} de ${number(0.5, 2)}`));
    assert.match(fertilidadFicha({ fertil: { ahora: false, bloqueo: 'no-vecino', reserva: 0, necesita: 0 } }, mundo()), /S e I no crían/);
    assert.match(fertilidadFicha({ fertil: { ahora: false, bloqueo: 'pausa-manual', reserva: 0, necesita: 0 } }, mundo()), /pausa por orden manual/);
    assert.match(fertilidadFicha({ fertil: { ahora: false, bloqueo: null, reserva: 0, necesita: 0 } }, mundo()), /Sin dato\./);
    assert.match(fertilidadFicha({ fertil: { ahora: false, bloqueo: 'joven', reserva: 0, necesita: 0 } }, mundo()), /aún joven\./);
  });

  test('los cuerpos de esta vista no cuentan a quien no trajo cuerpo', () => {
    assert.deepEqual(cuerposDeCriar([]), {
      conCuerpo: 0, gestando: 0, crias: 0, reservaAdultos: null, adultosConPocaReserva: 0, adultos: 0,
    });
    const gente: Pick<PersonView, 'cuerpoVisto' | 'crianza' | 'lifeStage'>[] = [
      { cuerpoVisto: cuerpoAtomo(0.2, true), lifeStage: 'adult' },
      { cuerpoVisto: cuerpoAtomo(0.8), lifeStage: 'adult' },
      { cuerpoVisto: cuerpoAtomo(Number.NaN), lifeStage: 'adult' },
      { cuerpoVisto: cuerpoAtomo(0.1), lifeStage: 'juvenile', crianza: { cuidadores: ['a'], madurez: 0.2 } },
      {},
      { cuerpoVisto: cuerpoAtomo(0.5), lifeStage: 'adult' },
      { cuerpoVisto: cuerpoAtomo(0.3) },
    ];
    assert.deepEqual(cuerposDeCriar(gente), {
      conCuerpo: 6, gestando: 1, crias: 1, reservaAdultos: 0.5, adultosConPocaReserva: 1, adultos: 3,
    });
    const seccion = seccionReservaV23(mundo({ people: [persona('a', { cuerpoVisto: cuerpoAtomo(0), lifeStage: 'adult' })] }));
    assert.match(seccion, /data-natality-reserva="ok"/);
    assert.match(seccion, /data-cero-legitimo="true"/);
    assert.ok(seccion.includes('0 %'));
    assert.ok(seccion.includes(`${number(1)} de ${number(1)}`));
    const holgada = seccionReservaV23(mundo({ people: [persona('b', { cuerpoVisto: cuerpoAtomo(0.5), lifeStage: 'adult' })] }));
    assert.ok(holgada.includes(`${number(0)} de ${number(1)}`));
    const sinAdultos = seccionReservaV23(mundo({ people: [persona('j', { cuerpoVisto: cuerpoAtomo(0.9), lifeStage: 'juvenile' })] }));
    assert.match(sinAdultos, /Reserva de adultos no recibida/);
    assert.equal(seccionReservaV23(mundo()), '');
  });
});

describe('salud del servidor', () => {
  test('el cómputo distingue las tarjetas del corredor de la percepción nativa', () => {
    assert.equal(etiquetaSalud(null), 'Servidor · sin datos');
    assert.equal(etiquetaSalud(saludBase({ estado: 'degradado' })), 'Servidor · degradado');
    assert.equal(etiquetaSalud(saludBase({ estado: 'parado' })), 'Servidor · parado');
    assert.equal(etiquetaSalud(saludBase()), 'Servidor · en marcha');

    const mixta = saludBase({
      gpu: [{ dispositivo: 0, estado: 'ok' }, { dispositivo: 1, estado: 'cpu' }, { dispositivo: 2, estado: 'sin' }],
      gpuPercepcion: percepcion(),
    });
    assert.equal(computoUsaPercepcion(mixta), false);
    assert.equal(textoComputo(mixta), 'GPU 0 · GPU 1 → CPU · GPU 2 no disponible');
    assert.equal(computoUsaPercepcion(saludBase({ gpu: [], gpuPercepcion: percepcion({ estado: 'reposo' }) })), true);
    assert.equal(textoComputo(saludBase({ gpu: [], gpuPercepcion: percepcion({ estado: 'reposo', loteMinimo: 8 }) })), 'GPU 0 · nativa (reposo <8)');
    assert.equal(textoComputo(saludBase({ gpu: [{ dispositivo: 0, estado: 'sin' }], gpuPercepcion: percepcion({ estado: 'no-compilado' }) })), 'GPU 0 no disponible · CPU (addon sin compilar)');
    assert.equal(textoComputo(saludBase({ gpu: [], gpuPercepcion: percepcion({ estado: 'cpu' }) })), 'CPU (respaldo de la GPU nativa)');
    assert.equal(textoComputo(saludBase({ gpu: [], gpuPercepcion: percepcion({ estado: 'error' }) })), 'CPU (error de la GPU nativa)');
    assert.equal(textoComputo(saludBase({ gpu: [], gpuPercepcion: percepcion({ habilitada: false }) })), 'CPU');
    assert.equal(textoComputo(saludBase({ gpu: [] })), 'CPU');
    assert.equal(computoUsaPercepcion(saludBase({ gpu: [{ dispositivo: 0, estado: 'cpu' }] })), false);
  });

  test('el panel pinta solo los campos que llegaron y el reloj inyectado', () => {
    assert.match(renderPanelSalud(null), /data-estado="sin-datos"/);
    assert.match(renderPanelSalud(null), /No hay una medición disponible/);
    assert.equal(renderPanelSalud(null).includes('Paso'), false);

    const ahora = 10_000_000;
    const html = renderPanelSalud(saludBase({
      estado: 'degradado',
      recargas: 0,
      epoca: 0,
      segundosDesdeUltimoPaso: 3.2,
      ultimoGuardado: ahora - 2500,
      ultimoTickGuardado: 40,
      ultimoGuardadoMs: 18,
      operacion: { tipo: 'recargando', inicio: ahora - 90_000, progresoEn: ahora },
      gpu: [{ dispositivo: 0, estado: 'sin' }],
      gpuPercepcion: percepcion({ estado: 'ok', vramBytes: 1.5 * 1048576, aceptadas: 0 }),
      diagnostico: {
        duras24h: 0, blandas24h: 2, ultimaViolacion: 'umbral < 1', errorBitacora: 'falló & lectura',
        registrosSinBitacora: 4, historialBitacora: 'completo',
      },
    }), { ahora });
    assert.match(html, /data-estado="degradado"/);
    assert.equal(html.includes('Pasos por segundo'), false);
    assert.ok(html.includes(`Paso<strong>${number(1200)}</strong>`));
    assert.match(html, /data-fuente="health\.gpuPercepcion\.estado"/);
    assert.ok(html.includes('nativa (activa)'));
    assert.ok(html.includes('&lt;'));
    assert.match(html, /data-cero-legitimo="true"/);
    assert.ok(html.includes('1,5 MiB') || html.includes(`${number(1.5, 1)} MiB`));
    assert.ok(html.includes(`hace ${number(3.2, 1)} s`));
    assert.ok(html.includes(`paso ${number(40)}`));
    assert.ok(html.includes(`hace ${number(2.5, 1)} s`));
    assert.ok(html.includes('18 ms') || html.includes(`${number(18, 0)} ms`));
    assert.ok(html.includes(`Recargando hace ${number(90, 0)} s`));
    assert.match(html, /Bitácora completo/);
    assert.ok(html.includes('umbral &lt; 1'));
    assert.ok(html.includes('falló &amp; lectura'));
    assert.ok(html.includes(`Registros sin bitácora<strong>${number(4)}</strong>`));

    const sinFecha = renderPanelSalud(saludBase({ ultimoGuardado: null }));
    assert.match(sinFecha, /Sin guardado todavía/);
    const ceroFecha = renderPanelSalud(saludBase({ ultimoGuardado: 0, ultimoTickGuardado: 0 }));
    assert.match(ceroFecha, /Sin guardado todavía/);
    const soloPaso = renderPanelSalud(saludBase({ ultimoTickGuardado: 80 }));
    assert.ok(soloPaso.includes(`Último guardado<strong>paso ${number(80)}</strong>`));
    assert.equal(soloPaso.includes('Sin guardado'), false);
    const sinGuardado = renderPanelSalud(saludBase());
    assert.equal(sinGuardado.includes('Último guardado'), false);
    const futuro = renderPanelSalud(saludBase({
      ultimoGuardado: ahora + 5000,
      operacion: { tipo: 'guardando', inicio: ahora + 1000, progresoEn: ahora },
    }), { ahora });
    assert.ok(futuro.includes(`hace ${number(0, 1)} s`));
    assert.match(renderPanelSalud(saludBase({
      diagnostico: { duras24h: 0, blandas24h: 0, ultimaViolacion: null, errorBitacora: null, registrosSinBitacora: 0 },
    })), /Bitácora sin dato/);
    const reposo = renderPanelSalud(saludBase({
      gpu: [],
      gpuPercepcion: percepcion({ estado: 'reposo', vramBytes: 9_000_000, aceptadas: 3 }),
    }));
    assert.ok(reposo.includes('nativa (reposo &lt;8)'));
    assert.equal(reposo.includes('VRAM'), false);
  });

  test('GET /health acepta parado, descarta opcionales rotos y rechaza otra forma', async () => {
    const signal = new AbortController().signal;
    const parro = saludBase({
      estado: 'parado', ticksPorSegundo: 0, gpu: [{ dispositivo: 1, estado: 'sin' }],
      ultimoGuardado: 0, ultimoTickGuardado: 0, ultimoGuardadoMs: -1, segundosDesdeUltimoPaso: -3,
      epoca: 2, operacion: { tipo: 'arrancando', inicio: 0, progresoEn: 0 },
    });
    const fetchMock = test.mock.method(globalThis, 'fetch', async (input: string | URL | Request, init?: RequestInit) => {
      assert.equal(String(input), '/health');
      assert.equal(init?.credentials, 'same-origin');
      assert.equal(init?.cache, 'no-store');
      assert.ok(init?.signal);
      return Response.json({ ...parro, diagnostico: { duras24h: 1.5 }, gpuPercepcion: { habilitada: true, estado: 'raro' }, sorpresa: 1 }, { status: 503 });
    });
    assert.deepEqual(await pedirSalud(signal), {
      estado: 'parado', tick: 1200, ticksPorSegundo: 0, recargas: 0,
      gpu: [{ dispositivo: 1, estado: 'sin' }],
      ultimoGuardado: null, epoca: 2,
      operacion: { tipo: 'arrancando', inicio: 0, progresoEn: 0 },
    });
    assert.equal(fetchMock.mock.calls.length, 1);

    const bueno = {
      ...saludBase(),
      ultimoGuardado: 1_700_000_000_000,
      ultimoTickGuardado: 0,
      ultimoGuardadoMs: 0,
      segundosDesdeUltimoPaso: 1,
      diagnostico: { duras24h: 0, blandas24h: 0, ultimaViolacion: null, errorBitacora: null, registrosSinBitacora: 0, historialBitacora: 'cargando' },
      gpuPercepcion: percepcion({ estado: 'ok' }),
    };
    fetchMock.mock.mockImplementation(async () => Response.json(bueno, { status: 200 }));
    assert.deepEqual(await pedirSalud(signal), bueno);

    fetchMock.mock.mockImplementation(async () => Response.json(saludBase(), { status: 503 }));
    await assert.rejects(pedirSalud(signal), /forma inesperada/);
    fetchMock.mock.mockImplementation(async () => Response.json({ ...saludBase(), gpu: [null] }, { status: 200 }));
    await assert.rejects(pedirSalud(signal), /forma inesperada/);
    fetchMock.mock.mockImplementation(async () => Response.json([saludBase()], { status: 200 }));
    await assert.rejects(pedirSalud(signal), /forma inesperada/);
    fetchMock.mock.mockImplementation(async () => Response.json({ ...saludBase(), estado: 'OK' }, { status: 200 }));
    await assert.rejects(pedirSalud(signal), /forma inesperada/);
    fetchMock.mock.mockImplementation(async () => Response.json({ ...saludBase(), recargas: 1.2 }, { status: 200 }));
    await assert.rejects(pedirSalud(signal), /forma inesperada/);
    fetchMock.mock.mockImplementation(async () => new Response('no', { status: 502 }));
    await assert.rejects(pedirSalud(signal), /Salud no disponible/);
    fetchMock.mock.mockImplementation(async () => ({ ok: false, status: 500, json: async () => saludBase() }) as Response);
    await assert.rejects(pedirSalud(signal), /Salud no disponible/);
    fetchMock.mock.mockImplementation(async () => { throw new Error('red caída'); });
    await assert.rejects(pedirSalud(signal), /red caída/);

    const conFecha = {
      ...saludBase({ estado: 'ok' }),
      ultimoGuardado: 50,
      ultimoTickGuardado: 0,
      diagnostico: { duras24h: 1, blandas24h: 1, ultimaViolacion: 4, errorBitacora: null, registrosSinBitacora: 0 },
      operacion: { tipo: 'otro', inicio: 1 },
    };
    fetchMock.mock.mockImplementation(async () => Response.json(conFecha, { status: 200 }));
    const limpio = await pedirSalud(signal);
    assert.equal(limpio.ultimoGuardado, 50);
    assert.equal(limpio.ultimoTickGuardado, 0);
    assert.equal(limpio.diagnostico, undefined);
    assert.equal(limpio.operacion, undefined);
    assert.equal(limpio.gpuPercepcion, undefined);
  });
});
