/**
 * Clasificación pura, en coordenadas del mundo, de un píxel nativo de terreno (16 px) y el color de su materia.
 * Solo lee la plantilla 3×3 de la casilla: bioma, agua, cobertura y tránsito, más temperatura y composición.
 */

/** Lado en píxeles de una casilla nativa de terreno. */
export const TERRAIN_ART = 16;

/** Muestra de una casilla vecina: bioma, agua, cobertura y tránsito. */
export interface FieldSample {
  biome: string;
  water: boolean;
  cover: number;
  traffic: number;
}

/** Píxel ya clasificado: agua, arena, hierba, desgaste y el bioma de tierra ganador. Se rellena in situ. */
export interface FieldPixel {
  corners: [number, number, number, number];
  weights: [number, number, number, number];
  biome: string;
  water: boolean;
  waterValue: number;
  sand: boolean;
  sandEdge: boolean;
  grass: boolean;
  grassEdge: boolean;
  wear: boolean;
  wearEdge: boolean;
  fine: number;
  cover: number;
}

interface BiomeGroup { biome: string; bias: number; mask: number; }
interface FieldQuad {
  indices: [number, number, number, number];
  a: FieldSample; b: FieldSample; c: FieldSample; d: FieldSample;
  coverContrast: number; trafficContrast: number;
  coverThresholdBase: number; coverThresholdScale: number;
  trafficThresholdBase: number; trafficThresholdScale: number;
  coverVertical: boolean; trafficVertical: boolean;
  waterMask: number;
  saddle: 0 | 1 | 2;
  biomes: BiomeGroup[];
}
/** Plantilla 3×3 preparada: cuatro cuadrantes, sesgos de bioma y profundidad de agua compartida en las esquinas. */
export interface TerrainStencil {
  owner: FieldSample;
  samples: readonly FieldSample[];
  quads: [FieldQuad, FieldQuad, FieldQuad, FieldQuad];
  waterDepthCorners: [number, number, number, number];
}

function biomeBias(biome: string): number {
  switch (biome) {
    case 'forest': return -1;
    case 'desert': return 1;
    case 'grassland': return -.35;
    case 'mountain': return .35;
    case 'wetland': return .8;
    default: return -.8;
  }
}

/** Arma la plantilla 3×3. Exige exactamente nueve muestras, en orden de fila. */
export function prepareTerrainStencil(samples: readonly FieldSample[]): TerrainStencil {
  if (samples.length !== 9) throw new RangeError('terrain stencil requires exactly 3 × 3 cells');
  const quads = [] as FieldQuad[];
  for (const i of [0, 1, 3, 4]) {
    const indices: [number, number, number, number] = [i, i + 1, i + 3, i + 4];
    const a = samples[i]!, b = samples[i + 1]!, c = samples[i + 3]!, d = samples[i + 4]!;
    const coverRange = Math.max(a.cover, b.cover, c.cover, d.cover) - Math.min(a.cover, b.cover, c.cover, d.cover);
    const trafficRange = Math.max(a.traffic, b.traffic, c.traffic, d.traffic) - Math.min(a.traffic, b.traffic, c.traffic, d.traffic);
    const biomes: BiomeGroup[] = [];
    for (const [j, sample] of [a, b, c, d].entries()) {
      if (sample.water) continue;
      let group = biomes.find(group => group.biome === sample.biome);
      if (!group) { group = { biome: sample.biome, bias: biomeBias(sample.biome), mask: 0 }; biomes.push(group); }
      group.mask |= 1 << j;
    }
    const coverContrast = Math.min(1, coverRange / .8), trafficContrast = Math.min(1, trafficRange / .8);
    quads.push({ indices, a, b, c, d, coverContrast, trafficContrast,
      coverThresholdBase: .5 * coverContrast + .10 * (1 - coverContrast),
      coverThresholdScale: .65 * (1 - coverContrast),
      trafficThresholdBase: .5 * trafficContrast + .10 * (1 - trafficContrast),
      trafficThresholdScale: .65 * (1 - trafficContrast),
      coverVertical: Math.abs(b.cover + d.cover - a.cover - c.cover) >= Math.abs(c.cover + d.cover - a.cover - b.cover),
      trafficVertical: Math.abs(b.traffic + d.traffic - a.traffic - c.traffic) >= Math.abs(c.traffic + d.traffic - a.traffic - b.traffic),
      waterMask: (a.water ? 1 : 0) | (b.water ? 2 : 0) | (c.water ? 4 : 0) | (d.water ? 8 : 0),
      saddle: a.water && d.water && !b.water && !c.water ? 1 : b.water && c.water && !a.water && !d.water ? 2 : 0,
      biomes });
  }
  // Cada esquina pertenece a cuatro casillas. Las teselas vecinas calculan la misma
  // esquina compartida desde su propia plantilla 3×3, así la profundidad no salta en el borde.
  const corner = (a: number, b: number, c: number, d: number): number =>
    (Number(samples[a]!.water) + Number(samples[b]!.water)
      + Number(samples[c]!.water) + Number(samples[d]!.water)) / 4;
  return { owner: samples[4]!, samples, quads: quads as TerrainStencil['quads'],
    waterDepthCorners: [corner(0, 1, 3, 4), corner(1, 2, 4, 5),
      corner(3, 4, 6, 7), corner(4, 5, 7, 8)] };
}

