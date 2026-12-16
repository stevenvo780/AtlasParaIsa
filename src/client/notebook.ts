/**
 * Cuaderno del HUD: páginas abiertas, modo consola (`dock` / `max`) y el orden único del Esc.
 * En escritorio las ventanas conviven; por debajo de `CUADERNO_EXCLUSIVO_MAX` solo queda una.
 */
import { PanelManager, type FloatingPanel } from './panel-manager.js';
/** Páginas del cuaderno. La Crónica es un `<dialog>`; el resto, cajones `#<página>-drawer`. */
export type NotebookPage = 'population' | 'inspector' | 'settings' | 'whisper' | 'stats' | 'chronicle';
/** V34: `dock` = las ventanas del cuaderno como siempre; `max` = la ventana de arriba ocupa la fila 2 entre las dos barras. */
export type NotebookMode = 'dock' | 'max';

const triggers: Record<NotebookPage, string> = {
  population: 'population-toggle', inspector: 'inspector-toggle', settings: 'settings-toggle',
  whisper: 'whisper-toggle', stats: 'stats-toggle', chronicle: 'chronicle-button',
};
/** Cada página vive en `#<página>-drawer`, salvo la Crónica: es el `<dialog id="chronicle-dialog">` (modal en `dock`, no modal en consola). */
export const notebookPanelId = (page: NotebookPage): string => page === 'chronicle' ? 'chronicle-dialog' : `${page}-drawer`;

/** V30: hasta este ancho el cuaderno abre una sola ventana acoplada (móvil y tableta): dos no caben sin tapar el mapa. */
export const CUADERNO_EXCLUSIVO_MAX = 900;
/** V34: hasta este ancho (la hoja del móvil) no existe el modo consola: la hoja ya ocupa casi toda la pantalla. */
export const CONSOLA_MOVIL_MAX = 760;

/** Las pestañas directas de la cabecera maximizada, en el orden de la barra de navegación. */
export const CONSOLA_PESTANAS: readonly { page: NotebookPage; etiqueta: string }[] = [
  { page: 'population', etiqueta: 'Vidas' }, { page: 'stats', etiqueta: 'Mundo' }, { page: 'inspector', etiqueta: 'Inspector' },
  { page: 'whisper', etiqueta: 'Susurros' }, { page: 'settings', etiqueta: 'Ajustes' }, { page: 'chronicle', etiqueta: 'Crónica' },
];

/** Pila de páginas abiertas. En pantallas estrechas solo una ventana; al cerrar, el foco vuelve a su disparador. */
export class Notebook {
  private readonly opened = new Set<NotebookPage>();
  private mode: NotebookMode = 'dock';
  private readonly manager: PanelManager;
  /** Páginas-diálogo (Crónica) que este cuaderno abrió como consola: solo esas se cierran desde aquí. */
  private readonly dialogosAbiertos = new Set<NotebookPage>();
  /** Se llama tras cada cambio de modo o de ventana maximizada (el HUD rehace banda, botones y la ficha del Inspector). */
  onModeChange: ((mode: NotebookMode, page: NotebookPage | null) => void) | null = null;
  private readonly onResize = (): void => {
    const ancho = this.width();
    if (this.mode === 'max' && ancho <= CONSOLA_MOVIL_MAX) this.setMode('dock');
    if (ancho > CUADERNO_EXCLUSIVO_MAX || this.opened.size < 2) return;
    const last = [...this.opened].at(-1)!;
    this.show(last, true);
  };
  constructor(private readonly root: HTMLElement, private readonly panels: Partial<Record<NotebookPage, FloatingPanel>> = {}) {
    this.manager = new PanelManager(panels);
    root.ownerDocument?.defaultView?.addEventListener('resize', this.onResize);
  }

  private width(): number { return this.root.ownerDocument?.defaultView?.innerWidth ?? CUADERNO_EXCLUSIVO_MAX + 1; }

