/**
 * V26: la luz y la materia de una página dormida integran el mismo reloj que el paso fino.
 * Al despertar o cederse, el saldo cuadra y no se vuelve a integrar el tramo ya contado.
 */
import assert from 'node:assert/strict';
import test, { type TestContext } from 'node:test';
import { balanceConservacion, paramsDeEncender } from '../scripts/lab/encender.mjs';
import { CAPACIDAD_ATOMO, NE } from '../src/shared/naturaleza.js';
import type { Tile } from '../src/shared/types.js';
import { assertAnimal, materializeAnimals, syncFauna } from '../src/world/animals.js';
import { cloneWorld, createWorld, TICKS_PER_DAY, type World } from '../src/world/index.js';
import { comprobarInvariantes } from '../src/world/invariantes.js';
import { ArenaLotes } from '../src/world/materia/arena.js';
import { codificarCheckpoint } from '../src/world/materia/checkpoint.js';
import { luzDormida, ventanasDormidas } from '../src/world/materia/continuidad-dormida.js';
import { funcionVitalFauna, lotesDe } from '../src/world/materia/cuerpo.js';
import {
  diagnosticoContinuidadDormida, encender, fuegoEn, hojasDeCeldaMaterial, leyMundo, refrescarCeldaMaterial, sustanciasDe,
} from '../src/world/materia/ley-mundo.js';
import { luzDe, MundoMaterial, totalesVacios } from '../src/world/materia/mundo.js';
import { crearServicioQuimico } from '../src/world/materia/servicio.js';
import { Parte, Rol } from '../src/world/materia/tipos.js';
import { ctxMateriaDe } from '../src/world/motor/acceso.js';
import { duenoSi, ORDEN } from '../src/world/motor/contexto.js';
import { REF_NULA, TipoIntento, unSoloDueno } from '../src/world/motor/contratos.js';
import { crearMotor } from '../src/world/motor/coordinador.js';
import { chunkKey } from '../src/world/terrain.js';

const SEMILLA = 7;
const SITIO = { x: 9, y: 9 }, CLAVE = chunkKey(SITIO.x, SITIO.y);
const ganchos = leyMundo as Required<Pick<typeof leyMundo, 'alActivar'>>;
const vista = ({ moisture, vegetation, food, drinkingWater, wood }: Tile) => ({ moisture, vegetation, food, drinkingWater, wood });
const tierra = (tile: Tile): Tile => ({ ...tile, terrain: 'meadow', biome: 'grassland', feature: undefined,
  moisture: 0.72, vegetation: 0.7, food: 0.4, fertility: 0.8, drinkingWater: 0, wood: 0 });

function verificarSaldo(mundo: World, etapa: string): void {
  const saldo = balanceConservacion(mundo);
  assert.ok(saldo, etapa);
  assert.equal(saldo.ok, true, `${etapa}: ${JSON.stringify(saldo.diferencias)}`);
  assert.equal(saldo.posiciones, NE + 1, etapa);
  assert.deepEqual(saldo.diferencias, {}, etapa);
  assert.deepEqual(comprobarInvariantes(mundo, { ids: ['motor-conservacion'] }), [], etapa);
}

test('la luz de una ventana macro integra el mismo reloj que el paso fino', () => {
  const ventanas = [[298, 301], [1498.5, 1500.5], [1798, 1802], [2398, 2402.5], [712.5, 712.5 + 30 * TICKS_PER_DAY]] as const;
  for (const [desde, hasta] of ventanas) {
    let dosis = 0;
    for (let tick = Math.floor(desde) + 1; tick <= Math.ceil(hasta); tick++) {
      dosis += luzDe(tick) * (Math.min(tick, hasta) - Math.max(tick - 1, desde));
    }
    assert.ok(Math.abs(luzDormida(desde, hasta) - dosis / (hasta - desde)) < 1e-10);
  }
  assert.ok(ventanasDormidas(30 * TICKS_PER_DAY) <= 30);
});

