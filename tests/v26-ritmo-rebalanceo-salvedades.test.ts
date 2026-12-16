/**
 * V26: rebalanceo por peso de página, rastro de caza que sobrevive al corte y compacidad de la arena al verificar.
 * El trueque en F3 usa el mismo cupo de volumen caliente en ambos sentidos y cada tarjeta separa su respaldo.
 */
import assert from 'node:assert/strict';
import test, { type TestContext } from 'node:test';
import { setTimeout as esperarGpu } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { deserialize } from 'node:v8';
import { Store } from '../src/server/store.js';
import { escalon } from '../src/shared/interruptores.js';
import { codigoForma } from '../src/shared/materia.js';
import { CARGA_VOLUMEN, DENSIDAD_CUERPO } from '../src/shared/naturaleza.js';
import { conResumenTruequeF3, hayTruequeMaterial, trocarMaterialMismoDueno } from '../src/world/actuar/recursos.js';
import { abandonarCaza, destinoRastroPresa, performWork, tieneRastroPresaVigente } from '../src/world/actuar/trabajo.js';
import { harvestAt, syncFauna } from '../src/world/animals.js';
import { GEN } from '../src/world/decision/fauna.js';
import { percepcionDe, PercibidorCpu } from '../src/world/decision/percepcion.js';
import { PLAN } from '../src/world/decision/planes.js';
import { BrokerPercepcionGpu, PercibidorBroker } from '../src/world/gpu/broker-percepcion.js';
import { cloneWorld, createWorld, stepWorld, tileAt } from '../src/world/index.js';
import { ArenaLotes, LOTES_POR_BLOQUE } from '../src/world/materia/arena.js';
import { masaDe } from '../src/world/materia/cuerpo.js';
import { conservacion, sustanciasDe } from '../src/world/materia/ley-mundo.js';
import { sustanciasMundo } from '../src/world/materia/mundo.js';
import { medir } from '../src/world/materia/paso.js';
import { crearServicioQuimico } from '../src/world/materia/servicio.js';
import { type ArenaMateria, libroVacio, type LoteRef, Parte, Rol } from '../src/world/materia/tipos.js';
import { ctxMateriaDe, refDeOrganismo } from '../src/world/motor/acceso.js';
import { duenoSi, type Migrante, ORDEN } from '../src/world/motor/contexto.js';
import { ErrorDispositivo, type Plan, slotDe, TipoIntento, unSoloDueno } from '../src/world/motor/contratos.js';
import { crearMotor } from '../src/world/motor/coordinador.js';
import { duenoPaginaNueva, pesoPagina, repartirPonderado } from '../src/world/motor/rebalanceo.js';
import type { Person } from '../src/world/mundo/tipos.js';
import { assertWorld } from '../src/world/mundo/validar.js';
import { parseParams } from '../src/world/params.js';
import { personaMovida } from '../src/world/rejilla.js';
import { PageArena } from '../src/world/soa/arena.js';
import { tileLookup } from '../src/world/tile-index.js';
import { laboratorio } from './lib/store.js';

test('el reparto ponderado separa páginas calientes y conserva un reparto estable', () => {
  const medida = {
    px: Int32Array.of(2, -1, 1, 0, 4, 3),
    py: new Int32Array(6),
    dueno: Int16Array.of(0, 0, 0, 0, 1, 1),
    pesos: Float64Array.of(pesoPagina(32, 1, 900), pesoPagina(27, 50, 1100), 8, 9, 12, 7),
  };
  const nuevo = repartirPonderado(medida, 4);
  assert.notEqual(nuevo[0], nuevo[1]);
  assert.equal(new Set(nuevo).size, 4);
  assert.equal(repartirPonderado({ ...medida, dueno: nuevo }, 4), nuevo);
  const inversa = repartirPonderado({
    px: medida.px.slice().reverse(), py: medida.py.slice().reverse(),
    dueno: medida.dueno.slice().reverse(), pesos: medida.pesos.slice().reverse(),
  }, 4);
  assert.deepEqual(inversa.reverse(), nuevo);
  assert.equal(duenoPaginaNueva(Float64Array.of(80, 0, 12), 0, 5), 1);
  assert.equal(duenoPaginaNueva(Float64Array.of(5, 0, 12), 0, 5), 0);
});

