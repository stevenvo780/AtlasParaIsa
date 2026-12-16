/**
 * Paisaje sonoro espacial y procedural en el cliente (Web Audio API).
 * Sigue el encuadre y el zoom: camas de viento, agua, lluvia, coro de día y noche y crepitar de hogar,
 * más foley paneado de actividad y fauna. No pide audio al servidor ni descarga muestras.
 * Las camas se oyen al volumen por defecto (≈ −20…−14 dBFS RMS en una vista típica a 0,5–0,6), pasan por un
 * limitador suave y respiran con LFO lentos en el viento y el agua; la noche son grillos pulsados, el día añade
 * trinos sueltos, el agua gotas y el hogar crepitar.
 */
import type { WorldView } from '../shared/types.js';

/** Encuadre de la cámara en teselas. Sin cámara válida se usa el origen y el tamaño del mundo. */
export interface SoundCamera {
  x: number;
  y: number;
  width: number;
  height: number;
  zoom?: number;
}

/** Familia de foley: golpe de obra, fragua, agua de labranza, fauna o campanilla social. */
export type AcousticEventKind = 'wood_stone' | 'forge' | 'farm_water' | 'wildlife' | 'social_chime';

/** Un golpe de foley ya situado respecto al centro de la cámara. */
export interface AcousticEvent {
  kind: AcousticEventKind;
  /** Paneo estéreo en [−0,85, 0,85] (− = a la izquierda del centro, + = a la derecha). */
  pan: number;
  /** Sonoridad de proximidad y zoom, normalizada en [0, 1]. */
  gain: number;
  /** Pista opcional de tono o timbre en [0, 1] (p. ej. dureza alta de Fe o el tono de la especie). */
  pitchHint: number;
}

/** Intensidades de cama en [0, 1] y los eventos de foley ya elegidos para este encuadre. */
export interface AcousticScene {
  wind: number;
  water: number;
  rain: number;
  night: number;
  hearth: number;
  settlement: number;
  /** Actividad de aves de día sobre tierra verde a la vista (el coro del alba es el más fuerte), en [0, 1]. */
  birds: number;
  zoomFactor: number;
  events: AcousticEvent[];
}

const clamp = (v: number, lo: number, hi: number): number => (v < lo ? lo : v > hi ? hi : v);
const clamp01 = (v: number): number => (Number.isFinite(v) ? clamp(v, 0, 1) : 0);
const finite = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
/** Magnitud leída del cable: un no finito (NaN, ±Infinity) cuenta como ausente, nunca como «mucho» (Principio VI). */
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

/** Analizador acústico determinista del encuadre visible (válido en Node y en el navegador).
 * Tolera la vista en vivo, fotogramas de cinta y niveles resumidos: cualquier lista puede faltar, y un
 * nivel resumido oye sus asentamientos por `densidades`, pesadas por cuánto de cada trozo cae en la vista. */
