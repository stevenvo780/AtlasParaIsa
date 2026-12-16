/**
 * Mundo material (carril W; ARQ-materia §2 y §5.1): el estado de las teselas en lotes de átomos y las leyes que lo hacen
 * avanzar con la librería de materia. Tiene dos anfitriones con la misma física:
 *  - el laboratorio (`levantar`, `conectar`): un conjunto fijo de teselas sobre una arena propia, repartido entre hilos;
 *  - el motor (`sobre`): la arena, la química y el libro del dueño (`CtxLeyMateria`), con páginas que se dan de alta al
 *    activarse un chunk (`materializar`, `adoptar`) y se duermen al retirarse (`dormir`) sin perder sus lotes.
 *
 * Por tesela: Suelo (κ del suelo), Agua si es un vaso (charca, manantial, humedal) y Vida (hoja, fruto y tronco en un solo
 * lote, ver vistas.ts). Por página de 16 × 16: un lote de Aire (la columna de gases; el vapor solo cabe en su capa límite)
 * y dos depósitos de agua finitos, que son lotes y por eso están en el libro: el cielo (la atmósfera libre con sus gases
 * y su vapor) y el mar (la reserva que alimenta láminas abiertas y manantiales donde existen).
 * La roca es una reserva latente (cuantos de SiO₂ fuera de la arena y del libro) que solo entra como fuente declarada
 * cuando algo la saca.
 *
 * Un paso de página (cada K ticks, con dt = K) reparte sus operadores así (Strang): media ventana de vida (sol,
 * crecimiento y caída), la química de cada lote (`pasoLote`; la descomposición y la respiración del suelo salen de ahí),
 * el intercambio de gases suelo–aire, la filtración charca–suelo, el ciclo del agua (evaporación, mezcla con el cielo,
 * lluvia, escorrentía y manantiales), la otra media ventana de vida y el termostato (radiación). El vapor y la escorrentía
 * que pasan de un dueño a otro salen con su calor en una garantía de materia.
 *
 * Fuentes y sumideros declarados: la materia de un chunk nuevo (`materializar`), el sol (calor que paga la síntesis), la
 * radiación (termostato, en los dos sentidos), la ignición de un fuego, la roca que se materializa y lo que las leyes aún
 * escalares sacan o aportan (`extraer`, `beber`, `aportar`, `regar`). El agua ya no entra ni sale del mundo: lluvia,
 * evaporación y desagüe son traslados entre lotes. Todo lo demás se conserva por construcción en la arena.
 */
import { CAPACIDAD_ATOMO, ELEMENTOS, KAPPA_SUELO, KAPPA_SUELO_HH, NE, NIVEL_CATALIZADO, NU, R } from '../../shared/naturaleza.js';
import type { SustanciaId } from '../../shared/materia.js';
import type { Tile } from '../../shared/types.js';
import { PageArena, type ArenaCompartida } from '../soa/arena.js';
import type { Registro } from '../motor/contratos.js';
import { TICKS_PER_DAY } from '../mundo/tipos.js';
import { phaseAt } from '../mundo/crear.js';
import { DEFAULT_PARAMS } from '../params.js';
import {
  CRECIMIENTO_COMIDA, HAMBRE_POR_PASO, HAMBRE_POR_UNIDAD, INTERVALO_ECOLOGIA_TICKS, INTERVALO_TIEMPO_TICKS, LUZ_CREPSCULO,
  PROB_LLUVIA, RECARGA_MANANTIAL, SED_POR_PASO, SED_POR_UNIDAD,
} from '../ecologia-constantes.js';
import { ArenaLotes, LOTES_POR_BLOQUE } from './arena.js';
import { indiceTipoEnlace, esGasA } from './quimica.js';
import { binomial, medir, medirTermica, pasoLote, type CtxPaso } from './paso.js';
import { rearmarMuestraReaccion } from './reaccion-observada.js';
import { fluir } from './fluir.js';
import { copiar, crearPlantilla } from './copiar.js';
import { cargarSustancias, serializarSustancias, type ServicioQuimicoImpl } from './servicio.js';
import {
  Parte, Rol, barreraEfectiva, nivelDeLote,
  type ArenaMateria, type Kappa, type Libro, type LoteRef, type Pedido, type Plantilla, type ServicioQuimico, type Sustancia,
} from './tipos.js';
import {
  descomponerVida, unidadesVacias, unidadesVida, vistaTesela, type Escalas, type LotesTesela, type Organos, type Unidades, type VistaAire, type VistaTesela,
} from './vistas.js';

// ── Sustancias ───────────────────────────────────────────────────────────────────────────────────────────

const E = (x: string) => ELEMENTOS.indexOf(x as never);
const enlace = (a: string, b: string, k: 1 | 2 | 3 = 1): number => {
  const t = indiceTipoEnlace(E(a), E(b), k);
  if (t < 0) throw new Error(`Enlace inexistente: ${a}-${b}(${k})`);
  return t;
};
const vec = (pares: readonly [number, number][]) => Uint16Array.from(pares.flat());

/** Las sustancias de partida del mundo, por sus enlaces (los mismos vectores que la caja validada de la librería). */
export function sustanciasMundo(q: Pick<ServicioQuimico, 'internar'>) {
  const reg = (pares: readonly [number, number][]) => q.internar(vec(pares));
  return {
    H2: reg([[enlace('H', 'H'), 1]]),
    O2: reg([[enlace('O', 'O', 2), 1]]),
    N2: reg([[enlace('N', 'N', 3), 1]]),
    H2O: reg([[enlace('H', 'O'), 2]]),
    CO2: reg([[enlace('C', 'O', 2), 2]]),
    NH3: reg([[enlace('H', 'N'), 3]]),
    CH2: reg([[enlace('C', 'C'), 1], [enlace('H', 'C'), 2]]),
    madera: reg([[enlace('C', 'C'), 1], [enlace('H', 'C'), 1], [enlace('C', 'O'), 1], [enlace('H', 'O'), 1]]),
    proteina: reg([[enlace('C', 'C'), 1], [enlace('H', 'C'), 1], [enlace('C', 'N'), 1], [enlace('H', 'N'), 2]]),
    orgP: reg([[enlace('C', 'C'), 1], [enlace('H', 'C'), 1], [enlace('C', 'O'), 1], [enlace('O', 'P'), 3], [enlace('O', 'P', 2), 1]]),
    H3PO4: reg([[enlace('H', 'O'), 3], [enlace('O', 'P'), 5]]),
    SiO2: reg([[enlace('O', 'Si'), 4]]),
    CaCO3: reg([[enlace('O', 'Ca'), 2], [enlace('C', 'O'), 2], [enlace('C', 'O', 2), 1]]),
    CaHPO4: reg([[enlace('O', 'Ca'), 2], [enlace('O', 'P'), 3], [enlace('O', 'P', 2), 1], [enlace('H', 'O'), 1]]),
    Fe2O3: reg([[enlace('O', 'Fe'), 6]]),
  };
}
/** Sustancias con nombre que devuelve `sustanciasMundo`. */
export type BaseMundo = ReturnType<typeof sustanciasMundo>;

// ── Constantes del mundo material ────────────────────────────────────────────────────────────────────────

const SIN: Kappa = [0, 0, 0, 0];
/** Pedido de la química (materia.cierre): Suelo y Cadáver catalizan; aire, agua, roca, tejido y fuego no. */
const K_SUELO: Kappa = [KAPPA_SUELO, KAPPA_SUELO, KAPPA_SUELO, KAPPA_SUELO_HH];
const T_CUERPO = 310;

/** Clima (forzamiento declarado, como el sol): aire a 295 K a pleno sol y 288 K de noche; la lluvia es aire más frío. */
export const T_DIA = 295, T_NOCHE = 288, DT_LLUVIA = 4;

/** Geometría de la caja validada de la librería (tests/lib/caja-param.ts), por tesela. */
const AIRE_COLUMNA = { N2: 7_800_000, O2: 2_100_000, CO2: 200_000 };
const GASES_COLUMNA = Object.keys(AIRE_COLUMNA) as (keyof typeof AIRE_COLUMNA)[];
/** Capacidades (volúmenes relativos) y conductancia del intercambio de gases suelo–aire: g = 1 capacidad por tick, cien
 * veces el mínimo que pide la química para todo lote catalizado (g ≥ 0,01). */
const CAP_AIRE_TESELA = 100, CAP_SUELO = 10, G_SUELO = 1;
/** Suelo de la caja a fertilidad 1 (sus nutrientes escalan con la fertilidad de la tesela); el mundo lo agranda por
 * `ParamsMundo.suelo`. */
const SUELO_MINERAL = { SiO2: 1_000_000, CaCO3: 100_000 }, NH3_FERTIL = 60_000, H3PO4_FERTIL = 20_000;
/** P del suelo / P de la vegetación de referencia a su capacidad (en suelos reales, de 5 a 20). */
const SUELO_POR_VEGETACION = 5;

/** Fuego: la caja del laboratorio se enciende a 1.100 K (K) y arde 60 ticks (ticks); todo fuego busca tener dentro dos
 * veces el O₂ estequiométrico de lo que le queda por arder (pedido de la química: O₂ ≥ 1×). */
const T_IGNICION = 1100, TICKS_FUEGO = 60, O2_FUEGO = 2;

/** Clausius–Clapeyron con la regla de Trouton (ΔH_vap = 88 J/(mol·K)·T_eb), con la T de ebullición del modelo. */
const TROUTON = 88 / 8.314;
const fraccionVaporSaturado = (T: number, tEb: number): number => Math.min(0.99, Math.exp(-TROUTON * (tEb / T - 1)));

/** Los depósitos de una página (mar y cielo) no tienen rol propio en el contrato (se pide `Rol.Mar` y `Rol.Cielo` al
 * integrador): mientras, son lotes de rol Roca —que nadie más crea, porque la roca del mundo es latente— anclados en dos
 * celdas fijas de la página, donde `ArenaMateria.lotes` los vuelve a encontrar tras dormir o cargar. */
const ROL_DEPOSITO = Rol.Roca, CELDA_MAR = 0, CELDA_CIELO = 1;

// ── Atmósfera: capa límite, cielo, mar y viento ──────────────────────────────────────────────────────────
// El aire de una página es su columna entera de gases (la química la necesita), pero el vapor solo cabe en la capa
// límite, la parte baja que la superficie mezcla en el día: su fracción de la columna es h/H, con H = R·T/(M·g) la
// altura de escala del aire del modelo. El cielo es el aire sobre la capa límite: se mezcla por arrastre y guarda el
// agua que llueve al paso de un frente. Solo la superficie de agua abierta intercambia directamente con el cielo.
// El agua que escurre sin superficie abierta ni manantiales queda en el subsuelo. Unidades SI; un tick son
// 86.400 s / 2.400 = 36 s.
const SEGUNDOS_TICK = 86_400 / TICKS_PER_DAY, GRAVEDAD = 9.81, R_MOL = 1000 * R;

/** Parámetros físicos del mundo material (cada uno con su unidad y su valor real). Los intervalos entre corchetes son los
 * que barrió el laboratorio; los que no llevan intervalo son nuevos y están sin medir. */
export const FISICA = {
  /** Altura de la capa límite (m). Real: 300 m de noche a 1–2 km de día. [100–10.000: todo el barrido pasa] */
  alturaCapaLimite: 1000,
  /** Conductancia aerodinámica del vapor sobre la superficie, C_E·U (m/s): 1,3·10⁻³ × 7,7 m/s. [0,001–0,1: todo pasa] */
  conductanciaSuperficie: 0.01,
  /** Días de evapotranspiración de referencia almacenables en la zona radicular a capacidad de campo. */
  diasReservaRadicular: 5,
  /** Velocidad de arrastre con que el cielo entra en la capa límite (m/s). Real: 0,5–5 cm/s. [0,001–0,1: todo pasa] */
  arrastreSeco: 0.01,
  /** Viento que mezcla el aire de páginas vecinas (teselas por tick: el mundo no fija metros por tesela). [0,01–1: todo pasa] */
  viento: 0.1,
  /** Coeficiente de extinción de la luz en el dosel (adimensional). Real: 0,3–0,8; 0,5 en gramíneas. [0,125–1] */
  extincionLuz: 0.5,
  /** Índice foliar (m² de hoja por m² de suelo) de una cobertura completa, vegetación 1. Real: 3–6. [1–8] */
  indiceFoliarCobertura: 4,
  /** Índice foliar fuera del alcance del pastoreo (m² de hoja por m² de suelo). */
  indiceFoliarResidual: 0.3,
  /** Fracción del dosel foliar necesaria para establecer un brinzal. */
  coberturaEstablecimientoLenoso: 0.12,
  /** Capacidad de la atmósfera libre en columnas de referencia. */
  oceanoPorTierra: 2.45,
  /** Cuánto más frío está el aire a la altura media del vapor que en la superficie (K). Real: 6,5 K/km × 2 km. */
  enfriamientoAltura: 13,
  /** Tiempo en que un cielo que llueve suelta su agua (s). Real: 1–3 h de residencia del agua condensada en una nube. */
  residenciaLluvia: 7200,
  /** Profundidad de referencia de la reserva natural, en columnas de cielo saturado por tesela con agua o acuífero. */
  aguaMarPorCielo: 10,
  /** Difusividad del vapor de agua dividida por la del CO₂, ambos en aire. */
  difusionRelativaVaporCO2: 1.6,
  /** Fracción de la concentración exterior de CO₂ que se consume entre la boca del estoma y el interior de la hoja. */
  caidaCO2Foliar: 0.3,
  /** Días en que una charca y su suelo igualarían su llenado por filtración. Real: de semanas a años en un vaso de fondo
   * colmatado (con 1 día las charcas se vaciaban en su suelo). */
  filtracionCharca: 10,
  /** Semisaturación (Monod) de la toma de N y de P por las raíces, en fertilidad: el nutriente mineral de un suelo de esa
   * fertilidad deja la toma a la mitad. Real: del orden de la concentración de la solución de un suelo medio. */
  semisaturacionN: 0.5,
  semisaturacionP: 0.5,
  /** Fracción de la demanda de N que la fijación de N₂ puede cubrir cuando falta N mineral (adimensional). Real: 5–10 %. */
  fijacionN2: 0.05,
  /** Fracción del índice foliar medio de las páginas que llega a cada tesela como plántulas (lluvia de semillas,
   * adimensional): sin ella una tesela pelada no rebrota nunca. Real: 0,1–1 % de la cobertura vecina por estación. */
  dispersionSemillas: 0.01,
  /** Solubilidad de Henry del NH₃ en el agua del suelo, adimensional (concentración disuelta / concentración en el gas
   * del poro) a 298 K. Real: H^cp = 0,59 mol/(m³·Pa) → H^cc = H^cp·R·T ≈ 1.460 (Sander 2015); es un mínimo, porque no
   * cuenta el amonio (NH₄⁺) ni el que retiene la arcilla. Sin ella el N mineral se repartía con el aire por volúmenes
   * (CAP_SUELO / (CAP_SUELO + CAP_AIRE_TESELA) = 1/11) y el suelo se quedaba con el 9 %: fertilidad 0,78 → 0,076 en 120
   * ticks (semilla 7). Los demás gases del mundo (N₂ 0,015; O₂ 0,03; H₂ 0,02; CO₂ 0,8) quedan por debajo de 1. */
  solubilidadNH3: 1460,
  /** Volumen de agua de un suelo a capacidad de campo (humedad 1) sobre el de su poro con aire (adimensional). Real: a
   * capacidad de campo el agua ocupa más o menos la mitad de la porosidad, así que ≈ 1. */
  aguaPorPoro: 1,
  /** Tiempo en que un cadáver que yace en una tesela se incorpora a su suelo (días, constante de la exponencial): lo
   * entierran y lo deshacen los carroñeros pequeños y el agua, y la catálisis del suelo lo mineraliza. Real: el tejido
   * blando de un animal en clima templado desaparece en 1–4 semanas. */
  incorporacionCadaver: 10,
  /** Temperatura por debajo de la cual una brasa se apaga (K). Real: 500–700 K. */
  tBrasa: 600,
  /** Tiro: fracción de su exceso de temperatura sobre la de brasa que un fuego gasta en calentar el aire que aspira en un
   * tick (adimensional). Un fuego no aspira más aire del que puede calentar: con 1 se enfriaría hasta la brasa. */
  tiroFuego: 0.25,
};
/** Forma de los parámetros físicos (`FISICA`). */
export type Fisica = typeof FISICA;

// Una página de 16 × 16 tiene 60 celdas contiguas al exterior.
const FRACCION_BORDE = 60 / 256;

/** Unidades base de cada órgano. La hoja es la planta de la caja validada; el fruto es semilla (lípido, proteína y
 * fósforo orgánico, sin madera); el tronco es madera. Su composición distinta es lo que permite leerlos por separado. */
const PARTES = {
  // CaHPO₄: el calcio y el fósforo mineral de la hoja, del CaCO₃ y el fosfato del suelo; de él hace hueso la fauna.
  hoja: [['madera', 20], ['CH2', 2], ['proteina', 2], ['orgP', 1], ['CaHPO4', 1]],
  fruto: [['CH2', 4], ['proteina', 1], ['orgP', 1]],
  tronco: [['madera', 1]],
} as const satisfies Record<string, readonly (readonly [keyof BaseMundo, number])[]>;
/** Órgano vegetal: hoja, fruto o tronco. */
export type Organo = keyof typeof PARTES;
/** Órganos en el orden en que se leen las vistas de vida. */
export const ORGANOS: readonly Organo[] = ['hoja', 'fruto', 'tronco'];
const NU_ORGANO: Tasas = { hoja: 25, fruto: 6, tronco: 1 };
const ORGANOS_PASTABLES = ['hoja', 'fruto'] as const;
const PARTES_FRUTO_CON_HOJA = PARTES.fruto.map(([s, nu]) => [s, nu, PARTES.hoja.find(([id]) => id === s)![1]] as const);

// ── Calibración por equivalencia de flujos (ARQ-materia §5.1) ─────────────────────────────────────────────

/** Anclas fisiológicas de las escalas: una persona come 8,4 MJ (2.000 kcal) y bebe 2,5 L al día. */
const J_PERSONA_DIA = 8.4e6, MMOL_AGUA_PERSONA_DIA = 2_500_000 / 18.015;
/** Luz de un tick: 1 de día, 0 de noche y `LUZ_CREPSCULO` al amanecer y al anochecer. */
export const luzDe = (tick: number): number => { const f = phaseAt(tick); return f === 'day' ? 1 : f === 'night' ? 0 : LUZ_CREPSCULO; };
/** Media de `luzDe` en los ticks (desde, hasta]. */
export function luzMedia(desde: number, hasta: number): number {
  if (!(hasta > desde)) return luzDe(hasta);
  let s = 0;
  for (let t = desde + 1; t <= hasta; t++) s += luzDe(t);
  return s / (hasta - desde);
}
/** Luz media del día (amanecer y anochecer a LUZ_CREPSCULO, mismo reloj que phaseAt). */
export const LUZ_MEDIA = (1200 + 600 * LUZ_CREPSCULO) / TICKS_PER_DAY;

