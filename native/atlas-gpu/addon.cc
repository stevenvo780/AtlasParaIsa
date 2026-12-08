// Addon N-API del cimiento GPU nativo V32 (T02).
// Ningun error de CUDA atraviesa N-API como excepcion: toda funcion
// devuelve { ok: true, ... } o { ok: false, codigo, nombre, mensaje }.
#define NAPI_VERSION 9
#include <node_api.h>

#include <algorithm>
#include <chrono>
#include <cmath>
#include <cstdint>
#include <cstdlib>
#include <cstring>
#include <map>
#include <mutex>
#include <string>
#include <vector>

#include "cuda_api.h"
#include "kernels/autoprueba_ptx.h"

namespace {

CudaApi g_api;
std::mutex g_mutex;
uint64_t g_nextId = 1;
bool g_loadFailed = false;
std::string g_loadError;

struct DeviceCtx { int indice; CUdevice dev; CUcontext ctx; };
struct HostReg { void* ptr; size_t bytes; napi_ref ref; int devId; };
struct VramBuf { int devId; CUdeviceptr ptr; size_t bytes; };
struct StreamRec { int devId; CUstream stream; };
struct EventRec { int devId; CUevent event; };
struct ModuleRec { int devId; CUmodule module; };
struct FuncRec { int devId; uint64_t modId; CUfunction fn; std::string nombre; };

std::map<uint64_t, DeviceCtx> g_devices;
std::map<uint64_t, HostReg> g_hostRegs;
std::map<uint64_t, VramBuf> g_vram;
std::map<uint64_t, StreamRec> g_streams;
std::map<uint64_t, EventRec> g_events;
std::map<uint64_t, ModuleRec> g_modules;
std::map<uint64_t, FuncRec> g_funcs;

napi_value makeObj(napi_env env) {
  napi_value o = nullptr; napi_create_object(env, &o); return o;
}
void setBool(napi_env env, napi_value o, const char* k, bool v) {
  napi_value x = nullptr; napi_get_boolean(env, v, &x); napi_set_named_property(env, o, k, x);
}
void setNum(napi_env env, napi_value o, const char* k, double v) {
  napi_value x = nullptr; napi_create_double(env, v, &x); napi_set_named_property(env, o, k, x);
}
void setStr(napi_env env, napi_value o, const char* k, const std::string& v) {
  napi_value x = nullptr; napi_create_string_utf8(env, v.c_str(), v.size(), &x);
  napi_set_named_property(env, o, k, x);
}
napi_value okObj(napi_env env) { napi_value o = makeObj(env); setBool(env, o, "ok", true); return o; }
napi_value errObj(napi_env env, CUresult code, const std::string& nombre,
                  const std::string& mensaje) {
  napi_value o = makeObj(env);
  setBool(env, o, "ok", false); setNum(env, o, "codigo", static_cast<double>(code));
  setStr(env, o, "nombre", nombre); setStr(env, o, "mensaje", mensaje);
  return o;
}
napi_value cudaErr(napi_env env, CUresult code) {
  std::string n, m; g_api.errorText(code, n, m); return errObj(env, code, n, m);
}
napi_value argErr(napi_env env, const std::string& msg) {
  return errObj(env, -1, "ARGUMENTO_INVALIDO", msg);
}

bool ensureApi(napi_env env, const char* ruta, napi_value& errOut) {
  if (g_api.lib != nullptr) {
    CUresult r = g_api.ensureInit();
    if (r != CUDA_SUCCESS) { errOut = cudaErr(env, r); return false; }
    return true;
  }
  if (ruta == nullptr && g_loadFailed) {
    errOut = errObj(env, -2, "LIBCUDA_NO_DISPONIBLE", g_loadError); return false;
  }
  std::string e;
  if (!g_api.load(ruta, e)) {
    if (ruta == nullptr) { g_loadFailed = true; g_loadError = e; }
    errOut = errObj(env, -2, "LIBCUDA_NO_DISPONIBLE", e); return false;
  }
  CUresult r = g_api.ensureInit();
  if (r != CUDA_SUCCESS) { errOut = cudaErr(env, r); return false; }
  return true;
}

// Ruta explicita para pruebas de degradacion: no contamina la cache global.
napi_value probeRuta(napi_env env, const std::string& ruta) {
  CudaApi probe;
  std::string e;
  if (!probe.load(ruta.c_str(), e)) return errObj(env, -2, "LIBCUDA_NO_DISPONIBLE", e);
  CUresult r = probe.ensureInit();
  std::string n, m;
  if (r != CUDA_SUCCESS) probe.errorText(r, n, m);
  void* lib = probe.lib; probe.lib = nullptr;
  if (lib != nullptr) dlclose(lib);
  if (r != CUDA_SUCCESS) return errObj(env, r, n.empty() ? "CUDA_ERROR" : n, m);
  napi_value o = okObj(env); setBool(env, o, "disponible", true); return o;
}

bool getNum(napi_env env, napi_value v, double& out) {
  napi_valuetype t = napi_undefined;
  if (napi_typeof(env, v, &t) != napi_ok || t != napi_number) return false;
  return napi_get_value_double(env, v, &out) == napi_ok;
}
bool getU64(napi_env env, napi_value v, uint64_t& out) {
  double d = 0; if (!getNum(env, v, d) || d < 0) return false;
  out = static_cast<uint64_t>(d); return true;
}
bool getStr(napi_env env, napi_value v, std::string& out) {
  napi_valuetype t = napi_undefined;
  if (napi_typeof(env, v, &t) != napi_ok || t != napi_string) return false;
  size_t len = 0;
  if (napi_get_value_string_utf8(env, v, nullptr, 0, &len) != napi_ok) return false;
  out.assign(len, '\0');
  size_t got = 0;
  return napi_get_value_string_utf8(env, v, out.data(), len + 1, &got) == napi_ok;
}

// Extrae puntero y longitud en bytes de Buffer, TypedArray, DataView,
// ArrayBuffer o SharedArrayBuffer.
bool bufferPtr(napi_env env, napi_value v, void** data, size_t* bytes) {
  bool isBuf = false;
  if (napi_is_buffer(env, v, &isBuf) == napi_ok && isBuf) {
    return napi_get_buffer_info(env, v, data, bytes) == napi_ok;
  }
  bool isTA = false;
  if (napi_is_typedarray(env, v, &isTA) == napi_ok && isTA) {
    napi_typedarray_type ty; size_t len = 0; napi_value ab = nullptr; size_t off = 0;
    if (napi_get_typedarray_info(env, v, &ty, &len, data, &ab, &off) != napi_ok) return false;
    size_t esz = 1;
    switch (ty) {
      case napi_uint16_array: case napi_int16_array: esz = 2; break;
      case napi_uint32_array: case napi_int32_array: case napi_float32_array: esz = 4; break;
      case napi_float64_array: case napi_bigint64_array: case napi_biguint64_array: esz = 8; break;
      default: esz = 1; break;
    }
    *bytes = len * esz; return true;
  }
  bool isDV = false;
  if (napi_is_dataview(env, v, &isDV) == napi_ok && isDV) {
    size_t len = 0; napi_value ab = nullptr; size_t off = 0;
    if (napi_get_dataview_info(env, v, &len, data, &ab, &off) != napi_ok) return false;
    *bytes = len; return true;
  }
  bool isAB = false;
  if (napi_is_arraybuffer(env, v, &isAB) == napi_ok && isAB) {
    return napi_get_arraybuffer_info(env, v, data, bytes) == napi_ok;
  }
  // SharedArrayBuffer: napi_is_arraybuffer puede dar falso; el puntero
  // se obtiene igual con napi_get_arraybuffer_info.
  void* p = nullptr; size_t n = 0;
  if (napi_get_arraybuffer_info(env, v, &p, &n) == napi_ok && p != nullptr) {
    *data = p; *bytes = n; return true;
  }
  return false;
}

bool setCurrent(int devId) {
  auto it = g_devices.find(static_cast<uint64_t>(devId));
  if (it == g_devices.end()) return false;
  return g_api.cuCtxSetCurrent(it->second.ctx) == CUDA_SUCCESS;
}
DeviceCtx* findDevice(uint64_t id) {
  auto it = g_devices.find(id); return it == g_devices.end() ? nullptr : &it->second;
}

void releaseDeviceResources(napi_env env, uint64_t devId) {
  // Modulos (y sus funciones), streams, eventos, VRAM y host del dispositivo.
  for (auto it = g_modules.begin(); it != g_modules.end();) {
    if (static_cast<uint64_t>(it->second.devId) == devId) {
      g_api.cuModuleUnload(it->second.module);
      uint64_t mid = it->first;
      for (auto f = g_funcs.begin(); f != g_funcs.end();) {
        if (f->second.modId == mid) f = g_funcs.erase(f); else ++f;
      }
      it = g_modules.erase(it);
    } else ++it;
  }
  for (auto it = g_streams.begin(); it != g_streams.end();) {
    if (static_cast<uint64_t>(it->second.devId) == devId) {
      g_api.cuStreamDestroy_v2(it->second.stream); it = g_streams.erase(it);
    } else ++it;
  }
  for (auto it = g_events.begin(); it != g_events.end();) {
    if (static_cast<uint64_t>(it->second.devId) == devId) {
      g_api.cuEventDestroy_v2(it->second.event); it = g_events.erase(it);
    } else ++it;
  }
  for (auto it = g_vram.begin(); it != g_vram.end();) {
    if (static_cast<uint64_t>(it->second.devId) == devId) {
      g_api.cuMemFree_v2(it->second.ptr); it = g_vram.erase(it);
    } else ++it;
  }
  for (auto it = g_hostRegs.begin(); it != g_hostRegs.end();) {
    if (static_cast<uint64_t>(it->second.devId) == devId) {
      g_api.cuMemHostUnregister(it->second.ptr);
      if (it->second.ref != nullptr) napi_delete_reference(env, it->second.ref);
      it = g_hostRegs.erase(it);
    } else ++it;
  }
}

}  // namespace

