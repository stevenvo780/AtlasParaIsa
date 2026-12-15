/**
 * V36 · Frente 2B — rendimiento del hilo Escritor de Cinta, sin cambiar un byte de lo que graba.
 *  · Los comparadores fusionados de `reducir.ts` responden lo mismo que `isDeepStrictEqual(previa, reducir(t))`.
 *  · El espejo de teselas conserva los órdenes del `Map`/`Set` por `"x,y"` al que sustituye (base, grabadas, parches).
 *  · El códec graba los mismos bytes con las líneas de tesela ya armadas que serializándolas él.
 *  · El escritor graba lo mismo que el de V35 para una corrida con retiradas, cuantización y cierres de L0.
 *  · `CARTA_GPU_DISPOSITIVO` elige la GPU y un valor inválido degrada a CPU.
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import { createHash } from 'node:crypto';
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { claveDeTexto, claveTesela, EspejoTeselas } from '../src/server/cinta/espejo-teselas.js';
import { EscritorCinta } from '../src/server/cinta/escritor.js';
import { codificarBloque, crearCodificadorBloque, decodificarBloque, lineaTesela } from '../src/server/cinta/formato.js';
import { cuantizadaIgual, cuantizarTeselaCinta, listaLlana, reducidaIgual, reducirTesela, teselaIgual } from '../src/server/cinta/reducir.js';
import type { CorteConBajas } from '../src/server/cinta/vista.js';
import type { Tile, WorldView } from '../src/shared/types.js';
import { indiceGpuConfigurado } from '../src/world/gpu-nativo/dispositivo.js';

function azar(semilla: number): () => number {
  return () => (semilla = (Math.imul(1664525, semilla) + 1013904223) >>> 0) / 2 ** 32;
}
const r = azar(36);
const elegir = <T,>(l: readonly T[]): T => l[Math.floor(r() * l.length)]!;
const VALORES = [0, -0, 0.5, 0.004, 0.005, 0.12, 0.123, 0.1234, 1, 1.004, 2.37, -0.001, -1, NaN, Infinity, -Infinity, undefined, null, '0.5'];

/** Teselas raras a propósito: campos ausentes, `undefined`, ±0, no finitos, calzadas que caen a 0, `mat` de formas varias. */
function teselaAzar(): Tile {
  const t: Record<string, unknown> = { x: Math.floor(r() * 8) - 4, y: Math.floor(r() * 8) - 4, terrain: elegir(['soil', 'meadow']) };
  for (const campo of ['vegetation', 'moisture', 'food', 'paved', 'traffic', 'growth', 'fertility', 'drinkingWater', 'cultivation', 'T', 'elevation', 'biome']) {
    if (r() < 0.6) t[campo] = campo === 'T' ? elegir([287.3, 287.5, 287.26, -0, NaN, 300]) : campo === 'biome' ? elegir(['forest', undefined]) : elegir(VALORES);
  }
  if (r() < 0.7) {
    t.mat = elegir([
      [[1, 0.5], [2, 0.123]], [[1, 0.5], [2, 0.12]], [[1, -0], [2, 0.12]], [], [[1, NaN]], [[1, 0.5, 9]], [[{ a: 1 }, 0.5]], null, undefined,
    ]);
  }
  return t as unknown as Tile;
}
/** Una variante cercana: a veces la cuantizada de la otra (lo habitual: lo que grabó el escritor), a veces un cambio. */
function vecina(t: Tile): Tile {
  const base = r() < 0.5 ? cuantizarTeselaCinta(t) : { ...t };
  const v = { ...base } as Record<string, unknown>;
  if (r() < 0.5) {
    const campo = elegir(Object.keys(v));
    if (r() < 0.3) delete v[campo]; else v[campo] = elegir(VALORES);
  }
  if (r() < 0.1) v.extra = 1;
  return v as unknown as Tile;
}

