#!/usr/bin/env bash
# Compila el addon N-API atlas-gpu sin node-gyp, cudart ni nvrtc.
set -euo pipefail
RAIZ="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
SALIDA="${CARTA_ADDON_OUT:-$RAIZ/native/atlas-gpu/build/atlas_gpu.node}"
mkdir -p "$(dirname "$SALIDA")"
g++ -shared -fPIC -O2 -std=c++17 -DNODE_GYP_MODULE_NAME=atlas_gpu \
  -I/usr/include/node \
  "$RAIZ/native/atlas-gpu/addon.cc" -o "$SALIDA" -ldl
echo "addon compilado: $SALIDA"
