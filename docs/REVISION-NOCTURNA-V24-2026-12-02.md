# Revisión nocturna V24 — Auditoría, validación en dos máquinas y hoja de ruta V25

- **Fecha:** 2026-12-02 (madrugada UTC-5, corte de datos 10:40 UTC / 05:40 UTC-5)
- **Base auditada:** `sprint/v24-saneamiento` (`7d94f8a3`, 20 commits sobre `main` `3a2c23b`)
- **Rama de correcciones seguras y este informe:** `sprint/v24-auditoria-nocturna` (`f29f637c` + este corte documental; sin push ni merge a `main`)
- **Equipos utilizados:** `kratos` (Ryzen 9 9950X3D, 32 hilos, 125 GiB RAM, RTX 5070 Ti + RTX 2060 con CUDA NVRTC real) y `fedora` (i7-12700H, 20 hilos, 38 GiB RAM). El árbol principal (`/workspace/AtlasParaIsa` en `3a2c23b`), `atlas-publico.service` y los datos públicos permanecieron intactos; ambas máquinas quedaron libres de procesos y temporales de esta campaña.
- **Evidencia legible por máquina en el repositorio:**
  - [resumen-simulaciones-v24.json](evidencia-2026-12-02/resumen-simulaciones-v24.json)
  - [auditoria-estatica-v24.json](evidencia-2026-12-02/auditoria-estatica-v24.json)
- **Respaldo bruto local (logs, JSONL completos, revisión semántica, capturas Chromium, muestras NDJSON):** `AtlasParaIsa-anexo/archivo/noche-v24-20261202/` (incluye `auditoria-muse-semantica.md`, `panel-60d/*.jsonl`, `estres-extra/estres-semilla-99999.log`, `soak-2h/`, `gpu/`, `determinismo/`, `e2e-chromium/` y `fedora/`).
- **Nota de nomenclatura:** los 14 frentes cualitativos viven en [GOAL](../GOAL.md); la numeración `C1–C24` y la secuencia `R1–R3` corresponden a la matriz de [PLAN](../PLAN.md).

---

## 1. Resumen ejecutivo y veredicto de estabilidad

**Veredicto sobre la V24 saneada:** **ESTABLE PARA SERVICIO CONTINUO CON RESERVAS OPERATIVAS; NO CERRADA PARA LABORATORIO VERIFICADO NI PARA EL CRITERIO DE 60 DÍAS Y LOS FRENTES `C8–C24` DE [PLAN](../PLAN.md) / [GOAL](../GOAL.md).**

| Dimensión | Resultado nocturno | Veredicto |
|---|---|---|
| Conservación material y energética | `conservacion.ok = true` y **0 violaciones** en los **337 días simulados** del panel largo (`808.800` ticks) + variaciones, GPU y soak | **Pasa** |
| Supervivencia y recambio (`8` semillas, `fedora` + `kratos`) | **8/8 vivas** al cruzar día 30 (`117–208` mortales) y al corte horario de 10:40 UTC (días **31–54**, `134–536` mortales, `247–1.006` nacimientos, 0 extinciones humanas). **0/8 completaron 60 días** por corte horario y `7`/`51926` ya estaban usadas | **Pasa umbral de 30 días**; criterio de 60 días **sin evaluar** y no vale como línea base `R3` |
| Estabilidad de servidor vivo + cinta CNT2 (`kratos`, 2 h) | `7.261 s` continuos (`T0→T78.505` = 32,7 días), `244/244` HTTP `200`, `/health` p95 `2,57 ms`, `0` duras/blandas/recargas, reapertura `T78.506→T78.537` y huella CNT2 bit-exacta en `T39.253` | **Pasa con reserva de RSS** (sin meseta en 2 h: `2.190 MiB` al cierre vs `1.118,9 MiB` recién reabierto en frío) |
| Persistencia SQLite y visor Chromium (`f29f637c`) | `persistencia.cadaTicks=20`, `PRAGMA quick_check=ok` y `0` violaciones FK en `world.sqlite` y `cinta.idx.sqlite`; `3/3` viewports Chromium (`1440×900`, `390×844`, `320×720`) sin errores JS/consola/API; `401` sin sesión | **Pasa** (`npm test` completo sigue pendiente antes de llevar `f29f637c` a `main`) |
| Hardware Dual-GPU CUDA real (RTX 5070 Ti + RTX 2060) | `85/85` tests CUDA reales (1 omitido) + `5/5` simulaciones de 5 días con `0` violaciones; `v23.materiaGpu` en `gpu0-h1-a` procesó `651` tandas / `1.353.633` tripletas con `0` fallos | **Pasa funcionalidad** (en percepción/decisión GPU a ~50 habitantes, `n=1`, CPU fue más rápida) |
| Estrés de entradas y semillas borde (`kratos` + `fedora`) | `n=120`, sequía `agua.cuencas=0.10` (8 d), semilla `0` (10 d), `hilos=1/2/4/8` y 3 réplicas `19104`: `0` violaciones. **PERO `semilla 99999` abortó (`rc=1`) tras día 10** | **1 fallo fatal observado** en `verificar: true` (`organismos.ts:377`) |
| Cobertura real de invariantes y telemetría | `motor-garantias` (dura) devuelve `[]` siempre; `motor-buzones` nunca se registra en producción (`fijarLectorBuzones`/`registrarInvarianteBuzones` sin llamadores); contadores de caza y consumo de fauna inconsistentes (`H-10`) | **Brecha ALTA de observabilidad** |
| Dinámica emergente y realismo ([GOAL](../GOAL.md) / [PLAN](../PLAN.md)) | En 337 días acumulados: `trade = 0` y `constructionHelp = 0` en **8/8 semillas**; caza muy escasa; `0` muertes por sed y solo `1` por inanición; cuello de botella de fauna en `19105` (`3` animales en día 30 antes de recuperarse a `59`) | **Brecha central para V25** |

