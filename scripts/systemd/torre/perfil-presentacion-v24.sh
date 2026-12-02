# Cargar después de perfil-v24.sh en la presentación de la torre.
# Banco CPU n350 T03: 8 dueños dieron 21,23 Hz y 1.077 MiB de RSS pico;
# con 16 fueron 22,19 Hz y 1.928 MiB, y con 32, 21,99 Hz y 3.322 MiB.
export CARTA_MOTOR_HILOS=8
export CARTA_PARAMS="${CARTA_PARAMS:+$CARTA_PARAMS,}v23.rebalanceo=true"
export CARTA_MOTOR_GPU=0,1
export COMPUTE_NVRTC=/opt/cuda/lib64/libnvrtc.so
export CARTA_PERCEPCION_DUENOS=1 CARTA_PERCEPCION_COSTE_DUENOS=1
# La 5070 Ti recibe 6 dueños y la 2060 recibe 2, intercalados en el reparto inicial.
export CARTA_MOTOR_GPU_GRUPOS='[[0,2,3,4,6,7],[1,5]]'
