/** Adaptador de vista V23. La proyección en español sigue siendo la dueña de la lista blanca. */
import type { PersonView, Viewport, WorldView } from '../shared/types.js';
import type { Person, World, WorldContext } from './index.js';
import { projectWorld as projectBase } from './proyeccion.js';
/** Detalle de persona, sucesos y recuerdos que la proyección base ya publica. */
export { personDetail, VIEW_EVENTS, VIEW_MEMORIES } from './proyeccion.js';

/** Inventarios acotados por los contratos de química y tecnología. Sin arreglos ni objetos
 * intermedios, y sin asignar ni mutar nada cuando no se lleva material. */
export function projectCraft(person: Person, view: PersonView): void {
  let tint: string | undefined, focus: string | undefined, best = -1;
  if (person.compounds) for (const lot of person.compounds) {
    if (!(lot.mass > 0)) continue;
    const p = lot.properties, cutting = p.hardness * p.toughness;
    const score = Math.max(cutting, p.insulation, p.seal, p.fuelPower);
    if (score > best) { best = score; tint = p.colorHex; focus = score === cutting ? 'cutting' : score === p.insulation ? 'insulation' : score === p.seal ? 'containment' : 'fuel'; }
  }
  for (const item of person.technology.items) {
    if (!item.materialTint || !(item.mass > 0)) continue;
    const p = item.properties, cutting = p.hardness * p.toughness * p.edge;
    const score = Math.max(cutting, p.insulation, p.containment);
    if (score > best) { best = score; tint = item.materialTint; focus = score === cutting ? 'cutting' : score === p.insulation ? 'insulation' : 'containment'; }
  }
  if (tint !== undefined) { view.craftTint = tint; view.craftFocus = focus; }
}

/** Proyección del mundo: la base española, más el tinte y el foco de oficio que pinta `projectCraft`. */
export function projectWorld(world: World, viewport?: Viewport, context?: WorldContext): WorldView {
  return projectBase(world, viewport, context, projectCraft);
}