### Los cuatro límites concretos que impiden declarar la V24 «sin fisuras»

1. **Aborto fatal observado en modo verificado (`ErrorFatalMotor` en `src/world/soa/organismos.ts:377`):** `estres-semilla-99999` (`hilos=2`, 1 corrida) abortó con `rc=1` tras el día 10 (`T24.000`, `79` mortales, `854` animales) con el mensaje `El dueño no selló la fila 1033 al publicar el frente`. Producción corre con `verificar: false` (`src/server/hardware-limits.ts:72`), por lo que el servidor público no dispara esa aserción; en cambio, el laboratorio (`scripts/lab/encender.mts:66,152`, `verificar: true`) puede abortar fatalmente.
2. **RSS sin meseta en 2 h en Turbo (`≈33 MiB/día simulado`):** durante el soak de 2 h, las medianas subieron `Q1 1.339,7 → Q2 1.872,4 → Q3 1.906,5 (+34) → Q4 2.015,1 (+109)` hasta `2.190,0 MiB (+175)` al cierre (`T78.505`). La pendiente volvió a acelerar en la segunda hora y no alcanzó meseta. Al reabrir el mismo mundo en `T78.506` el RSS bajó a **`1.118,9 MiB`** (lectura en frío, antes de calentar cachés SQLite/CNT2 y JIT, por lo que una parte es calentamiento y el resto posible retención de heap).
3. **Invariantes `dura` de buzones desconectados y telemetría de fauna divergente:** `0 violaciones` en V24 no certifica hoy `motor-garantias` ni el invariante unificado `motor-buzones`, porque su lector (`fijarLectorBuzones`) y su registro (`registrarInvarianteBuzones`) tienen cero llamadores y `Intento.tickOrigen` nunca se escribe. Además, `totales.hunts` discrepa de `faunaDinamica.humanHunts` y `faunaDinamica.waterConsumed`/`plantConsumed` permanecen siempre en `0` (`H-10`).
4. **Escalado conjunto de coste por paso y circuitos ausentes:** bajo carga concurrente en `SCHED_IDLE` con 2 dueños, el paso creció ~13× entre el día 1 (`12–14 ms/tick`, 22 mortales, `~3.500` teselas) y los días 50–54 (`156–202 ms/tick`, 392–536 mortales, `29.000–42.700` teselas), impidiendo completar 60 días dentro de la ventana nocturna. A la vez, `trade` y `constructionHelp` quedaron en `0` en 8/8 semillas y la escasez alimentaria/hídrica apenas produjo mortalidad (`1` inanición, `0` sed en `2.406` muertes).

---

## 2. Auditoría profunda de la V24 (`file:line`, severidad y correcciones aplicadas)

La auditoría combinó un escaneo estático AST/TypeScript ([auditoria-estatica-v24.json](evidencia-2026-12-02/auditoria-estatica-v24.json), `tsc --noEmit --noUnusedLocals`) con una revisión semántica manual de todos los módulos, workers, protocolos HTTP/WS, flags `v23.*`, scripts y dependencias (respaldo local `AtlasParaIsa-anexo/archivo/noche-v24-20261202/auditoria-muse-semantica.md`).

### 2.1 Verificado sano (sin defectos)

- **Protocolos Cliente ↔ Servidor:** los 7 `ClientMessage` (`ack`, `resync`, `viewport`, `persona`, `recipe` + alias legado `receta`, `suscripcion`, `gesture`) tienen manejador en `src/server/app.ts:2076-2124`; los 8 `ServerMessage` (`state`, `state-delta`, `trozos`, `latido`, `result`, `recipe`, `persona`, `error`) se emiten y se manejan en `src/client/connection.ts:317-348`.
- **Protocolos entre workers:** `gateway ↔ sim-worker` (`10/10` mensajes), `sim-worker ↔ tape-worker` (`6/6`), `Persistidor ↔ guardado-worker` (`5` órdenes / `6` respuestas) y `coordinador ↔ dueno-worker` (`11/11` tramos) están completos y emparejados.
- **Interruptores y parámetros:** todos los `v23.*`, `gobernador.presupuestoMs` y `poblacion.nacimientosPorComprobacion` tienen lector y aplicación efectivos.
- **Dependencias y configuración raíz:** `0` dependencias sin uso en `package.json` (`typescript` se invoca vía CLI `tsc`); `tsconfig.json`, `tsconfig.server.json`, `vite.config.ts`, `playwright.config.ts` y `src/client/assets.d.ts` están activos.

### 2.2 Hallazgos ALTA y MEDIA dejados en «solo informar» (requieren diagnóstico, diseño o decisión de Steven)

