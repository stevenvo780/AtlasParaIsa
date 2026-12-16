/**
 * Cliente del mundo: sesión, paisaje, cinta y consolas. El servidor es la autoridad;
 * esta página muestra lo recibido y pide gestos, sin simular.
 */
import { makeFloatingPanel, type FloatingPanel } from './panel-manager.js';
import { GRAPHICS_STORAGE_KEY, loadGraphicsSettings, saveGraphicsSettings, sanitizeGraphicsSettings, applyPreset, renderGraphicsSettingsHtml, minZoomLabel, GRAPHICS_PRESETS, type GraphicsPreset, type GraphicsSettings } from './graphics-settings.js';
import { isMapLayerId, toggleLayer, clearLayers, activeLayersSummary, renderLayersPopoverHtml, capasV23Disponibles, capasDelMapa } from './layers-control.js';
import { mountMinimap, type MinimapController } from './minimap.js';
import { SpatialSoundscape } from './soundscape.js';
import { armFirstGesture, loadSoundMuted, saveSoundMuted } from './sound-preference.js';
import { fetchJson, modoDeAjustes, validDirectory, validMap, validWhisperResult, validWhispers } from './ui-guards.js';
import { renderMundoDeepStats, type ExtrasMundo } from './mundo-dashboard.js';
import type { CintaMeta, Marcador } from '../shared/cinta.js';
import type { WorldMapResponse, WorldDirectoryResponse, DivineWhisper, DivineWhisperIntent, DivineWhisperRequest } from '../shared/worldmap.js';
import type { AnimalView, ChronicleEvent, Gesture, Order, PersonDetail, PersonView, TechnologyRecipe, Tile, Viewport, WorldView } from '../shared/types.js';
import { validWorldInstanceId } from '../shared/world-instance.js';
import { Connection, type ConnectionStatus } from './connection.js';
import { Landscape, MAX_ZOOM, computeTapeRequestWindow, type Selection, type VinculoMapa } from './landscape.js';
import { footprintCells } from './structure-art.js';
import { ClientTileCache } from './tile-cache.js';
import { actions, phases, terrains, biomes, deathCauses, icon, cifraConResolucion, esc, number, percentage, porcentajeConResolucion, porcentajeMarcado } from './ui-catalog.js';
import { aPaleta, rgbDeEntero } from './terrain-field.js';
import { meter, deathHistory, animalSilhouette, blueprintCard, personBlueprint, structureCard, structureName, resourceQuantity, inheritedAndLearned, destinationLink, faunaFicha, materiaTeselaFicha, lotesFicha, lotesDeCelda, necesidadesPersona, necesidadesAnimal, lineaNivel, formulaDe, datoAusente } from './inspector-view.js';
import { applyObserverOnly, OBSERVER_NOTE, rotuloMaximizar, worldShell } from './world-shell.js';
import { DvrPlayer, PerfilCinta, crearRedCinta, guardarCamara, leerCamaraGuardada, leerEscenaArchivo, type CamaraGuardada, type DvrFrameInfo, type DvrState } from './dvr-player.js';
import { DetalleCinta, personaDeDetalleExactoParaContexto, personaYaCompleta, sePuedePedir, type ContextoDetalle } from './detalle-cinta.js';
import { mountDvrBar, type DvrBarController } from './dvr-bar.js';
import { telemetryKpis, viewportCensusText, renderLifeTelemetry, renderLandTelemetry, renderCommunityTelemetry, renderPersonTelemetry, renderAnimalTelemetry, renderTileTelemetry, luzMundo, datosGrafo, grafoComunidades, histogramaTamanos, type GrafoDibujado, type HudNav } from './telemetry-hud.js';
import { anotarCiclo, cicloVacio, leerMateria, renderPanelMateria } from './panel-materia.js';
import { firmaMotor, luzMotor, pedirTelemetria, vistaMotor, type LuzSalud, type TelemetriaRecibida } from './panel-motor.js';
import { ANCLAS_MUNDO, Notebook, desplazamientoCentroLibre, enCampoDeTexto, esAtajoDeLetra, inspectorSeccionOculta, resolverEsc, textoBandaModo, wireTabs, type AnclaDef, type CapasEsc, type NotebookMode, type NotebookPage } from './notebook.js';
import { EvidenceTimeline, evidenceAtTick, personLink, recentEvidence } from './world-evidence.js';
import { retainViewState } from './view-state.js';
import { animalActions, animalColors, componentNames, speciesNames, speciesPlural } from './life-art.js';
import { recipeCard, type ConsultaPasos } from './technology-art.js';
import { tecnicaGrabada } from './tecnica-grabada.js';
import { readHitos, readStoredWorldVisit, readVisitCounters, saveHitos, saveVisitCounters, saveWorldVisit,
  type HitoGuardado, type VisitCounters } from './visit-memory.js';
import { enClaro } from './textos.js';
import { CronicaBuffer, clasificar, contadoresDe, esHito, filtrar, momento, quienCedio, resumenDesdeVisita, type GrupoCronica } from './cronica.js';
import { decidirModo, type Modo } from './modo.js';
import { ausenteEstado, comunidadesOrdenadas, demographicSummary, ejeDominante, ejesCultura, miembrosNombrados, resumenCultural, rotuloRecuento, ventanaLista } from './censo-view.js';
import { ritmo } from './rendimiento-view.js';
import { proyeccionTexto, renderRendimiento, seccionCinta } from './rendimiento-columnas.js';
import { firmaCinta } from './cinta-telemetria.js';
import { etiquetaSalud, pedirSalud, renderPanelSalud, type SaludVisible } from './salud-view.js';
import { distribution, sparkline, statCard } from './charts.js';
import { notaAcercamientos, seccionNacimientos } from './natalidad-view.js';
import { seccionDesacuerdos, seccionJuntos } from './cooperacion-view.js';
import { generacionMaxima, sinComunidad, vidasQueTerminaron } from './linaje-view.js';
import { rotuloTerritorio, seccionTerritorio } from './territorio-view.js';
import { enReposo } from './regiones.js';
import { idDeRol, nombreConocido, olvidarVistos, recordarPersona, recordarVistos, visto } from './vistos.js';
import './style.css';
import './game.css';
import './notebook.css';
import './hud.css';

const root = document.querySelector<HTMLDivElement>('#app')!;
let world: WorldView | null = null;
/** Firma de las capas V23 disponibles; al cambiar se rehace el menú de capas. */
let capasV23Firma = '';
let connection: Connection | null = null;
/** Reproductor DVR de la cinta (`/api/cinta/*`), su barra y el bucle rAF que lo avanza. `null` = modo vivo por WebSocket. */
let dvr: DvrPlayer | null = null;
/** Ficha L0 de un habitante en vista resumida. Nodo aparte: no entra en el HTML de la tarjeta. */
const detalleCinta = new DetalleCinta({
  pedir: (req, signal) => dvr?.enabled ? dvr.consultarAparte(req, signal) : Promise.reject(new Error('sin cinta')),
  pausar: () => {
    if (!dvr?.enabled || !dvr.playing) return false;
    dvr.setPlaying(false);
    return true;
  },
  contexto: () => contextoDetalle(),
  avisar: texto => message(texto),
  alCambiar: () => { inspectorSignature = ''; if (world) renderInspector(); },
});
let dvrBar: DvrBarController | null = null;
let dvrResize: ResizeObserver | null = null;
let dvrRaf = 0;
let tapeRetry: ReturnType<typeof setTimeout> | null = null;
let tapeStartup: 'idle' | 'loading' | 'unavailable' = 'idle';
let tapeViewport: Viewport | null = null;
/** Perfil de cinta activo, la cámara con la que arrancó el paisaje y lo último que se guardó (sin repetir escrituras). */
let perfilCinta: PerfilCinta | null = null;
let camaraRestaurada: CamaraGuardada | null = null;
/** El foco del presente con que arrancó la cinta (si el servidor lo dio): a dónde recentrar si la cámara guardada era de otro mundo. */
let focoDeArranque: { x: number; y: number } | null = null;
let ultimaCamaraGuardada = '';
let ultimaCamaraEn = -Infinity;
let camaraLista = false; // el paisaje ya se hidrató con un fotograma de la cinta: su cámara vale la pena recordarla
let lastTapeHudAt = 0;
/** El servidor solo deja observar (sin órdenes ni gestos): la UI de dirección e intervención no existe. */
let observerOnly = false;
let agencyEnabled = false;
/** Banderas de sesión del servidor: cinta, observación, archivo y si hay agencia. */
interface SessionFlags { tapeEnabled?: boolean; observerOnly?: boolean; archiveMode?: boolean; agencyEnabled?: boolean }
/** Lo que el servidor deja en `<script type="application/json" id="atlas-bootstrap">` del HTML (sin script en línea: la CSP sigue en `script-src 'self'`). */
interface Bootstrap { session: { authenticated: boolean } & SessionFlags; foco?: { x: number; y: number }; instanceId?: string; meta?: CintaMeta; marcadores?: Marcador[] }
/** Se lee una vez, de forma síncrona, al arrancar: quita el viaje a `/api/session`. Algo ilegible = sin bootstrap (se pide como siempre). */
function leerBootstrap(): Bootstrap | null {
  const nodo = document.getElementById('atlas-bootstrap');
  if (!nodo) return null;
  nodo.remove();
  try {
    const dato = JSON.parse(nodo.textContent ?? '') as Partial<Bootstrap> | null;
    const session = dato?.session;
    if (!dato || !session || typeof session !== 'object' || typeof session.authenticated !== 'boolean') return null;
    const foco = dato.foco && Number.isFinite(dato.foco.x) && Number.isFinite(dato.foco.y) ? { x: dato.foco.x, y: dato.foco.y } : undefined;
    const instanceId = typeof dato.instanceId === 'string' && dato.instanceId ? dato.instanceId : undefined;
    return { session, ...(foco ? { foco } : {}), ...(instanceId ? { instanceId } : {}), ...(dato.meta && typeof dato.meta === 'object' ? { meta: dato.meta } : {}),
      ...(Array.isArray(dato.marcadores) ? { marcadores: dato.marcadores } : {}) };
  } catch { return null; }
}
/** El bootstrap de esta visita, hasta que `startTape` lo toma (una sola vez: después de un login ya no vale). */
let arranque: Bootstrap | null = null;
/** El perfil de cinta viaja también en una cookie no sensible para que, desde la 2.ª visita, el HTML ya traiga sus marcadores. */
function guardarCookiePerfil(id: string): void {
  try { document.cookie = `atlas_perfil=${id}; Path=/; Max-Age=31536000; SameSite=Lax${location.protocol === 'https:' ? '; Secure' : ''}`; } catch { /* Sin cookies: se piden por HTTP. */ }
}
let landscape: Landscape | null = null;
/** La cámara conserva las teselas del tramo actual mientras espera una ventana nueva.
 * 640 trozos de 16×16 (≈ 164 k teselas): al zoom mínimo (≈ 480×270 teselas a 1080p) cabe sin expulsar lo visible. */
const tileCache = new ClientTileCache(640);
let selected: Selection = { kind: 'person', id: 's' };
let activePersonId = 's';
let personaInspeccionada: string | null = null;
let control: 'inspect' | 'direct' = 'inspect';
let following = false;
let status: ConnectionStatus = 'connecting';
let pending = false;
let visita: { instanceId: string; anterior: number | null; tick: number; contadores: VisitCounters | null } | null = null;
/** Episodios que este navegador recibió en esta visita (sin duplicados, acotados) y los hitos
 * guardados en visitas anteriores de este mismo mundo (localStorage, como mucho 80). */
const cronica = new CronicaBuffer();
const evidenceTimeline = new EvidenceTimeline<ChronicleEvent>();
let evidenceDirty = true;
function acumularCronica(events: readonly ChronicleEvent[]): void {
  if (cronica.acumular(events)) evidenceDirty = true;
}
function evidenciaVisible(tick: number): { events: readonly ChronicleEvent[]; key: string } {
  if (evidenceDirty) { evidenceTimeline.setEvents(cronica.todos()); evidenceDirty = false; }
  return evidenceTimeline.at(tick);
}
let hitosGuardados: HitoGuardado[] = [];
let journalFilter: GrupoCronica | 'todo' = 'todo';
let populationSignature = '', inspectorSignature = '', statsSignature = '';
let statsTab: 'life' | 'land' | 'communities' | 'technology' | 'materia' | 'performance' = 'life';
/** Modo de dibujo decidido al entrar; el HUD dice «cada 5 s (ligero)» en observador. */
let modoActual: Modo = 'completo';
let populationKind: 'people' | 'animals' | 'communities' | 'structures' = 'people';
let notebook: Notebook | null = null;
let inspectorTab: 'now' | 'kit' | 'story' = 'now';
let focusedRecipe: string | null = null;
let focusedCommunity: string | null = null;
/** Pasos pedidos de uno en uno: la instantánea solo trae la identidad y las capacidades de cada procedimiento. */
const recipeDetails = new Map<string, TechnologyRecipe | null>();
/** Recetas cuya consulta SÍ salió por el socket y aún no tiene respuesta (id → hora del envío). Una consulta que no salió no está pendiente. */
const recetasPendientes = new Map<string, number>();
const RECETA_ESPERA_MS = 8000;
let recetaVencimiento: ReturnType<typeof setTimeout> | null = null;
/** Biografías pedidas de una en una; el `state` solo trae la identidad y el estado de ahora.
 * Cada ficha recuerda el paso en que llegó y se vuelve a pedir como mucho cada `PERSONA_REFRESCO` pasos. */
const personaDetails = new Map<string, { detail: PersonDetail | null; tick: number }>();
const PERSONA_REFRESCO = 20;
/** A quién se va a buscar fuera de la cámara; su ficha trae la posición exacta. */
let buscando: string | null = null;
/** Lo que el servidor contestó sobre cada identidad pedida (true = vive en el mundo servido). No caduca por tick:
 * una muerte llega por `demography.recent`, que manda sobre este registro. */
const personaVivo = new Map<string, boolean>();
let soundscape = new SpatialSoundscape();
/** El paisaje sonoro de esta sesión tiene su grafo creado (puede estar retenido por el navegador hasta un gesto). */
let soundEnabled = false;
/** Silencio elegido a propósito con «Sonido» (se recuerda en `carta.soundMuted`); sin él, el mundo suena al entrar. */
let soundMuted = false;
/** Escucha del primer gesto que desbloquea el audio cuando el navegador lo retiene (política de autoplay). */
let soundUnlock: (() => void) | null = null;
let graphicsSettings = loadGraphicsSettings();
/** `true` cuando el visitante ya eligió en Ajustes: desde entonces el perfil manda sobre la heurística del aparato. */
let graphicsChosen = false;
let sessionFlags: SessionFlags = {};
let soundBusy = false;
let activeLayers = clearLayers();
const panels: Partial<Record<NotebookPage, FloatingPanel>> = {};
let panelQuery: MediaQueryList | null = null, panelSync: (() => void) | null = null;
let minimap: MinimapController | null = null;
let uiSession: AbortController | null = null;
const uiTimers: ReturnType<typeof setInterval>[] = [];
let uiRaf = 0;
let directory: WorldDirectoryResponse | null = null;
let focoTrasDirectorio: Selection | null = null;
let ambitoHistorico = false;
/** Historia: modo archivo, o cinta que aún no confirmó el borde vivo. */
const esHistoria = (): boolean => !!sessionFlags.archiveMode
  || !!dvr?.enabled && !dvr.presenteConfirmado;
/** Ver un fotograma grabado es estar en Historia. Con la cinta en Borde vivo (`!esHistoria()`) la vista es el
 * presente: las fichas `persona` por WS y la Red de confianza siguen vivas. */
const vistaGrabada = (): boolean => esHistoria();
const directorioVisible = (): WorldDirectoryResponse | null => esHistoria() ? null : directory;
/** Antes de la primera respuesta del directorio no es lo mismo que tras un fallo. */
let directoryState: 'loading' | 'ready' | 'failed' = 'loading';
let recentWhispers: DivineWhisper[] = [];
let whispersCargados = false, whispersRev = 0, whispersIntentoEn = 0;
/** Un `201` del formulario llegó con un GET en vuelo (anterior al POST): al terminar ese GET se lee `/api/whispers` entero otra vez. */
let whispersRelectura = false;
/** Paso de la última lectura válida de `/api/whispers` (su marca de lectura) y si el último intento falló. */
let whispersTick: number | null = null, whispersFallo = false;
let directoryBusy = false, mapBusy = false, whispersBusy = false, saludBusy = false, motorBusy = false;
/** Salud y motor: la última lectura de /health, la telemetría del motor (null hasta la primera; `motorRuta` = 'no' si
 * este servidor no sirve la ruta) y los fotogramas saltados de la lectura anterior, para la luz del motor. */
let metaCintaEn = 0;
/** El menú `⋯` de la cinta y Rendimiento comparten el sondeo de `/api/cinta/meta`; `firmaCintaVista` es lo último que dibujó Rendimiento. */
let menuCintaAbierto = false, rendimientoObservado = false, menuObservado = false, firmaCintaVista = '';
/** `projectionMs` de una lectura actual de `/api/world` (Borde vivo con la cinta activa; el fotograma de la cinta trae la de su momento). */
let proyeccionViva: { ms: number; en: number } | null = null, proyeccionIntentoEn = 0, proyeccionBusy = false;
/** Repinta Rendimiento cuando la lectura viva vence (sin una lectura nueva que lo haga), para que no cuelgue una tarjeta vencida. */
let proyeccionVencimiento: ReturnType<typeof setTimeout> | null = null;
const PROYECCION_VIGENCIA_MS = 15_000;
let ultimaSalud: SaludVisible | null = null, motorTelemetria: TelemetriaRecibida | null = null, motorRuta: 'pendiente' | 'si' | 'no' = 'pendiente';
let saltadosAntes: number | null = null, motorFirma = '', motorVersion = 0, dvrEstado: DvrState | null = null;
/** Grafo de comunidades ya dibujado y su firma: solo se rehace cuando cambian las personas, los vínculos o la selección. */
let grafo: { firma: string; dibujo: GrafoDibujado } | null = null;
let pickingWhisper = false;
let whisperTile = { x: 0, y: 0 };
/** El lugar del susurro sigue a la cámara hasta que se elige una casilla a propósito. */
let whisperPicked = false;
/** Tras un fallo de /api/worldmap se espera antes de volver a pedirlo (no se insiste cada 3 s a un servidor lento). */
let mapFailures = 0, mapRetryAt = 0;
let minimapLectura: WorldMapResponse | null = null;
let vistaRevision = 0;
/** Filas máximas que se dibujan en Vidas; la búsqueda siempre recorre todo el directorio. */
const DIRECTORY_ROWS = 300;
const el = <T extends HTMLElement = HTMLElement>(id: string): T => document.getElementById(id) as T;
const mobile = (): boolean => matchMedia('(max-width: 760px)').matches;
/** Persiste la visita, los contadores y los hitos de este mundo en el navegador. */
function saveVisit(): void {
  if (!world || sessionFlags.archiveMode) return;
  try {
    if (visita && visita.instanceId === world.instanceId && (visita.anterior === null || visita.tick >= visita.anterior)) {
      saveWorldVisit(localStorage, visita);
      if (visita.contadores) saveVisitCounters(localStorage, visita, visita.contadores);
    }
    const vistos = new Map(hitosGuardados.map(h => [h.id, h]));
    for (const event of cronica.todos()) if (esHito(event)) vistos.set(event.id, { id: event.id, tick: event.tick, kind: event.kind, text: event.text });
    saveHitos(localStorage, world, [...vistos.values()].sort((a, b) => a.tick - b.tick));
  } catch { /* El almacenamiento es opcional. */ }
}
/** Abre o actualiza la visita del presente; si el paso avanzó desde la anterior, muestra el regreso. */
function registrarVisitaPresente(current: WorldView): void {
  const { instanceId, tick } = current;
  if (sessionFlags.archiveMode || !validWorldInstanceId(instanceId)) return;
  if (visita?.instanceId !== instanceId) {
    let anterior: number | null = null;
    try { anterior = readStoredWorldVisit(localStorage, instanceId); } catch { /* El almacenamiento del navegador es opcional. */ }
    visita = { instanceId, anterior, tick, contadores: contadoresDe(current) };
  } else if (tick < visita.tick) return;
  else {
    visita.tick = tick;
    visita.contadores = contadoresDe(current);
  }
  if (visita.anterior !== null && tick > visita.anterior) {
    const anterior = visita.anterior;
    visita.anterior = null;
    returnCard(current, anterior);
  }
}
function stopSound(): void { soundEnabled = false; soundBusy = false; desarmarDesbloqueo(); soundscape.stop(); document.getElementById('sound-toggle')?.setAttribute('aria-pressed', 'false'); }
const almacen = (): Storage | null => { try { return localStorage; } catch { return null; } };
/** El visitante quiere oír el mundo: no lo silenció a propósito y «Volumen ambiental» no está a 0. */
const quiereSonido = (): boolean => !soundMuted && graphicsSettings.soundVolume > 0;
/** `aria-pressed` = suena de verdad (o está arrancando); retenido por el navegador, el título explica cómo oírlo. */
function syncSoundButton(): void {
  const button = document.getElementById('sound-toggle'); if (!button) return;
  const on = soundEnabled && quiereSonido(), sonando = on && (soundscape.running || soundBusy);
  button.setAttribute('aria-pressed', String(sonando));
  button.title = sonando ? 'Silenciar el sonido ambiental' : on && !document.hidden ? 'Sonido activado: toca el mundo para empezar a oírlo' : 'Activar el sonido ambiental';
}
/** Las camas siguen al mundo visible en cuanto el audio arranca o vuelve (sin esperar al siguiente fotograma ni a que la cinta avance). */
function sonarAhora(): void {
  if (!landscape || !world || !soundEnabled) return;
  try {
    const b = landscape.getViewportBounds(), camera = landscape.camera();
    soundscape.update(world, { x: b.minX, y: b.minY, width: b.maxX - b.minX, height: b.maxY - b.minY, zoom: camera.zoom }, performance.now(), { force: true, foley: false });
  } catch { /* El sonido es accesorio. */ }
}
function alCambiarSonido(): void {
  if (soundEnabled && soundscape.running) { desarmarDesbloqueo(); sonarAhora(); }
  syncSoundButton();
}
function desarmarDesbloqueo(): void { soundUnlock?.(); soundUnlock = null; }
/** Primer toque, clic o tecla real: crea o reanuda el AudioContext dentro del gesto (Safari/iOS lo exige) y deja de escuchar al sonar.
 * Los gestos sobre «Sonido» no se interceptan: su propio `click` decide (encender o reanudar), así un primer clic largo o un Enter
 * sobre el botón nunca enciende al pulsar y silencia al soltar. */
function armarDesbloqueo(): void {
  if (soundUnlock) return;
  soundUnlock = armFirstGesture(window, () => {
    if (!quiereSonido()) return true;
    if (soundEnabled && soundscape.running) return true;
    if (soundscape.active) void soundscape.resume().then(alCambiarSonido);
    else void encenderSonido(false);
    return false; // se desarma cuando el contexto confirma que suena (alCambiarSonido)
  }, { skip: event => !!(event.target as Element | null)?.closest?.('#sound-toggle') });
}
/**
 * Único arranque del paisaje sonoro (botón, entrada al mundo, primer gesto y «Volumen ambiental»).
 * Un arranque en curso no admite otro: dos start() simultáneos abrirían dos AudioContext y solo se guardaría el último.
 */
