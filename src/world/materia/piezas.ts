/**
 * Obra material: piezas con forma, depósitos de agua y alimento, cobijo y empedrado.
 * El desgaste suelta átomos al suelo con su calor; una obra sin pieza no retiene materia.
 */
import { deserialize } from 'node:v8';
import type { StructureView } from '../../shared/life.js';
import { ClaseSustancia, codigoForma, formaDeCodigo, type SustanciaId } from '../../shared/materia.js';
import { CAPACIDAD_ATOMO, ELEMENTOS, TABLA } from '../../shared/naturaleza.js';
import { AREA_OBRA_M2, MASA_PORTANTE_KG_M2, COBERTURA_COBIJO, areaPortantePorForma } from '../../shared/obra-material.js';
import type { PlaceView, Tile, WorldView } from '../../shared/types.js';
import type { LoteVisible } from '../../shared/vistas-v23.js';
import { INTERVALO_ECOLOGIA_TICKS } from '../ecologia-constantes.js';
import { exposicionClimatica } from '../clima.js';
import { algunoCerca, filtrarCerca } from '../indice-puntos.js';
import type { Violacion } from '../invariantes.js';
import type { CtxLey, CtxLeyMateria, Ley } from '../motor/acceso.js';
import { CHUNK_SIZE } from '../terrain.js';
import { marcarTesela } from '../soa/barrera-percepcion.js';
import { plantillaHumana, provecho } from './cuerpo.js';
import { especiesDe } from './proceso.js';
import { fluirCalor } from './fluir.js';
import { fuegoEn, kappaDeRol, lotesDeCelda, sustanciasDe } from './ley-mundo.js';
import { pasoLote, type CtxPaso } from './paso.js';
import { rearmarMuestraReaccion } from './reaccion-observada.js';
import { desprender } from './romper.js';
import { Parte, Rol, type LoteRef, type Pedido, type ProcesoMaterial, type VistaLote } from './tipos.js';

export { AREA_OBRA_M2, MASA_PORTANTE_KG_M2, COBERTURA_COBIJO };
/** Conductancia térmica de una pieza, J/(K·tick·m²), antes del factor de forma y de aislamiento. */
export const CONDUCTANCIA_PIEZA_J_POR_K_TICK_M2 = 0.25;
/** Fracción del calor intercambiado que se gasta en fractura térmica. */
export const FRACCION_FRACTURA_TERMICA = 0.01;
/** Temperatura de hogar, K: el exceso de la pieza sobre este valor aporta calor de servicio. */
export const T_HOGAR_K = 330;
/** Densidad del agua almacenada, kg/m³. */
export const DENSIDAD_AGUA_KG_M3 = 1000;
/** Densidad del grano almacenado, kg/m³. */
export const DENSIDAD_GRANO_KG_M3 = 750;
/** Lluvia que puede captar la cubierta, kg/(m²·tick); la exposición climática se aplica aparte. */
export const FLUJO_CAPTACION_KG_M2_TICK = 0.001;
const MG_POR_KG = 1e6;
// Una capa bajo cubierta tiene espacio sobre el suelo aun con una cubierta delgada.
const ALTURA_ACOPIO_M = Math.sqrt(AREA_OBRA_M2);
const ABRASION_AMBIENTAL_J_M2_TICK = 1150;
const ABRASION_USO_J = 900;
/** Masa de un cuanto de agua (H₂O), en kg. */
export const KG_POR_CUANTO_AGUA = (2 * TABLA[ELEMENTOS.indexOf('H')].masa + TABLA[ELEMENTOS.indexOf('O')].masa) / MG_POR_KG;

type Punto = { x: number; y: number };
/** Pieza ya asentada: tesela y lote con forma. */
export interface PiezaColocada extends Punto { lote: LoteRef }
/** Pieza en preparación: proceso en curso y trabajo ya pagado, en julios. */
export interface PiezaPendiente extends PiezaColocada {
  proceso: ProcesoMaterial | null;
  trabajoJ: number;
}
/** Estado material de una estructura: piezas, depósitos, cobertura y usos que aún no desgastaron. */
export interface EstadoObra {
  piezas: PiezaColocada[];
  pendiente: PiezaPendiente | null;
  agua: LoteRef;
  comida: LoteRef;
  terminada: boolean;
  ampliando?: true;
  enRuinas?: true;
  usosPendientes?: number;
}

/** Depósito de la obra: agua líquida o alimento suelto. */
export type DepositoObra = 'agua' | 'comida';
type Propiedades = Pick<VistaLote, 'sellado' | 'aislamiento' | 'dureza' | 'tenacidad' | 'masa'>;
type Prestaciones = Propiedades & { cobertura: number; cobijo: number; volumen: number; volumenSeco: number; calor: number };
/** Obra material colgada de la estructura, si la tiene. */
export const estadoObra = (s: StructureView): EstadoObra | undefined =>
  (s as StructureView & { obraMaterial?: EstadoObra }).obraMaterial;

