/**
 * V34 · Frente C — Modo Consola entre barras, navegación ≤ 2 clics, Esc por capas y limpieza CSS.
 *
 * Lo que se puede ejecutar sin navegador se ejecuta de verdad (Notebook, PanelManager, guardas de teclado, Esc, cámara);
 * lo que vive en `game.ts` (que toca `document` al importarse) se ata al código con lecturas de fuente, como el resto de
 * las pruebas del cliente.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { chromium, expect, type Page } from '@playwright/test';
import { createBrowserTestServer as createServer } from './lib/vite.js';
import { createWorld, projectWorld } from '../src/world/index.js';
import {
  ANCLAS_MUNDO, CONSOLA_MOVIL_MAX, CONSOLA_PESTANAS, Notebook, desplazamientoCentroLibre, enCampoDeTexto, esAtajoDeLetra,
  inspectorSeccionOculta, resolverEsc, textoBandaModo, type CapasEsc, type NotebookMode, type NotebookPage,
} from '../src/client/notebook.js';
import { PanelManager, makeFloatingPanel, type FloatingPanel, type PanelRect } from '../src/client/panel-manager.js';
import { OBSERVER_HIDDEN_IDS, applyObserverOnly, rotuloMaximizar, worldShell } from '../src/client/world-shell.js';
import { icon } from '../src/client/ui-catalog.js';
import { Landscape } from '../src/client/landscape.js';

const fuente = (archivo: string): string => readFileSync(new URL(`../src/client/${archivo}`, import.meta.url), 'utf8');

/* ───────────────────────── Notebook: modo y pila ───────────────────────── */

class Nodo {
  hidden = true; open = false; focused = false;
  attrs = new Map<string, string>(); clases = new Set<string>();
  classList = { toggle: (c: string, on?: boolean) => { if (on ?? !this.clases.has(c)) this.clases.add(c); else this.clases.delete(c); }, add: (c: string) => this.clases.add(c), remove: (c: string) => this.clases.delete(c), contains: (c: string) => this.clases.has(c) };
  setAttribute(k: string, v: string) { this.attrs.set(k, v); }
  focus() { this.focused = true; }
  show() { this.open = true; } close() { this.open = false; }
}
type Pagina = NotebookPage;
const PAGINAS: Pagina[] = ['population', 'inspector', 'stats', 'settings', 'whisper', 'chronicle'];
const idPanel = (p: Pagina) => p === 'chronicle' ? '#chronicle-dialog' : `#${p}-drawer`;
const idGatillo = (p: Pagina) => ({ population: 'population-toggle', inspector: 'inspector-toggle', stats: 'stats-toggle', settings: 'settings-toggle', whisper: 'whisper-toggle', chronicle: 'chronicle-button' })[p];

function cuaderno(ancho: number) {
  const vista = Object.assign(new EventTarget(), { innerWidth: ancho });
  const nodos = new Map<string, Nodo>();
  for (const p of PAGINAS) { nodos.set(idPanel(p), new Nodo()); nodos.set(`#${idGatillo(p)}`, new Nodo()); }
  nodos.set('#observe-tool', new Nodo());
  const clasesRaiz = new Set<string>(); const atributosRaiz = new Map<string, string>();
  const raiz = {
    ownerDocument: { defaultView: vista }, querySelector: (id: string) => nodos.get(id),
    classList: { toggle: (c: string, on: boolean) => on ? clasesRaiz.add(c) : clasesRaiz.delete(c) },
    setAttribute: (k: string, v: string) => atributosRaiz.set(k, v),
  };
  const maximizados = new Map<string, boolean[]>(); const frente: string[] = [];
  const paneles = Object.fromEntries(PAGINAS.filter(p => p !== 'chronicle').map(p => [p, {
    bringToFront: () => frente.push(p), isMaximized: () => (maximizados.get(p) ?? [false]).at(-1)!,
    setMaximized: (on: boolean) => { maximizados.set(p, [...(maximizados.get(p) ?? []), on]); },
  }])) as unknown as Record<Pagina, FloatingPanel>;
  const cambios: [NotebookMode, Pagina | null][] = [];
  const libro = new Notebook(raiz as unknown as HTMLElement, paneles);
  libro.onModeChange = (modo, pagina) => cambios.push([modo, pagina]);
  const visible = (p: Pagina) => p === 'chronicle' ? nodos.get('#chronicle-dialog')!.open : !nodos.get(idPanel(p))!.hidden;
  const activa = (p: Pagina) => nodos.get(idPanel(p))!.clases.has('is-consola-active');
  return { vista, nodos, libro, clasesRaiz, atributosRaiz, maximizados, cambios, frente, visible, activa };
}

test('Notebook nace en dock, y max exige una ventana abierta y escritorio (> 760 px)', () => {
  const h = cuaderno(1280);
  assert.equal(h.libro.getMode(), 'dock'); assert.equal(h.libro.isMaximized(), false);
  assert.equal(h.libro.setMode('max'), false, 'sin ninguna ventana abierta no hay nada que maximizar');
  assert.equal(h.libro.toggleMode(), false); assert.equal(h.clasesRaiz.has('consola-max'), false);
  h.libro.show('population');
  assert.equal(h.libro.setMode('max'), true);
  assert.equal(h.libro.isMaximized(), true);
  assert.ok(h.clasesRaiz.has('consola-max')); assert.equal(h.atributosRaiz.get('data-consola-max'), 'true');
  assert.ok(h.activa('population'));
  assert.equal(h.libro.toggleMode(), false, 'toggle vuelve a dock');
  assert.equal(h.libro.getMode(), 'dock'); assert.ok(!h.clasesRaiz.has('consola-max')); assert.ok(!h.activa('population'));
  assert.ok(h.libro.isOpen('population'), 'contraer no cierra la consola');
  const movil = cuaderno(CONSOLA_MOVIL_MAX);
  movil.libro.show('stats');
  assert.equal(movil.libro.setMode('max'), false, 'en móvil (≤ 760 px) no hay modo consola');
  assert.equal(movil.libro.toggleMode(), false); assert.equal(movil.libro.getMode(), 'dock');
});

