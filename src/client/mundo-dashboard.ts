/**
 * Estadísticas profundas de solo lectura del panel Mundo, armadas con el estado ya recibido.
 * No simula ni toca el DOM: un dato que no llegó no se dibuja como cero.
 */
import type { Nivel } from '../shared/cinta.js';
import type { CommunityView, WorldView } from '../shared/types.js';
import type { DivineWhisper, WorldDirectoryResponse } from '../shared/worldmap.js';
import { DEMOGRAPHY_TICKS_PER_DAY } from '../shared/demography.js';
import { CERO_LEGITIMO, esc, NO_APLICA, number, porcentajeConResolucion as percentage } from './ui-catalog.js';

/** Pestañas de Mundo. `materia` y `performance` no se dibujan aquí: cada una vive en su panel. */
export type MundoTab = 'life' | 'land' | 'communities' | 'technology' | 'materia' | 'performance';

/** Recuentos derivados de las entidades recibidas. La ausencia suma 0 en este objeto; la UI no la pinta como medición. */
export interface MundoDeepSummary {
  livingCount: number;
  tameCount: number;
  totalTends: number;
  forgedTools: number;
  activeWhispers: number;
  heardWhispers: number;
  fulfilledWhispers: number;
}

const finite = (n: unknown): n is number => typeof n === 'number' && Number.isFinite(n);
const sum = (ns: readonly number[]): number => ns.reduce((a, b) => a + b, 0);
/** Una medida ausente no se convierte en cero en la UI. */
const measuredSum = (ns?: readonly (number | undefined)[]): number | undefined =>
  ns && ns.every(finite) ? sum(ns) : undefined;
const note = (s: string): string => `<p class="stats-note">${esc(s)}</p>`;
const section = (title: string, body: string, scope?: string): string =>
  `<section class="stats-section"><div class="stats-section-heading"><h3>${esc(title)}</h3></div>${body}${scope ? note(scope) : ''}</section>`;
type Fact = readonly [string, string, cero?: boolean];
const marcaValor = (v: string, cero = false): string => v === '—' ? NO_APLICA : cero || v === '0%' ? CERO_LEGITIMO : '';
const facts = (rows: readonly Fact[]): string => `<div class="stats-facts">${rows.map(([k, v, cero]) =>
  `<span style="flex-wrap:wrap">${esc(k)}<strong style="white-space:normal;overflow-wrap:anywhere"${marcaValor(v, cero)}>${esc(v)}</strong></span>`).join('')}</div>`;
// La rejilla sigue el ancho del panel aunque se redimensione sin cambiar el viewport.
const grid = (body: string, columns = false): string => `<div class="${columns ? 'stats-two-columns' : 'stats-grid'}" style="grid-template-columns:repeat(auto-fit,minmax(min(100%,max(160px,calc((100% - 36px)/4))),1fr));gap:12px">${body}</div>`;
const cards = (rows: readonly Fact[]): string => grid(rows.map(([k, v]) =>
  `<article class="stat-card"><span>${esc(k)}</span><strong${marcaValor(v)}>${esc(v)}</strong></article>`).join(''));
const swatch = (color?: string): string => `<i class="chem-swatch" style="background:${esc(typeof color === 'string' && /^#[0-9a-f]{3,8}$/i.test(color) ? color : '#7a8c67')}" aria-hidden="true"></i>`;
const jump = (x: number, y: number, label = 'Ver lugar'): string => finite(x) && finite(y)
  ? `<button type="button" class="entity-link" data-place-x="${esc(x)}" data-place-y="${esc(y)}">${esc(label)}</button>` : '';
const bars = (rows: readonly (readonly [string, number | undefined])[], unit = '', digits = 2): string => {
  const valid = rows.filter((r): r is [string, number] => finite(r[1]) && r[1] >= 0);
  const max = valid.reduce((m, [, n]) => Math.max(m, n), 0);
  return `<div class="distribution">${rows.map(([label, value]) => {
    const width = finite(value) && value >= 0 ? max > 0 ? value / max * 100 : 0 : undefined;
    return `<div class="distribution-row"><div><span style="overflow-wrap:anywhere;min-width:0">${esc(label)}</span><strong>${esc(number(value, digits))}${unit ? `<small>${esc(unit)}</small>` : ''}</strong></div>${width === undefined ? '' : `<span class="distribution-track" aria-hidden="true"><i style="width:${width.toFixed(4)}%"></i></span>`}</div>`;
  }).join('')}</div>`;
};

