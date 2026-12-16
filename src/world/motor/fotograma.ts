/**
 * Fotograma binario del tick: F0 abre la ranura, F6 escribe organismos y páginas, y el cierre publica sucesos y serie.
 * Si no se publica, los cursores no avanzan y un fotograma completo vuelve a pedirse entero.
 */
import { serialize } from 'node:v8';
import { isMarkedAsUntransferable } from 'node:worker_threads';
import {
  disposicion, ESQUEMA_CELDA, ESQUEMA_ORGANISMO, fotogramaDe, RANURA_F64, RANURA_I32, regionesRanura, SERIE_CAMPOS,
  type CampoSerie, type EnlaceCinta, type Suceso,
  type VistaAnimalFotograma, type VistaMundoFotograma, type VistaPaginaFotograma, type VistaPersonaFotograma,
} from '../../shared/fotograma.js';
import type { Action, ChronicleEvent, PersonView } from '../../shared/types.js';
import { ESCUCHA_LOCUS } from '../genetics.js';
import { matDeCelda, temperaturaDe } from '../materia/ley-mundo.js';
import { calidadEmpedrado } from '../materia/piezas.js';
import { Rol } from '../materia/tipos.js';
import { ley } from '../params.js';
import { tileLookup } from '../tile-index.js';
import { crecerSAB } from '../soa/arena.js';
import { PAGE_CELLS, PAGE_SIDE } from '../soa/region.js';
import type { World } from '../mundo/tipos.js';
import { type CtxF0, type CtxLey, type CtxLeyMateria } from './acceso.js';
import { CAMPOS_CUERPO, Clase, CUERPO_ANCHO, GENOMA_ANCHO } from './contratos.js';

const HOLGURA_RANURA = 0.25;
const { ancho: anchoOrganismo, desde: campoO } = disposicion(ESQUEMA_ORGANISMO);
const { ancho: anchoCelda, desde: campoC } = disposicion(ESQUEMA_CELDA);
const escalaU8 = 255;

/** Orden de la columna `accion` de personas; la fauna usa `animals.ACTIONS`. */
export const ACCIONES_PERSONA_FOTOGRAMA: readonly Action[] = [
  'explore', 'eat', 'forage', 'drink', 'hunt', 'rest', 'approach', 'accompany', 'retreat', 'share', 'gather',
  'farm', 'build', 'cooperate', 'invent', 'repair', 'research', 'craft',
];
const codigoAccionPersona = new Map(ACCIONES_PERSONA_FOTOGRAMA.map((accion, codigo) => [accion, codigo]));

/** Campos públicos que no están en las columnas ni en los sucesos de texto. */
export type { VistaAnimalFotograma, VistaMundoFotograma, VistaPaginaFotograma, VistaPersonaFotograma } from '../../shared/fotograma.js';

/** Vista lenta pedida aparte de las columnas: mundo, crónica, persona, animal o página. */
export type SucesoVistaAdicional =
  | { tipo: 'mundo'; id: string; vista: VistaMundoFotograma | null }
  | { tipo: 'cronicaVista'; id: string; vista: readonly ChronicleEvent[] | null }
  | { tipo: 'persona'; id: string; vista: VistaPersonaFotograma | null }
  | { tipo: 'animal'; id: string; vista: VistaAnimalFotograma | null }
  | { tipo: 'pagina'; id: string; vista: VistaPaginaFotograma | null };
/** Suceso de cinta o vista adicional que entra en el anillo o en el envío directo. */
export type SucesoFotograma = Suceso | SucesoVistaAdicional;

/** Registro interno del anillo. La cinta expande las altas agrupadas antes de aplicar los sucesos. */
export type SucesoEnlaceCinta = SucesoFotograma
  | { tipo: 'textosPersona'; uid: number; textos: Readonly<Record<string, string>> };

import type { LoteFotoDuenos } from './fotograma-dueno.js';

/** Resultado de una fuente de sucesos y serie para un fotograma binario. */
export interface SalidaFuenteFotograma {
  sucesos: readonly SucesoFotograma[];
  /** Bloques de `SucesoEnlaceCinta` ya empaquetados por los dueños (`[u32 len LE][v8.serialize]`). */
  bloques?: readonly Uint8Array[];
  serie: Readonly<Record<CampoSerie, number>>;
}

