# Scripts

Catálogo de toda la carpeta `scripts/`: la raíz, [`lib/`](lib/), [`analysis/`](analysis/), [`gpu/`](gpu/), [`ops/`](ops/), [`lab/`](lab/), [`perf/`](perf/), [`ws-wan/`](ws-wan/) y [`systemd/`](systemd/). La guía extensa de la réplica está en [lab/README.md](lab/README.md). El estado que está publicado (commit servido, mundo, cinta, respaldos y vuelta atrás) vive solo en [docs/ESTADO.md](../docs/ESTADO.md): no se copia aquí y no se deduce del HEAD de `main`.

Las reglas de trabajo están en [AGENTS.md](../AGENTS.md). La aceptación de un cambio, incluida la Puerta V30, está en [docs/VALIDACION.md](../docs/VALIDACION.md). La [constitución](../.specify/memory/constitution.md) manda sobre planes y tareas.

Las rutas `/datos/tmp-atlas-lab/…` y `/datos/workspaces/personal/…` de los ejemplos son de la torre (`kratos`). No son rutas del repositorio: se sustituyen con la variable de entorno de cada ficha (`TMPDIR`, `CARTA_DATA_DIR`, `ATLAS_LAB_ROOT` u otra).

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

## `lab/`

Réplicas, sondas y paneles. Cada corrida abre su propio mundo: un `CARTA_DATA_DIR` temporal, un directorio nuevo que pide el comando, o una copia de solo lectura. El atajo `npm run lab` es [lab/barrido.ts](lab/barrido.ts). La guía larga de [lab/replica.ts](lab/replica.ts) (flags, modo servidor, instrumentos y el `Store` obligatorio) está en [lab/README.md](lab/README.md). Donde un ejemplo cita `/datos/tmp-atlas-lab/…`, es la raíz de laboratorio de la torre: la sustituyen `TMPDIR`, `CARTA_DATA_DIR` o `ATLAS_LAB_ROOT`.

### [lab/README.md](lab/README.md)

Guía de la réplica determinista. No se ejecuta. Documenta `--seed`, `--dias`, `--params`, `--salida`, `--servidor`, `--instrumentos`, `--hilos`, `--gpu` y `--orden`, el panel corto y por qué la réplica guarda un `Store` antes del primer tick.

La invocación de ejemplo de esa guía la corre [lab/replica.ts](lab/replica.ts). No lee ni escribe un mundo por sí misma.

### [lab/auditar-realismo.py](lab/auditar-realismo.py)

Auditoría de solo lectura del objeto 8 sobre copias privadas. Los usos son beneficios registrados, no visitas. La edad de calendario de un objeto archivado no cuenta como exposición activa. No mezcla la masa flotante del cuerpo con la contabilidad entera de tecnología. Reserva las CPU 6–31 con `nice` 19 y aborta si esa reserva cambia a mitad de corrida.

```sh
python3 scripts/lab/auditar-realismo.py --output DIR
```

`--output` es obligatorio. La lista de copias sale del manifiesto fijo `/datos/tmp-atlas-lab/datos-lab/codex8-respaldos/manifest.json` (versiones `v13` y `v12`), no de un argumento. Escribe `publicos.json`, `recursos.json` (o `recursos-FAIL-<pid>.json` si la reserva no se sostiene) y un CSV de estructuras por intervalo. Imprime un JSON corto por respaldo. No escribe en las copias.

### [lab/barrido.ts](lab/barrido.ts)

Producto cartesiano de `--param` por `--replicas`. Encola procesos de [lab/replica.ts](lab/replica.ts) con concurrencia acotada y, al terminar, llama a [lab/resumen.ts](lab/resumen.ts) con `--entrada`.

```sh
npm run lab -- --replicas N --dias D [--param clave=v1,v2 …] [--seed-base S] [--concurrencia C] [--timeout SEGUNDOS] [--salida DIR] [--control DIR] [--servidor si|no] [--hilos N] [--gpu LISTA] [--orden natural|inverso|adversarial]
```

`--replicas` y `--dias` son obligatorios (enteros ≥ 1). `--seed-base` por defecto es 1. La concurrencia por defecto es `availableParallelism() - 2`. El plazo por defecto es 600 s y mata el grupo de procesos de la réplica. Sin `--salida` usa un directorio nuevo `artifacts/lab/<sello ISO>`. Escribe ahí `progreso.log` y, por réplica, lo que deja `replica.ts` (o un `replica.json` mínimo si abortó). El código de salida es 1 si alguna réplica aborta, falla, o si el resumen no se genera. `CARTA_REPLICA_SCRIPT` y `CARTA_RESUMEN_SCRIPT` solo sirven para inyectar stubs en pruebas. `--help` imprime el uso y no corre.

### [lab/caidas.mts](lab/caidas.mts)

Veinte `SIGKILL` (u otra cuenta) al servidor de un worktree, en fases al azar, sobre un `CARTA_DATA_DIR` temporal. Tras cada caída lo vuelve a arrancar en el mismo directorio y comprueba salud, último guardado, época nueva, marca de huérfano en la cinta y CRC de los bloques durables.

```sh
npx tsx scripts/lab/caidas.mts --worktree DIR [--caidas 20] [--semilla 51926] [--hasta interruptor] [--params "a.b=1"] [--turbo si|no] [--abierto] [--espera-lista 180] [--comando "node dist/server/server/main.js"] [--salida informe.json] [--mantener]
```

`--worktree` es obligatorio. Fases: arranque, marcha, guardado, cinta. Una línea JSON por caída en stdout; con `--salida`, el arreglo completo en ese fichero. Código 0 si todas vuelven bien, 3 si alguna falla las comprobaciones, 1 si falla el instrumento. La contraseña es aleatoria y solo vive en el hijo. `--mantener` conserva el temporal; si no, se borra. El comando por defecto es el binario ya compilado de ese worktree.

### [lab/calibrar-c8.mts](lab/calibrar-c8.mts)

Calibración del criterio C8 (diversidad creciente) con series sintéticas. No abre ninguna réplica: un PRNG mulberry32 mide `evaluarSerieDiversidad` de [lab/criterio-terminado.mts](lab/criterio-terminado.mts) en los casos del preregistro (estacionaria, AR(1), rampas, y dos casos informativos).

```sh
npx tsx scripts/lab/calibrar-c8.mts [--series 1000] [--semilla 20260922] [--salida calibracion.json]
```

Imprime la tasa de «cumple» en una tabla. Con `--salida` escribe el JSON de la calibración. No crea mundo ni `CARTA_DATA_DIR`.

### [lab/censo-obras.mts](lab/censo-obras.mts)

Corre el mundo de [lab/encender.mts](lab/encender.mts) y, al cierre de cada día, clasifica las obras materiales: vacía, parcial, terminada con cobijo, ruina con piezas, ruina sin piezas. Solo mide. Comprueba invariantes y conservación cada `--cada` ticks (240 por defecto).

```sh
npx tsx scripts/lab/censo-obras.mts --semilla 51926 --hasta intentos --regimen abierto --hilos 4 --dias 20 [--cada 240] [--salida f.jsonl]
```

El resto de banderas son las de `encender`. Una fila `{tipo:'dia'}` por día y una `{tipo:'fin'}` con violaciones duras y el balance. Salen por stdout y, si se pide, por `--salida`. El mundo es el de la corrida, no el público.

### [lab/comunidades.mts](lab/comunidades.mts)

Una semilla, un hilo, N días: comunidades y red de vínculos. `--raiz` elige el árbol que se importa (un `git archive` del commit base, o el directorio actual). Lee campos que comparten el mundo de antes y el de después (`communities`, `communityId`, `bonds`).

```sh
npx tsx scripts/lab/comunidades.mts --semilla 51926 --dias 20 --salida f.jsonl [--raiz DIR] [--params social.maxComunidades=64,…] [--tope-mortales 300]
npx tsx scripts/lab/comunidades.mts --resumen antes=a1.jsonl,a2.jsonl despues=d1.jsonl,d2.jsonl
```

`--salida` es obligatorio en la corrida. JSONL con `inicio`, un `dia` y `fin`. `--resumen` no simula: lee esos JSONL y escribe por stdout las tablas y el veredicto C1. Para medir la ley nueva, `--params` incluye `v23.comunidades=true`. El mundo nace en memoria en el árbol `--raiz`; no usa el mundo público.

### [lab/cotejo-fisico-v24.mts](lab/cotejo-fisico-v24.mts)

Trayectorias cortas desde una siembra de [lab/poblacion.mts](lab/poblacion.mts), con dos controles por reparto. Compara huellas física, informativa y de orden. Los identificadores textuales se conservan. Las referencias sin resolver se cuentan y conservan su valor.

```sh
node --import tsx scripts/lab/cotejo-fisico-v24.mts [--dual] [--semilla 7] [--poblacion 64] [--pasos 12] [--zona 0,0,48,32]
```

La salida es JSONL por stdout. Código 2 si la física o la información difieren; código 3 si `--dual` no acredita actividad CUDA en las dos tarjetas. `--dual` exige `COMPUTE_NVRTC` apuntando a la biblioteca instalada. No escribe ficheros ni abre el mundo público.

### [lab/criterio-terminado.mts](lab/criterio-terminado.mts)

Criterio de terminado del laboratorio: población sostenida, recambio, generaciones, cooperación, conflictos, muertes con causa, tecnología que se transmite y diversidad de conducta. Solo lee un conjunto ya producido por [lab/replica.ts](lab/replica.ts). No simula.

```sh
npx tsx scripts/lab/criterio-terminado.mts --entrada DIR [--dia N|comun] [--ventana 10] [--salida informe.json] [--poblacion-min 16] [--nacimientos-min 1] [--fundadores-max 1] [--generaciones-min 3] [--coop-tipos-min 2] [--coop-fraccion-min 0.1] [--coop-actos-min 5] [--conflictos-min 1] [--causas-min 2] [--causas-conocidas starvation,dehydration,exposure,senescence] [--uso-ajeno-min 0.15] [--dias-uso-ajeno-min 0.5] [--usos-con-autor-min 20] [--dia-base-diversidad 5] [--subida-min 0.02] [--correccion-mk hamed-rao-ar1|hamed-rao|ninguna] [--diversidad-regla mk|o|y] [--pendiente-min 0] [--diversidad-campo auto|activa|tiempo|actividad] [--mayoria 0.5] [--estancada-horas 3]
```

`<conjunto>` tiene un subdirectorio `<brazo>-<semilla>` por réplica, con `dia-NNN.json` y `replica.json`. `--dia` por defecto es 60; `comun` es el último día que escribieron todas las réplicas no extinguidas. El informe va a stdout. Con `--salida`, también el JSON. `--ayuda` imprime el uso. Lo importan [lab/calibrar-c8.mts](lab/calibrar-c8.mts), [lab/decision-c8-linaje.mts](lab/decision-c8-linaje.mts) y [lab/decision-natalidad.mts](lab/decision-natalidad.mts).

### [lab/decision-c8-linaje.mts](lab/decision-c8-linaje.mts)

Aplica la decisión congelada del preregistro [2026-09-23-c8-linaje-hogar](../docs/preregistros/2026-09-23-c8-linaje-hogar.md) a réplicas ya corridas de los brazos VOC, HOG y VOCHOG. No simula.

```sh
npx tsx scripts/lab/decision-c8-linaje.mts --entrada DIR --corte 20|60 [--salida informe.json]
```

`--entrada` y `--corte` son obligatorios. Lee `dia-NNN.json` de cada `<brazo>-<semilla>`. El texto va a stdout; con `--salida`, el JSON. Reutiliza el evaluador de [lab/criterio-terminado.mts](lab/criterio-terminado.mts).

### [lab/decision-natalidad.mts](lab/decision-natalidad.mts)

Aplica la decisión congelada del preregistro [2026-09-23-natalidad-local](../docs/preregistros/2026-09-23-natalidad-local.md). No simula. Los percentiles son los del instrumento; las medianas de serie se calculan sobre valores no nulos.

```sh
npx tsx scripts/lab/decision-natalidad.mts --entrada DIR --etapa 1|2 [--salida informe.json]
```

`--entrada` y `--etapa` son obligatorios. Lee `dia-NNN.json` y `replica.json` de cada brazo y semilla del panel. El texto va a stdout; con `--salida`, el JSON.

### [lab/demo-observacion.mjs](lab/demo-observacion.mjs)

Observa un candidato ya compilado: levanta la pasarela, entra con Playwright, mide salud, guardado y relectura de cinta, y cierra el mundo temporal.

```sh
node scripts/lab/demo-observacion.mjs WORKTREE_COMPILADO DIRECTORIO_NUEVO [--perfil-entorno]
```

El worktree tiene que traer su `dist/` y Playwright. `ATLAS_DEMO_OBSERVACION_SEGUNDOS`, si está, es un entero positivo. `ATLAS_DEMO_CINTA_RAIZ`, si está, es un directorio absoluto. Sin `--perfil-entorno` fija mundo abierto, CPU y los interruptores V23 de la demo; con él exige `CARTA_OPEN_WORLD`, `CARTA_SIM_WORKER`, `CARTA_TURBO`, `CARTA_TAPE` y `CARTA_OBSERVER_ONLY` en `1`, más `CARTA_PARAMS`, `CARTA_MOTOR_HILOS` y un tope de cinta, y GPU vacía. Escribe `observacion.json` (modo `0600`) en el directorio nuevo e imprime el mismo objeto. Al salir borra el mundo y la cinta temporales. La contraseña de esa sesión no se imprime como credencial de producción.

### [lab/demografia-dia.ts](lab/demografia-dia.ts)

Observador de demografía para `encender --demografia`. No tiene CLI. [lab/encender.mts](lab/encender.mts) importa `observadorDemografia`.

`muestra` lee el mundo reunido. `cierre` resume, al acabar el día, vivos por generación, masa de crías y adultos, causas de no concebir, reparto de acciones y apetito de tejido de los adultos sanos. `cruzDe` aplica la forma de cruz del resumen de mundo maduro. No escribe en el mundo ni consume azar. El resultado viaja dentro de la fila `dia` de encender.

### [lab/diagnostico-disputas.ts](lab/diagnostico-disputas.ts)

Sigue cada evento `conflict` y a sus dos actores: quién cede, la necesidad de cada uno, si comparten comunidad, si quien cedió vuelve a la misma fuente y si muere al día siguiente. Solo lee el mundo.

```sh
npx tsx scripts/lab/diagnostico-disputas.ts [--seed N] [--dias D] [--params "a.b=1"] [--salida fichero.json]
```

