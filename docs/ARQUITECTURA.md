# Arquitectura del motor

Documento de arquitectura del motor de Una Carta Para Isa, en la rama
`sprint/grok-docs-arquitectura-v37`. Este archivo es el Lote 1: el resumen, el
diagrama general y las secciones 1, 2 y 3. Las secciones 4 y 5 quedan con su
ancla para el Lote 2.

El estado publicado (commit servido, mundo, cinta y vuelta atrás) vive en
[ESTADO.md](ESTADO.md). La intención de trabajo y los límites de la torre están
en [AGENTS.md](../AGENTS.md). Los nombres, constantes y fases de este texto
salen de los módulos enlazados.

## Resumen ejecutivo

El proceso toma `world.lock` con una transacción exclusiva de SQLite y arranca
en [main.ts](../src/server/main.ts). Con `CARTA_SIM_WORKER=1` la simulación
corre en un worker `carta-simulation` que llama a `createApp`. `createApp`
arma el motor con `motorConfig` y `crearMotor`.

`CARTA_MOTOR_HILOS=1` deja un solo dueño en el hilo que llama (`MotorUnico`).
Con más hilos y `v23.duenos`, `MotorDuenos` abre una `Piscina`: el dueño 0
corre en el hilo del coordinador y los demás nacen como workers
`atlas-compute-N`. El perfil de presentación v30/v32 de la torre pide 16
dueños. El lanzador público del unit `atlas-publico.service` pide 1.

Cada época crea la memoria compartida (tabla de organismos, terreno, buzones,
libros, control) y la cierra al cargar de nuevo. Un paso avanza `F0` en serie
y después cuatro barreras de piscina: percibir (`F1`, `eco`, `F2`), actuar
(`F3`, `F4`), aplicar (`F5`) y publicar (`F6`). El reparto inicial de páginas
sigue la curva Z de Morton. Con `v23.rebalanceo`, `repartirPonderado` corrige
cargas en `F0` y las cesiones se aplican en el `F0` siguiente.

La percepción acelerada del perfil v32 es nativa: cada dueño liga una
`PercepcionGpu` sobre `CARTA_GPU_DISPOSITIVO`. El addon carga PTX embebido con
la CUDA Driver API. Si el lote es pequeño, el tick es joven, falta VRAM o el
kernel falla, el mismo tick se percibe en CPU. Fauna y personas comparten el
generador Philox 4×32 de 10 rondas.

La materia vive en `ArenaLotes` sobre `SharedArrayBuffer`. Cada hilo tiene un
`Libro` de milimoles y julios. La igualdad de conservación es entera, en
`bigint`, y la auditan `comprobarConservacion` y los invariantes de carril A.

```mermaid
flowchart TD
  unidad["atlas-publico.service"] --> lanzador["publico.sh o publico-v24.sh"]
  lanzador --> main["main.ts"]
  main --> candado["acquireLock world.lock"]
  main --> pasarela["createWorkerGateway"]
  pasarela --> sim["sim-worker carta-simulation"]
  sim --> app["createApp"]
  main --> appDirecto["createApp directo"]
  app --> cfg["motorConfig"]
  appDirecto --> cfg
  cfg --> crear["crearMotor"]
  crear --> unico["MotorUnico hilos 1"]
  crear --> duenos["MotorDuenos"]
  duenos --> piscina["Piscina"]
  piscina --> dueno0["dueno 0 en el coordinador"]
  piscina --> computes["workers atlas-compute"]
  duenos --> f0["F0 en serie"]
  f0 --> barreras["percibir actuar aplicar publicar"]
  barreras --> materia["ArenaLotes y Libro"]
  barreras --> gpu["PercepcionGpu"]
  gpu --> addon["addon N-API"]
  addon --> cuda["kernels CUDA"]
  gpu --> cpu["PercibidorCpu y azarPhilox"]
```

## Tabla de contenidos