  /** Abre o cierra una página (`open` por defecto alterna). En ancho ≤ `CUADERNO_EXCLUSIVO_MAX`, abrir una cierra las demás. */
  show(page: NotebookPage, open = !this.opened.has(page)): boolean {
    if (open && this.width() <= CUADERNO_EXCLUSIVO_MAX) this.opened.clear();
    if (open) { this.opened.delete(page); this.opened.add(page); this.panels[page]?.bringToFront(); }
    else this.opened.delete(page);
    for (const [name, trigger] of Object.entries(triggers) as [NotebookPage, string][]) {
      const visible = this.opened.has(name);
      const panel = this.root.querySelector<HTMLElement>(`#${notebookPanelId(name)}`);
      if (panel && name === 'chronicle') this.sincronizarDialogo(name, panel, visible);
      else if (panel) panel.hidden = !visible;
      this.root.querySelector(`#${trigger}`)?.setAttribute('aria-expanded', String(visible));
    }
    this.root.classList.toggle('notebook-open', this.opened.size > 0);
    this.root.querySelector('#observe-tool')?.setAttribute('aria-pressed', String(this.opened.size === 0));
    this.aplicarModo();
    if (!open) this.root.querySelector<HTMLElement>(`#${triggers[page]}`)?.focus({ preventScroll: true });
    return open;
  }

  /** La Crónica es un `<dialog>`: como consola se abre sin modal (`show`) y se cierra solo si este cuaderno la abrió. */
  private sincronizarDialogo(name: NotebookPage, panel: HTMLElement, visible: boolean): void {
    const dialogo = panel as Partial<HTMLDialogElement> & HTMLElement;
    if (visible) {
      panel.classList?.add('is-consola');
      this.dialogosAbiertos.add(name);
      if (!dialogo.open) dialogo.show?.();
    } else if (this.dialogosAbiertos.delete(name)) {
      panel.classList?.remove('is-consola');
      if (dialogo.open) dialogo.close?.();
    }
  }

  close(): void { for (const page of [...this.opened]) this.show(page, false); }
  /** La ventana de arriba de la pila (la última que se abrió o se llevó al frente). */
  top(): NotebookPage | null { return [...this.opened].at(-1) ?? null; }
  /** Páginas abiertas, de la más antigua a la de arriba. */
  stack(): NotebookPage[] { return [...this.opened]; }
  isOpen(page: NotebookPage): boolean { return this.opened.has(page); }
  getMode(): NotebookMode { return this.mode; }
  isMaximized(): boolean { return this.mode === 'max'; }
  /** Cierra solo la ventana de arriba (Esc la pide) y devuelve el foco a su disparador; el resto sigue abierto. */
  closeTop(): NotebookPage | null {
    const top = this.top();
    if (!top) return null;
    this.show(top, false);
    return top;
  }

  /** `max` solo existe en escritorio y con una ventana abierta; cualquier otra petición se queda en `dock`. */
  setMode(mode: NotebookMode): boolean {
    const quiere = mode === 'max' && this.top() !== null && this.width() > CONSOLA_MOVIL_MAX ? 'max' : 'dock';
    const cambia = quiere !== this.mode;
    this.mode = quiere;
    if (cambia) this.aplicarModo();
    return quiere === mode;
  }
  toggleMode(): boolean { return this.setMode(this.mode === 'max' ? 'dock' : 'max') && this.mode === 'max'; }

  /** Dentro de la consola maximizada una pestaña sustituye a la ventana de arriba, sin salir del modo ni apilar ventanas. */
  switchTo(page: NotebookPage): void {
    const actual = this.top();
    if (this.mode === 'max' && actual && actual !== page) this.opened.delete(actual);
    this.show(page, true);
  }

  /** Aplica el modo vigente: clase en `#game`, ventana activa y rect de cada panel. Idempotente. */
  private aplicarModo(): void {
    const top = this.top();
    if (this.mode === 'max' && (!top || this.width() <= CONSOLA_MOVIL_MAX)) this.mode = 'dock';
    const activa = this.mode === 'max' ? top : null;
    for (const name of Object.keys(triggers) as NotebookPage[]) {
      this.manager.setMaximized(name, name === activa);
      this.root.querySelector<HTMLElement>(`#${notebookPanelId(name)}`)?.classList?.toggle('is-consola-active', name === activa);
    }
    this.root.classList.toggle('consola-max', this.mode === 'max');
    this.root.setAttribute?.('data-consola-max', String(this.mode === 'max'));
    const clave = `${this.mode}|${activa ?? ''}`;
    if (clave !== this.ultimaClave) { this.ultimaClave = clave; this.onModeChange?.(this.mode, activa); }
  }
  private ultimaClave = 'dock|';

