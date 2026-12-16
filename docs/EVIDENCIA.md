# Evidencia vigente

> Los enlaces a `../artifacts/…` de este registro apuntan a un directorio local que git ignora: no
> están versionados y no existen en otros clones. Los que existían el 2026-09-22 se copiaron, con su
> `MANIFEST.sha256`, a `/datos/workspaces/personal/AtlasParaIsa-archivo/evidencia-local-20260922`
> (local, no versionado). Desde esa fecha, lo que solo existe en local se cita así, sin enlace, y
> `npx tsx scripts/check-links.ts` comprueba los enlaces de todos los .md. El estado publicado está
> en [ESTADO.md](ESTADO.md). Los instrumentos de las campañas cerradas del 22 de septiembre
> (coherencia, reserva familiar V8/V9, semilla por defecto y continuación de checkpoints), sus tests,
> sus runbooks y los bancos de un solo uso se retiraron de main y se conservan en el tag
> `archivo/campanas-20260922`; las evidencias JSON que produjeron siguen en `docs/evidencia-2026-09-22/`.
> Las revisiones narrativas `docs/REVISION-*.md` que este registro cita como «retirada; en Git» salieron
> del árbol el 14-12-2026; se recuperan con `git show 0aac75f9:docs/<nombre>`.

## 16 de diciembre de 2026 — Validación completa (7/7 puertas) y publicación de V36 (`e19bfbed`)

Tras auditar el comportamiento maduro de V35 (día `97`: colapso de alimento en el núcleo a `0,075`, `0` cazas humanas, `0` trueques, `1,5 %` afiliación comunitaria, planos derivados de hasta `187` celdas y fallo multi-dueño `T202.600` al guardar), se integraron **9 frentes disjuntos con revisión cruzada obligatoria multi-modelo** en **`e19bfbed7b7af4c463470fd2870360c4d0988255`** (`main`, `43` archivos, `+5.249/−396`) y se publicó **V36** en un mundo nuevo limpio en la torre (`v36-20261216-1224`, semilla `4110366619`, instancia `db2323bf-fce6-4acc-91aa-8abb2b333a5b`). [Contrato de publicación V36](evidencia-2026-12-16/publication-v36.json) · [Panel corto 12×30 d](evidencia-2026-12-16/panel-corto-resumen.json) · [Puerta V30(c) día 26](evidencia-2026-12-16/v30c-d26-informe.json) · [Estado publicado](ESTADO.md).

- **Frentes integrados y revisados:** F1 legado de planos derivados `T202.600` (`39dba25c`, Codex → Opus), F2A Coordinador+Dueño 0 (`dc27006c`, Codex → Opus, corte `390 → 214 ms`), F2B escritor de cinta CNT2 bit a bit + `CARTA_GPU_DISPOSITIVO` (`1585a63c`, Opus → Codex, `−26–28 %` CPU/fotograma), F3 ecología regenerativa de dosel+cultivo, sedimentos/peces, caza humana con guarda V30.1, comunidades y ayuda en obra (`9312950a`, Codex → Opus/Gemini), F4 planos construibles por demanda colectiva (`uses > 0`), despensas solo comida y empedrado local (`1826f195`, Codex → Opus/Gemini), F5 señales visuales V23 en el mapa (`9bd62ad8`, Opus → Codex), F6 vale de páginas limpias con red 1/10 + caché Zstd de 64 MiB en SQLite (`4ba5a4d4`, Muse 1.0 → Opus), F7 trueque físico `alimento↔madera/piedra/útil` conservativo (`2924300f`, Gemini 4 → Opus) y F8 telemetría ampliada en `resumen-mundo-maduro.mts` (`aecd21c6`, Grok 4.6 → Opus), más ajuste de integración `away < 2` (`e19bfbed`).
- **Panel corto canónico (`4 semillas × 3 réplicas × 30 d` sobre `e19bfbed` en Fedora):** **`12/12` `cumple` (`aprobado: true`, `codigoSalida: 0`)** — `0` extinciones (`M1`), `223–496` mortales al día 30 con `0` fundadores vivos (`M2`, `M3` C2/C6 exacto), `12/12` `log2(D30/D15)` en rango (`M4`), **`0` violaciones duras y `0` blandas en `777.331` comprobaciones de regiones** (`M5`), `0` pasos > 30 s (`M6`). Fenómenos estables en las `12/12` réplicas: `7–19` comunidades, **`112–513` cazas humanas (`99–304 kg`)**, **`20–290` trueques físicos**, `7–59` ayudas en obra, `133–336` empedrados y `2.502–12.382` reparaciones.
- **Puerta V30(a) ABBA en `kratos` (respaldo maduro día `65,5` `world-20261214-1500.sqlite.gz`, 8 dueños CCD 0, GPU 0, cinta ON, visor WS, turbo ON):** ritmo sostenido **`3,143 → 3,902 Hz` (`+24,2 %`)**, guardado `2.632 → 2.498 ms`, RSS pico **`5.118 → 4.983 MiB` (`−135 MiB`)**, visor HTTP `p95` `6,85 → 3,00 ms`, `0` duras, `0` recargas y GPU 0 `ok`.
- **Puerta V30(b) visual, Verdad UI V34 y V30(c) madura:** V30(b) Chromium `79,15 %` móvil libre, `0` solapes/recortes/errores; V34 en `kratos` GPU 0 `60/60` vistas, `0` hallazgos; V30(c) tras recarga limpia en día `26` (`T62.405`, época `1`, `0` recargas, `0` duras): `360` mortales G1–G5 (`89,4 %` senescencia, `0` hambre/sed), `2.345` animales de **6 especies incluidos `14` peces**, `198` cazas, `161` obras con cobijo (`0` vacías, área máx plano `2`, `2.966` reparaciones, `2.036 kg` en despensas), `13` comunidades (`39,7 %` afiliados, `2` acuerdos), `569` trueques, `277` empedrados, `80,5 %` del núcleo con alimento (`comidaMedia 0,293`) y `formaCruz: false` (`compacidad 39,71 %`).
- **Despliegue limpio, retención y notas para V37:** V35 cerrado limpiamente en `T278.383` (día `115,99`, `3.110` habitantes) con respaldo y vuelta atrás conservados; V36 verificado en `5/5` accesos HTTPS (`200`), `401/403`, primer respaldo de mundo y cinta íntegros, y `/datos` al `56 %` (`521 GB` libres, 2 mundos completos). Queda anotado para V37 que `reunir.ts` (`UNIDAS`) no suma deltas de `blueprints[*].uses` ya presentes en cabecera al guardar/reiniciar en `h > 1` (sin pérdida de conservación ni errores de validación).

## 14 de diciembre de 2026 — Relevo sin reinicio a `5ab9819b` (Perf A + Perf B + Sonido ambiental audible + limpieza integral)

Tras diagnosticar la caída de ritmo en el mundo maduro de V35 (crecimiento poblacional rápido de `294` habitantes al día `50` → `456` al día `59` → `1.102` al día `76`, desequilibrio de páginas entre los `16` dueños, coste de proyección/serialización de páginas enteras en la cinta binaria DVR y rutas calientes V8 en `arena`/`libro`/`cuerpo`/`ley-fauna`), además de corregir el paisaje sonoro que permanecía inaudible y sin autoarranque, se integraron tres ramas revisadas de forma cruzada (`Claude Opus 5.5` ↔ `Codex GPT-6.2-Sol`) y se realizó la limpieza total del repositorio y del disco `/datos`, relevando producción a **`5ab9819b`** sin reiniciar el mundo vivo `v35-20261214-1026`. [Contrato de relevo](evidencia-2026-12-14/publication-v35-perf-sonido.json) · [Estado publicado](ESTADO.md).

- **Perf A · Rebalanceo de dueños y parches de cinta DVR (`ee54598e`, `APROBADO` por Opus 5.5):** pondera el reparto inicial con coste fijo por página, corrige pesos con los tiempos reales de ventana incluyendo `eco`, acota cesiones favoreciendo vecinos y transmite parches incrementales de celdas cambiadas en `fotograma-dueno.ts`/`proyeccion.ts` (`68/68` + `32/32` pruebas). En banco controlado `h=4` con cinta binaria activa y `2.344` animales: **`+20,6 %` Hz (`1,26 → 1,52 Hz`)**, `F6 −30 %` (`166,5 → 116,0 ms`) y espera de barrera `−46 %` (`131,5 → 70,6 ms`).
- **Perf B · Rutas calientes CPU (`c01225c4`, `APROBADO CON OBSERVACIONES` por Codex Sol):** lectura única por lote en `cuerpo.ts`, caché paginada de dos niveles en `ley-fauna.ts` acotada por páginas consultadas, acumulador reentrante en `libro.ts`, tabla de 64 niveles en `shared/materia.ts` y accesos directos en `arena.ts` (`199/200` + `63/63` pruebas). En banco pareado `h=1` denso (`4200673908 --n 300`, `600+600` ticks): **`−14,02 %` CPU/paso (`163,30 → 140,41 ms`)** con **paridad `digestoCompleto` exacta bit a bit en `3/3` escenarios** (`51926×2400`, `4200673908×720`, `4200673908 --n 300 × 1200`; `0` violaciones duras).
- **Sonido ambiental audible y autoarranque (`00945644`, `APROBADO` por Codex Sol):** arranca al entrar o en el primer gesto real (persistiendo únicamente el silencio explícito en `carta.soundMuted`), calibra la mezcla en Chromium de `−42/−50 dBFS` a **`−20` a `−16 dBFS`** a volumen `0,5` con limitador de picos a `−6 dBFS`, camas orgánicas (viento con LFO y ráfagas, agua, grillos estéreo y aves diurnas) y reconciliación de `resume()` tardío (`127/127` pruebas focales + `2/2` HUD móvil).
- **Limpieza integral de repositorio y disco (`0aac75f9` → `6eb92d4c`):** retirados `179` archivos obsoletos (`~5 MiB`, incluidas `28` `REVISION-*.md` y `specs/001`–`002`, preservando `docs/POTENCIA-PARA-ISA.md` y los `45` contratos de publicación, `0` enlaces rotos), `CLAUDE.md` reducido a puntero breve, fijada política de retención de máximo `2` mundos completos en `AGENTS.md`, y liberado espacio en `/datos` (**`89 % → 54 %`**, `545 GiB` libres tras retirar mundos `v13`–`v32` y worktrees/temporales muertos).
- **Integración, relevo limpio y verificación en vivo al día `76,47`:** `deploy-check.sh 5ab9819b` verde, `258/258` pruebas combinadas (`v26` despertar `35,06 / 29,79 ms < 50 ms`), `25/25` E2E Node+Chromium, `atlas_gpu.node` autoprueba GPU 0 `65,92 µs` (`0` errores), ABBA día 59 frío `+5,15 %` (`3,85 → 4,05 Hz`, `3,5×–4,5×` más lotes GPU). Relevo limpio en `T182.901 → T182.902` (época `2`, `0` duras, `0` recargas, `5/5` HTTPS `200`, `401/403` OK, respaldos `160 MiB` pre y `161 MiB` pos verificados). Al asentarse el rebalanceo sobre un mundo vivo que cuadruplicó población respecto al día `50` (**`1.102` habitantes / `1.100` mortales en `7` generaciones `8–14`, `1.981` nacimientos, `0` deshidratación, `22` comunidades**), el ritmo real pasó de `2,533 Hz` a **`2,866 Hz` (`+13,16 %` en vivo**, ventana `/health` en `3,389 Hz`) con **`13` dueños activos en GPU 0 (`1.074.801` lotes aceptados, `0` rechazados)**.

## 14 de diciembre de 2026 — Relevo sin reinicio a `54266cb1` (Hz reales en `/health` y `motor.hz`)

Tras detectar en vivo que la antigua EMA sobre `1000 / dt` en `src/server/app.ts` sobrestimaba `ticksPorSegundo` en modo turbo (`17,43 Hz` reportados frente a `12,06 Hz` reales de reloj de pared, `+44,5 %` por desigualdad de Jensen), se implementó `MedidorRitmo` (`src/server/ritmo.ts`, ventana híbrida `≤240` pasos / `≤10 s` conservando `≥2` marcas, `proyectar()` sin mutación para la serie binaria) y se corrigió `motor.hz = 1000 / EMA(ms)` en `src/world/motor/coordinador.ts`, con `0` cambios de física. Revisión cruzada independiente `APROBADO CON OBSERVACIONES` (`Claude Opus 5.5` → `Codex GPT-6.2-Sol`, `128/129` focales con `0` fallos, `15/15` repeticiones deterministas de cinta binaria) y `deploy-check.sh 54266cb1` verde (`build=0`, `smoke=0`). [Contrato de relevo](evidencia-2026-12-14/publication-v35-hz-reales.json) · [Estado publicado](ESTADO.md).

- **Relevo limpio sin reinicio:** respaldos previos verificados (`world-20261214-1258.sqlite.gz`, `65 MiB`; cinta `805 MiB`, `quick_check=ok`, `0` FK); `atlas-publico.service` reanudó en época `1` desde `T119.975` sobre `v35-20261214-1026`, con los 5 accesos HTTPS en `200`, `401/403` verificados y primer respaldo posrelevo verificado (`world-20261214-1301.sqlite.gz`, `69 MiB`; cinta `1,4 GiB`, `quick_check=ok`).
- **Verificación en vivo de Hz reales (`30,3 s`, `T120.115 → T120.308`, día `50,13`):** reloj de pared **`6,371 Hz`** frente a **`6,454 Hz`** reportados en `/health` (**`+1,30 %`** frente al `+44,5 %` anterior; caída inmediata a `5,70 Hz` al registrar el guardado durable de `1.210,8 ms` en `T120.200`), `0` duras, `0` blandas, `0` recargas y `0` hijos Python.
- **Censo del mundo vivo al día `50,08` (`T120.200`):** `294` habitantes (`292` mortales + S e I intactos), **5 generaciones vivas (`5–9`)**, `481` nacimientos, `203` muertes (`167` senescencia, `36` exposición, `0` inanición, `0` deshidratación), `7` comunidades, `1.527` enseñanzas, `1.493` animales, `641` obras y `45.568` celdas.

## 14 de diciembre de 2026 — Validación completa y publicación de V35 (`341a8539`)

Tras tres días de validación en laboratorio y la resolución de todos los bloqueos de rendimiento, drenaje de diarios y pruebas en la rama `sprint/v35-arreglos` (`341a8539ac44ea9f80bac4bf594851ba9741b2a5`, integrada en `main` con revisión cruzada multi-modelo aprobada entre `Claude Opus 5.5` y `Codex GPT-6.2-Sol`), se publicó **V35** en un mundo nuevo limpio (`v35-20261214-1026`, semilla `3369708186`, instancia `9f2ccb6f-146d-4785-9b67-4d596f069d32`). [Contrato de publicación](evidencia-2026-12-14/publication-v35.json) · [Estado publicado](ESTADO.md).

- **Paridad física exacta (`7602109c` ↔ `341a8539`) y determinismo A9:** las optimizaciones de `arena.ts`, `mundo.ts`, `ley-mundo.ts`, `paso.ts`, `vistas.ts` y `ley-fauna.ts` conservan idéntico bit a bit `digestoCompleto` en `h=1` sobre las semillas `51926` (`2.400` ticks) y `4200673908` (`720` ticks). En la torre, A9 (`51926`, `2 × 7.200` ticks, `h=1`) cerró con código `0`, `0` violaciones y digesto idéntico `9c71c6d9bc436ab18b4563ae561051a97ce105ef03b044fe553c4bf7b1a68e66`.
- **Panel corto canónico (`4 × 3 × 30 d`):** aprobado `12/12` sobre la física idéntica `7602109c` (`veredicto: "cumple"`, `0` extinciones, `0` violaciones duras, `0` blandas en `841.291` comprobaciones de regiones; M1–M6 todas en `cumple`). Confirmación directa `12×30 d` sobre `341a8539` en curso en la torre (CCD 0, `SCHED_IDLE`).
- **Continuidad larga (laboratorio en Fedora):** cinco semillas de `7602109c` alcanzaron los días `56–76` sin colapsos ni violaciones duras (`1857068238` d76 `2.113` mortales; `4200673908` d68 `3.022`; `19103` d62 `1.566`; `19101` d56 `2.342`; `51926` d56 `4.586`). Tres semillas de `341a8539` con el nuevo drenaje en vivo de crónica (`sellarCronicaEnMemoria`) avanzan por días `44`, `40` y `10` con `0` violaciones duras y balances exactos.
- **Puerta V30(a) · Rendimiento con visor (ABBA GPU 0 RTX 5070 Ti + 16 dueños sobre respaldo sellado `T309600`):** `341a8539` superó a V34 (`83059a49`) en todas las métricas: `6,654` vs `6,512` pasos/s (`+2,18 %`), p95 de paso `206,94` vs `210,79 ms` (`−1,83 %`), p95 del visor `816,93` vs `994,68 ms` (`−17,87 %`), guardado durable `2.868,2` vs `3.016,4 ms` (`−4,91 %`), `0` recargas, `0` fallos WS y GPU 0 `ok` (`0` rechazos, `0` respaldos a CPU).
- **Puerta V30(b) visual y Verdad UI V34:** `puerta-visual-v30.mts` verde (`7/7` estados, `79,15 %` lienzo libre en móvil ≥ `75 %`, `0` solapes, `0` recortes, `0` errores); `puerta-verdad-ui-v34.mts` verde (`60/60` vistas, `0` hallazgos, `0` fallos, perfil v32 + GPU 0).
- **Puerta V30(c) · Auditoría de mundo maduro (`341a8539`, `T48564`, día `20,24`):** `199` habitantes (`197` mortales), `241` nacimientos, `58` muertes (`51` senescencia, `7` exposición, `0` inanición, `0` deshidratación), `1.982` animales (`b/d = 0,9926`), `577` obras (`0` vacías, `372` terminadas / `368` con cobijo, `2.795` reparaciones), `693` enseñanzas, `732` cooperaciones, `28` recetas redescubiertas y territorio compacto (`formaCruz: false`, sensibilidad `consistente`).
- **Suite completa y `deploy-check.sh`:** `deploy-check.sh 341a8539` verde (`build=0`, `smoke=0`); `3.775` pruebas CPU aprobadas en Fedora, `61/61` nativas GPU V32 verdes en RTX 5070 Ti y `66/67` CPU de reintento en torre (despertar de 30 d en `34,8 / 32,0 ms` `< 50 ms`). El único fallo restante (`v21-turbo-server` laguna de cinta a `>500 Hz`) se reprodujo idéntico en V34 publicada (`2/3` fallos en `publico-v34-83059a49`); `0` regresiones de V35.
- **Límites conocidos:** el panel largo pospublicación (`8 × 60 d`) y el cierre de las corridas de continuidad hasta 200 d quedan en seguimiento pospublicación junto a `scripts/ops/observar-publico.mts` sobre los respaldos sellados del mundo vivo.

## 11 de diciembre de 2026 — colapso demográfico de V33/V34 y recambio en V35

El mundo de semilla `4200673908` siguió de V33 a V34 con las mismas leyes.
Quedaban 199 mortales en el paso 298.000, 90 en el 337.600 y 26 en el
359.800. El respaldo de las 11:00 del 10 de diciembre, en el día 168,
ya tenía cero mortales. Entre los días 120 y 150 hubo 161 nacimientos y
356 muertes (288 por senescencia, 67 por exposición y una por sed). En
los últimos cinco días de esa ventana hubo un nacimiento y 33 muertes.
Dos lecturas en copias selladas (`world-20261210-1100.sqlite.gz` y
`world-20261210-2100.sqlite.gz`) confirmaron cero mortales y los mismos
acumulados de 1.565 nacimientos y 1.579 muertes en los pasos 403.200 y
1.496.200, separados por 455,42 días de simulación.

La autopsia de los respaldos 09:00, 10:00, 10:34 y 11:00 del mismo mundo
registró una caída del alimento medio de 0,0564 en el día 103,5 a 0,0042
en el 140,7. El pastoreo retiraba tanto hoja como tronco y el dosel a
cero se quedaba sin semilla local. En el corte con 26 mortales no había
gestaciones y 15 de las 19 crías tenían proteína y carecían de fósforo
orgánico para sintetizar tejido. V34 obtenía calorías de la carne,
cuyo fósforo mineral no podía incorporar al tejido humano. La autopsia
ampara ambos mecanismos. Las causas terminales de la crónica describen
las muertes y la serie de nacimientos muestra dónde se pierde el recambio.

`a62399e1` protege la hoja residual y el tronco, permite la dispersión
de semillas y el establecimiento del tronco y abre la síntesis humana
con fósforo mineral. Las pruebas del mecanismo están en la sección
siguiente. El panel largo mide el saldo de nacimientos y muertes, el
recambio, la cobertura y los nutrientes de las crías hasta el día 200.

Para comparar la respuesta de cuerpos ya afectados, se reanudaron copias
del respaldo de las 09:00 en `00d5d9ba` y `a62399e1`, con un dueño en CPU,
sin gestos y con la misma lectura de chunks archivados. Ambos partieron del
paso 309.600, con 151 mortales en 250 regiones. En 600 pasos, los 106
supervivientes de la cohorte inicial de 107 cuerpos por debajo de 60 kg
ganaron 154,17 kg de tejido en V34 y 264,65 kg en V35. Seis cruzaron los
60 kg en V35 y uno en V34. Hubo seis muertes y un nacimiento en cada
brazo. Cerraron las nueve posiciones del balance con diferencia exacta
cero. Esta ventana mide crecimiento. El recambio se evalúa en ventanas
de días.

El ajuste posterior de alimentación conserva el combustible accesible entre
las opciones cuando falta el nutriente limitante. La decisión y el bocado
usan el mismo criterio de reserva para priorizar el crecimiento. El bocado
consume del lote pertinente dentro de un presupuesto compartido entre la
celda, el depósito y la carga. El apetito de tejido deja de aumentar la
prioridad de caza si ya se percibe una fuente pagable del nutriente, o si la
reserva es insuficiente y hay combustible accesible. El hambre conserva su
motivación de caza. Los depósitos se puntúan desde la región donde se pueden
usar.

Ocho pruebas focales reprodujeron los fallos en `a62399e1` y pasaron con
el ajuste. Cubren fósforo y proteína, ingesta de combustible en urgencia,
la prioridad entre lotes y la contabilidad de depósito y carga. La sonda
de frontera pasó a ubicar el destino en la región del depósito y retiró
0,010001251 kg al llegar. En la prueba del primer medio día, `e4464d90`
incrementó el tiempo de caza y redujo la ganancia de tejido en dos de tres
semillas. Al dar prioridad a la fuente accesible del limitante, todas las
réplicas mantuvieron balance exacto y pasaron de 2,9996 kg a 4,5331 (51926),
4,2478 (1857068238) y 4,2347 kg (4200673908). En `a62399e1` medían 3,8984,
4,2809 y 4,1270 kg. En `e4464d90` medían 3,2246, 3,4780 y 4,1341 kg.
La sonda de decisión conservó la caza cuando retiró la fuente del nutriente
y ante hambre crítica sin otro alimento. El recambio a largo plazo sigue
en el panel de días.

La prueba de la guarda que protege al último animal de una celda ahora
retira los lotes de Vida a un depósito inaccesible conservando el balance.
Poner `food = 0` solo ocultaba el alimento de la vista escalar. La prueba
mantiene sus aserciones y pasa con ambas versiones del ajuste y con
`a62399e1`.

En el mismo respaldo del día 129, el brazo `fcdd263c` ganó 272,71 kg de
tejido en los 106 supervivientes de la cohorte a los 600 pasos. `00d5d9ba`
ganó 154,17 kg, `a62399e1` 264,65 kg y `e4464d90` 215,15 kg. Los cuatro
brazos cerraron con 146 mortales, un nacimiento, seis muertes y balance
material exacto. El corte permite comparar el crecimiento con escasez de
alimento. La continuidad generacional se mide en la corrida larga.

### Apetito de fauna ante una fracción de tejido pendiente

La prueba de percepción de pareja, con dos liebres fértiles a distancia
Manhattan 12, pasó en V34 y falló en `7142557a`. Las liebres tenían reservas
para criar y les faltaban 0,327 g de tejido, equivalentes a 0,223 unidades.
Redondear la demanda a una unidad completa daba apetitos de proteína de
0,60 y 0,90. Ambas pastaban con hambre vital cero. Con pasto ordinario
completaron el tejido en 22 y 25 pasos adicionales, con balance exacto.

El requisito de proteína sigue contando la unidad que puede sintetizarse.
La intensidad del apetito de fauna se pondera por la fracción que falta
cuando es menor que una unidad. Así una cría que puede formar una unidad
completa conserva la intensidad anterior. El fósforo y el crecimiento del
cuerpo humano conservan el redondeo hacia arriba.

El comparador Manhattan original recuperó el cortejo con el ajuste. Ambas
liebres completaron el tejido con pasto en 21 y 23 pasos adicionales, con
saldo exacto. La matriz CPU pasó 83 pruebas, incluidas las de la última
unidad de fósforo en humanos. El cambio pasó `typecheck` y revisión
independiente. El panel de recambio de esta revisión sigue pendiente.

## V35 · T02 — física ecológica y estequiometría

Cierre de la revisión cruzada sobre `eb056f11`. Las cajas y corridas materiales
comprobadas cerraron con diferencia exacta cero en las nueve posiciones del libro.

- **P1.** LAI residual 0,3 sobre LAI 4. Son 300 de 4.000 unidades de hoja. El parámetro
  `recursos.indiceFoliarResidual` permite barrer 0,15, 0,3 y 0,6. El bocado medio usa
  `boca × densidad / (densidad + 0,02)`, con densidad en kg accesibles por 100 m².
  Con semilla 71002 y 24 ticks, el jabalí tomó 71 hojas y 488 frutos, el ciervo 63 y 453,
  y la liebre 6 y 53. Los tres movieron cero troncos y quedaron 300 hojas al agotar el forraje.
  Las columnas de pasto coinciden exactamente con la masa de Vida al materializar,
  tras el paso ecológico y después de pastar.
- **P2.** La cobertura es el promedio de unidades foliares por tesela dividido por
  la escala de vegetación. La dispersión usa `0,01 × [(1 − 60/256) × propia +
  (60/256) × media cardinal viva]`. Si no hay vecinas vivas, usa solo la cobertura
  propia. Con semilla 71 y tres ventanas de 960 ticks en laboratorio, la página pelada
  formó una hoja en ambos órdenes de paso. El motor con dos dueños recuperó seis
  teselas en cada una de tres réplicas de 60 ticks en la frontera `(2,0) → (1,0)`.
  Con la vecina dormida, el laboratorio y el motor registraron cero rebrote.
  El lote vaciado también quedó con vegetación y comida cero en doce pasos empezando de día.
- **P3.** Con 480 hojas (12 % del dosel), sin refugio y con cultivo 0, el bosque
  establece tronco mediante `CO₂ + H₂O → madera + O₂`, a 280 J solares por unidad.
  Con semilla 71 y 240 ticks, produjo 1.869 unidades de tronco y la caja asentó
  33.676.090 J solares. Pradera, desierto, refugio, cultivo y bosque por debajo
  del umbral quedaron en cero.
- **P4.** La ruta mineral forma una unidad de tejido con `40 H₂O + 12 CH₂ + 7
  proteína + CaHPO₄ + 2 CO₂`. Fija 343 J y devuelve CaCO₃ al tubo y O₂ a la reserva.
  La quema aporta CO₂ al mismo presupuesto de síntesis. Con cero CO₂ inicial,
  se formaron dos unidades orgánicas y dos minerales. La quema liberó 1.548 J
  y 686 J quedaron fijados. Sin oxidante la síntesis mineral del embrión dio cero.
  Una ración adulta de 0,1 kg con semilla 1 pasó de 1.506.923 a 1.982.988 J
  ingeridos. El CaHPO₄ ingerido pasó de 176 a 0 cuantos. La previsión pasó de
  1.506.847,8648283363 a 1.982.864,7054726142 J y coincide con la del lote sin mineral.
  Con aire a 298 K, 21 % de O₂ y solo carne sin orgP como alimento y fuente
  de agua, las cinco crías llegaron a madurez 1 y 60,000266736 kg con saldo
  exacto. Las semillas 1, 2, 3, 4 y 51926 tardaron 9.502, 9.480, 9.493, 9.518
  y 9.483 ticks, respectivamente. La semilla 51926 usó un lote de carne diez
  veces mayor y formó un embrión de 3,0007830720000004 kg en 1.193 ticks. El O₂
  atmosférico pasó de 537.600.000 a 537.432.909 cuantos con saldo exacto.
