/**
 * V23 — 100% Client-Side Procedural Spatial Ambient Soundscape (Web Audio API).
 * Follows the camera viewport & zoom to synthesize live environmental beds
 * (wind/forest, water/shore, rain, day/night chorus, hearth/kiln crackle) and
 * stereo-panned activity/wildlife foley with ZERO server load and ZERO audio asset downloads.
 *
 * V35 — the beds are calibrated to be clearly audible at the default volume (≈ −20…−14 dBFS RMS for a typical
 * view at 0,5–0,6), go through a soft limiter, breathe (slow LFOs on wind and water), and the fixed 3,4 kHz night
 * tone became pulsed cricket voices; day adds sparse bird trills, water adds droplets and hearths crackle.
 */
import type { WorldView } from '../shared/types.js';

export interface SoundCamera {
  x: number;
  y: number;
  width: number;
  height: number;
  zoom?: number;
}

export type AcousticEventKind = 'wood_stone' | 'forge' | 'farm_water' | 'wildlife' | 'social_chime';

export interface AcousticEvent {
  kind: AcousticEventKind;
  /** Stereo pan in [-0.85, 0.85] (- = left of camera center, + = right). */
  pan: number;
  /** Normalized proximity/zoom loudness in [0, 1]. */
  gain: number;
  /** Optional normalized pitch/timbre hint in [0, 1] (e.g. high Fe hardness or species pitch). */
  pitchHint: number;
}

export interface AcousticScene {
  wind: number;
  water: number;
  rain: number;
  night: number;
  hearth: number;
  settlement: number;
  /** V35: daytime bird activity over green land in view (dawn chorus strongest), in [0, 1]. */
  birds: number;
  zoomFactor: number;
  events: AcousticEvent[];
}

const clamp = (v: number, lo: number, hi: number): number => (v < lo ? lo : v > hi ? hi : v);
const clamp01 = (v: number): number => (Number.isFinite(v) ? clamp(v, 0, 1) : 0);
const finite = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
/** A magnitude read from the wire: non-finite (NaN, ±Infinity) counts as absent, never as «a lot» (Principle VI). */
const magnitude = (v: unknown): number => (finite(v) ? v : 0);

function resolveCamera(world: WorldView, camera?: SoundCamera): { cx: number; cy: number; halfW: number; halfH: number; zoom: number } {
  const validCam = camera && [camera.x, camera.y, camera.width, camera.height].every(Number.isFinite) && camera.width > 0 && camera.height > 0;
  const x = validCam ? camera.x : (finite(world.originX) ? world.originX : 0);
  const y = validCam ? camera.y : (finite(world.originY) ? world.originY : 0);
  const w = validCam ? camera.width : Math.max(1, finite(world.width) ? world.width : 32);
  const h = validCam ? camera.height : Math.max(1, finite(world.height) ? world.height : 22);
  const zoom = validCam && finite(camera.zoom) && camera.zoom > 0 ? camera.zoom : 24;
  return { cx: x + w * 0.5, cy: y + h * 0.5, halfW: Math.max(1, w * 0.5), halfH: Math.max(1, h * 0.5), zoom };
}

/** Pure deterministic acoustic analyzer over the visible camera frame (safe in Node & Browser).
 * Tolerates live views, tape (DVR) frames and summarized tape levels: every list may be missing, and a
 * summarized level hears its settlements through `densidades`, weighted by how much of each chunk is in view. */