test('V36 · los comparadores fusionados equivalen a isDeepStrictEqual(previa, reducir(t))', () => {
  let iguales = 0;
  for (let i = 0; i < 20_000; i++) {
    const t = teselaAzar(), previa = r() < 0.05 ? undefined : vecina(t);
    let esperado: boolean;
    try { esperado = isDeepStrictEqual(previa, cuantizarTeselaCinta(t)); } catch { continue; } // `mat` no iterable: lanzan los dos
    assert.equal(cuantizadaIgual(previa, t), esperado, `cuantizada ${JSON.stringify([previa, t])}`);
    iguales += Number(esperado);
    assert.equal(teselaIgual(previa, t), isDeepStrictEqual(previa, t), `identidad ${JSON.stringify([previa, t])}`);
    const viva = cuantizarTeselaCinta(t);
    for (const nivel of [1, 2] as const) {
      const grabada = r() < 0.5 ? reducirTesela(nivel, vecina(viva)) : r() < 0.5 ? vecina(viva) : undefined;
      assert.equal(reducidaIgual(nivel, grabada, viva), isDeepStrictEqual(grabada, reducirTesela(nivel, viva)),
        `L${nivel} ${JSON.stringify([grabada, viva])}`);
    }
  }
  assert.ok(iguales > 1000, `la muestra debe tener casos iguales (${iguales})`);
});

test('V36 · casos borde de la cuantización: -0 que ya estaba, calzada en 0, prototipos y mat compartido', () => {
  const t = { x: 0, y: 0, terrain: 'soil', moisture: -0, vegetation: 0, food: 0, paved: 0.004 } as Tile;
  assert.equal(cuantizadaIgual({ x: 0, y: 0, terrain: 'soil', moisture: -0, vegetation: 0, food: 0 } as Tile, t), true);
  assert.equal(cuantizadaIgual({ x: 0, y: 0, terrain: 'soil', moisture: 0, vegetation: 0, food: 0 } as Tile, t), false);
  const nula = { x: 0, y: 0, terrain: 'soil', moisture: 0, vegetation: 0, food: 0, paved: 0 } as Tile;
  assert.equal(cuantizadaIgual(nula, nula), true, 'una calzada exactamente 0 se queda');
  const rara = Object.assign(Object.create({ heredado: 1 }), { x: 1, y: 1, terrain: 'soil' }) as Tile;
  assert.equal(cuantizadaIgual({ x: 1, y: 1, terrain: 'soil' } as Tile, rara), isDeepStrictEqual({ x: 1, y: 1, terrain: 'soil' }, cuantizarTeselaCinta(rara)));
  const mat: Tile['mat'] = [[1, 0.5]];
  assert.equal(cuantizadaIgual({ x: 0, y: 0, terrain: 'soil', mat } as Tile, { x: 0, y: 0, terrain: 'soil', mat } as Tile), true);
});

test('V36 · claves de tesela: únicas, sin cadena en el rango habitual y canónicas para las bajas', () => {
  const vistas = new Map<number | string, string>();
  for (const [x, y] of [[0, 0], [-1, 0], [0, -1], [16383, -16384], [-16384, 16383], [16384, 0], [0, 16384], [-16385, 5],
    [2 ** 25 - 1, -(2 ** 25)], [2 ** 25, 0], [1.5, 2], [-0, 0], [123456789, 3]]) {
    const clave = claveTesela(x!, y!), texto = `${x},${y}`;
    const previa = vistas.get(clave);
    assert.ok(previa === undefined || previa === texto, `${texto} choca con ${previa}`);
    vistas.set(clave, texto);
    assert.equal(claveDeTexto(texto), clave, texto);
  }
  assert.equal(typeof claveTesela(100, -200), 'number');
  assert.ok(Number.isInteger(claveTesela(-16384, -16384)) && (claveTesela(16383, 16383) as number) < 2 ** 30, 'cabe en un entero pequeño');
  assert.equal(claveDeTexto('01,2'), '01,2', 'una baja no canónica no nombra la tesela 1,2');
  assert.equal(claveDeTexto('sin-coma'), 'sin-coma');
});

