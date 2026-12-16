/**
 * Enganche del mundo material con el motor. Con `v23.materia` cada tesela residente tiene tres lotes (Suelo, Agua si hay
 * charca, Vida) y cada página 16 × 16 un lote de Aire y dos depósitos de agua (mar y cielo); la roca es latente hasta
 * que alguien la saca. Los escalares de `Tile` (comida, agua potable, humedad, vegetación, madera, piedra, crecimiento
 * y fertilidad) pasan a ser vistas que esta ley escribe tras cada paso material de la página.
 *
 * La física está en `mundo.ts` (`MundoMaterial`); aquí va qué páginas existen (activar, retirar), cuándo da su paso
 * cada una (cadencia escalonada), con qué forzamiento (luz, tiempo y estación), por dónde va la química de los suelos
 * (tarjeta o CPU), los fuegos, las vistas y el libro.
 */
import { ELEMENTOS, KAPPA_SUELO, KAPPA_SUELO_HH, NE } from '../../shared/naturaleza.js';
import type { MatTesela, SustanciaId, SustanciaVista } from '../../shared/materia.js';
import type { Tile, WorldView } from '../../shared/types.js';
import type { AireVisible, LoteVisible, MateriaMundoVisible } from '../../shared/vistas-v23.js';
import type { Violacion } from '../invariantes.js';
import type { CtxF0, CtxLey, CtxLeyMateria, Ley } from '../motor/acceso.js';
import { ErrorDispositivo, REF_NULA, TipoIntento, type ChunkId } from '../motor/contratos.js';
import { iniciarPerfilPasoMateria } from '../motor/perfil-materia.js';
import { INTERVALO_TIEMPO_TICKS } from '../ecologia-constantes.js';
import { climaMaterial } from '../clima.js';
import { enCuenca } from '../agua.js';
import { chunkKey, generateTile } from '../terrain.js';
import { asentarHuella, enlazarMateria, rasgoPorMadera, rasgoPorPiedra, type PuenteMaterial } from '../ecosystem.js';
import { marcarTesela } from '../soa/barrera-percepcion.js';
import { ArenaTerreno } from '../soa/terreno.js';
import { tileLookup } from '../tile-index.js';
import { CanalCompartido } from '../gpu/canal.js';
import { crearPasoMateriaGpu, lanzarMateriaGpuConPlazo, prepararMateriaGpu, type PasoMateriaGpu } from '../gpu/materia-gpu.js';
import type { TotalesMateria } from './libro.js';
import { luzDormida, ventanasDormidas } from './continuidad-dormida.js';
import { CUENTA, FISICA, MundoMaterial, NOMBRE_CUENTA, N_CUENTAS, luzDe, luzMedia, type BaseMundo, type Forzamiento } from './mundo.js';
import { reaccionObservadaDe } from './reaccion-observada.js';
import { Rol, type Kappa, type LoteRef, type Plantilla } from './tipos.js';
import { vistaAireVacia, vistaVacia, type VistaAire, type VistaTesela } from './vistas.js';
import { materializarRefugioInicial } from './piezas.js';

/** Ley `w`: páginas, cadencia, fuegos, vistas y libro de la materia (`v23.materia`). */
export const leyMundo: Ley = {
  id: 'w', interruptor: 'materia', sustituye: ['ecologia', 'kernel'],
  iniciar, alActivar, alCeder, alRetirar, F0, F1: asentarLibro, eco, F6,
  proyectar: { tesela: proyectarTesela, mundo: proyectarMundo },
  comprobar,
};

// ── Constantes del enganche ──────────────────────────────────────────────────────────────────────────────

/** Anomalía de temperatura de una página por unidad de amplitud estacional (K). Real: 5–15 K entre estaciones en
 * latitudes medias. La estación de `clima.ts` entra en la materia como temperatura (de ella salen la evaporación y la
 * velocidad de la química) y como prisa de la lluvia (`Forzamiento.lluviaEscala`). */
const AMPLITUD_TERMICA_K = 10;
/** Plazo de la tarjeta para devolver la química de los suelos de un tick (ms); vencido, ese paso se da en CPU. */
const PLAZO_GPU_MS = 50;
const ARRANQUE_GPU_MS = 30_000;
/** Ticks que w espera antes de volver a abrir la tarjeta tras un fallo. */
const REINTENTO_GPU_TICKS = 600;
/** Ticks entre dos inventarios para el panel «Materia» (recorre todos los lotes del dueño). */
const PANEL_TICKS = 600;
/** Lo que el asiento de fuentes del hilo puede valer antes de materializar otra página (J o mmol de átomos): el libro
 * del hilo es de enteros exactos (< 2⁵³) y el coordinador lo pliega en cada F0, así que una tanda de páginas nuevas que
 * no quepa espera al tick siguiente. */
const MARGEN_LIBRO = 2 ** 52;

const SIN_CATALISIS: Kappa = [0, 0, 0, 0];
const CATALISIS_SUELO: Kappa = [KAPPA_SUELO, KAPPA_SUELO, KAPPA_SUELO, KAPPA_SUELO_HH];
/** Catálisis que lleva un lote por su rol (materia.cierre): el suelo y el cadáver descomponen; aire, agua, roca,
 * objetos, piezas, tejido y fuego no catalizan. El digestivo lleva la κ de su plantilla (`Plantilla.kappa`), no esta. */
export const kappaDeRol = (rol: Rol): Kappa => rol === Rol.Suelo || rol === Rol.Cadaver ? CATALISIS_SUELO : SIN_CATALISIS;

/** Compartimentos del panel «Materia», en el orden de `Rol` (el de Roca son los dos depósitos de agua de cada página,
 * que no tienen rol propio) más lo que está en vuelo y lo que salió del mundo por una cuenta declarada. */
const COMPARTIMENTOS = ['Suelo', 'Agua', 'Vida', 'Aire', 'Mar y cielo', 'Tejido', 'Reserva', 'Digestivo', 'Embrión', 'Objeto',
  'Cadáver', 'Pieza', 'enVuelo', 'exterior'] as const;
const EN_VUELO = 12, EXTERIOR = 13;
const ROLES_EN_CELDA = [Rol.Objeto, Rol.Cadaver, Rol.Pieza] as const;
const DX = [-1, 1, 0, 0], DY = [0, 0, -1, 1];

// ── Estado del dueño ─────────────────────────────────────────────────────────────────────────────────────

interface TarjetaMateria {
  dispositivo: number;
  paso: PasoMateriaGpu | null;
  canal: CanalCompartido | null;
  reintento: number;
  peso: number;
  lotes: number;
  ms: number;
}

interface CadenciaPaginas {
  chunks: Int32Array;
  periodo: number;
  porFase: Map<number, ChunkId[]>;
}

interface Estado {
  /** El contexto vigente (se pone al día en cada gancho): lo leen los cierres que el mundo material llama. */
  caja: { c: CtxLeyMateria };
  m: MundoMaterial;
  /** `Tile` de cada tesela del mundo material (por su índice), mientras su página está despierta. */
  teselas: (Tile | undefined)[];
  cambiosCobertura: Set<ChunkId>;
  /** El dueño lee el pasto actual. Los demás leen el frente publicado en F6. */
  pastoLocal: (Float64Array | undefined)[];
  vidaModificada: (Set<number> | undefined)[];
  /** null indica que se publica el forraje de toda la página. */
  cambiosPasto: Map<ChunkId, Set<number> | null>;
  /** Por página: tick de su último paso. */
  ultimo: Float64Array;
  cadencia?: CadenciaPaginas;
  /** Chunks residentes que aún no pudieron materializarse (sin teselas todavía, o sin sitio en el libro del hilo). */
  pendientes: Map<ChunkId, { cedido: boolean; reactivar: boolean; ultimoReal?: number }>;
  continuidad: { puestasAlDia: number; ticksIntegrados: number };
  /** Páginas cuyo fuego y ecología ya avanzaron hasta el tick del despertar. */
  alDiaAlDespertar: Set<ChunkId>;
  asientoPagina: number;
  /** Lotes que arden, por celda. */
  fuegos: Map<number, LoteRef[]>;
  cuentas: bigint[];
  libro: { ancla: bigint[] | null; neto: bigint[]; vistoF: Float64Array; vistoS: Float64Array };
  gpu: { tarjetas: TarjetaMateria[]; fallo: string; fallos: number; tandas: number; tripletas: number };
  panel: MateriaMundoVisible | null;
  panelTick: number;
  desde: Map<SustanciaId, number>;
  aire: Map<number, AireVisible>;
  aireVista: Record<string, AireVisible> | null;
  /** `Tile.mat` por tesela y el tick del paso de página con que se calculó. */
  mat: (MatTesela | undefined)[];
  matTick: number[];
  tocan: number[];
  forzamientos: (Forzamiento | undefined)[];
  luces: Map<number, Pick<Forzamiento, 'dt' | 'luz' | 'luzFin'>>;
  lucesTick: number;
  puente: PuenteMaterial;
  v: VistaTesela;
  va: VistaAire;
}

const estados = new WeakMap<object, Estado>();

function conMateria(c: CtxLey): CtxLeyMateria {
  const m = c as Partial<CtxLeyMateria> & CtxLey;
  if (!m.materia || !m.quimica) throw new Error('La ley w exige la materia en el contexto del dueño (v23.materia).');
  return m as CtxLeyMateria;
}

function estado(c: CtxLey): Estado {
  let e = estados.get(c.mundo);
  if (e) e.caja.c = c as CtxLeyMateria;
  else estados.set(c.mundo, e = crear(conMateria(c)));
  return e;
}

