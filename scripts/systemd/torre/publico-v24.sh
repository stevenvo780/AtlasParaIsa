#!/usr/bin/env bash
# Lanzador del candidato V24. El operador fija el directorio NVMe del mundo y la escucha.
set -euo pipefail
cd -- "$(dirname -- "${BASH_SOURCE[0]}")/../../.."
: "${CARTA_DATA_DIR:?Falta el directorio del mundo}"
: "${PORT:?Falta el puerto de escucha}"
export CARTA_DATA_DIR HOST="${HOST:-127.0.0.1}" PORT
export CARTA_ORIGIN="${CARTA_ORIGIN:-http://127.0.0.1:$PORT}"
export NODE_ENV=production NODE_OPTIONS="--max-old-space-size=65536"
source scripts/systemd/torre/perfil-v24.sh
unset CARTA_PASSWORD
if [[ ! -r "$CARTA_DATA_DIR/access.scrypt" ]]; then
  printf 'Falta la credencial privada del mundo.\n' >&2
  exit 1
fi

# En la torre el nombre del proceso evita la regla de ananicy para node.
if [[ "$HOST" == 100.64.0.1 ]]; then
  afinidad=()
  case ${CARTA_TORRE_PERFIL:-v24} in
    v24) source scripts/systemd/torre/perfil-presentacion-v24.sh ;;
    v28)
      source scripts/systemd/torre/perfil-presentacion-v28.sh
      afinidad=(taskset --cpu-list "$perfil_v28_cpus")
      ;;
    v30)
      source scripts/systemd/torre/perfil-presentacion-v30.sh
      perfil_v30_l3=/sys/devices/system/cpu/cpu8/cache/index3
      if [[ $(<"$perfil_v30_l3/size") != 32768K || $(<"$perfil_v30_l3/shared_cpu_list") != "$perfil_v30_cpus" ]]; then
        printf 'La afinidad V30 requiere el CCD de 32 MiB (CPU %s).\n' "$perfil_v30_cpus" >&2
        exit 1
      fi
      afinidad=(taskset --cpu-list "$perfil_v30_cpus")
      ;;
    v32)
      source scripts/systemd/torre/perfil-presentacion-v32.sh
      afinidad=(taskset --cpu-list "$perfil_v32_cpus")
      ;;
    *) printf 'Perfil de presentación desconocido.\n' >&2; exit 1 ;;
  esac
  ln -sf -- "$(command -v node)" dist/carta-isa
  exec "${afinidad[@]}" ./dist/carta-isa dist/server/server/main.js
fi
exec node dist/server/server/main.js
