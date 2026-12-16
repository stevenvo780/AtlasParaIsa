/**
 * Pide el L0 exacto de un habitante en un nivel resumido y entrega ese PersonView íntegro.
 * Lo pinta la ficha que ya existe. Aquí solo hay un botón y, si falla o sigue en camino, una nota.
 * La selección y los saltos de la cinta solicitan el detalle cuando existe cobertura.
 */
import type { ChunkReq, ChunkResp, Nivel } from '../shared/cinta.js';
import type { PersonView, WorldView } from '../shared/types.js';
import { extraerDetalleCelda } from '../shared/cinta.js';
import { applyClientTapeDelta, type TapeClientDelta } from '../shared/tape-delta.js';
import { esc } from './ui-catalog.js';

const TOPE_CACHE = 4;
export const ETIQUETA_DETALLE = 'Ver ficha detallada';
export const TEXTO_PAUSA = 'Se pausa la cinta para leer el detalle.';
export const TEXTO_AUSENTE = 'No queda el detalle exacto de este instante.';
export const TEXTO_RED = 'No se pudo leer el detalle.';
export const TEXTO_BUSCANDO = 'Buscando el detalle exacto…';
export const TEXTO_FONDO = 'Esa casilla solo llegó reconstruida desde el fondo: no queda su detalle grabado.';

/** Tramo grabado de un nivel: de `t0` a `t1`, y cuántos fotogramas quedan en él. */
export interface CoberturaNivel { nivel: Nivel; t0: number; t1: number; fotogramas: number }
/** `completa` = la vista ya trae la telemetría que L1 omite. `cabezal` es el tick ya emitido. */
export interface ContextoDetalle {
  id: string; x: number; y: number; tick: number; cabezal: number; epoca: number;
  instancia?: string;
  nivel: Nivel | null; niveles: readonly CoberturaNivel[]; completa: boolean;
  /** Qué se inspecciona en esa celda; persona por defecto (compatibilidad con la ficha existente). */
  kind?: 'person' | 'animal' | 'tile';
}
/** Celda extraída del fotograma, más sustancias, lotes y planos de ese mundo. */
export type DetalleCelda = ReturnType<typeof extraerDetalleCelda> & Pick<WorldView, 'sustancias' | 'lotes' | 'blueprints'>;
export interface PedidoCelda { epoca: number; tick: number; x: number; y: number; instancia?: string;
  /** Identidad y tipo pedidos: el detalle debe ser ESA fauna/obra, no cualquier ocupante de la celda. */
  id?: string; kind?: 'person' | 'animal' | 'tile' }