| ID | Severidad | Archivo:línea | Categoría | Qué ocurre y qué falta |
|---|---|---|---|---|
| **H-01** | **ALTA** | `src/world/soa/organismos.ts:316-330`, `:355-360`, `:373-379`, `:415-418` + `src/world/motor/dueno-worker.ts:231-237` | Fallo fatal observado en estrés (`verificar: true`) | En `estres-semilla-99999` (`hilos=2`, 1 corrida), el motor lanzó `ErrorFatalMotor: El dueño no selló la fila 1033 al publicar el frente`. **Hipótesis principal coherente con el código (no confirmada aún por log):** en `TRAMO.publicar`, un recién nacido (`actual.vivo[slot] === 0`) recibe sello `escritoPor[slot] = H` en `d.publicarFilas()` (`:232`) y acto seguido `d.emigrar()` (`:236`) llama a `tabla.ceder(H, ref, D)`, sobrescribiendo `dueno[siguiente][slot] = D`; al publicar, `dueñoVigente(slot)` lee `dueno[siguiente]` (`D ≠ H`) y aborta. **Matiz pendiente:** el log actual no distingue `escritoPor = -1` (sin sellar) de `escritoPor = H` (sellado por el cedente), y `1033` cae justo sobre la capacidad inicial `1024` de `crecerCompartida` (`:316-330`); hubo 1 aborto en ~400 días de lab verificados. **Paso previo barato:** incluir `escritoPor`, `dueñoVigente`, `actual.vivo` y `dueno[siguiente]` en el mensaje de error para confirmar la causa y descartar el crecimiento de capacidad antes de corregir. Al diseñar el fix, evitar cambiar el significado del sello de «quién escribió» a «quién posee» (mejor registrar el cedente para recién nacidos cedidos en el tick) y probar el orden `publicarFilas`→`emigrar` más el riesgo de que `validarDueño(D)` ya pase en el mismo F6 concurrente. |
| **H-02** | **ALTA** | `src/world/invariantes.ts:337-350` | Mal conectado (invariante vacuo) | `fijarLectorBuzones` tiene **0 llamadores** → `lectorBuzones` siempre es `null` → el invariante duro `motor-garantias` (I-B) devuelve siempre `[]` en silencio. `tests/ola-lab-invariantes.test.ts:27` solo comprueba que está registrado, no que detecte fallos. |
| **H-03** | **ALTA** | `src/world/motor/contadores.ts:89` + `scripts/lab/encender.mts:264-268` | Mal conectado / duplicado | `registrarInvarianteBuzones` tiene **0 llamadores** → `motor-buzones` jamás se registra en producción. El laboratorio duplica una versión ad-hoc en `encender.mts:264-268` con otra estructura (`{enviados,recibidos,pendientes}` vs `BalanceBuzones` de 7 campos). |
| **H-04** | **ALTA** | `src/client/archivo-cortes.ts:87,110` + `src/server/app.ts:1873-2019` + `src/client/game.ts:270` | Ruta fantasma / decisión de producto | El cliente consulta `GET /api/cortes` y `GET /api/cortes/:tick` cuando `flags.archiveCuts` es `true`, pero `app.ts` no expone esas rutas (404 garantizado) y `/api/session` (`app.ts:1881-1888`) nunca emite `archiveCuts`. Es un trío a medio construir con `scripts/exportar-cortes-demo.mts`. **Decisión de Steven:** servir cortes demo o retirar la rama cliente (134 L). |
| **H-05** | **MEDIA** | `src/world/motor/aplicar.ts:69,74` + `src/world/motor/contratos.ts:211` | Mal conectado / sin instrumentar | `contarEnvioIntento`/`balanceAplicador` tienen 0 llamadores externos y `Intento.tickOrigen` nunca se escribe en `src/`, impidiendo calcular `edadMaxGarantia` para H-02/H-03. |
| **H-06** | **MEDIA** | `src/world/soa/terreno.ts:208` | Mal conectado | `registrarTerreno` tiene **0 llamadores** → el invariante `motor.terreno` jamás se registra en ejecución. |
| **H-07** | **MEDIA** | `src/world/inventions.ts:451`, `src/world/technology-catalogue.ts:432`, `src/world/technology.ts:1043` | Mal conectado (T146 Gate E / decisión) | `identityBaseFromArchive`, `renumberTechnologyRecipes` y `renumberTechnologyTransactionBlocks` constan como integrados (T146), pero tienen **0 llamadores** y `tests/identidades.test.ts` no existe en el árbol. **Decisión de Steven/Gate E:** cablear renumeración multi-dueño o retirar. |
| **H-08** | **MEDIA** | `scripts/lab/encender.mts:102-106` | Bug CLI de laboratorio | `--params` se valida con `exigirCoherentes()` antes de aplicar `--hasta`: pasar `--hasta intentos --params "v23.materiaGpu=true"` falla con `v23.materiaGpu exige v23.materia` aunque `--hasta intentos` active `v23.materia` dos líneas después. Esta noche tumbó con `rc=1` las dos corridas explícitas de `materiagpu` (`determinismo/materiagpu-*.log`). |
| **H-09** | **MEDIA** | `src/server/store.ts` (2.945 L, fan-in 209), `src/world/technology.ts` (1.510 L, fan-in 149), `src/server/app.ts` (2.286 L, fan-in 45) | Calidad / monolitos de alto acoplamiento | Concentran demasiado radio de impacto para cambios de V25; conviene partir por cohesión solo con suite completa y sin mezclar con física. Otros ficheros grandes con fan-in menor: `landscape.ts` (4.396 L), `inventions.ts` (1.846 L), `game.ts` (1.463 L), `contexto.ts` (1.403 L), `coordinador.ts` (1.276 L), `society.ts` (1.275 L). |
| **H-10** | **MEDIA** | `src/world/animals.ts:990-1023` + contadores de caza/dieta (`totales.hunts` vs `faunaDinamica.*`) | Observabilidad inconsistente | En todas las corridas del panel, `totales.hunts` (`0–6`) no coincide con `faunaDinamica.humanHunts` (`17` en `19101`, `15` en `19106`, `1` en `51926` donde `totales.hunts = 0`). Además, `faunaDinamica.waterConsumed` y `faunaDinamica.plantConsumed` permanecen en `0` en todas las semillas aunque `v23DietaFaunaKg` alcanza `8.041–16.381 kg`, lo que indica contadores ligados a la ruta previa a V23. |

### 2.3 Hallazgos BAJA dejados en «solo informar»

