# Estado publicado

Única fuente de «qué está publicado». README, PLAN y CLAUDE.md/AGENTS.md enlazan aquí en vez de copiar
estas cifras. Se actualiza en cada publicación, junto con su contrato
`docs/evidencia-AAAA-MM-DD/publication*.json`; si este fichero y el contrato discrepan, manda
el contrato. Las revisiones narrativas por versión (`docs/REVISION-*.md`, 19-09 a 10-12-2026) se
retiraron del árbol el 14-12-2026 y siguen íntegras en Git: `git show 0aac75f9:docs/<nombre>` (el campo
`revisionReport` de algunos contratos apunta a ellas).

## Vigente (V35 · mundo iniciado el 14-12-2026 a las 10:26:50 -05; relevo rendimiento + sonido `5ab9819b` a las 17:14:06 -05, en la torre)

V35 sirve **`5ab9819b`** desde el worktree aislado `publico-v35-5ab9819b`, **continuando sin reinicio el mismo mundo vivo de V35 (`v35-20261214-1026`, semilla `3369708186`, instancia `9f2ccb6f-146d-4785-9b67-4d596f069d32`, credencial `access.scrypt` heredada y S e I intactos)** y su cinta CNT2 (`v35-20261214-1026-cinta`) con **0 cambios de física ni de formato** (paridad `digestoCompleto` exacta bit a bit en `h=1` en 3/3 semillas). Sobre la base V35 (`341a8539`) y el relevo previo de Hz reales (`54266cb1`), `5ab9819b` integra tres mejoras revisadas de forma cruzada (`Claude Opus 5.5` ↔ `Codex GPT-6.2-Sol`): **(1) Perf A (`ee54598e`)** — rebalanceo de dueños corregido con tiempos reales de ventana y parches incrementales de celdas en la emisión de cinta DVR (`+20,6 %` en banco `h=4` con cinta activa, `F6 −30 %`, espera de barrera `−46 %`); **(2) Perf B (`c01225c4`)** — rutas calientes de `arena.ts`, `libro.ts` (reentrante), `cuerpo.ts`, `ley-fauna.ts` (caché paginada de dos niveles acotada por páginas) y `shared/materia.ts` (`−14,0 %` CPU/paso en banco `h=1` denso); y **(3) Sonido ambiental (`00945644`)** — autoarranque al entrar o en el primer gesto real con silencio explícito persistido (`carta.soundMuted`) y ganancia calibrada a `−20` a `−16 dBFS` en Chromium (limitador de picos a `−6 dBFS`, viento con LFO, agua, grillos y aves diurnas). [Contrato de relevo `5ab9819b`](evidencia-2026-12-14/publication-v35-perf-sonido.json) · [Contrato Hz reales `54266cb1`](evidencia-2026-12-14/publication-v35-hz-reales.json) · [Contrato inicial V35 (`341a8539`)](evidencia-2026-12-14/publication-v35.json).

| Qué | Publicación V35 (`5ab9819b`, continuando `v35-20261214-1026`) |
|---|---|
| Código y worktree | `5ab9819b03ed1f17f00062e185e8db9bd7051771` (`main`, integrando `sprint/v35-perf-rebalanceo-cinta` `ee54598e`, `sprint/v35-perf-arena-fauna` `c01225c4` y `sprint/v35-sonido-ambiental` `00945644`, además de la limpieza del repositorio `6eb92d4c`), worktree detached `AtlasParaIsa-anexo/worktrees/publico-v35-5ab9819b` con Node `v22.23.3`. |
| Perfil | Híbrido CPU + GPU 0 residente en VRAM (`CARTA_TORRE_PERFIL=v32`, `16` dueños en CCD `8-15,24-31`, `motor.percepcionV32=true`, `loteMinimo=256`). Addon `atlas_gpu.node` compilado en la torre contra Node `v22.23.3` ABI `127` (autoprueba GPU 0 `65,92 µs`, `16.384` elementos, `0` errores). |
| Mundo y cinta | Continúa `AtlasParaIsa-anexo/mundos/v35-20261214-1026` (semilla `3369708186`, instancia `9f2ccb6f-146d-4785-9b67-4d596f069d32`, credencial `access.scrypt` intacta, S e I intactos) y cinta `v35-20261214-1026-cinta` (`27 GiB` en disco, presupuesto de poda `50 GB` + reserva `4 GiB`; reanudó en época `2` desde `T182.902` tras parada limpia en `T182.901`). Reglas `14`, protocolo `10`, SQLite `5`, `snapshot-parts-v5` y cinta CNT2 n0–n4. |
| Acceso | Localhost directo (`https://localhost:3443/` `TTFB 15,0 ms`, `https://127.0.0.1:3443/` `TTFB 17,3 ms`), VPN (`https://100.64.0.1:3443/` `8,4 ms`), LAN (`https://192.168.78.211:3443/` `2,8 ms`) y dominio (`https://atlas.humanizar.tech/` `482,0 ms`) devuelven `200` con `/assets/index-CXZxCm0Q.js` (`sha256` `3dbe51268532…`, `#atlas-bootstrap`). `/api/cinta/meta`, `/api/cinta/chunk` y `/api/motor` sin sesión devuelven `401` y `POST /api/login` de origen ajeno devuelve `403`. |
| Observación en vivo | Reanudó en época `2` desde `T182.902` sin pérdida de ticks (`estado: ok`, `0` duras, `0` blandas, `0` recargas, `0` hijos Python). Tras asentarse el rebalanceo (`T183.447 → T183.533`, día `76,47`), el reloj de pared midió **`2,866 Hz`** reales frente a `2,533 Hz` antes del relevo (**`+13,16 %` en vivo**, ventana `/health` en `3,389 Hz`; en ventana de `60 s` incluyendo guardado durable de `1.917,9 ms`, `2,383 Hz` reales vs `2,340 Hz` reportados, `−1,81 %`), con **GPU 0 RTX 5070 Ti activa en `13` dueños (`1.074.801` lotes aceptados, `0` rechazados, `0` respaldos)**. Censo verificado en respaldo sellado `T183.200` (día `76,33`): **`1.102` habitantes (`1.100` mortales + S e I intactos)** en **7 generaciones vivas (`8–14`)**, `1.981` nacimientos, `895` muertes (`707` senescencia, `163` exposición, `25` inanición, **`0` deshidratación**), **`22` comunidades**, `6.451` enseñanzas y `68` intercambios. `/datos` bajó del `89 %` al `54 %` (`545 GiB` libres; 2 mundos completos retenidos: `v35-20261214-1026` y `v33-20261209-2302`). |
| Respaldos | `/mnt/Data2/respaldos-atlas-v35-20261214-1026` y su subdirectorio `cinta`. Respaldo previo al relevo verificado (`world-20261214-1713.sqlite.gz`, `160 MiB`, `gzip -t` OK) y primer respaldo bajo `5ab9819b` verificado (`world-20261214-1717.sqlite.gz`, `161 MiB`, `gzip -t` OK; cinta `cinta-20261214T220032Z-PeRCdscN`, `4,5 GiB`, `quick_check=ok`). `atlas-publico.service` y `atlas-lan-tls.service` activos y habilitados; timers horarios activos. |
| Validación | `deploy-check.sh 5ab9819b` verde (`build=0`, `smoke=0`), `check-links` `0` rotos, `typecheck` y `build` `0`, `258/258` pruebas combinadas (`v26-continuidad-multiescala` `8/8` aislado en `35,06 / 29,79 ms < 50 ms`), `25/25` suites E2E Node+Chromium (`render-hud-movil`, `v23-pantalla-e2e`, `v33-integracion-e2e`, `v34-rendimiento-cinta-e2e`), paridad `h=1` bit a bit `3/3` (`51926×2400`, `4200673908×720`, `4200673908 --n 300 × 1200`), CPU `h=1` `−14,0 %`, ABBA día 59 frío `+5,15 %` (`3,5×–4,5×` más lotes GPU), y las tres revisiones cruzadas multi-modelo aprobadas (`Opus 5.5` ↔ `Codex GPT-6.2-Sol`). |
| Vuelta atrás | Para volver a `54266cb1` sobre el mismo mundo V35: detener `atlas-publico.service`, sustituir atómicamente `~/.config/atlas-para-isa/publicacion-v35-54266cb1-antes-de-5ab9819b.env` sobre `publicacion-v24.env` y arrancar (`publico-v35-54266cb1` conservado). También siguen conservados `publicacion-v35-341a8539-antes-de-54266cb1.env` (`publico-v35-341a8539`) y la vuelta a V34 (`publicacion-v34-antes-de-v35.env`, `publico-v34-83059a49` y mundo `v33-20261209-2302`). **No arrancar dos mundos en paralelo.** |

## Anteriores, conservados

### V35 relevos anteriores (`341a8539` → `54266cb1`, 14-12-2026, mismo mundo `v35-20261214-1026`)

- **`54266cb1` (12:59:35 a 17:13:55 -05, época `1`, `T119.975 → T182.901`):** relevo sin reinicio para eliminar el sesgo de Jensen (`+44,5 %` → `+1,30 %`) en `/health` `ticksPorSegundo` (`MedidorRitmo` en `src/server/ritmo.ts`) y `motor.hz` (`0` cambios de física, `0` duras, `0` recargas). Respaldo final previo al relevo a `5ab9819b`: `world-20261214-1713.sqlite.gz` (`160 MiB`, `gzip -t` OK). [Contrato `54266cb1`](evidencia-2026-12-14/publication-v35-hz-reales.json).
- **`341a8539` (10:26:50 a 12:59:00 -05, época `0`, `T0 → T119.975`):** lanzamiento inicial de V35 resolviendo el colapso ecológico y demográfico de V33/V34 (`294` habitantes en día `50,08`, `5` generaciones vivas, `0` inanición/deshidratación, GPU 0 activa). [Contrato `341a8539`](evidencia-2026-12-14/publication-v35.json).

