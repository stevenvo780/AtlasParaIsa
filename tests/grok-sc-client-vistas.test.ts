/**
 * Vistas del cliente en esta visita: tarjetas y curvas, iconos, mapa de calor,
 * telemetría de la cinta, detalle L0, columnas de rendimiento, crónica, capas
 * del mapa y paneles flotantes. La suite es unitaria, determinista y no abre
 * un navegador: el DOM y el canvas se sustituyen en memoria y `globalThis`
 * vuelve a quedar como estaba al terminar cada prueba que lo toca.
 */
import test, { describe } from 'node:test';
import assert from 'node:assert/strict';
import { distribution, sparkline, statCard } from '../src/client/charts.js';
import { icons } from '../src/client/icons.js';
import {
  capasDeCalor,
  colorCalor,
  dibujarCalor,
  leyendaCalor,
  leyendaEnRango,
  posicionEnRampa,
  rangoRecibido,
  totalesPorRegion,
  valorCrudo,
  TITULOS,
} from '../src/client/calor.js';
import { bytesLegibles, firmaCinta, leerAlmacenCinta, renderCintaTelemetria } from '../src/client/cinta-telemetria.js';
import {
  DetalleCinta,
  ETIQUETA_DETALLE,
  TEXTO_AUSENTE,
  TEXTO_BUSCANDO,
  TEXTO_FONDO,
  TEXTO_PAUSA,
  TEXTO_RED,
  claveDetalle,
  juzgarDetalleCelda,
  juzgarL0,
  l0Cubre,
  pedidoChunk,
  personaDeDetalleExactoParaContexto,
  personaYaCompleta,
  sePuedePedir,
  ventanaMinima,
  type ContextoDetalle,
} from '../src/client/detalle-cinta.js';
import {
  proyeccionTexto,
  renderRendimiento,
  seccionCinta,
  seccionServidor,
  type EntradaRendimiento,
} from '../src/client/rendimiento-columnas.js';
import {
  CronicaBuffer,
  GRUPOS,
  clasificar,
  contadoresDe,
  esHito,
  filtrar,
  momento,
  quienCedio,
  resumenDesdeVisita,
  type GrupoCronica,
} from '../src/client/cronica.js';
import {
  CAPAS_V23,
  MAP_LAYER_CATALOG,
  activeLayersSummary,
  capasDelMapa,
  capasV23Disponibles,
  clearLayers,
  colorDeDueno,
  isMapLayerId,
  renderLayersPopoverHtml,
  toggleLayer,
  type CapaV23Id,
  type MapLayerId,
} from '../src/client/layers-control.js';
import {
  DEFAULT_HANDLE_SELECTOR,
  PANEL_BASE_Z_INDEX,
  PANEL_MIN_HEIGHT,
  PANEL_MIN_WIDTH,
  PANEL_MOBILE_MAX_WIDTH,
  PANEL_STORAGE_PREFIX,
  PanelManager,
  clampPanelRect,
  makeFloatingPanel,
  parseStoredRect,
  type FloatingPanel,
  type PanelRect,
} from '../src/client/panel-manager.js';
import type { LuzSalud, VistaMotor } from '../src/client/panel-motor.js';
import { CERO_LEGITIMO, NO_APLICA, cifraConResolucion, esc, number } from '../src/client/ui-catalog.js';
import type { ChunkResp } from '../src/shared/cinta.js';
import type { TapeClientDelta } from '../src/shared/tape-delta.js';
import type { ChronicleEvent, PersonView, RuntimeStats, Tile, WorldView } from '../src/shared/types.js';

/** Generador lineal congruente: mismas semillas, misma secuencia, sin `Math.random`. */
function lcg(semilla: number): () => number {
  let estado = semilla >>> 0;
  return () => {
    estado = (Math.imul(1664525, estado) + 1013904223) >>> 0;
    return estado / 4294967296;
  };
}

/** Sustituye globales y los deja como estaban, también si `run` lanza. */
async function conGlobales(
  aplicar: (ops: { definir: (clave: string, valor: unknown) => void; borrar: (clave: string) => void }) => void,
  run: (ops: { definir: (clave: string, valor: unknown) => void; borrar: (clave: string) => void }) => Promise<void> | void,
): Promise<void> {
  const previos = new Map<string, PropertyDescriptor | undefined>();
  const recordar = (clave: string): void => {
    if (!previos.has(clave)) previos.set(clave, Object.getOwnPropertyDescriptor(globalThis, clave));
  };
  const ops = {
    definir: (clave: string, valor: unknown): void => {
      recordar(clave);
      Object.defineProperty(globalThis, clave, { configurable: true, writable: true, value: valor });
    },
    borrar: (clave: string): void => {
      recordar(clave);
      Reflect.deleteProperty(globalThis, clave);
    },
  };
  aplicar(ops);
  try {
    await run(ops);
  } finally {
    for (const [clave, desc] of previos) {
      if (desc) Object.defineProperty(globalThis, clave, desc);
      else Reflect.deleteProperty(globalThis, clave);
    }
  }
}

function tesela(x: number, y: number, extra: Partial<Tile> = {}): Tile {
  return { x, y, terrain: 'soil', moisture: 0.2, vegetation: 0.3, food: 0.4, ...extra };
}

function persona(id: string, extra: Partial<PersonView> = {}): PersonView {
  return {
    id, name: 'Ana', role: 'neighbor', x: 3.2, y: 4.8, color: '#a4805b', action: 'rest', reason: 'descansa',
    energy: 0.4, hunger: 0.2, fatigue: 0.1, need: 'Descanso', recentMemory: null, ...extra,
  };
}

function marco(tick: number, people: PersonView[] = [], extra: Partial<WorldView> = {}): WorldView {
  return {
    version: 1, sequence: tick, tick, day: 1, phase: 'day', weather: 'clear', width: 8, height: 8,
    tiles: [], people, places: [], events: [], memories: [], ...extra,
  };
}

function delta(tick: number, peoplePatch: TapeClientDelta['peoplePatch']): TapeClientDelta {
  return { tick, sequence: tick, day: 1, phase: 'day', weather: 'clear', peoplePatch };
}

function trozo(extra: Partial<ChunkResp> = {}): ChunkResp {
  return {
    nivel: 0, paso: 1, epoca: 2, t0: 0, t1: 40, hayMas: false, deltas: [],
    baseFrame: marco(12, [persona('ana', { energy: 0.87, hunger: 0 })]), ...extra,
  };
}

function contexto(parcial: Partial<ContextoDetalle> = {}): ContextoDetalle {
  return {
    id: 'ana', x: 3.2, y: 4.8, tick: 12, cabezal: 12, epoca: 2, nivel: 1, completa: false,
    niveles: [{ nivel: 0, t0: 0, t1: 40, fotogramas: 4 }], ...parcial,
  };
}

function vista(parcial: Partial<WorldView>): WorldView {
  return {
    version: 1, sequence: 1, tick: 0, day: 1, phase: 'day', weather: 'clear', width: 2, height: 2,
    tiles: [], people: [], places: [], events: [], memories: [], ...parcial,
  };
}

/** `WorldStats` es enorme; la crónica solo lee `totals`. */
function statsDe(totals: Record<string, number>): NonNullable<WorldView['stats']> {
  return { totals } as unknown as NonNullable<WorldView['stats']>;
}

function completa(parcial: Partial<WorldView> = {}): WorldView {
  return vista({
    tick: 3000,
    discoveredChunks: 4,
    stats: statsDe({ births: 10, conflicts: 1 }),
    demography: { deaths: 3, causes: {}, recent: [] },
    technology: { dynamics: { recipes: 7 } } as WorldView['technology'],
    ...parcial,
  });
}

function comunidad(name: string, formedAt: number): NonNullable<WorldView['communities']>[number] {
  return {
    id: name, name, x: 0, y: 0, color: '#345', members: [], memberCount: 1,
    culture: { sharing: 0.5, stewardship: 0.5, openness: 0.5 }, formedAt, cooperation: 0, disputes: 0,
  };
}

function episodio(id: string, tick: number, kind: ChronicleEvent['kind'], text = 'texto'): ChronicleEvent {
  return { id, tick, kind, actors: ['Ana', 'Bo'], text, cause: 'c', source: 'simulation' };
}

function animalEn(id: string, x: number, y: number): NonNullable<WorldView['animals']>[number] {
  return { id, x, y } as NonNullable<WorldView['animals']>[number];
}

function estructuraEn(id: string, x: number, y: number): NonNullable<WorldView['structures']>[number] {
  return { id, x, y, cells: [{ x, y }] } as NonNullable<WorldView['structures']>[number];
}

const FASES: RuntimeStats['fases'] = {
  maintainRegions: 0.2, ecologia: 3, kernel: 1, fauna: 2, personas: 4, encuentros: 0.5, demografia: 0.2,
  comunidades: 0.1, reproduccion: 0.3, checkpoint: 0.4, muestreo: 0.2, save: 1, broadcast: 0.3,
};

function runtime(parcial: Partial<RuntimeStats> = {}): RuntimeStats {
  return {
    stepMs: 18.25, p95StepMs: 22.5, projectionMs: 0.57, snapshotBytes: 2048, activeTiles: 12,
    processRssMiB: 256.5, tickHz: 9, fraccionSerial: 0.08, fases: FASES, motorActivo: true, ...parcial,
  };
}

const motorQuieto: VistaMotor = {
  fuente: 'nada', hzFuente: 'motor.hz', gpuPercepcion: null, gpuFuente: 'health.gpuPercepcion',
  tick: null, hz: null, hzObjetivo: null, diasPorMinuto: null, retraso: null, hilos: null, ocupacion: null,
  ocupacionMedia: null, desequilibrio: null, esperaBarreraMs: null, fases: [], tarjetas: [], tarjetasConocidas: false,
  intentos: null, rechazados: null, migraciones: null, saltados: null, recargas: null, servidor: null,
};

const luzQuieta: LuzSalud = { estado: 'sin-dato', valor: 'sin dato', motivo: 'MOTIVO-PRUEBA' };

function htmlRendimiento(parcial: Partial<EntradaRendimiento> = {}): string {
  return renderRendimiento({
    enVivo: false, sello: '<i data-sello="1"></i>', motor: motorQuieto, luz: luzQuieta, runtime: undefined,
    grabada: false, cinta: '<i data-cinta="1"></i>', navegador: '<i data-nav="1"></i>', ...parcial,
  });
}

interface Trazo { x: number; y: number; w: number; h: number; color: string }

function lienzo(): { ctx: CanvasRenderingContext2D; trazos: Trazo[] } {
  const trazos: Trazo[] = [];
  let fillStyle = '';
  const ctx = {
    get fillStyle(): string { return fillStyle; },
    set fillStyle(valor: string) { fillStyle = valor; },
    fillRect(x: number, y: number, w: number, h: number): void {
      trazos.push({ x, y, w, h, color: fillStyle });
    },
  };
  return { ctx: ctx as unknown as CanvasRenderingContext2D, trazos };
}

function rgbaDe(hex: string, alpha: number): string {
  const r = parseInt(hex.slice(1, 3), 16);
  const g = parseInt(hex.slice(3, 5), 16);
  const b = parseInt(hex.slice(5, 7), 16);
  return `rgba(${r},${g},${b},${alpha})`;
}

function hoja(): { el: HTMLElement; leer: () => { html: string; hidden: boolean; focos: number }; activarFoco: (dentro: boolean) => void } {
  const estado = { html: '', hidden: true, focos: 0, dentro: false };
  const el = {
    get hidden(): boolean { return estado.hidden; },
    set hidden(valor: boolean) { estado.hidden = valor; },
    get innerHTML(): string { return estado.html; },
    set innerHTML(valor: string) { estado.html = valor; },
    ownerDocument: { get activeElement(): unknown { return estado.dentro ? {} : null; } },
    contains: (): boolean => estado.dentro,
    querySelector: (sel: string): { focus: () => void } | null => (
      sel === '[data-detalle-cinta-ver]' && estado.html.includes('data-detalle-cinta-ver')
        ? { focus: () => { estado.focos += 1; } }
        : null
    ),
    parentElement: null,
  };
  return {
    el: el as unknown as HTMLElement,
    leer: () => ({ html: estado.html, hidden: estado.hidden, focos: estado.focos }),
    activarFoco: (dentro: boolean) => { estado.dentro = dentro; },
  };
}

describe('iconos', () => {
  test('cada icono es un SVG de 24 con trazo currentColor y sin script', () => {
    const claves = ['leaf', 'book', 'star', 'sound', 'arrow', 'focus'] as const;
    assert.deepEqual(Object.keys(icons), [...claves]);
    const vistos = new Set<string>();
    for (const clave of claves) {
      const svg = icons[clave];
      assert.equal(vistos.has(svg), false, clave);
      vistos.add(svg);
      assert.ok(svg.startsWith('<svg') && svg.endsWith('</svg>'), clave);
      assert.ok(svg.includes('viewBox="0 0 24 24"'), clave);
      assert.ok(svg.includes('fill="none"'), clave);
      assert.ok(svg.includes('aria-hidden="true"'), clave);
      assert.ok(svg.includes('stroke="currentColor"'), clave);
      assert.ok(svg.includes('stroke-width="1.5"'), clave);
      assert.equal(svg.includes('<script'), false, clave);
    }
    assert.ok(icons.focus.includes('<circle'));
    assert.ok(icons.leaf.includes('M19 4'));
    assert.ok(icons.arrow.includes('M4 12h15'));
  });
});

