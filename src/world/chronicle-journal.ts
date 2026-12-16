/**
 * Diario de la crónica: contrapresión sobre lo no confirmado, nunca un truncado silencioso.
 * El sello durable es un digesto SHA-256 del prefijo confirmado, en el orden de emisión.
 */
import { createHash } from 'node:crypto';
import type { ChronicleEvent } from '../shared/types.js';
import { MAX_COORDINATE } from './terrain.js';
import { POPULATION_HARD_LIMIT } from '../shared/life.js';

/**
 * Contrapresión sobre observaciones sin confirmar: nunca un truncado silencioso del historial.
 * `chronicleJournalNearCapacity` es el arreglo de verdad (el anfitrión confirma antes); esta constante
 * es solo el tope de último recurso. Va ligada a `POPULATION_HARD_LIMIT`, como `MAX_CHRONICLE_ACTORS`,
 * a la mitad, y así conserva la razón 2:1 de este diario frente al de tecnología.
 */
export const MAX_PENDING_CHRONICLE_EVENTS = POPULATION_HARD_LIMIT / 2;
/** A partir de aquí (tres cuartos del tope) el anfitrión debe confirmar ya, sin esperar su cadencia. */
export const CHRONICLE_JOURNAL_COMMIT_THRESHOLD = Math.floor(MAX_PENDING_CHRONICLE_EVENTS * 0.75);
/** Digesto de 64 ceros: aún no hay ningún evento confirmado. */
export const EMPTY_CHRONICLE_DIGEST = '0'.repeat(64);
/** Cobertura del diario: sello del prefijo confirmado y eventos que todavía no son duraderos. */
export interface ChronicleJournal {
  version: 1;
  startsAfter: number;
  committedThrough: number;
  committedDigest: string;
  pending: ChronicleEvent[];
}
/** Anfitrión del diario: tick, contador, eventos visibles y el diario si ya está abierto. */
export interface ChronicleHost {
  tick: number; eventCounter: number; events: ChronicleEvent[]; chronicleJournal?: ChronicleJournal;
}
const integer = (n: unknown): n is number => typeof n === 'number' && Number.isSafeInteger(n) && n >= 0;
/** Un evento puede listar a todos los habitantes vivos (p. ej. `community`): espeja el tope anticorrupción de `assertWorld` (ruling R17). Ya no limita el mundo. */
const MAX_CHRONICLE_ACTORS = POPULATION_HARD_LIMIT;

