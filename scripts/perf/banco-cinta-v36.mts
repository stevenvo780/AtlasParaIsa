/**
 * V36 · Banco del hilo Escritor de Cinta a escala de producción (día 89: 922 chunks = 236.032 teselas, 2.190 mortales,
 * 7.310 animales, 1.455 obras). Alimenta `EscritorCinta.registrar` con cortes con la forma que produce `vista.ts`:
 * cada página con cambio visible llega como 256 teselas nuevas (`{...celda, x, y, mat, T}`), las personas y los animales
 * se mueven y cambian telemetría en cada fotograma, y el reloj de inactividad cierra L0 cada ~900 ms como en el hilo.
 *
 *   tsx scripts/perf/banco-cinta-v36.mts [--chunks 922] [--personas 2190] [--animales 7310] [--obras 1455]
 *     [--fotogramas 240] [--cambio 0.5] [--calentar 20] [--dir /tmp] [--salida informe.json]
 *
 * Mide por fotograma: ms de pared y de CPU de `registrar` (+ el cierre de L0 del reloj), heap y RSS, y al final los
 * bytes CNT2 por nivel y una huella SHA-256 de lo grabado (segmentos `.cnt` en orden): dos versiones del escritor que
 * graban lo mismo para la misma entrada dan la misma huella. El desglose por función se saca con `--cpu-prof`
 * (`node --cpu-prof --import tsx ...` y `scripts/perf/cpuprof.ts resumen <perfil> --raiz registrar`).
 */
import { createHash } from 'node:crypto';
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { EscritorCinta, perfilEscritorHilo } from '../../src/server/cinta/escritor.js';
import type { CorteConBajas } from '../../src/server/cinta/vista.js';
import type { Apertura } from '../../src/shared/cinta.js';
import type { AnimalView, PersonView, StructureView, Tile, WorldView } from '../../src/shared/types.js';
import { TICKS_PER_DAY } from '../../src/world/mundo/tipos.js';

const { values } = parseArgs({ options: {
  chunks: { type: 'string' }, personas: { type: 'string' }, animales: { type: 'string' }, obras: { type: 'string' },
  fotogramas: { type: 'string' }, cambio: { type: 'string' }, calentar: { type: 'string' }, dir: { type: 'string' },
  salida: { type: 'string' }, conservar: { type: 'boolean' },
} });
const num = (v: string | undefined, d: number) => v === undefined ? d : Number(v);
const CHUNKS = num(values.chunks, 922), PERSONAS = num(values.personas, 2190), ANIMALES = num(values.animales, 7310);
const OBRAS = num(values.obras, 1455), FOTOGRAMAS = num(values.fotogramas, 240), CAMBIO = num(values.cambio, 0.5);
const CALENTAR = num(values.calentar, 20);
const LADO = 16, CELDAS = LADO * LADO;

// Azar determinista: la misma entrada en todas las corridas (requisito para comparar la huella).
let semilla = 0x9e3779b9;
const azar = () => (semilla = (Math.imul(1664525, semilla) + 1013904223) >>> 0) / 2 ** 32;
const elegir = <T,>(l: readonly T[]): T => l[Math.floor(azar() * l.length)]!;
const q2 = (n: number) => Math.round(n * 100) / 100;
const f32 = (n: number) => Math.fround(n);
const u8 = (n: number) => Math.round(Math.min(1, Math.max(0, n)) * 255) / 255;

// Páginas en un rectángulo casi cuadrado, como un mundo que creció alrededor del origen.
const anchoP = Math.ceil(Math.sqrt(CHUNKS));
const paginas = Array.from({ length: CHUNKS }, (_, i) => [i % anchoP - (anchoP >> 1), Math.floor(i / anchoP) - (anchoP >> 1)] as const);
const LADO_MUNDO = anchoP * LADO;
const ORIGEN = -(anchoP >> 1) * LADO;

const TERRENOS = ['meadow', 'soil', 'water', 'shelter'] as const;
const BIOMAS = ['forest', 'grassland', 'wetland', 'mountain'] as const;
type Celda = Omit<Tile, 'x' | 'y'>;
// La vista de página (`VistaPaginaFotograma`): campos de la proyección redondeados a milésimas, como `projectTileWithoutPosition`.
const celdas: Celda[][] = paginas.map(() => Array.from({ length: CELDAS }, (): Celda => {
  const v = Math.round(azar() * 1000) / 1000;
  return { terrain: elegir(TERRENOS), biome: elegir(BIOMAS), elevation: Math.round(azar() * 100) / 100,
    moisture: Math.round(azar() * 1000) / 1000, food: Math.round(azar() * 1000) / 1000, vegetation: v, feature: 'none',
    growth: v, fertility: Math.round(azar() * 1000) / 1000, stone: 1, variety: Math.floor(azar() * 5), life: Math.round(azar() * 100) / 100,
    ...(azar() < 0.1 ? { traffic: Math.round(azar() * 1000) / 1000 } : {}) };
}));
// La columna binaria: temperatura (f32) y tres materiales (fracción en u8).
const temperatura = paginas.map(() => Float32Array.from({ length: CELDAS }, () => 280 + azar() * 20));
const materiales = paginas.map(() => Array.from({ length: CELDAS }, () => [[1 + Math.floor(azar() * 40), u8(azar())], [41 + Math.floor(azar() * 40), u8(azar())]] as [number, number][]));