Por defecto, semilla 1 y 4 días. Un JSON por día en stdout y, al final, el resumen. Con `--salida`, el detalle de disputas y muertes. El `Store` vive en un temporal que se borra al salir. Hay que guardar antes del primer tick, igual que la réplica.

### [lab/diagnostico-exposicion-v24.mts](lab/diagnostico-exposicion-v24.mts)

Ventana posterior a un guardado material, en un hilo de CPU. Numera los días como el panel. Un día parcial solo cuenta transiciones dentro de la ventana. La dosis integra fracciones de intemperie por paso.

```sh
node --import tsx scripts/lab/diagnostico-exposicion-v24.mts --fixture COPIA.sqlite [--pasos 24]
```

`--fixture` es una copia sellada. `--pasos` por defecto es 24. Copia la base a un temporal, avanza con el motor y emite JSONL (`inicio`, `dia`, `individuo-dia`, `fin`) por stdout. Borra el temporal al salir. No escribe en la copia.

### [lab/diagnostico-natalidad.ts](lab/diagnostico-natalidad.ts)

Embudo de natalidad: en cada comprobación de la ley cuenta cuántos vecinos mortales superan cada condición. Con `v23.natalidad` el embudo es el de la ley nueva. No cambia el mundo.

```sh
npx tsx scripts/lab/diagnostico-natalidad.ts [--seed N] [--dias D] [--params "a.b=1"] [--salida fichero.json]
```

Por defecto, semilla 42 y 5 días. Una fila JSON por día en stdout. Con `--salida`, el arreglo completo. El `Store` es temporal y se borra al salir.

### [lab/digesto-control.ts](lab/digesto-control.ts)

Digesto de control de una réplica corta sobre la base histórica (`HISTORICAL_PARAMS` si el árbol la exporta; si no, `DEFAULT_PARAMS`). Guarda el `Store` antes del primer paso y no vuelve a guardar. Corre el mismo mundo dos veces y compara.

```sh
npx tsx scripts/lab/digesto-control.ts [--seed 51926] [--pasos 1200] [--params "a.b=1,c.d=2"] [--sin agua.memoria,conducta.aptitud]
```

Imprime un JSON con `completo`, `fisico` (params sin las claves de `--sin`), `nacimientos`, `poblacion` y `reproducible`. Sale con 1 si las dos pasadas difieren. El SQLite es temporal y se borra. Sirve también dentro de un `git archive` de un commit anterior.

### [lab/encender.mts](lab/encender.mts)

Enciende un escalón V23 y vigila cada tick. Para en la primera violación dura de un invariante o de un `Ley.comprobar`, salvo `--continuar`.

```sh
npx tsx scripts/lab/encender.mts --semilla 51926 --hasta materia --dias 3 [--params p.json|"a.b=1,c.d=2"] [--regimen abierto|defecto] [--hilos N] [--gpu 0[,1]] [--cada N] [--tope-mortales N] [--continuar] [--salida corrida.jsonl] [--sin-comprobar] [--n N] [--ticks N] [--perfil] [--digesto] [--panel-corto] [--demografia] [--drenar-cada N]
```

`--hasta` enciende los interruptores hasta ese inclusive, encima de `--params`. `--hilos` mayor que 1 añade dueños y exige intentos. `--gpu` añade `materiaGpu`. `--panel-corto` mide cada paso, sigue tras la extinción mortal y comprueba al inicio, según `--cada` (120 si no se da) y al cierre del día. `--demografia` añade el campo de [lab/demografia-dia.ts](lab/demografia-dia.ts). `--n` siembra con [lab/poblacion.mts](lab/poblacion.mts) en la zona `0,0,48,32`. `CARTA_PANEL_AVANCE=1` escribe marcas en stderr; el formato está en [lab/panel-corto/avance.ts](lab/panel-corto/avance.ts). JSONL en stdout y, si se pide, en `--salida`: `inicio`, `dia`, `violacion`, `drenaje`, `fin`. Código 0 completo, 2 violación dura, 1 error del instrumento. `--help` imprime la cabecera. El mundo es el de esta corrida.

### [lab/escucha.mts](lab/escucha.mts)

Mide la escucha heredable de [leyes-opus](../docs/v23/leyes-opus.md): latencia entre dejar un mensaje y que se oiga, frente al gen, y la pendiente de la escucha del hijo sobre la media de los padres. Un mundo por proceso, un hilo, `CARTA_DATA_DIR` temporal.

```sh
npx tsx scripts/lab/escucha.mts
npx tsx scripts/lab/escucha.mts --semillas 4001,4002 --dias 15 [--por-dia 4] [--procesos 6] [--salida DIR] [--tope-mortales 300] [--params "a.b=1"]
npx tsx scripts/lab/escucha.mts --semilla 4001 --dias 15 --salida f.json
npx tsx scripts/lab/escucha.mts --resumen DIR
```

Sin argumentos: 12 semillas (4001–4012) por 15 días, 4 mensajes al día, 6 procesos, tope de 300 mortales. El directorio de salida por defecto es nuevo bajo `/tmp/atlas-v23-e/`. Cada réplica deja `semilla-N.json`; el agregado deja `resumen.json` e imprime el criterio. `--resumen` solo lee esas réplicas. El temporal de cada mundo se borra al cerrarla.

### [lab/exportar-demo.mts](lab/exportar-demo.mts)

Copia un intervalo confirmado de cinta, nivel 0 y una sola época, a un directorio nuevo con `demo.json`.

```sh
node --import tsx scripts/lab/exportar-demo.mts CINTA TICK_INICIAL TICK_FINAL DIRECTORIO_NUEVO
```

Los ticks son enteros y el inicial no pasa del final. El destino tiene que quedar fuera de la cinta de origen. Lee el índice en solo lectura y solo los bytes que el catálogo confirma. Escribe el catálogo nuevo, los segmentos recortados y `demo.json` (`version`, `epoca`, `t0`, `t1`, modo `wx`). `umask 077`. Si la exportación falla, borra el destino. Imprime el manifiesto. No modifica la cinta de origen.

### [lab/fauna-total.ts](lab/fauna-total.ts)

Censo de fauna para la réplica. No tiene CLI. [lab/replica.ts](lab/replica.ts) importa `registrarFaunaRetirada` y `faunaTotal`.

`registrarFaunaRetirada` guarda el último recuento vivo de cada chunk antes de que `Store.save` vacíe `retiredChunks`. `faunaTotal` suma la fauna activa y ese censo de los chunks que siguen inactivos. `censoFaunaV23` resume biomasa de herbívoros y carnívoros, ocupación máxima de huella y medias de cautela y habituación. No escribe ficheros.

### [lab/instrumentos.ts](lab/instrumentos.ts)

Medidas de solo lectura de la réplica. No tiene CLI. [lab/replica.ts](lab/replica.ts) importa `InstrumentosConducta` salvo `--instrumentos no`.

Acumula ticks por acción y calcula diversidad de conducta por tiempo, sin descanso y de la ventana. Cuenta actos de comida compartida a partir de los sucesos `care` que el mundo ya emite. El detalle de cada serie está en [lab/README.md](lab/README.md). No escribe en `World` ni en `Person`. Las claves extra viajan dentro de `dia-NNN.json`.

### [lab/localidad-cpu.mts](lab/localidad-cpu.mts)

Compara planes de localidad a partir de una traza JSON. No arranca el motor.

```sh
node --import tsx scripts/lab/localidad-cpu.mts traza.json
node --import tsx scripts/lab/localidad-cpu.mts -
node --import tsx scripts/lab/localidad-cpu.mts --help
```

La traza trae `hilos` y `medida` con columnas `chunks`, `px`, `py`, `costeMs`, `dueno` y `hiloMs`. `opciones` puede traer dominio, presupuesto y calibración. El JSON de los planes sale por stdout. Sin argumento sale con código 2. `--help` sale con 0. `-` lee la traza por stdin.

### [lab/metrics.ts](lab/metrics.ts)

Métricas de actividad tecnológica durable sobre el archivo de recibos, después de `store.save()`. No tiene CLI. [lab/replica.ts](lab/replica.ts) importa `durableActivityMetrics`.

`assertExecutionsRetainedAfter` se niega a medir un intervalo que empiece antes de la frontera de poda del archivo. El objeto devuelto trae usos, beneficio, uso de inventor ajeno, cooperación acumulada y conflictos. No escribe ficheros: quien llama lo vuelca en `dia-NNN.json`.

### [lab/natalidad-diaria.mts](lab/natalidad-diaria.mts)

Censo de natalidad de un solo dueño. Cada fila JSONL incluye las transiciones desde el censo anterior. Exige la ley `v23.natalidad` y fuerza un hilo y ninguna GPU.

```sh
npx tsx scripts/lab/natalidad-diaria.mts [--semilla 7] [--regimen abierto|defecto] [--dias 6] [--ticks N] [--hasta intentos] [--desde punto.atlas-punto] [--params fichero.json] [--tope-mortales N]
```

`--regimen` por defecto es `defecto`. Sin `--desde`, `--hasta` por defecto es `intentos`. `--params` es un fichero JSON, no una cadena de overrides. `--desde` continúa un punto guardado por [lab/poblacion.mts](lab/poblacion.mts) y la semilla, si se da, tiene que coincidir. `--ticks` sustituye a `--dias` para una sonda parcial. El JSONL va a stdout. No abre el mundo público.

### [lab/observa-comunidades.ts](lab/observa-comunidades.ts)

Precarga delante de la réplica y envuelve `Store.prototype.save`. No tiene CLI propia: se carga con `--import` y lee el `--salida` de la réplica.

```sh
npx tsx --import ./scripts/lab/observa-comunidades.ts scripts/lab/replica.ts --seed S --dias D --salida DIR
```

Cada guardado añade una línea a `DIR/comunidades.jsonl` (censo, altas, bajas, distancias). Solo lee campos planos. Los `dia-NNN.json` de la réplica siguen el mismo contrato. Sin `--salida` en el argv, no escribe.

### [lab/observar-demo-archivo.mjs](lab/observar-demo-archivo.mjs)

Recorre con Playwright el visor de una cinta de demo ya servida en local: escritorio 1440×900, móvil 390×844 y móvil compacto 320×720. Marca un tramo, lo reproduce a 25× y comprueba que no hay WebSocket ni scroll horizontal.

```sh
node scripts/lab/observar-demo-archivo.mjs http://127.0.0.1:PUERTO/ DIRECTORIO_NUEVO
```

El anfitrión tiene que ser `127.0.0.1`. Lee `/api/cinta/meta` antes de abrir el navegador. Escribe tres PNG por vista y `observacion.json` (modo `0600`, sin pisar). El servidor habitual es [lab/servir-demo.mts](lab/servir-demo.mts). No modifica la cinta.

### [lab/panel-corto.sh](lab/panel-corto.sh)

Doce réplicas de treinta días (cuatro semillas por tres) en un árbol limpio cuyo HEAD es el SHA pedido. Cada grupo de CPU corre en su afinidad. El humo corre 24 pasos de una sola réplica y no emite veredicto de publicación.

```sh
bash scripts/lab/panel-corto.sh SHA40 DIRECTORIO_NUEVO [GRUPO_CPU ...]
bash scripts/lab/panel-corto.sh --smoke SHA40 DIRECTORIO_NUEVO [GRUPO_CPU ...]
```

El SHA son 40 hex y el árbol de trabajo tiene que estar limpio y en ese commit. Sin grupos usa `8,9` `10,11` `12,13` `14,15`. Los grupos tienen el mismo tamaño y no repiten CPU. Cada réplica llama a [lab/encender.mts](lab/encender.mts) con `--panel-corto`. Deja `manifest.json`, una carpeta por réplica (`corrida.jsonl`, `stderr.log`, afinidad) y `resumen.json`, que escribe [lab/panel-corto/evaluar.mts](lab/panel-corto/evaluar.mts). Imprime ese resumen. El código de salida es el del evaluador, o 1 si un grupo falló y el evaluador había devuelto 0. Uso inválido: código 2.

### `lab/panel-corto/`

Avance optativo y veredicto M1–M6 del panel corto. Los llama [lab/panel-corto.sh](lab/panel-corto.sh) y, el avance, [lab/encender.mts](lab/encender.mts).

#### [lab/panel-corto/avance.test.ts](lab/panel-corto/avance.test.ts)

Prueba focal del avance pasivo. No arranca un mundo.

```sh
node --import tsx --test scripts/lab/panel-corto/avance.test.ts
```

Comprueba que `CARTA_PANEL_AVANCE` solo se enciende con el valor exacto `1`, que un avance apagado no lee el reloj y que las marcas JSON son monótonas. No escribe ficheros de mundo.

#### [lab/panel-corto/avance.ts](lab/panel-corto/avance.ts)

Progreso optativo en stderr. No tiene CLI. [lab/encender.mts](lab/encender.mts) importa `crearAvance` y `panelAvanceActivo` cuando `CARTA_PANEL_AVANCE=1`.

Cada etapa periódica se marca al entrar y al salir. Los pasos consecutivos se agrupan en tramos de 2 s. `dtMs` es la pared del tramo. La escritura es síncrona (`writeSync` al fd de stderr) para que un bloqueo deje la marca visible. Cualquier otro valor de la variable lo deja apagado. No toca el mundo.

#### [lab/panel-corto/evaluar.mts](lab/panel-corto/evaluar.mts)

Lee el directorio de un panel corto y emite el veredicto M1–M6. No simula.

```sh
node --import tsx scripts/lab/panel-corto/evaluar.mts DIR
```

Exige `manifest.json` y, por réplica, `corrida.jsonl`. En modo `panel` exige las doce réplicas de las semillas 51926, 19104, 19101 y 19103 y treinta días. El JSON va a stdout. Código 0 si el panel cumple, o si el humo tiene la instrumentación sana; 1 en otro caso; 2 si el uso es incorrecto. [lab/panel-corto.sh](lab/panel-corto.sh) redirige esa salida a `resumen.json`. Los umbrales de publicación están en [docs/VALIDACION.md](../docs/VALIDACION.md).

### [lab/panel-demo.sh](lab/panel-demo.sh)

Panel integrado de ocho semillas y treinta días sobre un candidato ya commiteado, o puerta de motor delegada en [lab/panel-demo/puerta.mts](lab/panel-demo/puerta.mts).

```sh
bash scripts/lab/panel-demo.sh DIRECTORIO_NUEVO [CONCURRENCIA]
bash scripts/lab/panel-demo.sh --puerta fijar|correr|evaluar …
```

