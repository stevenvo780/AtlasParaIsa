# Validación

Cómo se acepta un cambio bajo la [constitución](../.specify/memory/constitution.md) 2.0.0. El mundo público es irrepetible. Las pruebas que exigen la misma corrida usan el modo de un solo hilo (`T=1`), sin GPU y con semilla explícita. Los umbrales se fijan antes de tocar el código. Cada métrica se cierra en cumple, falla o desconocido, y desconocido no aprueba. El registro va a [EVIDENCIA.md](EVIDENCIA.md) con SHA, semillas, réplicas, duración y límites.

## Invariantes

Se comprueban en la suite y, por muestreo, en el mundo que corre. Son duras la conservación de átomos, la energía según el libro, nada negativo ni no finito, las referencias válidas, los identificadores únicos y la coherencia de población y fauna con sus índices. Una blanda se corrige y se cuenta. Una dura deja línea en la bitácora de invariantes. En una puerta: 0 violaciones duras, y blandas a lo sumo 1e-6 por comprobación de región.

## Propiedades, en un solo hilo con semilla

Las pruebas por propiedades corren en `T=1`, sin GPU y con semilla explícita. La entrada sale de esa semilla. Si una falla, imprime la semilla: en este modo, dos corridas con la misma semilla dan el mismo resultado, y el digesto de prueba sirve para comprobarlo. Un caso que se ejecuta con varios hilos o con GPU se repite tres veces y falla si falla alguna, porque ahí la corrida ya no se repite.

Cubren, como mínimo: un paso que conserva las invariantes; la ida y la vuelta de guardar y cargar; la restauración tras un fallo inyectado; acumulados que no decrecen e identificadores únicos; la conservación de átomos en una secuencia de operaciones; y un mundo que sigue siendo válido si la GPU se apaga a mitad de un paso.

## Panel corto, antes de publicar

4 semillas × 3 réplicas × 30 días. Semillas: 51926, 19104, 19101 y 19103. Una réplica es otro arranque del mismo mundo. Fuera del modo de un solo hilo, la misma semilla no repite la corrida. Son doce corridas. Un día de mundo son 2.400 ticks.

| | Umbral |
|---|---|
| M1 | 0 de 12 extinciones de mortales antes del día 30 |
| M2 | población mortal ≥ 16 el día 30 en ≥ 10 de 12, y el mínimo de los días 20 a 30 ≥ 8 |
| M3 | recambio (C2) y causas de muerte legibles con balance exacto (C6) |
| M4 | log₂(población del día 30 / población del día 15) dentro de [−1, +4] en ≥ 11 de 12; si no, revisión humana |
| M5 | 0 violaciones duras; blandas ≤ 1e-6 por comprobación de región |
| M6 | 0 pasos de más de 30 s; memoria residente ≤ 70 % de la RAM |

M1 informa y no cierra la puerta mientras la cohorte fundadora sea una sola generación de la misma edad: esa extinción temprana ya ocurre con las leyes anteriores. Cuando el arranque ya no dependa de esa cohorte, M1 vuelve a ser umbral duro.

Doce corridas ven una rotura grande. Con 0 extinciones, la cota superior al 95 % de la probabilidad de extinción queda cerca del 22 %. Una regresión fina puede no verse.

## Panel largo, después de publicar

8 semillas × 60 días, con los criterios C1 a C8 de [criterio-terminado.mts](../scripts/lab/criterio-terminado.mts): supervivencia, recambio, generaciones, cooperación, conflictos, muertes, tecnología y diversidad. Corre en el laboratorio después de publicar la versión en su mundo nuevo. No sustituye al panel corto.

## Un fallo que no se puede reproducir

La corrida pública no se repite. La bitácora de invariantes señala el tick, la regla y la región. El volcado del estado en la violación, los pasos recientes y la cinta dejan ver lo ocurrido. Para estimar si vuelve a pasar se recarga el guardado anterior y se avanza hasta ese tick N veces, en un solo hilo y con más hilos. El informe es una fracción: «ocurre en k de N».

