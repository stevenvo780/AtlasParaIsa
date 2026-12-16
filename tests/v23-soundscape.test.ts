/**
 * V23: el paisaje sonoro analiza la escena, calibra las camas contra un render offline y el motor
 * espacial respeta mute, gesto, densidades de cinta y topes de mezcla.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import type { Tile, WorldView } from '../src/shared/types.js';
import {
  analyzeSoundscape, SpatialSoundscape, BED_PROFILE, BED_UNIT_RMS, BED_LEVEL, MIX_CEILING_RMS,
  LIMITER_MAKEUP_DB, estimateMixRms, masterGainFor, mixTargets, noiseSamples, type AcousticScene, type BedName,
} from '../src/client/soundscape.js';
import { SOUND_MUTED_KEY, armFirstGesture, loadSoundMuted, saveSoundMuted } from '../src/client/sound-preference.js';
import { readFileSync } from 'node:fs';

function makeTile(x: number, y: number, overrides: Partial<Tile> = {}): Tile {
  return { x, y, terrain: 'meadow', biome: 'grassland', moisture: 0.5, vegetation: 0.6, food: 0.5, ...overrides };
}

function makeWorld(overrides: Partial<WorldView> = {}): WorldView {
  return {
    version: 10, sequence: 1, tick: 120, day: 1, phase: 'day', weather: 'clear',
    originX: 0, originY: 0, width: 20, height: 20,
    tiles: [], people: [], places: [], events: [], memories: [],
    animals: [], structures: [],
    ...overrides,
  };
}

const grid = (size: number, f: (x: number, y: number) => Partial<Tile> = () => ({})): Tile[] =>
  Array.from({ length: size * size }, (_, i) => makeTile(i % size, Math.floor(i / size), f(i % size, Math.floor(i / size))));

interface MockOptions { compressor?: boolean; held?: boolean; noOscillator?: boolean; rejectResume?: boolean; failFilter?: boolean }

/** Web Audio stand-in that records what the engine builds: oscillators, connections, parameter values, context state. */
function mockAudioContext(opts: MockOptions = {}) {
  let oscCount = 0;
  let bufferSourceCount = 0;
  let suspendCalls = 0;
  let closed = false;
  let suspended = false;
  let allowed = !opts.held;
  const pendingResumes: (() => void)[] = [];
  const oscillators: { type: string; frequency: { value: number } }[] = [];
  const scheduled: { stopped: number; disconnected: number }[] = [];
  const connections: [unknown, unknown][] = [];
  const params = new Set<unknown>();
  const param = (value = 0) => {
    const p = {
      value,
      setValueAtTime(v: number) { this.value = v; },
      setTargetAtTime(v: number) { this.value = v; },
      linearRampToValueAtTime(v: number) { this.value = v; },
      exponentialRampToValueAtTime(v: number) { this.value = v; },
    };
    params.add(p);
    return p;
  };
  const node = () => ({ disconnect() {} });
  const scheduledNode = (extra: Record<string, unknown>) => {
    const n = { ...extra, stopped: 0, disconnected: 0, start() {}, stop() { n.stopped++; }, disconnect() { n.disconnected++; } };
    scheduled.push(n);
    return n;
  };
  const run = () => {
    suspended = false;
    if (ctx.state !== undefined && ctx.state !== 'running') { ctx.state = 'running'; (ctx.onstatechange as (() => void) | null)?.(); }
  };
  const ctx: Record<string, unknown> = {
    currentTime: 1,
    sampleRate: 24000,
    state: opts.held ? 'suspended' : undefined,
    onstatechange: null as null | (() => void),
    destination: node(),
    resume() {
      if (opts.rejectResume) return Promise.reject(new Error('NotAllowedError'));
      if (!allowed) return new Promise<void>(resolve => { pendingResumes.push(() => { run(); resolve(); }); }); // held until a gesture
      run();
      return Promise.resolve();
    },
    async suspend() { suspendCalls++; suspended = true; if (ctx.state !== undefined) ctx.state = 'suspended'; },
    async close() { closed = true; },
    createGain: () => ({ ...node(), gain: param(1) }),
    createBiquadFilter: () => {
      if (opts.failFilter) throw new Error('filter unavailable');
      return { ...node(), type: 'lowpass', frequency: param(350), Q: param(1) };
    },
    createStereoPanner: () => ({ ...node(), pan: param() }),
    createBuffer: (_ch: number, len: number) => ({ getChannelData: () => new Float32Array(len) }),
    createBufferSource: () => { bufferSourceCount++; return scheduledNode({ buffer: null, loop: false }); },
    createOscillator: () => {
      oscCount++;
      const osc = scheduledNode({ type: 'sine', frequency: param(440) }) as unknown as { type: string; frequency: { value: number } };
      oscillators.push(osc);
      return osc;
    },
  };
  if (opts.noOscillator) delete ctx.createOscillator;
  // Every created node records its connections on the real object.
  for (const key of ['createGain', 'createBiquadFilter', 'createStereoPanner', 'createBufferSource', 'createOscillator'] as const) {
    const make = ctx[key] as ((...a: unknown[]) => Record<string, unknown>) | undefined;
    if (!make) continue;
    ctx[key] = (...args: unknown[]) => { const n = make(...args); n.connect = (target: unknown) => { connections.push([n, target]); }; return n; };
  }
  if (opts.compressor) {
    ctx.createDynamicsCompressor = () => {
      const n: Record<string, unknown> = { threshold: param(-24), knee: param(30), ratio: param(12), attack: param(0.003), release: param(0.25), disconnect() {} };
      n.connect = (target: unknown) => { connections.push([n, target]); };
      return n;
    };
  }
  return {
    ctx: ctx as unknown as AudioContext,
    raw: ctx,
    oscillators,
    scheduled,
    connections,
    params,
    /** The first real gesture: held resumes complete and later ones run at once. */
    allow() { allowed = true; for (const resolve of pendingResumes.splice(0)) resolve(); },
    stats: () => ({ oscCount, bufferSourceCount, suspendCalls, closed, suspended, state: ctx.state as string | undefined }),
  };
}