describe('gráficas', () => {
  test('statCard escapa el texto, marca «—» y solo con la bandera trata el cero como dato', () => {
    assert.equal(
      statCard('A & B', '3', 'n < 2', 'acento'),
      `<article class="stat-card acento"><span>${esc('A & B')}</span><strong>${esc('3')}</strong><small>${esc('n < 2')}</small></article>`,
    );
    assert.equal(statCard('L', '1', 'n').includes('class="stat-card "'), true);
    const guion = statCard('L', '—', 'nota', '', true);
    assert.ok(guion.includes(NO_APLICA));
    assert.equal(guion.includes(CERO_LEGITIMO), false);
    assert.ok(statCard('L', '0', 'nota', '', true).includes(CERO_LEGITIMO));
    const ceroPlano = statCard('L', '0', 'nota');
    assert.equal(ceroPlano.includes(CERO_LEGITIMO), false);
    assert.equal(ceroPlano.includes(NO_APLICA), false);
    assert.ok(statCard('L', '1', 'O\'Brien "x"').includes('&#39;') && statCard('L', '1', 'O\'Brien "x"').includes('&quot;'));
  });

  test('sparkline vacío, un punto, rango fijo y descarte de no finitos', () => {
    const vacio = sparkline([], 'A <t>', 'u');
    assert.ok(vacio.includes('Todavía no hay muestras de esta serie.'));
    assert.ok(vacio.includes(esc('A <t>')));
    assert.equal(vacio.includes('A <t>'), false);
    const filtrado = sparkline([{ tick: Number.NaN, value: 1 }, { tick: 1, value: Number.POSITIVE_INFINITY }], 'Serie', 'u');
    assert.ok(filtrado.includes('Todavía no hay muestras'));
    const uno = sparkline([{ tick: 4, value: 0 }], 'Serie', 'u');
    assert.ok(uno.includes('points="140.00,84.00"'));
    assert.ok(uno.includes('cx="140.00"'));
    assert.ok(uno.includes('cy="84.00"'));
    assert.ok(uno.includes('1 muestra'));
    assert.equal(uno.includes('muestras'), false);
    assert.ok(uno.includes('pasos 4 a 4'));
    const curva = sparkline([{ tick: 0, value: 0 }, { tick: 10, value: 10 }], 'Altura', 'm');
    assert.ok(curva.includes('points="8.00,84.00 272.00,14.91"'));
    assert.ok(curva.includes('2 muestras'));
    assert.ok(curva.includes(`Último valor ${number(10, 2)} m`));
    assert.ok(curva.includes(`>${esc(number(10, 1))}<small>`));
    const mismoPaso = sparkline([{ tick: 5, value: 0 }, { tick: 5, value: 1 }], 'Serie', 'u');
    assert.ok(mismoPaso.includes('points="8.00,84.00 8.00,14.91"'));
    const tope = sparkline([{ tick: 0, value: 50 }], 'Serie', 'u', [0, 10]);
    assert.ok(tope.includes('points="140.00,8.00"'));
    const suelo = sparkline([{ tick: 0, value: -4 }], 'Serie', 'u', [0, 10]);
    assert.ok(suelo.includes('points="140.00,84.00"'));
  });

  test('sparkline se queda con las últimas 96 muestras y mantiene la curva dentro del lienzo', () => {
    const puntos = Array.from({ length: 100 }, (_, i) => ({ tick: i, value: i }));
    const html = sparkline(puntos, 'Serie', 'u');
    assert.match(html, /96 muestras/);
    assert.match(html, /pasos 4 a 99/);
    assert.doesNotMatch(html, /pasos 0 a/);
    const coords = /points="([^"]+)"/.exec(html)?.[1]?.split(' ') ?? [];
    assert.equal(coords.length, 96);
    for (const par of coords) {
      const [x, y] = par.split(',').map(Number);
      assert.ok(x !== undefined && y !== undefined && x >= 8 && x <= 272 && y >= 8 && y <= 84);
    }
  });

  test('distribution ordena de mayor a menor, ignora no finitos y no estira por debajo de 1', () => {
    assert.equal(distribution(undefined, {}, 'u'), '<p class="stats-empty">Aún no hay datos registrados.</p>');
    assert.equal(distribution({}, { a: 'A' }, 'u'), '<p class="stats-empty">Aún no hay datos registrados.</p>');
    assert.equal(distribution({ a: -1, b: Number.NaN }, { a: 'A' }, 'u'), '<p class="stats-empty">Aún no hay datos registrados.</p>');
    const html = distribution({ b: 2, a: 4, z: 0 }, { a: 'Alfa', b: 'Beta <' }, 'kg');
    const fila = (etiqueta: string, valor: number, ancho: string): string =>
      `<div class="distribution-row"><div><span>${etiqueta}</span><strong>${esc(number(valor, 1))}<small>kg</small></strong></div><span class="distribution-track" aria-hidden="true"><i style="width:${ancho}"></i></span></div>`;
    assert.equal(html, `<div class="distribution">${fila('Alfa', 4, '100.00%')}${fila('Beta &lt;', 2, '50.00%')}${fila('z', 0, '0.00%')}</div>`);
    assert.equal(html.includes('Beta <'), false);
    const chico = distribution({ a: 0.5 }, {}, 'u');
    assert.ok(chico.includes('width:50.00%'));
    assert.ok(chico.includes(`>${esc(number(0.5, 1))}<small>`));
    const empate = distribution({ a: 2, b: 2 }, { a: 'Alfa', b: 'Beta' }, 'u');
    assert.ok(empate.indexOf('Alfa') < empate.indexOf('Beta'));
  });
});

describe('mapa de calor', () => {
  test('el catálogo, los títulos y los extremos de la rampa son los de cada capa', () => {
    assert.deepEqual([...capasDeCalor], ['comida', 'vegetacion', 'agua', 'fertilidad', 'madera', 'caminos']);
    const extremos: Record<(typeof capasDeCalor)[number], [string, string]> = {
      comida: ['#241c14', '#d6a82e'],
      vegetacion: ['#182418', '#4ec460'],
      agua: ['#121e2e', '#3c96e0'],
      fertilidad: ['#281c12', '#d48430'],
      madera: ['#1e1610', '#a8763e'],
      caminos: ['#221e1a', '#e2c478'],
    };
    for (const capa of capasDeCalor) {
      assert.equal(colorCalor(capa, 0), extremos[capa][0]);
      assert.equal(colorCalor(capa, 1), extremos[capa][1]);
      assert.equal(colorCalor(capa, -4), extremos[capa][0]);
      assert.equal(colorCalor(capa, 8), extremos[capa][1]);
      assert.equal(TITULOS[capa].length > 0, true);
      const leyenda = leyendaCalor(capa);
      assert.equal(leyenda.titulo, TITULOS[capa]);
      assert.deepEqual(leyenda.paradas.map(p => p.etiqueta), ['nulo', 'escaso', 'moderado', 'abundante', 'máximo']);
      assert.deepEqual(leyenda.paradas.map(p => p.valor), [0, 0.25, 0.5, 0.75, 1]);
      assert.deepEqual(leyenda.paradas.map(p => p.color), [0, 0.25, 0.5, 0.75, 1].map(t => colorCalor(capa, t)));
    }
    assert.equal(colorCalor('comida', 0.5), '#7d6221');
    assert.equal(colorCalor('comida', 0.25), '#513f1b');
  });

  test('los canales de la rampa no bajan al subir el valor', () => {
    const rgb = (hex: string): [number, number, number] => [
      parseInt(hex.slice(1, 3), 16), parseInt(hex.slice(3, 5), 16), parseInt(hex.slice(5, 7), 16),
    ];
    for (const capa of capasDeCalor) {
      let previo = rgb(colorCalor(capa, 0));
      for (let paso = 1; paso <= 20; paso += 1) {
        const actual = rgb(colorCalor(capa, paso / 20));
        assert.ok(actual[0] >= previo[0] && actual[1] >= previo[1] && actual[2] >= previo[2], capa);
        previo = actual;
      }
    }
  });

  test('valorCrudo lee la tesela y capa los caminos en 0..1', () => {
    const base = tesela(0, 0, { food: 0.2, vegetation: 0.3, drinkingWater: 0.4, fertility: 0.5, wood: 6, traffic: 0.2, paved: 0.2 });
    assert.equal(valorCrudo(base, 'comida'), 0.2);
    assert.equal(valorCrudo(base, 'vegetacion'), 0.3);
    assert.equal(valorCrudo(base, 'agua'), 0.4);
    assert.equal(valorCrudo(base, 'fertilidad'), 0.5);
    assert.equal(valorCrudo(base, 'madera'), 6);
    assert.ok(Math.abs(valorCrudo(base, 'caminos') - 0.24) < 1e-12);
    const vacia = tesela(1, 1);
    assert.equal(valorCrudo(vacia, 'agua'), 0);
    assert.equal(valorCrudo(vacia, 'madera'), 0);
    assert.equal(valorCrudo(vacia, 'caminos'), 0);
    assert.equal(valorCrudo(tesela(0, 0, { food: -0.2 }), 'comida'), -0.2);
    assert.equal(valorCrudo(tesela(0, 0, { traffic: 1, paved: 1 }), 'caminos'), 1);
    assert.equal(valorCrudo(tesela(0, 0, { traffic: 1, paved: 0 }), 'caminos'), 0.7);
    assert.equal(valorCrudo(tesela(0, 0, { traffic: 0, paved: 1 }), 'caminos'), 0.5);
  });

  test('posicionEnRampa estira el rango recibido y, si es plano, usa la cota', () => {
    const rango = { min: 0.1, max: 0.3 };
    assert.ok(Math.abs(posicionEnRampa(0.2, 'comida', rango) - 0.5) < 1e-12);
    assert.equal(posicionEnRampa(0.1, 'comida', rango), 0);
    assert.equal(posicionEnRampa(0.3, 'comida', rango), 1);
    assert.equal(posicionEnRampa(0.4, 'comida', null), 0.4);
    assert.equal(posicionEnRampa(0.4, 'comida'), 0.4);
    assert.equal(posicionEnRampa(6, 'madera'), 0.5);
    assert.equal(posicionEnRampa(0.5, 'comida', { min: 1, max: 1 }), 0.5);
    assert.equal(posicionEnRampa(0.5, 'comida', { min: 0, max: 1e-9 }), 0.5);
    assert.ok(posicionEnRampa(0.5, 'comida', { min: 1, max: 1 + 1e-9 }) < 0);
    assert.ok(posicionEnRampa(2, 'comida', { min: 0, max: 1 }) === 2);
    const ancho = posicionEnRampa(0.2, 'comida', { min: 0, max: 1e-9 + 1e-12 });
    assert.ok(ancho > 1);
  });

  test('dibujarCalor pinta un rectángulo por tesela, estira el rango y no baja de 1 px', () => {
    const { ctx, trazos } = lienzo();
    dibujarCalor(ctx, [tesela(3, 5, { food: 1 }), tesela(1, 2, { food: 0 })], 'comida', { x0: 1, y0: 2, tileSize: 10, scale: 1.5 }, 0.4, { min: 0, max: 1 });
    assert.deepEqual(trazos[0], { x: 30, y: 45, w: 15, h: 15, color: rgbaDe(colorCalor('comida', 1), 0.4) });
    assert.deepEqual(trazos[1], { x: 0, y: 0, w: 15, h: 15, color: rgbaDe(colorCalor('comida', 0), 0.4) });
    const suave = lienzo();
    dibujarCalor(suave.ctx, [tesela(0, 0, { food: 0.2 })], 'comida', { x0: 0, y0: 0, tileSize: 8, scale: 1 });
    assert.equal(suave.trazos[0]?.color, rgbaDe(colorCalor('comida', 0.2), 0.55));
    const estirado = lienzo();
    dibujarCalor(estirado.ctx, [tesela(0, 0, { food: 0.2 })], 'comida', { x0: 0, y0: 0, tileSize: 8, scale: 1 }, 0.55, { min: 0.1, max: 0.3 });
    assert.equal(estirado.trazos[0]?.color, rgbaDe(colorCalor('comida', 0.5), 0.55));
    const minimo = lienzo();
    dibujarCalor(minimo.ctx, [tesela(4, 4, { food: 0.5 })], 'comida', { x0: 0, y0: 0, tileSize: 0.2, scale: 2 });
    dibujarCalor(minimo.ctx, [tesela(4, 4, { food: 0.5 })], 'comida', { x0: 0, y0: 0, tileSize: 10, scale: -2 });
    assert.equal(minimo.trazos[0]?.w, 1);
    assert.equal(minimo.trazos[1]?.w, 1);
    assert.equal(minimo.trazos[0]?.x, 4);
    const vacio = lienzo();
    dibujarCalor(vacio.ctx, [], 'agua', { x0: 0, y0: 0, tileSize: 10, scale: 1 });
    assert.equal(vacio.trazos.length, 0);
  });

  test('totalesPorRegion suma por bloque y conserva el total', () => {
    const grupo = [
      tesela(-1, -1, { food: 0.25 }), tesela(-16, -16, { food: 0.25 }),
      tesela(-17, 16, { food: 0.5 }), tesela(16, 0, { food: 0.25 }),
      tesela(0, 0, { food: 0.25 }), tesela(15, 15, { food: 0.25 }),
    ];
    const mapa = totalesPorRegion(grupo, 'comida');
    assert.equal(mapa.get('-1:-1'), 0.5);
    assert.equal(mapa.get('0:0'), 0.5);
    assert.equal(mapa.get('-2:1'), 0.5);
    assert.equal(mapa.get('1:0'), 0.25);
    assert.equal(totalesPorRegion([tesela(5, -3, { food: 1 })], 'comida', 0).get('Infinity:-Infinity'), 1);
    const rnd = lcg(77);
    const muchas: Tile[] = [];
    for (let i = 0; i < 30; i += 1) {
      muchas.push(tesela(Math.floor(rnd() * 80) - 20, Math.floor(rnd() * 80) - 20, {
        food: rnd(), wood: rnd() * 12, traffic: rnd(), paved: rnd(), vegetation: rnd(), drinkingWater: rnd(), fertility: rnd(),
      }));
    }
    for (const capa of capasDeCalor) {
      let acumulado = 0;
      for (const valor of totalesPorRegion(muchas, capa, 16).values()) acumulado += valor;
      let esperado = 0;
      for (const tile of muchas) esperado += valorCrudo(tile, capa);
      assert.ok(Math.abs(acumulado - esperado) < 1e-8, capa);
    }
  });

  test('rangoRecibido y leyendaEnRango dicen el mínimo y el máximo de lo recibido', () => {
    assert.equal(rangoRecibido([], 'comida'), null);
    assert.equal(rangoRecibido([tesela(0, 0, { food: Number.NaN })], 'comida'), null);
    assert.deepEqual(rangoRecibido([tesela(0, 0, { food: Number.NaN }), tesela(1, 0, { food: 0.2 }), tesela(2, 0, { food: 0.8 })], 'comida'), { min: 0.2, max: 0.8 });
    assert.deepEqual(rangoRecibido([tesela(0, 0, { wood: 3 })], 'madera'), { min: 3, max: 3 });
    const vacia = leyendaEnRango('comida', null);
    assert.deepEqual(vacia.paradas, []);
    assert.equal(vacia.nota, 'Sin casillas recibidas en esta vista.');
    assert.equal(vacia.titulo, 'Comida');
    const plana = leyendaEnRango('comida', { min: 0.25, max: 0.25 });
    assert.equal(plana.paradas.length, 1);
    assert.equal(plana.paradas[0]?.etiqueta, '25 %');
    assert.equal(plana.paradas[0]?.color, colorCalor('comida', posicionEnRampa(0.25, 'comida')));
    assert.equal(plana.nota, 'Todo lo que ves tiene el mismo valor.');
    const comida = leyendaEnRango('comida', { min: 0.1, max: 0.3 });
    assert.deepEqual(comida.paradas.map(p => p.etiqueta), ['10 %', '15 %', '20 %', '25 %', '30 %']);
    assert.deepEqual(comida.paradas.map(p => p.color), [0, 0.25, 0.5, 0.75, 1].map(t => colorCalor('comida', t)));
    assert.equal(comida.nota, 'La rampa se estira entre el mínimo y el máximo de lo que ves.');
    assert.equal(leyendaEnRango('agua', { min: 0, max: 0.5 }).paradas.at(-1)?.etiqueta, `${(0.5).toLocaleString('es-CO', { maximumFractionDigits: 2 })} u.`);
    assert.equal(leyendaEnRango('madera', { min: 0, max: 12 }).paradas.at(-1)?.etiqueta, `${(12).toLocaleString('es-CO', { maximumFractionDigits: 1 })} u.`);
    assert.equal(leyendaEnRango('caminos', { min: 0, max: 1 }).paradas[2]?.etiqueta, '50 %');
    assert.equal(leyendaEnRango('fertilidad', { min: 0, max: 1 }).titulo, 'Fertilidad');
  });
});

