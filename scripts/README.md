# Scripts

Catálogo de la raíz de `scripts/`, de [`lib/`](lib/), de [`analysis/`](analysis/), de [`gpu/`](gpu/) y de [`ops/`](ops/). `lab/`, `perf/`, `ws-wan/` y `systemd/` se documentan aparte; el laboratorio ya tiene [su guía](lab/README.md). El estado que está publicado (commit servido, mundo, cinta, respaldos y vuelta atrás) vive solo en [docs/ESTADO.md](../docs/ESTADO.md): no se copia aquí y no se deduce del HEAD de `main`.

Las reglas de trabajo están en [AGENTS.md](../AGENTS.md). La aceptación de un cambio, incluida la Puerta V30, está en [docs/VALIDACION.md](../docs/VALIDACION.md). La [constitución](../.specify/memory/constitution.md) manda sobre planes y tareas.

## Seguridad de producción

Estas reglas no admiten excepción. Varios scripts de esta carpeta leen o escriben un mundo si `CARTA_DATA_DIR` apunta ahí, o si queda en su valor por defecto.

- El laboratorio y cualquier humo usan un `CARTA_DATA_DIR` temporal, creado para esa corrida y borrado al terminar. No se reutiliza el directorio de un mundo que esté sirviendo.
- Quedan fuera de alcance `data/`, los mundos públicos de `AtlasParaIsa-anexo/mundos/` y `~/.local/bin/atlas-servidor*`. Un script que abre un `world.sqlite` lo hace sobre una copia o sobre un temporal, salvo una operación de respaldo que solo lee el original.
- `npm run build` y `npm run check` no se ejecutan en el árbol principal. `dist/` es local al worktree. El build de una candidata va en un worktree aislado; [deploy-check.sh](deploy-check.sh) lo hace en un worktree efímero bajo `/tmp`, fuera de los worktrees ya existentes.
- Antes de publicar, el respaldo del mundo público se lanza con `systemctl --user start atlas-respaldo-publico.service`. Se conservan el release y el mundo anteriores, y la vuelta atrás documentada en [docs/ESTADO.md](../docs/ESTADO.md).
- La carta (S e I, recuerdos) solo la cambia Steven. Estos scripts no la editan.
- `access.ts`, `storage.ts` y `respaldo.sh` usan `CARTA_DATA_DIR` y, si falta, `data`. Hay que exportar un directorio temporal o una copia antes de invocarlos.

La Puerta V30 exige tres subpuertas con umbrales fijados de antemano y resultado en cumple, falla o desconocido. De este catálogo salen la visual, [ops/puerta-visual-v30.mts](ops/puerta-visual-v30.mts), y la auditoría de mundo maduro, [ops/resumen-mundo-maduro.mts](ops/resumen-mundo-maduro.mts). El detalle de umbrales está en [docs/VALIDACION.md](../docs/VALIDACION.md).

Los atajos de [package.json](../package.json) que apuntan aquí son `access`, `backup`, `restore`, `recover:previous`, `respaldo`, `preview:local`, `test:smoke`, `test:soak` y `banco:red`. El resto se invoca con `npx tsx`, `node --import tsx`, `python3` o `bash`, como indica cada ficha. Las rutas de salida citadas en prosa (`artifacts/…`) no son enlaces: esa carpeta no está versionada.

## Raíz

### [access.ts](access.ts)

Credencial privada del mundo. `init` pide una contraseña (variable `CARTA_PASSWORD`, stdin si no hay TTY, o el teclado sin eco) y escribe `access.scrypt` con scrypt, modo `0600`. `revoke` abre `world.sqlite` y anula las sesiones. No compila.

```sh
npm run access -- init
npm run access -- revoke
```

Directorio: `CARTA_DATA_DIR` o, en su defecto, `data`. `init` se niega a pisar una credencial existente (`flag: 'wx'`). `revoke` exige que el mundo ya exista. La contraseña no se imprime.

### [banco-escala-extrema-gpu.mts](banco-escala-extrema-gpu.mts)

Banco T122 del tick ecológico íntegro (pasada 1 `ecologia` y pasada 2 `kernel`) sobre buffers SoA fabricados, sin millones de objetos `Tile`. Mide el despacho `TileStore` / `ResidentGpuBridge` / `StaticWorkerPool` por páginas de 256 celdas. Tras la sincronización inicial, cada tick marca 3 páginas sucias (57 600 B). Comprueba paridad `Object.is` bit a bit entre CPU de 1 hilo y GPU en los 13 campos.

```sh
COMPUTE_NVRTC=/opt/cuda/lib64/libnvrtc.so npx tsx scripts/banco-escala-extrema-gpu.mts [--sizes=65536,1048576] [--reps=N]
```

No abre el mundo público ni `CARTA_DATA_DIR`. Exige la biblioteca NVRTC indicada por `COMPUTE_NVRTC`.

### [banco-mundo-material.mts](banco-mundo-material.mts)

Banco del paso material (carril W1c): huella de los arreglos, perfil por fases, velocidad con hilos, error de cadencia, proyección y perfil del mundo vivo. La sombra material sigue el tiempo de laboratorio (luz media de la ventana y lluvia por bloques de 600 ticks). Sin subcomando imprime la cabecera y sale con código 2.

