/**
 * V36: las señales de obra, carga, proceso, caza, vínculo y empedrado salen de datos físicos;
 * sin dato, sin masa o con proceso nulo no se inventa adorno.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import type { ChronicleEvent, PersonView, Tile } from '../src/shared/types.js';
import type { StructureView } from '../src/shared/life.js';
import type { ProcesoVisible } from '../src/shared/tecnica-visible.js';
import type { CuerpoVisible, LoteVisible } from '../src/shared/vistas-v23.js';
import { codigoForma } from '../src/shared/materia.js';
import { PRESET_SETTINGS } from '../src/client/graphics-settings.js';
import {
  AGUA_GUARDADA, COMIDA_GUARDADA, REPARACION, extentExistencias, nivelExistencias, paintCaballete, paintStructureFromPieces, paintStructureOverview,
  pieReparacion,
} from '../src/client/structure-art.js';
import {
  ACECHO, AYUDA_OBRA, BRASA, CHISPA_ROMPER, FARDO, GOTA_REMOJO, Landscape, VIRUTA_UNIR, claseVinculo, lineaDeCaza, nivelCarga, senalProceso,
} from '../src/client/landscape.js';
import { LOSA, losasEmpedrado, paintEmpedradoIncipiente, paintRoadTile, roadKind } from '../src/client/road-geology-art.js';

/* ------------------------------------------------------------------ */
/* Lienzo de prueba: raster final (el último relleno manda) y registro  */
/* ------------------------------------------------------------------ */

interface Lienzo { g: CanvasRenderingContext2D; px: Map<string, string>; colores: Set<string>; trazos: string[]; rellenos: string[] }
/** Cualquier método que el dibujo llame existe (no hace nada) salvo `fillRect`, que rasteriza, y `stroke`/`fill`, que se registran. */
function lienzo(): Lienzo {
  const px = new Map<string, string>(), colores = new Set<string>(), trazos: string[] = [], rellenos: string[] = [];
  const estado: Record<string, unknown> = { fillStyle: '', strokeStyle: '', globalAlpha: 1, lineWidth: 1 };
  const g = new Proxy(estado, {
    get(target, prop) {
      if (prop === 'fillRect') return (x: number, y: number, w: number, h: number) => {
        const color = String(target.fillStyle); colores.add(color);
        for (let row = Math.round(y); row < Math.round(y + h); row++) for (let col = Math.round(x); col < Math.round(x + w); col++) px.set(`${col},${row}`, color);
      };
      if (prop === 'stroke') return () => { trazos.push(String(target.strokeStyle)); };
      if (prop === 'strokeRect') return () => { trazos.push(String(target.strokeStyle)); };
      if (prop === 'fill') return () => { rellenos.push(String(target.fillStyle)); };
      if (prop in target) return target[prop as string];
      return () => undefined;
    },
    set(target, prop, value) { target[prop as string] = value; return true; },
  }) as unknown as CanvasRenderingContext2D;
  return { g, px, colores, trazos, rellenos };
}
const diferencia = (a: Map<string, string>, b: Map<string, string>) => [...new Set([...a.keys(), ...b.keys()])].filter(k => a.get(k) !== b.get(k)).length;
const cuenta = (px: Map<string, string>, color: string) => [...px.values()].filter(c => c === color).length;

/* ------------------------------------------------------------------ */
/* 1. Obras materiales V23: agua, despensa y reparación                 */
/* ------------------------------------------------------------------ */

const X = 6, Y = 5;
const celdas = [{ x: X, y: Y }, { x: X + 1, y: Y }, { x: X, y: Y + 1 }];
const pieza: LoteVisible = { x: X, y: Y, rol: 'pieza', principal: 5, masa: 8, T: 290, areaPortante: 1,
  forma: codigoForma({ largo: 1, ancho: 1, grueso: 0.6, hueco: 0.12, filo: 0 }) };
function obra(extra: Partial<StructureView> = {}): StructureView {
  return { id: 's1', x: X, y: Y, blueprintId: 'b', name: 'Refugio', components: ['frame', 'roof'], condition: .9, water: 0, food: 0, uses: 1,
    builtAt: 0, builderId: null, cells: celdas, piezas: celdas.map(c => ({ ...pieza, ...c })), faseObra: { terminada: true, pendientes: [] }, ...extra };
}
const pintarObra = (s: StructureView, vista = paintStructureFromPieces): Lienzo => { const l = lienzo(); vista(l.g, s, () => '#887f76'); return l; };

