import type { ChronicleEvent } from '../shared/types.js';
import type { World } from './mundo/tipos.js';
import type { Registro } from './motor/contratos.js';
import { MAX_BYTES_REGISTRO } from './motor/registro.js';
import { crearSAB, crecerSAB } from './soa/arena.js';

type Suceso = Omit<ChronicleEvent, 'id' | 'tick'>;
type Portadores = Map<number, number>;

/** Lo que se conserva de una receta de lotes para reconocerla por su función cuando nadie la porta ya. */
export interface PerfilReceta { vector: number[]; generacion: number; padres: number[] }

export interface ParteCulturaLotes {
  cambios: [id: number, diferencia: number][];
  recuperaciones: [id: number, suceso: Suceso][];
  /** Perfil de las recetas que este dueño ve portar por primera vez (opcional: partes de antes no lo traen). */
  perfiles?: [id: number, perfil: PerfilReceta][];
}

const BYTES = Float64Array.BYTES_PER_ELEMENT;
/** Una celda por id. Cero indica ausencia y −1 una pérdida observada. */
export const compartirCulturaLotes = () => crearSAB(0, MAX_BYTES_REGISTRO);

const culturas = new WeakMap<Registro, CulturaLotes>();
export const culturaLotesDe = (registro: Registro) => culturas.get(registro);

function censar(personas: World['people'], portadores: Portadores, perfiles?: Map<number, PerfilReceta>): void {
  portadores.clear();
  perfiles?.clear();
  for (const p of personas) {
    const tecnica = p.technology.tecnica;
    if (!tecnica || p.demography.deathCause !== null) continue;
    for (const r of tecnica.recetas) {
      portadores.set(r.id, (portadores.get(r.id) ?? 0) + 1);
      if (perfiles && !perfiles.has(r.id)) perfiles.set(r.id, { vector: [...r.vector], generacion: r.generacion, padres: [...r.padres] });
    }
  }
}

/**
 * Un censo por dueño al final del paso, antes de emigrar. En la barrera se suman diferencias:
 * una persona que cambia de dueño deja −1 en el anterior y +1 en el nuevo.
 * Al cargar se reconstruye desde las pérdidas guardadas y las memorias vivas del corte.
 */
export class CulturaLotes {
  readonly #publicada: Float64Array<SharedArrayBuffer> | number[];
  #previos: Portadores = new Map();
  #actuales: Portadores = new Map();
  readonly #recuperaciones = new Map<number, Suceso>();
  #pendiente?: ParteCulturaLotes;
  /** Perfil de las recetas portadas (a la espera de una pérdida) y de las perdidas, solo en memoria: el guardado no lo
   * lleva (`World` no tiene dónde), así que tras recargar las perdidas sin perfil solo se redescubren por bytes exactos. */
  readonly #perfiles = new Map<number, PerfilReceta>();
  readonly #perdidos = new Map<number, PerfilReceta>();
  readonly #vistos = new Map<number, PerfilReceta>();

  constructor(registro: Registro, compartida?: SharedArrayBuffer) {
    this.#publicada = compartida ? new Float64Array(compartida) : [];
    culturas.set(registro, this);
  }