  destroy(): void { this.root.ownerDocument?.defaultView?.removeEventListener('resize', this.onResize); this.onModeChange = null; }
}

/** La pestaña enfocada sigue a la elegida (flechas, Inicio y Fin): sin trampa de foco ni tabindex positivo. */
export function wireTabs(container: HTMLElement, attribute: string, select: (value: string) => void): void {
  const tabs = [...container.querySelectorAll<HTMLButtonElement>(`[${attribute}]`)];
  for (const tab of tabs) {
    tab.addEventListener('click', () => select(tab.getAttribute(attribute)!));
    tab.addEventListener('keydown', event => {
      const available = tabs.filter(item => !item.hidden && !item.disabled), index = available.indexOf(tab);
      let next: HTMLButtonElement | undefined;
      if (event.key === 'ArrowRight') next = available[(index + 1) % available.length];
      else if (event.key === 'ArrowLeft') next = available[(index - 1 + available.length) % available.length];
      else if (event.key === 'Home') next = available[0];
      else if (event.key === 'End') next = available.at(-1);
      if (!next) return;
      event.preventDefault(); select(next.getAttribute(attribute)!); next.focus();
    });
  }
}

/* ── Atajos: el mismo guardián para H, F y el resto ────────────────────────────────────────────────── */
interface ObjetivoTecla { tagName?: string; isContentEditable?: boolean }
interface TeclaMinima { key: string; ctrlKey?: boolean; metaKey?: boolean; altKey?: boolean; repeat?: boolean; target?: unknown }

/** Escribir en un campo nunca dispara un atajo (el mismo guard que `H`). */
export function enCampoDeTexto(target: unknown): boolean {
  const foco = target as ObjetivoTecla | null;
  const tag = foco?.tagName;
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || !!foco?.isContentEditable;
}
/** ¿Esta pulsación es la tecla `letra` sola, fuera de un campo de texto, sin modificadores ni repetición? */
export function esAtajoDeLetra(event: TeclaMinima, letra: string): boolean {
  if (event.key.toLowerCase() !== letra.toLowerCase() || event.ctrlKey || event.metaKey || event.altKey || event.repeat) return false;
  return !enCampoDeTexto(event.target);
}

/* ── Esc por capas: un orden único y determinista ──────────────────────────────────────────────────── */
export interface CapasEsc {
  /** 1) Un popover de la cinta DVR ya cerró con este Esc (su handler marca el evento). */
  popoverDvr: boolean;
  /** 2) Un diálogo modal (La carta, atajos, Crónica fuera de consola). */
  dialogo: boolean;
  /** 3) El menú ≡ de la barra (móvil) está desplegado: es la capa más alta, por encima de los cajones del cuaderno. */
  menuMovil: boolean;
  /** 4) La consola está maximizada. */
  consolaMaximizada: boolean;
  /** 5) El popover de Capas está abierto. */
  capas: boolean;
  /** 6) Elegir casilla (susurro), la paleta de tareas o el modo dirigir. */
  seleccion: 'casilla' | 'tareas' | 'dirigir' | null;
  /** 7) Hay al menos una ventana del cuaderno abierta. */
  panel: boolean;
}
/** La única capa que este Esc cierra. `mapa` es el fondo: no queda nada por encima. */
export type AccionEsc = 'dvr' | 'dialogo' | 'menu-movil' | 'consola-a-dock' | 'capas' | 'casilla' | 'tareas' | 'dirigir' | 'panel' | 'mapa';
/** Primera capa que aplica; solo una por pulsación. Lo que sigue en pie es lo que el siguiente Esc cerrará. */
export function resolverEsc(capas: CapasEsc): AccionEsc {
  if (capas.popoverDvr) return 'dvr';
  if (capas.dialogo) return 'dialogo';
  if (capas.menuMovil) return 'menu-movil';
  if (capas.consolaMaximizada) return 'consola-a-dock';
  if (capas.capas) return 'capas';
  if (capas.seleccion) return capas.seleccion;
  if (capas.panel) return 'panel';
  return 'mapa';
}