/** Píxel vacío reutilizable; `classifyTerrainPixel` escribe encima. */
export function newFieldPixel(): FieldPixel {
  return { corners: [0, 0, 0, 0], weights: [0, 0, 0, 0], biome: '', water: false,
    waterValue: 0, sand: false, sandEdge: false, grass: false, grassEdge: false,
    wear: false, wearEdge: false, fine: 0, cover: 0 };
}

function smooth(value: number): number { return value * value * (3 - 2 * value); }

/** Hash entero determinista de un píxel del mundo; no depende del orden de horneado. */
export function hash3(x: number, y: number, salt: number): number {
  let h = Math.imul(x | 0, 374761393) + Math.imul(y | 0, 668265263) + Math.imul(salt | 0, 2246822519);
  h = (h ^ (h >>> 13)) >>> 0;
  h = Math.imul(h, 1274126177) >>> 0;
  return (h ^ (h >>> 16)) >>> 0;
}

/** `hash3` llevado a [0, 1). */
export function rnd(x: number, y: number, salt: number): number { return hash3(x, y, salt) / 4294967296; }

/** Ruido de valor suavizado; la retícula de semilla está fija en píxeles del mundo. */
export function materialNoise(x: number, y: number, scale: number, salt: number): number {
  const gx = Math.floor(x / scale), gy = Math.floor(y / scale);
  const u = smooth(x / scale - gx), v = smooth(y / scale - gy);
  const top = rnd(gx, gy, salt) * (1 - u) + rnd(gx + 1, gy, salt) * u;
  const bottom = rnd(gx, gy + 1, salt) * (1 - u) + rnd(gx + 1, gy + 1, salt) * u;
  return top * (1 - v) + bottom * v;
}

const BAYER_4X4 = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5] as const;

/** Cuatro tonos de agua desde las esquinas compartidas del 3×3; el tramado ordenado queda en el espacio del mundo. */
export function waterDepthTone(
  wx: number, wy: number, cellX: number, cellY: number, stencil: TerrainStencil, waterValue: number,
): number {
  const u = (wx - cellX * TERRAIN_ART + .5) / TERRAIN_ART;
  const v = (wy - cellY * TERRAIN_ART + .5) / TERRAIN_ART;
  const [a, b, c, d] = stencil.waterDepthCorners;
  const upper = a * (1 - u) + b * u;
  const lower = c * (1 - u) + d * u;
  const base = upper * (1 - v) + lower * v;
  const noise = (materialNoise(wx, wy, 23, 372) - .5) * .12 * (1 - base);
  const shore = Math.max(0, Math.min(1, (waterValue - .5) * 4));
  const scaled = Math.max(0, Math.min(1, base + noise)) * shore * 3;
  const whole = Math.floor(scaled);
  const threshold = (BAYER_4X4[((wy & 3) << 2) | (wx & 3)]! + .5) / 16;
  return Math.min(3, whole + Number(scaled - whole > threshold));
}

