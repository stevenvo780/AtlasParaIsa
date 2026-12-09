# Diseño V32 · CPU, GPU 0 y GPU 1 con estado residente en VRAM (T01)

Rama `sprint/v32-perfil`, sobre `main` `f752f9a1`. Perfil completo en
[`evidencia-2026-12-08/v32-perfil-subfases-t140400.json`](evidencia-2026-12-08/v32-perfil-subfases-t140400.json).
No toca `src/`: la instrumentación se parcheó en el JS compilado de una copia en `/tmp`, y esa copia se borró al terminar.

## 0. Conclusión

1. **El paso de `T140400` no está limitado por la aritmética que una GPU acelera.**
   - El tiempo de CPU de los 16 dueños es de **938 ms/tick**. Se reparte así: fauna 40 %, materia `eco` 20 %, cinta y publicación 22 %, personas 9 % y cuerpos 5 %.
   - Dentro de `eco` y del metabolismo, el **≈ 60 % del tiempo propio son accesores de `ArenaLotes`**: `contenidoFisico`, `escribirFisico`, `cuantos`, `especies`, `enlazarExtra` y `reservarEn`. Es coste de la disposición de los datos, no de cálculo.
2. **El 41,6 ms de `eco` que midió V31-F3 era el máximo entre dueños, no el trabajo de `eco`.**
   - Cada página da su paso material una vez cada `cadenciaMateria` = 60 ticks, y ese paso cuesta ≈ 55–61 ms de CPU.
   - Un dueño tiene `eco` activo en el 18,8 % de sus ticks y casi nulo en el resto.
   - El camino crítico de CPU es de **122,0 ms**, frente a una media por dueño de **58,6 ms**. Con `eco` alisado sería de **85,4 ms**.
   - **El desequilibrio de 1,6 es ese pico, no un error de pesos.**
3. **Lo que puede ir a GPU sin tocar la materia es la percepción y la elección** de fauna y personas.
   - Son 211,6 ms/tick, el 22,6 % del trabajo a 1× y el 17,5 % a 5×.
   - Es de solo lectura, así que no afecta a la conservación.
   - Es el primer frente GPU (T03).
4. **A escala, el cuello es la materia.**
   - `eco` más el metabolismo, ambos limitados por la arena de lotes, pasan del 41 % (1×) al **51 %** (5×).
   - La materia residente en VRAM exige primero una **disposición densa en enteros** (T04a, también útil en CPU) y después kernels con balance exacto verificado (T04b).
5. **GPU 1 no está disponible hoy.**
   - `cuCtxCreate` devuelve `CUDA_ERROR_OUT_OF_MEMORY`: le quedan 9 MiB libres de 6 GiB, ocupados por un proceso que no se ve desde este contenedor.
   - Va en PCIe gen2/gen3 x4.
   - El diseño no la pone en el camino crítico. Si se libera, hace de auditor de sombra y pone al día las páginas dormidas (§5.6).
6. **GPU 0 está compartida.**
   - Un trabajo ajeno la mantiene al 90–99 % de uso con ~11 GB ocupados.
   - Cada sincronización tiene una mediana de 5 µs, pero una cola p99 de 1,3–1,7 ms.
   - Como máximo una sincronización por dueño y tick, y fuera de bucles.

**Recomendación.**
- Un addon N-API C++ que carga `libcuda.so.1` con `dlopen`, con PTX precompilado y NVRTC de respaldo, y memoria pinned de staging sobre `SharedArrayBuffer` con doble búfer por dueño.
- Orden:
  - T02: cimiento sin cambio de comportamiento.
  - T03: percepción y elección en GPU 0.
  - T04a: alisado de `eco` y materia densa en CPU.
  - T04b: kernels de materia con balance entero.
- El reparto de fases de `eco` (LPT) y la capa densa rinden **más que la GPU a 1×** y son requisito para que la GPU rinda a 5×.

## 1. Método y límites

- **Mundo.**
  - Es una copia sellada (`chmod 444`) de `AtlasParaIsa-anexo/mundos/v30-1-20261207-1747/world.sqlite` en `/tmp/v32-perfil/`, con sha256 `bf8cbcdd…ac3`.
  - Contenido: `T140400`, 313 habitantes, 1.382 animales, 50.176 teselas, 196 chunks residentes de 437 descubiertos y 737 obras.
  - El original solo se leyó con `cp`.
- **Release.** `npm run build` de `f752f9a1` en el worktree, copiado a `/tmp`. Instrumentación parcheada en el JS de la copia:
  - Por dueño y tick, la pared (`performance.now`) y la **CPU propia del hilo** (`/proc/thread-self/schedstat`) de cada ley×gancho, de cada cola y de cada tramo.
  - Un muestreador de `SharedArrayBuffer` en el worker de simulación. Hace un inventario por campo y compara los bytes de fin de tick k con los de k+1.
  - `--cpu-prof` a 2 ms en los 16 dueños.
- **Banco.**
  - Copia de `scripts/perf/banco-motor-servicio.mjs` con perfil V30 (16 dueños, CPU) y `BANCO_CPU_SOLO=1`, sobre 400 pasos.
  - Prioridad: `taskset 6-15,22-31`, `chrt -i 0`, `ionice -c3` y `nice 19`.

| Corrida | Qué mide | Hz | Carga de la torre |
|---|---|---|---|
| A | pared por ley y perfil del hilo principal | 4,98 | 37,5 |
| BC | CPU por hilo (cifras de referencia de este documento) | 4,97 | 31,9 |
| D | perfil V8 de los 16 dueños | 5,28 | — |
| E2 | inventario de SAB y bytes sucios (para el coordinador entre ticks; sus Hz no cuentan) | 4,46 | — |