/** Exactamente lo que `teselas()` de `vista.ts` arma por celda de una página entregada. */
function teselasPagina(p: number): Tile[] {
  const [px, py] = paginas[p]!, base = celdas[p]!, T = temperatura[p]!, mat = materiales[p]!;
  const tiles: Tile[] = new Array(CELDAS);
  for (let i = 0; i < CELDAS; i++) {
    const t: Tile = { ...base[i]!, x: px * LADO + i % LADO, y: py * LADO + Math.floor(i / LADO) } as Tile;
    t.mat = mat[i]!.map(([id, f]) => [id, f]);
    t.T = T[i]!;
    tiles[i] = t;
  }
  return tiles;
}

/** Un paso de 4 ticks de una página viva: la temperatura deriva siempre; vegetación, humedad y alimento a veces. */
function evolucionarPagina(p: number): void {
  const base = celdas[p]!, T = temperatura[p]!, mat = materiales[p]!;
  for (let i = 0; i < CELDAS; i++) {
    T[i] = f32(T[i]! + (azar() - 0.5) * 0.6);
    if (azar() < 0.35) {
      const c = base[i]!;
      const v = Math.min(1, Math.max(0, c.vegetation + (azar() - 0.45) * 0.02));
      base[i] = { ...c, vegetation: Math.round(v * 1000) / 1000, growth: Math.round(v * 1000) / 1000,
        moisture: Math.round(Math.min(1, Math.max(0, c.moisture + (azar() - 0.5) * 0.01)) * 1000) / 1000,
        food: Math.round(Math.min(1, Math.max(0, c.food + (azar() - 0.5) * 0.015)) * 1000) / 1000 };
    }
    if (azar() < 0.05) mat[i]![0]![1] = u8(azar());
  }
}

const ACCIONES = ['explore', 'eat', 'forage', 'drink', 'rest', 'gather', 'farm', 'build', 'craft'] as const;
const RAZONES = ['busca alimento', 'vuelve con su grupo', 'guarda agua', 'sigue una huella', 'descansa a la sombra'];
const pos = () => ({ x: f32(ORIGEN + azar() * LADO_MUNDO), y: f32(ORIGEN + azar() * LADO_MUNDO) });
const cuerpo = () => ({ masa: f32(50 + azar() * 30), masaAdulta: 70, reserva: q2(azar() * 10), agua: q2(azar() * 40),
  digestivo: q2(azar()), carga: f32(azar() * 5), T: f32(309 + azar()), principal: 7,
  atomos: { C: q2(azar() * 20), H: q2(azar() * 10), O: q2(azar() * 40), N: q2(azar() * 3) } });

let personas: PersonView[] = Array.from({ length: PERSONAS }, (_, i): PersonView => ({
  id: `p${i}`, name: `Persona ${i}`, role: 'neighbor', ...pos(), color: '#87a495', action: elegir(ACCIONES), reason: elegir(RAZONES),
  energy: q2(azar()), hunger: q2(azar()), fatigue: q2(azar()), thirst: q2(azar()), need: 'food', recentMemory: null,
  traits: { curiosity: q2(azar()), sociability: q2(azar()), industriousness: q2(azar()), care: q2(azar()), resilience: q2(azar()) },
  escucha: u8(azar()), skills: { forage: q2(azar()), build: q2(azar()), craft: q2(azar()) }, materials: { wood: 2, stone: 1 },
  specialty: 'forager', controlMode: 'auto', blueprintId: null, foodReserve: q2(azar() * 3), foodReserveCapacity: 3,
  working: false, workProgress: 0, health: q2(azar()), vitality: q2(azar()), continuityProtected: false, lifeStage: 'adult',
  genome: { generation: Math.floor(azar() * 9), parents: [`p${Math.floor(azar() * PERSONAS)}`, `p${Math.floor(azar() * PERSONAS)}`],
    learningRate: q2(azar()), cooperation: q2(azar()), mutations: 2 },
  age: Math.floor(azar() * 50_000), communityId: `c${i % 40}`, culture: { sharing: q2(azar()), stewardship: q2(azar()), openness: q2(azar()) },
  cuerpoVisto: cuerpo(),
} as PersonView));
let animales: AnimalView[] = Array.from({ length: ANIMALES }, (_, i): AnimalView => ({
  id: `a${i}`, species: elegir(['hare', 'deer', 'boar', 'fox'] as const), ...pos(), action: 'graze', reason: elegir(RAZONES),
  hunger: q2(azar()), thirst: q2(azar()), energy: q2(azar()), fatigue: q2(azar()), health: q2(azar()),
  generation: Math.floor(azar() * 30), parents: [`a${Math.floor(azar() * ANIMALES)}`],
  genes: { speed: q2(azar()), perception: q2(azar()), metabolism: q2(azar()), carnivory: q2(azar()), waterEfficiency: q2(azar()), camouflage: q2(azar()) },
  age: Math.floor(azar() * 24_000 / 20) * 20, cuerpoVisto: cuerpo(),
} as AnimalView));
const obras: StructureView[] = Array.from({ length: OBRAS }, (_, i) => ({
  id: `s${i}`, kind: elegir(['shelter', 'storage', 'path', 'well'] as const), ...pos(), x: Math.floor(ORIGEN + azar() * LADO_MUNDO),
  y: Math.floor(ORIGEN + azar() * LADO_MUNDO), builderId: `p${i % PERSONAS}`, progress: 1, communityId: `c${i % 40}`,
} as unknown as StructureView));

