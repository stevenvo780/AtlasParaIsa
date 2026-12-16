/**
 * Tarjetas de tecnología: agua transportada, procedimientos y la nota de diversidad de oficios.
 * La geometría y la fuga las calcula el servidor; aquí solo se muestran si llegaron bien formadas.
 */
import type { TechnologyView, TechnologyRecipe, TechnologyRecipeSummary } from '../shared/technology.js';
import type { RuntimeStats, WorldStats } from '../shared/types.js';
import { nombreProcedimiento } from './textos.js';
import { nombreConocido } from './vistos.js';

const esc = (value: string | number): string => String(value).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]!));
const n = (value: number, digits = 1): string => value.toLocaleString('es-CO', {maximumFractionDigits:digits});
const operations: Record<string,string> = {combine:'Unir',separate:'Separar',form:'Dar forma',abrade:'Desgastar',heat:'Calentar',cool:'Enfriar',compress:'Comprimir',weave:'Entrelazar'};
const capacities: Record<string,string> = {cutting:'Cortar',storage:'Contener',insulation:'Aislar',cultivation:'Cultivar',binding:'Unir',abrasion:'Pulir'};
const sourceName: Record<string,string> = {wood:'madera',stone:'piedra',water:'agua',raw:'materia prima',product:'producto anterior',residue:'residuo'};
const shapes: Record<string,string> = {edge:'filo',hollow:'hueco',sheet:'lámina',rod:'vara',granular:'granos'};

/** Proyección de agua con autoridad del servidor. Las vistas viejas la omiten; la ausencia no es cero.
 * Geometría y fuga las calcula el servidor, nunca este render. */
interface ProjectedWater {
  version: 1; quanta: number; capacityQuanta: number; quantaPerUnit: 50000;
  leakageNumerator: number; leakageDenominator: 1000000;
}
function projectedWater(value: unknown): ProjectedWater | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return;
  const water = value as Partial<ProjectedWater>;
  // Solo la versión 1 trae estas constantes de formato. Un null explícito, unidades distintas,
  // una versión desconocida o cantidades ausentes no se vuelven ceros verosímiles.
  const quantaPerUnit = water.quantaPerUnit === undefined ? 50000 : water.quantaPerUnit;
  const leakageDenominator = water.leakageDenominator === undefined ? 1000000 : water.leakageDenominator;
  if (water.version === 1 && quantaPerUnit === 50000 && leakageDenominator === 1000000
    && Number.isSafeInteger(water.quanta) && water.quanta! >= 0
    && Number.isSafeInteger(water.capacityQuanta) && water.capacityQuanta! >= water.quanta!
    && Number.isSafeInteger(water.leakageNumerator) && water.leakageNumerator! >= 0
    && water.leakageNumerator! <= leakageDenominator)
    return { version: 1, quanta: water.quanta!, capacityQuanta: water.capacityQuanta!, quantaPerUnit,
      leakageNumerator: water.leakageNumerator!, leakageDenominator };
  return;
}
/** Ficha de agua transportada. Sin proyección, o con una forma que no es la versión 1, dice que el dato no llegó. */
export function carriedWaterCard(item: TechnologyView['items'][number]): string {
  const payload: unknown = (item as { water?: unknown }).water;
  if (payload === undefined) return '<p class="drawer-note" data-water-state="unavailable">Contenido de agua no recibido en esta vista.</p>';
  const water = projectedWater(payload);
  if (!water) return '<p class="drawer-note" data-water-state="unavailable">Datos de agua no disponibles en esta vista.</p>';
  if (!water.capacityQuanta) return '<p class="drawer-note" data-water-state="incapable">Este objeto no retiene agua transportada.</p>';
  const state = water.quanta === 0 ? 'empty' : water.quanta === water.capacityQuanta ? 'full' : 'partial';
  const label = state === 'empty' ? 'Vacío' : state === 'full' ? 'Lleno' : 'Con agua';
  const amount = n(water.quanta / water.quantaPerUnit, 5), capacity = n(water.capacityQuanta / water.quantaPerUnit, 5);
  const rate = n(100 * water.leakageNumerator / water.leakageDenominator, 4);
  return `<section class="food-reserve carried-water" data-water-item="${esc(item.id)}" data-water-state="${state}" aria-label="Agua transportada · ${label}">
    <p><strong>Agua transportada · ${label}</strong></p>
    <div><span>Contenido</span><strong>${amount} u. de agua</strong></div>
    <div><span>Capacidad actual</span><strong>${capacity} u. de agua</strong></div>
    <meter min="0" max="${water.capacityQuanta}" value="${water.quanta}" aria-label="Agua transportada: ${amount} de ${capacity} unidades">${amount} / ${capacity}</meter>
    <p${water.leakageNumerator === 0 ? ' data-cero-legitimo="true"' : ''}>Fuga prevista: ${rate} % por paso.</p>
  </section>`;
}
/** El servidor nombra un procedimiento sin nombre por sus operaciones; solo ese patrón se traduce. */
export function recipeLabel(recipe: TechnologyRecipeSummary): string {
  const serial=recipe.id.replace('recipe-',''), suffix=` ${serial}`;
  if(!recipe.name.endsWith(suffix)) return recipe.name;
  const program=recipe.name.slice(0,-suffix.length);
  return /^[a-z]+(·[a-z]+)*·?$/.test(program)
    ? `${program.split('·').map(op=>operations[op] ?? op).join(' · ')} ${serial}` : recipe.name;
}

