/**
 * Panel «Motor» y luz del motor en el indicador de salud (V23, carril V1).
 *
 * La fuente es `TelemetriaMotor` (world/motor/contratos.ts), que el servidor sirve en `RUTA_MOTOR`. Mientras esa ruta no
 * exista, el panel dibuja lo que ya llega: el ritmo y las fases del paso (`WorldView.performance`) y las tarjetas y
 * recargas de `/health`. Lo que ninguna de las dos fuentes trae se dice «sin dato»; nunca se dibuja como cero.
 */
import type { TelemetriaGpuPercepcion, TelemetriaMotor } from '../world/motor/contratos.js';
import type { RuntimeStats } from '../shared/types.js';
import type { SaludVisible } from './salud-view.js';
import { fasesMedidas } from './rendimiento-view.js';
import { cifraConResolucion, esc, number } from './ui-catalog.js';

/** Ruta de `TelemetriaMotor`. 204: paso heredado, sin motor; 404: un servidor anterior sin la ruta. Ninguno se reintenta. */
export const RUTA_MOTOR = '/api/motor';
const TICKS_POR_DIA = 2400;

/** `TelemetriaMotor` tal como cruza en JSON: la ocupación por hilo llega como lista. */
export type TelemetriaRecibida = Omit<TelemetriaMotor, 'ocupacion'> & { ocupacion: number[] };

const finito = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const noNegativo = (v: unknown): v is number => finito(v) && v >= 0;
const listaDe = <T>(v: unknown, es: (x: unknown) => x is T): v is T[] => Array.isArray(v) && v.every(es);
const estadoTarjeta = (v: unknown): v is 'ok' | 'cpu' | 'sin' => v === 'ok' || v === 'cpu' || v === 'sin';
const FASES_MOTOR = [['F0', 'Coordinación'], ['eco', 'Ecología'], ['percibir', 'Percibir'], ['actuar', 'Actuar'], ['aplicar', 'Aplicar']] as const;

/** Acepta solo una telemetría completa y coherente (una tarjeta por posición en las tres listas). */
export function leerTelemetria(data: unknown): TelemetriaRecibida | null {
  if (typeof data !== 'object' || data === null) return null;
  const t = data as Record<string, unknown>;
  const fases = t.faseMs as Record<string, unknown> | undefined;
  const escalares = ['tick', 'hz', 'diasPorMinuto', 'hilos', 'desequilibrio', 'esperaBarreraMs', 'intentos', 'rechazados', 'migraciones', 'fotogramasSaltados'];
  if (!escalares.every(k => noNegativo(t[k]))) return null;
  if (typeof fases !== 'object' || fases === null || !FASES_MOTOR.every(([k]) => noNegativo(fases[k]))) return null;
  if (!listaDe(t.ocupacion, noNegativo) || !listaDe(t.gpuMs, noNegativo) || !listaDe(t.gpuBytes, noNegativo) || !listaDe(t.gpuEstado, estadoTarjeta)) return null;
  if (t.gpuMs.length !== t.gpuEstado.length || t.gpuBytes.length !== t.gpuEstado.length) return null;
  // V34: un campo accesorio mal formado no cuesta la lectura entera: se descarta solo esa parte.
  if (t.gpuPercepcion !== undefined && !leerGpuPercepcion(t.gpuPercepcion)) { const { gpuPercepcion: _mala, ...resto } = t; return resto as unknown as TelemetriaRecibida; }
  return data as TelemetriaRecibida;
}

