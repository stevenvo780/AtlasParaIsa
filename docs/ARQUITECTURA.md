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

El mundo durable vive en `world.sqlite`. La cinta es otro árbol, `cinta/` junto a ese archivo o `CARTA_CINTA_DIR`, con índice propio y segmentos `CNT2`. Un fallo de cinta queda en `CintaMeta.estado` y el motor sigue. Un fallo de guardado pausa el mundo.

### 4.1 Base SQLite y tres slots

[store.ts](../src/server/store.ts) abre la base. `PRAGMA application_id` es `1128354388` y `user_version` llega a 5. Se aceptan las versiones 1 a 5. Otra marca, o columnas que no coinciden con `BASE_TABLES`, exige recuperación explícita.

Una base nueva fija `page_size=8192` y `auto_vacuum=INCREMENTAL` antes de la primera tabla. La escritura usa `journal_mode=WAL`, `synchronous=NORMAL` y `busy_timeout=3000`. El volcado del WAL se pide en bytes: `wal_autocheckpoint` vale `max(1000, round(16_384_000 / page_size))` páginas. En una base de 8 KiB son 2000 páginas, 16 384 000 bytes. Un corte de luz puede perder el último commit, como mucho `persistencia.cadaTicks` pasos, y la base no queda a medias. Si la base nueva dejó `auto_vacuum` incremental y ese guardado podó recibos, compactó `technology_stats` o podó la crónica, después del COMMIT pide `PRAGMA incremental_vacuum(256)`.

| Tabla | Clave y cuerpo |
| --- | --- |
| `snapshots` | `slot` PK; `body` TEXT, `digest` SHA-256, `saved_at` |
| `events` | `id` PK; `tick`, `body` |
| `inputs` | gesto confirmado: `id`, `fingerprint`, `tick`, `ordinal`, `body`, `result` |
| `sessions` | `hash` SHA-256 del token, `expires` |
| `metadata` | `key` / `value`, entre ellas `initialized` y `deep-checkpoint-saves-v1` |
| `chunks` | terreno dormido, PK `(key, tick)`, cuerpo `chunk-tiles-tuple-v1` |
| `legacy` | identidades, PK `id` |
| `snapshot_parts` | `digest` TEXT PK, `body` TEXT. El esquema 5 lo exige tal cual |
| `snapshot_matter` | `slot` PK, `world_digest`, `body` BLOB. STRICT. La crea el primer guardado completo |
| `snapshot_matter_parts` | `digest` PK, BLOB de 1 byte a `MAX_SNAPSHOT_MATTER_PART_BYTES` |

El esquema 4 instala el archivo de tecnología. `chunks` lleva el índice `chunks_by_tick`. El terreno dormido se archiva con `encodeArchivedChunk` y el digesto es el SHA-256 de esos bytes.

`SNAPSHOT_SLOTS` es `[0, 1, 2]`. El slot 0 es la cabeza. Si ese cuerpo se lee entero, cada guardado lo copia al slot 1 (`INSERT OR REPLACE INTO snapshots SELECT 1,… WHERE slot=0`), y el manifiesto de materia igual. El contador durable `deep-checkpoint-saves-v1` sube uno por guardado. Cuando `rotatesBackups` y ese contador es múltiplo de `DEEP_CHECKPOINT_EVERY_SAVES` (100), la misma copia llega al slot 2. `load()` recorre 0, 1 y 2 y adopta el primer eslabón que verifica entero. Tras un rescate, `slot0Readable` queda en falso: el guardado siguiente no pisa los respaldos con una cabeza ilegible.

`DEEP_VALIDATION_EVERY_SAVES` es 10. `assertWorld` completo corre en el primer guardado de cada proceso y luego uno de cada diez. El guardado completo (`Store.guardar`, con materia) lo fuerza siempre. Crónica, tecnología, terreno dormido e identidades se comprueban en cada guardado. `TECHNOLOGY_PRUNE_ROWS_PER_SAVE` es 16384 y `TECHNOLOGY_STATS_COMPACT_ROWS_PER_SAVE` es 2048. Los recibos no se podan por debajo de `TECHNOLOGY_RETENTION_MIN_TICKS` (`TICKS_PER_DAY`, 2400).

Dentro de `BEGIN IMMEDIATE`, antes de escribir, una sesión exigida que ya no vale lanza `SessionRevoked` y hace `ROLLBACK`. El gesto no queda confirmado.

### 4.2 Manifiesto `snapshot-parts-v5`

[snapshot-parts.ts](../src/server/snapshot-parts.ts) pagina el mundo. El digesto del manifiesto es el SHA-256 del JSON exacto.

