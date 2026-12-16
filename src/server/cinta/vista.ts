/**
 * Convierte fotogramas del enlace de cinta en cortes (`WorldView` y bajas espaciales)
 * y lee sucesos del anillo o del sobre directo, con atomics de crédito y cursor.
 */
import { deserialize } from 'node:v8';
import type { Corte, Hito } from '../../shared/cinta.js';
import {
  disposicion, ESQUEMA_CELDA, ESQUEMA_ORGANISMO, fotogramaDe, SERIE_CAMPOS,
  type EnlaceCinta, type Fotograma, type Suceso, type SucesoVista, type VistasLentas,
} from '../../shared/fotograma.js';
import { cuerpoDeColumna } from '../../shared/cuerpo-columna.js';
import type { MatTesela, SustanciaVista } from '../../shared/materia.js';
import { PROTOCOL_VERSION, type AnimalView, type ChronicleEvent, type PersonView, type Tile, type WorldView } from '../../shared/types.js';
import { ACTIONS as ACCIONES_FAUNA } from '../../world/animals.js';
import { ACCIONES_PERSONA_FOTOGRAMA, type SucesoEnlaceCinta, type SucesoFotograma, type SucesosFotogramaDirectos, type SucesoVistaAdicional,
  type VistaAnimalFotograma, type VistaMundoFotograma, type VistaPaginaFotograma, type VistaPersonaFotograma,
} from '../../world/motor/fotograma.js';
import { Clase } from '../../world/motor/contratos.js';
import { phaseAt } from '../../world/mundo/crear.js';
import { TICKS_PER_DAY } from '../../world/mundo/tipos.js';
import { VIEW_EVENTS } from '../../world/proyeccion.js';
import { PAGE_CELLS, PAGE_SIDE } from '../../world/soa/region.js';

const { ancho: anchoOrganismo, desde: campoO } = disposicion(ESQUEMA_ORGANISMO);
const { ancho: anchoCelda, desde: campoC } = disposicion(ESQUEMA_CELDA);
const camposMateriales = [[campoC.mat0, campoC.fr0], [campoC.mat1, campoC.fr1], [campoC.mat2, campoC.fr2]] as const;
const escalaU8 = 255;
const q2 = (n: number): number => Math.round(n * 100) / 100;
const importantes = new Set<ChronicleEvent['kind']>(['birth', 'death', 'community', 'settlement', 'discovery', 'invention']);

type TipoLento = Exclude<keyof VistasLentas, SucesoVistaAdicional['tipo']>;
type Lentas = { [K in TipoLento]: Map<string, VistasLentas[K]> };
const lentas = (): Lentas => ({
  lugar: new Map(), comunidad: new Map(), estructura: new Map(), plano: new Map(), recuerdo: new Map(),
  tecnologia: new Map(), organizacion: new Map(), clima: new Map(), susurro: new Map(), materiaMundo: new Map(),
});

/** Lo que el hilo de la cinta recuerda entre fotogramas. Uno por época. */
export interface EstadoVista { readonly epoca: number }
/** Bajas espaciales del corte; no forman parte de la vista pública. */
export type CorteConBajas = Corte & { tilesRetiradas?: string[] };

/** Caché por época: vistas lentas, organismos, páginas, textos y sustancias internadas. */
class CacheVista implements EstadoVista {
  lentas = lentas();
  readonly personas = new Map<string, VistaPersonaFotograma>();
  readonly animales = new Map<string, VistaAnimalFotograma>();
  readonly paginas = new Map<string, VistaPaginaFotograma>();
  readonly textos = new Map<number, Map<string, string>>();
  readonly catalogo = new Set<number>();
  /** Sustancias internadas en la época. No se borra en un fotograma completo: el evento solo anuncia las nuevas. */
  readonly sustancias = new Map<number, SustanciaVista>();
  eventos: ChronicleEvent[] = [];
  mundo: VistaMundoFotograma | undefined;
  reparto: WorldView['reparto'];
  primero = true;