/** Recuentos de las entidades recibidas. Aquí la ausencia da 0; en la UI sigue siendo «sin dato». */
export function summarizeMundo(world: WorldView, directory?: WorldDirectoryResponse | null): MundoDeepSummary {
  const whispers = world.whispers ?? [];
  return {
    livingCount: world.stats?.population ?? directory?.people.length ?? world.people.length,
    tameCount: (world.animals ?? []).filter(a => finite(a.habituation) && a.habituation >= .45).length,
    totalTends: sum((world.animals ?? []).map(a => finite(a.tends) ? a.tends : 0)),
    forgedTools: (world.technology?.items ?? []).filter(i => !!i.materialTint).length,
    activeWhispers: whispers.filter(w => w.status === 'latent' || w.status === 'heard').length,
    heardWhispers: whispers.filter(w => w.status === 'heard').length,
    fulfilledWhispers: whispers.filter(w => w.status === 'fulfilled').length,
  };
}

/** Lo que Mundo recibe además del mundo: hoy, los mensajes divinos de `/api/whispers`, que `/api/world` no proyecta. */
export interface ExtrasMundo {
  /** Registro ya cargado (`/api/whispers` fusionado con el del estado). `null` = aún no llegó; `undefined` = usar `world.whispers`. */
  whispers?: readonly DivineWhisper[] | null;
  /** Por qué falta el registro: `cargando` (se está pidiendo) o `fotograma` (la grabación no lo guarda). */
  whispersAusencia?: 'cargando' | 'fotograma' | 'fallo';
  /** Paso de la lectura de `/api/whispers` que se muestra (su marca de lectura). */
  whispersTick?: number;
  /** El último intento de leer `/api/whispers` falló: lo mostrado es la lectura anterior. */
  whispersObsoletos?: boolean;
}

/** Mensajes divinos: tarjetas con el recuento real por estado, sin guiones; si el registro no llegó, se dice por qué. */
function whisperSection(whispers: readonly DivineWhisper[] | null, ausencia: ExtrasMundo['whispersAusencia'], lectura: Pick<ExtrasMundo, 'whispersTick' | 'whispersObsoletos'> = {}): string {
  if (!whispers) {
    const texto = ausencia === 'fotograma' ? 'Este fotograma de la grabación no guarda el registro de mensajes divinos.'
      : ausencia === 'fallo' ? 'No se pudo leer el registro de mensajes divinos; se reintenta en unos segundos.' : 'Cargando el registro de mensajes divinos…';
    return section('Mensajes Divinos activos', note(texto));
  }
  const count = (status: DivineWhisper['status']): number => whispers.filter(w => w.status === status).length;
  const active = whispers.filter(w => w.status === 'latent' || w.status === 'heard');
  const tarjeta = (label: string, status: DivineWhisper['status']): string => {
    const n = count(status);
    return `<article class="stat-card" data-fuente="whispers.${status}" data-vivo="true"${n === 0 ? ' data-cero-legitimo="true"' : ''}><span>${esc(label)}</span><strong>${esc(number(n))}</strong></article>`;
  };
  return section('Mensajes Divinos activos', grid(['Latentes:latent', 'Escuchados:heard', 'Cumplidos:fulfilled', 'Desvanecidos:faded'].map(par => {
    const [label, status] = par.split(':') as [string, DivineWhisper['status']];
    return tarjeta(label, status);
  }).join(''))
    + `<p class="stats-note" data-fuente="whispers.total" data-vivo="true"${whispers.length === 0 ? ' data-cero-legitimo="true"' : ''}>Registro recibido: ${esc(number(whispers.length))} ${whispers.length === 1 ? 'mensaje' : 'mensajes'}${lectura.whispersTick !== undefined ? ` (leído en el paso ${esc(number(lectura.whispersTick))})` : ''}.${lectura.whispersObsoletos ? ' La última lectura falló: se muestra la anterior.' : ''}</p>`
    + grid(active.map(w => `<article class="stat-card" data-whisper="${esc(w.id)}"><span>${esc(w.status === 'latent' ? 'Latente' : 'Escuchado')}</span><p style="overflow-wrap:anywhere">${esc(w.note)}</p>${w.personName ? `<span>Para ${esc(w.personName)}</span>` : ''}${w.heardByName ? `<span>Escuchado por ${esc(w.heardByName)}</span>` : ''}${jump(w.x, w.y, `Ver mensaje (${number(w.x)}, ${number(w.y)})`)}</article>`).join('')),
  'Estados del registro de mensajes recibido; incluye activos y recientes, no el historial completo.');
}

