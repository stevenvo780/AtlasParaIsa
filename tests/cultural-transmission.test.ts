/** Transmisión de recetas: no se demuestra una variante redundante, enseñar exige insumo observable y localidad, y reproducir lo enseñado paga trabajo y stock. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { cloneWorld, stepWorld, tileAt, type Person, type World } from '../src/world/index.js';
import { cooperate, cooperationOpportunity } from '../src/world/society.js';
import { assertTechnology, craftTechnology, researchTechnology, shareTechnology, technologyStock, technologyWorkCost, transferTechnologyItem } from '../src/world/technology.js';
import { recordChronicleEvent } from '../src/world/chronicle-journal.js';
import type { ChronicleEvent } from '../src/shared/types.js';
import { PROGRAMA_FILO as edge, aula, proyectoInvestigacion } from './lib/escenas.js';

function scene() {
  const { world, maestro: teacher, aprendiz: learner } = aula({ cuerpo: { energy: 1, fatigue: 0, hunger: 0, thirst: 0 }, decisionAt: 1_000_000 });
  teacher.materials = { wood: 12, stone: 8 };
  return { world, teacher, learner };
}
function emit(world: World) { return (event: Omit<ChronicleEvent, 'id' | 'tick'>) => {
  const result = recordChronicleEvent(world, event); world.events.push(result); return result;
}; }
function discover(world: World, person: Person, program = edge) {
  person.technology.project = proyectoInvestigacion(structuredClone(program), world.tick);
  while (person.technology.project) { world.tick++; researchTechnology(world, person); }
  return world.technology.recipes.at(-1)!;
}

test('recipe demonstrations stop for redundant variants without evicting useful local instructions or inflating counters', () => {
  const { world, teacher, learner } = scene(); const original = discover(world, teacher);
  assert.equal(cooperate(world, teacher, emit(world)), true);
  const variation = structuredClone(edge); variation.steps[1]!.intensity = 3;
  const redundant = discover(world, teacher, variation); assert.notEqual(original.id, redundant.id);
  world.tick += 30;
  const before = structuredClone({ knowledge: learner.technology, energy: teacher.energy, totals: world.totals });
  assert.equal(cooperationOpportunity(world, teacher), undefined);
  assert.equal(cooperate(world, teacher, emit(world)), false);
  assert.deepEqual({ knowledge: learner.technology, energy: teacher.energy, totals: world.totals }, before);
  assertTechnology(world);
});

test('recipe teaching requires observable feedstock, respects locality and does not grant the prospective supplies', () => {
  const { world, teacher, learner } = scene(); const recipe = discover(world, teacher);
  teacher.materials = { wood: 0, stone: 0 };
  for (const tile of world.tiles) tile.stone = 0;
  assert.equal(cooperationOpportunity(world, teacher), undefined);
  tileAt(world, { x: 28, y: 12 })!.stone = 1;
  assert.equal(cooperationOpportunity(world, teacher), undefined, 'distant material cannot justify a local lesson');
  tileAt(world, { x: 29, y: 12 })!.stone = 1;
  assert.equal(cooperationOpportunity(world, teacher)?.recipeId, recipe.id);
  const before = structuredClone({ materials: learner.materials, items: learner.technology.items, source: tileAt(world, { x: 29, y: 12 }) });
  assert.equal(cooperate(world, teacher, emit(world)), true);
  assert.deepEqual({ materials: learner.materials, items: learner.technology.items, source: tileAt(world, { x: 29, y: 12 }) }, before);
  assert.equal(learner.technology.competence[recipe.id], undefined);
  assertTechnology(world);
});

test('a complementary instruction remains teachable when its stronger known alternative has no local substrate', () => {
  const { world, teacher, learner } = scene(); const original = discover(world, teacher);
  assert.equal(shareTechnology(world, teacher, learner, undefined, original.id), true);
  const alternative = structuredClone(edge); alternative.inputs[0]!.material = 'wood';
  const replacement = discover(world, teacher, alternative);
  teacher.materials.stone = 0; for (const tile of world.tiles) tile.stone = 0;
  assert.equal(cooperationOpportunity(world, teacher)?.recipeId, replacement.id);
  assert.equal(cooperate(world, teacher, emit(world)), true);
  assert.deepEqual(learner.technology.knownRecipes, [original.id, replacement.id]);
  assertTechnology(world);
});

test('a local taught procedure can be reproduced and used with paid work, consumed stock and material benefit', () => {
  const { world, teacher, learner } = scene(); const recipe = discover(world, teacher);
  learner.materials.stone = 1;
  const disabled = cloneWorld(world); disabled.learningEnabled = false;
  assert.equal(cooperate(disabled, disabled.people[2]!, emit(disabled)), false);
  assert.equal(craftTechnology(disabled, disabled.people[3]!, recipe.id), false);
  assert.equal(cooperate(world, teacher, emit(world)), true);
  const work = world.technology.ledger.work, energy = learner.energy;
  craftTechnology(world, learner, recipe.id);
  while (learner.technology.project) { world.tick++; craftTechnology(world, learner, recipe.id); }
  assert.equal(learner.materials.stone, 0); assert.ok(learner.energy < energy);
  assert.equal(world.technology.ledger.work - work, technologyWorkCost(edge));
  assert.equal(learner.technology.items[0]!.recipeId, recipe.id);
  assert.equal(learner.technology.competence[recipe.id]!.successes, 1);
  const source = tileAt(world, learner)!; source.wood = 3;
  learner.action = 'gather'; learner.work = 17;
  const withoutTool = cloneWorld(world), controlLearner = withoutTool.people[3]!;
  assert.equal(transferTechnologyItem(withoutTool, controlLearner, withoutTool.people[2]!, controlLearner.technology.items[0]!.id), true);
  const stock = technologyStock(learner).reduce((total, entry) => total + entry.mass, 0);
  stepWorld(world); stepWorld(withoutTool);
  assert.ok(learner.materials.wood > controlLearner.materials.wood);
  assert.ok(source.wood < tileAt(withoutTool, learner)!.wood!);
  assert.ok(learner.technology.competence[recipe.id]!.benefit > 0);
  assert.equal(technologyStock(learner).reduce((total, entry) => total + entry.mass, 0), stock, 'tool wear becomes carried residue');
  assert.equal(learner.technology.learnedFrom[0]!.teacherId, teacher.id);
  assertTechnology(world);
});