- **Límites.**
  - La torre estaba compartida y la prioridad era `SCHED_IDLE`. Los ms absolutos salen ≈ 1,5 veces los de V31-F3, que usó `nice 16` y llegó a 7,48 Hz. Lo que vale son las proporciones y los cocientes.
  - Hay una corrida por configuración. El mundo es irrepetible en paralelo libre (Constitución I).
  - Las columnas de `TablaOrganismosSoA` no entraron en el muestreador, porque capturan el constructor de SAB al evaluar su módulo. Su tamaño se estima con `COLUMNAS_FIJAS` (`motor/contratos.ts:65`).

## 2. Perfil por sub-fase (CPU de hilo, media por tick)

### 2.1 Tramos y camino crítico

| Tramo | Máximo entre dueños (ms) | Media por dueño (ms) | Suma de los 16 (ms) |
|---|---|---|---|
| percibir (F1 + **eco** + F2) | **69,3** | 22,4 | 359,0 |
| actuar (F3 + F4) | 28,7 | 21,1 | 338,1 |
| aplicar (cola A + F5) | 1,9 | 0,9 | 14,8 |
| reunir (corte) | 3,2 | 2,0 | 32,3 |
| publicar (cola C + F6 + terreno + fotograma) | 18,9 | 12,1 | 193,9 |
| **Camino crítico (Σ de los máximos)** | **122,0** | 58,6 | 938,1 |

- **Máximo por dueño de la suma de tramos: 109,1 ms.**
  - De los 122,0 − 58,6 = 63,4 ms de desequilibrio, 46,9 están en el tramo `percibir`.
  - En el 85 % de los ticks (347 de 408), el exceso del dueño más lento sale de `eco`.
- **Con `eco` sustituido por su media por dueño, el camino crítico baja a 85,4 ms (−30 %).**
  - Es una cota: alcanzarla exige partir el paso de una página, porque una sola página ya cuesta ≈ 55 ms (§4.1).

### 2.2 Las leyes que pesan (CPU, ms por tick)

| Clave | Suma de los 16 dueños | Máximo de un dueño | Qué es |
|---|---|---|---|
| `f:F4` | 210,9 | 23,2 | fauna actúa; `metabolizar` es el 74,5 % |
| `w:eco` | 183,4 | **61,4** | paso material de las páginas que vencen |
| `f:F2` | 145,3 | 14,9 | percepción de la fauna |
| `escribirFoto` | 124,0 | 12,6 | fotograma de cinta por dueño |
| `b:F4` | 47,0 | 6,3 | cuerpos de las personas (metabolismo) |
| `act:F3` | 45,3 | 7,9 | elección de las personas (`choose`) |
| `publicarTerreno` | 42,3 | 4,6 | sincroniza la vista de terreno percibido |
| `T:5` reunir | 32,3 | 3,2 | `publicarCorte` (vistas del corte y `v8.serialize`) |
| `act:F4` | 20,8 | 3,1 | personas actúan |
| `act:F2` | 13,7 | 2,1 | percepción de las personas |
| `f:F6` | 10,7 | 1,5 | fauna escribe su fila |
| `adoptarMigrantes` | 8,1 | 4,3 | |
| `f:F3` | 7,2 | 1,3 | fauna elige |
| resto (s, n, t1, t2, trueque, colas…) | < 4,3 cada una | | |

### 2.3 Dentro de cada sub-fase (perfil V8 de los 16 dueños, % de la sub-fase)

**a) `eco`** (`materia/ley-mundo.ts:473`).
- Por inclusión:
  - `vivir` 54,2 %: `crecer` 37,7 %, `caer` 15,9 %, `moverUnidades` 14,9 %.
  - `pasarDespues` 33,5 %.
  - `quimicaSuelos` → `pasoLote` 28,7 %.
  - `moverParte`/`transferir` 48,1 % (atraviesa las anteriores).
- **Por tiempo propio:** `contenidoFisico` 20,0 %, `escribirFisico` 16,2 %, `cuantos` 7,5 %, `enlazarExtra` 4,7 %, `pase` 4,6 %, `reservarEn` 4,0 %, `duenoDe` 3,9 %, `especies` 3,4 %. El ≈ 60 % son accesores de la arena empaquetada (`materia/arena.ts`).
- Lo que pide el encargo y no pesa:
  - `climaEn` y el forzamiento son menos del 1 %.
  - La conducción térmica, que es `termostato` dentro de `pasarDespues`, queda fuera del top.
  - `pasoObra` es de la ley `t2` y pesa 3,3 ms de suma.

**b) `actuar`.**
- `f:F4`: `actuar` 87,3 %.
  - `metabolizar` 74,5 %: `moverParte` 39 %, `excretar` 30 %, `pasoLote` 13,8 %.
  - `alimentarse` 8,2 %.
- `act:F3`: `elegirPersona` → `choose` (`decision/personas.ts:88`) 81,9 %.
  - Dentro: `comidaEnCelda` 14,5 %, `filtrarCerca` 8,7 %, `listarCadaveres` 7,7 %, `obraCercana` 7 %.
- La red de política (MLP 12→8→12, `evaluatePolicySingle` en `decision/personas.ts:914`) **no figura entre las 40 funciones de mayor coste de `act:F3`**.
- Su preparación sí pesa en `act:F2`: `prepararCerebros` 15,1 % y `localPolicyObservation` 9,8 %.
- `decidirFauna` (`elegirFaunaV23`) es `f:F3`, con 7,2 ms de suma.

