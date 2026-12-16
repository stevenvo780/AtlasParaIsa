/**
 * Minimapa del terreno descubierto (`GET /api/worldmap`, nibbles 4×4, ~16 B por chunk),
 * directorio de vivos, comunidades, estructuras y rebaños (`GET /api/directory`)
 * y Mensajes Divinos (`POST /api/whisper`, `GET /api/whispers`).
 */

/** Paleta de 4 bits para bloques de terreno reducidos (16 nibbles hex por chunk de 16×16). */
export const MINIMAP_PALETTE = [
  '#14404a', // 0: océano
  '#237178', // 1: agua interior, río o manantial
  '#d9c088', // 2: desierto o arena
  '#7ca163', // 3: pradera
  '#3b6e44', // 4: bosque denso
  '#4a7d6c', // 5: humedal
  '#8f8b84', // 6: montaña o roca
  '#c4b454', // 7: cultivo
  '#cbb99b', // 8: camino pavimentado
  '#e08a4c', // 9: asentamiento o estructura
  '#cfd5d6', // a: cumbre
  '#b57e58', // b: suelo o arcilla
  '#5d8a55', // c: árboles dispersos o matorral
  '#d97b54', // d: horno o grupo de hogares
  '#87b8a8', // e: orilla somera
  '#20302a', // f: fallback sin explorar
] as const;

/** Chunk descubierto, reducido a una rejilla 4×4. */
export interface WorldMapChunkSummary {
  /** Coordenada X del chunk (worldX = cx * 16). */
  cx: number;
  /** Coordenada Y del chunk (worldY = cy * 16). */
  cy: number;
  /** 16 caracteres hex (rejilla 4×4, por filas) que indexan `MINIMAP_PALETTE`. */
  cells: string;
  /** Verdadero si ahora se simula en el conjunto residente de regiones activas. */
  active?: boolean;
}

/** Marca del minimapa: persona, comunidad, rebaño o susurro. */
export interface WorldMapMarker {
  kind: 'S' | 'I' | 'community' | 'herd' | 'whisper';
  id: string;
  name: string;
  x: number;
  y: number;
  color?: string;
  count?: number;
}

/** Respuesta de `GET /api/worldmap`: terreno descubierto, límites y marcas. */
export interface WorldMapResponse {
  tick: number;
  day: number;
  discoveredChunks: number;
  activeChunks: number;
  bounds: { minCx: number; maxCx: number; minCy: number; maxCy: number };
  chunks: WorldMapChunkSummary[];
  markers: WorldMapMarker[];
}

/** Habitante vivo en el directorio global. */
export interface DirectoryPersonEntry {
  id: string;
  name: string;
  role: 'S' | 'I' | 'neighbor';
  x: number;
  y: number;
  action: string;
  age: number;
  generation: number;
  communityId: string | null;
  craftFocus?: string;
  craftTint?: string;
  health?: number;
  hunger: number;
  energy: number;
  lifeStage?: 'juvenile' | 'adult' | 'senescent';
}

/** Comunidad en el directorio global. */
export interface DirectoryCommunityEntry {
  id: string;
  name: string;
  x: number;
  y: number;
  color: string;
  memberCount: number;
  cooperation: number;
  disputes: number;
}

/** Estructura en el directorio global. */
export interface DirectoryStructureEntry {
  id: string;
  name: string;
  x: number;
  y: number;
  cells: number;
  kilnTier: number;
  tint?: string;
  condition: number;
}

/** Rebaño agregado en el directorio global. */
export interface DirectoryHerdEntry {
  species: string;
  x: number;
  y: number;
  count: number;
  tameCount: number;
  avgHabituation: number;
}

/** Respuesta de `GET /api/directory`. */
export interface WorldDirectoryResponse {
  tick: number;
  day: number;
  totalPeople: number;
  totalAnimals: number;
  totalTameAnimals: number;
  totalStructures: number;
  totalPolyominoes: number;
  people: DirectoryPersonEntry[];
  communities: DirectoryCommunityEntry[];
  structures: DirectoryStructureEntry[];
  herds: DirectoryHerdEntry[];
}

/** Intención de un Mensaje Divino: inspira, no ordena. */
export type DivineWhisperIntent = 'travel' | 'explore' | 'gather' | 'build' | 'craft' | 'tend';
/** Ciclo de un susurro: latente, oído, cumplido o desvanecido. */
export type DivineWhisperStatus = 'latent' | 'heard' | 'fulfilled' | 'faded';

/** Susurro asíncrono dejado para un habitante o para quien pase por la región. */
export interface DivineWhisper {
  id: string;
  createdTick: number;
  createdDay: number;
  /** Id de un habitante, o null para susurrar a quien pase más cerca de la región. */
  personId: string | null;
  personName?: string;
  intent: DivineWhisperIntent;
  x: number;
  y: number;
  note: string;
  status: DivineWhisperStatus;
  heardTick?: number;
  heardById?: string;
  heardByName?: string;
  resolvedTick?: number;
}

/** Cuerpo de `POST /api/whisper`. */
export interface DivineWhisperRequest {
  personId?: string | null;
  intent: DivineWhisperIntent;
  x: number;
  y: number;
  note?: string;
}