namespace {

napi_value fnDisponible(napi_env env, napi_callback_info info) {
  try {
    size_t argc = 1; napi_value argv[1] = {nullptr};
    napi_get_cb_info(env, info, &argc, argv, nullptr, nullptr);
    std::string ruta;
    if (argc >= 1 && getStr(env, argv[0], ruta) && !ruta.empty()) {
      // Solo declarada disponible si ya esta cargada y coincide el uso normal;
      // una ruta distinta se prueba sin contaminar la cache global.
      if (g_api.lib == nullptr) {
        std::lock_guard<std::mutex> lock(g_mutex);
        return probeRuta(env, ruta);
      }
      napi_value o = okObj(env); setBool(env, o, "disponible", true); return o;
    }
    std::lock_guard<std::mutex> lock(g_mutex);
    napi_value err = nullptr;
    if (!ensureApi(env, nullptr, err)) {
      // disponible() informa, no lanza: ok refleja la disponibilidad.
      napi_value o = makeObj(env);
      setBool(env, o, "ok", false); setBool(env, o, "disponible", false);
      napi_value inner = nullptr; napi_get_named_property(env, err, "nombre", &inner);
      napi_value msg = nullptr; napi_get_named_property(env, err, "mensaje", &msg);
      napi_set_named_property(env, o, "nombre", inner);
      napi_set_named_property(env, o, "mensaje", msg);
      return o;
    }
    napi_value o = okObj(env); setBool(env, o, "disponible", true); return o;
  } catch (...) { return errObj(env, -3, "EXCEPCION_NATIVA", "excepcion en disponible"); }
}

napi_value fnListar(napi_env env, napi_callback_info) {
  try {
    std::lock_guard<std::mutex> lock(g_mutex);
    napi_value err = nullptr;
    if (!ensureApi(env, nullptr, err)) return err;
    int count = 0;
    CUresult r = g_api.cuDeviceGetCount(&count);
    if (r != CUDA_SUCCESS) return cudaErr(env, r);
    napi_value arr = nullptr; napi_create_array_with_length(env, count > 0 ? count : 0, &arr);
    for (int i = 0; i < count; i++) {
      CUdevice dev = 0; g_api.cuDeviceGet(&dev, i);
      char name[256] = {0};
      g_api.cuDeviceGetName(name, sizeof(name), dev);
      size_t total = 0; g_api.cuDeviceTotalMem_v2(&total, dev);
      int major = 0, minor = 0;
      g_api.cuDeviceGetAttribute(&major, CU_DEVICE_ATTRIBUTE_COMPUTE_CAPABILITY_MAJOR, dev);
      g_api.cuDeviceGetAttribute(&minor, CU_DEVICE_ATTRIBUTE_COMPUTE_CAPABILITY_MINOR, dev);
      char pci[32] = {0}; g_api.cuDeviceGetPCIBusId(pci, sizeof(pci), dev);
      size_t libre = 0;
      CUcontext ctx = nullptr;
      if (g_api.cuDevicePrimaryCtxRetain(&ctx, dev) == CUDA_SUCCESS) {
        if (g_api.cuCtxSetCurrent(ctx) == CUDA_SUCCESS) {
          size_t t = 0; g_api.cuMemGetInfo_v2(&libre, &t);
        }
        g_api.cuDevicePrimaryCtxRelease(dev);
      }
      napi_value item = makeObj(env);
      setNum(env, item, "indice", i); setStr(env, item, "nombre", name);
      setNum(env, item, "vramTotal", static_cast<double>(total));
      setNum(env, item, "vramLibre", static_cast<double>(libre));
      setNum(env, item, "ccMayor", major); setNum(env, item, "ccMenor", minor);
      setStr(env, item, "pciBusId", pci);
      napi_set_element(env, arr, i, item);
    }
    napi_value o = okObj(env); napi_set_named_property(env, o, "dispositivos", arr); return o;
  } catch (...) { return errObj(env, -3, "EXCEPCION_NATIVA", "excepcion en listarDispositivos"); }
}

napi_value fnAbrir(napi_env env, napi_callback_info info) {
  try {
    size_t argc = 2; napi_value argv[2] = {nullptr, nullptr};
    napi_get_cb_info(env, info, &argc, argv, nullptr, nullptr);
    double idxD = 0;
    if (argc < 1 || !getNum(env, argv[0], idxD)) return argErr(env, "indice de dispositivo requerido");
    int indice = static_cast<int>(idxD);
    double piso = 0;
    if (argc >= 2) getNum(env, argv[1], piso);
    std::lock_guard<std::mutex> lock(g_mutex);
    napi_value err = nullptr;
    if (!ensureApi(env, nullptr, err)) return err;
    CUdevice dev = 0;
    CUresult r = g_api.cuDeviceGet(&dev, indice);
    if (r != CUDA_SUCCESS) return cudaErr(env, r);
    CUcontext ctx = nullptr;
    r = g_api.cuDevicePrimaryCtxRetain(&ctx, dev);
    if (r != CUDA_SUCCESS) return cudaErr(env, r);
    r = g_api.cuCtxSetCurrent(ctx);
    if (r != CUDA_SUCCESS) { g_api.cuDevicePrimaryCtxRelease(dev); return cudaErr(env, r); }
    size_t libre = 0, total = 0;
    r = g_api.cuMemGetInfo_v2(&libre, &total);
    if (r != CUDA_SUCCESS) { g_api.cuDevicePrimaryCtxRelease(dev); return cudaErr(env, r); }
    if (piso > 0 && static_cast<double>(libre) < piso) {
      g_api.cuDevicePrimaryCtxRelease(dev);
      napi_value o = errObj(env, -10, "VRAM_INSUFICIENTE",
          "vramLibre por debajo de vramMinLibreBytes");
      setNum(env, o, "vramLibre", static_cast<double>(libre));
      setNum(env, o, "vramTotal", static_cast<double>(total));
      return o;
    }
    uint64_t id = g_nextId++;
    g_devices[id] = DeviceCtx{indice, dev, ctx};
    napi_value o = okObj(env);
    setNum(env, o, "devId", static_cast<double>(id));
    setNum(env, o, "indice", indice);
    setNum(env, o, "vramLibre", static_cast<double>(libre));
    setNum(env, o, "vramTotal", static_cast<double>(total));
    return o;
  } catch (...) { return errObj(env, -3, "EXCEPCION_NATIVA", "excepcion en abrirDispositivo"); }
}

napi_value fnCerrar(napi_env env, napi_callback_info info) {
  try {
    size_t argc = 1; napi_value argv[1] = {nullptr};
    napi_get_cb_info(env, info, &argc, argv, nullptr, nullptr);
    uint64_t id = 0;
    if (argc < 1 || !getU64(env, argv[0], id)) return argErr(env, "devId requerido");
    std::lock_guard<std::mutex> lock(g_mutex);
    auto it = g_devices.find(id);
    if (it == g_devices.end()) return errObj(env, -11, "DISPOSITIVO_NO_ABIERTO", "devId desconocido");
    if (g_api.lib != nullptr) {
      g_api.cuCtxSetCurrent(it->second.ctx);
      releaseDeviceResources(env, id);
      CUdevice dev = it->second.dev;
      g_devices.erase(it);
      g_api.cuDevicePrimaryCtxRelease(dev);
    } else g_devices.erase(it);
    return okObj(env);
  } catch (...) { return errObj(env, -3, "EXCEPCION_NATIVA", "excepcion en cerrarDispositivo"); }
}

napi_value fnAlineacionSab(napi_env env, napi_callback_info info) {
  try {
    size_t argc = 2; napi_value argv[2] = {nullptr, nullptr};
    napi_get_cb_info(env, info, &argc, argv, nullptr, nullptr);
    if (argc < 2) return argErr(env, "se requiere (buffer, alineacion)");
    void* data = nullptr; size_t bytes = 0;
    if (!bufferPtr(env, argv[0], &data, &bytes) || data == nullptr)
      return argErr(env, "buffer no soportado para alineacionSab");
    double alD = 0; if (!getNum(env, argv[1], alD) || alD < 1) return argErr(env, "alineacion invalida");
    uintptr_t al = static_cast<uintptr_t>(alD);
    if ((al & (al - 1)) != 0) return argErr(env, "alineacion debe ser potencia de dos");
    uintptr_t addr = reinterpret_cast<uintptr_t>(data);
    uintptr_t off = (al - (addr % al)) % al;
    napi_value o = okObj(env); setNum(env, o, "offset", static_cast<double>(off)); return o;
  } catch (...) { return errObj(env, -3, "EXCEPCION_NATIVA", "excepcion en alineacionSab"); }
}

napi_value fnRegistrarHost(napi_env env, napi_callback_info info) {
  try {
    size_t argc = 4; napi_value argv[4] = {nullptr, nullptr, nullptr, nullptr};
    napi_get_cb_info(env, info, &argc, argv, nullptr, nullptr);
    if (argc < 3) return argErr(env, "se requiere (buffer, offsetBytes, longitudBytes)");
    void* base = nullptr; size_t total = 0;
    if (!bufferPtr(env, argv[0], &base, &total)) return argErr(env, "buffer no soportado");
    double offD = 0, lenD = 0;
    if (!getNum(env, argv[1], offD) || !getNum(env, argv[2], lenD) || offD < 0 || lenD <= 0)
      return argErr(env, "offsetBytes/longitudBytes invalidos");
    size_t off = static_cast<size_t>(offD), len = static_cast<size_t>(lenD);
    if (off + len > total) return argErr(env, "registrarHost fuera del buffer");
    char* ptr = static_cast<char*>(base) + off;
    if (reinterpret_cast<uintptr_t>(ptr) % 4096 != 0)
      return errObj(env, -12, "ALINEACION_HOST", "la direccion host no es multiplo de 4096");
    double devD = -1; if (argc >= 4) getNum(env, argv[3], devD);
    std::lock_guard<std::mutex> lock(g_mutex);
    napi_value err = nullptr;
    if (!ensureApi(env, nullptr, err)) return err;
    // cuMemHostRegister exige un contexto corriente en este hilo.
    if (devD >= 0) {
      if (!setCurrent(static_cast<int>(devD)))
        return errObj(env, -14, "CONTEXTO", "cuCtxSetCurrent fallo en registrarHost");
    } else if (!g_devices.empty()) {
      setCurrent(static_cast<int>(g_devices.begin()->first));
    }
    CUresult r = g_api.cuMemHostRegister_v2(ptr, len, CU_MEMHOSTREGISTER_PORTABLE);
    if (r != CUDA_SUCCESS) return cudaErr(env, r);
    napi_ref ref = nullptr;
    napi_create_reference(env, argv[0], 1, &ref);
    uint64_t id = g_nextId++;
    g_hostRegs[id] = HostReg{ptr, len, ref, static_cast<int>(devD)};
    napi_value o = okObj(env); setNum(env, o, "regId", static_cast<double>(id)); return o;
  } catch (...) { return errObj(env, -3, "EXCEPCION_NATIVA", "excepcion en registrarHost"); }
}

napi_value fnDesregistrarHost(napi_env env, napi_callback_info info) {
  try {
    size_t argc = 1; napi_value argv[1] = {nullptr};
    napi_get_cb_info(env, info, &argc, argv, nullptr, nullptr);
    uint64_t id = 0; if (argc < 1 || !getU64(env, argv[0], id)) return argErr(env, "regId requerido");
    std::lock_guard<std::mutex> lock(g_mutex);
    auto it = g_hostRegs.find(id);
    if (it == g_hostRegs.end()) return errObj(env, -13, "REGISTRO_NO_EXISTE", "regId desconocido");
    if (g_api.lib != nullptr) {
      CUresult r = g_api.cuMemHostUnregister(it->second.ptr);
      if (r != CUDA_SUCCESS) return cudaErr(env, r);
    }
    if (it->second.ref != nullptr) napi_delete_reference(env, it->second.ref);
    g_hostRegs.erase(it);
    return okObj(env);
  } catch (...) { return errObj(env, -3, "EXCEPCION_NATIVA", "excepcion en desregistrarHost"); }
}

napi_value fnAsignarVram(napi_env env, napi_callback_info info) {
  try {
    size_t argc = 2; napi_value argv[2] = {nullptr, nullptr};
    napi_get_cb_info(env, info, &argc, argv, nullptr, nullptr);
    uint64_t devId = 0; double bytesD = 0;
    if (argc < 2 || !getU64(env, argv[0], devId) || !getNum(env, argv[1], bytesD) || bytesD <= 0)
      return argErr(env, "se requiere (devId, bytes)");
    std::lock_guard<std::mutex> lock(g_mutex);
    DeviceCtx* d = findDevice(devId);
    if (d == nullptr) return errObj(env, -11, "DISPOSITIVO_NO_ABIERTO", "devId desconocido");
    if (!setCurrent(static_cast<int>(devId))) return errObj(env, -14, "CONTEXTO", "cuCtxSetCurrent fallo");
    size_t bytes = (static_cast<size_t>(bytesD) + 255) & ~static_cast<size_t>(255);
    CUdeviceptr p = 0;
    CUresult r = g_api.cuMemAlloc_v2(&p, bytes);
    if (r != CUDA_SUCCESS) return cudaErr(env, r);
    uint64_t id = g_nextId++;
    g_vram[id] = VramBuf{static_cast<int>(devId), p, bytes};
    napi_value o = okObj(env);
    setNum(env, o, "vramId", static_cast<double>(id));
    setNum(env, o, "bytes", static_cast<double>(bytes)); return o;
  } catch (...) { return errObj(env, -3, "EXCEPCION_NATIVA", "excepcion en asignarVram"); }
}

napi_value fnLiberarVram(napi_env env, napi_callback_info info) {
  try {
    size_t argc = 1; napi_value argv[1] = {nullptr};
    napi_get_cb_info(env, info, &argc, argv, nullptr, nullptr);
    uint64_t id = 0; if (argc < 1 || !getU64(env, argv[0], id)) return argErr(env, "vramId requerido");
    std::lock_guard<std::mutex> lock(g_mutex);
    auto it = g_vram.find(id);
    if (it == g_vram.end()) return errObj(env, -15, "VRAM_NO_EXISTE", "vramId desconocido");
    setCurrent(it->second.devId);
    CUresult r = g_api.cuMemFree_v2(it->second.ptr);
    if (r != CUDA_SUCCESS) return cudaErr(env, r);
    g_vram.erase(it); return okObj(env);
  } catch (...) { return errObj(env, -3, "EXCEPCION_NATIVA", "excepcion en liberarVram"); }
}

napi_value fnCrearStream(napi_env env, napi_callback_info info) {
  try {
    size_t argc = 1; napi_value argv[1] = {nullptr};
    napi_get_cb_info(env, info, &argc, argv, nullptr, nullptr);
    uint64_t devId = 0; if (argc < 1 || !getU64(env, argv[0], devId)) return argErr(env, "devId requerido");
    std::lock_guard<std::mutex> lock(g_mutex);
    if (findDevice(devId) == nullptr) return errObj(env, -11, "DISPOSITIVO_NO_ABIERTO", "devId desconocido");
    if (!setCurrent(static_cast<int>(devId))) return errObj(env, -14, "CONTEXTO", "cuCtxSetCurrent fallo");
    CUstream s = nullptr;
    CUresult r = g_api.cuStreamCreate(&s, 0);
    if (r != CUDA_SUCCESS) return cudaErr(env, r);
    uint64_t id = g_nextId++; g_streams[id] = StreamRec{static_cast<int>(devId), s};
    napi_value o = okObj(env); setNum(env, o, "streamId", static_cast<double>(id)); return o;
  } catch (...) { return errObj(env, -3, "EXCEPCION_NATIVA", "excepcion en crearStream"); }
}

napi_value fnDestruirStream(napi_env env, napi_callback_info info) {
  try {
    size_t argc = 1; napi_value argv[1] = {nullptr};
    napi_get_cb_info(env, info, &argc, argv, nullptr, nullptr);
    uint64_t id = 0; if (argc < 1 || !getU64(env, argv[0], id)) return argErr(env, "streamId requerido");
    std::lock_guard<std::mutex> lock(g_mutex);
    auto it = g_streams.find(id);
    if (it == g_streams.end()) return errObj(env, -16, "STREAM_NO_EXISTE", "streamId desconocido");
    setCurrent(it->second.devId);
    CUresult r = g_api.cuStreamDestroy_v2(it->second.stream);
    if (r != CUDA_SUCCESS) return cudaErr(env, r);
    g_streams.erase(it); return okObj(env);
  } catch (...) { return errObj(env, -3, "EXCEPCION_NATIVA", "excepcion en destruirStream"); }
}

napi_value fnCrearEvento(napi_env env, napi_callback_info info) {
  try {
    size_t argc = 1; napi_value argv[1] = {nullptr};
    napi_get_cb_info(env, info, &argc, argv, nullptr, nullptr);
    uint64_t devId = 0; if (argc < 1 || !getU64(env, argv[0], devId)) return argErr(env, "devId requerido");
    std::lock_guard<std::mutex> lock(g_mutex);
    if (findDevice(devId) == nullptr) return errObj(env, -11, "DISPOSITIVO_NO_ABIERTO", "devId desconocido");
    if (!setCurrent(static_cast<int>(devId))) return errObj(env, -14, "CONTEXTO", "cuCtxSetCurrent fallo");
    CUevent e = nullptr;
    CUresult r = g_api.cuEventCreate(&e, 0);
    if (r != CUDA_SUCCESS) return cudaErr(env, r);
    uint64_t id = g_nextId++; g_events[id] = EventRec{static_cast<int>(devId), e};
    napi_value o = okObj(env); setNum(env, o, "evId", static_cast<double>(id)); return o;
  } catch (...) { return errObj(env, -3, "EXCEPCION_NATIVA", "excepcion en crearEvento"); }
}

napi_value fnDestruirEvento(napi_env env, napi_callback_info info) {
  try {
    size_t argc = 1; napi_value argv[1] = {nullptr};
    napi_get_cb_info(env, info, &argc, argv, nullptr, nullptr);
    uint64_t id = 0; if (argc < 1 || !getU64(env, argv[0], id)) return argErr(env, "evId requerido");
    std::lock_guard<std::mutex> lock(g_mutex);
    auto it = g_events.find(id);
    if (it == g_events.end()) return errObj(env, -17, "EVENTO_NO_EXISTE", "evId desconocido");
    setCurrent(it->second.devId);
    CUresult r = g_api.cuEventDestroy_v2(it->second.event);
    if (r != CUDA_SUCCESS) return cudaErr(env, r);
    g_events.erase(it); return okObj(env);
  } catch (...) { return errObj(env, -3, "EXCEPCION_NATIVA", "excepcion en destruirEvento"); }
}

}  // namespace

