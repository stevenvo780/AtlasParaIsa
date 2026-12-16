/**
 * Panel Oficios: HTML de contadores del mundo, técnica global, fichas de esta cámara,
 * actividad practicada y reacciones. Cada bloque declara su alcance y la fuente del dato.
 */
import type { Nivel } from '../shared/cinta.js';
import type { RecetaVisible } from '../shared/tecnica-visible.js';
import type { WorldView } from '../shared/types.js';
import { statCard } from './charts.js';
import { datoAusente, fichaReaccion } from './inspector-view.js';
import { tieneRecetas } from './telemetry-hud.js';
import { actions, cifraConResolucion, esc, number, porcentajeConResolucion, porcentajeMarcado } from './ui-catalog.js';
import { notaDiversidadOficios } from './technology-art.js';

/** Una medida con la ruta de su dato (`data-fuente`); `cero` marca un contador que puede valer 0 en un mundo sano. */
function medida(label: string, value: string, note: string, fuente: string, opciones: { vivo?: boolean; cero?: boolean } = {}): string {
  return `<article class="stat-card" data-fuente="${esc(fuente)}"${opciones.vivo ? ' data-vivo="true"' : ''}${opciones.cero ? ' data-cero-legitimo="true"' : ''}><span>${esc(label)}</span><strong>${esc(value)}</strong><small>${esc(note)}</small></article>`;
}
const esCero = (n: number): boolean => n === 0;

/**
 * Panel Oficios en tres bloques siempre visibles y etiquetados por alcance:
 * (1) mundo entero desde `stats`, (2) técnica V23 global desde `tecnicaMundo`, (3) esta cámara desde las fichas recibidas.
 * Ningún bloque sustituye a otro; lo que no llegó se dice con su causa, nunca como un 0 pelado.
 */
