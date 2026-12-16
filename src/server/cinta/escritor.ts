/**
 * Grabador de la cinta: abre épocas, registra cortes, siembra páginas dormidas y confirma
 * bloques CNT2 por nivel, podando contra `topeBytes` y `RESERVA_DISCO` antes de cada append.
 */
import { existsSync, realpathSync, renameSync, statSync } from 'node:fs';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { randomUUID } from 'node:crypto';
import { CINTA, type Apertura, type EntradaCatalogo, type Hito, type Nivel, type SeriePunto } from '../../shared/cinta.js';
import type { PersonView, Tile, WorldView } from '../../shared/types.js';
import {
  CatalogoCinta, cuerpoDormida, linaje, MAX_SEGMENTO, NIVELES, sincronizarDirectorio,
  type FilaDormida, type PaginaDormida, type PuntoEscritura,
} from './catalogo.js';
import { clientDelta, crearCodificadorBloque, cotaIndiceBloque } from './formato.js';
import { CuerpoBloqueCinta } from './bloque-temporal.js';
import { claveDeTexto, claveTesela, EspejoTeselas } from './espejo-teselas.js';
import { podar, RESERVA_DISCO } from './poda.js';
import { cuantizadaIgual, cuantizarTeselaCinta, reducidaIgual, reducir, reducirTesela, teselaIgual } from './reducir.js';
import type { CorteConBajas } from './vista.js';

/** Fotogramas por bloque en L1–L4. */
const FOTOGRAMAS_BLOQUE = 32;
/**
 * Un salto L0 reconstruye como máximo una delta desde la clave del bloque: es el contrato de V23 (las pruebas
 * v23-cinta-* fijan las claves cada 2 fotogramas). El hilo puede pedir bloques más largos (`fotogramasBloqueL0`),
 * porque con las teselas cuantizadas una delta cuesta lo que cambió y la clave se amortiza.
 */
export const FOTOGRAMAS_BLOQUE_L0 = 2;
/** Tope de `fotogramasBloqueL0`: un salto L0 nunca reconstruye más de 31 deltas. */
export const MAX_FOTOGRAMAS_BLOQUE_L0 = 32;
/** Fotogramas L0 por bloque en el perfil del hilo (`CARTA_CINTA_BLOQUE_L0`). */
export const BLOQUE_L0_HILO = 16;

/** Perfil del grabador del servidor. El escritor directo conserva los valores por defecto de V23. */
export function perfilEscritorHilo() {
  const valor = Number(process.env.CARTA_CINTA_BLOQUE_L0 ?? BLOQUE_L0_HILO);
  const fotogramasBloqueL0 = Number.isSafeInteger(valor) && valor >= 1 && valor <= MAX_FOTOGRAMAS_BLOQUE_L0 ? valor : BLOQUE_L0_HILO;
  return { fotogramasBloqueL0, cuantizarTeselas: process.env.CARTA_CINTA_CUANTIZAR !== '0' };
}

/** Lado de una página (chunk) de la cinta, en teselas: el de `CHUNK_SIZE` y `PAGE_SIDE`. */
const LADO_PAGINA = 16;
/** Clave de página `cx,cy` de la tesela. */
const paginaDe = (t: Pick<Tile, 'x' | 'y'>): string => `${Math.floor(t.x / LADO_PAGINA)},${Math.floor(t.y / LADO_PAGINA)}`;
/** Tope de RAM del cuerpo de un bloque antes de derramar al temporal. */
const PRESUPUESTO_CUERPO_BLOQUE = 16 * 1024 ** 2;
/** Salto de ticks que, sin hito de laguna, cierra bloques y declara laguna. */
export const PASO_MAXIMO = 32;
/**
 * Directorio de la cinta del mundo: `cinta/` junto al sqlite, o `CARTA_CINTA_DIR` absoluto,
 * ya creado y fuera del directorio que contiene el mundo.
 */
export function cintaDeMundo(worldPath: string, directorio?: string): string {
  if (!directorio) return join(dirname(worldPath), 'cinta');
  if (!isAbsolute(directorio)) throw new Error('CARTA_CINTA_DIR debe ser una ruta absoluta.');
  if (!statSync(directorio, { throwIfNoEntry: false })?.isDirectory()) {
    throw new Error('CARTA_CINTA_DIR debe ser un directorio ya creado en el volumen de la cinta.');
  }
  const cinta = realpathSync.native(directorio);
  const mundo = dirname(resolve(worldPath));
  const datos = existsSync(mundo) ? realpathSync.native(mundo) : mundo;
  const desdeCinta = relative(cinta, datos);
  // El escritor puede mover una cinta huérfana al abrir una instancia nueva.
  if (!isAbsolute(desdeCinta) && desdeCinta !== '..' && !desdeCinta.startsWith(`..${sep}`)) {
    throw new Error('CARTA_CINTA_DIR debe estar separado del directorio que contiene el mundo.');
  }
  return cinta;
}

