import test from 'node:test';
import assert from 'node:assert/strict';
import {
  AREA_CELDA, GEN, decisionVacia, elegirFaunaV23, prefiereCarne, type AgenteVisto, type CeldaVista, type PercepcionFaunaV23, type YoFauna,
} from '../src/world/decision/fauna.js';
import { FUNDADORES, genomaFundador, golpearAnimal, leyFauna } from '../src/world/ley-fauna.js';
import { TASA_INGESTA } from '../src/shared/naturaleza.js';
import { balanceConservacion, paramsDeEncender } from '../scripts/lab/encender.mjs';
import { createWorld, stepWorld } from '../src/world/index.js';
import { masaDe } from '../src/world/materia/cuerpo.js';
import { Rol } from '../src/world/materia/tipos.js';
import { ctxMateriaDe } from '../src/world/motor/acceso.js';
import { DATO_GOLPEAR } from '../src/world/motor/contratos.js';

// ── La dieta: lo que rinde cada kg que pasa por la boca ───────────────────────────────────────────────────────

const azarFijo = (): (() => number) => { let s = 1; return () => (s = (s * 16807) % 2147483647) / 2147483647; };
const agente = (o: Partial<AgenteVisto>): AgenteVisto => ({ ref: 1, uid: 2, persona: false, x: 1, y: 0, d: 1, masa: 1,
  carnivoria: 0, velocidad: 0.3, defensa: 0, afin: false, pareja: false, ...o });
const celda = (o: Partial<CeldaVista>): CeldaVista => ({ celda: 0, x: 0, y: 0, d: 0, comida: 0, agua: 0, habitable: true,
  libre: AREA_CELDA, ...o });
// J/kg medidos en la V23: el pasto de las celdas ronda 10 MJ/kg y el tejido animal 7,5 MJ/kg.
const J_PASTO = 1e7, J_CARNE = 7.5e6;
const percepcion = (agentes: AgenteVisto[], celdas: CeldaVista[]): PercepcionFaunaV23 =>
  ({ agentes, nAgentes: agentes.length, celdas, nCeldas: celdas.length, alarma: 0, jPorComida: 5e7, jPorKgPasto: J_PASTO, carronaJ: 0 });
const yo = (k: number, o: Partial<YoFauna> = {}): YoFauna => ({ uid: 1, x: 0, y: 0, masa: FUNDADORES[k]!.masa,
  genoma: genomaFundador(k), hambre: 0.8, sed: 0, reservaRel: 0.9, reservaJ: 1e7, habituacion: 0, sobresalto: 0,
  fertil: false, jPorKgCarne: J_CARNE, ...o });
const congenere = (k: number): AgenteVisto => agente({ masa: FUNDADORES[k]!.masa, carnivoria: genomaFundador(k)[GEN.carnivoria]!,
  defensa: genomaFundador(k)[GEN.defensa]! });
const pasto = (): CeldaVista[] => [celda({ comida: 1 }), celda({ x: -1, d: 1, celda: 1, comida: 1 })];

test('la dieta sale de los J por kg de cada alimento para la carnivoría de cada cual', () => {
  const carn = (k: number): number => genomaFundador(k)[GEN.carnivoria]!;
  for (const k of [0, 1, 2]) assert.equal(prefiereCarne(carn(k), J_CARNE, J_PASTO), false, `fundador ${k}`);
  for (const k of [4, 5]) assert.equal(prefiereCarne(carn(k), J_CARNE, J_PASTO), true, `fundador ${k}`);
});

test('un omnívoro hambriento pasta junto a un congénere en vez de morderlo', () => {
  // El jabalí (carnivoría 0,22) veía en otro jabalí 90 kg de carne frente a una celda de pasto y lo perseguía.
  const d = elegirFaunaV23(yo(2), percepcion([congenere(2), congenere(1)], pasto()), azarFijo(), decisionVacia());
  assert.equal(d.accion, 'graze');
  assert.equal(d.presaUid, 0);
  // Sin pasto a la vista busca pasto: tampoco ataca.
  const sinPasto = elegirFaunaV23(yo(2), percepcion([congenere(2)], [celda({}), celda({ x: -1, d: 1, celda: 1 })]), azarFijo(), decisionVacia());
  assert.notEqual(sinPasto.accion, 'hunt');
});

test('un carnívoro hambriento sigue cazando aunque haya pasto', () => {
  const d = elegirFaunaV23(yo(4), percepcion([congenere(1)], pasto()), azarFijo(), decisionVacia());
  assert.equal(d.accion, 'hunt');
});

// ── El mordisco: lo que abarca la boca que muerde ─────────────────────────────────────────────────────────────

test('un mordisco arranca como mucho la boca de quien muerde y el trozo cae en su celda', () => {
  const mundo = createWorld(7, paramsDeEncender({ regimen: 'abierto', hasta: 'fauna' }));
  stepWorld(mundo);
  const c = ctxMateriaDe(mundo), [cazador, presa] = mundo.animals;
  assert.ok(cazador?.cuerpo && presa?.cuerpo && cazador.uid && presa.uid);
  const antes = masaDe(c, presa.cuerpo), boca = TASA_INGESTA * masaDe(c, cazador.cuerpo) ** 0.75;
  const celdaCazador = c.terreno.celda(cazador.x, cazador.y);
  const cadaveres = (): number => {
    const buf = new Float64Array(8), n = c.materia.lotes(celdaCazador, Rol.Cadaver, buf);
    let kg = 0;
    for (let k = 0; k < Math.min(n, buf.length); k++) kg += c.materia.vista(buf[k]!).masa;
    return kg;
  };
  const enCelda = cadaveres();
  // Un trabajo que antes desgarraba el cuerpo entero.
  const golpe = new Float64Array(5);
  golpe[DATO_GOLPEAR.trabajo] = 1e10;
  golpe[DATO_GOLPEAR.dureza] = 1;
  golpearAnimal(c, c.ref(cazador.uid), c.ref(presa.uid), golpe);
  leyFauna.F5!(c);
  assert.ok(mundo.animals.includes(presa), 'un bocado no la mata');
  const perdido = antes - masaDe(c, presa.cuerpo);
  assert.ok(perdido > 0 && perdido <= boca * 1.05, `arrancó ${perdido} kg con una boca de ${boca} kg`);
  if (celdaCazador >= 0) assert.ok(cadaveres() - enCelda > 0, 'el trozo queda donde está quien muerde');
  assert.equal(balanceConservacion(mundo)?.ok, true);
});