const ESTADOS_PERCEPCION: readonly string[] = ['ok', 'reposo', 'cpu', 'no-compilado', 'error'];
const CAMPOS_PERCEPCION = ['dispositivo', 'loteMinimo', 'duenosActivos', 'aperturas', 'aceptadas', 'rechazadas', 'respaldos', 'vramBytes', 'cudaMs', 'paredMs'] as const;
/** La percepción V32 nativa tal como la publica el servidor, o `undefined` si falta o viene mal formada (nunca se inventa). */
export function leerGpuPercepcion(v: unknown): TelemetriaGpuPercepcion | undefined {
  if (typeof v !== 'object' || v === null) return undefined;
  const g = v as Record<string, unknown>;
  if (typeof g.habilitada !== 'boolean' || typeof g.addonCargado !== 'boolean' || typeof g.estado !== 'string' || !ESTADOS_PERCEPCION.includes(g.estado)) return undefined;
  if (!CAMPOS_PERCEPCION.every(k => noNegativo(g[k]))) return undefined;
  return v as TelemetriaGpuPercepcion;
}

/** Estado de la percepción nativa en claro. */
export function textoGpuPercepcion(g: TelemetriaGpuPercepcion): string {
  switch (g.estado) {
    case 'ok': return `Activa en GPU ${number(g.dispositivo)}`;
    case 'reposo': return `En reposo · umbral ${number(g.loteMinimo)} actores/dueño`;
    case 'cpu': return 'Respaldo CPU';
    case 'no-compilado': return 'Addon no compilado';
    case 'error': return 'Error GPU (en respaldo CPU)';
  }
}

/** Coste de una fase del paso, en ms. */
export interface FaseMotor { clave: string; etiqueta: string; ms: number }
/** Tarjeta del corredor. `ms` y `mib` en null son «sin dato», no cero. */
export interface TarjetaMotor { dispositivo: number; estado: 'ok' | 'cpu' | 'sin'; ms: number | null; mib: number | null }

/** Lo que dibuja el panel, con `null` para «sin dato». */
export interface VistaMotor {
  fuente: 'motor' | 'paso' | 'nada';
  tick: number | null; hz: number | null; hzObjetivo: number | null; diasPorMinuto: number | null;
  /** Pasos entre lo que se mira en la cinta y el presente del mundo; null fuera de la cinta. */
  retraso: number | null;
  /** Ruta del dato de `hz` en la API (`data-fuente`). */
  hzFuente: string;
  /** Percepción V32 nativa (addon CUDA), independiente de las tarjetas del corredor. null = el servidor no la informa. */
  gpuPercepcion: TelemetriaGpuPercepcion | null;
  /** De qué ruta salió `gpuPercepcion` (`data-fuente` exacto): la telemetría del motor o `/health`. */
  gpuFuente: 'motor.gpuPercepcion' | 'health.gpuPercepcion';
  hilos: number | null; ocupacion: number[] | null; ocupacionMedia: number | null; desequilibrio: number | null; esperaBarreraMs: number | null;
  fases: FaseMotor[];
  tarjetas: TarjetaMotor[];
  tarjetasConocidas: boolean;
  intentos: number | null; rechazados: number | null; migraciones: number | null; saltados: number | null;
  recargas: number | null; servidor: SaludVisible['estado'] | null;
}

