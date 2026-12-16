/**
 * Hilos lectores de la cinta: cola acotada, cancelación cooperativa por
 * SharedArrayBuffer y terreno nunca activo generado sin abrir `world.sqlite`.
 */
import { existsSync } from 'node:fs';
import { gzipSync } from 'node:zlib';
import { isMainThread, parentPort, Worker, workerData } from 'node:worker_threads';
import type { ChunkReq, CintaMeta } from '../../shared/cinta.js';
import type { TapeChunkEncoding } from '../../shared/tape-delta.js';
import type { Tile, Viewport } from '../../shared/types.js';
import type { perfilEscritorHilo } from './escritor.js';
import { abortoCinta, LectorCinta, type Fondo } from './lector.js';

/** Petición al hilo: metadatos o tramo de la cinta viva, o de la cinta antigua. */
export type PeticionCinta =
  | { tipo: 'meta'; t0?: number; t1?: number; sinSerie?: boolean }
  | { tipo: 'chunk'; req: ChunkReq }
  | { tipo: 'meta-antigua' }
  | { tipo: 'chunk-antiguo'; fromTick: number; count: number; camara?: Viewport; encoding: TapeChunkEncoding };
/**
 * Lo que solo sabe quien sirve: si el escritor dio la cinta por perdida, de qué instancia del mundo es la cinta que
 * vale (otra se lee como vacía) y con qué semilla se genera el fondo del terreno que nunca estuvo activo.
 */
export interface ContextoCinta { gzip: boolean; estado: CintaMeta['estado']; instancia?: string; fondo?: { seed: number; cuencas: number } }
/** Cuerpo ya serializado (JSON o gzip) listo para el HTTP. */
export interface RespuestaCinta { cuerpo: Buffer; gzip: boolean }
/** Directorio de la cinta, presupuesto, modo observador y perfil del grabador. */
export interface OpcionesLectores {
  directorio: string;
  /** V33: ya no se abre. La cinta es autosuficiente (`paginas_dormidas`); se acepta para no romper a quien la pasa. */
  mundo?: string;
  topeBytes: number;
  observerOnly: boolean;
  turbo: boolean;
  perfilGrabacion?: ReturnType<typeof perfilEscritorHilo>;
  /** Hilos para los tramos; los metadatos tienen uno aparte. */
  hilos?: number;
}

/** Peticiones que esperan hilo, por clase: más allá se responde que la cinta está ocupada. */
export const MAX_ESPERA = 32;

type Mensaje = { id: number; peticion: PeticionCinta; contexto: ContextoCinta };
type Respuesta = { id: number; cuerpo: Uint8Array; gzip: boolean } | { id: number; error: string };
interface Trabajo { mensaje: Mensaje; resolve(r: RespuestaCinta): void; reject(e: Error): void; soltar(): void; hilo?: Hilo }
/** `cancelar`: el id del trabajo en curso que el cliente abandonó (0, ninguno). El hilo lo mira en cada fotograma. */
interface Hilo { worker: Worker; trabajo?: Trabajo; cancelar: Int32Array }

const esMeta = (p: PeticionCinta): boolean => p.tipo === 'meta' || p.tipo === 'meta-antigua';
const abortado = abortoCinta;

/**
 * Hilos lectores: el hilo HTTP solo valida y escribe bytes. Los metadatos van a un hilo propio, así un salto nunca los
 * retiene; los tramos, a los demás, de uno en uno por hilo y en orden de llegada. Lo que espera es acotado y se retira
 * si el cliente cierra antes (arrastrar el cabezal cancela los saltos anteriores); lo que ya corre se corta en el
 * siguiente fotograma (V33: cancelación cooperativa por `SharedArrayBuffer`) y el hilo queda libre para lo que sigue.
 * Un hilo que cae rechaza lo suyo y se relanza para lo que espera.
 */
export class LectoresCinta {
  /** [0] metadatos; el resto, tramos. */
  private readonly hilos: (Hilo | undefined)[];
  private readonly colas: [Trabajo[], Trabajo[]] = [[], []];
  private siguiente = 0;
  private cerrado = false;

  constructor(private readonly opciones: OpcionesLectores) {
    this.hilos = Array.from({ length: 1 + (opciones.hilos ?? 2) }, () => undefined);
  }

