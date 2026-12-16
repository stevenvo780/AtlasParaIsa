/** Cliente de conexión: cinta, reconexión, cámara y gestos, y el tope de `intervaloMs` que el servidor aplica a cada suscriptor. */
import test, { type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createServer } from 'node:net';
import { once } from 'node:events';
import { WebSocket as NodeWebSocket } from 'ws';
import { Connection, type ConnectionStatus } from '../src/client/connection.js';
import { PROTOCOL_VERSION, type Gesture, type ServerMessage, type TechnologyRecipe, type WorldView } from '../src/shared/types.js';
import { Store } from '../src/server/store.js';
import { createApp } from '../src/server/app.js';
import { barreraWs } from './lib/net.js';

class BrowserSocket {
  static readonly OPEN = 1;
  static instances: BrowserSocket[] = [];
  readyState = 0;
  onopen: (() => void) | null = null;
  onmessage: ((event: { data: string }) => void) | null = null;
  onclose: ((event: { code: number }) => void) | null = null;
  onerror: (() => void) | null = null;
  sent: string[] = [];
  constructor(readonly url = '') { BrowserSocket.instances.push(this); }
  open(): void { this.readyState = 1; this.onopen?.(); }
  send(value: string): void { this.sent.push(value); }
  message(message: ServerMessage): void { this.onmessage?.({ data: JSON.stringify(message) }); }
  close(code = 1006): void { this.readyState = 3; this.onclose?.({ code }); }
}

function view(sequence: number): WorldView {
  return { version: PROTOCOL_VERSION, sequence, tick: sequence, day: 1, phase: 'day', weather: 'clear', width: 40, height: 28, tiles: [], people: [], places: [], events: [], memories: [] };
}
const flush = async (): Promise<void> => { for (let i = 0; i < 20; i++) await Promise.resolve(); };
const gesture: Gesture = { id: 'request-stays-the-same', kind: 'plant', x: 2, y: 3 };

function harness(t: TestContext, snapshots: WorldView[], rejectHttp = false, httpResponse?: (input: Gesture) => Promise<Response>) {
  const originalFetch = globalThis.fetch;
  const originalSocket = globalThis.WebSocket;
  const originalLocation = Object.getOwnPropertyDescriptor(globalThis, 'location');
  const originalWindow = Object.getOwnPropertyDescriptor(globalThis, 'window');
  const browserEvents = new EventTarget();
  BrowserSocket.instances = [];
  const worlds: WorldView[] = [], errors: string[] = [], pending: boolean[] = [], posted: Gesture[] = [];
  const statuses: ConnectionStatus[] = [];
  const worldQueries: string[] = [];
  let expired = false;
  Object.defineProperty(globalThis, 'location', { configurable: true, value: { protocol: 'http:', host: 'example.test' } });
  Object.defineProperty(globalThis, 'window', { configurable: true, value: browserEvents });
  globalThis.WebSocket = BrowserSocket as unknown as typeof WebSocket;
  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    if (typeof input === 'string' && input.split('?')[0] === '/api/world') { worldQueries.push(input); return Response.json(snapshots.shift() ?? view(40)); }
    if (input === '/api/gesture') {
      const postedGesture = JSON.parse(String(init?.body)) as Gesture;
      posted.push(postedGesture);
      if (httpResponse) return httpResponse(postedGesture);
      return rejectHttp ? Response.json({ error: 'Objetivo inválido.' }, { status: 422 }) : Response.json({ ...gesture, accepted: true, tick: 41, order: 1, message: 'Semilla guardada.' });
    }
    throw new Error(`Unexpected route ${String(input)}`);
  }) as typeof fetch;
  const recipes: { id: string; recipe: TechnologyRecipe | null }[] = [];
  const connection = new Connection({ world: world => worlds.push(world), result: () => {}, status: value => statuses.push(value), error: message => errors.push(message), expired: () => { expired = true; }, pending: value => pending.push(value), recipe: (id, recipe) => recipes.push({ id, recipe }) });
  t.after(() => {
    connection.stop(); globalThis.fetch = originalFetch; globalThis.WebSocket = originalSocket;
    if (originalLocation) Object.defineProperty(globalThis, 'location', originalLocation);
    else Reflect.deleteProperty(globalThis, 'location');
    if (originalWindow) Object.defineProperty(globalThis, 'window', originalWindow);
    else Reflect.deleteProperty(globalThis, 'window');
  });
  return { connection, worlds, errors, pending, posted, statuses, browserEvents, worldQueries, recipes, expired: () => expired };
}

