/** Recuperación de la cinta: n=1 reconstruye el fotograma anterior, un apéndice incompleto se reintenta y un CRC malo se aísla sin perder los bloques vecinos. */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { closeSync, mkdirSync, mkdtempSync, openSync, readFileSync, readSync, rmSync, statSync, truncateSync, writeSync } from 'node:fs';
import { join } from 'node:path';
import test, { type TestContext } from 'node:test';
import { CatalogoCinta, rutaSegmento } from '../src/server/cinta/catalogo.js';
import { clientDelta, codificarBloque } from '../src/server/cinta/formato.js';
import { LectorCinta } from '../src/server/cinta/lector.js';
import type { ChunkReq, ChunkResp } from '../src/shared/cinta.js';
import type { WorldView } from '../src/shared/types.js';

function directorio(t: TestContext): string {
  const raiz = '/tmp/atlas-v23-o-cinta';
  mkdirSync(raiz, { recursive: true });
  const ruta = mkdtempSync(join(raiz, 'recuperacion-'));
  t.after(() => rmSync(ruta, { recursive: true, force: true }));
  return ruta;
}

function vista(tick: number): WorldView {
  return { tick, sequence: tick, version: 10, day: 1, phase: 'day', weather: 'clear', width: 1, height: 1,
    tiles: [{ x: 0, y: 0, terrain: 'soil', food: tick / 100, moisture: .5, vegetation: 0 }],
    people: [], places: [], events: [], memories: [] };
}

function lectorEn(t: TestContext, ruta: string) {
  const lector = new LectorCinta(ruta);
  t.after(() => lector.close());
  return (req: ChunkReq): ChunkResp => JSON.parse(lector.chunk(req));
}

test('n=1 reconstruye el fotograma exacto anterior incluso entre bloques y con cámara', t => {
  const ruta = directorio(t);
  const catalogo = new CatalogoCinta(ruta);
  const epoca = catalogo.abrir({ instanciaId: 'prueba', epoca: 0, tMundo: 4, motivo: 'reinicio' });
  catalogo.escribirBloque(epoca, codificarBloque(0, vista(4), [clientDelta(vista(4), vista(8))]), undefined);
  catalogo.escribirBloque(epoca, codificarBloque(0, vista(12), []), undefined);
  catalogo.db.close();

  const leer = lectorEn(t, ruta);
  for (const [t, esperado] of [[3, undefined], [5, 4], [8, 8], [11, 8], [12, 12], [13, 12]] as const) {
    for (const camara of [{}, { x: 0, y: 0, w: 1, h: 1 }]) {
      const r = leer({ t, n: 1, nivel: 0, ...camara });
      assert.deepEqual(r.deltas, []);
      assert.equal(r.baseFrame?.tick, esperado);
      if (esperado !== undefined) assert.deepEqual(r.baseFrame, { ...vista(esperado), ...('w' in camara ? { originX: 0, originY: 0 } : {}) });
    }
  }
});

test('el apéndice con origen de lectura recupera una cola incompleta y confirma el bloque al reintentar', t => {
  const ruta = directorio(t);
  const previo = codificarBloque(0, vista(0), []);
  const grande = (tick: number): WorldView => ({ ...vista(tick), paused: true,
    pauseReason: createHash('shake256', { outputLength: 640 * 1024 }).update(String(tick)).digest('base64') });
  const base = grande(4);
  const bloque = codificarBloque(0, base, [clientDelta(base, grande(8))]);
  const ventana = 1024 ** 2;
  assert.ok(bloque.length > ventana);

  let cortado = false;
  const catalogo = new CatalogoCinta(ruta, punto => {
    if (punto === 'mitad de bloque') cortado = true;
  });
  let epoca: number, path: string;
  try {
    epoca = catalogo.abrir({ instanciaId: 'prueba', epoca: 0, tMundo: 0, motivo: 'reinicio' });
    catalogo.escribirBloque(epoca, previo, undefined);
    const segmento = catalogo.segmentos()[0]!;
    path = rutaSegmento(ruta, segmento.nivel, segmento.id);
    cortado = false;
    assert.throws(() => catalogo.escribirBloqueLeido(epoca, (offset, bytes) =>
      bloque.subarray(offset, offset + bytes - Number(cortado)), bloque.length, segmento), /Lectura incompleta/);
    assert.equal(catalogo.segmentos()[0]?.bytes, previo.length);
    assert.equal(statSync(path).size, previo.length + Math.floor(bloque.length / 2));
  } finally { catalogo.db.close(); }

  const recuperado = new CatalogoCinta(ruta);
  try {
    assert.deepEqual(readFileSync(path), previo);
    recuperado.escribirBloqueLeido(epoca, (offset, bytes) => {
      assert.ok(bytes <= ventana);
      return bloque.subarray(offset, offset + bytes);
    }, bloque.length, recuperado.segmentos()[0]);
    assert.deepEqual(readFileSync(path), Buffer.concat([previo, bloque]));
    assert.equal(recuperado.segmentos()[0]?.t1, 8);
    assert.equal(recuperado.segmentos()[0]?.bytes, previo.length + bloque.length);
  } finally { recuperado.db.close(); }
});

