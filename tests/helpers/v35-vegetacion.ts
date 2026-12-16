/** Vegetación (V35 P2–P3): la lluvia de semillas usa el frente anterior, la página dormida publica cobertura cero y un dosel sin tronco vuelve a producir madera. */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { balanceConservacion, paramsDeEncender } from '../../scripts/lab/encender.mjs';
import type { Tile } from '../../src/shared/types.js';
import { comprobarInvariantes } from '../../src/world/invariantes.js';
import { columnasPastoPropio, leyMundo, masaPastoDeCelda } from '../../src/world/materia/ley-mundo.js';
import { CUENTA, MundoMaterial, totalesVacios } from '../../src/world/materia/mundo.js';
import { crearServicioQuimico } from '../../src/world/materia/servicio.js';
import { unidadesVacias } from '../../src/world/materia/vistas.js';
import { ctxMateriaDe } from '../../src/world/motor/acceso.js';
import { repartirPorTramos } from '../../src/world/motor/bloques.js';
import { duenoDe } from '../../src/world/motor/contexto.js';
import { unSoloDueno } from '../../src/world/motor/contratos.js';
import { crearMotor } from '../../src/world/motor/coordinador.js';
import { createWorld } from '../../src/world/mundo/crear.js';
import { parseParams } from '../../src/world/params.js';
import { ArenaTerreno } from '../../src/world/soa/terreno.js';

const sueloV35 = (x: number, y: number, vegetation: number): Tile => ({
  x, y, terrain: 'meadow', biome: 'grassland', moisture: 0.95, fertility: 1, vegetation, food: 0, wood: 0,
});
const SOL_V35 = { dt: 240, luz: 1, lluvia: false, evapScale: 0 };

test('P2: la lluvia de semillas del laboratorio usa el frente anterior, con cualquier orden de páginas', async t => {
  const q = crearServicioQuimico({ modo: 'inmediato' });
  t.after(() => q.cerrar());
  function correr(inverso: boolean, hojas: number, dormida = false) {
    const m = MundoMaterial.levantar([sueloV35(15, 0, 0), sueloV35(16, 0, hojas)], q, { semilla: 71 });
    const totales = totalesVacios(), orden = m.paginasPropias();
    if (inverso) orden.reverse();
    if (dormida) m.dormir(1);
    for (let paso = 0; paso < 3; paso++) {
      m.prepararPaso();
      m.arenaLab.barrera();
      for (const p of orden) if (m.activa[p] === 1) m.pasarPagina(p, { ...SOL_V35, dt: 960 });
      m.recibir();
      m.plegar(totales);
      assert.deepEqual(m.saldo(), totales.esperado);
    }
    return { hoja: m.unidades(0, unidadesVacias()).hoja, inventario: m.inventario(), cuentas: totales.cuentas };
  }
  const normal = correr(false, 0.9);
  assert.ok(normal.hoja > 0);
  assert.ok(normal.cuentas[CUENTA.SOL]! > 0n);
  assert.deepEqual(correr(true, 0.9), normal);
  assert.equal(correr(false, 0).hoja, 0);
  assert.equal(correr(false, 0.9, true).hoja, 0);
  t.diagnostic(`Semilla 71, hojas nuevas en la página pelada: ${normal.hoja}.`);
});

test('P2: la página pelada recibe semillas publicadas por un dueño vecino', async t => {
  const semilla = 71;
  const params = parseParams('v23.cadenciaMateria=20,v23.rebalanceo=false', paramsDeEncender({ regimen: 'abierto', hasta: 'intentos', hilos: 2 }));
  for (let replica = 0; replica < 3; replica++) {
    const mundo = createWorld(semilla, params);
    mundo.tick = 650;
    mundo.animals = [];
    const paginas = Object.values(mundo.chunks), px = paginas.map(p => p.cx), py = paginas.map(p => p.cy);
    const duenos = repartirPorTramos(px, py, 2);
    const p = paginas.findIndex((a, i) => duenos[i] === 0 && paginas.some((b, j) => duenos[j] === 1
      && Math.abs(a.cx - b.cx) + Math.abs(a.cy - b.cy) === 1));
    assert.ok(p >= 0, 'hay una frontera cardinal entre dueños');
    const q = paginas.findIndex((b, j) => duenos[j] === 1 && Math.abs(px[p]! - b.cx) + Math.abs(py[p]! - b.cy) === 1);
    assert.ok(q >= 0);
    const enPagina = (tile: Tile, i: number) => (tile.x >> 4) === px[i] && (tile.y >> 4) === py[i];
    for (const tile of mundo.tiles) Object.assign(tile, sueloV35(tile.x, tile.y, enPagina(tile, q) ? 0.95 : 0));
    const motor = crearMotor(mundo, { ...unSoloDueno(semilla), hilos: 2, verificar: true });
    try {
      motor.cargar({ world: mundo, materia: null }, 0);
      const reparto = motor.reparto()!;
      assert.ok(reparto.paginas.some(([x, y, h]) => x === px[p] && y === py[p] && h === 0));
      assert.ok(reparto.paginas.some(([x, y, h]) => x === px[q] && y === py[q] && h === 1));
      for (let i = 0; i < 60; i++) motor.paso([]);
      const nuevas = motor.instantanea().world.tiles.filter(t => enPagina(t, p) && t.vegetation > 0).length;
      assert.ok(nuevas > 0, 'la página de cobertura cero recuperó hojas');
      const saldo = balanceConservacion(mundo);
      assert.equal(saldo?.ok, true);
      assert.deepEqual(saldo.diferencias, {});
      assert.deepEqual(comprobarInvariantes(mundo, { ids: ['motor-conservacion'] }), []);
      t.diagnostic(`Réplica ${replica + 1}, páginas (${px[q]}, ${py[q]}) → (${px[p]}, ${py[p]}), ${nuevas} teselas con hojas.`);
    } finally {
      await motor.cerrar();
    }
  }
});

