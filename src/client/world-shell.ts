/**
 * HTML del cascarón del mundo: lienzo, HUD, cajones del cuaderno y diálogos.
 * La opción `observerOnly` omite los controles de órdenes al montar el markup.
 */
import type { AnimalView } from '../shared/types.js';
import { animalColors, speciesNames, speciesPlural } from './life-art.js';
import { icon, orders } from './ui-catalog.js';
import { CONSOLA_PESTANAS, type NotebookPage } from './notebook.js';
import { renderTelemetry } from './telemetry-hud.js';
import { etiquetaSalud, renderPanelSalud } from './salud-view.js';
import { GRUPOS } from './cronica.js';

/** Texto único de ayuda cuando el servidor sólo deja observar (sin órdenes ni gestos). */
export const OBSERVER_NOTE = 'Observación pura: cada habitante decide por su cuenta.';
/** Controles de dirección directa e intervención que desaparecen en modo observador (`observerOnly`). */
export const OBSERVER_HIDDEN_IDS = ['direct-toggle', 'person-controls', 'task-palette'] as const;

interface ShellNode { hidden?: boolean | 'until-found'; textContent: string | null; classList?: { toggle(token: string, force?: boolean): unknown }; setAttribute?(name: string, value: string): void }
/** Documento mínimo para aplicar el modo observador sin el DOM del navegador. */
export interface ShellDocument { getElementById(id: string): ShellNode | null }

/**
 * Modo observador puro: marca `#game` con `is-observer-only` (el CSS lo refuerza), oculta toda la UI de dirección e
 * intervención y reescribe las ayudas que invitaban a dar órdenes. La observación (Mapa, Vidas, Mundo, Capas, Susurros,
 * Crónica, La Carta, Seguir, S/I, inspector y la barra DVR) no se toca. `on === false` solo quita la marca: el shell
 * por defecto ya trae todos los controles y los gestiona `game.ts`.
 */
export function applyObserverOnly(doc: ShellDocument, on: boolean): void {
  doc.getElementById('game')?.classList?.toggle('is-observer-only', on);
  if (!on) return;
  for (const id of OBSERVER_HIDDEN_IDS) {
    const node = doc.getElementById(id);
    if (!node) continue;
    node.hidden = true; node.setAttribute?.('aria-hidden', 'true');
  }
  const note = doc.getElementById('population-note'); if (note) note.textContent = OBSERVER_NOTE;
  const help = doc.getElementById('control-help'); if (help) help.textContent = OBSERVER_NOTE;
}

/** Texto, título e icono del botón de maximizar según el modo (el HUD los actualiza al cambiar). */
export function rotuloMaximizar(maximizada: boolean): { etiqueta: string; titulo: string; icono: string } {
  return maximizada
    ? { etiqueta: 'Restaurar', titulo: 'Restaurar (F)', icono: icon.minimize }
    : { etiqueta: 'Maximizar', titulo: 'Maximizar (F)', icono: icon.maximize };
}
const botonMaximizar = (): string => { const r = rotuloMaximizar(false); return `<button type="button" class="icon-button consola-max-toggle" data-consola-toggle aria-pressed="false" aria-label="${r.etiqueta}" title="${r.titulo}">${r.icono}<span class="consola-max-label">${r.etiqueta}</span></button>`; };
const botonVerMapa = (): string => `<button type="button" class="icon-button consola-ver-mapa" data-consola-ver-mapa aria-label="Ver en el mapa" title="Contrae la consola y centra el mapa en la selección">${icon.map}<span>Ver en el mapa</span></button>`;
/** Acciones de la cabecera de cada consola: «Ver en el mapa» (solo en consola maximizada) y Maximizar / Restaurar. */
const accionesConsola = (verMapa: boolean): string => `<span class="consola-acciones">${verMapa ? botonVerMapa() : ''}${botonMaximizar()}</span>`;
/** Segunda fila de la cabecera (solo visible en consola maximizada): salta en 1 clic a otra consola sin salir del modo. */
const barraConsola = (actual: NotebookPage): string => `<nav class="consola-barra" data-consola-barra aria-label="Ir a otra consola">${CONSOLA_PESTANAS.map(t => `<button type="button" data-consola-tab="${t.page}" aria-label="Ir a ${t.etiqueta}"${t.page === actual ? ' aria-current="page"' : ''}>${t.etiqueta}</button>`).join('')}</nav>`;
/** Banda «En vivo · Presente» / «Viendo Historia · cinta»: la rehace `game.ts` al cambiar de modo. */
const bandaModo = (): string => '<p class="modo-banda" data-modo-banda data-modo="presente" role="status">En vivo · Presente</p>';

