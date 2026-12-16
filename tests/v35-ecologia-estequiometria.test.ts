/**
 * V35: el pastoreo deja tronco y residuo foliar con agua según humedad, y el pasto publicado coincide bit a bit con Vida.
 * Dos trayectorias h=1 reproducen el digesto sin CUDA y con balance exacto.
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { balanceConservacion, paramsDeEncender } from '../scripts/lab/encender.mjs';
import { AGUA_FORRAJE_POR_SECO } from '../src/shared/naturaleza.js';
import { syncFauna } from '../src/world/animals.js';
import { digestoCanonico } from '../src/world/digesto.js';
import { createWorld, stepWorld } from '../src/world/index.js';
import { comprobarInvariantes, comprobarLeyes } from '../src/world/invariantes.js';
import { leyFauna } from '../src/world/ley-fauna.js';
import { comerEnCelda, fundarCuerpo, plantillaHumana } from '../src/world/materia/cuerpo.js';
import { columnasPastoPropio, leyMundo, lotesDeCelda, masaPastoDeCelda, pastarEnCelda, sustanciasDe } from '../src/world/materia/ley-mundo.js';
import { calibrar, MundoMaterial, organosDe } from '../src/world/materia/mundo.js';
import { Parte, Rol } from '../src/world/materia/tipos.js';
import { unidadesVacias, unidadesVida } from '../src/world/materia/vistas.js';
import { ctxMateriaDe } from '../src/world/motor/acceso.js';
import { LEYES } from '../src/world/motor/leyes.js';
import { paramsOf } from '../src/world/params.js';
import { ArenaTerreno } from '../src/world/soa/terreno.js';
import { generateChunk } from '../src/world/terrain.js';
import './helpers/v35-censo.js';
import './helpers/v35-nutricion.js';
import './helpers/v35-vegetacion.js';

for (const especie of ['boar', 'deer', 'hare'] as const) {
  test(`A4: ${especie} pasta órganos enteros y deja tronco y residuo foliar`, t => {
    const mundo = createWorld(71002, paramsDeEncender({ regimen: 'abierto', hasta: 'fauna' }));
    const animal = mundo.animals.find(a => a.species === especie);
    const x = 8, y = 8, parcela = mundo.tiles.find(c => c.x === x && c.y === y);
    assert.ok(animal && parcela);
    for (const tile of mundo.tiles) {
      tile.vegetation = tile.food = tile.wood = tile.drinkingWater = 0;
      if (Math.abs(tile.x - x) + Math.abs(tile.y - y) <= 1) {
        tile.terrain = 'meadow';
        tile.feature = undefined;
      }
    }
    Object.assign(parcela, { terrain: 'meadow', biome: 'forest', vegetation: 0.8, food: 0.8, wood: 8, moisture: 0.8 });
    Object.assign(animal, { x, y, target: { x, y }, hunger: 0.9, thirst: 0 });
    mundo.animals = [animal];
    syncFauna(mundo.tiles, mundo.animals);
    stepWorld(mundo, [], { loadChunk(clave) {
      const [cx, cy] = clave.split(',').map(Number);
      return { ...generateChunk(mundo.seed, cx!, cy!, paramsOf(mundo).agua.cuencas), animals: [] };
    } });
    assert.deepEqual(mundo.animals, [animal]);
    const c = ctxMateriaDe(mundo), a = c.materia, S = sustanciasDe(c), celda = c.terreno.celda(x, y);
    const { vida } = lotesDeCelda(c, celda, { suelo: -1, agua: -1, vida: -1, aire: -1 });
    const cu = animal.cuerpo;
    assert.ok(cu && vida >= 0);
    const p = celda >> 8, o = celda & 255, pasto = c.terreno.campo('pasto');
    const local = columnasPastoPropio(c)[p]!;
    const pastoInicial = masaPastoDeCelda(c, celda);
    assert.ok(pastoInicial > 0);
    assert.equal(local[o], pastoInicial);
    assert.equal(pasto[celda], pastoInicial);
    const leer = () => unidadesVida((l, id) => a.cuantos(l, id), vida, organosDe(S), unidadesVacias());
    const antes = leer(), plantConsumed = mundo.animalDynamics.plantConsumed, waterConsumed = mundo.animalDynamics.waterConsumed;
    const humedad = Math.min(1, Math.max(0, c.terreno.campo('humedad')[celda]!));
    const apartado = a.nuevo(Rol.Objeto, -1, 0);
    a.moverParte(cu.reserva, apartado, { parte: Parte.Exacta, esp: S.CH2, cuantos: a.cuantos(cu.reserva, S.CH2), kappa: null });
    for (let i = 0; i < 24; i++) {
      mundo.tick++;
      leyFauna.F2!(c); leyFauna.F3!(c); leyFauna.F4!(c); leyFauna.F5!(c);
      assert.equal(local[o], masaPastoDeCelda(c, celda));
      assert.equal(animal.x, x);
      assert.equal(animal.y, y);
    }
    const despues = leer();
    assert.equal(despues.tronco, antes.tronco);
    assert.ok(despues.hoja < antes.hoja && despues.hoja >= 300);
    assert.ok(despues.fruto < antes.fruto);
    const kg = mundo.animalDynamics.plantConsumed - plantConsumed, agua = mundo.animalDynamics.waterConsumed - waterConsumed;
    const aguaEsperada = kg * AGUA_FORRAJE_POR_SECO * humedad, cuantoAgua = c.quimica.sustancia(S.H2O).masa / 1e6;
    assert.ok(kg > 0 && agua > 0);
    assert.ok(aguaEsperada - agua >= -1e-12 && aguaEsperada - agua < 24 * cuantoAgua,
      `agua movida ${agua} kg, hasta ${aguaEsperada} kg por humedad ${humedad} y ${kg} kg de pasto`);

    // Una ración de prueba mayor al stock lleva el sistema hasta su frontera física.
    const madera = a.cuantos(vida, S.madera), maderaDigestivo = a.cuantos(cu.digestivo, S.madera);
    assert.ok(pastarEnCelda(c, celda, cu.digestivo, Infinity, Infinity) > 0);
    const final = leer();
    assert.deepEqual(final, { hoja: 300, fruto: 0, tronco: antes.tronco });
    assert.equal(madera - a.cuantos(vida, S.madera), 20 * (despues.hoja - final.hoja));
    assert.equal(a.cuantos(cu.digestivo, S.madera) - maderaDigestivo, 20 * (despues.hoja - final.hoja));
    assert.equal(masaPastoDeCelda(c, celda), 0);
    assert.equal(local[o], 0);
    leyMundo.F6!(c);
    assert.equal(pasto[celda], 0);
    assert.equal(pastarEnCelda(c, celda, cu.digestivo, Infinity, Infinity), 0);
    assert.deepEqual(balanceConservacion(mundo)?.diferencias, {});
    t.diagnostic(`${antes.hoja - despues.hoja} hojas, ${antes.fruto - despues.fruto} frutos y 0 troncos en 24 ticks. Residuo: ${final.hoja} hojas.`);
  });
}

test('A8/A9: dos trayectorias materiales h=1 reproducen el digesto sin cargar CUDA y con balance exacto', t => {
  const semilla = 51926, pasos = 120;
  const correr = () => {
    // Solicitar la ruta de percepción V32 no debe cargar el addon con un solo dueño.
    const params = paramsDeEncender({ regimen: 'abierto', hasta: 'duenos', params: 'motor.percepcionV32=true' });
    const mundo = createWorld(semilla, params);
    assert.equal(paramsOf(mundo).motor.hilos, 1);
    assert.deepEqual(paramsOf(mundo).motor.gpu, []);
    for (let i = 0; i < pasos; i++) {
      stepWorld(mundo);
      assert.deepEqual(comprobarInvariantes(mundo, { cadencia: true }), [], `tick ${mundo.tick}`);
    }
    assert.deepEqual(comprobarInvariantes(mundo), []);
    assert.deepEqual(comprobarLeyes(mundo, LEYES), []);
    assert.deepEqual(balanceConservacion(mundo)?.diferencias, {});
    return digestoCanonico(mundo);
  };
  const primero = correr();
  assert.equal(correr(), primero);
  assert.doesNotMatch(readFileSync('/proc/self/maps', 'utf8'), /atlas_gpu\.node|libcuda\.so/);
  t.diagnostic(`Semilla ${semilla}, 2 × ${pasos} ticks, ${primero}, 0 violaciones.`);
});

test('el pasto publicado coincide bit a bit con Vida después de materializar y de cada paso ecológico', () => {
  const mundo = createWorld(42, paramsDeEncender({ regimen: 'abierto', hasta: 'intentos' }));
  for (let tick = 0; tick < 12; tick++) {
    stepWorld(mundo);
    const c = ctxMateriaDe(mundo), pasto = c.terreno.campo('pasto'), propio = columnasPastoPropio(c);
    for (const tile of mundo.tiles) {
      const celda = c.terreno.celda(tile.x, tile.y), masa = masaPastoDeCelda(c, celda);
      assert.equal(propio[celda >> 8]?.[celda & 255], masa);
      assert.equal(pasto[celda], masa);
    }
  }
});

test('un bocado humano actualiza la cobertura exacta sin barrer la página', t => {
  const mundo = createWorld(42, paramsDeEncender({ regimen: 'abierto', hasta: 'intentos' }));
  const tile = mundo.tiles.find(x => x.x === 8 && x.y === 8);
  assert.ok(tile);
  Object.assign(tile, { terrain: 'meadow', biome: 'forest', vegetation: 0.8, food: 0.8, wood: 8, moisture: 0.8 });
  stepWorld(mundo);
  const c = ctxMateriaDe(mundo), terreno = c.terreno, S = sustanciasDe(c);
  assert.ok(terreno instanceof ArenaTerreno);
  const plantilla = plantillaHumana(c), cuerpo = fundarCuerpo(c, plantilla.id, plantilla.masaAdulta, 1, 1);
  const celda = terreno.celda(tile.x, tile.y), pagina = terreno.chunkDe(celda);
  const escala = calibrar(c.quimica, S).escalas.vegetacion, organos = organosDe(S);
  const lotes = { suelo: -1, agua: -1, vida: -1, aire: -1 }, unidades = unidadesVacias();
  const contarHojas = (celda: number) => {
    const { vida } = lotesDeCelda(c, celda, lotes);
    assert.ok(vida >= 0);
    return unidadesVida((l, id) => c.materia.cuantos(l, id), vida, organos, unidades).hoja;
  };
  const contarPagina = () => {
    let hojas = 0;
    for (let i = 0; i < 256; i++) hojas += contarHojas(pagina * 256 + i);
    return hojas;
  };
  const barrer = t.mock.method(MundoMaterial.prototype, 'recalcularCobertura');
  const hojasAntes = contarPagina();
  assert.equal(terreno.vegetation[pagina], hojasAntes / 256 / escala);
  const celdaAntes = contarHojas(celda);
  assert.ok(comerEnCelda(c, cuerpo, celda, 2) > 0);
  leyMundo.F6!(c);
  const hojasDespues = contarPagina(), diferencia = contarHojas(celda) - celdaAntes;
  assert.ok(diferencia < 0);
  assert.equal(hojasDespues - hojasAntes, diferencia);
  assert.equal(terreno.vegetation[pagina], hojasDespues / 256 / escala);
  assert.equal(barrer.mock.callCount(), 0);
  t.diagnostic(`Cobertura exacta: ${hojasAntes} → ${hojasDespues} hojas en 256 celdas, ${diferencia} hojas y 0 barridos.`);
});
