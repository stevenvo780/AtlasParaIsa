/**
 * Despacho y recogida de la decisión de fauna en GPU: empaqueta la entrada
 * (51 f64), el frente (21 f64) y R_DER, y valida la salida (56 bytes por actor).
 */
import {
  CAPACIDAD_DIGESTIVO, EXPONENTE_PASTOREO, TASA_INGESTA, TASA_PASTOREO, TRANSITO_TICKS,
} from '../../shared/naturaleza.js';
import { RADIO_PAREJA } from '../animals.js';
import { accionFaunaGpu, GEN, huella, radioVista, velocidadDe, type DecisionFaunaV23, type YoFauna } from '../decision/fauna.js';
import type { TerrenoPercepcion } from '../decision/terreno-percepcion.js';
import {
  CAMPOS_CUERPO, CUERPO_ANCHO, GENOMA_ANCHO, Clase, REF_NULA, genDe, refDe, slotDe, type FrentePublico, type Ref,
} from '../motor/contratos.js';
import { paginasCercanas } from '../motor/vecinos.js';
import { CamposDerivados, COLUMNAS_DERIVADAS } from './campos-derivados.js';
import { PaquetePercepcion, gpuU32, type PendientePercepcion, type PercepcionGpu } from './percepcion.js';

const ANCHO_ENTRADA = 51, ANCHO_FRENTE = 21, ANCHO_SALIDA = 56;
const sat = (x: number) => Math.min(1, Math.max(0, x));

/** Animal que entra al kernel: referencia viva, estado propio y alarma. */
export interface ActorFauna { ref: Ref; yo: YoFauna; alarma: number }
/** Fotografía del tick que alimenta el kernel: terreno, frente, derivados y lecturas dinámicas. */
export interface LecturaFauna {
  tick: number;
  semilla: number;
  terreno: TerrenoPercepcion;
  frente: FrentePublico;
  dueno: number;
  jPorKgPasto: number;
  campos: CamposDerivados;
  leer: (celda: number, salida: Float64Array) => void;
  /** Ocupacion actual por celda (O(N animales), fuente dinamica de R_DER). */
  ocupacion: ReadonlyMap<number, number>;
  /** Enumera cadaveres solo en las paginas dadas y devuelve su energia por celda. */
  carronaDe: (paginas: ReadonlySet<number>) => ReadonlyMap<number, number>;
  /** Agua potable y abierta de las celdas del halo, desde la materia viva. */
  aguaDe: (celdas: ReadonlySet<number>) => { potable: ReadonlyMap<number, number>; abierta: ReadonlyMap<number, number> };
  /** Solo las columnas estaticas (SoA, sin materia): terreno, humedad, dueno y pasto. */
  leerEstaticas: (celda: number, salida: Float64Array) => void;
}

const filasResidentes = new WeakMap<object, Map<number, Float64Array>>();
const filaFrente = new Float64Array(ANCHO_FRENTE);
function actualizarFrente(fr: FrentePublico, s: number, tabla: object & { id: number }, paquete: PaquetePercepcion): void {
  let cache = filasResidentes.get(tabla);
  if (!cache) { cache = new Map(); filasResidentes.set(tabla, cache); }
  const persona = fr.clase[s] === Clase.Persona, g = s * GENOMA_ANCHO;
  const m = fr.cuerpo[s * CUERPO_ANCHO + CAMPOS_CUERPO.masa]!, f = filaFrente;
  f[0] = fr.x[s]!; f[1] = fr.y[s]!; f[2] = fr.uid[s]!; f[3] = refDe(s, fr.gen[s]!); f[4] = +persona; f[5] = m;
  f[6] = persona ? 0 : fr.genoma[g + GEN.carnivoria]!;
  f[7] = velocidadDe(m, persona ? 0.5 : fr.genoma[g + GEN.velocidad]!);
  f[8] = persona ? 0 : fr.genoma[g + GEN.defensa]!; f[9] = +(fr.pareja[s] === 0);
  for (let k = 0; k < 11; k++) f[10 + k] = persona ? 0 : fr.genoma[g + k]!;
  const anterior = cache.get(s);
  if (anterior) {
    let igual = true;
    for (let k = 0; k < ANCHO_FRENTE; k++) if (!Object.is(f[k], anterior[k])) { igual = false; break; }
    if (igual) return;
    paquete.parche(tabla.id, s * ANCHO_FRENTE, f);
    anterior.set(f);
  } else {
    paquete.parche(tabla.id, s * ANCHO_FRENTE, f);
    cache.set(s, Float64Array.from(f));
  }
}

/**
 * Empaqueta actores, frente y derivados del halo y lanza el kernel de fauna.
 * Rechaza un radio de vista mayor que 6. Con CARTA_GPU_VERIFICAR_DERIVADOS=1 comprueba el 0-drift.
 */