async function encenderSonido(avisar = true): Promise<void> {
  if (soundBusy) return;
  const session = uiSession, audio = soundscape, button = document.getElementById('sound-toggle');
  soundEnabled = true; soundBusy = true; button?.setAttribute('aria-busy', 'true');
  audio.setVolume(graphicsSettings.soundVolume); audio.setMuted(false); audio.setHidden(document.hidden);
  let started = false;
  try { started = await audio.start(); }
  finally { if (session === uiSession) { soundBusy = false; button?.removeAttribute('aria-busy'); } }
  if (session !== uiSession || audio !== soundscape) { audio.stop(); return; }
  if (!started) { soundEnabled = false; if (avisar) message('No se pudo activar el sonido. Puedes explorar sin él.', false); }
  alCambiarSonido();
}
function silenciarSonido(): void {
  soundMuted = true; saveSoundMuted(almacen(), true);
  soundEnabled = false; soundscape.setMuted(true); desarmarDesbloqueo(); syncSoundButton();
}
/** Volumen elegido desde fuera del deslizador (pulsar «Sonido» con el volumen a 0): se guarda y se refleja en Ajustes. */
function fijarVolumenSonoro(volume: number): void {
  graphicsSettings = sanitizeGraphicsSettings({ ...graphicsSettings, soundVolume: volume }); graphicsChosen = true;
  try { saveGraphicsSettings(localStorage, graphicsSettings); } catch { /* Navegación privada: no se puede guardar. */ }
  soundscape.setVolume(graphicsSettings.soundVolume);
  const input = document.getElementById('setting-sound-volume') as HTMLInputElement | null; if (input) input.value = String(graphicsSettings.soundVolume);
  const out = document.getElementById('setting-sound-volume-out'); if (out) out.textContent = `${Math.round(graphicsSettings.soundVolume * 100)} %`;
}
/** Subir «Volumen ambiental» por encima de 0 es pedir sonido: levanta el silencio explícito y arranca o reanuda. */
function ajustarSonidoAlVolumen(): void {
  if (graphicsSettings.soundVolume <= 0) { syncSoundButton(); return; }
  if (soundMuted) { soundMuted = false; saveSoundMuted(almacen(), false); }
  if (!soundEnabled || !soundscape.running) void encenderSonido(); else syncSoundButton();
}
/**
 * Al entrar al mundo el paisaje sonoro arranca solo, salvo silencio explícito o volumen 0. Si la página aún no tuvo
 * ningún gesto (recarga con la sesión abierta) no se abre un AudioContext que nacería retenido: se espera al primer
 * toque, clic o tecla. Tras el clic de «Entrar» suena de inmediato; si el navegador lo retiene igual, el gesto lo reanuda.
 */
function prepararSonido(): void {
  soundMuted = loadSoundMuted(almacen());
  syncSoundButton();
  if (!quiereSonido()) return;
  armarDesbloqueo();
  const activacion = (navigator as Navigator & { userActivation?: { hasBeenActive?: boolean } }).userActivation;
  if (activacion?.hasBeenActive !== false) void encenderSonido(false);
}
/** Cierra conexión, cinta, paisaje y sonido y deja el cliente listo para otra pantalla. */
function clean(): void { stopClientUi(); stopTape(); observerOnly = false; agencyEnabled = false; tileCache.clear(); activeLayers = clearLayers(); saveVisit(); connection?.stop(); landscape?.destroy(); stopSound(); connection = null; landscape = null; world = null; pending = false; following = false; control = 'inspect'; populationSignature = ''; capasV23Firma = ''; inspectorSignature = ''; statsSignature = ''; if (statsTrailing) { clearTimeout(statsTrailing); statsTrailing = null; } focusedCommunity = null; statsTab = 'life'; populationKind = 'people'; }

/** Pantalla de acceso: pide la contraseña y, si el servidor acepta, entra al mundo. */
function loginScreen(message = ''): void {
  clean(); root.innerHTML = `<main class="entry-page"><div class="entry-monogram">${icon.leaf}<span>UN MUNDO PRIVADO POR DESCUBRIR</span></div><section class="entry-card" aria-labelledby="entry-title"><div class="letter-stamp" aria-hidden="true">I<span>PARA TI</span></div><p class="eyebrow">UN LUGAR PARA ENCONTRARNOS</p><h1 id="entry-title">Una carta<br>para <em>Isa.</em></h1><p class="entry-intro">Un mundo que crece.<br>Muchas vidas. Tu forma de recorrerlo.</p><form id="login-form"><label for="password">Contraseña privada</label><input id="password" name="password" type="password" autocomplete="current-password" required placeholder="La llave de este lugar"><button class="button primary entry-submit" type="submit">Entrar a la carta ${icon.arrow}</button><p id="login-error" class="form-message" role="status">${esc(message)}</p></form><div class="entry-footnote">${icon.leaf}<span>Lo pequeño también puede contener un mundo.</span></div></section><p class="entry-footer">UNA CARTA PARA ISA · ACCESO PRIVADO</p></main>`;
  el<HTMLFormElement>('login-form').addEventListener('submit', async event => {
    event.preventDefault(); const button = el('login-form').querySelector<HTMLButtonElement>('button')!; button.disabled = true; el('login-error').textContent = 'Abriendo la carta…';
    try {
      const response = await fetch('/api/login', { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ password: el<HTMLInputElement>('password').value }), signal: AbortSignal.timeout(10_000) });
      el<HTMLInputElement>('password').value = '';
      if (!response.ok) { el('login-error').textContent = response.status === 429 ? 'Espera un momento antes de volver a intentar.' : 'No pudimos abrir la carta con esa contraseña.'; button.disabled = false; return; }
      await response.arrayBuffer().catch(() => undefined);
      enterWorld(await readSessionFlags());
    } catch { el('login-error').textContent = 'No hay conexión con el servidor. Puedes intentarlo de nuevo.'; button.disabled = false; }
  });
}

/** Banderas del servidor (`tapeEnabled`, `observerOnly`); sin respuesta válida, modo vivo clásico. */
async function readSessionFlags(): Promise<SessionFlags> {
  try {
    const response = await fetch('/api/session', { credentials: 'same-origin', cache: 'no-store', signal: AbortSignal.timeout(10_000) });
    return response.ok ? await response.json() as SessionFlags : {};
  } catch { return {}; }
}

/** Sin elección guardada manda la heurística del aparato (pantalla pequeña, poca memoria, sin WebGL2, `?modo=`) y se muestra como perfil Ligero. */
function startupSettings(): GraphicsSettings {
  if (graphicsChosen) return graphicsSettings;
  const loaded = loadGraphicsSettings();
  let saved = false;
  try { saved = localStorage.getItem(GRAPHICS_STORAGE_KEY) !== null; } catch { /* Sin almacenamiento: no hay elección guardada. */ }
  return !saved && decidirModo() === 'observador' ? applyPreset('ligero', loaded) : loaded;
}

/** Monta el shell, la conexión o la cinta, y el paisaje según las banderas de sesión. */
function enterWorld(flags: SessionFlags = {}): void {
  clean();
  tapeViewport = null;
  personaInspeccionada = null;
  sessionFlags = flags;
  visita = null; status = 'connecting'; cronica.clear(); evidenceDirty = true; hitosGuardados = []; journalFilter = 'todo';
  // En observación pura el shell nace sin controles de órdenes.
  agencyEnabled = !!flags.agencyEnabled && !flags.archiveMode;
  observerOnly = !!((flags.observerOnly && !agencyEnabled) || flags.archiveMode);
  root.innerHTML = worldShell({ observerOnly });
  inspectorTab = 'now';
  focusedRecipe = null; focusedCommunity = null; statsSignature = ''; recipeDetails.clear(); recetasPendientes.clear(); personaDetails.clear(); personaVivo.clear(); olvidarVistos(); buscando = null;
  // El perfil de Ajustes decide el modo de dibujo (Ligero = observador).
  graphicsSettings = startupSettings();
  const modo = modoDeAjustes(graphicsSettings); modoActual = modo;
  if (!flags.archiveMode) connection = new Connection({ world: receiveWorld, status: value => { status = value; if (value !== 'live') soltarRecetasPendientes(); else retomarRecetaEnfocada(); renderStatus(); }, pending: value => { pending = value; if (!value) landscape?.setPendingTarget(null); renderControls(); }, result: result => message(result.message, result.accepted), error: text => message(text, false), expired: () => loginScreen('La sesión terminó. Vuelve a entrar para ver la carta.'), cintaCabeza: cabeza => { dvr?.actualizarCabeza(cabeza); }, recipe: (id, recipe) => { recipeDetails.set(id, recipe); recetasPendientes.delete(id); statsSignature = ''; if (statsTab === 'technology' && !el('stats-drawer').hidden) renderStats(); }, persona: (id, persona) => { if (vistaGrabada()) return; personaDetails.set(id, { detail: persona, tick: world?.tick ?? 0 }); personaVivo.set(id, persona !== null); if (persona) recordarPersona(persona, world?.tick ?? 0); llegoPersona(id, persona); if (statsTab === 'communities') renderStats(); if (selected?.kind === 'person' && selected.id === id) { inspectorSignature = ''; renderInspector(); } } });
  landscape = new Landscape(el<HTMLCanvasElement>('landscape'), pick, viewport => {
    tapeViewport = viewport;
    connection?.setViewport(viewport);
    dvr?.setViewport(viewport);
    recordarCamaraDeCinta();
  }, () => { following = false; renderControls(); }, { modo });
  landscape.setTileCache(tileCache);
  // En observador el mundo llega cada 5 s (el servidor acota a 1000 ms) y el terreno se
  // dibuja en Canvas 2D: ni WebGL2 ni una cadencia que un móvil lento no puede sostener.
  if (modo === 'observador') connection?.suscribir(5000);
  startClientUi(); wire(); wireClientUi();
  applyObserverOnly(document, observerOnly);
  if (flags.archiveMode) {
    for (const control of ['logout-button', 'world-minimap', 'whisper-toggle', 'salud-chip', 'salud-indicador']) el(control).hidden = true;
  }
  actualizarBandaModo();
  if (flags.tapeEnabled || flags.archiveMode) startTape(!flags.archiveMode);
  connection?.start();
}

/** Con la cinta, el HUD pesado se rehace a ≈ 6 Hz (y en cada salto); el paisaje recibe todos los fotogramas. */
function refrescarAmbitoTemporal(): void {
  const historia = esHistoria();
  if (historia === ambitoHistorico) return;
  ambitoHistorico = historia;
  actualizarBandaModo();
  if (!world) return;
  if (historia) {
    focoTrasDirectorio = null;
    if (pickingWhisper) setPickingWhisper(false);
  }
  if (!el('population-drawer').hidden) { renderPopulation(); void refreshDirectory(); }
  if (!el('whisper-drawer').hidden) { renderWhispers(); renderWhisperPeople(); }
  renderInspector(); renderStatus();
}

/** Recuerda la cámara del paisaje en cinta, como mucho cada 2 s y solo si cambió (`ya`: al salir, sin esperar). Antes
 * de que el primer fotograma hidrate el paisaje su cámara no es la del usuario y no se guarda. */
function recordarCamaraDeCinta(ya = false): void {
  if (!camaraLista || !perfilCinta || !dvr || !landscape || sessionFlags.archiveMode) return;
  const ahora = performance.now();
  if (!ya && ahora - ultimaCamaraEn < 2000) return;
  ultimaCamaraEn = ahora;
  const c = landscape.getCamera(), firma = `${c.x.toFixed(1)},${c.y.toFixed(1)},${c.zoom.toFixed(1)}`;
  if (firma === ultimaCamaraGuardada) return;
  ultimaCamaraGuardada = firma;
  guardarCamara(perfilCinta.perfil, { ...c, ...(world?.instanceId ? { instanceId: world.instanceId } : {}) });
}

/** Aplica un fotograma de la cinta: ingiere teselas, actualiza el paisaje y, si toca, el HUD. */
function receiveTapeFrame(frame: WorldView, info: DvrFrameInfo): void {
  const now = performance.now();
  const corte = info.discontinuity || info.reason === 'start';
  // Paseo (y un hueco corto): el deslizamiento de cuerpos ya existente dura hasta el fotograma siguiente.
  // Un hueco largo o una discontinuidad no se estira: no se inventan acciones entre medias.
  landscape?.setDvrHold(!corte && dvr?.playing ? info.tickIntervalMs : 0);
  // Con trozos delta solo se ingieren las teselas que cambiaron (10–50) en vez de las ~6.000 de la vista.
  // Sin `changedTiles` (fotograma completo, base de trozo, salto) se ingiere la vista entera como siempre.
  const tiles = corte ? frame.tiles : info.changedTiles ?? frame.tiles;
  // El paisaje también recibe `changedTiles`: solo rehornea los trozos de 8×8 que tocan esas teselas.
  const desplazamiento = info.reason === 'seek' || info.reason === 'step';
  if (info.reason === 'refresh') vistaRevision++;
  // El sello `(epoca, tick)` es el del fotograma del reproductor: el paisaje lo fija antes de ingerir (un cambio de
  // época invalida lo horneado) y la caché de teselas lo recibe igual en bases y deltas.
  const epoca = info.epoca;
  landscape?.setDvrEpoch(epoca);
  if (world === null || corte || desplazamiento || info.reason === 'refresh' || now - lastTapeHudAt >= 160) {
    lastTapeHudAt = now;
    receiveWorld(frame, tiles, info.changedTiles, corte, epoca);
  } else {
    recordarVistos(frame);
    tileCache.ingest(tiles, frame.tick, epoca);
    world = frame;
    landscape?.update(frame, info.changedTiles);
    acumularCronica(frame.events);
  }
  if (info.presente) registrarVisitaPresente(frame);
  if (!camaraLista) {
    camaraLista = true;
    // Otra instancia del mundo (sin `instanceId` en el HTML no se pudo saber antes): la cámara guardada apunta a un mapa que ya
    // no es este y el recorte pedido con ella llegó vacío. Se recentra en el foco del presente, en S o en el origen; la cámara
    // vieja no se vuelve a guardar con el `instanceId` nuevo (lo que se guarda es la que queda tras recentrar).
    if (camaraRestaurada && frame.instanceId && camaraRestaurada.instanceId !== frame.instanceId) {
      const s = frame.people.find(p => p.role === 'S');
      const centro = focoDeArranque ? { x: focoDeArranque.x + 0.5, y: focoDeArranque.y + 0.5 } : s ? { x: s.x + 0.5, y: s.y + 0.5 } : { x: 0.5, y: 0.5 };
      landscape?.recenter(centro.x, centro.y);
    }
    camaraRestaurada = null;
  }
  recordarCamaraDeCinta();
  refrescarDetalleCinta();
  if (desplazamiento && dvr && !dvr.tramo && dvr.modoReloj !== 'borde-vivo'
    && selected.kind === 'person' && selected.id === personaInspeccionada
    && !el('inspector-drawer').hidden) {
    void detalleCinta.verSiDisponible();
  }
}

/** Arranca el reproductor de la cinta, la barra y el bucle de avance; si falla, vuelve al WebSocket. */
function startTape(retryOnFailure = false): void {
  const container = document.getElementById('dvr-bar'); if (!container || dvr) return;
  const archivo = !!sessionFlags.archiveMode;
  tapeStartup = 'loading';
  connection?.setTapeMode(true);
  dvrBar = mountDvrBar(container, {
    togglePlay: () => dvr?.togglePlaying(), step: delta => void dvr?.step(delta), setSpeed: speed => dvr?.setSpeed(speed),
    setTiempoReal: () => dvr?.entrarEnTiempoReal(),
    setPaseo: () => dvr?.entrarEnPaseo(),
    reproducirTramo: (desde, hasta) => void dvr?.reproducirTramo(desde, hasta),
    seek: tick => void dvr?.seek(tick), jumpLive: () => void dvr?.jumpToLiveEdge(),
    menuCinta: abierto => { menuCintaAbierto = abierto; sincronizarSondeoCinta(); },
  });
  const red = crearRedCinta({
    alSesionTerminada: () => {
      if (dvr === player) loginScreen('La sesión terminó. Vuelve a entrar para ver la carta.');
    },
  });
  // Lo que el HTML ya trajo (meta ligera, marcadores del perfil, foco) evita viajes en serie antes del primer trozo.
  const inicio = !archivo && arranque?.session === sessionFlags ? arranque : null; arranque = null;
  const perfil = archivo ? null : new PerfilCinta({ red: red.marcadores });
  if (perfil) {
    guardarCookiePerfil(perfil.perfil);
    if (inicio?.marcadores) perfil.fijarIniciales(inicio.marcadores);
    else if (perfil.esNuevo) perfil.fijarIniciales([]); // perfil estrenado: el servidor no puede tener nada suyo
  }
  // La cámara de arranque es exactamente la ventana que el paisaje pedirá al hidratarse (`computeTapeRequestWindow`),
  // para que su primer informe sea la misma y no cueste otro viaje. Esa cámara es la guardada del perfil o, si no hay, el
  // foco del presente: el paisaje arranca en ella (`setInitialCamera`) en vez de centrarse en la persona `S` del primer
  // fotograma. Al reanudar un marcador esa `S` histórica puede estar lejos del foco y centrarse en ella pediría otra
  // cámara (y otra precarga); sin foco ni cámara guardada, el encuadre es el de siempre.
  const lienzo = document.getElementById('landscape');
  const pantalla = { ancho: lienzo?.clientWidth || window.innerWidth, alto: lienzo?.clientHeight || window.innerHeight };
  let camaraGuardada = perfil ? leerCamaraGuardada(perfil.perfil) : null;
  // Con la instancia del mundo en el HTML se sabe ya si la cámara guardada es de este mapa: si es de otro (o no dice de cuál), se
  // ignora ANTES de calcular la ventana de arranque y se parte del foco del presente.
  if (camaraGuardada && inicio?.instanceId && camaraGuardada.instanceId !== inicio.instanceId) camaraGuardada = null;
  perfilCinta = perfil; camaraRestaurada = camaraGuardada; ultimaCamaraGuardada = ''; ultimaCamaraEn = -Infinity;
  const focoInicial = inicio?.foco ?? null;
  focoDeArranque = focoInicial;
  const zoomBase = Math.max(graphicsSettings.minZoom, pantalla.ancho < 600 ? 24 : 32);
  const camaraInicial = camaraGuardada ? { x: camaraGuardada.x, y: camaraGuardada.y, zoom: Math.min(MAX_ZOOM, Math.max(graphicsSettings.minZoom, camaraGuardada.zoom)) }
    : { x: (focoInicial?.x ?? 0) + 0.5, y: (focoInicial?.y ?? 0) + 0.5, zoom: zoomBase };
  // Siempre se le da al paisaje la cámara de la que sale la ventana de arranque (también sin foco ni cámara guardada): si no, se
  // centraría en la S del primer fotograma y su primer informe sería otra ventana (otra descarga).
  landscape?.setInitialCamera(camaraInicial);
  const viewportInicial = computeTapeRequestWindow(camaraInicial.x, camaraInicial.y, pantalla.ancho, pantalla.alto, camaraInicial.zoom);
  const player: DvrPlayer = new DvrPlayer({
    ...(inicio?.meta ? { metaInicial: inicio.meta } : {}),
    viewportInicial,
    fetchMeta: async signal => {
      const meta = await red.fetchMeta(signal);
      if (dvr !== player) throw new Error('La vista de la cinta se cerró.');
      return meta;
    },
    fetchChunk: red.fetchChunk,
    ...(archivo ? { metaPollMs: 0, abrirEnInicio: true, escenaArchivo: leerEscenaArchivo(new URLSearchParams(location.search)) }
      : { marcadores: perfil! }),
    onAviso: texto => { if (dvr === player) message(texto); },
    onMarca: marca => { if (dvr === player) message(marca.texto); },
    onFrame: (frame, info) => { if (dvr === player) receiveTapeFrame(frame, info); },
    onStateChange: state => {
      if (dvr !== player) return;
      dvrEstado = state;
      // Lo que Rendimiento dibuja de la cinta (tamaño, tope, estado, niveles, formato) se rehace si cambia cualquiera de esos campos.
      const firma = firmaCinta(state.almacen, state.estado);
      if (firma !== firmaCintaVista) { firmaCintaVista = firma; if (motorAbierto()) renderStats(); }
      landscape?.setDvrPlaying(state.playing);
      dvrBar?.update({ ...state, archivo });
      refrescarAmbitoTemporal();
    },
  });
  dvr = player;
  if (tapeViewport) player.setViewport(tapeViewport);
  if (statsTab === 'technology') renderStats();
  void player.start().then(active => {
    if (dvr !== player) return; // se salió del mundo mientras cargaba
    if (!active) { // Mientras se recupera la cinta se puede seguir recorriendo el mundo por WebSocket.
      if (archivo) el('map-loading').textContent = 'La grabación no está disponible.';
      stopTape();
      // Vuelta explícita al WebSocket: el paisaje sale del modo cinta aunque `stopTape` ya lo apagara al parar.
      landscape?.setDvrMode(false);
      connection?.setTapeMode(false);
      tapeStartup = retryOnFailure ? 'loading' : 'unavailable';
      if (retryOnFailure) tapeRetry = setTimeout(() => { tapeRetry = null; startTape(); }, 1500);
      if (statsTab === 'technology') renderStats();
      return;
    }
    tapeStartup = 'idle';
    landscape?.setDvrMode(true); // el DVR ya entrega a 60 fps: el colchón de Landscape sobraría (solo interpola A→B)
    if (player.escenaInicial?.tramo) dvrBar?.seleccionarTramo(player.escenaInicial.tramo);
    container.hidden = false; el('game').classList.add('has-dvr'); renderStatus();
    const ajustarAltura = () => el('game').style.setProperty('--alto-cinta', `${container.offsetHeight}px`);
    ajustarAltura();
    dvrResize = new ResizeObserver(ajustarAltura);
    dvrResize.observe(container);
    player.setPaginaVisible(typeof document === 'undefined' || !document.hidden);
    const loop = (now: number): void => { player.advance(now); dvrRaf = requestAnimationFrame(loop); };
    dvrRaf = requestAnimationFrame(loop);
  });
}

/** Para el reproductor, su barra y el modo cinta del paisaje. */
function stopTape(): void {
  ambitoHistorico = false;
  perfilCinta = null; camaraRestaurada = null; focoDeArranque = null; camaraLista = false; landscape?.setInitialCamera(null);
  if (tapeRetry !== null) clearTimeout(tapeRetry);
  tapeRetry = null;
  tapeStartup = 'idle';
  dvrEstado = null; menuCintaAbierto = false; rendimientoObservado = menuObservado = false; firmaCintaVista = '';
  cancelAnimationFrame(dvrRaf); dvrRaf = 0;
  dvrResize?.disconnect(); dvrResize = null;
  dvr?.stop(); dvr = null; dvrBar?.destroy(); dvrBar = null;
  landscape?.setDvrMode(false);
  landscape?.setDvrEpoch(0); // en vivo la caché sella con época 0
  document.getElementById('game')?.classList.remove('has-dvr');
  refrescarDetalleCinta();
}

/** Atajos de la cinta (Espacio, «,», «.», «0»): nunca mientras se escribe ni con modificadores. */
function tapeShortcut(event: KeyboardEvent): void {
  if (root.querySelector('dialog[open]:not(.is-consola)')) return;
  if (!dvr?.enabled || event.ctrlKey || event.metaKey || event.altKey || event.repeat) return;
  const focus = event.target as HTMLElement | null, tag = focus?.tagName;
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || focus?.isContentEditable) return;
  if (event.key === ' ' && (tag === 'BUTTON' || tag === 'A' || focus?.getAttribute?.('role') === 'tab')) return; // Espacio activa el botón enfocado
  if (event.key === ' ') dvr.togglePlaying();
  else if (event.key === ',') void dvr.step(-1);
  else if (event.key === '.') void dvr.step(1);
  else if (event.key === '0') void dvr.jumpToLiveEdge();
  else return;
  event.preventDefault();
}