/** «Inventada por Duna el día 2»: autor y momento de la definición pedida. No se inventan si faltan. */
export function origenReceta(detail: Partial<Pick<TechnologyRecipe, 'inventorId' | 'tick'>>): string {
  // Una definición sin autor o sin paso (proyecciones antiguas) no se completa con suposiciones.
  if (typeof detail.inventorId !== 'string') return '';
  const autor = nombreConocido(detail.inventorId);
  const dia = typeof detail.tick === 'number' && Number.isFinite(detail.tick) ? ` el día ${n(Math.floor(detail.tick / 2400) + 1, 0)}` : '';
  return `Inventada ${autor ? `por ${autor}` : 'por un habitante que este navegador no ha visto'}${dia}.`;
}

/** Si se pueden pedir los pasos ahora: `disponible` (hay botón), `pendiente` (ya se pidieron), `historia` (el fotograma no los trae) o `no-disponible` (el servidor respondió que no existen). */
export type ConsultaPasos = 'disponible' | 'pendiente' | 'historia' | 'no-disponible';
const SIN_PASOS: Record<Exclude<ConsultaPasos, 'disponible'>, string> = {
  historia: 'Este fotograma histórico no trae los pasos del procedimiento.',
  pendiente: 'Pidiendo los pasos al servidor…',
  'no-disponible': 'Pasos no disponibles: el servidor no los tiene ahora.',
};
/** Tarjeta de un procedimiento. Sin el detalle pedido no dibuja un programa vacío: ofrece pedirlo, o dice por qué no puede.
 * Del detalle solo pinta lo que no cambia de paso en paso: pasos, entradas y linaje. `manufactured`, `uses` y `utility`
 * se mueven cada paso y quedan congelados en el instante de la consulta, así que una ficha pedida hace una hora los
 * presentaría como el paso actual bajo un encabezado que dice «paso N». No se dibujan. */