function crear(c0: CtxLeyMateria): Estado {
  const caja = { c: c0 };
  const teselas: Estado['teselas'] = [];
  const loteVecino = new Float64Array(1);
  const m: MundoMaterial = MundoMaterial.sobre({
    arena: c0.materia, quimica: c0.quimica, libro: c0.libro, hilo: c0.hilo, registro: c0.globales.registro,
    azar: () => caja.c.azar(),
    fisica: { indiceFoliarResidual: c0.params.recursos.indiceFoliarResidual ?? FISICA.indiceFoliarResidual },
    cultivo: i => teselas[i]?.cultivation ?? 0,
    esLenosa(i) {
      const t = teselas[i];
      return t?.biome === 'forest' && t.terrain !== 'shelter';
    },
    coberturaVecina(q) {
      const t = caja.c.terreno;
      return t instanceof ArenaTerreno ? t.vegetation[q]! : 0;
    },
    cambioVida(i, p) {
      if (!caja.c.params.v23.fauna) return;
      (e.vidaModificada[p] ??= new Set()).add(i);
    },
    paginaVecina(p, dir) {
      const t = caja.c.terreno;
      return t instanceof ArenaTerreno ? t.paginaIndexada(t.paginaX[p]! + DX[dir]!, t.paginaY[p]! + DY[dir]!) : -1;
    },
    enCuenca: t => enCuenca(caja.c.mundo.seed, t.x, t.y, caja.c.params.agua.cuencas),
    sueloVecino(x, y) {
      const c = caja.c, celda = c.terreno.celda(x, y);
      if (celda < 0) return null;
      const indice = m.indiceDe(celda);
      if (indice < 0 && !c.params.v23.intentos) return null;
      if (c.materia.lotes(celda, Rol.Suelo, loteVecino) === 0) return null;
      const tile = teselas[indice] ?? generateTile(c.mundo.seed, x, y, c.params.agua.cuencas);
      return { celda, cota: tile.elevation ?? 0 };
    },
    vecina(p, dir) {
      const t = caja.c.terreno, celda = t.celda((t.paginaX[p]! + DX[dir]!) * 16, (t.paginaY[p]! + DY[dir]!) * 16);
      return celda < 0 ? -1 : t.chunkDe(celda);
    },
    // La garantía llega al aire para el viento y a la celda receptora para la lámina superficial.
    exportar(_p, q, garantia, celdaSuelo) {
      const c = caja.c;
      if (garantia.length === 0) return;
      if (celdaSuelo !== undefined && !c.params.v23.intentos) {
        const indice = m.indiceDe(celdaSuelo);
        c.materia.abonar(m.suelo[indice]!, garantia, c.libro);
        return;
      }
      c.buzon.enviar(c.terreno.duenoChunk[q]!, {
        tipo: TipoIntento.Depositar, de: REF_NULA, a: REF_NULA, celda: celdaSuelo ?? q * 256, lote: REF_NULA, nonce: c.id('nonce'),
        materia: garantia, dato: Float64Array.of(celdaSuelo === undefined ? Rol.Aire : Rol.Suelo, 0), bytes: null,
      });
    },
  });
  const e: Estado = {
    caja, m, teselas, cambiosCobertura: new Set(), pastoLocal: [], vidaModificada: [], cambiosPasto: new Map(),
    ultimo: new Float64Array(0), pendientes: new Map(), asientoPagina: 0,
    continuidad: { puestasAlDia: 0, ticksIntegrados: 0 }, alDiaAlDespertar: new Set(),
    fuegos: new Map(), cuentas: Array<bigint>(N_CUENTAS).fill(0n),
    libro: { ancla: null, neto: Array<bigint>(NE + 1).fill(0n), vistoF: new Float64Array(NE + 1), vistoS: new Float64Array(NE + 1) },
    gpu: { tarjetas: [], fallo: '', fallos: 0, tandas: 0, tripletas: 0 },
    panel: null, panelTick: 0, desde: new Map(), aire: new Map(), aireVista: null, mat: [], matTick: [],
    tocan: [], forzamientos: [], luces: new Map(), lucesTick: -1,
    puente: undefined as never, v: vistaVacia(), va: vistaAireVacia(),
  };
  e.puente = puenteDe(e);
  // El libro del hilo puede traer asientos de antes de que esta ley existiera: no son de este tramo.
  e.libro.vistoF.set(c0.libro.fuentes); e.libro.vistoS.set(c0.libro.sumideros);
  return e;
}

/** Lo que las funciones heredadas del ecosistema (talar, picar, pisar, labrar), que solo reciben la tesela, hacen sobre la
 * materia cuando la tesela es de este mundo. */
function puenteDe(e: Estado): PuenteMaterial {
  const mia = (tile: Tile): number => {
    const i = e.m.indiceDe(e.caja.c.terreno.celda(tile.x, tile.y));
    return i >= 0 && e.teselas[i] === tile ? i : -1;
  };
  return {
    extraer(tile, material, cantidad) {
      const i = mia(tile);
      return i < 0 ? undefined : sacar(e, i, material === 'wood' ? 'madera' : 'piedra', cantidad);
    },
    pisar(tile, vegetacion) {
      const i = mia(tile);
      if (i < 0) return false;
      if (e.m.pisar(i, Math.round(vegetacion * e.m.params.escalas.vegetacion)) > 0) refrescarVida(e, i);
      else escribirTesela(e, i, tile);
      return true;
    },
    // cultivarTile ya asentó la preparación. La siguiente ventana de luz la usa al sintetizar.
    cultivar(tile) { return mia(tile) >= 0; },
  };
}

function crecerTicks(a: Float64Array, n: number): Float64Array {
  if (a.length >= n) return a;
  const b = new Float64Array(Math.max(n, 2 * a.length, 16));
  b.set(a);
  return b;
}

// ── Páginas: activar y retirar ───────────────────────────────────────────────────────────────────────────

/** Teselas residentes del chunk en el heap de este dueño, por celda local (ly · 16 + lx). */
function teselasDe(c: CtxLey, chunk: ChunkId): Tile[] {
  const en = tileLookup(c.mundo.tiles), x0 = c.terreno.paginaX[chunk]! * 16, y0 = c.terreno.paginaY[chunk]! * 16, out: Tile[] = [];
  for (let ly = 0; ly < 16; ly++) for (let lx = 0; lx < 16; lx++) {
    const t = en(x0 + lx, y0 + ly);
    if (t) out.push(t);
  }
  return out;
}

/** ¿Cabe otra página nueva en el libro del hilo antes de que el coordinador lo pliegue? */
function cabeEnLibro(e: Estado): boolean {
  const { fuentes, sumideros } = e.caja.c.libro;
  for (let k = 0; k <= NE; k++) {
    if (Math.abs(fuentes[k]!) + 2 * e.asientoPagina > MARGEN_LIBRO || Math.abs(sumideros[k]!) > MARGEN_LIBRO) return false;
  }
  return true;
}

/**
 * Deja el chunk con sus lotes y ligado a sus teselas. Por orden: la página dormida que este dueño conserva; los lotes
 * que la arena ya tiene en sus celdas (durmió con otro dueño, o el mundo se cargó); y, si nunca existió, los materializa
 * de los escalares de sus teselas (fuente «chunk nuevo»). Devuelve false si hay que reintentarlo.
 */
function activar(e: Estado, chunk: ChunkId, cedido: boolean, reactivar: boolean, ultimoReal?: number): boolean {
  const c = e.caja.c, m = e.m;
  if (!cedido && m.activa[chunk] === 1) return true;
  const tiles = teselasDe(c, chunk);
  const meta = c.mundo.chunks[chunkKey(c.terreno.paginaX[chunk]! * 16, c.terreno.paginaY[chunk]! * 16)];
  const desde = meta?.lastTick ?? c.tick;
  const dtTotal = reactivar && !cedido ? Math.max(0, c.tick - desde) : 0;
  if (!tiles.length || (dtTotal > 0 && !cabeEnLibro(e))) {
    e.pendientes.set(chunk, { cedido, reactivar, ultimoReal });
    return false;
  }
  let adoptada = false, generada = false;
  if (m.tiene(chunk) && !m.despertar(chunk, tiles, cedido)) {
    limpiarTeselas(e, chunk);
    m.olvidar(chunk);
  }
  if (!m.tiene(chunk)) {
    adoptada = m.adoptar(chunk, tiles);
    if (!adoptada) {
      if (!cabeEnLibro(e)) { e.pendientes.set(chunk, { cedido, reactivar, ultimoReal }); return false; }
      const antes = Math.abs(c.libro.fuentes[NE]!);
      const luz = luzDe(c.tick);
      m.materializar(chunk, tiles, luz);
      generada = true;
      colocarCubiertasIniciales(e, chunk, tiles, luz);
      e.asientoPagina = Math.max(e.asientoPagina, Math.abs(Math.abs(c.libro.fuentes[NE]!) - antes));
    } else colocarCubiertasIniciales(e, chunk, tiles, luzDe(c.tick));
  }
  e.pendientes.delete(chunk);
  e.ultimo = crecerTicks(e.ultimo, chunk + 1);
  // Una página cedida llega con su paso material a medias: no se integra desde hoy sino desde su último paso. Es el que
  // le dio (o con el que se activó, si aún no dio ninguno) su dueño anterior y viaja con la cesión (`alCeder`): así el
  // primer paso con el nuevo dueño integra exactamente lo vivido, sin K de más para una página recién creada. Si no llega
  // (cesión sin equipaje o inválido), se reconstruye con su fase, que es lo que habría dado un dueño con el paso al día.
  e.ultimo[chunk] = cedido && !generada ? ultimoCedido(c, chunk, ultimoReal) : c.tick;
  const i0 = m.inicio[chunk]!;
  for (let j = 0; j < tiles.length; j++) { e.teselas[i0 + j] = tiles[j]; e.matTick[i0 + j] = -1; }
  const dormida = dtTotal > 0 && !generada;
  if (adoptada || cedido || dormida) buscarFuegos(e, chunk, cedido);
  if (dormida) {
    // Si la página vence hoy, el barrido residente aplica el tick final en su orden habitual.
    const periodo = periodoMateria(c);
    const vence = c.tick % periodo === faseDePagina(c.terreno.paginaX[chunk]!, c.terreno.paginaY[chunk]!, periodo);
    const ticksDormidos = dtTotal - Number(vence);
    if (ticksDormidos > 0) avanzarDormida(e, chunk, desde, ticksDormidos);
    e.ultimo[chunk] = desde + ticksDormidos;
    if (meta) meta.lastTick = c.tick;
    e.continuidad.puestasAlDia++;
    e.continuidad.ticksIntegrados += dtTotal;
    if (!vence) e.alDiaAlDespertar.add(chunk);
  }
  if (adoptada || dormida) escribirVistas(e, chunk, 0);
  e.cambiosCobertura.add(chunk);
  if (c.params.v23.fauna) {
    const pasto = e.pastoLocal[chunk] = new Float64Array(256);
    for (let i = i0; i < m.fin[chunk]!; i++) pasto[m.celda[i]! & 255] = m.masaPasto(i);
    e.vidaModificada[chunk]?.clear();
    e.cambiosPasto.set(chunk, null);
  }
  anotarAire(e, chunk);
  e.aireVista = null;
  return true;
}

