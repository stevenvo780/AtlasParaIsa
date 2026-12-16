/** Causa de la muerte demográfica: la tirada de senescencia no cambia quién muere, y con privación sostenida la causa rotulada es hambre, sed o exposición. */
import test from 'node:test';
import assert from 'node:assert/strict';
import type { DemographicActor, DemographicDeathCause, DemographicEnvironment } from '../src/shared/demography.js';
import { demographicTraits, DEMOGRAPHY_TICKS_PER_DAY as DAY, initialDemography, updateDemography,
  type DetalleDemografia } from '../src/world/demography.js';
import { founderGenome, localRandom } from '../src/world/genetics.js';
import { DEFAULT_PARAMS } from '../src/world/params.js';

const traits = demographicTraits(founderGenome(431, 'x', { curiosity: 0.5, sociability: 0.5, industriousness: 0.5, care: 0.5, resilience: 0.5 }));
const entorno = (tick: number, exposure = 0): DemographicEnvironment =>
  ({ exposure, shelter: 0, protected: false, seed: 431, tick: tick * DAY, senescence: DEFAULT_PARAMS.cuerpo });
const cuerpo = (id: number, edad: number, vitality: number, hunger: number, thirst: number): DemographicActor =>
  ({ id: `b${id}`, state: { ...initialDemography(Math.round(traits.maximumAge * edad)), vitality, health: 1 }, traits, hunger, thirst, energy: 0.5, fatigue: 0.2 });

/** Todas las tiradas que matan por la senescencia sobre una rejilla de cuerpos y días, con su causa. */
function barrido(edad: number, vitality: number, hunger: number, thirst: number, exposure: number) {
  const filas: { id: string; tick: number; causa: DemographicDeathCause | null; sorteo: boolean; riesgo: number }[] = [];
  for (let id = 0; id < 400; id++) for (let tick = 0; tick < 60; tick++) {
    const detalle: DetalleDemografia = { reparacion: 0, desgasteEdad: 0, saludAntesSorteo: 0 };
    const a = cuerpo(id, edad, vitality, hunger, thirst);
    const r = updateDemography(a, entorno(tick, exposure), DAY, detalle);
    filas.push({ id: a.id!, tick, causa: r.death, sorteo: detalle.sorteo === true, riesgo: r.senescenceRisk });
  }
  return filas;
}
const porSorteo = (filas: ReturnType<typeof barrido>) => filas.filter(f => f.sorteo && f.causa);

test('S4: una muerte por la tirada con hambre, sed o exposición sostenidas se atribuye a la privación', () => {
  for (const [nombre, hambre, sed, exposicion] of [['starvation', 0.75, 0.1, 0], ['dehydration', 0.1, 0.78, 0], ['exposure', 0.1, 0.1, 0.5]] as const) {
    const muertes = porSorteo(barrido(0.95, 0.05, hambre, sed, exposicion));
    assert.ok(muertes.length > 0, `${nombre}: la rejilla produce muertes por tirada`);
    assert.ok(muertes.some(m => m.causa === nombre), `${nombre}: alguna muerte por tirada se atribuye a la privación`);
    assert.ok(muertes.every(m => m.causa === nombre), `${nombre}: ninguna se esconde bajo senescence`);
  }
});

test('S4: un viejo sano sigue muriendo de senescence', () => {
  const muertes = porSorteo(barrido(0.99, 1, 0.1, 0.1, 0));
  assert.ok(muertes.length > 0);
  assert.ok(muertes.every(m => m.causa === 'senescence'), 'sin privación toda tirada es vejez');
});

test('S4: rotular la causa no cambia quién muere ni cuándo (la tirada es la de siempre)', () => {
  for (const [vitality, hambre] of [[0.1, 0.75], [1, 0.1], [0.1, 0.1]] as const) {
    for (const f of barrido(0.97, vitality, hambre, 0.1, 0)) {
      const a = cuerpo(Number(f.id.slice(1)), 0.97, vitality, hambre, 0.1);
      const r = updateDemography(a, entorno(f.tick), DAY);
      const tira = f.riesgo > 0 && localRandom(431, `senescence:${a.id}:${f.tick * DAY}`)() < f.riesgo;
      // Con salud entera la única vía de muerte es la tirada: muere exactamente quien la pierde, sea cual sea la causa.
      assert.equal(f.causa !== null, tira, `${f.id}@${f.tick}`);
      assert.equal(f.sorteo, tira && r.death !== null);
    }
  }
});

test('S4: la misma entrada da la misma causa (pura en estado, entorno, semilla, id y tick)', () => {
  const a = cuerpo(7, 0.97, 0.05, 1, 0.1);
  for (let tick = 0; tick < 60; tick++) {
    const x = updateDemography(a, entorno(tick), DAY), y = updateDemography(a, entorno(tick), DAY);
    assert.deepEqual(x, y);
  }
});

test('S4: el diagnóstico de tirada informa solo la transición observada', () => {
  const detalle: DetalleDemografia = { reparacion: 0, desgasteEdad: 0, saludAntesSorteo: 0 };
  const ambiente = entorno(0);
  const viejo = cuerpo(0, 10, 0.05, 1, 0.1);
  assert.equal(updateDemography(viejo, ambiente, 1, detalle).death, 'senescence');
  assert.equal(detalle.sorteo, true);
  const joven = cuerpo(0, 0.1, 1, 0.1, 0.1);
  assert.equal(updateDemography(joven, ambiente, 1, detalle).death, null);
  assert.equal(detalle.sorteo, false);
});