| Símbolo | Valor |
| --- | --- |
| `SNAPSHOT_INLINE_TILE_LIMIT` | 32768 teselas. Por debajo, y sin guardado completo, el cuerpo es el JSON clásico de [snapshot.ts](../src/server/snapshot.ts) |
| `SNAPSHOT_PAGE_TILES` | 4096 teselas por página |
| `PAGE_BYTES` | 4 MiB por página. Un solo organismo puede llegar al tope UTF-8 de un string de JS |
| `SNAPSHOT_METADATA_BYTES` | 256 MiB. Cota del manifiesto heredado. El guardado completo crece hasta el tope de fila de SQLite |

El prefijo canónico es `{"snapshotEncoding":"snapshot-parts-vN","world":{` con N de 1 a 5.

| Codificación | Cuándo la elige `write` |
| --- | --- |
| `snapshot-parts-v1` | Teselas paginadas y organismos en el JSON del mundo |
| `snapshot-parts-v2` | Guardado completo (`v23.guardadoCompleto`): personas y animales en páginas JSON |
| `snapshot-parts-v3` | Además `snapshotPackedPeople`: personas `WPF1` |
| `snapshot-parts-v4` | `snapshotCompressedPeople` y pesos aún en la página: `WZP1` |
| `snapshot-parts-v5` | `snapshotSplitPeopleWeights`: personas `WPD1` y políticas `WGP1` en `policies` |

Las tres banderas las lee [main.ts](../src/server/main.ts): `CARTA_SNAPSHOT_PACKED_PEOPLE`, `CARTA_SNAPSHOT_PERSONAS_ZSTD` y `CARTA_SNAPSHOT_PESOS_SEPARADOS`. Si hay pesos separados, manda v5 aunque también esté pedida la compresión. Los animales siguen en JSON. v5 exige las claves `snapshotEncoding`, `world`, `tiles`, `people`, `animals` y `policies`.

`SnapshotReuseTicket` reutiliza páginas de teselas cuando el sello (`data_version`, `schema_version`, `temp.schema_version`) sigue siendo el del último COMMIT de esta conexión, no hay triggers y no toca el recodificado periódico. En el persistidor de hilo las teselas llegan planas, sin `ResidentTopologyOwner`, y el vale no reutiliza páginas de teselas. La caché de tramos de materia y el borrado de huérfanas por PK sí aplican. Cada 10 guardados completos se retira el vale y se recodifica todo.

### 4.3 Personas empaquetadas y políticas

[snapshot-packed-people.ts](../src/server/snapshot-packed-people.ts) guarda 212 pesos en `Float64` little-endian (`WPF1_WEIGHT_COUNT`, `WPF1_WEIGHT_BYTES`). La página no pasa de 4 MiB.

| Magia | Papel |
| --- | --- |
| `WPF1` | Cabecera de 16 bytes y filas con JSON exacto más pesos |
| `WPD1` | Igual, con los pesos aparte. Es el cuerpo de personas de v5 |
| `WZP1` | Cabecera de 8 bytes y una trama Zstd (nivel 1, `windowLogMax` 22) si achica el `WPF1` |

[snapshot-policy-pages.ts](../src/server/snapshot-policy-pages.ts) escribe `WGP1`: cabecera de 8 bytes (magia y conteo u32) y hasta `POLICY_UIDS_PER_PAGE` (1024) filas del mismo cubo. Cada fila es el UID en `Float64` y los 212 pesos. Los UID del cubo van en orden estricto. Una página que no cierra es `SnapshotSemanticError` y pide recuperación explícita. Una trama `WZP1` inválida es `SnapshotPhysicalError`.

### 4.4 Materia `VMAT` / `VMPT` y caché Zstd

[snapshot-matter-parts.ts](../src/server/snapshot-matter-parts.ts) parte el checkpoint de materia. `MAX_SNAPSHOT_MATTER_PART_BYTES` es 4 MiB, tope de cada parte y de la ventana Zstd al descomprimir.

Un cuerpo corto (a lo sumo el umbral) se guarda como `VMAT` v1 (`0x54414d56`) con CRC32. Si pasa el umbral, `prepare` llama a `codificarCheckpointEnTramos` y publica un manifiesto `VMPT` (`0x54504d56`):

| Campo | Tamaño |
| --- | --- |
| Magia y versión | 8 bytes. Versión 1 cruda, versión 2 si alguna parte va en Zstd |
| Longitud cruda del `VMAT` | `Float64` |
| SHA-256 del `VMAT` crudo | 32 bytes |
| Cada parte | u32 de longitud y SHA-256 del BLOB almacenado |

