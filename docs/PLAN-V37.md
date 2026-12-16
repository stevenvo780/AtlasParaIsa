# Plan V37 — Cimiento, Sonido Espacial Vivo, CUDA y Neuroevolución

> **Estado:** aprobado en intención por Steven el 16-dic-2026; **en pausa hasta disponer de cuotas frescas** y acumular varios días de datos reales del mundo vivo V36 (`v36-20261216-1224` en `kratos`). Este documento no cambia reglas, interruptores ni código.
>
> **Brújula y contexto:** manda la [meta viva](META-VIVA.md) y la [constitución](../.specify/memory/constitution.md) (v2.1.0, Principios I–VIII). Los contratos detallados de arquitectura y las fórmulas ya estudiadas viven en [DISENO-V37-BORRADOR.md](DISENO-V37-BORRADOR.md); el catálogo completo de los 19 hallazgos reproducidos está en [auditoria-grok-v36.md](archivo/auditoria-grok-v36.md) y fijado como caracterización en [tests/grok-repro-hallazgos.test.ts](../tests/grok-repro-hallazgos.test.ts). El estado servido en producción se consulta solo en [ESTADO.md](ESTADO.md).

## 1. Línea base observada en V36 vivo (16-dic-2026, `kratos`)

Antes de abrir V37, V36 (`e19bfbed`, mundo `v36-20261216-1224`, 16 dueños + GPU 0 RTX 5070 Ti) corre sano sin recargas ni violaciones:

| Corte | Dato real observado |
|---|---|
| Vivo (`/health`, `T137.681`, día `57,37`) | `8,51 Hz`, guardado durable `695,1 ms`, `0` recargas, `0` duras, `0` blandas, `7,0 GiB` RSS, `630 %` CPU total (`57,3 %` de la torre ociosa). Hilo principal/cinta al `65,6 %`, 16 dueños al `22–34 %`. |
| GPU en vivo (`kratos`, día `57,37`) | GPU 0 RTX 5070 Ti al `13 %` (`37,8 MiB` VRAM, `168.926` lotes aceptados, `0` rechazados/respaldos, solo `2` dueños por encima de `loteMinimo=256`). GPU 1 RTX 2060 al `0 %`. |
| Respaldo sellado (`T107.200`, día `44,67`) | `83` mortales (`G4–G7`, mediana `G5`), `79,5 %` senescencia, `0` deshidratación, `2` inanición; `55,8 %` del núcleo con alimento (`comidaMedia 0,2149`, `114` cultivadas, `203` senderos); `967` obras (`0` vacías, `281` con cobijo, `6.752` reparaciones, `739 kg` comida almacenada, `295,6 kg` consumida), `7` planos (`areaMaxima 2`, `generacionMaxima 3`, `usosMaximo 2.829`); `6` comunidades (`30,1 %` afiliados), `253` cooperaciones, `228` enseñanzas, `160` conflictos, `83` recetas perdidas y `32` redescubiertas; `formaCruz: false` (`sensibilidad: consistente`). |
| Pistas abiertas en día `44,67` | **Peces:** `0` activos en día `45` (había `14` en día `26` de Puerta V30(c)); **Oficio+obra:** `17,65 %` en corte (`12,16 %` acumulado, objetivo T07 `≥ 20 %`); **Calzadas:** `pavimentadas = 0` (`≥ 0,5`) pese a `274` `roadsPaved`; **Obras multi-celda:** `tamanoMaxCeldas = 1` pese a `planos.areaMaxima = 2`. |

## 2. Datos a recoger de V36 antes de ejecutar V37

Mientras el mundo público V36 sigue corriendo varios días sin tocarlo, recoger con [resumen-mundo-maduro.mts](../scripts/ops/resumen-mundo-maduro.mts) (solo lectura sobre respaldos sellados) y `/health`:

1. **Curva demográfica y de ecología (días 60, 100, 150+):** población mortal, generaciones activas, causas de muerte, `ecologiaNucleo.comidaMedia`, `porcentajeConComida` y evolución de `obraOficio` (comprobar si T07 supera `20 %` sostenido al madurar).
2. **Fauna acuática y caminos:** confirmar si los peces reaparecen o se extinguieron de forma definitiva y en qué tick cayó el último; comprobar si `pavimentadas` (`≥ 0,5`) llega a aparecer con mayor tránsito o si `P2-02` / los umbrales impiden consolidarla.
3. **Techo real de ritmo y hardware a alta población (`> 1.000` y `> 2.000` habitantes):** `ticksPorSegundo`, `ultimoGuardadoMs`, RSS, % CPU del hilo principal/cinta frente a los 16 dueños, cuántos dueños superan `loteMinimo=256`, uso real de GPU 0 y crecimiento en disco de la cinta CNT2 (`topeBytes = 50 GB`, reserva `4 GiB`).
4. **Planos y multi-dueño:** comprobar si `tamanoMaxCeldas` pasa de `1` y cómo evolucionan `planos.usosMaximo` y `generacionMaxima` tras épocas largas.