**c) `percibir`.**
- `f:F2`: `percibir` (`ley-fauna.ts:411`) 82,7 %.
  - `aguaVecina` 25,6 %, `cercanos` 16,1 %, `propia` 13,7 %, `aguaPotable` 11,1 %, `celda()` de `terreno-percepcion` 10,9 %, `prepararYo` 9,9 %, `energiaCarrona` 7,0 %.
  - Es casi todo búsqueda indirecta de campos por celda, por mapas e índices, más los vecinos.
- `act:F2`: `#percibir` de `decision/percepcion.ts`.
  - `capturar` → `capturarDisco` 48 %, `lanzar`/`percibirLote` 23 %.

**d) `aplicar` (las cifras de V31 lo agrupan con `publicar`).**
- La aplicación atómica de intentos es diminuta: colas A, B, C y M suman 4,2 ms.
- El grueso es la emisión.
- `escribirFoto` 124 ms:
  - `emitir` 80,8 %.
  - Dentro de `emitir`: `#resumenDueno` 38,1 %, `proyectarMundoV23` 34,6 %, `proyectarLotes` 21,7 %, `v8.serialize` 10,8 %.
- `publicarTerreno` 42 ms:
  - `sincronizarPagina` → `#sincronizar` 91,6 %.
- `publicarCorte` 32 ms:
  - `capturarVistasV23` 70,4 % y `serialize` 16,8 %.

**e) `esperaBarrera`.**
- La telemetría la calcula como `pared del tick − F0 − máximo por dueño de su suma` (`coordinador.ts:1268`). No es la espera de los rápidos por el lento.
- Medido:
  - (Σ de los máximos por tramo) − (máximo de las sumas) = 122,0 − 109,1 = 12,9 ms de CPU. Sale de que el dueño lento cambia de un tramo a otro.
  - El resto, ≈ 22–27 ms de pared, son despertares de barrera y cola de ejecución. Con `SCHED_IDLE`, la cola acumula 113 ms/tick en `actuar` y 72 ms/tick en `percibir`, sumando los dueños.
- **Por qué el dueño lento tarda ≈ 2 veces la media.**
  - Le toca una página de `eco`: media 60,9 ms y p50 53,4 ms cuando está activo, máximo 213 ms.
  - Ningún dueño es lento de forma estable. El 7 lo es en el 16 % de los ticks, el 13 en el 10 % y el 15 en el 9 %.
- **`rebalanceo` no puede corregirlo.**
  - `#rebalancear` (`coordinador.ts:825`) reparte con `pesoPagina = 1 + 4·personas + fauna + lotes/64` (`rebalanceo.ts:150`). Es una media estática por página.
  - El coste de `eco` es un pulso de 1/60 de ciclo de trabajo, que ningún peso medio puede igualar tick a tick.
  - La cabecera de `rebalanceo.ts` habla de «coste medido (EMA de ms de pared)», pero el código usa conteos.
  - Las constantes de `shared/naturaleza.ts:434-452` (`UMBRAL_DESEQUILIBRIO` 1,3, `PESO_EMA` 0,25) no intervienen en el pico.

## 3. Dimensiones, memoria y bytes sucios

### 3.1 Memoria compartida viva (worker de simulación, E2)

295,6 MiB en 259 SAB. Los grandes:

| Campo | MiB | Notas |
|---|---|---|
| `materia.lotes` | 119,2 | 120 B por ranura de lote (108 de contenido + 12 de identidad) |
| ranuras de cinta (`server/sim-worker.ts`, `descriptorCinta`) | 63,1 | 16 SAB, uno por dueño |
| colas de buzón (`buzon.ts:29`) | 35,7 | 65 SAB |
| `materia.cant` | 17,9 | desborde de cantidades, f64 |
| `materia.siguiente` | 12,9 | 2 arenas |
| enlaces de las 3 `PageArena` | 12,9 | |
| `materia.esp` | 8,9 | |
| `materia.celda` | 8,0 | |
| `materia.dueno` | 4,0 | |
| 7 campos de terreno percibido | 7 × 1,11 | `terreno`, `comida`, `aguaPotable`, `madera`, `piedra`, `humedad`, `vegetacion`; f64 por celda, 568 páginas de capacidad |

- **Dimensiones:** 192–199 páginas activas, **≈ 180.000–188.000 lotes** en páginas activas y 520 páginas de materia dadas de alta.
- **Frente de organismos** (estimado):
  - Fila fija de 175 B más 16 B de fauna. Cerebro de 1.888 B por persona, con f64.
  - 1.695 filas vivas suman ≈ 0,3 MiB por lado (fijo) más ≈ 0,6 MiB de cerebros.
- **A 5×:** con 2.000 chunks y 7.500 organismos, la materia lineal en páginas es de ≈ 1,7 GiB en la disposición actual. El frente queda en ≈ 1,5 MiB por lado.

### 3.2 Lo que cambia por tick (pares de fin de tick k → k+1, 16 muestras)

| Grano | Media | p95 |
|---|---|---|
| páginas de 4 KiB tocadas | 4.524 (17,7 MiB) | — |
| **líneas de 64 B cambiadas** | **2.082 KiB** | 3.482 KiB |

| Campo | KiB/tick (64 B) | Páginas de 4 KiB |
|---|---|---|
| `materia.lotes` | 726 | 2.496 |
| `materia.cant` | 493 | 810 |
| ranuras de cinta | 248 | 63 |
| `materia.esp` | 173 | 315 |
| colas de buzón | 157 | 78 |
| `materia.siguiente` | 155 | 329 |
| enlaces de `PageArena` | 103 | 262 |
| **7 campos de terreno percibido** | **38** | 52 |

- **La materia es el 74 % de lo sucio, y está dispersa.**
  - Una línea de 64 B cambiada arrastra 4 KiB: 8,7 veces de amplificación con grano de página.
  - Por eso **no se espejea la arena de lotes tal cual en VRAM** (§5.4).
