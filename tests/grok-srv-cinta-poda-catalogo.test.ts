/**
 * Poda, cuerpo temporal, catálogo, marcadores y fuente de la cinta.
 *
 * Recorre topes (holgado, cero, negativo y disco), el orden de cesión (huérfanos
 * y luego L0…L4), los segmentos fijados, la laguna y la idempotencia de `podar`.
 * El cuerpo temporal se lee en RAM y volcado a disco, con cierre, reapertura y
 * lecturas fuera de rango. El catálogo cubre linaje, bifurcación, páginas dormidas,
 * cuarentena y reapertura tras un corte. Los marcadores se validan, expiran y
 * persisten por la cola. La fuente arma fotogramas y el archivo de dormidas.
 * Toda base y todo temporal nace en `mkdtemp` y se borra en `finally`.
 */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import {
  closeSync, existsSync, mkdirSync, mkdtempSync, openSync, readSync, readdirSync, readlinkSync, rmSync, statSync,
  writeFileSync, writeSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { CuerpoBloqueCinta } from '../src/server/cinta/bloque-temporal.js';
import {
  CatalogoCinta, INDICE_CINTA, NIVELES, cuerpoDormida, filaVisible, linaje, rutaSegmento, sincronizarDirectorio,
  teselasDormida, type PuntoEscritura, type SegmentoCinta,
} from '../src/server/cinta/catalogo.js';
import { clientDelta, codificarBloque } from '../src/server/cinta/formato.js';
import { abrirArchivoDormidas, fuenteFotograma, serieDeCinta } from '../src/server/cinta/fuente.js';
import {
  abrirMarcadores, ColaMarcadores, fijadosEn, leerMarcador, segmentoFijado,
} from '../src/server/cinta/marcadores.js';
import { RESERVA_DISCO, podar } from '../src/server/cinta/poda.js';
import { demografiaDeCinta, projectMirrorTile } from '../src/server/sim-worker.js';
import { Store } from '../src/server/store.js';
import { CINTA, type Nivel } from '../src/shared/cinta.js';
import type { ChronicleEvent, RuntimeStats, Tile, WorldView } from '../src/shared/types.js';
import type { CtxF0 } from '../src/world/motor/acceso.js';
import type { LoteFotoDuenos } from '../src/world/motor/fotograma-dueno.js';
import type { SucesoFotograma } from '../src/world/motor/fotograma.js';
import { createWorld } from '../src/world/mundo/crear.js';
import { TICKS_PER_DAY } from '../src/world/mundo/tipos.js';
import { generateChunk, type Chunk } from '../src/world/terrain.js';

const HOLGURA_WAL = 32 * 1024;
const DIA_MS = 86_400_000;
const FIJACION_MS = 14 * DIA_MS;
const FIJACION_TICKS = 14 * TICKS_PER_DAY;
/** Relleno pseudoaleatorio repetible. Cada bloque es SHA-256 del anterior: incompresible para zstd. */
function bytesSemilla(n: number, semilla: string): Buffer {
  const salida = Buffer.alloc(n);
  let bloque = createHash('sha256').update(semilla).digest();
  for (let escrito = 0; escrito < n;) {
    const trozo = Math.min(bloque.length, n - escrito);
    bloque.copy(salida, escrito, 0, trozo);
    escrito += trozo;
    bloque = createHash('sha256').update(bloque).digest();
  }
  return salida;
}

const RUIDO = bytesSemilla(40 * 1024, 'grok-srv-cinta-ruido').toString('base64');
const GORDO = bytesSemilla(160 * 1024, 'grok-srv-cinta-gordo').toString('base64');
const PERFIL = 'b2de73dd-8efd-434d-b876-d8ec6084ae46';
const OTRO = 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee';
const LIBRE_HOLGADO = (): number => 1e15;

const RUNTIME: RuntimeStats = {
  stepMs: 0, p95StepMs: 0, projectionMs: 0, snapshotBytes: 0, activeTiles: 0, processRssMiB: 0,
  tickHz: 0, fraccionSerial: 0,
  fases: {
    maintainRegions: 0, ecologia: 0, kernel: 0, fauna: 0, personas: 0, encuentros: 0, demografia: 0,
    comunidades: 0, reproduccion: 0, checkpoint: 0, muestreo: 0, save: 0, broadcast: 0,
  },
};

const TESELA: Tile = { x: 0, y: 0, terrain: 'soil', moisture: 0, vegetation: 0, food: 0.2 };

function conDir(cuerpo: (dir: string) => void): void {
  const dir = mkdtempSync(join(tmpdir(), 'grok-srv-'));
  try { cuerpo(dir); }
  finally { rmSync(dir, { recursive: true, force: true }); }
}

async function conDirAsync(cuerpo: (dir: string) => Promise<void>): Promise<void> {
  const dir = mkdtempSync(join(tmpdir(), 'grok-srv-'));
  try { await cuerpo(dir); }
  finally { rmSync(dir, { recursive: true, force: true }); }
}

function marco(tick: number, pauseReason?: string): WorldView {
  return {
    version: 10, sequence: tick, tick, day: 1, phase: 'day', weather: 'clear',
    width: 1, height: 1, tiles: [], people: [], places: [], events: [], memories: [],
    ...(pauseReason === undefined ? {} : { pauseReason }),
  };
}

function bloque(nivel: Nivel, tick: number, pauseReason?: string): Buffer {
  return codificarBloque(nivel, marco(tick, pauseReason), []);
}

function firma(c: CatalogoCinta): string {
  return c.segmentos().map(s => `${s.nivel}:${s.t0}`).join(' ');
}

function abrir(c: CatalogoCinta, tMundo = 0, motivo: 'reinicio' | 'restauracion' = 'reinicio'): number {
  return c.abrir({ instanciaId: 'grok', epoca: 0, tMundo, motivo });
}

function poblar(c: CatalogoCinta, epoca: number, gordo: boolean): void {
  for (const nivel of NIVELES) {
    const base = nivel * 10;
    c.escribirBloque(epoca, bloque(nivel, base, gordo ? RUIDO : undefined), undefined);
    c.escribirBloque(epoca, bloque(nivel, base + 4), undefined);
  }
}

function filas(db: DatabaseSync, sql: string): Record<string, unknown>[] {
  return db.prepare(sql).all().map(fila => ({ ...fila }));
}

function cuenta(db: DatabaseSync, sql: string): number {
  return Number(db.prepare(sql).get()?.n ?? -1);
}

function topeSoltando(c: CatalogoCinta, bytes: number): number {
  c.db.exec('PRAGMA wal_checkpoint(TRUNCATE)');
  const total = c.segmentos().reduce((suma, s) => suma + s.bytes, 0);
  return total - bytes + c.bytesIndice() + HOLGURA_WAL;
}

function temporalesAbiertos(dir: string): number {
  let n = 0;
  for (const fd of readdirSync('/proc/self/fd')) {
    try {
      if (readlinkSync(join('/proc/self/fd', fd)).startsWith(join(dir, '.cnt2-'))) n += 1;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    }
  }
  return n;
}

function voltear(ruta: string, offset: number): void {
  const fd = openSync(ruta, 'r+');
  try {
    const byte = Buffer.alloc(1);
    readSync(fd, byte, 0, 1, offset);
    byte[0] ^= 0x80;
    writeSync(fd, byte, 0, 1, offset);
  } finally { closeSync(fd); }
}

function anotar(ruta: string, cola: string): void {
  const fd = openSync(ruta, 'a');
  try { writeSync(fd, Buffer.from(cola)); }
  finally { closeSync(fd); }
}

function segmentoDe(c: CatalogoCinta, nivel: Nivel, t0: number): SegmentoCinta {
  const s = c.segmentos().find(fila => fila.nivel === nivel && fila.t0 === t0);
  if (!s) throw new Error(`falta el segmento ${nivel}:${t0}`);
  return s;
}

const COMPLETO = '0:0 0:4 1:10 1:14 2:20 2:24 3:30 3:34 4:40 4:44';
const ULTIMOS = '0:4 1:14 2:24 3:34 4:44';

test('RESERVA_DISCO es 4 GiB; un tope holgado no poda y libre ve el directorio', () => {
  assert.equal(RESERVA_DISCO, 4 * 1024 ** 3);
  conDir(dir => {
    const c = new CatalogoCinta(dir);
    try {
      const epoca = abrir(c);
      poblar(c, epoca, false);
      c.db.exec('PRAGMA wal_checkpoint(TRUNCATE)');
      const total = c.segmentos().reduce((suma, s) => suma + s.bytes, 0);
      const indice = c.bytesIndice();
      let visto = '';
      const tope = total + indice + 1_000_000;
      const holgado = { reservaDisco: 0, libre: (ruta: string) => { visto = ruta; return 1e15; } };
      podar(c, tope, undefined, 0, holgado);
      assert.equal(visto, dir);
      assert.equal(firma(c), COMPLETO);
      podar(c, tope, undefined, 0, { reservaDisco: 0, libre: LIBRE_HOLGADO });
      assert.equal(firma(c), COMPLETO);
      assert.equal(filas(c.db, 'SELECT * FROM lagunas_poda').length, 0);
      let manual = 0;
      for (const sufijo of ['', '-wal', '-shm']) {
        const ruta = join(dir, INDICE_CINTA + sufijo);
        if (existsSync(ruta)) manual += statSync(ruta).size;
      }
      assert.equal(c.bytesIndice(), manual);
      assert.ok(manual > 0);
    } finally { c.db.close(); }
  });
});

test('podar suelta primero el L0 viejo y un byte de margen o de entrada basta para eso', () => {
  conDir(dir => {
    const c = new CatalogoCinta(dir);
    try {
      const epoca = abrir(c);
      poblar(c, epoca, true);
      const fat = segmentoDe(c, 0, 0);
      assert.ok(fat.bytes > HOLGURA_WAL);
      const tope = topeSoltando(c, fat.bytes);
      podar(c, tope, undefined, 0, { reservaDisco: 0, libre: LIBRE_HOLGADO });
      assert.equal(firma(c), '0:4 1:10 1:14 2:20 2:24 3:30 3:34 4:40 4:44');
      assert.equal(filas(c.db, 'SELECT * FROM lagunas_poda').length, 0);
      const quieta = firma(c);
      podar(c, tope, undefined, 0, { reservaDisco: 0, libre: LIBRE_HOLGADO });
      assert.equal(firma(c), quieta);
    } finally { c.db.close(); }
  });

  for (const extra of [{ margen: 1, entrada: 0 }, { margen: 0, entrada: 1 }] as const) {
    conDir(dir => {
      const c = new CatalogoCinta(dir);
      try {
        const epoca = abrir(c);
        poblar(c, epoca, true);
        c.db.exec('PRAGMA wal_checkpoint(TRUNCATE)');
        const total = c.segmentos().reduce((suma, s) => suma + s.bytes, 0);
        const tope = total + c.bytesIndice();
        podar(c, tope, undefined, 0, { reservaDisco: 0, libre: LIBRE_HOLGADO });
        assert.equal(firma(c), COMPLETO);
        podar(c, tope, undefined, extra.entrada, { margen: extra.margen, reservaDisco: 0, libre: LIBRE_HOLGADO });
        assert.equal(firma(c), '0:4 1:10 1:14 2:20 2:24 3:30 3:34 4:40 4:44');
      } finally { c.db.close(); }
    });
  }
});

test('podar suelta el huérfano de L4 antes que el L0 que sigue visible', () => {
  conDir(dir => {
    const c = new CatalogoCinta(dir);
    try {
      const epoca = abrir(c);
      c.escribirBloque(epoca, bloque(0, 0), undefined);
      c.escribirBloque(epoca, bloque(0, 4), undefined);
      c.escribirBloque(epoca, bloque(4, 50_000, RUIDO), undefined);
      c.escribirBloque(epoca, bloque(4, 80_000), undefined);
      assert.equal(c.abrir({ instanciaId: 'grok', epoca: 0, tMundo: 100, motivo: 'restauracion' }), 1);
      const huerfano = segmentoDe(c, 4, 50_000);
      assert.equal(huerfano.visibleHasta !== null && huerfano.t0 > huerfano.visibleHasta, true);
      assert.equal(segmentoDe(c, 0, 0).visibleHasta !== null && segmentoDe(c, 0, 0).t0 > 100, false);
      assert.deepEqual(filas(c.db, 'SELECT epoca, desde, hasta, motivo FROM bifurcaciones'), [
        { epoca: 0, desde: 100, hasta: 80_000, motivo: 'restauracion' },
      ]);
      const tope = topeSoltando(c, huerfano.bytes);
      podar(c, tope, undefined, 0, { reservaDisco: 0, libre: LIBRE_HOLGADO });
      assert.equal(firma(c), '0:0 0:4 4:80000');
      assert.equal(filas(c.db, 'SELECT * FROM lagunas_poda').length, 0);
      assert.equal(cuenta(c.db, "SELECT count(*) AS n FROM hitos WHERE tipo='bifurcacion'"), 1);
    } finally { c.db.close(); }
  });
});

test('un marcador fija el L0 solapado, la poda del medio deja laguna y repetirla no cambia nada', () => {
  conDir(dir => {
    const c = new CatalogoCinta(dir);
    try {
      const epoca = abrir(c);
      c.escribirBloque(epoca, bloque(0, 0), undefined);
      c.escribirBloque(epoca, bloque(0, 40_000, RUIDO), undefined);
      c.escribirBloque(epoca, bloque(0, 80_000), undefined);
      c.db.prepare('INSERT INTO marcadores VALUES (?,?,NULL,?,?,?,?)').run(PERFIL, Date.now(), epoca, 0, 0, 1);
      const medio = segmentoDe(c, 0, 40_000);
      assert.ok(medio.bytes > HOLGURA_WAL);
      assert.ok(40_000 > FIJACION_TICKS);
      const tope = topeSoltando(c, medio.bytes);
      podar(c, tope, undefined, 0, { reservaDisco: 0, libre: LIBRE_HOLGADO });
      assert.equal(firma(c), '0:0 0:80000');
      assert.deepEqual(filas(c.db, 'SELECT epoca, nivel, t0, t1 FROM lagunas_poda'), [
        { epoca, nivel: 0, t0: 0, t1: 80_000 },
      ]);
      const quieta = firma(c);
      podar(c, tope, undefined, 0, { reservaDisco: 0, libre: LIBRE_HOLGADO });
      assert.equal(firma(c), quieta);
      assert.deepEqual(filas(c.db, 'SELECT t0, t1 FROM lagunas_poda'), [{ t0: 0, t1: 80_000 }]);
    } finally { c.db.close(); }
  });
});

test('la cuota de L0 no toca los otros niveles', () => {
  conDir(dir => {
    const c = new CatalogoCinta(dir);
    try {
      const epoca = abrir(c);
      const gordo = bloque(0, 0, GORDO);
      assert.ok(gordo.length > 140_000);
      c.escribirBloque(epoca, gordo, undefined);
      c.escribirBloque(epoca, bloque(0, 4), undefined);
      c.escribirBloque(epoca, bloque(3, 0), undefined);
      c.db.exec('PRAGMA wal_checkpoint(TRUNCATE)');
      const ss = c.segmentos();
      const l0 = ss.filter(s => s.nivel === 0).sort((a, b) => a.id - b.id);
      const usado = l0.reduce((suma, s) => suma + s.bytes, 0);
      const tras = usado - l0[0]!.bytes;
      const total = ss.reduce((suma, s) => suma + s.bytes, 0);
      const indice = c.bytesIndice();
      const suelo = total - l0[0]!.bytes + indice + HOLGURA_WAL;
      const techo = usado / CINTA.cuotas[0];
      let elegido = -1;
      for (let paso = Math.ceil(suelo); paso < techo; paso++) {
        if (usado > paso * CINTA.cuotas[0] && tras <= paso * CINTA.cuotas[0]) { elegido = paso; break; }
      }
      assert.ok(elegido > 0, `sin tope de cuota suelo=${suelo} techo=${techo}`);
      podar(c, elegido, 0, 0, { reservaDisco: 0, libre: LIBRE_HOLGADO });
      assert.equal(firma(c), '0:4 3:0');
    } finally { c.db.close(); }
  });
});

test('tope 0 o negativo conserva solo el último de cada nivel y culpa al tope; el disco, a la reserva', () => {
  assert.equal(RESERVA_DISCO, 4 * 1024 ** 3);
  for (const tope of [0, -1]) {
    conDir(dir => {
      const c = new CatalogoCinta(dir);
      try {
        poblar(c, abrir(c), false);
        assert.throws(() => podar(c, tope, undefined, 0, { reservaDisco: 0, libre: LIBRE_HOLGADO }), /presupuesto \(el tope\)/);
        assert.equal(firma(c), ULTIMOS);
        podar(c, 1e15, undefined, 0, { reservaDisco: 0, libre: LIBRE_HOLGADO });
        assert.equal(firma(c), ULTIMOS);
      } finally { c.db.close(); }
    });
  }
  conDir(dir => {
    const c = new CatalogoCinta(dir);
    try {
      poblar(c, abrir(c), false);
      c.db.exec('PRAGMA wal_checkpoint(TRUNCATE)');
      assert.throws(() => podar(c, 1e15, undefined, 0, { reservaDisco: 1, libre: () => 0 }), /presupuesto \(el disco\)/);
      assert.equal(firma(c), ULTIMOS);
    } finally { c.db.close(); }
  });
  conDir(dir => {
    const c = new CatalogoCinta(dir);
    try {
      abrir(c);
      assert.throws(() => podar(c, 0, undefined, 0, { reservaDisco: 0, libre: LIBRE_HOLGADO }), /presupuesto \(el tope\)/);
      assert.equal(c.segmentos().length, 0);
      assert.throws(() => podar(c, 1e15, undefined, 0, { libre: () => 0 }), /presupuesto \(el disco\)/);
      assert.equal(c.segmentos().length, 0);
    } finally { c.db.close(); }
  });
});

test('con tope 0 el L0 fijado y el último sobreviven, y el hueco del medio queda en lagunas_poda', () => {
  conDir(dir => {
    const c = new CatalogoCinta(dir);
    try {
      const epoca = abrir(c);
      c.escribirBloque(epoca, bloque(0, 0), undefined);
      c.escribirBloque(epoca, bloque(0, 40_000), undefined);
      c.escribirBloque(epoca, bloque(0, 80_000), undefined);
      c.db.prepare('INSERT INTO marcadores VALUES (?,?,NULL,?,?,?,?)').run(PERFIL, Date.now(), epoca, 0, 0, 1);
      assert.throws(() => podar(c, 0, undefined, 0, { reservaDisco: 0, libre: LIBRE_HOLGADO }), /presupuesto \(el tope\)/);
      assert.equal(firma(c), '0:0 0:80000');
      assert.deepEqual(filas(c.db, 'SELECT t0, t1 FROM lagunas_poda'), [{ t0: 0, t1: 80_000 }]);
    } finally { c.db.close(); }
  });
});

test('el cuerpo en RAM lee al azar y el que rebasa el presupuesto se vuelca, se trunca y se reabre', () => {
  conDir(dir => {
    const ram = new CuerpoBloqueCinta(dir, 4, 0);
    try {
      ram.agregar(Buffer.from('abcd'));
      ram.agregar(Buffer.alloc(0));
      assert.equal(temporalesAbiertos(dir), 0);
      assert.throws(() => ram.lector(Buffer.from('Z'), 4), /incoherente/);
      const leer = ram.lector(Buffer.from('Z'), 5);
      assert.equal(leer(0, 0).length, 0);
      assert.equal(leer(9, 0).length, 0);
      assert.equal(leer(0, 5).toString(), 'Zabcd');
      assert.equal(leer(1, 2).toString(), 'ab');
      assert.throws(() => leer(5, 1), TypeError);
    } finally { ram.cerrar(); }

    const justo = new CuerpoBloqueCinta(dir, 4, 0);
    try {
      justo.agregar(Buffer.from('abcd'));
      assert.equal(temporalesAbiertos(dir), 0);
      justo.agregar(Buffer.from('e'));
      assert.equal(temporalesAbiertos(dir), 1);
      const leer = justo.lector(Buffer.from(''), 5);
      assert.equal(leer(0, 5).toString(), 'abcde');
      assert.equal(leer(2, 2).toString(), 'cd');
      assert.equal(leer(40, 0).length, 0);
      assert.throws(() => leer(0, 6), /truncado/);
    } finally { justo.cerrar(); }
    assert.equal(temporalesAbiertos(dir), 0);

    const otra = new CuerpoBloqueCinta(dir, 0, 0);
    try {
      otra.agregar(Buffer.from('xy'));
      assert.equal(temporalesAbiertos(dir), 1);
      otra.prepararDestino(Number.MAX_SAFE_INTEGER);
      assert.equal(temporalesAbiertos(dir), 0);
      assert.equal(otra.lector(Buffer.from('Q'), 3)(0, 3).toString(), 'Qxy');
    } finally { otra.cerrar(); }

    const enorme = new CuerpoBloqueCinta(dir, 0, Number.MAX_SAFE_INTEGER);
    try {
      enorme.agregar(Buffer.from('xyz'));
      assert.equal(temporalesAbiertos(dir), 0);
      assert.equal(enorme.lector(Buffer.alloc(0), 3)(1, 2).toString(), 'yz');
    } finally { enorme.cerrar(); }
    assert.equal(readdirSync(dir).some(nombre => nombre.startsWith('.cnt2-')), false);
  });
});

test('el cuerpo temporal falla si el directorio no existe o no es un directorio, y cerrar es repetible', () => {
  conDir(dir => {
    const falta = join(dir, 'ausente');
    const perdido = new CuerpoBloqueCinta(falta, 0, 0);
    try {
      assert.throws(() => perdido.agregar(Buffer.from('x')), (error: unknown) => {
        assert.equal((error as NodeJS.ErrnoException).code, 'ENOENT');
        return true;
      });
    } finally { perdido.cerrar(); perdido.cerrar(); }

    const archivo = join(dir, 'archivo');
    writeFileSync(archivo, 'x');
    const sobre = new CuerpoBloqueCinta(archivo, 0, 0);
    try {
      assert.throws(() => sobre.agregar(Buffer.from('x')), (error: unknown) => {
        assert.equal((error as NodeJS.ErrnoException).code, 'ENOTDIR');
        return true;
      });
    } finally { sobre.cerrar(); }

    const cuerpo = new CuerpoBloqueCinta(dir, 0, 0);
    cuerpo.agregar(Buffer.from('abcd'));
    cuerpo.cerrar();
    const leer = cuerpo.lector(Buffer.from('HDR'), 7);
    assert.equal(leer(0, 3).toString(), 'HDR');
    assert.throws(() => leer(3, 2), TypeError);
    assert.equal(temporalesAbiertos(dir), 0);
  });
});

test('linaje, filaVisible, ruta de segmento y teselas dormidas redondas', () => {
  const epocas = [{ id: 1, tMundo: 0 }, { id: 3, tMundo: 50 }, { id: 2, tMundo: 100 }];
  assert.deepEqual(linaje(epocas, 3), [
    { id: 3, tMundo: 50, cota: Infinity },
    { id: 2, tMundo: 100, cota: 50 },
    { id: 1, tMundo: 0, cota: 50 },
  ]);
  assert.deepEqual(linaje(epocas, 2), [
    { id: 2, tMundo: 100, cota: Infinity },
    { id: 1, tMundo: 0, cota: 100 },
  ]);
  assert.deepEqual(linaje(epocas, 9), []);
  const cadena = linaje(epocas, 3);
  assert.equal(filaVisible(cadena, 1, 50, 50), true);
  assert.equal(filaVisible(cadena, 1, 50, 40), false);
  assert.equal(filaVisible(cadena, 1, 51, 80), false);
  assert.equal(filaVisible(cadena, 3, 80, 80), true);
  assert.equal(filaVisible(cadena, 9, 0, 0), false);
  assert.equal(rutaSegmento('/cinta', 0, 0), join('/cinta', 'n0', 'seg-000000.cnt'));
  assert.equal(rutaSegmento('/cinta', 4, 1_234_567), join('/cinta', 'n4', 'seg-1234567.cnt'));
  const cuerpo = cuerpoDormida([TESELA]);
  assert.ok(!cuerpo.equals(Buffer.from(JSON.stringify([TESELA]))));
  assert.deepEqual(teselasDormida(cuerpo), [TESELA]);
  assert.deepEqual(teselasDormida(cuerpoDormida([])), []);
  assert.throws(() => teselasDormida(Buffer.from('no-es-zstd')));
  conDir(dir => {
    sincronizarDirectorio(dir);
    assert.throws(() => sincronizarDirectorio(join(dir, 'no-esta')), (error: unknown) => {
      assert.equal((error as NodeJS.ErrnoException).code, 'ENOENT');
      return true;
    });
  });
});

test('abrir numera épocas, parte la historia y flujos hace rollback si la serie choca', () => {
  conDir(dir => {
    const c = new CatalogoCinta(dir);
    try {
      assert.equal(c.ultimaEpoca(), undefined);
      assert.equal(c.abrir({ instanciaId: 'a', epoca: 5, tMundo: 0, motivo: 'reinicio' }), 5);
      c.escribirBloque(5, bloque(0, 10), undefined);
      assert.equal(c.abrir({ instanciaId: 'b', epoca: 1, tMundo: 10, motivo: 'reinicio' }), 6);
      assert.equal(cuenta(c.db, 'SELECT count(*) AS n FROM bifurcaciones'), 0);
      assert.equal(cuenta(c.db, 'SELECT count(*) AS n FROM lagunas'), 0);
      assert.equal(c.abrir({ instanciaId: 'c', epoca: 1, tMundo: 11, motivo: 'restauracion' }), 7);
      assert.deepEqual(filas(c.db, 'SELECT epoca, t0, t1 FROM lagunas'), [{ epoca: 7, t0: 10, t1: 11 }]);
      assert.equal(cuenta(c.db, 'SELECT count(*) AS n FROM bifurcaciones'), 0);
      const serie = { t: 10, poblacion: 1, nacimientos: 0, muertes: 0, fauna: 0, estructuras: 0, sustancias: 0, hz: 1 };
      const evento: ChronicleEvent = {
        id: 'e9', tick: 12, kind: 'pause', actors: [], text: 'pausa', cause: 'c', source: 'simulation',
      };
      c.flujos(5, [serie], [], []);
      assert.throws(() => c.flujos(5, [serie], [
        { t: 12, importancia: 2, tipo: 'suceso', suceso: evento },
      ], [], [{ clave: '8,8', t: 12, cuerpo: cuerpoDormida([TESELA]) }]), /UNIQUE|constraint/i);
      assert.equal(cuenta(c.db, 'SELECT count(*) AS n FROM serie'), 1);
      assert.equal(cuenta(c.db, 'SELECT count(*) AS n FROM hitos'), 1);
      assert.equal(cuenta(c.db, 'SELECT count(*) AS n FROM paginas_dormidas'), 0);
      c.flujos(5, [{ ...serie, t: 20, poblacion: 2 }], [
        { t: 12, importancia: 2, tipo: 'suceso', suceso: evento },
        { t: 12, importancia: 9, tipo: 'suceso', suceso: evento },
        { t: 11, importancia: 1, tipo: 'laguna', laguna: { t0: 0, t1: 11 } },
      ], []);
      c.flujos(5, [], [{ t: 11, importancia: 4, tipo: 'laguna', laguna: { t0: 0, t1: 11 } }], []);
      assert.equal(cuenta(c.db, "SELECT count(*) AS n FROM hitos WHERE tipo='suceso'"), 1);
      assert.equal(Number(c.db.prepare("SELECT importancia AS n FROM hitos WHERE tipo='suceso'").get()?.n), 2);
      assert.deepEqual(filas(c.db, 'SELECT epoca, t0, t1 FROM lagunas WHERE epoca=5'), [{ epoca: 5, t0: 0, t1: 11 }]);
      assert.equal(cuenta(c.db, 'SELECT count(*) AS n FROM serie WHERE epoca=5'), 2);
    } finally { c.db.close(); }
  });
});

test('sembrar dormidas descarta lo inválido, reparte por linaje y cruza el lote de 512', () => {
  conDir(dir => {
    const c = new CatalogoCinta(dir);
    try {
      assert.throws(() => c.sembrarDormidas(0, 0, []), /No existe la época 0/);
      const epoca = abrir(c);
      const ciclo: { x: number; self?: object } = { x: 1 };
      ciclo.self = ciclo;
      const nuevas = c.sembrarDormidas(epoca, 10, [
        [],
        [{ clave: 'no', t: 0, teselas: [TESELA] }],
        [{ clave: '1,1', t: 0, teselas: [TESELA] }, { clave: '2,2', t: 0, teselas: [TESELA] }],
        [{ clave: '3,3', t: -1, teselas: [TESELA] }],
        [{ clave: '3,3', t: 0, teselas: [TESELA] }],
        [{ clave: '3,3', t: 1, teselas: [{ ...TESELA, food: 0.9 }] }],
        [{ clave: '4,4', t: 1.5, teselas: [TESELA] }],
        [null] as unknown as { clave: string; t: number; teselas: Tile[] }[],
        [{ clave: '5,5', t: 0, teselas: 'x' as unknown as Tile[] }],
        [{ clave: '6,6', t: 0, teselas: [ciclo as unknown as Tile] }],
        [{ clave: '7,7', t: 11, teselas: [TESELA] }],
        [{ clave: '123456789,0', t: 0, teselas: [TESELA] }],
        [{ clave: '-1,-2', t: 0, teselas: [] }],
      ]);
      assert.equal(nuevas, 2);
      assert.deepEqual(filas(c.db, 'SELECT clave, t FROM paginas_dormidas ORDER BY clave'), [
        { clave: '-1,-2', t: 0 },
        { clave: '3,3', t: 0 },
      ]);
      assert.deepEqual(teselasDormida(c.db.prepare("SELECT cuerpo FROM paginas_dormidas WHERE clave='3,3'").get()!.cuerpo as Uint8Array), [TESELA]);
      const lote: { clave: string; t: number; teselas: Tile[] }[][] = [];
      for (let i = 0; i < 513; i++) lote.push([{ clave: `${i},7`, t: 0, teselas: [TESELA] }]);
      assert.equal(c.sembrarDormidas(epoca, 10, lote), 513);
      assert.equal(c.sembrarDormidas(epoca, 10, [[{ clave: '0,7', t: 2, teselas: [TESELA] }]]), 0);
      const siguiente = c.abrir({ instanciaId: 'grok', epoca: 0, tMundo: 100, motivo: 'restauracion' });
      assert.equal(siguiente, 1);
      assert.equal(c.sembrarDormidas(siguiente, 100, [[
        { clave: '8,8', t: 100, teselas: [TESELA] },
        { clave: '8,8', t: 40, teselas: [{ ...TESELA, food: 0.4 }] },
      ]]), 2);
      assert.deepEqual(filas(c.db, "SELECT epoca, t FROM paginas_dormidas WHERE clave='8,8' ORDER BY t"), [
        { epoca: 0, t: 40 },
        { epoca: 1, t: 100 },
      ]);
      assert.equal(cuenta(c.db, 'SELECT count(*) AS n FROM paginas_dormidas'), 2 + 513 + 2);
    } finally { c.db.close(); }
  });
});

test('borrarSegmento respeta el protegido; un corte a mitad, un sync y una poda dejan cola que la reapertura quita', () => {
  conDir(dir => {
    const c = new CatalogoCinta(dir);
    try {
      const epoca = abrir(c);
      c.escribirBloque(epoca, bloque(0, 0), undefined);
      const s = c.segmentos()[0]!;
      const ruta = rutaSegmento(dir, 0, s.id);
      let avisos = 0;
      assert.equal(c.borrarSegmento(s, () => true, () => { avisos += 1; }), false);
      assert.equal(avisos, 0);
      assert.equal(existsSync(ruta), true);
      assert.equal(c.borrarSegmento(s, undefined, () => { avisos += 1; }), true);
      assert.equal(avisos, 1);
      assert.equal(existsSync(ruta), false);
      assert.equal(c.borrarSegmento(s), false);
    } finally { c.db.close(); }
  });

  conDir(dir => {
    let c = new CatalogoCinta(dir, (p: PuntoEscritura) => {
      if (p === 'mitad de bloque') throw new Error('corte');
    });
    const buf = bloque(0, 0);
    try {
      const epoca = abrir(c);
      assert.throws(() => c.escribirBloque(epoca, buf, undefined), /corte/);
      assert.equal(c.segmentos().length, 0);
      assert.deepEqual(readdirSync(join(dir, 'n0')), ['seg-000001.cnt']);
      assert.throws(() => c.escribirBloque(epoca, buf, undefined), /EEXIST/);
    } finally { c.db.close(); }
    c = new CatalogoCinta(dir);
    try {
      assert.deepEqual(readdirSync(join(dir, 'n0')), []);
      c.escribirBloque(0, buf, undefined);
      assert.equal(c.segmentos()[0]?.t0, 0);
    } finally { c.db.close(); }
  });

  conDir(dir => {
    let c = new CatalogoCinta(dir, (p: PuntoEscritura) => {
      if (p === 'bloque sincronizado') throw new Error('sync');
    });
    try {
      const epoca = abrir(c);
      assert.throws(() => c.escribirBloque(epoca, bloque(0, 4), undefined), /sync/);
      assert.equal(existsSync(rutaSegmento(dir, 0, 1)), true);
      assert.equal(c.segmentos().length, 0);
    } finally { c.db.close(); }
    c = new CatalogoCinta(dir);
    try { assert.equal(existsSync(rutaSegmento(dir, 0, 1)), false); }
    finally { c.db.close(); }
  });

  conDir(dir => {
    let c = new CatalogoCinta(dir, (p: PuntoEscritura) => {
      if (p === 'catálogo podado') throw new Error('poda cortada');
    });
    try {
      const epoca = abrir(c);
      c.escribirBloque(epoca, bloque(0, 0, RUIDO), undefined);
      c.escribirBloque(epoca, bloque(0, 4), undefined);
      const fat = segmentoDe(c, 0, 0);
      const tope = topeSoltando(c, fat.bytes);
      assert.throws(() => podar(c, tope, undefined, 0, { reservaDisco: 0, libre: LIBRE_HOLGADO }), /poda cortada/);
      assert.equal(firma(c), '0:4');
      assert.equal(existsSync(rutaSegmento(dir, 0, fat.id)), true);
    } finally { c.db.close(); }
    c = new CatalogoCinta(dir);
    try {
      assert.equal(firma(c), '0:4');
      assert.equal(existsSync(rutaSegmento(dir, 0, 1)), false);
    } finally { c.db.close(); }
  });
});

test('la reapertura trunca la cola del último segmento, aísla un CRC y rechaza índice incoherente o solapado', () => {
  conDir(dir => {
    let c = new CatalogoCinta(dir);
    let primera = '';
    let segunda = '';
    let bytesPrimera = 0;
    let bytesSegunda = 0;
    try {
      const epoca = abrir(c);
      c.escribirBloque(epoca, bloque(0, 0), undefined);
      c.escribirBloque(epoca, bloque(0, 4), undefined);
      const segs = c.segmentos();
      primera = rutaSegmento(dir, 0, segs[0]!.id);
      segunda = rutaSegmento(dir, 0, segs[1]!.id);
      bytesPrimera = segs[0]!.bytes;
      bytesSegunda = segs[1]!.bytes;
      anotar(primera, 'COLA');
      anotar(segunda, 'COLA');
      assert.equal(statSync(primera).size, bytesPrimera + 4);
      assert.equal(statSync(segunda).size, bytesSegunda + 4);
    } finally { c.db.close(); }
    c = new CatalogoCinta(dir);
    try {
      assert.equal(statSync(primera).size, bytesPrimera + 4);
      assert.equal(statSync(segunda).size, bytesSegunda);
    } finally { c.db.close(); }
  });

  conDir(dir => {
    let c = new CatalogoCinta(dir);
    let sellado = 0;
    let medio = 0;
    let epoca = 0;
    try {
      epoca = abrir(c);
      const b0 = bloque(0, 0);
      const b1 = bloque(0, 4);
      c.escribirBloque(epoca, b0, undefined);
      c.escribirBloque(epoca, b1, c.segmentos()[0]);
      c.escribirBloque(epoca, bloque(0, 8), c.segmentos()[0]);
      sellado = c.segmentos()[0]!.id;
      medio = b0.length + b1.length - 1;
      c.escribirBloque(epoca, bloque(0, 12), undefined);
    } finally { c.db.close(); }
    voltear(rutaSegmento(dir, 0, sellado), medio);
    c = new CatalogoCinta(dir);
    try { assert.equal(c.cuarentena().length, 0); }
    finally { c.db.close(); }
    c = new CatalogoCinta(dir, undefined, true);
    try {
      assert.deepEqual(c.cuarentena().map(b => b.t0), [4]);
      const segmento = c.segmentos().find(s => s.id === sellado);
      assert.ok(segmento);
      assert.throws(() => c.escribirBloque(epoca, bloque(0, 16), segmento), /cuarentena/);
      c.escribirBloque(epoca, bloque(0, 16), undefined);
      assert.deepEqual(filas(c.db, 'SELECT t0 FROM bloques ORDER BY t0').map(b => b.t0), [0, 4, 8, 12, 16]);
    } finally { c.db.close(); }
  });

  conDir(dir => {
    const c = new CatalogoCinta(dir);
    try {
      const epoca = abrir(c);
      c.escribirBloque(epoca, bloque(0, 0), undefined);
      c.db.prepare('UPDATE bloques SET bytes = bytes + 50').run();
    } finally { c.db.close(); }
    assert.throws(() => new CatalogoCinta(dir), /incoherente|Extensión|truncado/);
  });

  conDir(dir => {
    const c = new CatalogoCinta(dir);
    try {
      const epoca = abrir(c);
      c.escribirBloque(epoca, codificarBloque(0, marco(0), [clientDelta(marco(0), marco(8))]), undefined);
      c.escribirBloque(epoca, bloque(0, 4), undefined);
    } finally { c.db.close(); }
    assert.throws(() => new CatalogoCinta(dir), /solapados/);
  });
});

test('catálogo corrupto, versión ajena, segmento huérfano o lectura corta no publican bytes', () => {
  conDir(dir => {
    const c = new CatalogoCinta(dir);
    try { abrir(c); }
    finally { c.db.close(); }
    const db = new DatabaseSync(join(dir, INDICE_CINTA));
    db.exec('PRAGMA user_version=9');
    db.close();
    assert.throws(() => new CatalogoCinta(dir), /incompatible: 9/);
  });

  conDir(dir => {
    const c = new CatalogoCinta(dir);
    try { abrir(c); }
    finally { c.db.close(); }
    const db = new DatabaseSync(join(dir, INDICE_CINTA));
    db.exec('PRAGMA foreign_keys=OFF');
    db.prepare('INSERT INTO segmentos VALUES (1, 99, 0, 0, 1, 1)').run();
    db.close();
    assert.throws(() => new CatalogoCinta(dir), /corrupto/);
  });

  conDir(dir => {
    const c = new CatalogoCinta(dir);
    c.db.close();
    const ruta = join(dir, INDICE_CINTA);
    const tamano = statSync(ruta).size;
    const fd = openSync(ruta, 'r+');
    try { writeSync(fd, Buffer.from([0xff]), 0, 1, Math.floor(tamano / 2)); }
    finally { closeSync(fd); }
    assert.throws(() => new CatalogoCinta(dir), /malformed|corrupto/);
  });

  conDir(dir => {
    mkdirSync(join(dir, 'n0'));
    writeFileSync(join(dir, 'n0', 'seg-000001.cnt'), 'x');
    assert.throws(() => new CatalogoCinta(dir), /Falta el catálogo/);
  });

  conDir(dir => {
    let c = new CatalogoCinta(dir);
    try {
      const epoca = abrir(c);
      c.escribirBloque(epoca, bloque(0, 0), undefined);
      writeFileSync(rutaSegmento(dir, 0, 99), 'huerfano');
      writeFileSync(join(dir, 'n0', 'notas.txt'), 'queda');
    } finally { c.db.close(); }
    c = new CatalogoCinta(dir);
    try {
      assert.equal(existsSync(rutaSegmento(dir, 0, 99)), false);
      assert.equal(existsSync(join(dir, 'n0', 'notas.txt')), true);
      assert.equal(firma(c), '0:0');
    } finally { c.db.close(); }
  });

  conDir(dir => {
    let c = new CatalogoCinta(dir);
    try {
      const epoca = abrir(c);
      const buf = bloque(0, 0);
      assert.throws(() => c.escribirBloqueLeido(epoca, (desde, n) => buf.subarray(desde, desde + Math.max(0, n - 1)), buf.length, undefined), /incompleta/);
      assert.throws(() => c.escribirBloque(99, buf, undefined), /FOREIGN KEY/);
      assert.equal(c.segmentos().length, 0);
      assert.equal(existsSync(rutaSegmento(dir, 0, 1)), true);
    } finally { c.db.close(); }
    c = new CatalogoCinta(dir);
    try {
      assert.equal(existsSync(rutaSegmento(dir, 0, 1)), false);
      c.escribirBloque(0, bloque(0, 0), undefined);
      assert.equal(c.segmentos().length, 1);
      c.db.close();
      assert.throws(() => c.segmentos());
    } finally { /* el cierre anterior es el que se prueba */ }
  });
});

test('leerMarcador acepta el contrato y rechaza cuerpos ajenos; fijadosEn expira a los 14 días', () => {
  const base = { perfil: PERFIL, epoca: 0, t: 10, nivel: 0 as const, velocidad: 1, en: 20 * DIA_MS };
  assert.deepEqual(leerMarcador({ ...base, sobra: true }), base);
  assert.deepEqual(leerMarcador({ ...base, nombre: 'Isa' }), { ...base, nombre: 'Isa' });
  assert.deepEqual(leerMarcador({ ...base, nombre: '' }), { ...base, nombre: '' });
  assert.deepEqual(leerMarcador({ ...base, perfil: PERFIL.toUpperCase() }).perfil, PERFIL.toUpperCase());
  for (const velocidad of CINTA.velocidades) assert.equal(leerMarcador({ ...base, velocidad }).velocidad, velocidad);
  for (const nivel of [0, 4] as const) assert.equal(leerMarcador({ ...base, nivel }).nivel, nivel);
  for (const crudo of [null, [], 'x', 1, undefined]) assert.throws(() => leerMarcador(crudo), /marcador/i);
  for (const cambio of [
    { perfil: 'a/b' }, { perfil: '' }, { nombre: 1 }, { epoca: -1 }, { t: 0.5 }, { t: Number.NaN },
    { nivel: 5 }, { nivel: -1 }, { nivel: 1.5 }, { velocidad: 3 }, { velocidad: 0 }, { en: Infinity },
    { en: -1 }, { epoca: 1.2 },
  ]) assert.throws(() => leerMarcador({ ...base, ...cambio }), /marcador/i);

  conDir(dir => {
    const c = new CatalogoCinta(dir);
    const marcadores = abrirMarcadores(dir);
    try {
      const epoca = abrir(c);
      const ahora = 20 * DIA_MS;
      const en = ahora - FIJACION_MS;
      marcadores.guardar(leerMarcador({ ...base, epoca, en, t: 10 }));
      assert.deepEqual(fijadosEn(c.db, ahora), [{ epoca, t0: 10, t1: 10 + FIJACION_TICKS }]);
      assert.deepEqual(fijadosEn(c.db, ahora + 1), []);
      assert.deepEqual(fijadosEn(c.db, en), [{ epoca, t0: 10, t1: 10 + FIJACION_TICKS }]);
      assert.deepEqual(fijadosEn(c.db, en - 1), []);
      const segmento = { id: 1, epoca, bytes: 1, visibleHasta: null, nivel: 0 as const, t0: 10, t1: 10 };
      assert.equal(segmentoFijado(c.db, segmento, ahora), true);
      assert.equal(segmentoFijado(c.db, { ...segmento, nivel: 1 }, ahora), false);
      assert.equal(segmentoFijado(c.db, { ...segmento, t0: 10 + FIJACION_TICKS, t1: 10 + FIJACION_TICKS }, ahora), true);
      assert.equal(segmentoFijado(c.db, { ...segmento, t0: 10 + FIJACION_TICKS + 1, t1: 10 + FIJACION_TICKS + 1 }, ahora), false);
      assert.equal(segmentoFijado(c.db, { ...segmento, epoca: epoca + 3 }, ahora), false);
      assert.equal(segmentoFijado(c.db, segmento, ahora + 1), false);
      for (let i = 0; i < 6; i++) marcadores.guardar(leerMarcador({ ...base, epoca, en: en + i, t: i }));
      marcadores.guardar(leerMarcador({ ...base, epoca, en: en + 5, t: 50, nombre: 'Isa' }));
      marcadores.guardar(leerMarcador({ ...base, perfil: OTRO, epoca, en, t: 1 }));
      assert.deepEqual(marcadores.leer(PERFIL).map(m => [m.en - en, m.nombre, m.t]), [
        [5, 'Isa', 50], [4, undefined, 4], [3, undefined, 3], [2, undefined, 2], [1, undefined, 1],
      ]);
      assert.equal(marcadores.leer(OTRO).length, 1);
      marcadores.guardar({ perfil: 'no', epoca, t: 1, nivel: 0, velocidad: 1, en: 1 });
      assert.throws(() => marcadores.leer('no'), /UUID/);
      assert.equal(cuenta(c.db, "SELECT count(*) AS n FROM marcadores WHERE perfil='no'"), 1);
      c.db.prepare('INSERT INTO marcadores VALUES (?,?,?,?,?,?,?)').run(PERFIL, en + 9, null, epoca, 1, 0, 99);
      assert.equal(marcadores.leer(PERFIL).find(m => m.en === en + 9)?.velocidad, 99);
    } finally { marcadores.cerrar(); c.db.close(); }
  });
});

test('sin índice la cola de marcadores no guarda; cinco por perfil persisten y el cierre vacía lo pendiente', async () => {
  await conDirAsync(async dir => {
    const vacio = abrirMarcadores(join(dir, 'vacio'));
    try {
      assert.deepEqual(vacio.leer(PERFIL), []);
      assert.deepEqual(vacio.fijados(1), []);
      assert.throws(() => vacio.guardar(leerMarcador({
        perfil: PERFIL, epoca: 0, t: 0, nivel: 0, velocidad: 1, en: 1,
      })), /no está disponible/);
    } finally { vacio.cerrar(); }
    const db = new DatabaseSync(join(dir, INDICE_CINTA));
    db.close();
    assert.throws(() => abrirMarcadores(dir), /no está disponible/);
    rmSync(join(dir, INDICE_CINTA));

    const catalogo = new CatalogoCinta(dir);
    const cola = new ColaMarcadores(dir, 0);
    try {
      const epoca = abrir(catalogo);
      const marca = leerMarcador({ perfil: PERFIL, epoca, t: 3, nivel: 1, velocidad: 2, en: 50, nombre: 'claro' });
      await cola.guardar(marca);
      assert.deepEqual(await cola.leer(PERFIL), [marca]);
      await assert.rejects(cola.leer('no-uuid'), /UUID/);
      const pendientes = Array.from({ length: 32 }, (_, i) => cola.guardar(leerMarcador({
        perfil: OTRO, epoca, t: 1, nivel: 0, velocidad: 1, en: i + 1,
      })));
      await assert.rejects(cola.guardar(leerMarcador({
        perfil: OTRO, epoca, t: 1, nivel: 0, velocidad: 1, en: 100,
      })), /ocupada/);
      await Promise.all(pendientes);
      assert.deepEqual((await cola.leer(OTRO)).map(m => m.en), [32, 31, 30, 29, 28]);
      catalogo.db.exec('BEGIN IMMEDIATE');
      const colgado = cola.guardar(leerMarcador({ perfil: PERFIL, epoca, t: 1, nivel: 0, velocidad: 1, en: 200 }));
      const cierre = cola.cerrar();
      await assert.rejects(colgado, /cerrada/);
      await cierre;
      catalogo.db.exec('COMMIT');
      await assert.rejects(cola.leer(PERFIL), /cerrada/);
    } finally { await cola.cerrar(); catalogo.db.close(); }

    const lectura = abrirMarcadores(dir);
    try {
      assert.deepEqual(lectura.leer(PERFIL).map(m => m.en), [50]);
      assert.deepEqual(lectura.leer(OTRO).map(m => m.en), [32, 31, 30, 29, 28]);
      assert.equal(lectura.leer(OTRO).some(m => m.en === 100 || m.en === 200), false);
    } finally { lectura.cerrar(); }
  });
});

test('serieDeCinta y la fuente arman deltas, fallan si falta la crónica y el corte por dueños se cierra en falso', () => {
  const mundo = createWorld(7);
  mundo.people = mundo.people.slice(0, 1);
  mundo.animals = [];
  const persona = mundo.people[0]!;
  persona.uid = 7;
  const base = demografiaDeCinta(mundo);
  mundo.birthCounter += 2;
  mundo.demographyDynamics.deaths += 1;
  assert.deepEqual(serieDeCinta(mundo, base, 4), {
    poblacion: 1, nacimientos: 2, muertes: 1, fauna: 0, estructuras: mundo.structures.length,
    sustancias: mundo.chemistry?.formulas.length ?? 0, hz: 4,
  });
  assert.equal(serieDeCinta(mundo, base, 1, { quimica: { totalSustancias: () => 3 } }).sustancias, 3);

  mundo.tick = 5;
  mundo.events = [
    { id: 'e1', tick: 5, kind: 'pause', actors: [], text: 'serial', cause: 'c', source: 'simulation' },
    { id: 'nota', tick: 5, kind: 'pause', actors: [], text: 'suelto', cause: 'c', source: 'simulation' },
    { id: 'viejo', tick: 4, kind: 'pause', actors: [], text: 'antes', cause: 'c', source: 'simulation' },
  ];
  let sustancias = 1;
  const quimica = {
    totalSustancias: () => sustancias,
    sustancia: (id: number) => ({ clase: 1, atomos: [id], enlaces: [] as number[], masa: id, prop: { id } }),
  };
  const contexto = { mundo, quimica } as unknown as CtxF0;
  const chunk = Object.values(mundo.chunks)[0]!;
  const idPagina = `${chunk.cx},${chunk.cy}`;
  const pagina = Int32Array.of(chunk.cx, chunk.cy);
  const idLugar = mundo.places[0]!.id;
  let hz = 6;
  const baseFuente = demografiaDeCinta(mundo);
  const f0 = fuenteFotograma(mundo, 0, 'inst', RUNTIME, () => hz, () => undefined);
  const f1 = fuenteFotograma(mundo, 1, 'inst', RUNTIME, () => hz, () => undefined);
  const loteVacio = { hilos: 1, partes: [], limiteBytesTotal: 10 } as unknown as LoteFotoDuenos;
  const foto0 = { ranura: new SharedArrayBuffer(0), versiones: new Float64Array(0), completo: true, tick: mundo.tick, epoca: 0 };
  assert.equal(f0.cortePorDuenos?.(contexto, foto0, new Int32Array(0), loteVacio), null);
  assert.equal(f0.cortePorDuenos?.(contexto, foto0, new Int32Array(0), {
    hilos: 1, limiteBytesTotal: 10, cabecera: mundo,
    partes: [{ desbordado: true, compatFallback: false, resumen: {}, bytes: 1 }],
  } as unknown as LoteFotoDuenos), null);
  assert.equal(f0.cortePorDuenos?.(contexto, foto0, new Int32Array(0), {
    hilos: 1, limiteBytesTotal: 10, cabecera: mundo,
    partes: [{ desbordado: false, compatFallback: true, resumen: {}, bytes: 1 }],
  } as unknown as LoteFotoDuenos), null);
  assert.equal(f0.cortePorDuenos?.(contexto, foto0, new Int32Array(0), {
    hilos: 1, limiteBytesTotal: 10, cabecera: mundo,
    partes: [{ desbordado: false, compatFallback: false, resumen: null, bytes: 1 }],
  } as unknown as LoteFotoDuenos), null);
  assert.equal(f0.cortePorDuenos?.(contexto, foto0, new Int32Array(0), {
    hilos: 1, limiteBytesTotal: 4, cabecera: mundo,
    partes: [{ desbordado: false, compatFallback: false, resumen: { poblacion: 1 }, bytes: 5 }],
  } as unknown as LoteFotoDuenos), null);
  assert.equal(f0.cortePorDuenos?.(contexto, foto0, new Int32Array(0), {
    hilos: 1, limiteBytesTotal: 10, cabecera: mundo,
    partes: [{ desbordado: false, compatFallback: false, resumen: { poblacion: 1 }, bytes: 1 }],
  } as unknown as LoteFotoDuenos), null);
  assert.throws(() => f0.corte(contexto, foto0, Int32Array.of(99, 99)), /Falta la tesela 1584,1584/);
  const cronica0 = f0.corte(contexto, foto0, new Int32Array(0)).sucesos.filter(s => s.tipo === 'cronica');
  assert.deepEqual(cronica0.map(s => s.tipo === 'cronica' ? s.evento.id : ''), ['e1', 'nota']);

  const foto = { ranura: new SharedArrayBuffer(0), versiones: new Float64Array(0), completo: true, tick: mundo.tick, epoca: 1 };
  assert.equal(f1.necesitaCaras?.(mundo.tick, 1, false), true);
  mundo.birthCounter += 3;
  mundo.demographyDynamics.deaths += 4;
  const primero = f1.corte(contexto, foto, pagina);
  assert.deepEqual(primero.sucesos.filter(s => s.tipo === 'cronica').map(s => s.tipo === 'cronica' ? s.evento.id : ''), ['nota']);
  assert.deepEqual(primero.sucesos.filter(s => s.tipo === 'sustancia').map(s => s.tipo === 'sustancia' ? s.sustancia.id : 0), [1]);
  assert.deepEqual(primero.serie, serieDeCinta(mundo, baseFuente, hz, contexto));
  assert.equal(primero.serie.nacimientos, 3);
  assert.equal(primero.serie.muertes, 4);
  assert.equal(primero.sucesos.some(s => s.tipo === 'pagina' && s.id === idPagina && s.vista !== null), true);
  const otro = { ...foto };
  f1.confirmar(otro);
  assert.equal(f1.necesitaCaras?.(mundo.tick, 1, false), true);
  f1.confirmar(foto);
  assert.equal(f1.necesitaCaras?.(mundo.tick, 1, false), false);
  assert.equal(f1.necesitaCaras?.(mundo.tick, 1, true), true);
  assert.equal(f1.necesitaCaras?.(mundo.tick, 2, false), true);
  assert.equal(f1.necesitaCaras?.(mundo.tick - 1, 1, false), true);
  assert.equal(f1.necesitaCaras?.(mundo.tick + 10_000, 1, false), true);

  const hueco = mundo.eventCounter + 1;
  mundo.eventCounter = hueco;
  const parcial = { ...foto, completo: false, tick: mundo.tick + 1 };
  assert.throws(() => f1.corte(contexto, parcial, new Int32Array(0)), new RegExp(`Falta el suceso ${hueco}`));
  mundo.eventCounter = hueco - 1;
  persona.reason = 'Aquí encontró agua.';
  sustancias = 2;
  hz = 9;
  const cambio = f1.corte(contexto, parcial, new Int32Array(0));
  const reintento = f1.corte(contexto, parcial, new Int32Array(0));
  assert.deepEqual(reintento.sucesos, cambio.sucesos);
  assert.deepEqual(cambio.sucesos.filter(s => s.tipo === 'texto'), [
    { tipo: 'texto', uid: 7, campo: 'reason', valor: 'Aquí encontró agua.' },
  ]);
  assert.deepEqual(cambio.sucesos.filter(s => s.tipo === 'sustancia').map(s => s.tipo === 'sustancia' ? s.sustancia.id : 0), [2]);
  assert.equal(cambio.serie.hz, 9);
  f1.confirmar(parcial);
  assert.equal(f1.corte(contexto, { ...parcial, tick: mundo.tick + 2 }, new Int32Array(0)).sucesos
    .some(s => s.tipo === 'texto' || s.tipo === 'sustancia' || s.tipo === 'cronica'), false);
  mundo.places = mundo.places.filter(p => p.id !== idLugar);
  delete mundo.chunks[idPagina];
  const bajas = f1.corte(contexto, { ...parcial, tick: mundo.tick + 3 }, new Int32Array(0)).sucesos;
  assert.equal(bajas.some(s => s.tipo === 'lugar' && s.id === idLugar && s.vista === null), true);
  assert.equal(bajas.some(s => s.tipo === 'pagina' && s.id === idPagina && s.vista === null), true);
  const completo = f1.corte(contexto, { ...foto, tick: mundo.tick + 4 }, pagina).sucesos
    .filter((s): s is Extract<SucesoFotograma, { tipo: 'texto' }> => s.tipo === 'texto');
  assert.ok(completo.length >= 5);
  assert.ok(completo.every(s => s.uid === 7 && s.valor !== null));
});

test('abrirArchivoDormidas ignora lo ausente, siembra versiones y salta un chunk ilegible', () => {
  conDir(dir => {
    assert.equal(abrirArchivoDormidas(join(dir, 'ausente.sqlite')), undefined);
    const ruta = join(dir, 'world.sqlite');
    const store = new Store(ruta);
    let archivo = abrirArchivoDormidas(ruta);
    try {
      assert.ok(archivo);
      assert.deepEqual([...archivo.grupos(40, 0)], []);
    } finally { archivo?.cerrar(); }
    const a10 = generateChunk(3, 0, 1);
    const a20 = generateChunk(3, 0, 1);
    const a30 = generateChunk(3, 0, 1);
    a20.tiles[0] = { ...a20.tiles[0]!, food: 0.33 };
    a30.tiles[0] = { ...a30.tiles[0]!, food: 0.77 };
    const b = generateChunk(3, 2, 0);
    const archivar = (chunk: Chunk, tick: number): void => {
      chunk.lastTick = tick;
      const body = JSON.stringify(chunk);
      store.db.prepare('INSERT INTO chunks VALUES (?,?,?,?)').run(chunk.key, tick, body, createHash('sha256').update(body).digest('hex'));
    };
    archivar(a10, 10);
    archivar(a20, 20);
    archivar(a30, 30);
    archivar(b, 12);
    store.db.prepare('INSERT INTO chunks VALUES (?,?,?,?)').run('9,9', 10, '{}', createHash('sha256').update('{}').digest('hex'));
    store.db.exec('PRAGMA wal_checkpoint(TRUNCATE)');
    store.close();

    archivo = abrirArchivoDormidas(ruta);
    try {
      assert.ok(archivo);
      const grupos = [...archivo.grupos(40, 25)];
      assert.deepEqual(grupos.map(g => g.map(p => [p.clave, p.t])), [
        [['0,1', 20], ['0,1', 30]],
        [['2,0', 12]],
      ]);
      assert.deepEqual(grupos[0]![0]!.teselas, a20.tiles.map(t => projectMirrorTile(t)));
      assert.deepEqual(grupos[0]![1]!.teselas, a30.tiles.map(t => projectMirrorTile(t)));
      assert.deepEqual(grupos[1]![0]!.teselas, b.tiles.map(t => projectMirrorTile(t)));
      assert.equal(grupos.some(g => g.some(p => p.clave === '9,9')), false);
    } finally { archivo?.cerrar(); }
    assert.throws(() => archivo?.grupos(1, 0).next(), /not open|closed/i);
    writeFileSync(join(dir, 'basura'), 'no es sqlite');
    assert.throws(() => abrirArchivoDormidas(join(dir, 'basura')), /not a database/);
  });
});