test('el motor mide lotes y organismos por página y corrige una concentración de dueños', async t => {
  const semilla = 7;
  const mundo = createWorld(semilla, parseParams({ v23: { ...escalon('duenos'), rebalanceo: true } }));
  const motor = crearMotor(mundo, { ...unSoloDueno(semilla), hilos: 4 });
  t.after(() => motor.cerrar());
  motor.paso([]);
  const d = duenoSi(mundo)!, terreno = d.terrenoPercibido;
  // Fuerza un reparto inicial sesgado por la misma vía de cesión de F6.
  const cedidas: number[] = [];
  for (const [px, py, h] of motor.reparto()!.paginas) {
    if (h === 0) continue;
    const chunk = terreno.paginaDe(px, py);
    d.ordenar(h, [ORDEN.ceder, chunk, 0]);
    terreno.duenoSiguiente[chunk] = 0;
    cedidas.push(chunk);
  }
  assert.ok(cedidas.length > 0);
  motor.paso([]);
  for (const chunk of cedidas) {
    terreno.asignar(chunk, 0);
    terreno.duenoSiguiente[chunk] = -1;
  }
  let cesion: { chunk: number; destino: number } | undefined;
  while (mundo.tick < 240 && !cesion) {
    motor.paso([]);
    for (const [px, py, h] of motor.reparto()!.paginas) {
      const chunk = terreno.paginaDe(px, py), destino = terreno.duenoSiguiente[chunk]!;
      if (destino >= 0 && destino !== h) { cesion = { chunk, destino }; break; }
    }
  }
  assert.ok(cesion, 'el rebalanceador ordena una cesión en F6');
  motor.paso([]);
  assert.equal(terreno.duenoChunk[cesion.chunk], cesion.destino, 'el coordinador confirma al nuevo dueño en F0');
  motor.instantanea();
  const { hallado, esperado } = conservacion(ctxMateriaDe(mundo));
  assert.deepEqual(hallado, esperado);
  const muestra = motor.muestraCarga()!;
  assert.ok(muestra.chunks.some(c => c.personas > 0));
  assert.ok(muestra.chunks.some(c => c.fauna > 0));
  assert.ok(muestra.chunks.every(c => c.lotesActivos! > 0 && c.pesoReparto! > 0));
  assert.ok(new Set(muestra.chunks.map(c => c.dueno)).size > 1);
  assert.ok(new Set(muestra.chunks.map(c => c.pesoReparto)).size > 1);
  assertWorld(motor.instantanea().world);
});

const SEMILLA_RASTRO = 51926;

function escenaRastro(t: TestContext) {
  const mundo = createWorld(SEMILLA_RASTRO, parseParams({ v23: { ...escalon('intentos'), guardadoCompleto: true } }));
  const motor = crearMotor(mundo, unSoloDueno(SEMILLA_RASTRO));
  t.after(() => motor.cerrar());
  motor.paso([]);
  const cazador = mundo.people.find(p => p.role === 'neighbor')!;
  const presa = mundo.animals.find(a => tileAt(mundo, a)?.terrain !== 'water')!;
  const vecina = [[1, 0], [-1, 0], [0, 1], [0, -1]]
    .map(([dx, dy]) => tileAt(mundo, { x: presa.x + dx!, y: presa.y + dy! }))
    .find(tl => tl && tl.terrain !== 'water')!;
  assert.ok(cazador && presa && vecina);
  Object.assign(cazador, { x: vecina.x, y: vecina.y, action: 'hunt', huntingPreyId: presa.id, hunger: 0.8, target: { x: vecina.x, y: vecina.y }, work: 0, command: null });
  personaMovida(mundo, cazador);
  const d = duenoSi(mundo)!;
  d.publicarFilas(); d.gancho('F6'); d.publicarFrente();
  return { mundo, motor, d, cazador, presa, vecina };
}