```sh
npx tsx scripts/banco-mundo-material.mts huella    --pasos 600 [--lado 64] [--cada 10] [--semilla 1] [--gpu 0,1] --salida f
npx tsx scripts/banco-mundo-material.mts comparar  a b [--estadistica]
npx tsx scripts/banco-mundo-material.mts vivo      [--hasta intentos] [--semilla 7] [--dias 1] [--gpu cpu|0|1|0,1|todos] [--cada N] [--salida f]
npx tsx scripts/banco-mundo-material.mts fases     [--pasos 60] [--lado 64] [--cada 10]
npx tsx scripts/banco-mundo-material.mts velocidad [--hilos 1,8] [--pasos 50] [--lado 64] [--cada 10] [--reparto modulo|coste]
npx tsx scripts/banco-mundo-material.mts cadencia  --k 1,10,60,120 [--dias 1,5] [--lado 32] [--semilla 1] [--mapa 1] [--grupo vida|cinetica|intercambio] --salida dir
npx tsx scripts/banco-mundo-material.mts errores   dir [--ref f]
npx tsx scripts/banco-mundo-material.mts arder     [--k 1,10,60,120]
```

`vivo` usa el mismo mundo y las mismas comprobaciones que [lab/encender.mts](lab/encender.mts), y añade el resumen del paso material. `cadencia` exige `--salida`. `errores` tabula el error frente a K = 1, o frente a `--ref`. `arder` imprime una tabla de un lote de fuego de 120 ticks. No usa `CARTA_DATA_DIR`. Con `--gpu` distinto de `cpu` dispara el camino GPU de materia; el mundo medido es el de la corrida, no el público.

### [banco-red.mts](banco-red.mts)

Banco T138 de red a escala, con desglose obligatorio por campo. Levanta `createApp` más HTTP/WebSocket en un puerto efímero, inyecta N habitantes sintéticos válidos fuera de `stepWorld` y conecta hasta 12 clientes con viewports distintos. Cada paso es un ciclo de difusión: el cliente manda `{type:'viewport'}` y el servidor responde con un `state` proyectado. No avanza la simulación.

```sh
npm run banco:red -- [--clientes 12] [--escalas 40,1000,10000] [--pasos 5] [--salida banco-red.json]
```

El mundo vive en un `CARTA_DATA_DIR` temporal que se borra al salir. Sin `--salida` el resumen va a stdout. Con `--salida` escribe el JSON completo en esa ruta (el ejemplo de la cabecera es `banco-red.json` en el directorio de trabajo) y no toca el mundo público.

### [benchmark-simulation.ts](benchmark-simulation.ts)

Comparación sintética de CPU y de almacenamiento inline (códecs y clones), con semilla 51926 y poblaciones de 16 y 32. Codificación, decodificación, transacción SQLite y simulación se cronometran aparte. Las aserciones de fidelidad quedan fuera de la ventana medida. No abre una base privada, ni HTTP, ni navegador, ni workers, ni GPU, y no mide `Store.save` ni el transporte paginado.

```sh
npx tsx scripts/benchmark-simulation.ts
CPU_BENCH_STEPS=24 npx tsx scripts/benchmark-simulation.ts
```

`CPU_BENCH_STEPS` es un entero de 24 a 60 (por defecto 24). Los SQLite de la medición son temporales y se borran. El informe queda en `artifacts/cpu-v3-comparison.json`.

### [benchmark-store.ts](benchmark-store.ts)

Perfil de `Store.save` y `stepWorld` sobre una copia de un SQLite. La copia se hace con `VACUUM INTO` desde una conexión de solo lectura, que se niega a sobrescribir un destino existente. Los modos ejecutan las leyes vigentes y solo apagan la optimización nombrada.

```sh
npx tsx scripts/benchmark-store.ts FUENTE.sqlite DIR [baseline|statements|memo|current] [rondas]
```

El modo por defecto es `current` y las rondas, 12 (entero ≥ 1). Escribe `profile.json` dentro de `DIR`, junto a `DIR/world.sqlite`. No usa `CARTA_DATA_DIR` ni compila. `FUENTE.sqlite` debe ser una copia: el script no escribe en ella, pero tampoco debe ser el fichero que tiene abierto el servidor público.

### [benchmark-ws-deflate.ts](benchmark-ws-deflate.ts)

Banco T136 de `perMessageDeflate`. Doce clientes WebSocket autenticados, viewport 40×28, 1000 pasos manuales (`app.stepOnce()`, difusión cada 5 ticks). Corre las dos configuraciones (deflate apagado y encendido) en el mismo proceso, contra dos `createApp`, sin editar código entre corridas. El mundo es el de `createWorld(51926)`, sin población inyectada. Mide bytes TCP por cliente, CPU de usuario y de sistema del proceso (incluye el threadpool de zlib) y la duración de `stepOnce` vista desde fuera.

```sh
npx tsx scripts/benchmark-ws-deflate.ts
```

Cada instancia usa un SQLite en un directorio temporal que se retira al salir. No hay bandera de salida: el informe va a stdout. El reloj es el de la máquina, válido para comparar las dos configuraciones en la misma corrida.

### [check-links.ts](check-links.ts)

Busca enlaces relativos rotos en los Markdown versionados. Un destino cuenta si `git ls-files` lo tiene, no si existe solo en disco. Ignora enlaces externos, anclas y bloques de código. Sale con 1 si hay rotos fuera de la lista blanca.

```sh
npx tsx scripts/check-links.ts
```