test('verificar aísla un CRC malo en un segmento sellado y conserva sus bloques vecinos', t => {
  const ruta = directorio(t);
  let catalogo = new CatalogoCinta(ruta);
  const epoca = catalogo.abrir({ instanciaId: 'prueba', epoca: 0, tMundo: 0, motivo: 'reinicio' });
  const bloque = (t: number) => codificarBloque(0, vista(t), []);
  for (const tick of [0, 4, 8]) catalogo.escribirBloque(epoca, bloque(tick), catalogo.segmentos()[0]);
  const sellado = catalogo.segmentos()[0]!;
  catalogo.escribirBloque(epoca, bloque(12), undefined);
  catalogo.db.close();

  const lector = new LectorCinta(ruta);
  t.after(() => lector.close());
  assert.equal(lector.meta().niveles[0]?.fotogramas, 4, 'el lector cachea el índice vigente antes del aislamiento');
  const path = rutaSegmento(ruta, 0, sellado.id);
  const fd = openSync(path, 'r+');
  const offset = bloque(0).length + bloque(4).length - 1;
  try {
    const byte = Buffer.alloc(1);
    readSync(fd, byte, 0, 1, offset);
    byte[0] ^= 0x80;
    writeSync(fd, byte, 0, 1, offset);
  } finally { closeSync(fd); }

  new CatalogoCinta(ruta).db.close();
  catalogo = new CatalogoCinta(ruta, undefined, true);
  assert.deepEqual(catalogo.cuarentena().map(b => [b.segmento, b.t0, b.t1]), [[sellado.id, 4, 4]]);
  catalogo.db.close();
  assert.deepEqual(lector.meta().lagunas, [{ t0: 4, t1: 4 }]);
  assert.equal(lector.meta().niveles[0]?.fotogramas, 3);
  const leer = (req: ChunkReq): ChunkResp => JSON.parse(lector.chunk(req));
  assert.equal(leer({ t: 0, n: 120, nivel: 0 }).t1, 0);
  assert.equal(leer({ t: 4, n: 1, nivel: 0 }).baseFrame?.tick, 0);
  assert.equal(leer({ t: 8, n: 1, nivel: 0 }).baseFrame?.tick, 8);

  truncateSync(path, offset + 1);
  catalogo = new CatalogoCinta(ruta, undefined, true);
  assert.deepEqual(catalogo.cuarentena().map(b => b.t0), [4, 8]);
  catalogo.db.close();
  new CatalogoCinta(ruta).db.close();
  assert.equal(leer({ t: 8, n: 1, nivel: 0 }).baseFrame?.tick, 0);
  assert.equal(leer({ t: 12, n: 1, nivel: 0 }).baseFrame?.tick, 12);
});

test('una cinta restaurada sin L0 declara la laguna desde el último fotograma que sí conserva', t => {
  const ruta = directorio(t);
  const catalogo = new CatalogoCinta(ruta);
  t.after(() => catalogo.db.close());
  const a = { instanciaId: 'prueba', epoca: 0, tMundo: 0, motivo: 'reinicio' } as const;
  const epoca = catalogo.abrir(a);
  catalogo.escribirBloque(epoca, codificarBloque(1, vista(32), []), undefined);
  catalogo.abrir({ ...a, tMundo: 64, motivo: 'restauracion' });
  const lector = new LectorCinta(ruta);
  t.after(() => lector.close());
  assert.deepEqual(lector.meta().lagunas, [{ t0: 32, t1: 64 }]);
});