/** El escritor de V35: un `Map` de L0, dos de lo grabado y tres `Set` de sucias, todos por `"x,y"`. */
class EspejoReferencia {
  teselas = new Map<string, Tile>();
  grabadas = [new Map<string, Tile>(), new Map<string, Tile>()];
  sucias = [new Set<string>(), new Set<string>(), new Set<string>()];
  ingresar(t: Tile) {
    const q = cuantizarTeselaCinta(t), k = `${q.x},${q.y}`;
    if (isDeepStrictEqual(this.teselas.get(k), q)) return;
    this.teselas.set(k, q);
    for (const s of this.sucias) s.add(k);
  }
  retirar(k: string) {
    const final = this.teselas.get(k);
    let niveles = Number(this.teselas.delete(k));
    this.grabadas.forEach((m, i) => { if (m.delete(k)) niveles |= 2 << i; });
    for (const s of this.sucias) s.delete(k);
    return { final, niveles: final ? niveles : 0 };
  }
  parche(nivel: 0 | 1 | 2) {
    const out: Tile[] = [];
    for (const k of this.sucias[nivel]!) {
      const t = reducirTesela(nivel, this.teselas.get(k)!)!;
      if (nivel) { const g = this.grabadas[nivel - 1]!; if (isDeepStrictEqual(g.get(k), t)) continue; g.set(k, t); }
      out.push(t);
    }
    this.sucias[nivel]!.clear();
    return out;
  }
  valores(nivel: 0 | 1 | 2) { return [...(nivel ? this.grabadas[nivel - 1]! : this.teselas).values()]; }
}

test('V36 · el espejo conserva los órdenes de base, grabadas y parches del Map/Set por "x,y"', () => {
  const espejo = new EspejoTeselas();
  let ref = new EspejoReferencia();
  const coord = () => ({ x: Math.floor(r() * 24) - 12, y: Math.floor(r() * 24) - 12 });
  for (let paso = 0; paso < 6000; paso++) {
    const op = r();
    if (op < 0.6) {
      const t = { ...coord(), terrain: elegir(['soil', 'meadow']), vegetation: Math.round(r() * 50) / 50, T: 280 + Math.round(r() * 6) / 4,
        ...(r() < 0.3 ? { biome: 'forest' } : {}), moisture: elegir([0.5, 0.123]),
        // `mat` reconstruido por cuantizar (fracciones de u8), conservado tal cual (0,2 = 51/255) o ausente.
        ...(r() < 0.7 ? { mat: [[3, elegir([51, 102, Math.floor(r() * 256)]) / 255], ...(r() < 0.5 ? [[7, 1]] : [])] } : {}) } as Tile;
      espejo.ingresar(claveTesela(t.x, t.y), t, cuantizadaIgual, cuantizarTeselaCinta);
      ref.ingresar(t);
    } else if (op < 0.7) {
      const { x, y } = coord(), k = `${x},${y}`;
      assert.deepEqual(espejo.retirar(claveDeTexto(k)), ref.retirar(k));
    } else if (op < 0.95) {
      const nivel = elegir([0, 0, 1, 2] as const);
      const parche = nivel === 0 ? espejo.parcheL0().teselas
        : espejo.parche(nivel, (g, v, propias) => reducidaIgual(nivel, g, v, propias), v => reducirTesela(nivel, v)!);
      assert.deepEqual(parche, ref.parche(nivel), `parche L${nivel} en el paso ${paso}`);
    } else {
      assert.deepEqual(espejo.baseL0().teselas, ref.valores(0));
      assert.deepEqual(espejo.baseL0().lineas, ref.valores(0).map(lineaTesela));
      for (const nivel of [1, 2] as const) assert.deepEqual(espejo.valores(nivel), ref.valores(nivel), `base L${nivel}`);
    }
    if (paso % 1500 === 1499) { espejo.limpiar(); ref = new EspejoReferencia(); }
  }
});

