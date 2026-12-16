/**
 * Lado personas de la percepcion CUDA: arma el paquete, lanza
 * percibir_personas y vuelca la salida en la percepcion de CPU.
 */
import {
  CELDAS_VENTANA, DISTANCIA_VENTANA, sellar, type PercepcionCpu, type VistaMundo,
} from '../decision/percepcion.js';
import { PLAN } from '../decision/planes.js';
import { COLUMNAS_CEREBRO, type LotePercepcion, type Plan } from '../motor/contratos.js';
import { parchearTerreno } from './campos-derivados.js';
import { gpuU32, PaquetePercepcion, type PendientePercepcion, type PercepcionGpu } from './percepcion.js';

const ANCHO_ENTRADA = 31, ANCHO_SALIDA = 64, ANCHO_POLITICA = 212;
const generaciones = new WeakMap<PendientePercepcion, Float64Array>();

/** Sube terreno y pesos sucios y lanza percibir_personas; devuelve el pendiente CUDA. */
export function lanzarPersonas(gpu: PercepcionGpu, vista: VistaMundo, lote: LotePercepcion, planes: readonly Plan[]): PendientePercepcion {
  const { terreno, frente } = vista, n = lote.slots.length;
  if (terreno.valores.length !== 7) throw new Error('R_TER exige exactamente 7 columnas de terreno');
  const tierra = gpu.tabla('personas', 'R_TER', terreno.paginas * 256 * 7);
  const cerebro = gpu.tabla('personas', 'R_CER', frente.alta * ANCHO_POLITICA);
  const configuracion = gpu.tabla('personas', 'configuración', 7 + CELDAS_VENTANA);
  const paquete = new PaquetePercepcion(lote.tick, lote.despacho, gpu.epoca, n, ANCHO_ENTRADA);
  if (!configuracion.marcas.has(0)) {
    const q = planes[PLAN.conCerebro]!.celdas;
    paquete.parche(configuracion.id, 0, [q[0]!.filtros[1]!, q[1]!.filtros[1]!, q[2]!.filtros[1]!,
      q[5]!.filtros[4]!, q[5]!.filtros[8]!, q[6]!.filtros[4]!, q[6]!.filtros[7]!, ...DISTANCIA_VENTANA]);
    configuracion.marcas.set(0, 0);
  }
  const pol = frente.col('politica') as Float64Array, obs = frente.col('observacion') as Float64Array;
  const ses = frente.col('sesgo') as Float64Array, rev = frente.col('revisionPolitica');
  const gen = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const s = lote.slots[i]!, offset = paquete.entradas + i * ANCHO_ENTRADA, d = paquete.datos;
    const x = frente.x[s]!, y = frente.y[s]!, usa = lote.plan[i] === PLAN.conCerebro;
    if (frente.vivo[s] !== 1 || !Number.isInteger(x) || !Number.isInteger(y) || (usa && !vista.pesosAlDia(s))) {
      throw new Error('Fila de persona sin frente o cerebro vigente');
    }
    gen[i] = frente.gen[s]!;
    d[offset] = x; d[offset + 1] = y; d[offset + 2] = usa ? s : -1;
    terreno.paginasDeVentana(x, y, 7, d, offset + 3);
    if (!usa) continue;
    const o = s * COLUMNAS_CEREBRO.observacion, b = s * COLUMNAS_CEREBRO.sesgo;
    d.set(obs.subarray(o, o + 12), offset + 7);
    d.set(ses.subarray(b, b + 12), offset + 19);
    // La marca es el par (generación, revisión): un slot reciclado con la
    // misma revisión pero otra generación debe re-subir sus pesos.
    const marcaCerebro = frente.gen[s]! * 4294967296 + (rev[s]! >>> 0);
    if (cerebro.marcas.get(s) !== marcaCerebro) {
      const w = s * ANCHO_POLITICA;
      paquete.parche(cerebro.id, w, pol.subarray(w, w + ANCHO_POLITICA));
      cerebro.marcas.set(s, marcaCerebro);
    }
  }
  parchearTerreno(terreno, terreno.paginasCapturadas, tierra, paquete);
  const pendiente = gpu.lanzar({ lado: 'personas', paquete, stride: ANCHO_SALIDA,
    args: (entrada, salida) => [entrada, { vramId: tierra.id }, { vramId: cerebro.id }, gpuU32(paquete.entradas),
      gpuU32(n), gpuU32(32), gpuU32(ANCHO_POLITICA), salida, { vramId: configuracion.id }] });
  generaciones.set(pendiente, gen);
  return pendiente;
}

/** Lee la salida CUDA, valida generacion y candidatas, y sella el lote en CPU. */
export function recibirPersonas(gpu: PercepcionGpu, pendiente: PendientePercepcion, vista: VistaMundo, lote: LotePercepcion,
  salida: PercepcionCpu): void {
  const r = gpu.recibir(pendiente, lote.tick), gen = generaciones.get(pendiente)!;
  for (let i = 0; i < lote.slots.length; i++) {
    const s = lote.slots[i]!, offset = 32 + i * ANCHO_SALIDA;
    if (vista.frente.vivo[s] !== 1 || vista.frente.gen[s] !== gen[i] || r.getUint16(offset + 14, true) !== 0) {
      throw new Error('Fila de persona CUDA caducada o inválida');
    }
    for (let q = 0; q < salida.q; q++) {
      const k = r.getUint16(offset + 2 * q, true), j = i * salida.q + q;
      const ventana = i * CELDAS_VENTANA + k;
      if (k !== 65535 && (k >= CELDAS_VENTANA || salida.ventanaCelda[ventana]! < 0)) {
        throw new Error('Candidata CUDA fuera de la ventana');
      }
      const c = k === 65535 ? -1 : salida.ventanaCelda[ventana]!;
      salida.celda[j] = c;
      salida.pasos[j] = c < 0 ? -1 : salida.ventana[ventana]!;
      salida.valor[j] = c < 0 ? Infinity : DISTANCIA_VENTANA[k]! + (q === 0 ? -2 * vista.terreno.valores[1]![c]! : 0);
    }
    for (let k = 0; k < salida.a; k++) salida.utilidad[i * salida.a + k] = r.getFloat32(offset + 16 + 4 * k, true);
  }
  sellar(salida, lote);
}