  private lanzar(i: number): Hilo {
    let moduleURL = new URL('./lector-worker.js', import.meta.url);
    const sourceLoader = new URL(import.meta.url).pathname.endsWith('.ts');
    if (sourceLoader && !existsSync(moduleURL)) moduleURL = new URL('./lector-worker.ts', import.meta.url);
    const cancelar = new Int32Array(new SharedArrayBuffer(4));
    const worker = new Worker(`
      const { workerData } = require('node:worker_threads');
      (async () => {
        if (workerData.loaderURL) (await import(workerData.loaderURL)).register();
        await import(workerData.moduleURL);
      })().catch(error => { setImmediate(() => { throw error; }); });
    `, { eval: true, execArgv: [], name: 'carta-lector', workerData: { role: 'carta-lector', moduleURL: moduleURL.href,
      loaderURL: sourceLoader ? import.meta.resolve('tsx/esm/api') : undefined, opciones: this.opciones, metadatos: i === 0,
      cancelar: cancelar.buffer } });
    const hilo: Hilo = { worker, cancelar };
    const caer = (error: Error) => {
      if (this.hilos[i] !== hilo) return;
      this.hilos[i] = undefined;
      hilo.trabajo?.reject(error);
      hilo.trabajo = undefined;
      this.despachar();
    };
    worker.on('message', (r: Respuesta) => {
      const t = hilo.trabajo;
      if (!t || t.mensaje.id !== r.id) return;
      hilo.trabajo = undefined;
      if ('error' in r) t.reject(new Error(r.error));
      else t.resolve({ cuerpo: Buffer.from(r.cuerpo.buffer, r.cuerpo.byteOffset, r.cuerpo.byteLength), gzip: r.gzip });
      this.despachar();
    });
    worker.on('error', caer);
    worker.on('exit', code => caer(new Error(`El lector de la cinta terminó (código ${code}).`)));
    // Un hilo ocioso no retiene el proceso; uno con trabajo sí, o la espera quedaría sin bucle que la resuelva.
    worker.unref();
    return this.hilos[i] = hilo;
  }

  private despachar(): void {
    if (this.cerrado) return;
    this.hilos.forEach((h, i) => {
      const cola = this.colas[i ? 1 : 0];
      if (h?.trabajo) return;
      if (!cola.length) { h?.worker.unref(); return; }
      const hilo = h ?? this.lanzar(i), t = cola.shift()!;
      hilo.trabajo = t;
      t.hilo = hilo;
      Atomics.store(hilo.cancelar, 0, 0);
      hilo.worker.ref();
      hilo.worker.postMessage(t.mensaje);
    });
  }

  /** Encola la petición; aborta si el cliente se va. */
  leer(peticion: PeticionCinta, contexto: ContextoCinta, senal?: AbortSignal): Promise<RespuestaCinta> {
    if (this.cerrado) return Promise.reject(new Error('Los lectores de la cinta están cerrados.'));
    if (senal?.aborted) return Promise.reject(abortado());
    const cola = this.colas[esMeta(peticion) ? 0 : 1];
    if (cola.length >= MAX_ESPERA) return Promise.reject(new Error('La cinta tiene demasiadas peticiones en espera.'));
    // Los hilos arrancan juntos: uno que nace para atender una petición tardaría lo que tarda en cargar.
    this.hilos.forEach((h, i) => { if (!h) this.lanzar(i); });
    return new Promise((resolve, reject) => {
      const quitar = () => {
        const i = cola.indexOf(t);
        if (i >= 0) { cola.splice(i, 1); reject(abortado()); return; }
        // En curso: el hilo lo ve en el siguiente fotograma y contesta con error; hasta entonces sigue ocupado.
        if (t.hilo?.trabajo === t) { Atomics.store(t.hilo.cancelar, 0, t.mensaje.id); t.reject(abortado()); }
      };
      // El id viaja por el `Int32Array` de cancelación: da la vuelta en 1..2³¹−1 y nunca desborda (0 = nada que cancelar).
      this.siguiente = (this.siguiente % 0x7fffffff) + 1;
      const t: Trabajo = { mensaje: { id: this.siguiente, peticion, contexto },
        resolve: r => { t.soltar(); resolve(r); }, reject: e => { t.soltar(); reject(e); },
        soltar: () => senal?.removeEventListener('abort', quitar) };
      senal?.addEventListener('abort', quitar, { once: true });
      cola.push(t);
      this.despachar();
    });
  }

