/**
 * Telemetría de solo lectura sobre la proyección recibida: indicadores, fichas y el grafo de comunidades.
 * No toca el DOM, ni temporizadores, ni estado de simulación; lo ausente no se disfraza de cero.
 */
import type { Nivel } from '../shared/cinta.js';
import type { AnimalView, CommunityView, PersonView, StructureView, WorldStats, WorldView } from '../shared/types.js';
import type { TecnicaVisible } from '../shared/tecnica-visible.js';
import { CERO_LEGITIMO, datoAusente, esc, NO_APLICA, number, percentage, porcentajeConResolucion, porcentajeMarcado } from './ui-catalog.js';
import type { CausaAusencia } from '../shared/types.js';
import { censoDe } from './censo-view.js';
import type { WorldDirectoryResponse } from '../shared/worldmap.js';
import type { EstadoSalud, LuzSalud } from './panel-motor.js';
import { DIRT_TRAFFIC, PAVED_LEVEL } from './road-geology-art.js';
import { ELEMENTS, geologyAt, type ChemOperator, type CompoundLot, type ElementSymbol, type ElementVector, type ThermalPhase } from '../shared/chemistry.js';

/** Sección del HUD a la que lleva cada indicador. */
export type HudNav = 'people' | 'life' | 'communities' | 'animals' | 'land' | 'technology' | 'performance';
/** Indicador del HUD: a dónde navega, el valor visible y el detalle del `title`. */
export interface TelemetryKpi { nav: HudNav; label: string; value: string; detail: string; summary?: string; }
const finite = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value);
const count = (value: number | undefined): number => finite(value) ? Math.max(0, value) : 0;
const sum = (values: number[]): number => values.reduce((total, value) => total + count(value), 0);
const workActions = new Set(['farm', 'build', 'gather', 'forage', 'hunt', 'craft', 'research', 'invent', 'repair', 'cooperate', 'share']);
const movingActions = new Set(['move', 'explore', 'approach', 'accompany', 'retreat']);

/** Fracciones de todas las acciones informadas; una distribución vacía no tiene porcentajes medidos. */
export function activitySplit(actions?: Record<string, number>) {
  let working = 0, resting = 0, moving = 0, survival = 0, other = 0;
  for (const [action, raw] of Object.entries(actions ?? {})) {
    const n = count(raw);
    if (workActions.has(action)) working += n;
    else if (action === 'rest') resting += n;
    else if (movingActions.has(action)) moving += n;
    else if (action === 'eat' || action === 'drink') survival += n;
    else other += n;
  }
  const total = working + resting + moving + survival + other;
  const fraction = (n: number) => total ? n / total : undefined;
  return { total, working: fraction(working), resting: fraction(resting), moving: fraction(moving), survival: fraction(survival), other: fraction(other) };
}

/** Avance de cultivo de una casilla, en cinco tramos. */
export type CropStage = 'unplowed' | 'plowed' | 'sprout' | 'growing' | 'ripe';
/** Rótulo de cada tramo de cultivo. */
export const cropLabels: Record<CropStage, string> = { unplowed: 'Sin arar', plowed: 'Arado', sprout: 'Brote', growing: 'En crecimiento', ripe: 'Cosecha madura' };
/** Tramo según el avance: 0 sin arar y, a partir de ahí, un cuarto por etapa hasta la cosecha. */
export function cropStage(cultivation = 0): CropStage {
  if (!finite(cultivation) || cultivation <= 0) return 'unplowed';
  return cultivation < .25 ? 'plowed' : cultivation < .5 ? 'sprout' : cultivation < .75 ? 'growing' : 'ripe';
}
/** Cuántas casillas de la cámara caen en cada tramo de cultivo. */
export function cropCounts(tiles: WorldView['tiles']): Record<CropStage, number> {
  const stages: Record<CropStage, number> = { unplowed: 0, plowed: 0, sprout: 0, growing: 0, ripe: 0 };
  for (const tile of tiles) stages[cropStage(tile.cultivation)]++;
  return stages;
}
/** Recuentos de la cámara. Lo que este nivel de grabación no trae queda sin número, nunca en cero. */
export function viewportCensus(world: WorldView, nivel: Nivel | null = null) {
  // En una vista completa el productor omite cultivation cuando vale cero.
  let crops: number | undefined;
  if ((nivel === null || nivel < 2) && world.tiles.length) {
    crops = 0;
    for (const tile of world.tiles) if (finite(tile.cultivation) && tile.cultivation > 0) crops++;
  }
  return { people: nivel !== null && nivel >= 3 ? undefined : world.people.length,
    animals: world.animals?.length, structures: world.structures?.length, crops };
}
/** Una línea con habitantes, fauna, obras y cultivos de la cámara (≈ si el nivel 1 redondea). */
export function viewportCensusText(world: WorldView, nivel: Nivel | null = null): string {
  const c = viewportCensus(world, nivel);
  return `Entorno cargado: ${number(c.people)} hab · ${number(c.animals)} fauna · ${number(c.structures)} obras registradas · ${nivel === 1 && c.crops !== undefined ? '≈' : ''}${number(c.crops)} cultivos`;
}

const axes = { sharing: 'Compartir', stewardship: 'Cuidado', openness: 'Apertura' } as const;
/** Totales de comunidades y, por cada eje cultural, media, mínimo y máximo. */
export function communitySummary(communities?: CommunityView[]) {
  const values = communities ?? [];
  const cultures = Object.keys(axes).map(key => {
    const axis = key as keyof typeof axes;
    const samples = values.map(c => c.culture[axis]).filter(finite);
    return { axis, label: axes[axis], mean: samples.length ? sum(samples) / samples.length : undefined,
      min: samples.length ? samples.reduce((min, value) => Math.min(min, value), Infinity) : undefined, max: samples.length ? samples.reduce((max, value) => Math.max(max, value), -Infinity) : undefined };
  });
  return { total: communities?.length, cooperation: communities ? sum(values.map(c => c.cooperation)) : undefined,
    disputes: communities ? sum(values.map(c => c.disputes)) : undefined, cultures };
}
/** La ficha trae recetas contadas o solo el número de las omitidas. */
export function tieneRecetas(tecnica: TecnicaVisible): boolean {
  return tecnica.recetas.length > 0 || tecnica.omitidas > 0;
}

/** El panel y su indicador distinguen las fichas de cinta de los datos del sistema anterior. */
export function usaTecnicaGrabada(world: WorldView, fichas: number, esperaCinta: boolean): boolean {
  if (fichas || world.materia || world.reaccionObservada || world.sustancias?.length
    || world.structures?.some(obra => obra.piezas?.length)) return true;
  if (!esperaCinta) return false;
  const tech = world.technology;
  return !(world.chemistry || world.organization?.evidence.executed || world.organization?.window.complete === true
    || tech?.recipes.length || tech?.items.length
    || Object.values(tech?.dynamics ?? {}).some(value => Number.isFinite(value) && value !== 0));
}

