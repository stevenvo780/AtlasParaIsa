/**
 * Vocabulario compartido de la interfaz: escape HTML, iconos, rótulos y cifras.
 * Lo ausente se dice con su causa; un positivo que la precisión redondearía a cero no se muestra como 0.
 */
import type { CausaAusencia, Order, PersonView } from '../shared/types.js';
import { icons } from './icons.js';

/** Escapa texto que va a parar a HTML. */
export const esc = (value: string | number): string => String(value).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
/** Trazo SVG de 24×24 con los atributos de línea del catálogo. */
export const svg = (path: string): string => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${path}</svg>`;
/** Iconos de la interfaz, ya envueltos en SVG. */
export const icon = { ...icons,
  people: svg('<circle cx="9" cy="7" r="3"/><path d="M3 21v-5a6 6 0 0 1 12 0v5M17 4a3 3 0 0 1 0 6m2 3a5 5 0 0 1 2 4v4"/>'),
  hand: svg('<path d="M8 12V6a2 2 0 0 1 4 0v5-7a2 2 0 0 1 4 0v8-5a2 2 0 0 1 4 0v9c0 4-3 6-7 6-3 0-5-3-7-6l-2-3c-1-2 1-3 2-2l2 1Z"/>'),
  layers: svg('<path d="m12 3 10 5-10 5L2 8l10-5ZM2 12l10 5 10-5M2 16l10 5 10-5"/>'),
  eye: svg('<path d="M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12Z"/><circle cx="12" cy="12" r="3"/>'),
  hammer: svg('<path d="m4 20 9-9M9 5l5-3 7 7-3 3-7-7Z"/>'),
  bag: svg('<path d="M5 9h14l2 12H3L5 9Zm3 0V6a4 4 0 0 1 8 0v3"/>'),
  tent: svg('<path d="m12 3 10 18H2L12 3Zm0 9-5 9m5-9 5 9"/>'),
  stats: svg('<path d="M3 3v18h18M7 15v-4m5 4V6m5 9V9"/>'),
  cooperate: svg('<path d="m3 11 4-5 5 2 5-2 4 5-6 8h-6l-6-8ZM7 12l4 4m6-4-4 4m-6-5 5-3 3 3-3 3-2-1"/>'),
  water: svg('<path d="M12 2C9 7 5 10 5 15a7 7 0 0 0 14 0c0-5-4-8-7-13Z"/><path d="M8 15a4 4 0 0 0 4 4"/>'),
  hunt: svg('<path d="M5 3c13 0 13 18 0 18L15 12 5 3Zm0 9h17m-3-3 3 3-3 3"/>'),
  /** Mapa de calor (rejilla con intensidades), distinto de las capas de Explorar. */
  heat: svg('<rect x="3" y="3" width="18" height="18" rx="2"/><path d="M3 9h18M3 15h18M9 3v18M15 3v18"/><path d="M4 4h4v4H4zM10 10h4v4h-4zM16 16h4v4h-4z" fill="currentColor" stroke="none" opacity=".45"/>'),
  /** Modo ligero (pluma), distinto del icono de capas de Explorar. */
  light: svg('<path d="M20 4C11 4 6 9 5 19"/><path d="M20 4c0 8-5 13-12 13"/><path d="M9 15l5-5"/>'),
  logout: svg('<path d="M14 4h5v16h-5"/><path d="M10 8l-4 4 4 4M6 12h10"/>'),
  /** Modo Consola: esquinas hacia fuera (maximizar) y hacia dentro (restaurar), y el «?» de los atajos. */
  maximize: svg('<path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5"/>'),
  minimize: svg('<path d="M9 4v5H4M15 4v5h5M9 20v-5H4M15 20v-5h5"/>'),
  help: svg('<circle cx="12" cy="12" r="9"/><path d="M9.5 9.5a2.5 2.5 0 1 1 3.6 2.2c-.7.4-1.1.9-1.1 1.8M12 17h.01"/>'),
  map: svg('<path d="m3 6 6-2 6 2 6-2v14l-6 2-6-2-6 2V6Zm6-2v14m6-12v14"/>'),
};
/** Acción en curso de una persona → rótulo. */
export const actions: Record<PersonView['action'], string> = { explore: 'Explorando', eat: 'Buscando alimento', forage: 'Cosechando alimento', drink: 'Buscando agua', hunt: 'Cazando', rest: 'Descansando', approach: 'Acercándose', accompany: 'Acompañando', retreat: 'Buscando espacio', share: 'Compartiendo', gather: 'Recolectando', farm: 'Cultivando', build: 'Construyendo', cooperate: 'Cooperando', invent: 'Investigando un proyecto', repair: 'Reparando', research: 'Probando materiales', craft: 'Fabricando un producto' };
/** Fase del día → rótulo. */
export const phases = { dawn: 'Amanecer', day: 'Día', dusk: 'Atardecer', night: 'Noche' };
/** Terreno de una casilla → rótulo. */
export const terrains = { water: 'Agua', meadow: 'Pradera', soil: 'Tierra', shelter: 'Refugio' };
/** Bioma → rótulo. */
export const biomes: Record<string, string> = { grassland: 'Praderas', forest: 'Bosque', desert: 'Desierto', mountain: 'Montañas', wetland: 'Humedal', ocean: 'Océano' };
/** Causa de muerte → frase que se muestra. */
export const deathCauses: Record<string,string> = {starvation:'Falta prolongada de alimento.',dehydration:'Falta prolongada de agua.',exposure:'Desgaste corporal por exposición.',senescence:'Llegó al término de su ciclo de vida simulado.'};
const orderEntries: { order: Order; title: string; icon: string }[] = [
  { order: 'explore', title: 'Explorar', icon: icon.focus }, { order: 'gather', title: 'Recolectar', icon: icon.bag },
  { order: 'forage', title: 'Cosechar alimento', icon: icon.leaf },
  { order: 'farm', title: 'Cultivar', icon: icon.leaf }, { order: 'build', title: 'Construir', icon: icon.hammer },
  { order: 'rest', title: 'Descansar', icon: icon.tent }, { order: 'auto', title: 'Autonomía', icon: icon.star },
  { order: 'cooperate', title: 'Cooperar', icon: icon.cooperate },
  { order: 'drink', title: 'Beber', icon: icon.water }, { order: 'hunt', title: 'Cazar', icon: icon.hunt },
  { order: 'invent', title: 'Inventar', icon: icon.star }, { order: 'repair', title: 'Reparar', icon: icon.hammer },
  { order: 'research', title: 'Investigar', icon: icon.layers }, { order: 'craft', title: 'Fabricar', icon: icon.hammer },
];
/** Órdenes que se pueden dar, con icono y grupo (sustento, obra o trabajo). */
export const orders = orderEntries.map(entry => ({ ...entry, group: ['forage', 'drink', 'rest', 'hunt'].includes(entry.order) ? 'sustenance' : ['build', 'invent', 'repair'].includes(entry.order) ? 'building' : 'work' }));
/** Cifra en es-CO; ausente o no finita → «—». */
export const number = (value: number | undefined, digits = 0): string => value !== undefined && Number.isFinite(value) ? value.toLocaleString('es-CO', { maximumFractionDigits: digits }) : '—';
/** Una cifra con su resolución: un valor positivo que la precisión pedida redondearía a 0 se dice «<0,1», nunca «0». El cero exacto sigue siendo 0. */
export const cifraConResolucion = (value: number | undefined, digits = 1, unidad = ''): string => {
  if (value === undefined || !Number.isFinite(value)) return '—';
  const minimo = 10 ** -digits;
  const sufijo = unidad ? ` ${unidad}` : '';
  return value > 0 && value < minimo / 2 ? `<${number(minimo, digits)}${sufijo}` : `${number(value, digits)}${sufijo}`;
};
/** Porcentaje entero; ausente o no finito → «—». */
export const percentage = (value: number | undefined): string => value !== undefined && Number.isFinite(value) ? `${number(value * 100)}%` : '—';
/** Porcentaje con la resolución de `cifraConResolucion`: un positivo diminuto no sale como 0. */
export const porcentajeConResolucion = (value: number | undefined): string =>
  value !== undefined && Number.isFinite(value) ? `${cifraConResolucion(value * 100, 0)}%` : '—';

/** Atributo de cero legítimo: el valor recibido es 0, no un dato que faltó. */
export const CERO_LEGITIMO = ' data-cero-legitimo="true"';
/** Atributo de «no aplica»: ni un cero ni un dato ausente. */
export const NO_APLICA = ' data-no-aplica="true"';

/** Marca únicamente la cifra de un porcentaje cuyo valor recibido es cero. */
export function porcentajeMarcado(value: number): string {
  const texto = esc(porcentajeConResolucion(value));
  return value === 0 ? `<span${CERO_LEGITIMO}>${texto}</span>` : texto;
}

/** Vocabulario único de ausencia: la causa se dice, nunca se disfraza de cero ni de un guión ambiguo. */
export const TEXTO_CAUSA_AUSENCIA: Record<CausaAusencia, string> = {
  'ley-apagada': 'la ley que lo produce está apagada en este mundo',
  'nivel-resumido': 'este nivel de grabación no lo conserva',
  'fuera-de-camara': 'está fuera de la cámara recibida',
  'no-pedido': 'todavía no se pidió su detalle',
  'no-grabado': 'este fotograma no lo grabó',
};
/** Frase de un dato que no llegó, con su causa. Nunca un cero ni un guión ambiguo. */
export function datoAusente(causa: CausaAusencia, que = 'Este dato'): string {
  return `<em class="sin-dato" data-dato-ausente="${causa}">«${esc(que)}» no disponible: ${TEXTO_CAUSA_AUSENCIA[causa]}.</em>`;
}

/** Color de cada uno de los 8 elementos (mismo orden que `ELEMENTOS`) en barras de átomos y del panel «Materia». Es solo paleta. */
export const COLOR_ELEMENTO: readonly string[] = ['#5fb2d6', '#4a4743', '#6a7fb5', '#c8574a', '#d9a441', '#8d9bab', '#e1dccb', '#b5532e'];
/** Nombre en claro de cada elemento, en el orden de `ELEMENTOS`. */
export const NOMBRE_ELEMENTO: readonly string[] = ['Hidrógeno', 'Carbono', 'Nitrógeno', 'Oxígeno', 'Fósforo', 'Silicio', 'Calcio', 'Hierro'];
