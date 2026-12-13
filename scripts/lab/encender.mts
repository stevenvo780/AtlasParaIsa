/**
 * scripts/lab/encender.mts — enciende un escalón de la V23 en un mundo con semilla y lo
 * vigila tick a tick: para en la primera violación dura de un invariante o de un `Ley.comprobar` e imprime tick, ley y entorno.
 *
 *   tsx scripts/lab/encender.mts --semilla 51926 --hasta materia --dias 3 [--params p.json | "a.b=1,c.d=2"] [--regimen abierto|defecto]
 *        [--hilos N] [--gpu 0[,1]] [--cada N] [--tope-mortales N] [--continuar] [--salida corrida.jsonl] [--sin-comprobar]
 *        [--n N] [--ticks N] [--perfil] [--digesto] [--panel-corto] [--demografia] [--drenar-cada N]
 *
 *  --hasta X     enciende los interruptores hasta X incluido, en el orden de `ORDEN_ENCENDIDO` (`escalon()`); se aplica
 *                ENCIMA de `--params` y conserva sus interruptores adicionales.
 *  --hilos N     usa N dueños. Si N > 1, añade duenos sobre el escalón y exige que intentos ya esté encendido.
 *  --gpu         añade materiaGpu sobre el escalón y usa las tarjetas indicadas. Por defecto corre en CPU.
 *  --cada N      comprueba los invariantes y las leyes cada N ticks. Sin él, cada tick, cada invariante con su propia cadencia.
 *  --continuar   no para en la primera violación dura: las anota todas (para ver su alcance, no para estabilizar).
 *  --panel-corto mide cada paso y sigue tras la extinción mortal. Comprueba al inicio, según --cada (120 por defecto)
 *                y al cierre de cada día.
 *  --demografia  añade a cada fila `dia` el campo `demografia` (`demografia-dia.ts`): vivos por generación, masa de
 *                crías y adultos, causas de no concebir, reparto de acciones y apetito de tejido de los adultos sanos.
 *  --drenar-cada N
 *                confirma en memoria los diarios también cada N ticks (prueba el drenaje). Sin él solo se confirman
 *                al acercarse a su tope, como hace el servidor (`drenarDiarios`); cada drenaje deja una fila `drenaje`.
 *  CARTA_PANEL_AVANCE=1
 *                progreso optativo en stderr (paso, reunion, verificacion, archivo,
 *                censo y digesto, con tick al abrir y cerrar el tramo).
 *                Detalle: scripts/lab/panel-corto/avance.ts.
 *
 * Salida: una línea JSON por suceso, en stdout y (si se pide) en `--salida`:
 *   {tipo:'inicio'}  semilla, interruptores, hilos, comprobadores disponibles.
 *   {tipo:'dia'}     población, natalidad, muertes por causa, fauna, vistas medias terrestres y balance material.
 *   {tipo:'violacion'} tick, ley, invariante y entorno (la primera dura, salvo `--continuar`).
 *   {tipo:'drenaje'} tick, vía (directo | confirmar | recarga) y cuánto se confirmó de cada diario.
 *   {tipo:'fin'}     estado: completo | violacion | extinta | tope.
 * Código de salida: 0 completo, 2 violación dura, 1 error.
 *
 * --n siembra mortales con `poblacion.mts` en la zona 0,0,48,32. --ticks permite un último día parcial.
 * --perfil resume el coste del paso. --digesto incluye el estado final residente, archivado y material; no depende de
 * cuándo se drenaron los diarios.
 * --fauna-cerrada activa territorio nuevo sin añadir fauna fundadora tras el tick cero.
 */