function oficiosKpi(world: WorldView | null, esperaCinta: boolean): TelemetryKpi {
  const nav = 'technology', label = 'Oficios · recetas';
  if (world) {
    let fichas = 0, habitantesConRecetas = 0;
    for (const { tecnicaVista } of world.people) {
      if (!tecnicaVista) continue;
      fichas++;
      if (tieneRecetas(tecnicaVista)) habitantesConRecetas++;
    }
    if (world.tecnicaMundo) {
      const tm = world.tecnicaMundo;
      // Alcance en el propio valor; el 0 de cámara solo se dice si hay fichas que lo midan (dato omitido ≠ 0 observado).
      return { nav, label, value: `${number(tm.conRecetas)} en el mundo · ${fichas ? `${number(habitantesConRecetas)} en cámara` : 'cámara sin fichas'}`,
        summary: `Mundo entero (paso ${number(tm.tick)})${world.reaccionObservada ? ' · reacción observada' : ''}`,
        detail: `Mundo: ${number(tm.recetasRecordadas)} recetas distintas, ${number(tm.procesosEnCurso)} procesos en curso. ${fichas ? `Cámara: recuento sobre ${number(fichas)} fichas de técnica recibidas.` : 'En cámara no llegaron fichas de técnica: su 0 no está medido.'} Abrir Mundo › Oficios.` };
    }
    if (usaTecnicaGrabada(world, fichas, esperaCinta)) {
      return { nav, label, value: fichas ? `${number(habitantesConRecetas)} hab. con recetas` : 'Sin fichas',
        summary: `En esta vista${world.reaccionObservada ? ' · reacción observada' : ''}`,
        detail: `${fichas ? `Recuento sobre ${number(fichas)} fichas de técnica recibidas.` : 'La vista recibida no incluye fichas de técnica.'} Abrir Mundo › Oficios.` };
    }
  }
  const recipes = world?.technology?.dynamics.recipes;
  const items = world?.technology?.items;
  const forged = forgedToolsCount(items), stats = world?.stats;
  return { nav, label, value: `${number(recipes)} · ${number(items?.length)} obj.${forged === undefined ? '' : ` · ${forged} forj.`}`,
    summary: `Planos ${number(stats?.blueprints)}`,
    detail: `${number(recipes)} recetas registradas · ${number(items?.length)} objetos proyectados · ${number(forged)} herramientas químicas forjadas en vista · ${number(stats?.blueprints)} planos. Abrir Mundo › Técnica.` };
}

/** Los siete indicadores del HUD, cada uno con lo que el estado realmente trae. */
export function telemetryKpis(world: WorldView | null, esperaCinta = false, nivel: Nivel | null = null): TelemetryKpi[] {
  const stats = world?.stats, census = world ? censoDe(world) : null;
  const generations = Object.entries(stats?.generations ?? {}).filter(([g, n]) => finite(Number(g)) && n > 0).map(([g]) => Number(g));
  const generation = generations.length ? generations.reduce((max, value) => Math.max(max, value), 0) : undefined;
  const activity = activitySplit(stats?.actions), community = communitySummary(world?.communities);
  const wildlife = stats?.wildlife ? sum(Object.values(stats.wildlife)) : undefined;
  const predators = stats?.wildlife ? count(stats.wildlife.fox) + count(stats.wildlife.wolf) : undefined;
  const runtime = world?.performance;
  const herds = habituatedFauna(world?.animals);
  const censusOmitted = nivel !== null && nivel >= 3;
  const people = stats?.population ?? (censusOmitted ? undefined : world?.people.length);
  return [
    { nav: 'people', label: 'Vivos', value: `${number(people)} · ${generation === undefined ? '—' : `G${number(generation)}`}`,
      summary: stats ? 'Población viva · todo el mundo' : censusOmitted ? 'Censo omitido en este nivel' : world ? 'Habitantes recibidos · sin censo global' : 'Esperando el censo',
      detail: census ? `${number(census.neighbors)} vecinos · ${number(census.identities)} S/I · J/A/M: ${number(census.lifeStage.juvenile)}/${number(census.lifeStage.adult)}/${number(census.lifeStage.senescent)} · sin etapa: ${number(census.lifeStage.unknown)}. Mundo › Vidas.` : 'Censo no recibido. Abrir Vidas.' },
    { nav: 'life', label: 'Faena / descanso', value: `${percentage(activity.working)} / ${percentage(activity.resting)}`,
      summary: `Nacimientos ${number(stats?.totals?.births)} / muertes ${number(world?.demography?.deaths)} · acumulados`,
      detail: `Actividad viva · faena ${percentage(activity.working)} · descanso ${percentage(activity.resting)} · diversidad de conducta ${percentage(stats?.diversidad?.conducta)}. Abrir Mundo › Vida.` },
    { nav: 'communities', label: 'Comunidades · coop/desac', value: `${number(community.total)} · ${number(community.cooperation)}/${number(community.disputes)}`,
      detail: `${number(community.total)} comunidades · ${number(community.cooperation)} cooperaciones · ${number(community.disputes)} desacuerdos · apertura media ${percentage(community.cultures.find(c => c.axis === 'openness')?.mean)}. Abrir Mundo › Comunidades.` },
    { nav: 'animals', label: 'Fauna · depred.', value: `${number(wildlife)} · ${number(predators)} dep.${herds.known ? ` · ${herds.tame} mans. / ${herds.calming} hab.` : ''}`,
      summary: `Rebaños mansos / habituados ≥45%: ${herds.known ? number(herds.tame + herds.calming) : '—'} individuos vivos en vista`,
      detail: `Regiones activas: ${number(wildlife)} animales · ${number(predators)} depredadores (zorros y lobos). En vista: ${herds.known ? `${herds.tame} mansos y ${herds.calming} habituándose (individuos recibidos)` : 'habituación no recibida'}. Abrir Vidas › Fauna.` },
    { nav: 'land', label: 'Cultivos · planos', value: `${number(stats?.cultivatedTiles)} · ${number(stats?.blueprints)}`,
      summary: `${stats?.structures ? `Obras: ${number(sum(Object.values(stats.structures)))} componentes globales` : `Obras ${number(world?.structures?.length)} en vista`} · poliominós ${number(stats?.polyominoStructures)}`,
      detail: `${number(stats?.cultivatedTiles)} cultivos en regiones activas · ${number(stats?.blueprints)} planos conocidos · ${number(world?.structures?.length)} obras en esta vista${stats?.polyominoStructures !== undefined ? ` · ${number(stats.polyominoStructures)} edificios poliominó` : ''}. Abrir Mundo › Paisaje.` },
    oficiosKpi(world, esperaCinta),
    { nav: 'performance', label: 'Motor · p95 / Hz', value: `${number(runtime?.p95StepMs, 1)} ms · ${number(runtime?.tickHz, 1)} Hz`,
      detail: `Paso p95 ${number(runtime?.p95StepMs, 2)} ms · ${number(runtime?.tickHz, 2)} Hz en el estado recibido. Abrir Mundo › Rendimiento.` },
  ];
}
/** La cifra de «Vivos» va en la barra; las demás forman la banda secundaria, que se pliega en filas y nunca se recorta. */
export function renderTelemetry(world: WorldView | null): string {
  const boton = (kpi: TelemetryKpi): string => `<button type="button" class="hud-kpi${kpi.nav === 'people' ? ' hud-kpi-primary' : ''}" data-hud-nav="${kpi.nav}" title="${esc(kpi.detail)}" aria-label="${esc(`${kpi.label}: ${kpi.value}. ${kpi.summary ?? ''} ${kpi.detail}`)}"><span>${esc(kpi.label)}</span><strong data-hud-value>${esc(kpi.value)}</strong><small data-hud-extra>${esc(kpi.summary ?? '')}</small></button>`;
  const kpis = telemetryKpis(world);
  return kpis.filter(kpi => kpi.nav === 'people').map(boton).join('')
    + `<div class="hud-band">${kpis.filter(kpi => kpi.nav !== 'people').map(boton).join('')}</div>`;
}