// ───────────── Offline renderer (RBJ biquads as the Web Audio spec defines them: Q in dB for low/highpass) ─────────────

const FS = 48000;
function biquad(x: Float32Array, type: string, f: number, q: number): Float32Array {
  const w0 = 2 * Math.PI * f / FS, c = Math.cos(w0), sn = Math.sin(w0);
  const alpha = type === 'bandpass' ? sn / (2 * q) : sn / (2 * Math.pow(10, q / 20));
  let b0: number, b1: number, b2: number;
  const a0 = 1 + alpha, a1 = -2 * c, a2 = 1 - alpha;
  if (type === 'lowpass') { b0 = (1 - c) / 2; b1 = 1 - c; b2 = (1 - c) / 2; }
  else if (type === 'highpass') { b0 = (1 + c) / 2; b1 = -(1 + c); b2 = (1 + c) / 2; }
  else { b0 = alpha; b1 = 0; b2 = -alpha; }
  const y = new Float32Array(x.length);
  let x1 = 0, x2 = 0, y1 = 0, y2 = 0;
  for (let i = 0; i < x.length; i++) {
    const v = (b0 * x[i]! + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2) / a0;
    x2 = x1; x1 = x[i]!; y2 = y1; y1 = v; y[i] = v;
  }
  return y;
}
const settle = Math.floor(FS * 0.2);
const rmsOf = (x: Float32Array): number => { let s = 0; for (let i = settle; i < x.length; i++) s += x[i]! * x[i]!; return Math.sqrt(s / (x.length - settle)); };
const dB = (v: number): number => 20 * Math.log10(v);
/** Each bed rendered at unit gain (wind at its 0,78 gust level), two decorrelated loops like the engine's wide beds. */
const renderedBeds = (() => {
  const out = {} as Record<BedName, Float32Array>;
  for (const [name, p] of Object.entries(BED_PROFILE) as [BedName, (typeof BED_PROFILE)[BedName]][]) {
    const y = biquad(noiseSamples(FS * 3, p.noise), p.type, p.frequency, p.q);
    if (name === 'wind') for (let i = 0; i < y.length; i++) y[i]! *= 0.78;
    out[name] = y;
  }
  return out;
})();
/** Both cricket voices (carrier × 30 Hz pulses × smoothed square chirps), as the engine wires them. */
const renderedNight = (() => {
  const y = new Float32Array(FS * 3);
  for (const v of [{ hz: 4300, pulse: 31, chirp: 1.9 }, { hz: 4750, pulse: 27, chirp: 2.45 }]) {
    let smooth = 0; const k = 1 - Math.exp(-2 * Math.PI * 22 / FS);
    for (let i = 0; i < y.length; i++) {
      const t = i / FS;
      smooth += k * ((Math.sin(2 * Math.PI * v.chirp * t) >= 0 ? 1 : -1) - smooth);
      y[i]! += Math.sin(2 * Math.PI * v.hz * t) * (0.5 + 0.5 * Math.sin(2 * Math.PI * v.pulse * t)) * (0.5 + 0.5 * smooth);
    }
  }
  return y;
})();
/** Sum of the continuous beds for some targets, sample by sample (the limiter is not modelled: this is the input it gets). */
function renderMix(mix: ReturnType<typeof mixTargets>): { rmsDb: number; peak: number } {
  const y = new Float32Array(FS * 3);
  for (const name of Object.keys(BED_PROFILE) as BedName[]) {
    const g = mix[name] * mix.master, src = renderedBeds[name];
    for (let i = 0; i < y.length; i++) y[i]! += src[i]! * g;
  }
  for (let i = 0; i < y.length; i++) y[i]! += renderedNight[i]! * mix.night * mix.master;
  let peak = 0; for (let i = settle; i < y.length; i++) peak = Math.max(peak, Math.abs(y[i]!));
  return { rmsDb: dB(rmsOf(y)), peak };
}

// ───────────────────────────── Analyzer ─────────────────────────────

test('analyzeSoundscape: responds to water, forest/altitude wind, rain, night, and hearths/kilns', () => {
  const shoreTiles = Array.from({ length: 25 }, (_, i) => makeTile(i % 5, Math.floor(i / 5), { terrain: 'water', biome: 'ocean' }));
  const forestTiles = Array.from({ length: 25 }, (_, i) => makeTile(i % 5, Math.floor(i / 5), { biome: 'forest', wood: 4 }));

  const shore = analyzeSoundscape(makeWorld({ tiles: shoreTiles }), { x: 0, y: 0, width: 5, height: 5, zoom: 28 });
  const forestNear = analyzeSoundscape(makeWorld({ tiles: forestTiles }), { x: 0, y: 0, width: 5, height: 5, zoom: 28 });
  const forestFar = analyzeSoundscape(makeWorld({ tiles: forestTiles }), { x: 0, y: 0, width: 5, height: 5, zoom: 8 });
  assert.ok(shore.water > 0.6 && forestNear.water === 0, 'shore camera hears strong water');
  assert.ok(forestFar.wind > forestNear.wind, 'zoomed-out camera hears stronger altitude wind');
  assert.ok(forestNear.birds > shore.birds && forestNear.birds > 0.5, 'a green forest by day carries birdsong; open water does not');

  const stormyNight = analyzeSoundscape(makeWorld({
    phase: 'night', weather: 'rain', tiles: forestTiles,
    structures: [{
      id: 's1', x: 2, y: 2, blueprintId: 'bp1', name: 'Horno', components: ['frame', 'roof', 'hearth'],
      condition: 1, water: 0, food: 0, uses: 5, builtAt: 1, builderId: 'p1',
      synergy: { sharedEdges: 1, heated: true, irrigated: false, workshopBonus: 0.2, kilnTier: 2 },
    }],
  }), { x: 0, y: 0, width: 5, height: 5, zoom: 30 });
  assert.ok(stormyNight.rain > 0.8 && stormyNight.night === 1 && stormyNight.hearth > 0.4);
  assert.equal(stormyNight.birds, 0, 'no birds at night');
});

