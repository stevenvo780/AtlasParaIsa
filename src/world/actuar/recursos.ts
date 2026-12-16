/**
 * Comer, beber, forrajear y recoger: de teselas escalares o, con cuerpos, de lotes de materia (átomos y julios).
 * Incluye el trueque material en el mismo dueño (conservación de materia y calor).
 */
import { TICKS_PER_DAY, type World, type Person } from '../mundo/tipos.js';
import { clamp, distance } from '../mundo/geometria.js';
import { outcome } from '../decision/personas.js';
import { tileIsDesert } from '../decision/sentidos.js';
import { addEvent } from '../mundo/crear.js';
import type { Tile } from '../../shared/types.js';
import type { ResidentFastAccess } from '../soa/terreno.js';
import { count } from '../statistics.js';
import { guardarEnObra, takeFood, takeWater, BROKEN_CONDITION } from '../inventions.js';
import { assimilateFood, hydrateBody } from '../body.js';
import { HAMBRE_POR_UNIDAD, SED_POR_UNIDAD, SED_POR_PASO } from '../ecologia-constantes.js';
import { demographicTraits } from '../demography.js';
import { type WorldParams, paramsOf } from '../params.js';
import { WATER_QUANTA_PER_UNIT } from '../material-affordances.js';
import { drinkContainedWater, beginWaterPreparation } from '../technology-water.js';
import { useTool, recordTechnologyBenefit } from '../technology.js';
import { compoundToolBonus, performChemistryExperiment } from '../chemistry.js';
import { harvestMaterial } from '../ecosystem.js';
import { filtrarCerca } from '../indice-puntos.js';
import { marcarTesela } from '../soa/barrera-percepcion.js';
import { ley } from '../params.js';
import { ctxMateriaDe, ctxSi, refDeOrganismo, type CtxLeyMateria } from '../motor/acceso.js';
import { REF_NULA, slotDe } from '../motor/contratos.js';
import { extraerEscalar, hojasDeCeldaMaterial, lotesDeCelda, refrescarCeldaMaterial, rocaDe, sustanciasDe, type LotesCelda } from '../materia/ley-mundo.js';
import {
  MASA_ADULTA_HUMANA, aguaParaTejido, apetitoDeTejido, basalJ, beber, beberEnCelda, cargaKg, comerEnCelda,
  energiaAlimento, evaluadorAlimento, hambreDeTejido, ingerirSelecto, masaDe, masaLote, pagar, reservaJ, soltar,
  trasladarAlimento, type EvaluarAlimento,
} from '../materia/cuerpo.js';
import { Parte, Rol, nivelDeLote, type Cuerpo, type LoteRef, type VistaLote } from '../materia/tipos.js';
import { madurezDe } from '../cohesion.js';
import { desgastarUtil, especiesDe, utilPortatil, volumenLote } from '../materia/proceso.js';
import { formaDeCodigo } from '../../shared/materia.js';
import { DENSIDAD_AGUA_KG_M3, KG_POR_CUANTO_AGUA } from '../materia/piezas.js';
import { ErrorFatalMotor } from '../paralelo/barrera.js';
import { CAPACIDAD_ATOMO, RESERVA_OBJETIVO_J_KG } from '../../shared/naturaleza.js';

/** Umbral de existencias por debajo del cual forrajear se considera vacío. */
export const MIN_FORAGE_STOCK = 0.005;

/** Masa de alimento (unidades de tesela) que se intenta recoger al forrajear sin cuerpos. */
export const FORAGE_AMOUNT = 0.06;


/** Come de la tesela actual: cosecha biomasa, reserva una parte y asimila el resto. Con cuerpos, `comerConCuerpo`. */
export function eat(world: World, person: Person, current: Tile, currentCell: number, fast?: ResidentFastAccess): void {
  if (person.cuerpo && ley(world, 'cuerpos')) { comerConCuerpo(world, person, person.cuerpo, current); return; }
  const foodBefore = fast && currentCell >= 0 ? fast.foodArr[currentCell]! : current.food;
  let harvest = Math.min(foodBefore, 0.0035 * madurezEscalar(world, person));
  if (ley(world, 'materia')) {
    // La vista `food` la reescribe w tras el paso material de la página: restar del escalar no comería nada.
    harvest = extraerDeCelda(world, current, 'comida', harvest);
  } else {
    current.food = clamp(foodBefore - harvest);
    const vegBefore = fast && currentCell >= 0 ? fast.vegetationArr[currentCell]! : current.vegetation;
    current.vegetation = clamp(vegBefore - harvest * 0.1);
    marcarTesela(current);
  }
  count(world, 'foodHarvested', harvest);
  // La biomasa cosechada se reparte entre la comida de hoy y una reserva portátil acotada.
  const saved = Math.min(harvest * 0.25, 0.25 - person.inventory);
  person.inventory += saved;
  let consumed = harvest - saved;
  if(consumed<0.001 && person.hunger>0.2) consumed += takeFood(world,person,0.002);
  if (consumed < 0.001 && person.inventory > 0 && person.hunger > 0.2) {
    const carried = Math.min(person.inventory, 0.002);
    person.inventory -= carried; consumed += carried;
  }
  assimilateFood(person, consumed, { hungerPerUnit: HAMBRE_POR_UNIDAD, energyPerUnit: 1.2 });
  if (consumed > 0 && world.tick - person.lastOutcome >= 30) outcome(world, person, 'eat', consumed * 30);
  if (person.hunger < 0.12) person.decisionAt = world.tick + 1;
}


/** Bebe de agua local y, si falta, de lo contenido. Con cuerpos, `beberConCuerpo`. */
export function drink(world: World, person: Person, current: Tile, currentCell: number, fast: ResidentFastAccess | undefined, physiology: ReturnType<typeof demographicTraits>, params: WorldParams): void {
  if (person.cuerpo && ley(world, 'cuerpos')) { beberConCuerpo(world, person, person.cuerpo, current); return; }
  const needed = Math.min(0.006, person.thirst / SED_POR_UNIDAD);
  const ambient = takeWater(world, person, needed);
  hydrateBody(person, ambient);
  if (ambient > 0 && params.agua.memoria < 1) person.waterMemory = { x: person.x, y: person.y };
  const remaining = Math.max(0, Math.floor((needed - ambient) * WATER_QUANTA_PER_UNIT));
  const contained = remaining > 0 ? drinkContainedWater(world, person, remaining) / WATER_QUANTA_PER_UNIT : 0;
  const water = contained + ambient;
  count(world, 'waterConsumed', water);
  if (water > 0 && world.tick - person.lastOutcome >= 30) outcome(world, person, 'drink', water * 20);
  if (person.thirst < 0.12) {
    if (person.command?.order === 'drink') { person.command = null; person.controlMode = 'auto'; }
    person.decisionAt = world.tick + 1;
    if (ambient > 0 && !person.command && beginWaterPreparation(world, person,
      (SED_POR_PASO + (tileIsDesert(current, currentCell, fast) ? 0.0002 : 0)) * physiology.waterDemand)) {
      person.reason = 'Ya bebió de la fuente local; prepara una reserva útil para cuando se aleje.';
    }
  }
}


