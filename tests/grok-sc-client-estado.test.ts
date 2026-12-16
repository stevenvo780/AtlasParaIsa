/**
 * Estado del cliente en esta visita: la vista que conserva al lector, la memoria de vistos,
 * la caché LRU de teselas, el modo de dibujo, las regiones en reposo, las guardas de la UI
 * y el silencio del sonido. La suite es unitaria, determinista y no abre un navegador:
 * `localStorage`, `document` y `fetch` se sustituyen en memoria y se restauran en `finally`.
 */
import test, { afterEach, beforeEach, describe } from 'node:test';
import assert from 'node:assert/strict';
import { retainViewState } from '../src/client/view-state.js';
import { MAX_VISTOS, idDeRol, nombreConocido, olvidarVistos, recordarPersona, recordarVistos, visto } from '../src/client/vistos.js';
import {
  CHUNK_SHIFT,
  CHUNK_SIZE,
  DEFAULT_MAX_CHUNKS,
  PASOS_BRILLO,
  PASOS_FRACCION,
  ClientTileCache,
  PaletaSustancias,
  firmaMat,
  mismaMat,
} from '../src/client/tile-cache.js';
import { decidirModo, rendererProfile, setModo, type Modo } from '../src/client/modo.js';
import { LADO_REGION, claveRegion, enReposo } from '../src/client/regiones.js';
import { fetchJson, modoDeAjustes, validDirectory, validMap, validWhisper, validWhisperResult, validWhispers } from '../src/client/ui-guards.js';
import { SOUND_MUTED_KEY, UNLOCK_EVENTS, armFirstGesture, loadSoundMuted, saveSoundMuted } from '../src/client/sound-preference.js';
import { ClaseSustancia, type SustanciaVista } from '../src/shared/materia.js';
import type { PersonDetail, PersonView, Tile } from '../src/shared/types.js';

/** Generador lineal congruente: mismas semillas, misma secuencia, sin `Math.random`. */
function lcg(semilla: number): () => number {
  let estado = semilla >>> 0;
  return () => {
    estado = (Math.imul(1664525, estado) + 1013904223) >>> 0;
    return estado;
  };
}

interface Memoria {
  readonly datos: Map<string, string>;
  getItem(clave: string): string | null;
  setItem(clave: string, valor: string): void;
  removeItem(clave: string): void;
}

function memoria(): Memoria {
  const datos = new Map<string, string>();
  return {
    datos,
    getItem: clave => datos.get(clave) ?? null,
    setItem: (clave, valor) => { datos.set(clave, valor); },
    removeItem: clave => { datos.delete(clave); },
  };
}

function memoriaQueLanza(fase: 'leer' | 'escribir' | 'borrar'): Memoria {
  const base = memoria();
  return {
    datos: base.datos,
    getItem: clave => {
      if (fase === 'leer') throw new Error(`lectura bloqueada ${clave}`);
      return base.getItem(clave);
    },
    setItem: (clave, valor) => {
      if (fase === 'escribir') throw new Error(`escritura bloqueada ${clave}`);
      base.setItem(clave, valor);
    },
    removeItem: clave => {
      if (fase === 'borrar') throw new Error(`borrado bloqueado ${clave}`);
      base.removeItem(clave);
    },
  };
}

/** Sustituye globales y los deja como estaban, también si `run` lanza. */
function conGlobales(aplicar: (ops: {
  definir: (clave: string, valor: unknown) => void;
  borrar: (clave: string) => void;
}) => void, run: () => void): void {
  const previos = new Map<string, PropertyDescriptor | undefined>();
  const recordar = (clave: string): void => {
    if (!previos.has(clave)) previos.set(clave, Object.getOwnPropertyDescriptor(globalThis, clave));
  };
  aplicar({
    definir: (clave, valor) => {
      recordar(clave);
      Object.defineProperty(globalThis, clave, { configurable: true, writable: true, value: valor });
    },
    borrar: clave => {
      recordar(clave);
      Reflect.deleteProperty(globalThis, clave);
    },
  });
  try {
    run();
  } finally {
    for (const [clave, desc] of previos) {
      if (desc) Object.defineProperty(globalThis, clave, desc);
      else Reflect.deleteProperty(globalThis, clave);
    }
  }
}

type Webgl = 'si' | 'no' | 'lanza-contexto' | 'lanza-extension' | 'sin-extension' | 'sin-metodo';

interface Ambiente {
  mem?: Memoria;
  query?: string;
  searchLanza?: boolean;
  small?: boolean;
  mediaLanza?: boolean;
  sinMedia?: boolean;
  memory?: number;
  memoriaRara?: unknown;
  sinNavigator?: boolean;
  webgl?: Webgl;
  sinDocument?: boolean;
  documentLanza?: boolean;
  sinStorage?: boolean;
}

interface Pista { consulta: string; perdidos: number; contextos: string[] }

function conAmbiente(ambiente: Ambiente, run: (ctx: { mem: Memoria; pista: Pista }) => void): void {
  const mem = ambiente.mem ?? memoria();
  const pista: Pista = { consulta: '', perdidos: 0, contextos: [] };
  conGlobales(ops => {
    if (ambiente.searchLanza) ops.definir('location', { get search(): string { throw new Error('search'); } });
    else ops.definir('location', { search: ambiente.query ? `?${ambiente.query}` : '' });
    if (ambiente.sinStorage) ops.borrar('localStorage');
    else ops.definir('localStorage', mem);
    if (ambiente.sinMedia) ops.borrar('matchMedia');
    else if (ambiente.mediaLanza) ops.definir('matchMedia', () => { throw new Error('media'); });
    else ops.definir('matchMedia', (consulta: string) => { pista.consulta = consulta; return { matches: ambiente.small === true }; });
    if (ambiente.sinNavigator) ops.borrar('navigator');
    else if ('memoriaRara' in ambiente) ops.definir('navigator', { deviceMemory: ambiente.memoriaRara });
    else ops.definir('navigator', { deviceMemory: ambiente.memory ?? 8 });
    if (ambiente.sinDocument) ops.borrar('document');
    else if (ambiente.documentLanza) ops.definir('document', { createElement: () => { throw new Error('dom'); } });
    else ops.definir('document', {
      createElement: () => ({
        getContext: (kind: string) => {
          pista.contextos.push(kind);
          const modo = ambiente.webgl ?? 'si';
          if (kind !== 'webgl2' || modo === 'no') return null;
          if (modo === 'lanza-contexto') throw new Error('contexto');
          if (modo === 'sin-metodo') return {};
          return {
            getExtension: (name: string) => {
              if (modo === 'lanza-extension') throw new Error('extension');
              if (modo === 'sin-extension' || name !== 'WEBGL_lose_context') return null;
              return { loseContext: () => { pista.perdidos += 1; } };
            },
          };
        },
      }),
    });
  }, () => run({ mem, pista }));
}

class Nodo {
  readonly tag: string;
  readonly attrs: Map<string, string>;
  readonly children: Nodo[] = [];
  parent: Nodo | null = null;
  open: boolean;
  scrollTop = 0;
  readonly dataset: { detail?: string; eventId?: string };
  readonly focusCalls: { preventScroll?: boolean }[] = [];

  constructor(tag: string, attrs: Record<string, string>, abierto: boolean) {
    this.tag = tag;
    this.attrs = new Map(Object.entries(attrs));
    this.open = abierto;
    const detail = attrs['data-detail'];
    const eventId = attrs['data-event-id'];
    this.dataset = { ...(detail !== undefined ? { detail } : {}), ...(eventId !== undefined ? { eventId } : {}) };
  }

  agregar(...hijos: Nodo[]): void {
    for (const hijo of hijos) {
      hijo.parent = this;
      this.children.push(hijo);
    }
  }

  reemplazar(...hijos: Nodo[]): void {
    for (const hijo of this.children) hijo.parent = null;
    this.children.length = 0;
    this.agregar(...hijos);
  }

  hasAttribute(nombre: string): boolean { return this.attrs.has(nombre); }
  getAttribute(nombre: string): string | null { return this.attrs.get(nombre) ?? null; }

  private coincide(selector: string): boolean {
    switch (selector) {
      case 'details[open]': return this.tag === 'details' && this.open;
      case 'details': return this.tag === 'details';
      case '[data-event-id]': return this.attrs.has('data-event-id');
      case 'summary': return this.tag === 'summary';
      case 'button, [tabindex]': return this.tag === 'button' || this.attrs.has('tabindex');
      default: throw new Error(`selector no simulado: ${selector}`);
    }
  }

  querySelectorAll(selector: string): Nodo[] {
    const hallados: Nodo[] = [];
    const bajar = (nodo: Nodo): void => {
      for (const hijo of nodo.children) {
        if (hijo.coincide(selector)) hallados.push(hijo);
        bajar(hijo);
      }
    };
    bajar(this);
    return hallados;
  }

  querySelector(selector: string): Nodo | null { return this.querySelectorAll(selector)[0] ?? null; }

  contains(nodo: unknown): boolean {
    if (nodo === this) return true;
    if (!(nodo instanceof Nodo)) return false;
    let actual: Nodo | null = nodo;
    while (actual) {
      if (actual === this) return true;
      actual = actual.parent;
    }
    return false;
  }

  closest(selector: string): Nodo | null {
    let actual: Nodo | null = this;
    while (actual) {
      if (actual.coincide(selector)) return actual;
      actual = actual.parent;
    }
    return null;
  }

