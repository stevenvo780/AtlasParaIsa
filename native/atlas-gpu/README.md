# atlas-gpu

Addon N-API del cimiento GPU nativo. Carga la CUDA Driver API en caliente y lanza kernels de percepción cuyo PTX viaja embebido. El motor lo consume desde [`src/world/gpu-nativo/`](../../src/world/gpu-nativo/index.ts).

## Propósito y diseño del addon

[`addon.cc`](addon.cc) es el módulo N-API (`NAPI_VERSION` 9). [`cuda_api.h`](cuda_api.h) declara a mano la CUDA Driver API y la resuelve con `dlopen`/`dlsym` sobre `libcuda.so.1` (`RTLD_NOW | RTLD_LOCAL`). No enlaza `cudart` ni `nvrtc`. `CudaApi::load` exige los símbolos de dispositivo, contexto primario, memoria, módulos, lanzamiento, streams y eventos. `cuEventElapsedTime` y `cuFuncGetParamInfo` son opcionales: si faltan, la carga sigue. `cuInit(0)` corre una sola vez (`ensureInit`).

Ningún error de CUDA sale como excepción de N-API. Cada función devuelve `{ ok: true, ... }` o `{ ok: false, codigo, nombre, mensaje }`. Un `catch` nativo se traduce en `EXCEPCION_NATIVA` (`codigo` -3). Códigos propios del addon, entre otros: `ARGUMENTO_INVALIDO` (-1), `LIBCUDA_NO_DISPONIBLE` (-2), `VRAM_INSUFICIENTE` (-10), `DISPOSITIVO_NO_ABIERTO` (-11), `ALINEACION_HOST` (-12), `HANDLE_AJENO` (-21), `ABI_KERNEL_INVALIDA` (-23), `BIBLIOTECA_NO_FIJADA` (-24). Los códigos positivos son `CUresult` del driver, con nombre y texto de `cuGetErrorName` / `cuGetErrorString`.

Cada recurso (dispositivo, registro host, VRAM, stream, evento, módulo, función) guarda el `napi_env` que lo creó (`ownerEnv`). Un handle de otro entorno responde `HANDLE_AJENO`. `ownerEnv == nullptr` marca un recurso huérfano: el entorno murió sin poder liberarlo. Se conserva, con su `shared_ptr` de respaldo y su contexto, y se reintenta en el barrido de cierre y al abrir un dispositivo.

`g_mutex` cubre las tablas de handles y las llamadas al driver. Bajo ese candado no hay llamadas N-API: los argumentos se leen antes y el objeto de respuesta se arma después. `esperarEvento` copia el `CUevent` bajo el candado y llama a `cuEventSynchronize` fuera, para no bloquear a otros Workers. Al iniciar, `fijarBiblioteca` retiene el `.node` con `dlopen(..., RTLD_NODELETE)` para que un `dlclose` de Node no desmapee tablas que aún tienen memoria registrada en CUDA.

Antes de tocar un handle de V8, `abiV8Coincide` compara, solo con N-API, la versión exacta de Node, `NODE_MODULE_VERSION`, la versión de V8, la arquitectura y las banderas `v8_enable_pointer_compression` y `v8_enable_sandbox` con los macros `ATLAS_*` grabados al compilar. Si no coinciden, o si el puente `napi_value` → `v8::Local` no se verifica, `g_puenteV8Roto` cierra ese puente y `registrarHost` deja de aceptar búferes.

`initAddon` exporta: `disponible`, `listarDispositivos`, `abrirDispositivo`, `cerrarDispositivo`, `alineacionSab`, `registrarHost`, `desregistrarHost`, `asignarVram`, `liberarVram`, `crearStream`, `destruirStream`, `crearEvento`, `destruirEvento`, `ptxPercepcion`, `cargarPtx`, `descargarModulo`, `copiarHtoDAsync`, `copiarDtoHAsync`, `lanzarKernel1D`, `grabarEvento`, `esperarEvento`, `tiempoEventos`, `consultarEvento`, `esperarEventoEnStream`, `sincronizarStream`, `autoprueba`, `diagnostico`.

