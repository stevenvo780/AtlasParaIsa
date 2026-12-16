/**
 * Percepcion nativa en GPU 0 (fauna y personas): paquete de parches, kernels
 * de firma fija y una sesion CUDA por mundo. Bajo el lote minimo no hay contexto.
 */
import { Worker } from 'node:worker_threads';
import type { World } from '../mundo/tipos.js';
import { TICKS_PER_DAY } from '../mundo/tipos.js';
import { cargarAddon, rutaAddonCargado, type ArgKernel, type FuncionSpec } from './addon.js';
import { CosteGpu as ControladorCosteGpu } from './coste.js';
import { DispositivoGpu, indiceGpuConfigurado } from './dispositivo.js';
import { ResidenciaVram, type TokenSubida } from './residencia.js';
import { StagingDoble } from './staging.js';

/** Canal independiente: fauna o personas, cada uno con residencia y staging propios. */
export type LadoPercepcion = 'fauna' | 'personas';
/** ABI de aplicar_parches, percibir_fauna y percibir_personas; el orden es el indice PTX. */
export const FIRMA_PERCEPCION: FuncionSpec[] = [
  { nombre: 'aplicar_parches', args: ['vram', 'vram', 'u32', 'u32', 'u32'] },
  { nombre: 'percibir_fauna', args: ['vram', 'vram', 'vram', 'u32', 'u32', 'u32', 'u32', 'u32', 'vram'] },
  { nombre: 'percibir_personas', args: ['vram', 'vram', 'vram', 'u32', 'u32', 'u32', 'u32', 'vram', 'vram'] },
];
/** Envuelve un entero como argumento u32 de kernel. */
export const gpuU32 = (valor: number): ArgKernel => ({ tipo: 'u32', valor });
const capacidad = (n: number) => 2 ** Math.ceil(Math.log2(Math.max(n, 1)));
const CABECERA = 4;

/** El paquete maneja offsets en palabras f64. Sus descriptores se escriben al final. */
export class PaquetePercepcion {
  #datos: Float64Array;
  #fin: number;
  #parches = new Map<number, number[]>();

