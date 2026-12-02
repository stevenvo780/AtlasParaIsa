import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { once } from 'node:events';
import { createApp } from '../src/server/app.js';
import { Store } from '../src/server/store.js';
import { freePort } from './lib/net.js';
import type { WorldView } from '../src/shared/types.js';
import { agregadoTecnicaMundo } from '../src/world/statistics.js';
import { resumenTecnica } from '../src/shared/tecnica-visible.js';
import type { TecnicaPersona } from '../src/shared/technology.js';
import { anotarReaccionAplicada, reaccionesObservadasDe, reaccionObservadaDe } from '../src/world/materia/reaccion-observada.js';
import { reducir } from '../src/server/cinta/reducir.js';
import { extraerDetalleCelda } from '../src/shared/cinta.js';
import { datoAusente, lineaNivel, reaccionDeObra } from '../src/client/inspector-view.js';
import { tecnicaGrabada } from '../src/client/tecnica-grabada.js';
import { juzgarDetalleCelda, ventanaMinima } from '../src/client/detalle-cinta.js';
import { paintStructureFromPieces } from '../src/client/structure-art.js';
import { desglose, seccionJuntos } from '../src/client/cooperacion-view.js';

const password = 'synthetic-test-password-only';

function vistaBase(): WorldView {
  return {
    version: 10, sequence: 1, tick: 100, day: 1, phase: 'day', weather: 'clear', width: 40, height: 28,
    tiles: [{ x: 3, y: 4, terrain: 'soil', moisture: 0.5, vegetation: 0.2, food: 0.1, fertility: 0.7 }],
    people: [{
      id: 'p1', name: 'Ana', role: 'neighbor', x: 3, y: 4, color: '#a4805b', action: 'craft', reason: 'fabrica',
      energy: 0.8, hunger: 0.2, fatigue: 0.1, need: 'material', recentMemory: null, craftFocus: 'Fabricación',
      tecnicaVista: {
        recetas: [{ id: 7, generacion: 2, usada: 90, padres: [], pasos: [{ op: 'romper', texto: 'Romper' }] }],
        omitidas: 0,
        proceso: { tipo: 'craft', receta: 7, paso: 1, total: 3, desde: 80, pasos: [{ op: 'romper', texto: 'Romper' }], x: 3, y: 4 },
        intentos: 5,
      },
    }],
    animals: [{ id: 'a1', species: 'hare', x: 3, y: 4, action: 'graze', reason: 'pasta', hunger: 0.1, thirst: 0.1, energy: 0.9, fatigue: 0, health: 1, generation: 1, parents: [], genes: { speed: 1, perception: 1, metabolism: 1, carnivory: 0, waterEfficiency: 1, camouflage: 1 }, age: 20 }],
    structures: [{
      id: 's1', x: 3, y: 4, blueprintId: 'b1', name: 'Refugio', components: ['frame', 'roof'], condition: 0.9,
      water: 0, food: 0, uses: 1, builtAt: 10, builderId: 'p1', cells: [{ x: 3, y: 4 }],
      piezas: [{ x: 3, y: 4, rol: 'pieza', forma: 1, principal: 5, masa: 2, T: 290 }],
    }],
    places: [], events: [], memories: [],
    stats: {
      population: 1, meanEnergy: 0.8, meanHunger: 0.2, meanFatigue: 0.1, meanThirst: 0.1, materials: { wood: 0, stone: 0 },
      actions: { craft: 1 }, biomes: {}, features: {}, totals: { trade: 4, constructionHelp: 3, hunts: 2, cultivations: 1, cooperation: 9 },
      generations: {}, history: [], scope: 'active-regions', wildlife: {},
      freshWater: 0, cultivatedTiles: 0, trailTiles: 0,
    },
    chemistry: { formulas: [], totalFormulas: 2, totalLots: 3, maxTemperatureTier: 1, byOperator: { grind: 1, wash: 0, heat: 1, bind: 0 } },
    tecnicaMundo: { tick: 100, recetasRecordadas: 12, conRecetas: 4, procesosEnCurso: 2, intentos: 30, porGeneracion: [[2, 12]] },
    reacciones: [{ tick: 99, veces: 1, a: 5, b: 0, nivel: 1, lote: 42, x: 3, y: 4 }],
    reaccionObservada: { tick: 99, veces: 1, a: 5, b: 0, nivel: 1, lote: 42, x: 3, y: 4 },
  } as WorldView;
}