/** Un paso de L0 (4 ticks) de la población: todos se mueven y la telemetría cuantizada a veces cambia. */
function moverPoblacion(): void {
  personas = personas.map(p => {
    const r = azar();
    return { ...p, x: f32(p.x + (azar() - 0.5)), y: f32(p.y + (azar() - 0.5)),
      ...(r < 0.3 ? { hunger: q2(Math.min(1, p.hunger + 0.01)), energy: q2(Math.max(0, p.energy - 0.01)) } : {}),
      ...(r < 0.05 ? { action: elegir(ACCIONES), reason: elegir(RAZONES) } : {}),
      cuerpoVisto: r < 0.2 ? { ...p.cuerpoVisto!, masa: f32(p.cuerpoVisto!.masa + 0.01) } : p.cuerpoVisto };
  });
  animales = animales.map(a => {
    const r = azar();
    return { ...a, x: f32(a.x + (azar() - 0.5) * 2), y: f32(a.y + (azar() - 0.5) * 2),
      ...(r < 0.3 ? { hunger: q2(Math.min(1, a.hunger + 0.01)) } : {}),
      ...(r < 0.05 ? { action: elegir(['graze', 'flee', 'rest', 'drink'] as const) } : {}),
      cuerpoVisto: r < 0.2 ? { ...a.cuerpoVisto!, masa: f32(a.cuerpoVisto!.masa + 0.01) } : a.cuerpoVisto };
  });
}

function corte(seq: number, t: number, completo: boolean, retiradas: string[]): CorteConBajas {
  let cambiadas: Tile[] = [];
  if (completo) cambiadas = paginas.flatMap((_, p) => teselasPagina(p));
  else {
    for (let p = 0; p < CHUNKS; p++) {
      if (azar() >= CAMBIO) continue;
      evolucionarPagina(p);
      cambiadas = cambiadas.concat(teselasPagina(p));
    }
  }
  moverPoblacion();
  const vista: WorldView = { instanceId: 'banco-v36', version: 10, sequence: t, tick: t, geologyKey: 7, day: Math.floor(t / TICKS_PER_DAY) + 1,
    phase: 'day', weather: 'clear', width: LADO_MUNDO, height: LADO_MUNDO, originX: ORIGEN, originY: ORIGEN, infinite: true,
    activeChunks: CHUNKS, discoveredChunks: CHUNKS, settlementCount: 40,
    tiles: completo ? cambiadas : [], people: personas, animals: animales, structures: obras, places: [], events: [], memories: [],
    blueprints: [], communities: Array.from({ length: 40 }, (_, i) => ({ id: `c${i}`, name: `Comunidad ${i}`, members: [], memberCount: 50 })) as never,
    stats: { population: personas.length, births: seq, deaths: 0 } as never,
  } as unknown as WorldView;
  return { seq, epoca: 0, t, vista, tilesCambiadas: completo ? 'todas' : cambiadas, tilesRetiradas: retiradas, hitos: [], catalogo: [], hz: 20,
    serie: { poblacion: personas.length, nacimientos: 0, muertes: 0, fauna: animales.length, estructuras: OBRAS, sustancias: 0, hz: 20 } };
}

function percentil(xs: number[], p: number) { const s = [...xs].sort((a, b) => a - b); return s[Math.min(s.length - 1, Math.ceil(s.length * p) - 1)]!; }
const r2 = (n: number) => Math.round(n * 100) / 100;