function life(world: WorldView, directory: WorldDirectoryResponse | null | undefined, nivel: Nivel | null, extras: ExtrasMundo = {}): string {
  const s = world.stats;
  if (!s && nivel !== null && nivel >= 2) {
    const cantidad = world.people.length;
    const habitantes = nivel === 2 ? ` En esta vista: ${number(cantidad)} ${cantidad === 1 ? 'habitante' : 'habitantes'}.` : '';
    return note(`Este nivel de la grabación omite el censo global y las estadísticas de vida.${habitantes}`);
  }
  const census = s?.census, summary = summarizeMundo(world, directory);
  const generationScope = s?.generations ? 'censo' : directory ? 'directorio' : 'en vista';
  const generations = s?.generations
    ? Object.entries(s.generations).filter(([, n]) => n > 0).map(([g]) => Number(g)).filter(finite)
    : directory ? directory.people.map(p => p.generation).filter(finite)
      : world.people.map(p => p.genome?.generation).filter(finite);
  const maxGeneration = generations.length ? generations.reduce((a, b) => Math.max(a, b)) : undefined;
  const populationScope = s?.population !== undefined ? 'Censo global.' : directory ? 'Directorio global recibido.' : 'Vivos: solo habitantes en vista; censo global no recibido.';
  const causes = new Map([['starvation', 'Falta de alimento'], ['dehydration', 'Falta de agua'], ['exposure', 'Exposición'], ['senescence', 'Vejez']]);
  const censusHtml = section('Censo y vitalidad global', cards([
    ['Vivos', number(summary.livingCount)], ['S/I protegidos', number(census?.protectedCount)], ['Vecinos', number(census?.neighbors)],
    ['Jóvenes', number(census?.lifeStage.juvenile)], ['Adultos', number(census?.lifeStage.adult)], ['Mayores', number(census?.lifeStage.senescent)],
    ['Sin etapa registrada', number(census?.lifeStage.unknown)], ['Nacimientos', number(s?.totals.births)], ['Muertes', number(world.demography?.deaths)],
    [`Generación más alta · ${generationScope}`, number(maxGeneration)], ['Diversidad · conducta', percentage(s?.diversidad?.conducta)],
    ['Diversidad · oficios', percentage(s?.diversidad?.oficios)], ['Diversidad · total', percentage(s?.diversidad?.total)],
    ['Energía media', percentage(s?.meanEnergy)], ['Hambre media', percentage(s?.meanHunger)], ['Sed media', percentage(s?.meanThirst)], ['Cansancio medio', percentage(s?.meanFatigue)],
  ]) + (world.demography ? section('Principales causas de muerte', bars(Object.entries(world.demography.causes).sort((a, b) => b[1] - a[1]).map(([cause, n]) => [causes.get(cause) ?? cause, n]))) : ''), populationScope);

  const animals = world.animals, morphological = animals?.filter(a => a.morphology) ?? [];
  const species = [...new Set(morphological.map(a => a.species))];
  const labels: Record<string, string> = { hare: 'Liebres', deer: 'Venados', boar: 'Jabalíes', fish: 'Peces', wolf: 'Lobos', fox: 'Zorros' };
  const morphology = grid(species.map(sp => {
    const samples = morphological.filter(a => a.species === sp);
    const mean = (k: 'coat' | 'size' | 'defense' | 'caution') => {
      const ns = samples.map(a => a.morphology?.[k]).filter(finite);
      return ns.length ? sum(ns) / ns.length : undefined;
    };
    return `<article class="stat-card"><span>${esc(labels[sp] ?? sp)} · ${esc(number(samples.length))} con morfología</span>${facts([
      ['Pelaje medio', percentage(mean('coat'))], ['Talla media', percentage(mean('size'))], ['Defensa media', percentage(mean('defense'))], ['Cautela media', percentage(mean('caution'))],
    ])}</article>`;
  }).join(''));
  const animalHtml = section('Evolución morfológica y domesticación emergente',
    (morphological.length ? morphology : note('Todavía no llegaron animales con morfología a esta vista.')) + facts([
      ['Habituados / mansos en vista (≥ 0,45)', number(animals && animals.every(a => finite(a.habituation)) ? summary.tameCount : undefined)],
      ['Cuidados no letales en vista', number(measuredSum(animals?.map(a => a.tends)))],
      ['Caza humana acumulada', number(s?.animalDynamics?.humanHunts)], ['Depredaciones acumuladas', number(s?.animalDynamics?.predations)],
    ]), 'Morfología: medias por especie de los individuos recibidos. Habituación y cuidados: solo los datos de la cámara actual.');

  const whisperHtml = whisperSection(extras.whispers !== undefined ? extras.whispers : world.whispers ?? null, extras.whispersAusencia, extras);
  return censusHtml + animalHtml + whisperHtml;
}