test('analyzeSoundscape: stereo panning places left/right/center entities accurately and attenuates distance', () => {
  const world = makeWorld({
    people: [
      { id: 'left', name: 'L', role: 'neighbor', x: 1, y: 10, color: '#aaa', action: 'build', reason: '', energy: 1, hunger: 0, fatigue: 0, need: '', recentMemory: null },
      { id: 'right', name: 'R', role: 'neighbor', x: 19, y: 10, color: '#aaa', action: 'craft', reason: '', energy: 1, hunger: 0, fatigue: 0, need: '', recentMemory: null },
      { id: 'center', name: 'C', role: 'neighbor', x: 10, y: 10, color: '#aaa', action: 'drink', reason: '', energy: 1, hunger: 0, fatigue: 0, need: '', recentMemory: null },
    ],
  });
  const scene = analyzeSoundscape(world, { x: 0, y: 0, width: 20, height: 20, zoom: 28 });
  const wood = scene.events.find(e => e.kind === 'wood_stone');
  const forge = scene.events.find(e => e.kind === 'forge');
  const drink = scene.events.find(e => e.kind === 'farm_water');
  assert.ok(wood && wood.pan < -0.5, `left builder pans left (${wood?.pan})`);
  assert.ok(forge && forge.pan > 0.5, `right crafter pans right (${forge?.pan})`);
  assert.ok(drink && Math.abs(drink.pan) < 0.15, `center actor pans near center (${drink?.pan})`);
  assert.ok(scene.events.every(e => e.pan >= -0.85 && e.pan <= 0.85 && e.gain >= 0 && e.gain <= 1));
});

test('analyzeSoundscape: tape (DVR) frames and summarized levels — missing lists, odd entries and densities never break it', () => {
  const tapeFrame = {
    ...makeWorld({ phase: 'dusk' }),
    tiles: undefined, events: undefined, animals: undefined,
    people: [
      { id: 'n', name: 'N', x: NaN, y: 3, action: 'build' },
      { id: 'c', name: 'C', x: 10, y: 10, action: 'craft', compounds: [{}, { properties: { hardness: 0.9 } }] },
    ],
    structures: [{ id: 'x', x: Infinity, y: 1 }],
  } as unknown as WorldView;
  const scene = analyzeSoundscape(tapeFrame, { x: 0, y: 0, width: 20, height: 20, zoom: 24 });
  for (const value of [scene.wind, scene.water, scene.rain, scene.night, scene.hearth, scene.settlement, scene.birds]) assert.ok(Number.isFinite(value) && value >= 0 && value <= 1);
  assert.equal(scene.events.find(e => e.kind === 'forge')?.pitchHint, 0.9, 'hardness read from the valid compound only');

  // Summarized level: no bodies, only people per 16×16 chunk — the settlement is still heard.
  const summarized = makeWorld({ people: [], densidades: [{ chunkX: 0, chunkY: 0, personas: 12 }, { chunkX: 40, chunkY: 40, personas: 99 }] });
  const village = analyzeSoundscape(summarized, { x: 0, y: 0, width: 20, height: 20, zoom: 24 });
  assert.ok(village.settlement > 0.3, `chunk densities inside the camera count (${village.settlement})`);
  assert.ok(village.birds > 0, 'unknown land by day still has a faint chorus instead of silence');
});

// ───────────────────────────── Calibration ─────────────────────────────

test('calibration: the declared unit levels match an offline render of every bed (±1 dB)', () => {
  for (const name of Object.keys(BED_PROFILE) as BedName[]) {
    const measured = dB(rmsOf(renderedBeds[name]));
    assert.ok(Math.abs(measured - dB(BED_UNIT_RMS[name])) < 1, `${name}: measured ${measured.toFixed(1)} dB vs declared ${dB(BED_UNIT_RMS[name]).toFixed(1)} dB`);
  }
  const night = dB(rmsOf(renderedNight));
  assert.ok(Math.abs(night - dB(BED_UNIT_RMS.night)) < 1, `night: measured ${night.toFixed(1)} dB`);
});

test('calibration: typical views are clearly audible at the default volume (≈ −20…−14 dBFS), not the V23 −42…−50 dBFS', () => {
  const cam = { x: 0, y: 0, width: 20, height: 20, zoom: 20 };
  const views: Record<string, WorldView> = {
    forest: makeWorld({ tiles: grid(20, () => ({ biome: 'forest', wood: 4 })) }),
    shore: makeWorld({ tiles: grid(20, x => (x < 8 ? { terrain: 'water', biome: 'ocean' } : {})) }),
    meadow: makeWorld({ tiles: grid(20) }),
    springs: makeWorld({ tiles: grid(20, (x, y) => ((x + y) % 6 === 0 ? { feature: 'spring', drinkingWater: 0.6 } : {})) }),
    nightMeadow: makeWorld({ phase: 'night', tiles: grid(20) }),
    rainyNight: makeWorld({ phase: 'night', weather: 'rain', tiles: grid(20, () => ({ biome: 'forest', wood: 3 })) }),
  };
  for (const volume of [0.5, 0.6]) {
    const levels: Record<string, number> = {};
    for (const [name, world] of Object.entries(views)) {
      const mix = mixTargets(analyzeSoundscape(world, cam), volume);
      const { rmsDb, peak } = renderMix(mix);
      levels[name] = rmsDb;
      assert.ok(Math.abs(rmsDb - dB(estimateMixRms(mix))) < 1.5, `${name}: the estimate follows the render (${rmsDb.toFixed(1)} vs ${dB(estimateMixRms(mix)).toFixed(1)})`);
      assert.ok(rmsDb > -25 && rmsDb < -13, `${name} @ ${volume}: ${rmsDb.toFixed(1)} dBFS is audible and not hot`);
      assert.ok(peak < 1, `${name} @ ${volume}: peak ${peak.toFixed(2)} never clips`);
    }
    for (const name of ['forest', 'shore']) assert.ok(levels[name]! >= -20 && levels[name]! <= -14, `${name} @ ${volume}: ${levels[name]!.toFixed(1)} dBFS in the −20…−14 target`);
  }
});