/** L0 de una celda aceptado, o el motivo por el que el chunk no sirve. */
export type JuicioCelda = { ok: true; detalle: DetalleCelda } | { ok: false; motivo: MotivoRechazo };
/** L0 de una celda para fauna/obra/tesela: lo que el chunk 1×1 trae de esa celda, sin inventar ausentes. */
export function juzgarDetalleCelda(chunk: ChunkResp, pedido: PedidoCelda): JuicioCelda {
  if (chunk.nivel !== 0) return { ok: false, motivo: 'nivel' };
  if (chunk.epoca !== pedido.epoca) return { ok: false, motivo: 'epoca' };
  if (!chunk.baseFrame) return { ok: false, motivo: 'podado' };
  const frame = fotogramaEnTick(chunk.baseFrame, chunk.deltas, pedido.tick);
  if (!frame) return { ok: false, motivo: 'cercano' };
  if (pedido.instancia && frame.instanceId && frame.instanceId !== pedido.instancia) return { ok: false, motivo: 'instancia' };
  const x = Math.floor(pedido.x), y = Math.floor(pedido.y);
  const obra = pedido.kind === 'tile' && pedido.id?.startsWith('obra:') ? pedido.id.slice(5) : undefined;
  const detalle = extraerDetalleCelda(frame, x, y, { animal: pedido.kind === 'animal' ? pedido.id : undefined, obra });
  if (pedido.kind === 'animal' && (!pedido.id || !detalle.animal) || obra !== undefined && !detalle.estructura) {
    return { ok: false, motivo: 'ausente' };
  }
  // La tesela de fondo reconstruido no es una tesela grabada: no vale como detalle L0.
  const teselaGrabada = detalle.tesela && !(frame.teselasFondo ?? []).includes(`${x},${y}`) ? detalle.tesela : undefined;
  if (pedido.kind === 'tile' && obra === undefined && !teselaGrabada) {
    return { ok: false, motivo: detalle.tesela ? 'fondo' : 'ausente' };
  }
  if (!detalle.persona && !detalle.animal && !detalle.estructura && !teselaGrabada) {
    return { ok: false, motivo: detalle.tesela ? 'fondo' : 'ausente' };
  }
  return { ok: true, detalle: { ...detalle, tesela: teselaGrabada, sustancias: frame.sustancias, lotes: frame.lotes, blueprints: frame.blueprints } };
}
/** Persona cuyo L0 se pide: época, tick, id y, si viene, la instancia del mundo. */
export interface PedidoDetalle { epoca: number; tick: number; id: string; instancia?: string }
/** Por qué un chunk no es el detalle exacto pedido. `fondo` es tesela reconstruida, no grabada. */
export type MotivoRechazo = 'cercano' | 'podado' | 'ausente' | 'nivel' | 'epoca' | 'instancia' | 'fondo';
/** L0 de una persona aceptado, o el motivo del rechazo. */
export type JuicioDetalle = { ok: true; persona: PersonView } | { ok: false; motivo: MotivoRechazo };
/** Red, pausa y contexto que inyecta quien monta el botón. Este módulo no los posee. */
export interface DepsDetalle {
  pedir: (req: ChunkReq, signal: AbortSignal) => Promise<ChunkResp>;
  /** `true` solo si estaba en marcha y quedó en pausa. */
  pausar: () => boolean;
  contexto: () => ContextoDetalle | null;
  avisar?: (texto: string) => void;
  /** La ficha visible cambió. No pide la cinta. */
  alCambiar?: () => void;
}

/** Energía y hambre finitas: la telemetría que un nivel resumido omite ya vino en la vista. */
export const personaYaCompleta = (p: Partial<Pick<PersonView, 'energy' | 'hunger'>> | null | undefined): boolean =>
  !!p && Number.isFinite(p.energy) && Number.isFinite(p.hunger);

/** El tick cae en la cobertura L0 y esa cobertura todavía tiene fotogramas. */
export function l0Cubre(niveles: readonly CoberturaNivel[], tick: number): boolean {
  const l0 = niveles.find(n => n.nivel === 0);
  return !!l0 && l0.fotogramas > 0 && tick >= l0.t0 && tick <= l0.t1;
}

/** Una tesela, la de la persona. El lector la incluye con un margen de una casilla. */
export function ventanaMinima(x: number, y: number): { x: number; y: number; w: 1; h: 1 } | null {
  if (!Number.isFinite(x) || !Number.isFinite(y)) return null;
  const cx = Math.floor(x), cy = Math.floor(y);
  if (!Number.isSafeInteger(cx) || !Number.isSafeInteger(cy) || cx < -10_000_000 || cy < -10_000_000 || cx >= 10_000_000 || cy >= 10_000_000) return null;
  return { x: cx, y: cy, w: 1, h: 1 };
}

/** `GET /api/cinta/chunk?n=1&nivel=0&epoca=&t=&w=1&h=1`, por la red que ya usa la cinta. */
export function pedidoChunk(ctx: Pick<ContextoDetalle, 'epoca' | 'tick' | 'x' | 'y'>): ChunkReq | null {
  const v = ventanaMinima(ctx.x, ctx.y);
  if (!v || !Number.isInteger(ctx.epoca) || ctx.epoca < 0 || !Number.isInteger(ctx.tick) || ctx.tick < 0) return null;
  return { n: 1, nivel: 0, epoca: ctx.epoca, t: ctx.tick, x: v.x, y: v.y, w: v.w, h: v.h };
}

