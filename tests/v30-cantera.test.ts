/**
 * V30: una obra nueva acarrea roca a dos o tres celdas, paga el esfuerzo y conserva la materia.
 * No abre otra obra mientras haya una sin terminar a la vista.
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import { escalon } from '../src/shared/interruptores.js';
import { createWorld, stepWorld, tileAt, assertWorld } from '../src/world/index.js';
import { parseParams } from '../src/world/params.js';
import { completeConstruction, constructionOpportunity } from '../src/world/inventions.js';
import { conservacion, rocaDe } from '../src/world/materia/ley-mundo.js';
import { celdaObra, estadoObra } from '../src/world/materia/piezas.js';
import { reservaJ } from '../src/world/materia/cuerpo.js';
import { ctxMateriaDe } from '../src/world/motor/acceso.js';
import { addEvent } from '../src/world/mundo/crear.js';

/** Mundo con obra material donde alguien está a 2–3 celdas de la roca más cercana: sin roca bajo los pies ni en los bordes. */
function escena(semilla: number) {
  const mundo = createWorld(semilla, parseParams({ v23: escalon('obra'), motor: { hilos: 1, gpu: [] } }));
  stepWorld(mundo);
  const c = ctxMateriaDe(mundo);
  for (const persona of mundo.people) {
    if (persona.role !== 'neighbor' || !persona.cuerpo || !persona.carga || mundo.structures.some(s => s.x === persona.x && s.y === persona.y)) continue;
    const sitio = (dx: number, dy: number) => ({ x: persona.x + dx, y: persona.y + dy });
    const lejos = [[2, 0], [-2, 0], [0, 2], [0, -2], [2, 1], [-2, 1]].find(([dx, dy]) => {
      const t = tileAt(mundo, sitio(dx!, dy!));
      return t && t.terrain !== 'water' && (t.stone ?? 0) > 0 && celdaObra(c, sitio(dx!, dy!)) >= 0;
    });
    if (!lejos) continue;
    // Se vacía la roca de las celdas a menos de 2: lo único que queda al alcance es la cantera lejana.
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
      const celda = celdaObra(c, sitio(dx, dy));
      if (celda >= 0) rocaDe(c, celda, 1e6);
    }
    const t0 = tileAt(mundo, persona)!;
    if ((t0.stone ?? 0) > 0 || t0.terrain === 'water' || t0.terrain === 'shelter') continue;
    return { mundo, c, persona, tile: t0, cantera: sitio(lejos[0]!, lejos[1]!) };
  }
  throw new Error('Sin escena con cantera a dos celdas en esta semilla');
}

test('una obra nueva se abre con roca a dos celdas: se acarrea pagando el esfuerzo y la materia se conserva', () => {
  const { mundo, c, persona, tile, cantera } = escena(7);
  const reserva = reservaJ(c, persona.cuerpo!);
  const rocaAntes = tileAt(mundo, cantera)!.stone ?? 0;
  const obra = completeConstruction(mundo, persona, tile, e => addEvent(mundo, e));
  assert.ok(obra, 'con una cantera dentro del radio la obra debe poder empezar');
  const e = estadoObra(obra)!;
  assert.ok(e.pendiente || e.piezas.length > 0, 'la pieza queda a medio asentar o ya asentada en la celda de la obra');
  assert.ok(reservaJ(c, persona.cuerpo!) < reserva, 'arrastrar la roca cuesta energía del cuerpo');
  assert.ok((tileAt(mundo, cantera)!.stone ?? 0) <= rocaAntes);
  assert.deepEqual(conservacion(c).hallado, conservacion(c).esperado);
  assert.doesNotThrow(() => assertWorld(mundo));
});

test('no se abre otra obra mientras haya una sin terminar a la vista', () => {
  const { mundo, c, persona, tile } = escena(7);
  const primera = completeConstruction(mundo, persona, tile, e => addEvent(mundo, e));
  assert.ok(primera && !estadoObra(primera)!.terminada);
  // Quien está junto a la obra sin terminar recibe esa obra como oportunidad, no una nueva en otra celda.
  const oportunidad = constructionOpportunity(mundo, persona);
  assert.ok(oportunidad);
  const objetivo = oportunidad.target!;
  assert.ok(objetivo);
  assert.ok(Math.hypot(objetivo.x - primera.x, objetivo.y - primera.y) < 1.5, 'la oportunidad apunta a la obra abierta');
  void c;
});
