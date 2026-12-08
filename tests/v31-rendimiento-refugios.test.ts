/** V31 frente 3 — obras: ninguna obra queda registrada sin una pieza asentada o en preparación. */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createApp } from '../src/server/app.js';
import { anotarFalloGuardado } from '../src/server/fallo-guardado.js';
import { Store } from '../src/server/store.js';
import { Rol } from '../src/world/materia/tipos.js';
import { materiaReal } from './lib/materia-real.js';
import { DEFAULT_PARAMS } from '../src/world/params.js';
import { escalon } from '../src/shared/interruptores.js';
import type { StructureView } from '../src/shared/life.js';
import { completeConstruction } from '../src/world/inventions.js';
import { obraSinPieza, type EstadoObra } from '../src/world/materia/piezas.js';
import { crearMotor } from '../src/world/motor/coordinador.js';
import { createWorld } from '../src/world/index.js';
import { parseParams } from '../src/world/params.js';
import { tileAt } from '../src/world/spatial.js';

function mundoConObra() {
  const mundo = createWorld(7, parseParams({ v23: escalon('obra') }));
  const motor = crearMotor(mundo, { hilos: 1, gpu: [], decisionGpu: 'siempre', verificar: false, semilla: 7 });
  motor.paso([]);
  return { mundo, motor, cerrar: () => motor.cerrar() };
}

const vacia = (id: string, x: number, y: number): StructureView & { obraMaterial: EstadoObra } => ({
  id, x, y, cells: [{ x, y }], blueprintId: 'blueprint-base', name: 'Obra', components: [], condition: 0, water: 0, food: 0, uses: 0,
  builtAt: 0, builderId: null, obraMaterial: { piezas: [], pendiente: null, agua: -1, comida: -1, terminada: false },
});

test('una obra que no llega a preparar su primera pieza no queda registrada', async t => {
  const { mundo, cerrar } = mundoConObra();
  t.after(cerrar);
  const persona = mundo.people.find(p => { const tile = tileAt(mundo, p); return tile && tile.terrain !== 'water' && tile.terrain !== 'shelter'; })!;
  const tile = tileAt(mundo, persona)!;
  // Hay cantera según la tesela, pero ninguna roca latente que arrancar: el arranque falla tras reservar la estructura.
  tile.stone = 3;
  const antes = mundo.structures.length;
  const obra = completeConstruction(mundo, persona, tile, e => ({ ...e, id: 'v31-prueba', tick: mundo.tick }));
  assert.equal(obra, null);
  assert.equal(mundo.structures.length, antes, 'no se añadió ninguna estructura');
  assert.equal(mundo.structures.filter(s => obraSinPieza(s)).length, 0);
});

test('el paso de las obras retira las obras sin pieza heredadas y no toca las que tienen pieza', async t => {
  const { mundo, motor, cerrar } = mundoConObra();
  t.after(cerrar);
  const libres = mundo.tiles.filter(x => x.terrain !== 'water' && x.terrain !== 'shelter' && !mundo.structures.some(s => s.x === x.x && s.y === x.y));
  const tile = libres.find(x => libres.some(y => y.x === x.x + 1 && y.y === x.y))!;
  const huerfana = vacia('structure-v31-huerfana', tile.x, tile.y);
  const enPreparacion = vacia('structure-v31-en-preparacion', tile.x + 1, tile.y);
  enPreparacion.obraMaterial.pendiente = { x: tile.x + 1, y: tile.y, lote: -1, proceso: null, trabajoJ: 0 };
  mundo.structures.push(huerfana, enPreparacion);
  assert.equal(obraSinPieza(huerfana), true);
  assert.equal(obraSinPieza(enPreparacion), false);
  const existentes = mundo.structures.filter(s => s !== huerfana).length;
  for (let i = 0; i < 12; i++) motor.paso([]);
  assert.equal(mundo.structures.includes(huerfana), false, 'la obra sin pieza se retira en el siguiente paso de obras');
  assert.equal(mundo.structures.includes(enPreparacion), true, 'una obra con pieza en preparación se conserva');
  assert.equal(mundo.structures.length, existentes);
});

test('un guardado rechazado deja su motivo completo en guardado-fallido.log junto al mundo', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'v31-fallo-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const store = new Store(join(dir, 'world.sqlite'));
  const app = createApp({ store, origin: 'http://127.0.0.1:1', password: 'v31-fallo-guardado-clave', manual: true, seed: 51926, params: DEFAULT_PARAMS });
  t.after(async () => { await app.close(); store.close(); });
  for (let n = 0; n < 3; n++) app.stepOnce();
  const registro = join(dir, 'guardado-fallido.log');
  assert.equal(existsSync(registro), false);
  store.save = () => { throw new Error('Estado de vida o estructuras inválido. Prueba V31.'); };
  const mudo = console.error; console.error = () => {};
  try { app.stepOnce(); } finally { console.error = mudo; }
  assert.equal(app.failed, true);
  assert.match(app.motivoPausa ?? '', /Prueba V31/);
  const texto = readFileSync(registro, 'utf8');
  assert.match(texto, /paso=\d+/);
  assert.match(texto, /Estado de vida o estructuras inválido\. Prueba V31\./);
  assert.match(texto, /at /, 'incluye la pila');
});

test('anotar un fallo en una base en memoria o ilegible no lanza', () => {
  assert.equal(anotarFalloGuardado(':memory:', 1, new Error('x')), undefined);
  assert.equal(anotarFalloGuardado('/no/existe/world.sqlite', 1, new Error('x')), undefined);
});

test('lotesPorRol da lo mismo que `lotes` rol a rol, también cuando no caben en el destino', t => {
  const m = materiaReal({ chunks: 1 });
  t.after(m.cerrar);
  const { arena } = m;
  const celdaA = 0, celdaB = 1, vacia = 2;
  const pedidos: [number, number][] = [[Rol.Objeto, celdaA], [Rol.Cadaver, celdaA], [Rol.Objeto, celdaA], [Rol.Pieza, celdaA], [Rol.Objeto, celdaA],
    [Rol.Suelo, celdaA], [Rol.Cadaver, celdaA], [Rol.Pieza, celdaB], [Rol.Objeto, celdaB]];
  for (const [rol, celda] of pedidos) arena.nuevo(rol as never, celda, 0);
  const roles = [Rol.Objeto, Rol.Cadaver, Rol.Pieza] as const;
  for (const celda of [celdaA, celdaB, vacia, 1e9, -1]) {
    for (const capacidad of [32, 2, 0]) {
      const destinos = roles.map(() => new Float64Array(capacidad)), cuentas = new Int32Array(3);
      arena.lotesPorRol!(celda, roles, destinos, cuentas);
      roles.forEach((rol, j) => {
        const esperado = new Float64Array(capacidad);
        const n = arena.lotes(celda, rol, esperado);
        assert.equal(cuentas[j], n, `cuenta del rol ${rol} en la celda ${celda}`);
        assert.deepEqual(destinos[j], esperado, `referencias del rol ${rol} en la celda ${celda}`);
      });
    }
  }
  const total = new Int32Array(3);
  arena.lotesPorRol!(celdaA, roles, roles.map(() => new Float64Array(8)), total);
  assert.deepEqual([...total], [3, 2, 1]);
});