En v2 el bit alto de la longitud (`0x80000000`) marca Zstd. Se comprime un tramo crudo de al menos `MIN_BYTES_ZSTD` (64 KiB) con nivel −3, y solo si la trama es más corta que el crudo. Al leer se comprueba longitud, SHA-256, trama, cabecera `VMAT` v1, CRC32 y el SHA-256 del `VMAT` ensamblado.

La caché de tramos es de proceso, indexada por el SHA-256 del tramo crudo. Retiene como mucho `RETENCION_TRAMOS_MAX_BYTES` (64 MiB) de cuerpos almacenados del último `prepare` que terminó. Un tramo idéntico reutiliza cuerpo y digesto. La validación del checkpoint corre entera en cada preparación, y `write` sigue cotejando en SQLite cada parte cuyo digesto ya existe. Un `prepare` que aborta vacía la caché. `collect` borra las partes que ningún manifiesto de slot retiene, dentro de la misma transacción.

Fases que cierra el persistidor, en orden (`FaseGuardado`): `verificarCorte`, `prepararVmat`, `prepararMundoTecnologia`, `prepararSnapshot`, `abrirTransaccion`, `verificarCabeza`, `escribirArchivos`, `rotarRespaldos`, `empaquetarYEscribirSnapshot`, `sqlFinalYGc`, `commit`, `poscommit`.

### 4.5 Hilo `carta-guardado` y pausa

[guardado-worker.ts](../src/server/guardado-worker.ts) materializa el corte y hace el COMMIT fuera de la simulación. `PersistidorGuardado` admite un corte pendiente y una autorización a la vez. El escritor retiene como mucho `MAX_TICKETS_EN_VUELO` (2) tickets F64, y solo si los autorizó antes de transferir buffers. Si la base se revoca después, el corte se reconstruye en pleno (`reconstruidoFullPorRevocacion`). Una referencia que ya no corresponde a la base publicada lanza `RechazoBasePesosGuardadoError` y no hay COMMIT. Si el hilo ya recibió el corte y pierde el acuse, el error es `GuardadoIndeterminado`: el disco decide desde dónde reanudar. La base F64 compartida (`basePesosCorte`) está apagada por defecto; un fallo al publicarla después del COMMIT no revierte el guardado.

[fallo-guardado.ts](../src/server/fallo-guardado.ts) anota el rechazo en `guardado-fallido.log`, junto al `world.sqlite`, modo `0o600`. El texto sigue hasta 16 causas y nunca lanza. [app.ts](../src/server/app.ts) lo llama al pausar. [main.ts](../src/server/main.ts) escucha `pausada` y arma `programarReinicioPorPausa`. `CARTA_PAUSA_MAX_S` vacía vale `PAUSA_GUARDADO_MAX_S` (600). `0` deja el mundo en pausa. Un entero positivo se acota a `PAUSA_GUARDADO_TOPE_S` (`floor(2_147_483_647 / 1000)`). Al vencer el plazo el proceso sale con 75. `cancelar()` apaga el temporizador en un apagado controlado.

### 4.6 Cinta `CNT2`, niveles y fotograma

[cinta.ts](../src/shared/cinta.ts) fija el contrato. El tick es global. `CINTA.pasos` es `[4, 32, 300, 2400, 24000]`: ticks entre fotogramas de L0 a L4. 2400 es un día (`TICKS_PER_DAY`) y 24000 son diez. `fpsNormal` es 6. `velocidades` es `[0.5, 1, 2, 5, 10, 25]`. `maxFotogramas` es 120 por respuesta. `seriePaso` es 200 ticks. `CAMARA_CINTA_MAX` admite hasta 320 por 240 y 65 536 teselas.

[formato.ts](../src/server/cinta/formato.ts) escribe bloques `CNT2`. La cabecera ocupa 33 bytes: magia ASCII `CNT2`, nivel en el byte 4, número de fotogramas u32, `t0` y `t1` en `Float64`, CRC32 del directorio en el offset 25 y longitud del índice en el 29. Cada fotograma del índice ocupa 16 bytes (tick, máscara de campos, número de partes) y cada parte otros 16 (sector, bytes almacenados, bytes crudos, CRC32). Cada sector del directorio ocupa 33 bytes (cuatro `Float64` y un margen). El lado de sector es 64 teselas. El índice no pasa de 16 MiB y el escritor cierra antes de 15 MiB (`UMBRAL_INDICE`). Cada parte cruda, y la suma que se descomprime de un fotograma, queda bajo `MAX_CRUDO` (512 MiB). La parte se comprime con Zstd nivel 1 y `windowLogMax` 23, y se guarda cruda si la trama no achica. El sector 0 es la cabecera global y se lee con cualquier cámara. Personas y estructuras amplían el sector con un margen de una tesela.