/** Hay botón: nivel resumido, cabezal en el tick, cobertura L0 y ventana válida. Una persona ya completa no se pide. */
export const sePuedePedir = (ctx: ContextoDetalle | null): ctx is ContextoDetalle =>
  !!ctx && ctx.nivel !== null && ctx.nivel !== 0 && (ctx.kind !== undefined && ctx.kind !== 'person' ? true : !ctx.completa) && ctx.cabezal === ctx.tick && !!ctx.id && l0Cubre(ctx.niveles, ctx.tick) && !!pedidoChunk(ctx);

/** Clave de caché: instancia, época, tick e id. Si no es persona, también kind y celda. */
export const claveDetalle = (p: PedidoDetalle & Partial<Pick<ContextoDetalle, 'kind' | 'x' | 'y'>>): string => {
  const celda = p.kind && p.kind !== 'person' ? `:${p.kind}:${Math.floor(p.x!)}:${Math.floor(p.y!)}` : '';
  return `${p.instancia ? `${p.instancia}:` : ''}${p.epoca}:${p.tick}:${p.id}${celda}`;
};

/** Tick del `baseFrame`, o la base más los deltas de ese trozo si uno cae en el tick exacto. */
function fotogramaEnTick(base: WorldView, deltas: readonly TapeClientDelta[] | undefined, tick: number): WorldView | null {
  if (!Number.isInteger(base.tick) || base.tick > tick) return null;
  if (base.tick === tick) return base;
  const pasos = [...(deltas ?? [])].filter(d => Number.isInteger(d.tick) && d.tick > base.tick && d.tick <= tick).sort((a, b) => a.tick - b.tick);
  if (pasos.at(-1)?.tick !== tick) return null;
  let frame = base;
  try {
    for (const delta of pasos) {
      if (delta.tick < frame.tick) return null;
      if (delta.tick === frame.tick) continue;
      frame = applyClientTapeDelta(frame, delta).frame;
      if (frame.tick !== delta.tick) return null;
    }
  } catch { return null; }
  return frame.tick === tick ? frame : null;
}

/** Solo L0 de la instancia, época, paso e identidad pedidos. */
export function juzgarL0(chunk: ChunkResp, pedido: PedidoDetalle): JuicioDetalle {
  if (chunk.nivel !== 0) return { ok: false, motivo: 'nivel' };
  if (chunk.epoca !== pedido.epoca) return { ok: false, motivo: 'epoca' };
  if (!chunk.baseFrame) return { ok: false, motivo: 'podado' };
  const frame = fotogramaEnTick(chunk.baseFrame, chunk.deltas, pedido.tick);
  if (!frame) return { ok: false, motivo: 'cercano' };
  if (pedido.instancia && frame.instanceId && frame.instanceId !== pedido.instancia) return { ok: false, motivo: 'instancia' };
  const persona = frame.people?.find(p => p.id === pedido.id);
  if (!persona || persona.id !== pedido.id || !personaYaCompleta(persona)) return { ok: false, motivo: 'ausente' };
  return { ok: true, persona };
}

type Estado = { tipo: 'oculto' } | { tipo: 'ofrecer' | 'pidiendo' | 'listo'; clave: string } | { tipo: 'aviso'; clave: string; texto: string };

function htmlControl(estado: Estado): string {
  if (estado.tipo === 'oculto' || estado.tipo === 'listo') return '';
  const ocupado = estado.tipo === 'pidiendo';
  const boton = `<button type="button" class="button secondary" data-detalle-cinta-ver${ocupado ? ' aria-busy="true" aria-disabled="true"' : ''}>${ETIQUETA_DETALLE}</button>`;
  const nota = estado.tipo === 'pidiendo' ? TEXTO_BUSCANDO : estado.tipo === 'aviso' ? estado.texto : '';
  return boton + (nota ? `<p class="drawer-note" data-detalle-cinta-aviso role="status" aria-live="polite">${esc(nota)}</p>` : '');
}

const esAbort = (error: unknown): boolean => !!error && typeof error === 'object' && (error as { name?: string }).name === 'AbortError';

/**
 * Botón hermano de la tarjeta. `sincronizar` no llama a la red.
 * La persona solo sale si identidad, tick y época siguen siendo los pedidos.
 */