test('calibration: bounded ceiling — any scene at any volume stays finite, ≤ −14 dBFS RMS and below 0 dBFS peak before the limiter', () => {
  const extremes: AcousticScene[] = [
    { wind: 1, water: 1, rain: 1, night: 1, hearth: 1, settlement: 1, birds: 1, zoomFactor: 1, events: [] },
    { wind: 1, water: 1, rain: 1, night: 1, hearth: 1, settlement: 1, birds: 1, zoomFactor: 0, events: [] },
    { wind: NaN, water: Infinity, rain: -3, night: 7, hearth: NaN, settlement: 2, birds: NaN, zoomFactor: NaN, events: [] },
  ];
  for (const scene of extremes) {
    for (const volume of [0, 0.3, 0.55, 1, 7, -1, NaN]) {
      const mix = mixTargets(scene, volume);
      for (const [key, value] of Object.entries(mix)) assert.ok(Number.isFinite(value) && value >= 0, `${key}=${value} @ ${volume}`);
      assert.ok(estimateMixRms(mix) <= MIX_CEILING_RMS + 1e-9);
    }
  }
  const worst = renderMix(mixTargets(extremes[0]!, 1));
  assert.ok(worst.rmsDb <= -13.5, `worst case ${worst.rmsDb.toFixed(1)} dBFS RMS`);
  assert.ok(worst.peak < 1, `worst case peak ${worst.peak.toFixed(2)} < 1`);
  assert.equal(masterGainFor(0), 0); assert.equal(masterGainFor(NaN), 0); assert.equal(masterGainFor(1), 1);
  assert.ok(masterGainFor(0.3) < masterGainFor(0.55) && masterGainFor(0.55) < masterGainFor(1), 'monotonic volume curve');
  assert.equal(mixTargets(extremes[0]!, 0.6, true).master, 0, 'silent keeps the master at 0');
  assert.ok(BED_LEVEL.night < BED_LEVEL.wind, 'crickets sit under the wind');
});

test('noiseSamples: deterministic, zero-mean, bounded and seamless at the loop point', () => {
  for (const color of ['brown', 'pink'] as const) {
    const a = noiseSamples(FS, color), b = noiseSamples(FS, color);
    assert.deepEqual(a, b);
    let mean = 0, maxStep = 0, peak = 0;
    for (let i = 0; i < a.length; i++) { mean += a[i]!; peak = Math.max(peak, Math.abs(a[i]!)); if (i) maxStep = Math.max(maxStep, Math.abs(a[i]! - a[i - 1]!)); }
    assert.ok(Math.abs(mean / a.length) < 0.05 && peak <= 1.5);
    const seam = Math.abs(a[0]! - a[a.length - 1]!);
    assert.ok(seam <= maxStep * 1.5, `${color}: seam jump ${seam.toFixed(4)} is like any other step (${maxStep.toFixed(4)})`);
  }
});

// ───────────────────────────── Engine ─────────────────────────────

test('SpatialSoundscape: lifecycle, throttling, mute/hidden suspension, and defensive fallbacks', async () => {
  const mock = mockAudioContext();
  const sound = new SpatialSoundscape({ createContext: () => mock.ctx, volume: 0.8 });
  assert.equal(sound.active, false);
  assert.equal(await sound.start(), true);
  assert.equal(sound.active, true);
  assert.equal(sound.running, true, 'a context without `state` (old engines, mocks) counts as running');

  const world = makeWorld({
    people: [{ id: 'p1', name: 'S', role: 'S', x: 10, y: 10, color: '#fff', action: 'build', reason: '', energy: 1, hunger: 0, fatigue: 0, need: '', recentMemory: null }],
  });
  // Rapid updates within 200 ms are throttled; foley is rate-limited to >= 700 ms
  for (let i = 0; i < 10; i++) sound.update(world, { x: 0, y: 0, width: 20, height: 20, zoom: 26 }, 1000 + i * 20);
  assert.equal(sound.foleyCount, 1, 'at most 1 foley during a rapid burst');

  sound.update(world, { x: 0, y: 0, width: 20, height: 20, zoom: 26 }, 2000);
  assert.equal(sound.foleyCount, 2, 'foley triggers again after 700 ms cooldown');

  sound.setMuted(true);
  assert.equal(mock.stats().suspended, true);
  assert.equal(sound.masterTarget, 0);
  const oscWhileMuted = mock.stats().oscCount;
  sound.update(world, { x: 0, y: 0, width: 20, height: 20, zoom: 26 }, 5000);
  assert.equal(sound.foleyCount, 2, 'no foley while muted');
  assert.equal(mock.stats().oscCount, oscWhileMuted, 'nothing new is scheduled while muted');

  sound.setMuted(false);
  sound.setHidden(true);
  assert.equal(mock.stats().suspended, true);
  sound.stop();
  sound.stop(); // idempotent
  assert.equal(sound.active, false);
  assert.equal(mock.stats().closed, true);

  // Defensive NaN camera / empty world
  const safe = analyzeSoundscape(makeWorld(), { x: NaN, y: NaN, width: -5, height: 0, zoom: NaN });
  assert.ok(Number.isFinite(safe.wind) && Number.isFinite(safe.water));
});

test('SpatialSoundscape: the beds come up at once after start (forced update, no foley on a frozen frame)', async () => {
  const mock = mockAudioContext();
  const sound = new SpatialSoundscape({ createContext: () => mock.ctx, volume: 0.55 });
  await sound.start();
  const forest = makeWorld({
    tiles: grid(20, () => ({ biome: 'forest', wood: 4 })),
    people: [{ id: 'p1', name: 'S', role: 'S', x: 10, y: 10, color: '#fff', action: 'build', reason: '', energy: 1, hunger: 0, fatigue: 0, need: '', recentMemory: null }],
  });
  const cam = { x: 0, y: 0, width: 20, height: 20, zoom: 22 };
  sound.update(forest, cam, 10, { force: true, foley: false });
  const first = sound.scene;
  sound.update(makeWorld({ weather: 'rain', tiles: grid(20) }), cam, 20, { force: true, foley: false });
  assert.notEqual(sound.scene, first, 'force skips the 200 ms throttle');
  assert.ok((sound.scene?.rain ?? 0) > 0.5);
  assert.equal(sound.foleyCount, 0, 'paused world / stopped tape: beds follow, no one-shots');
  // The bed gains really moved off 0 (the master starts at its volume target).
  const target = mixTargets(sound.scene!, 0.55);
  const values = [...mock.params].map(p => (p as { value: number }).value);
  assert.ok(values.some(v => Math.abs(v - target.wind) < 1e-9) && target.wind > 0.5, 'wind gain ramped to its target');
  assert.ok(values.some(v => Math.abs(v - masterGainFor(0.55)) < 1e-9), 'master at the volume curve');
});

