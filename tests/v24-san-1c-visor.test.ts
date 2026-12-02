/**
 * Ola 1C (Visor): pruebas focales de los bugs corregidos.
 * - Arranque en paseo (no tiempo real) sin preferencia guardada.
 * - `seguirBorde` drena la cola sin discontinuidad; solo un hueco grande salta.
 * - `accionActiva` no se corta a los 7 s con la cinta en marcha.
 * - `muestraHerramientaEnMano` con `technology.items` vacío + técnica V23.
 * - `vistaMotor` con el paso trae fases (lo que `vistaMotorActual` arregla en Historia).
 * - Cableado en `game.ts` (historia vs grabado, persona inspeccionada, DVR) y freno WS en `connection.ts`.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { CINTA, type ChunkResp, type CintaMeta } from '../src/shared/cinta.js';
import { PROTOCOL_VERSION, type RuntimeStats, type WorldView } from '../src/shared/types.js';
import { DvrPlayer, DVR_LIMITS, type DvrFrameInfo } from '../src/client/dvr-player.js';
import { accionActiva, muestraHerramientaEnMano } from '../src/client/landscape.js';
import { vistaMotor } from '../src/client/panel-motor.js';
import { Connection } from '../src/client/connection.js';

const flush = (): Promise<void> => new Promise(resolve => setImmediate(resolve));
const source = (file: string): string => readFileSync(new URL(`../src/client/${file}`, import.meta.url), 'utf8');

function frame(tick: number): WorldView {
  return {
    version: PROTOCOL_VERSION, sequence: tick, tick, day: Math.floor(tick / 2400) + 1, phase: 'day', weather: 'clear',
    width: 2, height: 2, originX: 0, originY: 0,
    tiles: [{ x: 0, y: 0, terrain: 'meadow', food: 0, moisture: 0.5, vegetation: 0.5 }],
    people: [{ id: 'p', name: 'P', role: 'neighbor', x: 0, y: 0, color: '#fff' }],
    animals: [], structures: [], places: [], events: [], memories: [],
  } as unknown as WorldView;
}

/** Cinta sintética de paso 4 con `t1` movible (crece como la cinta viva). */
function cintaViva() {
  let t1 = 400;
  const paso = 4;
  const ticks = (): number[] => { const out: number[] = []; for (let t = 0; t <= t1; t += paso) out.push(t); return out; };
  const meta = (): CintaMeta => ({
    version: 3, estado: 'ok', epoca: 1, t0: 0, t1, hz: 120, bytes: 1, topeBytes: CINTA.topeBytes,
    niveles: [{ nivel: 0, paso, t0: 0, t1, bytes: 1, fotogramas: ticks().length }],
    bifurcaciones: [], lagunas: [],
    serie: [{ t: 0, poblacion: 3, nacimientos: 0, muertes: 0, fauna: 0, estructuras: 0, sustancias: 0, hz: 120 }],
  });
  const chunk = (req: { t: number; n: number }): ChunkResp => {
    const todos = ticks();
    let i0 = 0;
    for (let i = 0; i < todos.length; i++) if (todos[i]! <= req.t) i0 = i;
    const elegidos = todos.slice(i0, i0 + Math.max(1, req.n));
    const primero = elegidos[0]!;
    return {
      nivel: 0, paso, epoca: 1, t0: primero, t1: elegidos.at(-1)!, hayMas: elegidos.at(-1)! < t1,
      baseFrame: frame(primero),
      deltas: elegidos.slice(1).map(t => ({ tick: t, sequence: t, day: frame(t).day, phase: 'day' as const, weather: 'clear' as const })),
    };
  };
  return { meta, chunk, crecer: (nuevo: number): void => { t1 = nuevo; } };
}

function reproductor() {
  const cinta = cintaViva();
  const emitted: { tick: number; info: DvrFrameInfo }[] = [];
  const player = new DvrPlayer({
    metaPollMs: 0,
    fetchMeta: async () => cinta.meta(),
    fetchChunk: async req => cinta.chunk(req),
    onFrame: (vista, info) => { emitted.push({ tick: vista.tick, info }); },
  });
  return { cinta, player, emitted };
}