test('V36 · el códec graba los mismos bytes con las líneas de tesela ya armadas', () => {
  const tiles = Array.from({ length: 300 }, (_, i) => ({ x: i % 20 * 7 - 60, y: Math.floor(i / 20) * 9, terrain: 'soil', vegetation: i / 300 }) as Tile);
  const base = { version: 10, sequence: 0, tick: 0, day: 1, phase: 'day', weather: 'clear', width: 200, height: 200, tiles,
    people: [], places: [], events: [], memories: [] } as unknown as WorldView;
  const parche = tiles.filter((_, i) => i % 3 === 0).map(t => ({ ...t, food: 0.5 }));
  const delta = { tick: 4, sequence: 4, day: 1, phase: 'day', weather: 'clear', tilesPatch: parche } as never;
  const conLineas: Buffer[] = [];
  const cod = crearCodificadorBloque(0, base, d => conLineas.push(d), tiles.map(lineaTesela));
  cod.agregar(delta, parche.map(lineaTesela));
  const { indice } = cod.cerrar();
  const armado = Buffer.concat([indice, ...conLineas]);
  assert.ok(armado.equals(codificarBloque(0, base, [delta])));
  assert.equal(decodificarBloque(armado).deltas[0]!.tilesPatch!.length, parche.length);
  // Unas líneas que no corresponden en número se ignoran (se serializa como siempre).
  const otras: Buffer[] = [];
  const cod2 = crearCodificadorBloque(0, base, d => otras.push(d), ['x']);
  cod2.agregar(delta);
  assert.ok(Buffer.concat([cod2.cerrar().indice, ...otras]).equals(armado));
});

function huellaCinta(dir: string): string {
  const h = createHash('sha256');
  for (const n of readdirSync(dir).filter(n => /^n\d$/.test(n)).sort()) {
    for (const s of readdirSync(join(dir, n)).filter(s => s.endsWith('.cnt')).sort()) h.update(`${n}/${s}\n`).update(readFileSync(join(dir, n, s)));
  }
  return h.digest('hex');
}

/**
 * Huellas de lo que el escritor de V35 (`d1a77e17`) graba para `corrida()` con y sin cuantizar: la misma entrada debe dar
 * los mismos bytes. Dependen del zstd de Node; si una actualización de Node cambia su salida, se recalculan con el escritor
 * de V35 (no con el de esta rama).
 */
const HUELLA_V35 = { cuantizada: 'fddcba0cd1cf06e20c9dd67b13a2139e295e15d94f196ab606478830e5ef6243',
  exacta: '7fee7b9551eae2f67902fadfd83d751237249e5ffcf605ccac3a54a9746c5c4a' };

function corrida(dir: string, cuantizar: boolean): string {
  const g = azar(99);
  const escritor = new EscritorCinta({ directorio: dir, fotogramasBloqueL0: 16, cuantizarTeselas: cuantizar });
  escritor.abrir({ instanciaId: 'v36', epoca: 0, tMundo: 0, motivo: 'reinicio' });
  const pagina = (px: number, py: number) => Array.from({ length: 256 }, (_, i) => ({ x: px * 16 + i % 16, y: py * 16 + Math.floor(i / 16),
    terrain: 'meadow', vegetation: Math.round(g() * 1000) / 1000, moisture: Math.round(g() * 1000) / 1000, food: 0.25,
    T: Math.fround(280 + g() * 10), mat: [[3, Math.round(g() * 255) / 255]] }) as Tile);
  const paginas = [[0, 0], [1, 0], [-1, 2], [3, -1]] as const;
  for (let i = 0; i <= 120; i++) {
    const t = i * 4;
    const tiles = i === 0 ? paginas.flatMap(([x, y]) => pagina(x, y)) : pagina(paginas[i % paginas.length]![0], paginas[i % paginas.length]![1]);
    const retiradas = i % 40 === 20 ? Array.from({ length: 256 }, (_, k) => `${-16 + k % 16},${32 + Math.floor(k / 16)}`) : [];
    const vista = { version: 10, sequence: t, tick: t, day: 1, phase: 'day', weather: 'clear', width: 80, height: 80, tiles: i === 0 ? tiles : [],
      people: [{ id: 'p1', name: 'Ana', role: 'neighbor', x: i % 30, y: 3, color: '#fff', action: 'rest', reason: 'r', energy: 1, hunger: i / 200,
        fatigue: 0, need: 'food', recentMemory: null }], places: [], events: [], memories: [] } as unknown as WorldView;
    const corte: CorteConBajas = { seq: i + 1, epoca: 0, t, hz: 20, vista, tilesCambiadas: i === 0 ? 'todas' : tiles, tilesRetiradas: retiradas,
      hitos: [], catalogo: [], serie: { poblacion: 1, nacimientos: 0, muertes: 0, fauna: 0, estructuras: 0, sustancias: 0, hz: 20 } };
    escritor.registrar(corte);
    if (i % 5 === 4) escritor.confirmarPorInactividad(performance.now() + 1000);
  }
  escritor.close();
  return huellaCinta(dir);
}