### V34 (del 10-12-2026 a las 08:30:46 -05 al 11-12-2026; relevada a V35 el 14-12-2026 a las 10:26:50 -05, en la torre)

V34 sirvió `83059a49` (código integrado `8e6fd657`) desde el worktree aislado `publico-v34-83059a49`, **continuando el mismo mundo vivo de V33 (`v33-20261209-2302`) sin reinicio** porque no altera la física ni el formato del mundo (`0` cambios de reglas/simulación; únicamente telemetría de solo lectura y UI/UX). Su población mortal se extinguió antes del día `168` (`T403200`, `0` mortales con S e I intactos; autopsia en [EVIDENCIA.md](EVIDENCIA.md)); se detuvo limpiamente el 11-dic y se respaldó antes del relevo a V35 (`world-20261214-1022.sqlite.gz`, `140 MiB`, `gzip -t` OK; cinta `cinta-20261214T152222Z-fn9eV3LI`, `8,0 GiB`, `quick_check=ok`). Introduce el **Modo Consola a ventana completa entre barras** (`98,06 %` de ancho con botón Maximizar, tecla `F` y pila unificada de `Esc`, manteniendo barra superior y cinta DVR visibles, KPI Motor restaurado, chips de ancla ≤2 clics, banda `Historia / Presente`, ayuda `?` y salto al mapa con contracción y centrado descontando el cajón) y **100 % de verdad de datos en la interfaz** (baja de `32/33` hallazgos en Rendimiento en V33 a **`0` hallazgos en `60/60` vistas** verificados por la nueva puerta automatizada `puerta-verdad-ui-v34.mts`), eliminando fases en `0 ms`, `Proyección` congelada, bloques legados (`Química algebraica`, `technology.dynamics`, `Contador legado`, cansancio muerto de fauna V23) y métricas duplicadas, y cableando en vivo `ultimoGuardadoMs` atómico en `/health`, `gpuPercepcion` del addon nativo CUDA V32 y la telemetría de cinta V33 (`paginasDormidas`, `fmt=col`, `bloqueL0`, niveles y tamaño en disco). [Contrato de publicación](evidencia-2026-12-10/publication-v34.json).

| Qué | Publicación V34 |
|---|---|
| Perfil | Híbrido CPU + GPU 0 residente en VRAM (`CARTA_TORRE_PERFIL=v32`, `motor.percepcionV32=true`, `loteMinimo=256`, `0` cambios de física). Addon `atlas_gpu.node` compilado en la torre contra Node `v22.23.3` (`puenteV8Ok: true`, `bibliotecaFijada: true`, autoprueba GPU 0 `245,4 µs`, `0` errores). |
| Mundo y cinta | Continúa `AtlasParaIsa-anexo/mundos/v33-20261209-2302` (semilla `4200673908`, instancia `d9a57d2c-629a-4c42-9ae2-8aa8a91ec67f`, credencial `access.scrypt` intacta) y `v33-20261209-2302-cinta` (`37.740` filas en `paginas_dormidas` al relevo). Reglas 14, protocolo 10, SQLite 5, `snapshot-parts-v5` y cinta CNT2 n0–n4 (tope 50 GB). |
| Acceso | Localhost directo (`https://localhost:3443` `TTFB 1,88 ms`, `https://127.0.0.1:3443` `TTFB 4,63 ms`), VPN (`https://100.64.0.1:3443` `1,78 ms`), LAN (`https://192.168.78.211:3443` `1,79 ms`) y dominio (`https://atlas.humanizar.tech` `512,7 ms`) devuelven `200` con `/assets/index-D8pm2yft.js` (`sha256` `1d1167f75454…`, `immutable` + `ETag`, `/` `private, no-store` + `#atlas-bootstrap`). `/api/cinta/meta`, `/chunk` y `/api/motor` sin sesión devuelven `401` y `POST /api/login` de origen ajeno devuelve `403`. |
| Primera observación | Reanudó en época `3` avanzando a `T298093` (día `124,21`, `11,68 Hz`, guardado durable `298.000` en `ultimoGuardadoMs = 3.175 ms`), **GPU 0 RTX 5070 Ti activa en producción** (`gpuPercepcion.estado: ok`, `4` dueños activos, `117.103` lotes aceptados, `0` rechazados, `0` respaldos, `139,1 MiB` VRAM), `estado: ok`, `0` duras, `0` recargas y `0` hijos Python. Censo en el respaldo `T298000`: `201` habitantes (`199` mortales), `2.868` animales de las 6 especies (`882` jabalíes, `703` ciervos, `677` liebres, `325` lobos, `164` peces, `117` zorros), `1.704` obras, `6` comunidades y `7,0 %` celdas con comida `> 0,1` (en vigilancia). |
| Respaldos | `/mnt/Data2/respaldos-atlas-v33-20261209-2302` y su subdirectorio `cinta`. Respaldos previos al relevo verificados (`world-20261210-0829.sqlite.gz`, `158 MiB`, `gzip -t` OK; cinta `cinta-20261210T133013Z-1T5HHTo2`, `6,3 GiB`, `quick_check=ok`, `0` errores FK) y primer respaldo bajo V34 verificado (`world-20261210-0831.sqlite.gz`, `156 MiB`, `gzip -t` OK); ambos timers horarios activos. |
| Validación | `deploy-check.sh 83059a49` verde en la torre (`build=0`, `smoke=0`), `puerta-verdad-ui-v34` verde (`60/60` vistas, `0` hallazgos, `0` errores JS/HTTP; GPU 0 verificada en reposo a lote 256 y activa a lote 1), `puerta-visual-v30` ampliada verde (`79,15 %` móvil libre, `98,06 %` consola maximizada, `0` solapes), paridad `h=1` `7/7` (`0` refs `atlas_gpu`/`libcuda`), regresión focal `144/144` + `44/44`, suite completa `3.912` pruebas con `0` regresiones V34 (los 7 fallos bajo carga pasaron aislados; solo persiste el fallo previo de crónica en `v24-server-endpoints` ya en `71c408a0`) y revisiones cruzadas aprobadas en los 4 frentes (`Opus 5.5`, `Muse Wonder 1.0`, `Codex Sol`). |
| Vuelta atrás | Detener `atlas-publico.service`, sustituir atómicamente `publicacion-v33-antes-de-v34.env` sobre `publicacion-v24.env` y arrancar el servicio (`publico-v33-69f9faaf` y los respaldos previos de las `08:29` quedan conservados). **No arrancar dos mundos en paralelo.** |

### V33 (mundo iniciado el 09-12-2026 a las 23:02:05 -05; relevado a V34 el 10-12-2026 a las 08:30:40 -05, en la torre)

V33 sirvió `69f9faaf` (código integrado `d2008e9e`) desde el worktree aislado `publico-v33-69f9faaf` sobre el mundo `AtlasParaIsa-anexo/mundos/v33-20261209-2302` (semilla `4200673908`, instancia `d9a57d2c-629a-4c42-9ae2-8aa8a91ec67f`), corrigiendo de raíz los cuadrados verdes `16×16` (`paginas_dormidas` en `cinta.idx.sqlite`, `fmt=col`, coherencia temporal `(epoca, tick)` hasta `320×240`) y la carga lenta (`immutable`, bootstrap HTML, `0` peticiones sin cámara, acceso localhost directo). [Contrato de publicación](evidencia-2026-12-10/publication-v33.json).

Corrió `9 h 28 m` sin incidentes hasta el paso `297.799` (día `124,08`, guardado durable `297.600`, `0` violaciones duras, `0` recargas, `37.740` filas en `paginas_dormidas`). Se respaldó (`world-20261210-0829.sqlite.gz`, `158 MiB`, `gzip -t` OK; cinta `cinta-20261210T133013Z-1T5HHTo2`, `6,3 GiB`, `quick_check=ok`, `0` errores FK) y se detuvo limpiamente (`Result=success`, `status=0`, `world.sqlite` y `cinta.idx.sqlite` `quick_check=ok`) para continuar el mismo mundo bajo V34. Su worktree `publico-v33-69f9faaf` y entorno de vuelta `publicacion-v33-antes-de-v34.env` quedan conservados. **No arrancarlo en paralelo.**

### V32 (mundo del 9 de diciembre de 2026, 18:26:14 a 23:02:00 -05, en la torre)

V32 sirvió `4abc7962` (código integrado `86e118c9`) desde el worktree aislado `publico-v32-4abc7962` sobre un **mundo nuevo limpio** con el perfil híbrido **CPU + GPU residente en VRAM (`CARTA_TORRE_PERFIL=v32`)** (`AtlasParaIsa-anexo/mundos/v32-20261209-1826`, semilla `714544687`, instancia `d3506ff9-5012-4ab8-8609-be5f65799832`). [Contrato de publicación](evidencia-2026-12-09/publication-v32.json) · [Diseño VRAM](DISENO-V32-GPU-VRAM-2026-12-08.md).