test('SpatialSoundscape: breathing wind, cricket chorus instead of a fixed 3,4 kHz tone, limiter when available', async () => {
  const mock = mockAudioContext({ compressor: true });
  const sound = new SpatialSoundscape({ createContext: () => mock.ctx });
  assert.equal(await sound.start(), true);
  const freqs = mock.oscillators.map(o => o.frequency.value);
  assert.ok(!freqs.includes(3400), 'the fixed 3400 Hz night tone is gone');
  assert.ok(freqs.includes(0.12), 'a 0,12 Hz LFO moves the wind');
  assert.ok(freqs.filter(f => f >= 4000 && f <= 5000).length >= 2, 'two cricket carriers');
  assert.ok(freqs.some(f => f > 20 && f < 40) && freqs.some(f => f > 1 && f < 3), 'pulsed (~30 Hz) and grouped in chirps (~2 Hz)');
  const lfoDepths = mock.connections.filter(([from]) => mock.oscillators.includes(from as never)).length;
  assert.ok(lfoDepths >= freqs.length, 'every oscillator is wired');
  // master → limiter → make-up trim → destination
  const toDestination = mock.connections.filter(([, to]) => to === mock.raw.destination).map(([from]) => from);
  assert.equal(toDestination.length, 1, 'a single path to the speakers');
  const feeders = mock.connections.filter(([, to]) => to === toDestination[0]).map(([from]) => from as Record<string, unknown>);
  assert.equal(feeders.length, 1);
  assert.ok('threshold' in feeders[0]!, 'that path goes through the limiter');
  const trim = (toDestination[0] as { gain: { value: number } }).gain.value;
  assert.ok(Math.abs(20 * Math.log10(trim) + LIMITER_MAKEUP_DB) < 1e-9 && LIMITER_MAKEUP_DB > 3 && LIMITER_MAKEUP_DB < 4, `trim undoes the automatic make-up gain (${LIMITER_MAKEUP_DB.toFixed(2)} dB)`);
  sound.stop();

  // A context without createDynamicsCompressor (older engines, test mocks) still sounds, straight to the destination.
  const plain = mockAudioContext();
  const fallback = new SpatialSoundscape({ createContext: () => plain.ctx });
  assert.equal(await fallback.start(), true);
  const direct = plain.connections.filter(([, to]) => to === plain.raw.destination);
  assert.equal(direct.length, 1);
  assert.ok('gain' in (direct[0]![0] as object), 'master gain goes straight out');
  fallback.stop();
});

test('SpatialSoundscape: a context held by the autoplay policy does not block start and resumes on the gesture', async () => {
  const mock = mockAudioContext({ held: true });
  let stateChanges = 0;
  let created = 0;
  const sound = new SpatialSoundscape({ createContext: () => { created++; return mock.ctx; }, resumeWaitMs: 15, onStateChange: () => { stateChanges++; } });
  const pending = [sound.start(), sound.start()];
  assert.equal(created, 1, 'concurrent start() calls share one AudioContext');
  assert.deepEqual(await Promise.all(pending), [true, true], 'start() returns once the graph exists, even with resume() held');
  assert.equal(sound.active, true);
  assert.equal(sound.running, false, 'held: not audible yet');
  assert.equal(await sound.resume(), false, 'resume() outside a gesture stays held and does not hang');

  mock.allow(); // the first real gesture
  assert.equal(await sound.resume(), true);
  assert.equal(sound.running, true);
  assert.equal(stateChanges, 1, 'the page hears about the state change (button, unlock listener)');
  sound.stop();
});

test('sound preference: on by default, explicit silence persists in its own key and tolerates broken storage', () => {
  const store = new Map<string, string>();
  const storage = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => { store.set(k, v); }, removeItem: (k: string) => { store.delete(k); } };
  assert.equal(SOUND_MUTED_KEY, 'carta.soundMuted');
  assert.equal(loadSoundMuted(storage), false, 'no stored choice = it sounds');
  saveSoundMuted(storage, true);
  assert.equal(store.get(SOUND_MUTED_KEY), '1');
  assert.equal(loadSoundMuted(storage), true);
  saveSoundMuted(storage, false);
  assert.equal(store.has(SOUND_MUTED_KEY), false, 'turning it back on forgets the key');
  store.set(SOUND_MUTED_KEY, 'yes please');
  assert.equal(loadSoundMuted(storage), false, 'unknown values fall back to sound on');
  const broken = { getItem: () => { throw new Error('denied'); }, setItem: () => { throw new Error('denied'); }, removeItem: () => { throw new Error('denied'); } };
  assert.equal(loadSoundMuted(broken), false);
  assert.doesNotThrow(() => saveSoundMuted(broken, true));
  assert.equal(loadSoundMuted(null), false);
});