test('existing tape mode does not download the live HTTP snapshot', async t => {
  const h = harness(t, [view(100)]);
  h.connection.setTapeMode(true);
  h.connection.start(); await flush();
  const socket = BrowserSocket.instances[0]!; socket.open();
  assert.deepEqual(h.worldQueries, []);
  socket.message({ type: 'state', world: view(100) });
  assert.equal(h.worlds.length, 0);
  assert.deepEqual(socket.sent.map(value => JSON.parse(value)), [{ type: 'suscripcion', intervaloMs: 3_600_000 }, { type: 'ack', sequence: 100 }]);
  h.connection.setTapeMode(false); await flush();
  BrowserSocket.instances[1]!.open();
  assert.equal(h.worldQueries.length, 1);
  assert.equal(h.worlds[0]!.sequence, 100);
});

test('tape mode retains the newest camera and cadence for the live connection', async t => {
  const h = harness(t, [view(100)]);
  t.mock.timers.enable({ apis: ['setTimeout'] });
  h.connection.start(); await flush();
  const socket = BrowserSocket.instances[0]!; socket.open();
  h.connection.setViewport({ x: 5, y: 0, width: 32, height: 16 });
  h.connection.setTapeMode(true);
  h.connection.setViewport({ x: 9, y: 4, width: 40, height: 20 });
  h.connection.suscribir(5000);
  t.mock.timers.tick(200);
  assert.deepEqual(socket.sent.map(value => JSON.parse(value)), [{ type: 'suscripcion', intervaloMs: 3_600_000 }]);
  h.connection.setTapeMode(false);
  const viewport = { x: 9, y: 4, width: 40, height: 20 };
  assert.deepEqual(socket.sent.slice(1).map(value => JSON.parse(value)), [
    { type: 'suscripcion', intervaloMs: 5000 }, { type: 'viewport', viewport }, { type: 'resync', viewport },
  ]);
});

test('same-sequence pause is shown while older state is discarded, including version negotiation', async t => {
  const h = harness(t, [view(100)]);
  h.connection.start(); await flush();
  const socket = BrowserSocket.instances[0]!; socket.open();
  socket.message({ type: 'state', world: { ...view(100), paused: true, pauseReason: 'No se pudo guardar.' } });
  socket.message({ type: 'state', world: view(99) });
  assert.equal(h.worlds.length, 2);
  assert.equal(h.worlds.at(-1)?.paused, true);
  socket.message({ type: 'state', world: { ...view(100), version: PROTOCOL_VERSION + 1, paused: true, pauseReason: 'No se pudo guardar.' } });
  assert.match(h.errors[0]!, /actualices la página/);
  assert.equal(socket.readyState, 3);
});

for (const incompatible of [PROTOCOL_VERSION - 1, PROTOCOL_VERSION + 1]) {
  test(`client accepts the current projection and rejects incompatible protocol ${incompatible}`, async t => {
    const h = harness(t, [view(100)]);
    h.connection.start(); await flush();
    const socket = BrowserSocket.instances[0]!; socket.open();
    assert.equal(h.worlds[0]!.version, PROTOCOL_VERSION);
    socket.message({ type: 'state', world: { ...view(101), version: incompatible } });
    assert.equal(h.worlds.length, 1); assert.match(h.errors[0]!, /actualices la página/);
    assert.equal(socket.readyState, 3);
  });
}

test('authoritative reconnect can recover a lower sequence and discard older messages thereafter', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const h = harness(t, [view(100), view(40)]);
  h.connection.start(); await flush();
  BrowserSocket.instances[0]!.open(); BrowserSocket.instances[0]!.close();
  t.mock.timers.tick(1000); await flush();
  const second = BrowserSocket.instances[1]!; second.open();
  second.message({ type: 'state', world: view(39) });
  second.message({ type: 'state', world: view(41) });
  assert.deepEqual(h.worlds.map(world => world.sequence), [100, 40, 41]);
});