Los identificadores (`devId`, `regId`, `vramId`, `streamId`, `evId`, `modId`, `fnId`) son enteros desde 1, dentro del rango seguro de un `number` de JS. `streamId` 0 es el stream por defecto del contexto. `cargarPtx` exige firma explícita `{ nombre, args }`, contrasta un único `.entry` del PTX (tipos `vram`/`ptr`, `u32`, `i32`, `f32`, `f64`, `i64`) y, si el driver expone `cuFuncGetParamInfo`, comprueba el ancho de cada parámetro. `ptxPercepcion(k)` devuelve el texto PTX en crudo (`0` aplicar parches, `1` fauna, `2` personas), o un objeto de error si `k` no es 0, 1 o 2. [`addon.ts`](../../src/world/gpu-nativo/addon.ts) tipa esa superficie (`AddonCrudo`, `Resultado`, `ErrorGpu`) y carga el `.node` una sola vez, sin lanzar si falta.

## Staging y memoria pinned

`alineacionSab(buffer, alineacion)` devuelve el menor `offset` tal que `(dirección + offset)` es múltiplo de `alineacion`. La alineación tiene que ser potencia de dos y el offset tiene que caber en el búfer. El atajo de [`addon.ts`](../../src/world/gpu-nativo/addon.ts) usa 4096 y devuelve `-1` si no hay addon.

`registrarHost(buffer, offsetBytes, longitudBytes, devId)` solo acepta un `SharedArrayBuffer` nativo, o una vista sobre uno (`IsSharedArrayBuffer`, inmune a un `SharedArrayBuffer` falsificado). Guarda un `std::shared_ptr<v8::BackingStore>` para que el respaldo siga vivo en C++ aunque muera el Isolate del Worker. La dirección resultante tiene que ser múltiplo de 4096. El registro llama a `cuMemHostRegister` con `CU_MEMHOSTREGISTER_PORTABLE` y exige que la biblioteca ya esté fijada. `desregistrarHost` sincroniza el stream por defecto y los streams de ese dispositivo y entorno, llama a `cuMemHostUnregister` y solo entonces suelta el `shared_ptr`, fuera de `g_mutex`. Si el driver se niega, el registro queda huérfano y el barrido lo reintenta en tandas de 32 respaldos.

[`staging.ts`](../../src/world/gpu-nativo/staging.ts) arma el doble búfer. `StagingDoble` redondea `bytesPorBufer` a página (`PAGINA` = 4096), crea un `SharedArrayBuffer` de `2 * bytesPorBufer + HOLGURA_SAB` (8192 bytes de holgura, porque la base de V8 puede no caer en página) y pide a `alineacionSab` el offset real. El tick elige el slot con `tick & 1`. `registrar` fija una sola vez toda la zona alineada (`2 * bytesPorBufer`) en el `devId` del dispositivo. Las copias usan `offsetEnRegistro` como `hostOffset` relativo a esa zona. `desregistrar` solo olvida el `regId` cuando el addon responde `ok: true`.

`crearStream` abre un stream `CU_STREAM_NON_BLOCKING`. `crearEvento` abre un evento `CU_EVENT_BLOCKING_SYNC`. `copiarHtoDAsync` y `copiarDtoHAsync` comprueban dispositivo, entorno y rango, y encolan `cuMemcpyHtoDAsync` / `cuMemcpyDtoHAsync`. `grabarEvento`, `esperarEventoEnStream` (`cuStreamWaitEvent`), `consultarEvento` (`CUDA_ERROR_NOT_READY` significa «aún no») y `tiempoEventos` (`cuEventElapsedTime`, en milisegundos) cierran el protocolo. `asignarVram` redondea el tamaño al múltiplo de 256 superior y devuelve el `vramId`.

[`residencia.ts`](../../src/world/gpu-nativo/residencia.ts) guarda tablas en esa VRAM. `subirSiSucia` copia el slot de staging al dispositivo en un stream y graba el evento en ese mismo stream. `versionSubida` solo se publica cuando `consultarEvento` o `esperarEvento` confirman ese evento. Una copia parcial invalida la versión completa anterior hasta que otra subida completa quede confirmada.

