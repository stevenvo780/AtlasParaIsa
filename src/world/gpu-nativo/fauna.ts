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

export interface ActorFauna { ref: Ref; yo: YoFauna; alarma: number }
export interface LecturaFauna {
  tick: number;
  semilla: number;
  terreno: TerrenoPercepcion;
  frente: FrentePublico;
  dueno: number;
  jComida: number;
  jPasto: number;
  campos: CamposDerivados;
  leer: (celda: number, salida: Float64Array) => void;
}

const filasResidentes = new WeakMap<object, Map<number, Float64Array>>();
function actualizarFrente(fr: FrentePublico, s: number, tabla: object & { id: number }, paquete: PaquetePercepcion): void {
  let cache = filasResidentes.get(tabla);
  if (!cache) { cache = new Map(); filasResidentes.set(tabla, cache); }
  const persona = fr.clase[s] === Clase.Persona, g = s * GENOMA_ANCHO;
  const m = fr.cuerpo[s * CUERPO_ANCHO + CAMPOS_CUERPO.masa]!;
  const fila = [fr.x[s]!, fr.y[s]!, fr.uid[s]!, refDe(s, fr.gen[s]!), +persona, m,
    persona ? 0 : fr.genoma[g + GEN.carnivoria]!, velocidadDe(m, persona ? 0.5 : fr.genoma[g + GEN.velocidad]!),
    persona ? 0 : fr.genoma[g + GEN.defensa]!, +(fr.pareja[s] === 0)];
  for (let k = 0; k < 11; k++) fila.push(persona ? 0 : fr.genoma[g + k]!);
  const anterior = cache.get(s);
  if (anterior && fila.every((v, i) => Object.is(v, anterior[i]))) return;
  paquete.parche(tabla.id, s * ANCHO_FRENTE, fila);
  if (anterior) anterior.set(fila);
  else cache.set(s, Float64Array.from(fila));
}

export function lanzarFauna(gpu: PercepcionGpu, despacho: number, actores: readonly ActorFauna[], l: LecturaFauna): PendientePercepcion {
  const n = actores.length, terreno = l.terreno, fr = l.frente;
  const der = gpu.tabla('fauna', 'R_DER', terreno.paginas * 256 * COLUMNAS_DERIVADAS);
  const frente = gpu.tabla('fauna', 'R_FRE', fr.alta * ANCHO_FRENTE);
  const paquete = new PaquetePercepcion(l.tick, despacho, gpu.epoca, n, ANCHO_ENTRADA);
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
    const carn = sat(g[GEN.carnivoria] ?? 0);
    const desde = paquete.entradas + i * ANCHO_ENTRADA;
    paquete.datos.set([
      a.x, a.y, a.uid, slot, r, +acu, a.masa, huella(a.masa), velocidadDe(a.masa, g[GEN.velocidad] ?? 0.5),
      g[GEN.cautela] ?? 0.5, carn, +a.fertil, a.hambre, a.hambreVital ?? a.hambre, a.sed, a.reservaRel, a.reservaJ,
      a.habituacion, a.sobresalto, a.jPorKgCarne, a.huecoDigestivo ?? CAPACIDAD_DIGESTIVO * a.masa, sat(a.saciedad ?? 0),
      l.jComida, l.jPasto, l.jPasto * TASA_PASTOREO * a.masa ** EXPONENTE_PASTOREO * TRANSITO_TICKS,
      a.jPorKgCarne * carn * Math.min(CAPACIDAD_DIGESTIVO * a.masa, TASA_INGESTA * a.masa ** 0.75 * TRANSITO_TICKS),
      alarma, +!!a.aguaRecordada, a.aguaRecordada?.x ?? 0, a.aguaRecordada?.y ?? 0,
      +!!a.rumbo, a.rumbo?.x ?? 0, a.rumbo?.y ?? 0,
    ], desde);
    const p = paquete.datos;
    terreno.paginasDeVentana(a.x, a.y, 7, p, desde + 33);
    p.set(intervalo, desde + 37);
    for (let k = 0; k < 11; k++) p[desde + 39 + k] = g[k] ?? 0;
    p[desde + 50] = l.dueno;
    const px = (a.x - 7) >> 4, py = (a.y - 7) >> 4;
    const paginasTerreno = p.slice(desde + 33, desde + 37);
    const r2 = Math.floor(r * r), m = Math.floor(r);
    const anchoEn = (dy: number) => Math.abs(dy) <= m ? Math.floor(Math.sqrt(r2 - dy * dy)) : -1;
    for (let dy = -m - 1; dy <= m + 1; dy++) {
      // El disco más sus cardinales: la GPU deriva la disponibilidad de la orilla.
      const ancho = Math.max(anchoEn(dy - 1), anchoEn(dy + 1), Math.abs(dy) <= m ? anchoEn(dy) + 1 : -1), y = a.y + dy;
      for (let dx = -ancho; dx <= ancho; dx++) {
        const x = a.x + dx, pagina = paginasTerreno[((y >> 4) - py) * 2 + ((x >> 4) - px)]!;
        if (pagina < 0) continue;
        const celda = (pagina << 8) | ((y & 15) << 4) | (x & 15);
        l.campos.actualizar(celda, l.tick, der, paquete, l.leer);
      }
    }
  }
  const indice = paquete.anexar(indices);
  return gpu.lanzar({ lado: 'fauna', paquete, stride: ANCHO_SALIDA,
    args: (entrada, salida) => [entrada, { vramId: der.id }, { vramId: frente.id }, gpuU32(paquete.entradas),
      gpuU32(indice), gpuU32(n), gpuU32(32), gpuU32(l.semilla >>> 0), salida] });
}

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