/** Con ruta el hecho lleva `data-fuente` y mantiene la marca de cero del oráculo. */
function facts(entries: [string, string | undefined, string?, boolean?][], ausencia: CausaAusencia = 'no-grabado'): string {
  return `<div class="telemetry-facts">${entries.map(([label, value, fuente, cero]) => {
    const marca = value === '—' ? NO_APLICA : cero || value === '0%' ? CERO_LEGITIMO : '';
    return `<span${fuente ? ` data-fuente="${esc(fuente)}"${value === '0' ? CERO_LEGITIMO : ''}` : ''}>${esc(label)}<strong${marca}>${value === undefined ? datoAusente(ausencia, label) : esc(value)}</strong></span>`;
  }).join('')}</div>`;
}
function section(title: string, body: string, scope?: string): string {
  return `<section class="stats-section telemetry-section"><h3 class="section-title">${esc(title)}</h3>${scope ? `<p class="stats-note">${esc(scope)}</p>` : ''}${body}</section>`;
}
/** Actividad, diversidad y acceso a recursos del mundo, con el paso en que se midieron. */
export function renderLifeTelemetry(stats: WorldStats): string {
  const a = activitySplit(stats.actions);
  return section('Actividad vs descanso', facts([
    ['Faena', porcentajeConResolucion(a.working)], ['Descanso', porcentajeConResolucion(a.resting)], ['Movimiento / exploración', porcentajeConResolucion(a.moving)],
    ['Supervivencia · comer / beber', porcentajeConResolucion(a.survival)], ...(a.other ? [['Otras acciones', porcentajeConResolucion(a.other)] as [string, string]] : []),
  ]), 'Distribución actual de todas las acciones del mundo; faena incluye cooperación y compartir.')
    + section('Diversidad y acceso a recursos', facts([
      ['Diversidad de conducta', porcentajeConResolucion(stats.diversidad?.conducta)], ['Diversidad de oficios', porcentajeConResolucion(stats.diversidad?.oficios)],
      ['Diversidad total', porcentajeConResolucion(stats.diversidad?.total)], ['Desigualdad regional de recursos · Gini', number(stats.giniRecursosPorRegion, 3)],
      ['Terreno con alimento', porcentajeConResolucion(stats.fraccionCeldasConComida)], ['Distancia media al agua potable', stats.distanciaMediaAgua === -1 ? 'Sin fuente potable' : finite(stats.distanciaMediaAgua) ? `${number(stats.distanciaMediaAgua, 1)} celdas` : undefined],
      ['Regiones secas', porcentajeConResolucion(stats.regionesSinAgua)],
    ]), `Diversidad: población viva. Recursos: regiones activas. Medición: ${stats.statsTick === undefined ? 'paso no informado' : `paso ${number(stats.statsTick)}`}.`);
}

/** Obra tal como puede llegar: huella `{width,height}` o lista de celdas, obra en curso o piezas. Lo ausente es desconocido. */
export type StructureTelemetry = Omit<StructureView, 'footprint' | 'site' | 'installed'> & {
  storedFood?: number; storedWood?: number; storedStone?: number;
  site?: StructureView['site'] | { progress?: number; requiredWork?: number; completedWork?: number } | boolean | null;
  installed?: readonly unknown[];
  footprint?: { width: number; height: number } | readonly { x: number; y: number }[];
};
function footprintArea(fp: StructureTelemetry['footprint']): number {
  if (!fp) return 1;
  if ('width' in fp) return Math.max(1, (fp.width || 1) * (fp.height || 1));
  return fp.length || 1;
}
function isSitePending(site: StructureTelemetry['site']): boolean {
  if (!site) return false;
  if (typeof site === 'boolean') return site;
  if ('completedWork' in site && typeof site.completedWork === 'number') {
    const reqWork = site.requiredWork ?? 1;
    const reqWood = 'requiredWood' in site ? site.requiredWood : 0, depWood = 'depositedWood' in site ? site.depositedWood : reqWood;
    const reqStone = 'requiredStone' in site ? site.requiredStone : 0, depStone = 'depositedStone' in site ? site.depositedStone : reqStone;
    return site.completedWork < reqWork || depWood < reqWood || depStone < reqStone;
  }
  return ('progress' in site ? (site.progress ?? 0) : 0) < (site.requiredWork ?? 1);
}
/** Casillas que ocupa una obra: las celdas reales, una planta antigua, o 1 si solo se sabe que es una obra material. */
function cellsOf(s: StructureTelemetry): number | undefined {
  if (s.cells?.length) return s.cells.length;
  if (s.footprint !== undefined) return footprintArea(s.footprint);
  return s.faseObra || s.piezas ? 1 : undefined;
}
/** Una obra en curso: con `faseObra`, la fase explícita —nunca una ruina—; sin ella, el campo `site` de las obras antiguas. */
function enCursoDeObra(s: StructureTelemetry): boolean {
  return s.faseObra ? s.faseObra.terminada === false && !s.faseObra.enRuinas : isSitePending(s.site);
}
/** Suma de almacenes y obras de la vista. Un total solo existe si alguna obra trajo ese campo. */
export function structureRollup(structures?: readonly StructureTelemetry[]) {
  const values = structures ?? [];
  const optionalSum = (key: 'storedWood' | 'storedStone') => values.some(s => finite(s[key])) ? sum(values.map(s => s[key] ?? 0)) : undefined;
  const reserve = values.map(s => s.storedFood ?? s.food).filter(finite);
  const conFase = values.some(s => s.faseObra !== undefined), conPiezas = values.some(s => s.piezas !== undefined);
  const conCasillas = values.some(s => cellsOf(s) !== undefined);
  return { total: structures?.length, food: reserve.length || structures?.length === 0 ? sum(reserve) : undefined,
    wood: optionalSum('storedWood'), stone: optionalSum('storedStone'),
    sites: conFase || values.some(s => s.site !== undefined) ? values.filter(enCursoDeObra).length : undefined,
    installed: values.some(s => s.installed !== undefined) ? sum(values.map(s => s.installed?.length ?? 0)) : undefined,
    multiTile: conCasillas ? values.filter(s => (cellsOf(s) ?? 1) > 1).length : undefined,
    footprintTiles: conCasillas ? sum(values.map(s => cellsOf(s) ?? 1)) : undefined,
    // La fase material y las piezas colocadas solo existen si el servidor las mandó.
    ...(conFase ? {
      terminadas: values.filter(s => s.faseObra?.terminada === true && !s.faseObra.enRuinas).length,
      ruinas: values.filter(s => s.faseObra?.enRuinas === true).length,
      casillasPendientes: sum(values.filter(enCursoDeObra).map(s => s.faseObra?.pendientes.length ?? 0)),
    } : {}),
    ...(conPiezas ? { piezas: sum(values.map(s => s.piezas?.length ?? 0)), masaPiezasKg: sum(values.flatMap(s => (s.piezas ?? []).map(l => finite(l.masa) ? l.masa : 0))) } : {}) };
}
/** Cultivos, almacenes, caminos y fauna de la cámara y de las regiones activas. */
export function renderLandTelemetry(world: WorldView, nivel: Nivel | null = null): string {
  const cultivationMeasured = (nivel === null || nivel < 2) && world.tiles.length > 0;
  const stages = cropCounts(cultivationMeasured ? world.tiles : []);
  const s = structureRollup(world.structures), wildlife = world.stats?.wildlife, dynamics = world.stats?.animalDynamics;
  const speciesLabels: Record<string, string> = { hare: 'Liebres', deer: 'Venados', boar: 'Jabalíes', fish: 'Peces', fox: 'Zorros', wolf: 'Lobos' };
  const predators = wildlife ? count(wildlife.fox) + count(wildlife.wolf) : undefined;
  const total = wildlife ? sum(Object.values(wildlife)) : undefined;
  const census: [string, string, string?][] = [];
  if (total !== undefined) census.push(['Fauna activa', number(total), 'world.stats.wildlife']);
  const archived = world.stats?.faunaArchivada, global = world.stats?.faunaTotal;
  if (archived !== undefined) census.push(['Fauna archivada', number(archived), 'world.stats.faunaArchivada']);
  if (global !== undefined) census.push(['Fauna total', number(global), 'world.stats.faunaTotal']);
  const ratio = (n: number | undefined) => dynamics && dynamics.deaths > 0 && n !== undefined ? porcentajeConResolucion(n / dynamics.deaths) : '—';
  return section('Cultivos por estado en esta vista', facts(Object.entries(stages).map(([key, value]) => [cropLabels[key as CropStage], number(cultivationMeasured ? value : undefined)])),
    !cultivationMeasured ? 'No se recibieron datos de cultivo para esta cámara.' : nivel === 1 ? 'Estimación para las casillas recibidas. La grabación redondea el avance.' : 'Casillas recibidas de esta cámara. Los cultivos se clasifican por su avance.')
    + section('Almacenes y obras en esta vista', facts([
      ['Obras', number(s.total), 'world.structures'], ['Alimento almacenado', number(s.food, 2), 'world.structures.food'], ['Madera almacenada', number(s.wood, 2)], ['Piedra almacenada', number(s.stone, 2)],
      ['Obras en curso', number(s.sites), 'world.structures.faseObra.terminada'], ['Obras terminadas', number('terminadas' in s ? s.terminadas : undefined), 'world.structures.faseObra.terminada'],
      ['Obras en ruinas', number('ruinas' in s ? s.ruinas : undefined), 'world.structures.faseObra.enRuinas'],
      ['Casillas aún sin pieza', number('casillasPendientes' in s ? s.casillasPendientes : undefined), 'world.structures.faseObra.pendientes'],
      ['Piezas de obra colocadas', number('piezas' in s ? s.piezas : undefined), 'world.structures.piezas'], ['Masa de las piezas', 'masaPiezasKg' in s ? `${number(s.masaPiezasKg, 1)} kg` : '—', 'world.structures.piezas.masa'],
      ['Tecnología instalada', number(s.installed)], ['Obras de varias casillas', number(s.multiTile), 'world.structures.cells'], ['Casillas de huella', number(s.footprintTiles), 'world.structures.cells'],
      // Lo que no llegó (madera, piedra o tecnología instalada de las obras antiguas) no se dibuja como «—».
    ].filter(([, valor]) => valor !== '—') as [string, string, string?][]), 'Existencias y obras según los campos recibidos; el dato que el servidor no manda no se dibuja.')
    + renderRoadsAndBuildingsRollup(world, nivel)
    + section('Fauna por especie y depredadores', facts([
      ...census,
      ['Herbívoros y otros no depredadores', number(total === undefined || predators === undefined ? undefined : total - predators)], ['Carnívoros · zorros y lobos', number(predators)],
      ...Object.entries(wildlife ?? {}).map(([key, value]): [string, string] => [speciesLabels[key] ?? key, number(value)]),
      ['Nacimientos / muertes', dynamics && dynamics.deaths > 0 ? number(dynamics.births / dynamics.deaths, 2) : '—'],
      ['Depredación / muertes', ratio(dynamics?.predations)], ['Caza humana / muertes', ratio(dynamics?.humanHunts)],
    ]), 'El desglose por especie cuenta regiones activas. Las razones acumuladas se calculan cuando hay muertes.');
}
/** Comunidades y cultura: media, mínimo y máximo, sin ponderar por población. */
export function renderCommunityTelemetry(communities?: CommunityView[]): string {
  const c = communitySummary(communities);
  return section('Sociedad y divergencia cultural', facts([
    ['Comunidades', number(c.total)], ['Cooperaciones', number(c.cooperation)], ['Desacuerdos', number(c.disputes)],
    ...c.cultures.map(({ label, mean, min, max }): [string, string | undefined, undefined, boolean] => [
      label, mean === undefined ? undefined : `${porcentajeConResolucion(mean)} · ${porcentajeConResolucion(min)}–${porcentajeConResolucion(max)}`,
      undefined, mean === 0 || min === 0 || max === 0,
    ]),
  ]), 'Todas las comunidades. Cultura: media por comunidad · mínimo–máximo; no ponderada por población.');
}