interface PixelGeometry {
  left: number; top: number; u: number; v: number;
  weights: [number, number, number, number];
}

function pixelGeometry(bx: number, by: number): PixelGeometry {
  const left = bx < 8 ? 0 : 1, top = by < 8 ? 0 : 1;
  const u = (bx + 8.5) / TERRAIN_ART - left;
  const v = (by + 8.5) / TERRAIN_ART - top;
  return { left, top, u, v, weights: [(1 - u) * (1 - v), u * (1 - v), (1 - u) * v, u * v] };
}

const PIXEL_GEOMETRY = Array.from({ length: 256 }, (_, index) => pixelGeometry(index % 16, index >> 4));
const EDGE_WAVE = [-.09, -.045, 0, .045, .09, .045, 0, -.045] as const;

/** Lee solo la plantilla 3×3 centrada en (cellX, cellY). Reutiliza `out` en cada píxel. */
export function classifyTerrainPixel(
  wx: number, wy: number, cellX: number, cellY: number,
  stencil: TerrainStencil, out: FieldPixel,
): FieldPixel {
  const bx = wx - cellX * TERRAIN_ART, by = wy - cellY * TERRAIN_ART;
  const geometry = bx >= 0 && bx < 16 && by >= 0 && by < 16
    ? PIXEL_GEOMETRY[by * 16 + bx]! : pixelGeometry(bx, by);
  const { left, top, u, v } = geometry;
  const quad = stencil.quads[top * 2 + left]!;
  out.corners = quad.indices;
  const weights = out.weights = geometry.weights;
  const { a, b, c, d } = quad;
  const wa = weights[0], wb = weights[1], wc = weights[2], wd = weights[3];
  const fine = materialNoise(wx, wy, 7, 351);
  out.fine = fine;
  // Los cuatro indicadores del centro forman un campo escalar de marching squares. En una silla,
  // los centros de agua en diagonal reciben un puente fino sobre su propia diagonal.
  let waterValue = 0;
  if (quad.waterMask === 15) waterValue = 1;
  else if (quad.waterMask !== 0) {
    waterValue = ((quad.waterMask & 1) ? wa : 0) + ((quad.waterMask & 2) ? wb : 0)
      + ((quad.waterMask & 4) ? wc : 0) + ((quad.waterMask & 8) ? wd : 0) + (fine - .5) * .05;
    if (quad.saddle === 1) {
      waterValue = Math.max(waterValue, .5 + (.30 - Math.abs(u - v)) * .22);
    } else if (quad.saddle === 2) {
      waterValue = Math.max(waterValue, .5 + (.30 - Math.abs(u + v - 1)) * .22);
    }
  }
  out.waterValue = waterValue;
  out.water = waterValue > .5;
  out.sand = !out.water && waterValue > .45;
  out.sandEdge = out.sand && waterValue > .485;
  if (out.water || out.sand) {
    out.grass = out.grassEdge = out.wear = out.wearEdge = false;
    out.cover = 0; out.biome = '';
    return out;
  }

  // La onda de ocho píxeles se centra en el borde de casilla más cercano. Los dos píxeles
  // a cada lado usan el mismo desplazamiento y conservan el área en un límite 1↔0.
  const verticalPhase = (wy + 2 * (cellX + left)) & 7;
  const horizontalPhase = (wx + 2 * (cellY + top)) & 7;
  const verticalWave = EDGE_WAVE[verticalPhase]!;
  const horizontalWave = EDGE_WAVE[horizontalPhase]!;
  const coverWave = quad.coverVertical ? verticalWave : horizontalWave;
  const trafficWave = quad.trafficVertical ? verticalWave : horizontalWave;
  const coverNoise = coverWave * quad.coverContrast + (fine - .5) * .16 * (1 - quad.coverContrast);
  const trafficNoise = trafficWave * quad.trafficContrast + (fine - .5) * .16 * (1 - quad.trafficContrast);
  const cover = a.cover * wa + b.cover * wb + c.cover * wc + d.cover * wd;
  const traffic = a.traffic * wa + b.traffic * wb + c.traffic * wc + d.traffic * wd;
  const coverThreshold = quad.coverThresholdBase + fine * quad.coverThresholdScale;
  const trafficThreshold = quad.trafficThresholdBase + fine * quad.trafficThresholdScale;
  let owner = stencil.owner, localX = bx, localY = by;
  if (bx < 0 || bx >= 16 || by < 0 || by >= 16) {
    const actualCellX = Math.floor(wx / 16), actualCellY = Math.floor(wy / 16);
    const ownerIndex = (actualCellY - cellY + 1) * 3 + actualCellX - cellX + 1;
    owner = stencil.samples[ownerIndex] ?? stencil.owner;
    localX = wx - actualCellX * 16; localY = wy - actualCellY * 16;
  }
  // Un stock en cero puede tomar como mucho los tres píxeles de borde de su vecino.
  const nearEdge = Math.min(localX, 15 - localX, localY, 15 - localY) <= 3;
  const grassDelta = cover + coverNoise - coverThreshold;
  const wearDelta = traffic + trafficNoise - trafficThreshold;
  out.grass = grassDelta > 0 && (owner.cover > 0 || nearEdge);
  out.grassEdge = out.grass && grassDelta < .065;
  out.wear = wearDelta > 0 && (owner.traffic > 0 || nearEdge);
  out.wearEdge = out.wear && wearDelta < .065;
  out.cover = cover;

  // Se compara la *suma* de pesos bilineales por bioma de tierra y solo se renormaliza
  // el bioma ganador en el ráster. El ruido dobla el límite unos pocos píxeles.
  if (quad.biomes.length === 1) out.biome = quad.biomes[0]!.biome;
  else if (quad.biomes.length === 2) {
    const first = quad.biomes[0]!, second = quad.biomes[1]!;
    const mask = first.mask;
    const firstWeight = ((mask & 1) ? wa : 0) + ((mask & 2) ? wb : 0)
      + ((mask & 4) ? wc : 0) + ((mask & 8) ? wd : 0);
    const otherMask = second.mask;
    const secondWeight = quad.waterMask === 0 ? 1 - firstWeight
      : ((otherMask & 1) ? wa : 0) + ((otherMask & 2) ? wb : 0)
        + ((otherMask & 4) ? wc : 0) + ((otherMask & 8) ? wd : 0);
    const bend = (fine - .5) * .55;
    out.biome = firstWeight + bend * first.bias >= secondWeight + bend * second.bias ? first.biome : second.biome;
  }
  else {
    let chosen = '', best = -Infinity;
    for (const group of quad.biomes) {
      const mask = group.mask;
      const score = ((mask & 1) ? wa : 0) + ((mask & 2) ? wb : 0)
        + ((mask & 4) ? wc : 0) + ((mask & 8) ? wd : 0) + (fine - .5) * .55 * group.bias;
      if (score > best) { best = score; chosen = group.biome; }
    }
    out.biome = chosen;
  }
  return out;
}

