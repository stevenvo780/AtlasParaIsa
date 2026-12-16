/**
 * Poda de segmentos CNT2: deja sitio al append respetando `topeBytes`, cuotas por nivel,
 * `RESERVA_DISCO` (4 GiB) y los segmentos fijados por marcadores.
 */
import { statfsSync } from 'node:fs';
import { CINTA, type Nivel } from '../../shared/cinta.js';
import type { CatalogoCinta, SegmentoCinta } from './catalogo.js';
import { fijadosEn, segmentoFijado } from './marcadores.js';

/** Lo que la cinta deja libre en su disco. Con la ruta por defecto, el mundo comparte ese espacio. */
export const RESERVA_DISCO = 4 * 1024 ** 3;

/** Holgura extra al presupuesto: margen de escritura, reserva de disco y sonda de espacio libre. */
export interface Holguras {
  /** Bytes extra reservados junto a `entrada` al medir el tope global. */
  margen?: number;
  /** Reserva de disco; por defecto `RESERVA_DISCO`. */
  reservaDisco?: number;
  /** Bytes libres en el disco de la cinta. */
  libre?: (directorio: string) => number;
}
const libreEnDisco = (directorio: string): number => { const d = statfsSync(directorio); return d.bavail * d.bsize; };

/** Se ejecuta en la transacción del borrado, con los bloques del segmento ya eliminados. */
function declararLaguna(catalogo: CatalogoCinta, s: SegmentoCinta): void {
  const { db } = catalogo;
  const anterior = db.prepare(`SELECT t1 FROM bloques WHERE epoca=? AND nivel=? AND t0<? ORDER BY t0 DESC LIMIT 1`)
    .get(s.epoca, s.nivel, s.t0);
  const posterior = db.prepare(`SELECT t0 FROM bloques WHERE epoca=? AND nivel=? AND t0>? ORDER BY t0 LIMIT 1`)
    .get(s.epoca, s.nivel, s.t1);
  // El hueco interior ocupa el intervalo abierto entre los fotogramas retenidos. Al mover un extremo de la
  // pista, deja de haber un hueco interior del lado podado. En ambos casos se quitan las marcas absorbidas.
  db.prepare('DELETE FROM lagunas_poda WHERE epoca=? AND nivel=? AND t0>=? AND t0<?')
    .run(s.epoca, s.nivel, anterior?.t1 ?? Number.MIN_SAFE_INTEGER, posterior?.t0 ?? Number.MAX_SAFE_INTEGER);
  if (anterior && posterior) db.prepare('INSERT INTO lagunas_poda VALUES (?,?,?,?)')
    .run(s.epoca, s.nivel, anterior.t1, posterior.t0);
}

/** Deja sitio antes de hacer el append. El segmento más nuevo por nivel sigue referenciado incluso durante la escritura. */
export function podar(catalogo: CatalogoCinta, tope: number, nivel?: Nivel, entrada = 0,
  { margen = 0, reservaDisco = RESERVA_DISCO, libre = libreEnDisco }: Holguras = {}): void {
  const segmentos = catalogo.segmentos();
  const ultimo = new Map(segmentos.map(s => [s.nivel, s.id]));
  const ahora = Date.now();
  const pins = fijadosEn(catalogo.db, ahora);
  const candidatos = segmentos.filter(s => ultimo.get(s.nivel) !== s.id && (s.nivel !== 0 || !pins.some(p =>
    s.epoca === p.epoca && s.t1 >= p.t0 && s.t0 <= p.t1)));
  const huerfano = (s: SegmentoCinta) => s.visibleHasta !== null && s.t0 > s.visibleHasta;
  const orden = (a: SegmentoCinta, b: SegmentoCinta) => Number(huerfano(b)) - Number(huerfano(a)) || a.id - b.id;
  candidatos.sort(orden);
  let total = segmentos.reduce((suma, s) => suma + s.bytes, 0);
  let usado = nivel === undefined ? 0 : segmentos.reduce((suma, s) => suma + (s.nivel === nivel ? s.bytes : 0), 0);
  const eliminados = new Set<number>();
  const borrar = (s: SegmentoCinta) => {
    const protegido = () => segmentoFijado(catalogo.db, s, Date.now());
    if (!catalogo.borrarSegmento(s, protegido, () => declararLaguna(catalogo, s))) return false;
    eliminados.add(s.id);
    total -= s.bytes;
    return true;
  };
  // Las cuotas son blandas cuando solo queda el último segmento o los segmentos fijados.
  if (nivel !== undefined) for (const s of candidatos) {
    if (usado + entrada <= tope * CINTA.cuotas[nivel]) break;
    if (s.nivel !== nivel) continue;
    if (borrar(s)) usado -= s.bytes;
  }
  const limite = Math.min(tope, total + catalogo.bytesIndice() + libre(catalogo.directorio) - reservaDisco);
  const excede = () => total + entrada + margen + catalogo.bytesIndice() > limite;
  if (excede()) catalogo.db.exec('PRAGMA wal_checkpoint(TRUNCATE)');
  // Fuera de cuota global ceden primero huérfanos y luego los niveles más finos.
  candidatos.sort((a, b) => Number(huerfano(b)) - Number(huerfano(a)) || a.nivel - b.nivel || a.id - b.id);
  for (const s of candidatos) {
    if (!excede()) break;
    if (!eliminados.has(s.id)) borrar(s);
  }
  if (excede()) {
    throw new Error(`La cinta agotó su presupuesto (${limite < tope ? 'el disco' : 'el tope'}) conservando los últimos fotogramas y los segmentos fijados.`);
  }
}