test('el rastro de una presa abatida sobrevive a SQLite y conserva destino y caducidad', t => {
  const { mundo, motor, d, cazador, presa, vecina } = escenaRastro(t);
  assert.ok(!Object.hasOwn(cazador, 'ultimaPresa'), 'un guardado anterior no requiere el campo');
  assert.doesNotThrow(() => assertWorld(mundo));

  performWork(mundo, cazador, vecina);
  assert.ok(Object.prototype.propertyIsEnumerable.call(cazador, 'ultimaPresa'));
  const destino = { x: presa.x, y: presa.y }, rastro = { ...destino, tick: mundo.tick, preyId: presa.id };
  assert.deepEqual(cazador.ultimaPresa, rastro);
  assert.notEqual(cazador.target, cazador.ultimaPresa);

  harvestAt(mundo, presa, cazador.id, undefined, presa.id);
  syncFauna(mundo.tiles, mundo.animals);
  d.publicarFilas(); d.publicarFrente();
  performWork(mundo, cazador, vecina);
  assert.deepEqual(cazador.target, destino);
  const corte = motor.instantanea();
  for (const snapshotPackedPeople of [false, true]) {
    const opciones = { snapshotPackedPeople };
    const { path, store } = laboratorio(t, 'atlas-v26-rastro-', opciones);
    store.guardar({ ...corte, world: cloneWorld(corte.world) });
    store.close();
    const reabierto = new Store(path, opciones);
    const leido = reabierto.cargarGuardadoCompleto()!.instantanea;
    reabierto.close();
    const restaurado = leido.world.people.find(p => p.id === cazador.id)!;
    assert.deepEqual(restaurado.ultimaPresa, rastro);
    // Desviar el objetivo permite comprobar que el siguiente trabajo vuelve a consultar el rastro tras recargar.
    restaurado.target = { x: restaurado.x, y: restaurado.y };
    const reanudado = crearMotor(leido.world, unSoloDueno(SEMILLA_RASTRO));
    t.after(() => reanudado.cerrar());
    reanudado.cargar(leido, 0);
    performWork(leido.world, restaurado, vecina);
    assert.deepEqual(restaurado.target, cazador.target);
    assert.deepEqual({ gestacion: undefined, ...restaurado.cuerpo }, { gestacion: undefined, ...cazador.cuerpo });
    const inicio = rastro.tick;
    for (const dt of [599, 600]) assert.deepEqual(destinoRastroPresa(restaurado, inicio + dt), destino);
    assert.equal(tieneRastroPresaVigente(restaurado, inicio + 601), false);
    abandonarCaza(restaurado);
    assert.ok(!Object.hasOwn(restaurado, 'ultimaPresa'));
  }

  for (const cambio of [{ x: 1.5 }, { y: Infinity }, { tick: mundo.tick + 1 }, { tick: -1 }, { preyId: '' }, { preyId: 'uid:9007199254740992' }]) {
    cazador.ultimaPresa = { ...rastro, ...cambio };
    assert.throws(() => assertWorld(mundo), /Rastro de presa inválido/);
  }
  cazador.ultimaPresa = rastro;
  cazador.huntingPreyId = 'animal-otra-presa';
  assert.equal(destinoRastroPresa(cazador, mundo.tick), undefined);
});