Sin `--puerta` el árbol tiene que estar limpio. La concurrencia por defecto es 4. Cada semilla corre [lab/encender.mts](lab/encender.mts) con su `CARTA_DATA_DIR` bajo el directorio nuevo. Deja `commit.txt`, `parametros.txt`, `<semilla>.jsonl`, `<semilla>.log`, `<semilla>.exit` y `resumen.json` (vivas al día 30 e íntegras). Imprime el resumen. El código de `encender` queda en el fichero `.exit`; el veredicto del panel es el JSON. `--puerta`, `--help` y `-h` sustituyen el proceso por la puerta.

### `lab/panel-demo/`

Puerta de motor de la demo: manifiesto sellado, corridas de [lab/encender.mts](lab/encender.mts) y evaluación. La entrada habitual es [lab/panel-demo.sh](lab/panel-demo.sh).

#### [lab/panel-demo/puerta.mts](lab/panel-demo/puerta.mts)

Puerta de 8 semillas por 30 días. Exige materia en CPU, invariantes, ocho cierres íntegros y al menos 6 semillas vivas al día 30. El árbol del producto tiene que coincidir entero con su commit.

```sh
bash scripts/lab/panel-demo.sh --puerta fijar --salida M.json [--repo-producto R] [--perfil-entorno] [--params ARCHIVO|OVERRIDES --hasta INTERRUPTOR|exacto --hilos N --regimen abierto|defecto] [--cada N] [--ticks-prueba 1|2]
bash scripts/lab/panel-demo.sh --puerta correr --manifiesto M.json --semillas 7,51926 --salida DIR [--repo-producto R] [--concurrencia N]
bash scripts/lab/panel-demo.sh --puerta evaluar DIR [DIR…]
```

`fijar` escribe el manifiesto (`tipo` `atlas-puerta-motor-v1`) en `--salida` sin pisarlo. `correr` reparte ese manifiesto intacto; cada semilla usa un `CARTA_DATA_DIR` temporal. `evaluar` lee los directorios ya corridos y devuelve 0 solo si la puerta formal cumple. `--ticks-prueba` (1 o 2) ensaya el flujo y no es la puerta. `--help` imprime el uso. También se invoca con `node --import tsx scripts/lab/panel-demo/puerta.mts` y los mismos argumentos, porque el shell solo reenvía.

### [lab/panel.ts](lab/panel.ts)

Panel M1–M6 con réplicas en paralelo y, si hay dos brazos, permutación estratificada de la diferencia de medias. También exporta `configurarPanel`, `evaluarPanel` y `permutacionEstratificada`.

```sh
npx tsx scripts/lab/panel.ts [--semillas 51926,19104,19101,19103] [--replicas 3] [--dias 30] [--paralelo 4] [--regimen abierto|defecto] [--hilos 1] [--gpu sin|0,1] [--cada-ticks 120] [--config umbrales.json] [--params params.json] [--hasta interruptor] [--tope-mortales N] [--brazo DIR] [--comparar DIR,DIR] [--salida DIR] [--cache DIR|sin] [--guardar-dia N --guardar-en DIR] [--desde DIR]
```

Esos valores entre corchetes son los de defecto, salvo `--salida` (un directorio nuevo bajo `/tmp/atlas-v23-0c/`) y `--cache` (la variable `CARTA_PANEL_CACHE`, o nada). `--params` es un fichero JSON. Uno o dos brazos. `--guardar-dia` y `--guardar-en` van juntos y exigen un hilo. Escribe `config.json`, `panel.json` y un JSONL por réplica. El resumen corto va a stdout. `--help` imprime el uso. `--worker` es el hijo interno: no se lanza a mano. Cada réplica abre su mundo; el panel no mide el catálogo tecnológico del servidor público.

### [lab/poblacion.mts](lab/poblacion.mts)

Tasas por habitante en una población sembrada de golpe, o continuada desde un punto guardado. Mide nacimientos, muertes por causa, emparejamientos y r = nacimientos − muertes, para ver si la densidad tiene equilibrio.

```sh
npx tsx scripts/lab/poblacion.mts correr --semilla 7 --n 200 --zona 0,0,48,32 [--siembra S] [--dias 5] [--regimen abierto|defecto] [--params p.json] [--hasta interruptor] [--hilos 1] [--gpu sin|0,1] [--bloque 8] [--tope N] [--ticks T] [--desde punto.v8] [--guardar punto.v8] --salida corrida.json
npx tsx scripts/lab/poblacion.mts curva --semillas 7,51926 --n 50,100,200,400 --zona 0,0,48,32 [--coherencia 200] [--replicas K] [--paralelo 6] --salida DIR
npx tsx scripts/lab/poblacion.mts resumir DIR [--transitorio auto|K] [--bloque 8|16|32] [--hasta D]
```

`correr` escribe el JSON de `--salida`. `curva` lanza varias corridas hijas en `--salida`. `resumir` lee ese directorio y escribe ahí `curva.json`, `curva.md` y `curva.svg`, además de imprimir el texto. Sin subcomando conocido imprime la cabecera. También exporta la siembra (`poblar`, `archivoDeChunks`, `cargarPunto`) que usan encender, el censo de obras, el cotejo y la natalidad diaria. El mundo es el de la corrida.

### [lab/rendimiento.ts](lab/rendimiento.ts)

Identidad del digesto y perfil de CPU del paso, con el mismo régimen de `Store` que [lab/replica.ts](lab/replica.ts). El reloj del perfil es `process.cpuUsage`, no la pared.

```sh
npx tsx scripts/lab/rendimiento.ts digestos [--pasos 1200,2400]
npx tsx scripts/lab/rendimiento.ts instantanea [--seed 51926] [--params P] [--dias 6] --salida DIR
npx tsx scripts/lab/rendimiento.ts perfil --desde DIR [--pasos N]
```

`digestos` imprime JSON de las semillas de control 51926, 7 y 42. `instantanea` usa semilla 51926, las leyes candidatas y 6 días si no se indican; `--salida` es obligatorio y deja `world.sqlite` y `meta.json` solo si ese SQLite aún no existe. `perfil` copia esa base a un temporal, comprueba el digesto de `meta.json`, avanza (`--pasos` por defecto 1200) y borra la copia. Para perfil por función se antepone `node --cpu-prof --import tsx`. Otro subcomando es un error de uso.

### [lab/replica.ts](lab/replica.ts)

Una réplica determinista de N días. La guía extensa, incluidos el modo servidor y los instrumentos, está en [lab/README.md](lab/README.md). Siempre crea un `Store` temporal, lo guarda antes del primer tick y otra vez cada `persistencia.cadaTicks`, para medir las leyes de tecnología de producción.

```sh
npx tsx scripts/lab/replica.ts [--seed 51926] [--dias 1] [--params "a.b=1,c.d=2"] --salida DIR [--servidor si|no] [--instrumentos si|no] [--hilos N] [--gpu LISTA] [--orden natural|inverso|adversarial]
```

`--salida` es obligatorio. `--seed` por defecto es 51926. `--dias` por defecto es 1 (entero ≥ 1; un día son 2400 ticks). `--servidor` por defecto es `no`. `--instrumentos` por defecto es `si`. `--params` parte de los límites de `hostParams()`; los overrides prevalecen. Escribe `dia-NNN.json` y, al terminar, `replica.json` (semilla, params, sha, digesto del código, digesto del mundo y resumen). El SQLite temporal se borra. `--gobernador` está retirada. La lanza [lab/barrido.ts](lab/barrido.ts). [lab/observa-comunidades.ts](lab/observa-comunidades.ts) puede precargarse delante.

### [lab/reproduce-catalogue-caps.mts](lab/reproduce-catalogue-caps.mts)

Llena el catálogo tecnológico con una secuencia sintética de recetas distintas, la confirma con `store.save` y comprueba que al recargar el digesto coincide. Las definiciones no pretenden ser descubrimientos del mundo.

```sh
TMPDIR=/datos/tmp-atlas-lab npx tsx scripts/lab/reproduce-catalogue-caps.mts [--count 65537]
```

`--count` es un entero entre 1 y el máximo de recetas pendientes. Por defecto, 65537. Imprime un JSON con `status`, tiempos y el digesto. El SQLite es temporal y se borra. No abre `data/` ni el mundo público.

### [lab/reproducir.ts](lab/reproducir.ts)

Repite un tramo desde la misma entrada para ver si un fallo de invariante vuelve a ocurrir. Cada intento es un proceso hijo. El intervalo del resumen es el de Wilson al 95 %.

```sh
npx tsx scripts/lab/reproducir.ts (--semilla S | --respaldo COPIA.sqlite) --hasta-tick T [--intentos 50] [--hilos 1,8] [--params a.b=v] [--invariante ID]
```

Hace falta exactamente uno de `--semilla` o `--respaldo`. `--hasta-tick` es obligatorio. `--intentos` por defecto es 50 y `--hilos`, 1. El respaldo se lee con `VACUUM INTO` y no se escribe. Los temporales van bajo `/tmp/atlas-v23-0c/`. El JSON del resumen sale por stdout. `--help` imprime el uso. `--intento` es el hijo interno.

### [lab/resumen.ts](lab/resumen.ts)

Agrega un directorio de barrido: mediana, p10 y p90 por grupo de parámetros, comparación con el control y rotura de determinismo. Lo invoca [lab/barrido.ts](lab/barrido.ts) al final.

```sh
npx tsx scripts/lab/resumen.ts --entrada DIR [--control DIR] [--salida DIR]
```

Cada réplica es un subdirectorio con `replica.json` y `dia-NNN.json`, el contrato de [lab/replica.ts](lab/replica.ts). Sin `--control`, el grupo de params vacíos hace de control. Sin `--salida`, escribe `resumen.json` y `resumen.md` dentro de `--entrada`. El semáforo cubre las cuatro métricas con umbral en el criterio del barrido; el resto se compara y no se semaforiza. Un JSON corto va a stdout. Código 1 si el determinismo falla o algún grupo queda en rojo. `--help` no agrega.

### [lab/servir-demo.mts](lab/servir-demo.mts)

HTTP local de solo lectura para una cinta de demo sellada por [lab/exportar-demo.mts](lab/exportar-demo.mts): API `/api/cinta/*` y el cliente estático.

```sh
node --import tsx scripts/lab/servir-demo.mts DIRECTORIO_DE_DEMO [puerto=3130] [cliente=dist/client]
```

El puerto es un entero de 1 a 65535. El tercer argumento es el cliente ya compilado en el worktree. No escribe en el directorio de la demo. Sirve para [lab/observar-demo-archivo.mjs](lab/observar-demo-archivo.mjs). No publica un mundo.

### [lab/sonda-duenos.mts](lab/sonda-duenos.mts)

Enciende el motor de dueños y mide invariantes en la barrera: saldo de intentos, conservación, frente de vivos y leyes. Una línea JSON por día y al último tick.

```sh
node --import tsx scripts/lab/sonda-duenos.mts SEMILLA HILOS TICKS [duenos|rebalanceo|materiaGpu [TARJETA]]
```

Los tres primeros argumentos son enteros (semilla ≥ 0, hilos y ticks > 0). El escalón por defecto es `duenos`. `materiaGpu` con tarjeta exige un solo hilo. Régimen abierto, vía `paramsDeEncender`. Código 2 si alguna instantánea no pasa `assertWorld`. El mundo nace en memoria para esta sonda. Un fallo deja el mensaje con semilla, hilos y tick.

### [lab/sonda-intentos.mts](lab/sonda-intentos.mts)

Corre el mundo de encender en un hilo, sin el vigilante de invariantes, y cuenta lo que pasa por los buzones de `v23.intentos`: enviados por tipo y lo que el aplicador aplicó, devolvió, depositó, reenvió o descartó.

```sh
npx tsx scripts/lab/sonda-intentos.mts --semilla 7 --hasta intentos --dias 2 [--cada 2400]
```

`--cada` es de la sonda (por defecto un día). Semilla, días, hasta, régimen y params los lee el parser de [lab/encender.mts](lab/encender.mts); el avance es `stepWorld` en un hilo. JSONL por stdout. Solo mide. No abre el mundo público.

### [lab/sonda-obra.mts](lab/sonda-obra.mts)

Igual que la sonda de intentos, para la obra de piezas (`v23.obra`): estructuras con estado material, terminadas, pendientes, piezas, masa, depósitos y empedrados.

```sh
npx tsx scripts/lab/sonda-obra.mts --semilla 7 --hasta obra --dias 2 [--cada 600]
```

`--cada` por defecto es un día. Filas JSON por stdout: `inicio`, una por cada muestra y, al final, el recuento de acciones. Solo mide.

### [lab/sonda-tecnica.mts](lab/sonda-tecnica.mts)

Igual, para la técnica de lotes (`v23.tecnica`): personas con estado técnico, intentos, procesos, recetas, objetos por celda y masa a cuestas.

```sh
npx tsx scripts/lab/sonda-tecnica.mts --semilla 7 --hasta tecnica --dias 2 [--cada 600]
```

`--cada` por defecto es un día. JSONL por stdout. `SONDA_DETALLE` en el entorno añade una línea de texto por proceso en curso. Solo mide.

### [lab/t100-escala-procesos.mts](lab/t100-escala-procesos.mts)

Contrato T100 en dos procesos seguidos: uno escribe un mundo ancho y otro lo lee. Pensado para un scope con `MemoryMax=8GiB`, `MemorySwapMax=0` y `NODE_OPTIONS=--max-old-space-size=6144`. Semilla fija 51926. No borra ni pisa ficheros.

```sh
npx tsx scripts/lab/t100-escala-procesos.mts write SQLITE_NUEVO MANIFEST.json [CHUNKS]
npx tsx scripts/lab/t100-escala-procesos.mts read SQLITE MANIFEST.json
```

`write` exige que el SQLite y el manifiesto no existan. Sin el cuarto argumento escribe 8192 chunks; un entero menor sirve de humo y no puede pasar de 8192. `read` abre el SQLite en solo lectura y escribe `<manifiesto>.read.json` con `wx`. Compara digesto, geometría y el `-0` de tráfico. Los dos ficheros tienen que ser rutas distintas. El mundo es el de esos ficheros nuevos, no el público.

### [lab/v19-panel.mts](lab/v19-panel.mts)

Panel emparejado CTRL contra V19. Una invocación, un mundo aislado, un `Store` temporal que se borra al salir.

```sh
npx tsx scripts/lab/v19-panel.mts --arm CTRL|V19 --seed N --days D --out f.json [--hilos N] [--open-world]
```

`--arm`, `--seed`, `--days` y `--out` son obligatorios. Los días van de 1 a 365. Los hilos, de 1 a 512 (por defecto 1). Sin `--open-world` el brazo V19 aplica los campos de conducta, social, construcción, fauna y estación; CTRL usa los defaults. Con `--open-world` parte de los límites del anfitrión y CTRL apaga esos campos. Guarda una vez por día. Escribe el JSON en `--out` y lo imprime. El digesto del resultado es un prefijo de 16 hex. No toca el mundo público.