const raiz = mkdtempSync(join(values.dir ?? '/tmp', 'banco-cinta-v36-'));
const cinta = join(raiz, 'cinta');
const escritor = new EscritorCinta({ directorio: cinta, topeBytes: 50e9, ...perfilEscritorHilo() });
const apertura: Apertura = { instanciaId: 'banco-v36', epoca: 0, tMundo: 0, motivo: 'reinicio' };
escritor.abrir(apertura);

const pared: number[] = [], cpu: number[] = [], teselasPorFotograma: number[] = [];
let heapMax = 0, rssMax = 0;
const inicioTotal = performance.now(), cpuTotal0 = process.cpuUsage();
let paredMedida = 0, cpuMedida = 0;
for (let i = 0; i <= FOTOGRAMAS; i++) {
  const t = i * 4;
  // Una página que se duerme cada 50 fotogramas (retirada de L0 + fila dormida), como el archivado del mundo.
  const retiradas: string[] = [];
  if (i > 0 && i % 50 === 0) {
    const [px, py] = paginas[(i * 7) % CHUNKS]!;
    for (let k = 0; k < CELDAS; k++) retiradas.push(`${px * LADO + k % LADO},${py * LADO + Math.floor(k / LADO)}`);
  }
  const c = corte(i + 1, t, i === 0, retiradas);
  const p0 = performance.now(), c0 = process.cpuUsage();
  escritor.registrar(c);
  // El reloj del hilo (1 s) cierra el L0 abierto a los ~900 ms: a 20 Hz y paso 4, cada 5 fotogramas.
  if (i % 5 === 4) escritor.confirmarPorInactividad(performance.now() + 1000);
  const c1 = process.cpuUsage(c0), p1 = performance.now();
  if (i >= CALENTAR) {
    pared.push(p1 - p0); cpu.push((c1.user + c1.system) / 1000);
    paredMedida += p1 - p0; cpuMedida += (c1.user + c1.system) / 1000;
    teselasPorFotograma.push(c.tilesCambiadas === 'todas' ? c.vista.tiles.length : c.tilesCambiadas.length);
  }
  const m = process.memoryUsage();
  heapMax = Math.max(heapMax, m.heapUsed); rssMax = Math.max(rssMax, m.rss);
}
// Lo que retiene el escritor (más la entrada del banco, igual en las dos versiones), tras un GC completo si se pidió --expose-gc.
(globalThis as { gc?: () => void }).gc?.();
const heapRetenido = process.memoryUsage().heapUsed;
escritor.close();
const cpuTotal = process.cpuUsage(cpuTotal0);

const hash = createHash('sha256');
const bytesNivel: Record<string, number> = {};
for (const nivel of readdirSync(cinta).filter(n => /^n\d$/.test(n)).sort()) {
  for (const seg of readdirSync(join(cinta, nivel)).filter(n => n.endsWith('.cnt')).sort()) {
    const datos = readFileSync(join(cinta, nivel, seg));
    hash.update(`${nivel}/${seg}:${datos.length}\n`).update(datos);
    bytesNivel[nivel] = (bytesNivel[nivel] ?? 0) + datos.length;
  }
}
const mem = process.memoryUsage();
const informe = {
  escala: { chunks: CHUNKS, teselas: CHUNKS * CELDAS, personas: PERSONAS, animales: ANIMALES, obras: OBRAS, fotogramas: FOTOGRAMAS, cambio: CAMBIO },
  teselasCambiadasMedia: Math.round(teselasPorFotograma.reduce((a, b) => a + b, 0) / Math.max(1, teselasPorFotograma.length)),
  paredMs: { media: r2(paredMedida / pared.length), p50: r2(percentil(pared, 0.5)), p95: r2(percentil(pared, 0.95)), max: r2(Math.max(...pared)) },
  cpuMs: { media: r2(cpuMedida / cpu.length), p50: r2(percentil(cpu, 0.5)), p95: r2(percentil(cpu, 0.95)) },
  cpuProcesoTotalS: r2((cpuTotal.user + cpuTotal.system) / 1e6), paredTotalS: r2((performance.now() - inicioTotal) / 1000),
  heapRetenidoMiB: r2(heapRetenido / 2 ** 20),
  heapMaxMiB: r2(heapMax / 2 ** 20), rssMaxMiB: r2(rssMax / 2 ** 20), heapFinalMiB: r2(mem.heapUsed / 2 ** 20),
  bytesCnt2: bytesNivel, bytesCnt2Total: Object.values(bytesNivel).reduce((a, b) => a + b, 0),
  huella: hash.digest('hex'),
};
console.log(JSON.stringify(informe, null, 2));
if (values.salida) writeFileSync(values.salida, JSON.stringify(informe, null, 2));
if (!values.conservar) rmSync(raiz, { recursive: true, force: true });