export function analyzeSoundscape(world: WorldView, camera?: SoundCamera): AcousticScene {
  const cam = resolveCamera(world, camera);
  const zoomFactor = clamp01((cam.zoom - 6) / 30); // 0 = lejos, en altura; 1 = cerca, a ras de suelo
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
  // Sin teselas (un nivel de cinta resumido) el suelo es desconocido: un coro genérico tenue, no silencio.
  const greenShare = tileWeightSum > 0 ? greenScore * invTiles : 0.2;
  const birds = clamp01(dayness * greenShare * 1.4 * (0.3 + 0.7 * zoomFactor) * (world.weather === 'rain' ? 0.35 : 1));

  // Hogares, hornos y estructuras cerca del centro de la cámara.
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

  // Gente visible y foley de actividad ya situado en el estéreo.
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
  // Los niveles de cinta resumidos (L3/L4) traen gente por trozo de 16×16 y, como mucho, unos pocos cuerpos notables:
  // si hay densidades válidas, ELLAS son el censo (los notables ya van dentro), así que L3 y L4 suenan igual. Cada trozo
  // cuenta por la fracción de su área dentro de la vista; los cuerpos solo cuentan cuando no hay densidades.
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

  // Fauna: lobos de noche o atardecer, rebaños que pastan y animales habituados.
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

  // Hitos recientes (nacimientos, encuentros, cooperación, invenciones) dentro de la vista.
  const recent = (Array.isArray(world.events) ? world.events : []).slice(-6);
  for (const ev of recent) {
    if (!ev || !finite(ev.tick) || !finite(world.tick) || ev.tick < world.tick - 6) continue;
    if (ev.kind === 'birth' || ev.kind === 'invention' || ev.kind === 'cooperation' || ev.kind === 'meeting') {
      const ex = finite(ev.x) ? ev.x : cam.cx;
      const ey = finite(ev.y) ? ev.y : cam.cy;
      pushEvent('social_chime', ex, ey, ev.kind === 'birth' ? 0.85 : 0.58, ev.kind === 'birth' ? 0.8 : 0.5);
    }
  }

  // Como mucho 4 eventos, los de más ganancia y de familias distintas.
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

// Calibración de la mezcla: pura y compartida con el test offline.

/** Color del ruido de una cama: marrón (viento, hogar, murmullo) o rosa (agua, lluvia). */
export type NoiseColor = 'brown' | 'pink';

/** Filtro y fuente de cada cama continua; el motor construye exactamente esto y el test lo renderiza offline. */
export const BED_PROFILE = {
  wind: { noise: 'brown', type: 'bandpass', frequency: 330, q: 0.5 },
  water: { noise: 'pink', type: 'bandpass', frequency: 820, q: 0.75 },
  rain: { noise: 'pink', type: 'highpass', frequency: 1500, q: 0.6 },
  hearth: { noise: 'brown', type: 'lowpass', frequency: 240, q: 0.7 },
  murmur: { noise: 'brown', type: 'bandpass', frequency: 480, q: 1.2 },
} as const satisfies Record<string, { noise: NoiseColor; type: BiquadFilterType; frequency: number; q: number }>;
export type BedName = keyof typeof BED_PROFILE;

/** RMS del ruido filtrado de cada cama a ganancia unidad (el viento incluye su nivel de ráfaga 0,78; la noche son las dos voces de grillo),
 * medido offline a 48 kHz; tests/v23-soundscape.test.ts vuelve a renderizar las camas y los comprueba a 1 dB. */
export const BED_UNIT_RMS: Record<BedName | 'night', number> = {
  wind: 0.120,
  water: 0.174,
  rain: 0.302,
  hearth: 0.195,
  murmur: 0.110,
  night: 0.427,
};

/** Ganancia lineal de la cama con valor de escena 1 (antes del master). Con el master a volumen 0,55 una cama llena queda
 * cerca de viento −15, agua −14, lluvia −15, hogar −18, murmullo −24 y noche −24 dBFS RMS. Renderizado en Chromium
 * (OfflineAudioContext, con limitador) a volumen 0,5 una vista entera mide: pradera −19,7, bosque −16,2, orilla −16,4,
 * noche despejada −19,5, noche de lluvia en un bosque −16 dBFS RMS, picos ≤ −4,4 dBFS; el viento oscila ≈ 8 dB en 40 s. */
export const BED_LEVEL: Record<BedName | 'night', number> = {
  wind: 3.1,
  water: 2.35,
  rain: 1.2,
  hearth: 1.3,
  murmur: 1.15,
  night: 0.3,
};

/** Ganancia del master a volumen 1 (el limitador que va detrás atrapa los transitorios). */
export const MASTER_CEILING = 1;
/** Techo de RMS estimado de todas las camas juntas (−14 dBFS): una tormenta sobre un río a volumen lleno se escala hasta ahí,
 * y así los picos renderizados se quedan bajo 0 dBFS (cresta del ruido ≈ 12 dB) incluso antes del limitador. */
export const MIX_CEILING_RMS = 0.2;

/** Limitador de picos después del master (codo duro: por debajo del umbral no hace nada). */
export const LIMITER = { threshold: -6, knee: 0, ratio: 20, attack: 0.003, release: 0.25 } as const;
/** Ganancia de compensación que el compresor de Web Audio aplica sola (spec: (1 / fullRangeGain)^0,6, con fullRangeGain la
 * salida de la curva para una entrada de 0 dBFS); el motor la recorta de vuelta. Con codo duro: −0,6 · threshold · (1 − 1/ratio). */
export const LIMITER_MAKEUP_DB = -0.6 * LIMITER.threshold * (1 - 1 / LIMITER.ratio);

/** Curva perceptual del master: 0,3 → −12,5 dB, 0,55 → −6 dB, 1 → 0 dB; 0 es silencio, nunca negativo ni NaN. */
export function masterGainFor(volume: number): number {
  const v = clamp01(volume);
  return v <= 0 ? 0 : MASTER_CEILING * Math.pow(v, 1.2);
}

/** Ganancias objetivo de cada cama y del master, ya finitas, antes de la rampa de `update()`. */
export interface MixTargets {
  master: number;
  wind: number;
  /** Frecuencia central de base de la banda de viento (el LFO de 0,12 Hz se mueve alrededor). */
  windFrequency: number;
  water: number;
  rain: number;
  hearth: number;
  murmur: number;
  night: number;
}

const BED_KEYS = ['wind', 'water', 'rain', 'hearth', 'murmur', 'night'] as const;
/** Los valores de escena son amplitudes en [0, 1]; una ley de potencia suave deja audibles las pistas débiles (brisa de pradera, manantial lejano). */
const perceptual = (v: number): number => Math.pow(clamp01(v), 0.6);

/** RMS estimado (lineal, por canal) de las camas continuas para unas ganancias objetivo. */
export function estimateMixRms(mix: MixTargets): number {
  let power = 0;
  for (const key of BED_KEYS) power += (mix[key] * BED_UNIT_RMS[key]) ** 2;
  const rms = mix.master * Math.sqrt(power);
  return Number.isFinite(rms) ? rms : 0;
}

/** Ganancias objetivo de cada cama para una escena y un volumen (hacia donde rampa `update()`). Siempre finitas, y las
 * camas se bajan juntas cuando la estimación pasaría de `MIX_CEILING_RMS`. */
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
 * Ruido determinista (LCG, sin Math.random) cuyo bucle no tiene costura: la cola se funde (potencia igual) con la
 * cabeza, así que un búfer en loop no hace clic en la junta. Marrón ≈ −13 dBFS RMS, rosa ≈ −10 dBFS RMS, ambos de media cero.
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

/** Opciones del motor en tiempo real. El volumen por defecto es 0,55, ya pasado por `masterGainFor`. */
export interface SpatialSoundscapeOptions {
  createContext?: () => AudioContext;
  /** Volumen del master en [0, 1] (defecto 0,55, mapeado con `masterGainFor`). */
  volume?: number;
  /** Cuánto esperan `start()` y `resume()` un resume que el navegador puede retener hasta un gesto (defecto 350 ms). */
  resumeWaitMs?: number;
  /** Cuando el contexto empieza o deja de sonar (desbloqueo de autoplay, pestaña oculta, silencio). */
  onStateChange?: (sound: SpatialSoundscape) => void;
}

const PENTATONIC_HZ = [261.63, 293.66, 329.63, 392.0, 440.0, 523.25];

/** Una fuente de un solo golpe y los nodos que la siguen, liberados (parados y desconectados) al terminar o en `stop()`. */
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

/** Motor en tiempo real del paisaje sonoro espacial (Web Audio). */
export class SpatialSoundscape {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private beds: Beds | null = null;
  private pinkBuffer: AudioBuffer | null = null;
  private sources: AudioScheduledSourceNode[] = [];
  /** Golpes aún programados o sonando. */
  private oneShots = new Set<OneShot>();
  /** Esperas pendientes de un resume() (cada una limpia su temporizador); `stop()` las resuelve de golpe. */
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
  /** Cierto mientras el contexto realmente suena (uno retenido por la política de autoplay sigue en `suspended`). */
  get running(): boolean {
    if (!this._active || !this.ctx) return false;
    const state = (this.ctx as { state?: AudioContextState }).state;
    return state === undefined || state === 'running';
  }
  /** Foley de actividad ya reproducido (gente, animales, hitos). */
  get foleyCount(): number { return this._foleyCount; }
  /** Golpes de ambiente ya reproducidos (aves, gotas, crepitar). */
  get ambientCount(): number { return this._ambientCount; }
  /** Golpes programados o aún sonando (se liberan solos en `ended`). */
  get pendingOneShots(): number { return this.oneShots.size; }
  /** Ganancia objetivo del master ahora (0 si está silenciado o la pestaña oculta). */
  get masterTarget(): number { return this._muted || this._hidden ? 0 : masterGainFor(this._volume); }

  /**
   * Construye el grafo y pide al contexto que arranque. El contexto se crea y `resume()` se llama en el mismo turno,
   * así que `start()` dentro de un gesto de usuario cumple Safari/iOS; un resume que el navegador retiene hasta un gesto
   * no bloquea: `start()` devuelve `true` en cuanto existe el grafo, y `running` dice si ya se oye.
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
    // callResume() nunca rechaza, así que un build() abortado no deja una promesa sin manejar.
    const resumed = this._muted || this._hidden ? Promise.resolve() : this.callResume(ctx);
    try {
      this.build(ctx);
    } catch {
      const committed = this.ctx === ctx;
      this.stop(); // lo cierra si build() llegó a dejar el contexto comprometido
      if (!committed) { try { void ctx.close?.()?.catch?.(() => undefined); } catch { /* se ignora */ } }
      return Promise.resolve(false);
    }
    // Arrancó silenciado o en una pestaña oculta: el hardware sigue en reposo hasta que haga falta.
    if (this._muted || this._hidden) { try { void this.ctx?.suspend?.()?.catch?.(() => undefined); } catch { /* se ignora */ } }
    const run: Promise<boolean> = this.settleWithin(resumed, this.options.resumeWaitMs ?? 350).then(() => {
      if (this.starting === run) this.starting = null;
      if (this.ctx !== ctx || !this._active) return false; // se paró o se reemplazó mientras tanto
      this.holdIfUnwanted(ctx);
      return true;
    });
    this.starting = run;
    return run;
  }

  /** Reanuda un contexto suspendido (hay que llamarlo dentro de un gesto de usuario). Resuelve con `running`. */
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
   * `ctx.resume()` como promesa que nunca rechaza (un rechazo deja el contexto suspendido). Cuando el resume nativo
   * termina —aunque la espera pública ya venció, o tras un silencio o un ocultar rápidos— el contexto se reconcilia:
   * si para entonces el motor está silenciado u oculto, se vuelve a suspender. Un contexto reemplazado se deja en paz
   * (`stop()` ya lo cerró).
   */
  private callResume(ctx: AudioContext): Promise<void> {
    const reconcile = (): void => { if (this.ctx === ctx) this.holdIfUnwanted(ctx); };
    try { return Promise.resolve(ctx.resume?.()).then(reconcile, () => undefined); } catch { return Promise.resolve(); }
  }

  /** Silenciado u oculto mientras un resume() resolvía: se suspende otra vez enseguida. */
  private holdIfUnwanted(ctx: AudioContext): void {
    if (!this._muted && !this._hidden) return;
    try { void ctx.suspend?.()?.catch?.(() => undefined); } catch { /* se ignora */ }
  }

  /** Resuelve cuando `promise` termina o al cabo de `ms`, lo que ocurra antes (un resume() retenido no puede bloquear la UI). */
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
    // Limitador de picos: nada llega caliente a los altavoces, sea cual sea el volumen o la escena. Web Audio suma una
    // compensación automática a cada DynamicsCompressorNode; el recorte de después la deshace, así que bajo −6 dBFS la
    // mezcla pasa a ganancia unidad y el control de volumen conserva todo su recorrido. Sin limitador, se va directo.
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
    // Se compromete pronto: un fallo más abajo pasa por stop(), que cierra este contexto.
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
    // Longitudes distintas por color para que las repeticiones no coincidan.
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
    /** Cama: uno o dos bucles sin correlacionar (estéreo ancho) → filtro → [shaper] → ganancia (arranca en 0) → master. */
    const bed = (name: BedName, offsets: number[], shaper?: GainNode): { gain: GainNode; filter: BiquadFilterNode } => {
      const profile = BED_PROFILE[name];
      const filter = ctx.createBiquadFilter();
      filter.type = profile.type;
      filter.frequency.setValueAtTime(profile.frequency, now);
      filter.Q.setValueAtTime(profile.q, now);
      // Dos bucles a ±0,7 dejan cada canal al nivel de un bucle mono (paneo de potencia igual, sin correlacionar).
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
    /** Modulador lento sumado a un AudioParam (si a un mock le falta el nodo, la cama se queda quieta). */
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
      } catch { /* cama quieta en vez de una que respira */ }
    };

    // Viento que respira: 0,12 Hz en la banda y dos LFO de ráfaga inconmensurables en el nivel.
    const gust = ctx.createGain();
    gust.gain.setValueAtTime(0.78, now);
    const wind = bed('wind', [0, 2.9], gust);
    lfo(0.12, 140, wind.filter.frequency);
    lfo(0.047, 0.22, gust.gain);
    lfo(0.19, 0.1, gust.gain);
    // Arroyo: la banda se pasea un poco para que borbotee en vez de silbar.
    const water = bed('water', [0.7, 2.6]);
    lfo(0.27, 90, water.filter.frequency);
    const rain = bed('rain', [1.9, 3.7]);
    const hearth = bed('hearth', [4.4]);
    const murmur = bed('murmur', [1.3]);
    lfo(0.09, 120, murmur.filter.frequency);

    // Coro nocturno: dos voces de grillo (portadoras ≈ 4,3 y 4,75 kHz, pulsos ~30 Hz agrupados en ~2 cantos/s), izquierda y derecha.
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
    } catch { /* solo lectura en algunos mocks */ }
    this._active = true;
  }

  /** Sin osciladores (motor o mock) se quedan las camas de ruido y el foley de ruido; las voces tonales se omiten. */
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
   * Sigue la escena visible. `force` salta la espera de 200 ms (justo al arrancar el audio o al volver la pestaña,
   * para que las camas entren de una vez); `foley: false` mantiene las camas en un mundo en pausa o una cinta parada
   * sin repetir golpes sobre un fotograma congelado.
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
    // Un contexto suspendido tiene el reloj congelado: lo programado ahora se amontonaría y sonaría todo junto al reanudar.
    if (!this.running || this._volume <= 0) return;

    // Foley situado, a lo sumo un sonido suave cada ~700 ms.
    if (scene.events.length > 0 && nowMs - this.lastFoleyAt >= 700) {
      this.lastFoleyAt = nowMs;
      const ev = scene.events[this.foleyCounter % scene.events.length]!;
      this.foleyCounter++;
      this.triggerFoley(ev);
    }
    // Vida ambiente suelta: trinos de día, gotas cerca del agua, crepitar en los hogares.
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

  /** Envolvente → [paneo] → master; devuelve la ganancia de la envolvente y cada nodo de la cadena (para liberarlos). */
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

  /** Retiene un golpe hasta que termina (entonces se desconecta solo), para que `stop()` también pueda callarlo. */
  private track(src: AudioScheduledSourceNode, nodes: AudioNode[]): void {
    const shot: OneShot = { src, nodes };
    this.oneShots.add(shot);
    try { src.onended = () => this.release(shot, false); } catch { /* solo lectura en algunos mocks */ }
  }

  private release(shot: OneShot, stopNow: boolean): void {
    if (!this.oneShots.delete(shot)) return;
    if (stopNow) { try { shot.src.stop(); } catch { /* no había arrancado o ya estaba parado */ } }
    for (const node of [shot.src, ...shot.nodes]) { try { node.disconnect(); } catch { /* se ignora */ } }
  }

  private envelope(env: GainNode, at: number, peak: number, attack: number, duration: number): void {
    env.gain.setValueAtTime(0.0001, at);
    env.gain.linearRampToValueAtTime?.(Math.max(0.0005, peak), at + attack);
    env.gain.exponentialRampToValueAtTime?.(0.0001, at + duration);
  }

  /** Ráfaga corta de ruido filtrado (golpe de madera o piedra, crepitar, roce). */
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
      // Golpe suave: un cuerpo grave y un clic corto de madera o piedra (más duro = más brillante).
      const base = 110 + ev.pitchHint * 150;
      this.tone('triangle', now, base, g * 0.55, 0.004, 0.14, ev.pan, base * 0.6);
      this.noiseBurst(now, 0.05, 'bandpass', 1300 + ev.pitchHint * 1700, 1.6, g * 0.6, ev.pan);
    } else if (ev.kind === 'forge') {
      // Ping metálico corto con un toque.
      const base = 620 + ev.pitchHint * 680;
      this.tone('sine', now, base, g * 0.22, 0.003, 0.5, ev.pan);
      this.noiseBurst(now, 0.03, 'highpass', 2500, 0.7, g * 0.35, ev.pan);
    } else if (ev.kind === 'farm_water') {
      // Roce de azada o cazo y, al beber, un blip de agua brillante.
      this.noiseBurst(now, 0.16, 'bandpass', 900 + ev.pitchHint * 600, 0.9, g * 0.4, ev.pan);
      const base = 360 + ev.pitchHint * 420;
      this.tone('sine', now + 0.03, base, g * 0.16, 0.008, 0.14, ev.pan, base * 1.6);
    } else if (ev.kind === 'wildlife') {
      if (ev.pitchHint >= 0.8 && this.canTone()) {
        // Aullido de lobo, lejano y suave: crece despacio y el tono sube y baja.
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
        // Murmullo grave de rebaño o de fauna en calma.
        this.tone('triangle', now, 140 + ev.pitchHint * 120, g * 0.2, 0.05, 0.35, ev.pan, 120 + ev.pitchHint * 100);
      }
    } else {
      // Campanilla social: dos notas pentatónicas cálidas; la segunda, un grado más arriba.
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
    for (const settle of [...this.waiters]) settle(); // limpia su temporizador; un start() pendiente informa false
    for (const src of this.sources) {
      try { src.stop(); } catch { /* ya estaba parado */ }
      try { src.disconnect(); } catch { /* se ignora */ }
    }
    this.sources = [];
    if (this.ctx) {
      try { (this.ctx as { onstatechange: unknown }).onstatechange = null; } catch { /* se ignora */ }
      try { void this.ctx.close?.()?.catch?.(() => undefined); } catch { /* se ignora */ }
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
