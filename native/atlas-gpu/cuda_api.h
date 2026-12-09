// Definiciones minimas autocontenidas de la CUDA Driver API.
// Se carga libcuda.so.1 con dlopen/dlsym: sin cudart, sin nvrtc y sin
// dependencia de compilacion de CUDA. Valores verificados contra cuda.h
// (CU_DEVICE_ATTRIBUTE_COMPUTE_CAPABILITY_MAJOR=75, MINOR=76,
// CUDA_ERROR_NOT_READY=600, CU_MEMHOSTREGISTER_PORTABLE=0x01).
#pragma once

#include <cstddef>
#include <cstdint>
#include <cstring>
#include <string>

#include <dlfcn.h>

using CUresult = int;
using CUdevice = int;
using CUcontext = void*;
using CUmodule = void*;
using CUfunction = void*;
using CUstream = void*;
using CUevent = void*;
using CUdeviceptr = unsigned long long;
using CUdevice_attribute = int;

inline constexpr CUresult CUDA_SUCCESS = 0;
inline constexpr CUresult CUDA_ERROR_INVALID_VALUE = 1;
inline constexpr CUresult CUDA_ERROR_OUT_OF_MEMORY = 2;
inline constexpr CUresult CUDA_ERROR_NOT_READY = 600;
inline constexpr unsigned int CU_MEMHOSTREGISTER_PORTABLE = 0x01u;
inline constexpr CUdevice_attribute CU_DEVICE_ATTRIBUTE_COMPUTE_CAPABILITY_MAJOR = 75;
inline constexpr CUdevice_attribute CU_DEVICE_ATTRIBUTE_COMPUTE_CAPABILITY_MINOR = 76;
inline constexpr CUdevice_attribute CU_DEVICE_ATTRIBUTE_MAX_THREADS_PER_BLOCK = 1;
inline constexpr CUdevice_attribute CU_DEVICE_ATTRIBUTE_MAX_GRID_DIM_X = 5;

constexpr unsigned CU_STREAM_NON_BLOCKING = 1;
constexpr unsigned CU_EVENT_BLOCKING_SYNC = 0x01u;

struct CudaApi {
  void* lib = nullptr;
  bool initialized = false;

  CUresult (*cuInit)(unsigned int) = nullptr;
  CUresult (*cuDeviceGetCount)(int*) = nullptr;
  CUresult (*cuDeviceGet)(CUdevice*, int) = nullptr;
  CUresult (*cuDeviceGetName)(char*, int, CUdevice) = nullptr;
  CUresult (*cuDeviceTotalMem_v2)(size_t*, CUdevice) = nullptr;
  CUresult (*cuDeviceGetAttribute)(int*, CUdevice_attribute, CUdevice) = nullptr;
  CUresult (*cuDeviceGetPCIBusId)(char*, int, CUdevice) = nullptr;
  CUresult (*cuDevicePrimaryCtxRetain)(CUcontext*, CUdevice) = nullptr;
  CUresult (*cuDevicePrimaryCtxRelease_v2)(CUdevice) = nullptr;
  CUresult (*cuCtxSetCurrent)(CUcontext) = nullptr;
  CUresult (*cuMemGetInfo_v2)(size_t*, size_t*) = nullptr;
  CUresult (*cuMemAlloc_v2)(CUdeviceptr*, size_t) = nullptr;
  CUresult (*cuMemFree_v2)(CUdeviceptr) = nullptr;
  CUresult (*cuMemHostRegister_v2)(void*, size_t, unsigned int) = nullptr;
  CUresult (*cuMemHostUnregister)(void*) = nullptr;
  CUresult (*cuMemcpyHtoDAsync_v2)(CUdeviceptr, const void*, size_t, CUstream) = nullptr;
  CUresult (*cuMemcpyDtoHAsync_v2)(void*, CUdeviceptr, size_t, CUstream) = nullptr;
  CUresult (*cuModuleLoadData)(CUmodule*, const void*) = nullptr;
  CUresult (*cuModuleUnload)(CUmodule) = nullptr;
  CUresult (*cuModuleGetFunction)(CUfunction*, CUmodule, const char*) = nullptr;
  CUresult (*cuLaunchKernel)(CUfunction, unsigned int, unsigned int, unsigned int,
                             unsigned int, unsigned int, unsigned int, unsigned int,
                             CUstream, void**, void**) = nullptr;
  CUresult (*cuStreamCreate)(CUstream*, unsigned int) = nullptr;
  CUresult (*cuStreamDestroy_v2)(CUstream) = nullptr;
  CUresult (*cuStreamSynchronize)(CUstream) = nullptr;
  CUresult (*cuStreamWaitEvent)(CUstream, CUevent, unsigned int) = nullptr;
  CUresult (*cuEventCreate)(CUevent*, unsigned int) = nullptr;
  CUresult (*cuEventDestroy_v2)(CUevent) = nullptr;
  CUresult (*cuEventRecord)(CUevent, CUstream) = nullptr;
  CUresult (*cuEventElapsedTime)(float*, CUevent, CUevent) = nullptr;
  CUresult (*cuEventSynchronize)(CUevent) = nullptr;
  CUresult (*cuEventQuery)(CUevent) = nullptr;
  // Opcional (CUDA >= 12.4): metadatos reales de parametros del kernel.
  CUresult (*cuFuncGetParamInfo)(CUfunction, size_t, size_t*, size_t*) = nullptr;
  CUresult (*cuGetErrorName)(CUresult, const char**) = nullptr;
  CUresult (*cuGetErrorString)(CUresult, const char**) = nullptr;