describe('telemetría de la cinta', () => {
  test('bytesLegibles elige la unidad binaria y los decimales', () => {
    assert.equal(bytesLegibles(0), `${number(0)} B`);
    assert.equal(bytesLegibles(-8), `${number(0)} B`);
    assert.equal(bytesLegibles(1023), `${number(1023)} B`);
    assert.equal(bytesLegibles(1024), `${number(1, 2)} KiB`);
    assert.equal(bytesLegibles(1536), `${number(1.5, 2)} KiB`);
    assert.equal(bytesLegibles(10 * 1024), `${number(10, 1)} KiB`);
    assert.equal(bytesLegibles(100 * 1024), `${number(100)} KiB`);
    assert.equal(bytesLegibles(377 * 1024 * 1024), `${number(377)} MiB`);
    assert.equal(bytesLegibles(1024 ** 2), `${number(1, 2)} MiB`);
    assert.equal(bytesLegibles(50 * 1024 ** 3), `${number(50, 1)} GiB`);
    assert.equal(bytesLegibles(1024 ** 4), `${number(1, 2)} TiB`);
    assert.equal(bytesLegibles(1024 ** 5), `${number(1024)} TiB`);
  });

  test('leerAlmacenCinta exige tamaño y tope, y omite opcionales mal formados', () => {
    assert.equal(leerAlmacenCinta(null), null);
    assert.equal(leerAlmacenCinta(undefined), null);
    assert.equal(leerAlmacenCinta({}), null);
    assert.equal(leerAlmacenCinta({ bytes: 1 }), null);
    assert.equal(leerAlmacenCinta({ bytes: -1, topeBytes: 10 }), null);
    assert.equal(leerAlmacenCinta({ bytes: Number.NaN, topeBytes: 1 }), null);
    assert.deepEqual(leerAlmacenCinta({ bytes: 0, topeBytes: 0, niveles: [] }), { bytes: 0, topeBytes: 0, niveles: [] });
    assert.deepEqual(leerAlmacenCinta({ bytes: 0, topeBytes: 1, niveles: [] }), { bytes: 0, topeBytes: 1, niveles: [] });
    const sucio = {
      bytes: 5, topeBytes: 50,
      niveles: [
        { nivel: 2, bytes: 8, fotogramas: 1 },
        { nivel: 0, bytes: 3, fotogramas: 4 },
        { nivel: 9, bytes: 1, fotogramas: 1 },
        { nivel: 1, bytes: -2, fotogramas: 1 },
        { nivel: 1.5, bytes: 1, fotogramas: 1 },
        null,
        { nivel: 3, bytes: 0, fotogramas: 0 },
      ],
      paginasDormidas: -1, formatoColumnar: 'si', bloqueL0: 0, cuantizada: 1,
    } as unknown as Parameters<typeof leerAlmacenCinta>[0];
    assert.deepEqual(leerAlmacenCinta(sucio), {
      bytes: 5, topeBytes: 50,
      niveles: [
        { nivel: 0, bytes: 3, fotogramas: 4 },
        { nivel: 2, bytes: 8, fotogramas: 1 },
        { nivel: 3, bytes: 0, fotogramas: 0 },
      ],
    });
    assert.deepEqual(leerAlmacenCinta({
      bytes: 1, topeBytes: 2, niveles: [], paginasDormidas: 0, formatoColumnar: false, bloqueL0: 4, cuantizada: false,
    }), {
      bytes: 1, topeBytes: 2, niveles: [], paginasDormidas: 0, formatoColumnar: false, bloqueL0: 4, cuantizada: false,
    });
  });

  test('renderCintaTelemetria omite lo que no vino y no pinta niveles en compacta', () => {
    assert.equal(
      renderCintaTelemetria(null),
      '<div class="cinta-telemetria" data-cinta-telemetria="sin-dato"><p class="stats-note">La cinta aún no informó su tamaño.</p></div>',
    );
    const vacio = leerAlmacenCinta({ bytes: 0, topeBytes: 0, niveles: [{ nivel: 1, paso: 32, t0: 0, t1: 1, bytes: 0, fotogramas: 1 }] });
    assert.deepEqual(vacio, { bytes: 0, topeBytes: 0, niveles: [{ nivel: 1, bytes: 0, fotogramas: 1 }] });
    const htmlTope = renderCintaTelemetria(vacio);
    assert.equal(htmlTope.includes('%'), false);
    assert.ok(htmlTope.includes('data-cero-legitimo="true"'));
    assert.ok(htmlTope.includes('data-nivel="1"'));
    const cero = leerAlmacenCinta({ bytes: 0, topeBytes: 100, niveles: [] });
    const htmlCero = renderCintaTelemetria(cero);
    assert.ok(htmlCero.includes('data-cero-legitimo="true"'));
    assert.ok(htmlCero.includes('data-cinta-tamano'));
    assert.ok(htmlCero.includes(cifraConResolucion(0, 1, '%')));
    const mitad = leerAlmacenCinta({
      bytes: 50, topeBytes: 100,
      niveles: [
        { nivel: 0, paso: 4, t0: 0, t1: 4, bytes: 10, fotogramas: 1 },
        { nivel: 2, paso: 300, t0: 0, t1: 4, bytes: 40, fotogramas: 3 },
      ],
      paginasDormidas: 0, formatoColumnar: true, bloqueL0: 1, cuantizada: false,
    });
    const completo = renderCintaTelemetria(mitad, 'completa');
    assert.ok(completo.includes(`${bytesLegibles(50)} / ${bytesLegibles(100)} · ${cifraConResolucion(50, 0, '%')}`));
    assert.ok(completo.includes('data-cinta-niveles'));
    assert.ok(completo.includes('data-nivel="0"'));
    assert.ok(completo.includes('>n0</b>'));
    assert.ok(completo.includes('1 fotograma'));
    assert.ok(completo.includes('3 fotogramas'));
    assert.ok(completo.includes('Páginas dormidas'));
    assert.ok(completo.includes('data-cero-legitimo="true"'));
    assert.ok(completo.includes('Sí (fmt=col)'));
    assert.ok(completo.includes('1 fotograma'));
    assert.ok(completo.includes('>No</strong>'));
    const compacta = renderCintaTelemetria(mitad, 'compacta');
    assert.equal(compacta.includes('data-cinta-niveles'), false);
    assert.ok(compacta.includes('data-cinta-telemetria="compacta"'));
    const poco = leerAlmacenCinta({ bytes: 5, topeBytes: 1000, niveles: [] });
    const htmlPoco = renderCintaTelemetria(poco);
    const uso = 5 / 1000;
    assert.ok(htmlPoco.includes(cifraConResolucion(uso * 100, 1, '%')));
    assert.equal(htmlPoco.includes('data-cero-legitimo'), false);
  });

  test('firmaCinta cambia con el estado y con cualquier campo pintado', () => {
    assert.equal(firmaCinta(null, 'ok'), 'sin|ok');
    assert.equal(firmaCinta(undefined, undefined), 'sin|');
    assert.equal(firmaCinta(null, 'error'), 'sin|error');
    const base = leerAlmacenCinta({ bytes: 10, topeBytes: 100, niveles: [{ nivel: 1, paso: 1, t0: 0, t1: 1, bytes: 4, fotogramas: 2 }] });
    const otroOrden = leerAlmacenCinta({
      bytes: 10, topeBytes: 100,
      niveles: [
        { nivel: 2, paso: 1, t0: 0, t1: 1, bytes: 8, fotogramas: 1 },
        { nivel: 0, paso: 1, t0: 0, t1: 1, bytes: 3, fotogramas: 4 },
      ],
    });
    const mismo = leerAlmacenCinta({
      bytes: 10, topeBytes: 100,
      niveles: [
        { nivel: 0, paso: 1, t0: 0, t1: 1, bytes: 3, fotogramas: 4 },
        { nivel: 2, paso: 1, t0: 0, t1: 1, bytes: 8, fotogramas: 1 },
      ],
    });
    assert.equal(firmaCinta(base, 'ok'), firmaCinta(base, 'ok'));
    assert.notEqual(firmaCinta(base, 'ok'), firmaCinta(base, 'error'));
    assert.equal(firmaCinta(otroOrden, 'ok'), firmaCinta(mismo, 'ok'));
    const conCero = leerAlmacenCinta({ bytes: 10, topeBytes: 100, niveles: [], paginasDormidas: 0 });
    const sinCampo = leerAlmacenCinta({ bytes: 10, topeBytes: 100, niveles: [] });
    assert.notEqual(firmaCinta(conCero, 'ok'), firmaCinta(sinCampo, 'ok'));
    assert.equal(firmaCinta(sinCampo, 'ok'), firmaCinta({ bytes: 10, topeBytes: 100, niveles: [], paginasDormidas: undefined }, 'ok'));
  });
});