- **P5.** Con semilla 51926, la cría eligió el nutriente limitante con hambre
  0,20 y las calorías con hambre 0,85, 0,95 y 1. La regresión V30.1 registró
  1.029 de 1.200 ticks de alimentación (85,75 %) y cero de oficio. El tejido
  pasó de 2,999598864 a 4,010912496 kg.
- **P6.** El censo con semilla 42 pasó de 32 activos y 2 archivados a 34 activos
  y 0 archivados al despertar la página. Tras rearchivarla con un animal se
  observaron 32 activos, 1 archivado y 33 en total. El corte original mantuvo
  2 archivados. El banco en disco usó dos conexiones y la mediana de cinco
  commits WAL tras calentar el censo. Con 1.000 chunks pasó de 176,098672 a
  0,326004 ms y con 3.000 de 500,605735 a 0,439615 ms. Cada refresco decodificó
  dos filas, la del tick de frontera y la nueva. Cinco alternancias con el
  corte cero dejaron intacta la caché del presente en la prueba con 420
  chunks. El oráculo V34 contrastó los tres recuentos en escritorio y móvil.

En el banco del motor `h=1` (semilla 42, tres réplicas de 960 ticks), la
mediana de F2 pasó de 0,052057483 a 0,039642885 ms por animal y tick
(−23,85 %). El gancho material de F6 pasó de 4,740993998 a 0,890915880 µs por
página y tick (−81,21 %). La fase F6 completa pasó de 28,883309024 a
26,491732431 µs por página y tick (−8,28 %). Cada réplica de la referencia
acumuló 9.996 páginas·tick y 39.486 animales·tick. Cada réplica candidata
acumuló 9.534 y 46.785, respectivamente. Las tres réplicas candidatas
produjeron el digesto
`7ff66b606d73366a00c4e29f11b61a9aef3341ad90faf1c6eab18af3462ce250`
y saldo exacto. El control de dos corridas de 120 ticks con semilla 51926
produjo `63286b322ba86fd4ec257f870cab146f854bddce03ffbf4259b1ec5ad2190ac8`,
sin divergencias ni carga de CUDA.

Pasaron `typecheck`, `build` y 609 casos de CPU, incluido el microbenchmark
de química densa en su repetición aislada. Tres casos optativos conservaron
su condición de omisión. La pasada breve de GPU 0 completó 12 casos, con
igualdad exacta en 990 decisiones de fauna, 192 filas humanas y 24.576
lecturas de pasto para percepción. El contraste del censo en Chromium usó
un servidor local con CPU. Las dos pruebas adicionales de cinta turbo y
espejo de crónica reprodujeron sus fallos en `eb056f11`.

### Re-verificación de V35

- **Cinta V33.** El cambio de trayectoria separó el retiro que registra la
  cinta del guardado que archiva el chunk en `world.sqlite`. La prueba de dos
  dueños espera ambos hitos hasta 2.400 ticks y falla con un diagnóstico si
  falta el archivo. En tres corridas CPU alcanzó 2 páginas dormidas y 1 chunk
  archivado al tick 420.
- **Omnívoros y P1.** Cuando pastan, los animales con `carnivoría < 1`,
  incluido el jabalí, tragan la hoja entera con su fracción leñosa dentro
  del presupuesto de masa de la boca. Esa fracción aporta masa con menos
  energía aprovechable y el residuo foliar reduce el forraje accesible.
  En T03 queda medir masa y energía ingeridas por fuente, proporción de
  carne y trayectoria del censo omnívoro frente al control.
- **Censo P6.** Los guardados agregan versiones en ticks no decrecientes y
  pueden insertar o reemplazar filas en el mismo tick. La nueva fila recibe
  un `rowid` mayor y la poda solo elimina versiones anteriores de su clave.
  Con dos conexiones y 428 filas en el tick frontera, un commit en `events`
  decodificó 0 chunks. Una inserción y un reemplazo en ese mismo tick
  decodificaron 2 filas. Al avanzar el tick se decodificaron solo las 2
  versiones nuevas vigentes de las claves modificadas.

## 10 de diciembre de 2026 — publicación V34 (`83059a49`, Modo Consola entre barras, 100 % verdad de datos UI y puerta automatizada V34 continuando mundo V33)

La revisión V34 ([evidencia](evidencia-2026-12-10/)) documenta la entrega integrada `8e6fd657` (fusionada a `main` en `83059a49`, **0 cambios de física ni de formato de mundo**) en cuatro frentes aprobados en revisión cruzada multi-modelo: (A) telemetría veraz en servidor, motor y cinta (`fbd46b38`, Codex Sol → Opus 5.5: `resumenVivo` vivo bajo motor, publicación atómica sin `simulationMs=0`, `projectionMs` vivo en pasarela, `ultimoGuardadoMs` atómico en `/health`, `gpuPercepcion` CUDA V32 y `paginasDormidas`/`formatoColumnar`/`bloqueL0`/`cuantizada` en `/api/cinta/meta`), (C) Modo Consola a ventana completa entre barras (`f5fef81f`, Sonnet 5.5 → Muse Wonder: `98,06 %` de ancho entre barra superior y cinta DVR, tecla `F`, pila `Esc` por capas con `Notebook.closeTop`, KPI Motor restaurado, chips de ancla ≤2 clics, ayuda `?`, banda `Historia / Presente`, salto con contracción y limpieza CSS), (B) purga completa de 13 bloques rotos/`0 ms` y 8 obsoletos/duplicados + cableado total de datos reales con atributos `data-fuente`/`data-vivo`/`data-metrica` (`a0d4e801`, Sonnet 5.5 → Codex Sol), y (D) puerta automatizada `puerta-verdad-ui-v34.mts` pasando de `32/33` hallazgos en V33 a **`0` hallazgos en `60/60` vistas**, `puerta-visual-v30` ampliada (`79,15 %` móvil libre, `98,06 %` consola, `0` solapes), GPU 0 verificada en reposo (`loteMinimo=256`) y activa (`loteMinimo=1`), paridad `h=1` `7/7` (`0` CUDA) y `deploy-check.sh 83059a49` verde (`8e6fd657`, Codex Sol → Opus 5.5). Publicada continuando el mundo vivo `v33-20261209-2302` tras respaldos verificados (`158 MiB` mundo + `6,3 GiB` cinta), confirmando en vivo a día `124,21` (`T298093`, `11,68 Hz`) la **RTX 5070 Ti GPU 0 activa** (`4` dueños, `117.103` lotes aceptados, `139,1 MiB` VRAM, `ultimoGuardadoMs = 3.175 ms`, `0` duras, `5/5` entradas `200`). Contrato en [publication-v34.json](evidencia-2026-12-10/publication-v34.json).

## 10 de diciembre de 2026 — publicación V33 (`69f9faaf`, cinta autosuficiente `paginas_dormidas`, coherencia temporal 320×240 y arranque web rápido + acceso localhost)

La revisión V33 ([evidencia](evidencia-2026-12-10/)) documenta la entrega integrada `d2008e9e` (fusionada a `main` en `69f9faaf`, **0 cambios en `src/world/`**) que elimina de raíz los cuadrados verdes `16×16` del terreno (reproducidos en `7/7` islas del día 47 por incompatibilidad entre el archivo 1-versión de `world.sqlite` y la lectura histórica de `lector-worker.ts`) y la lentitud de carga en `atlas.humanizar.tech`: (1) tabla `paginas_dormidas` en `cinta.idx.sqlite`, eliminación de `Store` en `lector-worker.ts`, cuantización visual, `bloqueL0=16`, formato columnar `fmt=col` (`256×160 n=30` en `671 KB` gzip vs `1` fotograma en JSON) y cancelación cooperativa por `SharedArrayBuffer` (`07627741`, Opus 5.5 → Muse Wonder), (2) sello `(epoca, tick)` por tesela en `ClientTileCache` y ventana real hasta `320×240` con poda DVR O(1) (`fe66e385`, Muse Wonder → Sonnet 5.5), y (3) bootstrap JSON seguro en HTML con CSP intacta, `/assets/*` `immutable` (`0 KB` en recargas), cero peticiones sin cámara y `cintaCabeza` por WS (`cd5f6056` + `d2008e9e`, Sonnet 5.5 + Opus 5.5 → Codex Sol). Medido a `440 ms` RTT / `450 KB/s`: mapa visible `2,68 s` frío / `1,74 s` repetido, `puerta-visual-v30` `79,15 %` móvil libre, `3.831` pruebas con `0` regresiones V33, `deploy-check.sh 69f9faaf` verde y 5 entradas en vivo (`https://localhost:3443` `3,4 ms`, `127.0.0.1:3443`, VPN, LAN y dominio). Contrato en [publication-v33.json](evidencia-2026-12-10/publication-v33.json).

## 9 de diciembre de 2026 — publicación V32 (`4abc7962`, arquitectura CPU + GPU residente en VRAM y calibración Variante D)

La revisión V32 ([evidencia](evidencia-2026-12-09/)) y el [diseño VRAM](DISENO-V32-GPU-VRAM-2026-12-08.md) documentan la entrega integrada `86e118c9` (fusionada a `main` en `4abc7962`) con cinco frentes aprobados en revisión cruzada multi-modelo y la enmienda constitucional `v2.1.0`: (1) addon nativo C++17/CUDA N-API cero-copia (`native/atlas-gpu/`, 0 Python, `RTLD_NODELETE`, `v8::BackingStore`, `cuFuncGetParamInfo`, `static_assert` ABI V8, aprobado por Codex Sol), (2) percepción y elección residente en VRAM sobre RTX 5070 Ti (`CU_EVENT_BLOCKING_SYNC`, caché `R_DER` ligada a VRAM, `loteMinimo=256`, **`2,95×`** a escala 5× real con 729 chunks, 6.000 fauna distinta y 1.500 personas, paridad `deepEqual` 100 %, aprobado por Opus 5.5 y Sonnet 5.5), (3) alisado LPT de fases `eco` (−90 % colisiones), `vistaDensa()` fija sin deopt GSAB y ruta directa `moverDirecto` con desborde en `ArenaLotes` (`+11 %` Hz en `T140400` CPU `13,52→15,18 Hz`, `f:F4 −52 %`, `b:F4 −57 %`, aprobado por Muse Wonder 1.0) y (4) calibración ecológica Variante D (`0b91cea0`, saciedad carnívora por distensión gástrica, Holling II `DENSIDAD_MEDIA_PASTO=0,02` y gestación `0,42`, llevando `1857068238` a `560` humanos y `31,6 %` vegetación en d52 y `402–785` humanos en las 5 semillas d38–52 con `0` duras, aprobado por Muse Wonder 1.0). Puertas finales (`puerta-visual-v30` `79,15 %` libre, paridad `h=1` reproducible `56575ee9…` con `0` CUDA, `deploy-check.sh 4abc7962` verde, `3.799` pruebas con `0` fallos atribuibles a V32) y contrato en `docs/evidencia-2026-12-09/publication-v32.json`.

## 8 de diciembre de 2026 — candidato V31 integrado (`sprint/v31`)

La revisión V31 ([evidencia](evidencia-2026-12-08/)) documenta el candidato integrado `a591940a` sobre `9a795e79` con tres frentes aprobados en revisión cruzada multi-modelo: (1) visualización invariante al zoom con mipmaps reales WebGL2/2D (`0,88 RGB` en `far→map`, `0 %` repintado en gesto, `0 %` histéresis de niebla y puerta visual V30 `79,15 %` móvil libre, aprobado por Codex Sol), (2) ecología y fauna autosostenible con leyes locales conservativas (abiertos 30 d `N/M = 3,68 / 1,19 / 1,02`, sed `−89 %` en `19101` d15, `0` extinciones, `0` duras, regresión `v26:201` cerrada, aprobado por Claude Opus 5.5) y (3) autopsia `T140599` + observabilidad/recuperación (`guardado-fallido.log` y `CARTA_PAUSA_MAX_S`), rendimiento en `T140400` (`aplicar −36 %`, RSS pico `−0,71` a `−0,82 GiB`) y obras sin piezas vacías (`0` vacías, cobijo `+75 % / +114 %`, aprobado por Muse Wonder 1.0). Paridad exacta `h=1` (`ca3619ea…`), `typecheck`, `build` y suite de `3.687` pruebas verificados. Evidencia JSON en `docs/evidencia-2026-12-08/`.

## 7 de diciembre de 2026 — candidato V30 integrado (`sprint/v30`)

La revisión V30 ([evidencia](evidencia-2026-12-07/)) documenta el candidato integrado `f88d2463` (rendimiento radical CPU puro **3,56 Hz** con visor WS y `/api/cinta/chunk` p95 **120,2 ms**, rediseño visual HUD Grid **0 solapes** y **79,15 %** móvil libre, biología S1/S2/S4 y optimización `growPolyomino` 12,5×, mundo maduro V30 real a día 20 con `formaCruz: false` y compacidad 52,08 %, panel 4 semillas oficiales × 30 d `v23.*=true` en `fedora` con 4/4 vivas, 0 duras, 0 pasos > 30 s, 29 redescubrimientos S2 y salvedad M2/M4 en la ola senescente fundadora, paridad `h=1`, suite completa 3.528/3.632 sin fallos reales, salvedades explícitas de auditoría Claude Opus 5.5 y el contrato de vuelta atrás `VMPT v2`). Evidencia JSON en `docs/evidencia-2026-12-07/`.

## 5 de diciembre de 2026 — candidato V28, coherencia y recuperación

La revisión V28 ([evidencia de V28 y V29](evidencia-2026-12-05/)) registra el contraste del fotograma de V27, las pruebas de cámara y cinta bajo latencia y la reproducción del fallo de coordinación del motor.

## 4 de diciembre de 2026 — candidato V27, continuidad visual

La revisión V27 ([evidencia](evidencia-2026-12-04/)) registra el contraste de cámara sobre el respaldo del día 127 de V26, el diagnóstico de recuperación y el perfil CPU/GPU sobre la misma copia.

## 3 de diciembre de 2026 — V26 T06, exposición local y mantenimiento

El cambio parte de `79f2071` y usa la Ronda 1 como control histórico. En
25103 hubo 44 muertes por exposición y quedaban 3 vecinos al día 15. La
extinción ocurrió al día 22. En 19105 quedaban 19 vecinos al día 9 tras 33
muertes por exposición.

Con materia activa, la lesión, el pronóstico de daño y la recuperación al
aire libre dependen de la lluvia en la posición que evalúan. El parte de
`(16, 16)` sigue siendo la referencia global para la crónica y el modo
escalar mantiene su regla binaria. El frente recorre media escala climática
en 15 horas, condensa por encima de 0,18 y la estación modula el caudal
resultante. El balance cuenta los mismos ocho elementos y la energía.

Muestreo de `climaMaterial` cada tick durante 60 días en `(16, 16)`, con
la estación desactivada. Las ocho semillas del panel tuvieron un 38,34 %
de lluvia en promedio. La duración P10, P50 y P90 fue 8,23, 16,14 y 38,81
horas. El 89,8 % de las rachas duró entre 6 y 48 horas y la más larga duró
92,49 horas. Se comprobó el umbral de cinco días en otros dos puntos y con
25105 como control adicional.

La pieza se desgasta según la humedad y la intensidad de su celda. La
abrasión ambiental de referencia es de 1.150 J/m² por tick y la de uso es
de 900 J por descanso con beneficio observado. En la prueba aislada, una
cubierta intacta de 8 kg se arruinó tras 22,62 días a la intemperie. La
reparación puede labrar carga portante, incluida madera ya recogida, o
extraer roca de la celda y sus bordes inmediatos. Los trabajos de labrado
y colocación se cobran al cuerpo. La prueba sin roca bajo la obra
comprobó el débito de masa y julios y el saldo exacto.

Con `scripts/lab/encender.mts --hasta intentos --hilos 4 --cada 2400`,
en régimen abierto y con cuatro dueños CPU, se ejecutó una réplica por
semilla. La amplitud estacional fue 0,25. Los 25 cortes diarios y ambos
cierres dieron cero violaciones. Cada corte diario cerró exactamente los
nueve saldos de materia y energía.

- **25103, 15 días.** De 14 a 84 vecinos, con salud media final de 0,777.
  Hubo 102 nacimientos, 4 muertes por exposición y 28 por senescencia.
  La fauna terminó en 320 (rango diario de 320 a 503). La humedad terrestre
  diaria estuvo entre 0,433 y 0,608 y terminó en 0,433. Los percentiles
  interiores finales fueron 0,113, 0,359 y 0,872. El P90 diario llegó a
  0,970, por debajo de la capacidad de campo de 1. Hubo 76 reparaciones
  y 22 ruinas.
- **19105, 10 días.** De 14 a 98 vecinos, con salud media final de 0,788.
  Hubo 86 nacimientos, cero muertes por exposición y dos por senescencia.
  La fauna terminó en 1.023 (rango diario de 456 a 1.134). La humedad
  terrestre diaria estuvo entre 0,398 y 0,451 y terminó en 0,398. Los
  percentiles interiores finales fueron 0,178, 0,371 y 0,653. Hubo 93
  reparaciones y 93 ruinas.

Estas ventanas miden el tramo donde la Ronda 1 ya había sufrido la mayor
parte de su mortalidad por exposición. La observación demográfica del
candidato cubre 15 y 10 días. El muestreo de 60 días corresponde al campo
climático.

`typecheck` y `build` aprobados. Las pruebas focales dieron 200 aprobadas y
cuatro casos de CUDA física omitidos. La suite completa dio 3.482 aprobadas,
84 omitidas y cero fallos en el segundo intento, con dos procesos de prueba
concurrentes. En el primero apareció un hueco de cinta de la prueba del
servidor turbo. La prueba pasó también en ejecución aislada.

## 2 de diciembre de 2026 — V26 T04A, sociedad y técnica físicas

La rama `sprint/v26-t04a` parte de `327443d` (T03 y T05). El control y el candidato
avanzaron 600 pasos por semilla (7 y 42), con un dueño, sin GPU, con verificación y
en memoria. Los cuatro cortes cerraron el balance exacto de materia y energía con
16 personas vivas cada uno. Este barrido corto permite comprobar integridad. La
frecuencia de ruinas, redescubrimientos y trueques espontáneos queda por medir.

Los casos dirigidos cubren intemperie, uso y reparación. En las semillas 7, 41 y
51926 se desprendieron 7, 6 y 6 cuantos de sílice en seco, 10, 10 y 10 con lluvia,
y 29, 29 y 28 en seco con ocho usos. El suelo recibió exactamente los cuantos y
el calor desprendidos. Otras escenas comprueban el derrame al cruzar el umbral de
ruina, el débito de la reparación, la pérdida y recuperación de un ID canónico
tras recargar, y la entrega, devolución y depósito por muerte de una garantía de
trueque entre dos dueños. [Pruebas dirigidas](../tests/v26-social-tecnico-fisico.test.ts)

El perfil de Oficios usa la distribución de acciones útiles practicadas. Excluye el
mantenimiento directo del cuerpo (comer, beber y descansar), que dominaba el reparto
inicial. La concentración y las cuotas se recalculan al cambiar la práctica. El
agregado da el mismo peso a cada persona con actividad registrada.

Verificación local: 149 pruebas focales y de regresión aprobadas, `typecheck` y
`build` aprobados, y cero diagnósticos en `src/` con `--noUnusedLocals`.

## 27 de noviembre de 2026 — Guardado y recuperación de un mundo de laboratorio con 512.000 vecinos sembrados

En `de86ec9`, dos dueños CPU guardaron un corte en T6 con **511.921 vecinos, 511.923 personas y 40.195 animales**. El proceso lector verificó la copia del SQLite sellado de **1.800.577.024 bytes** por SHA-256 y cotejó UID, orden y filas, 108.527.676 pesos de políticas F64, agenda y 423.463.539 bytes de VMAT. Reabrió el corte y avanzó a T7 con los dos dueños activos y saldo material exacto.

El guardado duró 18 min 33 s y la fase de lectura y avance, 6 min 19 s según el reloj del controlador. T3–T6 tardaron 34,18–43,21 s por paso y T7 tras la reapertura, 41,29 s. El cgroup completo alcanzó **31,59 GiB** de `memory.peak`, bajo un límite de 52 GiB y sin swap ni eventos OOM. [Recibo con huellas, tiempos y procedimiento](evidencia-2026-11-27/escala-512k.json).

La escena se generó en laboratorio con semilla y siembra 7, zona `0,0,1280,768`, y un artefacto de guardado separado. Este ciclo comprueba durabilidad al tamaño ensayado. El resultado no acredita crecimiento emergente, sostenimiento demográfico ni capacidad para un millón.

## 21 de noviembre de 2026 — Evolución abierta V15 (`RULES_VERSION = 12`) y sustrato multi-chip completo

### Resistencia 30 días, mundo vivo Dual-GPU `[0,1]`

Fuente: [`live-world-dual-gpu-30d-20261119.json`](evidencia-2026-11-19/live-world-dual-gpu-30d-20261119.json).

- 72 000 ticks, 588 hab. finales, 49 408 teselas, 10 desalojos T163.
- 3/3 recargas frías SQLite exactas; 30/30 días con paridad canónica exacta frente a CPU en serie (`kernel 0,099 ms`, `syncUploadedBytes: 0`).

### Determinismo multi-chip completo sobre V12

- `543/543` pruebas, `0` fallos: `375/375` CPU en Fedora y `168/168` CUDA `[0]`, `[1]`, `[0,1]` en la torre. Auditoría T171 y `halo-radios` en verde.

### Aceleración multi-chip real

- Política neuronal `12→8→12` residente en VRAM Dual-GPU `[0,1]` (pinned `/dev/shm`, `0` bytes de pesos/tick, `0` diffs `Object.is`): `P=4 000` en `0,67–0,81 ms` (`7,3×–9,0×`); `P=20 000` en `3,76–4,71 ms` (`13,3×`).
- Banco concurrente ecología + política Dual-GPU `[0,1]` ([`dual-gpu-mundo-vivo-20261121.json`](evidencia-2026-11-19/dual-gpu-mundo-vivo-20261121.json)): `4,19 M` celdas + `50 000` actores en `18,18 ms` mediana (`0` diffs en ambos).
- Subida incremental de páginas GPU al activar chunks (`puente.ts`): `4,1×` más rápido y `761×` menos bytes en `1 024` páginas (`26,64 → 6,47 ms`, `47,8 MiB → 62,8 KiB`).
- `fauna` `choose()` con 28 workers: `6,5×` de extremo a extremo, `6 650` decisiones exactas. `ResidentTileReader` SoA: `1,5×–1,9×`. `personas` `perceivedRoutes` 15×15 + `move()` con 28 workers: `5,1×–5,7×`, `864 000` celdas exactas.
- Optimización serie combinada (`0ef7dd4`, bit a bit exacta durante `45 600` ticks en `seed=2002`, día 19 a `398` hab. / `12 288` teselas / `2 386` animales, Dual-GPU `[0,1]`): `p50` `65,0 → 34,7 ms` (`1,87×`), `p95` `152,7 → 65,3 ms` (`2,34×`), `personas` `106,01 → 50,54 s/día` (`-52,3 %`, pico `1 165,5 → 97,9 ms`), `fauna` `57,71 → 28,97 s/día` (`-49,8 %`), `checkpoint` `7,84 → 4,25 s`, `demografia` `3,77 → 2,08 s`, `reproduccion` `1,80 → 0,53 s` y `Store.save` paginado en `40 192` teselas `99,9 → 52,3 ms` (`-47,6 %`, bytes y digests idénticos).

### Ablación biológica pura, sin gobernador

25 días × 8 semillas × 4 brazos = 32 réplicas; 8/8 supervivencia en los 4 brazos.

- `V12_NOGOV` superó la meseta de 665 hab.: `1 034` hab. y `36` comunidades en `seed=2002` (`2×` los `512` de V11); `683` hab. en `51926` (frente a `549`); `592` en `2004` (frente a `383`); deshidratación `5×` menor en `2005` (`22` frente a `108`).
- `NAT_ONLY` llegó a `1 134` hab. y `76` comunidades en `51926`.
- Campaña larga de 60 días (`gov=off`, 8 semillas × 2 brazos cerrados: [`campaign-v11-60d-nogov-20261121.json`](evidencia-2026-11-19/campaign-v11-60d-nogov-20261121.json) vs [`campaign-v12-60d-nogov-20261121.json`](evidencia-2026-11-19/campaign-v12-60d-nogov-20261121.json)): supervivencia idéntica **`5/8` vs `5/8`**, mediana pico población **`587 → 1 640`** (`2,79×`, máx `643 → 1 695` con `--pop-guard 1 500`), pico comunidades **`64 → 131`** (`2,05×`), diversidad de política `pDiv` **`0 → 0,7813`** y diversidad conductual `bDiv` **`0,3228 → 0,4035` (`+25,0 %`)**; V12 salvó `2003` (60 días / 18 gen. donde V11 se extinguió el día 42) y tuvo colapso ecológico genuino en `2005` (pico `559` hab. → día 54) sin rescate artificial.

## 19 de noviembre de 2026 — estabilización V14 (Fase A), evaluación preregistrada Fase B (8 semillas × 60 días), GPU 32 M celdas (T122) y escala de red 10k (T138)

Fuentes archivadas en [`docs/evidencia-2026-11-19/`](evidencia-2026-11-19/publication-v14.json):
- Contrato de publicación V14: [`publication-v14.json`](evidencia-2026-11-19/publication-v14.json)
- Panel preregistrado Fase B (8 semillas × 60 días, 16 réplicas): [`panel-fase-b-20261119.json`](evidencia-2026-11-19/panel-fase-b-20261119.json) y [`criterio-terminado-fase-b-20261119.json`](evidencia-2026-11-19/criterio-terminado-fase-b-20261119.json)
- Banco de red a 40 / 1 000 / 10 000 habitantes (`scripts/banco-red.mts`): [`banco-red-20261119.json`](evidencia-2026-11-19/banco-red-20261119.json)
- Soak sostenido Dual-GPU 300 ticks × 18,43 M / 32,00 M celdas con paridad `Object.is`: [`gpu-soak-32m-20261119.json`](evidencia-2026-11-19/gpu-soak-32m-20261119.json)
- Prueba de resistencia sostenida Dual-GPU 5 000 ticks × 28,00 M celdas (`1,82 billones` de actualizaciones): [`gpu-burn-28m-5000ticks-20261119.json`](evidencia-2026-11-19/gpu-burn-28m-5000ticks-20261119.json)
- Techo de VRAM en RTX 5070 Ti (`48 M` y `56 M` celdas, `728 M` valores/tick): [`gpu-ceiling-56m-20261119.json`](evidencia-2026-11-19/gpu-ceiling-56m-20261119.json)
- **VRAM particionada (sharded) Dual-GPU (`64 M` / `72 M` / `80 M` celdas = `1,04 mil millones` de valores/tick)**: [`gpu-sharded-1billion-20261119.json`](evidencia-2026-11-19/gpu-sharded-1billion-20261119.json) y paridad `Object.is` sobre `832 000 000` valores frente a 16 workers CPU: [`parity-64m-sharded-vs-cpu16-20261119.json`](evidencia-2026-11-19/parity-64m-sharded-vs-cpu16-20261119.json)
- Contratos de actualización de producción V14: [`publication-v14-r2.json`](evidencia-2026-11-19/publication-v14-r2.json) (`aebce69 → f550c04`) y [`publication-v14-r3.json`](evidencia-2026-11-19/publication-v14-r3.json) (`f550c04 → c1fe393`)
- Informe GPU residente T122/T125 (opción b, hasta 32 M celdas): [`T122-T125-report.md`](archivo/informes-002/T122-T125-report.md)
- Diagnóstico y plan de estabilidad: [`PLAN-ESTABILIDAD-2026-11-18.md`](PLAN-ESTABILIDAD-2026-11-18.md)

### 1. Estabilidad en producción (Fase A, mundo público V14)

- **V14** arrancó el 2026-11-19 00:42 -05 en la torre (`atlas-publico.service` → `https://atlas.humanizar.tech`) con Fase A (compactación incremental de `technology_stats`, índice `technology_definitions_order`, `Store.load()` sin `TEMP B-TREE` ni re-decodificaciones $O(N)$, poda escalada de ejecuciones, `auto_vacuum=INCREMENTAL`, y respaldo en caliente `.backup` con `MemoryHigh=3G` hacia `/mnt/Data2/respaldos-atlas-v14`).
- Tras 8+ horas continuas de operación en vivo: `/health` estable (`{"status":"ok"}`), 0 timeouts de respaldo y tamaño del respaldo comprimido **estabilizado en meseta** (`00:42` 52 KiB → `04:00` 159 MiB → `06:00` 222 MiB → `07:00` 241 MiB → `08:00` **240 MiB**).
- Adicionalmente, T133 (`chunks` en formato de tuplas v2) comprime el terreno dormido en SQLite en **−62,1 %** con lectura retrocompatible de v1 y paridad exacta de `loadChunk`.