namespace {

CUstream resolveStream(uint64_t streamId) {
  if (streamId == 0) return nullptr;
  auto it = g_streams.find(streamId);
  return it == g_streams.end() ? reinterpret_cast<CUstream>(static_cast<uintptr_t>(1)) : it->second.stream;
}

napi_value fnCargarPtx(napi_env env, napi_callback_info info) {
  try {
    size_t argc = 3; napi_value argv[3] = {nullptr, nullptr, nullptr};
    napi_get_cb_info(env, info, &argc, argv, nullptr, nullptr);
    uint64_t devId = 0; std::string ptx;
    if (argc < 3 || !getU64(env, argv[0], devId) || !getStr(env, argv[1], ptx) || ptx.empty())
      return argErr(env, "se requiere (devId, ptxString, funciones[])");
    bool isArr = false; napi_is_array(env, argv[2], &isArr);
    if (!isArr) return argErr(env, "funciones debe ser un arreglo de nombres");
    uint32_t nFn = 0; napi_get_array_length(env, argv[2], &nFn);
    std::vector<std::string> nombres;
    for (uint32_t i = 0; i < nFn; i++) {
      napi_value el = nullptr; napi_get_element(env, argv[2], i, &el);
      std::string s; if (!getStr(env, el, s)) return argErr(env, "nombre de funcion invalido");
      nombres.push_back(s);
    }
    std::lock_guard<std::mutex> lock(g_mutex);
    if (findDevice(devId) == nullptr) return errObj(env, -11, "DISPOSITIVO_NO_ABIERTO", "devId desconocido");
    if (!setCurrent(static_cast<int>(devId))) return errObj(env, -14, "CONTEXTO", "cuCtxSetCurrent fallo");
    CUmodule mod = nullptr;
    CUresult r = g_api.cuModuleLoadData(&mod, ptx.c_str());
    if (r != CUDA_SUCCESS) return cudaErr(env, r);
    uint64_t modId = g_nextId++;
    g_modules[modId] = ModuleRec{static_cast<int>(devId), mod};
    napi_value fnArr = nullptr; napi_create_array_with_length(env, nombres.size(), &fnArr);
    for (size_t i = 0; i < nombres.size(); i++) {
      CUfunction fn = nullptr;
      r = g_api.cuModuleGetFunction(&fn, mod, nombres[i].c_str());
      if (r != CUDA_SUCCESS) {
        for (auto f = g_funcs.begin(); f != g_funcs.end();) {
          if (f->second.modId == modId) f = g_funcs.erase(f); else ++f;
        }
        g_modules.erase(modId); g_api.cuModuleUnload(mod);
        return cudaErr(env, r);
      }
      uint64_t fnId = g_nextId++;
      g_funcs[fnId] = FuncRec{static_cast<int>(devId), modId, fn, nombres[i]};
      napi_value item = makeObj(env);
      setStr(env, item, "nombre", nombres[i]);
      setNum(env, item, "fnId", static_cast<double>(fnId));
      napi_set_element(env, fnArr, static_cast<uint32_t>(i), item);
    }
    napi_value o = okObj(env);
    setNum(env, o, "modId", static_cast<double>(modId));
    napi_set_named_property(env, o, "funciones", fnArr); return o;
  } catch (...) { return errObj(env, -3, "EXCEPCION_NATIVA", "excepcion en cargarPtx"); }
}

napi_value fnDescargarModulo(napi_env env, napi_callback_info info) {
  try {
    size_t argc = 1; napi_value argv[1] = {nullptr};
    napi_get_cb_info(env, info, &argc, argv, nullptr, nullptr);
    uint64_t id = 0; if (argc < 1 || !getU64(env, argv[0], id)) return argErr(env, "modId requerido");
    std::lock_guard<std::mutex> lock(g_mutex);
    auto it = g_modules.find(id);
    if (it == g_modules.end()) return errObj(env, -18, "MODULO_NO_EXISTE", "modId desconocido");
    setCurrent(it->second.devId);
    for (auto f = g_funcs.begin(); f != g_funcs.end();) {
      if (f->second.modId == id) f = g_funcs.erase(f); else ++f;
    }
    CUresult r = g_api.cuModuleUnload(it->second.module);
    if (r != CUDA_SUCCESS) return cudaErr(env, r);
    g_modules.erase(it); return okObj(env);
  } catch (...) { return errObj(env, -3, "EXCEPCION_NATIVA", "excepcion en descargarModulo"); }
}

// copiarHtoDAsync(devId, vramId, vramOffset, regId, hostOffset, bytes, streamId)
napi_value fnCopiarHtoD(napi_env env, napi_callback_info info) {
  try {
    size_t argc = 7; napi_value argv[7] = {};
    napi_get_cb_info(env, info, &argc, argv, nullptr, nullptr);
    uint64_t devId = 0, vramId = 0, regId = 0, streamId = 0;
    double vOff = 0, hOff = 0, bytesD = 0;
    if (argc < 7 || !getU64(env, argv[0], devId) || !getU64(env, argv[1], vramId) ||
        !getNum(env, argv[2], vOff) || !getU64(env, argv[3], regId) ||
        !getNum(env, argv[4], hOff) || !getNum(env, argv[5], bytesD) ||
        !getU64(env, argv[6], streamId))
      return argErr(env, "argumentos de copiarHtoDAsync invalidos");
    std::lock_guard<std::mutex> lock(g_mutex);
    auto v = g_vram.find(vramId); auto h = g_hostRegs.find(regId);
    if (v == g_vram.end()) return errObj(env, -15, "VRAM_NO_EXISTE", "vramId desconocido");
    if (h == g_hostRegs.end()) return errObj(env, -13, "REGISTRO_NO_EXISTE", "regId desconocido");
    if (vOff + bytesD > static_cast<double>(v->second.bytes) ||
        hOff + bytesD > static_cast<double>(h->second.bytes))
      return argErr(env, "copiarHtoDAsync fuera de rango");
    CUstream s = resolveStream(streamId);
    if (s == reinterpret_cast<CUstream>(static_cast<uintptr_t>(1)))
      return errObj(env, -16, "STREAM_NO_EXISTE", "streamId desconocido");
    if (!setCurrent(static_cast<int>(devId))) return errObj(env, -14, "CONTEXTO", "cuCtxSetCurrent fallo");
    const char* src = static_cast<const char*>(h->second.ptr) + static_cast<size_t>(hOff);
    CUresult r = g_api.cuMemcpyHtoDAsync_v2(
        v->second.ptr + static_cast<CUdeviceptr>(vOff), src, static_cast<size_t>(bytesD), s);
    if (r != CUDA_SUCCESS) return cudaErr(env, r);
    return okObj(env);
  } catch (...) { return errObj(env, -3, "EXCEPCION_NATIVA", "excepcion en copiarHtoDAsync"); }
}

// copiarDtoHAsync(devId, regId, hostOffset, vramId, vramOffset, bytes, streamId)
napi_value fnCopiarDtoH(napi_env env, napi_callback_info info) {
  try {
    size_t argc = 7; napi_value argv[7] = {};
    napi_get_cb_info(env, info, &argc, argv, nullptr, nullptr);
    uint64_t devId = 0, regId = 0, vramId = 0, streamId = 0;
    double hOff = 0, vOff = 0, bytesD = 0;
    if (argc < 7 || !getU64(env, argv[0], devId) || !getU64(env, argv[1], regId) ||
        !getNum(env, argv[2], hOff) || !getU64(env, argv[3], vramId) ||
        !getNum(env, argv[4], vOff) || !getNum(env, argv[5], bytesD) ||
        !getU64(env, argv[6], streamId))
      return argErr(env, "argumentos de copiarDtoHAsync invalidos");
    std::lock_guard<std::mutex> lock(g_mutex);
    auto h = g_hostRegs.find(regId); auto v = g_vram.find(vramId);
    if (h == g_hostRegs.end()) return errObj(env, -13, "REGISTRO_NO_EXISTE", "regId desconocido");
    if (v == g_vram.end()) return errObj(env, -15, "VRAM_NO_EXISTE", "vramId desconocido");
    if (hOff + bytesD > static_cast<double>(h->second.bytes) ||
        vOff + bytesD > static_cast<double>(v->second.bytes))
      return argErr(env, "copiarDtoHAsync fuera de rango");
    CUstream s = resolveStream(streamId);
    if (s == reinterpret_cast<CUstream>(static_cast<uintptr_t>(1)))
      return errObj(env, -16, "STREAM_NO_EXISTE", "streamId desconocido");
    if (!setCurrent(static_cast<int>(devId))) return errObj(env, -14, "CONTEXTO", "cuCtxSetCurrent fallo");
    char* dst = static_cast<char*>(h->second.ptr) + static_cast<size_t>(hOff);
    CUresult r = g_api.cuMemcpyDtoHAsync_v2(dst, v->second.ptr + static_cast<CUdeviceptr>(vOff),
                                            static_cast<size_t>(bytesD), s);
    if (r != CUDA_SUCCESS) return cudaErr(env, r);
    return okObj(env);
  } catch (...) { return errObj(env, -3, "EXCEPCION_NATIVA", "excepcion en copiarDtoHAsync"); }
}

// lanzarKernel1D(devId, fnId, gridX, blockX, streamId, args)
// args: [{vramId} | {tipo:'u32'|'i32'|'f32'|'f64'|'i64', valor}]
napi_value fnLanzarKernel(napi_env env, napi_callback_info info) {
  try {
    size_t argc = 6; napi_value argv[6] = {};
    napi_get_cb_info(env, info, &argc, argv, nullptr, nullptr);
    uint64_t devId = 0, fnId = 0, streamId = 0;
    double gridD = 0, blockD = 0;
    if (argc < 6 || !getU64(env, argv[0], devId) || !getU64(env, argv[1], fnId) ||
        !getNum(env, argv[2], gridD) || !getNum(env, argv[3], blockD) ||
        !getU64(env, argv[4], streamId))
      return argErr(env, "argumentos de lanzarKernel1D invalidos");
    bool isArr = false; napi_is_array(env, argv[5], &isArr);
    if (!isArr) return argErr(env, "args debe ser un arreglo");
    uint32_t nArgs = 0; napi_get_array_length(env, argv[5], &nArgs);
    struct Almacen {
      std::vector<CUdeviceptr> ptrs; std::vector<uint32_t> u32s;
      std::vector<int32_t> i32s; std::vector<float> f32s;
      std::vector<double> f64s; std::vector<int64_t> i64s;
    } alm;
    // Primera pasada: contar para reservar (direcciones estables).
    std::vector<napi_value> elems(nArgs);
    for (uint32_t i = 0; i < nArgs; i++) napi_get_element(env, argv[5], i, &elems[i]);
    std::lock_guard<std::mutex> lock(g_mutex);
    auto fnIt = g_funcs.find(fnId);
    if (fnIt == g_funcs.end()) return errObj(env, -19, "FUNCION_NO_EXISTE", "fnId desconocido");
    CUstream s = resolveStream(streamId);
    if (s == reinterpret_cast<CUstream>(static_cast<uintptr_t>(1)))
      return errObj(env, -16, "STREAM_NO_EXISTE", "streamId desconocido");
    alm.ptrs.reserve(nArgs); alm.u32s.reserve(nArgs); alm.i32s.reserve(nArgs);
    alm.f32s.reserve(nArgs); alm.f64s.reserve(nArgs); alm.i64s.reserve(nArgs);
    std::vector<void*> params; params.reserve(nArgs);
    // Reservar capacidad evita realocaciones que invalidarian punteros ya tomados.
    for (uint32_t i = 0; i < nArgs; i++) {
      napi_value el = elems[i];
      bool hasVram = false; napi_has_named_property(env, el, "vramId", &hasVram);
      std::string tipo; bool hasTipo = false;
      napi_has_named_property(env, el, "tipo", &hasTipo);
      napi_value tipoV = nullptr;
      if (hasTipo) { napi_get_named_property(env, el, "tipo", &tipoV); getStr(env, tipoV, tipo); }
      if (hasVram || tipo == "vram" || tipo == "ptr") {
        napi_value idV = nullptr; napi_get_named_property(env, el, "vramId", &idV);
        uint64_t vid = 0; if (!getU64(env, idV, vid)) return argErr(env, "arg vramId invalido");
        auto v = g_vram.find(vid);
        if (v == g_vram.end()) return errObj(env, -15, "VRAM_NO_EXISTE", "vramId desconocido en args");
        alm.ptrs.push_back(v->second.ptr);
        params.push_back(&alm.ptrs.back());
      } else if (tipo == "u32") {
        napi_value vV = nullptr; napi_get_named_property(env, el, "valor", &vV);
        double d = 0; getNum(env, vV, d); alm.u32s.push_back(static_cast<uint32_t>(d));
        params.push_back(&alm.u32s.back());
      } else if (tipo == "i32") {
        napi_value vV = nullptr; napi_get_named_property(env, el, "valor", &vV);
        double d = 0; getNum(env, vV, d); alm.i32s.push_back(static_cast<int32_t>(d));
        params.push_back(&alm.i32s.back());
      } else if (tipo == "f32") {
        napi_value vV = nullptr; napi_get_named_property(env, el, "valor", &vV);
        double d = 0; getNum(env, vV, d); alm.f32s.push_back(static_cast<float>(d));
        params.push_back(&alm.f32s.back());
      } else if (tipo == "f64") {
        napi_value vV = nullptr; napi_get_named_property(env, el, "valor", &vV);
        double d = 0; getNum(env, vV, d); alm.f64s.push_back(d);
        params.push_back(&alm.f64s.back());
      } else if (tipo == "i64") {
        napi_value vV = nullptr; napi_get_named_property(env, el, "valor", &vV);
        double d = 0; getNum(env, vV, d); alm.i64s.push_back(static_cast<int64_t>(d));
        params.push_back(&alm.i64s.back());
      } else return argErr(env, "tipo de argumento de kernel no soportado");
    }
    if (!setCurrent(static_cast<int>(devId))) return errObj(env, -14, "CONTEXTO", "cuCtxSetCurrent fallo");
    CUresult r = g_api.cuLaunchKernel(fnIt->second.fn,
        static_cast<unsigned int>(gridD), 1, 1,
        static_cast<unsigned int>(blockD), 1, 1, 0, s,
        params.empty() ? nullptr : params.data(), nullptr);
    if (r != CUDA_SUCCESS) return cudaErr(env, r);
    return okObj(env);
  } catch (...) { return errObj(env, -3, "EXCEPCION_NATIVA", "excepcion en lanzarKernel1D"); }
}

napi_value fnGrabarEvento(napi_env env, napi_callback_info info) {
  try {
    size_t argc = 3; napi_value argv[3] = {};
    napi_get_cb_info(env, info, &argc, argv, nullptr, nullptr);
    uint64_t devId = 0, evId = 0, streamId = 0;
    if (argc < 3 || !getU64(env, argv[0], devId) || !getU64(env, argv[1], evId) ||
        !getU64(env, argv[2], streamId)) return argErr(env, "se requiere (devId, evId, streamId)");
    std::lock_guard<std::mutex> lock(g_mutex);
    auto e = g_events.find(evId);
    if (e == g_events.end()) return errObj(env, -17, "EVENTO_NO_EXISTE", "evId desconocido");
    CUstream s = resolveStream(streamId);
    if (s == reinterpret_cast<CUstream>(static_cast<uintptr_t>(1)))
      return errObj(env, -16, "STREAM_NO_EXISTE", "streamId desconocido");
    if (!setCurrent(static_cast<int>(devId))) return errObj(env, -14, "CONTEXTO", "cuCtxSetCurrent fallo");
    CUresult r = g_api.cuEventRecord(e->second.event, s);
    if (r != CUDA_SUCCESS) return cudaErr(env, r);
    return okObj(env);
  } catch (...) { return errObj(env, -3, "EXCEPCION_NATIVA", "excepcion en grabarEvento"); }
}

napi_value fnEsperarEvento(napi_env env, napi_callback_info info) {
  try {
    size_t argc = 2; napi_value argv[2] = {};
    napi_get_cb_info(env, info, &argc, argv, nullptr, nullptr);
    uint64_t devId = 0, evId = 0;
    if (argc < 2 || !getU64(env, argv[0], devId) || !getU64(env, argv[1], evId))
      return argErr(env, "se requiere (devId, evId)");
    std::lock_guard<std::mutex> lock(g_mutex);
    auto e = g_events.find(evId);
    if (e == g_events.end()) return errObj(env, -17, "EVENTO_NO_EXISTE", "evId desconocido");
    if (!setCurrent(static_cast<int>(devId))) return errObj(env, -14, "CONTEXTO", "cuCtxSetCurrent fallo");
    CUresult r = g_api.cuEventSynchronize(e->second.event);
    if (r != CUDA_SUCCESS) return cudaErr(env, r);
    return okObj(env);
  } catch (...) { return errObj(env, -3, "EXCEPCION_NATIVA", "excepcion en esperarEvento"); }
}

napi_value fnConsultarEvento(napi_env env, napi_callback_info info) {
  try {
    size_t argc = 2; napi_value argv[2] = {};
    napi_get_cb_info(env, info, &argc, argv, nullptr, nullptr);
    uint64_t devId = 0, evId = 0;
    if (argc < 2 || !getU64(env, argv[0], devId) || !getU64(env, argv[1], evId))
      return argErr(env, "se requiere (devId, evId)");
    std::lock_guard<std::mutex> lock(g_mutex);
    auto e = g_events.find(evId);
    if (e == g_events.end()) return errObj(env, -17, "EVENTO_NO_EXISTE", "evId desconocido");
    if (!setCurrent(static_cast<int>(devId))) return errObj(env, -14, "CONTEXTO", "cuCtxSetCurrent fallo");
    CUresult r = g_api.cuEventQuery(e->second.event);
    napi_value o = okObj(env);
    if (r == CUDA_SUCCESS) { setBool(env, o, "listo", true); return o; }
    if (r == CUDA_ERROR_NOT_READY) { setBool(env, o, "listo", false); return o; }
    return cudaErr(env, r);
  } catch (...) { return errObj(env, -3, "EXCEPCION_NATIVA", "excepcion en consultarEvento"); }
}

napi_value fnEsperarEventoEnStream(napi_env env, napi_callback_info info) {
  try {
    size_t argc = 3; napi_value argv[3] = {};
    napi_get_cb_info(env, info, &argc, argv, nullptr, nullptr);
    uint64_t devId = 0, streamId = 0, evId = 0;
    if (argc < 3 || !getU64(env, argv[0], devId) || !getU64(env, argv[1], streamId) ||
        !getU64(env, argv[2], evId)) return argErr(env, "se requiere (devId, streamId, evId)");
    std::lock_guard<std::mutex> lock(g_mutex);
    auto e = g_events.find(evId);
    if (e == g_events.end()) return errObj(env, -17, "EVENTO_NO_EXISTE", "evId desconocido");
    CUstream s = resolveStream(streamId);
    if (s == reinterpret_cast<CUstream>(static_cast<uintptr_t>(1)))
      return errObj(env, -16, "STREAM_NO_EXISTE", "streamId desconocido");
    if (!setCurrent(static_cast<int>(devId))) return errObj(env, -14, "CONTEXTO", "cuCtxSetCurrent fallo");
    CUresult r = g_api.cuStreamWaitEvent(s, e->second.event, 0);
    if (r != CUDA_SUCCESS) return cudaErr(env, r);
    return okObj(env);
  } catch (...) { return errObj(env, -3, "EXCEPCION_NATIVA", "excepcion en esperarEventoEnStream"); }
}

napi_value fnSincronizarStream(napi_env env, napi_callback_info info) {
  try {
    size_t argc = 2; napi_value argv[2] = {};
    napi_get_cb_info(env, info, &argc, argv, nullptr, nullptr);
    uint64_t devId = 0, streamId = 0;
    if (argc < 2 || !getU64(env, argv[0], devId) || !getU64(env, argv[1], streamId))
      return argErr(env, "se requiere (devId, streamId)");
    std::lock_guard<std::mutex> lock(g_mutex);
    CUstream s = resolveStream(streamId);
    if (s == reinterpret_cast<CUstream>(static_cast<uintptr_t>(1)))
      return errObj(env, -16, "STREAM_NO_EXISTE", "streamId desconocido");
    if (!setCurrent(static_cast<int>(devId))) return errObj(env, -14, "CONTEXTO", "cuCtxSetCurrent fallo");
    CUresult r = g_api.cuStreamSynchronize(s);
    if (r != CUDA_SUCCESS) return cudaErr(env, r);
    return okObj(env);
  } catch (...) { return errObj(env, -3, "EXCEPCION_NATIVA", "excepcion en sincronizarStream"); }
}

}  // namespace