function colocarCubiertasIniciales(e: Estado, chunk: ChunkId, tiles: Tile[], luz: number): void {
  const c = e.caja.c;
  if (!c.params.v23.obra) return;
  for (const tile of tiles) {
    if (tile.terrain === 'shelter') materializarRefugioInicial(c, tile, e.m.S.SiO2, e.m.temperatura(chunk, luz));
  }
}

function iniciar(c: CtxLey): void {
  const e = estado(c);
  enlazarMateria(e.puente);
  for (const chunk of c.chunks) if (!(e.m.tiene(chunk) && e.m.activa[chunk] === 1)) activar(e, chunk, false, false);
  publicarVegetacion(e);
  e.m.volcarCuentas(e.cuentas);
  asentar(e);
}

function alActivar(c: CtxLey, chunk: ChunkId, cedido?: boolean, equipaje?: unknown): void {
  const e = estado(c);
  activar(e, chunk, cedido ?? false, true, typeof equipaje === 'number' ? equipaje : undefined);
  e.m.volcarCuentas(e.cuentas);
  asentar(e);
}

/** Cesión: el tick del último paso de la página (o de su activación si aún no dio ninguno) viaja con ella al nuevo dueño.
 * Solo si está viva en este dueño: una página pendiente o sin cargar no tiene un `ultimo` fiable. */
function alCeder(c: CtxLey, chunk: ChunkId): number | undefined {
  const e = estado(c);
  if (!e.m.tiene(chunk) || e.m.activa[chunk] !== 1 || e.pendientes.has(chunk) || chunk >= e.ultimo.length) return undefined;
  return validarUltimo(e.ultimo[chunk], c.tick);
}

/** El chunk deja de ser residente: sus teselas se llevan las vistas al día (es lo que se archiva con ellas) y sus lotes
 * se quedan en la arena, dormidos, hasta que el chunk vuelva. */
function alRetirar(c: CtxLey, chunk: ChunkId): void {
  const e = estado(c), m = e.m;
  e.pendientes.delete(chunk);
  if (!m.tiene(chunk)) return;
  if (m.activa[chunk] === 1) {
    escribirVistas(e, chunk, 0);
    const meta = c.mundo.chunks[chunkKey(c.terreno.paginaX[chunk]! * 16, c.terreno.paginaY[chunk]! * 16)];
    if (meta) meta.lastTick = c.tick;
    for (let i = m.inicio[chunk]!, fin = m.fin[chunk]!; i < fin; i++) e.fuegos.delete(m.celda[i]!);
  }
  m.dormir(chunk);
  e.pastoLocal[chunk] = undefined;
  e.vidaModificada[chunk] = undefined;
  e.cambiosPasto.delete(chunk);
  e.cambiosCobertura.delete(chunk);
  if (c.terreno instanceof ArenaTerreno) c.terreno.publicarVegetacion(chunk, 0, c.hilo);
  limpiarTeselas(e, chunk);
  e.aire.delete(chunk);
  e.aireVista = null;
}

/** Lotes de suelo y vida de una página completa después de terminar todos los ganchos de retiro. */
export function sueloYVidaDormidos(c: CtxLey, chunk: ChunkId): LoteRef[] {
  const { m } = estado(c);
  if (!m.tiene(chunk) || m.activa[chunk] !== 0 || m.fin[chunk]! - m.inicio[chunk]! !== 256) return [];
  const referencias: LoteRef[] = [];
  for (let i = m.inicio[chunk]!; i < m.fin[chunk]!; i++) referencias.push(m.suelo[i]!, m.vida[i]!);
  return referencias;
}

function limpiarTeselas(e: Estado, p: ChunkId): void {
  for (let i = e.m.inicio[p]!; i < e.m.fin[p]!; i++) { e.teselas[i] = undefined; e.mat[i] = undefined; }
}

// ── El tick ──────────────────────────────────────────────────────────────────────────────────────────────

/** Los consumidores escalares conservan un parte de tiempo de referencia, en el centro del territorio inicial. */
function F0(c: CtxF0): void {
  if (c.tick % INTERVALO_TIEMPO_TICKS !== 0) return;
  const k = climaEn(c, 16, 16, c.tick), tiempo = k.lluvia ? 'rain' : 'clear';
  if (tiempo === c.mundo.weather) return;
  c.mundo.weather = tiempo;
  c.suceso({
    kind: 'ecology', actors: [], source: 'simulation', x: 16, y: 16,
    text: k.lluvia ? 'Un frente húmedo pasa por el claro.' : 'El frente húmedo se aleja del claro.',
    cause: 'La estación y el paso de un frente cambian el tiempo local.',
  });
}

function asentarLibro(c: CtxLey): void { asentar(estado(c)); }

function F6(c: CtxLey): void {
  const e = estado(c);
  publicarVegetacion(e);
  asentar(e);
}

/** Publica solo páginas modificadas. El tramo eco lee este frente mientras el dueño modifica sus teselas. */
function publicarVegetacion(e: Estado): void {
  const c = e.caja.c, t = c.terreno, m = e.m;
  if (t instanceof ArenaTerreno) for (const p of e.cambiosCobertura) {
    if (m.activa[p] !== 1) continue;
    t.publicarVegetacion(p, m.cobertura[p]!, c.hilo);
  }
  for (const [p, cambios] of e.cambiosPasto) publicarPasto(e, p, cambios);
  e.cambiosCobertura.clear();
  e.cambiosPasto.clear();
}

function climaEn(c: CtxLey, x: number, y: number, tick: number) {
  const { amplitudEstacional, periodoEstacionalDias, escalaClimaticaCeldas } = c.params.ecologia;
  return climaMaterial(c.mundo.seed, tick, x, y, amplitudEstacional, periodoEstacionalDias, escalaClimaticaCeldas);
}

function climaDormido(c: CtxLey, x: number, y: number, desde: number, dt: number) {
  const n = Math.min(16, Math.ceil(dt / INTERVALO_TIEMPO_TICKS));
  let lluviaEscala = 0, evapScale = 0, growthScale = 0;
  for (let i = 0; i < n; i++) {
    const clima = climaEn(c, x, y, desde + Math.ceil((i + 0.5) / n * dt));
    lluviaEscala += clima.lluviaEscala;
    evapScale += clima.evapScale;
    growthScale += clima.growthScale;
  }
  return { dt, luz: luzDormida(desde, desde + dt), lluvia: lluviaEscala > 0, lluviaEscala: lluviaEscala / n, evapScale: evapScale / n, growthScale: growthScale / n };
}

function avanzarDormida(e: Estado, p: ChunkId, desde: number, dtTotal: number): void {
  const c = e.caja.c, m = e.m;
  const x = c.terreno.paginaX[p]! * 16 + 8, y = c.terreno.paginaY[p]! * 16 + 8;
  const n = ventanasDormidas(dtTotal), ancho = Math.floor(dtTotal / n), resto = dtTotal % n;
  const fuegos: number[] = [];
  for (let i = m.inicio[p]!, fin = m.fin[p]!; i < fin; i++) {
    const celda = m.celda[i]!;
    if (e.fuegos.has(celda)) fuegos.push(celda);
  }
  m.completarPlantillas();
  m.tickObservacion = c.tick;
  for (let i = 0; i < n; i++) {
    const dt = ancho + (i < resto ? 1 : 0), f = climaDormido(c, x, y, desde, dt);
    m.dT[p] = (f.growthScale - 1) * AMPLITUD_TERMICA_K;
    for (const celda of fuegos) arderEnCelda(e, celda, m.aire[p]!, dt);
    m.pasarDormida(p, f);
    desde += dt;
  }
}

/** Contadores del dueño asociado al mundo, reiniciados al abrir otra época. */
export function diagnosticoContinuidadDormida(mundo: CtxLey['mundo']): { puestasAlDia: number; ticksIntegrados: number } {
  return { ...(estados.get(mundo)?.continuidad ?? { puestasAlDia: 0, ticksIntegrados: 0 }) };
}