describe('detalle de la cinta', () => {
  test('personaYaCompleta, l0Cubre, ventanaMinima, pedidoChunk y claveDetalle', () => {
    assert.equal(personaYaCompleta(null), false);
    assert.equal(personaYaCompleta(undefined), false);
    assert.equal(personaYaCompleta({}), false);
    assert.equal(personaYaCompleta({ energy: 0, hunger: 0 }), true);
    assert.equal(personaYaCompleta({ energy: Number.NaN, hunger: 1 }), false);
    assert.equal(personaYaCompleta({ energy: Number.POSITIVE_INFINITY, hunger: 1 }), false);
    const niveles = [{ nivel: 0 as const, t0: 0, t1: 10, fotogramas: 2 }, { nivel: 1 as const, t0: 0, t1: 40, fotogramas: 8 }];
    assert.equal(l0Cubre(niveles, 0), true);
    assert.equal(l0Cubre(niveles, 10), true);
    assert.equal(l0Cubre(niveles, 5.5), true);
    assert.equal(l0Cubre(niveles, -1), false);
    assert.equal(l0Cubre(niveles, 10.1), false);
    assert.equal(l0Cubre([{ nivel: 0, t0: 0, t1: 10, fotogramas: 0 }], 5), false);
    assert.equal(l0Cubre([{ nivel: 1, t0: 0, t1: 10, fotogramas: 4 }], 5), false);
    assert.equal(l0Cubre([], 5), false);
    assert.equal(l0Cubre([{ nivel: 0, t0: 20, t1: 30, fotogramas: 1 }, { nivel: 0, t0: 0, t1: 10, fotogramas: 1 }], 5), false);
    assert.deepEqual(ventanaMinima(3.2, 4.8), { x: 3, y: 4, w: 1, h: 1 });
    assert.deepEqual(ventanaMinima(-0.1, 0), { x: -1, y: 0, w: 1, h: 1 });
    assert.deepEqual(ventanaMinima(-10_000_000, 0), { x: -10_000_000, y: 0, w: 1, h: 1 });
    assert.equal(ventanaMinima(-10_000_000.1, 0), null);
    assert.deepEqual(ventanaMinima(9_999_999.9, 9_999_999.9), { x: 9_999_999, y: 9_999_999, w: 1, h: 1 });
    assert.equal(ventanaMinima(10_000_000, 0), null);
    assert.equal(ventanaMinima(Number.NaN, 0), null);
    assert.equal(ventanaMinima(1, Number.POSITIVE_INFINITY), null);
    assert.equal(ventanaMinima(1e16, 0), null);
    assert.deepEqual(pedidoChunk(contexto()), { n: 1, nivel: 0, epoca: 2, t: 12, x: 3, y: 4, w: 1, h: 1 });
    assert.equal(pedidoChunk(contexto({ x: Number.NaN })), null);
    assert.equal(pedidoChunk(contexto({ epoca: -1 })), null);
    assert.equal(pedidoChunk(contexto({ epoca: 1.5 })), null);
    assert.equal(pedidoChunk(contexto({ tick: -1 })), null);
    assert.equal(pedidoChunk(contexto({ tick: 1.2 })), null);
    assert.equal(claveDetalle({ epoca: 2, tick: 12, id: 'ana' }), '2:12:ana');
    assert.equal(claveDetalle({ epoca: 2, tick: 12, id: 'ana', instancia: 'mundo-a' }), 'mundo-a:2:12:ana');
    assert.equal(claveDetalle({ epoca: 2, tick: 12, id: 'ana', kind: 'person', x: 3.9, y: 4.1 }), '2:12:ana');
    assert.equal(claveDetalle({ epoca: 2, tick: 12, id: 'zorro', kind: 'animal', x: 3.9, y: 4.1, instancia: 'm' }), 'm:2:12:zorro:animal:3:4');
    assert.equal(claveDetalle({ epoca: 2, tick: 12, id: 'suelo', kind: 'tile', x: 1.2, y: 8.9 }), '2:12:suelo:tile:1:8');
  });

  test('sePuedePedir exige nivel resumido, cabezal, cobertura y, si es persona, ficha incompleta', () => {
    assert.equal(sePuedePedir(null), false);
    assert.equal(sePuedePedir(contexto()), true);
    assert.equal(sePuedePedir(contexto({ nivel: null })), false);
    assert.equal(sePuedePedir(contexto({ nivel: 0 })), false);
    assert.equal(sePuedePedir(contexto({ nivel: 2 })), true);
    assert.equal(sePuedePedir(contexto({ completa: true })), false);
    assert.equal(sePuedePedir(contexto({ completa: true, kind: 'animal' })), true);
    assert.equal(sePuedePedir(contexto({ completa: true, kind: 'tile' })), true);
    assert.equal(sePuedePedir(contexto({ cabezal: 11 })), false);
    assert.equal(sePuedePedir(contexto({ id: '' })), false);
    assert.equal(sePuedePedir(contexto({ niveles: [{ nivel: 1, t0: 0, t1: 40, fotogramas: 1 }] })), false);
    assert.equal(sePuedePedir(contexto({ x: Number.NaN })), false);
  });

  test('juzgarL0 acepta el tick exacto, conserva el cero y rechaza con el motivo justo', () => {
    const exacta = persona('ana', { energy: 0, hunger: 0 });
    const base = juzgarL0(trozo({ baseFrame: marco(12, [exacta]) }), { epoca: 2, tick: 12, id: 'ana' });
    assert.equal(base.ok && base.persona, exacta);
    const previa = persona('ana', { energy: 0.2, hunger: 0.4, fatigue: 0.33 });
    const salto = delta(12, { upserts: [{ id: 'ana', _p: 1, energy: 0.87, hunger: 0 }], removed: [] });
    const llegado = juzgarL0(trozo({ baseFrame: marco(10, [previa]), deltas: [salto] }), { epoca: 2, tick: 12, id: 'ana' });
    assert.equal(llegado.ok, true);
    if (llegado.ok) {
      assert.equal(llegado.persona.energy, 0.87);
      assert.equal(llegado.persona.hunger, 0);
      assert.equal(llegado.persona.fatigue, 0.33);
    }
    const desordenado = juzgarL0(trozo({
      baseFrame: marco(10, [previa]),
      deltas: [delta(12, { upserts: [{ id: 'ana', _p: 1, energy: 0.5, hunger: 0.1 }], removed: [] }), delta(11, { upserts: [{ id: 'ana', _p: 1, fatigue: 0.9 }], removed: [] })],
    }), { epoca: 2, tick: 12, id: 'ana' });
    assert.equal(desordenado.ok && desordenado.persona.energy, 0.5);
    assert.equal(desordenado.ok && desordenado.persona.fatigue, 0.9);
    assert.deepEqual(juzgarL0(trozo({ baseFrame: marco(11, [exacta]), deltas: [delta(13, { upserts: [], removed: [] })] }), { epoca: 2, tick: 12, id: 'ana' }), { ok: false, motivo: 'cercano' });
    assert.deepEqual(juzgarL0(trozo({ baseFrame: marco(13, [exacta]) }), { epoca: 2, tick: 12, id: 'ana' }), { ok: false, motivo: 'cercano' });
    assert.deepEqual(juzgarL0(trozo({ baseFrame: marco(10.5, [exacta]) }), { epoca: 2, tick: 12, id: 'ana' }), { ok: false, motivo: 'cercano' });
    assert.deepEqual(juzgarL0(trozo({ nivel: 1 }), { epoca: 2, tick: 12, id: 'ana' }), { ok: false, motivo: 'nivel' });
    assert.deepEqual(juzgarL0(trozo({ epoca: 9 }), { epoca: 2, tick: 12, id: 'ana' }), { ok: false, motivo: 'epoca' });
    assert.deepEqual(juzgarL0(trozo({ baseFrame: undefined }), { epoca: 2, tick: 12, id: 'ana' }), { ok: false, motivo: 'podado' });
    assert.deepEqual(juzgarL0(trozo(), { epoca: 2, tick: 12, id: 'otra' }), { ok: false, motivo: 'ausente' });
    assert.deepEqual(juzgarL0(trozo({ baseFrame: marco(12, [persona('ana', { hunger: undefined })]) }), { epoca: 2, tick: 12, id: 'ana' }), { ok: false, motivo: 'ausente' });
    const ajeno = trozo({ baseFrame: { ...marco(12, [exacta]), instanceId: 'otro' } });
    assert.deepEqual(juzgarL0(ajeno, { epoca: 2, tick: 12, id: 'ana', instancia: 'mia' }), { ok: false, motivo: 'instancia' });
    assert.equal(juzgarL0(trozo(), { epoca: 2, tick: 12, id: 'ana', instancia: 'mia' }).ok, true);
    const roto = juzgarL0(trozo({
      baseFrame: marco(10, [previa]),
      deltas: [{ tick: 12, sequence: 12, day: 1, phase: 'day', weather: 'clear', peoplePatch: { upserts: [], removed: undefined as unknown as string[] } }],
    }), { epoca: 2, tick: 12, id: 'ana' });
    assert.deepEqual(roto, { ok: false, motivo: 'cercano' });
  });

  test('juzgarDetalleCelda distingue fondo, obra, fauna y tesela grabada', () => {
    const sustancias = [{ id: 'agua' }] as unknown as WorldView['sustancias'];
    const lotes = [{ id: 'lote' }] as unknown as WorldView['lotes'];
    const blueprints = [{ id: 'plano' }] as unknown as WorldView['blueprints'];
    const frame = marco(12, [persona('ana', { x: 2.2, y: 3.4 })], {
      tiles: [tesela(2, 3, { food: 0.8 })],
      animals: [animalEn('zorro', 2.2, 3.1), animalEn('liebre', 2.4, 3.2)],
      structures: [estructuraEn('muro', 2, 3), estructuraEn('puente', 2, 3)],
      sustancias, lotes, blueprints,
    });
    const animal = juzgarDetalleCelda(trozo({ baseFrame: frame }), { epoca: 2, tick: 12, x: 2.8, y: 3.9, id: 'zorro', kind: 'animal' });
    assert.equal(animal.ok, true);
    if (animal.ok) {
      assert.equal(animal.detalle.animal && animal.detalle.animal.id, 'zorro');
      assert.equal(animal.detalle.sustancias, sustancias);
      assert.equal(animal.detalle.lotes, lotes);
      assert.equal(animal.detalle.blueprints, blueprints);
    }
    assert.deepEqual(juzgarDetalleCelda(trozo({ baseFrame: frame }), { epoca: 2, tick: 12, x: 2, y: 3, id: 'oso', kind: 'animal' }), { ok: false, motivo: 'ausente' });
    const obra = juzgarDetalleCelda(trozo({ baseFrame: frame }), { epoca: 2, tick: 12, x: 2.1, y: 3.1, id: 'obra:puente', kind: 'tile' });
    assert.equal(obra.ok && obra.detalle.estructura && obra.detalle.estructura.id, 'puente');
    assert.deepEqual(juzgarDetalleCelda(trozo({ baseFrame: frame }), { epoca: 2, tick: 12, x: 2, y: 3, id: 'obra:ausente', kind: 'tile' }), { ok: false, motivo: 'ausente' });
    const suelo = juzgarDetalleCelda(trozo({ baseFrame: frame }), { epoca: 2, tick: 12, x: 2, y: 3, kind: 'tile' });
    assert.equal(suelo.ok && suelo.detalle.tesela && suelo.detalle.tesela.food, 0.8);
    const fondo = marco(12, [], { tiles: [tesela(2, 3)], teselasFondo: ['2,3'], animals: [animalEn('zorro', 2, 3)] });
    assert.deepEqual(juzgarDetalleCelda(trozo({ baseFrame: fondo }), { epoca: 2, tick: 12, x: 2, y: 3, kind: 'tile' }), { ok: false, motivo: 'fondo' });
    const faunaSobreFondo = juzgarDetalleCelda(trozo({ baseFrame: fondo }), { epoca: 2, tick: 12, x: 2, y: 3, id: 'zorro', kind: 'animal' });
    assert.equal(faunaSobreFondo.ok && faunaSobreFondo.detalle.animal && faunaSobreFondo.detalle.tesela, undefined);
    assert.deepEqual(juzgarDetalleCelda(trozo({ baseFrame: marco(12, [], { tiles: [tesela(2, 3)], teselasFondo: ['2,3'] }) }), { epoca: 2, tick: 12, x: 2, y: 3 }), { ok: false, motivo: 'fondo' });
    assert.deepEqual(juzgarDetalleCelda(trozo({ baseFrame: marco(12, []) }), { epoca: 2, tick: 12, x: 2, y: 3, kind: 'tile' }), { ok: false, motivo: 'ausente' });
    assert.deepEqual(juzgarDetalleCelda(trozo({ nivel: 1, baseFrame: frame }), { epoca: 2, tick: 12, x: 2, y: 3 }), { ok: false, motivo: 'nivel' });
    assert.deepEqual(juzgarDetalleCelda(trozo({ epoca: 4, baseFrame: frame }), { epoca: 2, tick: 12, x: 2, y: 3 }), { ok: false, motivo: 'epoca' });
    assert.deepEqual(juzgarDetalleCelda(trozo({ baseFrame: undefined }), { epoca: 2, tick: 12, x: 2, y: 3 }), { ok: false, motivo: 'podado' });
    assert.deepEqual(juzgarDetalleCelda(trozo({ baseFrame: marco(10, [persona('ana')]) }), { epoca: 2, tick: 12, x: 3, y: 4 }), { ok: false, motivo: 'cercano' });
    const otraInstancia = marco(12, [persona('ana')]);
    otraInstancia.instanceId = 'lejana';
    assert.deepEqual(juzgarDetalleCelda(trozo({ baseFrame: otraInstancia }), { epoca: 2, tick: 12, x: 3, y: 4, instancia: 'mia' }), { ok: false, motivo: 'instancia' });
  });

  test('DetalleCinta ofrece el botón, usa la caché de cuatro y suelta la ficha si el contexto cambia', async () => {
    const pedidos: string[] = [];
    let actual = contexto({ id: 'p0' });
    const ui = hoja();
    ui.activarFoco(true);
    const cinta = new DetalleCinta({
      pedir: async () => {
        pedidos.push(actual.id);
        return trozo({ baseFrame: marco(12, [persona(actual.id, { energy: 0.5, hunger: 0.1 })]) });
      },
      pausar: () => true,
      contexto: () => actual,
      avisar: () => {},
      alCambiar: () => { cinta.sincronizar(ui.el); },
    });
    cinta.sincronizar(ui.el);
    assert.equal(ui.leer().hidden, false);
    assert.ok(ui.leer().html.includes(ETIQUETA_DETALLE));
    assert.equal(ui.leer().focos, 1);
    cinta.sincronizar(ui.el);
    assert.equal(ui.leer().focos, 1);
    for (let i = 0; i < 5; i += 1) {
      actual = contexto({ id: `p${i}` });
      cinta.sincronizar(ui.el);
      await cinta.ver();
    }
    assert.equal(cinta.cacheTamano, 4);
    assert.deepEqual(pedidos, ['p0', 'p1', 'p2', 'p3', 'p4']);
    actual = contexto({ id: 'p1' });
    await cinta.ver();
    assert.deepEqual(pedidos, ['p0', 'p1', 'p2', 'p3', 'p4']);
    actual = contexto({ id: 'p0' });
    await cinta.ver();
    assert.deepEqual(pedidos, ['p0', 'p1', 'p2', 'p3', 'p4', 'p0']);
    assert.equal(cinta.personaSiCoincide(actual)?.id, 'p0');
    assert.equal(personaDeDetalleExactoParaContexto(cinta, actual), cinta.personaSiCoincide(actual));
    cinta.olvidarVista();
    assert.equal(cinta.personaSiCoincide(actual), null);
    assert.ok(ui.leer().html.includes(ETIQUETA_DETALLE));
    actual = contexto({ cabezal: 11 });
    cinta.sincronizar(ui.el);
    assert.equal(ui.leer().hidden, true);
    assert.equal(ui.leer().html, '');
  });

  test('el clic pide el L0, un segundo vuelo no duplica la red y el aborto no es un fallo', async () => {
    class BotonDetalle {
      constructor(private readonly ocupado: boolean) {}
      closest(sel: string): BotonDetalle | null {
        return sel === '[data-detalle-cinta-ver]' ? this : null;
      }
      getAttribute(nombre: string): string | null {
        return nombre === 'aria-disabled' ? (this.ocupado ? 'true' : null) : null;
      }
    }
    await conGlobales(ops => { ops.definir('Element', BotonDetalle); }, async (ops) => {
      const hijos: SeccionDetalle[] = [];
      const tarjeta = new SeccionDetalle();
      tarjeta.id = 'inhabitant-card';
      tarjeta.lista = hijos;
      hijos.push(tarjeta);
      let creaciones = 0;
      const secciones: SeccionDetalle[] = [];
      const raiz = {
        querySelector(sel: string): SeccionDetalle | null {
          if (sel === '#detalle-cinta') return hijos.find(hijo => hijo.id === 'detalle-cinta') ?? null;
          if (sel === '#inhabitant-card') return tarjeta;
          return null;
        },
        appendChild(nodo: SeccionDetalle): void { hijos.push(nodo); },
      };
      let soltar: (valor: ChunkResp) => void = () => {};
      let solicitudes = 0;
      const avisos: string[] = [];
      const cinta = new DetalleCinta({
        pedir: () => {
          solicitudes += 1;
          return new Promise(resolve => { soltar = resolve; });
        },
        pausar: () => true,
        contexto: () => contexto(),
        avisar: texto => { avisos.push(texto); },
      });
      const crear = (): SeccionDetalle => {
        creaciones += 1;
        const seccion = new SeccionDetalle();
        seccion.lista = hijos;
        secciones.push(seccion);
        return seccion;
      };
      ops.definir('document', { createElement: () => crear() });
      const nodo = cinta.nodoEn(raiz as unknown as ParentNode);
      assert.equal(creaciones, 1);
      assert.equal(cinta.nodoEn(raiz as unknown as ParentNode), nodo);
      assert.equal(creaciones, 1);
      assert.deepEqual(hijos.map(hijo => hijo.id), ['detalle-cinta', 'inhabitant-card']);
      cinta.sincronizar(nodo);
      const seccion = secciones[0];
      if (!seccion) throw new Error('la cinta no creó su sección');
      assert.equal(solicitudes, 0);
      seccion.click({});
      assert.equal(solicitudes, 0);
      seccion.click(new BotonDetalle(true));
      assert.equal(solicitudes, 0);
      seccion.click(new BotonDetalle(false));
      assert.equal(solicitudes, 1);
      assert.ok(seccion.innerHTML.includes(TEXTO_BUSCANDO));
      assert.ok(avisos.includes(TEXTO_PAUSA));
      seccion.click(new BotonDetalle(false));
      assert.equal(solicitudes, 1);
      soltar(trozo());
      await Promise.resolve();
      await Promise.resolve();
      assert.equal(cinta.personaSiCoincide(contexto())?.energy, 0.87);
      assert.equal(seccion.hidden, true);
    });
  });

  test('un error de red avisa, un AbortError no, y la fauna no entra en la caché', async () => {
    let actual = contexto();
    const ui = hoja();
    let modo: 'red' | 'abort' | 'animal' | 'fondo' = 'red';
    let solicitudes = 0;
    const cinta = new DetalleCinta({
      pedir: async () => {
        solicitudes += 1;
        if (modo === 'red') throw new Error('red');
        if (modo === 'abort') throw Object.assign(new Error('abortado'), { name: 'AbortError' });
        if (modo === 'fondo') return trozo({ baseFrame: marco(12, [], { tiles: [tesela(3, 4)], teselasFondo: ['3,4'] }) });
        return trozo({ baseFrame: marco(12, [], { animals: [animalEn('zorro', 3.2, 4.2)] }) });
      },
      pausar: () => false,
      contexto: () => actual,
    });
    cinta.sincronizar(ui.el);
    await cinta.ver();
    assert.ok(ui.leer().html.includes(TEXTO_RED));
    assert.equal(cinta.personaSiCoincide(actual), null);
    modo = 'abort';
    actual = contexto({ id: 'otra' });
    cinta.sincronizar(ui.el);
    await cinta.ver();
    assert.equal(ui.leer().html.includes(TEXTO_RED), false);
    assert.ok(ui.leer().html.includes(TEXTO_BUSCANDO));
    modo = 'animal';
    actual = contexto({ kind: 'animal', id: 'zorro', x: 3.2, y: 4.2, completa: true });
    cinta.sincronizar(ui.el);
    const antes = solicitudes;
    await cinta.ver();
    await cinta.ver();
    assert.equal(solicitudes, antes + 2);
    assert.equal(cinta.detalleCeldaSiCoincide(actual)?.animal?.id, 'zorro');
    assert.equal(cinta.cacheTamano, 0);
    modo = 'fondo';
    actual = contexto({ kind: 'tile', id: 'suelo', x: 3.1, y: 4.2 });
    cinta.sincronizar(ui.el);
    await cinta.ver();
    assert.ok(ui.leer().html.includes(TEXTO_FONDO));
    assert.equal(cinta.detalleCeldaSiCoincide(actual), null);
    modo = 'red';
    actual = contexto({ id: 'cae' });
    let soltarRechazo: (error: unknown) => void = () => {};
    const lenta = new DetalleCinta({
      pedir: () => new Promise((_resolve, reject) => { soltarRechazo = reject; }),
      pausar: () => false,
      contexto: () => actual,
    });
    const uiLenta = hoja();
    lenta.sincronizar(uiLenta.el);
    const vuelo = lenta.ver();
    actual = contexto({ id: 'sigue' });
    lenta.sincronizar(uiLenta.el);
    soltarRechazo(new Error('tarde'));
    await vuelo;
    assert.equal(uiLenta.leer().html.includes(TEXTO_RED), false);
    assert.equal(lenta.personaSiCoincide(contexto({ id: 'cae' })), null);
  });

  test('una ausencia cacheada no se vuelve a pedir y un fallo de texto también es red', async () => {
    let actual = contexto({ id: 'nadie' });
    let solicitudes = 0;
    const ui = hoja();
    const cinta = new DetalleCinta({
      pedir: async () => {
        solicitudes += 1;
        if (solicitudes === 1) return trozo({ baseFrame: marco(12, []) });
        throw 'fallo';
      },
      pausar: () => false,
      contexto: () => actual,
    });
    await cinta.ver();
    await cinta.ver();
    assert.equal(solicitudes, 1);
    assert.equal(cinta.personaSiCoincide(actual), null);
    cinta.sincronizar(ui.el);
    assert.ok(ui.leer().html.includes(TEXTO_AUSENTE));
    actual = contexto({ id: 'texto' });
    cinta.sincronizar(ui.el);
    await cinta.ver();
    assert.ok(ui.leer().html.includes(TEXTO_RED));
  });
});

