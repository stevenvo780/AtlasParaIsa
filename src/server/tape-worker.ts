/**
 * Hilo `carta-tape`: lee el anillo de fotogramas por Atomics, registra cortes
 * y siembra páginas dormidas sin frenar esa lectura.
 */
import { isMainThread, parentPort, workerData } from 'node:worker_threads';
import { CINTA, type Apertura, type Corte, type Hito, type SeriePunto } from '../shared/cinta.js';
import { CONTROL_ENLACE_BYTES, RANURA_F64, enlaceCinta, type DescriptorEnlace, type EnlaceCinta } from '../shared/fotograma.js';
import type { PaginaDormida } from './cinta/catalogo.js';
import { EscritorCinta, PASO_MAXIMO, type OpcionesEscritor } from './cinta/escritor.js';
import { estadoVista, fotogramaAVista, leerFotograma, type EstadoVista } from './cinta/vista.js';
import type { SucesosFotogramaDirectos } from '../world/motor/fotograma.js';

/** Créditos de cortes en vuelo cuando el enlace no usa ranuras. */
const CREDITOS_CORTES = 16;
/** Intervalo del flush por inactividad y del ajuste de cadencia. */
const FLUSH_MS = 1000;
/** Espera del bucle cuando el anillo no trae fotogramas nuevos. */
const SONDEO_RANURAS_MS = 2;
/** V33 · Claves por lote de la siembra de páginas dormidas: entre lotes el hilo vuelve a leer fotogramas. */
const LOTE_SIEMBRA = 64;

/** Opciones del hilo: las del escritor y, para la siembra de páginas dormidas, el `world.sqlite` del mundo. */
export type OpcionesHiloCinta = OpcionesEscritor & { mundo?: string };

/** Enlace de cortes por puerto: créditos y cadencia inicial, sin ranuras. */
export function crearEnlaceCortes(): DescriptorEnlace {
  // En ola 1 el crédito corresponde a un Corte en vuelo por el puerto. M6 añade las ranuras binarias.
  const descriptor = { control: new SharedArrayBuffer(CONTROL_ENLACE_BYTES), ranuras: [], sucesos: null };
  const enlace = enlaceCinta(descriptor);
  Atomics.store(enlace.creditos, 0, CREDITOS_CORTES);
  Atomics.store(enlace.cadencia, 0, CINTA.pasos[0]);
  return descriptor;
}

/** Sube o baja la cadencia según el atraso del anillo. Devuelve el instante del último atraso. */
export function ajustarCadencia(enlace: EnlaceCinta, leidos: bigint, ahora: number, ultimoAtraso: number): number {
  const paso = Atomics.load(enlace.cadencia, 0);
  const atraso = Atomics.load(enlace.entregados, 0) - leidos;
  const umbral = enlace.ranuras.length ? Math.max(1, Math.min(8, Math.floor(enlace.ranuras.length / 2))) : 8;
  if (atraso > BigInt(umbral)) {
    Atomics.store(enlace.cadencia, 0, Math.min(PASO_MAXIMO, paso * 2));
    return ahora;
  }
  if (atraso === 0n && ahora - ultimoAtraso >= 2000 && paso > CINTA.pasos[0]) {
    Atomics.store(enlace.cadencia, 0, Math.max(CINTA.pasos[0], paso / 2));
    return ahora;
  }
  return ultimoAtraso;
}

/** Mensaje del hilo principal al worker de la cinta. */
export type TapeWorkerRequest = { type: 'abrir'; apertura: Apertura; hitosPrevios: readonly Hito[]; serieInicial?: SeriePunto } | { type: 'corte'; corte: Corte }
  | { type: 'serie'; epoca: number; punto: SeriePunto }
  | { type: 'flush' | 'close'; id: number } | SucesosFotogramaDirectos;
/** Respuesta de `flush` o `close`: fotogramas confirmados y último tick. */
export type TapeWorkerReply = { type: 'reply'; id: number; frames: number; latestTick: number; error?: string };
/** Estado del escritor tras abrir, o el fallo que exige un enlace nuevo. */
export type TapeWorkerStatus = { type: 'estado'; estado: 'ok'; epoca: number }
  | { type: 'estado'; estado: 'error'; motivo: string; reiniciarEnlace: boolean };
/** Lo que el worker publica por `parentPort`. */
export type TapeWorkerMessage = TapeWorkerReply | TapeWorkerStatus;