test('la cesión de un chunk y el corte directo conservan el rastro de su cazador', async t => {
  const mundo = createWorld(SEMILLA_RASTRO, parseParams({ v23: { ...escalon('duenos'), guardadoCompleto: true } }));
  const motor = crearMotor(mundo, { ...unSoloDueno(SEMILLA_RASTRO), hilos: 2,
    instantaneaTransferible: true, personasCorteDirectas: true });
  t.after(() => motor.cerrar());
  motor.paso([]);
  const d = duenoSi(mundo)!;
  const cazador = mundo.people.find(p => p.role === 'neighbor')!;
  assert.ok(cazador);
  const terreno = d.terrenoPercibido, chunk = terreno.chunkDe(terreno.celda(cazador.x, cazador.y));
  assert.equal(terreno.duenoChunk[chunk], 0);
  // Una presa que cayó fuera de la celda del cazador, mientras continúa su decisión.
  const destino = { x: cazador.x + 1, y: cazador.y };
  const rastro = { ...destino, tick: mundo.tick, preyId: 'animal-ya-abatido' };
  Object.assign(cazador, { action: 'hunt', huntingPreyId: rastro.preyId, ultimaPresa: rastro, target: destino, decisionAt: mundo.tick + 30 });
  d.ordenar(0, [ORDEN.ceder, chunk, 1]);
  terreno.duenoSiguiente[chunk] = 1;
  motor.paso([]);

  const migrante = d.pendientes().filter(i => i.tipo === TipoIntento.Migrante)
    .map(i => deserialize(i.bytes!) as Migrante).find(m => m.tipo === 'chunk' && m.chunk === chunk);
  assert.ok(migrante?.tipo === 'chunk');
  const viajero = migrante.personas.find(p => p.persona.id === cazador.id)!.persona;
  assert.deepEqual(viajero.ultimaPresa, rastro);
  assert.notEqual(viajero.ultimaPresa, rastro);
  terreno.asignar(chunk, 1);
  terreno.duenoSiguiente[chunk] = -1;
  motor.paso([]);

  const sello = motor.corteGuardadoSellado?.();
  assert.ok(sello);
  const { store } = laboratorio(t, 'atlas-v26-rastro-cesion-', { snapshotPackedPeople: true });
  store.guardarCorteSellado(sello, [], []);
  const recargado = store.cargarGuardadoCompleto()!.instantanea.world;
  const remoto = recargado.people.find(p => p.id === cazador.id)!;
  assert.deepEqual(remoto.ultimaPresa, rastro);
  assert.deepEqual(destinoRastroPresa(remoto, recargado.tick), destino);
});

test('la presa visible sin entrada de directorio guarda su UID y pasa al id canónico al volver a verla', t => {
  const { mundo, d, cazador, presa } = escenaRastro(t);
  const tesela = tileAt(mundo, presa)!;
  cazador.x = presa.x; cazador.y = presa.y;
  personaMovida(mundo, cazador);
  presa.fauna!.genoma[GEN.defensa] = 0;
  d.publicarFilas(); d.gancho('F6'); d.publicarFrente();
  const sinDirectorio = t.mock.method(d, 'idDe', () => undefined);
  t.mock.method(d, 'azar', () => 0.5);
  abandonarCaza(cazador);
  performWork(mundo, cazador, tesela);
  const anonimo = cazador.ultimaPresa;
  assert.ok(anonimo);
  assert.match(anonimo.preyId, /^uid:[1-9]\d*$/);
  assert.equal(cazador.huntingPreyId, undefined);
  assert.equal(tieneRastroPresaVigente(cazador, mundo.tick), true);
  assert.doesNotThrow(() => assertWorld(mundo));
  const animal = mundo.animals.find(a => `uid:${a.uid}` === anonimo.preyId)!;
  assert.ok(animal);

  sinDirectorio.mock.restore();
  performWork(mundo, cazador, tesela);
  assert.equal(cazador.huntingPreyId, animal.id);
  assert.deepEqual(cazador.ultimaPresa, { ...anonimo, preyId: animal.id });
});

function crearArenaT03(verificar: boolean, separada = false) {
  const lotes = new PageArena(LOTES_POR_BLOQUE), desborde = new PageArena(16), paginas = new PageArena(1);
  const contenido = separada ? new PageArena(LOTES_POR_BLOQUE) : undefined;
  const quimica = crearServicioQuimico({ modo: 'inmediato' }), base = sustanciasMundo(quimica);
  const frio = new Map<number, Float64Array>();
  const opciones = {
    lotes, desborde, paginas, contenido, verificar, quimica, agua: base.H2O,
    terreno: { chunkDe: (celda: number) => celda >> 8, duenoChunk: Int16Array.of(0) },
    digerible: () => 0,
  };
  const arena = new ArenaLotes({
    ...opciones, hilo: 0,
    ...(separada && { leerFrio: (lote: number) => frio.get(lote)! }),
  });
  lotes.prepararF0(LOTES_POR_BLOQUE, LOTES_POR_BLOQUE);
  contenido?.prepararF0(LOTES_POR_BLOQUE, LOTES_POR_BLOQUE);
  desborde.prepararF0(16);
  paginas.prepararF0(1);
  paginas.reserve();
  return { arena, opciones, base, quimica, frio, libro: libroVacio() };
}