/** F0 reúne los partes de los dueños; después de B4 presenta el lote desde el último fotograma entregado. */
export interface FuenteFotograma {
  /** En F0, indica si los dueños necesitan calcular parciales para la próxima entrega. */
  necesitaCaras?(tick: number, epoca: number, completo: boolean): boolean;
  corte(c: CtxF0, f: FotogramaEnCurso, paginas: Int32Array, mundo?: World): SalidaFuenteFotograma;
  /** Opcional (opt-in): arma el corte desde partes de dueños sin reunir el mundo completo. `null` activa el fallback reunido. */
  cortePorDuenos?(c: CtxF0, f: FotogramaEnCurso, paginas: Int32Array, lote: LoteFotoDuenos): SalidaFuenteFotograma | null;
  confirmar(f: FotogramaEnCurso): void;
}

const fuentes = new WeakMap<EnlaceCinta, FuenteFotograma>();
/** Ata al enlace quién produce sucesos y serie al cerrar el fotograma. */
export function enlazarFuenteFotograma(enlace: EnlaceCinta, fuente: FuenteFotograma): void {
  fuentes.set(enlace, fuente);
}

/** Lote de sucesos transferido fuera del anillo, entre dos cursores ya reservados. */
export interface SucesosFotogramaDirectos {
  type: 'sucesos-directos';
  secuencia: bigint;
  epoca: number;
  tick: number;
  desde: number;
  hasta: number;
  bloques: readonly Uint8Array[];
}

type EnvioSucesosDirectos = (lote: SucesosFotogramaDirectos, transferibles: ArrayBuffer[]) => void;
const enviosDirectos = new WeakMap<SharedArrayBuffer, EnvioSucesosDirectos>();
/** Registra el envío directo de sucesos para el control compartido del enlace. */
export function enlazarSucesosDirectos(control: SharedArrayBuffer, enviar: EnvioSucesosDirectos): void {
  enviosDirectos.set(control, enviar);
}

/** Estado del fotograma en curso, que el coordinador abre en F0 y los dueños rellenan en F6. */
export interface FotogramaEnCurso {
  readonly ranura: SharedArrayBuffer; readonly completo: boolean; readonly tick: number; readonly epoca: number;
  readonly versiones: Float64Array; // Por chunk, versionVisible entregada + 1. 0 significa que aún no viajó.
}
interface EstadoEnlace {
  epoca: number;
  ultimoIntento: number;
  saltados: number;
  primero: boolean;
  versiones: Float64Array;
  enCurso: FotogramaEnCurso | null;
}
const estados = new WeakMap<EnlaceCinta, EstadoEnlace>();
const capacidad = (n: number): number => Math.ceil(n * (1 + HOLGURA_RANURA)) + 1;

/** F0: reserva una sola ranura por tick elegible. */
export function abrirFotograma(c: CtxF0, enlace: EnlaceCinta, epoca: number): FotogramaEnCurso | null {
  if (!ley(c.mundo, 'fotograma') || Atomics.load(enlace.saturado, 0) || Atomics.load(enlace.sucesosLeidos, 0) < 0n) return null;
  let e = estados.get(enlace);
  if (e?.enCurso) throw new Error('La ranura anterior sigue abierta.');
  if (e?.epoca !== epoca) {
    enlace.versiones?.fill(0);
    e = { epoca, ultimoIntento: -Infinity, saltados: 0, primero: true, versiones: enlace.versiones ?? new Float64Array(0), enCurso: null };
    estados.set(enlace, e);
  }
  if (c.tick - e.ultimoIntento < Math.max(1, Atomics.load(enlace.cadencia, 0))) return null;
  e.ultimoIntento = c.tick;
  if (Atomics.load(enlace.creditos, 0) <= 0) {
    e.saltados++;
    return null;
  }

  const capOrganismos = capacidad(c.frente.alta), capPaginas = capacidad(c.terreno.paginas);
  const entregados = Atomics.load(enlace.entregados, 0);
  if (!enlace.ranuras.length) throw new Error('Hay créditos de cinta sin ranuras disponibles.');
  const ranura = enlace.ranuras[Number(entregados % BigInt(enlace.ranuras.length))];
  crecerSAB(ranura, regionesRanura(capOrganismos, capPaginas).total);
  if (e.versiones.length < capPaginas) {
    if (enlace.versiones) crecerSAB(enlace.versiones.buffer as SharedArrayBuffer, capPaginas * Float64Array.BYTES_PER_ELEMENT);
    else {
      const versiones = new Float64Array(capPaginas);
      versiones.set(e.versiones);
      e.versiones = versiones;
    }
  }

  Atomics.sub(enlace.creditos, 0, 1);
  const completo = Atomics.exchange(enlace.pedirCompleto, 0, 0) !== 0 || e.primero;
  const i32 = new Int32Array(ranura, 0, 8), f64 = new Float64Array(ranura, 0, 8);
  i32.set([0, 0, Number(completo), e.saltados, capOrganismos, capPaginas]);
  f64[RANURA_F64.tick] = c.tick;
  f64[RANURA_F64.epoca] = epoca;
  e.enCurso = { ranura, completo, tick: c.tick, epoca, versiones: e.versiones };
  return e.enCurso;
}