async function reanimar(t: TestContext, hilos: number, dias: number, verificarRecarga = false) {
  const mundo = createWorld(SEMILLA, paramsDeEncender({ regimen: 'abierto', hasta: 'intentos', hilos }));
  const tile = mundo.tiles.find(tile => tile.x === SITIO.x && tile.y === SITIO.y)!;
  Object.assign(tile, tierra(tile), { fauna: 1, species: 'hare' });
  const [liebre] = materializeAnimals(SEMILLA, [tile], mundo.tick, true);
  assert.ok(liebre);
  mundo.animals = [liebre];
  syncFauna(mundo.tiles, mundo.animals);
  const opciones = { ...unSoloDueno(SEMILLA), hilos, verificar: true };
  const motor = crearMotor(mundo, opciones);
  try {
    const primera = motor.paso([]);
    const d = duenoSi(mundo)!;
    const c = ctxMateriaDe(mundo), arena = c.materia;
    assert.ok(arena instanceof ArenaLotes);
    const celda = c.terreno.celda(SITIO.x, SITIO.y), chunk = c.terreno.chunkDe(celda);
    assert.equal(c.terreno.duenoChunk[chunk], 0);
    assert.ok(d.mundo.chunks[CLAVE]);
    assert.deepEqual(diagnosticoContinuidadDormida(mundo), { puestasAlDia: 0, ticksIntegrados: 0 });
    if (hilos === 2) assert.equal(new Set(motor.reparto()?.paginas.map(p => p[2])).size, 2);

    const { madera } = sustanciasDe(c), cantidad = 100_000;
    const fuego = arena.nuevo(Rol.Objeto, celda, 0);
    const atomos = c.quimica.sustancia(madera).atomos.reduce((s, n) => s + n, 0) * cantidad;
    arena.fuente(fuego, Float64Array.of(madera, cantidad), c.libro);
    assert.ok(encender(c, celda, fuego, CAPACIDAD_ATOMO * atomos * 650));
    verificarSaldo(mundo, 'antes del retiro');

    const posiciones = mundo.people.map(p => ({ p, x: p.x, y: p.y }));
    if (hilos === 1) {
      for (const { p } of posiciones) Object.assign(p, { x: 38, y: 22, target: { x: 38, y: 22 } });
    } else {
      // La orden de retiro cruza F6 y el archivo del coordinador. El halo lo pedirá de nuevo al avanzar el reloj.
      d.ordenar(0, [ORDEN.ceder, chunk, -1]);
    }
    assert.equal(motor.paso([]).tick, primera.tick + 1);
    const archivado = mundo.retiredChunks.find(p => p.key === CLAVE);
    assert.ok(archivado);
    const guardada = archivado.animals?.find(a => a.id === liebre.id);
    assert.ok(guardada?.cuerpo && guardada.health > 0);
    const lotes = lotesDe(guardada.cuerpo, []), cuerpoDormido = lotes.map(ref => arena.muestra(ref));
    const teselaArchivada = archivado.tiles.find(tile => tile.x === SITIO.x && tile.y === SITIO.y)!;
    const congelada = vista(teselaArchivada), calor = arena.calor(fuego), combustible = arena.cuantos(fuego, madera);
    assert.ok(calor > 0 && combustible > 0 && arena.vista(fuego).T >= 600, 'quedó una brasa en el archivo');
    assert.ok(!Object.hasOwn(d.mundo.chunks, CLAVE));
    verificarSaldo(mundo, 'al archivar');

    const intervalo = dias * TICKS_PER_DAY;
    mundo.tick = archivado.lastTick + intervalo - 1;
    verificarSaldo(mundo, 'durante el letargo');
    assert.deepEqual(lotes.map(ref => arena.muestra(ref)), cuerpoDormido);
    assert.equal(arena.calor(fuego), calor);
    assert.equal(arena.cuantos(fuego, madera), combustible);

    const activar = ganchos.alActivar;
    let ms = 0;
    let despierta: ReturnType<typeof vista> | undefined;
    const gancho = t.mock.method(ganchos, 'alActivar', (...[ctx, pagina, cedido]: Parameters<typeof activar>) => {
      const objetivo = pagina === chunk;
      const inicio = performance.now();
      activar(ctx, pagina, cedido);
      if (!objetivo) return;
      ms = performance.now() - inicio;
      const tesela = ctx.mundo.tiles.find(t => t.x === SITIO.x && t.y === SITIO.y)!;
      despierta = vista(tesela);
      // Verifica la vista antes de que eco tenga oportunidad de refrescarla.
      refrescarCeldaMaterial(c, celda, hojasDeCeldaMaterial(c, celda));
      assert.deepEqual(vista(tesela), despierta);
      const animal = ctx.mundo.animals.find(a => a.id === liebre.id);
      assert.equal(animal?.age, guardada.age);
      assert.deepEqual(lotes.map(ref => arena.muestra(ref)), cuerpoDormido);
      const diagnostico = diagnosticoContinuidadDormida(ctx.mundo);
      activar(ctx, pagina, cedido);
      assert.deepEqual(diagnosticoContinuidadDormida(ctx.mundo), diagnostico);
    });
    if (hilos === 1) for (const { p, x, y } of posiciones) Object.assign(p, { x, y, target: { x, y } });
    try {
      assert.equal(motor.paso([]).tick, archivado.lastTick + intervalo);
    } finally {
      gancho.mock.restore();
    }
    assert.ok(despierta, 'la página objetivo despertó en el dueño instrumentado');
    assert.equal(d.mundo.chunks[CLAVE]?.lastTick, mundo.tick);
    assert.ok(Object.values(despierta).every(Number.isFinite));
    assert.ok(Math.abs(despierta.moisture - congelada.moisture) > 1e-4, 'el suelo intercambió agua');
    assert.ok(despierta.vegetation !== congelada.vegetation || despierta.food !== congelada.food, 'cambió la biomasa');
    assert.equal(fuegoEn(c, celda), REF_NULA, 'el fuego se apagó al despertar');
    assert.ok(arena.calor(fuego) < calor || arena.cuantos(fuego, madera) < combustible);
    const viva = d.mundo.animals.find(a => a.id === liebre.id);
    assert.ok(viva?.cuerpo && viva.health > 0 && funcionVitalFauna(c, viva.cuerpo));
    assert.ok(viva.age === guardada.age || viva.age === guardada.age + 1);
    assert.doesNotThrow(() => assertAnimal(viva, mundo.tick, true));
    verificarSaldo(mundo, 'después del despertar');

    const diagnostico = diagnosticoContinuidadDormida(mundo);
    assert.ok(diagnostico.puestasAlDia >= 1);
    assert.equal(diagnostico.ticksIntegrados, diagnostico.puestasAlDia * intervalo);
    const edad = viva.age;
    motor.paso([]);
    const activa = d.mundo.animals.find(a => a.id === liebre.id);
    assert.ok(activa?.cuerpo && activa.health > 0 && funcionVitalFauna(c, activa.cuerpo));
    assert.equal(activa.age, edad + 1);
    assert.deepEqual(diagnosticoContinuidadDormida(mundo), diagnostico);
    const corte = motor.instantanea();
    assert.ok(corte.materia);
    if (verificarRecarga) {
      const reabierto = cloneWorld(corte.world);
      const recarga = crearMotor(reabierto, opciones);
      try {
        recarga.cargar({ world: reabierto, materia: corte.materia }, corte.materia.epoca);
        assert.deepEqual(diagnosticoContinuidadDormida(reabierto), { puestasAlDia: 0, ticksIntegrados: 0 });
        const r = recarga.instantanea().materia;
        assert.ok(r);
        assert.deepEqual(codificarCheckpoint(r), codificarCheckpoint(corte.materia));
      } finally { await recarga.cerrar(); }
    }
    return { ms, vmat: codificarCheckpoint(corte.materia), despierta, edad: activa.age, diagnostico };
  } finally { await motor.cerrar(); }
}