/** Texto de la banda: Historia (cinta, listas de esa cámara) o Presente (en vivo). */
export function textoBandaModo(historia: boolean): { modo: 'historia' | 'presente'; texto: string } {
  return historia
    ? { modo: 'historia', texto: 'Viendo Historia · cinta. Las listas reflejan la cámara del momento' }
    : { modo: 'presente', texto: 'En vivo · Presente' };
}

/** Tramo horizontal ya ocupado por un cajón, en px del lienzo (`izq` inclusive, `der` exclusive). */
export interface TramoOcupado { izq: number; der: number }
/**
 * Desplazamiento horizontal (px) del centro del hueco libre más ancho respecto al centro del lienzo: lo que se suma para
 * que el objetivo quede entre los cajones abiertos. Sin cajones, o sin hueco útil, es 0 y la cámara no cambia.
 */
export function desplazamientoCentroLibre(ancho: number, ocupados: readonly TramoOcupado[], huecoMinimo = 80): number {
  if (!Number.isFinite(ancho) || ancho <= 0) return 0;
  const tramos = ocupados
    .map(t => ({ izq: Math.max(0, Math.min(ancho, t.izq)), der: Math.max(0, Math.min(ancho, t.der)) }))
    .filter(t => Number.isFinite(t.izq) && Number.isFinite(t.der) && t.der > t.izq)
    .sort((a, b) => a.izq - b.izq);
  if (!tramos.length) return 0;
  let mejor: TramoOcupado | null = null, cursor = 0;
  const hueco = (izq: number, der: number): void => { if (der - izq >= huecoMinimo && (!mejor || der - izq > mejor.der - mejor.izq)) mejor = { izq, der }; };
  for (const t of tramos) { hueco(cursor, t.izq); cursor = Math.max(cursor, t.der); }
  hueco(cursor, ancho);
  const libre = mejor as TramoOcupado | null;
  return libre ? (libre.izq + libre.der) / 2 - ancho / 2 : 0;
}

/** Chip de salto en una pestaña de Mundo. Si `selector` no está, `titulo` busca un h3/h4; sin ninguno de los dos, el chip se oculta. */
export interface AnclaDef { id: string; etiqueta: string; selector: string; titulo?: RegExp }
/** Pestaña de Mundo → bloques a los que se salta. Un chip sin bloque en la vista actual se oculta. */
export const ANCLAS_MUNDO: Readonly<Record<string, readonly AnclaDef[]>> = {
  life: [
    { id: 'censo', etiqueta: 'Censo', selector: '[data-demographic-summary]', titulo: /censo|habitantes/i },
    { id: 'natalidad', etiqueta: 'Natalidad', selector: '[data-natality]', titulo: /nacimientos|natalidad/i },
    { id: 'cooperacion', etiqueta: 'Cooperación', selector: '[data-together]', titulo: /juntos|cooperaci/i },
  ],
  land: [
    { id: 'territorio', etiqueta: 'Territorio', selector: '[data-territory]', titulo: /territorio/i },
    { id: 'obras', etiqueta: 'Obras', selector: '[data-obras]', titulo: /obras/i },
  ],
  performance: [
    { id: 'motor', etiqueta: 'Motor', selector: '[data-panel-motor]', titulo: /motor/i },
    { id: 'salud', etiqueta: 'Salud', selector: '[data-panel-salud]', titulo: /salud/i },
    { id: 'navegador', etiqueta: 'Navegador', selector: '[data-navegador]', titulo: /navegador/i },
  ],
};

/** Secciones del Inspector (Ahora, Equipo, Historia). En `max` se ven las tres; en `dock`, solo la activa. */
export const INSPECTOR_SECCIONES = ['now', 'kit', 'story'] as const;
/** ¿Se oculta esta sección? En consola maximizada ninguna (Ahora | Equipo | Historia en 3 columnas); en `dock`, todas menos la activa. */
export function inspectorSeccionOculta(seccion: string, activa: string, inspectorMaximizado: boolean): boolean {
  return !inspectorMaximizado && seccion !== activa;
}