[reducir.ts](../src/server/cinta/reducir.ts) aplica `DESCRIPCION_NIVEL` antes de codificar:

| Nivel | Paso | Qué entra en el fotograma |
| --- | --- | --- |
| L0 | 4 | Vista completa. Con cuantización, centésimas y `T` a medio kelvin |
| L1 | 32 | Personas y fauna sin telemetría corporal. Teselas en las bandas de `BANDAS` |
| L2 | 300 | Identidad y posición, terreno y bioma, obras, densidades de fauna |
| L3 | 2400 | Solo personas notables, densidades, obras y resúmenes. Sin teselas |
| L4 | 24000 | Obras, densidades y resúmenes. Sin personas ni fauna individuales |

[espejo-teselas.ts](../src/server/cinta/espejo-teselas.ts) recuerda, por coordenada, la tesela de L0 y lo último grabado en L1 y L2. Una clave entera de ±2¹⁴ cabe en un entero pequeño; hasta ±2²⁵ usa otro entero; fuera, la cadena `"x,y"`. El orden de la base L0 es el de entrada. El parche de cada nivel sigue el orden en que la coordenada se ensució.

[bloque-temporal.ts](../src/server/cinta/bloque-temporal.ts) junta el cuerpo en RAM hasta `PRESUPUESTO_CUERPO_BLOQUE` (16 MiB, o `memoriaCuerpoBloqueBytes`). Al pasarlo abre `.cnt2-<uuid>.tmp` con `wx+` y modo `0o600`, lo desvincula al momento y derrama ahí si el total cabe en `floor((libre - reservaDisco) / 2)`, donde `libre` es `bavail * bsize`. Si el destino del segmento no cabe junto al temporal, el cuerpo vuelve a RAM por ventanas de 1 MiB (`VENTANA_TEMPORAL`).

El fotograma que alimenta al escritor sale del anillo. [vista.ts](../src/server/cinta/vista.ts) exige el fotograma completo inicial de la época y `fotogramaAVista` produce el `Corte` de ese tick, con teselas cambiadas y bajas. [fuente.ts](../src/server/cinta/fuente.ts) reúne la serie y, al abrir época, `abrirArchivoDormidas` lee lo que `world.sqlite` ya tenía dormido. [tape-worker.ts](../src/server/tape-worker.ts), hilo `carta-tape`, lee ranuras con `Atomics`. `ajustarCadencia` duplica el paso L0 hasta `PASO_MAXIMO` (32) cuando el atraso del anillo pasa el umbral (la mitad de las ranuras, entre 1 y 8), y lo baja hacia `CINTA.pasos[0]` tras 2 s sin atraso. Un salto de fotograma binario de hasta 32 ticks, con `saltados`, se anota como laguna. La siembra va en lotes de 64 grupos y cede el hilo entre lotes. Un fallo de siembra se avisa y la cinta sigue: esas páginas caen al terreno generado.

### 4.7 Catálogo, siembra y poda

[catalogo.ts](../src/server/cinta/catalogo.ts) abre `cinta.idx.sqlite` con `user_version` 4, WAL, `synchronous=FULL`, claves foráneas y `busy_timeout=5000`. El segmento es `n{nivel}/seg-NNNNNN.cnt` y se cierra al llegar a `MAX_SEGMENTO` (64 MiB). Las tablas STRICT son `epocas`, `segmentos`, `bloques`, `bifurcaciones`, `lagunas`, `lagunas_poda`, `serie`, `hitos`, `catalogo`, `marcadores`, más `cuarentena` y `paginas_dormidas` (estas dos se crean sin subir la versión). Un bloque cuyo CRC no cierra, si se abrió con `verificar`, pasa a `cuarentena` y el lector lo salta. Al abrir se truncan los bytes de más del último segmento de cada nivel y se borran los `seg-*.cnt` que el índice no nombra.

[escritor.ts](../src/server/cinta/escritor.ts) confirma por nivel. L1 a L4 cierran el bloque a los 32 fotogramas (`FOTOGRAMAS_BLOQUE`). L0 cierra a `fotogramasBloqueL0`: 2 en el escritor directo (`FOTOGRAMAS_BLOQUE_L0`), 16 en el hilo si `CARTA_CINTA_BLOQUE_L0` falta (`BLOQUE_L0_HILO`), y nunca más de `MAX_FOTOGRAMAS_BLOQUE_L0` (32). La inactividad cierra L0 a los 900 ms y el resto de los niveles abiertos a los 30 s. `CARTA_CINTA_CUANTIZAR=0` graba la tesela exacta. Antes de cada append se llama a `podar`. Los flujos (serie, hitos, catálogo, dormidas del propio corte) reservan tres veces su tamaño estimado y también podan.