test('1C: sin preferencia guardada el arranque es paseo, fluido y con el primer fotograma ya', async () => {
  const { player, emitted } = reproductor();
  assert.equal(await player.start(), true);
  assert.equal(player.modoReloj, 'paseo');
  assert.equal(player.playing, true);
  assert.equal(player.atLiveEdge, false, 'el arranque no se engancha al borde vivo');
  assert.equal(emitted.length, 1, 'el primer fotograma sale sin esperar al reloj');
  assert.equal(emitted[0]!.info.reason, 'start');
  player.stop();
});

test('1C: seguirBorde drena un hueco medio sin discontinuidad (Turbo) y salta solo un hueco grande', async () => {
  const { cinta, player, emitted } = reproductor();
  await player.start();
  await player.jumpToLiveEdge();
  assert.equal(player.modoReloj, 'borde-vivo');
  const base = player.currentTick;
  // Hueco medio (~40 ticks, como un sondeo en Turbo): se drena en orden, sin saltos.
  cinta.crecer(base + 40 + DVR_LIMITS.liveMargin);
  await player.pollMeta();
  emitted.length = 0;
  for (let i = 0; i < 40; i++) { player.advance(i * 50); await flush(); }
  assert.ok(emitted.length > 1, `se drenan fotogramas (${emitted.length})`);
  for (const e of emitted) {
    assert.equal(e.info.reason, 'play');
    assert.equal(e.info.discontinuity, false, `tick ${e.tick} sin discontinuidad`);
  }
  assert.equal(player.currentTick, player.snapshot().maxTick - DVR_LIMITS.liveMargin);
  // Hueco de un bloque L0 entero (128 ticks): también se drena en orden, sin discontinuidad.
  emitted.length = 0;
  cinta.crecer(player.snapshot().maxTick + 128);
  await player.pollMeta();
  for (let i = 0; i < 60 && player.currentTick < player.snapshot().maxTick - DVR_LIMITS.liveMargin; i++) { player.advance(3_000 + i * 50); await flush(); }
  assert.ok(emitted.length > 1 && emitted.every(e => e.info.reason === 'play' && e.info.discontinuity === false),
    'un bloque L0 de 128 ticks se drena sin saltos');
  // Hueco grande (>300 ticks): un solo salto con discontinuidad, no un pase de horas.
  emitted.length = 0;
  cinta.crecer(player.snapshot().maxTick + 2000);
  await player.pollMeta();
  for (let i = 0; i < 60 && !player.atLiveEdge; i++) { player.advance(10_000 + i * 50); await flush(); }
  assert.equal(player.atLiveEdge, true);
  const saltos = emitted.filter(e => e.info.reason === 'seek');
  assert.equal(saltos.length, 1, 'un solo salto al borde');
  assert.equal(saltos[0]!.info.discontinuity, true);
  assert.ok(emitted.every(e => e.info.reason !== 'play' || e.info.discontinuity === false));
  player.stop();
});

test('1C: accionActiva sigue con la cinta en marcha y se apaga al pausar, en corte o en mundo parado', () => {
  const vivo = { cutArchive: false, paused: false, dvrMode: false, dvrPlaying: true, ahoraMs: 10_000, ultimoFotogramaMs: 9_900, intervaloMs: 500 };
  assert.equal(accionActiva(vivo), true);
  assert.equal(accionActiva({ ...vivo, ahoraMs: 20_000 }), false, 'en vivo manda la cadencia: 10 s sin fotograma apaga');
  // Con la cinta en marcha no hay corte de 7 s aunque el último fotograma sea viejo (paseo: 1 foto/s; tiempo real: 144 s).
  const cinta = { cutArchive: false, paused: false, dvrMode: true, dvrPlaying: true, ahoraMs: 200_000, ultimoFotogramaMs: 9_900, intervaloMs: 3500 };
  assert.equal(accionActiva(cinta), true, 'trabajo, cultivos, humo y pastoreo no se congelan');
  assert.equal(accionActiva({ ...cinta, dvrPlaying: false }), false, 'en pausa la cinta apaga el batido');
  assert.equal(accionActiva({ ...cinta, paused: true }), false, 'mundo en pausa apaga');
  assert.equal(accionActiva({ ...cinta, cutArchive: true }), false, 'un corte apaga');
});