/** Elige la fuente (`motor`, si no `paso`, si no `nada`) y deja en null lo que ninguna trae. */
export function vistaMotor(t: TelemetriaRecibida | null, salud: SaludVisible | null, paso: RuntimeStats | undefined, retraso: number | null = null): VistaMotor {
  const servidor = salud?.estado ?? null, recargas = salud?.recargas ?? null;
  if (t) {
    const media = t.ocupacion.length ? t.ocupacion.reduce((a, b) => a + b, 0) / t.ocupacion.length : null;
    const propia = leerGpuPercepcion(t.gpuPercepcion);
    return {
      fuente: 'motor', hzFuente: 'motor.hz', gpuPercepcion: propia ?? leerGpuPercepcion(salud?.gpuPercepcion) ?? null, gpuFuente: propia ? 'motor.gpuPercepcion' : 'health.gpuPercepcion',
      tick: t.tick, hz: t.hz, hzObjetivo: finito(paso?.tickHzObjetivo) ? paso.tickHzObjetivo : null, diasPorMinuto: t.diasPorMinuto, retraso,
      hilos: t.hilos, ocupacion: t.ocupacion, ocupacionMedia: media, desequilibrio: t.desequilibrio, esperaBarreraMs: t.esperaBarreraMs,
      fases: FASES_MOTOR.map(([clave, etiqueta]) => ({ clave, etiqueta, ms: t.faseMs[clave] })),
      // `gpuEstado` sigue el orden de `MotorConfig.gpu`; /health nombra cada tarjeta por su índice CUDA en ese mismo orden.
      tarjetas: t.gpuEstado.map((estado, i) => ({ dispositivo: salud?.gpu.length === t.gpuEstado.length ? salud.gpu[i]!.dispositivo : i, estado, ms: t.gpuMs[i]!, mib: t.gpuBytes[i]! / 1048576 })),
      tarjetasConocidas: true,
      intentos: t.intentos, rechazados: t.rechazados, migraciones: t.migraciones, saltados: t.fotogramasSaltados, recargas, servidor,
    };
  }
  if (!paso && !salud) return { fuente: 'nada', hzFuente: 'motor.hz', gpuPercepcion: null, gpuFuente: 'health.gpuPercepcion', tick: null, hz: null, hzObjetivo: null, diasPorMinuto: null, retraso, hilos: null, ocupacion: null, ocupacionMedia: null, desequilibrio: null, esperaBarreraMs: null, fases: [], tarjetas: [], tarjetasConocidas: false, intentos: null, rechazados: null, migraciones: null, saltados: null, recargas, servidor };
  const hz = finito(paso?.tickHz) ? paso.tickHz : salud ? salud.ticksPorSegundo : null;
  return {
    fuente: 'paso', hzFuente: finito(paso?.tickHz) ? 'world.performance.tickHz' : 'health.ticksPorSegundo', gpuPercepcion: leerGpuPercepcion(salud?.gpuPercepcion) ?? null, gpuFuente: 'health.gpuPercepcion',
    tick: salud?.tick ?? null, hz, hzObjetivo: finito(paso?.tickHzObjetivo) ? paso.tickHzObjetivo : null,
    diasPorMinuto: hz === null ? null : hz * 60 / TICKS_POR_DIA, retraso,
    hilos: null, ocupacion: null, ocupacionMedia: finito(paso?.ocupacionWorkers) ? paso.ocupacionWorkers : null, desequilibrio: null,
    esperaBarreraMs: finito(paso?.tiempoBarreraMs) ? paso.tiempoBarreraMs : null,
    fases: fasesMedidas(paso)?.fases.map(f => ({ clave: f.clave, etiqueta: f.etiqueta, ms: f.ms })) ?? [],
    tarjetas: (salud?.gpu ?? []).map(g => ({ dispositivo: g.dispositivo, estado: g.estado, ms: null, mib: null })),
    tarjetasConocidas: salud !== null,
    intentos: null, rechazados: null, migraciones: null, saltados: null, recargas, servidor,
  };
}

/** Semáforo compartido por las luces de Motor y de Materia. */
export type EstadoSalud = 'sano' | 'atencion' | 'grave' | 'sin-dato';
/** Lectura de una luz: estado, valor corto y motivo en claro. */
export interface LuzSalud { estado: EstadoSalud; valor: string; motivo: string }

/** Luz del motor: grave si el servidor se paró o no avanza; atención si se degradó, una tarjeta cayó a CPU, saltó
 * fotogramas desde la lectura anterior o va por debajo del ritmo pedido. */
