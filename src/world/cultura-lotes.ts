/**
 * Censo de portadores de recetas por lotes. Quien emigra deja −1 en el dueño anterior y +1 en el nuevo.
 * Sin portadores, la receta queda perdida con su último perfil local y puede redescubrirse.
 */
import type { ChronicleEvent } from '../shared/types.js';
import type { World } from './mundo/tipos.js';
import type { Registro } from './motor/contratos.js';
import { MAX_BYTES_REGISTRO } from './motor/registro.js';
import { crearSAB, crecerSAB } from './soa/arena.js';

type Suceso = Omit<ChronicleEvent, 'id' | 'tick'>;

/** Lo que se conserva de una receta de lotes para reconocerla por su función cuando nadie la porta ya. */
export interface PerfilReceta { vector: number[]; generacion: number; padres: number[] }
interface PortadorPerfil { portador: string; perfil: PerfilReceta }
type Portadores = Map<number, PortadorPerfil & { cuenta: number }>;

const FIRMA_PERFIL = Buffer.from('T1P\x01');
type EntradaPerfilPerdido = [id: number, tick: number, perfil: PerfilReceta];

function leerPerfilPerdido(bytes: Uint8Array): EntradaPerfilPerdido | undefined {
  if (!FIRMA_PERFIL.every((valor, indice) => bytes[indice] === valor)) return;
  return JSON.parse(Buffer.from(bytes.subarray(FIRMA_PERFIL.length)).toString('utf8')) as EntradaPerfilPerdido;
}

/** Delta de un dueño: cambios de censo, redescubrimientos y perfiles que se quedaron sin portador. */
export interface ParteCulturaLotes {
  cambios: [id: number, diferencia: number][];
  recuperaciones: [id: number, suceso: Suceso][];
  /** Último perfil local de las recetas que dejaron de tener portadores en este dueño. */
  perfiles: [id: number, testigo: PortadorPerfil][];
}

const BYTES = Float64Array.BYTES_PER_ELEMENT;
const CABECERA_PERFILES = 2 * Int32Array.BYTES_PER_ELEMENT;
/** Cuentas de portadores y perfiles perdidos, en buffers compartidos entre dueños. */
export interface MemoriaCulturaLotes {
  /** Una celda por id. Cero indica ausencia y −1 una pérdida observada. */
  cuentas: SharedArrayBuffer;
  perfiles: SharedArrayBuffer;
}
/** Memoria compartida vacía: cuentas de portadores y perfiles de recetas ya perdidas. */
export const compartirCulturaLotes = (): MemoriaCulturaLotes => ({
  cuentas: crearSAB(0, MAX_BYTES_REGISTRO),
  perfiles: crearSAB(CABECERA_PERFILES, 0x7fffffff),
});

const culturas = new WeakMap<Registro, CulturaLotes>();
/** Cultura de lotes ya asociada a ese registro, si se construyó. */
export const culturaLotesDe = (registro: Registro) => culturas.get(registro);

function censar(personas: World['people'], portadores: Portadores): void {
  portadores.clear();
  for (const p of personas) {
    const tecnica = p.technology.tecnica;
    if (!tecnica || p.demography.deathCause !== null) continue;
    for (const r of tecnica.recetas) {
      const anterior = portadores.get(r.id);
      if (anterior && anterior.portador <= p.id) { anterior.cuenta++; continue; }
      // El id menor da el mismo testigo aunque cambie el orden de las personas o su dueño.
      // La memoria de recetas reemplaza los vectores completos cuando se refresca.
      portadores.set(r.id, { cuenta: (anterior?.cuenta ?? 0) + 1, portador: p.id,
        perfil: { vector: r.vector, generacion: r.generacion, padres: r.padres } });
    }
  }
}

/**
 * Un censo por dueño al final del paso, antes de emigrar. En la barrera se suman diferencias:
 * una persona que cambia de dueño deja −1 en el anterior y +1 en el nuevo.
 * Al cargar se reconstruye desde las pérdidas guardadas y las memorias vivas del corte.
 */