function land(world: WorldView, directory: WorldDirectoryResponse | null | undefined, nivel: Nivel | null): string {
  const s = world.stats;
  const sinEstadisticas = !s && nivel !== null && nivel >= 2;
  const visible = new Map(world.structures?.map(v => [v.id, v]));
  const structures = directory?.structures.map(v => ({ ...v, workshop: (visible.get(v.id)?.synergy?.workshopBonus ?? 0) > 0 })) ?? world.structures?.map(v => ({
    id: v.id, name: v.name, x: v.x, y: v.y, cells: v.cells?.length ?? (v.footprint ? v.footprint.width * v.footprint.height : undefined),
    kilnTier: v.synergy?.kilnTier, tint: v.materialProfile?.tint, condition: v.condition,
    workshop: (v.synergy?.workshopBonus ?? 0) > 0,
  }));
  const top = structures?.filter(v => (v.cells ?? 0) > 1 || v.workshop)
    .sort((a, b) => (b.cells ?? 0) - (a.cells ?? 0)).slice(0, 12);
  // V34: `pavedTiles` y `synergyLinks` no existen en V23; un campo que el servidor no envía no se dibuja como «—».
  const infraestructura: [string, string][] = [
    ['Senderos', number(s?.trailTiles)], ['Cultivos', number(s?.cultivatedTiles)], ['Salones poliominó', number(s?.polyominoStructures)],
    ['Regiones descubiertas', number(world.discoveredChunks)], ['Regiones activas', number(world.activeChunks)],
  ];
  if (sinEstadisticas) {
    infraestructura.push(['Obras en vista', number(world.structures?.length)]);
  }
  const enRiesgo = (world.structures ?? []).filter(v => finite(v.condition) && v.condition < 0.3)
    .sort((a, b) => a.condition - b.condition).slice(0, 12);
  const datosInfra = infraestructura.filter(([, valor]) => valor !== '—');
  const aviso = sinEstadisticas ? note('Este nivel de la grabación omite las estadísticas de suelo, agua y cultivos.') : '';
  // V34: una medida que el servidor no envió no se dibuja como «—».
  const hidrologia = ([
    ['Agua dulce', number(s?.freshWater, 2)], ['Distancia media al agua potable', s?.distanciaMediaAgua === -1 ? 'Sin fuente potable en las celdas cargadas' : finite(s?.distanciaMediaAgua) ? `${number(s.distanciaMediaAgua, 2)} celdas` : '—'],
    ['Regiones sin agua', percentage(s?.regionesSinAgua)], ['Celdas con comida', percentage(s?.fraccionCeldasConComida)], ['Gini de recursos por región', number(s?.giniRecursosPorRegion, 3)],
  ] as [string, string][]).filter(([, valor]) => valor !== '—');
  return aviso + (datosInfra.length ? section('Infraestructura y conectividad', cards(datosInfra), 'Infraestructura: regiones activas. Regiones descubiertas: territorio acumulado.') : '')
    + section('Obras en riesgo', enRiesgo.length ? grid(enRiesgo.map(v =>
      `<article class="stat-card" data-obra-riesgo="${esc(v.id)}"><header style="overflow-wrap:anywhere">${esc(v.name)}</header>${facts([
        ['Condición', percentage(v.condition)], ['Lugar', `${number(v.x)}, ${number(v.y)}`],
      ])}${jump(v.x, v.y)}</article>`).join('')) : note('Ninguna obra recibida está por debajo del 30 % de condición.'),
    'Obras recibidas con condition < 0,3, de peor a mejor estado.')
    + (sinEstadisticas || !hidrologia.length ? '' : section('Hidrología y desigualdad espacial', facts(hidrologia), 'Mediciones de regiones activas; la que el servidor no envió no se dibuja.'))
    + (sinEstadisticas && !top?.length ? '' : section('Catálogo de grandes obras', top?.length ? grid(top.map(v =>
      `<article class="stat-card" data-structure="${esc(v.id)}"><header style="overflow-wrap:anywhere">${swatch(v.tint)}${esc(v.name)}</header>${facts([
        ['Celdas', number(v.cells)], ['Condición', percentage(v.condition)],
      ])}${jump(v.x, v.y)}</article>`).join('')) : note(structures ? 'No hay grandes obras identificables en los datos recibidos.' : 'Catálogo de obras no recibido.'),
    directory ? 'Hasta 12 obras del directorio global, ordenadas por celdas.' : 'Hasta 12 obras en vista, ordenadas por celdas.'));
}