export function luzMotor(v: VistaMotor, saltadosAntes: number | null = null): LuzSalud {
  if (v.fuente === 'nada' || v.hz === null) return { estado: 'sin-dato', valor: 'sin dato', motivo: 'Sin medidas del motor todavía.' };
  const valor = `${number(v.hz, v.hz < 10 ? 1 : 0)} Hz`;
  if (v.servidor === 'parado' || v.hz === 0) return { estado: 'grave', valor, motivo: v.servidor === 'parado' ? 'El servidor está parado.' : 'El mundo no avanza.' };
  const avisos: string[] = [];
  if (v.servidor === 'degradado') avisos.push('el servidor está degradado');
  const enCpu = v.tarjetas.filter(t => t.estado === 'cpu').length;
  if (enCpu) avisos.push(`${number(enCpu)} ${enCpu === 1 ? 'tarjeta cayó' : 'tarjetas cayeron'} a CPU`);
  if (v.saltados !== null && saltadosAntes !== null && v.saltados > saltadosAntes) avisos.push(`saltó ${number(v.saltados - saltadosAntes)} fotogramas desde la última lectura`);
  if (v.hzObjetivo !== null && v.hz < v.hzObjetivo * .9) avisos.push(`va a ${valor} de ${number(v.hzObjetivo, 1)} Hz pedidos`);
  const dias = v.diasPorMinuto === null ? '' : ` Un minuto real son ${number(v.diasPorMinuto, 2)} días del mundo.`;
  return avisos.length ? { estado: 'atencion', valor, motivo: `Atención: ${avisos.join('; ')}.${dias}` } : { estado: 'sano', valor, motivo: `Motor sano.${dias}` };
}

const sinDato = '<em class="sin-dato">sin dato</em>';
const cifra = (v: number | null, digits = 0, unidad = ''): string => v === null ? sinDato : esc(`${number(v, digits)}${unidad}`);
/** 8 escalones: la barra de cada hilo es una pila de píxeles, y una lectura que apenas cambia no rehace el HTML. */
const escalon = (o: number): number => Math.round(Math.max(0, Math.min(1, o)) * 8);
const COLORES_FASE = ['#486750', '#b07a3c', '#5f8fa3', '#a5584a', '#8c8a4a', '#6f5f8f', '#4f7f6a', '#c29a4b', '#7c6a58', '#3f6f8a', '#9a6b7c', '#6c7d45', '#8a5a3c'];

function cabecera(v: VistaMotor): string {
  const fuente = v.fuente === 'motor' ? 'Telemetría del motor' : v.fuente === 'paso' ? 'Medidas del paso y del servidor' : 'Sin medidas';
  return `<div class="stats-section-heading"><h3>Motor</h3><span>${esc(fuente)}${v.tick === null ? '' : ` · paso ${esc(number(v.tick))}`}</span></div>`;
}

function ritmo(v: VistaMotor): string {
  const retraso = v.retraso === null ? '<span>Lo que miras<strong>en vivo</strong></span>'
    : `<span data-motor-retraso="${v.retraso}" data-fuente="dvr.retraso" data-vivo="true">Lo que miras<strong>${v.retraso <= 0 ? 'en el presente' : esc(`${number(v.retraso / TICKS_POR_DIA, 2)} días atrás`)}</strong></span>`;
  const diasFuente = v.fuente === 'motor' ? 'motor.diasPorMinuto' : v.hzFuente;
  return `<div class="motor-ritmo telemetry-facts"><span data-motor-hz data-metrica="hz" data-fuente="${esc(v.hzFuente)}" data-vivo="true">Pasos por segundo<strong>${cifra(v.hz, 1)}</strong></span><span data-motor-dias data-fuente="${esc(diasFuente)}" data-vivo="true">Días del mundo por minuto<strong>${cifra(v.diasPorMinuto, 2)}</strong></span>${retraso}</div>`;
}