type Drawer = NotebookPage;
/** Abre, cierra o sustituye una consola. Maximizada, otra ventana la sustituye sin salir del modo. */
function drawer(name: Drawer, open?: boolean): void {
  const abrir = open ?? !(notebook?.isOpen(name) ?? false);
  if (name === 'chronicle' && abrir && !notebook?.isMaximized()) { renderJournal(); el<HTMLDialogElement>('chronicle-dialog').showModal(); return; }
  let next: boolean;
  if (abrir && notebook?.isMaximized()) { notebook.switchTo(name); next = true; }
  else next = notebook?.show(name, open) ?? false;
  if (name === 'inspector') {
    if (next) { renderInspector(); refrescarDetalleCinta(); }
    else detalleCinta.olvidarVista();
  }
  if (next && mobile()) { el('layers-popover').hidden = true; el('layers-toggle').setAttribute('aria-expanded', 'false'); }
  if (name === 'whisper' && !next && pickingWhisper) setPickingWhisper(false);
  syncPickingMode();
  if (name === 'population' && next) { renderPopulation(); void refreshDirectory(); el('population-search').focus(); }
  if (name === 'whisper' && next) { if (!whisperPicked) followWhisperTile(); renderWhisperPeople(); renderWhispers(); void refreshDirectory(); void refreshWhispers(); }
  if (name === 'stats' && next) { renderStats(); void refreshDirectory(); el(`stats-tab-${statsTab}`).focus(); }
  if (name === 'chronicle' && next) renderJournal();
  actualizarBandaModo();
}
/** Scroll de cada consola al cambiar de modo o de pestaña: lo que está oculto (display: none) lo pierde, así que se recuerda aparte. */
const scrollGuardado = new WeakMap<HTMLElement, number>();
const desplazables = (): HTMLElement[] => [...root.querySelectorAll<HTMLElement>('.game-drawer, #stats-scroll, #stats-content, #inhabitant-card, #population-list, #settings-body, #journal-events, #chronicle-dialog')];
const dibujado = (nodo: HTMLElement): boolean => nodo.getClientRects().length > 0;
/** Ejecuta un cambio de consola conservando el scroll de las que se ven antes y después (las pestañas ya viven en `statsTab`/`inspectorTab`). */
function conservarScroll<T>(cambiar: () => T): T {
  const nodos = desplazables();
  for (const nodo of nodos) if (dibujado(nodo)) scrollGuardado.set(nodo, nodo.scrollTop);
  const resultado = cambiar();
  for (const nodo of nodos) { const arriba = scrollGuardado.get(nodo); if (arriba !== undefined && dibujado(nodo) && nodo.scrollTop !== arriba) nodo.scrollTop = arriba; }
  return resultado;
}
/** La Crónica como consola es un `<dialog>` no modal dentro de `#game`; fuera de la consola maximizada vuelve a ser el modal. */
function cronicaAConsola(): void {
  if (!notebook || mobile()) return;
  el<HTMLDialogElement>('chronicle-dialog').close();
  conservarScroll(() => { notebook!.show('chronicle', true); notebook!.setMode('max'); });
  renderJournal();
}
/** `F` y el botón Maximizar / Restaurar: conmutan `dock ↔ max` de la consola abierta (o pasan la Crónica modal a consola). */
function alternarConsola(): void {
  const crono = el<HTMLDialogElement>('chronicle-dialog');
  if (crono.open && !crono.classList.contains('is-consola')) { cronicaAConsola(); return; }
  if (!notebook?.top() || mobile()) return;
  conservarScroll(() => notebook!.toggleMode());
}
/** Una pestaña de la cabecera maximizada: salta a otra consola en 1 clic sin salir del modo. */
function irAConsola(page: NotebookPage): void { conservarScroll(() => drawer(page, true)); }

let consolaPrevia: NotebookPage | null = null;
/** El cuaderno cambió de modo o de ventana maximizada: botones, ficha del Inspector, anclas y banda siguen al estado. */
function onConsolaCambio(mode: NotebookMode, page: NotebookPage | null): void {
  const previa = consolaPrevia; consolaPrevia = page;
  const max = mode === 'max';
  // La Crónica solo es consola mientras está maximizada: al contraer vuelve a ser el diálogo modal de siempre.
  if (!max && previa === 'chronicle' && notebook?.isOpen('chronicle')) {
    notebook.show('chronicle', false); renderJournal(); el<HTMLDialogElement>('chronicle-dialog').showModal();
  }
  const rotulo = rotuloMaximizar(max);
  for (const boton of root.querySelectorAll<HTMLButtonElement>('[data-consola-toggle]')) {
    boton.setAttribute('aria-pressed', String(max)); boton.setAttribute('aria-label', rotulo.etiqueta); boton.title = rotulo.titulo;
    boton.innerHTML = `${rotulo.icono}<span class="consola-max-label">${rotulo.etiqueta}</span>`;
  }
  selectInspectorTab(inspectorTab, false); // Inspector: 3 columnas en max, la pestaña activa en dock
  if (max && page === 'inspector') abrirLinaje(false);
  actualizarAnclas(); actualizarBandaModo();
}

/** Banda «En vivo · Presente» / «Viendo Historia · cinta»: la misma lectura (`esHistoria`) que usan las listas. */
function actualizarBandaModo(): void {
  const { modo, texto } = textoBandaModo(esHistoria());
  for (const banda of root.querySelectorAll<HTMLElement>('[data-modo-banda]')) {
    if (banda.dataset.modo !== modo) banda.dataset.modo = modo;
    if (banda.textContent !== texto) banda.textContent = texto;
  }
}

/** Desplazamiento para centrar en el hueco que dejan los cajones abiertos. */
function offsetDelAreaVisible(): number {
  const lienzo = el('landscape').getBoundingClientRect();
  const ocupados = [...root.querySelectorAll<HTMLElement>('.hud-dock > .game-drawer:not([hidden])')]
    .map(cajon => cajon.getBoundingClientRect()).filter(caja => caja.width > 0 && caja.height > 0)
    .map(caja => ({ izq: caja.left - lienzo.left, der: caja.right - lienzo.left }));
  return desplazamientoCentroLibre(lienzo.width, ocupados);
}
/** Contrae la consola maximizada a `dock` (conservando pestaña y scroll). La Crónica en `dock` sería un modal que tapa el mapa: se cierra. */
function contraerParaSaltar(): boolean {
  if (!notebook?.isMaximized()) return false;
  conservarScroll(() => { if (notebook!.top() === 'chronicle') notebook!.show('chronicle', false); notebook!.setMode('dock'); });
  return true;
}
/** Centra la cámara en una casilla: contrae la consola si tapa el mapa y abre el Inspector. */
function saltarAlMapa(x: number, y: number): void {
  if (!Number.isFinite(x) || !Number.isFinite(y)) return;
  const desdeConsola = contraerParaSaltar();
  control = 'inspect'; following = false; landscape?.follow(null);
  if (pickingWhisper) setPickingWhisper(false);
  pick({ kind: 'tile', x: Math.floor(x), y: Math.floor(y) }); renderControls(); drawer('inspector', true);
  // El Inspector ya está abierto: el hueco libre se mide con las ventanas de verdad, no con las de antes.
  landscape?.focus(x, y, desdeConsola ? offsetDelAreaVisible() : 0);
}
/** «Ver en el mapa» de la cabecera: la selección actual (habitante, animal o casilla) al centro del área visible. */
function verSeleccionEnElMapa(): void {
  const sel = selected;
  const lugar = sel.kind === 'tile' ? sel
    : sel.kind === 'animal' ? world?.animals?.find(a => a.id === sel.id)
    : world?.people.find(p => p.id === sel.id) ?? visto(sel.id) ?? directorioVisible()?.people.find(p => p.id === sel.id);
  if (!lugar || lugar.x === undefined || lugar.y === undefined) { message('Esta selección todavía no tiene un lugar conocido en el mapa.'); return; }
  const desdeConsola = contraerParaSaltar();
  following = false; landscape?.follow(null);
  landscape?.focus(lugar.x, lugar.y, desdeConsola ? offsetDelAreaVisible() : 0);
  renderControls();
}

/** Mundo tiene un solo scroll por pestaña: `#stats-scroll` en Rendimiento (Salud y el contenido se desplazan juntos), `#stats-content` en las demás. */
function reiniciarScrollMundo(): void { el('stats-scroll').scrollTop = 0; el('stats-content').scrollTop = 0; }
/** Nodo de una ancla de Mundo: el selector o, si no, el título de la sección. */
function buscarAncla(def: AnclaDef): HTMLElement | null {
  const cajon = document.getElementById('stats-drawer'); if (!cajon) return null;
  const directo = cajon.querySelector<HTMLElement>(def.selector);
  if (directo) return directo;
  if (!def.titulo) return null;
  const titulo = [...cajon.querySelectorAll<HTMLElement>('h3, h4')].find(h => def.titulo!.test(h.textContent ?? ''));
  return titulo?.closest<HTMLElement>('section') ?? titulo ?? null;
}
function actualizarAnclas(): void {
  const nav = document.getElementById('stats-anclas'); if (!nav) return;
  const vistas = (ANCLAS_MUNDO[statsTab] ?? []).filter(def => buscarAncla(def));
  const firma = `${statsTab}|${vistas.map(def => def.id).join(',')}`;
  if (nav.dataset.firma !== firma) { nav.dataset.firma = firma; nav.innerHTML = vistas.map(def => `<button type="button" data-ancla="${def.id}">${esc(def.etiqueta)}</button>`).join(''); }
  nav.hidden = vistas.length === 0;
}
/** Lleva el scroll de Mundo a una ancla de la pestaña actual. */
function irAAncla(id: string): void {
  const def = (ANCLAS_MUNDO[statsTab] ?? []).find(item => item.id === id), destino = def ? buscarAncla(def) : null;
  if (!destino) return;
  const suave = !matchMedia('(prefers-reduced-motion: reduce)').matches;
  destino.scrollIntoView({ behavior: suave ? 'smooth' : 'auto', block: id === 'salud' ? 'nearest' : 'start' });
  destino.setAttribute('data-ancla-destacada', '');
  setTimeout(() => destino.removeAttribute('data-ancla-destacada'), 1600);
}
/** Salud del motor y del servidor viven en Mundo › Rendimiento: un solo destino, a la altura del bloque Salud. */
function abrirRendimiento(): void {
  selectStatsTab('performance'); drawer('stats', true);
  reiniciarScrollMundo();
  irAAncla('salud');
}
/** Inspector › Historia: el linaje (`Herencia y genealogía`) a un clic, desplegado y a la vista. */
function abrirLinaje(llevar = true): void {
  const detalle = el('inhabitant-card').querySelector<HTMLDetailsElement>('details[data-detail="genome"]');
  if (!detalle) return;
  detalle.open = true;
  if (!llevar) return;
  const pestana = detalle.closest<HTMLElement>('[role="tabpanel"]')?.id.replace('inspector-section-', '') as typeof inspectorTab | undefined;
  if (pestana && pestana !== inspectorTab) selectInspectorTab(pestana, false);
  detalle.scrollIntoView({ block: 'start' }); detalle.querySelector('summary')?.focus({ preventScroll: true });
}

/** Capas de Escape abiertas ahora; cada pulsación cierra solo la primera. */
function capasDeEsc(event: KeyboardEvent): CapasEsc {
  return {
    popoverDvr: event.defaultPrevented,
    dialogo: !!document.querySelector('dialog[open]:not(.is-consola)'),
    menuMovil: !!document.querySelector('.game-top.is-menu-open'),
    consolaMaximizada: !!notebook?.isMaximized(),
    capas: !el('layers-popover').hidden,
    seleccion: pickingWhisper ? 'casilla' : !el('inspector-drawer').hidden && !el('task-palette').hidden ? 'tareas' : control === 'direct' ? 'dirigir' : null,
    panel: (notebook?.stack().length ?? 0) > 0,
  };
}
/** Una capa por pulsación, siempre en el mismo orden (`resolverEsc`): DVR · diálogo · menú ≡ · consola maximizada · Capas · selección · ventana de arriba · mapa. */
function manejarEsc(event: KeyboardEvent): void {
  if (event.key !== 'Escape') return;
  switch (resolverEsc(capasDeEsc(event))) {
    case 'dvr': case 'dialogo': return; // su propio manejador (o el modal nativo) ya cierra lo suyo
    case 'menu-movil': setMenuMovil(false); el('hud-menu-toggle').focus(); return;
    case 'consola-a-dock':
      // La Crónica maximizada vuelve a ser modal dentro de este mismo keydown (`onConsolaCambio` → `showModal()`): sin esto, la acción nativa de Esc dispara `cancel` y cierra el diálogo recién abierto.
      event.preventDefault();
      conservarScroll(() => notebook?.setMode('dock')); return;
    case 'capas': toggleLayers(); el('layers-toggle').focus(); return;
    case 'casilla': if (pickingWhisper) { setPickingWhisper(false); return; } return;
    case 'tareas': toggleTasks(false); document.getElementById('task-toggle')?.focus(); return;
    case 'dirigir': control = 'inspect'; renderControls(); (document.getElementById('direct-toggle') && !el('inspector-drawer').hidden ? el('direct-toggle') : el('landscape')).focus(); return;
    case 'panel': notebook?.closeTop(); return;
    case 'mapa': if (document.activeElement === document.body || !document.activeElement) el('landscape').focus({ preventScroll: true }); // sin nada más que cerrar; no le quita el foco al menú móvil ni a un botón
  }
}
/** Atajos de consola (Esc, F, ?) y clics de maximizar, pestañas, mapa y anclas. */
function wireConsola(): void {
  const { signal } = hudChrome!;
  // En document, no en #game: con el foco en <body> (o fuera de #game) Esc también cierra la capa que toque. El menú ≡ es una capa más de la pila (`menu-movil`), no un segundo manejador.
  document.addEventListener('keydown', manejarEsc, { signal });
  document.addEventListener('keydown', event => {
    if (esAtajoDeLetra(event, 'f')) {
      if (document.querySelector('dialog[open]:not(.is-consola):not(#chronicle-dialog)')) return;
      event.preventDefault(); alternarConsola(); return;
    }
    if (event.key === '?' && !event.ctrlKey && !event.metaKey && !event.altKey && !enCampoDeTexto(event.target) && !document.querySelector('dialog[open]')) {
      event.preventDefault(); el<HTMLDialogElement>('atajos-dialog').showModal();
    }
  }, { signal });
  el('game').addEventListener('click', event => {
    const objetivo = event.target as HTMLElement;
    if (objetivo.closest('[data-consola-toggle]')) { alternarConsola(); return; }
    const pestana = objetivo.closest<HTMLElement>('[data-consola-tab]')?.dataset.consolaTab as NotebookPage | undefined;
    if (pestana) { irAConsola(pestana); return; }
    if (objetivo.closest('[data-consola-ver-mapa]')) { verSeleccionEnElMapa(); return; }
    const ancla = objetivo.closest<HTMLElement>('[data-ancla]')?.dataset.ancla;
    if (ancla) { irAAncla(ancla); return; }
    if (objetivo.closest('[data-inspector-ancla="linaje"]')) abrirLinaje(true);
  }, { signal });
}
function setWhisperTile(x: number, y: number, picked: boolean): void {
  whisperTile = { x: Math.floor(x), y: Math.floor(y) }; whisperPicked = picked;
  el('whisper-coordinates').textContent = `${whisperTile.x}, ${whisperTile.y}`;
  el('whisper-place-label').textContent = picked ? 'Lugar: casilla elegida' : 'Lugar: centro de la cámara';
}
/** Sin casilla elegida, el lugar del susurro es el centro de lo que se está mirando. */
function followWhisperTile(): void { const camera = landscape?.camera(); if (camera) setWhisperTile(camera.x, camera.y, false); }
/** Elegir casilla para un susurro no queda armado: Esc, cerrar Susurros, elegir otra cosa o volver a Mapa lo cancelan. */
function setPickingWhisper(active: boolean): void {
  pickingWhisper = active;
  el('whisper-pick').setAttribute('aria-pressed', String(active)); el('pick-hint').hidden = !active;
  syncPickingMode();
}
function syncPickingMode(): void { landscape?.setPickMode(control !== 'direct' && !pickingWhisper ? 'inspect' : 'ground'); }
/** Selecciona un habitante que está en la cámara y abre su ficha. */
function choosePerson(id: string, focus = true): void {
  const person = world?.people.find(p => p.id === id); if (!person) { irAPersona(id); return; }
  personaInspeccionada = id;
  buscando = null;
  inspectorTab = 'now'; toggleTasks(false); activePersonId = person.id; selected = { kind: 'person', id }; control = 'inspect'; following = false; landscape?.follow(null); landscape?.select(selected);
  if (focus) landscape?.focus(person.x, person.y);
  inspectorSignature = ''; renderInspector(); renderPopulation(); renderControls(); drawer('inspector', true); el('inspector-tab-now').focus({ preventScroll: true }); if (!pending) message('');
  void detalleCinta.verSiDisponible();
}
/** Selecciona a alguien que no está en la cámara. Si murió hace poco se abre su despedida; si no,
 * se centra la cámara en la última posición conocida y se pide su ficha, que trae la posición exacta.
 * Cuando entra en cuadro, la ficha completa aparece sola (la selección ya es suya). */
function irAPersona(id: string): void {
  if (!world) return;
  personaInspeccionada = id;
  inspectorTab = 'now'; toggleTasks(false); activePersonId = id; selected = { kind: 'person', id }; control = 'inspect'; following = false; landscape?.follow(null); landscape?.select(selected);
  const muerto = world.demography?.recent.some(entry => entry.id === id);
  buscando = muerto ? null : id;
  const posicionViva = vistaGrabada() ? directorioVisible()?.people.find(p => p.id === id) : undefined;
  const known = vistaGrabada() ? posicionViva : visto(id);
  if (!muerto && known?.x !== undefined && known.y !== undefined) landscape?.focus(known.x, known.y);
  if (!vistaGrabada() && !muerto) connection?.requestPersona(id);
  if (vistaGrabada()) {
    buscando = null;
    if (!muerto && !esHistoria() && !posicionViva) {
      focoTrasDirectorio = selected;
      void refreshDirectory();
    }
  }
  inspectorSignature = ''; renderInspector(); renderPopulation(); renderControls(); drawer('inspector', true); el('inspector-tab-now').focus({ preventScroll: true }); if (!pending) message('');
}
/** Respuesta de una ficha. Si se iba a buscar a esa persona, la cámara va a su posición exacta. */
function llegoPersona(id: string, persona: PersonDetail | null): void {
  if (persona?.x !== undefined && persona.y !== undefined && persona.id === idDeRol('S', world)) landscape?.setHome({ x: persona.x, y: persona.y });
  if (vistaGrabada() || buscando !== id) return;
  buscando = null;
  if (persona?.x !== undefined && persona.y !== undefined) landscape?.focus(persona.x, persona.y);
}
/** Selecciona un animal visible y abre su ficha. */
function chooseAnimal(id: string, focus = true): void {
  const animal = world?.animals?.find(a => a.id === id); if (!animal) return;
  inspectorTab = 'now'; toggleTasks(false); selected = { kind: 'animal', id }; control = 'inspect'; following = false; landscape?.follow(null); landscape?.select(selected);
  if (focus) landscape?.focus(animal.x, animal.y);
  inspectorSignature = ''; renderInspector(); renderPopulation(); renderControls(); drawer('inspector', true); el('inspector-tab-now').focus({ preventScroll: true });
}
/** Clic en el mapa: susurro, orden de movimiento o selección de habitante, animal o casilla. */
function pick(selection: Selection): void {
  if (pickingWhisper && selection.kind === 'tile') {
    setWhisperTile(selection.x, selection.y, true); setPickingWhisper(false); drawer('whisper', true); return;
  }
  if (pickingWhisper) setPickingWhisper(false); // eligió otra cosa: el susurro ya no espera casilla
  if (control === 'direct' && selection.kind === 'tile') { sendCommand('move', selection); return; }
  selected = selection; landscape?.select(selection);
  if (selection.kind === 'person') { choosePerson(selection.id, false); return; }
  if (selection.kind === 'animal') { chooseAnimal(selection.id, false); return; }
  inspectorSignature = ''; renderInspector(); drawer('inspector', true);
}
function person(): PersonView | undefined { return world?.people.find(p => p.id === activePersonId); }
/** No se puede dirigir: observación, historia, pausa, sin conexión, orden pendiente o sin persona. */
function direccionBloqueada(): boolean {
  return observerOnly || esHistoria() || !world || !!world.paused || status !== 'live' || pending || selected.kind !== 'person' || !person();
}
function focusTile(x: number, y: number): void {
  if (!Number.isFinite(x) || !Number.isFinite(y)) return;
  following = false; control = 'inspect'; landscape?.focusTile(x, y); renderControls();
}
function message(text: string, accepted?: boolean): void { const output = document.getElementById('gesture-result'); if (output) { output.textContent = text; output.hidden = !text; output.dataset.accepted = accepted === undefined ? 'pending' : String(accepted); } }
/** Envía un gesto solo en vivo, sin pausa y sin otra orden pendiente. */
function send(input: Omit<Gesture, 'id'>): boolean { if (esHistoria() || !world || world.paused || status !== 'live' || pending) return false; if (connection?.send({ ...input, id: crypto.randomUUID() })) { landscape?.flushPlayback(); /* La orden se ve sobre el estado más reciente. */ landscape?.setPendingTarget(input); message('Esperando la confirmación del mundo…'); return true; } return false; }
/** Ordena a la persona activa. El destino se marca al instante; el servidor lo aplica en su siguiente paso. */
function sendCommand(order: Order, position?: { x: number; y: number }): void { if (observerOnly) return; const p = person(); if (!p || selected.kind === 'animal') return; const x = position?.x ?? p.x, y = position?.y ?? p.y;
  if (send({ kind: 'command', agentId: p.id, order, x, y }) && order === 'move') landscape?.markDestination({ x, y }, p.id); if (order === 'auto') { control = 'inspect'; renderControls(); } }