test('V36 obra: nivelExistencias es 0 sin dato o sin masa y crece con los kilos hasta saturar en 5', () => {
  for (const vacio of [undefined, 0, -3, Number.NaN, Number.POSITIVE_INFINITY]) assert.equal(nivelExistencias(vacio), 0);
  assert.equal(nivelExistencias(0.01), 1);
  const niveles = [1, 5, 20, 60, 500].map(nivelExistencias);
  assert.deepEqual([...niveles].sort((a, b) => a - b), niveles, 'monótono');
  assert.equal(niveles.at(-1), 5);
});

test('V36 obra: sin agua, sin comida y sin reparación la obra no lleva adornos de existencias', () => {
  const base = pintarObra(obra());
  for (const color of [AGUA_GUARDADA, COMIDA_GUARDADA, REPARACION]) assert.ok(!base.colores.has(color), `${color} sin dato`);
  // Un 0 o un dato inválido pinta exactamente lo mismo que nada.
  assert.equal(diferencia(base.px, pintarObra(obra({ water: 0, food: 0 })).px), 0);
  assert.equal(diferencia(base.px, pintarObra(obra({ water: Number.NaN, food: -2 })).px), 0);
  // Una obra en montaje no trae `reparando`: su andamio no se confunde con el caballete.
  assert.ok(!pintarObra(obra({ faseObra: { terminada: false, pendientes: [celdas[2]!] } })).colores.has(REPARACION));
});

test('V36 obra: el agua guardada pinta una tinaja con nivel proporcional a los kilos reales', () => {
  const base = pintarObra(obra()), poca = pintarObra(obra({ water: 2 })), mucha = pintarObra(obra({ water: 400 }));
  assert.ok(diferencia(base.px, poca.px) > 0);
  assert.ok(cuenta(poca.px, AGUA_GUARDADA) > 0, 'el agua se ve');
  assert.ok(cuenta(mucha.px, AGUA_GUARDADA) > cuenta(poca.px, AGUA_GUARDADA), 'más agua, más nivel');
  assert.ok(!poca.colores.has(COMIDA_GUARDADA), 'el agua no trae despensa');
  // En la fila delantera (y = Y + 1) y dentro de su planta: la tinaja se apoya en la obra.
  const filas = [...poca.px].filter(([, c]) => c === AGUA_GUARDADA).map(([k]) => Number(k.split(',')[1]));
  assert.ok(filas.every(y => y >= (Y + 1) * 16 && y < (Y + 2) * 16));
  assert.ok(pintarObra(obra({ water: 30 }), paintStructureOverview).colores.has(AGUA_GUARDADA), 'también en el panorama');
});

test('V36 obra: la comida guardada pinta una despensa ámbar proporcional, y sin comida no hay cesta', () => {
  const poca = pintarObra(obra({ food: 1 })), mucha = pintarObra(obra({ food: 300 }));
  assert.ok(cuenta(poca.px, COMIDA_GUARDADA) > 0);
  assert.ok(cuenta(mucha.px, COMIDA_GUARDADA) > cuenta(poca.px, COMIDA_GUARDADA));
  assert.ok(!poca.colores.has(AGUA_GUARDADA));
});

test('V36 obra: el caballete de la reparación cae en su celda y no va en el ráster de la obra', () => {
  const reparando = { x: X + 1, y: Y };
  const l = lienzo(); paintCaballete(l.g, reparando);
  const marcas = [...l.px].filter(([, c]) => c === REPARACION).map(([k]) => k.split(',').map(Number) as [number, number]);
  assert.ok(marcas.length >= 6);
  assert.ok(marcas.every(([x, y]) => x >= reparando.x * 16 && x < (reparando.x + 1) * 16 && y >= reparando.y * 16 && y < (reparando.y + 1) * 16),
    'el caballete cae en la celda que se repara');
  assert.equal(pieReparacion(reparando), reparando.y * 16 + 13, 'misma profundidad que el tramo de su fila');
  // El ráster de la obra no lo lleva (se ordena aparte); el desgaste tampoco lo inventa.
  assert.ok(!pintarObra(obra({ faseObra: { terminada: true, pendientes: [reparando], reparando } })).colores.has(REPARACION));
  assert.ok(!pintarObra(obra({ condition: .2 })).colores.has(REPARACION));
});

/* ------------------------------------------------------------------ */
/* Arnés del paisaje (sin DOM)                                          */
/* ------------------------------------------------------------------ */