/**
 * Una obra sin terminar que no tiene ninguna pieza asentada ni una en preparación no es nada que se pueda continuar: no
 * hay materia que la sostenga. Solo ocupa la celda y bloquea que otros abran una obra en ese sitio. No lleva depósitos
 * (agua y comida nacen con la primera pieza), así que retirarla no mueve ni un átomo. Con contexto, un depósito cuenta como
 * presente solo si su lote sigue vivo y es propio: una referencia obsoleta (lote liberado o ajeno) no lo sostiene; sin
 * contexto no se puede validar y basta con que el campo sea una referencia.
 */
export function obraSinPieza(s: StructureView, c?: CtxLeyMateria): boolean {
  const obra = estadoObra(s);
  if (!obra || obra.terminada || obra.ampliando || obra.pendiente || obra.piezas.length > 0) return false;
  return c ? loteDepositoObra(c, s, 'agua') < 0 && loteDepositoObra(c, s, 'comida') < 0 : obra.agua < 0 && obra.comida < 0;
}

/** La cubierta que ya traía el escenario inicial se contabiliza al materializar su primera página. */
export function materializarRefugioInicial(c: CtxLeyMateria, tile: Tile, silice: SustanciaId, T: number): void {
  const s: (StructureView & { obraMaterial?: EstadoObra }) | undefined = c.mundo.structures.find(
    s => s.id === `structure-legacy-${tile.x}-${tile.y}` && s.builtAt === 0 && s.condition > 0 && s.components.includes('roof'));
  if (!s || s.obraMaterial) return;
  const celda = celdaObra(c, tile);
  if (celda < 0) return;
  const lado = Math.sqrt(AREA_OBRA_M2);
  const forma = codigoForma({ largo: lado, ancho: lado, grueso: 0.01, hueco: 0, filo: 0 });
  const lote = c.materia.nuevo(Rol.Pieza, celda, forma);
  const sustancia = c.quimica.sustancia(silice), cuantos = Math.ceil(AREA_OBRA_M2 * MASA_PORTANTE_KG_M2 / (sustancia.masa / MG_POR_KG));
  const atomos = cuantos * sustancia.atomos.reduce((suma, n) => suma + n, 0);
  c.materia.fuente(lote, Float64Array.of(silice, cuantos, 0, Math.round(T * CAPACIDAD_ATOMO * atomos)), c.libro);
  tile.terrain = tile.vegetation > 0.35 ? 'meadow' : 'soil';
  marcarTesela(tile);
  s.cells ??= [{ x: tile.x, y: tile.y }];
  delete s.footprint;
  delete s.site;
  s.obraMaterial = { piezas: [{ x: tile.x, y: tile.y, lote }], pendiente: null, agua: -1, comida: -1, terminada: true };
  s.condition = prestacionesObra(c, s).cobertura;
  c.propio.marcar(c.terreno.chunkDe(celda), true);
}

/** Celda de la tesela si este hilo es dueño del chunk; si no, −1. */
export function celdaObra(c: CtxLey, p: Punto): number {
  const celda = c.terreno.celda(p.x, p.y);
  return celda >= 0 && c.terreno.duenoChunk[c.terreno.chunkDe(celda)] === c.hilo ? celda : -1;
}

/** Referencias de `rol` en la celda de obra. */
export function lotesEnObra(c: CtxLeyMateria, celda: number, rol: Rol): Float64Array {
  let refs = new Float64Array(1);
  const n = c.materia.lotes(celda, rol, refs);
  if (n <= refs.length) return refs.subarray(0, n);
  refs = new Float64Array(n);
  return refs.subarray(0, c.materia.lotes(celda, rol, refs));
}

const TODO: Pedido = { parte: Parte.Todo, esp: 0, cuantos: 0, kappa: null };

/** Vacía el origen con su calor. El rol y la celda pertenecen al lote de destino. */
export function trasladarLoteObra(c: CtxLeyMateria, lote: LoteRef, rol: Rol, celda: number, forma: number): LoteRef {
  const destino = c.materia.nuevo(rol, celda, forma);
  c.materia.moverParte(lote, destino, TODO);
  c.materia.liberar(lote);
  return destino;
}

