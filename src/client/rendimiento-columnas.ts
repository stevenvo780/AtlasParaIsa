/**
 * V34: Mundo › Rendimiento en tres columnas (Modo Consola) y SIN duplicados ni ceros inventados. Módulo puro (sin DOM ni red):
 *   · Columnas 1–2 — el panel «Motor» (una sola sección `[data-panel-motor]`, doble ancho): a la izquierda el ritmo y el coste real por fase;
 *     a la derecha los hilos y dueños, las tarjetas del corredor y la percepción GPU nativa V32.
 *   · Columna 3 — medidas del servidor (paso, p95, proyección, RSS, instantánea, modo), cinta V33 y «Este navegador · gráficos».
 * «Salud del servidor» (guardado real y diagnóstico de 24 h) es la franja `#panel-salud` sobre las columnas (`salud-view.ts`).
 * Cada `data-metrica` aparece una sola vez en la pantalla; `data-fuente` dice de dónde sale el dato; `data-vivo`, qué debe moverse.
 */
import type { RuntimeStats } from '../shared/types.js';
import { renderCintaTelemetria, type AlmacenCinta } from './cinta-telemetria.js';
import { renderPanelMotor, type LuzSalud, type VistaMotor } from './panel-motor.js';
import { seccionFases } from './rendimiento-view.js';
import { cifraConResolucion, esc, number } from './ui-catalog.js';

const finito = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

/** Una medida del servidor: `metrica` es única por pantalla; `fuente`, la ruta del dato en la API. */
function medida(metrica: string, fuente: string, label: string, value: string, note: string, proyeccionMs?: number): string {
  const dato = proyeccionMs === undefined ? '' : ` data-proyeccion-ms="${proyeccionMs}"`;
  return `<article class="stat-card" data-metrica="${esc(metrica)}" data-fuente="${esc(fuente)}" data-vivo="true"${dato}><span>${esc(label)}</span><strong>${esc(value)}</strong><small>${esc(note)}</small></article>`;
}

/** Dos decimales (18,25 ms; 0,57 ms); bajo 0,1 ms, uno: 0,001 ms se dice «<0,1 ms», jamás «0 ms». */
const resolucionMs = (ms: number): number => ms < .1 ? 1 : 2;
/** El texto exacto de la Proyección (`<0,1 ms`, `0,57 ms`): la firma de Rendimiento usa este mismo, para que cualquier cambio visible repinte. */
export const proyeccionTexto = (ms: number): string => cifraConResolucion(ms, resolucionMs(ms), 'ms');

function proyeccionVisible(runtime: RuntimeStats, grabada: boolean, proyeccion: ProyeccionMedida | null | undefined): string {
  // Un 0 es el valor inicial del contador del servidor, no una medida: no se dibuja.
  const medida_ = proyeccion === undefined ? (finito(runtime.projectionMs) ? { ms: runtime.projectionMs, origen: grabada ? 'fotograma' as const : 'vivo' as const } : null) : proyeccion;
  if (!medida_ || !finito(medida_.ms) || medida_.ms <= 0) return '';
  return medida_.origen === 'fotograma'
    ? medida('proyeccion', 'world.performance.projectionMs', 'Proyección (fotograma histórico)', proyeccionTexto(medida_.ms), 'Medida en el momento del fotograma grabado, no ahora')
    : medida('proyeccion', proyeccion ? 'api.world.performance.projectionMs' : 'world.performance.projectionMs', 'Proyección', proyeccionTexto(medida_.ms), 'Preparación de una vista', medida_.ms);
}

/** Preparación de una vista (`projectionMs`) y de dónde sale: `vivo` = lectura actual de `/api/world`; `fotograma` = la del fotograma grabado que se mira. */
export interface ProyeccionMedida { ms: number; origen: 'vivo' | 'fotograma' }

/** Medidas del servidor que esta vista sí trae, cada una una sola vez. Los pasos por segundo y las fases viven en «Motor»; el guardado y su estado, en «Salud del servidor».
 * `proyeccion`: `undefined` = la del propio `runtime` (si es una medida, > 0); `null` = no hay medida de esta vista. */