## `perf/`

Bancos de CPU, cinta y motor. La medida corre sobre una copia, un temporal bajo `TMPDIR` (fuera de `/tmp`) o un mundo sintético en memoria. El mundo público y `data/` quedan fuera de estas fichas. Los comandos de ejemplo fijan `TMPDIR=/datos/tmp-atlas-lab` en la torre; vale cualquier otro directorio que `TMPDIR` apunte fuera de `/tmp`.

### [perf/alterna.ts](perf/alterna.ts)

Base contra rama en el mismo proceso, por bloques alternados. Importa el árbol `--base` (un `git archive` del commit base, con `node_modules` enlazado y `src/world/index.ts`) y el árbol de esta corrida. Cada uno carga su copia de `--db` y avanza con el régimen de [lab/replica.ts](lab/replica.ts): `stepWorld` y `store.save` cada `persistencia.cadaTicks`. La CPU propia de cada bloque se atribuye a su árbol. Al final exige el mismo `digestoCanonico`.

```sh
TMPDIR=/datos/tmp-atlas-lab npx tsx scripts/perf/alterna.ts --base <árbol base> --db <world.sqlite> [--pasos 600] [--bloque 10] [--rama-primero] [--salida j.json]
```

`--base` y `--db` son obligatorios. `TMPDIR` tiene que existir y quedar fuera de `/tmp`. El original solo se lee: la copia (y `-wal`/`-shm`, si están) vive en un temporal que se borra al salir. Imprime el JSON. Con `--salida` lo escribe también. Código 1 si los digestos finales difieren. `--rama-primero` invierte el orden de carga.

### [perf/banco-arena-fauna.mts](perf/banco-arena-fauna.mts)

Paso en un hilo, sin motor de dueños, para el camino caliente de materia y fauna. Crea el mundo como [lab/encender.mts](lab/encender.mts) (mismos params, archivo de chunks y drenaje de diarios), avanza `--calentar` ticks sin medir y mide los `--medir` siguientes: CPU (user+system) y pared, con mediana y p90. Con `--perfil` graba un perfil V8 solo de la ventana medida. Al final imprime el digesto completo.

```sh
node --import tsx scripts/perf/banco-arena-fauna.mts --semilla 51926 --calentar 24000 --medir 2400 [--hasta intentos] [--n N] [--perfil salida.cpuprofile] [--salida resultado.json]
```

Por defecto: semilla 51926, calentar 0, medir 600, `--hasta intentos`. `--n` siembra con [lab/poblacion.mts](lab/poblacion.mts) en la zona `0,0,48,32`. El mundo nace en memoria. `--perfil` y `--salida` escriben esos ficheros. El perfil se lee con [perf/cpuprof.ts](perf/cpuprof.ts) `resumen`. No usa `CARTA_DATA_DIR`.

### [perf/banco-cinta-v36.mts](perf/banco-cinta-v36.mts)

Banco del hilo escritor de cinta a la escala del día 89 (922 chunks, 2190 mortales, 7310 animales, 1455 obras). Alimenta `EscritorCinta.registrar` con cortes de la forma de `vista.ts` y cierra L0 por inactividad como el hilo. Mide pared y CPU de `registrar`, heap, RSS, bytes CNT2 por nivel y una huella SHA-256 de los segmentos `.cnt`.

```sh
npx tsx scripts/perf/banco-cinta-v36.mts [--chunks 922] [--personas 2190] [--animales 7310] [--obras 1455] [--fotogramas 240] [--cambio 0.5] [--calentar 20] [--dir /tmp] [--salida informe.json] [--conservar]
```

El JSON va a stdout. Con `--salida`, también a ese fichero. La cinta nace en un temporal `banco-cinta-v36-*` bajo `--dir` (por defecto `/tmp`) y se borra al salir, salvo `--conservar`. Los cortes son sintéticos. El desglose por función se saca con `node --cpu-prof --import tsx` y [perf/cpuprof.ts](perf/cpuprof.ts) `resumen <perfil> --raiz registrar`. No abre el mundo público.

### [perf/banco-motor-servicio.mjs](perf/banco-motor-servicio.mjs)

Banco de torre sobre un release ya compilado y un respaldo sellado de laboratorio. Arranca `dist/server/server/main.js` de ese release en `127.0.0.1`, con el perfil de [systemd/torre/perfil-v24.sh](systemd/torre/perfil-v24.sh) y el de presentación (`v28`, o `v30` si `BANCO_PERFIL_PRESENTACION=v30`). Alterna los brazos `cpu16` y `dual16`. Mide salud, pasos, cinta y GPU de la ventana.

```sh
node scripts/perf/banco-motor-servicio.mjs RELEASE COPIA.sqlite SHA256 SALIDA [PASOS=200] [BLOQUES=2]
```

`SALIDA` es un directorio nuevo (modo `0700`). Pasos ≥ 20 y bloques ≥ 1. La copia tiene que estar sellada (sin permiso de escritura y sin `-wal`, `-shm` ni `-journal`) y su SHA-256 tiene que coincidir. Cada bloque copia ese fichero a un `CARTA_DATA_DIR` bajo `SALIDA`, con contraseña aleatoria, y borra el directorio de la corrida al cerrar el hijo. Escribe `<bloque>-<perfil>.json`, el log (modo `0600`) y `resumen.json`. `BANCO_CPU_SOLO=1` mide solo el brazo CPU hasta un guardado durable. `BANCO_CPU_PROF=1` guarda perfiles V8 en `SALIDA`. `BANCO_COMMIT` nombra un release exportado desde Git. El hijo va con `taskset` en las CPU 8–15 y 24–31, `ionice -c3` y `nice -n 16`. La copia original no se escribe.

### [perf/banco-motor-v23.mts](perf/banco-motor-v23.mts)

Banco del motor V23 con F2 repartida, por la entrada `stepWorld`, o modo de dueños con `crearMotor`. Cada combinación corre en un proceso hijo. Intercala las combinaciones y cierra con una tabla de medianas (`TABLA` o `TABLA_DUENOS`).

```sh
node --import tsx scripts/perf/banco-motor-v23.mts [--personas 40,400,4000] [--hilos 1,8,28] [--gpu no,si] [--adaptativo no,si] [--binarios <ruta>,<ruta>] [--repeticiones 1] [--pasos 120] [--calentar 30] [--semilla 51926] [--salida <json>]
node --import tsx scripts/perf/banco-motor-v23.mts --modo duenos --personas 400,4000 --hilos 8,28 --ajena 0,16 [--binario-ajeno <ruta>] [--hasta duenos|rebalanceo]
```

`--gpu si` exige `COMPUTE_NVRTC`. `--binarios` por defecto es este `node`; un enlace con otro nombre sirve para salir de la regla de ananicy. En modo dueños, `--ajena` lanza esa cuenta de procesos que queman CPU. `--uno` es el hijo interno. El mundo sale de `createWorld` en memoria. Una línea JSON por combinación en stdout, más la tabla. Con `--salida`, el arreglo de resultados. No abre `CARTA_DATA_DIR` ni el mundo público.

### [perf/banco-motor-v24.mts](perf/banco-motor-v24.mts)

Banco corto con el coordinador real. Lee un JSON de escenas y corre cada brazo en un proceso hijo, alternando el orden. El primer brazo es la referencia. `resumen.json` separa arranque, actividad y degradación CUDA. Cada JSONL guarda los tiempos brutos.

```sh
node --import tsx scripts/perf/banco-motor-v24.mts ESCENAS.json DIRECTORIO_NUEVO
```

`DIRECTORIO_NUEVO` se crea con modo `0700`. El JSON trae `hilos` o `brazos`, `repeticiones`, `escenas` (`semilla`, `siembra`, `n`, `zona`, `calentar`, `medir`) y, si se compara CUDA, `COMPUTE_NVRTC` en el entorno. Un `fixture` sustituye la siembra: `sqlite` (ruta relativa al JSON) y `sha256` de 64 hex; cada brazo carga una copia desechable (modo `0600`) y conserva los params salvo hilos y GPU. `perfilPaso`, `rebalanceo`, `repartoInicial`, `afinidad`, `rutaGpu`, `duenosPercepcionGpu` y `gruposPercepcionGpu` están en la cabecera del script. `CARTA_INDICE_UID=1`, `CARTA_CORTE_TRANSFERIBLE=1` y `CARTA_MATERIA_FISICA_SEPARADA=1` cambian el camino de varios dueños. Escribe `<id>.rN.<brazo>.jsonl` (modo `0600`, sin pisar) y `resumen.json` (`wx`, `0600`). `--medir` es el hijo interno. El fixture original no se escribe.

### [perf/banco-percepcion-v32-lotes.mts](perf/banco-percepcion-v32-lotes.mts)

Percepción por lotes V32, CPU contra GPU CUDA, en dos escalas sintéticas (1382 fauna / 313 personas y 6000 / 1500). Tras 5 pasos de mundo y 5 iteraciones de calentamiento, mide 30 repeticiones. Guarda mediana, media, KiB de PCIe y MiB de VRAM.

```sh
npx tsx scripts/perf/banco-percepcion-v32-lotes.mts <salida.json>
```

El argumento posicional es obligatorio. El mundo es `createWorld(51926)` con los params de [lab/encender.mts](lab/encender.mts) hasta `duenos`. Exige que `PercepcionGpu` abra el dispositivo. Imprime cada fila y escribe el JSON completo en `<salida.json>`. No usa `CARTA_DATA_DIR`.

### [perf/cinta-banco.mts](perf/cinta-banco.mts)

Rendimiento de la cinta en cuatro escenarios: `volumen`, `rafaga`, `entidades` y `vaciados`. Escribe cortes sintéticos de [perf/cinta-sintetica.mts](perf/cinta-sintetica.mts) y resume p50, p95, bytes y cadencia.

```sh
npx tsx scripts/perf/cinta-banco.mts <volumen|rafaga|entidades|vaciados> <directorio> [--bytes N] [--hz N] [--segundos N] [--muestras N]
```

`--bytes` no puede pasar de `CINTA.topeBytes` (en `volumen` ese es el defecto; en el resto, 2e9). `--hz` por defecto 300, `--segundos` 60, `--muestras` 30 en `entidades` y 1000 en el resto. El temporal `banco-cinta-*` se crea bajo `<directorio>` si hay espacio libre (más `RESERVA_DISCO`) y se borra al salir. El JSON de cada escenario va a stdout; el arranque, a stderr. No abre una cinta de producción.

### [perf/cinta-durabilidad.mts](perf/cinta-durabilidad.mts)

Durabilidad de la cinta: restauración con [respaldo-cinta.sh](respaldo-cinta.sh) (enlaces duros, 200 fotogramas de L1) y recuperación tras `SIGKILL`. Comprueba cuarentena vacía en «mitad de bloque», «bloque sincronizado» y «catálogo podado».

```sh
npx tsx scripts/perf/cinta-durabilidad.mts probar <directorio temporal>
```

`probar` y el directorio son obligatorios. `--hijo` es el proceso interno que muere en el punto de escritura. Imprime un JSON con `restauracion` y `caidas`. La cinta de la prueba sale de [perf/cinta-sintetica.mts](perf/cinta-sintetica.mts) bajo ese directorio y se borra al salir. La verificación llama a `bash scripts/respaldo-cinta.sh --verificar`. No toca la cinta pública.

### [perf/cinta-sintetica.mts](perf/cinta-sintetica.mts)

Utilidades del banco de cinta. No tiene CLI. Lo importan [perf/cinta-banco.mts](perf/cinta-banco.mts) y [perf/cinta-durabilidad.mts](perf/cinta-durabilidad.mts).

Exporta `azarCinta(semilla=7)`, `natural`, `directorioBanco(base, bytes, prefijo)` y `escenaCinta(personas, fauna, lado)`. `directorioBanco` crea el directorio base, exige espacio libre y devuelve un `mkdtemp`. `escenaCinta` arma cortes deterministas de personas, fauna y teselas. No abre un mundo guardado.

### [perf/cinta-verificar.mts](perf/cinta-verificar.mts)

Abre un catálogo de cinta fuera de servicio, en solo lectura, y vuelca su cuarentena en JSON.

```sh
npx tsx scripts/perf/cinta-verificar.mts --verificar <directorio>
```

Hacen falta exactamente esos dos argumentos, y el directorio tiene que contener el índice de cinta. Imprime `{ cuarentena }`. Código 2 si la cuarentena no está vacía. Cierra la base al salir. No escribe en la cinta.

### [perf/cpuprof.ts](perf/cpuprof.ts)

Resumen de un perfil V8 (`node --cpu-prof`) por función, en ms de CPU por paso simulado. `resumen` cuenta solo las muestras dentro de `--raiz` (por defecto `stepWorld`; `save` para el guardado) y da CPU inclusiva, propia y las tres llamadoras que más aportan. `comparar` estima el exponente de escala entre dos resúmenes de distinta población.

```sh
npx tsx scripts/perf/cpuprof.ts resumen <perfil.cpuprofile> --pasos N [--raiz stepWorld] [--poblacion N] [--mapas dir] [--top 60] [--salida json]
npx tsx scripts/perf/cpuprof.ts comparar <chico.json> <grande.json> [--top 60]
```

`--pasos` es obligatorio en `resumen` y tiene que ser un entero positivo. `--top` por defecto es 60. Los mapas de fuente salen de la caché de tsx (`--mapas`, o `$TMPDIR/tsx-<uid>/`). La tabla va a stdout. Con `--salida`, el JSON del resumen. `comparar` exige el campo `poblacion` en los dos JSON. No escribe en un mundo.

### [perf/escalado.sh](perf/escalado.sh)

Cómo escala el paso con la población. Para el mundo chico y el grande, a la vez, corre [perf/fases.ts](perf/fases.ts) sin perfilador y otra vez bajo `node --cpu-prof`. Luego resume cada perfil con [perf/cpuprof.ts](perf/cpuprof.ts) y compara los dos.

```sh
TMPDIR=/datos/tmp-atlas-lab bash scripts/perf/escalado.sh <salida> <chico.sqlite> <grande.sqlite> [pasosFases=600] [pasosPerfil=300]
```