test('V26 A: agregado de técnica de mundo entero cuenta distintas, con recetas, procesos e intentos', () => {
  const tecnica: TecnicaPersona = {
    recetas: [{ id: 7, usada: 1, generacion: 2, padres: [], vector: [] }, { id: 8, usada: 2, generacion: 2, padres: [], vector: [] }],
    proceso: { tipo: 'craft', receta: 7, generacion: 2, padres: [], proceso: { lote: 1, pasos: [], i: 0, desde: 0, x: 5, y: 6 } },
    avanzadoEn: 0, intentos: 3, ultimoIntento: 0,
  };
  const otra: TecnicaPersona = { recetas: [{ id: 7, usada: 3, generacion: 2, padres: [], vector: [] }], proceso: null, avanzadoEn: 0, intentos: 2, ultimoIntento: 0 };
  const agg = agregadoTecnicaMundo([{ technology: { tecnica } }, { technology: { tecnica: otra } }, { technology: {} }], 500);
  assert.equal(agg.recetasRecordadas, 2, 'la receta 7 compartida cuenta una vez');
  assert.equal(agg.conRecetas, 2);
  assert.equal(agg.procesosEnCurso, 1);
  assert.equal(agg.intentos, 5);
  assert.deepEqual(agg.porGeneracion, [[2, 2]]);
  assert.equal(agg.tick, 500);
});

test('V26 A: ProcesoVisible lleva la celda del proceso y la reacción puede llevar la suya', () => {
  const tecnica: TecnicaPersona = {
    recetas: [], proceso: { tipo: 'research', receta: 9, generacion: 1, padres: [], proceso: { lote: 3, pasos: [{ op: 'calentar', hasta: { T: 400 } }], i: 0, desde: 10, x: 11, y: 12 } },
    avanzadoEn: 0, intentos: 1, ultimoIntento: 0,
  };
  const vista = resumenTecnica(tecnica);
  assert.equal(vista.proceso?.x, 11);
  assert.equal(vista.proceso?.y, 12);
});

test('V26 A: el historial de reacciones guarda las últimas 8, de reciente a antigua', () => {
  const arena = {} as Parameters<typeof anotarReaccionAplicada>[0];
  for (let i = 0; i < 10; i++) {
    anotarReaccionAplicada(arena, { a: i + 1, b: 0, nivelT: 1 } as Parameters<typeof anotarReaccionAplicada>[1], 1, 100 + i, i * 200);
  }
  const lista = reaccionesObservadasDe(arena);
  assert.equal(lista.length, 8);
  assert.equal(lista[0]?.tick, 1800);
  assert.equal(reaccionObservadaDe(arena)?.tick, 1800);
});

test('V26 A: reducir L1 conserva resumen de técnica sin pasos, L2 craftFocus + chemistry resumida + tecnicaMundo', () => {
  const vista = vistaBase();
  const l1 = reducir(1, vista) as unknown as WorldView;
  const p1 = l1.people[0]!;
  assert.equal(p1.craftFocus, 'Fabricación');
  assert.equal(p1.tecnicaVista?.recetas[0]?.id, 7);
  assert.equal(p1.tecnicaVista?.recetas[0]?.pasos, undefined, 'L1 no viaja los pasos de la receta');
  assert.equal(p1.tecnicaVista?.proceso?.tipo, 'craft');
  assert.deepEqual(p1.tecnicaVista?.proceso?.pasos, []);
  assert.equal((p1 as { energy?: number }).energy, undefined, 'L1 sigue sin telemetría corporal');

  const l2 = reducir(2, vista) as unknown as WorldView;
  assert.equal(l2.people[0]?.craftFocus, 'Fabricación', 'L2 conserva craftFocus');
  assert.equal(l2.chemistry?.totalFormulas, 2);
  assert.equal(l2.chemistry?.maxTemperatureTier, 1);
  assert.deepEqual(l2.chemistry?.formulas, [], 'L2 solo conserva el resumen de chemistry');
  assert.equal(l2.tecnicaMundo?.recetasRecordadas, 12);
  assert.equal(l2.stats?.totals.trade, 4, 'L2 conserva stats');
  assert.ok(l2.densidades?.some(d => (d.fauna?.hare ?? 0) === 1), 'L2 lleva densidad de fauna por chunk');

  const l4 = reducir(4, vista) as unknown as WorldView;
  assert.equal(l4.tecnicaMundo?.conRecetas, 4);
  assert.deepEqual(l4.tiles, []);
});