  template <typename T>
  bool sym(T& slot, const char* name) {
    dlerror();
    void* p = dlsym(lib, name);
    if (p == nullptr) return false;
    slot = reinterpret_cast<T>(p);
    return true;
  }
  template <typename T>
  bool symAny(T& slot, const char* a, const char* b) {
    return sym(slot, a) || sym(slot, b);
  }

  bool load(const char* path, std::string& err) {
    if (lib != nullptr) return true;
    const char* ruta = (path != nullptr && path[0] != '\0') ? path : "libcuda.so.1";
    dlerror();
    lib = dlopen(ruta, RTLD_NOW | RTLD_LOCAL);
    if (lib == nullptr) {
      const char* e = dlerror();
      err = e != nullptr ? e : "dlopen fallo sin mensaje";
      return false;
    }
    bool ok = true;
    ok = sym(cuInit, "cuInit") && ok;
    ok = sym(cuDeviceGetCount, "cuDeviceGetCount") && ok;
    ok = sym(cuDeviceGet, "cuDeviceGet") && ok;
    ok = sym(cuDeviceGetName, "cuDeviceGetName") && ok;
    ok = sym(cuDeviceTotalMem_v2, "cuDeviceTotalMem_v2") && ok;
    ok = sym(cuDeviceGetAttribute, "cuDeviceGetAttribute") && ok;
    ok = sym(cuDeviceGetPCIBusId, "cuDeviceGetPCIBusId") && ok;
    ok = sym(cuDevicePrimaryCtxRetain, "cuDevicePrimaryCtxRetain") && ok;
    ok = sym(cuDevicePrimaryCtxRelease_v2, "cuDevicePrimaryCtxRelease_v2") && ok;
    ok = sym(cuCtxSetCurrent, "cuCtxSetCurrent") && ok;
    ok = sym(cuMemGetInfo_v2, "cuMemGetInfo_v2") && ok;
    ok = sym(cuMemAlloc_v2, "cuMemAlloc_v2") && ok;
    ok = sym(cuMemFree_v2, "cuMemFree_v2") && ok;
    ok = sym(cuMemHostRegister_v2, "cuMemHostRegister_v2") && ok;
    ok = sym(cuMemHostUnregister, "cuMemHostUnregister") && ok;
    ok = sym(cuMemcpyHtoDAsync_v2, "cuMemcpyHtoDAsync_v2") && ok;
    ok = sym(cuMemcpyDtoHAsync_v2, "cuMemcpyDtoHAsync_v2") && ok;
    ok = sym(cuModuleLoadData, "cuModuleLoadData") && ok;
    ok = sym(cuModuleUnload, "cuModuleUnload") && ok;
    ok = sym(cuModuleGetFunction, "cuModuleGetFunction") && ok;
    ok = sym(cuLaunchKernel, "cuLaunchKernel") && ok;
    ok = sym(cuStreamCreate, "cuStreamCreate") && ok;
    ok = sym(cuStreamDestroy_v2, "cuStreamDestroy_v2") && ok;
    ok = sym(cuStreamSynchronize, "cuStreamSynchronize") && ok;
    ok = sym(cuStreamWaitEvent, "cuStreamWaitEvent") && ok;
    ok = sym(cuEventCreate, "cuEventCreate") && ok;
    ok = sym(cuEventDestroy_v2, "cuEventDestroy_v2") && ok;
    ok = sym(cuEventRecord, "cuEventRecord") && ok;
    sym(cuEventElapsedTime, "cuEventElapsedTime");
    ok = sym(cuEventSynchronize, "cuEventSynchronize") && ok;
    ok = sym(cuEventQuery, "cuEventQuery") && ok;
    // Simbolo opcional: su ausencia NO invalida la carga (driver antiguo o simulado).
    sym(cuFuncGetParamInfo, "cuFuncGetParamInfo");
    ok = sym(cuGetErrorName, "cuGetErrorName") && ok;
    ok = sym(cuGetErrorString, "cuGetErrorString") && ok;
    if (!ok) {
      err = "faltan simbolos de la CUDA Driver API en la libreria cargada";
      dlclose(lib);
      lib = nullptr;
      return false;
    }
    return true;
  }

  CUresult ensureInit() {
    if (initialized) return CUDA_SUCCESS;
    CUresult r = cuInit(0);
    if (r == CUDA_SUCCESS) initialized = true;
    return r;
  }

  void errorText(CUresult code, std::string& nombre, std::string& mensaje) const {
    const char* n = nullptr;
    const char* m = nullptr;
    if (cuGetErrorName != nullptr) cuGetErrorName(code, &n);
    if (cuGetErrorString != nullptr) cuGetErrorString(code, &m);
    nombre = n != nullptr ? n : "CUDA_ERROR_DESCONOCIDO";
    mensaje = m != nullptr ? m : "sin descripcion del driver";
  }
};