test('first gesture: capture listeners retry until the audio runs, ignore non-activating keys and then disarm', async () => {
  const target = new EventTarget();
  const mock = mockAudioContext({ held: true });
  const sound = new SpatialSoundscape({ createContext: () => mock.ctx, resumeWaitMs: 15 });
  await sound.start(); // entering the world without a gesture yet: graph ready, context held
  const seen: string[] = [];
  let gestures = 0;
  const disarm = armFirstGesture(target, event => {
    seen.push(event.type);
    if (++gestures >= 2) mock.allow(); // e.g. a touch pointerdown does not activate; the following pointerup does
    void sound.resume();
    return sound.running;
  });
  target.dispatchEvent(Object.assign(new Event('keydown'), { key: 'Escape' }));
  assert.deepEqual(seen, [], 'Escape does not count as a user activation');
  target.dispatchEvent(new Event('pointerdown'));
  assert.equal(sound.running, false);
  target.dispatchEvent(new Event('pointerup'));
  assert.equal(sound.running, true, 'resume() was called synchronously inside the activating gesture');
  target.dispatchEvent(new Event('click'));
  assert.deepEqual(seen, ['pointerdown', 'pointerup'], 'disarmed as soon as it sounds');
  target.dispatchEvent(Object.assign(new Event('keydown'), { key: 'a' }));
  assert.equal(seen.length, 2);
  disarm(); disarm(); // idempotent
  sound.stop();
});

// ───────────────────────────── Cross-review fixes (Codex GPT-6.2-Sol on 4adec121) ─────────────────────────────

const busyWorld = (): WorldView => makeWorld({
  tiles: grid(20, x => (x < 6 ? { terrain: 'water', biome: 'ocean' } : { biome: 'forest', wood: 4 })),
  people: [{ id: 'b', name: 'B', role: 'neighbor', x: 10, y: 10, color: '#fff', action: 'build', reason: '', energy: 1, hunger: 0, fatigue: 0, need: '', recentMemory: null }],
  structures: [{ id: 'h', x: 11, y: 10, blueprintId: 'bp', name: 'Hogar', components: ['hearth'], condition: 1, water: 0, food: 0, uses: 1, builtAt: 1, builderId: 'b',
    synergy: { sharedEdges: 0, heated: true, irrigated: false, workshopBonus: 0, kilnTier: 1 } }],
});
const busyCam = { x: 0, y: 0, width: 20, height: 20, zoom: 30 };

test('#1 a suspended context queues nothing: 60 s of updates schedule 0 one-shots, and resuming plays no burst', async () => {
  const mock = mockAudioContext({ held: true });
  const sound = new SpatialSoundscape({ createContext: () => mock.ctx, volume: 0.6, resumeWaitMs: 5 });
  assert.equal(await sound.start(), true);
  assert.equal(sound.running, false);
  const before = mock.stats();
  const world = busyWorld();
  for (let now = 0; now <= 60_000; now += 100) sound.update(world, busyCam, now);
  const scene = sound.scene!;
  assert.ok(scene.events.length > 0 && scene.birds > 0.08 && scene.water > 0.22 && scene.hearth > 0.15, 'a scene that would otherwise play every one-shot');
  assert.equal(mock.stats().oscCount, before.oscCount, 'no oscillator queued on the frozen clock');
  assert.equal(mock.stats().bufferSourceCount, before.bufferSourceCount, 'no noise burst queued');
  assert.equal(sound.foleyCount + sound.ambientCount + sound.pendingOneShots, 0);

  mock.allow();
  assert.equal(await sound.resume(), true);
  assert.equal(mock.stats().oscCount, before.oscCount, 'resuming releases no backlog');
  sound.update(world, busyCam, 60_200);
  assert.equal(sound.foleyCount, 1, 'once running, foley starts again at its normal pace (one, not a burst)');
  sound.stop();

  // Volume 0 on a running context: beds follow but nothing is scheduled.
  const quiet = mockAudioContext();
  const mutedByVolume = new SpatialSoundscape({ createContext: () => quiet.ctx, volume: 0 });
  await mutedByVolume.start();
  const base = quiet.stats().oscCount;
  for (let now = 0; now <= 10_000; now += 250) mutedByVolume.update(world, busyCam, now);
  assert.equal(quiet.stats().oscCount, base);
  assert.equal(mutedByVolume.foleyCount + mutedByVolume.ambientCount, 0);
  mutedByVolume.stop();
});

test('#2 the unlock listener leaves the sound button alone; its click resumes a held context before the busy guard', () => {
  const target = new EventTarget();
  const seen: string[] = [];
  const disarm = armFirstGesture(target, event => { seen.push(event.type); return false; }, { skip: event => (event as Event & { onButton?: boolean }).onButton === true });
  target.dispatchEvent(Object.assign(new Event('pointerdown'), { onButton: true })); // long first press on «Sonido»
  target.dispatchEvent(Object.assign(new Event('keydown'), { key: 'Enter', onButton: true }));
  target.dispatchEvent(Object.assign(new Event('click'), { onButton: true }));
  assert.deepEqual(seen, [], 'gestures on the button are decided by its own click handler');
  target.dispatchEvent(new Event('pointerup'));
  assert.deepEqual(seen, ['pointerup'], 'still armed for the rest of the page');
  disarm();

  const game = readFileSync(new URL('../src/client/game.ts', import.meta.url), 'utf8');
  const handler = game.match(/el\('sound-toggle'\)\.addEventListener\('click', async \(\) => \{[\s\S]*?\n {2}\}\);/)![0];
  const resumeAt = handler.indexOf('soundscape.resume()'), busyAt = handler.indexOf('if (soundBusy) return;');
  assert.ok(resumeAt > 0 && busyAt > resumeAt, 'a held context is resumed inside the click, before the soundBusy guard');
  assert.match(handler, /soundscape\.active && !soundscape\.running\) \{ void soundscape\.resume\(\)\.then\(alCambiarSonido\); return; \}/, 'that click never mutes');
  assert.doesNotMatch(game, /soundUnlockedByButtonAt/, 'no time-window suppression left to swallow a later Enter');
  assert.match(game, /skip: event => !!\(event\.target as Element \| null\)\?\.closest\?\.\('#sound-toggle'\)/);
});

