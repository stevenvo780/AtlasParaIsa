/**
 * Panel «Salud del servidor» a partir de `/health`.
 * Lo obligatorio se exige entero; cada campo opcional se acepta o se descarta solo, sin inventar fechas ni ceros.
 */
import type { Salud } from '../shared/salud.js';
import type { SaludServidor } from '../shared/types.js';
import { leerGpuPercepcion } from './panel-motor.js';
import { cifraConResolucion, esc, number } from './ui-catalog.js';

/** Lo que el cliente exige de `/health` para pintar nada, más lo opcional que se pinta solo si llegó bien formado. */
export type SaludVisible = Pick<Salud, 'estado' | 'tick' | 'ticksPorSegundo' | 'gpu' | 'recargas'>
  & Partial<Pick<SaludServidor, 'segundosDesdeUltimoPaso' | 'ultimoGuardado' | 'ultimoTickGuardado' | 'ultimoGuardadoMs' | 'epoca' | 'diagnostico' | 'operacion' | 'gpuPercepcion'>>;

const estados: Record<Salud['estado'], string> = { ok: 'En marcha', degradado: 'Degradado', parado: 'Parado' };
const estadosGpu: Record<Salud['gpu'][number]['estado'], string> = { ok: '', cpu: ' → CPU', sin: ' no disponible' };
const record = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);
const noNegativo = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value) && value >= 0;
const entero = (value: unknown): value is number => noNegativo(value) && Number.isSafeInteger(value);

function esSaludVisible(value: unknown): value is SaludVisible {
  return record(value) && (value.estado === 'ok' || value.estado === 'degradado' || value.estado === 'parado')
    && entero(value.tick) && noNegativo(value.ticksPorSegundo) && entero(value.recargas)
    && Array.isArray(value.gpu) && value.gpu.every(gpu => record(gpu) && entero(gpu.dispositivo)
      && (gpu.estado === 'ok' || gpu.estado === 'cpu' || gpu.estado === 'sin'));
}

const HISTORIALES = ['cargando', 'completo', 'parcial'];
function diagnosticoValido(v: unknown): v is NonNullable<SaludVisible['diagnostico']> {
  return record(v) && entero(v.duras24h) && entero(v.blandas24h)
    && (v.ultimaViolacion === null || typeof v.ultimaViolacion === 'string') && (v.errorBitacora === null || typeof v.errorBitacora === 'string')
    && entero(v.registrosSinBitacora) && (v.historialBitacora === undefined || HISTORIALES.includes(v.historialBitacora as string));
}
/** Los campos opcionales de `/health` se aceptan uno a uno: uno mal formado se descarta y los demás siguen vivos. */
function conOpcionalesValidos(data: SaludVisible): SaludVisible {
  const bruto = data as unknown as Record<string, unknown>;
  const salida: Record<string, unknown> = { estado: data.estado, tick: data.tick, ticksPorSegundo: data.ticksPorSegundo, gpu: data.gpu, recargas: data.recargas };
  if (noNegativo(bruto.segundosDesdeUltimoPaso)) salida.segundosDesdeUltimoPaso = bruto.segundosDesdeUltimoPaso;
  // Un sello de tiempo finito <= 0 (0, -1) no es una fecha: se normaliza a `null` («sin guardado»). Un paso 0 solo se conserva si lo confirma una fecha > 0.
  const fecha = typeof bruto.ultimoGuardado === 'number' && Number.isFinite(bruto.ultimoGuardado) ? (bruto.ultimoGuardado > 0 ? bruto.ultimoGuardado : null) : bruto.ultimoGuardado;
  if (fecha === null || (typeof fecha === 'number' && fecha > 0)) salida.ultimoGuardado = fecha;
  if (entero(bruto.ultimoTickGuardado) && (bruto.ultimoTickGuardado > 0 || (typeof fecha === 'number' && fecha > 0))) salida.ultimoTickGuardado = bruto.ultimoTickGuardado;
  if (noNegativo(bruto.ultimoGuardadoMs)) salida.ultimoGuardadoMs = bruto.ultimoGuardadoMs;
  if (entero(bruto.epoca)) salida.epoca = bruto.epoca;
  if (diagnosticoValido(bruto.diagnostico)) salida.diagnostico = bruto.diagnostico;
  if (bruto.operacion === null || (record(bruto.operacion) && ['arrancando', 'guardando', 'recargando'].includes(bruto.operacion.tipo as string) && noNegativo(bruto.operacion.inicio))) salida.operacion = bruto.operacion;
  const percepcion = leerGpuPercepcion(bruto.gpuPercepcion);
  if (percepcion) salida.gpuPercepcion = percepcion;
  return salida as unknown as SaludVisible;
}