import { createHash, type Hash } from 'node:crypto';
import { appendFileSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { deserialize } from 'node:v8';
import { bindWorldContext, createWorld, stepWorld, TICKS_PER_DAY, worldContext, type FaseMedicion, type World } from '../../src/world/index.js';
import { parseParams, paramsOf, setParams, DEFAULT_PARAMS, type WorldParams } from '../../src/world/params.js';
import { chronicleForCommit, chronicleJournalNearCapacity, digestCronicaHasta } from '../../src/world/chronicle-journal.js';
import { markTechnologyJournalCommitted, technologyJournalNearCapacity } from '../../src/world/technology-journal.js';
import { assertTechnologyCatalogueState, markTechnologyCatalogueCommitted, technologyCatalogueNearCapacity,
  type TechnologyCatalogueReader } from '../../src/world/technology-catalogue.js';
import type { TechnologyRecipe } from '../../src/shared/technology.js';
import type { LegacyRecord } from '../../src/shared/demography.js';
import { hostOpenWorldParams } from '../../src/server/hardware-limits.js';
import { comprobarLeyes, crearComprobador, listaInvariantes, type Violacion } from '../../src/world/invariantes.js';
import { LEYES } from '../../src/world/motor/leyes.js';
import { ctxMateriaDe, ctxSi, enlazarCtx } from '../../src/world/motor/acceso.js';
import { duenoSi } from '../../src/world/motor/contexto.js';
import { crearMotor } from '../../src/world/motor/coordinador.js';
import type { Instantanea, Motor } from '../../src/world/motor/contratos.js';
import { cerrarMateriaGpu, conservacion, diagnosticoMateriaGpu } from '../../src/world/materia/ley-mundo.js';
import { Rol } from '../../src/world/materia/tipos.js';
import { generateChunk } from '../../src/world/terrain.js';
import { digestoCanonico } from '../../src/world/digesto.js';
import { escalon, INTERRUPTORES, ORDEN_ENCENDIDO, type Interruptor, type InterruptoresV23 } from '../../src/shared/interruptores.js';
import { archivoDeChunks, poblar } from './poblacion.mjs';
import { crearAvance, panelAvanceActivo } from './panel-corto/avance.js';
import { observadorDemografia } from './demografia-dia.js';

export interface OpcionesEncender {
  semilla: number; hasta?: Interruptor; params?: string; dias: number; regimen: 'abierto' | 'defecto';
  /** Cada cuántos ticks se comprueba todo. En el panel son 120 por defecto, fuera del panel rige cada invariante. */
  cada?: number; topeMortales?: number; continuar: boolean; salida?: string; comprobar: boolean; gpu?: number[];
  n?: number; ticks?: number; perfil?: boolean; digesto?: boolean; hilos?: number; panelCorto?: boolean; faunaCerrada?: boolean;
  demografia?: boolean; drenarCada?: number;
}

const entero = (texto: string, nombre: string, minimo = 1): number => {
  const n = Number(texto);
  if (!Number.isSafeInteger(n) || n < minimo) throw new Error(`${nombre}: se esperaba un entero ≥ ${minimo}`);
  return n;
};

export function argumentosEncender(args: string[]): OpcionesEncender {
  const o: OpcionesEncender = { semilla: 51926, dias: 1, regimen: 'abierto', continuar: false, comprobar: true };
  for (let i = 0; i < args.length; i++) {
    const bandera = args[i]!;
    if (bandera === '--continuar') { o.continuar = true; continue; }
    if (bandera === '--sin-comprobar') { o.comprobar = false; continue; }
    if (bandera === '--perfil') { o.perfil = true; continue; }
    if (bandera === '--digesto') { o.digesto = true; continue; }
    if (bandera === '--panel-corto') { o.panelCorto = true; continue; }
    if (bandera === '--fauna-cerrada') { o.faunaCerrada = true; continue; }
    if (bandera === '--demografia') { o.demografia = true; continue; }
    const valor = args[++i];
    if (valor === undefined) throw new Error(`Falta valor para ${bandera}`);
    switch (bandera) {
      case '--semilla': o.semilla = entero(valor, bandera, 0); break;
      case '--hasta':
        if (!(INTERRUPTORES as readonly string[]).includes(valor)) throw new Error(`--hasta: «${valor}» no es un interruptor (${ORDEN_ENCENDIDO.join(', ')})`);
        o.hasta = valor as Interruptor; break;
      case '--params': o.params = valor; break;
      case '--dias': o.dias = entero(valor, bandera); break;
      case '--ticks': o.ticks = entero(valor, bandera); break;
      case '--n': o.n = entero(valor, bandera); break;
      case '--hilos': o.hilos = entero(valor, bandera); break;
      case '--gpu':
        if (!/^\d+(,\d+)*$/.test(valor)) throw new Error('--gpu espera índices separados por comas');
        o.gpu = [...new Set(valor.split(',').map(id => entero(id, bandera, 0)))]; break;
      case '--regimen': if (valor !== 'abierto' && valor !== 'defecto') throw new Error('Régimen inválido'); o.regimen = valor; break;
      case '--cada': o.cada = entero(valor, bandera); break;
      case '--tope-mortales': o.topeMortales = entero(valor, bandera); break;
      case '--drenar-cada': o.drenarCada = entero(valor, bandera); break;
      case '--salida': o.salida = resolve(valor); break;
      default: throw new Error(`Opción desconocida: ${bandera}`);
    }
  }
  return o;
}

/** Los params del mundo de referencia, con un dueño y CPU por defecto. */
export function paramsDeEncender(o: Pick<OpcionesEncender, 'regimen' | 'params' | 'hasta' | 'hilos' | 'gpu'>): WorldParams {
  const base = o.regimen === 'abierto' ? hostOpenWorldParams() : DEFAULT_PARAMS;
  const texto = o.params && existsSync(o.params) ? readFileSync(o.params, 'utf8') : o.params;
  const escalonActivo = o.hasta && escalon(o.hasta);
  const hilos = o.hilos ?? 1, gpu = o.gpu ?? [];
  const v23: Partial<InterruptoresV23> = {};
  if (escalonActivo) for (const k of INTERRUPTORES) if (escalonActivo[k]) v23[k] = true;
  if (hilos > 1) v23.duenos = true;
  if (gpu.length > 0) v23.materiaGpu = true;
  return parseParams(texto, base, { motor: { hilos, gpu }, v23 });
}

const interruptoresEncendidos = (v: Readonly<InterruptoresV23>): Interruptor[] => INTERRUPTORES.filter(k => v[k]);

/** El balance exacto del libro del dueño, con los bigint en texto; `null` si el mundo no tiene materia o aún no tiene contexto. */
export function balanceConservacion(mundo: World): { ok: boolean; posiciones: number; diferencias: Record<string, string>; cuentas: Record<string, string> } | null {
  const c = ctxSi(mundo) as (ReturnType<typeof ctxSi> & { materia?: unknown; quimica?: unknown }) | undefined;
  if (!paramsOf(mundo).v23.materia || !c?.materia || !c.quimica) return null;
  const { esperado, hallado, cuentas } = conservacion(c as Parameters<typeof conservacion>[0]);
  const diferencias: Record<string, string> = {};
  for (let i = 0; i < Math.min(esperado.length, hallado.length); i++) if (esperado[i] !== hallado[i]) diferencias[String(i)] = String(hallado[i]! - esperado[i]!);
  return { ok: Object.keys(diferencias).length === 0 && esperado.length === hallado.length, posiciones: esperado.length, diferencias,
    cuentas: Object.fromEntries(Object.entries(cuentas).map(([k, v]) => [k, String(v)])) };
}

/** Qué ley responde por un invariante: la que lo declaró en su contexto o el carril con que se registró. */
function leyDe(v: Violacion, carriles: ReadonlyMap<string, string>): string {
  const declarada = (v.contexto as { ley?: unknown } | undefined)?.ley;
  return typeof declarada === 'string' ? declarada : carriles.get(v.id) ?? 'desconocida';
}

/** Vistas al cierre del día de las teselas terrestres que siguen residentes. */
export function vistasMedias(tiles: Readonly<World['tiles']>) {
  let teselas = 0, fertilidad = 0, vegetacion = 0, alimento = 0, humedad = 0;
  for (const tile of tiles) {
    if (tile.terrain === 'water') continue;
    teselas++;
    fertilidad += tile.fertility ?? 0;
    vegetacion += tile.vegetation;
    alimento += tile.food;
    humedad += tile.moisture;
  }
  return { teselas, fertilidad: teselas ? fertilidad / teselas : null, vegetacion: teselas ? vegetacion / teselas : null,
    alimento: teselas ? alimento / teselas : null, humedad: teselas ? humedad / teselas : null };
}

function cuantilesHumedad(tiles: Readonly<World['tiles']>) {
  const valores = tiles.filter(tile => tile.terrain !== 'water' && tile.biome !== 'ocean')
    .map(tile => tile.moisture).sort((a, b) => a - b);
  const cuantil = (q: number) => valores[Math.floor((valores.length - 1) * q)] ?? null;
  return { n: valores.length, p10: cuantil(0.1), p50: cuantil(0.5), p90: cuantil(0.9) };
}

// ── Diarios sin Store ─────────────────────────────────────────────────────────────────────────────────────
// El laboratorio no tiene SQLite: sin confirmar, la crónica llega a su tope (500 000 pendientes) y el paso lanza
// «journal is full». Aquí se hace en memoria lo que `Store` hace al guardar (`committedReplayWorld`, `guardarConEntradas`):
// sella el prefijo de la crónica, marca confirmados los recibos técnicos y archiva las recetas y el legado retirados.

/** Lo que el Store guardaría: recetas confirmadas (por id y firma) y personas retiradas. */
export interface ArchivoDiarios {
  recetas: Map<string, TechnologyRecipe>; firmas: Map<string, string>; legado: Map<string, LegacyRecord>;
}
export const crearArchivoDiarios = (): ArchivoDiarios => ({ recetas: new Map(), firmas: new Map(), legado: new Map() });

/** Las lecturas que el Store ofrece al mundo, servidas desde el archivo en memoria (copias nuevas, como SQLite).
 * Se enlazan al abrir el mundo: un catálogo abierto pide su lector ya al registrar una receta nueva. */
export function enlazarArchivoDiarios(m: World, a: ArchivoDiarios): void {
  const receta = (id: string | undefined): TechnologyRecipe | null => {
    const r = id === undefined ? undefined : a.recetas.get(id);
    return r ? structuredClone(r) : null;
  };
  const catalogueReader: TechnologyCatalogueReader = { freshCopies: true,
    resolve: id => receta(id), findBySignature: firma => receta(a.firmas.get(firma)) };
  const loadLegacy = (id: string): LegacyRecord | null => { const r = a.legado.get(id); return r ? structuredClone(r) : null; };
  bindWorldContext(m, { catalogueReader, loadLegacy });
}

/** El umbral con que el servidor guarda antes de su cadencia (`presionDiarios` en `src/server/app.ts`). */
export function diariosCercaDeCapacidad(m: World): boolean {
  return chronicleJournalNearCapacity(m) || technologyJournalNearCapacity(m.technology) || technologyCatalogueNearCapacity(m.technology);
}

export interface Drenaje { via: 'directo' | 'confirmar' | 'recarga'; tick: number; cronica: number; tecnologia: number; catalogo: number; legado: number }

/** Confirma sobre `w` sus diarios, como el Store tras su COMMIT. `retirar` vacía además la cola de legado (h > 1). */
function confirmarEnMemoria(w: World, a: ArchivoDiarios, retirar: boolean): Omit<Drenaje, 'via' | 'tick'> {
  const cronica = w.chronicleJournal, tech = w.technology;
  const cuenta = { cronica: cronica?.pending.length ?? 0, tecnologia: tech.journal?.pending.length ?? 0,
    catalogo: tech.catalogue?.pending.length ?? 0, legado: retirar ? w.retiredLegacy.length : 0 };
  if (tech.catalogue) {
    assertTechnologyCatalogueState(w);
    for (const r of tech.catalogue.pending) { a.recetas.set(r.id, structuredClone(r)); a.firmas.set(r.signature, r.id); }
  }
  if (retirar) for (const p of w.retiredLegacy) a.legado.set(p.id, structuredClone(p));
  if (cronica) w.chronicleJournal = chronicleForCommit(w, digestCronicaHasta(cronica.committedDigest, cronica.pending));
  if (tech.journal) markTechnologyJournalCommitted(tech);
  if (tech.catalogue) markTechnologyCatalogueCommitted(tech);
  if (retirar) w.retiredLegacy = [];
  return cuenta;
}

/**
 * Confirma en memoria los tres diarios del mundo `origen` (crónica, recibos técnicos y catálogo de recetas).
 *  - h = 1 (sin motor): en el sitio. No toca legado ni regiones retiradas: el paso siguiente es el mismo.
 *  - h > 1: el contrato del servidor (`adoptarGuardado` en `src/server/app.ts`). Toma la instantánea, archiva sus
 *    regiones retiradas con `archivar` y su legado, confirma sus diarios y la entrega a `motor.confirmarGuardado`
 *    (el motor debe crearse con `confirmarGuardadoVivo`). Si la rechaza antes de mutar nada —p. ej. el mundo no lleva
 *    diario técnico o catálogo, que solo abre el Store, o un dueño remoto cambió su técnica— recarga la época desde esa
 *    misma instantánea con `motor.cargar`, y el coordinador pasa a ser otro objeto.
 * Devuelve el coordinador vigente.
 */
export function drenarDiarios(origen: World, a: ArchivoDiarios, motor?: Motor, archivar?: (m: World) => void): { origen: World; drenaje: Drenaje } {
  if (!motor) return { origen, drenaje: { via: 'directo', tick: origen.tick, ...confirmarEnMemoria(origen, a, false) } };
  if (!archivar) throw new Error('Drenar con dueños exige archivar las regiones retiradas de la instantánea.');
  const guardado = motor.instantanea();
  archivar(guardado.world);
  const cuenta = confirmarEnMemoria(guardado.world, a, true);
  const tick = guardado.world.tick;
  if (motor.confirmarGuardado(guardado)) return { origen, drenaje: { via: 'confirmar', tick, ...cuenta } };
  motor.cargar(guardado, 0);
  return { origen: guardado.world, drenaje: { via: 'recarga', tick, ...cuenta } };
}

/**
 * El mundo que entra en `digestoCompleto`, sin lo que solo depende de cuándo confirmó el anfitrión: la crónica cuenta
 * por su cadena entera (`digestCronicaHasta` es asociativa por prefijos), el catálogo por las recetas que conoce
 * (archivo más pendientes) y el diario técnico por su origen, porque sus recibos ya están en `history` y los contadores.
 */
function sinColasDeDurabilidad(m: World, recetas: ReadonlyMap<string, TechnologyRecipe>): World {
  const cronica = m.chronicleJournal, tech = m.technology;
  const salida: World = { ...m };
  if (cronica) salida.chronicleJournal = { version: cronica.version, startsAfter: cronica.startsAfter,
    through: cronica.committedThrough + cronica.pending.length,
    cadena: digestCronicaHasta(cronica.committedDigest, cronica.pending) } as unknown as World['chronicleJournal'];
  if (tech.journal || tech.catalogue) {
    const t: Record<string, unknown> = { ...tech };
    if (tech.journal) t.journal = { version: tech.journal.version, startsAfter: tech.journal.startsAfter };
    if (tech.catalogue) {
      const { committedThrough: _confirmadas, pending, ...resto } = tech.catalogue;
      const conocidas = new Map(recetas);
      for (const r of pending) conocidas.set(r.id, r);
      t.catalogue = { ...resto, conocidas: [...conocidas.values()].sort((x, y) => Number(x.id.slice(7)) - Number(y.id.slice(7))) };
    }
    salida.technology = t as unknown as World['technology'];
  }
  setParams(salida, paramsOf(m));
  return salida;
}

export async function encender(o: OpcionesEncender, escribirFila: (fila: Record<string, unknown>) => void): Promise<number> {
  const params = paramsDeEncender(o);
  const mundo = createWorld(o.semilla, params);
  const chunks = archivoDeChunks(mundo);
  if (o.faunaCerrada) {
    const cargar = worldContext(mundo).loadChunk!;
    bindWorldContext(mundo, { loadChunk(clave, tick, v23) {
      const guardado = cargar(clave, tick, v23);
      if (guardado) return guardado;
      const [cx, cy] = clave.split(',').map(Number);
      return { ...generateChunk(mundo.seed, cx!, cy!, params.agua.cuencas), animals: [] };
    } });
  }
  if (o.n !== undefined) poblar(mundo, { n: o.n, zona: { x: 0, y: 0, ancho: 48, alto: 32 }, siembra: o.semilla });
  const { hilos, gpu } = params.motor;
  // La confirmación viva no cambia el paso: solo deja confirmar los diarios sin reabrir la época (`drenarDiarios`).
  const motor = hilos > 1 ? crearMotor(mundo, { hilos, gpu, decisionGpu: 'siempre', verificar: o.comprobar, semilla: o.semilla,
    confirmarGuardadoVivo: true }) : undefined;
  try { return correr(o, mundo, motor, chunks, escribirFila); }
  finally {
    if (motor) await motor.cerrar();
    else cerrarMateriaGpu(mundo);
  }
}

function censoEspecies(animales: readonly World['animals'][number][]): Record<string, number> {
  const especies: Record<string, number> = {};
  for (const a of animales) if (a.health > 0) especies[a.species] = (especies[a.species] ?? 0) + 1;
  return especies;
}

function reservaVegetalMediaKg(mundo: World, chunks: number): number | null {
  if (!chunks || !paramsOf(mundo).v23.materia) return null;
  const c = ctxMateriaDe(mundo), lote = new Float64Array(1);
  let masa = 0;
  for (const t of mundo.tiles) {
    const celda = c.terreno.celda(t.x, t.y);
    if (celda < 0) continue;
    if (c.materia.lotes(celda, Rol.Vida, lote) > 0) masa += c.materia.vista(lote[0]!).masa;
  }
  return masa / chunks;
}

function correr(o: OpcionesEncender, origen: World, motor: Motor | undefined, chunks: ReturnType<typeof archivoDeChunks>,
  escribirFila: (fila: Record<string, unknown>) => void): number {
  let mundo = origen;
  const params = paramsOf(origen);
  // El coordinador recibe los chunks retirados de todos los dueños y vuelve a activarlos desde este archivo.
  const { archivo } = chunks;
  const censoRetirado = new Map<string, Record<string, number>>();
  const diarios = crearArchivoDiarios();
  enlazarArchivoDiarios(origen, diarios);
  let drenajes = 0;
  const contexto = worldContext(origen);
  const panel = o.panelCorto ? { pasosMedidos: 0, pasoMaximoMs: 0, pasosSobre30s: 0, comprobacionesRegiones: 0,
    reunionMaximaMs: 0, comprobacionMaximaMs: 0, archivoMaximoMs: 0,
    tiemposMs: { paso: 0, reunion: 0, comprobacion: 0, archivo: 0 } } : undefined;
  // Apagado por defecto. Encendido, las marcas van a stderr y no entran en puertaCorta ni en M6.
  const avance = panelAvanceActivo() ? crearAvance() : undefined;
  const inicioPanel = panel ? performance.now() : 0;
  const demografia = o.demografia ? observadorDemografia() : undefined;
  const tiemposPanel = () => panel && { ...panel.tiemposMs, pared: performance.now() - inicioPanel };
  /** Archiva las regiones retiradas de `m` (el coordinador o la instantánea de un drenaje) tras anotar su fauna. */
  const archivar = (m: World): void => {
    if (panel) {
      const retirados = new Set<string>();
      for (const chunk of m.retiredChunks) if (!retirados.has(chunk.key)) {
        retirados.add(chunk.key);
        censoRetirado.set(chunk.key, censoEspecies(chunk.animals ?? []));
      }
    }
    chunks.archivar(m);
  };
  const cpuMs = (): number => { const { user, system } = process.cpuUsage(); return (user + system) / 1000; };
  const medicion: FaseMedicion | undefined = o.perfil && !motor ? { clock: cpuMs, fases: {}, v23: {} } : undefined;
  const paso = (): number => {
    if (motor) return motor.paso([]).tick;
    if (medicion) stepWorld(origen, [], contexto, medicion);
    else stepWorld(origen);
    return origen.tick;
  };
  const reunir = (tick: number): void => {
    if (!motor) return;
    avance?.entrar('reunion', tick);
    const inicio = panel ? performance.now() : 0;
    mundo = motor.vista();
    if (mundo.tick !== tick) throw new Error(`Vista del tick ${mundo.tick}, se esperaba ${tick}.`);
    const dueno = duenoSi(origen);
    if (!dueno) throw new Error('El motor repartido no abrió el contexto del coordinador.');
    // La vista reúne todos los organismos; el contexto de 0 da acceso al libro y la arena globales.
    enlazarCtx(mundo, dueno);
    if (panel) {
      const ms = performance.now() - inicio;
      panel.tiemposMs.reunion += ms;
      panel.reunionMaximaMs = Math.max(panel.reunionMaximaMs, ms);
    }
    avance?.salir('reunion', tick);
  };
  const ticks = o.ticks ?? o.dias * TICKS_PER_DAY;
  const cada = o.cada ?? (panel ? 120 : undefined);
  const mortalesIniciales = panel ? mundo.people.filter(p => p.role === 'neighbor') : [];
  const fundadores = new Set(mortalesIniciales.map(p => p.id));
  const primerFundador = mortalesIniciales[0];
  const puertaInicial = panel ? {
    cohorteFundadoraHomogenea: primerFundador !== undefined && mortalesIniciales.every(p =>
      p.genome.generation === primerFundador.genome.generation && p.demography.age === primerFundador.demography.age),
    poblacionInicial: mortalesIniciales.length,
    nacimientosIniciales: mundo.totals.births ?? 0,
    muertesIniciales: mundo.demographyDynamics.deaths,
    muertesPorCausaIniciales: { ...mundo.demographyDynamics.causes },
  } : undefined;
  let msPared = 0, msCpu = 0;
  const carriles = new Map(listaInvariantes().map(i => [i.id, i.carril]));
  const comprobador = o.comprobar ? crearComprobador({ cadencia: cada === undefined }) : null;
  const leyesEncendidas = LEYES.filter(l => params.v23[l.interruptor]);
  const entorno = (extra: Record<string, unknown> = {}): Record<string, unknown> => ({
    semilla: o.semilla, hasta: o.hasta ?? null, params: o.params ?? null, regimen: o.regimen, interruptores: interruptoresEncendidos(params.v23),
    cadenciaMateria: params.v23.cadenciaMateria, tick: mundo.tick, dia: Math.floor(mundo.tick / TICKS_PER_DAY),
    mortales: mundo.people.filter(p => p.role === 'neighbor').length, fauna: mundo.animals.length, ...extra,
  });
  escribirFila({ tipo: 'inicio', ...entorno(), leyes: leyesEncendidas.map(l => l.id), invariantes: [...carriles.keys()], comprobar: o.comprobar,
    cada: cada ?? 'propia', ticksPorDia: TICKS_PER_DAY, hilos: motor?.telemetria().hilos ?? 1, gpu: params.motor.gpu,
    faunaCerrada: o.faunaCerrada ?? false, faunaInicialPorEspecie: censoEspecies(mundo.animals),
    ...(puertaInicial && { puertaCorta: puertaInicial }) });

  let violaciones = 0, duras = 0, avisoSinContexto = false;
  const fin = (estado: string, dia?: number): number => {
    const medido = mundo.tick;
    const rssPicoKiB = process.resourceUsage().maxRSS;
    const porTick = (fases: Record<string, number>) => Object.fromEntries(Object.entries(fases).map(([fase, ms]) => [fase, ms / medido]));
    const perfil = o.perfil && medido > 0 ? {
      msCpuPorTick: msCpu / medido, msParedPorTick: msPared / medido, ticksPorSegundo: medido * 1000 / msPared,
      ...(medicion ? { cpuPorFaseV23: porTick(medicion.v23!), cpuPorSubfase: porTick(medicion.fases) } : {}), maxRssMiB: rssPicoKiB / 1024,
    } : undefined;
    avance?.cerrar(mundo.tick);
    let digesto: string | undefined;
    if (o.digesto) {
      avance?.entrar('digesto', mundo.tick);
      digesto = digestoCompleto(mundo, archivo, motor?.instantanea().materia, diarios.recetas);
      avance?.salir('digesto', mundo.tick);
    }
    escribirFila({ tipo: 'fin', estado, tick: mundo.tick, dia, violaciones, duras, drenajes, perfil, digesto,
      ...(panel && { puertaCorta: { ...panel, tiemposMs: tiemposPanel(), rssPicoKiB } }) });
    return duras ? 2 : 0;
  };
  const registrar = (lista: Violacion[]): boolean => {
    let dura = false;
    for (const v of lista) {
      violaciones++;
      if (v.gravedad === 'dura') { duras++; dura = true; }
      escribirFila({ tipo: 'violacion', tick: v.tick, ley: leyDe(v, carriles), invariante: v.id, gravedad: v.gravedad, detalle: v.detalle, contexto: v.contexto,
        esperado: v.esperado, observado: v.observado, entorno: entorno() });
    }
    return dura;
  };
  const revisar = (): boolean => {
    if (!o.comprobar) return false;
    avance?.entrar('verificacion', mundo.tick);
    const inicio = panel ? performance.now() : 0;
    // El comprobador por corrida suma a los invariantes los de historia (Δpoblación, acumulados, nacimientos).
    const invariantes = comprobador!(mundo);
    // Los invariantes regionales recorren el mundo residente completo, una cobertura por región del corte.
    if (panel) panel.comprobacionesRegiones += Object.keys(mundo.chunks).length;
    // Los ganchos locales requieren el contexto del dueño, no el mundo reunido.
    const deLeyes = comprobarLeyes(origen, leyesEncendidas);
    if (!motor && !avisoSinContexto && leyesEncendidas.length && !ctxSi(mundo)) {
      avisoSinContexto = true;
      escribirFila({ tipo: 'aviso', tick: mundo.tick, texto: 'Hay leyes encendidas pero el mundo no tiene contexto de dueño (ctxSi): no corren sus comprobar ni I-C/I-R/I-B.' });
    }
    const dura = registrar([...invariantes, ...deLeyes]);
    if (panel) {
      const ms = performance.now() - inicio;
      panel.tiemposMs.comprobacion += ms;
      panel.comprobacionMaximaMs = Math.max(panel.comprobacionMaximaMs, ms);
    }
    avance?.salir('verificacion', mundo.tick);
    return dura;
  };

  let nacidosAntes = mundo.totals.births ?? 0, muertesAntes = mundo.demographyDynamics.deaths;
  let causasAntes = { ...mundo.demographyDynamics.causes };
  let faunaAntes = { ...mundo.animalDynamics };
  if (revisar() && !o.continuar) return fin('violacion');
  let tick = mundo.tick;
  for (let dia = 1; tick < ticks; dia++) {
    const causasFauna: Record<string, number> = { depredación: 0, inanición: 0, senescencia: 0, deshidratación: 0, exposición: 0, 'caza humana': 0 };
    const tiemposDia: number[] = [];
    for (let t = 0; t < TICKS_PER_DAY && tick < ticks; t++) {
      const anterior = tick;
      avance?.entrar('paso', tick);
      if (o.perfil || panel) {
        const cpu = o.perfil ? cpuMs() : 0, pared = performance.now();
        tick = paso();
        const ms = performance.now() - pared;
        if (o.perfil) { msCpu += cpuMs() - cpu; msPared += ms; }
        if (panel) {
          tiemposDia.push(ms);
          panel.pasosMedidos++;
          panel.tiemposMs.paso += ms;
          panel.pasoMaximoMs = Math.max(panel.pasoMaximoMs, ms);
          if (ms > 30_000) panel.pasosSobre30s++;
        }
      } else tick = paso();
      avance?.salir('paso', tick);
      if (panel && tick !== anterior + 1) {
        throw new Error(`El paso saltó del tick ${anterior} al ${tick}.`);
      }
      const toca = cada === undefined || tick % cada === 0;
      const cierraDia = t + 1 === TICKS_PER_DAY || tick === ticks;
      const revisarPaso = toca || Boolean(panel && cierraDia);
      if (!panel || cierraDia || o.comprobar && revisarPaso || demografia && tick % 120 === 0) reunir(tick);
      if (demografia && tick % 120 === 0) demografia.muestra(mundo);
      if (params.v23.fauna) {
        // El coordinador recoge los sucesos confirmados de todos los dueños en el mismo paso.
        const eventos = origen.events;
        for (let i = eventos.length - 1; i >= 0; i--) {
          const evento = eventos[i]!;
          if (evento.tick < tick) break;
          if (evento.kind === 'animal' && evento.text.startsWith('Muere un animal de ')) {
            causasFauna[evento.cause] = (causasFauna[evento.cause] ?? 0) + 1;
          }
        }
      }
      if (revisarPaso && revisar() && !o.continuar) return fin('violacion');
      if (diariosCercaDeCapacidad(origen) || o.drenarCada && tick % o.drenarCada === 0) {
        const r = drenarDiarios(origen, diarios, motor, archivar);
        origen = r.origen;
        drenajes++;
        escribirFila({ tipo: 'drenaje', ...r.drenaje });
      }
    }
    if (!panel && cada !== undefined && tick % cada !== 0 && revisar() && !o.continuar) return fin('violacion');
    avance?.entrar('archivo', tick);
    const inicioArchivo = panel ? performance.now() : 0;
    archivar(origen);
    if (panel) {
      const ms = performance.now() - inicioArchivo;
      panel.tiemposMs.archivo += ms;
      panel.archivoMaximoMs = Math.max(panel.archivoMaximoMs, ms);
    }
    avance?.salir('archivo', tick);
    avance?.entrar('censo', tick);
    const dinamica = mundo.demographyDynamics;
    const fauna = { ...mundo.animalDynamics };
    const muertesFaunaDia = fauna.deaths - faunaAntes.deaths;
    const causasConciliadas = Object.values(causasFauna).reduce((a, b) => a + b, 0) === muertesFaunaDia;
    if (params.v23.fauna && !causasConciliadas) registrar([{ id: 'fauna-causas-diarias', tick, gravedad: 'dura',
      detalle: 'Las causas recogidas de la crónica de todos los dueños no suman las bajas diarias de fauna.',
      esperado: muertesFaunaDia, observado: Object.values(causasFauna).reduce((a, b) => a + b, 0), contexto: causasFauna }]);
    let medicionFauna;
    if (panel) {
      const residente = censoEspecies(mundo.animals), archivado: Record<string, number> = {};
      for (const [clave, especies] of censoRetirado) if (!Object.hasOwn(mundo.chunks, clave)) {
        for (const [especie, n] of Object.entries(especies)) archivado[especie] = (archivado[especie] ?? 0) + n;
      }
      const total = { ...residente };
      for (const [especie, n] of Object.entries(archivado)) total[especie] = (total[especie] ?? 0) + n;
      tiemposDia.sort((a, b) => a - b);
      const chunksResidentes = Object.keys(mundo.chunks).length;
      const censo = (porEspecie: Record<string, number>) => ({ total: Object.values(porEspecie).reduce((a, b) => a + b, 0), porEspecie });
      medicionFauna = { residente: censo(residente), archivado: censo(archivado), total: censo(total), chunksResidentes,
        gestantesResidentes: mundo.animals.filter(a => a.health > 0 && a.cuerpo?.gestacion).length,
        generacionMaxResidente: mundo.animals.reduce((max, a) => a.health > 0 ? Math.max(max, a.generation) : max, 0),
        reservaVegetalMediaKg: reservaVegetalMediaKg(mundo, chunksResidentes), pasoP95Ms: tiemposDia[Math.ceil(tiemposDia.length * 0.95) - 1] };
    }
    const vecinos = mundo.people.filter(p => p.role === 'neighbor');
    const mortales = vecinos.length;
    const nacimientos = mundo.totals.births ?? 0;
    escribirFila({
      tipo: 'dia', dia, tick: mundo.tick, poblacion: mortales, personas: mundo.people.length,
      saludMediaMortales: mortales ? vecinos.reduce((total, p) => total + p.demography.health, 0) / mortales : null,
      ...(panel && { fundadoresMortalesVivos: vecinos.filter(p => fundadores.has(p.id)).length, regionesArchivadas: archivo.size, tiemposMs: tiemposPanel() }),
      nacimientos, nacidosDia: nacimientos - nacidosAntes, muertes: dinamica.deaths, muertesDia: dinamica.deaths - muertesAntes,
      muertesPorCausa: { ...dinamica.causes }, muertesPorCausaDia: Object.fromEntries(Object.entries(dinamica.causes).map(([k, v]) => [k, v - (causasAntes[k as keyof typeof causasAntes] ?? 0)])),
      fauna: mundo.animals.length, faunaDinamica: fauna,
      faunaDinamicaDia: {
        births: fauna.births - faunaAntes.births, deaths: muertesFaunaDia,
        predations: fauna.predations - faunaAntes.predations, humanHunts: fauna.humanHunts - faunaAntes.humanHunts,
        waterConsumed: fauna.waterConsumed - faunaAntes.waterConsumed, plantConsumed: fauna.plantConsumed - faunaAntes.plantConsumed,
      },
      faunaMuertesPorCausaDia: causasFauna, ...(params.v23.fauna && { causasFaunaConciliadas: causasConciliadas }),
      ...(medicionFauna && { medicionFauna }),
      vistasMedias: vistasMedias(mundo.tiles),
      humedadInterior: cuantilesHumedad(mundo.tiles),
      comunidades: mundo.communities.length, estructuras: mundo.structures.length,
      reparacionesAcumuladas: mundo.inventionDynamics.repairs, ruinasAcumuladas: mundo.inventionDynamics.ruins ?? 0,
      totales: { ...mundo.totals }, conservacion: balanceConservacion(mundo), violaciones, duras,
      ...(demografia && { demografia: demografia.cierre(mundo, archivo.keys()) }),
      ...(params.motor.gpu.length ? { gpuMateria: diagnosticoMateriaGpu(mundo) } : {}),
    });
    avance?.salir('censo', tick);
    nacidosAntes = nacimientos; muertesAntes = dinamica.deaths; causasAntes = { ...dinamica.causes };
    faunaAntes = fauna;
    if (!panel && mortales === 0) return fin('extinta', dia);
    if (o.topeMortales && mortales >= o.topeMortales) return fin('tope', dia);
  }
  return fin(duras ? 'violacion' : 'completo');
}

/**
 * Escribe un valor en el hash por lo que vale, no por cómo lo guarda V8. `v8.serialize` codifica el mismo dato de
 * forma distinta según la historia del proceso (entero pequeño o double, arreglo denso o disperso): una región archivada
 * idéntica dio 83 644 bytes la primera vez y 84 652 las siguientes, y el digesto cambiaba con solo calcularlo dos veces.
 * Las claves van ordenadas y las de valor `undefined` se omiten, como en `digestoCanonico`.
 */
class EscritorCanonico {
  #partes: string[] = []; #largo = 0;
  constructor(private readonly hash: Hash) {}
  #texto(t: string): void { this.#partes.push(t); this.#largo += t.length; if (this.#largo > 1 << 16) this.vaciar(); }
  vaciar(): void { if (this.#partes.length) { this.hash.update(this.#partes.join('')); this.#partes = []; this.#largo = 0; } }
  valor(v: unknown): void {
    if (v === null) return this.#texto('N');
    switch (typeof v) {
      case 'undefined': return this.#texto('U');
      case 'boolean': return this.#texto(v ? 'T' : 'F');
      case 'number': return this.#texto(`n${Object.is(v, -0) ? '-0' : String(v)};`);
      case 'bigint': return this.#texto(`b${v};`);
      case 'string': return this.#texto(`s${JSON.stringify(v)}`);
      case 'object': break;
      default: throw new TypeError(`digestoCompleto: valor no codificable (${typeof v}).`);
    }
    if (ArrayBuffer.isView(v) || v instanceof ArrayBuffer || v instanceof SharedArrayBuffer) {
      const bytes = ArrayBuffer.isView(v) ? new Uint8Array(v.buffer, v.byteOffset, v.byteLength) : new Uint8Array(v);
      this.#texto(`v${ArrayBuffer.isView(v) ? v.constructor.name : 'Buffer'}:${bytes.byteLength};`);
      this.vaciar();
      this.hash.update(bytes);
      return;
    }
    if (Array.isArray(v)) {
      this.#texto('[');
      for (let i = 0; i < v.length; i++) if (i in v) this.valor(v[i]); else this.#texto('H');
      return this.#texto(']');
    }
    if (v instanceof Map || v instanceof Set) {
      this.#texto(v instanceof Map ? 'M{' : 'S{');
      for (const entrada of v) this.valor(entrada);
      return this.#texto('}');
    }
    if (v instanceof Date) return this.#texto(`D${v.getTime()};`);
    this.#texto('{');
    const objeto = v as Record<string, unknown>;
    for (const clave of Object.keys(objeto).sort((a, b) => a < b ? -1 : a > b ? 1 : 0)) {
      if (objeto[clave] === undefined) continue;
      this.#texto(`k${JSON.stringify(clave)}`);
      this.valor(objeto[clave]);
    }
    this.#texto('}');
  }
}

export function digestoCompleto(mundo: World, archivo: ReadonlyMap<string, Buffer>, reunida?: Instantanea['materia'],
  recetas: ReadonlyMap<string, TechnologyRecipe> = new Map()): string {
  const dueno = duenoSi(mundo);
  const materia = reunida === undefined ? dueno?.instantaneaMateria(dueno.pendientes()) : reunida;
  const hash = createHash('sha256').update(digestoCanonico(sinColasDeDurabilidad(mundo, recetas)));
  const escritor = new EscritorCanonico(hash);
  escritor.valor([mundo.siguienteUid, mundo.people.map(p => p.uid), mundo.animals.map(a => a.uid), materia]);
  for (const [clave, datos] of [...archivo].sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0)) escritor.valor([clave, deserialize(datos)]);
  escritor.vaciar();
  return hash.digest('hex');
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  if (process.argv.includes('--help')) {
    process.stdout.write(readFileSync(fileURLToPath(import.meta.url), 'utf8').split('\n').slice(1, 30).join('\n') + '\n');
  } else {
    (async () => {
      const o = argumentosEncender(process.argv.slice(2));
      if (o.salida) writeFileSync(o.salida, '');
      process.title = 'atlas-encender';
      const codigo = await encender(o, fila => {
        const linea = `${JSON.stringify(fila)}\n`;
        process.stdout.write(linea);
        if (o.salida) appendFileSync(o.salida, linea);
      });
      process.exitCode = codigo;
    })().catch(error => { process.stderr.write(`${error instanceof Error ? error.stack : String(error)}\n`); process.exitCode = 1; });
  }
}