  constructor(readonly epoca: number) {}

  reiniciarVista(): void {
    this.lentas = lentas();
    this.personas.clear();
    this.animales.clear();
    this.paginas.clear();
    this.textos.clear();
    this.mundo = undefined;
    this.reparto = undefined;
  }
}

/** Crea el estado de vista de una época (caché de personas, páginas, lentas y sustancias). */
export function estadoVista(epoca: number): EstadoVista { return new CacheVista(epoca); }

function guardar<K, V>(mapa: Map<K, V>, id: K, vista: V | null): void {
  if (vista === null) mapa.delete(id);
  else mapa.set(id, vista);
}
function guardarVista<K extends TipoLento>(vistas: Lentas,
  s: { tipo: K; id: string; vista: VistasLentas[K] | null }): void {
  guardar(vistas[s.tipo], s.id, s.vista);
}

function aplicarSucesos(e: CacheVista, sucesos: readonly SucesoFotograma[], t: number) {
  const hitos: Hito[] = [], catalogo: Corte['catalogo'] = [];
  for (const s of sucesos) switch (s.tipo) {
    case 'cronica':
      hitos.push({ tipo: 'suceso', t: s.evento.tick, importancia: Number(importantes.has(s.evento.kind)), suceso: s.evento });
      e.eventos.push(s.evento);
      if (e.eventos.length > VIEW_EVENTS) e.eventos.shift();
      break;
    case 'cronicaVista': e.eventos = s.vista?.slice(-VIEW_EVENTS) ?? []; break;
    case 'sustancia': {
      e.sustancias.set(s.sustancia.id, s.sustancia);
      if (!e.catalogo.has(s.sustancia.id)) {
        e.catalogo.add(s.sustancia.id);
        catalogo.push({ t, sustancia: s.sustancia });
      }
      break;
    }
    case 'texto': {
      let campos = e.textos.get(s.uid);
      if (!campos) e.textos.set(s.uid, campos = new Map());
      guardar(campos, s.campo, s.valor);
      break;
    }
    case 'mundo': e.mundo = s.vista ?? undefined; break;
    case 'persona': guardar(e.personas, s.id, s.vista); break;
    case 'animal': guardar(e.animales, s.id, s.vista); break;
    case 'pagina': guardar(e.paginas, s.id, s.vista); break;
    case 'parchePagina': {
      const base = e.paginas.get(s.id);
      if (!base || base.length !== PAGE_CELLS || !Array.isArray(s.celdas)) {
        throw new Error(`El parche de página ${s.id} no tiene una base válida.`);
      }
      const pagina = base.slice();
      let ultimo = -1;
      for (const [i, celda] of s.celdas) {
        if (!Number.isInteger(i) || i <= ultimo || i >= PAGE_CELLS || !celda || typeof celda !== 'object') {
          throw new Error(`Celda inválida en el parche de página ${s.id}.`);
        }
        pagina[i] = celda;
        ultimo = i;
      }
      e.paginas.set(s.id, pagina);
      break;
    }
    default: guardarVista(e.lentas, s satisfies SucesoVista); break;
  }
  return { hitos, catalogo };
}

function cuerpoEmitido(cuerpo: ReturnType<typeof cuerpoDeColumna>): { cuerpoVisto: ReturnType<typeof cuerpoDeColumna> } {
  return { cuerpoVisto: cuerpo };
}