/** Lee `/health`. Un 503 con `estado: 'parado'` es un dato; otro 503 o una forma inesperada es falta de datos. */
export async function pedirSalud(session: AbortSignal): Promise<SaludVisible> {
  const response = await fetch('/health', { credentials: 'same-origin', cache: 'no-store', signal: AbortSignal.any([session, AbortSignal.timeout(8000)]) });
  if (!response.ok && response.status !== 503) throw new Error('Salud no disponible.');
  // /health usa 503 para «parado»; otros 503 (por ejemplo, del proxy) se tratan como falta de datos.
  const data: unknown = await response.json();
  if (!esSaludVisible(data) || (response.status === 503 && data.estado !== 'parado')) throw new Error('Salud con forma inesperada.');
  return conOpcionalesValidos(data);
}

/** Texto corto del indicador: «Servidor · …», o «sin datos» si aún no hay medición. */
export function etiquetaSalud(salud: SaludVisible | null): string {
  return `Servidor · ${salud ? estados[salud.estado].toLocaleLowerCase('es') : 'sin datos'}`;
}

/** ¿El «Cómputo» sale de la percepción nativa (`health.gpuPercepcion`) y no de las tarjetas del corredor (`health.gpu`)?
 * `/health` solo cuenta `MotorConfig.gpu`; con el perfil v32 esa lista llega vacía aunque la percepción corra en la GPU 0. */
export const computoUsaPercepcion = (salud: SaludVisible): boolean =>
  !salud.gpu.some(({ estado }) => estado === 'ok' || estado === 'cpu') && !!salud.gpuPercepcion?.habilitada;

/** Lista en claro las tarjetas del corredor y, si ninguna está en marcha, la percepción nativa o el respaldo en CPU. */
export function textoComputo(salud: SaludVisible): string {
  const partes = salud.gpu.map(({ dispositivo, estado }) => `GPU ${number(dispositivo)}${estadosGpu[estado]}`);
  if (!salud.gpu.some(({ estado }) => estado === 'ok' || estado === 'cpu')) {
    const g = salud.gpuPercepcion;
    if (g?.habilitada) {
      switch (g.estado) {
        case 'ok': partes.push(`GPU ${number(g.dispositivo)} · nativa (activa)`); break;
        case 'reposo': partes.push(`GPU ${number(g.dispositivo)} · nativa (reposo <${number(g.loteMinimo)})`); break;
        case 'no-compilado': partes.push('CPU (addon sin compilar)'); break;
        case 'cpu': partes.push('CPU (respaldo de la GPU nativa)'); break;
        case 'error': partes.push('CPU (error de la GPU nativa)'); break;
      }
    } else partes.push('CPU');
  }
  return partes.join(' · ');
}

const hace = (segundos: number): string => segundos < 10 ? `hace ${number(segundos, 1)} s` : segundos < 120 ? `hace ${number(segundos, 0)} s` : segundos < 7200 ? `hace ${number(segundos / 60, 0)} min` : `hace ${number(segundos / 3600, 1)} h`;
const historiales: Record<string, string> = { completo: 'completo', cargando: 'cargando', parcial: 'parcial' };
const operaciones: Record<string, string> = { arrancando: 'Arrancando', guardando: 'Guardando', recargando: 'Recargando' };

export interface OpcionesSalud {
  /** Reloj de pared en ms desde el epoch, para «hace X s» (inyectable en pruebas). */
  ahora?: number;
}