export function tecnicaGrabada(world: WorldView, nivel: Nivel | null, esperaCinta = false): string {
  const recetas = new Map<number, RecetaVisible>();
  let fichas = 0, habitantesConRecetas = 0, procesos = 0;
  for (const persona of world.people) {
    const tecnica = persona.tecnicaVista;
    if (!tecnica) continue;
    fichas++;
    if (tieneRecetas(tecnica)) habitantesConRecetas++;
    if (tecnica.proceso) procesos++;
    for (const receta of tecnica.recetas) {
      const previa = recetas.get(receta.id);
      if (!previa || (!previa.pasos && receta.pasos) || (!!previa.pasos === !!receta.pasos && receta.usada > previa.usada)) {
        recetas.set(receta.id, receta);
      }
    }
  }
  const resumida = nivel !== null && nivel > 0;
  const totals = world.stats?.totals;
  const ruins = world.stats?.inventionDynamics?.ruins;
  const diversidad = world.stats?.diversidad?.oficios;
  const bloqueMundo = `<section class="stats-section" data-oficios-alcance="mundo"><h3>Oficios · mundo entero</h3>${totals
    ? `<div class="stats-grid">${statCard('Trueques', number(totals.trade), 'Acumulado del mundo')}
      ${statCard('Ayuda en obras y cacerías', number(totals.constructionHelp), 'Contador histórico mixto del mundo')}
      ${statCard('Cazas', number(totals.hunts), 'Acumulado del mundo')}
      ${statCard('Cultivos', number(totals.cultivations), 'Acumulado del mundo')}
      ${statCard('Cooperaciones', number(totals.cooperation), 'Acumulado del mundo')}
      ${ruins === undefined ? '' : statCard('Transiciones a ruina', number(ruins), 'Pérdidas de cobertura portante acumuladas')}
      ${diversidad !== undefined && Number.isFinite(diversidad) ? medida('Diversidad de oficios', cifraConResolucion(diversidad * 100, 0, '%'), notaDiversidadOficios(world.stats, world.performance?.conducta), 'world.stats.diversidad.oficios', { vivo: true, cero: esCero(diversidad) }) : ''}</div>
      <p class="stats-note">Alcance: todo el mundo (contadores acumulados del motor), no esta cámara.</p>`
    : `<p class="stats-empty">${datoAusente('no-grabado', 'Los contadores del mundo')}</p>`}</section>`;

  const tm = world.tecnicaMundo;
  const cultura = tm?.perdidas !== undefined && tm.redescubrimientos !== undefined
    ? `<div class="stats-grid" data-cultura-lotes>
      ${medida('Recetas perdidas', number(tm.perdidas), 'Veces que la receta se quedó sin portadores vivos', 'world.tecnicaMundo.perdidas', { cero: esCero(tm.perdidas) })}
      ${medida('Recetas redescubiertas', number(tm.redescubrimientos), 'Recuperadas al repetir su proceso material', 'world.tecnicaMundo.redescubrimientos', { cero: esCero(tm.redescubrimientos) })}</div>`
    : '';
  const bloqueGlobal = `<section class="stats-section" data-oficios-alcance="tecnica-global"><h3>Técnica V23 · mundo entero</h3>${tm
    ? `<div class="stats-grid">${medida('Recetas distintas recordadas', number(tm.recetasRecordadas), 'En todo el mundo', 'world.tecnicaMundo.recetasRecordadas', { vivo: true, cero: esCero(tm.recetasRecordadas) })}
      ${medida('Personas con recetas', number(tm.conRecetas), 'En todo el mundo', 'world.tecnicaMundo.conRecetas', { vivo: true, cero: esCero(tm.conRecetas) })}
      ${medida('Procesos en curso', number(tm.procesosEnCurso), 'En todo el mundo', 'world.tecnicaMundo.procesosEnCurso', { vivo: true, cero: esCero(tm.procesosEnCurso) })}
      ${medida('Intentos', number(tm.intentos), 'Acumulado de las personas vivas', 'world.tecnicaMundo.intentos', { vivo: true, cero: esCero(tm.intentos) })}</div>
      <p class="stats-note">Alcance: mundo entero, medido en el paso ${number(tm.tick)} (cadencia de 200 pasos)${tm.porGeneracion.length ? ` · por generación: ${tm.porGeneracion.map(([g, n]) => `G${number(g)}: ${number(n)}`).join(' · ')}` : ''}.</p>`
    : `<p class="stats-empty">${datoAusente('no-grabado', 'El agregado global de técnica')}</p>`}${cultura}</section>`;

  const evidencia = fichas
    ? `<p class="stats-note">Alcance: esta cámara. La cámara muestra ${number(fichas)} fichas de técnica; las cifras de este bloque son solo de esas fichas.</p>
      <div class="stats-grid">${medida('Habitantes con recetas', number(habitantesConRecetas), 'En esta cámara', 'world.people.tecnicaVista.recetas', { cero: esCero(habitantesConRecetas) })}
      ${medida('Recetas distintas', number(recetas.size), 'En esta cámara', 'world.people.tecnicaVista.recetas', { cero: esCero(recetas.size) })}
      ${medida('Procesos en curso', number(procesos), 'En esta cámara', 'world.people.tecnicaVista.proceso', { cero: esCero(procesos) })}</div>`
    : `<p class="stats-empty" data-tecnica-ausente>${datoAusente(resumida ? 'nivel-resumido' : esperaCinta ? 'no-grabado' : 'fuera-de-camara', 'Las fichas de técnica de esta cámara')}</p>`;
  const recientes = Array.from(recetas.values()).sort((a, b) => b.usada - a.usada || a.id - b.id).slice(0, 12);
  const lista = recientes.length ? `<h4>Recetas de uso reciente en esta cámara</h4>${recientes.map(receta => {
    const pasos = receta.pasos?.length
      ? `<ol>${receta.pasos.map(paso => `<li>${esc(paso.texto)}</li>`).join('')}</ol>`
      : '<p class="stats-note">Este registro carece de pasos del procedimiento.</p>';
    return `<details class="person-detail" data-receta-grabada="${esc(receta.id)}"><summary>Receta n.º ${number(receta.id)} · último uso en el paso ${number(receta.usada)}</summary>${pasos}</details>`;
  }).join('')}` : '';
  const bloqueCamara = `<section class="stats-section" data-tecnica-grabada data-oficios-alcance="camara"><h3>Técnica sobre lotes · en esta cámara</h3>${evidencia}${lista}</section>`;

  const reacciones = world.reacciones ?? (world.reaccionObservada ? [world.reaccionObservada] : []);
  const bloqueReacciones = reacciones.length
    ? `<section class="stats-section" data-reacciones><h3>Últimas reacciones observadas</h3>${reacciones.slice(0, 8).map(r => fichaReaccion(r, 'mundo')).join('')}</section>` : '';
  const actividad = world.stats?.actividadPracticada;
  const bloqueActividad = actividad && actividad.conActividad > 0
    ? `<section class="stats-section"><h3>Actividad practicada · mundo entero</h3>
      <div class="stats-grid">${statCard('Concentración media', porcentajeConResolucion(actividad.concentracionMedia ?? undefined), '100 % equivale a practicar una sola acción', '', actividad.concentracionMedia === 0)}
      ${statCard('Personas con actividad', number(actividad.conActividad), 'En todo el mundo')}</div>
      <div class="stats-facts">${Object.entries(actividad.reparto).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([accion, cuota]) =>
        `<span>${esc(Object.hasOwn(actions, accion) ? actions[accion as keyof typeof actions] : accion)}<strong>${porcentajeMarcado(cuota)}</strong></span>`).join('')}</div>
      <p class="stats-note">Media de los repartos individuales sin comer, beber ni descansar, medida en el paso ${number(world.stats?.statsTick)}.</p></section>`
    : '';
  return bloqueMundo + bloqueActividad + bloqueGlobal + bloqueCamara + bloqueReacciones;
}