/** Pluraliza con la cifra ya redondeada: 2401 pasos se leen «1 día», no «1 días». */
const ageLabel = (ticks: number): string => {
  const days = number(ticks / DEMOGRAPHY_TICKS_PER_DAY, 2);
  return `${days} ${days === '1' ? 'día' : 'días'}`;
};

function communities(world: WorldView, directory: WorldDirectoryResponse | null | undefined, personasParciales: boolean): string {
  const local = new Map(world.communities?.map(c => [c.id, c]));
  const rows = directory ? directory.communities.map(c => ({ ...c, culture: local.get(c.id)?.culture, formedAt: local.get(c.id)?.formedAt })) : world.communities?.map(c => ({ ...c, memberCount: c.memberCount ?? c.members.length }));
  const ranked = rows ? [...rows].sort((a, b) => b.memberCount - a.memberCount) : [];
  const roster = directory?.people ?? (personasParciales ? undefined : world.people);
  const unaffiliated = roster?.every(p => p.communityId !== undefined) ? roster.filter(p => p.communityId === null).length : undefined;
  const axes: readonly [keyof CommunityView['culture'], string][] = [['sharing', 'Compartir'], ['stewardship', 'Cuidado'], ['openness', 'Apertura']];
  return section('Asentamientos y clanes', cards([
    ['Asentamientos globales', number(world.settlementCount)], ['Comunidades recibidas', number(rows?.length)],
    [`Sin comunidad · ${directory ? 'directorio global' : 'en vista'}`, number(unaffiliated)],
    ['Cooperaciones agregadas', number(measuredSum(rows?.map(c => c.cooperation)))], ['Disputas agregadas', number(measuredSum(rows?.map(c => c.disputes)))],
  ]), directory ? 'Resumen del directorio global recibido.' : 'Comunidades recibidas; habitantes sin comunidad: solo cámara actual.')
    + section('Tabla comparativa de asentamientos y clanes', rows ? ranked.length ? grid(ranked.map((c, index) => {
      const cultural = axes.map(([k, label]) => ({ label, n: c.culture?.[k] })).filter((v): v is { label: string; n: number } => finite(v.n));
      const max = cultural.reduce((m, v) => Math.max(m, v.n), -Infinity);
      const dominant = cultural.filter(v => v.n === max).map(v => `${v.label} (${percentage(v.n)})`).join(' · ') || '—';
      const elapsed = (directory?.tick ?? world.tick) - (c.formedAt ?? NaN);
      return `<article class="stat-card" data-community="${esc(c.id)}"><header style="overflow-wrap:anywhere">${swatch(c.color)}${esc(index + 1)}. ${esc(c.name)}</header>${facts([
        ['Miembros', number(c.memberCount)], ['Edad', finite(elapsed) && elapsed >= 0 ? ageLabel(elapsed) : '—'],
        ['Eje cultural dominante', dominant, max === 0], ['Cooperaciones', number(c.cooperation)], ['Disputas', number(c.disputes)],
        ['Cooperación / disputa', finite(c.cooperation) && finite(c.disputes) && c.disputes > 0 ? number(c.cooperation / c.disputes, 3) : '—'],
      ])}${jump(c.x, c.y)}</article>`;
    }).join(''), true) : note('No hay comunidades en el registro recibido.') : note('Comunidades no recibidas.'),
    'Orden por miembros totales; cultura y fundación solo cuando fueron recibidas. Con cero disputas el cociente no está definido.');
}

