# Cargar después de perfil-v24.sh en la presentación de la torre.
# V26 (Steven, 2026-12-03): rendimiento máximo con toda la CPU y las dos GPU, como en V25,
# más el rebalanceo ponderado de T03 (con 32 dueños reparte páginas entre todos).
# Banco CPU n350 T03: 8 dueños 21,23 Hz / 1.077 MiB; 16, 22,19 Hz / 1.928 MiB; 32, 21,99 Hz / 3.322 MiB.
# Salvedad S3 de REVISION-V26: la percepción GPU va por coste (lotes pequeños a CPU, 0 diferencias
# de acciones en M3); el banco legado de ecología dual sigue sin diagnosticar en V27.
export CARTA_MOTOR_HILOS=32
export CARTA_PARAMS="${CARTA_PARAMS:+$CARTA_PARAMS,}v23.rebalanceo=true"
export CARTA_MOTOR_GPU=0,1
export COMPUTE_NVRTC=/opt/cuda/lib64/libnvrtc.so
export CARTA_PERCEPCION_DUENOS=1 CARTA_PERCEPCION_COSTE_DUENOS=1
# Alternar los grupos permite que ambas tarjetas reciban trabajo aun con pocas páginas activas.
# La 5070 Ti recibe 24 dueños y la 2060 recibe 8.
export CARTA_MOTOR_GPU_GRUPOS='[[0,2,3,4,6,7,8,10,11,12,14,15,16,18,19,20,22,23,24,26,27,28,30,31],[1,5,9,13,17,21,25,29]]'
