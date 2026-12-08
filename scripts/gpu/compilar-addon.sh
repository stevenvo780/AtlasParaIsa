#!/usr/bin/env bash
# Compila el addon N-API atlas-gpu sin node-gyp, cudart ni nvrtc.
# Barrera de ABI: los headers deben ser los del `node` que va a cargar el addon.
set -euo pipefail
RAIZ="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
SALIDA="${CARTA_ADDON_OUT:-$RAIZ/native/atlas-gpu/build/atlas_gpu.node}"
mkdir -p "$(dirname "$SALIDA")"

# Directorio de headers: NODE_INCLUDE_DIR > <prefijo del node activo>/include/node > /usr/include/node.
INCLUDE_NODE=""
if [[ -n "${NODE_INCLUDE_DIR:-}" ]]; then
  INCLUDE_NODE="$NODE_INCLUDE_DIR"
else
  NODE_BIN="$(command -v node || true)"
  if [[ -n "$NODE_BIN" ]]; then
    PREFIJO="$(cd "$(dirname "$(readlink -f "$NODE_BIN")")/.." && pwd)"
    [[ -f "$PREFIJO/include/node/node_version.h" ]] && INCLUDE_NODE="$PREFIJO/include/node"
  fi
  [[ -z "$INCLUDE_NODE" ]] && INCLUDE_NODE=/usr/include/node
fi
[[ -f "$INCLUDE_NODE/node_version.h" ]] || { echo "ERROR: $INCLUDE_NODE no contiene node_version.h (define NODE_INCLUDE_DIR)" >&2; exit 1; }

# NODE_MODULE_VERSION de los headers (resuelto por el preprocesador: cubre NODE_EMBEDDER_MODULE_VERSION)
# contra process.versions.modules del node activo: si difieren, el ABI de V8 no es el mismo.
MODULOS_HEADERS="$(printf '#include <node_version.h>\n__MV__ NODE_MODULE_VERSION\n' | g++ -E -P -x c++ -I"$INCLUDE_NODE" - | awk '$1=="__MV__"{print $2}')"
MODULOS_NODE="$(node -p 'process.versions.modules')"
if [[ -z "$MODULOS_HEADERS" || "$MODULOS_HEADERS" != "$MODULOS_NODE" ]]; then
  echo "ERROR: ABI incompatible: headers $INCLUDE_NODE => NODE_MODULE_VERSION=${MODULOS_HEADERS:-?}, node activo => process.versions.modules=$MODULOS_NODE" >&2
  echo "       Usa NODE_INCLUDE_DIR con los headers del mismo node que cargara el addon." >&2
  exit 1
fi

g++ -shared -fPIC -O2 -std=c++17 -DNODE_GYP_MODULE_NAME=atlas_gpu \
  -I"$INCLUDE_NODE" \
  "$RAIZ/native/atlas-gpu/addon.cc" -o "$SALIDA" -ldl
echo "addon compilado: $SALIDA (ABI node $MODULOS_NODE, headers $INCLUDE_NODE)"