  private raiz(): Nodo {
    let actual: Nodo = this;
    while (actual.parent) actual = actual.parent;
    return actual;
  }

  focus(opciones?: { preventScroll?: boolean }): void {
    this.focusCalls.push({ preventScroll: opciones?.preventScroll });
    this.raiz().scrollTop = -1;
  }
}

function el(tag: string, attrs: Record<string, string> = {}, hijos: Nodo[] = [], abierto = false): Nodo {
  const nodo = new Nodo(tag, attrs, abierto);
  nodo.agregar(...hijos);
  return nodo;
}

function comoPanel(nodo: Nodo): HTMLElement { return nodo as unknown as HTMLElement; }

function conDocumento(activo: Nodo | null, run: () => void): void {
  conGlobales(ops => { ops.definir('document', { activeElement: activo }); }, run);
}

function focos(raiz: Nodo): Nodo[] {
  const hallados: Nodo[] = [];
  const bajar = (nodo: Nodo): void => {
    if (nodo.focusCalls.length > 0) hallados.push(nodo);
    for (const hijo of nodo.children) bajar(hijo);
  };
  bajar(raiz);
  return hallados;
}

function persona(parcial: { id: string; name: string; role?: PersonView['role']; x?: number; y?: number }): PersonView {
  return {
    id: parcial.id, name: parcial.name, role: parcial.role ?? 'neighbor', x: parcial.x ?? 0, y: parcial.y ?? 0,
    color: '#fff', action: 'rest', reason: '', energy: 1, hunger: 0, fatigue: 0, need: '', recentMemory: null,
  };
}

function ficha(parcial: { id: string; name?: string; x?: number; y?: number }): PersonDetail {
  return { id: parcial.id, name: parcial.name, x: parcial.x, y: parcial.y, experiences: [], trust: [], recipeIds: [] };
}

function reciente(id: string, name: string): { id: string; name: string; generation: number; parents: string[]; bornAt: number; diedAt: number; cause: string } {
  return { id, name, generation: 1, parents: [], bornAt: 0, diedAt: 2, cause: 'frío' };
}

function tesela(x: number, y: number, extra: Partial<Tile> = {}): Tile {
  return { x, y, terrain: 'soil', moisture: 0, vegetation: 0, food: 0, ...extra };
}

function sustancia(id: number, color: number, densidad = 1, atomos: number[] = []): SustanciaVista {
  return {
    id, clase: ClaseSustancia.Molecula, atomos, enlaces: [], masa: 18,
    prop: { r: 0, dMedia: 0, tFusion: 0, tEbullicion: 0, qOxidacion: 0, dureza: 0, tenacidad: 0, flexibilidad: 0, polaridad: 0, densidad, color },
  };
}

function personaDir(extra: Record<string, unknown> = {}): Record<string, unknown> {
  return { id: 'p', name: 'Ana', x: 1, y: 2, ...extra };
}
function directorio(extra: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    people: [personaDir()],
    communities: [{ id: 'c', name: 'Alba', x: 3, y: 4 }],
    structures: [{ name: 'Choza', x: 1, y: 1 }],
    herds: [{ species: 'deer', x: 2, y: 2, count: 4 }],
    ...extra,
  };
}
function mapa(extra: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    bounds: { minCx: -1, maxCx: 2, minCy: 0, maxCy: 3.5 },
    chunks: [{ cx: 0, cy: -1, cells: 'abc' }],
    markers: [{ x: 1, y: 2, kind: 'S' }],
    ...extra,
  };
}
function susurro(extra: Record<string, unknown> = {}): Record<string, unknown> {
  return { id: 'w', x: 1, y: -0, createdTick: 3, note: 'hola', status: 'latent', intent: 'travel', ...extra };
}

type Aviso = { tipo: 'trozo'; cx: number; cy: number; sigue: boolean } | { tipo: 'vacio' };

function observar(cache: ClientTileCache): Aviso[] {
  const avisos: Aviso[] = [];
  cache.subscribe(cambio => {
    if (cambio === null) avisos.push({ tipo: 'vacio' });
    else avisos.push({ tipo: 'trozo', cx: cambio.cx, cy: cambio.cy, sigue: cache.has(cambio.cx, cambio.cy) });
  });
  return avisos;
}

class Blanco {
  readonly altas: { type: string; capture: boolean; passive: boolean }[] = [];
  readonly bajas: { type: string; capture: boolean }[] = [];
  private readonly oyentes = new Map<string, { fn: (event: Event) => void; capture: boolean }[]>();

  addEventListener(type: string, listener: EventListenerOrEventListenerObject | null, options?: boolean | AddEventListenerOptions): void {
    if (typeof listener !== 'function') throw new Error('el stub solo registra funciones');
    const capture = typeof options === 'boolean' ? options : options?.capture === true;
    const passive = typeof options === 'object' && options.passive === true;
    this.altas.push({ type, capture, passive });
    const lista = this.oyentes.get(type) ?? [];
    lista.push({ fn: listener, capture });
    this.oyentes.set(type, lista);
  }

  removeEventListener(type: string, listener: EventListenerOrEventListenerObject | null, options?: boolean | EventListenerOptions): void {
    const capture = typeof options === 'boolean' ? options : options?.capture === true;
    this.bajas.push({ type, capture });
    const lista = this.oyentes.get(type) ?? [];
    const indice = lista.findIndex(item => item.fn === listener && item.capture === capture);
    if (indice >= 0) lista.splice(indice, 1);
  }

  emitir(type: string, extra: Record<string, unknown> = {}): void {
    const event = { type, ...extra } as Event;
    for (const item of [...(this.oyentes.get(type) ?? [])]) item.fn(event);
  }
}