/** Recoge madera o piedra de la tesela, acotado a la capacidad de carga. Con obra, `recogerACuestas`. */
export function gatherResources(world: World, person: Person, tile: Tile): boolean {
  const cuerpo = ley(world, 'cuerpos') ? person.cuerpo : undefined;
  if (cuerpo && ley(world, 'obra')) return recogerACuestas(world, person, cuerpo, tile);
  let espacio: number | undefined;
  if (cuerpo) {
    const c = ctxMateriaDe(world);
    espacio = (masaDe(c, cuerpo) * Math.min(CARGA_MASA, CARGA_VOLUMEN) - cargaKg(c, person.carga ?? [])) / KG_POR_UNIDAD_MATERIAL
      - person.materials.wood - person.materials.stone;
  }
  let success = false;
  const preferred = person.materials.wood < 6 ? 'wood' : 'stone';
  for (const material of [preferred, preferred === 'wood' ? 'stone' : 'wood'] as const) {
    const available = tile[material] ?? 0;
    const capacity = espacio ?? (material === 'wood' ? 12 : 8) - person.materials[material];
    if (available < 1 || capacity <= 0) continue;
    const baseline=Math.min(1,capacity,available);
    const receipt=capacity>1&&available>1 ? useTool(world,person,material==='wood'?'cutting':'abrasion') : undefined;
    const chemBonus = paramsOf(world).quimica.emergente ? compoundToolBonus(person.compounds, material === 'wood' ? 'cutting' : 'abrasion') : 0;
    const amount = harvestMaterial(tile, material, Math.min(capacity,1+(receipt?.power??0)+chemBonus));
    person.materials[material] += amount; count(world, material === 'wood' ? 'woodGathered' : 'stoneGathered', amount);
    recordTechnologyBenefit(world,person,receipt,amount-baseline); success = amount > 0;
    if (success && paramsOf(world).quimica.emergente && (person.compounds?.length ?? 0) < 5 && (world.tick + Math.abs(person.x * 7 + person.y * 13)) % 2 === 0) {
      const nearbyChem = filtrarCerca(world.structures, person, 4, s => distance(person, s) <= 3 && s.condition > BROKEN_CONDITION && (!s.site || !!s.site.expansion));
      const chem = performChemistryExperiment(world, person, tile, nearbyChem);
      if (chem?.isNew) addEvent(world, { kind: 'invention', actors: [person.id], x: person.x, y: person.y, source: 'simulation', text: `${person.name} obtuvo ${chem.formula.name} (T${chem.temperatureTier}).`, cause: `Extracción y proceso químico local (${chem.operator}) desde la geología del lugar.` });
    }
    break;
  }
  return success;
}


/** Guarda alimento de la tesela en el inventario. Con cuerpos, `forrajearACuestas`. */
export function forageFood(world: World, person: Person, tile: Tile): boolean {
  if (person.cuerpo && ley(world, 'cuerpos')) return forrajearACuestas(world, person, person.cuerpo, tile);
  let success = false;
  const foodBefore = tile.food;
  let harvested = Math.min(foodBefore, FORAGE_AMOUNT * madurezEscalar(world, person), Math.max(0, 0.25 - person.inventory));
  if (ley(world, 'materia')) harvested = extraerDeCelda(world, tile, 'comida', harvested);
  else {
    tile.food = clamp(foodBefore - harvested);
    tile.vegetation = clamp(tile.vegetation - harvested * 0.1);
    marcarTesela(tile);
  }
  person.inventory += harvested;
  count(world, 'foodHarvested', harvested);
  success = harvested > 0;
  return success;
}


// ── V23: comer, beber y recoger sobre la materia ─────────────────────────────────────────────────────────

import type { TotalV23 } from '../totales-v23.js';

// Constantes físicas: viven en shared/naturaleza.ts (integrador) y se reexportan aquí.
import { BOCADO_KG, CARGA_MASA, CARGA_VOLUMEN, DENSIDAD_CUERPO, EXPONENTE_BOCADO, FORRAJEO_KG, KAPPA0, KG_POR_UNIDAD_MATERIAL, SORBO_KG, TRABAJO_J_TICK, T_CUERPO } from '../../shared/naturaleza.js';
export { BOCADO_KG, EXPONENTE_BOCADO, FORRAJEO_KG, KG_POR_UNIDAD_MATERIAL, SORBO_KG };

/** Contadores de `world.totals` que lee el laboratorio (kg acumulados en la vida del mundo). */
export const TOTAL_DIETA_KG: TotalV23 = 'v23DietaKg';
export const TOTAL_DIETA_FAUNA_KG: TotalV23 = 'v23DietaFaunaKg';
export const TOTAL_CAZA_KG: TotalV23 = 'v23CazaKg';
export const TOTAL_BEBIDA_KG: TotalV23 = 'v23BebidaKg';
export const TOTAL_FORRAJEO_KG: TotalV23 = 'v23ForrajeoKg';
export const TOTAL_RECOGIDA_KG: TotalV23 = 'v23RecogidaKg';
/** Σ por persona y tick de la carga a cuestas y de la masa corporal: su cociente es la carga media sobre la masa. */
export const TOTAL_CARGA_KG_TICK: TotalV23 = 'v23CargaKgTick';
export const TOTAL_MASA_KG_TICK: TotalV23 = 'v23MasaKgTick';

/** Acumula un total de laboratorio en `world.totals` si la cantidad es positiva. */
export function contar(world: World, clave: string, cantidad: number): void {
  if (!(cantidad > 0)) return;
  world.totals[clave] = (world.totals[clave] ?? 0) + cantidad;
}

const celdaVacia = (): LotesCelda => ({ suelo: REF_NULA, agua: REF_NULA, vida: REF_NULA, aire: REF_NULA });
const lotesCelda = celdaVacia();
const MG_A_KG = 1e-6;
let lotesTmp = new Float64Array(8);

/** ¿Es la celda de este dueño? Lo ajeno solo se toca por intento. */
export const celdaEsPropia = (c: CtxLeyMateria, celda: number): boolean =>
  celda >= 0 && c.terreno.duenoChunk[c.terreno.chunkDe(celda)] === c.hilo;

function listarCadaveres(c: CtxLeyMateria, celda: number): number {
  const n = c.materia.lotes(celda, Rol.Cadaver, lotesTmp);
  if (n > lotesTmp.length) c.materia.lotes(celda, Rol.Cadaver, lotesTmp = new Float64Array(n));
  return n;
}

/** Rendimiento de alimento en la arena del dueño. El evaluador por defecto mide J. */
export function comidaEnCelda(c: CtxLeyMateria, cuerpo: Cuerpo, punto: { x: number; y: number }, kg: number,
  celda = c.terreno.celda(punto.x, punto.y), evaluar: EvaluarAlimento = (l, kg) => energiaAlimento(c, cuerpo, l, kg)): number {
  if (!celdaEsPropia(c, celda)) return 0;
  const vida = lotesDeCelda(c, celda, lotesCelda).vida;
  let aporte = vida >= 0 ? evaluar(vida, kg) : 0;
  const cadaveres = listarCadaveres(c, celda);
  const lotes = lotesTmp;
  for (let i = 0; i < cadaveres; i++) aporte += evaluar(lotes[i]!, kg);
  return aporte;
}

/** El tejido puede orientar la dieta mientras quede al menos un día de mantenimiento. */
export function nutrientePrioritario(tejido: ReturnType<typeof hambreDeTejido>, hambre: number, reserva: number,
  masa: number, mantenimiento: number) {
  return tejido.apetito > hambre && Math.min(reserva, (1 - hambre) * RESERVA_OBJETIVO_J_KG * masa) >= mantenimiento
    ? tejido.nutriente : null;
}

/** Sin cuerpos, n pide que una cría coma y forrajee en proporción a su madurez. Con cuerpos lo da la masa del cuerpo. */
function madurezEscalar(world: World, person: Person): number {
  return ley(world, 'natalidad') ? Math.max(0, madurezDe(world, person)) : 1;
}

/** Cuánto traga este cuerpo frente a un adulto: (masa / masa adulta)^0,75. */
export function escalaBocado(c: CtxLeyMateria, cuerpo: Cuerpo): number {
  const masa = masaDe(c, cuerpo);
  return masa > 0 ? (masa / MASA_ADULTA_HUMANA) ** EXPONENTE_BOCADO : 0;
}

/** Con materia y cuerpos aún escalares: lo que sale de la tesela va al sumidero declarado de w. */
function extraerDeCelda(world: World, tile: Tile, recurso: 'comida' | 'agua', cantidad: number): number {
  if (!(cantidad > 0)) return 0;
  const c = ctxMateriaDe(world), celda = c.terreno.celda(tile.x, tile.y);
  if (!celdaEsPropia(c, celda)) return 0;
  return extraerEscalar(c, celda, recurso, cantidad);
}

/** Lotes de carne que esta persona lleva desde una caza o un cadáver: lo que come de ellos cuenta como dieta de fauna. */
const carneACuestas = new WeakMap<Person, Set<LoteRef>>();
/** Marca un lote de la carga como carne cazada (cuenta en la dieta de fauna). */
export function marcarCarne(person: Person, lote: LoteRef): void {
  let s = carneACuestas.get(person);
  if (!s) carneACuestas.set(person, s = new Set());
  s.add(lote);
}
/** Quita la marca de carne cazada de un lote de la carga. */
export function desmarcarCarne(person: Person, lote: LoteRef): void {
  const s = carneACuestas.get(person);
  if (!s) return;
  s.delete(lote);
  if (s.size === 0) carneACuestas.delete(person);
}