1. [Arranque, perfiles de hardware y ciclo de vida de época](#1-arranque-perfiles-de-hardware-y-ciclo-de-vida-de-epoca)
2. [Tubería exacta de un paso, de F0 a F6](#2-tuberia-exacta-de-un-paso-f0-f6)
3. [Física cerrada de materia y libro de conservación](#3-fisica-cerrada-de-materia-y-libro-de-conservacion)
4. [Persistencia, cinta y fotograma](#4-persistencia-cinta-y-fotograma)
5. [Vista pública y cliente](#5-vista-publica-y-cliente)

<a id="1-arranque-perfiles-de-hardware-y-ciclo-de-vida-de-epoca"></a>

## 1. Arranque, perfiles de hardware y ciclo de vida de época

### 1.1 La torre y los perfiles

[AGENTS.md](../AGENTS.md) describe la torre de trabajo: 32 hilos, 125 GiB,
RTX 5070 Ti y RTX 2060. Esas cifras son la máquina de referencia del
despliegue. [hardware-limits.ts](../src/server/hardware-limits.ts) no las
graba: `hostMemory` lee la RAM física y el cgroup, `detectHostHardware` lee
`availableParallelism` y los índices de `nvidia-smi`, y `hostLimits` calcula
un tope de admisión.

Los scripts de `scripts/systemd/torre/` fijan el entorno del proceso. El unit
[atlas-publico.service](../scripts/systemd/torre/atlas-publico.service) arranca
[publico.sh](../scripts/systemd/torre/publico.sh) con `HOST=100.64.0.1`,
`PORT=3000`, `CARTA_ORIGIN=https://atlas.humanizar.tech`, `CPUWeight=10000` e
`IOWeight=10000`. Ese lanzador deja `CARTA_MOTOR_HILOS=1`.

| Perfil | Dónde se aplica | `CARTA_MOTOR_HILOS` | GPU |
| --- | --- | --- | --- |
| Público V23 | [publico.sh](../scripts/systemd/torre/publico.sh), unit anterior | 1 | `CARTA_MOTOR_GPU` vacío |
| Base V24 | [perfil-v24.sh](../scripts/systemd/torre/perfil-v24.sh) | 2 | vacío; quita `COMPUTE_NVRTC` y los grupos |
| Presentación v24 | [perfil-presentacion-v24.sh](../scripts/systemd/torre/perfil-presentacion-v24.sh), solo si `publico-v24.sh` ve `HOST=100.64.0.1` | 32 | `0,1`, `COMPUTE_NVRTC`, percepción por dueños; grupos de 24 y 8 |
| Presentación v28 | [perfil-presentacion-v28.sh](../scripts/systemd/torre/perfil-presentacion-v28.sh) | 16, tras el 32 de v24 | conserva `0,1`; grupos `[[0,2,3,4,6,7,8,10,11,12,14,15],[1,5,9,13]]` |
| Presentación v30 | [perfil-presentacion-v30.sh](../scripts/systemd/torre/perfil-presentacion-v30.sh) | 16 | vacío; quita NVRTC y percepción por dueños |
| Presentación v32 | [perfil-presentacion-v32.sh](../scripts/systemd/torre/perfil-presentacion-v32.sh) | 16, los de v30 | `motor.percepcionV32=true` y `CARTA_GPU_DISPOSITIVO` (0 si falta) |

[publico-v24.sh](../scripts/systemd/torre/publico-v24.sh) hace `source` de
`perfil-v24.sh` y, con `HOST=100.64.0.1`, superpone el perfil de
`CARTA_TORRE_PERFIL` (`v24`, `v28`, `v30` o `v32`, y `v24` si la variable
falta). v28 y v30/v32 exigen el CCD de 32 MiB en las CPU `8-15,24-31`
(`perfil_v28_cpus` / `perfil_v30_cpus`, caché `32768K`) y lanzan el proceso con
`taskset` sobre esa lista. v32 reutiliza `perfil_v30_cpus`.

El comentario de v28 nombra el Ryzen 9 9950X3D. El de v24 asigna 24 dueños a
la RTX 5070 Ti y 8 a la RTX 2060. v28 deja 12 y 4. Esos grupos solo los lee el
broker de percepción, y v30 los retira.

En el host `100.64.0.1` ambos lanzadores sustituyen el nombre del proceso por
un enlace `dist/carta-isa` antes de ejecutar `dist/server/server/main.js`. Ese
binario es producto del build y no forma parte de este documento.

Constantes de admisión en [hardware-limits.ts](../src/server/hardware-limits.ts):

| Símbolo | Valor | Uso |
| --- | --- | --- |
| `BYTES_PER_ACTIVE_TILE` | 2000 | Presupuesto de tesela activa |
| `HOST_RAM_SHARE` | 0.5 | Fracción de la RAM efectiva |
| `HEAP_SHARE` | 0.6 | Fracción de heap dentro de ese presupuesto |
| `NVIDIA_SMI_TIMEOUT_MS` | 2000 | Plazo de `nvidia-smi` |
| `MAX_MOTOR_HILOS` | 512 | Tope de `recommendedMotorForHost` |
| `CHUNK_SIZE` | 16, en [terrain.ts](../src/world/terrain.ts) | `TILES_PER_CHUNK = CHUNK_SIZE²` (256) |

`reservaMateriaHost` estima bytes por lote y toma como máximo un octavo de la
RAM efectiva, alineado a `LOTES_POR_BLOQUE` (256), entre
`RESERVA_LOTES_HISTORICA` y `RESERVA_LOTES_MAXIMA`. Fuera de `x64` y `arm64`
devuelve el mínimo histórico.

### 1.2 Variables de entorno y parámetros

`CARTA_DATA_DIR` es el directorio del mundo. [main.ts](../src/server/main.ts)
resuelve `resolve(CARTA_DATA_DIR ?? 'data')` y abre `world.sqlite` y
`access.scrypt` ahí. `publico.sh` exige `CARTA_DATA_DIR` y `PORT`; `HOST`
vale `127.0.0.1` si no viene dado.

Ambos lanzadores públicos exportan `CARTA_OPEN_WORLD=1`, `CARTA_SIM_WORKER=1`,
`CARTA_TURBO=1`, `CARTA_TAPE=1` y `CARTA_OBSERVER_ONLY=1`. El público fija
`NODE_OPTIONS=--max-old-space-size=65536` y
`CARTA_TAPE_TOPE_BYTES=50000000000`. `perfil-v24.sh` añade guardado en hilo,
guardado vivo, adelanto de 3 ticks, corte transferible y
`CARTA_FOTOGRAMA_DUENOS=1`.

[deployment-params.ts](../src/server/deployment-params.ts) define

```text
PRODUCTION_PARAMS = persistencia.cadaTicks=100,persistencia.ventanaEventosTicks=24000
```

`deploymentParams` concatena esa cadena y, si existe, `CARTA_PARAMS`.
`parseParamString` en [params.ts](../src/world/params.ts) asigna los pares en
orden, así que una clave repetida en `CARTA_PARAMS` pisa la de
`PRODUCTION_PARAMS`. Los perfiles escriben `persistencia.cadaTicks=200` y
`persistencia.ventanaEventosTicks=2400`.

`paramsNuevosDeDespliegue` elige la base de un mundo nuevo:

- `CARTA_OPEN_WORLD=1` usa `hostOpenWorldParams`.
- Si no, `CARTA_FULL_HARDWARE=1` y ausencia de dueños o fotograma V23 usa
  `hostFullHardwareParams`.
- En otro caso usa `hostParams`.

Si `v23.duenos` o `v23.fotograma` están encendidos, la sonda que recibe el
mundo abierto informa `nvrtcAvailable` falso y `cpuThreads` 1, para que el
despacho heredado no herede la GPU vieja. `CARTA_PARAMS` se aplica otra vez
encima de esa base.

`motorConfig` lee la política del proceso, no las leyes guardadas en el mundo:

| Variable | Efecto |
| --- | --- |
| `CARTA_MOTOR_HILOS` | Entero positivo, o `auto`. Vacío equivale a 1. |
| `CARTA_MOTOR_GPU` | Índices CUDA separados por comas. Vacío es lista vacía. |
| `CARTA_MOTOR_GPU_GRUPOS` | JSON de grupos, solo con `CARTA_PERCEPCION_DUENOS=1` y `CARTA_PERCEPCION_COSTE_DUENOS=1`, y con hilos explícitos. |
| `CARTA_CORTE_TRANSFERIBLE` | `instantaneaTransferible` |
| `CARTA_GUARDADO_VIVO` | `confirmarGuardadoVivo` |
| `CARTA_FOTOGRAMA_DUENOS` | `emisionFotogramaDuenos` |
| `CARTA_MATERIA_FISICA_SEPARADA` | `materiaFisicaSeparada` |

También fija `decisionGpu: 'siempre'`, `verificar: false` y `semilla` desde el
argumento de `createApp`. `crearMotor` traduce `hilos: 'auto'` a
`availableParallelism()` si hay dueños V23, y a 1 si no.

`perfil-v24.sh` enciende `v23.duenos`. `publico.sh` no lo nombra: con un solo
hilo `crearMotor` no lo exige. v30 añade
`v23.rebalanceo=true,motor.gpu=[],v23.materiaGpu=false`. v32 añade
`motor.percepcionV32=true`.

### 1.3 Exclusión mutua

[lock.ts](../src/server/lock.ts) implementa `acquireLock`. Crea el directorio
del fichero, abre SQLite y ejecuta `PRAGMA busy_timeout=0`, la tabla
`instance_lock` y `BEGIN EXCLUSIVE`. Si otra instancia retiene el fichero,
cierra y lanza `Another service instance is using this world.` El cierre hace
`ROLLBACK`. La muerte del proceso suelta el arrendamiento del sistema.

[main.ts](../src/server/main.ts) llama `acquireLock(resolve(dataPath, 'world.lock'))`
antes de escuchar. El fichero queda junto a `world.sqlite` y `access.scrypt`.

### 1.4 Cadena de proceso

`main.ts` lee `PORT` (3000 si falta), `HOST`, `CARTA_ORIGIN` y
`CARTA_EXTRA_ORIGINS`. `CARTA_SIM_WORKER=1` construye `createWorkerGateway` en
[gateway.ts](../src/server/gateway.ts). Esa pasarela lanza un `Worker` de
nombre `carta-simulation`. [sim-worker.ts](../src/server/sim-worker.ts) llama
`createApp` dentro de `runSimulation`. Sin el flag, `main.ts` llama
`createApp` en el mismo proceso.

`createApp` en [app.ts](../src/server/app.ts) pide `motorConfig` cuando usa
motor y `crearMotor` sobre el mundo cargado o creado. `iniciarMundo`, en el
camino sin pasarela, hace lo siguiente si hay cinta binaria, grabador y más de
un hilo: `grabador.iniciar()`, `motor.enlazar(descriptor)` y
`motor.cargar({ world, materia }, epoca)`. La época inicial sale del guardado
(`loaded?.epoca ?? 0` en el estado de `app.ts`).

`crearMotor` en [coordinador.ts](../src/world/motor/coordinador.ts):

- Rechaza un recuento de hilos que no sea entero mayor que 0.
- Con `hilos === 1` devuelve `MotorUnico`. Su `paso` es la fachada de
  `stepWorld` en el hilo que llama.
- Con más hilos exige `v23.duenos` y devuelve `MotorDuenos`.
- `resolverDuenosPercepcionGpu` solo acepta GPU `[0]`, `[1]` o `[0, 1]`, con
  `hilos ≥ 2`. Una asignación de grupos inválida es un `RangeError` si el
  llamador pasó grupos o dueños.

### 1.5 Piscina de dueños

`MotorDuenos.#arrancar` cierra la piscina anterior y crea la memoria de la
época. Escribe `control[CTL.tick]` y `control[CTL.epoca]`. Con
`v23.rebalanceo` el primer corte de páginas es `repartirPorTramos` (tramos
Morton) y después `repartirPonderado`. Sin ese flag el corte queda en los
tramos Morton. Luego construye la `Piscina`.

[piscina.ts](../src/world/paralelo/piscina.ts) cuenta al coordinador entre
`hilos`. Si `hilos > 1`, un worker `atlas-supervisor` arranca `hilos - 1`
hijos `atlas-compute-0` … `atlas-compute-(hilos-2)`. El bootstrap llama
`handler(index + 1, datos, puerto)`, así que esos hijos son los dueños 1 …
`hilos - 1`. El dueño 0 es la función local del coordinador
(`faseDueno`). Con 16 hilos hay un dueño local y 15 workers de cálculo.

La barrera de [barrera.ts](../src/world/paralelo/barrera.ts) es un
`Int32Array` compartido:

| Bloque | Campos |
| --- | --- |
| `BARRIER_HEADER` | `wake`, `fatal`, `ready`, `quiesced`, `epoch`, `supervisorThreadId`, `pending`, `phase`, `cells` |
| `WORKER_CELL` | `threadId`, `completed`, `errorLength`, `activoUs`, `cells` |
| `ERROR_CHARACTERS` | 8192 caracteres UTF-16 por hilo, más un texto del supervisor |
| `PLAZO_BARRERA_MS` | 60000 ms de reloj de pared sin avance publicado |

`ejecutar` guarda la fase, incrementa `epoch`, notifica, corre al dueño 0 y
espera `pending == 0`. Un hilo muerto, el plazo vencido o el SAB agotado
lanzan `ErrorFatalMotor`. El mensaje empieza por `StaticWorkerPool abortado`.
La piscina no reintenta ese fallo. `conCerrojo` es el mutex de esa barrera de
cómputo, no el de los lotes de materia.

`StaticWorkerPool` y `partitionRegions` en
[particion.ts](../src/world/paralelo/particion.ts) reparten regiones del pool
estático. El reparto de páginas de los dueños sigue Morton y
`rebalanceo.ts`, no esas regiones.

Los tramos que la piscina entiende están en `TRAMO` de
[dueno-worker.ts](../src/world/motor/dueno-worker.ts): `cargar` 1, `percibir`
2, `actuar` 3, `aplicar` 4, `reunir` 5, `cerrar` 6, `publicar` 7,
`confirmarGuardado` 8, `separarLegado` 9, `confirmarLegado` 10,
`restituirLegado` 11. Al abrir la época la piscina ejecuta `TRAMO.cargar`:
cada dueño prepara la época, liga la percepción v32, adopta migrantes y llama
`Ley.iniciar`.

### 1.6 Vida de una época

Una época es una piscina y un juego de SAB. `cargar(instantanea, epoca)`
guarda el número y llama `#arrancar`. `enlazar` solo rearma la piscina cuando
cambia la identidad del descriptor de cinta: las ranuras son memoria que los
workers reciben al nacer. Si el descriptor es el mismo, el dueño 0 actualiza
el enlace en caliente.

`#arrancar` reserva filas en `TablaOrganismosSoA` desde
`RESERVA_FILAS_DUENOS` (`2 ** 22` en
[organismos.ts](../src/world/soa/organismos.ts)) y la duplica mientras
`reserva < 8 * (personas + animales)`. Crea contadores, terreno de dueños,
buzones, un libro por hilo, el registro de contenido y, si `v23.tecnica`, la
cultura de lotes. El control es un `Float64Array` de
`CTL.porDueno + hilos * CTL_DUENO.celdas` celdas. La telemetría de percepción
existe si `motor.percepcionV32`. El perfil de fases existe si `medirPaso`.

El broker legado se abre solo si `percepcionV32` está apagado,
`CARTA_PERCEPCION_DUENOS=1` y `COMPUTE_NVRTC` está definido. v30 y v32 dejan
ese camino cerrado.

Fuera del motor, [app.ts](../src/server/app.ts) abre otra época en dos sitios:

- La cinta recuperada (`grabador.iniciar().recuperada`) hace
  `motor.cargar(instantanea, epoca + 1)` y asigna `epoca = nuevaEpoca`.
- `recargar`, tras un fallo de paso, usa
  `nuevaEpoca = max(epoca + 1, cargado.epoca ?? 0)`, llama `reiniciarRitmo` y
  `motor.cargar`.

### 1.7 Pausa técnica y recuperación

[fallo-guardado.ts](../src/server/fallo-guardado.ts) define
`PAUSA_GUARDADO_MAX_S = 600` y
`PAUSA_GUARDADO_TOPE_S = floor(2147483647 / 1000)`.
`resolverPausaGuardadoMaxS` lee `CARTA_PAUSA_MAX_S` una vez: vacío usa 600,
`0` desactiva la salida automática, y un entero positivo queda acotado al
tope.

Un guardado rechazado llama `pausarPorGuardado`: marca `failed`, sigue
sirviendo la última vista completa y emite `pausada`. La pasarela, al oír
`pausada`, arma `programarReinicioPorPausa`. Al vencer el plazo el proceso
sale con 75 para que systemd reinicie sobre el último guardado verificado.
`CARTA_PAUSA_MAX_S=0` deja el mundo en pausa sin esa salida.

Un fallo de paso entra en `recuperarPaso`:

- Si hay un guardado en vuelo, el error queda diferido.
- Los intentos se cuentan sobre el mismo `tickObjetivo`.
- `piscinaCaida` es verdadero solo cuando no hay motor y el mensaje contiene
  `StaticWorkerPool`. Con `MotorDuenos` vivo esa condición es falsa, también
  para `ErrorFatalMotor`.
- Antes del tercer intento, `recargar` abre el último guardado legible en una
  época nueva.
- Al tercer fallo seguido, con piscina caída y sin motor, sin guardado
  legible, o si `motor.cargar` lanza, `failed` queda en verdadero y
  `salirFatal(75)`.

La caída del worker de simulación (`workerError` en `main.ts`) sale con 75 de
inmediato.

```mermaid
stateDiagram-v2
  [*] --> Candado
  Candado --> Escucha: "acquireLock"
  Escucha --> Simulacion: "createApp"
  Simulacion --> Epoca: "motor.cargar"
  Epoca --> Paso: "Motor.paso"
  Paso --> Paso: "tick dentro de la epoca"
  Paso --> Epoca: "cinta recuperada o recargar"
  Paso --> Pausa: "guardado rechazado"
  Pausa --> Salida75: "plazo de pausa"
  Paso --> Salida75: "tercer fallo o sin guardado"
  Epoca --> Epoca: "enlazar con otro descriptor"
```

<a id="2-tuberia-exacta-de-un-paso-f0-f6"></a>

## 2. Tubería exacta de un paso, de F0 a F6

### 2.1 Qué corre en cada fase

`MotorDuenos.paso` incrementa `m.tick`, publica `control[CTL.tick]` y, con
todos los dueños detenidos, hace el tramo serie. Después lanza cuatro
`piscina.ejecutar`. El comentario de `dueno-worker.ts` llama B2 a la barrera
que cierra percibir y B3 a la que cierra actuar. En código las separaciones
son esas cuatro esperas de piscina. `paso` fija las fases de buzón 0, 1, 3, 5
y 6. No fija 2 ni 4.

| Momento | Quién | Qué hace |
| --- | --- | --- |
| Serie, fase de buzón 0 | Coordinador, dueño 0 | Aplica `#cesiones` del tick anterior (`terreno.asignar`), `#regiones`, `#rebalancear`, prepara gestos, filtra invitaciones y avisos, altas del directorio, `F0`, reservas de materia, `prepararMateriaAntesDeF1`, `control[CTL.lluvia]` |
| `TRAMO.percibir`, fase 1 | Los 16 dueños cuando el perfil pide 16 | Dueños remotos copian tick y clima. Todos adoptan migrantes, aplican colas `M` y `B`, `gancho('F1')`, `gancho('eco')`, `gancho('F2')` |
| `TRAMO.actuar`, fase 3 | Cada dueño | `gancho('F3')` dentro de `conRejillaFauna`, `gancho('F4')`, `resolverCruces` |
| `TRAMO.aplicar`, fase 5 | Cada dueño | Cola `A`, `advancePopulation` si `v23.intentos`, `gancho('F5')` |
| `TRAMO.publicar`, fase 6 | Cada dueño | Cola `C`, `publicarFilas`, `gancho('F6')`, terreno, fotograma, `emigrar`, parte del tick si el dueño no es 0 |
| Cierre serie | Coordinador | `tabla.publicar`, `#recoger`, `#cronica`, partes de foto, `cerrarFoto` |

`F0` del dueño 0, en [contexto.ts](../src/world/motor/contexto.ts), refresca
globales, pliega los libros si hay materia (`plegarLibros` tras
`ArenaLotes.barrera`), recibe avisos, llama `Ley.F0` y abre el fotograma.

`aplicar` de una cola solo corre si `v23.intentos`. Las colas se drenan en el
tramo cuyo número de fase coincide con `FASE_LECTURA` de
[buzon.ts](../src/world/motor/buzon.ts): `M` y `B` en 1, `A` en 5, `C` en 6,
`F0` en 0.

`colaDe` enruta así: `Migrante` a `M`; `Activar` y `Global` a `F0`;
`Admitido`, o `LiquidarTrueque` en fase 5, a `C`; fases 1 a 4 al resto, a
`A`; en otro caso a `B`. `MAX_BYTES_COLA` es `2 ** 36` por cola (reserva
virtual). El tipo de fase es `FaseMotor = 0 | 1 | 2 | 3 | 4 | 5 | 6`.

`gancho` recorre `leyesActivas` en el orden de `LEYES` en
[leyes.ts](../src/world/motor/leyes.ts): `leyMundo`, `leyCuerpos`,
`leyFauna`, `leyCohesion`, `leyActuar`, `leyInteracciones`, `leyTecnica`,
`leyObra`, `leyNatalidad`, `leyComunidades`, `leyTrueque`. El comentario del
módulo fija el motivo: el cuerpo metaboliza antes de que nadie actúe; fauna y
cohesión deciden antes que las personas; lo que cruza organismos va después de
actuar; técnica y obra siguen; muertes y vínculos quedan resueltos antes de
la natalidad; las comunidades cierran. Los ficheros de leyes importan
`motor/acceso.ts` y no importan `leyes.ts`.

`GanchoFase` es `'F1' | 'eco' | 'F2' | 'F3' | 'F4' | 'F5' | 'F6'`.

### 2.2 Barrera y control compartido

Cada `ejecutar` es una barrera: el coordinador publica `phase` y `epoch`, los
workers corren su tramo y el coordinador sigue cuando `pending` vuelve a 0.
`PLAZO_BARRERA_MS` se renueva con cada avance de `wake`, no con un despertar
sin avance.

El control de motor, distinto de la barrera entera, es el `Float64Array` de
`CTL` y `CTL_DUENO`:

| `CTL` | Índice | `CTL_DUENO` | Índice en el tramo |
| --- | --- | --- | --- |
| `tick` | 0 | `msF1` | 0 |
| `epoca` | 1 | `msEco` | 1 |
| `fotoRanura` | 2 | `msPercibir` | 2 |
| `fotoCompleto` | 3 | `msActuar` | 3 |
| `fotoInvalido` | 4 | `msAplicar` | 4 |
| `lluvia` | 5 | `msTick` | 5 |
| `falloConfirmar` | 6 | `intentos` … `reenviados` | 6 … 15 |
| `fotoCaras` | 7 | `celdas` | 16 |
| `fotoDuenosEntregado` | 8 | | |
| `fotoDuenosResync` | 9 | | |
| `porDueno` | 12 | | |

`celdaDueno(hilo, campo)` es `CTL.porDueno + hilo * 16 + campo`. El perfil de
CPU, si `medirPaso` está activo, usa `ANCHO_PERFIL_PERCEPCION = 20` y las
columnas `CPU_PERFIL_PERCEPCION`: `percibir` 14, `actuar` 15, `aplicar` 16,
`publicar` 17, `f0` 18, `cierre` 19. La fila del dueño empieza en
`hilos + hilo * 20`.

`#rebalancear` acumula `msTick` y, cada `VENTANA_REPARTO_TICKS` (60), puede
pedir un reparto nuevo. El historial guarda hasta `VENTANAS_REPARTO` (8)
desequilibrios.

### 2.3 Memoria compartida y SoA

Una época comparte, por `workerData`, los SAB y copia el resto. Lo que viaja
en [DatosDueno](../src/world/motor/dueno-worker.ts): tabla, terreno, buzones,
contadores, registro, libros, arenas de lotes y desborde, sustancias, control
y, si aplica, cultura, telemetría y perfil.

| Frente | Módulo | Qué es autoridad |
| --- | --- | --- |
| Organismos | [organismos.ts](../src/world/soa/organismos.ts), [personas.ts](../src/world/soa/personas.ts), [fauna.ts](../src/world/soa/fauna.ts) | El objeto JS del dueño. El frente publica lo que leen los demás. Fauna añade la columna `especie`. El cerebro (`observacion`, `politica`, `sesgo`) no se copia al publicar. |
| Terreno | [terreno.ts](../src/world/soa/terreno.ts) | `PageArena` de páginas. `PAGE_SIDE` 16 y `PAGE_CELLS` 256 en [region.ts](../src/world/soa/region.ts). `duenoChunk` es i16 con relleno −1. El coordinador cambia dueños en F0. |
| Buzones | [buzon.ts](../src/world/motor/buzon.ts) | Cola F0 del coordinador y colas M, A, B, C por dueño, sobre SAB crecible. |
| Materia | [arena.ts](../src/world/materia/arena.ts) | Lotes de tamaño fijo. Solo el dueño muta un lote. |
| Morton | [morton.ts](../src/world/soa/morton.ts) | `mortonCode` intercala dos int32 sesgados con `+ 0x80000000` en un Z-order de 64 bits. |

Los lotes de un chunk cedido no se copian entre heaps: siguen en la arena
compartida y cambian de dueño con `duenoChunk`. Los organismos sí viajan en
el `Migrante` (`MigranteChunk` o `MigranteOrganismo`).

### 2.4 Curva de Morton y reparto ponderado

El reparto vive en [rebalanceo.ts](../src/world/motor/rebalanceo.ts) y en el
corte inicial de `#arrancar`. Las constantes de umbral se reexportan desde
[naturaleza.ts](../src/shared/naturaleza.ts).

| Símbolo | Valor | Papel |
| --- | --- | --- |
| `PERIODO_REBALANCEO_TICKS` | 240 | `tocaRebalancear` también devuelve verdadero en ese múltiplo |
| `VENTANAS_DESEQUILIBRADAS` | 3 | Ventanas seguidas por encima del umbral |
| `UMBRAL_DESEQUILIBRIO` | 1.3 | Máximo de `hiloMs` sobre su media |
| `PESO_EMA` | 0.25 | `mediaMovil` del peso de página |
| `COTA_RETRASO` | 0.25 | Cuota de un hilo retrasado, en `[0.25, 4]` |
| `FRACCION_HILOS_MENOS` | 0.75 | Candidato de `hilosAuto` |
| `MARGEN_EMPATE_HZ` | 0.02 | Empate de `hilosAuto` |
| `VENTANA_REPARTO_TICKS` | 60 | Ventana que mide el coordinador |
| `LOTES_POR_UNIDAD` | 64 | Lotes que pesan una unidad de `eco` |
| `FRACCION_TRASLADOS_ECO` | 0.1 | Tope de páginas movidas solo por alisar `eco` |
| `MARGEN_CARGA_ECO` | 1.1 | Techo del receptor respecto de la media |
| `HALO` | −8, 0, 8 | Vecindad de activación de páginas en el coordinador |

`pesoPagina(personas, fauna, lotes)` es `12 + 4 * personas + fauna + costeEcoPagina(lotes)`.
`costeEcoPagina` es `lotes / 64` si hay lotes, y 0 si no. Al abrir, el peso
inicial de materia usa `4 * 16 ** 2` lotes.

Hay tres funciones distintas:

1. `repartir` corta los chunks, ya ordenados por `mortonCode`, en `hilos`
   tramos contiguos de coste parecido. Un hilo con mucha pared y el mismo
   coste asignado recibe menos. Si el reparto vigente es contiguo y el
   desequilibrio no pasa el umbral, no mueve nada. El camino de producción de
   `#rebalancear` no llama a `repartir`.
2. `repartirPorPeso`, usada por `repartirPonderado`, es una búsqueda local.
   Mueve como máximo `limiteTrasladosCarga` páginas:
   `max(hilos - 1, ceil(0.1 * paginas))`. El objetivo es
   `max(media * 1.05, página más pesada)`. Prefiere vecinos de las cuatro
   celdas ortogonales y una ganancia que baja la carga cuadrática. Cada
   página se mueve a lo sumo una vez por llamada.
3. `alisarFasesEco` separa páginas cuya fase de `eco` cae en el mismo tick
   del mismo dueño. `faseDePagina(px, py, periodo)` en
   [ley-mundo.ts](../src/world/materia/ley-mundo.ts) depende solo de las
   coordenadas: `(px + B·py) mod K` en el toro. Ceder una página no cambia
   el tick en que da su paso material. Con `K = 1` todas las páginas dan el
   paso en todos los ticks. El comentario de `alisarFasesEco` usa unos 55 ms
   por página de `eco` como razón de diseño de esa separación.

`#rebalancear` solo corre con `v23.rebalanceo`. Cada 60 ticks acumula el peso
EMA, el desequilibrio y, si `tocaRebalancear` lo pide y pasó al menos una
ventana desde el último reparto, llama `repartirPonderado`. Las páginas cuyo
dueño cambia reciben `ORDEN.ceder` en el dueño origen y entran en
`#cesiones`. Esas cesiones se aplican al empezar el `F0` siguiente, con los
dueños detenidos.

Una página nueva elige dueño con `duenoDeVecino` (distancia de Chebyshev) y
`duenoPaginaNueva`: se queda con el vecino si su carga más el peso no supera
el margen local, y si no, con el dueño menos cargado.

### 2.5 Percepción GPU y respaldo CPU

El perfil v32 no abre el broker. `ligarPercepcionV32` llama
`ligarGpuPercepcion` en [percepcion.ts](../src/world/gpu-nativo/percepcion.ts).
La sesión se crea si `hilos > 1` y `motor.percepcionV32`.
`CARTA_PERCEPCION_V32_SOLO_CPU=1` liga el objeto con `habilitada` falso: el
Philox de CPU sigue, sin lanzar CUDA. Cada mundo de dueño tiene su
`PercepcionGpu`. Comparten el índice de dispositivo, no un contexto.

`usar(lado, tick, filas)` devuelve falso, y el tick se queda en CPU, cuando:

- la sesión no está habilitada, `hilos === 1`, `tick < TICKS_PER_DAY` (2400,
  [mundo/tipos.ts](../src/world/mundo/tipos.ts)) o la sesión está en cierre;
- el reloj de backoff no ha vencido, o ese tick ya fue el esperado;
- no hay sesión y `filas < loteMinimo`.

`loteMinimoV32` lee `CARTA_PERCEPCION_V32_LOTE_MINIMO` y, si el valor no es un
entero positivo, usa 256. Por debajo no hay precalentamiento ni contexto
CUDA. Al cruzarlo, un worker abre el dispositivo, carga el PTX de
`FIRMA_PERCEPCION` y comprueba `abiDriver`.

`indiceGpuConfigurado` usa `CARTA_GPU_DISPOSITIVO` o 0. Solo acepta un entero
de 0 a 63. Otro valor devuelve `DISPOSITIVO_INVALIDO` (`codigo` −4) y la
apertura degrada a CPU. `VRAM_MIN_LIBRE_DEFECTO` es 512 MiB
(`512 * 1024 * 1024` en [dispositivo.ts](../src/world/gpu-nativo/dispositivo.ts)).
El precalentamiento pide el mismo piso.

`lanzar` valida los índices de parche en el host, sube el paquete con
`ResidenciaVram.subirSiSucia` y `StagingDoble` (slot `tick & 1`), lanza
`aplicar_parches` con bloque 64 por rango sucio y el kernel del lado con
bloque 32 (`kernels[1]` fauna, `kernels[2]` personas), copia el resultado a
host y graba `sesion.eventos[tick & 1]` en el stream de la sesión. Fauna y
personas del mismo dueño comparten ese stream. El comentario de la clase lo
dice: la GPU solo posee copias.

`recibir` espera el evento del tick una sola vez, confirma los tickets y
comprueba el eco de `Cabecera` (`tick`, `despacho`, `epoca`, `filas` como
`float64`). `fallar` suma las filas a `medidas.rechazadas`, retira la sesión
y el llamador sigue en CPU. Personas suma además `medidas.respaldos`.

Fauna, en [ley-fauna.ts](../src/world/ley-fauna.ts): en `F2`, si
`usar('fauna')`, `lanzarFauna(gpu, tick, actores, lectura)` guarda el
pendiente. En `F3`, `elegirLoteGpu` llama `recibirFauna` y acepta. Si no hay
lote GPU, y el objeto está ligado, `elegirFaunaV23` usa
`azarPhilox(semilla, tick, uid)`. Con un solo hilo no hay objeto ligado y el
azar compartido del mundo sigue igual. El comentario de `F3` dice que ese
Philox es el de la GPU, para que el regulador no cambie la trayectoria.

Personas, en [decision/percepcion.ts](../src/world/decision/percepcion.ts):
`#percibirNativo` corre en el percibidor durante `F2`. Si `usar('personas')`,
`lanzarPersonas` encola el kernel, `ventanasLote` se queda en CPU y
`recibirPersonas` completa candidatas y utilidades. `coherente` tiene que
cuadrar; si no, `fallar` y `PercibidorCpu` en el mismo tick.

El broker de [broker-percepcion.ts](../src/world/gpu/broker-percepcion.ts)
queda para el camino sin `percepcionV32`: un worker por GPU, control atómico,
`LIMITE_MICROS = 50000`. Si la reserva no cabe en el tick, ese tick se
percibe en CPU. `PercibidorBroker` envuelve `PercibidorCpu`. v30 apaga ese
camino al vaciar `CARTA_MOTOR_GPU` y quitar `CARTA_PERCEPCION_DUENOS`.

### 2.6 Addon y ABI

[addon.cc](../native/atlas-gpu/addon.cc) es N-API 9. [README.md](../native/atlas-gpu/README.md)
del addon describe la carga: `dlopen` de `libcuda.so.1`, sin `cudart` ni
`nvrtc`. Ningún error CUDA sale como excepción N-API. La respuesta es
`{ ok: true, ... }` o `{ ok: false, codigo, nombre, mensaje }`.

| Nombre | Código |
| --- | --- |
| `ARGUMENTO_INVALIDO` | −1 |
| `LIBCUDA_NO_DISPONIBLE` | −2 |
| `EXCEPCION_NATIVA` | −3 |
| `VRAM_INSUFICIENTE` | −10 |
| `DISPOSITIVO_NO_ABIERTO` | −11 |
| `ALINEACION_HOST` | −12 |
| `HANDLE_AJENO` | −21 |
| `ABI_KERNEL_INVALIDA` | −23 |
| `BIBLIOTECA_NO_FIJADA` | −24 |

`ptxPercepcion(k)` devuelve el PTX embebido: 0 `aplicar_parches`, 1
`percibir_fauna`, 2 `percibir_personas`. `cargarPtx` exige la firma
`{ nombre, args }` y, si el driver expone `cuFuncGetParamInfo`, compara el
ancho de cada parámetro. El barril
[index.ts](../src/world/gpu-nativo/index.ts) reexporta de
[addon.ts](../src/world/gpu-nativo/addon.ts) `cargarAddon`, `disponible`,
`errorCargaAddon`, `esError`, `listarDispositivos`, `reiniciarCacheAddon`,
`alineacionSab` y los tipos `AddonCrudo`, `ArgKernel`, `DispositivoInfo`,
`ErrorGpu`, `FuncionSpec`, `Resultado` y `TipoFirma`.

[percepcion_abi.cuh](../native/atlas-gpu/kernels/percepcion_abi.cuh):
`struct Cabecera { double tick, despacho, epoca, filas; }` ocupa 32 bytes.
Las páginas son 16×16. `celda_de` mira el vecindario 3×3 de páginas.
`campo` lee SoA `((celda >> 8) * campos + columna) * 256 + (celda & 255)`.

[philox.cuh](../native/atlas-gpu/kernels/philox.cuh) es Philox 4×32 de 10
rondas. Multiplicadores `0xd2511f53` y `0xcd9e8d57`. Incrementos de clave
`0x9e3779b9` y `0xbb67ae85`. El uniforme es la palabra por `2^-32`.
`azar_actor` parte `tick` y `uid` en mitades de 32 bits.
[philox.ts](../src/world/gpu-nativo/philox.ts) repite el mismo Philox4x32-10:
el producto alto se arma con mitades de 16 bits para que cada suma quepa en
la mantisa de `Number`, y `azarPhilox` devuelve `palabra / 2 ** 32`.

[percibir_fauna.cu](../native/atlas-gpu/kernels/percibir_fauna.cu): un hilo
por animal. Acciones `Reposo`, `Huida`, `Beber`, `Pastar`, `Cazar`,
`Explorar`. `EntradaFauna` ocupa `51 * 8` bytes, `Vecino` `21 * 8`,
`Decision` 56. El disco de lectura tiene radio 6 (`L = 13`). Los empates
salen de Philox.

[percibir_personas.cu](../native/atlas-gpu/kernels/percibir_personas.cu): un
hilo por persona, disco de radio 7 (`L = 15`), hasta 7 candidatas, y una red
12-8-12 con `softsign` si `slotCerebro` no es negativo. `EntradaPersona`
ocupa `31 * 8` bytes y `Persona` 64. `campo` lee el terreno con 7 columnas;
la columna 0 entra en la variable local `t`.

[aplicar_parches.cu](../native/atlas-gpu/kernels/aplicar_parches.cu) copia
rangos sucios de `f64` bit a bit. [residencia.ts](../src/world/gpu-nativo/residencia.ts)
guarda las tablas en VRAM. `subirSiSucia` copia el slot de staging y la
versión de subida solo se publica cuando el evento queda confirmado.

```mermaid
sequenceDiagram
  participant C as Coordinador
  participant P as Piscina
  participant D as Duenos
  participant G as PercepcionGpu
  C->>C: "F0 serie, cesiones, rebalanceo, Ley.F0"
  C->>P: "fase 1, TRAMO.percibir"
  P->>D: "F1, eco, F2"
  D->>G: "lanzar fauna y personas si usar"
  P-->>C: "pending en cero"
  C->>P: "fase 3, TRAMO.actuar"
  P->>D: "F3 recibe fauna, F4"
  D->>G: "recibir y aceptar, o Philox en CPU"
  P-->>C: "pending en cero"
  C->>P: "fase 5, TRAMO.aplicar"
  P->>D: "cola A y F5"
  P-->>C: "pending en cero"
  C->>P: "fase 6, TRAMO.publicar"
  P->>D: "cola C y F6"
  P-->>C: "pending en cero"
  C->>C: "publicar tabla, recoger, cronica, cerrar foto"
```

```mermaid
flowchart LR
  f2["F2 del dueno"] --> usar{"usar lado tick filas"}
  usar --> cpu["PercibidorCpu o percibir en CPU"]
  usar --> lanzar["lanzar"]
  lanzar --> parches["aplicar_parches bloque 64"]
  parches --> kernel["kernel del lado bloque 32"]
  kernel --> recibir["recibir eco de Cabecera"]
  recibir --> aceptar["aceptar"]
  lanzar --> fallo["fallar"]
  fallo --> cpu
  recibir --> fallo
  cpu --> f3["F3 o el mismo F2"]
  aceptar --> f3
```

<a id="3-fisica-cerrada-de-materia-y-libro-de-conservacion"></a>

## 3. Física cerrada de materia y libro de conservación

Los ocho elementos están en [naturaleza.ts](../src/shared/naturaleza.ts):
`ELEMENTOS = ['H', 'C', 'N', 'O', 'P', 'Si', 'Ca', 'Fe']`, `NE = 8`.
`ENERGIA` en [tipos.ts](../src/world/materia/tipos.ts) es el índice `NE` (8):
julios de energía de enlace más calor. El id 0 dentro de un par de garantía
es calor, no una sustancia.

### 3.1 `ArenaLotes`

[arena.ts](../src/world/materia/arena.ts) implementa `ArenaMateria` en la
clase `ArenaLotes`. La memoria la crean `crearArenasMateria` en
[reserva-materia.ts](../src/world/motor/reserva-materia.ts):

| Símbolo | Valor |
| --- | --- |
| `LOTES_POR_BLOQUE` | 256 |
| `RESERVA_LOTES_HISTORICA` | `2 ** 23` |
| `RESERVA_LOTES_MAXIMA` | `2 ** 26` |
| `DESBORDES_POR_LOTE` | 4 |
| `RANURAS` | 8 especies en línea |
| `BYTES_CONTENIDO` | 108 |
| `BYTES_IDENTIDAD` | 12 |
| `BYTES_POR_LOTE` | 120 |
| `MARCAS` | 4 |
| `ACTIVO` / `USADO` | 1 / 2 |
| `CELDAS_PAGINA` | 256 |

`validarReservaLotesMateria` exige un entero seguro entre el histórico y el
máximo, múltiplo de 256. `crearArenasMateria(lotes, separarComposicion)`
devuelve `lotes: PageArena`, `desborde: PageArena(4 * lotes)` y, si se pide,
`contenido: PageArena(lotes)`. F0 crece las columnas. El SAB nace sin
comprometer el máximo virtual.

`VistaDensaMateria` son vistas de longitud fija sobre el SAB. Quedan obsoletas
cuando el SAB crece. Quien las guarde tiene que llamar `vigente()` o pedir
`vistaDensa()` de nuevo tras F0. `generacion` sube en cada recreación.

Solo el dueño del lote lo muta (`Atomics.load` / `Atomics.store` sobre marcas,
primero, siguiente, físicas y el enlace de desborde). Leer un lote ajeno es
una carrera tolerada. Liberar un lote que aún tiene cuantos o calor es fatal
(I1). La ranura se reutiliza en una barrera, con `gen++`.

`Rol` en `tipos.ts`: Suelo 0, Agua 1, Vida 2, Aire 3, Roca 4, Tejido 5,
Reserva 6, Digestivo 7, Embrion 8, Objeto 9, Cadáver 10, Pieza 11, Mar 12,
Cielo 13. `VistaLote.fase` es 0 sólido, 1 líquido, 2 gas o 3 mezcla.

La API de mutación que cierra la cuenta: `mover`, `moverParte`, `aplicar`,
`garantizar`, `abonar`, `fuente`, `sumidero`. `aplicar` ejecuta una ecuación
hasta `veces` veces, recortada a existencias y a calor no negativo. `veces`
tiene que ser un entero seguro. Un resultado que pase de `2^53 − 1` es fatal
(I3) y no se redondea. Entre dueños la materia viaja como garantía dentro de
un `Intento`, no como un traslado de la struct del lote.

### 3.2 Libro

[libro.ts](../src/world/materia/libro.ts) y el comentario de `Libro` en
`tipos.ts`: un libro por hilo, tres `Float64Array(NE + 1)` llamados
`enVuelo`, `fuentes` y `sumideros`. Las `NE` primeras celdas son milimoles de
átomos. La última son julios.

Todo asiento es un entero seguro (`|v| ≤ 2^53 − 1`). Cualquier otra magnitud
lanza y no se redondea. `balanceDoble` suma en doble mientras la cota de
términos queda bajo `COTA_DOBLE = 2 ** 52`. Si no, `balancePares` suma en
`bigint`.

`plegarLibros` solo corre en F0, con los dueños detenidos (`Dueno.F0`). Suma
fuentes y sumideros de los hilos a los totales del mundo, pone a cero los
libros y deja el `enVuelo` total en el hilo 0. Un abono puede dejar negativo
el `enVuelo` local hasta ese pliegue. La suma global no puede serlo:
`sumarEnVuelo` llama `validarBalance`.

La igualdad, comprobada en `bigint` por `comprobarConservacion`:

```text
Σ lotes + Σ enVuelo = inicial + fuentes − sumideros
```

elemento a elemento y en energía. El fallo nombra la magnitud
(`ELEMENTOS[i]` o `energía`) y los dos enteros.

`registrarConservacion` da de alta el id `materia.conservacion`: carril `A`,
gravedad `dura`, alcance `global`, cada `TICKS_PER_DAY` ticks.

Las cuentas escalares de [mundo.ts](../src/world/materia/mundo.ts) son otra
contabilidad. `CUENTA` indexa sol, radiación, ignición, ciclo del agua y
átomos que cruzan el borde (`SOL` … `ESCORRENTIA`, y `EXTERIOR_AT` por
elemento). `NOMBRE_CUENTA` les pone unidad. No sustituyen los tres vectores
del `Libro`. `MundoMaterial` las acumula por hilo. `FISICA`, `T_DIA = 295`,
`T_NOCHE = 288` y `DT_LLUVIA = 4` fijan el forzamiento térmico de ese módulo.

### 3.3 Sustancias, piezas y cuerpos

[quimica.ts](../src/world/materia/quimica.ts) construye la sustancia desde el
grafo de enlaces. `construirSustancia` interna el id. `energiaSustancia` es
`-(Σ d·b + energiaRed(b))` cuando la clase es `Unidad`, y sin la energía de
red en otro caso. `propiedadesSustancia` calcula masa, volumen molar y el
resto de propiedades físicas solo desde la estructura (`nTot`, `nCore`,
`masa`, `volMolar` y los términos de oxidación que recorre). `ServicioQuimico.reaccion`
devuelve la reacción de dos sustancias a un nivel de temperatura, `null` si
no reaccionan, o `undefined` si queda encolada hasta la barrera siguiente.
Las sustancias nuevas salen de reacciones, por `internar`.

[paso.ts](../src/world/materia/paso.ts) es el integrador térmico del lote.
`pasoLote` avanza un lote con `dt` y `kappa`. `PASES_ENCADENADOS = 8`.
`medir` y `medirTermica` leen el estado (`atomos`, `T`, `V`).

[cuerpo.ts](../src/world/materia/cuerpo.ts) es el metabolismo.
`metabolizar`, `ingerir`, `beber` y `morir` pagan desde los lotes del cuerpo
(Tejido, Reserva, Digestivo, Embrión) a través de la arena. `crearCuerpo` y
`fundarCuerpo` parten de una `Plantilla`. `leyCuerpos` es la ley que el
motor engancha en cada fase.

[piezas.ts](../src/world/materia/piezas.ts) es la obra material. El
comentario de cabecera: el desgaste suelta átomos al suelo con su calor, y
una obra sin pieza no retiene materia. Constantes exportadas:

| Símbolo | Valor |
| --- | --- |
| `CONDUCTANCIA_PIEZA_J_POR_K_TICK_M2` | 0.25 |
| `FRACCION_FRACTURA_TERMICA` | 0.01 |
| `T_HOGAR_K` | 330 |
| `DENSIDAD_AGUA_KG_M3` | 1000 |
| `DENSIDAD_GRANO_KG_M3` | 750 |
| `FLUJO_CAPTACION_KG_M2_TICK` | 0.001 |
| `KG_POR_CUANTO_AGUA` | `(2 * masa_H + masa_O) / MG_POR_KG` con las masas de `TABLA` |

`PiezaColocada` es un punto con `lote`. `leyObra` es la ley de estructuras.
`colocarPieza`, `prestacionesDePiezas` y `depositarEnObra` mueven lotes de
rol `Pieza` o depósitos de agua y comida. Reexporta `AREA_OBRA_M2`,
`MASA_PORTANTE_KG_M2` y `COBERTURA_COBIJO` desde el módulo compartido de obra.

### 3.4 Invariantes

[registro-invariantes.ts](../src/world/registro-invariantes.ts) guarda
invariantes en un `Map`. `registrar` rechaza un id vacío, duplicado o una
cadencia que no sea un entero ≥ 1. `comprobar` es de solo lectura: sin región
mira el mundo; con `RegionRef` mira el chunk de `CHUNK_SIZE²`. `Gravedad` es
`dura` o `blanda`. `listaInvariantes` devuelve una copia.

[invariantes.ts](../src/world/invariantes.ts) registra, entre otras:

| Id | Carril | Gravedad | Qué exige |
| --- | --- | --- | --- |
| `materia.conservacion` | A | dura | La igualdad del libro, una vez por día, vía `registrarConservacion` |
| `motor-conservacion` | I-C | dura, global | La misma igualdad sobre el contexto de materia enlazado al mundo, más stock de átomos no negativo. La energía puede ser negativa: es química de enlace más calor. |
| `motor-garantias` | I-B | dura, global | Ninguna garantía vive más de 2 ticks. Con un solo dueño, `enVuelo` es 0 si no hay pendientes. Con varios, un libro local puede ser negativo mientras la suma global es cero. |

`comprobarInvariantes` recorre el registro. Una violación dura no crea ni
borra materia: deja constancia del descuadre con esperado y observado. El
cierre cotidiano lo hacen `fuente`, `sumidero`, `garantizar` y `abonar`. Lo
que entra o sale del mundo queda escrito en el libro. Liberar un lote ocupado
aborta el proceso de ese paso en vez de ajustar la cuenta.

```mermaid
flowchart TD
  quimica["quimica.ts construirSustancia"] --> sustancia["Sustancia atomos y energia"]
  sustancia --> arena["ArenaLotes"]
  paso["paso.ts pasoLote"] --> arena
  cuerpo["cuerpo.ts metabolizar"] --> arena
  piezas["piezas.ts leyObra"] --> arena
  arena --> libro["Libro enVuelo fuentes sumideros"]
  libro --> pliegue["plegarLibros en F0"]
  pliegue --> totales["TotalesMateria del mundo"]
  totales --> comprobar["comprobarConservacion"]
  libro --> comprobar
  arena --> comprobar
  comprobar --> reg["materia.conservacion y motor-conservacion"]
  cuentas["CUENTA de MundoMaterial"] --> reg
  reg --> registro["registro-invariantes.ts"]
```

<a id="4-persistencia-cinta-y-fotograma"></a>

## 4. Persistencia, cinta y fotograma

Esta sección se escribe en el Lote 2.

<a id="5-vista-publica-y-cliente"></a>

## 5. Vista pública y cliente

Esta sección se escribe en el Lote 2.
