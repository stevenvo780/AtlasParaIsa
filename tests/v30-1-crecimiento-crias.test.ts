/**
 * V30.1 — regresión de la extinción pública de V30 (semilla 3962961108, día 34,31).
 *
 * En V30 el apetito de tejido apremiaba la mitad que el hambre (`PESO_CRECIMIENTO = 0,5`). Una cría recién nacida tiene un
 * basal minúsculo, así que su hambre real queda < 0,5 y su apetito total ≤ 0,5: comer puntuaba ≤ 0,7 y perdía contra
 * explorar, descansar o un oficio. Las crías G1/G2 quedaron en 3–10 kg (salud = tejido / masa adulta < SALUD_FERTIL) toda
 * su vida y murieron sin descendencia. La ley: lo que le falta al cuerpo para formar el tejido que puede sintetizar en
 * un tránsito apremia en proporción a lo que de verdad le queda por sintetizar en ese tránsito; quien crece a todo ritmo
 * (cría) o gesta lo siente entero; el adulto completo no tiene tejido que formar y no lo siente.
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import { choose } from '../src/world/decision/personas.js';
import { escalon } from '../src/shared/interruptores.js';
import { createWorld, stepWorld, TICKS_PER_DAY, type Person, type World } from '../src/world/index.js';
import { parseParams } from '../src/world/params.js';
import { apetitoDeTejido, fundarCuerpo, masaLote, plantillaHumana } from '../src/world/materia/cuerpo.js';
import { ctxMateriaDe } from '../src/world/motor/acceso.js';
import { conservacion, sustanciasDe } from '../src/world/materia/ley-mundo.js';
import { MASA_ADULTA_HUMANA, SALUD_FERTIL } from '../src/shared/naturaleza.js';
import { porQueNoCria } from '../src/world/natalidad.js';
import { aguaParaTejido } from '../src/world/materia/cuerpo.js';

function escenario(seed = 51926): { mundo: World; persona: Person } {
  const params = parseParams({ v23: escalon('intentos'), motor: { hilos: 1, gpu: [] } });
  const mundo = createWorld(seed, params);
  stepWorld(mundo);
  const persona = mundo.people.find(p => p.role === 'neighbor')!;
  assert.ok(persona.cuerpo);
  return { mundo, persona };
}

/** Lleva a la persona a una celda de tierra con alimento y sin fauna en su ventana (r = 7 + 2), para medir comer frente a
 * un oficio sin que la caza entre en juego. */
function aCeldaConComidaSinFauna(mundo: World, persona: Person): void {
  const vivos = mundo.animals.filter(a => a.health > 0);
  const celda = mundo.tiles.find(t => t.terrain !== 'water' && t.food > 0.3
    && !vivos.some(a => Math.max(Math.abs(a.x - t.x), Math.abs(a.y - t.y)) <= 9));
  assert.ok(celda, 'el escenario tiene una celda con alimento lejos de la fauna');
  persona.x = celda.x; persona.y = celda.y;
}

/** La persona pasa a tener el cuerpo de una recién nacida (m0) bien nutrida en energía y agua. */
function hacerCria(mundo: World, persona: Person): void {
  const c = ctxMateriaDe(mundo), p = plantillaHumana(c);
  persona.cuerpo = fundarCuerpo(c, p.id, p.m0, 0.8, 0.8);
  persona.demography.age = Math.round(0.2 * TICKS_PER_DAY);
}

/** Un oficio tranquilo, aprendido como provechoso al máximo que permite el aprendizaje (±0,3), compite con comer. */
function conOficio(persona: Person, hambre: number): void {
  Object.assign(persona, { hunger: hambre, thirst: 0.2, fatigue: 0.2, values: { 'ready:research': 0.3, 'ready:craft': 0.3, 'ready:repair': 0.3, 'ready:explore': 0.3 } });
}

test('V30.1: una cría con hambre < 0,5 y déficit de tejido elige comer antes que un oficio', () => {
  const { mundo, persona } = escenario();
  hacerCria(mundo, persona);
  aCeldaConComidaSinFauna(mundo, persona);
  const c = ctxMateriaDe(mundo);
  assert.ok(apetitoDeTejido(c, persona.cuerpo!) > 0.9, 'la recién nacida no tiene proteína para el tejido de un tránsito');
  conOficio(persona, 0.3);
  choose(mundo, persona);
  assert.equal(persona.action, 'eat', `la cría debe comer para crecer (eligió ${persona.action}: ${persona.reason})`);
  const { esperado, hallado } = conservacion(c);
  assert.deepEqual(hallado, esperado);
});

test('V30.1: el adulto completo con la misma hambre no come por tejido y sigue con su oficio', () => {
  const { mundo, persona } = escenario();
  aCeldaConComidaSinFauna(mundo, persona);
  const c = ctxMateriaDe(mundo);
  assert.ok(masaLote(c, persona.cuerpo!.tejido) >= MASA_ADULTA_HUMANA * 0.999);
  conOficio(persona, 0.3);
  choose(mundo, persona);
  assert.notEqual(persona.action, 'eat', 'sin tejido que formar, el hambre leve no aplasta el trabajo');
});

