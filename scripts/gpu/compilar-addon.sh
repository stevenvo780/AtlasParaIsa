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

NODE_BIN_RESUELTO="$(command -v node || true)"
[[ -n "$NODE_BIN_RESUELTO" ]] || { echo "ERROR: no se encontro el binario node" >&2; exit 1; }
# El node que compila debe ser el dueno de los headers: su NODE_MODULE_VERSION ya se cotejo arriba;
# ademas su version exacta queda vinculada al addon con los macros ATLAS_* de abajo.
ATLAS_NODE_VERSION="$("$NODE_BIN_RESUELTO" -p 'process.versions.node')"
ATLAS_V8_VERSION="$("$NODE_BIN_RESUELTO" -p 'process.versions.v8')"
ATLAS_NODE_ARCH="$("$NODE_BIN_RESUELTO" -p 'process.arch')"
ATLAS_V8_PTR_COMP="$("$NODE_BIN_RESUELTO" -p 'Number(Boolean(process.config?.variables?.v8_enable_pointer_compression))')"
ATLAS_V8_SANDBOX="$("$NODE_BIN_RESUELTO" -p 'Number(Boolean(process.config?.variables?.v8_enable_sandbox))')"
[[ "$ATLAS_V8_PTR_COMP" == "0" || "$ATLAS_V8_PTR_COMP" == "1" ]] || { echo "ERROR: v8_enable_pointer_compression no legible del node objetivo" >&2; exit 1; }
[[ "$ATLAS_V8_SANDBOX" == "0" || "$ATLAS_V8_SANDBOX" == "1" ]] || { echo "ERROR: v8_enable_sandbox no legible del node objetivo" >&2; exit 1; }
# Este compilador directo (g++ sin node-gyp) no define V8_COMPRESS_POINTERS ni V8_ENABLE_SANDBOX:
# si el node objetivo usa alguna opcion ABI de V8 distinta de 0, los headers compilados aqui no
# reproducirian su ABI real y las etiquetas ATLAS_* mentirian. Se rechaza en vez de compilar mal.
if [[ "$ATLAS_V8_PTR_COMP" != "0" ]]; then
  echo "ERROR: ABI de V8 no soportada por este compilador directo: el node objetivo declara v8_enable_pointer_compression=$ATLAS_V8_PTR_COMP (distinto de 0) y aqui no se define V8_COMPRESS_POINTERS; compilacion rechazada" >&2
  exit 1
fi
if [[ "$ATLAS_V8_SANDBOX" != "0" ]]; then
  echo "ERROR: ABI de V8 no soportada por este compilador directo: el node objetivo declara v8_enable_sandbox=$ATLAS_V8_SANDBOX (distinto de 0) y aqui no se define V8_ENABLE_SANDBOX; compilacion rechazada" >&2
  exit 1
fi
g++ -shared -fPIC -O2 -std=c++17 -DNODE_GYP_MODULE_NAME=atlas_gpu \
  -DATLAS_NODE_VERSION="\"$ATLAS_NODE_VERSION\"" \
  -DATLAS_V8_VERSION="\"$ATLAS_V8_VERSION\"" \
  -DATLAS_NODE_ARCH="\"$ATLAS_NODE_ARCH\"" \
  -DATLAS_V8_PTR_COMP="$ATLAS_V8_PTR_COMP" \
  -DATLAS_V8_SANDBOX="$ATLAS_V8_SANDBOX" \
  -I"$INCLUDE_NODE" \
  "$RAIZ/native/atlas-gpu/addon.cc" -o "$SALIDA" -ldl
echo "addon compilado: $SALIDA (ABI node $MODULOS_NODE, headers $INCLUDE_NODE, node $ATLAS_NODE_VERSION, v8 $ATLAS_V8_VERSION, arch $ATLAS_NODE_ARCH, ptrComp $ATLAS_V8_PTR_COMP, sandbox $ATLAS_V8_SANDBOX)"
