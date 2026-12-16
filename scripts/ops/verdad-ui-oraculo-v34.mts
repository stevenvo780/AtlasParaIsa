/**
 * Oráculo de la puerta V34: lee en paralelo `/health`, `/api/motor`, `/api/cinta/meta`, `/api/world` y `/api/whispers`.
 * `auditarFuentes` contrasta las marcas `data-fuente` del DOM con esas respuestas y con el fotograma de `/api/cinta/chunk`.
 * No escribe ficheros ni tiene CLI; lo importa `puerta-verdad-ui-v34.mts`.
 */
import type { APIRequestContext } from '@playwright/test';
import type { ChunkResp, CintaMeta, Nivel } from '../../src/shared/cinta.js';
import type { SaludServidor, Viewport, WorldView } from '../../src/shared/types.js';
import type { DivineWhisper } from '../../src/shared/worldmap.js';
import type { TelemetriaGpuPercepcion, TelemetriaMotor } from '../../src/world/motor/contratos.js';

type MotorJson = Omit<TelemetriaMotor, 'ocupacion'> & { ocupacion: number[] };
type HealthJson = SaludServidor & { status?: string; respaldo?: unknown };
export type RutaOraculo = '/health' | '/api/motor' | '/api/cinta/meta' | '/api/world' | '/api/whispers';
type EstadoSusurro = DivineWhisper['status'];
type ConteoSusurros = { tick: number; conteos: Record<EstadoSusurro | 'total', number> };
const ESTADOS_SUSURRO = ['latent', 'heard', 'fulfilled', 'faded'] as const satisfies readonly EstadoSusurro[];
export const FRESCURA_ORACULO = {
  // Edad máxima respecto de capturaEn, también en las marcas data-vivo="true".
  muestrasNavegadorMs: {
    '/health': 15_000,
    '/api/motor': 15_000,
    '/api/cinta/meta': 18_000,
    '/api/world': 15_000,
    '/api/whispers': null,
  } satisfies Record<RutaOraculo, number | null>,
  pulsosDvrMs: 2_500,
  marcasVivas: 'Las muestras deben preceder a capturaEn y cumplir la ventana de su ruta. También se contrastan las peticiones independientes que enmarcan la captura. Proyección exige la respuesta recibida por el navegador; Susurros conserva el registro con su propio paso, sin límite de edad.',
};

export interface MarcaFuente {
  fuente: string;
  texto: string;
  valor?: string;
  cero: boolean;
  vivo: boolean;
  atributos?: Record<string, string>;
}

export interface EvidenciaUI {
  tomadaDesde: number;
  tomadaHasta: number;
  health: HealthJson;
  motor: MotorJson | null;
  cinta: CintaMeta | null;
  world: WorldView;
  whispers: ConteoSusurros;
}

/** Respuesta real recibida por el navegador, con la hora de recepción en ms. */
export interface MuestraCliente {
  ruta: RutaOraculo;
  cuerpo: unknown;
  en: number;
}

export interface ContextoOraculo {
  etiqueta?: string;
  vista?: string;
  historico?: boolean;
  fotograma?: WorldView;
  tickVisto?: number;
  /** Cabezal del reproductor, distinto del tick del fotograma finalmente pintado. */
  tickReproductor?: number;
  tickCabeza?: number;
  pulsosDvr?: readonly { en: number; cabeza: number; fotograma: number }[];
  capturadaEn?: number;
  muestras?: readonly MuestraCliente[];
  /** Recuento del búfer del navegador, deduplicado por id antes de pasarlo. */
  cronicaCare?: number;
}

export interface Ignorado {
  fuente: string;
  motivo: string;
}

export interface ResultadoOraculo {
  errores: string[];
  observados: string[];
  ignorados: Ignorado[];
  esperados: string[];
}

type Peticiones = Pick<APIRequestContext, 'get'>;
const esRegistro = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);
const finito = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value);
const natural = (value: unknown): value is number => finito(value) && Number.isSafeInteger(value) && value >= 0;
const normalizar = (value: string): string => value.trim().replace(/\s+/g, ' ');
const numero = (n: number, decimales = 0): string => n.toLocaleString('es-CO', { maximumFractionDigits: decimales });
const resolucion = (n: number, decimales: number, unidad: string): string => {
  const minimo = 10 ** -decimales;
  return `${n > 0 && n < minimo / 2 ? '<' + numero(minimo, decimales) : numero(n, decimales)} ${unidad}`;
};
const suma = (numeros: readonly number[]): number => numeros.reduce((total, n) => total + n, 0);

function ruta(dato: unknown, partes: readonly string[]): unknown {
  let actual = dato;
  for (const parte of partes) {
    if (!esRegistro(actual) || !Object.hasOwn(actual, parte)) return undefined;
    actual = actual[parte];
  }
  return actual;
}

async function json<T>(req: Peticiones, url: URL, estadosVacios: readonly number[] = []): Promise<T | null> {
  // Playwright reintenta ECONNRESET, sin convertir respuestas HTTP de error en reintentos.
  const respuesta = await req.get(url.href, { timeout: 8000, maxRetries: 2, maxRedirects: 0,
    headers: { 'Cache-Control': 'no-cache' } }).catch(() => { throw new Error(`Falló el transporte del oráculo en ${url.pathname}.`); });
  try {
    const estado = respuesta.status();
    if (estadosVacios.includes(estado)) return null;
    const cuerpo: unknown = await respuesta.json();
    if (!respuesta.ok() || !esRegistro(cuerpo)) {
      throw new Error('respuesta fuera de contrato');
    }
    return cuerpo as T;
  } catch {
    throw new Error(`El oráculo no pudo leer ${url.pathname} (HTTP ${respuesta.status()}).`);
  } finally { await respuesta.dispose(); }
}

