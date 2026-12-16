// ABI compartida de los kernels de percepcion: Cabecera de 32 bytes
// (tick, despacho, epoca, filas), indice de hilo y lectura de celdas
// en paginas de 16x16 sobre tablas en estructura de arreglos.
#pragma once
#include <stdint.h>
#include <math.h>

struct Cabecera { double tick, despacho, epoca, filas; };
static_assert(sizeof(Cabecera) == 32);
__device__ inline unsigned fila_cuda() { return blockIdx.x * blockDim.x + threadIdx.x; }

__device__ inline int celda_de(int x, int y, int px, int py, const double* paginas) {
  int dx = (x >> 4) - px, dy = (y >> 4) - py;
  if (unsigned(dx) > 1 || unsigned(dy) > 1) return -1;
  int pagina = int(paginas[2 * dy + dx]);
  return pagina < 0 ? -1 : pagina * 256 + (y & 15) * 16 + (x & 15);
}
__device__ inline double campo(const double* tabla, int campos, int columna, int celda) {
  return tabla[((celda >> 8) * campos + columna) * 256 + (celda & 255)];
}