/** Oficios (V34): solo lo que V23 mide. La química algebraica, el catálogo `technology.dynamics` y la organización heredada ya no existen en
 * el mundo; el agregado de técnica de mundo entero y las fichas de cámara los dibuja `tecnica-grabada.ts`. Aquí van lo que ese módulo
 * no trae: el reparto de recetas por generación y los oficios emergentes de quienes están en cámara. */
function technology(world: WorldView): string {
  const tm = world.tecnicaMundo;
  const focuses = new Map<string, number>();
  for (const p of world.people) if (p.craftFocus) focuses.set(p.craftFocus, (focuses.get(p.craftFocus) ?? 0) + 1);
  const topFocuses = [...focuses].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, 8);
  const crafts = grid(topFocuses.map(([focus, count]) => `<article class="stat-card"><span style="overflow-wrap:anywhere">${esc(focus)}</span><strong>${esc(number(count))}</strong>${world.people.filter(p => p.craftFocus === focus).slice(0, 4).map(p => jump(p.x, p.y, p.name)).join('')}</article>`).join(''));
  const generaciones = tm && tm.porGeneracion.length
    ? section('Recetas distintas por generación', `<div data-fuente="world.tecnicaMundo.porGeneracion">${bars(tm.porGeneracion.map(([g, n]) => [`Generación ${number(g)}`, n]), 'recetas', 0)}</div>`,
      `Mundo entero, medido en el paso ${number(tm.tick)}: cuántas recetas distintas de cada generación recuerda alguien vivo.`) : '';
  const oficios = section('Oficios emergentes en esta cámara', topFocuses.length ? crafts : note('No llegaron oficios emergentes en los habitantes de esta vista.'),
    'Oficio dominante (craftFocus) de los habitantes en cámara; los de fuera de vista no se cuentan.');
  return generaciones + oficios;
}

/** HTML de la pestaña pedida. `materia` y `performance` devuelven vacío: esas medidas se pintan en sus paneles. */
export function renderMundoDeepStats(world: WorldView, tab: MundoTab, directory?: WorldDirectoryResponse | null, nivel: Nivel | null = null, extras: ExtrasMundo = {}): string {
  const personasParciales = nivel !== null && nivel >= 3;
  switch (tab) {
    case 'life': return life(world, directory, nivel, extras);
    case 'land': return land(world, directory, nivel);
    case 'communities': return communities(world, directory, personasParciales);
    case 'technology': return technology(world);
    case 'materia': return '';
    // V34: «Motor y paralelismo de hardware» y el desglose de 13 fases salieron de aquí: cada medida vive una sola vez, en Rendimiento.
    case 'performance': return '';
  }
}