- **Lo que necesita la GPU de T03 cambia ≈ 200 KiB/tick a 1×:**
  - 38 KiB de campos de terreno;
  - ≈ 94 KiB del frente caliente: `x`, `y`, `chunk`, `accion`, `objetivo`, `decideEn` y `cuerpo`, que son 57 B × 1.695 filas;
  - ≈ 40–60 KiB de campos derivados (§5.3).
- A 5× serían ≈ 1 MiB/tick. Con pinned a 28 GB/s eso son **≈ 7 µs (1×) y 37 µs (5×)** de PCIe.

## 4. Hardware medido (`/tmp/v32-perfil/cuda-bench`, addon N-API, `dlopen libcuda.so.1` y NVRTC 12.8)

El addon se compiló con `g++ -shared -fPIC -O2 -std=c++17 -I/usr/include/node -I…/cuda_runtime/include -I…/cuda_nvrtc/include addon.cc -o cudabench.node -ldl`, sin `nvcc`, sin `node-gyp` y sin cudart.

### 4.1 GPU 0 (RTX 5070 Ti, `sm_120`, PCIe gen5 x16, 4,1–4,9 GiB libres, uso ajeno 90–99 %)

| Medida | Mediana | p99 |
|---|---|---|
| `cuInit`, `cuCtxCreate` | 30–41 ms, 160–179 ms | |
| NVRTC a PTX `compute_120` más carga | 21–24 ms (en frío 73 ms) | |
| `cuLaunchKernel`, solo encolar | 1,2–1,9 µs | 2,6–7 µs |
| lanzar más `cuStreamSynchronize` | 5,2–5,8 µs | **1.288–1.630 µs** (media 66 µs) |
| `cuMemHostRegister`: 256 KiB / 4 MiB / 64 MiB | 0,05 / 0,12 / 1,3 ms | |
| H2D pinned: 16 KiB / 256 KiB / 4 MiB / 64 MiB | 15 µs / 12 µs (21,8 GB/s) / 148 µs (28,3 GB/s) / 2,06 ms (32,6 GB/s) | |
| D2H pinned: 256 KiB / 4 MiB | 12 µs / 147 µs (28,6 GB/s) | |
| H2D paginable: 4 MiB / 64 MiB | 293 µs (14,3 GB/s) / 7,5 ms (8,9 GB/s) | |
| ciclo de 64 KiB H2D + kernel + D2H + sync, pinned | **13 µs** | 1,5 ms (media 394 µs) |
| el mismo ciclo, paginable | 1,18 ms | 2,1 ms |

- `y = 2x + 1` dio 0 errores en todas las pruebas.
- Un `Worker` escribe en el SAB registrado, la GPU lo procesa y el worker lee el resultado sin errores, sobre 4 MiB (1.048.576 floats).
- **El SAB no viene alineado a página:** `base mod 4096 = 16`. Hay que reservar 8 KiB de más y usar una vista alineada.
- `ulimit -l` es de 8 MiB y aun así se registraron 64 MiB.
- Las colas p99 de ≈ 1,5 ms se deben al reparto de tiempo con el trabajo ajeno, que no se pudo aislar ni identificar desde el contenedor.

### 4.2 GPU 1 (RTX 2060, `sm_75`, PCIe gen2 x4 actual, máximo gen3 x16)

- `cuInit` funciona. **`cuCtxCreate` falla con `CUDA_ERROR_OUT_OF_MEMORY` (code 2).**
  - Hay 5.745 de 6.144 MiB ocupados, 9 MiB libres y uso del 0 %.
  - El dueño de esa memoria no se ve desde este contenedor.
  - No se probó nada de esa tarjeta después del contexto.
- Aunque se libere:
  - el enlace x4 da ≤ 2 GB/s (gen2) o ≤ 3,9 GB/s (gen3);
  - `sm_75` tiene FP64 a 1/32.

## 5. Arquitectura V32

### 5.1 Ley de Amdahl con lo medido

| | 1× (`T140400`) | 5× (1.500 habitantes, 6.000 animales, 2.000 chunks; lineal por impulsor) |
|---|---|---|
| CPU de los 16 dueños (ms/tick) | 938 | ≈ 5.400 |
| media por dueño | 58,6 | ≈ 337 |
| percepción y elección (`f:F2`, `f:F3`, `act:F2`, `act:F3`): solo lectura, apta para GPU | 211,6 (22,6 %) | ≈ 945 (17,5 %) |
| materia limitada por la arena (`w:eco` + `b:F4` + 74,5 % de `f:F4`) | 387,5 (41,3 %) | ≈ 2.760 (51,2 %) |
| cinta y publicación (CPU por naturaleza: serialización) | 203,7 (21,7 %) | ≈ 1.100 (≈ 20 %) |
| páginas de `eco` por dueño y tick | 0,20 | 2,08 |
| E[máximo de páginas de `eco` por tick] con la sal actual | 1,24 | **4,96** |
| ese máximo con reparto LPT de fases | 1 | **3** |

- **Techo de Amdahl.**
  - Aunque toda la materia y la percepción fueran gratis en GPU, la cinta, la publicación y el resto (≈ 30 %) limitan la mejora del trabajo por dueño a ≈ 3,3 veces.
  - Subir de ahí exige que la cinta se proyecte solo por cambios. Es CPU, fuera de V32.
- **1×.**
  - T03 quita ≈ 150 ms de los 211,6 de la suma. Al camino crítico le resta ≈ 10–15 ms, porque los máximos no se suman.
  - LPT resta ≈ 13 ms del pico de `eco`.
  - **Objetivo: de 122 a ≈ 95–100 ms de CPU, de +20 % a +25 % de Hz.**