La lista blanca histórica está en el propio fichero (`LISTA_BLANCA`) y hoy solo cubre prefijos `artifacts/` dentro de `docs/EVIDENCIA.md`. No escribe ficheros. Conviene correrlo al publicar y antes de fusionar documentación. La evidencia vigente va a `docs/evidencia-AAAA-MM-DD/`; lo que solo existe en local se cita como texto, sin enlace.

### [compute-ecology-benchmark.mjs](compute-ecology-benchmark.mjs)

Mide solo la ecología (`EcosystemKernel` y el puerto SoA), nunca `Store` ni datos vivos. Valida el contrato del kernel vivo antes de cronometrar. Compara referencia Node, trabajadores CPU (4 y 8) y, si se pasa `--nvrtc`, GPU en los dispositivos `0`, `1` y `0,1` mediante [compute-ecology-clients.mjs](compute-ecology-clients.mjs).

```sh
node --import tsx scripts/compute-ecology-benchmark.mjs --output DIRECTORIO_NUEVO [--nvrtc /opt/cuda/lib64/libnvrtc.so] [--sizes 256,1024,4096,65536,262144,1000000,4000000] [--repetitions 8]
```

`--output` es obligatorio y el directorio no debe existir (`mkdir` sin `recursive`, modo `0700`). Tamaños enteros entre 1 y 4 000 000; repeticiones enteras de 3 a 20 (por defecto 8). Escribe `result.json` (modo `0600`) dentro de ese directorio y un resumen JSON en stdout. Sin `--nvrtc` omite la GPU y lo deja asentado en el informe. Precisión Float64 con NVRTC `--fmad=false`.

### [compute-ecology-clients.mjs](compute-ecology-clients.mjs)

Clientes del banco de ecología. No tiene CLI. [compute-ecology-benchmark.mjs](compute-ecology-benchmark.mjs) importa `CPUWorkers` y `GPUWorker`.

`CPUWorkers.create(n, neighbors, count)` reparte el paso entre workers de [compute-ecology-worker.mjs](compute-ecology-worker.mjs) sobre `SharedArrayBuffer`. `GPUWorker.create(devices, nvrtc)` lanza `python3` sobre [compute-ecology-gpu.py](compute-ecology-gpu.py) con `--devices` y `--nvrtc`, y habla por stdin/stdout con marcos binarios (longitud LE de 4 bytes, cabecera JSON, cuerpo). Plazo de 60 s por intercambio; al cerrar señala el proceso que él mismo creó.

### [compute-ecology-core.mjs](compute-ecology-core.mjs)

Puerto aislado del kernel ecológico, cotejado contra el kernel vivo. La aplicación no lo importa. Lo usan el banco, los clientes y el worker.

Exporta `ECOLOGY_CONTRACT`, `ECOLOGY_KERNEL_SPEC`, `FIELDS`, `MAX_CELLS` (4 000 000), `validateKernelSpecification`, `validateLiveKernel`, `topology`, `pack`, `unpack`, `stepArrays`, `localEcologyArrays`, `stepEcologyArrays`, `compare` y el ruido de cuenca. Float64, cadencia `tick % 10 === 0`, FMA desactivado en el contrato del banco. No lee ni escribe mundo.

### [compute-ecology-gpu-resident.py](compute-ecology-gpu-resident.py)

Trabajador GPU persistente del mundo real (T122). Lo arranca el worker de [src/world/gpu/puente.ts](../src/world/gpu/puente.ts) con `python3`, no está pensado como banco suelto. Mantiene los buffers en VRAM entre pasos. Node sube topología y frente completos, un `delta` incremental o solo páginas sucias; Python lanza `ecology_pass1` / `ecology_pass2` (y la variante estacional) y baja las páginas de cada dispositivo. Stdio binario, FP64. `MAX_CELLS` es el tope anti-corrupción (134 217 728).

```sh
python3 scripts/compute-ecology-gpu-resident.py --devices 0,1 --nvrtc /opt/cuda/lib64/libnvrtc.so
```

`--devices` y `--nvrtc` son obligatorios. Compila en el proceso [compute-ecology-resident.cu](compute-ecology-resident.cu) más la ecología estacional embebida, con NVRTC `--std=c++11` y la arquitectura del dispositivo. El driver es `libcuda.so.1`. No abre SQLite. `COMPUTE_NVRTC` lo resuelve el puente TypeScript (o `/opt/cuda/lib64/libnvrtc.so` si el fichero existe).

### [compute-ecology-gpu.py](compute-ecology-gpu.py)

Trabajador del banco de ecología, no el del mundo residente. Stdio binario, dos GPU como máximo, estados viejos completos duplicados y particiones disjuntas de salida. Solo usa el driver NVIDIA, la NVRTC que se le pasa y numpy. Lo engendra [compute-ecology-clients.mjs](compute-ecology-clients.mjs).

```sh
python3 scripts/compute-ecology-gpu.py --nvrtc /opt/cuda/lib64/libnvrtc.so [--devices 0|1|0,1] [--compile-only compute_120|compute_75] [--test-fmad false|true]
```

`--devices` por defecto es `0`. `--compile-only` imprime JSON (opciones, cuentas `fma.rn.f64`, entradas) y termina. `--test-fmad` por defecto es `false`: el banco compila [compute-ecology.cu](compute-ecology.cu) con `--fmad=false`. No toca disco de mundo.

### [compute-ecology-resident.cu](compute-ecology-resident.cu)

