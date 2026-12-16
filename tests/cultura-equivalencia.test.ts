/** S2: una receta perdida se redescubre por equivalencia funcional (perfil del producto), no por bytes idénticos. */
import assert from 'node:assert/strict';
import test from 'node:test';
import { escalon } from '../src/shared/interruptores.js';
import { createWorld } from '../src/world/index.js';
import { unSoloDueno } from '../src/world/motor/contratos.js';
import { crearMotor } from '../src/world/motor/coordinador.js';
import { parseParams } from '../src/world/params.js';
import { Rol, type Paso } from '../src/world/materia/tipos.js';
import { ctxMateriaDe, type CtxLeyMateria } from '../src/world/motor/acceso.js';
import { celdaPropia, iniciarProceso } from '../src/world/materia/proceso.js';
import { sustanciasDe } from '../src/world/materia/ley-mundo.js';
import { type Person } from '../src/world/mundo/tipos.js';
import { craftTechnology, mantenerTecnica, researchTechnology, tecnicaDe } from '../src/world/technology.js';

const forma = { largo: 0.2, ancho: 0.05, grueso: 0.01, hueco: 0, filo: 0.8 };
const otraForma = { largo: 0.01, ancho: 0.01, grueso: 0.01, hueco: 0.9, filo: 0 };

function pasosDe(c: CtxLeyMateria, f: typeof forma, masa = 0.01): Paso[] {
  return [{ op: 'unir', insumo: sustanciasDe(c).SiO2, forma: 0, masa }, { op: 'romper', forma: f }];
}

function investigar(c: CtxLeyMateria, p: Person, pasos: Paso[]): boolean {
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
  assert.equal(t.proceso, null, 'el proceso material llega a su fin');
  return terminado;
}

/** A descubre una receta y muere sin enseñarla: queda perdida con su perfil en la memoria de la cultura. */
function perdidaPorMuerte(t: test.TestContext) {
  const mundo = createWorld(7, parseParams({ v23: escalon('tecnica') }));
  const motor = crearMotor(mundo, unSoloDueno(7));
  t.after(() => motor.cerrar());
  motor.cargar({ world: mundo, materia: null }, 0);
  const c = ctxMateriaDe(mundo);
  const [a, b] = mundo.people as [Person, Person, ...Person[]];
  assert.equal(investigar(c, a, pasosDe(c, forma)), true);
  const receta = tecnicaDe(a).recetas[0]!;
  mantenerTecnica(c);
  mundo.people = mundo.people.filter(p => p !== a);
  mantenerTecnica(c);
  mantenerTecnica(c);
  assert.equal(mundo.recetasLotesPerdidas?.[receta.id], true, 'la receta quedó perdida');
  return { mundo, c, b, receta };
}

test('S2: un producto funcionalmente equivalente con otros bytes redescubre la receta perdida y conserva su genealogía', t => {
  const { mundo, c, b, receta } = perdidaPorMuerte(t);
  const n = c.globales.registro.n;
  assert.equal(mundo.totals.recetasRedescubiertas, 0);
  assert.equal(investigar(c, b, pasosDe(c, forma, 0.0100001)), true);
  assert.equal(c.globales.registro.n, n, 'no se crea una receta nueva');
  const recordada = tecnicaDe(b).recetas.find(r => r.id === receta.id);
  assert.ok(recordada, 'recuerda la receta perdida con su id');
  assert.equal(recordada.generacion, receta.generacion);
  assert.deepEqual(recordada.padres, receta.padres);
  assert.equal(mundo.recetasLotesPerdidas?.[receta.id], undefined);
  assert.equal(mundo.totals.recetasRedescubiertas, 1);
  assert.equal(mundo.events.filter(e => e.text.includes('redescubrió la receta')).length, 1);
});

test('S2: un producto funcionalmente distinto no cuenta como redescubrimiento', t => {
  const { mundo, c, b, receta } = perdidaPorMuerte(t);
  investigar(c, b, pasosDe(c, otraForma));
  assert.equal(mundo.totals.recetasRedescubiertas, 0);
  assert.equal(mundo.recetasLotesPerdidas?.[receta.id], true, 'la receta sigue perdida');
  assert.ok(!tecnicaDe(b).recetas.some(r => r.id === receta.id));
});

test('S2: sin proceso material terminado no hay redescubrimiento (no hay rescate gratis)', t => {
  const { mundo, b, receta } = perdidaPorMuerte(t);
  assert.equal(craftTechnology(mundo, b, String(receta.id)), false);
  assert.equal(mundo.totals.recetasRedescubiertas, 0);
  assert.equal(mundo.recetasLotesPerdidas?.[receta.id], true);
});