/** Luz media de cada mitad de la ventana, compartida por las páginas de la misma cadencia. */
function ventana(e: Estado, tick: number, dt: number): Pick<Forzamiento, 'dt' | 'luz' | 'luzFin'> {
  if (e.lucesTick !== tick) { e.luces.clear(); e.lucesTick = tick; }
  let f = e.luces.get(dt);
  if (!f) {
    const partido = e.m.params.reparto === 'strang' && dt > 1, mitad = partido ? Math.max(1, dt >> 1) : dt;
    const luz = luzMedia(tick - dt, tick - dt + mitad);
    f = { dt, luz, luzFin: mitad < dt ? luzMedia(tick - dt + mitad, tick) : luz };
    e.luces.set(dt, f);
  }
  return f;
}

const SIN_PAGINAS: readonly ChunkId[] = [];

/** Mejor paso por fila de la retícula de fases para el periodo `K`: el que aleja más (en distancia euclídea) a dos páginas
 * con la misma fase. Se calcula una vez por periodo; desempata el menor. */
const pasoFilaPorPeriodo = new Map<number, number>();

function pasoFila(K: number): number {
  let mejor = pasoFilaPorPeriodo.get(K);
  if (mejor !== undefined) return mejor;
  mejor = 1;
  let distancia = -1;
  // Una retícula de determinante K tiene un vector no nulo de norma ≤ √(2K/√3) < √(2K): basta explorar esas filas.
  const filas = Math.ceil(Math.sqrt(2 * K)) + 1;
  for (let B = 1; B < K; B++) {
    let corto = K * K;
    for (let dy = 1; dy <= filas && dy * dy < corto; dy++) {
      const dx = (K - (B * dy) % K) % K;
      corto = Math.min(corto, dx * dx + dy * dy, (K - dx) * (K - dx) + dy * dy);
    }
    if (corto > distancia) { distancia = corto; mejor = B; }
  }
  pasoFilaPorPeriodo.set(K, mejor);
  return mejor;
}

/**
 * Tick (módulo `periodo`) en que la página da su paso material. Es función **solo de sus coordenadas**: ni el dueño ni
 * el resto de páginas la mueven, así que el reparto entre hilos, la cesión o el rebalanceo no cambian la física.
 * La fase es `(px + B·py) mod K`, una retícula en el toro Z_K × Z_K. `B` es el multiplicador de mayor distancia euclídea
 * mínima en el toro (`pasoFila`) entre dos páginas con la misma fase: así las que coinciden quedan lo más lejos posible
 * entre sí y un tramo compacto de N páginas (el que recibe un dueño) queda repartido ≈ N/K por fase. No promete una cota
 * exacta ⌈N/K⌉ ni que `B` sea coprimo con `K`: el reparto fino de colisiones lo remata `alisarFasesEco` en el rebalanceo.
 * Con `K = 1` todas dan el paso en todos los ticks.
 */
export function faseDePagina(px: number, py: number, periodo: number): number {
  if (periodo <= 1) return 0;
  return (((px % periodo) + periodo) % periodo + pasoFila(periodo) * (((py % periodo) + periodo) % periodo)) % periodo;
}

/** `ultimo` solo si es un tick entero finito y no futuro; si no, `undefined`. */
function validarUltimo(ultimo: unknown, tick: number): number | undefined {
  return typeof ultimo === 'number' && Number.isSafeInteger(ultimo) && ultimo >= 0 && ultimo <= tick ? ultimo : undefined;
}

/** `ultimo` de una página cedida: el real que mandó su dueño anterior, o, solo como respaldo, el previsto por su fase. */
function ultimoCedido(c: CtxLey, chunk: ChunkId, real: number | undefined): number {
  return validarUltimo(real, c.tick) ?? ultimoPasoPrevisto(c, chunk);
}

/** Último tick anterior a hoy en que a la página le tocaba su paso material (respaldo: el que habría dado su dueño anterior). */
function ultimoPasoPrevisto(c: CtxLey, chunk: ChunkId): number {
  const K = periodoMateria(c), fase = faseDePagina(c.terreno.paginaX[chunk]!, c.terreno.paginaY[chunk]!, K);
  return c.tick - 1 - (((c.tick - 1 - fase) % K) + K) % K;
}

function periodoMateria(c: CtxLey): number { return Math.max(1, Math.floor(c.params.v23.cadenciaMateria)); }

function paginasVencidas(e: Estado, c: CtxLey, periodo: number): Int32Array | readonly ChunkId[] {
  const chunks = c.chunks;
  if (periodo === 1) return chunks;
  let indice = e.cadencia;
  // El dueño sustituye el arreglo cuando cambia el conjunto o el orden de sus páginas: solo entonces se reparte.
  if (indice?.chunks !== chunks || indice.periodo !== periodo) {
    const porFase = new Map<number, ChunkId[]>(), terreno = c.terreno;
    for (const p of chunks) {
      const fase = faseDePagina(terreno.paginaX[p]!, terreno.paginaY[p]!, periodo);
      const paginas = porFase.get(fase);
      if (paginas) paginas.push(p);
      else porFase.set(fase, [p]);
    }
    e.cadencia = indice = { chunks, periodo, porFase };
  }
  return indice.porFase.get(c.tick % periodo) ?? SIN_PAGINAS;
}

/**
 * Fase eco: el paso material de las páginas a las que les toca. Cada página da su paso cada K = `v23.cadenciaMateria`
 * ticks con dt = K, escalonadas por una retícula de fases de sus coordenadas (`faseDePagina`: ≈ 1/K de ellas en cada tick y las vecinas en fases distintas). Los fuegos arden todos los
 * ticks, a su propio paso.
 */
function eco(c: CtxLey): void {
  const e = estado(c), m = e.m, tick = c.tick, K = periodoMateria(c);
  m.tickObservacion = tick;
  enlazarMateria(e.puente);
  asentar(e);
  m.completarPlantillas();
  if (e.pendientes.size) for (const [chunk, { cedido, reactivar, ultimoReal }] of e.pendientes) activar(e, chunk, cedido, reactivar, ultimoReal);
  arderFuegos(e);
  const tocan = e.tocan;
  tocan.length = 0;
  for (const p of paginasVencidas(e, c, K)) {
    if (!m.tiene(p) || m.activa[p] !== 1) continue;
    const f = ventana(e, tick, Math.min(K, Math.max(1, tick - e.ultimo[p]!)));
    const k = climaEn(c, c.terreno.paginaX[p]! * 16 + 8, c.terreno.paginaY[p]! * 16 + 8, tick - Math.floor(f.dt / 2));
    m.dT[p] = (k.growthScale - 1) * AMPLITUD_TERMICA_K;
    e.forzamientos[p] = { ...f, ...k };
    tocan.push(p);
  }
  if (tocan.length) {
    const cerrarPerfil = iniciarPerfilPasoMateria();
    for (const p of tocan) m.pasarAntes(p, e.forzamientos[p]!);
    const fallosAntes = e.gpu.fallos;
    const { paginasCpu, charcasHechas } = quimicaSuelos(e, tocan);
    for (const p of tocan) {
      const f = e.forzamientos[p]!;
      m.pasarDespues(p, f, charcasHechas);
      e.ultimo[p] = tick;
      escribirVistas(e, p, f.dt);
      const cambios = e.vidaModificada[p];
      if (cambios?.size) {
        for (const i of cambios) actualizarPasto(e, p, i);
        cambios.clear();
      }
      anotarAire(e, p);
    }
    cerrarPerfil?.(tocan.length, paginasCpu, e.gpu.fallos - fallosAntes);
  }
  e.alDiaAlDespertar.clear();
  m.volcarCuentas(e.cuentas);
  asentar(e);
}

// ── Química de los suelos: tarjeta o CPU ─────────────────────────────────────────────────────────────────

/** El dueño puede prestar a w un paso ya abierto (o retirarlo con null). */
export function enlazarPasoGpu(c: CtxLeyMateria, paso: PasoMateriaGpu | null): void {
  const g = estado(c).gpu;
  if (paso && g.tarjetas.some(t => t.paso === paso)) return;
  cerrarMateriaGpu(c.mundo);
  if (paso) g.tarjetas.push({ dispositivo: c.params.motor.gpu[0] ?? 0, paso, canal: null, reintento: 0, peso: 1, lotes: 0, ms: 0 });
}

/** Contadores de la química de suelos en GPU, o null si la ley no está asociada al mundo. */
export function diagnosticoMateriaGpu(mundo: CtxLey['mundo']): { tandas: number; tripletas: number; fallo: string; fallos: number } | null {
  const g = estados.get(mundo)?.gpu;
  return g ? { tandas: g.tandas, tripletas: g.tripletas, fallo: g.fallo, fallos: g.fallos } : null;
}

function cerrarTarjeta(t: TarjetaMateria): void {
  try { t.paso?.cerrar(); }
  finally { t.canal?.cerrar(); t.paso = null; t.canal = null; }
}

/** Cierra los pasos y canales de GPU de la materia de este mundo. */
export function cerrarMateriaGpu(mundo: CtxLey['mundo']): void {
  const g = estados.get(mundo)?.gpu;
  if (!g) return;
  for (const t of g.tarjetas) cerrarTarjeta(t);
  g.tarjetas.length = 0;
}

/** El próximo dueño del mismo objeto debe reconstruir sus vistas sobre la arena cargada. */
export function olvidarEstadoMateria(mundo: CtxLey['mundo']): void { estados.delete(mundo); }

function tarjetasGpu(e: Estado): TarjetaMateria[] {
  const c = e.caja.c, g = e.gpu;
  const prestada = g.tarjetas.find(t => t.paso && !t.canal);
  if (prestada) return [prestada];
  for (const dispositivo of c.params.motor.gpu) {
    if (!g.tarjetas.some(t => t.dispositivo === dispositivo))
      g.tarjetas.push({ dispositivo, paso: null, canal: null, reintento: 0, peso: 1, lotes: 0, ms: 0 });
  }
  for (const t of g.tarjetas) {
    if (t.paso || c.tick < t.reintento) continue;
    try { t.canal = new CanalCompartido(t.dispositivo); }
    catch (error) { soltarGpu(e, t, error); }
  }
  for (const t of g.tarjetas) {
    if (t.paso || !t.canal) continue;
    try {
      prepararMateriaGpu(t.canal, ARRANQUE_GPU_MS);
      t.peso = t.canal.multiprocesadores;
      t.paso = crearPasoMateriaGpu(t.canal);
    } catch (error) { soltarGpu(e, t, error); }
  }
  return g.tarjetas.filter(t => t.paso);
}