Kernels residentes sobre el layout por páginas de `TileStore` (T122). No se invoca: lo lee y lo compila [compute-ecology-gpu-resident.py](compute-ecology-gpu-resident.py) con NVRTC `--std=c++11`. FP64. Desde V23 el mundo GPU no se rejuega en CPU, y esa compilación no pasa `--fmad=false`.

Índice de celda: `slot * 256 + ((ly << 4) | lx)`. Campos en el orden del comentario de cabecera (humedad, vegetación, comida, madera, crecimiento, fertilidad, cultivo, tráfico, agua potable, terreno, bioma, rasgo, vida). Punteros sueltos para dejar el ABI del lanzamiento explícito.

### [compute-ecology-worker.mjs](compute-ecology-worker.mjs)

Hilo de `worker_threads` del banco CPU. No tiene CLI. Escucha `parentPort`: `initialize` recibe los buffers compartidos y `step` llama a `stepArrays` de [compute-ecology-core.mjs](compute-ecology-core.mjs) sobre `[begin, end)`. Responde `{computeMs}` o `{error}`. Lo crea `CPUWorkers`.

### [compute-ecology.cu](compute-ecology.cu)

Puerto CUDA solo de medición (`local_ecology` y `ecology`). No se invoca solo: [compute-ecology-gpu.py](compute-ecology-gpu.py) lo compila con `--fmad=false` y sin fast math. La pasada local termina antes de que la ecología lea el estado intermedio, en el mismo stream. Tope de celdas del banco: 4 000 000. No forma parte del tick residente.

### [compute-policy-gpu.py](compute-policy-gpu.py)

Trabajador persistente de la política en FP64. Lo arranca [src/world/gpu/politica-gpu.ts](../src/world/gpu/politica-gpu.ts). Cada hilo CUDA evalúa una red 12/8/12; no hay reducciones entre actores. Reutiliza contextos, módulos y hilos. Stdio en marcos (longitud LE de 4 bytes, cabecera JSON y cuerpo). Comandos: `evaluate` (legado), `sync_weights` y `evaluate_resident`. NVRTC `--fmad=false` y redondeo explícito.

```sh
python3 scripts/compute-policy-gpu.py --nvrtc RUTA_LIBNVRTC --devices 0,1 [--shm RUTA]
```

`--nvrtc` y `--devices` son obligatorios. Con `--shm`, los cuerpos residentes viajan por el fichero compartido que escribe Node (el de política lo crea en `/dev/shm` y lo desvincula al arrancar). El resultado no depende del reparto: un hilo es un actor. No abre el mundo.

### [deploy-check.sh](deploy-check.sh)

Build y humo de un commit, fuera de los worktrees existentes. Copia `node_modules` del repositorio del propio script; no instala dependencias, no publica y no toca servicios.

```sh
bash scripts/deploy-check.sh <SHA-o-ref> [directorio-informe-nuevo]
```

El padre del informe explícito tiene que existir; el directorio del informe tiene que ser nuevo. Sin segundo argumento usa `mktemp`. `DEPLOY_CHECK_TIMEOUT_SECONDS` (1..3600, por defecto 600) limita cada puerta. `DEPLOY_CHECK_TMPDIR` es un padre ya creado bajo `/tmp`. Ahí crea un worktree `--detach`, ejecuta `npm run build` y `npm run test:smoke` con `env -i`, `CARTA_DATA_DIR` apuntando al temporal del sandbox, y retira el worktree al acabar. Escribe `report.json` (modo `0600`) más `build.log` y `smoke.log`. El código de salida es el de la puerta que falló. Este es el build permitido: nunca en el árbol principal ni dentro de un worktree ya abierto.

### [evolution.ts](evolution.ts)

Corrida observacional de genética y tecnología, sin gestos, padres, comida, reemplazos ni diseños de investigación. Semillas por defecto `51926,20260905`. Guarda SQLite temporal cada 120 ticks, muestrea cada 1200, reinicia a mitad y deja un respaldo final. No mide el commit por tick del servidor a 10 Hz.

```sh
npx tsx scripts/evolution.ts [--days 15..25] [--seeds 51926,20260905] [--output RUTA.json]
```

También valen `EVOLUTION_DAYS`, `EVOLUTION_SEEDS` y `EVOLUTION_OUTPUT`. Días enteros de 15 a 25. De 1 a 32 semillas `uint32` distintas. La salida por defecto es `artifacts/evolution-v5.json`. No usa `CARTA_DATA_DIR` ni compila. `--help` imprime el uso y no corre.

### [lab-materia.mts](lab-materia.mts)

Laboratorio de materia y química V23, en proceso y sin mundo público. Recorre la tabla de cordura (agua, fuego, pirólisis, cocción, cal, hierro, retorno de N y P), reacciones de control, matices de refirma, el invariante I4, el banco de `productos()` (puerta p99 < 50 ms) y la caja cerrada de 40 recambios. Con `--cajas` corre la batería paramétrica en procesos hijos.

```sh
npx tsx scripts/lab-materia.mts [--json] [--solo-banco] [--sin-caja]
npx tsx scripts/lab-materia.mts --cajas[=<regex>] [--paralelo N] [--salida fichero.json]
```

Sin `--salida` el informe va a stdout. No usa `CARTA_DATA_DIR` ni GPU. `--solo-banco` deja el resto de la cordura; `--sin-caja` omite la caja cerrada.

### [preview.ts](preview.ts)