/** Engancha los controles del HUD de esta entrada al mundo. */
function wire(): void {
  root.removeEventListener('click', navigateEntity);
  root.addEventListener('click', navigateEntity);
  for (const name of ['population', 'inspector', 'settings', 'whisper', 'stats'] as const) el(`${name}-toggle`).addEventListener('click', () => drawer(name));
  for (const button of root.querySelectorAll<HTMLButtonElement>('[data-close]')) button.addEventListener('click', () => drawer(button.dataset.close as Drawer, false));
  el('selection-back').addEventListener('click', () => drawer('population', true));
  wireTabs(el('inspector-tabs'), 'data-inspector-tab', value => selectInspectorTab(value as typeof inspectorTab));
  document.getElementById('task-toggle')?.addEventListener('click', () => toggleTasks(!!el('task-palette').hidden));
  for (const button of root.querySelectorAll<HTMLButtonElement>('[data-task-group]')) button.addEventListener('click', () => {
    for (const group of root.querySelectorAll<HTMLButtonElement>('[data-task-group]')) group.setAttribute('aria-pressed', String(group === button));
    for (const task of root.querySelectorAll<HTMLButtonElement>('[data-order-group]')) task.hidden = task.dataset.orderGroup !== button.dataset.taskGroup;
  });
  el('population-search').addEventListener('input', () => { populationSignature = ''; renderPopulation(); });
  for (const tab of root.querySelectorAll<HTMLButtonElement>('[data-population]')) tab.addEventListener('click', () => { populationKind = tab.dataset.population as typeof populationKind; el<HTMLInputElement>('population-search').value = ''; populationSignature = ''; renderPopulation(); el('population-search').focus(); });
  el('species-filter').addEventListener('change', () => { populationSignature = ''; renderPopulation(); });
  el('population-list').addEventListener('click', event => {
    const row = (event.target as HTMLElement).closest<HTMLElement>('[data-directory-kind]'); if (!row) return;
    const x = Number(row.dataset.directoryX), y = Number(row.dataset.directoryY), id = row.dataset.directoryId;
    if (!Number.isFinite(x) || !Number.isFinite(y)) return;
    if (row.dataset.directoryKind === 'community' && id) {
      focusedCommunity = id; selectStatsTab('communities'); drawer('stats', true);
    } else if (row.dataset.directoryKind === 'person' && id) choosePerson(id, false);
    else if (row.dataset.directoryKind === 'animal' && id) chooseAnimal(id, false);
    else if (row.dataset.directoryKind === 'herd') {
      const animal = world?.animals?.find(a => a.species === row.dataset.directorySpecies && Math.hypot(a.x - x, a.y - y) < 2);
      if (animal) { chooseAnimal(animal.id); return; }
    }
    const lugar = row.dataset.directoryKind === 'place' || row.dataset.directoryKind === 'herd';
    if (lugar && notebook?.isMaximized()) { saltarAlMapa(x, y); return; }
    focusTile(x, y);
    if (lugar) {
      if (pickingWhisper) setPickingWhisper(false);
      pick({ kind: 'tile', x: Math.floor(x), y: Math.floor(y) });
    }
  });
  el('inhabitant-card').addEventListener('click', event => {
    const agenciaBtn = (event.target as HTMLElement).closest<HTMLButtonElement>('[data-agency]');
    if (agenciaBtn && agencyEnabled && !direccionBloqueada()) {
      if (agenciaBtn.dataset.agency === 'dirigir') { control = 'direct'; renderControls(); message('Dirigiendo: toca un destino en el mapa o usa las tareas.'); }
      else sendCommand('auto');
      return;
    }
    const button = (event.target as HTMLElement).closest<HTMLButtonElement>('[data-parent]'); if (button) choosePerson(button.dataset.parent!);
  });
  for (const tab of root.querySelectorAll<HTMLButtonElement>('[data-stats]')) {
    tab.addEventListener('click', () => selectStatsTab(tab.dataset.stats as typeof statsTab));
    tab.addEventListener('keydown', event => { const names = ['life', 'land', 'communities', 'technology', 'materia', 'performance'] as const; const index = names.indexOf(statsTab); let next = index; if (event.key === 'ArrowRight') next = (index + 1) % names.length; else if (event.key === 'ArrowLeft') next = (index + names.length - 1) % names.length; else if (event.key === 'Home') next = 0; else if (event.key === 'End') next = names.length - 1; else return; event.preventDefault(); selectStatsTab(names[next]!); el(`stats-tab-${statsTab}`).focus(); });
  }
  el('hud-telemetry').addEventListener('click', event => {
    const nav = (event.target as HTMLElement).closest<HTMLButtonElement>('[data-hud-nav]')?.dataset.hudNav as HudNav | undefined;
    if (!nav) return;
    if (nav === 'people' || nav === 'animals') {
      populationKind = nav; el<HTMLInputElement>('population-search').value = '';
      el<HTMLSelectElement>('species-filter').value = ''; populationSignature = '';
      renderPopulation(); drawer('population', true);
    } else {
      focusedCommunity = null; focusedRecipe = null; statsSignature = '';
      selectStatsTab(nav); drawer('stats', true);
    }
  });
  el('letter-button').addEventListener('click', () => el<HTMLDialogElement>('letter-dialog').showModal());
  el('chronicle-button').addEventListener('click', () => {
    // En consola maximizada la Crónica es una pestaña más (el botón la abre o la cierra); fuera de ella, el modal de siempre.
    if (notebook?.isMaximized()) conservarScroll(() => drawer('chronicle', notebook!.top() !== 'chronicle'));
    else { renderJournal(); el<HTMLDialogElement>('chronicle-dialog').showModal(); }
  });
  el('shortcuts-button').addEventListener('click', () => el<HTMLDialogElement>('atajos-dialog').showModal());
  for (const chip of root.querySelectorAll<HTMLButtonElement>('[data-journal-filter]')) chip.addEventListener('click', () => { journalFilter = chip.dataset.journalFilter as typeof journalFilter; renderJournal(); });
  el('enter-landscape').addEventListener('click', () => { el<HTMLDialogElement>('letter-dialog').close(); el('landscape').focus(); });
  for (const dialog of root.querySelectorAll<HTMLDialogElement>('dialog')) dialog.querySelector('.dialog-close')!.addEventListener('click', () => { if (dialog.classList.contains('is-consola')) drawer('chronicle', false); else dialog.close(); });
  el('logout-button').addEventListener('click', async () => { try { const response = await fetch('/api/logout', { method: 'POST', credentials: 'same-origin', signal: AbortSignal.timeout(10_000) }); if (!response.ok) throw new Error(); loginScreen(); } catch { loginScreen('Ocultamos la carta, pero no pudimos revocar la sesión. Vuelve a conectar para cerrar la sesión.'); } });
  el('zoom-in').addEventListener('click', () => landscape?.zoom(1)); el('zoom-out').addEventListener('click', () => landscape?.zoom(-1)); el('map-reset').addEventListener('click', () => { following = false; landscape?.follow(null); const s = world?.people.find(p => p.role === 'S'); if (s) { landscape?.fit(); renderControls(); return; } irAPersona(idDeRol('S', world)); });
  // S e I se encuentran aunque estén fuera de la cámara (la ficha a demanda trae su posición).
  for (const role of ['S', 'I'] as const) el(`focus-${role.toLowerCase()}`).addEventListener('click', () => choosePerson(idDeRol(role, world)));
  el('follow-toggle').addEventListener('click', () => { if (selected.kind === 'tile') return; following = !following; landscape?.follow(following ? selected.id : null, selected.kind); renderControls(); if (mobile()) drawer('inspector', false); });
  document.getElementById('direct-toggle')?.addEventListener('click', () => { if (observerOnly) return; control = control === 'direct' ? 'inspect' : 'direct'; renderControls(); if (control === 'direct' && mobile()) drawer('inspector', false); });
  for (const button of root.querySelectorAll<HTMLButtonElement>('[data-order]')) button.addEventListener('click', () => sendCommand(button.dataset.order as Order));
  el('observe-tool').addEventListener('click', () => { control = 'inspect'; if (pickingWhisper) setPickingWhisper(false); notebook?.close(); el('observe-tool').setAttribute('aria-pressed', 'true'); if (mobile()) el('game').classList.toggle('show-minimap'); sincronizarMapa(); renderControls(); });
  wireHudChrome(); wireConsola();
  el<HTMLFormElement>('tile-form').addEventListener('submit', event => { event.preventDefault(); const x = Number(el<HTMLInputElement>('tile-x').value), y = Number(el<HTMLInputElement>('tile-y').value); if (!Number.isInteger(x) || !Number.isInteger(y)) return; selected = { kind: 'tile', x, y }; focusTile(x, y); landscape?.select(selected); inspectorSignature = ''; renderInspector(); if (!el('layers-popover').hidden) toggleLayers(); drawer('inspector', true); });
  el('landscape').addEventListener('keydown', event => { const keyboard = event as KeyboardEvent; if (control !== 'direct' || keyboard.ctrlKey || keyboard.metaKey || keyboard.altKey || keyboard.repeat) return; const key = keyboard.key.toLowerCase(); const offsets: Record<string, [number, number]> = { w: [0, -1], a: [-1, 0], s: [0, 1], d: [1, 0] }; const offset = offsets[key], p = person(); if (!offset || !p) return; event.preventDefault(); sendCommand('move', { x: p.x + offset[0], y: p.y + offset[1] }); });
  // Un solo destino para la salud del motor y del servidor (Mundo › Rendimiento, a la altura de Salud); la luz Mundo abre Vida.
  el('salud-chip').addEventListener('click', () => abrirRendimiento());
  el('salud-motor').addEventListener('click', () => { abrirRendimiento(); void refreshMotor(); });
  el('salud-mundo').addEventListener('click', () => { selectStatsTab('life'); drawer('stats', true); });
  el('stats-content').addEventListener('click', event => {
    if ((event.target as Element).closest('[data-reintentar-cinta]')) {
      if (sessionFlags.tapeEnabled && !sessionFlags.archiveMode && tapeStartup === 'unavailable') startTape();
      return;
    }
    const nodo = nodoDelGrafo(event); if (!nodo) return;
    // Fuera de la cámara: el directorio sabe dónde está, así que se va allí mientras llega su ficha.
    const lejos = world?.people.some(p => p.id === nodo.id) ? undefined : directorioVisible()?.people.find(p => p.id === nodo.id);
    choosePerson(nodo.id);
    if (lejos) landscape?.focus(lejos.x, lejos.y);
  });
  let pistaRaf = 0;
  el('stats-content').addEventListener('pointermove', event => {
    if (pistaRaf || !(event.target as Element).closest?.('[data-grafo]')) return;
    pistaRaf = requestAnimationFrame(() => {
      pistaRaf = 0;
      const pista = el('stats-content').querySelector<HTMLElement>('[data-grafo-pista]'); if (!pista) return;
      pista.dataset.resumen ??= pista.textContent ?? '';
      const nodo = nodoDelGrafo(event), texto = nodo ? `${nodo.nombre} · toca para abrir su ficha` : pista.dataset.resumen;
      if (pista.textContent !== texto) pista.textContent = texto;
      el('stats-content').querySelector<SVGSVGElement>('[data-grafo] svg')!.style.cursor = nodo ? 'pointer' : '';
    });
  });
  el('game').addEventListener('keydown', event => {
    if (event.key.toLowerCase() !== 'h' || event.ctrlKey || event.metaKey || event.altKey || event.repeat) return;
    const focus = event.target as HTMLElement | null;
    const tag = focus?.tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || focus?.isContentEditable) return;
    event.preventDefault();
    toggleLayers();
  });
  el('sound-toggle').addEventListener('click', async () => {
    // Activado pero retenido por el navegador (aún no suena): este clic es el gesto que lo desbloquea. Va antes de `soundBusy`
    // para que resume() ocurra dentro del gesto aunque haya un arranque en vuelo; nunca silencia algo que no se oye.
    if (soundEnabled && quiereSonido() && soundscape.active && !soundscape.running) { void soundscape.resume().then(alCambiarSonido); return; }
    // Un arranque en curso no admite otra pulsación: dos start() simultáneos abrirían dos AudioContext y solo se guardaría el último.
    if (soundBusy) return;
    if (soundEnabled && quiereSonido()) { silenciarSonido(); return; }
    soundMuted = false; saveSoundMuted(almacen(), false);
    if (graphicsSettings.soundVolume <= 0) fijarVolumenSonoro(0.5);
    await encenderSonido();
  });
}

/** Un enlace del cuaderno mueve la cámara o la selección; no envía un gesto. */
function navigateEntity(event: MouseEvent): void {
  const link = (event.target as HTMLElement).closest<HTMLButtonElement>('[data-person-link], [data-community], [data-recipe], [data-place-x]');
  if (!link || !world) return;
  if (link.dataset.personLink) {
    const dialogo = link.closest<HTMLDialogElement>('dialog[open]');
    if (dialogo && !dialogo.classList.contains('is-consola')) dialogo.close();
    choosePerson(link.dataset.personLink);
  }
  else if (link.dataset.community) {
    focusedCommunity = link.dataset.community; statsSignature = '';
    selectStatsTab('communities'); drawer('stats', true);
    const card = [...el('stats-content').querySelectorAll<HTMLElement>('[data-community-card]')].find(card=>card.dataset.communityCard===link.dataset.community);
    card?.scrollIntoView({ block: 'nearest' }); card?.focus({ preventScroll: true });
  } else if (link.dataset.recipe) {
    focusedRecipe = link.dataset.recipe; statsSignature = '';
    // Abrir un procedimiento es lo que pide sus pasos al servidor; la instantánea nunca los trae.
    pedirReceta(focusedRecipe);
    selectStatsTab('technology'); drawer('stats', true);
    const detail = [...el('stats-content').querySelectorAll<HTMLDetailsElement>('details')].find(detail=>detail.dataset.detail===`recipe-${focusedRecipe}`);
    if (detail) { detail.open = true; detail.scrollIntoView({ block: 'start' }); detail.querySelector('summary')?.focus({ preventScroll: true }); }
  } else if (link.dataset.placeX !== undefined && link.dataset.placeY !== undefined) {
    const x = Number(link.dataset.placeX), y = Number(link.dataset.placeY);
    if (!Number.isFinite(x) || !Number.isFinite(y)) return;
    if (notebook?.isMaximized()) { saltarAlMapa(x, y); return; }
    control = 'inspect'; following = false; landscape?.follow(null); landscape?.focus(x,y);
    pick({ kind: 'tile', x, y }); renderControls(); drawer('inspector', true);
  }
}

/** Ventanas, sondeos y puente de cámara y audio de esta sesión de interfaz. */
function startClientUi(): void {
  // La rejilla del HUD coloca cada ventana; solo pasa a flotar (y se recuerda) cuando se arrastra.
  const pages: NotebookPage[] = ['population', 'whisper', 'inspector', 'settings', 'stats'];
  // Ventanas libres solo en escritorio; en móvil rige la hoja única del cuaderno (sin estilos en línea).
  const syncPanels = (): void => {
    for (const page of pages) {
      const panel = el(`${page}-drawer`);
      if (mobile()) { panels[page]?.destroy(); delete panels[page]; panel.classList.remove('is-floating'); }
      else if (!panels[page]) { panel.classList.add('is-floating'); panels[page] = makeFloatingPanel(panel, { id: page, handleSelector: 'header' }); }
    }
  };
  syncPanels();
  panelQuery = matchMedia('(max-width: 760px)'); panelQuery.addEventListener('change', syncPanels); panelSync = syncPanels;
  notebook = new Notebook(el('game'), panels); consolaPrevia = null; notebook.onModeChange = onConsolaCambio;
  soundscape = new SpatialSoundscape({ volume: graphicsSettings.soundVolume, onStateChange: sound => { if (sound === soundscape) alCambiarSonido(); } });
  el('settings-body').innerHTML = renderGraphicsSettingsHtml(graphicsSettings);
  landscape?.setGraphicsSettings(graphicsSettings); soundscape.setVolume(graphicsSettings.soundVolume);
  minimap = mountMinimap(el<HTMLCanvasElement>('minimap-canvas'), focusTile);
  if (!sessionFlags.archiveMode) {
    uiSession = new AbortController();
    // Ni el mapa, ni la salud, ni el motor compiten con el primer trozo de la cinta: arrancan con el primer fotograma pintado
    // (o a los 6 s, para que un mundo que no pinta siga mostrando su estado).
    sondeosDeFondo = false;
    uiTimers.push(setTimeout(iniciarSondeosDeFondo, 6000));
    uiTimers.push(setInterval(() => {
      if (document.hidden || !sondeosDeFondo) return;
      void refreshMap();
      void refreshSalud();
      if (!motorAbierto()) void refreshMotor();
    }, 3000));
    // Con el panel «Motor» abierto la telemetría se lee cada segundo; cerrado, basta con la luz del indicador.
    uiTimers.push(setInterval(() => {
      // El tamaño de la cinta en disco solo viaja en la meta (la cabeza del socket no lo trae): Rendimiento y el menú `⋯` la comparten.
      // Con la página oculta no se observa nada; al volver a verse, la primera lectura es inmediata.
      sincronizarSondeoCinta();
      if (document.hidden) return;
      if (motorAbierto()) { void refreshMotor(); void leerProyeccionViva(); }
    }, 1000));
    uiTimers.push(setInterval(() => {
      if (document.hidden) return;
      if (!el('population-drawer').hidden || !el('whisper-drawer').hidden || (!el('stats-drawer').hidden && statsTab === 'communities')) void refreshDirectory();
      if (!el('whisper-drawer').hidden || (!el('stats-drawer').hidden && statsTab === 'life') || whispersRelectura) void refreshWhispers();
    }, 2500));
  }
  let previous = '';
  const frame = (): void => {
    uiRaf = requestAnimationFrame(frame); // primero: un fallo de dibujo o de audio no detiene el bucle
    if (document.hidden || !landscape || !world) return;
    try {
      const b = landscape.getViewportBounds(), camera = landscape.camera();
      const viewport = { x: b.minX, y: b.minY, width: b.maxX - b.minX, height: b.maxY - b.minY };
      const key = JSON.stringify(viewport);
      if (key !== previous) {
        previous = key; minimap?.updateViewport(viewport);
        // La ventana pedida al servidor no sigue a la cámara paso a paso; las coordenadas salen de la cámara.
        el('camera-coordinates').textContent = `${Math.floor(camera.x)}, ${Math.floor(camera.y)}`;
        if (!whisperPicked && !el('whisper-drawer').hidden) followWhisperTile(); // lo que se ve en el formulario es lo que se envía
      }
      // Con el mundo en pausa (o la cinta detenida) las camas siguen a la cámara, pero no se repiten golpes sobre un fotograma congelado.
      soundscape.update(world, { ...viewport, zoom: camera.zoom }, performance.now(), { foley: !world.paused && !(dvr?.enabled && !dvr.playing) });
    } catch { /* La cámara visible manda; el minimapa y el sonido son accesorios. */ }
  };
  uiRaf = requestAnimationFrame(frame);
  prepararSonido();
}
/** Rendimiento y el menú `⋯` del DVR comparten el sondeo de la meta de la cinta: se lee al abrir cualquiera de los dos (o al volver a verse la página)
 * y se refresca mientras alguno siga abierto y visible. Se llama cada segundo, al abrir/cerrar `⋯` y al dibujar Rendimiento. */
function sincronizarSondeoCinta(): void {
  const visible = !!dvr?.enabled && document.visibilityState === 'visible';
  const rendimiento = visible && motorAbierto(), menu = visible && menuCintaAbierto;
  const recienAbierto = (rendimiento && !rendimientoObservado) || (menu && !menuObservado);
  rendimientoObservado = rendimiento; menuObservado = menu;
  if (rendimiento || menu) leerMetaCinta(recienAbierto);
}
const META_CINTA_REFRESCO_MS = 15_000;
/** Lee `/api/cinta/meta` por el reproductor: al abrir (`inmediata`) y luego cada `META_CINTA_REFRESCO_MS` mientras siga observada y visible. */
function leerMetaCinta(inmediata = false): void {
  if (!dvr?.enabled || document.visibilityState !== 'visible') return;
  if (!inmediata && Date.now() - metaCintaEn < META_CINTA_REFRESCO_MS) return;
  metaCintaEn = Date.now(); void dvr.pollMeta();
}
/** Los sondeos de fondo (`worldmap`, `salud`, `motor`) ya arrancaron. */
let sondeosDeFondo = false;
function iniciarSondeosDeFondo(): void {
  if (sondeosDeFondo || !uiSession) return;
  sondeosDeFondo = true;
  void refreshMap();
  void refreshSalud();
  void refreshMotor();
}
/** Aborta sondeos, paneles y el bucle de esta sesión de interfaz. */
function stopClientUi(): void {
  uiSession?.abort(); uiSession = null;
  hudChrome?.abort(); hudChrome = null;
  for (const timer of uiTimers.splice(0)) clearInterval(timer);
  cancelAnimationFrame(uiRaf); minimap?.destroy(); minimap = null;
  notebook?.destroy();
  if (panelQuery && panelSync) panelQuery.removeEventListener('change', panelSync);
  panelQuery = null; panelSync = null;
  for (const page of Object.keys(panels) as NotebookPage[]) { panels[page]?.destroy(); delete panels[page]; }
  directory = null; focoTrasDirectorio = null; directoryState = 'loading'; recentWhispers = []; whispersCargados = false; whispersTick = null; whispersFallo = false; whispersRev = 0; whispersIntentoEn = 0; whispersRelectura = false; pickingWhisper = false; whisperTile = { x: 0, y: 0 }; whisperPicked = false;
  consolaPrevia = null;
  directoryBusy = mapBusy = whispersBusy = saludBusy = motorBusy = false; mapFailures = 0; mapRetryAt = 0; minimapLectura = null; notebook = null;
  ultimaSalud = null; motorTelemetria = null; motorRuta = 'pendiente'; saltadosAntes = null; motorFirma = ''; dvrEstado = null; grafo = null;
  proyeccionViva = null; proyeccionBusy = false; proyeccionIntentoEn = 0; if (proyeccionVencimiento) { clearTimeout(proyeccionVencimiento); proyeccionVencimiento = null; } menuCintaAbierto = false; rendimientoObservado = menuObservado = false; firmaCintaVista = '';
}
const uiJson = <T>(url: string, session: AbortController, valid: (data: unknown) => data is T): Promise<T> => fetchJson(url, session.signal, valid);
function rotularMinimapa(): void {
  const mapa = minimapLectura;
  const fuente = esHistoria() ? 'Mapa del mundo actual · ' : '';
  const estado = mapa ? `${number(mapa.discoveredChunks)} regiones descubiertas${esHistoria() ? ` · paso ${number(mapa.tick)}` : ''}` : 'Cargando territorio…';
  const texto = fuente + (mapFailures ? (mapa ? `${estado} · sin actualizar` : 'Sin datos · reintentando') : estado);
  const rotulo = el('minimap-status');
  if (rotulo.textContent !== texto) rotulo.textContent = texto;
}
/** Pide el mapa del mundo y actualiza el minimapa; tras un fallo espera antes de reintentar. */
async function refreshMap(): Promise<void> {
  const session = uiSession; if (!session || mapBusy || document.hidden || Date.now() < mapRetryAt) return; mapBusy = true;
  try { const data = await uiJson('/api/worldmap', session, validMap); if (session !== uiSession) return; mapFailures = 0; minimapLectura = data; minimap?.updateMap(data); rotularMinimapa(); }
  catch { if (session === uiSession) { mapFailures = Math.min(mapFailures + 1, 5); mapRetryAt = Date.now() + 3000 * 2 ** mapFailures; rotularMinimapa(); } }
  finally { if (session === uiSession) mapBusy = false; }
}
/** Lee `/health` y refresca el chip y el panel de salud. */
async function refreshSalud(): Promise<void> {
  const session = uiSession;
  if (!session || saludBusy || document.hidden) return;
  saludBusy = true;
  let salud: SaludVisible | null = null;
  try { salud = await pedirSalud(session.signal); }
  catch { /* Sin una respuesta válida no se conoce el estado actual. */ }
  if (session !== uiSession) return;
  saludBusy = false;
  const chip = el('salud-chip');
  chip.dataset.estado = salud?.estado ?? 'sin-datos';
  const etiqueta = etiquetaSalud(salud);
  if (chip.textContent !== etiqueta) chip.textContent = etiqueta;
  ultimaSalud = salud; pintarPanelSalud(); renderSaludIndicador();
}
/** «Salud del servidor»: `/health` más lo que costó el último guardado, que solo trae el estado del mundo (`performance`). Se reescribe solo si cambió. */
let saludHtml = '';
function pintarPanelSalud(): void {
  const panel = document.getElementById('panel-salud'); if (!panel) return;
  // Paso, hora y coste del guardado salen de `/health`, los tres del mismo guardado; el fotograma de la cinta puede ser de otro paso.
  const html = renderPanelSalud(ultimaSalud);
  // «hace X s» envejece con el reloj: se compara el HTML ya dibujado, no los datos.
  if (html !== saludHtml) { saludHtml = html; panel.innerHTML = html; }
}
/** Reparto de los átomos que ve este navegador, lectura a lectura, para el ciclo del panel «Materia». */
let cicloMateria = cicloVacio();
function anotarMateria(next: WorldView): void {
  const lectura = leerMateria(next.materia);
  if (lectura) anotarCiclo(cicloMateria, lectura);
}
const motorAbierto = (): boolean => !el('stats-drawer').hidden && statsTab === 'performance';
/** Lee la telemetría del motor; sin ruta o sin lectura válida no reutiliza la anterior. */
async function refreshMotor(): Promise<void> {
  const session = uiSession;
  if (!session || motorBusy || motorRuta === 'no' || document.hidden) return;
  motorBusy = true;
  try {
    const leida = await pedirTelemetria(session.signal);
    if (session !== uiSession) return;
    if (leida === 'sin-ruta') { motorRuta = 'no'; motorTelemetria = null; }
    else { motorRuta = 'si'; saltadosAntes = motorTelemetria?.fotogramasSaltados ?? null; motorTelemetria = leida; }
  } catch { if (session === uiSession) motorTelemetria = null; } // sin una lectura válida no se muestra una vieja como actual
  finally { if (session === uiSession) motorBusy = false; }
  if (session === uiSession) renderSaludIndicador();
}
/** Borde vivo con la cinta activa: el fotograma que se ve lleva la `projectionMs` de cuando se grabó; la de ahora se lee de `/api/world` (vista acotada). */
const proyeccionDeLecturaViva = (): boolean => !!dvr?.enabled && !esHistoria() && !sessionFlags.archiveMode;
async function leerProyeccionViva(): Promise<void> {
  const session = uiSession;
  if (!session || proyeccionBusy || !proyeccionDeLecturaViva() || !motorAbierto() || document.visibilityState !== 'visible' || Date.now() - proyeccionIntentoEn < 5000) return;
  proyeccionBusy = true; proyeccionIntentoEn = Date.now();
  try {
    const camara = landscape?.camera();
    const x = Math.floor(camara?.x ?? 0) - 12, y = Math.floor(camara?.y ?? 0) - 8;
    const lectura = await uiJson(`/api/world?${new URLSearchParams({ x: String(x), y: String(y), width: '24', height: '16' })}`, session,
      (data): data is { performance: { projectionMs: number } } => typeof data === 'object' && data !== null && typeof (data as { performance?: { projectionMs?: unknown } }).performance?.projectionMs === 'number');
    if (session !== uiSession || !proyeccionDeLecturaViva() || !motorAbierto()) return; // se salió de Borde vivo o se cerró Rendimiento mientras tanto
    const ms = lectura.performance.projectionMs;
    proyeccionViva = Number.isFinite(ms) && ms > 0 ? { ms, en: Date.now() } : null;
    armarVencimientoProyeccion();
    if (motorAbierto()) {
      renderStats();
      const medida = document.querySelector<HTMLElement>('[data-fuente="api.world.performance.projectionMs"]');
      if (medida && proyeccionViva && medida.querySelector('strong')?.textContent === proyeccionTexto(proyeccionViva.ms))
        medida.dataset.proyeccionMs = String(proyeccionViva.ms);
    }
  } catch {
    // Sin una lectura nueva (503, red, sesión) no se muestra la vieja como actual: se invalida Y se repinta, aunque nada más haya cambiado.
    if (session === uiSession) { const habia = proyeccionViva !== null; proyeccionViva = null; if (habia && motorAbierto()) renderStats(); }
  }
  finally { if (session === uiSession) proyeccionBusy = false; }
}
/** Pide los pasos de una receta; queda «pendiente» SOLO si la petición salió de verdad por un socket abierto. */
function pedirReceta(id: string): void {
  if (esHistoria() || recipeDetails.has(id) || recetasPendientes.has(id)) return;
  if (!connection?.requestRecipe(id)) return;
  recetasPendientes.set(id, Date.now());
  armarVencimientoReceta();
}
function armarVencimientoReceta(): void {
  if (recetaVencimiento || !recetasPendientes.size) return;
  const primera = Math.min(...recetasPendientes.values());
  recetaVencimiento = setTimeout(() => {
    recetaVencimiento = null;
    let vencio = false;
    for (const [id, en] of recetasPendientes) if (Date.now() - en >= RECETA_ESPERA_MS) { recetasPendientes.delete(id); connection?.releaseRecipe(id); vencio = true; }
    armarVencimientoReceta();
    if (vencio) { statsSignature = ''; if (statsTab === 'technology' && !el('stats-drawer').hidden) renderStats(); }
  }, Math.max(50, RECETA_ESPERA_MS - (Date.now() - primera)));
}
/** El socket se cayó: ninguna consulta en vuelo tendrá respuesta; «Pedir los pasos» vuelve a estar disponible. */
function soltarRecetasPendientes(): void {
  if (!recetasPendientes.size) return;
  recetasPendientes.clear();
  if (recetaVencimiento) { clearTimeout(recetaVencimiento); recetaVencimiento = null; }
  statsSignature = ''; if (statsTab === 'technology' && !el('stats-drawer').hidden) renderStats();
}
/** El socket volvió: la receta enfocada que se quedó sin sus pasos se vuelve a consultar. */
function retomarRecetaEnfocada(): void {
  if (focusedRecipe === null || recipeDetails.has(focusedRecipe)) return;
  pedirReceta(focusedRecipe);
  statsSignature = ''; if (statsTab === 'technology' && !el('stats-drawer').hidden) renderStats();
}
function armarVencimientoProyeccion(): void {
  if (proyeccionVencimiento) { clearTimeout(proyeccionVencimiento); proyeccionVencimiento = null; }
  const viva = proyeccionViva; if (!viva) return;
  const sesion = uiSession;
  proyeccionVencimiento = setTimeout(() => {
    proyeccionVencimiento = null;
    if (sesion === uiSession && proyeccionViva === viva && motorAbierto()) renderStats(); // `proyeccionVigente()` ya la da por vencida
  }, PROYECCION_VIGENCIA_MS - (Date.now() - viva.en) + 20);
}
/** Vista del motor para las luces: telemetría, salud, ritmo y retraso de la cinta si la hay. */
function vistaMotorActual() {
  const retraso = dvrEstado?.enabled ? Math.max(0, dvrEstado.maxTick - dvrEstado.playTick) : null;
  return vistaMotor(motorTelemetria, ultimaSalud, world?.performance, retraso);
}
function pintarLuz(id: string, luz: LuzSalud): void {
  const boton = el(id), valor = boton.querySelector<HTMLElement>('[data-luz-valor]')!;
  if (boton.dataset.estado !== luz.estado) boton.dataset.estado = luz.estado;
  if (valor.textContent !== luz.valor) valor.textContent = luz.valor;
  if (boton.title !== luz.motivo) { boton.title = luz.motivo; boton.setAttribute('aria-label', `${boton.dataset.luz}: ${luz.valor}. ${luz.motivo}`); }
}
/** Indicador de salud siempre visible: luces del mundo y del motor. Solo toca el DOM si cambió lo que dicen; con el
 * panel «Motor» abierto, una lectura nueva que cambie lo que se ve lo rehace. */