function hilos(v: VistaMotor): string {
  const porcentaje = (o: number): string => cifraConResolucion(o * 100, 0, '%');
  const porcentajeHtml = (o: number): string => o === 0 ? '<span data-cero-legitimo="true">0 %</span>' : esc(porcentaje(o));
  const espera = v.esperaBarreraMs === null ? null : esc(cifraConResolucion(v.esperaBarreraMs, 2, 'ms'));
  const ceroEspera = v.esperaBarreraMs === 0 ? ' data-cero-legitimo="true"' : '';
  if (!v.ocupacion?.length) {
    return `<div class="motor-bloque" data-motor-hilos="media"><h4 class="detail-subtitle">Hilos</h4><p class="stats-note">${v.ocupacionMedia === null ? 'El servidor aún no publica la ocupación por hilo.' : `<span data-fuente="world.performance.ocupacionWorkers" data-vivo="true">Ocupación media de los hilos de trabajo: <strong>${porcentajeHtml(v.ocupacionMedia)}</strong>.</span> El reparto por hilo llega con la telemetría del motor.`}${espera === null ? '' : ` <span data-fuente="world.performance.tiempoBarreraMs" data-vivo="true"${ceroEspera}>Espera de barrera: ${espera}.</span>`}</p></div>`;
  }
  const ocupacion = v.ocupacion, media = v.ocupacionMedia ?? 0;
  const min = ocupacion.reduce((a, b) => Math.min(a, b), Infinity), max = ocupacion.reduce((a, b) => Math.max(a, b), -Infinity);
  const barras = ocupacion.map((o, i) => `<span class="motor-hilo" style="--o:${escalon(o)}" title="Hilo ${i} · ${esc(porcentaje(o))}"></span>`).join('');
  const escala = `Ocupación de ${ocupacion.length} hilos: media ${porcentaje(media)}, de ${porcentaje(min)} a ${porcentaje(max)}`;
  return `<div class="motor-bloque" data-motor-hilos="${ocupacion.length}"><h4 class="detail-subtitle">${esc(number(v.hilos ?? ocupacion.length))} hilos</h4><div class="motor-hilos" data-fuente="motor.ocupacion" data-vivo="true" role="img" aria-label="${esc(escala)}">${barras}</div><p class="stats-note"><span data-fuente="motor.ocupacion" data-vivo="true">Media ${porcentajeHtml(media)} · de ${porcentajeHtml(min)} a ${porcentajeHtml(max)}</span> · <span data-fuente="motor.desequilibrio" data-vivo="true">desequilibrio ${cifra(v.desequilibrio, 2)}</span>${espera === null ? '' : ` · <span data-fuente="motor.esperaBarreraMs" data-vivo="true"${ceroEspera}>espera de barrera ${espera}</span>`}.</p></div>`;
}

function fases(v: VistaMotor): string {
  const total = v.fases.reduce((a, f) => a + f.ms, 0);
  if (!v.fases.length) return '<div class="motor-bloque" data-motor-fases="0"><h4 class="detail-subtitle">Coste por fase</h4><p class="stats-note">El servidor todavía no informó el coste por fase.</p></div>';
  const parte = (ms: number): number => total > 0 ? ms / total : 0;
  const base = v.fuente === 'motor' ? 'motor.faseMs' : 'world.performance.fases';
  const tiempo = (ms: number): string => cifraConResolucion(ms, 2, 'ms');
  const cuota = (ms: number): string => cifraConResolucion(parte(ms) * 100, 0, '%');
  const barra = v.fases.map((f, i) => `<span style="flex:${parte(f.ms).toFixed(4)} 1 0;background:${COLORES_FASE[i % COLORES_FASE.length]}" title="${esc(`${f.etiqueta} · ${tiempo(f.ms)}`)}"></span>`).join('');
  const filas = v.fases.map((f, i) => {
    const cero = f.ms === 0 ? ' data-cero-legitimo="true"' : '';
    return `<li data-fase="${esc(f.clave)}" data-fuente="${esc(`${base}.${f.clave}`)}" data-vivo="true"><i style="background:${COLORES_FASE[i % COLORES_FASE.length]}" aria-hidden="true"></i>${esc(f.etiqueta)}<strong${cero}>${esc(tiempo(f.ms))}</strong>${total > 0 ? `<small${cero}>${esc(cuota(f.ms))}</small>` : ''}</li>`;
  }).join('');
  return `<div class="motor-bloque" data-motor-fases="${v.fases.length}"><h4 class="detail-subtitle">Coste por fase${total > 0 ? ` · ${esc(tiempo(total))}` : ''}</h4>${total > 0 ? `<div class="motor-fases-barra" role="img" aria-label="${esc(v.fases.map(f => `${f.etiqueta} ${cuota(f.ms)}`).join(' · '))}">${barra}</div>` : ''}<ul class="motor-fases">${filas}</ul></div>`;
}