test('V26: compacidad audita las ocho ranuras y el desborde propio en modo verificar', () => {
  const { arena, opciones, base, libro } = crearArenaT03(true);
  const { lotes, desborde } = opciones;
  const ref = arena.nuevo(Rol.Suelo, 0, 0), especies = Object.values(base).slice(0, 9);
  const ids = new Uint32Array(9), cantidades = new Float64Array(9);
  assert.equal(arena.especies(ref, ids, cantidades), 0);
  for (let i = 0; i < especies.length; i++) {
    arena.fuente(ref, Float64Array.of(especies[i]!, i + 1), libro);
    assert.equal(arena.especies(ref, ids, cantidades), i + 1);
  }
  assert.deepEqual([...ids], especies);
  assert.equal(arena.contarLotesPagina(0), 1);

  // Columnas crudas de la primera página SoA, con la ranura física 0.
  const datos = lotes.field('materia.lotes', Uint8Array, 120);
  const esp = new Uint32Array(datos.buffer, 0, 8), cant = new Float64Array(datos.buffer, 32 * LOTES_POR_BLOQUE, 8);
  const exceso = new Uint32Array(datos.buffer, 104 * LOTES_POR_BLOQUE, 1);
  const siguientes = desborde.field('materia.siguiente', Uint32Array, 1);
  const punta = exceso[0]!;
  const remoto = new ArenaLotes({ ...opciones, hilo: 1 });
  const sinVerificar = new ArenaLotes({ ...opciones, hilo: 0, verificar: false });

  esp[0] = 0;
  assert.throws(() => arena.cuantos(ref, especies[1]!), /lote 0, ranura física 0, dueño 0, ranura 0: id 0/);
  cant[0] = 0;
  assert.throws(() => arena.especies(ref, ids), /después del hueco en 0/);
  assert.equal(remoto.especies(ref, ids), 0);
  assert.equal(sinVerificar.especies(ref, ids), 0);
  sinVerificar.activarVerificacion();
  assert.throws(() => sinVerificar.especies(ref, ids), /después del hueco en 0/);
  esp[0] = especies[0]!;
  cant[0] = 1;

  esp[7] = 0;
  cant[7] = 0;
  assert.throws(() => arena.vista(ref), /desborde .* con ranura 7 vacía/);
  esp[7] = especies[7]!;
  cant[7] = 8;
  siguientes[punta - 1] = punta;
  assert.throws(() => arena.muestra(ref), /ciclo en el desborde/);
  siguientes[punta - 1] = 0;
  exceso[0] = 100;
  assert.throws(() => arena.calor(ref), /enlace de desborde inválido o libre: 100/);
  exceso[0] = punta;
  arena.sumidero(ref, Float64Array.of(especies[8]!, 9), libro);
  assert.equal(arena.especies(ref, ids), 8);
  exceso[0] = punta;
  assert.throws(() => arena.especies(ref, ids), /enlace de desborde inválido o libre/);
  exceso[0] = 0;
  arena.sumidero(ref, arena.muestra(ref).pares, libro);
  arena.liberar(ref);
  arena.barrera();
  assert.equal(arena.contarLotesPagina(0), 0);
});

