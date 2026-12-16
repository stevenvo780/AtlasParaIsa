/**
 * Contrato de la cinta de toda la vida del mundo (cinta-sonnet §2 con PLAN-V23 §1.2 y AJUSTES): grabación en 5
 * niveles de paso fijo, épocas que marcan lo huérfano tras un reinicio o una restauración, marcadores por perfil y
 * las rutas `/api/cinta/*`. Sustituye a `shared/tape.ts` (lo borra C3); `shared/tape-delta.ts` se conserva entero.
 * El tick es global (AJUSTES §2: relojes por región descartados), así que un corte no lleva relojes por región.
 */
import type { CampoSerie } from './fotograma.js';
import type { SustanciaVista } from './materia.js';
import type { TapeClientDelta } from './tape-delta.js';
import type { ChronicleEvent, Species, Tile, WorldView } from './types.js';

/** L0 detalle · L1 sin telemetría · L2 fauna como densidad · L3 diario · L4 cada 10 días. */
export type Nivel = 0 | 1 | 2 | 3 | 4;

/** Usan: C1a (escritor y podador), C1b (lector), C2a (reproductor), C4 (calibración). */
export const CINTA = {
  pasos: [4, 32, 300, 2400, 24000],      // ticks entre fotogramas de cada nivel (L0 sube por cadencia si la cinta se atrasa)
  fpsNormal: 6,                          // fotogramas por segundo del nivel en curso a 1×
  velocidades: [0.5, 1, 2, 5, 10, 25],   // múltiplos de 1×
  topeBytes: 50e9,
  cuotas: [0.48, 0.24, 0.12, 0.08, 0.06], // fracción de topeBytes por nivel; el 2 % restante es margen
  maxFotogramas: 120,                    // por respuesta de /api/cinta/chunk
  seriePaso: 200,                        // ticks entre filas de la serie, que no se adelgaza nunca
} as const;

/** Lo que el escritor recibe: lo construye `carta-tape` desde el Fotograma y los sucesos (M6, ola 2) o, en la ola 1,
 * desde `projectTapeFrame` (C1a). Lo consume el escritor (C1a). */
export interface Corte {
  seq: number;                           // monótono, uno por corte (no es un tick)
  epoca: number;
  t: number;                             // tick
  vista: WorldView;                      // proyección pública, sin campos privados
  tilesCambiadas: Tile[] | 'todas';      // desde el corte anterior; 'todas' solo tras abrir o bifurcar
  hitos: Hito[];                         // sin pérdida desde el corte anterior
  catalogo: EntradaCatalogo[];           // sustancias nuevas desde el corte anterior
  serie: Record<CampoSerie, number>;     // fila SERIE_CAMPOS del corte: nacimientos y muertes acumulados en la época (I9); serie.hz = hz
  hz: number;
}

/** La crónica sin pérdida y las marcas de la propia cinta. Escribe: C1a. Leen: C1b, C2a. */
export type Hito = { t: number; importancia: number } & (
  | { tipo: 'suceso'; suceso: ChronicleEvent }
  | { tipo: 'bifurcacion'; bifurcacion: Bifurcacion }
  | { tipo: 'laguna'; laguna: Laguna }
);

/** Sustancia aparecida, para que el cliente la nombre sin conocer átomos (la cinta no graba átomos). */
export interface EntradaCatalogo { t: number; sustancia: SustanciaVista }

/** Lo que el servidor manda a la cinta antes del primer corte de cada época (tras `Motor.cargar`). Escribe: el
 * servidor (integrador, PS). Consume: C1a. Con tMundo < t1 de la cinta hay bifurcación; con tMundo > t1, laguna;
 * con otro instanciaId, la cinta entera se aparta como huérfana. */
export interface Apertura { instanciaId: string; epoca: number; tMundo: number; motivo: 'reinicio' | 'restauracion' }
/** Historia que el mundo olvidó: [desde, hasta] de la época anterior quedan huérfanos y son lo primero que se poda. */
export interface Bifurcacion { epoca: number; desde: number; hasta: number; motivo: Apertura['motivo'] }
/** Sin nivel afecta a la historia visible de todos los niveles. Con nivel, solo a esa pista. */
export interface Laguna { t0: number; t1: number; nivel?: Nivel }

/** Nacimientos y muertes van acumulados por época: entre dos puntos de una época, Δpoblación = Δnacimientos − Δmuertes (I9). */
export type SeriePunto = { t: number } & Record<CampoSerie, number>;

/** Estado publicado de la cinta. Nunca frena al motor: un fallo queda en `estado`. */
export interface CintaMeta {
  version: 3;
  estado: 'ok' | 'error';                // la cinta nunca frena al motor: si falla, lo dice aquí
  epoca: number; t0: number; t1: number; hz: number; bytes: number; topeBytes: number;
  niveles: { nivel: Nivel; paso: number; t0: number; t1: number; bytes: number; fotogramas: number }[];
  bifurcaciones: Bifurcacion[];
  lagunas: Laguna[];
  serie: SeriePunto[];                   // decimada a ≤ 400 puntos en el rango pedido
  paginasDormidas?: number;              // filas confirmadas en el índice, incluidas sus versiones históricas
  formatoColumnar?: boolean;             // admite fmt=col en /api/cinta/chunk
  bloqueL0?: number;                     // fotogramas por bloque L0 configurados en el grabador
  cuantizada?: boolean;                  // el grabador cuantiza teselas antes de escribirlas
}

