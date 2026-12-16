/** Sanidad de datos: la columna de cuerpo, el emisor de fotograma, la fuente de cinta y el corte transferible conservan V23 sin inventar campos. */
import assert from 'node:assert/strict';
import test, { type TestContext } from 'node:test';
import { deserialize } from 'node:v8';
import { cuerpoDeColumna } from '../src/shared/cuerpo-columna.js';
import { escalon } from '../src/shared/interruptores.js';
import type { RuntimeStats } from '../src/shared/types.js';
import type { LegacyRecord } from '../src/shared/demography.js';
import { fuenteFotograma } from '../src/server/cinta/fuente.js';
import { vistaParaEmision, teselasParaEmision } from '../src/server/sim-worker.js';
import { createWorld } from '../src/world/mundo/crear.js';
import { demographicTraits } from '../src/world/demography.js';
import { parseParams } from '../src/world/params.js';
import { ctxSi } from '../src/world/motor/acceso.js';
import { duenoSi } from '../src/world/motor/contexto.js';
import { repartirPorTramos } from '../src/world/motor/bloques.js';
import { unSoloDueno } from '../src/world/motor/contratos.js';
import { crearMotor } from '../src/world/motor/coordinador.js';
import { EmisorFotoDueno, type ParteFotoDueno } from '../src/world/motor/fotograma-dueno.js';
import type { FotogramaEnCurso, SucesoEnlaceCinta } from '../src/world/motor/fotograma.js';
import { crearSAB } from '../src/world/soa/arena.js';
import type { EstadoObra } from '../src/world/materia/piezas.js';

const runtime: RuntimeStats = { stepMs: 0, p95StepMs: 0, saveMs: 0, projectionMs: 0, snapshotBytes: 0,
  activeTiles: 0, processRssMiB: 0, tickHz: 0, fraccionSerial: 0,
  fases: { maintainRegions: 0, ecologia: 0, kernel: 0, fauna: 0, personas: 0, encuentros: 0,
    demografia: 0, comunidades: 0, reproduccion: 0, checkpoint: 0, muestreo: 0, save: 0, broadcast: 0 } };

function escenario(t: TestContext) {
  const world = createWorld(73, parseParams({ v23: escalon('obra') }));
  const motor = crearMotor(world, unSoloDueno(73));
  t.after(() => motor.cerrar());
  motor.cargar({ world, materia: null }, 0);
  const d = duenoSi(world)!;
  const emisor = new EmisorFotoDueno(world);
  const ranura = crearSAB(0, 1024 * 1024), versiones = new Float64Array(crearSAB(0, 65536));
  let generacion = 0;
  function emitir(conCaras = false) {
    const f: FotogramaEnCurso = { ranura, versiones, tick: world.tick, epoca: 0, completo: generacion === 0 };
    const parte = emisor.emitir(d, f, [], d.organismos, (px, py) => d.terrenoPercibido.paginaDe(px, py), generacion++, 0, conCaras);
    assert.equal(parte.desbordado, false);
    assert.equal(parte.compatFallback, false);
    return { f, parte };
  }
  return { world, motor, d, emisor, emitir };
}

function sucesos(parte: ParteFotoDueno): SucesoEnlaceCinta[] {
  const salida: SucesoEnlaceCinta[] = [];
  for (const bloque of parte.altasBloques) {
    const view = new DataView(bloque.buffer, bloque.byteOffset, bloque.byteLength);
    for (let p = 0; p < bloque.byteLength;) {
      const n = view.getUint32(p, true); p += 4;
      salida.push(deserialize(bloque.subarray(p, p + n)) as SucesoEnlaceCinta); p += n;
    }
  }
  return salida;
}

test('la columna conserva gestación y masa adulta de una base completa; una columna sola no inventa campos', () => {
  assert.equal(cuerpoDeColumna(undefined, { masa: 12, principal: 7, carga: 2, T: 300 }), undefined);
  const base = { masa: 12, masaAdulta: 60, reserva: 0.7, agua: 0.8, digestivo: 1, carga: 2, T: 300,
    principal: 7, embrion: { masa: 1, m0: 3, otro: 42 } };
  const cuerpo = cuerpoDeColumna(base, { masa: 13, principal: 0, T: 301 });
  assert.deepEqual(cuerpo, { ...base, masa: 13, T: 301 });
  assert.equal(base.masa, 12);
  const historico = JSON.parse('{"masa":12,"principal":7}');
  assert.equal(cuerpoDeColumna(historico, { masa: 13, principal: 7 }), undefined);
});

test('el emisor entrega cuerpo completo, crianza y fauna V23; poda obras desaparecidas', t => {
  const { world, d, emisor, emitir } = escenario(t);
  const p = world.people.find(p => p.role === 'neighbor')!;
  p.crianza = { cuidadores: [world.people[0]!.id], madurez: 0.5 };
  const estructura = world.structures[0]!;
  assert.ok(estructura);
  const obra: EstadoObra = { piezas: [], pendiente: null, agua: -1, comida: -1, terminada: true };
  Object.assign(estructura, { obraMaterial: obra });
  const primera = emitir().parte;
  const datos = sucesos(primera);
  const persona = datos.find(s => s.tipo === 'persona' && s.id === String(p.uid));
  assert.ok(persona?.tipo === 'persona' && persona.vista);
  assert.deepEqual(persona.vista.crianza, p.crianza);
  for (const campo of ['masa', 'masaAdulta', 'reserva', 'agua', 'digestivo', 'carga', 'T', 'principal'] as const)
    assert.ok(Number.isFinite(persona.vista.cuerpoVisto?.[campo]), campo);
  const animal = datos.find(s => s.tipo === 'animal');
  assert.ok(animal?.tipo === 'animal' && animal.vista?.v23);
  assert.ok(animal.vista.cuerpoVisto!.masaAdulta > 0);
  const obrasAntes = emisor.obrasEnCache;
  assert.ok(obrasAntes >= 1);
  world.structures.splice(world.structures.indexOf(estructura), 1);
  world.tick++;
  emitir();
  assert.equal(emisor.obrasEnCache, obrasAntes - 1);
  assert.ok(d.materia);
});