describe('columnas de rendimiento', () => {
  test('proyeccionTexto no dice 0 ms cuando el valor es positivo y diminuto', () => {
    assert.equal(proyeccionTexto(18.25), cifraConResolucion(18.25, 2, 'ms'));
    assert.equal(proyeccionTexto(0.57), cifraConResolucion(0.57, 2, 'ms'));
    assert.equal(proyeccionTexto(0.001), cifraConResolucion(0.001, 1, 'ms'));
    assert.equal(proyeccionTexto(0.001).startsWith('<'), true);
    assert.equal(proyeccionTexto(0), cifraConResolucion(0, 1, 'ms'));
    assert.equal(proyeccionTexto(0.05), cifraConResolucion(0.05, 1, 'ms'));
    assert.equal(proyeccionTexto(0.049).startsWith('<'), true);
  });

  test('seccionServidor pinta solo medidas finitas y no repite data-metrica', () => {
    assert.equal(
      seccionServidor(undefined),
      '<section class="stats-section"><h3>Servidor · CPU y persistencia</h3><p class="stats-empty">El servidor todavía no envió sus medidas de rendimiento.</p></section>',
    );
    assert.ok(seccionServidor(undefined, true).includes('Este fotograma no contiene medidas de rendimiento.'));
    const html = seccionServidor(runtime({ tickHzObjetivo: 10, saveMs: 3.5, guardadoEnHilo: true }));
    assert.ok(html.includes(`${number(18.25, 2)} ms`));
    assert.ok(html.includes('data-metrica="paso"'));
    assert.ok(html.includes('data-metrica="p95"'));
    assert.ok(html.includes(`${number(22.5, 2)} ms`));
    assert.ok(html.includes('data-fuente="world.performance.projectionMs"'));
    assert.ok(html.includes('data-proyeccion-ms="0.57"'));
    assert.ok(html.includes(proyeccionTexto(0.57)));
    assert.ok(html.includes(`${number(256.5, 1)} MiB`));
    assert.ok(html.includes(`${number(2, 1)} KiB`));
    assert.ok(html.includes(`Objetivo ${number(10, 1)} Hz`));
    assert.ok(html.includes('data-fuente="world.performance.tickHzObjetivo"'));
    assert.ok(html.includes('data-metrica="guardado-paso"'));
    assert.ok(html.includes('data-guardado-en-hilo'));
    assert.equal(html.includes('data-fases'), false);
    const ids = [...html.matchAll(/data-metrica="([^"]+)"/g)].map(m => m[1] ?? '');
    assert.equal(new Set(ids).size, ids.length);
    assert.equal(ids.includes('paso') && ids.includes('p95') && ids.includes('proyeccion') && ids.includes('rss') && ids.includes('instantanea') && ids.includes('guardado-paso'), true);
  });

  test('la proyección oculta el cero, distingue fotograma y vivo, y el turbo no es 0 Hz', () => {
    const oculto = seccionServidor(runtime({ projectionMs: 0, saveMs: 0, tickHzObjetivo: 0, turbo: false, guardadoEnHilo: false }));
    assert.equal(oculto.includes('data-metrica="proyeccion"'), false);
    assert.equal(oculto.includes('data-metrica="guardado-paso"'), false);
    assert.equal(oculto.includes('data-modo'), false);
    assert.equal(oculto.includes('data-guardado-en-hilo'), false);
    assert.ok(oculto.includes('data-metrica="paso"'));
    const turbo = seccionServidor(runtime({ turbo: true, tickHzObjetivo: 0 }));
    assert.ok(turbo.includes('Sin tope · turbo'));
    assert.ok(turbo.includes('data-fuente="world.performance.turbo"'));
    assert.ok(turbo.includes('El bucle no espera entre pasos'));
    const grabada = seccionServidor(runtime({ projectionMs: 1.25 }), true);
    assert.ok(grabada.includes('Proyección (fotograma histórico)'));
    assert.equal(grabada.includes('data-proyeccion-ms='), false);
    assert.ok(grabada.includes('Medida en el momento del fotograma grabado, no ahora'));
    const vivo = seccionServidor(runtime({ projectionMs: 9 }), false, { ms: 1.5, origen: 'vivo' });
    assert.ok(vivo.includes('data-fuente="api.world.performance.projectionMs"'));
    assert.ok(vivo.includes('data-proyeccion-ms="1.5"'));
    assert.equal(vivo.includes('fotograma histórico'), false);
    assert.equal(seccionServidor(runtime({ projectionMs: 4 }), false, null).includes('data-metrica="proyeccion"'), false);
    assert.equal(seccionServidor(runtime(), false, { ms: 0, origen: 'vivo' }).includes('data-metrica="proyeccion"'), false);
    assert.equal(seccionServidor(runtime(), false, { ms: Number.NaN, origen: 'vivo' }).includes('data-metrica="proyeccion"'), false);
    const explicita = seccionServidor(runtime(), false, { ms: 2, origen: 'fotograma' });
    assert.ok(explicita.includes('Proyección (fotograma histórico)'));
    assert.equal(explicita.includes('api.world'), false);
    const diminuta = seccionServidor(runtime({ projectionMs: 0.001 }));
    assert.ok(diminuta.includes(esc(proyeccionTexto(0.001))));
    assert.ok(diminuta.includes('data-proyeccion-ms="0.001"'));
    assert.ok(seccionServidor(runtime({ snapshotBytes: 0 })).includes('data-metrica="instantanea"'));
    assert.equal(seccionServidor(runtime({ stepMs: Number.NaN })).includes('data-metrica="paso"'), false);
    assert.ok(seccionServidor(runtime({ stepMs: 0 })).includes('data-metrica="paso"'));
    assert.ok(seccionServidor(runtime({ motorActivo: false })).includes('data-fase="ecologia"'));
    assert.ok(seccionServidor(runtime({ motorActivo: false, fases: {} as RuntimeStats['fases'] })).includes('El servidor no envió el desglose por fases'));
  });

  test('seccionCinta y renderRendimiento arman la columna sin duplicar el motor fuera de vivo', () => {
    assert.equal(seccionCinta(false, 'ok', null), '');
    const almacen = leerAlmacenCinta({
      bytes: 100, topeBytes: 200,
      niveles: [{ nivel: 0, paso: 4, t0: 0, t1: 8, bytes: 100, fotogramas: 2 }],
    });
    const ok = seccionCinta(true, 'ok', almacen);
    assert.ok(ok.includes('Grabando'));
    assert.ok(ok.includes('data-panel-cinta'));
    assert.ok(ok.includes(renderCintaTelemetria(almacen, 'compacta')));
    assert.equal(ok.includes('data-cinta-niveles'), false);
    const mal = seccionCinta(true, 'error', null);
    assert.ok(mal.includes('Con error'));
    assert.ok(mal.includes('La cinta aún no informó su tamaño.'));
    const apagado = htmlRendimiento({});
    assert.equal(apagado.includes('Motor del servidor en vivo'), false);
    assert.equal(apagado.includes('data-panel-motor'), false);
    assert.equal(apagado.includes('MOTIVO-PRUEBA'), false);
    assert.ok(apagado.includes('data-sello="1"'));
    assert.ok(apagado.includes('data-cinta="1"'));
    assert.ok(apagado.includes('data-nav="1"'));
    assert.ok(apagado.includes('data-columna="servidor"'));
    const vivo = htmlRendimiento({ enVivo: true, runtime: runtime() });
    assert.ok(vivo.includes('Motor del servidor en vivo'));
    assert.ok(vivo.includes('data-panel-motor'));
    assert.ok(vivo.includes('MOTIVO-PRUEBA'));
    assert.ok(vivo.includes('data-columna="servidor"'));
  });
});

