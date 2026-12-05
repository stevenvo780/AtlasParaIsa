/** Diagnóstico de vivienda sin simular. Lee un respaldo de cinta CNT2 y escribe solo agregados. */
import { parseArgs } from 'node:util';
import { LectorCinta } from '../../src/server/cinta/lector.js';
import type { ChunkResp } from '../../src/shared/cinta.js';
import type { StructureView, Tile, WorldView } from '../../src/shared/types.js';
import { completedStructureCells } from '../../src/world/inventions.js';
import { estadoObra } from '../../src/world/materia/piezas.js';
import { distance } from '../../src/world/mundo/geometria.js';
import { TICKS_PER_DAY } from '../../src/world/mundo/tipos.js';

type Punto = { x: number; y: number };
type Zona = Punto & { radioX: number; radioY: number };

const clave = ({ x, y }: Punto) => `${x},${y}`;
const instante = (ticks: number) => ticks / TICKS_PER_DAY;
const contiene = (z: Zona, p: Punto) => p.x >= z.x - z.radioX && p.x < z.x + z.radioX
  && p.y >= z.y - z.radioY && p.y < z.y + z.radioY;
const abrigo = (s: StructureView) => !s.faseObra?.enRuinas && (s.faseObra?.cobijo ?? 0) > 0;

function etapa(s: StructureView) {
  if (!s.faseObra) return 'sinDato';
  if (s.faseObra.enRuinas) return 'ruina';
  if (s.faseObra.terminada) {
    if (s.faseObra.cobijo === undefined) return 'terminadaCobijoSinDato';
    return abrigo(s) ? 'terminadaConCobijo' : 'terminadaSinCobijo';
  }
  const pendiente = estadoObra(s)?.pendiente;
  if (pendiente?.proceso) return 'preparandoPieza';
  if (pendiente) return 'colocandoPieza';
  return s.piezas?.length ? 'parcialSinPiezaEnCurso' : 'vaciaSinPiezaEnCurso';
}

function progreso(s: StructureView) {
  const p = estadoObra(s)?.pendiente;
  return JSON.stringify([etapa(s), s.cells, s.piezas?.map(({ x, y }) => [x, y]), p?.x, p?.y, p?.lote, p?.proceso?.i, p?.trabajoJ]);
}

interface Trayectoria {
  inicio?: number;
  visto: number;
  cambio: number;
  estado: string;
  cobijoVisto: boolean;
  primeraVentana?: { desdeTicks: number; hastaTicks: number };
}

interface CorteZona {
  tick: number;
  fase: WorldView['phase'];
  vecinos: number;
  reposos: number | null;
  repososCubiertos: number | null;
  obras: Record<string, number>;
  obrasConCobijo: number;
  obrasConUsos: number;
  obrasEstablesUnDia: number;
  esperaSinRoca: number;
  esperaConRoca: number;
  esperaRocaSinDato: number;
  esperaConConstructorEnSitio: number | null;
}

function cercaDeCubierta(p: Punto, cubiertas: ReadonlySet<string>): boolean {
  for (let y = Math.ceil(p.y - 0.5); y <= Math.floor(p.y + 0.5); y++) {
    for (let x = Math.ceil(p.x - 0.5); x <= Math.floor(p.x + 0.5); x++) {
      if (cubiertas.has(`${x},${y}`) && distance(p, { x, y }) <= 0.5) return true;
    }
  }
  return false;
}

