/**
 * Huellas que este navegador recibió, cortadas al tick del fotograma que se está viendo.
 * Los enlaces muestran el nombre de la persona; nunca un id interno.
 */
import type { ChronicleEvent, WorldView } from '../shared/types.js';
import { momento } from './cronica.js';
import { enClaro } from './textos.js';
import { esc, icon } from './ui-catalog.js';
import { nombreConocido } from './vistos.js';

/** La memoria de la visita puede contener episodios posteriores al fotograma elegido. */
export function evidenceAtTick<T extends { tick: number }>(events: readonly T[], tick: number): T[] {
  return events.filter(event => event.tick <= tick);
}

/** Reutiliza el corte hasta que cambien los episodios o el reloj cruce uno de ellos. */
export class EvidenceTimeline<T extends { tick: number }> {
  private ordered: readonly T[] = [];
  private revision = 0;
  private count = -1;
  private visible: T[] = [];
  setEvents(ordered: readonly T[]): void {
    this.ordered = ordered;
    this.revision++;
    this.count = -1;
  }
  /** Corte visible hasta `tick` y una clave `revisión:cantidad` que solo cambia si el corte cambia. */
  at(tick: number): { events: readonly T[]; key: string } {
    let lo = 0, hi = this.ordered.length;
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      if (this.ordered[mid]!.tick <= tick) lo = mid + 1;
      else hi = mid;
    }
    if (lo !== this.count) { this.count = lo; this.visible = this.ordered.slice(0, lo); }
    return { events: this.visible, key: `${this.revision}:${lo}` };
  }
}

/** Enlace a una persona. En cuadro: su nombre. Fuera de la cámara: «Olmo · fuera de esta vista · Ir»,
 * que busca su posición; si murió hace poco, «Olmo · murió», que abre su despedida. Nunca un id interno. */
export function personLink(world: WorldView, id: string): string {
  const person = world.people.find(person => person.id === id);
  if (person) return `<button class="entity-link" data-person-link="${esc(id)}">${esc(person.name)}</button>`;
  const dead = world.demography?.recent.find(entry => entry.id === id);
  if (dead) return `<button class="entity-link is-absent" data-person-link="${esc(id)}" aria-label="${esc(dead.name)}, murió: ver su despedida">${esc(dead.name)} · murió</button>`;
  const name = nombreConocido(id, world);
  return `<button class="entity-link is-absent" data-person-link="${esc(id)}" aria-label="Ir a ${esc(name ?? 'una persona')} (fuera de esta vista)">${esc(name ?? 'Alguien')} · fuera de esta vista · Ir</button>`;
}

/** «Qué está ocurriendo» y «Huellas de esta vida». Lee el búfer de esta visita (`received`), no solo
 * los 40 episodios del último estado. */
export function recentEvidence(world: WorldView, personId?: string, received: readonly ChronicleEvent[] = world.events): string {
  const events = evidenceAtTick(received, world.tick).filter(event => !personId || event.actors.includes(personId)).sort((a, b) => a.tick - b.tick).slice(-4).reverse();
  const opening = personId ? '<section class="recent-evidence"><h3 class="section-title">Huellas de esta vida</h3>' : `<details class="recent-evidence" data-detail="world-events"><summary>Qué está ocurriendo <span>${events.length} episodios recientes</span></summary>`;
  return `${opening}<p class="stats-note">Episodios recibidos, con su causa registrada.</p>${events.length ? events.map(event => `<article data-event-id="${esc(event.id)}"><span class="experience-tick">${esc(momento(event.tick).toLocaleUpperCase('es'))} · ${event.source === 'sample' ? 'PRUEBA' : event.source === 'approved' ? 'APROBADO' : 'SIMULACIÓN'}</span><p>${esc(enClaro(event.text, { world }))}</p><small><strong>Qué influyó:</strong> ${esc(enClaro(event.cause, { world }))}</small><div class="evidence-links">${event.actors.slice(0,4).map(id=>personLink(world,id)).join('')}${event.x !== undefined && event.y !== undefined ? `<button class="entity-link" data-place-x="${esc(event.x)}" data-place-y="${esc(event.y)}">Ver lugar ${icon.arrow}</button>` : ''}</div></article>`).join('') : '<p class="stats-empty">No hay episodios de esta selección entre los que recibió este navegador.</p>'}${personId ? '</section>' : '</details>'}`;
}