/** Bloque CNT2 abierto de un nivel: cuerpo, codificador y cota del índice. */
interface BloquePendiente {
  cuerpo: CuerpoBloqueCinta;
  codificador: ReturnType<typeof crearCodificadorBloque>;
  previo: WorldView;
  fotogramas: number;
  cabe: ReturnType<typeof cotaIndiceBloque>;
}
/** Opciones del grabador: directorio, presupuesto, ganchos de prueba y perfil L0. */
export interface OpcionesEscritor {
  directorio: string;
  topeBytes?: number;
  memoriaCuerpoBloqueBytes?: number;
  puntoEscritura?: (p: PuntoEscritura) => void;
  /** Fotogramas por bloque de L0 (2 por defecto, hasta `MAX_FOTOGRAMAS_BLOQUE_L0`). La inactividad de 900 ms
   * sigue cerrando antes el bloque abierto para el borde vivo. */
  fotogramasBloqueL0?: number;
  /** Graba las teselas cuantizadas (`cuantizarTeselaCinta`): una página viva solo reemite lo que el mapa y el
   * inspector distinguen. Sin ella, el escritor graba exacto lo que recibe (contrato de V23). */
  cuantizarTeselas?: boolean;
}

/** Escribe una instancia: cortes, flujos, siembra de dormidas y bloques por nivel. Tras un fallo deja de aceptar cortes. */
export class EscritorCinta {
  private catalogo: CatalogoCinta;
  private readonly tope: number;
  private readonly margen: number;
  private readonly memoriaCuerpoBloque: number;
  private readonly bloqueL0: number;
  private readonly cuantizar: (t: Tile) => Tile;
  /** `isDeepStrictEqual(previa, cuantizar(t))` sin construir la cuantizada. */
  private readonly igualGrabada: (previa: Tile | undefined, t: Tile, previaPropia: boolean) => boolean;
  // Las teselas se siguen por coordenada para que un fotograma cueste lo que cambió y no lo que el mundo mide:
  // el espejo de L0, lo último grabado en L1 y L2, y lo tocado desde el último fotograma de L0, L1 y L2.
  private readonly espejo = new EspejoTeselas();
  /** Inspección de las pruebas de V23 (B1), que miran el espejo por su texto `"x,y"`: solo lectura. */
  get teselas() { return this.espejo.inspeccion(0); }
  /** Último grabado en L1 y L2, por coordenada. */
  get grabadas() { return [this.espejo.inspeccion(1), this.espejo.inspeccion(2)]; }
  /** Coordenadas sucias de L0, L1 y L2 desde el último fotograma de cada nivel. */
  get sucias() { return [0, 1, 2].map(n => this.espejo.inspeccion(n as 0 | 1 | 2, true)); }
  /** Bajas pendientes por nivel, con el texto `"x,y"` que llegó en el corte (es lo que viaja en `removedTiles`). */
  private readonly retiradas = [new Set<string>(), new Set<string>(), new Set<string>()];
  private readonly notables = new Set<string>();
  private readonly bloques: (BloquePendiente | undefined)[] = [];
  private readonly proximos: number[] = [];
  private readonly serie: SeriePunto[] = [];
  private readonly hitos: Hito[] = [];
  private readonly entradas: EntradaCatalogo[] = [];
  /** Páginas retiradas pendientes de su fila: se confirman con los flujos, antes que el bloque que las retira. */
  private readonly dormidas: FilaDormida[] = [];
  private proximaSerie = 0;
  private entradaEpoca: number | undefined;
  private epoca = -1;
  private tMundo = 0;
  private ultimoTick = -1;
  private ultimaSecuencia = -1;
  private fallo: { causa: unknown } | undefined;
  private ultimoCorteEn = -Infinity;
  private l0AbiertoEn = -Infinity;

