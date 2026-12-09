// Una CTA por rango sucio. Los rangos de un despacho no se solapan.
// capacidad: numero de elementos (f64) de la tabla destino; nada se escribe fuera.
extern "C" __global__ void aplicar_parches(
    const double* paquete, double* tabla, unsigned descriptores, unsigned n, unsigned capacidad) {
  if (blockIdx.x >= n) return;
  const double* rango = paquete + descriptores + blockIdx.x * 4;
  unsigned destino = unsigned(rango[0]), origen = unsigned(rango[1]), ancho = unsigned(rango[2]);
  unsigned paso = unsigned(rango[3]);
  const auto* fuente = reinterpret_cast<const unsigned long long*>(paquete);
  auto* residente = reinterpret_cast<unsigned long long*>(tabla);
  for (unsigned j = threadIdx.x; j < ancho; j += blockDim.x) {
    unsigned idx = destino + j * paso;
    if (idx < capacidad) residente[idx] = fuente[origen + j];
  }
}