  /** Rechaza lo que espera y termina los hilos. */
  async close(): Promise<void> {
    this.cerrado = true;
    for (const cola of this.colas) for (const t of cola.splice(0)) t.reject(new Error('Los lectores de la cinta están cerrados.'));
    await Promise.all(this.hilos.map(h => h?.worker.terminate()));
  }
}

if (!isMainThread && workerData?.role === 'carta-lector') {
  const opciones = workerData.opciones as OpcionesLectores;
  const perfil = opciones.perfilGrabacion;
  const grabacion = perfil && { bloqueL0: perfil.fotogramasBloqueL0, cuantizada: perfil.cuantizarTeselas };
  const lector = new LectorCinta(opciones.directorio);
  const cancelar = new Int32Array(workerData.cancelar as SharedArrayBuffer);
  // El reproductor siempre pide cámara: el generador del fondo se carga al arrancar el hilo de tramos.
  let generador = workerData.metadatos ? undefined : crearGeneradorFondo();
  generador?.catch(() => undefined); // el fallo llega a quien pida una cámara, no tumba el hilo
  const port = parentPort!;
  port.on('message', async ({ id, peticion: p, contexto: c }: Mensaje) => {
    const cancelado = (): boolean => Atomics.load(cancelar, 0) === id;
    try {
      let fondo: Fondo | undefined;
      if (c.fondo && (p.tipo === 'chunk' && p.req.w !== undefined || p.tipo === 'chunk-antiguo' && p.camara)) {
        fondo = (await (generador ??= crearGeneradorFondo()))(c.fondo.seed, c.fondo.cuencas);
      }
      if (cancelado()) throw abortoCinta();
      const json = p.tipo === 'meta' ? JSON.stringify({ ...lector.meta(p, c.estado, opciones.topeBytes, c.instancia), ...grabacion })
        : p.tipo === 'chunk' ? lector.chunk(p.req, fondo, c.instancia, cancelado)
          : p.tipo === 'meta-antigua' ? lector.metaAntigua(opciones, c.instancia)
            : lector.chunkAntiguo(p.fromTick, p.count, p.camara, p.encoding, fondo, c.instancia, cancelado);
      // Ni gzip ni copia para quien ya se fue.
      if (cancelado()) throw abortoCinta();
      const datos = c.gzip ? gzipSync(json, { level: 3 }) : Buffer.from(json);
      // Copia propia: un Buffer pequeño vive en la reserva compartida de Node y no se puede transferir.
      const cuerpo = new Uint8Array(datos.length);
      cuerpo.set(datos);
      port.postMessage({ id, cuerpo, gzip: c.gzip } satisfies Respuesta, [cuerpo.buffer]);
    } catch (error) {
      port.postMessage({ id, error: error instanceof Error ? error.message : String(error) } satisfies Respuesta);
    }
  });
}

/**
 * V33 · El terreno que nunca estuvo activo, como lo genera el motor al crearlo: chunk generado, ecosistema inicial y
 * proyección pública. Puro: depende solo de la semilla y de las cuencas. Lo que estuvo activo
 * y se durmió no pasa por aquí, lo pinta `paginas_dormidas`; esta función ya no abre `world.sqlite`.
 */
export async function crearGeneradorFondo(): Promise<(seed: number, cuencas: number) => Fondo> {
  const [{ CHUNK_SIZE, generateChunk }, { initializeEcosystem }, { projectMirrorTile }] = await Promise.all([
    import('../../world/terrain.js'), import('../../world/ecosystem.js'), import('../sim-worker.js')]);
  type Chunk = ReturnType<typeof generateChunk>;
  const generados = new Map<string, Chunk>();
  return (seed, cuencas) => (x, y): Tile => {
    const cx = Math.floor(x / CHUNK_SIZE), cy = Math.floor(y / CHUNK_SIZE), k = `${seed}:${cuencas}:${cx},${cy}`;
    let chunk = generados.get(k);
    if (chunk) generados.delete(k);
    else {
      chunk = generateChunk(seed, cx, cy, cuencas);
      if (generados.size >= 128) generados.delete(generados.keys().next().value!);
    }
    generados.set(k, chunk);
    return projectMirrorTile(initializeEcosystem(seed, chunk.tiles[(y - cy * CHUNK_SIZE) * CHUNK_SIZE + x - cx * CHUNK_SIZE]!, cuencas));
  };
}