- **5×.**
  - Solo CPU: ≈ 337 ms de media por dueño, más un pico de `eco` de ≈ 5 × 55 ms. Da menos de 2,5 Hz.
  - Con T03, T04a y T04b: la percepción y el 80 % de la materia salen de la CPU y el pico de `eco` desaparece del camino crítico.
  - **Objetivo: ≈ 150–170 ms por dueño, ≈ 6 Hz.**
  - Las proyecciones a 5× son cotas de orden, no mediciones.

### 5.2 Frontera

| Dónde | Qué | Por qué |
|---|---|---|
| **CPU**: 16 dueños, autoridad | intentos y colas, actuar y mover (`f:F4` y `act:F4` salvo la química), metabolismo hasta T04b, nacimientos y muertes, comunidades, técnica y obra, todo el libro de materia, cinta, publicación, guardado | muta estado con orden propio (`barajar`, buzones) y asienta átomos. La GPU nunca es autoridad (`motor/contratos.ts:360`). |
| **GPU 0** (`sm_120`, 16 GiB, compartida) | T03: percepción y elección de fauna y personas. T04b: química y flujos de las páginas densas, en enteros, más la reducción de balances | paralelo por actor o por celda, con estado residente que cambia unos KiB por tick |
| **GPU 1** (`sm_75`, 6 GiB, x4) | nada en el camino crítico. Si se libera: auditor de sombra y puesta al día de páginas dormidas | hoy no admite ni un contexto; con enlace x4, solo trabajos tolerantes a latencia |

### 5.3 Estado residente en VRAM (GPU 0)

Todo en SoA. Cada columna está alineada a 256 B en el dispositivo y se indexa por la misma ranura que en el host. El dispositivo no tiene punteros.

| Tabla | Contenido | 1× | 5× | Qué se sube cada tick |
|---|---|---|---|---|
| `R_TER` | los 7 campos de terreno percibido (f64 por celda, índice `pagina·256 + celda`), `paginaX/Y`, `duenoChunk` | 7,8 MiB | ≈ 80 MiB | páginas cuya `versionVisible` cambió: 38 KiB medidos |
| `R_DER` | derivados por celda para la percepción: `aguaVecina`, `aguaAbierta`, `carronaJ`, `pastoJ`, `ocupacion` (huella), `propia` (dueño i16) | ≈ 5 MiB | ≈ 50 MiB | celdas de páginas que pasaron `eco` más las celdas tocadas en F4/F5; estimado en 40–60 KiB |
| `R_FRE` | `COLUMNAS_FIJAS` + `FAUNA_ANCHO` del frente publicado (un lado; el doble búfer ya existe en el host) | 0,32 MiB | 1,4 MiB | columnas calientes de las filas `vivo`: 94 KiB. `genoma` y `rasgos` solo al nacer o adoptar |
| `R_CER` | `politica` (212 f64), `sesgo` y `observacion` por persona | 0,6 MiB | 2,8 MiB | `sesgo` y `observacion` (≈ 30 KiB); `politica` al nacer y al aprender |
| `R_IDX` | rejilla de organismos por celda: ordenación por conteo, en el dispositivo | 0,1 MiB | 0,5 MiB | nada: se construye con `R_FRE` |
| `R_MAT` (T04b) | materia densa: cuantos `int64[celda][ranura de sustancia]` para suelo, charca y vida, más aire, mar y cielo por página, con paleta de ≤ 16 sustancias por página | ≈ 50 MiB | ≈ 500 MiB | nada en estado estacionario: la GPU es dueña de su copia y la CPU recibe deltas verificados (§5.5) |

- **Bajada:** 24 B de decisión por animal (`accion` u8, `destino` i32, `presa` Ref f64, `utilidad` f32) y 64 B por persona.
  - 1×: 1.382 × 24 + 313 × 64 = **53 KiB/tick**.
  - 5×: ≈ 240 KiB/tick.
- Si F4 resulta necesitar más que la decisión, por ejemplo celdas vistas, se baja un resumen compacto por actor. **Hay que comprobarlo en T03.**

### 5.4 Protocolo CPU↔GPU (mínimo y explícito)

1. **El addon.**
   - `native/atlas-gpu/atlas_gpu.node` (C++17, N-API ≥ 9) carga `libcuda.so.1` con `dlopen` y usa el contexto primario por dispositivo.
   - Sin cudart, sin Python y sin subprocesos.
   - Los kernels se compilan a PTX en `kratos` con `nvcc` para `compute_75` y `compute_120`, y van embebidos en el addon. NVRTC queda de respaldo, con caché en disco.
   - Un error de CUDA nunca lanza a través de N-API sin que se capture. Lo devuelve con su código, y el JS degrada a CPU (Constitución VI).
2. **Staging pinned de doble búfer por dueño.**
   - Un solo SAB de 16 × 2 × 1 MiB más 8 KiB de margen, con vista alineada a 4096 B y **registrado una única vez** (1,3 ms medidos para 64 MiB).
   - Igual para las salidas: 16 × 2 × 256 KiB.
   - **No se registran los SAB crecibles de la arena.** Crecen en F0 y obligarían a registrarlos de nuevo. Su materia está dispersa: tendría una amplificación de 8,7 veces con grano de página.
   - Cada dueño **empaqueta sus filas sucias** en `staging[h][b]` con `b = tick mod 2`. Son unos cientos de KiB a velocidad de `memcpy`, del orden de decenas de µs.
3. **Señal de suciedad.**
   - Se usan las versiones que ya existen: `versionVisible[p]` (`soa/terreno.ts`) frente a una `versionSubida[p]` que guarda el dueño.
   - Para el frente, el `gen` y la columna `vivo` de las filas propias.
   - Para los derivados, el conjunto de celdas tocadas que ya llevan `marcarFauna` y `marcar`, más las páginas pasadas por `eco`.
   - Sin bitmaps nuevos en la arena.