Alcanzó el día `112,58` (guardado durable `270.200`) con **`143` habitantes (`141` mortales), `1.601` animales, `1.893` obras y `32,7 %` celdas con comida `> 0,1`** (`0` violaciones duras, `0` recargas, confirmando en vivo la estabilidad ecológica de la Variante D). Se respaldó y detuvo limpiamente a las `23:02 -05` (`Result=success`, `status=0`, `world.sqlite` `quick_check=ok`, respaldo final `/mnt/Data2/respaldos-atlas-v32-20261209-1826/world-20261209-2301.sqlite.gz`, `128 MiB`, `gzip -t` OK, y cinta `cinta-20261210T040122Z-3t3zUivF`, `5,8 GiB`, `quick_check=ok`, `0` errores FK). Conservado intacto junto a su worktree `publico-v32-4abc7962` y su entorno de vuelta `publicacion-v32-antes-de-v33.env`. **No arrancarlo en paralelo.**

### V31 (mundo del 8 al 9 de diciembre de 2026, 17:13:34 a 18:26:10 -05, en la torre)

V31 sirvió `f671bbf3` (código integrado `a591940a`) desde el worktree aislado `publico-v31-f671bbf3` sobre un **mundo nuevo limpio** con perfil CPU puro (`AtlasParaIsa-anexo/mundos/v31-20261208-1713`, semilla `1857068238`, instancia `1dfce166-cfa1-452f-8b02-86b2b13b8c8a`). [Contrato de publicación](evidencia-2026-12-08/publication-v31.json).

Su población mortal alcanzó `98` habitantes en día `53,6`, cayó a `5` ancianos en día `78,0` y se extinguió antes del día `140,5` (dejando solo S e I con `122` animales de las 5 especies) por sobrepastoreo de fauna (`foodGt01Pct` cayó al `6,5 %` porque el carnívoro se saciaba con un mordisco y `FRACCION_VIDA_GESTACION_FAUNA=0,30` triplicó los partos de herbívoros), defecto corregido en V32 (`0b91cea0`). Se respaldó y detuvo limpiamente el 9 de diciembre a las `18:26 -05` (`status=0/SUCCESS`, `world.sqlite` `quick_check=ok`, respaldo final `/mnt/Data2/respaldos-atlas-v31-20261208-1713/world-20261209-1825.sqlite.gz`, `104 MiB`, `gzip -t` OK, y cinta `cinta-20261209T232609Z-BxL2VyWx`, `5,1 GiB`, `quick_check=ok`, `0` errores FK). Conservado intacto junto a su worktree `publico-v31-f671bbf3` y su entorno `publicacion-v31-antes-de-v32.env`. **No arrancarlo en paralelo.**

### V30.1 (mundo del 7 al 8 de diciembre de 2026, 17:47:55 a 17:12:58 -05, en la torre)

V30.1 sirvió `d851c19f` (hotfix demográfico `3495baa3` + ajuste de revisión cruzada `d851c19f`) desde el worktree aislado `publico-v30-1-d851c19f` sobre un **mundo nuevo limpio** con perfil CPU puro (`AtlasParaIsa-anexo/mundos/v30-1-20261207-1747`, semilla `2728652078`, instancia `8687843e-7dd3-4bfc-b171-b082c501f899`). [Contrato de publicación](evidencia-2026-12-07/publication-v30-1.json) · [Validación 5×35 d](evidencia-2026-12-07/v30-1-validacion-5x35d.json).

Alcanzó `313` habitantes (`G5–G8`), `1.382` animales y `737` obras en el guardado durable `140.400` (día `58,5`), antes de pausarse en `T140599` al rechazarse el guardado `140.600` (`VmHWM = 7,57 GiB`; los `23,9 GiB` del cgroup fueron caché de página de la cinta de `27 GB`). Se respaldó y detuvo limpiamente el 8 de diciembre a las `17:12:58 -05` (`status=0/SUCCESS`, `world.sqlite` `quick_check=ok`, respaldo final `/mnt/Data2/respaldos-atlas-v30-1-20261207-1747/world-20261208-1712.sqlite.gz`, `75 MiB`, `gzip -t` OK, y cinta `cinta-20261208T221255Z-xQGsIHUB`, `4,6 GiB`, `quick_check=ok`, `0` errores FK). Conservado intacto junto a su worktree `publico-v30-1-d851c19f` y su entorno `publicacion-v30-1-antes-de-v31.env`. **No arrancarlo en paralelo.**

### V30 (mundo del 7 de diciembre de 2026, 11:18:10 a 17:47:25 -05, en la torre)

V30 sirvió `a7c8f458` (código integrado `f88d2463`) desde el worktree aislado `publico-v30-a7c8f458` sobre un **mundo nuevo limpio** con perfil CPU puro (`AtlasParaIsa-anexo/mundos/v30-20261207-1118`, semilla `3962961108`). [Contrato de publicación](evidencia-2026-12-07/publication-v30.json).

Su población mortal se extinguió el día `34,31` (paso `82.337`, dejando solo a S e I) porque `PESO_CRECIMIENTO = 0,5` en `src/world/decision/personas.ts` impidió que 26/33 hijos G1 y 6/9 G2 superaran `3,3–9,9 kg` (`salud < SALUD_FERTIL = 0,55`). Se respaldó y detuvo limpiamente el 7 de diciembre a las `17:47:25 -05` en el guardado durable `1.458.000` (`world.sqlite` `quick_check=ok`, respaldo final `/mnt/Data2/respaldos-atlas-v30-20261207-1118/world-20261207-1747.sqlite.gz`, 51 MiB, `gzip -t` OK, y cinta `cinta-20261207T224722Z-vBv502SK`, 2,3 GiB, `quick_check=ok`, `0` errores FK). Conservado intacto junto a su worktree `publico-v30-a7c8f458` y su entorno `publicacion-v30-antes-de-v30-1.env`. **No arrancarlo en paralelo.**

### V29 (mundo del 5 al 7 de diciembre de 2026, en la torre)

V29 sirvió `bedd7c84` desde el worktree aislado `publico-v29-bedd7c84`. Conservó el mundo de V28 a partir del guardado confirmado **115.800**. Los refugios, obras y ruinas se distinguen al cambiar de escala y la cinta registra la acción real de los habitantes. [Contrato de publicación](evidencia-2026-12-05/publication-v29.json).

| Qué | Publicación V29 |
|---|---|
| Perfil | 16 dueños en los hilos `8-15,24-31` del CCD de 32 MiB. RTX 5070 Ti y RTX 2060 con grupos 12+4. Se conservó el perfil durante la reanudación. |
| Mundo y cinta | `AtlasParaIsa-anexo/mundos/v29-20261205-continuidad` y `v29-20261205-continuidad-cinta`. La cinta conserva los niveles n0–n4 previos y registra la bifurcación al retomar el paso durable. |
| Acceso | Dominio, VPN y LAN respondieron con el bundle `/assets/index-Uqo8znMi.js` verificado. La cinta exigió sesión y el servidor siguió en modo observación. |
| Verificación | La réplica aislada y el servidor público cruzaron el paso 116.000. Al inicio marcó 116.131, con 116.000 duradero, cero recargas y cero reinicios. El build, smoke y las pruebas por tandas pasaron. |
| Respaldos | `/mnt/Data2/respaldos-atlas-v29-20261205-continuidad` y su subdirectorio `cinta`. Primera copia verificada en el paso 116.000. |
| Vuelta a V28 | Detener `atlas-publico.service`, copiar `publicacion-v28-antes-de-v29.env` a `publicacion-v24.env` mediante sustitución atómica y arrancar el servicio. Ambos directorios originales de V28 siguen disponibles. |

V29 se detuvo el 7 de diciembre de 2026 a las 11:16:59 -05 (parada solicitada a las 11:15:58 -05; `stop-sigterm` agotó 60 s con 23 GiB de memoria pico y `0,194 Hz`, cerrando por `SIGKILL`; última salud observada en el paso `199.040`, último guardado durable `199.000` a las 11:07:06 -05, `world.sqlite` verificado con `PRAGMA quick_check=ok`). Antes del corte se verificaron el respaldo final del mundo (`/mnt/Data2/respaldos-atlas-v29-20261205-continuidad/world-20261207-1113.sqlite.gz`, 536 MiB, `gzip -t` OK) y la cinta (`/mnt/Data2/respaldos-atlas-v29-20261205-continuidad/cinta/cinta-20261207T161553Z-icmiDrhN`, 12 GiB, `quick_check=ok`, `0` errores FK). Sus directorios originales, su worktree `publico-v29-bedd7c84` y su entorno de vuelta `publicacion-v29-antes-de-v30.env` quedan intactos. **No arrancarlo en paralelo.**

### V28 (mundo iniciado el 4 de diciembre de 2026, 23:49:12 -05)

V28 sirvió `283c6cfd` desde el worktree aislado `publico-v28-283c6cf`. El visor agrupa los objetos del suelo, distingue obras y ruinas y aplica las respuestas de cinta solo para la cámara vigente. El motor corrige los cruces antes de publicar el frente compartido y la salud recupera el historial de incidencias tras un reinicio. [Contrato de publicación](evidencia-2026-12-05/publication-v28.json).