test('HTTP fallback preserves the input ID and terminal rejection unlocks the next input', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const h = harness(t, [view(40)], true);
  h.connection.start(); await flush();
  BrowserSocket.instances[0]!.open();
  assert.equal(h.connection.send(gesture), true);
  assert.deepEqual(h.pending, [true]);
  t.mock.timers.tick(6000); await flush();
  assert.deepEqual(h.posted, [gesture]);
  assert.deepEqual(h.pending, [true, false]);
  assert.match(h.errors[0]!, /Objetivo inválido/);
  assert.equal(h.connection.send({ ...gesture, id: 'new-request' }), true);
});

test('session revocation close 4001 removes private session', async t => {
  const h = harness(t, [view(100)]);
  h.connection.start(); await flush();
  BrowserSocket.instances[0]!.open(); BrowserSocket.instances[0]!.close(4001);
  assert.equal(h.expired(), true);
  assert.equal(h.connection.send(gesture), false);
});

test('browser offline is immediate; online resends the original pending input once', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const h = harness(t, [view(40), view(42)]);
  h.connection.start(); await flush(); BrowserSocket.instances[0]!.open();
  h.connection.send(gesture);
  h.browserEvents.dispatchEvent(new Event('offline'));
  assert.equal(h.statuses.at(-1), 'offline');
  assert.equal(h.connection.send({ ...gesture, id: 'other' }), false);
  t.mock.timers.tick(7000); await flush();
  assert.equal(h.posted.length, 0, 'No HTTP fallback attempts while the browser is offline.');
  h.browserEvents.dispatchEvent(new Event('online')); await flush();
  BrowserSocket.instances[1]!.open();
  assert.equal(h.statuses.at(-1), 'live');
  assert.deepEqual(BrowserSocket.instances[1]!.sent.map(value => JSON.parse(value).gesture), [gesture]);
});

test('a silent connection stops claiming live after eight seconds', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const h = harness(t, [view(40)]);
  h.connection.start(); await flush(); BrowserSocket.instances[0]!.open();
  t.mock.timers.tick(8000); await flush();
  assert.equal(h.statuses.at(-1), 'offline');
  assert.equal(BrowserSocket.instances[0]!.readyState, 3);
  assert.equal(h.connection.send(gesture), false);
});

test('a state in chunks is rebuilt once and acknowledged; any frame keeps the connection live', async t => {
  // Contrapresión (/ws?ack=1): por un enlace lento un `state` entero puede tardar más de 8 s; sus
  // trozos y los latidos del servidor prueban que la conexión vive, y el acuse libera el siguiente.
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const h = harness(t, [view(40)]);
  h.connection.start(); await flush();
  const socket = BrowserSocket.instances[0]!; socket.open();
  assert.equal(new URL(socket.url).searchParams.get('ack'), '1');
  const text = JSON.stringify({ type: 'state', world: view(41) } satisfies ServerMessage);
  const partes = [text.slice(0, 10), text.slice(10, 50), text.slice(50)];
  socket.message({ type: 'trozos', partes: partes.length });
  for (const parte of partes) {
    t.mock.timers.tick(7000); await flush(); // cada trozo llega a los 7 s del anterior: nunca 8 s de silencio
    assert.equal(h.statuses.at(-1), 'live');
    socket.onmessage?.({ data: parte });
  }
  assert.deepEqual(h.worlds.map(world => world.sequence), [40, 41], 'the state is delivered once, whole');
  assert.deepEqual(socket.sent.map(value => JSON.parse(value)), [{ type: 'ack', sequence: 41 }]);
  for (let n = 0; n < 3; n++) { t.mock.timers.tick(5000); await flush(); socket.message({ type: 'latido' }); }
  assert.equal(h.statuses.at(-1), 'live', 'heartbeats every 5 s keep it live for 15 s without a state');
  assert.deepEqual(h.worlds.map(world => world.sequence), [40, 41], 'a heartbeat is not a world');
  t.mock.timers.tick(8000); await flush();
  assert.equal(h.statuses.at(-1), 'offline', 'eight seconds without any frame is still silence');
});

