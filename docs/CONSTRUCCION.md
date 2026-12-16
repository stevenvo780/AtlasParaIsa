# Cómo construir y comprobar la primera entrega

Referencia de alcance: [objetivo rector](../GOAL.md). Referencia de comportamiento: [EXPERIENCIA.md](EXPERIENCIA.md).

Estado publicado: [ESTADO.md](ESTADO.md). Antecedente de esta guía: `03470e3`, con SQLite 4 y reglas/protocolo 6, publicada y comprobada el 6 de septiembre de 2026. Conservaba aperturas de inventario, catálogo resoluble, caché de 256 definiciones, memoria local de 32 instrucciones, cuerpo compartido e índice ecológico en CPU. Añadía al alcance de la publicación agua contenida, claros, identidad de ejecución y afinaciones de elección y lectura. El candidato **`4a05bb5`**, que no entró en esa versión, añadía journal completo y validación incremental del archivo; pasó 606/606 Node, 18/18 navegador compilado, tipos, build y smoke. [README](../README.md) conserva operaciones y [EVIDENCIA](EVIDENCIA.md#matriz-v6-cerrada-a-veinticinco-días) separa publicación, integridad y matriz V6 cerrada: 30/18/1 vecinos finales, con la tercera semilla sin recambio posible. El contenido personal y el alojamiento definitivo siguen pendientes.

La integración inicial de agua **`95ff0d2`** mantuvo SQLite 4. Sus 120 fuentes, pruebas y archivos de compilación comparados coincidieron con `eefbbe2`, validado con 496/496 Node y 17/17 E2E. La fuente conjunta para grabación pasó 567/567 Node, 18/18 E2E compilados y smoke completo. [EVIDENCIA](EVIDENCIA.md#transporte-de-agua-v6-integrado) conserva el antecedente sin atribuirle los cambios ni la observación demográfica de la versión posterior.

## Obra material vigente (V36)

Con la ley `obra` (`leyObra` en [`src/world/materia/piezas.ts`](../src/world/materia/piezas.ts), interruptor `obra`, sustituye `estructuras`) la construcción deja de ser un plano de componentes escalares. Las piezas, los depósitos y el empedrado viven en lotes. [`src/world/inventions.ts`](../src/world/inventions.ts) deriva y coloca; [`src/world/actuar/mover.ts`](../src/world/actuar/mover.ts) es el paso que puede empedrar. El Principio V de la [constitución](../.specify/memory/constitution.md) quita el tope de software. Con la ley encendida, `blueprintCap` y `structureCap` devuelven `Infinity`, y `inventarObra` no consulta el primero. Sin la ley, `blueprintCap` es `MAX_BLUEPRINTS` (64), `OPEN_WORLD_MAX_BLUEPRINTS` (4096) en mundo abierto, o `Number.MAX_SAFE_INTEGER` si la construcción es modular; `structureCap` es el tope de teselas activas en mundo abierto, o `MAX_STRUCTURES` (512).

### Derivación de planos por demanda colectiva local

`candidatosObra` arma las variaciones que puede ensayar quien tiene cuerpo y una muestra portante a la vista (en su `carga` o en una pieza de obra a `CONSTRUCTION_RADIUS`, 7 celdas): área portante al menos `AREA_OBRA_M2 * COBERTURA_COBIJO` (`1 × 0,5`) y hueco de forma menor que 1.

Los padres conocidos son `blueprint-base` y cada plano con `uses > 0` que la persona inventó, que lleva como `blueprintId` o que referencia una obra dentro de ese radio. Un plano recién ensayado nace con `uses: 0` y no engendra otra variación hasta que un uso real lo cuente. `observeUse` incrementa `structure.uses` y `blueprint.uses` solo si el beneficio es mayor que 0, y deja el desgaste en `obra.usosPendientes`.

La demanda es la de los vecinos con `cuerpo` a distancia ≤ 7 del ancla (la obra bajo los pies, o la persona). El peso de cada uno es la masa de su tejido dividida por `MASA_ADULTA_HUMANA` (60 kg) y por `1 + (d / 7)²`. Esa suma pondera fatiga (`descanso`), sed y hambre. Si el peso total es 0, no hay candidatos.

Cada variación de área (±1), compacidad, hueco, grueso o forma de la muestra se valora contra el padre. El abrigo sale de la fatiga y de la cobertura; el almacén, de `volumen` con `DENSIDAD_AGUA_KG_M3` (1000) y `SORBO_KG` (0,05) para la sed, y de `volumenSeco` con `DENSIDAD_GRANO_KG_M3` (750) y `BOCADO_KG` (0,01) para el hambre, repartidos entre los cuerpos y `TRANSITO_TICKS` (600). Entra en la lista solo si ese servicio, descontado el perímetro expuesto y el coste de colocación (`COLOCACION_J_POR_KG` = 20 J/kg), supera el del padre. `paretoCandidates` deja la frontera y ordena por eficiencia, valor y novedad.

`inventarObra` paga el ensayo en julios (`costeEnsayoObraJ`, un metro cuadrado a `MASA_PIEZA_KG_M2`) a través de `registro.insertarNuevo` y publica `Obra de N celdas` con `planoMaterial` (`area`, `compacto`, `forma`), coste escalar en cero y `uses: 0`. `inventionOpportunity`, con la ley activa, ofrece la acción `invent` cuando la reserva alcanza el ensayo más el trabajo pendiente y el mejor candidato tiene ganancia.

### Despensas de agua y de comida

`EstadoObra` guarda dos lotes distintos: `agua` y `comida` (`DepositoObra`). `prestacionesDePiezas` calcula el servicio de las piezas portantes. Con cobertura por debajo de `COBERTURA_COBIJO` (0,5) el cobijo y ambos volúmenes quedan en 0. Por encima, `cobijo = cobertura × sellado`, `volumen` es la suma del hueco sellado (`soporte × grueso × hueco × sellado`) y `volumenSeco = cobijo × celdas × AREA_OBRA_M2 × ALTURA_ACOPIO_M`, con `ALTURA_ACOPIO_M = √AREA_OBRA_M2` (1 m). En ruinas, `prestacionesObra` anula cobijo, `volumen`, `volumenSeco` y calor.

`depositarEnObra` llena cada depósito hasta su propio hueco:

| Depósito | Volumen | Densidad | Qué entra |
|---|---|---|---|
| `agua` | `volumen` | 1000 kg/m³ | solo `Parte.Agua` (`Parte` en [`src/world/materia/tipos.ts`](../src/world/materia/tipos.ts): `Agua` = 2), en cuantos de H₂O (`KG_POR_CUANTO_AGUA`) |
| `comida` | `volumenSeco` | 750 kg/m³ | especies con `provecho` > 0 para la plantilla humana y distintas de la madera; el lote con `forma` se rechaza; cada especie viaja con `Parte.Exacta` |

`masaComestibleObra` mide esos kilogramos y devuelve 0 si el lote ya tiene forma. `guardarEnObra` solo acepta un lote que esté en `quien.carga`. `guardarExcedenteDePaso` (`FORRAJEO_KG` = 0,5 kg) descarga el excedente comestible cuando el hambre es menor que 0,5. `consumirDepositoObra` bebe del lote de agua (`beber`) o ingiere del de comida (`ingerirSelecto`) y no cruza los huecos: sin `volumen` no hay agua, sin `volumenSeco` no hay comida. La lluvia captada (`FLUJO_CAPTACION_KG_M2_TICK` = 0,001 kg/(m²·tick), por la exposición climática y el cobijo) entra solo al depósito de agua.

Al derramar, el agua que no cabe en `volumen` vuelve al suelo. El grano ya depositado conserva el mayor de `volumenSeco` y `volumen`, para que una despensa heredada no pierda lo que ya ocupaba el hueco de la pieza al reabrir el guardado. Un depósito vacío se libera.

### Empedrado de paso

`empedrar` (en `inventions.ts`) tiene dos entradas. La de paso es `empedrar(c, quien, tile, true)`, llamada desde `darPaso` en `actuar/mover.ts` cuando la ley `obra` está activa, los caminos físicos también, la tesela tiene `stone` > 0 y `traffic` > `HUELLA_POR_PISADA` (0,025). Esa entrada toma la roca latente de la propia celda con `rocaDe` ([`src/world/materia/ley-mundo.ts`](../src/world/materia/ley-mundo.ts)) hasta `min(tile.stone, MASA_PIEZA_KG_M2 × AREA_OBRA_M2)` y la asienta como pieza con `FORMA_GRAVA_ASENTADA`. El índice de la carga queda en −1: la losa que la persona lleva en `carga` permanece, con los mismos cuantos. El trabajo se paga del cuerpo (`COLOCACION_J_POR_KG + C_MOVER`, `C_MOVER` = 50 J/(kg·celda) en [`src/shared/naturaleza.ts`](../src/shared/naturaleza.ts)). Si el pago no alcanza, la grava extraída queda suelta y no hay firme. El margen de calidad que aún compensa es `(0,55 − traffic × 0,45) / 0,15`; por debajo de ese ahorro, o sin roca latente real, el paso no empedra y tampoco cobra.

La otra entrada, `empedrar` sin `dePaso`, busca en `carga` un lote propio que `esPiedraDeObra` acepte y, si lo asienta, lo retira de la carga. Es la colocación deliberada de una losa llevada, distinta del firme que deja la pisada.

`calidadEmpedrado` es la fracción de la tesela cubierta por piedra de obra, en [0, 1]. Vale 0 en agua, en cobijo (`terrain === 'shelter'`) y sobre la planta de una obra. `esPiedraDeObra` exige área portante, dureza mayor que 0, clase `Unidad` y `qOxidacion` ≤ 0. Cada pieza suma `areaPortante × dureza / AREA_OBRA_M2`. `registrarEmpedrado` anota la celda; `hayEmpedradoLocal` la reconoce al pisar. `desgastarEmpedrado` fractura con el trabajo de contacto ya pagado por el paso y suelta esa materia al suelo: el firme baja, no desaparece de un golpe. `alivioCamino` suma tráfico × 0,45 y, si hay empedrado local, `calidadEmpedrado` × 0,15, con tope de alivio 0,55.

`leyObra.proyectar.tesela` publica `vista.paved` con esa calidad cuando es mayor que 0. `projectPaving` ([`src/world/proyeccion.ts`](../src/world/proyeccion.ts)) la redondea a tres cifras y no sube un valor menor que 0,5 hasta 0,5. El fotograma binario ([`src/world/motor/fotograma.ts`](../src/world/motor/fotograma.ts)) escribe la misma `calidadEmpedrado` en el campo `paved`. En el cliente, `roadKind` ([`src/client/road-geology-art.ts`](../src/client/road-geology-art.ts)) pinta calzada desde `PAVED_LEVEL` (0,5) y senda desde `DIRT_TRAFFIC` (0,25); `losasEmpedrado` cuenta de 1 a 4 losas mientras `0 < paved < 0,5`, y `paintEmpedradoIncipiente` las dibuja. El detalle visual está en [EXPERIENCIA](EXPERIENCIA.md#señales-del-lienzo).

Sin la ley `obra`, el paso escalar de `mover.ts` sigue pudiendo gastar 1 de `materials.stone` cuando el tráfico es ≥ 0,72, `paved` < 0,9, hay al menos 4 de piedra y energía > 0,35, y deja `paved = 1`. Ese débito no es el empedrado de paso de la ley `obra`.

## Arquitectura de la publicación V6

Lo que sigue, hasta el contrato de agua contenida, describe la guía de `03470e3`. El motor publicado ya no está fijado a 10 Hz ni a un solo hilo de CPU: el ritmo lo pone el hardware y la percepción puede residir en GPU. Los símbolos de planos, despensas y empedrado vigentes son los de la sección anterior.

Una aplicación web en TypeScript, una simulación en CPU y una base de datos local al servidor. Un mismo servicio sirve el frontend compilado, gestiona el acceso y ejecuta **un único mundo persistente compartido por todos sus clientes**. `createApp` conserva un estado del mundo y un temporizador de simulación, independientemente del número de navegadores. Un lease SQLite excluye otras instancias del servidor; no cubre CLI independientes ni escrituras SQL directas. La aplicación admite una sola instancia activa y [README](../README.md#nuevas-versiones-de-pruebas) conserva la política de publicación durante el desarrollo y sus límites operativos.

```text
Navegadores: cámara propia + WebGL2/Canvas 2D + controles y diario en DOM
                     ↕ HTTPS / WebSocket; vistas normalmente a 2 Hz
Servicio único: sesión privada + mundo compartido a 10 Hz en CPU
                     ↕ transacciones
SQLite en almacenamiento persistente: estado + hechos + recuerdos aprobados
```

El navegador reutiliza dibujos de terreno y sprites en cachés acotadas. Un compositor WebGL2 carga texturas modificadas y compone el terreno; Canvas 2D conserva habitantes, detalles y la alternativa cuando WebGL2 no está disponible, se pierde el contexto o se detecta software. El diagnóstico clasifica el dispositivo como hardware identificado, software o no verificado: disponer de WebGL2 no prueba aceleración física. La clasificación depende de lo que informa el navegador.

La **CPU del servidor** ejecuta ecología, decisiones, aprendizaje, herencia, sociedad, serialización y guardado. La **GPU del dispositivo cliente**, cuando el navegador la utiliza, acelera el dibujo de esa pestaña. No se usa GPU del servidor para simular o entrenar modelos; no hay inferencia de LLM en el ciclo. Añadir clientes aumenta proyecciones y tráfico del servidor, pero no crea mundos ni relojes de simulación adicionales. El límite vigente es doce conexiones WebSocket simultáneas; no se acredita rendimiento con cientos de clientes.

Vite compila el cliente; TypeScript compila el servidor para Node.js. `package-lock.json` fija las dependencias. Se comprobó Node.js 22.22.3 con `node:sqlite`, que en esa versión avisa de su condición experimental. Las comparaciones de renderizado deben conservar escena, cámara, movimiento y configuración, e informar dispositivo observado y tiempos; los FPS o el tiempo de CPU por cuadro no miden ocupación de la GPU. Los resultados concretos pertenecen a [EVIDENCIA.md](EVIDENCIA.md).

Organización suficiente dentro de una aplicación:

```text
src/
  world/       cuerpos, animales, ecología, sociedad, tecnología y organización
  server/      ejecución, guardado, sesión y mensajes
  client/      escena y cachés, carta, fichas, estadísticas y controles
  shared/      tipos de datos que cruzan cliente y servidor
tests/         escenarios y comprobaciones de continuidad
```

Estos módulos no son paquetes publicables ni microservicios. La simulación debe poder ejecutarse sin navegador para probarla. La primera escena puede correr localmente durante el desarrollo; la entrega necesita el servidor para continuar durante la ausencia.

En `03470e3` el motor corría a 10 Hz y las intenciones ordinarias duraban treinta pasos; el servidor confirmaba transacciones por paso y publicaba vistas normalmente cada cinco pasos. Las [reglas implementadas](REGLAS.md) detallan unidades, fuentes, límites y comparaciones causales. Ni el dibujo ni un LLM gobiernan la simulación.

### Índice ecológico

`ecosystem-kernel.ts` conserva hasta cuatro topologías de coordenadas mediante reemplazo por uso reciente. Compara la secuencia exacta de coordenadas antes de reutilizar los ocho vecinos de cada celda; funciona aunque el servidor haya clonado el mundo y rechaza coordenadas duplicadas. Recarga crecimiento, humedad, fertilidad, biomasa, agua, cultivo y tránsito desde el estado recibido en cada paso ecológico. Los valores y temporales usan `Float64Array`, con índices enteros para vecinos: no hay cuantización ni valores ecológicos reutilizados de un borrador anterior.

Esta implementación del kernel mantiene fórmulas, orden y frecuencia del motor de referencia de aquella publicación. Los perfiles de clonación, motor y guardado comprobaron paridad exacta y menor tiempo medio en los pasos ecológicos de tres cargas. La variación de SQLite impide atribuir al kernel la mejora del tiempo total; reconstruir siempre una topología tampoco garantiza ahorro. [EVIDENCIA](EVIDENCIA.md#perfiles-cpu-y-límites-de-aceleración) separa esas mediciones del prototipo numérico inicial. En esa medición el paso ecológico corría en el hilo del servidor, sin trabajadores paralelos ni cálculo ecológico en GPU, y tampoco activaba regiones lejanas. El motor publicado posterior puede percibir en GPU; el índice de este párrafo es el del kernel de `03470e3` (`src/world/ecosystem-kernel.ts`).

Un prototipo temporal de escritura en worker conservó estado y recarga y atendió mejor un temporizador de diagnóstico, pero redujo el avance por segundo; no está integrado. Antes de adoptarlo faltan protocolo de confirmación, reconciliación de commits inciertos, escritor único para acceso y mundo, cierre y controles de fallo. La continuidad territorial exige además un calendario persistido por región y fronteras de época coherentes; cambiar el lugar donde corre el cálculo no modifica por sí solo la congelación actual.

La comparación posterior de `EcosystemKernel` ejecutó CUDA real en ambas GPU, en un harness separado del servidor. Las conversiones y transferencias no demostraron una mejora robusta del tiempo completo; ese harness dejó el runtime del kernel en CPU. [EVIDENCIA](EVIDENCIA.md#comparación-física-de-cpu-y-ambas-gpu) registra tamaños, fases y límites. Los scripts `compute-*` quedan como instrumentos reproducibles; no instalan NVRTC ni el puente Python como dependencias de la aplicación. Una representación por región con arrays residentes y borradores separados es una posibilidad posterior, aún sin implementar; necesita vecinos del mismo paso y confirmación transaccional antes de publicar resultados.

## Territorio procedural y archivo

El generador puro usa ruido interpolado multiescala en coordenadas globales, seis biomas y regiones de 16 × 16. Generar en distinto orden produce las mismas celdas. El rango técnico es `[-10 000 000, 10 000 000)`. Los barrios activos dependen de la población, no de la cámara; las vistas admiten hasta 96 × 64 celdas. La ecología archivada permanece congelada.

SQLite conserva revisiones de regiones por clave y paso, con suma de integridad. Retirar regiones, guardar el estado, confirmar entradas y registrar hechos sucede en una transacción. Un punto anterior lee únicamente revisiones de regiones que ya existían en ese paso. La memoria activa es acotada; el archivo persistente crece con el territorio modificado. El motor sin Store mantiene una cola pendiente que su integrador debe confirmar; no ofrece archivo ilimitado en RAM.

La fuente para grabación usa reglas/protocolo 6 y SQLite 4. V6 añade agua contenida sin cambiar ese esquema, según el contrato descrito abajo. La revisión anterior `bf6431b` migró el V5 existente desde SQLite 3; `7d8777c` inició un mundo nuevo sin cambiar el esquema. El lector de compatibilidad valida la versión de origen antes de enriquecerla y conserva sus campos. Un V4 válido recibe tecnología vacía y estado demográfico cuya edad deriva de su fecha de nacimiento; no se fabrican ensayos ni muertes retrospectivas. La compatibilidad anterior sigue materializando fauna por existencia y planos básicos para refugios antiguos. Una colección guardada vacía impide repoblación implícita. El formato de vida de las regiones continúa en versión 4; no se confunde con la versión global del mundo. Una versión desconocida o un estado inválido se rechaza y nunca dispara un comienzo nuevo silencioso. SQLite íntegro no implica un mundo válido: el caso privado rechazado se registra en EVIDENCIA, sin aplicar un recorte que destruya materia.

La tabla `legacy(id,tick,body,digest)` conserva identidades fallecidas de forma inmutable. El snapshot mantiene todos los padres directos de habitantes vivos y autores de planos o recetas que aún se referencian, más los 32 fallecimientos más recientes; si hay solapes, algunos de esos 32 ya son requeridos. Las identidades requeridas no tienen un tope fijo de 600 registros. La cola `retiredLegacy` espera confirmación igual que las regiones retiradas: ambas se insertan en la misma transacción que el snapshot y solo se vacían al confirmar. El historial completo crece en disco; una simulación sin Store debe hacerse cargo de sus colas.

El lector incorporado en `7d8777c` resuelve también la autoría de recetas fuera de RAM mediante el archivo de identidades. Una definición puede seguir apuntando a su inventor fallecido aunque su legado ya no esté en la caché; la consulta comprueba identidad y fechas sin volver a crear al habitante ni otorgar conocimiento a otros.

Leer una identidad exige que su muerte ya haya ocurrido en el paso consultado. La recuperación de un punto anterior poda los registros futuros en una copia, conserva la base original y revoca sesiones de la copia. Se contrastan suma de integridad, fecha, identidad, contador de nacimientos, caché y parentesco; un descendiente no puede nacer después de la muerte de un progenitor. Los archivos mantienen autorías aunque el autor haya desaparecido del censo vivo.

El generador principal incorpora claros físicos desde `7fff2f3`, integrado antes de la primera publicación V6. `forest.ts` distribuye parcelas en coordenadas globales, sin resembra por chunk; la inicialización conserva los valores explícitos de regiones anteriores. El renderer representa existencias positivas sin cambiar el estado. La revisión independiente comprobó conservación de regiones antiguas y generación exacta en los límites numéricos. Esta distribución no activa por sí sola la ecología distante; el scheduler cronológico y su archivo V7 quedan aplazados en una rama separada.

## Una única verdad del mundo

El servidor decide qué ocurre para todos los clientes. Cada navegador dibuja, interpola posiciones y envía solicitudes al mismo mundo; abrir otra sesión no crea una simulación personal. Mover una cámara no cambia el estado de los habitantes. Las órdenes de clientes distintos entran al mismo orden de aplicación, sujeto a validación y guardado.

Un paso de simulación sigue un orden estable:

1. Incorporar entradas aceptadas.
2. Actualizar ambiente, recursos y necesidades.
3. Construir percepción local y recuperar recuerdos pertinentes.
4. Elegir o continuar acciones; resolver efectos y encuentros.
5. Resolver demografía después de las acciones, liquidar pertenencias localmente, conservar identidades y actualizar comunidades, posibles nacimientos y estadísticas.
6. Guardar el estado correspondiente y publicar una vista coherente.

El tiempo avanza con pasos fijos de 100 ms: diez pasos por segundo, ecología cada diez pasos y vistas normalmente cada cinco. Una entrada aceptada o un cambio de cámara puede producir una vista adicional. El dibujo sigue el ritmo de pantalla e interpola el estado recibido. No hay un scheduler distribuido ni un reloj de simulación por usuario.

El generador aleatorio pertenece al estado guardado. Semilla, estado inicial, versión de reglas y entradas con su paso de aplicación y orden dentro del paso permiten repetir una ejecución de prueba. El servidor asigna y guarda esos tiempos y órdenes. Variar una semilla puede producir historias distintas; una misma ejecución debe ser reproducible.

## Los datos necesarios

| Dato | Contenido mínimo |
|---|---|
| Mundo | Versión, semilla, estado del generador aleatorio, paso y tiempo simulado, terreno, recursos y habitantes. |
| Habitante | Identidad, posición, cuerpo con sed, genoma y parentesco, valores aprendidos, habilidades, intención, materiales, cultura, confianza y memoria acotada. |
| Ecología celular | Agua potable, fertilidad, biomasa, cultivo, tránsito y actividad celular; fauna por celda derivada de individuos. |
| Animal | Identidad, especie, cuerpo, edad biológica, parámetros heredables, progenitores, percepción y memoria local. |
| Plano y estructura | Componentes, coste, autor y ascendencia cultural; edificio con identidad, condición, reservas y utilidad derivada de usos. |
| Tecnología | Programas compuestos, ascendencia cultural, lotes con composición y propiedades, proyectos en curso, conocimiento y práctica locales. Caché y colas acotadas apuntan a definiciones, estadísticas y recibos durables. |
| Identidad fallecida | Nombre ficticio, parentesco, genoma, parámetros demográficos, fechas, causa y comunidad al morir; sin copia genética del aprendizaje. |
| Comunidad y estadísticas | Pertenencia revisable, prácticas medias, hechos de cooperación/conflicto, acumulados y serie reciente acotada. |
| Recuerdo real aprobado | Identificador, referencia privada a su procedencia, texto aprobado, contexto de activación y efecto posible. |
| Experiencia simulada | Quién actuó, dónde, qué ocurrió y qué preferencia o relación cambió. |
| Hecho para crónica | Momento simulado, participantes, causa identificable y texto permitido para la audiencia. |
| Entrada de Isa | Identificador único, gesto, objetivo, paso de aplicación, orden dentro del paso y resultado. |

La base conserva el estado actual coherente y puntos de recuperación. Los hechos de la crónica explican la historia; no hace falta convertir cada cambio numérico en un evento permanente. El registro de entradas con su paso y orden, junto a los puntos de partida, permite repetir escenarios de validación sin adoptar una arquitectura completa de event sourcing.

Los datos de la simulación y sus textos visibles son distintos del archivo original de conversaciones. El navegador recibe una proyección deliberada: paisaje, acciones, necesidades explicables y contenido revisado. No se serializa todo el estado interno por comodidad.

## Afinación de decisiones sin modificar las leyes corporales

La elección vive en [`src/world/decision/personas.ts`](../src/world/decision/personas.ts) (`choose`). [`src/world/index.ts`](../src/world/index.ts) es la fachada y ya no puntúa acciones. El cuerpo escalar sigue en [`src/world/body.ts`](../src/world/body.ts); con la ley `cuerpos`, hambre, sed y energía salen del cuerpo de átomos en [`src/world/materia/cuerpo.ts`](../src/world/materia/cuerpo.ts) y [`src/world/actuar/cuerpo.ts`](../src/world/actuar/cuerpo.ts). [`src/world/demography.ts`](../src/world/demography.ts) conserva la demografía y el predicado de techo. El pronóstico de aquella afinación comparaba acciones sobre copias, sin consumir recursos: el descanso se ponderaba por recuperación efectiva y la exposición usaba el mismo predicado de techo. El incentivo acotado por daño evitable conserva motivos de protección para S e I y excluye senescencia inevitable. Los coeficientes y límites del pronóstico están en [REGLAS](REGLAS.md#elección-según-recuperación-y-riesgo-físico). `constructionOpportunity` y `repairOpportunity` siguen exportados desde [`src/world/inventions.ts`](../src/world/inventions.ts).

La admisión de comida, agua y presa comparte rutas percibidas y presupuesto nominal con la evaluación de su beneficio. Una fuente inaccesible o una caza que el planificador descarta no apaga la búsqueda vital. Explorar sigue pagando movimiento; consumir exige débito real. `constructionOpportunity` y `repairOpportunity` comparan servicio marginal local y costes, conservando ejecución y órdenes explícitas. Sus controles causales cortos se complementan con la matriz V6: el caso sin recambio no registró hambre ≥0,8 ni energía ≤0,2 entre vecinos después de los pasos. Eso orienta investigar condiciones familiares, sin demostrar todavía una causa única ni aceptar una modificación comunitaria.

## Memoria y agencia sin dependencia de un LLM

Al principio, recuperar recuerdos significa buscar entre una selección pequeña usando etiquetas de lugar, situación y necesidad. La memoria modifica una preferencia o la evaluación de una acción. La voz usa texto revisado y plantillas que describen hechos.

Las experiencias nuevas refuerzan o debilitan preferencias con límites explícitos y una tasa de adaptación heredable. Siete pares de genes transmiten parámetros entre vecinos ficticios; habilidades, valores aprendidos y recuerdos no se convierten en alelos. Los descendientes empiezan sin aprendizaje copiado, conservan un primer episodio propio de nacimiento y reciben prácticas culturales iniciales por crianza. La población se limita a 32; los nacimientos consumen recursos y requieren condiciones locales. Se conserva una memoria reciente acotada y un resumen de hábitos; no se acumula una copia ilimitada de cada paso.

Si más adelante hace falta variación lingüística, una generación opcional podrá realizar una intención ya decidida. Nunca controlará el movimiento ni detendrá el mundo. Embeddings, modelos locales y servicios de inferencia requieren una carencia demostrada, no son requisitos de la carta.

## Guardado, ausencia y errores

Durante esta etapa, publicar una nueva versión de pruebas inicia otro mundo desde el paso cero, con base e historia anteriores resguardadas por separado y contraseña estable. La operación conserva la correspondencia entre cada archivo y su build, y separa los inventarios, regiones, identidades y recibos de cada ejecución. Las sesiones anteriores tampoco se heredan; se ingresa otra vez con la misma contraseña. Esta política de publicación no es un fallback del lector ni un reset del repositorio: los arranques ordinarios de una misma versión conservan su mundo. Se aplicó al publicar `7d8777c` y nuevamente en [la versión para grabación `03470e3`](EVIDENCIA.md#publicación-para-grabación); el procedimiento y la comprobación anterior están en [README](../README.md#nuevas-versiones-de-pruebas) y [EVIDENCIA](EVIDENCIA.md#publicación-con-mundo-nuevo).

El estado, sus hechos correspondientes y las entradas aplicadas se guardan de forma coherente en transacciones. Una confirmación de gesto persistente solo se envía después de su guardado; repetir su identificador devuelve el mismo resultado, sin aplicar el efecto otra vez.

### Integridad de la crónica

El journal incorporado en `189791d` y conservado en el candidato validado `4a05bb5`, todavía sin publicar, separa la ventana visible de **120 hechos** de una cola durable de hasta **32768 hechos pendientes**. Un paso puede producir más de 120: cada emisión válida entra en ambas estructuras y se rechaza antes de modificar contadores si no cabe o contiene actores inválidos. Snapshot, cola completa y demás archivos se confirman juntos; el estado solo vacía pendientes después del commit. Un rollback conserva los hechos para reintentar. La matriz de tres semillas de 60000 pasos usó `189791d`, sin cambios físicos: auditó cada hecho, guardó cada 120 pasos y comprobó reinicio en 30000 y recarga final exactos. El candidato posterior se comparó también con esa fuente durante una continuación natural; ambas evidencias se separan en [EVIDENCIA](EVIDENCIA.md#integridad-del-diagnóstico-y-coste-del-archivo).

El journal declara origen, último serial comprometido y digest encadenado. Store comprueba continuidad, contenido, origen durable y correspondencia con el snapshot; reutiliza la prueba mientras no cambie la base y revalida ante cambios externos o de esquema. No cambian SQLite 4 ni reglas/protocolo 6: el campo es opcional para admitir snapshots anteriores. Al adoptarlos se declara desconocido el prefijo previo al contador actual; no se reconstruye ni certifica lo perdido. Una recuperación anterior conserva todos los seriales cubiertos hasta su contador, aunque ya no estén en la ventana visible. No permite retirar el journal de un checkpoint para convertir un hueco cubierto en historia desconocida.

Los eventos técnicos de pausa que no usan serial pertenecen a la crónica operativa, fuera de la cadena serial cuando dejan la ventana visible. El archivo no registra cada variación corporal ni sustituye métricas de daño acumulado. La cobertura completa de hechos emitidos tampoco acredita supervivencia. [EVIDENCIA](EVIDENCIA.md) separa la validación de esta corrección del mundo privado anterior.

### Snapshot y recuperación

El snapshot conserva celdas activas en tuplas JSON versionadas (`tiles-tuple-v1`) para evitar repetir veinte nombres de campo por celda, sin cuantización. El lector admite objetos y tuplas; los archivos de regiones conservan objetos. Se rechazan valores opcionales presentes nulos o no finitos antes de escribir. La copia del estado para cada transacción aprovecha que las celdas son planas; individuos, estructuras, proyectos, lotes y recuerdos mantienen copias independientes. Las pruebas verifican identidad, contadores monotónicos, recuperación y conservación material.

Se conservan un punto de recuperación anterior y una copia de seguridad. Al arrancar se valida la versión y la integridad del estado antes de avanzar. Un fallo de lectura no crea silenciosamente otro mundo: se conserva la evidencia y se recupera un estado válido mediante una operación explícita.

### Identidad de ejecución y última visita

La versión V6 publicada guarda un UUID público de ejecución en `metadata.world-instance-id`, independiente de semilla, protocolo y sesión. `world-instance.ts` valida un valor existente antes de que `createApp` añada una pausa o rote snapshots. Si falta, lo asigna después del primer guardado válido y antes de ofrecer vistas; no reemplaza un identificador dañado. Reinicios, copias y recuperación conservan metadata; otra base creada desde cero recibe otra identidad. La proyección autenticada incorpora `instanceId`; no es una credencial ni aparece en las rutas públicas de acceso o salud.

`visit-memory.ts` conserva un único marcador local versionado con identidad y paso. Los marcadores antiguos sin identidad, de otro mundo, inválidos o posteriores al paso recibido se ignoran. El almacenamiento del navegador es opcional. Esta separación evita que una publicación nueva herede una visita anterior aunque ya haya superado su paso. No modifica reglas físicas ni el guardado de sesiones.

### Archivo tecnológico

SQLite 4 añade cuatro tablas: definiciones inmutables de procedimientos, versiones de sus estadísticas, ejecuciones materiales y origen de cobertura. ID, firma, programa, autoría, padres y versión de leyes se contrastan con sus digests; los usos y beneficios se archivan por separado. La versión 1 del contrato de archivo no cambia las reglas ni el protocolo del mundo. Las consultas acotadas por serial, paso y tamaño de página no autorizan conocimiento a los habitantes.

Desde **`7d8777c`**, también en V6, `Store.catalogueReader` resuelve definición y última estadística disponible en el paso solicitado, además de buscar la identidad original por firma. `Store.context` reúne ese lector con los de regiones y legados; el motor conserva esas conexiones fuera del snapshot y las vuelve a vincular al cargar o clonar. Lotes, proyectos, recetas derivadas y autores pueden salir de la caché sin perder referencias. La consulta es una operación del motor, distinta del repertorio que cada persona aprendió.

Al adoptar un snapshot antiguo se valida primero su representación completa. Después se incorporan metadatos de catálogo y se reduce el conocimiento local a 32 instrucciones mediante recencia y protección de proyectos; la práctica sin soporte se poda por la misma regla del motor. No se recortan recursos ni se corrigen metadatos de catálogo inválidos para facilitar la carga. El modo de solo lectura puede preparar esa representación en memoria, pero no escribe la base. [REGLAS](REGLAS.md#catálogo-resoluble-y-memoria-técnica) describe las causas de aprendizaje, olvido y redescubrimiento.

Un diario pendiente conserva todos los recibos nuevos antes de que el búfer reciente de 256 los descarte. La cola admite hasta **65536 recibos**; otra cola admite hasta **65536 definiciones nuevas o estadísticas modificadas**, independiente de la caché. Agotar cualquiera exige confirmar antes de seguir, sin descartar materia o historia. Snapshot, definiciones, estadísticas, recibos, regiones, legados, hechos y entradas se confirman en una transacción. Solo después de `COMMIT` se vacían las colas del estado publicado. Un rollback conserva sus pendientes para reintentar y no confirma órdenes; el snapshot propuesto no puede declarar confirmados registros ausentes del archivo.

Un mundo anterior declara como origen el serial anterior a su primer recibo todavía conservado. La ausencia de ese prefijo queda registrada de forma durable; no se atribuye cobertura a lo perdido. El lector verifica origen, continuidad, integridad y coincidencia con el caché y rechaza prefijos faltantes o límites alterados. La lectura de una copia antigua en modo `readOnly` no escribe migraciones en el origen. La compatibilidad implementada y la ejecución sobre una copia del mundo privado se distinguen en EVIDENCIA.

El lector comprueba también el prefijo de definiciones y sus dependencias, las estadísticas residentes y los acumulados del catálogo frente al archivo y los cambios pendientes. Las estadísticas son acumulativas, separadas de la definición inmutable y versionadas por receta y paso; solo se escribe otra observación cuando cambian. No se inventa una estadística retrospectiva anterior a su primer guardado. Falsificar utilidad, funciones o estadísticas sin sus registros, o borrar un registro previamente comprometido, produce un error; una lectura o guardado posterior no repara silenciosamente esa pérdida. La verificación reutiliza evidencia mientras la base conserva su estado comprobado, evitando recorrer todo el archivo en cada guardado ordinario; esto no acredita un coste constante para cualquier historia.

El candidato `4a05bb5` amplía un prefijo comprobado mediante su sufijo nuevo, copiando el bitmap antes de modificarlo y conservando invalidación ante cambios externos o de esquema. Las consultas con inspector mantienen validación completa. La carga integral de la copia de 113 días y una continuación de 1200 pasos conservaron Worlds exactos; bajaron las decodificaciones, sin mejora estable demostrada de tiempo ni ahorro de RAM. Esta optimización de lectura no cambia leyes físicas, formato SQLite ni alcance causal de los recibos, y no está activa en el servicio `03470e3`.

Recuperar el punto anterior trabaja en una copia y retira definiciones, estadísticas y recibos posteriores a sus contadores, incluso si dos snapshots comparten paso. Para un snapshot previo al diario se comprueba el origen durable y la coincidencia del tramo retenido antes de reconstruir ese tramo en la copia. No se reparan prefijos corruptos ni se inventan ejecuciones. Se valida el resultado y se revocan las sesiones de la copia; la base original permanece intacta.

En `bf6431b`, el archivo convivía con los topes históricos de 256 recetas y generación 32. En `7d8777c` conectado a Store, 256 es un presupuesto de **definiciones residentes**; ni llenarlo ni llegar a generación 32 detiene por sí solo una investigación. IDs y generaciones permanecen dentro de enteros seguros y siguen vigentes los límites de programas, productos y colas. El modo independiente sin catálogo conserva los topes anteriores. Disco e índices crecen con la historia y necesitan medición independiente de la RAM.

Resolver el catálogo no reconstruye un mundo mediante repetición física de recibos. El adaptador de organización sigue usando su ventana reciente y sus aperturas; consultar épocas completas en SQLite y obtener agregados causales por intervalo son trabajos pendientes. Los acumulados históricos de recetas y utilidad que verifica Store no sustituyen ese análisis material.

Hay dos ausencias diferentes:

- **Isa cierra el navegador:** el servidor sigue avanzando y guardando. Su última visita sirve para seleccionar la crónica, no para calcular hambre o afecto.
- **El servicio se detiene sin cambiar de versión:** recupera el último estado confirmado y retoma desde allí. El intervalo de caída queda registrado como pausa; no se inventan encuentros ni se simulan meses retrospectivos para disimularla.

Esta política evita un sistema de recuperación temporal complejo. La entrega debe mostrar con honestidad las pausas técnicas y la reconexión. Si falla el guardado, no se confirman más cambios persistentes: se protege el último estado coherente y se informa la indisponibilidad.

### Contrato V6 de agua contenida

`material-affordances.ts` calcula capacidad, flujo, carga, derrame y fuga mediante cantidades enteras y resto fraccionario. `technology-water.ts` conecta esas operaciones con posesión, fuentes locales, fisiología, preparación autónoma y recibos. `technology-execution.ts` centraliza el registro tecnológico; fabricación, desgaste, transferencia, muerte y herencia conservan tanto la materia del soporte como su contenido líquido, con cuentas separadas. La interfaz recibe cantidades y propiedades proyectadas por el servidor: no ejecuta la física.

El estado opcional `contents` de un lote tiene versión 1, agua, resto de fuga y último paso procesado. El mundo V6 conserva un ledger de llenado, consumo, pérdida ambiental, trabajo y energía. Los recibos incluyen apertura y cierre líquidos, movimientos y fuente cuando corresponde; los checkpoints solo reconstruyen ventanas completas. El plan en curso persiste objeto, fuente, apertura, meta fija y comienzo, y continúa después de recargar sin cobrar dos veces ni desplazar la meta.

El lector valida V5 antes de migrar, rechaza campos de líquido bajo esa versión y añade cuentas vacías; no convierte el agua de la composición en contenido ni rellena recipientes. SQLite permanece en esquema 4: los cuerpos versionados del snapshot y del archivo tecnológico contienen estos campos. La integridad valida sus balances además de hashes; quitar el sobre de agua y recalcular una suma no hace válida una historia incoherente. Copias y builds V5 se conservan separados de estados V6. Esta ruta de compatibilidad no sustituye la política de comenzar un mundo nuevo al publicar.

## Conexión e interacción

El protocolo **V6** añade a cada producto un resumen opcional de agua: versión, cuantos contenidos, capacidad, escala de 50000 cuantos por unidad y fracción de fuga prevista por paso. Ausencia del resumen significa dato no disponible; cero significa vacío. El progreso de preparación usa la acción y el trabajo del habitante, con un motivo que distingue llenar de beber. Cliente y servidor compilados de la fuente para grabación comparten este contrato; el cliente rechaza una versión incompatible.

V6 conserva las ventanas de cámara con origen absoluto y órdenes individuales idempotentes introducidas antes, además de investigar, fabricar, cosechar alimento, reserva alimentaria visible, salud, vitalidad, productos, procedimientos y organización observada. La vista de un fallecimiento conserva información de identidad y retira los controles del cuerpo ausente. Ventanas distintas del mismo paso son válidas; una vista antigua no puede sustituir un paso posterior. El intercambio JSON incluye estado inicial, actualizaciones, solicitud de gesto u orden, resultado y error comprensible. Se envían vistas completas acotadas por cliente; no hay una simulación nueva asociada a cada conexión.

La vista publica por separado IDs de procedimientos recordados por cada habitante y el conjunto acotado de detalles de recetas disponible en esa proyección. La ficha distingue repertorio ausente, repertorio vacío y referencia cuyo detalle falta. El total mundial puede superar la lista del cuaderno; no se deduce memoria a partir de objetos portados ni de la caché visible. Esta separación no añade un explorador completo del archivo ni concede una receta al pulsar su referencia. La experiencia visible está descrita en [EXPERIENCIA](EXPERIENCIA.md#participación-de-isa).

`technology-organization.ts` adapta recibos materiales a `organization.ts`. Agrupa operaciones anidadas sin contar dos veces el desgaste, comprueba continuidad de inventarios y separa transferencias de producción. El análisis derivado se reutiliza entre proyecciones del mismo objeto, paso y contador de ejecuciones; no modifica la simulación. La referencia del checkpoint forma parte del criterio de reutilización: rotar una época invalida el informe anterior incluso sin cambiar paso o contador. Una ventana incompleta o un balance inconsistente se informa como evidencia insuficiente. Las condiciones de organización y sus límites científicos están en [CIENCIA.md](CIENCIA.md).

El snapshot conserva un búfer de 256 recibos recientes junto a las aperturas físicas completas, publicadas con el borrador confirmado; el diario y SQLite preservan los recibos posteriores a su origen de cobertura. El adaptador aún usa el búfer y las aperturas, sin reconstruir épocas antiguas desde el archivo. Su [método](REGLAS.md#inventarios-de-apertura) conserva desconocidos los huecos anteriores y distingue inventarios quietos exactos de transacciones agregadas por receta. El observador experimental multisemilla acumula sus propios contadores; esa instrumentación no amplía las garantías del servicio.

Cada vista lleva versión y secuencia. El cliente descarta vistas antiguas y obtiene una nueva al reconectar. Un cliente lento no puede acumular mensajes sin límite: recibe la vista reciente disponible.

Los gestos se validan en el servidor: sesión autorizada, forma y objetivo válidos, límite de frecuencia e identificador único. La confirmación de recepción distingue entre una entrada inválida y una invitación válida que el habitante no atendió. La interfaz comunica esa diferencia con claridad.

## Acceso, material personal y alojamiento

La primera entrega se diseña privada para Steven e Isa. Una contraseña verificada con scrypt y una sesión revocable controlan lectura y gestos; las credenciales se guardan fuera del repositorio y del código del navegador. No hay una plataforma de cuentas individuales ni mundos separados por persona. Un enlace difícil de adivinar no sustituye el control de acceso.

La selección de recuerdos debe indicar qué contenido puede ver esa audiencia. El material original se consulta en su ubicación autorizada y no se copia al repositorio, a logs, a prompts externos ni a la base operativa del mundo. Los textos que entren a la aplicación se revisan; también se revisa el contenido derivado que aparezca en diario o fichas.

Si se retira un recuerdo, se retiran sus derivados accesibles y se evita reintroducirlo al restaurar copias. El mecanismo concreto se documenta al incorporar datos reales. El consentimiento para una carta privada no equivale a autorización para una web pública.

Para entregar se necesita alojamiento con proceso persistente, HTTPS y disco persistente para SQLite. Debe seguir funcionando con el ordenador personal del autor apagado. Proveedor, coste y publicación se concretan con los recursos autorizados; el plan no contrata ni despliega infraestructura.

Una vista pública de solo lectura puede añadirse después con su contenido revisado. No se necesita inicialmente dividir el frontend, el mundo, la base, una bóveda y la voz entre proveedores distintos.

## Comprobaciones que demuestran el producto

Los controles causales de cuerpos, ecología, aprendizaje, genética, cooperación, invención y organización están en [CIENCIA](CIENCIA.md#controles-que-pueden-contradecir-el-diseño). Los criterios de aceptación del producto pertenecen a [PLAN](../PLAN.md#hoja-de-ruta-vigente-v30). La integración debe cubrir además:

| Propiedad | Evidencia de ingeniería necesaria |
|---|---|
| Determinismo y cámara | Desde la V23 el mundo público es irrepetible; solo un mundo de un hilo, sin tarjeta y con semilla da el mismo resultado en dos corridas (es el modo de las pruebas). Consultar terreno no cambia azar, historia ni regiones activas. |
| Transacción | Snapshot, archivos, hechos y confirmaciones corresponden al mismo paso. Fallar el commit conserva colas pendientes y no confirma gestos. |
| Identidad y recuperación | IDs monotónicos sin reutilización; parentescos y autores resolubles, sin registros posteriores al corte consultado ni resurrección. |
| Archivo y memoria | Terreno y legados reaparecen tras reinicio; cachés acotadas conservan referencias necesarias y el crecimiento persistente se mide por separado. |
| Acceso y mundo compartido | Dos clientes comparten estado, cámaras independientes y órdenes idempotentes; sin sesión no hay lectura ni escritura y la revocación se aplica a conexiones y entradas pendientes. |
| Navegador | Vistas antiguas descartadas, reconexión, fallecimiento sin controles inválidos, acciones animadas por hechos y comparación gráfica equivalente. |
| Operación y fallos | Copia en destino nuevo, lectura sin migración del origen, reinicio y recuperación explícita; un estado inválido no crea otro mundo. |
| Publicación de pruebas | Mundo inicial en el paso cero, versión identificada, archivos e historia anteriores resguardados y contraseña estable. No restaurar un estado viejo encima del nuevo; un reinicio sin cambio de versión recupera su último estado confirmado. |

Las pruebas unitarias, navegador, soak con commit por paso y observación multisemilla responden preguntas distintas. Los comandos están en README y los resultados ejecutados en EVIDENCIA. Comparar varias semillas sin intervenciones permite descubrir fallos de continuidad que no aparecen en fixtures; no demuestra fiabilidad indefinida. Los hashes identifican el código observado, y cambiar reglas exige nueva evidencia.

El teléfono físico, el alojamiento definitivo y el contenido personal final siguen pendientes. Las escenas íntimas se revisan en privado; las pruebas con otras personas usan material sintético o aprobado. La evaluación busca reconocimiento y comprensión, sin pedir que se confirme una emoción predeterminada.

## Arquitectura de autonomía: avances y trabajo pendiente

**Una memoria causal archivada, con conocimiento local finito y producción guiada por necesidades observadas.** El catálogo activo desde `7d8777c` permite nuevas recetas después de llenar la caché, con resolución durable y aprendizaje local conectado. Reconstruir ventanas materiales archivadas y sostener reposición siguen pendientes. Las réplicas del cierre biológico V5 inicial no incluyen esta ampliación; la matriz V6 sí la incluye, pero no prueba mantenimiento material ni recambio en todas las semillas. La tabla distingue capacidades activas de trabajo todavía sin implementar; su integración no acredita cierre de la autonomía.

La propuesta se elaboró con consulta textual a Gemini mediante Antigravity y revisión posterior del código. La respuesta externa fue evidencia de diseño, sin acceso al repositorio, secretos, base privada ni ejecución. Sus sugerencias se corrigieron: archivar no debe esperar a que desaparezcan todos los conocedores; los programas ya son secuencias planas acotadas, y guardar recibos después del snapshot de forma asíncrona rompería la durabilidad necesaria. Las fuentes conceptuales están en [CIENCIA](CIENCIA.md#investigación-pendiente-diversidad-y-continuidad-causal).

| Frente y posible propietario | Cambio concreto | Criterio que puede hacerlo fallar |
|---|---|---|
| 1. Contratos tecnológicos — propietario de `shared/technology.ts` y `world/technology.ts` | **Activo desde `7d8777c`:** definición inmutable separada de estadísticas, catálogo histórico resoluble y referencias durables desde lotes, proyectos, autores y recetas derivadas. | Evicción o recuperación no reutiliza IDs, cambia programas ni deja un producto apuntando a una receta distinta. |
| 2. Archivo transaccional — propietario de Store y snapshot | **Activo desde `7d8777c`:** cuatro tablas, origen de cobertura, prefijos y acumulados verificados, colas completas y límites antes del commit. Pendientes análisis causal de épocas archivadas y presupuesto medido del archivo a largo plazo. Las transferencias mantienen sus recibos; archivar no prueba por sí solo balance físico. | Un fallo entre escrituras conserva las colas y el corte anterior; ningún snapshot o gesto confirmado depende de definiciones, estadísticas o recibos todavía no persistidos. |
| 3. Ventanas completas — propietario del adaptador de organización | **Parcialmente integrado:** apertura física de todos los actores actuales con paso y contador, protegida por la integridad del snapshot. Se validan deltas completos y se reinicia época tras un hueco o cambio demográfico. Pendientes intervalos archivados y agregados idempotentes por rango. | Un actor quieto no pierde su inventario inicial; si falta un movimiento el resultado sigue desconocido. No deducir apertura desde cierre, certificar huecos retrospectivamente ni confundir recibos agrupados por receta con identidad de lotes durante el intervalo. |
| 4. Caché y resolución — propietario de tecnología con contrato de archivo acordado | **Activo desde `7d8777c`:** 256 es el presupuesto de definiciones residentes; generación 32 deja de ser un freno histórico. Se resuelven técnicas archivadas conservando límites de operaciones, entradas, trabajo, enteros seguros y memoria. | Se superan 256 identidades históricas y generación 32 mediante procesos pagados con caché acotada; reinicio, copias y cortes anteriores resuelven exactamente sus dependencias. La amplitud del archivo requiere medición propia. |
| 5. Aprendizaje y redescubrimiento — propietario de sociedad y aprendizaje | **Activo desde `7d8777c`:** memoria de 32 instrucciones, recencia, olvido, protección de proyectos, enseñanza y redescubrimiento pagado sin acceso cognitivo global. La práctica se conserva solo con soporte local. Pendiente experimentar a partir de objetos desconocidos: `localInputs` aún exige conocer su receta; padres culturales y muestras materiales no son equivalentes. | Perder al último conocedor elimina fabricación sabida hasta enseñanza o redescubrimiento real; heredar o comprar un objeto no entrega su receta. Redescubrir un programa archivado conserva su ID y autoría, con otro recibo pagado. |
| 6. Reposición y coordinación — propietario de decisiones y sociedad | Priorizar producción, aprendizaje e intercambio según desgaste, reservas, demandas pendientes y proveedores conocidos localmente. Describir roles mediante trabajo y dependencias reales; compromisos repetidos pueden fundamentar instituciones revisables posteriores. | Retirar un proveedor indispensable altera entregas y trabajo aunque queden vínculos sociales o ciclos estructurales; no hay profesiones, facciones ni información global impuestas. |
| 7. Diversidad y evaluación — propietario de búsqueda y experimentos | Explorar nichos de capacidades y contextos, con calidad basada en beneficio y coste observados. Reservar intentos exploratorios cuya utilidad sigue desconocida; no exigir superar siempre un récord global. | La novedad sin efecto no recibe utilidad ficticia. Comparaciones emparejadas miden diversidad útil, reproducción de herramientas y coste de exploración, no solo número de nombres. |

Los escritores de tecnología se serializan entre los frentes 1, 4 y 7; archivo y adaptador acuerdan antes el contrato de épocas y referencias. La división anterior es de responsabilidades posibles, no siete ramas autorizadas simultáneamente.

La aceptación conjunta exige varias generaciones humanas y varios recambios completos de herramientas con materia conservada; retirar una entrada o productor indispensable debe interrumpir su dependencia y restaurarlo permitir recuperación observable. Un ciclo histórico mantenido no demuestra disponibilidad actual de quienes saben ejecutarlo. La extinción sigue siendo un fallo aunque el análisis de una ventana antigua permanezca favorable.

Los riesgos principales son duplicar masa al reconstruir transferencias y perder referencias al archivar o recuperar. IDs, integridad, corte temporal y commit atómico deben comprobarse juntos. Una frontera material solo se añadirá si su fabricación y reparación participan causalmente en el circuito; los límites del inventario o de una comunidad no constituyen esa frontera. El archivo puede crecer en disco y necesita presupuesto medido: memoria finita no significa almacenamiento ilimitado.

## Mantener pequeño el proyecto

Terminar una etapa del plan antes de sumar sistemas. Medir rendimiento antes de ampliar población o cambiar renderer. Mantener un documento canónico por tema: PLAN conserva intención y estado de las ideas; REGLAS define mecanismos; CIENCIA fuentes y límites; EXPERIENCIA interacción y voz; CONSTRUCCION arquitectura; README operación; EVIDENCIA resultados de la revisión vigente. Los enlaces evitan repetir especificaciones. Git conserva historia y versiones anteriores; no crear copias históricas ni documentos de fase que compitan con los canónicos.

No se recuperan automáticamente plantillas de CI, comandos de operación, configuraciones de proveedores ni rutas de otros repositorios. Se documentan únicamente los comandos que realmente construyen, comprueban y ejecutan esta aplicación.

Al informar una entrega, distinguir lo diseñado de lo implementado y de lo observado. Nombrar los archivos cambiados, las comprobaciones ejecutadas y lo que no se probó. Este plan queda listo cuando su alcance es coherente; el producto quedará listo cuando la experiencia completa funcione y la carta tenga la voz de Steven.