test('V36 · el escritor graba byte a byte lo mismo que el de V35, con y sin cuantizar', t => {
  const raiz = mkdtempSync(join(tmpdir(), 'v36-cinta-'));
  t.after(() => rmSync(raiz, { recursive: true, force: true }));
  assert.equal(corrida(join(raiz, 'a'), true), HUELLA_V35.cuantizada);
  assert.equal(corrida(join(raiz, 'b'), false), HUELLA_V35.exacta);
});

test('V36 · CARTA_GPU_DISPOSITIVO elige la GPU; un valor inválido degrada a CPU', () => {
  assert.deepEqual(indiceGpuConfigurado({}), { ok: true, indice: 0 });
  assert.deepEqual(indiceGpuConfigurado({ CARTA_GPU_DISPOSITIVO: '' }), { ok: true, indice: 0 });
  assert.deepEqual(indiceGpuConfigurado({ CARTA_GPU_DISPOSITIVO: ' 1 ' }), { ok: true, indice: 1 });
  for (const malo of ['-1', '1.5', 'uno', '64', '0x1', '1e1']) {
    const r = indiceGpuConfigurado({ CARTA_GPU_DISPOSITIVO: malo });
    assert.equal(r.ok, false, malo);
    if (!r.ok) assert.equal(r.error.nombre, 'DISPOSITIVO_INVALIDO');
  }
});

// ── Revisión cruzada de 5a988639 ────────────────────────────────────────────────────────────────────────────────────

test('V36 · revisión: un mat compartido que el llamador muta después no deja una línea de L0 obsoleta', () => {
  const espejo = new EspejoTeselas();
  // `moisture` obliga a copiar la tesela, pero `mat` ya está en centésimas: la copia superficial compartiría la lista.
  const mat: [number, number][] = [[3, 0.5], [4, 0.25]];
  const recibida = { x: 1, y: 2, terrain: 'soil', moisture: 0.123, vegetation: 0, food: 0, mat } as Tile;
  espejo.ingresar(claveTesela(1, 2), recibida, cuantizadaIgual, cuantizarTeselaCinta);
  const { teselas: [grabada], lineas: [linea] } = espejo.parcheL0();
  assert.notEqual(grabada!.mat, mat, 'la tesela del escritor no comparte la lista con la recibida');
  assert.equal(linea, lineaTesela(grabada!));
  mat[0]![1] = 0.75;
  mat.push([9, 0.5]);
  const base = espejo.baseL0();
  assert.deepEqual(base.lineas, base.teselas.map(lineaTesela), 'la línea conservada es la de la tesela grabada');
  assert.deepEqual(base.teselas[0]!.mat, [[3, 0.5], [4, 0.25]], 'lo grabado es lo recibido en su tick');

  // Un campo no primitivo que no es `mat` (o un `mat` de otra forma): la tesela no es propia y su línea se arma cada vez.
  const extra = { nota: 'a' };
  const rara = { x: 2, y: 2, terrain: 'soil', moisture: 0.123, vegetation: 0, food: 0, extra } as unknown as Tile;
  espejo.ingresar(claveTesela(2, 2), rara, cuantizadaIgual, cuantizarTeselaCinta);
  espejo.parcheL0();
  extra.nota = 'b';
  const otra = espejo.baseL0();
  assert.deepEqual(otra.lineas, otra.teselas.map(lineaTesela));
  assert.match(otra.lineas[1]!, /"nota":"b"/);
});