test('V26: traslados físicos, medición conjunta y arena fría conservan los pares bit a bit', () => {
  function mover(verificar: boolean, separada: boolean) {
    const { arena, base, quimica, libro, frio } = crearArenaT03(verificar, separada);
    const origen = arena.nuevo(Rol.Suelo, 0, 0), destino = arena.nuevo(Rol.Objeto, 1, 0);
    arena.fuente(origen, Float64Array.of(base.H2, 100_004_000, base.H2O, 200_003_000, 0, 40_000_099), libro);
    arena.fuente(destino, Float64Array.of(base.H2, 20, base.H2O, 10, 0, 200), libro);
    const total = arena.saldo();
    const control = {
      especies: (lote: number, ids: Uint32Array, cuantos?: Float64Array) => arena.especies(lote, ids, cuantos),
      calor: (lote: number) => arena.calor(lote),
    } as ArenaMateria;
    const ctx = { arena, quimica, azar: () => 0 };
    assert.deepEqual({ ...medir(ctx, origen) }, { ...medir({ ...ctx, arena: control }, origen) });

    assert.equal(arena.moverParte(origen, destino, { parte: Parte.Agua, esp: 0, cuantos: 120_000_000, kappa: null }), 120_000_000);
    const calorMovido = Number(40_000_099n * (120_000_000n * 3n) / (100_004_000n * 2n + 200_003_000n * 3n));
    assert.equal(arena.calor(origen), 40_000_099 - calorMovido);
    assert.equal(arena.calor(destino), 200 + calorMovido);
    assert.deepEqual(arena.saldo(), total);
    if (separada) {
      const muestra = arena.muestra(origen);
      frio.set(origen, muestra.pares);
      arena.aparcar(origen);
      assert.deepEqual(arena.muestra(origen), muestra);
      assert.deepEqual({ ...medir(ctx, origen) }, { ...medir({ ...ctx, arena: control }, origen) });
      arena.reponer(origen);
      assert.deepEqual(arena.muestra(origen), muestra);
      assert.deepEqual(arena.saldo(), total);
    }
    return arena.guardar();
  }
  assert.deepEqual(mover(true, true), mover(false, false));
});

function escenaTruequeF3() {
  const mundo = createWorld(7, parseParams({ v23: escalon('intentos'), motor: { hilos: 1, gpu: [] } }));
  stepWorld(mundo);
  const c = ctxMateriaDe(mundo);
  const [a, b] = mundo.people.filter(p => p.role === 'neighbor') as [Person, Person];
  a.lastSocial = b.lastSocial = -1000;
  const lote = (p: Person, especie: number, kg: number, forma = 0): LoteRef => {
    const ref = c.materia.nuevo(Rol.Objeto, -1, forma);
    const cuantos = Math.round(kg / (c.quimica.sustancia(especie).masa * 1e-6));
    c.materia.fuente(ref, Float64Array.of(especie, cuantos), c.libro);
    (p.carga ??= []).push(ref);
    return ref;
  };
  const opciones = () => [hayTruequeMaterial(mundo, a, b), hayTruequeMaterial(mundo, b, a)];
  return { mundo, c, a, b, lote, opciones };
}

test('F3 trueque: mismo cupo de volumen caliente en ambos sentidos y un solo escaneo por persona', () => {
  for (const [margen, cabe] of [[5, true], [3.2, false]] as const) {
    const { mundo, c, a, b, lote, opciones } = escenaTruequeF3();
    const { SiO2, H2O, madera } = sustanciasDe(c);
    const piedra = lote(a, SiO2, 8);
    const s = c.quimica.sustancia(SiO2);
    const atomos = c.materia.cuantos(piedra, SiO2) * s.atomos.reduce((x, y) => x + y, 0);
    c.materia.fuente(piedra, Float64Array.of(0, Math.round(atomos * 0.025 * (s.prop.tEbullicion + 100))), c.libro);
    lote(b, madera, 12);
    lote(a, H2O, CARGA_VOLUMEN * masaDe(c, a.cuerpo!) / DENSIDAD_CUERPO - margen);
    const control = opciones();
    assert.deepEqual(control, [cabe, cabe]);
    let vistas = 0;
    const vista = c.materia.vista;
    c.materia.vista = function (...args) { vistas++; return vista.apply(this, args); };
    try {
      conResumenTruequeF3(mundo, () => {
        assert.deepEqual(opciones(), control);
        const calentamiento = vistas;
        assert.ok(calentamiento > 0);
        assert.deepEqual(opciones(), control);
        assert.equal(vistas, calentamiento);
      });
      const calentamiento = vistas;
      assert.deepEqual(opciones(), control);
      assert.ok(vistas > calentamiento, 'fuera de F3 vuelve a leer en vivo');
    } finally { c.materia.vista = vista; }
    const { hallado, esperado } = conservacion(c);
    assert.deepEqual(hallado, esperado);
  }
});