/** Una luz del indicador de salud: estado en `data-estado` (sano, atencion, grave, sin-dato) y su cifra principal. */
const luzSalud = (id: string, nombre: string, ayuda: string): string =>
  `<button id="${id}" class="salud-luz" type="button" data-luz="${nombre}" data-estado="sin-dato" title="${ayuda}" aria-label="${nombre}: sin dato" aria-controls="stats-drawer"><i aria-hidden="true"></i><span>${nombre}</span><strong data-luz-valor>sin dato</strong></button>`;

/** Opciones del shell: con `observerOnly` no se monta ningún control de órdenes (ni «Dirigir» ni «Dar una tarea» ni los 14 `[data-order]`). */
export interface WorldShellOptions { observerOnly?: boolean }

/** El pie de la ficha: las órdenes solo existen cuando el servidor deja dirigir. */
function controlesDePersona(observerOnly: boolean): string {
  if (observerOnly) return `<footer id="person-controls" class="person-command-bar"><p id="control-help" class="control-help"></p><div id="task-palette" hidden></div></footer>`;
  return `<footer id="person-controls" class="person-command-bar">
        <p id="control-help" class="control-help"></p>
        <div id="task-palette" hidden><div class="task-groups" role="group" aria-label="Tipo de tarea"><button data-task-group="sustenance" aria-pressed="true">Sustento</button><button data-task-group="work" aria-pressed="false">Trabajo</button><button data-task-group="building" aria-pressed="false">Obras</button></div><div class="order-grid">${orders.filter(order=>order.order!=='auto').map(order=>`<button data-order="${order.order}" data-order-group="${order.group}"${order.group!=='sustenance'?' hidden':''}>${order.icon}<span>${order.title}</span></button>`).join('')}</div></div>
        <div class="command-main"><button id="task-toggle" class="button primary" aria-expanded="false" aria-controls="task-palette">${icon.hand}<span id="task-label">Dar una tarea</span></button><button data-order="auto" class="button secondary">${icon.star}<span>Autonomía</span></button></div>
      </footer>`;
}