function renderSaludIndicador(): void {
  if (!document.getElementById('salud-mundo')) return;
  const motor = vistaMotorActual(), luz = luzMotor(motor, saltadosAntes);
  pintarLuz('salud-mundo', luzMundo(world)); pintarLuz('salud-motor', luz);
  const firma = firmaMotor(motor, luz);
  if (firma !== motorFirma) { motorFirma = firma; motorVersion++; if (motorAbierto()) renderStats(); }
}
/** Lee el directorio global en vivo y, si había un salto pendiente, centra esa persona. */
async function refreshDirectory(): Promise<void> {
  const session = uiSession; if (!session || directoryBusy || document.hidden || esHistoria()) return; directoryBusy = true;
  try {
    const data = await uiJson('/api/directory', session, validDirectory);
    if (session !== uiSession) return;
    directory = data;
    directoryState = 'ready';
    const foco = focoTrasDirectorio;
    focoTrasDirectorio = null;
    if (!esHistoria() && foco === selected && foco.kind === 'person' && !world?.people.some(p => p.id === foco.id)) {
      const persona = data.people.find(p => p.id === foco.id);
      if (persona) { landscape?.focus(persona.x, persona.y); renderInspector(); }
    }
  }
  catch { if (session === uiSession) directoryState = 'failed'; } // se conserva el último directorio válido: su paso dice cuán viejo es
  finally {
    if (session === uiSession) {
      directoryBusy = false;
      if (!el('population-drawer').hidden) renderPopulation();
      if (!el('whisper-drawer').hidden) renderWhisperPeople();
      if (!el('stats-drawer').hidden) renderStats();
    }
  }
}
/** `trasEnvio`: la llama el `201` del formulario. Solo esa llamada deja una relectura pendiente (un pulso ordinario no): si hay una lectura en vuelo
 * (puede ser anterior al envío) se repite al terminar, y si la pestaña está oculta o en Historia la intención se conserva hasta que una lectura
 * pueda arrancar (pulso de 2,5 s con Susurros o Vida abiertos, o al volver a verse la pestaña). */
async function refreshWhispers(trasEnvio = false): Promise<void> {
  const session = uiSession; if (!session) return;
  if (trasEnvio) whispersRelectura = true;
  if (document.hidden || esHistoria() || whispersBusy) return;
  whispersBusy = true; whispersRelectura = false;
  whispersIntentoEn = Date.now();
  try { const data = await uiJson('/api/whispers', session, validWhispers); if (session !== uiSession) return; recentWhispers = data.whispers; whispersTick = Number.isFinite(data.tick) ? data.tick : null; whispersFallo = false; whispersCargados = true; whispersRev++; }
  catch { if (session === uiSession) { whispersFallo = true; whispersRev++; } /* la última lectura válida (si la hay) se conserva entera, con su marca */ }
  finally { if (session === uiSession) { whispersBusy = false; renderWhispers(); if (!el('stats-drawer').hidden && statsTab === 'life') renderStats(); if (whispersRelectura) void refreshWhispers(); } }
}
function renderWhisperPeople(): void {
  const select = el<HTMLSelectElement>('whisper-person'), previous = select.value || activePersonId;
  const all = directorioVisible()?.people ?? world?.people ?? [];
  // Un mundo grande no cabe en un desplegable: S, I y la persona elegida primero, luego por nombre hasta el tope.
  const rank = (p: { id: string; role: string }): number => p.id === previous ? 0 : p.role === 'S' ? 1 : p.role === 'I' ? 2 : 3;
  const people = all.length > DIRECTORY_ROWS ? [...all].sort((a, b) => rank(a) - rank(b) || a.name.localeCompare(b.name, 'es')).slice(0, DIRECTORY_ROWS) : all;
  const html = people.map(p => `<option value="${esc(p.id)}">${esc(p.name)}${p.role === 'S' || p.role === 'I' ? ` (${esc(p.role)})` : ''} · ${esc(p.x)}, ${esc(p.y)}</option>`).join('')
    + (all.length > people.length ? `<option disabled>… y ${esc(number(all.length - people.length))} más (solo se listan 300): usa «A quien pase por el lugar»</option>` : '');
  if (select.innerHTML !== html) { select.innerHTML = html; if (people.some(p => p.id === previous)) select.value = previous; }
}
/** El registro de mensajes divinos que se muestra. En Historia, el del fotograma. En Borde vivo, el conjunto COMPLETO de la última lectura válida de
 * `/api/whispers`: nunca una unión por id con otra muestra (ni con el registro de un fotograma de la cinta), que conservaba estados viejos o
 * mensajes ya salidos de la ventana. Hasta que esa primera lectura llega no hay registro: se dice «cargando» o, si falló, el fallo. */
function susurrosVisibles(): readonly DivineWhisper[] | null {
  if (esHistoria()) return world?.whispers ?? null;
  return whispersCargados ? recentWhispers : null;
}
/** Mundo › Vida: el mismo registro que ve el cuaderno de susurros; `/api/world` no lo proyecta, así que antes de que llegue se dice «cargando» (o que falló y se reintenta). */
function extrasMundo(): ExtrasMundo {
  const whispers = susurrosVisibles();
  if (!whispers) return { whispers: null, whispersAusencia: esHistoria() ? 'fotograma' : whispersFallo ? 'fallo' : 'cargando' };
  const vivo = !esHistoria() && whispersCargados;
  return { whispers: [...whispers], ...(vivo && whispersTick !== null && { whispersTick }), ...(vivo && whispersFallo && { whispersObsoletos: true }) };
}
function renderWhispers(): void {
  const whispers = susurrosVisibles() ?? [];
  el('whisper-form').hidden = esHistoria();
  const labels = { latent: 'Latente', heard: 'Escuchado', fulfilled: 'Cumplido', faded: 'Desvanecido' };
  const intents: Record<DivineWhisperIntent, string> = { travel: 'Viajar', explore: 'Explorar', gather: 'Recolectar', build: 'Construir', craft: 'Crear', tend: 'Cuidar fauna' };
  el('whisper-list').innerHTML = [...whispers].sort((a, b) => b.createdTick - a.createdTick).map(w => `<article class="whisper-card"><span class="whisper-state">${esc(labels[w.status] ?? w.status)}</span><strong>${esc(w.personName ?? w.personId ?? 'Quien pase por el lugar')}</strong><p>${esc(w.note)}</p><button type="button" data-whisper-x="${esc(w.x)}" data-whisper-y="${esc(w.y)}">${esc(w.x)}, ${esc(w.y)} · ${esc(intents[w.intent] ?? w.intent)}</button></article>`).join('') || '<p class="drawer-note">Aún no hay susurros recibidos.</p>';
}
/** Chips de las cinco sustancias con más masa entre los lotes de la vista. */
function leyendaSustancias(vista: WorldView | null): string {
  const masas = new Map<number, number>();
  for (const lote of vista?.lotes ?? []) {
    if (lote.masa > 0 && Number.isFinite(lote.masa)) masas.set(lote.principal, (masas.get(lote.principal) ?? 0) + lote.masa);
  }
  if (!masas.size) return '';
  const top = [...masas].sort(([a, ma], [b, mb]) => mb - ma || a - b).slice(0, 5);
  const chips = top.map(([id, masa]) => {
    const ficha = vista?.sustancias?.find(s => s.id === id);
    const color = ficha ? aPaleta(rgbDeEntero(ficha.prop.color)) : [136, 128, 120];
    return `<span class="sustancia-chip"><i style="background:rgb(${color.join(',')})" aria-hidden="true"></i>${esc(ficha ? formulaDe(ficha.atomos) : `sustancia nº ${id}`)} · ${resourceQuantity(masa)} kg</span>`;
  }).join('');
  return `<div class="sustancias-leyenda" data-sustancias-leyenda aria-label="Masa de lotes visibles por sustancia principal"><small>Lotes en vista · masa por sustancia principal</small>${chips}</div>`;
}
/** Redibuja el menú de capas y la leyenda de calor y de lotes. */
function renderLayers(chipsSustancias = leyendaSustancias(world)): void {
  const options = el('layers-options'), focused = (document.activeElement as HTMLElement | null)?.dataset?.layer;
  const disponibles = capasV23Disponibles(world);
  const catalogo = capasDelMapa(disponibles);
  const visibles = new Set(catalogo.filter(layer => activeLayers.has(layer.id)).map(layer => layer.id));
  landscape?.setActiveLayers(visibles);
  options.innerHTML = renderLayersPopoverHtml(visibles, disponibles);
  if (focused) options.querySelector<HTMLElement>(`[data-layer="${focused}"]`)?.focus({ preventScroll: true });
  const summary = el('layers-summary'); summary.hidden = !visibles.size; summary.textContent = activeLayersSummary(visibles);
  const legend = el('heat-legend');
  legend.hidden = !visibles.size && !chipsSustancias;
  // La leyenda se pliega; abierta mientras haya capas activas, plegada si solo resume los lotes en vista.
  const abierta = leyendaAbierta ?? visibles.size > 0;
  legend.classList.toggle('is-collapsed', !abierta);
  const titulo = visibles.size ? `Capas · ${visibles.size}` : 'Lotes en vista';
  const conFoco = document.activeElement instanceof HTMLElement && legend.contains(document.activeElement) && document.activeElement.matches('[data-action="toggle-legend"]');
  legend.innerHTML = `<button type="button" class="legend-toggle" data-action="toggle-legend" aria-expanded="${abierta}">${esc(titulo)}</button><div class="legend-body">`
    + catalogo.filter(layer => visibles.has(layer.id)).map(layer => `<p class="layer-legend-row"><i class="layer-swatch" style="background:${layer.color}"></i><span><strong>${esc(layer.label)}</strong> · ${esc(layer.description)}</span><button type="button" data-remove-layer="${layer.id}" aria-label="Quitar ${esc(layer.label)}">×</button></p>`).join('') + (visibles.size ? '<button type="button" data-action="clear-layers">Limpiar</button>' : '') + chipsSustancias + '</div>';
  if (conFoco) legend.querySelector<HTMLElement>('[data-action="toggle-legend"]')?.focus({ preventScroll: true });
}
/** En móvil «Mapa» despliega el minimapa: su `aria-expanded` lo dice; en escritorio el minimapa siempre está a la vista. */
function sincronizarMapa(): void {
  const boton = el('observe-tool');
  if (mobile()) boton.setAttribute('aria-expanded', String(el('game').classList.contains('show-minimap')));
  else boton.removeAttribute('aria-expanded');
}
/** `null` mientras la persona no haya plegado o desplegado la leyenda a mano. */
let leyendaAbierta: boolean | null = null;
/** Escuchas del HUD fuera del shell (documento, `matchMedia`): viven lo que la sesión y se retiran en `stopClientUi`. */
let hudChrome: AbortController | null = null;
/** Abre o cierra el menú ≡ de la barra (móvil) y mantiene `aria-expanded` de su botón. */
function setMenuMovil(open: boolean): void {
  document.querySelector<HTMLElement>('.game-top')?.classList.toggle('is-menu-open', open);
  el('hud-menu-toggle').setAttribute('aria-expanded', String(open));
}
/** Menú ≡ de la barra (móvil) y `aria-expanded` de Mapa. Nada de esto cambia qué se mide. */
function wireHudChrome(): void {
  hudChrome?.abort(); hudChrome = new AbortController();
  const { signal } = hudChrome;
  const top = document.querySelector<HTMLElement>('.game-top'), toggle = el('hud-menu-toggle');
  toggle.addEventListener('click', () => setMenuMovil(!top?.classList.contains('is-menu-open')));
  el('game-actions').addEventListener('click', event => { if ((event.target as HTMLElement).closest('button')) setMenuMovil(false); });
  // Esc del menú ≡: lo resuelve `manejarEsc` (una sola pila, una capa por pulsación).
  el('landscape').addEventListener('pointerdown', () => setMenuMovil(false));
  sincronizarMapa(); matchMedia('(max-width: 760px)').addEventListener('change', sincronizarMapa, { signal });
}
function toggleLayers(): void {
  const panel = el('layers-popover'); panel.hidden = !panel.hidden;
  if (!panel.hidden && mobile()) notebook?.close();
  el('layers-toggle').setAttribute('aria-expanded', String(!panel.hidden));
}
/** Engancha capas, ajustes gráficos, minimapa y el formulario de susurros. */
function wireClientUi(): void {
  renderLayers();
  el('layers-toggle').addEventListener('click', toggleLayers);
  const layerClick = (event: Event): void => {
    const plegar = (event.target as HTMLElement).closest<HTMLElement>('[data-action="toggle-legend"]');
    if (plegar) { leyendaAbierta = plegar.getAttribute('aria-expanded') !== 'true'; renderLayers(); return; }
    const button = (event.target as HTMLElement).closest<HTMLElement>('[data-action="clear-layers"], [data-remove-layer]'); if (!button) return;
    activeLayers = isMapLayerId(button.dataset.removeLayer) ? toggleLayer(activeLayers, button.dataset.removeLayer) : clearLayers(); renderLayers();
  };
  el('layers-options').addEventListener('change', event => { const id = (event.target as HTMLElement).dataset.layer; if (isMapLayerId(id)) { activeLayers = toggleLayer(activeLayers, id); leyendaAbierta = null; renderLayers(); } });
  el('layers-options').addEventListener('click', layerClick); el('heat-legend').addEventListener('click', layerClick);
  const applyGraphics = (): void => {
    graphicsSettings = sanitizeGraphicsSettings(graphicsSettings);
    try { saveGraphicsSettings(localStorage, graphicsSettings); } catch { /* Navegación privada: no se puede guardar. */ }
    graphicsChosen = true;
    // Ligero ⇄ Ultra/Equilibrado cambia el modo de dibujo (GPU, dpr, fps y cadencia del mundo), que se decide al entrar: se reentra.
    if (modoDeAjustes(graphicsSettings) !== modoActual) { enterWorld(sessionFlags); return; }
    landscape?.setGraphicsSettings(graphicsSettings); soundscape.setVolume(graphicsSettings.soundVolume);
    el('setting-min-zoom-out').textContent = minZoomLabel(graphicsSettings.minZoom);
    el('setting-sound-volume-out').textContent = `${Math.round(graphicsSettings.soundVolume * 100)} %`;
  };
  el('settings-body').addEventListener('click', event => { const preset = (event.target as HTMLElement).closest<HTMLElement>('[data-preset]')?.dataset.preset; if (!GRAPHICS_PRESETS.includes(preset as GraphicsPreset)) return; graphicsSettings = applyPreset(preset as GraphicsPreset, graphicsSettings); el('settings-body').innerHTML = renderGraphicsSettingsHtml(graphicsSettings); applyGraphics(); });
  const settingChanged = (event: Event): void => {
    const input = event.target as HTMLInputElement, key = input.dataset.setting;
    if (key === 'minZoom') graphicsSettings.minZoom = Number(input.value);
    else if (key === 'maxDpr') graphicsSettings.maxDpr = ([1, 1.5, 2] as const)[Number(input.value)] ?? 1.5;
    else if (key === 'soundVolume') graphicsSettings.soundVolume = Number(input.value);
    else if (key === 'shadows' || key === 'atmosphere' || key === 'vegetationSway' || key === 'waterRipples' || key === 'cutaways' || key === 'chemicalGlint') graphicsSettings[key] = input.checked;
    else return;
    applyGraphics();
    if (key === 'soundVolume') ajustarSonidoAlVolumen();
  };
  el('settings-body').addEventListener('input', settingChanged);
  el('minimap-expand').addEventListener('click', () => { const expanded = el('world-minimap').classList.toggle('is-expanded'); el('minimap-expand').setAttribute('aria-expanded', String(expanded)); el('minimap-expand').textContent = expanded ? 'Reducir mapa' : 'Ampliar mapa'; const bounds = landscape?.getViewportBounds(); if (bounds) minimap?.updateViewport({ x: bounds.minX, y: bounds.minY, width: bounds.maxX - bounds.minX, height: bounds.maxY - bounds.minY }); });
  el('tame-filter').addEventListener('change', renderPopulation);
  el('whisper-mode').addEventListener('change', () => { el('whisper-person-label').hidden = el<HTMLSelectElement>('whisper-mode').value === 'place'; });
  el('whisper-pick').addEventListener('click', () => { const next = !pickingWhisper; control = 'inspect'; if (next && mobile()) drawer('whisper', false); setPickingWhisper(next); });
  el('whisper-list').addEventListener('click', event => { const button = (event.target as HTMLElement).closest<HTMLElement>('[data-whisper-x]'); if (button) focusTile(Number(button.dataset.whisperX), Number(button.dataset.whisperY)); });
  el('whisper-form').addEventListener('submit', async event => {
    event.preventDefault(); const session = uiSession; if (!session || esHistoria()) return;
    const isPerson = el<HTMLSelectElement>('whisper-mode').value === 'person';
    const id = el<HTMLSelectElement>('whisper-person').value;
    const recipient = (directory?.people ?? world?.people ?? []).find(p => p.id === id);
    if (isPerson && !recipient) { el('whisper-status').textContent = 'Elige un habitante recibido.'; return; }
    // El lugar es el destino del susurro; la persona solo decide quién lo puede escuchar.
    const request: DivineWhisperRequest = { personId: isPerson ? id : null, x: whisperTile.x, y: whisperTile.y, intent: el<HTMLSelectElement>('whisper-intent').value as DivineWhisperIntent, note: el<HTMLInputElement>('whisper-note').value.slice(0, 120) };
    const button = el<HTMLButtonElement>('whisper-submit'); button.disabled = true; el('whisper-status').textContent = 'Enviando susurro…';
    try {
      const response = await fetch('/api/whisper', { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(request), signal: AbortSignal.any([session.signal, AbortSignal.timeout(10000)]) });
      if (session !== uiSession) return;
      if (response.status !== 201) throw new Error(response.status === 401 || response.status === 403 ? 'La sesión no permite enviar el susurro.' : 'El mundo no aceptó el susurro.');
      const result: unknown = await response.json();
      if (session !== uiSession) return;
      if (!validWhisperResult(result)) { el('whisper-status').textContent = 'El mundo recibió el susurro, pero su confirmación llegó ilegible; míralo en la lista.'; void refreshWhispers(true); return; }
      // El conjunto de la última lectura GET y su paso (`whispersTick`) no se tocan: inyectar aquí el susurro del POST lo mostraría bajo una marca «leído en el paso X» que no lo incluye.
      // Se pide una lectura completa y array + paso se reemplazan juntos cuando llegue.
      void refreshWhispers(true);
      el('whisper-status').textContent = 'Susurro recibido por el mundo; escucharlo y actuar dependen de cada vida.';
    } catch (error) { if (session === uiSession) el('whisper-status').textContent = error instanceof Error && error.message.startsWith('El mundo') ? error.message : 'No se pudo confirmar el envío. Revisa los susurros antes de reintentar.'; }
    finally { if (session === uiSession) button.disabled = false; }
  });
}