function conteoSusurros(data: unknown): ConteoSusurros {
  const tick = ruta(data, ['tick']), susurros = ruta(data, ['whispers']);
  if (!natural(tick) || !Array.isArray(susurros)) throw new Error('La lectura de /api/whispers no contiene un paso o registro válido.');
  const conteos = { latent: 0, heard: 0, fulfilled: 0, faded: 0, total: susurros.length };
  for (const susurro of susurros) {
    const estado = ruta(susurro, ['status']);
    if (!ESTADOS_SUSURRO.some(v => v === estado)) throw new Error('La lectura de /api/whispers trae un estado desconocido.');
    conteos[estado as EstadoSusurro]++;
  }
  return { tick, conteos };
}

/** Las cinco peticiones salen en paralelo y comparten la sesión del navegador. */
export async function leerEvidencia(request: Peticiones, baseURL: string): Promise<EvidenciaUI> {
  const tomadaDesde = Date.now();
  const [health, motor, cinta, world, whispers] = await Promise.all([
    json<HealthJson>(request, new URL('/health', baseURL)),
    json<MotorJson>(request, new URL('/api/motor', baseURL), [204]),
    json<CintaMeta>(request, new URL('/api/cinta/meta', baseURL)),
    json<WorldView>(request, new URL('/api/world', baseURL)),
    json<unknown>(request, new URL('/api/whispers', baseURL)),
  ]);
  if (!health || !world || !natural(health.tick) || !natural(world.tick)) throw new Error('El oráculo no recibió paso válido del mundo y del servidor.');
  if (motor && !natural(motor.tick)) throw new Error('El oráculo no recibió paso válido del motor.');
  if (cinta && (cinta.version !== 3 || !natural(cinta.epoca) || !natural(cinta.t1) || !Array.isArray(cinta.niveles))) throw new Error('El oráculo no recibió la meta de cinta V33 válida.');
  return { tomadaDesde, tomadaHasta: Date.now(), health, motor, cinta, world, whispers: conteoSusurros(whispers) };
}

/** Lee el mismo paso por la API de cinta, sin reutilizar los valores del DOM. */
export async function leerFotograma(request: Peticiones, baseURL: string, tick: number, opciones: {
  camara?: Viewport;
  nivel?: Nivel;
  epoca?: number;
} = {}): Promise<WorldView> {
  if (!natural(tick)) throw new Error('No hay un paso válido para leer el fotograma de evidencia.');
  const url = new URL('/api/cinta/chunk', baseURL);
  const consulta: Record<string, number> = { t: tick, n: 1 };
  if (opciones.nivel !== undefined) consulta.nivel = opciones.nivel;
  if (opciones.epoca !== undefined) consulta.epoca = opciones.epoca;
  const camara = opciones.camara;
  if (camara) Object.assign(consulta, { x: camara.x, y: camara.y, w: camara.width, h: camara.height });
  for (const [k, v] of Object.entries(consulta)) url.searchParams.set(k, String(v));
  const respuesta = await json<ChunkResp>(request, url);
  if (respuesta && respuesta.baseFrame?.tick === tick) return respuesta.baseFrame;
  throw new Error(`La cinta no devolvió el fotograma exacto del paso ${tick}.`);
}

const FUENTE_RUTA = { health: '/health', motor: '/api/motor', cinta: '/api/cinta/meta', world: '/api/world', whispers: '/api/whispers' } as const;
type FuenteApi = keyof typeof FUENTE_RUTA;
type FuenteDatos = Record<FuenteApi, readonly unknown[]>;
const IGNORADOS_DOM: Readonly<Record<string, string>> = {
  'cronica.care': 'La visita acumula episodios que ya no están en el fotograma. Se comprobó el mínimo que acredita el fotograma, sin reconstruir el búfer completo.',
};

function muestrasDe(antes: EvidenciaUI, despues: EvidenciaUI, contexto: ContextoOraculo): FuenteDatos {
  const limite = contexto.capturadaEn ?? despues.tomadaDesde;
  const muestras = (contexto.muestras ?? []).filter(m => {
    const ventana = FRESCURA_ORACULO.muestrasNavegadorMs[m.ruta];
    return m.en <= limite && (ventana === null || m.en >= limite - ventana);
  }).sort((a, b) => b.en - a.en);
  const de = (fuente: FuenteApi): unknown[] => muestras.filter(m => m.ruta === FUENTE_RUTA[fuente]).map(m => m.cuerpo);
  return {
    health: [...de('health'), antes.health, despues.health],
    motor: [...de('motor'), antes.motor, despues.motor],
    cinta: [...de('cinta'), antes.cinta, despues.cinta],
    world: contexto.fotograma ? [contexto.fotograma] : contexto.historico ? [] : [...de('world').filter(w => contexto.tickVisto === undefined || ruta(w, ['tick']) === contexto.tickVisto), antes.world, despues.world],
    whispers: contexto.historico
      ? contexto.fotograma?.whispers ? [conteoSusurros({ tick: contexto.fotograma.tick, whispers: contexto.fotograma.whispers })] : []
      : [...de('whispers').map(conteoSusurros), antes.whispers, despues.whispers],
  };
}

type Contraste = { dato: unknown; esperado?: string; contenido?: boolean };
const exacto = (dato: unknown, esperado: string): Contraste => ({ dato, esperado });
const contiene = (dato: unknown, esperado: string): Contraste => ({ dato, esperado, contenido: true });
const datoNumerico = (dato: unknown, decimales = 0, unidad = ''): Contraste =>
  finito(dato) ? exacto(dato, numero(dato, decimales) + unidad) : { dato: undefined };
const fecha = (segundos: number): string => segundos < 10 ? `hace ${numero(segundos, 1)} s` : segundos < 120 ? `hace ${numero(segundos)} s` : segundos < 7200 ? `hace ${numero(segundos / 60)} min` : `hace ${numero(segundos / 3600, 1)} h`;

