/**
 * Trabajo del tick: pagar esfuerzo (o julios de reserva), acumular hasta la duración y aplicar el resultado
 * (recoger, forrajear, cultivar, cazar, construir, inventar, reparar).
 */
import type { Person, World } from '../mundo/tipos.js';
import { trackedPrey, huntWorkDuration, organicLot, HUNT_ORGANIC } from './caza.js';
import { gatherResources, forageFood } from './recursos.js';
import { clamp } from '../mundo/geometria.js';
import { addEvent } from '../mundo/crear.js';
import { outcome } from '../decision/personas.js';
import { paramsOf } from '../params.js';
import { constructionCost, completeConstruction, invent, repair, repararEnCelda } from '../inventions.js';
import { constructionWorkFactor, huntingWorkFactor, useTool, recordTechnologyBenefit, consumeHuntingTools } from '../technology.js';
import type { Tile } from '../../shared/types.js';
import { exertBody, assimilateFood } from '../body.js';
import { cultivateTile } from '../ecosystem.js';
import { count } from '../statistics.js';
import { harvestAt } from '../animals.js';
import { HAMBRE_POR_UNIDAD } from '../ecologia-constantes.js';
import { primeroCerca } from '../indice-puntos.js';
import { ley } from '../params.js';
import { RADIUS } from '../mundo/tipos.js';
import { ctxMateriaDe, type CtxLeyMateria } from '../motor/acceso.js';
import { Clase, REF_NULA, slotDe, type Ref } from '../motor/contratos.js';
import { masCercano } from '../motor/vecinos.js';
import { pagar, soltar, trasladarAlimento } from '../materia/cuerpo.js';
import { Rol, type Cuerpo } from '../materia/tipos.js';
import { cazarAnimal, extraerDeAnimal, valorDeAnimal, animalVisto } from './caza.js';
import { TOTAL_CAZA_KG, celdaEsPropia, contar, escalaBocado, gastarMaderaEnSuelo, marcarCarne } from './recursos.js';
import { desgastarUtil, utilPortatil } from '../materia/proceso.js';

/** Coste corporal de un tick de trabajo: energía y fatiga, atenuadas por la resiliencia. */
export function workEffort(person: Person, work = 1) {
  return { energy: work * 0.0003, fatigue: work * 0.00025 * (1.2 - person.traits.resilience * 0.4) };
}

/** Duración en ticks de forrajear, acortada por la habilidad. */
export function forageDuration(person: Person): number {
  return Math.ceil(18 * (1 - (person.skills.forage ?? 0) * 0.25));
}

function workDuration(world: World, person: Person, action = person.action): number {
  if (action === 'hunt' && paramsOf(world).quimica.emergente) {
    const prey = trackedPrey(world.animals, person);
    if (prey) return huntWorkDuration(person, prey);
  }
  const base = action === 'build' ? constructionCost(world, person).work : action === 'invent' ? 60 : action === 'repair' ? 30
    : (action === 'farm' || action === 'hunt') ? Math.ceil(45 * (1 - (person.skills[action] ?? 0) * 0.25))
      : Math.ceil(18 * (1 - (person.skills[action] ?? 0) * 0.25));
  if (action === 'build') { const f = constructionWorkFactor(world, person); return f < 1 ? Math.ceil(base * f) : base; }
  if (action === 'hunt') { const f = huntingWorkFactor(world, person); return f < 1 ? Math.ceil(base * f) : base; }
  return base;
}