Los tres primeros argumentos son obligatorios. `TMPDIR` tiene que quedar fuera de `/tmp` (código 2 si no). Si junto a la base hay un `meta.json` con `digesto`, se lo pasa a `fases.ts --digesto`. Escribe, por mundo, `fases.json`, `fases.log`, el perfil, `resumen.json`, `resumen.txt` y `resumen-save.txt`, más `comparacion.txt`. Imprime el resumen de fases y las tres primeras líneas de la comparación. Las bases solo se leen, a través de `fases.ts`.

### [perf/fases.ts](perf/fases.ts)

CPU propia por fase de `stepWorld` sobre un mundo guardado. Copia la base a un temporal bajo `$TMPDIR`, la carga con el `Store` del proyecto y avanza con el régimen de [lab/replica.ts](lab/replica.ts): `stepWorld` y `store.save` cada `persistencia.cadaTicks`. El reloj es `process.cpuUsage`. Cada bloque de 100 pasos incluye una carga fija de referencia; `pasoNormalizado` es la CPU del paso partida por la de esa referencia.

```sh
TMPDIR=/datos/tmp-atlas-lab npx tsx scripts/perf/fases.ts --db <world.sqlite> [--pasos 600] [--salida <json>] [--digesto <hex>] [--sin-digesto]
```

`--db` es obligatorio y tiene que existir. `TMPDIR` queda fuera de `/tmp`. Copia también `-wal` y `-shm` si están. El original no se escribe. El temporal se borra al salir. Imprime el JSON (población, CPU por paso, guardado, fases, bloques y digestos). Con `--digesto`, el digesto inicial tiene que coincidir. Con `--salida`, escribe el mismo JSON. Para el perfil por función: `node --cpu-prof --cpu-prof-dir D --import tsx` y luego [perf/cpuprof.ts](perf/cpuprof.ts).

### [perf/generar-escenas.ts](perf/generar-escenas.ts)

Escenas naturales de laboratorio con el mismo bucle que [lab/replica.ts](lab/replica.ts), en modo de leyes y sin instrumentos. Lee solo los params de un SQLite de laboratorio (la semilla tiene que coincidir), crea un mundo nuevo y, al cruzar cada umbral de población en un guardado regular, publica una copia con `VACUUM INTO`.

```sh
npx tsx scripts/perf/generar-escenas.ts [--seed 8101] --params-db <laboratorio.sqlite> [--umbrales 700,2000] --salida <dir-propio> [--max-dias 60]
```

`--params-db` y `--salida` son obligatorios. Los umbrales son enteros crecientes. Semilla de 0 a 2³²−1. La fuente y la salida tienen que caer dentro de la raíz de laboratorio (`ATLAS_LAB_ROOT`, o `/datos/tmp-atlas-lab` si existe, o un `atlas-lab` bajo el temporal) y la salida no puede ser el directorio de la fuente. La fuente se abre en solo lectura. Escribe `ejecucion.json`, `manifiesto.json` y, por umbral, `n<N>.sqlite` más `n<N>.json` (modo `0600`, sin pisar). El directorio de salida queda en `0700`. El SQLite de trabajo queda conservado bajo la raíz de laboratorio. Código 1 si no se alcanzan todos los umbrales o el uso es incorrecto. También exporta `generateNaturalScenes`, `parseGenerationArgs`, `readLabParams` y `labRoot`.

### [perf/identidad.ts](perf/identidad.ts)

Control de identidad del sprint noche-perf2. Cada caso corre dos veces, con la misma semilla, un hilo y sin tarjeta, en el régimen de [lab/replica.ts](lab/replica.ts) (`digestosControl`: `Store` temporal guardado antes del primer paso). Compara los dos `digestoCanonico`.

```sh
TMPDIR=/datos/tmp-atlas-lab npx tsx scripts/perf/identidad.ts <d51926|s7|s42> [--salida j.json]
```

`d51926` usa params históricos y cortes 1200 y 2400. `s7` y `s42` usan las leyes de la etapa 1 y cortes 1200…4800. `TMPDIR` queda fuera de `/tmp`. Imprime el JSON con `identico`. Con `--salida`, lo escribe. Código 1 si las dos corridas difieren. El mundo de población alta se controla con [perf/fases.ts](perf/fases.ts).

### [perf/instantaneas.ts](perf/instantaneas.ts)

Mundos de prueba para medir cómo escala el paso con la población. Una corrida con el régimen de [lab/replica.ts](lab/replica.ts). Al llegar a cada día pedido deja una copia consistente (`VACUUM INTO`) y su `meta.json`.

```sh
TMPDIR=/datos/tmp-atlas-lab npx tsx scripts/perf/instantaneas.ts --seed S --dias 6,9,12 --salida DIR [--params P]
```

`--seed` es un entero y `--salida` es obligatorio. `--dias` admite fracciones si el tick resultante es entero (12.25 = tick 29400). Si se omite `--dias`, el corte es el día 6. Si se omite `--params`, usa las leyes candidatas del paquete de natalidad. `TMPDIR` queda fuera de `/tmp`. El `Store` de la corrida es temporal y se borra. En `DIR/dNN/` escribe `world.sqlite` y `meta.json` (semilla, params, tick, población, digesto). El progreso va a stderr. [perf/fases.ts](perf/fases.ts) puede exigir ese digesto con `--digesto`.

### [perf/paso-servidor.ts](perf/paso-servidor.ts)

Paso del servidor (`createApp`, el mismo `stepOnce` que producción) con reloj real: duración y mundo que deja. `--db` trabaja sobre una copia y aplica `deploymentParams` encima de la instantánea. `--seed` crea un mundo nuevo con la receta de producción. `--gestos K` manda un `plant` HTTP cada K pasos. `--planificado` usa el planificador real (`tickMs` 100). `--cada` toma `digestoCanonico` fuera de la medida; al final también el de `store.load()`.

```sh
TMPDIR=/datos/tmp-atlas-lab npx tsx scripts/perf/paso-servidor.ts (--db <world.sqlite> | --seed S) [--pasos 600] [--gestos K] [--cada 100] [--planificado] [--salida j.json]
```

Hace falta exactamente uno de `--db` o `--seed`. `--planificado` y `--gestos` no van juntos. `TMPDIR` queda fuera de `/tmp`. La copia (modo `0600`) y el `Store` nuevo viven en un temporal que se borra al salir. El servidor, si hay gestos, escucha en `127.0.0.1` con la contraseña fija del banco. Durante `createApp` el generador de `randomBytes` queda fijado para que dos procesos partan del mismo suceso de pausa. Imprime el JSON. Con `--salida`, lo escribe. El original de `--db` solo se lee.

### [perf/reserva-paso.ts](perf/reserva-paso.ts)

Coste de reservar la vuelta atrás de un paso: `cloneWorld` (`motor.clonPorPaso=true`) frente a `puntoDeRestauracion` (`motor.clonPorPaso=false`). Dos copias del mismo mundo avanzan a la par, por bloques alternados, con la receta de `stepOnce` y `deploymentParams`. Al final exige el mismo digesto. Después, el microbench mide clonar, tomar el punto, restaurarlo y copiar teselas, con CPU propia. Con `--expose-gc` cada operación empieza con el montón recogido.

```sh
TMPDIR=/datos/tmp-atlas-lab NODE_OPTIONS=--expose-gc npx tsx scripts/perf/reserva-paso.ts --db <world.sqlite> [--micro 30] [--pasos 200] [--bloque 10] [--salida j.json]
```

`--db` es obligatorio. `TMPDIR` queda fuera de `/tmp`. Cada mundo se carga de su copia; el original no se escribe. Los temporales se borran al salir. Imprime el JSON. Con `--salida`, lo escribe. Código 1 si los digestos difieren.

### [perf/retencion-publico.ts](perf/retencion-publico.ts)

Retención del archivo de recibos sobre una copia: coste de carga y de guardados, poda, tamaño y digestos. Régimen de `main.ts`: `load`, primer `save`, `deploymentParams` encima de la instantánea, y `stepWorld` más `save` cada `persistencia.cadaTicks`. `--sesion-antes K` llama a `addSession` antes del guardado K del bucle.

```sh
TMPDIR=/datos/tmp-atlas-lab nice -n 10 npx tsx scripts/perf/retencion-publico.ts --db <copia.sqlite> [--pasos 1200] [--sesion-antes K]… [--conservar <ruta>] [--salida json]
```

`--db` es obligatorio. `TMPDIR` queda fuera de `/tmp`. Copia la base (y `-wal`/`-shm`) a un temporal. El original no se escribe. Una fila JSON por guardado en stdout, más el resumen final. Con `--salida`, el informe completo. `--conservar` mueve el `world.sqlite` de trabajo a esa ruta antes de borrar el temporal; si no se pide, el temporal desaparece.

### [perf/sello-sqlite.ts](perf/sello-sqlite.ts)

Qué operaciones mueven el sello con el que el `Store` decide si reverifica todo el archivo: `PRAGMA data_version` y `total_changes()`. Prueba, sobre una base de juguete, una lectura propia, un `addSession`, un `ROLLBACK`, un `VACUUM INTO` de solo lectura, un `quick_check`, checkpoints propios y ajenos, y un `DELETE` de sesión desde otro proceso.

```sh
TMPDIR=/datos/tmp-atlas-lab npx tsx scripts/perf/sello-sqlite.ts
```

No admite argumentos. `TMPDIR` queda fuera de `/tmp`. Exige el binario `sqlite3`, el mismo de [respaldo.sh](respaldo.sh). Imprime una tabla. El temporal se borra al salir. No abre un mundo de la carta.

### [perf/terrain-field.ts](perf/terrain-field.ts)

Horneado de 2000 celdas sintéticas de 16×16: el camino legado frente a `classifyTerrainPixel` de `src/client/terrain-field.ts`. Calienta los dos caminos y alterna el orden en 9 pasadas. El mínimo de cada serie estima el coste propio. Falla si el camino nuevo supera 1,5× el legado.

```sh
npx tsx scripts/perf/terrain-field.ts
```

No tiene flags. Una línea en stdout (`legacy`, `field`, `ratio`). No lee ni escribe ficheros.

### [perf/trayectoria-punto.ts](perf/trayectoria-punto.ts)

Dos servidores reales (`createApp`, `stepOnce` manual, `Store` en disco temporal) generan el mismo mundo nuevo con la receta de producción y avanzan a la par. Solo cambia `motor.clonPorPaso`. Compara `digestoCanonico` con esa clave igualada y, al final, lo durable de `store.load()`. La CPU de cada `stepOnce` se atribuye a su servidor.

```sh
TMPDIR=/datos/tmp-atlas-lab npx tsx scripts/perf/trayectoria-punto.ts --seed S [--cortes 2400,4800] [--cada 600] [--salida j.json]
```

`--seed` es obligatorio. Cortes por defecto `2400,4800` y `--cada` 600. `TMPDIR` queda fuera de `/tmp`. El temporal se borra al salir. El progreso va a stderr. Imprime el JSON. Con `--salida`, lo escribe. Código 1 si el mundo o lo durable divergen. No abre una base previa.

### [perf/verificar.sh](perf/verificar.sh)

Verificación de una optimización: reproducibilidad en un hilo y CPU propia base/rama, en paralelo. Lanza [perf/identidad.ts](perf/identidad.ts) (`d51926`, `s7`, `s42`) y [perf/alterna.ts](perf/alterna.ts) sobre el mundo alto y el bajo.

```sh
BASE=/datos/tmp-atlas-lab/perf2-base TMPDIR=/datos/tmp-atlas-lab bash scripts/perf/verificar.sh <salida> [mundo-alto.sqlite] [mundo-bajo.sqlite] [pasos]
```

`<salida>` y la variable `BASE` son obligatorios. Pasos por defecto, 600. `TMPDIR` por defecto es `/datos/tmp-atlas-lab` y no puede ser `/tmp` (código 2). Los mundos por defecto son copias de laboratorio: `/datos/tmp-atlas-lab/perfil/psinagua3-d12.sqlite` y `/datos/tmp-atlas-lab/perfil-perf2/s51926-d6/world.sqlite`. Escribe `id-*.json`, `id-*.log`, `alterna-alto.json`, `alterna-bajo.json` y sus logs. Imprime el veredicto. El código de salida cuenta los fallos. `alterna.ts` no escribe las bases de origen.

## `ws-wan/`

Banco del WebSocket a través de un enlace limitado (ancho de banda y retardo). Cada instancia es propia, en `127.0.0.1`, con mundo y contraseña de esa corrida. El servidor público, su mundo y su contraseña quedan fuera. Las salidas por defecto bajo `/datos/tmp-atlas-lab/…` son de la torre; `TMPDIR` y `CARTA_DATA_DIR` eligen otro directorio.

### [ws-wan/antes-despues.sh](ws-wan/antes-despues.sh)

Antes y después a la vez, con la misma carga de la torre. Cada lado es un `git archive` del commit: el cliente real de ese commit vía [ws-wan/cliente-real.ts](ws-wan/cliente-real.ts), y Chromium con el `dist/client` de ese commit vía [ws-wan/navegador.ts](ws-wan/navegador.ts). El arnés de medición (banco, escenario, clientes, enlace y navegador) se toma del commit `--despues`.

```sh
bash scripts/ws-wan/antes-despues.sh [--antes d88699d] [--despues HEAD] [--salida DIR] [--mundo world.sqlite] [--duracion 90] [--sin-navegador]
```

Por defecto, `--salida` es `/datos/tmp-atlas-lab/wsfix-ad` y `--mundo` es `/datos/tmp-atlas-lab/wsfix/mundo/world.sqlite`. Esas rutas, y la salida, no pueden caer en el árbol ni en los mundos del servidor público (código 2). Copia el SQLite, construye el cliente en el archivo (`npx vite build`, log en la salida) y levanta [ws-wan/servidor.ts](ws-wan/servidor.ts) con `CARTA_DATA_DIR` de ese lado y una contraseña desechable común. Corre los lotes `ancho`, `bajo`, `observador` y `estancamiento` con `--cliente real`. Sin `--sin-navegador`, añade seis pantallas de Playwright. Escribe `tabla-antes-despues.md` con [ws-wan/comparar.py](ws-wan/comparar.py) y, si hubo navegador, `tabla-navegador.md` con [ws-wan/comparar-navegador.py](ws-wan/comparar-navegador.py). Al salir mata las dos instancias. `TMPDIR` por defecto es `/datos/tmp-atlas-lab`.

### [ws-wan/banco.ts](ws-wan/banco.ts)

Corre escenarios (ancho de banda × retardo × cámara × modo) de un cliente a través de un `Enlace`, contra la instancia que ya levantó [ws-wan/servidor.ts](ws-wan/servidor.ts). Une la mirada del cliente, la telemetría JSONL del servidor y el Send-Q del kernel (`ss`). Un proceso hijo por escenario ([ws-wan/escenario.ts](ws-wan/escenario.ts)).

