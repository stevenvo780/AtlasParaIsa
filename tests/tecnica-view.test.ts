/** Panel Oficios: distingue ausencia de ceros grabados, no corta palabras en las etiquetas y no afirma habituación ni diversidad sin el dato. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { createWorld, projectWorld, stepWorld } from '../src/world/index.js';
import { etiquetaEnDosLineas, origenReceta } from '../src/client/technology-art.js';
import { tecnicaGrabada } from '../src/client/tecnica-grabada.js';
import type { WorldView } from '../src/shared/types.js';
import { resumenVivo } from '../src/server/resumen-vivo.js';
import { paramsOf } from '../src/world/params.js';

test('Oficios distingue datos ausentes de ceros grabados y muestra los tres bloques por alcance', () => {
  const view = projectWorld(createWorld(51926));
  const vacia = { ...view, people: [], structures: [], technology: undefined, organization: undefined, chemistry: undefined,
    materia: undefined, sustancias: undefined, reaccionObservada: undefined, tecnicaMundo: undefined, reacciones: undefined };

  // El panel no desaparece (tres bloques siempre visibles); la ausencia se dice por bloque y con causa.
  for (const nivel of [null, 0, 1] as const) {
    const html = tecnicaGrabada(vacia, nivel, true);
    assert.match(html, /data-oficios-alcance="mundo"/);
    assert.match(html, /data-oficios-alcance="tecnica-global"/);
    assert.match(html, /data-oficios-alcance="camara"/);
    assert.match(html, /data-tecnica-ausente/);
    assert.match(html, /data-dato-ausente/, 'la técnica global ausente dice su causa, no un cero pelado');
  }
  const persona = { ...view.people[0]!, tecnicaVista: { recetas: [], omitidas: 0, proceso: null, intentos: 0 } };
  const grabada = tecnicaGrabada({ ...vacia, people: [persona] }, 0, true);
  assert.match(grabada, /Habitantes con recetas<\/span><strong>0<\/strong>/);
  assert.match(grabada, /Recetas distintas<\/span><strong>0<\/strong>/);
  assert.doesNotMatch(grabada, /data-tecnica-ausente/);
});

test('M9: las etiquetas del grafo van en dos líneas sin cortar palabras', () => {
  assert.deepEqual(etiquetaEnDosLineas('Dar forma · Entrelazar · Comprimir 1733'), ['Dar forma · Entrelazar', 'Comprimir 1733']);
  assert.deepEqual(etiquetaEnDosLineas('Usar · Desgastar · Unir · Calentar · Enfriar · Enfriar · Dar forma 2058'), ['Usar · Desgastar · Unir', 'Calentar … 2058'], 'el número que identifica el procedimiento no se pierde');
  for (const texto of ['Usar · Desgastar · Unir · Calentar · Enfriar · Enfriar · Dar forma 2058', 'Reciclar · Entrelazar 12', 'Procedimiento fuera de esta vista']) {
    const lineas = etiquetaEnDosLineas(texto);
    assert.ok(lineas.length <= 2);
    const palabras = new Set(texto.split(/\s+/));
    for (const linea of lineas) for (const palabra of linea.split(' ')) assert.ok(palabra === '…' || palabras.has(palabra), `«${palabra}» es una palabra entera de «${texto}»`);
    assert.ok(lineas.every(linea => linea.length <= 24 || !linea.includes(' ')));
  }
});

test('M9: Oficios muestra la diversidad con su paso y nunca «Proceso N»', () => {
  const world = createWorld(51926);
  for (let i = 0; i < 400; i++) stepWorld(world);
  const view = projectWorld(world);
  // Oficios ya no dibuja `technologyPane` (catálogo `technology.dynamics`, «Recetas enseñadas», «Productos reutilizados»):
  // la diversidad de oficios sale de `tecnicaGrabada`, sobre `stats.diversidad`.
  const html = tecnicaGrabada(view, null);
  assert.doesNotMatch(html, /Recetas enseñadas|Productos reutilizados/);
  const paso = view.stats!.statsTick!.toLocaleString('es-CO');
  const nota = `Diversidad de oficios</span><strong>\\d+ %</strong><small>Reparto de los oficios dominantes[^<]*medido en el paso ${paso}`;
  if (view.stats!.diversidad) assert.match(html, new RegExp(nota));
  // La habituación solo se afirma si el mundo mostrado la aplica (el dato llega en RuntimeStats.conducta).
  assert.doesNotMatch(html, /habituación/i, 'sin el dato no se afirma la ley');
  const conPerf = (conducta: { habituacion: number }): string => tecnicaGrabada({ ...view, performance: { conducta } as WorldView['performance'] }, null);
  assert.equal(paramsOf(world).conducta.habituacion, 0.35, 'reglas 10: los mundos nuevos la aplican');
  if (view.stats!.diversidad) assert.match(conPerf(resumenVivo(world).conducta!), /Con habituación: lo que alguien ya practicó mucho le atrae menos/);
  assert.doesNotMatch(conPerf({ habituacion: 0 }), /habituación/i);
  assert.doesNotMatch(html, /tiende a lo que practica/, 'la habituación hace lo contrario: resta valor a repetir');
  assert.doesNotMatch(html, /Proceso \d/);
  assert.doesNotMatch(html, /1 ejecuciones/);
  assert.match(origenReceta({ inventorId: 'neighbor-desconocido', tick: 2500 }), /^Inventada por un habitante que este navegador no ha visto el día 2\.$/);
  assert.equal(origenReceta({}), '', 'sin autor no se dice nada');
  assert.equal(origenReceta({ inventorId: 'neighbor-x' }), 'Inventada por un habitante que este navegador no ha visto.', 'sin paso no se inventa un día');
});