Los parches incrementales los aplica [`aplicar_parches.cu`](kernels/aplicar_parches.cu): un bloque por rango sucio. El paquete trae, a partir de `descriptores`, cuaternas `destino`, `origen`, `ancho`, `paso`. Cada hilo copia el bit de `f64` (`unsigned long long`) de `paquete[origen + j]` a `tabla[destino + j * paso]` si el índice cabe en `capacidad`. Los rangos de un despacho no se solapan. Quien arma el paquete es [`percepcion.ts`](../../src/world/gpu-nativo/percepcion.ts) (`PaquetePercepcion`): anexa los valores, cierra los descriptores y valida en el host que cada destino caiga en la capacidad de su tabla antes de encolar el kernel.

## Kernels CUDA y PTX embebido

| Fuente | Kernel | Qué hace |
| --- | --- | --- |
| [`autoprueba.cu`](kernels/autoprueba.cu) | `autoprueba` | `y[i] = 2.0f * x[i] + 1.0f` para `i < n` |
| [`aplicar_parches.cu`](kernels/aplicar_parches.cu) | `aplicar_parches` | Copia rangos sucios, bit a bit, dentro de `capacidad` |
| [`percibir_fauna.cu`](kernels/percibir_fauna.cu) | `percibir_fauna` | Un hilo por animal: reposo, huida, beber, pastar, cazar o explorar |
| [`percibir_personas.cu`](kernels/percibir_personas.cu) | `percibir_personas` | Un hilo por persona: hasta 7 candidatas y una red 12-8-12 |

[`percepcion_abi.cuh`](kernels/percepcion_abi.cuh) fija la `Cabecera` (`tick`, `despacho`, `epoca`, `filas`, 32 bytes), el índice de hilo y el acceso a una celda: páginas de 16×16 en una vecindad 3×3, tablas SoA de 256 celdas por página. Fauna y personas leen el paquete con esa cabecera; el hilo 0 la copia a la salida.

[`philox.cuh`](kernels/philox.cuh) es un Philox 4×32 de 10 rondas. Cada bloque produce cuatro uniformes en `[0, 1)` (`uint32 * 2^-32`). `azar_actor(semilla, tick, uid)` parte `tick` y `uid` en mitades de 32 bits. Fauna lo usa para desempatar.

El addon no llama a `nvcc` en ejecución. Carga texto PTX con `cuModuleLoadData` y el driver hace el JIT.

- [`autoprueba_ptx.h`](kernels/autoprueba_ptx.h) es PTX escrito a mano (`.version 7.0`, `.target sm_75`, símbolo `kAutopruebaPtx`). Su comentario de cabecera dice que el driver lo JIT-compila a `sm_75` y a `sm_120`.
- [`aplicar_parches_ptx.h`](kernels/aplicar_parches_ptx.h), [`percibir_fauna_ptx.h`](kernels/percibir_fauna_ptx.h) y [`percibir_personas_ptx.h`](kernels/percibir_personas_ptx.h) los genera [`compilar-ptx.sh`](../../scripts/gpu/compilar-ptx.sh). Cada uno es `static constexpr char <kernel>_ptx[]` con `.target sm_75`. `ptxPercepcion` los devuelve en ese orden.

`lanzarKernel1D` lanza una grilla `(gridX, 1, 1)` y un bloque `(blockX, 1, 1)`, con `gridX` y `blockX` dentro de los máximos del dispositivo, y rechaza argumentos que no coincidan con la firma guardada al cargar el módulo.

## Compilación

[`compilar-addon.sh`](../../scripts/gpu/compilar-addon.sh) compila [`addon.cc`](addon.cc) con `g++ -shared -fPIC -O2 -std=c++17` y `-ldl`. No usa node-gyp, `cudart` ni `nvrtc`.