/** HTML del panel. Cada cifra sale de un campo de `/health`; un guardado ausente, nulo o no positivo no se presenta como fecha. */
export function renderPanelSalud(salud: SaludVisible | null, opciones: OpcionesSalud = {}): string {
  if (!salud) return '<section class="stats-section" data-panel-salud data-estado="sin-datos"><div class="stats-section-heading"><h3>Salud del servidor</h3><span>Sin datos</span></div><p class="stats-empty">No hay una medición disponible.</p></section>';
  const ahora = opciones.ahora ?? Date.now();
  const hecho = (etiqueta: string, valor: string, atributos: string): string => `<span ${atributos}>${esc(etiqueta)}<strong>${esc(valor)}</strong></span>`;
  const hechos: string[] = [
    hecho('Paso', number(salud.tick), 'data-metrica="tick" data-fuente="health.tick" data-vivo="true"'),
    hecho('Cómputo', textoComputo(salud), `data-fuente="${computoUsaPercepcion(salud) ? 'health.gpuPercepcion.estado' : 'health.gpu'}"`),
    hecho('Recargas', number(salud.recargas), `data-metrica="recargas" data-fuente="health.recargas"${salud.recargas === 0 ? ' data-cero-legitimo="true"' : ''}`),
  ];
  const percepcion = salud.gpuPercepcion;
  if (percepcion?.habilitada && percepcion.estado === 'ok') {
    if (percepcion.vramBytes > 0) hechos.push(hecho('VRAM de percepción', cifraConResolucion(percepcion.vramBytes / 1048576, 1, 'MiB'), 'data-fuente="health.gpuPercepcion.vramBytes" data-vivo="true"'));
    hechos.push(hecho('Lotes GPU aceptados', number(percepcion.aceptadas), `data-fuente="health.gpuPercepcion.aceptadas" data-vivo="true"${percepcion.aceptadas === 0 ? ' data-cero-legitimo="true"' : ''}`));
  }
  if (salud.epoca !== undefined) hechos.push(hecho('Época', number(salud.epoca), `data-fuente="health.epoca"${salud.epoca === 0 ? ' data-cero-legitimo="true"' : ''}`));
  if (salud.segundosDesdeUltimoPaso !== undefined) hechos.push(hecho('Último paso', hace(salud.segundosDesdeUltimoPaso), 'data-fuente="health.segundosDesdeUltimoPaso" data-vivo="true"'));
  // Guardado: paso, hora y coste salen del MISMO guardado, los tres de `/health` (nunca un coste de otro fotograma). `null`, 0 o
  // un campo ausente no son una fecha: 0 sería 1970. Un paso 0 solo se admite con una hora real.
  const guardadoReal = typeof salud.ultimoGuardado === 'number' && Number.isFinite(salud.ultimoGuardado) && salud.ultimoGuardado > 0;
  const sinGuardado = salud.ultimoGuardado === null || (typeof salud.ultimoGuardado === 'number' && salud.ultimoGuardado <= 0);
  if (guardadoReal) {
    const partes: string[] = [];
    if (salud.ultimoTickGuardado !== undefined) partes.push(`paso ${number(salud.ultimoTickGuardado)}`);
    partes.push(hace(Math.max(0, (ahora - salud.ultimoGuardado!) / 1000)));
    if (salud.ultimoGuardadoMs !== undefined && salud.ultimoGuardadoMs > 0) partes.push(cifraConResolucion(salud.ultimoGuardadoMs, 0, 'ms'));
    hechos.push(hecho('Último guardado', partes.join(' · '), 'data-metrica="guardado" data-fuente="health.ultimoGuardado" data-vivo="true"'));
  } else if (sinGuardado) hechos.push(hecho('Último guardado', 'Sin guardado todavía', 'data-metrica="guardado" data-fuente="health.ultimoGuardado"'));
  else if (salud.ultimoTickGuardado !== undefined && salud.ultimoTickGuardado > 0) hechos.push(hecho('Último guardado', `paso ${number(salud.ultimoTickGuardado)}`, 'data-metrica="guardado" data-fuente="health.ultimoTickGuardado" data-vivo="true"'));
  if (salud.operacion) hechos.push(hecho('Operación en curso', `${operaciones[salud.operacion.tipo] ?? salud.operacion.tipo} ${hace(Math.max(0, (ahora - salud.operacion.inicio) / 1000))}`, 'data-fuente="health.operacion" data-vivo="true"'));
  const d = salud.diagnostico;
  const diagnostico = d ? `<div class="stats-section-heading"><h3>Diagnóstico · últimas 24 h</h3><span data-fuente="health.diagnostico.historialBitacora">${d.historialBitacora ? `Bitácora ${esc(historiales[d.historialBitacora] ?? d.historialBitacora)}` : 'Bitácora sin dato'}</span></div><div class="stats-facts" data-salud-diagnostico>`
    + hecho('Violaciones graves', number(d.duras24h), `data-fuente="health.diagnostico.duras24h"${d.duras24h === 0 ? ' data-cero-legitimo="true"' : ''}`)
    + hecho('Avisos leves', number(d.blandas24h), `data-fuente="health.diagnostico.blandas24h"${d.blandas24h === 0 ? ' data-cero-legitimo="true"' : ''}`)
    + (d.registrosSinBitacora > 0 ? hecho('Registros sin bitácora', number(d.registrosSinBitacora), 'data-fuente="health.diagnostico.registrosSinBitacora"') : '')
    + (d.ultimaViolacion ? hecho('Última violación', d.ultimaViolacion, 'data-fuente="health.diagnostico.ultimaViolacion"') : '')
    + (d.errorBitacora ? hecho('Error de la bitácora', d.errorBitacora, 'data-fuente="health.diagnostico.errorBitacora"') : '')
    + '</div>' : '';
  return `<section class="stats-section" data-panel-salud data-estado="${salud.estado}"><div class="stats-section-heading"><h3>Salud del servidor</h3><span>${estados[salud.estado]}</span></div><div class="stats-facts">${hechos.join('')}</div>${diagnostico}</section>`;
}