export class DetalleCinta {
  private readonly cache: { clave: string; juicio: JuicioDetalle }[] = [];
  private estado: Estado = { tipo: 'oculto' };
  private vista: { clave: string; persona: PersonView } | null = null;
  private vistaCelda: { clave: string; detalle: DetalleCelda } | null = null;
  /** Detalle de celda guardado solo si el contexto sigue siendo esa misma clave. */
  detalleCeldaSiCoincide(ctx: ContextoDetalle | null): DetalleCelda | null {
    return ctx && this.vistaCelda?.clave === claveDetalle(ctx) ? this.vistaCelda.detalle : null;
  }
  private nodo: HTMLElement | null = null;
  private pintado = '';
  private oculto = true;
  private gen = 0;
  private avisando = false;
  private vuelo: { clave: string; ac: AbortController } | null = null;

  constructor(private readonly deps: DepsDetalle) {}
  get cacheTamano(): number { return this.cache.length; }

  /** PersonView guardada solo si el contexto sigue siendo esa misma clave. */
  personaSiCoincide(ctx: ContextoDetalle | null): PersonView | null {
    return ctx && this.vista?.clave === claveDetalle(ctx) ? this.vista.persona : null;
  }

  /** Sección `#detalle-cinta`, creada delante de `#inhabitant-card` si todavía no está. */
  nodoEn(raiz: ParentNode): HTMLElement {
    let nodo = raiz.querySelector<HTMLElement>('#detalle-cinta');
    if (nodo) return nodo;
    nodo = document.createElement('section');
    nodo.id = 'detalle-cinta';
    nodo.hidden = true;
    const tarjeta = raiz.querySelector('#inhabitant-card');
    if (tarjeta) tarjeta.insertAdjacentElement('beforebegin', nodo);
    else raiz.appendChild(nodo);
    nodo.addEventListener('click', event => {
      const blanco = event.target instanceof Element ? event.target : null;
      const boton = blanco?.closest('[data-detalle-cinta-ver]');
      if (boton && boton.getAttribute('aria-disabled') !== 'true') void this.ver();
    });
    return nodo;
  }

  /** No pide. Si el instante ya no es el de la vista guardada, la suelta. */
  sincronizar(nodo: HTMLElement | null): void {
    this.nodo = nodo;
    const ctx = this.deps.contexto();
    if (!sePuedePedir(ctx)) { this.ocultar(); return; }
    const clave = claveDetalle(ctx);
    if (this.claveEstado() === clave) { this.pintar(); return; }
    this.soltar();
    this.publicar({ tipo: 'ofrecer', clave });
  }

  /** Cerrar, cambiar de pestaña, de selección o de época: no conservar la ficha ni el vuelo. */
  olvidarVista(): void {
    this.soltar();
    const ctx = this.deps.contexto();
    this.publicar(sePuedePedir(ctx) ? { tipo: 'ofrecer', clave: claveDetalle(ctx) } : { tipo: 'oculto' });
  }

  /** Se llama al elegir una persona o al aterrizar tras mover el cabezal. */
  async verSiDisponible(): Promise<void> {
    if (this.estado.tipo === 'ofrecer') await this.ver();
  }