if (!isMainThread && workerData?.role === 'carta-tape') {
  const port = parentPort!;
  const opciones = workerData.options as OpcionesHiloCinta;
  const enlace = enlaceCinta(workerData.descriptor as DescriptorEnlace);
  const cabeceras = enlace.ranuras.map(r => new Float64Array(r, 0, RANURA_F64.sucesosHasta + 1));
  const directos = enlace.sucesosDirectosBytes !== undefined;
  const lotes = new Map<bigint, SucesosFotogramaDirectos>();
  let escritor: EscritorCinta | undefined;
  let apertura: Apertura | undefined;
  let vista: EstadoVista | undefined;
  let ultimoError: string | undefined;
  let enlaceRoto = false;
  let cerrado = false;
  let previoBinario = -1;
  let leidos = 0n;
  let ultimoAtraso = performance.now();
  let sondeo: NodeJS.Timeout | undefined;
  let desahogo: NodeJS.Immediate | undefined;
  let siembra = 0;

  /**
   * V33 · Al abrir una época sobre un mundo ya corrido, lo que `world.sqlite` tiene dormido pasa a `paginas_dormidas`
   * por lotes, sin frenar la lectura de fotogramas. Un fallo aquí no detiene la cinta: esas páginas caen al terreno
   * generado, como antes de V33 caían las que el archivo había podado.
   */
  async function sembrar(actual: Apertura): Promise<void> {
    const mundo = opciones.mundo;
    if (!mundo) return;
    const turno = ++siembra;
    const vigente = () => turno === siembra && apertura === actual && !!escritor && !enlaceRoto && !cerrado;
    try {
      const { abrirArchivoDormidas } = await import('./cinta/fuente.js');
      const abierta = vigente() ? escritor!.aperturaActual() : undefined;
      const archivo = abierta && abrirArchivoDormidas(mundo);
      if (!abierta || !archivo) return;
      try {
        let lote: PaginaDormida[][] = [];
        for (const grupo of archivo.grupos(abierta.tMundo, abierta.desde)) {
          lote.push(grupo);
          if (lote.length < LOTE_SIEMBRA) continue;
          if (!vigente()) return;
          escritor!.sembrarDormidas(lote);
          lote = [];
          await new Promise(resolve => setImmediate(resolve));
        }
        if (lote.length && vigente()) escritor!.sembrarDormidas(lote);
      } finally { archivo.cerrar(); }
    } catch (error) {
      console.warn(`La cinta no pudo sembrar las páginas dormidas del mundo: ${error instanceof Error ? error.message : error}.`);
    }
  }

  /** Marca el enlace roto, pone los créditos a cero y avisa al hilo principal. */
  function fallar(error: unknown): void {
    if (enlaceRoto) return;
    enlaceRoto = true;
    lotes.clear();
    Atomics.store(enlace.sucesosLeidos, 0, -1n);
    Atomics.store(enlace.creditos, 0, 0);
    Atomics.notify(enlace.sucesosLeidos, 0);
    try { escritor?.close(false); } catch { /* conserva el fallo original de la cinta */ }
    escritor = undefined;
    vista = undefined;
    ultimoError = error instanceof Error ? error.message : String(error);
    port.postMessage({ type: 'estado', estado: 'error', motivo: ultimoError,
      reiniciarEnlace: enlaceRoto } satisfies TapeWorkerStatus);
  }

  /** Ejecuta y, si falla, pasa por `fallar` sin perder el error de la cinta. */
  function ejecutar(accion: () => void): void {
    try { accion(); } catch (error) { fallar(error); }
  }

  /** Lee las ranuras entregadas y registra los fotogramas de la época abierta. */
  function leerRanuras(): boolean {
    if (!apertura || enlaceRoto) return false;
    const actual = apertura;
    const hasta = Atomics.load(enlace.entregados, 0);
    let avance = false;
    while (leidos < hasta) {
      const i = Number(leidos % BigInt(cabeceras.length));
      // El mensaje de apertura y el SAB usan canales distintos: una base nueva puede llegar primero al SAB.
      if (escritor && cabeceras[i]![RANURA_F64.epoca]! > actual.epoca) break;
      const lote = directos ? lotes.get(leidos) : undefined;
      if (directos && !lote) break; // La publicación de la ranura puede preceder al mensaje.
      ultimoAtraso = ajustarCadencia(enlace, leidos, performance.now(), ultimoAtraso);
      try {
        const disponible = leerFotograma(enlace, leidos, (f, sucesos) => ejecutar(() => {
          if (!escritor || f.epoca !== actual.epoca || f.tick < actual.tMundo) return;
          if (!vista && !f.completo) return;
          if (!vista) vista = estadoVista(f.epoca);
          const corte = fotogramaAVista(vista!, f, sucesos, Number(leidos + 1n));
          if (previoBinario >= 0 && f.completo) corte.tilesCambiadas = corte.vista.tiles;
          if (previoBinario >= 0 && f.saltados && corte.t - previoBinario <= PASO_MAXIMO) {
            corte.hitos.push({ t: corte.t, importancia: 1, tipo: 'laguna', laguna: { t0: previoBinario, t1: corte.t } });
          }
          escritor.registrar(corte);
          previoBinario = corte.t;
        }), lote);
        if (!disponible || enlaceRoto) break;
      } catch (error) {
        // Un error de protocolo requiere un enlace nuevo incluso si el escritor se reabre.
        fallar(error);
        break;
      }
      if (directos) lotes.delete(leidos);
      leidos++;
      avance = true;
    }
    return avance;
  }

  /** Drena el anillo y, si no hay más, vuelve a sondear. */
  function bucle(): void {
    if (cerrado || enlaceRoto) return;
    if (leerRanuras()) desahogo = setImmediate(bucle);
    else sondeo = setTimeout(bucle, SONDEO_RANURAS_MS);
  }
  if (cabeceras.length) bucle();
  const timer = setInterval(() => ejecutar(() => {
    escritor?.confirmarPorInactividad();
    ultimoAtraso = ajustarCadencia(enlace, leidos, performance.now(), ultimoAtraso);
  }), FLUSH_MS);

  port.on('message', (message: TapeWorkerRequest) => ejecutar(() => {
    if (enlaceRoto && message.type !== 'flush' && message.type !== 'close') return;
    if (message.type === 'sucesos-directos') {
      if (!directos || lotes.size >= cabeceras.length || message.secuencia !== leidos + BigInt(lotes.size)) {
        throw new Error('Sucesos de cinta por puerto fuera de orden o sin crédito.');
      }
      lotes.set(message.secuencia, message);
      leerRanuras();
    } else if (message.type === 'abrir') {
      if (cabeceras.length && escritor) leerRanuras();
      if (enlaceRoto) return;
      apertura = message.apertura;
      const hitosPrevios = escritor ? message.hitosPrevios : [];
      escritor ??= new EscritorCinta(opciones);
      const epoca = escritor.abrir(apertura, hitosPrevios);
      if (message.serieInicial) escritor.registrarSerie(apertura.epoca, message.serieInicial);
      previoBinario = -1;
      vista = undefined;
      ultimoError = undefined;
      Atomics.store(enlace.cadencia, 0, CINTA.pasos[0]);
      if (cabeceras.length) Atomics.store(enlace.pedirCompleto, 0, 1);
      ultimoAtraso = performance.now();
      port.postMessage({ type: 'estado', estado: 'ok', epoca } satisfies TapeWorkerStatus);
      void sembrar(apertura);
    } else if (message.type === 'corte') {
      if (cabeceras.length) throw new Error('Un enlace por ranuras no acepta cortes por el puerto.');
      ultimoAtraso = ajustarCadencia(enlace, leidos, performance.now(), ultimoAtraso);
      try { escritor?.registrar(message.corte); }
      finally { leidos++; Atomics.add(enlace.creditos, 0, 1); }
    } else if (message.type === 'serie') {
      escritor?.registrarSerie(message.epoca, message.punto);
    } else {
      try {
        let estado = { frames: 0, latestTick: -1 };
        ejecutar(() => {
          if (cabeceras.length) leerRanuras();
          if (escritor) { escritor.flush(); estado = escritor.estado(); }
        });
        const respuesta: TapeWorkerReply = { type: 'reply', id: message.id, ...estado,
          ...(ultimoError === undefined ? {} : { error: ultimoError }) };
        port.postMessage(respuesta);
      } finally {
        if (message.type === 'close') {
          cerrado = true;
          clearTimeout(sondeo);
          clearImmediate(desahogo);
          clearInterval(timer);
          try { escritor?.close(false); } finally { escritor = undefined; port.close(); }
        }
      }
    }
  }));
}