/** Come hasta `kg` de los lotes de la carga; suelta en la celda lo que, tras comer de ello, ya no da nada. */
export function comerDeCarga(c: CtxLeyMateria, person: Person, cuerpo: Cuerpo, kg: number, celda: number,
  acepta?: (lote: LoteRef, kg: number) => boolean, topeEstricto = false): { kg: number; fauna: number } {
  const carga = person.carga, carne = carneACuestas.get(person);
  let comido = 0, fauna = 0;
  if (!carga?.length || !(kg > 0)) return { kg: 0, fauna: 0 };
  const fosforo = hambreDeTejido(c, cuerpo).nutriente === 'P' ? evaluadorAlimento(c, cuerpo, 'P') : undefined;
  const sirve = (lote: LoteRef, kg: number) => energiaAlimento(c, cuerpo, lote, kg) > 0 || (fosforo?.(lote, kg) ?? 0) > 0;
  for (let i = carga.length - 1; i >= 0 && comido < kg; i--) {
    const lote = carga[i]!;
    const restante = kg - comido;
    if (!c.materia.propio(lote) || !(acepta ?? sirve)(lote, restante)) continue;
    const k = ingerirSelecto(c, cuerpo, lote, restante, topeEstricto);
    if (!(k > 0)) continue;
    comido += k;
    if (carne?.has(lote)) fauna += k;
    const queda = c.materia.vista(lote);
    if (queda.masa <= 0 && c.materia.calor(lote) === 0) { c.materia.liberar(lote); carga.splice(i, 1); carne?.delete(lote); }
    else if (!sirve(lote, Infinity) && celda >= 0) { soltar(c, lote, celda); carga.splice(i, 1); carne?.delete(lote); }
  }
  return { kg: comido, fauna };
}

function comerFuentes(c: CtxLeyMateria, person: Person, cuerpo: Cuerpo, celda: number, kg: number,
  acepta?: (lote: LoteRef, kg: number) => boolean, topeEstricto = false): { kg: number; fauna: number } {
  let comido = 0, fauna = 0;
  if (celdaEsPropia(c, celda)) {
    const cadaveres = listarCadaveres(c, celda);
    for (const lote of lotesTmp.subarray(0, cadaveres)) {
      const restante = kg - comido;
      if (!(restante > 0)) break;
      if (acepta && !acepta(lote, restante)) continue;
      const cantidad = ingerirSelecto(c, cuerpo, lote, restante, topeEstricto);
      comido += cantidad; fauna += cantidad;
    }
    if (comido < kg) {
      const restante = kg - comido;
      const vida = acepta ? lotesDeCelda(c, celda, lotesCelda).vida : REF_NULA;
      if (!acepta || (vida >= 0 && acepta(vida, restante))) comido += comerEnCelda(c, cuerpo, celda, restante, topeEstricto);
    }
  }
  if (comido < kg && ley(c.mundo, 'obra')) comido += takeFood(c.mundo, person, kg - comido, acepta, topeEstricto);
  if (comido < kg) {
    const r = comerDeCarga(c, person, cuerpo, kg - comido, celda, acepta, topeEstricto);
    comido += r.kg; fauna += r.fauna;
  }
  return { kg: comido, fauna };
}

/**
 * El bocado comparte un presupuesto entre cadáveres, vegetación, depósitos y carga. Con demanda de tejido,
 * primero come de las fuentes que aportan el limitante si la reserva lo permite, o combustible si falta.
 * Después se aplica el orden habitual a la masa que queda.
 */
export function comerConCuerpo(world: World, person: Person, cuerpo: Cuerpo, current: Tile): number {
  const c = ctxMateriaDe(world), celda = c.terreno.celda(current.x, current.y);
  const bocado = BOCADO_KG * escalaBocado(c, cuerpo);
  const tejido = hambreDeTejido(c, cuerpo), hambre = person.hunger;
  const nutriente = tejido.nutriente && tejido.apetito > hambre
    ? nutrientePrioritario(tejido, hambre, reservaJ(c, cuerpo), masaLote(c, cuerpo.tejido), basalJ(c, cuerpo, 1) * TICKS_PER_DAY)
    : null;
  let comido = 0, fauna = 0;
  if (tejido.nutriente) {
    const evaluar = evaluadorAlimento(c, cuerpo, nutriente ?? 'reserva');
    const prioritario = comerFuentes(c, person, cuerpo, celda, bocado, (lote, kg) =>
      evaluar(lote, kg) > 0 && (!nutriente || hambreDeTejido(c, cuerpo).nutriente === nutriente), true);
    comido = prioritario.kg; fauna = prioritario.fauna;
  }
  if (comido < bocado) {
    const resto = comerFuentes(c, person, cuerpo, celda, bocado - comido, undefined, comido > 0);
    comido += resto.kg; fauna += resto.fauna;
  }
  contar(world, TOTAL_DIETA_KG, comido); contar(world, TOTAL_DIETA_FAUNA_KG, fauna);
  if (comido > 0 && world.tick - person.lastOutcome >= 30) outcome(world, person, 'eat', comido / bocado);
  if ((person.hunger < 0.12 && apetitoDeTejido(c, cuerpo) < 0.12)
    || (!(comido > 0) && distance(person, person.target) < 0.5)) person.decisionAt = world.tick + 1;
  return comido;
}

/** Beber con cuerpo: de la charca de la celda propia (y, con obra, de una cisterna) y de lo que lleva con agua. */
export function beberConCuerpo(world: World, person: Person, cuerpo: Cuerpo, current: Tile): number {
  const c = ctxMateriaDe(world), celda = c.terreno.celda(current.x, current.y);
  const falta = person.thirst < 0.12 ? aguaParaTejido(c, cuerpo) : 0;
  const normal = SORBO_KG * escalaBocado(c, cuerpo);
  const sorbo = person.thirst > 0 ? normal : Math.min(normal, falta);
  let bebido = 0;
  if (ley(world, 'obra')) bebido = takeWater(world, person, sorbo);
  else if (celdaEsPropia(c, celda)) bebido = beberEnCelda(c, cuerpo, celda, sorbo);
  if (bebido > 0 && person.thirst < 0.12 && !person.command && ley(world, 'tecnica') && celdaEsPropia(c, celda)) {
    guardarAguaPortatil(c, person, cuerpo, celda, normal);
  }
  const carga = person.carga;
  for (let i = 0; carga && i < carga.length && bebido < sorbo; i++) {
    const lote = carga[i]!;
    if (c.materia.propio(lote) && c.materia.vista(lote).agua > 0) bebido += beber(c, cuerpo, lote, sorbo - bebido);
  }
  if (bebido > 0 && ley(world, 'materia') && paramsOf(world).agua.memoria < 1) person.waterMemory = { x: person.x, y: person.y };
  contar(world, TOTAL_BEBIDA_KG, bebido);
  if (bebido > 0 && world.tick - person.lastOutcome >= 30) outcome(world, person, 'drink', bebido / sorbo);
  if ((person.thirst < 0.12 && (falta <= bebido || person.command?.order === 'drink')) || !(bebido > 0)) {
    if (person.command?.order === 'drink') { person.command = null; person.controlMode = 'auto'; }
    person.decisionAt = world.tick + 1;
  }
  return bebido;
}

/** Llena una vasija a cuestas con agua de la charca local, pagando el trabajo de manipular el sorbo. */
function guardarAguaPortatil(c: CtxLeyMateria, person: Person, cuerpo: Cuerpo, celda: number, kg: number): void {
  const agua = lotesDeCelda(c, celda, lotesCelda).agua, { H2O } = sustanciasDe(c);
  if (agua < 0) return;
  const libre = Math.max(0, masaDe(c, cuerpo) * CARGA_MASA - cargaKg(c, person.carga ?? []));
  const disponible = Math.min(c.materia.cuantos(agua, H2O), Math.floor(Math.min(kg, libre) / KG_POR_CUANTO_AGUA));
  if (disponible < 1) return;
  for (const lote of person.carga ?? []) {
    if (!c.materia.propio(lote)) continue;
    const v = c.materia.vista(lote), f = formaDeCodigo(v.forma);
    const capacidad = Math.floor(f.largo * f.ancho * f.grueso * f.hueco * v.sellado * DENSIDAD_AGUA_KG_M3 / KG_POR_CUANTO_AGUA);
    const quiere = Math.min(disponible, capacidad - v.agua);
    if (quiere < 1) continue;
    const coste = Math.ceil(TRABAJO_J_TICK * quiere * KG_POR_CUANTO_AGUA / kg);
    const cuantos = Math.floor(quiere * pagar(c, cuerpo, coste) / coste);
    c.materia.moverParte(agua, lote, { parte: Parte.Exacta, esp: H2O, cuantos, kappa: null });
    return;
  }
}