  iniciarLocal(mundo: World): void {
    if (Array.isArray(this.#publicada)) this.iniciarMundo(mundo);
    censar(mundo.people, this.#previos, this.#vistos);
  }

  iniciarMundo(mundo: World): void {
    this.#publicada.fill(0);
    const portadores: Portadores = new Map();
    this.#perfiles.clear();
    this.#perdidos.clear();
    censar(mundo.people, portadores, this.#perfiles);
    const perdidas = mundo.recetasLotesPerdidas ??= {};
    for (const id of Object.keys(perdidas).map(Number)) {
      // Una época con la ley desactivada puede cargar el saber por otras vías.
      if (portadores.has(id)) delete perdidas[id];
      else this.#publicar(id, -1);
    }
    for (const [id, cuenta] of portadores) this.#publicar(id, cuenta);
    mundo.totals.recetasPerdidas ??= 0;
    mundo.totals.recetasRedescubiertas ??= 0;
  }

  perdida(id: number): boolean {
    return this.#publicada[id] === -1;
  }

  /** Recetas perdidas de las que se conoce el perfil, en orden de id (determinista). */
  perdidasConPerfil(): [id: number, perfil: PerfilReceta][] {
    return [...this.#perdidos].filter(([id]) => this.perdida(id)).sort((a, b) => a[0] - b[0]);
  }

  recuperar(id: number, suceso: Suceso): void {
    if (!this.#recuperaciones.has(id)) this.#recuperaciones.set(id, suceso);
  }

  medir(mundo: World, emitir: (suceso: Suceso) => void): void {
    const parte = this.#parte(mundo.people);
    if (Array.isArray(this.#publicada)) this.cerrar(mundo, parte ? [parte] : [], emitir);
    else this.#pendiente = parte;
  }

  tomarParte(): ParteCulturaLotes | undefined {
    const parte = this.#pendiente;
    this.#pendiente = undefined;
    return parte;
  }

  #parte(personas: World['people']): ParteCulturaLotes | undefined {
    censar(personas, this.#actuales, this.#vistos);
    const cambios: ParteCulturaLotes['cambios'] = [];
    const perfiles: [number, PerfilReceta][] = [];
    for (const [id, previo] of this.#previos) {
      const diferencia = (this.#actuales.get(id) ?? 0) - previo;
      if (diferencia) cambios.push([id, diferencia]);
    }
    for (const [id, cuenta] of this.#actuales) if (!this.#previos.has(id)) {
      cambios.push([id, cuenta]);
      const perfil = this.#vistos.get(id);
      if (perfil) perfiles.push([id, perfil]);
    }
    [this.#actuales, this.#previos] = [this.#previos, this.#actuales];
    if (!cambios.length && !this.#recuperaciones.size) return;
    const recuperaciones = [...this.#recuperaciones];
    this.#recuperaciones.clear();
    return { cambios, recuperaciones, perfiles };
  }

  cerrar(mundo: World, partes: readonly ParteCulturaLotes[], emitir: (suceso: Suceso) => void): void {
    if (!partes.length) return;
    const cambios = new Map<number, number>(), recuperaciones = new Map<number, Suceso>();
    for (const parte of partes) {
      for (const [id, diferencia] of parte.cambios) cambios.set(id, (cambios.get(id) ?? 0) + diferencia);
      for (const [id, suceso] of parte.recuperaciones) if (!recuperaciones.has(id)) recuperaciones.set(id, suceso);
      for (const [id, perfil] of parte.perfiles ?? []) if (!this.#perfiles.has(id)) this.#perfiles.set(id, perfil);
    }
    for (const [id, diferencia] of cambios) {
      if (!diferencia) continue;
      const perdida = this.perdida(id);
      const despues = Math.max(0, this.#publicada[id] ?? 0) + diferencia;
      if (despues < 0) throw new Error(`Censo de portadores incoherente para la receta ${id}.`);
      this.#publicar(id, despues === 0 ? -1 : despues);
      if (despues === 0) {
        mundo.recetasLotesPerdidas![id] = true;
        const perfil = this.#perfiles.get(id);
        if (perfil) this.#perdidos.set(id, perfil);
        this.#perfiles.delete(id);
        mundo.totals.recetasPerdidas!++;
        emitir({ kind: 'memory', actors: [], source: 'simulation', text: `Se perdió la receta n.º ${id}.`,
          cause: 'Ya no queda ninguna persona viva que recuerde el procedimiento.' });
      } else if (perdida) {
        delete mundo.recetasLotesPerdidas![id];
        this.#perdidos.delete(id);
        const suceso = recuperaciones.get(id);
        if (suceso) {
          mundo.totals.recetasRedescubiertas!++;
          emitir(suceso);
        }
      }
    }
  }

  #publicar(id: number, cuenta: number): void {
    if (!Array.isArray(this.#publicada) && id >= this.#publicada.length) {
      const buffer = this.#publicada.buffer;
      crecerSAB(buffer, Math.min(buffer.maxByteLength, Math.max((id + 1) * BYTES, 2 * buffer.byteLength)));
    }
    this.#publicada[id] = cuenta;
  }
}