function paisaje(extra: Record<string, unknown> = {}): any {
  const ctx = lienzo();
  return Object.assign(Object.create(Landscape.prototype), {
    canvas: { width: 0, height: 0 }, cam: { x: 10, y: 10, zoom: 32 }, cssW: 1280, cssH: 720, dpr: 1, modo: 'completo',
    graphicsSettings: { ...PRESET_SETTINGS.ultra }, reduceMotion: true, actionActive: false, effects: {}, drawCalls: 0,
    curr: { tick: 100, events: [], people: [], technology: undefined }, tileAt: () => undefined,
    carriedProducts: new Map(), secondaryProducts: new Map(), carriedWater: new Map(), prevPeople: new Map(), craftVisuals: new Map(),
    communityColors: new Map(), activeLayers: new Set(), senalesOficio: 0, labelCtx: ctx.g, overlay: ctx,
    spriteHits: 0, spriteDirect: 0, spriteFresh: 0, perf: { personSpriteBuilds: 0 }, ...extra,
  });
}
const cuerpo = (carga: number): CuerpoVisible => ({ masa: 60, masaAdulta: 60, reserva: .8, agua: .9, digestivo: 1, carga, T: 310, principal: 3 });
function persona(extra: Partial<PersonView> = {}): PersonView {
  return { id: 'p1', name: 'Ana', role: 'neighbor', x: 10, y: 10, color: '#c84', action: 'explore', reason: '', energy: .8, hunger: .2, fatigue: .1,
    need: '', recentMemory: null, ...extra } as PersonView;
}
const cuerpoRender = (view: PersonView) => ({ view, x: view.x, y: view.y, seed: 3, stride: 0, moving: false });

const empujar = (estructuras: StructureView[], limites: { x0: number; x1: number; y0: number; y1: number }) => {
  const r = paisaje({ selection: null, visibleStructures: 0 }), sprites: any[] = [];
  r.pushStructures(lienzo().g, { structures: estructuras }, sprites, limites);
  return sprites;
};

test('V36 obra: la reparación es un sprite a la profundidad de su celda, también al reconstruir una ruina', () => {
  const reparando = { x: X + 1, y: Y };
  for (const enRuinas of [undefined, true] as const) {
    const sprites = empujar([obra({ faseObra: { terminada: true, pendientes: [reparando], reparando, ...(enRuinas && { enRuinas }) } })], { x0: X - 2, x1: X + 4, y0: Y - 2, y1: Y + 4 });
    const caballete = sprites.find(sp => sp.reparacion);
    assert.ok(caballete, `caballete con enRuinas=${enRuinas}`);
    assert.deepEqual(caballete.reparacion, reparando);
    assert.equal(caballete.sortY, reparando.y * 16 + 13);
    assert.ok(sprites.indexOf(caballete) > sprites.findIndex(sp => sp.structureLayer), 'tras las capas: el orden estable lo deja sobre su fila');
  }
  assert.ok(!empujar([obra()], { x0: X - 2, x1: X + 4, y0: Y - 2, y1: Y + 4 }).some(sp => sp.reparacion), 'sin reparación, sin caballete');
  assert.ok(!empujar([obra({ faseObra: { terminada: true, pendientes: [], reparando: { x: X + 40, y: Y } } })], { x0: X - 2, x1: X + 4, y0: Y - 2, y1: Y + 4 })
    .some(sp => sp.reparacion), 'fuera de cámara no se emite');
});

test('V36 obra: el descarte por cámara cuenta la tinaja y la despensa de la fila delantera', () => {
  // Piezas solo en la fila Y; la fila delantera (Y + 1) aún sin pieza lleva la tinaja. Cámara solo sobre esa fila.
  const enFila = (extra: Partial<StructureView>) => obra({ piezas: [{ ...pieza, x: X, y: Y }, { ...pieza, x: X + 1, y: Y }], ...extra });
  const camara = { x0: X - 2, x1: X + 4, y0: Y + 1, y1: Y + 4 };
  assert.equal(empujar([enFila({})], camara).filter(sp => sp.structureLayer).length, 0, 'sin existencias la capa queda fuera de cámara');
  for (const extra of [{ water: 30 }, { food: 12 }]) {
    const sprites = empujar([enFila(extra)], camara).filter(sp => sp.structureLayer);
    assert.equal(sprites.length, 1, `con ${JSON.stringify(extra)} la capa delantera se emite`);
  }
  const caja = extentExistencias(enFila({ water: 30 }))!;
  assert.ok(caja.top >= (Y + 1) * 16 && caja.bottom <= (Y + 2) * 16, 'la caja está en la fila delantera');
  assert.equal(extentExistencias(enFila({ water: 0, food: 0 })), null);
});

/* ------------------------------------------------------------------ */
/* 2. Carga física a cuestas                                            */
/* ------------------------------------------------------------------ */

test('V36 carga: nivelCarga distingue 0, ligero (< 3 kg) y pesado (≥ 3 kg)', () => {
  for (const nada of [undefined, 0, -1, Number.NaN]) assert.equal(nivelCarga(nada), 0);
  assert.equal(nivelCarga(0.2), 1); assert.equal(nivelCarga(2.99), 1);
  assert.equal(nivelCarga(3), 2); assert.equal(nivelCarga(40), 2);
});

