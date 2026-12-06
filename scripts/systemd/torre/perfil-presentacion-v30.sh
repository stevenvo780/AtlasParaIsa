# V30 usa los mismos 16 hilos del CCD de V28 y ejecuta el motor íntegramente en CPU.
perfil_v30_cpus=8-15,24-31
export CARTA_MOTOR_HILOS=16 CARTA_MOTOR_GPU=
unset COMPUTE_NVRTC CARTA_MOTOR_GPU_GRUPOS CARTA_PERCEPCION_DUENOS CARTA_PERCEPCION_COSTE_DUENOS
export CARTA_PARAMS="${CARTA_PARAMS:+$CARTA_PARAMS,}v23.rebalanceo=true,motor.gpu=[],v23.materiaGpu=false"