/** Un tick de la tarea en curso: paga el esfuerzo y, al completar la duración, aplica el resultado en la tesela. */
export function performWork(world: World, person: Person, tile: Tile): void {
  if (person.cuerpo && ley(world, 'cuerpos')) {
    const c = ctxMateriaDe(world);
    if (person.action === 'hunt' && ley(world, 'fauna')) { cazarPorTick(c, person, person.cuerpo); return; }
    // Tallar y asentar una reparación ya pagan sus propios julios en el proceso material.
    if (person.action === 'repair' && ley(world, 'obra')) { obraPorTick(world, person, tile, 1); return; }
    // El trabajo se paga quemando reserva; quien no alcanza a pagarlo avanza solo la parte pagada.
    const parte = pagar(c, person.cuerpo, TRABAJO_J_TICK) / TRABAJO_J_TICK;
    exertBody(person, { energy: 0, fatigue: workEffort(person).fatigue * parte });
    if (!(parte > 0)) {
      person.reason = 'Sin reserva que quemar no puede trabajar: necesita comer antes.';
      person.decisionAt = world.tick + 1;
      return;
    }
    if (person.action === 'build' && ley(world, 'obra')) { obraPorTick(world, person, tile, parte); return; }
    person.work += parte;
  } else {
    exertBody(person, workEffort(person));
    person.work++;
  }
  const duration = workDuration(world, person);
  if (person.work < duration) return;
  let success = false;
  if (person.action === 'gather') {
    success = gatherResources(world, person, tile);
  } else if (person.action === 'forage') {
    success = forageFood(world, person, tile);
  } else if (person.action === 'farm' && tile.terrain !== 'shelter' && tile.vegetation < 0.9
    && (ley(world, 'obra')
      ? tile.terrain !== 'water' && tile.moisture > 0.25 && (tile.cultivation ?? 0) < 0.95
      : person.materials.wood >= 1 && tile.moisture > 0.2)) {
    const c = ley(world, 'obra') ? ctxMateriaDe(world) : undefined;
    const pagado = c ? gastarMaderaEnSuelo(c, person, c.terreno.celda(tile.x, tile.y)) : person.materials.wood >= 1;
    if (pagado && cultivateTile(tile)) {
      if (!c) person.materials.wood--;
      count(world, 'cultivations'); success = true;
      if ((tile.cultivation??0)<1) {
        const before = tile.cultivation ?? 0;
        if (ley(world, 'tecnica')) {
          const materia = c ?? ctxMateriaDe(world), util = utilPortatil(materia, person, 'cultivo');
          if (util) {
            tile.cultivation = clamp(before + util.potencia * 0.15);
            desgastarUtil(materia, person, util, TRABAJO_J_TICK);
          }
        } else {
          const receipt = useTool(world, person, 'cultivation');
          tile.cultivation = clamp(before + (receipt?.power ?? 0) * 0.15);
          recordTechnologyBenefit(world, person, receipt, tile.cultivation - before);
        }
      }
    }
  } else if (person.action === 'hunt' && (tile.fauna ?? 0) >= 1) {
    const emergent = paramsOf(world).quimica.emergente;
    const biomass = harvestAt(world,tile,person.id,event=>addEvent(world,event), emergent ? person.huntingPreyId : undefined);
    // Un cadáver: 80 % comestible; 20 % (cuero, hueso, sebo) entra a la química universal.
    const food = emergent ? biomass * 0.8 : biomass;
    if (emergent && biomass > 0) organicLot(world, person, biomass * 0.2, HUNT_ORGANIC);
    const stored = Math.min(0.25 - person.inventory, food * 0.5);
    person.inventory += stored; assimilateFood(person, food - stored, { hungerPerUnit: HAMBRE_POR_UNIDAD, energyPerUnit: 0 });
    if (food > 0) { count(world, 'hunts'); consumeHuntingTools(world, person, food); }
    count(world, 'foodHarvested', food); success = food > 0;
  } else if (person.action === 'build') {
    success=!!completeConstruction(world,person,tile,event=>addEvent(world,event));
  } else if(person.action==='invent') {
    success=invent(world,person,event=>addEvent(world,event));
  } else if(person.action==='repair') {
    const structure=primeroCerca(world.structures, tile, 1, s=>s.x===tile.x&&s.y===tile.y);
    if(structure) success=repair(world,person,structure,event=>addEvent(world,event));
  }
  person.work = 0;
  outcome(world, person, person.action, success ? person.action === 'build' ? 0.3 : 0.14 : -0.2, success);
  if (!success) person.reason = 'La tarea no produjo un resultado: faltan recursos o condiciones. Esa experiencia reduce su preferencia.';
  if (person.command && ['build', 'farm', 'invent', 'repair', 'forage'].includes(person.command.order)) { person.command = null; person.controlMode = 'auto'; }
  person.decisionAt = world.tick + 1;
}