function organismos(e: CacheVista, f: Fotograma): { people: PersonView[]; animals: AnimalView[] } {
  const people: PersonView[] = [], animals: AnimalView[] = [];
  const vistos = new Set<number>();
  const bin = new DataView(f.organismos.buffer, f.organismos.byteOffset, f.organismos.byteLength);
  for (let i = 0; i < f.n; i++) {
    const b = i * anchoOrganismo;
    const uid = bin.getFloat64(b + campoO.uid, true), clave = String(uid);
    if (!Number.isSafeInteger(uid) || uid <= 0 || vistos.has(uid)) throw new Error(`Uid de fila inválido o repetido: ${uid}.`);
    vistos.add(uid);
    const clase = bin.getUint8(b + campoO.clase), accion = bin.getUint8(b + campoO.accion);
    const textos = e.textos.get(uid), reason = textos?.get('reason');
    const telemetria = {
      x: bin.getFloat32(b + campoO.x, true), y: bin.getFloat32(b + campoO.y, true),
      hunger: q2(bin.getUint8(b + campoO.hambre) / escalaU8), thirst: q2(bin.getUint8(b + campoO.sed) / escalaU8),
      energy: q2(bin.getUint8(b + campoO.energia) / escalaU8), health: q2(bin.getUint8(b + campoO.salud) / escalaU8),
    };
    const masa = bin.getFloat32(b + campoO.masa, true), principal = bin.getUint32(b + campoO.principal, true);
    const fatiga = campoO.fatiga === undefined ? NaN : bin.getFloat32(b + campoO.fatiga, true);
    const columna = {
      masa, principal,
      ...(campoO.carga === undefined ? {} : { carga: bin.getFloat32(b + campoO.carga, true) }),
      ...(campoO.T === undefined ? {} : { T: bin.getFloat32(b + campoO.T, true) }),
    };
    if (clase === Clase.Persona) {
      const base = e.personas.get(clave), action = ACCIONES_PERSONA_FOTOGRAMA[accion];
      const name = textos?.get('name'), color = textos?.get('color'), need = textos?.get('need');
      if (!base || action === undefined || name === undefined || color === undefined || need === undefined || reason === undefined) {
        throw new Error(`La fila de persona ${uid} no tiene vista, texto o acción válidos.`);
      }
      const specialty = textos?.get('specialty'), craftTint = textos?.get('craftTint'), craftFocus = textos?.get('craftFocus');
      people.push({ ...base, ...telemetria, name, color, need, reason, action, fatigue: q2(Number.isNaN(fatiga) ? base.fatigue : fatiga),
        recentMemory: textos?.get('recentMemory') ?? null,
        ...(specialty === undefined ? {} : { specialty }), ...(craftTint === undefined ? {} : { craftTint }),
        ...(craftFocus === undefined ? {} : { craftFocus }),
        ...(base.foodReserve === undefined ? {} : { foodReserve: q2(base.foodReserve) }),
        ...(base.vitality === undefined ? {} : { vitality: q2(base.vitality) }),
        ...(campoO.escucha === undefined ? {} : { escucha: bin.getUint8(b + campoO.escucha) / escalaU8 }),
        ...cuerpoEmitido(cuerpoDeColumna(base.cuerpoVisto, columna)),
      });
    } else if (clase === Clase.Animal) {
      const base = e.animales.get(clave), action = ACCIONES_FAUNA[accion];
      if (!base || reason === undefined || action === undefined) throw new Error(`La fila de fauna ${uid} no tiene vista, texto o acción válidos.`);
      animals.push({ ...base, ...telemetria, reason, action, fatigue: q2(Number.isNaN(fatiga) ? base.fatigue : fatiga), age: Math.floor(base.age / 20) * 20,
        ...(base.reproReserve === undefined ? {} : { reproReserve: q2(base.reproReserve) }),
        ...cuerpoEmitido(cuerpoDeColumna(base.cuerpoVisto, columna)),
      });
    } else throw new Error(`Clase de organismo inválida en la fila ${uid}.`);
  }
  for (const uid of e.textos.keys()) if (!vistos.has(uid)) e.textos.delete(uid);
  for (const id of e.personas.keys()) if (!vistos.has(Number(id))) e.personas.delete(id);
  for (const id of e.animales.keys()) if (!vistos.has(Number(id))) e.animales.delete(id);
  return { people, animals };
}