function gpuSalud(h: HealthJson): string {
  const porTarjeta = { ok: '', cpu: ' → CPU', sin: ' no disponible' };
  const tarjetas = (h.gpu ?? []).map(g => `GPU ${numero(g.dispositivo)}${porTarjeta[g.estado]}`);
  if (h.gpu?.some(g => g.estado === 'ok' || g.estado === 'cpu')) return tarjetas.join(' · ');
  const g = h.gpuPercepcion;
  const nativa = g?.habilitada ? {
    ok: `GPU ${numero(g.dispositivo)} · nativa (activa)`,
    reposo: `GPU ${numero(g.dispositivo)} · nativa (reposo <${numero(g.loteMinimo)})`,
    cpu: 'CPU (respaldo de la GPU nativa)',
    'no-compilado': 'CPU (addon sin compilar)',
    error: 'CPU (error de la GPU nativa)',
  }[g.estado] : 'CPU';
  return [...tarjetas, nativa].join(' · ');
}

function bytes(n: number): string {
  const unidades = ['B', 'KiB', 'MiB', 'GiB', 'TiB'];
  let i = 0;
  while (n >= 1024 && i < unidades.length - 1) { n /= 1024; i++; }
  return `${numero(n, n >= 100 || i === 0 ? 0 : n >= 10 ? 1 : 2)} ${unidades[i]}`;
}

function deGpu(g: TelemetriaGpuPercepcion | undefined, campo: string, marca: MarcaFuente): Contraste {
  if (!g?.habilitada) return { dato: undefined };
  const dato = ruta(g, [campo]);
  switch (campo) {
    case 'estado': {
      const estados = {
        ok: `Activa en GPU ${numero(g.dispositivo)}`,
        reposo: `En reposo · umbral ${numero(g.loteMinimo)} actores/dueño`,
        cpu: 'Respaldo CPU', 'no-compilado': 'Addon no compilado', error: 'Error GPU (en respaldo CPU)',
      };
      if (marca.valor !== `GPU ${numero(g.dispositivo)}` || marca.atributos?.['data-estado'] !== g.estado) return { dato: undefined };
      return contiene(dato, estados[g.estado]);
    }
    case 'addonCargado': return exacto(dato, dato === true ? 'Sí' : 'No');
    case 'loteMinimo': return datoNumerico(dato, 0, ' actores/dueño');
    case 'vramBytes': return finito(dato) && dato > 0 ? exacto(dato, resolucion(dato / 1048576, 1, 'MiB')) : { dato: undefined };
    case 'cudaMs':
    case 'paredMs': return finito(dato) && dato > 0 ? exacto(dato, resolucion(dato, 1, 'ms')) : { dato: undefined };
    default: return datoNumerico(dato, marca.fuente.endsWith('Ms') ? 1 : 0);
  }
}

function deSalud(h: HealthJson, marca: MarcaFuente, partes: string[], capturadaEn: number): Contraste {
  const campo = partes.join('.');
  const dato = ruta(h, partes);
  switch (campo) {
    case 'gpu': {
      if (!Array.isArray(h.gpu)) return { dato: undefined };
      if (marca.texto.startsWith('Tarjetas en respaldo')) return datoNumerico(h.gpu.filter(g => g.estado === 'cpu').length);
      return exacto(dato, gpuSalud(h));
    }
    case 'gpuPercepcion.estado':
      return marca.texto.startsWith('Cómputo') && h.gpuPercepcion?.habilitada ? exacto(dato, gpuSalud(h)) : deGpu(h.gpuPercepcion, 'estado', marca);
    case 'ultimoGuardado': {
      if (dato === null || (finito(dato) && dato <= 0)) return exacto(dato, 'Sin guardado todavía');
      if (!finito(dato)) return { dato: undefined };
      const encabezado = natural(h.ultimoTickGuardado) ? `paso ${numero(h.ultimoTickGuardado)} · ` : '';
      const tiempo = normalizar(marca.valor ?? '').match(/hace ([\d.,]+) (s|min|h)\b/);
      const edad = Math.max(0, (capturadaEn - dato) / 1000);
      const escalas: Record<string, number> = { s: 1, min: 60, h: 3600 };
      const escala = tiempo ? escalas[tiempo[2]!]! : 0;
      const segundosMostrados = tiempo ? Number(tiempo[1]!.replace(/\./g, '').replace(',', '.')) * escala : NaN;
      const tolerancia = (tiempo?.[1]?.includes(',') ? escala / 10 : escala) / 2 + 5;
      if (!tiempo || Math.abs(edad - segundosMostrados) > tolerancia) return contiene(dato, fecha(edad));
      const costo = finito(h.ultimoGuardadoMs) && h.ultimoGuardadoMs > 0 ? ` · ${resolucion(h.ultimoGuardadoMs, 0, 'ms')}` : '';
      return exacto(dato, encabezado + tiempo[0] + costo);
    }
    case 'ultimoTickGuardado': return natural(dato) ? exacto(dato, `paso ${numero(dato)}`) : { dato: undefined };
    case 'segundosDesdeUltimoPaso': return finito(dato) ? exacto(dato, fecha(dato)) : { dato: undefined };
    case 'operacion': {
      const operacion = h.operacion;
      if (!operacion) return { dato: undefined };
      return contiene(operacion, { arrancando: 'Arrancando', guardando: 'Guardando', recargando: 'Recargando' }[operacion.tipo]);
    }
    case 'diagnostico.historialBitacora': return exacto(dato ?? null, `Bitácora ${dato ?? 'sin dato'}`);
    case 'diagnostico.errorBitacora':
    case 'diagnostico.ultimaViolacion': return typeof dato === 'string' && dato ? exacto(dato, dato) : { dato: undefined };
    case 'ticksPorSegundo': return datoNumerico(marca.atributos?.['data-motor-dias'] !== undefined && finito(dato) ? dato / 40 : dato, marca.atributos?.['data-motor-dias'] !== undefined ? 2 : 1);
    default: return partes[0] === 'gpuPercepcion' ? deGpu(h.gpuPercepcion, partes[1]!, marca) : datoNumerico(dato);
  }
}

