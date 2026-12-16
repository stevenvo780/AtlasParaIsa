/**
 * Partes de materia: manifiesto VMPT (crudo o Zstd) sobre el VMAT, con SHA-256
 * por tramo y CRC32 del cuerpo. La caché de tramos no omite ninguna comprobación.
 */
import { Buffer } from 'node:buffer';
import { createHash } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { constants as zstd, crc32, zstdCompressSync, zstdDecompressSync } from 'node:zlib';
import { codificarCheckpointEnTramos, decodificarCheckpoint, decodificarCheckpointEnTramos } from '../world/materia/checkpoint.js';
import type { MateriaCheckpoint, Sustancia } from '../world/materia/tipos.js';
import { SnapshotPhysicalError } from './snapshot.js';

/** Tope de una parte de materia, cruda o almacenada, y de la ventana Zstd al descomprimir. */
export const MAX_SNAPSHOT_MATTER_PART_BYTES = 4 * 1024 * 1024;
const VMAT = 0x54414d56, VMPT = 0x54504d56; // little endian
const VERSION_VMAT = 1;
const VERSION_CRUDA = 1, VERSION_ZSTD = 2;
const SHA_BYTES = 32;
const HEADER_BYTES = 16 + SHA_BYTES;
const ENTRY_BYTES = 4 + SHA_BYTES;
const CRC_BYTES = 4;
// VMPT v2 reserva el bit alto de la longitud cruda para Zstd. El SHA de cada entrada sella el BLOB almacenado.
const PARTE_ZSTD = 0x8000_0000;
const MIN_BYTES_ZSTD = 64 * 1024;
const ZSTD_RAPIDO = { params: { [zstd.ZSTD_c_compressionLevel]: -3 } };
const VENTANA_ZSTD = { [zstd.ZSTD_d_windowLogMax]: Math.log2(MAX_SNAPSHOT_MATTER_PART_BYTES) };
const checksum = (body: Uint8Array): string => createHash('sha256').update(body).digest('hex');

interface Referencia { readonly digest: string; readonly bytes: number; readonly comprimida: boolean; }
interface Manifiesto { readonly digest: string; readonly longitud: number; readonly partes: readonly Referencia[]; }
const marcaPreparado = Symbol('partes de materia preparadas');
/** Vale opaco de `prepare`: SHA-256 del VMAT, longitud cruda y bytes de manifiesto más partes. */
export interface PreparedMatterParts {
  readonly [marcaPreparado]: true;
  readonly digest: string;
  readonly longitud: number;
  readonly bytesAlmacenados: number;
}
type PartePreparada = Referencia & { readonly body: Uint8Array };
const preparados = new WeakMap<PreparedMatterParts, readonly PartePreparada[]>();
/** Caché de tramos del último `prepare` en este proceso, indexada por el SHA-256 del tramo
 * CRUDO: un tramo byte a byte idéntico al de la preparación anterior reutiliza su cuerpo
 * almacenado (comprimido o copia) y su digesto, sin repetir Zstd, SHA del cuerpo almacenado
 * ni la copia del tramo. La validación estructural y de balance del checkpoint
 * (`codificarCheckpointEnTramos`) se ejecuta entera en cada preparación, y `write` sigue
 * cotejando en SQLite cada parte retenida: la caché solo ahorra trabajo de codificación,
 * nunca una comprobación. Retiene como mucho un checkpoint de cuerpos almacenados y un
 * tope de bytes, para no sumar memoria residente sin cota en el servidor vivo. */
const RETENCION_TRAMOS_MAX_BYTES = 64 * 1024 * 1024;
let tramosPrevios = new Map<string, PartePreparada>();
const tramoStats = { hits: 0, misses: 0 };

/** El cuerpo no es un error semántico: bytes o manifiesto ilegibles son error físico. */
function error(message: string): never { throw new SnapshotPhysicalError(message); }