Revisión local HTTPS del binario ya compilado en el worktree (`dist/server/server/main.js` y `dist/client/index.html`). Mundo en `~/.local/state/atlas-para-isa-preview/world`, pasado como `CARTA_DATA_DIR` a la sesión tmux. TLS autofirmado (certificado de 30 días para una IPv4 privada) y `socat` de `3443` hacia `127.0.0.1:3123`.

```sh
npm run preview:local -- start
npm run preview:local -- stop
npm run preview:local -- status
```

`start` es el comando por defecto. Exige `CARTA_PREVIEW_IP` o detecta una IPv4 privada no interna (`10.`, `127.`, `192.168.`, `172.16–31.`). Sesiones tmux: `carta-isa-world` y `carta-isa-https`. La contraseña queda en `~/.local/state/atlas-para-isa-preview/password` (modo `0600`) y no se imprime. `stop` manda Ctrl-C y conserva el mundo de revisión. No apunta a `data/` ni al mundo público. El build previo tiene que haberse hecho en un worktree, no en el árbol principal.

### [respaldo-cinta.sh](respaldo-cinta.sh)

Copia consistente de una cinta CNT. Lee el índice con `node:sqlite` en solo lectura (`backup()`), comprueba `quick_check` y claves foráneas, y publica un directorio nuevo más el enlace `ultimo`. Enlaza segmentos ya respaldados con la misma firma; el segmento abierto se trunca a los bytes que confirma el catálogo. `umask 077` y `flock` en el destino.

```sh
bash scripts/respaldo-cinta.sh [origen] [destino]
bash scripts/respaldo-cinta.sh --verificar <cinta-fuera-de-servicio>
```

Origen: argumento, `CARTA_CINTA_ORIGEN` o `CARTA_CINTA_DIR`. Destino: argumento o `CARTA_CINTA_RESPALDO`. Origen y destino tienen que ser directorios separados, sin anidarse. Imprime la ruta de la copia nueva. `--verificar` exige exactamente un argumento y delega en `node --import tsx scripts/perf/cinta-verificar.mts --verificar`. No borra la cinta de origen. La cinta de producción solo se respalda con el origen y el destino que fija el servicio documentado en [docs/ESTADO.md](../docs/ESTADO.md).

### [respaldo.sh](respaldo.sh)

Respaldo horario del mundo. Copia en modo `backup` (por defecto: instantánea WAL de lectura y páginas secuenciales) o `vacuum` (`VACUUM INTO`). Abre la base con `sqlite3 -readonly`. Verifica con `PRAGMA quick_check` antes de comprimir; si falla, descarta la copia y sale en error. `SQLITE_TMPDIR` queda en el temporal de la ejecución, dentro de `DEST`, nunca en `/tmp` del sistema.

```sh
npm run respaldo
```

Variables: `DB` (por defecto `${CARTA_DATA_DIR:-data}/world.sqlite`), `DEST` (por defecto `$HOME/.local/state/atlas-para-isa/backups`), `RETENCION` (1..1000000, por defecto 48), `RESPALDO_TIMEOUT_SEGUNDOS` (1..86400, por defecto 900), `RESPALDO_METODO` (`backup` o `vacuum`). Publica con `ln` sin sobrescribir. La retención borra solo ficheros `world-*.sqlite.gz` sobrantes dentro de `DEST`, uno a uno. Si `DB` no se redefine, lee `data/world.sqlite`: para un ensayo hay que apuntar `DB` o `CARTA_DATA_DIR` a una copia.

### [smoke.ts](smoke.ts)

Humo del binario compilado. Exige `dist/server/server/main.js` en el directorio de trabajo. Crea un `CARTA_DATA_DIR` temporal, corre [access.ts](access.ts) `init` con contraseña aleatoria, arranca el servidor en `127.0.0.1` y un puerto libre, y comprueba login, avance autónomo, gesto durable tras `SIGKILL`, reintento idempotente, sesión persistida, `revoke` y salida ordenada.

```sh
npm run test:smoke
```

No toca `data/` de producción. El informe queda en `artifacts/smoke.json`. [deploy-check.sh](deploy-check.sh) lo vuelve a correr dentro de su worktree efímero, con el entorno limpio.

### [soak.ts](soak.ts)

Soak acelerado: un paso y un commit SQLite por tick, semilla 51926, sin HTTP. Días enteros de 3 a 60.

```sh
npm run test:soak
SOAK_DAYS=5 npm run test:soak
npx tsx scripts/soak.ts [ruta-de-salida.json]
```

`SOAK_DAYS` por defecto es 5. El mundo es un temporal de `mkdtemp` que se borra al salir; no consulta `CARTA_DATA_DIR` y no compila. Escribe el JSON en el argumento o, si falta, en `artifacts/soak.json`. No representa el ritmo de 10 Hz del servidor público.

### [storage.ts](storage.ts)

Copia, restauración y recuperación del punto anterior de un `world.sqlite`. No compila. `umask 077`.

```sh
npm run backup -- RUTA.sqlite
npm run restore -- RUTA.sqlite
npm run recover:previous -- DIRECTORIO_NUEVO [--slot 1|2]
```

Equivalente directo: `npx tsx scripts/storage.ts backup|restore|previous …`. Directorio vivo: `CARTA_DATA_DIR` o, en su defecto, `data`.

