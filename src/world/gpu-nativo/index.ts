/**
 * Barril de la capa GPU nativa: addon CUDA, dispositivo, staging pinned,
 * residencia en VRAM, coste de activacion y autoprueba.
 */
export {
  cargarAddon, disponible, errorCargaAddon, esError, listarDispositivos,
  reiniciarCacheAddon, alineacionSab,
  type AddonCrudo, type ArgKernel, type DispositivoInfo, type ErrorGpu, type FuncionSpec, type Resultado, type TipoFirma,
} from './addon.js';
export {
  DispositivoGpu, esOomGpu, indiceGpuConfigurado, listar, VRAM_MIN_LIBRE_DEFECTO,
  type AperturaDispositivo, type OpcionesDispositivo,
} from './dispositivo.js';
export { StagingDoble, PAGINA, HOLGURA_SAB } from './staging.js';
export { ResidenciaVram, type InfoSubida, type ResultadoSubida, type TablaResidente, type TicketSubida, type TokenSubida } from './residencia.js';
export { CosteGpu, type OpcionesCoste } from './coste.js';
export {
  autopruebaGpu, PTX_AUTOPRUEBA, type MedicionAutoprueba, type ResultadoAutoprueba,
} from './autoprueba.js';