function teselas(e: CacheVista, f: Fotograma): Tile[] {
  const tiles: Tile[] = [];
  const bin = new DataView(f.celdas.buffer, f.celdas.byteOffset, f.celdas.byteLength);
  for (let p = 0; p < f.paginas.length / 2; p++) {
    const px = f.paginas[2 * p], py = f.paginas[2 * p + 1], clave = `${px},${py}`;
    const pagina = e.paginas.get(clave);
    if (!pagina || pagina.length !== PAGE_CELLS) throw new Error(`La página ${clave} no tiene vista de sus celdas.`);
    for (let i = 0; i < PAGE_CELLS; i++) {
      const b = (p * PAGE_CELLS + i) * anchoCelda;
      const x = px * PAGE_SIDE + i % PAGE_SIDE, y = py * PAGE_SIDE + Math.floor(i / PAGE_SIDE);
      const T = bin.getFloat32(b + campoC.T, true);
      const paved = bin.getFloat32(b + campoC.paved, true);
      const tesela: Tile = { ...pagina[i], x, y };
      if (!Number.isNaN(paved)) {
        if (paved > 0) tesela.paved = paved;
        else delete tesela.paved;
      }
      if (!Number.isNaN(T)) {
        const mat: MatTesela = [];
        for (const [material, fraccion] of camposMateriales) {
          const id = bin.getUint32(b + material, true);
          if (id !== 0) mat.push([id, bin.getUint8(b + fraccion) / escalaU8]);
        }
        tesela.mat = mat;
        tesela.T = T;
      }
      tiles.push(tesela);
    }
  }
  return tiles;
}

/** Aplica los sucesos anteriores al fotograma y produce el corte de su tick exacto. */
export function fotogramaAVista(estado: EstadoVista, f: Fotograma, sucesos: readonly Suceso[], seq: number): CorteConBajas {
  if (!(estado instanceof CacheVista) || estado.epoca !== f.epoca || (estado.primero && !f.completo)) {
    throw new Error('La vista de cinta necesita el fotograma completo inicial de su época.');
  }
  const paginasAnteriores = f.completo ? [...estado.paginas.keys()] : sucesos.flatMap(s =>
    s.tipo === 'pagina' && s.vista === null ? [s.id] : []);
  if (f.completo) estado.reiniciarVista();
  const { hitos, catalogo } = aplicarSucesos(estado, sucesos, f.tick);
  const tilesRetiradas: string[] = [];
  for (const id of new Set(paginasAnteriores)) {
    if (estado.paginas.has(id)) continue;
    const [px, py] = id.split(',').map(Number);
    for (let i = 0; i < PAGE_CELLS; i++) {
      tilesRetiradas.push(`${px * PAGE_SIDE + i % PAGE_SIDE},${py * PAGE_SIDE + Math.floor(i / PAGE_SIDE)}`);
    }
  }
  const lento = estado.lentas, mundo = estado.mundo, weather = lento.clima.get('');
  if (!mundo || weather === undefined) throw new Error('El fotograma no tiene cabecera de mundo o clima.');
  const { people, animals } = organismos(estado, f);
  const cambiadas = teselas(estado, f);
  if (f.reparto) {
    const paginas = Array.from(f.reparto, (dueno, i): [number, number, number] => [f.paginas[2 * i], f.paginas[2 * i + 1], dueno]);
    estado.reparto = { paginas, msPorHilo: mundo.reparto?.msPorHilo ?? [] };
  }
  const reparto = estado.reparto ?? mundo.reparto;
  const serie = Object.fromEntries(SERIE_CAMPOS.map((k, i) => [k, f.serie[i]])) as Corte['serie'];
  const vista: WorldView = {
    ...mundo, ...(lento.materiaMundo.get('') ?? {}), version: PROTOCOL_VERSION, sequence: f.tick, tick: f.tick, day: Math.floor(f.tick / TICKS_PER_DAY) + 1,
    phase: phaseAt(f.tick), weather, tiles: f.completo ? cambiadas : [], people, animals,
    places: [...lento.lugar.values()], events: estado.eventos.slice(), memories: [...lento.recuerdo.values()],
    communities: [...lento.comunidad.values()], structures: [...lento.estructura.values()], blueprints: [...lento.plano.values()],
    technology: lento.tecnologia.get(''), organization: lento.organizacion.get(''),
    ...(lento.susurro.size ? { whispers: [...lento.susurro.values()] } : {}), ...(reparto ? { reparto } : {}),
  };
  if (estado.sustancias.size) {
    const ya = new Map((vista.sustancias ?? []).map(s => [s.id, s]));
    for (const [id, s] of estado.sustancias) if (!ya.has(id)) ya.set(id, s);
    vista.sustancias = [...ya.values()].sort((a, b) => a.id - b.id);
  }
  const tilesCambiadas = estado.primero ? 'todas' : cambiadas;
  estado.primero = false;
  return { seq, epoca: f.epoca, t: f.tick, vista, tilesCambiadas, tilesRetiradas, hitos, catalogo, serie, hz: serie.hz };
}