/** Qué conserva cada nivel, en una sola descripción compartida por servidor y cliente. */
export const DESCRIPCION_NIVEL: Record<Nivel, string> = {
  0: 'detalle completo',
  1: 'identidad, posición, terreno bandeado, oficio emergente y resumen de técnica sin pasos; sin telemetría corporal ni cuerpo',
  2: 'identidad, posición, terreno, oficio emergente, obras, densidades, estadísticas y resúmenes de técnica y química; sin cuerpos ni teselas detalladas',
  3: 'solo personas notables entre las fichas individuales, además de obras, densidades, estadísticas y resúmenes de técnica y química; sin teselas ni fauna individual',
  4: 'obras, densidades, estadísticas y resúmenes de técnica y química; sin personas ni fauna individuales ni teselas',
};

/** Densidad por chunk de 16×16 en niveles resumidos. Una fila ausente = chunk vacío. */
export interface DensidadCinta {
  chunkX: number;
  chunkY: number;
  personas?: number;
  fauna?: Partial<Record<Species, number>>;
}

/** Detalle L0 de una celda: lo que el chunk 1×1 de nivel 0 devuelve para esa celda, sin inventar ausentes. */
export function extraerDetalleCelda(vista: Pick<WorldView, 'people' | 'animals' | 'structures' | 'tiles'>, x: number, y: number, id?: { animal?: string; obra?: string }) {
  const estructuras = vista.structures?.filter(s => s.cells?.length
    ? s.cells.some(c => c.x === x && c.y === y)
    : x >= s.x && x < s.x + (s.footprint?.width ?? 1) && y >= s.y && y < s.y + (s.footprint?.height ?? 1)) ?? [];
  return {
    persona: vista.people.find(p => Math.floor(p.x) === x && Math.floor(p.y) === y),
    animal: vista.animals?.find(a => (id?.animal === undefined || a.id === id.animal) && Math.floor(a.x) === x && Math.floor(a.y) === y),
    estructura: id?.obra === undefined ? estructuras[0] : estructuras.find(s => s.id === id.obra),
    estructuras,
    tesela: vista.tiles.find(t => t.x === x && t.y === y),
  };
}

/** Cámara más ancha que sirve el lector: un encuadre de hasta 320×240 sin pasar de 65.536 teselas. */
export const CAMARA_CINTA_MAX = { ancho: 320, alto: 240, area: 65536 } as const;

/** `nivel: 'auto'` = el más fino con cobertura en t; x, y, w, h recortan a la cámara en el lector. `formato: 'col'`
 * manda las teselas en columnas (`tilesCol` en la base, `tilesPatchCol` en las deltas; ver `tape-tiles-col.ts`);
 * sin él, o con `'json'`, la respuesta es la clásica con `tiles` y `tilesPatch`. */
export interface ChunkReq {
  t: number; n: number; nivel?: Nivel | 'auto'; epoca?: number; x?: number; y?: number; w?: number; h?: number;
  formato?: 'json' | 'col';
}
/** Respuesta de `GET /api/cinta/chunk`: tramo de fotogramas del nivel servido. */
export interface ChunkResp {
  nivel: Nivel; paso: number; epoca: number; t0: number; t1: number; hayMas: boolean;
  cambioDeNivelEn?: number;              // t donde termina el nivel servido
  baseFrame?: WorldView;                 // Con n=1, el último fotograma ≤ t del nivel servido. Con n>1, la base del tramo para el primer pintado.
  deltas: TapeClientDelta[];
}

/** Dónde se quedó mirando un perfil de navegador (UUID en localStorage); se guardan los 5 últimos y fijan 14 días de L0. */
export interface Marcador { perfil: string; nombre?: string; epoca: number; t: number; nivel: Nivel; velocidad: number; en: number /* ms de pared */ }

/** Rutas de la cinta, con sesión como el resto de `/api/` (alias `/api/tape/*` hasta C3). Sirve: C1b (meta, chunk) y
 * C2a (`server/cinta/marcadores.ts`). Pide: C2a (reproductor y barra). */
export interface RutasCinta {
  'GET /api/cinta/meta': { consulta: { t0?: number; t1?: number }; respuesta: CintaMeta };
  'GET /api/cinta/chunk': { consulta: ChunkReq; respuesta: ChunkResp };
  'GET /api/cinta/marcador': { consulta: { perfil: string }; respuesta: Marcador[] };
  'PUT /api/cinta/marcador': { cuerpo: Marcador; respuesta: { ok: true } };
}