/** Asienta un lote propio con forma y masa como pieza de la obra, en su celda. */
export function colocarPieza(c: CtxLeyMateria, estructura: string, lote: LoteRef, celda: number): void {
  const s = c.mundo.structures.find(s => s.id === estructura);
  const obra = s && estadoObra(s);
  const p = s && (s.cells ?? [s]).find(p => celdaObra(c, p) === celda);
  if (!obra || !p || celda < 0 || !c.materia.propio(lote)) throw new Error('Pieza u obra fuera de su celda propia.');
  if (obra.piezas.some(pieza => pieza.lote === lote)) return;
  const vista = c.materia.vista(lote);
  if (!vista.forma || vista.masa <= 0 || !lotesEnObra(c, celda, Rol.Objeto).includes(lote)) {
    throw new Error('La pieza debe ser un lote con forma y masa en la celda de obra.');
  }
  obra.piezas.push({ x: p.x, y: p.y, lote: trasladarLoteObra(c, lote, Rol.Pieza, celda, vista.forma) });
  c.propio.marcar(c.terreno.chunkDe(celda), true);
}

/** Lotes de pieza propios de la estructura, escritos en `out`. */
export function piezasDe(c: CtxLeyMateria, estructura: string, out: LoteRef[]): LoteRef[] {
  const s = c.mundo.structures.find(s => s.id === estructura);
  out.length = 0;
  for (const { lote } of (s && estadoObra(s)?.piezas) ?? []) if (c.materia.propio(lote)) out.push(lote);
  return out;
}

/** Metros cuadrados que apoyan. Cero si el lote es líquido, gas, o no tiene dureza ni tenacidad. */
export function areaPortante(pieza: VistaLote): number {
  if (pieza.dureza <= 0 && pieza.tenacidad <= 0 || pieza.fase === 1 || pieza.fase === 2) return 0;
  return areaPortantePorForma(formaDeCodigo(pieza.forma), pieza.masa);
}

/** Cobertura, cobijo, volumen y calor de hogar, ponderados por el área portante. */
export function prestacionesDePiezas(piezas: Iterable<VistaLote>, celdas: number, areaCubierta = Infinity): Prestaciones {
  const r: Prestaciones = { masa: 0, sellado: 0, aislamiento: 0, dureza: 0, tenacidad: 0, cobertura: 0, cobijo: 0, volumen: 0, volumenSeco: 0, calor: 0 };
  let area = 0, volumen = 0, calor = 0;
  for (const v of piezas) {
    r.masa += v.masa;
    const soporte = areaPortante(v);
    if (!soporte) continue;
    area += soporte;
    r.sellado += soporte * v.sellado;
    r.aislamiento += soporte * v.aislamiento;
    r.dureza += soporte * v.dureza;
    r.tenacidad += soporte * v.tenacidad;
    const f = formaDeCodigo(v.forma);
    volumen += soporte * f.grueso * f.hueco * v.sellado;
    calor += soporte * v.dureza * Math.max(0, v.T - T_HOGAR_K);
  }
  if (!area || !celdas) return r;
  r.cobertura = Math.min(1, Math.min(area, areaCubierta) / (celdas * AREA_OBRA_M2));
  r.sellado /= area; r.aislamiento /= area; r.dureza /= area; r.tenacidad /= area;
  if (r.cobertura < COBERTURA_COBIJO) return r;
  r.cobijo = r.cobertura * r.sellado;
  r.volumen = volumen;
  r.volumenSeco = r.cobijo * celdas * AREA_OBRA_M2 * ALTURA_ACOPIO_M;
  r.calor = calor / area;
  return r;
}

/** Prestaciones de las piezas propias. En ruinas no hay cobijo, volumen ni calor. */
export function prestacionesObra(c: CtxLeyMateria, s: StructureView, piezas?: LoteVisible[]): Prestaciones {
  const obra = estadoObra(s);
  const vistas: VistaLote[] = [], areas = new Map<number, number>();
  for (const p of obra?.piezas ?? []) {
    const celda = celdaObra(c, p);
    if (celda < 0 || !c.materia.propio(p.lote)) continue;
    const v = c.materia.vista(p.lote);
    vistas.push(v);
    const aporte = areaPortante(v);
    areas.set(celda, Math.min(AREA_OBRA_M2, (areas.get(celda) ?? 0) + aporte));
    if (piezas && v.forma && v.masa > 0) {
      piezas.push({ x: p.x, y: p.y, rol: 'pieza', forma: v.forma, principal: v.principal, masa: v.masa, T: v.T, areaPortante: aporte });
    }
  }
  let cubierta = 0;
  for (const area of areas.values()) cubierta += area;
  const servicio = prestacionesDePiezas(vistas, s.cells?.length ?? 1, cubierta);
  if (obra?.enRuinas) servicio.cobijo = servicio.volumen = servicio.volumenSeco = servicio.calor = 0;
  return servicio;
}

/** Sellado, aislamiento, dureza, tenacidad y masa que presta la obra. */
export function servicioDe(c: CtxLeyMateria, estructura: string): Propiedades {
  const s = c.mundo.structures.find(s => s.id === estructura);
  const { masa, sellado, aislamiento, dureza, tenacidad } = s ? prestacionesObra(c, s) : prestacionesDePiezas([], 0);
  return { masa, sellado, aislamiento, dureza, tenacidad };
}

