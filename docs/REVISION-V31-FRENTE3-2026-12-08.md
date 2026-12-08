# Revisión V31 · frente 3: parada `T140599`, rendimiento d58+ y obras

Rama `sprint/v31-rendimiento-refugios`, sobre `9a795e79`. Medición completa en [`evidencia-2026-12-08/v31-f3-validacion.json`](evidencia-2026-12-08/v31-f3-validacion.json).

## La parada del mundo V30.1 en `T140599`

- **Qué se vio.** `/health` devolvía `parado` (`paused`) con `tick` 140599 y `ultimoTickGuardado` 140400, doce horas después. El proceso seguía vivo y ocioso (33 hilos, ninguno ocupado) y systemd lo daba por activo. Eso es una pausa por guardado rechazado (`pausarPorGuardado`), no la caída del worker, que habría salido con 75.
- **El pico de 23,9 GiB no es del proceso.** El RSS máximo del proceso fue de 7,57 GiB (`VmHWM`). Los 23,9 GiB son el pico del cgroup, que cuenta la caché de página de la cinta (27 GB), el WAL y los respaldos. Los 5,7 GiB de swap son páginas del proceso expulsadas durante las doce horas de pausa.
- **El motivo del rechazo no se pudo identificar.** El journal de `kratos` conserva unas cinco horas y el rechazo ocurrió a las 20:48 del 7 de diciembre. Copiado el respaldo `T140400`, el mundo cruzó `T140600` y `T141200` en dos corridas con el perfil V30 y llegó a ~`T144000` con guardado completo cada 20 pasos (unos 180 guardados con la validación completa del mundo) sin ningún rechazo. El mundo público es irrepetible y la falla es rara (≈ 1 de cada 700 guardados completos). **No se corrigió la causa; se hizo observable y recuperable:**
  - `guardado-fallido.log`, junto al mundo, recibe el mensaje y la pila completos de cada guardado rechazado.
  - Si el mundo sigue en pausa tras `CARTA_PAUSA_MAX_S` (600 s por defecto), `main.ts` sale con 75 y systemd reinicia sobre el último guardado verificado (Constitución VI). **Cambio de comportamiento del despliegue: lo decide Steven.**

## Rendimiento

Banco `scripts/perf/banco-motor-servicio.mjs` sobre la copia sellada `T140400` (16 dueños, CPU), pares alternados base/rama con la torre compartida (carga 24–91):

| Pares 4 y 5 | Base | Rama |
|---|---|---|
| Hz | 7,15 · 7,23 | 7,44 · 7,48 |
| p95 del paso (ms) | 245 · 223 | 205 · 200 |
| fase `aplicar` (ms) | 29,4 · 26,5 | 18,7 · 18,7 |
| RSS pico (GiB, MiB ÷ 1024) | 5,02 · 5,07 | 4,31 · 4,25 |
| guardado durable (ms) | 1356 · 1333 (`T140600`) | 1321 · 1312 |

- **Medido.** El perfil de CPU de los 16 dueños pone el 18 % del tiempo ocupado en la emisión del fotograma de cinta. El sello de lotes del mundo con que se guardaba la proyección **nunca acertó** (0 aciertos en 100 pasos de cada dueño) y su coste lo pagaba cada paso: se quitó. Además, `arena.lotesPorRol` recorre una sola vez la lista de lotes de la celda para los roles que la proyección pide por separado.
- **Descartado por medición.** `vecinos.ts:36` pesa ≈ 0,2 % del tiempo ocupado.
- **No tocado.** La ocupación por dueño es desigual (0,93 el más cargado frente a 0,4 de media; desequilibrio 1,6 sobre el umbral 1,3). Las constantes del reparto viven en `src/shared/naturaleza.ts`, fuera de este frente.
- **Paridad.** Semilla 51926, 3 días, un hilo: la base y la rama sin el margen de pieza dan el mismo digesto (`7bbbf4c8…`); dos corridas de la rama completa dan el mismo (`d71db5e3…`). Las obras vacías no aparecen en tres días, así que esa igualdad no prueba el retiro de las heredadas (lo prueba la prueba unitaria).

## Obras y refugios

- **Causa de las obras vacías.** `construirObraMaterial` inscribía la estructura antes de saber si la primera pieza se podía preparar. Si fallaba (p. ej. una cantera según la tesela sin roca latente que arrancar), la obra quedaba inscrita sin pieza para siempre. Ahora no se inscribe, y `pasoObra` retira las vacías heredadas (el mundo V30.1 tiene 50). No mueve materia: nacen sin depósitos.
- **Desgaste.** `desprender` pierde una masa casi independiente de la masa de la pieza (depende de su superficie), y una pieza con justo la masa mínima portante (8 kg/m²) cae bajo el cobijo con la mitad de su masa. La pieza nueva se labra con el doble (`MARGEN_DESGASTE_PIEZA = 2`), pagando el doble de arranque, acarreo y colocación.
- **Resultado a 20 días** (`censo-obras.mts`, `--hilos 4`, `--hasta intentos`; una corrida por semilla y variante):

| | 51926 antes | 51926 después | 19103 antes | 19103 después |
|---|---|---|---|---|
| población | 83 | 87 | 98 | 96 |
| obras | 194 | 285 | 296 | 336 |
| vacías | 17 | **0** | 11 | **0** |
| con cobijo | 67 | **117** | 44 | **94** |
| vacías + ruinas | 46 % | 38 % | 82 % | 68 % |
| con cobijo (fracción) | 35 % | 41 % | 15 % | 28 % |
| duras / conservación | 0 / sí | 0 / sí | 0 / sí | 0 / sí |

  **Lo que no se logró:** las ruinas siguen siendo la mayoría en la semilla 19103 y la caída de «vacías + ruinas» es de 8 y 14 puntos, no una caída fuerte. El mantenimiento no da abasto: se levantan más obras (285–336) que las que 90 habitantes pueden reparar.
- **Descartado.** Solo la corrección de las vacías (`v1`), sin el margen, dejó **más** obras (338 a los 10 días frente a 167: las vacías frenaban la dispersión) y más ruinas (77 % a los 16 días). No abrir obra nueva cerca de una dañada reparable (`v4`) redujo las obras a la mitad y los refugios con cobijo (43 a los 15 días frente a 95). Ambas variantes quedaron incompletas (16 y 12–16 de 20 días) y no se rehicieron.
- **Límite.** Una réplica por semilla y variante: es un contraste de dos mundos, no una distribución (Constitución II).