4. **Un stream por dueño (16).**
   - Secuencia por tick: `cuMemcpyHtoDAsync(staging[b])`, kernel `aplicar_parches` (dispersa sobre `R_*`), kernel de trabajo, `cuMemcpyDtoHAsync(salida[b])` y `cuEventRecord(E[h][b])`.
   - **Una sola espera por dueño y tick:** `cuEventSynchronize(E[h][b])`.
5. **Cuándo se lanza, en el modo exacto que T03 usa por defecto.**
   - En F2 de cada dueño, **después de su `eco`**. Las entradas son las del CPU de ese instante:
     - las vistas publicadas del tick t−1 (`R_TER`, `R_FRE` y `R_CER`, ya residentes);
     - los derivados de sus páginas recién pasadas por `eco`, que suben en el mismo paquete.
   - Mientras la GPU trabaja, la CPU del dueño hace lo que no depende de ella en F2. Calcula la `ocupacion` (`vistaCuerpo`) y `medirPasto`, y la percepción de los actores que no entran en el lote: migrantes del tick y filas sin cerebro subido.
   - El coste en el camino crítico es una espera, con mediana de 5–13 µs y p99 de ≈ 1,5 ms con la carga ajena, frente a 14,9 ms (máximo de `f:F2`) más 7,9 ms (máximo de `act:F3`) que se quitan.
6. **Modo solapado, opcional y solo si la cola p99 lo justifica.**
   - Se lanza al cerrar `publicar` de t−1, tras la barrera, uniendo con `cuStreamWaitEvent` los 16 `E_subida`, y se consume en F2 de t.
   - Oculta del todo la GPU tras reunir, F0, F1 y `eco`.
   - **Cambia la semántica.** La percepción usaría la materia de las páginas que pasan `eco` en t con un tramo de retraso (≈ 1/60 de las páginas). Hay que declararlo y medirlo con el panel (Constitución II). No se adopta sin esa medición.
7. **El doble búfer** evita que el dueño escriba `staging[b']` del tick siguiente mientras la GPU todavía lee `staging[b]`. Así no hace falta una espera extra.

### 5.5 Conservación exacta y paridad

- **Constitución.**
  - La conservación de átomos y energía es el **Principio VI**, no el III.
  - El **Principio I** fija que el mundo público corre **sin paridad CPU↔GPU**, y que el modo determinista `T=1` va **sin GPU** y con semilla.
  - Por tanto, el determinismo de `T=1` se conserva por construcción: la ruta GPU no existe en `T=1`.
  - Lo que sí es innegociable con GPU: que **ningún átomo se cree ni se destruya**, y que todo fallo degrade a CPU con bitácora.
- **T03 (percepción y elección) es de solo lectura.**
  - La GPU devuelve decisiones. Las ejecuta F4 en CPU con las operaciones de materia de siempre (`pagarMovimiento`, `metabolizar`, `alimentarse`, …).
  - **El riesgo de conservación es nulo.**
  - Se conservan los contratos del broker, según la auditoría:
    - el eco de `tick` y `despacho`;
    - el descarte por época o generación;
    - la coherencia por actor (`coherente()` de `decision/percepcion.ts`);
    - el respaldo en CPU en el mismo tick;
    - el invariante `m3.percepcion`;
    - los contadores de aceptadas, rechazadas y respaldos.
- **Paridad de T03, en modo de prueba.**
  - Kernels en f64 con `-fmad=false`, sin matemática rápida y con el mismo orden de operaciones.
  - El azar sale de un contador Philox4x32 con clave `(semilla, tick, uid, flujo)`, con un **gemelo en TS** para la CPU.
  - Las funciones trascendentes se tabulan en CPU (pocas por tick) o se evitan.
  - Se comparan decisiones sobre entradas capturadas del mundo, el mismo lote en GPU y en el gemelo CPU:
    - **igualdad exacta** de las salidas categóricas y de los `int`;
    - f64 bit a bit en todo lo que no pase por funciones trascendentes.
  - En producción el azar es Philox, sin paridad con el `c.azar()` del dueño, como permite el Principio I.
- **T04b (materia en GPU): exactitud por construcción y verificación en CPU.**
  - Los cuantos ya son enteros menores que 2⁵³, guardados en f64 (`materia/arena.ts`, `cociente` exacto). En el dispositivo son **`int64`**, y las sumas y restas enteras son exactas y conmutativas.
  - **Química (`pasoLote`).** Por lote y reacción se calcula `veces` con redondeo estocástico Philox (equivale a `entero(x, azar)`), acotado por `min(disponible / coeficiente)`. Se aplica el vector estequiométrico entero, que conserva por construcción.
  - **Flujos** (`fluir`, `escurrir`, `enviar`, `vapor`, `llover`, `posar`). Son flujos enteros antisimétricos por arista: salida acotada por lo disponible y entrada igual a la suma de las salidas vecinas, en dos pasadas. El resultado no depende del orden de los hilos y es determinista.
  - **Tasas** (Arrhenius, luz, temperatura). Se calculan **en CPU** por página y tick y suben como tabla de pocos cientos de f64. Así el kernel solo hace aritmética entera y muestreo, y la paridad con el gemelo CPU es **bit a bit**.
  - **Verificación.** El kernel reduce por página y sustancia `Σ antes + fuentes − sumideros − Σ después`, que tiene que dar **0**. La CPU lo comprueba con el libro del hilo (`MARGEN_LIBRO = 2⁵²`, `ley-mundo.ts`).
  - Si una página no cuadra, se rechaza, se recalcula en CPU en el mismo tick y se cuenta. Si se repite, el dispositivo se degrada y queda escrito.
  - La CPU recibe **deltas por celda**, no el estado. Aplicarlos es una suma entera sobre la capa densa (T04a).