const densidad = (tipo: DepositoObra) => tipo === 'agua' ? DENSIDAD_AGUA_KG_M3 : DENSIDAD_GRANO_KG_M3;

/** Lote del depósito si sigue vivo y es propio; si no, −1. */
export function loteDepositoObra(c: CtxLeyMateria, s: StructureView, tipo: DepositoObra): LoteRef {
  const ref = estadoObra(s)?.[tipo] ?? -1;
  return c.materia.propio(ref) ? ref : -1;
}

/** Masa del depósito, en kg. */
export function stockObra(c: CtxLeyMateria, s: StructureView, tipo: DepositoObra): number {
  const ref = loteDepositoObra(c, s, tipo);
  return ref < 0 ? 0 : c.materia.vista(ref).masa;
}

/** El mismo aprovechamiento de la boca humana, sin la fibra estructural de las plantas. */
function esAlimento(c: CtxLeyMateria, esp: SustanciaId): boolean {
  return esp !== sustanciasDe(c).madera && provecho(c, plantillaHumana(c), esp) > 0;
}

/** Kilogramos comestibles del lote, sin la madera y sin un lote que ya tiene forma. */
export function masaComestibleObra(c: CtxLeyMateria, lote: LoteRef): number {
  if (!c.materia.propio(lote) || c.materia.vista(lote).forma) return 0;
  let mg = 0;
  for (const esp of especiesDe(c, lote)) {
    if (esAlimento(c, esp)) mg += c.materia.cuantos(lote, esp) * c.quimica.sustancia(esp).masa;
  }
  return mg / MG_POR_KG;
}

function moverKg(c: CtxLeyMateria, de: LoteRef, a: LoteRef, kg: number, tipo?: DepositoObra): number {
  const arena = c.materia;
  if (!(kg > 0)) return 0;
  if (tipo === 'agua') {
    const cuantos = Math.min(arena.vista(de).agua, Math.floor(kg / KG_POR_CUANTO_AGUA));
    return cuantos > 0 ? arena.moverParte(de, a, { parte: Parte.Agua, esp: 0, cuantos, kappa: null }) * KG_POR_CUANTO_AGUA : 0;
  }
  let ids = new Uint32Array(1);
  let n = arena.especies(de, ids);
  if (n > ids.length) n = arena.especies(de, ids = new Uint32Array(n));
  let movido = 0;
  for (const esp of ids.subarray(0, n)) {
    if (tipo === 'comida' && !esAlimento(c, esp)) continue;
    const masa = c.quimica.sustancia(esp).masa / MG_POR_KG;
    const redondear = tipo ? Math.floor : Math.ceil;
    const cuantos = Math.min(arena.cuantos(de, esp), redondear((kg - movido) / masa));
    if (cuantos > 0) movido += masa * arena.moverParte(de, a, { parte: Parte.Exacta, esp, cuantos, kappa: null });
  }
  return movido;
}

/** El llamador aporta un lote propio y alcanzable, con agua o alimento para su depósito. */
/** Mueve hasta `kg` de agua o alimento propio al depósito, sin pasar del volumen de la cubierta. Devuelve los kg movidos. */
export function depositarEnObra(c: CtxLeyMateria, s: StructureView, tipo: DepositoObra, de: LoteRef, kg: number): number {
  if (!Number.isFinite(kg) || kg <= 0 || !c.materia.propio(de)) return 0;
  const obra = estadoObra(s);
  const celda = celdaObra(c, s);
  if (!obra || celda < 0 || de === obra.agua || de === obra.comida || obra.piezas.some(p => p.lote === de)) return 0;
  if (tipo === 'comida' && c.materia.vista(de).forma) return 0;
  const servicio = prestacionesObra(c, s);
  const volumen = tipo === 'agua' ? servicio.volumen : servicio.volumenSeco;
  const hueco = volumen - stockObra(c, s, tipo) / densidad(tipo);
  if (hueco <= 0) return 0;
  if (obra[tipo] >= 0 && !c.materia.propio(obra[tipo])) return 0;
  const nuevo = obra[tipo] < 0;
  const destino = nuevo ? c.materia.nuevo(Rol.Objeto, celda, 0) : obra[tipo];
  const movido = moverKg(c, de, destino, Math.min(kg, hueco * densidad(tipo)), tipo);
  if (movido > 0) obra[tipo] = destino;
  else if (nuevo) c.materia.liberar(destino);
  return movido;
}