### 2. Panel preregistrado Fase B (`tecnologia.*`, 8 semillas `9601..9608` × 60 días, 16 réplicas)

Preregistro: [`2026-11-18-estabilidad-tecnologia.md`](preregistros/2026-11-18-estabilidad-tecnologia.md). Comparación entre `control` (`HISTORICAL_PARAMS` + `social.radioConvivencia=12,social.disolucion=1,social.maxComunidades=64`, `RULES_VERSION=11`) y `tratamiento` (mismo base + leyes locales `tecnologia.dosisCuanto=0.05,tecnologia.mejoraLocal=1,tecnologia.enfriamiento=240,tecnologia.evitarNoOp=1`).

| Semilla | Pob 60 (ctrl / trt) | Recetas 60 (ctrl / trt) | Δ Recetas | Filas cat. (def+stats) | DB 60d (ctrl / trt) | Div. func. (ctrl / trt) | Gen. máx. (ctrl / trt) | C1–C7 (ctrl / trt) |
|---:|---:|---:|---:|---:|---:|---:|---:|---|
| 9601 | 660 / 651 | 81 327 / 6 161 | −92,4 % | −83,7 % | 1,27 / 1,56 GiB | 3 532 / 1 369 | 139 / 24 | ✓✓✓✓✓✓✓ / ✓✓✓✓✓✓✓ |
| 9602 | 533 / 555 | 43 305 / 8 527 | −80,3 % | −56,9 % | 0,80 / 1,77 GiB | 2 671 / 1 689 | 148 / 16 | ✓✓✓✓✓✓✓ / ✓✓✓✓✓✓✓ |
| 9603 | 2 (ext.) / 596 | 11 097 / 12 217 | +10,1 %* | +137,4 %* | 0,18 / 2,07 GiB | 1 110 / 2 139 | 203 / 19 | ✗✗✗✗✗✗✗ / ✓✓✓✓✓✓✓ |
| 9604 | 669 / 638 | 166 032 / 13 074 | −92,1 % | −85,6 % | 1,77 / 2,26 GiB | 4 199 / 2 008 | 166 / 21 | ✓✓✓✓✓✓✓ / ✓✓✓✓✓✓✓ |
| 9605 | 643 / 632 | 86 591 / 9 865 | −88,6 % | −76,2 % | 1,46 / 2,36 GiB | 3 622 / 1 626 | 124 / 20 | ✓✓✓✓✓✓✓ / ✓✓✓✓✓✓✓ |
| 9606 | 2 (ext.) / 490 | 6 069 / 9 257 | +52,5 %* | +190,2 %* | 0,18 / 1,76 GiB | 666 / 1 705 | 169 / 35 | ✗✗✗✗✗✗✗ / ✓✓✓✓✓✓✓ |
| 9607 | 2 (ext.) / 2 (ext.) | 3 541 / 358 | −89,9 % | −83,9 % | 0,14 / 0,12 GiB | 457 / 124 | 185 / 17 | ✗✗✗✗✗✗✗ / ✗✗✗✗✗✗✗ |
| 9608 | 646 / 604 | 116 185 / 7 394 | −93,6 % | −85,8 % | 1,48 / 2,26 GiB | 3 725 / 1 420 | 160 / 17 | ✓✓✓✓✓✓✓ / ✓✓✓✓✓✓✓ |
| **Mediana** | **643 / 632** (sup.) | **62 316 / 8 892** | **−85,7 %** (−89,2 % par.) | **−79,9 %** | **×1,57** | **ratio med. 0,46** | **163 / 19,5** | **5/8 → 7/8** |

*\*En 9603 y 9606 el brazo de control se extinguió antes del día 60 mientras tratamiento sobrevivió con 596 y 490 habitantes.*

Evaluación estricta de puertas preregistradas Q1–Q5:
- **Q4 (seguridad biológica)**: **CUMPLE** — `C1–C7` sube de **5/8** en control a **7/8** en tratamiento (0 extinciones extra; salvó `9603` y `9606` de la extinción), población mediana en semillas supervivientes `0,983×`, nacimientos `1,001×`. `C8` sigue `0/8` en ambos brazos (auditado como no alcanzable en mundos estacionarios en `REVISION-2026-09-24.md` (retirada; en Git)).
- **Q5 (paridad histórica)**: **CUMPLE** — con parámetros por defecto, digestos bit a bit idénticos a `main` en `tests/tecnologia-estabilidad.test.ts` (semillas 7, 42, 51926 × 1 200 pasos).
- **Q1 (freno al spam)**: **NO CUMPLE** en la regla literal — aunque la mediana global cae **−85,7 %** (`0,143 ≤ 0,15`) y el ratio pareado mediano es `0,108` (−89,2 %), solo `5/8` semillas individuales bajan `< 0,15` (el umbral era `≥ 7/8`) porque `9603` y `9606` se extinguieron pronto en control; además la tasa agregada `rate41_60 > rate1_20` crece con el tamaño de la población (de 16 a ~600 personas), aunque la tasa *per cápita* baja.
- **Q2 (bytes totales de `world.sqlite` a 60 días)**: **NO CUMPLE** — las filas append-only de `technology_definitions + technology_stats` caen **−79,9 %** de mediana (hasta −85,8 % en `9608`), pero el tamaño total de `world.sqlite` a 60 días es `1,57×` mayor en tratamiento porque >90 % del archivo a ese horizonte corresponde a la ventana acotada de 10 días de recibos de transporte de agua (`technology_executions`), que aumenta al sobrevivir más personas y usar más vasijas (624k–961k filas frente a 275k–477k en control). A escalas de miles de días (como V13) la ventaja de −80 % en definiciones sí dominaría, pero a 60 días Q2 no pasa.
- **Q3 (diversidad funcional)**: **NO CUMPLE** — `generacionMaxima ≥ 3` pasa `8/8` y `C7` sube de `5/8` a `7/8`, pero `diversidadFuncional ≥ 50 %` del control pasa en `3/8` (las microvariantes redundantes del control inflan el conteo bruto de firmas distintas).
- **Veredicto (Constitución, Principio II)**: **NO ADOPTADA en `DEFAULT_PARAMS`**. `RULES_VERSION` permanece en **11** y los valores por defecto históricos no cambian. Las claves `tecnologia.*` permanecen disponibles como leyes locales opcionales bajo configuración explícita para futuras rondas de refinamiento.

### 3. Escala extrema en GPU (T122 opción b — `65 k` a `32 M` de celdas)

Medido en la torre (RTX 5070 Ti + RTX 2060, `COMPUTE_NVRTC=/opt/cuda/lib64/libnvrtc.so npx tsx scripts/banco-escala-extrema-gpu.mts`):

| Celdas | CPU 1 hilo (med.) | CPU 8 workers (med.) | GPU `[0]` RTX 5070 Ti (med. / kernel) | Dual GPU `[0,1]` (med. / kernel) | Aceleración vs CPU1 | Diffs `Object.is` (`flushToHost`) |
|---:|---:|---:|---:|---:|---:|---:|
| 65 536 | 6,53 ms | 6,92 ms | **1,20 ms** (0,10 ms) | **1,48 ms** (0,09 ms) | 5,4× | — |
| 1 048 576 | 105,71 ms | 39,54 ms | **1,74 ms** (0,53 ms) | **2,42 ms** (0,47 ms) | **60,8×** | **0** / 13,6 M |
| 4 194 304 | 428,17 ms | 153,15 ms | **3,24 ms** (2,25 ms) | **4,19 ms** (2,07 ms) | **132,2×** | **0** / 54,5 M |
| 8 388 608 | 856,38 ms | 294,58 ms | **7,33 ms** (4,47 ms) | **10,65 ms** (3,77 ms) | **116,8×** | — |
| **18 432 000** (SC-004 ≤ 20 ms) | 1 881,03 ms | 635,22 ms | **12,43 ms** (9,52 ms) | **11,99 ms** (8,48 ms) | **156,9×** | — |
| **32 000 000** (SC-004 ≤ 25 ms) | 3 245,42 ms | 1 088,74 ms | **19,60 ms** (17,10 ms) | **19,76 ms** (14,35 ms) | **165,6×** | — |

Subida dispersa por tick en GPU `[0]`: `63 744 B` (`≤ 1 MB`, cumple FR-025). Paridad FP64 bit a bit (`Object.is` = 0 diferencias en los 13 campos) frente a CPU 1 hilo.

**Soak sostenido de 300 ticks consecutivos + paridad `Object.is` completa a escala extrema** ([`gpu-soak-32m-20261119.json`](evidencia-2026-11-19/gpu-soak-32m-20261119.json)):
- **`18 432 000` celdas (`239 616 000` valores)**: GPU `[0]` `p50 = 11,53 ms`, `p95 = 13,43 ms` (`kernel = 10,22 ms`) · Dual GPU `[0,1]` **`p50 = 10,28 ms`**, **`p95 = 14,55 ms`** (`kernel = 7,99 ms`) · **`0` diferencias `Object.is`** (GPU `[0]` vs Dual `[0,1]` tras 301 ticks y CPU 8w vs Dual `[0,1]`).
- **`32 000 000` celdas (`416 000 000` valores)**: GPU `[0]` `p50 = 19,36 ms`, `p95 = 21,04 ms` (`kernel = 17,64 ms`) · Dual GPU `[0,1]` **`p50 = 16,59 ms`**, **`p95 = 20,60 ms`** (`kernel = 14,19 ms`, **`195,6×`** vs CPU 1 hilo) · **`0` diferencias `Object.is`** sobre los **416 000 000 de valores** (GPU `[0]` vs Dual `[0,1]` tras 301 ticks y CPU 8w vs Dual `[0,1]`).
- **Resistencia Dual-GPU 5 000 ticks (`28 000 000` celdas, `1,82 billones` de actualizaciones FP64)** ([`gpu-burn-28m-5000ticks-20261119.json`](evidencia-2026-11-19/gpu-burn-28m-5000ticks-20261119.json)): `p50 = 15,93 ms`, `p95 = 23,13 ms`, `kernel p50 = 12,30 ms`, **`20,95 mil millones` de actualizaciones/s** (`86,88 s` continuos), VRAM/térmica sin fugas (`10,1 GiB / 48–50 °C / 175 W` RTX 5070 Ti + `5,04 GiB / 66–70 °C / 75–90 W` RTX 2060) y **`0 / 364 000 000` diferencias `Object.is`** (`GPU [0]` vs `Dual [0,1]`).
- **Techo de VRAM RTX 5070 Ti (`48 M` y `56 M` celdas tras elevar `MAX_CELLS` a `134 217 728`)** ([`gpu-ceiling-56m-20261119.json`](evidencia-2026-11-19/gpu-ceiling-56m-20261119.json)): `48 M` celdas (`624 M` valores/tick × 1 000 ticks) en **`p50 = 29,56 ms` / `p95 = 32,46 ms`** (`13,45 GiB` VRAM, 96 % GPU, 194 W); **`56 M` celdas (`728 M` valores/tick × 1 000 ticks)** en **`p50 = 34,05 ms` / `p95 = 37,19 ms`** (`< 50 ms`, **`14,78 GiB / 16,30 GiB` VRAM = 90,7 % del silicio**, **`20,48 mil millones` de actualizaciones/s**).
- **VRAM particionada (sharded) Dual-GPU (`RTX 5070 Ti + RTX 2060`, `70657f3`, [`gpu-sharded-1billion-20261119.json`](evidencia-2026-11-19/gpu-sharded-1billion-20261119.json))**: cada GPU aloja únicamente sus páginas asignadas más su halo de 1 página en la costura, con intercambio coalescido de `life` y paridad `Object.is = 0` diferencias frente a CPU 1 hilo (`tests/gpu-puente.test.ts`, 11/11 verdes):
  - **`64 000 000` celdas (`832 M` valores/tick, 79/21 × 1 000 ticks)**: **`p50 = 28,22 ms`**, **`p95 = 30,05 ms`**, **`28,52 mil millones` de actualizaciones FP64/s** (`93 %` GPU / `91 %` mem / `13,7 GiB` / `207 W` en RTX 5070 Ti + `88 %` GPU / `73 %` mem / `2,64 GiB` / `63 W` en RTX 2060). Paridad completa `flushToHost()` tras 10 ticks (incluyendo `tick % 100` de madera y mutaciones sucias cruzando la costura GPU↔GPU) frente a 16 workers CPU (`1 192,9 ms/tick`): **`0 / 832 000 000` diferencias `Object.is`** ([`parity-64m-sharded-vs-cpu16-20261119.json`](evidencia-2026-11-19/parity-64m-sharded-vs-cpu16-20261119.json)). Endurecimiento adicional surgido de estas pruebas extremas: liberación determinista de vistas `memoryview`/`Future` antes de redimensionar `/dev/shm` en mundos vivos crecientes (`0c455e6`, regresión `16→128→512` páginas en `tests/gpu-puente.test.ts`) y compresión RLE `downloadRunsPerDevice` en `flush` (`ea1933a`, `1,6 MiB → 35 B` a 64 M celdas).
  - **`72 000 000` celdas (`936 M` valores/tick, 77/23 × 1 000 ticks)**: **`p50 = 32,73 ms`**, **`p95 = 36,70 ms`**, **`27,12 mil millones` act./s** (`14,5 GiB` + `3,16 GiB` VRAM).
  - **`80 000 000` celdas (`1 040 000 000` = > 1 000 millones de valores/tick, 70/30 × 2 000 ticks = `2,08 billones` de actualizaciones)**: **`p50 = 46,79 ms`** (`< 50 ms`), `p95 = 52,95 ms`, **`21,34 mil millones` act./s** (`14,85 GiB` + `4,43 GiB` = **`19,28 GiB` de VRAM combinada activa**; 0 fugas tras `3,85 billones` de actualizaciones acumuladas).
- **Determinismo CPU completo (`tests/determinismo-hardware.test.ts`)**: **375/375 pruebas verdes (0 fallos)** en modo corto (600 pasos, 4 semillas × 7 escenas × 12 backends CPU) y **100 % de la compuerta larga `ATLAS_T117_LONG=1` de 2 400 pasos cerrada sin fallos (`336/336` backends CPU)**: las **4 semillas (`7`, `51926`, `104729`, `20260919`) × 7 escenas × 2 geometrías (`256`, `512`) × 6 configuraciones (`1, 2, 4, 8, 28, adversarial`)** = `130/130` (torre) + `52/52` (Fedora) + `104/104` (Fedora) + `78/78` (torre), **0 fallos**. Junto con los `168/168` CUDA Gate C suman **`504/504` matrices hardware deterministas verificadas sin un solo fallo**. Suite completa del repositorio verificada al 100 % (`1 925` pruebas sobre `3df6c60`: `1 847` verdes en pasada completa + `121/121` verdes en los 13 ficheros relanzados con repo git real y concurrencia controlada).
- **Determinismo CUDA Gate C completo (`COMPUTE_NVRTC=/opt/cuda/lib64/libnvrtc.so`)**: **168/168 pruebas verdes (0 fallos, 0 omitidas)** cubriendo el 100 % de la matriz: las **4 semillas (`7`, `51926`, `104729`, `20260919`) × 7 escenas × 2 geometrías (`256`, `512`) × 3 backends GPU (`gpu=[0]` RTX 5070 Ti, `gpu=[1]` RTX 2060 y `gpu=[0,1]` dual)**.

### 4. Escala de red WebSocket (`scripts/banco-red.mts`, T138)

Medido con 12 clientes simultáneos × 5 pasos (`--escalas 40,1000,10000`):
- `40` hab.: `state = 49 873 B` (`48,7 KiB`), `0` descartados, `0` sockets terminados.
- `1 000` hab.: `state = 66 785 B` (`65,2 KiB`), `0` descartados, `0` sockets terminados.
- `10 000` hab.: `state = 66 790 B` (`65,2 KiB < 120 KiB`, +5 bytes respecto a 1 000 hab.), `0` descartados, `0` sockets terminados, `contieneIdsLejanos = false`, ningún campo acotado crece linealmente.

### 5. Auditoría adversarial (T171), linealidad E.0 (T144) y bloques de escala integrados

Informes completos en [archivo/informes-002](archivo/informes-002/) (movidos desde `specs/002-mundo-ilimitado/informes/` el 14-12-2026; el resto de la spec, en Git):
- **Auditoría adversarial 3 lentes ([`T171-report.md`](archivo/informes-002/T171-report.md))**: guardas permanentes en `tests/auditoria-reglas-motor.test.ts` (7/7 verdes). Lente 1 (sin hardware/relojes/azar en leyes), Lente 2 (sin reducciones dependientes de llegada; `--fmad=false` en CUDA), Lente 3 (mundo por defecto bit a bit idéntico a `main` en semillas `7, 42, 51926`). Hallazgo medio F-1 (`Gobernador.gobernar()` con ventana vacía o `manualOverride`) corregido con prueba de regresión en `tests/gobernador.test.ts` (27/27 verdes).
- **Linealidad E.0 ([`T144-report.md`](archivo/informes-002/T144-report.md)) y reforma $O(P)$ de `indiceDiversidad`**: a densidad constante (`cadaTicks=100`, 1 hilo, semilla `51926`), `stepWorld` escala linealmente (`stepP50 R²_lin = 0,99926`, `stepP95 R²_lin = 0,99778`) y sostiene **1 000 habitantes bajo 50 ms** (`stepP95 = 46,37 ms`). El único pico cuadrático hallado en T144 (`indiceDiversidad` en `src/world/diversidad.ts`, `712,28 ms` en `P = 2 000`, `R²_cuad = 0,99996`) quedó resuelto mediante identidad exacta de norma L2 en `O(P · d)` (`220131f`): baja de **`712,28 ms → 18,86 ms` en `P = 2 000`** (**37,8×**), **`48,78 ms` en `P = 5 000`** y **`85,02 ms` en `P = 10 000`** (`R²_lin = 0,994738`, desviación `< 1e-12` frente a la referencia cuadrática).
- **Núcleos de Etapa D/E/F y optimizaciones exactas integradas sin alterar `DEFAULT_PARAMS` ni `RULES_VERSION=11`**:
  - [`T132-report.md`](archivo/informes-002/T132-report.md): guardado incremental opt-in por replay determinista (`persistencia.paginasSucias=true`, 119/119 pruebas `store-*`/`snapshot-parts`/`server` y 14/14 `store-replay` verdes). Fase 2 (`18c0e16`) elimina `cloneWorld` y el doble digesto validando fail-closed con `isDeepStrictEqual`: `payloadBytes` **867× menor** (`5,13 MB → 5,9 KiB`), `walBytes` **13,6× menor** (`10,7 MB → 788 KiB`), deltas ordinarios **`7,83 ms` mediana / `19,47 ms` p95** (`≤ 20 ms`, auditoría profunda separada máx. `68,02 ms`). Corrección crítica `beginHostTransaction()` antes de `prepareReplay`/`readSnapshot` (`c1fe393`) verificada sobre copia real de 1,6 GiB de V14 (`705` habs, `59 648` teselas): elimina reescaneo >12 min (>122 GB) y produce deltas de **`507 B`** (**52 900×** menos que el checkpoint de `26,85 MiB`).
  - **Rejilla espacial de fauna (`bdcf75a`) y `society.ts` O(\|G\|) (`7694cf2`)**: elimina escaneos lineales `world.animals.filter` en `huntPlan`/`harvestAt` (**18,6×** a `A=2 000`, **77×** a `A=8 000`, `tests/fauna-rejilla.test.ts`, 32/32 verdes) y elimina el bucle cuadrático de salida de comunidad en `updateCommunities` mediante `mediaConfianza` exacta con fallback en frontera `1e-9` e índices `O(1)` (`tests/society-perf-parity.test.ts` + inventario `halo.ts`, 46/46 verdes). En copia real del respaldo vivo V14 de las 12:00 (`665` habs, `50 176` teselas), `digestoCanonico` es **bit a bit idéntico** a `f550c04` y `step20Ms` acelera **1,20×** (`5 265,8 → 4 388,1 ms`). Además se añadió `--densidad-constante` y `--cada-ticks` a `scripts/curva-techo.mts` y se corrigió `scripts/lab/replica.ts` (`9f69aaf`) para usar `new Gobernador()` (`politica=techo`) en `--gobernador servidor`.
  - [`T145-report.md`](archivo/informes-002/T145-report.md), [`T146-report.md`](archivo/informes-002/T146-report.md), [`T147-report.md`](archivo/informes-002/T147-report.md), [`T151-report.md`](archivo/informes-002/T151-report.md), [`T153-report.md`](archivo/informes-002/T153-report.md), [`T166-report.md`](archivo/informes-002/T166-report.md), [`T172-report.md`](archivo/informes-002/T172-report.md): núcleo determinista fase B/C (27/27), prefix-sum de 9 contadores + renumeración atómica de transacciones (43/43), `PersonStore` SoA caliente a `782 B` / `2 581 B/hab ≤ 4 KiB` (13/13), ocupación de workers `0,994` y Amdahl `3,989×` vs `3,962×` (7/7), reducción canónica de acumuladores con saturación `1e12` (17/17), y prueba literal SC-013 de techo por hardware (27/27).

## 27 de septiembre de 2026 — poda de leyes refutadas, ola 1 (rama `sprint/poda-leyes-20260927`)

Retiradas NAT-L y vocación de linaje (ver «Poda» en [REGLAS](REGLAS.md)). Puertas de la
ola: digestos del mundo idénticos a `main`/`0a6476e` en 8 semillas × 1200 pasos con
parámetros por defecto (el hash de params solo cambia por las 4 claves quitadas);
`npm run typecheck` y `npm test` verdes; `git grep` sin restos fuera de docs/evidencia.
El código queda en `main`/`0a6476e` y en el commit previo de esta rama. HOG sigue
pendiente y no se toca.

## 24 de septiembre de 2026 (noche) — V11 publicado, C8 v3 auditado, NAT-L refutada en el cribado

Resumen y decisión pendiente en `REVISION-2026-09-24.md` (retirada; en Git). Fuentes: bitácora del laboratorio;
[`decision-c8-d20.json`](evidencia-2026-09-24/decision-c8-d20.json),
[`decision-nat1.json`](evidencia-2026-09-24/decision-nat1.json) y
[`criterio-f1c-d60.json`](evidencia-2026-09-24/criterio-f1c-d60.json) (evaluadores congelados); salidas de los
workflows en `/datos/tmp-atlas-lab/c8-ciclo2/` (local).

### 1. Los tres criterios de TERMINADO, hoy

| Criterio | Estado | Cifra clave |
|---|---|---|
| (1) Mayoría de C1–C8 en el laboratorio | no cumple | C1–C7 sí: gemelo 51926 a 60 días ✓✓✓✓✓✓✓, y la mayoría de semillas del panel C8 el día 20. C8 v3 falla en todas, y la auditoría concluye que un mundo sano estacionario no lo aprueba más que por azar (0/13 controles con ≥ 56 días; nulo estacionario 0,8 %) |
| (2) El mundo publicado corre esas reglas y se ve vivo | sí para C1–C7 | V11 (reglas 11, las del gemelo que cumple C1–C7) publicado el 24-09 02:35 con mundo nuevo; 17 habitantes y el primer nacimiento a los 600 pasos ([contrato](evidencia-2026-09-24/publication-v11.json)) |
| (3) EVIDENCIA lo cuenta con cifras | esta sección | — |

### 2. Gemelo del público a 60 días (SEM2-51926, reglas 11, límites del anfitrión, sin techo)

631 vecinos mortales el día 60; 1 910 nacimientos; generaciones mortales 11–18 vivas; muertes: senescencia 1 068,
exposición 205, sed 20, hambre 0; 5 770 conflictos acumulados. C1–C7 cumplen. C8 falla (Mann-Kendall S = −598,
p = 0,9999; Sen×55 = −0,068).

### 3. C8 ciclo 1, corte del día 20 (evaluador congelado)

| Brazo | Seguras | Salida | Causa |
|---|---|---|---|
| VOC (vocación de linaje) | 7/12 | DETENER | nacimientos < 0,8× CTRL2 en 2003 (114/159), 2004 (32/329), 2005 (9/80), 2008 (120/171) y 2009 (300/408); cooperación 535/11 896 (2004) y 146/1 986 (2005) |
| VOCHOG | 7/12 | DETENER | la misma |
| HOG (hogar por rendimiento marginal) | 11/12 | continúa hasta el día 60 | idéntico a CTRL2 en 5/12 (madera ×1,00, ganancia 0) |

Identidad CTRL/CTRL2: 152 días, 0 diferencias. Mecanismo del daño: la suma cero de la vocación restaba a
cooperate/share (2004 día 20: 0,032 frente a 0,115 del tiempo), la infraestructura de reparto de la reproducción.

### 4. NAT-L, Etapa 1 (cribado de 20 días): DETENER

Nacimientos NAT/CTRL: 4101 61/123, 4102 0/10 (NAT extinta), 4103 64/26, 4104 35/173. La ley frena en los lugares
secos (A = 0 → x = ∞): la gente fértil vive donde x es bajo (xFertiles.p50 0,03–0,33). R = 24 recupera 4101
(125/123) pero no 4104 (46/173). La Etapa 2 no se lanzó. Antes del cribado, una revisión adversarial (19 agentes)
confirmó y corrigió tres defectos: teselas dormidas contadas como 0, fauna dormida no contada y un umbral
asimétrico del evaluador.

### 5. C8 ciclo 2: cinco diseños descartados antes de lanzarse

| Diseño | P(éxito) del crítico | Medido por el crítico en una copia aislada |
|---|---|---|
| Pioneros (colonización por hacinamiento) | 0,02 | el approach que crece con la densidad no es la vuelta a casa; no hay pendiente tras el día 25 |
| Costumbre de casa (crianza oblicua) | 0,03 | +0,008 de ganancia con la costumbre ya madura |
| Etapas vitales (explorar de joven, explotar de viejo) | 0,04 | va contra la tendencia: la fracción juvenil es máxima al principio |
| Círculos de convivencia con oficio propio | 0,01 | ΔV −0,019/−0,013; los círculos convergen (0,29 → 0,09); la disolución corta la vía de familia |
| Oficio de plaza | 0,02 | ΔV media −0,030 en 6 semillas; empuja hacia research |

### 6. Auditoría de C8 v3 (solo datos)

- Controles vivos con al menos 56 días: 0/13 aprueban (subidas −0,133 … +0,037).
- Nulo estacionario con la estructura real: 0,8 % (4,4 % sin el transitorio de fundación).
- Efecto necesario: rampa mediana de +0,10 después del día 25 (+0,045 sin el transitorio).
- Única aprobación en 27 controles: CTRL2-2005 con D = 51, tras casi extinguirse (8–20 habitantes en los días
  5–14).
- Artefactos:
  - transitorio de fundación dentro de la ventana;
  - el oficio dominante del día (argmax sobre 18 etiquetas) pesa el 60 % del índice;
  - grupos saturados (tecnología 0,04–0,11, lugares 0,79–0,83);
  - la corrección Hamed-Rao castiga los saltos.
- Comunidades medidas esta noche:
  - público V10: 702 personas en una sola comunidad;
  - réplicas de reglas 11: 3–4 comunidades de 100–320 personas.

### 7. Otros resultados verificados

- Arte del suelo por campo con umbral (bordes orgánicos de biomas, desgaste y orillas; agua sin cuadros; velo
  de reposo difuminado). Capturas antes/después en `/datos/tmp-atlas-lab/arte/biomas/` (local). Suite sin fallos
  reales; coste por píxel 1,35×. Servido en V11.

## 23 de septiembre de 2026 — balance medido del criterio de 60 días (C8 v3)

Este balance corresponde al criterio 3 de TERMINADO: «EVIDENCIA cuenta con cifras qué se logró y qué
no». Para el criterio de 60 días, sustituye a la tabla C8 de la sección de la mañana de hoy (más abajo:
serie v2). Fuentes: `/datos/tmp-atlas-lab/balance/balance-final.json` (síntesis del workflow
balance-y-plan, con crítica adversarial aprobada con condiciones); los informes del evaluador congelado
en la etiqueta `c8-v3-preregistro` — [`criterio-l60v3-d60.json`](evidencia-2026-09-23/criterio-l60v3-d60.json),
[`criterio-bctrl-d60.json`](evidencia-2026-09-23/criterio-bctrl-d60.json),
[`criterio-banda-d60.json`](evidencia-2026-09-23/criterio-banda-d60.json) y
[`criterio-h1b-d60.json`](evidencia-2026-09-23/criterio-h1b-d60.json) —;
[`preregistros/2026-09-23-vocacion-banda.md`](preregistros/2026-09-23-vocacion-banda.md), con sus
Adendas 1 y 2 del día 60; y `/datos/tmp-atlas-lab/datos-lab/bitacora.md`.