test('V36 · revisión: mat con toJSON, propiedades extra, huecos, símbolos o prototipo distinto decide isDeepStrictEqual', () => {
  class Lista<T> extends Array<T> {}
  const con = <T extends object>(o: T, k: string | symbol, v: unknown, enumerable = true) =>
    Object.defineProperty(o, k, { value: v, enumerable, configurable: true, writable: true });
  const par = (): [number, number] => [3, 0.5];
  const variantes: (() => unknown)[] = [
    () => [par(), [4, 0.25]],
    () => con([par(), [4, 0.25]], 'toJSON', () => 'x'),
    () => con([par(), [4, 0.25]], 'extra', 1),
    () => con([par(), [4, 0.25]], 'oculta', 1, false),
    () => con([par(), [4, 0.25]], Symbol('s'), 1),
    () => [con(par(), 'toJSON', () => 1), [4, 0.25]],
    () => [con(par(), 'extra', 2), [4, 0.25]],
    () => [con(par(), Symbol('s'), 2), [4, 0.25]],
    // eslint-disable-next-line no-sparse-arrays
    () => [, [4, 0.25]],
    () => { const p = [3, 0.5]; delete p[1]; return [p, [4, 0.25]]; },
    () => Lista.from([par(), [4, 0.25]]),
    () => [Lista.from(par()), [4, 0.25]],
    () => [[3, 0.123], [4, 0.25]],
  ];
  let casos = 0;
  for (const a of variantes) for (const b of variantes) {
    const tesela = (mat: unknown, moisture = 0.5) => ({ x: 0, y: 0, terrain: 'soil', moisture, vegetation: 0, food: 0, mat }) as unknown as Tile;
    const previa = tesela(a()), t = tesela(b());
    let esperado: boolean;
    try { esperado = isDeepStrictEqual(previa, cuantizarTeselaCinta(t)); } catch { continue; }
    const etiqueta = `${variantes.indexOf(a)} × ${variantes.indexOf(b)}`;
    assert.equal(cuantizadaIgual(previa, t), esperado, `cuantizada ${etiqueta}`);
    assert.equal(teselaIgual(previa, t), isDeepStrictEqual(previa, t), `identidad ${etiqueta}`);
    assert.equal(reducidaIgual(1, previa, t), isDeepStrictEqual(previa, reducirTesela(1, t)), `L1 ${etiqueta}`);
    casos++;
  }
  assert.ok(casos > 100);
});

test('V36 · revisión: retirar suelta de inmediato las teselas y la línea de la entrada', () => {
  const espejo = new EspejoTeselas();
  for (let i = 0; i < 1024; i++) {
    const t = { x: i % 64, y: Math.floor(i / 64), terrain: 'soil', moisture: 0.123, vegetation: 0.5, food: 0.25, mat: [[3, 0.5]] } as Tile;
    espejo.ingresar(claveTesela(t.x, t.y), t, cuantizadaIgual, cuantizarTeselaCinta);
  }
  espejo.parcheL0();
  espejo.baseL0(); // arma y conserva las líneas
  for (const nivel of [1, 2] as const) espejo.parche(nivel, (g, v) => reducidaIgual(nivel, g, v), v => reducirTesela(nivel, v)!);
  for (let i = 0; i < 512; i++) {
    const { final, niveles } = espejo.retirar(claveTesela(i % 64, Math.floor(i / 64)));
    assert.ok(final);
    assert.equal(niveles, 7);
  }
  type Marca = { viva: boolean; t0?: Tile; t1?: Tile; t2?: Tile; l0?: string };
  const orden = (espejo as unknown as { orden: [Marca[], Marca[]] }).orden;
  for (const lista of orden) {
    const muertas = lista.filter(e => !e.viva);
    assert.equal(muertas.length, 512, 'las marcas siguen hasta compactar');
    for (const e of muertas) assert.deepEqual([e.t0, e.t1, e.t2, e.l0], [undefined, undefined, undefined, undefined]);
  }
  assert.equal(espejo.valores(1).length, 512);
  assert.equal(orden[0].length, 1024, 'justo la mitad todavía no compacta');
  espejo.retirar(claveTesela(0, 8));
  assert.equal(espejo.valores(1).length, 511);
  assert.equal(espejo.valores(2).length, 511);
  assert.deepEqual([orden[0].length, orden[1].length], [511, 511], 'pasada la mitad, la base compacta las marcas');
});

