/**
 * Identidad `world-instance-id` en `main.metadata`. Se comprueba antes de rotar snapshots de recuperación
 * y se escribe una sola vez, en la base con escritura, después de validar y guardar el mundo.
 */
import { randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { validWorldInstanceId } from '../shared/world-instance.js';

/** Comprueba la procedencia ya guardada antes de que el arranque pueda rotar los snapshots de recuperación. */
export function readWorldInstance(db: DatabaseSync): string | null {
  const row = db.prepare('SELECT value FROM main.metadata WHERE key=?').get('world-instance-id') as { value: unknown } | undefined;
  if (row && !validWorldInstanceId(row.value)) throw new Error('Invalid world instance identity. Explicit recovery required.');
  return row ? row.value as string : null;
}

/** Quien llama sostiene la transacción de escritura. */
export function writeWorldInstance(db: DatabaseSync): { instanceId: string; changes: number } {
  const existing = readWorldInstance(db);
  if (existing) return { instanceId: existing, changes: 0 };
  const instanceId = randomUUID();
  const inserted = db.prepare('INSERT INTO main.metadata(key,value) VALUES(?,?)').run('world-instance-id', instanceId);
  return { instanceId, changes: Number(inserted.changes) };
}

/** Solo en el almacén de la app con escritura, después de que su mundo se haya validado y guardado.
 * Los backups y la recuperación conservan la metadata; una base nueva recibe un id distinto. */
export function ensureWorldInstance(db: DatabaseSync): string {
  db.exec('BEGIN IMMEDIATE');
  try {
    const { instanceId } = writeWorldInstance(db);
    db.exec('COMMIT');
    return instanceId;
  } catch (error) {
    if (db.isTransaction) db.exec('ROLLBACK');
    throw error;
  }
}
