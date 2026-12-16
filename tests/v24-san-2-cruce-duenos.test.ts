/**
 * V24 Ola 2: cruce real entre dueños, sin muro invisible. Con 2 y 4 dueños, una persona junto a la frontera cruza al
 * dueño vecino (por orden y por decisión propia), vuelve, conserva cuerpo y carga, no se duplica ni se pierde, y el libro
 * de materia cuadra exacto antes y después de guardar y recargar.
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import { Store } from '../src/server/store.js';
import { escalon } from '../src/shared/interruptores.js';
import type { Gesture } from '../src/shared/types.js';
import { celdaAjena, pisableAjena, teselaAjena } from '../src/world/actuar/frontera.js';
import { cargaKg, masaDe } from '../src/world/materia/cuerpo.js';
import { sustanciasDe } from '../src/world/materia/ley-mundo.js';
import { Rol } from '../src/world/materia/tipos.js';
import type { CtxLeyMateria } from '../src/world/motor/acceso.js';
import { repartirPorTramos } from '../src/world/motor/bloques.js';
import { duenoSi, ORDEN, type Dueno } from '../src/world/motor/contexto.js';
import { REF_NULA, slotDe, unSoloDueno, type Motor } from '../src/world/motor/contratos.js';
import { crearMotor } from '../src/world/motor/coordinador.js';
import { createWorld } from '../src/world/mundo/crear.js';
import type { Person, World } from '../src/world/mundo/tipos.js';
import { assertWorld } from '../src/world/mundo/validar.js';
import { parseParams } from '../src/world/params.js';

const BLOQUEA = 'El terreno bloquea el paso';
const SEMILLA = 7;

type Punto = { x: number; y: number };

/** Dueño inicial de cada chunk, como lo reparte el coordinador al abrir la época. */
function duenosIniciales(mundo: World, hilos: number): (x: number, y: number) => number {
  const paginas = Object.values(mundo.chunks);
  const reparto = repartirPorTramos(paginas.map(p => p.cx), paginas.map(p => p.cy), hilos);
  const porClave = new Map(paginas.map((p, i) => [`${p.cx},${p.cy}`, reparto[i]!]));
  return (x, y) => porClave.get(`${x >> 4},${y >> 4}`) ?? -1;
}

/** Tierra a ambos lados de una frontera: origen, la celda vecina y dos más adentro (otro dueño), y una
 * celda propia detrás del origen para volver. */
function frontera(mundo: World, hilos: number, duenoOrigen: number | null = 0) {
  const dueno = duenosIniciales(mundo, hilos);
  const tierra = new Map(mundo.tiles.filter(t => t.terrain !== 'water').map(t => [`${t.x},${t.y}`, t]));
  const esTierra = (x: number, y: number) => tierra.has(`${x},${y}`);
  const orden = [...tierra.values()].sort((a, b) => a.x - b.x || a.y - b.y);
  for (const t of orden) {
    const h = dueno(t.x, t.y);
    if (h < 0 || (duenoOrigen !== null && h !== duenoOrigen)) continue;
    for (const [dx, dy] of [[1, 0], [0, 1], [-1, 0], [0, -1]] as const) {
      const d = dueno(t.x + dx, t.y + dy);
      if (d <= 0 || d === h) continue;
      const dentro = [1, 2, 3].map(k => ({ x: t.x + dx * k, y: t.y + dy * k }));
      const atras = { x: t.x - dx, y: t.y - dy };
      if (!dentro.every(p => esTierra(p.x, p.y) && dueno(p.x, p.y) === d)) continue;
      if (!esTierra(atras.x, atras.y) || dueno(atras.x, atras.y) !== h) continue;
      return { origen: { x: t.x, y: t.y }, hiloOrigen: h, atras, dentro, destino: d };
    }
  }
  throw new Error(`sin frontera de tierra entre dos de los ${hilos} dueños`);
}

/** Cuerpo y ánimo tranquilos: ninguna urgencia le gana a la tarea. */
function tranquila(p: Person, en: Punto): void {
  p.x = en.x; p.y = en.y; p.target = { ...en };
  p.hunger = 0.05; p.thirst = 0.05; p.fatigue = 0; p.energy = 1; p.socialLoad = 0;
  p.command = null; p.controlMode = 'auto'; p.action = 'rest'; p.work = 0;
}