function soltarGpu(e: Estado, t: TarjetaMateria, error: unknown): void {
  const g = e.gpu;
  try { cerrarTarjeta(t); } catch { /* la tarjeta ya no responde */ }
  t.reintento = e.caja.c.tick + REINTENTO_GPU_TICKS; g.fallo = String(error); g.fallos++;
}

/**
 * Química de los suelos de las páginas que tocan. Con `v23.materiaGpu` va a la tarjeta, que nunca es autoridad: devuelve
 * cuántas veces aplicar cada reacción y la arena las aplica (con su recorte y su libro). Si la tarjeta falla o no llega a
 * tiempo (`ErrorDispositivo`), las páginas que falten dan ese paso en CPU en este mismo tick.
 */
function quimicaSuelos(e: Estado, tocan: readonly number[]): { paginasCpu: number; charcasHechas: boolean } {
  const c = e.caja.c, m = e.m, tarjetas = c.params.v23.materiaGpu ? tarjetasGpu(e) : [];
  if (!tarjetas.length) {
    for (const p of tocan) m.quimicaSuelos(p, e.forzamientos[p]!.dt);
    return { paginasCpu: tocan.length, charcasHechas: false };
  }
  const hechas = new Set<number>(), porDt = new Map<number, number[]>();
  for (const p of tocan) {
    const dt = e.forzamientos[p]!.dt;
    let grupo = porDt.get(dt);
    if (!grupo) porDt.set(dt, grupo = []);
    grupo.push(p);
  }
  for (const [dt, grupo] of porDt) {
    const listas = tarjetas.filter(t => t.paso);
    const medidas = listas.every(t => t.ms > 0);
    const tandas = listas.map(t => ({ t, peso: medidas ? t.lotes / t.ms : t.peso, paginas: [] as number[], lotes: 0 }))
      .sort((a, b) => b.peso - a.peso);
    const calibrar = !medidas && grupo.length >= tandas.length;
    if (tandas.length) for (const [i, p] of grupo.entries()) {
      const lotes = m.fin[p]! - m.inicio[p]!;
      const tanda = (calibrar ? tandas[i] : undefined)
        ?? tandas.reduce((a, b) => (a.lotes + lotes) / a.peso <= (b.lotes + lotes) / b.peso ? a : b);
      tanda.paginas.push(p); tanda.lotes += lotes;
    }
    const pendientes: { t: TarjetaMateria; paginas: number[]; lotes: number; recibir(): { tripletas: number; ms?: number } }[] = [];
    for (const { t, paginas, lotes } of tandas) {
      if (!paginas.length) continue;
      try { pendientes.push({ t, paginas, lotes, recibir: lanzarQuimicaSuelos(m, t.paso!, paginas, dt, c.tick) }); }
      catch (error) {
        if (!(error instanceof ErrorDispositivo)) throw error;
        soltarGpu(e, t, error);
      }
    }
    // Las charcas y la química del suelo aún no se intercambian materia; el aire sí recibe viento de otras páginas.
    for (const p of grupo) m.quimicaCharcas(p, dt);
    for (const { t, paginas, lotes, recibir } of pendientes) {
      try {
        const { tripletas, ms } = recibir();
        if (ms && ms > 0) { t.lotes += lotes; t.ms += ms; }
        e.gpu.tripletas += tripletas;
        e.gpu.tandas++;
        for (const p of paginas) hechas.add(p);
      } catch (error) {
        if (!(error instanceof ErrorDispositivo)) throw error;
        soltarGpu(e, t, error);
      }
    }
  }
  for (const p of tocan) if (!hechas.has(p)) m.quimicaSuelos(p, e.forzamientos[p]!.dt);
  return { paginasCpu: tocan.length - hechas.size, charcasHechas: true };
}

/** Lanza en la tarjeta la química de los suelos de `paginas` (κ de suelo, plazo `PLAZO_GPU_MS`). */
export function lanzarQuimicaSuelos(m: MundoMaterial, paso: PasoMateriaGpu, paginas: readonly number[], dt: number, tick: number) {
  let n = 0;
  for (const p of paginas) n += m.fin[p]! - m.inicio[p]!;
  const lotes = new Float64Array(n), kappas = new Float64Array(4 * n);
  let k = 0;
  for (const p of paginas) for (let i = m.inicio[p]!; i < m.fin[p]!; i++, k++) {
    lotes[k] = m.suelo[i]!;
    kappas.set(CATALISIS_SUELO, 4 * k);
  }
  return lanzarMateriaGpuConPlazo(paso, m.ctx, lotes, kappas, dt, tick, PLAZO_GPU_MS);
}

// ── Vistas ───────────────────────────────────────────────────────────────────────────────────────────────

/** Fracciones de la vista escalar. Madera y piedra se expresan en kg. */
const unidad = (x: number): number => x > 1 ? 1 : x > 0 ? x : 0;
/** Vuelca en la tesela las vistas de sus lotes. Un campo opcional que la tesela no tiene y vale 0 no se le añade. */
function escribirTesela(e: Estado, i: number, t: Tile): void {
  const v = e.m.vista(i, e.v);
  t.food = unidad(v.food); t.moisture = unidad(v.moisture); t.vegetation = unidad(v.vegetation);
  if (t.drinkingWater !== undefined || v.drinkingWater > 0) t.drinkingWater = unidad(v.drinkingWater);
  if (t.wood !== undefined || v.wood > 0) t.wood = v.wood;
  if (t.stone !== undefined || v.stone > 0) t.stone = v.stone;
  const latente = e.m.latente[i]!;
  if (t.rocaLatente !== undefined || Math.round(v.stone * e.m.params.escalas.piedra) !== latente)
    t.rocaLatente = latente;
  if (t.growth !== undefined || v.vegetation > 0) t.growth = unidad(v.vegetation);
  const fertilidad = unidad(e.m.fertilidad(i));
  if (t.fertility !== undefined || fertilidad > 0) t.fertility = fertilidad;
  marcarTesela(t);
}

const CAMPOS_VISTA = ['food', 'moisture', 'vegetation', 'drinkingWater', 'wood', 'stone', 'growth', 'fertility'] as const;

/**
 * Tras un paso de la página (o al despertarla o retirarla, con dt = 0): escribe las vistas en sus teselas, deja decaer
 * lo que el paso heredado del ecosistema llevaba y no es materia (huella, firme y cultivo), pone el rasgo que se ve de
 * acuerdo con la madera y la piedra que quedan y, si el terreno del dueño tiene esos campos en columnas que no siguen a
 * la tesela, los escribe también allí.
 */
function escribirVistas(e: Estado, p: number, dt: number): void {
  const c = e.caja.c, m = e.m, caminos = c.params.terreno.caminosFisicos, campos = c.propio.campos;
  e.cambiosCobertura.add(p);
  for (let i = m.inicio[p]!, i1 = m.fin[p]!; i < i1; i++) {
    const t = e.teselas[i];
    if (!t) continue;
    escribirTesela(e, i, t);
    if (dt > 0) asentarHuella(t, dt, caminos);
    rasgoPorMadera(t); rasgoPorPiedra(t);
  }
  for (const nombre of CAMPOS_VISTA) {
    if (!campos.includes(nombre)) continue;
    const leido = c.propio.campo(nombre);
    let columna: ReturnType<typeof c.propio.escribible> | null = null;
    for (let i = m.inicio[p]!, i1 = m.fin[p]!; i < i1; i++) {
      const t = e.teselas[i], valor = t?.[nombre];
      if (valor === undefined || leido[m.celda[i]!] === valor) continue;
      columna ??= c.propio.escribible(nombre, p);
      columna[m.celda[i]! & 255] = valor;
    }
  }
  c.propio.marcar(p, true);
}

function anotarAire(e: Estado, p: number): void {
  const m = e.m, T = m.temperaturaLote(m.aire[p]!), v = m.vistaAire(p, T, e.va);
  let a = e.aire.get(p);
  if (!a) { e.aire.set(p, a = { humedadRelativa: 0, lluvia: 0, T: 0 }); e.aireVista = null; }
  a.humedadRelativa = v.humedadRelativa; a.lluvia = v.lluvia; a.T = T;
}

/** `Tile.mat` de la tesela i: lo que se ve desde arriba. El dosel tapa la fracción de luz que captura; de lo que deja
 * ver, la charca tapa lo que está llena y el resto es suelo. De cada capa, su sustancia de más masa. */
function matDe(e: Estado, i: number): MatTesela {
  const m = e.m, A = e.caja.c.materia, tick = e.ultimo[m.paginaDe(i)]!;
  const guardado = e.mat[i];
  if (guardado && e.matTick[i] === tick) return guardado;
  const dosel = m.cubierta(i), charca = m.agua[i]! >= 0 ? unidad(A.cuantos(m.agua[i]!, m.S.H2O) / m.params.escalas.agua) : 0;
  const capas: [SustanciaId, number][] = [];
  if (dosel > 0) capas.push([A.vista(m.vida[i]!).principal, dosel]);
  if (charca > 0) capas.push([m.S.H2O, (1 - dosel) * charca]);
  if ((1 - dosel) * (1 - charca) > 0) capas.push([A.vista(m.suelo[i]!).principal, (1 - dosel) * (1 - charca)]);
  capas.sort((a, b) => b[1] - a[1]);
  e.mat[i] = capas; e.matTick[i] = tick;
  return capas;
}