export class CulturaLotes {
  readonly #registro: Registro;
  readonly #publicada: Float64Array<SharedArrayBuffer> | number[];
  readonly #compartida?: SharedArrayBuffer;
  #previos: Portadores = new Map();
  #actuales: Portadores = new Map();
  readonly #recuperaciones = new Map<number, Suceso>();
  #pendiente?: ParteCulturaLotes;
  #perdidos: Record<number, PerfilReceta> = {};
  #versionPerfiles = 0;

  constructor(registro: Registro, compartida?: MemoriaCulturaLotes) {
    this.#registro = registro;
    this.#publicada = compartida ? new Float64Array(compartida.cuentas) : [];
    this.#compartida = compartida?.perfiles;
    culturas.set(registro, this);
  }

  /** Censo local de partida. Si la memoria no es compartida, reconstruye también el mundo. */
  iniciarLocal(mundo: World): void {
    if (Array.isArray(this.#publicada)) this.iniciarMundo(mundo);
    censar(mundo.people, this.#previos);
  }

  /** Reconstruye las pérdidas guardadas y publica la cuenta de cada portador vivo. */
  iniciarMundo(mundo: World): void {
    this.#publicada.fill(0);
    this.#perdidos = mundo.perfilesRecetasLotes ?? {};
    if (!mundo.perfilesRecetasLotes) {
      // Los guardados anteriores agregaban una entrada inmutable por pérdida, en orden de aparición.
      for (let i = 0; i < this.#registro.n; i++) {
        const bytes = this.#registro.leer(i);
        const entrada = bytes && leerPerfilPerdido(bytes);
        if (entrada) this.#perdidos[entrada[0]] = entrada[2];
      }
      if (Object.keys(this.#perdidos).length) mundo.perfilesRecetasLotes = this.#perdidos;
    }
    if (mundo.perfilesRecetasLotes) this.#publicarPerfiles();
    const portadores: Portadores = new Map();
    censar(mundo.people, portadores);
    const perdidas = mundo.recetasLotesPerdidas ??= {};
    for (const id of Object.keys(perdidas).map(Number)) {
      // Una época con la ley desactivada puede cargar el saber por otras vías.
      if (portadores.has(id)) delete perdidas[id];
      else this.#publicar(id, -1);
    }
    for (const [id, { cuenta }] of portadores) this.#publicar(id, cuenta);
    mundo.totals.recetasPerdidas ??= 0;
    mundo.totals.recetasRedescubiertas ??= 0;
  }

  /** La cuenta publicada es −1: la pérdida ya se observó. */
  perdida(id: number): boolean {
    return this.#publicada[id] === -1;
  }

  /** Recetas perdidas de las que se conoce el perfil, en orden de id (determinista). */
  perdidasConPerfil(): [id: number, perfil: PerfilReceta][] {
    const buffer = this.#compartida;
    if (buffer) {
      const cabecera = new Int32Array(buffer, 0, 2);
      const version = Atomics.load(cabecera, 0);
      if (version !== this.#versionPerfiles) {
        const datos = Buffer.from(buffer, CABECERA_PERFILES, cabecera[1]!);
        this.#perdidos = JSON.parse(datos.toString('utf8')) as Record<number, PerfilReceta>;
        this.#versionPerfiles = version;
      }
    }
    return Object.entries(this.#perdidos).map(([id, perfil]): [number, PerfilReceta] => [Number(id), perfil])
      .filter(([id]) => this.perdida(id)).sort((a, b) => a[0] - b[0]);
  }

  /** Solo escribe el coordinador con los dueños detenidos en la barrera. */
  #publicarPerfiles(): void {
    const buffer = this.#compartida;
    if (!buffer) return;
    const datos = Buffer.from(JSON.stringify(this.#perdidos));
    const fin = CABECERA_PERFILES + datos.length;
    if (fin > buffer.byteLength) crecerSAB(buffer, Math.min(buffer.maxByteLength, Math.max(fin, 2 * buffer.byteLength)));
    new Uint8Array(buffer, CABECERA_PERFILES, datos.length).set(datos);
    const cabecera = new Int32Array(buffer, 0, 2);
    cabecera[1] = datos.length;
    Atomics.store(cabecera, 0, ++this.#versionPerfiles);
  }

  /** Anota el suceso de redescubrimiento, una sola vez por id en este paso. */
  recuperar(id: number, suceso: Suceso): void {
    if (!this.#recuperaciones.has(id)) this.#recuperaciones.set(id, suceso);
  }

  /** Censa al cerrar el paso. En local publica ya; en compartido deja la parte para la barrera. */
  medir(mundo: World, emitir: (suceso: Suceso) => void): void {
    const parte = this.#parte(mundo.people);
    if (Array.isArray(this.#publicada)) this.cerrar(mundo, parte ? [parte] : [], emitir);
    else this.#pendiente = parte;
  }

  /** Entrega y olvida la parte pendiente de este dueño. */
  tomarParte(): ParteCulturaLotes | undefined {
    const parte = this.#pendiente;
    this.#pendiente = undefined;
    return parte;
  }

  #parte(personas: World['people']): ParteCulturaLotes | undefined {
    censar(personas, this.#actuales);
    const cambios: ParteCulturaLotes['cambios'] = [];
    const perfiles: ParteCulturaLotes['perfiles'] = [];
    for (const [id, previo] of this.#previos) {
      const actual = this.#actuales.get(id);
      const diferencia = (actual?.cuenta ?? 0) - previo.cuenta;
      if (diferencia) cambios.push([id, diferencia]);
      if (!actual) perfiles.push([id, { portador: previo.portador, perfil: previo.perfil }]);
    }
    for (const [id, { cuenta }] of this.#actuales) if (!this.#previos.has(id)) cambios.push([id, cuenta]);
    [this.#actuales, this.#previos] = [this.#previos, this.#actuales];
    if (!cambios.length && !this.#recuperaciones.size) return;
    const recuperaciones = [...this.#recuperaciones];
    this.#recuperaciones.clear();
    return { cambios, recuperaciones, perfiles };
  }

  /** Suma las partes en la barrera, publica pérdidas o recuperaciones y emite el suceso. */
  cerrar(mundo: World, partes: readonly ParteCulturaLotes[], emitir: (suceso: Suceso) => void): void {
    if (!partes.length) return;
    const cambios = new Map<number, number>(), recuperaciones = new Map<number, Suceso>();
    const perfiles = new Map<number, PortadorPerfil>();
    for (const parte of partes) {
      for (const [id, diferencia] of parte.cambios) cambios.set(id, (cambios.get(id) ?? 0) + diferencia);
      for (const [id, suceso] of parte.recuperaciones) if (!recuperaciones.has(id)) recuperaciones.set(id, suceso);
      for (const [id, candidato] of parte.perfiles) {
        const previo = perfiles.get(id);
        if (!previo || candidato.portador < previo.portador) perfiles.set(id, candidato);
      }
    }
    // El registro asigna ids densos. El orden de llegada de los dueños no debe asignar los de los perfiles.
    let perfilesActualizados = false;
    for (const [id, diferencia] of [...cambios].sort(([a], [b]) => a - b)) {
      if (!diferencia) continue;
      const perdida = this.perdida(id);
      const despues = Math.max(0, this.#publicada[id] ?? 0) + diferencia;
      if (despues < 0) throw new Error(`Censo de portadores incoherente para la receta ${id}.`);
      const perfil = despues === 0 ? perfiles.get(id)?.perfil : undefined;
      if (perfil) {
        this.#perdidos[id] = structuredClone(perfil);
        perfilesActualizados = true;
      }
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
    if (perfilesActualizados) {
      mundo.perfilesRecetasLotes = this.#perdidos;
      this.#publicarPerfiles();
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