- **Hooks deliberados V25/T147 conservados:** `planFaunaV23` (`src/world/decision/fauna.ts:456`), `topSkillByInsertionOrder` (`src/world/society.ts:313`), `enlazarPasoGpu` (`src/world/materia/ley-mundo.ts:409`) y `plantillaVegetal` (`src/world/materia/ley-mundo.ts:675`).
- **11 `catch {}` silenciosos en limpieza GPU:** `src/world/gpu/politica-gpu.ts` (6) y `src/world/gpu/puente.ts` (5). Todos son limpieza *best-effort* de salida/shm; aceptables en `process.on('exit')`, aunque en `puente.ts:518-525` conviene contar fallos de cierre normal en V25.
- **6 scripts históricos en `scripts/lab/` candidatos a archivo con OK de Steven:** `auditoria-emergencia.ts`, `v12-vs-v11-campaign.mts`, `clasificar-sed.mts`, `lab-mundo-material.mts`, `tamano-retencion.sh` y `compute-hardware.py`.
- **30 diagnósticos `noUnusedLocals` preexistentes fuera de `src/`** (en `tests/` y `scripts/`): dejados intactos para mantener el alcance estricto en código productivo.

### 2.4 Correcciones claramente seguras aplicadas en `sprint/v24-auditoria-nocturna`

Aplicadas por **Codex 6.2 Sol** en el commit local `f29f637c` (**27 archivos, +58 / −656 líneas**) y revisadas de forma independiente por **Muse Spark 1.3** con veredicto **`APROBADO`** (0 hallazgos de código):

| Tanda | Cambio seguro aplicado | Verificación |
|---|---|---|
| **CS-01** | Eliminación de los **20 diagnósticos `tsc --noUnusedLocals` en `src/`** (`game.ts`, `landscape.ts`, `app.ts`, `cinta/fuente.ts`, `sim-worker.ts`, `shared/types.ts`, `percibir-gpu.ts`, `puente.ts`, `inventions.ts`, `contexto.ts`, `corte-transferido.ts`, `soa/terreno.ts`). | `npm run typecheck` verde; `npx tsc --noEmit --noUnusedLocals` con **0 errores en `src/`**. |
| **CS-02** | Borrado del huérfano retirado **`src/server/tape-store.ts`** (490 L, incluye la copia duplicada de `tileEqual`). | 0 referencias en `src/`, `tests/`, `scripts/` y `package.json`; build limpio. |
| **CS-03** | Retiro de 4 símbolos muertos V21 en **`src/shared/tape.ts:11-18`** (`TAPE_SPEEDS`, `TapeSpeed`, `TAPE_BASE_TICKS_PER_SEC`, `TAPE_KEYFRAME_INTERVAL`), preservando `TapeTimelinePoint`, `TapeMetaResponse`, `TapeChunkResponse` y los re-exports de `tape-delta`. | Verificado por compilación y nuevo test en `tests/v24-auditoria-nocturna.test.ts`. |
| **CS-04** | Retiro de **14 símbolos muertos verificados** (`conservarPesosDesdeBase`, `ecosystemKernelForTest`, `gpuParitySession`, `policyGpuBatcherStatus`, `sinImplementar`, `cobijoEnObra`, `loteReservadoObra`, `regionOffset`, `organismosRegistrados`, `copyResidentFaunaTile` + `copyFaunaBinding`, `residentTerrainRevision`, `primeroPorClave`, `primeroPorClaveConFiltroCaro`). | 0 importadores globales; pruebas focales en verde. |
| **CS-05** | Eliminación del último `any` en `src/`: tipado DOM estricto en **`src/client/panel-manager.ts:111`** (0 `any` y 0 `@ts-ignore` restantes en `src/`). | `npm run typecheck` + tests de paneles/UI (`v24-panels-settings`, `v24-client-ui`). |
| **CS-06** | Cableado de **`EVAPORACION_LUZ` y `EVAPORACION_OSCURIDAD`** (`src/world/ecologia-constantes.ts:4-5`) en `src/world/ecosystem-kernel.ts:369,462` sustituyendo los literales duplicados `0.00015`/`0.00003` (mismo valor bit a bit). | Nuevo test de regresión **`tests/v24-auditoria-nocturna.test.ts`** (cubre evaporación serie y paralela `hilos=2`, contratos públicos de `shared/tape.ts` y ausencia de `tape-store.ts`). |

**Estado de verificación sobre `f29f637c`:** `npm run typecheck` (0 errores), `tsc --noEmit --noUnusedLocals` filtrado a `src/` (0 errores), `npm run build` (cliente + servidor limpios), batería focal de **173/173 pruebas en 20 suites** (`tests-final-t05-full.log`, 7,37 s) más 56 pruebas de interfaz/paneles ejecutadas por Codex y verificación viva Chromium 3 viewports + SQLite (`e2e-chromium/e2e-persistencia.json`). **`npm test` completo (~200+ s) queda pendiente y es requisito obligatorio antes de integrar esta rama a `main`.**

---

## 3. Resultados de la validación nocturna (`fedora` + `kratos`)

### 3.1 Panel largo de 8 semillas (4 en `fedora` + 4 en `kratos`, `--hasta intentos --hilos 2 --cada 120 --panel-corto --continuar`)

Las 8 semillas se diseñaron a 60 días y corrieron en paralelo ~3 h 50 min hasta el corte horario de las 10:40 UTC (`05:40 UTC-5`). Todas superaron el umbral de 30 días sin extinciones humanas ni violaciones, aunque **0/8 completaron los 60 días** (por lo que el criterio de 60 días queda sin evaluar y la tanda no sustituye una línea base `R3` con 6 semillas nuevas, dado que `7` y `51926` ya estaban usadas):