for (const staleResponse of ['conflict', 'network-error'] as const) {
  test(`late HTTP ${staleResponse} for confirmed A cannot erase pending B`, async t => {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    let resolveA!: (response: Response) => void;
    let rejectA!: (error: Error) => void;
    const pendingResponse = new Promise<Response>((resolve, reject) => { resolveA = resolve; rejectA = reject; });
    const h = harness(t, [view(40), view(41)], false, () => pendingResponse);
    h.connection.start(); await flush();
    const first = BrowserSocket.instances[0]!; first.open();
    h.connection.send(gesture);
    t.mock.timers.tick(6000); await flush();
    assert.deepEqual(h.posted, [gesture]);
    first.message({ type: 'result', result: { id: gesture.id, accepted: true, tick: 40, order: 0, message: 'A confirmado.' } });
    const secondGesture = { ...gesture, id: 'pending-B' };
    assert.equal(h.connection.send(secondGesture), true);
    if (staleResponse === 'conflict') resolveA(Response.json({ error: 'Respuesta tardía de A.' }, { status: 409 }));
    else rejectA(new Error('The old request lost its connection.'));
    await flush();
    assert.deepEqual(h.pending, [true, false, true], 'B must remain pending after the stale response.');
    assert.deepEqual(h.errors, [], 'A must not replace B status with a stale error.');
    assert.equal(h.connection.send({ ...gesture, id: 'C' }), false);
    first.close(); t.mock.timers.tick(1000); await flush();
    const second = BrowserSocket.instances[1]!; second.open();
    assert.deepEqual(second.sent.map(value => JSON.parse(value).gesture), [secondGesture], 'B must retain its original ID across reconnect.');
  });
}

test('an unanswered WebSocket handshake times out and reconnects', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const h = harness(t, [view(40), view(41)]);
  h.connection.start(); await flush();
  assert.equal(BrowserSocket.instances[0]!.readyState, 0);
  t.mock.timers.tick(8000); await flush();
  assert.equal(BrowserSocket.instances[0]!.readyState, 3);
  assert.equal(h.statuses.at(-1), 'offline');
  t.mock.timers.tick(1000); await flush();
  assert.equal(BrowserSocket.instances.length, 2);
  BrowserSocket.instances[1]!.open();
  assert.equal(h.statuses.at(-1), 'live');
});

test('HTTP for confirmed A cannot block the fallback for a newer pending B', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  let resolveA!: (response: Response) => void;
  const delayedA = new Promise<Response>(resolve => { resolveA = resolve; });
  const secondGesture = { ...gesture, id: 'B-needs-http' };
  const h = harness(t, [view(40)], false, async input => input.id === gesture.id ? delayedA : Response.json({ id: input.id, accepted: true, tick: 42, order: 0, message: 'B confirmado.' }));
  h.connection.start(); await flush();
  const socket = BrowserSocket.instances[0]!; socket.open();
  h.connection.send(gesture);
  t.mock.timers.tick(6000); await flush();
  socket.message({ type: 'result', result: { id: gesture.id, accepted: true, tick: 40, order: 0, message: 'A confirmado.' } });
  h.connection.send(secondGesture);
  t.mock.timers.tick(6000); await flush();
  assert.deepEqual(h.posted.map(input => input.id), [gesture.id, secondGesture.id]);
  assert.deepEqual(h.pending, [true, false, true, false]);
  resolveA(Response.json({ error: 'A ya estaba confirmado.' }, { status: 409 })); await flush();
  assert.deepEqual(h.errors, []);
});

test('camera requests debounce to the latest bounded absolute viewport and persist on reconnect', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const h = harness(t, [view(40), { ...view(41), originX: -81, originY: 206, width: 96, height: 64 }]);
  h.connection.start(); await flush(); const first = BrowserSocket.instances[0]!; first.open();
  h.connection.setViewport({ x: -5, y: 90, width: 50, height: 40 });
  h.connection.setViewport({ x: -80.2, y: 206.9, width: 500, height: 200 });
  t.mock.timers.tick(149); assert.equal(first.sent.length, 0);
  t.mock.timers.tick(1);
  const expected = { x: -81, y: 206, width: 96, height: 64 };
  assert.deepEqual(first.sent.map(value => JSON.parse(value)), [{ type: 'viewport', viewport: expected }]);
  first.close(); t.mock.timers.tick(1000); await flush(); BrowserSocket.instances[1]!.open();
  const query = new URL(h.worldQueries[1]!, 'http://example.test').searchParams;
  assert.deepEqual(Object.fromEntries(query), { x: '-81', y: '206', width: '96', height: '64' });
  // The reconnecting socket carries the camera in its URL (its first state is already this view), so
  // it is not requested again on open; the first socket, opened before any camera, carried none.
  assert.deepEqual(Object.fromEntries(new URL(first.url).searchParams), { ack: '1' });
  assert.deepEqual(Object.fromEntries(new URL(BrowserSocket.instances[1]!.url).searchParams), { ack: '1', x: '-81', y: '206', width: '96', height: '64' });
  assert.deepEqual(BrowserSocket.instances[1]!.sent, []);
});