test('maximizar solo toca la ventana de arriba y PanelManager guarda/restaura cada rect', () => {
  const h = cuaderno(1280);
  h.libro.show('population'); h.libro.show('stats');
  assert.equal(h.libro.top(), 'stats');
  h.libro.setMode('max');
  assert.equal(h.maximizados.get('stats')!.at(-1), true);
  assert.ok(!h.maximizados.get('population')?.includes(true), 'la de abajo no se maximiza');
  assert.ok(h.activa('stats') && !h.activa('population'));
  assert.deepEqual(h.cambios.at(-1), ['max', 'stats']);
  h.libro.setMode('dock');
  assert.equal(h.maximizados.get('stats')!.at(-1), false, 'al contraer, PanelManager restaura su rect');
  assert.ok(h.maximizados.get('stats')!.includes(true));
  assert.deepEqual(h.cambios.at(-1), ['dock', null]);
});

test('una pestaña de la cabecera sustituye a la consola sin salir de max ni apilar ventanas', () => {
  const h = cuaderno(1280);
  h.libro.show('stats'); h.libro.setMode('max');
  h.libro.switchTo('population');
  assert.equal(h.libro.getMode(), 'max'); assert.equal(h.libro.top(), 'population');
  assert.deepEqual(h.libro.stack(), ['population'], 'Mundo se cerró: no queda apilada debajo');
  assert.ok(h.visible('population') && !h.visible('stats'));
  assert.ok(h.activa('population') && !h.activa('stats'));
  assert.deepEqual(h.cambios.at(-1), ['max', 'population']);
  h.libro.switchTo('chronicle'); // la Crónica es una consola más (diálogo no modal)
  assert.equal(h.libro.top(), 'chronicle'); assert.ok(h.visible('chronicle')); assert.ok(h.nodos.get('#chronicle-dialog')!.clases.has('is-consola'));
  assert.ok(!h.visible('population'));
  h.libro.switchTo('settings');
  assert.ok(!h.visible('chronicle'), 'al salir de la Crónica el diálogo no modal se cierra'); assert.ok(!h.nodos.get('#chronicle-dialog')!.clases.has('is-consola'));
  assert.equal(h.libro.getMode(), 'max');
  // fuera de max, switchTo es un show normal (las ventanas coexisten)
  const d = cuaderno(1280); d.libro.show('population'); d.libro.switchTo('stats');
  assert.deepEqual(d.libro.stack(), ['population', 'stats']);
});

test('closeTop cierra solo la de arriba, devuelve el foco a su disparador y no cierra las demás', () => {
  const h = cuaderno(1280);
  h.libro.show('population'); h.libro.show('stats'); h.libro.show('settings');
  assert.equal(h.libro.closeTop(), 'settings');
  assert.ok(h.visible('population') && h.visible('stats') && !h.visible('settings'));
  assert.ok(h.nodos.get('#settings-toggle')!.focused, 'el foco vuelve al disparador');
  assert.equal(h.nodos.get('#stats-toggle')!.focused, false);
  assert.equal(h.libro.closeTop(), 'stats'); assert.equal(h.libro.closeTop(), 'population');
  assert.equal(h.libro.closeTop(), null); assert.deepEqual(h.libro.stack(), []);
  assert.equal(h.nodos.get('#observe-tool')!.attrs.get('aria-pressed'), 'true');
  // la ventana que se trae al frente pasa a ser la de arriba
  h.libro.show('population'); h.libro.show('stats'); h.libro.show('population', true);
  assert.equal(h.libro.top(), 'population');
  // cerrar la maximizada deja max en la siguiente; sin más ventanas, dock
  h.libro.setMode('max'); assert.equal(h.libro.closeTop(), 'population');
  assert.equal(h.libro.getMode(), 'max'); assert.equal(h.libro.top(), 'stats');
  assert.equal(h.libro.closeTop(), 'stats'); assert.equal(h.libro.getMode(), 'dock'); assert.ok(!h.clasesRaiz.has('consola-max'));
});

test('cerrar la ventana maximizada o ensanchar a móvil saca del modo consola', () => {
  const h = cuaderno(1280);
  h.libro.show('inspector'); h.libro.setMode('max');
  h.vista.innerWidth = 700; h.vista.dispatchEvent(new Event('resize'));
  assert.equal(h.libro.getMode(), 'dock', 'al pasar a móvil se abandona max');
  assert.ok(!h.clasesRaiz.has('consola-max'));
  const e = cuaderno(1280); e.libro.show('whisper'); e.libro.setMode('max'); e.libro.show('whisper', false);
  assert.equal(e.libro.getMode(), 'dock');
});

/* ───────────────────────── PanelManager.setMaximized ───────────────────────── */