test('V36 carga: el habitante con kilos reales lleva fardo (ligero menor que pesado); sin carga, ninguno', () => {
  const pinta = (carga: number) => { const r = paisaje(), l = lienzo(); r.paintPerson(l.g, cuerpoRender(persona({ cuerpoVisto: cuerpo(carga) })), 100, 100, { step: 0, beat: 0 }); return l; };
  const sin = pinta(0), ligero = pinta(1.5), pesado = pinta(8);
  assert.equal(cuenta(sin.px, FARDO), 0, 'sin carga no se inventa un fardo');
  assert.ok(cuenta(ligero.px, FARDO) > 0);
  assert.ok(cuenta(pesado.px, FARDO) > cuenta(ligero.px, FARDO), 'el fardo pesado es mayor');
  assert.ok(diferencia(sin.px, ligero.px) > 0 && diferencia(ligero.px, pesado.px) > 0);
  // El lote químico legado ya pinta su mochila: el fardo no se duplica encima.
  const r = paisaje({ craftVisuals: new Map([['p1', { packTint: '#4466aa', lightPack: false, glint: false }]]) }), l = lienzo();
  r.paintPerson(l.g, cuerpoRender(persona({ cuerpoVisto: cuerpo(8) })), 100, 100, { step: 0, beat: 0 });
  assert.equal(cuenta(l.px, FARDO), 0);
});

test('V36 carga: la clave del sprite distingue sin carga, ligero y pesado y no crece con cada kilo', () => {
  const previo = (globalThis as any).document;
  (globalThis as any).document = { createElement: () => ({ width: 0, height: 0, getContext: () => lienzo().g }) };
  try {
    const r = paisaje();
    const dibuja = (carga: number) => r.drawPerson(lienzo().g, cuerpoRender(persona({ cuerpoVisto: cuerpo(carga) })), 0);
    for (const carga of [0, 1, 2.5, 3, 9, 40]) dibuja(carga);
    assert.equal(r.perf.personSpriteBuilds, 3, 'tres tallas: 0, ligero y pesado');
  } finally { (globalThis as any).document = previo; if (previo === undefined) Reflect.deleteProperty(globalThis, 'document'); }
});

/* ------------------------------------------------------------------ */
/* 3. Procesos técnicos V23                                             */
/* ------------------------------------------------------------------ */

const proceso = (op: ProcesoVisible['pasos'][number]['op'], extra: Partial<ProcesoVisible> = {}): ProcesoVisible => ({
  tipo: 'craft', receta: 7, paso: 1, total: 3, desde: 80, x: 10, y: 10,
  pasos: [{ op: 'romper', texto: 'Romper' }, { op, texto: op }, { op: 'unir', texto: 'Unir' }], ...extra,
});
const fuego: LoteVisible = { x: 10, y: 10, rol: 'fuego', forma: 0, principal: 2, masa: 1, T: 900 };
const siempre = () => true, nunca = () => false;

test('V36 proceso: senalProceso solo con un paso real; calentar exige calor real y mojar agua real', () => {
  const quien = { x: 10, y: 10 };
  assert.equal(senalProceso(null, quien, siempre, siempre), null);
  assert.equal(senalProceso(undefined, quien, siempre, siempre), null);
  assert.equal(senalProceso(proceso('calentar', { paso: 9 }), quien, siempre, siempre), null, 'un paso sin registro no se pinta');
  assert.equal(senalProceso(proceso('calentar'), quien, nunca, siempre), null, 'calentar esperando fuego: sin brasa');
  assert.deepEqual(senalProceso(proceso('calentar'), quien, siempre, nunca), { op: 'calentar', x: 10, y: 10, paso: 1, total: 3 });
  assert.equal(senalProceso(proceso('mojar'), quien, siempre, nunca), null, 'mojar sin agua: sin gota');
  assert.equal(senalProceso(proceso('mojar'), quien, nunca, siempre)?.op, 'mojar');
  for (const op of ['romper', 'unir'] as const) assert.equal(senalProceso(proceso(op), quien, nunca, nunca)?.op, op);
  assert.equal(senalProceso(proceso('romper', { x: 14, y: 10 }), quien, siempre, siempre), null, 'lejos de quien lo hace');
  assert.deepEqual(senalProceso(proceso('romper', { x: undefined, y: undefined }), { x: 4, y: 3 }, nunca, nunca), { op: 'romper', x: 4, y: 3, paso: 1, total: 3 },
    'sin celda grabada, la de quien trabaja');
});

