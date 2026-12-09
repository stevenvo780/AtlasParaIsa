# V32 conserva la afinidad del CCD de V30 y habilita percepción nativa en GPU 0.
source "$(dirname -- "${BASH_SOURCE[0]}")/perfil-presentacion-v30.sh"
perfil_v32_cpus="$perfil_v30_cpus"
export CARTA_PARAMS="$CARTA_PARAMS,motor.percepcionV32=true"