function deMotor(motor: MotorJson, marca: MarcaFuente, partes: string[]): Contraste {
  const campo = partes.join('.');
  const dato = ruta(motor, partes);
  switch (campo) {
    case '': return natural(motor.tick) ? contiene(motor, `Telemetría del motor · paso ${numero(motor.tick)}`) : { dato: undefined };
    case 'hz': return datoNumerico(dato, 1);
    case 'diasPorMinuto': return datoNumerico(dato, 2);
    case 'desequilibrio': return finito(dato) ? exacto(dato, `desequilibrio ${numero(dato, 2)}`) : { dato: undefined };
    case 'esperaBarreraMs': return finito(dato) ? exacto(dato, `espera de barrera ${resolucion(dato, 2, 'ms')}`) : { dato: undefined };
    case 'rechazados': {
      if (!natural(dato)) return { dato: undefined };
      return exacto(dato, numero(dato) + (motor.intentos > 0 ? ` (${resolucion(dato / motor.intentos * 100, 1, '%')})` : ''));
    }
    case 'gpuEstado': return Array.isArray(motor.gpuEstado) ? datoNumerico(motor.gpuEstado.filter(estado => estado === 'cpu').length) : { dato: undefined };
    case 'ocupacion': {
      const ocupacion = motor.ocupacion;
      if (!Array.isArray(ocupacion) || !ocupacion.length || !ocupacion.every(finito)) return { dato: undefined };
      const porcentaje = (o: number): string => resolucion(o * 100, 0, '%');
      const media = porcentaje(suma(ocupacion) / ocupacion.length);
      const min = porcentaje(Math.min(...ocupacion)), max = porcentaje(Math.max(...ocupacion));
      return exacto(ocupacion, marca.atributos?.['aria-label'] !== undefined
        ? `Ocupación de ${ocupacion.length} hilos: media ${media}, de ${min} a ${max}`
        : `Media ${media} · de ${min} a ${max}`);
    }
    default:
      if (partes[0] === 'gpuPercepcion') return deGpu(motor.gpuPercepcion, partes[1]!, marca);
      if (partes[0] === 'faseMs') return finito(dato) ? exacto(dato, resolucion(dato, 2, 'ms')) : { dato: undefined };
      return datoNumerico(dato);
  }
}

function deCinta(cinta: CintaMeta, partes: string[]): Contraste {
  const dato = ruta(cinta, partes);
  switch (partes[0]) {
    case 'bytes': {
      if (!natural(cinta.bytes) || !natural(cinta.topeBytes)) return { dato: undefined };
      const uso = cinta.bytes / cinta.topeBytes;
      return exacto(dato, `${bytes(cinta.bytes)} / ${bytes(cinta.topeBytes)}${cinta.topeBytes > 0 ? ' · ' + resolucion(uso * 100, uso < .1 ? 1 : 0, '%') : ''}`);
    }
    case 'niveles': {
      const nivel = cinta.niveles?.find(n => n.nivel === Number(partes[1]));
      if (!nivel || partes.length !== 3 || partes[2] !== 'bytes' || !natural(nivel.bytes) || !natural(nivel.fotogramas)) return { dato: undefined };
      return exacto(nivel.bytes, `n${nivel.nivel} ${numero(nivel.fotogramas)} ${nivel.fotogramas === 1 ? 'fotograma' : 'fotogramas'} · ${bytes(nivel.bytes)}`);
    }
    case 'formatoColumnar': return typeof dato === 'boolean' ? exacto(dato, dato ? 'Sí (fmt=col)' : 'No') : { dato: undefined };
    case 'cuantizada': return typeof dato === 'boolean' ? exacto(dato, dato ? 'Sí' : 'No') : { dato: undefined };
    case 'bloqueL0': return natural(dato) && dato > 0 ? exacto(dato, `${numero(dato)} ${dato === 1 ? 'fotograma' : 'fotogramas'}`) : { dato: undefined };
    default: return datoNumerico(dato);
  }
}

function dePersonas(world: WorldView, marca: MarcaFuente, campo: string): Contraste {
  const personas = world.people ?? [];
  const fichas = personas.flatMap(p => p.tecnicaVista ? [p.tecnicaVista] : []);
  const cuerpos = personas.filter(p => p.cuerpoVisto);
  switch (campo) {
    case 'people.tecnicaVista.recetas': {
      if (!fichas.length) return { dato: undefined };
      const total = marca.texto.startsWith('Habitantes con recetas')
        ? fichas.filter(t => t.recetas.length > 0 || t.omitidas > 0).length
        : new Set(fichas.flatMap(t => t.recetas.map(r => r.id))).size;
      return datoNumerico(total);
    }
    case 'people.tecnicaVista.proceso': return fichas.length ? datoNumerico(fichas.filter(t => t.proceso).length) : { dato: undefined };
    case 'people.cuerpoVisto.embrion': return cuerpos.length ? datoNumerico(cuerpos.filter(p => p.cuerpoVisto?.embrion).length) : { dato: undefined };
    case 'people.crianza': return cuerpos.length ? datoNumerico(cuerpos.filter(p => p.crianza).length) : { dato: undefined };
    case 'people.cuerpoVisto.reserva': {
      if (!cuerpos.length) return { dato: undefined };
      const reservas = cuerpos.flatMap(p => p.lifeStage === 'adult' && finito(p.cuerpoVisto?.reserva) ? [p.cuerpoVisto.reserva] : []);
      return marca.atributos?.['data-reserva-pocos'] !== undefined
        ? exacto(reservas, `${numero(reservas.filter(r => r < .5).length)} de ${numero(reservas.length)}`)
        : exacto(reservas, reservas.length ? resolucion(suma(reservas) / reservas.length * 100, 0, '%') : 'Reserva de adultos no recibida');
    }
    default: return { dato: undefined };
  }
}