| Qué | Publicación V28 |
|---|---|
| Perfil | 16 dueños CPU fijados a `8-15,24-31`, los 8 núcleos con SMT del CCD de 32 MiB de L3 del 9950X3D. Afinidad verificada en los 38 hilos observados al inicio, incluidos ambos auxiliares CUDA. 12 dueños para la RTX 5070 Ti y 4 para la RTX 2060, con percepción por coste y rebalanceo. |
| Acceso | Observación en dominio, VPN y LAN con el bundle `/assets/index-ChIQXaNB.js` verificado en las tres entradas. Metadatos de cinta sin sesión devuelven 401. Chromium verificó el acceso público en escritorio y móvil. |
| Mundo y cinta | `AtlasParaIsa-anexo/mundos/v28-20261204-2347` y `v28-20261204-2347-cinta`, con la credencial de V27. Reglas 14, protocolo 10, SQLite 5 y cinta CNT2 n0–n4 con tope de 50 GB. |
| Primera observación | En 150 segundos avanzó del paso 1.616 al 6.795, con 6.600 guardado y 34,53 pasos/s de media. El servicio consumió el equivalente a 6,29 CPU lógicas. Ambos brokers operativos y contextos CUDA verificados. Cero recuperaciones y reinicios en la ventana. |
| Respaldos | `/mnt/Data2/respaldos-atlas-v28-20261204-2347` y su subdirectorio `cinta`. Primeras copias verificadas y timers horarios activos. |
| Validación | El código pasó 3.500 pruebas por tandas con 84 omisiones. El perfil pasó 20 casos de configuración y despliegue, typecheck, build y smoke oficiales y un arranque aislado con ambas GPU. |
| Vuelta a V27 | Detener `atlas-publico.service`, restaurar `publicacion-v27-87f4e27.env` sobre `publicacion-v24.env` mediante sustitución atómica y arrancar el servicio. |

V28 se detuvo tras rechazar el guardado del paso 116.000. Sus directorios originales de mundo y cinta quedan conservados. La publicación V29 continuó desde una copia verificada de su cabeza durable en el paso 115.800.

### V27 (mundo del 4 de diciembre de 2026, en la torre)

V27 sirve el commit `87f4e27d` desde el worktree aislado `publico-v27-87f4e27`. Conserva las reglas 14, el protocolo 10, el perfil de 32 dueños CPU y las dos GPU, con 24 dueños asociados a la RTX 5070 Ti y 8 a la RTX 2060. Sigue en modo de observación. [Contrato de publicación](evidencia-2026-12-04/publication-v27.json).

| Qué | Publicación V27 |
|---|---|
| Acceso | `atlas-publico.service` en `100.64.0.1:3000` y TLS en `:3443`. Dominio, VPN y LAN devolvieron 200, con SHA-256 del bundle `/assets/index-ByPZr6qu.js` cotejado en las tres entradas. Los metadatos de cinta sin sesión devolvieron 401. |
| Mundo y cinta | `AtlasParaIsa-anexo/mundos/v27-20261204-1530` y `v27-20261204-1530-cinta`, con la credencial de V26. Cinta CNT2 n0–n4 con tope de 50 GB. |
| Respaldos | `/mnt/Data2/respaldos-atlas-v27-20261204-1530` y su subdirectorio `cinta`. Primeras copias verificadas y timers horarios activos. |
| Primera observación | En 150 segundos de muestras, el paso avanzó de 693 a 4.837, alcanzó 4.800 guardado y promedió 27,63 pasos/s. Ambas GPU operativas, cero recuperaciones y cero reinicios. Son cifras del mundo recién iniciado. |
| Visor | El bundle de la torre pasó zoom, paneo y capas en Chromium con un mundo aislado autenticado, en escritorio y móvil. En producción se comprobó la pantalla de acceso. |
| Validación | Typecheck, build, smoke y 3.488 casos por tandas, con 84 omisiones. Tres casos pasaron en repetición controlada. Los resultados de latencia y los dos fallos de interfaz reproducidos en V26 están en el contrato. |
| Vuelta a V26 | Detener `atlas-publico.service`, restaurar `publicacion-v26-eb88876.env` sobre `publicacion-v24.env` mediante sustitución atómica y arrancar el servicio. El mundo y la cinta originales siguen en sus rutas. |

V27 cerró limpiamente a las 23:48:56 -05. Se verificó el mundo final en el paso 289.342 y la cinta n1–n4 en `/mnt/Data2/respaldos-atlas-v27-20261204-1530/cinta/cinta-20261205T044912Z-lv99K07N`. El original conserva también n0. La bitácora retuvo 8 recuperaciones del motor. El entorno de vuelta está en `publicacion-v27-87f4e27.env`.

### V26 (mundo del 3 al 4 de diciembre de 2026, en la torre)

Steven autorizó la fusión y publicación de **V26** con el perfil de máximo rendimiento. Se publicó `eb88876b` a las 09:19:44 -05, con mundo nuevo y cinta dedicada, tras la auditoría de Claude Opus 5.5 sobre `ed08d519` (**`APROBADO CON SALVEDADES`**, 0 bloqueantes y salvedades científicas S1–S4), el build y smoke de `scripts/deploy-check.sh eb88876b` y el respaldo final del mundo y la cinta de V25. [Contrato de publicación V26](evidencia-2026-12-02/publication-v26.json) · [Panel 8 semillas](evidencia-2026-12-02/v26-panel-8semillas.json) · [Ritmo y GPU](evidencia-2026-12-02/v26-ritmo-gpu.json) · [Puerta viva](evidencia-2026-12-02/v26-puerta-viva.json).

| Qué | Perfil de V26 |
|---|---|
| Código compilado y servido | `eb88876b` (código `ed08d519`), worktree detached `AtlasParaIsa-anexo/worktrees/publico-v26-eb88876` con Node 22.23.3. El dominio sirve `/assets/index-zWXILf0r.js` (`sha256` verificado). |
| Reglas, protocolo y guardado | `RULES_VERSION=14`, `PROTOCOL_VERSION=10`, SQLite `user_version=5` y formato `snapshot-parts-v5`. |
| Servicio y acceso | `atlas-publico.service` en `100.64.0.1:3000` + `atlas-lan-tls.service` en `:3443`, una sola instancia. Observación pura; `CARTA_AGENCIA_AUTENTICADA` apagada. |
| Mundo | `AtlasParaIsa-anexo/mundos/v26-20261203-0920` (`access.scrypt` heredado de V25). |
| Motor | 32 dueños CPU, rebalanceo ponderado T03 y ambas GPU (24 dueños en RTX 5070 Ti y 8 en RTX 2060, percepción por coste). La salvedad S3 sigue abierta para V27 por las divergencias del banco legado de ecología dual y la carga inicial de espejos de 20,28 MB frente al tope de 2 MB. |
| Cinta | `AtlasParaIsa-anexo/mundos/v26-20261203-0920-cinta`, CNT2 n0–n4, tope de 50 GB. |
| Respaldos | `/mnt/Data2/respaldos-atlas-v26-20261203-0920` y su `cinta`, con los timers horarios activos. |
| Verificación en vivo | Dominio, LAN y VPN `200`, `/api/cinta/meta` sin sesión `401`. A los 64 s: `ok`, tick 4.606, `76,4 Hz`, ambas GPU `ok`. A las 24 h (04-dic 09:29 -05): tick 305.483 (día 127), `2,37 Hz` (media 3,5 Hz), RSS 11 GiB, 0 reinicios del servicio y estado **`degradado`** por **1 recuperación del motor**. El paso 244.921 falló a las 04:56 UTC del 4 de diciembre. El mundo volvió a 244.800 y siguió. La causa quedó sin determinar con los registros disponibles. |
| Vuelta atrás | Copiar `~/.config/atlas-para-isa/publicacion-v25-8cbe455.env` sobre `publicacion-v24.env` y reiniciar el servicio; el mundo V25 quedó intacto. No arrancar ambos en paralelo. |

El seguimiento pospublicación (`REVISION-POSTPUBLICACION-V26.md`, retirado; en Git) compara los días simulados 14, 93 y 127 de esta ejecución y documenta la verificación del visor sobre el último respaldo.

V26 cerró limpiamente a las 15:39:48 -05, tras observar el paso 329.666. El corte guardó `/mnt/Data2/respaldos-atlas-v26-20261203-0920/corte-v27-20261204-153940/world-20261204-1539.sqlite.gz` y `/mnt/Data2/respaldos-atlas-v26-20261203-0920/cinta/cinta-20261204T204019Z-VTOA8Ors`. La copia de cinta archiva n1–n4. El directorio original conserva también n0.

### V25 (mundo del 2 al 3 de diciembre de 2026, en la torre)

Mundo `AtlasParaIsa-anexo/mundos/v25-20261202-1532` detenido limpiamente el 3 de diciembre a las 09:19:19 -05 y conservado con su cinta, su worktree `publico-v25-8cbe455` y su respaldo previo al corte `/mnt/Data2/respaldos-atlas-v25-20261202-1532/world-20261203-0919.sqlite.gz` + cinta `cinta-20261203T141930Z-kxo3kyis`. **No arrancarlo en paralelo.**

A las 15:32:17 -05 del 2 de diciembre se publicó **V25** (`8cbe455f`, código `ce98c869`) con mundo nuevo limpio y cinta CNT2 dedicada en la torre (`kratos`), tras auditar el corte con veredicto **`GO CON SALVEDADES`** de Claude Opus 5.5 (0 bloqueantes, 6 salvedades explícitas + 1 nota menor), pasar `scripts/deploy-check.sh 8cbe455f` (código `0`), completar `seed-99999` a 15/15 días con `verificar: true` (`0` violaciones, `1.158` organismos vivos `> 1.024` filas) y respaldar el mundo y la cinta previos de V24 antes del corte. [Contrato de publicación V25](evidencia-2026-12-02/publication-v25.json) · [Rendimiento/GPU/RSS](evidencia-2026-12-02/v25-rendimiento-gpu-rss.json) · [A/B y puerta viva](evidencia-2026-12-02/v25-ab-y-puerta-viva.json) · [Panel semillas nuevas y 99999](evidencia-2026-12-02/v25-panel-semillas-nuevas-y-99999.json).