```sh
npx tsx scripts/ws-wan/banco.ts --servidor <json de servidor.ts> [--servidor-deflate <json>] --escenarios <lotes> [--duracion 120] [--paralelo 3] [--salida <dir>] [--cliente real|emulado] [--estancar 30@12]
```

`--servidor` es obligatorio: el fichero con la línea JSON de `servidor.ts`. Lotes: `humo` (defecto), `humo2`, `ancho`, `camaras`, `observador`, `bajo`, `estancamiento`, `deflate` y `latencia`, separados por comas. `deflate` exige `--servidor-deflate`. `--cliente real` (defecto) usa [ws-wan/cliente-real.ts](ws-wan/cliente-real.ts); `emulado`, [ws-wan/cliente.ts](ws-wan/cliente.ts). `--estancar 30@12` manda `SIGSTOP` al servidor a los 30 s y `SIGCONT` a los 12 s. `--salida` por defecto es `/datos/tmp-atlas-lab/wsfix/banco`. Escribe ahí `<etiqueta>.json` (vía el escenario) y `tabla-<lotes>.md`, e imprime la tabla. No levanta el mundo: habla con el servidor que ya corre.

### [ws-wan/cliente-real.ts](ws-wan/cliente-real.ts)

Cliente real de `src/client/connection.ts`, sin modificarlo, sobre el navegador mínimo de [ws-wan/navegador-node.ts](ws-wan/navegador-node.ts). No tiene CLI. [ws-wan/escenario.ts](ws-wan/escenario.ts) importa `ClienteReal` cuando el banco pide `--cliente real`.

Tras el primer mundo informa una cámara del tamaño de la pantalla centrada en S (`setViewport`, debounce de 150 ms). `suscribirMs` es el modo observador. Las reconexiones se cuentan como GET `/api/world` menos uno. Un silencio de 8 s es el paso a `offline` sin cierre de socket ni GET fallido justo antes. Un proceso es una página. No abre un `Store`.

### [ws-wan/cliente.ts](ws-wan/cliente.ts)

Cliente sin navegador que repite la máquina de estados y los temporizadores de `src/client/connection.ts`: GET `/api/world` (aborta a los 10 s), `/ws`, silencio de 8 s y reintentos de 1 s a 30 s. El viewport se envía 150 ms después del primer mundo. No tiene CLI. [ws-wan/escenario.ts](ws-wan/escenario.ts) importa `Cliente` para `--cliente emulado`.

Registra transiciones, mensajes, GET y puertos locales. `resumen()` devuelve las cifras del escenario. Habla con el servidor a través de [ws-wan/enlace.ts](ws-wan/enlace.ts). No escribe ficheros.

### [ws-wan/comparar-navegador.py](ws-wan/comparar-navegador.py)

Tabla de lo que muestra el navegador real. Lee los `nav-*.json` de dos directorios de [ws-wan/navegador.ts](ws-wan/navegador.ts) y empareja por etiqueta.

```sh
python3 scripts/ws-wan/comparar-navegador.py <dir antes> <dir después>
```

Los dos directorios son obligatorios. Imprime una tabla Markdown (live, «Sin conexión», «Conectando», WS abiertos, states/s, state KiB p50, enlace y GET `/api/world`). No escribe ficheros.

### [ws-wan/comparar.py](ws-wan/comparar.py)

Tabla antes/después del banco. Lee los `*.json` de dos directorios de [ws-wan/banco.ts](ws-wan/banco.ts). La misma etiqueta es el mismo ancho, retardo, cámara y modo.

```sh
python3 scripts/ws-wan/comparar.py <dir antes> <dir después> [etiquetas en orden...]
```

Sin etiquetas, ordena la unión de los dos directorios. Imprime live, silencios/reconexiones, states/s, edad del `state`, descartados, cortes, Send-Q, Mbit/s del enlace y GET `/api/world`. No escribe ficheros. Lo llama [ws-wan/antes-despues.sh](ws-wan/antes-despues.sh).

### [ws-wan/coste-deflate.ts](ws-wan/coste-deflate.ts)

CPU de comprimir un `state` con deflate crudo (como permessage-deflate), por nivel, sobre el mundo de `CARTA_DATA_DIR`. Cámaras móvil 23×38, escritorio 66×37 y máximo 96×64, centradas en S. Niveles 1, 3 y el de defecto de zlib. Veinte repeticiones por nivel.

```sh
CARTA_DATA_DIR=<copia> npx tsx scripts/ws-wan/coste-deflate.ts
```

No admite flags. Abre `<CARTA_DATA_DIR>/world.sqlite`, proyecta y cierra el `Store`. Esa variable tiene que apuntar a una copia del banco. Imprime KiB, razón, pared y CPU. No escribe otro fichero.

### [ws-wan/enlace.ts](ws-wan/enlace.ts)

Proxy TCP que emula un enlace WAN: un cuello de botella FIFO compartido por todas las conexiones del mismo `Enlace`, más un retardo de propagación en cada sentido. Cuando la cola supera `colaBytes`, deja de leer del servidor: la contrapresión llega al búfer del kernel y luego a `bufferedAmount`. No tiene CLI. Lo importan [ws-wan/escenario.ts](ws-wan/escenario.ts) y [ws-wan/navegador.ts](ws-wan/navegador.ts).

`Enlace.abrir()` escucha en `127.0.0.1` con puerto efímero y conecta al destino. `cerrar()` cierra ese servidor. `bajadaBps` y `subidaBps` se pueden cambiar en marcha para lo que se encole después. No abre un mundo.

### [ws-wan/escenario.ts](ws-wan/escenario.ts)

Un escenario del banco en su propio proceso. Lo lanza [ws-wan/banco.ts](ws-wan/banco.ts). Une el cliente (real o emulado), la telemetría JSONL de [ws-wan/servidor.ts](ws-wan/servidor.ts) y el Send-Q (`ss`).

```sh
npx tsx scripts/ws-wan/escenario.ts '<json: {servidor, escenario, duracionS, salida, cliente}>'
```

El único argumento es ese JSON. `cliente` es `real` o `emulado`. El enlace queda en `127.0.0.1`; sin `mbps` usa 10 000 Mbit/s de bajada, y la subida es un cuarto. La cola del cuello es 256 KiB. Cámaras exportadas en `CAMARAS`: `sin-camara`, `movil` 23×38, `portatil` 49×27, `escritorio` 66×37, `maximo` 96×64. Escribe `<salida>/<etiqueta>.json` e imprime el mismo objeto. Código 0 al terminar. No crea el mundo.

### [ws-wan/navegador-node.ts](ws-wan/navegador-node.ts)

Lo mínimo del navegador que usa `src/client/connection.ts` (`location`, `window`, `WebSocket`, `fetch`) sobre Node. No tiene CLI. [ws-wan/cliente-real.ts](ws-wan/cliente-real.ts) importa `instalarNavegador`.

El `WebSocket` ofrece permessage-deflate, manda Host, Origin y Cookie de la página y entrega texto marco a marco. `fetch` resuelve rutas relativas, pide `gzip` y `deflate`, descomprime, pone Origin fuera del GET y aborta de verdad con `signal`. Un proceso es una página. Para varias a la vez, [ws-wan/banco.ts](ws-wan/banco.ts) lanza un proceso por escenario. No escribe ficheros.

### [ws-wan/navegador.ts](ws-wan/navegador.ts)

Cliente real ya compilado (`dist/client`, Chromium de Playwright) contra la instancia propia, a través de un [ws-wan/enlace.ts](ws-wan/enlace.ts). Chromium resuelve `atlas-wan.test` al puerto del enlace. Mide cuánto tiempo el aviso de conexión dice «Sin conexión».

```sh
npx tsx scripts/ws-wan/navegador.ts --servidor <json> [--mbps lan] [--retardo 90] [--pantalla 1920x969] [--movil] [--duracion 90] [--salida <dir>]
```

`--servidor` es la línea JSON de [ws-wan/servidor.ts](ws-wan/servidor.ts). `lan` no limita el ancho y usa 1 ms de retardo; un número en Mbit/s usa 90 ms si no se pasa `--retardo`. `--salida` por defecto es `/datos/tmp-atlas-lab/wsfix/navegador`. Escribe `nav-<mbps>M-<ancho>x<alto>[-movil].json` e imprime un resumen. La cookie de sesión se inyecta en esa página. No modifica el mundo del servidor.

### [ws-wan/servidor.ts](ws-wan/servidor.ts)

Una instancia propia del servidor (`createApp`, reloj real, `tickMs` 100, `deploymentParams(hostParams())`) sobre un mundo en `CARTA_DATA_DIR`. Envuelve `bufferedAmount`, `send` y `terminate` del prototipo de `ws` para registrar, sin editar `src/server/app.ts`, cada `send`, cada descarte por `bufferedAmount` > 256 KiB, cada `terminate` y, cada segundo, el flujo de contrapresión. El `peer` es el puerto remoto del socket.

```sh
CARTA_DATA_DIR=/datos/tmp-atlas-lab/wsfix/mundo CARTA_PASSWORD=<desechable> npx tsx scripts/ws-wan/servidor.ts [--poblacion 30..60] [--deflate|--sin-deflate] [--port N]
```

`CARTA_DATA_DIR` y `CARTA_PASSWORD` son obligatorios. El directorio no puede ser el del servidor público ni el árbol del repositorio. Crea ese directorio y crece el mundo hasta el rango de habitantes (por defecto 30..60). Sin flag de compresión, negocia la de producción. `--deflate` comprime todo. `--sin-deflate` no negocia. `--port` por defecto es 0. Cuando está listo imprime una línea JSON (`port`, `origin`, `host`, `cookie`, `people`, `tick`, ruta de telemetría). La telemetría es un JSONL `telemetria-<modo>-<pid>.jsonl` dentro de `CARTA_DATA_DIR`. El proceso sigue en marcha hasta que lo cierran. La contraseña es la de esa corrida.

### [ws-wan/tamanos.ts](ws-wan/tamanos.ts)

Tamaño de un `state` por cámara, en UTF-8 y comprimido con deflate crudo, sobre el mundo de `CARTA_DATA_DIR`. Cámaras: sin cámara (40×28 en 0,0), móvil 23×38, portátil 49×27, escritorio 66×37, 2K 86×51 y máximo 96×64, centradas en S salvo la primera.

```sh
CARTA_DATA_DIR=<copia> npx tsx scripts/ws-wan/tamanos.ts
```

No admite flags. Abre `<CARTA_DATA_DIR>/world.sqlite`, imprime una tabla Markdown (state, deflate, teselas, personas, tecnología y resto) y cierra el `Store`. Esa variable tiene que apuntar a una copia del banco. No escribe otro fichero.

## `systemd/`

Unidades de usuario, fragmentos `[Service]` y lanzadores del servidor público y de sus respaldos. Lo que está publicado (commit servido, mundo, cinta y vuelta atrás) sigue solo en [docs/ESTADO.md](../docs/ESTADO.md). La unidad en marcha es la copia de `~/.config/systemd/user`, no este árbol: el fichero versionado cambia el servicio cuando el procedimiento de publicación lo copia y recarga. Un ensayo usa un `CARTA_DATA_DIR` temporal. `data/`, los mundos de `AtlasParaIsa-anexo/mundos/` y `~/.local/bin/atlas-servidor*` quedan fuera de ese ensayo. Ninguna unidad edita la carta (S e I, recuerdos). El árbol `/datos/workspaces/personal/AtlasParaIsa` de los ejemplos es el de la torre: el directorio de trabajo y `CARTA_DATA_DIR` salen de esa instalación y de `runtime.env`.

**Raíz.** Respaldo horario y servidor atados al árbol `/datos/workspaces/personal/AtlasParaIsa` y a `~/.config/atlas-para-isa/runtime.env`.

### [systemd/atlas-respaldo.service](systemd/atlas-respaldo.service)

Unidad de usuario de un solo disparo. Ejecuta [respaldo.sh](respaldo.sh) con directorio de trabajo `/datos/workspaces/personal/AtlasParaIsa`. Carga `EnvironmentFile=%h/.config/atlas-para-isa/runtime.env`. `Nice=10`, clase de E/S `best-effort`, prioridad 7. No trae `[Install]`: la dispara [systemd/atlas-respaldo.timer](systemd/atlas-respaldo.timer).

```sh
cp scripts/systemd/atlas-respaldo.service scripts/systemd/atlas-respaldo.timer ~/.config/systemd/user/
systemctl --user daemon-reload
systemctl --user start atlas-respaldo.service
journalctl --user -u atlas-respaldo.service -n 20
```

Sin `runtime.env` la unidad falla. `CARTA_DATA_DIR` absoluto y `DEST` salen de ese archivo, el mismo que carga [systemd/atlas-servidor.service](systemd/atlas-servidor.service), así la copia es la del mundo servido. [respaldo.sh](respaldo.sh) abre el sqlite en solo lectura, verifica `quick_check` y comprime. Esta unidad es el respaldo horario de ese árbol. El respaldo anterior a una publicación en la torre es `atlas-respaldo-publico.service`.

### [systemd/atlas-respaldo.timer](systemd/atlas-respaldo.timer)

Temporizador de [systemd/atlas-respaldo.service](systemd/atlas-respaldo.service). `OnCalendar=hourly`, `Persistent=true`, `RandomizedDelaySec=120`. `WantedBy=timers.target`.

```sh
systemctl --user enable --now atlas-respaldo.timer
systemctl --user status atlas-respaldo.timer
```

La instalación copia los dos ficheros a `~/.config/systemd/user` (el comentario del servicio lo deja por escrito). Activar el temporizador dispara el respaldo de lectura sobre el mundo de `runtime.env`. Un ensayo del script va con `DB` o `CARTA_DATA_DIR` de una copia, fuera de este temporizador.

### [systemd/atlas-servidor.service](systemd/atlas-servidor.service)

Unidad de usuario del servidor público. `ExecStart=%h/.local/bin/atlas-servidor`, directorio de trabajo `/datos/workspaces/personal/AtlasParaIsa`, `NODE_ENV=production` y el mismo `runtime.env` que el respaldo horario. `Restart=always`, `RestartSec=5`, parada con `SIGINT` y `TimeoutStopSec=60`. `WantedBy=default.target`.

```sh
systemctl --user daemon-reload
systemctl --user enable --now atlas-servidor.service
journalctl --user -u atlas-servidor -f
```