export function analyzeSoundscape(world: WorldView, camera?: SoundCamera): AcousticScene {
  const cam = resolveCamera(world, camera);
  const zoomFactor = clamp01((cam.zoom - 6) / 30); // 0 = far high-altitude, 1 = close ground level
  const altitudeWind = (1 - zoomFactor) * 0.45;

  let tileWeightSum = 0;
  let waterScore = 0;
  let forestWindScore = 0;
  let greenScore = 0;
  const tiles = Array.isArray(world.tiles) ? world.tiles : [];
  const stride = tiles.length > 900 ? Math.ceil(tiles.length / 900) : 1;

  for (let i = 0; i < tiles.length; i += stride) {
    const t = tiles[i];
    if (!t || !finite(t.x) || !finite(t.y)) continue;
    const dx = (t.x + 0.5 - cam.cx) / cam.halfW;
    const dy = (t.y + 0.5 - cam.cy) / cam.halfH;
    if (Math.abs(dx) > 1.15 || Math.abs(dy) > 1.15) continue;
    const prox = clamp01(1 - Math.hypot(dx, dy) * 0.72);
    const w = 0.25 + prox * 0.75;
    tileWeightSum += w;
    if (t.terrain === 'water') waterScore += w * 1.15;
    else if (t.feature === 'spring' || t.feature === 'pool' || magnitude(t.drinkingWater) > 0.15) waterScore += w * 0.65;
    if (t.biome === 'forest' || t.biome === 'mountain' || t.biome === 'desert' || magnitude(t.wood) > 1) {
      forestWindScore += w * (t.biome === 'mountain' ? 1.2 : 0.85);
    }
    if (t.terrain !== 'water' && magnitude(t.vegetation) > 0.35) greenScore += w * (t.biome === 'forest' ? 1 : 0.6);
  }

  const invTiles = tileWeightSum > 0 ? 1 / tileWeightSum : 0;
  const water = clamp01(waterScore * invTiles * 1.65 * (0.45 + 0.55 * zoomFactor));
  const wind = clamp01(0.14 + forestWindScore * invTiles * 0.55 + altitudeWind + (world.weather === 'rain' ? 0.18 : 0));
  const rain = world.weather === 'rain' ? clamp01(0.55 + 0.45 * zoomFactor) : 0;
  const night = world.phase === 'night' ? 1 : world.phase === 'dusk' ? 0.55 : world.phase === 'dawn' ? 0.25 : 0;
  const dayness = world.phase === 'dawn' ? 1.15 : world.phase === 'day' ? 1 : world.phase === 'dusk' ? 0.45 : 0;
  // Without tiles (a summarized tape level) the land is unknown: a faint generic chorus instead of silence.
  const greenShare = tileWeightSum > 0 ? greenScore * invTiles : 0.2;
  const birds = clamp01(dayness * greenShare * 1.4 * (0.3 + 0.7 * zoomFactor) * (world.weather === 'rain' ? 0.35 : 1));

  // Hearths, kilns & structures near camera center
  let hearthScore = 0;
  for (const s of world.structures ?? []) {
    if (!s || !finite(s.x) || !finite(s.y)) continue;
    const dx = (s.x + 0.5 - cam.cx) / cam.halfW;
    const dy = (s.y + 0.5 - cam.cy) / cam.halfH;
    if (Math.abs(dx) > 1.2 || Math.abs(dy) > 1.2) continue;
    const prox = clamp01(1 - Math.hypot(dx, dy) * 0.85);
    const hasHearth = s.components?.includes('hearth') || s.synergy?.heated;
    const kilnTier = magnitude(s.synergy?.kilnTier);
    const kilnBoost = kilnTier >= 2 ? 1.6 : kilnTier >= 1 ? 1.15 : 1;
    if (hasHearth || kilnTier > 0) hearthScore += prox * 0.42 * kilnBoost;
  }
  const hearth = clamp01(hearthScore * (0.25 + 0.75 * zoomFactor));

  // Visible people & spatialized activity foley
  const events: AcousticEvent[] = [];
  let visiblePeople = 0;
  const pushEvent = (kind: AcousticEventKind, x: number, y: number, baseGain: number, pitchHint: number) => {
    const dx = (x + 0.5 - cam.cx) / cam.halfW;
    const dy = (y + 0.5 - cam.cy) / cam.halfH;
    if (Math.abs(dx) > 1.2 || Math.abs(dy) > 1.2) return;
    const distAtten = clamp01(1 - Math.hypot(dx, dy) * 0.78);
    const gain = clamp01(baseGain * distAtten * (0.28 + 0.72 * zoomFactor));
    if (gain < 0.04) return;
    events.push({ kind, pan: clamp(dx * 0.85, -0.85, 0.85), gain, pitchHint: clamp01(pitchHint) });
  };

  for (const p of world.people ?? []) {
    if (!p || !finite(p.x) || !finite(p.y)) continue;
    const dx = (p.x + 0.5 - cam.cx) / cam.halfW;
    const dy = (p.y + 0.5 - cam.cy) / cam.halfH;
    if (Math.abs(dx) > 1.15 || Math.abs(dy) > 1.15) continue;
    visiblePeople++;
    if (p.action === 'gather' || p.action === 'build' || p.action === 'repair') {
      pushEvent('wood_stone', p.x, p.y, p.action === 'build' ? 0.78 : 0.62, p.action === 'repair' ? 0.7 : 0.45);
    } else if (p.action === 'craft' || p.action === 'invent' || p.action === 'research') {
      const hard = Array.isArray(p.compounds)
        ? p.compounds.reduce((m, c) => Math.max(m, finite(c?.properties?.hardness) ? c.properties.hardness : 0), 0)
        : 0.35;
      pushEvent('forge', p.x, p.y, 0.72, hard);
    } else if (p.action === 'farm' || p.action === 'forage' || p.action === 'drink') {
      pushEvent('farm_water', p.x, p.y, 0.48, p.action === 'drink' ? 0.82 : 0.35);
    }
  }
  // Summarized tape levels (L3/L4) carry people per 16×16 chunk and, at most, a few notable bodies: when valid densities
  // exist they ARE the census (the notables are already inside them), so L3 and L4 sound the same. Each chunk counts by
  // the share of its area inside the camera view; bodies count only when there are no densities.
  let densityPeople = 0;
  let hasDensity = false;
  if (Array.isArray(world.densidades)) {
    const viewMinX = cam.cx - cam.halfW, viewMaxX = cam.cx + cam.halfW, viewMinY = cam.cy - cam.halfH, viewMaxY = cam.cy + cam.halfH;
    for (const d of world.densidades) {
      if (!d || !finite(d.chunkX) || !finite(d.chunkY) || !finite(d.personas) || d.personas < 0) continue;
      hasDensity = true;
      const overlapX = Math.min(viewMaxX, d.chunkX * 16 + 16) - Math.max(viewMinX, d.chunkX * 16);
      const overlapY = Math.min(viewMaxY, d.chunkY * 16 + 16) - Math.max(viewMinY, d.chunkY * 16);
      if (overlapX > 0 && overlapY > 0) densityPeople += d.personas * (overlapX * overlapY) / 256;
    }
  }
  const heardPeople = hasDensity ? densityPeople : visiblePeople;
  const settlement = clamp01((heardPeople / 14) * (0.3 + 0.7 * zoomFactor));

  // Wildlife cues (wolves at night/dusk, grazing herds & tame animals)
  for (const a of world.animals ?? []) {
    if (!a || !finite(a.x) || !finite(a.y)) continue;
    const dx = (a.x + 0.5 - cam.cx) / cam.halfW;
    const dy = (a.y + 0.5 - cam.cy) / cam.halfH;
    if (Math.abs(dx) > 1.2 || Math.abs(dy) > 1.2) continue;
    if (a.species === 'wolf' && night >= 0.4) {
      pushEvent('wildlife', a.x, a.y, 0.75, 0.9);
    } else if (magnitude(a.habituation) >= 0.45 || a.action === 'graze' || a.action === 'flee') {
      pushEvent('wildlife', a.x, a.y, a.action === 'flee' ? 0.55 : 0.36, magnitude(a.habituation) >= 0.45 ? 0.25 : 0.5);
    }
  }

  // Recent poetic milestones (births, meetings, cooperation, inventions) within camera view
  const recent = (Array.isArray(world.events) ? world.events : []).slice(-6);
  for (const ev of recent) {
    if (!ev || !finite(ev.tick) || !finite(world.tick) || ev.tick < world.tick - 6) continue;
    if (ev.kind === 'birth' || ev.kind === 'invention' || ev.kind === 'cooperation' || ev.kind === 'meeting') {
      const ex = finite(ev.x) ? ev.x : cam.cx;
      const ey = finite(ev.y) ? ev.y : cam.cy;
      pushEvent('social_chime', ex, ey, ev.kind === 'birth' ? 0.85 : 0.58, ev.kind === 'birth' ? 0.8 : 0.5);
    }
  }

  // Keep at most 4 highest-priority diverse events
  events.sort((a, b) => b.gain - a.gain);
  const picked: AcousticEvent[] = [];
  const seenKinds = new Set<AcousticEventKind>();
  for (const ev of events) {
    if (picked.length >= 4) break;
    if (seenKinds.has(ev.kind) && picked.length >= 2) continue;
    seenKinds.add(ev.kind);
    picked.push(ev);
  }

  return { wind, water, rain, night, hearth, settlement, birds, zoomFactor, events: picked };
}