/** Ficha de una persona: vital, oficio, actividad, compuestos y cultura que llegaron. */
export function renderPersonTelemetry(p: PersonView): string {
  const stage = p.lifeStage ? { juvenile: 'Joven', adult: 'Adulto', senescent: 'Mayor' }[p.lifeStage] : undefined;
  const progress = finite(p.workProgress) && (p.working || p.workProgress > 0) ? `<div class="telemetry-work"><span>Trabajo en curso <strong${p.workProgress === 0 ? CERO_LEGITIMO : ''}>${esc(porcentajeConResolucion(p.workProgress))}</strong></span><meter aria-label="Progreso de la tarea" min="0" max="100" value="${esc(Math.round(Math.min(1, Math.max(0, p.workProgress)) * 100))}"></meter></div>` : '';
  const skillLabels: Record<string, string> = { gather: 'Recolección', gathering: 'Recolección', forage: 'Cosecha', farm: 'Cultivo', farming: 'Cultivo', build: 'Construcción', building: 'Construcción', explore: 'Exploración', exploration: 'Exploración', care: 'Cuidado', cooperate: 'Cooperación', hunt: 'Caza', drink: 'Agua', research: 'Investigación', share: 'Compartir', craft: 'Fabricación', technology: 'Técnica', invent: 'Invención', repair: 'Reparación', eat: 'Alimentarse', rest: 'Descanso', approach: 'Acercarse', accompany: 'Compañía', retreat: 'Buscar espacio' };
  const practiced = p.skills
    ? Object.entries(p.skills).filter((entry): entry is [string, number] => finite(entry[1])).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, 3)
    : null;
  const skillsHtml = practiced === null ? '' : practiced.length
    ? facts(practiced.map(([key, value]) => [skillLabels[key] ?? key, porcentajeConResolucion(value)]))
    : '<p class="stats-note">Ninguna habilidad en este instante.</p>';
  const cultureRows: [string, string][] = [];
  if (p.culture) for (const [key, label] of Object.entries(axes) as [keyof typeof axes, string][]) {
    const value = p.culture[key];
    if (finite(value)) cultureRows.push([label, porcentajeConResolucion(value)]);
  }
  const generacion = p.genome?.generation;
  const madera = p.materials?.wood;
  const piedra = p.materials?.stone;
  const vital: [string, string][] = [];
  if (finite(p.health)) vital.push(['Salud', porcentajeConResolucion(p.health)]);
  if (finite(p.vitality)) vital.push(['Vitalidad', porcentajeConResolucion(p.vitality)]);
  if (stage) vital.push(['Etapa', stage]);
  if (finite(p.age)) vital.push(['Edad', `${number(p.age)} pasos`]);
  if (finite(generacion)) vital.push(['Gen', `G${number(generacion)}`]);
  if (finite(p.foodReserve) && finite(p.foodReserveCapacity)) vital.push(['Reserva', `${number(p.foodReserve, 2)} / ${number(p.foodReserveCapacity, 2)}`]);
  else if (finite(p.foodReserve)) vital.push(['Reserva', number(p.foodReserve, 2)]);
  else if (finite(p.foodReserveCapacity)) vital.push(['Capacidad de reserva', number(p.foodReserveCapacity, 2)]);
  if (finite(madera)) vital.push(['Madera', number(madera)]);
  if (finite(piedra)) vital.push(['Piedra', number(piedra)]);
  const habilidades = skillsHtml || cultureRows.length ? section('Habilidades y cultura personal', `${skillsHtml}${cultureRows.length ? facts(cultureRows) : ''}`) : '';
  const perfil = p.perfilActividad;
  const actividad = perfil ? section('Actividad practicada', facts([
    ['Concentración', porcentajeConResolucion(perfil.concentracion)],
    ...Object.entries(perfil.reparto).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
      .map(([accion, cuota]): [string, string] => [skillLabels[accion] ?? accion, porcentajeConResolucion(cuota)]),
  ]), 'Acciones útiles registradas, sin comer, beber ni descansar.') : '';
  return progress + (vital.length ? section('Estado vital y etapa', facts(vital)) : '')
    + (p.craftFocus || p.craftTint ? section('Oficio emergente', `${swatch(p.craftTint)}<strong>${esc(p.craftFocus ?? 'Práctica material')}</strong>`) : '')
    + actividad + personCompoundsSection(p) + habilidades;
}
/** Ficha de un animal: genes, morfología y habituación. Lo que falta lleva la causa. */
export function renderAnimalTelemetry(animal: AnimalView & { reproductiveReserve?: number }, causaAusencia: CausaAusencia = 'no-grabado'): string {
  const reserve = animal.reproReserve ?? animal.reproductiveReserve;
  const decimal = (valor: number | undefined) => finite(valor) ? number(valor, 2) : undefined;
  const fraccion = (valor: number | undefined) => finite(valor) ? porcentajeConResolucion(valor) : undefined;
  return section('Genética y estado', facts([
    ['Velocidad', decimal(animal.genes?.speed)], ['Percepción', decimal(animal.genes?.perception)], ['Metabolismo', decimal(animal.genes?.metabolism)],
    ['Carnivoría', decimal(animal.genes?.carnivory)], ['Agua · eficiencia', decimal(animal.genes?.waterEfficiency)], ['Camuflaje', decimal(animal.genes?.camouflage)],
    ['Edad', finite(animal.age) ? `${number(animal.age)} pasos` : undefined], ['Generación', finite(animal.generation) ? `G${number(animal.generation)}` : undefined],
    ['Progenitores', animal.parents ? animal.parents.join(' · ') || 'Primera generación registrada' : undefined],
    ...(finite(reserve) ? [['Reserva reproductiva', number(reserve, 3)] as [string, string]] : []),
  ], causaAusencia)) + (animal.morphology ? section('Morfología evolutiva', facts([
    ['Cautela', fraccion(animal.morphology.caution)], ['Tamaño', fraccion(animal.morphology.size)],
    ['Pelaje', fraccion(animal.morphology.coat)], ['Defensa', fraccion(animal.morphology.defense)],
  ], causaAusencia)) : '') + section('Habituación / Mansedumbre',
    facts([['Estado', finite(animal.habituation) ? animal.habituation >= .75 ? 'Manso · aprovechable sin caza' : animal.habituation >= .45 ? 'Habituándose' : 'Salvaje' : undefined], ['Cuidados', finite(animal.tends) ? number(animal.tends) : undefined]], causaAusencia)
    + (finite(animal.habituation) ? `<meter aria-label="Habituación / Mansedumbre" min="0" max="1" value="${Math.max(0, Math.min(1, animal.habituation))}"${animal.habituation === 0 ? CERO_LEGITIMO : ''}>${esc(porcentajeConResolucion(animal.habituation))}</meter>` : ''), 'Habituación aprendida en vida; la morfología es heredable.');
}
/** Cultivo, camino y geología de una casilla. En nivel resumido, lo no medido queda ausente. */
export function renderTileTelemetry(tile: WorldView['tiles'][number], seed?: number, causaAusencia: CausaAusencia = 'no-grabado'): string {
  const resumida = causaAusencia === 'nivel-resumido';
  const cultivo = resumida && !finite(tile.cultivation) ? undefined : cropLabels[cropStage(tile.cultivation)];
  const camino = resumida && !finite(tile.traffic) && !finite(tile.paved) ? facts([['Camino', undefined]], causaAusencia) : roadSection(tile);
  return facts([['Estado del cultivo', cultivo], ['Crecimiento', finite(tile.growth) ? porcentajeConResolucion(tile.growth) : undefined]], causaAusencia) + camino + geologySection(tile, seed);
}