/* Color aparente de la tesela: composición, temperatura y escarcha. */

// PUNTO_DRAPER_K y FUSION_HIELO_K viven en shared/naturaleza.ts (integrador) y se reexportan aquí.
import { PUNTO_DRAPER_K, FUSION_HIELO_K } from '../shared/naturaleza.js';
export { PUNTO_DRAPER_K, FUSION_HIELO_K };
/** Temperatura (K) a la que el brillo de cuerpo negro cubre el color propio del material (metal fundido, brasas vivas). */
export const BRILLO_PLENO_K = 1800;
/** Grados (K) bajo la fusión a los que la escarcha cubre del todo un suelo saturado de agua. */
export const ESCARCHA_PLENA_K = 10;
/** Paso de cuantización de cada canal de la paleta (niveles de 0–255): mantiene el pixel-art en una paleta finita. */
export const PASO_PALETA = 8;

/** Canal rojo, verde y azul, cada uno en 0–255. */
export type Rgb = [number, number, number];

/** `0xRRGGBB` (como `Propiedades.color`) → [r, g, b]. */
export function rgbDeEntero(color: number): Rgb {
  const c = Number.isFinite(color) ? Math.max(0, Math.min(0xffffff, Math.floor(color))) : 0;
  return [(c >> 16) & 255, (c >> 8) & 255, c & 255];
}

