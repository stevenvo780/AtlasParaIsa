#!/usr/bin/env bash
# Ejecutar desde el worktree, también con nvcc remoto sobre el mismo bind mount.
set -euo pipefail
raiz="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/../.." && pwd)"
cd -- "$raiz/native/atlas-gpu/kernels"
nvcc="${NVCC:-nvcc}"
temporal="$(mktemp -d "$PWD/.ptx.XXXXXXXX")"
trap 'rm -rf -- "$temporal"' EXIT
for kernel in aplicar_parches percibir_fauna percibir_personas; do
  "$nvcc" -ptx -arch=compute_75 --fmad=false "$kernel.cu" -o "$temporal/$kernel.ptx"
  {
    printf '#pragma once\n// Generado por scripts/gpu/compilar-ptx.sh.\nstatic constexpr char %s_ptx[] = R"ptx(\n' "$kernel"
    sed 's/[[:blank:]]*$//' "$temporal/$kernel.ptx"
    printf ')ptx";\n'
  } > "$temporal/${kernel}_ptx.h"
done
for cabecera in "$temporal/"*_ptx.h; do mv -- "$cabecera" .; done