/** Forrajear con cuerpo: lo digerible de la vegetación de la celda propia pasa a un lote a cuestas (`Person.carga`). */
export function forrajearACuestas(world: World, person: Person, cuerpo: Cuerpo, tile: Tile): boolean {
  const c = ctxMateriaDe(world), celda = c.terreno.celda(tile.x, tile.y);
  if (!celdaEsPropia(c, celda)) return false;
  const vida = lotesDeCelda(c, celda, lotesCelda).vida;
  if (vida < 0) return false;
  const lote = c.materia.nuevo(Rol.Objeto, -1, 0);
  const hojasAntes = hojasDeCeldaMaterial(c, celda, vida);
  const kg = trasladarAlimento(c, cuerpo, vida, lote, FORRAJEO_KG * escalaBocado(c, cuerpo));
  if (!(kg > 0)) { if (c.materia.calor(lote) === 0) c.materia.liberar(lote); else soltar(c, lote, celda); return false; }
  refrescarCeldaMaterial(c, celda, hojasAntes);
  (person.carga ??= []).push(lote);
  if (ley(world, 'obra') && person.hunger < 0.5) guardarEnObra(c, person, 'comida', lote, kg);
  contar(world, TOTAL_FORRAJEO_KG, kg);
  return true;
}

/** Con obra, recoger madera (del tronco de la vegetación) o piedra (de la roca latente) deja un lote a cuestas. */
export function recogerACuestas(world: World, person: Person, cuerpo: Cuerpo, tile: Tile): boolean {
  const c = ctxMateriaDe(world), celda = c.terreno.celda(tile.x, tile.y);
  if (!celdaEsPropia(c, celda)) return false;
  vistaMateriales(c, person);
  const S = sustanciasDe(c), carga = (person.carga ??= []);
  const preferido = person.materials.wood < 1 ? 'wood' : 'stone';
  for (const material of [preferido, preferido === 'wood' ? 'stone' : 'wood'] as const) {
    const util = utilPortatil(c, person, material === 'wood' ? 'corte' : 'abrasion');
    const kg = KG_POR_UNIDAD_MATERIAL * (1 + (util?.potencia ?? 0)) * escalaBocado(c, cuerpo);
    let lote: LoteRef = REF_NULA;
    let hojasAntes: number | undefined;
    if (material === 'stone') lote = rocaDe(c, celda, kg, 'carga');
    else {
      const vida = lotesDeCelda(c, celda, lotesCelda).vida;
      if (vida >= 0) {
        hojasAntes = hojasDeCeldaMaterial(c, celda, vida);
        lote = c.materia.nuevo(Rol.Objeto, -1, 0);
        const cuantos = Math.ceil(kg / (c.quimica.sustancia(S.madera).masa * MG_A_KG));
        if (!(c.materia.moverParte(vida, lote, { parte: Parte.Exacta, esp: S.madera, cuantos, kappa: null }) > 0)) {
          c.materia.liberar(lote); lote = REF_NULA;
        }
      }
    }
    if (lote === REF_NULA) continue;
    const masa = c.materia.vista(lote).masa;
    carga.push(lote);
    contar(world, TOTAL_RECOGIDA_KG, masa);
    count(world, material === 'wood' ? 'woodGathered' : 'stoneGathered', masa / KG_POR_UNIDAD_MATERIAL);
    if (util) desgastarUtil(c, person, util, TRABAJO_J_TICK);
    vistaMateriales(c, person);
    if (material === 'wood') refrescarCeldaMaterial(c, celda, hojasAntes);
    marcarTesela(tile);
    return true;
  }
  return false;
}

/** Madera en bruto y piedra a cuestas, en unidades de `KG_POR_UNIDAD_MATERIAL`. */
export function vistaMateriales(c: CtxLeyMateria, person: Person): void {
  const S = sustanciasDe(c);
  let madera = 0, piedra = 0;
  for (const lote of person.carga ?? []) {
    if (!c.materia.propio(lote)) continue;
    const v = c.materia.vista(lote);
    if (v.forma === 0 && v.principal === S.madera) madera += c.materia.cuantos(lote, S.madera);
    else if (v.principal === S.SiO2 || v.principal === S.CaCO3 || v.principal === S.Fe2O3) piedra += v.masa;
  }
  person.materials.wood = madera * c.quimica.sustancia(S.madera).masa * MG_A_KG / KG_POR_UNIDAD_MATERIAL;
  person.materials.stone = piedra / KG_POR_UNIDAD_MATERIAL;
}

// ── Trueque físico entre dos personas de un mismo dueño (V23/V36, `v23.tecnica`/`v23.obra`) ──────────────────────

/** ¿Es `lote` carne que `person` lleva desde una caza o recibida de carne cazada? */
export function esCarneACuestas(person: Person, lote: LoteRef): boolean { return carneACuestas.get(person)?.has(lote) === true; }

/** Clase de bien que una pierna de trueque entrega. */
export type TipoTrueque = 'wood' | 'stone' | 'tool' | 'food';
/** `conteoForma` y `utiles` cuentan TODA la carga viva con forma (también un recipiente con agua o comida dentro); `lotes.tool`
 * y `formaDe`, solo los útiles que se pueden dar como material; `lotes.food` y `comidaKg`, solo lotes comestibles portátiles sin forma. */
export interface InventarioTrueque {
  madera: number;
  piedra: number;
  comidaKg: number;
  hambre: number;
  lotes: Record<TipoTrueque, LoteRef[]>;
  conteoForma: Map<number, number>;
  utiles: number;
  formaDe: Map<LoteRef, number>;
}
export interface PiernaTrueque { tipo: TipoTrueque; lote: LoteRef }
/** `litros`: lo que ocupa lo que ENTRA al otro; `liberaLitros`: lo que deja de ocupar en quien lo da (el lote origen antes
 * menos lo que le queda de él, ambos a su T real). */
export interface MedidaPierna { entero: boolean; esp: number; cuantos: number; kg: number; litros: number; liberaLitros: number }
interface PropuestaTrueque { deA: PiernaTrueque; deB: PiernaTrueque; mA: MedidaPierna; mB: MedidaPierna }
export interface CargaTrueque { kg: number; volumen: number; masaCorporal: number }
interface ResumenTrueque {
  inventario: InventarioTrueque;
  carga?: CargaTrueque;
  medidas?: Map<LoteRef, Partial<Record<TipoTrueque, MedidaPierna>>>;
}
interface SesionTrueque {
  dueno: CtxLeyMateria;
  tick: number;
  personas: Map<Person, ResumenTrueque>;
}
const sesionesTrueque = new WeakMap<World, SesionTrueque>();
const ofertasPendientes = new WeakMap<Person, number>();

/** Precinta a esta persona como ofertante de trueque en este tick. */
export function marcarTruequePendiente(p: Person, tick: number): void { ofertasPendientes.set(p, tick); }
/** ¿Esta persona tiene una oferta de trueque abierta en este tick? */
export function truequePendiente(p: Person, tick: number): boolean { return ofertasPendientes.get(p) === tick; }

/** Cuántos ticks tienen que pasar entre dos trueques de la misma persona (como `evaluateCooperation` con la suya). */
export const ENFRIAMIENTO_TRUEQUE = 30;
const KAPPA_DIGESTIVA = [KAPPA0, KAPPA0, KAPPA0, KAPPA0] as const;
const digeribles = new WeakMap<object, Map<number, boolean>>();

/** ¿Es `esp` una sustancia que el cuerpo humano oxida (digiere) a κ base? La misma pregunta que la arena hace para
 * `VistaLote.digerible`, pero por especie: así un lote mezclado no se cuela porque predomine la madera. */
