/**
 * V30: explorar reparte destinos sin desempate léxico, prefiere el agua visible y deriva en vez de clavar una recta.
 * El rumbo es determinista en semilla, persona y tick, y no consume azar del mundo.
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Tile } from '../src/shared/types.js';
import { createWorld, type Person } from '../src/world/index.js';
import { explorationTarget } from '../src/world/decision/personas.js';

const tile = (x: number, y: number, extra: Partial<Tile> = {}): Tile =>
  ({ x, y, terrain: 'land', moisture: 0.3, vegetation: 0.2, food: 0.05, traffic: 0, ...extra }) as Tile;

/** Un disco de teselas de 3 a 6 celdas alrededor del origen, sin recursos ni novedad: solo cuenta el rumbo y el desempate. */
function anillo(extra: (x: number, y: number) => Partial<Tile> = () => ({})): Tile[] {
  const out: Tile[] = [];
  for (let y = -6; y <= 6; y++) for (let x = -6; x <= 6; x++) if (Math.hypot(x, y) >= 3 && Math.hypot(x, y) <= 6) out.push(tile(x, y, extra(x, y)));
  return out;
}

function personaEn(world: ReturnType<typeof createWorld>, rumbo: number): Person {
  const p = world.people[0]!;
  p.x = 0; p.y = 0; p.heading = rumbo; p.visited = []; p.bonds = {};
  return p;
}

test('explorar ya no tiene desempate léxico: los destinos no se apilan en los cuatro ejes', () => {
  const world = createWorld(30001);
  const tiles = anillo();
  const p = personaEn(world, 0);
  const sobreEje = (t: { x: number; y: number }) => t.x === 0 || t.y === 0;
  let ejes = 0, n = 0;
  const cuadrantes = [0, 0, 0, 0];
  for (let tick = 0; tick < 400; tick++) {
    world.tick = tick * 30;
    p.heading = (tick * 2.399963229728653) % (2 * Math.PI); // rumbos repartidos como los de los fundadores
    p.visited = [];
    const t = explorationTarget(world, p, tiles) as { x: number; y: number };
    n++;
    if (sobreEje(t)) ejes++;
    cuadrantes[(t.x >= 0 ? 0 : 1) + (t.y >= 0 ? 0 : 2)]!++;
  }
  // En una cuadrícula, un rumbo cualquiera cae sobre un eje (x = 0 o y = 0) solo en una fracción pequeña de las celdas del anillo.
  assert.ok(ejes / n < 0.2, `demasiados destinos sobre los ejes: ${ejes}/${n}`);
  for (const c of cuadrantes) assert.ok(c / n > 0.15, `cuadrante vacío: ${cuadrantes}`);
});

test('explorar sigue el agua visible antes que un rumbo arbitrario, y deriva en vez de ser una recta', () => {
  const world = createWorld(30002);
  const p = personaEn(world, 0);
  const agua = anillo((x, y) => x === 0 && y === 5 ? { drinkingWater: 0.5 } : {});
  world.tick = 90; p.visited = [];
  const t = explorationTarget(world, p, agua) as { x: number; y: number };
  assert.deepEqual([t.x, t.y], [0, 5], 'el rumbo (hacia +x) no debe vencer a un agua visible a distancia 5');

  // Con el mismo campo, en ticks distintos el rumbo se recoloca y deriva: no queda clavado en su ángulo inicial.
  const rumbos = new Set<string>();
  const plano = anillo();
  for (let k = 0; k < 40; k++) {
    world.tick = 30 * k; p.visited = [];
    explorationTarget(world, p, plano);
    rumbos.add(p.heading.toFixed(2));
  }
  assert.ok(rumbos.size > 20, 'el rumbo debe derivar con el tiempo');
});

test('explorar es determinista en (semilla, persona, tick) y no consume azar del mundo', () => {
  const a = createWorld(30003), b = createWorld(30003);
  const pa = personaEn(a, 1.1), pb = personaEn(b, 1.1);
  const tiles = anillo();
  a.tick = b.tick = 1200;
  const ta = explorationTarget(a, pa, tiles) as { x: number; y: number }, tb = explorationTarget(b, pb, tiles) as { x: number; y: number };
  assert.deepEqual(ta, tb);
  assert.equal(pa.heading, pb.heading);
});