type Manejador = (event: any) => void;
class Fake {
  style: Record<string, string> = {}; className = ''; title = ''; id = ''; children: Fake[] = []; parent: Fake | null = null;
  attrs = new Map<string, string>(); oyentes = new Map<string, Set<Manejador>>(); clases = new Set<string>();
  classList = { add: (...n: string[]) => n.forEach(x => this.clases.add(x)), remove: (...n: string[]) => n.forEach(x => this.clases.delete(x)), contains: (n: string) => this.clases.has(n) };
  caja = { left: 100, top: 50, width: 400, height: 300 }; offsetParent: Fake | null = null;
  constructor(public ownerDocument: any) {}
  addEventListener(t: string, h: Manejador) { (this.oyentes.get(t) ?? this.oyentes.set(t, new Set()).get(t)!).add(h); }
  removeEventListener(t: string, h: Manejador) { this.oyentes.get(t)?.delete(h); }
  emit(t: string, e: Record<string, unknown> = {}) { for (const h of [...(this.oyentes.get(t) ?? [])]) h({ target: this, pointerId: 1, button: 0, clientX: 0, clientY: 0, preventDefault() {}, ...e }); }
  appendChild(c: Fake) { c.parent = this; this.children.push(c); return c; }
  remove() { if (this.parent) this.parent.children = this.parent.children.filter(c => c !== this); }
  setAttribute(n: string, v: string) { this.attrs.set(n, v); }
  getBoundingClientRect() { const b = this.caja; return { left: b.left, top: b.top, width: b.width, height: b.height, right: b.left + b.width, bottom: b.top + b.height }; }
  setPointerCapture() {} releasePointerCapture() {}
  closest() { return null; }
  querySelector(selector: string) { return this.children.find(c => selector.split(',').map(s => s.trim()).includes(c.attrs.get('data-sel') ?? '')) ?? null; }
}
function panelFalso(rectGuardado?: PanelRect) {
  const ventana: any = new Fake(null); ventana.innerWidth = 1600; ventana.innerHeight = 900;
  const doc: any = { head: new Fake(null), defaultView: ventana, createElement: () => new Fake(doc), getElementById: () => null };
  const panel = new Fake(doc);
  const cabecera = new Fake(doc); cabecera.attrs.set('data-sel', 'header'); panel.appendChild(cabecera);
  const memoria = new Map<string, string>(); const escrituras: string[] = [];
  if (rectGuardado) memoria.set('carta.panel.mundo', JSON.stringify(rectGuardado));
  const almacen = { getItem: (k: string) => memoria.get(k) ?? null, setItem: (k: string, v: string) => { escrituras.push(k); memoria.set(k, v); }, removeItem: (k: string) => { memoria.delete(k); } };
  const fp = makeFloatingPanel(panel as unknown as HTMLElement, { id: 'mundo', storage: almacen, handleSelector: 'header' });
  return { ventana, panel, cabecera, memoria, escrituras, fp, agarre: panel.children.find(c => c.className === 'panel-resize-handle')! };
}

test('PanelManager.setMaximized guarda el rect flotante, limpia estilos y lo restaura exacto sin tocar localStorage', () => {
  const previo: PanelRect = { x: 120, y: 90, width: 520, height: 400 };
  const h = panelFalso(previo);
  assert.equal(h.panel.style.left, '120px'); assert.ok(h.panel.clases.has('panel-floating'));
  const antes = JSON.stringify([...h.memoria]); const escriturasAntes = h.escrituras.length;
  h.fp.setMaximized(true);
  assert.equal(h.fp.isMaximized(), true); assert.ok(h.panel.clases.has('panel-maximized')); assert.ok(!h.panel.clases.has('panel-floating'));
  for (const k of ['position', 'left', 'top', 'width', 'height', 'maxHeight', 'right', 'bottom', 'transform']) assert.equal(h.panel.style[k], '', `${k} lo decide el CSS`);
  // no se puede arrastrar ni redimensionar maximizado, y un resize de ventana no lo devuelve a flotar
  h.cabecera.emit('pointerdown', { clientX: 10, clientY: 10 }); h.cabecera.emit('pointermove', { clientX: 400, clientY: 400 }); h.cabecera.emit('pointerup', {});
  h.agarre.emit('pointerdown', { clientX: 0, clientY: 0 }); h.agarre.emit('pointermove', { clientX: 90, clientY: 90 }); h.agarre.emit('pointerup', {});
  h.ventana.emit('resize');
  assert.equal(h.panel.style.left, ''); assert.equal(h.panel.style.width, '');
  h.fp.setMaximized(true); // idempotente
  h.fp.setMaximized(false);
  assert.equal(h.fp.isMaximized(), false); assert.ok(!h.panel.clases.has('panel-maximized')); assert.ok(h.panel.clases.has('panel-floating'));
  assert.deepEqual([h.panel.style.left, h.panel.style.top, h.panel.style.width, h.panel.style.height], ['120px', '90px', '520px', '400px']);
  assert.deepEqual(h.fp.getRect(), previo);
  assert.equal(JSON.stringify([...h.memoria]), antes, 'carta.panel.<id> intacto');
  assert.equal(h.escrituras.length, escriturasAntes, 'ni una escritura nueva en el almacenamiento');
});

test('PanelManager.setMaximized desde la rejilla (sin rect) vuelve a la rejilla, y destruir libera el estado', () => {
  const h = panelFalso();
  assert.equal(h.panel.style.left, undefined, 'en la rejilla el CSS manda');
  h.fp.setMaximized(true); assert.ok(h.panel.clases.has('panel-maximized'));
  h.fp.setMaximized(false);
  assert.ok(!h.panel.clases.has('panel-floating'), 'sigue en la rejilla: nada que restaurar');
  assert.equal(h.panel.style.left, ''); assert.equal(h.escrituras.length, 0);
  h.fp.setMaximized(true); h.fp.destroy();
  assert.ok(!h.panel.clases.has('panel-maximized')); assert.equal(h.fp.isMaximized(), false);
  h.fp.setMaximized(true); assert.equal(h.fp.isMaximized(), false, 'destruido: no hace nada');
});

test('PanelManager reparte por identificador y tolera paneles que no son ventanas', () => {
  const llamadas: [string, boolean][] = [];
  const gestor = new PanelManager({ stats: { setMaximized: on => llamadas.push(['stats', on]), isMaximized: () => true } });
  assert.equal(gestor.setMaximized('stats', true), true); assert.deepEqual(llamadas, [['stats', true]]);
  assert.equal(gestor.setMaximized('chronicle', true), false, 'la Crónica no es un panel flotante');
  assert.equal(gestor.isMaximized('stats'), true); assert.equal(gestor.isMaximized('x'), false);
});

/* ───────────────────────── Tecla F: mismo guard que H ───────────────────────── */