`sembrarDormidas` cuantiza, si el perfil cuantiza, y delega en el catálogo. El catálogo ignora un grupo si el linaje ya tiene una fila visible de esa clave en `tMundo`, descarta un grupo inválido con un aviso y escribe el resto en transacciones de `LOTE_SIEMBRA` (512) filas con `INSERT OR IGNORE`. Esta siembra no llama a `podar`. El presupuesto de 50 GB y la reserva de 4 GiB acotan la escritura ordinaria de bloques y flujos. La siembra inicial de páginas dormidas al abrir época queda fuera de ese pase.

[poda.ts](../src/server/cinta/poda.ts) exporta `RESERVA_DISCO` = `4 * 1024 ** 3`. `CINTA.topeBytes` es `50e9` (50 000 000 000). `CINTA.cuotas` es `[0.48, 0.24, 0.12, 0.08, 0.06]`: el 2 % que no está en las cuotas es el margen nominal del contrato. El escritor añade además `margen = min(16 MiB, max(64 KiB, floor(0.02 * tope)))`. Con el tope por defecto ese margen de escritura es 16 MiB. [main.ts](../src/server/main.ts) sustituye el tope si `CARTA_TAPE_TOPE_BYTES` es un entero positivo.

`podar` no borra el segmento más nuevo de cada nivel. En L0 tampoco borra un segmento que cubre un marcador vigente. [marcadores.ts](../src/server/cinta/marcadores.ts) guarda 5 marcadores por perfil y fija 14 días de L0 (`FIJACION_DIAS`, `FIJACION_TICKS = 14 * TICKS_PER_DAY`). Las cuotas por nivel son blandas cuando solo quedan el último segmento o los fijados. El límite efectivo es `min(tope, bytes ya contados + bytes del índice + libre - reservaDisco)`. Si aun así no cabe, se hace `wal_checkpoint(TRUNCATE)` y se ceden primero los huérfanos (`t0 > visibleHasta`) y luego los niveles más finos. Si sigue sin caber, el append lanza y el texto distingue disco y tope. Un hueco interior se anota en `lagunas_poda`.

### 4.8 Lectura

[lector.ts](../src/server/cinta/lector.ts) corre en los hilos de [lector-worker.ts](../src/server/cinta/lector-worker.ts), nunca en el hilo HTTP. El índice de bloques cabe en `CACHE_BYTES` (256 MiB). Las partes L0 reutilizables entre cámaras caben en 16 MiB o 256 entradas. Las páginas dormidas ya reducidas caben en 32 MiB. `TOPE_RESPUESTA` es 8 MiB: una parte que lo pasaría no entra y la respuesta lleva `hayMas`. Lo que lleva hasta el primer fotograma en o después de `t` entra siempre. La serie de `meta` se decima a 400 puntos. La cámara se valida contra `CAMARA_CINTA_MAX`. `nivel: 'auto'` elige el nivel más fino con cobertura. `formato: 'col'` manda teselas en columnas.

`LectoresCinta` reserva un hilo para metadatos y, por defecto, dos para tramos (`hilos` suma esos dos). `MAX_ESPERA` es 32 peticiones por clase. Cerrar el cliente pone un `Int32Array` compartido y el lector lo mira en cada fotograma (`AbortError`). El mundo que nunca estuvo activo lo pinta `Fondo`, generado en el hilo lector, sin abrir `world.sqlite`.

```mermaid
flowchart TD
  corte["Corte transferido"] --> guardado["carta-guardado"]
  guardado --> tx["BEGIN IMMEDIATE"]
  tx --> sesion["sesion vigente"]
  sesion --> rota["slot 1 y slot 2 cada 100"]
  rota --> partes["snapshot_parts y VMPT"]
  partes --> commit["COMMIT en slot 0"]
  sesion --> rechazo["ROLLBACK"]
  rechazo --> log["guardado-fallido.log"]
  log --> salida["salida 75"]
  anillo["Anillo de fotogramas"] --> tape["carta-tape"]
  tape --> reducir["reducir L0 a L4"]
  reducir --> cuerpo["CuerpoBloqueCinta"]
  cuerpo --> poda["podar tope y reserva"]
  poda --> seg["segmento CNT2"]
  siembra["sembrarDormidas"] --> dormidas["paginas_dormidas"]
  seg --> lectores["LectoresCinta"]
  dormidas --> lectores
```

<a id="5-vista-publica-y-cliente"></a>

## 5. Vista pública y cliente