| Máquina | Semilla | Días | Día 30 (vivos / nac. / mort. / fauna) | Cierre (vivos / nac. / mort.) | Causas de muerte (`inan./sed/exp./sen.`) | Fauna cierre | Estruc. / Com. | `trade` / `hunts` (`humanHunts`) / `help` | Viol. / Cons. |
|---|---|---:|---|---|---|---|---|---|---|
| `fedora` | `7` | 39 | 136 / 236 / 114 / 374 | **226** / 413 / 201 | 0 / 0 / 41 / 160 | 72 | 247 / 14 | 0 / 0 (0) / 0 | 0 / `true` |
| `fedora` | `51926` | 37 | 141 / 259 / 132 / 499 | **200** / 381 / 195 | 0 / 0 / 24 / 171 | 463 | 224 / 7 | 0 / 0 (1) / 0 | 0 / `true` |
| `fedora` | `19101` | 35 | 208 / 365 / 171 / 462 | **228** / 463 / 249 | 0 / 0 / 45 / 204 | 397 | 312 / 10 | 0 / 6 (17) / 0 | 0 / `true` |
| `fedora` | `19102` | 31 | 117 / 226 / 123 / 484 | **134** / 247 / 127 | 0 / 0 / 21 / 106 | 486 | 156 / 9 | 0 / 0 (0) / 0 | 0 / `true` |
| `kratos` | `19103` | 54 | 128 / 283 / 169 / 214 | **392** / 909 / 531 | 0 / 0 / 161 / 370 | 222 | 568 / 15 | 0 / 2 (6) / 0 | 0 / `true` |
| `kratos` | `19104` | 44 | 185 / 295 / 124 / 91 | **439** / 770 / 345 | 0 / 0 / 40 / 305 | 233 | 710 / 20 | 0 / 0 (0) / 0 | 0 / `true` |
| `kratos` | `19105` | 47 | 94 / 213 / 133 / **3** | **232** / 492 / 274 | 0 / 0 / 51 / 223 | 59 | 351 / 5 | 0 / 1 (1) / 0 | 0 / `true` |
| `kratos` | `19106` | 50 | 166 / 302 / 150 / 193 | **536** / 1.006 / 484 | **1** / 0 / 79 / 404 | 249 | 415 / 31 | 0 / 2 (15) / 0 | 0 / `true` |

**Lecturas clave de los 337 días acumulados (`808.800` ticks):**
- **Estabilidad demográfica humana y conservación:** 0 extinciones humanas, 0 violaciones, conservación exacta en el 100 % de los días. Cooperación (`856–12.260`), enseñanza (`794–11.688`), conflictos (`337–1.576`), cultivos (`242–1.744`) y construcción (`156–710` obras) están activos en las 8 semillas. Con `hilos=2` la dispersión entre semillas mezcla variación de semilla y variación de planificador (ver `rep-19104` en §3.4).
- **Escalado del coste por paso bajo carga concurrente (`kratos`, 2 dueños, procesos `node` en `SCHED_IDLE`, leído de los JSONL brutos `panel-60d/seed-19103.jsonl` y `seed-19106.jsonl`):** el coste por paso creció ~13× al aumentar **población y teselas residentes a la vez**, compitiendo con el resto de cargas nocturnas en `kratos`: en `seed-19103` pasó de `12,1 ms/tick` (día 1: `22` mortales, `3.584` teselas) → `76,7 ms/tick` (día 30: `128` mortales, `22.097` teselas) → **`156,5 ms/tick`** (día 54: `392` mortales, `42.678` teselas, ~12× más teselas); en `seed-19106` pasó de `14,1 ms/tick` (día 1) → **`201,6 ms/tick`** (día 50: `536` mortales, `29.000` teselas).
- **Cuatro hallazgos biológicos y de realismo para V25:**
  1. **`trade = 0` y `constructionHelp = 0` en 8/8 semillas** durante >800.000 ticks: el intercambio entre habitantes y la ayuda en obra no se activan nunca.
  2. **Caza marginal y contadores inconsistentes (`H-10`):** `totales.hunts` fue `0` en 4/8 semillas y `1–6` en las demás, mientras `faunaDinamica.humanHunts` registró `17` (`19101`), `15` (`19106`), `6` (`19103`), `1` (`19105`) y `1` (`51926`, donde `hunts=0`). En masa, `v23CazaKg` (`0–3,5 kg`) representó como máximo **0,011 %** de la dieta total (`v23DietaKg`: `17.361–55.696 kg`).
  3. **Mortalidad sin escasez alimentaria/hídrica efectiva:** sobre **2.406 muertes**, `1.943` (80,8 %) fueron senescencia, `462` (19,2 %) exposición, **`1` inanición (0,04 %)** y **`0` deshidratación (0,00 %)**.
  4. **Dinámica de fauna con caída inicial, casi extinción registrada y trayectorias divergentes:** la relación acumulada muertes/nacimientos de fauna va de `1,53×` (`19101`) a `3,4×` (`51926`), reflejando una caída fuerte del stock fundador inicial. En **`seed-19105`**, la fauna sufrió un **cuello de botella de casi extinción en el día 30 (`3` animales vivos)** antes de recuperarse a `59` en el día 47 (dato que conviene registrar explícitamente conforme a [GOAL](../GOAL.md)). Entre el día 30 y el cierre, la fauna **subió en 5/8 semillas** (`19102`, `19103`, `19104`, `19105`, `19106`) y **bajó en 3/8** (`7`: `374→72`, `19101`: `462→397`, `51926`: `499→463`); el equilibrio a 60 días queda sin evaluar.

### 3.2 Soak vivo de 2 horas (`kratos`, `perfil-v24.sh`, Turbo + CNT2 + SQLite) y E2E Chromium