Los headers salen de `NODE_INCLUDE_DIR`, si está definido; si no, de `include/node` junto al `node` del `PATH`, y en último caso de `/usr/include/node`. El script compara `NODE_MODULE_VERSION` de esos headers con `process.versions.modules`. Si difieren, aborta. Graba en el binario la versión de Node, la de V8, la arquitectura y las banderas de pointer compression y de V8 sandbox (`ATLAS_NODE_VERSION`, `ATLAS_V8_VERSION`, `ATLAS_NODE_ARCH`, `ATLAS_V8_PTR_COMP`, `ATLAS_V8_SANDBOX`). `addon.cc` hace `static_assert` de que esos macros coinciden con `V8_COMPRESS_POINTERS` y `V8_ENABLE_SANDBOX` efectivos. Este `g++` directo no define esas macros de V8: si el Node objetivo trae pointer compression o sandbox distintos de 0, el script rechaza la compilación.

La salida por defecto es `` `native/atlas-gpu/build/atlas_gpu.node` ``. `CARTA_ADDON_OUT` la cambia. [`addon.ts`](../../src/world/gpu-nativo/addon.ts) busca esa ruta (y `CARTA_GPU_NATIVO_RUTA`) y, si no puede cargarla, deja el motor en CPU.

[`compilar-ptx.sh`](../../scripts/gpu/compilar-ptx.sh) corre, desde `native/atlas-gpu/kernels`,

```bash
nvcc -ptx -arch=compute_75 --fmad=false
```

sobre `aplicar_parches.cu`, `percibir_fauna.cu` y `percibir_personas.cu` (`NVCC` elige el binario). Quita el espacio final de cada línea de PTX y escribe el `*_ptx.h` correspondiente. No regenera `autoprueba_ptx.h`: ese PTX es la referencia embebida de [`autoprueba.cu`](kernels/autoprueba.cu).

## `autopruebaGpu`

En el addon, `autoprueba(devId, elementos)` ejecuta el kernel `y[i] = 2 * x[i] + 1` sobre `float`. `elementos` va de 1 a 1 048 576; el valor por defecto es 16 384. Reserva dos búferes de host alineados a 4096, los registra con `CU_MEMHOSTREGISTER_PORTABLE`, reserva la VRAM de entrada y de salida, carga `kAutopruebaPtx` y lanza el kernel con bloque de 256. La entrada es `(i % 1024) * 0.25f - 128`. Tras cada tramo (HtoD, kernel, DtoH) sincroniza el stream. Los tiempos `h2dUs`, `kernelUs`, `dtohUs` y `totalUs` salen de `std::chrono::steady_clock` en microsegundos, en el host. `errores` cuenta cuántos `y[i]` no son exactamente `2 * x[i] + 1` en `float`: no hay épsilon. La respuesta trae también `elementos` y `bytes`.

[`autoprueba.ts`](../../src/world/gpu-nativo/autoprueba.ts) envuelve esa llamada en `autopruebaGpu(indice?, elementos = 16384, opciones?)`:

1. Si `disponible()` es falso, devuelve `{ ok: false, error }` con `CUDA_NO_DISPONIBLE` (`codigo` -2) y no lanza.
2. Sin índice, usa `indiceGpuConfigurado()` ([`dispositivo.ts`](../../src/world/gpu-nativo/dispositivo.ts)): `CARTA_GPU_DISPOSITIVO`, o 0 si no está. Un valor que no es un entero de 0 a 63 es `DISPOSITIVO_INVALIDO`.
3. Abre el dispositivo (`vramMinLibreBytes` de las opciones, o 512 MiB por defecto), llama a `dispositivo.autoprueba(elementos)` y lo cierra en un `finally`.
4. Si el addon responde `ok: true`, el resultado es `{ ok: true, medicion }` con los mismos campos. Si responde `ok: false`, el resultado es `{ ok: false, error }` con ese `ErrorGpu`. El envoltorio no aplica otro umbral sobre `errores`: el conteo viaja dentro de `medicion`.

`PTX_AUTOPRUEBA`, en el mismo archivo, repite el PTX 7.0 / `sm_75` de [`autoprueba_ptx.h`](kernels/autoprueba_ptx.h). El camino de `autopruebaGpu` no lo carga: el addon usa el PTX embebido en el `.node`.