/* Caminos, geología, compuestos y química emergente. */

/** Fase térmica de un lote → rótulo. */
export const phaseLabels: Record<ThermalPhase, string> = { raw: 'crudo', ground: 'molido', washed: 'lavado', fired: 'cocido', smelted: 'fundido', vitrified: 'vítreo' };
/** Operador químico → infinitivo. */
export const operatorLabels: Record<ChemOperator, string> = { grind: 'moler', wash: 'lavar', heat: 'calentar', bind: 'unir' };
/** Símbolo de elemento → nombre en claro. */
export const elementNames: Record<ElementSymbol, string> = { C: 'Carbono', Si: 'Silicio', Ca: 'Calcio', Fe: 'Hierro', S: 'Azufre', H: 'Hidrógeno' };
/** Color propio de cada elemento en barras e insignias (carbón, pizarra, cal, óxido, azufre, agua). */
export const elementColors: Record<ElementSymbol, string> = { C: '#4a4743', Si: '#8d9bab', Ca: '#e1dccb', Fe: '#b5532e', S: '#e0cf5a', H: '#5fb2d6' };
const safeColor = (hex: string | undefined, fallback = '#a29484'): string => typeof hex === 'string' && /^#(?:[\da-f]{3}|[\da-f]{6})$/i.test(hex) ? hex : fallback;
const pct = (v: number | undefined): string => porcentajeConResolucion(finite(v) ? Math.max(0, Math.min(1, v)) : undefined);

/** Pastilla de color de un compuesto; un hex inválido cae al neutro. */
export function swatch(color: string | undefined): string { return `<i class="chem-swatch" style="background:${esc(safeColor(color))}" aria-hidden="true"></i>`; }