- `backup` lee `world.sqlite` en solo lectura, escribe la ruta nueva (modo `0600`) y la vuelve a abrir en solo lectura para recorrer chunks e identidades. No migra el esquema bajo un servidor viejo.
- `restore` exige que `CARTA_DATA_DIR/world.sqlite` no exista. Copia hacia ese directorio nuevo, revoca sesiones y verifica el guardado.
- `previous` recupera en un directorio nuevo. `--slot 1` es el guardado anterior; `--slot 2` es el respaldo profundo de cada cien guardados. Sin bandera empieza en 1 y baja a 2 si el 1 no verifica. Revoca las sesiones de la copia recuperada.

Ninguna operación sobrescribe un mundo existente.

### [survival-audit.mts](survival-audit.mts)

Auditoría de supervivencia sin gestos. Corre las leyes del árbol `FUENTE` (import dinámico de ese checkout), escribe SQLite y `event-audit.jsonl` en `DIR`, y reconcilia la crónica con el almacén. También exporta `auditStep`, `reconcileChronicle`, `parseConfig` y `runExperiment` por si otro instrumento la importa. La matriz de abajo es quien suele lanzarla.

```sh
npx tsx scripts/survival-audit.mts FUENTE SEMILLA TICKS DIR [--save-every=auto|1|120] [--restart-at=N] [--sample-every=N] [--checkpoint-every=N] [--max-snapshots=N] [--max-disk-mib=N] [--max-wall-seconds=N]
```

Por defecto: guardado `auto`, reinicio en el tick 30000, muestra cada 120, checkpoint cada 12000, 16 instantáneas, 8192 MiB y 21600 s. El reinicio tiene que ser menor que `TICKS`. No usa `CARTA_DATA_DIR` ni `dist/`. `DIR` es de la corrida; no puede contener enlaces simbólicos. `FUENTE` es un checkout cuyo HEAD se registra, no el mundo público.

### [survival-matrix.py](survival-matrix.py)

Planificador de la auditoría anterior. Sin `--run` imprime el plan en JSON y sale 0. Con `--run` exige que el HEAD de `source` sea exactamente `--source-sha` (40 hex), crea `output` en modo `0700` (tiene que no existir) y lanza hasta 3 semillas en paralelo vía `node --import tsx`, cada una en su propio grupo de procesos.

```sh
python3 scripts/survival-matrix.py SOURCE OUTPUT --source-sha SHA40
python3 scripts/survival-matrix.py SOURCE OUTPUT --source-sha SHA40 --run [--seeds 51926 42 20260905] [--ticks 60000] [--restart-at 30000] [--save-every auto|1|120] [--checkpoint-every 12000] [--max-snapshots 16] [--max-disk-mib 8192] [--timeout 21600] [--heap-mib 1024] [--jobs 1|2|3] [--log-limit BYTES]
```

Escribe `manifest.json` y, por semilla, un directorio, un log y el `report.json` del auditor. El runner es el [survival-audit.mts](survival-audit.mts) que está al lado de este fichero, ejecutado con el código de `SOURCE`. No abre mundo vivo, navegador ni servicio. Un resultado inválido detiene al resto. Heap es solo old-space de V8 (`--heap-mib` ≥ 256).

## lib

Módulos sin CLI. Los importan pruebas e instrumentos; no arrancan servidor ni abren `CARTA_DATA_DIR`.

### [lib/curva-techo-fixture.ts](lib/curva-techo-fixture.ts)

`clonarPlantillaSintetica(plantilla)` clona el cuerpo y reinicia `technology` con `initialTechnologyKnowledge()`, el mismo estado inicial que `createWorld`. No copia pertenencias, proyectos ni práctica tecnológica adquiridos. La usan pruebas de cultura y de fisión social.

### [lib/validation-fixture.ts](lib/validation-fixture.ts)

`validationFixture(población, vínculos = 64)` construye un mundo sintético de la semilla 51926. Exige población entera ≥ 16. Clona al habitante 2, le pone ids `validation-N`, arma anillos de vínculos (valor 0.5, tope `vínculos`) y un checkpoint tecnológico `initial`. Es carga de validación, no una población nacida en la simulación. La usa `tests/assert-world-escala.test.ts`.

## analysis

Lecturas de diagnóstico. No avanzan el mundo y no escriben en la fuente.

### [analysis/reposo-guardado.mts](analysis/reposo-guardado.mts)

Cuenta reposos y calidad de cobijo del slot 0 de una copia SQLite. Abre `Store` en solo lectura, carga el corte para proyección y resume vecinos con acción `rest` a menos de 0.5 del objetivo, y cuántos de esos tienen cobijo mejor que el aire libre.

```sh
npx tsx scripts/analysis/reposo-guardado.mts COPIA.sqlite [x,y,radioX,radioY ...]
```

Cada zona es cuatro enteros separados por comas; los radios son positivos. El JSON sale por stdout (copia, tick, fase, mundo y zonas). La ruta tiene que ser una copia, no el `world.sqlite` que sirve el proceso público.

### [analysis/vivienda-cinta.mts](analysis/vivienda-cinta.mts)

Diagnóstico de vivienda sin simular. Lee un respaldo de cinta CNT2 por [el lector de cinta](../src/server/cinta/lector.ts) en nivel 1 y escribe solo agregados.

```sh
npx tsx scripts/analysis/vivienda-cinta.mts --cinta RUTA --desde TICK --hasta TICK [--cada TICKS] [--acciones-desde TICK] --zona x,y,rx,ry [--zona ...]
npx tsx scripts/analysis/vivienda-cinta.mts --ayuda
```