  /** Valida presupuesto, fotogramas L0 y abre el catálogo del directorio. */
  constructor(private readonly opciones: OpcionesEscritor) {
    this.tope = opciones.topeBytes ?? CINTA.topeBytes;
    if (!Number.isSafeInteger(this.tope) || this.tope <= 0) throw new Error('Presupuesto de cinta inválido.');
    this.memoriaCuerpoBloque = opciones.memoriaCuerpoBloqueBytes ?? PRESUPUESTO_CUERPO_BLOQUE;
    if (!Number.isSafeInteger(this.memoriaCuerpoBloque) || this.memoriaCuerpoBloque < 0) {
      throw new Error('Presupuesto de memoria para el bloque de cinta inválido.');
    }
    this.bloqueL0 = opciones.fotogramasBloqueL0 ?? FOTOGRAMAS_BLOQUE_L0;
    this.cuantizar = opciones.cuantizarTeselas ? cuantizarTeselaCinta : t => t;
    this.igualGrabada = opciones.cuantizarTeselas ? cuantizadaIgual : teselaIgual;
    if (!Number.isSafeInteger(this.bloqueL0) || this.bloqueL0 < 1 || this.bloqueL0 > MAX_FOTOGRAMAS_BLOQUE_L0) {
      throw new Error('Fotogramas por bloque de L0 inválidos.');
    }
    this.margen = Math.min(16 * 1024 ** 2, Math.max(64 * 1024, Math.floor(0.02 * this.tope)));
    this.catalogo = new CatalogoCinta(opciones.directorio, opciones.puntoEscritura);
  }

  /** Abre época (renombra cinta huérfana si cambia la instancia), poda y vacía el espejo. */
  abrir(a: Apertura, hitosPrevios: readonly Hito[] = []): number {
    if (!a.instanciaId || !Number.isSafeInteger(a.epoca) || a.epoca < 0 || !Number.isSafeInteger(a.tMundo) || a.tMundo < 0) {
      throw new Error('Apertura de cinta inválida.');
    }
    if (hitosPrevios.length && this.entradaEpoca === undefined) throw new Error('No hay época anterior para los hitos pendientes.');
    for (const hito of hitosPrevios) this.hitos.push(hito);
    this.flush();
    const anterior = this.catalogo.ultimaEpoca();
    if (anterior && anterior.instanciaId !== a.instanciaId) {
      const path = this.catalogo.directorio;
      this.catalogo.db.close();
      renameSync(path, `${path}.huerfana-${Date.now()}-${randomUUID()}`);
      sincronizarDirectorio(dirname(path));
      this.catalogo = new CatalogoCinta(path, this.opciones.puntoEscritura);
    }
    podar(this.catalogo, this.tope, undefined, 0, { margen: this.margen });
    this.epoca = this.catalogo.abrir(a);
    this.entradaEpoca = a.epoca;
    this.tMundo = a.tMundo;
    this.ultimoTick = -1;
    this.proximos.fill(0);
    this.proximaSerie = 0;
    this.olvidarTeselas();
    this.notables.clear();
    return this.epoca;
  }

  /** Vacía el espejo y las bajas pendientes al abrir época o al primer corte completo. */
  private olvidarTeselas(): void {
    this.espejo.limpiar();
    for (const claves of this.retiradas) claves.clear();
  }

  /** Teselas del nivel que cambiaron desde su fotograma anterior; el orden de inserción es el del aplicador compartido. */
  private parcheTeselas(nivel: Nivel): { teselas: Tile[]; lineas?: string[] } {
    if (nivel === 0) return this.espejo.parcheL0();
    if (nivel > 2) return { teselas: [] };
    const n = nivel as 1 | 2;
    // Se compara contra lo grabado sin construir la reducida; solo se construye la que entra al parche.
    return { teselas: this.espejo.parche(n, (grabada, viva, propias) => reducidaIgual(n, grabada, viva, propias), viva => reducirTesela(n, viva)!) };
  }

  /** Quita de `notables` a quien ya no vive: L3 no crece con la historia de la época. */
  private olvidarAusentes(personas: readonly PersonView[]): void {
    const vivas = new Set(personas.map(p => p.id));
    for (const id of this.notables) if (!vivas.has(id)) this.notables.delete(id);
  }

  /** Teselas de clave para abrir un bloque del nivel. */
  private teselasDe(nivel: Nivel): { teselas: Tile[]; lineas?: string[] } {
    if (nivel === 0) return this.espejo.baseL0();
    return { teselas: nivel > 2 ? [] : this.espejo.valores(nivel as 1 | 2) };
  }