function validarRangoSucesos(enlace: EnlaceCinta, [desde, hasta]: Fotograma['sucesos']): void {
  if (!Number.isSafeInteger(desde) || desde < 0 || !Number.isSafeInteger(hasta) || hasta < desde
    || BigInt(desde) !== Atomics.load(enlace.sucesosLeidos, 0) || BigInt(hasta) > Atomics.load(enlace.sucesosEscritos, 0)) {
    throw new Error('Rango de sucesos de cinta inválido o leído fuera de orden.');
  }
}

function agregarSuceso(sucesos: SucesoFotograma[], datos: Uint8Array): void {
  const suceso: SucesoEnlaceCinta = deserialize(datos);
  if (!suceso || typeof suceso !== 'object' || typeof suceso.tipo !== 'string') {
    throw new Error('Registro de sucesos inválido.');
  }
  if (suceso.tipo === 'textosPersona') {
    for (const [campo, valor] of Object.entries(suceso.textos)) {
      sucesos.push({ tipo: 'texto', uid: suceso.uid, campo, valor });
    }
  } else {
    sucesos.push(suceso);
  }
}

function leerSucesosAnillo(anillo: Uint8Array | null, [desde, hasta]: Fotograma['sucesos']): SucesoFotograma[] {
  const sucesos: SucesoFotograma[] = [];
  if (desde === hasta) return sucesos;
  if (!anillo || hasta - desde > anillo.length) throw new Error('El rango de sucesos no cabe en el anillo de cinta.');

  let cursor = desde;
  function leer(bytes: number): Buffer {
    if (cursor + bytes > hasta) throw new Error('Registro de sucesos truncado.');
    const datos = Buffer.allocUnsafe(bytes), posicion = cursor % anillo!.length;
    const primera = Math.min(bytes, anillo!.length - posicion);
    datos.set(anillo!.subarray(posicion, posicion + primera));
    if (primera < bytes) datos.set(anillo!.subarray(0, bytes - primera), primera);
    cursor += bytes;
    return datos;
  }
  while (cursor < hasta) {
    const bytes = leer(4).readUInt32LE();
    if (!bytes) throw new Error('Registro de sucesos vacío.');
    agregarSuceso(sucesos, leer(bytes));
  }
  return sucesos;
}