export function lanzarFauna(gpu: PercepcionGpu, despacho: number, actores: readonly ActorFauna[], l: LecturaFauna): PendientePercepcion {
  const n = actores.length, terreno = l.terreno, fr = l.frente;
  const der = gpu.tabla('fauna', 'R_DER', terreno.paginas * 256 * COLUMNAS_DERIVADAS);
  const frente = gpu.tabla('fauna', 'R_FRE', fr.alta * ANCHO_FRENTE);
  const paquete = new PaquetePercepcion(l.tick, despacho, gpu.epoca, n, ANCHO_ENTRADA);
  const celdasNecesarias = new Set<number>(), paginasNecesarias = new Set<number>();
  const indices: number[] = [];
  // Los actores con las mismas páginas de frente comparten el intervalo.
  const procesadas = new Set<number>();
  const clavePorPagina = new Map<readonly number[], number>();
  const intervalos = new Map<string, [number, number]>();
  for (let i = 0; i < n; i++) {
    const { ref, yo: a, alarma } = actores[i]!, slot = slotDe(ref), g = a.genoma;
    const r = radioVista(g[GEN.percepcion] ?? 0.5), acu = (g[GEN.acuatico] ?? 0) > 0.5;
    const paginas = paginasCercanas(fr, a.x, a.y, a.fertil ? RADIO_PAREJA : r);
    const clave = paginas.map(p => {
      let k = clavePorPagina.get(p);
      if (k === undefined) { k = clavePorPagina.size; clavePorPagina.set(p, k); }
      return k;
    }).join(',');
    let intervalo = intervalos.get(clave);
    if (!intervalo) {
      const desde = indices.length;
      for (const p of paginas) for (const s of p) {
        indices.push(s);
        if (procesadas.has(s)) continue;
        procesadas.add(s);
        actualizarFrente(fr, s, frente, paquete);
      }
      intervalo = [desde, indices.length];
      intervalos.set(clave, intervalo);
    }
    if (r > 6) throw new Error('Radio de vista de fauna mayor que 6');
    const carn = sat(g[GEN.carnivoria] ?? 0);
    const desde = paquete.entradas + i * ANCHO_ENTRADA, p = paquete.datos;
    p[desde] = a.x; p[desde + 1] = a.y; p[desde + 2] = a.uid; p[desde + 3] = slot; p[desde + 4] = r; p[desde + 5] = +acu;
    p[desde + 6] = a.masa; p[desde + 7] = huella(a.masa); p[desde + 8] = velocidadDe(a.masa, g[GEN.velocidad] ?? 0.5);
    p[desde + 9] = g[GEN.cautela] ?? 0.5; p[desde + 10] = carn; p[desde + 11] = +a.fertil; p[desde + 12] = a.hambre;
    p[desde + 13] = a.hambreVital ?? a.hambre; p[desde + 14] = a.sed; p[desde + 15] = a.reservaRel; p[desde + 16] = a.reservaJ;
    p[desde + 17] = a.habituacion; p[desde + 18] = a.sobresalto; p[desde + 19] = a.jPorKgCarne;
    p[desde + 20] = a.huecoDigestivo ?? CAPACIDAD_DIGESTIVO * a.masa; p[desde + 21] = sat(a.saciedad ?? 0);
    // El kernel lee el mismo J/kg en las dos ranuras de la ABI vigente.
    p[desde + 22] = l.jPorKgPasto; p[desde + 23] = l.jPorKgPasto;
    p[desde + 24] = l.jPorKgPasto * TASA_PASTOREO * a.masa ** EXPONENTE_PASTOREO * TRANSITO_TICKS;
    p[desde + 25] = a.jPorKgCarne * carn * Math.min(CAPACIDAD_DIGESTIVO * a.masa, TASA_INGESTA * a.masa ** 0.75 * TRANSITO_TICKS);
    p[desde + 26] = alarma; p[desde + 27] = +!!a.aguaRecordada; p[desde + 28] = a.aguaRecordada?.x ?? 0; p[desde + 29] = a.aguaRecordada?.y ?? 0;
    p[desde + 30] = +!!a.rumbo; p[desde + 31] = a.rumbo?.x ?? 0; p[desde + 32] = a.rumbo?.y ?? 0;
    terreno.paginasDeVentana(a.x, a.y, 7, p, desde + 33);
    p[desde + 37] = intervalo[0]; p[desde + 38] = intervalo[1];
    for (let k = 0; k < 11; k++) p[desde + 39 + k] = g[k] ?? 0;
    p[desde + 50] = l.dueno;
    const px = (a.x - 7) >> 4, py = (a.y - 7) >> 4;
    const pg0 = p[desde + 33]!, pg1 = p[desde + 34]!, pg2 = p[desde + 35]!, pg3 = p[desde + 36]!;
    const r2 = Math.floor(r * r), m = Math.floor(r);
    const anchoEn = (dy: number) => Math.abs(dy) <= m ? Math.floor(Math.sqrt(r2 - dy * dy)) : -1;
    for (let dy = -m - 1; dy <= m + 1; dy++) {
      // El disco más sus cardinales: la GPU deriva la disponibilidad de la orilla.
      const ancho = Math.max(anchoEn(dy - 1), anchoEn(dy + 1), Math.abs(dy) <= m ? anchoEn(dy) + 1 : -1), y = a.y + dy;
      const filaPagina = (y >> 4) - py;
      if (filaPagina < 0 || filaPagina > 1) continue;
      for (let dx = -ancho; dx <= ancho; dx++) {
        const x = a.x + dx, colPagina = (x >> 4) - px;
        if (colPagina < 0 || colPagina > 1) continue;
        const pagina = filaPagina === 0 ? (colPagina === 0 ? pg0 : pg1) : (colPagina === 0 ? pg2 : pg3);
        if (pagina < 0) continue;
        const celda = (pagina << 8) | ((y & 15) << 4) | (x & 15);
        celdasNecesarias.add(celda);
        paginasNecesarias.add(pagina);
      }
    }
  }
  const agua = l.aguaDe(celdasNecesarias);
  const dinamicos = { ocupacion: l.ocupacion, carrona: l.carronaDe(paginasNecesarias), aguaPotable: agua.potable, aguaAbierta: agua.abierta };
  l.campos.actualizarLote(celdasNecesarias, paginasNecesarias, terreno, der, paquete, l.leer, dinamicos, l.leerEstaticas);
  if (process.env.CARTA_GPU_VERIFICAR_DERIVADOS === '1') l.campos.verificar(celdasNecesarias, l.leer, dinamicos);
  const indice = paquete.anexar(indices);
  return gpu.lanzar({ lado: 'fauna', paquete, stride: ANCHO_SALIDA,
    args: (entrada, salida) => [entrada, { vramId: der.id }, { vramId: frente.id }, gpuU32(paquete.entradas),
      gpuU32(indice), gpuU32(n), gpuU32(32), gpuU32(l.semilla >>> 0), salida] });
}