test('changing the visible region at the same world tick updates the landscape without accepting old ticks', async t => {
  const h = harness(t, [view(40)]); h.connection.start(); await flush(); const socket = BrowserSocket.instances[0]!; socket.open();
  socket.message({ type: 'state', world: { ...view(40), originX: -80, originY: 110 } });
  socket.message({ type: 'state', world: { ...view(40), originX: -80, originY: 110 } });
  socket.message({ type: 'state', world: { ...view(39), originX: -90, originY: 120 } });
  assert.equal(h.worlds.length, 2); assert.equal(h.worlds[1]!.originX, -80); assert.equal(h.worlds[1]!.originY, 110);
});

test('a procedure detail is asked once per socket, answered to its own id, and never confused with a gesture', async t => {
  const h = harness(t, [view(40)]); h.connection.start(); await flush();
  const socket = BrowserSocket.instances[0]!; socket.open();
  assert.equal(h.connection.requestRecipe('recipe-12'), true);
  assert.equal(h.connection.requestRecipe('recipe-12'), false, 'the same question is not repeated while it waits');
  for (const invalid of ['', 'recipe-0', 'recipe-x', '../recipe-1', 'recipe-1 ']) assert.equal(h.connection.requestRecipe(invalid), false, invalid);
  assert.deepEqual(socket.sent.map(value => JSON.parse(value)), [{ type: 'recipe', id: 'recipe-12' }]);
  const recipe = { id: 'recipe-12', name: 'form 12', generation: 1, program: { inputs: [], steps: [] }, signature: 'x', parents: [],
    inventorId: 's', tick: 4, x: 1, y: 2, novelty: 'program', capacities: {}, uses: 0, utility: 0, manufactured: 1 } as unknown as TechnologyRecipe;
  socket.message({ type: 'recipe', id: 'recipe-12', recipe });
  socket.message({ type: 'recipe', id: 'recipe-99', recipe: null });
  assert.deepEqual(h.recipes.map(entry => [entry.id, entry.recipe?.name ?? null]), [['recipe-12', 'form 12'], ['recipe-99', null]]);
  assert.equal(h.worlds.length, 1, 'an answered query is not a new state');
  assert.deepEqual(h.errors, []);
  assert.equal(h.connection.requestRecipe('recipe-12'), true, 'once answered the question can be asked again');
});

test('a question asked to a socket that died does not silence the next one', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const h = harness(t, [view(40), view(41)]); h.connection.start(); await flush();
  const first = BrowserSocket.instances[0]!; first.open();
  assert.equal(h.connection.requestRecipe('recipe-7'), true);
  first.close(); t.mock.timers.tick(1000); await flush();
  const second = BrowserSocket.instances[1]!; second.open();
  assert.equal(h.connection.requestRecipe('recipe-7'), true);
  assert.deepEqual(second.sent.map(value => JSON.parse(value)), [{ type: 'recipe', id: 'recipe-7' }]);
});

/* ------------------------------------------------------------------ *
 * T024 (P1, modo ligero móvil): el servidor honra `{type:'suscripcion',
 * intervaloMs}` por cliente. `Connection` (propiedad de T020) todavía no
 * expone un envío genérico para mandar este mensaje desde el cliente real
 * (ver TODO en src/client/game.ts); el contrato de red se prueba aquí
 * directamente contra el servidor real con un WebSocket crudo (`ws`).
 * ------------------------------------------------------------------ */

async function freePort(): Promise<number> {
  const probe = createServer(); probe.listen(0, '127.0.0.1'); await once(probe, 'listening');
  const port = (probe.address() as { port: number }).port;
  await new Promise<void>(resolve => probe.close(() => resolve())); return port;
}