/** Dueño que el frente da a la persona (−1 si no tiene fila viva). */
function duenoDePersona(d: Dueno, id: string): number {
  const uid = d.uidDe(id);
  if (!(uid > 0)) return -1;
  const ref = d.ref(uid);
  return ref === REF_NULA ? -1 : d.frente.dueno[slotDe(ref)]!;
}

/** Un paso del motor y la persona en la vista reunida: nunca duplicada, nunca bloqueada por una frontera. */
function paso(motor: Motor, id: string, gestos: Gesture[] = []): { world: World; persona: Person } {
  motor.paso(gestos);
  const { world } = motor.instantanea();
  const copias = world.people.filter(p => p.id === id);
  assert.equal(copias.length, 1, `tick ${world.tick}: ${id} aparece ${copias.length} veces`);
  assert.equal(new Set(world.people.map(p => p.id)).size, world.people.length, `tick ${world.tick}: persona duplicada`);
  const persona = copias[0]!;
  assert.ok(!persona.reason.includes(BLOQUEA), `tick ${world.tick}: ${persona.reason}`);
  return { world, persona };
}

function balanceExacto(d: Dueno, etiqueta: string): void {
  const { esperado, hallado } = d.balanceMateria();
  assert.deepEqual(hallado, esperado, `${etiqueta}: el libro de materia no cuadra`);
  const { enviados, recibidos, pendientes } = d.balanceIntentos();
  assert.equal(enviados, recibidos + pendientes, `${etiqueta}: intentos sin cuadrar`);
}

for (const [hilos, retirar] of [[2, false], [2, true], [32, false]] as const) {
  test(`F2 del dueño remoto con ${hilos} dueños tras cruzar a una página que ${retirar ? 'se retira' : 'pasa a ese mismo dueño'} en F6`, async t => {
    const mundo = createWorld(SEMILLA, parseParams({ v23: escalon('duenos'), motor: { hilos } }));
    const f = frontera(mundo, hilos, null), salida = f.dentro[0]!, llegada = f.origen;
    // Como en una retirada real, el chunk de llegada está vacío al ordenar su archivo.
    for (const p of mundo.people) {
      tranquila(p, f.dentro[2]!);
      p.decisionAt = 1_000_000;
    }
    const persona = mundo.people.find(p => p.role === 'neighbor')!;
    tranquila(persona, salida);
    persona.action = 'explore'; persona.target = { ...llegada };
    const motor = crearMotor(mundo, { ...unSoloDueno(SEMILLA), hilos, verificar: true });
    t.after(() => motor.cerrar());
    // Las personas andan cada seis ticks. Su primer paso coincide con la cesión o retirada del destino.
    for (let tick = 1; tick < 6; tick++) motor.paso([]);
    const d = duenoSi(mundo)!, terreno = d.terrenoPercibido;
    const chunk = terreno.paginaDe(llegada.x >> 4, llegada.y >> 4);
    assert.equal(terreno.duenoChunk[chunk], f.hiloOrigen);
    assert.equal(duenoDePersona(d, persona.id), f.destino);
    d.ordenar(f.hiloOrigen, [ORDEN.ceder, chunk, retirar ? -1 : f.destino]);
    motor.paso([]);
    const ref = d.ref(d.uidDe(persona.id)), slot = slotDe(ref);
    const publicada = { x: d.frente.x[slot], y: d.frente.y[slot] };
    assert.equal(d.frente.tick, 6);
    const corte = motor.instantanea(), residente = corte.world.people.find(p => p.id === persona.id)!;
    if (!retirar) { terreno.asignar(chunk, f.destino); terreno.duenoSiguiente[chunk] = -1; }
    motor.paso([]);
    const esperada = retirar ? salida : llegada;
    assert.deepEqual(publicada, esperada);
    assert.deepEqual({ x: residente.x, y: residente.y }, esperada);
    assert.equal(d.frente.tick, 7);
    assert.equal(d.ref(d.uidDe(persona.id)), ref);
    assert.equal(d.frente.dueno[slot], f.destino);
    balanceExacto(d, 'tras el cambio de dueño de la página');
    if (hilos === 2) {
      motor.cargar(corte, 1);
      assert.equal(motor.paso([]).tick, 7);
      const recargado = motor.instantanea().world.people.filter(p => p.uid === residente.uid);
      assert.equal(recargado.length, 1);
      assert.deepEqual({ x: recargado[0]!.x, y: recargado[0]!.y }, esperada);
    }
  });
}