describe('crónica', () => {
  test('clasificar cubre cada kind y el primer fragmento gana', () => {
    const casos: { kind: ChronicleEvent['kind']; text: string; grupo: GrupoCronica; etiqueta: string }[] = [
      { kind: 'birth', text: 'cualquiera', grupo: 'hitos', etiqueta: 'Nacimiento' },
      { kind: 'death', text: 'x', grupo: 'hitos', etiqueta: 'Una vida terminó' },
      { kind: 'community', text: 'La aldea tomó forma entre las familias', grupo: 'hitos', etiqueta: 'Nueva comunidad' },
      { kind: 'community', text: 'Norte se separó de Sur', grupo: 'hitos', etiqueta: 'Una comunidad se dividió' },
      { kind: 'community', text: 'Ana y se unió a Norte', grupo: 'hitos', etiqueta: 'Cambió de comunidad' },
      { kind: 'community', text: 'Ana buscó otra comunidad', grupo: 'hitos', etiqueta: 'Dejó su comunidad' },
      { kind: 'community', text: 'sin marcas', grupo: 'hitos', etiqueta: 'Comunidad' },
      { kind: 'conflict', text: 'x', grupo: 'hitos', etiqueta: 'Desacuerdo' },
      { kind: 'cooperation', text: 'Ana y Bo acordaron turnarse el agua', grupo: 'hitos', etiqueta: 'Se turnaron' },
      { kind: 'cooperation', text: 'Ana y Bo acordaron turnarse . Intercambiaron pan', grupo: 'hitos', etiqueta: 'Se turnaron' },
      { kind: 'cooperation', text: 'Ana. Aportó una unidad de madera', grupo: 'convivencia', etiqueta: 'Aportó material' },
      { kind: 'cooperation', text: 'Ana dio 3 unidades de trabajo a la obra del puente', grupo: 'convivencia', etiqueta: 'Ayudó en una obra' },
      { kind: 'cooperation', text: 'Ana dio 2 unidades de trabajo a la caza del ciervo', grupo: 'convivencia', etiqueta: 'Ayudó en una caza' },
      { kind: 'cooperation', text: 'Ana. Intercambiaron piedra', grupo: 'convivencia', etiqueta: 'Trueque' },
      { kind: 'cooperation', text: 'Ana. Entregó el objeto cuchillo', grupo: 'convivencia', etiqueta: 'Trueque de un objeto' },
      { kind: 'cooperation', text: 'Ana. Mostró las operaciones practicadas', grupo: 'convivencia', etiqueta: 'Enseñó un procedimiento' },
      { kind: 'cooperation', text: 'Ana. Mostró una técnica practicada', grupo: 'convivencia', etiqueta: 'Enseñó una técnica' },
      { kind: 'cooperation', text: 'se ayudaron', grupo: 'convivencia', etiqueta: 'Cooperación' },
      { kind: 'care', text: 'x', grupo: 'convivencia', etiqueta: 'Compartió comida' },
      { kind: 'meeting', text: 'x', grupo: 'convivencia', etiqueta: 'Encuentro' },
      { kind: 'learning', text: 'Ana aprendió a compartir el fuego', grupo: 'convivencia', etiqueta: 'Aprendió a compartir' },
      { kind: 'learning', text: 'Ana aprendió a tejer', grupo: 'tecnica', etiqueta: 'Aprendió un procedimiento' },
      { kind: 'invention', text: 'Ana descubrió el arco', grupo: 'tecnica', etiqueta: 'Descubrió un procedimiento' },
      { kind: 'invention', text: 'Ana descubrió el arco y luego ideó un plano', grupo: 'tecnica', etiqueta: 'Descubrió un procedimiento' },
      { kind: 'invention', text: 'descubrió', grupo: 'tecnica', etiqueta: 'Invención' },
      { kind: 'invention', text: 'Ana ideó un plano', grupo: 'tecnica', etiqueta: 'Ideó un plano' },
      { kind: 'invention', text: 'Ana reparó el techo', grupo: 'tecnica', etiqueta: 'Reparó' },
      { kind: 'invention', text: 'apareció una herramienta', grupo: 'tecnica', etiqueta: 'Invención' },
      { kind: 'settlement', text: 'x', grupo: 'tecnica', etiqueta: 'Construyó' },
      { kind: 'adaptation', text: 'x', grupo: 'tecnica', etiqueta: 'Aprendió de la práctica' },
      { kind: 'discovery', text: 'x', grupo: 'paisaje', etiqueta: 'Nueva región' },
      { kind: 'ecology', text: 'Las pertenencias de Ana se repartieron', grupo: 'convivencia', etiqueta: 'Reparto de pertenencias' },
      { kind: 'ecology', text: 'Llovió', grupo: 'paisaje', etiqueta: 'El tiempo' },
      { kind: 'animal', text: 'Nace un zorro', grupo: 'paisaje', etiqueta: 'Nace un animal' },
      { kind: 'animal', text: 'Nace y muere por frío', grupo: 'paisaje', etiqueta: 'Nace un animal' },
      { kind: 'animal', text: 'El zorro muere por frío', grupo: 'paisaje', etiqueta: 'Muere un animal' },
      { kind: 'animal', text: 'Un rebaño pasa', grupo: 'paisaje', etiqueta: 'Vida animal' },
      { kind: 'gesture', text: 'hay un camino bloqueado', grupo: 'paisaje', etiqueta: 'Camino bloqueado' },
      { kind: 'gesture', text: 'un saludo', grupo: 'otros', etiqueta: 'Un gesto' },
      { kind: 'memory', text: 'x', grupo: 'otros', etiqueta: 'Memoria' },
      { kind: 'pause', text: 'x', grupo: 'otros', etiqueta: 'Pausa del servidor' },
    ];
    for (const caso of casos) {
      assert.deepEqual(clasificar({ kind: caso.kind, text: caso.text }), { grupo: caso.grupo, etiqueta: caso.etiqueta }, caso.text);
    }
    assert.deepEqual(clasificar({ kind: 'raro' as ChronicleEvent['kind'], text: 'x' }), { grupo: 'otros', etiqueta: 'Episodio' });
    assert.deepEqual(GRUPOS.map(grupo => grupo.id), ['todo', 'hitos', 'convivencia', 'tecnica', 'paisaje']);
    assert.equal(esHito({ kind: 'birth', text: '' }), true);
    assert.equal(esHito({ kind: 'cooperation', text: ' acordaron turnarse ' }), true);
    assert.equal(esHito({ kind: 'cooperation', text: '. Intercambiaron pan' }), false);
    assert.equal(esHito({ kind: 'care', text: '' }), false);
  });

  test('momento usa días de 2400 pasos y quienCedio solo nombra el desacuerdo o el turno', () => {
    assert.equal(momento(0), `Día ${number(1)} · paso ${number(0)}`);
    assert.equal(momento(2399), `Día ${number(1)} · paso ${number(2399)}`);
    assert.equal(momento(2400), `Día ${number(2)} · paso ${number(2400)}`);
    assert.equal(momento(5496), `Día ${number(3)} · paso ${number(5496)}`);
    assert.equal(quienCedio({ kind: 'conflict', text: 'x', actors: ['solo'] }), null);
    assert.deepEqual(quienCedio({ kind: 'conflict', text: 'x', actors: ['Ana', 'Bo', 'Sol'] }), {
      cede: 'Ana', sigue: 'Bo', como: 'cede el intento y busca otra fuente',
    });
    assert.equal(quienCedio({ kind: 'cooperation', text: 'Ana y Bo acordaron turnarse', actors: ['Ana', 'Bo'] }), null);
    assert.deepEqual(quienCedio({ kind: 'cooperation', text: 'Ana y Bo acordaron turnarse el agua', actors: ['Ana', 'Bo'] }), {
      cede: 'Ana', sigue: 'Bo', como: 'espera doce pasos y deja pasar primero',
    });
    assert.equal(quienCedio({ kind: 'cooperation', text: 'trueque', actors: ['Ana', 'Bo'] }), null);
    assert.equal(quienCedio({ kind: 'birth', text: 'nace', actors: ['Ana', 'Bo'] }), null);
  });

  test('CronicaBuffer no duplica, ordena y poda primero los comunes viejos', () => {
    const buffer = new CronicaBuffer(5, 2);
    assert.equal(new CronicaBuffer().max, 600);
    assert.equal(new CronicaBuffer().maxHitos, 200);
    const lote = [
      episodio('c1', 1, 'care'), episodio('c2', 2, 'care'), episodio('c3', 3, 'care'), episodio('c4', 4, 'care'),
      episodio('h1', 10, 'birth'), episodio('h2', 11, 'birth'), episodio('h3', 12, 'birth'), episodio('h4', 13, 'birth'),
    ];
    assert.equal(buffer.acumular(lote), 8);
    assert.equal(buffer.acumular([episodio('c3', 3, 'care')]), 0);
    assert.deepEqual(buffer.todos().map(e => e.id), ['c2', 'c3', 'c4', 'h3', 'h4']);
    assert.equal(buffer.get('h1'), undefined);
    assert.equal(buffer.get('h4')?.kind, 'birth');
    buffer.acumular([episodio('c5', 5, 'care')]);
    assert.deepEqual(buffer.todos().map(e => e.id), ['c3', 'c4', 'c5', 'h3', 'h4']);
    buffer.acumular([episodio('h5', 20, 'birth'), episodio('h6', 21, 'birth'), episodio('h7', 22, 'birth')]);
    assert.deepEqual(buffer.todos().map(e => e.id), ['c3', 'c4', 'c5', 'h6', 'h7']);
    const orden = new CronicaBuffer();
    orden.acumular([episodio('m', 5, 'care'), episodio('a', 5, 'care')]);
    assert.deepEqual(orden.todos().map(e => e.id), ['a', 'm']);
    buffer.clear();
    assert.equal(buffer.size, 0);
    assert.equal(buffer.get('h7'), undefined);
  });

  test('filtrar copia el grupo pedido y contadoresDe no inventa un campo que falta', () => {
    const eventos = [episodio('a', 1, 'birth', 'nace'), episodio('b', 2, 'care', 'da')];
    const copia = filtrar(eventos, 'todo');
    copia.pop();
    assert.equal(eventos.length, 2);
    assert.notEqual(copia, eventos);
    assert.deepEqual(filtrar(eventos, 'hitos').map(e => e.id), ['a']);
    assert.deepEqual(filtrar(eventos, 'convivencia').map(e => e.id), ['b']);
    assert.equal(filtrar(eventos, 'otros').length, 0);
    assert.equal(filtrar(eventos, 'paisaje').length, 0);
    assert.equal(contadoresDe(vista({})), null);
    assert.deepEqual(contadoresDe(completa()), { tick: 3000, births: 10, deaths: 3, conflicts: 1, regions: 4, recipes: 7 });
    assert.equal(contadoresDe(completa({ stats: statsDe({}) }))?.births, 0);
    assert.equal(contadoresDe(completa({ stats: statsDe({ births: 10 }) }))?.conflicts, 0);
    assert.equal(contadoresDe(completa({ demography: { deaths: Number.NaN, causes: {}, recent: [] } })), null);
    assert.equal(contadoresDe(completa({ discoveredChunks: Number.POSITIVE_INFINITY })), null);
    assert.equal(contadoresDe(completa({ technology: undefined })), null);
    assert.equal(contadoresDe(completa({ demography: undefined })), null);
    assert.equal(contadoresDe(completa({ discoveredChunks: undefined })), null);
    assert.equal(contadoresDe(completa({ stats: statsDe({ births: 1, conflicts: Number.NaN }) }))?.conflicts, Number.NaN);
  });

  test('resumenDesdeVisita cuenta solo lo que creció y nombra las muertes que siguen en la ventana', () => {
    const previo = { tick: 100, births: 10, deaths: 3, conflicts: 1, regions: 4, recipes: 7 };
    const reciente = (id: string, name: string, diedAt: number, cause: string) => ({ id, name, generation: 1, parents: [] as string[], bornAt: 1, diedAt, cause });
    const ahora = completa({
      tick: 500,
      stats: statsDe({ births: 12, conflicts: 3 }),
      demography: {
        deaths: 7, causes: {},
        recent: [
          reciente('1', 'Ana', 100, 'starvation'),
          reciente('2', 'Bo', 200, 'dehydration'),
          reciente('3', 'Sol', 210, 'exposure'),
          reciente('4', 'Lua', 220, 'senescence'),
          reciente('5', 'Paz', 230, 'otra'),
        ],
      },
      discoveredChunks: 6,
      technology: { dynamics: { recipes: 9 } } as WorldView['technology'],
      communities: [comunidad('Río', 80), comunidad('Monte', 150), comunidad('Mar', 500)],
    });
    const resumen = resumenDesdeVisita(previo, 100, ahora);
    assert.equal(resumen.dias, `Pasaron ${number(400 / 2400, 1)} días del mundo.`);
    assert.deepEqual(resumen.cambios, [
      `+${number(2)} nacimientos`,
      `${number(4)} vidas terminaron (Bo, de sed; Sol, por desgaste del cuerpo; Lua, de vejez…)`,
      `+${number(2)} regiones`,
      `+${number(2)} procedimientos`,
      `${number(2)} desacuerdos`,
      'nueva comunidad: Monte',
      'nueva comunidad: Mar',
    ]);
    const uno = resumenDesdeVisita(
      { tick: 0, births: 0, deaths: 0, conflicts: 0, regions: 0, recipes: 0 },
      10,
      completa({
        tick: 11,
        stats: statsDe({ births: 1, conflicts: 1 }),
        demography: { deaths: 1, causes: {}, recent: [reciente('1', 'Ana', 11, 'starvation')] },
        discoveredChunks: 1,
        technology: { dynamics: { recipes: 1 } } as WorldView['technology'],
      }),
    );
    assert.equal(uno.dias, `Pasaron ${number(1)} paso del mundo.`);
    assert.deepEqual(uno.cambios, [
      `+${number(1)} nacimiento`,
      `${number(1)} vida terminó (Ana, de hambre)`,
      `+${number(1)} región`,
      `+${number(1)} procedimiento`,
      `${number(1)} desacuerdo`,
    ]);
    assert.equal(resumenDesdeVisita(previo, 100, completa({ tick: 100 })).dias, `Pasaron ${number(0)} pasos del mundo.`);
    assert.equal(resumenDesdeVisita(previo, 100, completa({ tick: 50 })).dias, `Pasaron ${number(0)} pasos del mundo.`);
    assert.equal(resumenDesdeVisita(previo, 100, completa({ tick: 339 })).dias, `Pasaron ${number(239)} pasos del mundo.`);
    assert.equal(resumenDesdeVisita(previo, 100, completa({ tick: 340 })).dias, `Pasaron ${number(0.1, 1)} días del mundo.`);
    assert.equal(resumenDesdeVisita(previo, 100, completa({ tick: 2500 })).dias, `Pasaron ${number(1, 1)} día del mundo.`);
    assert.equal(resumenDesdeVisita(previo, 100, completa({ tick: 2600 })).dias, `Pasaron ${number(2500 / 2400, 1)} día del mundo.`);
    assert.equal(resumenDesdeVisita(previo, 100, completa({ tick: 2620 })).dias, `Pasaron ${number(2520 / 2400, 1)} días del mundo.`);
    const baja = resumenDesdeVisita(previo, 100, completa({
      tick: 200,
      stats: statsDe({ births: 4, conflicts: 0 }),
      demography: { deaths: 1, causes: {}, recent: [] },
      discoveredChunks: 1,
      technology: { dynamics: { recipes: 2 } } as WorldView['technology'],
      communities: [comunidad('Nueva', 150)],
    }));
    assert.deepEqual(baja.cambios, ['nueva comunidad: Nueva']);
    const sinPrev = resumenDesdeVisita(null, 100, ahora);
    assert.equal(sinPrev.cambios.some(linea => linea.includes('nacimiento')), false);
    assert.ok(sinPrev.cambios.includes('nueva comunidad: Monte'));
    const rota = resumenDesdeVisita(previo, 100, completa({ technology: undefined, tick: 400, communities: [comunidad('Nueva', 200)] }));
    assert.deepEqual(rota.cambios, ['nueva comunidad: Nueva']);
    const sinNombre = resumenDesdeVisita(previo, 100, completa({
      tick: 400,
      demography: { deaths: 4, causes: {}, recent: [] },
    }));
    assert.ok(sinNombre.cambios.includes(`${number(1)} vida terminó`));
    assert.equal(sinNombre.cambios.some(linea => linea.includes('(')), false);
  });
});

describe('capas del mapa', () => {
  test('el catálogo base no incluye V23 y el legado apunta a la capa de calor', () => {
    assert.equal(MAP_LAYER_CATALOG.some(capa => capa.id === 'hilos' || capa.id === 'aire'), false);
    assert.deepEqual(CAPAS_V23.map(capa => capa.id), ['hilos', 'aire']);
    const legado: [MapLayerId, string][] = [
      ['food', 'comida'], ['vegetation', 'vegetacion'], ['water', 'agua'], ['fertility', 'fertilidad'],
      ['wood', 'madera'], ['moisture', 'humedad'], ['roads', 'caminos'],
    ];
    for (const [id, legacy] of legado) {
      assert.equal(MAP_LAYER_CATALOG.find(capa => capa.id === id)?.legacyCapa, legacy);
    }
    assert.equal(MAP_LAYER_CATALOG.find(capa => capa.id === 'geology')?.legacyCapa, undefined);
    assert.equal(MAP_LAYER_CATALOG.find(capa => capa.id === 'food')?.color, '#d9902f');
    const ids = new Set(MAP_LAYER_CATALOG.map(capa => capa.id));
    assert.equal(ids.size, MAP_LAYER_CATALOG.length);
    for (const capa of [...MAP_LAYER_CATALOG, ...CAPAS_V23]) assert.equal(isMapLayerId(capa.id), true);
    assert.equal(isMapLayerId('FOOD'), false);
    assert.equal(isMapLayerId(''), false);
    assert.equal(isMapLayerId(1), false);
    assert.equal(isMapLayerId(null), false);
    assert.equal(isMapLayerId(undefined), false);
  });

  test('capas V23 solo aparecen si la vista trae reparto o aire', () => {
    assert.equal(capasV23Disponibles(null).size, 0);
    assert.equal(capasV23Disponibles(undefined).size, 0);
    assert.equal(capasV23Disponibles({}).size, 0);
    assert.equal(capasV23Disponibles({ reparto: { paginas: [], msPorHilo: [] } }).has('hilos'), false);
    assert.equal(capasV23Disponibles({ aire: {} }).has('aire'), false);
    const ambas = capasV23Disponibles({
      reparto: { paginas: [[0, 0, 1]], msPorHilo: [1] },
      aire: { '0,0': { humedadRelativa: 0.4, lluvia: 0, T: 290 } },
    });
    assert.equal(ambas.has('hilos') && ambas.has('aire'), true);
    const soloAire = capasDelMapa(new Set<CapaV23Id>(['aire']));
    assert.equal(soloAire.at(-1)?.id, 'aire');
    assert.equal(soloAire.some(capa => capa.id === 'hilos'), false);
    assert.equal(capasDelMapa(new Set<CapaV23Id>()).length, MAP_LAYER_CATALOG.length);
    assert.notEqual(capasDelMapa(), MAP_LAYER_CATALOG);
    const ambasCapas = capasDelMapa(new Set<CapaV23Id>(['aire', 'hilos'])).map(capa => capa.id);
    assert.equal(ambasCapas.at(-2), 'hilos');
    assert.equal(ambasCapas.at(-1), 'aire');
    const copia = capasDelMapa();
    copia.pop();
    assert.equal(capasDelMapa().length, MAP_LAYER_CATALOG.length);
  });

  test('colorDeDueno es estable, cuantiza a la rejilla de 8 y trunca el dueño', () => {
    const canalValido = (canal: number): boolean => Number.isInteger(canal) && canal >= 0 && canal <= 255 && (canal % 8 === 0 || canal === 255);
    for (const dueno of [0, 1, 2, 7, 40, -1, -3, 1.9, -1.2]) {
      const [r, g, b] = colorDeDueno(dueno);
      assert.deepEqual(colorDeDueno(dueno), [r, g, b]);
      assert.ok(canalValido(r) && canalValido(g) && canalValido(b), String(dueno));
    }
    assert.deepEqual(colorDeDueno(1.9), colorDeDueno(1));
    assert.deepEqual(colorDeDueno(-1.2), colorDeDueno(-1));
    assert.notDeepEqual(colorDeDueno(0), colorDeDueno(1));
  });

  test('toggleLayer no muta, clearLayers parte de cero y el resumen sigue el catálogo', () => {
    const activa = new Set<MapLayerId>(['roads', 'food']);
    const encendida = toggleLayer(activa, 'water');
    assert.deepEqual([...activa], ['roads', 'food']);
    assert.equal(encendida.has('food') && encendida.has('roads') && encendida.has('water'), true);
    const apagada = toggleLayer(encendida, 'food');
    assert.equal(apagada.has('food'), false);
    assert.equal(apagada.has('water'), true);
    const rara = toggleLayer(apagada, 'no-existe' as MapLayerId);
    assert.notEqual(rara, apagada);
    assert.deepEqual([...rara].sort(), [...apagada].sort());
    const vacia = clearLayers();
    const otra = clearLayers();
    assert.notEqual(vacia, otra);
    assert.equal(vacia.size, 0);
    vacia.add('food');
    assert.equal(clearLayers().size, 0);
    assert.equal(activeLayersSummary(new Set()), 'Capas');
    assert.equal(activeLayersSummary(new Set(['water'])), 'Agua');
    assert.equal(activeLayersSummary(new Set<MapLayerId>(['roads', 'food'])), 'Comida + Caminos');
    assert.equal(activeLayersSummary(new Set<MapLayerId>(['wood', 'food', 'vegetation'])), 'Comida + 2 más');
    assert.equal(activeLayersSummary(new Set<MapLayerId>(['aire', 'hilos', 'food'])), 'Comida + 2 más');
    assert.equal(activeLayersSummary(new Set<MapLayerId>(['aire', 'hilos'])), 'Hilos + Aire');
    assert.equal(activeLayersSummary(new Set<MapLayerId>(['aire'])), 'Aire');
  });

  test('el popover marca las capas encendidas, escapa el texto y omite V23 si no hay dato', () => {
    const vacio = renderLayersPopoverHtml(new Set());
    assert.ok(vacio.includes('aria-label="Capas del mapa"'));
    assert.ok(vacio.includes('data-action="clear-layers" disabled'));
    assert.equal(vacio.includes(' checked'), false);
    assert.equal(vacio.includes('data-layer="hilos"'), false);
    const encendido = renderLayersPopoverHtml(new Set<MapLayerId>(['food']), new Set<CapaV23Id>(['hilos']));
    assert.ok(encendido.includes('data-layer="food" checked'));
    assert.ok(encendido.includes('data-layer="hilos"'));
    assert.equal(encendido.includes('data-layer="aire"'), false);
    assert.equal(encendido.includes('disabled'), false);
    assert.ok(encendido.includes('Limpiar capas'));
    const comida = MAP_LAYER_CATALOG.find(capa => capa.id === 'food');
    if (!comida) throw new Error('falta la capa de comida');
    const previa = comida.description;
    (comida as { description: string }).description = 'Tom & Jerry <3>';
    try {
      const html = renderLayersPopoverHtml(new Set());
      assert.ok(html.includes('Tom &amp; Jerry &lt;3&gt;'));
      assert.equal(html.includes('Tom & Jerry <3>'), false);
    } finally {
      (comida as { description: string }).description = previa;
    }
  });
});