test('F3 trueque: respeta dueño y cooldown y limpia el resumen si falla la decisión', () => {
  const { mundo, c, a, b, lote, opciones } = escenaTruequeF3();
  const { SiO2, H2O, madera } = sustanciasDe(c);
  const jarra = codigoForma({ largo: .15, ancho: .12, grueso: .14, hueco: .7, filo: 0 });
  lote(a, SiO2, 1.5, jarra);
  lote(a, SiO2, 1.5, jarra);
  lote(b, madera, 10);
  assert.deepEqual(opciones(), [true, true]);

  const slot = slotDe(refDeOrganismo(c, b));
  const duenos = c.frente.dueno as unknown as Int32Array;
  const dueno = duenos[slot]!;
  const error = new Error('falló la decisión');
  assert.throws(() => conResumenTruequeF3(mundo, () => {
    assert.deepEqual(opciones(), [true, true]);
    b.lastSocial = mundo.tick;
    assert.deepEqual(opciones(), [false, false]);
    b.lastSocial = -1000;
    duenos[slot] = dueno + 1;
    try { assert.deepEqual(opciones(), [false, false]); }
    finally { duenos[slot] = dueno; }
    // Simula un cambio de materia posterior a la consulta. La actuación lee la jarra llena
    // en vivo, aunque todavía exista un resumen del estado anterior.
    lote(b, H2O, .5, jarra);
    assert.equal(trocarMaterialMismoDueno(mundo, a, b), false);
    assert.deepEqual(opciones(), [false, false], 'la sesión vuelve a leer la carga de ambos');
    throw error;
  }), e => e === error);
  assert.deepEqual(opciones(), [false, false]);
  conResumenTruequeF3(mundo, () => assert.deepEqual(opciones(), [false, false]));
  const { hallado, esperado } = conservacion(c);
  assert.deepEqual(hallado, esperado);
});