namespace {

using Clock = std::chrono::steady_clock;
double usEntre(Clock::time_point a, Clock::time_point b) {
  return std::chrono::duration<double, std::micro>(b - a).count();
}

// autoprueba(devId, elementos=16384): y = 2x + 1 con staging pinned.
// Ultraligera por defecto: 16384 floats = 64 KiB por buffer.
napi_value fnAutoprueba(napi_env env, napi_callback_info info) {
  try {
    size_t argc = 2; napi_value argv[2] = {};
    napi_get_cb_info(env, info, &argc, argv, nullptr, nullptr);
    uint64_t devId = 0; double nD = 16384;
    if (argc < 1 || !getU64(env, argv[0], devId)) return argErr(env, "devId requerido");
    if (argc >= 2) getNum(env, argv[1], nD);
    if (nD < 1 || nD > 1048576) return argErr(env, "elementos fuera de rango (1..1048576)");
    uint32_t n = static_cast<uint32_t>(nD);
    std::lock_guard<std::mutex> lock(g_mutex);
    if (findDevice(static_cast<int>(devId)) == nullptr)
      return errObj(env, -11, "DISPOSITIVO_NO_ABIERTO", "devId desconocido");
    if (!setCurrent(static_cast<int>(devId))) return errObj(env, -14, "CONTEXTO", "cuCtxSetCurrent fallo");
    size_t bytes = static_cast<size_t>(n) * sizeof(float);
    size_t bytesPinned = (bytes + 4095) & ~static_cast<size_t>(4095);
    void* hostInRaw = std::aligned_alloc(4096, bytesPinned);
    void* hostOutRaw = std::aligned_alloc(4096, bytesPinned);
    if (hostInRaw == nullptr || hostOutRaw == nullptr) {
      std::free(hostInRaw); std::free(hostOutRaw);
      return errObj(env, -20, "HOST_ALLOC", "aligned_alloc fallo en autoprueba");
    }
    float* hostIn = static_cast<float*>(hostInRaw);
    float* hostOut = static_cast<float*>(hostOutRaw);
    for (uint32_t i = 0; i < n; i++) hostIn[i] = static_cast<float>(i % 1024) * 0.25f - 128.0f;
    std::memset(hostOut, 0, bytes);
    CUdeviceptr dIn = 0, dOut = 0; CUmodule mod = nullptr; CUfunction fn = nullptr;
    CUstream stream = nullptr;
    auto cleanup = [&]() {
      if (stream != nullptr) g_api.cuStreamDestroy_v2(stream);
      if (mod != nullptr) g_api.cuModuleUnload(mod);
      if (dIn != 0) g_api.cuMemFree_v2(dIn);
      if (dOut != 0) g_api.cuMemFree_v2(dOut);
      g_api.cuMemHostUnregister(hostInRaw);
      g_api.cuMemHostUnregister(hostOutRaw);
      std::free(hostInRaw); std::free(hostOutRaw);
    };
    CUresult r = g_api.cuMemHostRegister_v2(hostInRaw, bytesPinned, CU_MEMHOSTREGISTER_PORTABLE);
    if (r == CUDA_SUCCESS) r = g_api.cuMemHostRegister_v2(hostOutRaw, bytesPinned, CU_MEMHOSTREGISTER_PORTABLE);
    if (r != CUDA_SUCCESS) { cleanup(); return cudaErr(env, r); }
    r = g_api.cuMemAlloc_v2(&dIn, bytes);
    if (r == CUDA_SUCCESS) r = g_api.cuMemAlloc_v2(&dOut, bytes);
    if (r == CUDA_SUCCESS) r = g_api.cuModuleLoadData(&mod, kAutopruebaPtx);
    if (r == CUDA_SUCCESS) r = g_api.cuModuleGetFunction(&fn, mod, "autoprueba");
    if (r == CUDA_SUCCESS) r = g_api.cuStreamCreate(&stream, 0);
    if (r != CUDA_SUCCESS) { cleanup(); return cudaErr(env, r); }
    auto t0 = Clock::now();
    r = g_api.cuMemcpyHtoDAsync_v2(dIn, hostIn, bytes, stream);
    if (r == CUDA_SUCCESS) r = g_api.cuStreamSynchronize(stream);
    auto t1 = Clock::now();
    if (r != CUDA_SUCCESS) { cleanup(); return cudaErr(env, r); }
    unsigned int block = 256;
    unsigned int grid = (n + block - 1) / block;
    void* params[] = {&dIn, &dOut, &n};
    r = g_api.cuLaunchKernel(fn, grid, 1, 1, block, 1, 1, 0, stream, params, nullptr);
    if (r == CUDA_SUCCESS) r = g_api.cuStreamSynchronize(stream);
    auto t2 = Clock::now();
    if (r != CUDA_SUCCESS) { cleanup(); return cudaErr(env, r); }
    r = g_api.cuMemcpyDtoHAsync_v2(hostOut, dOut, bytes, stream);
    if (r == CUDA_SUCCESS) r = g_api.cuStreamSynchronize(stream);
    auto t3 = Clock::now();
    if (r != CUDA_SUCCESS) { cleanup(); return cudaErr(env, r); }
    uint32_t errores = 0;
    for (uint32_t i = 0; i < n; i++) {
      float esperado = 2.0f * hostIn[i] + 1.0f;
      if (hostOut[i] != esperado) errores++;
    }
    cleanup();
    napi_value o = okObj(env);
    setNum(env, o, "elementos", n); setNum(env, o, "errores", errores);
    setNum(env, o, "bytes", static_cast<double>(bytes));
    setNum(env, o, "h2dUs", usEntre(t0, t1));
    setNum(env, o, "kernelUs", usEntre(t1, t2));
    setNum(env, o, "dtohUs", usEntre(t2, t3));
    setNum(env, o, "totalUs", usEntre(t0, t3));
    return o;
  } catch (...) { return errObj(env, -3, "EXCEPCION_NATIVA", "excepcion en autoprueba"); }
}

void cleanupAll(void*) {
  std::lock_guard<std::mutex> lock(g_mutex);
  if (g_api.lib == nullptr) return;
  for (auto& kv : g_devices) {
    g_api.cuCtxSetCurrent(kv.second.ctx);
    // Sin env no se borran referencias N-API de registros host globales;
    // el proceso termina, el driver libera el contexto al salir.
    for (auto it = g_modules.begin(); it != g_modules.end();) {
      if (static_cast<uint64_t>(it->second.devId) == kv.first) { g_api.cuModuleUnload(it->second.module); it = g_modules.erase(it); } else ++it;
    }
    for (auto it = g_streams.begin(); it != g_streams.end();) {
      if (static_cast<uint64_t>(it->second.devId) == kv.first) { g_api.cuStreamDestroy_v2(it->second.stream); it = g_streams.erase(it); } else ++it;
    }
    for (auto it = g_events.begin(); it != g_events.end();) {
      if (static_cast<uint64_t>(it->second.devId) == kv.first) { g_api.cuEventDestroy_v2(it->second.event); it = g_events.erase(it); } else ++it;
    }
    for (auto it = g_vram.begin(); it != g_vram.end();) {
      if (static_cast<uint64_t>(it->second.devId) == kv.first) { g_api.cuMemFree_v2(it->second.ptr); it = g_vram.erase(it); } else ++it;
    }
    g_api.cuDevicePrimaryCtxRelease(kv.second.dev);
  }
  g_devices.clear();
}

}  // namespace