test('la tecla F solo conmuta fuera de campos de texto y sin modificadores', () => {
  const boton = { tagName: 'BUTTON' };
  assert.equal(esAtajoDeLetra({ key: 'f', target: boton }, 'f'), true);
  assert.equal(esAtajoDeLetra({ key: 'F', target: boton }, 'f'), true);
  assert.equal(esAtajoDeLetra({ key: 'h', target: boton }, 'f'), false);
  for (const tagName of ['INPUT', 'TEXTAREA', 'SELECT']) assert.equal(esAtajoDeLetra({ key: 'f', target: { tagName } }, 'f'), false, tagName);
  assert.equal(esAtajoDeLetra({ key: 'f', target: { tagName: 'DIV', isContentEditable: true } }, 'f'), false);
  assert.equal(esAtajoDeLetra({ key: 'f', target: boton, ctrlKey: true }, 'f'), false);
  assert.equal(esAtajoDeLetra({ key: 'f', target: boton, metaKey: true }, 'f'), false);
  assert.equal(esAtajoDeLetra({ key: 'f', target: boton, altKey: true }, 'f'), false);
  assert.equal(esAtajoDeLetra({ key: 'f', target: boton, repeat: true }, 'f'), false);
  assert.equal(esAtajoDeLetra({ key: 'f', target: null }, 'f'), true);
  assert.equal(enCampoDeTexto({ tagName: 'INPUT' }), true); assert.equal(enCampoDeTexto(null), false);
  const game = fuente('game.ts');
  assert.match(game, /esAtajoDeLetra\(event, 'f'\)/, 'game.ts usa el guard de F');
  assert.match(game, /alternarConsola\(\)/);
  assert.match(game, /if \(!notebook\?\.top\(\) \|\| mobile\(\)\) return;/, 'solo cuando hay una consola abierta y no en móvil');
});

/* ───────────────────────── Esc por capas ───────────────────────── */

const nada: CapasEsc = { popoverDvr: false, dialogo: false, menuMovil: false, consolaMaximizada: false, capas: false, seleccion: null, panel: false };

test('Esc cierra una sola capa por pulsación y siempre en el mismo orden', () => {
  assert.equal(resolverEsc(nada), 'mapa');
  assert.equal(resolverEsc({ ...nada, panel: true }), 'panel');
  assert.equal(resolverEsc({ ...nada, panel: true, seleccion: 'dirigir' }), 'dirigir');
  assert.equal(resolverEsc({ ...nada, panel: true, seleccion: 'tareas' }), 'tareas');
  assert.equal(resolverEsc({ ...nada, panel: true, seleccion: 'casilla' }), 'casilla');
  assert.equal(resolverEsc({ ...nada, panel: true, seleccion: 'casilla', capas: true }), 'capas');
  assert.equal(resolverEsc({ ...nada, panel: true, capas: true, consolaMaximizada: true }), 'consola-a-dock', 'max → dock antes que Capas');
  assert.equal(resolverEsc({ ...nada, panel: true, consolaMaximizada: true, dialogo: true }), 'dialogo');
  assert.equal(resolverEsc({ ...nada, panel: true, consolaMaximizada: true, dialogo: true, popoverDvr: true }), 'dvr');
  // la pila completa, pulsación a pulsación
  assert.equal(resolverEsc({ ...nada, panel: true, menuMovil: true }), 'menu-movil', 'el menú ≡ va encima de los cajones del cuaderno');
  assert.equal(resolverEsc({ ...nada, panel: true, menuMovil: true, dialogo: true }), 'dialogo');
  const pila: CapasEsc = { popoverDvr: true, dialogo: true, menuMovil: true, consolaMaximizada: true, capas: true, seleccion: 'casilla', panel: true };
  const orden: string[] = [];
  const quita: Record<string, (c: CapasEsc) => CapasEsc> = {
    dvr: c => ({ ...c, popoverDvr: false }), dialogo: c => ({ ...c, dialogo: false }), 'menu-movil': c => ({ ...c, menuMovil: false }), 'consola-a-dock': c => ({ ...c, consolaMaximizada: false }),
    capas: c => ({ ...c, capas: false }), casilla: c => ({ ...c, seleccion: null }), panel: c => ({ ...c, panel: false }),
  };
  for (let c = pila, a = resolverEsc(c); a !== 'mapa'; a = resolverEsc(c)) { orden.push(a); c = quita[a]!(c); }
  assert.deepEqual(orden, ['dvr', 'dialogo', 'menu-movil', 'consola-a-dock', 'capas', 'casilla', 'panel']);
});

