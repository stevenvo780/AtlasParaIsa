// Driver CUDA SIMULADO para pruebas del addon atlas-gpu (V32 T02). No toca la GPU:
// cero VRAM, cero contexto real. Se compila como libcuda.so.1 y se antepone con LD_LIBRARY_PATH.
// Control (todo opcional):
//   FAKE_CUDA_LOG            fichero donde se anade una linea por llamada relevante
//   FAKE_CUDA_DIR            directorio con ficheros-bandera consultados en CADA llamada:
//                            fail_unregister  -> cuMemHostUnregister devuelve error
//                            fail_release     -> cuDevicePrimaryCtxRelease_v2 devuelve error
//                            fail_unload      -> cuModuleUnload devuelve error
//   FAKE_FAIL_GETFUNC_AT=n   la n-esima llamada a cuModuleGetFunction falla
//   FAKE_FAIL_SETCURRENT_AT=n la n-esima llamada a cuCtxSetCurrent falla
//   FAKE_PARAMS="k:8,8,4;j:8" parametros que cuFuncGetParamInfo reporta por kernel
//   -DCON_PARAMINFO          exporta cuFuncGetParamInfo (sin el, simula un driver antiguo)
#include <cstdarg>
#include <cstddef>
#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <string>
#include <vector>
#include <unistd.h>
extern "C" {
static void logea(const char* fmt, ...) __attribute__((format(printf, 1, 2)));
static void logea(const char* fmt, ...) {
  const char* ruta = std::getenv("FAKE_CUDA_LOG"); if (ruta == nullptr) return;
  FILE* f = std::fopen(ruta, "a"); if (f == nullptr) return;
  va_list ap; va_start(ap, fmt); std::vfprintf(f, fmt, ap); va_end(ap); std::fputc('\n', f); std::fclose(f);
}
static bool bandera(const char* nombre) {
  const char* d = std::getenv("FAKE_CUDA_DIR"); if (d == nullptr) return false;
  std::string p = std::string(d) + "/" + nombre; return access(p.c_str(), F_OK) == 0;
}
struct Fn { char nombre[96]; };
static int g_getfunc = 0;
static char g_ctx, g_mod, g_str, g_ev;
int cuInit(unsigned int) { return 0; }
int cuDeviceGetCount(int* n) { *n = 1; return 0; }
int cuDeviceGet(int* d, int i) { if (i != 0) return 101; *d = 0; return 0; }
int cuDeviceGetName(char* n, int len, int) { std::snprintf(n, len, "FAKE-CUDA"); return 0; }
int cuDeviceTotalMem_v2(size_t* t, int) { *t = 1ull << 30; return 0; }
int cuDeviceGetAttribute(int* v, int a, int) { *v = (a == 1) ? 1024 : (a == 5) ? 2147483647 : 8; return 0; }
int cuDeviceGetPCIBusId(char* b, int len, int) { std::snprintf(b, len, "0000:00:00.0"); return 0; }
int cuDevicePrimaryCtxRetain(void** c, int) { *c = &g_ctx; logea("ctxRetain"); return 0; }
int cuDevicePrimaryCtxRelease_v2(int) { if (bandera("fail_release")) { logea("ctxRelease FAIL"); return 999; } logea("ctxRelease"); return 0; }
int cuCtxSetCurrent(void*) {
  static int llamadas = 0; llamadas++; const char* at = std::getenv("FAKE_FAIL_SETCURRENT_AT");
  if (at != nullptr && std::atoi(at) == llamadas) { logea("ctxSetCurrent FAIL"); return 998; }
  return 0;
}
int cuMemGetInfo_v2(size_t* f, size_t* t) { *f = 1ull << 30; *t = 1ull << 30; return 0; }
int cuMemAlloc_v2(unsigned long long* p, size_t) { static unsigned long long n = 0x10000; n += 0x10000; *p = n; return 0; }
int cuMemFree_v2(unsigned long long) { return 0; }
int cuMemHostRegister_v2(void* p, size_t n, unsigned) { logea("hostRegister len=%zu", n); (void)p; return 0; }
int cuMemHostUnregister(void* p) {
  if (bandera("fail_unregister")) { logea("hostUnregister FAIL"); return 999; }
  if (std::getenv("FAKE_PROBE_MAGIC") != nullptr) logea("hostUnregister magic=%u", static_cast<unsigned>(static_cast<unsigned char*>(p)[64]));
  else logea("hostUnregister");
  return 0;
}
int cuMemcpyHtoDAsync_v2(unsigned long long, const void*, size_t, void*) { return 0; }
int cuMemcpyDtoHAsync_v2(void*, unsigned long long, size_t, void*) { return 0; }
int cuModuleLoadData(void** m, const void*) { *m = &g_mod; logea("moduleLoad"); return 0; }
int cuModuleUnload(void*) { if (bandera("fail_unload")) { logea("moduleUnload FAIL"); return 999; } logea("moduleUnload"); return 0; }
int cuModuleGetFunction(void** f, void*, const char* nombre) {
  g_getfunc++; const char* at = std::getenv("FAKE_FAIL_GETFUNC_AT");
  if (at != nullptr && std::atoi(at) == g_getfunc) { logea("getFunction FAIL %s", nombre); return 500; }
  Fn* fn = new Fn(); std::snprintf(fn->nombre, sizeof(fn->nombre), "%s", nombre); *f = fn; return 0;
}
int cuLaunchKernel(void*, unsigned, unsigned, unsigned, unsigned, unsigned, unsigned, unsigned, void*, void**, void**) { return 0; }
int cuStreamCreate(void** s, unsigned) { *s = &g_str; return 0; }
int cuStreamDestroy_v2(void*) { return 0; }
int cuStreamSynchronize(void*) { return 0; }
int cuStreamWaitEvent(void*, void*, unsigned) { return 0; }
int cuEventCreate(void** e, unsigned) { *e = &g_ev; return 0; }
int cuEventDestroy_v2(void*) { return 0; }
int cuEventRecord(void*, void*) { return 0; }
int cuEventSynchronize(void*) { return 0; }
int cuEventQuery(void*) { return 0; }
int cuGetErrorName(int c, const char** s) { static char b[32]; std::snprintf(b, sizeof(b), "FAKE_ERROR_%d", c); *s = b; return 0; }
int cuGetErrorString(int c, const char** s) { static char b[48]; std::snprintf(b, sizeof(b), "error simulado %d", c); *s = b; return 0; }
#ifdef CON_PARAMINFO
int cuFuncGetParamInfo(void* f, size_t idx, size_t* off, size_t* sz) {
  const Fn* fn = static_cast<const Fn*>(f); const char* tabla = std::getenv("FAKE_PARAMS"); if (tabla == nullptr) return 1;
  std::string t = tabla; size_t ini = 0;
  while (ini <= t.size()) {
    size_t fin = t.find(';', ini); if (fin == std::string::npos) fin = t.size();
    std::string ent = t.substr(ini, fin - ini); size_t dp = ent.find(':');
    if (dp != std::string::npos && ent.substr(0, dp) == fn->nombre) {
      std::vector<size_t> tam; size_t p = dp + 1;
      while (p < ent.size()) { size_t c = ent.find(',', p); if (c == std::string::npos) c = ent.size(); tam.push_back(static_cast<size_t>(std::atoi(ent.substr(p, c - p).c_str()))); p = c + 1; }
      if (idx >= tam.size()) return 1;
      *off = idx * 8; *sz = tam[idx]; return 0;
    }
    ini = fin + 1;
  }
  return 1;
}
#endif
}
