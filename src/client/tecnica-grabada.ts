import type { Nivel } from '../shared/cinta.js';
import type { RecetaVisible } from '../shared/tecnica-visible.js';
import type { WorldView } from '../shared/types.js';
import { statCard } from './charts.js';
import { datoAusente, fichaReaccion } from './inspector-view.js';
import { tieneRecetas } from './telemetry-hud.js';
import { esc, number } from './ui-catalog.js';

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
  const bloqueMundo = `<section class="stats-section" data-oficios-alcance="mundo"><h3>Oficios · mundo entero</h3>${totals
    ? `<div class="stats-grid">${statCard('Trueques', number(totals.trade), 'Acumulado del mundo')}
      ${statCard('Ayuda en obras', number(totals.constructionHelp), 'Acumulado del mundo · solo obra')}
      ${statCard('Cazas', number(totals.hunts), 'Acumulado del mundo')}
      ${statCard('Cultivos', number(totals.cultivations), 'Acumulado del mundo')}
      ${statCard('Cooperaciones', number(totals.cooperation), 'Acumulado del mundo')}</div>
      <p class="stats-note">Alcance: todo el mundo (contadores acumulados del motor), no esta cámara.</p>`
    : `<p class="stats-empty">${datoAusente(resumida ? 'nivel-resumido' : 'no-grabado', 'Los contadores del mundo')}</p>`}</section>`;

  const tm = world.tecnicaMundo;
  const bloqueGlobal = `<section class="stats-section" data-oficios-alcance="tecnica-global"><h3>Técnica V23 · mundo entero</h3>${tm
    ? `<div class="stats-grid">${statCard('Recetas distintas recordadas', number(tm.recetasRecordadas), 'En todo el mundo')}
      ${statCard('Personas con recetas', number(tm.conRecetas), 'En todo el mundo')}
      ${statCard('Procesos en curso', number(tm.procesosEnCurso), 'En todo el mundo')}
      ${statCard('Intentos', number(tm.intentos), 'Acumulado de las personas vivas')}</div>
      <p class="stats-note">Alcance: mundo entero, medido en el paso ${number(tm.tick)} (cadencia de 200 pasos)${tm.porGeneracion.length ? ` · por generación: ${tm.porGeneracion.map(([g, n]) => `G${number(g)}: ${number(n)}`).join(' · ')}` : ''}.</p>`
    : `<p class="stats-empty">${datoAusente(resumida ? 'nivel-resumido' : world.materia || world.sustancias?.length ? 'no-grabado' : 'ley-apagada', 'El agregado global de técnica')}</p>`}</section>`;

  const evidencia = fichas
    ? `<p class="stats-note">Alcance: esta cámara. La cámara muestra ${number(fichas)} fichas de técnica; las cifras de este bloque son solo de esas fichas.</p>
      <div class="stats-grid">${statCard('Habitantes con recetas', number(habitantesConRecetas), 'En esta cámara')}
      ${statCard('Recetas distintas', number(recetas.size), 'En esta cámara')}
      ${statCard('Procesos en curso', number(procesos), 'En esta cámara')}</div>`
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
  return bloqueMundo + bloqueGlobal + bloqueCamara + bloqueReacciones;
}