- **Soak 2 h (`soak-2h/resumen.json`):** `7.261 s` sin cortes, `T0 → T78.505` (32,7 días), `tickGuardadoFin = 78.400`, **`244/244` HTTP `200`**, `/health` p95 **`2,57 ms`**, mediana `13,1 ticks/s`, `stepP95Ms` mediano `208,09 ms` (p95 `297,03 ms`, máx. `366,63 ms`), `0` muestras degradadas, `0` recargas, `0` duras, `0` blandas, `MemAvailable` mínimo `48.320 MiB`.
- **Durabilidad y reapertura:** cerrado en `T78.505`, reabierto en `T78.506` y reanudado hasta `T78.537` (`reanudadaAvanzo = true`); huella SHA-256 del fotograma CNT2 intermedio (`T39.253`) **exacta** tras reinicio.
- **Curva de RSS (lectura honesta):** `inicio 326,5 → Q1 1.339,7 → Q2 1.872,4 → Q3 1.906,5 (+34,1) → Q4 2.015,1 (+108,6)` hasta `2.190,0 MiB (+174,9)` al cierre (`max` en bucle `2.128,4 MiB`). **No hay meseta en 2 h:** la pendiente vuelve a acelerar de Q3 a cierre (tasa equivalente de `≈33 MiB/día simulado` sobre los `1.071 MiB` de diferencia frente a reapertura). Como `postReapertura = 1.118,9 MiB` se midió en frío —con cachés de SQLite, CNT2 y JIT sin calentar—, no los `1.071 MiB` enteros son fuga, pero la brecha exige perfilar heap en caliente en V25.
- **Verificación Chromium real y SQLite (`e2e-chromium/e2e-persistencia.json`):** el selector inicial del script de soak buscó `"Entrar a la carta"` tras inyectar cookie de sesión (ya autenticado, el diálogo muestra `#enter-landscape` `"Entrar al mundo"`). Se corrió una verificación dedicada sobre el build final de `f29f637c` con `persistencia.cadaTicks=20` e inicio de sesión real por formulario: **`3/3` viewports OK** (`1440×900`, `390×844`, `320×720`, `0` `pageerror`, `0` errores de consola, `0` respuestas API `>=400`, canvas activo y barra DVR visible), `401` sin sesión en `/api/cinta/meta` y `/api/cinta/chunk`, `world.sqlite` y `cinta.idx.sqlite` con `PRAGMA quick_check = ["ok"]` y `0` violaciones FK, y reapertura `T592 → T596 → T666` (nota: el hash CNT2 de ese smoke se tomó en `midTick = 1`; la verificación fuerte de cinta tras reinicio es la del soak en `T39.253`).

### 3.3 Hardware Dual-GPU CUDA real, determinismo y paridad (`kratos` + `fedora`)

- **Tests CUDA reales (`COMPUTE_NVRTC=/opt/cuda/lib64/libnvrtc.so`):** **85 PASS / 0 FAIL / 1 SKIP** en las 9 suites `tests/*gpu*.test.ts` (`22,18 s`, sin expulsar memoria ajena; VRAM libre preservada >11,1 GiB en 5070 Ti y >5,4 GiB en 2060).
- **Comparativa real 5 días (`semilla 51926`, `12.000` ticks, `--hasta intentos`, `0` violaciones y `consOk=true` en todas; `gpuMateria = null` en las 5 corridas de rendimiento multi-dueño, ya que las 2 corridas explícitas de `materiaGpu` fallaron con `rc=1` por `H-08`):**

| Corrida | Hilos | GPU | `ticks/s` | `ms/tick` pared | RSS pico | Población / estruc. d5 |
|---|---:|---|---:|---:|---:|---:|
| `sim-cpu-ref-h4-d5` | 4 | CPU | **33,58** | **29,78 ms** | **1.020,5 MiB** | 54 / 39 |
| `sim-dualgpu-h4-d5` | 4 | `0,1` (5070 Ti + 2060) | 26,11 | 38,30 ms | 1.149,7 MiB | 50 / 20 |
| `sim-gpu0-5070ti-h2-d5` | 2 | `0` (5070 Ti) | 26,36 | 37,94 ms | 714,4 MiB | 49 / 47 |
| `sim-gpu1-2060-h2-d5` | 2 | `1` (2060) | 26,42 | 37,85 ms | 773,5 MiB | 52 / 45 |
| `sim-dualgpu-h8-d5` (sem. `7`) | 8 | `0,1` (5070 Ti + 2060) | 22,45 | 44,54 ms | 1.615,8 MiB | 46 / 17 |

- **Conclusión acotada `C22` (percepción/decisión GPU, `n=1`):** en esta muestra puntual (`n=1`, trayectorias divergentes `pop 54/est 39` vs `pop 50/est 20` —no equivalentes en el sentido estricto de [GOAL](../GOAL.md)—), Dual-GPU `h4` fue **28,6 % más lento** y **+129 MiB** más pesado que CPU `h4` a ~50 habitantes. Nótese que `hardware-limits.ts:72` también fija `decisionGpu: 'siempre'` y la selección `porCoste` solo se activa mediante `CARTA_PERCEPCION_COSTE=1` (`src/world/motor/despacho.ts:292`, usado en el perfil de presentación); V25 debe evaluar el punto de cruce real con trayectorias controladas y `materiaGpu` medido.
- **Matriz de determinismo y paridad (`determinismo/`, `1` día = `2.400` ticks, `semilla 51926`, `--digesto`):**
  - **`hilos = 1` CPU:** **100 % bit-exacto** (`cpu-h1-a == cpu-h1-b`: `64fb441e2f249456` en `kratos` a 1 día; `det-t1-a == det-t1-b`: `a14230ac8b3a0627...` en `fedora` a 5 días). Entre Intel i7-12700H y AMD Ryzen 9 9950X3D se comprobó coincidencia exacta de agregados en el día 1 (`p23/n9/e12/c2/f129`; no se comparó digesto SHA-256 cruzado por distinta duración).
  - **`hilos ≥ 2` CPU y diferencia CPU↔GPU:** en `hilos ≥ 2` dos corridas CPU idénticas divergen (`cpu-h2-a` `6f8436496882160f` vs `cpu-h2-b` `b9d75a3252d07360`; `cpu-h4-a` `d7def7d7578784cf` vs `cpu-h4-b` `542973d2460885ee`), conforme al contrato `src/world/motor/contratos.ts:585-587` (`reproducible = hilos === 1 && gpu.length === 0 && semilla !== null`, `AJUSTES §1`). `gpu0-h1-a` (`23f0332407c7b44e`, `651` tandas / `1.353.633` tripletas `materiaGpu`, `0` fallos) refleja la diferencia prevista CPU↔GPU por FMA (no se probó repetibilidad GPU↔GPU con `hilos=1`). Las `10/10` corridas válidas mantuvieron `0` violaciones y conservación exacta. **Consecuencia práctica:** hoy no existe un modo determinista multi-dueño para reproducir paso a paso fallos de frontera en laboratorio.

