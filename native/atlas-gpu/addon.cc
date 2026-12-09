// Addon N-API del cimiento GPU nativo V32 (T02) — cierre V32 auditoria.
// Ningun error de CUDA atraviesa N-API como excepcion: toda funcion
// devuelve { ok: true, ... } o { ok: false, codigo, nombre, mensaje }.
// Reglas: ownerEnv por recurso, validacion estricta sin overflow,
// firma ABI en kernels, cero llamadas N-API bajo g_mutex, pinned SAB.
// Brand check del SAB y propiedad del respaldo 100 % nativos (V8): el
// registro pinned guarda un std::shared_ptr<v8::BackingStore>, de modo que
// la memoria fisica sigue viva en C++ aunque el Isolate del Worker muera.
#define NAPI_VERSION 9
#include <node_api.h>
#include <node.h>
#include <v8.h>
#include <algorithm>
#include <chrono>
#include <cmath>
#include <cstdio>
#include <cstdint>
#include <cstdlib>
#include <cstring>
#include <limits>
#include <atomic>
#include <map>
#include <memory>
#include <mutex>
#include <string>
#include <utility>
#include <vector>
#ifndef ATLAS_NODE_VERSION
#define ATLAS_NODE_VERSION ""
#endif
#ifndef ATLAS_V8_VERSION
#define ATLAS_V8_VERSION ""
#endif
#ifndef ATLAS_NODE_ARCH
#define ATLAS_NODE_ARCH ""
#endif
#ifndef ATLAS_V8_PTR_COMP
#define ATLAS_V8_PTR_COMP 0
#endif
#ifndef ATLAS_V8_SANDBOX
#define ATLAS_V8_SANDBOX 0
#endif
#ifdef V8_COMPRESS_POINTERS
constexpr int kEfectivoV8PtrComp = 1;
#else
constexpr int kEfectivoV8PtrComp = 0;
#endif
#ifdef V8_ENABLE_SANDBOX
constexpr int kEfectivoV8Sandbox = 1;
#else
constexpr int kEfectivoV8Sandbox = 0;
#endif
static_assert(kEfectivoV8PtrComp == ATLAS_V8_PTR_COMP, "ATLAS_V8_PTR_COMP no coincide con V8_COMPRESS_POINTERS efectivo");
static_assert(kEfectivoV8Sandbox == ATLAS_V8_SANDBOX, "ATLAS_V8_SANDBOX no coincide con V8_ENABLE_SANDBOX efectivo");
#include "cuda_api.h"
#include "kernels/autoprueba_ptx.h"
#include "kernels/aplicar_parches_ptx.h"
#include "kernels/percibir_fauna_ptx.h"
#include "kernels/percibir_personas_ptx.h"
namespace {
CudaApi g_api;
std::mutex g_mutex;
std::atomic<bool> g_puenteV8Roto{false};
std::atomic<uint64_t> g_accesosV8{0};        // conversiones napi_value -> v8::Local (0 si la barrera de ABI cierra el puente)
std::atomic<bool> g_bibliotecaFijada{false};  // este .node nunca se desmapea mientras viva el proceso
uint64_t g_fallosCleanup = 0;
uint64_t g_reintentosHuerfanos = 0;           // intentos de liberar un recurso que ya era huerfano (bajo g_mutex)
uint64_t g_nextId = 1;
bool g_loadFailed = false;
std::string g_loadError;
enum class ArgTipo { Vram, U32, I32, F32, F64, I64 };
// ownerEnv == nullptr marca un recurso HUERFANO: su Environment murio sin poder
// liberarlo (el driver fallo). Se conserva (con su respaldo y su contexto) y se
// reintenta en barridos posteriores; ningun entorno vivo puede alcanzarlo.
using Sueltos = std::vector<std::shared_ptr<v8::BackingStore>>;
struct DeviceCtx { int indice; CUdevice dev; CUcontext ctx; napi_env ownerEnv; int maxThreadsPerBlock; int maxGridX; };
struct HostReg { void* ptr; size_t bytes; std::shared_ptr<v8::BackingStore> backing; uint64_t devId; napi_env ownerEnv; };
struct VramBuf { uint64_t devId; CUdeviceptr ptr; size_t bytes; napi_env ownerEnv; };
struct StreamRec { uint64_t devId; CUstream stream; napi_env ownerEnv; };
struct EventRec { uint64_t devId; CUevent event; napi_env ownerEnv; };
// pendiente: el rollback de cargarPtx no pudo descargar el modulo; se conserva (nadie puede alcanzarlo por JS)
// hasta que cerrarDispositivo o el cierre del entorno consigan cuModuleUnload.
struct ModuleRec { uint64_t devId; CUmodule module; napi_env ownerEnv; bool pendiente = false; };
struct FuncRec { uint64_t devId; uint64_t modId; CUfunction fn; std::string nombre; std::vector<ArgTipo> firma; bool tieneFirma; napi_env ownerEnv; };
std::map<uint64_t, DeviceCtx> g_devices;
std::map<uint64_t, HostReg> g_hostRegs;
std::map<uint64_t, VramBuf> g_vram;
std::map<uint64_t, StreamRec> g_streams;
std::map<uint64_t, EventRec> g_events;
std::map<uint64_t, ModuleRec> g_modules;
std::map<uint64_t, FuncRec> g_funcs;
template <typename F> struct ScopeGuard { F f; bool activo = true; ~ScopeGuard() { if (activo) f(); } void cancelar() { activo = false; } };
template <typename F> ScopeGuard<F> hacerGuard(F f) { return ScopeGuard<F>{f, true}; }
napi_value makeObj(napi_env env) { napi_value o = nullptr; napi_create_object(env, &o); return o; }
void setBool(napi_env env, napi_value o, const char* k, bool v) { napi_value x = nullptr; napi_get_boolean(env, v, &x); napi_set_named_property(env, o, k, x); }
void setNum(napi_env env, napi_value o, const char* k, double v) { napi_value x = nullptr; napi_create_double(env, v, &x); napi_set_named_property(env, o, k, x); }
void setStr(napi_env env, napi_value o, const char* k, const std::string& v) { napi_value x = nullptr; napi_create_string_utf8(env, v.c_str(), v.size(), &x); napi_set_named_property(env, o, k, x); }
napi_value okObj(napi_env env) { napi_value o = makeObj(env); setBool(env, o, "ok", true); return o; }
napi_value errObj(napi_env env, CUresult code, const std::string& nombre, const std::string& mensaje) {
  napi_value o = makeObj(env); setBool(env, o, "ok", false); setNum(env, o, "codigo", static_cast<double>(code));
  setStr(env, o, "nombre", nombre); setStr(env, o, "mensaje", mensaje); return o;
}
napi_value errLit(napi_env env, CUresult code, const char* nombre, const char* mensaje) {
  napi_value o = makeObj(env); setBool(env, o, "ok", false); setNum(env, o, "codigo", static_cast<double>(code));
  napi_value n = nullptr; napi_create_string_utf8(env, nombre, NAPI_AUTO_LENGTH, &n); napi_set_named_property(env, o, "nombre", n);
  napi_value m = nullptr; napi_create_string_utf8(env, mensaje, NAPI_AUTO_LENGTH, &m); napi_set_named_property(env, o, "mensaje", m); return o;
}
struct ErrorCapturado { CUresult codigo = 0; std::string nombre; std::string mensaje; bool presente = false; };
ErrorCapturado capCuda(CUresult r) { ErrorCapturado e; e.codigo = r; e.presente = true; g_api.errorText(r, e.nombre, e.mensaje); return e; }
ErrorCapturado capArg(const char* m) { ErrorCapturado e; e.codigo = -1; e.nombre = "ARGUMENTO_INVALIDO"; e.mensaje = m; e.presente = true; return e; }
ErrorCapturado capNom(CUresult c, const char* n, const char* m) { ErrorCapturado e; e.codigo = c; e.nombre = n; e.mensaje = m; e.presente = true; return e; }
napi_value emitirError(napi_env env, const ErrorCapturado& e) { return errObj(env, e.codigo, e.nombre, e.mensaje); }
// ensureApi: SOLO bajo g_mutex.
bool ensureApiLocked(ErrorCapturado& errOut) {
  if (g_api.lib != nullptr) { CUresult r = g_api.ensureInit(); if (r != CUDA_SUCCESS) { errOut = capCuda(r); return false; } return true; }
  if (g_loadFailed) { errOut = capNom(-2, "LIBCUDA_NO_DISPONIBLE", g_loadError.c_str()); errOut.mensaje = g_loadError; return false; }
  std::string e; if (!g_api.load(nullptr, e)) { g_loadFailed = true; g_loadError = e; errOut = capNom(-2, "LIBCUDA_NO_DISPONIBLE", ""); errOut.mensaje = e; return false; }
  CUresult r = g_api.ensureInit(); if (r != CUDA_SUCCESS) { errOut = capCuda(r); return false; } return true;
}
napi_value probeRuta(napi_env env, const std::string& ruta) {
  CudaApi probe; std::string e;
  if (!probe.load(ruta.c_str(), e)) return errObj(env, -2, "LIBCUDA_NO_DISPONIBLE", e);
  CUresult r = probe.ensureInit(); std::string n, m;
  if (r != CUDA_SUCCESS) probe.errorText(r, n, m);
  void* lib = probe.lib; probe.lib = nullptr; if (lib != nullptr) dlclose(lib);
  if (r != CUDA_SUCCESS) return errObj(env, r, n.empty() ? "CUDA_ERROR" : n, m);
  napi_value o = okObj(env); setBool(env, o, "disponible", true); return o;
}
bool getNumRaw(napi_env env, napi_value v, double& out) {
  napi_valuetype t = napi_undefined; if (napi_typeof(env, v, &t) != napi_ok || t != napi_number) return false;
  return napi_get_value_double(env, v, &out) == napi_ok;
}
constexpr double kMaxSafe = 9007199254740991.0;
bool esEnteroFinito(double d) { return std::isfinite(d) && std::trunc(d) == d; }
bool parseU64(napi_env env, napi_value v, uint64_t& out) { double d = 0; if (!getNumRaw(env, v, d) || !esEnteroFinito(d) || d < 0 || d > kMaxSafe) return false; out = static_cast<uint64_t>(d); return true; }
bool parseU32(napi_env env, napi_value v, uint32_t& out) { double d = 0; if (!getNumRaw(env, v, d) || !esEnteroFinito(d) || d < 0 || d > 4294967295.0) return false; out = static_cast<uint32_t>(d); return true; }
bool parseU64Doble(double d, uint64_t& out) { if (!esEnteroFinito(d) || d < 0 || d > kMaxSafe) return false; out = static_cast<uint64_t>(d); return true; }
bool parseSize(napi_env env, napi_value v, size_t& out) { uint64_t u = 0; if (!parseU64(env, v, u)) return false; out = static_cast<size_t>(u); return true; }
bool parseI32(napi_env env, napi_value v, int32_t& out) { double d = 0; if (!getNumRaw(env, v, d) || !esEnteroFinito(d) || d < -2147483648.0 || d > 2147483647.0) return false; out = static_cast<int32_t>(d); return true; }
bool parseI64(napi_env env, napi_value v, int64_t& out) { double d = 0; if (!getNumRaw(env, v, d) || !esEnteroFinito(d) || d < -9007199254740991.0 || d > kMaxSafe) return false; out = static_cast<int64_t>(d); return true; }
bool parseF32(napi_env env, napi_value v, float& out) { double d = 0; if (!getNumRaw(env, v, d) || !std::isfinite(d)) return false; float f = static_cast<float>(d); if (!std::isfinite(f)) return false; out = f; return true; }
bool parseF64(napi_env env, napi_value v, double& out) { double d = 0; if (!getNumRaw(env, v, d) || !std::isfinite(d)) return false; out = d; return true; }
bool getStr(napi_env env, napi_value v, std::string& out) {
  napi_valuetype t = napi_undefined; if (napi_typeof(env, v, &t) != napi_ok || t != napi_string) return false;
  size_t len = 0; if (napi_get_value_string_utf8(env, v, nullptr, 0, &len) != napi_ok) return false;
  out.assign(len, '\0'); size_t got = 0; return napi_get_value_string_utf8(env, v, out.data(), len + 1, &got) == napi_ok;
}
// Puente napi_value -> v8::Local<v8::Value>: misma representacion que usa Node
// internamente (un napi_value ES un handle de v8::Local). Se verifica al cargar.
v8::Local<v8::Value> aV8(napi_value v) {
  static_assert(sizeof(v8::Local<v8::Value>) == sizeof(napi_value), "puente V8 incompatible");
  g_accesosV8.fetch_add(1);
  v8::Local<v8::Value> l; std::memcpy(static_cast<void*>(&l), &v, sizeof(v)); return l;
}
// El addon mantiene SIEMPRE una referencia propia a su biblioteca: si el ultimo Worker que la cargo sale y Node
// hace dlclose, las tablas estaticas (g_hostRegs con sus shared_ptr<BackingStore>, dispositivos huerfanos...)
// siguen vivas para que el siguiente entorno reintente el desregistro. Sin esto, la biblioteca se desmapearia con
// la memoria aun registrada en CUDA (cuMemHostRegister) y el respaldo liberado bajo el driver.
void marcadorBiblioteca() {}
void fijarBiblioteca() noexcept {
  if (g_bibliotecaFijada.load()) return;
  Dl_info info; std::memset(&info, 0, sizeof(info));
  if (dladdr(reinterpret_cast<void*>(&marcadorBiblioteca), &info) == 0 || info.dli_fname == nullptr) return;
  // La referencia devuelta se retiene a proposito (nunca se dlclose): el contador no vuelve a 0.
  void* h = dlopen(info.dli_fname, RTLD_NOW | RTLD_NODELETE);
  if (h != nullptr) g_bibliotecaFijada.store(true);
}
bool verificarPuenteV8(napi_env env) {
  napi_value s = nullptr; if (napi_create_string_utf8(env, "puente", NAPI_AUTO_LENGTH, &s) != napi_ok || s == nullptr) return false;
  v8::Local<v8::Value> ls = aV8(s); if (ls.IsEmpty() || !ls->IsString() || ls->IsSharedArrayBuffer()) return false;
  napi_value ab = nullptr; void* d = nullptr; if (napi_create_arraybuffer(env, 8, &d, &ab) != napi_ok || ab == nullptr) return false;
  v8::Local<v8::Value> lab = aV8(ab); return !lab.IsEmpty() && lab->IsArrayBuffer() && !lab->IsSharedArrayBuffer();
}
// Respaldo de un SharedArrayBuffer o de una vista sobre uno, con brand check
// 100 % nativo (IsSharedArrayBuffer): inmune a mutar globalThis.SharedArrayBuffer
// antes o despues de cargar el addon, a Proxies y a prototipos falsos.
struct RespaldoSab { void* data = nullptr; size_t bytes = 0; std::shared_ptr<v8::BackingStore> store; };
bool respaldoCompartido(napi_value v, RespaldoSab& out) {
  if (g_puenteV8Roto.load()) return false;
  v8::Local<v8::Value> val = aV8(v); if (val.IsEmpty()) return false;
  v8::Local<v8::SharedArrayBuffer> sab; size_t off = 0, len = 0; bool vista = false;
  if (val->IsSharedArrayBuffer()) { sab = val.As<v8::SharedArrayBuffer>(); }
  else if (val->IsArrayBufferView()) {
    v8::Local<v8::ArrayBufferView> view = val.As<v8::ArrayBufferView>();
    v8::Local<v8::Value> b = view->Buffer(); if (b.IsEmpty() || !b->IsSharedArrayBuffer()) return false;
    sab = b.As<v8::SharedArrayBuffer>(); off = view->ByteOffset(); len = view->ByteLength(); vista = true;
  } else return false;
  std::shared_ptr<v8::BackingStore> bs = sab->GetBackingStore(); if (!bs) return false;
  size_t cap = bs->ByteLength(); char* base = static_cast<char*>(bs->Data());
  if (!vista) { out.data = base; out.bytes = cap; }
  else { if (off > cap || len > cap - off) return false; out.data = base == nullptr ? nullptr : base + off; out.bytes = len; }
  out.store = std::move(bs); return true;
}
bool esSabNativo(napi_value v) { RespaldoSab r; return respaldoCompartido(v, r); }
bool bufferPtr(napi_env env, napi_value v, void** data, size_t* bytes) {
  bool isBuf = false; if (napi_is_buffer(env, v, &isBuf) == napi_ok && isBuf) return napi_get_buffer_info(env, v, data, bytes) == napi_ok;
  bool isTA = false;
  if (napi_is_typedarray(env, v, &isTA) == napi_ok && isTA) {
    napi_typedarray_type ty; size_t len = 0; napi_value ab = nullptr; size_t off = 0;
    if (napi_get_typedarray_info(env, v, &ty, &len, data, &ab, &off) != napi_ok) return false;
    size_t esz = 1; switch (ty) { case napi_uint16_array: case napi_int16_array: esz = 2; break; case napi_uint32_array: case napi_int32_array: case napi_float32_array: esz = 4; break; case napi_float64_array: case napi_bigint64_array: case napi_biguint64_array: esz = 8; break; default: esz = 1; break; }
    if (esz != 0 && len > std::numeric_limits<size_t>::max() / esz) return false; *bytes = len * esz; return true;
  }
  bool isDV = false;
  if (napi_is_dataview(env, v, &isDV) == napi_ok && isDV) { size_t len = 0; napi_value ab = nullptr; size_t off = 0; if (napi_get_dataview_info(env, v, &len, data, &ab, &off) != napi_ok) return false; *bytes = len; return true; }
  bool isAB = false; if (napi_is_arraybuffer(env, v, &isAB) == napi_ok && isAB) return napi_get_arraybuffer_info(env, v, data, bytes) == napi_ok;
  void* p = nullptr; size_t n = 0; if (napi_get_arraybuffer_info(env, v, &p, &n) == napi_ok && p != nullptr) { *data = p; *bytes = n; return true; } return false;
}
CUresult setCurrentLocked(uint64_t devId) {
  auto it = g_devices.find(devId); if (it == g_devices.end()) return static_cast<CUresult>(-14);
  return g_api.cuCtxSetCurrent(it->second.ctx);
}
bool dentroDeRango(size_t offset, size_t bytes, size_t capacidad) { return offset <= capacidad && bytes <= capacidad - offset; }
bool parseTipo(const std::string& s, ArgTipo& t) {
  if (s == "vram" || s == "ptr") { t = ArgTipo::Vram; return true; } if (s == "u32") { t = ArgTipo::U32; return true; }
  if (s == "i32") { t = ArgTipo::I32; return true; } if (s == "f32") { t = ArgTipo::F32; return true; }
  if (s == "f64") { t = ArgTipo::F64; return true; } if (s == "i64") { t = ArgTipo::I64; return true; } return false;
}
// Ancho en bytes que ocupa cada tipo de argumento en el espacio de parametros del kernel.
size_t anchoArg(ArgTipo t) { switch (t) { case ArgTipo::Vram: case ArgTipo::F64: case ArgTipo::I64: return 8; default: return 4; } }
// Elimina comentarios // y /* */ respetando literales "..." (un // dentro de una cadena no es comentario).
// false si hay una cadena o un comentario de bloque sin cerrar.
bool quitarComentariosPtx(const std::string& in, std::string& out) {
  out.clear(); out.reserve(in.size()); size_t i = 0; const size_t n = in.size();
  while (i < n) {
    char c = in[i];
    if (c == '"') {
      out += c; i++; bool cerrada = false;
      while (i < n) { char d = in[i]; out += d; i++; if (d == '\\' && i < n) { out += in[i]; i++; continue; } if (d == '"') { cerrada = true; break; } if (d == '\n') break; }
      if (!cerrada) return false; continue;
    }
    if (c == '/' && i + 1 < n && in[i + 1] == '/') { while (i < n && in[i] != '\n') i++; continue; }
    if (c == '/' && i + 1 < n && in[i + 1] == '*') { size_t f = in.find("*/", i + 2); if (f == std::string::npos) return false; out += ' '; i = f + 2; continue; }
    out += c; i++;
  }
  return true;
}
struct TokPtx { enum Clase { Id, Punt, Cadena } clase; std::string s; };
bool esCharId(char c) { return (c >= 'A' && c <= 'Z') || (c >= 'a' && c <= 'z') || (c >= '0' && c <= '9') || c == '_' || c == '$' || c == '.' || c == '%'; }
bool esBlanco(char c) { return c == ' ' || c == '\t' || c == '\r' || c == '\n' || c == '\f' || c == '\v'; }
std::vector<TokPtx> tokenizarPtx(const std::string& t) {
  std::vector<TokPtx> v; size_t i = 0; const size_t n = t.size();
  while (i < n) {
    char c = t[i];
    if (esBlanco(c)) { i++; continue; }
    if (c == '"') { size_t j = i + 1; while (j < n && t[j] != '"') { if (t[j] == '\\' && j + 1 < n) j++; j++; } v.push_back({TokPtx::Cadena, t.substr(i, (j < n ? j + 1 : n) - i)}); i = j < n ? j + 1 : n; continue; }
    if (esCharId(c)) { size_t j = i; while (j < n && esCharId(t[j])) j++; v.push_back({TokPtx::Id, t.substr(i, j - i)}); i = j; continue; }
    v.push_back({TokPtx::Punt, std::string(1, c)}); i++;
  }
  return v;
}
bool esPunt(const TokPtx& t, const char* p) { return t.clase == TokPtx::Punt && t.s == p; }
bool esEnteroDecimal(const std::string& s) { if (s.empty()) return false; for (char c : s) if (c < '0' || c > '9') return false; return true; }
bool esIdentificador(const std::string& s) {
  if (s.empty()) return false; char c0 = s[0]; if (!((c0 >= 'A' && c0 <= 'Z') || (c0 >= 'a' && c0 <= 'z') || c0 == '_' || c0 == '$')) return false;
  for (char c : s) if (!((c >= 'A' && c <= 'Z') || (c >= 'a' && c <= 'z') || (c >= '0' && c <= '9') || c == '_' || c == '$')) return false;
  return true;
}
// Un parametro: .param [.align N] .tipo [.ptr [.espacio] [.align N]] nombre. Cualquier otra cosa
// (arreglos [..], vectores .v2/.v4, tipos no soportados, restos tras el nombre) se rechaza.
bool parsearParamPtx(const std::vector<TokPtx>& tk, size_t a, size_t b, ArgTipo& out) {
  if (a >= b || tk[a].clase != TokPtx::Id || tk[a].s != ".param") return false;
  bool ptr = false, espacio = false, tieneTipo = false, tieneNombre = false; ArgTipo tipo = ArgTipo::U32; std::string tipoTok;
  for (size_t k = a + 1; k < b; k++) {
    if (tk[k].clase != TokPtx::Id) return false;
    const std::string& s = tk[k].s;
    if (tieneNombre) return false;
    if (s == ".align") { if (k + 1 >= b || tk[k + 1].clase != TokPtx::Id || !esEnteroDecimal(tk[k + 1].s)) return false; k++; continue; }
    if (s == ".ptr") { if (ptr) return false; ptr = true; continue; }
    if (s == ".global" || s == ".const" || s == ".local" || s == ".shared") { if (!ptr || espacio) return false; espacio = true; continue; }
    if (!s.empty() && s[0] == '.') {
      if (tieneTipo) return false;
      if (s == ".u64" || s == ".b64") tipo = ArgTipo::Vram; else if (s == ".s64") tipo = ArgTipo::I64; else if (s == ".f64") tipo = ArgTipo::F64;
      else if (s == ".u32" || s == ".b32") tipo = ArgTipo::U32; else if (s == ".s32") tipo = ArgTipo::I32; else if (s == ".f32") tipo = ArgTipo::F32; else return false;
      tipoTok = s; tieneTipo = true; continue;
    }
    if (!tieneTipo || !esIdentificador(s)) return false; tieneNombre = true;
  }
  if (!tieneTipo || !tieneNombre) return false;
  if (ptr && tipoTok != ".u64" && tipoTok != ".b64") return false;
  out = ptr ? ArgTipo::Vram : tipo; return true;
}
// Autoridad cuando el driver no expone cuFuncGetParamInfo (y siempre aplicada ademas): exige UN solo
// .entry <nombre> al nivel superior, sin contar comentarios, con cantidad y tipo exactos de .param.
bool validarFirmaPtx(const std::string& ptx, const std::string& nombre, const std::vector<ArgTipo>& firma) {
  if (ptx.find('\0') != std::string::npos) return false;
  std::string limpio; if (!quitarComentariosPtx(ptx, limpio)) return false;
  const std::vector<TokPtx> tk = tokenizarPtx(limpio);
  int profundidad = 0, encontrados = 0; bool coincide = false;
  for (size_t i = 0; i < tk.size(); i++) {
    const TokPtx& t = tk[i];
    if (t.clase == TokPtx::Punt) { if (t.s == "{") profundidad++; else if (t.s == "}") { if (--profundidad < 0) return false; } continue; }
    if (t.clase != TokPtx::Id || profundidad != 0 || t.s != ".entry") continue;
    if (i + 1 >= tk.size() || tk[i + 1].clase != TokPtx::Id) return false;
    if (tk[i + 1].s != nombre) continue;
    if (++encontrados > 1) return false;
    size_t p = i + 2; std::vector<ArgTipo> tipos;
    if (p < tk.size() && esPunt(tk[p], "(")) {
      p++; bool cerrado = false;
      if (p < tk.size() && esPunt(tk[p], ")")) { cerrado = true; }
      else while (p < tk.size()) {
        size_t ini = p;
        while (p < tk.size() && tk[p].clase == TokPtx::Id) p++;
        if (p >= tk.size() || tk[p].clase != TokPtx::Punt || (tk[p].s != "," && tk[p].s != ")")) return false;
        ArgTipo at = ArgTipo::U32; if (!parsearParamPtx(tk, ini, p, at)) return false; tipos.push_back(at);
        if (tk[p].s == ")") { cerrado = true; break; } p++;
      }
      if (!cerrado) return false;
    }
    if (tipos.size() != firma.size()) return false;
    for (size_t k = 0; k < firma.size(); k++) if (tipos[k] != firma[k]) return false;
    coincide = true;
  }
  return coincide && encontrados == 1 && profundidad == 0;
}
}  // namespace
namespace {
CUresult prepararDesregistroLocked(uint64_t devId, napi_env owner) {
  auto dit = g_devices.find(devId); if (dit == g_devices.end()) return static_cast<CUresult>(-14);
  CUresult cr = g_api.cuCtxSetCurrent(dit->second.ctx); if (cr != CUDA_SUCCESS) return cr;
  CUresult r = g_api.cuStreamSynchronize(nullptr); if (r != CUDA_SUCCESS) return r;
  for (auto& kv : g_streams) if (kv.second.devId == devId && (kv.second.ownerEnv == owner || kv.second.ownerEnv == nullptr)) { r = g_api.cuStreamSynchronize(kv.second.stream); if (r != CUDA_SUCCESS) return r; }
  return CUDA_SUCCESS;
}
// Hay algun recurso vivo (registro host, modulo, stream, evento o VRAM) apuntando a este devId?
bool hayRecursosDeDevLocked(uint64_t devId) {
  for (auto& kv : g_hostRegs) if (kv.second.devId == devId) return true;
  for (auto& kv : g_modules) if (kv.second.devId == devId) return true;
  for (auto& kv : g_streams) if (kv.second.devId == devId) return true;
  for (auto& kv : g_events) if (kv.second.devId == devId) return true;
  for (auto& kv : g_vram) if (kv.second.devId == devId) return true;
  return false;
}
bool ctxOkLocked(uint64_t devId) { auto dit = g_devices.find(devId); return dit != g_devices.end() && g_api.cuCtxSetCurrent(dit->second.ctx) == CUDA_SUCCESS; }
// Limpieza de UN ownerEnv (y de los huerfanos: ownerEnv == nullptr) bajo g_mutex, SIN asignar memoria dinamica:
// recorre las tablas en sitio y no usa std::vector ni reserve(), de modo que no puede lanzar std::bad_alloc.
// Lo que el driver se niega a liberar NO se pierde: queda marcado huerfano (ownerEnv = nullptr) con su respaldo
// (shared_ptr<BackingStore>) y su contexto primario vivos, para reintentarlo en el siguiente barrido.
// Los respaldos liberados se entregan en `lote` (bufer fijo del llamador, en pila) para soltarlos FUERA de g_mutex.
using Lote = std::shared_ptr<v8::BackingStore>;
constexpr size_t kTamLote = 32;
// Fase A: registros host (primero, porque un dispositivo no se libera con registros vivos). Visita los ids >= `desde`;
// devuelve true si se detuvo con el lote lleno (quedan ids por visitar, el siguiente `desde` va actualizado).
bool barrerHostLocked(napi_env env, Lote* lote, size_t cap, size_t& n, uint64_t& desde) noexcept {
  try {
    auto mio = [&](napi_env e) { return e == env || e == nullptr; };
    for (auto it = g_hostRegs.lower_bound(desde); it != g_hostRegs.end();) {
      if (n >= cap) { desde = it->first; return true; }
      if (!mio(it->second.ownerEnv)) { ++it; continue; }
      if (g_api.lib == nullptr) { lote[n++] = std::move(it->second.backing); it = g_hostRegs.erase(it); continue; }
      if (it->second.ownerEnv == nullptr) g_reintentosHuerfanos++;
      CUresult prep = prepararDesregistroLocked(it->second.devId, env);
      if (prep != CUDA_SUCCESS) { g_fallosCleanup++; it->second.ownerEnv = nullptr; std::fprintf(stderr, "atlas-gpu cleanup: sincronizacion previa al desregistro fallo (%d), registro huerfano conservado con su respaldo y su dispositivo\n", static_cast<int>(prep)); ++it; continue; }
      CUresult r = g_api.cuMemHostUnregister(it->second.ptr);
      if (r != CUDA_SUCCESS) { g_fallosCleanup++; it->second.ownerEnv = nullptr; std::fprintf(stderr, "atlas-gpu cleanup: cuMemHostUnregister fallo (%d), registro huerfano conservado con su respaldo y su dispositivo\n", static_cast<int>(r)); ++it; continue; }
      lote[n++] = std::move(it->second.backing); it = g_hostRegs.erase(it);
    }
  } catch (...) {}
  return false;
}
// Fase B: todo lo que no es un registro host (los registros ya se barrieron enteros).
void barrerRestoLocked(napi_env env) noexcept {
  try {
    auto mio = [&](napi_env e) { return e == env || e == nullptr; };
    if (g_api.lib == nullptr) {
      for (auto it = g_funcs.begin(); it != g_funcs.end();) { if (mio(it->second.ownerEnv)) it = g_funcs.erase(it); else ++it; }
      for (auto it = g_modules.begin(); it != g_modules.end();) { if (mio(it->second.ownerEnv)) it = g_modules.erase(it); else ++it; }
      for (auto it = g_streams.begin(); it != g_streams.end();) { if (mio(it->second.ownerEnv)) it = g_streams.erase(it); else ++it; }
      for (auto it = g_events.begin(); it != g_events.end();) { if (mio(it->second.ownerEnv)) it = g_events.erase(it); else ++it; }
      for (auto it = g_vram.begin(); it != g_vram.end();) { if (mio(it->second.ownerEnv)) it = g_vram.erase(it); else ++it; }
      for (auto it = g_devices.begin(); it != g_devices.end();) { if (mio(it->second.ownerEnv)) it = g_devices.erase(it); else ++it; }
      return;
    }
    for (auto it = g_funcs.begin(); it != g_funcs.end();) { if (mio(it->second.ownerEnv)) it = g_funcs.erase(it); else ++it; }
    for (auto it = g_modules.begin(); it != g_modules.end();) {
      if (!mio(it->second.ownerEnv)) { ++it; continue; }
      if (it->second.ownerEnv == nullptr || it->second.pendiente) g_reintentosHuerfanos++;
      if (!ctxOkLocked(it->second.devId)) { g_fallosCleanup++; it->second.ownerEnv = nullptr; ++it; continue; }
      if (g_api.cuModuleUnload(it->second.module) == CUDA_SUCCESS) it = g_modules.erase(it); else { g_fallosCleanup++; it->second.ownerEnv = nullptr; ++it; }
    }
    for (auto it = g_streams.begin(); it != g_streams.end();) {
      if (!mio(it->second.ownerEnv)) { ++it; continue; }
      if (it->second.ownerEnv == nullptr) g_reintentosHuerfanos++;
      if (!ctxOkLocked(it->second.devId)) { g_fallosCleanup++; it->second.ownerEnv = nullptr; ++it; continue; }
      if (g_api.cuStreamDestroy_v2(it->second.stream) == CUDA_SUCCESS) it = g_streams.erase(it); else { g_fallosCleanup++; it->second.ownerEnv = nullptr; ++it; }
    }
    for (auto it = g_events.begin(); it != g_events.end();) {
      if (!mio(it->second.ownerEnv)) { ++it; continue; }
      if (it->second.ownerEnv == nullptr) g_reintentosHuerfanos++;
      if (!ctxOkLocked(it->second.devId)) { g_fallosCleanup++; it->second.ownerEnv = nullptr; ++it; continue; }
      if (g_api.cuEventDestroy_v2(it->second.event) == CUDA_SUCCESS) it = g_events.erase(it); else { g_fallosCleanup++; it->second.ownerEnv = nullptr; ++it; }
    }
    for (auto it = g_vram.begin(); it != g_vram.end();) {
      if (!mio(it->second.ownerEnv)) { ++it; continue; }
      if (it->second.ownerEnv == nullptr) g_reintentosHuerfanos++;
      if (!ctxOkLocked(it->second.devId)) { g_fallosCleanup++; it->second.ownerEnv = nullptr; ++it; continue; }
      if (g_api.cuMemFree_v2(it->second.ptr) == CUDA_SUCCESS) it = g_vram.erase(it); else { g_fallosCleanup++; it->second.ownerEnv = nullptr; ++it; }
    }
    // El dispositivo propietario NO se libera mientras quede cualquier recurso vivo que apunte a su devId.
    for (auto it = g_devices.begin(); it != g_devices.end();) {
      if (!mio(it->second.ownerEnv)) { ++it; continue; }
      if (hayRecursosDeDevLocked(it->first)) { g_fallosCleanup++; it->second.ownerEnv = nullptr; ++it; continue; }
      if (it->second.ownerEnv == nullptr) g_reintentosHuerfanos++;
      CUresult r = g_api.cuDevicePrimaryCtxRelease_v2(it->second.dev);
      if (r != CUDA_SUCCESS) { g_fallosCleanup++; it->second.ownerEnv = nullptr; std::fprintf(stderr, "atlas-gpu cleanup: cuDevicePrimaryCtxRelease fallo (%d), dispositivo huerfano conservado\n", static_cast<int>(r)); ++it; continue; }
      it = g_devices.erase(it);
    }
  } catch (...) {}
}
// Barrido completo de `env` (+ huerfanos) por tandas: cada tanda toma g_mutex, llena un lote fijo de a lo sumo
// kTamLote respaldos y lo suelta FUERA del candado al cerrar la iteracion. Cero asignaciones dinamicas.
// Con g_api.lib cargada exige que el llamador NO tenga g_mutex.
void barrerEntornoFueraDeLock(napi_env env) noexcept {
  try {
    uint64_t desde = 0; bool mas = true;
    while (mas) {
      Lote lote[kTamLote]; size_t n = 0;
      { std::lock_guard<std::mutex> lock(g_mutex); mas = barrerHostLocked(env, lote, kTamLote, n, desde); if (!mas) barrerRestoLocked(env); }
    }  // `lote` (los BackingStore) se destruye aqui, sin g_mutex
  } catch (...) {}
}
// Hook de cierre del Environment (se registra con napi_add_env_cleanup_hook).
void cleanupEnv(void* data) noexcept { barrerEntornoFueraDeLock(static_cast<napi_env>(data)); }
// Libera recursos de un dispositivo (bajo g_mutex). Host primero; false si algo falla y se conserva lo pendiente.
bool releaseDeviceResourcesLocked(uint64_t devId, napi_env soloEnv, Sueltos& sueltos, ErrorCapturado& errOut) {
  auto dit = g_devices.find(devId); if (dit == g_devices.end()) { errOut = capNom(-11, "DISPOSITIVO_NO_ABIERTO", "devId desconocido"); return false; }
  CUresult cr = g_api.cuCtxSetCurrent(dit->second.ctx); if (cr != CUDA_SUCCESS) { errOut = capCuda(cr); return false; }
  CUresult sr = g_api.cuStreamSynchronize(nullptr); if (sr != CUDA_SUCCESS) { errOut = capCuda(sr); return false; }
  for (auto& kv : g_streams) if (kv.second.devId == devId && (soloEnv == nullptr || kv.second.ownerEnv == soloEnv)) { sr = g_api.cuStreamSynchronize(kv.second.stream); if (sr != CUDA_SUCCESS) { errOut = capCuda(sr); return false; } }
  sueltos.reserve(sueltos.size() + g_hostRegs.size());
  for (auto it = g_hostRegs.begin(); it != g_hostRegs.end();) {
    if (it->second.devId == devId && (soloEnv == nullptr || it->second.ownerEnv == soloEnv)) {
      CUresult r = g_api.cuMemHostUnregister(it->second.ptr); if (r != CUDA_SUCCESS) { errOut = capCuda(r); return false; }
      sueltos.push_back(std::move(it->second.backing)); it = g_hostRegs.erase(it);
    } else ++it;
  }
  for (auto it = g_modules.begin(); it != g_modules.end();) {
    if (it->second.devId == devId && (soloEnv == nullptr || it->second.ownerEnv == soloEnv)) {
      uint64_t mid = it->first; CUresult r = g_api.cuModuleUnload(it->second.module); if (r != CUDA_SUCCESS) { errOut = capCuda(r); return false; }
      for (auto f = g_funcs.begin(); f != g_funcs.end();) { if (f->second.modId == mid) f = g_funcs.erase(f); else ++f; } it = g_modules.erase(it);
    } else ++it;
  }
  for (auto it = g_streams.begin(); it != g_streams.end();) {
    if (it->second.devId == devId && (soloEnv == nullptr || it->second.ownerEnv == soloEnv)) {
      CUresult r = g_api.cuStreamDestroy_v2(it->second.stream); if (r != CUDA_SUCCESS) { errOut = capCuda(r); return false; } it = g_streams.erase(it);
    } else ++it;
  }
  for (auto it = g_events.begin(); it != g_events.end();) {
    if (it->second.devId == devId && (soloEnv == nullptr || it->second.ownerEnv == soloEnv)) {
      CUresult r = g_api.cuEventDestroy_v2(it->second.event); if (r != CUDA_SUCCESS) { errOut = capCuda(r); return false; } it = g_events.erase(it);
    } else ++it;
  }
  for (auto it = g_vram.begin(); it != g_vram.end();) {
    if (it->second.devId == devId && (soloEnv == nullptr || it->second.ownerEnv == soloEnv)) {
      CUresult r = g_api.cuMemFree_v2(it->second.ptr); if (r != CUDA_SUCCESS) { errOut = capCuda(r); return false; } it = g_vram.erase(it);
    } else ++it;
  }
  return true;
}
}  // namespace
namespace {
napi_value fnDisponible(napi_env env, napi_callback_info info) {
  try {
    size_t argc = 1; napi_value argv[1] = {nullptr}; napi_get_cb_info(env, info, &argc, argv, nullptr, nullptr);
    std::string ruta; bool tieneRuta = argc >= 1 && getStr(env, argv[0], ruta) && !ruta.empty();
    if (tieneRuta) return probeRuta(env, ruta);
    ErrorCapturado err; bool okDisp = false;
    { std::lock_guard<std::mutex> lock(g_mutex); okDisp = ensureApiLocked(err); }
    if (!okDisp) { napi_value o = makeObj(env); setBool(env, o, "ok", false); setBool(env, o, "disponible", false); setStr(env, o, "nombre", err.nombre); setStr(env, o, "mensaje", err.mensaje); return o; }
    napi_value o = okObj(env); setBool(env, o, "disponible", true); return o;
  } catch (...) { return errLit(env, -3, "EXCEPCION_NATIVA", "excepcion en disponible"); }
}
struct InfoDisp { int indice; std::string nombre; size_t total; size_t libre; int major; int minor; std::string pci; };
napi_value fnListar(napi_env env, napi_callback_info) {
  try {
    ErrorCapturado err; std::vector<InfoDisp> infos; CUresult fallo = CUDA_SUCCESS;
    {
      std::lock_guard<std::mutex> lock(g_mutex);
      if (!ensureApiLocked(err)) { /* emitir fuera */ }
      else {
        int count = 0; CUresult r = g_api.cuDeviceGetCount(&count);
        if (r != CUDA_SUCCESS) { err = capCuda(r); }
        else for (int i = 0; i < count; i++) {
          CUdevice dev = 0; g_api.cuDeviceGet(&dev, i); char name[256] = {0}; g_api.cuDeviceGetName(name, sizeof(name), dev);
          size_t total = 0; g_api.cuDeviceTotalMem_v2(&total, dev); int major = 0, minor = 0;
          g_api.cuDeviceGetAttribute(&major, CU_DEVICE_ATTRIBUTE_COMPUTE_CAPABILITY_MAJOR, dev);
          g_api.cuDeviceGetAttribute(&minor, CU_DEVICE_ATTRIBUTE_COMPUTE_CAPABILITY_MINOR, dev);
          char pci[32] = {0}; g_api.cuDeviceGetPCIBusId(pci, sizeof(pci), dev); size_t libre = 0; CUcontext ctx = nullptr;
          if (g_api.cuDevicePrimaryCtxRetain(&ctx, dev) == CUDA_SUCCESS) { if (g_api.cuCtxSetCurrent(ctx) == CUDA_SUCCESS) { size_t t = 0; g_api.cuMemGetInfo_v2(&libre, &t); } g_api.cuDevicePrimaryCtxRelease_v2(dev); }
          infos.push_back(InfoDisp{i, name, total, libre, major, minor, pci});
        }
        (void)fallo;
      }
    }
    if (err.presente) return emitirError(env, err);
    napi_value arr = nullptr; napi_create_array_with_length(env, infos.size(), &arr);
    for (size_t i = 0; i < infos.size(); i++) { napi_value item = makeObj(env); setNum(env, item, "indice", infos[i].indice); setStr(env, item, "nombre", infos[i].nombre); setNum(env, item, "vramTotal", static_cast<double>(infos[i].total)); setNum(env, item, "vramLibre", static_cast<double>(infos[i].libre)); setNum(env, item, "ccMayor", infos[i].major); setNum(env, item, "ccMenor", infos[i].minor); setStr(env, item, "pciBusId", infos[i].pci); napi_set_element(env, arr, static_cast<uint32_t>(i), item); }
    napi_value o = okObj(env); napi_set_named_property(env, o, "dispositivos", arr); return o;
  } catch (...) { return errLit(env, -3, "EXCEPCION_NATIVA", "excepcion en listarDispositivos"); }
}
napi_value fnAbrir(napi_env env, napi_callback_info info) {
  try {
    size_t argc = 2; napi_value argv[2] = {nullptr, nullptr}; napi_get_cb_info(env, info, &argc, argv, nullptr, nullptr);
    uint32_t indiceU = 0; if (argc < 1 || !parseU32(env, argv[0], indiceU)) return errLit(env, -1, "ARGUMENTO_INVALIDO", "indice de dispositivo requerido");
    int indice = static_cast<int>(indiceU); double pisoD = 0; bool tienePiso = false;
    if (argc >= 2 && argv[1] != nullptr) { napi_valuetype t = napi_undefined; napi_typeof(env, argv[1], &t); if (t != napi_undefined && t != napi_null) { if (!parseF64(env, argv[1], pisoD) || pisoD < 0) return errLit(env, -1, "ARGUMENTO_INVALIDO", "vramMinLibreBytes invalido"); tienePiso = true; } }
    (void)tienePiso;
    ErrorCapturado err; uint64_t nuevoId = 0; size_t libre = 0, total = 0; bool insuficiente = false;
    { std::lock_guard<std::mutex> lock(g_mutex); ensureApiLocked(err); }
    // Reintenta los recursos huerfanos que el driver no solto antes; los respaldos se sueltan fuera de g_mutex.
    if (!err.presente) barrerEntornoFueraDeLock(nullptr);
    if (!err.presente)
    {
      std::lock_guard<std::mutex> lock(g_mutex);
      {
        CUdevice dev = 0; CUresult r = g_api.cuDeviceGet(&dev, indice);
        if (r != CUDA_SUCCESS) err = capCuda(r);
        else {
          CUcontext ctx = nullptr; r = g_api.cuDevicePrimaryCtxRetain(&ctx, dev);
          if (r != CUDA_SUCCESS) err = capCuda(r);
          else {
            auto guardCtx = hacerGuard([&]() { if (err.presente || insuficiente) g_api.cuDevicePrimaryCtxRelease_v2(dev); });
            r = g_api.cuCtxSetCurrent(ctx); if (r != CUDA_SUCCESS) { err = capCuda(r); }
            else { r = g_api.cuMemGetInfo_v2(&libre, &total); if (r != CUDA_SUCCESS) err = capCuda(r); else if (pisoD > 0 && static_cast<double>(libre) < pisoD) { insuficiente = true; } else {
              int mtpb = 1024, mgx = 2147483647; g_api.cuDeviceGetAttribute(&mtpb, CU_DEVICE_ATTRIBUTE_MAX_THREADS_PER_BLOCK, dev); g_api.cuDeviceGetAttribute(&mgx, CU_DEVICE_ATTRIBUTE_MAX_GRID_DIM_X, dev);
              if (mtpb <= 0) mtpb = 1024; if (mgx <= 0) mgx = 2147483647;
              nuevoId = g_nextId++;
              try { g_devices[nuevoId] = DeviceCtx{indice, dev, ctx, env, mtpb, mgx}; } catch (...) { err = capNom(-3, "EXCEPCION_NATIVA", "sin memoria"); }
              if (!err.presente) guardCtx.cancelar();
            } }
          }
        }
      }
    }
    if (insuficiente) { napi_value o = errObj(env, -10, "VRAM_INSUFICIENTE", "vramLibre por debajo de vramMinLibreBytes"); setNum(env, o, "vramLibre", static_cast<double>(libre)); setNum(env, o, "vramTotal", static_cast<double>(total)); return o; }
    if (err.presente) return emitirError(env, err);
    napi_value o = okObj(env); setNum(env, o, "devId", static_cast<double>(nuevoId)); setNum(env, o, "indice", indice); setNum(env, o, "vramLibre", static_cast<double>(libre)); setNum(env, o, "vramTotal", static_cast<double>(total)); return o;
  } catch (...) { return errLit(env, -3, "EXCEPCION_NATIVA", "excepcion en abrirDispositivo"); }
}
napi_value fnCerrar(napi_env env, napi_callback_info info) {
  try {
    size_t argc = 1; napi_value argv[1] = {nullptr}; napi_get_cb_info(env, info, &argc, argv, nullptr, nullptr);
    uint64_t id = 0; if (argc < 1 || !parseU64(env, argv[0], id)) return errLit(env, -1, "ARGUMENTO_INVALIDO", "devId requerido");
    ErrorCapturado err; Sueltos sueltos;
    {
      std::lock_guard<std::mutex> lock(g_mutex);
      auto it = g_devices.find(id);
      if (it == g_devices.end()) err = capNom(-11, "DISPOSITIVO_NO_ABIERTO", "devId desconocido");
      else if (it->second.ownerEnv != env) err = capNom(-21, "HANDLE_AJENO", "devId pertenece a otro entorno");
      else if (g_api.lib != nullptr) {
        CUdevice dev = it->second.dev; ErrorCapturado errRel;
        if (releaseDeviceResourcesLocked(id, env, sueltos, errRel)) {
          // Solo se borra el dispositivo si el driver CONFIRMA la liberacion del contexto primario;
          // si falla se conserva (reintentable) y se informa ok:false.
          CUresult rr = g_api.cuDevicePrimaryCtxRelease_v2(dev);
          if (rr != CUDA_SUCCESS) err = capCuda(rr); else g_devices.erase(id);
        } else err = errRel;
      }
      else g_devices.erase(it);
    }
    if (err.presente) return emitirError(env, err);
    return okObj(env);
  } catch (...) { return errLit(env, -3, "EXCEPCION_NATIVA", "excepcion en cerrarDispositivo"); }
}
napi_value fnAlineacionSab(napi_env env, napi_callback_info info) {
  try {
    size_t argc = 2; napi_value argv[2] = {nullptr, nullptr}; napi_get_cb_info(env, info, &argc, argv, nullptr, nullptr);
    if (argc < 2) return errLit(env, -1, "ARGUMENTO_INVALIDO", "se requiere (buffer, alineacion)");
    void* data = nullptr; size_t bytes = 0; RespaldoSab rs;
    if (respaldoCompartido(argv[0], rs)) { data = rs.data; bytes = rs.bytes; if (data == nullptr || bytes == 0) return errObj(env, -22, "RANGO_INVALIDO", "offset de alineacion fuera de la capacidad del buffer"); }
    else if (!bufferPtr(env, argv[0], &data, &bytes) || data == nullptr) return errLit(env, -1, "ARGUMENTO_INVALIDO", "buffer no soportado para alineacionSab");
    uint64_t alU = 0; if (!parseU64(env, argv[1], alU) || alU < 1) return errLit(env, -1, "ARGUMENTO_INVALIDO", "alineacion invalida");
    if ((alU & (alU - 1)) != 0) return errLit(env, -1, "ARGUMENTO_INVALIDO", "alineacion debe ser potencia de dos");
    uintptr_t al = static_cast<uintptr_t>(alU); uintptr_t addr = reinterpret_cast<uintptr_t>(data); uintptr_t off = (al - (addr % al)) % al;
    if (bytes == 0 || off >= static_cast<uintptr_t>(bytes)) return errObj(env, -22, "RANGO_INVALIDO", "offset de alineacion fuera de la capacidad del buffer");
    napi_value o = okObj(env); setNum(env, o, "offset", static_cast<double>(off)); return o;
  } catch (...) { return errLit(env, -3, "EXCEPCION_NATIVA", "excepcion en alineacionSab"); }
}
napi_value fnRegistrarHost(napi_env env, napi_callback_info info) {
  try {
    size_t argc = 4; napi_value argv[4] = {nullptr, nullptr, nullptr, nullptr}; napi_get_cb_info(env, info, &argc, argv, nullptr, nullptr);
    if (argc < 4) return errLit(env, -1, "ARGUMENTO_INVALIDO", "se requiere (buffer, offsetBytes, longitudBytes, devId)");
    RespaldoSab rs;
    if (!respaldoCompartido(argv[0], rs) || rs.data == nullptr) return errLit(env, -1, "ARGUMENTO_INVALIDO", "registrarHost exige SharedArrayBuffer (o vista sobre SAB) no detachable");
    void* base = rs.data; size_t total = rs.bytes;
    size_t off = 0, len = 0; if (!parseSize(env, argv[1], off) || !parseSize(env, argv[2], len) || len == 0) return errLit(env, -1, "ARGUMENTO_INVALIDO", "offsetBytes/longitudBytes invalidos");
    if (!dentroDeRango(off, len, total)) return errLit(env, -1, "ARGUMENTO_INVALIDO", "registrarHost fuera del buffer");
    char* ptr = static_cast<char*>(base) + off;
    if ((reinterpret_cast<uintptr_t>(base) + static_cast<uintptr_t>(off)) % 4096 != 0) return errObj(env, -12, "ALINEACION_HOST", "la direccion host no es multiplo de 4096");
    uint64_t devId = 0;
    { napi_valuetype t = napi_undefined; napi_typeof(env, argv[3], &t); if (t == napi_undefined || t == napi_null || !parseU64(env, argv[3], devId) || devId == 0) return errLit(env, -1, "ARGUMENTO_INVALIDO", "devId propietario explicito y valido requerido"); }
    // `rs.store` (shared_ptr<BackingStore>) es la PROPIEDAD nativa del respaldo: vive en el registro hasta que
    // cuMemHostUnregister confirme, incluso si el Isolate/Environment del Worker desaparece.
    if (!g_bibliotecaFijada.load()) return errLit(env, -24, "BIBLIOTECA_NO_FIJADA", "el addon no pudo fijar su biblioteca: registrar memoria pinned no es seguro");
    ErrorCapturado err; uint64_t nuevoId = 0;
    {
      std::lock_guard<std::mutex> lock(g_mutex);
      if (!ensureApiLocked(err)) {}
      else {
        { auto dit = g_devices.find(devId); if (dit == g_devices.end()) err = capNom(-11, "DISPOSITIVO_NO_ABIERTO", "devId desconocido"); else if (dit->second.ownerEnv != env) err = capNom(-21, "HANDLE_AJENO", "devId pertenece a otro entorno"); }
        if (!err.presente) {
          { CUresult cr = setCurrentLocked(devId); if (cr != CUDA_SUCCESS) err = capCuda(cr); }
          if (!err.presente) {
            CUresult regRes = g_api.cuMemHostRegister_v2(ptr, len, CU_MEMHOSTREGISTER_PORTABLE);
            if (regRes != CUDA_SUCCESS) err = capCuda(regRes);
            else {
              nuevoId = g_nextId++;
              auto guardReg = hacerGuard([&]() { g_api.cuMemHostUnregister(ptr); });
              try { g_hostRegs[nuevoId] = HostReg{ptr, len, rs.store, devId, env}; guardReg.cancelar(); } catch (...) { err = capNom(-3, "EXCEPCION_NATIVA", "sin memoria"); }
            }
          }
        }
      }
    }
    if (err.presente) return emitirError(env, err);
    napi_value o = okObj(env); setNum(env, o, "regId", static_cast<double>(nuevoId)); return o;
  } catch (...) { return errLit(env, -3, "EXCEPCION_NATIVA", "excepcion en registrarHost"); }
}
napi_value fnDesregistrarHost(napi_env env, napi_callback_info info) {
  try {
    size_t argc = 1; napi_value argv[1] = {nullptr}; napi_get_cb_info(env, info, &argc, argv, nullptr, nullptr);
    uint64_t id = 0; if (argc < 1 || !parseU64(env, argv[0], id)) return errLit(env, -1, "ARGUMENTO_INVALIDO", "regId requerido");
    ErrorCapturado err; std::shared_ptr<v8::BackingStore> respaldoSuelto;
    {
      std::lock_guard<std::mutex> lock(g_mutex);
      auto it = g_hostRegs.find(id);
      if (it == g_hostRegs.end()) err = capNom(-13, "REGISTRO_NO_EXISTE", "regId desconocido");
      else if (it->second.ownerEnv != env) err = capNom(-21, "HANDLE_AJENO", "regId pertenece a otro entorno");
      else if (g_api.lib != nullptr) {
        CUresult prep = prepararDesregistroLocked(it->second.devId, env);
        if (prep != CUDA_SUCCESS) err = capCuda(prep);
        else {
          CUresult r = g_api.cuMemHostUnregister(it->second.ptr);
          if (r != CUDA_SUCCESS) err = capCuda(r); else { respaldoSuelto = std::move(it->second.backing); g_hostRegs.erase(it); }
        }
      } else { respaldoSuelto = std::move(it->second.backing); g_hostRegs.erase(it); }
    }
    if (err.presente) return emitirError(env, err);
    return okObj(env);
  } catch (...) { return errLit(env, -3, "EXCEPCION_NATIVA", "excepcion en desregistrarHost"); }
}
napi_value fnAsignarVram(napi_env env, napi_callback_info info) {
  try {
    size_t argc = 2; napi_value argv[2] = {nullptr, nullptr}; napi_get_cb_info(env, info, &argc, argv, nullptr, nullptr);
    uint64_t devId = 0; size_t bytesIn = 0; if (argc < 2 || !parseU64(env, argv[0], devId) || !parseSize(env, argv[1], bytesIn) || bytesIn == 0) return errLit(env, -1, "ARGUMENTO_INVALIDO", "se requiere (devId, bytes)");
    if (bytesIn > std::numeric_limits<size_t>::max() - 255) return errLit(env, -1, "ARGUMENTO_INVALIDO", "bytes desborda size_t al alinear a 256");
    size_t bytes = (bytesIn + 255) & ~static_cast<size_t>(255);
    ErrorCapturado err; uint64_t nuevoId = 0;
    {
      std::lock_guard<std::mutex> lock(g_mutex);
      auto dit = g_devices.find(devId);
      if (dit == g_devices.end()) err = capNom(-11, "DISPOSITIVO_NO_ABIERTO", "devId desconocido");
      else if (dit->second.ownerEnv != env) err = capNom(-21, "HANDLE_AJENO", "devId pertenece a otro entorno");
      else { CUresult cr = setCurrentLocked(devId); if (cr != CUDA_SUCCESS) err = capCuda(cr); else { CUdeviceptr p = 0; CUresult r = g_api.cuMemAlloc_v2(&p, bytes); if (r != CUDA_SUCCESS) err = capCuda(r); else { auto guardP = hacerGuard([&]() { g_api.cuMemFree_v2(p); }); nuevoId = g_nextId++; try { g_vram[nuevoId] = VramBuf{devId, p, bytes, env}; guardP.cancelar(); } catch (...) { err = capNom(-3, "EXCEPCION_NATIVA", "sin memoria"); } } } }
    }
    if (err.presente) return emitirError(env, err);
    napi_value o = okObj(env); setNum(env, o, "vramId", static_cast<double>(nuevoId)); setNum(env, o, "bytes", static_cast<double>(bytes)); return o;
  } catch (...) { return errLit(env, -3, "EXCEPCION_NATIVA", "excepcion en asignarVram"); }
}
napi_value fnLiberarVram(napi_env env, napi_callback_info info) {
  try {
    size_t argc = 1; napi_value argv[1] = {nullptr}; napi_get_cb_info(env, info, &argc, argv, nullptr, nullptr);
    uint64_t id = 0; if (argc < 1 || !parseU64(env, argv[0], id)) return errLit(env, -1, "ARGUMENTO_INVALIDO", "vramId requerido");
    ErrorCapturado err;
    { std::lock_guard<std::mutex> lock(g_mutex); auto it = g_vram.find(id); if (it == g_vram.end()) err = capNom(-15, "VRAM_NO_EXISTE", "vramId desconocido"); else if (it->second.ownerEnv != env) err = capNom(-21, "HANDLE_AJENO", "vramId pertenece a otro entorno"); else { CUresult cr = setCurrentLocked(it->second.devId); if (cr != CUDA_SUCCESS) err = capCuda(cr); else { CUresult r = g_api.cuMemFree_v2(it->second.ptr); if (r != CUDA_SUCCESS) err = capCuda(r); else g_vram.erase(it); } } }
    if (err.presente) return emitirError(env, err); return okObj(env);
  } catch (...) { return errLit(env, -3, "EXCEPCION_NATIVA", "excepcion en liberarVram"); }
}
napi_value fnCrearStream(napi_env env, napi_callback_info info) {
  try {
    size_t argc = 1; napi_value argv[1] = {nullptr}; napi_get_cb_info(env, info, &argc, argv, nullptr, nullptr);
    uint64_t devId = 0; if (argc < 1 || !parseU64(env, argv[0], devId)) return errLit(env, -1, "ARGUMENTO_INVALIDO", "devId requerido");
    ErrorCapturado err; uint64_t nuevoId = 0;
    { std::lock_guard<std::mutex> lock(g_mutex); auto dit = g_devices.find(devId); if (dit == g_devices.end()) err = capNom(-11, "DISPOSITIVO_NO_ABIERTO", "devId desconocido"); else if (dit->second.ownerEnv != env) err = capNom(-21, "HANDLE_AJENO", "devId pertenece a otro entorno"); else { CUresult cr = setCurrentLocked(devId); if (cr != CUDA_SUCCESS) err = capCuda(cr); else { CUstream s = nullptr; CUresult r = g_api.cuStreamCreate(&s, CU_STREAM_NON_BLOCKING); if (r != CUDA_SUCCESS) err = capCuda(r); else { auto g = hacerGuard([&]() { g_api.cuStreamDestroy_v2(s); }); nuevoId = g_nextId++; try { g_streams[nuevoId] = StreamRec{devId, s, env}; g.cancelar(); } catch (...) { err = capNom(-3, "EXCEPCION_NATIVA", "sin memoria"); } } } } }
    if (err.presente) return emitirError(env, err); napi_value o = okObj(env); setNum(env, o, "streamId", static_cast<double>(nuevoId)); return o;
  } catch (...) { return errLit(env, -3, "EXCEPCION_NATIVA", "excepcion en crearStream"); }
}
napi_value fnDestruirStream(napi_env env, napi_callback_info info) {
  try {
    size_t argc = 1; napi_value argv[1] = {nullptr}; napi_get_cb_info(env, info, &argc, argv, nullptr, nullptr);
    uint64_t id = 0; if (argc < 1 || !parseU64(env, argv[0], id)) return errLit(env, -1, "ARGUMENTO_INVALIDO", "streamId requerido");
    ErrorCapturado err;
    { std::lock_guard<std::mutex> lock(g_mutex); auto it = g_streams.find(id); if (it == g_streams.end()) err = capNom(-16, "STREAM_NO_EXISTE", "streamId desconocido"); else if (it->second.ownerEnv != env) err = capNom(-21, "HANDLE_AJENO", "streamId pertenece a otro entorno"); else { CUresult cr = setCurrentLocked(it->second.devId); if (cr != CUDA_SUCCESS) err = capCuda(cr); else { CUresult r = g_api.cuStreamDestroy_v2(it->second.stream); if (r != CUDA_SUCCESS) err = capCuda(r); else g_streams.erase(it); } } }
    if (err.presente) return emitirError(env, err); return okObj(env);
  } catch (...) { return errLit(env, -3, "EXCEPCION_NATIVA", "excepcion en destruirStream"); }
}
napi_value fnCrearEvento(napi_env env, napi_callback_info info) {
  try {
    size_t argc = 1; napi_value argv[1] = {nullptr}; napi_get_cb_info(env, info, &argc, argv, nullptr, nullptr);
    uint64_t devId = 0; if (argc < 1 || !parseU64(env, argv[0], devId)) return errLit(env, -1, "ARGUMENTO_INVALIDO", "devId requerido");
    ErrorCapturado err; uint64_t nuevoId = 0;
    { std::lock_guard<std::mutex> lock(g_mutex); auto dit = g_devices.find(devId); if (dit == g_devices.end()) err = capNom(-11, "DISPOSITIVO_NO_ABIERTO", "devId desconocido"); else if (dit->second.ownerEnv != env) err = capNom(-21, "HANDLE_AJENO", "devId pertenece a otro entorno"); else { CUresult cr = setCurrentLocked(devId); if (cr != CUDA_SUCCESS) err = capCuda(cr); else { CUevent e = nullptr; CUresult r = g_api.cuEventCreate(&e, CU_EVENT_BLOCKING_SYNC); if (r != CUDA_SUCCESS) err = capCuda(r); else { auto g = hacerGuard([&]() { g_api.cuEventDestroy_v2(e); }); nuevoId = g_nextId++; try { g_events[nuevoId] = EventRec{devId, e, env}; g.cancelar(); } catch (...) { err = capNom(-3, "EXCEPCION_NATIVA", "sin memoria"); } } } } }
    if (err.presente) return emitirError(env, err); napi_value o = okObj(env); setNum(env, o, "evId", static_cast<double>(nuevoId)); return o;
  } catch (...) { return errLit(env, -3, "EXCEPCION_NATIVA", "excepcion en crearEvento"); }
}
napi_value fnDestruirEvento(napi_env env, napi_callback_info info) {
  try {
    size_t argc = 1; napi_value argv[1] = {nullptr}; napi_get_cb_info(env, info, &argc, argv, nullptr, nullptr);
    uint64_t id = 0; if (argc < 1 || !parseU64(env, argv[0], id)) return errLit(env, -1, "ARGUMENTO_INVALIDO", "evId requerido");
    ErrorCapturado err;
    { std::lock_guard<std::mutex> lock(g_mutex); auto it = g_events.find(id); if (it == g_events.end()) err = capNom(-17, "EVENTO_NO_EXISTE", "evId desconocido"); else if (it->second.ownerEnv != env) err = capNom(-21, "HANDLE_AJENO", "evId pertenece a otro entorno"); else { CUresult cr = setCurrentLocked(it->second.devId); if (cr != CUDA_SUCCESS) err = capCuda(cr); else { CUresult r = g_api.cuEventDestroy_v2(it->second.event); if (r != CUDA_SUCCESS) err = capCuda(r); else g_events.erase(it); } } }
    if (err.presente) return emitirError(env, err); return okObj(env);
  } catch (...) { return errLit(env, -3, "EXCEPCION_NATIVA", "excepcion en destruirEvento"); }
}
}  // namespace
namespace {
struct FnSpec { std::string nombre; std::vector<ArgTipo> firma; bool tieneFirma = false; };
// Deshace (bajo g_mutex) un modulo ya registrado y todas sus funciones. Idempotente.
// 1) Invalida YA todas las funciones del modulo (las insertadas y cualquier otra con ese modId): ninguna queda usable.
// 2) El modulo solo se borra de g_modules si cuCtxSetCurrent Y cuModuleUnload tienen exito; si falla cualquiera de los
//    dos se CONSERVA la entrada marcada `pendiente` (con su ownerEnv) para que cerrarDispositivo o el cierre del
//    entorno reintenten cuModuleUnload y el handle del modulo no se pierda.
void deshacerModuloLocked(uint64_t modId, const std::vector<uint64_t>& fnIds) noexcept {
  try {
    for (uint64_t id : fnIds) g_funcs.erase(id);
    for (auto f = g_funcs.begin(); f != g_funcs.end();) { if (f->second.modId == modId) f = g_funcs.erase(f); else ++f; }
    auto mit = g_modules.find(modId);
    if (mit == g_modules.end()) return;
    CUresult c = setCurrentLocked(mit->second.devId);
    CUresult u = c == CUDA_SUCCESS ? g_api.cuModuleUnload(mit->second.module) : c;
    if (u == CUDA_SUCCESS) { g_modules.erase(mit); return; }
    mit->second.pendiente = true; g_fallosCleanup++;
    std::fprintf(stderr, "atlas-gpu rollback: no se pudo descargar el modulo %llu (%d), se conserva pendiente de descarga\n", static_cast<unsigned long long>(modId), static_cast<int>(u));
  } catch (...) {}
}
napi_value fnPtxPercepcion(napi_env env, napi_callback_info info) {
  size_t argc = 1; napi_value argv[1] = {nullptr}; napi_get_cb_info(env, info, &argc, argv, nullptr, nullptr);
  uint64_t kernel = 0;
  if (argc != 1 || !parseU64(env, argv[0], kernel) || kernel > 2) {
    return errLit(env, -1, "ARGUMENTO_INVALIDO", "kernel de percepción desconocido");
  }
  const char* disponibles[] = {aplicar_parches_ptx, percibir_fauna_ptx, percibir_personas_ptx};
  napi_value ptx = nullptr;
  if (napi_create_string_utf8(env, disponibles[kernel], NAPI_AUTO_LENGTH, &ptx) != napi_ok)
    return errLit(env, -3, "EXCEPCION_NATIVA", "no se pudo leer el PTX embebido");
  return ptx;
}
napi_value fnCargarPtx(napi_env env, napi_callback_info info) {
  uint64_t modConfirmado = 0; std::vector<uint64_t> fnsConfirmadas;  // para revertir si falla la respuesta
  try {
    size_t argc = 3; napi_value argv[3] = {nullptr, nullptr, nullptr}; napi_get_cb_info(env, info, &argc, argv, nullptr, nullptr);
    uint64_t devId = 0; std::string ptx;
    if (argc < 3 || !parseU64(env, argv[0], devId) || !getStr(env, argv[1], ptx) || ptx.empty()) return errLit(env, -1, "ARGUMENTO_INVALIDO", "se requiere (devId, ptxString, funciones[])");
    if (ptx.find('\0') != std::string::npos) return errLit(env, -1, "ARGUMENTO_INVALIDO", "ptx contiene NUL: el driver veria un texto distinto del validado");
    bool isArr = false; napi_is_array(env, argv[2], &isArr); if (!isArr) return errLit(env, -1, "ARGUMENTO_INVALIDO", "funciones debe ser un arreglo");
    uint32_t nFn = 0; napi_get_array_length(env, argv[2], &nFn);
    std::vector<FnSpec> specs;
    for (uint32_t i = 0; i < nFn; i++) {
      napi_value el = nullptr; napi_get_element(env, argv[2], i, &el);
      napi_valuetype t = napi_undefined; napi_typeof(env, el, &t);
      if (t == napi_string) { return errObj(env, -23, "ABI_KERNEL_INVALIDA", "cargarPtx exige firma explicita { nombre, args: [...] }"); }
      else if (t == napi_object) {
        napi_value nomV = nullptr; if (napi_get_named_property(env, el, "nombre", &nomV) != napi_ok) return errLit(env, -1, "ARGUMENTO_INVALIDO", "funcion sin nombre");
        std::string s; if (!getStr(env, nomV, s) || s.empty()) return errLit(env, -1, "ARGUMENTO_INVALIDO", "nombre de funcion invalido");
        FnSpec sp; sp.nombre = s; sp.tieneFirma = true;
        napi_value argsV = nullptr; bool hasArgs = false; napi_has_named_property(env, el, "args", &hasArgs);
        if (!hasArgs) { napi_has_named_property(env, el, "firma", &hasArgs); if (hasArgs) napi_get_named_property(env, el, "firma", &argsV); else return errObj(env, -23, "ABI_KERNEL_INVALIDA", "cargarPtx exige firma explicita { nombre, args: [...] }"); }
        else napi_get_named_property(env, el, "args", &argsV);
        bool esArr2 = false; napi_is_array(env, argsV, &esArr2); if (!esArr2) return errObj(env, -23, "ABI_KERNEL_INVALIDA", "args de funcion debe ser arreglo");
        uint32_t nA = 0; napi_get_array_length(env, argsV, &nA);
        for (uint32_t j = 0; j < nA; j++) { napi_value av = nullptr; napi_get_element(env, argsV, j, &av); std::string ts; if (!getStr(env, av, ts)) return errLit(env, -1, "ARGUMENTO_INVALIDO", "tipo de firma invalido"); ArgTipo at; if (!parseTipo(ts, at)) return errLit(env, -1, "ARGUMENTO_INVALIDO", "tipo de firma no soportado"); sp.firma.push_back(at); }
        specs.push_back(sp);
      } else return errLit(env, -1, "ARGUMENTO_INVALIDO", "funciones: elemento invalido");
    }
    for (auto& sp : specs) if (!sp.tieneFirma || !validarFirmaPtx(ptx, sp.nombre, sp.firma)) return errObj(env, -23, "ABI_KERNEL_INVALIDA", "la firma declarada no coincide con el .entry del PTX");
    ErrorCapturado err; uint64_t modId = 0; std::vector<uint64_t> fnIds; fnIds.reserve(specs.size()); bool abiDriver = false;
    {
      std::lock_guard<std::mutex> lock(g_mutex);
      auto dit = g_devices.find(devId);
      if (dit == g_devices.end()) err = capNom(-11, "DISPOSITIVO_NO_ABIERTO", "devId desconocido");
      else if (dit->second.ownerEnv != env) err = capNom(-21, "HANDLE_AJENO", "devId pertenece a otro entorno");
      else { CUresult cr = setCurrentLocked(devId); if (cr != CUDA_SUCCESS) err = capCuda(cr); else {
        CUmodule mod = nullptr; CUresult r = g_api.cuModuleLoadData(&mod, ptx.c_str());
        if (r != CUDA_SUCCESS) err = capCuda(r);
        else {
          // Un solo guard RAII revierte TODO (funciones, entrada de g_modules y cuModuleUnload) si cualquier
          // paso posterior falla o lanza; solo cancelar() lo desactiva.
          modId = g_nextId++;
          auto rollback = hacerGuard([&]() { deshacerModuloLocked(modId, fnIds); });
          bool moduloRegistrado = false;
          try { g_modules[modId] = ModuleRec{devId, mod, env}; moduloRegistrado = true; } catch (...) { err = capNom(-3, "EXCEPCION_NATIVA", "sin memoria"); }
          if (!moduloRegistrado) { g_api.cuModuleUnload(mod); rollback.cancelar(); }
          else {
            bool todasPorDriver = g_api.cuFuncGetParamInfo != nullptr;
            for (auto& sp : specs) {
              CUfunction fn = nullptr; r = g_api.cuModuleGetFunction(&fn, mod, sp.nombre.c_str()); if (r != CUDA_SUCCESS) { err = capCuda(r); break; }
              if (g_api.cuFuncGetParamInfo != nullptr) {
                // Metadatos REALES del driver: cada parametro con el ancho declarado y ni uno mas.
                bool abiOk = true;
                for (size_t i = 0; i < sp.firma.size() && abiOk; i++) { size_t off = 0, sz = 0; CUresult pr = g_api.cuFuncGetParamInfo(fn, i, &off, &sz); if (pr != CUDA_SUCCESS || sz != anchoArg(sp.firma[i])) abiOk = false; }
                if (abiOk) { size_t off = 0, sz = 0; CUresult ex = g_api.cuFuncGetParamInfo(fn, sp.firma.size(), &off, &sz); if (ex != CUDA_ERROR_INVALID_VALUE) abiOk = false; }
                if (!abiOk) { err = capNom(-23, "ABI_KERNEL_INVALIDA", "el driver reporta parametros del kernel distintos de la firma declarada"); break; }
              }
              uint64_t fnId = g_nextId++; fnIds.push_back(fnId);
              try { g_funcs[fnId] = FuncRec{devId, modId, fn, sp.nombre, sp.firma, sp.tieneFirma, env}; } catch (...) { err = capNom(-3, "EXCEPCION_NATIVA", "sin memoria"); break; }
            }
            if (!err.presente) { fnsConfirmadas = fnIds; modConfirmado = modId; abiDriver = todasPorDriver && !specs.empty(); rollback.cancelar(); }
          }
        }
      } }
    }
    if (err.presente) return emitirError(env, err);
    // Respuesta fuera de g_mutex. Si algo falla o lanza aqui, el modulo se revierte por completo.
    napi_value resp = nullptr; bool respOk = false;
    try {
      napi_value fnArr = nullptr;
      if (napi_create_array_with_length(env, specs.size(), &fnArr) == napi_ok && fnArr != nullptr) {
        respOk = true;
        for (size_t i = 0; i < specs.size() && respOk; i++) { napi_value item = makeObj(env); if (item == nullptr) { respOk = false; break; } setStr(env, item, "nombre", specs[i].nombre); setNum(env, item, "fnId", static_cast<double>(fnIds[i])); if (napi_set_element(env, fnArr, static_cast<uint32_t>(i), item) != napi_ok) respOk = false; }
        if (respOk) { napi_value o = okObj(env); if (o == nullptr) respOk = false; else { setNum(env, o, "modId", static_cast<double>(modId)); setBool(env, o, "abiDriver", abiDriver); if (napi_set_named_property(env, o, "funciones", fnArr) != napi_ok) respOk = false; else resp = o; } }
      }
    } catch (...) { respOk = false; }
    { bool pend = false; napi_is_exception_pending(env, &pend); if (pend) { napi_value ex = nullptr; napi_get_and_clear_last_exception(env, &ex); respOk = false; } }
    if (!respOk || resp == nullptr) { { std::lock_guard<std::mutex> lock(g_mutex); deshacerModuloLocked(modConfirmado, fnsConfirmadas); } return errLit(env, -3, "EXCEPCION_NATIVA", "no se pudo construir la respuesta de cargarPtx; modulo revertido"); }
    return resp;
  } catch (...) {
    if (modConfirmado != 0) { try { std::lock_guard<std::mutex> lock(g_mutex); deshacerModuloLocked(modConfirmado, fnsConfirmadas); } catch (...) {} }
    return errLit(env, -3, "EXCEPCION_NATIVA", "excepcion en cargarPtx");
  }
}
napi_value fnDescargarModulo(napi_env env, napi_callback_info info) {
  try {
    size_t argc = 1; napi_value argv[1] = {nullptr}; napi_get_cb_info(env, info, &argc, argv, nullptr, nullptr);
    uint64_t id = 0; if (argc < 1 || !parseU64(env, argv[0], id)) return errLit(env, -1, "ARGUMENTO_INVALIDO", "modId requerido");
    ErrorCapturado err;
    { std::lock_guard<std::mutex> lock(g_mutex); auto it = g_modules.find(id); if (it == g_modules.end()) err = capNom(-18, "MODULO_NO_EXISTE", "modId desconocido"); else if (it->second.ownerEnv != env) err = capNom(-21, "HANDLE_AJENO", "modId pertenece a otro entorno"); else { CUresult cr = setCurrentLocked(it->second.devId); if (cr != CUDA_SUCCESS) err = capCuda(cr); else { CUresult r = g_api.cuModuleUnload(it->second.module); if (r != CUDA_SUCCESS) err = capCuda(r); else { for (auto f = g_funcs.begin(); f != g_funcs.end();) { if (f->second.modId == id) f = g_funcs.erase(f); else ++f; } g_modules.erase(it); } } } }
    if (err.presente) return emitirError(env, err); return okObj(env);
  } catch (...) { return errLit(env, -3, "EXCEPCION_NATIVA", "excepcion en descargarModulo"); }
}
// Resuelve stream bajo g_mutex: 0 = por defecto (nullptr, valido), otro debe existir, ser del env y del dev.
bool resolverStreamLocked(napi_env env, uint64_t devId, uint64_t streamId, CUstream& out, ErrorCapturado& err) {
  if (streamId == 0) { out = nullptr; return true; }
  auto it = g_streams.find(streamId); if (it == g_streams.end()) { err = capNom(-16, "STREAM_NO_EXISTE", "streamId desconocido"); return false; }
  if (it->second.ownerEnv != env || it->second.devId != devId) { err = capNom(-21, "HANDLE_AJENO", "streamId no pertenece a este devId/entorno"); return false; }
  out = it->second.stream; return true;
}
napi_value fnCopiarHtoD(napi_env env, napi_callback_info info) {
  try {
    size_t argc = 7; napi_value argv[7] = {}; napi_get_cb_info(env, info, &argc, argv, nullptr, nullptr);
    uint64_t devId = 0, vramId = 0, regId = 0, streamId = 0; size_t vOff = 0, hOff = 0, bytes = 0;
    if (argc < 7 || !parseU64(env, argv[0], devId) || !parseU64(env, argv[1], vramId) || !parseSize(env, argv[2], vOff) || !parseU64(env, argv[3], regId) || !parseSize(env, argv[4], hOff) || !parseSize(env, argv[5], bytes) || !parseU64(env, argv[6], streamId)) return errLit(env, -1, "ARGUMENTO_INVALIDO", "argumentos de copiarHtoDAsync invalidos");
    ErrorCapturado err;
    { std::lock_guard<std::mutex> lock(g_mutex);
      auto dit = g_devices.find(devId); if (dit == g_devices.end()) err = capNom(-11, "DISPOSITIVO_NO_ABIERTO", "devId desconocido");
      else if (dit->second.ownerEnv != env) err = capNom(-21, "HANDLE_AJENO", "devId pertenece a otro entorno");
      else { auto v = g_vram.find(vramId); auto h = g_hostRegs.find(regId);
        if (v == g_vram.end()) err = capNom(-15, "VRAM_NO_EXISTE", "vramId desconocido");
        else if (v->second.ownerEnv != env || v->second.devId != devId) err = capNom(-21, "HANDLE_AJENO", "vramId no pertenece a este devId/entorno");
        else if (h == g_hostRegs.end()) err = capNom(-13, "REGISTRO_NO_EXISTE", "regId desconocido");
        else if (h->second.ownerEnv != env || h->second.devId != devId) err = capNom(-21, "HANDLE_AJENO", "regId no pertenece a este devId/entorno");
        else if (!dentroDeRango(vOff, bytes, v->second.bytes) || !dentroDeRango(hOff, bytes, h->second.bytes)) err = capArg("copiarHtoDAsync fuera de rango");
        else { CUstream s = nullptr; if (resolverStreamLocked(env, devId, streamId, s, err)) { CUresult cr = setCurrentLocked(devId); if (cr != CUDA_SUCCESS) err = capCuda(cr); else { const char* src = static_cast<const char*>(h->second.ptr) + hOff; CUresult r = g_api.cuMemcpyHtoDAsync_v2(v->second.ptr + static_cast<CUdeviceptr>(vOff), src, bytes, s); if (r != CUDA_SUCCESS) err = capCuda(r); } } }
      }
    }
    if (err.presente) return emitirError(env, err); return okObj(env);
  } catch (...) { return errLit(env, -3, "EXCEPCION_NATIVA", "excepcion en copiarHtoDAsync"); }
}
napi_value fnCopiarDtoH(napi_env env, napi_callback_info info) {
  try {
    size_t argc = 7; napi_value argv[7] = {}; napi_get_cb_info(env, info, &argc, argv, nullptr, nullptr);
    uint64_t devId = 0, regId = 0, vramId = 0, streamId = 0; size_t hOff = 0, vOff = 0, bytes = 0;
    if (argc < 7 || !parseU64(env, argv[0], devId) || !parseU64(env, argv[1], regId) || !parseSize(env, argv[2], hOff) || !parseU64(env, argv[3], vramId) || !parseSize(env, argv[4], vOff) || !parseSize(env, argv[5], bytes) || !parseU64(env, argv[6], streamId)) return errLit(env, -1, "ARGUMENTO_INVALIDO", "argumentos de copiarDtoHAsync invalidos");
    ErrorCapturado err;
    { std::lock_guard<std::mutex> lock(g_mutex);
      auto dit = g_devices.find(devId); if (dit == g_devices.end()) err = capNom(-11, "DISPOSITIVO_NO_ABIERTO", "devId desconocido");
      else if (dit->second.ownerEnv != env) err = capNom(-21, "HANDLE_AJENO", "devId pertenece a otro entorno");
      else { auto h = g_hostRegs.find(regId); auto v = g_vram.find(vramId);
        if (h == g_hostRegs.end()) err = capNom(-13, "REGISTRO_NO_EXISTE", "regId desconocido");
        else if (h->second.ownerEnv != env || h->second.devId != devId) err = capNom(-21, "HANDLE_AJENO", "regId no pertenece a este devId/entorno");
        else if (v == g_vram.end()) err = capNom(-15, "VRAM_NO_EXISTE", "vramId desconocido");
        else if (v->second.ownerEnv != env || v->second.devId != devId) err = capNom(-21, "HANDLE_AJENO", "vramId no pertenece a este devId/entorno");
        else if (!dentroDeRango(hOff, bytes, h->second.bytes) || !dentroDeRango(vOff, bytes, v->second.bytes)) err = capArg("copiarDtoHAsync fuera de rango");
        else { CUstream s = nullptr; if (resolverStreamLocked(env, devId, streamId, s, err)) { CUresult cr = setCurrentLocked(devId); if (cr != CUDA_SUCCESS) err = capCuda(cr); else { char* dst = static_cast<char*>(h->second.ptr) + hOff; CUresult r = g_api.cuMemcpyDtoHAsync_v2(dst, v->second.ptr + static_cast<CUdeviceptr>(vOff), bytes, s); if (r != CUDA_SUCCESS) err = capCuda(r); } } }
      }
    }
    if (err.presente) return emitirError(env, err); return okObj(env);
  } catch (...) { return errLit(env, -3, "EXCEPCION_NATIVA", "excepcion en copiarDtoHAsync"); }
}
struct ArgCrudo { ArgTipo tipo; uint64_t vramId = 0; uint32_t u32 = 0; int32_t i32 = 0; float f32 = 0; double f64 = 0; int64_t i64 = 0; bool esVram = false; };
napi_value fnLanzarKernel(napi_env env, napi_callback_info info) {
  try {
    size_t argc = 6; napi_value argv[6] = {}; napi_get_cb_info(env, info, &argc, argv, nullptr, nullptr);
    uint64_t devId = 0, fnId = 0, streamId = 0; uint32_t gridX = 0, blockX = 0;
    if (argc < 6 || !parseU64(env, argv[0], devId) || !parseU64(env, argv[1], fnId) || !parseU32(env, argv[2], gridX) || !parseU32(env, argv[3], blockX) || !parseU64(env, argv[4], streamId)) return errLit(env, -1, "ARGUMENTO_INVALIDO", "argumentos de lanzarKernel1D invalidos");
    bool isArr = false; napi_is_array(env, argv[5], &isArr); if (!isArr) return errLit(env, -1, "ARGUMENTO_INVALIDO", "args debe ser un arreglo");
    uint32_t nArgs = 0; napi_get_array_length(env, argv[5], &nArgs);
    // TODA extraccion JS (getters/Proxies incluidos) ANTES de g_mutex.
    std::vector<ArgCrudo> crudos; crudos.reserve(nArgs);
    for (uint32_t i = 0; i < nArgs; i++) {
      napi_value el = nullptr; napi_get_element(env, argv[5], i, &el);
      bool hasVram = false; napi_has_named_property(env, el, "vramId", &hasVram);
      bool hasTipo = false; napi_has_named_property(env, el, "tipo", &hasTipo);
      std::string tipoStr; if (hasTipo) { napi_value tv = nullptr; napi_get_named_property(env, el, "tipo", &tv); getStr(env, tv, tipoStr); }
      ArgCrudo a;
      if (hasVram || tipoStr == "vram" || tipoStr == "ptr") {
        a.esVram = true; a.tipo = ArgTipo::Vram; napi_value idV = nullptr; napi_get_named_property(env, el, "vramId", &idV);
        if (!parseU64(env, idV, a.vramId)) return errLit(env, -1, "ARGUMENTO_INVALIDO", "arg vramId invalido");
      } else {
        ArgTipo at; if (!parseTipo(tipoStr, at)) return errLit(env, -1, "ARGUMENTO_INVALIDO", "tipo de argumento de kernel no soportado");
        a.tipo = at; napi_value vV = nullptr; napi_get_named_property(env, el, "valor", &vV);
        bool okv = false; switch (at) { case ArgTipo::U32: { uint32_t x; okv = parseU32(env, vV, x); a.u32 = x; break; } case ArgTipo::I32: { int32_t x; okv = parseI32(env, vV, x); a.i32 = x; break; } case ArgTipo::F32: { float x; okv = parseF32(env, vV, x); a.f32 = x; break; } case ArgTipo::F64: { double x; okv = parseF64(env, vV, x); a.f64 = x; break; } case ArgTipo::I64: { int64_t x; okv = parseI64(env, vV, x); a.i64 = x; break; } default: okv = false; }
        if (!okv) return errLit(env, -1, "ARGUMENTO_INVALIDO", "valor de argumento de kernel fuera de rango");
      }
      crudos.push_back(a);
    }
    ErrorCapturado err;
    {
      std::lock_guard<std::mutex> lock(g_mutex);
      auto dit = g_devices.find(devId);
      if (dit == g_devices.end()) err = capNom(-11, "DISPOSITIVO_NO_ABIERTO", "devId desconocido");
      else if (dit->second.ownerEnv != env) err = capNom(-21, "HANDLE_AJENO", "devId pertenece a otro entorno");
      else {
        auto fnIt = g_funcs.find(fnId);
        if (fnIt == g_funcs.end()) err = capNom(-19, "FUNCION_NO_EXISTE", "fnId desconocido");
        else if (fnIt->second.ownerEnv != env || fnIt->second.devId != devId) err = capNom(-21, "HANDLE_AJENO", "fnId no pertenece a este devId/entorno");
        else if (gridX < 1 || static_cast<int64_t>(gridX) > dit->second.maxGridX) err = capArg("gridX fuera de rango");
        else if (blockX < 1 || static_cast<int64_t>(blockX) > dit->second.maxThreadsPerBlock) err = capArg("blockX fuera de rango");
        else if (fnIt->second.tieneFirma && crudos.size() != fnIt->second.firma.size()) err = capArg("cantidad de argumentos no coincide con la firma");
        else {
          bool firmaOk = true;
          if (fnIt->second.tieneFirma) for (size_t i = 0; i < crudos.size(); i++) if (crudos[i].tipo != fnIt->second.firma[i]) { firmaOk = false; break; }
          if (!firmaOk) err = capArg("tipo de argumento no coincide con la firma");
          else {
            CUstream s = nullptr;
            if (resolverStreamLocked(env, devId, streamId, s, err)) {
              // Almacen estable para params.
              struct Alm { std::vector<CUdeviceptr> p; std::vector<uint32_t> u; std::vector<int32_t> i; std::vector<float> f; std::vector<double> d; std::vector<int64_t> l; } alm;
              alm.p.reserve(crudos.size()); alm.u.reserve(crudos.size()); alm.i.reserve(crudos.size()); alm.f.reserve(crudos.size()); alm.d.reserve(crudos.size()); alm.l.reserve(crudos.size());
              std::vector<void*> params; params.reserve(crudos.size()); bool vramOk = true;
              for (auto& a : crudos) {
                if (a.esVram || a.tipo == ArgTipo::Vram) { auto v = g_vram.find(a.vramId); if (v == g_vram.end()) { err = capNom(-15, "VRAM_NO_EXISTE", "vramId desconocido en args"); vramOk = false; break; } if (v->second.ownerEnv != env || v->second.devId != devId) { err = capNom(-21, "HANDLE_AJENO", "vramId de args no pertenece a este devId/entorno"); vramOk = false; break; } alm.p.push_back(v->second.ptr); params.push_back(&alm.p.back()); }
                else if (a.tipo == ArgTipo::U32) { alm.u.push_back(a.u32); params.push_back(&alm.u.back()); }
                else if (a.tipo == ArgTipo::I32) { alm.i.push_back(a.i32); params.push_back(&alm.i.back()); }
                else if (a.tipo == ArgTipo::F32) { alm.f.push_back(a.f32); params.push_back(&alm.f.back()); }
                else if (a.tipo == ArgTipo::F64) { alm.d.push_back(a.f64); params.push_back(&alm.d.back()); }
                else { alm.l.push_back(a.i64); params.push_back(&alm.l.back()); }
              }
              if (vramOk) { CUresult cr = setCurrentLocked(devId); if (cr != CUDA_SUCCESS) err = capCuda(cr); else { CUresult r = g_api.cuLaunchKernel(fnIt->second.fn, gridX, 1, 1, blockX, 1, 1, 0, s, params.empty() ? nullptr : params.data(), nullptr); if (r != CUDA_SUCCESS) err = capCuda(r); } }
            }
          }
        }
      }
    }
    if (err.presente) return emitirError(env, err); return okObj(env);
  } catch (...) { return errLit(env, -3, "EXCEPCION_NATIVA", "excepcion en lanzarKernel1D"); }
}
napi_value fnGrabarEvento(napi_env env, napi_callback_info info) {
  try {
    size_t argc = 3; napi_value argv[3] = {}; napi_get_cb_info(env, info, &argc, argv, nullptr, nullptr);
    uint64_t devId = 0, evId = 0, streamId = 0; if (argc < 3 || !parseU64(env, argv[0], devId) || !parseU64(env, argv[1], evId) || !parseU64(env, argv[2], streamId)) return errLit(env, -1, "ARGUMENTO_INVALIDO", "se requiere (devId, evId, streamId)");
    ErrorCapturado err;
    { std::lock_guard<std::mutex> lock(g_mutex); auto dit = g_devices.find(devId); if (dit == g_devices.end()) err = capNom(-11, "DISPOSITIVO_NO_ABIERTO", "devId desconocido"); else if (dit->second.ownerEnv != env) err = capNom(-21, "HANDLE_AJENO", "devId pertenece a otro entorno"); else { auto e = g_events.find(evId); if (e == g_events.end()) err = capNom(-17, "EVENTO_NO_EXISTE", "evId desconocido"); else if (e->second.ownerEnv != env || e->second.devId != devId) err = capNom(-21, "HANDLE_AJENO", "evId no pertenece a este devId/entorno"); else { CUstream s = nullptr; if (resolverStreamLocked(env, devId, streamId, s, err)) { CUresult cr = setCurrentLocked(devId); if (cr != CUDA_SUCCESS) err = capCuda(cr); else { CUresult r = g_api.cuEventRecord(e->second.event, s); if (r != CUDA_SUCCESS) err = capCuda(r); } } } } }
    if (err.presente) return emitirError(env, err); return okObj(env);
  } catch (...) { return errLit(env, -3, "EXCEPCION_NATIVA", "excepcion en grabarEvento"); }
}
napi_value fnEsperarEvento(napi_env env, napi_callback_info info) {
  try {
    size_t argc = 2; napi_value argv[2] = {}; napi_get_cb_info(env, info, &argc, argv, nullptr, nullptr);
    uint64_t devId = 0, evId = 0; if (argc < 2 || !parseU64(env, argv[0], devId) || !parseU64(env, argv[1], evId)) return errLit(env, -1, "ARGUMENTO_INVALIDO", "se requiere (devId, evId)");
    // Copiar handle bajo lock, sincronizar FUERA de g_mutex para no bloquear a otros Workers.
    ErrorCapturado err; CUevent ev = nullptr; bool tiene = false;
    { std::lock_guard<std::mutex> lock(g_mutex); auto dit = g_devices.find(devId); if (dit == g_devices.end()) err = capNom(-11, "DISPOSITIVO_NO_ABIERTO", "devId desconocido"); else if (dit->second.ownerEnv != env) err = capNom(-21, "HANDLE_AJENO", "devId pertenece a otro entorno"); else { auto e = g_events.find(evId); if (e == g_events.end()) err = capNom(-17, "EVENTO_NO_EXISTE", "evId desconocido"); else if (e->second.ownerEnv != env || e->second.devId != devId) err = capNom(-21, "HANDLE_AJENO", "evId no pertenece a este devId/entorno"); else { CUresult cr = setCurrentLocked(devId); if (cr != CUDA_SUCCESS) err = capCuda(cr); else { ev = e->second.event; tiene = true; } } } }
    if (!err.presente && tiene) {
      // El evento pertenece a este env, que no puede cerrarlo mientras ejecuta esta llamada.
      CUresult r = g_api.cuEventSynchronize(ev);
      if (r != CUDA_SUCCESS) { std::lock_guard<std::mutex> lock(g_mutex); err = capCuda(r); }
    }
    if (err.presente) return emitirError(env, err); return okObj(env);
  } catch (...) { return errLit(env, -3, "EXCEPCION_NATIVA", "excepcion en esperarEvento"); }
}
napi_value fnTiempoEventos(napi_env env, napi_callback_info info) {
  try {
    size_t argc = 3; napi_value argv[3] = {nullptr, nullptr, nullptr}; napi_get_cb_info(env, info, &argc, argv, nullptr, nullptr);
    uint64_t devId = 0, desde = 0, hasta = 0;
    if (argc != 3 || !parseU64(env, argv[0], devId) || !parseU64(env, argv[1], desde) || !parseU64(env, argv[2], hasta))
      return errLit(env, -1, "ARGUMENTO_INVALIDO", "se requiere (devId, eventoInicial, eventoFinal)");
    ErrorCapturado err;
    float ms = 0;
    {
      std::lock_guard<std::mutex> lock(g_mutex);
      auto a = g_events.find(desde), b = g_events.find(hasta);
      if (a == g_events.end() || b == g_events.end() || a->second.ownerEnv != env || b->second.ownerEnv != env ||
          a->second.devId != devId || b->second.devId != devId) err = capNom(-21, "HANDLE_AJENO", "eventos de tiempo ajenos");
      else if (!g_api.cuEventElapsedTime) err = capNom(-2, "CUDA_NO_DISPONIBLE", "cuEventElapsedTime ausente");
      else {
        CUresult r = setCurrentLocked(devId);
        if (r == CUDA_SUCCESS) r = g_api.cuEventElapsedTime(&ms, a->second.event, b->second.event);
        if (r != CUDA_SUCCESS) err = capCuda(r);
      }
    }
    if (err.presente) return emitirError(env, err);
    napi_value out = nullptr;
    if (napi_create_object(env, &out) != napi_ok)
      return errLit(env, -3, "EXCEPCION_NATIVA", "no se pudo devolver el tiempo de CUDA");
    setBool(env, out, "ok", true); setNum(env, out, "ms", ms);
    return out;
  } catch (...) { return errLit(env, -3, "EXCEPCION_NATIVA", "excepcion en tiempoEventos"); }
}

napi_value fnConsultarEvento(napi_env env, napi_callback_info info) {
  try {
    size_t argc = 2; napi_value argv[2] = {}; napi_get_cb_info(env, info, &argc, argv, nullptr, nullptr);
    uint64_t devId = 0, evId = 0; if (argc < 2 || !parseU64(env, argv[0], devId) || !parseU64(env, argv[1], evId)) return errLit(env, -1, "ARGUMENTO_INVALIDO", "se requiere (devId, evId)");
    ErrorCapturado err; CUresult qr = CUDA_SUCCESS; bool consultado = false;
    { std::lock_guard<std::mutex> lock(g_mutex); auto dit = g_devices.find(devId); if (dit == g_devices.end()) err = capNom(-11, "DISPOSITIVO_NO_ABIERTO", "devId desconocido"); else if (dit->second.ownerEnv != env) err = capNom(-21, "HANDLE_AJENO", "devId pertenece a otro entorno"); else { auto e = g_events.find(evId); if (e == g_events.end()) err = capNom(-17, "EVENTO_NO_EXISTE", "evId desconocido"); else if (e->second.ownerEnv != env || e->second.devId != devId) err = capNom(-21, "HANDLE_AJENO", "evId no pertenece a este devId/entorno"); else { CUresult cr = setCurrentLocked(devId); if (cr != CUDA_SUCCESS) err = capCuda(cr); else { qr = g_api.cuEventQuery(e->second.event); consultado = true; } } } }
    if (err.presente) return emitirError(env, err);
    if (consultado && qr != CUDA_SUCCESS && qr != CUDA_ERROR_NOT_READY) { ErrorCapturado e2; { std::lock_guard<std::mutex> lock(g_mutex); e2 = capCuda(qr); } return emitirError(env, e2); }
    napi_value o = okObj(env); setBool(env, o, "listo", qr == CUDA_SUCCESS); return o;
  } catch (...) { return errLit(env, -3, "EXCEPCION_NATIVA", "excepcion en consultarEvento"); }
}
napi_value fnEsperarEventoEnStream(napi_env env, napi_callback_info info) {
  try {
    size_t argc = 3; napi_value argv[3] = {}; napi_get_cb_info(env, info, &argc, argv, nullptr, nullptr);
    uint64_t devId = 0, streamId = 0, evId = 0; if (argc < 3 || !parseU64(env, argv[0], devId) || !parseU64(env, argv[1], streamId) || !parseU64(env, argv[2], evId)) return errLit(env, -1, "ARGUMENTO_INVALIDO", "se requiere (devId, streamId, evId)");
    ErrorCapturado err;
    { std::lock_guard<std::mutex> lock(g_mutex); auto dit = g_devices.find(devId); if (dit == g_devices.end()) err = capNom(-11, "DISPOSITIVO_NO_ABIERTO", "devId desconocido"); else if (dit->second.ownerEnv != env) err = capNom(-21, "HANDLE_AJENO", "devId pertenece a otro entorno"); else { auto e = g_events.find(evId); if (e == g_events.end()) err = capNom(-17, "EVENTO_NO_EXISTE", "evId desconocido"); else if (e->second.ownerEnv != env || e->second.devId != devId) err = capNom(-21, "HANDLE_AJENO", "evId no pertenece a este devId/entorno"); else { CUstream s = nullptr; if (resolverStreamLocked(env, devId, streamId, s, err)) { CUresult cr = setCurrentLocked(devId); if (cr != CUDA_SUCCESS) err = capCuda(cr); else { CUresult r = g_api.cuStreamWaitEvent(s, e->second.event, 0); if (r != CUDA_SUCCESS) err = capCuda(r); } } } } }
    if (err.presente) return emitirError(env, err); return okObj(env);
  } catch (...) { return errLit(env, -3, "EXCEPCION_NATIVA", "excepcion en esperarEventoEnStream"); }
}
napi_value fnSincronizarStream(napi_env env, napi_callback_info info) {
  try {
    size_t argc = 2; napi_value argv[2] = {}; napi_get_cb_info(env, info, &argc, argv, nullptr, nullptr);
    uint64_t devId = 0, streamId = 0; if (argc < 2 || !parseU64(env, argv[0], devId) || !parseU64(env, argv[1], streamId)) return errLit(env, -1, "ARGUMENTO_INVALIDO", "se requiere (devId, streamId)");
    ErrorCapturado err; CUstream s = nullptr; bool tieneStream = false; bool esDefault = (streamId == 0);
    { std::lock_guard<std::mutex> lock(g_mutex); auto dit = g_devices.find(devId); if (dit == g_devices.end()) err = capNom(-11, "DISPOSITIVO_NO_ABIERTO", "devId desconocido"); else if (dit->second.ownerEnv != env) err = capNom(-21, "HANDLE_AJENO", "devId pertenece a otro entorno"); else if (!esDefault) { if (resolverStreamLocked(env, devId, streamId, s, err)) tieneStream = true; } else tieneStream = true; if (!err.presente && tieneStream) { CUresult cr = setCurrentLocked(devId); if (cr != CUDA_SUCCESS) err = capCuda(cr); } }
    if (err.presente) return emitirError(env, err);
    if (tieneStream) { CUresult r = CUDA_SUCCESS; { std::lock_guard<std::mutex> lock(g_mutex); if (g_api.lib) r = g_api.cuStreamSynchronize(esDefault ? nullptr : s); if (r != CUDA_SUCCESS) err = capCuda(r); } if (err.presente) return emitirError(env, err); }
    return okObj(env);
  } catch (...) { return errLit(env, -3, "EXCEPCION_NATIVA", "excepcion en sincronizarStream"); }
}
}  // namespace
namespace {
using Clock = std::chrono::steady_clock;
double usEntre(Clock::time_point a, Clock::time_point b) { return std::chrono::duration<double, std::micro>(b - a).count(); }
napi_value fnAutoprueba(napi_env env, napi_callback_info info) {
  try {
    size_t argc = 2; napi_value argv[2] = {}; napi_get_cb_info(env, info, &argc, argv, nullptr, nullptr);
    uint64_t devId = 0; uint32_t nU = 16384;
    if (argc < 1 || !parseU64(env, argv[0], devId)) return errLit(env, -1, "ARGUMENTO_INVALIDO", "devId requerido");
    if (argc >= 2 && argv[1] != nullptr) { napi_valuetype t = napi_undefined; napi_typeof(env, argv[1], &t); if (t != napi_undefined && t != napi_null) { if (!parseU32(env, argv[1], nU)) return errLit(env, -1, "ARGUMENTO_INVALIDO", "elementos invalido"); } }
    if (nU < 1 || nU > 1048576) return errLit(env, -1, "ARGUMENTO_INVALIDO", "elementos fuera de rango (1..1048576)");
    uint32_t n = nU;
    ErrorCapturado err; uint32_t errores = 0; double h2dUs = 0, kernelUs = 0, dtohUs = 0, totalUs = 0; size_t bytesOut = 0;
    {
      std::lock_guard<std::mutex> lock(g_mutex);
      auto dit = g_devices.find(devId);
      if (dit == g_devices.end()) err = capNom(-11, "DISPOSITIVO_NO_ABIERTO", "devId desconocido");
      else if (dit->second.ownerEnv != env) err = capNom(-21, "HANDLE_AJENO", "devId pertenece a otro entorno");
      else { CUresult cr = setCurrentLocked(devId); if (cr != CUDA_SUCCESS) err = capCuda(cr); else {
        size_t bytes = static_cast<size_t>(n) * sizeof(float); bytesOut = bytes;
        size_t bytesPinned = (bytes + 4095) & ~static_cast<size_t>(4095);
        void* hostInRaw = std::aligned_alloc(4096, bytesPinned); void* hostOutRaw = std::aligned_alloc(4096, bytesPinned);
        if (hostInRaw == nullptr || hostOutRaw == nullptr) { std::free(hostInRaw); std::free(hostOutRaw); err = capNom(-20, "HOST_ALLOC", "aligned_alloc fallo en autoprueba"); }
        else {
          float* hostIn = static_cast<float*>(hostInRaw); float* hostOut = static_cast<float*>(hostOutRaw);
          for (uint32_t i = 0; i < n; i++) hostIn[i] = static_cast<float>(i % 1024) * 0.25f - 128.0f; std::memset(hostOut, 0, bytes);
          CUdeviceptr dIn = 0, dOut = 0; CUmodule mod = nullptr; CUfunction fn = nullptr; CUstream stream = nullptr;
          auto cleanup = [&]() { if (stream) g_api.cuStreamDestroy_v2(stream); if (mod) g_api.cuModuleUnload(mod); if (dIn) g_api.cuMemFree_v2(dIn); if (dOut) g_api.cuMemFree_v2(dOut); g_api.cuMemHostUnregister(hostInRaw); g_api.cuMemHostUnregister(hostOutRaw); std::free(hostInRaw); std::free(hostOutRaw); };
          CUresult r = g_api.cuMemHostRegister_v2(hostInRaw, bytesPinned, CU_MEMHOSTREGISTER_PORTABLE);
          if (r == CUDA_SUCCESS) r = g_api.cuMemHostRegister_v2(hostOutRaw, bytesPinned, CU_MEMHOSTREGISTER_PORTABLE);
          if (r == CUDA_SUCCESS) r = g_api.cuMemAlloc_v2(&dIn, bytes); if (r == CUDA_SUCCESS) r = g_api.cuMemAlloc_v2(&dOut, bytes);
          if (r == CUDA_SUCCESS) r = g_api.cuModuleLoadData(&mod, kAutopruebaPtx); if (r == CUDA_SUCCESS) r = g_api.cuModuleGetFunction(&fn, mod, "autoprueba");
          if (r == CUDA_SUCCESS) r = g_api.cuStreamCreate(&stream, 0);
          if (r != CUDA_SUCCESS) { cleanup(); err = capCuda(r); }
          else { auto t0 = Clock::now(); r = g_api.cuMemcpyHtoDAsync_v2(dIn, hostIn, bytes, stream); if (r == CUDA_SUCCESS) r = g_api.cuStreamSynchronize(stream); auto t1 = Clock::now();
            if (r != CUDA_SUCCESS) { cleanup(); err = capCuda(r); } else { unsigned int block = 256; unsigned int grid = (n + block - 1) / block; void* params[] = {&dIn, &dOut, &n}; r = g_api.cuLaunchKernel(fn, grid, 1, 1, block, 1, 1, 0, stream, params, nullptr); if (r == CUDA_SUCCESS) r = g_api.cuStreamSynchronize(stream); auto t2 = Clock::now();
              if (r != CUDA_SUCCESS) { cleanup(); err = capCuda(r); } else { r = g_api.cuMemcpyDtoHAsync_v2(hostOut, dOut, bytes, stream); if (r == CUDA_SUCCESS) r = g_api.cuStreamSynchronize(stream); auto t3 = Clock::now();
                if (r != CUDA_SUCCESS) { cleanup(); err = capCuda(r); } else { for (uint32_t i = 0; i < n; i++) { float esp = 2.0f * hostIn[i] + 1.0f; if (hostOut[i] != esp) errores++; } h2dUs = usEntre(t0, t1); kernelUs = usEntre(t1, t2); dtohUs = usEntre(t2, t3); totalUs = usEntre(t0, t3); cleanup(); } } } }
        }
      } }
    }
    if (err.presente) return emitirError(env, err);
    napi_value o = okObj(env); setNum(env, o, "elementos", n); setNum(env, o, "errores", errores); setNum(env, o, "bytes", static_cast<double>(bytesOut)); setNum(env, o, "h2dUs", h2dUs); setNum(env, o, "kernelUs", kernelUs); setNum(env, o, "dtohUs", dtohUs); setNum(env, o, "totalUs", totalUs); return o;
  } catch (...) { return errLit(env, -3, "EXCEPCION_NATIVA", "excepcion en autoprueba"); }
}
}  // namespace
// Estado interno para diagnostico y pruebas: nunca expone punteros.
napi_value fnDiagnostico(napi_env env, napi_callback_info) {
  try {
    uint64_t hostTot = 0, hostHuer = 0, modTot = 0, modPend = 0, modHuer = 0, devTot = 0, devHuer = 0, fallos = 0, reint = 0;
    {
      std::lock_guard<std::mutex> lock(g_mutex);
      for (auto& kv : g_hostRegs) { hostTot++; if (kv.second.ownerEnv == nullptr) hostHuer++; }
      for (auto& kv : g_modules) { modTot++; if (kv.second.pendiente) modPend++; if (kv.second.ownerEnv == nullptr) modHuer++; }
      for (auto& kv : g_devices) { devTot++; if (kv.second.ownerEnv == nullptr) devHuer++; }
      fallos = g_fallosCleanup; reint = g_reintentosHuerfanos;
    }
    napi_value o = okObj(env);
    setBool(env, o, "puenteV8Ok", !g_puenteV8Roto.load()); setNum(env, o, "accesosV8", static_cast<double>(g_accesosV8.load()));
    setBool(env, o, "bibliotecaFijada", g_bibliotecaFijada.load()); setNum(env, o, "fallosCleanup", static_cast<double>(fallos));
    setNum(env, o, "reintentosHuerfanos", static_cast<double>(reint));
    setNum(env, o, "registrosHost", static_cast<double>(hostTot)); setNum(env, o, "registrosHuerfanos", static_cast<double>(hostHuer));
    setNum(env, o, "modulos", static_cast<double>(modTot)); setNum(env, o, "modulosPendientes", static_cast<double>(modPend)); setNum(env, o, "modulosHuerfanos", static_cast<double>(modHuer));
    setNum(env, o, "dispositivos", static_cast<double>(devTot)); setNum(env, o, "dispositivosHuerfanos", static_cast<double>(devHuer));
    return o;
  } catch (...) { return errLit(env, -3, "EXCEPCION_NATIVA", "excepcion en diagnostico"); }
}
// Barrera de ABI de V8: se evalua en Init ANTES de cualquier acceso V8 (aV8 / memcpy de handles) y solo con
// N-API pura. El addon se compila contra los headers de UN node; si el proceso en ejecucion tiene otro ABI
// (NODE_MODULE_VERSION o version de V8 distintas) el puente V8 queda cerrado: ningun handle se reinterpreta jamas.
bool abiV8Coincide(napi_env env) {
  const napi_node_version* ver = nullptr;
  if (napi_get_node_version(env, &ver) != napi_ok || ver == nullptr) return false;
  const std::string nodeExacto = std::to_string(static_cast<unsigned>(ver->major)) + "." + std::to_string(static_cast<unsigned>(ver->minor)) + "." + std::to_string(static_cast<unsigned>(ver->patch));
  if (nodeExacto != ATLAS_NODE_VERSION) return false;
  napi_value global = nullptr, process = nullptr, versions = nullptr, modV = nullptr, v8V = nullptr, archV = nullptr, config = nullptr, vars = nullptr, ptrV = nullptr, sandV = nullptr;
  if (napi_get_global(env, &global) != napi_ok || global == nullptr) return false;
  if (napi_get_named_property(env, global, "process", &process) != napi_ok || process == nullptr) return false;
  if (napi_get_named_property(env, process, "versions", &versions) != napi_ok || versions == nullptr) return false;
  if (napi_get_named_property(env, versions, "modules", &modV) != napi_ok || napi_get_named_property(env, versions, "v8", &v8V) != napi_ok) return false;
  if (napi_get_named_property(env, process, "arch", &archV) != napi_ok) return false;
  if (napi_get_named_property(env, process, "config", &config) != napi_ok || config == nullptr) return false;
  if (napi_get_named_property(env, config, "variables", &vars) != napi_ok || vars == nullptr) return false;
  if (napi_get_named_property(env, vars, "v8_enable_pointer_compression", &ptrV) != napi_ok) return false;
  if (napi_get_named_property(env, vars, "v8_enable_sandbox", &sandV) != napi_ok) return false;
  std::string modulos, v8s, arch;
  if (!getStr(env, modV, modulos) || !getStr(env, v8V, v8s) || !getStr(env, archV, arch)) return false;
  if (modulos != std::to_string(static_cast<int>(NODE_MODULE_VERSION))) return false;
  if (v8s != ATLAS_V8_VERSION) return false;
  if (arch != ATLAS_NODE_ARCH) return false;
  auto flag = [&](napi_value v, bool& out) {
    napi_valuetype t = napi_undefined; if (napi_typeof(env, v, &t) != napi_ok) return false;
    if (t == napi_boolean) return napi_get_value_bool(env, v, &out) == napi_ok;
    if (t == napi_number) { double d = 0; if (napi_get_value_double(env, v, &d) != napi_ok) return false; out = d != 0; return true; }
    if (t == napi_undefined || t == napi_null) { out = false; return true; }
    return false;
  };
  bool ptr = false, sand = false;
  if (!flag(ptrV, ptr) || !flag(sandV, sand)) return false;
  if (ptr != (kEfectivoV8PtrComp != 0)) return false;
  if (sand != (kEfectivoV8Sandbox != 0)) return false;
  return true;
}
#define EXPORT_FN(name, fn) do { napi_value f = nullptr; napi_create_function(env, name, NAPI_AUTO_LENGTH, fn, nullptr, &f); napi_set_named_property(env, exports, name, f); } while (0)
napi_value initAddon(napi_env env, napi_value exports) {
  fijarBiblioteca();
  // 1.o la barrera de ABI (N-API pura); solo si pasa se toca por primera vez un handle V8.
  if (!abiV8Coincide(env)) g_puenteV8Roto.store(true);
  else if (!verificarPuenteV8(env)) g_puenteV8Roto.store(true);
  { bool pend = false; napi_is_exception_pending(env, &pend); if (pend) { napi_value ex = nullptr; napi_get_and_clear_last_exception(env, &ex); g_puenteV8Roto.store(true); } }
  // Hook de limpieza por N-API pura (no requiere Isolate de V8).
  napi_add_env_cleanup_hook(env, cleanupEnv, static_cast<void*>(env));
  EXPORT_FN("disponible", fnDisponible); EXPORT_FN("listarDispositivos", fnListar); EXPORT_FN("abrirDispositivo", fnAbrir); EXPORT_FN("cerrarDispositivo", fnCerrar);
  EXPORT_FN("alineacionSab", fnAlineacionSab); EXPORT_FN("registrarHost", fnRegistrarHost); EXPORT_FN("desregistrarHost", fnDesregistrarHost);
  EXPORT_FN("asignarVram", fnAsignarVram); EXPORT_FN("liberarVram", fnLiberarVram); EXPORT_FN("crearStream", fnCrearStream); EXPORT_FN("destruirStream", fnDestruirStream);
  EXPORT_FN("ptxPercepcion", fnPtxPercepcion); EXPORT_FN("crearEvento", fnCrearEvento); EXPORT_FN("destruirEvento", fnDestruirEvento); EXPORT_FN("cargarPtx", fnCargarPtx); EXPORT_FN("descargarModulo", fnDescargarModulo);
  EXPORT_FN("copiarHtoDAsync", fnCopiarHtoD); EXPORT_FN("copiarDtoHAsync", fnCopiarDtoH); EXPORT_FN("lanzarKernel1D", fnLanzarKernel);
  EXPORT_FN("tiempoEventos", fnTiempoEventos); EXPORT_FN("grabarEvento", fnGrabarEvento); EXPORT_FN("esperarEvento", fnEsperarEvento); EXPORT_FN("consultarEvento", fnConsultarEvento);
  EXPORT_FN("esperarEventoEnStream", fnEsperarEventoEnStream); EXPORT_FN("sincronizarStream", fnSincronizarStream); EXPORT_FN("autoprueba", fnAutoprueba); EXPORT_FN("diagnostico", fnDiagnostico);
  return exports;
}
NAPI_MODULE(NODE_GYP_MODULE_NAME, initAddon)