// ───────────────────────────── Mix calibration (pure, shared with the offline test) ─────────────────────────────

export type NoiseColor = 'brown' | 'pink';

/** Filter and source of each continuous bed; the engine builds exactly these and the test renders them offline. */
export const BED_PROFILE = {
  wind: { noise: 'brown', type: 'bandpass', frequency: 330, q: 0.5 },
  water: { noise: 'pink', type: 'bandpass', frequency: 820, q: 0.75 },
  rain: { noise: 'pink', type: 'highpass', frequency: 1500, q: 0.6 },
  hearth: { noise: 'brown', type: 'lowpass', frequency: 240, q: 0.7 },
  murmur: { noise: 'brown', type: 'bandpass', frequency: 480, q: 1.2 },
} as const satisfies Record<string, { noise: NoiseColor; type: BiquadFilterType; frequency: number; q: number }>;
export type BedName = keyof typeof BED_PROFILE;

/** RMS of each bed's filtered noise at unit gain (wind includes its 0,78 gust level; night = both cricket voices),
 * measured offline at 48 kHz; tests/v23-soundscape.test.ts re-renders the beds and checks these within 1 dB. */
export const BED_UNIT_RMS: Record<BedName | 'night', number> = {
  wind: 0.120,
  water: 0.174,
  rain: 0.302,
  hearth: 0.195,
  murmur: 0.110,
  night: 0.427,
};

/** Linear bed gain at scene value 1 (before the master). With the master at volume 0,55 a full bed sits around
 * wind −15, water −14, rain −15, hearth −18, murmur −24 and night −24 dBFS RMS. Rendered in Chromium
 * (OfflineAudioContext, limiter included) at volume 0,5 a whole view measures: meadow −19,7, forest −16,2, shore −16,4,
 * clear night −19,5, rainy night in a forest −16 dBFS RMS, peaks ≤ −4,4 dBFS; the wind swings ≈ 8 dB over 40 s. */
export const BED_LEVEL: Record<BedName | 'night', number> = {
  wind: 3.1,
  water: 2.35,
  rain: 1.2,
  hearth: 1.3,
  murmur: 1.15,
  night: 0.3,
};

/** Master gain at volume 1 (the limiter after it catches the transients). */
export const MASTER_CEILING = 1;
/** Estimated RMS ceiling of all the beds together (−14 dBFS): a storm over a river at full volume is scaled down to it,
 * which keeps the rendered peaks under 0 dBFS (noise crest ≈ 12 dB) even before the limiter. */
export const MIX_CEILING_RMS = 0.2;

/** Peak limiter after the master (hard knee: below the threshold it does nothing). */
export const LIMITER = { threshold: -6, knee: 0, ratio: 20, attack: 0.003, release: 0.25 } as const;
/** Automatic make-up gain the Web Audio compressor applies (spec: (1 / fullRangeGain)^0,6, with fullRangeGain the
 * curve's output for a 0 dBFS input); the engine trims it back out. With a hard knee: −0,6 · threshold · (1 − 1/ratio). */
export const LIMITER_MAKEUP_DB = -0.6 * LIMITER.threshold * (1 - 1 / LIMITER.ratio);

/** Perceptual master curve: 0,3 → −12,5 dB, 0,55 → −6 dB, 1 → 0 dB; 0 is silence, never negative or NaN. */
export function masterGainFor(volume: number): number {
  const v = clamp01(volume);
  return v <= 0 ? 0 : MASTER_CEILING * Math.pow(v, 1.2);
}

export interface MixTargets {
  master: number;
  wind: number;
  /** Base centre frequency of the wind band (the 0,12 Hz LFO moves around it). */
  windFrequency: number;
  water: number;
  rain: number;
  hearth: number;
  murmur: number;
  night: number;
}

const BED_KEYS = ['wind', 'water', 'rain', 'hearth', 'murmur', 'night'] as const;
/** Scene values are amplitudes in [0, 1]; a gentle power law keeps weak cues (a meadow breeze, a far spring) audible. */
const perceptual = (v: number): number => Math.pow(clamp01(v), 0.6);

/** Estimated RMS (linear, per channel) of the continuous beds for some gain targets. */
export function estimateMixRms(mix: MixTargets): number {
  let power = 0;
  for (const key of BED_KEYS) power += (mix[key] * BED_UNIT_RMS[key]) ** 2;
  const rms = mix.master * Math.sqrt(power);
  return Number.isFinite(rms) ? rms : 0;
}

/** Pure gain targets of every bed for a scene and a volume (what `update()` ramps towards). Always finite, and the
 * beds are scaled down together whenever the estimate would pass `MIX_CEILING_RMS`. */