// ── V23: trabajar con un cuerpo de átomos ────────────────────────────────────────────────────────────────

// Constantes físicas: viven en shared/naturaleza.ts (integrador) y se reexportan aquí.
import { ALCANCE_MANO, CARNE_A_CUESTAS_KG, TRABAJO_J_TICK } from '../../shared/naturaleza.js';
export { ALCANCE_MANO, CARNE_A_CUESTAS_KG, TRABAJO_J_TICK };

/** Olvida el rastro del cadáver de esta persona: la caza se abandonó o cambió de presa. */
export function limpiarUltimaPresa(person: Person): void { if (person.ultimaPresa !== undefined) delete person.ultimaPresa; }
/** Abandono de la caza fuera de `choose()` (retirada, camino bloqueado…): ni presa ni rastro sobreviven a la acción. */
export function abandonarCaza(person: Person): void { person.huntingPreyId = undefined; limpiarUltimaPresa(person); }
const CADUCIDAD_RASTRO_PRESA = 600;
function rastroVigente(person: Person, tick: number): Person['ultimaPresa'] {
  const rastro = person.ultimaPresa;
  if (rastro === undefined || tick < rastro.tick || tick - rastro.tick > CADUCIDAD_RASTRO_PRESA) return;
  // Una fila del frente puede llegar antes que su identidad. Hasta que haya id o se elija otra presa,
  // la caza sin presa fijada conserva la última celda vista, identificada por el UID de aquella fila.
  if (person.huntingPreyId === undefined ? rastro.preyId.startsWith('uid:') : rastro.preyId === person.huntingPreyId) return rastro;
  return undefined;
}
/** ¿Sigue vigente el rastro de la presa que persigue `person`? Es de SU presa actual (`huntingPreyId`) y no ha caducado. */
export function tieneRastroPresaVigente(person: Person, tick: number): boolean {
  return rastroVigente(person, tick) !== undefined;
}
/** Destino vigente del cadáver de SU presa (`huntingPreyId`), si el rastro no ha caducado; `undefined` si no hay. */
export function destinoRastroPresa(person: Person, tick: number): { x: number; y: number } | undefined {
  const rastro = rastroVigente(person, tick);
  return rastro && { x: rastro.x, y: rastro.y };
}
/** Si la tarea de obra en curso aportó algo desde la última vez que la valoró. */
const aportoObra = new WeakSet<Person>();
const cadaveres = new Float64Array(8);

/** Con obra, construir y reparar aportan cada tick pagado una pieza o un paso (t2); el resultado se valora con la
 * cadencia de siempre, sin el examen heredado de `person.work` y `person.materials`. */
function obraPorTick(world: World, person: Person, tile: Tile, parte: number): void {
  const emit = (event: Parameters<typeof addEvent>[1]) => addEvent(world, event);
  const reparar = person.action === 'repair', reparaciones = world.inventionDynamics.repairs;
  const aporto = reparar ? repararEnCelda(world, person, tile, emit) : completeConstruction(world, person, tile, emit) !== null;
  if (reparar && aporto) exertBody(person, { energy: 0, fatigue: workEffort(person).fatigue });
  if (!reparar && aporto) aportoObra.add(person);
  const reparada = reparar && world.inventionDynamics.repairs > reparaciones;
  person.work += parte;
  if (!reparada && person.work < Math.ceil(18 * (1 - (person.skills[person.action] ?? 0) * 0.25))) return;
  const success = reparar ? reparada : aportoObra.has(person);
  aportoObra.delete(person);
  person.work = 0;
  outcome(world, person, person.action, success ? person.action === 'build' ? 0.3 : 0.14 : -0.2, success);
  if (!success) person.reason = 'La obra no avanzó: faltan piezas a cuestas o condiciones en el sitio.';
  if (person.command && ['build', 'repair'].includes(person.command.order)) { person.command = null; person.controlMode = 'auto'; }
  person.decisionAt = world.tick + 1;
}