### 3.4 Variaciones de entrada, escalado multi-dueño y réplicas estocásticas

| Prueba | Máquina | Configuración | Días | Salida | Resultado y observaciones |
|---|---|---|---:|---|---|
| Escalado multi-dueño (`51926`, `7`) | `fedora` | `hilos = 2, 4, 8` (5 corridas) | 5 c/u | `rc=0` (5/5) | `pop 48–54`, `0` viol., `cons=true` |
| Alta densidad inicial (`n=120`) | `kratos` / `fedora` | `--n 120`, `hilos=2`, sem. `51926` | 5 / 4 | `rc=0` / corte | `120→176` mortales (`168` est., `9` com., `62` muertes: `41` sen., `21` exp., `0` inan./sed), `6,93 ticks/s`, `1.373 MiB`, `0` viol. |
| Sequía extrema (`agua.cuencas=0.10`) | `kratos` | `hilos=2`, sem. `51926` (`n=1`, sin control pareado) | 8 | corte horario | `pop=55`, `nac=45`, `mort=4` (`3` exp., `1` sen., **`0` sed**), `hum=0,8534`, `0` viol., `cons=true` |
| Semilla límite `0` | `kratos` | `--semilla 0`, `hilos=2` | 10 | `rc=0` | `pop=86`, `nac=79`, `mort=7`, `0` viol., `cons=true` |
| **Semilla extrema `99999`** | `kratos` | `--semilla 99999`, `hilos=2`, `--panel-corto` (1 corrida) | **10 → aborto d11** | **`rc=1`** | **Fallo fatal observado (1 vez):** `ErrorFatalMotor` en `organismos.ts:377` (`fila 1033`); hasta día 10: `pop=79`, `fauna=854`, `0` viol., `cons=true`. Log guardado en `estres-extra/estres-semilla-99999.log`. |
| 3 réplicas estocásticas (`19104`) | `kratos` | `r1`, `r2` (15 d), `r3` (8 d), `hilos=2` | 15 / 15 / 8 | `rc=0` / `0` / corte | Dispersión por planificador multi-dueño: `r1` (`pop=64, mort=45, est=160, com=2, fauna=821`) vs `r2` (`pop=76, mort=37, est=105, com=4, fauna=296`), `0` viol. |

**Nota sobre `agua.cuencas=0.10`:** al tratarse de `n=1` en 8 días sin control pareado, el resultado (humedad media `0,8534` y `0` muertes por sed) **sugiere** que el ciclo de lluvia/evaporación de `MundoMaterial` queda poco tensionado por `agua.cuencas`; merece un contraste pareado dedicado al calibrar escasez (`C12`, `C16`) en V25.

---

## 4. Hoja de ruta priorizada para V25 (alineada con [GOAL](../GOAL.md) y `C1–C24` de [PLAN](../PLAN.md))

Cada prioridad parte de evidencia medida esta noche y responde a una brecha concreta de [GOAL](../GOAL.md) y la matriz `C1–C24` de [PLAN](../PLAN.md):

### P0 — Integridad del motor, observabilidad real y bloqueo de CLI (bloquean confianza en laboratorio)

1. **Diagnosticar y corregir el aborto de sellado en `TablaOrganismosSoA` (`H-01`, `src/world/soa/organismos.ts:316-330,355-360,373-379,415-418`).**
   - *Por qué:* abortó una corrida de laboratorio en modo `verificar: true` (`semilla 99999`, `fila 1033`) justo al superar la capacidad inicial de `1024` filas con alta densidad de fauna y nacimientos.
   - *Criterio de cierre:* (a) enriquecer primero el mensaje de error con `escritoPor`, `dueñoVigente`, `actual.vivo` y `dueno[siguiente]` para confirmar causa y descartar `crecerCompartida`; (b) aplicar un diseño que preserve el significado del sello (registrar el cedente en vez de reasignar el sello de escritura al receptor `D`); (c) tests unitarios cubriendo recién nacido sellado+cedido, recién nacido sin sellar, orden `publicarFilas`→`emigrar` y ausencia de escritura concurrente de `D` en el mismo F6; (d) corrida de laboratorio que acredite un contador de «recién nacidos cedidos en su tick» `> 0` sin abortos (una repetición verde simple no basta bajo no-determinismo `hilos=2`).
2. **Cablear de verdad los invariantes `motor-garantias`, `motor-buzones` y `motor.terreno` (`H-02`, `H-03`, `H-05`, `H-06`) y reconciliar los contadores de caza/fauna (`H-10`).**
   - *Por qué:* hoy dos invariantes `dura` dan falso verde silencioso (`lectorBuzones = null`), `encender.mts` mantiene un parche incompatible y las métricas de caza (`totales.hunts` vs `faunaDinamica.humanHunts`) y consumo animal (`waterConsumed`/`plantConsumed = 0` frente a `v23DietaFaunaKg`) no cuadran.
   - *Criterio de cierre:* escribir `Intento.tickOrigen`, conectar `fijarLectorBuzones`, registrar `registrarInvarianteBuzones` y `registrarTerreno`, retirar el duplicado en `encender.mts:264-268`, añadir `tests/motor-buzones.test.ts` que falle al inyectar descuadre o garantía vencida, y unificar los contadores V23 de caza y dieta animal.