export function mixTargets(scene: AcousticScene, volume: number, silent = false): MixTargets {
  const zoom = clamp01(scene.zoomFactor);
  const mix: MixTargets = {
    master: silent ? 0 : masterGainFor(volume),
    wind: perceptual(scene.wind) * BED_LEVEL.wind,
    windFrequency: BED_PROFILE.wind.frequency + (1 - zoom) * 160 + clamp01(scene.wind) * 120,
    water: perceptual(scene.water) * BED_LEVEL.water,
    rain: perceptual(scene.rain) * BED_LEVEL.rain,
    hearth: perceptual(scene.hearth) * BED_LEVEL.hearth,
    murmur: perceptual(scene.settlement) * BED_LEVEL.murmur,
    night: clamp01(scene.night) * BED_LEVEL.night * (0.55 + 0.45 * zoom),
  };
  const estimate = estimateMixRms(mix);
  if (estimate > MIX_CEILING_RMS) {
    const scale = MIX_CEILING_RMS / estimate;
    for (const key of BED_KEYS) mix[key] *= scale;
  }
  return mix;
}

/**
 * Deterministic noise (LCG, no Math.random) whose loop is seamless: the tail is cross-faded (equal power) into the
 * head, so a looping buffer never clicks at its seam. Brown ≈ −13 dBFS RMS, pink ≈ −10 dBFS RMS, both zero-mean.
 */
export function noiseSamples(length: number, color: NoiseColor, seed = color === 'brown' ? 0x12345678 : 0x87654321): Float32Array {
  const n = Math.max(1, Math.floor(length));
  const fade = Math.min(Math.floor(n / 4), 2048);
  const raw = new Float32Array(n + fade);
  let last = 0;
  let s = seed >>> 0;
  for (let i = 0; i < raw.length; i++) {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    const white = (s / 0x80000000) - 1;
    if (color === 'brown') {
      last = (last + 0.03 * white) / 1.03;
      raw[i] = clamp(last * 3.2, -1, 1);
    } else {
      last = last * 0.72 + white * 0.28;
      raw[i] = clamp(last * 1.4, -1, 1);
    }
  }
  const out = raw.slice(0, n);
  for (let i = 0; i < fade; i++) {
    const a = i / fade;
    out[i] = raw[i]! * Math.sqrt(a) + raw[n + i]! * Math.sqrt(1 - a);
  }
  return out;
}

// ───────────────────────────── Engine ─────────────────────────────

export interface SpatialSoundscapeOptions {
  createContext?: () => AudioContext;
  /** Master volume scalar in [0, 1] (default 0.55, mapped through `masterGainFor`). */
  volume?: number;
  /** How long `start()`/`resume()` wait for a resume the browser may hold until a user gesture (default 350 ms). */
  resumeWaitMs?: number;
  /** Called when the audio context starts or stops running (autoplay unlock, tab hidden, mute). */
  onStateChange?: (sound: SpatialSoundscape) => void;
}

const PENTATONIC_HZ = [261.63, 293.66, 329.63, 392.0, 440.0, 523.25];

/** A one-shot source and the nodes behind it, released (stopped + disconnected) when it ends or on `stop()`. */
interface OneShot { src: AudioScheduledSourceNode; nodes: AudioNode[] }

interface Beds {
  wind: GainNode;
  windFilter: BiquadFilterNode;
  water: GainNode;
  rain: GainNode;
  hearth: GainNode;
  murmur: GainNode;
  night: GainNode;
}

/** Real-time procedural Web Audio spatial soundscape engine. */
export class SpatialSoundscape {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private beds: Beds | null = null;
  private pinkBuffer: AudioBuffer | null = null;
  private sources: AudioScheduledSourceNode[] = [];
  /** One-shots still scheduled or sounding. */
  private oneShots = new Set<OneShot>();
  /** Pending waits for a resume() (each clears its own timer); `stop()` settles them at once. */
  private waiters = new Set<() => void>();
  private starting: Promise<boolean> | null = null;
  private _active = false;
  private _muted = false;
  private _hidden = false;
  private _volume: number;
  private lastBedAt = -Infinity;
  private lastFoleyAt = -Infinity;
  private nextBirdAt = -Infinity;
  private nextDropAt = -Infinity;
  private nextCrackleAt = -Infinity;
  private foleyCounter = 0;
  private _foleyCount = 0;
  private _ambientCount = 0;
  private rngState = 0x2545f491;
  private lastScene: AcousticScene | null = null;

  constructor(private readonly options: SpatialSoundscapeOptions = {}) {
    this._volume = clamp01(options.volume ?? 0.55);
  }

  get active(): boolean { return this._active; }
  get muted(): boolean { return this._muted; }
  get volume(): number { return this._volume; }
  get scene(): AcousticScene | null { return this.lastScene; }
  /** True while the context actually renders audio (a context held by the autoplay policy stays `suspended`). */
  get running(): boolean {
    if (!this._active || !this.ctx) return false;
    const state = (this.ctx as { state?: AudioContextState }).state;
    return state === undefined || state === 'running';
  }
  /** Activity foley played so far (people, animals, milestones). */
  get foleyCount(): number { return this._foleyCount; }
  /** Ambient one-shots played so far (birds, droplets, crackles). */
  get ambientCount(): number { return this._ambientCount; }
  /** One-shots scheduled or still sounding (they release themselves on `ended`). */
  get pendingOneShots(): number { return this.oneShots.size; }
  /** Current master gain target (0 when muted/hidden). */
  get masterTarget(): number { return this._muted || this._hidden ? 0 : masterGainFor(this._volume); }