El binario de `~/.local/bin/atlas-servidor` no se reescribe desde el repositorio. Hace falta `loginctl enable-linger` del usuario para arrancar sin sesión. El servicio sirve `dist/client` en caliente desde ese árbol: la compilación de una candidata ocurre con la unidad detenida, en el worktree de publicación, nunca con `npm run build` sobre el árbol principal mientras esta unidad está en marcha. Una segunda copia en tmux pelea el puerto y el mismo mundo. El commit servido está en [docs/ESTADO.md](../docs/ESTADO.md).

**`atlas-servidor.service.d/`.** Fragmento que systemd fusiona encima de `atlas-servidor.service`.

### [systemd/atlas-servidor.service.d/crecimiento.conf](systemd/atlas-servidor.service.d/crecimiento.conf)

Fragmento `[Service]` de la unidad de usuario, sin root. Fija `CPUWeight=10000` frente al laboratorio y a la terminal (`app.slice`). No define `ExecStart` ni `[Install]`.

```sh
mkdir -p ~/.config/systemd/user/atlas-servidor.service.d
cp scripts/systemd/atlas-servidor.service.d/crecimiento.conf ~/.config/systemd/user/atlas-servidor.service.d/
systemctl --user daemon-reload
```

El peso entra en el siguiente arranque de `atlas-servidor.service`. Reiniciar esa unidad corta el servidor público; entra en el procedimiento de publicación, con el respaldo previo ya verificado. El fichero del repositorio solo aplica cuando está copiado en el directorio `.d` de la configuración de usuario.

**`portatil/`.** Servidor, puente TCP y respaldo horario para la escucha en `100.64.0.2`.

### [systemd/portatil/atlas-publico.prioridad.conf](systemd/portatil/atlas-publico.prioridad.conf)

Fragmento `[Service]` del servidor público del portátil. Fija `CPUWeight=10000`, `IOWeight=10000` y `CPUAffinity=0-11` (núcleos de rendimiento). El proceso que nombra [systemd/portatil/publico.sh](systemd/portatil/publico.sh) es `dist/carta-isa`. No trae receta de instalación dentro del fichero.

```sh
mkdir -p ~/.config/systemd/user/atlas-publico.service.d
cp scripts/systemd/portatil/atlas-publico.prioridad.conf ~/.config/systemd/user/atlas-publico.service.d/
systemctl --user daemon-reload
```

Systemd solo fusiona el fragmento si vive en `atlas-publico.service.d/` de la configuración de usuario. El peso y la afinidad los hereda el proceso `carta-isa` en el siguiente arranque de esa unidad. Un reinicio es el servidor público: va después del respaldo de ese mundo.

### [systemd/portatil/atlas-publico.service](systemd/portatil/atlas-publico.service)

Unidad de usuario del servidor público en el portátil. Arranca si existe `%h/atlas-lab/mundos/v10-20260922/access.scrypt`. `ExecStart=%h/atlas-lab/publico.sh`. `Restart=always`, `RestartSec=5`, `TimeoutStopSec=60`, `KillSignal=SIGINT`. `WantedBy=default.target`.

```sh
systemctl --user enable --now atlas-publico.service
systemctl --user status atlas-publico.service
```

La unidad llama al lanzador instalado en el home (`~/atlas-lab/publico.sh`), ruta distinta del script versionado [systemd/portatil/publico.sh](systemd/portatil/publico.sh). La condición de arranque mira la credencial de `v10-20260922`. El peso de CPU y de E/S llega con [systemd/portatil/atlas-publico.prioridad.conf](systemd/portatil/atlas-publico.prioridad.conf) cuando ese fragmento está copiado en el directorio `.d` de la unidad.

### [systemd/portatil/atlas-puente.service](systemd/portatil/atlas-puente.service)

Unidad de usuario del puente TCP. `After=` y `Wants=network-online.target`, y también `After=tailscaled.service`. `ExecStart` corre `node` sobre `/datos/workspaces/personal/AtlasParaIsa/scripts/systemd/portatil/puente-tcp.mjs`. `Restart=always`, `RestartSec=5`. `WantedBy=default.target`.

```sh
systemctl --user enable --now atlas-puente.service
systemctl --user status atlas-puente.service
```

El puente escucha en la torre (`100.64.0.1:3000` por defecto) y reenvía al portátil. Activarlo en una máquina que ya sirve ese puerto desplaza al servidor que lo ocupaba. No abre un mundo: el sqlite sigue en el proceso de [systemd/portatil/publico.sh](systemd/portatil/publico.sh).

### [systemd/portatil/atlas-respaldo.service](systemd/portatil/atlas-respaldo.service)

Unidad de un solo disparo. Fija `CARTA_DATA_DIR=%h/atlas-lab/mundos/v11-20260924`, `DEST=%h/atlas-lab/respaldos` y `RETENCION=48`. Ejecuta `bash %h/atlas-lab/servidor/scripts/respaldo.sh`. No trae `[Install]`: la dispara [systemd/portatil/atlas-respaldo.timer](systemd/portatil/atlas-respaldo.timer).

```sh
systemctl --user start atlas-respaldo.service
```

Lee el mundo de ese `CARTA_DATA_DIR` mediante la copia de [respaldo.sh](respaldo.sh) instalada en `~/atlas-lab/servidor`, en solo lectura, y escribe los `.gz` en `DEST`. El script versionado del repositorio y el de `atlas-lab/servidor` son rutas distintas. Un ensayo usa `DB` sobre una copia y otro `DEST`, fuera de esta unidad.

### [systemd/portatil/atlas-respaldo.timer](systemd/portatil/atlas-respaldo.timer)

Temporizador horario de [systemd/portatil/atlas-respaldo.service](systemd/portatil/atlas-respaldo.service). `OnCalendar=hourly`, `Persistent=true`. `WantedBy=timers.target`. No define `RandomizedDelaySec`.

```sh
systemctl --user enable --now atlas-respaldo.timer
systemctl --user status atlas-respaldo.timer
```

Al disparar, respalda el directorio `v11-20260924` del home hacia `~/atlas-lab/respaldos` y conserva 48 copias. Es el mundo que el lanzador del portátil exporta, leído en solo lectura.

### [systemd/portatil/publico.sh](systemd/portatil/publico.sh)

Lanzador del servidor público en el portátil. Entra en `$HOME/atlas-lab/servidor`, exporta `CARTA_DATA_DIR=$HOME/atlas-lab/mundos/v11-20260924`, `HOST=100.64.0.2`, `PORT=3000`, `CARTA_ORIGIN=https://atlas.humanizar.tech`, `CARTA_PARAMS=gobernador.presupuestoMs=5000`, `NODE_ENV=production` y `TMPDIR=$HOME/atlas-lab/tmp`. Enlaza `node` como `dist/carta-isa` y hace exec de `dist/server/server/main.js`.

```sh
bash scripts/systemd/portatil/publico.sh
```

La escucha es la IP de tailnet. La credencial es el `access.scrypt` de ese mundo. El script no imprime la contraseña. Exige el binario ya compilado en `~/atlas-lab/servidor/dist`: esa compilación es la de la publicación, en un worktree, con la unidad detenida. Una segunda ejecución pide el mismo puerto y el mismo mundo.

### [systemd/portatil/puente-tcp.mjs](systemd/portatil/puente-tcp.mjs)

Puente TCP puro, sin dependencias. Escucha `PUENTE_ESCUCHA`:`PUENTE_PUERTO` (por defecto `100.64.0.1:3000`) y conecta a `PUENTE_DESTINO`:`PUENTE_DESTINO_PUERTO` (por defecto `100.64.0.2:3000`). Host, Origin, cookies y WebSocket pasan tal cual. Lo arranca [systemd/portatil/atlas-puente.service](systemd/portatil/atlas-puente.service). Si el `listen` falla, escribe en stderr y sale con código 1.

```sh
node scripts/systemd/portatil/puente-tcp.mjs
PUENTE_ESCUCHA=127.0.0.1 PUENTE_PUERTO=0 PUENTE_DESTINO=127.0.0.1 PUENTE_DESTINO_PUERTO=9 node scripts/systemd/portatil/puente-tcp.mjs
```

Los valores por defecto ocupan la entrada pública de la torre. Un ensayo redirige `PUENTE_ESCUCHA` y `PUENTE_DESTINO` a direcciones locales. No abre `world.sqlite` ni escribe la carta.

**`torre/`.** Servidor en `100.64.0.1`, proxy TLS, respaldos del mundo y de la cinta, vigilante y perfiles. El directorio del release sale de `CARTA_RELEASE_DIR` en `~/.config/atlas-para-isa/publicacion-v23.env`. En systemd, una clave repetida en ese `EnvironmentFile` pisa el `Environment=` de la unidad.

### [systemd/torre/atlas-lan-tls.service](systemd/torre/atlas-lan-tls.service)

Unidad de usuario del proxy TLS. `After=network-online.target tailscaled.service` y `Wants=network-online.target`. Escucha `LAN_TLS_HOSTS=100.64.0.1,192.168.78.211` en `LAN_TLS_PORT=3443` y reenvía a `LAN_TLS_UPSTREAM_HOST=100.64.0.1` puerto `3000`, ejecutando [systemd/torre/lan-tls.mjs](systemd/torre/lan-tls.mjs) con `node`. `Restart=always`, `RestartSec=5`, `TimeoutStopSec=15`, `KillSignal=SIGINT`. `WantedBy=default.target`.

```sh
systemctl --user enable --now atlas-lan-tls.service
systemctl --user status atlas-lan-tls.service
```

Abre el acceso directo por LAN y VPN hacia el servidor de [systemd/torre/atlas-publico.service](systemd/torre/atlas-publico.service). El certificado autofirmado queda en el estado del usuario, fuera del repositorio. Parar esta unidad deja el `:3000` de tailnet como estaba.

### [systemd/torre/atlas-publico.service](systemd/torre/atlas-publico.service)

Unidad de usuario del servidor público en la torre. Tras la red y `tailscaled`. Exporta `HOST=100.64.0.1`, `PORT=3000`, `CARTA_ORIGIN=https://atlas.humanizar.tech`, orígenes extra `https://100.64.0.1:3443` y `https://192.168.78.211:3443`, y `CARTA_PROXY_IP=100.64.0.11,100.64.0.1`. Carga `publicacion-v23.env` y ejecuta `"$CARTA_RELEASE_DIR/scripts/systemd/torre/publico.sh"`. `Restart=always`, `RestartSec=5`, `TimeoutStopSec=60`, `KillSignal=SIGINT`, `CPUWeight=10000`, `IOWeight=10000`. `WantedBy=default.target`.

```sh
systemctl --user enable --now atlas-publico.service
systemctl --user status atlas-publico.service
```

`CARTA_RELEASE_DIR` y el `CARTA_DATA_DIR` del mundo salen del env de publicación. El proceso en esa IP se llama `carta-isa` ([systemd/torre/publico.sh](systemd/torre/publico.sh)), con el peso de CPU y de E/S de esta unidad. Antes de publicar, el respaldo del mundo público es `systemctl --user start atlas-respaldo-publico.service`. La compilación del release es previa, en su worktree, con esta unidad detenida: el lanzador hace exec del `dist/` de ese release.

### [systemd/torre/atlas-respaldo-cinta.service](systemd/torre/atlas-respaldo-cinta.service)

Unidad de un solo disparo. Exige el punto de montaje `/mnt/Data2` y se ordena `After=atlas-respaldo-publico.service`. Carga `publicacion-v23.env` y ejecuta `"$CARTA_RELEASE_DIR/scripts/respaldo-cinta.sh"` con origen `${CARTA_CINTA_DIR:-$CARTA_DATA_DIR/cinta}` y destino `$CARTA_CINTA_RESPALDO`. E/S `idle`, `Nice=15`. No trae `[Install]`.

```sh
systemctl --user start atlas-respaldo-cinta.service
```

La dispara [systemd/torre/atlas-respaldo-cinta.timer](systemd/torre/atlas-respaldo-cinta.timer). [respaldo-cinta.sh](respaldo-cinta.sh) lee el índice en solo lectura y publica un directorio nuevo en el destino. Sin `/mnt/Data2` la unidad no arranca. El orden respecto al respaldo del mundo no espera su éxito. Origen y destino son los del env de publicación, directorios separados.

### [systemd/torre/atlas-respaldo-cinta.timer](systemd/torre/atlas-respaldo-cinta.timer)

Temporizador horario de [systemd/torre/atlas-respaldo-cinta.service](systemd/torre/atlas-respaldo-cinta.service). `OnCalendar=hourly`, `Persistent=true`. `WantedBy=timers.target`.

```sh
systemctl --user enable --now atlas-respaldo-cinta.timer
systemctl --user status atlas-respaldo-cinta.timer
```

Cada disparo respalda los niveles de la cinta del release nombrado en `publicacion-v23.env`, si `/mnt/Data2` está montado. La cinta de origen se lee; el destino lo marca `CARTA_CINTA_RESPALDO`.

### [systemd/torre/atlas-respaldo-publico.service](systemd/torre/atlas-respaldo-publico.service)

Unidad de un solo disparo del mundo público. Exige `/mnt/Data2`. Fija `RETENCION=24` y `RESPALDO_METODO=backup`, carga `publicacion-v23.env` y ejecuta `"$CARTA_RELEASE_DIR/scripts/respaldo.sh"`. `MemoryHigh=3G`, E/S `idle`, `Nice=15`. No trae `[Install]`.

```sh
systemctl --user start atlas-respaldo-publico.service
```

Es el respaldo del mundo público anterior a una publicación ([AGENTS.md](../AGENTS.md)). [respaldo.sh](respaldo.sh) lee el sqlite del `CARTA_DATA_DIR` de ese env (o `DB`, si el env lo define) y escribe en `DEST`. Una clave del env pisa `RETENCION` y `RESPALDO_METODO`. Se conservan el release y el mundo anteriores; la vuelta atrás está en [docs/ESTADO.md](../docs/ESTADO.md). Sin el montaje la unidad no corre.

### [systemd/torre/atlas-respaldo-publico.timer](systemd/torre/atlas-respaldo-publico.timer)

Temporizador horario de [systemd/torre/atlas-respaldo-publico.service](systemd/torre/atlas-respaldo-publico.service). `OnCalendar=hourly`, `Persistent=true`. `WantedBy=timers.target`.

```sh
systemctl --user enable --now atlas-respaldo-publico.timer
systemctl --user status atlas-respaldo-publico.timer
```

Mantiene la serie horaria del mundo que nombra `publicacion-v23.env`, con el método y la retención efectivos de esa unidad. El disparo manual de antes de publicar es el servicio, no hace falta esperar a la hora.

### [systemd/torre/atlas-vigilante.service](systemd/torre/atlas-vigilante.service)