/** Redondea cada canal al paso de la paleta: dos composiciones casi iguales comparten color exacto. */
export function aPaleta(c: Rgb, paso = PASO_PALETA): Rgb {
  const q = (v: number) => Math.max(0, Math.min(255, Math.round(v / paso) * paso));
  return [q(c[0]), q(c[1]), q(c[2])];
}

/** Color aparente de un cuerpo negro a `T` K (aproximación al lugar de Planck, válida de ~800 K a 40 000 K). */
export function colorCuerpoNegro(T: number): Rgb {
  const t = Math.max(8, Math.min(400, (Number.isFinite(T) ? T : 0) / 100));
  const canal = (v: number) => Math.max(0, Math.min(255, Math.round(v)));
  const r = t <= 66 ? 255 : 329.698727446 * Math.pow(t - 60, -0.1332047592);
  const g = t <= 66 ? 99.4708025861 * Math.log(t) - 161.1195681661 : 288.1221695283 * Math.pow(t - 60, -0.0755148492);
  const b = t >= 66 ? 255 : t <= 19 ? 0 : 138.5177312231 * Math.log(t - 10) - 305.0447927307;
  return [canal(r), canal(g), canal(b)];
}

/** Cuánto domina la emisión térmica sobre el color propio, en [0, 1]: 0 hasta el punto de Draper; ausente = 0. */
export function brilloTermico(T: number | undefined): number {
  if (T === undefined || !Number.isFinite(T) || T <= PUNTO_DRAPER_K) return 0;
  return Math.min(1, (T - PUNTO_DRAPER_K) / (BRILLO_PLENO_K - PUNTO_DRAPER_K));
}

/** El color que se ve de un material de color `base` a temperatura `T`: su color, y al rojo por encima de Draper. */
export function colorTermico(base: Rgb, T: number | undefined): Rgb {
  const k = brilloTermico(T);
  if (k <= 0) return base;
  const e = colorCuerpoNegro(T!);
  return aPaleta([base[0] + (e[0] - base[0]) * k, base[1] + (e[1] - base[1]) * k, base[2] + (e[2] - base[2]) * k]);
}

/** Umbral de tramado ordenado 4×4 en [0, 1) fijo en píxeles del mundo (mismo dibujo en cada horneado). */
export function umbralBayer(wx: number, wy: number): number {
  return (BAYER_4X4[((wy & 3) << 2) | (wx & 3)]! + .5) / 16;
}

/**
 * Qué sustancia de la composición pinta el píxel (`wx`, `wy`): índice en `fracciones`, o -1 si no hay ninguna.
 * Tramado sin degradados: cada sustancia ocupa una parte de los píxeles igual a su fracción entre las listadas, con un
 * umbral ordenado desplazado por grano para que las teselas vecinas no repitan la misma trama.
 */
export function sustanciaDelPixel(fracciones: readonly number[], wx: number, wy: number): number {
  let total = 0;
  for (const f of fracciones) if (f > 0 && Number.isFinite(f)) total += f;
  if (total <= 0) return -1;
  const grano = (umbralBayer(wx, wy) + rnd(wx >> 2, wy >> 2, 1931) * .999) % 1;
  let acumulado = 0;
  for (let i = 0; i < fracciones.length; i++) {
    const f = fracciones[i]!;
    if (!(f > 0) || !Number.isFinite(f)) continue;
    acumulado += f / total;
    if (grano < acumulado) return i;
  }
  return fracciones.length - 1;
}

/** Escarcha: cuánto blanquear el suelo húmedo por debajo de la fusión del hielo, en [0, 1] (0 sin `T`). */
export function escarcha(T: number | undefined, humedad: number): number {
  if (T === undefined || !Number.isFinite(T) || T >= FUSION_HIELO_K) return 0;
  return Math.max(0, Math.min(1, humedad)) * Math.min(1, (FUSION_HIELO_K - T) / ESCARCHA_PLENA_K);
}