function pasoPieza(c: CtxLeyMateria, lote: LoteRef, celda: number, punto: Punto, cargaDeUso = 0, apoyada = false): void {
  const ctx: CtxPaso = { arena: c.materia, quimica: c.quimica, azar: () => c.azar() };
  rearmarMuestraReaccion(ctx, c.materia, () => c.tick);
  const entorno = lotesDeCelda(c, celda, { suelo: -1, agua: -1, vida: -1, aire: -1 });
  const vista = c.materia.vista(lote);
  const f = formaDeCodigo(vista.forma);
  pasoLote(ctx, lote, INTERVALO_ECOLOGIA_TICKS, kappaDeRol(Rol.Pieza));
  const g = CONDUCTANCIA_PIEZA_J_POR_K_TICK_M2 * f.largo * f.ancho * (1 - vista.aislamiento);
  const fuego = fuegoEn(c, celda);
  const caliente = fuego >= 0 ? fluirCalor(ctx, fuego, lote, g, INTERVALO_ECOLOGIA_TICKS) : 0;
  const ambiente = fluirCalor(ctx, lote, entorno.aire, g, INTERVALO_ECOLOGIA_TICKS);
  // Dilatación, intemperie y carga de uso desprenden materia con su calor al suelo de la propia celda.
  const termico = (Math.abs(caliente) + Math.abs(ambiente)) * FRACCION_FRACTURA_TERMICA;
  const humedad = c.terreno.campo('humedad')[celda];
  const abrasion = 1 / (1 + vista.dureza);
  const lluvia = exposicionClimatica(c.mundo, punto);
  // Una pieza asentada contra el terreno no flecta como una cubierta. La humedad penetra por su parte permeable.
  const exposicion = apoyada ? (1 - vista.sellado) * Math.max(0, (Number.isFinite(humedad) ? humedad : 0) + lluvia)
    : 1 + (Number.isFinite(humedad) ? humedad : 0) + lluvia;
  const intemperie = ABRASION_AMBIENTAL_J_M2_TICK * f.largo * f.ancho * INTERVALO_ECOLOGIA_TICKS
    * exposicion / (1 + vista.sellado);
  desprender(c.materia, c.quimica, lote, entorno.suelo, (termico + (intemperie + cargaDeUso) * abrasion) * (1 - vista.tenacidad), ctx.azar);
}

function retirarPiezaVacia(c: CtxLeyMateria, lote: LoteRef, celda: number): boolean {
  if (c.materia.vista(lote).masa > 0) return false;
  const { suelo } = lotesDeCelda(c, celda, { suelo: -1, agua: -1, vida: -1, aire: -1 });
  c.materia.moverParte(lote, suelo, TODO);
  c.materia.liberar(lote);
  return true;
}

function derramar(c: CtxLeyMateria, obra: EstadoObra, suelo: LoteRef, servicio: Prestaciones): void {
  for (const tipo of ['agua', 'comida'] as const) {
    const ref = obra[tipo];
    if (!c.materia.propio(ref)) continue;
    const masa = c.materia.vista(ref).masa;
    // Los granos ya depositados en el hueco de una pieza conservan ese espacio al reabrir un guardado.
    const capacidad = (tipo === 'agua' ? servicio.volumen : Math.max(servicio.volumenSeco, servicio.volumen)) * densidad(tipo);
    if (capacidad <= 0 || masa <= 0) {
      c.materia.moverParte(ref, suelo, TODO);
      c.materia.liberar(ref);
      obra[tipo] = -1;
      continue;
    }
    if (masa > capacidad) moverKg(c, ref, suelo, masa - capacidad);
  }
}