test('T03: cada tarjeta separa bytes confirmados, aceptación, rechazo y respaldo F2', { timeout: 20_000 }, async t => {
  const script = fileURLToPath(new URL('./fixtures/fallo-gpu-percibir.py', import.meta.url));
  const entorno = { CARTA_GPU_PRUEBA_FASE: 'broker', CARTA_GPU_PRUEBA_MARCA: '' };

  class PlazoPruebaGpu extends Error {}
  async function probarCorredores(): Promise<void> {
    const mundo = createWorld(7);
    const percepcion = percepcionDe(mundo), tiles = tileLookup(mundo.tiles);
    percepcion.vista.capturar(mundo.people, 0, [0], tiles, undefined);
    const lote = { tick: 0, despacho: 1, slots: Int32Array.of(percepcion.vista.slot(mundo.people[0]!)), plan: Uint16Array.of(0) };
    const planes: Plan[] = [{ id: 0, transitable: new Float32Array(), celdas: [], organismos: [], acciones: 0, w: null }];
    const gpu0 = new BrokerPercepcionGpu({ script, entorno }, true, 0, [0], true);
    const gpu1 = new BrokerPercepcionGpu({ script, entorno }, true, 1, [1], true);
    let primero: PercibidorBroker | undefined, segundo: PercibidorBroker | undefined;
    try {
      assert.deepEqual(await Promise.all([gpu0.listo, gpu1.listo]), [true, true]);
      primero = new PercibidorBroker(percepcion.vista, { ...gpu0.abrirEpoca(0), porCoste: false }, 0);
      segundo = new PercibidorBroker(percepcion.vista, { ...gpu1.abrirEpoca(0), porCoste: false }, 1);
      primero.lanzar(lote, planes);
      try {
        assert.equal(primero.esperar(100).despacho, lote.despacho);
      } catch (error) {
        if (!(error instanceof ErrorDispositivo) || !/venció|no confirmó/.test(error.message)) throw error;
        throw new PlazoPruebaGpu('Venció la respuesta del servidor simulado', { cause: error });
      }
      primero.confirmar(true);
      percepcion.percibidor = segundo;
      const percibirConGpu1 = () => percepcion.percibir(mundo.people, lote.tick,
        { tick: lote.tick, slots: Int32Array.of(0), plan: Uint16Array.of(PLAN.sinCerebro) }, tiles, undefined, () => {});
      const salida = percibirConGpu1();
      percepcion.cerrar();
      const d0 = gpu0.medidas().detalle!, d1 = gpu1.medidas().detalle!;
      if (d1.completadas[0] !== 1 && (d1.cpuColaVencida || d1.cpuTransitoVencido || d1.erroresCanal))
        throw new PlazoPruebaGpu('Venció el despacho reservado al rechazo F2');
      assert.equal(salida.tick, lote.tick);
      assert.equal(percepcion.respaldos, 1);
      for (const d of [d0, d1]) {
        assert.equal(d.intentosDespacho, 1);
        assert.equal(d.enviadosServidor, 1);
        assert.ok(d.subidaServidorBytes! > 0 && d.bajadaServidorBytes! > 0);
        assert.equal(d.subidaServidorBytes, d.subidaConfirmadaBytes);
        assert.equal(d.bajadaServidorBytes, d.bajadaConfirmadaBytes);
      }
      assert.deepEqual(d0.aceptadas, [1]);
      assert.deepEqual(d1.aceptadas, [0]);
      assert.equal(d0.rechazadas, 0);
      assert.equal(d1.rechazadas, 1);
      assert.equal(d0.cpuRespaldos, 0);
      assert.equal(d1.cpuRespaldos, 1);

      primero.lanzar({ ...lote, despacho: 2 }, planes);
      await esperarGpu(70);
      if (gpu0.medidas().completadas[0] !== 2)
        throw new PlazoPruebaGpu('El eco simulado venció antes de llegar al corredor');
      assert.throws(() => primero!.esperar(100), /venció durante el tránsito/);
      const tarde = gpu0.medidas().detalle!;
      assert.equal(tarde.intentosDespacho, 2);
      assert.equal(tarde.enviadosServidor, 2);
      assert.ok(tarde.subidaServidorBytes! > d0.subidaServidorBytes!);
      assert.ok(tarde.bajadaServidorBytes! > d0.bajadaServidorBytes!);
      assert.equal(tarde.subidaConfirmadaBytes, d0.subidaConfirmadaBytes);
      assert.equal(tarde.bajadaConfirmadaBytes, d0.bajadaConfirmadaBytes);
      assert.deepEqual(tarde.aceptadas, d0.aceptadas);

      const falloCpu = t.mock.method(PercibidorCpu.prototype, 'esperar', () => { throw new Error('fallo CPU simulado'); });
      try { assert.throws(percibirConGpu1, /fallo CPU simulado/); }
      finally { falloCpu.mock.restore(); }
      const fallida = gpu1.medidas().detalle!;
      if (fallida.completadas[0] !== 2 &&
        (fallida.cpuColaVencida || fallida.cpuTransitoVencido || fallida.erroresCanal))
        throw new PlazoPruebaGpu('Venció el despacho reservado a la prueba de fallo CPU');
      assert.equal(fallida.rechazadas, 2, 'se confirma el rechazo aunque el recálculo falle');
      assert.equal(fallida.cpuRespaldos, 1, 'un recálculo abortado no incrementa los respaldos resueltos');
    } finally {
      primero?.cerrar();
      segundo?.cerrar();
      await Promise.all([gpu0.cerrar(), gpu1.cerrar()]);
    }
  }

  for (let intento = 1; ; intento++) {
    try { await probarCorredores(); return; }
    catch (error) {
      if (!(error instanceof PlazoPruebaGpu) || intento === 4) throw error;
    }
  }
});