/** F6: reserva un bloque por dueño y lee sus columnas del frente que se está cerrando. */
export function escribirFotograma(c: CtxLey, f: FotogramaEnCurso, filasLocales: Iterable<number>, chunksEscritos?: number[]): boolean {
  const versiones = f.versiones;
  const i32 = new Int32Array(f.ranura, 0, 8);
  const capO = i32[RANURA_I32.capOrganismos], capP = i32[RANURA_I32.capPaginas];
  const r = regionesRanura(capO, capP), binario = new DataView(f.ranura);
  const w = c.escritura, vivo = w.u8('vivo'), dueno = w.i32('dueno'), clase = w.u8('clase'), paginaDe = w.i32('chunk');
  const slots: number[] = [];
  for (const s of filasLocales) {
    if (dueno[s] !== c.hilo || vivo[s] !== 1) continue;
    if (clase[s] === Clase.Animal && c.retiraChunk(paginaDe[s]!)) continue;
    slots.push(s);
  }

  const t = c.terreno;
  const chunks: number[] = [];
  for (const chunk of c.chunks) {
    if (t.duenoChunk[chunk] !== c.hilo || c.retiraChunk(chunk)) continue;
    if (f.completo || versiones[chunk] !== t.versionVisible[chunk] + 1) chunks.push(chunk);
  }
  const desdeO = Atomics.add(i32, RANURA_I32.n, slots.length);
  const desdeP = Atomics.add(i32, RANURA_I32.paginas, chunks.length);
  if (desdeO + slots.length > capO || desdeP + chunks.length > capP) return false;
  if (chunksEscritos) for (const chunk of chunks) chunksEscritos.push(chunk);

  const uid = w.f64('uid'), x = w.f32('x'), y = w.f32('y');
  const accion = w.u8('accion'), cuerpo = w.f32('cuerpo');
  const forma = c.frente.columnas.includes('forma') ? w.i32('forma') : undefined;
  const principal = c.frente.columnas.includes('principal') ? w.i32('principal') : undefined;
  const fatiga = campoO.fatiga !== undefined && c.frente.columnas.includes('fatiga') ? w.f32('fatiga') : undefined;
  const genoma = campoO.escucha === undefined ? undefined : w.f32('genoma');
  let offset = r.organismos + desdeO * anchoOrganismo;
  for (const s of slots) {
    // Las personas deciden en el heap del dueño; la columna SoA lleva la acción de la fauna.
    let codigo = accion[s];
    if (clase[s] === Clase.Persona) {
      const persona = c.personas.get(s);
      const local = persona && codigoAccionPersona.get(persona.action);
      if (local === undefined) return false;
      codigo = local;
    }
    const base = s * CUERPO_ANCHO;
    binario.setFloat64(offset + campoO.uid, uid[s], true);
    binario.setUint8(offset + campoO.clase, clase[s]);
    binario.setFloat32(offset + campoO.x, x[s], true);
    binario.setFloat32(offset + campoO.y, y[s], true);
    binario.setUint8(offset + campoO.accion, codigo);
    binario.setUint8(offset + campoO.hambre, Math.round(cuerpo[base + CAMPOS_CUERPO.hambre] * escalaU8));
    binario.setUint8(offset + campoO.sed, Math.round(cuerpo[base + CAMPOS_CUERPO.sed] * escalaU8));
    binario.setUint8(offset + campoO.energia, Math.round(cuerpo[base + CAMPOS_CUERPO.energia] * escalaU8));
    binario.setUint8(offset + campoO.salud, Math.round(cuerpo[base + CAMPOS_CUERPO.salud] * escalaU8));
    binario.setFloat32(offset + campoO.masa, cuerpo[base + CAMPOS_CUERPO.masa], true);
    binario.setUint32(offset + campoO.forma, forma?.[s] ?? 0, true);
    binario.setUint32(offset + campoO.principal, principal?.[s] ?? 0, true);
    if (campoO.fatiga !== undefined) binario.setFloat32(offset + campoO.fatiga, fatiga?.[s] ?? NaN, true);
    if (campoO.carga !== undefined) binario.setFloat32(offset + campoO.carga, cuerpo[base + CAMPOS_CUERPO.carga], true);
    if (campoO.T !== undefined) binario.setFloat32(offset + campoO.T, cuerpo[base + CAMPOS_CUERPO.T], true);
    if (genoma) {
      const locus = s * GENOMA_ANCHO + 2 * ESCUCHA_LOCUS;
      const escucha = clase[s] === Clase.Persona ? (genoma[locus] + genoma[locus + 1]) / 2 : 0;
      binario.setUint8(offset + campoO.escucha, Math.round(escucha * escalaU8));
    }
    offset += anchoOrganismo;
  }

  const materia = ley(c.mundo, 'materia') ? c as CtxLeyMateria : undefined;
  if (materia && (!materia.materia || !materia.quimica)) throw new Error('El fotograma de materia necesita arena y química.');
  const obra = materia && ley(c.mundo, 'obra') ? materia : undefined;
  const buscarTesela = obra && chunks.length ? tileLookup(c.mundo.tiles) : undefined;
  const pieza = obra && chunks.length ? new Float64Array(1) : undefined;
  const paginas = new Int32Array(f.ranura, r.paginas, capP * 2);
  const reparto = f.completo ? new Int16Array(f.ranura, r.reparto, capP) : undefined;
  for (let p = 0; p < chunks.length; p++) {
    const fila = desdeP + p, chunk = chunks[p];
    paginas[2 * fila] = t.paginaX[chunk];
    paginas[2 * fila + 1] = t.paginaY[chunk];
    if (reparto) reparto[fila] = c.hilo;
    const primera = chunk * PAGE_CELLS;
    // La temperatura viene de un único lote de aire por página.
    const temperatura = materia ? temperaturaDe(materia, primera) : NaN;
    offset = r.celdas + fila * PAGE_CELLS * anchoCelda;
    for (let celda = primera; celda < primera + PAGE_CELLS; celda++, offset += anchoCelda) {
      const mat = materia && matDeCelda(materia, celda);
      const a = mat?.[0], b = mat?.[1], d = mat?.[2];
      binario.setUint32(offset + campoC.mat0, a?.[0] ?? 0, true);
      binario.setUint32(offset + campoC.mat1, b?.[0] ?? 0, true);
      binario.setUint32(offset + campoC.mat2, d?.[0] ?? 0, true);
      binario.setUint8(offset + campoC.fr0, Math.round((a?.[1] ?? 0) * escalaU8));
      binario.setUint8(offset + campoC.fr1, Math.round((b?.[1] ?? 0) * escalaU8));
      binario.setUint8(offset + campoC.fr2, Math.round((d?.[1] ?? 0) * escalaU8));
      binario.setFloat32(offset + campoC.T, temperatura, true);
      const i = celda - primera;
      const hayPiezas = obra && pieza && obra.materia.lotes(celda, Rol.Pieza, pieza) > 0;
      const tile = hayPiezas && buscarTesela?.(t.paginaX[chunk]! * PAGE_SIDE + i % PAGE_SIDE, t.paginaY[chunk]! * PAGE_SIDE + Math.floor(i / PAGE_SIDE));
      binario.setFloat32(offset + campoC.paved, !obra ? NaN : hayPiezas && !tile ? -1 : tile ? calidadEmpedrado(obra, tile) : 0, true);
    }
  }
  return true;
}

