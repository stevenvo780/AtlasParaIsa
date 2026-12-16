/**
 * Resume en solo lectura el slot 0 de un `world.sqlite` maduro: demografía, obras, fauna, territorio, técnica y ecología.
 * CLI: `npx tsx scripts/ops/resumen-mundo-maduro.mts --base <world.sqlite> [--salida out.json]`.
 * Abre SQLite con `query_only`, sin migrar ni guardar; el JSON va a `--salida` o a stdout.
 */
import { DatabaseSync } from 'node:sqlite';
import { existsSync, statSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { RULES_VERSION, TICKS_PER_DAY, type World } from '../../src/world/index.js';
import { readStoredSnapshot } from '../../src/server/snapshot-parts.js';

const CAUSAS = ['starvation', 'dehydration', 'exposure', 'senescence'] as const;
const BASICAS = ['eat', 'drink', 'rest'] as const;
const OBRA_OFICIO = ['build', 'craft', 'repair', 'invent', 'research', 'farm', 'gather', 'forage', 'hunt'] as const;
const COOPERACION = ['cooperate', 'share', 'approach', 'accompany'] as const;

type Registro = Record<string, unknown>;

function argumentos(argv: string[]): { base: string; salida?: string } {
  const result: { base?: string; salida?: string } = {};
  for (let i = 0; i < argv.length; i++) {
    const flag = argv[i]!;
    if (!['--base', '--salida'].includes(flag)) throw new Error(`Opción desconocida: ${flag}`);
    const value = argv[++i];
    if (!value || value.startsWith('--')) throw new Error(`Falta el valor de ${flag}.`);
    const key = flag.slice(2) as 'base' | 'salida';
    if (result[key] !== undefined) throw new Error(`Opción repetida: ${flag}`);
    result[key] = value;
  }
  if (!result.base) throw new Error('Uso: npx tsx scripts/ops/resumen-mundo-maduro.mts --base <world.sqlite> [--salida out.json]');
  return result as { base: string; salida?: string };
}

function objeto(value: unknown, nombre: string): Registro {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error(`La instantánea no contiene ${nombre} válido.`);
  return value as Registro;
}

const pct = (parte: number, total: number): number => (total > 0 ? Math.round((parte / total) * 10000) / 100 : 0);

/** Lee solo el slot 0 en modo de solo lectura, sin migrar ni guardar el mundo. */
function leer(path: string): { world: World; snapshotBytes: number; tablas: Registro; clavesChunksTabla: string[] } {
  if (!existsSync(path)) throw new Error(`No existe la base SQLite: ${path}`);
  const db = new DatabaseSync(path, { readOnly: true });
  try {
    db.exec('PRAGMA query_only=ON');
    db.exec('BEGIN');
    const snapshot = readStoredSnapshot(db, 0);
    if (!snapshot) throw new Error('La base no tiene una instantánea vigente en slot 0.');
    const world = objeto(snapshot.value, 'mundo') as unknown as World;
    if (!Number.isSafeInteger(world.tick) || world.tick < 0 || !Array.isArray(world.people)
      || !Array.isArray(world.animals) || !Array.isArray(world.structures) || !world.totals
      || !world.demographyDynamics || !world.animalDynamics || !world.inventionDynamics)
      throw new Error('La instantánea del slot 0 no tiene los campos necesarios para resumir el mundo.');
    const tablas: Registro = {};
    for (const tabla of ['snapshot_parts', 'snapshot_matter_parts']) {
      try {
        const fila = db.prepare(`SELECT COUNT(*) AS n, COALESCE(SUM(LENGTH(body)),0) AS bytes FROM main.${tabla}`).get() as { n: number; bytes: number };
        tablas[tabla] = { filas: Number(fila.n), bytes: Number(fila.bytes) };
      } catch { tablas[tabla] = { filas: 0, bytes: 0 }; }
    }
    // La tabla `chunks` guarda todo chunk alguna vez persistido: sin ella la
    // geometría solo ve los activos en memoria y la cruz histórica es invisible.
    let clavesChunksTabla: string[] = [];
    try {
      clavesChunksTabla = (db.prepare('SELECT DISTINCT key FROM main.chunks').all() as Array<{ key: string }>).map(f => f.key);
    } catch { clavesChunksTabla = []; }
    db.exec('COMMIT');
    return { world, snapshotBytes: snapshot.snapshotBytes, tablas, clavesChunksTabla };
  } finally { db.close(); }
}

const RADIO_NUCLEO = 120;

interface ObraCruda {
  cells?: Array<{ x: number; y: number }>; condition?: number; site?: unknown;
  water?: number; food?: number;
  faseObra?: { terminada: boolean; pendientes: unknown[]; enRuinas?: true; cobijo?: number };
  piezas?: unknown[]; obraMaterial?: { piezas: unknown[]; pendiente: unknown; terminada: boolean; enRuinas?: true };
}

interface PlanoCrudo {
  uses?: number; generation?: number;
  planoMaterial?: { area?: number };
}

interface RecetaCruda { generacion?: number }
interface TecnicaCruda { recetas?: RecetaCruda[]; proceso?: unknown }
interface PersonaCruda {
  role?: string; communityId?: string | null; agreement?: unknown;
  genome?: { generation?: number; mutations?: number; cooperation?: number; learningRate?: number };
  traits?: { resilience?: number; curiosity?: number; sociability?: number; care?: number; industriousness?: number };
  skills?: Record<string, number>;
  tecnica?: TecnicaCruda;
  technology?: { tecnica?: TecnicaCruda };
}

interface ComunidadCruda {
  members?: unknown[];
  culture?: { sharing?: number; stewardship?: number; openness?: number };
}

interface TeselaCruda {
  x?: number; y?: number; terrain?: string;
  food?: number; vegetation?: number; cultivation?: number; traffic?: number; paved?: number;
}

const magnitud = (n: unknown): number => typeof n === 'number' && Number.isFinite(n) ? n : 0;
const redondear = (n: number, decimales: number): number => {
  if (!Number.isFinite(n)) return 0;
  const f = 10 ** decimales;
  return Math.round(n * f) / f;
};
/** Único campo de área real en `Blueprint`. Sin `planoMaterial.area` finito > 0 no hay magnitud. */
const areaPlano = (b: PlanoCrudo): number | null => {
  const a = b.planoMaterial?.area;
  return typeof a === 'number' && Number.isFinite(a) && a > 0 ? a : null;
};
const tecnicaDe = (p: PersonaCruda): TecnicaCruda | undefined => p.tecnica ?? p.technology?.tecnica;
const mediana = (ns: number[]): number => { const s = [...ns].sort((a, b) => a - b); return s.length ? s[Math.floor(s.length / 2)]! : 0; };
const estadistica = (ns: number[]): { min: number; mediana: number; max: number } | null => {
  if (!ns.length) return null;
  return { min: Math.min(...ns), mediana: mediana(ns), max: Math.max(...ns) };
};
const rango = (ns: number[]): { min: number; max: number } | null => {
  if (!ns.length) return null;
  return { min: redondear(Math.min(...ns), 4), max: redondear(Math.max(...ns), 4) };
};
const media = (ns: number[], decimales: number): number | null => {
  if (!ns.length) return null;
  let s = 0;
  for (const n of ns) s += n;
  const m = s / ns.length;
  return Number.isFinite(m) ? redondear(m, decimales) : 0;
};

/** Desglose de obras desde el estado guardado. `terminadaConCobijo` usa
 * `faseObra.cobijo` si el guardado lo trae y, si no, `condition > 0` como
 * sustituto declarado en `cobijoFuente`. Las clases son disjuntas salvo
 * `terminada`, que suma con y sin cobijo. */
function obras(world: World) {
  // Principio VII: con obra V23 el almacén vive en lotes; s.water/s.food son adorno y no se reportan como 0.
  const usaObraV23 = Boolean((world as { params?: { v23?: { obra?: boolean } } }).params?.v23?.obra)
    || (world.structures as ObraCruda[]).some(s => Boolean(s.obraMaterial || s.faseObra));
  const d = { total: 0, vacia: 0, parcial: 0, terminada: 0, terminadaConCobijo: 0, terminadaSinCobijo: 0,
    ruina: 0, ruinaConPiezas: 0, sinObraMaterial: 0, tamanoMaxCeldas: 0, conCobijoFuente: 'faseObra.cobijo|condition>0' };
  let conAguaAlmacenada = 0, aguaAlmacenadaTotal = 0, conComidaAlmacenada = 0, comidaAlmacenadaTotal = 0;
  for (const s of world.structures as ObraCruda[]) {
    d.total++;
    d.tamanoMaxCeldas = Math.max(d.tamanoMaxCeldas, s.cells?.length ?? 1);
    if (!usaObraV23) {
      const water = magnitud(s.water), food = magnitud(s.food);
      if (water > 0) { conAguaAlmacenada++; aguaAlmacenadaTotal += water; }
      if (food > 0) { conComidaAlmacenada++; comidaAlmacenadaTotal += food; }
    }
    const obra = s.obraMaterial;
    const piezas = obra?.piezas?.length ?? s.piezas?.length ?? 0;
    const terminada = obra?.terminada ?? s.faseObra?.terminada;
    const enRuinas = obra?.enRuinas ?? s.faseObra?.enRuinas;
    if (enRuinas) { if (piezas > 0) d.ruinaConPiezas++; else d.ruina++; continue; }
    if (terminada === undefined && !obra && !s.faseObra) { d.sinObraMaterial++; continue; }
    if (terminada) {
      d.terminada++;
      const cobijo = s.faseObra?.cobijo;
      if ((cobijo !== undefined ? cobijo > 0 : (s.condition ?? 0) > 0)) d.terminadaConCobijo++; else d.terminadaSinCobijo++;
    } else if (piezas === 0 && !obra?.pendiente && !s.site) d.vacia++;
    else d.parcial++;
  }
  const lista = Array.isArray(world.blueprints) ? world.blueprints as PlanoCrudo[] : [];
  let areaMaxima: number | null = null, usosMaximo = 0, generacionMaxima = 0;
  for (const b of lista) {
    const area = areaPlano(b);
    if (area !== null) areaMaxima = areaMaxima === null ? area : Math.max(areaMaxima, area);
    usosMaximo = Math.max(usosMaximo, magnitud(b.uses));
    generacionMaxima = Math.max(generacionMaxima, magnitud(b.generation));
  }
  return {
    ...d, almacenamientoEscalarDisponible: !usaObraV23,
    conAguaAlmacenada: usaObraV23 ? null : conAguaAlmacenada,
    aguaAlmacenadaTotal: usaObraV23 ? null : redondear(aguaAlmacenadaTotal, 3),
    conComidaAlmacenada: usaObraV23 ? null : conComidaAlmacenada,
    comidaAlmacenadaTotal: usaObraV23 ? null : redondear(comidaAlmacenadaTotal, 3),
    planos: { total: lista.length, areaMaxima, usosMaximo, generacionMaxima },
  };
}

function acciones(world: World) {
  const actual: Record<string, number> = {}, acumulada: Record<string, number> = {};
  for (const p of world.people) {
    actual[p.action] = (actual[p.action] ?? 0) + 1;
    for (const [k, v] of Object.entries(p.activity ?? {})) if (Number.isFinite(v)) acumulada[k] = (acumulada[k] ?? 0) + v;
  }
  const resumen = (dist: Record<string, number>) => {
    const total = Object.values(dist).reduce((a, b) => a + b, 0);
    const suma = (claves: readonly string[]) => claves.reduce((a, k) => a + (dist[k] ?? 0), 0);
    const basicas = suma(BASICAS), obraOficio = suma(OBRA_OFICIO), cooperacion = suma(COOPERACION), exploracion = dist.explore ?? 0;
    return { total, porAccion: dist,
      basicasEatDrinkRest: { n: basicas, porcentaje: pct(basicas, total) },
      obraOficio: { n: obraOficio, porcentaje: pct(obraOficio, total) },
      cooperacion: { n: cooperacion, porcentaje: pct(cooperacion, total) },
      exploracion: { n: exploracion, porcentaje: pct(exploracion, total) },
      otras: { n: Math.max(0, total - basicas - obraOficio - cooperacion - exploracion),
        porcentaje: pct(Math.max(0, total - basicas - obraOficio - cooperacion - exploracion), total) } };
  };
  return { actual: resumen(actual), acumulada: resumen(acumulada) };
}

const parseClave = (k: string): [number, number] => { const [cx, cy] = k.split(',').map(Number); return [cx ?? 0, cy ?? 0]; };

export function comunidadesDetalle(world: World) {
  const lista = Array.isArray(world.communities) ? world.communities as ComunidadCruda[] : [];
  const mortales = (world.people as PersonaCruda[]).filter(p => p.role === 'neighbor');
  const mortalesAfiliados = mortales.filter(p => p.communityId != null).length;
  const tamanos = lista.map(c => Array.isArray(c.members) ? c.members.length : 0);
  const sharing = lista.map(c => magnitud(c.culture?.sharing));
  const stewardship = lista.map(c => magnitud(c.culture?.stewardship));
  const openness = lista.map(c => magnitud(c.culture?.openness));
  return {
    total: lista.length,
    afiliados: {
      mortalesAfiliados,
      porcentajeMortalesAfiliados: pct(mortalesAfiliados, mortales.length),
    },
    tamano: estadistica(tamanos),
    culturaRango: lista.length ? {
      sharing: rango(sharing)!, stewardship: rango(stewardship)!, openness: rango(openness)!,
    } : null,
    acuerdosVigentes: world.people.filter(p => (p as { agreement?: unknown }).agreement !== undefined).length,
  };
}

export function evolucion(world: World) {
  const mortales = (world.people as PersonaCruda[]).filter(p => p.role === 'neighbor');
  const gens = mortales.map(p => p.genome?.generation).filter((n): n is number => typeof n === 'number' && Number.isFinite(n));
  const muts = mortales.map(p => p.genome?.mutations).filter((n): n is number => typeof n === 'number' && Number.isFinite(n));
  const rasgo = (leer: (p: PersonaCruda) => unknown) => media(mortales.map(p => magnitud(leer(p))), 4);
  return {
    generacion: estadistica(gens),
    mutacionesMedia: media(muts, 4),
    rasgosMedios: mortales.length ? {
      resilience: rasgo(p => p.traits?.resilience)!,
      curiosity: rasgo(p => p.traits?.curiosity)!,
      sociability: rasgo(p => p.traits?.sociability)!,
      care: rasgo(p => p.traits?.care)!,
      industriousness: rasgo(p => p.traits?.industriousness)!,
      cooperation: rasgo(p => p.genome?.cooperation)!,
      learningRate: rasgo(p => p.genome?.learningRate)!,
    } : null,
  };
}

export function tecnica(world: World) {
  const mortales = (world.people as PersonaCruda[]).filter(p => p.role === 'neighbor');
  let conRecetas = 0, maxRecetasPorPersona = 0, generacionMaxRecetaV23 = 0, procesosEnCurso = 0, especialistas = 0;
  for (const p of mortales) {
    const t = tecnicaDe(p);
    const recetas = Array.isArray(t?.recetas) ? t.recetas : [];
    if (recetas.length > 0) conRecetas++;
    maxRecetasPorPersona = Math.max(maxRecetasPorPersona, recetas.length);
    for (const r of recetas) generacionMaxRecetaV23 = Math.max(generacionMaxRecetaV23, magnitud(r.generacion));
    if (t?.proceso != null) procesosEnCurso++;
    const skills = p.skills ?? {};
    let especialista = false;
    for (const v of Object.values(skills)) if (magnitud(v) >= 0.75) { especialista = true; break; }
    if (especialista) especialistas++;
  }
  const n = mortales.length;
  return {
    personasConRecetasV23: { n: conRecetas, porcentaje: pct(conRecetas, n) },
    maxRecetasPorPersona,
    generacionMaxRecetaV23,
    procesosEnCurso,
    especialistas: { n: especialistas, porcentaje: pct(especialistas, n) },
    denominador: 'mortales' as const,
  };
}

export function ecologiaNucleo(world: World) {
  const teselas = Array.isArray(world.tiles) ? world.tiles as TeselaCruda[] : [];
  let teselasTierra = 0, comida = 0, vegetacion = 0, conComida = 0, cultivadas = 0, senderos = 0, pavimentadas = 0;
  for (const t of teselas) {
    if (t.terrain === 'water' || Math.hypot(magnitud(t.x), magnitud(t.y)) > RADIO_NUCLEO) continue;
    teselasTierra++;
    const food = magnitud(t.food), veg = magnitud(t.vegetation);
    comida += food; vegetacion += veg;
    if (food > 0.1) conComida++;
    if (magnitud(t.cultivation) > 0.05) cultivadas++;
    if (magnitud(t.traffic) >= 0.25) senderos++;
    if (magnitud(t.paved) >= 0.5) pavimentadas++;
  }
  return {
    radio: RADIO_NUCLEO, teselasTierra,
    comidaMedia: teselasTierra ? redondear(comida / teselasTierra, 4) : 0,
    vegetacionMedia: teselasTierra ? redondear(vegetacion / teselasTierra, 4) : 0,
    porcentajeConComida: pct(conComida, teselasTierra),
    cultivadas, senderos, pavimentadas,
  };
}

/** Geometría territorial sobre la unión activos ∪ tabla `chunks`. `formaCruz`
 * se decide con centro fijo (0,0): en cada dirección cardinal cuentan los
 * chunks con |perpendicular| <= banda y avance >= 20 desde el centro; cruz si
 * los 4 brazos tienen >= 10 en banda 2. La banda 4 se reporta como sensibilidad:
 * si su veredicto difiere del de banda 2, la detección es `desconocido`. */
function geometria(world: World, tablas: Registro, snapshotBytes: number, base: string, clavesChunksTabla: string[]) {
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
  for (const t of world.tiles) { if (t.x < minX) minX = t.x; if (t.x > maxX) maxX = t.x; if (t.y < minY) minY = t.y; if (t.y > maxY) maxY = t.y; }
  const ancho = world.tiles.length ? maxX - minX + 1 : 0, alto = world.tiles.length ? maxY - minY + 1 : 0;
  const activos = new Set(Object.keys(world.chunks ?? {}));
  const enTabla = new Set(clavesChunksTabla);
  const union = new Set([...activos, ...enTabla]);
  const solape = [...activos].filter(k => enTabla.has(k)).length;
  const puntos = [...union].map(parseClave);
  const brazos = (banda: number) => ({
    norte: puntos.filter(([cx, cy]) => Math.abs(cx) <= banda && cy <= -20).length,
    sur: puntos.filter(([cx, cy]) => Math.abs(cx) <= banda && cy >= 20).length,
    este: puntos.filter(([cx, cy]) => Math.abs(cy) <= banda && cx >= 20).length,
    oeste: puntos.filter(([cx, cy]) => Math.abs(cy) <= banda && cx <= -20).length,
  });
  const b2 = brazos(2), b4 = brazos(4);
  const cruzEn = (b: ReturnType<typeof brazos>) => b.norte >= 10 && b.sur >= 10 && b.este >= 10 && b.oeste >= 10;
  const compacidad = ancho * alto > 0 ? Math.round((world.tiles.length / (ancho * alto)) * 10000) / 100 : 0;
  const activosPts = [...activos].map(parseClave);
  return {
    chunksActivos: activos.size, chunksArchivados: enTabla.size, chunksSolapeActivosArchivados: solape,
    chunksUnion: union.size, chunksRetiradosEnMemoria: world.retiredChunks?.length ?? 0,
    chunksDescubiertos: world.discoveredChunks ?? union.size, teselas: world.tiles.length,
    boundingBox: world.tiles.length ? { minX, maxX, minY, maxY, ancho, alto } : null,
    compacidadPorcentaje: compacidad,
    cruz: {
      centroReferencia: { cx: 0, cy: 0, origen: 'fijo (0,0)' },
      medianaNucleoActivo: { cx: mediana(activosPts.map(p => p[0])), cy: mediana(activosPts.map(p => p[1])) },
      avanceMinimo: 20, umbralBrazo: 10,
      brazosBanda2: b2, brazosBanda4: b4,
      sensibilidad: cruzEn(b2) === cruzEn(b4) ? 'consistente' : 'desconocido',
      formaCruz: cruzEn(b2),
    },
    snapshotBytes, tamanos: { ...tablas, ficheroBytes: statSync(base).size },
  };
}

export function resumenMundoMaduro(base: string) {
  const ruta = resolve(base);
  const { world, snapshotBytes, tablas, clavesChunksTabla } = leer(ruta);
  const muertes = Object.fromEntries(CAUSAS.map(c => [c, world.demographyDynamics.causes[c] ?? 0])) as Record<string, number>;
  const conocidas = Object.values(muertes).reduce((a, b) => a + b, 0);
  const porEspecie: Record<string, number> = {};
  for (const a of world.animals) porEspecie[a.species] = (porEspecie[a.species] ?? 0) + 1;
  const { births, deaths } = world.animalDynamics;
  const paved = world.tiles.filter(t => (t.paved ?? 0) >= 0.5).length;
  return {
    base: ruta, tick: world.tick, diaSimulado: Math.round((world.tick / TICKS_PER_DAY) * 100) / 100,
    versionReglas: world.version ?? RULES_VERSION,
    demografia: {
      poblacion: world.people.length,
      poblacionMortal: world.people.filter(p => p.role === 'neighbor').length,
      nacimientos: world.totals.births ?? 0, muertes: world.demographyDynamics.deaths,
      muertesPorCausa: { ...muertes, otras: Math.max(0, world.demographyDynamics.deaths - conocidas) },
      comunidades: world.communities?.length ?? 0,
    },
    acciones: acciones(world),
    obras: obras(world),
    economiaCultura: {
      trade: world.totals.trade ?? 0, constructionHelp: world.totals.constructionHelp ?? 0,
      teaching: world.totals.teaching ?? 0, cooperation: world.totals.cooperation ?? 0,
      conflicts: world.totals.conflicts ?? 0,
      roadsPaved: { contador: world.totals.roadsPaved ?? 0, teselasPavimentadas: paved },
      repairs: world.inventionDynamics.repairs ?? 0, ruins: world.inventionDynamics.ruins ?? 0,
      recetasPerdidas: world.totals.recetasPerdidas ?? 0,
      recetasRedescubiertas: world.totals.recetasRedescubiertas ?? 0,
      inventionDynamics: { ...world.inventionDynamics },
    },
    fauna: { total: world.animals.length, porEspecie, births, deaths,
      razonNacimientosMuertes: deaths > 0 ? Math.round((births / deaths) * 10000) / 10000 : null,
      predations: world.animalDynamics.predations ?? 0, humanHunts: world.animalDynamics.humanHunts ?? 0 },
    territorio: geometria(world, tablas, snapshotBytes, ruta, clavesChunksTabla),
    comunidadesDetalle: comunidadesDetalle(world),
    evolucion: evolucion(world),
    tecnica: tecnica(world),
    ecologiaNucleo: ecologiaNucleo(world),
  };
}

function main(): void {
  const options = argumentos(process.argv.slice(2));
  const informe = resumenMundoMaduro(options.base);
  const json = `${JSON.stringify(informe, null, 2)}\n`;
  if (options.salida) writeFileSync(resolve(options.salida), json, 'utf8');
  else process.stdout.write(json);
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  try { main(); } catch (error) { process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`); process.exitCode = 1; }
}