function proyectarTesela(c: CtxLey, tesela: Tile, vista: Tile): void {
  const e = estados.get(c.mundo);
  if (!e) return;
  e.caja.c = c as CtxLeyMateria;
  const i = e.m.indiceDe(c.terreno.celda(tesela.x, tesela.y));
  if (i < 0) return;
  vista.mat = matDe(e, i);
  const aire = e.aire.get(e.m.paginaDe(i));
  if (aire) vista.T = aire.T;
}

function proyectarMundo(c: CtxLey, vista: WorldView): void {
  const e = estados.get(c.mundo);
  if (!e) return;
  e.caja.c = c as CtxLeyMateria;
  const cm = e.caja.c, m = e.m;
  vista.materia = panel(e);
  const observada = reaccionObservadaDe(cm.materia);
  if (observada) vista.reaccionObservada = observada;
  if (!e.aireVista) {
    e.aireVista = {};
    for (const [p, a] of e.aire) e.aireVista[`${c.terreno.paginaX[p]},${c.terreno.paginaY[p]}`] = a;
  }
  vista.aire = vista.aire ? Object.assign(vista.aire, e.aireVista) : e.aireVista;
  const fuegos: LoteVisible[] = [], referidas = new Set<SustanciaId>(vista.materia.sustancias.map((s) => s.id));
  for (const [celda, lista] of e.fuegos) {
    const i = m.indiceDe(celda);
    if (i < 0) continue;
    for (const l of lista) {
      if (!cm.materia.vivo(l)) continue;
      const v = cm.materia.vista(l);
      fuegos.push({ x: m.x[i]!, y: m.y[i]!, rol: 'fuego', forma: v.forma, principal: v.principal, masa: v.masa, T: v.T });
      referidas.add(v.principal);
    }
  }
  if (fuegos.length) vista.lotes = vista.lotes ? vista.lotes.concat(fuegos) : fuegos;
  const sustancias = vista.sustancias ?? (vista.sustancias = []);
  for (const s of sustancias) referidas.delete(s.id);
  for (const id of referidas) sustancias.push(sustanciaVista(cm, id));
}

function sustanciaVista(c: CtxLeyMateria, id: SustanciaId): SustanciaVista {
  const s = c.quimica.sustancia(id);
  return { id, clase: s.clase, atomos: [...s.atomos], enlaces: [...s.enlaces], masa: s.masa, prop: s.prop };
}

// ── Consultas de celda, pasto, roca y fuego ─────────────────────────────────────────────────────────────

/** Ids de las sustancias con nombre del mundo (agua, O₂, CO₂, N₂, madera, proteína…), internadas al crear la materia.
 * Nadie escribe un id de sustancia a mano: se leen de aquí o de Q. */
export function sustanciasDe(c: CtxLeyMateria): BaseMundo { return estado(c).m.S; }

/** Stock potable actual de un vaso propio, en la misma escala que la vista del terreno. */
export function aguaPotableDeCelda(c: CtxLeyMateria, celda: number): number {
  const m = estado(c).m, i = m.indiceDe(celda), agua = i >= 0 ? m.agua[i]! : REF_NULA;
  return agua >= 0 ? Math.min(1, c.materia.cuantos(agua, m.S.H2O) / m.params.escalas.agua) : 0;
}

function publicarPasto(e: Estado, p: number, cambios: Set<number> | null): void {
  const c = e.caja.c, pasto = e.pastoLocal[p];
  if (!pasto || !c.propio.campos.includes('pasto')) return;
  const columna = c.propio.escribible('pasto', p);
  if (cambios) {
    for (const o of cambios) columna[o] = pasto[o]!;
  } else {
    columna.set(pasto);
  }
}

function actualizarPasto(e: Estado, p: number, i: number): void {
  const pasto = e.pastoLocal[p];
  if (!pasto) return;
  const o = e.m.celda[i]! & 255, kg = e.m.masaPasto(i);
  if (pasto[o] === kg) return;
  pasto[o] = kg;
  let cambios = e.cambiosPasto.get(p);
  if (cambios === undefined) e.cambiosPasto.set(p, cambios = new Set());
  cambios?.add(o);
}

/** Columnas locales de pasto (kg) por página, antes de publicarlas. */
export function columnasPastoPropio(c: CtxLey): readonly (Float64Array | undefined)[] {
  return estado(c).pastoLocal;
}

/** kg accesibles y J de oxidación del forraje de una celda propia. */
export function masaPastoDeCelda(c: CtxLeyMateria, celda: number): number {
  const { m } = estado(c), i = m.indiceDe(celda);
  return i < 0 ? 0 : m.masaPasto(i);
}

/** J de oxidación del forraje accesible de una celda propia. */
export function energiaPastoDeCelda(c: CtxLeyMateria, celda: number): number {
  const { m } = estado(c), i = m.indiceDe(celda);
  return i < 0 ? 0 : m.energiaPasto(i);
}

/** Mueve hasta `kg` de forraje de la celda a `destino`, limitado por `espacio`. Devuelve los kg comidos. */
export function pastarEnCelda(c: CtxLeyMateria, celda: number, destino: LoteRef, kg: number, espacio: number): number {
  const e = estado(c), i = e.m.indiceDe(celda);
  if (i < 0) return 0;
  const comido = e.m.pastorear(i, destino, kg, espacio, () => c.azar());
  if (comido > 0) refrescarVida(e, i);
  return comido;
}

/** Los lotes de una tesela residente y el aire de su página. `agua` es REF_NULA (−1) si la tesela no tiene charca. */
export interface LotesCelda { suelo: LoteRef; agua: LoteRef; vida: LoteRef; aire: LoteRef }
/** Solo para celdas del dueño que llama (las ajenas, por intento `Tomar`/`Depositar` con su `Rol`). Las cuatro son
 * REF_NULA si la celda no es suya o su chunk aún no se ha materializado. */
export function lotesDeCelda(c: CtxLeyMateria, celda: number, out: LotesCelda): LotesCelda {
  const m = estado(c).m, i = m.indiceDe(celda);
  if (i < 0) { out.suelo = out.agua = out.vida = out.aire = REF_NULA; return out; }
  out.suelo = m.suelo[i]!; out.agua = m.agua[i]!; out.vida = m.vida[i]!; out.aire = m.aire[m.paginaDe(i)]!;
  return out;
}

/** Agua de la lámina abierta en una celda propia, para la fauna que vive en ella. */
export function aguaAbiertaDeCelda(c: CtxLeyMateria, celda: number): LoteRef {
  const { m, teselas } = estado(c), i = m.indiceDe(celda), t = teselas[i];
  return t ? m.aguaAbierta(i, t) : REF_NULA;
}

/** Plantilla de la vegetación dominante de una tesela propia, o null si no tiene (roca, agua). Es la del órgano con más
 * átomos en la tesela, en su variante que toma el N y el P del suelo. */
export function plantillaVegetal(c: CtxLeyMateria, celda: number): Plantilla | null {
  const e = estado(c), m = e.m, i = m.indiceDe(celda);
  if (i < 0) return null;
  const u = m.unidades(i, { hoja: 0, fruto: 0, tronco: 0 });
  // Cuantos de tejido por unidad base: hoja 25, fruto 6, tronco 1 (PARTES de mundo.ts).
  const hoja = 25 * u.hoja, fruto = 6 * u.fruto, tronco = u.tronco;
  if (hoja + fruto + tronco === 0) return null;
  const organo = tronco >= hoja && tronco >= fruto ? 'tronco' : hoja >= fruto ? 'hoja' : 'fruto';
  return m.plantillas[organo][0]?.p ?? null;
}

/** Materializa hasta `kg` de la roca latente de una celda propia en un lote Objeto sin forma, en la celda o a cuestas.
 * Devuelve REF_NULA si no queda. La roca latente es una fuente declarada («roca») del libro. */
export function rocaDe(c: CtxLeyMateria, celda: number, kg: number, destino: 'celda' | 'carga' = 'celda'): LoteRef {
  const e = estado(c), m = e.m, i = m.indiceDe(celda);
  if (i < 0 || !(kg > 0) || !(m.latente[i]! > 0)) return REF_NULA;
  const cuantos = Math.round(kg * m.params.escalas.piedra); // la escala de la piedra son los cuantos de SiO₂ de 1 kg
  if (!(cuantos > 0)) return REF_NULA;
  const lote = c.materia.nuevo(Rol.Objeto, destino === 'carga' ? REF_NULA : celda, 0);
  m.sacarRoca(i, cuantos, lote);
  refrescar(e, i);
  return lote;
}

/** Lote que arde en una celda propia (REF_NULA si no hay fuego). Un fuego es un lote con rol Objeto que w mantiene
 * tomando aire de su página mientras quede combustible y su T supere la de ignición de lo que contiene. */
export function fuegoEn(c: CtxLeyMateria, celda: number): LoteRef {
  const e = estado(c), lista = e.fuegos.get(celda);
  if (lista && e.m.indiceDe(celda) >= 0) for (const l of lista) if (c.materia.propio(l)) return l;
  return REF_NULA;
}

/** Prende `combustible` (lote propio en esa celda) con `julios` de calor de ignición que paga quien enciende (ya
 * debitados de su cuerpo o de otro fuego). Devuelve si quedó ardiendo. Con aire de sobra: O₂ ≥ 1× el estequiométrico.
 * Los `julios` entran al lote como fuente declarada «ignición» (quien enciende los sacó antes por un sumidero; si los
 * trajo con `moverCalor`, pasa 0). Queda ardiendo si tiene algo que oxidar y ha llegado a la temperatura de brasa; desde
 * entonces w lo hace arder cada tick con el aire de su página hasta que se consume o se enfría. */