function especieDigerible(c: CtxLeyMateria, esp: number): boolean {
  let cache = digeribles.get(c.quimica);
  if (!cache) digeribles.set(c.quimica, cache = new Map());
  let d = cache.get(esp);
  if (d === undefined) {
    const r = c.quimica.reaccion(esp, sustanciasDe(c).O2, nivelDeLote(T_CUERPO, KAPPA_DIGESTIVA));
    cache.set(esp, d = !!r && r.dH < 0);
  }
  return d;
}

/** Material puro de trueque: sin agua y sin ninguna especie digerible salvo la madera (la celulosa es material). Un
 * lote con grasa, lípido o cualquier alimento mezclado NO pasa aunque predomine la madera. */
function esMaterialDeTrueque(c: CtxLeyMateria, lote: LoteRef): boolean {
  const S = sustanciasDe(c), ids = especiesDe(c, lote);
  for (const id of ids) if (id === S.H2O || (id !== S.madera && especieDigerible(c, id))) return false;
  return true;
}

const FRACCION_DIGERIBLE_MIN = 0.15;
const RACION_TRUEQUE_COMIDA_KG = 1.0;
const TOPE_COMIDA_ENTERA_KG = 2.5;
const EPS_UNIDAD = 1e-4;
const UMBRAL_EXCEDENTE_MATERIAL = 1.0 - EPS_UNIDAD;
const UMBRAL_FALTA_MATERIAL = 0.5 - EPS_UNIDAD;
const MEDIA_UNIDAD_MATERIAL_KG = 0.5 * KG_POR_UNIDAD_MATERIAL;
const UMBRAL_UNIDAD_ENTERA_KG = 1.5 * KG_POR_UNIDAD_MATERIAL;
const PORCION_PREFERIDA_COMIDA_KG = 0.2;

/** Alimento portátil seguro para trueque: sin forma (`forma === 0`), sin madera ni piedra mezclada, con materia
 * digerible real (al menos 15 % de su masa, lo que admite tanto alimento seco como carne/fruta fresca con agua tisular,
 * y excluye agua pura o trazas). Devuelve además si es entregable sin separar especies sin coste (mono-especie o compuesto ≤ 2,5 kg). */
function clasificarAlimentoDeTrueque(c: CtxLeyMateria, lote: LoteRef, v: VistaLote): { esAlimento: boolean; entregable: boolean } {
  if (v.forma !== 0 || !(v.masa > 0)) return { esAlimento: false, entregable: false };
  const S = sustanciasDe(c), ids = especiesDe(c, lote);
  let masaDigerible = 0;
  for (const id of ids) {
    if (id === S.madera || id === S.SiO2 || id === S.CaCO3 || id === S.Fe2O3) return { esAlimento: false, entregable: false };
    if (especieDigerible(c, id)) {
      masaDigerible += c.materia.cuantos(lote, id) * c.quimica.sustancia(id).masa * MG_A_KG;
    }
  }
  const esAlimento = masaDigerible > 0 && masaDigerible >= v.masa * FRACCION_DIGERIBLE_MIN;
  return { esAlimento, entregable: esAlimento && (ids.length <= 1 || v.masa <= TOPE_COMIDA_ENTERA_KG) };
}

/** Defensa adicional: si tras un traslado parcial un lote marcado como carne dejara de ser alimento, retira la marca. */
export function depurarMarcaCarne(c: CtxLeyMateria, person: Person, lote: LoteRef): void {
  if (!esCarneACuestas(person, lote)) return;
  if (!c.materia.propio(lote)) { desmarcarCarne(person, lote); return; }
  const v = c.materia.vista(lote);
  if (!clasificarAlimentoDeTrueque(c, lote, v).esAlimento) desmarcarCarne(person, lote);
}

function especieComidaPrincipal(c: CtxLeyMateria, lote: LoteRef, ids: Iterable<number>): number {
  const S = sustanciasDe(c);
  let mejor = -1, mejorMasa = 0;
  for (const id of ids) {
    if (id === S.madera || !especieDigerible(c, id)) continue;
    const masa = c.materia.cuantos(lote, id) * c.quimica.sustancia(id).masa * MG_A_KG;
    if (masa > mejorMasa) { mejorMasa = masa; mejor = id; }
  }
  return mejor;
}

/** Lo que `person` lleva y puede dar en trueque: madera en bruto y piedra (en unidades de `KG_POR_UNIDAD_MATERIAL`),
 * objetos con forma sin alimento ni agua dentro, y lotes comestibles portátiles sin forma (`food`, en kg). Lectura pura:
 * no escribe `materials`. */
export function inventarioTrueque(c: CtxLeyMateria, person: Person): InventarioTrueque {
  const S = sustanciasDe(c);
  const inv: InventarioTrueque = {
    madera: 0, piedra: 0, comidaKg: 0, hambre: person.hunger,
    lotes: { wood: [], stone: [], tool: [], food: [] },
    conteoForma: new Map(), utiles: 0, formaDe: new Map(),
  };
  let masasComida: Map<LoteRef, number> | undefined;
  for (const lote of person.carga ?? []) {
    if (!c.materia.propio(lote)) continue;
    const v = c.materia.vista(lote);
    // Las formas se cuentan en TODA la carga viva: una jarra llena de agua o comida sigue siendo una jarra que se lleva.
    if (v.forma !== 0) { inv.utiles++; inv.conteoForma.set(v.forma, (inv.conteoForma.get(v.forma) ?? 0) + 1); }
    if (!(v.masa > 0)) continue;
    if (!esCarneACuestas(person, lote) && v.agua === 0 && esMaterialDeTrueque(c, lote)) {
      if (v.forma !== 0) { inv.lotes.tool.push(lote); inv.formaDe.set(lote, v.forma); }
      else if (v.principal === S.madera) { inv.lotes.wood.push(lote); inv.madera += c.materia.cuantos(lote, S.madera) * c.quimica.sustancia(S.madera).masa * MG_A_KG / KG_POR_UNIDAD_MATERIAL; }
      else if (v.principal === S.SiO2 || v.principal === S.CaCO3 || v.principal === S.Fe2O3) { inv.lotes.stone.push(lote); inv.piedra += v.masa / KG_POR_UNIDAD_MATERIAL; }
      continue;
    }
    if (v.forma === 0) {
      const alim = clasificarAlimentoDeTrueque(c, lote, v);
      if (alim.esAlimento) {
        inv.comidaKg += v.masa;
        if (alim.entregable) {
          inv.lotes.food.push(lote);
          (masasComida ??= new Map()).set(lote, v.masa);
        }
      }
    }
  }
  if (inv.lotes.food.length > 1 && masasComida) {
    // Prioriza el lote comestible más pequeño de al menos 0,2 kg (conserva reserva al dador y cabe mejor en el receptor).
    const m = masasComida;
    inv.lotes.food.sort((x, y) => {
      const mx = m.get(x)!, my = m.get(y)!;
      const sx = mx >= PORCION_PREFERIDA_COMIDA_KG ? 0 : 1, sy = my >= PORCION_PREFERIDA_COMIDA_KG ? 0 : 1;
      if (sx !== sy) return sx - sy;
      return sx === 0 ? mx - my : my - mx;
    });
  }
  return inv;
}

/** Quién puede trocar: ambos con cuerpo y carga, vivos en este dueño y el mismo dueño del frente. Entre dueños distintos
 * no hay trueque (cero escrituras ajenas): ese camino pasaría por un intento con garantía. */
function mismoDuenoConCarga(c: CtxLeyMateria, a: Person, b: Person): boolean {
  if (a === b || !a.cuerpo || !b.cuerpo || !a.carga?.length || !b.carga?.length) return false;
  const ra = refDeOrganismo(c, a), rb = refDeOrganismo(c, b);
  if (ra < 0 || rb < 0) return false;
  const sa = slotDe(ra), sb = slotDe(rb);
  return c.personas.get(sa) === a && c.personas.get(sb) === b && c.frente.dueno[sa] === c.hilo && c.frente.dueno[sb] === c.hilo;
}