[main.ts](../src/client/main.ts) carga [game.ts](../src/client/game.ts). La página muestra lo recibido y pide gestos. El servidor sigue siendo la autoridad del mundo. Con la cinta activa, el fotograma en pantalla lo dicta el reproductor y el WebSocket queda para gestos, fichas, recetas y la cabeza de la cinta.

### 5.1 Sesión, origen y gesto

[auth.ts](../src/server/auth.ts) guarda la contraseña como `scrypt:sal:digest`. La sal son 16 bytes en hex y el digest son 64 bytes de scrypt, también en hex. La contraseña de alta tiene entre 12 y 256 caracteres. `passwordVerifier` lee `access.scrypt` (o `CARTA_PASSWORD` fuera del repositorio) y compara con `timingSafeEqual`. Un registro que no casa con `scrypt:[a-f0-9]{32}:[a-f0-9]{128}` no arranca.

La cookie `carta_session` lleva un token opaco de 32 bytes en base64url (`makeToken`). En la tabla `sessions` se guarda `hashToken`, el SHA-256 hex de ese token, y `expires`. La cookie es `HttpOnly`, `SameSite=Strict`, `Path=/` y `Max-Age` de 14 días. `Secure` se añade cuando `options.secure` es verdadero. `sessionHash` solo acepta un token de 43 caracteres base64url.

[app.ts](../src/server/app.ts) empareja `Host` y `Origin` en `allowedOriginByHost`. El origen principal sale de `CARTA_ORIGIN`. `extraOrigins` añade pares y no relaja el empareje: el mismo host no puede tener dos orígenes. Con `secure`, el origen tiene que ser `https://`. Un `Host` ausente de la tabla responde 403. En `POST`, `PUT` y en el upgrade de `/ws`, `Origin` tiene que ser exactamente el origen de ese host. Con `secure`, cada respuesta lleva `Strict-Transport-Security: max-age=31536000`, más `nosniff`, `no-referrer`, `X-Frame-Options: DENY` y una CSP de `'self'`.

`POST /api/login` admite 6 intentos por clave de cliente cada 60 s y 600 en total. Una entrada válida revoca el hash anterior, inserta el nuevo con caducidad de 14 días y emite la cookie. El logout pone `Max-Age=0`. `/health` no pide sesión. El resto de `/api/` sí. El WebSocket cierra con 4001 cuando el hash deja de valer.

`parseGesture` acepta el gesto antes de encolarlo: id de 8 a 80 caracteres, clase `plant`, `invite`, `remember` o `command`, coordenadas enteras en ±10 000 000, y un `order` de la lista cerrada si es `command`. Hay como mucho 32 gestos pendientes y 64 por sesión cada 10 s. La sesión se vuelve a mirar al aceptar el lote y otra vez dentro de la transacción de guardado. Si se revocó antes del COMMIT, el paso no se confirma y el gesto sigue sin aplicar. En modo observador una orden directa responde 410.

### 5.2 WebSocket, espejo y contrapresión

El upgrade de `/ws` admite 12 sockets (`clients.size >= 12` responde 429). `maxPayload` es 4096 bytes. Cada socket admite 120 mensajes por cada 10 s. El acuse del `state` en vuelo no gasta ese cupo. Un mensaje de más cierra con 4008. La cámara del mundo en vivo pasa por `normalizeViewport` en [spatial.ts](../src/world/spatial.ts): como mucho 96 por 64, y si no viene ninguna, 40 por 28. `sendView` proyecta esa ventana. El directorio y el minimapa salen del espejo completo, que no se recorta a la cámara.

[gateway.ts](../src/server/gateway.ts) es la pasarela del worker `carta-simulation`. Aplica los espejos en serie y responde `espejoAplicado`. Pide otro como mucho cada `TURBO_MIRROR_MS` (250 ms). En observación con cinta, sin agencia y sin `CARTA_ESPEJO_SIEMPRE`, el espejo va espaciado: un visor con `subscribeMs` de 3 600 000 ms, o que aún no anunció su suscripción (`ESPERA_SUSCRIPCION_WS_MS`, 1200 ms), no cuenta como demanda. [sim-worker.ts](../src/server/sim-worker.ts) publica como mucho un espejo rutinario en vuelo. Si ya hay uno, incrementa `espejosEnVueloOmitidos` y la salud sigue por el pulso. En ese modo espaciado el espejo de observador espera `OBSERVER_MIRROR_MS` (5000 ms).

La contrapresión hacia el navegador está en `send` y `sendState`:

| Camino | Qué hace con un `state` |
| --- | --- |
| Sin acuse | Lo descarta si `bufferedAmount` pasa de 256 KiB |
| Con `/ws?ack=1` | Como mucho uno en vuelo. Los siguientes se aplazan y, al llegar el acuse, sale solo el mundo más reciente |
| Cualquiera | `bufferedAmount` por encima de 2 MiB más el `state` en vuelo termina el socket |