test('V36 proceso: brasa solo al calentar junto a un fuego real; gota, chispas y virutas por operación; nada con proceso null', () => {
  const pinta = (tecnica: PersonView['tecnicaVista'], extra: Record<string, unknown> = {}) => {
    const r = paisaje(extra), l = lienzo(); r.drawProcesoTecnico(l.g, persona({ tecnicaVista: tecnica }), 0, 3); return l;
  };
  const tecnica = (p: ProcesoVisible | null) => ({ recetas: [], omitidas: 0, proceso: p, intentos: 1 });
  const conFuego = { curr: { tick: 1, events: [], lotes: [fuego] } };
  assert.equal(pinta(tecnica(null), conFuego).px.size, 0, 'proceso null: ni brasa ni chispas');
  assert.ok(pinta(tecnica(proceso('calentar')), conFuego).colores.has(BRASA));
  assert.equal(pinta(tecnica(proceso('calentar'))).px.size, 0, 'sin fuego en la celda no hay brasa');
  for (const T of [290, 1400]) {
    const objeto = { curr: { tick: 1, events: [], lotes: [{ ...fuego, rol: 'objeto', T }] } };
    assert.equal(pinta(tecnica(proceso('calentar')), objeto).px.size, 0, `un objeto a ${T} K sin fuego no es fuego`);
  }
  for (const op of ['mojar', 'romper', 'unir'] as const) assert.ok(!pinta(tecnica(proceso(op)), conFuego).colores.has(BRASA), `${op} no lleva brasa`);
  const casilla = (terrain: string, drinkingWater?: number) => ({ tileAt: (x: number, y: number) => ({ x, y, terrain, moisture: 1, vegetation: 0, food: 0, drinkingWater }) });
  assert.ok(pinta(tecnica(proceso('mojar')), casilla('meadow', .3)).colores.has(GOTA_REMOJO), 'vaso de tierra con agua');
  assert.equal(pinta(tecnica(proceso('mojar'))).px.size, 0, 'mojar en seco: nada');
  assert.equal(pinta(tecnica(proceso('mojar')), casilla('water', 0)).px.size, 0, 'el mar no es un vaso');
  assert.equal(pinta(tecnica(proceso('mojar')), casilla('water', 1)).px.size, 0, 'ni con agua potable informada');
  assert.equal(pinta(tecnica(proceso('mojar')), casilla('meadow', 0)).px.size, 0, 'vaso seco');
  assert.ok(pinta(tecnica(proceso('romper'))).colores.has(CHISPA_ROMPER));
  assert.ok(pinta(tecnica(proceso('unir'))).colores.has(VIRUTA_UNIR));
});

test('V36 proceso: con «reducir movimiento» la brasa queda quieta; con movimiento parpadea sin errores', () => {
  const view = persona({ tecnicaVista: { recetas: [], omitidas: 0, proceso: proceso('calentar'), intentos: 1 } });
  const curr = { tick: 1, events: [], lotes: [fuego] };
  const pinta = (reduceMotion: boolean, t: number) => { const r = paisaje({ curr, reduceMotion, actionActive: true }), l = lienzo(); r.drawProcesoTecnico(l.g, view, t, 3); return l.px; };
  assert.equal(diferencia(pinta(true, 0), pinta(true, 0.37)), 0);
  const fotogramas = [0, .17, .34].map(t => pinta(false, t));
  assert.ok(fotogramas.every(f => f.size > 0));
  assert.ok(diferencia(fotogramas[0]!, fotogramas[1]!) + diferencia(fotogramas[1]!, fotogramas[2]!) > 0, 'el parpadeo existe con movimiento');
});

test('V36 proceso: el efecto técnico restaura el estado del contexto de escena', () => {
  const llamadas: string[] = [];
  let fillStyle = '#123456';
  const pila: string[] = [];
  const g = { get fillStyle() { return fillStyle; }, set fillStyle(v: string) { fillStyle = v; }, fillRect() { llamadas.push('fillRect'); },
    save() { pila.push(fillStyle); llamadas.push('save'); }, restore() { fillStyle = pila.pop()!; llamadas.push('restore'); } } as unknown as CanvasRenderingContext2D;
  const r = paisaje({ curr: { tick: 1, events: [], lotes: [fuego] } });
  r.drawProcesoTecnico(g, persona({ tecnicaVista: { recetas: [], omitidas: 0, proceso: proceso('calentar'), intentos: 1 } }), 0, 3);
  assert.equal(llamadas[0], 'save'); assert.equal(llamadas.at(-1), 'restore');
  assert.equal(fillStyle, '#123456');
});