test('1C: con items vacío solo la técnica V23 activa o la carga física muestran herramienta; sin pruebas no', () => {
  const base = { hayVistaInventario: true, productoReal: false, inventarioVacio: true, usaTecnica: false, llevaCarga: false };
  assert.equal(muestraHerramientaEnMano({ ...base, usaTecnica: true }), true, 'técnica V23 activa');
  assert.equal(muestraHerramientaEnMano({ ...base, llevaCarga: true }), true, 'carga física real');
  assert.equal(muestraHerramientaEnMano(base), false, 'sin carga ni técnica no inventa útil');
  assert.equal(muestraHerramientaEnMano({ ...base, inventarioVacio: false }), false, 'con inventario no vacío y sin útil no se dibuja');
  assert.equal(muestraHerramientaEnMano({ ...base, hayVistaInventario: false }), true, 'sin vista de inventario se mantiene lo anterior');
  assert.equal(muestraHerramientaEnMano({ ...base, productoReal: true }), true, 'útil real en mano se mantiene');
});

test('1C: vistaMotor con el paso trae fases; sin paso ni salud no hay nada que dibujar', () => {
  const paso = { tickHz: 290, tickHzObjetivo: 300, fases: { ecologia: 1.1, fauna: 0.5, personas: 2.2, save: 0.4 } } as unknown as RuntimeStats;
  const conPaso = vistaMotor(null, null, paso, 100);
  assert.equal(conPaso.fuente, 'paso');
  assert.ok(conPaso.fases.length > 0, 'las fases del paso alimentan [data-fase]');
  assert.equal(conPaso.retraso, 100);
  const vacio = vistaMotor(null, null, undefined, null);
  assert.equal(vacio.fuente, 'nada');
  assert.deepEqual(vacio.fases, []);
});

test('1C: game.ts separa historia de grabado, repara el motor en Historia e inspecciona a S', () => {
  const game = source('game.ts');
  assert.match(game, /const vistaGrabada.*=\s*\(\): boolean => esHistoria\(\);/, 'vistaGrabada es Historia: Borde vivo sigue vivo');
  assert.match(game, /const motor = vistaMotorActual\(\);/, 'el panel Motor usa el retraso real de la cinta');
  const inspeccionadas = game.match(/personaInspeccionada = (id|p\.id);/g) ?? [];
  assert.ok(inspeccionadas.length >= 3, `personaInspeccionada al elegir, al navegar y al inicio (${inspeccionadas.length})`);
  assert.ok((game.match(/landscape\?\.setDvrMode\(false\)/g) ?? []).length >= 2, 'se apaga al parar la cinta y al volver al WebSocket');
  assert.match(game, /landscape\?\.setDvrPlaying\(state\.playing\)/, 'la cinta avisa al paisaje si reproduce');
  assert.match(game, /setTiempoReal: \(\) => dvr\?\.entrarEnTiempoReal\(\)/, 'tiempo real sigue seleccionable');
});

test('1C: connection frena el empuje del mundo en cinta y lo restaura al volver al vivo', () => {
  const sent: string[] = [];
  let closed = 0;
  const socket = { readyState: 1, send: (m: string): void => { sent.push(m); }, close: (): void => { closed++; } };
  const connection = new Connection({
    world: () => undefined, result: () => undefined, status: () => undefined,
    expired: () => undefined, error: () => undefined, pending: () => undefined,
  });
  (connection as unknown as { socket: unknown }).socket = socket;
  connection.setTapeMode(true);
  assert.deepEqual(sent.map(m => JSON.parse(m)), [{ type: 'suscripcion', intervaloMs: 3_600_000 }]);
  connection.setTapeMode(false);
  assert.equal(closed, 1, 'sin cadencia pedida se reabre el socket a ritmo normal');
  connection.stop();
  // Con cadencia pedida (modo ligero) se restaura sobre el mismo socket, sin reabrir.
  const sent2: string[] = [];
  let cerrados2 = 0;
  const ligera = new Connection({
    world: () => undefined, result: () => undefined, status: () => undefined,
    expired: () => undefined, error: () => undefined, pending: () => undefined,
  });
  ligera.suscribir(5000);
  (ligera as unknown as { socket: unknown }).socket = { readyState: 1, send: (m: string): void => { sent2.push(m); }, close: (): void => { cerrados2++; } };
  ligera.setTapeMode(true);
  ligera.setTapeMode(false);
  assert.equal(cerrados2, 0, 'con cadencia pedida no se reabre el socket');
  assert.deepEqual(sent2.map(m => JSON.parse(m)), [
    { type: 'suscripcion', intervaloMs: 3_600_000 },
    { type: 'suscripcion', intervaloMs: 5000 },
    { type: 'resync' },
  ], 'restaura la cadencia y pide un estado completo para reanudar el vivo');
  ligera.stop();
});