Un `state` más largo que `TROZO_WS` (64 Ki unidades UTF-16 del JSON) viaja en trozos. Si se comprime, el trozo es `TROZO_WS_COMPRIMIDO` (256 Ki unidades UTF-16). En producción el deflate se negocia y solo se usa hacia un cliente con acuse cuyo enlace no es de LAN. Un delta de menos de 2048 unidades va en claro. El servidor manda un latido cada `LATIDO_WS_MS` (3000 ms) si no hay nada en vuelo. Tras un paso largo, con clientes, el planificador cede `VUELTAS_CON_CLIENTES_WS` (2) vueltas de 1 ms. La vista de reserva, cuando nadie mira, se renueva cada `VISTA_RESERVA_PASOS` (100).

[connection.ts](../src/client/connection.ts) abre `/ws` y fusiona la cámara cada `VIEWPORT_COALESCE_MS` (150 ms), dentro del cupo de 120 mensajes. El silencio de 8 s cierra y reintenta, de 1 s a 30 s. Un gesto sin acuse a los 6 s se repite por `POST /api/gesture` con el mismo id. `setTapeMode(true)` pide `suscripcion` a 3 600 000 ms: el socket sigue vivo para fichas y recetas, y los `state` que aún lleguen no se entregan a la escena. Al volver al vivo se restaura la cadencia o se reabre el socket y se pide un `resync`.

[ritmo.ts](../src/server/ritmo.ts) mide el paso confirmado, no la cola del socket. `MedidorRitmo` guarda 240 marcas (`MAX_PASOS_RITMO`) en una ventana de `VENTANA_RITMO_MS` (10 s) y publica Hz como ticks partidos por el tiempo de pared de esa ventana. `app.ts` lo anota al confirmar el paso. El tope de la cola es `MAX_PASOS_RITMO_TOPE` (65 536).

### 5.3 Reproductor DVR

[dvr-player.ts](../src/client/dvr-player.ts) pide `GET /api/cinta/meta` y `GET /api/cinta/chunk` (el alias `/api/tape/*` sigue vivo). `nivel` sale en `'auto'`: el servidor elige el más fino que cubre `t`. Cada entrada de la cola conserva el nivel que la sirvió. El modo inicial es `paseo`, un tick de mundo por segundo de pared. `tiempo-real` avanza un segundo de reloj de mundo por segundo de pared: con `TICKS_PER_DAY` 2400, el tick dura 36 s y un fotograma L0 (paso 4) queda a 144 s. `ritmo` cuenta fotogramas del nivel en curso, `CINTA.fpsNormal` (6) a 1×, con las velocidades del contrato. `borde-vivo` sigue la cabeza. Un fotograma de otro nivel se entrega con `discontinuity`.

`DVR_LIMITS` acota la cola a 360 fotogramas. El trozo normal pide 90 y, desde 10×, `CINTA.maxFotogramas` (120). Se prefetchea por debajo de 45. El presente deja el cabezal a lo sumo `liveEdgeTicks` (60) por detrás de lo grabado. La cámara de la cinta usa `CAMARA_CINTA_MAX`, más ancha que los 96 por 64 del vivo. `bloqueL0` 16 y `minChunkCount` 32 hacen que un salto a mitad de bloque deje fotogramas útiles después de `t`. El trozo pide `formato: 'col'`.

Los deltas no se expanden al llegar. Al cruzar la cola, `applyClientTapeDelta` de [tape-delta.ts](../src/shared/tape-delta.ts) los aplica sobre la cadena de ese trozo. La base columnar se decodifica una vez. El paso atrás pide `n = 1` y `t = currentTick - 1`: el servidor devuelve el último fotograma en o antes de ese tick. Lagunas y huecos se saltan y se avisan. El marcador se guarda cada 5 s, cinco por perfil, en `localStorage` (`carta.cinta.perfil`).

[dvr-bar.ts](../src/client/dvr-bar.ts) pinta una fila: reproducir, hora, línea de tiempo y ritmo. El deslizador confirma el salto una sola vez. Mientras el dedo está abajo, `update` no reescribe el valor. Los nombres de nivel son «Detalle completo», «Sin telemetría», «Fauna en densidad», «Resumen diario» y «Resumen de 10 días». `game.ts` pone el paisaje en modo DVR, sin el colchón que interpola dos estados vivos, y vuelve a `setTapeMode(false)` al dejar la cinta.

### 5.4 Render híbrido

