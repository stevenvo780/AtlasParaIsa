import assert from 'node:assert/strict';
import test from 'node:test';
import { paramsDeEncender, balanceConservacion } from '../scripts/lab/encender.mjs';
import { createWorld, stepWorld } from '../src/world/index.js';
import { ctxMateriaDe } from '../src/world/motor/acceso.js';
import { capturaFaunaV32, leyFauna } from '../src/world/ley-fauna.js';
import { lanzarFauna, recibirFauna } from '../src/world/gpu-nativo/fauna.js';
import { lanzarPersonas, recibirPersonas } from '../src/world/gpu-nativo/personas.js';
import { PercepcionGpu } from '../src/world/gpu-nativo/percepcion.js';
import { philox4x32 } from '../src/world/gpu-nativo/philox.js';
import { coherente, percepcionDe, percibirLote, reservarPercepcion, ventanasLote } from '../src/world/decision/percepcion.js';
import { PLAN } from '../src/world/decision/planes.js';
import { prepararCerebros } from '../src/world/decision/politica-persona.js';
import { comprobarInvariantes } from '../src/world/invariantes.js';
import { observarFaunaGpu, observarPercepcionGpu } from '../src/world/gpu/invariantes.js';
import { tileLookup } from '../src/world/tile-index.js';

test('Philox4x32-10 reproduce el vector de referencia con contador y clave cero', () => {
  assert.deepEqual(philox4x32(0, 0, 0, 0), [0x6627e8d5, 0xe169c58d, 0xbc57ac4c, 0x9b00dbd8]);
});

test('GPU 0 y CPU coinciden en decisiones de lotes capturados del mundo', () => {
  let fauna = 0, personas = 0, esperas = 0;
  for (const semilla of [7, 42, 51926, 19104]) {
    const gpu = new PercepcionGpu(2, semilla, true);
    assert.ok(gpu.abrir(), gpu.ultimoError);
    try {
      const mundo = createWorld(semilla, paramsDeEncender({ regimen: 'abierto', hasta: 'duenos' }));
      for (let i = 0; i < 4; i++) {
        stepWorld(mundo);
        if (i === 0) continue;
        const c = ctxMateriaDe(mundo), antes = balanceConservacion(mundo);
        leyFauna.F2!(c);
        const f = capturaFaunaV32(c, gpu);
        assert.ok(f.actores.length);
        const esperado = f.cpu();
        const fp = lanzarFauna(gpu, 10 * semilla + i, f.actores, f.lectura);
        const { vista, planes } = percepcionDe(mundo);
        const slots = Int32Array.from(mundo.people, (_, s) => s);
        const tileIn = tileLookup(mundo.tiles);
        vista.capturar(mundo.people, mundo.tick, slots, tileIn, undefined);
        const lote = { tick: mundo.tick, despacho: 10 * semilla + i, slots: Int32Array.from(mundo.people, p => vista.slot(p)),
          plan: Uint16Array.from(mundo.people, (_, s) => s % 3 === 0 ? PLAN.sinCerebro : PLAN.conCerebro) };
        prepararCerebros(mundo, vista, lote, tileIn);
        const pp = lanzarPersonas(gpu, vista, lote, planes);
        const cpu = reservarPercepcion(slots.length, planes), salida = reservarPercepcion(slots.length, planes);
        percibirLote(vista, lote, planes, cpu);
        ventanasLote(vista, lote, planes, salida);
        recibirPersonas(gpu, pp, vista, lote, salida);
        assert.ok(coherente(vista, lote, planes, salida));
        assert.deepEqual(salida.celda, cpu.celda);
        assert.deepEqual(salida.pasos, cpu.pasos);
        assert.deepEqual(salida.valor, cpu.valor);
        assert.deepEqual(salida.utilidad, cpu.utilidad);
        observarPercepcionGpu(mundo, lote, {
          ...salida, celda: salida.celda.subarray(0, slots.length * salida.q),
          pasos: salida.pasos.subarray(0, slots.length * salida.q),
          valor: salida.valor.subarray(0, slots.length * salida.q),
          organismo: salida.organismo.subarray(0, 0), utilidad: salida.utilidad.subarray(0, slots.length * salida.a),
        });
        const actual = recibirFauna(gpu, fp, f.actores, f.lectura);
        observarFaunaGpu(mundo, actual);
        assert.deepEqual(comprobarInvariantes(mundo, { ids: ['m3.percepcion'] }), []);
        assert.deepEqual(actual, esperado);
        assert.deepEqual(balanceConservacion(mundo), antes);
        assert.equal(antes?.ok, true);
        gpu.aceptar(pp, 0); gpu.aceptar(fp, 0);
        fauna += f.actores.length;
        personas += slots.length;
      }
      esperas += gpu.medidas.esperas;
    } finally { gpu.cerrar(); }
  }
  assert.equal(esperas, 12);
  console.log(JSON.stringify({ fauna, personas, iguales: fauna + personas, esperas }));
});
