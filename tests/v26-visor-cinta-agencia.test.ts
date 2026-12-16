/**
 * V26: el visor agrega técnica, cinta y obra por alcance (L0–L2), con reacciones, cooperación y fase de obra.
 * Sin agencia el observador sigue en 410; la orden solo pasa con sesión autenticada.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { once } from 'node:events';
import { createApp } from '../src/server/app.js';
import { Store } from '../src/server/store.js';
import { freePort } from './lib/net.js';
import type { WorldView } from '../src/shared/types.js';
import { agregadoTecnicaMundo, parcialTecnicaMundo, reducirTecnicaMundo, tecnicaMundoDe, vincularTecnicaDelCorte } from '../src/world/statistics.js';
import { createWorld } from '../src/world/mundo/crear.js';
import { DEFAULT_PARAMS, setParams } from '../src/world/params.js';
import { resumenTecnica } from '../src/shared/tecnica-visible.js';
import type { TecnicaPersona } from '../src/shared/technology.js';
import { anotarReaccionAplicada, reaccionesObservadasDe, reaccionObservadaDe, ubicarReaccion } from '../src/world/materia/reaccion-observada.js';
import { Rol } from '../src/world/materia/tipos.js';
import { faseObraDe } from '../src/world/materia/piezas.js';
import { codigoForma } from '../src/shared/materia.js';
import { materialStructureAt, materialStructureGeometry, paintPiezasColocadas, paintStructureFromPieces, paintStructureOverview, structureExtent } from '../src/client/structure-art.js';
import { recipeCard } from '../src/client/technology-art.js';
import { reducir } from '../src/server/cinta/reducir.js';
import { extraerDetalleCelda } from '../src/shared/cinta.js';
import { datoAusente, lineaNivel, reaccionDeObra } from '../src/client/inspector-view.js';
import { tecnicaGrabada } from '../src/client/tecnica-grabada.js';
import { juzgarDetalleCelda, ventanaMinima } from '../src/client/detalle-cinta.js';
import { desglose, seccionJuntos } from '../src/client/cooperacion-view.js';

const password = 'synthetic-test-password-only';

function vistaBase(): WorldView {
  return {
    version: 10, sequence: 1, tick: 100, day: 1, phase: 'day', weather: 'clear', width: 40, height: 28,
    tiles: [{ x: 3, y: 4, terrain: 'soil', moisture: 0.5, vegetation: 0.2, food: 0.1, fertility: 0.7 }],
    people: [{
      id: 'p1', name: 'Ana', role: 'neighbor', x: 3, y: 4, color: '#a4805b', action: 'craft', reason: 'fabrica',
      energy: 0.8, hunger: 0.2, fatigue: 0.1, need: 'material', recentMemory: null, craftFocus: 'Fabricación',
      tecnicaVista: {
        recetas: [{ id: 7, generacion: 2, usada: 90, padres: [], pasos: [{ op: 'romper', texto: 'Romper' }] }],
        omitidas: 0,
        proceso: { tipo: 'craft', receta: 7, paso: 1, total: 3, desde: 80, pasos: [{ op: 'romper', texto: 'Romper' }], x: 3, y: 4 },
        intentos: 5,
      },
    }],
    animals: [{ id: 'a1', species: 'hare', x: 3, y: 4, action: 'graze', reason: 'pasta', hunger: 0.1, thirst: 0.1, energy: 0.9, fatigue: 0, health: 1, generation: 1, parents: [], genes: { speed: 1, perception: 1, metabolism: 1, carnivory: 0, waterEfficiency: 1, camouflage: 1 }, age: 20 }],
    structures: [{
      id: 's1', x: 3, y: 4, blueprintId: 'b1', name: 'Refugio', components: ['frame', 'roof'], condition: 0.9,
      water: 0, food: 0, uses: 1, builtAt: 10, builderId: 'p1', cells: [{ x: 3, y: 4 }],
      piezas: [{ x: 3, y: 4, rol: 'pieza', forma: 1, principal: 5, masa: 2, T: 290 }],
    }],
    places: [], events: [], memories: [],
    stats: {
      population: 1, meanEnergy: 0.8, meanHunger: 0.2, meanFatigue: 0.1, meanThirst: 0.1, materials: { wood: 0, stone: 0 },
      actions: { craft: 1 }, biomes: {}, features: {}, totals: { trade: 4, constructionHelp: 3, hunts: 2, cultivations: 1, cooperation: 9 },
      generations: {}, history: [], scope: 'active-regions', wildlife: {},
      freshWater: 0, cultivatedTiles: 0, trailTiles: 0,
    },
    chemistry: { formulas: [], totalFormulas: 2, totalLots: 3, maxTemperatureTier: 1, byOperator: { grind: 1, wash: 0, heat: 1, bind: 0 } },
    tecnicaMundo: { tick: 100, recetasRecordadas: 12, conRecetas: 4, procesosEnCurso: 2, intentos: 30, porGeneracion: [[2, 12]] },
    reacciones: [{ tick: 99, veces: 1, a: 5, b: 0, nivel: 1, lote: 42, x: 3, y: 4 }],
    reaccionObservada: { tick: 99, veces: 1, a: 5, b: 0, nivel: 1, lote: 42, x: 3, y: 4 },
  } as WorldView;
}

test('V26 A: agregado de técnica de mundo entero cuenta distintas, con recetas, procesos e intentos', () => {
  const tecnica: TecnicaPersona = {
    recetas: [{ id: 7, usada: 1, generacion: 2, padres: [], vector: [] }, { id: 8, usada: 2, generacion: 2, padres: [], vector: [] }],
    proceso: { tipo: 'craft', receta: 7, generacion: 2, padres: [], proceso: { lote: 1, pasos: [], i: 0, desde: 0, x: 5, y: 6 } },
    avanzadoEn: 0, intentos: 3, ultimoIntento: 0,
  };
  const otra: TecnicaPersona = { recetas: [{ id: 7, usada: 3, generacion: 2, padres: [], vector: [] }], proceso: null, avanzadoEn: 0, intentos: 2, ultimoIntento: 0 };
  const agg = agregadoTecnicaMundo([{ technology: { tecnica } }, { technology: { tecnica: otra } }, { technology: {} }], 500);
  assert.equal(agg.recetasRecordadas, 2, 'la receta 7 compartida cuenta una vez');
  assert.equal(agg.conRecetas, 2);
  assert.equal(agg.procesosEnCurso, 1);
  assert.equal(agg.intentos, 5);
  assert.deepEqual(agg.porGeneracion, [[2, 2]]);
  assert.equal(agg.tick, 500);
});

test('V26 A: ProcesoVisible lleva la celda del proceso y la reacción puede llevar la suya', () => {
  const tecnica: TecnicaPersona = {
    recetas: [], proceso: { tipo: 'research', receta: 9, generacion: 1, padres: [], proceso: { lote: 3, pasos: [{ op: 'calentar', hasta: { T: 400 } }], i: 0, desde: 10, x: 11, y: 12 } },
    avanzadoEn: 0, intentos: 1, ultimoIntento: 0,
  };
  const vista = resumenTecnica(tecnica);
  assert.equal(vista.proceso?.x, 11);
  assert.equal(vista.proceso?.y, 12);
});

test('V26 A: el historial de reacciones guarda las últimas 8, de reciente a antigua', () => {
  const arena = {} as Parameters<typeof anotarReaccionAplicada>[0];
  for (let i = 0; i < 10; i++) {
    anotarReaccionAplicada(arena, { a: i + 1, b: 0, nivelT: 1 } as Parameters<typeof anotarReaccionAplicada>[1], 1, 100 + i, i * 200);
  }
  const lista = reaccionesObservadasDe(arena);
  assert.equal(lista.length, 8);
  assert.equal(lista[0]?.tick, 1800);
  assert.equal(reaccionObservadaDe(arena)?.tick, 1800);
});

test('V26 A: reducir L1 conserva resumen de técnica sin pasos, L2 craftFocus + chemistry resumida + tecnicaMundo', () => {
  const vista = vistaBase();
  const l1 = reducir(1, vista) as unknown as WorldView;
  const p1 = l1.people[0]!;
  assert.equal(p1.craftFocus, 'Fabricación');
  assert.equal(p1.tecnicaVista?.recetas[0]?.id, 7);
  assert.equal(p1.tecnicaVista?.recetas[0]?.pasos, undefined, 'L1 no viaja los pasos de la receta');
  assert.equal(p1.tecnicaVista?.proceso?.tipo, 'craft');
  assert.deepEqual(p1.tecnicaVista?.proceso?.pasos, []);
  assert.equal((p1 as { energy?: number }).energy, undefined, 'L1 sigue sin telemetría corporal');

  const l2 = reducir(2, vista) as unknown as WorldView;
  assert.equal(l2.people[0]?.craftFocus, 'Fabricación', 'L2 conserva craftFocus');
  assert.equal(l2.chemistry?.totalFormulas, 2);
  assert.equal(l2.chemistry?.maxTemperatureTier, 1);
  assert.deepEqual(l2.chemistry?.formulas, [], 'L2 solo conserva el resumen de chemistry');
  assert.equal(l2.tecnicaMundo?.recetasRecordadas, 12);
  assert.equal(l2.stats?.totals.trade, 4, 'L2 conserva stats');
  assert.ok(l2.densidades?.some(d => (d.fauna?.hare ?? 0) === 1), 'L2 lleva densidad de fauna por chunk');

  const l4 = reducir(4, vista) as unknown as WorldView;
  assert.equal(l4.tecnicaMundo?.conRecetas, 4);
  assert.deepEqual(l4.tiles, []);
});

test('V26 A/B: el detalle L0 de una celda generaliza a fauna, obra y tesela', () => {
  const vista = vistaBase();
  const detalle = extraerDetalleCelda(vista, 3, 4);
  assert.equal(detalle.persona?.id, 'p1');
  assert.equal(detalle.animal?.id, 'a1');
  assert.equal(detalle.estructura?.id, 's1');
  assert.equal(detalle.tesela?.x, 3);
  assert.deepEqual(ventanaMinima(3.7, 4.2), { x: 3, y: 4, w: 1, h: 1 });

  const chunk = { nivel: 0 as const, paso: 4, epoca: 0, t0: 100, t1: 100, hayMas: false, baseFrame: vista, deltas: [] };
  const juicio = juzgarDetalleCelda(chunk, { epoca: 0, tick: 100, x: 3, y: 4 });
  assert.ok(juicio.ok && juicio.detalle.animal?.id === 'a1');
  assert.equal(juzgarDetalleCelda({ ...chunk, nivel: 2 as const }, { epoca: 0, tick: 100, x: 3, y: 4 }).ok, false);
});

test('V26 B: DatoAusente dice la causa y la línea de nivel declara qué conserva cada nivel', () => {
  assert.match(datoAusente('nivel-resumido', 'El cuerpo'), /data-dato-ausente="nivel-resumido"/);
  assert.match(datoAusente('ley-apagada'), /ley que lo produce está apagada/);
  assert.doesNotMatch(datoAusente('no-pedido'), />—</);
  assert.match(lineaNivel(2), /data-linea-nivel="L2"/);
  assert.match(lineaNivel(2, true), /detalle exacto de una celda/);
  assert.match(lineaNivel(2), /Sin cobertura L0/, 'sin cobertura no se promete el botón L0');
  assert.match(lineaNivel(3), /solo personas notables/);
  assert.match(lineaNivel(4), /sin personas ni fauna individuales/, 'L3 y L4 se distinguen');
  assert.equal(lineaNivel(0), '');
  assert.equal(lineaNivel(null), '');
});

test('V26 B: Oficios muestra tres bloques etiquetados por alcance y nunca un 0 de cámara como mundo', () => {
  const html = tecnicaGrabada(vistaBase(), null);
  assert.match(html, /data-oficios-alcance="mundo"/);
  assert.match(html, /data-oficios-alcance="tecnica-global"/);
  assert.match(html, /data-oficios-alcance="camara"/);
  assert.match(html, /12/, 'el agregado global se muestra en su bloque');
  assert.match(html, /data-reacciones/);
  const sinFichas = tecnicaGrabada({ ...vistaBase(), people: [], tecnicaMundo: undefined }, 2);
  assert.match(sinFichas, /data-tecnica-ausente|data-dato-ausente/);
});

test('V26 B: la reacción de una obra se busca en su huella, no se llama con undefined fijo', () => {
  const vista = vistaBase();
  assert.equal(reaccionDeObra(vista.structures![0]!, vista)?.lote, 42);
  assert.equal(reaccionDeObra({ ...vista.structures![0]!, x: 30, y: 30, cells: [{ x: 30, y: 30 }] }, vista), undefined);
});

test('V26 B: cooperación separa ayuda en obras de cazas', () => {
  const vista = vistaBase();
  const d = desglose(vista)!;
  assert.equal(d.ayudas, 3);
  const html = seccionJuntos(vista, []);
  assert.match(html, /histórico mixto/, 'el contador legado se rotula mixto, no como obra pura');
  assert.match(html, /data-together="caza"/);
  assert.match(html, /Cazas/);
});

test('V26 B: una placa cubre su celda y deja el frente abierto hasta una ruina registrada', () => {
  const s = vistaBase().structures![0]!;
  const pieza = { ...s.piezas![0]!, masa: 8, forma: codigoForma({ largo: 1, ancho: 1, grueso: 0.12, hueco: 0.25, filo: 0 }) };
  const obra = { ...s, piezas: [pieza], cells: [{ x: s.x, y: s.y }, { x: s.x + 1, y: s.y }] };
  const color = '#7a5d41', base = s.y * 16 + 13, centro = s.x * 16 + 8;
  const pintar = (condition: number, enRuinas?: true) => {
    const trazos: { x: number; y: number; w: number; h: number; color: string }[] = [];
    const g = {
      fillStyle: '',
      fillRect(x: number, y: number, w: number, h: number) {
        trazos.push({ x, y, w, h, color: this.fillStyle });
      },
    };
    const structure = {
      ...obra, condition,
      faseObra: { terminada: true, pendientes: [obra.cells[1]!], enRuinas },
    };
    paintStructureFromPieces(g as unknown as CanvasRenderingContext2D, structure, () => color);
    return { structure, trazos };
  };
  const cubierta = pintar(0.5);
  assert.ok(cubierta.trazos.some(t => t.color === color && t.w >= 12 && t.y <= base - 8));
  assert.ok(cubierta.trazos.every(t => t.x + t.w <= (s.x + 1) * 16), 'la celda pendiente queda libre');
  assert.equal(materialStructureAt(cubierta.structure, centro, base - 4), false, 'el alero deja el vano central abierto');
  assert.ok(pintar(0.1).trazos.some(t => t.color === color && t.y <= base - 8), 'el desgaste conserva la cubierta');
  const ruina = pintar(1, true);
  assert.ok(ruina.trazos.some(t => t.color === color));
  assert.ok(ruina.trazos.every(t => t.y > base - 8), 'la ruina explícita lleva sus piezas a ras de suelo');
});

test('V26 B: la cubierta reúne tramos portantes contiguos y deja libre el hueco de una obra en L', () => {
  const s = vistaBase().structures![0]!;
  const { x, y } = s;
  const pieza = { ...s.piezas![0]!, masa: 8, areaPortante: 1,
    forma: codigoForma({ largo: 1, ancho: 1, grueso: 0.6, hueco: 0.12, filo: 0 }) };
  const cells = [{ x, y }, { x: x + 1, y }, { x, y: y + 1 }];
  const obra = { ...s, condition: 0.8, cells, piezas: cells.map(cell => ({ ...pieza, ...cell })),
    faseObra: { terminada: true, pendientes: [] } };
  const { tramos, extent } = materialStructureGeometry(obra);
  assert.equal(tramos.length, 3, 'el grueso no excluye una pieza portante');
  assert.deepEqual(materialStructureGeometry({ ...obra, cells: undefined }).tramos, tramos,
    'una cinta anterior conserva las celdas registradas de cada pieza');
  assert.deepEqual(structureExtent(obra), extent);
  const [noroeste, noreste, suroeste] = tramos;
  assert.equal(noroeste!.techo.x + noroeste!.techo.w, noreste!.techo.x, 'plano superior continuo este-oeste');
  assert.equal(noroeste!.techo.y + noroeste!.techo.h, suroeste!.techo.y, 'plano superior continuo norte-sur');
  assert.equal(noroeste!.alero, null, 'la unión interior no tiene alero propio');
  assert.ok(noreste!.alero && noreste!.alero.h > 2, 'el canto de una pieza gruesa tiene profundidad visible');
  assert.equal(noroeste!.postes.length, 2, 'se marcan las esquinas del contorno, no la unión plana');
  const huecoX = (x + 1) * 16 + 8, huecoY = suroeste!.techo.y + 8;
  assert.equal(materialStructureAt(obra, huecoX, huecoY), false);
  assert.equal(materialStructureAt(obra, x * 16 + 8, huecoY), true);
  assert.equal(materialStructureAt(obra, x * 16 + 8, noroeste!.techo.y + 1), true, 'la cubierta elevada es seleccionable');

  const inutilizada = { ...obra, piezas: [{ ...pieza, areaPortante: 0 }] };
  assert.equal(materialStructureGeometry(inutilizada).tramos.length, 0, 'un cero medido prevalece sobre masa y forma');
  assert.equal(materialStructureGeometry(inutilizada).piezasBajas.length, 1);
  const desgastada = { ...obra, piezas: [{ ...pieza, areaPortante: 0.523 }] };
  const tramo = materialStructureGeometry(desgastada).tramos[0]!;
  assert.equal(tramo.techo.w, 12, 'la superficie portante medida reduce el ancho visible');
  assert.equal(tramo.techo.h, 12);
  assert.equal(materialStructureAt(desgastada, x * 16, tramo.techo.y + 1), false);
});

test('V26 B: el panorama distingue cubierta, obra en curso y ruina sin rellenar los huecos', () => {
  const s = vistaBase().structures![0]!;
  const { x, y } = s;
  const cells = [{ x, y }, { x: x + 1, y }, { x, y: y + 1 }];
  const forma = codigoForma({ largo: 1, ancho: 1, grueso: 0.6, hueco: 0, filo: 0 });
  const piezas = cells.map(cell => ({ ...s.piezas![0]!, ...cell, forma, masa: 8, areaPortante: 1 }));
  const color = '#887f76';
  const pintar = (obra: typeof s) => {
    const trazos: { x: number; y: number; w: number; h: number; color: string }[] = [];
    const g = {
      fillStyle: '',
      fillRect(x: number, y: number, w: number, h: number) {
        trazos.push({ x, y, w, h, color: this.fillStyle });
      },
    };
    paintStructureOverview(g as unknown as CanvasRenderingContext2D, obra, () => color);
    return trazos;
  };

  const faseObra = { terminada: true, pendientes: [] };
  const obra = { ...s, cells, piezas, faseObra };
  const completa = pintar(obra);
  const top = structureExtent(obra).top;
  assert.ok(completa.some(t => t.y === top && t.w >= 12 && t.color !== color), 'borde de contraste en la cubierta elevada');
  assert.ok(completa.some(t => t.y < y * 16 && t.w >= 10 && t.color === color), 'se lee la superficie de material');
  const huecoX = (x + 1) * 16 + 8, huecoY = top + 24;
  assert.ok(completa.every(t => t.color !== color || !(t.x <= huecoX && huecoX < t.x + t.w && t.y <= huecoY && huecoY < t.y + t.h)),
    'la cubierta de una obra en L no se convierte en rectángulo');
  const enCurso = pintar({ ...obra, faseObra: { ...faseObra, terminada: false } });
  const ruina = pintar({ ...obra, faseObra: { ...faseObra, enRuinas: true } });
  assert.ok(enCurso.some(t => t.color === color));
  assert.ok(enCurso.every(t => t.y >= y * 16 + 7));
  assert.ok(ruina.every(t => t.y >= y * 16 + 9));
  assert.deepEqual(pintar({ ...obra, piezas: [] }), []);
  assert.ok(pintar({ ...obra, piezas: [{ ...piezas[0]!, areaPortante: 0 }] }).every(t => t.y >= y * 16 + 7));
});

test('V26 B5: la reacción registra celda/rol al aplicar y el aire se ubica por página, sin escanear', () => {
  const arena = { muestra: (l: number) => ({ celda: l === 777 ? 256 + 5 : 258, rol: l === 777 ? Rol.Aire : Rol.Suelo }) } as never;
  anotarReaccionAplicada(arena, { a: 1, b: 0, nivelT: 1 } as never, 1, 42, 0);
  anotarReaccionAplicada(arena, { a: 2, b: 0, nivelT: 1 } as never, 1, 777, 200);
  const lista = reaccionesObservadasDe(arena);
  assert.equal(lista[1]?.celda, 258, 'celda registrada en el momento de aplicar');
  assert.equal(lista[1]?.rol, Rol.Suelo);
  const terreno = { paginaX: new Int32Array([0, 3]), paginaY: new Int32Array([0, 2]) };
  const suelo = ubicarReaccion(lista[1]!, terreno);
  assert.deepEqual([suelo.x, suelo.y, suelo.alcance], [3 * 16 + 2, 2 * 16 + 0, 'lote']);
  const aire = ubicarReaccion(lista[0]!, terreno);
  assert.deepEqual([aire.x, aire.y, aire.alcance], [48, 32, 'pagina'], 'el aire es la página entera, no una tesela arbitraria');
});

test('V26 B1: el detalle L0 verifica tipo e identidad y rechaza la tesela de fondo', () => {
  const vista = vistaBase();
  const chunk = { nivel: 0 as const, paso: 4, epoca: 0, t0: 100, t1: 100, hayMas: false, baseFrame: vista, deltas: [] };
  const otroAnimal = juzgarDetalleCelda(chunk, { epoca: 0, tick: 100, x: 3, y: 4, kind: 'animal', id: 'a-otro' });
  assert.equal(otroAnimal.ok, false, 'otro animal de la misma celda no es el detalle pedido');
  const bueno = juzgarDetalleCelda(chunk, { epoca: 0, tick: 100, x: 3, y: 4, kind: 'animal', id: 'a1' });
  assert.ok(bueno.ok && bueno.detalle.animal?.id === 'a1');
  const conFondo = { ...chunk, baseFrame: { ...vista, structures: [], teselasFondo: ['3,4'] } };
  const fondo = juzgarDetalleCelda(conFondo, { epoca: 0, tick: 100, x: 3, y: 4, kind: 'tile', id: 'tile:3,4' });
  assert.equal(fondo.ok, false);
  assert.equal(!fondo.ok && fondo.motivo, 'fondo', 'la tesela reconstruida desde el fondo no es detalle grabado');
});

test('V26 B3: la unión multi-dueño deduplica recetas y el vivo conserva la muestra 200 pasos', () => {
  const tecnica = (intentos: number, ...recetas: [id: number, generacion: number][]): TecnicaPersona => ({
    recetas: recetas.map(([id, generacion]) => ({ id, usada: 1, generacion, padres: [], vector: [] })),
    proceso: null, avanzadoEn: 0, intentos, ultimoIntento: 0,
  });
  const duenoA = { technology: { tecnica: tecnica(2, [101, 1]) } };
  const duenoB = { technology: { tecnica: tecnica(3, [101, 1], [202, 2]) } };
  const esperado = { tick: 1000, recetasRecordadas: 2, conRecetas: 2, procesosEnCurso: 0, intentos: 5,
    porGeneracion: [[1, 1], [2, 1]] };
  const parciales = structuredClone([parcialTecnicaMundo([duenoA]), parcialTecnicaMundo([duenoB])]);
  assert.deepEqual(reducirTecnicaMundo(parciales, 1000), esperado);

  const params = { ...DEFAULT_PARAMS, v23: { ...DEFAULT_PARAMS.v23, tecnica: true } };
  const origen = createWorld(42, params);
  const snapshot = (tick: number, tecnicas: TecnicaPersona[]) => {
    const people = tecnicas.map((t, i) => {
      const p = origen.people[i]!;
      return { ...p, technology: { ...p.technology, tecnica: t } };
    });
    const corte = { ...origen, tick, people };
    setParams(corte, params);
    vincularTecnicaDelCorte(corte, origen);
    return corte;
  };
  const inicial = tecnicaMundoDe(snapshot(1000, [duenoA.technology.tecnica, duenoB.technology.tecnica]));
  assert.deepEqual(inicial, esperado);
  const nueva = [tecnica(8, [303, 3])];
  assert.equal(tecnicaMundoDe(snapshot(1199, nueva)), inicial, 'entre cortes sobrevive la misma muestra');
  assert.deepEqual(tecnicaMundoDe(snapshot(1200, nueva)), {
    tick: 1200, recetasRecordadas: 1, conRecetas: 1, procesosEnCurso: 0, intentos: 8, porGeneracion: [[3, 1]],
  });
});

test('V26 B6: la fase de obra declara pendientes y solo se pintan las piezas colocadas', () => {
  const s = {
    ...vistaBase().structures![0]!,
    cells: [{ x: 3, y: 4 }, { x: 4, y: 4 }],
    obraMaterial: {
      piezas: [{ x: 3, y: 4, lote: 11 }],
      pendiente: { x: 4, y: 4, lote: 12, proceso: null, trabajoJ: 0 },
      agua: -1, comida: -1, terminada: false,
    },
  } as never;
  const fase = faseObraDe(s);
  assert.equal(fase?.terminada, false);
  assert.deepEqual(fase?.pendientes, [{ x: 4, y: 4 }]);
  const llamadas: string[] = [];
  const g = {
    set fillStyle(v: string) { llamadas.push(v); },
    fillRect(x: number, y: number, w: number, h: number) { llamadas.push(`rect:${x},${y},${w},${h}`); },
    beginPath() {}, moveTo() {}, lineTo() {}, closePath() {}, fill() {},
  } as unknown as CanvasRenderingContext2D;
  paintPiezasColocadas(g, { ...(s as object), piezas: [{ x: 3, y: 4, rol: 'pieza' as const, forma: 1, principal: 5, masa: 2, T: 290 }] } as never, () => '#7a5d41');
  const xs = llamadas.filter(l => l.startsWith('rect:')).map(l => Number(l.slice(5).split(',')[0]));
  assert.ok(xs.some(x => x >= 48 && x < 64), 'la pieza colocada se pinta en su celda (3*16)');
  assert.ok(!xs.some(x => x >= 64), 'la celda pendiente (4*16) no recibe pieza ni edificio');
});

test('V26 B4: el catálogo legado conserva «Pedir los pasos» junto a los bloques V26', () => {
  const html = recipeCard({ id: 'recipe-3', name: 'Romper 3', generation: 1, parents: [], capacities: {}, inventorId: null, tick: 1, uses: 0, usefulness: 0 } as never);
  assert.match(html, /Pedir los pasos/);
  assert.match(tecnicaGrabada(vistaBase(), null), /data-oficios-alcance="mundo"/);
});

async function agenciaFixture(t: { after: (f: () => unknown) => void }, opciones: { observerOnly?: boolean; agencyEnabled?: boolean }) {
  const dir = mkdtempSync(join(tmpdir(), 'carta-v26-'));
  const store = new Store(join(dir, 'world.sqlite'));
  const port = await freePort();
  const origin = `http://127.0.0.1:${port}`;
  const app = createApp({ store, password, origin, manual: true, seed: 42, ...opciones });
  app.server.listen(port, '127.0.0.1');
  await once(app.server, 'listening');
  t.after(async () => { await app.close(); store.close(); rmSync(dir, { recursive: true, force: true }); });
  const login = await fetch(origin + '/api/login', { method: 'POST', headers: { Origin: origin, 'Content-Type': 'application/json' }, body: JSON.stringify({ password }) });
  const cookie = login.headers.get('set-cookie')!.split(';')[0]!;
  const gesto = { id: 'v26-agencia-0001', kind: 'command', x: 20, y: 14, agentId: app.world.people[0]!.id, order: 'rest' };
  const enviar = (conCookie = true) => fetch(origin + '/api/gesture', {
    method: 'POST',
    headers: { Origin: origin, 'Content-Type': 'application/json', ...(conCookie ? { Cookie: cookie } : {}) },
    body: JSON.stringify(gesto),
  });
  return { app, origin, cookie, enviar };
}

test('V26 Q6B: sin agencia, el modo observador conserva el 410; con agencia autenticada, la orden pasa y sin sesión da 401', { timeout: 20_000 }, async t => {
  const sin = await agenciaFixture(t, { observerOnly: true });
  assert.deepEqual((await (await fetch(sin.origin + '/api/session', { headers: { Cookie: sin.cookie } })).json()),
    { authenticated: true, observerOnly: true });
  assert.equal((await sin.enviar()).status, 410, 'observer-only sin agencia sigue en 410');

  const con = await agenciaFixture(t, { observerOnly: true, agencyEnabled: true });
  const sesion = await (await fetch(con.origin + '/api/session', { headers: { Cookie: con.cookie } })).json();
  assert.equal(sesion.agencyEnabled, true, '/api/session expone agencyEnabled');
  assert.equal(sesion.observerOnly, true);
  assert.equal((await con.enviar(false)).status, 401, 'sin sesión sigue dando 401, no 410 ni 200');
  const pendiente = con.enviar();
  await new Promise(r => setTimeout(r, 30));
  con.app.stepOnce();
  const respuesta = await pendiente;
  assert.equal(respuesta.status, 200, await respuesta.clone().text());
  assert.equal((await respuesta.json()).accepted, true);
  assert.equal(con.app.world.people[0]?.controlMode, 'directed');
  // Devolver autonomía también es una orden válida en modo agencia.
  const auto = await (async () => {
    const p = fetch(con.origin + '/api/gesture', {
      method: 'POST', headers: { Origin: con.origin, Cookie: con.cookie, 'Content-Type': 'application/json' },
      body: JSON.stringify({ id: 'v26-agencia-0002', kind: 'command', x: 20, y: 14, agentId: con.app.world.people[0]!.id, order: 'auto' }),
    });
    await new Promise(r => setTimeout(r, 30));
    con.app.stepOnce();
    return p;
  })();
  assert.equal(auto.status, 200);
  assert.equal((await auto.json()).accepted, true);
  assert.equal(con.app.world.people[0]?.controlMode, 'auto');
});