### 5.6 GPU 1

Hoy está excluida. Antes hay que identificar con Steven o `zeus` qué ocupa sus 5.745 MiB.

Si se libera ≥ 1,5 GiB, toma dos trabajos tolerantes a latencia, fuera del tick:
- **Auditor de sombra.** Reejecuta 1/64 de los lotes de percepción y de las páginas de materia del tick t−1, con las mismas entradas, y compara con GPU 0. Detecta errores silenciosos de hardware o de driver sin parar el mundo.
- **Puesta al día de páginas dormidas.** Integra `pasarDormida` (`materia/mundo.ts:1231`, con las ventanas de `materia/continuidad-dormida.ts`) al despertar un chunk.

El enlace x4 basta para el orden de KB–MB que mueven ambos trabajos.

### 5.7 Umbral dinámico (sin perjudicar el día 1)

- **El contexto CUDA se abre de forma perezosa en segundo plano.**
  - Lo dispara el primer dueño que supera el umbral.
  - Cuesta ≈ 180 ms de contexto más 0 ms de PTX embebido (o 20–50 ms de NVRTC).
  - Un mundo de día 1 nunca abre contexto.
- **Por dueño y subsistemas fauna, personas y materia:**
  - Activa: EMA de la CPU del subsistema ≥ **2,0 ms/tick**, y lote ≥ 64 animales, 32 personas o 4 páginas.
  - Desactiva: por debajo de 1,0 ms, con histéresis.
  - Durante una sonda de 64 ticks, la ruta GPU solo se queda si su pared medida (empaquetar, esperar y consumir) es ≤ 50 % de la EMA CPU.
  - Se sondea de nuevo cada 64 despachos. Es la semántica de `CostePercepcion` (bandas log2, mejora mínima del 5 %), reimplementada sin canal Python.
- **A 1× hoy:** `f:F2` tiene 9,1 ms de media por dueño y `act:F3` 2,8 ms. La fauna se activa en todos los dueños; las personas, en los dueños con ≥ 2,0 ms.

## 6. Lo que había en `src/world/gpu/` (auditoría)

- **Arquitectura.**
  - Un subproceso **Python** por tarjeta (`scripts/gpu/servidor-gpu.py`, `ctypes` sobre `libcuda`), lanzado por un worker vigía (`canal.ts:44-82`).
  - Órdenes por FIFO con marcos `u32 + JSON` (≤ 4096 B, `canal.ts:9, 244-258`). Datos por un fichero en `/dev/shm` con `pwrite` y `pread` (`canal.ts:222-242`).
  - `cuMemcpyHtoD` y `DtoH` **síncronos y paginables** (`servidor-gpu.py:150, 160`).
  - Un servidor serie por tarjeta para 16 dueños: quien llega con la tarjeta ocupada se va a CPU (`cpuOcupada`, `broker-percepcion.ts:268-283`).
- **Por qué no ganó.**
  - En V29, el selector por coste mandó a CPU el **95,2 %** de 5.294 lotes.
  - CPU dio 1,31 y 1,28 pasos/s, frente a 1,13 y 1,14 en dual.
  - El p95 del visor empeoró de 132–144 a 192–248 ms (`REVISION-V29`).
  - En V30 se apagó (`perfil-presentacion-v30.sh`).
  - En V26 la ganancia fue nula o marginal a n ≤ 700 (`REVISION-V26` §4.2).
- **Se conserva** como contrato, no como código:
  - la GPU nunca es autoridad;
  - el eco `tick`/`despacho`;
  - la generación por época y el descarte de lo tardío;
  - la máquina de estados por petición;
  - el respaldo CPU en el mismo tick;
  - el coste adaptativo;
  - `m3.percepcion`;
  - el MLP exacto de `percibir.cu`;
  - los `static_assert` de la ABI.
- **Se reemplaza de raíz:** Python, FIFO y JSON, la cadena de copias SAB → SAB del broker → shm → VRAM, las copias síncronas paginables, el servidor serie, y las dos rutas paralelas (`PuentePercepcion` y broker).
- **Se borra por no tener consumidor (Constitución V y VIII):**
  - `politica-gpu.ts`: solo lo usan pruebas y un banco.
  - `ResidentGpuBridge` (`puente.ts:816+`): solo corre con `hilos === 1`, que va sin GPU según el Principio I.

## 7. Plan T02–T04

Los ficheros de T03 y T04 son disjuntos. T02 no cambia el comportamiento y ambos dependen de él.

### T02 · Cimiento nativo (Sonnet o Codex `high`; revisión de Opus)

- **Crea:**
  - `native/atlas-gpu/{addon.cc, cuda_api.h, kernels/autoprueba.cu}`;
  - `scripts/gpu/compilar-addon.sh` (`g++` y `nvcc` en `kratos`; PTX `compute_75`/`compute_120` embebido);
  - `src/world/gpu-nativo/{addon.ts, dispositivo.ts, staging.ts, residencia.ts, coste.ts, autoprueba.ts}`;
  - `scripts/perf/banco-gpu-nativo.mts`;
  - `tests/v32-gpu-nativo-{carga,staging,degradacion}.test.ts`.