async function subscriptionFixture(t: TestContext) {
  const dir = mkdtempSync(join(tmpdir(), 'carta-suscripcion-'));
  const store = new Store(join(dir, 'world.sqlite'));
  const port = await freePort();
  const origin = `http://127.0.0.1:${port}`;
  const password = 'synthetic-subscription-password-only';
  const app = createApp({ store, password, origin, manual: true, seed: 7 });
  app.server.listen(port, '127.0.0.1'); await once(app.server, 'listening');
  t.after(async () => { await app.close(); store.close(); rmSync(dir, { recursive: true, force: true }); });
  async function connect(): Promise<{ socket: NodeWebSocket; states: WorldView[] }> {
    const login = await fetch(origin + '/api/login', { method: 'POST', headers: { Origin: origin, 'Content-Type': 'application/json' }, body: JSON.stringify({ password }) });
    const cookie = login.headers.get('set-cookie')!.split(';')[0];
    const socket = new NodeWebSocket(origin.replace('http:', 'ws:') + '/ws', { headers: { Origin: origin, Cookie: cookie } });
    const states: WorldView[] = [];
    socket.on('message', data => { const message = JSON.parse(data.toString()) as ServerMessage; if (message.type === 'state') states.push(message.world); });
    await once(socket, 'open');
    await barreraWs(socket);
    return { socket, states };
  }
  return { connect, stepOnce: () => app.stepOnce() };
}

test('un cliente suscrito no recibe estados más seguido que su intervaloMs', async t => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() });
  const f = await subscriptionFixture(t);
  const unSubscribed = await f.connect();
  const subscribed = await f.connect();
  subscribed.socket.send(JSON.stringify({ type: 'suscripcion', intervaloMs: 5000 }));
  await barreraWs(subscribed.socket);
  unSubscribed.states.length = 0; subscribed.states.length = 0; // solo lo que llegue DESPUÉS de suscribirse.
  t.mock.timers.tick(1000);
  for (let tick = 0; tick < 25; tick++) f.stepOnce(); // sin gestos: broadcast solo en tick % 5 === 0 → 5 veces.
  await Promise.all([barreraWs(unSubscribed.socket), barreraWs(subscribed.socket)]);
  assert.equal(unSubscribed.states.length, 5, 'sin suscripción, la cadencia normal (cada 5 ticks) no cambia');
  assert.equal(subscribed.states.length, 0, 'una suscripción de 5000 ms no emite al cabo de 1000 ms');
  t.mock.timers.tick(4000);
  for (let tick = 0; tick < 5; tick++) f.stepOnce();
  await barreraWs(subscribed.socket);
  assert.equal(subscribed.states.length, 1, 'al completar los 5000 ms vuelve a emitir');
  unSubscribed.socket.terminate(); subscribed.socket.terminate();
});

test('intervaloMs se acota a un piso de 1000 ms (no se puede pedir más frecuencia que eso)', async t => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() });
  const f = await subscriptionFixture(t);
  const baseline = await f.connect(); // sin suscripción: referencia de la cadencia normal.
  const casi = await f.connect();
  casi.socket.send(JSON.stringify({ type: 'suscripcion', intervaloMs: 1 })); // de no acotarse, se comportaría como `baseline`.
  await barreraWs(casi.socket);
  baseline.states.length = 0; casi.states.length = 0;
  for (let broadcast = 0; broadcast < 5; broadcast++) {
    t.mock.timers.tick(100);
    for (let tick = 0; tick < 5; tick++) f.stepOnce();
  }
  await Promise.all([barreraWs(baseline.socket), barreraWs(casi.socket)]);
  assert.equal(baseline.states.length, 5, 'control: sin suscripción, los 5 broadcasts periódicos llegan');
  assert.equal(casi.states.length, 0, 'pedir 1 ms no permite emitir antes de los 1000 ms');
  t.mock.timers.tick(500);
  for (let tick = 0; tick < 5; tick++) f.stepOnce();
  await barreraWs(casi.socket);
  assert.equal(casi.states.length, 1, 'el piso es de 1000 ms');
  baseline.socket.terminate(); casi.socket.terminate();
});

test('el mensaje de suscripción rechaza un intervaloMs inválido sin cerrar la conexión', async t => {
  const f = await subscriptionFixture(t);
  const client = await f.connect();
  const errors: string[] = [];
  client.socket.on('message', data => { const message = JSON.parse(data.toString()) as ServerMessage; if (message.type === 'error') errors.push(message.message); });
  client.socket.send(JSON.stringify({ type: 'suscripcion', intervaloMs: 'pronto' }));
  await barreraWs(client.socket);
  assert.deepEqual(errors, ['Intervalo de suscripción no válido.']);
  assert.equal(client.socket.readyState, NodeWebSocket.OPEN, 'un mensaje inválido no debe tumbar la conexión');
  client.socket.terminate();
});