  /** Incorpora un corte en secuencia; las teselas retiradas duermen su página y las deltas van al bloque del nivel. */
  registrar(corte: CorteConBajas, serieAutomatica = true): void {
    this.comprobarActivo();
    const completo = corte.tilesCambiadas === 'todas';
    if (this.entradaEpoca === undefined || corte.epoca !== this.entradaEpoca
      || !Number.isSafeInteger(corte.seq) || corte.seq <= this.ultimaSecuencia || !Number.isSafeInteger(corte.t)
      || corte.t < this.tMundo || corte.t <= this.ultimoTick || corte.vista.tick !== corte.t
      || completo !== (this.ultimoTick < 0) || corte.serie.hz !== corte.hz) throw new Error('Corte fuera de época, secuencia o tick.');
    try { this.registrarCorte(corte, completo, serieAutomatica); }
    catch (error) { this.abortar(error); }
  }

  /** Aplica un corte ya validado: lagunas, dormidas, deltas y bloques por nivel. */
  private registrarCorte(corte: CorteConBajas, completo: boolean, serieAutomatica: boolean): void {
    const anterior = this.ultimoTick < 0 ? this.tMundo : this.ultimoTick;
    const declarada = corte.hitos.some(h => h.tipo === 'laguna' && h.laguna.t0 === anterior && h.laguna.t1 === corte.t);
    if (declarada || corte.t - anterior > (this.ultimoTick < 0 ? 0 : PASO_MAXIMO)) {
      this.flush();
      if (!declarada) this.hitos.push({ t: corte.t, importancia: 1, tipo: 'laguna', laguna: { t0: anterior, t1: corte.t } });
    }
    this.ultimaSecuencia = corte.seq;
    this.ultimoTick = corte.t;
    this.ultimoCorteEn = performance.now();
    if (completo) this.olvidarTeselas();
    const cambiadas = corte.tilesCambiadas === 'todas' ? corte.vista.tiles : corte.tilesCambiadas;
    if (corte.tilesRetiradas?.length) {
      const activas = new Set(cambiadas.map(t => claveTesela(t.x, t.y)));
      // Lo último que L0 grabó de cada página que se duerme es lo que la cinta pinta mientras duerme.
      const finales = new Map<string, Tile[]>();
      for (const texto of corte.tilesRetiradas) {
        const clave = claveDeTexto(texto);
        if (activas.has(clave)) continue;
        const { final, niveles } = this.espejo.retirar(clave);
        if (final) {
          const pagina = paginaDe(final);
          let lista = finales.get(pagina);
          if (!lista) finales.set(pagina, lista = []);
          lista.push(final);
        }
        for (let i = 0; i < 3; i++) if (niveles & (1 << i) && this.bloques[i]) this.retiradas[i]!.add(texto);
      }
      for (const [clave, teselas] of finales) this.dormidas.push({ clave, t: corte.t, cuerpo: cuerpoDormida(teselas) });
    }
    const { espejo, igualGrabada, cuantizar } = this;
    // Cuantizar no toca `x` ni `y`: la clave sale de la tesela recibida.
    for (const original of cambiadas) espejo.ingresar(claveTesela(original.x, original.y), original, igualGrabada, cuantizar);
    for (const hito of corte.hitos) {
      this.hitos.push(hito);
      if (hito.tipo === 'suceso' && hito.importancia > 0) for (const id of hito.suceso.actors) this.notables.add(id);
    }
    for (const entrada of corte.catalogo) this.entradas.push(entrada);
    if (serieAutomatica && corte.t >= this.proximaSerie) this.registrarSerie(corte.epoca, { t: corte.t, ...corte.serie });
    const sinTeselas = { ...corte.vista, tiles: [] };
    for (const nivel of NIVELES) {
      if (nivel > 0 && corte.t < (this.proximos[nivel] ?? 0)) continue;
      const paso = CINTA.pasos[nivel];
      this.proximos[nivel] = (Math.floor(corte.t / paso) + 1) * paso;
      if (nivel === 3) this.olvidarAusentes(corte.vista.people);
      // Las deltas se calculan sin teselas y llevan aparte el parche por coordenada.
      const vista = reducir(nivel, sinTeselas, this.notables);
      const { teselas: parche, lineas } = this.parcheTeselas(nivel);
      const retiradas = [...this.retiradas[nivel] ?? []];
      this.retiradas[nivel]?.clear();
      const bloque = this.bloques[nivel];
      if (bloque) {
        const delta = clientDelta(bloque.previo, vista);
        if (parche.length) delta.tilesPatch = parche;
        if (retiradas.length) delta.removedTiles = retiradas;
        if (bloque.cabe(delta)) {
          bloque.codificador.agregar(delta, parche.length ? lineas : undefined);
          bloque.previo = vista;
          bloque.fotogramas++;
          if (bloque.fotogramas >= (nivel === 0 ? this.bloqueL0 : FOTOGRAMAS_BLOQUE)) this.escribir(nivel);
          continue;
        }
        this.escribir(nivel);
      }
      const { teselas: tiles, lineas: lineasBase } = this.teselasDe(nivel);
      const base = { ...vista, tiles };
      const cabe = cotaIndiceBloque(base);
      const cuerpo = new CuerpoBloqueCinta(this.catalogo.directorio, this.memoriaCuerpoBloque, RESERVA_DISCO + this.margen);
      try {
        const codificador = crearCodificadorBloque(nivel, base, parte => cuerpo.agregar(parte), lineasBase);
        this.bloques[nivel] = { cuerpo, codificador, previo: vista, cabe, fotogramas: 1 };
        if (nivel === 0) this.l0AbiertoEn = performance.now();
      } catch (error) {
        try { cuerpo.cerrar(); } catch { /* conserva el fallo de codificación */ }
        throw error;
      }
    }
  }