/** La presa que persigue esta persona, por el frente; si no tiene, la que más le vale a su alcance de vista. */
function presaDe(c: CtxLeyMateria, person: Person): Ref {
  const uid = person.huntingPreyId ? c.uidDe(person.huntingPreyId) : 0;
  let presa = uid > 0 ? c.ref(uid) : REF_NULA;
  if (presa !== REF_NULA || person.huntingPreyId) return presa;
  presa = masCercano(c, person.x, person.y, RADIUS, Clase.Animal, -1, slot => {
    const v = valorDeAnimal(c, person, slot);
    return v.cazar > 0 || v.extraer > 0;
  }, () => c.azar());
  if (presa !== REF_NULA) person.huntingPreyId = c.idDe(c.frente.uid[slotDe(presa)] ?? 0);
  return presa;
}

/**
 * Cazar o esquilar con cuerpos y fauna (f): junto a la presa, un golpe pagado por tick (`cazarAnimal`) o, si consiente y
 * le vale más, ordeñarla o esquilarla (`extraerDeAnimal`); lejos, la sigue. Muerta, su cadáver queda en su celda: se
 * lleva una parte a cuestas y la persona vuelve a elegir (comer empieza por el cadáver de su celda).
 */
function cazarPorTick(c: CtxLeyMateria, person: Person, cuerpo: Cuerpo): void {
  const world = c.mundo, presa = presaDe(c, person), fr = c.frente;
  if (presa !== REF_NULA) {
    const slot = slotDe(presa), px = fr.x[slot] ?? person.x, py = fr.y[slot] ?? person.y;
    const x = Math.round(px), y = Math.round(py), preyId = person.huntingPreyId ?? `uid:${fr.uid[slot]!}`;
    person.ultimaPresa = { x, y, tick: world.tick, preyId };
    if (Math.hypot(px - person.x, py - person.y) > ALCANCE_MANO) {
      person.target = { x, y };
      return;
    }
    const v = valorDeAnimal(c, person, slot);
    const pagado = v.extraer > v.cazar && animalVisto(c, slot).consiente
      ? (extraerDeAnimal(c, person, presa, person.hunger > 0.5 ? 'reserva' : 'fibra') !== REF_NULA ? TRABAJO_J_TICK : 0)
      : cazarAnimal(c, person, presa, TRABAJO_J_TICK);
    exertBody(person, { energy: 0, fatigue: workEffort(person).fatigue * Math.min(1, pagado / TRABAJO_J_TICK) });
    if (!(pagado > 0)) { person.decisionAt = world.tick + 1; person.reason = 'No le quedan fuerzas para seguir cazando.'; }
    return;
  }
  // La presa ya no vive (o nunca la hubo): su cadáver, si cayó a la vista, en su celda.
  const donde = rastroVigente(person, world.tick);
  if (donde && (donde.x !== person.x || donde.y !== person.y)) {
    // Sigue en el mapa hasta llegar de verdad a la celda del cadáver; se borra al recoger o cerrar (abajo).
    person.target = { x: donde.x, y: donde.y };
    return;
  }
  const celda = c.terreno.celda(person.x, person.y);
  let llevado = 0;
  if (celdaEsPropia(c, celda)) {
    const n = Math.min(c.materia.lotes(celda, Rol.Cadaver, cadaveres), cadaveres.length);
    const quiere = CARNE_A_CUESTAS_KG * escalaBocado(c, cuerpo);
    for (let i = 0; i < n && llevado < quiere; i++) {
      const lote = c.materia.nuevo(Rol.Objeto, -1, 0);
      const kg = trasladarAlimento(c, cuerpo, cadaveres[i]!, lote, quiere - llevado);
      if (kg > 0) { (person.carga ??= []).push(lote); marcarCarne(person, lote); llevado += kg; }
      else if (c.materia.calor(lote) === 0) c.materia.liberar(lote);
      else soltar(c, lote, celda);
    }
  }
  abandonarCaza(person);
  const success = llevado > 0;
  if (success) contar(world, TOTAL_CAZA_KG, llevado);
  outcome(world, person, 'hunt', success ? 0.14 : -0.2, success);
  if (!success) person.reason = 'La presa se perdió de vista sin dejar un cadáver al alcance.';
  if (person.command?.order === 'hunt') { person.command = null; person.controlMode = 'auto'; }
  person.decisionAt = world.tick + 1;
}