function leerSucesosDirectos(f: Fotograma, leidos: bigint, lote: SucesosFotogramaDirectos, capacidad: number): SucesoFotograma[] {
  const [desde, hasta] = f.sucesos;
  if (!lote || lote.type !== 'sucesos-directos' || lote.secuencia !== leidos || lote.epoca !== f.epoca || lote.tick !== f.tick
    || lote.desde !== desde || lote.hasta !== hasta || !Array.isArray(lote.bloques)) {
    throw new Error('El sobre de sucesos directos no corresponde al fotograma de cinta.');
  }
  const esperados = hasta - desde;
  if (esperados > capacidad) throw new Error('El rango de sucesos directos excede el límite de cinta.');
  const sucesos: SucesoFotograma[] = [];
  let total = 0;
  for (const bloque of lote.bloques) {
    if (!(bloque instanceof Uint8Array) || !(bloque.buffer instanceof ArrayBuffer)) {
      throw new Error('Bloque de sucesos directos inválido.');
    }
    total += bloque.byteLength;
    if (total > esperados) throw new Error('Los bytes de sucesos directos no coinciden con el rango de cinta.');
    const datos = Buffer.from(bloque.buffer, bloque.byteOffset, bloque.byteLength);
    let cursor = 0;
    while (cursor < datos.length) {
      if (datos.length - cursor < 4) throw new Error('Cabecera de sucesos directos truncada.');
      const bytes = datos.readUInt32LE(cursor);
      cursor += 4;
      if (!bytes || bytes > datos.length - cursor) throw new Error('Registro de sucesos directos vacío o truncado.');
      try {
        agregarSuceso(sucesos, datos.subarray(cursor, cursor + bytes));
      } catch (cause) {
        throw new Error('Registro V8 de sucesos directos inválido.', { cause });
      }
      cursor += bytes;
    }
  }
  if (total !== esperados) throw new Error('Los bytes de sucesos directos no coinciden con el rango de cinta.');
  return sucesos;
}

function marcarSucesosLeidos(enlace: EnlaceCinta, desde: number, hasta: number): boolean {
  const esperado = BigInt(desde);
  const previo = Atomics.compareExchange(enlace.sucesosLeidos, 0, esperado, BigInt(hasta));
  if (previo < 0n) return false;
  if (previo !== esperado) throw new Error('El cursor de sucesos de cinta cambió durante la lectura.');
  Atomics.notify(enlace.sucesosLeidos, 0);
  return true;
}

/** Lee los sucesos antes de prestar las vistas de la ranura a la cinta. */
export function leerFotograma(enlace: EnlaceCinta, leidos: bigint,
  usar: (f: Fotograma, sucesos: readonly Suceso[]) => void, directos?: SucesosFotogramaDirectos): boolean {
  if (leidos >= Atomics.load(enlace.entregados, 0)) return false;
  if (leidos < 0n || !enlace.ranuras.length) throw new Error('No hay ranura válida para el fotograma entregado.');
  const capacidadDirecta = enlace.sucesosDirectosBytes;
  if (capacidadDirecta !== undefined && directos === undefined) return false;
  const f = fotogramaDe(enlace.ranuras[Number(leidos % BigInt(enlace.ranuras.length))]);
  validarRangoSucesos(enlace, f.sucesos);
  const sucesos = capacidadDirecta === undefined || directos === undefined
    ? leerSucesosAnillo(enlace.sucesos, f.sucesos)
    : leerSucesosDirectos(f, leidos, directos, capacidadDirecta);
  const [desde, hasta] = f.sucesos;
  if (capacidadDirecta === undefined && !marcarSucesosLeidos(enlace, desde, hasta)) return false;
  try {
    usar(f, sucesos);
  } finally {
    // El sobre directo sigue ocupando su presupuesto hasta soltar la ranura.
    if (capacidadDirecta !== undefined) marcarSucesosLeidos(enlace, desde, hasta);
    if (Atomics.load(enlace.sucesosLeidos, 0) >= 0n) {
      Atomics.add(enlace.creditos, 0, 1);
      // El supervisor puede abandonar el enlace entre la comprobación y la devolución.
      if (Atomics.load(enlace.sucesosLeidos, 0) < 0n) Atomics.store(enlace.creditos, 0, 0);
    }
  }
  return true;
}