test('#3 without createOscillator the noise beds and noise foley survive; a rejected resume() never goes unhandled', async () => {
  const unhandled: unknown[] = [];
  const onUnhandled = (reason: unknown) => { unhandled.push(reason); };
  process.on('unhandledRejection', onUnhandled);
  try {
    const plain = mockAudioContext({ noOscillator: true });
    const sound = new SpatialSoundscape({ createContext: () => plain.ctx, volume: 0.6 });
    assert.equal(await sound.start(), true, 'build() does not abort');
    assert.ok(plain.stats().bufferSourceCount >= 8, `noise beds kept (${plain.stats().bufferSourceCount} loops)`);
    const world = busyWorld();
    for (let now = 0; now <= 5_000; now += 250) sound.update(world, busyCam, now);
    assert.ok(sound.foleyCount > 0 && sound.pendingOneShots > 0, 'wood/stone knocks still play as noise bursts');
    sound.stop();

    // resume() refused while build() fails half-way: start() reports false, closes the context, nothing unhandled.
    const broken = mockAudioContext({ rejectResume: true, failFilter: true });
    const failing = new SpatialSoundscape({ createContext: () => broken.ctx });
    assert.equal(await failing.start(), false);
    assert.equal(failing.active, false);
    assert.equal(broken.stats().closed, true);
    // resume() refused with a healthy graph: start() still succeeds, the context just stays suspended.
    const refused = mockAudioContext({ rejectResume: true });
    const held = new SpatialSoundscape({ createContext: () => refused.ctx, resumeWaitMs: 5 });
    assert.equal(await held.start(), true);
    assert.equal(await held.resume(), true, 'a context without `state` counts as running');
    held.setMuted(true); held.setMuted(false); held.setHidden(true); held.setHidden(false);
    held.stop();
    await new Promise(resolve => setTimeout(resolve, 20));
  } finally {
    process.off('unhandledRejection', onUnhandled);
  }
  assert.deepEqual(unhandled, []);
});

test('#4 summarized tape levels: densities count even with notable bodies, by the share of each chunk inside the view', () => {
  const notable = { id: 'n', name: 'N', role: 'neighbor', x: 20, y: 8, color: '#fff', action: 'rest', reason: '', energy: 1, hunger: 0, fatigue: 0, need: '', recentMemory: null } as const;
  // View x ∈ [12, 28), y ∈ [0, 16): chunk (0,0) = x 0–16 overlaps 4 columns (¼), chunk (1,0) = x 16–32 overlaps 12 (¾);
  // chunk (2,0) = x 32–48 is out. Old rule: only centres inside counted, and only when no body was visible.
  const cam = { x: 12, y: 0, width: 16, height: 16, zoom: 36 };
  const densidades = [{ chunkX: 0, chunkY: 0, personas: 40 }, { chunkX: 1, chunkY: 0, personas: 8 }, { chunkX: 2, chunkY: 0, personas: 500 }];
  const withDensity = analyzeSoundscape(makeWorld({ people: [notable], densidades }), cam);
  const expected = (40 * 0.25 + 8 * 0.75) / 14; // 16 people heard, zoomFactor 1
  assert.ok(Math.abs(withDensity.settlement - Math.min(1, expected)) < 1e-9, `settlement ${withDensity.settlement} = ${Math.min(1, expected)}`);
  const bodiesOnly = analyzeSoundscape(makeWorld({ people: [notable] }), cam);
  assert.ok(Math.abs(bodiesOnly.settlement - 1 / 14) < 1e-9, 'without densities the visible bodies are the census');
  const partial = analyzeSoundscape(makeWorld({ densidades: [{ chunkX: 0, chunkY: 0, personas: 14 }] }), cam);
  assert.ok(Math.abs(partial.settlement - 0.25) < 1e-9, 'a chunk whose centre is outside still counts by its overlap');
  const bad = analyzeSoundscape(makeWorld({ densidades: [{ chunkX: NaN, chunkY: 0, personas: 99 }, { chunkX: 1, chunkY: 0, personas: Infinity }, { chunkX: 1, chunkY: 0, personas: -5 }] }), cam);
  assert.equal(bad.settlement, 0, 'non-finite or negative densities are ignored');
});

test('#5 start()/resume() check the context identity and re-suspend if muted or hidden while resume() resolved', async () => {
  const mock = mockAudioContext({ held: true });
  const sound = new SpatialSoundscape({ createContext: () => mock.ctx, resumeWaitMs: 1_000 });
  const starting = sound.start();
  sound.setMuted(true); // the visitor silences it while the held resume() is still pending
  const suspendsBefore = mock.stats().suspendCalls;
  mock.allow(); // the late resume completes and the context runs...
  assert.equal(await starting, true);
  assert.ok(mock.stats().suspendCalls > suspendsBefore, '...and is suspended again at once');
  assert.equal(mock.stats().state, 'suspended');
  sound.setMuted(false);
  sound.setHidden(true);
  assert.equal(await sound.resume(), false, 'hidden: resume() does not report sound');
  sound.stop();

  // Identity: a context replaced (stop + new start) while the first resume() was pending is never reported as started.
  const first = mockAudioContext({ held: true }), second = mockAudioContext();
  let n = 0;
  const swap = new SpatialSoundscape({ createContext: () => (n++ === 0 ? first.ctx : second.ctx), resumeWaitMs: 1_000 });
  const pending = swap.start();
  swap.stop();
  assert.equal(await swap.start(), true, 'the new context starts');
  assert.equal(await pending, false, 'the old start() reports false');
  first.allow();
  assert.equal(swap.running, true);
  swap.stop();
});

test('#6 stop() settles pending resume waits at once and stops/disconnects every one-shot still scheduled', async () => {
  const mock = mockAudioContext({ held: true });
  const sound = new SpatialSoundscape({ createContext: () => mock.ctx, resumeWaitMs: 60_000 });
  const pending = sound.start();
  const t0 = Date.now();
  sound.stop();
  assert.equal(await pending, false);
  assert.ok(Date.now() - t0 < 500, 'no 60 s timer left behind');

  const live = mockAudioContext();
  const busy = new SpatialSoundscape({ createContext: () => live.ctx, volume: 0.6 });
  await busy.start();
  const loops = live.scheduled.length;
  const world = busyWorld();
  for (let now = 0; now <= 8_000; now += 200) busy.update(world, busyCam, now);
  const shots = live.scheduled.slice(loops);
  assert.ok(shots.length > 0 && busy.pendingOneShots > 0, `one-shots in flight (${busy.pendingOneShots})`);
  busy.stop();
  assert.equal(busy.pendingOneShots, 0);
  assert.ok(shots.every(n => n.stopped >= 1 && n.disconnected >= 1), 'every one-shot stopped and disconnected');
  assert.ok(live.scheduled.slice(0, loops).every(n => n.stopped >= 1), 'beds and LFOs stopped too');

  // A one-shot that ends by itself releases its nodes.
  const self = mockAudioContext();
  const ends = new SpatialSoundscape({ createContext: () => self.ctx, volume: 0.6 });
  await ends.start();
  ends.update(world, busyCam, 1_000);
  const pendingNow = ends.pendingOneShots;
  assert.ok(pendingNow > 0);
  for (const n of self.scheduled) (n as { onended?: () => void }).onended?.();
  assert.equal(ends.pendingOneShots, 0, 'onended disconnects and forgets them');
  ends.stop();
});