describe('estado del cliente', { concurrency: false }, () => {
  beforeEach(() => { olvidarVistos(); });
  afterEach(() => { olvidarVistos(); });

  test('claveRegion parte el plano en bloques de 16, también hacia los negativos', () => {
    assert.equal(LADO_REGION, 16);
    assert.equal(LADO_REGION, CHUNK_SIZE);
    assert.equal(CHUNK_SIZE, 1 << CHUNK_SHIFT);
    for (let y = -40; y <= 40; y += 1) {
      for (let x = -40; x <= 40; x += 1) {
        const cx = Math.floor(x / LADO_REGION);
        const cy = Math.floor(y / LADO_REGION);
        assert.equal(claveRegion(x, y), `${cx},${cy}`);
      }
    }
    assert.equal(claveRegion(0, 0), '0,0');
    assert.equal(claveRegion(15, 15), '0,0');
    assert.equal(claveRegion(15.9, 0), '0,0');
    assert.equal(claveRegion(16, 0), '1,0');
    assert.equal(claveRegion(-0, -0), '0,0');
    assert.equal(claveRegion(-0.1, -0.1), '-1,-1');
    assert.equal(claveRegion(-15.1, 16), '-1,1');
    assert.equal(claveRegion(-16, -16), '-1,-1');
    assert.equal(claveRegion(-16.1, 0), '-2,0');
    assert.equal(claveRegion(Number.NaN, 4), 'NaN,0');
    assert.equal(claveRegion(Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY), 'Infinity,-Infinity');
  });

  test('enReposo solo afirma reposo cuando el servidor envió la lista y la región no está', () => {
    assert.equal(enReposo(null, 0, 0), null);
    assert.equal(enReposo(undefined, 1, 1), null);
    assert.equal(enReposo({}, 0, 0), null);
    assert.equal(enReposo({ regionesVivas: undefined }, 0, 0), null);
    assert.equal(enReposo({ regionesVivas: [] }, 0, 0), true);
    assert.equal(enReposo({ regionesVivas: ['0,0'] }, 0, 0), false);
    assert.equal(enReposo({ regionesVivas: ['0,0'] }, 15, 15), false);
    assert.equal(enReposo({ regionesVivas: ['0,0'] }, 16, 0), true);
    assert.equal(enReposo({ regionesVivas: ['0, 0'] }, 0, 0), true);
    assert.equal(enReposo({ regionesVivas: ['-1,-1'] }, -1, -16), false);
    assert.equal(enReposo({ regionesVivas: ['-1,-1'] }, -17, -1), true);
    const vivas = ['0,0', '1,-1'];
    for (let y = -20; y < 20; y += 1) {
      for (let x = -20; x < 20; x += 1) {
        const esperado = !vivas.includes(claveRegion(x, y));
        assert.equal(enReposo({ regionesVivas: vivas }, x, y), esperado);
      }
    }
  });

  test('los vistos de esta visita recuerdan posición, muerte y ficha sin persistir JSON', () => {
    recordarVistos({ tick: 1, people: [] });
    assert.equal(visto('nadie'), undefined);
    recordarVistos({ tick: 1, people: [persona({ id: 's1', name: 'Sol', role: 'S', x: 4, y: 5 })] });
    recordarVistos({
      tick: 9, people: [],
      demography: { deaths: 1, causes: { frío: 1 }, recent: [reciente('s1', 'Sol II')] },
    });
    assert.deepEqual(visto('s1'), { id: 's1', nombre: 'Sol II', role: 'S', x: 4, y: 5, tick: 1, difunto: true });
    recordarVistos({
      tick: 10, people: [],
      demography: { deaths: 1, causes: {}, recent: [reciente('s1', 'Otra')] },
    });
    assert.equal(visto('s1')?.nombre, 'Sol II');
    assert.equal(visto('s1')?.tick, 1);

    recordarVistos({
      tick: 2, people: [],
      demography: { deaths: 1, causes: {}, recent: [reciente('d0', 'Nube')] },
    });
    assert.deepEqual(visto('d0'), { id: 'd0', nombre: 'Nube', difunto: true });
    recordarPersona(ficha({ id: 'd0', name: 'Nube', x: 8, y: 9 }), 12);
    assert.deepEqual(visto('d0'), { id: 'd0', nombre: 'Nube', difunto: false, x: 8, y: 9, tick: 12 });
    recordarPersona(ficha({ id: 'd0', x: 1, y: 1 }), 13);
    assert.equal(visto('d0')?.nombre, 'Nube');
    assert.equal(visto('d0')?.x, 1);

    const antes = visto('d0');
    recordarPersona(ficha({ id: 'd0', name: 'X', x: 9 }), 99);
    recordarPersona(ficha({ id: 'd0', name: 'X', y: 9 }), 99);
    assert.equal(visto('d0'), antes);

    recordarPersona(ficha({ id: 'origen', name: 'O', x: 0, y: 0 }), 4);
    assert.deepEqual(visto('origen'), { id: 'origen', nombre: 'O', x: 0, y: 0, tick: 4, difunto: false });
    recordarPersona(ficha({ id: 'nuevo', x: 2, y: 3 }), 5);
    assert.equal(visto('nuevo')?.nombre, 'nuevo');
    recordarVistos({ tick: 1, people: [persona({ id: 's1', name: 'Sol', role: 'S', x: 4, y: 5 })] });
    recordarPersona(ficha({ id: 's1', x: 6, y: 7 }), 8);
    assert.equal(visto('s1')?.role, 'S');
    assert.equal(visto('s1')?.difunto, false);
    assert.equal(visto('s1')?.x, 6);
    assert.equal(visto('s1')?.tick, 8);

    olvidarVistos();
    recordarVistos({
      tick: 3,
      people: [persona({ id: 's1', name: 'Viva', role: 'S', x: 1, y: 2 })],
      demography: { deaths: 1, causes: {}, recent: [reciente('s1', 'Muerta')] },
    });
    assert.deepEqual(visto('s1'), { id: 's1', nombre: 'Viva', role: 'S', x: 1, y: 2, tick: 3 });

    const raro = '{"nombre":1}';
    recordarVistos({ tick: 1, people: [persona({ id: 'j', name: raro })] });
    assert.equal(visto('j')?.nombre, raro);
    assert.equal(nombreConocido('j'), raro);
  });

  test('el nombre conocido prefiere la vista, luego la crónica y al final la memoria', () => {
    recordarVistos({ tick: 1, people: [persona({ id: 'a', name: 'Memoria' })] });
    assert.equal(nombreConocido('a'), 'Memoria');
    assert.equal(nombreConocido('a', null), 'Memoria');
    assert.equal(nombreConocido('a', { people: [] }), 'Memoria');
    assert.equal(nombreConocido('a', { people: [], demography: { deaths: 1, causes: {}, recent: [reciente('a', 'Crónica')] } }), 'Crónica');
    assert.equal(nombreConocido('a', {
      people: [persona({ id: 'a', name: 'Ahora' })],
      demography: { deaths: 0, causes: {}, recent: [reciente('a', 'Crónica')] },
    }), 'Ahora');
    assert.equal(nombreConocido('nadie'), undefined);
    assert.equal(nombreConocido('z', { people: [persona({ id: 'z', name: 'Uno' }), persona({ id: 'z', name: 'Dos' })] }), 'Uno');
  });

  test('idDeRol usa quien está en cuadro, si no el más antiguo de la memoria, si no s o i', () => {
    assert.equal(idDeRol('S'), 's');
    assert.equal(idDeRol('I'), 'i');
    recordarVistos({ tick: 1, people: [persona({ id: 's-viejo', name: 'S1', role: 'S' })] });
    recordarVistos({ tick: 2, people: [persona({ id: 's-nuevo', name: 'S2', role: 'S' })] });
    recordarVistos({ tick: 3, people: [persona({ id: 'i1', name: 'I', role: 'I' }), persona({ id: 'n', name: 'N', role: 'neighbor' })] });
    assert.equal(idDeRol('S'), 's-viejo');
    assert.equal(idDeRol('I', { people: [] }), 'i1');
    assert.equal(idDeRol('S', { people: [persona({ id: 's-ahora', name: 'SA', role: 'S' }), persona({ id: 's-tarde', name: 'ST', role: 'S' })] }), 's-ahora');
    recordarVistos({ tick: 4, people: [persona({ id: 's-viejo', name: 'S1', role: 'S' })] });
    assert.equal(idDeRol('S'), 's-nuevo');
    olvidarVistos();
    assert.equal(idDeRol('I'), 'i');
    assert.equal(visto('i1'), undefined);
  });

  test('al pasar de MAX_VISTOS se olvida a quien se vio hace más tiempo, no al recién tocado', () => {
    assert.equal(MAX_VISTOS, 5000);
    for (let i = 0; i < MAX_VISTOS; i += 1) recordarVistos({ tick: i, people: [persona({ id: `p${i}`, name: `N${i}` })] });
    assert.ok(visto('p0'));
    recordarVistos({ tick: 10_000, people: [persona({ id: 'p0', name: 'N0' })] });
    recordarVistos({ tick: 10_001, people: [persona({ id: 'extra', name: 'Extra' })] });
    assert.equal(visto('p1'), undefined);
    assert.equal(visto('p0')?.nombre, 'N0');
    assert.equal(visto('extra')?.nombre, 'Extra');
    assert.ok(visto('p2'));
    assert.ok(visto(`p${MAX_VISTOS - 1}`));
    olvidarVistos();
    assert.equal(visto('extra'), undefined);
  });

  test('retainViewState reabre, enfoca la identidad dentro del mismo detalle y devuelve el scroll después del foco', () => {
    const resumen = el('summary');
    const real = el('button', { 'data-person-link': 'isa', 'data-place-x': '3', 'data-place-y': '4', 'data-recipe': 'pan' });
    const señuelo = el('button', { 'data-person-link': 'isa', 'data-place-x': '3', 'data-place-y': '4', 'data-recipe': 'pan' });
    const bio = el('details', { 'data-detail': 'bio' }, [resumen, real], true);
    const cerrado = el('details', { 'data-detail': 'otro' }, [el('summary')], false);
    const panel = el('div', {}, [bio, cerrado, señuelo]);
    panel.scrollTop = 12.5;
    conDocumento(real, () => {
      const restaurar = retainViewState(comoPanel(panel));
      const bioNueva = el('details', { 'data-detail': 'bio' }, [
        el('summary'),
        el('button', { 'data-person-link': 'isa', 'data-place-x': '3' }),
        el('button', { 'data-person-link': 'isa', 'data-place-x': '3', 'data-place-y': '4', 'data-recipe': 'pan' }),
      ]);
      const otroNuevo = el('details', { 'data-detail': 'otro' }, [el('summary')]);
      const señueloNuevo = el('button', { 'data-person-link': 'isa', 'data-place-x': '3', 'data-place-y': '4', 'data-recipe': 'pan' });
      panel.reemplazar(bioNueva, otroNuevo, señueloNuevo);
      panel.scrollTop = 0;
      restaurar();
      assert.equal(bioNueva.open, true);
      assert.equal(otroNuevo.open, false);
      assert.equal(panel.scrollTop, 12.5);
      const enfocados = focos(panel);
      assert.equal(enfocados.length, 1);
      assert.equal(enfocados[0], bioNueva.children[2]);
      assert.deepEqual(enfocados[0]?.focusCalls, [{ preventScroll: true }]);
    });
  });

  test('sin atributos de identidad el foco vuelve al summary; si la identidad no reaparece, al contenedor', () => {
    const summary = el('summary');
    const bio = el('details', { 'data-detail': 'bio' }, [summary], true);
    const panel = el('div', {}, [bio]);
    panel.scrollTop = 4;
    conDocumento(summary, () => {
      const restaurar = retainViewState(comoPanel(panel));
      const summaryNuevo = el('summary');
      const bioNueva = el('details', { 'data-detail': 'bio' }, [summaryNuevo]);
      panel.reemplazar(bioNueva);
      restaurar();
      assert.equal(bioNueva.open, true);
      assert.deepEqual(focos(panel), [summaryNuevo]);
    });

    const boton = el('button', { 'data-recipe': 'pan', 'data-community': 'aldea' });
    const fichaAbierta = el('details', { 'data-detail': 'oficio' }, [el('summary'), boton], true);
    const panelIdentidad = el('div', {}, [fichaAbierta]);
    conDocumento(boton, () => {
      const restaurar = retainViewState(comoPanel(panelIdentidad));
      const incompleto = el('button', { 'data-recipe': 'pan' });
      const completo = el('div', { tabindex: '0', 'data-recipe': 'pan', 'data-community': 'aldea' });
      const nueva = el('details', { 'data-detail': 'oficio' }, [el('summary'), incompleto, completo]);
      panelIdentidad.reemplazar(nueva);
      restaurar();
      assert.deepEqual(focos(panelIdentidad), [completo]);
    });

    const perdido = el('button', { 'data-parent': 'raiz' });
    const panelPerdido = el('div', {}, [el('details', { 'data-detail': 'bio' }, [el('summary'), perdido], true)]);
    conDocumento(perdido, () => {
      const restaurar = retainViewState(comoPanel(panelPerdido));
      const summaryNuevo = el('summary');
      panelPerdido.reemplazar(el('details', { 'data-detail': 'bio' }, [summaryNuevo]));
      restaurar();
      assert.deepEqual(focos(panelPerdido), [panelPerdido]);
      assert.equal(summaryNuevo.focusCalls.length, 0);
    });
  });

  test('el foco en un suceso no salta a otro detalle, y un foco externo no se roba', () => {
    const boton = el('button', { 'data-recipe': 'pan' });
    const evento = el('div', { 'data-event-id': 'ev9' }, [boton]);
    const bio = el('details', { 'data-detail': 'bio' }, [el('summary'), el('button', { 'data-recipe': 'pan' })]);
    const panel = el('div', {}, [bio, evento]);
    panel.scrollTop = 7;
    conDocumento(boton, () => {
      const restaurar = retainViewState(comoPanel(panel));
      const botonNuevo = el('button', { 'data-recipe': 'pan' });
      const eventoNuevo = el('div', { 'data-event-id': 'ev9' }, [botonNuevo]);
      const bioNueva = el('details', { 'data-detail': 'bio' }, [el('summary'), el('button', { 'data-recipe': 'pan' })]);
      panel.reemplazar(bioNueva, eventoNuevo);
      panel.scrollTop = 0;
      restaurar();
      assert.equal(panel.scrollTop, 7);
      assert.deepEqual(focos(panel), [botonNuevo]);
      assert.equal(bioNueva.open, false);
    });

    const abierto = el('details', { 'data-detail': 'bio' }, [el('summary')], true);
    const panelExterno = el('div', {}, [abierto]);
    panelExterno.scrollTop = 3;
    const fuera = el('button');
    conDocumento(fuera, () => {
      const restaurar = retainViewState(comoPanel(panelExterno));
      const reabierto = el('details', { 'data-detail': 'bio' }, [el('summary')]);
      panelExterno.reemplazar(reabierto);
      panelExterno.scrollTop = 0;
      restaurar();
      assert.equal(reabierto.open, true);
      assert.equal(panelExterno.scrollTop, 3);
      assert.deepEqual(focos(panelExterno), []);
    });

    const panelNulo = el('div', {}, [el('details', { 'data-detail': 'bio' }, [], true)]);
    panelNulo.scrollTop = 1;
    conDocumento(null, () => {
      const restaurar = retainViewState(comoPanel(panelNulo));
      panelNulo.scrollTop = 0;
      const detalleNulo = panelNulo.children[0];
      assert.ok(detalleNulo);
      detalleNulo.open = false;
      restaurar();
      assert.equal(detalleNulo.open, true);
      assert.equal(panelNulo.scrollTop, 1);
      assert.deepEqual(focos(panelNulo), []);
    });
  });

  test('un detalle abierto sin data-detail reabre a todos los anónimos; sin document no hay a quién leer', () => {
    const anonimo = el('details', {}, [el('summary')], true);
    const tambien = el('details', {}, [el('summary')], false);
    const nombrado = el('details', { 'data-detail': 'bio' }, [el('summary')], false);
    const panel = el('div', {}, [anonimo, tambien, nombrado]);
    conDocumento(null, () => {
      const restaurar = retainViewState(comoPanel(panel));
      anonimo.open = false;
      restaurar();
      assert.equal(anonimo.open, true);
      assert.equal(tambien.open, true);
      assert.equal(nombrado.open, false);
    });
    conGlobales(ops => { ops.borrar('document'); }, () => {
      assert.throws(() => retainViewState(comoPanel(el('div'))), ReferenceError);
    });
  });

  test('la caché rechaza topes inválidos, nunca encoge y parte las coordenadas en trozos de 16', () => {
    assert.equal(PASOS_FRACCION, 16);
    assert.equal(PASOS_BRILLO, 8);
    assert.equal(new ClientTileCache().maxChunks, DEFAULT_MAX_CHUNKS);
    assert.equal(DEFAULT_MAX_CHUNKS, 256);
    for (const malo of [0, -1, 1.5, Number.NaN, Number.POSITIVE_INFINITY, -0]) {
      assert.throws(() => new ClientTileCache(malo), RangeError, `maxChunks ${malo}`);
    }
    const cache = new ClientTileCache(4);
    cache.ensureCapacity(2);
    cache.ensureCapacity(0);
    cache.ensureCapacity(-3);
    cache.ensureCapacity(0.4);
    cache.ensureCapacity(Number.NaN);
    cache.ensureCapacity(Number.POSITIVE_INFINITY);
    assert.equal(cache.maxChunks, 4);
    cache.ensureCapacity(10.8);
    assert.equal(cache.maxChunks, 10);
    cache.ingest([tesela(15, 15), tesela(16, 16), tesela(-1, -1), tesela(1.8, -0.2), tesela(Number.NaN, 0), tesela(Number.POSITIVE_INFINITY, 3)], 7);
    assert.equal(cache.chunkCount, 4);
    assert.equal(cache.tileCount, 4);
    assert.ok(cache.has(0, 0));
    assert.ok(cache.has(1, 1));
    assert.ok(cache.has(-1, -1));
    assert.ok(cache.has(0, -1));
    assert.equal(cache.peek(15, 15)?.x, 15);
    assert.equal(cache.peek(16, 15), undefined);
    assert.equal(cache.peek(15, 16), undefined);
    assert.equal(cache.peek(1.2, -0.1)?.x, 1.8);
    assert.equal(cache.peek(-1, -1)?.y, -1);
    assert.deepEqual(cache.peekStamp(15, 15), { tile: cache.peek(15, 15), tick: 7, epoca: 0 });
    assert.equal(cache.peekStamp(100, 100), undefined);
  });

  test('el LRU expulsa al más antiguo, avisa la expulsión y no vuelve a avisar un trozo que murió en la misma tanda', () => {
    const cache = new ClientTileCache(2);
    const avisos = observar(cache);
    const a = tesela(0, 0, { moisture: 0.1 });
    const b = tesela(16, 0, { moisture: 0.2 });
    cache.ingest([a, b], 1);
    assert.deepEqual(cache.chunkOrder(), ['0:0', '1:0']);
    const a2 = tesela(0, 0, { moisture: 0.3 });
    cache.ingest([a2], 2);
    assert.equal(cache.peek(0, 0), a2);
    assert.equal(cache.knowledgeRevision, 2);
    assert.deepEqual(cache.chunkOrder(), ['1:0', '0:0']);
    cache.ingest([tesela(32, 0)], 3);
    assert.equal(cache.peek(16, 0), undefined);
    assert.deepEqual(cache.chunkOrder(), ['0:0', '2:0']);
    assert.equal(cache.tileCount, 2);
    assert.equal(cache.knowledgeRevision, 4);
    cache.ingest([tesela(32, 0, { moisture: 0.4 }), tesela(0, 0, { moisture: 0.5 }), tesela(48, 0)], 4);
    assert.deepEqual(cache.chunkOrder(), ['0:0', '3:0']);
    assert.equal(cache.peek(32, 0), undefined);
    assert.equal(cache.peek(0, 0)?.moisture, 0.5);
    assert.equal(cache.peek(48, 0)?.x, 48);
    assert.equal(cache.tileCount, 2);
    assert.equal(cache.knowledgeRevision, 6);
    assert.deepEqual(avisos, [
      { tipo: 'trozo', cx: 0, cy: 0, sigue: true },
      { tipo: 'trozo', cx: 1, cy: 0, sigue: true },
      { tipo: 'trozo', cx: 0, cy: 0, sigue: true },
      { tipo: 'trozo', cx: 1, cy: 0, sigue: false },
      { tipo: 'trozo', cx: 2, cy: 0, sigue: true },
      { tipo: 'trozo', cx: 2, cy: 0, sigue: false },
      { tipo: 'trozo', cx: 0, cy: 0, sigue: true },
      { tipo: 'trozo', cx: 3, cy: 0, sigue: true },
    ]);
    const rev = cache.knowledgeRevision;
    cache.clear();
    cache.clear();
    assert.equal(cache.chunkCount, 0);
    assert.equal(cache.tileCount, 0);
    assert.equal(cache.knowledgeRevision, rev + 2);
    assert.deepEqual(avisos.slice(-2), [{ tipo: 'vacio' }, { tipo: 'vacio' }]);
  });

  test('peek no toca el LRU; componer sí, salvo que toda la ventana llegue viva', () => {
    const cache = new ClientTileCache(4);
    const vieja = tesela(0, 0, { moisture: 0.1 });
    cache.ingest([vieja, tesela(0, 1)], 1);
    cache.ingest([tesela(16, 0)], 2);
    assert.deepEqual(cache.chunkOrder(), ['0:0', '1:0']);
    cache.peek(0, 0);
    cache.peekStamp(0, 1);
    cache.ingest([], 3);
    assert.deepEqual(cache.chunkOrder(), ['0:0', '1:0']);
    const misma = cache.peek(0, 0);
    assert.ok(misma);
    cache.ingest([misma], 4, 2);
    assert.deepEqual(cache.chunkOrder(), ['1:0', '0:0']);
    assert.equal(cache.peekStamp(0, 0)?.tick, 4);
    assert.equal(cache.peekStamp(0, 0)?.epoca, 2);
    assert.equal(cache.peekStamp(0, 1)?.tick, 1);
    assert.equal(cache.knowledgeRevision, 3);

    const viva = tesela(0, 0, { moisture: 0.9 });
    const tapada = cache.composeViewport(0, 0, 1, 1, [viva]);
    assert.equal(tapada.tiles[0], viva);
    assert.equal(tapada.coverage, 1);
    assert.equal(tapada.staleCount, undefined);
    assert.equal(cache.peek(0, 0), misma);
    assert.deepEqual(cache.chunkOrder(), ['1:0', '0:0']);

    cache.ingest([tesela(32, 0)], 6);
    const promovida = cache.composeViewport(0, 0, 2, 1, [viva]);
    assert.equal(promovida.tiles.length, 1);
    assert.equal(promovida.coverage, 0.5);
    assert.deepEqual(cache.chunkOrder(), ['1:0', '2:0', '0:0']);

    cache.ingest([tesela(0, 0), tesela(1, 0), tesela(0, 1), tesela(1, 1)], 5);
    const orden = cache.composeViewport(0.9, 0.2, 2.9, 2).tiles.map(tile => `${tile.x},${tile.y}`);
    assert.deepEqual(orden, ['0,0', '1,0', '0,1', '1,1']);
    const fuera = tesela(9, 9);
    const ultima = tesela(1, 0, { moisture: 1 });
    const mezcla = cache.composeViewport(0, 0, 2, 1, [tesela(1, 0, { moisture: 0.2 }), ultima, fuera]);
    assert.deepEqual(mezcla.tiles.map(tile => tile.moisture), [0, 1]);
    assert.equal(cache.peek(1, 0)?.moisture, 0);
    assert.deepEqual(cache.composeViewport(100, 100, 3, 2), { tiles: [], coverage: 0 });
    assert.deepEqual(cache.composeViewport(0, 0, 0, 4), { tiles: [], coverage: 1 });
    assert.deepEqual(cache.composeViewport(0, 0, -5, 4), { tiles: [], coverage: 1 });
    assert.deepEqual(cache.composeViewport(0, 0, Number.NaN, 4), { tiles: [], coverage: 1 });
  });

  test('la ventana coherente descarta otro tick u otra época, cuenta lo obsoleto y solo promueve lo vigente', () => {
    const cache = new ClientTileCache(3);
    cache.ingest([tesela(0, 0), tesela(1, 0)], 1, 0);
    cache.ingest([tesela(16, 0)], 1, 0);
    assert.deepEqual(cache.chunkOrder(), ['0:0', '1:0']);
    const obsoleta = cache.composeCoherentViewport(0, 0, 2, 1, 2, 0);
    assert.deepEqual(obsoleta.tiles, []);
    assert.equal(obsoleta.staleCount, 2);
    assert.equal(obsoleta.coverage, 0);
    assert.deepEqual(cache.chunkOrder(), ['0:0', '1:0']);
    const otraEpoca = cache.composeViewport(0, 0, 1, 1, undefined, { tick: 1, epoca: 1 });
    assert.equal(otraEpoca.staleCount, 1);
    assert.equal(otraEpoca.tiles.length, 0);
    assert.deepEqual(cache.chunkOrder(), ['0:0', '1:0']);
    const viva = tesela(1, 0, { moisture: 0.7 });
    const mixta = cache.composeViewport(0, 0, 2, 1, [viva], { tick: 9 });
    assert.equal(mixta.tiles[0], viva);
    assert.equal(mixta.staleCount, 1);
    assert.equal(mixta.coverage, 0.5);
    assert.deepEqual(cache.chunkOrder(), ['0:0', '1:0']);
    const vigente = cache.composeViewport(0, 0, 1, 1, undefined, { tick: 1 });
    assert.equal(vigente.tiles.length, 1);
    assert.equal(vigente.staleCount, 0);
    assert.equal(vigente.coverage, 1);
    assert.deepEqual(cache.chunkOrder(), ['1:0', '0:0']);
    assert.deepEqual(cache.composeViewport(80, 80, 2, 2, undefined, { tick: 1 }), { tiles: [], coverage: 0, staleCount: 0 });
    assert.deepEqual(cache.composeCoherentViewport(0, 0, 0, 2, 1), { tiles: [], coverage: 1, staleCount: 0 });
    const negativa = new ClientTileCache(2);
    negativa.ingest([tesela(-2, -3), tesela(-1, -1), tesela(0, 0)], 6, 2);
    const ventana = negativa.composeCoherentViewport(-2, -3, 4, 4, 6, 2);
    assert.equal(ventana.staleCount, 0);
    assert.equal(ventana.tiles.length, 3);
    assert.equal(ventana.coverage, 3 / 16);
  });

  test('ingerir y expulsar conservan la última tesela de cada casilla viva y no pasan del tope', () => {
    const rnd = lcg(0xc0ffee);
    const max = 3;
    const cache = new ClientTileCache(max);
    const chunks = new Map<string, Map<string, { tile: Tile; tick: number; epoca: number }>>();
    const order: string[] = [];
    let stored = 0;
    let rev = 0;
    for (let n = 0; n < 80; n += 1) {
      const batch: { cx: number; cy: number; x: number; y: number; tile: Tile }[] = [];
      const count = 1 + (rnd() % 4);
      for (let i = 0; i < count; i += 1) {
        const cx = (rnd() % 6) - 2;
        const cy = (rnd() % 6) - 2;
        const x = cx * CHUNK_SIZE + (rnd() % CHUNK_SIZE);
        const y = cy * CHUNK_SIZE + (rnd() % CHUNK_SIZE);
        batch.push({ cx, cy, x, y, tile: tesela(x, y, { moisture: (n + i) / 100 }) });
      }
      const tiles = batch.map(item => item.tile);
      if (n % 11 === 0) tiles.push(tesela(Number.NaN, 0));
      if (n % 13 === 0) tiles.push(tesela(Number.POSITIVE_INFINITY, 1));
      cache.ingest(tiles, n, n % 3);
      const touched: string[] = [];
      const seen = new Set<string>();
      for (const item of batch) {
        const key = `${item.cx}:${item.cy}`;
        let cells = chunks.get(key);
        if (!cells) { cells = new Map(); chunks.set(key, cells); }
        const id = `${item.x},${item.y}`;
        if (!cells.has(id)) { stored += 1; rev += 1; }
        cells.set(id, { tile: item.tile, tick: n, epoca: n % 3 });
        if (!seen.has(key)) { seen.add(key); touched.push(key); }
      }
      for (const key of touched) {
        const indice = order.indexOf(key);
        if (indice >= 0) order.splice(indice, 1);
        order.push(key);
      }
      while (order.length > max) {
        const dead = order.shift();
        if (dead === undefined) break;
        stored -= chunks.get(dead)?.size ?? 0;
        chunks.delete(dead);
        rev += 1;
      }
      assert.deepEqual(cache.chunkOrder(), order, `orden en el paso ${n}`);
      assert.equal(cache.chunkCount, order.length);
      assert.ok(cache.chunkCount <= max);
      assert.equal(cache.tileCount, stored, `teselas en el paso ${n}`);
      assert.equal(cache.knowledgeRevision, rev, `revisión en el paso ${n}`);
      for (const cells of chunks.values()) {
        for (const celda of cells.values()) {
          assert.equal(cache.peek(celda.tile.x, celda.tile.y), celda.tile);
          const sello = cache.peekStamp(celda.tile.x, celda.tile.y);
          assert.equal(sello?.tick, celda.tick);
          assert.equal(sello?.epoca, celda.epoca);
        }
      }
      if (n % 19 === 0) {
        cache.clear();
        chunks.clear();
        order.length = 0;
        stored = 0;
        rev += 1;
        assert.equal(cache.knowledgeRevision, rev);
        assert.equal(cache.tileCount, 0);
        assert.deepEqual(cache.chunkOrder(), []);
      }
    }
  });

  test('suscribir avisa en orden, la baja es idempotente y un oyente que lanza no borra lo ya guardado', () => {
    const cache = new ClientTileCache(4);
    const primero: string[] = [];
    const segundo: string[] = [];
    const off = cache.subscribe(() => { primero.push('a'); });
    cache.subscribe(() => { segundo.push('b'); });
    cache.ingest([tesela(0, 0), tesela(1, 0)], 1);
    assert.deepEqual(primero, ['a']);
    assert.deepEqual(segundo, ['b']);
    off();
    off();
    cache.ingest([tesela(0, 2)], 2);
    assert.deepEqual(primero, ['a']);
    assert.deepEqual(segundo, ['b', 'b']);
    cache.subscribe(() => { throw new Error('oyente'); });
    let tercero = false;
    cache.subscribe(() => { tercero = true; });
    assert.throws(() => cache.ingest([tesela(2, 2)], 3), { message: 'oyente' });
    assert.equal(tercero, false);
    assert.equal(cache.peek(2, 2)?.x, 2);
    assert.equal(cache.tileCount, 4);
  });

  test('mismaMat compara por valor y firmaMat solo cambia con lo que el ojo distingue', () => {
    assert.equal(mismaMat(undefined, undefined), true);
    assert.equal(mismaMat([], []), true);
    const misma = [[1, 0.5]] as [number, number][];
    assert.equal(mismaMat(misma, misma), true);
    assert.equal(mismaMat([[1, 0.5], [2, 0.25]], [[1, 0.5], [2, 0.25]]), true);
    assert.equal(mismaMat([[1, 0.5]], [[1, 0.6]]), false);
    assert.equal(mismaMat([[1, 0.5]], undefined), false);
    assert.equal(mismaMat(undefined, []), false);
    assert.equal(mismaMat([[1, 1]], [[1, 1], [2, 0]]), false);
    const aleatorio = lcg(2);
    for (let i = 0; i < 30; i += 1) {
      const n = aleatorio() % 4;
      const izquierda: [number, number][] = [];
      for (let k = 0; k < n; k += 1) izquierda.push([aleatorio() % 20, (aleatorio() % 100) / 100]);
      const copia = izquierda.map(par => [par[0], par[1]] as [number, number]);
      assert.equal(mismaMat(izquierda, copia), true);
      const primera = copia[0];
      if (primera) {
        const distinta = copia.map(par => [par[0], par[1]] as [number, number]);
        const cabeza = distinta[0];
        if (cabeza) distinta[0] = [cabeza[0], cabeza[1] + 0.01];
        assert.equal(mismaMat(izquierda, distinta), false);
      }
    }

    const paso = (fraccion: number): number => Math.round(Math.max(0, Math.min(1, fraccion)) * PASOS_FRACCION);
    assert.equal(firmaMat(undefined, undefined, 0.5), 0);
    assert.equal(firmaMat([], undefined, 0), 0);
    assert.notEqual(firmaMat([], 1600, 0), 0);
    assert.equal(firmaMat([[1, 0.5]], 290, 0.5), firmaMat([[1, 0.5]], undefined, 0.5));
    assert.equal(firmaMat([[1, 0.5]], Number.NaN, 0.4), firmaMat([[1, 0.5]], undefined, 0.4));
    assert.notEqual(firmaMat([[1, 0.5]], 290, 0.5), firmaMat([[1, 0.5]], 1600, 0.5));
    assert.equal(firmaMat([[1, 1]], 200, -1), firmaMat([[1, 1]], 200, 0));
    assert.equal(firmaMat([[1, 1]], 200, 2), firmaMat([[1, 1]], 200, 1));
    assert.notEqual(firmaMat([[1, 1]], 200, 0), firmaMat([[1, 1]], 200, 1));
    assert.equal(firmaMat([[1, 2]], undefined, 0), firmaMat([[1, 1]], undefined, 0));
    assert.equal(firmaMat([[1, -1]], undefined, 0), firmaMat([[1, 0]], undefined, 0));
    assert.notEqual(firmaMat([[1, 0.5], [2, 0.5]], undefined, 0), firmaMat([[2, 0.5], [1, 0.5]], undefined, 0));
    const sinColor = firmaMat([[8, 0.25]], undefined, 0, () => false);
    const conColor = firmaMat([[8, 0.25]], undefined, 0, () => true);
    assert.notEqual(sinColor, conColor);
    assert.equal(conColor, firmaMat([[8, 0.25]], undefined, 0));
    const fracciones = lcg(1);
    for (let i = 0; i < 40; i += 1) {
      const base = (fracciones() % 1000) / 1000;
      const cerca = base + ((fracciones() % 3) - 1) * 0.001;
      const firmaA = firmaMat([[3, base]], 290, 0.2);
      const firmaB = firmaMat([[3, cerca]], 290, 0.2);
      assert.equal(firmaA === firmaB, paso(base) === paso(cerca));
      if (firmaA !== 0) {
        assert.ok(firmaA >= 1);
        assert.equal(firmaA >>> 0, firmaA);
      }
    }
  });

  test('la paleta aprende una vez, ignora el mismo color y olvida los ids al cambiar de mundo', () => {
    const paleta = new PaletaSustancias();
    assert.equal(paleta.version, 0);
    assert.equal(paleta.size, 0);
    assert.equal(paleta.ingest(undefined), false);
    assert.equal(paleta.ingest([]), false);
    const lista = [sustancia(1, 0xff0000, 3, [1, 0, 2])];
    assert.equal(paleta.ingest(lista), true);
    assert.equal(paleta.version, 1);
    lista.push(sustancia(2, 0x00ff00));
    assert.equal(paleta.ingest(lista), false);
    assert.equal(paleta.conoce(2), false);
    assert.equal(paleta.ingest([sustancia(1, 0xff0000, 9), sustancia(2, 0x00ff00)]), true);
    assert.equal(paleta.version, 2);
    assert.equal(paleta.size, 2);
    assert.equal(paleta.densidad(1), 3);
    assert.deepEqual(paleta.color(1), [255, 0, 0]);
    assert.deepEqual(paleta.color(2), [0, 255, 0]);
    assert.deepEqual(paleta.atomos(1), [1, 0, 2]);
    assert.deepEqual(paleta.atomos(99), []);
    assert.equal(paleta.color(99), undefined);
    assert.equal(paleta.densidad(99), undefined);
    assert.equal(paleta.ingest([sustancia(1, 0x040000), sustancia(2, 0x00ff00)]), true);
    assert.deepEqual(paleta.color(1), [8, 0, 0]);
    assert.equal(paleta.densidad(1), 1);
    assert.equal(paleta.ingest([sustancia(1, 0x050000, 4)]), false);
    assert.equal(paleta.densidad(1), 1);
    const blanca = new PaletaSustancias();
    blanca.ingest([sustancia(5, 0xffffff)]);
    assert.deepEqual(blanca.color(5), [255, 255, 255]);
    blanca.ingest([sustancia(6, 0, Number.NaN), sustancia(7, 0, -3), sustancia(8, 0, Number.POSITIVE_INFINITY)]);
    assert.equal(blanca.densidad(6), undefined);
    assert.equal(blanca.densidad(7), undefined);
    assert.equal(blanca.densidad(8), undefined);
    const sinProp = { id: 9, clase: ClaseSustancia.Unidad, atomos: [4], enlaces: [], masa: 1 } as unknown as SustanciaVista;
    assert.equal(blanca.ingest([sinProp]), true);
    assert.deepEqual(blanca.color(9), [0, 0, 0]);
    assert.deepEqual(blanca.atomos(9), [4]);
    const version = paleta.version;
    paleta.clear();
    assert.equal(paleta.conoce(1), false);
    assert.equal(paleta.size, 0);
    assert.equal(paleta.version, version + 1);
    assert.equal(paleta.ingest(lista), true);
    const vacia = new PaletaSustancias();
    vacia.clear();
    assert.equal(vacia.version, 1);
  });

  test('decidirModo obedece ?modo=, luego lo guardado, y solo entonces la heurística del dispositivo', () => {
    const casos: { nombre: string; ambiente: Ambiente; semilla?: (mem: Memoria) => void; esperado: Modo; sonda: number; guardado?: string | null }[] = [
      { nombre: 'escritorio capaz', ambiente: { small: false, memory: 8, webgl: 'si' }, esperado: 'completo', sonda: 1, guardado: null },
      { nombre: 'pantalla chica corta antes de WebGL', ambiente: { small: true, memory: 1, webgl: 'no' }, esperado: 'observador', sonda: 0 },
      { nombre: 'poca memoria corta antes de WebGL', ambiente: { small: false, memory: 3.5, webgl: 'si' }, esperado: 'observador', sonda: 0 },
      { nombre: 'cuatro gigas ya no es poca memoria', ambiente: { memory: 4, webgl: 'si' }, esperado: 'completo', sonda: 1 },
      { nombre: 'memoria cero es poca', ambiente: { memory: 0, webgl: 'si' }, esperado: 'observador', sonda: 0 },
      { nombre: 'NaN no cuenta como poca memoria', ambiente: { memoriaRara: Number.NaN, webgl: 'si' }, esperado: 'completo', sonda: 1 },
      { nombre: 'deviceMemory texto no cuenta', ambiente: { memoriaRara: '2', webgl: 'si' }, esperado: 'completo', sonda: 1 },
      { nombre: 'sin navigator', ambiente: { sinNavigator: true, webgl: 'si' }, esperado: 'completo', sonda: 1 },
      { nombre: 'sin WebGL2', ambiente: { webgl: 'no' }, esperado: 'observador', sonda: 0 },
      { nombre: 'getContext que lanza', ambiente: { webgl: 'lanza-contexto' }, esperado: 'observador', sonda: 0 },
      { nombre: 'sin document', ambiente: { sinDocument: true }, esperado: 'observador', sonda: 0 },
      { nombre: 'createElement que lanza', ambiente: { documentLanza: true }, esperado: 'observador', sonda: 0 },
      { nombre: 'getExtension que lanza no invalida el contexto', ambiente: { webgl: 'lanza-extension' }, esperado: 'completo', sonda: 0 },
      { nombre: 'sin WEBGL_lose_context sigue siendo completo', ambiente: { webgl: 'sin-extension' }, esperado: 'completo', sonda: 0 },
      { nombre: 'sin getExtension sigue siendo completo', ambiente: { webgl: 'sin-metodo' }, esperado: 'completo', sonda: 0 },
      { nombre: 'sin matchMedia no es pantalla chica', ambiente: { sinMedia: true, webgl: 'si' }, esperado: 'completo', sonda: 1 },
      { nombre: 'location.search que lanza cae a la heurística', ambiente: { searchLanza: true, webgl: 'si' }, esperado: 'completo', sonda: 1 },
      { nombre: 'query observador manda y se guarda', ambiente: { query: 'modo=observador', webgl: 'si' }, esperado: 'observador', sonda: 0, guardado: 'observador' },
      { nombre: 'query completo manda en un dispositivo pobre', ambiente: { query: 'foo=1&modo=completo&bar=2', small: true, memory: 1, webgl: 'no' }, esperado: 'completo', sonda: 0, guardado: 'completo' },
      { nombre: 'query desconocida no pisa lo guardado', ambiente: { query: 'modo=turbo', small: true, webgl: 'no' }, semilla: mem => { mem.datos.set('atlas-modo', 'completo'); }, esperado: 'completo', sonda: 0, guardado: 'completo' },
      { nombre: 'query vacía no es un modo', ambiente: { query: 'modo=', webgl: 'si' }, esperado: 'completo', sonda: 1, guardado: null },
      { nombre: 'mayúsculas no son un modo', ambiente: { query: 'modo=Observador', webgl: 'si' }, esperado: 'completo', sonda: 1 },
      { nombre: 'lo guardado gana a la heurística', ambiente: { small: true, memory: 1, webgl: 'no' }, semilla: mem => { mem.datos.set('atlas-modo', 'completo'); }, esperado: 'completo', sonda: 0, guardado: 'completo' },
      { nombre: 'JSON guardado no es un modo', ambiente: { webgl: 'si' }, semilla: mem => { mem.datos.set('atlas-modo', '{"modo":"observador"}'); }, esperado: 'completo', sonda: 1, guardado: '{"modo":"observador"}' },
      { nombre: 'texto con espacios no es un modo', ambiente: { webgl: 'si' }, semilla: mem => { mem.datos.set('atlas-modo', ' observador'); }, esperado: 'completo', sonda: 1 },
    ];
    for (const caso of casos) {
      const mem = memoria();
      caso.semilla?.(mem);
      conAmbiente({ ...caso.ambiente, mem }, ctx => {
        assert.equal(decidirModo(), caso.esperado, caso.nombre);
        assert.equal(ctx.pista.perdidos, caso.sonda, caso.nombre);
        if (caso.esperado === 'completo' && caso.sonda === 1) assert.deepEqual(ctx.pista.contextos, ['webgl2']);
        const llegaAHeuristica = !caso.ambiente.query && !caso.semilla && !caso.ambiente.sinMedia;
        if (llegaAHeuristica) assert.equal(ctx.pista.consulta, '(max-width: 700px)', caso.nombre);
        if (caso.guardado !== undefined) assert.equal(ctx.mem.datos.get('atlas-modo') ?? null, caso.guardado, caso.nombre);
      });
    }
  });

  test('setModo recuerda la elección y tolera almacenamiento ausente o que lanza', () => {
    conAmbiente({ webgl: 'si' }, ctx => {
      setModo('observador');
      assert.equal(ctx.mem.datos.get('atlas-modo'), 'observador');
      assert.equal(decidirModo(), 'observador');
      setModo('completo');
      assert.equal(decidirModo(), 'completo');
      assert.equal(ctx.pista.perdidos, 0, 'con elección guardada no se sonda WebGL');
      ctx.mem.datos.delete('atlas-modo');
      assert.equal(decidirModo(), 'completo');
      assert.equal(ctx.pista.perdidos, 1);
      assert.equal(decidirModo(), 'completo');
      assert.equal(ctx.pista.perdidos, 2, 'la heurística no se memoriza: cada visita vuelve a sondar');
      assert.equal(ctx.mem.datos.has('atlas-modo'), false);
    });
    const lectura = memoriaQueLanza('leer');
    lectura.datos.set('atlas-modo', 'observador');
    conAmbiente({ mem: lectura, webgl: 'si' }, () => {
      assert.equal(decidirModo(), 'completo');
    });
    const escritura = memoriaQueLanza('escribir');
    conAmbiente({ mem: escritura, query: 'modo=observador', webgl: 'si' }, () => {
      assert.equal(decidirModo(), 'observador');
      assert.equal(escritura.datos.has('atlas-modo'), false);
      assert.doesNotThrow(() => setModo('completo'));
    });
    conAmbiente({ sinStorage: true, webgl: 'si' }, () => {
      assert.doesNotThrow(() => setModo('observador'));
      assert.equal(decidirModo(), 'completo');
    });
    conAmbiente({ mediaLanza: true, webgl: 'si' }, ctx => {
      assert.throws(() => decidirModo(), /media/);
      assert.equal(ctx.pista.perdidos, 0);
    });
  });

  test('rendererProfile sale solo del modo: completo hasta 3× sin tope, observador a 1× y 30 fps', () => {
    assert.deepEqual(rendererProfile('completo'), { dprCeiling: 3, fpsCap: null });
    assert.deepEqual(rendererProfile('observador'), { dprCeiling: 1, fpsCap: 30 });
    assert.deepEqual(rendererProfile('completo'), rendererProfile('completo'));
    assert.notDeepEqual(rendererProfile('completo'), rendererProfile('observador'));
    assert.equal(modoDeAjustes({ preset: 'ligero' }), 'observador');
    assert.equal(modoDeAjustes({ preset: 'ultra' }), 'completo');
    assert.equal(modoDeAjustes({ preset: 'equilibrado' }), 'completo');
  });

  test('las guardas aceptan la forma mínima y rechazan nulos, no finitos y listas rotas', () => {
    assert.equal(validDirectory(directorio()), true);
    assert.equal(validDirectory(directorio({ tick: 'no', extra: 1 })), true);
    assert.equal(validMap(mapa()), true);
    assert.equal(validMap(mapa({ chunks: [], markers: [], nota: true })), true);
    assert.equal(validWhisper(susurro()), true);
    assert.equal(validWhisper(susurro({ status: 'cualquier-cosa', intent: '', note: '' })), true);
    assert.equal(validWhispers({ whispers: [] }), true);
    assert.equal(validWhispers({ tick: 'no', whispers: [susurro()] }), true);
    assert.equal(validWhisperResult({ whisper: susurro() }), true);
    assert.equal(validWhisperResult({ ok: false, whisper: susurro() }), true);

    const limites = Object.create(null) as Record<string, unknown>;
    limites.minCx = -0; limites.maxCx = 1; limites.minCy = 2; limites.maxCy = 3;
    const suelto = Object.create(null) as Record<string, unknown>;
    suelto.bounds = limites; suelto.chunks = []; suelto.markers = [];
    assert.equal(validMap(suelto), true);

    for (const clave of ['people', 'communities', 'structures', 'herds']) {
      assert.equal(validDirectory(directorio({ [clave]: [null] })), false, clave);
      assert.equal(validDirectory(directorio({ [clave]: [{}] })), false, clave);
      assert.equal(validDirectory(directorio({ [clave]: 'x' })), false, clave);
      const sinLista = directorio();
      delete sinLista[clave];
      assert.equal(validDirectory(sinLista), false, clave);
    }
    assert.equal(validDirectory(directorio({ people: [personaDir({ x: Number.NaN })] })), false);
    assert.equal(validDirectory(directorio({ people: [personaDir({ id: 1 })] })), false);
    assert.equal(validDirectory(directorio({ herds: [{ species: 'deer', x: 1, y: 1, count: Number.POSITIVE_INFINITY }] })), false);
    assert.equal(validDirectory(directorio({ herds: [{ species: 'deer', x: 1, y: 1, count: 0 }] })), true);
    assert.equal(validDirectory(directorio({ herds: [{ species: 'deer', x: 1, y: 1, count: -1 }] })), true);
    assert.equal(validDirectory(directorio({ structures: [{ name: 'Choza', x: 1, y: 1 }] })), true);
    assert.equal(validDirectory(null), false);
    assert.equal(validDirectory([]), false);
    assert.equal(validDirectory('x'), false);

    assert.equal(validMap(mapa({ chunks: [null] })), false);
    assert.equal(validMap(mapa({ markers: [null] })), false);
    assert.equal(validMap(mapa({ markers: undefined })), false);
    assert.equal(validMap(mapa({ bounds: null })), false);
    assert.equal(validMap(mapa({ bounds: [] })), false);
    assert.equal(validMap(mapa({ chunks: [{ cx: 0, cy: 0 }] })), false);
    assert.equal(validMap(mapa({ chunks: [{ cx: 0, cy: 0, cells: 1 }] })), false);
    assert.equal(validMap(mapa({ chunks: [{ cx: Number.POSITIVE_INFINITY, cy: 0, cells: '' }] })), false);
    assert.equal(validMap(mapa({ markers: [{ x: 1, y: 1 }] })), false);
    assert.equal(validMap(mapa({ markers: [{ x: '1', y: 1, kind: 'S' }] })), false);
    assert.equal(validMap(mapa({ chunks: [], markers: [{ x: 1, y: 1, kind: '' }] })), true);
    assert.equal(validMap(null), false);
    assert.equal(validMap([]), false);

    assert.equal(validWhisper(susurro({ createdTick: Number.NaN })), false);
    assert.equal(validWhisper(susurro({ x: '1' })), false);
    assert.equal(validWhisper(susurro({ id: 1 })), false);
    assert.equal(validWhisper(null), false);
    assert.equal(validWhisper([]), false);
    assert.equal(validWhispers({ whispers: [null] }), false);
    assert.equal(validWhispers({ whispers: [susurro({ intent: 1 })] }), false);
    assert.equal(validWhispers({ whispers: {} }), false);
    assert.equal(validWhispers(null), false);
    assert.equal(validWhisperResult({ ok: true, whisper: null }), false);
    assert.equal(validWhisperResult({ ok: true }), false);
    assert.equal(validWhisperResult(null), false);
  });

  test('fetchJson exige HTTP 2xx y la forma, y propaga red, JSON roto, tiempo y cancelación', async () => {
    const original = globalThis.fetch;
    const latido = setInterval(() => undefined, 1000);
    type Fase =
      | { tipo: 'json'; ok: boolean; cuerpo: unknown }
      | { tipo: 'json-lanza' }
      | { tipo: 'red' }
      | { tipo: 'cuelga' };
    let fase: Fase = { tipo: 'json', ok: true, cuerpo: directorio() };
    let lecturas = 0;
    const llamadas: { url: string; credentials: RequestCredentials | undefined; cache: RequestCache | undefined; aborted: boolean }[] = [];
    globalThis.fetch = (async (url: string, init?: RequestInit) => {
      const actual = fase;
      llamadas.push({ url: String(url), credentials: init?.credentials, cache: init?.cache, aborted: init?.signal?.aborted === true });
      if (actual.tipo === 'red') throw new TypeError('red caída');
      if (actual.tipo === 'cuelga') {
        const signal = init?.signal;
        if (signal?.aborted) throw new Error('abortado');
        return await new Promise((resolve, reject) => {
          if (!signal) { reject(new Error('sin señal')); return; }
          signal.addEventListener('abort', () => reject(new Error('abortado')), { once: true });
          void resolve;
        });
      }
      if (actual.tipo === 'json-lanza') return { ok: true, json: async () => { throw new SyntaxError('JSON roto'); } };
      const cuerpo = actual.cuerpo;
      return { ok: actual.ok, json: async () => { lecturas += 1; return cuerpo; } };
    }) as typeof fetch;
    try {
      const sesion = new AbortController();
      const cuerpo = directorio();
      fase = { tipo: 'json', ok: true, cuerpo };
      assert.equal(await fetchJson('/api/directory', sesion.signal, validDirectory), cuerpo);
      assert.equal(llamadas[0]?.credentials, 'same-origin');
      assert.equal(llamadas[0]?.cache, 'no-store');
      assert.equal(llamadas[0]?.aborted, false);
      assert.equal(lecturas, 1);
      const susurros = { tick: 4, whispers: [susurro()] };
      fase = { tipo: 'json', ok: true, cuerpo: susurros };
      assert.deepEqual(await fetchJson('/api/whispers', sesion.signal, validWhispers), susurros);
      fase = { tipo: 'json', ok: true, cuerpo: { whisper: susurro() } };
      assert.equal(validWhisperResult(await fetchJson('/api/whisper', sesion.signal, validWhisperResult)), true);

      const lecturasAntes = lecturas;
      fase = { tipo: 'json', ok: false, cuerpo };
      await assert.rejects(fetchJson('/api/directory', sesion.signal, validDirectory), (error: unknown) => error instanceof Error && error.message === 'Información no disponible.');
      assert.equal(lecturas, lecturasAntes);
      fase = { tipo: 'json', ok: true, cuerpo: directorio({ people: [null] }) };
      await assert.rejects(fetchJson('/api/directory', sesion.signal, validDirectory), (error: unknown) => error instanceof Error && error.message === 'Información con forma inesperada.');
      fase = { tipo: 'json-lanza' };
      await assert.rejects(fetchJson('/api/directory', sesion.signal, validDirectory), SyntaxError);
      fase = { tipo: 'red' };
      await assert.rejects(fetchJson('/api/directory', sesion.signal, validDirectory), (error: unknown) => error instanceof TypeError && /red/.test(error.message));

      fase = { tipo: 'cuelga' };
      await assert.rejects(fetchJson('/api/directory', sesion.signal, validDirectory, 30), /abortado/);
      const colgado = fetchJson('/api/directory', sesion.signal, validDirectory, 60_000);
      sesion.abort();
      await assert.rejects(colgado, /abortado/);
      const ya = new AbortController();
      ya.abort();
      await assert.rejects(fetchJson('/api/directory', ya.signal, validDirectory, 5000), /abortado/);
      assert.equal(llamadas.at(-1)?.aborted, true);
    } finally {
      clearInterval(latido);
      globalThis.fetch = original;
    }
  });

  test('el silencio solo persiste con la clave exacta y sobrevive a un almacenamiento que lanza o a JSON corrupto', () => {
    assert.equal(SOUND_MUTED_KEY, 'carta.soundMuted');
    const store = memoria();
    assert.equal(loadSoundMuted(store), false);
    assert.equal(loadSoundMuted(null), false);
    assert.equal(loadSoundMuted(undefined), false);
    saveSoundMuted(null, true);
    saveSoundMuted(undefined, false);
    saveSoundMuted(store, true);
    assert.equal(store.datos.get(SOUND_MUTED_KEY), '1');
    assert.equal(loadSoundMuted(store), true);
    saveSoundMuted(store, false);
    assert.equal(store.datos.has(SOUND_MUTED_KEY), false);
    assert.equal(loadSoundMuted(store), false);
    for (const raro of ['{', '{"muted":true}', 'null', 'undefined', '0', 'true', '1 ', ' 1', 'yes']) {
      store.datos.set(SOUND_MUTED_KEY, raro);
      assert.equal(loadSoundMuted(store), false, raro);
    }
    store.datos.set(SOUND_MUTED_KEY, '1');
    assert.equal(loadSoundMuted(store), true);
    const lectura = memoriaQueLanza('leer');
    lectura.datos.set(SOUND_MUTED_KEY, '1');
    assert.equal(loadSoundMuted(lectura), false);
    const escritura = memoriaQueLanza('escribir');
    assert.doesNotThrow(() => saveSoundMuted(escritura, true));
    assert.equal(escritura.datos.has(SOUND_MUTED_KEY), false);
    assert.equal(loadSoundMuted(escritura), false);
    const borrado = memoriaQueLanza('borrar');
    borrado.datos.set(SOUND_MUTED_KEY, '1');
    assert.doesNotThrow(() => saveSoundMuted(borrado, false));
    assert.equal(borrado.datos.get(SOUND_MUTED_KEY), '1');
    assert.equal(loadSoundMuted(borrado), true);
  });

  test('el primer gesto reintenta, ignora teclas que no activan y se desarma al conseguirlo', () => {
    assert.deepEqual([...UNLOCK_EVENTS], ['pointerdown', 'pointerup', 'touchend', 'click', 'keydown']);
    const blanco = new Blanco();
    const vistosEventos: string[] = [];
    let listo = false;
    const soltar = armFirstGesture(blanco, event => {
      vistosEventos.push(event.type);
      return listo;
    });
    assert.deepEqual(blanco.altas.map(alta => alta.type), [...UNLOCK_EVENTS]);
    assert.ok(blanco.altas.every(alta => alta.capture && alta.passive));
    for (const tecla of ['Escape', 'Shift', 'Control', 'Alt', 'Meta', 'CapsLock', 'Tab']) blanco.emitir('keydown', { key: tecla });
    assert.deepEqual(vistosEventos, []);
    blanco.emitir('pointerdown', { key: 'Escape' });
    blanco.emitir('keydown', { key: 'escape' });
    blanco.emitir('keydown', {});
    blanco.emitir('keydown', { key: 'a' });
    assert.deepEqual(vistosEventos, ['pointerdown', 'keydown', 'keydown', 'keydown']);
    listo = true;
    blanco.emitir('pointerup');
    assert.deepEqual(blanco.bajas.map(baja => baja.type), [...UNLOCK_EVENTS]);
    assert.ok(blanco.bajas.every(baja => baja.capture));
    blanco.emitir('click');
    assert.equal(vistosEventos.at(-1), 'pointerup');
    soltar();
    soltar();
    assert.equal(blanco.bajas.length, UNLOCK_EVENTS.length);
  });

  test('un filtro que falla no bloquea el desbloqueo, y un intento que lanza deja el gesto armado', () => {
    const filtrado = new Blanco();
    const intentos: string[] = [];
    const soltarFiltro = armFirstGesture(filtrado, event => { intentos.push(event.type); return false; }, {
      skip: event => {
        if (event.type === 'click') return true;
        if (event.type === 'pointerdown') throw new Error('filtro');
        return false;
      },
    });
    filtrado.emitir('click');
    filtrado.emitir('pointerdown');
    filtrado.emitir('keydown', { key: 'Enter' });
    assert.deepEqual(intentos, ['pointerdown', 'keydown']);
    soltarFiltro();
    filtrado.emitir('pointerup');
    assert.deepEqual(intentos, ['pointerdown', 'keydown']);

    const fragil = new Blanco();
    let n = 0;
    const soltar = armFirstGesture(fragil, () => {
      n += 1;
      if (n === 1) throw new Error('audio');
      return true;
    });
    fragil.emitir('click');
    fragil.emitir('touchend');
    fragil.emitir('pointerup');
    assert.equal(n, 2);
    soltar();
  });
});
