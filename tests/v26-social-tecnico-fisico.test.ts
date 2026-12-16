/**
 * V26 T04A: la especialización se publica, la obra se desgasta y se repara, y la receta se olvida con el último recuerdo.
 * El trueque entre dos dueños liquida materia y calor una sola vez, también al recargar el corte.
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import { tecnicaGrabada } from '../src/client/tecnica-grabada.js';
import { renderPersonTelemetry } from '../src/client/telemetry-hud.js';
import { reducir } from '../src/server/cinta/reducir.js';
import { escalon } from '../src/shared/interruptores.js';
import { outcome } from '../src/world/decision/personas.js';
import { digestoCanonico } from '../src/world/digesto.js';
import { createWorld, assertWorld, stepWorld, tileAt } from '../src/world/index.js';
import { REF_NULA, TipoIntento, genDe, refDe, slotDe, unSoloDueno } from '../src/world/motor/contratos.js';
import { crearMotor } from '../src/world/motor/coordinador.js';
import { parseParams, setParams } from '../src/world/params.js';
import { projectWorld } from '../src/world/projection.js';
import { parcialActividad, perfilActividad, reducirActividad, tecnicaMundoDe } from '../src/world/statistics.js';
import { type StructureView } from '../src/shared/life.js';
import { codigoForma } from '../src/shared/materia.js';
import { exposicionClimatica } from '../src/world/clima.js';
import { CAPACIDAD_ATOMO } from '../src/shared/naturaleza.js';
import { performWork } from '../src/world/actuar/trabajo.js';
import { bodilyShelter } from '../src/world/decision/sentidos.js';
import { INTERVALO_ECOLOGIA_TICKS } from '../src/world/ecologia-constantes.js';
import { COLOCACION_J_POR_KG, oportunidadReparacionMaterial, recordFacilityRest, repair } from '../src/world/inventions.js';
import { conservacion, lotesDeCelda, rocaDe, sustanciasDe } from '../src/world/materia/ley-mundo.js';
import {
  celdaObra, colocarPieza, depositarEnObra, leyObra, prestacionesObra, selloObra, vistaEstructuraLenta, type EstadoObra,
} from '../src/world/materia/piezas.js';
import { Parte, Rol, type Paso } from '../src/world/materia/tipos.js';
import { ctxMateriaDe, type CtxLeyMateria } from '../src/world/motor/acceso.js';
import { fundir } from '../src/world/motor/reunir.js';
import { addEvent, deathContext } from '../src/world/mundo/crear.js';
import { chunkKey } from '../src/world/terrain.js';
import { Store } from '../src/server/store.js';
import { type ChronicleEvent, type WorldView } from '../src/shared/types.js';
import { compartirCulturaLotes, culturaLotesDe, CulturaLotes } from '../src/world/cultura-lotes.js';
import { transferEstate } from '../src/world/demografia/morir.js';
import { advancePopulation } from '../src/world/lineage.js';
import { reservaJ } from '../src/world/materia/cuerpo.js';
import { CLAVES_FUNCIONALES, celdaPropia, iniciarProceso, leerReceta, registrarReceta } from '../src/world/materia/proceso.js';
import { RegistroContenido } from '../src/world/motor/registro.js';
import { TICKS_PER_DAY, type Person } from '../src/world/mundo/tipos.js';
import { recordarReceta, tauRecetaTicks, vidaReceta } from '../src/world/technology-memory.js';
import { craftTechnology, mantenerTecnica, researchTechnology, tecnicaDe } from '../src/world/technology.js';
import { conResumenTruequeF3 } from '../src/world/actuar/recursos.js';
import { demographicTraits } from '../src/world/demography.js';
import { codificarEnVuelo, decodificarEnVuelo } from '../src/world/materia/checkpoint.js';
import { duenoSi } from '../src/world/motor/contexto.js';
import { cooperationOpportunity } from '../src/world/society.js';

test('la especialización sigue a las acciones ejecutadas y se publica con su alcance', () => {
  const mundo = createWorld(7);
  const [persona, vecina] = mundo.people;
  assert.ok(persona && vecina);
  assert.equal(perfilActividad(persona), undefined);
  outcome(mundo, persona, 'gather', -0.2, false);
  outcome(mundo, persona, 'eat', 0.14);
  assert.equal(perfilActividad(persona), undefined);
  outcome(mundo, persona, 'build', 0.3);
  assert.deepEqual(perfilActividad(persona), { concentracion: 1, reparto: { build: 1 } });
  outcome(mundo, persona, 'research', 0.14);
  assert.deepEqual(perfilActividad(persona), { concentracion: 0.5, reparto: { build: 0.5, research: 0.5 } });
  outcome(mundo, persona, 'research', 0.14);
  outcome(mundo, persona, 'research', 0.14);
  outcome(mundo, vecina, 'hunt', 0.14);

  const agregado = reducirActividad([parcialActividad([persona]), parcialActividad([vecina])]);
  assert.deepEqual(agregado, { conActividad: 2, concentracionMedia: 0.8125, reparto: { build: 0.125, research: 0.375, hunt: 0.5 } });
  const vista = projectWorld(mundo, { x: persona.x - 2, y: persona.y - 2, width: 5, height: 5 });
  const ficha = vista.people.find(p => p.id === persona.id);
  assert.ok(ficha);
  assert.deepEqual(ficha.perfilActividad, { concentracion: 0.625, reparto: { build: 0.25, research: 0.75 } });
  assert.deepEqual(vista.stats?.actividadPracticada, agregado);
  assert.deepEqual(reducir(4, vista).stats?.actividadPracticada, agregado);
  assert.match(renderPersonTelemetry(ficha), /Actividad practicada/);
  assert.match(tecnicaGrabada(vista, null), /Actividad practicada · mundo entero/);
});

test('T04A reproducible con un dueño y dos semillas', { timeout: 120_000 }, async () => {
  async function correr(semilla: number) {
    const mundo = createWorld(semilla, parseParams({ v23: escalon('duenos') }));
    const config = unSoloDueno(semilla);
    assert.equal(config.hilos, 1);
    const motor = crearMotor(mundo, config);
    try {
      for (let i = 0; i < 60; i++) motor.paso([]);
      const corte = motor.instantanea();
      return { mundo: digestoCanonico(corte.world), materia: corte.materia };
    } finally {
      await motor.cerrar();
    }
  }
  for (const semilla of [7, 42]) assert.deepEqual(await correr(semilla), await correr(semilla), `semilla ${semilla}`);
});

function escenaObra(semilla: number, kg: number, { dosCeldas = false, hueco = 0.4 } = {}) {
  const mundo = createWorld(semilla, parseParams({ v23: escalon('obra'), motor: { hilos: 1, gpu: [] } }));
  stepWorld(mundo);
  const c = ctxMateriaDe(mundo), S = sustanciasDe(c);
  const persona = mundo.people.find(p => p.role === 'neighbor' && p.cuerpo && p.carga
    && !mundo.structures.some(s => s.x === p.x && s.y === p.y))!;
  const punto = { x: persona.x, y: persona.y }, suelo = celdaObra(c, punto);
  const ancla = dosCeldas ? [{ x: punto.x + 1, y: punto.y }, { x: punto.x - 1, y: punto.y }].find(p => {
    const tile = tileAt(mundo, p);
    return tile && tile.terrain !== 'water' && chunkKey(p.x, p.y) === chunkKey(punto.x, punto.y)
      && !mundo.structures.some(s => s.x === p.x && s.y === p.y);
  })! : punto;
  assert.ok(ancla);
  const obra: EstadoObra = { piezas: [], pendiente: null, agua: -1, comida: -1, terminada: true };
  const estructura: StructureView & { obraMaterial: EstadoObra } = {
    ...ancla, id: `structure-${++mundo.structureCounter}`, cells: dosCeldas ? [ancla, punto] : [punto],
    name: 'Obra de prueba', blueprintId: 'blueprint-base', components: [], condition: 0, water: 0, food: 0,
    uses: 0, builtAt: mundo.tick, builderId: persona.id, obraMaterial: obra,
  };
  mundo.structures.push(estructura);
  const formaObra = codigoForma({ largo: 1, ancho: 1, grueso: 0.2, hueco, filo: 0 });
  function lotePieza(masa: number, celda: number) {
    const l = c.materia.nuevo(Rol.Objeto, celda, formaObra);
    const cuantos = Math.ceil(masa * 1e6 / c.quimica.sustancia(S.SiO2).masa);
    c.materia.fuente(l, Float64Array.of(S.SiO2, cuantos, 0, cuantos * 22), c.libro);
    return l;
  }
  if (dosCeldas) colocarPieza(c, estructura.id, lotePieza(8, celdaObra(c, ancla)), celdaObra(c, ancla));
  colocarPieza(c, estructura.id, lotePieza(kg, suelo), suelo);
  estructura.condition = prestacionesObra(c, estructura).cobertura;
  const pasarObra = () => {
    mundo.tick += INTERVALO_ECOLOGIA_TICKS - mundo.tick % INTERVALO_ECOLOGIA_TICKS;
    for (const p of mundo.people) p.demography.age = mundo.tick - p.bornAt;
    leyObra.F4!(c);
  };
  return { mundo, c, S, persona, punto, suelo, estructura, obra, lotePieza, pasarObra };
}

function balanceObra(c: CtxLeyMateria): void {
  const { esperado, hallado } = conservacion(c);
  assert.deepEqual(hallado, esperado);
}

test('T04A obra: lluvia y uso desgastan las piezas y dejan materia exacta en el suelo', t => {
  function brazo(semilla: number, lluvia: boolean, usos: number) {
    const { c, S, mundo, persona, punto, suelo, estructura, obra, pasarObra } = escenaObra(semilla, 7, { hueco: 0 });
    mundo.structures = [estructura];
    mundo.weather = lluvia ? 'clear' : 'rain';
    const paso = INTERVALO_ECOLOGIA_TICKS;
    mundo.tick = 0;
    const climaDeseado = () => lluvia ? exposicionClimatica(mundo, punto) >= 0.65 : exposicionClimatica(mundo, punto) === 0;
    do { mundo.tick += paso; }
    while (!climaDeseado() && mundo.tick < 15 * TICKS_PER_DAY);
    assert.ok(climaDeseado());
    mundo.tick -= paso;
    const l = obra.piezas[0]!.lote;
    const { suelo: terreno, aire } = lotesDeCelda(c, suelo, { suelo: -1, agua: -1, vida: -1, aire: -1 });
    const antes = c.materia.cuantos(l, S.SiO2), antesSuelo = c.materia.cuantos(terreno, S.SiO2);
    const calorPieza = c.materia.calor(l), calorAire = c.materia.calor(aire), calorSuelo = c.materia.calor(terreno);
    const cobertura = estructura.condition;
    persona.action = 'rest'; persona.target = { x: persona.x, y: persona.y }; persona.fatigue = 0.3;
    for (let i = 0; i < usos; i++) recordFacilityRest(mundo, persona, { fatigue: 0.4, energy: persona.energy });
    assert.equal(estructura.uses, usos);
    pasarObra();
    const desprendidas = antes - c.materia.cuantos(l, S.SiO2);
    assert.equal(c.materia.cuantos(terreno, S.SiO2) - antesSuelo, desprendidas);
    const calorTrasFluir = calorPieza + calorAire - c.materia.calor(aire);
    const calorDesprendido = Number(BigInt(calorTrasFluir) * BigInt(desprendidas) / BigInt(antes));
    assert.equal(c.materia.calor(terreno) - calorSuelo, calorDesprendido);
    assert.equal(c.materia.calor(l), calorTrasFluir - calorDesprendido);
    assert.ok(estructura.condition > 0.5 && estructura.condition < cobertura);
    assert.equal(estructura.condition, prestacionesObra(c, estructura).cobertura);
    balanceObra(c);
    return desprendidas;
  }
  for (const semilla of [7, 41, 51926]) {
    const control = brazo(semilla, false, 0), lluvia = brazo(semilla, true, 0), uso = brazo(semilla, false, 8);
    assert.ok(uso > control && lluvia > control && control > 0);
    t.diagnostic(JSON.stringify({ semilla, control, lluvia, uso }));
  }
});

test('T04A obra: una ruina derrama ambos depósitos y solo vuelve a dar servicio tras una reparación pagada', () => {
  const { mundo, c, S, persona, suelo, estructura, obra, lotePieza, pasarObra } = escenaObra(7, 4.00006);
  const tierra = lotesDeCelda(c, suelo, { suelo: -1, agua: -1, vida: -1, aire: -1 }).suelo;
  const agua = c.materia.nuevo(Rol.Objeto, suelo, 0), grano = c.materia.nuevo(Rol.Objeto, suelo, 0);
  const cuantoGrano = S.CH2;
  const calor = (s: number) => Math.round(290 * 100_000 * CAPACIDAD_ATOMO * c.quimica.sustancia(s).atomos.reduce((a, n) => a + n, 0));
  c.materia.fuente(agua, Float64Array.of(S.H2O, 100_000, 0, calor(S.H2O)), c.libro);
  c.materia.fuente(grano, Float64Array.of(cuantoGrano, 100_000, 0, calor(cuantoGrano)), c.libro);
  assert.ok(depositarEnObra(c, estructura, 'agua', agua, 0.5) > 0);
  assert.ok(depositarEnObra(c, estructura, 'comida', grano, 0.5) > 0);
  const vistaSana = vistaEstructuraLenta(c, estructura), selloSano = selloObra(c, estructura);
  assert.ok(vistaSana.water > 0 && vistaSana.food > 0);
  assert.ok(vistaSana.faseObra!.cobertura! >= .5);
  assert.ok(vistaSana.faseObra!.cobijo! > 0);
  assert.ok(vistaSana.piezas![0]!.areaPortante! > 0);
  const aguaEsperada = c.materia.cuantos(tierra, S.H2O) + c.materia.cuantos(obra.agua, S.H2O);
  const comidaEsperada = c.materia.cuantos(tierra, cuantoGrano) + c.materia.cuantos(obra.comida, cuantoGrano);
  pasarObra();
  const ruina = vistaEstructuraLenta(c, estructura);
  assert.notEqual(selloObra(c, estructura), selloSano);
  assert.equal(ruina.faseObra?.enRuinas, true);
  assert.equal(ruina.faseObra.cobijo, 0);
  assert.equal(ruina.faseObra.cobertura, ruina.condition);
  assert.ok(ruina.condition > 0 && ruina.condition < 0.5);
  assert.equal(ruina.water + ruina.food + prestacionesObra(c, estructura).volumen + bodilyShelter(mundo, persona), 0);
  assert.equal(c.materia.cuantos(tierra, S.H2O), aguaEsperada);
  assert.equal(c.materia.cuantos(tierra, cuantoGrano), comidaEsperada);
  assert.equal(mundo.inventionDynamics.ruins, 1);
  pasarObra();
  assert.equal(mundo.inventionDynamics.ruins, 1);
  assert.equal(mundo.events.filter(e => e.text.includes('Se arruinó obra de prueba')).length, 1);

  const carga = lotePieza(5, -1);
  persona.carga!.push(carga);
  const cuerpo = persona.cuerpo!;
  const reserva = c.materia.nuevo(Rol.Objeto, suelo, 0);
  const todo = { parte: Parte.Todo, esp: 0, cuantos: 0, kappa: null };
  c.materia.moverParte(cuerpo.reserva, reserva, todo);
  const emit: Parameters<typeof repair>[3] = evento => addEvent(mundo, evento);
  assert.equal(repair(mundo, persona, estructura, emit), false);
  assert.ok(persona.carga!.includes(carga));
  assert.equal(mundo.inventionDynamics.repairs, 0);
  c.materia.moverParte(reserva, cuerpo.reserva, todo);
  c.materia.liberar(reserva);
  const calorPrevio = c.materia.calor(cuerpo.reserva), coste = Math.ceil(c.materia.vista(carga).masa * COLOCACION_J_POR_KG);
  assert.equal(repair(mundo, persona, estructura, emit), true);
  assert.ok(!persona.carga!.includes(carga));
  assert.ok(c.materia.calor(cuerpo.reserva) >= calorPrevio + coste);
  assert.equal(estructura.condition, 1);
  assert.ok(!obra.enRuinas && prestacionesObra(c, estructura).volumen > 0 && bodilyShelter(mundo, persona) > 0);
  assert.equal(mundo.inventionDynamics.repairs, 1);
  assert.match(mundo.events.at(-1)!.text, /restauró obra de prueba/);
  assert.doesNotThrow(() => assertWorld(mundo));
  balanceObra(c);
});

test('un techo intacto abandonado se arruina tras diez a veinticinco días de intemperie', t => {
  const { c, mundo, estructura, obra, pasarObra } = escenaObra(7, 8, { hueco: 0 });
  mundo.structures = [estructura];
  const inicio = mundo.tick;
  while (!obra.enRuinas && mundo.tick - inicio < 26 * TICKS_PER_DAY) pasarObra();
  const dias = (mundo.tick - inicio) / TICKS_PER_DAY;
  assert.ok(obra.enRuinas && dias >= 10 && dias <= 25, `ruina a los ${dias} días`);
  assert.equal(mundo.inventionDynamics.repairs, 0);
  balanceObra(c);
  t.diagnostic(`Ruina a los ${dias.toFixed(2)} días`);
});

test('T04A obra: el mantenimiento preventivo actúa en la celda no ancla y no duplica el cobro ni la obra', () => {
  const { mundo, c, persona, punto, estructura, obra, lotePieza } = escenaObra(7, 3.2, { dosCeldas: true });
  assert.ok(estructura.condition > 0.5);
  const carga = lotePieza(5, -1);
  persona.carga!.push(carga);
  assert.deepEqual(oportunidadReparacionMaterial(mundo, persona, estructura)?.celda, punto);
  persona.action = 'repair';
  persona.target = punto;
  performWork(mundo, persona, tileAt(mundo, punto)!);
  assert.equal(estructura.condition, 1);
  assert.equal(obra.piezas.length, 3);
  assert.equal(mundo.inventionDynamics.repairs, 1);
  assert.equal(mundo.inventionDynamics.ruins, 0);
  assert.match(mundo.events.at(-1)!.text, /reparó obra de prueba/);
  const calorTrasReparar = c.materia.calor(persona.cuerpo!.reserva);
  performWork(mundo, persona, tileAt(mundo, punto)!);
  assert.equal(c.materia.calor(persona.cuerpo!.reserva), calorTrasReparar);
  assert.equal(obra.piezas.length, 3);
  assert.equal(mundo.inventionDynamics.repairs, 1);
  assert.doesNotThrow(() => assertWorld(mundo));
  balanceObra(c);
});

test('se labra y coloca madera recogida para mantener una cubierta sin roca debajo', () => {
  const { mundo, c, S, persona, punto, suelo, estructura, obra } = escenaObra(7, 4.5);
  mundo.structures = [estructura];
  // Sin roca a pie de obra ni en la cantera de 3 celdas a la redonda (la que se acarrea pagando el esfuerzo).
  for (let dy = -3; dy <= 3; dy++) for (let dx = -3; dx <= 3; dx++) {
    const celda = celdaObra(c, { x: punto.x + dx, y: punto.y + dy });
    if (celda >= 0) rocaDe(c, celda, 100);
  }
  assert.equal(tileAt(mundo, punto)!.stone ?? 0, 0);
  assert.equal(oportunidadReparacionMaterial(mundo, persona), undefined);

  const madera = c.materia.nuevo(Rol.Objeto, -1, 0);
  const cuantos = Math.ceil(3.6e6 / c.quimica.sustancia(S.madera).masa);
  c.materia.fuente(madera, Float64Array.of(S.madera, cuantos, 0, cuantos * 22), c.libro);
  persona.carga!.push(madera);
  assert.deepEqual(oportunidadReparacionMaterial(mundo, persona)?.celda, punto);
  const reserva = persona.cuerpo!.reserva, calorAntes = c.materia.calor(reserva), estado = estructura.condition;
  const emitir: Parameters<typeof repair>[3] = evento => addEvent(mundo, evento);
  for (let i = 0; i < 60 && mundo.inventionDynamics.repairs === 0; i++) repair(mundo, persona, estructura, emitir);
  assert.equal(mundo.inventionDynamics.repairs, 1);
  assert.ok(estructura.condition > estado);
  assert.ok(!persona.carga!.includes(madera));
  const pieza = obra.piezas.at(-1)!.lote;
  const colocados = c.materia.cuantos(pieza, S.madera);
  assert.ok(colocados > 0 && colocados <= cuantos);
  assert.ok(c.materia.calor(reserva) - calorAntes >= Math.ceil(c.materia.vista(pieza).masa * COLOCACION_J_POR_KG));
  assert.equal(celdaObra(c, obra.piezas.at(-1)!), suelo);
  balanceObra(c);
});

test('T04A obra: la suma por dueño admite una cabecera anterior al contador de ruinas', () => {
  const base = { repairs: 2 };
  assert.deepEqual(fundir(base, [{ ...base, ruins: 1 }, { repairs: 3 }, { ...base, ruins: 2 }]), { repairs: 3, ruins: 3 });
  assert.deepEqual(fundir({ ...base, ruins: 3 }, [{ ...base, ruins: 4 }, { ...base, ruins: 3 }]), { repairs: 2, ruins: 4 });
});

const formaCultura = { largo: 0.2, ancho: 0.05, grueso: 0.01, hueco: 0, filo: 0.8 };

function prepararCultura(t: test.TestContext) {
  const mundo = createWorld(7, parseParams({ v23: escalon('tecnica') }));
  const motor = crearMotor(mundo, unSoloDueno(7));
  t.after(() => motor.cerrar());
  motor.cargar({ world: mundo, materia: null }, 0);
  const c = ctxMateriaDe(mundo);
  const pasos: Paso[] = [
    { op: 'unir', insumo: sustanciasDe(c).SiO2, forma: 0, masa: 0.01 },
    { op: 'romper', forma: formaCultura },
  ];
  const id = registrarReceta(c.globales.registro, pasos);
  return { mundo, motor, c, pasos, id };
}

function anotarRecuerdo(p: Person, id: number, usada: number): void {
  recordarReceta(tecnicaDe(p), { id, usada, generacion: 1, padres: [], vector: [] });
}

function silice(c: CtxLeyMateria, celda: number, masa: number, forma = 0): number {
  const lote = c.materia.nuevo(Rol.Objeto, celda, forma);
  const id = sustanciasDe(c).SiO2;
  const cuantos = Math.round(masa / (c.quimica.sustancia(id).masa * 1e-6));
  c.materia.fuente(lote, Float64Array.of(id, cuantos), c.libro);
  return lote;
}

function completarInvestigacion(c: CtxLeyMateria, p: Person, pasos: Paso[]): boolean {
  const celda = celdaPropia(c, p.x, p.y);
  const lote = c.materia.nuevo(Rol.Objeto, celda, 0);
  const proceso = iniciarProceso(c, lote, pasos, Math.round(p.x), Math.round(p.y));
  const t = tecnicaDe(p);
  t.proceso = { tipo: 'research', receta: -1, generacion: 1, padres: [], proceso, original: pasos };
  let terminado = false;
  for (let i = 0; i < 50 && t.proceso; i++) {
    c.mundo.tick++;
    terminado = researchTechnology(c.mundo, p);
    mantenerTecnica(c);
  }
  assert.equal(t.proceso, null, 'la prueba atraviesa el final del proceso');
  return terminado;
}

test('T04A: el olvido pierde la receta al desaparecer el último recuerdo vivo, aunque quede un objeto', t => {
  const { mundo, c, id } = prepararCultura(t);
  const [a, b] = mundo.people as [Person, Person, ...Person[]];
  const objeto = silice(c, -1, 0.01, codigoForma(formaCultura));
  (a.carga ??= []).push(objeto);
  anotarRecuerdo(a, id, mundo.tick);
  anotarRecuerdo(b, id, mundo.tick);
  mantenerTecnica(c);
  mundo.tick = Math.ceil(vidaReceta(tauRecetaTicks(a.genome.learningRate))) + 1;
  tecnicaDe(b).recetas[0]!.usada = mundo.tick;
  mantenerTecnica(c);
  assert.equal(mundo.totals.recetasPerdidas, 0);
  assert.equal(tecnicaDe(a).recetas.length, 0);
  mundo.tick += Math.ceil(vidaReceta(tauRecetaTicks(b.genome.learningRate))) + 1;
  mantenerTecnica(c);
  mantenerTecnica(c);
  assert.equal(mundo.totals.recetasPerdidas, 1);
  assert.equal(mundo.recetasLotesPerdidas?.[id], true);
  assert.equal(c.materia.vivo(objeto), true);
  assert.equal(tecnicaDe(a).recetas.length, 0);
  assert.equal(craftTechnology(mundo, a, String(id)), false);
  assert.equal(mundo.events.filter(e => e.text.includes('Se perdió la receta')).length, 1);
});

test('T04A: la muerte deja la receta perdida tras recargar y el redescubrimiento necesita pagar y aportar novedad', t => {
  const { mundo, motor, c, pasos, id } = prepararCultura(t);
  const portador = mundo.people.find(p => p.role === 'neighbor')!;
  anotarRecuerdo(portador, id, mundo.tick);
  mantenerTecnica(c);
  portador.demography.health = 1e-8;
  portador.hunger = 1;
  portador.thirst = 1;
  mundo.tick++;
  advancePopulation(mundo, { beforeDeath: transferEstate, emit: e => { addEvent(mundo, deathContext(mundo, e)); } });
  mantenerTecnica(c);
  assert.equal(mundo.people.some(p => p.id === portador.id), false);
  assert.equal(mundo.totals.recetasPerdidas, 1);
  assert.equal(mundo.recetasLotesPerdidas?.[id], true);

  const store = new Store(':memory:');
  t.after(() => store.close());
  store.guardar(motor.instantanea());
  const corte = store.cargarInstantanea()!;
  motor.cargar(corte.instantanea, corte.epoca);
  const recargado = corte.instantanea.world, contexto = ctxMateriaDe(recargado);
  assert.equal(recargado.recetasLotesPerdidas?.[id], true);
  assert.deepEqual(leerReceta(contexto.globales.registro, id)?.map(p => p.op), pasos.map(p => p.op));
  assert.deepEqual(culturaLotesDe(contexto.globales.registro)?.perdidasConPerfil().map(([idPerdido]) => idPerdido), [id]);
  assert.equal(tecnicaMundoDe(recargado)?.perdidas, 1);

  const p = recargado.people[0]!, celda = celdaPropia(contexto, p.x, p.y);
  const materiaPrima = silice(contexto, -1, 2);
  (p.carga ??= []).push(materiaPrima);
  const vistaIgual = silice(contexto, celda, 0.01, codigoForma(formaCultura));
  const masaAntes = contexto.materia.vista(materiaPrima).masa;
  const energiaAntes = reservaJ(contexto, p.cuerpo!);
  assert.equal(completarInvestigacion(contexto, p, pasos), false, 'un objeto visible igual descarta la novedad');
  assert.ok(contexto.materia.vista(materiaPrima).masa < masaAntes, 'el intento gastó materia');
  assert.ok(reservaJ(contexto, p.cuerpo!) < energiaAntes, 'el intento gastó energía');
  assert.equal(recargado.totals.recetasRedescubiertas, 0);
  assert.equal(tecnicaDe(p).recetas.length, 0);

  contexto.materia.moverParte(vistaIgual, materiaPrima, { parte: Parte.Todo, esp: 0, cuantos: 0, kappa: null });
  contexto.materia.liberar(vistaIgual);
  const n = contexto.globales.registro.n;
  assert.equal(completarInvestigacion(contexto, p, pasos), true);
  assert.equal(tecnicaDe(p).recetas[0]?.id, id);
  assert.equal(contexto.globales.registro.n, n, 'la receta conserva su id canónico');
  assert.equal(recargado.recetasLotesPerdidas?.[id], undefined);
  assert.equal(recargado.totals.recetasRedescubiertas, 1);
  assert.equal(recargado.events.filter(e => e.text.includes('redescubrió la receta')).length, 1);
  const vista = { people: [], tecnicaMundo: tecnicaMundoDe(recargado) } as unknown as WorldView;
  assert.match(tecnicaGrabada(vista, null), /Recetas redescubiertas/);
  assert.equal(vista.tecnicaMundo?.redescubrimientos, 1);
});

test('T04A: perder un perfil refrescado da los mismos bytes al continuar o al recargar', t => {
  const { mundo, motor, c, id } = prepararCultura(t);
  const portador = mundo.people[0]!;
  const refrescar = (nivel: number) => {
    const vector = CLAVES_FUNCIONALES.map((_, i) => i === 0 ? nivel : 0);
    recordarReceta(tecnicaDe(portador), { id, usada: mundo.tick, generacion: 1, padres: [], vector });
    mantenerTecnica(c);
    return vector;
  };
  refrescar(0.25);
  const actualizado = refrescar(0.75);

  const store = new Store(':memory:');
  t.after(() => store.close());
  store.guardar(motor.instantanea());
  const corte = store.cargarInstantanea()!;
  const perder = (ctx: CtxLeyMateria) => {
    ctx.mundo.tick += Math.ceil(vidaReceta(tauRecetaTicks(portador.genome.learningRate))) + 1;
    mantenerTecnica(ctx);
    assert.equal(ctx.mundo.recetasLotesPerdidas?.[id], true);
    const registro = ctx.globales.registro;
    assert.deepEqual(culturaLotesDe(registro)?.perdidasConPerfil(), [[id, { vector: actualizado, generacion: 1, padres: [] }]]);
    const entrada = registro.leer(registro.n - 1);
    assert.ok(entrada);
    return entrada;
  };
  const continuo = perder(c);
  motor.cargar(corte.instantanea, corte.epoca);
  assert.deepEqual(perder(ctxMateriaDe(corte.instantanea.world)), continuo);
});

test('T04A: la barrera suma migraciones y contabiliza un solo redescubrimiento aunque dos dueños lo completen', () => {
  const mundo = createWorld(7), otro = createWorld(7);
  const [a, b] = mundo.people as [Person, Person, ...Person[]];
  const memoria = compartirCulturaLotes(), registro = new RegistroContenido(2);
  const id = registro.insertar(new Uint8Array([1]));
  const cultura = new CulturaLotes(registro, memoria);
  const remota = new CulturaLotes(new RegistroContenido(registro.memoria!), memoria);
  const sucesos: Omit<ChronicleEvent, 'id' | 'tick'>[] = [];
  const emitir = (suceso: Omit<ChronicleEvent, 'id' | 'tick'>) => sucesos.push(suceso);
  const cerrar = () => {
    cultura.medir(mundo, emitir);
    remota.medir(otro, emitir);
    cultura.cerrar(mundo, [cultura.tomarParte(), remota.tomarParte()].filter(p => p !== undefined), emitir);
  };
  mundo.people = [a];
  otro.people = [];
  anotarRecuerdo(a, id, 0);
  cultura.iniciarMundo(mundo);
  cultura.iniciarLocal(mundo);
  remota.iniciarLocal(otro);

  mundo.people = [];
  otro.people = [a];
  cerrar();
  assert.equal(mundo.totals.recetasPerdidas, 0);
  otro.people = [];
  cerrar();
  assert.equal(cultura.perdida(id) && remota.perdida(id), true);
  const perfil = cultura.perdidasConPerfil();
  assert.equal(perfil[0]?.[0], id);
  assert.deepEqual(remota.perdidasConPerfil(), perfil, 'el dueño remoto ve el perfil publicado en la barrera');
  assert.equal(mundo.totals.recetasPerdidas, 1);
  assert.equal(sucesos.length, 1);
  mundo.people = [a];
  otro.people = [b];
  anotarRecuerdo(b, id, 0);
  const suceso: Omit<ChronicleEvent, 'id' | 'tick'> = {
    kind: 'invention', text: 'Redescubrimiento', actors: [b.id], cause: 'Proceso terminado', source: 'simulation',
  };
  cultura.recuperar(id, { ...suceso, actors: [a.id] });
  remota.recuperar(id, suceso);
  cerrar();
  assert.equal(mundo.totals.recetasRedescubiertas, 1);
  assert.equal(cultura.perdida(id) || remota.perdida(id), false);
  assert.deepEqual(remota.perdidasConPerfil(), [], 'el perfil activo ya no se ofrece como perdido');
  assert.equal(sucesos.length, 2);

  // Una misma receta puede perderse repetidamente con perfiles distintos, incluso volviendo al primero.
  otro.people = [];
  for (const vector of [perfil[0]![1].vector.map(v => v + 1), perfil[0]![1].vector]) {
    a.technology.tecnica!.recetas[0]!.vector = vector;
    cerrar();
    mundo.people = [];
    cerrar();
    const esperado = [[id, { ...perfil[0]![1], vector }]];
    assert.deepEqual(cultura.perdidasConPerfil(), esperado);
    assert.deepEqual(remota.perdidasConPerfil(), esperado);
    assert.deepEqual(Object.keys(mundo.perfilesRecetasLotes!), [String(id)]);
    assert.equal(registro.n, 1, 'el registro conserva la firma de receta sin agregar entradas por pérdida');
    mundo.people = [a];
  }
});

test('T04A: un motor de dos dueños detecta el olvido tras cargar un corte V25 sin estado cultural', async t => {
  const mundo = createWorld(7, parseParams({ v23: escalon('duenos') }));
  const config = unSoloDueno(7);
  const unico = crearMotor(mundo, config);
  t.after(() => unico.cerrar());
  unico.cargar({ world: mundo, materia: null }, 0);
  unico.paso([]);
  const c = ctxMateriaDe(mundo), registro = c.globales.registro;
  const pasos: Paso[] = [{ op: 'unir', insumo: sustanciasDe(c).SiO2, forma: 0, masa: 0.01 }];
  const aprendida = registrarReceta(registro, pasos);
  const sinPortador = registrarReceta(registro, [{ op: 'unir', insumo: sustanciasDe(c).SiO2, forma: 0, masa: 0.02 }]);
  const portador = mundo.people.find(p => p.role === 'neighbor')!;
  const vida = vidaReceta(tauRecetaTicks(portador.genome.learningRate));
  mundo.tick = Math.floor(vida);
  for (const p of mundo.people) p.demography.age = mundo.tick - p.bornAt;
  anotarRecuerdo(portador, aprendida, 0);
  const corte = unico.instantanea();
  delete mundo.recetasLotesPerdidas;
  delete mundo.totals.recetasPerdidas;
  delete mundo.totals.recetasRedescubiertas;

  const motor = crearMotor(mundo, { ...config, hilos: 2 });
  t.after(() => motor.cerrar());
  motor.cargar(corte, 1);
  assert.equal(motor.vista().totals.recetasPerdidas, 0);
  assert.deepEqual(motor.vista().recetasLotesPerdidas, {});
  motor.paso([]);
  const reunido = motor.instantanea().world;
  assert.equal(reunido.totals.recetasPerdidas, 1);
  assert.equal(reunido.recetasLotesPerdidas?.[aprendida], true);
  assert.equal(reunido.recetasLotesPerdidas?.[sinPortador], undefined);
  assert.equal(reunido.people.some(p => tecnicaDe(p).recetas.some(r => r.id === aprendida)), false);
  assert.equal(reunido.events.filter(e => e.text.includes('Se perdió la receta')).length, 1);
});

const SEMILLA = 51926;
const ORIGEN = { x: 20, y: 15 }, OTRO = { x: 20, y: 16 };
const CALOR = 439821;
const FORMA = codigoForma({ largo: .3, ancho: .07, grueso: .015, filo: .6, hueco: 0 });
const FORMA_2 = codigoForma({ largo: .2, ancho: .2, grueso: .025, filo: .1, hueco: .15 });
const TODO = { parte: Parte.Todo, esp: 0, cuantos: 0, kappa: null };

function añadir(c: CtxLeyMateria, p: Person, esp: number, kg: number, forma = 0) {
  const lote = c.materia.nuevo(Rol.Objeto, REF_NULA, forma);
  const cuantos = Math.round(kg / (c.quimica.sustancia(esp).masa * 1e-6));
  c.materia.fuente(lote, Float64Array.of(esp, cuantos, 0, CALOR), c.libro);
  (p.carga ??= []).push(lote);
  return lote;
}

async function escena(t: test.TestContext, tipo: 'material' | 'herramienta' | 'devuelto') {
  const params = parseParams({ v23: escalon('duenos'), motor: { hilos: 2, gpu: [] } });
  const mundo = createWorld(SEMILLA, params);
  const [a, b] = mundo.people.filter(p => p.role === 'neighbor');
  assert.ok(a && b);
  const ubicacionA = tipo === 'devuelto' ? OTRO : ORIGEN;
  const ubicacionB = tipo === 'devuelto' ? ORIGEN : OTRO;
  Object.assign(a, ubicacionA, { action: 'cooperate', target: ubicacionA, lastSocial: -35, work: 16, decisionAt: 100 });
  Object.assign(b, ubicacionB, { action: 'rest', target: ubicacionB, lastSocial: -35, decisionAt: 100 });
  mundo.people = [...mundo.people.filter(p => p.role !== 'neighbor'), a, b];
  for (const p of mundo.people.filter(p => p.role !== 'neighbor')) {
    Object.assign(p, ORIGEN, { action: 'rest', target: ORIGEN, lastSocial: 0, decisionAt: 100 });
  }
  const inicial = crearMotor(mundo, unSoloDueno(SEMILLA));
  inicial.cargar({ world: mundo, materia: null }, 0);
  const c = ctxMateriaDe(mundo), { madera, SiO2 } = sustanciasDe(c);
  const deA = tipo === 'material' ? añadir(c, a, madera, 12) : añadir(c, a, SiO2, 2, FORMA);
  if (tipo !== 'material') añadir(c, a, SiO2, 2, FORMA_2);
  const deB = añadir(c, b, tipo === 'material' ? SiO2 : madera, 12);
  const semilla = inicial.instantanea();
  const corte = { ...semilla, world: structuredClone(semilla.world) };
  setParams(corte.world, params);
  await inicial.cerrar();
  const motor = crearMotor(corte.world, { ...unSoloDueno(SEMILLA), hilos: 2, verificar: true });
  t.after(() => motor.cerrar());
  motor.cargar(corte, 0);
  motor.paso([]);
  const d = duenoSi(corte.world)!, f = d.frente;
  const aSlot = slotDe(d.ref(a.uid!)), bSlot = slotDe(d.ref(b.uid!));
  assert.notEqual(f.dueno[aSlot], f.dueno[bSlot], 'la escena cruza dos dueños reales');
  const localA = d.personas.get(aSlot), localB = d.personas.get(bSlot);
  assert.equal(f.dueno[aSlot], tipo === 'devuelto' ? 1 : 0);
  return { motor, d, localA, localB, a, b, deA, deB, madera, SiO2, params };
}

function comprobarSaldo(d: NonNullable<ReturnType<typeof duenoSi>>): void {
  const saldo = d.balanceMateria();
  assert.deepEqual(saldo.hallado, saldo.esperado, 'se conservan cada elemento y la energía entera');
  const i = d.balanceBuzones()!;
  assert.equal(i.enviados, i.aplicados + i.devueltos + i.depositados + i.reenviados + i.pendientes);
  assert.ok(i.edadMaxGarantia <= 2);
}

test('trueque V26 en h=2: F3 observa el frente, ambos dueños acreditan y se registra una sola cooperación', async t => {
  const { motor, d, localA, a, b, deA, deB, madera, SiO2 } = await escena(t, 'material');
  assert.ok(localA);
  assert.equal(cooperationOpportunity(d.mundo, localA)?.truequeEntreDuenos, true);
  conResumenTruequeF3(d.mundo, () => {
    assert.equal(cooperationOpportunity(d.mundo, localA)?.person.id, b.id);
    assert.equal(cooperationOpportunity(d.mundo, localA)?.person.id, b.id);
  });
  const m = d.materia!;
  const maderaInicial = m.cuantos(deA, madera), piedraInicial = m.cuantos(deB, SiO2);
  const calorA = m.calor(deA), calorB = m.calor(deB);
  const antes = motor.instantanea().world;
  motor.paso([]);
  const corte = motor.instantanea(), finalA = corte.world.people.find(p => p.id === a.id)!;
  const finalB = corte.world.people.find(p => p.id === b.id)!;
  const recibidaA = finalA.carga!.find(lote => lote !== deA)!;
  const recibidaB = finalB.carga!.find(lote => lote !== deB)!;
  assert.ok(m.cuantos(recibidaA, SiO2) > 0 && m.cuantos(recibidaB, madera) > 0);
  assert.equal(m.cuantos(deA, madera) + m.cuantos(recibidaB, madera), maderaInicial);
  assert.equal(m.cuantos(deB, SiO2) + m.cuantos(recibidaA, SiO2), piedraInicial);
  assert.equal(m.calor(deA) + m.calor(recibidaB), calorA);
  assert.equal(m.calor(deB) + m.calor(recibidaA), calorB);
  assert.equal(m.propio(recibidaA), true);
  assert.equal(m.propio(recibidaB), false);
  assert.equal(corte.world.totals.trade, 1);
  assert.equal(corte.world.totals.cooperation, 1);
  const sucesos = corte.world.events.filter(e => e.kind === 'cooperation');
  assert.equal(sucesos.length, 1);
  assert.deepEqual(sucesos[0]!.actors, [a.id, b.id]);
  assert.ok(finalA.bonds[b.id]! > (antes.people.find(p => p.id === a.id)!.bonds[b.id] ?? .2));
  assert.ok(finalB.bonds[a.id]! > (antes.people.find(p => p.id === b.id)!.bonds[a.id] ?? .2));
  assert.ok([finalA, finalB].every(p => p.experiences.some(e => e.causeId === sucesos[0]!.id)));
  assert.equal(decodificarEnVuelo(corte.materia!.enVuelo).length, 0);
  comprobarSaldo(d);
});

test('trueque V26 en h=2: B ya no posee la contrapartida y A recupera el mismo útil con forma y calor', async t => {
  const { motor, d, localB, a, b, deA, deB, SiO2 } = await escena(t, 'devuelto');
  assert.ok(localB);
  const c = ctxMateriaDe(d.mundo), m = c.materia, forma = m.vista(deA).forma;
  const calor = m.calor(deA), cuantos = m.cuantos(deA, SiO2);
  const { suelo } = lotesDeCelda(c, c.terreno.celda(localB.x, localB.y), { suelo: -1, agua: -1, vida: -1, aire: -1 });
  assert.ok(m.moverParte(deB, suelo, TODO) > 0);
  m.liberar(deB);
  localB.carga!.length = 0;
  let devoluciones = 0;
  const enviar = d.buzon.enviar.bind(d.buzon);
  d.buzon.enviar = (destino, i) => {
    if (i.tipo === TipoIntento.LiquidarTrueque && i.lote === deA && i.bytes === null) devoluciones++;
    enviar(destino, i);
  };
  motor.paso([]);
  const corte = motor.instantanea(), finalA = corte.world.people.find(p => p.id === a.id)!;
  const finalB = corte.world.people.find(p => p.id === b.id)!;
  assert.ok(finalA.carga!.includes(deA));
  assert.equal(m.vista(deA).forma, forma);
  assert.equal(m.cuantos(deA, SiO2), cuantos);
  assert.equal(m.calor(deA), calor);
  assert.deepEqual(finalB.carga, []);
  assert.equal(corte.world.totals.trade ?? 0, 0);
  assert.equal(corte.world.events.some(e => e.kind === 'cooperation'), false);
  assert.equal(devoluciones, 1, 'B expidió la devolución de la oferta');
  assert.equal(decodificarEnVuelo(corte.materia!.enVuelo).length, 0);
  comprobarSaldo(d);
});

test('trueque V26 en h=2: A fallece en F5 y su contravalor se deposita exactamente en su celda', async t => {
  const { motor, d, localA, a, b, deA, deB, madera, SiO2, params } = await escena(t, 'material');
  assert.ok(localA);
  const traits = demographicTraits(localA.genome, params.cuerpo);
  const edad = Math.ceil(traits.maximumAge * 3);
  localA.bornAt = d.tick - edad;
  localA.demography.age = edad;
  localA.demography.health = 1e-12;
  const c = ctxMateriaDe(d.mundo), m = c.materia;
  const { suelo } = lotesDeCelda(c, c.terreno.celda(localA.x, localA.y), { suelo: -1, agua: -1, vida: -1, aire: -1 });
  const piedraInicial = m.cuantos(deB, SiO2), sueloInicial = m.cuantos(suelo, SiO2);
  const calorB = m.calor(deB);
  const garantiasSuelo: Float64Array[] = [];
  const abonar = m.abonar.bind(m);
  m.abonar = (lote, garantia, libro) => {
    if (lote === suelo) garantiasSuelo.push(garantia.slice());
    abonar(lote, garantia, libro);
  };
  const depositados = d.balanceBuzones()!.depositados;
  motor.paso([]);
  const corte = motor.instantanea();
  assert.equal(corte.world.people.some(p => p.id === a.id), false);
  assert.ok(corte.world.events.some(e => e.kind === 'death' && e.actors.includes(a.id)));
  const receptor = corte.world.people.find(p => p.id === b.id)!;
  assert.ok(receptor.carga!.some(lote => m.cuantos(lote, madera) > 0 && lote !== deA));
  assert.equal(corte.world.totals.trade, 1);
  assert.equal(d.balanceBuzones()!.depositados - depositados, 1);
  assert.equal(m.cuantos(suelo, SiO2) - sueloInicial, piedraInicial - m.cuantos(deB, SiO2));
  assert.deepEqual(garantiasSuelo, [Float64Array.of(SiO2, piedraInicial - m.cuantos(deB, SiO2), 0, calorB - m.calor(deB))]);
  assert.equal(decodificarEnVuelo(corte.materia!.enVuelo).length, 0);
  comprobarSaldo(d);
});

test('trueque V26 en h=2: si la carga cambia antes de F6, el pago confirmado queda a los pies de A', async t => {
  const { motor, d, localA, a, b, deA, deB, SiO2 } = await escena(t, 'material');
  assert.ok(localA);
  const c = ctxMateriaDe(d.mundo), m = c.materia;
  const piedraInicial = m.cuantos(deB, SiO2), calorInicial = m.calor(deB);
  const vaciar = d.buzon.vaciar.bind(d.buzon);
  let inyectado = REF_NULA;
  d.buzon.vaciar = (cola, aplicar) => vaciar(cola, i => {
    if (cola === 'C' && i.tipo === TipoIntento.LiquidarTrueque && i.bytes) inyectado = añadir(c, localA, SiO2, 300);
    aplicar(i);
  });
  const celda = c.terreno.celda(localA.x, localA.y), antes = new Float64Array(16);
  const nAntes = m.lotes(celda, Rol.Objeto, antes);
  motor.paso([]);
  const corte = motor.instantanea(), finalA = corte.world.people.find(p => p.id === a.id)!;
  assert.ok(inyectado !== REF_NULA);
  assert.deepEqual(finalA.carga, [deA, inyectado], 'el contravalor no sobrecarga A');
  const despues = new Float64Array(16), n = m.lotes(celda, Rol.Objeto, despues);
  const suelto = despues.subarray(0, n).filter(lote => !antes.subarray(0, nAntes).includes(lote));
  assert.equal(suelto.length, 1);
  assert.equal(m.cuantos(suelto[0]!, SiO2), piedraInicial - m.cuantos(deB, SiO2));
  assert.equal(m.calor(suelto[0]!), calorInicial - m.calor(deB));
  assert.ok(corte.world.events.some(e => e.kind === 'cooperation' && e.actors.includes(b.id)));
  assert.equal(corte.world.totals.trade, 1);
  comprobarSaldo(d);
});

test('trueque V26 en h=2: una oferta rechazada también se devuelve a los pies si ya no cabe', async t => {
  const { motor, d, localA, a, deA, madera, SiO2 } = await escena(t, 'material');
  assert.ok(localA);
  const c = ctxMateriaDe(d.mundo), m = c.materia;
  const maderaInicial = m.cuantos(deA, madera), calorInicial = m.calor(deA);
  const enviar = d.buzon.enviar.bind(d.buzon);
  d.buzon.enviar = (destino, i) => enviar(destino, i.tipo === TipoIntento.OfrecerTrueque
    ? { ...i, a: refDe(slotDe(i.a), genDe(i.a) + 1) } : i);
  const vaciar = d.buzon.vaciar.bind(d.buzon);
  let inyectado = REF_NULA;
  d.buzon.vaciar = (cola, aplicar) => vaciar(cola, i => {
    if (cola === 'C' && i.tipo === TipoIntento.LiquidarTrueque && !i.bytes) inyectado = añadir(c, localA, SiO2, 300);
    aplicar(i);
  });
  const celda = c.terreno.celda(localA.x, localA.y), antes = new Float64Array(16);
  const nAntes = m.lotes(celda, Rol.Objeto, antes);
  motor.paso([]);
  const corte = motor.instantanea(), finalA = corte.world.people.find(p => p.id === a.id)!;
  assert.ok(inyectado !== REF_NULA);
  assert.deepEqual(finalA.carga, [deA, inyectado]);
  const despues = new Float64Array(16), n = m.lotes(celda, Rol.Objeto, despues);
  const suelto = despues.subarray(0, n).filter(lote => !antes.subarray(0, nAntes).includes(lote));
  assert.equal(suelto.length, 1);
  assert.equal(m.cuantos(suelto[0]!, madera), maderaInicial - m.cuantos(deA, madera));
  assert.equal(m.calor(suelto[0]!), calorInicial - m.calor(deA));
  assert.equal(corte.world.totals.trade, 0);
  comprobarSaldo(d);
});

test('un checkpoint V26 retiene la liquidación de trueque, la edad y su garantía exacta', () => {
  const enVuelo = {
    tipo: TipoIntento.LiquidarTrueque, de: REF_NULA, a: REF_NULA, uidDestino: 24, tickOrigen: 126,
    celda: 256, lote: 42, nonce: 97, materia: Float64Array.of(5, 111, 0, 439821),
    dato: Float64Array.of(FORMA, 42, 0.4, 0.1), bytes: null,
  };
  assert.deepEqual(decodificarEnVuelo(codificarEnVuelo([enVuelo])), [enVuelo]);
});