test('V26 A/B: el detalle L0 de una celda generaliza a fauna, obra y tesela', () => {
  const vista = vistaBase();
  const detalle = extraerDetalleCelda(vista, 3, 4);
  assert.equal(detalle.persona?.id, 'p1');
  assert.equal(detalle.animal?.id, 'a1');
  assert.equal(detalle.estructura?.id, 's1');
  assert.equal(detalle.tesela?.x, 3);
  assert.deepEqual(ventanaMinima(3.7, 4.2), { x: 3, y: 4, w: 1, h: 1 });

  const chunk = { nivel: 0 as const, paso: 4, epoca: 0, t0: 100, t1: 100, hayMas: false, baseFrame: vista, deltas: [] };
  const juicio = juzgarDetalleCelda(chunk, { epoca: 0, tick: 100, x: 3, y: 4 });
  assert.ok(juicio.ok && juicio.detalle.animal?.id === 'a1');
  assert.equal(juzgarDetalleCelda({ ...chunk, nivel: 2 as const }, { epoca: 0, tick: 100, x: 3, y: 4 }).ok, false);
});

test('V26 B: DatoAusente dice la causa y la línea de nivel declara qué conserva cada nivel', () => {
  assert.match(datoAusente('nivel-resumido', 'El cuerpo'), /data-dato-ausente="nivel-resumido"/);
  assert.match(datoAusente('ley-apagada'), /ley que lo produce está apagada/);
  assert.doesNotMatch(datoAusente('no-pedido'), />—</);
  assert.match(lineaNivel(2), /data-linea-nivel="L2"/);
  assert.match(lineaNivel(2), /detalle exacto de una celda/);
  assert.equal(lineaNivel(0), '');
  assert.equal(lineaNivel(null), '');
});

test('V26 B: Oficios muestra tres bloques etiquetados por alcance y nunca un 0 de cámara como mundo', () => {
  const html = tecnicaGrabada(vistaBase(), null);
  assert.match(html, /data-oficios-alcance="mundo"/);
  assert.match(html, /data-oficios-alcance="tecnica-global"/);
  assert.match(html, /data-oficios-alcance="camara"/);
  assert.match(html, /12/, 'el agregado global se muestra en su bloque');
  assert.match(html, /data-reacciones/);
  const sinFichas = tecnicaGrabada({ ...vistaBase(), people: [], tecnicaMundo: undefined }, 2);
  assert.match(sinFichas, /data-tecnica-ausente|data-dato-ausente/);
});

test('V26 B: la reacción de una obra se busca en su huella, no se llama con undefined fijo', () => {
  const vista = vistaBase();
  assert.equal(reaccionDeObra(vista.structures![0]!, vista)?.lote, 42);
  assert.equal(reaccionDeObra({ ...vista.structures![0]!, x: 30, y: 30, cells: [{ x: 30, y: 30 }] }, vista), undefined);
});

test('V26 B: cooperación separa ayuda en obras de cazas', () => {
  const vista = vistaBase();
  const d = desglose(vista)!;
  assert.equal(d.ayudas, 3);
  const html = seccionJuntos(vista, []);
  assert.match(html, /Ayuda en obras/);
  assert.match(html, /Cazas/);
  assert.doesNotMatch(html, /Ayuda en obras y cacerías/);
});