function pasoObra(c: CtxLeyMateria): void {
  if (c.tick % INTERVALO_ECOLOGIA_TICKS !== 0) return;
  const ocupadas = new Set<LoteRef>();
  let huerfanas: StructureView[] | undefined;
  for (const s of c.mundo.structures) {
    const obra = estadoObra(s);
    const celda = celdaObra(c, s);
    if (!obra || celda < 0) continue;
    // Una obra registrada sin pieza se retira: no hay nada que continuar ni que pagar.
    if (obraSinPieza(s, c)) { (huerfanas ??= []).push(s); continue; }
    const cargaDeUso = ABRASION_USO_J * (obra.usosPendientes ?? 0) / Math.max(1, obra.piezas.length);
    delete obra.usosPendientes;
    for (let i = obra.piezas.length - 1; i >= 0; i--) {
      const p = obra.piezas[i]!;
      const sitio = celdaObra(c, p);
      if (sitio < 0 || !c.materia.propio(p.lote)) continue;
      pasoPieza(c, p.lote, sitio, p, cargaDeUso);
      if (retirarPiezaVacia(c, p.lote, sitio)) obra.piezas.splice(i, 1);
      else ocupadas.add(p.lote);
      c.propio.marcar(c.terreno.chunkDe(sitio), true);
    }
    const servicio = prestacionesObra(c, s);
    s.condition = servicio.cobertura;
    if (obra.terminada && !obra.ampliando && !obra.enRuinas && servicio.cobertura < COBERTURA_COBIJO) {
      obra.enRuinas = true;
      c.mundo.inventionDynamics.ruins = (c.mundo.inventionDynamics.ruins ?? 0) + 1;
      c.suceso({ kind: 'invention', actors: [], x: s.x, y: s.y, source: 'simulation', text: `Se arruinó ${s.name.toLocaleLowerCase('es')}.`,
        cause: `La cobertura portante cayó al ${(servicio.cobertura * 100).toFixed(1)} %. Cesaron el abrigo y el almacenamiento.` });
    }
    const lluvia = servicio.volumen > 0 ? exposicionClimatica(c.mundo, s) : 0;
    if (obra.agua >= 0 || obra.comida >= 0 || lluvia > 0) {
      const { suelo, agua } = lotesDeCelda(c, celda, { suelo: -1, agua: -1, vida: -1, aire: -1 });
      derramar(c, obra, suelo, servicio);
      if (lluvia > 0) {
        c.mundo.inventionDynamics.waterCollected += depositarEnObra(c, s, 'agua', agua >= 0 ? agua : suelo,
          lluvia * FLUJO_CAPTACION_KG_M2_TICK * servicio.cobijo * (s.cells?.length ?? 1) * AREA_OBRA_M2 * INTERVALO_ECOLOGIA_TICKS);
      }
    }
  }
  if (huerfanas) for (const s of huerfanas) c.mundo.structures.splice(c.mundo.structures.indexOf(s), 1);
  for (const [chunk, celdas] of indiceCaminos(c)) for (const celda of celdas) {
    let queda = false;
    const punto = { x: c.terreno.paginaX[chunk]! * CHUNK_SIZE + (celda & 15),
      y: c.terreno.paginaY[chunk]! * CHUNK_SIZE + ((celda >> 4) & 15) };
    for (const l of lotesEnObra(c, celda, Rol.Pieza)) {
      if (!c.materia.propio(l) || ocupadas.has(l)) continue;
      pasoPieza(c, l, celda, punto, 0, true);
      queda = !retirarPiezaVacia(c, l, celda) || queda;
      c.propio.marcar(chunk, true);
    }
    if (!queda) celdas.delete(celda);
  }
}

const SELLO_IDS = new Uint32Array(16);
const SELLO_Q = new Float64Array(16);
/** Huella de las piezas ya colocadas. No recorre el mundo: solo los lotes de esta obra. */
export function selloObra(c: CtxLeyMateria, s: StructureView): string {
  const obra = estadoObra(s);
  if (!obra) return '';
  let sello = `${obra.piezas.length}:${obra.terminada}:${!!obra.enRuinas}:${obra.pendiente?.x},${obra.pendiente?.y}`;
  sello += `:${stockObra(c, s, 'agua')}:${stockObra(c, s, 'comida')}`;
  for (const celda of s.cells ?? []) sello += `|${celda.x},${celda.y}`;
  for (const p of obra.piezas) {
    if (!c.materia.propio(p.lote)) { sello += `|${p.lote}:ajeno`; continue; }
    const n = c.materia.especies(p.lote, SELLO_IDS, SELLO_Q);
    sello += `|${p.lote}@${p.x},${p.y}:${c.materia.calor(p.lote)}#${n}:`;
    for (let i = 0; i < n && i < SELLO_IDS.length; i++) sello += `${SELLO_IDS[i]}=${SELLO_Q[i]},`;
  }
  return sello;
}

/** Fase material explícita: qué celdas ya tienen pieza y cuáles siguen pendientes (la pendiente en curso incluida). */
export function faseObraDe(s: StructureView): StructureView['faseObra'] {
  const obra = estadoObra(s);
  if (!obra) return undefined;
  const colocadas = new Set(obra.piezas.map(p => `${p.x},${p.y}`));
  const pendientes: { x: number; y: number }[] = [];
  for (const cell of s.cells ?? [{ x: s.x, y: s.y }]) {
    if (!colocadas.has(`${cell.x},${cell.y}`)) pendientes.push({ x: cell.x, y: cell.y });
  }
  if (obra.pendiente && !colocadas.has(`${obra.pendiente.x},${obra.pendiente.y}`)
    && !pendientes.some(p => p.x === obra.pendiente!.x && p.y === obra.pendiente!.y)) {
    pendientes.push({ x: obra.pendiente.x, y: obra.pendiente.y });
  }
  const reparando = obra.terminada && !obra.ampliando && obra.pendiente;
  return { terminada: obra.terminada, pendientes, ...(obra.enRuinas ? { enRuinas: obra.enRuinas } : {}),
    ...(reparando ? { reparando: { x: reparando.x, y: reparando.y } } : {}) };
}