  /** Pausa la reproducción para conservar el instante que se está inspeccionando. */
  async ver(): Promise<void> {
    const ctx = this.deps.contexto();
    if (!sePuedePedir(ctx) || this.vuelo?.clave === claveDetalle(ctx)) return;
    const clave = claveDetalle(ctx), gen = this.gen, req = pedidoChunk(ctx);
    if (!req) return;
    this.abortar();
    if (this.deps.pausar()) this.deps.avisar?.(TEXTO_PAUSA);
    if (gen !== this.gen || !this.sigue(clave)) return;
    const guardado = this.cache.find(e => e.clave === clave)?.juicio;
    if (guardado) { this.aplicar(clave, gen, guardado); return; }
    const ac = new AbortController();
    this.vuelo = { clave, ac };
    this.publicar({ tipo: 'pidiendo', clave });
    try {
      const chunk = await this.deps.pedir(req, ac.signal);
      if (this.vuelo?.ac !== ac) return;
      if (ctx.kind !== undefined && ctx.kind !== 'person') {
        const juicioCelda = juzgarDetalleCelda(chunk, ctx);
        this.vuelo = null;
        if (gen !== this.gen || !this.sigue(clave)) return;
        if (!juicioCelda.ok) { this.vistaCelda = null; this.publicar({ tipo: 'aviso', clave, texto: juicioCelda.motivo === 'fondo' ? TEXTO_FONDO : TEXTO_AUSENTE }); return; }
        this.vistaCelda = { clave, detalle: juicioCelda.detalle };
        this.publicar({ tipo: 'listo', clave });
        this.avisar();
        return;
      }
      const juicio = juzgarL0(chunk, ctx);
      this.vuelo = null;
      this.guardar(clave, juicio);
      this.aplicar(clave, gen, juicio);
    } catch (error) {
      if (this.vuelo?.ac !== ac) return;
      this.vuelo = null;
      if (gen !== this.gen || !this.sigue(clave) || esAbort(error)) return;
      this.vista = null;
      this.publicar({ tipo: 'aviso', clave, texto: TEXTO_RED });
    }
  }

  private claveEstado(): string | null { return this.estado.tipo === 'oculto' ? null : this.estado.clave; }
  private sigue(clave: string): boolean { const ctx = this.deps.contexto(); return sePuedePedir(ctx) && claveDetalle(ctx) === clave; }

  private aplicar(clave: string, gen: number, juicio: JuicioDetalle): void {
    if (gen !== this.gen || !this.sigue(clave)) return;
    if (!juicio.ok) { this.vista = null; this.publicar({ tipo: 'aviso', clave, texto: TEXTO_AUSENTE }); return; }
    this.vista = { clave, persona: juicio.persona };
    this.publicar({ tipo: 'listo', clave });
    this.avisar();
  }

  private ocultar(): void {
    if (!this.vista && !this.vistaCelda && !this.vuelo && this.estado.tipo === 'oculto') { this.pintar(); return; }
    this.soltar();
    this.publicar({ tipo: 'oculto' });
  }

  private soltar(): void {
    const mostraba = this.vista !== null || this.vistaCelda !== null;
    this.vista = null; this.vistaCelda = null;
    this.gen++;
    this.abortar();
    if (mostraba) this.avisar();
  }

  private avisar(): void {
    if (this.avisando) return;
    this.avisando = true;
    try { this.deps.alCambiar?.(); } finally { this.avisando = false; }
  }

  private abortar(): void { const vuelo = this.vuelo; this.vuelo = null; vuelo?.ac.abort(); }

  private guardar(clave: string, juicio: JuicioDetalle): void {
    const i = this.cache.findIndex(e => e.clave === clave);
    if (i >= 0) this.cache.splice(i, 1);
    this.cache.unshift({ clave, juicio });
    this.cache.length = Math.min(this.cache.length, TOPE_CACHE);
  }

  private publicar(estado: Estado): void { this.estado = estado; this.pintar(); }

  private pintar(): void {
    const html = htmlControl(this.estado), hidden = !html, nodo = this.nodo;
    if (!nodo || (this.pintado === html && this.oculto === hidden)) return;
    const activo = nodo.ownerDocument?.activeElement;
    const recuperar = !!activo && nodo.contains(activo);
    this.pintado = html; this.oculto = hidden; nodo.hidden = hidden; nodo.innerHTML = html;
    if (recuperar) {
      const destino = nodo.querySelector<HTMLElement>('[data-detalle-cinta-ver]')
        ?? nodo.parentElement?.querySelector<HTMLElement>('[role="tab"][aria-selected="true"]');
      destino?.focus({ preventScroll: true });
    }
  }
}

/** PersonView del controlador si este contexto es el mismo id, tick y época. */
export function personaDeDetalleExactoParaContexto(cinta: DetalleCinta, ctx: ContextoDetalle | null): PersonView | null {
  return cinta.personaSiCoincide(ctx);
}
