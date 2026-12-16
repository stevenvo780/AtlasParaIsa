/**
 * Autoprueba ligera del cimiento nativo: y = 2x + 1 sobre 16.384
 * floats (64 KiB) por defecto, con tiempos en microsegundos.
 */
import { disponible, type ErrorGpu } from './addon.js';
import { DispositivoGpu, indiceGpuConfigurado, type OpcionesDispositivo } from './dispositivo.js';

/** PTX de y = 2x + 1 (version 7.0, target sm_75); espejo de native/atlas-gpu/kernels/autoprueba_ptx.h. */
export const PTX_AUTOPRUEBA = `
.version 7.0
.target sm_75
.address_size 64
.visible .entry autoprueba(.param .u64 autoprueba_param_0, .param .u64 autoprueba_param_1, .param .u32 autoprueba_param_2)
{
	.reg .pred %p<2>;
	.reg .f32 %f<4>;
	.reg .u32 %r<6>;
	.reg .u64 %rd<7>;
	ld.param.u64 %rd1, [autoprueba_param_0];
	ld.param.u64 %rd2, [autoprueba_param_1];
	ld.param.u32 %r1, [autoprueba_param_2];
	mov.u32 %r2, %ctaid.x;
	mov.u32 %r3, %ntid.x;
	mov.u32 %r4, %tid.x;
	mad.lo.u32 %r5, %r2, %r3, %r4;
	setp.ge.u32 %p1, %r5, %r1;
	@%p1 bra $L__salida;
	cvt.u64.u32 %rd3, %r5;
	shl.b64 %rd4, %rd3, 2;
	add.u64 %rd5, %rd1, %rd4;
	ld.global.f32 %f1, [%rd5];
	mul.f32 %f2, %f1, 0f40000000;
	add.f32 %f3, %f2, 0f3F800000;
	add.u64 %rd6, %rd2, %rd4;
	st.global.f32 [%rd6], %f3;
$L__salida:
	ret;
}
`;

/** Tiempos de la autoprueba en microsegundos, más elementos, bytes y errores. */
export interface MedicionAutoprueba {
  elementos: number;
  errores: number;
  bytes: number;
  h2dUs: number;
  kernelUs: number;
  dtohUs: number;
  totalUs: number;
}

/** Medición si CUDA respondió, o ErrorGpu si fallan el addon, el índice o el kernel. */
export type ResultadoAutoprueba =
  | { ok: true; medicion: MedicionAutoprueba }
  | { ok: false; error: ErrorGpu };

/**
 * Abre el dispositivo, ejecuta la autoprueba y lo cierra. Si CUDA o
 * el addon no estan, devuelve { ok:false } sin lanzar.
 */
export function autopruebaGpu(
  indice?: number,
  elementos = 16384,
  opciones: OpcionesDispositivo = {},
): ResultadoAutoprueba {
  if (!disponible()) {
    return { ok: false, error: { ok: false, codigo: -2, nombre: 'CUDA_NO_DISPONIBLE', mensaje: 'libcuda o addon no disponible' } };
  }
  // Sin índice explícito, la GPU que el servicio usaría (`CARTA_GPU_DISPOSITIVO`, 0 por defecto).
  const gpu = indice === undefined ? indiceGpuConfigurado() : { ok: true as const, indice };
  if (!gpu.ok) return { ok: false, error: gpu.error };
  const apertura = DispositivoGpu.abrir(gpu.indice, opciones);
  if (!apertura.ok) return { ok: false, error: apertura.error };
  const dispositivo = apertura.dispositivo;
  try {
    const r = dispositivo.autoprueba(elementos);
    if (!r.ok) return { ok: false, error: r };
    return {
      ok: true,
      medicion: {
        elementos: r.elementos, errores: r.errores, bytes: r.bytes,
        h2dUs: r.h2dUs, kernelUs: r.kernelUs, dtohUs: r.dtohUs, totalUs: r.totalUs,
      },
    };
  } finally {
    dispositivo.cerrar();
  }
}