/** VMAT antiguo (`null`) o manifiesto VMPT. Rechaza versión, longitud o partes que no cierran. */
function leerManifiesto(body: Uint8Array): Manifiesto | null {
  const vista = new DataView(body.buffer, body.byteOffset, body.byteLength);
  if (body.length >= 4 && vista.getUint32(0, true) === VMAT) return null;
  if (body.length < HEADER_BYTES + ENTRY_BYTES || vista.getUint32(0, true) !== VMPT
    || (body.length - HEADER_BYTES) % ENTRY_BYTES !== 0)
    return error('Formato del manifiesto de materia desconocido o truncado.');
  const version = vista.getUint32(4, true);
  if (version !== VERSION_CRUDA && version !== VERSION_ZSTD)
    return error('Versión del manifiesto de materia desconocida.');
  const longitud = vista.getFloat64(8, true);
  if (!Number.isSafeInteger(longitud) || longitud < 8 + CRC_BYTES) return error('Longitud de VMAT inválida.');
  const digest = Buffer.from(body.subarray(16, HEADER_BYTES)).toString('hex');
  const partes: Referencia[] = [];
  let restantes = longitud;
  for (let pos = HEADER_BYTES; pos < body.length; pos += ENTRY_BYTES) {
    const campo = vista.getUint32(pos, true);
    const comprimida = version === VERSION_ZSTD && campo >= PARTE_ZSTD;
    const bytes = comprimida ? campo - PARTE_ZSTD : campo;
    if (bytes === 0 || bytes > MAX_SNAPSHOT_MATTER_PART_BYTES || bytes > restantes)
      return error('Longitud de parte de materia inválida.');
    restantes -= bytes;
    partes.push({ bytes, comprimida, digest: Buffer.from(body.subarray(pos + 4, pos + ENTRY_BYTES)).toString('hex') });
  }
  if (restantes !== 0) return error('Las longitudes de partes no completan el VMAT.');
  return { digest, longitud, partes };
}

/** Serializa el manifiesto VMPT v1 (crudo) o v2 (el bit alto de la longitud marca Zstd). */
function codificarManifiesto({ digest, longitud, partes }: Manifiesto): Uint8Array {
  const body = new Uint8Array(HEADER_BYTES + ENTRY_BYTES * partes.length);
  const vista = new DataView(body.buffer);
  vista.setUint32(0, VMPT, true);
  vista.setUint32(4, partes.some(parte => parte.comprimida) ? VERSION_ZSTD : VERSION_CRUDA, true);
  vista.setFloat64(8, longitud, true);
  body.set(Buffer.from(digest, 'hex'), 16);
  let pos = HEADER_BYTES;
  for (const parte of partes) {
    vista.setUint32(pos, parte.bytes + (parte.comprimida ? PARTE_ZSTD : 0), true);
    body.set(Buffer.from(parte.digest, 'hex'), pos + 4);
    pos += ENTRY_BYTES;
  }
  return body;
}

/** Instalar, escribir, leer y recoger comparten la transacción SQLite del llamador. */
function exigirTransaccion(db: DatabaseSync): void {
  if (!db.isTransaction) throw new Error('Las partes de materia requieren una transacción SQLite.');
}

/** Los slots de Store guardan un VMAT antiguo o un manifiesto. Las partes de todos sus respaldos
 * comparten la misma tabla. El llamador controla la transacción que instala, publica y recolecta. */
export class SnapshotMatterParts {
  constructor(private readonly db: DatabaseSync) {}

  /** Hay tabla `snapshot_matter_parts` en `main`. */
  static installed(db: DatabaseSync): boolean {
    return !!db.prepare("SELECT 1 FROM main.sqlite_schema WHERE type='table' AND name='snapshot_matter_parts'").get();
  }

  /** Crea la tabla STRICT (digesto TEXT, BLOB acotado) dentro de la transacción del llamador. */
  static install(db: DatabaseSync): void {
    exigirTransaccion(db);
    db.exec(`CREATE TABLE IF NOT EXISTS main.snapshot_matter_parts (
      digest TEXT PRIMARY KEY NOT NULL,
      body BLOB NOT NULL CHECK(length(body) BETWEEN 1 AND ${MAX_SNAPSHOT_MATTER_PART_BYTES})
    ) STRICT`);
  }

  /** Contadores acumulados de diagnóstico de la caché de tramos (ver `prepare`). */
  static tramoReuseStats(): { hits: number; misses: number } {
    return { ...tramoStats };
  }

  /** Vacía la caché de tramos: no retiene ningún cuerpo almacenado. La invoca
   * `prepare` cuando una preparación aborta, para no conservar en memoria tramos
   * de un checkpoint que nunca se completó; también queda expuesta para que un
   * anfitrión la llame al cambiar de mundo o de época. */
  static clearTramoCache(): void {
    tramosPrevios = new Map();
  }