  constructor(tick: number, despacho: number, epoca: number, readonly filas: number, ancho: number) {
    this.#fin = CABECERA + filas * ancho;
    this.#datos = new Float64Array(capacidad(this.#fin));
    this.#datos.set([tick, despacho, epoca, filas]);
  }
  /** Palabras f64 del paquete; el buffer crece a la siguiente potencia de dos. */
  get datos(): Float64Array { return this.#datos; }
  /** Primera palabra de filas, tras tick, despacho, epoca y filas. */
  get entradas(): number { return CABECERA; }
  /** Anexa palabras f64 y devuelve el offset donde empiezan. */
  anexar(valores: ArrayLike<number>): number {
    const desde = this.#fin, fin = desde + valores.length;
    if (fin > this.#datos.length) {
      const mayor = new Float64Array(capacidad(fin));
      mayor.set(this.#datos);
      this.#datos = mayor;
    }
    this.#datos.set(valores, desde);
    this.#fin = fin;
    return desde;
  }
  /** Registra un parche (destino, origen, ancho, paso) hacia el vramId de la tabla. */
  parche(tabla: number, destino: number, valores: ArrayLike<number>, paso = 1): void {
    let rangos = this.#parches.get(tabla);
    if (!rangos) { rangos = []; this.#parches.set(tabla, rangos); }
    rangos.push(destino, this.anexar(valores), valores.length, paso);
  }
  /** Cierra el paquete: bytes listos para HtoD y los rangos de descriptores. */
  cerrar(): { bytes: Uint8Array; rangos: { tabla: number; inicio: number; n: number }[] } {
    const rangos = Array.from(this.#parches, ([tabla, datos]) => ({ tabla, inicio: this.anexar(datos), n: datos.length / 4 }));
    return { bytes: new Uint8Array(this.#datos.buffer, 0, this.#fin * 8), rangos };
  }
}

interface Tabla { id: number; capacidad: number; marcas: Map<number, number> }
interface Canal {
  readonly residencia: ResidenciaVram;
  readonly tablas: Map<string, Tabla>;
  entrada?: StagingDoble;
  salida?: StagingDoble;
  carga?: number;
  bytesCarga?: number;
  cronometro?: [number, number];
}
interface Sesion {
  dispositivo: DispositivoGpu;
  stream: number;
  eventos: [number, number];
  kernels: [number, number, number];
  canales: Map<LadoPercepcion, Canal>;
}
interface Trabajo {
  lado: LadoPercepcion;
  paquete: PaquetePercepcion;
  stride: number;
  args: (entrada: ArgKernel, salida: ArgKernel) => ArgKernel[];
}
/** Despacho CUDA aun no aceptado: eco del lote, ticket de subida y vista de salida. */
export interface PendientePercepcion {
  readonly tick: number;
  readonly despacho: number;
  readonly epoca: number;
  readonly filas: number;
  readonly lote: Trabajo;
  readonly salida: DataView;
  readonly ticket: TokenSubida;
  readonly canal: Canal;
  readonly sesion: Sesion;
  /** Ms de espera atribuidos a ESTE lado (0 si su recibir no espero). */
  esperaMs?: number;
}
/** Contadores de la sesion: lotes, bytes movidos, esperas y tiempos de pared y CUDA. */
export interface MedidasPercepcion {
  aperturas: number;
  aceptadas: number;
  rechazadas: number;
  respaldos: number;
  esperas: number;
  subidaBytes: number;
  bajadaBytes: number;
  vramBytes: number;
  esperaMs: number;
  paredMs: number;
  cudaMs: number;
}

/** Validacion en host de cada indice destino de aplicar_parches: todo destino
 * (con su paso) debe caer en [0, capacidad) de su tabla antes de encolar el
 * kernel. La guarda dentro de aplicar_parches.cu queda como defensa en profundidad. */
export function validarIndicesParches(datos: Float64Array, rangos: readonly { tabla: number; inicio: number; n: number }[],
  capacidades: ReadonlyMap<number, number>): void {
  for (const r of rangos) {
    const cap = capacidades.get(r.tabla);
    if (cap === undefined) throw new Error(`Parche a tabla desconocida ${r.tabla}`);
    for (let k = 0; k < r.n; k++) {
      const o = r.inicio + k * 4;
      const destino = datos[o]!, origen = datos[o + 1]!, ancho = datos[o + 2]!, paso = datos[o + 3]!;
      if (!Number.isSafeInteger(destino) || !Number.isSafeInteger(origen) || !Number.isSafeInteger(ancho)
        || !Number.isSafeInteger(paso) || destino < 0 || origen < 0 || ancho < 0 || paso < 1) {
        throw new Error(`Descriptor de parche invalido en tabla ${r.tabla}: destino=${destino} origen=${origen} ancho=${ancho} paso=${paso}`);
      }
      if (ancho > 0 && (destino >= cap || destino + (ancho - 1) * paso >= cap || origen + ancho > datos.length)) {
        throw new Error(`Indice de parche fuera de [0, ${cap}) en tabla ${r.tabla}: destino=${destino} ancho=${ancho} paso=${paso}`);
      }
    }
  }
}

const CALENTAR = `
  const { workerData: d, parentPort } = require('node:worker_threads');
  const estado = new Int32Array(d.estado);
  try {
    const addon = require(d.ruta);
    const apertura = addon.abrirDispositivo(d.indice, d.minimo);
    if (!apertura.ok) throw new Error(apertura.nombre + ': ' + apertura.mensaje);
    parentPort.once('message', () => addon.cerrarDispositivo(apertura.devId));
    for (const [i, spec] of d.firmas.entries()) {
      const m = addon.cargarPtx(apertura.devId, addon.ptxPercepcion(i), [spec]);
      if (!m.ok || !m.abiDriver) throw new Error(m.nombre || 'cuFuncGetParamInfo ausente');
    }
    Atomics.store(estado, 0, 1);
  } catch (error) {
    Atomics.store(estado, 0, -1);
    parentPort.postMessage(String(error));
    parentPort.close();
  }
`;

/** Umbral de activacion por dueno. Por debajo no se precalienta, no se abre
 * contexto CUDA y no se reserva VRAM: la corrida sigue en CPU. Al cruzarlo se
 * precalienta y se abre GPU 0 para ese dueno. Configurable con
 * CARTA_PERCEPCION_V32_LOTE_MINIMO o por constructor. */
export function loteMinimoV32(opcion?: number): number {
  const crudo = opcion ?? Number(process.env.CARTA_PERCEPCION_V32_LOTE_MINIMO ?? 256);
  return Number.isSafeInteger(crudo) && crudo > 0 ? crudo : 256;
}

/** La GPU solo posee copias. Dos lotes del mismo dueño comparten stream y se
 * completan con el evento del último despacho, antes de que F4 use sus datos. */
export class PercepcionGpu {
  readonly coste: { fauna: ControladorCosteGpu; personas: ControladorCosteGpu };
  readonly medidas: MedidasPercepcion = { aperturas: 0, aceptadas: 0, rechazadas: 0, respaldos: 0, esperas: 0,
    subidaBytes: 0, bajadaBytes: 0, vramBytes: 0, esperaMs: 0, paredMs: 0, cudaMs: 0 };
  medirCuda = false;
  #calentando?: { worker: Worker; estado: Int32Array; falloVisibleHasta?: number };
  #sesion?: Sesion;
  #retiradas: DispositivoGpu[] = [];
  #pendientes = new Set<PendientePercepcion>();
  #esperado = -1;
  #ultimaEspera = 0;
  #fallosApertura = 0;
  #bloqueadoHasta = 0;
  #falloVigente = false;
  #cierre = false;

  readonly loteMinimo: number;
  constructor(readonly hilos: number, readonly epoca: number, readonly habilitada: boolean,
    opcionesCoste: { loteMinimo?: number } = {}) {
    this.loteMinimo = loteMinimoV32(opcionesCoste.loteMinimo);
    const loteMinimo = this.loteMinimo;
    this.coste = { fauna: new ControladorCosteGpu({ loteMinimo }),
      personas: new ControladorCosteGpu({ loteMinimo }) };
  }

  /** true mientras el dispositivo, el stream y los kernels siguen abiertos. */
  get sesionAbierta(): boolean { return this.#sesion !== undefined; }

  /** reposo sin trabajo, cpu, ok con lotes aceptados, o error de apertura vigente. */
  get estadoTelemetria(): 'reposo' | 'cpu' | 'ok' | 'error' {
    if (!this.habilitada || this.#cierre) return 'cpu';
    const calentando = this.#calentando;
    const falloPrecalentamiento = calentando && Atomics.load(calentando.estado, 0) < 0;
    // Un lote bajo el umbral puede publicar el fallo sin adelantar el reintento de usar().
    if (falloPrecalentamiento && calentando.falloVisibleHasta === undefined) {
      calentando.falloVisibleHasta = this.#plazoReintentoApertura();
      this.#falloVigente = true;
    }
    if (this.#falloVigente && !this.coste.fauna.cedido && !this.coste.personas.cedido
      && performance.now() >= Math.max(this.#bloqueadoHasta, calentando?.falloVisibleHasta ?? 0)) this.#falloVigente = false;
    if (this.#falloVigente) return 'error';
    if (this.#sesion && this.medidas.aceptadas > 0 && (this.coste.fauna.activo || this.coste.personas.activo)) return 'ok';
    if (calentando && !falloPrecalentamiento || this.#sesion || this.coste.fauna.cedido || this.coste.personas.cedido) return 'cpu';
    return 'reposo';
  }

  iniciarMedicion(): number { return performance.now(); }
  transcurrido(inicio: number): number { return performance.now() - inicio; }

  observarCpu(lado: LadoPercepcion, n: number, ms: number): void {
    this.coste[lado].observarCpu(ms, n);
  }
  #plazoReintentoApertura(): number {
    return performance.now() + Math.min(250 * 2 ** this.#fallosApertura, 5000);
  }
  /** Un fallo transitorio no inactiva la epoca: bloquea con backoff creciente. */
  #registrarFalloApertura(): void {
    this.#falloVigente = true;
    this.#bloqueadoHasta = this.#plazoReintentoApertura();
    this.#fallosApertura++;
  }
  /** true si este lado debe despachar el tick en la GPU. */
  usar(lado: LadoPercepcion, tick: number, filas: number): boolean {
    if (!this.habilitada || this.hilos === 1 || tick < TICKS_PER_DAY || this.#cierre) return false;
    if (performance.now() < this.#bloqueadoHasta) return false;
    if (this.#esperado === tick) return false;
    if (this.#sesion) return this.coste[lado].usarGpu(filas);
    // Apertura perezosa real: sin sesion y bajo el umbral no se precalienta
    // ni se abre ningun contexto CUDA, sea cual sea el controlador de coste.
    if (filas < this.loteMinimo) return false;
    if (!this.#calentando) {
      if (this.coste[lado].puedeUsar(filas)) this.#precalentar();
      return false;
    }
    const listo = Atomics.load(this.#calentando.estado, 0);
    if (listo < 0) { this.#registrarFalloApertura(); this.#soltarPrecalentamiento(); return false; }
    if (listo !== 1 || !this.coste[lado].puedeUsar(filas)) return false;
    return this.abrir() && this.coste[lado].usarGpu(filas);
  }
  #precalentar(): void {
    const ruta = rutaAddonCargado();
    if (!ruta) { this.#registrarFalloApertura(); return; }
    const gpu = indiceGpuConfigurado();
    if (!gpu.ok) { this.ultimoError = gpu.error.mensaje; this.#registrarFalloApertura(); return; }
    try {
      const estado = new Int32Array(new SharedArrayBuffer(4));
      const worker = new Worker(CALENTAR, { eval: true, execArgv: [],
        workerData: { estado: estado.buffer, ruta, indice: gpu.indice, minimo: 512 * 1024 * 1024, firmas: FIRMA_PERCEPCION } });
      worker.on('message', error => { this.ultimoError = String(error); });
      worker.on('error', error => { this.ultimoError = error.message; Atomics.store(estado, 0, -1); });
      worker.on('exit', () => { if (Atomics.load(estado, 0) === 0) Atomics.store(estado, 0, -1); });
      worker.unref();
      this.#calentando = { worker, estado };
      this.medidas.aperturas++;
    } catch (error) { this.ultimoError = String(error); this.#registrarFalloApertura(); }
  }

  /** Ultimo fallo de precalentamiento, apertura o kernel, si hubo uno. */
  ultimoError: string | undefined;

  /** El banco y las pruebas abren explícitamente. El motor llega aquí tras precalentar. */
  abrir(): boolean {
    if (!this.habilitada || this.hilos === 1 || this.#cierre) return false;
    if (this.#sesion) return true;
    const gpu = indiceGpuConfigurado();
    const a = gpu.ok ? DispositivoGpu.abrir(gpu.indice) : gpu;
    if (!a.ok) {
      this.ultimoError = a.error.mensaje;
      this.#registrarFalloApertura();
      this.#soltarPrecalentamiento();
      return false;
    }
    const dispositivo = a.dispositivo;
    try {
      const addon = cargarAddon()!;
      const kernels = FIRMA_PERCEPCION.map((spec, i) => {
        const r = dispositivo.cargarPtx(addon.ptxPercepcion!(i), [spec]);
        if (!r.abiDriver) throw new Error('cuFuncGetParamInfo no disponible');
        return r.fnIdPorNombre.get(spec.nombre)!;
      }) as Sesion['kernels'];
      this.#sesion = { dispositivo, kernels, stream: dispositivo.crearStream(),
        eventos: [dispositivo.crearEvento(), dispositivo.crearEvento()], canales: new Map() };
      if (!this.#calentando) this.medidas.aperturas++;
      this.#fallosApertura = 0;
      this.#bloqueadoHasta = 0;
      this.#falloVigente = false;
      this.#soltarPrecalentamiento();
      return true;
    } catch (error) {
      this.#registrarFalloApertura();
      this.ultimoError = String(error);
      if (!dispositivo.cerrar()) this.#retiradas.push(dispositivo);
      this.#soltarPrecalentamiento();
      return false;
    }
  }
  #soltarPrecalentamiento(): void {
    this.#calentando?.worker.postMessage('cerrar');
    this.#calentando = undefined;
  }

  /** Tabla VRAM del lado; si no cabe, la amplia a la siguiente potencia de dos. */
  tabla(lado: LadoPercepcion, nombre: string, palabras: number): Tabla {
    const canal = this.#canal(lado), previa = canal.tablas.get(nombre);
    if (previa && previa.capacidad >= palabras) return previa;
    const cap = capacidad(palabras);
    if (previa && !canal.residencia.liberarTabla(nombre)) throw new Error(`No se pudo ampliar ${nombre}`);
    const id = canal.residencia.definirTabla(nombre, cap * 8).vramId;
    const tabla = { id, capacidad: cap, marcas: new Map<number, number>() };
    this.medidas.vramBytes += (cap - (previa?.capacidad ?? 0)) * 8;
    canal.tablas.set(nombre, tabla);
    return tabla;
  }
  #canal(lado: LadoPercepcion): Canal {
    const sesion = this.#sesion!;
    let canal = sesion.canales.get(lado);
    if (!canal) {
      canal = { residencia: new ResidenciaVram(sesion.dispositivo), tablas: new Map() };
      sesion.canales.set(lado, canal);
    }
    return canal;
  }
  /** Sube el paquete, aplica los parches, lanza el kernel del lado y baja el resultado. */
  lanzar(lote: Trabajo): PendientePercepcion {
    const { lado, paquete, stride } = lote;
    const sesion = this.#sesion!, { dispositivo: d, stream } = sesion;
    const c = this.#canal(lado), { bytes, rangos } = paquete.cerrar();
    const [tick, despacho, epoca, filas] = paquete.datos;
    if (!filas || epoca !== this.epoca ||
        Array.from(this.#pendientes).some(p => p.tick !== tick || p.lote.lado === lado)) throw new Error('Despacho nativo fuera de fase');
    const b = (tick! & 1) as 0 | 1, bajada = CABECERA * 8 + filas * stride;
    if (!c.entrada || c.entrada.bytesPorBufer < bytes.length) {
      if (c.entrada && !c.entrada.desregistrar()) throw new Error('Staging de entrada ocupado');
      if (c.carga !== undefined && !c.residencia.liberarTabla('paquete')) throw new Error('Paquete GPU ocupado');
      c.entrada = new StagingDoble(capacidad(bytes.length));
      c.entrada.registrar(d);
      c.carga = c.residencia.definirTabla('paquete', c.entrada.bytesPorBufer).vramId;
      this.medidas.vramBytes += c.entrada.bytesPorBufer - (c.bytesCarga ?? 0);
      c.bytesCarga = c.entrada.bytesPorBufer;
    }
    if (!c.salida || c.salida.bytesPorBufer < bajada) {
      if (c.salida && !c.salida.desregistrar()) throw new Error('Staging de salida ocupado');
      c.salida = new StagingDoble(capacidad(bajada));
      c.salida.registrar(d);
    }
    const out = this.tabla(lado, 'resultado', bajada / 8);
    const vd = (vramId: number): ArgKernel => ({ vramId });
    const carga = vd(c.carga!);
    if (this.medirCuda) {
      c.cronometro ??= [d.crearEvento(), d.crearEvento()];
      d.grabarEvento(c.cronometro[0], stream);
    }
    // Validar antes de subir: un parche invalido nunca encola una copia HtoD.
    const capacidadDe = new Map([...c.tablas.values()].map(t => [t.id, t.capacidad]));
    validarIndicesParches(paquete.datos, rangos, capacidadDe);
    const subida = c.residencia.subirSiSucia('paquete', despacho!, bytes, c.entrada, b, stream);
    if (!subida.ticket) throw new Error('El paquete no tiene ticket CUDA');
    for (const r of rangos) d.lanzarKernel1D(sesion.kernels[0], r.n, 64, stream,
      [carga, vd(r.tabla), gpuU32(r.inicio), gpuU32(r.n), gpuU32(capacidadDe.get(r.tabla) ?? 0)]);
    d.lanzarKernel1D(sesion.kernels[lado === 'fauna' ? 1 : 2], Math.ceil(filas / 32), 32, stream, lote.args(carga, vd(out.id)));
    d.copiarDtoH(c.salida.regId!, c.salida.offsetEnRegistro(b), out.id, 0, bajada, stream);
    if (c.cronometro) d.grabarEvento(c.cronometro[1], stream);
    d.grabarEvento(sesion.eventos[b], stream);
    const salida = new DataView(c.salida.sab, c.salida.offsetAlineado + c.salida.offsetEnRegistro(b), bajada);
    const p = { tick: tick!, despacho: despacho!, epoca, filas, lote, ticket: subida.ticket, salida, canal: c, sesion };
    this.#pendientes.add(p);
    this.medidas.subidaBytes += bytes.length;
    this.medidas.bajadaBytes += bajada;
    return p;
  }
  /** Espera el evento del tick una sola vez, confirma los tickets y comprueba el eco CUDA. */
  recibir(p: PendientePercepcion, tick: number): DataView {
    if (p.tick !== tick || p.epoca !== this.epoca || !this.#pendientes.has(p) || this.#sesion !== p.sesion) {
      throw new Error('Resultado nativo de otro tick o época');
    }
    p.esperaMs = 0;
    if (this.#esperado !== tick) {
      const inicio = performance.now();
      p.sesion.dispositivo.esperarEvento(p.sesion.eventos[tick & 1]!);
      this.medidas.esperas++;
      this.#ultimaEspera = performance.now() - inicio;
      // Solo el lado cuyo recibir espero carga con la espera; el otro, 0.
      p.esperaMs = this.#ultimaEspera;
      this.medidas.esperaMs += this.#ultimaEspera;
      this.#esperado = tick;
      for (const otro of this.#pendientes) {
        if (!otro.canal.residencia.confirmar(otro.ticket)) throw new Error('El ticket CUDA no está confirmado');
      }
    }
    const r = p.salida;
    if (r.getFloat64(0, true) !== p.tick || r.getFloat64(8, true) !== p.despacho ||
        r.getFloat64(16, true) !== p.epoca || r.getFloat64(24, true) !== p.filas) throw new Error('Eco CUDA inválido');
    return r;
  }
  /** Consume el pendiente y suma filas, pared y espera al coste de su lado. */
  aceptar(p: PendientePercepcion, ms: number): void {
    if (!this.#pendientes.delete(p)) throw new Error('Resultado CUDA consumido previamente');
    if (p.canal.cronometro) this.medidas.cudaMs += p.sesion.dispositivo.tiempoEventos(...p.canal.cronometro) ?? 0;
    this.medidas.aceptadas += p.filas;
    this.medidas.paredMs += ms;
    const coste = this.coste[p.lote.lado];
    coste.observarParedGpu(ms);
    coste.observarGpu(p.esperaMs ?? 0);
  }
  /** Registra el rechazo, avisa y retira la sesion CUDA de esta epoca. */
  fallar(lado: LadoPercepcion, error: unknown, filas: number): void {
    this.#falloVigente = true;
    this.ultimoError = String(error);
    this.medidas.rechazadas += filas;
    this.coste[lado].observarErrorGpu(this.ultimoError);
    this.#retirarSesion();
    // lint-permitir sin-console-en-mundo: diagnóstico de respaldo al fallar el addon GPU nativo
    console.warn(`V32 GPU 0 (${lado}, época ${this.epoca}): ${this.ultimoError}`);
  }
  #retirarSesion(): void {
    const s = this.#sesion;
    this.#sesion = undefined;
    this.#pendientes.clear();
    this.medidas.vramBytes = 0;
    if (s && !s.dispositivo.cerrar()) this.#retiradas.push(s.dispositivo);
  }
  /** Cierra el precalentamiento, la sesion y los dispositivos que quedaron abiertos. */
  cerrar(): void {
    this.#cierre = true;
    this.#soltarPrecalentamiento();
    this.#retirarSesion();
    this.#retiradas = this.#retiradas.filter(d => !d.cerrar());
  }
}

const porMundo = new WeakMap<World, PercepcionGpu>();
/** Sesion de percepcion ligada al mundo, si ya se creo. */
export function gpuPercepcionDe(mundo: World): PercepcionGpu | undefined { return porMundo.get(mundo); }
/** Cierra la sesion previa y liga una nueva a este mundo y epoca. */
export function ligarGpuPercepcion(mundo: World, hilos: number, epoca: number, habilitada: boolean): void {
  cerrarGpuPercepcion(mundo);
  // CARTA_PERCEPCION_V32_SOLO_CPU=1: V32 activa (Philox en CPU) sin lanzar GPU; para el banco A/B.
  const soloCpu = process.env.CARTA_PERCEPCION_V32_SOLO_CPU === '1';
  if (hilos > 1 && habilitada) porMundo.set(mundo, new PercepcionGpu(hilos, epoca, !soloCpu));
}
/** Cierra y desliga la sesion de percepcion de este mundo. */
export function cerrarGpuPercepcion(mundo: World): void {
  porMundo.get(mundo)?.cerrar();
  porMundo.delete(mundo);
}