function medirZona(zona: Zona, accionesDesde: number) {
  const trayectorias = new Map<string, Trayectoria>();
  const descansando = new Set<string>(), descansandoConCobijo = new Set<string>();
  const cortes: CorteZona[] = [];
  let anterior: number | undefined;
  return {
    ver(v: WorldView, teselas: ReadonlyMap<string, Tile>, margen: number) {
      const conteo: Record<string, number> = {};
      const nocturno = v.phase === 'night';
      const vecinos = v.people.filter(p => p.role === 'neighbor' && contiene(zona, p));
      const accionesValidas = v.tick >= accionesDesde;
      const reposos = accionesValidas ? vecinos.filter(p => p.action === 'rest' && p.target && distance(p, p.target) < 0.5) : [];
      const objetivosDeObra = new Set<string>();
      if (accionesValidas) for (const p of vecinos) {
        if (p.action === 'build' && p.target && distance(p, p.target) < 0.5) objetivosDeObra.add(clave(p.target));
      }
      const cubiertas = new Set<string>();
      let esperaSinRoca = 0, esperaConRoca = 0, esperaRocaSinDato = 0, esperaConConstructorEnSitio = 0;
      let obrasEstablesUnDia = 0, obrasConCobijo = 0, obrasConUsos = 0;
      for (const s of v.structures ?? []) {
        const celdas = completedStructureCells(s);
        if (abrigo(s)) for (const celda of celdas) cubiertas.add(clave(celda));
        if (!contiene(zona, s)) continue;
        const e = etapa(s), cobijo = abrigo(s), estado = progreso(s);
        conteo[e] = (conteo[e] ?? 0) + 1;
        if (cobijo) obrasConCobijo++;
        if (s.uses > 0) obrasConUsos++;
        const previa = trayectorias.get(s.id);
        const continuidad = previa?.visto === anterior && previa !== undefined && v.tick - previa.visto <= margen;
        const enCurso = s.faseObra?.terminada === false;
        const inicio = previa?.inicio ?? (enCurso ? s.builtAt : undefined);
        const cambio = continuidad && previa.estado === estado ? previa.cambio : v.tick;
        let primeraVentana = previa?.primeraVentana;
        if (continuidad && cobijo && !previa.cobijoVisto && inicio !== undefined) {
          primeraVentana = { desdeTicks: previa.visto - inicio, hastaTicks: v.tick - inicio };
        }
        trayectorias.set(s.id, { inicio, visto: v.tick, estado, cambio, cobijoVisto: cobijo || previa?.cobijoVisto === true, primeraVentana });
        if (enCurso && v.tick - cambio >= TICKS_PER_DAY) obrasEstablesUnDia++;
        if (!enCurso || estadoObra(s)?.pendiente !== null) continue;
        // La obra pide la primera celda bajo el umbral de cobertura. `pendientes` solo identifica celdas sin piezas.
        // Revisar todas las celdas evita tratar una celda parcialmente cubierta como apta para afirmar escasez.
        const huella = celdas.map(c => teselas.get(clave(c)));
        if (huella.some(t => (t?.stone ?? 0) > 0)) esperaConRoca++;
        else if (huella.some(t => !t)) esperaRocaSinDato++;
        else esperaSinRoca++;
        if (celdas.some(c => objetivosDeObra.has(clave(c)))) esperaConConstructorEnSitio++;
      }
      let repososCubiertos = 0;
      for (const p of reposos) {
        if (nocturno) descansando.add(p.id);
        if (!cercaDeCubierta(p, cubiertas)) continue;
        repososCubiertos++;
        if (nocturno) descansandoConCobijo.add(p.id);
      }
      anterior = v.tick;
      cortes.push({ tick: v.tick, fase: v.phase, vecinos: vecinos.length, reposos: accionesValidas ? reposos.length : null,
        repososCubiertos: accionesValidas ? repososCubiertos : null,
        obras: conteo, obrasConCobijo, obrasConUsos, obrasEstablesUnDia, esperaSinRoca, esperaConRoca, esperaRocaSinDato,
        esperaConConstructorEnSitio: accionesValidas ? esperaConConstructorEnSitio : null });
    },
    cerrar() {
      const ventanas = [...trayectorias.values()].flatMap(t => t.primeraVentana ? [t.primeraVentana] : []);
      const nocturnos = cortes.filter(c => c.fase === 'night' && c.reposos !== null);
      return { zona, cortes, obrasDistintasObservadas: trayectorias.size, obrasConInicioObservado: [...trayectorias.values()]
        .filter(t => t.inicio !== undefined).length,
        muestrasNocturnasConAccion: nocturnos.length,
        repososNocturnos: nocturnos.length ? nocturnos.reduce((s, c) => s + (c.reposos ?? 0), 0) : null,
        repososNocturnosCubiertos: nocturnos.length ? nocturnos.reduce((s, c) => s + (c.repososCubiertos ?? 0), 0) : null,
        vecinosDistintosEnReposoNocturno: nocturnos.length ? descansando.size : null,
        vecinosDistintosEnReposoNocturnoConCobijo: nocturnos.length ? descansandoConCobijo.size : null,
        tiempoACobijo: { obras: ventanas.length, medianaLimiteInferiorTicks: mediana(ventanas.map(t => t.desdeTicks)),
          medianaLimiteSuperiorTicks: mediana(ventanas.map(t => t.hastaTicks)) } };
    },
  };
}