test('V26 B: una obra 1×1 con piezas se pinta desde sus piezas, con grietas según condition', () => {
  const llamadas: string[] = [];
  const g = {
    set fillStyle(v: string) { llamadas.push(v); },
    fillRect(x: number, y: number, w: number, h: number) { llamadas.push(`rect:${x},${y},${w},${h}`); },
    beginPath() {}, moveTo() {}, lineTo() {}, closePath() {}, fill() { llamadas.push('fill'); },
  } as unknown as CanvasRenderingContext2D;
  paintStructureFromPieces(g, { ...vistaBase().structures![0]!, condition: 0.5 } as never, () => '#7a5d41');
  assert.ok(llamadas.includes('#7a5d41'), 'el muro usa el color de la sustancia de la pieza');
  assert.ok(llamadas.length > 8, 'cimiento, muro, cubierta y grietas se dibujan por celda');
});

async function agenciaFixture(t: { after: (f: () => unknown) => void }, opciones: { observerOnly?: boolean; agencyEnabled?: boolean }) {
  const dir = mkdtempSync(join(tmpdir(), 'carta-v26-'));
  const store = new Store(join(dir, 'world.sqlite'));
  const port = await freePort();
  const origin = `http://127.0.0.1:${port}`;
  const app = createApp({ store, password, origin, manual: true, seed: 42, ...opciones });
  app.server.listen(port, '127.0.0.1');
  await once(app.server, 'listening');
  t.after(async () => { await app.close(); store.close(); rmSync(dir, { recursive: true, force: true }); });
  const login = await fetch(origin + '/api/login', { method: 'POST', headers: { Origin: origin, 'Content-Type': 'application/json' }, body: JSON.stringify({ password }) });
  const cookie = login.headers.get('set-cookie')!.split(';')[0]!;
  const gesto = { id: 'v26-agencia-0001', kind: 'command', x: 20, y: 14, agentId: app.world.people[0]!.id, order: 'rest' };
  const enviar = (conCookie = true) => fetch(origin + '/api/gesture', {
    method: 'POST',
    headers: { Origin: origin, 'Content-Type': 'application/json', ...(conCookie ? { Cookie: cookie } : {}) },
    body: JSON.stringify(gesto),
  });
  return { app, origin, cookie, enviar };
}

test('V26 Q6B: sin agencia, el modo observador conserva el 410; con agencia autenticada, la orden pasa y sin sesión da 401', { timeout: 20_000 }, async t => {
  const sin = await agenciaFixture(t, { observerOnly: true });
  assert.deepEqual((await (await fetch(sin.origin + '/api/session', { headers: { Cookie: sin.cookie } })).json()),
    { authenticated: true, observerOnly: true });
  assert.equal((await sin.enviar()).status, 410, 'observer-only sin agencia sigue en 410');

  const con = await agenciaFixture(t, { observerOnly: true, agencyEnabled: true });
  const sesion = await (await fetch(con.origin + '/api/session', { headers: { Cookie: con.cookie } })).json();
  assert.equal(sesion.agencyEnabled, true, '/api/session expone agencyEnabled');
  assert.equal(sesion.observerOnly, true);
  assert.equal((await con.enviar(false)).status, 401, 'sin sesión sigue dando 401, no 410 ni 200');
  const pendiente = con.enviar();
  await new Promise(r => setTimeout(r, 30));
  con.app.stepOnce();
  const respuesta = await pendiente;
  assert.equal(respuesta.status, 200, await respuesta.clone().text());
  // Devolver autonomía también es una orden válida en modo agencia.
  const auto = await (async () => {
    const p = fetch(con.origin + '/api/gesture', {
      method: 'POST', headers: { Origin: con.origin, Cookie: con.cookie, 'Content-Type': 'application/json' },
      body: JSON.stringify({ id: 'v26-agencia-0002', kind: 'command', x: 20, y: 14, agentId: con.app.world.people[0]!.id, order: 'auto' }),
    });
    await new Promise(r => setTimeout(r, 30));
    con.app.stepOnce();
    return p;
  })();
  assert.equal(auto.status, 200);
});