function serializarSuceso(s: SucesoFotograma): Buffer {
  if (s.tipo !== 'persona' || !s.vista) return serialize(s);
  // La ficha a petición puede compartir tipo estructural con la vista pública de cinta.
  const { experiences: _experiencias, trust: _confianza, ...vista } = s.vista as VistaPersonaFotograma & Pick<PersonView, 'experiences' | 'trust'>;
  return serialize({ ...s, vista });
}

function saturarSucesos(enlace: EnlaceCinta): null {
  Atomics.store(enlace.saturado, 0, 1);
  return null;
}

function escribirSucesosAnillo(enlace: EnlaceCinta, sucesos: readonly SucesoFotograma[], bloques: readonly Uint8Array[] = []): [number, number] | null {
  const desde = Atomics.load(enlace.sucesosEscritos, 0);
  const registros = sucesos.map(serializarSuceso);
  let bytes = registros.reduce((n, body) => n + 4 + body.length, 0);
  for (const bloque of bloques) bytes += bloque.byteLength;
  if (!bytes) return [Number(desde), Number(desde)];
  const anillo = enlace.sucesos;
  const hasta = desde + BigInt(bytes);
  if (!anillo || !Number.isSafeInteger(Number(hasta))
    || hasta - Atomics.load(enlace.sucesosLeidos, 0) > BigInt(anillo.length)) {
    return saturarSucesos(enlace);
  }
  const capacidad = BigInt(anillo.length);

  let posicion = Number(desde % capacidad);
  const copiar = (v: Uint8Array): void => {
    const primera = Math.min(v.length, anillo.length - posicion);
    anillo.set(v.subarray(0, primera), posicion);
    anillo.set(v.subarray(primera), 0);
    posicion = (posicion + v.length) % anillo.length;
  };
  const cabecera = Buffer.allocUnsafe(4);
  for (const registro of registros) {
    cabecera.writeUInt32LE(registro.length);
    copiar(cabecera);
    copiar(registro);
  }
  for (const bloque of bloques) if (bloque.byteLength > 0) copiar(bloque);
  return [Number(desde), Number(hasta)];
}