function mediana(numeros: number[]): number | null {
  if (!numeros.length) return null;
  numeros.sort((a, b) => a - b);
  return (numeros[Math.floor((numeros.length - 1) / 2)]! + numeros[Math.floor(numeros.length / 2)]!) / 2;
}

const ayuda = 'Uso: tsx scripts/analysis/vivienda-cinta.mts --cinta RUTA --desde TICK --hasta TICK [--cada TICKS] [--acciones-desde TICK] --zona x,y,rx,ry [--zona ...]';
const { values } = parseArgs({ options: { cinta: { type: 'string' }, desde: { type: 'string' }, hasta: { type: 'string' },
  cada: { type: 'string', default: String(TICKS_PER_DAY) }, 'acciones-desde': { type: 'string' },
  zona: { type: 'string', multiple: true }, ayuda: { type: 'boolean' } } });
if (values.ayuda) { console.log(ayuda); process.exit(0); }

const [desde, hasta, cada] = [values.desde, values.hasta, values.cada].map(Number) as [number, number, number];
const accionesDesde = values['acciones-desde'] === undefined ? Infinity : Number(values['acciones-desde']);
if (!values.cinta || !values.zona?.length || ![desde, hasta, cada].every(Number.isSafeInteger) || desde < 0 || hasta < desde || cada < 32
  || values['acciones-desde'] !== undefined && (!Number.isSafeInteger(accionesDesde) || accionesDesde < 0)) {
  throw new Error(ayuda);
}
const zonas = values.zona.map(x => {
  const p = x.split(',');
  if (p.length !== 4 || p.some(v => !/^-?\d+$/.test(v) || !Number.isSafeInteger(Number(v))) || Number(p[2]) < 1 || Number(p[3]) < 1) {
    throw new Error('Cada zona requiere x,y y dos radios enteros positivos.');
  }
  const [x0, y, radioX, radioY] = p.map(Number) as [number, number, number, number];
  return { x: x0, y, radioX, radioY };
});
const x = Math.min(...zonas.map(z => z.x - z.radioX)) - 6, y = Math.min(...zonas.map(z => z.y - z.radioY)) - 6;
const w = Math.max(...zonas.map(z => z.x + z.radioX)) - x + 6, h = Math.max(...zonas.map(z => z.y + z.radioY)) - y + 6;
const lector = new LectorCinta(values.cinta), mediciones = zonas.map(z => medirZona(z, accionesDesde));
const omitidos: number[] = [];
let epoca: number | undefined;
try {
  for (let t = desde; t <= hasta; t += cada) {
    const r = JSON.parse(lector.chunk({ t, n: 1, nivel: 1, x, y, w, h })) as ChunkResp;
    const v = r.baseFrame;
    if (!v || t - v.tick >= r.paso) { omitidos.push(t); continue; }
    if (epoca !== undefined && epoca !== r.epoca) throw new Error('Selecciona un tramo de una sola época.');
    epoca = r.epoca;
    const teselas = new Map(v.tiles.map(t => [clave(t), t]));
    for (const m of mediciones) m.ver(v, teselas, cada + r.paso);
  }
} finally { lector.close(); }
if (epoca === undefined) throw new Error('Sin fotogramas de nivel 1 a la cadencia solicitada.');

console.log(JSON.stringify({ epoca, nivel: 1, desde, hasta, cada, diasEntreMuestras: instante(cada), omitidos,
  accionesDesde: Number.isFinite(accionesDesde) ? accionesDesde : null,
  alcance: [
    'Zonas rectangulares independientes. Solo vecinos presentes y en acción de reposo tras llegar al objetivo.',
    'La V28 grabó «explore» para cualquier acción humana. Indica --acciones-desde con el primer tick de producción grabada con la acción corregida.',
    'Una muestra nocturna bajo cobijo mide reposo observado, sin seguimiento de episodios completos de sueño.',
    'Tiempo a cobijo observado únicamente para obras vistas antes de terminar, con transición entre dos muestras consecutivas.',
    'Un día sin cambio observado aproxima estancamiento. Ausencia en un corte, archivo y poda no prueban abandono.',
    'Roca de la huella, pieza en curso y constructor en sitio son observaciones simultáneas. La carga individual y el trabajo entre muestras no se atribuyen.',
    'El contador de usos también registra beneficios de depósitos.',
  ], zonas: mediciones.map(m => m.cerrar()) }, null, 2));