const estadosTarjeta: Record<TarjetaMotor['estado'], string> = { ok: 'Activa', cpu: 'Caída a CPU', sin: 'No disponible' };
function tarjetas(v: VistaMotor): string {
  // V34: con la percepción nativa activada la tarjeta real es la de abajo; «cero tarjetas» describiría solo el corredor.
  if (!v.tarjetas.length && v.gpuPercepcion?.habilitada) return '';
  if (!v.tarjetas.length) return `<div class="motor-bloque" data-motor-tarjetas="${v.tarjetasConocidas ? '0' : 'sin-dato'}"><h4 class="detail-subtitle">Tarjetas</h4><p class="stats-note">${v.tarjetasConocidas ? 'El servidor informó cero tarjetas.' : `Tarjetas ${sinDato}.`}</p></div>`;
  const filas = v.tarjetas.map(t => `<article class="motor-tarjeta" data-estado="${t.estado}"><strong>GPU ${esc(number(t.dispositivo))}</strong><span class="detail-badge">${esc(estadosTarjeta[t.estado])}</span><small>${t.ms === null ? `tiempo ${sinDato}` : esc(`${number(t.ms, 2)} ms por paso`)} · ${t.mib === null ? `memoria ${sinDato}` : esc(`${number(t.mib, 1)} MiB`)}</small></article>`).join('');
  return `<div class="motor-bloque" data-motor-tarjetas="${v.tarjetas.length}"><h4 class="detail-subtitle">Tarjetas</h4><div class="motor-tarjetas">${filas}</div></div>`;
}

/** Tarjeta «Percepción GPU nativa (V32)»: solo con la percepción habilitada; cada dato sale de `gpuPercepcion` y un tiempo o una
 * memoria en cero (sin despachos aceptados, sin addon) no se dibuja como medida. */
function gpuNativa(v: VistaMotor): string {
  const g = v.gpuPercepcion;
  if (!g?.habilitada) return '';
  const base = v.gpuFuente;
  const dato = (etiqueta: string, ruta: string, valor: string, vivo: boolean, cero = false): string =>
    `<span data-fuente="${base}.${ruta}"${vivo ? ' data-vivo="true"' : ''}${cero ? ' data-cero-legitimo="true"' : ''}>${esc(etiqueta)}<strong>${esc(valor)}</strong></span>`;
  const contador = (etiqueta: string, ruta: 'aperturas' | 'aceptadas' | 'rechazadas' | 'respaldos'): string => dato(etiqueta, ruta, number(g[ruta]), true, g[ruta] === 0);
  const filas = [
    dato('Addon cargado', 'addonCargado', g.addonCargado ? 'Sí' : 'No', false),
    dato('Lote mínimo', 'loteMinimo', `${number(g.loteMinimo)} actores/dueño`, false),
    dato('Dueños activos', 'duenosActivos', number(g.duenosActivos), true, g.duenosActivos === 0),
    ...(g.vramBytes > 0 ? [dato('VRAM', 'vramBytes', cifraConResolucion(g.vramBytes / 1048576, 1, 'MiB'), true)] : []),
    contador('Aperturas', 'aperturas'), contador('Aceptadas', 'aceptadas'), contador('Rechazadas', 'rechazadas'), contador('Respaldos a CPU', 'respaldos'),
    ...(g.paredMs > 0 ? [dato('Tiempo de pared', 'paredMs', cifraConResolucion(g.paredMs, 1, 'ms'), true)] : []),
    ...(g.cudaMs > 0 ? [dato('Tiempo CUDA', 'cudaMs', cifraConResolucion(g.cudaMs, 1, 'ms'), true)] : []),
  ].join('');
  const sinDespachos = g.aceptadas === 0 ? '<p class="stats-note" data-gpu-sin-despachos>Todavía no hubo despachos aceptados: no hay tiempos que mostrar.</p>' : '';
  return `<div class="motor-bloque" data-motor-gpu-percepcion data-estado="${esc(g.estado)}"><h4 class="detail-subtitle">Percepción GPU nativa (V32)</h4><article class="motor-tarjeta" data-estado="${esc(g.estado)}" data-fuente="${base}.estado" data-vivo="true"><strong>GPU ${esc(number(g.dispositivo))}</strong><span class="detail-badge">${esc(textoGpuPercepcion(g))}</span></article><div class="telemetry-facts">${filas}</div>${sinDespachos}</div>`;
}