  /** Encola un punto de serie; se publica con los flujos, no en el bloque. */
  registrarSerie(epoca: number, punto: SeriePunto): void {
    this.comprobarActivo();
    if (epoca !== this.entradaEpoca || !Number.isSafeInteger(punto.t) || punto.t < this.tMundo || punto.t < this.proximaSerie) {
      throw new Error('Punto de serie fuera de época o cadencia.');
    }
    this.serie.push(punto);
    this.proximaSerie = (Math.floor(punto.t / CINTA.seriePaso) + 1) * CINTA.seriePaso;
  }

  /** Confirma flujos, poda y anexa el bloque (el catálogo publica bytes ya en disco). */
  private escribir(nivel: Nivel): void {
    const bloque = this.bloques[nivel];
    if (!bloque) return;
    this.confirmarFlujos();
    const { cuerpo, codificador } = bloque;
    const { indice, bytes } = codificador.cerrar();
    const ultimo = this.catalogo.segmentos().filter(s => s.nivel === nivel).at(-1);
    const segmento = ultimo?.epoca === this.epoca && ultimo.bytes + bytes <= MAX_SEGMENTO ? ultimo : undefined;
    cuerpo.prepararDestino(bytes);
    podar(this.catalogo, this.tope, nivel, bytes, { margen: this.margen });
    this.catalogo.escribirBloqueLeido(this.epoca, cuerpo.lector(indice, bytes), bytes, segmento);
    this.bloques[nivel] = undefined;
    if (nivel === 0) this.l0AbiertoEn = -Infinity;
    cuerpo.cerrar();
  }

  /** Publica serie, hitos, catálogo y páginas dormidas pendientes (podando antes el disco que ocupan). */
  confirmarFlujos(): void {
    this.comprobarActivo();
    try { this.escribirFlujos(); } catch (error) { this.abortar(error); }
  }

  /** Publica serie, hitos, catálogo y dormidas pendientes tras podar su ocupación. */
  private escribirFlujos(): void {
    if (this.serie.length || this.hitos.length || this.entradas.length || this.dormidas.length) {
      // Los flujos sin adelgazamiento también ocupan disco. Reserva sus páginas antes de publicar el lote.
      let bytes = Buffer.byteLength(JSON.stringify([this.serie, this.hitos, this.entradas]));
      for (const d of this.dormidas) bytes += d.cuerpo.byteLength + d.clave.length + 32;
      podar(this.catalogo, this.tope, undefined, bytes * 3, { margen: this.margen });
      this.catalogo.flujos(this.epoca, this.serie, this.hitos, this.entradas, this.dormidas);
      this.serie.length = this.hitos.length = this.entradas.length = this.dormidas.length = 0;
    }
  }