for (const hilos of [1, 2]) {
  test(`la página y su liebre despiertan tras cuatro días con saldo exacto (h=${hilos})`, async t => {
    await reanimar(t, hilos, 4, hilos === 1);
  });
}

test('una página cedida en vivo conserva su materia sin volver a integrar el reloj', async t => {
  const hilos = 2;
  const mundo = createWorld(SEMILLA, paramsDeEncender({ regimen: 'abierto', hasta: 'intentos', hilos }));
  const motor = crearMotor(mundo, { ...unSoloDueno(SEMILLA), hilos, verificar: true });
  try {
    motor.paso([]);
    const d = duenoSi(mundo)!, terreno = d.terrenoPercibido;
    const pagina = terreno.paginaDe(0, 0);
    assert.equal(terreno.duenoChunk[pagina], 0);
    d.mundo.chunks[CLAVE]!.lastTick = mundo.tick;
    mundo.tick += 4 * TICKS_PER_DAY;
    const activar = ganchos.alActivar;
    let regresos = 0;
    t.mock.method(ganchos, 'alActivar', (...[ctx, chunk, cedido]: Parameters<typeof activar>) => {
      activar(ctx, chunk, cedido);
      if (chunk !== pagina) return;
      assert.equal(cedido, true);
      regresos++;
    });
    const ceder = (origen: number, destino: number) => {
      d.ordenar(origen, [ORDEN.ceder, pagina, destino]);
      terreno.duenoSiguiente[pagina] = destino;
      motor.paso([]);
      terreno.asignar(pagina, destino);
      terreno.duenoSiguiente[pagina] = -1;
      motor.paso([]);
      verificarSaldo(mundo, 'tras ceder la página');
    };
    ceder(0, 1);
    ceder(1, 0);
    assert.equal(regresos, 1);
    assert.ok(d.mundo.chunks[CLAVE]);
    assert.deepEqual(diagnosticoContinuidadDormida(mundo), { puestasAlDia: 0, ticksIntegrados: 0 });
  } finally { await motor.cerrar(); }
});