/** Vista lenta de una obra: las piezas reales de sus lotes. Sin obra material, la estructura cruda. */
export function vistaEstructuraLenta(c: CtxLeyMateria, s: StructureView, base = s): StructureView {
  const fase = faseObraDe(s);
  if (!fase) return base;
  const piezas: LoteVisible[] = [];
  const { cobertura, cobijo } = prestacionesObra(c, s, piezas);
  return { ...base, ...(s.cells && { cells: s.cells.map(({ x, y }) => ({ x, y })) }), piezas,
    faseObra: { ...fase, cobertura, cobijo }, water: stockObra(c, s, 'agua'), food: stockObra(c, s, 'comida') };
}

function comprobarObra(c: CtxLeyMateria): Violacion[] {
  const errores: Violacion[] = [], vistos = new Set<LoteRef>();
  for (const s of c.mundo.structures) {
    const obra = estadoObra(s);
    if (!obra) continue;
    const anotar = (detalle: string) => errores.push({ id: 't2-obra', gravedad: 'dura', tick: c.tick, detalle, contexto: { obra: s.id } });
    const planta = s.cells ?? [s];
    const ancla = celdaObra(c, s);
    const celdas = new Set(planta.map(p => celdaObra(c, p)));
    if (ancla < 0 || !celdas.has(ancla) || celdas.has(-1) || celdas.size !== planta.length
      || [...celdas].some(l => c.terreno.chunkDe(l) !== c.terreno.chunkDe(ancla))) anotar('Planta inválida para el chunk de la obra.');
    if (obra.pendiente && (!Number.isFinite(obra.pendiente.trabajoJ) || obra.pendiente.trabajoJ < 0
      || obra.pendiente.proceso && (obra.pendiente.proceso.lote !== obra.pendiente.lote
        || obra.pendiente.proceso.x !== obra.pendiente.x || obra.pendiente.proceso.y !== obra.pendiente.y))) {
      anotar('Proceso pendiente incoherente con su lote, celda o trabajo pagado.');
    }
    for (const [p, lote, rol] of [
      ...obra.piezas.map(p => [p, p.lote, Rol.Pieza] as const),
      ...(obra.pendiente ? [[obra.pendiente, obra.pendiente.lote, Rol.Objeto] as const] : []),
      ...([obra.agua, obra.comida].filter(ref => ref !== -1).map(ref => [s, ref, Rol.Objeto] as const)),
    ]) {
      const celda = celdaObra(c, p);
      if (vistos.has(lote) || celda < 0 || !celdas.has(celda) || !c.materia.propio(lote) || !lotesEnObra(c, celda, rol).includes(lote)) {
        anotar(`Referencia duplicada, ajena o fuera de su emplazamiento: ${lote}.`);
      } else if (rol === Rol.Pieza && !c.materia.vista(lote).forma) anotar(`Pieza sin forma: ${lote}.`);
      vistos.add(lote);
    }
  }
  return errores;
}

const caminosLocales = new WeakMap<CtxLey['mundo'], Map<number, Set<number>>>();
function indiceCaminos(c: CtxLey): Map<number, Set<number>> {
  let indice = caminosLocales.get(c.mundo);
  if (!indice) caminosLocales.set(c.mundo, indice = new Map());
  return indice;
}

/** La tesela tiene piezas sueltas anotadas como camino de este mundo. */
export function hayEmpedradoLocal(c: CtxLey, punto: Punto): boolean {
  const celda = celdaObra(c, punto);
  return celda >= 0 && (caminosLocales.get(c.mundo)?.get(c.terreno.chunkDe(celda))?.has(celda) ?? false);
}

/** Anota la celda como empedrado local de su chunk. */
export function registrarEmpedrado(c: CtxLey, celda: number): void {
  const chunk = c.terreno.chunkDe(celda), indice = indiceCaminos(c);
  let celdas = indice.get(chunk);
  if (!celdas) indice.set(chunk, celdas = new Set());
  celdas.add(celda);
}

function cargarEmpedrados(c: CtxLeyMateria, chunk: number): void {
  const x = c.terreno.paginaX[chunk]! * CHUNK_SIZE, y = c.terreno.paginaY[chunk]! * CHUNK_SIZE;
  const enObra = new Set(filtrarCerca(c.mundo.structures, { x, y }, CHUNK_SIZE,
    s => celdaObra(c, s) >= 0 && c.terreno.chunkDe(celdaObra(c, s)) === chunk).flatMap(s => estadoObra(s)?.piezas.map(p => p.lote) ?? []));
  for (let dy = 0; dy < CHUNK_SIZE; dy++) for (let dx = 0; dx < CHUNK_SIZE; dx++) {
    const celda = celdaObra(c, { x: x + dx, y: y + dy });
    if (celda >= 0 && lotesEnObra(c, celda, Rol.Pieza).some(l => !enObra.has(l))) registrarEmpedrado(c, celda);
  }
}

