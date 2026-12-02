import type { ChronicleEvent } from '../shared/types.js';
import type { World } from './mundo/tipos.js';
import type { Registro } from './motor/contratos.js';
import { MAX_BYTES_REGISTRO } from './motor/registro.js';
import { crearSAB, crecerSAB } from './soa/arena.js';

type Suceso = Omit<ChronicleEvent, 'id' | 'tick'>;
type Portadores = Map<number, number>;

export interface ParteCulturaLotes {
  cambios: [id: number, diferencia: number][];
  recuperaciones: [id: number, suceso: Suceso][];
}

const BYTES = Float64Array.BYTES_PER_ELEMENT;
/** Una celda por id. Cero indica ausencia y −1 una pérdida observada. */
export const compartirCulturaLotes = () => crearSAB(0, MAX_BYTES_REGISTRO);

const culturas = new WeakMap<Registro, CulturaLotes>();
export const culturaLotesDe = (registro: Registro) => culturas.get(registro);

function censar(personas: World['people'], portadores: Portadores): void {
  portadores.clear();
  for (const p of personas) {
    const tecnica = p.technology.tecnica;
    if (!tecnica || p.demography.deathCause !== null) continue;
    for (const { id } of tecnica.recetas) portadores.set(id, (portadores.get(id) ?? 0) + 1);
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

  constructor(registro: Registro, compartida?: SharedArrayBuffer) {
    this.#publicada = compartida ? new Float64Array(compartida) : [];
    culturas.set(registro, this);
  }

  iniciarLocal(mundo: World): void {
    if (Array.isArray(this.#publicada)) this.iniciarMundo(mundo);
    censar(mundo.people, this.#previos);
  }

  iniciarMundo(mundo: World): void {
    this.#publicada.fill(0);
    const portadores: Portadores = new Map();
    censar(mundo.people, portadores);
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
    censar(personas, this.#actuales);
    const cambios: ParteCulturaLotes['cambios'] = [];
    for (const [id, previo] of this.#previos) {
      const diferencia = (this.#actuales.get(id) ?? 0) - previo;
      if (diferencia) cambios.push([id, diferencia]);
    }
    for (const [id, cuenta] of this.#actuales) if (!this.#previos.has(id)) cambios.push([id, cuenta]);
    [this.#actuales, this.#previos] = [this.#previos, this.#actuales];
    if (!cambios.length && !this.#recuperaciones.size) return;
    const recuperaciones = [...this.#recuperaciones];
    this.#recuperaciones.clear();
    return { cambios, recuperaciones };
  }

  cerrar(mundo: World, partes: readonly ParteCulturaLotes[], emitir: (suceso: Suceso) => void): void {
    if (!partes.length) return;
    const cambios = new Map<number, number>(), recuperaciones = new Map<number, Suceso>();
    for (const parte of partes) {
      for (const [id, diferencia] of parte.cambios) cambios.set(id, (cambios.get(id) ?? 0) + diferencia);
      for (const [id, suceso] of parte.recuperaciones) if (!recuperaciones.has(id)) recuperaciones.set(id, suceso);
    }
    for (const [id, diferencia] of cambios) {
      if (!diferencia) continue;
      const perdida = this.perdida(id);
      const despues = Math.max(0, this.#publicada[id] ?? 0) + diferencia;
      if (despues < 0) throw new Error(`Censo de portadores incoherente para la receta ${id}.`);
      this.#publicar(id, despues === 0 ? -1 : despues);
      if (despues === 0) {
        mundo.recetasLotesPerdidas![id] = true;
        mundo.totals.recetasPerdidas!++;
        emitir({ kind: 'memory', actors: [], source: 'simulation', text: `Se perdió la receta n.º ${id}.`,
          cause: 'Ya no queda ninguna persona viva que recuerde el procedimiento.' });
      } else if (perdida) {
        delete mundo.recetasLotesPerdidas![id];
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