test('30 días se integran en menos de 50 ms por página y repiten los mismos bytes (h=1)', async t => {
  const { ms, ...primera } = await reanimar(t, 1, 30);
  const { ms: repetida, ...segunda } = await reanimar(t, 1, 30);
  t.diagnostic(`Despertar de una página tras 72 000 ticks: ${ms.toFixed(2)} y ${repetida.toFixed(2)} ms.`);
  assert.deepEqual(primera, segunda);
  assert.ok(Math.max(ms, repetida) < 50);
});

test('el suelo archivado recibe agua con su calor y se adopta desde un checkpoint', async () => {
  const semilla = 42, opciones = { ...unSoloDueno(semilla), verificar: true };
  const mundo = createWorld(semilla, paramsDeEncender({ regimen: 'abierto', hasta: 'intentos' }));
  const motor = crearMotor(mundo, opciones);
  try {
    motor.paso([]);
    const d = duenoSi(mundo)!, c = ctxMateriaDe(mundo), { materia, libro } = c, { H2O } = sustanciasDe(c);
    const destino = c.terreno.celda(15, 9), origen = c.terreno.celda(16, 9);
    const suelo = (celda: number) => {
      const buf = new Float64Array(1);
      assert.equal(materia.lotes(celda, Rol.Suelo, buf), 1);
      return buf[0]!;
    };
    const receptor = suelo(destino), fuente = suelo(origen);
    const posiciones = new Map(mundo.people.map(p => [p.id, { x: p.x, y: p.y }]));
    for (const p of mundo.people) Object.assign(p, { x: 25, y: 9, target: { x: 25, y: 9 } });
    motor.paso([]);
    const archivada = mundo.retiredChunks.find(p => p.key === CLAVE);
    assert.ok(archivada && !Object.hasOwn(mundo.chunks, CLAVE));
    assert.ok(mundo.chunks['1,0']);
    const agua = materia.cuantos(receptor, H2O), calor = materia.calor(receptor);
    const garantia = materia.garantizar(fuente, { parte: Parte.Exacta, esp: H2O, cuantos: 100, kappa: null }, libro);
    const indiceCalor = garantia.indexOf(0);
    assert.ok(garantia.length === 4 && indiceCalor >= 0 && indiceCalor % 2 === 0);
    const calorEnVuelo = garantia[indiceCalor + 1]!;
    assert.ok(calorEnVuelo > 0);
    d.fase(6);
    d.buzon.enviar(0, { tipo: TipoIntento.Depositar, celda: destino, de: REF_NULA, a: REF_NULA, lote: REF_NULA,
      nonce: 301, dato: Float64Array.of(Rol.Suelo, 0), materia: garantia, bytes: null });
    verificarSaldo(mundo, 'escorrentía en el buzón');
    d.fase(1);
    d.aplicar('B');
    assert.equal(materia.cuantos(receptor, H2O), agua + 100);
    assert.equal(materia.calor(receptor), calor + calorEnVuelo);
    assert.ok(libro.enVuelo.every(n => n === 0));
    verificarSaldo(mundo, 'escorrentía en el suelo dormido');

    const corte = motor.instantanea();
    assert.ok(corte.materia);
    const copia = cloneWorld(corte.world);
    const recarga = crearMotor(copia, opciones);
    try {
      recarga.cargar({ world: copia, materia: corte.materia }, corte.materia.epoca);
      assert.ok(!Object.hasOwn(copia.chunks, CLAVE));
      verificarSaldo(copia, 'el suelo sigue dormido al abrir otra época');
      for (const p of copia.people) {
        const posicion = posiciones.get(p.id)!;
        Object.assign(p, posicion, { target: posicion });
      }
      copia.tick = archivada.lastTick + 3 * TICKS_PER_DAY - 1;
      recarga.paso([]);
      assert.equal(copia.chunks[CLAVE]?.lastTick, copia.tick);
      assert.ok(diagnosticoContinuidadDormida(copia).ticksIntegrados >= 3 * TICKS_PER_DAY);
      verificarSaldo(copia, 'el suelo adoptado se conserva al despertar');
    } finally { await recarga.cerrar(); }
  } finally { await motor.cerrar(); }
});