export function recipeCard(recipe: TechnologyRecipe | TechnologyRecipeSummary, technology?: TechnologyView, consulta: ConsultaPasos = 'disponible'): string {
  const strongest = Object.entries(recipe.capacities).sort((a,b)=>b[1]-a[1]).slice(0,3);
  const detail = 'program' in recipe ? recipe : null;
  const inputs = detail?.program.inputs.map(input=>`${esc(n(input.mass/1000,2))} u. de ${esc(sourceName[input.material ?? input.source] ?? input.source)}`).join(' + ');
  const steps = detail?.program.steps.map(step=>`<li><span>${esc(operations[step.op] ?? step.op)}${step.shape ? ` · ${esc(shapes[step.shape] ?? step.shape)}` : ''}</span><small>Intensidad ${esc(n(step.intensity,0))}/4${step.requiredCatalyst ? ` · requiere ${esc(capacities[step.requiredCatalyst] ?? step.requiredCatalyst)}` : step.catalyst ? ` · ayuda: ${esc(capacities[step.catalyst] ?? step.catalyst)}` : ''}</small></li>`).join('');
  return `<details class="person-detail technology-recipe" data-detail="recipe-${esc(recipe.id)}"><summary>${esc(recipeLabel(recipe))} <span>G${recipe.generation}</span></summary>
    ${detail ? `<p class="technology-materials">${inputs}</p><ol class="process-steps">${steps}</ol>` : consulta === 'disponible'
      ? `<p class="stats-note">Los pasos de este procedimiento no viajan en cada actualización. <button class="entity-link" data-recipe="${esc(recipe.id)}">Pedir los pasos</button></p>`
      : `<p class="stats-note" data-pasos-estado="${consulta}">Los pasos de este procedimiento no viajan en cada actualización. ${esc(SIN_PASOS[consulta])}</p>`}
    <div class="technology-capacities">${strongest.map(([capacity,value])=>`<span>${esc(capacities[capacity] ?? capacity)}<meter aria-label="${esc(capacities[capacity] ?? capacity)}" min="0" max="1" value="${Math.max(0,Math.min(1,value))}"></meter></span>`).join('')}</div>
    ${detail ? `<small data-recipe-origin>${esc(origenReceta(detail))} ${detail.parents.length ? `Procede de ${detail.parents.map(id => esc(nombreProcedimiento(id, { technology }))).join(', ')}.` : 'Primer procedimiento de esta línea.'}</small>` : ''}</details>`;
}

/** Etiqueta de un nodo en dos líneas de hasta `max` caracteres, cortando solo entre operaciones
 * («·») y nunca a media palabra. Si no cabe, la segunda línea termina en «… N» con el número del
 * procedimiento, que lo identifica (el nombre entero va en el `title` del nodo). */
export function etiquetaEnDosLineas(texto: string, max = 24): string[] {
  // Se corta entre operaciones («·»); un nombre sin operaciones se corta entre palabras.
  const sep = texto.includes(' · ') ? ' · ' : ' ', partes = texto.split(sep);
  const llenar = (items: string[], reserva = 0): [string, string[]] => {
    let linea = '', i = 0;
    for (; i < items.length; i++) { const junto = linea ? `${linea}${sep}${items[i]}` : items[i]!; if (junto.length + reserva > max && linea) break; linea = junto; }
    return [linea, items.slice(i)];
  };
  const [primera, resto] = llenar(partes);
  if (!resto.length) return [primera];
  const [segunda, sobra] = llenar(resto);
  if (!sobra.length) return [primera, segunda];
  const serial = /\s(\d+)$/.exec(texto)?.[1], cola = serial ? `… ${serial}` : '…';
  let linea = '';
  for (const item of resto) { const junto = linea ? `${linea}${sep}${item}` : item; if (`${junto} ${cola}`.length > max) break; linea = junto; }
  return [primera, linea ? `${linea} ${cola}` : cola];
}

/** Nota de «Diversidad de oficios»: qué mide (entropía de los oficios dominantes sobre los 18 posibles,
 * diversidad.ts) y, solo si el mundo mostrado aplica `conducta.habituacion` > 0, qué hace esa ley: resta
 * valor a repetir lo ya practicado, más con más curiosidad (world/index.ts). Sin el dato no se afirma. */
export function notaDiversidadOficios(stats: WorldStats | undefined, conducta: RuntimeStats['conducta']): string {
  const habituacion = conducta && Number.isFinite(conducta.habituacion) && conducta.habituacion > 0
    ? ' · Con habituación: lo que alguien ya practicó mucho le atrae menos, y más cuanto más curioso es' : '';
  const paso = stats?.statsTick !== undefined ? ` · medido en el paso ${n(stats.statsTick, 0)}` : '';
  return `Reparto de los oficios dominantes (100 % = por igual entre los 18 posibles)${habituacion}${paso}`;
}