  /**
   * Builds the graph and asks the context to run. The context is created and `resume()` is called synchronously,
   * so calling `start()` inside a user gesture satisfies Safari/iOS; a resume the browser holds until a gesture does
   * not block: `start()` returns `true` once the graph exists and `running` tells whether it is audible yet.
   */
  start(): Promise<boolean> {
    if (this.starting) return this.starting;
    if (this._active && this.ctx) { const ctx = this.ctx; return this.resume().then(() => this.ctx === ctx && this._active); }
    const Ctor = typeof AudioContext !== 'undefined' ? AudioContext
      : (globalThis as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext; // Safari < 14.1
    const factory = this.options.createContext ?? (Ctor ? () => new Ctor() : undefined);
    if (!factory) return Promise.resolve(false);
    let ctx: AudioContext;
    try { ctx = factory(); } catch { return Promise.resolve(false); }
    // callResume() never rejects, so an aborted build() cannot leave an unhandled rejection behind.
    const resumed = this._muted || this._hidden ? Promise.resolve() : this.callResume(ctx);
    try {
      this.build(ctx);
    } catch {
      const committed = this.ctx === ctx;
      this.stop(); // closes it when build() got as far as committing it
      if (!committed) { try { void ctx.close?.()?.catch?.(() => undefined); } catch { /* ignore */ } }
      return Promise.resolve(false);
    }
    // Started muted or in a hidden tab: keep the hardware idle until it is wanted.
    if (this._muted || this._hidden) { try { void this.ctx?.suspend?.()?.catch?.(() => undefined); } catch { /* ignore */ } }
    const run: Promise<boolean> = this.settleWithin(resumed, this.options.resumeWaitMs ?? 350).then(() => {
      if (this.starting === run) this.starting = null;
      if (this.ctx !== ctx || !this._active) return false; // stopped or replaced meanwhile
      this.holdIfUnwanted(ctx);
      return true;
    });
    this.starting = run;
    return run;
  }

  /** Resumes a suspended context (call it inside a user gesture). Resolves with `running`. */
  resume(): Promise<boolean> {
    if (!this._active || !this.ctx) return this.start().then(() => this.running);
    if (this._muted || this._hidden) return Promise.resolve(false);
    const ctx = this.ctx;
    return this.settleWithin(this.callResume(ctx), this.options.resumeWaitMs ?? 350).then(() => {
      if (this.ctx !== ctx) return false;
      this.holdIfUnwanted(ctx);
      return this.running && !this._muted && !this._hidden;
    });
  }

  /**
   * ctx.resume() as a promise that never rejects (a refusal just leaves the context suspended). Whenever the native
   * resume settles — even after the public wait expired, or after a quick mute/unmute or hide/show — the context is
   * reconciled: if this engine is muted or hidden by then, it is suspended again. A replaced context is left alone
   * (`stop()` already closed it).
   */
  private callResume(ctx: AudioContext): Promise<void> {
    const reconcile = (): void => { if (this.ctx === ctx) this.holdIfUnwanted(ctx); };
    try { return Promise.resolve(ctx.resume?.()).then(reconcile, () => undefined); } catch { return Promise.resolve(); }
  }

  /** Muted or hidden while a resume() was resolving: suspend again right away. */
  private holdIfUnwanted(ctx: AudioContext): void {
    if (!this._muted && !this._hidden) return;
    try { void ctx.suspend?.()?.catch?.(() => undefined); } catch { /* ignore */ }
  }

  /** Resolves when `promise` settles or after `ms`, whichever comes first (a held resume() must not block the UI). */
  private settleWithin(promise: Promise<unknown>, ms: number): Promise<void> {
    return new Promise<void>(resolve => {
      let timer: ReturnType<typeof setTimeout> | undefined;
      const done = (): void => {
        if (timer !== undefined) clearTimeout(timer);
        timer = undefined;
        this.waiters.delete(done);
        resolve();
      };
      this.waiters.add(done);
      timer = setTimeout(done, ms);
      promise.then(done, done);
    });
  }

  private build(ctx: AudioContext): void {
    const now = ctx.currentTime;
    const master = ctx.createGain();
    master.gain.setValueAtTime(this.masterTarget, now);
    // Peak limiter: nothing reaches the speakers hot, whatever the volume or the scene. Web Audio adds an automatic
    // make-up gain to every DynamicsCompressorNode; the trim after it undoes it, so below −6 dBFS the mix passes at
    // unity and the volume slider keeps its full range. Mocks and engines without it go direct.
    let out: AudioNode = master;
    if (typeof ctx.createDynamicsCompressor === 'function') {
      try {
        const limiter = ctx.createDynamicsCompressor();
        limiter.threshold?.setValueAtTime?.(LIMITER.threshold, now);
        limiter.knee?.setValueAtTime?.(LIMITER.knee, now);
        limiter.ratio?.setValueAtTime?.(LIMITER.ratio, now);
        limiter.attack?.setValueAtTime?.(LIMITER.attack, now);
        limiter.release?.setValueAtTime?.(LIMITER.release, now);
        const trim = ctx.createGain();
        trim.gain.setValueAtTime(Math.pow(10, -LIMITER_MAKEUP_DB / 20), now);
        master.connect(limiter);
        limiter.connect(trim);
        out = trim;
      } catch {
        out = master;
      }
    }
    out.connect(ctx.destination);
    // Commit early: a failure below goes through stop(), which closes this context.
    this.ctx = ctx;
    this.masterGain = master;

    const rate = Math.max(1, ctx.sampleRate || 48000);
    const makeBuffer = (seconds: number, color: NoiseColor, seed?: number): AudioBuffer => {
      const samples = noiseSamples(rate * seconds, color, seed);
      const buffer = ctx.createBuffer(1, samples.length, rate);
      const data = buffer.getChannelData(0);
      if (typeof data.set === 'function') data.set(samples.subarray(0, data.length));
      return buffer;
    };
    // Different lengths per colour so repetitions never line up.
    const brownBuf = makeBuffer(6.1, 'brown');
    const pinkBuf = makeBuffer(4.3, 'pink');
    this.pinkBuffer = pinkBuf;
    const buffers: Record<NoiseColor, AudioBuffer> = { brown: brownBuf, pink: pinkBuf };

    const loop = (buf: AudioBuffer, offset: number): AudioBufferSourceNode => {
      const src = ctx.createBufferSource();
      src.buffer = buf;
      src.loop = true;
      src.start(now, offset);
      this.sources.push(src);
      return src;
    };
    const pan = (node: AudioNode, value: number): AudioNode => {
      if (typeof ctx.createStereoPanner !== 'function') return node;
      const panner = ctx.createStereoPanner();
      panner.pan.setValueAtTime(value, now);
      node.connect(panner);
      return panner;
    };
    /** Bed: one or two decorrelated loops (wide stereo) → filter → [shaper] → gain (starts at 0) → master. */
    const bed = (name: BedName, offsets: number[], shaper?: GainNode): { gain: GainNode; filter: BiquadFilterNode } => {
      const profile = BED_PROFILE[name];
      const filter = ctx.createBiquadFilter();
      filter.type = profile.type;
      filter.frequency.setValueAtTime(profile.frequency, now);
      filter.Q.setValueAtTime(profile.q, now);
      // Two loops panned ±0,7 keep each channel at the level of one mono loop (equal-power panning, uncorrelated).
      offsets.forEach((offset, i) => {
        const src = loop(buffers[profile.noise], offset);
        if (offsets.length > 1) pan(src, i === 0 ? -0.7 : 0.7).connect(filter);
        else src.connect(filter);
      });
      const gain = ctx.createGain();
      gain.gain.setValueAtTime(0, now);
      if (shaper) { filter.connect(shaper); shaper.connect(gain); } else filter.connect(gain);
      gain.connect(master);
      return { gain, filter };
    };
    /** Slow modulator added to an AudioParam (a missing node in a mock just skips the motion). */
    const lfo = (frequency: number, depth: number, target: AudioParam, type: OscillatorType = 'sine', smoothHz = 0): void => {
      try {
        const osc = ctx.createOscillator();
        osc.type = type;
        osc.frequency.setValueAtTime(frequency, now);
        const amount = ctx.createGain();
        amount.gain.setValueAtTime(depth, now);
        if (smoothHz > 0) {
          const smooth = ctx.createBiquadFilter();
          smooth.type = 'lowpass';
          smooth.frequency.setValueAtTime(smoothHz, now);
          osc.connect(smooth);
          smooth.connect(amount);
        } else osc.connect(amount);
        amount.connect(target);
        osc.start(now);
        this.sources.push(osc);
      } catch { /* static bed instead of a breathing one */ }
    };

    // Wind that breathes: 0,12 Hz on the band, two incommensurate gust LFOs on the level.
    const gust = ctx.createGain();
    gust.gain.setValueAtTime(0.78, now);
    const wind = bed('wind', [0, 2.9], gust);
    lfo(0.12, 140, wind.filter.frequency);
    lfo(0.047, 0.22, gust.gain);
    lfo(0.19, 0.1, gust.gain);
    // Brook: the band wanders a little so it burbles instead of hissing.
    const water = bed('water', [0.7, 2.6]);
    lfo(0.27, 90, water.filter.frequency);
    const rain = bed('rain', [1.9, 3.7]);
    const hearth = bed('hearth', [4.4]);
    const murmur = bed('murmur', [1.3]);
    lfo(0.09, 120, murmur.filter.frequency);

    // Night chorus: two cricket voices (≈4,3 and 4,75 kHz carriers, ~30 Hz pulses grouped in ~2 chirps/s), left & right.
    const night = ctx.createGain();
    night.gain.setValueAtTime(0, now);
    night.connect(master);
    for (const voice of this.canTone(ctx) ? [{ hz: 4300, pulse: 31, chirp: 1.9, side: -0.55 }, { hz: 4750, pulse: 27, chirp: 2.45, side: 0.6 }] : []) {
      const carrier = ctx.createOscillator();
      carrier.type = 'sine';
      carrier.frequency.setValueAtTime(voice.hz, now);
      const pulses = ctx.createGain();
      pulses.gain.setValueAtTime(0.5, now);
      const chirps = ctx.createGain();
      chirps.gain.setValueAtTime(0.5, now);
      carrier.connect(pulses);
      pulses.connect(chirps);
      pan(chirps, voice.side).connect(night);
      carrier.start(now);
      this.sources.push(carrier);
      lfo(voice.pulse, 0.5, pulses.gain);
      lfo(voice.chirp, 0.5, chirps.gain, 'square', 22);
    }

    this.beds = { wind: wind.gain, windFilter: wind.filter, water: water.gain, rain: rain.gain, hearth: hearth.gain, murmur: murmur.gain, night };
    try {
      (ctx as { onstatechange: unknown }).onstatechange = () => { if (this.ctx === ctx) this.options.onStateChange?.(this); };
    } catch { /* read-only in some mocks */ }
    this._active = true;
  }

  /** Engines (or mocks) without oscillators keep the noise beds and noise foley; tonal voices are skipped. */
  private canTone(ctx: AudioContext | null = this.ctx): boolean {
    return !!ctx && typeof ctx.createOscillator === 'function';
  }

  setVolume(volume: number): void {
    this._volume = clamp01(volume);
    this.syncMaster();
  }

  setMuted(muted: boolean): void {
    this._muted = !!muted;
    this.syncMaster();
    if (this.ctx) {
      if (this._muted || this._hidden) void this.ctx.suspend?.()?.catch?.(() => undefined);
      else void this.callResume(this.ctx);
    }
  }

  setHidden(hidden: boolean): void {
    this._hidden = !!hidden;
    this.syncMaster();
    if (this.ctx) {
      if (this._muted || this._hidden) void this.ctx.suspend?.()?.catch?.(() => undefined);
      else void this.callResume(this.ctx);
    }
  }

  private syncMaster(): void {
    if (!this.ctx || !this.masterGain) return;
    const now = this.ctx.currentTime;
    const target = this.masterTarget;
    if (typeof this.masterGain.gain.setTargetAtTime === 'function') {
      this.masterGain.gain.setTargetAtTime(target, now, 0.12);
    } else {
      this.masterGain.gain.setValueAtTime(target, now);
    }
  }

  private rand(): number {
    this.rngState = (Math.imul(this.rngState, 1664525) + 1013904223) >>> 0;
    return this.rngState / 0x100000000;
  }

  /**
   * Follows the visible scene. `force` skips the 200 ms throttle (call it right after the audio starts or the tab
   * returns, so the beds fade in at once); `foley: false` keeps the beds alive on a paused world or a stopped tape
   * without repeating one-shots over a frozen frame.
   */
  update(world: WorldView, camera?: SoundCamera, nowMs = performance.now(), opts: { foley?: boolean; force?: boolean } = {}): void {
    if (!this._active || !this.ctx || !this.beds || this._muted || this._hidden) return;
    if (!opts.force && nowMs - this.lastBedAt < 200) return;
    this.lastBedAt = nowMs;

    const scene = analyzeSoundscape(world, camera);
    this.lastScene = scene;
    const mix = mixTargets(scene, this._volume);
    const t = this.ctx.currentTime;
    const ramp = (param: AudioParam, value: number, tau = 0.45) => {
      if (!Number.isFinite(value)) return;
      if (typeof param.setTargetAtTime === 'function') param.setTargetAtTime(value, t, tau);
      else param.setValueAtTime(value, t);
    };

    ramp(this.beds.wind.gain, mix.wind, 0.6);
    ramp(this.beds.windFilter.frequency, mix.windFrequency, 0.8);
    ramp(this.beds.water.gain, mix.water, 0.5);
    ramp(this.beds.rain.gain, mix.rain, 0.6);
    ramp(this.beds.hearth.gain, mix.hearth, 0.5);
    ramp(this.beds.murmur.gain, mix.murmur, 0.8);
    ramp(this.beds.night.gain, mix.night, 0.9);

    if (opts.foley === false) return;
    // A suspended context has a frozen clock: anything scheduled now would pile up and fire all at once on resume.
    if (!this.running || this._volume <= 0) return;

    // Rate-limited spatialized foley (at most 1 gentle sound every ~700 ms)
    if (scene.events.length > 0 && nowMs - this.lastFoleyAt >= 700) {
      this.lastFoleyAt = nowMs;
      const ev = scene.events[this.foleyCounter % scene.events.length]!;
      this.foleyCounter++;
      this.triggerFoley(ev);
    }
    // Sparse ambient life: bird trills by day, droplets near water, crackles at hearths.
    if (scene.birds > 0.08 && nowMs >= this.nextBirdAt) {
      if (Number.isFinite(this.nextBirdAt)) this.birdCall(scene.birds);
      this.nextBirdAt = nowMs + 1400 + (1 - scene.birds) * 5200 + this.rand() * 2600;
    }
    if (scene.water > 0.22 && nowMs >= this.nextDropAt) {
      if (Number.isFinite(this.nextDropAt)) this.droplet(scene.water);
      this.nextDropAt = nowMs + 300 + (1 - scene.water) * 1300 + this.rand() * 700;
    }
    if (scene.hearth > 0.15 && nowMs >= this.nextCrackleAt) {
      if (Number.isFinite(this.nextCrackleAt)) this.crackle(scene.hearth);
      this.nextCrackleAt = nowMs + 120 + (1 - scene.hearth) * 700 + this.rand() * 420;
    }
  }

  /** Envelope → [panner] → master; returns the envelope gain and every node of the chain (to release later). */
  private voice(pan: number): { env: GainNode; chain: AudioNode[] } {
    const ctx = this.ctx!;
    const env = ctx.createGain();
    const chain: AudioNode[] = [env];
    let tail: AudioNode = env;
    if (typeof ctx.createStereoPanner === 'function') {
      const panner = ctx.createStereoPanner();
      panner.pan.setValueAtTime(clamp(pan, -0.85, 0.85), ctx.currentTime);
      env.connect(panner);
      tail = panner;
      chain.push(panner);
    }
    tail.connect(this.masterGain!);
    return { env, chain };
  }

  /** Keeps a one-shot until it ends (then it disconnects itself) so `stop()` can silence it too. */
  private track(src: AudioScheduledSourceNode, nodes: AudioNode[]): void {
    const shot: OneShot = { src, nodes };
    this.oneShots.add(shot);
    try { src.onended = () => this.release(shot, false); } catch { /* read-only in some mocks */ }
  }

  private release(shot: OneShot, stopNow: boolean): void {
    if (!this.oneShots.delete(shot)) return;
    if (stopNow) { try { shot.src.stop(); } catch { /* not started or already stopped */ } }
    for (const node of [shot.src, ...shot.nodes]) { try { node.disconnect(); } catch { /* ignore */ } }
  }

  private envelope(env: GainNode, at: number, peak: number, attack: number, duration: number): void {
    env.gain.setValueAtTime(0.0001, at);
    env.gain.linearRampToValueAtTime?.(Math.max(0.0005, peak), at + attack);
    env.gain.exponentialRampToValueAtTime?.(0.0001, at + duration);
  }

  /** Short filtered noise burst (wood/stone knock, crackle, swish). */
  private noiseBurst(at: number, duration: number, type: BiquadFilterType, frequency: number, q: number, peak: number, pan: number): void {
    const ctx = this.ctx;
    if (!ctx || !this.pinkBuffer) return;
    const src = ctx.createBufferSource();
    src.buffer = this.pinkBuffer;
    const filter = ctx.createBiquadFilter();
    filter.type = type;
    filter.frequency.setValueAtTime(frequency, at);
    filter.Q.setValueAtTime(q, at);
    const { env, chain } = this.voice(pan);
    this.envelope(env, at, peak, 0.003, duration);
    src.connect(filter);
    filter.connect(env);
    src.start(at, this.rand() * 3.5, duration + 0.05);
    this.track(src, [filter, ...chain]);
  }

  private tone(type: OscillatorType, at: number, frequency: number, peak: number, attack: number, duration: number, pan: number, glideTo?: number): void {
    const ctx = this.ctx;
    if (!ctx || !this.canTone(ctx)) return;
    const osc = ctx.createOscillator();
    osc.type = type;
    osc.frequency.setValueAtTime(frequency, at);
    if (glideTo) osc.frequency.exponentialRampToValueAtTime?.(Math.max(20, glideTo), at + duration * 0.8);
    const { env, chain } = this.voice(pan);
    this.envelope(env, at, peak, attack, duration);
    osc.connect(env);
    osc.start(at);
    osc.stop(at + duration + 0.05);
    this.track(osc, chain);
  }

  private triggerFoley(ev: AcousticEvent): void {
    if (!this.ctx || !this.masterGain) return;
    const now = this.ctx.currentTime + 0.01;
    const g = clamp01(ev.gain);
    this._foleyCount++;
    if (ev.kind === 'wood_stone') {
      // Soft knock: a low body thump plus a short woody/stony click (harder = brighter).
      const base = 110 + ev.pitchHint * 150;
      this.tone('triangle', now, base, g * 0.55, 0.004, 0.14, ev.pan, base * 0.6);
      this.noiseBurst(now, 0.05, 'bandpass', 1300 + ev.pitchHint * 1700, 1.6, g * 0.6, ev.pan);
    } else if (ev.kind === 'forge') {
      // Small metallic ping with a tap.
      const base = 620 + ev.pitchHint * 680;
      this.tone('sine', now, base, g * 0.22, 0.003, 0.5, ev.pan);
      this.noiseBurst(now, 0.03, 'highpass', 2500, 0.7, g * 0.35, ev.pan);
    } else if (ev.kind === 'farm_water') {
      // Hoe/scoop swish and, when drinking, a bright water blip.
      this.noiseBurst(now, 0.16, 'bandpass', 900 + ev.pitchHint * 600, 0.9, g * 0.4, ev.pan);
      const base = 360 + ev.pitchHint * 420;
      this.tone('sine', now + 0.03, base, g * 0.16, 0.008, 0.14, ev.pan, base * 1.6);
    } else if (ev.kind === 'wildlife') {
      if (ev.pitchHint >= 0.8 && this.canTone()) {
        // Distant soft wolf howl: slow swell and a rising-falling glide.
        const osc = this.ctx.createOscillator();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(300, now);
        osc.frequency.linearRampToValueAtTime?.(420, now + 0.45);
        osc.frequency.linearRampToValueAtTime?.(270, now + 1.4);
        const { env, chain } = this.voice(ev.pan);
        this.envelope(env, now, g * 0.18, 0.3, 1.5);
        osc.connect(env);
        osc.start(now);
        osc.stop(now + 1.55);
        this.track(osc, chain);
      } else if (ev.pitchHint < 0.8) {
        // Calm herd/fauna low murmur.
        this.tone('triangle', now, 140 + ev.pitchHint * 120, g * 0.2, 0.05, 0.35, ev.pan, 120 + ev.pitchHint * 100);
      }
    } else {
      // social_chime: two warm pentatonic notes, the second a step above.
      const i = this.foleyCounter % PENTATONIC_HZ.length;
      const octave = ev.pitchHint > 0.65 ? 1.5 : 1;
      this.tone('triangle', now, PENTATONIC_HZ[i]! * octave, g * 0.2, 0.02, 1.2, ev.pan);
      this.tone('sine', now + 0.18, PENTATONIC_HZ[(i + 2) % PENTATONIC_HZ.length]! * octave, g * 0.16, 0.02, 1.3, ev.pan * 0.6);
    }
  }

  private birdCall(level: number): void {
    if (!this.ctx || !this.masterGain || !this.canTone()) return;
    this._ambientCount++;
    const ctx = this.ctx;
    const start = ctx.currentTime + 0.02;
    const osc = ctx.createOscillator();
    osc.type = 'sine';
    const { env, chain } = this.voice((this.rand() - 0.5) * 1.4);
    env.gain.setValueAtTime(0.0001, start);
    const base = 2300 + this.rand() * 1700;
    const notes = 2 + Math.floor(this.rand() * 4);
    const peak = 0.08 + clamp01(level) * 0.12;
    let t = start;
    for (let n = 0; n < notes; n++) {
      const f = base * (1 + (this.rand() - 0.5) * 0.35);
      const dur = 0.05 + this.rand() * 0.07;
      osc.frequency.setValueAtTime(f * 1.08, t);
      osc.frequency.exponentialRampToValueAtTime?.(f * 0.9, t + dur);
      env.gain.setValueAtTime(0.0001, t);
      env.gain.linearRampToValueAtTime?.(peak, t + 0.012);
      env.gain.exponentialRampToValueAtTime?.(0.0001, t + dur);
      t += dur + 0.025 + this.rand() * 0.05;
    }
    osc.connect(env);
    osc.start(start);
    osc.stop(t + 0.05);
    this.track(osc, chain);
  }

  private droplet(level: number): void {
    if (!this.ctx || !this.masterGain || !this.canTone()) return;
    this._ambientCount++;
    const f = 480 + this.rand() * 520;
    this.tone('sine', this.ctx.currentTime + 0.01, f, 0.06 + clamp01(level) * 0.08, 0.004, 0.07, (this.rand() - 0.5) * 1.3, f * 1.9);
  }

  private crackle(level: number): void {
    if (!this.ctx || !this.pinkBuffer) return;
    this._ambientCount++;
    this.noiseBurst(this.ctx.currentTime + 0.01, 0.018 + this.rand() * 0.02, 'highpass', 1800 + this.rand() * 1500, 0.8, 0.12 + clamp01(level) * 0.2, (this.rand() - 0.5) * 0.5);
  }

  stop(): void {
    for (const shot of [...this.oneShots]) this.release(shot, true);
    for (const settle of [...this.waiters]) settle(); // clears its timer; a pending start() then reports false
    for (const src of this.sources) {
      try { src.stop(); } catch { /* already stopped */ }
      try { src.disconnect(); } catch { /* ignore */ }
    }
    this.sources = [];
    if (this.ctx) {
      try { (this.ctx as { onstatechange: unknown }).onstatechange = null; } catch { /* ignore */ }
      try { void this.ctx.close?.()?.catch?.(() => undefined); } catch { /* ignore */ }
    }
    this.ctx = null;
    this.masterGain = null;
    this.beds = null;
    this.pinkBuffer = null;
    this.starting = null;
    this._active = false;
    this.lastBedAt = -Infinity;
    this.lastFoleyAt = -Infinity;
    this.nextBirdAt = -Infinity;
    this.nextDropAt = -Infinity;
    this.nextCrackleAt = -Infinity;
  }
}