const sobraMaderaInv = (i: InventarioTrueque) => (i.madera >= UMBRAL_EXCEDENTE_MATERIAL || i.lotes.wood.length >= 2) && i.lotes.wood.length > 0;
const sobraPiedraInv = (i: InventarioTrueque) => (i.piedra >= UMBRAL_EXCEDENTE_MATERIAL || i.lotes.stone.length >= 2) && i.lotes.stone.length > 0;
const faltaMaderaInv = (i: InventarioTrueque) => i.madera < UMBRAL_FALTA_MATERIAL && (i.piedra >= UMBRAL_EXCEDENTE_MATERIAL || i.lotes.wood.length === 0);
const faltaPiedraInv = (i: InventarioTrueque) => i.piedra < UMBRAL_FALTA_MATERIAL && (i.madera >= UMBRAL_EXCEDENTE_MATERIAL || i.lotes.stone.length === 0);
const sobraComidaInv = (i: InventarioTrueque) => i.lotes.food.length > 0 && i.hambre < 0.45 && (i.comidaKg >= 0.4 || i.lotes.food.length >= 2);
const necesitaComidaInv = (receptor: InventarioTrueque, dador: InventarioTrueque) =>
  dador.hambre < receptor.hambre
  && ((receptor.hambre >= 0.30 && receptor.comidaKg < 0.4)
    || (receptor.comidaKg < 0.25 && receptor.hambre >= 0.15));

/** El par de piernas complementarias que `a` y `b` pueden cambiarse ahora, o `undefined`. Madera ↔ piedra cuando cada uno
 * tiene de sobra lo que al otro le falta; un útil EXCEDENTE (el que da conserva otro) de una forma que el otro no tiene ↔
 * materia prima que le falta a quien lo da, o ↔ otro útil excedente de forma que aquel no tiene; alimento excedente de quien
 * está bien alimentado ↔ madera, piedra o útil excedente de quien necesita comida (asimetría estricta de hambre, anti-pingpong). */
function parTrueque(a: InventarioTrueque, b: InventarioTrueque): { deA: PiernaTrueque; deB: PiernaTrueque } | undefined {
  const primero = (i: InventarioTrueque, t: TipoTrueque) => i.lotes[t][0]!;
  if (sobraMaderaInv(a) && faltaPiedraInv(a) && sobraPiedraInv(b) && faltaMaderaInv(b)) {
    return { deA: { tipo: 'wood', lote: primero(a, 'wood') }, deB: { tipo: 'stone', lote: primero(b, 'stone') } };
  }
  if (sobraPiedraInv(a) && faltaMaderaInv(a) && sobraMaderaInv(b) && faltaPiedraInv(b)) {
    return { deA: { tipo: 'stone', lote: primero(a, 'stone') }, deB: { tipo: 'wood', lote: primero(b, 'wood') } };
  }
  return parUtil(a, b) ?? parUtil(b, a, true) ?? parComida(a, b) ?? parComida(b, a, true);
}
function utilEntregable(x: InventarioTrueque, y: InventarioTrueque, duplicada: boolean): LoteRef | undefined {
  return x.lotes.tool.find(l => {
    const f = x.formaDe.get(l)!;
    return !y.conteoForma.has(f) && (!duplicada || (x.conteoForma.get(f) ?? 0) >= 2);
  });
}
function parUtil(a: InventarioTrueque, b: InventarioTrueque, invertido = false): { deA: PiernaTrueque; deB: PiernaTrueque } | undefined {
  // `a` da un útil de una forma que `b` no lleva en NINGÚN lote (ni dentro de un recipiente lleno) y se queda con otro útil
  // vivo. A cambio, `b` da materia prima que a `a` le falta o, útil ↔ útil, cada uno da una forma que TIENE DUPLICADA (lleva
  // al menos dos de ella): el que recibe nunca la tiene duplicada, así que no puede devolverla 30 ticks después. Sin
  // beneficio para los dos no hay trueque.
  if (a.utiles < 2) return undefined;
  let util: LoteRef | undefined, otra: PiernaTrueque | undefined;
  if (a.madera < 1 && sobraMaderaInv(b)) { util = utilEntregable(a, b, false); otra = { tipo: 'wood', lote: b.lotes.wood[0]! }; }
  else if (a.piedra < 1 && sobraPiedraInv(b)) { util = utilEntregable(a, b, false); otra = { tipo: 'stone', lote: b.lotes.stone[0]! }; }
  if (util === undefined || !otra) {
    util = utilEntregable(a, b, true);
    const l = utilEntregable(b, a, true);
    otra = util !== undefined && l !== undefined ? { tipo: 'tool', lote: l } : undefined;
  }
  if (util === undefined || !otra) return undefined;
  const mia: PiernaTrueque = { tipo: 'tool', lote: util };
  return invertido ? { deA: otra, deB: mia } : { deA: mia, deB: otra };
}
function parComida(a: InventarioTrueque, b: InventarioTrueque, invertido = false): { deA: PiernaTrueque; deB: PiernaTrueque } | undefined {
  // `a` está bien alimentado con excedente portátil y necesita madera, piedra o una forma nueva de útil; `b` tiene mayor
  // hambre y poca comida portátil, con excedente del material o útil. La desigualdad estricta de hambre impide ping-pong.
  if (!sobraComidaInv(a) || !necesitaComidaInv(b, a)) return undefined;
  let otra: PiernaTrueque | undefined;
  if (a.madera < 1 && sobraMaderaInv(b)) otra = { tipo: 'wood', lote: b.lotes.wood[0]! };
  else if (a.piedra < 1 && sobraPiedraInv(b)) otra = { tipo: 'stone', lote: b.lotes.stone[0]! };
  else if (b.utiles >= 2) {
    const util = utilEntregable(b, a, false);
    if (util !== undefined) otra = { tipo: 'tool', lote: util };
  }
  if (!otra) return undefined;
  const mia: PiernaTrueque = { tipo: 'food', lote: a.lotes.food[0]! };
  return invertido ? { deA: otra, deB: mia } : { deA: mia, deB: otra };
}

/** Átomos por cuanto de `id`. */
const atomosPorCuanto = (c: CtxLeyMateria, id: number): number => c.quimica.sustancia(id).atomos.reduce((x, y) => x + y, 0);

/** Litros que ocupa lo condensado de la mezcla `cuantosDe` a la temperatura `T` (la misma ley que `volumenLote`: lo que
 * hierve a `T` se va al aire y no cuenta). */
function litrosCondensados(c: CtxLeyMateria, ids: Iterable<number>, cuantosDe: (id: number) => number, T: number): number {
  let v = 0;
  for (const id of ids) {
    const s = c.quimica.sustancia(id);
    if (s.prop.tEbullicion <= T || !(s.prop.densidad > 0)) continue;
    v += cuantosDe(id) * s.masa * MG_A_KG / s.prop.densidad;
  }
  return v;
}

/** Lo que `pierna` entrega: entero (`Parte.Todo`) para útiles, lotes pequeños de material (< 1 unidad) o lotes comestibles
 * enteros (compuestos ≤ 2,5 kg o mono-especie ≤ 1 kg; nunca separa especies sin coste en un compuesto > 2,5 kg); parcial
 * (`Parte.Exacta`) de 0,5 unidad si el lote de material está en [1; 1,5) unidades o si dar 1 unidad dejaría < 0,5 unidades
 * (anti-pingpong), de 1 unidad si ≥ 1,5 unidades, o de la ración de 1 kg en lotes comestibles mono-especie > 1 kg. Si es
 * parcial, el volumen es EXACTO con la T real: `moverParte` reparte el calor ⌊calor·átomos movidos/átomos del lote⌋, así
 * que lo que sale y lo que queda tienen cada uno su T (y pueden cruzar el punto de ebullición de alguna especie). */