## Puerta V30 (obligatoria desde V30)

Ninguna publicación pasa sin las tres subpuertas, con umbrales fijados antes
de tocar el código y resultado en cumple / falla / desconocido (desconocido
no aprueba). El registro va a [EVIDENCIA.md](EVIDENCIA.md) con SHA, respaldo,
semillas y límites.

### (a) Rendimiento con visor conectado

Banco de rendimiento con un visor WebSocket conectado sobre una copia sellada
de un respaldo maduro (no un mundo recién nacido): pasos/s y p95 de paso y de
peticiones del visor, guardado durable confirmado y 0 recargas. Se compara
contra el perfil anterior; una regresión sin explicación es falla.

### (b) Puerta visual automatizada

`npx tsx scripts/ops/puerta-visual-v30.mts --url <http://…> --password <pass> --salida <dir> --libre-movil 75`
sobre una instancia viva o de pruebas compilada con la candidata:

- Viewports y estados: escritorio `1440×900` (inicial, primer plano, zoom-out
  y ficha abierta), tableta `768×1024` y móvil `390×844`.
- Con `getBoundingClientRect()`: **0 pares de cajas HUD que se solapen**
  (área > 4 px², excluidos ancestro/descendiente) y **0 cajas cortadas**
  fuera del viewport.
- **0 recortes internos:** para cada caja HUD con `overflow`, `overflow-x` u
  `overflow-y` distinto de `visible`, es fallo si `scrollWidth > clientWidth + 1`
  o `scrollHeight > clientHeight + 1`, o si un hijo directo excede la caja
  (`rect.right > container.right + 1` o `rect.bottom > container.bottom + 1`).
  Esto caza el contenido truncado dentro de su propia caja (p. ej. la tarjeta
  «Cultiv…» de `#hud-telemetry`) que ningún solape entre cajas revela.
- **Ventana central del lienzo despejada:** en la vista inicial de escritorio
  y de móvil, el área de la ventana central (30 %–70 % en X e Y) cubierta por
  cajas HUD visibles debe ser **≤ 5 %**, indicando qué cajas la invaden. S e I
  se dibujan en el canvas `#landscape`, no en el DOM: esta ventana es donde
  viven y ninguna caja puede taparlos.
- Área libre real del canvas `#landscape`: en móvil **≥ 75 % libre**
  (valor por defecto de `--libre-movil`, ya alineado con esta puerta).
- **0 errores** de consola y de página. Salida: `informe-visual.json` y las
  capturas PNG en `--salida`; código `0` si pasa, `1` con el diagnóstico.

### (c) Auditoría de mundo maduro

`npx tsx scripts/ops/resumen-mundo-maduro.mts --base <world.sqlite> [--salida out.json]`
(solo lectura) sobre el respaldo maduro de la candidata. Se revisan, con los
umbrales fijados antes de la corrida: demografía y causas de muerte legibles
con balance; fauna cerrada tal como la calcula la herramienta (conteo por
especie y razón global de nacimientos/muertes `fauna.razonNacimientosMuertes`;
el snapshot no guarda b/d por especie, así que ninguna puerta lo exige);
obras con desglose `vacia` / `parcial` /
`terminada` / `terminadaConCobijo` / `ruina` / `ruinaConPiezas` (una mayoría
de vacías o ruinas sin reparación es falla); territorio compacto **sin forma
de cruz `+`** según la métrica de 4 brazos cardinales del informe: sobre la
unión de chunks activos y archivados (tabla `chunks` de SQLite), con centro
fijo (0,0), cada brazo (N/S/E/O) cuenta los chunks con |perpendicular| ≤ 2 y
avance ≥ 20; hay cruz si los 4 brazos tienen ≥ 10, y la banda 4 se reporta
como sensibilidad (`desconocido` si su veredicto difiere);
distribución de acciones (% básicas `eat/drink/rest` frente a obra, oficio,
cooperación y exploración; un mundo que solo subsiste sin producir es falla);
y cultura (recetas perdidas frente a redescubiertas). El informe JSON se
adjunta a la evidencia de la publicación.