  /** La agenda conserva el SHA-256 del VMAT, incluido su CRC32. El vale posee sus bytes hasta write(). */
  static prepare(checkpoint: MateriaCheckpoint, maximo = MAX_SNAPSHOT_MATTER_PART_BYTES): PreparedMatterParts {
    if (!Number.isSafeInteger(maximo) || maximo < 1 || maximo > MAX_SNAPSHOT_MATTER_PART_BYTES)
      throw new RangeError('Límite de bytes por parte de materia inválido.');
    try {
      return SnapshotMatterParts.prepararTramos(checkpoint, maximo);
    } catch (error) {
      // Una preparación abortada no deja tramos retenidos: ni los del checkpoint
      // fallido ni los de la preparación anterior quedan huérfanos en memoria.
      SnapshotMatterParts.clearTramoCache();
      throw error;
    }
  }

  private static prepararTramos(checkpoint: MateriaCheckpoint, maximo: number): PreparedMatterParts {
    const { longitud, tramos } = codificarCheckpointEnTramos(checkpoint, maximo);
    const sha = createHash('sha256');
    const partes: PartePreparada[] = [];
    const siguientes = new Map<string, PartePreparada>();
    let siguientesBytes = 0;
    let bytesAlmacenados = HEADER_BYTES;
    for (const body of tramos) {
      sha.update(body);
      const crudoDigest = checksum(body);
      let parte = tramosPrevios.get(crudoDigest);
      if (parte && parte.bytes === body.byteLength) {
        tramoStats.hits++;
      } else {
        tramoStats.misses++;
        const trama = body.byteLength >= MIN_BYTES_ZSTD ? zstdCompressSync(body, ZSTD_RAPIDO) : null;
        const comprimida = trama !== null && trama.byteLength < body.byteLength;
        // Buffer.slice() comparte memoria. La vista Uint8Array siempre hace una copia al cortar.
        const almacenado = comprimida ? trama : new Uint8Array(body.buffer, body.byteOffset, body.byteLength).slice();
        parte = { body: almacenado, bytes: body.byteLength, comprimida, digest: checksum(almacenado) };
      }
      partes.push(parte);
      if (!siguientes.has(crudoDigest) && siguientesBytes + parte.body.byteLength <= RETENCION_TRAMOS_MAX_BYTES) {
        siguientes.set(crudoDigest, parte);
        siguientesBytes += parte.body.byteLength;
      }
      bytesAlmacenados += ENTRY_BYTES + parte.body.byteLength;
    }
    tramosPrevios = siguientes;
    const preparado = Object.freeze({ [marcaPreparado]: true as const, digest: sha.digest('hex'), longitud, bytesAlmacenados });
    preparados.set(preparado, partes);
    return preparado;
  }

  /** Inserta las partes y devuelve el manifiesto. Un digesto ya retenido debe coincidir con su SHA-256. */
  write(preparado: PreparedMatterParts): Uint8Array {
    exigirTransaccion(this.db);
    const partes = preparados.get(preparado);
    if (!partes) return error('Las partes de materia requieren una preparación válida.');
    const insertar = this.db.prepare('INSERT INTO main.snapshot_matter_parts VALUES (?,?) ON CONFLICT(digest) DO NOTHING');
    // Compara el cuerpo retenido en SQLite para evitar reconstruir otro Buffer en JS.
    const igual = this.db.prepare('SELECT body = ? AS igual FROM main.snapshot_matter_parts WHERE digest=?');
    for (const { body, digest } of partes) {
      if (insertar.run(digest, body).changes === 0 && igual.get(body, digest)?.igual !== 1)
        return error('La parte de materia retenida no coincide con su SHA-256.');
    }
    return codificarManifiesto({ ...preparado, partes });
  }

  /** Digestos de un manifiesto. Un VMAT antiguo, o `null`, no referencia partes. */
  static references(body: Uint8Array | null): string[] {
    const manifiesto = body === null ? null : leerManifiesto(body);
    return manifiesto?.partes.map(parte => parte.digest) ?? [];
  }

  /** Recibe todos los cuerpos retenidos después de rotar slots, incluidos los respaldos profundos. */
  collect(bodies: Iterable<Uint8Array | null>): void {
    exigirTransaccion(this.db);
    const retenidos = new Set<string>();
    for (const body of bodies) for (const digest of SnapshotMatterParts.references(body)) retenidos.add(digest);
    const borrar = this.db.prepare('DELETE FROM main.snapshot_matter_parts WHERE digest=?');
    for (const { digest } of this.db.prepare('SELECT digest FROM main.snapshot_matter_parts').all() as { digest: string }[])
      if (!retenidos.has(digest)) borrar.run(digest);
  }