export function medidaPierna(c: CtxLeyMateria, pierna: PiernaTrueque): MedidaPierna {
  const v = c.materia.vista(pierna.lote);
  if (!(v.masa > 0)) return { entero: true, esp: v.principal, cuantos: 0, kg: 0, litros: 0, liberaLitros: 0 };
  if (pierna.tipo === 'tool') {
    const litros = volumenLote(c, pierna.lote);
    return { entero: true, esp: v.principal, cuantos: 0, kg: v.masa, litros, liberaLitros: litros };
  }
  const ids = especiesDe(c, pierna.lote);
  let objetivoKg = KG_POR_UNIDAD_MATERIAL;
  let esp = v.principal;
  if (pierna.tipo === 'food') {
    if (ids.length > 1) {
      // Un lote compuesto solo se transfiere entero (≤ 2,5 kg); nunca se extrae una especie sola gratis.
      if (v.masa > TOPE_COMIDA_ENTERA_KG) return { entero: true, esp, cuantos: 0, kg: 0, litros: 0, liberaLitros: 0 };
      const litros = volumenLote(c, pierna.lote);
      return { entero: true, esp, cuantos: 0, kg: v.masa, litros, liberaLitros: litros };
    }
    if (v.masa <= RACION_TRUEQUE_COMIDA_KG) {
      const litros = volumenLote(c, pierna.lote);
      return { entero: true, esp, cuantos: 0, kg: v.masa, litros, liberaLitros: litros };
    }
    objetivoKg = RACION_TRUEQUE_COMIDA_KG;
    const espFood = especieComidaPrincipal(c, pierna.lote, ids);
    if (espFood < 0) return { entero: true, esp, cuantos: 0, kg: 0, litros: 0, liberaLitros: 0 };
    esp = espFood;
  } else {
    if (v.masa < KG_POR_UNIDAD_MATERIAL * UMBRAL_EXCEDENTE_MATERIAL) {
      const litros = volumenLote(c, pierna.lote);
      return { entero: true, esp, cuantos: 0, kg: v.masa, litros, liberaLitros: litros };
    }
    objetivoKg = v.masa < UMBRAL_UNIDAD_ENTERA_KG ? MEDIA_UNIDAD_MATERIAL_KG : KG_POR_UNIDAD_MATERIAL;
  }
  const q = c.quimica.sustancia(esp), kgPorCuanto = q.masa * MG_A_KG;
  const disponibles = c.materia.cuantos(pierna.lote, esp);
  if (!(disponibles > 0) || !(kgPorCuanto > 0)) return { entero: true, esp, cuantos: 0, kg: 0, litros: 0, liberaLitros: 0 };
  let cuantos = Math.min(disponibles, Math.max(1, Math.floor(objetivoKg / kgPorCuanto)));
  if ((pierna.tipo === 'wood' || pierna.tipo === 'stone') && objetivoKg === KG_POR_UNIDAD_MATERIAL
    && v.masa - cuantos * kgPorCuanto < MEDIA_UNIDAD_MATERIAL_KG) {
    cuantos = Math.min(disponibles, Math.max(1, Math.floor(MEDIA_UNIDAD_MATERIAL_KG / kgPorCuanto)));
  }
  if (ids.length === 1 && cuantos >= disponibles) {
    const litros = volumenLote(c, pierna.lote);
    return { entero: true, esp, cuantos: 0, kg: v.masa, litros, liberaLitros: litros };
  }
  const kg = cuantos * kgPorCuanto;
  const calor = c.materia.calor(pierna.lote);
  let atomos = 0n;
  for (const id of ids) atomos += BigInt(c.materia.cuantos(pierna.lote, id)) * BigInt(atomosPorCuanto(c, id));
  const atomosParte = BigInt(cuantos) * BigInt(atomosPorCuanto(c, esp));
  const calorParte = atomos > 0n ? Number(BigInt(calor) * atomosParte / atomos) : 0;
  const atomosResto = Number(atomos - atomosParte);
  const Tparte = atomosParte > 0n ? calorParte / (CAPACIDAD_ATOMO * Number(atomosParte)) : 0;
  const Tresto = atomosResto > 0 ? (calor - calorParte) / (CAPACIDAD_ATOMO * atomosResto) : 0;
  const litros = litrosCondensados(c, [esp], () => cuantos, Tparte);
  const resto = litrosCondensados(c, ids, id => c.materia.cuantos(pierna.lote, id) - (id === esp ? cuantos : 0), Tresto);
  return { entero: false, esp, cuantos, kg, litros, liberaLitros: volumenLote(c, pierna.lote) - resto };
}

/** El MISMO predicado de cupo para elegir y para ejecutar: tras dar `sale` y recibir `entra`, la carga de `p` cabe en
 * masa (`CARGA_MASA`·masa) Y en volumen (`CARGA_VOLUMEN`·masa/`DENSIDAD_CUERPO`), cada límite por separado (como
 * `llevarOdejar`): no se mezclan en un `min`. El volumen es el exacto de cada lote a su T. */
export function medirCargaTrueque(c: CtxLeyMateria, p: Person): CargaTrueque {
  const carga = (p.carga ?? []).filter(l => c.materia.propio(l)), masaCorporal = masaDe(c, p.cuerpo!);
  const volumen = carga.reduce((s, l) => s + volumenLote(c, l), 0);
  return { kg: cargaKg(c, carga), volumen, masaCorporal };
}

export function cabeDespuesDeIntercambio(carga: CargaTrueque, entra: Pick<MedidaPierna, 'kg' | 'litros'>,
  sale: Pick<MedidaPierna, 'kg' | 'liberaLitros'>): boolean {
  return carga.kg - sale.kg + entra.kg <= CARGA_MASA * carga.masaCorporal
    && carga.volumen - sale.liberaLitros + entra.litros <= CARGA_VOLUMEN * carga.masaCorporal / DENSIDAD_CUERPO;
}

function resumenTrueque(c: CtxLeyMateria, persona: Person, sesion?: SesionTrueque): ResumenTrueque | undefined {
  if (!sesion) return undefined;
  let resumen = sesion.personas.get(persona);
  if (!resumen) {
    resumen = { inventario: inventarioTrueque(c, persona) };
    sesion.personas.set(persona, resumen);
  }
  return resumen;
}

function medirPiernaTrueque(c: CtxLeyMateria, pierna: PiernaTrueque, resumen?: ResumenTrueque): MedidaPierna {
  if (!resumen) return medidaPierna(c, pierna);
  const medidas = resumen.medidas ??= new Map();
  let porTipo = medidas.get(pierna.lote);
  if (!porTipo) {
    porTipo = {};
    medidas.set(pierna.lote, porTipo);
  }
  return porTipo[pierna.tipo] ??= medidaPierna(c, pierna);
}

function cargaTrueque(c: CtxLeyMateria, p: Person, resumen?: ResumenTrueque): CargaTrueque {
  return resumen ? (resumen.carga ??= medirCargaTrueque(c, p)) : medirCargaTrueque(c, p);
}

/** Inventario de trueque de `p`, reutilizando el resumen de F3 si sigue vigente. */
export function inventarioParaElegirTrueque(c: CtxLeyMateria, p: Person): InventarioTrueque {
  const sesion = sesionesTrueque.get(c.mundo);
  const vigente = sesion?.dueno === c && sesion.tick === c.tick ? sesion : undefined;
  return resumenTrueque(c, p, vigente)?.inventario ?? inventarioTrueque(c, p);
}

function propuestaTrueque(c: CtxLeyMateria, a: Person, b: Person, sesion?: SesionTrueque): PropuestaTrueque | undefined {
  if (!mismoDuenoConCarga(c, a, b)) return undefined;
  if (truequePendiente(a, c.tick) || truequePendiente(b, c.tick)) return undefined;
  // Cooldown mutuo: dos personas no se devuelven lo mismo tick tras tick (ni el segundo trueque del mismo tick).
  if (c.mundo.tick - a.lastSocial < ENFRIAMIENTO_TRUEQUE || c.mundo.tick - b.lastSocial < ENFRIAMIENTO_TRUEQUE) return undefined;
  const resumenA = resumenTrueque(c, a, sesion), resumenB = resumenTrueque(c, b, sesion);
  const par = parTrueque(resumenA?.inventario ?? inventarioTrueque(c, a), resumenB?.inventario ?? inventarioTrueque(c, b));
  if (!par) return undefined;
  const mA = medirPiernaTrueque(c, par.deA, resumenA), mB = medirPiernaTrueque(c, par.deB, resumenB);
  if (!(mA.kg > 0) || !(mB.kg > 0) || !cabeDespuesDeIntercambio(cargaTrueque(c, a, resumenA), mB, mA)
    || !cabeDespuesDeIntercambio(cargaTrueque(c, b, resumenB), mA, mB)) return undefined;
  return { ...par, mA, mB };
}