/** Unidad mineral con área portante y dureza, que no se oxida. */
export function esPiedraDeObra(c: CtxLeyMateria, vista: VistaLote): boolean {
  if (areaPortante(vista) <= 0 || vista.dureza <= 0) return false;
  const sustancia = c.quimica.sustancia(vista.principal);
  return sustancia.clase === ClaseSustancia.Unidad && sustancia.prop.qOxidacion <= 0;
}

function calidadPiedraCamino(vista: VistaLote): number {
  return areaPortante(vista) * vista.dureza / AREA_OBRA_M2;
}

/** Fracción de la tesela cubierta por piedra de obra, en [0, 1]. Cero en agua, cobijo o planta de obra. */
export function calidadEmpedrado(c: CtxLeyMateria, tesela: Tile): number {
  const celda = celdaObra(c, tesela);
  if (celda < 0 || tesela.terrain === 'water' || tesela.terrain === 'shelter') return 0;
  const lotes = lotesEnObra(c, celda, Rol.Pieza);
  if (!lotes.length || algunoCerca(c.mundo.structures, tesela, CHUNK_SIZE,
    s => !!estadoObra(s) && (s.cells ?? [s]).some(p => p.x === tesela.x && p.y === tesela.y))) return 0;
  let area = 0;
  for (const lote of lotes) if (c.materia.propio(lote)) {
    const v = c.materia.vista(lote);
    if (esPiedraDeObra(c, v)) area += calidadPiedraCamino(v);
  }
  return Math.min(1, area);
}

/** Fractura el empedrado con el trabajo de contacto, en julios, y suelta esa materia al suelo. */
export function desgastarEmpedrado(c: CtxLeyMateria, tesela: Tile, trabajoJ: number): void {
  const celda = celdaObra(c, tesela);
  if (!(trabajoJ > 0) || calidadEmpedrado(c, tesela) <= 0) return;
  const lotes = lotesEnObra(c, celda, Rol.Pieza);
  const { suelo } = lotesDeCelda(c, celda, { suelo: -1, agua: -1, vida: -1, aire: -1 });
  for (const l of lotes) {
    if (!c.materia.propio(l)) continue;
    const v = c.materia.vista(l);
    if (!esPiedraDeObra(c, v)) continue;
    // Solo la fracción del contacto que disipa la piedra puede fracturarla.
    const contacto = Math.min(areaPortante(v) / AREA_OBRA_M2, 1 / lotes.length);
    const golpe = trabajoJ * contacto * (1 - v.dureza) * (1 - v.tenacidad);
    desprender(c.materia, c.quimica, l, suelo, golpe, () => c.azar());
    retirarPiezaVacia(c, l, celda);
  }
  c.propio.marcar(c.terreno.chunkDe(celda), true);
}

function proyectarObra(c: CtxLeyMateria, vista: WorldView): void {
  if (!vista.structures) return;
  const obras = new Map(c.mundo.structures.map(s => [s.id, s]));
  // La proyección de terreno puede traer las estructuras vivas. Los kg visibles pertenecen a la vista.
  vista.structures = vista.structures.map(s => {
    const obra = obras.get(s.id);
    if (!obra) return s;
    return vistaEstructuraLenta(c, obra, s);
  });
}

/** Ley t2: envejece las piezas, derrama lo que no cabe, capta lluvia y proyecta la obra. */
export const leyObra: Ley = {
  id: 't2', interruptor: 'obra', sustituye: ['estructuras'],
  F0: c => {
    const pedidos = c.peticiones('lugar');
    if (!pedidos.length) return;
    const lugares = new Map(c.mundo.places.map(l => [l.id, l]));
    for (const bytes of pedidos) {
      const lugar = deserialize(bytes) as PlaceView;
      if (!lugares.has(lugar.id)) lugares.set(lugar.id, lugar);
    }
    c.publicarLugares([...lugares.values()]);
  },
  iniciar: c => {
    c.mundo.inventionDynamics.ruins ??= 0;
    for (const chunk of c.chunks) cargarEmpedrados(c as CtxLeyMateria, chunk);
  },
  alActivar: (c, chunk) => cargarEmpedrados(c as CtxLeyMateria, chunk),
  alRetirar: (c, chunk) => { indiceCaminos(c).delete(chunk); },
  F4: c => pasoObra(c as CtxLeyMateria),
  proyectar: {
    mundo: (c, vista) => proyectarObra(c as CtxLeyMateria, vista),
    tesela: (c, t, vista) => {
      const calidad = calidadEmpedrado(c as CtxLeyMateria, t);
      vista.paved = calidad > 0 ? calidad : undefined;
    },
  },
  comprobar: c => comprobarObra(c as CtxLeyMateria),
};