Esos datos ajustarán las prioridades de `V37-F2` y dimensionarán `V37-F5` antes de escribir el primer kernel CUDA.

## 3. Arquitectura de ejecución (2 olas, 6 frentes disjuntos)

Reglas de ejecución ([GOAL.md](../GOAL.md), [constitución](../.specify/memory/constitution.md)): máximo 4 ramas concurrentes con ownership estrictamente disjunto, cero cambios sin puerta preregistrada, revisión cruzada obligatoria por un modelo distinto al autor y respeto total a la lista de modelos permitidos en [AGENTS.md](../AGENTS.md).

### Ola 1 — Cimiento, Sonido Espacial Vivo y Deuda Estructural (4 frentes en paralelo)

| Frente | Alcance exacto (archivos disjuntos) | Objetivo | Criterio de cierre |
|---|---|---|---|
| **V37-F1 · Reunión multi-dueño y química (`P1-01..P1-07`)** | `src/world/motor/reunir.ts`, `src/world/chemistry.ts`, `src/world/inventions.ts`, `src/world/whispers.ts`, `src/world/actuar/gestos.ts`, `tests/grok-repro-hallazgos.test.ts` (sección P1) y pruebas nuevas | Cerrar los 3 bugs que rompen `assertWorld` (`P1-02` susurros `≤ 32` sin resurrección, `P1-03` recordatorios por `memoryId` e invitaciones `slice(-8)` por orden de alta, `P1-06` `maxTemperatureTier` con `Math.max`) y los 4 de corrupción silenciosa (`P1-01` `fundirPlanos` con deltas de `uses` y `usefulness` ponderada según [DISENO-V37-BORRADOR.md](DISENO-V37-BORRADOR.md#frente-v37-3-bug-multi-dueno-de-blueprints-uses), `P1-07` series `F*`/`L*` en registro compartido y fusión por firma, `P1-04` `lastGestureTick` máx + cooldown global, `P1-05` `places` unificados en chunks). | 7/7 casos P1 invertidos a comportamiento corregido, `h=1` reproducible, `h=2` pasa `assertWorld` y conserva `uses`/fórmulas tras guardar y reabrir época. |
| **V37-F2 · Materia, fauna y decisión (`P2-01..02`, `P3-01..03` + diagnóstico peces/empedrado)** | `src/world/actuar/trabajo.ts`, `src/world/actuar/mover.ts`, `src/world/decision/fauna.ts`, `src/world/decision/personas.ts`, `tests/grok-repro-hallazgos.test.ts` (P2–P3) y pruebas nuevas | Búfer dinámico de cadáveres en caza (`P2-01`, `Float64Array(n)`), desgaste de empedrado con `previo + pagado` (`P2-02`), prioridad hambre vs sed en fauna V23 (`P3-01`) y ruta legada (`P3-02`), comer a 0 pasos con fatiga `1` (`P3-03`), más diagnóstico y corrección local (si procede por ley física) de la desaparición de peces y el firme de calzadas observados en V36 día 45. | 5/5 casos P2–P3 invertidos a verde, balance exacto de átomos y energía en `h=1` y `h=2`, 0 violaciones duras. |
| **V37-F3 · Cinta, servidor, protocolo cliente y 5 cruces de capa (`P4-01..04`, `P5-01..03`)** | `src/server/cinta/{escritor,catalogo,poda,lector}.ts`, `src/server/{lock,app}.ts`, `src/client/{connection,dvr-player,tile-cache}.ts`, los 5 cruces de [auditar-calidad.mts](../scripts/ops/auditar-calidad.mts) (`shared/types.ts`, `base-pesos-corte.ts`, `personas-corte.ts`, `validar.ts`) y pruebas P4–P5 | Presupuesto `topeBytes` + `RESERVA_DISCO` antes de cada lote en `sembrarDormidas` (`P4-01`), exponer `lagunas_poda` con `nivel` en `meta().lagunas` (`P4-02`), distinguir errores reales de `world.lock` (`P4-03`), no vaciar `archiveQueue` ante un digest malo (`P4-04`), pedir `resync` y no acusar ticks retrocedidos (`P5-01`), avanzar borde vivo sobre laguna conocida (`P5-02`), sello `Float64Array` para ticks `≥ 2³¹` (`P5-03`) y eliminar las 5 violaciones de frontera de capa. | 7/7 casos P4–P5 invertidos a verde y `npm run audit:calidad` con **`0` violaciones de capa**. |
| **V37-F4 · Paisaje Sonoro Espacial Vivo (100 % frontend, 0 % impacto al motor)** | [src/client/soundscape.ts](../src/client/soundscape.ts), gancho de `tileCache` + cámara en [src/client/game.ts](../src/client/game.ts), [tests/v23-soundscape.test.ts](../tests/v23-soundscape.test.ts) y nueva suite espacial | Reescribir la escena acústica del navegador para que suene fielmente **lo que estás viendo al moverte y hacer zoom**, con **0 cambios en `src/world/` y `src/server/`** (detalle en § 4). | Reacción inmediata al pan/zoom en DVR y en vivo, pasos/fauna/oficios audibles y espacializados, `≤ 12` voces simultáneas, Puerta Visual V30(b) y Verdad UI V34 en verde. *(Nota: por ser 100 % frontend, puede desplegarse aparte sin reiniciar el mundo V36 si Steven lo prefiere.)* |

### Ola 2 — Hardware CUDA y Laboratorio de Neuroevolución (sobre Ola 1 integrada y limpia)

| Frente | Alcance exacto | Objetivo | Puerta de adopción (Principios II y V) |
|---|---|---|---|
| **V37-F5 · Aceleración CUDA + Perfilado de escala real** | `native/atlas-gpu/kernels/quimica_suelos.cu`, `native/atlas-gpu/addon.cc`, [src/world/gpu/materia-gpu.ts](../src/world/gpu/materia-gpu.ts), `src/world/gpu-nativo/*` ([README del addon](../native/atlas-gpu/README.md)) | 1) Perfilar primero el respaldo maduro real (`3.110` hab. de V35 d115 y/o el respaldo maduro de V36) para medir cada milisegundo real (`quimicaSuelos`, `crecer`, `percepcion`, `cinta`, `guardado`). 2) Implementar Peldaño 1 de [DISENO-V37-BORRADOR.md](DISENO-V37-BORRADOR.md#frente-v37-2-aceleracion-cuda-mas-alla-de-percepcion): kernel CUDA `--fmad=false` para química de suelos devolviendo tripletas `(a, b, veces)` que el dueño aplica vía `arena.aplicar` (la GPU nunca escribe `ArenaLotes`). 3) Evaluar calibración de `loteMinimo` y reparto a la segunda GPU (RTX 2060, hoy `0 %`) si aporta ganancia neta. | Solo se activa en el perfil de producción si el banco ABBA maduro en `kratos` mejora el ritmo real sobre CPU, conserva `0` violaciones del libro y degrada a CPU en el mismo tick ante OOM/plazo. Sin ganancia real, no se conecta (Principio V). |
| **V37-F6 · Experimento preregistrado de Neuroevolución (laboratorio aislado)** | `scripts/lab/neuroevolucion-v37.mts`, señal visual de `policyDelta`/`prePolicyScore` en inspector (`src/client/`), pruebas en `h=1` | Ejecutado **solo después** de cerrar Ola 1 (per [CIENCIA.md](CIENCIA.md#neuroevolución-después-de-afinar-el-mundo), nunca seleccionar políticas sobre bugs del motor). Usa la red 12→8→12 (`PolicyGenome`, 212 pesos, `PolicyPlasticity`) ya presente y apagada (`politicaPeso=0`) en réplicas de laboratorio aisladas aprovechando ambas GPU, comparando 3 brazos en `≥ 4` semillas reservadas × `30–60` días: **A)** selector actual (`politicaPeso=0`), **B)** herencia neutra (`politicaPeso>0`, sin plasticidad), **C)** herencia + `aprendizajeCausal=true`. S e I quedan fuera del éxito demográfico; sin LLM en el tick. | `politicaPeso` permanece en `0` en producción salvo que B o C superen al control A en continuidad mortal, oficio, mantenimiento y diversidad sin degradar M1–M6 ni el digesto de `h=1` en `politicaPeso=0`. |

## 4. Especificación de V37-F4 — Paisaje Sonoro Espacial Vivo (100 % cliente)

Diagnóstico confirmado en [src/client/soundscape.ts](../src/client/soundscape.ts) y [src/client/game.ts](../src/client/game.ts):

1. **Ceguera al panear en DVR:** `analyzeSoundscape` lee `world.tiles` (que queda desfasado o vacío al mover la cámara en cinta) en vez de muestrear las teselas visibles reales desde `tileCache`.
2. **Viento plano que tapa el resto:** `wind` arranca con piso `0,14 + altitudeWind`, multiplicado por `BED_LEVEL.wind = 3,1` y curva `v^0,6`, aplastando el contraste entre bosque, pradera, montaña, agua y aldea; además las camas son mono-centradas y no se desplazan en estéreo al cruzar un río o asentamiento.
3. **Sin pasos ni movimiento:** no se comparan posiciones `(x, y)` de personas y animales visibles entre fotogramas; el `82 %` de las acciones (`eat`, `explore`, `rest`, `hunt`, `approach`) no emite ningún sonido y el tope global de foley es `1` golpe cada `700 ms`.
4. **Hogar y fauna V23 desconectados:** `hearth` busca solo campos legados (`components.includes('hearth')`), ignorando fuegos y procesos V23; la fauna fuera de lobos de noche suena como un único tono genérico.

Diseño objetivo (cero bytes extra de red, cero cambios en `src/world/` y `src/server/`):

- **Lectura directa del encuadre en `tileCache`:** al panear o hacer zoom, las camas de terreno (agua/orilla/mar, brisa de pradera, viento de montaña/bosque, lluvia, aldea, fuego) se recalculan sobre las teselas realmente visibles y calculan un centroide X ponderado para **panear en estéreo** agua, fuego y asentamientos respecto al centro de la pantalla.
- **Contraste real por bioma y altura:** bajar el piso de viento base y escalar la atenuación por zoom para que alejarse suene a altura abierta y acercarse revele el detalle del lugar exacto en pantalla.
- **Pasos por superficie:** seguir desplazamientos `(Δx, Δy)` de ciudadanos dentro de la cámara para disparar pisadas suaves paneadas según la tesela pisada (hierba, tierra, calzada de piedra, orilla húmeda o interior de obra/refugio).
- **Fauna diferenciada por especie y conducta:** ciervo (trote/ramas), jabalí (hozar/gruñido), liebre (salto en hierba), zorro (ladrido breve), lobo (gruñido/jadeo de día y aullido de noche) y peces (chapoteo en agua), con intensidad según proximidad y zoom.
- **Foley V23 real y polifonía acotada:** madera/piedra en construcción y reparación (`faseObra`), forja/herramientas/fuego real en `proceso`, caza activa, trueque y actividad social; presupuesto estricto de `≤ 12` voces simultáneas y actualización ligera (`~8–10 Hz`) para mantener el coste en navegador por debajo del `1–2 %` de CPU incluso en móvil.

## 5. Puertas preregistradas antes de publicar V37

Toda entrega de V37 deberá cerrar en verde las puertas fijadas en [VALIDACION.md](VALIDACION.md) y en la matriz de [DISENO-V37-BORRADOR.md](DISENO-V37-BORRADOR.md#plan-de-pruebas-y-preregistro-de-puertas):

- `npm run typecheck`, `npm run lint:strict` (`0/0/0`), `npm run audit:calidad` (`0` violaciones de capa), `scripts/check-links.ts` (`0` rotos) y `npm run build` en worktree aislado.
- Los 19 casos de [tests/grok-repro-hallazgos.test.ts](../tests/grok-repro-hallazgos.test.ts) actualizados a aserciones de comportamiento corregido + `A9` en `h=1` (`digestoCompleto` bit a bit, `0` duras).
- **Panel corto canónico `12 × 30 d` (M1–M6)** con `0` violaciones duras y blandas `≤ 1e-6`.
- **Puerta V30(a)** ABBA con visor WS sobre respaldo maduro, **Puerta V30(b)** visual (`≥ 75 %` móvil libre, `0` solapes/errores), **Puerta Verdad UI V34** (`60/60` vistas, `0` hallazgos) y **Puerta V30(c)** madura tras recarga limpia (incluyendo `usosMaximo` multi-época y `formaCruz: false`).
- **Carta intacta:** S e I, texto de apertura y recuerdos aprobados no se modifican sin instrucción directa de Steven.