test('la fuente reduce inventario y reacción de todos los dueños y ordena el legado antes del límite', t => {
  const { world, d, emitir } = escenario(t);
  const p = world.people[0]!;
  const legacy = (tick: number): LegacyRecord => ({ id: `legacy-${tick}`, name: 'Test', role: 'neighbor',
    generation: 1, parents: [], bornAt: 0, diedAt: tick, cause: 'senescence', genome: { ...p.genome, alleles: [...p.genome.alleles] },
    traits: demographicTraits(p.genome, d.params.cuerpo), communityId: null });
  world.legacy = Array.from({ length: 40 }, (_, i) => legacy(i));
  const fuente = fuenteFotograma(world, 0, 'test', runtime, () => 1, () => undefined);
  const { f, parte } = emitir(true);
  assert.equal(parte.resumen!.legacy[0]!.diedAt, 39);
  const observada = { tick: 99, veces: 2, a: 1, b: 2, nivel: 1, lote: 7 };
  const remoto: ParteFotoDueno = { ...parte, hilo: 1, altasBloques: [], bajasBloques: [],
    resumen: { ...parte.resumen!, poblacion: 0, faunaViva: 0, estructurasVivas: 0,
      legacy: [legacy(100)], reaccionObservada: observada,
      actoresConInventario: [{ id: p.id, x: p.x, y: p.y, technology: { items: [], residue: { wood: 500, stone: 0, water: 0 } } }] } };
  const salida = fuente.cortePorDuenos!(d, f, new Int32Array(), { hilos: 2, cabecera: world,
    partes: [parte, remoto], clavesActivas: new Set(Object.keys(world.chunks)), chunksActivos: [...d.chunks],
    conCaras: true, limiteBytesTotal: 64 * 1024 * 1024, bajasConfirmadas: [] });
  assert.ok(salida);
  const cabecera = salida.sucesos.find(s => s.tipo === 'mundo');
  assert.ok(cabecera?.tipo === 'mundo' && cabecera.vista);
  assert.deepEqual(cabecera.vista.reaccionObservada, observada);
  assert.equal(cabecera.vista.demography!.recent[0]!.diedAt, 100);
  assert.equal(cabecera.vista.demography!.recent.length, 32);
  assert.equal(cabecera.vista.demography!.recent[31]!.diedAt, 9);
  assert.deepEqual(cabecera.vista.regionesVivas, Object.keys(world.chunks).sort());
  assert.ok(salida.serie!.sustancias > 0);
  const tecnologia = salida.sucesos.find(s => s.tipo === 'tecnologia');
  assert.ok(tecnologia?.tipo === 'tecnologia' && tecnologia.vista);
  const referencia = vistaParaEmision(world).technology!;
  assert.equal(tecnologia.vista.dynamics.residueMass, referencia.dynamics.residueMass + 500, 'el residuo remoto contribuye al inventario visible');
});

test('el corte transferible multihilo conserva V23 en vivo sin contexto de dueño ni nuevas reuniones', t => {
  const world = createWorld(73, parseParams({ v23: escalon('duenos') }));
  const chunks = Object.values(world.chunks);
  const propietarios = repartirPorTramos(chunks.map(c => c.cx), chunks.map(c => c.cy), 2);
  const remoto = chunks[propietarios.findIndex(h => h === 1)]!;
  const destino = world.tiles.find(t => Math.floor(t.x / 16) === remoto.cx && Math.floor(t.y / 16) === remoto.cy && t.terrain !== 'water')!;
  assert.ok(destino);
  Object.assign(world.people.at(-1)!, { x: destino.x + 0.5, y: destino.y + 0.5, target: { x: destino.x + 0.5, y: destino.y + 0.5 } });
  const motor = crearMotor(world, { ...unSoloDueno(73), hilos: 2, instantaneaTransferible: true });
  t.after(() => motor.cerrar());
  motor.cargar({ world, materia: null }, 0);
  const lectura = motor.instantanea().world;
  assert.equal(ctxSi(lectura), undefined);
  assert.ok(lectura.people.length > world.people.length, 'incluye habitantes del dueño remoto');
  const vista = vistaParaEmision(lectura);
  assert.equal(vista.people.length, lectura.people.length);
  assert.ok(vista.people.every(p => p.cuerpoVisto && p.cuerpoVisto.masaAdulta > 0));
  assert.ok(vista.animals!.every(a => a.v23 && a.cuerpoVisto));
  const teselas = [...teselasParaEmision(lectura).values()].flat();
  assert.equal(teselas.length, lectura.tiles.length);
  assert.ok(teselas.every(t => t.mat?.length));
  assert.ok(vista.sustancias?.length);
  assert.deepEqual(new Set(vista.regionesVivas), new Set(Object.keys(lectura.chunks)));
  const anterior = vista.people[0]!.cuerpoVisto!.masaAdulta;
  vista.people[0]!.cuerpoVisto!.masaAdulta = -1;
  assert.equal(vistaParaEmision(lectura).people[0]!.cuerpoVisto!.masaAdulta, anterior, 'las vistas no comparten estado mutable');
});