for (const hilos of [1, 2]) {
  test(`el agua y calor de una escorrentía pendiente llegan una vez al suelo dormido (h=${hilos})`, async () => {
    const alta = { ...tierra(createWorld(SEMILLA).tiles[0]!), x: 15, y: 0, elevation: 0.7, moisture: 1.5 };
    const baja = { ...alta, x: 16, elevation: 0.3, moisture: 0.2 };
    const quimica = crearServicioQuimico({ modo: 'inmediato' });
    try {
      const m = MundoMaterial.levantar([alta, baja], quimica, { semilla: SEMILLA, hilos });
      const receptor = hilos === 1 ? m : MundoMaterial.conectar(m.d, 1);
      const libros = hilos === 1 ? [m.libro] : [m.libro, receptor.libro];
      const saldo = totalesVacios(), { H2O } = m.S, suelo = m.suelo[1]!;
      const medir = () => [receptor.arena.cuantos(suelo, H2O), receptor.arena.calor(suelo)];
      const exacto = () => { m.plegar(saldo); assert.deepEqual(m.saldo(), saldo.esperado); };
      const antes = medir();
      exacto();
      m.prepararPaso();
      const forzamiento = { dt: 1, luz: 0, lluvia: false, evapScale: 0 };
      m.pasarPagina(0, forzamiento);
      const transito = new Float64Array(m.d.sab.transitoSuperficie);
      const pendiente = (parte: number) => transito.reduce((s, n, i) => i % 2 === parte ? s + n : s, 0);
      const primerEnvio = pendiente(0);
      assert.ok(primerEnvio > 0);
      m.arena.fuente(m.suelo[0]!, Float64Array.of(H2O, 100, 0, 2_100), m.libro);
      m.pasarPagina(0, forzamiento);
      const agua = pendiente(0), calor = pendiente(1);
      assert.equal(agua, primerEnvio + 100, 'los envíos del mismo borde se acumulan');
      assert.ok(agua > 0 && calor > 0);
      m.dormir(0);
      receptor.dormir(1);
      const esperado = saldo.esperado.map((n, k) => libros.reduce((s, l) => s + BigInt(l.fuentes[k]!) - BigInt(l.sumideros[k]!), n));
      const enVuelo = m.saldo().map((n, k) => libros.reduce((s, l) => s + BigInt(l.enVuelo[k]!), n));
      assert.deepEqual(enVuelo, esperado);
      receptor.recibir();
      assert.deepEqual(medir(), [antes[0]! + agua, antes[1]! + calor]);
      assert.ok(transito.every(n => n === 0));
      exacto();
      assert.ok(receptor.despertar(1, [baja], false));
      receptor.recibir();
      assert.deepEqual(medir(), [antes[0]! + agua, antes[1]! + calor]);
      exacto();
    } finally { await quimica.cerrar(); }
  });
}