- **Borra:** `src/world/gpu/politica-gpu.ts` y su exportación en `src/world/index.ts`, `tests/politica-gpu-residente.test.ts`, y la parte GPU de `scripts/banco-dual-gpu-mundo-vivo.mts`.
- **Éxito:**
  - El addon carga, abre GPU 0 en segundo plano y pasa la autoprueba: `y = 2x + 1` exacto, ciclo de 64 KiB pinned con mediana ≤ 50 µs, H2D de 4 MiB ≥ 20 GB/s.
  - En GPU 1, o sin `libcuda`, devuelve el error literal y el motor sigue en CPU sin excepción (prueba).
  - p95 del paso sin cambio (±3 %) en pares alternos.
  - RSS +≤ 200 MiB.
  - `typecheck` y pruebas verdes.
- **Restricción constitucional.** La constitución dice «TypeScript estricto, Node 22… sin frameworks nuevos». Un addon C++/CUDA con su paso de compilación **necesita que Steven enmiende las «Restricciones técnicas»** antes de integrar en `main`.

### T03 · Percepción y elección en GPU 0 (Opus diseña los kernels; Codex `xhigh` implementa; paridad por Sonnet)

- **Crea:**
  - `native/atlas-gpu/kernels/{percibir_fauna.cu, elegir_fauna.cu, percibir_personas.cu, aplicar_parches.cu}` (el de personas es un port de `scripts/gpu/percibir.cu`);
  - `src/world/gpu-nativo/{percepcion.ts, campos-derivados.ts, philox.ts}`;
  - `tests/v32-percepcion-gpu-{paridad,respaldo,umbral}.test.ts`.
- **Toca:** `src/world/ley-fauna.ts` (F2 y F3), `src/world/decision/{fauna.ts, percepcion.ts, personas.ts, despacho.ts, terreno-percepcion.ts}`, `src/world/actuar/ley-actuar.ts`, `src/world/motor/{contexto.ts, coordinador.ts}` (el asa GPU por dueño y quitar el broker) y `scripts/systemd/torre/perfil-presentacion-v32.sh`.
- **Borra:** `src/world/gpu/{broker-percepcion.ts, percibir-gpu.ts, coste-percepcion.ts}` y sus pruebas. `invariantes.ts` pasa a `gpu-nativo/`.
- **Éxito a 1×, en pares alternos con CPU:**
  - CPU de `f:F2 + f:F3 + act:F2 + act:F3`: de **211,6 a ≤ 60 ms/tick** (suma de los dueños).
  - Camino crítico de CPU de **122 a ≤ 110 ms**.
  - Hz +8 % como mínimo.
- **Éxito a 5×** (escena sintética de 6.000 animales y 1.500 personas): Hz ≥ 1,4 veces el de CPU sola.
- **Paridad:**
  - decisiones idénticas en ≥ **99,99 %** de los actor-tick (4 semillas × 3 días de entradas capturadas);
  - **100 %** en los kernels sin funciones trascendentes;
  - `m3.percepcion` verde;
  - respaldo en el mismo tick probado con fallo inyectado.
- **Sin efecto en `T=1` ni en el día 1:** digesto de `T=1` sin cambio, y en un mundo de día 1 la ruta GPU no se activa (Hz ±3 %).

### T04 · Materia: alisado, capa densa y kernels con balance (T04a CPU primero; T04b GPU con puerta)

- **T04a toca:**
  - `src/world/materia/ley-mundo.ts`: `paginasVencidas` con LPT de fases por dueño, ponderado por lotes, garantizando dt ≤ K al reasignar;
  - `src/world/materia/{arena.ts, mundo.ts, paso.ts, fluir.ts, cuerpo.ts}`: capa densa caliente `int64[celda][ranura]` para suelo, charca y vida, con los lotes como desborde;
  - `src/world/motor/rebalanceo.ts` y `src/shared/naturaleza.ts`: peso con el coste de `eco` medido por página.
- **T04b crea:**
  - `native/atlas-gpu/kernels/{quimica.cu, flujos.cu, balance.cu}`;
  - `src/world/gpu-nativo/materia.ts`;
  - `tests/v32-materia-gpu-{balance,paridad}.test.ts`.
- **T04b borra:** `src/world/gpu/{materia-gpu.ts, puente.ts, canal.ts, autoprueba.ts}` y `scripts/gpu/{servidor-gpu.py, percibir.cu, materia.cu, materia_kernel.py}` y `scripts/compute-ecology-gpu-resident.py`.
- **Éxito de T04a:**
  - máximo de páginas de `eco` por dueño y tick = ⌈λ⌉ (contador);
  - aporte de `eco` al camino crítico, p95: −15 % a 1× y −35 % a 5× sintético;
  - CPU de `eco` (suma) −40 % por la capa densa;
  - libro exacto con 0 de diferencia;
  - panel corto (4 semillas × 3 réplicas × 30 días) sin peor demografía (Constitución II).
- **Éxito de T04b:**
  - 0 descuadres de balance en 10⁶ pasos de página;
  - paridad bit a bit con el gemelo CPU en páginas sintéticas con tasas tabuladas;
  - CPU de `eco` + metabolismo −70 % a 5×.
- **Puerta:** si T04a no baja `eco` un 30 % en CPU, T04b se replantea antes de empezar.

## 8. No probado y pendiente

- **No lo probé:**
  - nada de GPU 1 después de `cuCtxCreate`;
  - GPU 0 sin la carga ajena;
  - kernels reales de percepción o materia, porque solo se midieron transferencias y lanzamientos;
  - la proyección a 5× en un mundo real;
  - un banco con `nice 16` en las CPU de V31 (se usó `SCHED_IDLE`, como pedía el encargo).
- **Para Steven:**
  1. Qué ocupa los 5.745 MiB de GPU 1 y el 90–99 % de GPU 0.
  2. Enmendar las restricciones técnicas para un addon C++/CUDA.
  3. Si se admite el modo solapado (§5.4 punto 6), con su tramo de retraso en la materia de las páginas que pasan `eco`.