/** Ocupación local del camino: nada, senda o calzada. */
export type RoadState = 'none' | 'trail' | 'paved';
/** La senda necesita `traffic ≥ 0,25` y la calzada `paved ≥ 0,5` (mismos umbrales que el dibujo del mapa). El agua no tiene camino. */
export function roadState(tile: { traffic?: number; paved?: number; terrain?: string }): RoadState {
  if (tile.terrain === 'water') return 'none';
  if (count(tile.paved) >= PAVED_LEVEL) return 'paved';
  return count(tile.traffic) >= DIRT_TRAFFIC ? 'trail' : 'none';
}
/** Alivio de esfuerzo al pisar la casilla. Refleja `roadEffortFactor` del servidor: 1 − min(0,55; tráfico·0,45 + empedrado·0,15). */
export function roadEffortRelief(tile: { traffic?: number; paved?: number }): number {
  return Math.min(.55, Math.max(0, Math.min(1, count(tile.traffic))) * .45 + Math.max(0, Math.min(1, count(tile.paved))) * .15);
}
const roadLabels: Record<RoadState, string> = { none: 'Sin sendero', trail: 'Sendero pisado', paved: 'Calzada empedrada' };
function pavingFact(paved: number | undefined): string {
  let label = 'Pavimento', value = 'No informado';
  if (finite(paved)) {
    if (paved > 0 && paved < PAVED_LEVEL) {
      label = 'Empedrado incipiente';
      const rounded = Number(paved.toPrecision(3));
      const index = rounded < PAVED_LEVEL ? rounded : Number(paved.toPrecision(6));
      value = index < PAVED_LEVEL ? String(index).replace('.', ',') : '<0,5';
    } else value = number(paved, 3);
  }
  return `<span data-tile-paved title="El mapa dibuja una calzada a partir de 0,5.">${label} · índice 0–1<strong>${esc(value)}</strong></span>`;
}
/** Camino, alivio de esfuerzo, pavimento y huellas de la casilla. */
export function roadSection(tile: { traffic?: number; paved?: number; terrain?: string }): string {
  const state = roadState(tile), relief = roadEffortRelief(tile);
  return `<div class="telemetry-facts" data-tile-road="${state}"><span>Camino<strong>${esc(roadLabels[state])}</strong></span><span>Alivio de esfuerzo<strong>${esc(porcentajeConResolucion(relief))}</strong></span>${pavingFact(tile.paved)}${tile.traffic !== undefined ? `<span>Huellas de paso<strong>${esc(number(tile.traffic, 2))}</strong></span>` : ''}</div>`;
}

/** Insignias compactas de cada elemento; la veta que aflora en el mapa (Fe ≥ 24 %, Ca ≥ 28 %, S ≥ 22 %) se marca. */
export function elementBadges(vector: ElementVector): string {
  const veins: Partial<Record<ElementSymbol, number>> = { Fe: .24, Ca: .28, S: .22 };
  return `<div class="element-badges">${ELEMENTS.map(e => `<span class="element-badge${vector[e] >= (veins[e] ?? 2) ? ' is-vein' : ''}" data-element="${e}" title="${esc(elementNames[e])}"><i style="background:${elementColors[e]}" aria-hidden="true"></i>${e} <strong>${esc(pct(vector[e]))}</strong></span>`).join('')}</div>`;
}
/** Barra apilada de los 6 elementos (cada tramo proporcional a su fracción). */
export function elementBar(vector: ElementVector): string {
  const total = ELEMENTS.reduce((sum, e) => sum + count(vector[e]), 0) || 1;
  const label = ELEMENTS.map(e => `${e} ${pct(vector[e] / total)}`).join(' · ');
  return `<div class="element-bar" role="img" aria-label="${esc(label)}" title="${esc(label)}">${ELEMENTS.map(e => `<span data-element="${e}" style="flex:${(count(vector[e]) / total).toFixed(4)} 1 0;background:${elementColors[e]}"></span>`).join('')}</div>`;
}

/** Geología latente de la casilla, derivada de la semilla. El agua no tiene, ni una semilla ausente. */
export function geologySection(tile: WorldView['tiles'][number], seed: number | undefined): string {
  if (seed === undefined || !finite(seed) || tile.terrain === 'water') return '';
  const geo = geologyAt(seed, tile.x, tile.y, tile.biome, tile.feature);
  return `<div class="tile-geology" data-tile-geology><h4 class="detail-subtitle">Geología local</h4>${elementBadges(geo)}<p class="stats-note">Composición latente del suelo, derivada de la semilla del mundo; no cambia sola.</p></div>`;
}

/** Lotes con muestra de color, fase, masa y sus propiedades principales. */
export function compoundLotsMarkup(lots: readonly CompoundLot[], attribute: string): string {
  if (!lots.length) return '';
  const attr = /^data-[a-z0-9-]+$/.test(attribute) ? attribute : 'data-compounds';
  return `<ul class="compound-lots" ${attr}>${lots.map(lot => `<li data-compound="${esc(lot.id)}">${swatch(lot.properties?.colorHex)}<span class="compound-name">${esc(lot.formulaId)}</span><span class="detail-badge">${esc(phaseLabels[lot.phase] ?? lot.phase)}</span><strong>${esc(number(lot.mass, 2))} u.</strong><small>dureza ${esc(pct(lot.properties?.hardness))} · sellado ${esc(pct(lot.properties?.seal))} · combustible ${esc(pct(lot.properties?.fuelPower))}</small>${materialPropertiesMarkup(lot.properties)}</li>`).join('')}</ul>`;
}
function personCompoundsSection(p: PersonView): string {
  return p.compounds?.length ? section('Compuestos que lleva', compoundLotsMarkup(p.compounds, 'data-person-compounds'), 'Lotes químicos que carga ahora: color, fase y masa.') : '';
}

/** Mundo › Paisaje: edificios poliominó, sendas y calzadas en vista y compuestos en las bodegas visibles. */
export function renderRoadsAndBuildingsRollup(world: WorldView, nivel: Nivel | null = null): string {
  const stats = world.stats, structures = world.structures ?? [];
  const stored = structures.flatMap(s => s.storedCompounds ?? []);
  const sinObras = world.structures?.length === 0;
  const hasStorage = sinObras || structures.some(s => s.storedCompounds !== undefined);
  const footprints = structures.map(s => s.cells?.length ?? (s.footprint && footprintArea(s.footprint))).filter(finite);
  const edges = structures.map(s => s.synergy?.sharedEdges).filter(finite);
  const roadsMeasured = (nivel === null || nivel < 2) && world.tiles.length > 0;
  let trails = 0, paved = 0;
  if (roadsMeasured) for (const tile of world.tiles) {
    const road = roadState(tile);
    if (road === 'trail') trails++;
    if (road === 'paved') paved++;
  }
  return section('Caminos y edificios', facts([
    ['Edificios poliominó', number(stats?.polyominoStructures)],
    ['Compuestos en bodegas de esta vista', hasStorage ? `${number(stored.length)} lotes · ${number(sum(stored.map(l => l.mass)), 2)} u.` : '—'],
    ['Sendas y calzadas en vista', roadsMeasured ? `${number(trails)} · ${number(paved)}` : '—'],
    ['Poliominós en vista', number(footprints.length || sinObras ? footprints.filter(n => n > 1).length : undefined)],
    ['Muros compartidos en vista', number(edges.length || sinObras ? sum(edges) : undefined)],
  ].filter(([, valor]) => valor !== '—') as [string, string][]), 'Las cifras globales cuentan regiones activas; las de «en vista» solo lo que llegó a esta cámara.');
}



const materialProperties = [['Dureza', 'hardness'], ['Tenacidad', 'toughness'], ['Sellado', 'seal'], ['Aislamiento', 'insulation'], ['Combustible', 'fuelPower'], ['Fertilidad', 'fertility'], ['Ligereza', 'lightness']] as const;
/** Las siete propiedades químicas recibidas; un valor legado ausente sigue siendo desconocido. */
export function materialPropertiesMarkup(properties: Partial<CompoundLot['properties']> | undefined): string {
  return `<div class="chem-props">${materialProperties.map(([label, key]) => {
    const raw = properties?.[key], v = finite(raw) ? Math.max(0, Math.min(1, raw)) : undefined;
    return `<span>${label}${v === undefined ? `<small${NO_APLICA}>—</small>` : `<meter aria-label="${label}" min="0" max="1" value="${v}"></meter><small>${porcentajeMarcado(v)}</small>`}</span>`;
  }).join('')}</div>`;
}
/** Vivos con habituación conocida: mansos (≥ 0,75) y habituándose (≥ 0,45 y < 0,75). */
export function habituatedFauna(animals?: readonly AnimalView[]) {
  const alive = (animals ?? []).filter(a => a.health > 0);
  return { known: alive.some(a => finite(a.habituation)), tame: alive.filter(a => (a.habituation ?? 0) >= .75).length,
    calming: alive.filter(a => (a.habituation ?? 0) >= .45 && (a.habituation ?? 0) < .75).length };
}
/** Objetos de la vista que ya son herramienta química forjada: masa, fórmula, fase trabajada y alguna capacidad. */
export function forgedToolsCount(items?: NonNullable<WorldView['technology']>['items']): number | undefined {
  return items?.filter(item => item.mass > 0 && !!item.chemFormulaId && !!item.chemPhase && item.chemPhase !== 'raw' && item.chemPhase !== 'ground' && item.chemPhase !== 'washed' && Object.values(item.capacities).some(v => v > .08)).length;
}