/** `epoca`: la del fotograma de la cinta (`DvrFrameInfo.epoca`); el mundo en vivo sella con 0. */
function receiveWorld(next: WorldView, tilesToIngest: readonly Tile[] = next.tiles, changedTiles?: readonly Tile[], corte = false, epoca = 0): void {
  if (!world || corte || next.tick < world.tick) cicloMateria = cicloVacio();
  if (corte || next.tick !== world?.tick || next.materia !== world.materia) anotarMateria(next);
  // Un procedimiento puede reformularse mientras el mundo avanza. La caché describe un
  // paso concreto: al cambiar `tick` deja de ser válida y se vuelve a preguntar bajo demanda.
  // La ficha a demanda no se borra en cada paso (ver PERSONA_REFRESCO); las definiciones de receta
  // son inmutables por id y nunca se invalidan por tick.
  recordarVistos(next);
  if (!corte || !world) tileCache.ingest(tilesToIngest, next.tick, epoca);
  const sNow = next.people.find(p => p.role === 'S'); if (sNow) landscape?.setHome({ x: sNow.x, y: sNow.y });
  const first = world === null;
  world = next;
  landscape?.update(next, changedTiles, corte);
  if (first) requestAnimationFrame(iniciarSondeosDeFondo); // tras pintar el primer fotograma
  el('map-loading').hidden = true;
  el('world-day').textContent = `Día ${next.day}`;
  el('world-phase').textContent = `${phases[next.phase]}${next.weather === 'rain' ? ' · lluvia' : ''}`;
  const territorio = rotuloTerritorio(next); el('world-extent').textContent = territorio.texto; el('world-extent').title = territorio.ayuda;
  renderTelemetryHud(next); renderSaludIndicador();
  const leyenda = leyendaSustancias(next);
  const firmaCapas = [...capasV23Disponibles(next)].join() + '|' + leyenda;
  if (firmaCapas !== capasV23Firma) { capasV23Firma = firmaCapas; renderLayers(leyenda); }
  acumularCronica(next.events);
  if (first) {
    if (!sessionFlags.archiveMode) {
      try { hitosGuardados = readHitos(localStorage, next); } catch { hitosGuardados = []; }
    }
    const p = next.people.find(p => p.role === 'S') ?? next.people[0];
    if (p) activePersonId = p.id;
    const escena = dvr?.escenaInicial;
    if (escena) {
      selected = { kind: 'tile', x: escena.x, y: escena.y };
      landscape?.select(selected);
      focusTile(escena.x, escena.y);
    } else if (p) {
      selected = { kind: 'person', id: p.id };
      personaInspeccionada = p.id;
      landscape?.select(selected, false);
    }
    if (!mobile()) drawer('inspector', true);
  }
  if (!dvr) registrarVisitaPresente(next);
  if (!el('whisper-drawer').hidden) { renderWhisperPeople(); renderWhispers(); }
  if (!el('population-drawer').hidden) renderPopulation();
  renderInspector(); renderStatus(); if (el<HTMLDialogElement>('chronicle-dialog').open) renderJournal();
}
/** En observación pura toda ayuda de la lista se completa con la nota única (sin «dar una orden»). */
function observerNote(text: string): string { return observerOnly ? `${OBSERVER_NOTE} ${text}` : text; }
const causaNivel = (detalleRecibido = false): 'nivel-resumido' | 'no-grabado' => (dvr?.nivel ?? 0) > 0 && !detalleRecibido ? 'nivel-resumido' : 'no-grabado';
function renderTelemetryHud(current: WorldView): void {
  for (const kpi of telemetryKpis(current, !!(sessionFlags.tapeEnabled || sessionFlags.archiveMode), dvr?.nivel ?? null)) {
    const button = el('hud-telemetry').querySelector<HTMLButtonElement>(`[data-hud-nav="${kpi.nav}"]`)!;
    const value = button.querySelector<HTMLElement>('[data-hud-value]')!;
    if (value.textContent !== kpi.value) value.textContent = kpi.value;
    const extra = button.querySelector<HTMLElement>('[data-hud-extra]');
    if (extra && extra.textContent !== (kpi.summary ?? '')) extra.textContent = kpi.summary ?? '';
    button.title = kpi.detail;
    button.setAttribute('aria-label', `${kpi.label}: ${kpi.value}. ${kpi.summary ?? ''} ${kpi.detail}`);
  }
  el('viewport-census').textContent = viewportCensusText(current, dvr?.nivel ?? null);
}
/** Lista de Vidas: directorio global si lo hay; si no, la instantánea de la cámara. */
function renderPopulation(): void {
  if (!world) return;
  const directorio = directorioVisible();
  const query = el<HTMLInputElement>('population-search').value.trim().toLocaleLowerCase('es');
  const fauna = populationKind === 'animals', tameOnly = el<HTMLInputElement>('tame-filter').checked;
  const labels = { people: 'Habitantes', animals: 'Fauna', communities: 'Comunidades', structures: 'Obras' };
  el('population-heading').textContent = labels[populationKind];
  el('population-search-label').textContent = `Buscar en ${labels[populationKind]}`;
  el<HTMLInputElement>('population-search').placeholder = 'Nombre, oficio, comunidad, especie o x,y';
  el('species-filter-label').hidden = !fauna; el('species-legend').hidden = !fauna; el('tame-filter-label').hidden = !fauna;
  for (const tab of root.querySelectorAll<HTMLButtonElement>('[data-population]')) tab.setAttribute('aria-pressed', String(tab.dataset.population === populationKind));
  type Row = { id?: string; kind: 'person' | 'animal' | 'place' | 'herd' | 'community'; name: string; detail: string; x: number; y: number; role?: string; species?: string; tame?: boolean };
  let rows: Row[] = [];
  if (populationKind === 'people') {
    rows = (directorio?.people ?? world.people).map<Row>(p => {
      const specialty = 'craftFocus' in p ? p.craftFocus : 'specialty' in p ? p.specialty : '';
      const community = (directorio?.communities ?? world!.communities ?? []).find(c => c.id === p.communityId)?.name ?? p.communityId ?? '';
      return { id: p.id, kind: 'person', name: p.name, role: p.role, x: p.x, y: p.y, detail: `${specialty ?? ''} · ${community} · ${p.role === 'S' || p.role === 'I' ? p.role : 'Vecino'} · ${actions[p.action as PersonView['action']] ?? p.action}` };
    }).sort((a, b) => (a.role === 'S' ? 0 : a.role === 'I' ? 1 : 2) - (b.role === 'S' ? 0 : b.role === 'I' ? 1 : 2) || a.name.localeCompare(b.name, 'es'));
  } else if (fauna) {
    if (directorio) rows = directorio.herds.map(h => ({ kind: 'herd', name: speciesPlural[h.species as AnimalView['species']] ?? h.species, species: h.species, x: h.x, y: h.y, tame: h.tameCount > 0 || h.avgHabituation >= .45, detail: `${h.count} individuos · ${h.tameCount} mansos · habituación ${percentage(h.avgHabituation)}` }));
    else rows = (world.animals ?? []).map(a => ({ id: a.id, kind: 'animal', name: speciesNames[a.species], species: a.species, x: a.x, y: a.y, tame: (a.habituation ?? 0) >= .45, detail: `${a.id} · ${animalActions[a.action]} · G${a.generation}` }));
    const species = el<HTMLSelectElement>('species-filter').value;
    rows = rows.filter(row => (!species || row.species === species) && (!tameOnly || row.tame));
  } else if (populationKind === 'communities') rows = (directorio?.communities ?? world.communities ?? []).map(c => ({ kind: 'community', id: c.id, name: c.name, x: c.x, y: c.y, detail: `${c.memberCount ?? ('members' in c ? c.members.length : 0)} habitantes · comunidad` }));
  else {
    const recibidas = new Map((world.structures ?? []).map(s => [s.id, s]));
    rows = (directorio?.structures ?? world.structures ?? []).map(s => {
      const observada = recibidas.get(s.id);
      const celdas = typeof s.cells === 'number' ? s.cells : s.cells?.length ?? 1;
      return { kind: 'place', name: observada ? structureName(observada) : s.name, x: s.x, y: s.y,
        detail: `${celdas} ${celdas === 1 ? 'casilla' : 'casillas'} · ${s.name}` };
    });
  }
  const matches = rows.filter(row => `${row.name} ${row.detail} ${row.species ?? ''} ${row.x},${row.y} ${row.x}, ${row.y}`.toLocaleLowerCase('es').includes(query));
  const totals = populationKind === 'people' ? directorio?.totalPeople : fauna ? directorio?.totalAnimals : populationKind === 'structures' ? directorio?.totalStructures : directorio?.communities.length;
  const shown = matches.slice(0, DIRECTORY_ROWS);
  const found = `${number(matches.length)} coincidencias${matches.length > shown.length ? ` · se muestran ${number(shown.length)}` : ''}`;
  // Sin directorio global, el recuento honesto de siempre: lo recibido por la cámara frente al censo del mundo.
  el('population-count').textContent = !directorio && populationKind === 'people' ? `${rotuloRecuento(world)}${query ? ` · ${found}` : ''}` : `${number(totals ?? rows.length)}${directorio ? ' en el mundo' : ' recibidos'} · ${found}`;
  el('population-note').textContent = esHistoria() ? `Datos grabados en la cámara · paso ${number(world.tick)}.` : observerNote(directorio ? `Directorio global en vivo · paso ${directorio.tick}${directoryState === 'failed' ? ' (no se pudo actualizar; se reintenta solo)' : ''}.${fauna ? ' La fauna está agrupada en rebaños; toca uno para inspeccionar el lugar y sus individuos recibidos.' : ''}` : directoryState === 'loading' ? 'Cargando el directorio global… mientras tanto se muestra lo recibido por la cámara.' : 'Directorio global no disponible. Se muestra solo la instantánea recibida por la cámara; se reintenta solo.');
  const html = shown.map(row => `<button type="button" class="population-person${row.kind === 'animal' ? ' animal-row' : ''}"${row.kind === 'person' && row.id ? ` data-person="${esc(row.id)}" aria-pressed="${row.id === activePersonId && selected.kind === 'person'}"` : row.kind === 'animal' && row.id ? ` data-animal="${esc(row.id)}" aria-pressed="${selected.kind === 'animal' && selected.id === row.id}"` : ''} data-directory-kind="${row.kind}" data-directory-species="${esc(row.species ?? '')}" data-directory-id="${esc(row.id ?? '')}" data-directory-x="${esc(row.x)}" data-directory-y="${esc(row.y)}"><span><strong>${esc(row.name)}${row.tame ? ' <b class="tame-badge">Habituado / manso</b>' : ''}</strong><small>${esc(row.detail)}</small><small>${esc(row.x)}, ${esc(row.y)}</small></span>${icon.arrow}</button>`).join('') + (matches.length > shown.length ? '<p class="drawer-note">Hay más resultados: escribe un nombre, oficio, comunidad o coordenadas para afinar la búsqueda.</p>' : '') || '<p class="drawer-note">No hay coincidencias en la información recibida.</p>';
  if (populationSignature !== html) { populationSignature = html; el('population-list').innerHTML = html; }
}
function replacePersonCard(html: string): void {
  const card = el('inhabitant-card');
  const restore = retainViewState(card);
  card.innerHTML = html;
  selectInspectorTab(inspectorTab, false);
  syncSelectionLabel();
  restore();
  refrescarDetalleCinta();
}
/** Obras cuya huella cubre la casilla: celdas, piezas o el rectángulo del plano. */
function obrasEnCelda(vista: WorldView, x: number, y: number): NonNullable<WorldView['structures']> {
  return vista.structures?.filter(s => {
    if (s.cells?.length) return s.cells.some(c => c.x === x && c.y === y);
    if (s.faseObra || s.piezas?.length) return footprintCells(s).some(c => c.x === x && c.y === y);
    return x >= s.x && x < s.x + (s.footprint?.width ?? 1)
      && y >= s.y && y < s.y + (s.footprint?.height ?? 1);
  }) ?? [];
}
/** Contexto del habitante en pantalla. Null si el cajón está cerrado, no hay fotograma o el mundo no es ese instante. */
function contextoDetalle(): ContextoDetalle | null {
  const cajon = document.getElementById('inspector-drawer');
  if (!cajon || cajon.hidden || !dvr?.enabled || dvr.epocaFotograma == null || !world) return null;
  const sel = selected;
  if (sel.kind === 'animal') {
    const animal = world.animals?.find(a => a.id === sel.id);
    if (!animal) return null;
    return { id: animal.id, instancia: world.instanceId, x: animal.x, y: animal.y, tick: world.tick, cabezal: dvr.currentTick,
      epoca: dvr.epocaFotograma, nivel: dvr.nivel, niveles: dvr.niveles, completa: false, kind: 'animal' };
  }
  if (sel.kind === 'tile') {
    const obra = obrasEnCelda(world, sel.x, sel.y)[0];
    return { id: obra ? `obra:${obra.id}` : `tile:${sel.x},${sel.y}`, instancia: world.instanceId, x: sel.x, y: sel.y, tick: world.tick, cabezal: dvr.currentTick,
      epoca: dvr.epocaFotograma, nivel: dvr.nivel, niveles: dvr.niveles, completa: false, kind: 'tile' };
  }
  if (sel.kind !== 'person') return null;
  const id = sel.id;
  const persona = world.people.find(p => p.id === id);
  if (!persona) return null;
  return {
    id: persona.id, instancia: world.instanceId, x: persona.x, y: persona.y, tick: world.tick, cabezal: dvr.currentTick,
    epoca: dvr.epocaFotograma, nivel: dvr.nivel, niveles: dvr.niveles, completa: personaYaCompleta(persona), kind: 'person',
  };
}
/** Tras pintar la tarjeta, un fotograma o abrir el cajón. Cerrado: no se recorre `people`. */
function refrescarDetalleCinta(): void {
  const cajon = document.getElementById('inspector-drawer');
  if (!cajon || cajon.hidden) return;
  detalleCinta.sincronizar(detalleCinta.nodoEn(cajon));
}
/** «IR A S I · Ficha». El botón de ficha no repite S o I (ya tienen su botón, que queda marcado). */
function syncSelectionLabel(): void {
  const title = el('inspector-title').textContent ?? '';
  const selection = selected, role = selection.kind === 'person' ? world?.people.find(p => p.id === selection.id)?.role ?? visto(selection.id)?.role ?? (selection.id === idDeRol('S', world) ? 'S' : selection.id === idDeRol('I', world) ? 'I' : undefined) : undefined;
  el('selection-label').textContent = role === 'S' || role === 'I' ? 'Ficha' : title;
  el('inspector-toggle').setAttribute('aria-label', `Ficha de ${title}`);
  el('focus-s').setAttribute('aria-pressed', String(role === 'S'));
  el('focus-i').setAttribute('aria-pressed', String(role === 'I'));
}
function selectInspectorTab(tab: typeof inspectorTab, resetScroll = true): void {
  if (!document.getElementById(`inspector-section-${tab}`)) tab = 'now';
  const cambia = tab !== inspectorTab;
  inspectorTab = tab;
  for (const button of root.querySelectorAll<HTMLButtonElement>('[data-inspector-tab]')) {
    const active = button.dataset.inspectorTab === tab;
    button.setAttribute('aria-selected', String(active)); button.tabIndex = active ? 0 : -1;
  }
  // Con el Inspector maximizado las tres secciones (Ahora | Equipo | Historia) se ven a la vez, en 3 columnas;
  // al contraer a `dock` vuelve la pestaña activa única.
  const tresColumnas = !!notebook?.isMaximized() && notebook.top() === 'inspector';
  el('inhabitant-card').dataset.columnas = tresColumnas ? '3' : '1';
  for (const section of el('inhabitant-card').querySelectorAll<HTMLElement>('[role="tabpanel"]')) section.hidden = inspectorSeccionOculta(section.id.replace('inspector-section-', ''), tab, tresColumnas);
  const anclas = document.getElementById('inspector-anclas'); if (anclas) anclas.hidden = !tresColumnas && tab !== 'story';
  if (resetScroll) el('inhabitant-card').scrollTop = 0;
  if (cambia && tab !== 'kit') detalleCinta.olvidarVista(); // Equipo conserva el PersonView exacto si tick e id coinciden
}
function toggleTasks(open: boolean): void {
  el('task-palette').hidden = !open || observerOnly;
  const toggle = document.getElementById('task-toggle'); if (!toggle) return; // observación pura: no hay paleta de tareas
  toggle.setAttribute('aria-expanded', String(open));
  el('task-label').textContent = open ? 'Cerrar tareas' : 'Dar una tarea';
  toggle.classList.toggle('is-open', open);
}
/** Aristas de confianza para el mapa, con el color de la comunidad de cada otra persona (gris si no tiene). */
function vinculosEnMapa(trust: PersonDetail['trust']): VinculoMapa[] {
  const colores = new Map((world?.communities ?? []).map(c => [c.id, /^#[\da-f]{3,8}$/i.test(c.color) ? c.color : '#779264']));
  const comunidadDe = new Map((world?.people ?? []).map(q => [q.id, q.communityId ?? null]));
  return trust.filter(t => Number.isFinite(t.value) && t.value > 0).map(t => { const c = comunidadDe.get(t.id); return { id: t.id, peso: Math.min(1, t.value), color: (c && colores.get(c)) || '#a29484' }; });
}
/** Ficha del Inspector según la selección: persona, animal o casilla. */
function renderInspector(): void {
  if (!world) return;
  const contexto = contextoDetalle();
  const detalleCelda = detalleCinta.detalleCeldaSiCoincide(contexto);
  const detallePersona = personaDeDetalleExactoParaContexto(detalleCinta, contexto);
  const linea = lineaNivel(dvr?.nivel ?? null, sePuedePedir(contexto), !!(detallePersona || detalleCelda));
  const fuente = detalleCelda ? {
    ...world, sustancias: detalleCelda.sustancias ?? world.sustancias, blueprints: detalleCelda.blueprints ?? world.blueprints,
  } : world;
  if (selected.kind !== 'person') landscape?.setVinculos(null);
  const dirigir = document.getElementById('direct-toggle'); if (dirigir) dirigir.hidden = selected.kind !== 'person';
  el('inspector-tabs').hidden = selected.kind === 'tile';
  el('inspector-tab-kit').hidden = selected.kind !== 'person';
  if (selected.kind === 'animal') {
    const animalId = selected.id;
    const animal = detalleCelda?.animal ?? world.animals?.find(a => a.id === animalId);
    el('person-controls').hidden = true; el('person-primary').hidden = !animal;
    el('person-primary').classList.toggle('animal-primary', true);
    if (!animal) {
      el('inspector-tabs').hidden = true;
      el('inspector-title').textContent = 'Fuera de esta vista';
      const causa = (dvr?.nivel ?? 0) >= 2 ? 'nivel-resumido' : 'fuera-de-camara';
      replacePersonCard(`${linea}<p class="drawer-note">${datoAusente(causa, 'Ficha de este animal')}</p>`);
      if (following) { following = false; landscape?.follow(null); }
      inspectorSignature = ''; return;
    }
    const evidencia = evidenciaVisible(world.tick);
    const signature = JSON.stringify([animal, evidencia.key, linea, fuente.sustancias]); if (signature === inspectorSignature) return; inspectorSignature = signature;
    el('inspector-title').textContent = speciesNames[animal.species];
    const huellas = evidencia.events.filter(evento => evento.actors.includes(animal.id)).slice(-4).reverse();
    const historiaAnimal = huellas.length
      ? huellas.map(evento => `<article class="chronicle-event"><p>${esc(enClaro(evento.text, { world }))}</p><span class="event-tick">${esc(momento(evento.tick))}</span></article>`).join('')
      : '<p class="drawer-note">No se han recibido episodios de este animal.</p>';
    replacePersonCard(`${linea}<section id="inspector-section-now" role="tabpanel" aria-labelledby="inspector-tab-now"><div class="game-person-heading"><div class="animal-avatar animal-portrait" style="--animal-color:${animalColors[animal.species]}" aria-hidden="true">${animalSilhouette(animal.species)}</div><div><strong>Una vida del paisaje</strong><span class="agency-state">${esc(animal.id)}${Number.isFinite(animal.generation) ? ` · generación ${esc(animal.generation)}` : ''}</span></div></div><p class="game-current-action">${animalActions[animal.action] ?? ''} <span>· ${number(animal.x, 1)}, ${number(animal.y, 1)}</span></p>${animal.reason ? `<p class="game-reason">${esc(animal.reason)}</p>` : ''}${necesidadesAnimal(animal, causaNivel(!!detalleCelda))}${renderAnimalTelemetry(animal, causaNivel(!!detalleCelda))}${faunaFicha(animal, fuente, causaNivel(!!detalleCelda))}<p class="drawer-note">Observas un animal autónomo. Su actividad y sus desplazamientos llegan del mundo.</p></section><section id="inspector-section-story" role="tabpanel" aria-labelledby="inspector-tab-story">${historiaAnimal}</section>`);
    return;
  }
  el('person-primary').classList.toggle('animal-primary', false);
  if (selected.kind === 'person') {
    const id = selected.id;
    const p = detallePersona ?? world.people.find(p => p.id === id);
    if (!p) {
      const legacy = world.demography?.recent.find(entry=>entry.id===id);
      // Estar fuera de `people` no es morir. Solo `demography.recent` acredita una muerte; si no,
      // se pregunta al servidor (la ficha a demanda mira el mundo entero) y se dice lo que contestó.
      const estado = ausenteEstado(world, id, vistaGrabada() ? undefined : personaVivo.get(id));
      const cachedAbsent = personaDetails.get(id);
      if (!vistaGrabada() && (estado === 'comprobando' || (estado === 'fuera' && (!cachedAbsent || world.tick - cachedAbsent.tick >= PERSONA_REFRESCO)))) connection?.requestPersona(id);
      el('person-controls').hidden = true; el('person-primary').hidden = true; { const dirigir = document.getElementById('direct-toggle'); if (dirigir) dirigir.hidden = true; }
      el('inspector-tabs').hidden = true;
      // S e I se llaman así en el mundo (createWorld); su botón ya lo dice aunque aún no se les haya visto.
      const name = legacy?.name ?? nombreConocido(id, world) ?? directorioVisible()?.people.find(entry => entry.id === id)?.name ?? (id === idDeRol('S', world) ? 'S' : id === idDeRol('I', world) ? 'I' : undefined);
      el('inspector-title').textContent = name ?? 'Fuera de esta vista';
      // La posición exacta llega con la ficha a demanda; si no, la última en que se la vio.
      const detail = vistaGrabada() ? undefined : cachedAbsent?.detail, known = vistaGrabada() ? undefined : visto(id);
      const where = detail?.x !== undefined && detail.y !== undefined ? { x: detail.x, y: detail.y, exact: true } : known?.x !== undefined && known.y !== undefined ? { x: known.x, y: known.y, exact: false } : null;
      const away = `<p class="game-reason" data-absent="fuera">Vive fuera de esta vista${where ? `, en ${esc(number(where.x))}, ${esc(number(where.y))}` : ''}.</p><p class="drawer-note">${buscando === id ? 'Yendo a su posición; la ficha completa aparece al entrar en cuadro.' : where && !where.exact ? `Última posición vista en esta visita (paso ${esc(number(known?.tick))}).` : 'Sigue en el mundo, fuera de la zona que muestra la cámara.'}</p>${buscando === id ? '' : `<button class="button secondary" data-person-link="${esc(id)}">${icon.focus} Ir a ${esc(name ?? 'su posición')}</button>`}`;
      // La «Historia» de una identidad difunta es su contexto de muerte. Un evento
      // sin campo `death` (crónica antigua) no dibuja nada, en vez de un hueco que parezca un dato.
      const farewell = world.events.find(event => event.kind === 'death' && event.actors.includes(id));
      const posicionViva = vistaGrabada() ? directorioVisible()?.people.find(entry => entry.id === id) : undefined;
      const sinFichaGrabada = posicionViva
        ? '<p class="drawer-note">Fuera de esta vista en este fotograma. La cámara usa las coordenadas del directorio en vivo.</p>'
        : '<p class="drawer-note">Fuera de esta vista en este fotograma.</p>';
      replacePersonCard(legacy ? `<p class="game-reason">Esta vida terminó en el paso ${esc(legacy.diedAt)}.</p><p class="drawer-note">${esc(deathCauses[legacy.cause] ?? legacy.cause)}</p><p class="drawer-note">Generación ${esc(legacy.generation)}. Su historia permanece en la crónica del mundo.</p>${farewell ? deathHistory(farewell) : ''}` : vistaGrabada() ? sinFichaGrabada : estado === 'fuera' ? away : estado === 'no-servido' ? '<p class="drawer-note" data-absent="no-servido">El servidor no tiene ahora a esta identidad entre las vidas del mundo. Si murió hace tiempo, su despedida ya no está entre las 32 más recientes.</p>' : `<p class="drawer-note" data-absent="comprobando">${buscando === id ? 'Buscando su posición en el mundo…' : 'Fuera de esta vista. Comprobando con el servidor si sigue en el mundo…'}</p>`);
      if (following) { following=false; landscape?.follow(null); } control='inspect'; inspectorSignature='';return;
    }
    // La biografía no viaja en el `state`; se pide al abrir la ficha y se cachea por tick.
    const cached = personaDetails.get(p.id);
    // La ficha a demanda procede del servidor actual, no del fotograma histórico.
    const historical = vistaGrabada();
    if (!historical && (!cached || world.tick - cached.tick >= PERSONA_REFRESCO || world.tick < cached.tick)) connection?.requestPersona(p.id);
    const persona = !historical && cached && cached.tick <= world.tick ? cached.detail : undefined;
    landscape?.setVinculos(p.id, persona ? vinculosEnMapa(persona.trust) : []);
    const ownCommunity = p.communityId ? world.communities?.find(c => c.id === p.communityId) ?? null : null;
    const currentTick = world.tick;
    const visible = evidenciaVisible(currentTick);
    const visibleEvents = visible.events;
    const signature = JSON.stringify([linea, esHistoria(), p, persona ?? null, visible.key, world.events.map(event => event.id), ownCommunity, world.blueprints, world.technology?.items.filter(item=>item.ownerId===p.id), world.technology?.knowledge?.find(entry=>entry.actorId===p.id) ?? null, world.technology?.recipes, world.sustancias?.map(s => s.id), world.people.filter(q => q.role !== 'neighbor').map(q => [q.role, q.x, q.y])]); if (signature === inspectorSignature) return; inspectorSignature = signature;
    el('inspector-title').textContent = p.name; el('person-controls').hidden = false; el('person-primary').hidden = false; const source = world.memories.find(m => m.text === p.recentMemory)?.source;
    // El medidor de avance lo pinta la telemetría que va siempre visible, más abajo.
    const sections = inheritedAndLearned(persona ? { ...p, working: false, experiences: persona.experiences, trust: persona.trust } : { ...p, working: false }, world, persona?.recipeIds, persona ?? null, id => { const event = cronica.get(id) ?? world?.events.find(event => event.id === id); return event && event.tick <= currentTick ? event : undefined; }, visibleEvents, { repertorio: historical ? 'no-grabado' : 'cargando', ausencia: (dvr?.nivel ?? 0) >= 2 ? causaNivel(!!detallePersona) : 'no-grabado' });
    const color = /^#[\da-f]{3,8}$/i.test(p.color) ? p.color : '#a4805b';
    const agencia = agencyEnabled && !vistaGrabada() ? `<div class="agency-controls" data-agency-controls><span>${p.controlMode === undefined ? datoAusente(causaNivel(), 'El modo de control') : p.controlMode === 'directed' ? 'Dirigido ahora' : 'Autónomo ahora'}</span><button type="button" class="button secondary" data-agency="dirigir"${direccionBloqueada() ? ' disabled' : ''}>Dirigir</button><button type="button" class="button secondary" data-agency="auto"${direccionBloqueada() ? ' disabled' : ''}>Devolver autonomía</button></div>` : '';
    replacePersonCard(`${linea}${agencia}<section id="inspector-section-now" role="tabpanel" aria-labelledby="inspector-tab-now"><div class="game-person-heading"><div class="pixel-portrait ${p.role === 'I' ? 'portrait-i' : ''}" style="--person-color:${color}" aria-hidden="true"><span class="pixel-body"></span></div><div><strong>${esc(p.specialty ? enClaro(p.specialty, {}, 'especialidad') : 'Su camino está tomando forma')}</strong><span class="agency-state ${p.controlMode === 'directed' ? 'is-directed' : ''}">${p.controlMode === 'directed' ? 'Siguiendo una orden' : p.controlMode === 'auto' ? 'Actuando por su cuenta' : datoAusente(causaNivel(!!detallePersona), 'Modo de control')}</span></div></div><p class="game-current-action">${actions[p.action]} <span>· ${esc(p.x)}, ${esc(p.y)}</span></p><p class="game-reason">${esc(enClaro(p.reason, { world }))}</p>${necesidadesPersona(p)}${renderPersonTelemetry(p)}${destinationLink(p)}${sections.now}</section><section id="inspector-section-kit" role="tabpanel" aria-labelledby="inspector-tab-kit"><h3 class="section-title">Lo que lleva y sabe hacer</h3>${personBlueprint(p, world) ? `<details class="person-detail" data-detail="blueprint"><summary>Proyecto que sabe construir</summary>${blueprintCard(personBlueprint(p, world)!, world)}</details>` : ''}${sections.kit}</section><section id="inspector-section-story" role="tabpanel" aria-labelledby="inspector-tab-story"><h3 class="section-title">Una vida entre otras</h3>${sections.story}${recentEvidence(world, p.id, visibleEvents)}${p.recentMemory ? `<details class="person-detail memory-detail" data-detail="memory"><summary>Algo que lleva consigo</summary><p>${esc(source ? p.recentMemory : enClaro(p.recentMemory, { world }))}</p><small>${source === 'sample' ? 'RECUERDO DE PRUEBA · NO ES BIOGRAFÍA' : source === 'approved' ? 'RECUERDO APROBADO' : 'EXPERIENCIA DEL MUNDO SIMULADO'}</small></details>` : ''}</section>`);
  } else {
    const position = selected;
    const tile = detalleCelda?.tesela ?? world.tiles.find(t => t.x === position.x && t.y === position.y); el('person-controls').hidden = true; el('person-primary').hidden = true;
    const { x, y } = position;
    const structures = detalleCelda?.estructuras ?? obrasEnCelda(world, x, y);
    if (!tile) {
      const resumido = (dvr?.nivel ?? 0) >= 3;
      const firma = JSON.stringify(['sin-tesela', position, linea, structures, fuente.blueprints]);
      if (firma === inspectorSignature) return;
      inspectorSignature = firma;
      el('inspector-title').textContent = structures[0] ? structureName(structures[0]) : 'Otra región';
      const detalle = structures.map(structure => structureCard(structure, fuente)).join('');
      const aviso = datoAusente(resumido ? 'nivel-resumido' : 'fuera-de-camara', 'Tesela');
      replacePersonCard(linea + detalle + `<p class="drawer-note">${aviso}</p>`);
      return;
    }
    const place = world.places.find(p => Math.hypot(p.x - tile.x, p.y - tile.y) < 1.5); const reposo = enReposo(world, tile.x, tile.y) === true; const sustanciasVista = fuente.sustancias; const lotes = detalleCelda?.lotes ?? world.lotes; const signature = JSON.stringify([linea, tile, place, structures, fuente.blueprints, world.animals?.filter(a => a.x === tile.x && a.y === tile.y), reposo, lotesDeCelda(lotes, tile.x, tile.y), tile.mat?.map(([id]) => sustanciasVista?.some(s => s.id === id))]); if (signature === inspectorSignature) return; inspectorSignature = signature;
    el('inspector-title').textContent = structures[0] ? structureName(structures[0])
      : place?.name ?? (reposo ? biomes[tile.biome ?? ''] ?? terrains[tile.terrain] : terrains[tile.terrain]);
    replacePersonCard(`${linea}<p class="tile-biome">${esc(biomes[tile.biome ?? ''] ?? terrains[tile.terrain])} <span>· ${esc(tile.x)}, ${esc(tile.y)}</span></p>${reposo ? '<p class="rest-zone-note" data-rest-zone>Zona en reposo: el servidor no simula esta región ahora; lo que ves es su estado guardado o una vista previa generada con la semilla. Cambiará cuando alguien llegue.</p>' : ''}${structures.map(structure=>structureCard(structure, fuente)).join('')}${structures.length ? '<details class="person-detail" data-detail="structure-ground"><summary>Suelo y recursos del lugar</summary>' : ''}<p class="game-reason">${esc((structures.length ? undefined : place?.description) ?? 'El terreno y los recursos abren posibilidades distintas para cada habitante.')}</p><div class="game-needs"><h3>Recursos del lugar</h3>${meter('Humedad', tile.moisture, causaNivel(!!detalleCelda?.tesela))}${meter('Vegetación', tile.vegetation, causaNivel(!!detalleCelda?.tesela))}${meter('Alimento', tile.food, causaNivel(!!detalleCelda?.tesela))}</div>${tile.wood !== undefined || tile.stone !== undefined ? `<div class="material-pouch">${tile.wood !== undefined ? `<span>${icon.leaf}<strong>${resourceQuantity(tile.wood)}</strong> madera</span>` : ''}${tile.stone !== undefined ? `<span>${icon.hammer}<strong>${resourceQuantity(tile.stone)}</strong> piedra</span>` : ''}</div>` : ''}${renderTileTelemetry(tile, world.geologyKey, !detalleCelda?.tesela && (dvr?.nivel ?? 0) >= 2 ? 'nivel-resumido' : 'no-grabado')}${materiaTeselaFicha(tile, sustanciasVista)}${lotesFicha(lotes, sustanciasVista, tile.x, tile.y)}<div class="tile-facts">${tile.drinkingWater !== undefined ? `<span>Agua en el terreno<strong>${resourceQuantity(tile.drinkingWater)} u.</strong></span>` : ''}${world.animals === undefined && tile.species && tile.fauna !== undefined ? `<span>${esc(({ hare: 'Liebres', deer: 'Venados', boar: 'Jabalíes', fish: 'Peces' } as Record<string, string>)[tile.species] ?? tile.species)}<strong>${number(tile.fauna)} animales</strong></span>` : ''}${tile.cultivation !== undefined ? `<span>Cultivo<strong>${percentage(tile.cultivation)}</strong></span>` : ''}${tile.fertility !== undefined ? `<span>Fertilidad<strong>${percentage(tile.fertility)}</strong></span>` : ''}${tile.traffic !== undefined ? `<span>Huellas de paso<strong>${number(tile.traffic, 1)}</strong></span>` : ''}</div>${structures.length ? '</details>' : ''}${world.animals ? `<p class="drawer-note">${world.animals.filter(a => a.x === tile.x && a.y === tile.y).length} animales individuales en esta casilla.</p>` : ''}${place ? `<p class="drawer-note" data-place-gatherings>${place.gatherings ? `Aquí se compartió comida ${number(place.gatherings)} ${place.gatherings === 1 ? 'vez' : 'veces'}.` : 'Aquí todavía no se ha compartido comida.'}</p>` : ''}<p class="drawer-note">${observerOnly ? OBSERVER_NOTE : 'Selecciona un habitante para dar una orden; puedes compartir un susurro desde Susurros.'}</p>`);
  }
}
/** Estado de seguir, dirigir y tareas según observación, historia, pausa y conexión. */
function renderControls(): void {
  syncPickingMode();
  const selection = selected;
  if (!document.getElementById('follow-toggle')) return; const blocked = direccionBloqueada();
  if (blocked && esHistoria()) { control = 'inspect'; syncPickingMode(); }
  const dirigir = document.getElementById('direct-toggle') as HTMLButtonElement | null, tareas = document.getElementById('task-toggle') as HTMLButtonElement | null;
  if (dirigir) { dirigir.disabled = blocked; dirigir.setAttribute('aria-pressed', String(control === 'direct')); }
  el('follow-toggle').setAttribute('aria-pressed', String(following));
  if (tareas) tareas.disabled = blocked;
  for (const button of root.querySelectorAll<HTMLButtonElement>('[data-order], [data-agency]')) button.disabled = blocked;
  el('mode-indicator').hidden = control !== 'direct' && !following; el('mode-indicator').textContent = control === 'direct' ? `Dirigir a ${person()?.name ?? ''}: toca un destino · WASD mueve una casilla · Esc sale` : `Siguiendo a ${selected.kind === 'animal' ? (world?.animals?.find(a=>a.id===(selection.kind==='animal'?selection.id:'')) ? speciesNames[world.animals.find(a=>a.id===(selection.kind==='animal'?selection.id:''))!.species] : 'un animal') : person()?.name ?? ''} · arrastra para liberar la cámara`;
  el('control-help').textContent = observerOnly ? OBSERVER_NOTE : esHistoria() ? 'Estás viendo un fotograma guardado.' : pending ? 'Esperando confirmación del mundo.' : world?.paused ? 'Mundo en pausa · las tareas esperan.' : status !== 'live' ? 'Sin conexión para dar tareas.' : control === 'direct' ? 'Toca un destino · WASD camina · Esc sale.' : 'Una tarea cambia su actividad. Sus necesidades siguen contando.';
  el('game').classList.toggle('direct-mode', control === 'direct');
}
/** Rótulo de conexión: grabación, historia, en vivo, pausa o reconexión. */
function renderStatus(): void {
  if (!document.getElementById('connection-label')) return;
  if (sessionFlags.archiveMode) {
    el('connection-label').textContent = 'Grabación';
    el('connection-notice').hidden = world !== null;
    el('connection-notice').textContent = 'Cargando la grabación…';
    renderControls(); if (!el('stats-drawer').hidden) renderStats();
    return;
  }
  rotularMinimapa();
  const paused = !!world?.paused; const tape = !!dvr?.enabled && !!world; el('connection-label').textContent = paused ? 'En pausa' : tape ? (esHistoria() ? 'Historia · cinta' : 'En vivo · cinta') : status === 'live' ? 'En vivo' : status === 'offline' ? 'Reconectando' : 'Conectando'; el('connection-label').dataset.live = String((tape || status === 'live') && !paused && !esHistoria());
  el('connection-notice').hidden = (status === 'live' || tape) && !paused; el('connection-notice').textContent = paused ? world?.pauseReason ?? 'El mundo está en pausa para proteger lo guardado.' : status === 'offline' ? 'Sin conexión. Ves el último estado recibido; las órdenes esperan hasta reconectar.' : 'Conectando con el mundo…';
  renderRhythm(); renderControls(); if (!el('stats-drawer').hidden) renderStats();
}
/** Cadencia de la vista en modo ligero y ritmo del mundo frente al pedido. */
function renderRhythm(): void {
  const rhythm = el('world-rhythm'), live = status === 'live' && !world?.paused;
  const pace = ritmo(world?.performance?.tickHz, world?.performance?.tickHzObjetivo);
  const text = !live ? '' : modoActual === 'observador' ? (pace?.lento ? 'cada 5 s · mundo lento' : 'cada 5 s · modo ligero') : pace?.lento ? `${pace.pasosPorSegundo} · más lento` : '';
  rhythm.hidden = !text; rhythm.textContent = text; rhythm.dataset.kind = modoActual === 'observador' ? 'light' : 'slow';
}
/** «Desde tu última visita»: lo que cambió (contadores del estado) y los hitos guardados. */
function returnCard(current: WorldView, since: number): void {
  let counters = null; try { counters = readVisitCounters(localStorage, current); } catch { counters = null; }
  const resumen = resumenDesdeVisita(counters, since, current);
  const hitos = [...hitosGuardados.filter(h => h.tick > since && h.tick <= current.tick), ...current.events.filter(event => event.tick > since && esHito(event))]
    .filter((h, i, all) => all.findIndex(other => other.id === h.id) === i).sort((a, b) => b.tick - a.tick).slice(0, 4);
  if (current.tick <= since && !hitos.length) return;
  const card = el('return-card'); card.hidden = false;
  card.innerHTML = `<button class="icon-button" aria-label="Cerrar resumen de regreso">×</button><p class="eyebrow">DESDE TU ÚLTIMA VISITA</p><h2>El mundo siguió su camino.</h2><p class="return-summary">${esc(resumen.dias)}${resumen.cambios.length ? ` ${esc(resumen.cambios.join(' · '))}.` : counters ? ' Sin nacimientos, muertes ni regiones nuevas.' : ''}</p>${hitos.length ? `<ul>${hitos.map(h => `<li><small>${esc(momento(h.tick))} · ${esc(clasificar({ kind: h.kind as ChronicleEvent['kind'], text: h.text }).etiqueta)}</small> ${esc(enClaro(h.text, { world: current }))}</li>`).join('')}</ul>` : ''}${counters ? '' : '<p class="return-note">Esta es la primera visita que guarda contadores: la próxima vez se verá qué cambió.</p>'}`;
  card.querySelector('button')!.addEventListener('click', () => { card.hidden = true; });
}
/** Crónica de este navegador, con los hitos de visitas anteriores. */
function renderJournal(): void {
  for (const chip of root.querySelectorAll<HTMLButtonElement>('[data-journal-filter]')) chip.setAttribute('aria-pressed', String(chip.dataset.journalFilter === journalFilter));
  // Los hitos que este navegador vio en visitas anteriores (localStorage) no se pierden: se listan con su
  // texto y su momento, sin causa (no se guardó), marcados como vistos antes.
  const anteriores: ChronicleEvent[] = evidenceAtTick(hitosGuardados, world?.tick ?? Infinity).filter(h => !cronica.get(h.id)).map(h => ({ id: h.id, tick: h.tick, kind: h.kind as ChronicleEvent['kind'], actors: [], text: h.text, cause: '', source: 'simulation' }));
  const previos = new Set(anteriores.map(e => e.id));
  const visibles = evidenciaVisible(world?.tick ?? Infinity).events;
  const todos = [...anteriores, ...visibles].sort((a, b) => a.tick - b.tick), lista = filtrar(todos, journalFilter).reverse(), shown = lista.slice(0, 80);
  el('journal-note').textContent = todos.length ? `Este navegador guarda ${number(visibles.length)} episodios hasta este momento desde que abriste la carta${anteriores.length ? ` y ${number(anteriores.length)} ${anteriores.length === 1 ? 'hito' : 'hitos'} de visitas anteriores` : ''}${cronica.size >= cronica.max ? ' (los más viejos y comunes se van olvidando)' : ''}. ${lista.length > shown.length ? `Se muestran los ${shown.length} más recientes de ${number(lista.length)}.` : ''}` : '';
  el('journal-events').innerHTML = shown.length ? shown.map(event => {
    const tipo = clasificar(event), cedio = quienCedio(event);
    const who = (id: string) => world ? personLink(world, id) : esc(id);
    return `<article class="chronicle-event" data-grupo="${tipo.grupo}"><div class="event-label"><span>${esc(tipo.etiqueta)}</span><span>${event.source === 'sample' ? 'Material de prueba' : event.source === 'approved' ? 'Contenido aprobado' : 'Ficción simulada'}</span></div><p>${esc(enClaro(event.text, { world }))}</p>${cedio ? `<p class="event-yield" data-yield>Cedió: ${who(cedio.cede)} (${esc(cedio.como)}); ${who(cedio.sigue)} siguió.</p>` : ''}${previos.has(event.id) ? '<div class="event-cause">Visto por este navegador en una visita anterior; su causa no se guardó.</div>' : `<div class="event-cause"><strong>Qué influyó</strong> ${esc(enClaro(event.cause, { world }))}</div>`}<span class="event-tick">${esc(momento(event.tick))}</span></article>`;
  }).join('') : `<p class="quiet-event">${todos.length ? 'No hay episodios de este tipo entre los que recibió este navegador.' : 'Todavía no hay episodios guardados. El mundo también tiene silencios.'}</p>`;
}

function selectStatsTab(tab: typeof statsTab): void {
  if (tab !== statsTab) reiniciarScrollMundo();
  statsTab = tab; el('stats-content').dataset.statsTab = tab; // contrato de maquetación del modo consola (hud.css)
  for (const button of root.querySelectorAll<HTMLButtonElement>('[data-stats]')) { const active = button.dataset.stats === tab; button.setAttribute('aria-selected', String(active)); button.tabIndex = active ? 0 : -1; }
  el('stats-content').setAttribute('aria-labelledby', `stats-tab-${tab}`); renderStats();
}

/** Diagnóstico gráfico que el paisaje informa a Rendimiento. */
interface GraphicsDiagnostics {
  fps?: number; frameMs?: number; backend?: string; gpuStatus?: string; gpuLabel?: string;
  visibleAnimals?: number; visibleStructures?: number; visibleTiles?: number; drawCalls?: number; cacheBuilds?: number; cacheEntries?: number; cacheBytes?: number;
  effects?: Record<string,number>; effectBudget?: Record<string,number>;
}
function lifeDynamics(): string {
  const dynamics = world?.stats?.animalDynamics; if (!dynamics) return '';
  const labels = { births: 'Nacimientos', deaths: 'Muertes', predations: 'Depredaciones', humanHunts: 'Cazas humanas', waterConsumed: 'Agua consumida', plantConsumed: 'Plantas consumidas' };
  return `<section class="stats-section"><div class="stats-section-heading"><h3>El ciclo de la fauna</h3><span>Acumulado del mundo</span></div><div class="stats-facts">${Object.entries(labels).map(([key, label]) => `<span>${label}<strong>${number(dynamics[key as keyof typeof dynamics], key.endsWith('Consumed') ? 2 : 0)}</strong></span>`).join('')}</div><p class="stats-note">Nacimientos y pérdidas pertenecen a la fauna. Las necesidades y la memoria de los habitantes se contabilizan aparte.</p></section>`;
}
function inventionStats(): string {
  const stats = world?.stats; if (!stats) return '';
  const dynamics = stats.inventionDynamics;
  return `<section class="stats-section"><div class="stats-section-heading"><h3>Proyectos y construcciones</h3><span>Aprendidos en el mundo</span></div><div class="stats-grid">${statCard('Planos conocidos', number(stats.blueprints), 'Familias y variantes registradas')}${statCard('Investigaciones', number(dynamics?.attempts), 'Intentos acumulados')}${statCard('Variantes aceptadas', number(dynamics?.accepted), 'Proyectos viables')}${statCard('Reparaciones', number(dynamics?.repairs), 'Acciones con material y trabajo')}${statCard('Lluvia recogida', number(dynamics?.waterCollected, 2), 'Agua en cisternas')}${statCard('Alimento retirado', number(dynamics?.foodTaken, 2), 'Consumido desde graneros')}</div>${distribution(stats.structures, componentNames, 'componentes')}<p class="stats-note">Las estructuras combinan funciones. Se desgastan, conservan existencias reales y pueden repararse.</p>${world?.blueprints?.length ? `<details class="person-detail" data-detail="blueprints"><summary>Cuaderno de proyectos (${world.blueprints.length})</summary>${world.blueprints.slice(-24).map(blueprint=>blueprintCard(blueprint, world)).join('')}${world.blueprints.length > 24 ? '<p>Se muestran los 24 proyectos más recientes.</p>' : ''}</details>` : ''}</section>`;
}
/** Nota de la ventana de población recibida, en días del modelo (2 400 pasos). */
function populationWindow(points: { tick: number; value: number }[]): string {
  const samples = points.filter(p => Number.isFinite(p.tick) && Number.isFinite(p.value)).slice(-96);
  if (!samples.length) return '<p class="stats-note" data-population-window>No se han recibido muestras de población. Los acumulados se muestran aparte.</p>';
  const first = samples[0]!.tick, last = samples.at(-1)!.tick;
  // El día del modelo y la presentación de la luz duran 2 400 pasos.
  const days = (last - first) / 2400;
  return `<p class="stats-note stats-scope-note" data-population-window>Ventana recibida: pasos ${number(first)}–${number(last)} · ${number(days, 2)} días simulados entre muestras (${samples.length} ${samples.length === 1 ? 'muestra' : 'muestras'}). La curva incluye S/I y vecinos; no es un registro completo de nacimientos y muertes.</p>`;
}
/** Tarjeta de lo que este navegador recibe por la conexión en vivo (ritmo de actualizaciones, no pasos del mundo). */
function recibidoPorNavegador(): string {
  if (vistaGrabada()) return '';
  const received = connection?.reception();
  return received ? statCard('Recibido por este navegador', `≈ ${number(received.meanBytes / 1024, 0)} KiB`, `Por actualización (media de las últimas)${received.perSecond ? ` · ${number(received.perSecond, 1)} actualizaciones/s` : ''}. Tamaño del JSON recibido, sin cabeceras.`)
    : ''; // sin muestra real no hay tarjeta: ni «—» ni un cero
}
/**
 * El panel de estadísticas solo se rehace si está abierto y algo cambió. Lo que cambia con cada paso del mundo
 * (tick/secuencia) lo refresca a lo sumo una vez por segundo; cambiar de pestaña, de foco, de receta o de estado lo
 * rehace al momento. Antes se reconstruía su HTML ~6 veces por segundo y competía con el dibujo del mapa.
 */
const STATS_TICK_MS = 1000;
let statsRenderedAt = -Infinity, statsTrailing: ReturnType<typeof setTimeout> | null = null;
/** La lectura viva de `projectionMs`, si sigue valiendo (Borde vivo con la cinta y no más vieja que dos sondeos). */
const proyeccionVigente = (): { ms: number; en: number } | null => proyeccionDeLecturaViva() && proyeccionViva && Date.now() - proyeccionViva.en < PROYECCION_VIGENCIA_MS ? proyeccionViva : null;
/** La Proyección tal como se dibuja (`<0,1 ms`, `0,57 ms`): la firma de Rendimiento cambia exactamente cuando cambia el texto. */
const proyeccionFirma = (): string => { const v = proyeccionVigente(); return v ? proyeccionTexto(v.ms) : ''; };
function renderStats(): void {
  const panel = document.getElementById('stats-content'); if (!panel || el('stats-drawer').hidden) return;
  const oficios = statsTab === 'technology' ? `${tapeStartup}|${world?.originX ?? 0}:${world?.originY ?? 0}:${world?.width ?? 0}:${world?.height ?? 0}` : '';
  const structure = `${statsTab}|${directorioVisible()?.tick ?? -1}|${esHistoria()}|${status}|${world?.paused ? 1 : 0}|${focusedRecipe ?? ''}|${focusedCommunity ?? ''}|${recipeDetails.size}|${focusedRecipe !== null && recetasPendientes.has(focusedRecipe) ? 1 : 0}|${dvr?.nivel ?? ''}|${oficios}`;
  // Lo que cambia sin un paso nuevo (telemetría del motor, fichas y selección del grafo) entra en la parte que se refresca a 1 Hz.
  const vivo = statsTab === 'performance' ? `${motorVersion}|${firmaCinta(dvr?.almacen, dvr?.estado)}|${proyeccionFirma()}` : statsTab === 'life' ? `${whispersRev}|${whispersCargados}` : statsTab === 'communities' ? `${personaDetails.size}|${activePersonId}|${selected.kind}` : '';
  const sig = `${structure}#${world?.tick ?? -1}|${world?.sequence ?? -1}|${vistaRevision}|${vivo}`;
  if (sig === statsSignature) return;
  const now = performance.now();
  if (statsSignature.startsWith(`${structure}#`) && now - statsRenderedAt < STATS_TICK_MS) {
    // El último paso recibido se muestra igual, al cumplirse el segundo (aunque no llegue otro paso).
    statsTrailing ??= setTimeout(() => { statsTrailing = null; renderStats(); }, STATS_TICK_MS - (now - statsRenderedAt));
    return;
  }
  if (statsTrailing) { clearTimeout(statsTrailing); statsTrailing = null; }
  statsSignature = sig; statsRenderedAt = now;
  const restore = retainViewState(panel);
  const deepStats = document.getElementById('mundo-deep-stats') ?? Object.assign(document.createElement('div'), { id: 'mundo-deep-stats' });
  const esperaCinta = !!(sessionFlags.tapeEnabled || sessionFlags.archiveMode);
  let tecnica = world && statsTab === 'technology' ? tecnicaGrabada(world, dvr?.nivel ?? null, esperaCinta) : null;
  if (statsTab === 'technology' && sessionFlags.tapeEnabled && !sessionFlags.archiveMode && (tecnica !== null || !world)) {
    if (tapeStartup === 'loading') tecnica = '<p class="stats-note" role="status">Cargando los datos de Oficios…</p>' + (tecnica ?? '');
    if (tapeStartup === 'unavailable') tecnica = '<button type="button" class="button" data-reintentar-cinta>Reintentar la cinta</button>' + (tecnica ?? '');
  }
  if (statsTab === 'life' && !whispersCargados && !whispersBusy && Date.now() - whispersIntentoEn > 5000) void refreshWhispers(); // /api/world no proyecta los mensajes divinos
  renderStatsContent(tecnica);
  if (statsTab === 'performance') { pintarPanelSalud(); sincronizarSondeoCinta(); } // «hace X s» envejece con el reloj, no con los datos; abrir Rendimiento lee la meta
  // Estadísticas profundas de Mundo (mundo-dashboard.ts): lectura pura de lo recibido; un fallo suyo no tumba el panel.
  try { deepStats.innerHTML = world ? renderMundoDeepStats(world, statsTab, directorioVisible(), dvr?.nivel ?? null, extrasMundo()) : ''; } catch { deepStats.innerHTML = '<p class="stats-note">Las estadísticas ampliadas no están disponibles ahora.</p>'; }
  el('stats-content').append(deepStats);
  restore();
  panel.dataset.statsTab = statsTab; actualizarAnclas();
}
/** Fichas recibidas con su confianza: las aristas que este navegador conoce. */
function fichasConConfianza(): { id: string; trust: PersonDetail['trust'] }[] {
  return [...personaDetails.values()].flatMap(({ detail }) => detail ? [{ id: detail.id, trust: detail.trust }] : []);
}
/** Mundo › Comunidades › «Red»: grafo de quién confía en quién y con qué fuerza, e histograma de tamaños. */
function redComunidades(current: WorldView): string {
  const seleccion = selected.kind === 'person' ? selected.id : null;
  const directorio = directorioVisible();
  const datos = datosGrafo(current, directorio, esHistoria() ? [] : fichasConConfianza(), seleccion);
  const firma = JSON.stringify([datos.alcance, directorio?.tick ?? current.tick, datos.nodos, datos.comunidades, datos.aristas, seleccion]);
  if (grafo?.firma !== firma) grafo = { firma, dibujo: grafoComunidades(datos) };
  return `<section class="stats-section" data-red-comunidades><div class="stats-section-heading"><h3>Red de confianza</h3><span>${esc(datos.alcance === 'mundo' ? 'Todo el mundo' : 'Esta vista')}</span></div>${grafo.dibujo.html}<h4 class="detail-subtitle">Tamaño de las comunidades</h4>${histogramaTamanos(datos.comunidades)}</section>`;
}
/** Persona del grafo más cercana al puntero (en unidades del SVG), a menos de 8. */
function nodoDelGrafo(event: MouseEvent): { id: string; nombre: string } | null {
  const svgGrafo = (event.target as Element).closest?.('[data-grafo] svg') as SVGSVGElement | null;
  const matriz = svgGrafo?.getScreenCTM();
  if (!svgGrafo || !matriz || !grafo) return null;
  const punto = new DOMPoint(event.clientX, event.clientY).matrixTransform(matriz.inverse());
  let mejor: { id: string; nombre: string } | null = null, distancia = 64;
  for (const n of grafo.dibujo.nodos) { const d = (n.x - punto.x) ** 2 + (n.y - punto.y) ** 2; if (d < distancia) { distancia = d; mejor = n; } }
  return mejor;
}
/** HTML de la pestaña abierta de Mundo. */
function renderStatsContent(tecnica: string | null): void {
  const panel = document.getElementById('stats-content'); if (!panel) return;
  if (!world) {
    panel.innerHTML = tecnica ?? '<p class="stats-note">Esperando datos del mundo…</p>';
    return;
  }
  const stats = world.stats, runtime = world.performance;
  const origen = dvr?.enabled
    ? (dvr.nivel ?? 0) > 0 ? 'Grabación resumida' : 'Grabación detallada'
    : status === 'live' && !world.paused ? 'Estado recibido del servidor' : 'Último estado recibido';
  const fotograma = dvr?.enabled ? {
    camara: dvr.camaraFotograma, nivel: dvr.nivel, epoca: dvr.epocaFotograma,
  } : null;
  const alcance = fotograma ? ` data-fotograma="${esc(JSON.stringify(fotograma))}"` : '';
  const stamp = `<div class="stats-scope"${alcance}><span class="scope-dot"></span><span>${origen} · paso ${number(world.tick)}</span></div>`;
  if (statsTab === 'technology') {
    // La receta enfocada desde una ficha se muestra siempre aquí, y «Pedir los pasos» sigue vivo.
    const targeted = (focusedRecipe ? recipeDetails.get(focusedRecipe) : null) ?? world.technology?.recipes.find(recipe=>recipe.id===focusedRecipe);
    const sinPasos = focusedRecipe !== null && recipeDetails.get(focusedRecipe) === null;
    // «Pedir los pasos» solo se ofrece si pulsarlo puede hacer algo: en Historia no se consulta, tras un `null` no hay nada que pedir y una consulta en vuelo no se repite.
    const consulta: ConsultaPasos = esHistoria() ? 'historia' : sinPasos ? 'no-disponible' : focusedRecipe !== null && targeted && !('program' in targeted) && recetasPendientes.has(focusedRecipe) ? 'pendiente' : 'disponible';
    const missing = sinPasos && !targeted ? `<p class="stats-note">Los pasos de ${esc(focusedRecipe!)} no están disponibles en este mundo ahora.</p>` : '';
    // Oficios se arma con la técnica medida, las fichas de cámara, las reacciones y la actividad.
    // El catálogo `technology.dynamics` no forma parte de este panel.
    panel.innerHTML = stamp + (tecnica ?? '') + missing + (targeted ? recipeCard(targeted, world.technology, targeted.id === focusedRecipe ? consulta : esHistoria() ? 'historia' : 'disponible') : '');
    return;
  }
  if (statsTab === 'materia') {
    panel.innerHTML = stamp + renderPanelMateria(leerMateria(world.materia), cicloMateria, world.sustancias, world.tick, world.reaccionObservada, !!(sessionFlags.tapeEnabled || sessionFlags.archiveMode), world.reacciones);
    return;
  }
  if (statsTab === 'performance') {
    const graphics = (landscape as (Landscape & { getDiagnostics?: () => GraphicsDiagnostics }) | null)?.getDiagnostics?.();
    const gpuLabels: Record<string, string> = { hardware: 'WebGL · adaptador físico reconocido', software: 'Respaldo Canvas2D · adaptador de software', unverified: 'WebGL activo · hardware sin verificar', 'context-lost': 'Contexto perdido · respaldo Canvas2D', active: 'GPU activa', ready: 'GPU preparada', available: 'GPU disponible', pending: 'Consultando GPU', initializing: 'Inicializando GPU', unavailable: 'GPU no disponible', unsupported: 'GPU no compatible', disabled: 'GPU desactivada', failed: 'GPU no disponible', lost: 'Dispositivo perdido', 'device-lost': 'Dispositivo perdido', fallback: 'Respaldo gráfico activo' };
    // El retraso real de la cinta (`vistaMotorActual`): en Historia dice «días atrás», no «en vivo»,
    // y las fases salen del paso recibido: sin él, `[data-fase]` queda en 0 barras.
    const motor = vistaMotorActual();
    const enVivo = !sessionFlags.archiveMode, luz = luzMotor(motor, saltadosAntes);
    const recibido = recibidoPorNavegador();
    // El arranque trae un 0 FPS que no es una medida: hasta la primera ventana medida no se pinta ni «0 FPS» ni «0 ms».
    const medidoElDibujo = !!graphics && typeof graphics.fps === 'number' && Number.isFinite(graphics.fps) && graphics.fps > 0;
    const msDibujo = graphics?.frameMs;
    const navegador = `<section class="stats-section" data-navegador><div class="stats-section-heading"><h3>Este navegador · gráficos</h3><span>${esc(graphics?.backend === 'canvas2d-cached' ? 'Canvas2D con caché' : graphics?.backend === 'webgl2' ? 'WebGL2' : 'Esperando diagnóstico')}</span></div>${graphics ? `<div class="gpu-state"><span>${icon.layers}</span><div><strong>${esc(gpuLabels[graphics.gpuStatus ?? ''] ?? graphics.gpuStatus ?? 'Estado gráfico sin informar')}</strong><p>${esc(graphics.gpuLabel ?? 'El navegador no informó un nombre de dispositivo.')}</p></div></div><div class="stats-grid">${medidoElDibujo ? `${statCard('Dibujo', `${number(graphics.fps, 1)} FPS`, 'Frecuencia observada en esta pestaña')}${typeof msDibujo === 'number' && Number.isFinite(msDibujo) && msDibujo > 0 ? statCard('CPU por cuadro', cifraConResolucion(msDibujo, 2, 'ms'), 'Preparación y envío del dibujo') : ''}` : '<p class="stats-note" data-dibujo-midiendo>Midiendo el dibujo: la primera ventana de medida aún no se cerró.</p>'}${statCard('Casillas visibles', number(graphics.visibleTiles), 'Trabajo de esta cámara')}${statCard('Animales visibles', number(graphics.visibleAnimals), 'Cuerpos dibujados en esta cámara')}${statCard('Construcciones visibles', number(graphics.visibleStructures), 'Componentes de estructuras')}${statCard('Composiciones', number(graphics.drawCalls), 'Sprites y texturas, no todas las operaciones')}${statCard('Caché gráfico', `${number(graphics.cacheBytes === undefined ? undefined : graphics.cacheBytes / 1048576, 2)} MiB`, `${number(graphics.cacheEntries)} entradas · ${number(graphics.cacheBuilds)} construcciones`)}</div>` : '<p class="stats-empty">Todavía no hay diagnóstico del renderizador. No se puede afirmar que la GPU esté activa.</p>'}${recibido ? `<div class="stats-grid">${recibido}</div>` : ''}<p class="stats-note">La CPU del servidor decide lo que ocurre; los gráficos de esta pestaña dibujan el estado recibido. Los tiempos de dibujo no miden la ocupación de la GPU. Cerrar la pestaña no detiene el mundo.</p></section>`;
    // Tres columnas: ritmo y fases · hilos, dueños y GPU nativa · cinta y navegador. «Salud del servidor» es la franja de arriba.
    // Con la cinta en Borde vivo el fotograma trae la proyección de cuando se grabó: se muestra la de una lectura actual (o ninguna).
    const viva = proyeccionVigente();
    const proyeccion = proyeccionDeLecturaViva() ? (viva ? { ms: viva.ms, origen: 'vivo' as const } : null) : undefined;
    panel.innerHTML = renderRendimiento({ enVivo, sello: stamp, motor, luz, runtime, grabada: vistaGrabada(), proyeccion, navegador,
      cinta: seccionCinta(!!dvr?.enabled, dvr?.estado ?? 'ok', dvr?.almacen) });
    return;
  }
  if (statsTab === 'communities') {
    const sueltos = sinComunidad(world);
    const comunidades = comunidadesOrdenadas(world.communities);
    const ventana = ventanaLista(comunidades, 60);
    const mostradas = focusedCommunity && !ventana.visibles.some(c => c.id === focusedCommunity)
      ? (() => { const extra = comunidades.find(c => c.id === focusedCommunity); return extra ? [extra, ...ventana.visibles] : ventana.visibles; })()
      : ventana.visibles;
    const notaVentana = ventana.restantes > 0
      ? `<p class="stats-note stats-scope-note" data-communities-window>Se muestran las ${number(mostradas.length)} comunidades más pobladas de ${number(comunidades.length)} vivas; el resumen cultural incluye a todas.</p>`
      : '';
    panel.innerHTML = `${stamp}${renderCommunityTelemetry(world.communities)}${redComunidades(world)}<p class="stats-note">Las comunidades se forman en el mundo simulado, de la más poblada a la menos. Su cultura y confianza cambian con las interacciones; pertenecer a grupos distintos no implica hostilidad.</p>${sueltos !== null ? `<p class="stats-note stats-scope-note" data-without-community>${number(sueltos)} ${sueltos === 1 ? 'vida no pertenece' : 'vidas no pertenecen'} a ninguna comunidad (pertenecer es opcional).</p>` : ''}${resumenCultural(world)}${notaVentana}${mostradas.length ? mostradas.map(community => {
      const color = /^#[\da-f]{3,8}$/i.test(community.color) ? community.color : '#779264';
      // `members` no viaja completo: solo quien está en la cámara. `memberCount`
      // trae el total real; si faltan miembros por estar fuera de vista, se dice explícitamente
      // en vez de dar a entender que la lista mostrada es la comunidad entera.
      const total = community.memberCount ?? community.members.length;
      const nombrados = miembrosNombrados(community.members);
      const members = nombrados.nombrados.map(id => personLink(world!,id));
      const hidden = total - community.members.length;
      const dominante = ejeDominante(community.culture);
      return `<article class="community-card" data-community-card="${esc(community.id)}" tabindex="-1"><header><span class="community-swatch" style="background:${color}" aria-hidden="true"></span><div><h3>${esc(community.name)}</h3><p>${number(total)} habitantes · desde el paso ${community.formedAt}</p></div></header><p class="community-members">${members.join(' ')}${nombrados.restantesEnVista > 0 ? `<span class="community-members-more">y ${number(nombrados.restantesEnVista)} más en esta vista</span>` : ''}${hidden > 0 ? `<span class="community-members-more">y ${number(hidden)} más fuera de esta vista</span>` : ''}</p><div class="community-counts"><span><strong>${number(community.cooperation)}</strong> cooperaciones</span><span><strong>${number(community.disputes)}</strong> desacuerdos</span><button class="entity-link" data-place-x="${esc(community.x)}" data-place-y="${esc(community.y)}">Ver lugar ${icon.arrow}</button></div>${ejesCultura(community.culture).map(eje => eje.valor === null ? '' : meter(eje.etiqueta, eje.valor)).join('')}${dominante ? `<p class="stats-note" data-community-dominant>Su eje más alto: <strong>${esc(dominante.etiqueta)} (${porcentajeMarcado(dominante.valor!)})</strong>. ${esc(dominante.lectura)}</p>` : ''}</article>`;
    }).join('') : '<div class="stats-empty illustrated-empty">Todavía no se ha formado una comunidad. Los encuentros y las acciones locales pueden dejar costumbres compartidas.</div>'}`;
    return;
  }
  if (!stats) {
    const muestraResumen = (dvr?.nivel ?? 0) >= 2 && (statsTab === 'life' || statsTab === 'land');
    const aviso = vistaGrabada() ? 'Este fotograma no incluye estas estadísticas.' : 'El servidor todavía no envió estas estadísticas.';
    panel.innerHTML = stamp + (muestraResumen ? '' : `<p class="stats-empty">${aviso}</p>`);
    return;
  }
  const scope = '<p class="stats-note stats-scope-note">Paisaje y recursos: regiones activas del servidor, no todo el territorio posible ni solo la cámara. Los acumulados se identifican aparte.</p>';
  if (statsTab === 'land') {
    const featureNames: Record<string, string> = { tree: 'Árboles', pine: 'Pinos', palm: 'Palmeras', cactus: 'Cactus', reeds: 'Juncos', berries: 'Bayas', flowers: 'Flores', rock: 'Rocas', clay: 'Arcilla', stump: 'Tocones', spring: 'Manantiales', pool: 'Pozas', none: 'Sin elemento destacado' };
    const species = speciesPlural;
    panel.innerHTML = `${stamp}${scope}${renderLandTelemetry(world, dvr?.nivel ?? null)}${seccionTerritorio(world)}<div class="stats-grid">${statCard('Regiones activas', number(world.activeChunks), 'Cerca de los habitantes')}${statCard('Casillas activas', number(runtime?.activeTiles), 'Terreno en actividad')}${statCard('Agua dulce', number(stats.freshWater, 1), 'Unidades del modelo')}${statCard('Cultivos', number(stats.cultivatedTiles), 'Casillas cultivadas')}${statCard('Senderos', number(stats.trailTiles), 'Casillas con huellas')}${statCard('Madera y piedra', `${number(stats.materials.wood)} / ${number(stats.materials.stone)}`, 'Inventarios de habitantes')}</div><div class="stats-two-columns"><section class="stats-section"><div class="stats-section-heading"><h3>Biomas activos</h3><span>Casillas</span></div>${distribution(stats.biomes, biomes, '')}</section><section class="stats-section"><div class="stats-section-heading"><h3>Vida animal</h3><span>Individuos en regiones activas</span></div>${distribution(stats.wildlife, species, '')}<p class="stats-note">El censo cuenta cuerpos individuales. La caza, la depredación, el agua y las plantas influyen en su supervivencia.</p></section></div><section class="stats-section"><div class="stats-section-heading"><h3>Elementos del paisaje</h3><span>Casillas activas</span></div>${distribution(stats.features, featureNames, '')}</section>${lifeDynamics()}${inventionStats()}${world.structures?.length ? `<section class="stats-section"><h3 class="section-title">Construcciones en esta vista</h3>${world.structures.slice(0,24).map(structure=>`<button class="structure-link entity-link" data-place-x="${esc(structure.x)}" data-place-y="${esc(structure.y)}"><span>${esc(structure.name)}<small>${esc(structure.x)}, ${esc(structure.y)} · estado ${porcentajeMarcado(structure.condition)}</small></span>${icon.arrow}</button>`).join('')}</section>` : ''}`;
    return;
  }
  const history = stats.history ?? [];
  const actionLabels = Object.fromEntries(Object.entries(actions).map(([key, text]) => [key, text]));
  // Cooperación por tipo (identidad de society.ts), comida compartida, graneros y desacuerdos con quién cedió.
  const visibles = evidenciaVisible(world.tick).events;
  const accumulated = `${seccionJuntos(world, visibles)}${seccionDesacuerdos(world, visibles)}`;
  panel.innerHTML = `${stamp}${demographicSummary(world)}${vidasQueTerminaron(world)}${renderLifeTelemetry(stats)}<div class="stats-grid">${statCard('Energía media', porcentajeConResolucion(stats.meanEnergy), 'Estado corporal, no afecto', '', stats.meanEnergy === 0)}${statCard('Hambre media', porcentajeConResolucion(stats.meanHunger), 'Necesidad de alimento', '', stats.meanHunger === 0)}${statCard('Sed media', porcentajeConResolucion(stats.meanThirst), 'Necesidad de agua', '', stats.meanThirst === 0)}${statCard('Cansancio medio', porcentajeConResolucion(stats.meanFatigue), 'Necesidad de descanso', '', stats.meanFatigue === 0)}</div>${recentEvidence(world, undefined, visibles)}${populationWindow(history.map(p => ({ tick: p.tick, value: p.population })))}<div class="stats-chart-grid">${sparkline(history.map(p => ({ tick: p.tick, value: p.population })), 'Población · ventana recibida', 'habitantes')}${sparkline(history.map(p => ({ tick: p.tick, value: p.energy * 100 })), 'Energía media', '% media', [0, 100])}</div>${seccionNacimientos(world)}<section class="stats-section"><div class="stats-section-heading"><h3>Qué están haciendo</h3><span>Todo el mundo, ahora</span></div>${distribution(stats.actions, actionLabels, '')}${notaAcercamientos(world)}</section><div class="stats-two-columns"><section class="stats-section"><div class="stats-section-heading"><h3>Generaciones</h3><span>${generacionMaxima(world) !== null ? `La más alta viva: G${generacionMaxima(world)}` : 'Habitantes'}</span></div>${distribution(stats.generations, Object.fromEntries(Object.keys(stats.generations).map(key => [key, `Generación ${key}`])), '')}</section><section class="stats-section"><div class="stats-section-heading"><h3>Historia que se acumula</h3></div><div class="stats-facts"><span>Regiones descubiertas<strong>${number(world.discoveredChunks)}</strong></span><span>Asentamientos construidos<strong>${number(world.settlementCount)}</strong></span><span>Animales cazados<strong>${number(stats.totals.hunts)}</strong></span><span>Acciones de cultivo<strong>${number(stats.totals.cultivations)}</strong></span></div></section></div>${accumulated}${scope}`;
}
document.addEventListener('keydown', tapeShortcut); // una sola vez: `wire()` corre en cada entrada al mundo
window.addEventListener('pagehide', saveVisit);
window.addEventListener('pagehide', () => { dvr?.setPaginaVisible(false); dvr?.guardarAlSalir(); recordarCamaraDeCinta(true); });
document.addEventListener('visibilitychange', () => {
  dvr?.setPaginaVisible(!document.hidden);
  soundscape.setHidden(document.hidden);
  if (!document.hidden) sonarAhora(); // vuelve limpio: las camas retoman la vista actual sin esperar al fotograma
  syncSoundButton();
  if (document.hidden) { saveVisit(); recordarCamaraDeCinta(true); }
  else if (uiSession) {
    void refreshMap();
    void refreshSalud();
    if (!el('population-drawer').hidden) void refreshDirectory();
    if (!el('whisper-drawer').hidden || whispersRelectura) void refreshWhispers();
  }
});
/** Arranque: usa el bootstrap del HTML o, si no hay, pregunta `/api/session`. */
async function boot(): Promise<void> {
  arranque = leerBootstrap();
  if (arranque) { // sin viaje a `/api/session`: el HTML ya la trae
    if (arranque.session.authenticated) enterWorld(arranque.session); else { arranque = null; loginScreen(); }
    return;
  }
  root.innerHTML = '<main class="boot-screen"><span>✧</span><p>Abriendo la carta…</p></main>';
  try {
    const response = await fetch('/api/session', { credentials: 'same-origin', cache: 'no-store', signal: AbortSignal.timeout(10_000) });
    const session = await response.json() as { authenticated: boolean } & SessionFlags;
    if (response.ok && session.authenticated) enterWorld(session); else loginScreen();
  } catch { loginScreen('No hay conexión con el servidor. Puedes volver a intentar.'); }
}
void boot();