### 1. Los tres criterios de TERMINADO, hoy

| Criterio | Estado | Cifra clave |
|---|---|---|
| (1) Mayoría de C1–C8 en el laboratorio | no cumple | C1–C7 llega a 8/12 en el mejor brazo (B); C8 solo en 1 de ~17 réplicas supervivientes distintas evaluadas a 60 días (H1B-606) |
| (2) El mundo publicado corre esas reglas y se ve vivo | parcial | el público corre A (reglas 10), sin la ley de conflicto de B (31 conflictos en 162 días); vivo, con 710 habitantes hacia el día ~167; nadie mide su C8 |
| (3) EVIDENCIA lo cuenta con cifras | parcial | esta sección corrige la tabla de la mañana (C8 v2); CLAUDE, ESTADO, PLAN y `tasks.md` corregidos en `ccbad49`; faltan las cifras del diagnóstico en condición pública y de la publicación de reglas 11 |

### 2. C8 v3 y C1–C7 por brazo, 60 días (techo de laboratorio 100)

C8 se decide con `scripts/lab/criterio-terminado.mts` tal como está en la etiqueta `c8-v3-preregistro`
(serie `diversidadConductaVentana`, Mann-Kendall unilateral p < 0,05 con corrección Hamed-Rao + AR(1) y
subida de Sen ≥ 0,02 en los días 5..60; definición en `preregistros/2026-09-23-vocacion-banda.md`).

| Brazo | Semillas | C1–C7 | C8 v3 | Extinguidas / nota | Fuente |
|---|---|---|---|---|---|
| A (reglas 10 publicadas) | 10 evaluadas | 4/10 | no evaluado con v3 | 6 extinguidas (13, 17, 23, 303, 606, 707) | `balance-final.json` |
| B (reglas 10 + conflicto legible) | 12 | 8/12 (67 %) | 0/12 | 13 (día 24), 17 (26), 23 (26), 303 (16) | [`criterio-l60v3-d60.json`](evidencia-2026-09-23/criterio-l60v3-d60.json) |
| BCTRL (código de B con las leyes nuevas a 0) | 8 | 4/8, mismas fechas que B | 0/8 | reproduce a B exactamente: mismas fechas de extinción y mismas subidas de C8 (404 −0,1328; 505 −0,0621; 606 −0,0872; 707 −0,0981) | [`criterio-bctrl-d60.json`](evidencia-2026-09-23/criterio-bctrl-d60.json) |
| BANDA (B + expedición pequeña y correa) | 8 | 5/8 (conflictos 4/8) | 0 de 5 supervivientes | 17, 23 y 303 se extinguen (días 20, 35, 31); 13 se salva (89 habitantes, 327 nacimientos) pero no por el mecanismo previsto; REFUTADA (P1 falla 4/4, P4 falla) | [`criterio-banda-d60.json`](evidencia-2026-09-23/criterio-banda-d60.json) y Adenda 2 |
| H1b (vocación 0,1 + práctica de oficios 1, fuera de muestra) | 4 | 3/4 | 1/4 (606, subida +0,140, p = 0,019) | 505 se extingue el día 43 (en B sobrevivía); REFUTADA | [`criterio-h1b-d60.json`](evidencia-2026-09-23/criterio-h1b-d60.json) y Adenda 2 |
| BH0 / BC1 / BAPT, día 40 (habituación 0 / cortejo 1 / aptitud 1) | 6 / 6 / 8 | — | 0/6, 0/6, 0/8 | BH0: 2 extinguidas (404 d.25, 505 d.19); BC1: 2 extinguidas (202 d.30, 505 d.25); BAPT: 2 extinguidas | `preregistros/2026-09-23-vocacion-banda.md` y `bitacora.md` (12:40) |

### 3. Leyes refutadas hoy, con la cifra que las refutó

- **BH0** (habituación 0): C8 0/6 al día 40; dos extinguidas (404 día 25, 505 día 19).
- **BC1** (cortejo 1): C8 0/6 al día 40; dos extinguidas (202 día 30, 505 día 25).
- **BAPT** (aptitud 1): C8 0/8; dos extinguidas; pendiente más negativa que B en 6/8.
- **PRAC1** (práctica de oficios con explorar): 39 muertes de menores de 8 días frente a 7 en la semilla 101; retrasa el techo entre 2 y 5 días.
- **agua.rebaño**: sube los nacimientos al día 12 de 3 a 36 en la semilla 303, pero hunde 17 (7→2, con 9 muertes por sed), 505 (36→4) y 404 (101→55).
- **Cortejo local v1**: polariza; en la semilla 404 pasa de 43 a 3 nacimientos.
- **Arraigo**: sube la exposición de 11 a 34.
- **BANDA** (expedición pequeña y correa): refutada por dos vías — P1 falla en 4/4 (grupos y pares fértiles no se forman) y P4 falla (ventana −0,091 en la semilla 29 y −0,052 en la 101; approach sube +0,062/+0,024/+0,023 en 29/101/202).
- **H1b** (vocación + práctica de oficios): refutada — C8 1/4 (solo 606); pendiente de los días 20..60 ≤ 0 en 3/4; ganancia frente a B ≥ +0,08 solo en 2/4 (+0,121 en 404, +0,228 en 606); 505 extinguida el día 43.
- **Memoria del agua, reencuentro, hogar ancestral, reciprocidad de saldo, cohorte escalonada**: refutadas o sin efecto (memoria del agua, fuera de muestra; reencuentro, por su no localidad); estas fuentes no traen una cifra propia para cada una.
- **F32** (fundadores × 32): abandonada sin veredicto formal; las 8 réplicas quedaron en SIGSTOP desde las 11:02 y la lectura parcial iba camino de refutarse (mejora proporcional a la escala, no por cabeza; 303 y 505 ya extinguidas).

### 4. Qué se sabe de C8

Al llegar al techo de 100 la reproducción se apaga y la gente se vuelve sedentaria: la mediana del radio
de giro diario cae de 4–8 celdas a 1,1–1,8, y approach/research absorben el tiempo que antes iba a
cortejo y provisión familiar. La serie de diversidad tiene tres tramos: una joroba de crecimiento de
0,42–0,45 en los días 5–14 (parte de la base de la serie), el escalón del techo (−0,03 a −0,08) y una
deriva lenta de 60 días. La vocación heredada (H1/H1b) sí acumula varianza, ×4,4–5,8 entre los días 10 y
60, y frena la caída en nivel (2–3 veces el ruido pareado de 0,06–0,07), pero no la convierte en subida
en la mayoría de las semillas. La condición de laboratorio (techo determinista de 100) no es la del
público (sin techo, cupo de 40 nacimientos/día): está en curso el diagnóstico en condición pública
(F2.1), con una predicción anotada antes de ver los datos (`bitacora.md`, 17:40): si el escalón de C8 lo
fabrica el techo, la subida de Sen sin techo debe superar a la de B con techo en ≥ 6 de 8 semillas; si
no, el techo no explica el fallo y la hipótesis siguiente debe atacar la transmisión acumulable entre
generaciones.

### 5. Mundo público (V10, portátil)

Hacia el día ~167, el mundo público (código `b5def74`) tiene 710 habitantes y 1 957 nacimientos
acumulados (consulta de solo lectura al estado publicado, 23-09 17:22, paso 400 300). En el corte de ~162,6 días (686–687
habitantes) se contaron 1 121 muertes: 83,5 % por senescencia, 12,5 % por exposición, 4 % por sed y 0 %
por hambre; cooperación acumulada 59 888 (enseñanza 45 776, trueque 8 179, ayuda en obras 5 831, cultivo
3 351); y 31 conflictos en 162 días. Los nacimientos son exactamente 40,0 al día (1 696 → 1 791 en 2,375
días): es el cupo global `poblacion.nacimientosPorComprobacion = 2` cada 120 pasos
(`src/world/params.ts:122`, `src/world/index.ts:1288`), no una limitación ecológica ni de hardware — los
cuatro mundos «grande» sin techo también se clavan en 40 nacimientos/día a partir de ~300 habitantes. La
meseta de ~690–710 es un regulador de software.

### 6. Motor y proceso

PERF2 multiplica el paso por ×1,37. PERF3 deja los pasos sin gestos sin copiar el mundo. E.0, olas 1 y
2, quitan los costes cuadráticos conocidos por habitante con digesto idéntico bit a bit. El público pasa
de ~1,9 a ~3,9 pasos/s. ARCH reduce los recibos de 1 103 a 209 MiB. El tope de metadatos de instantánea
que usaba `n-FUND2` (8 MiB, el mismo tope que hundió a los mundos «grande» y «grande2») queda en 256 MiB
en `main`. Un perfil a 704 habitantes (torre cargada) dio 98 ms/paso (p50 86, p95 240): enseñanza en la
cooperación 20,5 %, resolución de recetas del archivo 13 % + 9 %, fauna 13 %, ecología 6,7 %. La
variante de caché por sesión para la enseñanza ganaba 9,7 % en p50 a 700 habitantes, por debajo del
umbral del 15 %, y no se adoptó.

### 7. Alcance: esto es el frente de biología

Este balance mide un solo frente de `GOAL.md`, el criterio de 60 días («Cuerpos, ecología y recambio»).
Estado de los 14 frentes (`f0-inventario.json`):

| Frente | Estado | Nota |
|---|---|---|
| 1. Carta, vínculo y agencia | abierto | sin cifras del efecto de recuerdos o diálogos en decisiones |
| 2. Invención funcional y construcción | abierto | 5 831 incidencias de «ayuda en obras»; sin invención no enumerada acreditada |
| 3. Costes, reparación y utilidad | abierto | balance de materiales sin cerrar pese a 5 831 ayudas en obras y 3 351 de cultivo |
| 4. Cuerpos, ecología y recambio | parcial | meseta ~690–710 por el cupo de nacimientos (software, no ecología) |
| 5. Herencia, memoria y aprendizaje | parcial | 45 776 actos de enseñanza; H1b refutada en C8 |
| 6. Comunidades, cultura y roles | parcial | 31 conflictos en 162 días y 8 179 trueques; la ley de conflicto no está en las reglas públicas |
| 7. Organización que se mantiene | abierto | cero componentes mantenidas acreditadas; `autopoiesisEstablished` falso |
| 8. Territorio y naturaleza | parcial | cuencas de agua causan el 4 % de las muertes por sed; sin métricas de bioma |
| 9. Mundo compartido y persistencia | parcial | V10 mudado al portátil, 710 vivos hacia el día 167; sin pruebas de concurrencia de red |
| 10. Nuevas versiones de pruebas | parcial | V7 congelada e intacta; V10 arrancó en directorio separado |
| 11. Interfaz y experiencia visual | parcial | cliente de 150 KB JS y 76 KB CSS; sin cifras actuales de telemetría de interfaz |
| 12. Rendimiento y hardware | parcial | PERF2 ×1,37, PERF3, ~1,9 → ~3,9 pasos/s; sigue en un solo hilo |
| 13. Neuroevolución posterior a la afinación | sin empezar | posterior por diseño: exige antes afinar supervivencia y C8 |
| 14. Calidad y continuidad del trabajo | parcial | preregistros antes de cada brazo; documentación corregida (`ccbad49`); ramas 165 → 11 y worktrees 69 → 7 (cerradas archivadas como etiquetas `archivo/*`) |

### 8. Pendiente (no acreditado)

- C8 en mayoría de las semillas del laboratorio.
- El público corriendo las reglas del laboratorio: reglas 11 está preparada en
  `sprint/reglas11-defaults-20260923`, sin publicar.
- Medir el C8 del mundo público (el gemelo de laboratorio y el diagnóstico en condición pública siguen
  en marcha).

## Criterio de terminado a 60 días — primera evaluación (23 de septiembre de 2026)