function deObras(world: WorldView, marca: MarcaFuente, campo: string): Contraste {
  const obras = world.structures;
  if (!obras) return { dato: undefined };
  const fases = obras.flatMap(o => o.faseObra ? [o.faseObra] : []);
  const piezas = obras.flatMap(o => o.piezas ?? []);
  const conPiezas = obras.some(o => o.piezas !== undefined);
  switch (campo) {
    case 'structures': return datoNumerico(obras.length);
    case 'structures.food': {
      const reservas = obras.map(o => ruta(o, ['storedFood']) ?? o.food).filter(finito);
      return reservas.length || !obras.length ? datoNumerico(suma(reservas), 2) : { dato: undefined };
    }
    case 'structures.faseObra.terminada':
      return fases.length ? datoNumerico(fases.filter(f => !f.enRuinas && f.terminada === marca.texto.startsWith('Obras terminadas')).length) : { dato: undefined };
    case 'structures.faseObra.enRuinas': return fases.length ? datoNumerico(fases.filter(f => f.enRuinas).length) : { dato: undefined };
    case 'structures.faseObra.pendientes': return fases.length ? datoNumerico(suma(fases.filter(f => !f.terminada && !f.enRuinas).map(f => f.pendientes.length))) : { dato: undefined };
    case 'structures.piezas': return conPiezas ? datoNumerico(piezas.length) : { dato: undefined };
    case 'structures.piezas.masa': return conPiezas ? datoNumerico(suma(piezas.map(p => p.masa).filter(finito)), 1, ' kg') : { dato: undefined };
    case 'structures.cells': {
      const celdas = obras.map(o => o.cells?.length || (o.footprint ? Math.max(1, (o.footprint.width || 1) * (o.footprint.height || 1)) : o.faseObra || o.piezas ? 1 : undefined));
      return celdas.some(finito)
        ? datoNumerico(marca.texto.startsWith('Obras de varias casillas') ? celdas.filter(n => (n ?? 1) > 1).length : suma(celdas.map(n => n ?? 1)))
        : { dato: undefined };
    }
    default: return { dato: undefined };
  }
}

function deMundo(world: WorldView, marca: MarcaFuente, partes: string[]): Contraste {
  const campo = partes.join('.');
  const dato = ruta(world, partes);
  if (partes[0] === 'people') return dePersonas(world, marca, campo);
  if (partes[0] === 'structures') return deObras(world, marca, campo);
  if (partes[1] === 'fases') {
    if (world.performance?.motorActivo || world.performance?.fasesMedidas === false) return { dato: undefined };
    const total = suma(Object.values(world.performance?.fases ?? {}).filter(n => finito(n) && n >= 0));
    if (!partes[2]) return esRegistro(dato) ? contiene(dato, `${numero(total, 1)} ms en fases medidas`) : { dato: undefined };
    if (!finito(dato)) return { dato: undefined };
    // El Motor clásico usa dos decimales y «Fases del paso» usa uno con el porcentaje en el mismo nodo.
    const deLasFases = marca.valor?.includes(' de las fases');
    return exacto(dato, deLasFases
      ? `${numero(dato, 1)} ms · ${numero(total > 0 ? dato / total * 100 : 0)} % de las fases`
      : `${numero(dato, marca.valor?.includes(' ms') && total > 0 ? 2 : 1)} ms`);
  }
  if (partes[1] === 'totals' && marca.atributos?.['data-together'] === 'supply' && finito(dato)) {
    const totales = world.stats!.totals;
    const desglose = dato - (totales.teaching ?? 0) - (totales.trade ?? 0) - (totales.constructionHelp ?? 0);
    return desglose >= 0 ? datoNumerico(desglose) : { dato: undefined };
  }
  switch (campo) {
    case 'performance.stepMs':
    case 'performance.p95StepMs':
    case 'performance.saveMs': return datoNumerico(dato, 2, ' ms');
    case 'performance.projectionMs': return finito(dato) && dato > 0 ? exacto(dato, resolucion(dato, dato < .1 ? 1 : 2, 'ms')) : { dato: undefined };
    case 'performance.processRssMiB': return datoNumerico(dato, 1, ' MiB');
    case 'performance.snapshotBytes': return datoNumerico(finito(dato) ? dato / 1024 : dato, 1, ' KiB');
    case 'performance.tickHz': return datoNumerico(marca.atributos?.['data-motor-dias'] !== undefined && finito(dato) ? dato / 40 : dato, marca.atributos?.['data-motor-dias'] !== undefined ? 2 : 1);
    case 'performance.turbo': return dato === true ? exacto(dato, 'Sin tope · turbo') : { dato: undefined };
    case 'performance.tickHzObjetivo': return finito(dato) && dato > 0 ? exacto(dato, `Objetivo ${numero(dato, 1)} Hz`) : { dato: undefined };
    case 'performance.ocupacionWorkers':
    case 'stats.diversidad.oficios': return finito(dato) ? exacto(dato, resolucion(dato * 100, 0, '%')) : { dato: undefined };
    case 'performance.tiempoBarreraMs': return finito(dato) ? exacto(dato, `Espera de barrera: ${resolucion(dato, 2, 'ms')}.`) : { dato: undefined };
    case 'stats.inventionDynamics.foodStored':
    case 'stats.inventionDynamics.foodTaken': return datoNumerico(dato, 2);
    case 'stats.wildlife': return esRegistro(dato) ? datoNumerico(suma(Object.values(dato).filter(finito))) : { dato: undefined };
    case 'stats.census.lifeStage.adult': return finito(dato) ? exacto(dato, `En edad de criar: ${numero(dato)}`) : { dato: undefined };
    case 'stats.totals.births': return finito(dato) ? exacto(dato, `Nacimientos acumulados: ${numero(dato)}`) : { dato: undefined };
    case 'tecnicaMundo.recetasRecordadas': {
      if (!finito(dato) || typeof marca.valor === 'string' && marca.valor) return datoNumerico(dato);
      const personas = world.tecnicaMundo!.conRecetas;
      return contiene(dato, `Hoy el mundo recuerda ${numero(dato)} ${dato === 1 ? 'receta distinta' : 'recetas distintas'} entre ${numero(personas)} ${personas === 1 ? 'persona' : 'personas'}`);
    }
    case 'tecnicaMundo.porGeneracion': {
      const filas = world.tecnicaMundo?.porGeneracion;
      if (!filas?.length) return { dato: undefined };
      // La etiqueta y el contador pueden ocupar líneas propias o ser texto contiguo en Chromium.
      const contenido = marca.texto.replace(/\s+/g, '');
      const esperado = filas.map(([g, n]) => `Generación ${numero(g)}${numero(n)}recetas`).join('');
      return contenido === esperado.replace(/\s+/g, '') ? { dato: filas } : exacto(filas, esperado);
    }
    default: return datoNumerico(dato);
  }
}