export function seccionServidor(runtime: RuntimeStats | undefined, grabada = false, proyeccion?: ProyeccionMedida | null): string {
  if (!runtime) {
    const aviso = grabada ? 'Este fotograma no contiene medidas de rendimiento.' : 'El servidor todavía no envió sus medidas de rendimiento.';
    return `<section class="stats-section"><h3>Servidor · CPU y persistencia</h3><p class="stats-empty">${aviso}</p></section>`;
  }
  // Turbo no tiene frecuencia objetivo: el 0 heredado de `tickHzObjetivo` no es «0 Hz».
  const modo = runtime.turbo === true ? 'Sin tope · turbo' : finito(runtime.tickHzObjetivo) && runtime.tickHzObjetivo > 0 ? `Objetivo ${number(runtime.tickHzObjetivo, 1)} Hz` : null;
  const tarjetas = [
    finito(runtime.stepMs) ? medida('paso', 'world.performance.stepMs', 'Paso actual', `${number(runtime.stepMs, 2)} ms`, 'Último paso') : '',
    finito(runtime.p95StepMs) ? `<article class="stat-card" data-p95 data-metrica="p95" data-fuente="world.performance.p95StepMs" data-vivo="true"><span>Paso p95</span><strong>${esc(number(runtime.p95StepMs, 2))} ms</strong><small>Ventana medida por el servidor</small></article>` : '',
    proyeccionVisible(runtime, grabada, proyeccion),
    finito(runtime.processRssMiB) ? medida('rss', 'world.performance.processRssMiB', 'Memoria del proceso', `${number(runtime.processRssMiB, 1)} MiB`, 'RSS del servidor') : '',
    finito(runtime.snapshotBytes) ? medida('instantanea', 'world.performance.snapshotBytes', 'Instantánea guardada en disco', `${number(runtime.snapshotBytes / 1024, 1)} KiB`, 'Tamaño del último guardado del mundo') : '',
    modo ? `<article class="stat-card" data-modo data-fuente="world.performance.${runtime.turbo === true ? 'turbo' : 'tickHzObjetivo'}"><span>Modo</span><strong>${esc(modo)}</strong><small>${runtime.turbo === true ? 'El bucle no espera entre pasos' : 'Ritmo pedido al servidor'}</small></article>` : '',
    // Solo un coste que de verdad bloqueó el paso; con guardado en hilo aparte, el real está en «Salud del servidor».
    finito(runtime.saveMs) && runtime.saveMs > 0 ? medida('guardado-paso', 'world.performance.saveMs', 'Guardado que bloqueó el paso', `${number(runtime.saveMs, 2)} ms`, 'Persistencia en el hilo del mundo') : '',
  ].join('');
  const guardadoAparte = runtime.guardadoEnHilo === true
    ? '<p class="stats-note" data-guardado-en-hilo>El guardado corre en un hilo aparte: su último paso, su hora y su coste están en «Salud del servidor».</p>' : '';
  return `<section class="stats-section" data-panel-servidor><div class="stats-section-heading"><h3>Servidor · CPU y persistencia</h3><span>Mediciones reales</span></div><p class="stats-note">Duración del trabajo y memoria del proceso. No representan el porcentaje de uso total de la CPU.</p><div class="stats-grid">${tarjetas}</div>${guardadoAparte}</section>${seccionFases(runtime)}`;
}

/** Cinta V33: tamaño en disco frente al tope y datos del grabador, de `/api/cinta/meta`. Sin cinta no hay bloque. */
export function seccionCinta(activa: boolean, estado: 'ok' | 'error', almacen: AlmacenCinta | null | undefined): string {
  if (!activa) return '';
  return `<section class="stats-section" data-panel-cinta><div class="stats-section-heading"><h3>Cinta del mundo</h3><span>${esc(estado === 'error' ? 'Con error' : 'Grabando')}</span></div>${renderCintaTelemetria(almacen, 'compacta')}<p class="stats-note">El desglose por nivel (n0–n4) está en la barra de la cinta, menú ⋯.</p></section>`;
}

/** Lo que pinta la pestaña Rendimiento: el motor en vivo, si cabe, y la columna del servidor. */
export interface EntradaRendimiento {
  /** Con la telemetría del motor visible (no en una grabación abierta como archivo). */
  enVivo: boolean;
  /** `.stats-scope` con el origen del estado. */
  sello: string;
  motor: VistaMotor;
  luz: LuzSalud;
  runtime: RuntimeStats | undefined;
  grabada: boolean;
  /** Proyección de esta vista (ver `seccionServidor`). */
  proyeccion?: ProyeccionMedida | null;
  /** HTML ya hecho de la cinta (`seccionCinta`) y de «Este navegador · gráficos». */
  cinta: string;
  navegador: string;
}

/** Los hijos directos de `#stats-content` en la pestaña Rendimiento: título, sello, el panel Motor (dos columnas: ritmo y fases | hilos,
 * dueños y GPU nativa) y la tercera columna con las medidas del servidor, la cinta y «Este navegador». */
export function renderRendimiento(e: EntradaRendimiento): string {
  return `${e.enVivo ? '<h3 class="detail-subtitle">Motor del servidor en vivo</h3>' : ''}${e.sello}`
    + (e.enVivo ? renderPanelMotor(e.motor, e.luz) : '')
    + `<div class="stats-columna" data-columna="servidor">${seccionServidor(e.runtime, e.grabada, e.proyeccion)}${e.cinta}${e.navegador}</div>`;
}