#define EXPORT_FN(name, fn) do { \
  napi_value f = nullptr; \
  napi_create_function(env, name, NAPI_AUTO_LENGTH, fn, nullptr, &f); \
  napi_set_named_property(env, exports, name, f); \
} while (0)

napi_value initAddon(napi_env env, napi_value exports) {
  napi_add_env_cleanup_hook(env, cleanupAll, nullptr);
  EXPORT_FN("disponible", fnDisponible);
  EXPORT_FN("listarDispositivos", fnListar);
  EXPORT_FN("abrirDispositivo", fnAbrir);
  EXPORT_FN("cerrarDispositivo", fnCerrar);
  EXPORT_FN("alineacionSab", fnAlineacionSab);
  EXPORT_FN("registrarHost", fnRegistrarHost);
  EXPORT_FN("desregistrarHost", fnDesregistrarHost);
  EXPORT_FN("asignarVram", fnAsignarVram);
  EXPORT_FN("liberarVram", fnLiberarVram);
  EXPORT_FN("crearStream", fnCrearStream);
  EXPORT_FN("destruirStream", fnDestruirStream);
  EXPORT_FN("crearEvento", fnCrearEvento);
  EXPORT_FN("destruirEvento", fnDestruirEvento);
  EXPORT_FN("cargarPtx", fnCargarPtx);
  EXPORT_FN("descargarModulo", fnDescargarModulo);
  EXPORT_FN("copiarHtoDAsync", fnCopiarHtoD);
  EXPORT_FN("copiarDtoHAsync", fnCopiarDtoH);
  EXPORT_FN("lanzarKernel1D", fnLanzarKernel);
  EXPORT_FN("grabarEvento", fnGrabarEvento);
  EXPORT_FN("esperarEvento", fnEsperarEvento);
  EXPORT_FN("consultarEvento", fnConsultarEvento);
  EXPORT_FN("esperarEventoEnStream", fnEsperarEventoEnStream);
  EXPORT_FN("sincronizarStream", fnSincronizarStream);
  EXPORT_FN("autoprueba", fnAutoprueba);
  return exports;
}

NAPI_MODULE(NODE_GYP_MODULE_NAME, initAddon)