function deSusurros(datos: ConteoSusurros, partes: string[], historico = false): Contraste {
  const cuenta = datos.conteos[partes[0] as keyof ConteoSusurros['conteos']];
  return partes[0] === 'total' && natural(cuenta)
    ? contiene(cuenta, `Registro recibido: ${numero(cuenta)} ${cuenta === 1 ? 'mensaje' : 'mensajes'}${historico ? '' : ` (leído en el paso ${numero(datos.tick)})`}.`)
    : datoNumerico(cuenta);
}

/** Las excepciones se reportan con su alcance y nunca cuentan como una marca verificada. */
const GPU_INSTRUMENTACION: Readonly<Record<string, string>> = {
  habilitada: 'Habilita la tarjeta/sección correspondiente; la condición no tiene nodo individual con fuente.',
  esperas: 'Diagnóstico del protocolo de despacho para laboratorio, sin representación en el panel.',
  subidaBytes: 'Bytes transferidos al dispositivo, distintos de VRAM. Campo de instrumentación sin representación.',
  bajadaBytes: 'Bytes transferidos desde el dispositivo, distintos de VRAM. Campo de instrumentación sin representación.',
  esperaMs: 'Medición de espera acumulada que el panel aún no representa.',
};

const IGNORADOS = {
  health: {
    status: 'Alias HTTP de estado para clientes antiguos.',
    respaldo: 'Detalles del respaldo usados en diagnóstico de arranque; no es el guardado actual.',
    estado: 'Se representa con data-estado en Salud y en la luz del servidor, sin data-fuente individual.',
    ticksPorSegundo: 'El ritmo se muestra desde /api/motor cuando está activo. /health sirve respaldo para servidores sin motor.',
    operacion: 'Transición breve que puede quedar entre dos sondeos del navegador. La marca se contrasta cuando se dibuja.',
    'diagnostico.errorLecturaBitacora': 'Diagnóstico operativo de lectura; la UI muestra el historial parcial y el error de escritura, sin fila para el error de lectura.',
    'operacion.tipo': 'Se imprime como parte de health.operacion, junto a la antigüedad.',
    'operacion.inicio': 'Se imprime como antigüedad en health.operacion, sin etiqueta independiente.',
    'operacion.progresoEn': 'Marca interna del último progreso de la operación usada para detectar pausas.',
    'gpu.dispositivo': 'Se presenta como parte de Cómputo, tarjeta o estado de respaldo, sin fuente por dispositivo.',
    'gpu.estado': 'Se presenta en Cómputo y en las tarjetas, sin fuente por dispositivo.',
  },
  motor: {
    tick: 'El paso va en el encabezado del panel data-fuente=motor, dentro de la marca compuesta.',
    hilos: 'El total se muestra con data-motor-hilos y en el resumen de motor.ocupacion, sin etiqueta independiente.',
    gpuMs: 'Las tarjetas muestran ms por paso, pero sus filas aún carecen de data-fuente para esta medida.',
    gpuBytes: 'Las tarjetas muestran MiB, pero sus filas aún carecen de data-fuente para esta medida.',
    gpuBroker: 'Instrumentación opcional del corredor de una tarjeta para bancos de laboratorio.',
    gpuBrokers: 'Instrumentación opcional del corredor por dispositivo y ranura para bancos de laboratorio.',
  },
  cinta: {
    version: 'Versión del contrato validada al leer la meta, sin etiqueta visible.',
    estado: 'Grabando/error se representa en el encabezado de Cinta y el reproductor, sin data-fuente individual.',
    epoca: 'Identifica una rama de la grabación; se usa al pedir fotogramas y en las marcas, sin fila de telemetría.',
    t0: 'Límite inferior que usa el control temporal, sin fila en la telemetría de disco.',
    t1: 'Cabeza que usa el control temporal, también leída por WebSocket. El retraso se representa desde dvr.retraso.',
    hz: 'El reproductor usa muestreo de fotogramas. Rendimiento da el ritmo actual desde /api/motor o /health.',
    bifurcaciones: 'Cambios de época representados en la línea temporal cuando existen, sin marca de telemetría.',
    lagunas: 'Huecos representados en la línea temporal cuando existen, sin marca de telemetría.',
    serie: 'Serie decimada para gráficos y control temporal, sin una marca por dato histórico.',
    'niveles.nivel': 'Identifica cada fila n0–n4 y su data-fuente cinta.niveles.<nivel>.bytes.',
    'niveles.paso': 'Cadencia de lectura por nivel usada por el reproductor, sin fila en telemetría.',
    'niveles.t0': 'Cobertura inferior del nivel consumida por la navegación temporal, sin fila de telemetría.',
    'niveles.t1': 'Cobertura superior del nivel consumida por la navegación temporal, sin fila de telemetría.',
  },
} as const;