export function encender(c: CtxLeyMateria, celda: number, combustible: LoteRef, julios: number): boolean {
  const e = estado(c), m = e.m, i = m.indiceDe(celda);
  if (i < 0 || !c.materia.propio(combustible)) return false;
  const calor = Math.round(julios);
  if (calor > 0) { c.materia.fuente(combustible, Float64Array.of(0, calor), c.libro); m.cuentas[CUENTA.IGNICION]! += calor; }
  if (!(m.oxigenoQuePide(combustible) > 0) || m.temperaturaLote(combustible) < m.params.fisica.tBrasa) return false;
  const lista = e.fuegos.get(celda);
  if (!lista) e.fuegos.set(celda, [combustible]);
  else if (!lista.includes(combustible)) lista.push(combustible);
  return true;
}

/** Un tick de todos los fuegos de páginas despiertas. El que se apaga deja su ceniza en el mismo lote, que radia hasta
 * la temperatura del aire. */
function arderFuegos(e: Estado): void {
  if (!e.fuegos.size) return;
  const c = e.caja.c, m = e.m;
  for (const celda of e.fuegos.keys()) {
    const p = c.terreno.chunkDe(celda);
    if (!m.tiene(p) || m.activa[p] !== 1 || e.alDiaAlDespertar.has(p)) continue;
    arderEnCelda(e, celda, m.aire[p]!, 1);
  }
}

function arderEnCelda(e: Estado, celda: number, aire: LoteRef, dt: number): void {
  const lista = e.fuegos.get(celda);
  if (!lista) return;
  const c = e.caja.c, m = e.m;
  let vivos = 0;
  for (const l of lista) {
    if (!c.materia.propio(l)) continue;
    if (m.arder(l, aire, dt)) lista[vivos++] = l;
    else m.termostato(l, m.temperaturaLote(aire));
  }
  lista.length = vivos;
  if (vivos === 0) e.fuegos.delete(celda);
}

/** Tras adoptar o recibir una página de otro dueño: los objetos que siguen por encima de la
 * temperatura de brasa y con algo que oxidar son fuegos que ardían. */
function buscarFuegos(e: Estado, p: number, cedido: boolean): void {
  const c = e.caja.c, m = e.m, brasa = m.params.fisica.tBrasa;
  let buf = new Float64Array(8);
  for (let i = m.inicio[p]!; i < m.fin[p]!; i++) {
    const celda = m.celda[i]!;
    if (cedido) e.fuegos.delete(celda);
    let n = c.materia.lotes(celda, Rol.Objeto, buf);
    if (n > buf.length) n = c.materia.lotes(celda, Rol.Objeto, buf = new Float64Array(n));
    for (let k = 0; k < n; k++) {
      const l = buf[k]!;
      if (m.temperaturaLote(l) < brasa || !(m.oxigenoQuePide(l) > 0)) continue;
      const lista = e.fuegos.get(celda);
      if (!lista) e.fuegos.set(celda, [l]); else if (!lista.includes(l)) lista.push(l);
    }
  }
}

/** Temperatura (K) del aire de la página de una celda residente (propia o ajena: solo lectura). */
export function temperaturaDe(c: CtxLeyMateria, celda: number): number {
  const m = estado(c).m, p = c.terreno.chunkDe(celda);
  if (m.tiene(p)) return m.temperaturaLote(m.aire[p]!);
  const buf = new Float64Array(1);
  return c.materia.lotes(celda, Rol.Aire, buf) > 0 ? c.materia.vista(buf[0]!).T : 0;
}

/** `Tile.mat` de una celda propia: hasta 3 pares [sustancia, fracción de masa] de su superficie. Aquí la fracción es la
 * de superficie que se ve de cada capa (dosel, charca, suelo), de mayor a menor. */
export function matDeCelda(c: CtxLeyMateria, celda: number): MatTesela {
  const e = estado(c), i = e.m.indiceDe(celda);
  return i < 0 ? [] : matDe(e, i);
}

/** Recursos de la vista heredada que una ley aún escalar saca de una tesela o le aporta. */
export type RecursoEscalar = 'comida' | 'agua' | 'madera' | 'piedra';

/** Los depósitos escalares descuentan lo transferido: ni el redondeo del producto puede exceder su presupuesto. */
function cuantosAguaHasta(cantidad: number, escala: number): number {
  const cuantos = Math.floor(cantidad * escala);
  return cuantos / escala > cantidad ? cuantos - 1 : cuantos;
}

function refrescar(e: Estado, i: number): void {
  const t = e.teselas[i];
  if (t) escribirTesela(e, i, t);
}

function refrescarVida(e: Estado, i: number): void {
  const p = e.m.paginaDe(i);
  actualizarPasto(e, p, i);
  e.cambiosCobertura.add(p);
  refrescar(e, i);
}

/** Unidades foliares antes de modificar el lote Vida de una celda ya materializada. */
export function hojasDeCeldaMaterial(c: CtxLeyMateria, celda: number, loteVida?: LoteRef): number | undefined {
  const e = estados.get(c.mundo);
  if (!e) return;
  const i = e.m.indiceDe(celda);
  if (i < 0 || (loteVida !== undefined && loteVida !== e.m.vida[i])) return;
  return e.m.hojasEn(i);
}

/** Tras cambiar el lote Vida, ajusta la cobertura foliar respecto de `hojasAntes` y refresca la vista. */
export function refrescarCeldaMaterial(c: CtxLeyMateria, celda: number, hojasAntes: number | undefined): void {
  const e = estados.get(c.mundo);
  if (!e || hojasAntes === undefined) return;
  const i = e.m.indiceDe(celda);
  if (i < 0) return;
  e.caja.c = c;
  e.m.ajustarCobertura(i, e.m.hojasEn(i) - hojasAntes);
  refrescarVida(e, i);
}

function sacar(e: Estado, i: number, recurso: RecursoEscalar, cantidad: number): number {
  if (!(cantidad > 0)) return 0;
  const m = e.m, es = m.params.escalas;
  let hecho = 0;
  switch (recurso) {
    case 'comida': hecho = m.extraer(i, 'fruto', Math.round(cantidad * es.alimento)) / es.alimento; break;
    // El agua potable es la de la charca: donde no hay vaso, el escalar es 0 y no se saca nada.
    case 'agua': hecho = m.agua[i]! >= 0 ? m.beber(i, cuantosAguaHasta(cantidad, es.agua)) / es.agua : 0; break;
    case 'madera': hecho = m.extraer(i, 'tronco', Math.round(cantidad * es.madera)) / es.madera; break;
    case 'piedra': hecho = m.moverLatente(i, Math.round(cantidad * es.piedra)) / es.piedra; break;
  }
  if (hecho && (recurso === 'comida' || recurso === 'madera')) actualizarPasto(e, m.paginaDe(i), i);
  refrescar(e, i);
  return hecho;
}

/**
 * Etapa con cuerpos (o fauna, técnica u obra) aún escalares: saca de una tesela propia `cantidad` del recurso, en las
 * unidades de su vista (`Tile.food`, `drinkingWater`, `wood`, `stone`), y manda esa materia al sumidero declarado «uso
 * heredado» del libro. Devuelve lo que salió, en las mismas unidades. Lo llaman las leyes heredadas en lugar de restar
 * del escalar; desaparece cuando la ley que come o recoge pasa a mover lotes.
 */
export function extraerEscalar(c: CtxLeyMateria, celda: number, recurso: RecursoEscalar, cantidad: number): number {
  const e = estado(c), i = e.m.indiceDe(celda);
  return i < 0 ? 0 : sacar(e, i, recurso, cantidad);
}

/** Lo simétrico: una ley heredada aporta `cantidad` a una tesela propia (sembrar, regar) como fuente declarada «aporte
 * heredado». Devuelve lo aportado. El agua va a la charca y, donde no hay, al suelo (riego). */
export function aportarEscalar(c: CtxLeyMateria, celda: number, recurso: RecursoEscalar, cantidad: number): number {
  const e = estado(c), m = e.m, i = m.indiceDe(celda), es = m.params.escalas;
  if (i < 0 || !(cantidad > 0)) return 0;
  let hecho = 0;
  switch (recurso) {
    case 'comida': hecho = m.aportar(i, 'fruto', Math.round(cantidad * es.alimento)) / es.alimento; break;
    case 'agua': hecho = m.regar(i, cuantosAguaHasta(cantidad, es.agua)) / es.agua; break;
    case 'madera': hecho = m.aportar(i, 'tronco', Math.round(cantidad * es.madera)) / es.madera; break;
    case 'piedra': hecho = -m.moverLatente(i, -Math.round(cantidad * es.piedra)) / es.piedra; break;
  }
  if (hecho && (recurso === 'comida' || recurso === 'madera')) actualizarPasto(e, m.paginaDe(i), i);
  refrescar(e, i);
  return hecho;
}

// ── Libro e inventario ───────────────────────────────────────────────────────────────────────────────────

/** Estado del libro en lo que este dueño tiene: por posición (NE elementos y energía), lo que debería haber
 * (inicial + fuentes − sumideros) y lo que hay (Σ lotes + Σ en vuelo). Exacto, en bigint. Lo usan lab y los invariantes. */
export interface BalanceMateria { esperado: bigint[]; hallado: bigint[]; cuentas: Record<string, bigint> }

/** Suma al neto del tramo lo que el libro del hilo ha asentado desde la última mirada. Las posiciones de átomos de
 * fuentes y sumideros solo crecen entre dos plegados del coordinador: si alguna bajó, el libro se plegó y lo que hay se
 * cuenta desde cero. */