`--cada` por defecto es un día de mundo (2400 ticks) y no puede bajar de 32. `--desde` ≤ `--hasta`, ambos ≥ 0. Cada zona pide `x,y` y dos radios enteros positivos. El tramo tiene que ser de una sola época. El JSON (época, muestras omitidas, zonas, límites de lectura) va a stdout. `--cinta` debe ser un respaldo fuera de servicio, no la cinta que está anexando el servidor.

## gpu

Complemento CUDA del motor. Los `.cu` y `materia_kernel.py` no tienen CLI: los carga el servidor Python o un script de compilación. Ninguno abre `data/` por su cuenta.

### [gpu/compilar-addon.sh](gpu/compilar-addon.sh)

Compila el addon N-API `atlas-gpu` con `g++` directo, sin node-gyp, sin cudart y sin nvrtc. Exige que los headers sean los del `node` que va a cargar el addon (`NODE_INCLUDE_DIR`, si no el `include/node` de ese binario, si no `/usr/include/node`). Compara `NODE_MODULE_VERSION` con `process.versions.modules` y rechaza pointer compression o sandbox de V8 distintos de 0, porque este compilador no define esas macros.

```sh
bash scripts/gpu/compilar-addon.sh
CARTA_ADDON_OUT=RUTA/atlas_gpu.node NODE_INCLUDE_DIR=/usr/include/node bash scripts/gpu/compilar-addon.sh
```

Salida por defecto: `native/atlas-gpu/build/atlas_gpu.node`, a partir de `native/atlas-gpu/addon.cc`. No toca mundos. Hay que ejecutarlo en el worktree cuyo `node` servirá el addon.

### [gpu/compilar-ptx.sh](gpu/compilar-ptx.sh)

Genera las cabeceras PTX que el addon embebe. Se corre desde el worktree (también vale un `nvcc` remoto sobre el mismo bind mount). Compila `aplicar_parches.cu`, `percibir_fauna.cu` y `percibir_personas.cu` de `native/atlas-gpu/kernels/` con `nvcc -ptx -arch=compute_75 --fmad=false` y sustituye los `*_ptx.h` de ese directorio.

```sh
bash scripts/gpu/compilar-ptx.sh
NVCC=/usr/local/cuda/bin/nvcc bash scripts/gpu/compilar-ptx.sh
```

El temporal `.ptx.*` se borra al salir. El efecto permanente son esas tres cabeceras en el árbol de fuentes del worktree. No arranca el servidor ni abre un mundo.

### [gpu/materia.cu](gpu/materia.cu)

ABI de `materia-gpu.ts` para el contexto CUDA del servidor de percepción. Lo compila [gpu/servidor-gpu.py](gpu/servidor-gpu.py) (NVRTC `--std=c++11`, arquitectura del dispositivo) y lo lanza [gpu/materia_kernel.py](gpu/materia_kernel.py). Los dos espacios de trabajo se dimensionan con la tanda. Tamaños estáticos de cabecera, lote, especie, reacción y estado van en los `static_assert` del propio fichero. No se compila con el script de PTX.

### [gpu/materia_kernel.py](gpu/materia_kernel.py)

Orden de materia dentro del contexto CUDA de [gpu/servidor-gpu.py](gpu/servidor-gpu.py). No tiene CLI: `servidor-gpu.py` importa `MateriaKernel`. Carga los símbolos `materia`, `offsets_materia` y `compactar_materia` de [gpu/materia.cu](gpu/materia.cu), fija memoria de host y usa un stream no bloqueante. El servidor crea una instancia por dispositivo.

### [gpu/percibir.cu](gpu/percibir.cu)

ABI de `percibir-gpu.ts`. NVRTC lo compila sin headers del host, desde [gpu/servidor-gpu.py](gpu/servidor-gpu.py), con las mismas opciones que `materia.cu`. Una fila de la ventana por carril y una expansión de los cuatro vecinos por nivel de distancia. Constantes de la red: 12 entradas, 8 ocultas, 12 acciones, 8 rasgos; radio 7. Los `static_assert` fijan el ABI del lote (`Cabecera` 64, `Actor` 36, `Plan` 32).

### [gpu/servidor-gpu.py](gpu/servidor-gpu.py)

Un contexto CUDA por tarjeta. Lo arranca [src/world/gpu/canal.ts](../src/world/gpu/canal.ts) (`python3 -B`), no como banco manual. stdin/stdout llevan controles en marcos JSON (longitud LE de 4 bytes, tope 4096). El descriptor `--fd` (el canal usa el fd 3) es un `mmap` con los datos del lote. Al estar listo emite `{"listo":true,"multiprocesadores":N}`.

```sh
python3 scripts/gpu/servidor-gpu.py --device N --nvrtc /opt/cuda/lib64/libnvrtc.so --fd 3
```

Los tres argumentos son obligatorios. Compila [gpu/percibir.cu](gpu/percibir.cu) y [gpu/materia.cu](gpu/materia.cu) con NVRTC `--std=c++11`. `CARTA_PERCEPCION_TRAZA=1` escribe fases a stderr. Cierra el contexto al salir. No abre SQLite; el mundo lo posee el proceso Node que lo engendró.

## ops

Puertas de publicación, lectura de mundos maduros y el compilador de addon reexportado. Las puertas visuales hablan con un servidor que ya escucha, o con uno temporal de esta misma carpeta. No editan el mundo.

### [ops/compilar-addon.sh](ops/compilar-addon.sh)