/** En el bucle F3 con técnica la carga y la materia corporal no cambian entre decisiones. F4 vuelve a leerlas en vivo. */
export function conResumenTruequeF3(world: World, elegir: () => void): void {
  const dueno = ley(world, 'intentos') && (ley(world, 'tecnica') || ley(world, 'obra')) ? contextoDeTrueque(world) : undefined;
  if (!dueno) return elegir();
  const anterior = sesionesTrueque.get(world);
  sesionesTrueque.set(world, { dueno, tick: world.tick, personas: new Map() });
  try { elegir(); }
  finally {
    if (anterior) sesionesTrueque.set(world, anterior);
    else sesionesTrueque.delete(world);
  }
}

/** ¿Pueden `a` y `b` hacer hoy un trueque material atómico? Lectura pura, para valorar la cooperación. */
export function hayTruequeMaterial(world: World, a: Person, b: Person): boolean {
  const c = contextoDeTrueque(world);
  if (!c) return false;
  const resumen = sesionesTrueque.get(world);
  const sesion = resumen?.dueno === c && resumen.tick === world.tick ? resumen : undefined;
  return propuestaTrueque(c, a, b, sesion) !== undefined;
}

/** El contexto con materia de este dueño, o `undefined` si el mundo no tiene motor (leyes encendidas sin él). */
export function contextoDeTrueque(world: World): CtxLeyMateria | undefined {
  if (!ley(world, 'cuerpos')) return undefined;
  const c = ctxSi(world) as Partial<CtxLeyMateria> | undefined;
  return c?.materia && c.quimica ? c as CtxLeyMateria : undefined;
}

/** Una pierna ya movida (o reservada) que `trocar` puede deshacer. */
interface PiernaMovida { pierna: PiernaTrueque; m: MedidaPierna; destino: LoteRef | undefined; movido: number }

/** Mueve la materia de una pierna al lote `destino` ya reservado (parcial) o la deja para el cambio de carga (entera).
 * Nada de las listas de carga se toca aquí: eso es del cierre. Devuelve los kg movidos. */
function moverPierna(c: CtxLeyMateria, hecha: PiernaMovida): number {
  const { pierna, m, destino } = hecha;
  if (m.entero) return m.kg;
  return c.materia.moverParte(pierna.lote, destino!, { parte: Parte.Exacta, esp: m.esp, cuantos: m.cuantos, kappa: null }) > 0 ? c.materia.vista(destino!).masa : 0;
}

/** Deshace lo movido: devuelve cada parcial a su origen (materia y calor) y libera los lotes reservados. Intenta TODAS las
 * piernas y, si alguna no se pudo devolver (la arena lanza, o el destino conserva materia o calor), lanza al final: nada
 * de dejar materia huérfana en silencio. */
function deshacerPiernas(c: CtxLeyMateria, hechas: readonly PiernaMovida[]): void {
  const fallos: unknown[] = [];
  for (const h of hechas) {
    const d = h.destino;
    if (d === undefined || !c.materia.vivo(d)) continue;
    try {
      if (c.materia.vista(d).masa > 0 || c.materia.calor(d) !== 0) c.materia.moverParte(d, h.pierna.lote, { parte: Parte.Todo, esp: 0, cuantos: 0, kappa: null });
      if (c.materia.vista(d).masa > 0 || c.materia.calor(d) !== 0) throw new Error('El lote destino conserva materia o calor tras deshacer.');
      c.materia.liberar(d);
    } catch (error) { fallos.push(error); }
  }
  if (fallos.length) throw fallos.length === 1 ? fallos[0] : new AggregateError(fallos, 'Fallaron varias piernas al deshacer el trueque.');
}

/**
 * Trueque material atómico entre `a` y `b` (mismo dueño): madera ↔ piedra o un útil ↔ materia prima / otro útil. Se
 * revalida todo (dueño, enfriamiento, lotes vivos y propios, las dos piernas con materia, cupo de masa y de volumen de
 * cada uno) ANTES de mover; se reservan los dos lotes destino ANTES del primer `moverParte`; y si cualquier reserva o
 * traslado falla se devuelve todo (materia y calor) y no se cuenta nada. Las listas de carga solo cambian al confirmar
 * las dos piernas. Ningún átomo ni julio se crea o destruye y ningún escalar se escribe sin la ley de obra.
 * Un `ErrorFatalMotor` se relanza tras el rollback limpio (no se absorbe como un simple «no hubo trueque»); si es el propio
 * rollback el que falla, lanza un error con ambas causas (`cause.original`, `cause.rollback`): la materia no se pierde en silencio.
 */
export function trocarMaterialMismoDueno(world: World, a: Person, b: Person): boolean {
  const personas = sesionesTrueque.get(world)?.personas;
  personas?.delete(a);
  personas?.delete(b);
  const c = contextoDeTrueque(world), prop = c && propuestaTrueque(c, a, b);
  if (!c || !prop) return false;
  const hechas: PiernaMovida[] = [];
  try {
    for (const [pierna, m] of [[prop.deA, prop.mA], [prop.deB, prop.mB]] as const) {
      hechas.push({ pierna, m, destino: m.entero ? undefined : c.materia.nuevo(Rol.Objeto, -1, 0), movido: 0 });
    }
    for (const h of hechas) { h.movido = moverPierna(c, h); if (!(h.movido > 0)) throw new Error('Pierna del trueque sin materia.'); }
  } catch (original) {
    try { deshacerPiernas(c, hechas); }
    catch (rollback) { throw new Error('Trueque material: falló el rollback y puede haber materia sin dueño.', { cause: { original, rollback } }); }
    if (original instanceof ErrorFatalMotor) throw original;
    return false;
  }
  // Cierre: las dos piernas están confirmadas; ahora sí cambian las cargas y se liberan los orígenes que quedaron vacíos.
  const [hA, hB] = hechas as [PiernaMovida, PiernaMovida];
  for (const [de, a2, h] of [[a, b, hA], [b, a, hB]] as const) {
    const i = de.carga!.indexOf(h.pierna.lote);
    const eraCarne = esCarneACuestas(de, h.pierna.lote);
    if (h.m.entero) {
      if (i >= 0) de.carga!.splice(i, 1);
      if (eraCarne) { desmarcarCarne(de, h.pierna.lote); marcarCarne(a2, h.pierna.lote); }
      a2.carga!.push(h.pierna.lote);
      continue;
    }
    a2.carga!.push(h.destino!);
    if (eraCarne) marcarCarne(a2, h.destino!);
    if (c.materia.vista(h.pierna.lote).masa <= 0 && c.materia.calor(h.pierna.lote) === 0) {
      c.materia.liberar(h.pierna.lote);
      if (i >= 0) de.carga!.splice(i, 1);
      if (eraCarne) desmarcarCarne(de, h.pierna.lote);
    } else if (eraCarne) {
      depurarMarcaCarne(c, de, h.pierna.lote);
    }
  }
  if (ley(world, 'obra')) { vistaMateriales(c, a); vistaMateriales(c, b); }
  a.lastSocial = b.lastSocial = world.tick;
  count(world, 'trade');
  return true;
}

/** Deposita la madera de un cultivo en su suelo. El débito se hace solo si alcanza para el coste entero. */
export function gastarMaderaEnSuelo(c: CtxLeyMateria, person: Person, celda: number): boolean {
  const carga = person.carga, S = sustanciasDe(c);
  if (!carga || !celdaEsPropia(c, celda)) return false;
  const suelo = lotesDeCelda(c, celda, lotesCelda).suelo;
  if (suelo < 0) return false;
  vistaMateriales(c, person);
  if (person.materials.wood < 1) return false;
  let resta = Math.ceil(KG_POR_UNIDAD_MATERIAL / (c.quimica.sustancia(S.madera).masa * MG_A_KG));
  for (let i = carga.length - 1; i >= 0 && resta > 0; i--) {
    const lote = carga[i]!;
    if (!c.materia.propio(lote)) continue;
    const v = c.materia.vista(lote);
    if (v.forma !== 0 || v.principal !== S.madera) continue;
    resta -= c.materia.moverParte(lote, suelo, { parte: Parte.Exacta, esp: S.madera, cuantos: resta, kappa: null });
    if (c.materia.vista(lote).masa <= 0 && c.materia.calor(lote) === 0) { c.materia.liberar(lote); carga.splice(i, 1); }
  }
  vistaMateriales(c, person);
  return resta === 0;
}