function enviarSucesosDirectos(enlace: EnlaceCinta, limite: number, f: FotogramaEnCurso,
  sucesos: readonly SucesoFotograma[], bloques: readonly Uint8Array[] = []): [number, number] | null {
  const control = enlace.entregados.buffer;
  const enviar = control instanceof SharedArrayBuffer ? enviosDirectos.get(control) : undefined;
  if (!enviar || enlace.sucesos !== null || !Number.isSafeInteger(limite) || limite <= 0) return saturarSucesos(enlace);

  const desde = Atomics.load(enlace.sucesosEscritos, 0);
  const apariciones = new Map<ArrayBufferLike, number>();
  try {
    let bytes = 0;
    for (const bloque of bloques) {
      const buffer = bloque.buffer;
      if (buffer instanceof ArrayBuffer && 'detached' in buffer && buffer.detached) return saturarSucesos(enlace);
      if (!bloque.byteLength) continue;
      bytes += bloque.byteLength;
      if (bytes > limite) return saturarSucesos(enlace);
      apariciones.set(buffer, (apariciones.get(buffer) ?? 0) + 1);
    }
    const registros: Buffer[] = [];
    let bytesGlobales = 0;
    for (const suceso of sucesos) {
      const registro = serializarSuceso(suceso);
      bytesGlobales += 4 + registro.byteLength;
      if (registro.byteLength > 0xffffffff || bytes + bytesGlobales > limite) return saturarSucesos(enlace);
      registros.push(registro);
    }
    const hasta = desde + BigInt(bytes + bytesGlobales);
    const leidos = Atomics.load(enlace.sucesosLeidos, 0);
    const secuencia = Atomics.load(enlace.entregados, 0);
    if (leidos < 0n) return null;
    if (leidos > desde || desde - leidos > BigInt(limite) || secuencia < 0n || !Number.isSafeInteger(Number(hasta))) {
      return saturarSucesos(enlace);
    }
    if (hasta - leidos > BigInt(limite)) return null;

    const salida: Uint8Array[] = [];
    const transferibles: ArrayBuffer[] = [];
    if (bytesGlobales) {
      const buffer = new ArrayBuffer(bytesGlobales);
      const bloque = new Uint8Array(buffer), cabecera = new DataView(buffer);
      let posicion = 0;
      for (const registro of registros) {
        cabecera.setUint32(posicion, registro.byteLength, true);
        posicion += 4;
        bloque.set(registro, posicion);
        posicion += registro.byteLength;
      }
      salida.push(bloque);
      transferibles.push(buffer);
    }
    for (const bloque of bloques) {
      if (!bloque.byteLength) continue;
      const buffer = bloque.buffer;
      if (buffer instanceof ArrayBuffer && bloque.byteOffset === 0 && bloque.byteLength === buffer.byteLength
        && apariciones.get(buffer) === 1 && !isMarkedAsUntransferable(buffer)) {
        salida.push(bloque);
        transferibles.push(buffer);
      } else {
        const copia = new Uint8Array(bloque);
        salida.push(copia);
        transferibles.push(copia.buffer);
      }
    }
    if (Atomics.load(enlace.sucesosLeidos, 0) < 0n) return null;
    const inicio = Number(desde), fin = Number(hasta);
    enviar({ type: 'sucesos-directos', secuencia, epoca: f.epoca, tick: f.tick, desde: inicio, hasta: fin, bloques: salida }, transferibles);
    return [inicio, fin];
  } catch {
    return saturarSucesos(enlace);
  }
}