function frasesReparto(v: Pick<VistaMotor, 'desequilibrio' | 'migraciones' | 'intentos' | 'rechazados'>): { texto: string; cero?: boolean }[] {
  const partes: { texto: string; cero?: boolean }[] = [];
  if (v.desequilibrio !== null) partes.push({ texto: v.desequilibrio < .1 ? 'Los hilos trabajan casi por igual.' : `El hilo más cargado pasa un ${number(v.desequilibrio * 100)} % de la media: el reparto por tiempo de pared aún no lo iguala.` });
  if (v.migraciones !== null) partes.push({ texto: v.migraciones === 0 ? 'Ninguna página cambió de dueño.' : `${number(v.migraciones)} ${v.migraciones === 1 ? 'página cambió' : 'páginas cambiaron'} de dueño para repartir la carga.` });
  if (v.intentos !== null && v.rechazados !== null) partes.push(v.intentos === 0 ? { texto: 'Aún no hubo intentos entre dueños.' } : {
    texto: `${number(v.rechazados)} de ${number(v.intentos)} intentos entre dueños fueron rechazados (${cifraConResolucion(v.rechazados / v.intentos * 100, 1, '%')}).`,
    cero: v.rechazados === 0,
  });
  return partes;
}

/** Qué dicen en claro el desequilibrio, las migraciones y los intentos; null si el motor no los informa. */
export function lecturaReparto(v: Pick<VistaMotor, 'desequilibrio' | 'migraciones' | 'intentos' | 'rechazados'>): string | null {
  return frasesReparto(v).map(p => p.texto).join(' ') || null;
}

function trafico(v: VistaMotor): string {
  const rechazo = v.intentos && v.rechazados !== null ? ` <small>(${esc(cifraConResolucion(v.rechazados / v.intentos * 100, 1, '%'))})</small>` : '';
  const lectura = frasesReparto(v).map(({ texto, cero }) => cero ? `<span data-cero-legitimo="true">${esc(texto)}</span>` : esc(texto)).join(' ');
  const enCpu = v.tarjetas.filter(t => t.estado === 'cpu').length;
  // Un contador que puede valer 0 en un servidor sano lo dice (`data-cero-legitimo`); lo que el servidor no informa no se dibuja.
  const cero = (n: number | null): string => n === 0 ? ' data-cero-legitimo="true"' : '';
  const fuente = v.fuente === 'motor';
  const dato = (visible: boolean, html: string): string => visible ? html : '';
  return `<div class="motor-bloque" data-motor-trafico><h4 class="detail-subtitle">Intentos entre dueños y fallos recuperados</h4><div class="telemetry-facts">`
    + dato(fuente && v.intentos !== null, `<span data-fuente="motor.intentos" data-vivo="true"${cero(v.intentos)}>Intentos entre dueños<strong>${cifra(v.intentos)}</strong></span>`)
    + dato(fuente && v.rechazados !== null, `<span data-fuente="motor.rechazados" data-vivo="true"${cero(v.rechazados)}>Rechazados<strong>${cifra(v.rechazados)}${rechazo}</strong></span>`)
    + dato(fuente && v.migraciones !== null, `<span data-fuente="motor.migraciones" data-vivo="true"${cero(v.migraciones)}>Migraciones<strong>${cifra(v.migraciones)}</strong></span>`)
    + dato(fuente && v.saltados !== null, `<span data-motor-saltados data-fuente="motor.fotogramasSaltados" data-vivo="true"${cero(v.saltados)}>Fotogramas saltados<strong>${cifra(v.saltados)}</strong></span>`)
    + dato(v.tarjetas.length > 0, `<span data-fuente="${fuente ? 'motor.gpuEstado' : 'health.gpu'}"${cero(enCpu)}>Tarjetas en respaldo de CPU<strong>${esc(number(enCpu))}</strong></span>`)
    + '</div>' + (lectura ? `<p class="stats-note" data-motor-lectura>${lectura}</p>` : '') + '<p class="stats-note">Un fallo de tarjeta se recalcula en CPU en el mismo paso; un fallo del paso recarga el último guardado y el mundo sigue.</p></div>';
}