test('#7 non-finite tile, structure and animal magnitudes never invent water, wind, birds, hearths or tame fauna', () => {
  const cam = { x: 0, y: 0, width: 20, height: 20, zoom: 24 };
  const plain = analyzeSoundscape(makeWorld({ tiles: grid(20, () => ({ vegetation: 0.1 })) }), cam);
  const poisoned = analyzeSoundscape(makeWorld({
    tiles: grid(20, () => ({ vegetation: Infinity, drinkingWater: Infinity, wood: Infinity } as Partial<Tile>)),
    structures: [{ id: 's', x: 10, y: 10, blueprintId: 'b', name: 'S', components: [], condition: 1, water: 0, food: 0, uses: 0, builtAt: 0, builderId: 'x',
      synergy: { sharedEdges: 0, heated: false, irrigated: false, workshopBonus: 0, kilnTier: Infinity as never } }],
    animals: [{ id: 'a', species: 'deer', x: 10, y: 10, habituation: Infinity, action: 'rest' } as never],
  }), cam);
  assert.equal(poisoned.water, plain.water, 'Infinity drinkingWater is not a spring');
  assert.equal(poisoned.wind, plain.wind, 'Infinity wood is not a forest');
  assert.equal(poisoned.birds, plain.birds, 'Infinity vegetation is not green land');
  assert.equal(poisoned.hearth, 0, 'Infinity kilnTier is not a kiln');
  assert.equal(poisoned.events.length, 0, 'Infinity habituation is not a tame animal');
  const nan = analyzeSoundscape(makeWorld({ tiles: grid(20, () => ({ vegetation: NaN, drinkingWater: NaN, wood: NaN } as Partial<Tile>)) }), cam);
  assert.equal(nan.water, plain.water); assert.equal(nan.wind, plain.wind); assert.equal(nan.birds, plain.birds);
});

// ───────────────────────────── Second cross-review (Codex GPT-6.2-Sol on 83adba72) ─────────────────────────────

const flush = () => new Promise(resolve => setTimeout(resolve, 0));

test('#5 bis a native resume() that settles after the public wait still re-suspends a muted context', async () => {
  const mock = mockAudioContext({ held: true });
  const sound = new SpatialSoundscape({ createContext: () => mock.ctx, resumeWaitMs: 20 });
  assert.equal(await sound.start(), true, 'the 20 ms public wait expires with resume() still pending');
  assert.equal(mock.stats().state, 'suspended');
  sound.setMuted(true);
  const suspends = mock.stats().suspendCalls;
  mock.allow(); // the native resume() from start() finally completes: the context runs...
  await flush();
  assert.ok(mock.stats().suspendCalls > suspends, '...and is suspended again by the reconcile on the native promise');
  assert.equal(mock.stats().state, 'suspended');
  sound.stop();
});

test('#5 bis quick unmute→mute and show→hide before resume() settles end suspended', async () => {
  for (const toggle of ['muted', 'hidden'] as const) {
    const mock = mockAudioContext({ held: true });
    const sound = new SpatialSoundscape({ createContext: () => mock.ctx, resumeWaitMs: 20 });
    const set = (on: boolean) => (toggle === 'muted' ? sound.setMuted(on) : sound.setHidden(on));
    set(true);
    assert.equal(await sound.start(), true);
    set(false); // calls the native resume(), held
    set(true);  // suspends again before it settles
    mock.allow(); // the held resume() completes afterwards and would leave it running
    await flush();
    assert.equal(mock.stats().state, 'suspended', `${toggle}: the late resume() is reconciled`);
    assert.equal(sound.running, false);
    // And the normal path still works: unmuted/shown, the context runs.
    set(false);
    await flush();
    assert.equal(mock.stats().state, 'running', `${toggle}: back on, it sounds`);
    sound.stop();
  }
});

test('#4 bis with densities the census is the overlap-weighted density: L3 (a notable in view) sounds like L4', () => {
  // 4×4 camera inside one 16×16 chunk with 8 people: 8 · 16/256 = 0,5 people heard → 0,5/14 at full zoom.
  const cam = { x: 4, y: 4, width: 4, height: 4, zoom: 36 };
  const densidades = [{ chunkX: 0, chunkY: 0, personas: 8 }];
  const notable = { id: 'n', name: 'N', role: 'neighbor', x: 5, y: 5, color: '#fff', action: 'rest', reason: '', energy: 1, hunger: 0, fatigue: 0, need: '', recentMemory: null } as const;
  const l3 = analyzeSoundscape(makeWorld({ people: [notable], densidades }), cam);
  const l4 = analyzeSoundscape(makeWorld({ people: [], densidades }), cam);
  assert.equal(l3.settlement, l4.settlement, 'a notable body does not replace the census');
  assert.ok(Math.abs(l4.settlement - 0.5 / 14) < 1e-12, `settlement ${l4.settlement} = 0,0357…`);
  // Empty or absent densities: the visible bodies are the census again.
  assert.ok(Math.abs(analyzeSoundscape(makeWorld({ people: [notable], densidades: [] }), cam).settlement - 1 / 14) < 1e-12);
  assert.ok(Math.abs(analyzeSoundscape(makeWorld({ people: [notable] }), cam).settlement - 1 / 14) < 1e-12);
});