  /**
   * Siembra lo que el mundo ya tenía dormido al abrir esta época (chunks archivados en `world.sqlite` antes de
   * que la cinta los viera retirarse): cada grupo, las versiones de una clave en orden de tick, todas ≤ `tMundo`. Si
   * la cinta ya tiene una fila visible para la clave, manda la cinta. Devuelve las filas añadidas.
   */
  sembrarDormidas(grupos: Iterable<readonly PaginaDormida[]>): number {
    this.comprobarActivo();
    if (this.entradaEpoca === undefined) throw new Error('La cinta no tiene una época abierta para sembrar.');
    const cuantizar = this.cuantizar;
    // Un grupo que no es una lista se omite; uno con páginas que no son objetos, con `teselas` que no es lista o con algún
    // elemento de `teselas` que no es un objeto (p. ej. `null`) pasa tal cual, porque `catalogo.sembrarDormidas` lo descarta
    // con su aviso sin abortar los demás. Cuantizarlo aquí lanzaría un TypeError y tiraría toda la siembra.
    const cuantizados = function* () {
      for (const grupo of grupos) {
        if (!Array.isArray(grupo)) continue;
        const valido = grupo.every(p => p !== null && typeof p === 'object' && Array.isArray(p.teselas)
          && (p.teselas as unknown[]).every(t => t !== null && typeof t === 'object'));
        yield valido ? grupo.map(p => ({ ...p, teselas: p.teselas.map(cuantizar) })) : grupo;
      }
    };
    return this.catalogo.sembrarDormidas(this.epoca, this.tMundo, cuantizados());
  }

  /** Época abierta y su `tMundo`, y el primer tick de la historia que ve (para acotar la siembra). */
  aperturaActual(): { epoca: number; tMundo: number; desde: number } | undefined {
    if (this.entradaEpoca === undefined) return undefined;
    const epocas = this.catalogo.db.prepare('SELECT id,tMundo FROM epocas').all() as unknown as { id: number; tMundo: number }[];
    const desde = Math.min(this.tMundo, ...linaje(epocas, this.epoca).map(e => e.tMundo));
    return { epoca: this.epoca, tMundo: this.tMundo, desde };
  }

  /** El reloj confirma flujos; L0 parcial cierra cada segundo (900 ms) para que Borde vivo y turbo
   * publiquen al día, y solo una pausa real (`inactividadMs`) cierra bloques L1–L4 incompletos. */
  confirmarPorInactividad(ahora = performance.now(), inactividadMs = 30_000, inactividadL0Ms = 900): void {
    this.confirmarFlujos();
    if (ahora - this.ultimoCorteEn >= inactividadMs) {
      this.flush();
    } else if (this.bloques[0] && (ahora - this.l0AbiertoEn >= inactividadL0Ms || ahora - this.ultimoCorteEn >= inactividadL0Ms)) {
      try { this.escribir(0); } catch (error) { this.abortar(error); }
    }
  }

  /** Confirma flujos y cierra los bloques abiertos de todos los niveles. */
  flush(): void {
    this.comprobarActivo();
    try {
      this.confirmarFlujos();
      for (const nivel of NIVELES) this.escribir(nivel);
    } catch (error) { this.abortar(error); }
  }

  /** Relanza la causa si un fallo anterior cerró el grabador. */
  private comprobarActivo(): void {
    if (this.fallo) throw this.fallo.causa;
  }

  /** Cierra los temporales de los bloques abiertos. */
  private descartarBloques(): void {
    const errores: unknown[] = [];
    for (const bloque of this.bloques.splice(0)) {
      try { bloque?.cuerpo.cerrar(); }
      catch (error) { errores.push(error); }
    }
    if (errores.length) throw errores[0];
  }

  /** Marca el grabador inactivo, descarta bloques y relanza `error`. */
  private abortar(error: unknown): never {
    this.fallo = { causa: error };
    try { this.descartarBloques(); } catch { /* conserva el fallo que interrumpió el grabador */ }
    throw error;
  }

  /** Fotogramas L0 confirmados de la época y último tick registrado. */
  estado(): { frames: number; latestTick: number } {
    const fila = this.catalogo.db.prepare('SELECT coalesce(sum(fotogramas),0) AS frames FROM bloques WHERE epoca=? AND nivel=0')
      .get(this.epoca)!;
    return { frames: Number(fila.frames), latestTick: this.ultimoTick };
  }

  /** Cierra el catálogo; con `confirmar` hace `flush` antes. */
  close(confirmar = true): void {
    try {
      if (confirmar) this.flush();
      else this.descartarBloques();
    } catch (error) {
      try { this.catalogo.db.close(); } catch { /* conserva el fallo del cierre del grabador */ }
      throw error;
    }
    this.catalogo.db.close();
  }
}
