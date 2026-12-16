/**
 * Contrato compartido V21 (servidor y cliente): simulación turbo sin tope, cinta DVR
 * grabada, reproductor de cine a 60 fps y modo solo observador.
 */
import type { WorldView } from './types.js';
import type { TapeChunkEncoding, TapeClientDelta } from './tape-delta.js';
export type { TapeClientDelta } from './tape-delta.js';
export { applyClientTapeDelta, indexTiles } from './tape-delta.js';

/** Punto ligero de la línea de tiempo: lo que usan el scrubber y la chispa del DVR. */
export interface TapeTimelinePoint {
  tick: number;
  day: number;
  phase: WorldView['phase'];
  weather: WorldView['weather'];
  pop: number;
  births: number;
  deaths: number;
  structures: number;
  formulas: number;
  paved: number;
  simHz: number;
}

/** Respuesta de `GET /api/tape/meta`. */
export interface TapeMetaResponse {
  enabled: boolean;
  observerOnly: boolean;
  turbo: boolean;
  minTick: number;
  maxTick: number;
  latestDay: number;
  totalFrames: number;
  keyframeInterval: number;
  simHz: number;
  keyframeTicks: number[];
  timeline: TapeTimelinePoint[];
}

/** Respuesta de `GET /api/tape/chunk?fromTick=T&count=N&x=..&y=..&width=..&height=..[&encoding=full|delta]`. */
export interface TapeChunkResponse {
  fromTick: number;
  toTick: number;
  minTick: number;
  maxTick: number;
  simHz: number;
  hasMore: boolean;
  /** V22: `'full'` (por defecto) llena `frames`; `'delta'` llena `baseFrame` y `deltas` (unas 50 veces menor). */
  encoding?: TapeChunkEncoding;
  frames: WorldView[];
  baseFrame?: WorldView;
  deltas?: TapeClientDelta[];
}