interface EventoPuntero {
  target: NodoDom;
  pointerId: number;
  button: number;
  clientX: number;
  clientY: number;
  preventDefault: () => void;
}

class NodoDom {
  style: Record<string, string> = {};
  className = '';
  title = '';
  id = '';
  textContent = '';
  children: NodoDom[] = [];
  parent: NodoDom | null = null;
  attrs = new Map<string, string>();
  captured = new Set<number>();
  classSet = new Set<string>();
  box = { left: 80, top: 90, width: 360, height: 280 };
  padreOffset: NodoDom | null = null;
  interactive = false;
  lanzarCaptura = false;
  lanzarMedida = false;
  lanzarSelector = false;
  lanzarPadre = false;
  ownerDocument: DocumentoDom;
  private oyentes = new Map<string, Set<(evento: EventoPuntero) => void>>();
  classList = {
    add: (...nombres: string[]): void => { nombres.forEach(nombre => this.classSet.add(nombre)); },
    remove: (...nombres: string[]): void => { nombres.forEach(nombre => this.classSet.delete(nombre)); },
    contains: (nombre: string): boolean => this.classSet.has(nombre),
  };

  constructor(doc: DocumentoDom) { this.ownerDocument = doc; }

  get offsetParent(): NodoDom | null {
    if (this.lanzarPadre) throw new Error('padre');
    return this.padreOffset;
  }

  addEventListener(tipo: string, handler: (evento: EventoPuntero) => void, captura = false): void {
    void captura;
    const lista = this.oyentes.get(tipo) ?? new Set<(evento: EventoPuntero) => void>();
    lista.add(handler);
    this.oyentes.set(tipo, lista);
  }

  removeEventListener(tipo: string, handler: (evento: EventoPuntero) => void): void {
    this.oyentes.get(tipo)?.delete(handler);
  }

  oyentesDe(tipo: string): number { return this.oyentes.get(tipo)?.size ?? 0; }

  emitir(tipo: string, extra: Partial<EventoPuntero> = {}): void {
    const evento: EventoPuntero = {
      target: this, pointerId: 1, button: 0, clientX: 0, clientY: 0,
      preventDefault: () => {}, ...extra,
    };
    for (const handler of [...(this.oyentes.get(tipo) ?? [])]) handler(evento);
  }

  appendChild(hijo: NodoDom): NodoDom {
    hijo.parent = this;
    this.children.push(hijo);
    return hijo;
  }

  remove(): void {
    if (this.parent) this.parent.children = this.parent.children.filter(hijo => hijo !== this);
    this.parent = null;
  }

  setAttribute(nombre: string, valor: string): void { this.attrs.set(nombre, valor); }

  getBoundingClientRect(): { left: number; top: number; width: number; height: number; right: number; bottom: number } {
    if (this.lanzarMedida) throw new Error('medida');
    const caja = this.box;
    return { left: caja.left, top: caja.top, width: caja.width, height: caja.height, right: caja.left + caja.width, bottom: caja.top + caja.height };
  }

  setPointerCapture(id: number): void {
    if (this.lanzarCaptura) throw new Error('captura');
    this.captured.add(id);
  }

  releasePointerCapture(id: number): void { this.captured.delete(id); }

  closest(selector: string): NodoDom | null {
    return this.interactive && selector.includes('button') ? this : null;
  }

  querySelector(selector: string): NodoDom | null {
    if (this.lanzarSelector) throw new Error('selector');
    const partes = selector.split(',').map(parte => parte.trim());
    const propio = this.attrs.get('data-sel');
    if (propio && partes.includes(propio)) return this;
    for (const hijo of this.children) {
      const hallado = hijo.querySelector(selector);
      if (hallado) return hallado;
    }
    return null;
  }
}

class VentanaDom extends NodoDom {
  innerWidth = 1280;
  innerHeight = 720;
  css = new Map<string, string>();
  constructor() { super(null as unknown as DocumentoDom); }
  getComputedStyle(): { getPropertyValue: (nombre: string) => string } {
    return { getPropertyValue: nombre => this.css.get(nombre) ?? '' };
  }
}

class DocumentoDom {
  readonly head: NodoDom;
  constructor(readonly defaultView: VentanaDom) { this.head = new NodoDom(this); }
  createElement(): NodoDom { return new NodoDom(this); }
  getElementById(id: string): NodoDom | null { return this.head.children.find(hijo => hijo.id === id) ?? null; }
}

class SeccionDetalle {
  id = '';
  hidden = true;
  innerHTML = '';
  lista: SeccionDetalle[] | null = null;
  private clics: Array<(evento: { target: unknown }) => void> = [];
  addEventListener(tipo: string, fn: (evento: { target: unknown }) => void): void {
    if (tipo === 'click') this.clics.push(fn);
  }
  click(target: unknown): void {
    for (const fn of this.clics) fn({ target });
  }
  querySelector(): null { return null; }
  contains(): boolean { return false; }
  insertAdjacentElement(_donde: string, nodo: SeccionDetalle): SeccionDetalle {
    const lista = this.lista;
    if (!lista) return nodo;
    const indice = lista.indexOf(this);
    lista.splice(indice < 0 ? lista.length : indice, 0, nodo);
    return nodo;
  }
}

interface MemoriaPanel {
  getItem: (clave: string) => string | null;
  setItem: (clave: string, valor: string) => void;
  removeItem?: (clave: string) => void;
}

function montar(opciones: {
  id?: string;
  storage?: MemoriaPanel;
  sinMemoria?: boolean;
  defaultRect?: Partial<PanelRect>;
  viewport?: [number, number];
  minWidth?: number;
  minHeight?: number;
  css?: Record<string, string>;
  handleSelector?: string;
  lanzarMedida?: boolean;
  lanzarSelector?: boolean;
  lanzarPadre?: boolean;
} = {}) {
  const win = new VentanaDom();
  if (opciones.viewport) {
    win.innerWidth = opciones.viewport[0];
    win.innerHeight = opciones.viewport[1];
  }
  for (const [clave, valor] of Object.entries(opciones.css ?? {})) win.css.set(clave, valor);
  const doc = new DocumentoDom(win);
  const panel = new NodoDom(doc);
  panel.lanzarMedida = opciones.lanzarMedida === true;
  panel.lanzarSelector = opciones.lanzarSelector === true;
  panel.lanzarPadre = opciones.lanzarPadre === true;
  const head = new NodoDom(doc);
  head.attrs.set('data-sel', opciones.handleSelector ?? '.drawer-head');
  const boton = new NodoDom(doc);
  boton.interactive = true;
  head.appendChild(boton);
  panel.appendChild(head);
  const datos = new Map<string, string>();
  const storage = opciones.sinMemoria ? undefined : (opciones.storage ?? {
    getItem: (clave: string) => datos.get(clave) ?? null,
    setItem: (clave: string, valor: string) => { datos.set(clave, valor); },
    removeItem: (clave: string) => { datos.delete(clave); },
  });
  const fp = makeFloatingPanel(panel as unknown as HTMLElement, {
    id: opciones.id ?? 'mundo',
    ...(storage ? { storage } : {}),
    defaultRect: opciones.defaultRect,
    minWidth: opciones.minWidth,
    minHeight: opciones.minHeight,
    handleSelector: opciones.handleSelector,
  });
  const grip = panel.children.find(hijo => hijo.className === 'panel-resize-handle');
  return { win, doc, panel, head, boton, grip, datos, fp };
}

const px = (valor: string | undefined): number => Number.parseFloat(valor ?? '');