/**
 * Humedad media del suelo que da la ley escalar de hoy con su propio tiempo (ecology(): +0,012 por paso de lluvia,
 * −0,0015 − 0,001·luz por paso, entre 0 y 1; la lluvia se sortea cada 600 ticks con PROB_LLUVIA), en 2.000 días con un
 * azar fijo. Es la humedad de la tesela de referencia, no una constante elegida.
 */
export function humedadMediaEscalar(dias = 2000): number {
  let a = 0x2545f491, h = 0.5, s = 0, n = 0, lluvia = false;
  const azar = () => { a = (a + 0x6d2b79f5) >>> 0; let t = Math.imul(a ^ (a >>> 15), a | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  for (let t = 0; t < dias * TICKS_PER_DAY; t += INTERVALO_ECOLOGIA_TICKS) {
    if (t % INTERVALO_TIEMPO_TICKS === 0) lluvia = azar() < PROB_LLUVIA;
    h = Math.min(1, Math.max(0, h + (lluvia ? 0.012 : 0) - 0.0015 - luzDe(t) * 0.001));
    if (t >= 10 * TICKS_PER_DAY) { s += h; n++; }
  }
  return s / n;
}

/** Tesela de referencia de la equivalencia: pradera a su capacidad, con la humedad media de la ley escalar y fertilidad media. */
export const REFERENCIA = { capacidad: DEFAULT_PARAMS.recursos.capacidadPastizal, humedad: humedadMediaEscalar(), fertilidad: 0.5, madera: 12 };

/** Magnitud por órgano (hoja, fruto y tronco). */
export interface Tasas { hoja: number; fruto: number; tronco: number }
/** Escalas, tasas y tiempos del mundo material, derivados en `calibrar`. */
export interface ParamsMundo {
  escalas: Escalas;
  /** Unidades base por tick a luz 1, agua y nutrientes sin límite y captura completa. */
  crecimiento: Tasas;
  /** Fracción de las unidades que cae al suelo por tick (senescencia proporcional a la biomasa). */
  caida: Tasas;
  /** Cuántas cajas de suelo tiene una tesela: las que guardan SUELO_POR_VEGETACION veces el P de su vegetación. */
  suelo: number;
  /** Conductancia charca–suelo (cuantos por tick a diferencia de llenado 1): igualan su llenado en `filtracionCharca` días. */
  gCharca: number;
  /** Conductancia mar–manantial (cuantos por tick a diferencia de nivel 1): la recarga escalar de un manantial vacío. */
  gManantial: number;
  /** Cuantos de N mineral y de P del suelo de una tesela que dejan la toma de las raíces a la mitad (Monod). */
  kmN: number;
  kmP: number;
  /** Ticks en que la superficie renueva el vapor de la capa límite (evaporación y rocío): h / (C_E·U). */
  tauVapor: number;
  /** Ticks en que el cielo renueva la capa límite (h / arrastre). */
  tauSeco: number;
  /** Ticks en que un cielo que llueve suelta su agua. */
  tauLluvia: number;
  /** Ticks en que el mar satura el cielo: (H − h) / (C_E·U), con H la altura de escala del aire. */
  tauMar: number;
  /** Ticks en que el viento cruza una página (16 teselas / VIENTO). */
  tauViento: number;
  /** Llenado del cielo (agua sobre la que lo satura) en régimen con el tiempo de `clima.ts`: con él se materializa. */
  llenadoCielo: number;
  /** Reparto de operadores del paso: 'strang' evalúa la vida en dos medias ventanas alrededor de la química y del agua;
   * 'inicio' la evalúa una vez con el estado del inicio (una sola evaluación al comienzo, para comparar el sesgo). */
  reparto: 'strang' | 'inicio';
  fisica: Fisica;
  /** De dónde sale cada constante, para el informe. */
  porque: Record<string, string>;
}

/** Captura de luz de un dosel (Beer–Lambert): 1 − e^(−κ·LAI), con LAI = índice foliar de la cobertura × vegetación. La
 * hoja de arriba da sombra a la de abajo: es la sombra propia que frena el crecimiento al cerrarse el dosel. */
const captura = (vegetacion: number, f: Fisica) => -Math.expm1(-f.extincionLuz * f.indiceFoliarCobertura * vegetacion);

/** J que libera la oxidación completa de una unidad (C → CO₂, H → H₂O, N → N₂, P → H₃PO₄), con las energías del modelo. */
export function energiaOxidacion(q: Pick<ServicioQuimico, 'sustancia'>, S: BaseMundo, partes: readonly { id: SustanciaId; nu: number }[]): number {
  const a = new Array<number>(NE).fill(0);
  let antes = 0;
  for (const t of partes) {
    const s = q.sustancia(t.id);
    for (let e = 0; e < NE; e++) a[e]! += t.nu * s.atomos[e]!;
    antes += t.nu * s.energia;
  }
  const [h, c, n, o, p] = [a[E('H')]!, a[E('C')]!, a[E('N')]!, a[E('O')]!, a[E('P')]!];
  const agua = (h - 3 * p) / 2, o2 = (2 * c + 4 * p + agua - o) / 2;
  antes += o2 * q.sustancia(S.O2).energia;
  const despues = c * q.sustancia(S.CO2).energia + p * q.sustancia(S.H3PO4).energia + (n / 2) * q.sustancia(S.N2).energia + agua * q.sustancia(S.H2O).energia;
  return antes - despues;
}

/** Masa molar media de la columna de aire (kg/mol), para su altura de escala. */
function masaMolarAire(q: Pick<ServicioQuimico, 'sustancia'>, S: BaseMundo): number {
  let masa = 0, n = 0;
  for (const k of GASES_COLUMNA) { masa += AIRE_COLUMNA[k] * q.sustancia(S[k]).masa; n += AIRE_COLUMNA[k]; }
  return masa / n / 1000;
}

/** Freno de los nutrientes sobre el crecimiento (Liebig sobre N y P, con toma de Monod): lo que el suelo deja crecer con
 * su N mineral, lo que añade la fijación de N₂ y el P, que limita a los dos. `fN` y `fP` en [0, 1). */
export function liebig(fN: number, fP: number, fijacion: number): { suelo: number; fijado: number } {
  const suelo = Math.min(fP, fN);
  return { suelo, fijado: Math.min(fP, fN + (1 - fN) * fijacion) - suelo };
}

/**
 * Las constantes de escala y de tasa, derivadas de las leyes escalares de hoy en la tesela de referencia:
 * - alimento: 1 unidad calma HAMBRE_POR_UNIDAD de hambre; una persona gasta HAMBRE_POR_PASO por tick, así que come
 *   HAMBRE_POR_PASO·2.400/HAMBRE_POR_UNIDAD unidades al día ↔ 8,4 MJ: unidades de fruto = esa energía / J por unidad;
 * - agua potable: igual con la sed (2,5 L al día); humedad: capacidad de campo de la zona radicular, expresada
 *   en días de demanda evaporativa y estomática de referencia por tesela. La lluvia y el viento mueven la misma agua;
 * - vegetación: la planta de la caja validada (2.000 unidades de hoja sobre su suelo) es vegetación 0,5; la captura de
 *   luz es la de Beer–Lambert con el índice foliar de la cobertura;
 * - madera: 1 unidad = 1 kg de madera (CH₂O); piedra: 1 unidad = 1 kg de SiO₂;
 * - caída del fruto y del tronco: el rebrote del mundo escalar a media capacidad (mismo día de luz, humedad y vegetación)
 *   es el del mundo material a la mitad de su equilibrio, d·equilibrio/2 por tick;
 * - caída de la hoja: la hojarasca a capacidad es la pérdida escalar de vegetación a capacidad (0,0001 por paso);
 * - crecimiento: el que deja el equilibrio en la capacidad de referencia con la luz media del día, el agua de la humedad
 *   de referencia y el freno de nutrientes de un suelo de fertilidad media. Con eso la capacidad de cada tesela deja de
 *   ser un parámetro: sale de su luz (sombra propia), de su agua y de su N y su P, que vuelven con la hojarasca;
 * - manantial: el goteo escalar de un manantial (RECARGA_MANANTIAL por paso de ecología) es lo que mana de un mar a su
 *   nivel de referencia hacia un vaso vacío;
 * - cielo: su llenado en régimen sale del balance entre lo que el mar evapora y lo que llueve con el tiempo de hoy
 *   (PROB_LLUVIA cada INTERVALO_TIEMPO_TICKS).
 */
export function calibrar(q: Pick<ServicioQuimico, 'sustancia'>, S: BaseMundo, fisica: Fisica = FISICA): ParamsMundo {
  const { alturaCapaLimite: h, conductanciaSuperficie, arrastreSeco, viento } = fisica;
  const partes = (o: Organo) => PARTES[o].map(([k, nu]) => ({ id: S[k], nu }));
  const comidaDia = HAMBRE_POR_PASO * TICKS_PER_DAY / HAMBRE_POR_UNIDAD;
  const aguaDia = SED_POR_PASO * TICKS_PER_DAY / SED_POR_UNIDAD;
  const tRef = (T_DIA + T_NOCHE) / 2, alturaEscala = R_MOL * tRef / (masaMolarAire(q, S) * GRAVEDAD);
  const tauVapor = h / conductanciaSuperficie / SEGUNDOS_TICK;
  const xAgua = fraccionVaporSaturado(tRef, q.sustancia(S.H2O).prop.tEbullicion);
  const columnaSeca = GASES_COLUMNA.reduce((total, id) => total + AIRE_COLUMNA[id], 0);
  const intercambioDiario = FISICA.conductanciaSuperficie * SEGUNDOS_TICK * TICKS_PER_DAY / alturaEscala;
  const demandaEvaporativa = columnaSeca * (xAgua / (1 - xAgua)) * intercambioDiario;
  const escalas: Escalas = {
    alimento: Math.round(J_PERSONA_DIA / comidaDia / energiaOxidacion(q, S, partes('fruto'))),
    agua: Math.round(MMOL_AGUA_PERSONA_DIA / aguaDia),
    humedad: 0,
    vegetacion: 4000,
    madera: Math.round(1e6 / q.sustancia(S.madera).masa),
    piedra: Math.round(1e6 / q.sustancia(S.SiO2).masa),
  };
  const { capacidad: K, humedad: m, fertilidad: f } = REFERENCIA, pasosDia = TICKS_PER_DAY / 10, pasosLuz = LUZ_MEDIA * pasosDia;
  // Rebrote escalar por día a media capacidad (ecologia.ts y ecosystem-kernel.ts, con la tesela de referencia).
  const decae = DEFAULT_PARAMS.recursos.decaimientoComida * pasosDia;
  const rebroteFruto = pasosLuz * m * K * CRECIMIENTO_COMIDA * 0.5 - decae;
  const rebroteHoja = pasosLuz * m * 0.007 * 0.5 - 0.0001 * pasosDia;
  const rebroteTronco = (1200 / 100) * 0.025 * m * f; // +0,025·luz·humedad·fertilidad cada 100 ticks de día
  // dX/dt = G·luz·agua·nutrientes·captura − d·X. A la mitad del equilibrio X* el neto es d·X*·(c(X*/2)/c(X*) − 1/2) para
  // la hoja (su producción depende de sí misma) y d·X*/2 para el fruto y el tronco.
  const cRef = captura(K, fisica), cMedia = captura(K / 2, fisica);
  const caida: Tasas = {
    hoja: 0.0001 / INTERVALO_ECOLOGIA_TICKS / K,
    fruto: rebroteFruto / (TICKS_PER_DAY * K / 2),
    tronco: rebroteTronco / (TICKS_PER_DAY * REFERENCIA.madera / 2),
  };
  const freno = liebig(f / (f + fisica.semisaturacionN), f / (f + fisica.semisaturacionP), fisica.fijacionN2);
  const nutrientes = freno.suelo + freno.fijado;
  const produce = LUZ_MEDIA * Math.min(1, m) * cRef * nutrientes;
  const crecimiento: Tasas = {
    hoja: caida.hoja * K * escalas.vegetacion / produce,
    fruto: caida.fruto * K * escalas.alimento / produce,
    tronco: caida.tronco * REFERENCIA.madera * escalas.madera / produce,
  };
  const carbonoDia = ORGANOS.reduce((total, o) => {
    const carbono = partes(o).reduce((n, t) => n + t.nu * q.sustancia(t.id).atomos[E('C')]!, 0);
    return total + carbono * crecimiento[o] * produce * TICKS_PER_DAY;
  }, 0);
  const co2 = (1 - xAgua) * AIRE_COLUMNA.CO2 / columnaSeca;
  const demandaEstomas = carbonoDia * fisica.difusionRelativaVaporCO2 * xAgua * (1 - m) / (fisica.caidaCO2Foliar * co2);
  escalas.humedad = Math.round(fisica.diasReservaRadicular * (demandaEvaporativa + demandaEstomas));
  // P de una tesela de referencia a su capacidad: una unidad de orgP por unidad de hoja y por unidad de fruto.
  const pVegetacion = K * (escalas.vegetacion + escalas.alimento);
  const suelo = SUELO_POR_VEGETACION * pVegetacion / (H3PO4_FERTIL * f);
  const tauMar = Math.max(1, alturaEscala - h) / conductanciaSuperficie / SEGUNDOS_TICK;
  const tauLluvia = fisica.residenciaLluvia / SEGUNDOS_TICK;
  const evapora = 1 / tauMar, llueve = PROB_LLUVIA * -Math.expm1(-INTERVALO_TIEMPO_TICKS / tauLluvia) / INTERVALO_TIEMPO_TICKS;
  return {
    escalas, crecimiento, caida, suelo, fisica,
    gCharca: 1 / (fisica.filtracionCharca * TICKS_PER_DAY * (1 / escalas.agua + 1 / escalas.humedad)),
    gManantial: RECARGA_MANANTIAL / INTERVALO_ECOLOGIA_TICKS * escalas.agua,
    kmN: fisica.semisaturacionN * NH3_FERTIL * suelo,
    kmP: fisica.semisaturacionP * H3PO4_FERTIL * suelo,
    tauVapor,
    tauSeco: h / arrastreSeco / SEGUNDOS_TICK,
    tauLluvia, tauMar,
    tauViento: 16 / viento,
    llenadoCielo: evapora / (evapora + llueve),
    reparto: 'strang',
    porque: {
      alimento: `${comidaDia.toFixed(3)} u/día de comida ↔ 8,4 MJ; ${energiaOxidacion(q, S, partes('fruto')).toFixed(0)} J por unidad de fruto`,
      agua: `${aguaDia.toFixed(3)} u/día de agua ↔ 2,5 L`,
      humedad: `${fisica.diasReservaRadicular} días a ${tRef} K: ${(demandaEvaporativa + demandaEstomas).toFixed(0)} mmol diarios por tesela`,
      vegetacion: 'la planta de la caja validada (2.000 unidades) es vegetación 0,5',
      madera: '1 unidad = 1 kg de CH₂O', piedra: '1 unidad = 1 kg de SiO₂',
      caida: `rebrote escalar a media capacidad por día: fruto ${rebroteFruto.toFixed(4)}, tronco ${rebroteTronco.toFixed(4)}; vegetación ${rebroteHoja.toFixed(4)} en el escalar y ${(TICKS_PER_DAY * caida.hoja * K * (cMedia / cRef - 0.5)).toFixed(4)} en el material (hojas de ${(1 / caida.hoja / TICKS_PER_DAY).toFixed(0)} días)`,
      crecimiento: `equilibrio en la referencia (K ${K}, humedad media escalar ${m.toFixed(3)}, luz media ${LUZ_MEDIA}, captura ${cRef.toFixed(3)}, freno de nutrientes ${nutrientes.toFixed(3)})`,
      gCharca: `charca y suelo igualan su llenado (agua/escala) en ${fisica.filtracionCharca} días`,
      gManantial: `un manantial vacío recibe ${RECARGA_MANANTIAL} de agua potable cada ${INTERVALO_ECOLOGIA_TICKS} ticks con el mar a su nivel de referencia`,
      nutrientes: `semisaturación a fertilidad ${fisica.semisaturacionN} (N) y ${fisica.semisaturacionP} (P); la fijación de N₂ cubre hasta el ${(100 * fisica.fijacionN2).toFixed(0)} % de la demanda`,
      tauVapor: `h ${h} m / C_E·U ${conductanciaSuperficie} m/s`,
      atmosfera: `el cielo renueva la capa límite en ${(h / arrastreSeco / SEGUNDOS_TICK).toFixed(0)} ticks (arrastre ${arrastreSeco} m/s); el mar lo satura en ${tauMar.toFixed(0)} ticks (altura de escala ${alturaEscala.toFixed(0)} m); llueve en ${tauLluvia.toFixed(0)} ticks; llenado en régimen ${(evapora / (evapora + llueve)).toFixed(3)}; viento ${viento} teselas/tick`,
      suelo: `cajas de suelo por tesela: ${SUELO_POR_VEGETACION}× el P de la vegetación de referencia (${pVegetacion.toFixed(0)}) a fertilidad ${f}`,
    },
  };
}

// ── Plantillas ───────────────────────────────────────────────────────────────────────────────────────────

/** Variante de un órgano: la misma unidad (k unidades base) con otras fuentes de N o de P; `fija` si toma su N del N₂. */
export interface Variante { p: Plantilla; k: number; fija: boolean; agua: number; carbono: number }
/** Plantillas de síntesis de cada órgano y las formas de fósforo que aceptan. */
export interface PlantillasMundo {
  hoja: Variante[]; fruto: Variante[]; tronco: Variante[]; dHMax: Tasas;
  /** Formas de P que las plantillas aceptan (las que cuenta el freno de nutrientes), con los ids que da Q. */
  fosfatos: SustanciaId[];
  /** Reacciones del orgP que Q aún no había resuelto al crearlas (química encolada): mientras sea > 0 faltan formas de P
   * y hay que volver a crearlas (`MundoMaterial.completarPlantillas`). */
  pendientes: number;
}

class RegistroLocal implements Registro {
  private readonly ids = new Map<string, number>();
  insertar(b: Uint8Array): number {
    const k = Buffer.from(b).toString('hex');
    let id = this.ids.get(k);
    if (id === undefined) this.ids.set(k, id = this.ids.size);
    return id;
  }
  leer(): Uint8Array | undefined { return undefined; }
  get n(): number { return this.ids.size; }
}

/** Plantillas de cada órgano (pedido de la química): N de NH₃ o de N₂ y P de H₃PO₄, CaHPO₄, HPO₃(u), O₅P₂(u) y O₅P₂ gas,
 * con los ids que da Q para el P que suelta el orgP (sola, con agua en el nivel catalizado, con O₂ en llama). `registro`
 * es el del motor (ids globales de plantilla); el laboratorio usa uno local. */
export function plantillasMundo(q: ServicioQuimico, S: BaseMundo, registro: Registro = new RegistroLocal()): PlantillasMundo {
  let pendientes = 0;
  const conP = (a: SustanciaId, b: SustanciaId, nivel: number): SustanciaId => {
    const r = q.reaccion(a, b, nivel);
    if (r === undefined) { pendientes++; return 0; }
    return r?.salidas.find((t) => q.sustancia(t.id).atomos[E('P')])?.id ?? 0;
  };
  const nitrogenos = [S.NH3, S.N2];
  const fosfatos = [...new Set([S.H3PO4, S.CaHPO4, conP(S.orgP, 0, NIVEL_CATALIZADO), conP(S.orgP, S.H2O, NIVEL_CATALIZADO), conP(S.orgP, S.O2, 10)])]
    .filter((id) => id !== 0);
  const subproductos = [S.O2, S.CaCO3, S.SiO2, S.Fe2O3];
  const crear = (o: Organo, entradas: SustanciaId[]): Variante | null => {
    const partes = PARTES[o].map(([k, nu]) => ({ id: S[k], nu }));
    const p = crearPlantilla(q, registro, {
      partes, entradas, subproductos: subproductos.filter((id) => !entradas.includes(id)),
      kappa: SIN, captura: 0, masaAdulta: 0, m0: 0, linaje: 0,
    });
    if (!p || entradas.some((id) => !p.sintesis.entradas.some((t) => t.id === id))) return null;
    // crearPlantilla ordena las partes a su manera: k sale de la misma sustancia.
    return {
      p, k: p.partes.find((t) => t.id === partes[0]!.id)!.nu / partes[0]!.nu, fija: entradas.includes(S.N2),
      agua: p.sintesis.entradas.find(t => t.id === S.H2O)!.nu,
      carbono: p.sintesis.entradas.find(t => t.id === S.CO2)!.nu,
    };
  };
  const variantes = (o: Organo): Variante[] => {
    const out: Variante[] = [];
    for (const f of fosfatos) for (const n of nitrogenos) for (const ca of [[], [S.CaCO3]]) {
      const v = crear(o, [...new Set([S.CO2, S.H2O, n, f, ...ca])]);
      if (v && !out.some((x) => x.p.id === v.p.id)) out.push(v);
    }
    return out;
  };
  const tronco = crear('tronco', [S.CO2, S.H2O]);
  const pl = { hoja: variantes('hoja'), fruto: variantes('fruto'), tronco: tronco ? [tronco] : [] };
  for (const o of ORGANOS) if (!pl[o].length) throw new Error(`Ninguna plantilla de ${o} balancea.`);
  const dHMax = (o: Organo) => Math.max(...pl[o].map((v) => Math.max(0, v.p.sintesis.dH) / v.k));
  return { ...pl, dHMax: { hoja: dHMax('hoja'), fruto: dHMax('fruto'), tronco: dHMax('tronco') }, fosfatos, pendientes };
}

/** Marcas de madera, lípido y proteína con las que se leen hoja, fruto y tronco por separado. */
export function organosDe(S: BaseMundo): Organos {
  const marcas = [S.madera, S.CH2, S.proteina] as const;
  const fila = (o: Organo) => marcas.map((id) => PARTES[o].find(([k]) => S[k] === id)?.[1] ?? 0) as unknown as [number, number, number];
  return { marcas, hoja: fila('hoja'), fruto: fila('fruto'), tronco: fila('tronco') };
}

/** Flujos brutos del último `intercambioBruto` (cuantos de `l` al otro lote y al revés), para la contabilidad del agua. */
export const bruto = { ida: 0, vuelta: 0 };

/**
 * Intercambio de `id` entre `l` y `aire` con flujos brutos en los dos sentidos (decisión del «suelo discreto» del H₂,
 * materia.cierre2): cada cuanto de un lado pasa al otro con la probabilidad de la relajación de `fluir` en dt (la misma
 * media), así que dos H₂ del aire pueden coincidir en el poro aunque el equilibrio discreto deje menos de uno de
 * diferencia. Devuelve el neto de `l` al aire y deja los dos brutos en `bruto`.
 */
export function intercambioBruto(c: CtxPaso, l: LoteRef, aire: LoteRef, id: SustanciaId, g: number, capL: number, capA: number, dt: number): number {
  const f = relajacionGas(g, capL, capA, dt);
  return intercambiarConProbabilidades(c, l, aire, id, f * capA / (capL + capA), f * capL / (capL + capA));
}

function relajacionGas(g: number, capL: number, capA: number, dt: number): number {
  return -Math.expm1(-g * dt * (1 / capL + 1 / capA));
}

function intercambiarConProbabilidades(c: CtxPaso, l: LoteRef, aire: LoteRef, id: SustanciaId, pL: number, pA: number): number {
  const ida = bruto.ida = binomial(c.arena.cuantos(l, id), pL, c.azar), vuelta = bruto.vuelta = binomial(c.arena.cuantos(aire, id), pA, c.azar);
  const neto = ida - vuelta;
  if (neto > 0) return c.arena.moverParte(l, aire, { parte: Parte.Exacta, esp: id, cuantos: neto, kappa: null });
  if (neto < 0) return -c.arena.moverParte(aire, l, { parte: Parte.Exacta, esp: id, cuantos: -neto, kappa: null });
  return 0;
}

// ── Estado compartido ────────────────────────────────────────────────────────────────────────────────────

/**
 * Contabilidad por hilo. Energía (J): sol, radiación que entra y que sale, ignición. Vida: tejido caído al suelo
 * (cuantos). Ciclo del agua (cuantos de H₂O, traslados entre lotes): lo que el cielo da a la página (arrastre y lluvia),
 * lo que la capa límite le devuelve, lo que escurre al mar, lo que llueve, lo que el mar evapora al cielo (neto) y lo que
 * mana a los manantiales, más la transpiración de las raíces al aire. Materia que cruza el borde del mundo, en J y en mmol de átomos: chunk nuevo, uso heredado,
 * aporte heredado y roca. EXTERIOR_J y, desde EXTERIOR_AT, los átomos por elemento son el neto con signo de esas tres
 * últimas (lo que entró menos lo que salió después de materializar): con ellas cuadra el balance de un tramo.
 */
const SOL = 0, RAD_ENTRA = 1, RAD_SALE = 2, IGNICION = 3, CAIDA = 4, CIELO_ENTRA = 5, CIELO_SALE = 6, DESAGUE = 7, EXTERIOR_J = 8,
  LLUVIA = 9, EVAPORA_MAR = 10, MANANTIAL = 11, CHUNK_J = 12, CHUNK_AT = 13, USO_J = 14, USO_AT = 15, APORTE_J = 16, APORTE_AT = 17,
  ROCA_J = 18, ROCA_AT = 19, TRANSPIRACION = 20, ESCORRENTIA = 21, EXTERIOR_AT = 22, CUENTAS = EXTERIOR_AT + NE;
const LIBRO = 3 * (NE + 1);

/** Nombre y unidad de cada cuenta escalar (las de `EXTERIOR_AT` van por elemento y no figuran aquí). */
export const NOMBRE_CUENTA: readonly string[] = [
  'sol (J)', 'radiación que entra (J)', 'radiación que sale (J)', 'ignición (J)', 'hojarasca (cuantos de tejido)',
  'del cielo a la página (mmol de H₂O)', 'de la capa límite al cielo (mmol de H₂O)', 'desagüe al mar (mmol de H₂O)',
  'neto con el exterior (J)', 'lluvia (mmol de H₂O)', 'evaporación del mar (mmol de H₂O)', 'manantiales (mmol de H₂O)',
  'chunk nuevo (J)', 'chunk nuevo (mmol de átomos)', 'uso heredado (J)', 'uso heredado (mmol de átomos)',
  'aporte heredado (J)', 'aporte heredado (mmol de átomos)', 'roca (J)', 'roca (mmol de átomos)', 'transpiración (mmol de H₂O)',
  'escorrentía superficial (mmol de H₂O)',
];

type ClaveTesela = 'suelo' | 'agua' | 'vida' | 'latente' | 'celda' | 'x' | 'y' | 'cota' | 'manantial' | 'lamina';
type ClavePagina = 'inicio' | 'fin' | 'aire' | 'mar' | 'cielo' | 'superficieMar' | 'cuenca' | 'dueno' | 'activa' | 'azar' | 'dT' | 'vecinas' | 'transito' | 'lluvia'
  | 'desague' | 'cobertura' | 'transitoSuperficie';

/** Memoria compartida para conectar los hilos del laboratorio. */
export interface DescriptorMundo {
  n: number; np: number; hilos: number;
  lotes: ArenaCompartida; desborde: ArenaCompartida; paginas: ArenaCompartida;
  /** Por tesela (ordenadas por página): suelo, agua, vida, latente, celda, coordenadas y si es manantial; por página:
   * inicio y fin, aire, mar, cielo, dueño, si está activa, azar, dT, sus cuatro vecinas (x−1, x+1, y−1, y+1; −1 si no hay),
   * el vapor en vuelo hacia cada una (cuantos y calor), lo que llovió y lo que escurrió al mar en su último paso (cuantos)
   * y su cobertura foliar media. */
  sab: Record<ClaveTesela | ClavePagina | 'libros' | 'coberturaPrevia' | 'lenosas', SharedArrayBuffer>;
  sustancias: Uint8Array;
  base: BaseMundo; plantillas: PlantillasMundo; params: ParamsMundo;
}

/** Duración y luz media de la ventana; el frente local fija lluvia, evaporación, crecimiento y dirección del viento. */
export interface Forzamiento {
  dt: number; luz: number; lluvia: boolean; luzFin?: number; lluviaEscala?: number;
  evapScale?: number; growthScale?: number; viento?: readonly [number, number];
}

const enfriamientoLluvia = (f: Forzamiento): number => f.lluvia ? DT_LLUVIA * Math.min(1, f.lluviaEscala ?? 1) : 0;

/** Lo que el motor pone para que el mundo material corra sobre el contexto de un dueño. */
export interface AnfitrionMotor {
  arena: ArenaMateria; quimica: ServicioQuimico; libro: Libro; hilo: number;
  azar(): number;
  registro?: Registro;
  fisica?: Partial<Fisica>;
  cultivo?(i: number): number;
  esLenosa?(i: number): boolean;
  /** Cobertura publicada de una página vecina. Cero si no está activa o no tiene dosel. */
  coberturaVecina?(q: number): number;
  cambioVida?(i: number, p: number): void;
  /** Topología estable durante eco, cuando el terreno percibido puede estar siendo escrito por otro dueño. */
  paginaVecina?(p: number, dir: number): number;
  enCuenca?(t: Tile): boolean;
  /** Celda y cota de un suelo materializable en una página vecina ya activa. */
  sueloVecino?(x: number, y: number): { celda: number; cota: number } | null;
  /** Página vecina de `p` en la dirección `dir` (x−1, x+1, y−1, y+1), o −1 si no es residente. */
  vecina(p: number, dir: number): number;
  /** Entrega una garantía al aire de la página vecina, o al suelo si se especifica su celda. */
  exportar(p: number, q: number, garantia: Float64Array, celdaSuelo?: number): void;
}

type Memorias = { lotes: PageArena; desborde: PageArena; paginas: PageArena };
type Tabla = Float64Array | Int32Array | Int16Array | Uint8Array | Uint32Array;
interface Tablas {
  suelo: Float64Array; agua: Float64Array; vida: Float64Array; latente: Float64Array; celda: Int32Array; x: Int32Array; y: Int32Array;
  cota: Float64Array;
  manantial: Uint8Array;
  lamina: Uint8Array;
  inicio: Int32Array; fin: Int32Array; aire: Float64Array; mar: Float64Array; cielo: Float64Array; dueno: Int16Array; activa: Uint8Array;
  azar: Uint32Array; dT: Float64Array; vecinas: Int32Array; transito: Float64Array; lluvia: Float64Array; desague: Float64Array;
  cobertura: Float64Array; transitoSuperficie: Float64Array;
  superficieMar: Int16Array;
  cuenca: Int16Array;
}
interface Nucleo {
  arena: ArenaMateria; quimica: ServicioQuimico; libro: Libro; cuentas: Float64Array; hilo: number;
  base: BaseMundo; plantillas: PlantillasMundo; params: ParamsMundo; tablas: Tablas; n: number; np: number;
  registro: Registro | null;
  laboratorio: { d: DescriptorMundo; memorias: Memorias; arena: ArenaLotes; libros: Float64Array } | null;
  motor: AnfitrionMotor | null;
}

const MAX_LOTES = 1 << 23, MAX_DESBORDE = 1 << 25, MAX_PAGINAS = 1 << 20;
const sab = (bytes: number) => new SharedArrayBuffer(Math.max(8, bytes));

/** Entero con esperanza x (⌊x⌋ más un uniforme). */
const entero = (x: number, azar: () => number) => {
  const piso = Math.floor(x);
  return piso + (azar() < x - piso ? 1 : 0);
};

/** La misma tabla con sitio para `largo` elementos (el doble de lo que tenía si hay que crecer). */
function agrandar<A extends Tabla>(a: A, largo: number, relleno = 0): A {
  if (a.length >= largo) return a;
  const b = new (a.constructor as new (n: number) => A)(Math.max(largo, 2 * a.length, 16));
  if (relleno !== 0) b.fill(relleno);
  b.set(a);
  return b;
}

const local = (t: { x: number; y: number }) => (((t.y % 16) + 16) % 16) * 16 + (((t.x % 16) + 16) % 16);
const DX = [-1, 1, 0, 0], DY = [0, 0, -1, 1];
const casilla = (x: number, y: number): number => (y & 15) * 16 + (x & 15);
const bordeLocal = (dir: number, pos: number): number => dir < 2 ? pos * 16 + dir * 15 : pos + (dir - 2) * 240;
const sitioEnVuelo = (p: number, dir: number, pos: number): number => 2 * ((4 * p + dir) * 16 + pos);
const rocaLatenteDe = (t: Tile, escala: number): number => t.rocaLatente ?? Math.round((t.stone ?? 0) * escala);
const esVaso = (t: Tile) => t.terrain !== 'water' && ((t.drinkingWater ?? 0) > 0 || t.feature === 'pool' || t.feature === 'spring' || t.biome === 'wetland');
const esAguaAbierta = (t: Tile, enCuenca: boolean) => t.terrain === 'water' && (t.biome === 'ocean' || enCuenca);

/** Estado material de teselas y páginas, y las leyes que lo avanzan en el laboratorio o en el motor. */
export class MundoMaterial {
  readonly arena: ArenaMateria;
  readonly quimica: ServicioQuimico;
  readonly libro: Libro;
  readonly cuentas: Float64Array;
  readonly hilo: number;
  /** Teselas y páginas dadas de alta. En el motor, son las cotas de sus respectivos índices. */
  n: number;
  np: number;
  suelo: Float64Array;
  agua: Float64Array;
  vida: Float64Array;
  latente: Float64Array;
  celda: Int32Array;
  x: Int32Array;
  y: Int32Array;
  private cota: Float64Array;
  private lamina: Uint8Array;
  manantial: Uint8Array;
  inicio: Int32Array;
  fin: Int32Array;
  aire: Float64Array;
  mar: Float64Array;
  cielo: Float64Array;
  private superficieMar: Int16Array;
  private cuenca: Int16Array;
  dueno: Int16Array;
  activa: Uint8Array;
  dT: Float64Array;
  vecinas: Int32Array;
  transito: Float64Array;
  private readonly transitoSuperficie: Float64Array;
  lluvia: Float64Array;
  desague: Float64Array;
  cobertura: Float64Array;
  readonly S: BaseMundo;
  plantillas: PlantillasMundo;
  readonly params: ParamsMundo;
  readonly organos: Organos;
  readonly hojaResidual: number;
  private readonly masaOrgano: Record<typeof ORGANOS_PASTABLES[number], number>;
  private readonly energiaOrgano: Record<typeof ORGANOS_PASTABLES[number], number>;
  readonly ctx: CtxPaso;
  private estadoAzar: Uint32Array;
  private readonly lab: Nucleo['laboratorio'];
  private readonly coberturaPrevia: Float64Array | null;
  private readonly lenosas: Uint8Array | null;
  private readonly hojaEstablecimiento: number;
  private readonly motor: AnfitrionMotor | null;
  private readonly registro: Registro | null;
  private readonly gas = new Map<number, boolean>();
  private readonly vistos = new Set<number>();
  private readonly gasesLibres: SustanciaId[];
  private readonly humos: SustanciaId[];
  private ids = new Uint32Array(64);
  private cantidades = new Float64Array(64);
  private indicesLab = new Int32Array(0);
  /** Las páginas que empiezan en la celda 0 y no tienen huecos se indexan directamente. */
  private readonly indicesActivos = new Map<number, Int32Array>();
  /** Rangos privados abandonados, por cantidad de teselas. No son las ranuras de los lotes. */
  private readonly rangosLibres = new Map<number, number[]>();
  private semilla = 0;
  private fN = 0;
  private fP = 0;
  private readonly u: Unidades = unidadesVacias();
  private readonly pedido: Pedido = { parte: Parte.Exacta, esp: 0, cuantos: 0, kappa: null };
  private readonly buscado = new Float64Array(1);
  private cadaveres = new Float64Array(8);
  private readonly pideSuelo: Tasas = { hoja: 0, fruto: 0, tronco: 0 };
  private readonly pideFijado: Tasas = { hoja: 0, fruto: 0, tronco: 0 };
  /** Masa molar media de la columna de aire (kg/mol), para su altura de escala. */
  private readonly masaAire: number;
  /** Cuantos de agua por tesela que saturan el cielo a la temperatura media: la referencia del nivel del mar. */
  readonly cieloReferencia: number;
  /** Tick que w publica antes de la química de este paso. −1 hasta entonces: no se anota una reacción sin fecha. */
  #tickObservacion = -1;
  get tickObservacion(): number { return this.#tickObservacion; }
  set tickObservacion(tick: number) {
    this.#tickObservacion = tick;
    if (tick < 0 || !this.ctx) return;
    rearmarMuestraReaccion(this.ctx, this.arena, () => this.#tickObservacion);
  }

  private constructor(k: Nucleo) {
    this.arena = k.arena; this.quimica = k.quimica; this.libro = k.libro; this.cuentas = k.cuentas; this.hilo = k.hilo;
    this.S = k.base; this.plantillas = k.plantillas; this.params = k.params; this.n = k.n; this.np = k.np;
    this.lab = k.laboratorio; this.motor = k.motor; this.registro = k.registro;
    this.coberturaPrevia = this.lab ? new Float64Array(this.lab.d.sab.coberturaPrevia) : null;
    this.lenosas = this.lab ? new Uint8Array(this.lab.d.sab.lenosas) : null;
    this.hojaEstablecimiento = Math.ceil(k.params.fisica.coberturaEstablecimientoLenoso * k.params.escalas.vegetacion);
    const t = k.tablas;
    this.suelo = t.suelo; this.agua = t.agua; this.vida = t.vida; this.latente = t.latente; this.celda = t.celda; this.x = t.x; this.y = t.y;
    this.cota = t.cota; this.transitoSuperficie = t.transitoSuperficie;
    this.manantial = t.manantial; this.lamina = t.lamina; this.inicio = t.inicio; this.fin = t.fin; this.aire = t.aire; this.mar = t.mar; this.cielo = t.cielo;
    this.superficieMar = t.superficieMar; this.cuenca = t.cuenca;
    this.dueno = t.dueno; this.activa = t.activa; this.estadoAzar = t.azar; this.dT = t.dT; this.vecinas = t.vecinas;
    this.transito = t.transito; this.lluvia = t.lluvia; this.desague = t.desague; this.cobertura = t.cobertura;
    this.organos = organosDe(k.base);
    this.hojaResidual = Math.round(k.params.fisica.indiceFoliarResidual / k.params.fisica.indiceFoliarCobertura * k.params.escalas.vegetacion);
    const masa = (o: typeof ORGANOS_PASTABLES[number]) =>
      PARTES[o].reduce((kg, [s, nu]) => kg + nu * k.quimica.sustancia(k.base[s]).masa / 1e6, 0);
    const energia = (o: typeof ORGANOS_PASTABLES[number]) =>
      PARTES[o].reduce((j, [s, nu]) => j + nu * k.quimica.sustancia(k.base[s]).prop.qOxidacion, 0);
    this.masaOrgano = { hoja: masa('hoja'), fruto: masa('fruto') };
    this.energiaOrgano = { hoja: energia('hoja'), fruto: energia('fruto') };
    this.gasesLibres = GASES_COLUMNA.map((g) => k.base[g]);
    this.humos = [k.base.CO2, k.base.H2O, k.base.N2];
    this.masaAire = masaMolarAire(k.quimica, k.base);
    const f = k.params.fisica, tAlto = (T_DIA + T_NOCHE) / 2 - f.enfriamientoAltura;
    this.cieloReferencia = f.oceanoPorTierra * GASES_COLUMNA.reduce((s, g) => s + AIRE_COLUMNA[g], 0) * this.razonVapor(tAlto);
    const self = this, externo = k.motor ? k.motor.azar.bind(k.motor) : null;
    this.ctx = {
      arena: this.arena, quimica: this.quimica,
      // Con el motor, el azar del dueño; en el laboratorio, mulberry32 con el estado de la página en curso (así el
      // resultado no depende del número de hilos).
      azar: externo ?? function azar(): number {
        let a = self.semilla = (self.semilla + 0x6d2b79f5) >>> 0;
        a = Math.imul(a ^ (a >>> 15), a | 1);
        a ^= a + Math.imul(a ^ (a >>> 7), a | 61);
        return ((a ^ (a >>> 14)) >>> 0) / 4294967296;
      },
    };
  }

  private static arenaLab(memorias: Memorias, hilo: number, q: ServicioQuimico, S: BaseMundo, dueno: Int16Array): ArenaLotes {
    return new ArenaLotes({
      ...memorias, hilo, quimica: q, agua: S.H2O,
      terreno: { chunkDe: (c: number) => c >> 8, duenoChunk: dueno },
      // Pedido de la química: lo digerible con [KAPPA0 ×4] a la T del cuerpo, solo exotérmicas (`barreraEfectiva`);
      // la fracción es la que se oxida en un día de tránsito.
      digerible: (s: Readonly<Sustancia>, kappa: Kappa) => {
        const r = q.reaccion(s.id, S.O2, nivelDeLote(T_CUERPO, kappa));
        if (!r || r.dH >= 0) return 0;
        const nu = r.entradas.find((t) => t.id === s.id)?.nu ?? 1;
        return (-r.dH / nu) * -Math.expm1(-NU * Math.exp(-barreraEfectiva(r, kappa) / (R * T_CUERPO)) * TICKS_PER_DAY);
      },
    });
  }

  private static tablasDe(s: DescriptorMundo['sab']): Tablas {
    return {
      suelo: new Float64Array(s.suelo), agua: new Float64Array(s.agua), vida: new Float64Array(s.vida), latente: new Float64Array(s.latente),
      celda: new Int32Array(s.celda), x: new Int32Array(s.x), y: new Int32Array(s.y), cota: new Float64Array(s.cota), manantial: new Uint8Array(s.manantial), lamina: new Uint8Array(s.lamina),
      inicio: new Int32Array(s.inicio), fin: new Int32Array(s.fin), aire: new Float64Array(s.aire), mar: new Float64Array(s.mar),
      cielo: new Float64Array(s.cielo), dueno: new Int16Array(s.dueno), activa: new Uint8Array(s.activa), azar: new Uint32Array(s.azar),
      superficieMar: new Int16Array(s.superficieMar), cuenca: new Int16Array(s.cuenca),
      dT: new Float64Array(s.dT), vecinas: new Int32Array(s.vecinas), transito: new Float64Array(s.transito),
      lluvia: new Float64Array(s.lluvia), desague: new Float64Array(s.desague), cobertura: new Float64Array(s.cobertura),
      transitoSuperficie: new Float64Array(s.transitoSuperficie),
    };
  }

  private static deLaboratorio(d: DescriptorMundo, q: ServicioQuimico, hilo: number, memorias: Memorias): MundoMaterial {
    const tablas = MundoMaterial.tablasDe(d.sab), libros = new Float64Array(d.sab.libros), base = hilo * (LIBRO + CUENTAS);
    const arena = MundoMaterial.arenaLab(memorias, hilo, q, d.base, tablas.dueno);
    return new MundoMaterial({
      arena, quimica: q, hilo, base: d.base, plantillas: d.plantillas, params: d.params, tablas, n: d.n, np: d.np, registro: null,
      libro: {
        fuentes: libros.subarray(base, base + NE + 1), sumideros: libros.subarray(base + NE + 1, base + 2 * (NE + 1)),
        enVuelo: libros.subarray(base + 2 * (NE + 1), base + LIBRO),
      },
      cuentas: libros.subarray(base + LIBRO, base + LIBRO + CUENTAS),
      laboratorio: { d, memorias, arena, libros }, motor: null,
    });
  }

  /** El mismo mundo visto desde otro hilo (un worker): su arena, su libro y su química cargada del registro. */
  static conectar(d: DescriptorMundo, hilo: number): MundoMaterial {
    const m = MundoMaterial.deLaboratorio(d, cargarSustancias(d.sustancias, { modo: 'inmediato' }), hilo, {
      lotes: PageArena.conectar(d.lotes), desborde: PageArena.conectar(d.desborde), paginas: PageArena.conectar(d.paginas),
    });
    m.indexar(0, m.n);
    return m;
  }

  /**
   * Levanta el mundo material de `tiles` (de un mundo ya creado) con la química `q`, para el laboratorio. Las teselas se
   * agrupan en páginas de 16 × 16 por sus coordenadas; la página p es del hilo p % hilos. `luz` fija la temperatura
   * inicial; `fisica` cambia parámetros físicos y `reparto` el orden de operadores (para los barridos).
   */
  static levantar(tiles: readonly Tile[], q: ServicioQuimicoImpl,
    op: { hilos?: number; semilla?: number; luz?: number; fisica?: Partial<Fisica>; reparto?: ParamsMundo['reparto'] } = {}): MundoMaterial {
    const hilos = op.hilos ?? 1, semilla = op.semilla ?? 1;
    const S = sustanciasMundo(q);
    const plantillas = plantillasMundo(q, S), params = calibrar(q, S, { ...FISICA, ...op.fisica });
    if (op.reparto) params.reparto = op.reparto;
    const clave = (t: Tile) => Math.floor(t.y / 16) * 0x10000 + Math.floor(t.x / 16);
    const orden = [...tiles].sort((a, b) => clave(a) - clave(b) || local(a) - local(b));
    const paginas = [...new Set(orden.map(clave))];
    const n = orden.length, np = paginas.length;
    const memorias: Memorias = { lotes: new PageArena(MAX_LOTES), desborde: new PageArena(MAX_DESBORDE), paginas: new PageArena(MAX_PAGINAS) };
    const d: DescriptorMundo = {
      n, np, hilos,
      lotes: undefined as never, desborde: undefined as never, paginas: undefined as never,
      sab: {
        suelo: sab(8 * n), agua: sab(8 * n), vida: sab(8 * n), latente: sab(8 * n), celda: sab(4 * n), x: sab(4 * n), y: sab(4 * n),
        manantial: sab(n), lamina: sab(n), cota: sab(8 * n), transitoSuperficie: sab(8 * 2 * 4 * 16 * np),
        inicio: sab(4 * (np + 1)), fin: sab(4 * np), aire: sab(8 * np), mar: sab(8 * np), cielo: sab(8 * np), dueno: sab(2 * np),
        superficieMar: sab(2 * np), cuenca: sab(2 * np),
        activa: sab(np), azar: sab(4 * np), dT: sab(8 * np), vecinas: sab(4 * 4 * np), transito: sab(8 * 2 * 4 * np),
        lluvia: sab(8 * np), desague: sab(8 * np), cobertura: sab(8 * np), coberturaPrevia: sab(8 * np), lenosas: sab(n),
        libros: sab(8 * hilos * (LIBRO + CUENTAS)),
      },
      sustancias: new Uint8Array(0), base: S, plantillas, params,
    };
    const m = MundoMaterial.deLaboratorio(d, q, 0, memorias);
    d.lotes = memorias.lotes.compartir(); d.desborde = memorias.desborde.compartir(); d.paginas = memorias.paginas.compartir();
    memorias.paginas.prepararF0(np);
    memorias.lotes.prepararF0(3 * n + 3 * np + 256 * hilos, LOTES_POR_BLOQUE);
    memorias.desborde.prepararF0(8 * n + 16 * np);
    const pagDe = new Map(paginas.map((k, p) => [k, p]));
    for (let p = 0; p < np; p++) {
      const k = paginas[p]!;
      [k - 1, k + 1, k - 0x10000, k + 0x10000].forEach((v, dir) => { m.vecinas[4 * p + dir] = pagDe.get(v) ?? -1; });
      m.estadoAzar[p] = (Math.imul(semilla >>> 0, 0x9e3779b1) ^ Math.imul(p + 1, 0x85ebca6b)) >>> 0;
    }
    for (let i = 0, p = 0; p < np; p++) {
      let j = i;
      while (j < n && pagDe.get(clave(orden[j]!)) === p) j++;
      m.materializar(p, orden.slice(i, j), op.luz ?? 1, i);
      i = j;
    }
    m.inicio[np] = n;
    m.coberturaPrevia!.set(m.cobertura);
    for (let p = 0; p < np; p++) m.dueno[p] = p % hilos;
    d.sustancias = serializarSustancias(q);
    return m;
  }

  /** El mundo material sobre el contexto de un dueño del motor, aún sin páginas. Las sustancias con nombre ya están en
   * la química del mundo: `internar` solo devuelve su id. */
  static sobre(a: AnfitrionMotor): MundoMaterial {
    const S = sustanciasMundo(a.quimica), registro = a.registro ?? new RegistroLocal();
    return new MundoMaterial({
      arena: a.arena, quimica: a.quimica, libro: a.libro, cuentas: new Float64Array(CUENTAS), hilo: a.hilo, base: S,
      plantillas: plantillasMundo(a.quimica, S, registro), params: calibrar(a.quimica, S, { ...FISICA, ...a.fisica }),
      tablas: {
        suelo: new Float64Array(0), agua: new Float64Array(0), vida: new Float64Array(0), latente: new Float64Array(0),
        celda: new Int32Array(0), x: new Int32Array(0), y: new Int32Array(0), cota: new Float64Array(0), manantial: new Uint8Array(0), lamina: new Uint8Array(0),
        inicio: new Int32Array(0), fin: new Int32Array(0), aire: new Float64Array(0), mar: new Float64Array(0),
        cielo: new Float64Array(0), dueno: new Int16Array(0), activa: new Uint8Array(0), azar: new Uint32Array(0),
        superficieMar: new Int16Array(0), cuenca: new Int16Array(0),
        dT: new Float64Array(0), vecinas: new Int32Array(0), transito: new Float64Array(0), lluvia: new Float64Array(0),
        desague: new Float64Array(0), cobertura: new Float64Array(0), transitoSuperficie: new Float64Array(0),
      },
      n: 0, np: 0, registro, laboratorio: null, motor: a,
    });
  }

  /** Si a las plantillas les faltaban formas de P porque la química aún no había resuelto las reacciones del orgP, las
   * vuelve a crear (las ya registradas conservan su id). Devuelve si ya están completas. */
  completarPlantillas(): boolean {
    if (this.plantillas.pendientes > 0) this.plantillas = plantillasMundo(this.quimica, this.S, this.registro ?? undefined);
    return this.plantillas.pendientes === 0;
  }

  // ── Páginas ──

  private reservar(nTeselas: number, nPaginas: number): void {
    if (this.lab) {
      if (nTeselas > this.suelo.length || nPaginas > this.aire.length) throw new Error('El mundo del laboratorio no crece.');
      return;
    }
    this.suelo = agrandar(this.suelo, nTeselas, -1); this.agua = agrandar(this.agua, nTeselas, -1); this.vida = agrandar(this.vida, nTeselas, -1);
    this.latente = agrandar(this.latente, nTeselas); this.celda = agrandar(this.celda, nTeselas); this.x = agrandar(this.x, nTeselas);
    this.y = agrandar(this.y, nTeselas); this.cota = agrandar(this.cota, nTeselas); this.manantial = agrandar(this.manantial, nTeselas);
    this.lamina = agrandar(this.lamina, nTeselas);
    this.inicio = agrandar(this.inicio, nPaginas); this.fin = agrandar(this.fin, nPaginas); this.aire = agrandar(this.aire, nPaginas, -1);
    this.mar = agrandar(this.mar, nPaginas, -1); this.cielo = agrandar(this.cielo, nPaginas, -1); this.dueno = agrandar(this.dueno, nPaginas);
    this.superficieMar = agrandar(this.superficieMar, nPaginas); this.cuenca = agrandar(this.cuenca, nPaginas);
    this.activa = agrandar(this.activa, nPaginas); this.dT = agrandar(this.dT, nPaginas); this.lluvia = agrandar(this.lluvia, nPaginas);
    this.desague = agrandar(this.desague, nPaginas); this.cobertura = agrandar(this.cobertura, nPaginas);
  }

  /** Pone al día el índice celda → tesela de las teselas [desde, hasta). */
  private indexar(desde: number, hasta: number): void {
    if (this.lab) {
      this.indicesLab = agrandar(this.indicesLab, 256 * this.np);
      for (let i = desde; i < hasta; i++) this.indicesLab[this.celda[i]!] = i + 1;
      return;
    }
    if (desde >= hasta) return;
    const p = this.paginaDe(desde), base = p * 256;
    let i = desde;
    while (i < hasta && this.celda[i] === base + i - desde) i++;
    if (i === hasta) { this.indicesActivos.delete(p); return; }
    const indice = new Int32Array(256);
    for (let j = desde; j < hasta; j++) indice[this.celda[j]! & 255] = j + 1;
    this.indicesActivos.set(p, indice);
  }

  /** La tesela de una celda material activa en este dueño, o −1 si no hay ninguna. */
  indiceDe(celda: number): number {
    const p = celda >> 8;
    if (celda < 0 || this.activa[p] !== 1) return -1;
    if (this.lab) return (this.indicesLab[celda] ?? 0) - 1;
    const local = celda & 255, indice = this.indicesActivos.get(p);
    if (indice) return indice[local]! - 1;
    const i = this.inicio[p]! + local;
    return i < this.fin[p]! && this.celda[i] === celda ? i : -1;
  }

  /** ¿Tiene este mundo la página p con sus lotes (activa o dormida)? */
  tiene(p: number): boolean { return p >= 0 && p < this.np && this.fin[p]! > this.inicio[p]! && this.aire[p]! >= 0; }

  /** Reserva un rango para las teselas de la página p y devuelve su primer índice. */
  private abrir(p: number, tiles: readonly Tile[]): number {
    const libres = this.rangosLibres.get(tiles.length);
    const i0 = libres?.pop() ?? this.n, fin = i0 + tiles.length;
    this.reservar(fin, p + 1);
    this.n = Math.max(this.n, fin); this.np = Math.max(this.np, p + 1);
    for (let j = 0; j < tiles.length; j++) {
      const t = tiles[j]!;
      this.celda[i0 + j] = p * 256 + local(t); this.x[i0 + j] = t.x; this.y[i0 + j] = t.y; this.cota[i0 + j] = t.elevation ?? 0;
    }
    this.inicio[p] = i0; this.fin[p] = fin;
    this.indexar(i0, fin);
    return i0;
  }

  /** La geometría persiste al ceder o reabrir la página, aunque el vaso se haya vaciado. */
  private medirCuenca(p: number, tiles: readonly Tile[]): void {
    let abierta = 0, acuifero = 0;
    for (let j = 0; j < tiles.length; j++) {
      const t = tiles[j]!, enCuenca = this.motor?.enCuenca?.(t) ?? true;
      const manantial = enCuenca && t.terrain !== 'water' && t.feature === 'spring';
      const i = this.inicio[p]! + j, lamina = esAguaAbierta(t, enCuenca);
      this.manantial[i] = Number(manantial);
      this.lamina[i] = Number(lamina);
      if (lamina) abierta++;
      else if (manantial) acuifero++;
    }
    this.superficieMar[p] = abierta;
    this.cuenca[p] = abierta + acuifero;
  }

  private reservaMar(p: number): number {
    return this.params.fisica.aguaMarPorCielo * this.cieloReferencia * this.cuenca[p]!;
  }

  /** El lote finito de agua de la lámina abierta, accesible desde sus celdas a la fauna acuática. */
  aguaAbierta(i: number, t: Tile): LoteRef {
    const p = this.paginaDe(i);
    if (this.superficieMar[p] === 0 || t.terrain !== 'water') return -1;
    return esAguaAbierta(t, this.motor?.enCuenca?.(t) ?? true) ? this.mar[p]! : -1;
  }

  /**
   * Da de alta la página p con los lotes de sus teselas, sacados de los escalares de `tiles` (ordenadas por celda local),
   * su aire y sus dos depósitos: es la fuente declarada «chunk nuevo». `luz` fija la temperatura inicial. Con el motor las
   * teselas toman un rango privado; el laboratorio da el índice `en`.
   */
  materializar(p: number, tiles: readonly Tile[], luz: number, en = -1): void {
    const i0 = en >= 0 ? en : this.abrir(p, tiles), nT = tiles.length, S = this.S, e = this.params.escalas, f = this.params.fisica;
    if (en >= 0) {
      for (let j = 0; j < nT; j++) {
        const t = tiles[j]!, i = i0 + j;
        this.celda[i] = p * 256 + local(t); this.x[i] = t.x; this.y[i] = t.y; this.cota[i] = t.elevation ?? 0;
      }
      this.inicio[p] = i0; this.fin[p] = i0 + nT;
      this.indexar(i0, i0 + nT);
    }
    const T = this.temperatura(p, luz), poro = CAP_SUELO / CAP_AIRE_TESELA, cajas = this.params.suelo;
    this.medirCuenca(p, tiles);
    let humedad = 0, hojas = 0;
    for (let j = 0; j < nT; j++) {
      const t = tiles[j]!, i = i0 + j, c = this.celda[i]!, fert = t.fertility ?? 0.5;
      this.suelo[i] = this.arena.nuevo(Rol.Suelo, c, 0);
      this.llenar(this.suelo[i]!, [
        [S.SiO2, Math.round(SUELO_MINERAL.SiO2 * cajas)], [S.CaCO3, Math.round(SUELO_MINERAL.CaCO3 * cajas)],
        [S.NH3, Math.round(NH3_FERTIL * fert * cajas)], [S.H3PO4, Math.round(H3PO4_FERTIL * fert * cajas)],
        [S.H2O, Math.round(t.moisture * e.humedad)],
        [S.N2, Math.round(AIRE_COLUMNA.N2 * poro)], [S.O2, Math.round(AIRE_COLUMNA.O2 * poro)], [S.CO2, Math.round(AIRE_COLUMNA.CO2 * poro)],
      ], T);
      humedad += Math.min(1, t.moisture);
      // Un vaso (charca, manantial, humedal) tiene su lote de agua aunque hoy esté seco: la lluvia y la escorrentía lo llenan.
      const potable = Math.round((t.drinkingWater ?? 0) * e.agua), vaso = esVaso(t);
      this.agua[i] = vaso ? this.arena.nuevo(Rol.Agua, c, 0) : -1;
      if (vaso && potable > 0) this.llenar(this.agua[i]!, [[S.H2O, potable]], T);
      this.vida[i] = this.arena.nuevo(Rol.Vida, c, 0);
      // La cobertura inicial de algas ya existe en el terreno procedural (growth). Se materializa
      // al abrir la página, con el mismo asiento inicial que el dosel terrestre.
      const vegetacion = this.lamina[i] ? Math.max(t.vegetation, t.growth ?? 0) : t.vegetation;
      const u = { hoja: Math.round(vegetacion * e.vegetacion), fruto: Math.round(t.food * e.alimento), tronco: Math.round((t.wood ?? 0) * e.madera) };
      hojas += u.hoja;
      if (this.lenosas) this.lenosas[i] = Number(t.biome === 'forest' && t.terrain !== 'shelter' && (t.cultivation ?? 0) === 0);
      const tejido = new Map<SustanciaId, number>();
      for (const o of ORGANOS) for (const [k, nu] of PARTES[o]) tejido.set(S[k], (tejido.get(S[k]) ?? 0) + u[o] * nu);
      this.llenar(this.vida[i]!, [...tejido], T);
      this.latente[i] = rocaLatenteDe(t, e.piedra);
    }
    // Aire de la página: la columna de cada tesela, con el vapor a la humedad relativa media de sus suelos. Si un vecino
    // ya le mandó vapor antes de materializarse, el lote existe y se aprovecha.
    this.aire[p] = this.buscar(p * 256, Rol.Aire) ? this.buscado[0]! : this.arena.nuevo(Rol.Aire, p * 256, 0);
    const gases = GASES_COLUMNA.reduce((s, g) => s + AIRE_COLUMNA[g], 0) * nT;
    this.llenar(this.aire[p]!, [
      ...GASES_COLUMNA.map((g) => [S[g], AIRE_COLUMNA[g] * nT] as const),
      [S.H2O, Math.round((humedad / nT) * this.vaporSaturado(gases, T))],
    ], T);
    // Igual que el aire bajo, la columna libre parte de la humedad del paisaje.
    const tAlto = T - f.enfriamientoAltura, gasesCielo = Math.round(f.oceanoPorTierra * gases);
    this.cielo[p] = this.arena.nuevo(ROL_DEPOSITO, p * 256 + CELDA_CIELO, 0);
    this.llenar(this.cielo[p]!, [
      ...GASES_COLUMNA.map((g) => [S[g], Math.round(f.oceanoPorTierra * AIRE_COLUMNA[g] * nT)] as const),
      [S.H2O, Math.round(this.params.llenadoCielo * (humedad / nT) * gasesCielo * this.razonVapor(tAlto))],
    ], tAlto);
    this.mar[p] = this.arena.nuevo(ROL_DEPOSITO, p * 256 + CELDA_MAR, 0);
    const reserva = Math.round(this.reservaMar(p));
    if (reserva > 0) this.llenar(this.mar[p]!, [[S.H2O, reserva]], T);
    this.cobertura[p] = hojas / nT / e.vegetacion;
    this.activa[p] = 1;
  }

  /**
   * Da de alta la página p con los lotes que ya tiene en la arena (un chunk que durmió, o un mundo cargado): los busca
   * por celda y rol, sin crear nada. La roca latente y los manantiales se leen de `tiles`; los guardados cuya roca cabía
   * en la vista solo traen `stone`. Devuelve false si la arena no tiene el suelo de su primera tesela.
   */
  adoptar(p: number, tiles: readonly Tile[]): boolean {
    if (!tiles.length || !this.buscar(p * 256 + local(tiles[0]!), Rol.Suelo)) return false;
    const i0 = this.abrir(p, tiles), e = this.params.escalas;
    let hojas = 0;
    for (let j = 0; j < tiles.length; j++) {
      const t = tiles[j]!, i = i0 + j, c = this.celda[i]!;
      this.suelo[i] = this.exigir(c, Rol.Suelo); this.vida[i] = this.exigir(c, Rol.Vida);
      hojas += this.unidades(i, this.u).hoja;
      this.agua[i] = this.buscar(c, Rol.Agua) ? this.buscado[0]! : -1;
      this.latente[i] = rocaLatenteDe(t, e.piedra);
    }
    this.aire[p] = this.exigir(p * 256, Rol.Aire);
    this.mar[p] = this.exigir(p * 256 + CELDA_MAR, ROL_DEPOSITO); this.cielo[p] = this.exigir(p * 256 + CELDA_CIELO, ROL_DEPOSITO);
    this.medirCuenca(p, tiles);
    this.cobertura[p] = hojas / tiles.length / e.vegetacion;
    this.activa[p] = 1;
    return true;
  }

  private buscar(celda: number, rol: Rol): boolean { return this.arena.lotes(celda, rol, this.buscado) > 0; }
  private exigir(celda: number, rol: Rol): LoteRef {
    if (!this.buscar(celda, rol)) throw new Error(`Mundo material: falta el lote de rol ${rol} de la celda ${celda}.`);
    return this.buscado[0]!;
  }

  /** La página deja de dar pasos; sus lotes siguen en la arena y en el libro. */
  dormir(p: number): void {
    if (p >= this.np) return;
    this.activa[p] = 0;
    this.indicesActivos.delete(p);
  }

  /** Vuelve a dar pasos una página dormida. Si otro dueño la cedió, la roca latente vigente llega con sus teselas. */
  despertar(p: number, tiles: readonly Tile[], cedido: boolean): boolean {
    const primera = tiles[0];
    if (!primera || !this.tiene(p)) return false;
    const i0 = this.inicio[p]!;
    if (this.fin[p]! - i0 !== tiles.length) return false;
    if (!this.arena.propio(this.suelo[i0]!) || !this.arena.propio(this.aire[p]!)) return false;
    if (Math.floor(this.x[i0]! / 16) !== Math.floor(primera.x / 16) || Math.floor(this.y[i0]! / 16) !== Math.floor(primera.y / 16)) return false;
    if (cedido) {
      const escala = this.params.escalas.piedra;
      for (let j = 0; j < tiles.length; j++) this.latente[i0 + j] = rocaLatenteDe(tiles[j]!, escala);
    }
    if (!this.lab && this.activa[p] !== 1) this.indexar(i0, this.fin[p]!);
    this.activa[p] = 1;
    return true;
  }

  /** Olvida la página p (sus lotes no se tocan): su ranura de chunk pasó a otro sitio del mundo o a otro dueño. */
  olvidar(p: number): void {
    if (p >= this.np) return;
    const inicio = this.inicio[p]!, fin = this.fin[p]!;
    if (this.lab) {
      for (let i = inicio; i < fin; i++) this.indicesLab[this.celda[i]!] = 0;
    } else if (inicio < fin) {
      const longitud = fin - inicio, libres = this.rangosLibres.get(longitud);
      if (libres) libres.push(inicio);
      else this.rangosLibres.set(longitud, [inicio]);
    }
    this.dormir(p);
    this.inicio[p] = 0; this.fin[p] = 0; this.aire[p] = -1; this.mar[p] = -1; this.cielo[p] = -1;
  }

  // ── Forzamiento y utilidades ──

  temperatura(p: number, luz: number): number { return T_NOCHE + (T_DIA - T_NOCHE) * luz + this.dT[p]!; }

  /** Fracción de la columna de aire que es capa límite a T: h / H, con H = R·T/(M·g). */
  capaLimite(T: number): number { return this.params.fisica.alturaCapaLimite * this.masaAire * GRAVEDAD / (R_MOL * T); }

  /** Cuantos de vapor por cuanto de gas seco de un aire saturado a T (Raoult–Dalton). */
  razonVapor(T: number): number {
    const tEb = this.quimica.sustancia(this.S.H2O).prop.tEbullicion;
    const x = fraccionVaporSaturado(T, tEb);
    return x / (1 - x);
  }

  /** Cuantos de vapor que satura la capa límite de un aire con `gases` cuantos de otros gases, con la capa a T y el
   * vapor saturado a `tVapor`. */
  vaporSaturado(gases: number, T: number, tVapor = T): number { return this.capaLimite(T) * gases * this.razonVapor(tVapor); }

  private esGas(id: SustanciaId, T: number): boolean {
    const k = id * 8192 + Math.round(T);
    let g = this.gas.get(k);
    if (g === undefined) this.gas.set(k, g = esGasA(this.quimica.sustancia(id), T));
    return g;
  }

  /** Sustancias de `l` en el búfer de trabajo (válido hasta la siguiente llamada). */
  especies(l: LoteRef): Uint32Array {
    const n = this.leerEspecies(l);
    return this.ids.subarray(0, n);
  }

  private leerEspecies(l: LoteRef): number {
    let n = this.arena.especies(l, this.ids);
    if (n > this.ids.length) n = this.arena.especies(l, this.ids = new Uint32Array(2 * n));
    return n;
  }

  /** Como `leerEspecies`, y además los cuantos de cada especie en `cantidades` (misma vuelta por la arena). */
  private leerEspeciesCant(l: LoteRef): number {
    let n = this.arena.especies(l, this.ids, this.cantidades);
    if (n > this.ids.length || n > this.cantidades.length) {
      const t = 2 * n;
      this.ids = new Uint32Array(t);
      this.cantidades = new Float64Array(t);
      n = this.arena.especies(l, this.ids, this.cantidades);
    }
    return n;
  }

  private pide(esp: SustanciaId, cuantos: number): Pedido { this.pedido.esp = esp; this.pedido.cuantos = cuantos; return this.pedido; }

  /** Vista del aire de la página p (para dibujar nubes, lluvia y ríos): su humedad relativa a T, y lo que llovió y lo que
   * escurrió al mar en su último paso, en unidades de humedad por tesela. */
  vistaAire(p: number, T: number, out: VistaAire): VistaAire {
    const a = this.aire[p]!, nT = this.fin[p]! - this.inicio[p]!, hum = this.params.escalas.humedad;
    out.humedadRelativa = this.arena.cuantos(a, this.S.H2O) / this.vaporSaturado(this.gasesSecos(a, T), T);
    out.lluvia = this.lluvia[p]! / nT / hum;
    out.desague = this.desague[p]! / nT / hum;
    return out;
  }

  lotesTesela(i: number): LotesTesela {
    return { suelo: this.suelo[i]!, agua: this.agua[i]!, vida: this.vida[i]!, latente: this.latente[i]! };
  }

  vista(i: number, out: VistaTesela): VistaTesela {
    return vistaTesela((l, id) => this.arena.cuantos(l, id), this.lotesTesela(i), this.S.H2O, this.params.escalas, this.organos, out, this.u);
  }

  unidades(i: number, out: Unidades): Unidades { return unidadesVida((l, id) => this.arena.cuantos(l, id), this.vida[i]!, this.organos, out); }

  /** Acota la descomposición redondeada por la composición real de los lotes viejos, que podían perder especies sueltas. */
  private pasto(i: number): Unidades {
    const vida = this.vida[i]!, A = this.arena, S = this.S;
    const cuantos = {
      madera: A.cuantos(vida, S.madera),
      CH2: A.cuantos(vida, S.CH2),
      proteina: A.cuantos(vida, S.proteina),
      orgP: A.cuantos(vida, S.orgP),
      CaHPO4: A.cuantos(vida, S.CaHPO4),
    };
    const u = descomponerVida([cuantos.madera, cuantos.CH2, cuantos.proteina], this.organos, this.u);
    for (const [s, nu] of PARTES.hoja) {
      const reservados = s === 'madera' ? u.tronco : 0;
      u.hoja = Math.min(u.hoja, Math.max(0, Math.floor((cuantos[s] - reservados) / nu)));
    }
    for (const [s, nu, hoja] of PARTES_FRUTO_CON_HOJA) {
      u.fruto = Math.min(u.fruto, Math.max(0, Math.floor((cuantos[s] - hoja * u.hoja) / nu)));
    }
    // En una lámina, la fracción retenida representa la biomasa adherida al sustrato.
    const residual = this.lamina[i] ? Math.floor(this.hojaResidual * this.luzSumergida(i)) : this.hojaResidual;
    u.hoja = Math.max(0, u.hoja - residual);
    return u;
  }

  masaPasto(i: number): number {
    const u = this.pasto(i);
    return u.hoja * this.masaOrgano.hoja + u.fruto * this.masaOrgano.fruto;
  }

  energiaPasto(i: number): number {
    const u = this.pasto(i);
    return u.hoja * this.energiaOrgano.hoja + u.fruto * this.energiaOrgano.fruto;
  }

  /** La boca fija el bocado medio; el límite de espacio es estricto incluso tras redondear. */
  pastorear(i: number, destino: LoteRef, kg: number, espacio: number, azar: () => number): number {
    if (!(kg > 0)) return 0;
    const u = this.pasto(i), vida = this.vida[i]!, masas = this.masaOrgano;
    const ofrecido = u.hoja * masas.hoja + u.fruto * masas.fruto;
    if (!(ofrecido > 0)) return 0;
    const fraccion = Math.min(1, kg / ofrecido);
    let comido = 0;
    for (const o of ORGANOS_PASTABLES) {
      if (u[o] === 0) continue;
      const n = Math.min(entero(u[o] * fraccion, azar), Math.floor((espacio - comido) / masas[o]));
      if (n <= 0) continue;
      this.moverUnidades(vida, destino, o, n);
      if (o === 'hoja') this.restarHojas(i, n);
      comido += n * masas[o];
    }
    return comido;
  }

  /** Deja en `fN` y `fP` la toma de N y de P que permite el suelo `l` (Monod sobre su N mineral y sus fosfatos). */
  private nutrientes(l: LoteRef): void {
    const n = this.arena.cuantos(l, this.S.NH3);
    let p = 0;
    for (const id of this.plantillas.fosfatos) p += this.arena.cuantos(l, id);
    this.fN = n / (n + this.params.kmN); this.fP = p / (p + this.params.kmP);
  }

  /** Fertilidad de la tesela i como la leen las leyes escalares: el menor de su N mineral y su P sobre los de un suelo de
   * fertilidad 1 (la inversa de cómo se materializa). */
  fertilidad(i: number): number {
    const l = this.suelo[i]!, cajas = this.params.suelo;
    let p = 0;
    for (const id of this.plantillas.fosfatos) p += this.arena.cuantos(l, id);
    return Math.min(this.arena.cuantos(l, this.S.NH3) / (NH3_FERTIL * cajas), p / (H3PO4_FERTIL * cajas));
  }

  /** Fracción de la tesela i que cubre su dosel (lo que no deja ver el suelo). */
  cubierta(i: number): number { return captura(this.unidades(i, this.u).hoja / this.params.escalas.vegetacion, this.params.fisica); }

  paginasPropias(): number[] {
    const out: number[] = [];
    for (let p = 0; p < this.np; p++) if (this.lab ? this.dueno[p] === this.hilo : this.activa[p] === 1) out.push(p);
    return out;
  }

  private get laboratorio(): NonNullable<Nucleo['laboratorio']> {
    if (!this.lab) throw new Error('Solo el mundo del laboratorio tiene arena y memoria propias.');
    return this.lab;
  }
  /** Descriptor para conectar otros hilos (solo laboratorio). */
  get d(): DescriptorMundo { return this.laboratorio.d; }
  /** La arena con lo que no está en el contrato (barrera, saldo, muestras): solo laboratorio. */
  get arenaLab(): ArenaLotes { return this.laboratorio.arena; }

  /** Lo que el coordinador hace en F0 antes de un paso: reservas para lo que los hilos puedan crear (solo laboratorio;
   * con el motor las reserva quien administra la arena). */
  prepararPaso(): void {
    const { memorias, d } = this.laboratorio;
    memorias.lotes.prepararF0(256 * d.hilos, LOTES_POR_BLOQUE);
    // Las dos medias ventanas de vida pueden agotar y reponer especies de desborde en cada suelo.
    memorias.desborde.prepararF0(4096 + 16 * this.n);
  }

  // ── Paso ──

  /** Un paso entero con un solo hilo: las dos fases seguidas. Con varios, cada hilo hace `pasarLocal` y, cuando todos han
   * terminado, `recibir`. */
  pasar(f: Forzamiento): void {
    if (this.d.hilos !== 1) throw new Error('Con varios hilos, pasarLocal en todos y después recibir en todos.');
    this.pasarLocal(f); this.recibir();
  }

  /** Fase local de todas las páginas de este hilo (laboratorio). */
  pasarLocal(f: Forzamiento): void {
    this.arenaLab.barrera();
    for (let p = 0; p < this.np; p++) if (this.dueno[p] === this.hilo && this.activa[p] === 1) this.pasarPagina(p, f);
  }

  /** Segunda fase (laboratorio): cada página abona el vapor y la escorrentía que le mandaron sus vecinas. */
  recibir(): void {
    const H2O = this.S.H2O, tr = this.transito, superficie = this.transitoSuperficie;
    for (let p = 0; p < this.np; p++) {
      if (this.dueno[p] !== this.hilo) continue;
      // Todos los pasos locales ya acabaron. El frente siguiente solo se lee en el próximo paso.
      this.coberturaPrevia![p] = this.cobertura[p]!;
      for (let dir = 0; dir < 4; dir++) {
        const q = this.vecinas[4 * p + dir]!;
        if (q < 0) continue;
        const k = 2 * (4 * q + (dir ^ 1)), n = tr[k]!, calor = tr[k + 1]!;
        if (n > 0 || calor > 0) {
          this.arena.abonar(this.aire[p]!, Float64Array.of(H2O, n, 0, calor), this.libro);
          tr[k] = 0; tr[k + 1] = 0;
        }
        for (let pos = 0; pos < 16; pos++) {
          const sitio = sitioEnVuelo(q, dir ^ 1, pos), agua = superficie[sitio]!;
          const calor = superficie[sitio + 1]!;
          if (agua === 0 && calor === 0) continue;
          // El índice denso del laboratorio conserva la tesela incluso si el receptor ya se durmió.
          const i = this.indicesLab[p * 256 + bordeLocal(dir, pos)]! - 1;
          this.arena.abonar(this.suelo[i]!, Float64Array.of(H2O, agua, 0, calor), this.libro);
          superficie[sitio] = 0; superficie[sitio + 1] = 0;
        }
      }
    }
  }

  private tomarAzar(p: number): void { if (!this.motor) this.semilla = this.estadoAzar[p]!; }
  private dejarAzar(p: number): void { if (!this.motor) this.estadoAzar[p] = this.semilla; }
  private partido(f: Forzamiento): boolean { return this.params.reparto === 'strang' && f.dt > 1; }

  /** Un paso de la página p. Son tres tramos para que la química de los suelos pueda ir a la tarjeta entre el primero y
   * el último: `pasarAntes`, `quimicaSuelos` (o su equivalente aplicado desde fuera) y `pasarDespues`. */
  pasarPagina(p: number, f: Forzamiento): void {
    this.pasarAntes(p, f); this.quimicaSuelos(p, f.dt); this.pasarDespues(p, f);
  }

  /** Ventana dormida: conserva el ciclo del agua y la planta sin volver a barrer toda la química de cada tesela. */
  pasarDormida(p: number, f: Forzamiento): void {
    this.tomarAzar(p);
    this.vivir(p, f.luz, f.dt, f, true);
    this.dejarAzar(p);
    this.pasarDespues(p, f, false, true);
  }

  /** Primera media ventana de vida (o la ventana entera con el reparto 'inicio'). */
  pasarAntes(p: number, f: Forzamiento): void {
    this.tomarAzar(p);
    this.vivir(p, f.luz, this.partido(f) ? f.dt / 2 : f.dt, f);
    this.dejarAzar(p);
  }

  /** Química de los suelos de la página (descomposición y respiración), con la κ del rol. */
  quimicaSuelos(p: number, dt: number): void {
    this.tomarAzar(p);
    for (let i = this.inicio[p]!, i1 = this.fin[p]!; i < i1; i++) pasoLote(this.ctx, this.suelo[i]!, dt, K_SUELO);
    this.dejarAzar(p);
  }

  quimicaCharcas(p: number, dt: number): void {
    this.tomarAzar(p);
    for (let i = this.inicio[p]!, i1 = this.fin[p]!; i < i1; i++)
      if (this.agua[i]! >= 0) pasoLote(this.ctx, this.agua[i]!, dt, SIN);
    this.dejarAzar(p);
  }

  /** El resto del paso: química de charcas y aire, intercambios, ciclo del agua, segunda media ventana de vida y radiación. */
  pasarDespues(p: number, f: Forzamiento, charcasHechas = false, dormida = false): void {
    const { dt } = f, a = this.aire[p]!, i0 = this.inicio[p]!, i1 = this.fin[p]!, c = this.ctx;
    const partido = !dormida && this.partido(f);
    const luzFin = f.luzFin ?? f.luz;
    const T = this.temperatura(p, partido ? (f.luz + luzFin) / 2 : f.luz);
    const Taire = T - enfriamientoLluvia(f);
    if (!dormida && !charcasHechas) this.quimicaCharcas(p, dt);
    this.tomarAzar(p);
    if (!dormida) pasoLote(c, a, dt, SIN);
    const capAire = CAP_AIRE_TESELA * (i1 - i0);
    const relajacion = relajacionGas(G_SUELO, CAP_SUELO, capAire, dt);
    const pSuelo = relajacion * capAire / (CAP_SUELO + capAire), pAire = relajacion * CAP_SUELO / (CAP_SUELO + capAire);
    const mar = this.mar[p]!, capacidadMar = this.reservaMar(p);
    for (let i = i0; i < i1; i++) {
      if (!dormida) this.intercambiarSuelo(this.suelo[i]!, a, capAire, dt, T, pSuelo, pAire);
      if (this.agua[i]! >= 0) fluir(c, this.agua[i]!, this.suelo[i]!, this.S.H2O, this.params.gCharca, this.params.escalas.agua, this.params.escalas.humedad, 0, dt);
      else if (this.lamina[i] && capacidadMar > 0) {
        // El sedimento bajo la lámina intercambia agua con ella, igual que el fondo de una charca.
        fluir(c, mar, this.suelo[i]!, this.S.H2O, this.params.gCharca, capacidadMar, this.params.escalas.humedad, 0, dt);
      }
    }
    this.vapor(p, dt, Taire, f.evapScale ?? 1);
    this.mezclarCielo(p, dt, Taire, f.evapScale ?? 1);
    this.llover(p, f, Taire);
    this.escurrir(p, dormida);
    this.manar(p, dt, dormida);
    if (!dormida) this.enviar(p, dt, f.viento);
    this.posar(p, Taire);
    if (!dormida) this.descomponer(p, dt);
    if (partido) this.vivir(p, luzFin, dt / 2, f);
    for (let i = i0; i < i1; i++) {
      this.termostato(this.suelo[i]!, T); this.termostato(this.vida[i]!, T);
      if (this.agua[i]! >= 0) this.termostato(this.agua[i]!, T);
    }
    this.termostato(a, Taire);
    this.termostato(this.mar[p]!, T);
    this.termostato(this.cielo[p]!, Taire - this.params.fisica.enfriamientoAltura);
    this.dejarAzar(p);
  }

  /** Vida de la página durante dt: crecer y caer en cada tesela. */
  private vivir(p: number, luz: number, dt: number, f: Forzamiento, dormida = false): void {
    const i0 = this.inicio[p]!, i1 = this.fin[p]!, a = this.aire[p]!;
    const transpiracion = luz > 0 ? this.demandaTranspiracion(p, a, luz, f) : 0;
    const semillas = luz > 0 ? this.lluviaSemillas(p, dormida) : 0;
    let hojas = 0;
    for (let i = i0; i < i1; i++) {
      const crecio = this.crecer(i, p, a, luz * (f.growthScale ?? 1), dt, transpiracion, dormida, semillas);
      hojas += this.caer(i, p, dt, crecio);
    }
    if (i1 > i0) this.cobertura[p] = hojas / (i1 - i0) / this.params.escalas.vegetacion;
  }

  private lluviaSemillas(p: number, dormida: boolean): number {
    const propia = !dormida && this.coberturaPrevia ? this.coberturaPrevia[p]! : this.cobertura[p]!;
    if (dormida || this.activa[p] !== 1 || (this.motor && !this.motor.coberturaVecina)) return propia;
    const motor = this.motor;
    let total = 0, vivas = 0;
    for (let dir = 0; dir < 4; dir++) {
      const q = motor?.paginaVecina ? motor.paginaVecina(p, dir) : this.vecinaDe(p, dir);
      if (q < 0) continue;
      const cobertura = motor ? motor.coberturaVecina?.(q) ?? 0 : this.activa[q] === 1 ? this.coberturaPrevia![q]! : 0;
      if (cobertura > 0) { total += cobertura; vivas++; }
    }
    return vivas === 0 ? propia : (1 - FRACCION_BORDE) * propia + FRACCION_BORDE * (total / vivas);
  }

  /** El estoma transporta CO₂ al interior y vapor hacia fuera. La geometría común se cancela en el cociente de flujos. */
  private demandaTranspiracion(p: number, aire: LoteRef, luz: number, f: Forzamiento): number {
    const T = this.temperatura(p, luz), Taire = T - enfriamientoLluvia(f);
    const capa = this.capaLimite(Taire), secos = capa * this.gasesSecos(aire, Taire);
    const co2 = capa * this.arena.cuantos(aire, this.S.CO2);
    if (!(co2 > 0)) return 0;
    const vapor = this.arena.cuantos(aire, this.S.H2O);
    const razon = this.razonVapor(T);
    const deficitVapor = Math.max(0, razon / (1 + razon) * (secos + vapor) - vapor);
    const { difusionRelativaVaporCO2, caidaCO2Foliar } = this.params.fisica;
    return (f.evapScale ?? 1) * difusionRelativaVaporCO2 * deficitVapor / (caidaCO2Foliar * co2);
  }

  /** Transmitancia de la columna sobre el fondo (Beer–Lambert, profundidad en la escala de cotas del terreno). */
  private luzSumergida(i: number): number {
    return Math.exp(-4 * Math.max(0, 0.37 - this.cota[i]!));
  }

  /**
   * Sol y síntesis: cada órgano produce G·luz·agua·nutrientes·captura·dt unidades base, recortado a lo que haya de cada
   * entrada (`copiar`). La captura es la del dosel propio más las plántulas que llegan de la página; los nutrientes
   * frenan con la toma de Monod del N mineral y del P del suelo (Liebig), y la parte que el N del suelo no cubre solo
   * puede venir de la fijación de N₂. En bosque, el dosel establecido permite que brote un brinzal. El sol entra como
   * calor en la Vida (fuente declarada) y lo que la síntesis no usa lo devuelve el termostato (radiación). La raíz paga el agua que
   * fija la reacción y la que sube por los estomas al aire. Solo se transpira por la síntesis que ocurrió.
   */
  private crecer(i: number, p: number, aire: LoteRef, luz: number, dt: number, transpiracion = 0, dormida = false,
    semillas = this.lluviaSemillas(p, dormida)): boolean {
    if (!(luz > 0)) return false;
    const u = this.unidades(i, this.u);
    const e = this.params.escalas, fi = this.params.fisica, G = this.params.crecimiento;
    const cobertura = u.hoja / e.vegetacion;
    const dosel = cobertura + fi.dispersionSemillas * semillas;
    if (!(dosel > 0)) return false;
    const vida = this.vida[i]!, suelo = this.suelo[i]!, H2O = this.S.H2O;
    let aguaRaiz = this.arena.cuantos(suelo, H2O);
    const riego = Math.min(1, aguaRaiz / e.humedad);
    this.nutrientes(suelo);
    // Liebig, como `liebig`, sin crear un objeto por tesela.
    const delSuelo0 = Math.min(this.fP, this.fN), fijable = Math.min(this.fP, this.fN + (1 - this.fN) * fi.fijacionN2) - delSuelo0;
    // La preparación mejora la tasa de síntesis; las plantillas siguen limitadas por los reactivos reales.
    const acuatico = this.lamina[i] === 1 && this.arena.cuantos(this.mar[p]!, H2O) > 0;
    const cultivo = this.motor?.cultivo?.(i) ?? 0;
    const base = luz * riego * captura(dosel, fi) * dt * (acuatico ? this.luzSumergida(i) : 1), z = this.ctx.azar;
    if (acuatico) transpiracion = 0;
    // El dosel ralo reinvierte parte de la síntesis reproductiva en superficie fotosintética.
    // El cambio de unidades conserva el presupuesto de energía química de ambos órganos.
    const reinversion = 0.5 * Math.max(0, 1 - cobertura / REFERENCIA.capacidad);
    const hojasDeFruto = reinversion * G.fruto * this.plantillas.dHMax.fruto / this.plantillas.dHMax.hoja;
    const conSuelo = this.pideSuelo, conFijacion = this.pideFijado;
    const lenosa = !acuatico && (u.tronco > 0 || (u.hoja >= this.hojaEstablecimiento && cultivo === 0
      && (this.lenosas ? this.lenosas[i] === 1 : this.motor?.esLenosa?.(i) === true)));
    let sol = 0;
    for (const o of ORGANOS) {
      // El tronco no lleva N: todo lo que los nutrientes dejan crecer sale por su única plantilla.
      const sinN = o === 'tronco';
      const tasa = sinN ? G.tronco * Number(lenosa)
        : o === 'hoja' ? G.hoja + hojasDeFruto : G.fruto * (1 - reinversion);
      let crece = tasa * base * (sinN ? 1 : 1 + cultivo);
      if (dormida) {
        // Solo se capta luz para la síntesis accesible con el agua y carbono presentes en esta media ventana.
        const carbono = this.arena.cuantos(aire, this.S.CO2);
        let posible = 0;
        for (const v of this.plantillas[o]) posible = Math.max(posible, v.k * Math.floor(Math.min(aguaRaiz / v.agua, carbono / v.carbono)));
        crece = Math.min(crece, posible);
      }
      conSuelo[o] = entero(crece * (sinN ? delSuelo0 + fijable : delSuelo0), z);
      conFijacion[o] = sinN ? 0 : entero(crece * fijable, z);
      if (!dormida) sol += (conSuelo[o] + conFijacion[o]) * this.plantillas.dHMax[o];
    }
    if (!dormida) {
      if (sol <= 0) return false;
      this.captarSol(vida, Math.ceil(sol));
    }
    const fuentes = [suelo, aire];
    let cambio = false;
    for (const o of ORGANOS) {
      let delSuelo = conSuelo[o], fijado = conFijacion[o];
      for (const v of this.plantillas[o]) {
        const porUnidad = Math.round(transpiracion * v.carbono);
        const demanda = v.fija ? fijado : delSuelo;
        let max = Math.floor(Math.min(demanda / v.k, aguaRaiz / (v.agua + porUnidad)));
        if (dormida && max > 0) {
          for (const { id, nu } of v.p.sintesis.entradas) {
            max = Math.min(max, Math.floor((this.arena.cuantos(suelo, id) + this.arena.cuantos(aire, id)) / nu));
          }
        }
        if (max <= 0) continue;
        const energia = max * Math.max(0, v.p.sintesis.dH);
        if (dormida && energia > 0) this.captarSol(vida, energia);
        const n = copiar(this.arena, this.quimica, v.p, vida, fuentes, aire, energia, max);
        cambio ||= n > 0;
        const movido = n && porUnidad ? this.arena.moverParte(suelo, aire, this.pide(H2O, n * porUnidad)) : 0;
        this.cuentas[TRANSPIRACION]! += movido;
        aguaRaiz -= n * v.agua + movido;
        const hecho = v.k * n;
        if (v.fija) fijado -= hecho; else delSuelo -= hecho;
      }
    }
    return cambio;
  }

  private captarSol(vida: LoteRef, julios: number): void {
    this.arena.fuente(vida, Float64Array.of(0, julios), this.libro);
    this.cuentas[SOL]! += julios;
  }

  /** Caída al suelo (hojarasca, frutos, troncos muertos): binomial de las unidades de cada órgano, por unidades enteras.
   * Es la senescencia proporcional a la biomasa, y por ella vuelven al suelo el N y el P. */
  private caer(i: number, p: number, dt: number, cambio: boolean): number {
    const u = this.unidades(i, this.u), vida = this.vida[i]!, suelo = this.suelo[i]!, d = this.params.caida;
    let hojas = u.hoja;
    for (const o of ORGANOS) {
      const k = binomial(u[o], -Math.expm1(-d[o] * dt), this.ctx.azar);
      if (k > 0) { this.moverUnidades(vida, suelo, o, k); this.cuentas[CAIDA]! += k * NU_ORGANO[o]; cambio = true; }
      if (o === 'hoja') hojas -= k;
    }
    if (cambio && this.activa[p] === 1) this.motor?.cambioVida?.(i, p);
    return hojas;
  }

  private moverUnidades(de: LoteRef, a: LoteRef, o: Organo, k: number): void {
    for (const [s, nu] of PARTES[o]) this.arena.moverParte(de, a, this.pide(this.S[s], k * nu));
  }

  /** Intercambio de gases suelo–aire (`intercambioBruto` por cada gas presente en cualquiera de los dos). El NH₃ se
   * disuelve en el agua del suelo (Henry): al volumen del poro se le suma el del agua por su solubilidad, así que un suelo
   * húmedo retiene casi todo su N mineral y uno seco lo pierde al aire (volatilización). */
  private intercambiarSuelo(l: LoteRef, aire: LoteRef, capA: number, dt: number, T: number, pSuelo: number, pAire: number): void {
    const vistos = this.vistos, fi = this.params.fisica;
    vistos.clear();
    // El orden de las especies fija el orden de consumo de azar. Lee ambos lotes antes de mover nada.
    this.anotarGases(l, T);
    this.anotarGases(aire, T);
    const disuelve = 1 + fi.solubilidadNH3 * fi.aguaPorPoro * this.arena.cuantos(l, this.S.H2O) / this.params.escalas.humedad;
    for (const id of vistos) {
      if (id === this.S.NH3) intercambioBruto(this.ctx, l, aire, id, G_SUELO, CAP_SUELO * disuelve, capA, dt);
      else intercambiarConProbabilidades(this.ctx, l, aire, id, pSuelo, pAire);
    }
  }

  private anotarGases(l: LoteRef, T: number): void {
    const n = this.leerEspecies(l), ids = this.ids, vistos = this.vistos;
    for (let i = 0; i < n; i++) {
      const id = ids[i]!;
      if (!vistos.has(id) && id !== this.S.H2O && this.esGas(id, T)) vistos.add(id);
    }
  }

  /**
   * Evaporación y condensación (Dalton): cada tesela intercambia con su columna de aire r·(a·s − v), con s y v el vapor
   * saturado y el que hay por columna, a la actividad del agua de su superficie (1 en una charca, la humedad en el suelo,
   * hasta 1) y r = 1 − e^(−dt/τ). Con el aire más frío (noche, lluvia) s baja y el vapor vuelve como rocío.
   */
  private vapor(p: number, dt: number, T: number, escala: number): void {
    const a = this.aire[p]!, H2O = this.S.H2O, i0 = this.inicio[p]!, i1 = this.fin[p]!, nT = i1 - i0;
    const sCol = this.vaporSaturado(this.gasesSecos(a, T), T) / nT, vCol = this.arena.cuantos(a, H2O) / nT;
    const r = -Math.expm1(-dt * escala / this.params.tauVapor), hum = this.params.escalas.humedad;
    for (let i = i0; i < i1; i++) {
      // La lámina ya intercambia vapor con el cielo; el poro sumergido no está expuesto al aire.
      if (this.lamina[i] && this.arena.cuantos(this.mar[p]!, H2O) > 0) continue;
      const abierta = this.charcaConAgua(i), sup = abierta ? this.agua[i]! : this.suelo[i]!;
      const actividad = abierta ? 1 : Math.min(1, this.arena.cuantos(sup, H2O) / hum);
      const deficit = actividad * sCol - vCol;
      // Solo la evaporación del suelo se frena bajo follaje y cobertura de cultivo.
      const sueloEvapora = deficit > 0 && !abierta;
      const expuesto = sueloEvapora ? (1 - this.cubierta(i)) / (1 + (this.motor?.cultivo?.(i) ?? 0)) : 1;
      const x = r * expuesto * deficit, k = entero(Math.abs(x), this.ctx.azar);
      if (k === 0) continue;
      if (x > 0) this.arena.moverParte(sup, a, this.pide(H2O, k));
      else this.arena.moverParte(a, sup, this.pide(H2O, k));
    }
  }

  private gasesSecos(a: LoteRef, T: number): number {
    const n = this.leerEspeciesCant(a);
    let gases = 0;
    for (let i = 0; i < n; i++) {
      const id = this.ids[i]!;
      if (id !== this.S.H2O && this.esGas(id, T)) gases += this.cantidades[i]!;
    }
    return gases;
  }

  /**
   * El cielo y el mar de la página. El arrastre mezcla la capa límite con el cielo (flujos brutos en los dos sentidos:
   * las concentraciones se igualan): el vapor, que en el aire de la página solo ocupa la capa límite, y los gases de la
   * columna (N₂, O₂ y CO₂), de los que la capa límite es la fracción h/H; así el CO₂ que la vegetación fija vuelve del
   * aire del planeta, que es finito. Los gases que el aire libre no tiene (NH₃, H₂) no se mezclan: el NH₃ que un suelo
   * seco suelta se queda en el aire de la página y vuelve a sus suelos cuando se mojan (`intercambiar`). Después el mar evapora hacia el cielo lo que le falta para saturarse a la
   * temperatura de la altura (Dalton, en los dos sentidos: un cielo sobresaturado condensa sobre el mar).
   */
  private mezclarCielo(p: number, dt: number, Taire: number, escala: number): void {
    const a = this.aire[p]!, cielo = this.cielo[p]!, A = this.arena, H2O = this.S.H2O, fi = this.params.fisica;
    const capa = this.capaLimite(Taire), g = capa / this.params.tauSeco, oceano = fi.oceanoPorTierra;
    intercambioBruto(this.ctx, a, cielo, H2O, g, capa, oceano, dt);
    this.cuentas[CIELO_SALE]! += bruto.ida; this.cuentas[CIELO_ENTRA]! += bruto.vuelta;
    for (const id of this.gasesLibres) intercambioBruto(this.ctx, a, cielo, id, g, 1, oceano, dt);
    const superficie = this.superficieMar[p]!;
    if (superficie === 0) return;
    const tAlto = Taire - fi.enfriamientoAltura, satura = this.gasesSecos(cielo, tAlto) * this.razonVapor(tAlto);
    const fraccion = superficie / (this.fin[p]! - this.inicio[p]!);
    const x = -Math.expm1(-dt * escala * fraccion / this.params.tauMar) * (satura - A.cuantos(cielo, H2O));
    const k = entero(Math.abs(x), this.ctx.azar);
    if (k === 0) return;
    this.cuentas[EVAPORA_MAR]! += x > 0 ? A.moverParte(this.mar[p]!, cielo, this.pide(H2O, k)) : -A.moverParte(cielo, this.mar[p]!, this.pide(H2O, k));
  }

  /**
   * Lluvia. Cuando el tiempo del mundo es de lluvia el cielo suelta su agua con la constante de tiempo de la nube (la
   * estación la acelera o la frena con `lluviaEscala`): no llueve más de lo que el cielo tiene. Además, lo que el aire de
   * la página tiene por encima de la saturación condensa (rocío, o lluvia con el aire frío del chubasco). Todo cae
   * repartido por igual entre las teselas: en la charca si la hay, si no en el suelo.
   */
  private llover(p: number, f: Forzamiento, T: number): void {
    const a = this.aire[p]!, cielo = this.cielo[p]!, H2O = this.S.H2O, A = this.arena;
    let nube = 0;
    if (f.lluvia) {
      nube = binomial(A.cuantos(cielo, H2O), -Math.expm1(-f.dt * (f.lluviaEscala ?? 1) / this.params.tauLluvia), this.ctx.azar);
      if (nube > 0) nube = A.moverParte(cielo, a, this.pide(H2O, nube));
      this.cuentas[LLUVIA]! += nube; this.cuentas[CIELO_ENTRA]! += nube;
    }
    const exceso = Math.max(0, A.cuantos(a, H2O) - Math.floor(this.vaporSaturado(this.gasesSecos(a, T), T)));
    // Lo que viene de la nube cae entero aunque el aire aún no esté saturado: la gota no se queda en el camino.
    const cae = Math.max(exceso, Math.min(nube, A.cuantos(a, H2O)));
    this.lluvia[p] = cae;
    if (cae <= 0) return;
    const i0 = this.inicio[p]!, nT = this.fin[p]! - i0;
    const cada = Math.floor(cae / nT), resto = cae - cada * nT, primero = Math.floor(this.ctx.azar() * nT);
    for (let j = 0; j < nT; j++) {
      const i = i0 + j, k = cada + ((j - primero + nT) % nT < resto ? 1 : 0);
      if (k > 0) A.moverParte(a, this.agua[i]! >= 0 ? this.agua[i]! : this.suelo[i]!, this.pide(H2O, k));
    }
  }

  /** Por encima de capacidad de campo hay una lámina superficial. Primero llena los vasos locales; lo que rebosa
   * desagua a una reserva con retorno o sigue el relieve. Una depresión sin salida conserva la lámina en su suelo. */
  private escurrir(p: number, local: boolean): void {
    const H2O = this.S.H2O, A = this.arena, e = this.params.escalas, i0 = this.inicio[p]!, i1 = this.fin[p]!, mar = this.mar[p]!;
    const retorno = this.cuenca[p]! > 0;
    // Un guardado anterior podía haber acumulado agua en un depósito interior sin retorno.
    const embalsada = retorno ? 0 : A.cuantos(mar, H2O);
    if (embalsada > 0) {
      let baja = i0;
      for (let i = i0 + 1; i < i1; i++) if (this.cota[i]! < this.cota[baja]!) baja = i;
      A.moverParte(mar, this.suelo[baja]!, this.pide(H2O, embalsada));
    }
    let j = i0, fuera = 0;
    const hueco = (i: number) => this.agua[i]! >= 0 ? e.agua - A.cuantos(this.agua[i]!, H2O) : 0;
    for (let i = i0; i < i1; i++) {
      const suelo = this.suelo[i]!;
      let sobra = A.cuantos(suelo, H2O) - e.humedad;
      while (sobra > 0 && j < i1) {
        const libre = hueco(j), k = Math.min(sobra, libre);
        const movido = k > 0 ? A.moverParte(suelo, this.agua[j]!, this.pide(H2O, k)) : 0;
        sobra -= movido;
        if (movido < k || movido >= libre) j++;
      }
      if (retorno && sobra > 0) fuera += A.moverParte(suelo, mar, this.pide(H2O, sobra));
    }
    for (let i = i0; i < i1; i++) {
      const h = this.agua[i]! >= 0 ? hueco(i) : 0;
      if (h < 0) {
        const movido = A.moverParte(this.agua[i]!, retorno ? mar : this.suelo[i]!, this.pide(H2O, -h));
        if (retorno) fuera += movido;
      }
    }
    const superficial = retorno ? 0 : this.escurrirSuperficie(p, local);
    this.desague[p] = fuera + superficial;
    this.cuentas[DESAGUE]! += fuera;
    this.cuentas[ESCORRENTIA]! += superficial;
  }

  /** Una arista por ventana, hacia la cardinal materializada más baja. Se mide antes de trasladar para que el orden
   * de las teselas no haga atravesar varias celdas a la misma lámina en una sola ventana. */
  private escurrirSuperficie(p: number, soloPagina: boolean): number {
    const { arena, S: { H2O }, params: { escalas: { humedad } } } = this;
    const flujos: { i: number; celda: number; direccion: number; cuantos: number }[] = [];
    for (let i = this.inicio[p]!, fin = this.fin[p]!; i < fin; i++) {
      const cuantos = arena.cuantos(this.suelo[i]!, H2O) - humedad;
      if (cuantos <= 0) continue;
      const x = this.x[i]!, y = this.y[i]!;
      let cota = this.cota[i]!, celda = -1, direccion = -1;
      for (let dir = 0; dir < 4; dir++) {
        const vx = x + DX[dir]!, vy = y + DY[dir]!;
        const local = (x >> 4) === (vx >> 4) && (y >> 4) === (vy >> 4);
        if (!local && soloPagina) continue;
        if (!local && this.motor) {
          const vecino = this.motor.sueloVecino?.(vx, vy);
          if (!vecino || vecino.cota >= cota) continue;
          celda = vecino.celda; cota = vecino.cota; direccion = dir;
          continue;
        }
        const q = local ? p : this.vecinaDe(p, dir);
        if (q < 0) continue;
        const destino = q * 256 + casilla(vx, vy), indice = this.indiceDe(destino);
        if (indice < 0 || this.cota[indice]! >= cota) continue;
        celda = destino; cota = this.cota[indice]!; direccion = local ? -1 : dir;
      }
      if (celda >= 0) flujos.push({ i, celda, direccion, cuantos });
    }
    let total = 0;
    for (const { i, celda, direccion, cuantos } of flujos) {
      const suelo = this.suelo[i]!, pedido = this.pide(H2O, cuantos);
      if (direccion < 0) {
        total += arena.moverParte(suelo, this.suelo[this.indiceDe(celda)]!, pedido);
        continue;
      }
      const garantia = arena.garantizar(suelo, pedido, this.libro);
      if (garantia.length === 0) continue;
      let agua = 0, calor = 0;
      for (let j = 0; j < garantia.length; j += 2) {
        if (garantia[j] === H2O) agua += garantia[j + 1]!;
        else if (garantia[j] === 0) calor += garantia[j + 1]!;
      }
      if (this.motor) this.motor.exportar(p, celda >> 8, garantia, celda);
      else {
        const pos = (direccion < 2 ? this.y[i]! : this.x[i]!) & 15;
        const k = sitioEnVuelo(p, direccion, pos);
        this.transitoSuperficie[k]! += agua; this.transitoSuperficie[k + 1]! += calor;
      }
      total += agua;
    }
    return total;
  }

  /** Manantiales: del mar mana agua hacia cada manantial en proporción a lo que su nivel (sobre el de referencia) supera
   * el llenado del vaso (Darcy). Con el mar a su nivel y el vaso vacío es la recarga escalar de un manantial. */
  private manar(p: number, dt: number, dormida: boolean): void {
    const i0 = this.inicio[p]!, i1 = this.fin[p]!, mar = this.mar[p]!, H2O = this.S.H2O, A = this.arena, e = this.params.escalas;
    const referencia = this.reservaMar(p);
    if (referencia === 0) return;
    let nivel = -1;
    for (let i = i0; i < i1; i++) {
      if (!this.manantial[i] || this.agua[i]! < 0) continue;
      if (nivel < 0 || dormida) nivel = A.cuantos(mar, H2O) / referencia;
      const carga = nivel - A.cuantos(this.agua[i]!, H2O) / e.agua;
      if (!(carga > 0)) continue;
      const conductancia = this.params.gManantial;
      // La ventana larga aproxima cada intercambio como dos vasos finitos que se igualan.
      const inversa = 1 / referencia + 1 / e.agua;
      const demanda = dormida ? -Math.expm1(-conductancia * inversa * dt) * carga / inversa : conductancia * carga * dt;
      const k = entero(demanda, this.ctx.azar);
      if (k > 0) this.cuentas[MANANTIAL]! += A.moverParte(mar, this.agua[i]!, this.pide(H2O, k));
    }
  }

  private vecinaDe(p: number, dir: number): number { return this.motor ? this.motor.vecina(p, dir) : this.vecinas[4 * p + dir]!; }

  /** El viento lleva a cada página vecina una fracción del vapor (flujos brutos, a concentración por tesela). En el
   * laboratorio queda en vuelo hasta que la vecina la abona en `recibir`; con el motor va directo al aire de una vecina
   * propia y despierta, y a la de otro dueño en vuelo, por su buzón. */
  private enviar(p: number, dt: number, viento?: Forzamiento['viento']): void {
    const a = this.aire[p]!, H2O = this.S.H2O, nT = this.fin[p]! - this.inicio[p]!;
    const phi = -Math.expm1(-dt / this.params.tauViento) / 8;
    let v = this.arena.cuantos(a, H2O);
    for (let dir = 0; dir < 4; dir++) {
      const q = this.vecinaDe(p, dir);
      if (q < 0) continue;
      const mia = this.motor !== null && this.tiene(q) && this.activa[q] === 1;
      const nQ = this.motor && !mia ? nT : this.fin[q]! - this.inicio[q]!;
      const componente = viento ? viento[dir < 2 ? 0 : 1] * (dir % 2 === 0 ? -1 : 1) : 0;
      const k = binomial(v, phi * (1 + componente) * Math.min(nT, nQ) / nT, this.ctx.azar);
      if (k <= 0) continue;
      if (mia) { v -= this.arena.moverParte(a, this.aire[q]!, this.pide(H2O, k)); continue; }
      const g = this.arena.garantizar(a, this.pide(H2O, k), this.libro);
      let n = 0, calor = 0;
      for (let x = 0; x < g.length; x += 2) if (g[x] === H2O) n += g[x + 1]!; else if (g[x] === 0) calor += g[x + 1]!;
      if (this.motor) this.motor.exportar(p, q, g);
      else { this.transito[2 * (4 * p + dir)]! += n; this.transito[2 * (4 * p + dir) + 1]! += calor; }
      v -= n;
    }
  }

  private charcaConAgua(i: number): boolean { return this.agua[i]! >= 0 && this.arena.cuantos(this.agua[i]!, this.S.H2O) > 0; }

  /** Temperatura (K) de un lote propio; 0 si está vacío. */
  temperaturaLote(l: LoteRef): number {
    const { atomos, calor } = medirTermica(this.ctx, l);
    return atomos > 0 ? calor / (CAPACIDAD_ATOMO * atomos) : 0;
  }

  /** Lo que no es gas en el aire (salvo el vapor) se posa en el suelo de la primera tesela de la página. */
  private posar(p: number, T: number): void {
    const a = this.aire[p]!, suelo = this.suelo[this.inicio[p]!]!;
    const n = this.leerEspeciesCant(a);
    for (let i = 0; i < n; i++) {
      const id = this.ids[i]!;
      if (id !== this.S.H2O && !this.esGas(id, T)) this.arena.moverParte(a, suelo, this.pide(id, this.cantidades[i]!));
    }
  }

  /**
   * Los cadáveres vuelven al suelo: de cada lote Cadaver propio que yace en una tesela de la página, cada cuanto pasa al
   * Suelo de esa tesela con la probabilidad 1 − e^(−dt/τ) (τ = `incorporacionCadaver`), con su parte del calor; allí lo
   * mineraliza la catálisis del suelo, como a la hojarasca. Nada sale del mundo: es un traslado entre lotes. El lote que
   * se queda vacío se libera.
   */
  private descomponer(p: number, dt: number): void {
    const A = this.arena, pasa = -Math.expm1(-dt / (this.params.fisica.incorporacionCadaver * TICKS_PER_DAY));
    for (let i = this.inicio[p]!, i1 = this.fin[p]!; i < i1; i++) {
      let n = A.lotes(this.celda[i]!, Rol.Cadaver, this.cadaveres);
      if (n === 0) continue;
      if (n > this.cadaveres.length) n = A.lotes(this.celda[i]!, Rol.Cadaver, this.cadaveres = new Float64Array(2 * n));
      const suelo = this.suelo[i]!;
      for (let k = 0; k < n; k++) {
        const l = this.cadaveres[k]!;
        if (!A.propio(l)) continue;
        let queda = 0;
        const nEsp = this.leerEspeciesCant(l);
        for (let k = 0; k < nEsp; k++) {
          const id = this.ids[k]!, hay = this.cantidades[k]!, va = binomial(hay, pasa, this.ctx.azar);
          if (va > 0) A.moverParte(l, suelo, this.pide(id, va));
          queda += hay - va;
        }
        if (queda > 0) continue;
        const calor = A.calor(l);
        if (calor !== 0) A.moverCalor(l, suelo, calor);
        A.liberar(l);
      }
    }
  }

  /** Radiación: lleva el lote a T con calor declarado (fuente si le falta, sumidero si le sobra). */
  termostato(l: LoteRef, T: number, cuenta = -1): void {
    const { atomos, calor } = medirTermica(this.ctx, l);
    const d = Math.round(T * CAPACIDAD_ATOMO * atomos) - calor;
    if (d > 0) { this.arena.fuente(l, Float64Array.of(0, d), this.libro); this.cuentas[cuenta >= 0 ? cuenta : RAD_ENTRA]! += d; }
    else if (d < 0) { this.arena.sumidero(l, Float64Array.of(0, -d), this.libro); this.cuentas[RAD_SALE]! -= d; }
  }

  // ── Fuentes y sumideros de materia ──

  /** Asienta una fuente (`entra`) o un sumidero declarado de materia en el lote `l` y lo suma a su cuenta en J y en
   * átomos; `exterior` lo lleva además al neto con el exterior. Devuelve lo que de verdad entró o salió. */
  private declarar(l: LoteRef, pares: Float64Array, entra: boolean, cuentaJ: number, cuentaAt: number, exterior: boolean): Float64Array {
    let hecho = pares;
    if (entra) this.arena.fuente(l, pares, this.libro); else hecho = this.arena.sumidero(l, pares, this.libro);
    const signo = entra ? 1 : -1;
    let j = 0, at = 0;
    for (let k = 0; k < hecho.length; k += 2) {
      const id = hecho[k]!, n = hecho[k + 1]!;
      if (id === 0) { j += n; continue; }
      const s = this.quimica.sustancia(id);
      j += n * s.energia;
      for (let e = 0; e < NE; e++) {
        if (!s.atomos[e]) continue;
        at += n * s.atomos[e]!;
        if (exterior) this.cuentas[EXTERIOR_AT + e]! += signo * n * s.atomos[e]!;
      }
    }
    this.cuentas[cuentaJ]! += j; this.cuentas[cuentaAt]! += at;
    if (exterior) this.cuentas[EXTERIOR_J]! += signo * j;
    return hecho;
  }

  /** Pares de `cont` (los de cantidad positiva) con su calor a T. */
  private conCalor(cont: readonly (readonly [SustanciaId, number])[], T: number): Float64Array {
    const pares: number[] = [];
    let at = 0;
    for (const [id, c] of cont) {
      if (!(c > 0)) continue;
      pares.push(id, c);
      at += c * this.quimica.sustancia(id).atomos.reduce((s, v) => s + v, 0);
    }
    const calor = Math.round(T * CAPACIDAD_ATOMO * at);
    if (calor > 0) pares.push(0, calor);
    return Float64Array.from(pares);
  }

  private llenar(l: LoteRef, cont: readonly (readonly [SustanciaId, number])[], T: number): void {
    const pares = this.conCalor(cont, T);
    if (pares.length) this.declarar(l, pares, true, CHUNK_J, CHUNK_AT, false);
  }

  private unidadesDe(o: Organo, k: number): (readonly [SustanciaId, number])[] { return PARTES[o].map(([s, nu]) => [this.S[s], k * nu] as const); }

  /** Saca `k` unidades del órgano `o` de la tesela i (comer, recolectar, talar con cuerpos aún escalares) hacia el
   * sumidero declarado «uso heredado». Devuelve las sacadas. */
  extraer(i: number, o: Organo, k: number): number {
    k = Math.min(Math.floor(k), this.unidades(i, this.u)[o]);
    if (!(k > 0)) return 0;
    this.declarar(this.vida[i]!, this.conCalor(this.unidadesDe(o, k), this.temperaturaLote(this.vida[i]!)), false, USO_J, USO_AT, true);
    if (o === 'hoja') this.recalcularCobertura(this.paginaDe(i));
    return k;
  }

  /** Cambios de Vida fuera del barrido ecológico se hacen visibles antes del siguiente paso con luz. */
  recalcularCobertura(p: number): void {
    const inicio = this.inicio[p]!, fin = this.fin[p]!;
    let hojas = 0;
    for (let i = inicio; i < fin; i++) hojas += this.unidades(i, this.u).hoja;
    this.cobertura[p] = fin > inicio ? hojas / (fin - inicio) / this.params.escalas.vegetacion : 0;
    if (this.coberturaPrevia) this.coberturaPrevia[p] = this.cobertura[p]!;
  }

  private restarHojas(i: number, n: number): void {
    this.ajustarCobertura(i, -n);
  }

  hojasEn(i: number): number {
    return this.unidades(i, this.u).hoja;
  }

  /** Ajuste por el cambio de unidades foliares de una sola celda, con el mismo cociente que el barrido. */
  ajustarCobertura(i: number, diferencia: number): void {
    if (diferencia === 0) return;
    const p = this.paginaDe(i), celdas = this.fin[p]! - this.inicio[p]!, escala = this.params.escalas.vegetacion;
    const hojas = Math.round(this.cobertura[p]! * escala * celdas) + diferencia;
    this.cobertura[p] = hojas / celdas / escala;
    if (this.coberturaPrevia) this.coberturaPrevia[p] = this.cobertura[p]!;
  }

  /** Saca `cuantos` de agua de la charca (o del suelo si no hay) de la tesela i hacia el sumidero «uso heredado» (beber). */
  beber(i: number, cuantos: number): number {
    const l = this.agua[i]! >= 0 ? this.agua[i]! : this.suelo[i]!;
    const k = Math.min(Math.floor(cuantos), this.arena.cuantos(l, this.S.H2O));
    if (!(k > 0)) return 0;
    this.declarar(l, this.conCalor([[this.S.H2O, k]], this.temperaturaLote(l)), false, USO_J, USO_AT, true);
    return k;
  }

  /** Pone `k` unidades del órgano `o` en la tesela i (sembrar con una ley aún escalar): fuente «aporte heredado», a la
   * temperatura del suelo. Devuelve las puestas. */
  aportar(i: number, o: Organo, k: number): number {
    k = Math.floor(k);
    if (!(k > 0)) return 0;
    this.declarar(this.vida[i]!, this.conCalor(this.unidadesDe(o, k), this.temperaturaLote(this.suelo[i]!)), true, APORTE_J, APORTE_AT, true);
    if (o === 'hoja') this.recalcularCobertura(this.paginaDe(i));
    return k;
  }

  /** Pone `cuantos` de agua en la charca (o en el suelo si no hay) de la tesela i: fuente «aporte heredado» (regar). */
  regar(i: number, cuantos: number): number {
    const k = Math.floor(cuantos), l = this.agua[i]! >= 0 ? this.agua[i]! : this.suelo[i]!;
    if (!(k > 0)) return 0;
    this.declarar(l, this.conCalor([[this.S.H2O, k]], this.temperaturaLote(this.suelo[i]!)), true, APORTE_J, APORTE_AT, true);
    return k;
  }

  /** Materializa hasta `cuantos` de la roca latente de la tesela i en el lote `destino` (fuente declarada «roca»), a la
   * temperatura del suelo. Devuelve los materializados. */
  sacarRoca(i: number, cuantos: number, destino: LoteRef): number {
    const k = Math.min(Math.floor(cuantos), this.latente[i]!);
    if (!(k > 0)) return 0;
    this.declarar(destino, this.conCalor([[this.S.SiO2, k]], this.temperaturaLote(this.suelo[i]!)), true, ROCA_J, ROCA_AT, true);
    this.latente[i]! -= k;
    return k;
  }

  /** Roca latente que una ley aún escalar saca (k > 0) o devuelve (k < 0). No pasa por la arena: entraría por la fuente
   * «roca» y saldría en el mismo acto por «uso heredado» (o al revés), así que solo se anota en las dos cuentas. Devuelve
   * los cuantos que cambió. */
  moverLatente(i: number, k: number): number {
    const hecho = k > 0 ? Math.min(Math.floor(k), this.latente[i]!) : Math.ceil(k);
    if (hecho === 0) return 0;
    this.latente[i]! -= hecho;
    const s = this.quimica.sustancia(this.S.SiO2), at = hecho * s.atomos.reduce((x, v) => x + v, 0), j = hecho * s.energia;
    this.cuentas[ROCA_AT]! += at; this.cuentas[ROCA_J]! += j;
    if (hecho > 0) { this.cuentas[USO_AT]! += at; this.cuentas[USO_J]! += j; }
    else { this.cuentas[APORTE_AT]! -= at; this.cuentas[APORTE_J]! -= j; }
    return hecho;
  }

  /** Pisoteo: `k` unidades de hoja de la tesela i caen al suelo (nada sale del mundo). Devuelve las caídas. */
  pisar(i: number, k: number): number {
    k = Math.min(Math.floor(k), this.unidades(i, this.u).hoja);
    if (!(k > 0)) return 0;
    this.moverUnidades(this.vida[i]!, this.suelo[i]!, 'hoja', k);
    this.cuentas[CAIDA]! += k * NU_ORGANO.hoja;
    this.restarHojas(i, k);
    return k;
  }

  /** Abono de una ley aún escalar: sube la fertilidad de la tesela i en `fertilidad` con el N mineral y el P que tiene
   * un suelo de esa fertilidad (fuente «aporte heredado»). */
  abonar(i: number, fertilidad: number): void {
    const cajas = this.params.suelo, l = this.suelo[i]!;
    const pares = this.conCalor([[this.S.NH3, Math.round(NH3_FERTIL * fertilidad * cajas)], [this.S.H3PO4, Math.round(H3PO4_FERTIL * fertilidad * cajas)]], this.temperaturaLote(l));
    if (pares.length) this.declarar(l, pares, true, APORTE_J, APORTE_AT, true);
  }

  // ── Fuego ──

  /** O₂ que hace falta para oxidar del todo lo que hay en `l` (C → CO₂, H → H₂O, P → P₂O₅), en cuantos. */
  oxigenoQuePide(l: LoteRef): number {
    const C = E('C'), H = E('H'), O = E('O'), P = E('P');
    let o2 = 0;
    for (const id of this.especies(l)) {
      if (id === this.S.O2) continue;
      const at = this.quimica.sustancia(id).atomos;
      o2 += this.arena.cuantos(l, id) * Math.max(0, at[C]! + at[H]! / 4 - at[O]! / 2 + 1.25 * at[P]!);
    }
    return o2;
  }

  /**
   * Un tick de un fuego (su paso es de un tick, no el de la página). Aspira aire de `aire` (O₂ con el N₂ que lo acompaña,
   * a su temperatura) hasta tener O2_FUEGO veces lo que pide lo que le queda por oxidar, H₂ incluido, pero nunca más del
   * que su calor puede calentar sin acercarse a la temperatura de brasa (el tiro): un fuego recién prendido toma poco
   * aire y, según arde y se calienta, más, hasta que no le queda nada por oxidar. Luego arde (`pasoLote` sin catálisis) y
   * suelta al aire los humos (CO₂, H₂O y N₂) con su calor, que es lo que lo enfría. Devuelve si sigue ardiendo: le queda
   * algo por oxidar y no ha bajado de la temperatura de brasa.
   */
  arder(fuego: LoteRef, aire: LoteRef, dt = 1): boolean {
    const A = this.arena, S = this.S, fi = this.params.fisica, pide = this.oxigenoQuePide(fuego);
    if (!(pide > 0)) return false;
    const falta = Math.ceil(O2_FUEGO * pide) - A.cuantos(fuego, S.O2), o2Aire = A.cuantos(aire, S.O2);
    if (falta > 0 && o2Aire > 0) {
      const atomos = medir(this.ctx, fuego).atomos, T = A.calor(fuego) / (CAPACIDAD_ATOMO * atomos), tAire = this.temperaturaLote(aire);
      const n2PorO2 = A.cuantos(aire, S.N2) / o2Aire, mezcla = T - fi.tiroFuego * (T - fi.tBrasa);
      const atomosPorO2 = this.atomosDe(S.O2) + n2PorO2 * this.atomosDe(S.N2);
      // Balance de calor: tras aspirar x cuantos de O₂ con su N₂ a tAire, el lote queda a `mezcla` o por encima.
      const cabe = mezcla > tAire && T > mezcla ? Math.floor(atomos * (T - mezcla) / (mezcla - tAire) / atomosPorO2) : 0;
      const o2 = Math.min(falta, o2Aire, cabe);
      if (o2 > 0) {
        A.moverParte(aire, fuego, this.pide(S.O2, o2));
        const n2 = Math.round(o2 * n2PorO2);
        if (n2 > 0) A.moverParte(aire, fuego, this.pide(S.N2, n2));
      }
    }
    pasoLote(this.ctx, fuego, dt, SIN);
    for (const id of this.humos) {
      const n = A.cuantos(fuego, id);
      if (n > 0) A.moverParte(fuego, aire, this.pide(id, n));
    }
    if (dt !== 1) {
      // Sin atención, el calor de la brasa se disipa en el aire en la escala de un fuego de la caja.
      const exceso = Math.max(0, A.calor(fuego) - Math.round(this.temperaturaLote(aire) * CAPACIDAD_ATOMO * medir(this.ctx, fuego).atomos));
      A.moverCalor(fuego, aire, Math.round(exceso * -Math.expm1(-dt / TICKS_FUEGO)));
    }
    return this.oxigenoQuePide(fuego) > 0 && this.temperaturaLote(fuego) >= fi.tBrasa;
  }

  private atomosDe(id: SustanciaId): number { return this.quimica.sustancia(id).atomos.reduce((x, v) => x + v, 0); }

  /**
   * Quema la fracción `fraccion` de cada órgano de la tesela i con el protocolo de la caja validada (laboratorio): lo
   * quemado va a un lote de fuego con dos veces el O₂ estequiométrico del aire (y su N₂), arde TICKS_FUEGO ticks cerrado
   * desde 1.100 K (la ignición es calor declarado) y luego los gases vuelven al aire y lo demás, con el calor, al suelo.
   * Devuelve las unidades quemadas. Los fuegos del mundo (`encender`) arden abiertos, con `arder`.
   */
  quemar(i: number, fraccion: number, p = this.paginaDe(i)): number {
    const u = { ...this.unidades(i, this.u) }, vida = this.vida[i]!, suelo = this.suelo[i]!, aire = this.aire[p]!;
    const fuego = this.arena.nuevo(Rol.Objeto, -1, 0);
    let quemadas = 0;
    for (const o of ORGANOS) {
      const k = Math.round(u[o] * fraccion);
      if (k > 0) { this.moverUnidades(vida, fuego, o, k); quemadas += k; }
    }
    const pedido = Math.ceil(O2_FUEGO * this.oxigenoQuePide(fuego));
    this.arena.mover({ de: aire, a: fuego, esp: this.S.O2, cuantos: pedido });
    this.arena.mover({ de: aire, a: fuego, esp: this.S.N2, cuantos: Math.round(pedido * 78 / 21) });
    this.termostato(fuego, T_IGNICION, IGNICION);
    // Cada paso de esta caja es un tick completo y puede reutilizar las ranuras que dejó el anterior.
    for (let t = 0; t < TICKS_FUEGO; t++) {
      pasoLote(this.ctx, fuego, 1, SIN);
      this.arenaLab.barrera();
    }
    const T = this.temperatura(p, 1);
    this.termostato(fuego, T);
    for (const id of [...this.especies(fuego)]) {
      this.arena.mover({ de: fuego, a: this.esGas(id, T) ? aire : suelo, esp: id, cuantos: this.arena.cuantos(fuego, id) });
    }
    this.arena.moverCalor(fuego, suelo, this.arena.calor(fuego));
    this.arena.liberar(fuego);
    this.arenaLab.barrera();
    return quemadas;
  }

  /** Página de la tesela `i` (la celda guarda la página y la casilla). */
  paginaDe(i: number): number { return this.celda[i]! >> 8; }

  // ── Libro ──

  /** Suma en bigint los libros de todos los hilos (fuentes − sumideros − en vuelo) y la contabilidad, y los deja a cero
   * (laboratorio; con el motor el libro lo pliega el coordinador y las cuentas se vuelcan con `volcarCuentas`). */
  plegar(totales: { esperado: bigint[]; cuentas: bigint[] }): void {
    const { libros, d } = this.laboratorio;
    for (let h = 0; h < d.hilos; h++) {
      const b = h * (LIBRO + CUENTAS);
      for (let k = 0; k <= NE; k++) {
        totales.esperado[k]! += BigInt(libros[b + k]!) - BigInt(libros[b + NE + 1 + k]!) - BigInt(libros[b + 2 * (NE + 1) + k]!);
        libros[b + k] = 0; libros[b + NE + 1 + k] = 0; libros[b + 2 * (NE + 1) + k] = 0;
      }
      for (let k = 0; k < CUENTAS; k++) { totales.cuentas[k]! += BigInt(libros[b + LIBRO + k]!); libros[b + LIBRO + k] = 0; }
    }
  }

  /** Suma las cuentas de este mundo a `acumulado` (bigint, CUENTAS posiciones) y las deja a cero. */
  volcarCuentas(acumulado: bigint[]): void {
    for (let k = 0; k < CUENTAS; k++) {
      const v = this.cuentas[k]!;
      if (v !== 0) { acumulado[k]! += BigInt(Math.round(v)); this.cuentas[k] = 0; }
    }
  }

  /** Σ de todos los lotes vivos: átomos por elemento y energía (química + calor), en bigint (laboratorio). */
  saldo(): bigint[] { return this.arenaLab.saldo(); }

  /** Cuantos por sustancia en todo el mundo, para los ciclos (laboratorio). */
  inventario(): Map<SustanciaId, number> {
    const t = new Map<SustanciaId, number>();
    for (const x of this.arenaLab.muestras()) for (let k = 0; k < x.pares.length; k += 2) {
      const id = x.pares[k]!;
      if (id) t.set(id, (t.get(id) ?? 0) + x.pares[k + 1]!);
    }
    return t;
  }

  /** Bytes de la memoria material (lotes, desborde y páginas; laboratorio). */
  bytes(): number { const { memorias } = this.laboratorio; return memorias.lotes.bytes + memorias.desborde.bytes + memorias.paginas.bytes; }
}

/** Índices de la contabilidad por hilo: calor, agua y átomos que cruzan el borde. */
export const CUENTA = {
  SOL, RAD_ENTRA, RAD_SALE, IGNICION, CAIDA, CIELO_ENTRA, CIELO_SALE, DESAGUE, EXTERIOR_J, LLUVIA, EVAPORA_MAR, MANANTIAL,
  CHUNK_J, CHUNK_AT, USO_J, USO_AT, APORTE_J, APORTE_AT, ROCA_J, ROCA_AT, EXTERIOR_AT, TRANSPIRACION, ESCORRENTIA,
} as const;
/** Número de cuentas, incluidos los átomos por elemento desde `EXTERIOR_AT`. */
export const N_CUENTAS = CUENTAS;
/** Acumulador en bigint del balance esperado (átomos y energía) y de las cuentas. */
export const totalesVacios = () => ({ esperado: Array<bigint>(NE + 1).fill(0n), cuentas: Array<bigint>(CUENTAS).fill(0n) });