/**
 * Lee la salida del kernel (56 bytes por actor) y la contrasta con el frente
 * vivo: generación, presa, alcance y coherencia de la acción.
 */
export function recibirFauna(gpu: PercepcionGpu, pendiente: PendientePercepcion, actores: readonly ActorFauna[],
  l: LecturaFauna): DecisionFaunaV23[] {
  const r = gpu.recibir(pendiente, l.tick), fr = l.frente;
  return actores.map((a, i) => {
    const s = slotDe(a.ref), o = 32 + i * ANCHO_SALIDA;
    if (fr.vivo[s] !== 1 || fr.gen[s] !== genDe(a.ref) || fr.uid[s] !== a.yo.uid) throw new Error('Fauna CUDA de generación caducada');
    const presa = r.getFloat64(o, true), tx = r.getInt32(o + 8, true), ty = r.getInt32(o + 12, true);
    const { accion, razon } = accionFaunaGpu(r.getUint32(o + 16, true), r.getUint32(o + 20, true));
    const pareja = r.getFloat64(o + 24, true), huyeDe = r.getFloat64(o + 32, true);
    const miedo = r.getFloat64(o + 40, true), habituacion = r.getFloat64(o + 48, true);
    const p = slotDe(presa), c = l.terreno.celda(tx, ty);
    const alcance = a.yo.fertil ? RADIO_PAREJA : radioVista(a.yo.genoma[GEN.percepcion] ?? 0.5);
    if (!Number.isFinite(miedo) || miedo < 0 || !(habituacion >= 0 && habituacion <= 1) ||
        !Number.isSafeInteger(pareja) || pareja < 0 || !Number.isSafeInteger(huyeDe) || huyeDe < 0 ||
        (c < 0 && (tx !== a.yo.x || ty !== a.yo.y) && accion !== 'hunt' && pareja === 0) ||
        Math.hypot(tx - a.yo.x, ty - a.yo.y) > alcance || (accion === 'hunt') !== (presa !== REF_NULA) ||
        (presa !== REF_NULA && (!Number.isSafeInteger(presa) || presa < 0 || p === s ||
          fr.vivo[p] !== 1 || fr.gen[p] !== genDe(presa) || fr.clase[p] !== Clase.Animal || fr.x[p] !== tx || fr.y[p] !== ty))) {
      throw new Error('Decisión de fauna CUDA incoherente');
    }
    return { accion, razon, tx, ty, presa, presaUid: p >= 0 ? fr.uid[p]! : 0, pareja, huyeDe, miedo, habituacion };
  });
}