describe('paneles flotantes', () => {
  test('clampPanelRect recorta, respeta cabecera y navegación, y trata lo no finito', () => {
    const vp = { width: 1280, height: 720 };
    assert.deepEqual(clampPanelRect({ x: 100, y: 80, width: 400, height: 300 }, vp), { x: 100, y: 80, width: 400, height: 300 });
    assert.deepEqual(clampPanelRect({ x: 24, y: 88, width: 912, height: 640 }, { width: 960, height: 800, top: 228, bottom: 92 }), { x: 24, y: 228, width: 912, height: 480 });
    assert.deepEqual(clampPanelRect({ x: -50, y: -9, width: 400, height: 300 }, vp), { x: 0, y: 0, width: 400, height: 300 });
    assert.deepEqual(clampPanelRect({ x: 1200, y: 700, width: 400, height: 300 }, vp), { x: 880, y: 420, width: 400, height: 300 });
    assert.deepEqual(clampPanelRect({ x: 0, y: 0, width: 10, height: 10 }, vp), { x: 0, y: 0, width: 280, height: 220 });
    assert.deepEqual(clampPanelRect({ x: 0, y: 0, width: 10, height: 10 }, vp, 300, 250), { x: 0, y: 0, width: 300, height: 250 });
    assert.deepEqual(clampPanelRect({ x: 50, y: 50, width: 5000, height: 5000 }, vp), { x: 0, y: 0, width: 1280, height: 720 });
    assert.deepEqual(clampPanelRect({ x: 10, y: 10, width: 400, height: 400 }, { width: 200, height: 150 }), { x: 0, y: 0, width: 200, height: 150 });
    const raro = clampPanelRect({ x: Number.NaN, y: Number.POSITIVE_INFINITY, width: Number.NaN, height: Number.NEGATIVE_INFINITY }, vp);
    assert.deepEqual(raro, { x: 0, y: 0, width: 280, height: 220 });
    assert.deepEqual(clampPanelRect({ x: 0, y: 0, width: 300, height: 300 }, { width: Number.NaN, height: Number.NaN }), { x: 0, y: 0, width: 0, height: 0 });
    assert.deepEqual(clampPanelRect({ x: 0, y: 0, width: 300, height: 300 }, { width: -5, height: -10 }), { x: 0, y: 0, width: 0, height: 0 });
    assert.deepEqual(
      clampPanelRect({ x: 10.6, y: 5, width: 100.4, height: 50.2 }, { width: 400, height: 300.6, top: 10.4, bottom: 20.6 }),
      { x: 11, y: 10, width: 280, height: 220 },
    );
    assert.deepEqual(clampPanelRect({ x: 4, y: 4, width: 100, height: 100 }, { width: 400, height: 300, top: -8, bottom: 20 }), { x: 4, y: 4, width: 280, height: 220 });
    assert.deepEqual(clampPanelRect({ x: 4, y: 4, width: 100, height: 100 }, { width: 400, height: 300, top: 40, bottom: 20 }), { x: 4, y: 40, width: 280, height: 220 });
    assert.deepEqual(clampPanelRect({ x: 4, y: 4, width: 100, height: 100 }, { width: 400, height: 300, top: -8, bottom: 500 }), { x: 4, y: 0, width: 280, height: 0 });
    const entrada: PanelRect = { x: 2000, y: -4, width: 33, height: 9000 };
    const una = clampPanelRect(Object.freeze({ ...entrada }), vp);
    assert.deepEqual(clampPanelRect(una, vp), una);
    assert.deepEqual(entrada, { x: 2000, y: -4, width: 33, height: 9000 });
    const aleatorio = lcg(20261216);
    for (let i = 0; i < 40; i += 1) {
      const viewport = {
        width: Math.floor(aleatorio() * 1800),
        height: Math.floor(aleatorio() * 1100),
        top: Math.floor(aleatorio() * 80),
        bottom: Math.floor(aleatorio() * 60),
      };
      const rect = { x: aleatorio() * 2400 - 100, y: aleatorio() * 1600 - 80, width: aleatorio() * 2400, height: aleatorio() * 1800 };
      const got = clampPanelRect(rect, viewport);
      assert.ok(Object.values(got).every(valor => Number.isFinite(valor)));
      assert.deepEqual(clampPanelRect(got, viewport), got);
      if (viewport.width >= got.width) assert.ok(got.x + got.width <= viewport.width + 1e-9);
    }
  });

  test('parseStoredRect acepta el rectángulo finito y rechaza el resto', () => {
    assert.deepEqual(parseStoredRect('{"x":1,"y":2,"width":300,"height":250,"z":9}'), { x: 1, y: 2, width: 300, height: 250 });
    assert.deepEqual(parseStoredRect('{"x":-5,"y":-1,"width":10,"height":10}'), { x: -5, y: -1, width: 10, height: 10 });
    const malos = [null, undefined, '', '   ', 'no-json', '[]', 'null', '42', '{"x":1}', '{"x":"1","y":2,"width":3,"height":4}', '{"x":1,"y":2,"width":0,"height":4}', '{"x":1,"y":2,"width":3,"height":null}', '{"x":1e309,"y":1,"width":1,"height":1}'];
    for (const malo of malos) assert.equal(parseStoredRect(malo), null, String(malo));
  });

  test('las constantes del panel y el estilo se inyectan una sola vez', () => {
    assert.equal(PANEL_MIN_WIDTH, 280);
    assert.equal(PANEL_MIN_HEIGHT, 220);
    assert.equal(PANEL_BASE_Z_INDEX, 40);
    assert.equal(PANEL_STORAGE_PREFIX, 'carta.panel.');
    assert.equal(PANEL_MOBILE_MAX_WIDTH, 760);
    assert.equal(DEFAULT_HANDLE_SELECTOR, '.drawer-head, header, h2');
    const { doc, grip, panel } = montar();
    assert.ok(grip);
    assert.equal(grip?.attrs.get('aria-hidden'), 'true');
    assert.equal(grip?.title, 'Arrastra para cambiar el tamaño');
    assert.ok(panel.classSet.has('panel-drag-handle') === false);
    assert.ok(doc.head.children.some(hijo => hijo.id === 'panel-manager-style' && hijo.textContent.includes('.panel-floating')));
    const otro = new NodoDom(doc);
    makeFloatingPanel(otro as unknown as HTMLElement, { id: 'otro', storage: { getItem: () => null, setItem: () => {} } });
    assert.equal(doc.head.children.filter(hijo => hijo.id === 'panel-manager-style').length, 1);
  });

  test('sin guardado ni defaultRect manda el CSS; con defaultRect o guardado, se aplica recortado', () => {
    const libre = montar();
    assert.equal(libre.panel.style.left, undefined);
    assert.deepEqual(libre.fp.getRect(), { x: 80, y: 90, width: 360, height: 280 });
    const parcial = montar({ defaultRect: { width: 700 } });
    assert.equal(px(parcial.panel.style.width), 700);
    assert.equal(px(parcial.panel.style.left), 80);
    assert.equal(px(parcial.panel.style.top), 90);
    assert.equal(px(parcial.panel.style.height), 280);
    const guardado = montar({ storage: { getItem: () => JSON.stringify({ x: 2000, y: 2000, width: 600, height: 400 }), setItem: () => {} } });
    assert.equal(px(guardado.panel.style.left), 680);
    assert.equal(px(guardado.panel.style.top), 320);
    assert.equal(px(guardado.panel.style.width), 600);
    assert.ok(guardado.panel.classSet.has('panel-floating'));
    const corrupto = montar({ storage: { getItem: () => '{"x":"mal"', setItem: () => {} } });
    assert.equal(corrupto.panel.style.left, undefined);
    const medida = montar({ lanzarMedida: true, defaultRect: { x: 12 } });
    assert.equal(px(medida.panel.style.left), 12);
    assert.equal(px(medida.panel.style.top), 96);
    assert.equal(px(medida.panel.style.width), 360);
    assert.equal(px(medida.panel.style.height), 420);
    const sinCaja = montar({ lanzarMedida: true });
    assert.equal(sinCaja.panel.style.left, undefined);
    assert.deepEqual(sinCaja.fp.getRect(), { x: 16, y: 96, width: 360, height: 420 });
    const padre = montar({ lanzarPadre: true, defaultRect: { width: 400 } });
    assert.equal(px(padre.panel.style.left), 80);
    assert.equal(px(padre.panel.style.width), 400);
  });

  test('arrastrar mueve, el botón y el botón secundario no, y el otro puntero no interfiere', () => {
    const { head, boton, panel, datos, fp } = montar();
    head.emitir('pointerdown', { clientX: 10, clientY: 20 });
    assert.equal(head.captured.has(1), true);
    head.emitir('pointermove', { clientX: 40, clientY: 50 });
    assert.equal(px(panel.style.left), 110);
    assert.equal(px(panel.style.top), 120);
    assert.equal(datos.size, 0);
    head.emitir('pointerup', { clientX: 40, clientY: 50 });
    assert.equal(head.captured.has(1), false);
    assert.deepEqual(JSON.parse(datos.get('carta.panel.mundo') ?? ''), { x: 110, y: 120, width: 360, height: 280 });
    const rect = fp.getRect();
    rect.width = 1;
    assert.equal(fp.getRect().width, 360);
    const quieto = montar({ id: 'quieto' });
    quieto.head.emitir('pointerdown', { clientX: 0, clientY: 0, target: quieto.boton });
    quieto.head.emitir('pointermove', { clientX: 80, clientY: 80 });
    assert.equal(quieto.panel.style.left, undefined);
    const secundario = montar({ id: 'sec' });
    secundario.head.emitir('pointerdown', { button: 2, clientX: 0, clientY: 0 });
    secundario.head.emitir('pointermove', { clientX: 50, clientY: 50 });
    assert.equal(secundario.panel.style.left, undefined);
    const ajeno = montar({ id: 'ajeno' });
    ajeno.head.emitir('pointerdown', { pointerId: 7, clientX: 10, clientY: 10 });
    ajeno.head.emitir('pointermove', { pointerId: 9, clientX: 400, clientY: 400 });
    assert.equal(px(ajeno.panel.style.left), 80);
    ajeno.head.emitir('pointermove', { pointerId: 7, clientX: 40, clientY: 30 });
    assert.equal(px(ajeno.panel.style.left), 110);
    assert.equal(px(ajeno.panel.style.top), 110);
    const roto = montar({ id: 'roto' });
    roto.head.lanzarCaptura = true;
    roto.head.emitir('pointerdown', { clientX: 0, clientY: 0 });
    roto.head.emitir('pointermove', { clientX: 30, clientY: 40 });
    assert.equal(roto.head.captured.has(1), false);
    assert.equal(px(roto.panel.style.left), 110);
    assert.equal(px(roto.panel.style.top), 130);
    void boton;
  });

  test('el asa redimensiona entre el mínimo y el viewport, y el margen CSS no deja salir la cabecera', () => {
    const { grip, fp, datos } = montar();
    if (!grip) throw new Error('sin asa de tamaño');
    grip.emitir('pointerdown', { clientX: 500, clientY: 350 });
    grip.emitir('pointermove', { clientX: 900, clientY: 650 });
    assert.deepEqual(fp.getRect(), { x: 80, y: 90, width: 760, height: 580 });
    grip.emitir('pointermove', { clientX: -5000, clientY: -5000 });
    assert.deepEqual(fp.getRect(), { x: 80, y: 90, width: 280, height: 220 });
    grip.emitir('pointermove', { clientX: 99999, clientY: 99999 });
    const grande = fp.getRect();
    assert.equal(grande.width, 1280);
    assert.equal(grande.x, 0);
    grip.emitir('pointerup', {});
    assert.deepEqual(JSON.parse(datos.get('carta.panel.mundo') ?? ''), grande);
    const custom = montar({ id: 'chico', minWidth: 100, minHeight: 80 });
    const asa = custom.grip;
    if (!asa) throw new Error('sin asa de tamaño');
    asa.emitir('pointerdown', { clientX: 0, clientY: 0 });
    asa.emitir('pointermove', { clientX: -5000, clientY: -5000 });
    assert.equal(custom.fp.getRect().width, 100);
    assert.equal(custom.fp.getRect().height, 80);
    const margen = montar({
      id: 'margen',
      css: { '--inicio-panel-flotante': '40', '--reserva-navegacion-flotante': '24' },
      storage: { getItem: () => JSON.stringify({ x: 0, y: 0, width: 400, height: 300 }), setItem: () => {} },
    });
    assert.equal(px(margen.panel.style.top), 40);
    assert.equal(px(margen.panel.style.left), 0);
    margen.head.emitir('pointerdown', { clientX: 0, clientY: 0 });
    margen.head.emitir('pointermove', { clientX: 0, clientY: -500 });
    assert.equal(margen.fp.getRect().y, 40);
  });

  test('en móvil no se aplica ni se arrastra; al cambiar la ventana el panel vuelve a caber', () => {
    const estrecha = montar({
      viewport: [759, 800],
      storage: { getItem: () => JSON.stringify({ x: 5, y: 5, width: 300, height: 300 }), setItem: () => {} },
    });
    assert.equal(estrecha.panel.style.left, undefined);
    estrecha.head.emitir('pointerdown', { clientX: 0, clientY: 0 });
    estrecha.head.emitir('pointermove', { clientX: 50, clientY: 50 });
    assert.equal(estrecha.panel.style.left, undefined);
    const ancha = montar({
      id: 'ancha',
      viewport: [760, 800],
      storage: { getItem: () => JSON.stringify({ x: 5, y: 5, width: 300, height: 300 }), setItem: () => {} },
    });
    assert.equal(px(ancha.panel.style.left), 5);
    const nula = montar({
      id: 'nula',
      viewport: [0, 720],
      storage: { getItem: () => JSON.stringify({ x: 10, y: 10, width: 300, height: 300 }), setItem: () => {} },
    });
    assert.equal(px(nula.panel.style.width), 0);
    assert.equal(px(nula.panel.style.left), 0);
    const { win, fp } = montar({
      id: 'resize',
      storage: { getItem: () => JSON.stringify({ x: 1000, y: 600, width: 400, height: 300 }), setItem: () => {} },
    });
    assert.deepEqual(fp.getRect(), { x: 880, y: 420, width: 400, height: 300 });
    win.innerWidth = 900;
    win.innerHeight = 500;
    win.emitir('resize');
    assert.deepEqual(fp.getRect(), { x: 500, y: 200, width: 400, height: 300 });
  });

  test('maximizar no escribe la memoria, restaurar devuelve el rectángulo y reset lo olvida', () => {
    const { head, panel, datos, fp } = montar();
    head.emitir('pointerdown', { clientX: 0, clientY: 0 });
    head.emitir('pointermove', { clientX: 40, clientY: 20 });
    head.emitir('pointerup', {});
    const previo = fp.getRect();
    const guardado = datos.get('carta.panel.mundo');
    fp.setMaximized(true);
    fp.setMaximized(true);
    assert.equal(fp.isMaximized(), true);
    assert.equal(panel.style.left, '');
    assert.ok(panel.classSet.has('panel-maximized'));
    assert.equal(datos.get('carta.panel.mundo'), guardado);
    head.emitir('pointerdown', { clientX: 0, clientY: 0 });
    head.emitir('pointermove', { clientX: 200, clientY: 200 });
    assert.equal(panel.style.left, '');
    fp.setMaximized(false);
    assert.equal(fp.isMaximized(), false);
    assert.deepEqual(fp.getRect(), previo);
    assert.equal(panel.classSet.has('panel-maximized'), false);
    fp.reset();
    assert.equal(panel.style.left, '');
    assert.equal(panel.style.width, '');
    assert.equal(panel.classSet.has('panel-floating'), false);
    assert.equal(datos.has('carta.panel.mundo'), false);
    const mem = new Map<string, string>();
    const sinBorrar = montar({
      id: 'vida',
      storage: { getItem: clave => mem.get(clave) ?? null, setItem: (clave, valor) => { mem.set(clave, valor); } },
    });
    sinBorrar.head.emitir('pointerdown', { clientX: 0, clientY: 0 });
    sinBorrar.head.emitir('pointermove', { clientX: 15, clientY: 15 });
    sinBorrar.head.emitir('pointerup', {});
    sinBorrar.fp.reset();
    assert.equal(mem.get('carta.panel.vida'), '');
  });

  test('destroy quita asa y oyentes, y sin ventana ni almacenamiento el panel no lanza', async () => {
    const { head, grip, panel, win, fp } = montar();
    fp.bringToFront();
    const z = px(panel.style.zIndex);
    assert.ok(z > PANEL_BASE_Z_INDEX);
    fp.destroy();
    assert.equal(panel.children.includes(grip as NodoDom), false);
    assert.equal(head.oyentesDe('pointerdown'), 0);
    assert.equal(panel.oyentesDe('pointerdown'), 0);
    assert.equal(panel.oyentesDe('focusin'), 0);
    assert.equal(win.oyentesDe('resize'), 0);
    assert.equal(panel.style.zIndex, '');
    assert.equal(panel.classSet.has('panel-floating'), false);
    fp.destroy();
    fp.bringToFront();
    fp.setMaximized(true);
    assert.equal(panel.style.zIndex, '');
    assert.equal(fp.isMaximized(), false);
    const a = montar({ id: 'a' });
    const b = montar({ id: 'b' });
    a.fp.bringToFront();
    const za = Number(a.panel.style.zIndex);
    b.fp.bringToFront();
    assert.ok(Number(b.panel.style.zIndex) > za);
    a.panel.emitir('pointerdown');
    assert.ok(Number(a.panel.style.zIndex) > Number(b.panel.style.zIndex));
    b.panel.emitir('focusin');
    assert.ok(Number(b.panel.style.zIndex) > Number(a.panel.style.zIndex));
    const selector = montar({ lanzarSelector: true, id: 'sel' });
    assert.equal(selector.head.classSet.has('panel-drag-handle'), false);
    if (!selector.grip) throw new Error('sin asa de tamaño');
    selector.grip.emitir('pointerdown', { clientX: 0, clientY: 0 });
    selector.grip.emitir('pointermove', { clientX: 100, clientY: 50 });
    assert.equal(selector.fp.getRect().width, 460);
    await conGlobales(ops => {
      ops.borrar('document');
      ops.borrar('window');
      ops.borrar('localStorage');
    }, () => {
      const suelto = new NodoDom(null as unknown as DocumentoDom);
      (suelto as { ownerDocument?: DocumentoDom }).ownerDocument = undefined;
      const flotante = makeFloatingPanel(suelto as unknown as HTMLElement, {
        id: 'solo',
        storage: { getItem: () => JSON.stringify({ x: 4, y: 4, width: 300, height: 240 }), setItem: () => {} },
      });
      assert.equal(px(suelto.style.width), 0);
      flotante.reset();
      flotante.destroy();
    });
    await conGlobales(ops => {
      ops.definir('localStorage', {
        getItem(): string { throw new Error('lectura'); },
        setItem(): void { throw new Error('escritura'); },
      });
    }, () => {
      const escena = montar({ sinMemoria: true, id: 'privado' });
      assert.equal(escena.panel.style.left, undefined);
      escena.head.emitir('pointerdown', { clientX: 0, clientY: 0 });
      escena.head.emitir('pointermove', { clientX: 20, clientY: 20 });
      escena.head.emitir('pointerup', {});
      assert.equal(px(escena.panel.style.left), 100);
    });
  });

  test('PanelManager solo maximiza los paneles que registró', () => {
    const llamadas: boolean[] = [];
    const gestor = new PanelManager({
      mundo: { setMaximized: (on: boolean) => { llamadas.push(on); }, isMaximized: () => llamadas.at(-1) === true },
      mudo: { isMaximized: () => true } as Pick<FloatingPanel, 'isMaximized' | 'setMaximized'>,
    });
    assert.equal(gestor.setMaximized('mundo', true), true);
    assert.equal(gestor.isMaximized('mundo'), true);
    assert.deepEqual(llamadas, [true]);
    assert.equal(gestor.setMaximized('cronica', true), false);
    assert.equal(gestor.isMaximized('ausente'), false);
    assert.equal(gestor.setMaximized('mudo', true), false);
    assert.equal(gestor.isMaximized('mudo'), true);
    assert.equal(new PanelManager().setMaximized('mundo', false), false);
  });
});