  /** El decodificador agota las partes en la misma transacción y valida estructura, CRC y balance. */
  decode(body: Uint8Array | null, sustancia: (id: number, registro: Uint8Array) => Readonly<Sustancia>):
    { materia: MateriaCheckpoint | null; digest: string | null } {
    exigirTransaccion(this.db);
    if (body === null) return { materia: null, digest: null };
    const manifiesto = leerManifiesto(body);
    if (!manifiesto) return { materia: decodificarCheckpoint(body, sustancia), digest: checksum(body) };
    const materia = decodificarCheckpointEnTramos(this.partesVerificadas(manifiesto), sustancia);
    return { materia, digest: manifiesto.digest };
  }

  /** Para cotejar cuerpos retenidos en la transacción de escritura sin ensamblar la carga útil. */
  verify(body: Uint8Array | null): string | null {
    exigirTransaccion(this.db);
    if (body === null) return null;
    const manifiesto = leerManifiesto(body);
    return manifiesto ? this.verificarManifiesto(manifiesto) : checksum(body);
  }

  /** Lee cada parte, comprueba longitud y SHA-256, descomprime Zstd y sella el VMAT crudo. */
  private *partesVerificadas(manifiesto: Manifiesto): IterableIterator<Uint8Array> {
    if (!SnapshotMatterParts.installed(this.db))
      return error('Falta la tabla de partes de materia.');
    const leer = this.db.prepare('SELECT body FROM main.snapshot_matter_parts WHERE digest=?');
    const sha = createHash('sha256');
    for (const [indice, parte] of manifiesto.partes.entries()) {
      const fila = leer.get(parte.digest);
      if (!fila) return error(`Falta la parte de materia ${indice}.`);
      const body = fila.body;
      if (!(body instanceof Uint8Array) || (parte.comprimida ? body.byteLength >= parte.bytes : body.byteLength !== parte.bytes)
        || checksum(body) !== parte.digest)
        return error(`La parte de materia ${indice} no coincide con su longitud o SHA-256.`);
      let bytes = body;
      if (parte.comprimida) {
        try {
          bytes = zstdDecompressSync(body, {
            chunkSize: Math.min(128 * 1024, Math.max(zstd.Z_MIN_CHUNK, parte.bytes)),
            maxOutputLength: parte.bytes,
            params: VENTANA_ZSTD,
          });
        } catch {
          return error(`La parte de materia ${indice} contiene una trama Zstd inválida.`);
        }
        if (bytes.byteLength !== parte.bytes) return error(`La parte de materia ${indice} no coincide con la longitud declarada.`);
      }
      sha.update(bytes);
      yield bytes;
    }
    if (sha.digest('hex') !== manifiesto.digest) return error('Las partes no coinciden con el SHA-256 del VMAT.');
  }

  /** Recorre las partes y exige cabecera VMAT v1 y CRC32, sin devolver la carga útil. */
  private verificarManifiesto(manifiesto: Manifiesto): string {
    const cabecera = new Uint8Array(8);
    const sello = new Uint8Array(CRC_BYTES);
    const finCrc = manifiesto.longitud - sello.length;
    let pos = 0, crc = 0;
    for (const bytes of this.partesVerificadas(manifiesto)) {
      if (pos < cabecera.length) cabecera.set(bytes.subarray(0, cabecera.length - pos), pos);
      const nCrc = Math.max(0, Math.min(bytes.length, finCrc - pos));
      if (nCrc > 0) crc = crc32(bytes.subarray(0, nCrc), crc);
      if (nCrc < bytes.length) sello.set(bytes.subarray(nCrc), pos + nCrc - finCrc);
      pos += bytes.length;
    }
    const formato = new DataView(cabecera.buffer);
    if (formato.getUint32(0, true) !== VMAT || formato.getUint32(4, true) !== VERSION_VMAT)
      return error('El encabezado VMAT de las partes de materia es desconocido.');
    if (crc !== new DataView(sello.buffer).getUint32(0, true)) return error('Las partes no coinciden con el CRC32 del VMAT.');
    return manifiesto.digest;
  }
}
