# Perfil de la torre Ryzen 9 9950X3D. Usa los ocho núcleos y sus pares SMT del CCD con 32 MiB de L3.
source scripts/systemd/torre/perfil-presentacion-v24.sh
perfil_v28_cpus=8-15,24-31
perfil_v28_l3=/sys/devices/system/cpu/cpu8/cache/index3
if [[ $(<"$perfil_v28_l3/size") != 32768K || $(<"$perfil_v28_l3/shared_cpu_list") != "$perfil_v28_cpus" ]]; then
  printf 'La afinidad V28 requiere el CCD de 32 MiB (CPU %s).\n' "$perfil_v28_cpus" >&2
  return 1
fi
export CARTA_MOTOR_HILOS=16
# Doce dueños en la RTX 5070 Ti y cuatro en la RTX 2060, intercalados.
export CARTA_MOTOR_GPU_GRUPOS='[[0,2,3,4,6,7,8,10,11,12,14,15],[1,5,9,13]]'