test('game.ts conecta Esc a la pila: ya no cierra todos los paneles a la vez', () => {
  const game = fuente('game.ts');
  assert.match(game, /document\.addEventListener\('keydown', manejarEsc, \{ signal \}\)/, 'Esc vive en document: con el foco en <body> también cierra');
  assert.doesNotMatch(game, /el\('game'\)\.addEventListener\('keydown', manejarEsc/);
  assert.match(game, /case 'panel': notebook\?\.closeTop\(\); return;/);
  assert.match(game, /case 'consola-a-dock':[^]*?event\.preventDefault\(\);\s*conservarScroll\(\(\) => notebook\?\.setMode\('dock'\)\); return;/, 'max → dock mantiene la consola abierta y anula la acción nativa de Esc antes de contraer');
  assert.match(game, /case 'menu-movil': setMenuMovil\(false\); el\('hud-menu-toggle'\)\.focus\(\); return;/);
  const chrome = game.slice(game.indexOf('function wireHudChrome'), game.indexOf('function toggleLayers'));
  assert.doesNotMatch(chrome, /Escape/, 'wireHudChrome ya no tiene su propio Esc: el menú ≡ es una capa de la pila');
  assert.match(game, /popoverDvr: event\.defaultPrevented/, 'el popover de la cinta cierra con su propio manejador');
  assert.match(game, /dialogo: !!document\.querySelector\('dialog\[open\]:not\(\.is-consola\)'\)/);
  assert.doesNotMatch(game, /el\('game'\)\.addEventListener\('keydown', event => \{ if \(\(event as KeyboardEvent\)\.key === 'Escape'\)/, 'el manejador antiguo ya no existe');
  const esc = game.slice(game.indexOf('function manejarEsc'), game.indexOf('function wireConsola'));
  assert.doesNotMatch(esc, /notebook\?\.close\(\)/, 'ninguna capa de Esc cierra todo el cuaderno');
});

/* ───────────────────────── Shell: cabeceras, barra de pestañas, banda, atajos ───────────────────────── */

test('cada consola tiene Maximizar (aria-pressed, Maximizar (F)) y la barra de 6 pestañas directas', () => {
  const html = worldShell();
  assert.equal((html.match(/data-consola-toggle/g) ?? []).length, 6, 'Vidas, Mundo, Inspector, Susurros, Ajustes y Crónica');
  assert.equal((html.match(/data-consola-barra/g) ?? []).length, 6);
  for (const aside of ['population-drawer', 'stats-drawer', 'inspector-drawer', 'whisper-drawer', 'settings-drawer']) {
    const bloque = html.match(new RegExp(`<aside id="${aside}"[\\s\\S]*?</aside>`))![0];
    assert.match(bloque, /data-consola-toggle[^>]*aria-pressed="false"[^>]*aria-label="Maximizar"[^>]*title="Maximizar \(F\)"/, aside);
    assert.match(bloque, /data-consola-barra/, aside); assert.match(bloque, /data-modo-banda/, aside);
  }
  const cronica = html.match(/<dialog id="chronicle-dialog"[\s\S]*?<\/dialog>/)![0];
  assert.match(cronica, /data-consola-toggle/); assert.match(cronica, /data-journal-filter="todo"/);
  assert.ok(html.indexOf('id="chronicle-dialog"') < html.indexOf('</main>'), 'la Crónica vive dentro de #game para ocupar su rejilla');
  assert.deepEqual(CONSOLA_PESTANAS.map(t => t.etiqueta), ['Vidas', 'Mundo', 'Inspector', 'Susurros', 'Ajustes', 'Crónica']);
  for (const t of CONSOLA_PESTANAS) assert.match(html, new RegExp(`data-consola-tab="${t.page}"`));
  const mundo = html.match(/<aside id="stats-drawer"[\s\S]*?<\/aside>/)![0];
  for (const tab of ['life', 'land', 'communities', 'technology', 'materia', 'performance']) assert.match(mundo, new RegExp(`data-stats="${tab}"`), `Mundo conserva su subpestaña ${tab}`);
  assert.deepEqual(rotuloMaximizar(false), { etiqueta: 'Maximizar', titulo: 'Maximizar (F)', icono: icon.maximize });
  assert.deepEqual(rotuloMaximizar(true), { etiqueta: 'Restaurar', titulo: 'Restaurar (F)', icono: icon.minimize });
  assert.match(icon.maximize, /<svg/); assert.match(icon.minimize, /<svg/); assert.match(icon.help, /<svg/);
});

test('el estado inicial nunca es maximizado y el modo no se recuerda', () => {
  const html = worldShell();
  assert.doesNotMatch(html, /(?<![-\w])consola-max(?![-\w])|is-consola-active|is-consola(?![-\w])|aria-pressed="true"[^>]*data-consola-toggle/);
  assert.doesNotMatch(html, /<main id="game" class="[^"]*consola/);
  const game = fuente('game.ts'), notebook = fuente('notebook.ts');
  for (const codigo of [game, notebook]) assert.doesNotMatch(codigo, /localStorage[^;\n]*consola|consola[^;\n]*localStorage|sessionStorage/i);
  assert.match(notebook, /private mode: NotebookMode = 'dock'/);
});

test('el botón «?» abre los atajos reales y existe el diálogo', () => {
  const html = worldShell();
  assert.match(html, /<button id="shortcuts-button"[^>]*aria-haspopup="dialog"/);
  const atajos = html.match(/<dialog id="atajos-dialog"[\s\S]*?<\/dialog>/)![0];
  for (const tecla of ['Espacio', '<kbd>,</kbd>', '<kbd>.</kbd>', '<kbd>0</kbd>', '<kbd>H</kbd>', '<kbd>F</kbd>', '<kbd>Esc</kbd>']) assert.ok(atajos.includes(tecla), tecla);
  const game = fuente('game.ts');
  assert.match(game, /el\('shortcuts-button'\)\.addEventListener\('click', \(\) => el<HTMLDialogElement>\('atajos-dialog'\)\.showModal\(\)\)/);
});

test('la banda de modo dice Historia o Presente con el mismo texto que ve el usuario', () => {
  assert.deepEqual(textoBandaModo(true), { modo: 'historia', texto: 'Viendo Historia · cinta — las listas reflejan la cámara del momento' });
  assert.deepEqual(textoBandaModo(false), { modo: 'presente', texto: 'En vivo · Presente' });
  const game = fuente('game.ts');
  assert.match(game, /function actualizarBandaModo\(\)[\s\S]*?textoBandaModo\(esHistoria\(\)\)/);
  assert.match(game, /ambitoHistorico = historia;\n  actualizarBandaModo\(\);/, 'se actualiza al cambiar de modo');
});

/* ───────────────────────── Inspector: 3 columnas en max ───────────────────────── */

test('Inspector maximizado muestra Ahora | Equipo | Historia a la vez; en dock solo la pestaña activa', () => {
  for (const activa of ['now', 'kit', 'story']) {
    const enDock = ['now', 'kit', 'story'].filter(s => !inspectorSeccionOculta(s, activa, false));
    assert.deepEqual(enDock, [activa], `dock: solo ${activa}`);
    const enMax = ['now', 'kit', 'story'].filter(s => !inspectorSeccionOculta(s, activa, true));
    assert.deepEqual(enMax, ['now', 'kit', 'story'], 'max: las tres');
  }
  const game = fuente('game.ts');
  assert.match(game, /const tresColumnas = !!notebook\?\.isMaximized\(\) && notebook\.top\(\) === 'inspector'/);
  assert.match(game, /dataset\.columnas = tresColumnas \? '3' : '1'/);
  assert.match(game, /selectInspectorTab\(inspectorTab, false\); \/\/ Inspector: 3 columnas en max/, 'al cambiar de modo se rehace la ficha');
  const css = fuente('hud.css');
  assert.match(css, /#inhabitant-card\[data-columnas="3"\] \{ display: grid; grid-template-columns: repeat\(3, minmax\(0, 1fr\)\)/);
});

/* ───────────────────────── Salto al mapa ───────────────────────── */

test('desplazamientoCentroLibre centra en el hueco que dejan los cajones y es 0 sin cajones', () => {
  assert.equal(desplazamientoCentroLibre(1600, []), 0);
  // cajón izquierdo de 0 a 400: el libre va de 400 a 1600, centro 1000 → +200 sobre el centro del lienzo
  assert.equal(desplazamientoCentroLibre(1600, [{ izq: 0, der: 400 }]), 200);
  // cajón derecho de 1200 a 1600: libre 0–1200, centro 600 → −200
  assert.equal(desplazamientoCentroLibre(1600, [{ izq: 1200, der: 1600 }]), -200);
  // dos cajones: el mayor de los huecos manda (centro 700 → −100)
  assert.equal(desplazamientoCentroLibre(1600, [{ izq: 0, der: 300 }, { izq: 1100, der: 1600 }]), (300 + 1100) / 2 - 800);
  assert.equal(desplazamientoCentroLibre(1600, [{ izq: 0, der: 1600 }]), 0, 'sin hueco útil no se mueve');
  assert.equal(desplazamientoCentroLibre(NaN, [{ izq: 0, der: 10 }]), 0);
  assert.equal(desplazamientoCentroLibre(1600, [{ izq: NaN, der: 200 }]), 0);
});

function paisaje() {
  const canvas = { width: 0, height: 0, getBoundingClientRect: () => ({ width: 1600, height: 900 }) };
  return Object.assign(Object.create(Landscape.prototype), {
    canvas, destroyed: false, cam: { x: 0, y: 0, zoom: 32 }, cssW: 1600, cssH: 900, minZoom: 8, dpr: 1, followedId: null, reduceMotion: false,
  });
}

test('Landscape.focus con offset descuenta el cajón y con offset 0 es bit a bit el de siempre', () => {
  const sin = paisaje(), cero = paisaje(), con = paisaje();
  sin.focus(10, 20); cero.focus(10, 20, 0); con.focus(10, 20, 320);
  assert.deepEqual(cero.focusTo, sin.focusTo, 'offset 0 = la cuenta de siempre');
  assert.deepEqual(sin.focusTo, { x: 10.5, y: 20.5 });
  assert.deepEqual(con.focusTo, { x: 10.5 - 320 / 32, y: 20.5 }, 'el objetivo queda 320 px a la derecha del centro del lienzo');
  const negativo = paisaje(); negativo.focus(10, 20, -160); assert.deepEqual(negativo.focusTo, { x: 10.5 + 160 / 32, y: 20.5 });
  const raro = paisaje(); raro.focus(10, 20, NaN); assert.deepEqual(raro.focusTo, { x: 10.5, y: 20.5 }, 'un offset no finito se ignora');
  const rapido = paisaje(); rapido.reduceMotion = true; rapido.focus(10, 20, 320);
  assert.equal(rapido.camera().x, 10.5 - 10); assert.equal(rapido.camera().y, 20.5);
  const f = paisaje(); f.followedId = 'x'; f.focusTile(4, 5, 64); assert.equal(f.followedId, null); assert.deepEqual(f.focusTo, { x: 4.5 - 2, y: 5.5 });
  const lj = fuente('landscape.ts');
  assert.match(lj, /focus\(x: number, y: number, offsetX = 0\): void/);
});

test('saltar al mapa desde la consola contrae a dock, conserva la vista y centra descontando el cajón', () => {
  const game = fuente('game.ts');
  const salto = game.slice(game.indexOf('function saltarAlMapa'), game.indexOf('function verSeleccionEnElMapa'));
  assert.match(salto, /const desdeConsola = contraerParaSaltar\(\)/);
  assert.match(game, /function contraerParaSaltar[\s\S]*?conservarScroll\(\(\) => \{[^}]*notebook!\.setMode\('dock'\)/, 'contrae a dock conservando el scroll');
  assert.match(salto, /landscape\?\.focus\(x, y, desdeConsola \? offsetDelAreaVisible\(\) : 0\)/);
  assert.ok(salto.indexOf("drawer('inspector', true)") < salto.indexOf('offsetDelAreaVisible()'), 'el hueco se mide con el Inspector ya abierto');
  assert.match(game, /if \(lugar && notebook\?\.isMaximized\(\)\) \{ saltarAlMapa\(x, y\); return; \}/, 'filas de lugar y rebaño');
  assert.match(game, /if \(notebook\?\.isMaximized\(\)\) \{ saltarAlMapa\(x, y\); return; \}/, 'lotes y crónica (data-place-x)');
  assert.match(game, /\[data-consola-ver-mapa\]/);
  assert.match(game, /const scrollGuardado = new WeakMap<HTMLElement, number>\(\)/);
  // el scroll de lo que se ve se conserva alrededor de cualquier cambio de modo
  const alt = game.slice(game.indexOf('function conservarScroll'), game.indexOf('function cronicaAConsola'));
  assert.match(alt, /scrollGuardado\.set\(nodo, nodo\.scrollTop\)/); assert.match(alt, /nodo\.scrollTop = arriba/);
});

/* ───────────────────────── Navegación ≤ 2 clics ───────────────────────── */

test('Motor vuelve a ser un KPI visible y todas las luces llevan a un destino único', () => {
  const hud = fuente('hud.css');
  assert.doesNotMatch(hud, /\[data-hud-nav="performance"\]\s*\{\s*display:\s*none/, 'el KPI de Motor ya no se oculta');
  const game = fuente('game.ts');
  assert.match(game, /el\('salud-chip'\)\.addEventListener\('click', \(\) => abrirRendimiento\(\)\)/);
  assert.match(game, /el\('salud-motor'\)\.addEventListener\('click', \(\) => \{ abrirRendimiento\(\); void refreshMotor\(\); \}\)/);
  assert.match(game, /el\('salud-mundo'\)\.addEventListener\('click', \(\) => \{ selectStatsTab\('life'\); drawer\('stats', true\); \}\)/);
  assert.match(game, /function abrirRendimiento\(\): void \{\n  selectStatsTab\('performance'\); drawer\('stats', true\);[\s\S]*?irAAncla\('salud'\)/);
  assert.match(worldShell(), /luz|Abrir Mundo › Rendimiento › Salud/);
  assert.match(worldShell(), /data-hud-nav="performance"/);
});

test('chips de ancla: Vida, Paisaje, Rendimiento e Inspector › Linaje', () => {
  assert.deepEqual(ANCLAS_MUNDO.life!.map(a => a.etiqueta), ['Censo', 'Natalidad', 'Cooperación']);
  assert.deepEqual(ANCLAS_MUNDO.land!.map(a => a.etiqueta), ['Territorio', 'Obras']);
  assert.deepEqual(ANCLAS_MUNDO.performance!.map(a => a.etiqueta), ['Motor', 'Salud', 'Navegador']);
  for (const defs of Object.values(ANCLAS_MUNDO)) for (const def of defs) assert.ok(def.selector && def.titulo instanceof RegExp, def.id);
  const html = worldShell();
  assert.match(html, /<nav id="stats-anclas" class="anclas-chips"/);
  assert.match(html, /data-inspector-ancla="linaje">Linaje</);
  const game = fuente('game.ts');
  assert.match(game, /scrollIntoView\(\{ behavior: suave \? 'smooth' : 'auto'/);
  assert.match(game, /details\[data-detail="genome"\]/, 'Linaje = «Herencia y genealogía»');
  assert.match(game, /if \(max && page === 'inspector'\) abrirLinaje\(false\)/, 'en modo maximizado el linaje ya sale desplegado');
});

/* ───────────────────────── observerOnly y limpieza ───────────────────────── */

test('con observerOnly no se monta ningún control de órdenes; sin él, siguen todos', () => {
  const normal = worldShell(), observador = worldShell({ observerOnly: true });
  assert.equal((normal.match(/data-order="/g) ?? []).length, 14, '13 órdenes + Autonomía');
  assert.match(normal, /id="direct-toggle"/); assert.match(normal, /id="task-toggle"/); assert.match(normal, /id="task-palette"/);
  assert.equal((observador.match(/data-order="/g) ?? []).length, 0);
  assert.doesNotMatch(observador, /id="direct-toggle"|id="task-toggle"|data-task-group|order-grid|id="task-label"/);
  assert.match(observador, /id="control-help"/, 'la ayuda de observación sigue');
  assert.match(observador, /id="follow-toggle"/, 'seguir sigue siendo observación');
  const ids = [...observador.matchAll(/\bid="([^"]+)"/g)].map(m => m[1]);
  assert.equal(new Set(ids).size, ids.length, 'sin ids repetidos');
  // applyObserverOnly tolera lo que ya no existe
  const nodos = new Map<string, { hidden: boolean; textContent: string; setAttribute(): void }>(OBSERVER_HIDDEN_IDS.filter(id => id !== 'direct-toggle').map(id => [id, { hidden: false, textContent: '', setAttribute() {} }]));
  assert.doesNotThrow(() => applyObserverOnly({ getElementById: id => nodos.get(id) ?? null }, true));
  assert.equal(nodos.get('person-controls')!.hidden, true);
  const game = fuente('game.ts');
  assert.match(game, /root\.innerHTML = worldShell\(\{ observerOnly \}\)/);
  assert.match(game, /document\.getElementById\('direct-toggle'\)\?\.addEventListener/);
  assert.match(game, /document\.getElementById\('task-toggle'\)\?\.addEventListener/);
  assert.doesNotMatch(fuente('world-shell.ts'), /Explorar, Calor/, 'texto obsoleto corregido');
});

test('CSS: el lienzo nunca se oculta, el modo es solo escritorio y se borraron los selectores huérfanos', () => {
  const hud = fuente('hud.css');
  const modo = hud.slice(hud.indexOf('V34 — Modo Consola entre barras'));
  assert.match(modo, /grid-row: 2; grid-column: 1 \/ -1;/, 'la consola ocupa la fila 2 a todo el ancho');
  assert.match(modo, /#game\.consola-max #world-minimap \{ display: none; \}/);
  assert.match(modo, /#game\.consola-max > \.hud-dock \{ display: contents; \}/);
  for (const regla of modo.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    if (/display:\s*none/.test(regla[2]!)) assert.doesNotMatch(regla[1]!, /canvas|#landscape|#game\s*[,{]/, `no puede ocultar el lienzo: ${regla[1]!.trim()}`);
  }
  assert.match(modo, /@media \(max-width: 760px\) \{\s*#game \.consola-acciones, #game \.consola-barra[^}]*display: none !important/, 'sin botón de maximizar en móvil');
  // estructura del contrato para Frente B
  for (const trozo of ['data-stats-tab="performance"', 'data-stats-tab="life"', 'data-stats-tab="materia"', 'data-stats-tab="communities"', 'data-columnas="3"', '.consola-ancho', '.consola-doble']) assert.ok(modo.includes(trozo), trozo);
  assert.match(modo, /\(min-width: 1200px\)[\s\S]*?data-stats-tab="performance"\] \{ grid-template-columns: repeat\(3/);
  assert.match(modo, /\(min-width: 900px\)[\s\S]*?data-stats-tab="performance"\] \{ grid-template-columns: repeat\(2/);
  assert.match(modo, /data-stats-tab="life"\] \.stats-grid[^{]*\{ grid-template-columns: repeat\(4/);
  assert.match(modo, /#population-list \{ display: grid; grid-template-columns: repeat\(2/);
  assert.match(modo, /max-width: 900px/, 'Crónica: columna de lectura');
  const huerfanos = /\.game-brand|\.selection-shortcuts|\.layer-drawer|\.tool-drawer|\.gesture-choices|#gesture-send|#memory-choice/;
  for (const css of ['game.css', 'hud.css', 'notebook.css', 'style.css']) assert.doesNotMatch(fuente(css), huerfanos, css);
  assert.doesNotMatch(fuente('game.css'), /\.stats-tabs\{display:grid;grid-template-columns:repeat\(5/);
  // los selectores que otras pruebas protegen se conservan
  const game = fuente('game.css');
  for (const protegido of ['.panel-resize-handle', '.is-floating', '.is-dragging', '.is-resizing']) assert.ok(game.includes(protegido), protegido);
});


/* ───────────────────────── Esc en Chromium real: los 3 cierres de la revisión cruzada ───────────────────────── */

async function conMundo(ancho: number, alto: number, prueba: (page: Page) => Promise<void>): Promise<void> {
  const server = await createServer(); await server.listen(); const browser = await chromium.launch({ headless: true });
  try {
    const page = await browser.newPage({ viewport: { width: ancho, height: alto }, reducedMotion: 'reduce' });
    const errores: string[] = []; page.on('pageerror', e => errores.push(e.message));
    await page.route('**/api/session', r => r.fulfill({ json: { authenticated: true } }));
    await page.route('**/api/world**', r => r.fulfill({ json: projectWorld(createWorld(51926)) }));
    await page.routeWebSocket(/\/ws(\?.*)?$/, ws => ws.onMessage(() => {}));
    await page.goto(server.resolvedUrls!.local[0]!); await expect(page.locator('#connection-label')).toHaveText('En vivo');
    if (await page.locator('#letter-dialog').isVisible()) await page.getByRole('button', { name: 'Entrar al mundo' }).click();
    await prueba(page);
    assert.deepEqual(errores, [], 'sin errores de página');
  } finally { await browser.close(); await server.close(); }
}
const sinFoco = (page: Page) => page.evaluate(() => { (document.activeElement as HTMLElement | null)?.blur(); return document.activeElement === document.body; });
/** Dispara Esc después de instalar la sonda. El listener lee el evento una vez propagado. */
async function escYCancelado(page: Page): Promise<boolean> {
  await page.evaluate(() => {
    const raiz = document.documentElement;
    delete raiz.dataset.pruebaEscCancelado;
    window.addEventListener('keydown', event => {
      if (event.key === 'Escape') queueMicrotask(() => { raiz.dataset.pruebaEscCancelado = String(event.defaultPrevented); });
    }, { once: true });
  });
  await page.keyboard.press('Escape');
  const marca = page.locator('html');
  await expect(marca).toHaveAttribute('data-prueba-esc-cancelado', /^(true|false)$/);
  return await marca.getAttribute('data-prueba-esc-cancelado') === 'true';
}

test('Esc con el foco en <body> cierra el cajón y baja la consola maximizada (Chromium)', { timeout: 120_000 }, async t => {
  if (!existsSync(chromium.executablePath())) { t.skip('Chromium absent'); return; }
  await conMundo(1440, 900, async page => {
    await page.locator('#stats-toggle').click(); await expect(page.locator('#stats-drawer')).toBeVisible();
    assert.equal(await sinFoco(page), true);
    await page.keyboard.press('Escape'); await expect(page.locator('#stats-drawer')).toBeHidden();
    await page.locator('#stats-toggle').click(); await expect(page.locator('#stats-drawer')).toBeVisible();
    await page.keyboard.press('f'); await expect(page.locator('#game')).toHaveClass(/consola-max/);
    assert.equal(await sinFoco(page), true);
    await page.keyboard.press('Escape'); await expect(page.locator('#game')).not.toHaveClass(/consola-max/);
    await expect(page.locator('#stats-drawer')).toBeVisible();
    assert.equal(await sinFoco(page), true);
    await page.keyboard.press('Escape'); await expect(page.locator('#stats-drawer')).toBeHidden();
  });
});

test('móvil: con el menú ≡ y un cajón abiertos, cada Esc cierra una sola capa (Chromium 390×844)', { timeout: 120_000 }, async t => {
  if (!existsSync(chromium.executablePath())) { t.skip('Chromium absent'); return; }
  await conMundo(390, 844, async page => {
    const menu = page.locator('#hud-menu-toggle'), cajon = page.locator('#stats-drawer');
    await page.locator('#stats-toggle').click(); await expect(cajon).toBeVisible();
    await expect(page.locator('.game-actions')).toBeHidden();
    await menu.click(); await expect(menu).toHaveAttribute('aria-expanded', 'true'); await expect(cajon).toBeVisible();
    assert.equal(await sinFoco(page), true, 'el foco puede estar en <body>');
    await page.keyboard.press('Escape');
    await expect(menu).toHaveAttribute('aria-expanded', 'false'); await expect(menu).toBeFocused();
    await expect(page.locator('.game-actions')).toBeHidden(); await expect(cajon).toBeVisible();
    // Con el foco dentro de #game (el caso que antes cerraba menú y cajón con una sola tecla) pasa lo mismo.
    await menu.click(); await expect(menu).toHaveAttribute('aria-expanded', 'true'); await page.locator('#landscape').focus();
    await page.keyboard.press('Escape');
    await expect(menu).toHaveAttribute('aria-expanded', 'false'); await expect(menu).toBeFocused(); await expect(cajon).toBeVisible();
    await page.keyboard.press('Escape'); await expect(cajon).toBeHidden();
  });
});

test('Esc en la Crónica maximizada la devuelve a modal y un segundo Esc la cierra (Chromium)', { timeout: 120_000 }, async t => {
  if (!existsSync(chromium.executablePath())) { t.skip('Chromium absent'); return; }
  await conMundo(1440, 900, async page => {
    const crono = page.locator('#chronicle-dialog');
    await page.locator('#chronicle-button').click(); await expect(crono).toBeVisible();
    await page.keyboard.press('f'); await expect(crono).toHaveClass(/is-consola/);
    assert.equal(await escYCancelado(page), true, 'el manejador llama preventDefault al contraer');
    await expect(page.locator('#game')).not.toHaveClass(/consola-max/);
    await expect(crono).not.toHaveClass(/is-consola/);
    assert.equal(await crono.evaluate(d => (d as HTMLDialogElement).open && d.matches(':modal')), true, 'vuelve a ser el modal, abierto');
    await page.keyboard.press('Escape'); await expect(crono).toBeHidden();
    assert.equal(await crono.evaluate(d => (d as HTMLDialogElement).open), false);
  });
});