/** Serie positiva de un id `eN`, o `null` si la identidad no es serial. */
export function chronicleSerial(id: string): number | null {
  if (typeof id !== 'string' || !/^e[1-9]\d*$/.test(id)) return null;
  const serial = Number(id.slice(1)); return integer(serial) ? serial : null;
}
/** Aborta: un diario inválido exige recuperación explícita, no un arreglo en silencio. */
export function chronicleFailure(reason: string): never { throw new Error(`Chronicle journal ${reason}. Explicit recovery required.`); }
/** Rechaza un evento mal formado o cuyo lugar de muerte no coincide con el suyo. */
export function assertChronicleEvent(value: unknown, tick: number): asserts value is ChronicleEvent {
  if (!value || typeof value !== 'object' || Array.isArray(value)) chronicleFailure('invalid event');
  const event = value as ChronicleEvent;
  const text = (v: unknown, max = 2000): v is string => typeof v === 'string' && v.length <= max;
  const coordinate = (v: unknown) => typeof v === 'number' && Number.isSafeInteger(v) && v >= -MAX_COORDINATE && v < MAX_COORDINATE;
  // FR-006: `death` is optional (older archived events have none) but, when present, must be a
  // well-formed place+history record on a 'death' event, matching the event's own x/y exactly.
  const death = event.death as Record<string, unknown> | undefined;
  const deathOk = death === undefined || (event.kind === 'death' && typeof death === 'object' && death !== null && !Array.isArray(death)
    && Object.keys(death).sort().join(',') === 'cause,previous,tick,x,y' && text(death.cause, 50) && integer(death.tick) && death.tick <= tick
    && death.x === event.x && death.y === event.y && coordinate(death.x) && coordinate(death.y)
    && Array.isArray(death.previous) && death.previous.length <= 3 && death.previous.every(p => text(p)));
  if (Object.keys(event).some(key => !['id','tick','kind','actors','text','cause','x','y','source','death'].includes(key))
    || !text(event.id,100) || !integer(event.tick) || event.tick > tick
    || !['ecology','meeting','care','learning','adaptation','memory','gesture','pause','discovery','settlement','cooperation','birth','community','conflict','animal','invention','death'].includes(event.kind)
    || !Array.isArray(event.actors) || event.actors.length > MAX_CHRONICLE_ACTORS || !Array.from(event.actors).every(id => text(id,100))
    || !text(event.text) || !text(event.cause) || !['simulation','sample','approved'].includes(event.source)
    || (event.x !== undefined && !coordinate(event.x)) || (event.y !== undefined && !coordinate(event.y)) || !deathOk) chronicleFailure('invalid event');
}
/** Cobertura, secuencia pendiente y acuerdo entre eventos visibles y la cola. */
export function assertChronicleJournal(world: ChronicleHost): void {
  const journal = world.chronicleJournal;
  if (journal === undefined) return;
  if (!journal || typeof journal !== 'object' || Array.isArray(journal)
    || Object.keys(journal).sort().join(',') !== 'committedDigest,committedThrough,pending,startsAfter,version'
    || journal.version !== 1 || !integer(world.eventCounter) || !integer(world.tick)
    || !integer(journal.startsAfter) || !integer(journal.committedThrough)
    || journal.startsAfter > journal.committedThrough || journal.committedThrough > world.eventCounter
    || typeof journal.committedDigest !== 'string' || !/^[0-9a-f]{64}$/.test(journal.committedDigest)
    || journal.startsAfter === journal.committedThrough && journal.committedDigest !== EMPTY_CHRONICLE_DIGEST
    || !Array.isArray(journal.pending) || journal.pending.length > MAX_PENDING_CHRONICLE_EVENTS
    || journal.pending.length !== world.eventCounter - journal.committedThrough) chronicleFailure('invalid coverage');
  let tick = 0;
  for (let index = 0; index < journal.pending.length; index++) {
    const event = journal.pending[index]!; assertChronicleEvent(event, world.tick);
    if (chronicleSerial(event.id) !== journal.committedThrough + index + 1 || event.tick < tick) chronicleFailure('pending sequence has a gap');
    tick = event.tick;
  }
  let lastSerial = 0;
  for (const event of world.events) {
    assertChronicleEvent(event, world.tick);
    const serial = chronicleSerial(event.id);
    if (serial === null) continue; // Startup pause receipts have their own non-serial identity.
    if (serial <= lastSerial || serial > world.eventCounter) chronicleFailure('visible sequence is invalid');
    lastSerial = serial;
    if (serial > journal.committedThrough && JSON.stringify(journal.pending[serial - journal.committedThrough - 1]) !== JSON.stringify(event)) chronicleFailure('visible event disagrees with pending event');
    if (serial === journal.committedThrough && journal.pending.length && journal.pending[0]!.tick < event.tick) chronicleFailure('pending timeline regresses');
  }
}
/** Earlier receipts remain unverified; an old gap is never reconstructed or certified. */
export function enableChronicleJournal(world: ChronicleHost): void {
  if (world.chronicleJournal === undefined) {
    if (!integer(world.eventCounter)) chronicleFailure('invalid opening counter');
    world.chronicleJournal = { version: 1, startsAfter: world.eventCounter,
      committedThrough: world.eventCounter, committedDigest: EMPTY_CHRONICLE_DIGEST, pending: [] };
  }
  assertChronicleJournal(world);
}

/** Eventos aún no confirmados; cero si el diario no está abierto. */
export function chronicleJournalPendingCount(world: ChronicleHost): number {
  return world.chronicleJournal?.pending.length ?? 0;
}

/** True once the pending queue is close enough to `MAX_PENDING_CHRONICLE_EVENTS` that the host
 * advancing the simulation should commit NOW instead of waiting for its usual cadence
 * (`persistencia.cadaTicks`). Mirrors `technologyJournalNearCapacity` in `technology-journal.ts`. */
export function chronicleJournalNearCapacity(world: ChronicleHost): boolean {
  return chronicleJournalPendingCount(world) >= CHRONICLE_JOURNAL_COMMIT_THRESHOLD;
}

/** Same event and field order as the original emitter; admission precedes every mutation. */
export function recordChronicleEvent(world: ChronicleHost, input: Omit<ChronicleEvent,'id'|'tick'>): ChronicleEvent {
  if (world.chronicleJournal === undefined) enableChronicleJournal(world);
  const journal = world.chronicleJournal!;
  if (journal.pending.length >= MAX_PENDING_CHRONICLE_EVENTS) throw new Error('Chronicle journal is full; commit before advancing the simulation.');
  if (!integer(world.eventCounter + 1) || journal.committedThrough + journal.pending.length !== world.eventCounter) chronicleFailure('invalid append boundary');
  const event = { ...input, id: `e${world.eventCounter + 1}`, tick: world.tick };
  assertChronicleEvent(event, world.tick);
  journal.pending.push(event); world.eventCounter++;
  return event;
}
/** Instantánea de confirmación: la cola queda vacía y el digesto es el que trae el anfitrión. */
export function chronicleForCommit(world: ChronicleHost, digest: string): ChronicleJournal {
  assertChronicleJournal(world);
  return { version: 1, startsAfter: world.chronicleJournal!.startsAfter,
    committedThrough: world.eventCounter, committedDigest: digest, pending: [] };
}

/** Avanza el sello durable sobre un prefijo exacto, en el orden del diario. */
export function digestCronicaHasta(digest: string, prefijo: readonly ChronicleEvent[]): string {
  for (const event of prefijo) digest = createHash('sha256').update(`${digest}\n${JSON.stringify(event)}`).digest('hex');
  return digest;
}