[landscape.ts](../src/client/landscape.ts) es el lienzo. En modo observador no hay `GpuTerrain` y el terreno sale por Canvas 2D cacheado. En modo completo, [gpu-terrain.ts](../src/client/gpu-terrain.ts) crea un lienzo WebGL2 detrás del overlay (`alpha`, sin antialias, sin depth, `powerPreference: high-performance`). El fragmento muestrea con `textureLod`. El nivel de mip lo elige `mipLevel` en CPU, la misma regla que el camino 2D. Un renderer de software (`swiftshader`, `llvmpipe`, `softpipe`, `software`, `microsoft basic render`) deja el WebGL inactivo, salvo `allowSoftwareWebGL`. Si el contexto se pierde, `render` devuelve falso.

`Landscape.render` llama a `gpu.render` fuera del mapa. Si devuelve verdadero, el terreno ya está en el lienzo WebGL y el 2D no lo vuelve a volcar. Si devuelve falso, o el nivel de detalle es el mapa, el mismo raster se dibuja con `drawImage` sobre el contexto 2D, eligiendo el mip horneado. Personas, fauna, obras, lotes y etiquetas se pintan en Canvas 2D. Las obras pasan por [structure-art.ts](../src/client/structure-art.ts) (`ART` 16, `PIXELES_POR_METRO` 8). El color de tesela y la escarcha salen de [terrain-field.ts](../src/client/terrain-field.ts): `TERRAIN_ART` es 16, `BRILLO_PLENO_K` 1800, `ESCARCHA_PLENA_K` 10 y la paleta cuantiza de 8 en 8. Lluvia y fase del día van en capas 2D con `mix-blend-mode: multiply`, por encima del WebGL. Las etiquetas van en otro lienzo, encima.

[tile-cache.ts](../src/client/tile-cache.ts) guarda trozos de 16 por 16 (`CHUNK_SHIFT` 4). El tope por defecto es `DEFAULT_MAX_CHUNKS` (256), 65 536 teselas. Cada `state` o delta pisa lo guardado. La caché solo mantiene visible lo ya visitado mientras el servidor responde a la cámara nueva.

### 5.5 Sonido

[soundscape.ts](../src/client/soundscape.ts) sintetiza en el cliente con Web Audio. No pide muestras al servidor. `analyzeSoundscape` lee la `WorldView` y la cámara y arma camas de viento, agua, lluvia, hogar, murmullo y noche, más foley paneado de obra, fragua, labranza, fauna y campanilla. El volumen por defecto del motor es 0,55. `MASTER_CEILING` es 1 y `MIX_CEILING_RMS` es 0,2. El limitador usa umbral −6 dB, ratio 20, ataque 3 ms y release 250 ms. `SpatialSoundscape.update` rampa las ganancias hacia `mixTargets`. Un silencio o una pestaña oculta suspende el contexto.

[sound-preference.ts](../src/client/sound-preference.ts) recuerda solo el silencio explícito, clave `carta.soundMuted` con valor `'1'`. Cualquier otro valor deja el sonido encendido. `armFirstGesture` escucha en captura, pasivo, `pointerdown`, `pointerup`, `touchend`, `click` y `keydown`, y llama a `resume` hasta que el contexto corre. Escape y los modificadores sueltos no cuentan.

### 5.6 Resúmenes y minimapa

[resumen-vivo.ts](../src/server/resumen-vivo.ts) recalcula cada `CADA_PASOS` (50) una lectura O(población) de tamaño fijo: fértiles, cortejos, preparaciones y reuniones, con `RESERVA_PARA_CRIAR` 0,1. Viaja en `RuntimeStats` y no escribe el mundo. [worldmap-service.ts](../src/server/worldmap-service.ts) resume cada chunk de 16 por 16 en 16 caracteres hex de una paleta de 4 por 4. El gateway lo cachea sobre el espejo y lo sirve en `/api/worldmap` sin volver a recorrer la simulación.

```mermaid
flowchart LR
  login["login scrypt y cookie"] --> origen["Host y Origin"]
  origen --> ws["WebSocket /ws"]
  ws --> cupo["12 visores y 120 mensajes"]
  cupo --> espejo["espejo con uno en vuelo"]
  espejo --> camara["proyeccion 96 por 64"]
  camara --> estado["state en vuelo o descarte"]
  estado --> enlace["Connection"]
  enlace --> vivo["Landscape en vivo"]
  enlace --> dvr["DvrPlayer nivel auto"]
  dvr --> deltas["applyClientTapeDelta"]
  deltas --> paisaje["Landscape"]
  vivo --> paisaje
  paisaje --> webgl["GpuTerrain WebGL2"]
  paisaje --> lienzo["Canvas 2D obras y respaldo"]
  paisaje --> audio["SpatialSoundscape"]
```