for (const hilos of [2, 4]) {
  test(`${hilos} dueños: una orden cruza la frontera, vuelve y conserva cuerpo, carga y libro exacto`, async () => {
    const params = parseParams({ v23: escalon('duenos'), motor: { hilos } });
    const mundo = createWorld(SEMILLA, params);
    const f = frontera(mundo, hilos);
    const persona = mundo.people.find(p => p.role === 'neighbor');
    assert.ok(persona);
    tranquila(persona, f.origen);
    persona.decisionAt = 1_000_000;
    const id = persona.id, total = mundo.people.length;
    const motor = crearMotor(mundo, { ...unSoloDueno(SEMILLA), hilos, verificar: true });
    const store = new Store(':memory:');
    try {
      motor.paso([]);
      const d = duenoSi(mundo)!, c = d as CtxLeyMateria, t = d.terrenoPercibido, materia = c.materia;
      assert.equal(t.duenoChunk[t.chunkDe(t.celda(f.origen.x, f.origen.y))], 0);
      assert.equal(t.duenoChunk[t.chunkDe(t.celda(f.dentro[0]!.x, f.dentro[0]!.y))], f.destino);
      assert.equal(duenoDePersona(d, id), 0);
      // La celda vecina es de otro dueño: se lee del terreno compartido y se puede pisar; la propia no es «ajena».
      assert.equal(celdaAjena(d, f.origen.x, f.origen.y), -1);
      const ajena = celdaAjena(d, f.dentro[0]!.x, f.dentro[0]!.y);
      assert.ok(ajena >= 0 && pisableAjena(d, f.dentro[0]!.x, f.dentro[0]!.y));
      const vistaAjena = teselaAjena(t, ajena), real = mundo.tiles.find(x => x.x === f.dentro[0]!.x && x.y === f.dentro[0]!.y);
      assert.ok(!real, 'el dueño 0 no tiene la tesela ajena en su heap');
      assert.deepEqual({ x: vistaAjena.x, y: vistaAjena.y }, f.dentro[0]);
      assert.notEqual(vistaAjena.terrain, 'water');
      // Algo a cuestas: un lote de madera del libro del dueño 0, que debe viajar con ella.
      const propia = mundo.people.find(p => p.id === id)!;
      const lote = materia.nuevo(Rol.Objeto, -1, 0);
      materia.fuente(lote, Float64Array.of(sustanciasDe(c).madera, 2_000), d.libro);
      (propia.carga ??= []).push(lote);
      const kgCarga = cargaKg(c, propia.carga);
      assert.ok(kgCarga > 0);
      balanceExacto(d, 'con la carga');

      const ir = (destino: Punto): Gesture => ({ id: `ir-${destino.x}-${destino.y}`, kind: 'command', x: destino.x, y: destino.y, agentId: id, order: 'move' });
      // Ida: la orden apunta dos celdas dentro del dueño vecino.
      let vista = paso(motor, id, [ir(f.dentro[1]!)]), masaAntes = masaDe(c, vista.persona.cuerpo!);
      let cruzo = false;
      for (let i = 0; i < 240 && !cruzo; i++) {
        const antes = vista;
        vista = paso(motor, id);
        if (duenoDePersona(d, id) === f.destino) {
          cruzo = true;
          const masa = masaDe(c, vista.persona.cuerpo!);
          masaAntes = masaDe(c, antes.persona.cuerpo!);
          assert.ok(Math.abs(masa - masaAntes) <= masaAntes * 1e-3, `masa ${masaAntes} → ${masa}`);
        }
      }
      assert.ok(cruzo, `no cruzó al dueño ${f.destino}: sigue en (${vista.persona.x}, ${vista.persona.y})`);
      assert.ok(!mundo.people.some(p => p.id === id), 'el dueño 0 ya no la tiene en su heap');
      assert.deepEqual(vista.persona.carga, [lote]);
      assert.equal(cargaKg(c, vista.persona.carga!), kgCarga);
      balanceExacto(d, 'tras la ida');

      // Llega a su destino dentro del dueño vecino y no rebota contra la frontera.
      for (let i = 0; i < 240 && (vista.persona.x !== f.dentro[1]!.x || vista.persona.y !== f.dentro[1]!.y); i++) vista = paso(motor, id);
      assert.deepEqual({ x: vista.persona.x, y: vista.persona.y }, f.dentro[1]);
      assert.equal(duenoDePersona(d, id), f.destino);
      // El destino adopta la carga en F1 del tick siguiente al cruce.
      assert.ok(materia.vivo(lote) && !materia.propio(lote), 'la carga pasó al dueño vecino');
      assert.equal(cargaKg(c, vista.persona.carga!), kgCarga);

      // Vuelta: detrás del origen, otra vez en el dueño 0.
      vista = paso(motor, id, [ir(f.atras)]);
      for (let i = 0; i < 360 && duenoDePersona(d, id) !== 0; i++) vista = paso(motor, id);
      assert.equal(duenoDePersona(d, id), 0, `no volvió: (${vista.persona.x}, ${vista.persona.y})`);
      for (let i = 0; i < 240 && (vista.persona.x !== f.atras.x || vista.persona.y !== f.atras.y); i++) vista = paso(motor, id);
      assert.deepEqual({ x: vista.persona.x, y: vista.persona.y }, f.atras);
      const deVuelta = mundo.people.find(p => p.id === id);
      assert.ok(deVuelta, 'el dueño 0 la vuelve a tener en su heap');
      assert.deepEqual(deVuelta.carga, [lote]);
      assert.ok(materia.propio(lote), 'la carga volvió con ella');
      assert.equal(cargaKg(c, deVuelta.carga!), kgCarga);
      assert.ok(Math.abs(masaDe(c, deVuelta.cuerpo!) - masaAntes) <= masaAntes * 0.02);
      balanceExacto(d, 'tras la vuelta');

      const instantanea = motor.instantanea(), { world } = instantanea;
      const muertos = world.retiredLegacy.filter(p => p.diedAt > 0).length;
      assert.equal(world.people.length + muertos, total + world.people.filter(p => p.bornAt > 0).length);
      assertWorld(world);
      store.guardar(instantanea);
      const restaurado = store.cargarGuardadoCompleto()?.instantanea.world;
      assert.ok(restaurado);
      assertWorld(restaurado);
      const guardada = restaurado.people.filter(p => p.id === id);
      assert.equal(guardada.length, 1);
      assert.deepEqual({ x: guardada[0]!.x, y: guardada[0]!.y }, f.atras);
      balanceExacto(d, 'tras guardar');
    } finally {
      store.close();
      await motor.cerrar();
    }
  });

  test(`${hilos} dueños: S ve a I al otro lado de la frontera y cruza por su cuenta a su encuentro`, async () => {
    const params = parseParams({ v23: escalon('duenos'), motor: { hilos } });
    const mundo = createWorld(SEMILLA, params);
    const f = frontera(mundo, hilos);
    const s = mundo.people.find(p => p.role === 'S'), i = mundo.people.find(p => p.role === 'I');
    assert.ok(s && i);
    tranquila(s, f.origen);
    s.closeness = 1; s.sociability = 1; s.decisionAt = 0;
    tranquila(i, f.dentro[2]!);
    i.decisionAt = 1_000_000;
    const motor = crearMotor(mundo, { ...unSoloDueno(SEMILLA), hilos, verificar: true });
    try {
      let vista = paso(motor, s.id);
      const d = duenoSi(mundo)!;
      assert.equal(duenoDePersona(d, s.id), 0);
      assert.equal(duenoDePersona(d, i.id), f.destino);
      let cruzo = false;
      for (let k = 0; k < 360 && !cruzo; k++) {
        vista = paso(motor, s.id);
        cruzo = duenoDePersona(d, s.id) === f.destino;
      }
      assert.ok(cruzo, `S no cruzó: (${vista.persona.x}, ${vista.persona.y}) ${vista.persona.action} «${vista.persona.reason}»`);
      const otra = vista.world.people.find(p => p.id === i.id)!;
      assert.ok(Math.hypot(vista.persona.x - otra.x, vista.persona.y - otra.y) < Math.hypot(f.origen.x - otra.x, f.origen.y - otra.y),
        'se acercó a I');
      balanceExacto(d, 'tras el encuentro');
    } finally {
      await motor.cerrar();
    }
  });
}