test('P2: una página dormida del motor publica cobertura cero y repuebla su pasto al despertar', t => {
  const params = parseParams('v23.cadenciaMateria=20', paramsDeEncender({ regimen: 'abierto', hasta: 'intentos' }));
  const mundo = createWorld(71, params);
  mundo.tick = 650;
  mundo.animals = [];
  const enPagina = (tile: Tile, x: number) => (tile.x >> 4) === x && (tile.y >> 4) === 0;
  for (const tile of mundo.tiles) Object.assign(tile, sueloV35(tile.x, tile.y, enPagina(tile, 2) ? 0.95 : 0));
  const motor = crearMotor(mundo, unSoloDueno(71));
  t.after(() => motor.cerrar());
  motor.cargar({ world: mundo, materia: null }, 0);
  const c = ctxMateriaDe(mundo), terreno = c.terreno;
  assert.ok(terreno instanceof ArenaTerreno);
  const q = terreno.chunkDe(terreno.celda(32, 0));
  assert.ok(q >= 0 && terreno.vegetation[q]! > 0);
  leyMundo.alRetirar!(c, q);
  assert.equal(terreno.vegetation[q], 0);
  assert.equal(columnasPastoPropio(c)[q], undefined);
  assert.ok(mundo.tiles.every(tile => !enPagina(tile, 1) || tile.vegetation === 0));
  const dueno = duenoDe(mundo);
  for (let i = 0; i < 60; i++) {
    mundo.tick++;
    dueno.F0(); leyMundo.eco!(c); leyMundo.F6!(c);
  }
  assert.equal(mundo.tiles.filter(tile => enPagina(tile, 1) && tile.vegetation > 0).length, 0);
  leyMundo.alActivar!(c, q);
  leyMundo.F6!(c);
  const celda = terreno.celda(32, 0);
  const masa = masaPastoDeCelda(c, celda);
  assert.ok(masa > 0);
  assert.equal(columnasPastoPropio(c)[q]?.[celda & 255], masa);
  assert.equal(terreno.campo('pasto')[celda], masa);
  assert.deepEqual(balanceConservacion(mundo)?.diferencias, {});
});

test('P3: un bosque con dosel foliar y sin tronco vuelve a producir madera', async t => {
  const tiles: Tile[] = [
    { ...sueloV35(0, 0, 0.55), biome: 'forest' },
    sueloV35(1, 0, 0.55),
    { ...sueloV35(2, 0, 0.55), biome: 'desert' },
    { ...sueloV35(3, 0, 0.55), biome: 'forest', terrain: 'shelter' },
    { ...sueloV35(4, 0, 0.55), biome: 'forest', cultivation: 0.5 },
    { ...sueloV35(5, 0, 0.02), biome: 'forest' },
  ];
  const q = crearServicioQuimico({ modo: 'inmediato' });
  t.after(() => q.cerrar());
  const m = MundoMaterial.levantar(tiles, q, { semilla: 71 }), totales = totalesVacios();
  const troncos = () => tiles.map((_, i) => m.unidades(i, unidadesVacias()).tronco);
  assert.deepEqual(troncos(), [0, 0, 0, 0, 0, 0]);
  m.prepararPaso();
  m.pasar(SOL_V35);
  m.plegar(totales);
  const [bosque, ...controles] = troncos();
  assert.ok(bosque! > 0);
  assert.deepEqual(controles, [0, 0, 0, 0, 0]);
  assert.deepEqual(m.saldo(), totales.esperado);
  assert.ok(totales.cuentas[CUENTA.SOL]! > 0n);
  t.diagnostic(`Semilla 71, unidades de tronco: ${bosque}. Sol asentado: ${totales.cuentas[CUENTA.SOL]} J.`);
});