/** Tras B4: aborta sin avanzar los cursores o publica sucesos, serie y fotograma en ese orden. */
export function cerrarFotograma(c: CtxF0, enlace: EnlaceCinta, f: FotogramaEnCurso, valido: boolean): boolean {
  const e = estados.get(enlace);
  if (!e || e.enCurso !== f) throw new Error('El fotograma no es la ranura abierta de este enlace.');
  const i32 = new Int32Array(f.ranura, 0, 8), f64 = new Float64Array(f.ranura, 0, 8);
  const capO = i32[RANURA_I32.capOrganismos], capP = i32[RANURA_I32.capPaginas];
  const n = Atomics.load(i32, RANURA_I32.n), p = Atomics.load(i32, RANURA_I32.paginas);
  let publicado = false;
  try {
    if (!valido || n < 0 || n > capO || p < 0 || p > capP || Atomics.load(enlace.sucesosLeidos, 0) < 0n) return false;
    const fuente = fuentes.get(enlace);
    if (!fuente) throw new Error('El enlace de fotogramas necesita una fuente de sucesos y serie.');
    const paginas = fotogramaDe(f.ranura).paginas;
    const { sucesos, bloques, serie } = fuente.corte(c, f, paginas);
    const r = regionesRanura(capO, capP);
    new Float64Array(f.ranura, r.serie, SERIE_CAMPOS.length).set(SERIE_CAMPOS.map(k => serie[k]));
    const t = c.terreno, chunks: number[] = [];
    for (let i = 0; i < paginas.length; i += 2) {
      const celda = t.celda(paginas[i] * PAGE_SIDE, paginas[i + 1] * PAGE_SIDE);
      if (celda < 0) throw new Error('La página escrita dejó de estar residente antes de cerrar el fotograma.');
      chunks.push(t.chunkDe(celda));
    }
    const limite = enlace.sucesosDirectosBytes;
    const rango = limite === undefined
      ? escribirSucesosAnillo(enlace, sucesos, bloques)
      : enviarSucesosDirectos(enlace, limite, f, sucesos, bloques);
    if (!rango) return false;
    const [desde, hasta] = rango;
    for (const chunk of chunks) e.versiones[chunk] = t.versionVisible[chunk] + 1;
    f64[RANURA_F64.sucesosDesde] = desde;
    f64[RANURA_F64.sucesosHasta] = hasta;
    Atomics.store(enlace.sucesosEscritos, 0, BigInt(hasta));
    e.saltados = 0;
    e.primero = false;
    Atomics.add(enlace.entregados, 0, 1n);
    Atomics.notify(enlace.entregados, 0);
    publicado = true;
    fuente.confirmar(f);
    return true;
  } finally {
    e.enCurso = null;
    if (!publicado) {
      e.saltados++;
      if (f.completo) Atomics.store(enlace.pedirCompleto, 0, 1);
      Atomics.add(enlace.creditos, 0, 1);
    }
  }
}