test('V36 proceso: el presupuesto acota las señales por fotograma y la capa Oficios sigue intacta', () => {
  const curr = { tick: 1, events: [], lotes: [fuego] };
  const r = paisaje({ curr }), l = lienzo();
  const view = persona({ tecnicaVista: { recetas: [], omitidas: 0, proceso: proceso('romper'), intentos: 1 } });
  for (let i = 0; i < 200; i++) r.drawProcesoTecnico(l.g, view, 0, i);
  assert.equal(r.senalesOficio, 48);
  const fuente = readFileSync(new URL('../src/client/landscape.ts', import.meta.url), 'utf8');
  assert.match(fuente, /if \(this\.activeLayers\.has\('oficios'\)\) for \(const p of people\)/);
});

test('V36 proceso: los puntos de progreso aparecen con el zoom suficiente y solo con proceso real', () => {
  const dibuja = (zoom: number, p: ProcesoVisible | null) => {
    const r = paisaje({ cam: { x: 10, y: 10, zoom }, curr: { tick: 100, events: [], lotes: [] } });
    const gente = [cuerpoRender(persona({ tecnicaVista: { recetas: [], omitidas: 0, proceso: p, intentos: 1 } }))];
    r.drawMarcadoresV26(gente);
    return r.overlay as Lienzo;
  };
  const cerca = dibuja(32, proceso('romper'));
  assert.ok(cerca.colores.has('#d9a441') && cerca.colores.has('#efe4c8'), 'paso hecho y paso actual');
  assert.equal(dibuja(12, proceso('romper')).px.size, 0, 'lejos no ensucia');
  assert.equal(dibuja(32, null).px.size, 0);
  assert.equal(dibuja(32, proceso('calentar')).px.size, 0, 'calentar sin fuego no muestra progreso como si ardiera');
});

/* ------------------------------------------------------------------ */
/* 4. Caza humana activa                                                */
/* ------------------------------------------------------------------ */

test('V36 caza: la línea de acecho exige caza activa con objetivo cercano y no encima', () => {
  assert.deepEqual(lineaDeCaza(persona({ action: 'hunt', target: { x: 13, y: 12 } })), { x: 13, y: 12 });
  assert.equal(lineaDeCaza(persona({ action: 'explore', target: { x: 13, y: 12 } })), null);
  assert.equal(lineaDeCaza(persona({ action: 'hunt' })), null);
  assert.equal(lineaDeCaza(persona({ action: 'hunt', target: { x: 10.4, y: 10.3 } })), null, 'en la misma celda');
  assert.equal(lineaDeCaza(persona({ action: 'hunt', target: { x: 21, y: 10 } })), null, 'más de 10 celdas');
  assert.equal(lineaDeCaza(persona({ action: 'hunt', target: { x: Number.NaN, y: 1 } })), null);
});

test('V36 caza: se traza en terracota con punta solo para quien caza; multitudes acotadas', () => {
  const traza = (gente: PersonView[]) => { const r = paisaje(); r.drawCazaHumana(gente.map(cuerpoRender)); return r.overlay as Lienzo; };
  const caza = traza([persona({ action: 'hunt', target: { x: 14, y: 11 } })]);
  assert.ok(caza.trazos.includes(ACECHO) && caza.rellenos.includes(ACECHO));
  const nada = traza([persona({ action: 'forage', target: { x: 14, y: 11 } }), persona({ id: 'p2', action: 'hunt' })]);
  assert.equal(nada.trazos.length + nada.rellenos.length, 0);
  const multitud = traza(Array.from({ length: 100 }, (_, i) => persona({ id: `p${i}`, action: 'hunt', target: { x: 14, y: 11 } })));
  assert.equal(multitud.rellenos.filter(c => c === ACECHO).length, 24);
});

/* ------------------------------------------------------------------ */
/* 5. Vínculos sociales reales y empedrado                              */
/* ------------------------------------------------------------------ */

const evento = (kind: ChronicleEvent['kind'], cause: string, extra: Partial<ChronicleEvent> = {}): ChronicleEvent =>
  ({ id: `e-${kind}-${cause.length}`, tick: 95, kind, actors: ['p1', 'p2'], text: '', cause, source: 'simulation', ...extra });

