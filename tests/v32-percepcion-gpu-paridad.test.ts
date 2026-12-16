/**
 * V32: paridad GPU 0 / CPU de la percepción (Philox, fauna, personas, R_CER, R_DER y CamposDerivados).
 * Misma decisión y cero divergencias; el host rechaza parches fuera de capacidad.
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import { paramsDeEncender, balanceConservacion } from '../scripts/lab/encender.mjs';
import { createWorld, stepWorld } from '../src/world/index.js';
import { ctxMateriaDe } from '../src/world/motor/acceso.js';
import { capturaFaunaV32, leyFauna } from '../src/world/ley-fauna.js';
import { masaPastoDeCelda } from '../src/world/materia/ley-mundo.js';
import { lanzarFauna, recibirFauna } from '../src/world/gpu-nativo/fauna.js';
import { lanzarPersonas, recibirPersonas } from '../src/world/gpu-nativo/personas.js';
import { PaquetePercepcion, PercepcionGpu, validarIndicesParches } from '../src/world/gpu-nativo/percepcion.js';
import { CamposDerivados } from '../src/world/gpu-nativo/campos-derivados.js';
import { GEN } from '../src/world/decision/fauna.js';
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
  let fauna = 0, personas = 0, esperas = 0, celdasPasto = 0;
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
        const completa = new Float64Array(8), estatica = new Float64Array(8);
        for (const tesela of mundo.tiles) {
          const celda = c.terreno.celda(tesela.x, tesela.y);
          f.lectura.leer(celda, completa);
          f.lectura.leerEstaticas(celda, estatica);
          assert.equal(completa[6], masaPastoDeCelda(c, celda));
          assert.equal(estatica[6], completa[6]);
          celdasPasto++;
        }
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
  console.log(JSON.stringify({ fauna, personas, iguales: fauna + personas, celdasPasto, esperas }));
});

test('R_CER: un slot reciclado con la misma revision y otra generacion re-sube sus pesos', () => {
  const gpu = new PercepcionGpu(2, 7, true);
  assert.ok(gpu.abrir(), gpu.ultimoError);
  try {
    const mundo = createWorld(7, paramsDeEncender({ regimen: 'abierto', hasta: 'duenos' }));
    stepWorld(mundo); stepWorld(mundo);
    const { vista, planes } = percepcionDe(mundo);
    const tileIn = tileLookup(mundo.tiles);
    const slotsRaiz = Int32Array.from(mundo.people, (_, s) => s);
    vista.capturar(mundo.people, mundo.tick, slotsRaiz, tileIn, undefined);
    const lote = { tick: mundo.tick, despacho: 7001, slots: Int32Array.from(mundo.people, p => vista.slot(p)),
      plan: Uint16Array.from(mundo.people, () => PLAN.conCerebro) };
    prepararCerebros(mundo, vista, lote, tileIn);
    const cpu1 = reservarPercepcion(lote.slots.length, planes), gpu1 = reservarPercepcion(lote.slots.length, planes);
    percibirLote(vista, lote, planes, cpu1);
    ventanasLote(vista, lote, planes, gpu1);
    const pendiente1 = lanzarPersonas(gpu, vista, lote, planes);
    recibirPersonas(gpu, pendiente1, vista, lote, gpu1);
    gpu.aceptar(pendiente1, 0);
    assert.deepEqual(gpu1.utilidad, cpu1.utilidad);
    // Reciclaje: misma revisionPolitica, generacion nueva y pesos distintos.
    const s = lote.slots[0]!, frente = vista.frente, revAntes = (frente.col('revisionPolitica') as Int32Array)[s]!;
    const pesos = Float64Array.from({ length: 212 }, (_, k) => ((k * 37) % 11 - 5) * 0.02);
    (frente.col('politica') as Float64Array).set(pesos, s * 212);
    const genArr = frente.gen as Int32Array;
    genArr[s] = genArr[s]! + 1;
    vista.organismos!.personas.marcarPesosPublicados(s, genArr[s]!);
    assert.equal((frente.col('revisionPolitica') as Int32Array)[s]!, revAntes);
    const lote2 = { ...lote, tick: mundo.tick + 1, despacho: 7002 };
    const cpu2 = reservarPercepcion(lote.slots.length, planes), gpu2 = reservarPercepcion(lote.slots.length, planes);
    percibirLote(vista, lote2, planes, cpu2);
    ventanasLote(vista, lote2, planes, gpu2);
    const pendiente2 = lanzarPersonas(gpu, vista, lote2, planes);
    recibirPersonas(gpu, pendiente2, vista, lote2, gpu2);
    gpu.aceptar(pendiente2, 0);
    // Sensibilidad: la CPU con los pesos nuevos difiere de la fila anterior en al menos una utilidad.
    assert.ok(Array.from(cpu2.utilidad.subarray(0, cpu2.a)).some((v, k) => v !== cpu1.utilidad[k]));
    assert.deepEqual(gpu2.utilidad, cpu2.utilidad);
    assert.deepEqual(gpu2.celda, cpu2.celda);
  } finally { gpu.cerrar(); }
});

test('mundo maduro: GPU 0 y CPU+Philox coinciden con carnivoros, fertiles, agua y carrona', () => {
  const gpu = new PercepcionGpu(2, 42, true);
  assert.ok(gpu.abrir(), gpu.ultimoError);
  try {
    const mundo = createWorld(42, paramsDeEncender({ regimen: 'abierto', hasta: 'duenos' }));
    for (let i = 0; i < 30; i++) stepWorld(mundo);
    const c = ctxMateriaDe(mundo);
    // La fertilidad depende de la reserva que cada fundador acumula comiendo; el escenario avanza hasta que
    // haya al menos un fértil (como mucho medio día) para que el kernel compare también la rama de pareja.
    let f: ReturnType<typeof capturaFaunaV32>;
    for (let i = 30; ; i++) {
      leyFauna.F2!(c);
      f = capturaFaunaV32(c, gpu);
      if (f.actores.some(a => a.yo.fertil) || i >= 1200) break;
      stepWorld(mundo);
    }
    assert.ok(f.actores.length >= 10, `actores=${f.actores.length}`);
    const carnivoros = f.actores.filter(a => (a.yo.genoma[GEN.carnivoria] ?? 0) >= 0.5).length;
    const fertiles = f.actores.filter(a => a.yo.fertil).length;
    assert.ok(carnivoros > 0, 'sin carnivoros en el mundo maduro');
    assert.ok(fertiles > 0, 'sin fertiles en el mundo maduro');
    process.env.CARTA_GPU_VERIFICAR_DERIVADOS = '1';
    try {
      const esperado = f.cpu();
      const actual = recibirFauna(gpu, lanzarFauna(gpu, 42030, f.actores, f.lectura), f.actores, f.lectura);
      assert.deepEqual(actual, esperado);
    } finally { delete process.env.CARTA_GPU_VERIFICAR_DERIVADOS; }
    console.log(JSON.stringify({ maduro: { actores: f.actores.length, carnivoros, fertiles } }));
  } finally { gpu.cerrar(); }
});

test('fallar() + abrir(): la sesion nueva re-sube R_DER desde cero y da 0 divergencias', () => {
  const gpu = new PercepcionGpu(2, 42, true);
  assert.ok(gpu.abrir(), gpu.ultimoError);
  try {
    const mundo = createWorld(42, paramsDeEncender({ regimen: 'abierto', hasta: 'duenos' }));
    for (let i = 0; i < 10; i++) stepWorld(mundo);
    const c = ctxMateriaDe(mundo);
    leyFauna.F2!(c);
    const f = capturaFaunaV32(c, gpu);
    assert.ok(f.actores.length >= 10, `actores=${f.actores.length}`);
    const esperado1 = f.cpu();
    const p1 = lanzarFauna(gpu, 42401, f.actores, f.lectura);
    assert.deepEqual(recibirFauna(gpu, p1, f.actores, f.lectura), esperado1);
    gpu.aceptar(p1, 0);
    // Reapertura: la nueva tabla R_DER es VRAM sin inicializar; la copia
    // residente de CamposDerivados no puede omitir ningun parche.
    gpu.fallar('fauna', new Error('fallo inyectado para reapertura'), f.actores.length);
    assert.ok(gpu.abrir(), gpu.ultimoError);
    f.lectura.tick += 1;
    const esperado2 = f.cpu();
    const p2 = lanzarFauna(gpu, 42402, f.actores, f.lectura);
    assert.deepEqual(recibirFauna(gpu, p2, f.actores, f.lectura), esperado2);
    gpu.aceptar(p2, 0);
    console.log(JSON.stringify({ reapertura: { actores: f.actores.length, divergencias: 0 } }));
  } finally { gpu.cerrar(); }
});

test('crecimiento de R_DER a la siguiente potencia de 2 entre ticks da 0 divergencias', () => {
  const gpu = new PercepcionGpu(2, 42, true);
  assert.ok(gpu.abrir(), gpu.ultimoError);
  try {
    const mundo = createWorld(42, paramsDeEncender({ regimen: 'abierto', hasta: 'duenos' }));
    for (let i = 0; i < 10; i++) stepWorld(mundo);
    const c = ctxMateriaDe(mundo);
    leyFauna.F2!(c);
    const f = capturaFaunaV32(c, gpu);
    assert.ok(f.actores.length >= 10, `actores=${f.actores.length}`);
    const esperado1 = f.cpu();
    const p1 = lanzarFauna(gpu, 42411, f.actores, f.lectura);
    assert.deepEqual(recibirFauna(gpu, p1, f.actores, f.lectura), esperado1);
    gpu.aceptar(p1, 0);
    const antes = gpu.tabla('fauna', 'R_DER', 1);
    const crecida = gpu.tabla('fauna', 'R_DER', antes.capacidad + 1);
    assert.equal(crecida.capacidad, antes.capacidad * 2);
    assert.notEqual(crecida.id, antes.id);
    f.lectura.tick += 1;
    const esperado2 = f.cpu();
    const p2 = lanzarFauna(gpu, 42412, f.actores, f.lectura);
    assert.deepEqual(recibirFauna(gpu, p2, f.actores, f.lectura), esperado2);
    gpu.aceptar(p2, 0);
    console.log(JSON.stringify({ crecimientoRDER: { de: antes.capacidad, a: crecida.capacidad, divergencias: 0 } }));
  } finally { gpu.cerrar(); }
});

test('validarIndicesParches rechaza en host destinos fuera de [0, capacidad)', () => {
  const datos = new Float64Array([10, 0, 4, 1, 0, 0, 0, 0]);
  const capacidades = new Map([[7, 16]]);
  assert.doesNotThrow(() => validarIndicesParches(datos, [{ tabla: 7, inicio: 0, n: 1 }], capacidades));
  datos[0] = 13; // 13 + (4-1)*1 = 16, fuera
  assert.throws(() => validarIndicesParches(datos, [{ tabla: 7, inicio: 0, n: 1 }], capacidades), /fuera de \[0, 16\)/);
  datos[0] = 15; datos[2] = 2; datos[3] = 256; // destino valido pero el paso se sale
  assert.throws(() => validarIndicesParches(datos, [{ tabla: 7, inicio: 0, n: 1 }], capacidades), /fuera de \[0, 16\)/);
  datos[3] = 0;
  assert.throws(() => validarIndicesParches(datos, [{ tabla: 7, inicio: 0, n: 1 }], capacidades), /invalido/);
});

test('CamposDerivados incremental equivale al clasico: bordes, movimiento, cadaveres y pasto/agua', () => {
  const mundo = createWorld(7, paramsDeEncender({ regimen: 'abierto', hasta: 'duenos' }));
  stepWorld(mundo); stepWorld(mundo);
  const { vista } = percepcionDe(mundo), terreno = vista.terreno, tileIn = tileLookup(mundo.tiles);
  vista.capturar(mundo.people, mundo.tick, Int32Array.from(mundo.people, (_, s) => s), tileIn, undefined);
  const pagina = terreno.paginasCapturadas[0]!;
  const vecina = terreno.paginaDe(terreno.paginaX[pagina]! + 1, terreno.paginaY[pagina]!);
  const paginas = new Set([pagina, ...(vecina >= 0 ? [vecina] : [])]);
  const celdas = new Set<number>();
  for (const p of paginas) for (let o = 0; o < 256; o++) celdas.add((p << 8) | o);
  const fuente = new Map<number, Float64Array>();
  for (const celda of celdas) fuente.set(celda, Float64Array.from({ length: 8 }, (_, k) => celda * 0.5 + k));
  const leer = (celda: number, out: Float64Array) => { out.set(fuente.get(celda)!); };
  const campos = new CamposDerivados(), tabla = { id: 1, marcas: new Map<number, number>() };
  const celdaA = (pagina << 8) | 17, celdaB = (pagina << 8) | 240;
  let dinamicos = { ocupacion: new Map([[celdaA, 3]]), carrona: new Map([[celdaB, 9]]), aguaPotable: new Map([[celdaA, 2]]), aguaAbierta: new Map() };
  campos.actualizarLote(celdas, paginas, terreno, tabla, new PaquetePercepcion(0, 0, 0, 1, 4), leer, dinamicos, leer);
  campos.verificar(celdas, leer, dinamicos);
  // Movimiento (ocupacion se mueve) y desaparicion del cadaver.
  dinamicos = { ocupacion: new Map([[celdaB, 4]]), carrona: new Map(), aguaPotable: new Map([[celdaA, 2]]), aguaAbierta: new Map() };
  campos.actualizarLote(celdas, paginas, terreno, tabla, new PaquetePercepcion(1, 0, 0, 1, 4), leer, dinamicos, leer);
  campos.verificar(celdas, leer, dinamicos);
  // Aparicion de cadaver y cambio de pasto/agua con subida de version de la pagina.
  fuente.get(celdaA)![6] = 123;
  Atomics.add(terreno.versionPagina, pagina, 1);
  // El agua cambia sin subir la version: entra por la via dinamica.
  dinamicos = { ocupacion: new Map([[celdaB, 4]]), carrona: new Map([[celdaA, 5]]), aguaPotable: new Map([[celdaB, 77]]), aguaAbierta: new Map([[celdaB, 1]]) };
  campos.actualizarLote(celdas, paginas, terreno, tabla, new PaquetePercepcion(2, 0, 0, 1, 4), leer, dinamicos, leer);
  campos.verificar(celdas, leer, dinamicos);
});