/* Luz del mundo y grafo de comunidades. */

/** Umbrales de lectura (no del mundo): caer un 10 % en un día pide atención; un 40 %, o quedarse sin nadie, es grave. */
const CAIDA_ATENCION = .1, CAIDA_GRAVE = .4, TICKS_DIA = 2400;

/** Luz del mundo: la población viva y su cambio en el último día de muestras recibidas. */
export function luzMundo(world: WorldView | null): LuzSalud {
  const vivos = world?.stats?.population;
  if (!world || !finite(vivos)) return { estado: 'sin-dato', valor: 'sin dato', motivo: 'Sin censo del mundo todavía.' };
  if (vivos <= 0) return { estado: 'grave', valor: '0', motivo: 'No queda nadie con vida.' };
  const muestras = (world.stats?.history ?? []).filter(s => finite(s.tick) && finite(s.population));
  const ultima = muestras.at(-1), primera = ultima && muestras.find(s => s.tick >= ultima.tick - TICKS_DIA);
  if (!ultima || !primera || primera === ultima || primera.population <= 0) return { estado: 'sano', valor: number(vivos), motivo: `${number(vivos)} vidas. Aún no hay un día de muestras para ver la tendencia.` };
  const cambio = (ultima.population - primera.population) / primera.population, dias = (ultima.tick - primera.tick) / TICKS_DIA;
  const flecha = cambio > .005 ? '↑' : cambio < -.005 ? '↓' : '→';
  const lectura = `${number(vivos)} vidas; ${cambio >= 0 ? 'subió' : 'bajó'} ${number(Math.abs(cambio) * 100, 1)} % en ${number(dias, 2)} días (${number(primera.population)} → ${number(ultima.population)}).`;
  const estado: EstadoSalud = -cambio >= CAIDA_GRAVE ? 'grave' : -cambio >= CAIDA_ATENCION ? 'atencion' : 'sano';
  return { estado, valor: `${number(vivos)} ${flecha}`, motivo: estado === 'sano' ? lectura : `Atención: ${lectura}` };
}

/** Persona en el grafo: lugar del mundo y comunidad, si tiene. */
export interface NodoGrafo { id: string; nombre: string; x: number; y: number; comunidad: string | null }
/** Comunidad del grafo: color y cuántos miembros declara. */
export interface ComunidadGrafo { id: string; nombre: string; color: string; miembros: number }
/** `mutua`: se conocen los dos sentidos y el peso es el menor (como la red de la ley de comunidades); si no, el sentido conocido. */
export interface AristaGrafo { a: string; b: string; peso: number; mutua: boolean }
/** Lo que el grafo puede dibujar: el mundo si llegó el directorio y, si no, la vista. */
export interface DatosGrafo { nodos: NodoGrafo[]; comunidades: ComunidadGrafo[]; aristas: AristaGrafo[]; seleccion: string | null; alcance: 'mundo' | 'vista'; fichas: number }

const colorSeguro = (hex: string | undefined, fallback: string): string => typeof hex === 'string' && /^#(?:[\da-f]{3}|[\da-f]{6})$/i.test(hex) ? hex : fallback;
const SIN_COMUNIDAD = '#a29484', ARISTA_ENTRE = '#7c806f';

/** Junta las confianzas de las fichas recibidas en aristas no dirigidas. */
export function aristasConocidas(fichas: Iterable<{ id: string; trust: readonly { id: string; value: number }[] }>): AristaGrafo[] {
  const pares = new Map<string, { a: string; b: string; ab?: number; ba?: number }>();
  for (const ficha of fichas) for (const t of ficha.trust) {
    if (t.id === ficha.id || !finite(t.value) || t.value <= 0) continue;
    const [a, b] = ficha.id < t.id ? [ficha.id, t.id] : [t.id, ficha.id];
    const par = pares.get(`${a}\u0000${b}`) ?? { a, b };
    const v = Math.min(1, t.value);
    if (ficha.id === a) par.ab = v; else par.ba = v;
    pares.set(`${a}\u0000${b}`, par);
  }
  return [...pares.values()].map(p => p.ab !== undefined && p.ba !== undefined ? { a: p.a, b: p.b, peso: Math.min(p.ab, p.ba), mutua: true } : { a: p.a, b: p.b, peso: (p.ab ?? p.ba)!, mutua: false });
}

/** Personas y comunidades de todo el mundo si llegó el directorio; si no, las de la vista. */
export function datosGrafo(world: WorldView, directory: WorldDirectoryResponse | null, fichas: Iterable<{ id: string; trust: readonly { id: string; value: number }[] }>, seleccion: string | null): DatosGrafo {
  const fichasLista = [...fichas];
  const nodos: NodoGrafo[] = (directory?.people ?? world.people).filter(p => finite(p.x) && finite(p.y)).map(p => ({ id: p.id, nombre: p.name, x: p.x, y: p.y, comunidad: p.communityId ?? null }));
  const comunidades: ComunidadGrafo[] = (directory?.communities ?? world.communities ?? []).map(c => ({ id: c.id, nombre: c.name, color: colorSeguro(c.color, '#779264'), miembros: c.memberCount ?? ('members' in c ? c.members.length : 0) }));
  return { nodos, comunidades, aristas: aristasConocidas(fichasLista), seleccion, alcance: directory ? 'mundo' : 'vista', fichas: fichasLista.length };
}

/** SVG del grafo y los nodos en coordenadas de ese SVG, para resolver el clic. */
export interface GrafoDibujado { html: string; nodos: { id: string; nombre: string; x: number; y: number }[] }
const ANCHO_GRAFO = 480, ALTO_GRAFO = 300, MARGEN_GRAFO = 14;
const r1 = (v: number): string => (Math.round(v * 10) / 10).toString();

/**
 * Grafo de comunidades en SVG con las personas en su lugar del mundo: la dispersión de cada comunidad se lee tal cual.
 * Los nodos de una comunidad son un solo `<path>` de píxeles y las aristas se agrupan por color, grosor y trazo, así que
 * el número de elementos depende de las comunidades, no de las personas; el clic lo resuelve quien llama con `nodos`.
 */
