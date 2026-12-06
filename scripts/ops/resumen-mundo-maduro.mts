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

interface ObraCruda {
  cells?: Array<{ x: number; y: number }>; condition?: number; site?: unknown;
  faseObra?: { terminada: boolean; pendientes: unknown[]; enRuinas?: true; cobijo?: number };
  piezas?: unknown[]; obraMaterial?: { piezas: unknown[]; pendiente: unknown; terminada: boolean; enRuinas?: true };
}

/** Desglose de obras desde el estado guardado. `terminadaConCobijo` usa
 * `faseObra.cobijo` si el guardado lo trae y, si no, `condition > 0` como
 * sustituto declarado en `cobijoFuente`. Las clases son disjuntas salvo
 * `terminada`, que suma con y sin cobijo. */
function obras(world: World) {
  const d = { total: 0, vacia: 0, parcial: 0, terminada: 0, terminadaConCobijo: 0, terminadaSinCobijo: 0,
    ruina: 0, ruinaConPiezas: 0, sinObraMaterial: 0, tamanoMaxCeldas: 0, conCobijoFuente: 'faseObra.cobijo|condition>0' };
  for (const s of world.structures as ObraCruda[]) {
    d.total++;
    d.tamanoMaxCeldas = Math.max(d.tamanoMaxCeldas, s.cells?.length ?? 1);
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
  return d;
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
const mediana = (ns: number[]): number => { const s = [...ns].sort((a, b) => a - b); return s.length ? s[Math.floor(s.length / 2)]! : 0; };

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