test('V36 vínculos: las causas que el motor emite siguen siendo las que el mapa reconoce', () => {
  const fuente = (ruta: string) => readFileSync(new URL(`../src/world/${ruta}`, import.meta.url), 'utf8');
  const sociedad = fuente('society.ts'), trueque = fuente('actuar/trueque.ts'), tecnica = fuente('technology.ts');
  assert.match(sociedad, /cause: `Estrategia \$\{opportunity\.kind\}; \$\{celdaAyuda \? 'celda de obra registrada; ' : ''\}/);
  assert.match(sociedad, /kind: 'supply' \| 'assist' \| 'teach' \| 'trade' \| 'tools' \| 'site'/);
  assert.match(sociedad, /'Confianza o apertura aprendida permiten coordinar el acceso; /);
  assert.match(trueque, /cause: '(?:Trueque físico entre dueños: c|C)ada lote salió de una carga y pagó el otro\./);
  assert.match(tecnica, /kind: 'learning', actors: \[teacher\.id, learner\.id\]/);
});

test('V36 vínculos: trueque, enseñanza, ayuda en obra y acuerdos se reconocen sin falsos positivos', () => {
  const resto = 'recursos o trabajo transferidos realmente; confianza reforzada y prácticas locales aproximadas.';
  assert.equal(claseVinculo(evento('cooperation', `Estrategia trade; ${resto}`)), 'trade');
  assert.equal(claseVinculo(evento('cooperation', `Estrategia tools; ${resto}`)), 'trade');
  assert.equal(claseVinculo(evento('cooperation', 'Cada lote salió de una carga y pagó el otro. Los materiales y su calor se conservaron.')), 'trade');
  assert.equal(claseVinculo(evento('cooperation', 'Trueque físico entre dueños: cada lote salió de una carga y pagó el otro. La materia y su calor se conservaron.')), 'trade');
  assert.equal(claseVinculo(evento('cooperation', 'TRUEQUE FÍSICO ENTRE DUEÑOS: x')), 'trade', 'sin distinguir mayúsculas');
  assert.equal(claseVinculo(evento('cooperation', `Estrategia teach; ${resto}`)), 'learning');
  assert.equal(claseVinculo(evento('learning', 'Transmisión por demostración cercana: quien enseña paga el trabajo.')), 'learning');
  assert.equal(claseVinculo(evento('cooperation', `Estrategia site; celda de obra registrada; ${resto}`)), 'site');
  assert.equal(claseVinculo(evento('cooperation', `Estrategia site; ${resto}`)), 'site');
  assert.equal(claseVinculo(evento('cooperation', 'Confianza o apertura aprendida permiten coordinar el acceso; el primero espera doce pasos y el recurso no aumenta.')), 'agreement');
  for (const k of ['supply', 'assist']) assert.equal(claseVinculo(evento('cooperation', `Estrategia ${k}; ${resto}`)), 'cooperate');
  assert.equal(claseVinculo(evento('conflict', 'Necesidades urgentes.')), 'conflict');
  assert.equal(claseVinculo(evento('care', 'x')), 'cooperate');
  assert.equal(claseVinculo(evento('meeting', 'x')), 'bond');
  // Sin falsos positivos: una palabra suelta no es un trueque ni una enseñanza.
  assert.equal(claseVinculo(evento('cooperation', 'Hablaron de un trueque y de Estrategia trade; más adelante.')), 'cooperate');
  for (const k of ['community', 'invention', 'death', 'ecology'] as const) assert.equal(claseVinculo(evento(k, 'Estrategia trade; x')), null);
});

test('V36 vínculos: el arco toma el glifo de su clase (trueque dorado, enseñanza cian) y el aprendiz por observación es el último actor', () => {
  const gente = [persona(), persona({ id: 'p2', x: 12, y: 10 }), persona({ id: 'p3', x: 11, y: 12 })].map(cuerpoRender);
  const arcos = (events: ChronicleEvent[]) => { const r = paisaje({ curr: { tick: 100, events, people: [] } }); r.drawSocialLinks(gente); return r.overlay as Lienzo; };
  assert.ok(arcos([evento('cooperation', 'Estrategia teach; x')]).colores.has('#8ce0e6'), 'enseñar dentro de cooperar es enseñanza');
  assert.ok(arcos([evento('cooperation', 'Cada lote salió de una carga y pagó el otro.')]).colores.has('#d9a441'), 'trueque de lotes (grabaciones previas)');
  assert.ok(arcos([evento('cooperation', 'Trueque físico entre dueños: cada lote salió de una carga.')]).colores.has('#d9a441'), 'trueque físico de F7');
  // El trueque manda sobre una cooperación más reciente del mismo par.
  const ambos = arcos([evento('cooperation', 'Trueque físico entre dueños: x', { tick: 90 }), evento('cooperation', 'Estrategia supply; x', { id: 'otro', tick: 99 })]);
  assert.ok(ambos.colores.has('#d9a441') && !ambos.colores.has('#b8e288'));
  const verde = arcos([evento('cooperation', 'Estrategia supply; x')]);
  assert.ok(verde.colores.has('#b8e288') && !verde.colores.has('#d9a441'));
  const observacion = arcos([evento('learning', 'p1 compartió', { actors: ['p1', 'p2', 'p3'] })]);
  assert.ok(observacion.trazos.includes('rgba(132,214,218,0.82)'));
  assert.equal(arcos([evento('cooperation', 'Estrategia trade; x', { tick: 10 })]).trazos.length, 0, 'un trueque viejo se apaga');
});

test('V36 vínculos: la ayuda en obra se traza hacia la celda acreditada, y sin celda registrada no se inventa', () => {
  const gente = [persona({ x: 10, y: 10 })].map(cuerpoRender);
  const marca = (cause: string, extra: Partial<ChronicleEvent> = {}) => {
    const r = paisaje({ curr: { tick: 100, events: [evento('cooperation', cause, { x: 11, y: 10, ...extra })], lotes: [] } });
    r.drawMarcadoresV26(gente); return r.overlay as Lienzo;
  };
  assert.equal(marca('Estrategia site; celda de obra registrada; x').trazos.filter(c => c === AYUDA_OBRA).length, 2, 'línea y celda');
  assert.equal(marca('Estrategia site; recursos o trabajo transferidos realmente.').trazos.length, 0);
  assert.equal(marca('Estrategia site; celda de obra registrada; x', { x: undefined, y: undefined }).trazos.length, 0);
  assert.equal(marca('Estrategia trade; x').trazos.length, 0);
});

const tesela = (extra: Partial<Tile> = {}): Tile => ({ x: 4, y: 5, terrain: 'meadow', moisture: .4, vegetation: .3, food: 0, ...extra });

test('V36 empedrado: las losas incipientes salen del empedrado medido y la calzada sigue mandando desde 0,5', () => {
  for (const nada of [undefined, 0, -1]) assert.equal(losasEmpedrado(tesela({ paved: nada })), 0);
  assert.equal(losasEmpedrado(tesela({ paved: .0001 })), 1);
  assert.equal(losasEmpedrado(tesela({ paved: .2 })), 2);
  assert.equal(losasEmpedrado(tesela({ paved: .49 })), 4);
  assert.equal(losasEmpedrado(tesela({ paved: .5 })), 0, 'desde 0,5 es calzada');
  assert.equal(losasEmpedrado(tesela({ paved: .3, terrain: 'water' })), 0);
  // El contrato V20 no cambia: con 0,3 de empedrado y tráfico sigue siendo senda.
  assert.equal(roadKind(tesela({ traffic: .8, paved: .3 })), 'dirt');
  const losas = (paved?: number) => { const l = lienzo(); paintEmpedradoIncipiente(l.g, tesela({ paved })); return l; };
  assert.equal(losas(undefined).px.size, 0);
  assert.equal(losas(.6).px.size, 0, 'la calzada la pinta paintRoadTile');
  assert.ok(cuenta(losas(.45).px, LOSA) > cuenta(losas(.05).px, LOSA));
  assert.ok([...losas(.3).px.keys()].every(k => { const [x, y] = k.split(',').map(Number); return x! >= 64 && x! < 80 && y! >= 80 && y! < 96; }), 'dentro de su casilla');
});

test('V36 empedrado: cada nivel añade una losa en un sitio propio, sin coincidir (incluida la casilla 2,38)', () => {
  const pinta = (x: number, y: number, paved: number) => { const l = lienzo(); paintEmpedradoIncipiente(l.g, tesela({ x, y, paved })); return l.px; };
  const casillas: Array<[number, number]> = [[2, 38], [4, 5], [0, 0], [-7, 13]];
  for (let x = 0; x < 12; x++) for (let y = 30; y < 42; y++) casillas.push([x, y]);
  for (const [x, y] of casillas) {
    const visibles = [.05, .2, .3, .45].map(p => [...pinta(x, y, p).values()].filter(c => c === LOSA || c === '#d2cbb8').length);
    assert.deepEqual(visibles, [8, 16, 24, 32], `casilla ${x},${y}: losas sin solaparse`);
  }
  const una = pinta(2, 38, .05), dos = pinta(2, 38, .2);
  assert.ok(diferencia(una, dos) >= 8, 'en 2,38 subir de 0,05 a 0,20 añade una losa distinguible');
});

test('V36 empedrado: la calzada proyecta la sombra de su bordillo y se distingue de la senda', () => {
  const calzada = lienzo(), senda = lienzo();
  assert.equal(paintRoadTile(calzada.g, tesela({ paved: .8 }), {}), 'paved');
  assert.equal(paintRoadTile(senda.g, tesela({ traffic: .8 }), {}), 'dirt');
  assert.ok(calzada.colores.has('rgba(40,34,26,.32)'), 'relieve del bordillo');
  assert.ok(!senda.colores.has('rgba(40,34,26,.32)') && !senda.colores.has(LOSA));
  assert.ok(diferencia(calzada.px, senda.px) > 60);
});