**Superada por la sección de la tarde:** C8 se decide con la serie v3 (ventana diaria); ver
[«23 de septiembre de 2026 — balance medido del criterio de 60 días (C8 v3)»](#23-de-septiembre-de-2026--balance-medido-del-criterio-de-60-días-c8-v3)
arriba.

Laboratorio con 12 semillas NUEVAS (5, 13, 17, 23, 29, 101, 202, 303, 404, 505, 606, 707; ninguna usada
para ajustar), 60 días, techo determinista de laboratorio de 100 habitantes (`--techo-lab 100`: la política
`techo` del gobernador con un techo fijo en lugar del disparado por el reloj), instrumentos que no tocan el
mundo (diversidad por tiempo en cada acción, comida compartida como cooperación) y evaluador
`scripts/lab/criterio-terminado.mts` v3 con C8 preregistrado dos veces ANTES de mirar los datos (la regla v1
aprobaba ruido estacionario en el 58 % de las series; v2 = Mann-Kendall unilateral p < 0,05 con corrección
por autocorrelación y subida de Sen ≥ 0,02; calibración: 4 % de falsos «cumple» con series planas, 100 % de
potencia a 0,003/día).

| Brazo | Extinguidas | Cumplen C1–C7 | C8 diversidad creciente | Los 8 |
|---|---|---|---|---|
| A: reglas 10 publicadas | 6 (13, 17, 23, 303, 606, 707) | 4 de 10 terminadas (5, 101, 202, 404; 29 y 505 en curso) | 0 | 0 |
| B: reglas 10 + conflicto legible (disputas abiertas + «cede quien menos lo necesita» con memoria de un día) | 4 (13, 17, 23, 303) | **8 de 12 (67 %)** | **0 de 12** | 0 |

**Lo que se logró** (B, 8 de 12 semillas en los días 51–60): población ≥ 16 todos los días, recambio completo
(ningún fundador vivo y nacimientos en la ventana), ≥ 3 generaciones mortales a la vez, ≥ 2 tipos de
cooperación relevantes (enseñanza, comida compartida, obra, trueque), conflictos en la ventana, muertes con
causa legible y balance cerrado, y tecnología de otros inventores en ≥ 15 % de los usos útiles.

**Lo que no:** (1) la diversidad de conducta ACTIVA (tiempo por acción sin descansar) BAJA con los días en
las 12 semillas (subida de Sen entre −0,02 y −0,21; significativa en 202, 404, 505 y 606): al llegar al techo
el tiempo se concentra en descansar, acercarse (cortejo) e investigar y cae la variedad de oficios; la serie
por tiempo con descanso sí sube en 7 de 8, pero no decide. (2) Cuatro semillas se extinguen por un cerrojo
de natalidad residual con dos raíces medidas: régimen seco (303, 17: arranque en desierto, sed sincronizada,
estallido radial de rumbos y aislamiento en islas de parientes) y régimen de charcas (13, 23: dispersión
cuando se secan las charcas y convalecencia lenta). (3) En A, además, el techo sincroniza cohortes: 606 llegó
a 100 el día 9, envejeció entera y cayó en ola (senescencia 6 → 92 entre los días 15 y 30) sin recuperar la
natalidad.

**Siguiente:** ronda 5 (leyes H1 «agua en rebaño» y H2 «reencuentro» contra los dos regímenes, ley de
aptitud contra la diversidad decreciente) y una versión local del cortejo (ir al último lugar donde se vio a
la pareja, no a su posición actual). Datos: `scratchpad/l60`, `l60b`; informes JSON
`/datos/tmp-atlas-lab/criterio-l60A.json` y `criterio-l60b.json`; bitácora
[docs/ops/noche-20260922-bitacora.md](ops/noche-20260922-bitacora.md).

## Noche del 22 de septiembre de 2026

La extinción de la V7 pública fue el gobernador en política `apagar` (p95 del paso > 50 ms por
clon+guardado de un mundo envejecido → 0 nacimientos 15 días → senescencia); reproducida 4/4 en
laboratorio con parámetros públicos y clon por paso. La política `techo` (fija techo = población al
frenar, solo repone, nunca baja) evita el apagado pero no basta: con reproducción permitida y sin
freno, las semillas 7 y 42 casi no nacen. El embudo de natalidad localizó el cerrojo: no son 3 celdas
(muestreo instantáneo), sino que en la semilla 7 el par fértil válido más cercano de toda la corrida de
7200 pasos está a 18,38 celdas. Etapa A integrada en `n-INTEGRA`: T105–T108, T134 y T136 aprobadas sin
gate abierto, T109 cerrada tras su test de control; T100, T103 y T104 quedan parciales (admisión
separada de conducta, gate de rendimiento del clon abierto, cifras de `stepOnce` no alcanzables porque
domina la simulación). El A/B de ciencia de 15 días muestra que la habituación rescata la natalidad de
7 y 42 pero frena a la semilla 1, que las disputas cuestan vidas sin ganar diversidad, y que ningún
brazo alcanza SC-003 ≥ 0,6. Se decide congelar las etapas B–F de `002-mundo-ilimitado` hasta sostener
100 días con 3 generaciones en el 90 % de las semillas, y priorizar diagnóstico barato sobre escala.
**Reglas 10 (`688e0a6`, publicadas como mundo nuevo).** Los mundos nuevos nacen con el paquete de
natalidad: cortejo 2 con radio 128, comunidad opcional para criar, comprobación continua de pareja y
habituación 0,35; la memoria del agua quedó refutada fuera de muestra y no se adopta. Las instantáneas
anteriores completan las claves ausentes con `HISTORICAL_PARAMS` y siguen su trayectoria bit a bit
(12 pares main/V9/V10 comprobados por un verificador independiente). Ronda 2, 16 semillas por brazo,
30 días sin gobernador: al día 10 el paquete sostiene ≥ 16 habitantes en 15/16 semillas (mediana 63)
frente a 14/16 (mediana 24,5) con las reglas de hoy, y queda por encima en 14 de 16 pares (por debajo
en 1 y 20260919). Hacia el día 30 las reglas de hoy dejan solo a S e I en 10 de 16 semillas; el paquete,
en 1 (20260919); 31337 llega al día 30 con 66 y las otras 14 crecían (43–255 habitantes entre los días
13 y 24, corridas aún abiertas). Con la vida alargada (longevidad base 20 o 30 días) ninguna semilla pierde a sus mortales: 6 de 7 con
≥ 16 al día 10, y la séptima (20260919) crece después hasta 136 el día 27.
Lo que NO se logró todavía: el crecimiento es casi exponencial (×1,15–1,2 al día) hasta que lo frena
el gobernador por hardware, y el criterio de 60 días no se ha evaluado. Suite 1361/1366 (4 omitidos;
1 prueba de tiempos de `assertWorld` que falla solo con la torre cargada y pasa aislada).
**Publicado** (20:46–20:50 -05): `main` = `eeb4bcf` sirve un mundo V10 nuevo (semilla 51926) desde un
directorio inicialmente vacío (`AtlasParaIsa-worlds/v10-20260922`); el mundo V7 y su respaldo previo
quedan intactos. deploy-check verde, suite 1362/1366 (4 omitidos, 0 fallos), assets servidos = compilados,
7 nacimientos en los primeros 1400 pasos, reinicio con la misma identidad y las leyes persistidas.
[Contrato](evidencia-2026-09-22/publication-v10.json).
Revisión completa (`REVISION-NOCHE-2026-09-22.md`, retirada; en Git).

## Límites persistidos compatibles, 22 de septiembre de 2026

`39ac4b8`:1251/1251 pruebas sin omisiones, typecheck y build/smoke exactos.
Cuatro límites declarados se validan mediante perfilv2 y el nuevo parámetro
limites.aplicacion. Los valores reservados antiguos permanecen intactos en modo
historicos; el digesto incorpora esa clave. Seis paridades físicas de1200 ticks,
diez tablas exactas,42+2 controles independientes y cuatro cadenas legacy verdes.
El ensayo2M y la resolución por hardware/admisión al activar todavía no cierran
T100/A0. Una réplica V6 real falló en65792 teselas contra el límite viejo65536;
ese resultado se conserva. Gates y límites (`REVISION-LIMITES-PERSISTIDOS-2026-09-22.md`, retirada; en Git).

## Copias verificadas y semilla pública a25 días, 22 de septiembre de 2026

`efed3c7` valida la copia posterior a VACUUM y todos los registros diferidos de
chunks e identidades. Diez negativos adicionales reproducían éxito incorrecto;
ahora fallan cerrado. Suite1170/1170 sin omisiones, typecheck y build/smoke exactos.
Revisión y alcance (`REVISION-BACKUP-2026-09-22.md`, retirada; en Git).

Dos mundos nuevos V7/V9 con seed51926 y los22 parámetros públicos llegan a25 días:
137→144 mortales,190→179 nacimientos,67→49 muertes y generaciones2–10 en ambos.
Se verificaron50 ventanas y dos checkpoints con sus motores congelados. El
gobernador no se ejecutó; no es una reproducción del resultado público. Cuatro
backups públicos incluyen reproducción desactivada en t16300, pero no la historia
completa de pausas. Contraste y límites (`REVISION-SEMILLA-PUBLICA-25D-2026-09-22.md`, retirada; en Git).

## Persistencia paginada, 22 de septiembre de 2026

Integración `b7b8583`: SQLite5, páginas transaccionales, rechazo de valores
numéricos no finitos y recuperación validada antes de COMMIT. Suite final
**1153/1153, cero omisiones**, typecheck, build/smoke exactos y seis paridades de
1200 ticks, conservando estado, orden, bits, aliases, parámetros y diez tablas.
Se corrigió una diferencia de orden que la suite inicial no detectó; el primer
verificador sufrió OOM y se reemplazó por uno acotado sin relajar su comparación.
Gates, incidente y límites (`REVISION-PERSISTENCIA-PAGINADA-2026-09-22.md`, retirada; en Git).
T100/A0 siguen abiertos por límites y escala2M. El build público continúa en V7.

## Resultado del contraste V8→V9, 22 de septiembre de 2026

Seis corridas completas de13 días;78 ventanas verificadas. Mortales finales:
1007,0→0;1012,24→14;1013,20→20. En1007 retrasa la extinción del tick29568 al30682,
sin nacimientos. En1012 reduce nacimientos y generaciones vivas. En1013 las13
ventanas físicas coinciden. El brazo V8 reproduce las39 ventanas del experimento
anterior. Son semillas diagnósticas observadas, sin gobernador: este resultado
no demuestra mejora demográfica ni justifica publicar V9 como solución al recambio.
Análisis y límites (`REVISION-CONTENCION-V9-RESULTADOS-2026-09-22.md`, retirada; en Git).

## Mundo público V7: recambio insuficiente, 22 de septiembre de 2026

Censo coherente readonly de las12:08:20UTC: semilla51926, tick50900/día21,21,
**sólo S e I vivos**, siete nacimientos y21 fallecidos mortales;18 por senescencia y
tres por exposición, sin muertes por hambre o sed. Los21 legados están archivados.
Cadencia pública100, ventana de eventos24000 y presupuesto del gobernador50ms.
`reproductionEnabled=true` en ese instante no permite reconstruir pausas pasadas.
[Censo y checksum](evidencia-2026-09-22/public-v7-day21-census.json).
La disponibilidad HTTP no demuestra éxito demográfico. No se reinició, repobló ni
modificó este mundo para ocultar el resultado. El mecanismo de extinción requiere
comparación causal; este censo por sí solo no se la atribuye al gobernador ni a V9,
que todavía no está en el build público.

## Integración familiar V9, 22 de septiembre de 2026

La integración `96e89b1` sobre la persistencia vigente pasó **981/981 pruebas sin
omisiones**, typecheck, build/smoke exacto,18/18 Chromium y seis comparaciones de
estado/archivo de1200ticks. Gate y alcance (`REVISION-INTEGRACION-V9-2026-09-22.md`, retirada; en Git).
Las fuentes incorporan V8/V9; el build público sigue en `3dd615e`. La comparación
demográfica V8→V9 aún no termina y no se declara sostenibilidad.

Base V8 `eaa2709b24ef02623921ba39bf32159a0892b4e1`; rama aislada
`sprint/family-contention-v9-20260922`. El informe de V9 (`REVISION-CONTENCION-V9-2026-09-22.md`, retirada; en Git)
separa el bloqueo demográfico observado del fallo local de planificación: en 1007,
un segundo cosechador inicia sobre una fuente que otro visible ya está agotando.
El prefijo natural 131 se reproduce con Store; la autonomía nueva cobra una
alternativa pagando movimiento/trabajo, y cada ganancia coincide con el débito del
suelo. Sin alimento no gana reserva. No se usa el nacimiento como criterio de ajuste.

Los 107 focales ampliados de selección, migración, demografía, agua y persistencia
pasan sin omisiones (92.8 s), y typecheck está verde. La ablación exclusiva del
filtro nuevo produce 4 fallos esperados y 3 controles verdes, y recupera exactamente
V8 en los estados t150 de 1007/1012/1013, salvo la etiqueta de versión. También
recupera los cuatro goldens V8 de agua/demografía; la candidata los conserva, sin
actualizar hashes. Protocolo y SQLite no cambian. Revisión independiente del cambio
local sin bloqueos; esa rama aislada no repitió la suite completa. El gate conjunto
posterior figura arriba. Sin publicación ni afirmación de sostenibilidad.

La optimización posterior agrupa una vez trabajadores visibles por celda, conserva
sus predicados y pasa 44 focales, además de los tres controles del laboratorio.
Coinciden exactamente 66 comparaciones de World completo y digest, antes/después
del índice, en 1007/1012/1013 hasta 2400 ticks. La ablación final conserva los prefijos
V8 y produce 4 fallos esperados con 5 controles verdes. En el microperfil, V9 sin/con
índice pasa de CPU media .186 a .196 ms con 16 personas y de .751 a .292 ms con 64 y
fuentes densas. Es coste del selector en fixtures, no rendimiento del servidor.

El contraste completado fijó V8 `eaa2709` frente a V9, 1007/1012/1013, 13 días, seis
procesos, una hora simétrica por réplica y Store cada 20. Son semillas diagnósticas
ya observadas; no constituyen otro conjunto reservado. Conserva sin cambios el
instrumento `12053834befc95ebedc4bf1bf4c4308ff49c040c21d233f585aa02d3f894f542`.

## Persistencia y cierre del diagnóstico familiar, 22 de septiembre de 2026

La integración `bfdaa0f` conserva V7 y SQLite4: recupera sólo corrupción física,
mantiene leyes V1 al migrar y conserva ceros negativos. **946/946 pruebas sin
omisiones**, typecheck y build/smoke exactos, más controles independientes de archivo
y snapshot. Evidencia y límites (`REVISION-PERSISTENCIA-2026-09-22.md`, retirada; en Git).
T100 y A0 siguen abiertos; no se han activado segmentación ni límites por hardware.

La comparación V7→V8 terminó las seis corridas de trece días: mortales finales
0→0, 15→24 y 22→20. Sus 78 ventanas y seis checkpoints fueron auditados.
Resultado mixto y procedencia (`REVISION-FAMILIA-V8-2026-09-22.md`, retirada; en Git).
V8 se conservó como candidata hasta integrarla junto con V9; el build público continúa en `3dd615e`.

## Parámetros y persistencia técnica, 22 de septiembre de 2026

T102 queda cerrado: opciones tipadas y congeladas, todavía sin activar workers, GPU,
deltas o nuevos límites. La validación de Store conserva las leyes persistidas en sus
rutas de línea base/recuperación; el digesto calcula los mismos bytes por fragmentos,
sin construir una string del mundo completo. Cambios, controles y límites (`REVISION-INTEGRACION-A0-2026-09-22.md`, retirada; en Git).
La combinación sobre V7 (`6c9e88c`) pasó **923/923 tests sin omisiones**, typecheck,
build/smoke del commit exacto y seis controles de estado/archivo contra V7 anterior.
El candidato conjunto V8 tiene otro gate: 939/939 y 18/18 E2E. Se mantiene separado;
su resultado demográfico sigue siendo mixto. **T100 y Gate A0 permanecen abiertos**.
El build público continúa en `3dd615e`; estos gates no constituyen otra publicación.

## Revisión y ejecución 2026-09-22

La revisión actual (`REVISION-2026-09-22.md`, retirada; en Git) registra controles de parentesco, agua
transportada inaccesible, expresión de fundadores, enseñanza útil, instrumentación,
clon y CPU/GPU. La primera comparación de tres semillas a diez días es mixta: no
demuestra estabilidad conjunta, transmisión sostenida ni cierre del objetivo. El
gobernador sigue detectando un coste real excesivo de persistencia. El candidato de
reglas 7/protocolo 9 pasó **899/899 pruebas Node, cero omisiones, 18/18 E2E**, typecheck
y smoke compilado. [Gate e identificación de fuentes](evidencia-2026-09-22/gates.json).
El commit **`3dd615e` está integrado en main, subido a GitHub y publicado** en
`https://atlas.humanizar.tech`, después del build/smoke de ese commit en un worktree.
El build público se hizo con el servicio detenido. El mundo V7 usa un directorio
nuevo; los datos y el build anteriores permanecen resguardados. El primer registro
operativo guardado muestra paso 2800, 22 habitantes y ningún fallecido; no se capturó
un snapshot durable del paso cero antes del avance automático. Un reinicio ordenado
conservó identidad y checkpoint 3600, con 23 habitantes. Health, rechazo 401 sin sesión
y bytes de los assets públicos coinciden con el build. No se probó login autenticado
público; el wrapper y su configuración de acceso se conservaron sin leer secretos.
El servicio persistente y el timer horario están habilitados con linger; la primera
copia del mundo nuevo pasó descompresión y `quick_check`. No se reinició la torre.
[Registro operativo](evidencia-2026-09-22/publication.json).

El intento original de32 pares a30 días terminó con30 corridas completas y34
timeouts; su resultado global es `failed`, no64 éxitos. Los34 timeouts tienen una
continuación separada desde checkpoints, todavía abierta. El manifiesto de esa
continuación conserva su corte:24 completos entonces y seis activos excluidos,
que después terminaron correctamente sin incorporarse retroactivamente al intento.

Hay13 pares originales con ambos extremos completos: once terminan0→0 mortales,
1025 termina0→1 y1031 termina0→222 (control V6→candidato V7). No se extrapola una
tasa sobre estos13: completar dentro del deadline selecciona trayectorias y los
otros19 pares siguen censurados hasta verificar sus continuaciones. Se comprobaron
los JSON finales, su procedencia y sus ventanas; este corte no repite una auditoría
completa de los archivos SQLite. [Extremos y límites](evidencia-2026-09-22/reserved-original-final-endpoints.json).

## Estado histórico del 7 de septiembre de 2026

Cierre experimental: **7 de septiembre de 2026, 05:38:43 UTC**; la captura privada corresponde a las **04:52:41 UTC**. El servicio privado continúa en **`03470e3`, reglas/protocolo 6 y SQLite 4**, sin reemplazar su build ni su mundo. Incluye transporte de agua, claros físicos, afinación corporal y constructiva, inspector y estadísticas revisados. La copia acredita recambio durante **113,35 días del modelo en la semilla 51926**, sin órdenes. La matriz posterior de tres semillas a veinticinco días termina con **30, 18 y 1 vecinos mortales**; la tercera no conserva posibles progenitores y carece de recambio. No demuestra viabilidad en las tres ni continuidad indefinida. El mundo V5 anterior y sus resultados adversos se conservan.

Este documento conserva resultados y límites frente al [objetivo rector](../GOAL.md); [REGLAS](REGLAS.md) define mecanismos, [CIENCIA](CIENCIA.md) su interpretación y [CONSTRUCCION](CONSTRUCCION.md#arquitectura-de-autonomía-avances-y-trabajo-pendiente) el estado de arquitectura y trabajo pendiente. Git conserva los cierres anteriores, sin documentos históricos paralelos.

## Publicación para grabación

Steven solicitó activar inmediatamente los avances disponibles y empezar desde cero. **`03470e37111b966d26ef864ee3327fdebda1e374`** pasó **567/567 pruebas Node, cero omisiones, 18/18 pruebas de navegador compilado, typecheck, build y smoke completo**. Las tres expectativas antiguas de aprendizaje y descanso se corrigieron en sus fixtures, conservando pruebas de procedencia, ablación y ausencia de energía gratuita. [Validación conjunta](../artifacts/refinement-day22/contest-release.json).

La operación terminó a las **15:18:36 UTC**: mundo normal de semilla `51926`, **16 habitantes y paso cero**, seguido de avance comprobado de 0 a 6. No heredó sesiones ni órdenes. El mundo V5 y su build quedaron resguardados por separado; contraseña, certificado, archivos de acceso y bloqueo de instancia se conservaron. El acceso sigue en **https://172.26.0.4:3443/**. [Registro de publicación](../artifacts/refinement-day22/contest-publication.json).

Es una versión de grabación solicitada con la afinación todavía abierta. La revisión causal del cuerpo es favorable en su alcance; los resultados demográficos adversos de las versiones anteriores siguen debajo. La publicación por sí sola no acreditó supervivencia prolongada; la observación posterior se describe a continuación. El journal nuevo de crónica y la continuidad territorial V7 no están publicados. No hay entrenamiento de redes ni cierre del objetivo general. La investigación del 7 de septiembre conservó esta instancia funcionando.

## Recambio observado después de la afinación

La copia coherente del **7 de septiembre a las 04:52:41 UTC**, fuente `03470e3`, contiene el paso **272.038**, equivalente a **113,349 días transcurridos**. Tiene 2.357.825.536 bytes y SHA256 `2ca3c81beb5b8facab639aa18abe6dc2f5210f15f17a9d662d0df9a0c26ece0a`. El analizador verificó checksum del snapshot, los 241 legados y sus digests, balance de población, genealogía, edades parentales y separaciones reproductivas. La copia y los 62 archivos de fuente usados conservaron sus hashes. [Captura](../artifacts/survival-20260907/observed/capture.json), [informe](../artifacts/survival-20260907/observed/report.json), [analizador](../artifacts/survival-20260907/observed/analyze.mjs) e [interpretación](../artifacts/survival-20260907/observed/interpretation.json).

| Medida | Resultado y alcance |
|---|---|
| Población | 16 iniciales + 256 nacimientos − 241 muertes = **31 vivos: 29 vecinos mortales y S/I**. Cero entradas del usuario. |
| Recambio | Fallecieron los catorce fundadores mortales. Viven generaciones **21–24**; la reconstrucción de intervalos de vida conserva al menos **diez mortales** y una media de **27,96**. |
| Mortalidad | Las 241 causas terminales son senescencia: **184** muertes al máximo genético y **57** anteriores, todas después del inicio de senescencia y no antes del **91,81%** de su edad máxima. Edad al morir **10,98–13,34 días**, mediana **12,63**. Son unidades del modelo, sin calibración biológica. |
| Estado corporal actual | Los 29 vecinos tienen vitalidad 1 y energía de al menos 0,7986. Las sondas puras encuentran comida, agua y techo alcanzables por tierra dentro de siete celdas; esto no reconstruye disponibilidad ni consumo anteriores. |
| Oportunidad reproductiva actual | Seis vecinos corporalmente aptos con oportunidad familiar y una pareja que cumple los requisitos salvo calendario: el snapshot no cae en una comprobación de nacimiento, que ocurre cada 120 pasos. La reserva final baja no demuestra por sí sola un cuello demográfico. |

**Causa terminal no equivale a ausencia de daño anterior.** Por el balance de salud de esta fuente, las 57 muertes antes del máximo requieren pérdidas acumuladas distintas de la senescencia. El límite inferior inferido por caso está entre 0,156 y 0,752 unidades de salud; no identifica mezcla, fechas ni decisiones responsables. Es una implicación matemática del balance, no una repetición causal de esas vidas. Los legados no registran una serie completa de lesiones y curación.

La [gráfica de población, generaciones y edad relativa de muerte](../artifacts/survival-20260907/observed/demography.png), también en [SVG](../artifacts/survival-20260907/observed/demography.svg), deriva exclusivamente del informe sellado. Su [script](../artifacts/survival-20260907/observed/plot.py) verifica el hash de entrada y excluye S/I de las tres vistas.

Este diagnóstico no ejecutó carga integral de Store ni validación completa del archivo tecnológico y regional. Tampoco repitió naturalmente los 113 días ni comparó semillas. El promedio entre comprobación de publicación y snapshot fue aproximadamente **5,57 pasos/s**; incluye pausas o variaciones no reconstruidas y no es un perfil de CPU/GPU. La evidencia favorece preservar este mundo y medir otros escenarios antes de cambiar envejecimiento, fertilidad o el selector. La neuroevolución continúa condicionada a esa afinación.

## Matriz V6 cerrada a veinticinco días

La fuente **`189791dad1a4ed2607387ee5d4a34add8916a0f2`** conserva la física publicada en `03470e3` y añade metadatos y cola del journal de crónica. Tres mundos normales, semillas **51926, 42 y 20260905**, completaron **60000 pasos cada uno**, sin entradas, regalos ni alteraciones biológicas. El manifiesto terminó en `completed`: tres salidas cero, reinicio exacto en **30000**, recarga final igual al World completo, fuente y ejecutores inalterados. Guardar cada 120 pasos conservó todos los hechos mediante la cola; el auditor externo registró cada paso y reconcilió el prefijo completo con SQLite. Esa cadencia experimental puede perder hasta 120 pasos todavía no confirmados si el proceso cae antes del commit; no es el guardado por paso del servicio. [Manifiesto](../artifacts/survival-20260907/matrix/manifest.json), [ejecutor](../artifacts/survival-20260907/matrix/harness/atlas-survival-experiment-v3.mts) y [wrapper](../artifacts/survival-20260907/matrix/harness/atlas-survival-matrix-v3.py).

| Semilla | Vecinos finales | Mínimo exacto | Media por intervalos | Nacimientos | Muertes | Antes de senescencia al final, incluidos inmaduros |
|---|---:|---:|---:|---:|---:|---:|
| 51926 | **30** | 10 | 1310841 / 60000 = **21,84735** | 50 | 34 | **27** |
| 42 | **18** | 14 | 1356637 / 60000 ≈ **22,610617** | 44 | 40 | **14** |
| 20260905 | **1** | 1 | 920589 / 60000 = **15,34315** | 20 | 33 | **0** |

S/I están excluidos: cada mundo tiene dos protegidos adicionales. Murieron los catorce fundadores mortales en cada semilla y todos los vecinos finales son descendientes. **20260905 ya no puede producir otra generación**: su único vecino es senescente y no quedan inmaduros. Bajo las reglas actuales, sin nuevos entrantes, terminará extinguiéndose la población mortal. En 51926 y 42 quedan posibles progenitores por edad, pero ese conteo no demuestra encuentro, coincidencia de ventanas reproductivas, recursos ni continuidad futura. Las últimas generaciones vivas son **4–8**, **4–7** y **4**, respectivamente. [Informe final y cohortes](../artifacts/survival-20260907/matrix/analysis/report.json); informes originales de [51926](../artifacts/survival-20260907/matrix/51926/report.json), [42](../artifacts/survival-20260907/matrix/42/report.json) y [20260905](../artifacts/survival-20260907/matrix/20260905/report.json).

Las **107 muertes** tienen causa terminal de senescencia, sin que eso excluya daño acumulado anterior. La presión registrada después de cada paso no contiene vecinos con hambre ≥0,8 ni energía ≤0,2; contiene **207, 255 y 0 actor-pasos** con sed ≥0,8. Un actor ya fallecido queda fuera del conteo de ese paso. Las muestras corporales y familiares cada 120 pasos son posteriores a las acciones y posibles costes de nacimiento: no reconstruyen condiciones previas ni identifican una causa exclusiva de falta de reproducción. El candidato experimental `292f17a` contrasta la barrera comunitaria en otra rama y otra matriz todavía pendiente; estos resultados de `189791d` no validan ese cambio ni su continuidad generacional.

La media de la tabla integra población en **[0,60000)**. El conteo del runner observa después de cada paso **1…60000**: sus numeradores son **1310857, 1356641 y 920576**, y la diferencia es población final menos inicial. Las medias de las 500 muestras cada 120 pasos son **21,908; 22,664; 15,348**; no sustituyen las medias exactas. Un segundo cálculo directo censó las **60001 fronteras enteras** de cada mundo y confirmó los totales y cada generación. El [analizador](../artifacts/survival-20260907/matrix/analysis/atlas-survival-final-analysis.mjs) pasó **24/24 controles**, incluidos rechazos y censura; la [comprobación aritmética](../artifacts/survival-20260907/matrix/analysis/independent-arithmetic.json) pasó **4/4**, con umbrales de madurez y senescencia. Ambos cálculos son del mismo agente GPT-6; no constituyen una revisión externa independiente.

La genealogía de **51926 hasta el paso 60000 coincide exactamente con la captura privada de 113 días en 66 identidades**, comparando ID, rol, generación, padres, genoma completo, nacimiento, muerte y causa. Se excluyeron **206 personas aún no nacidas** y se censuraron **30 muertes posteriores** de personas ya nacidas al corte. Nacer o morir en 60000 pertenece a ese corte posterior al paso. No existe un World histórico completo guardado para esa fecha y no se compararon fisiología, decisiones ni posiciones retrospectivas. La igualdad genealógica no acredita igualdad de todo el mundo ni repite los 113 días.

El análisis abrió solamente bases cerradas en modo de lectura, volvió a reconciliar toda la crónica con SQLite y conservó hashes de bases, informes, checkpoints y fuentes. La recarga integral y el reinicio exacto son evidencia de los informes sellados del runner; no se repitió aquí todo el validador tecnológico. El runner no había sellado el archivo final `world.sqlite`: el analizador creó su sello antes/después y contrastó snapshot, legados, contadores y diario. El informe tiene SHA256 **`16d9fac0ea4e277a9ad6fdd1e6c08fd2cac49dce5995c5a3de773a4466fc58fe`**. El [inventario del paquete](../artifacts/survival-20260907/matrix/bundle.json) y sus [hashes](../artifacts/survival-20260907/matrix/SHA256SUMS) conservan informes y scripts sin copiar bases, diarios crudos, sesiones ni logs de procesos; la repetición del análisis completo necesita los insumos privados conservados aparte. La [curva de población y etapas](../artifacts/survival-20260907/baseline-population.png) representa las transiciones exactas del informe, sin interpolarlas.

## Confianza entre comunidades: contraste local

El candidato **`292f17a54420a2d5ffde7111bd7e1b32f54dfea4`**, todavía sin publicar, permite preparar y tener descendencia a vecinos afiliados a comunidades distintas cuando cumplen la confianza mutua y las demás condiciones existentes. Ambos conservan su grupo. Solo retira la igualdad obligatoria de etiqueta comunitaria en intención y nacimiento; no cambia cuerpo, edad, distancia, calendario, recursos ni costes. La cultura inicial del descendiente sigue promediando las prácticas parentales fuera del ADN, y su afiliación sigue siendo la del primer progenitor seleccionado. No se ha medido el posible sesgo de ese orden ni diversidad genética; la regla anterior tampoco incluía un filtro de parentesco.

La copia natural de **20260905 en 24000** contiene dos vecinos en la misma celda con confianza mutua 1 y grupos distintos. Uno debe beber antes de cumplir el umbral de sed; no basta con cambiar la etiqueta para producir inmediatamente un nacimiento. El contraste **`4a05bb5` → `292f17a`** parte del mismo World decodificado y ejecuta **600 pasos por rama**, sin entradas, guardando cada 120 y reiniciando en 24360. El control registra **cero nacimientos y una muerte**; el candidato, **un nacimiento en 24120 y una muerte**. La pareja se hidrata en 24025, empieza a cosechar en 24038 y completa cuatro cosechas pagadas de 0.06. Al nacer, cada progenitor pierde 0.08 de alimento y 0.08 de energía, además del metabolismo ordinario; la cría recibe las 0.10 unidades ya previstas por la ley. [Comparación y trazabilidad](../artifacts/survival-20260907/family/causal/comparison.json).

La hidratación se reconstruye mediante el balance de sed y se contrasta con el contador material humano en 599 de 600 pasos; el paso con una muerte queda explícitamente fuera de esa conciliación agregada. No identifica una fuente individual. Los contadores `pairReadyTicks`, `pairFamilyTicks` y `actions` suman persona-pasos de dos vecinos, no duración única de la pareja. Dos helpers externos se sellaron al revisar y coinciden con el ejecutor previo, pero sus hashes no se registraron durante el contraste original. Los productos, el runner principal y el checkpoint sí conservaron sus hashes. [Precisiones de alcance](../artifacts/survival-20260907/family/causal/scope-notes.json).

La revisión independiente comprobó **1200 trazas y 542 hechos nuevos contra SQLite**, prefijos completos, proximidad, costes y conservación de las fuentes. Otros **46/46 controles** verificaron herencia exacta, confianza, recursos, edad, calendario, persistencia, recuperación y archivo del progenitor de otro grupo. El cierre conjunto de `292f17a` pasó **607/607 Node sin omisiones, 18/18 navegador compilado, typecheck, build y smoke**, además de los cinco controles Python. [Revisión mecánica](../artifacts/survival-20260907/family/review/mechanics.json), [revisión causal](../artifacts/survival-20260907/family/review/causal.json) y [validación conjunta](../artifacts/refinement-day22/survival-trusted-family-release.json).

Este contraste identifica una barrera local real y su efecto en ese nacimiento; **no acredita todavía estabilidad poblacional**. La matriz separada de tres semillas desde cero está en evaluación. Conserva el ejecutor V3 congelado para poder comparar: `familyOpportunityActors` consulta la regla de la fuente ejecutada, pero `partnerFunnel.sameCommunity` y `postStepBirthOrderedPairs` describen solamente el subembudo anterior de comunidad igual. En el candidato pueden omitir parejas cruzadas y no deben presentarse como su gate reproductivo completo.

## Integridad del diagnóstico y coste del archivo

El candidato conjunto **`4a05bb5a06d27fa6441c243df990500d337c67cb`**, todavía sin publicar, conserva la física de `03470e3` y añade el journal completo de crónica, validación incremental del archivo y herramientas reproducibles de supervivencia. Pasó **606/606 Node, cero omisiones, 18/18 navegador compilado, typecheck, build y smoke completo**, incluidos recuperación tras `SIGKILL`, sesiones y revocación. Sus fuentes y compilados conservaron los hashes durante la validación. Los cinco controles Python del ejecutor también pasaron. [Cierre conjunto](../artifacts/refinement-day22/survival-complete-release.json) y [controles del port al repositorio](../artifacts/survival-20260907/harness/repository-port.json). No se reemplazó el build ni la base del servicio privado.

La crónica visible continúa limitada a 120 hechos, pero la cola pendiente conserva todos antes del commit. Un escenario físico válido de **155 hechos en un paso** reproducía pérdida de 35 en el lector anterior; el journal conserva los 155 y detecta cambios en el archivo. La revisión independiente encontró y cerró dos defectos del candidato inicial: actores en arrays dispersos podían serializarse como `null`, y retirar el journal de un checkpoint anterior permitía reclasificar como desconocido un intervalo cubierto con un hueco. Los negativos corregidos rechazan antes de confirmar o crear el destino de recuperación; la adopción auténtica de historia antigua y el truncado exclusivo de futuro siguen pasando. [Revisión independiente](../artifacts/survival-20260907/chronicle/independent-review.json) y [controles del producto](../artifacts/survival-20260907/chronicle/product-validation.json).

La primera integración completa pasó 582/591 pruebas: nueve fixtures antiguos incrementaban contadores sin registrar el hecho, arrastraban el campo moderno a una base sintética V1 o esperaban pendientes antes del ack de guardado. Se conservaron las aserciones físicas y transaccionales y se corrigieron esos montajes; no se retiraron validaciones del producto. El cierre de 606 pruebas incluye después ocho controles del auditor y siete de carga incremental. [Fallo conservado](../artifacts/refinement-day22/survival-journal-release-node.log), [fixtures de archivo](../artifacts/survival-20260907/chronicle/fixtures-validation.json) y [cuarenta controles del motor](../artifacts/survival-20260907/chronicle/fixtures-focused.tap).

El ejecutor original v3 y su port durable conservan la observación fuera del estado físico. Tres semillas × 360 pasos produjeron mundo final, crónica y métricas exactamente iguales guardando cada uno y cada 120 pasos, con reinicio exacto. Una continuación de checkpoint 120→360 también coincide. El port al repositorio repitió 240 pasos con resultado idéntico. Son controles cortos de persistencia y observador, separados de la matriz larga; no acreditan por sí solos viabilidad. [Validación v3](../artifacts/survival-20260907/harness/validation.json) y [revisión independiente](../artifacts/survival-20260907/harness/independent-review.json). Los checkpoints disparados por riesgo preceden hasta 120 pasos a la observación, según su posición respecto del guardado; no son fotografías del instante causal.

La optimización de `technology-archive.ts` extiende un prefijo ya validado solamente mientras conserva la evidencia de la misma base; copia su bitmap antes de ampliarlo, invalida ante cambios y mantiene el recorrido completo cuando hay inspector. La comparación independiente `03470e3` → `aa5700f` —el mismo parche sobre la base documental— cargó completamente la copia observada de 113 días en ambos procesos: **World exactamente igual**, con 16073 recetas y 473209 recibos. El hash de su serialización V8 coincide: `dc8be6266cf6d279c9267b3fd8f4756dcf76527e4ae3ecda91e43149430a1b0d`.

| Medida de carga con instrumentación | Base | Prefijo incremental |
|---|---:|---:|
| Decodificaciones JSON | 11143174 | **8048825** |
| Decodificaciones de definiciones | 9154374 | **6060025** |
| Tiempo de una ejecución | 448,04 s | 428,11 s |
| Pico RSS | 272,64 MB | 281,84 MB |

Se reduce trabajo repetido, sin atribuir una mejora estable de tiempo ni ahorro de RAM: hay una sola observación por versión, caché del sistema operativo, instrumentación y host compartido. Pasaron 104 controles focales y tres controles adversos independientes por versión, incluyendo corrupción con digest recalculado, invalidación externa y aislamiento WAL. La copia sellada y las fuentes conservaron sus hashes. Esta carga integral complementa el diagnóstico demográfico anterior, pero no reproduce históricamente todo el mundo ni mide GPU. [Informe y límites](../artifacts/survival-20260907/archive-performance/review.json).

Una segunda revisión comparó `189791d` → `4a05bb5` durante **1200 pasos desde el checkpoint natural 24000**, con clonación por paso, diez commits y reinicio en 24600, sin órdenes. Los **trece estados completos comparados son exactamente iguales**, incluyendo cargas por Store y estado final; se conservaron fuentes y checkpoint. El tiempo total fue 150,02 → 149,71 s: no demuestra una aceleración general. Las decodificaciones bajaron 3371124 → 3231199 en ese conjunto, mientras las correspondientes al motor y a los guardados permanecieron iguales. [Paridad de continuación y límites](../artifacts/survival-20260907/archive-performance/step-comparison.json).

## Afinación tras el colapso del mundo observado

Por indicación de Steven, se suspendió inicialmente la publicación V6 y la incorporación de funciones para investigar supervivencia, construcción y legibilidad. El candidato conjunto `9b40f4d` había pasado **517/517 Node, 18/18 navegador compilado, typecheck, build y smoke**; esos gates no probaron estabilidad demográfica. El [manifiesto](../artifacts/release-v6.json) permanece conservado. El servicio continuó en `7d8777c` durante el diagnóstico y su mundo se archivó al publicar la versión de grabación indicada arriba. No se reinició ni modificó la evidencia del incidente para ocultarlo.

La captura coherente de las **03:20:10 UTC del 6 de septiembre**, semilla `51926`, corresponde al paso **53.004**, día visible **23** y **22,085 días transcurridos**. Se validó con el Store de la fuente publicada, dentro de una transacción de lectura declarada al verificador; el hash de la copia quedó idéntico. Hay 10.370 eventos correlativos completos, un evento técnico de reinicio separado, 32 legados, 979 definiciones y 3.914 recibos tecnológicos. **No hubo órdenes ni gestos de usuario.** [Informe agregado](../artifacts/refinement-day22/report.json), [serie demográfica sin nombres](../artifacts/refinement-day22/demographic-events.json) y [analizador reproducible](../artifacts/refinement-day22/analyze.mjs).

| Resultado observado | Evidencia |
|---|---|
| Balance demográfico | 16 iniciales + 18 nacimientos − 32 muertes = **2 vivos**. Solo quedan S e I, protegidos y con salud 0,05. |
| Inicio del colapso | 14 muertes por deshidratación entre los pasos 13.045 y 15.039, días 6 y 7; una muerte por exposición en 16.734. Trece muertes por sed ocurrieron dentro del intervalo sin lluvia 10.200–15.000. |
| Pérdida del recambio | Último nacimiento en 13.200, día 6. Las 17 muertes posteriores por senescencia terminaron en 41.241, día 18. Ningún individuo de generación 2 dejó descendencia registrada. |
| Persistencia del problema | 11.763 pasos, aproximadamente 4,9 días, con solo las identidades protegidas. Su permanencia no acredita autonomía demográfica. |
| Construcción | 102 estructuras en la unión de regiones conocidas: tres iniciales y 99 construidas; 20 activas y 82 archivadas, dos rotas. Solo una no tiene beneficio histórico registrado. El contador de beneficio no mide ocupación, visitas ni personas distintas. |
| Producción tras el colapso | Se crearon al menos diez estructuras en los días 19–22, después de morir el último habitante mortal. La necesidad marginal de nuevas obras requiere revisión. |
| Reservas e intercambio | El archivo registra 91,20 unidades de lluvia recogida, 0,694 de alimento almacenado y **cero alimento retirado de graneros**. Hay 2.794 acciones de cooperación y 2.617 enseñanzas registradas; estos acumulados no garantizan satisfacción de necesidades. |

La [gráfica de población, causas y construcción](../artifacts/refinement-day22/population-diagnosis.png), disponible también en [SVG](../artifacts/refinement-day22/population-diagnosis.svg), reconstruye hechos archivados; no es un contrafactual causal. La ventana `history` de 96 muestras solo cubre los pasos 47.280–52.980, aproximadamente 2,4 días, y ya había perdido el inicio del colapso. Los stocks finales no permiten deducir cuánta agua podía alcanzar un habitante cuando murió. Las regiones archivadas tienen relojes diferentes; su suma tampoco es un inventario global simultáneo. Los legados no conservan hambre, sed, acción, reservas ni daño acumulado de cada paso; ese detalle se reconstruyó después mediante repetición natural, sin modificar la captura.

La repetición de la fuente publicada, semilla normal `51926` y cero órdenes, reprodujo exactamente los **32 intervalos de vida, generaciones y causas de muerte** archivados. Esta [comparación](../artifacts/refinement-day22/survival-forensic-replay-match.json) no afirma igualdad de sesiones ni de todos los campos operativos. Durante las primeras muertes, la sed llegó a uno mientras los actores cooperaban o descansaban en una zona sin reserva percibida: el selector eliminaba la opción de beber sin elevar el motivo de buscar agua.

El cambio aislado V5 **`f2a0691`** conserva ese motivo mediante la exploración local existente, con desplazamiento pagado y sin conocer fuentes remotas. Desde la misma copia natural del paso 10.800 hasta 17.040, con la misma sequía y la lluvia regresando en 15.000, el resultado pasa de **19 vivos y 15 muertes a 32 vivos y ninguna muerte**. No se añadieron agua, personas ni órdenes. En ese cierre hay cero parejas locales corporalmente aptas en el control y nueve con el cambio; son estados puntuales, no un historial completo de oportunidades reproductivas. [Contrafactual](../artifacts/refinement-day22/survival-causal-check.json) y [continuación corporal y familiar](../artifacts/refinement-day22/survival-fertility-followthrough.json).

La [matriz aislada de búsqueda de agua](../artifacts/refinement-day22/survival-matrix.json) completó seis corridas de **60.000 pasos, veinticinco días**, con salida cero, reinicio exacto en 30.000 y carga final igual. Todas empiezan normalmente, sin intervenciones; aún no incluyen la afinación constructiva, el bosque ni el agua transportada V6.

| Semilla | Vecinos vivos: publicado → búsqueda corregida | Deshidrataciones: publicado → corregido | Límite observado |
|---|---:|---:|---|
| 51926 | 0 → **26** | 14 → **0** | Vecinos finales de generaciones 4–9; 46 nacimientos. |
| 42 | 0 → **0** | 5 → **0** | Sigue extinguiéndose: once muertes por exposición, una por hambre y 31 por senescencia en la versión corregida. |
| 20260905 | 0 → **30** | 13 → **0** | Vecinos finales de generaciones 3–8; 58 nacimientos. |

Las dos identidades protegidas se excluyen de esa tabla. La mejora hídrica no basta para afirmar supervivencia en todas las semillas. Las medias corporales del observador también excluyen S/I; cuando no hay vecinos, sus ceros almacenados significan ausencia de observaciones, no cuerpos sanos. La energía nominal de movimiento es tarifa por desplazamientos, no un balance corporal completo. Se conservaron el [manifiesto](../artifacts/refinement-day22/survival-manifest.json), el [ejecutor](../artifacts/refinement-day22/survival-experiment.mts) y los seis informes originales con sus hashes. La revisión independiente pasó cuatro controles; el cambio V5 pasó 447 pruebas Node, typecheck y build. Al integrarlo con V6 se reprodujo y corrigió un empate que hacía explorar aun llevando agua bebible; el [control negativo](../artifacts/refinement-day22/portable-before.tap) falló como se esperaba y las [38 pruebas focales](../artifacts/refinement-day22/integration-focused.tap) posteriores pasaron.

La comparación constructiva siguiente fija **`03fb91a` → `6d803c5`**, ahora con bosque y transporte de agua V6 en ambos lados. Sólo cambian la admisión por necesidad material local de una obra y la valoración de reparaciones útiles, junto con su conexión al selector. Completó seis ejecuciones normales de 60.000 pasos, reinicio exacto en 30.000, carga final idéntica y cero órdenes. El clima observado coincide en cada par. [Comparación](../artifacts/refinement-day22/construction-comparison/comparison.json) y [validación independiente](../artifacts/refinement-day22/construction-comparison/validation.json).

| Semilla | Vecinos vivos: control → ajuste | Nacimientos | Obras completadas | Reparaciones |
|---|---:|---:|---:|---:|
| 51926 | 21 → **6** | 43 → 27 | 100 → 58 | 31 → 36 |
| 42 | 30 → **30** | 62 → 59 | 113 → 41 | 25 → 64 |
| 20260905 | 26 → **4** | 52 → 32 | 93 → 63 | 20 → 45 |

Las obras y reparaciones incluyen acciones de S/I; la población de vecinos los excluye. No se acredita una mejora demográfica general: dos semillas terminan con menos vecinos, nacimientos y salud media. La reducción constructiva también depende de menor tiempo de vida acumulado y de menos obras de las identidades protegidas. El informe conserva tasas por vecino-día, cohortes y controles de recambio; los estados familiares finales son instantáneas. **Faltan 36 eventos de crónica en el tratado 51926**; los contadores constructivos sí reconcilian y la observación demográfica por paso coincide con el integral independiente de cohortes. El análisis posterior localizó dos intervalos entre guardados experimentales de 120 pasos: generaron 135 y 141 eventos y conservaron solo los últimos 120 de cada intervalo. No fue un burst de más de 120 dentro de un paso en esa corrida. No se atribuyen contenido ni causas a los eventos ausentes. [Control del ejecutor y límites](../artifacts/survival-20260907/chronicle/runner-v2-validation.json).

La revisión corporal posterior reprodujo decisiones que impedían aprovechar recursos disponibles: descanso durante hambre extrema, aun con comida bajo el actor, y permanencia bajo lluvia mientras había un techo funcional alcanzable. El candidato de alimentación `c351a8a` conserva las leyes de daño y consume por la acción física existente. El candidato de protección `287fd411` usa rutas percibidas y trabajo pagado: en una continuación emparejada desde el paso 19.800, un sujeto del control muere por exposición en 20.282; el candidato llega y repara el techo y continúa vivo en 20.520, con menos daño por lluvia. [Evidencia causal](../artifacts/refinement-day22/exposure-causal-evidence.json). No es una matriz poblacional ni aceptación aislada del candidato: la revisión independiente encontró después que un actor con hambre extrema podía permanecer bajo cubierta sin buscar alimento. Se corrigió la búsqueda y la adquisición local viable antes de integrar la fuente `03470e3`; el cierre conjunto está en [la validación para grabación](../artifacts/refinement-day22/contest-release.json).

La revisión visual del build publicado V5 usó dos clientes, **1440×900 y 390×844**, sin órdenes, errores JavaScript ni cambio de simulación; sus sesiones propias se cerraron. Las capturas de navegador son posteriores, pasos 56.390–56.460, día 24, y se distinguen de la copia física anterior. Se comprobó que las copas ocultan edificios y que el inspector móvil muestra primero el agua del suelo, dejando las reservas de la cisterna bajo el pliegue. La unión física contiene 1.211 árboles sin copa pero con madera, frente a solo cuatro tocones de madera cero: la representación repetitiva de ramas no permite inferir tala. [Vista de estructuras](../artifacts/refinement-day22/before-desktop-structures.png), [ramaje](../artifacts/refinement-day22/before-desktop-bareStanding.png), [inspector móvil](../artifacts/refinement-day22/before-mobile-structure-inspector.png) y [métricas visuales](../artifacts/refinement-day22/before-physical-metrics.json).

Fable 5.1 aportó una crítica textual mediante la ruta disponible `claude/fable`. La [adjudicación GPT-6](../artifacts/refinement-day22/before-fable-critique.json) conserva y rechaza sus inferencias incorrectas sobre depósitos vacíos, número de sprites y altura del ramaje. No se atribuye acceso a Mythos, ni se presenta esa crítica como verificación del producto corregido.

La afinación visual **`ed1f248` / `d3a899a`** se comparó después sobre la misma copia inmóvil del paso 53.004: [inspector móvil anterior](../artifacts/refinement-day22/visual-comparison/before-mobile-inspector.png) y [corregido](../artifacts/refinement-day22/visual-comparison/after-mobile-inspector.png), [ramaje anterior](../artifacts/refinement-day22/visual-comparison/before-desktop-bareStanding.png) y [corregido](../artifacts/refinement-day22/visual-comparison/after-desktop-bareStanding.png). El depósito aparece primero, el beneficio acumulado se distingue de ocupación y la selección revela localmente la instalación entre las copas. Las ramas conservan madera y estado; el cambio visual no reduce la densidad física. Diecisiete pruebas focales y typecheck pasaron, con cero órdenes y estado intacto; el [manifiesto](../artifacts/refinement-day22/visual-comparison/validation.json) distingue esas parejas de las capturas anteriores del servicio. La revisión conjunta y publicación posterior corresponden a `03470e3`.

## Base biológica de las pruebas largas

Cierre de código **`6d0e53b`**, con interfaz de cosecha y reserva `a89353e`. Es la base de los experimentos largos y del mundo que después se actualizó. Integra cosecha física, preparación con pareja conocida y apta, protección de reserva con excepción por hambre urgente y acercamiento mediante percepción local y confianza mutua. Las condiciones y costes están en [REGLAS](REGLAS.md#herencia-práctica-y-descendencia).

| Comprobación | Resultado y alcance |
|---|---|
| Tipos | `npm run typecheck` aprobado sobre el cierre corregido. |
| Pruebas Node | **269/269**, cero fallos, cancelaciones y omisiones, **138,800 s**. [Log final](../artifacts/node-v5-provision-final.log). |
| Navegador | **14/14 Playwright**, cero fallos y omisiones, **55,9 s**, sobre cliente y backend compilados: escritorio, móvil emulado, acceso, reconexión, órdenes, fauna, genealogía, cosecha, procedimientos y legado. [Log](../artifacts/e2e-v5-provision.log). |
| Compilación aislada | Cliente y servidor en `/tmp/atlas-v5-release`: **31 archivos, 559918 bytes**, de `6d0e53b`. SHA256 del listado ordenado de hashes y rutas: `933f11c77633d78965d3260c9f975f80bcdbecfd8af2b7406d13ebffffd691e8`. Revalidado sin cambios después de E2E. [Manifiesto](../artifacts/build-v5-provision.json). |
| Smoke aislado | Entrypoint compilado, CLI de credencial, HTTP privado, avance autónomo, reinicio tras `SIGKILL`, sesión persistida, revocación y salida ordenada: todos verdaderos. [Resultado del cierre biológico](../artifacts/smoke-v5-provision.json). |

Para E2E se copió temporalmente la suite, sustituyendo solo las rutas de importación por módulos compilados; la lógica y las fuentes del repositorio permanecieron intactas. La cosecha comprobó progreso sin aumento anticipado de reserva, débito real de **0,01** para llenar **0,24 → 0,25**, ausencia de alivio directo del hambre y retorno a autonomía tras una tarea. Node y navegador coincidieron con el experimento largo: sus duraciones no son comparaciones de rendimiento del servidor.

La revisión independiente cerró tres defectos reproducidos: reutilización de ID al retroceder el contador de nacimientos, órdenes de investigar/fabricar omitidas de la lista admitida y un parentesco cuya fecha de nacimiento era posterior a la muerte del progenitor. La comprobación focal final pasó **17/17** pruebas de linaje y persistencia. Una sonda sobre SQLite temporal verificó rollback después de insertar un legado y antes del snapshot, reintento sin pérdida de la cola, lectura de identidad según fecha y recuperación anterior en copia sin modificar el origen.

## Tres días con commit en cada paso

[soak-v5-provision.json](../artifacts/soak-v5-provision.json): semilla **51926**, **7200 pasos**, tres días del modelo, sin navegador ni órdenes. El motor clona un borrador y confirma SQLite en cada paso. Duración **279,228 s**, CPU **252,328 s**, cero fallos; reinicio y copia final iguales al mundo observado. El [registro de ejecución](../artifacts/soak-v5-provision.execution.json) confirma **salida 0**.

| Medida | Resultado |
|---|---|
| Paso completo con commit | p50 **29,245 ms**, p95 **77,545 ms**, máximo **529,650 ms** |
| Memoria y datos | RSS máximo **392,926 MiB**; snapshot máximo **2743036 bytes**; vista máxima **820579 bytes**; base final **41648128 bytes** |
| Población y sociedad | **29 vivos, trece nacimientos, cero muertes humanas**, tres comunidades, 24 de 29 con otros habitantes a siete celdas; 600 cooperaciones: 504 enseñanzas, veinte trueques y 76 ayudas de construcción |
| Recursos recogidos | 10,6865 unidades de alimento, 388,9943 de madera y 235 de piedra del modelo |
| Fauna | 386 nacimientos, 103 muertes, 73 depredaciones, cinco cazas humanas; 373 animales activos al final, máximo observado 410 |
| Consumo animal | 183,1482 unidades de agua y 202,2595 de biomasa del modelo |
| Construcción | Dieciocho ensayos, ocho planos nuevos aceptados, diecinueve edificios de diseños nuevos, 27 estructuras activas; 2,2245 unidades de lluvia captada |
| Tecnología | 188 intentos, 78 fallos, noventa recetas, generación tecnológica máxima diecinueve, 35 productos actuales |
| Uso material | 181 usos de herramientas, utilidad observada 30,4491, 58 reutilizaciones de productos en recibos retenidos, error de masa tecnológica **0** |
| Territorio | 79 regiones descubiertas, 26 asentamientos, máximo 34 regiones y 8704 celdas activas; 128 regiones y 290 revisiones archivadas |

No hubo conflictos, cultivo, reparaciones ni retiros de granero; sí 0,02125 unidades depositadas. Esta trayectoria llegó a segunda generación humana sin muertes; no prueba todavía recambio de vidas ni expulsión de identidades del caché.

La ventana de organización **3782–7200** es incompleta por inventarios iniciales no observados: balance sin verificar, **cero componentes mantenidas acreditadas**, frontera no modelada. El error de masa global igual a cero no reconstruye esos inventarios ni permite sustituir evidencia desconocida por éxito.

Los 28 archivos de aplicación identificados en el artefacto coinciden con el cierre corregido y el experimento largo; se conserva además el hash del script de soak. No mide navegador, doce clientes, máximo de fauna permitido ni varios días reales. El máximo de paso tampoco permite prometer 100 ms constantes. El [soak anterior](../artifacts/soak-v5.json) pertenece a otras reglas de preparación y no se presenta como medición de la versión activa.

## Quince y veinticinco días: continuidad y límites materiales

La observación extendida [evolution-v5-extended.json](../artifacts/evolution-v5-extended.json) completó dos réplicas secuenciales hasta **60000 pasos**, veinticinco días del modelo por semilla, del **21:09:33 al 21:21:36 UTC**. Su [registro de ejecución](../artifacts/evolution-v5-extended.execution.json) confirma **salida 0**. Los **32 hashes de fuentes** coinciden al inicio y al final y con el código **`6d0e53b`**. No hubo gestos, nacimientos forzados, recargas ni cambio de semilla.

Usó mundo mutable, **SQLite cada 120 pasos y muestras cada 1200**: 501 guardados por réplica. Veinticinco días equivalen a cien minutos del modelo, no a veinticinco días reales. La cadencia difiere del servicio, que prepara y confirma cada paso; esta prueba no mide rendimiento de producción ni latencia de commit por paso.

| Resultado a veinticinco días | Semilla 51926 | Semilla 20260905 |
|---|---:|---:|
| Vecinos vivos / población total | **30 / 32** | **13 / 15** |
| Nacimientos / muertes | **51 / 35** | **48 / 49** |
| Vecinos fundadores vivos | **0** | **0** |
| Mayor generación humana observada y viva al cierre | **8** | **8** |
| Primer paso de extinción vecinal | Ninguno | Ninguno |
| Causas de muerte | 33 senescencia, 1 deshidratación, 1 exposición | 30 senescencia, **15 deshidratación**, 4 exposición |
| Recetas / generación tecnológica máxima | **256 / 23** | **256 / 29** |
| Usos de herramientas / beneficio observado del modelo | 1019 / 194,7622 | 340 / 19,3427 |
| Error de masa tecnológica | **0** | **0** |
| Identidades fallecidas archivadas / fuera del caché | **35 / 1** | **49 / 8** |
| Reinicio real en 30000 / carga final / copia iguales | Sí / sí / sí | Sí / sí / sí |

Los vecinos finales pertenecen a generaciones nuevas después de morir todos los fundadores mortales; S e I mantienen su protección externa. Se observa reemplazo generacional dentro de ambas trayectorias, con consecuencias ambientales: **quince muertes por deshidratación en la segunda semilla**. La continuidad observada no elimina esa presión hídrica ni acredita supervivencia indefinida, selección natural aislada o transmisión completa de oficios. Ambos catálogos alcanzaron 256 recetas y ese límite detiene nuevas propuestas.

A diferencia de la observación de quince días, la extensión sí dejó **identidades persistidas fuera del caché**. Se comprobaron los archivos y sus hashes en la copia, con igualdad de mundo al reiniciar, cargar y copiar. El observador acumulado no perdió recibos; sigue siendo instrumentación experimental, distinta del búfer reciente del servicio. Las bases temporales se retiraron después de verificarlas. No se probó caída entre commits de 120 pasos.

Las ventanas de organización a veinticinco días son **26210–60000** y **18217–60000**. La primera permanece incompleta por inventario inicial no observado; la segunda tiene balance verificado. **Ninguna acredita componentes mantenidas.** Un balance de masa global exacto, una ventana equilibrada y una red que repone sus condiciones de funcionamiento son resultados diferentes. La frontera permanece sin modelar y `autopoiesisEstablished` es falso.

La comparación necesaria para evaluar la corrección alimentaria conserva semillas, quince días y ausencia de rescates:

| Resultado a quince días, anterior → corregido | Semilla 51926 | Semilla 20260905 |
|---|---:|---:|
| Vecinos vivos al final | **0 → 11** | **0 → 21** |
| Nacimientos / muertes | 2 / 16 → 23 / 26 | 0 / 14 → 35 / 28 |
| Mayor generación humana observada | 1 → 5 | 0 → 5 |
| Primer paso sin vecinos | 30988 → ninguno | 27227 → ninguno |

La [base anterior](../artifacts/evolution-v5.json) conserva 31 hashes iguales entre inicio y final. La [observación corregida de quince días](../artifacts/evolution-v5-provision.json), del 20:49:17 al 20:58:56 UTC, conserva 32 hashes y comprobó reapertura en 18000, carga final y copia. Sus legados cabían íntegros en el caché y sus dos ventanas materiales eran incompletas. El cambio conjunto de preparación, reserva y acercamiento respalda la mejora observada; no separa la contribución de cada mecanismo. La base anterior tuvo una componente histórica mantenida en una réplica que terminó sin vecinos: ese indicador no sustituye continuidad demográfica ni conocimiento disponible al final.

**La anomalía del primer experimento corregido de quince días permanece abierta:** su JSON figura `completed`, con ambos pasos finales y comprobantes de reinicio y copia, pero el ejecutor informó **143**, de causa indeterminada. El [registro original](../artifacts/evolution-v5-provision.execution.json) conserva la discrepancia; no se atribuye salida limpia a aquel proceso. La salida **0** corresponde exclusivamente al nuevo experimento de veinticinco días.

## Interfaz y rendimiento gráfico

Escena equivalente: **1440 × 900, DPR 1, 4928 celdas, veinte habitantes, mil animales en movimiento, doce estructuras y cien cuadros medidos**. Comparación [anterior](../artifacts/render-v5-before-default-moving.json) → [V5](../artifacts/render-v5-after-default-moving.json):

| Medida | Anterior | V5 |
|---|---:|---:|
| FPS efectivos | 56,07 | 56,86 |
| CPU de dibujo media | 13,217 ms | 13,143 ms |
| CPU de dibujo p95 | 20,2 ms | 18,4 ms |
| Caché gráfica final | 5439488 bytes | 5373952 bytes |

Chromium identificó **SwiftShader**, con alternativa Canvas 2D; no verificó GPU física. Las mediciones pertenecen al renderer sintético y no garantizan 60 FPS de toda la aplicación. Las GPU del servidor no ejecutan la simulación.

Capturas locales del cierre `6d0e53b`: [escritorio](../artifacts/desktop-fullscreen-v5.png), [móvil emulado](../artifacts/mobile-fullscreen-v5.png), [cosecha](../artifacts/forage-before-v5.png), [reserva recibida](../artifacts/forage-after-v5.png), [procedimientos](../artifacts/procedures-v5.png), [legado](../artifacts/legacy-v5.png), [día](../artifacts/daylight-v5.png) y [noche con lluvia](../artifacts/night-rain-v5.png). Se inspeccionaron seis capturas del cierre y sus hashes están en el manifiesto del build. Son pruebas locales, distintas de las capturas privadas de la sección siguiente y de la interfaz candidata nueva. La comparación gráfica anterior no se repitió sobre la cosecha.

## Servicio privado V5 y archivo V4

**V5 se activó el 5 de septiembre a las 21:08:00 UTC**, en **https://172.26.0.4:3443**, con la misma credencial existente verificada. Se inició un mundo nuevo autorizado y se conservaron íntegros el mundo y el build V4 en un directorio privado de corte. El mundo anterior estaba en el paso **58807**, con dieciocho habitantes y dos comunidades. Se verificaron los bytes del build archivado y del instalado. [Registro de activación](../artifacts/cutover-v5.json).

La comprobación de Chromium a las **21:08:14 UTC** recibió protocolo **5** y avance **126 → 136**: dieciséis habitantes, todos con otro a siete celdas, dos comunidades de tres y cinco miembros, diecinueve animales visibles y 84 animales en regiones activas. Todavía no había nacimientos ni cooperación en ese comienzo. Pantalla completa **1440 × 900** desde **0,0**, acceso anónimo **401**, contraseña existente válida, inspección de fauna y **cero errores JavaScript**. El [JSON original del comienzo](../artifacts/live-preview-v5.json) permanece intacto; no se sustituye por datos posteriores.

El [seguimiento de las 21:21:44 UTC](../artifacts/live-preview-v5-followup.json) registró **8170 → 8197**, **31 habitantes**, tres comunidades, acceso anónimo **401**, la misma contraseña válida, **cero gestos y cero errores JavaScript**. Verificó el hash sin cambios del informe original. Las rutas de [mundo](../artifacts/live-world-v5.png), [fauna](../artifacts/live-fauna-v5.png), [comunidades](../artifacts/live-communities-v5.png) y [rendimiento](../artifacts/live-performance-v5.png) contienen ahora capturas de este seguimiento; sus hashes y procedencia están en el informe nuevo.

La inspección registró una franja vacía mientras la cámara esperaba una región: cobertura recibida **76,36% → 100%** en **973 ms**, con las 1785 celdas pedidas presentes también en vistas posteriores. [Espera](../artifacts/live-viewport-pending-v5.png) y [cámara estabilizada](../artifacts/live-viewport-settled-v5.png) pertenecen a esa observación. Fue un hueco transitorio de respuesta en el recorrido inspeccionado; no se modificaron fuentes para corregirlo ni se acredita ausencia del fenómeno en todos los recorridos. Estos son sondeos puntuales del servicio, no varios días reales de operación.

**No fue una migración exitosa del estado V4.** A las 20:28 UTC, una copia SQLite coherente del mundo anterior pasó `quick_check` y verificación de digests, pero tanto su snapshot **36207** como el anterior **36206** contenían **12,8565 unidades de madera** frente a una cota de doce. V5 lo rechazó antes de migrar y el lector del build V4 también rechazó esa copia. Recuperar aquel punto anterior no resuelve el defecto; conservar un archivo íntegro no lo vuelve recargable. La activación conserva materia e historia archivadas sin aplicar un recorte silencioso para validar. [Informe saneado de compatibilidad](../artifacts/migration-v5.json).

Servidor y TLS usan sesiones propias `carta-isa-world` y `carta-isa-https`; su salud fue verificada tras la activación. Cerrar la terminal no las cierra; no se ha acreditado reinicio automático del contenedor. Credenciales, bases y copias permanecen fuera del repositorio y de los prompts externos. El mundo V3 previo también permanece archivado según el [corte V4](../artifacts/cutover-v4.json).

## Archivo, ecología e interfaz verificados

El código de esta publicación anterior fue **`bf6431b`**. El [manifiesto de release](../artifacts/release-next.json) conserva el mismo commit al inicio y final, **53 fuentes de aplicación y 37 archivos compilados, 648569 bytes**, idénticos a `c7796ec`. Solo cambió un fixture E2E; no cambió la aplicación. Integra servidor `c3cf1de`, paisaje `fdbab78` e interfaz `c7796ec`. Reglas y protocolo siguen en 5. SQLite 4 añade origen de cobertura y archivo tecnológico; aquella versión no amplía el catálogo de 256 recetas ni conecta el ayudante de memoria finita al aprendizaje. [CONSTRUCCION](CONSTRUCCION.md#arquitectura-de-autonomía-avances-y-trabajo-pendiente) conserva el estado de los siete frentes.

| Comprobación | Resultado y alcance |
|---|---|
| Aperturas físicas | El cierre previo `61fb27d` pasó **282/282** Node, sin fallos, cancelaciones ni omisiones, **129,459 s**; incluye trece controles nuevos de checkpoint. La revisión independiente cerró la frontera tick/serial. [Log](../artifacts/node-v5-checkpoints.log). |
| Servidor, archivo e índice ecológico | **Typecheck y Node, salida 0: 365/365**, cero fallos, cancelaciones y omisiones, **145,387 s**, sobre `c3cf1de`. Incluye diario pendiente, primitivas de archivo, Store y equivalencia ecológica. [Log global](../artifacts/node-archive-ecology-full.log). Todavía no incluye las nuevas pruebas del paisaje integrado después. |
| Paisaje y selección | **8/8 pruebas focales**, cero fallos u omisiones, **1,214 s**, sobre el candidato integrado. Cubren escala/recursos, estados del suelo, componentes y condición, cuerpo legible, selección opaca y destino geográfico. El estado autoritativo queda igual. [Log](../artifacts/landscape-next-tests.log) e [inspección](../artifacts/landscape-next-state-inspection.json). |
| Interfaz conjunta | **16/16 E2E, 65,427 s**, cero fallos, omisiones o pruebas inestables, usando servidor y cliente compilados del candidato; los dieciséis fixtures usan SQLite 4. [Resultados](../artifacts/interface-next-e2e.json) y [log](../artifacts/interface-next-e2e.log). Incluye navegación, foco, móvil emulado, controles, genealogía persistida y destino geográfico. |
| Compilación | Typecheck, build de cliente y build de servidor terminaron con salida 0. El [manifiesto](../artifacts/release-next.json) identifica fuentes, archivos, hashes y las veintitrés capturas de QA. |
| Rendimiento CPU | Perfiles completos y comparaciones del kernel terminados, con fuentes fijadas y paridad exacta. Mejora condicionada al paso ecológico; no se atribuye la variación de SQLite al kernel. [Resultados y límites](#perfiles-cpu-y-límites-de-aceleración). |
| Smoke compilado | [smoke-next.json](../artifacts/smoke-next.json), **22:34:40 UTC**, fuente `c7796ec`: entrada de servidor compilada y cliente exacto verificados; acceso privado, CLI de credenciales y revocación, avance autónomo, sesión persistida, salida ordenada y recuperación tras `SIGKILL` comprobados. No es una activación privada. |
| Migración en copia | [Sonda real](../artifacts/migration-archive-real.json) completada: SQLite 3→4 sobre respaldo del V5, treinta pasos durables comparados y recarga iguales. El mundo activo y el respaldo original permanecen intactos. Alcance detallado debajo. |
| Activación | Salida 0 y estado `upgraded`, sin reiniciar mundo ni revocar sesiones. La comprobación privada posterior usa el mismo acceso. Detalle en [actualización sin reiniciar el mundo](#actualización-sin-reiniciar-el-mundo). |

El primer intento del E2E integrado tuvo quince pruebas aprobadas y una fallida. El [control causal](../artifacts/interface-next-genealogy-diagnostic-scalars.json) encontró una reserva inicial **0.3** superior al máximo **0.25**; el guardado tras iniciar sesión rechazaba el fixture inválido. Con 0.25, el mismo compilado conserva diecisiete personas, un nacimiento y recarga válida hasta el paso 122. Se corrigió únicamente el fixture y se añadieron validación del estado y comprobación persistida de la genealogía. La suite completa posterior pasó; no se debilitó el validador ni se modificó la aplicación para ocultar el fallo.

Capturas del candidato, **con datos sintéticos y sin representar el servicio privado**: [pantalla completa](../artifacts/interface-next-desktop-fullscreen.png), [estadísticas](../artifacts/interface-next-desktop-stats.png), [tareas en móvil pequeño](../artifacts/interface-next-tasks-small-mobile.png), [genealogía](../artifacts/interface-next-genealogy.png), [comunidades](../artifacts/interface-next-communities.png) y [procedimientos](../artifacts/interface-next-procedures.png). La escena gráfica [anterior](../artifacts/landscape-next-detail-before.png) y [posterior](../artifacts/landscape-next-detail-after.png) conserva el mismo fixture: escala y componentes más legibles, estados de suelo distintos y contraste corporal entre copas. Su manifiesto no acredita teléfono físico, una nueva medición de rendimiento ni GPU del servidor.

El [respaldo previo al archivo tecnológico](../artifacts/backup-before-technology-archive.json), del **22:02:19 UTC**, conserva una copia coherente de **335831040 bytes** del V5 real: paso **31195**, diecisiete habitantes, esquema 3, 256 recetas y 1417 ejecuciones, con 1161 recibos ya descartados del búfer. El lector anterior la valida y el origen permanece intacto.

La [migración real en copia](../artifacts/migration-archive-real.json), del **22:26:04 al 22:26:17 UTC**, comparó la referencia `6d0e53b` con el servidor candidato `c3cf1de`. Completó **treinta pasos durables, sin órdenes**, hasta **31225**, con diecisiete personas: estados físicos exactamente iguales en la comparación y recarga final exacta. La lectura inicial no cambió esquema ni estado físico. La copia migrada usa SQLite 4; **no se abrió la base activa** y el hash del respaldo original permanece igual.

El archivo resultante conserva **256 definiciones, 257 versiones de estadísticas y 257 ejecuciones**. Declara `startsAfter: 1161`, `committedThrough: 1418` y cero pendientes. Ese origen conserva explícitamente el hueco de 1161 recibos anteriores; los 257 archivados no reconstruyen ni certifican las ventanas perdidas. Esta compatibilidad V5/SQLite 3→4 no corrige el V4 inválido ni demuestra continuidad larga del candidato.

Los checkpoints son prospectivos: no cambian recursos, decisiones o azar ni reparan retrospectivamente los intervalos desconocidos. El origen durable acredita desde dónde se preservan recibos; no implica repetición física de la historia, causalidad completa o reposición de herramientas. No hay nuevas réplicas largas del conjunto actualizado.

## Perfiles CPU y límites de aceleración

La [comparación por revisión](../artifacts/performance-v6-20260905-kernel/revision-comparison.json) contrasta `2286b94` —SQLite 4 antes del índice— con `c3cf1de`, en tres escenarios sintéticos de semilla 51926. Ejecuta clonación, motor y guardado reales con `synchronous=FULL`, conservando exactamente el mundo final y las filas tecnológicas. Contra la referencia SQLite 3 `3ada669`, la física coincide al excluir únicamente los metadatos nuevos del diario. Los perfiles finales fueron secuenciales después de terminar las suites, en un host compartido; son muestras cortas, sin navegador ni conexiones. La carga dispersa mueve dieciséis humanos durante su preparación y no representa una población espontánea media. [Método, controles y exclusiones](../artifacts/performance-v6-20260905-pinned/design-review.txt).

| Media de `stepWorld` solo en pasos ecológicos | Sin índice | Con índice | Observaciones por versión |
|---|---:|---:|---:|
| Compacto | 6,18 ms | 5,37 ms | 24 |
| Evolucionado | 8,81 ms | 7,55 ms | 24 |
| Disperso | 38,93 ms | 31,10 ms | 12 |

En los **120 pasos dispersos completos**, el motor promedió **17,71 → 17,34 ms**: la ecología corre cada diez pasos. La transacción total pasó de **124,78 a 88,18 ms**, pero el guardado cambió de **92,42 a 55,77 ms** con el mismo Store y estado durable. Esa variación de I/O domina la diferencia: **no se atribuye una aceleración total del 29 % al kernel** ni coste cero al nuevo archivo. La carga no saturó el catálogo ni produjo más de 256 recibos; el coste máximo del archivo sigue sin medir.

Se realizaron además **1080 comparaciones ecológicas exactas**: tres tamaños, tres frecuencias de reconstrucción y 120 actualizaciones, incluyendo `cloneWorld` y comprobación de coordenadas. En disperso con topología estable, clonación más ecología pasó de **28,96 a 15,85 ms**. Con reconstrucción en cada actualización, evolucionado pasó de **8,24 a 8,30 ms**, sin ahorro discernible; compacto, de **4,30 a 4,25 ms**. Trasladar coordenadas provoca caché fría como control adverso: no representa una migración válida del mundo con todos sus metadatos. El prototipo numérico inicial midió **13,72 → 4,09 ms** por actualización ecológica aislada de 16384 celdas; esos tiempos no se confunden con el motor completo ni con el índice integrado.

El prototipo temporal de escritura en worker comparó ochenta pasos sobre la referencia fija: estado y recarga iguales, **93,32 ms/paso síncrono frente a 175,31 en worker**. Redujo el atraso de un temporizador de diagnóstico, pero no mejoró capacidad de avance; no es una prueba de FPS y no se integró. Un primer perfil con fuentes mutando y otro solapado con la suite fueron excluidos; las repeticiones válidas y sus límites están identificados en el informe.

El control de territorio remoto conservó celdas, hash y edades animales al archivar y reactivar: confirma la política de congelación actual. No se ejecutó un kernel GPU, no se midió aceleración con las dos GPU ni carga sostenida de doce clientes. Estos artefactos llevan un nombre experimental que incluye `v6`; **aquella aplicación medida usaba reglas/protocolo 5**.

## Actualización sin reiniciar el mundo

La [activación](../artifacts/upgrade-next-activation.json) terminó con **salida 0**, estado `upgraded` y fase `verified`. El código `bf6431b` coincide al inicio y al final. La hora **22:54:46.133 UTC** se basa en la fecha de modificación del ledger final verificado, declarada en el artefacto. La comprobación inmediatamente anterior al reemplazo confirmó que no había cambiado el estado durable. Se conservó el paso **61809** al cargar el mundo actualizado; la siguiente observación alcanzó **61851**. SQLite pasó de 3 a 4, con `worldReset: false` y `sessionsRevoked: false`.

El [preflight](../artifacts/upgrade-next-preflight.json) observó **cuatro sesiones** y la activación comprobó su conservación, junto a los mismos archivos privados de acceso. Base SQLite 3, build anterior y script de actualización permanecen en un archivo privado identificado en el artefacto; los hashes del build anterior coinciden antes y después. El build histórico se contrastó con la release retenida; no dispone de un `sourceEnd` histórico verificado, limitación que el registro conserva. No se corrigió materia, repobló el mundo ni cambió la contraseña para completar la actualización.

El script revisado tiene SHA256 `5f6157a007e02a3f5b1967f3983197c0f1d2f58351e28c0055b3225a66b96a4c`. El lease SQLite `world.lock` excluye otra instancia del servidor; **no bloquea los CLI independientes de acceso/almacenamiento ni SQL directo**. Se comprobó puntualmente ausencia de esos procesos y se contrastaron datos durables antes del reemplazo, sin atribuir atomicidad universal a renombrar archivos. Tras intentar arrancar el backend, un fallo debe conservar SQLite 4 y detener solo servicios propios: no restaurar SQLite 3 sobre un mundo que pudo avanzar. [README](../README.md#actualizar-conservando-el-mundo) reúne el límite operativo.

La [sonda privada posterior](../artifacts/live-next.json), del **22:55:33 al 22:55:38 UTC**, comprobó **https://172.26.0.4:3443**, la misma contraseña existente, **401 sin sesión** y protocolo 5. Observó pasos **62367 → 62380**, **32 habitantes y dos comunidades**, con **cero órdenes enviadas y cero errores JavaScript**. La escena ocupa **1440 × 900**; el móvil emulado **390 × 844** no desborda el documento. Son observaciones posteriores, distintas del paso de corte.

Capturas del mundo privado actualizado: [paisaje](../artifacts/live-next-world.png), [habitante](../artifacts/live-next-person.png), [estadísticas](../artifacts/live-next-statistics.png), [comunidades](../artifacts/live-next-communities.png) y [móvil](../artifacts/live-next-mobile.png). La inspección encontró navegación y fichas legibles a pantalla completa. El bosque continúa visualmente muy denso: la mejora de escala y contraste no acredita arte final ni una reducción física de recursos. No se probó un teléfono físico.

## Núcleo corporal compartido en el código

Los commits **`425f8ce` y `a26fb51`** centralizan la fisiología y las acciones corporales en `body.ts`. El segundo conecta movimiento, trabajo, comida, bebida, descanso y alimento de la caza humanos; la fauna usa el mismo núcleo con sus tasas. Conservan las ecuaciones y el orden de cálculo anteriores. No cambian esquema, protocolo, unidades ni la política de regiones archivadas. Están incluidos en la publicación privada `7d8777c`.

La integración pasó **31/31 pruebas focales** de cuerpo y fauna, sin omisiones, y typecheck. Las nueve pruebas de cuerpo incluyen un oráculo de aritmética anterior durante 1200 pasos para humanos, herbívoros y depredadores, además de rutas reales de consumo local, marcha, trabajo y descanso humanos. La [suite Node del árbol de integración](../artifacts/body-shared-integration-node.log) pasó **376/376**, sin fallos ni omisiones, en **111,523 s**; el commit no se fijó al comienzo de esa ejecución, por lo que este resultado no se presenta como gate de una release congelada. El [informe corporal](../artifacts/body-shared-validation.json) separa el baseline de nueve pruebas sobre `a26fb51`, cinco ablaciones detectadas en rutas humanas y una prueba suplementaria aislada para el estrés por privación. Su comparación animal de 2400 pasos conserva estado y eventos exactamente frente a `e171a774`, sin nacimientos en esas escenas.

Compartir las operaciones evita divergencias entre implementaciones corporales. Por sí solo no añade selección nueva, más autonomía, aceleración ni una demostración de mantenimiento material; esas capacidades conservan sus criterios en [GOAL](../GOAL.md).

## Paisaje posterior y base de catálogo

El paisaje **`c5d46aa`**, integrado como **`ade03c9`**, reemplaza la cuadrícula de manchas y cruces por transiciones de suelo basadas en humedad, fertilidad, vegetación y tránsito recibidos. La interpolación utiliza vecinos reales; una celda agotada no recibe cobertura viva de otra, ni una celda sin tránsito dibuja desgaste prestado. Conserva las existencias, los árboles y su escala. El inspector diferencia «Destino actual» autónomo y «Destino de la tarea». [Comparación anterior](../artifacts/material-ground-before.png) y [posterior](../artifacts/material-ground-after.png), con la misma escena y cámara.

Sobre la rama aislada `c5d46aa`, **11/11 pruebas focales**, **16/16 E2E**, typecheck y build pasaron. Los E2E duraron **58,638 s** y usaron datos sintéticos; no certifican una activación del mundo privado ni un teléfono físico. Los controles incluyen invalidación por vecinos, mutaciones de las celdas, agotamiento, evicción, selección y etiquetas. No se ha medido una mejora de rendimiento ni reducido la densidad física del bosque. [Manifiesto del paisaje](../artifacts/material-ground-validation.json).

La base de catálogo de `d9ebdb4` está integrada al Store y al ciclo autónomo de `7d8777c`, publicado junto con este paisaje. Las pruebas de rama anteriores conservan su alcance; la activación y su comprobación real se registran más abajo.

## Catálogo resoluble y memoria local

La versión **`7d8777c`**, posterior a la integración `614b25d`, separa archivo durable, caché de detalles y memoria personal. El Store confirma definiciones, estadísticas, recibos y estado en la misma transacción; libera pendientes después del COMMIT. El contexto no serializable acompaña clones, carga y servidor para resolver instrucciones archivadas. Con Store, 256 limita los detalles residentes y 32 la memoria local por defecto, sin que alcanzar esas cantidades o la generación 32 detenga la asignación de nuevas recetas. El mundo independiente sin archivo conserva sus límites explícitos. Las leyes y el espacio de programas siguen siendo finitos; quitar estos frenos no demuestra evolución abierta.

La validación fijada a este commit pasó **443/443 pruebas Node**, sin fallos ni omisiones, en **102,748 s**, además de typecheck y compilación aislada. Pasaron también **16/16 E2E en 55,6 s** con cliente y servidor compilados; únicamente se redirigieron las importaciones del harness aislado al servidor compilado para compartir el mismo contexto del mundo. El smoke del ejecutable verificó acceso privado, avance autónomo, reinicio tras `SIGKILL`, sesión conservada, revocación y salida limpia en datos temporales. Las 59 fuentes comprobadas permanecieron iguales; el build contiene **39 archivos, 699823 bytes**. [Manifiesto](../artifacts/catalogue-release.json), [Node](../artifacts/catalogue-release-node.log), [navegador](../artifacts/catalogue-release-e2e.log) y [smoke](../artifacts/catalogue-release-smoke.json). Ese mismo build se publicó con el mundo nuevo documentado abajo. Entre los controles integrados:

| Control | Resultado y alcance |
|---|---|
| Archivo mayor que la memoria | Un laboratorio suministrado completa **257 programas pagados**, con caché y memoria de dos entradas, commits periódicos, recargas y sesión sintética conservada. Las instrucciones elegidas comparten función: no son 257 usos materiales nuevos. |
| Genealogía material | **40 generaciones pagadas** consumen el producto real anterior y resuelven ancestros fríos; el stock original de piedra aporta 2000 unidades de masa. El laboratorio repone energía y condiciones de trabajo, por lo que no acredita autonomía. |
| Aprendizaje y pérdida | La resolución del archivo no concede instrucciones, práctica ni autoría. Se conservan referencias conocidas fuera de caché, enseñanza local y redescubrimiento con costes; prácticas sin soporte se retiran conforme a la memoria finita. |
| Fallos y recuperación | Revocación, entrada duplicada, autor inválido, prefijo incompleto, estadísticas falsas y rollback no producen confirmaciones parciales. Un fallo de caché posterior al COMMIT no convierte un guardado durable en un falso fracaso. La recuperación anterior rechaza metadatos pendientes falsificados. |
| Historia verificable | Se recorren definiciones y estadísticas para comprobar genealogía, autores, secuencia y cobertura. Los certificados se invalidan ante escrituras externas, cambios de esquema y rollback; el resumen JS usa un bitmap fijo y contadores, aunque SQLite puede necesitar memoria o disco temporal para ordenar. |

Gemini 3.1 Pro (High), mediante la ruta Gemini disponible, propuso dos contraejemplos en una revisión estática. Se reprodujo la admisión de una receta con programa distinto y etiqueta «función nueva» falsa: [reproducción anterior](../artifacts/catalogue-novelty-reproduction.json). Los guards de registro y archivo ahora contrastan esa etiqueta con las funciones previas, incluso fuera de caché y con un digest recalculado. Las tres regresiones del archivo fallaron antes del arreglo; el [control de registro](../artifacts/catalogue-register-negative-control.json) también detecta el defecto sobre `614b25d`. La etiqueta histórica `function` sólo se admite cuando corresponde a una primera aparición.

La otra sugerencia —dos cambios de estadísticas confirmados por separado en el mismo tick— no resultó alcanzable en el flujo actual: el servidor acumula las acciones de un paso y guarda una vez; reinicio y autenticación no vuelven a modificar sus estadísticas. Una revisión nativa y ocho pruebas del servidor comprobaron esos límites. Se mantiene la inmutabilidad histórica; invocar manualmente APIs internas fuera de ese contrato sigue pudiendo provocar un rechazo. Estas revisiones no son una garantía exhaustiva.

Una continuación autónoma de **600 pasos**, sobre una copia cerrada del mundo real, pasó de **61809 a 62409**, de **256 a 262 programas** y de generación máxima **23 a 24**. Completó diez ensayos, seis exitosos y cuatro fallidos, y 22 recibos nuevos con 293 unidades de trabajo. No recibió órdenes, recursos ni programas del observador. Guardó cada paso y recuperó exactamente el mundo en los pasos 62109 y 62409. La [ejecución de `614b25d`](../artifacts/catalogue-autonomy-614.json) y la [repetición con los guards de `7d8777c`](../artifacts/catalogue-autonomy-7d8777c.json) tienen iguales descubrimientos, catálogos, balances, muestras y resúmenes de recibos: [paridad](../artifacts/catalogue-autonomy-parity.json). No se compararon individualmente todos los cuerpos de recibos entre ambos commits.

La diversidad funcional permaneció en **48**. Hubo nueve usos y dos beneficios positivos, sin atribuirlos a los seis programas nuevos. Los 32 habitantes sobrevivieron esa ventana sin nacimientos; no es una prueba demográfica larga ni de recambio autosostenido. El paso inicial conservó materia, identidades y proyectos; activar la memoria finita retiró **79 instrucciones, 71 entradas de práctica y cuatro recuerdos de enseñanza**. Por tanto, no se promete identidad con el comportamiento anterior al olvido. Se conservaron los cuatro registros de sesión por conteo, sin probar su autenticación en esta copia. Fuentes y respaldo original quedaron intactos. El [script](../artifacts/catalogue-autonomy-script.mjs) fija fuente, archivo cerrado y límites; las duraciones aceleradas no miden la latencia del servicio privado.

La interfaz integrada en `17b6c88` distingue descubrimientos globales, detalles recibidos e instrucciones recordadas por cada habitante. Puede mostrar una identidad conocida cuyo detalle está fuera de caché, y actualiza el inspector cuando sólo cambia la memoria; poseer un objeto no concede su procedimiento. [Memoria](../artifacts/catalog-ui-memory.png), [detalle parcial](../artifacts/catalog-ui-partial.png) y [controles focales](../artifacts/catalog-ui-validation.json). Las once pruebas y capturas de esa rama no acreditan teléfono físico ni activación del servicio.

## Publicación con mundo nuevo

El **6 de septiembre, a las 01:46:49.719 UTC**, se publicó `7d8777c` en **https://172.26.0.4:3443**, siguiendo la [política de nuevas versiones de pruebas](../README.md#nuevas-versiones-de-pruebas). El mundo preparado fue exactamente `createWorld(51926)` guardado y recargado por su Store: **paso cero, dieciséis habitantes, cero recetas y ningún registro heredado de sesiones, órdenes o archivos**. Conserva los recuerdos sintéticos, recursos y evento inicial normales del generador. El arranque añade su evento habitual de pausa de preparación; no importa historia anterior. Antes de abrir TLS se comprobó avance **0 → 6**. [Registro de publicación](../artifacts/catalogue-fresh-activation.json).

El mundo anterior quedó en **156383**, con **32 habitantes, 256 recetas, cinco sesiones y seis entradas**. Se verificaron todas sus tablas y su estado contra una copia cerrada; el archivo conserva además la base original y el build correspondiente. La base nueva usa otro archivo. Contraseña, credencial, certificado, clave TLS y archivo de lock conservaron contenido e identidad. Las sesiones anteriores quedaron en su archivo y no se trasladaron: para volver a entrar se usa la misma contraseña.

La primera operación se detuvo **antes de reemplazar la base o arrancar el backend**, con salida **1**. El checkpoint de SQLite desde otra conexión incrementó `data_version` sin cambiar las filas, lo que produjo un falso positivo en el control inicial. La comparación independiente de todas las tablas confirmó que el mundo seguía exactamente igual al respaldo. Se reprodujo el comportamiento en SQLite temporal y se corrigió el control para comparar mundo y tablas completas, recalibrando el contador después del checkpoint propio y rechazando escrituras externas reales. [Interrupción y comprobación](../artifacts/catalogue-fresh-interruption.json).

La continuación explícita del **mismo** registro terminó con salida **0**. Reutilizó el mundo preparado, el respaldo y los builds; conservó el fallo original dentro del registro y no volvió a preparar otro mundo. La revisión GPT-6 y **19/19 controles sintéticos** aprobaron la continuación acotada. Un intento de arrancar el backend impide restaurar una base antigua o bajar el build. Una [comprobación posterior](../artifacts/catalogue-fresh-noop.json) reconoció la publicación existente sin reiniciar su mundo. [Controles](../artifacts/catalogue-fresh-resume-controls.json) y [procedimiento exacto](../artifacts/catalogue-fresh-operation.mjs). Es un procedimiento fijado a esta publicación, no un CLI general; no simula una caída física del sistema operativo ni excluye escritores SQL externos mediante el lease del servidor.

Chromium comprobó el servicio entre **01:47:08.730 y 01:47:11.277 UTC**: contraseña existente válida, **401 sin sesión**, **cero órdenes y cero errores JavaScript**. Los dos clientes observaron **199 → 220** y **206 → 220**, con dieciséis habitantes y dos comunidades. Coincidieron en tres pasos compartidos, incluyendo estado de habitantes y tecnología, mientras una cámara viajaba a terreno distante y la otra permanecía en el inicio. Pantalla completa sin desbordes en **1440 × 900** y **390 × 844**; se cerraron ambas sesiones de prueba. [Resultado](../artifacts/catalogue-fresh-browser.json), [escritorio](../artifacts/catalogue-fresh-desktop.png) y [móvil emulado](../artifacts/catalogue-fresh-mobile.png).

Se inspeccionaron las dos capturas: la interfaz ocupa toda la pantalla y los controles son legibles, pero el bosque continúa demasiado denso y oculta gran parte del suelo. Esta publicación no acredita una reducción física de árboles, un teléfono real, supervivencia prolongada del mundo nuevo ni uso de GPU del servidor.

## Transporte de agua V6 integrado

La rama aislada `feature/contained-water-integrated`, fuente **`eefbbe2`**, conecta contenido líquido, preparación autónoma y su inspector. Pasaron **496/496 Node**, **17/17 E2E con cliente y servidor compilados**, typecheck y build; fuentes y compilados conservaron sus hashes al terminar. La revisión GPT-6 independiente del planificador pasó nueve pruebas focales y dos controles adicionales: continuidad exacta en ocho puntos de guardado durante el llenado y una fuente parcial sin doble cobro. No revisó su propia implementación de interfaz ni repitió las observaciones largas. [Validación integrada](../artifacts/water-v6-integrated-evidence.json), [manifiesto](../artifacts/water-v6-integrated-manifest.json) y [revisión](../artifacts/water-v6-planning-review.json).

Tres semillas durante **7200 pasos cada una**, sin órdenes ni objetos o programas suministrados, produjeron 55 objetos con capacidad suficiente, trece llenados y tres consumos portátiles. El balance agregado en cuantos fue **10468 llenados = 2619 consumidos + 7208 perdidos + 641 contenidos**; hubo 793 acciones de trabajo y 0,2661716 de energía gastada. Los consumos se observaron lejos de la fuente, hasta dieciséis celdas; el baseline tuvo cero llenados y consumos portátiles. Las pérdidas incluyen fugas y derrames, por lo que el resultado no demuestra una mejora ecológica general ni mayor supervivencia. El inspector distingue contenido, capacidad y fuga prevista; se observaron preparación, progreso y contenido real en móvil emulado. [Experimento y límites](../artifacts/water-v6-autonomy-evidence.json), [baseline](../artifacts/water-v6-autonomy-baseline.json) y [candidato](../artifacts/water-v6-autonomy-candidate.json).

La integración en la línea principal **`95ff0d2`** conserva iguales los **120 archivos de fuentes, pruebas y configuración** comparados con `eefbbe2`; las diferencias pertenecen a documentación y al cambio preexistente de `.gitignore`. No se repitieron las suites por una fusión que conserva exactamente esos archivos. Los **39 archivos del build activo** permanecieron idénticos a V5 `7d8777c`; integrar fuentes no reemplazó el build ni el mundo. [Comprobación de integración](../artifacts/water-v6-main-integration.json).

**V6 está integrado y no publicado:** la instancia privada sigue siendo V5 `7d8777c`. [REGLAS](REGLAS.md#agua-contenida-y-preparación-autónoma), [CONSTRUCCION](CONSTRUCCION.md#contrato-v6-de-agua-contenida) y [EXPERIENCIA](EXPERIENCIA.md#participación-de-isa) definen contrato, persistencia y lectura del inspector. La próxima publicación de pruebas comenzará un mundo nuevo según la política vigente.

El smoke compilado posterior de `eefbbe2` comprobó acceso, avance, reinicio tras `SIGKILL`, sesión conservada, revocación y salida limpia, con datos temporales. Sus 42 archivos compilados conservaron los hashes. [Resultado](../artifacts/water-v6-compiled-smoke.json).

## Claros físicos y lectura del paisaje

`7fff2f3`, integrado en la línea principal, cambia la génesis de madera y su representación. En **36864 celdas, nueve regiones y tres semillas**, solo difieren madera y feature; los demás campos iniciales coinciden exactamente. La ventana forestal inicial de semilla 51926 pasa de **4096 a 917 celdas con madera**, y de **39543 a 8808 unidades**. La cobertura opaca del árbol completo, incluyendo tronco, pasa de **79,31 a 24,42 %** en escritorio y de **79,92 a 27,11 %** en móvil, a igual cámara y escala. Es una medida raster, sin equivalencia a cobertura botánica real. [Manifiesto y doce capturas](../artifacts/forest-validation.json).

Pasaron **503/503 Node**, **17/17 E2E compilados**, typecheck y build sobre el commit fijado. La primera pasada concurrente tuvo 15/17 con dos capturas sin conexión; los dos escenarios pasaron después y la suite completa serial pasó sin modificar fuente o fixtures. No se aisló una única causa para los rojos. La revisión independiente pasó seis controles focales, conservó exactamente 1536 celdas antiguas tras inicialización y SQLite —1220 con madera fuera de las nuevas parcelas— y comparó 1024 celdas en los límites técnicos. La publicación conjunta posterior y la trayectoria observada con esta distribución corresponden a `03470e3`; no aíslan el efecto del bosque sobre supervivencia.

## Identidad del mundo y regreso del navegador

`8565624`, integrado en la línea principal, distingue ejecuciones aunque tengan la misma semilla y origen. La comprobación focal final pasó **5/5** y la del servidor anterior al último guard **23/23**. Pasaron typecheck, build, smoke del entrypoint compilado y **18/18 E2E con cliente compilado y servidor TypeScript de la misma fuente**. El escenario nuevo conserva acceso y visita tras reiniciar la base y vuelve a presentar la carta después de crear otra, incluso si esta ya supera el paso visitado. [Informe](../artifacts/world-instance-validation.json) y [navegador final](../artifacts/world-instance-e2e-final.log).

La primera suite concurrente pasó 17/18 y falló un resultado de caza mientras la captura mostraba reconexión. Se conservó ese [log](../artifacts/world-instance-e2e.log); la repetición serial no cambió el fixture ni corrigió la aplicación para ocultar ese fallo. La revisión independiente sí detectó otro defecto reproducible: el arranque rotaba el checkpoint anterior antes de rechazar una identidad malformada. El guard final rechaza antes de escribir y conserva exactamente las once tablas del control. El cierre conjunto y la publicación posteriores están atribuidos a `03470e3`, no a esa suite parcial.

## Comparación física de CPU y ambas GPU

El benchmark **`ee073d4`**, con física fijada a `95ff0d2`, utilizó el Ryzen 9 9950X3D y CUDA real en **RTX 5070 Ti de 16 GiB y RTX 2060 de 6 GiB**. Comparó seis tamaños, de 256 a un millón de celdas, durante ocho actualizaciones consecutivas por tamaño: referencia Node, arrays locales, cuatro y ocho workers, GPU 0, GPU 1 y ambas. Los 336 registros de ejecución incluyen **288 comparaciones de alternativas con igualdad exacta Float64** frente a la referencia. FMA quedó desactivado. El driver y NVRTC 12.9.86 temporales, con hashes, están en los [artefactos](../artifacts/compute-ecology-20260906/result.json).

| Celdas | Node | Cuatro workers | Ocho workers | RTX 5070 Ti | RTX 2060 | Ambas GPU |
|---:|---:|---:|---:|---:|---:|---:|
| 256 | 0,195 ms | 0,286 ms | 0,252 ms | 0,471 ms | 0,446 ms | 0,589 ms |
| 4096 | 0,435 ms | 0,457 ms | 1,302 ms | 1,865 ms | 1,430 ms | 1,951 ms |
| 1000000 | 412,168 ms | 355,033 ms | 408,459 ms | 1137,219 ms | 1264,783 ms | 1309,059 ms |

Son medianas de siete invocaciones posteriores a la primera: incluyen clonación de celdas, comprobación de coordenadas, conversiones, ejecución, transferencias y ensamblado. Arranque, generación y topología inicial se registran aparte. El intervalo de kernel de la RTX 5070 Ti fue 0,466 ms para un millón de celdas; ese intervalo aislado no representa el coste de obtener un mundo actualizado. La variación de clonación y GC impide atribuir la ventaja aparente de workers grandes al paralelismo. No se incluyeron cuerpos, actualización base de recursos, mundo completo, proyección ni SQLite, y el host no fue exclusivo. [Fases y límites](../artifacts/compute-ecology-20260906/analysis.json). **Se conserva el kernel CPU actual; no se integra este puente CUDA en el runtime.**

La revisión independiente recalculó 42 resúmenes y cerró dos fallos del harness: ausencia de Python que no terminaba el cierre, y escritura bloqueada a un hijo que quedaba fuera del timeout. El código final **`a4fd0a1`** limita envío y respuesta juntos y escala el cierre solo del proceso propio; pasó **9/9 pruebas con ambas GPU, sin skips**, además de typecheck. Los controles incluyen hijos sin lectura que ignoran SIGTERM, cierre repetido y Python ausente. La física y el código CUDA no cambiaron; la matriz de tiempos no se repitió y sigue atribuida a `ee073d4`. [Validación final](../artifacts/compute-ecology-20260906/final-validation.json) y [pruebas](../artifacts/compute-ecology-20260906/tests-final.tap). Sin `COMPUTE_NVRTC`, los tres controles CUDA indican explícitamente que no verificaron paridad GPU.

## Trabajo y pruebas pendientes

La comparación alimentaria, el soak con commit por paso y las extensiones anteriores a veinticinco días conservan sus fuentes y alcances. La publicación privada `03470e3` incluye catálogo ampliado, memoria local, transporte de agua y afinaciones de decisión. Su trayectoria observada de 113,35 días acredita recambio en una semilla; la matriz V6 cerrada identifica otra sin recambio y no verifica reposición de herramientas ni mantenimiento material reciente. Falta explicar y corregir causalmente esa fragilidad sin cambiar biología para forzar supervivencia. El servicio mantiene ecología lejana congelada; el benchmark CUDA no forma parte de su simulación. El candidato `4a05bb5`, con journal completo y validación incremental, está verificado pero sin publicar.

No se han probado teléfono físico, Safari/iOS, lector de pantalla, varios días reales, doce clientes bajo carga sostenida, miles de habitantes, fallo físico de disco ni cálculo ecológico en GPU. La voz final y los recuerdos reales siguen pendientes. No se acreditan conciencia, autopoiesis biológica, efecto Baldwin ni evolución abierta.

Los comandos reproducibles y la política de artefactos están en [README](../README.md#desarrollo-y-comprobaciones). Los JSON y capturas conservan el detalle; las cifras interpretadas permanecen aquí. Las revisiones anteriores se consultan en Git.

## 2026-09-19 · Sprint «mundo sólido» (rama `001-mundo-solido-masivo`)

Revisión integral previa: `docs/REVISION-2026-09-19.md` (retirada; en Git; 12 hallazgos confirmados, 15 refutados, 4 huecos operativos; 45 agentes con verificación adversarial). Plan y tareas: `specs/001-mundo-solido-masivo/` (retirada; en Git). Todas las cifras de esta sección salen de ejecución real en la torre (32 hilos).

### Línea de partida (SHA `aeada2e` → docs `10ac5c1` → Gate 0 `1619c6b`)
| Métrica | Valor medido | Método |
|---|---|---|
| Celdas con comida / vegetación > 0,3 / agua potable (t=1251, mundo 40×28) | **100 % / 100 % / 3 %** (1120/1120/36) | `/api/world` del servidor local con `CARTA_DATA_DIR` temporal |
| Muerte por senescencia | ventana **10,45–14,70 días** (42–59 min reales), incondicional (`demography.ts:82`) | aritmética + ejecución: semilla 12345, 0 muertes hasta día 7,4, población 16→32 |
| Paso del servidor, 32 hab. dispersos (28.672 tiles) | **p50 78,4 ms / p95 131,9 ms** (clon 16,5; guardado 48,7) | fixture de `scripts/benchmark-simulation.ts` + `stepOnce` real |
| `state` por cliente (t=12000, cámara 12×8) | **469.337 B** (186 KiB recetas) ×2/s | `JSON.stringify(projectWorld(...))` |
| Crecimiento SQLite sin poda | ~7 KB/tick; producción **6,10 GiB/día** (9.093.120 B en 120 s) | `stat` ×2 sobre `data/world.sqlite` |
| Suite de tests (antes de Gate 0) | 53/56 ok; 2 cuelgan (Vite `listen()` fuera del `try` + Chromium 1243 ausente); `world.test.ts` 115 s | ejecución fichero a fichero con `timeout 90` |
| Gate 0 (`1619c6b`) | typecheck ✅; **627 pass / 0 fail / 3 skip (GPU)** en 117 s; `params.test` 18/18; control 200 pasos con/sin params → JSON idéntico | `npm test` completo |

### Pendiente de rellenar en este sprint
- T030 línea base 32×10 días con `scripts/lab` (reglas viejas) → fija SC-002..005.
- T031 barrido de calibración (senescencia, genes, capacidad de carga) con control → defaults elegidos.
- T032 barrido largo 16×25 días con defaults finales (SC-011).
- SC-009/010: `state` y p95 tras T020/T021; crecimiento SQLite con poda.

### SC-004 «antes» (SHA `027c0e9`, 4 semillas × 10 días, regiones = chunks 16×16; detalle en `docs/evidencia-2026-09-19/sc004-antes-recursos.md`)
| Día | celdas food>0,3 | food media | Gini food/región | regiones sin agua superficial | distancia media a agua potable |
|---|---|---|---|---|---|
| 0 | 0,0 % | 0,11 | **0,154** | 0,0 % | 3,24 |
| 3 | 79,5 % | 0,53 | 0,213 | 0,0 % | 3,28 |
| 7 | 93,3 % | 0,78 | 0,160 | 0,0 % | 3,13 |
| 10 | 94,3 % | 0,81 | **0,133** | 0,8 % | **3,00** |

Lectura: la comida satura (> 90 % de celdas con `food > 0,3`) en el **día 7**; el Gini de comida por región **baja** con el tiempo (0,154 → 0,133; objetivo ≥ 0,35); **no hay regiones secas** (0–0,8 %; objetivo ≥ 30 %) y el agua potable está a **3,0 celdas** (objetivo > 6). Veredicto SC-004 hoy: **NO CUMPLE en las tres partes**. Consecuencia: T013 (capacidad de carga + decaimiento) cubre comida/fertilidad; se añade **T035 agua en cuencas** (`agua.cuencas`) para las partes 2 y 3.

### Línea base con reglas viejas · 14 réplicas válidas × 25 días (SHA `10ac5c1`, semillas 1000–1015 menos 1009/1011; `Store` temporal por réplica; detalle en `docs/evidencia-2026-09-19/linea-base-reglas-viejas-16x25.md`)
- **0 muertes hasta el día ~7** en 13/14 réplicas; población **16 → 32** (tope) entre los días 4 y 7.
- Mediana de población cae a **~12–13 en los días 15–17** (ola de senescencia); **3/14 réplicas (21 %) colapsan a población 2** (solo S e I, protegidos) antes del día 25; el resto se recupera con nacimientos de generaciones posteriores y vuelve a 32 hacia el día 25.
- **496 muertes acumuladas: 494 senescencia, 2 deshidratación, 0 hambre, 0 frío** → el corte de edad era el 99,6 % de la mortalidad; hambre/sed/frío están bien gestionados por la IA.
- Validez: las 14 réplicas arrancaron sincronizadas a las 09:57 antes de que aterrizara ningún cambio de reglas en la rama; las 2 excluidas corrieron contra un estado intermedio del merge (lección: el laboratorio debe pinnear un worktree, no el árbol compartido).

### Despliegue (11:19, commit `835f3d5`)

Tras integrar y calibrar las 4 leyes del motor (senescencia, capacidad de carga + agua en cuencas, elección de pareja, persistencia; ver `docs/REGLAS.md#parámetros-del-mundo-srcworldparamsts-sprint-2026-09-19`) con el fallback analítico de `research.md` (Ruling R14 del ledger: sin barrido T031 por el límite de tiempo del evento), se validó una réplica de laboratorio con los defaults finales y se desplegó el mundo nuevo en producción.

**Réplica de verificación con los defaults calibrados desplegados** (`scripts/lab/replica.ts`, semilla 4821, 1 día, SHA `835f3d5`, fichero `dia-001.json`; params = exactamente `DEFAULT_PARAMS` de `src/world/params.ts`): población 16 → 17 (1 nacimiento), **0 muertes de cualquier causa**, 16/16 fundadores vivos, 2 generaciones vivas, Gini de recursos por región = 0,2307, fracción de celdas con `food > 0,1` = **93,65 %**, distancia media a agua potable = 3,12 celdas, p50 = 3,57 ms/tick, p95 = 23,11 ms/tick.

**Cifras públicas medidas en el mundo desplegado (~11:19–11:20)** — reportadas por el orquestador del despliegue; a diferencia de las cifras de laboratorio de arriba, no pude re-verificarlas de forma independiente contra un artefacto o log de este árbol (nota de transparencia, no una objeción a la cifra):
- Login: 0,39 s. `/api/world`: 0,89 s, payload 363 KiB.
- `tickHz`: 9,91 (objetivo 10 Hz). `p95StepMs`: 39,6 ms (presupuesto constitucional < 50 ms).
- Índice de diversidad (SC-003, medición puntual del mundo público, no mediana de réplicas): 0,60.
- Celdas con `food > 0,3` en el mundo público: 772/1120 (68,9 %) al día 1 — umbral distinto (0,3) del `fraccionComida` de la réplica de laboratorio (umbral 0,1 por defecto en `fraccionCeldasConComida`), ambas cifras son reales pero no comparables directamente entre sí.
- CPU del proceso servidor: 27 %. Nota: horas después, con el laboratorio corriendo en paralelo y 18–30 habitantes, se observó hasta 37 % de CPU (carga y momento distintos, no necesariamente una contradicción).

**Comparación con la línea de partida ya confirmada arriba** (`aeada2e`/`10ac5c1`/`027c0e9`):

| Métrica | Antes | Producción tras el sprint |
|---|---|---|
| `/api/world` (servidor con 1,5 h de actividad) | **85 s** (event loop saturado, cliente aborta a 10 s) | **0,89 s** (363 KiB) |
| Causa de muerte dominante | 494/496 (99,6 %) por corte incondicional de edad | riesgo de senescencia gradual; 0 muertes día 1 en la réplica de verificación |
| Celdas con comida | 100 % saturadas (`t=1251`, sin capacidad de carga) | 68,9 % (`food>0,3`, mundo público) / 93,65 % (`food>0,1`, réplica de laboratorio) |
| Regiones sin agua superficial (SC-004) | 0,0 %–0,8 % (medido en `sc004-antes-recursos.md`) | fixture de 4 chunks con `cuencas=0,4`: **75 %** de regiones secas, distancia media 15–16 celdas (antes: 0 %/3,92) — `.superpowers/sdd/tasks/T035-report.md`; el re-muestreo con la metodología completa de 4 semillas × 10 días de `sc004-antes-recursos.md` queda pendiente post-evento |

### Pendiente post-evento

| Ítem | Qué falta | Por qué quedó pendiente |
|---|---|---|
| **T031** | Barrido de calibración con la rejilla analítica de `research.md` (senescencia: `riesgoSenescenciaDiario=0,04/0,08 × riesgoSenescenciaPendiente=6/10 × cuidadoReduceRiesgo=0,6/0,8 × senescenciaInicioFraccion=0,75/0,9`, 16 combinaciones × 8 réplicas × 25 días; más un barrido de entorno en paralelo). | Descartado por el deadline del evento (Ruling R14 del ledger); se desplegó el fallback analítico en su lugar. |
| **T032** | Barrido largo de confirmación: 16 réplicas × 25 días con los defaults finales, verificando ≥3 generaciones vivas y ninguna extinción (SC-011). | Programado para correr en segundo plano tras el evento, sin bloquear el despliegue. |
| **T036(h)** (implementado, meta no alcanzada) | Commit `4bc6d96`: `experiences`/`trust`/`recipeIds` de cada persona salieron del broadcast (se piden bajo demanda con `{type:'persona', id}`, PROTOCOL_VERSION 7→8), `VIEW_EVENTS` bajó de 200 a 40 y las teselas dejaron de enviar magnitudes en cero. Medido a `t=8000`, 32 habitantes, 256 recetas: `state` bajó de 295,3 a **183,4 KiB** con cámara móvil 12×8 (−38 %) y de 591,9 a **409,4 KiB** con cámara completa 40×28 (−31 %). No alcanza las metas de 120/250 KiB: `technology` (items 35 KiB + recetas 45 KiB) y `tiles` con cámara completa (216 KiB) siguen viajando enteros cada tick. | Implementada dentro del sprint, pero el recorte de `technology`/`tiles` queda para post-evento. |
| **T019 (hallazgos diferidos)** | Normalizar la entropía del índice de diversidad por el número de categorías realmente observadas (`log(ACTIONS.length)` en vez de un denominador fijo); revisar si los pesos por grupo de acciones son una decisión deliberada o accidental. | Quedaron abiertos como "importante" en la revisión de T019; no se amplió el alcance de esa tarea. |
| **T022 (menores del ledger)** | Copias `.sqlite` huérfanas si `gzip` falla a mitad de proceso; `RETENCION=0` borraría todas las copias sin guarda; el test de retención no distingue por `mtime` real; la retención es por número de copias (48) y no por espacio en disco; faltan `RandomizedDelaySec`/`After=network.target` en el timer systemd. | Detalles de robustez pospuestos tras verificar el funcionamiento del script base de respaldo. |
| **T043 (checklist de publicación, ninguno de los 4 puntos ejecutado)** | (1) `CARTA_PROXY_IP` sin fijar: el limitador de login por `X-Forwarded-For` (T023) queda inactivo tras el proxy Caddy. (2) `data/access.scrypt` no existe: la contraseña sigue en texto plano en `/proc/<pid>/environ` vía `CARTA_PASSWORD`. (3) El timer systemd de respaldo de T022 está creado pero no activado (`systemctl --user enable --now atlas-respaldo.timer`). (4) `CARTA_PARAMS` no fija `persistencia.ventanaEventosTicks`: la base de datos de producción sigue sin poda (default `0`). | Checklist operativo de infraestructura del host, pendiente de ejecución por Steven. |

### Segundo despliegue · 12:04 · build `da1e631` · mundo nuevo (el de la demo guardado en `data/world-20260919-1204-demo.sqlite`)
Medido en público 30 s después: login 0,48 s · tick 447, día 1 · 18 habitantes · protocolo v8 · **`tickHz` 10,00 · p95 21,7 ms · guardado 48,5 ms · `state` 264 KiB** (T036(h): −60 % frente a los 670 KiB del primer build al día 5) · escritorio y móvil «En vivo» sin errores. Motivo del relanzamiento: el primer mundo, a los 44 min (día 8, 40 habitantes), había caído a `tickHz` 4,96 con guardado de 1 048 ms y base de 237 MB sin poda; `da1e631` activa la poda (ventana 24 000 ticks) y corrige el tope de 32 actores de la crónica (abortaba con > 32 habitantes). Pendiente: hotfix del coste de guardado y gobernador por hardware (FR-013).

### Tercer despliegue · 12:22 · build `99fac6d` · mundo conservado (día 5)
Antes de relanzar (da1e631, tick 9989, 35 hab): `tickHz` 8,94 · p95 206,7 ms · guardado 220,8 ms · estado 447 KiB. **Carga del mundo de 55 MB: 468 s al 100 % de CPU** antes de escuchar (perfil V8 `--prof`: 93 % en `technology-archive` `getDefinition → scanDefinitions → definitionParents → definition`, llamado desde `executionReferences` por cada una de las 13 710 ejecuciones archivadas, sin memoria entre llamadas y con `db.prepare` por consulta; las consultas SQL en sí tardan < 20 ms en total). Tras cargar (tick 11 038–11 302, 40 hab, 12,5k teselas, torre con carga 8): `tickHz` 8,1–8,3 · paso 49 ms · **guardado 350–510 ms** (primer guardado del proceso 9,3 s por la revisión completa) · p95 330–350 ms (= el paso que guarda) · proyección 22–49 ms · instantánea 3,9 MB · `statsTick` visible. Conclusión: a 40 habitantes el hilo único ya no sostiene 10 Hz; el guardado síncrono domina el p95 → feature 002 etapa A (sin clon por paso, guardado fuera del paso) y arreglo de la carga (memoria de definiciones).

**Arreglo de la carga (12:44, `6d16dc3`)**: `Store.load()` no hospedaba la transacción del archivo de tecnología, así que el archivo descartaba sus pruebas en cada lectura y recorría todas las definiciones por cada referencia de cada ejecución (O(ejecuciones × definiciones)). Con `beginHostTransaction`/`acknowledgeHostCommit` como en `save()`: la misma copia del mundo público (49 MB, tick 10 180, 35 hab, 256 recetas, 13 710 ejecuciones) carga en **3,3 s** (antes 468 s). Suite completa de `207ca8d`: 781 tests, 778 ok, 0 fallos, 3 saltados (CUDA).

### Fase 6 · residuales de la revisión T041 (13:12, fusión `a0d6ae5`; 5 tareas en worktrees con revisor adversarial Opus, 5/5 aprobadas)
- **R1 (SC-004 honesto)**: el BFS de `distanciaMediaAgua` ya no siembra con el mar; `regionesSinAgua` cableada en `worldStatistics` y en el resumen del laboratorio. Semilla 51926: 3,97 antes y después (esa región no tiene océano cargado); fixtures sintéticos: mar contiguo sin agua potable → distancia −1 (centinela), `regionesSinAgua` 1; con una charca → distancia 2, 0.
- **R2 (persistencia)**: la cadena de respaldo 0 → 1 → 2 se lee de verdad (antes el rescate borraba el respaldo que lo salvó y el segundo arranque fallaba «Snapshot missing… in every backup slot»); los `WorldParams` viajan en la instantánea y `createApp(params)` recibe `CARTA_PARAMS` antes de generar el mundo (precedencia: instantánea < CARTA_PARAMS < cadencia impuesta por `main.ts`; documentada en REGLAS §Parámetros). Control bit a bit: 600 pasos, semilla 51926, digest `ae033f424f2da464` idéntico. `/health` expone `respaldo:{slot, retrocesoSegundos}` cuando arranca desde un respaldo.
- **R3 (longevidad)**: `cuerpo.longevidadBaseDias`, `longevidadPorResiliencia`, `longevidadPorActividad` y `senescenciaInicioFraccion` ahora se leen (ley validada al fijar los params: «Ley de longevidad imposible» en vez de `RangeError` a mitad de corrida); rangos acotados a los que no degeneran la ley (base ≥ 4 d, actividad ≤ 8, inicio ∈ [0,25, 0,99]) tras 24 000 combinaciones × 2 000 genomas sin roturas. Control 3 días con defaults intacto. **Barrido R7** (4 réplicas × 6 días, base 8 vs 11): población d6 32,3 vs 34,0, nacimientos 19,5 vs 21,5, senescencia 0 en las 8 réplicas (6 días no alcanzan); 3 de 4 semillas tocaban el tope `poblacion.maxima` — la meseta la causaba el tope, hoy retirado (T044). Propuesta pendiente: subir `longevidadPorResiliencia` 4 → 8–12 para desincronizar la ola de fundadores (no aplicada).
- **R4 (kernel)**: topología rotando 680 → 279 ms (−59 %), caché caliente 153 → 134 ms (−12 %), teselas de mundo vivo 102 → 89 ms (−12 %), digest idéntico en 18 procesos; `stepEcosystem` es el 6,9 % del paso, así que `tests/world.test.ts` no cambia de forma medible (140 vs 141 s de mediana; el −16 % reclamado en la primera ronda se retiró: comparaba una corrida con `--cpu-prof`). La ley logística de la vegetación se midió: no contradice REGLAS.md (no se tocó).
- **R5 (cliente)**: `Landscape` decide dpr/fps por `options.modo` (completo: dpr ≤ 3×; observador: ≤ 1,5× y fps bajo), con tests puros.

### Extinción en producción · mundo del 12:04 (`da1e631` → `99fac6d`), observada a las 16:24 (tick 138 188, día 58)
El mundo corrió 3,8 h a 10 Hz (el ledger llevaba una hora estimada mal; las horas reales van ~2,5 h por delante). Resultado: **quedan 2 habitantes (S e I, protegidos)**. `legacy`: 40 muertes, **todas por senescencia**, entre el tick 25 303 (día 10,5) y el 69 677 (día 29); edad al morir mín 25 932 ticks (10,8 d), media 38 071 (15,9 d), máx 48 126 (20,1 d); generación máxima 2. La población había tocado el tope de 40 (build sin gobernador) hacia el día 6 y ningún nacimiento repuso a la ola de fundadores y primera generación: la ley calibrada (R14: base 11 d + 4·resiliencia + actividad; inicio al 75 %) sincroniza la vejez de una cohorte nacida en 6 días, y `fertile()` exige reservas ≥ 0,1 por cabeza, que el entorno de cuencas 0,4 apenas da (R3: reserva per cápita 0,03–0,10). Es exactamente el SC de T032 («ninguna réplica se extingue a 25 días») que no se había medido: **falla**. Acciones: (1) restaurar el respaldo del día 5 (`world-20260919-1222-predeploy3`) bajo el build `a0d6ae5` (sin tope, gobernador); (2) barrido T032 en marcha (8 semillas × 30 días × `longevidadPorResiliencia` 4 vs 12, `artifacts/lab/t032-*`), hipótesis de R3: la dispersión de la longevidad rompe la sincronía; (3) el gobernador mide p95 con el guardado dentro del paso: con cadencia 20 el p95 es el coste del guardado (350–500 ms) y bloquea nacimientos permanentemente a 40 habitantes → ruling R19: cadencia 100 (10 s; el p95 de 120 pasos deja fuera el único guardado de la ventana).

### Quinto despliegue · 16:27 · build `d7a6bf4` (= `a0d6ae5` + R19) · mundo del día 5 restaurado
Corte de 8 s (carga 3 s). El mundo extinto queda en `data/world-20260919-1627-extinto-dia58.sqlite` (735 MB: 214 468 ejecuciones de tecnología, 392 MB; `chunks` 49 MB; sin poda del archivo de tecnología — hallazgo del mapa de persistencia de la 002). Medido a los 60 s con la torre cargada por el barrido T032 (16 procesos, load 17): tick 10 421 → 11 079, 35 habitantes, `tickHz` 9,5, paso 41–80 ms, p95 76–79 ms, guardado 420–450 ms cada 100 pasos (el primero del proceso 16 s por la revisión completa), proyección 30–55 ms, `regionesSinAgua` 0,02–0,07, **gobernador `activo:false`** (p95 > 50 ms): los nacimientos esperan a que baje la carga. Suite completa de `d7a6bf4` pendiente hasta que termine el barrido (las suites tocadas por R19: 39/39).

### Barrido T032 (parcial) · `artifacts/lab/t032-20260919-1636-30d` · 30 días · sin tope de población (build d7a6bf4)
La sesión murió a las 17:17 del 19 (con ella el tmux y el servidor público) y el barrido quedó a medias: con `cuerpo.longevidadPorResiliencia=4` (default) llegaron a ≥ 28 días 4 semillas; las de resiliencia 12 no terminaron. Resultado a 28–30 días: **seed-1 población 284** (360 nacimientos; muertes 46 sed / 8 exposición / 38 senescencia), **seed-6 130** (179 nac.; 9/10/46), **seed-7 115** (138 nac.; 0/11/28), **seed-4 extinta** (2 vivos: S e I; 15 nac.; 20 sed / 6 exposición / 3 senescencia; cae de 20 a 3 entre los días 9 y 15 por sed). Lectura: **sin el tope de 40 la población se reemplaza y crece** (3 de 4 semillas ×7–18 en 30 días, ≥ 3 generaciones) — la extinción del mundo público la causó el tope, no la ley de senescencia; el riesgo residual es la **sed** en semillas con poca agua cerca del origen (seed-4), coherente con `agua.cuencas` 0,4 recién hecho real (T035/R1). Pendiente T051: repetir con 8 semillas completas, medir sed por semilla contra `regionesSinAgua` y decidir si el origen garantiza una reserva (exención) o si se sube `cuencas`.

### 2026-09-21 · caída de dos días y arranque con 478 MB
El servidor público quedó parado desde el 19 a las 17:17 (la sesión y el tmux murieron con el apagado; la torre se reinició el 20 a las 09:16 y 09:33 y el 21 a las 04:16) hasta el 21 a las 18:10. Al recrear el tmux: carga de 478 MB (133 710 ejecuciones) en 44 s; el mundo estaba en el día 16 con 21 habitantes (12 muertes, día 10,6–15,3). **Primer guardado del proceso: 102,9 s** (revisión completa `assertWorld` sobre 5 k recetas, superlineal) con `tickHz` 1,04 durante ese minuto; después 9,5 Hz, paso 30 ms, guardado 567 ms cada 100 pasos, p95 49–52 → gobernador oscilando en el umbral. Arreglo: `deepValidationDue(saves, verifiedByLoad)` — `load()` ya aplica `assertWorld` entero, el guardado 0 no lo repite (cadencia de 10 intacta). Propuesta operativa: `docs/ops/atlas-servidor.service` (hoy `scripts/systemd/atlas-servidor.service`; unidad `systemd --user`) para sobrevivir a reinicios.

### 2026-09-22 · T109 — instrumento `scripts/curva-techo.mts` (el techo que impone el hardware)

Instrumento nuevo (`npm run techo -- --seed S --hilos N --gpu "…" --escala habitantes|teselas --hasta N --salida <dir>`) que hace crecer la escala del mundo hasta que el p95 del paso (ventana de `GOVERNOR_WINDOW_STEPS`=120, el MISMO `RollingStepPerformance` que usa el gobernador de producción, `src/server/governor.ts`) toca `gobernador.presupuestoMs`. Los sintéticos son clones estructurales de un fundador `neighbor` real (misma vía que `createWorld`, sin fábrica de personas paralela); igual que `scripts/lab/replica.ts`, adjunta SIEMPRE un `Store` temporal (con `persistencia.cadaTicks=1`, el default real de producción: «el paso» que mide el gobernador incluye clon + simulación + guardado). Tests: `tests/curva-techo.test.ts` (6/6), incluida la reproducibilidad de la secuencia de escalones entre dos corridas con la misma semilla (salvo tiempos) y que el criterio de parada real es cruzar el presupuesto, no agotar `--hasta`.

**Curva de HOY** (`--seed 51926 --hilos 1 --escala habitantes --hasta 8192`, SHA `694f6b6`, fichero `artifacts/lab/t109-curva-techo-20260922/curva.json`, no versionado — `artifacts/` está en `.gitignore`): **1 punto** — a 16 habitantes (la población de partida de `createWorld`, sin crecer todavía) el p95 YA toca el techo: `p50=29,19 ms`, `p95=63,12 ms` > presupuesto 50 ms, `tickHz=30,84`, `teselasActivas=2048`, `tesela/habitante=128`, `fraccionSerial=1` (no hay backend paralelo hoy, `--hilos`/`--gpu` se registran igual: `motor.hilos=1`, `motor.gpu=[]`). `motivoParada: "presupuesto"`. Corrida con `load average` de la torre en **39–45** sobre 32 hilos (varios worktrees hermanos de esta misma noche de sprint compitiendo por CPU: T103/T107/T108, barridos de laboratorio, `world.test.ts`, etc.) — el guardado con `Store` (dominante en el paso, ver nota de `scripts/lab/README.md#Rendimiento`) es sensible a esa contención, así que el techo medido aquí es el de **esta torre compartida en este momento**, no un límite del motor en sí.

**Corridas de validación con carga más liviana** (mismo instrumento y semilla, momentos previos de esta misma sesión, sin `--hasta` forzando el corte): la curva SÍ escala — 16 hab → `p50=12,49/24,34 ms`, `p95=28,55/48,85 ms`; 32 hab → `p50=20,59 ms`, `p95=36,97 ms`; 64 hab → `p50=28,2 ms`, `p95=50,06 ms` (techo). Confirma que el instrumento mide una curva real (crece con la población, no un artefacto fijo) y que su primer punto es del mismo orden de magnitud que el `p50=5,52 ms`/`p95=21,38 ms` medidos por `scripts/lab/replica.ts` para la misma semilla y escena de partida (16 habitantes, `DEFAULT_PARAMS`) — no idéntico porque las ventanas de medición difieren (120 pasos frescos desde el arranque aquí; 2400 pasos de un día completo, con el motor ya caliente, en `replica.ts`).

**Control** (regla 5, ficheros permitidos de T109 no tocan `src/world`): `digestoCanonico` intacto por construcción — `git diff --stat` contra `694f6b6` solo muestra `scripts/curva-techo.mts` (nuevo), `package.json`, `scripts/lab/README.md` y `tests/curva-techo.test.ts`; el `digest` sha256 de `src/world/*.ts` que el propio `curva.json` reporta (`bfeb6ae4f06e537e68c5e037f97fbc3bb35002720c5122a6ad6fb8ee7f78e534`) es el mismo de antes de esta tarea.

**Addendum — revisión adversarial (mismo día):** se verificaron con reproducción real los tres hallazgos y se corrigieron los dos reales:
1. **Confirmado y arreglado** — `tests/curva-techo.test.ts` solo comparaba el primer escalón entre dos corridas con la misma semilla. Se fortaleció para comparar TODOS los escalones que ambas corridas alcanzaron (no solo el 0), manteniendo la tolerancia solo en el número de escalones (el punto donde el p95 cruza `presupuestoMs` sí depende del ruido de esta torre compartida, verificado empíricamente: dos corridas del mismo comando en paralelo dieron 1 y 2 puntos; dos corridas secuenciales dieron 2 y 2 puntos idénticos salvo tiempos).
2. **Plausible y arreglado** — `agregarAnclasSinteticas` (escala teselas) usaba `cloneWorld`+`stepWorld` por ancla, avanzando `world.tick` sin medir (1 tick por ancla). Se sustituyó por una llamada directa a `maintainRegions(world, context)` (la misma función que `stepWorld` invoca internamente para activar/retirar chunks), que no toca `tick` ni corre ecología/fauna/demografía. Verificado: una corrida a `--escala teselas --hasta 65536` (semilla 51926) pasó de `tick` 120→242 (2 anclas, +2 ticks de calentamiento) ANTES del arreglo a `tick` 120→240 (+0 ticks de calentamiento) DESPUÉS, con el mismo par de puntos (2048/3840–3852 teselas) y sin ninguna violación de invariantes (`assertWorld`/`assertCommon` verdes en cada `store.save`).
3. **Confirmado y arreglado** — `tickHz` medía el lapso desde el ARRANQUE del primer paso hasta el ARRANQUE del último, omitiendo la duración propia de ese último paso (sesgo optimista, ~0,8 % en una ventana de 120 pasos de ~30 ms). Se corrigió a arranque-del-primero → FIN-del-último (arranque + duración), dividiendo por los 120 pasos completos en vez de 119 intervalos. La cifra `tickHz=30,84` de la «Curva de HOY» arriba quedó calculada con la fórmula VIEJA (sesgada al alza en ese ~0,8 %); no se re-mide esa curva puntual porque el sesgo es pequeño y la torre ya no reproduce la misma contención — el número queda como estaba, con esta nota, en vez de fabricar una repetición no comparable.

Verificación: `npm run typecheck` verde y `npx tsx --test --test-timeout=60000 tests/curva-techo.test.ts` 7/7 en 5 corridas consecutivas tras el arreglo.
