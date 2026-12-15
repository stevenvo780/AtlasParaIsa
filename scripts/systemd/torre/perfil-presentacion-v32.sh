# V32 conserva la afinidad del CCD de V30 y habilita percepción nativa en GPU 0.
source "$(dirname -- "${BASH_SOURCE[0]}")/perfil-presentacion-v30.sh"
perfil_v32_cpus="$perfil_v30_cpus"
export CARTA_PARAMS="$CARTA_PARAMS,motor.percepcionV32=true"
# V36 · GPU de la percepción nativa por índice CUDA (0 por defecto). Un valor inválido o una GPU ausente o sin VRAM
# degradan a CPU; con h=1 no se abre GPU. Para usar la segunda GPU: CARTA_GPU_DISPOSITIVO=1 en el entorno del servicio.
export CARTA_GPU_DISPOSITIVO="${CARTA_GPU_DISPOSITIVO:-0}"