Unidad de un solo disparo. Ejecuta [systemd/torre/vigilante.sh](systemd/torre/vigilante.sh) por la ruta del árbol `/datos/workspaces/personal/AtlasParaIsa`. No trae `[Install]`: la dispara [systemd/torre/atlas-vigilante.timer](systemd/torre/atlas-vigilante.timer).

```sh
systemctl --user start atlas-vigilante.service
```

Puede hacer `systemctl --user restart` de `atlas-publico.service` cuando el guion lo decide. Una unidad parada a propósito (publicación o mantenimiento) no se reinicia. Durante el arranque en frío el guion tampoco cuenta fallos, hasta `ATLAS_VIGILANTE_ARRANQUE` segundos (por defecto 900).

### [systemd/torre/atlas-vigilante.timer](systemd/torre/atlas-vigilante.timer)

Temporizador de [systemd/torre/atlas-vigilante.service](systemd/torre/atlas-vigilante.service). `OnBootSec=1min`, `OnUnitActiveSec=1min`, `Unit=atlas-vigilante.service`. `WantedBy=timers.target`.

```sh
systemctl --user enable --now atlas-vigilante.timer
systemctl --user status atlas-vigilante.timer
```

Consulta la salud del mundo público cada minuto. El reinicio, si toca, es el de `atlas-publico.service` en la torre. Desactivar el temporizador deja la unidad pública en el estado en que esté.

### [systemd/torre/lan-tls.mjs](systemd/torre/lan-tls.mjs)

Proxy TLS hacia `atlas-publico` (`100.64.0.1:3000` por defecto). Lo arranca [systemd/torre/atlas-lan-tls.service](systemd/torre/atlas-lan-tls.service). Genera una sola vez un certificado autofirmado con `openssl` (EC P-256, 3650 días, `CN=atlas-lan.local` y SAN de las escuchas más `kratos` y `kratos.vpn.stev`) en `LAN_TLS_CERT_DIR` o `~/.local/state/atlas-para-isa/lan-tls/`. `umask 077`; la clave queda en `0600`. No reescribe `Host`, `Origin` ni cookies. Añade `X-Forwarded-For` y `X-Forwarded-Proto: https`. Cierre con `SIGINT` o `SIGTERM`.

```sh
node scripts/systemd/torre/lan-tls.mjs
```

Los puertos se leen de `LAN_TLS_PORT`, `LAN_TLS_UPSTREAM_PORT` y `LAN_TLS_HOSTS`. Un puerto fuera de 1..65535 o una lista de escuchas vacía abortan el proceso. El certificado vive fuera del repositorio. Un ensayo cambia `LAN_TLS_HOSTS` y `LAN_TLS_CERT_DIR` a valores locales; los de defecto abren `:3443` en la LAN y en la VPN.

### [systemd/torre/perfil-presentacion-v24.sh](systemd/torre/perfil-presentacion-v24.sh)

Perfil de presentación de la torre. Se carga con `source` después de [systemd/torre/perfil-v24.sh](systemd/torre/perfil-v24.sh). Exporta `CARTA_MOTOR_HILOS=32`, añade `v23.rebalanceo=true` a `CARTA_PARAMS`, `CARTA_MOTOR_GPU=0,1`, `COMPUTE_NVRTC=/opt/cuda/lib64/libnvrtc.so`, `CARTA_PERCEPCION_DUENOS=1`, `CARTA_PERCEPCION_COSTE_DUENOS=1` y `CARTA_MOTOR_GPU_GRUPOS` (24 dueños en la primera GPU y 8 en la segunda). Lo incorpora [systemd/torre/publico-v24.sh](systemd/torre/publico-v24.sh) cuando `CARTA_TORRE_PERFIL=v24`. [systemd/torre/perfil-presentacion-v28.sh](systemd/torre/perfil-presentacion-v28.sh) también lo carga y luego pisa hilos y grupos.

```sh
source scripts/systemd/torre/perfil-v24.sh
source scripts/systemd/torre/perfil-presentacion-v24.sh
```

No abre un mundo: deja el entorno del proceso que después ejecute el servidor. Ese proceso usa las dos GPU y 32 hilos. En la escucha pública el directorio de datos es el de la publicación. Un ensayo exporta antes un `CARTA_DATA_DIR` temporal y un `HOST` de loopback.

### [systemd/torre/perfil-presentacion-v28.sh](systemd/torre/perfil-presentacion-v28.sh)

Perfil de la torre (Ryzen 9 9950X3D). Se carga con `source`. Primero carga [systemd/torre/perfil-presentacion-v24.sh](systemd/torre/perfil-presentacion-v24.sh). Exige que la L3 de la CPU 8 mida `32768K` y que su lista compartida sea `8-15,24-31`; si no, escribe el motivo y hace `return 1`. Deja `perfil_v28_cpus` en ese conjunto, `CARTA_MOTOR_HILOS=16` y `CARTA_MOTOR_GPU_GRUPOS` con doce dueños y cuatro. [systemd/torre/publico-v24.sh](systemd/torre/publico-v24.sh) lo usa con `CARTA_TORRE_PERFIL=v28` y aplica `taskset` a `perfil_v28_cpus`.

```sh
source scripts/systemd/torre/perfil-presentacion-v28.sh
```

`return` exige que el fichero se cargue con `source`, no como proceso. No abre un sqlite. Hereda las dos GPU del perfil v24 y reparte 16 hilos en el CCD de 32 MiB. La afinidad la aplica el lanzador, no este fichero.

### [systemd/torre/perfil-presentacion-v30.sh](systemd/torre/perfil-presentacion-v30.sh)

Perfil de 16 hilos en CPU. Se carga con `source`. Fija `perfil_v30_cpus=8-15,24-31`, `CARTA_MOTOR_HILOS=16` y `CARTA_MOTOR_GPU` vacío, borra `COMPUTE_NVRTC`, `CARTA_MOTOR_GPU_GRUPOS`, `CARTA_PERCEPCION_DUENOS` y `CARTA_PERCEPCION_COSTE_DUENOS`, y añade a `CARTA_PARAMS` `v23.rebalanceo=true`, `motor.gpu=[]` y `v23.materiaGpu=false`. [systemd/torre/publico-v24.sh](systemd/torre/publico-v24.sh) comprueba el CCD de 32 MiB y aplica `taskset` cuando `CARTA_TORRE_PERFIL=v30`. [systemd/torre/perfil-presentacion-v32.sh](systemd/torre/perfil-presentacion-v32.sh) lo carga primero.

```sh
source scripts/systemd/torre/perfil-presentacion-v30.sh
```

El motor de quien hereda este entorno queda en CPU, sin NVRTC. No abre un mundo. La comprobación del CCD y la afinidad viven en el lanzador v24.

### [systemd/torre/perfil-presentacion-v32.sh](systemd/torre/perfil-presentacion-v32.sh)

Perfil que conserva la afinidad de [systemd/torre/perfil-presentacion-v30.sh](systemd/torre/perfil-presentacion-v30.sh) y añade percepción nativa. Se carga con `source`. Copia `perfil_v30_cpus` a `perfil_v32_cpus`, añade `motor.percepcionV32=true` a `CARTA_PARAMS` y exporta `CARTA_GPU_DISPOSITIVO` (por defecto `0`; si ya estaba definido, lo conserva). [systemd/torre/publico-v24.sh](systemd/torre/publico-v24.sh) lo usa con `CARTA_TORRE_PERFIL=v32` y aplica `taskset` a `perfil_v32_cpus`. El comentario del perfil dice que un índice inválido, una GPU ausente o sin VRAM, o un solo hilo, dejan esa percepción en CPU.

```sh
source scripts/systemd/torre/perfil-presentacion-v32.sh
```

Hereda el motor en CPU del perfil v30 (`motor.gpu=[]`, sin grupos GPU) y señala el dispositivo de la percepción nativa. No abre un mundo. Quien lo cargue para un ensayo usa un `CARTA_DATA_DIR` temporal.

### [systemd/torre/perfil-v24.sh](systemd/torre/perfil-v24.sh)

Perfil base del candidato V24. Se carga con `source` antes de ejecutar el servidor o de congelar el perfil en el laboratorio. Exporta mundo abierto, worker de simulación, turbo, cinta y solo observador; `CARTA_MOTOR_HILOS=2` y `CARTA_MOTOR_GPU` vacío; borra `COMPUTE_NVRTC`, los grupos GPU y la percepción por dueños. Arma `CARTA_PARAMS` con persistencia cada 200 ticks, ventana de 2400, deltas de red y los interruptores `v23` de guardado, fotograma, cohesión, natalidad, comunidades, materia, cuerpos, fauna, técnica, obra, intentos y dueños. Activa guardado en hilo, guardado vivo, adelanto de 3 ticks, cortes transferibles y directos, snapshot empaquetado, fotograma de dueños, sucesos directos de cinta y `CARTA_TAPE_TOPE_BYTES=50000000000`. Borra una lista de variables de corte, fauna, materia e índices de prueba. Lo carga [systemd/torre/publico-v24.sh](systemd/torre/publico-v24.sh) siempre, antes del perfil de presentación.

```sh
source scripts/systemd/torre/perfil-v24.sh
```

El tope de cinta del proceso es 50 000 000 000 bytes, el presupuesto de poda de la cinta de producción. No abre un sqlite y no toca la carta. Congelarlo en el laboratorio es exportar estas variables en una corrida con `CARTA_DATA_DIR` temporal. El lanzador público, después, quita `CARTA_PASSWORD` para que la credencial sea `access.scrypt`.

### [systemd/torre/publico-v24.sh](systemd/torre/publico-v24.sh)

Lanzador del candidato V24. Exige `CARTA_DATA_DIR` y `PORT`. Se sitúa en la raíz del release (tres niveles arriba de este fichero). `HOST` por defecto es `127.0.0.1` y `CARTA_ORIGIN` es `http://127.0.0.1:$PORT`. Exporta `NODE_ENV=production` y `NODE_OPTIONS=--max-old-space-size=65536`. Carga [systemd/torre/perfil-v24.sh](systemd/torre/perfil-v24.sh), borra `CARTA_PASSWORD` y exige `access.scrypt` legible. Con `HOST=100.64.0.1` elige el perfil `CARTA_TORRE_PERFIL` (por defecto `v24`: [v24](systemd/torre/perfil-presentacion-v24.sh), `v28`, `v30` o `v32`), comprueba el CCD de 32 MiB en `v30`, aplica `taskset` en `v28`, `v30` y `v32`, enlaza `node` como `dist/carta-isa` y hace exec de `dist/server/server/main.js`. Otro `HOST` hace exec de `node dist/server/server/main.js`. Un perfil desconocido sale con código 1.

```sh
CARTA_DATA_DIR=<copia> PORT=<libre> bash scripts/systemd/torre/publico-v24.sh
CARTA_DATA_DIR=<copia> HOST=100.64.0.1 PORT=3000 CARTA_TORRE_PERFIL=v32 bash scripts/systemd/torre/publico-v24.sh
```

La segunda forma ocupa la escucha pública de la torre y nombra el proceso `carta-isa`. Un ensayo deja `HOST` en loopback, un puerto libre y un `CARTA_DATA_DIR` temporal que ya tenga `access.scrypt`. Hace falta el `dist/` de ese árbol, compilado en un worktree. El servidor público de la torre lo arranca [systemd/torre/atlas-publico.service](systemd/torre/atlas-publico.service), que llama a [systemd/torre/publico.sh](systemd/torre/publico.sh).

### [systemd/torre/publico.sh](systemd/torre/publico.sh)

Lanzador V23 de la torre. Lo ejecuta [systemd/torre/atlas-publico.service](systemd/torre/atlas-publico.service) desde `$CARTA_RELEASE_DIR`. Exige `CARTA_DATA_DIR` y `PORT`, entra en la raíz de ese release, completa `HOST` (`127.0.0.1` si falta) y `CARTA_ORIGIN`, y exporta mundo abierto, worker, turbo, cinta, solo observador, `CARTA_MOTOR_HILOS=1`, `CARTA_MOTOR_GPU` vacío, `CARTA_TAPE_TOPE_BYTES=50000000000`, `NODE_ENV=production` y un heap de 65536. `CARTA_PARAMS` lleva persistencia cada 200 ticks, ventana de 2400, deltas y los `v23` de guardado, fotograma, cohesión, natalidad, comunidades, materia, cuerpos, fauna, técnica, obra e intentos. Borra `CARTA_PASSWORD` y exige `access.scrypt` legible. En `HOST=100.64.0.1` enlaza `dist/carta-isa` y hace exec de ese binario; en otro host hace exec de `node`.

```sh
CARTA_DATA_DIR=<dir-del-env> PORT=3000 HOST=100.64.0.1 bash scripts/systemd/torre/publico.sh
```

El tope de cinta es 50 000 000 000 bytes. Un hilo de motor, sin GPU. El nombre `carta-isa` es el que recibe `CPUWeight` e `IOWeight` 10000 de la unidad pública. El `dist/` tiene que existir ya en el release. Un ensayo usa otro `HOST`, otro puerto y un `CARTA_DATA_DIR` temporal. El mundo que sirve la unidad es el del env de publicación, descrito en [docs/ESTADO.md](../docs/ESTADO.md).

### [systemd/torre/vigilante.sh](systemd/torre/vigilante.sh)

Consulta `/health` y, si toca, reinicia la unidad pública. Lo ejecuta [systemd/torre/atlas-vigilante.service](systemd/torre/atlas-vigilante.service). Por defecto la unidad es `atlas-publico.service`, la URL es `http://100.64.0.1:3000/health` y el `Host` es `atlas.humanizar.tech`. Si la unidad no está activa, borra el contador y sale 0. Si lleva activa menos de `ATLAS_VIGILANTE_ARRANQUE` segundos (por defecto 900), tampoco cuenta. Un HTTP 200 borra el contador. Un 503 reinicia la unidad. Otro código suma una falta en `${XDG_STATE_HOME:-$HOME/.local/state}/atlas-para-isa/vigilante-sin-respuesta` y reinicia a la tercera seguida.

```sh
bash scripts/systemd/torre/vigilante.sh
ATLAS_UNIDAD=<unidad-de-ensayo> ATLAS_HEALTH_URL=http://127.0.0.1:<puerto>/health bash scripts/systemd/torre/vigilante.sh
```

Con los valores por defecto, un 503 o tres silencios hacen `systemctl --user restart atlas-publico.service`. Un ensayo apunta `ATLAS_UNIDAD` y `ATLAS_HEALTH_URL` a una instancia de laboratorio. La unidad detenida para publicar no se vigila ni se levanta. El contador vive en el estado del usuario, fuera del repositorio.
