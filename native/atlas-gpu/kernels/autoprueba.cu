// Kernel de autoprueba V32: y[i] = 2.0f * x[i] + 1.0f.
// Fuente de referencia para nvcc; el addon carga el PTX embebido en
// autoprueba_ptx.h (compute_75, JIT a sm_75 y sm_120 por el driver).
extern "C" __global__ void autoprueba(const float* __restrict__ x,
                                      float* __restrict__ y,
                                      unsigned int n) {
  unsigned int i = blockIdx.x * blockDim.x + threadIdx.x;
  if (i < n) y[i] = 2.0f * x[i] + 1.0f;
}