test('V30.1: una cría con comida a mano prioriza alimentarse al inicio y crece en su primer medio día', { timeout: 600_000 }, t => {
  const { mundo, persona } = escenario();
  hacerCria(mundo, persona);
  aCeldaConComidaSinFauna(mundo, persona);
  const c = ctxMateriaDe(mundo), id = persona.id, m0 = masaLote(c, persona.cuerpo!.tejido);
  const ticks = TICKS_PER_DAY / 2;
  const ventanaInicial = 400;
  let comiendoAlInicio = 0, comiendo = 0, oficios = 0, vivos = 0, masa = m0;
  for (let t = 0; t < ticks; t++) {
    stepWorld(mundo);
    const p = mundo.people.find(q => q.id === id);
    if (!p?.cuerpo || p.demography.deathCause !== null) break;
    vivos++;
    if (p.action === 'eat' || p.action === 'hunt') {
      comiendo++;
      if (t < ventanaInicial) comiendoAlInicio++;
    }
    if (p.action === 'explore' || p.action === 'research' || p.action === 'craft' || p.action === 'repair' || p.action === 'invent' || p.action === 'build' || p.action === 'farm' || p.action === 'gather' || p.action === 'forage' || p.action === 'cooperate') oficios++;
    masa = masaLote(c, p.cuerpo.tejido);
  }
  assert.equal(vivos, ticks, 'la cría sobrevive el medio día');
  // V35 cambia qué ración elige la cría. Se mide la prioridad al inicio y la ganancia material en toda la ventana.
  assert.ok(comiendoAlInicio / ventanaInicial >= 0.4, `la cría se alimenta ${comiendoAlInicio}/${ventanaInicial} ticks iniciales`);
  assert.ok(oficios / vivos < 0.05, `la cría dedica el ${(100 * oficios / vivos).toFixed(1)} % a oficios/explorar`);
  assert.ok(masa >= 1.05 * m0, `la cría pasa de ${m0.toFixed(2)} a ${masa.toFixed(2)} kg de tejido en medio día`);
  t.diagnostic(`eat+hunt ${comiendoAlInicio}/${ventanaInicial} al inicio y ${comiendo}/${vivos} en total, oficios ${oficios}, tejido ${m0} → ${masa} kg.`);
});

/** Una celda con agua para beber, sin fauna cerca (la caza no entra en juego). */
function aCeldaConAgua(mundo: World, persona: Person): void {
  const vivos = mundo.animals.filter(a => a.health > 0);
  const celda = mundo.tiles.find(t => (t.drinkingWater ?? 0) > 0.3 && !vivos.some(a => Math.max(Math.abs(a.x - t.x), Math.abs(a.y - t.y)) <= 9));
  assert.ok(celda, 'el escenario tiene una celda con agua lejos de la fauna');
  persona.x = celda.x; persona.y = celda.y;
}

test('V30.1: una cría con proteína ya disponible y déficit de agua para el tejido bebe antes que seguir con su oficio', () => {
  const { mundo, persona } = escenario();
  const c = ctxMateriaDe(mundo), pl = plantillaHumana(c);
  // Cría con poca agua en la reserva y proteína/orgP/grasa de sobra en el tubo: el tejido se frena solo por el agua.
  persona.cuerpo = fundarCuerpo(c, pl.id, pl.m0, 0.8, 0.05);
  persona.demography.age = Math.round(0.2 * TICKS_PER_DAY);
  aCeldaConAgua(mundo, persona);
  const { proteina, orgP, CH2 } = sustanciasDe(c);
  c.materia.fuente(persona.cuerpo.digestivo, Float64Array.of(proteina, 2_000_000, orgP, 1_000_000, CH2, 1_000_000), c.libro);
  assert.ok(apetitoDeTejido(c, persona.cuerpo) < 0.05, 'la proteína y el fósforo ya están en el tubo: no hay apetito de tejido');
  const falta = aguaParaTejido(c, persona.cuerpo);
  assert.ok(falta > 0, 'al tejido le falta agua para incorporar lo que ya tiene');
  conOficio(persona, 0.1);
  persona.thirst = 0.2;
  choose(mundo, persona);
  assert.equal(persona.action, 'drink', `la sed de tejido no queda aplastada por el oficio (eligió ${persona.action}: ${persona.reason})`);
});

test('V30.1: la cría que crece supera SALUD_FERTIL y deja de estar bloqueada por «salud»; la estancada en m0 no', () => {
  const { mundo, persona } = escenario();
  const c = ctxMateriaDe(mundo), pl = plantillaHumana(c);
  const adulta = persona.demography.age;
  assert.notEqual(porQueNoCria(mundo, persona), 'salud', 'el adulto fundador no está bloqueado por salud');
  persona.cuerpo = fundarCuerpo(c, pl.id, pl.m0, 0.8, 0.8);
  assert.equal(porQueNoCria(mundo, persona), 'salud', 'estancada en m0 (salud ≈ m0 / masa adulta): bloqueada por salud');
  assert.ok(pl.m0 / MASA_ADULTA_HUMANA < SALUD_FERTIL);
  const crecida = (SALUD_FERTIL + 0.05) * MASA_ADULTA_HUMANA;
  persona.cuerpo = fundarCuerpo(c, pl.id, crecida, 0.8, 0.8);
  assert.ok(masaLote(c, persona.cuerpo.tejido) / MASA_ADULTA_HUMANA >= SALUD_FERTIL);
  assert.equal(persona.demography.age, adulta);
  assert.notEqual(porQueNoCria(mundo, persona), 'salud', 'con tejido ≥ SALUD_FERTIL de la masa adulta, la salud ya no la bloquea');
});