/** Devuelve el HTML del mundo. Con `observerOnly` no incluye «Dirigir» ni la paleta de tareas. */
export function worldShell(opciones: WorldShellOptions = {}): string {
  const observerOnly = !!opciones.observerOnly;
  return `<main id="game" class="game-shell" aria-label="Mundo vivo de la carta">
    <canvas id="landscape" tabindex="0" aria-label="Mundo vivo, arrastra para recorrer"></canvas>
    <div id="map-loading" class="game-loading">${icon.leaf}<span>Abriendo el mundo…</span></div>
    <header class="game-top" aria-label="Estado del mundo"><div class="game-clock"><span class="clock-sun" aria-hidden="true">☼</span><div><strong id="world-day">Día 1</strong><span id="world-phase">Conectando</span></div><span class="clock-line"></span><div class="clock-status"><span id="connection-label" class="connection-label">Conectando</span><span id="world-rhythm" class="world-rhythm" hidden></span></div></div><section id="hud-telemetry" class="hud-telemetry hud-surface" aria-label="Pulso del mundo">${renderTelemetry(null)}</section><span id="salud-indicador" class="salud-indicador" role="group" aria-label="Salud del mundo, del motor y del servidor">${luzSalud('salud-mundo', 'Mundo', 'Abrir Mundo › Vida')}${luzSalud('salud-motor', 'Motor', 'Abrir Mundo › Rendimiento › Salud')}<button id="salud-chip" class="salud-chip" type="button" data-estado="sin-datos" title="Abrir Mundo › Rendimiento" aria-controls="stats-drawer">${etiquetaSalud(null)}</button></span><button id="hud-menu-toggle" class="icon-button hud-menu-toggle" type="button" aria-expanded="false" aria-controls="game-actions" aria-label="Más opciones" title="Más opciones"><span aria-hidden="true"></span></button><nav class="game-actions" id="game-actions" aria-label="Opciones del mundo"><button id="shortcuts-button" class="icon-button action-button" aria-label="Atajos de teclado" title="Atajos de teclado (?)" aria-haspopup="dialog">${icon.help}<span class="action-label" aria-hidden="true">Atajos</span></button><button id="chronicle-button" class="icon-button action-button" aria-label="Crónica" title="Crónica">${icon.book}<span class="action-label" aria-hidden="true">Crónica</span></button><button id="settings-toggle" class="icon-button action-button" aria-label="Ajustes" title="Ajustes" aria-expanded="false" aria-controls="settings-drawer">${icon.light}<span>Ajustes</span></button><button id="letter-button" class="icon-button action-button" aria-label="La carta">${icon.leaf}<span>La carta</span></button><button id="sound-toggle" class="icon-button action-button" aria-label="Sonido opcional" title="Sonido opcional" aria-pressed="false">${icon.sound}<span class="action-label" aria-hidden="true">Sonido</span></button><button id="logout-button" class="icon-button action-button logout" aria-label="Cerrar sesión" title="Cerrar sesión">${icon.logout}<span class="action-label" aria-hidden="true">Salir</span></button></nav></header>
    <nav class="world-navigation hud-surface" aria-label="Cuaderno del mundo">
      <button id="observe-tool" aria-pressed="false" aria-controls="world-minimap">${icon.eye}<span>Mapa</span></button>
      <button id="population-toggle" aria-label="Población" aria-expanded="false" aria-controls="population-drawer">${icon.people}<span>Vidas</span></button>
      <button id="stats-toggle" aria-label="Vida del mundo y estadísticas" aria-expanded="false" aria-controls="stats-drawer">${icon.stats}<span>Mundo</span></button>
      <button id="layers-toggle" aria-label="Capas (tecla H)" aria-expanded="false" aria-controls="layers-popover">${icon.layers}<span>Capas</span><small id="layers-summary" hidden></small></button>
      <button id="inspector-toggle" aria-expanded="false" aria-controls="inspector-drawer">${icon.people}<span id="selection-label">Inspector</span></button>
      <button id="whisper-toggle" aria-expanded="false" aria-controls="whisper-drawer">${icon.leaf}<span>Susurros</span></button>
    </nav>
    <div class="hud-dock hud-dock-left">
    <aside id="population-drawer" class="game-drawer population-drawer" hidden aria-label="Población del mundo"><header><div><p class="eyebrow">CADA VIDA, UN CAMINO</p><h2><span id="population-heading">Habitantes</span> <span id="population-count">0</span></h2></div>${accionesConsola(true)}<button class="icon-button" data-close="population" aria-label="Cerrar población">×</button></header>${barraConsola('population')}${bandaModo()}<div class="vidas-si-bar"><button id="focus-s" class="role-button role-s">Ir a S</button><button id="focus-i" class="role-button role-i">Ir a I</button></div><div class="population-tabs vidas-tabs" role="group" aria-label="Vidas del mundo"><button data-population="people" aria-pressed="true">Habitantes</button><button data-population="animals" aria-pressed="false">Fauna</button><button data-population="communities" aria-pressed="false">Comunidades</button><button data-population="structures" aria-pressed="false">Obras</button></div><label class="search-label" for="population-search"><span id="population-search-label">Buscar habitante</span><input id="population-search" type="search" placeholder="Nombre o especialidad" autocomplete="off"></label><label id="species-filter-label" class="search-label" for="species-filter" hidden>Especie<select id="species-filter"><option value="">Todas las especies</option>${Object.entries(speciesPlural).map(([key, name]) => `<option value="${key}">${name}</option>`).join('')}</select></label><label id="tame-filter-label" class="settings-check" hidden><input id="tame-filter" type="checkbox"> Solo fauna habituada / mansa</label><div id="species-legend" class="species-legend" hidden>${Object.entries(speciesNames).map(([key, name]) => `<span><i style="background:${animalColors[key as AnimalView['species']]}" aria-hidden="true"></i>${name}</span>`).join('')}</div><div id="population-list" class="population-list"></div><p id="population-note" class="drawer-footnote">Las habilidades cambian al practicar. Puedes observar o dar una orden.</p></aside>
    <aside id="whisper-drawer" class="game-drawer whisper-drawer" hidden aria-label="Susurros"><header><h2>Susurros</h2>${accionesConsola(false)}<button data-close="whisper" class="icon-button" aria-label="Cerrar susurros">×</button></header>${barraConsola('whisper')}${bandaModo()}<p class="drawer-note">Un susurro no es una orden: quien lo recibe solo lo escucha cuando está en calma y curioso, y decide a su ritmo.</p><form id="whisper-form"><label>Para quién<select id="whisper-mode"><option value="person">A una persona</option><option value="place">A quien pase por el lugar</option></select></label><label id="whisper-person-label">Habitante<select id="whisper-person"></select></label><div id="whisper-place" class="whisper-place"><span id="whisper-place-label">Lugar: centro de la cámara</span><output id="whisper-coordinates">0, 0</output><button id="whisper-pick" type="button" aria-pressed="false">Elegir casilla en el mapa</button></div><label>Intención<select id="whisper-intent"><option value="travel">Viajar</option><option value="explore">Explorar</option><option value="gather">Recolectar</option><option value="build">Construir</option><option value="craft">Crear/Química</option><option value="tend">Cuidar fauna</option></select></label><label>Mensaje<input id="whisper-note" maxlength="120" placeholder="Hasta 120 caracteres"></label><button id="whisper-submit" type="submit" class="button primary">Enviar susurro</button><p id="whisper-status" role="status" aria-live="polite"></p></form><div id="whisper-list"></div></aside>
    <aside id="settings-drawer" class="game-drawer settings-drawer" hidden aria-label="Ajustes"><header><h2>Ajustes</h2>${accionesConsola(false)}<button data-close="settings" class="icon-button" aria-label="Cerrar ajustes">×</button></header>${barraConsola('settings')}${bandaModo()}<div id="settings-body"></div></aside>
    <aside id="stats-drawer" class="game-drawer stats-drawer" hidden aria-label="Vida del mundo y estadísticas"><header><div><p class="eyebrow">LO QUE ESTÁ TOMANDO FORMA</p><h2>Vida del mundo</h2></div>${accionesConsola(true)}<button class="icon-button" data-close="stats" aria-label="Cerrar estadísticas">×</button></header>${barraConsola('stats')}${bandaModo()}<div class="stats-tabs" role="tablist" aria-label="Vistas de estadísticas"><button id="stats-tab-life" role="tab" data-stats="life" aria-selected="true" aria-controls="stats-content">Vida</button><button id="stats-tab-land" role="tab" data-stats="land" aria-selected="false" aria-controls="stats-content" tabindex="-1">Paisaje</button><button id="stats-tab-communities" role="tab" data-stats="communities" aria-selected="false" aria-controls="stats-content" tabindex="-1">Comunidades</button><button id="stats-tab-technology" role="tab" data-stats="technology" aria-selected="false" aria-controls="stats-content" tabindex="-1">Oficios</button><button id="stats-tab-materia" role="tab" data-stats="materia" aria-selected="false" aria-controls="stats-content" tabindex="-1">Materia</button><button id="stats-tab-performance" role="tab" data-stats="performance" aria-selected="false" aria-controls="stats-content" tabindex="-1">Rendimiento</button></div><nav id="stats-anclas" class="anclas-chips" aria-label="Ir a un bloque de esta pestaña" hidden></nav><div id="stats-scroll"><div id="panel-salud">${renderPanelSalud(null)}</div><div id="stats-content" role="tabpanel" aria-labelledby="stats-tab-life" data-stats-tab="life" tabindex="0"><p class="drawer-note">Esperando las medidas del servidor.</p><div id="mundo-deep-stats"></div></div></div></aside>
    </div>
    <div class="hud-dock hud-dock-right">
    <aside id="inspector-drawer" class="game-drawer inspector-drawer" hidden aria-label="Inspector de selección">
      <header><div><button id="selection-back" class="notebook-back">${icon.arrow} Todas las vidas</button><h2 id="inspector-title">Habitante</h2></div>${accionesConsola(true)}<button class="icon-button" data-close="inspector" aria-label="Cerrar inspector">×</button></header>${barraConsola('inspector')}${bandaModo()}
      <div id="person-primary" class="control-pair"><button id="follow-toggle" class="button secondary" aria-pressed="false">${icon.eye}Seguir</button>${observerOnly ? '' : `<button id="direct-toggle" class="button primary" aria-pressed="false" aria-describedby="control-help">${icon.hand}Dirigir</button>`}</div>
      <div id="inspector-tabs" class="inspector-tabs" role="tablist" aria-label="Ficha de la selección"><button id="inspector-tab-now" data-inspector-tab="now" role="tab" aria-selected="true" aria-controls="inspector-section-now">Ahora</button><button id="inspector-tab-kit" data-inspector-tab="kit" role="tab" aria-selected="false" aria-controls="inspector-section-kit" tabindex="-1">Equipo</button><button id="inspector-tab-story" data-inspector-tab="story" role="tab" aria-selected="false" aria-controls="inspector-section-story" tabindex="-1">Historia</button></div>
      <nav id="inspector-anclas" class="anclas-chips" aria-label="Ir a un bloque de la ficha" hidden><button type="button" data-inspector-ancla="linaje">Linaje</button></nav>
      <div id="inhabitant-card" tabindex="-1"></div>
      ${controlesDePersona(observerOnly)}
    </aside>
    </div>
    <aside id="layers-popover" class="layers-dock hud-surface" hidden aria-label="Capas y coordenadas"><div id="layers-options"></div><form id="tile-form"><fieldset><legend>Recorrer por coordenadas</legend><label for="tile-x">X<input id="tile-x" type="number" min="-9999900" max="9999900" value="0" required></label><label for="tile-y">Y<input id="tile-y" type="number" min="-9999900" max="9999900" value="0" required></label><button type="submit" class="button primary">Ir</button></fieldset></form></aside>
    <div class="game-message-stack"><section id="return-card" class="return-toast hud-surface" hidden aria-label="Desde tu última visita"></section><div id="connection-notice" class="game-notice" role="status">Conectando con el mundo…</div><p id="gesture-result" class="game-result" role="status" aria-live="polite" hidden></p><p id="mode-indicator" class="mode-indicator" hidden></p><p id="pick-hint" class="mode-indicator" role="status" hidden>Toca una casilla del mapa para el susurro · Esc cancela</p></div>
    <div class="camera-controls hud-surface" aria-label="Cámara"><button id="zoom-in" class="icon-button" aria-label="Acercar mapa">+</button><button id="zoom-out" class="icon-button" aria-label="Alejar mapa">−</button><button id="map-reset" class="icon-button" aria-label="Volver a S">${icon.focus}</button></div>
    <section id="heat-legend" class="heat-legend hud-surface" hidden aria-label="Leyenda del mapa de calor"></section>
    <div id="dvr-bar" class="dvr-bar hud-surface" role="region" aria-label="Reproductor del mundo (cinta)" hidden></div>
    <section id="world-minimap" class="minimap-dock hud-surface" aria-label="Territorio descubierto"><button id="minimap-expand" type="button" aria-expanded="false" aria-controls="minimap-canvas">Ampliar mapa</button><canvas id="minimap-canvas" width="176" height="176" aria-label="Mapa descubierto: toca para viajar"></canvas><small id="minimap-status" role="status">Cargando territorio…</small><div class="world-coordinates"><span id="camera-coordinates">0, 0</span><span id="world-extent">Recibiendo el mundo</span><span id="viewport-census" title="Recuento de la ventana recibida, incluidas las obras en proyecto y en ruinas">Entorno cargado: — hab · — fauna · — obras registradas · — cultivos</span></div></section>
    <p class="map-hint" id="map-help">Arrastra para recorrer · toca para descubrir · rueda para acercar</p>
    <dialog id="chronicle-dialog" class="chronicle-dialog" aria-labelledby="journal-title"><button class="dialog-close icon-button" aria-label="Cerrar crónica">×</button>${accionesConsola(true)}${barraConsola('chronicle')}${bandaModo()}<p class="eyebrow">LAS HUELLAS QUE VAN QUEDANDO</p><h2 id="journal-title">Una pequeña <em>crónica.</em></h2><p class="journal-intro">Hechos guardados por el mundo. Cada episodio conserva su causa y su origen.</p><div class="journal-filters" role="group" aria-label="Filtrar la crónica">${GRUPOS.map(g => `<button type="button" data-journal-filter="${g.id}" aria-pressed="${g.id === 'todo'}">${g.nombre}</button>`).join('')}</div><p id="journal-note" class="journal-note"></p><div id="journal-events"></div></dialog>
  </main>
  <dialog id="letter-dialog" class="letter-dialog" aria-labelledby="letter-title"><button class="dialog-close icon-button" aria-label="Cerrar la carta">×</button><span class="letter-index">01 / LA CARTA</span><div class="letter-flower">${icon.leaf}</div><p class="eyebrow">BORRADOR DE APERTURA · PENDIENTE DE STEVEN</p><h2 id="letter-title">Para ti, <em>Isa.</em></h2><blockquote>Te hice un mundo pequeño. Dejé en él algo de nuestra historia y espacio para lo que todavía no sabemos.</blockquote><p class="letter-note">La voz del autor y los recuerdos reales están pendientes de revisión. S e I son representaciones provisionales; los recuerdos de prueba están identificados.</p><p class="letter-signature">Hay espacio para tomar tu propio camino.</p><button id="enter-landscape" class="button primary">Entrar al mundo ${icon.arrow}</button></dialog>
  <dialog id="atajos-dialog" class="atajos-dialog" aria-labelledby="atajos-title"><button class="dialog-close icon-button" aria-label="Cerrar atajos">×</button><p class="eyebrow">TECLADO</p><h2 id="atajos-title">Atajos</h2><dl class="atajos-lista"><div><dt><kbd>Espacio</kbd></dt><dd>Reproducir o pausar la cinta</dd></div><div><dt><kbd>,</kbd> <kbd>.</kbd></dt><dd>Un paso atrás o adelante en la cinta</dd></div><div><dt><kbd>0</kbd></dt><dd>Volver al borde vivo</dd></div><div><dt><kbd>H</kbd></dt><dd>Abrir o cerrar Capas</dd></div><div><dt><kbd>F</kbd></dt><dd>Maximizar o restaurar la consola abierta (solo escritorio)</dd></div><div><dt><kbd>Esc</kbd></dt><dd>Cierra una capa por pulsación: ventana emergente, diálogo, consola maximizada, Capas, selección y, al final, la ventana de arriba</dd></div><div><dt><kbd>?</kbd></dt><dd>Esta ayuda</dd></div></dl></dialog>`;
}