| Qué | Perfil de V25 |
|---|---|
| Código compilado y servido | `8cbe455f` (código `ce98c869`), worktree detached `AtlasParaIsa-anexo/worktrees/publico-v25-8cbe455` con Node 22.23.3. El dominio sirve `/assets/index-1Sxr1FT4.js` (`sha256` verificado). |
| Servicio y acceso | `atlas-publico.service` en `100.64.0.1:3000` + `atlas-lan-tls.service` en `:3443`, una sola instancia. [Dominio público](https://atlas.humanizar.tech). |
| Mundo | `AtlasParaIsa-anexo/mundos/v25-20261202-1532`, instancia `8cc8258d-425b-4d80-a672-e91666565ba3` (`access.scrypt` heredado de V24). El mundo V24 y su cinta quedaron intactos y respaldados. |
| Reglas y mejoras V25 | `RULES_VERSION = 14`. Motor abierto Turbo con 32 dueños CPU y ambas GPU (24 dueños en RTX 5070 Ti + 8 en RTX 2060). Cierra `H-01` (`cedidoPor` en `TablaOrganismosSoA`), cablea `motor-garantias`/`motor-buzones`/`motor.terreno` (`H-02..H-06`) y reconcilia caza/dieta animal (`H-10`), optimiza `ArenaLotes` bit a bit (+29,4 % base / +12,9 % `n=350`) y activa economía material emergente (`trade` atómico mismo-dueño, `constructionHelp` físico pagado y caza efectiva 19×). |
| Guardado y vuelta atrás | Hilo persistidor, `snapshot-parts-v5`, `persistencia.cadaTicks=200`. **Salvedad #2:** los checkpoints V25 con garantías en vuelo llevan `MARCA_TICK_ORIGEN = -2` (solo hacia delante respecto a V24); cualquier rollback a V24 usa exclusivamente el respaldo/mundo previo (`publicacion-v24.env.v24-be50290`). |
| Cinta y visor | En `AtlasParaIsa-anexo/mundos/v25-20261202-1532-cinta`. Cinta dedicada `CNT2` de niveles n0–n4, catálogo `cinta.idx.sqlite`, tope de 50 GB decimales, fotogramas por dueño y sucesos directos. |
| Respaldos | Mundo y cinta en `/mnt/Data2/respaldos-atlas-v25-20261202-1532` y su subdirectorio `cinta` (respaldo inicial `world-20261202-1533.sqlite.gz` `gzip -t` OK y `cinta.idx.sqlite` `quick_check=ok`, `0` FK), con ambos timers horarios activos. |
| Verificación en vivo | Dominio, LAN y VPN `200`, `/api/cinta/*` sin sesión `401`; tras 1 h 22 m en vivo: `estado: ok`, `tick 38.586` (día 16, `ultimoTickGuardado 38.400`), `9,44 Hz`, `0` duras, `0` recargas, ambas GPUs `ok`. |

### V24 (mundos del 27 de noviembre al 2 de diciembre de 2026, 15:32 -05, en la torre)

Mundo `AtlasParaIsa-anexo/mundos/v24-inicio-20261127-1627` detenido limpiamente en el paso `170.268` (guardado durable `170.200`, `status=0`) y conservado intacto junto con su cinta `v24-inicio-20261127-1627-cinta`, su worktree `v24-auditoria-visor` (`be50290`) y su respaldo pre-corte `/mnt/Data2/respaldos-atlas-v24-inicio-20261127-1627/world-20261202-1531.sqlite.gz` (`gzip -t` OK) + cinta `cinta-20261202T203128Z-MuqR9OIp`. **No arrancarlo en paralelo.** Auditoría nocturna previa a V25: [auditoría estática](evidencia-2026-12-02/auditoria-estatica-v24.json) y [resumen de simulaciones](evidencia-2026-12-02/resumen-simulaciones-v24.json).

El mundo anterior abrió con `de86ec9` y completó la observación de su primera hora a las 02:19:10 -05. A las 10:59:41 -05 se publicó `3188026` sobre el mismo mundo y la misma cinta. Al mediodía se verificó `5544fec`, con la barra compacta. A las 12:11:41 -05 se verificó `6547f12`, que abre la ficha detallada al seleccionar al habitante. A las 12:26:40 -05 se verificó `0b5889d`, con los refugios materiales de una celda y la recuperación de la ficha tras mover el cabezal. A las 16:24:39 -05 se verificó `5af48b2`, con las recetas y reacciones registradas en el panel de Oficios. [Publicación inicial de V24](evidencia-2026-11-27/publication-v24.json) · [Relevo del visor](evidencia-2026-11-27/publication-v24-visor.json) · [Barra y fichas](evidencia-2026-11-27/publication-v24-barra-fichas.json) · [Ficha con un clic](evidencia-2026-11-27/publication-v24-ficha-directa.json) · [Refugios y ficha al recorrer Historia](evidencia-2026-11-27/publication-v24-refugios-ficha.json) · [Técnica grabada](evidencia-2026-11-27/publication-v24-tecnica-grabada.json).

A las 16:28:46 -05 se abrió un mundo nuevo con el visor publicado y una cinta independiente. Se comprobó el detalle corporal de los 16 habitantes en el paso 1 y el guardado del paso 400. Se archivó la apertura detallada del paso 1 al 397. [Contrato del mundo nuevo](evidencia-2026-11-27/publication-v24-mundo-inicio.json).

El perfil de la presentación pública reabrió ese mismo mundo desde el paso 24.874 y conservó su cinta. La RTX 5070 Ti y la RTX 2060 aceptaron resultados de percepción. En la primera medición de 13,24 s, el motor avanzó 18,36 pasos/s, la cinta llegó al paso 25.599 y el guardado durable al 25.600, con 72 habitantes registrados. Las dos réplicas de Atlas en la torre quedaron pausadas de forma reversible. [Relevo y medición](evidencia-2026-11-27/publication-v24-presentacion.json).

Oficios reintenta la cinta si falla la primera consulta y ofrece «Reintentar la cinta» si vuelve a fallar. El panel y el resumen superior muestran el alcance de la vista. En un fotograma del mundo público renderizado en Chromium a 1920×1080, ambos indicaron 15 habitantes con recetas. El panel mostró tres recetas distintas y una reacción aplicada. [Verificación de Oficios](evidencia-2026-11-27/publication-v24-oficios.json).

La revisión del visor comprobó las pestañas de Mundo y Vidas, las fichas de persona, fauna, obra y tesela, y los modales y controles de observación. Historia usa el fotograma elegido. Rendimiento distingue la medición grabada del monitor actual. Las vistas resumidas indican qué omitió la grabación. Materia muestra el catálogo y la última reacción recibidos con sus propios datos. El libro global de inventario material queda fuera de los fotogramas de la cinta actual. [Auditoría del visor](evidencia-2026-11-27/publication-v24-visor-auditado.json).

| Qué | Perfil de V24 |
|---|---|
| Código compilado y servido | `be50290`, worktree detached `AtlasParaIsa-anexo/worktrees/v24-auditoria-visor` con Node 22.23.3. El dominio sirve `/assets/index-DlYvI6Lw.js`. |
| Servicio y acceso | `atlas-publico.service` en `100.64.0.1:3000`, una sola instancia. [Dominio público](https://atlas.humanizar.tech). |
| Mundo | `AtlasParaIsa-anexo/mundos/v24-inicio-20261127-1627`, semilla 3159104107, instancia `d5af3361-7465-4326-97fa-f95c1aad30fc`. El mundo anterior y su cinta quedaron conservados. |
| Reglas | `RULES_VERSION = 14`. Motor abierto Turbo con 32 dueños CPU y ambas GPU para percepción, con grupos intercalados de 24 dueños en la RTX 5070 Ti y 8 en la RTX 2060. El selector por coste conserva la ruta CPU para los lotes que resuelve más rápido. Activadas materia, cuerpos, fauna, cohesión, natalidad, comunidades, técnica, obra e intentos. |
| Guardado | Hilo persistidor, cortes vivos transferibles de teselas y personas, adelanto de hasta tres pasos y `snapshot-parts-v5` con pesos por UID separados. `persistencia.cadaTicks=200`, `persistencia.ventanaEventosTicks=2400` y `red.deltas=true`. |
| Cinta y visor | En `AtlasParaIsa-anexo/mundos/v24-inicio-20261127-1627-cinta`. Cinta dedicada `CNT2` de niveles n0–n4, catálogo `cinta.idx.sqlite`, tope de 50 GB decimales, fotogramas por dueño y sucesos directos. Historia abre en **Tiempo real** (1 segundo del mundo por segundo) salvo preferencia guardada. **Paseo** reproduce un paso por segundo y **Borde vivo** sigue al motor. |
| Versiones | `PROTOCOL_VERSION` 10, SQLite de mundo `user_version` 5 y catálogo de cinta `user_version` 4. |
| Respaldos | Mundo y cinta en `/mnt/Data2/respaldos-atlas-v24-inicio-20261127-1627` y su subdirectorio `cinta`, con sendos timers horarios activos. |
| Perfil y lanzador | [perfil-v24.sh](../scripts/systemd/torre/perfil-v24.sh) · [perfil-presentacion-v24.sh](../scripts/systemd/torre/perfil-presentacion-v24.sh) · [publico-v24.sh](../scripts/systemd/torre/publico-v24.sh). |

En el mundo anterior, el censo de las 11:00 -05 registró **787 habitantes** en el paso 153800. En una vista detallada del paso 154065, los 134 habitantes tenían cuerpo y técnica registrados, 92 recordaban recetas y 535 de 538 construcciones mostraban piezas. La vista incluía una reacción aplicada en el paso 154000. En el nivel resumido de esa zona se conservaron las piezas y la reacción, aunque se omitieron los detalles individuales.

El visor consulta una sola casilla si el tramo resumido conserva detalle, tanto al seleccionar un habitante como al aterrizar tras mover el cabezal o avanzar un fotograma. La ficha usa datos del mismo habitante, paso y época. A 1920×1080, con la ficha abierta, la barra ocupa 860×52 px y la pista dispone de 480 px para recorrer la historia.

### Puertas anteriores al corte

- **Software por tandas.** 3.342 casos acreditados (3.289 pasan, 53 omitidos). La ejecución monolítica de `83b7cc3` conservó dos fallos. El dictamen incorpora T151 7/7 en `83b7cc3` y cinta 10/10 en `de86ec9`. Entre `38d26b3` y `de86ec9` cambiaron dos archivos de prueba y se cotejaron 784 blobs ajenos a pruebas. El smoke aislado de despliegue en `de86ec9` pasó 10/10.
- **Panel de motor en `38d26b3`.** 8/8 semillas vivas al día 30, T72000, con saldo exacto y cero violaciones en todas. El mínimo era 6/8. El contrato conserva los ocho resultados y los sellos del cierre.
- **Observación de laboratorio en `38d26b3`.** Fedora, 120 minutos y 241/241 respuestas `200`. Latencia p95 de `/health` de 1,536 ms. Avance visible T481→T39017 y durable T400→T39000. Reabrió en T39022, época 1, conservó el fotograma DVR T19501 y reanudó el avance. Chromium en 1440×900, 390×844 y 320×720.

### Corte y primera hora

El dominio respondió `200` y el HTML y los assets coincidieron con el build. Las solicitudes sin sesión a `/api/cinta/meta` y `/api/cinta/chunk` respondieron `401`. Las lecturas de salud avanzaron de T396 a T566 y el guardado durable confirmó T400, época 0, con materia. Se verificó por lectura local el fotograma T397 de L0. El respaldo inicial del mundo pasó `gzip -t` y el catálogo respaldado de cinta pasó `quick_check` y `foreign_key_check`. Los recibos están enumerados en el contrato.

La **primera hora** completó 121/121 respuestas `200`, sin errores HTTP, diagnósticos duros, recargas ni muestras degradadas. El tick visible avanzó de T433 a T47603 y el durable, de T400 a T47600. La latencia p95 del dominio fue de 617,259 ms y el uso p95 del hilo principal de 0,067 %. El RSS pasó de una mediana de 903,3 MiB en el primer cuarto a 1.240,4 MiB en el último, con pico de 1.337,2 MiB. El crecimiento observado no permite afirmar que la memoria haya alcanzado una meseta.

Los **primeros respaldos programados** de las 02:00 -05 cerraron con código 0. Se verificaron el archivo del mundo `world-20261127-0200.sqlite.gz` y el respaldo L1–L4 de la cinta `cinta-20261127T070007Z-WQRDjTLW`. El contrato enlaza los recibos.

El **panel de 60 días** está en curso. Se verificaron ocho de ocho arranques en laboratorio, seis en la torre y dos en Fedora, con réplicas nuevas de `de86ec9` independientes del mundo público y del panel de 30 días. La verificación de arranque acredita la configuración inicial. El resultado de 60 días queda pendiente.

- V22 (`a7ec79b`, worktree `publico-v22`) se detuvo durante el corte del 27 de noviembre. Atendía en la **ruta histórica del mundo V21**, `AtlasParaIsa-anexo/mundos/v21-20261124`, con `world.tape.sqlite` y `/api/tape/*`. La fase de parada comenzó a las 00:51:36 -05. El conjunto frío verificado queda en `/mnt/Data2/vuelta-atlas-v22-de86ec9`, con restauración comprobada en T127580. El expediente `archivo/v24-orquesta/corte-de86ec9/VUELTA-V22.md` conserva el lanzador fijado y los pasos de retorno, incluso con `main` adelantado. V23 no se publicó.

### V21 (mundo abierto el el 24 de noviembre de 2026, 09:56 -05, en la TORRE)

| Qué | Valor |
|---|---|
| URLs | Público: <https://atlas.humanizar.tech> · VPN (Tailscale): `https://100.64.0.1:3443` · LAN: `https://192.168.78.211:3443` (excepción explícita de Steven sobre origen único: `CARTA_EXTRA_ORIGINS` empareja estrictamente `Host ↔ Origin` en HTTPS con cookie `Secure` y `access.scrypt`) |
| Código compilado y servido | `2b93250` (despliegue inicial `ebcabe0` a las 09:56 -05 + relevo en caliente a `2b93250` a las 10:19 -05 sobre el mismo mundo V21 sin reinicio; `publico-v21` en `ebcabe0` conservado para rollback; [contrato V21](evidencia-2026-11-24/publication-v21.json)): **motor Turbo sin tope de FPS (`CARTA_TURBO=1`, `tickMs=0`) + cinta DVR independiente en SQLite WAL (`world.tape.sqlite`, `auto_vacuum=INCREMENTAL`, keyframes gzip cada 60 pasos + parches incrementales por campo/tecnología/estadísticas/planos/comunidades + supresión de micro-deriva ecológica, anillo rodante de 20 000 fotogramas ≈ 8,3 días simulados / ~55 min de reproducción a 1×) + reproductor cine a 60 fps en cliente** (Play/Pausa `Espacio`, velocidades `0,5×`–`25×`, paso a paso `,`/`.`, línea temporal con sparkline SVG y vista previa, `⚡ Motor: X Hz · +N adelantados` y `● Borde vivo`) + **modo observador puro (`CARTA_OBSERVER_ONLY=1`)** sin órdenes directas a NPC (`410` en HTTP/WS) + **corrección demográfica de construcción modular** (verificada en 4/4 semillas tras la ablación de V20) + todos los pilares V20/V19/V18 (química algebraica conservada `C/Si/Ca/Fe/S/H`, edificios poliominó con sinergias locales, caminos estigmérgicos y empedrado autónomo, cultivos en 4 etapas, 28 hilos CPU + Dual-GPU `[0,1]`, heap V8 64 GiB) |
| Ley activada | **V21 abierto (`RULES_VERSION = 14`, `CARTA_OPEN_WORLD=1`, `CARTA_SIM_WORKER=1`, `CARTA_TURBO=1`, `CARTA_TAPE=1`, `CARTA_OBSERVER_ONLY=1`)**: `motor.hilos=28`, `motor.gpu=[0,1]`, `motor.soaTerreno=true`, `motor.particionarPersonas=true`, química algebraica + edificios poliominó + caminos estigmérgicos + factores V19 (`L/S/B/T/F/R/M/E` con `construccion.modular` corregida), `agua.cuencas=0.36`, `poblacion.natalidadVecindad=true` (`radioVecindadNatalidad=16`), `social` (`radioConvivencia=12`, `disolucion=1`, `maxComunidades=0`), `red.deltas=true`, `gobernador.presupuestoMs=5000` (`techo`), `persistencia.cadaTicks=200`, `persistencia.ventanaEventosTicks=2400` y admisión `limites.chunks=65536` |
| `main` | ver `git log`; lo servido es `2b93250` |
| Reglas | `RULES_VERSION` 14 (`CARTA_OPEN_WORLD=1`, defaults históricos conservados en `DEFAULT_PARAMS`) |
| Protocolo / SQLite | `PROTOCOL_VERSION` 10 / mundo `user_version` 5 / cinta DVR `user_version` 1 |
| Máquina | Torre: `atlas-publico.service` en `100.64.0.1:3000` + `atlas-lan-tls.service` en `100.64.0.1:3443` y `192.168.78.211:3443`, código en `AtlasParaIsa-anexo/worktrees/publico-v21-r3` (`publico-v21`, `publico-v20` y anteriores conservados para rollback; proceso «carta-isa», `NODE_OPTIONS=--max-old-space-size=65536`, drop-in CPUWeight/IOWeight 10000, `COMPUTE_NVRTC=/opt/cuda/lib64/libnvrtc.so`, ambas GPU RTX 5070 Ti + RTX 2060 activas en VRAM). No arrancar servicios del portátil ni `atlas-servidor`/`atlas-respaldo` de la torre |
| Mundo | V21, semilla 51926, identidad `8eed7817-14f4-44c2-8aca-8ceb14dbd411`, creado vacío el 24-11 09:56 -05 en NVMe `/datos/workspaces/personal/AtlasParaIsa-anexo/mundos/v21-20261124` (credencial `access.scrypt` copiada de V20) |
| Parámetros persistidos | `CARTA_OPEN_WORLD=1`, `CARTA_SIM_WORKER=1`, `CARTA_TURBO=1`, `CARTA_TAPE=1`, `CARTA_OBSERVER_ONLY=1`, `CARTA_TAPE_MAX_FRAMES=20000` + `CARTA_PARAMS` (`gobernador.presupuestoMs=5000`, `persistencia.cadaTicks=200`, `persistencia.ventanaEventosTicks=2400`, `red.deltas=true`, `limites.chunks=65536`, `teselasActivas=16777216`, `comunidades=16777216`, `fauna=100663296`), gobernador `techo` y reglas 14 |
| Respaldos | HDD `/mnt/Data2/respaldos-atlas-v21` (timer horario `atlas-respaldo-publico.timer`, `RETENCION=24`, `RESPALDO_METODO=backup`, `MemoryHigh=3G`, `IOSchedulingClass=idle`, `Nice=15`) |
| Contrato | [publication-v21.json](evidencia-2026-11-24/publication-v21.json) |

Lo que acreditó la publicación V21: ablación de 9 brazos sobre V20 aislando la extinción mortal en `construccion.modular=true` (`V20_ALL pop=8` vs `NO_B_modular pop=93`) y corrección validada al día 15 en 4/4 semillas (`51926`: `pop=47, births=52, structs=75, chemFormulas=209`; `19104`: `pop=29`; `19101`: `pop=23`; `19103`: `pop=21`, cero extinciones); `53/53` pruebas V21 (`v21-tape-store`, `v21-turbo-server`, `v21-dvr-client`) y `180/180` pruebas de regresión unificada en 25 suites (`0` fallos); banco de cinta 500k teselas / 1 500 habitantes (`keyframe 47,9 KB`, `delta 262 B`, `182,6×` menor); `deploy-check.sh 2b93250` salida `0` (`10/10` smoke PASS); `gpuAutoprueba` PASS en GPU 0 (`14,20 ms`) y GPU 1 (`7,25 ms`); verificación viva en público (`200`), LAN (`2–5 ms`, `observerOnly=true, tapeEnabled=true, turbo=true`), `403` en `POST /api/login` de origen ajeno y `401` en `/api/tape/*` sin sesión; en vivo al día 8 (`tick 17 897`, ~24 min reales): `simHz=18,6 Hz` (`p50=8,68 ms`), `44` habitantes vivos (`30` nacimientos, `2` muertes), `7` comunidades, `45` estructuras, `130` fórmulas químicas, `25` teselas empedradas, deltas medios `17,1 KB` (`36,4 MiB` para 1 378 fotogramas, `auto_vacuum=INCREMENTAL`) y respaldo íntegro `/mnt/Data2/respaldos-atlas-v21/world-20261124-1020.sqlite.gz` (`17 MiB`, `gzip -t` OK).

- V20 (código `e7331ed`, reglas 14 + `CARTA_OPEN_WORLD=1` + `CARTA_SIM_WORKER=1`), servido del 24-11 01:58 al 24-11 09:56 -05 (alcanzó el día 118,35, tick 284 044, 90 fórmulas químicas, 373 recetas archivadas, 2 731 chunks archivados; 171,3 MiB SQLite, pero los mortales se extinguieron hacia el día 17 dejando solo a S e I vivos — `people=2`, `births=14` — por el atasco en `construccion.modular` corregido en V21); mundo detenido e intacto en `AtlasParaIsa-anexo/mundos/v20-20261124` (worktree `publico-v20`); último respaldo antes del corte `/mnt/Data2/respaldos-atlas-v20/world-20261124-0954.sqlite.gz` (50 MiB, `gzip -t` OK). **No arrancarlo.**

- V19 (código `f953b11`, reglas 13 + `CARTA_OPEN_WORLD=1`), servido del 24-11 00:57 al 24-11 01:58 -05 (alcanzó el día 14,66, tick 35 174, 3 vivos, 13 nacimientos; 99,9 MiB SQLite; afectado ya por la misma regresión modular); mundo detenido e intacto en `AtlasParaIsa-anexo/mundos/v19-20261124` (worktree `publico-v19`); último respaldo `/mnt/Data2/respaldos-atlas-v19/world-20261124-0155.sqlite.gz` (23 MiB). **No arrancarlo.**

- V18 (código inicial `8be94ea`, relevo en caliente `4c97666`, reglas 12 + `CARTA_OPEN_WORLD=1`), servido del 22-11 21:24 al 24-11 00:55 -05 (alcanzó el día 91,75, tick 220 200, **10 210 vivos**, 16 500 nacimientos, 1 210 comunidades, 2 033 estructuras, 11 579 chunks archivados; 5,42 GiB SQLite); mundo detenido e intacto en `AtlasParaIsa-anexo/mundos/v18-20261122` (worktrees `publico-v18`, `publico-v18-r2`); último respaldo antes del corte `/mnt/Data2/respaldos-atlas-v18/world-20261124-0054.sqlite.gz` (920 MiB). **No arrancarlo.** Contratos: [publication-v18-r2.json](evidencia-2026-11-23/publication-v18-r2.json), [publication-v18.json](evidencia-2026-11-22/publication-v18.json).

- V17 (código `db4998a`, reglas 12 + `CARTA_OPEN_WORLD=1`), servido del 22-11 13:27 al 22-11 21:23 -05 (alcanzó el día 57,75, tick 138 600, 2 926 vivos, 268 comunidades, 4 154 nacimientos, 1 292 recetas, 190 976 teselas, 2 303 chunks; 4,0 GiB SQLite); mundo detenido e intacto en `AtlasParaIsa-anexo/mundos/v17-20261122` (worktree `publico-v17`); último respaldo antes del corte `/mnt/Data2/respaldos-atlas-v17/world-20261122-2121.sqlite.gz` (483 MiB, `gzip -t` OK). **No arrancarlo.** Contrato: [publication-v17.json](evidencia-2026-11-22/publication-v17.json).

- V16 (código `d091f7a`, reglas 12 + `CARTA_OPEN_WORLD=1`), servido del 22-11 01:42 al 22-11 13:25 -05 (alcanzó el día 50,04, tick 120 100, 3 204 vivos, 202 comunidades, 4 703 nacimientos, 2 333 recetas, 259 584 teselas); mundo detenido e intacto en `AtlasParaIsa-anexo/mundos/v16-20261122` (worktree `publico-v16`); último respaldo antes del corte `/mnt/Data2/respaldos-atlas-v16/world-20261122-1319.sqlite.gz` (631 MiB, `gzip -t` OK). **No arrancarlo.** Contrato: [publication-v16.json](evidencia-2026-11-22/publication-v16.json).

- V15 (código inicial `179b44d`, actualizado a `a928287`, reglas 12 + `CARTA_OPEN_WORLD=1`), servido del 21-11 15:48 al 22-11 01:40 -05 (alcanzó el día 40,58, tick 97 400, 4 867 vivos, 371 comunidades, 5 954 nacimientos, 35 613 recetas); mundo detenido e intacto en `AtlasParaIsa-anexo/mundos/v15-20261121` (worktrees `publico-v15`, `publico-v15-r3`); último respaldo antes del corte `/mnt/Data2/respaldos-atlas-v15/world-20261122-0139.sqlite.gz` (535 MiB, `gzip -t` OK). **No arrancarlo.** Contratos: [publication-v15-r3.json](evidencia-2026-11-19/publication-v15-r3.json), [publication-v15.json](evidencia-2026-11-19/publication-v15.json).

- V14 (código inicial `aebce69`, actualizado a `f550c04` y `c1fe393`, reglas 11 + COM + COM-D′), servido del 19-11 00:42 al 21-11 15:48 -05 (alcanzó el día 601,29, tick 1 443 100, 649 vivos, 64 comunidades, 23 648 nacimientos; 4,0 GiB SQLite); mundo detenido e intacto en `AtlasParaIsa-anexo/mundos/v14-20261119` (worktrees `publico-v14`, `publico-v14-r2`, `publico-v14-r3`); último respaldo antes del corte `/mnt/Data2/respaldos-atlas-v14/world-20261121-1545.sqlite.gz` (852 MiB, `gzip -t` OK). **No arrancarlo.** Contratos: [publication-v14-r3.json](evidencia-2026-11-19/publication-v14-r3.json), [publication-v14-r2.json](evidencia-2026-11-19/publication-v14-r2.json), [publication-v14.json](evidencia-2026-11-19/publication-v14.json).

- V13 (código `c7b3bb3`, reglas 11 + COM + COM-D′), servido del 30-09 07:26 al 17-11 13:13 -05 (alcanzó el día 9 252,79, tick 22 206 700, 641 vivos, 369 708 nacimientos, 0 caídas; 24,43 GiB SQLite); mundo detenido e intacto en `AtlasParaIsa-anexo/mundos/v13-20260930` (worktree `publico-v13`); último respaldo `/mnt/Juegos/respaldos-atlas-v13/world-20261118-2000.sqlite.gz` (5,12 GiB, `gzip -t` OK; 5 copias duplicadas deduplicadas). **No arrancarlo.** Contrato: [publication-v13.json](evidencia-2026-09-30/publication-v13.json).

- V12 (código `ced1fec`, reglas 11 + COM), servido del 28-09 20:59 al 30-09 07:26 -05; mundo detenido e intacto en `AtlasParaIsa-anexo/mundos/v12-20260928` (worktree `publico-v12`); último respaldo `v12-respaldos/world-20260930-0725.sqlite.gz` (gzip íntegro). **No arrancarlo.** Detalle de su publicación:

| Qué | Valor |
|---|---|
| URL | <https://atlas.humanizar.tech> |
| Código compilado y servido | `ced1fec` desde el 28-09 20:59 -05 ([contrato](evidencia-2026-09-28/publication-v12.json)): reglas 11 + poda de leyes refutadas (NAT-L, vocación), T100, arreglo de HOG-2010 y del tope fijo de identidades (`MAX_LEGACY_CACHE`); sin cambio de dinámica con parámetros por defecto |
| Ley activada | **COM**: `social.radioConvivencia=12` (la pertenencia a una comunidad sigue a la convivencia y la confianza, con fisión por distancia), activada por `CARTA_PARAMS` y persistida. Cribado preregistrado de 6 semillas × 60 días: comunidades vivas 5/6, natalidad 6/6 sin daño, C1–C7 6/6 (contrato) |
| `main` | ver `git log`; lo servido fue `ced1fec` |
| Reglas | `RULES_VERSION` 11 (+ COM por parámetro) |
| Protocolo / SQLite | `PROTOCOL_VERSION` 10 / `user_version` 5 |
| Máquina | Torre: `atlas-publico.service` en 100.64.0.1:3000, código en `AtlasParaIsa-anexo/worktrees/publico-v12` (proceso «carta-isa», drop-in CPUWeight/IOWeight 10000) |
| Mundo | V12, semilla 51926, identidad `3b0a6a0f-ec88-4949-8364-17ac6ec4edab`, creado vacío el 28-09 20:59 -05 en `AtlasParaIsa-anexo/mundos/v12-20260928` (credencial `access.scrypt` copiada de V11: misma contraseña, solo el hash) |
| Parámetros persistidos | `gobernador.presupuestoMs=5000`, `social.radioConvivencia=12` (`CARTA_PARAMS`), gobernador `techo`, límites de admisión del anfitrión y el paquete de reglas 11 |
| Respaldos | `AtlasParaIsa-anexo/publicaciones/v12-respaldos` (timer horario `atlas-respaldo-publico.timer`) |
| Contrato | [publication-v12.json](evidencia-2026-09-28/publication-v12.json) |

Lo que esta publicación **no** acreditó: el criterio de 60 días de [GOAL.md](../GOAL.md) **no se cumple**; C8 falla (con COM la diversidad entre comunidades sube de nivel pero no crece) y su lectura v4 la decide Steven. Límites conocidos de COM: el tope de fundación de 8 comunidades estaba activo y quedaban restos pequeños (la disolución local COM-D′ estaba en diseño; ya integrada en V13). La población la sigue regulando el cupo global de 40 nacimientos/día (D2 pendiente).

- V11 (código `5a36ce6`, reglas 11), servido del 24-09 02:35 al 28-09 20:59 -05; mundo detenido e intacto en `AtlasParaIsa-anexo/mundos/v11-20260924` (día ~815, 642 vecinos, 3 comunidades del día 1); último respaldo `v11-respaldos/world-20260928-2056.sqlite.gz`. **No arrancarlo.** Detalle de su publicación:

| Qué | Valor |
|---|---|
| URL | <https://atlas.humanizar.tech> |
| Código compilado y servido | `5a36ce6` desde el 24-09 02:35 -05 (en el portátil hasta las 08:34, en la torre desde las 08:35: [contrato de la publicación](evidencia-2026-09-24/publication-v11.json), [contrato de la mudanza](evidencia-2026-09-24/publication-v11-torre.json)): reglas 11 (conflicto legible) y el arte del suelo por campo (bordes orgánicos de biomas, desgaste y orillas; agua sin cuadros). Contiene también, **a 0**, las leyes candidatas de C8 (`conducta.vocacion`, `social.hogarTrabajo`) y de natalidad local (`poblacion.natalidadLocal`): el mundo por defecto es bit a bit el de reglas 11 |
| `main` | ver `git log`; lo servido fue `5a36ce6`, no necesariamente el HEAD de `main` |
| Reglas | `RULES_VERSION` 11: reglas 10 + `social` { disputaNecesidad 0,45, disputaEscasez 3, disputaRadio 3, memoriaDisputa 8 } y gobernador `techo` |
| Protocolo | `PROTOCOL_VERSION` 10 |
| SQLite | `user_version` 5 (instantáneas paginadas) |
| Máquina | **Torre** desde el 24-09 08:35 (Steven: portátil liberado, una sola instancia en la torre con todos sus recursos): servicio de usuario `atlas-publico.service` en 100.64.0.1:3000 (la IP que usa el dominio), código en el worktree `AtlasParaIsa-anexo/worktrees/publico-v11`; el puente `atlas-puente.service` quedó parado y deshabilitado. En el portátil, `atlas-publico.service` y su timer están deshabilitados y la copia del mundo renombrada a `v11-20260924-MUDADO-A-TORRE-0835`: **no arrancarlos** (bifurcaría el mundo) |
| Mundo | V11, semilla 51926, identidad `42704a7e-d5b7-4ee9-bef0-7c7ced2cb3b3`, creado vacío el 24-09 02:35 -05 en el portátil y mudado con el servicio parado (mismo sha256): `/datos/workspaces/personal/AtlasParaIsa-anexo/mundos/v11-20260924` de la torre (credencial `access.scrypt` copiada de V10: misma contraseña, solo el hash). Al mudarse: día 38,7, 631 vecinos, 1 057 nacimientos |
| Parámetros persistidos | `persistencia.cadaTicks=100`, `gobernador.politica=techo`, `gobernador.presupuestoMs=5000` (`CARTA_PARAMS`), límites de admisión del anfitrión y el paquete de reglas 11 (contrato) |
| Respaldos | Torre: `AtlasParaIsa-anexo/publicaciones/v11-respaldos` (timer horario `atlas-respaldo-publico.timer`). Portátil (ya sin servicio): `~/atlas-lab/respaldos` con el último de V10 (`world-20260924-0232`) y el de V11 antes de la mudanza (`world-20260924-0834`) |
| Servicios | Torre: `atlas-publico.service` (`scripts/systemd/torre/publico.sh`, drop-in CPUWeight/IOWeight 10000) y `atlas-respaldo-publico.timer`; copias en `scripts/systemd/torre/`. Deshabilitados: `atlas-puente.service`, `atlas-servidor.service` y `atlas-respaldo.timer` de la torre (V10), y los del portátil |
| Gate | Gemelo de laboratorio SEM2-51926 (reglas 11, semilla 51926, 60 días): C1–C7 cumplen, C8 falla; `scripts/deploy-check.sh 5a36ce6` verde; suites del arte y de la ley de natalidad sin fallos reales (contrato) |
| Contrato | [publication-v11.json](evidencia-2026-09-24/publication-v11.json) y [publication-v11-torre.json](evidencia-2026-09-24/publication-v11-torre.json) (mudanza) |

Lo que esta publicación **no** acredita: el criterio de 60 días de [GOAL.md](../GOAL.md) **no se cumple**: C8 (diversidad de conducta creciente) falla en todas las semillas del laboratorio con estas reglas (ver [EVIDENCIA](EVIDENCIA.md)). La meseta de población (~630–700) la pone el cupo global de 40 nacimientos/día (`poblacion.nacimientosPorComprobacion`), un regulador de software; la alternativa local NAT-L quedó refutada en su cribado del 24-09. El motor es de un solo hilo y se frenará cuando el mundo crezca.


- V10 (código servido por última vez `b5def74`, reglas 10): mundo en `~/atlas-lab/mundos/v10-20260922` del portátil, intacto y detenido el 24-09 02:35 -05 (día ~165, ~700 habitantes); último respaldo `world-20260924-0232.sqlite.gz`. La copia de la torre (`AtlasParaIsa-anexo/mundos/v10-20260922`) es el estado de la mudanza (tick 322 800) y **no debe arrancarse**. Contratos: [publication-v10.json](evidencia-2026-09-22/publication-v10.json), [publication-v10-portatil.json](evidencia-2026-09-23/publication-v10-portatil.json) y [publication-v10-portatil-perf3-e0.json](evidencia-2026-09-23/publication-v10-portatil-perf3-e0.json).
- V7 (`3dd615e`, reglas 7, protocolo 9, SQLite 4): mundo en
  `/datos/workspaces/personal/AtlasParaIsa-anexo/mundos/v7-20260922`, intacto; se extinguió por la política
  `apagar` del gobernador. Contrato: [publication.json](evidencia-2026-09-22/publication.json).
- Publicaciones anteriores a V7: registros históricos en [EVIDENCIA](EVIDENCIA.md).

## Trabajo en curso

- Hoja de ruta vigente: [PLAN](../PLAN.md); intención que manda: [meta viva](META-VIVA.md).
- Las campañas Spec Kit de septiembre se retiraron del árbol el 14-12-2026 y siguen íntegras en Git
  (`git show 0aac75f9:specs/<ruta>`): `specs/001-mundo-solido-masivo/` (cerrada el 2026-09-19) y
  `specs/002-mundo-ilimitado/`, cuyo último estado (septiembre) dejó la Etapa A integrada, la ola 2 de B
  (T115/T117/T120, ramas `sprint/t115..t120-20260930`) sin integrar y los Gates A (T110) y B (T118/T119)
  sin cerrar; las versiones V14–V35 siguieron por otra hoja de ruta. Los informes de 002 que cita
  [EVIDENCIA](EVIDENCIA.md) se conservan en [archivo/informes-002](archivo/informes-002/) y el contrato
  de límites en [T100-LIMITES-CONTRATO](T100-LIMITES-CONTRATO.md).

## Cómo se actualiza

Al publicar, con el procedimiento de CLAUDE.md/AGENTS.md: nuevo `publication-*.json` con el commit, el gate y las
comprobaciones en vivo; después, esta tabla y la sección de anteriores, y `npx tsx scripts/check-links.ts`
para no dejar enlaces rotos. Ningún otro documento repite
el commit vigente; CLAUDE.md/AGENTS.md nombran además el directorio del mundo para que ningún agente lo toque.