function cobertura(evidencias: readonly EvidenciaUI[]): Pick<ResultadoOraculo, 'esperados' | 'ignorados'> {
  const esperados = new Set<string>();
  const ignorados = new Map<string, string>();
  const ignorar = (fuente: string, motivo: string): void => { ignorados.set(fuente, motivo); };
  for (const evidencia of evidencias) for (const origen of ['health', 'motor', 'cinta'] as const) {
    const datos = evidencia[origen];
    if (!datos) continue;
    const excluidos: Readonly<Record<string, string>> = IGNORADOS[origen];
    const registrar = (clave: string, valor: unknown): void => {
      const fuente = `${origen}.${clave}`;
      const motivo = excluidos[clave];
      if (motivo) ignorar(fuente, motivo);
      else if (valor !== undefined && valor !== null) esperados.add(fuente);
    };
    for (const [clave, valor] of Object.entries(datos)) {
      if (clave === 'gpuPercepcion' && esRegistro(valor)) {
        for (const [campo, dato] of Object.entries(valor)) {
          const base = `${origen}.gpuPercepcion.${campo}`;
          if (!valor.habilitada) ignorar(base, 'La percepción nativa no está habilitada en esta lectura.');
          else if (Object.hasOwn(GPU_INSTRUMENTACION, campo)) ignorar(base, GPU_INSTRUMENTACION[campo]!);
          else if (origen === 'health' && (campo === 'vramBytes' || campo === 'aceptadas') && valor.estado !== 'ok') ignorar(base, 'Salud muestra VRAM y lotes aceptados cuando la percepción está activa. El detalle permanece en Motor.');
          else if (origen === 'health' && !['estado', 'vramBytes', 'aceptadas'].includes(campo)) ignorar(base, 'Salud resume la percepción nativa en Cómputo. El detalle tiene fuentes de /api/motor cuando ese endpoint lo sirve.');
          else if (origen === 'health' && evidencia.health.gpu.some(g => g.estado === 'ok' || g.estado === 'cpu')) ignorar(base, 'Cómputo muestra las tarjetas del corredor cuando hay una activa o en respaldo.');
          else if (['vramBytes', 'cudaMs', 'paredMs'].includes(campo) && dato === 0) ignorar(base, 'Sin medida positiva para mostrar. El cero inicial no acredita un despacho.');
          else registrar(`gpuPercepcion.${campo}`, dato);
        }
      } else if ((clave === 'diagnostico' || clave === 'operacion' || clave === 'faseMs') && esRegistro(valor)) {
        if (clave === 'operacion') registrar(clave, valor);
        for (const [campo, dato] of Object.entries(valor)) {
          if (clave === 'diagnostico' && ((campo === 'registrosSinBitacora' && dato === 0) || dato === null)) ignorar(`${origen}.${clave}.${campo}`, 'La incidencia no existía en esta lectura.');
          else registrar(`${clave}.${campo}`, dato);
        }
      } else if (origen === 'cinta' && clave === 'niveles' && Array.isArray(valor)) {
        for (const campo of ['nivel', 'paso', 't0', 't1']) ignorar(`cinta.niveles.${campo}`, excluidos[`niveles.${campo}`]!);
        if (!valor.length) ignorar('cinta.niveles', 'La cinta no informó ningún nivel en esta lectura.');
        for (const nivel of valor) if (esRegistro(nivel) && natural(nivel.nivel)) {
          registrar(`niveles.${nivel.nivel}.bytes`, nivel.bytes);
          registrar(`niveles.${nivel.nivel}.fotogramas`, nivel.fotogramas);
        }
      } else if (origen === 'health' && clave === 'gpu' && Array.isArray(valor)) {
        for (const campo of ['dispositivo', 'estado']) ignorar(`health.gpu.${campo}`, excluidos[`gpu.${campo}`]!);
        if (!valor.some(g => ruta(g, ['estado']) === 'ok' || ruta(g, ['estado']) === 'cpu') && evidencia.health.gpuPercepcion?.habilitada) ignorar('health.gpu', 'Lista del corredor sin tarjetas activas o en respaldo. Cómputo muestra la percepción nativa.');
        else registrar(clave, valor);
      } else if (origen === 'health' && clave === 'ultimoGuardado') {
        esperados.add('health.ultimoGuardado');
      } else if (origen === 'health' && clave === 'ultimoGuardadoMs' && valor === 0) {
        ignorar('health.ultimoGuardadoMs', 'Sin coste positivo del último guardado confirmado.');
      } else if (origen === 'motor' && (clave === 'gpuEstado' || clave === 'ocupacion') && Array.isArray(valor) && !valor.length) {
        ignorar(`motor.${clave}`, 'El motor no informa tarjetas del corredor o hilos individuales en esta lectura.');
      } else registrar(clave, valor);
    }
  }
  return { esperados: [...esperados].sort(), ignorados: [...ignorados].map(([fuente, motivo]) => ({ fuente, motivo })) };
}

function coincide(marca: MarcaFuente, contraste: Contraste): boolean {
  if (contraste.dato === undefined || typeof contraste.dato === 'number' && !finito(contraste.dato)) return false;
  if (marca.cero && contraste.dato !== 0) return false;
  if (contraste.esperado === undefined) return true;
  const valor = normalizar(marca.atributos?.['aria-label'] ?? marca.valor ?? marca.texto);
  const esperado = normalizar(contraste.esperado);
  return contraste.contenido ? normalizar(marca.texto).includes(esperado) : valor === esperado;
}