export function grafoComunidades(d: DatosGrafo): GrafoDibujado {
  if (!d.nodos.length) return { html: '<p class="stats-empty" data-grafo-vacio>No hay personas recibidas para dibujar la red.</p>', nodos: [] };
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
  for (const n of d.nodos) { minX = Math.min(minX, n.x); maxX = Math.max(maxX, n.x); minY = Math.min(minY, n.y); maxY = Math.max(maxY, n.y); }
  const escala = Math.min((ANCHO_GRAFO - 2 * MARGEN_GRAFO) / Math.max(1, maxX - minX), (ALTO_GRAFO - 2 * MARGEN_GRAFO) / Math.max(1, maxY - minY));
  const ox = (ANCHO_GRAFO - (maxX - minX) * escala) / 2, oy = (ALTO_GRAFO - (maxY - minY) * escala) / 2;
  const puntos = d.nodos.map(n => ({ id: n.id, nombre: n.nombre, comunidad: n.comunidad, x: ox + (n.x - minX) * escala, y: oy + (n.y - minY) * escala }));
  const porId = new Map(puntos.map(p => [p.id, p]));
  const colorDe = new Map(d.comunidades.map(c => [c.id, c.color]));

  // Halo de cada comunidad: centro de sus miembros recibidos y radio que abarca al 90 % de ellos.
  const miembros = new Map<string, typeof puntos>();
  for (const p of puntos) if (p.comunidad && colorDe.has(p.comunidad)) { const lista = miembros.get(p.comunidad) ?? []; lista.push(p); miembros.set(p.comunidad, lista); }
  const halos = d.comunidades.flatMap(c => {
    const lista = miembros.get(c.id); if (!lista?.length) return [];
    const cx = lista.reduce((s, p) => s + p.x, 0) / lista.length, cy = lista.reduce((s, p) => s + p.y, 0) / lista.length;
    const dist = lista.map(p => Math.hypot(p.x - cx, p.y - cy)).sort((a, b) => a - b);
    const r = Math.max(6, (dist[Math.min(dist.length - 1, Math.floor(dist.length * .9))] ?? 0) + 5);
    return [`<circle class="grafo-halo" cx="${r1(cx)}" cy="${r1(cy)}" r="${r1(r)}" fill="${c.color}" stroke="${c.color}"><title>${esc(`${c.nombre} · ${number(c.miembros)} miembros`)}</title></circle>`];
  }).join('');

  // Aristas en 4 grosores × (misma comunidad o entre comunidades) × (mutua o de un sentido).
  const grupos = new Map<string, string[]>();
  let conocidas = 0;
  for (const a of d.aristas) {
    const pa = porId.get(a.a), pb = porId.get(a.b); if (!pa || !pb) continue;
    conocidas++;
    const nivel = Math.min(3, Math.floor(a.peso * 4));
    const propia = d.seleccion !== null && (a.a === d.seleccion || a.b === d.seleccion);
    const color = pa.comunidad && pa.comunidad === pb.comunidad ? colorDe.get(pa.comunidad) ?? ARISTA_ENTRE : ARISTA_ENTRE;
    const clave = `${color}|${nivel}|${a.mutua ? 1 : 0}|${propia ? 1 : 0}`;
    (grupos.get(clave) ?? grupos.set(clave, []).get(clave)!).push(`M${r1(pa.x)} ${r1(pa.y)}L${r1(pb.x)} ${r1(pb.y)}`);
  }
  const aristas = [...grupos].sort(([a], [b]) => Number(a.endsWith('1')) - Number(b.endsWith('1'))).map(([clave, trazos]) => {
    const [color, nivel, mutua, propia] = clave.split('|');
    return `<path class="grafo-arista${propia === '1' ? ' es-propia' : ''}" d="${trazos.join('')}" stroke="${color}" stroke-width="${(.6 + Number(nivel) * .8).toFixed(1)}"${mutua === '1' ? '' : ' stroke-dasharray="2 2"'}/>`;
  }).join('');

  // Nodos: un cuadrado de 3×3 por persona, un solo path por color.
  const porColor = new Map<string, string[]>();
  for (const p of puntos) {
    const color = p.comunidad ? colorDe.get(p.comunidad) ?? SIN_COMUNIDAD : SIN_COMUNIDAD;
    (porColor.get(color) ?? porColor.set(color, []).get(color)!).push(`M${Math.round(p.x) - 1} ${Math.round(p.y) - 1}h3v3h-3z`);
  }
  const nodos = [...porColor].map(([color, trazos]) => `<path class="grafo-nodos" d="${trazos.join('')}" fill="${color}"/>`).join('');
  const sel = d.seleccion ? porId.get(d.seleccion) : undefined;
  const marca = sel ? `<rect class="grafo-seleccion" x="${Math.round(sel.x) - 3}" y="${Math.round(sel.y) - 3}" width="7" height="7"/>` : '';
  const resumen = `${number(d.nodos.length)} personas ${d.alcance === 'mundo' ? 'del mundo' : 'de esta vista'} en su lugar, ${number(d.comunidades.length)} comunidades y ${number(conocidas)} vínculos conocidos`;
  const nota = `Cada cuadrado es una persona en su lugar del mundo, del color de su comunidad (gris: sin comunidad); el halo abarca al 90 % de sus miembros. Línea continua: confianza en los dos sentidos (el peso es el menor); discontinua: solo se conoce un sentido. Más gruesa, más confianza. Los vínculos son los de las ${number(d.fichas)} fichas abiertas en esta visita: el servidor aún no envía la red completa. Toca una persona para abrir su ficha.`;
  return {
    html: `<figure class="grafo-comunidades" data-grafo data-nodos="${d.nodos.length}" data-aristas="${conocidas}"><svg viewBox="0 0 ${ANCHO_GRAFO} ${ALTO_GRAFO}" shape-rendering="crispEdges" role="img" aria-label="${esc(resumen)}">${halos}${aristas}${nodos}${marca}</svg><figcaption><span data-grafo-pista aria-live="polite">${esc(resumen)}.</span></figcaption><p class="stats-note">${esc(nota)}</p></figure>`,
    nodos: puntos.map(({ id, nombre, x, y }) => ({ id, nombre, x, y })),
  };
}

/** Histograma de tamaños en clases que se doblan (1–2, 3–4, 5–8, …) hasta la mayor comunidad: sin un tope de escala. */
export function histogramaTamanos(comunidades: readonly ComunidadGrafo[]): string {
  const tamanos = comunidades.map(c => c.miembros).filter(n => finite(n) && n > 0).sort((a, b) => a - b);
  if (!tamanos.length) return '<p class="stats-empty" data-histograma-vacio>Todavía no hay comunidades para medir sus tamaños.</p>';
  const clases: { desde: number; hasta: number; n: number }[] = [];
  for (let hasta = 2, desde = 1; desde <= tamanos.at(-1)!; desde = hasta + 1, hasta *= 2) clases.push({ desde, hasta, n: tamanos.filter(t => t >= desde && t <= hasta).length });
  const alto = Math.max(...clases.map(c => c.n));
  const pct = (q: number) => tamanos[Math.min(tamanos.length - 1, Math.floor(q * tamanos.length))]!;
  const barras = clases.map(c => `<li data-clase="${c.desde}-${c.hasta}"><span class="histo-barra" style="--h:${Math.round(c.n / alto * 8)}" title="${esc(`${number(c.n)} comunidades de ${c.desde}–${c.hasta} miembros`)}"></span><strong>${esc(number(c.n))}</strong><small>${c.desde === c.hasta ? c.desde : `${c.desde}–${c.hasta}`}</small></li>`).join('');
  return `<div class="histograma-tamanos" data-histograma><ol role="img" aria-label="${esc(clases.map(c => `${c.desde}–${c.hasta}: ${c.n}`).join(' · '))}">${barras}</ol><p class="stats-note">Miembros por comunidad · mediana ${esc(number(pct(.5)))} · p90 ${esc(number(pct(.9)))} · mayor ${esc(number(tamanos.at(-1)))}.</p></div>`;
}
