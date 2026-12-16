/**
 * Banco cabeza a cabeza de percepción por lotes V32 (CPU y GPU CUDA) en dos escalas sintéticas.
 * Uso: `tsx scripts/perf/banco-percepcion-v32-lotes.mts <salida.json>`. Tras 5 pasos de mundo y 5 iteraciones de calentamiento, mide 30 repeticiones (1.382 fauna / 313 personas y 6.000 / 1.500) y guarda mediana, media, KiB de PCIe y MiB de VRAM.
 */
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { paramsDeEncender } from '../lab/encender.mjs';
import { createWorld, stepWorld } from '../../src/world/index.js';
import { ctxMateriaDe } from '../../src/world/motor/acceso.js';
import { capturaFaunaV32, leyFauna } from '../../src/world/ley-fauna.js';
import { coherente, percibirLote, reservarPercepcion, VistaMundo, ventanasLote } from '../../src/world/decision/percepcion.js';
import { PLAN, planesPersonas } from '../../src/world/decision/planes.js';
import { prepararCerebros } from '../../src/world/decision/politica-persona.js';
import { TerrenoPercepcion } from '../../src/world/decision/terreno-percepcion.js';
import { lanzarFauna, recibirFauna } from '../../src/world/gpu-nativo/fauna.js';
import { lanzarPersonas, recibirPersonas } from '../../src/world/gpu-nativo/personas.js';
import { PercepcionGpu } from '../../src/world/gpu-nativo/percepcion.js';
import { OrganismosMundo } from '../../src/world/soa/organismos-mundo.js';
import { tileLookup } from '../../src/world/tile-index.js';

const salida = process.argv[2];
assert.ok(salida);
const repeticiones = 30;
const resultado = [];
for (const [escala, nF, nP] of [[1, 1382, 313], [5, 6000, 1500]] as const) {
  const mundo = createWorld(51926, paramsDeEncender({ regimen: 'abierto', hasta: 'duenos' }));
  for (let i = 0; i < 5; i++) stepWorld(mundo);
  const c = ctxMateriaDe(mundo);
  leyFauna.F2!(c);
  const gpu = new PercepcionGpu(2, 0, true);
  gpu.medirCuda = true;
  assert.ok(gpu.abrir(), gpu.ultimoError);
  try {
    const captura = capturaFaunaV32(c, gpu);
    assert.ok(captura.actores.length);
    const actores = Array.from({ length: nF }, (_, i) => captura.actores[i % captura.actores.length]!);
    let uid = 1;
    const vista = VistaMundo.de(new OrganismosMundo(false, () => uid++), new TerrenoPercepcion());
    const tiles = mundo.tiles.filter(t => t.terrain !== 'water'), tileIn = tileLookup(mundo.tiles);
    const personas = Array.from({ length: nP }, (_, s) => {
      const p = mundo.people[s % mundo.people.length]!, t = tiles[s * 7919 % tiles.length]!;
      return { ...p, id: `${p.id}-sintetica-${s}`, uid: undefined, x: t.x, y: t.y };
    });
    const planes = planesPersonas(vista.terreno.campos), slots = Int32Array.from(personas, (_, s) => s);
    vista.capturar(personas, mundo.tick, slots, tileIn, undefined);
    const lote = { tick: mundo.tick, despacho: 0, slots, plan: Uint16Array.from(personas, () => PLAN.conCerebro) };
    prepararCerebros(mundo, vista, lote, tileIn);
    const cpuP = reservarPercepcion(nP, planes), gpuP = reservarPercepcion(nP, planes);
    const cpu: number[] = [], paredGpu: number[] = [];
    let antes = { ...gpu.medidas };
    for (let i = -5; i < repeticiones; i++) {
      if (i === 0) antes = { ...gpu.medidas };
      const tick = mundo.tick + i + 5;
      captura.lectura.tick = tick;
      lote.tick = tick;
      lote.despacho++;
      const medirGpu = () => {
        const inicio = performance.now();
        const f = lanzarFauna(gpu, lote.despacho, actores, captura.lectura);
        const p = lanzarPersonas(gpu, vista, lote, planes);
        ventanasLote(vista, lote, planes, gpuP);
        recibirPersonas(gpu, p, vista, lote, gpuP);
        assert.ok(coherente(vista, lote, planes, gpuP));
        const decisiones = recibirFauna(gpu, f, actores, captura.lectura);
        gpu.aceptar(p, 0);
        gpu.aceptar(f, 0);
        assert.equal(decisiones.length, nF);
        return performance.now() - inicio;
      };
      const medirCpu = () => {
        const inicio = performance.now();
        captura.cpu(nF);
        percibirLote(vista, lote, planes, cpuP);
        return performance.now() - inicio;
      };
      let a: number, b: number;
      if ((i & 1) === 0) { a = medirCpu(); b = medirGpu(); }
      else { b = medirGpu(); a = medirCpu(); }
      if (i >= 0) { cpu.push(a); paredGpu.push(b); }
    }
    const median = (serie: number[]) => serie.sort((a, b) => a - b)[Math.floor(serie.length / 2)]!;
    const media = (serie: number[]) => serie.reduce((a, b) => a + b, 0) / serie.length;
    const r = { escala, fauna: nF, personas: nP, repeticiones, actoresFaunaFuente: captura.actores.length,
      cpuMs: median(cpu), gpuMs: median(paredGpu), cpuMediaMs: media(cpu), gpuMediaMs: media(paredGpu),
      subidaKiB: (gpu.medidas.subidaBytes - antes.subidaBytes) / repeticiones / 1024,
      bajadaKiB: (gpu.medidas.bajadaBytes - antes.bajadaBytes) / repeticiones / 1024,
      pcieKernelUs: (gpu.medidas.cudaMs - antes.cudaMs) * 1000 / repeticiones,
      vramMiB: gpu.medidas.vramBytes / 1048576 };
    resultado.push(r);
    console.log(JSON.stringify(r));
  } finally { gpu.cerrar(); }
}
writeFileSync(salida, JSON.stringify(resultado, null, 2) + '\n');