export function auditarFuentes(marcas: readonly MarcaFuente[], antes: EvidenciaUI, despues: EvidenciaUI, contexto: ContextoOraculo = {}): ResultadoOraculo {
  const datos = muestrasDe(antes, despues, contexto);
  const capturadaEn = contexto.capturadaEn ?? despues.tomadaDesde;
  const inventario = cobertura([antes, despues]);
  const errores: string[] = [];
  const observados = new Set<string>();
  const ignorados = [...inventario.ignorados];
  const error = (marca: MarcaFuente, motivo: string): void => {
    errores.push(`${contexto.etiqueta ? contexto.etiqueta + ': ' : ''}${marca.fuente}: ${motivo}`);
  };
  for (const marca of marcas) {
    const [origen, ...partes] = marca.fuente.split('.');
    let contrastes: Contraste[] = [];
    switch (origen) {
      case 'health': contrastes = datos.health.filter(esRegistro).map(h => deSalud(h as unknown as HealthJson, marca, partes, capturadaEn)); break;
      case 'motor': contrastes = datos.motor.filter(esRegistro).map(m => deMotor(m as unknown as MotorJson, marca, partes)); break;
      case 'cinta': contrastes = datos.cinta.filter(esRegistro).map(c => deCinta(c as unknown as CintaMeta, partes)); break;
      case 'world': contrastes = datos.world.filter(esRegistro).map(w => deMundo(w as unknown as WorldView, marca, partes)); break;
      case 'whispers': contrastes = (datos.whispers as readonly ConteoSusurros[]).map(w => deSusurros(w, partes, contexto.historico)); break;
      case 'api':
        if (partes.join('.') !== 'world.performance.projectionMs') break;
        if (contexto.historico) { error(marca, 'la proyección actual no pertenece al fotograma de Historia.'); continue; }
        // Cada cámara y cada lectura tienen su propio coste. Solo la respuesta que recibió el visor sirve para la cifra exacta.
        contrastes = (contexto.muestras ?? [])
          .filter(m => m.ruta === '/api/world' && m.en <= capturadaEn
            && m.en >= capturadaEn - FRESCURA_ORACULO.muestrasNavegadorMs['/api/world'] && esRegistro(m.cuerpo))
          .filter(m => ruta(m.cuerpo, ['performance', 'projectionMs']) === Number(marca.atributos?.['data-proyeccion-ms']))
          .map(m => deMundo(m.cuerpo as WorldView, marca, partes.slice(1)));
        if (!contrastes.length) {
          error(marca, 'no se capturó la respuesta /api/world consumida por el navegador para contrastar su coste de proyección.');
          continue;
        }
        break;
      case 'dvr': {
        if (marca.fuente !== 'dvr.retraso') break;
        const cabezas = contexto.tickCabeza !== undefined ? [contexto.tickCabeza] : [antes.cinta?.t1, despues.cinta?.t1];
        const reproductor = contexto.tickReproductor ?? contexto.tickVisto;
        if (finito(reproductor) && reproductor >= 0 && cabezas.some(natural)) {
          const retraso = Number(marca.atributos?.['data-motor-retraso']);
          // El rango redondea el cabezal y el Motor puede reflejar el anterior pulso de cinta (2 s).
          const paso = Math.max(1, ...[antes.cinta, despues.cinta].flatMap(c => c?.niveles.filter(n => n.nivel === 0).map(n => n.paso) ?? []));
          const margen = paso + 2 * Math.max(antes.motor?.hz ?? 0, despues.motor?.hz ?? 0) + 1;
          const diferencias = cabezas.filter(natural).map(c => Math.max(0, c - reproductor));
          for (const pulso of contexto.pulsosDvr ?? []) {
            if (pulso.en <= capturadaEn && pulso.en >= capturadaEn - FRESCURA_ORACULO.pulsosDvrMs
                && natural(pulso.cabeza) && finito(pulso.fotograma))
              diferencias.push(Math.max(0, pulso.cabeza - pulso.fotograma));
          }
          if (finito(retraso) && retraso >= 0 && diferencias.some(d => Math.abs(d - retraso) <= margen))
            contrastes = [exacto(retraso, retraso === 0 ? 'en el presente' : `${numero(retraso / 2400, 2)} días atrás`)];
        } else {
          error(marca, 'faltan las marcas temporales del DVR para verificar el retraso.');
          continue;
        }
        break;
      }
      case 'cronica':
        if (Object.hasOwn(IGNORADOS_DOM, marca.fuente) && contexto.cronicaCare === undefined) {
          const frame = contexto.fotograma;
          if (!frame || !Array.isArray(frame.events)) break;
          const eventos = new Set(frame.events.filter(e => e.kind === 'care' && e.tick <= frame.tick).map(e => e.id));
          const visto = Number((marca.valor ?? '').replace(/\./g, ''));
          if (marca.valor && natural(visto) && visto >= eventos.size && visto <= 600) {
            ignorados.push({ fuente: marca.fuente, motivo: IGNORADOS_DOM[marca.fuente]! });
            continue;
          }
        }
        if (marca.fuente === 'cronica.care') contrastes = [datoNumerico(contexto.cronicaCare)];
        break;
      case 'paso':
      case 'nada':
        if (!partes.length && marca.atributos?.['data-panel-motor'] !== undefined && !antes.motor && !despues.motor) {
          const disponible = datos.world.some(w => ruta(w, ['performance']) !== undefined) || datos.health.length > 0;
          if (origen === 'paso' && disponible) contrastes = [contiene(true, 'Medidas del paso y del servidor')];
          if (origen === 'nada' && !disponible) contrastes = [contiene(true, 'Sin medidas')];
        }
        break;
    }
    const prueba = contrastes.find(c => coincide(marca, c));
    if (!prueba) {
      const candidatos = [...new Set(contrastes.flatMap(c => c.esperado === undefined ? [] : [c.esperado]))].slice(0, 3);
      error(marca, candidatos.length ? `UI «${normalizar(marca.valor ?? marca.texto).slice(0, 120)}» difiere de ${candidatos.join(' | ')}.` : 'no hay dato compatible en el oráculo.');
      continue;
    }
    observados.add(marca.fuente);
    if (marca.fuente === 'motor.gpuPercepcion.estado') observados.add('motor.gpuPercepcion.dispositivo');
    if (marca.fuente === 'cinta.bytes') observados.add('cinta.topeBytes');
    if (/^cinta\.niveles\.\d\.bytes$/.test(marca.fuente)) observados.add(marca.fuente.replace(/bytes$/, 'fotogramas'));
    if (marca.fuente === 'health.ultimoGuardado' && finito(prueba.dato) && prueba.dato > 0) {
      if (/\bpaso /.test(marca.valor ?? marca.texto)) observados.add('health.ultimoTickGuardado');
      if (/ ms$/.test(marca.valor ?? marca.texto)) observados.add('health.ultimoGuardadoMs');
    }
  }
  return { errores, observados: [...observados].sort(), esperados: inventario.esperados, ignorados };
}

/** Cierra la cobertura sobre todas las vistas visitadas, nunca sobre un panel aislado. */
export function cerrarCobertura(resultados: readonly ResultadoOraculo[]): ResultadoOraculo {
  const observados = [...new Set(resultados.flatMap(r => r.observados))].sort();
  const esperados = [...new Set(resultados.flatMap(r => r.esperados))].sort();
  const ignorados = [...new Map(resultados.flatMap(r => r.ignorados).map(i => [i.fuente, i])).values()]
    .filter(i => !observados.includes(i.fuente) && !esperados.includes(i.fuente))
    .sort((a, b) => a.fuente.localeCompare(b.fuente));
  return {
    observados, esperados, ignorados,
    errores: esperados.filter(f => !observados.includes(f)).map(f => `Cobertura inversa: falta una marca verificada para ${f}.`),
  };
}