3. **Corregir el orden de validación `--hasta` antes de `--params` en `scripts/lab/encender.mts:102-106` (`H-08`) y ejecutar `npm test` completo sobre `sprint/v24-auditoria-nocturna` antes de cualquier merge a `main`.**
   - *Por qué:* `H-08` tumbó esta noche las dos corridas parametrizadas de `v23.materiaGpu=true`; y `f29f637c` retiró 656 líneas con batería focal verde (`173/173`), pero requiere `npm test` íntegro (~200+ s) antes de `main`.

### P1 — Memoria sostenida, rendimiento de paso y depuración reproducible (`C21`, `C22`)

4. **Perfilar y acotar el crecimiento sostenido de RSS en Turbo (`soak-2h`: `Q2→Q3 +34`, `Q3→Q4 +109`, `Q4→cierre +175 MiB`; `≈33 MiB/día simulado`, `C22`).**
   - *Por qué:* la memoria no llegó a meseta en 2 h y volvió a acelerar en la segunda hora; `postReapertura = 1.118,9 MiB` se midió en frío, por lo que hace falta separar calentamiento de cachés (SQLite/CNT2/JIT) de retención real de heap.
   - *Criterio de cierre:* dos snapshots de heap V8 en caliente (`T5.000` vs `T75.000`) + telemetría de caché SQLite/CNT2, y verificación en soak de 2 h comparando cierre frente a una reapertura tras el **mismo tiempo de calentamiento** (brecha <15 % y pendiente Q3→Q4 plana).
5. **Perfilar y reducir el escalado del paso (`12 → 202 ms/tick` en `kratos` bajo carga concurrente al crecer población y teselas, `C22`).**
   - *Por qué:* sin bajar el coste por tick cuando crecen habitantes y teselas residentes (~400–550 mortales, 29k–43k teselas), los paneles de 60 días exceden las 4 h y el mundo público se frena demasiado pronto.
   - *Criterio de cierre:* perfil aislado (sin carga concurrente) por subfase a 400–600 mortales y mejora medida antes/después sin alterar leyes.
6. **Evaluar punto de cruce CPU vs Dual-GPU con trayectorias equivalentes y `materiaGpu` activo (`C22`), y añadir modo determinista opt-in multi-dueño para laboratorio.**
   - *Por qué:* la comparativa nocturna (`n=1`, sin `materiaGpu` por `H-08`) mostró CPU > Dual-GPU a ~50 habitantes; falta medir `materiaGpu` + percepción en alta densidad con control equivalente y verificar cuándo activar `CARTA_PERCEPCION_COSTE=1`. Además, ordenar colas de llegada por `(origen, seq)` bajo bandera de laboratorio permitirá depurar bugs multi-dueño (como `H-01`) de forma determinista sin penalizar producción.

### P2 — Dinámica biológica, economía real y criterios `C8–C20` de [PLAN](../PLAN.md)

7. **Activar y verificar con controles causales los circuitos ausentes observados en 337 días: intercambio (`trade`), ayuda de obra (`constructionHelp`), caza efectiva y resiliencia de fauna (`C9`, `C11`, `C12`, `C17`, `C19`).**
   - *Por qué:* `trade = 0` y `constructionHelp = 0` en **8/8 semillas** durante 31–54 días, la caza apenas aporta ≤0,011 % de la dieta total, y la fauna sufrió una casi extinción en `seed-19105` (`3` animales en día 30) más caída fuerte en `seed-7` (`374→72`).
   - *Criterio de cierre:* diagnosticar el bloqueo en decisión/interacciones de `trade`, `constructionHelp` y caza, ajustar una ley local por experimento con control causal y evaluar estabilidad de fauna a 60 días completos.
8. **Calibrar escasez real de alimento, agua y exposición + migración por agotamiento (`C12`, `C13`, `C16`).**
   - *Por qué:* `0` muertes por sed y solo `1` por inanición en `2.406` fallecimientos (más la señal preliminar `n=1` de `agua.cuencas=0.10` con humedad `0,8534`) indican que la presión ambiental de comida/agua apenas actúa; sin escasez real no emergen desplazamientos duraderos (`C16`) ni utilidad diferencial de obras y herramientas de agua/cultivo (`C9`, `C11`).
9. **Retirar el cupo global de nacimientos (`poblacion.nacimientosPorComprobacion`) por una ley local verificada (`C20`, sin tope artificial de software) y cerrar la línea base formal `C1–C24` a 60 días con 6 semillas nuevas (`R1–R3` de [PLAN](../PLAN.md)).**
   - *Por qué:* el cupo global de 40 nacimientos/día sigue regulando artificialmente el crecimiento (reglas 11, D2 pendiente), y el criterio de 60 días (`C8` + `C9–C24`) sigue abierto sin línea base nueva.

### P3 — Decisiones de producto, deuda estructural, experiencia de Isa y etapa posterior (`C23`, `C24`)

10. **Decisiones pendientes de Steven sobre código a medio cablear y limpieza histórica:** destino de `archivo-cortes.ts` / `/api/cortes` (`H-04`), renumeración multi-dueño T146 (`H-07`) y archivo de los 6 scripts legados de `scripts/lab/`.
11. **Partir de forma incremental los monolitos de mayor acoplamiento (`H-09`: `store.ts`, `technology.ts`, `app.ts`)**, solo tras cerrar P0/P1 y con suite completa verde.
12. **Revisión personal de la carta con Steven (`S`, `I`, recuerdos y voz íntima) + prueba física en móvil y teclado (`C23`)**, antes de entrar a la fase posterior de **neuroevolución en réplicas aisladas (`C24`)**, que según [GOAL](../GOAL.md) exige tener primero afinadas la supervivencia, la utilidad material y las métricas base.