function asentar(e: Estado): void {
  const { fuentes, sumideros } = e.caja.c.libro, L = e.libro;
  let plegado = false;
  for (let k = 0; k < NE && !plegado; k++) plegado = fuentes[k]! < L.vistoF[k]! || sumideros[k]! < L.vistoS[k]!;
  for (let k = 0; k <= NE; k++) {
    const f = fuentes[k]!, s = sumideros[k]!;
    L.neto[k]! += BigInt(f - (plegado ? 0 : L.vistoF[k]!)) - BigInt(s - (plegado ? 0 : L.vistoS[k]!));
    L.vistoF[k] = f; L.vistoS[k] = s;
  }
}

interface Inventario { atomos: bigint[][]; energia: bigint[]; masa: Map<SustanciaId, number> }

/** Reparto por compartimento para el panel «Materia» (no es la conservación: esa usa `saldoPropio`). Recorre los lotes
 * que este dueño tiene: los del mundo material por sus tablas, los de los cuerpos y la carga por los organismos que hay
 * en el mundo y los que yacen en sus celdas (objetos, cadáveres y piezas) por la arena. No ve los cuerpos de los
 * organismos archivados con su chunk ni los lotes sueltos sin celda (fuego en curso, carne en reparto). Suma en dobles por tramos cortos (una página,
 * cien cuerpos) y pliega cada tramo en bigint: el total del mundo puede pasar de 2⁵³. */
function inventariar(e: Estado): Inventario {
  const c = e.caja.c, m = e.m, A = c.materia, q = c.quimica, nC = COMPARTIMENTOS.length;
  const atomos = Array.from({ length: nC }, () => Array<bigint>(NE).fill(0n)), energia = Array<bigint>(nC).fill(0n);
  const masa = new Map<SustanciaId, number>(), at = new Float64Array(nC * NE), en = new Float64Array(nC);
  const sumar = (l: LoteRef, comp: number): void => {
    for (const id of m.especies(l)) {
      const n = A.cuantos(l, id), s = q.sustancia(id);
      for (let k = 0; k < NE; k++) at[comp * NE + k]! += n * s.atomos[k]!;
      en[comp]! += n * s.energia;
      masa.set(id, (masa.get(id) ?? 0) + n * s.masa / 1e6);
    }
    en[comp]! += A.calor(l);
  };
  const plegar = (): void => {
    for (let comp = 0; comp < nC; comp++) {
      for (let k = 0; k < NE; k++) if (at[comp * NE + k] !== 0) { atomos[comp]![k]! += BigInt(at[comp * NE + k]!); at[comp * NE + k] = 0; }
      if (en[comp] !== 0) { energia[comp]! += BigInt(en[comp]!); en[comp] = 0; }
    }
  };
  let buf = new Float64Array(32);
  for (let p = 0; p < m.np; p++) {
    if (!m.tiene(p) || !A.propio(m.aire[p]!)) continue;
    for (let i = m.inicio[p]!; i < m.fin[p]!; i++) {
      sumar(m.suelo[i]!, Rol.Suelo); sumar(m.vida[i]!, Rol.Vida);
      if (m.agua[i]! >= 0) sumar(m.agua[i]!, Rol.Agua);
      for (const rol of ROLES_EN_CELDA) {
        // Una celda puede tener más objetos que el búfer (lascas, montones): se agranda y se vuelve a pedir.
        let n = A.lotes(m.celda[i]!, rol, buf);
        if (n > buf.length) n = A.lotes(m.celda[i]!, rol, buf = new Float64Array(2 * n));
        for (let k = 0; k < n; k++) sumar(buf[k]!, rol);
      }
    }
    sumar(m.aire[p]!, Rol.Aire); sumar(m.mar[p]!, Rol.Roca); sumar(m.cielo[p]!, Rol.Roca);
    plegar();
  }
  let cuerpos = 0;
  const cuerpo = (o: { cuerpo?: import('./tipos.js').Cuerpo; carga?: number[] }): void => {
    // Lo que lleva a cuestas (objetos de t1, agua acarreada) cuenta como objeto, con o sin cuerpo.
    if (o.carga) for (const l of o.carga) if (A.propio(l)) sumar(l, Rol.Objeto);
    const k = o.cuerpo;
    if (!k || !A.propio(k.tejido)) return;
    sumar(k.tejido, Rol.Tejido);
    if (A.vivo(k.reserva)) sumar(k.reserva, Rol.Reserva);
    if (A.vivo(k.digestivo)) sumar(k.digestivo, Rol.Digestivo);
    if (k.gestacion && A.vivo(k.gestacion.embrion)) sumar(k.gestacion.embrion, Rol.Embrion);
    if (++cuerpos % 100 === 0) plegar();
  };
  for (const persona of c.mundo.people) cuerpo(persona);
  for (const animal of c.mundo.animals) cuerpo(animal);
  plegar();
  return { atomos, energia, masa };
}

/** Σ de los lotes de este dueño por posición del libro: la arena recorre todos los suyos (`saldoPropio`), con uno o con
 * varios dueños. No sale del inventario del panel, que recorre teselas y organismos vivos en el mundo y no ve los cuerpos
 * de los animales que duermen archivados con su chunk (sus lotes siguen en la arena): eran los ≈ 5,6·10⁸ mmol de H que
 * faltaban en el tick 97 de la semilla 7. */
function saldoDe(e: Estado): bigint[] { return e.caja.c.materia.saldoPropio(); }

function balance(e: Estado): BalanceMateria {
  const c = e.caja.c, L = e.libro;
  e.m.volcarCuentas(e.cuentas);
  asentar(e);
  const cuentas: Record<string, bigint> = {};
  NOMBRE_CUENTA.forEach((nombre, k) => { cuentas[nombre] = e.cuentas[k]!; });
  for (let k = 0; k < NE; k++) cuentas[`neto con el exterior (mmol de ${ELEMENTOS[k]})`] = e.cuentas[CUENTA.EXTERIOR_AT + k]!;
  const motor = c as Partial<{ hilos: number; balanceMateria(): Omit<BalanceMateria, 'cuentas'> }>;
  if (c.hilo === 0 && (motor.hilos ?? 1) > 1 && motor.balanceMateria) return { ...motor.balanceMateria(), cuentas };
  const hallado = saldoDe(e);
  for (let k = 0; k <= NE; k++) hallado[k]! += BigInt(c.libro.enVuelo[k]!);
  // Lo plegado por el coordinador, si el contexto lo ofrece (pedido al contrato); si no, el tramo que w ha visto pasar
  // por el libro del hilo desde que ancló la cuenta.
  const totales = (c as Partial<{ totales: TotalesMateria }>).totales;
  let esperado: bigint[];
  if (totales) {
    esperado = Array.from({ length: NE + 1 }, (_, k) =>
      totales.inicial[k]! + totales.fuentes[k]! - totales.sumideros[k]! + BigInt(c.libro.fuentes[k]!) - BigInt(c.libro.sumideros[k]!));
  } else {
    L.ancla ??= hallado.map((h, k) => h - L.neto[k]!);
    esperado = L.ancla.map((a, k) => a + L.neto[k]!);
  }
  return { esperado, hallado, cuentas };
}

/** Balance del libro de este dueño: átomos y energía esperados frente a los hallados, en bigint. */
export function conservacion(c: CtxLeyMateria): BalanceMateria { return balance(estado(c)); }

function comprobar(c: CtxLey): Violacion[] {
  const b = balance(estado(c)), out: Violacion[] = [];
  for (let k = 0; k <= NE; k++) {
    if (b.esperado[k] === b.hallado[k]) continue;
    out.push({
      id: 'w.libro', gravedad: 'dura', tick: c.tick,
      detalle: `El libro de la materia no cuadra en ${k < NE ? `átomos de ${ELEMENTOS[k]}` : 'energía'}: sobra ${b.hallado[k]! - b.esperado[k]!}.`,
      esperado: Number(b.esperado[k]), observado: Number(b.hallado[k]),
    });
  }
  return out;
}

/** Panel «Materia»: dónde están los átomos y la energía, qué sustancias hay y las cuentas declaradas. Se rehace cada
 * PANEL_TICKS (recorre todos los lotes del dueño). */
function panel(e: Estado): MateriaMundoVisible {
  const c = e.caja.c;
  if (e.panel && c.tick - e.panelTick < PANEL_TICKS) return e.panel;
  const inv = inventariar(e), b = balance(e);
  for (let k = 0; k < NE; k++) {
    inv.atomos[EN_VUELO]![k] = BigInt(c.libro.enVuelo[k]!);
    inv.atomos[EXTERIOR]![k] = -e.cuentas[CUENTA.EXTERIOR_AT + k]!;
  }
  inv.energia[EN_VUELO] = BigInt(c.libro.enVuelo[NE]!); inv.energia[EXTERIOR] = -e.cuentas[CUENTA.EXTERIOR_J]!;
  const sustancias: MateriaMundoVisible['sustancias'] = [];
  for (const [id, masa] of inv.masa) {
    if (!(masa > 0)) continue;
    let desde = e.desde.get(id);
    if (desde === undefined) e.desde.set(id, desde = c.tick);
    sustancias.push({ id, masa, desde });
  }
  sustancias.sort((x, y) => y.masa - x.masa);
  const cuentas: Record<string, string> = {};
  for (const nombre in b.cuentas) cuentas[nombre] = String(b.cuentas[nombre]);
  e.panelTick = c.tick;
  return e.panel = {
    tick: c.tick, compartimentos: [...COMPARTIMENTOS],
    atomos: inv.atomos.map((fila) => fila.map(String)), energia: inv.energia.map(String),
    cuentas, sustancias, conserva: b.esperado.every((x, k) => x === b.hallado[k]),
  };
}