Reenvía todos los argumentos a [gpu/compilar-addon.sh](gpu/compilar-addon.sh) y sale con su código. Misma salida, mismas variables (`CARTA_ADDON_OUT`, `NODE_INCLUDE_DIR`) y la misma barrera de ABI.

```sh
bash scripts/ops/compilar-addon.sh
```

### [ops/observar-publico.mts](ops/observar-publico.mts)

Resume en solo lectura el slot 0 de un `world.sqlite`: población, muertes, conflictos y cooperación. No migra ni guarda. Con `--gemelo` coteja el último día completo (`dia-NNN.json`) de un directorio de réplica.

```sh
npx tsx scripts/ops/observar-publico.mts --base COPIA.sqlite [--gemelo DIR] [--salida informe.json]
```

Sin `--salida` el JSON va a stdout. `--base` debe ser una copia o un fichero que el servidor no esté escribiendo: el script abre SQLite para leer el snapshot, y un mundo en servicio se observa por su respaldo.

### [ops/puerta-verdad-ui-v34.mts](ops/puerta-verdad-ui-v34.mts)

Puerta V34. Levanta el servidor temporal de [ops/servidor-temporal-v34.mts](ops/servidor-temporal-v34.mts) y, con Playwright, contrasta el DOM con el oráculo de [ops/verdad-ui-oraculo-v34.mts](ops/verdad-ui-oraculo-v34.mts). Recorre 1440×900 y 390×844, Historia y borde vivo. Sale con 1 si no pasa.

```sh
npx tsx scripts/ops/puerta-verdad-ui-v34.mts [--puerto 1..65535] [--lote-minimo N] [--salida informe.json]
```

Exige `dist/` compilado en el worktree, porque el servidor temporal arranca `dist/server/server/main.js`. El mundo es un `CARTA_DATA_DIR` temporal con contraseña al azar. El informe va a `--salida` o a stdout. Las trazas detalladas de Playwright pueden contener la cookie de esa sesión temporal: el informe no debe copiarse a un registro público sin revisarlo.

### [ops/puerta-visual-v30.mts](ops/puerta-visual-v30.mts)

Subpuerta visual de la Puerta V30. Con Playwright mide solapes, recortes y lienzo libre del HUD en escritorio (1440×900: inicial, primer plano, alejamiento y ficha), tableta (768×1024) y móvil (390×844). Escribe PNG e `informe-visual.json` en `--salida`. Código 0 si pasa y 1 con el diagnóstico.

```sh
npx tsx scripts/ops/puerta-visual-v30.mts --url http://… [--password CONTRASEÑA] --salida DIR [--libre-movil 75] [--espera-ms 3000]
```

`--url` y `--salida` son obligatorios. `--libre-movil` por defecto es 75, el umbral de área libre del canvas `#landscape` en móvil. No abre ni modifica el mundo: solo el navegador contra la URL dada. La instancia tiene que ser una de pruebas compilada con la candidata, o una viva cuyo respaldo ya esté tomado según [docs/VALIDACION.md](../docs/VALIDACION.md). La contraseña viaja en la línea de comandos; en una instancia temporal conviene el valor que imprime el arranque de prueba, no el de producción.

### [ops/resumen-mundo-maduro.mts](ops/resumen-mundo-maduro.mts)

Subpuerta (c) de la Puerta V30. Resume en solo lectura el slot 0: demografía, obras (`vacia`, `parcial`, `terminada`, `terminadaConCobijo`, `ruina`, `ruinaConPiezas`), fauna, territorio (forma de cruz con centro fijo en 0,0), técnica y ecología. Abre SQLite con `query_only`, sin migrar ni guardar.

```sh
npx tsx scripts/ops/resumen-mundo-maduro.mts --base COPIA.sqlite [--salida out.json]
```

Sin `--salida` el JSON va a stdout. La base es el respaldo maduro de la candidata, no el fichero que tiene abierto el servidor. Los umbrales de la puerta se fijan antes de la corrida; este script emite el informe y no los decide.

### [ops/servidor-temporal-v34.mts](ops/servidor-temporal-v34.mts)

Arranque efímero para la puerta V34. No tiene CLI. [ops/puerta-verdad-ui-v34.mts](ops/puerta-verdad-ui-v34.mts) importa `conServidorTemporal({ puerto?, loteMinimo }, fn)`.

Lanza `dist/server/server/main.js` en `127.0.0.1` con `CARTA_DATA_DIR` de `mkdtemp`, contraseña aleatoria y GPU 0. Espera `/health`, pasa `{ url, password, signal }` al callback y, al salir, mata el proceso y borra el directorio. El puerto 0 deja que el sistema elija. No sirve para dejar un mundo publicado.

### [ops/verdad-ui-oraculo-v34.mts](ops/verdad-ui-oraculo-v34.mts)

Oráculo de la puerta V34. No tiene CLI ni escribe ficheros. Lo importa [ops/puerta-verdad-ui-v34.mts](ops/puerta-verdad-ui-v34.mts).

`auditarFuentes` lee en paralelo `/health`, `/api/motor`, `/api/cinta/meta`, `/api/world` y `/api/whispers` con la sesión del navegador, y contrasta las marcas `data-fuente` del DOM con esas respuestas y con el fotograma de `/api/cinta/chunk`. Una excepción se reporta con su alcance y no cuenta como marca verificada. La cobertura cierra sobre todas las vistas visitadas.