// ── Re-revisión (b12a19cf) ──────────────────────────────────────────────────────────────────────────────────────────

test('V36 · re-revisión: un hueco más una clave extra no pasan por lista llana', () => {
  // eslint-disable-next-line no-sparse-arrays
  const rara = Object.assign([3, , 0.5], { toJSON: () => 'x' });
  assert.equal(Reflect.ownKeys(rara).length, rara.length + 1, 'la cuenta de ownKeys sola no lo distingue');
  assert.equal(listaLlana(rara), false);
  assert.equal(listaLlana([3, 0.5]), true);
  const previa = { x: 0, y: 0, terrain: 'soil', mat: [[3, undefined, 0.5]] } as unknown as Tile;
  for (const t of [{ ...previa, mat: [rara] }, { ...previa, mat: rara }] as unknown as Tile[]) {
    assert.equal(teselaIgual(previa, t), isDeepStrictEqual(previa, t));
    assert.equal(reducidaIgual(1, previa, t), isDeepStrictEqual(previa, reducirTesela(1, t)));
  }
});

test('V36 · re-revisión: map, some, constructor o iterador propios en mat deciden isDeepStrictEqual', () => {
  const base = () => [[3, 0.123], [4, 0.25]] as [number, number][];
  const con = (o: object, k: PropertyKey, v: unknown) => Object.defineProperty(o, k, { value: v, enumerable: false, writable: true, configurable: true });
  const variantes: (() => unknown)[] = [
    () => con(base(), 'map', () => [[3, 0.12], [4, 0.25]]),
    () => con(base(), 'map', () => [[9, 9]]),
    () => con(base(), 'some', () => false),
    () => con(base(), 'constructor', { [Symbol.species]: function () { return [[3, 0.12], [4, 0.25]]; } }),
    () => [con([3, 0.123], Symbol.iterator, function* () { yield 3; yield 0.12; }), [4, 0.25]],
    () => [con([3, 0.123], Symbol.iterator, function* () { yield 9; yield 9; }), [4, 0.25]],
  ];
  for (const [i, variante] of variantes.entries()) {
    for (const grabado of [[[3, 0.12], [4, 0.25]], [[9, 9]], [[3, 0.123], [4, 0.25]]]) {
      const previa = { x: 0, y: 0, terrain: 'soil', mat: grabado } as unknown as Tile;
      const t = { x: 0, y: 0, terrain: 'soil', mat: variante() } as unknown as Tile;
      let esperado: boolean;
      try { esperado = isDeepStrictEqual(previa, cuantizarTeselaCinta(t)); } catch { continue; }
      assert.equal(cuantizadaIgual(previa, t), esperado, `variante ${i} contra ${JSON.stringify(grabado)}`);
      assert.equal(cuantizadaIgual(previa, t, true), esperado, `variante ${i} (grabada propia) contra ${JSON.stringify(grabado)}`);
    }
  }
});

test('V36 · re-revisión: un map propio que devuelve una lista compartida no deja la tesela como propia', () => {
  const compartida: [number, number][] = [[3, 0.12]];
  const mat = Object.defineProperty([[3, 0.123]], 'map', { value: () => compartida, enumerable: false });
  const especie = Object.defineProperty([[3, 0.123]], 'constructor',
    { value: { [Symbol.species]: function () { return compartida; } }, enumerable: false });
  for (const [i, lista] of [mat, especie].entries()) {
    const espejo = new EspejoTeselas();
    const t = { x: i, y: 0, terrain: 'soil', moisture: 0.5, vegetation: 0, food: 0, mat: lista } as unknown as Tile;
    espejo.ingresar(claveTesela(i, 0), t, cuantizadaIgual, cuantizarTeselaCinta);
    espejo.parcheL0();
    compartida[0]![1] = 0.75;
    const base = espejo.baseL0();
    assert.deepEqual(base.lineas, base.teselas.map(lineaTesela), `caso ${i}: la línea es la de la tesela grabada`);
    compartida[0]![1] = 0.12;
  }
});