/** El panel «Motor». En Modo Consola ocupa dos columnas de Rendimiento y dentro se parte en dos: a la izquierda el ritmo y el coste real
 * por fase; a la derecha los hilos y dueños, las tarjetas y la percepción GPU nativa.
 * Sigue siendo UNA sola sección `[data-panel-motor]`: el ancla «Motor» de Mundo y las pruebas de pantalla la buscan por ese atributo. */
export function renderPanelMotor(v: VistaMotor, luz: LuzSalud): string {
  return `<section class="stats-section motor-panel motor-doble" data-panel-motor data-fuente="${v.fuente}" data-estado="${luz.estado}">${cabecera(v)}<p class="motor-luz" data-estado="${luz.estado}">${esc(luz.motivo)}</p>`
    + `<div class="motor-columnas"><div class="motor-col" data-columna="ritmo">${ritmo(v)}${fases(v)}</div>`
    + `<div class="motor-col" data-columna="hilos">${hilos(v)}${tarjetas(v)}${gpuNativa(v)}${trafico(v)}</div></div></section>`;
}

/** Firma de lo que se ve, redondeado como se dibuja: el ruido de una lectura a otra no rehace el panel. */
export function firmaMotor(v: VistaMotor, luz: LuzSalud): string {
  const como = (x: number | null, escala: number): number | null => x === null ? null : Math.round(x * escala);
  const g = v.gpuPercepcion;
  return JSON.stringify([v.fuente, v.tick, como(v.hz, 10), como(v.diasPorMinuto, 100), v.retraso, v.hilos, v.ocupacion?.map(escalon), como(v.ocupacionMedia, 100), como(v.desequilibrio, 100), como(v.esperaBarreraMs, 100),
    v.fases.map(f => [f.clave, Math.round(f.ms * 100)]), v.tarjetasConocidas, v.tarjetas.map(t => [t.dispositivo, t.estado, como(t.ms, 100), como(t.mib, 10)]), v.intentos, v.rechazados, v.migraciones, v.saltados, v.recargas, v.servidor, luz.estado, luz.motivo,
    g && [g.habilitada, g.vramBytes > 0, g.paredMs > 0, g.cudaMs > 0, v.gpuFuente, g.addonCargado, g.estado, g.dispositivo, g.loteMinimo, g.duenosActivos, g.aperturas, g.aceptadas, g.rechazadas, g.respaldos, como(g.vramBytes, 1 / 104857.6), como(g.paredMs, 10), como(g.cudaMs, 10)]]);
}

/** Lectura de `RUTA_MOTOR`: 404 significa que este servidor aún no la sirve (no es un fallo que reintentar). */
export async function pedirTelemetria(session: AbortSignal): Promise<TelemetriaRecibida | 'sin-ruta'> {
  const response = await fetch(RUTA_MOTOR, { credentials: 'same-origin', cache: 'no-store', signal: AbortSignal.any([session, AbortSignal.timeout(8000)]) });
  // 204: el servidor no usa el motor (paso heredado); 404: un servidor anterior sin la ruta.
  if (response.status === 204 || response.status === 404) return 'sin-ruta';
  if (!response.ok) throw new Error('Telemetría del motor no disponible.');
  const t = leerTelemetria(await response.json());
  if (!t) throw new Error('Telemetría del motor con forma inesperada.');
  return t;
}
