# Diseño V37 — borrador (Lote 3)

> **Estado:** borrador de arquitectura. Este archivo no cambia reglas, interruptores ni código. Los frentes V37-3, V37-4 y el plan de pruebas quedan como anclaje para el Lote 4.
>
> **Alcance de este lote:** inventario fiel de la decisión y del cómputo actuales, y una propuesta incremental encima de ese inventario. Cada ruta, constante y campo citados abajo está en el código de este worktree. Donde el texto propone algo que el código todavía no hace, lo dice con la palabra «propuesta».

## Alineación

La intención que manda es la [meta viva](META-VIVA.md) (Steven, 02-dic-2026): de reglas locales (materia, energía, cuerpos, percepción, herencia) sale complejidad, y el único límite es el silicio. La neuroevolución va **después** de que el mundo se sostenga solo. La carta y el modo de agencia los decide Steven; este borrador no los escribe.

[GOAL.md](../GOAL.md) pide, en el criterio de neuroevolución posterior a la afinación, separar selección heredable, aprendizaje durante la vida y transmisión cultural; mantener percepción local y leyes materiales; contrastar con el selector existente; y no depender de un LLM en cada tick. El criterio de rendimiento pide adoptar aceleración solo si mejora el coste sin degradar la fidelidad acordada. El diseño experimental de esa neuroevolución está en [CIENCIA.md](CIENCIA.md#neuroevolución-después-de-afinar-el-mundo): investigación posterior, sin implementación ni entrenamiento activos en el servicio.

La [constitución](../.specify/memory/constitution.md) (v2.1.0) manda sobre este diseño:

| Principio | Qué obliga a V37-1 y V37-2 |
|---|---|
| I. Mundo autónomo | `TICKS_PER_DAY = 2400` es tiempo del mundo. El modo reproducible es un hilo (`h = 1`), sin GPU y con semilla explícita. Las leyes no leen el reloj de pared. |
| II. Evidencia | Una política o un kernel se aceptan con semillas, control y umbrales fijados antes. El preregistro de esas puertas es el anclaje del Lote 4. |
| III. Reglas que se componen | La propuesta alarga la red y el integrador que ya existen. No abre un segundo cerebro ni un segundo libro de materia. |
| IV. Diversidad y muerte | Genes, historia y aprendizaje siguen siendo estados distintos. S e I quedan fuera del éxito demográfico. |
| V. Límite del hardware | Ningún tope nuevo de natalidad, fauna o técnica. Una GPU entra si acelera el mundo real; si no, el camino CPU sigue siendo la ley. |
| VI. Átomos conservados | La red puntúa acciones. Los cuantos los mueve la arena, con asiento. La GPU de percepción solo posee copias. |
| VII. Lo nuevo se ve; la carta no miente | Una señal nueva de política tiene que poder verse. S e I y los recuerdos autorizados no se reescriben aquí. |
| VIII. Sin sobredocumentación | Una sola disposición de pesos (`PolicyGenome.weights` / `COLUMNAS_CEREBRO.politica`) y un solo integrador de lote (`pasoLote`). |

Restricciones técnicas que este borrador no negocia: sin LLM en el bucle de simulación; el addon `native/atlas-gpu/` está prohibido en `h = 1` y no tiene autoridad sobre la materia.

## Tabla de contenidos

1. [Frente V37-1 — Neuroevolución cognitiva](#frente-v37-1-neuroevolucion-cognitiva)
2. [Frente V37-2 — Aceleración CUDA más allá de percepción](#frente-v37-2-aceleracion-cuda-mas-alla-de-percepcion)
3. [Frente V37-3 — Bug multi-dueño de `blueprints.uses`](#frente-v37-3-bug-multi-dueno-de-blueprints-uses)
4. [Frente V37-4 — Agencia narrativa de la carta](#frente-v37-4-agencia-narrativa-de-la-carta)
5. [Plan de pruebas y preregistro de puertas](#plan-de-pruebas-y-preregistro-de-puertas)

<a id="frente-v37-1-neuroevolucion-cognitiva"></a>

## Frente V37-1 — Neuroevolución cognitiva

Hoy la decisión de una persona es el selector `choose` ([personas.ts](../src/world/decision/personas.ts)). Una red 12→8→12 puede sumar un delta a esas puntuaciones cuando `conducta.politicaPeso > 0`. El default de [params.ts](../src/world/params.ts) deja el peso en 0, la autonomía en 0, la aptitud en 0, la habituación en 0 y `aprendizajeCausal` en falso: con esos valores la red no corre y el orden de `choose` es el histórico. Reglas 10 solo adopta `habituacion = 0,35` para mundos nuevos.

La fauna viva, con el interruptor `v23.fauna`, no usa esa red. `leyFauna` ([ley-fauna.ts](../src/world/ley-fauna.ts)) percibe en F2 y llama a `elegirFaunaV23`. `decidirFauna` sigue en [fauna.ts](../src/world/decision/fauna.ts) como plan por especie; no es el paso que sustituye `leyFauna`.

### 1. Entradas sensoriales

Hay dos ventanas distintas. Confundirlas cambia el radio y el significado de cada canal.

#### Ventana de `choose` y de la percepción de lote

`RADIUS = 7` ([tipos.ts](../src/world/mundo/tipos.ts)). [percepcion.ts](../src/world/decision/percepcion.ts) arma una ventana cuadrada:

| Constante | Valor | Papel |
|---|---|---|
| `LADO_VENTANA` | `2 * RADIUS + 1` = 15 | Lado de la ventana |
| `CELDAS_VENTANA` | 225 | Celdas, también las de fuera del disco |
| `CENTRO_VENTANA` | `RADIUS * 15 + RADIUS` | Celda del actor |
| `ROUTE_CELLS` | 225 | El mismo recuento en [sentidos.ts](../src/world/decision/sentidos.ts) |
| Disco | `dx² + dy² <= RADIUS²` | `EN_DISCO` descarta las esquinas del cuadrado |
| Índice | `k = (dy + r) * 15 + (dx + r)` | Recorrer `k` es el orden de filas (dy, luego dx) |

`calcularVentana` marca cada celda transitable del disco y hace un BFS desde el centro. Los cuatro vecinos salen en este orden: `(+1, 0)`, `(0, +1)`, `(−1, 0)`, `(0, −1)`. El centro vale 0 pasos aunque su tesela no sea transitable. `SIN_RUTA = -1` es transitable sin ruta; `FUERA = -2` es fuera del disco, ausente o intransitable.

Los planes de persona ([planes.ts](../src/world/decision/planes.ts)) leen siete campos de `Terreno.campos`, en este orden de nombre: `terreno`, `comida`, `aguaPotable`, `madera`, `piedra`, `humedad`, `vegetacion`. Los códigos de terreno son la posición en `TERRENOS` más uno (`water`, `soil`, `meadow`, `shelter`); 0 significa tesela ausente. Transitable para una persona: suelo o techo (`TIERRA`). Tierra descubierta, para cultivo y obra: suelo o pradera.

Cada `Consulta` minimiza `Σ w · campo + pesoDist · distancia + pesoPasos · pasos`. En los planes de persona `pesoDist = 1` y `pesoPasos = 0`. Los filtros del contrato son inclusivos y están en f32; la ley de `choose` es una desigualdad en f64, a menudo estricta. `f32Abajo` / `f32Arriba` redondean la cota hacia fuera para no perder una celda válida. El dueño vuelve a medir la celda ganadora con la ley exacta.

| Consulta | Índice | Alcanzable | Filtro | Peso |
|---|---|---|---|---|
| `comida` | 0 | sí | `comida` > 0,025 | `comida` con peso −2 |
| `agua` | 1 | sí | `aguaPotable` > 0,005 | sin peso de campo |
| `madera` | 2 | no | `madera` ≥ 1 | sin peso de campo |
| `piedra` | 3 | no | `piedra` ≥ 1 | sin peso de campo |
| `maderaYPiedra` | 4 | no | madera ≥ 1 y piedra ≥ 1 | sin peso de campo |
| `cultivo` | 5 | no | tierra descubierta, humedad > 0,25, vegetación < 0,8 | sin peso de campo |
| `obra` | 6 | no | tierra descubierta, humedad > 0,2, vegetación > 0,15 | sin peso de campo |

`planesPersonas` publica dos planes con el mismo bloque de consultas: `PLAN.conCerebro` (`acciones = CEREBRO.acciones` = 12, `w = null`) y `PLAN.sinCerebro` (`acciones = 0`, `w = null`). Las personas no llevan `ConsultaOrganismo`: pareja, hambriento y recolectores los lee `choose` de la lista viva. `decideConCerebro` es verdadero solo si `politicaPeso > 0`, el tick ya venció `decisionAt` y hambre y sed son ≤ 0,75.

La salida de un lote ([contratos.ts](../src/world/motor/contratos.ts), `Percepcion`) trae, por actor, celdas, pasos, valor de la clave, organismos y utilidades. Sin resultado: celda −1, pasos −1, valor `Infinity`, organismo `REF_NULA`, utilidad 0. `PercibidorCpu.cerebro` evalúa la red en f64 y escribe la utilidad en `Float32Array`. El dueño rechaza una salida cuyo `tick` o `despacho` no son los del lote.

[sentidos.ts](../src/world/decision/sentidos.ts) no es un vector de canales. Son lecturas y previsiones que `choose` usa sin debitar:

| Lectura | Qué mide | Normalización que ya trae |
|---|---|---|
| `foodStock` | Comida de la tesela (SoA `foodArr` si la celda es válida; si no, `tile.food`). NaN o tesela ausente valen 0 | Unidades de stock de la tesela |
| `tileExposure` | `exposicionClimatica`. Con materia, la multiplica `(1 - bodilyShelter)`. Sin materia, un techo de terreno la anula | 0 si hay techo de terreno y no rige la ley de materia |
| `bodilyShelter` | Fracción de intemperie que para el techo de la celda. 0 si `shelterBenefitEnabled` es falso | `[0, 1]` por la condición de la pieza o del componente `roof` |
| `immediateMeal` | Comida prevista de la celda, con reparto a reserva. Cosecha `min(stock, 0,0035)`; reserva `min(cosecha * 0,25, 0,25 - inventory)` | Unidades de comida, no una fracción de red |
| `drinkingBody` | Dosis finita: `min(0,006, sed / SED_POR_UNIDAD)` y, si cabe, agua contenida ya cuantizada | No toca existencias ni recibos |
| `needRates` | Sin cuerpos: `HAMBRE_POR_PASO * foodDemand` y `(SED_POR_PASO + 0,0002 si desierto) * waterDemand`. Energía basal `0,00007`, estrés `0,00015`, fatiga `0,00009 + exposición * 0,0001` | Tasas por tick |
| `needRates` con `v23.cuerpos` | Hambre y sed de la previsión salen de `tasasBasales` (mantenimiento sobre la reserva, evaporación y tránsito sobre el agua). Energía y estrés de esta tasa valen 0. Fatiga `0,00009 + exposición * 0,0001` | El desierto y la demanda heredable no entran: el calor ya se cobró en el cuerpo |
| `bodilyDamage` | Daño de un tick por hambre, sed e intemperie. La senescencia queda fuera | Suma de `starvation`, `dehydration` y `exposure` de `updateDemography` |
| `avoidedDamageScore` | `3,1 * daño * max(0, TICKS_PER_DAY - retraso) / (salud + daño)` si el daño baja | Acotado cerca de la muerte. El 3,1 y el horizonte de un día son heurística de planificación |
| `localRestQuality` | Calidad de la instalación para `restBody` | La devuelve `facilityRestQuality` |

`BodyState` ([body.ts](../src/world/body.ts)) guarda hambre, sed, fatiga y energía, cada una exigida en `[0, 1]` por `assertBody`. Con un cuerpo de átomos (`tieneCuerpoMaterial`), hambre, sed y energía son vistas que escribe la ley: estas funciones solo mueven la fatiga y cobran el esfuerzo en julios. Comer y beber son traslados (`ingerir`, `beber`), no sumas. [needs.ts](../src/world/needs.ts) reexpone `advanceBody` y, con `necesidadesDeVista`, copia `hambre`, `sed` y `energia` de `VistaCuerpo` recortadas a `[0, 1]`. La fatiga sigue siendo escalar.

#### Observación local de la red (radio 4, doce canales)

La red no ve la ventana de radio 7. `computeLocalPolicyObservation` ([politica-obs.ts](../src/world/politica-obs.ts)) recorre el disco `dx² + dy² <= 16` (radio euclídeo 4) y escribe doce f64. `extractLocalObservation` y `encodeObs` hacen lo mismo con cada canal: recorte a `[0, 1]` y luego `2c − 1`, de modo que la red recibe `[-1, 1]`. Un valor no finito es un error.

El orden es el de `LocalObservationInput` ([politica.ts](../src/world/politica.ts)) y el de la columna `observacion` (`CEREBRO.entradas = 12`):

| # | Canal | Crudo, antes del recorte a `[0, 1]` |
|---|---|---|
| 0 | `hunger` | `person.hunger` |
| 1 | `thirst` | `person.thirst` |
| 2 | `fatigue` | `person.fatigue` |
| 3 | `energy` | `person.energy` |
| 4 | `inventoryFrac` | `inventory / 0,25` |
| 5 | `localFood` | Suma de comida de las celdas de tierra del disco, dividida por `max(1, land)` |
| 6 | `localWater` | `(celdas con agua potable > 0,005) / land * 3` |
| 7 | `localCrowd` | `vecinos.length / 16` |
| 8 | `localShelter` | Celdas de terreno `shelter` en el disco, divididas por 4 |
| 9 | `localResources` | `(madera + piedra) / 24` sobre esas celdas de tierra |
| 10 | `communityTrust` | Media de `person.bonds[id]` de los vecinos en el disco de radio `RADIUS` que arma `localPolicyObservation`. Sin vecinos, 0 |
| 11 | `biomeNovelty` | Celdas de tierra del disco que no están en `person.visited`, divididas por `land` |

El agua (`terrain === 'water'`, o el código SoA `TERRAIN_WATER`) no cuenta como tierra: no suma comida, agua potable, techo ni material, ni entra en `land`. La piedra se lee del objeto tesela (`tile.stone`); comida, agua potable, madera y terreno salen del SoA cuando hay celda válida. Los vecinos de la observación de política son otras personas a distancia ≤ `RADIUS` (7), no las del disco de radio 4: el canal `localCrowd` puede contar gente fuera de las  celdas que alimentan comida y agua.

`CEREBRO` y `POLICY_*` coinciden: 12 entradas, 8 ocultas, 12 acciones, 212 pesos. `COLUMNAS_CEREBRO` guarda por slot `observacion` (12), `politica` (212) y `sesgo` (12), en f64 (`TIPO_CEREBRO`). La fauna deja esas columnas en 0.

#### Memoria local que ya existe

No hay una capa recurrente en la red. La memoria que la decisión ya consulta es esta:

| Memoria | Dónde vive | Qué recuerda | ¿Pasa a la cría? |
|---|---|---|---|
| `person.visited` | Lista `"x,y"` con máscara de 81 bits (ventana 9×9) en `visitedWindows` | Celdas ya pisadas, para `biomeNovelty` | No. `reproduce` vacía `visited` |
| `person.values` | Mapa `contexto:acción`, recorte a ±0,3 | Preferencia tras un resultado, con `learningRate` | No. La cría nace con `values: {}` |
| `PolicyPlasticity` | `bias[12]` en ±0,5, `trace[12]` en `[0, 1]` y, si hay aprendizaje causal, `baseline[4]`, `at` y `body[4]` | Sesgo de la vida y línea base por contexto `ready`, `hungry`, `thirsty`, `tired` | No. `initialPolicyPlasticity` pone sesgo y traza a 0 |
| `person.bonds`, hábitos, experiencias | Estado de la persona | Confianza, lugares, texto reciente | No se copian como alelos. La cultura de la cría sale de `inheritCulture` |
| Fauna V23 | `habituacion`, `sobresalto`, `aguaRecordada`, `rumbo` en el estado del animal | Miedo, último agua, rumbo del paso | La cría de `cruzar` nace con habituación 0 |
| Fauna por especie | `animal.memory`, TTL `MEMORY_TTL` | Comida y agua vistas, y si la celda se visitó | Es estado del individuo, no un gen |

La traza no causal decae `0,8` por llamada y la acción elegida pasa a 1. La traza causal decae con los ticks: olvido `exp(−Δt / memoriaResultadoTicks)` y elegibilidad `exp(−Δt · 20 / memoriaResultadoTicks)`. `memoriaResultadoTicks` vale 2400 en el default (un día del mundo, unos 120 ticks de elegibilidad). El retorno causal es `4 · ((hambre, sed y fatiga que bajan) + (energía que sube)) + serviceBenefit`, recortado a ±1. La primera llamada solo fija la marca corporal y devuelve 0.

#### Fauna: qué entra en la decisión

**Plan por especie** (`planFauna`, `decidirFauna`). El radio de consulta es `2 + floor(genes.perception * 4)`. El radio de amenaza es `min(radio, 1 + floor(genes.perception * 5))`. Campos de terreno de esa fase: hábitat, agua, alimento, y dos banderas de disponibilidad. Cada recurso minimiza `2 · distancia Manhattan − campo`, con filtro de disponibilidad en `[1, 1]`. Dieta fija: el lobo come liebre, ciervo, jabalí y zorro; el zorro come liebre. Hábitat transitable: agua si la especie es `fish` (código 1); si no, tierra (código 0).

**Ley V23** (`percibir` en [ley-fauna.ts](../src/world/ley-fauna.ts), `elegirFaunaV23`). Por animal, en F2:

- Agentes en `max(radioVista, RADIO_PAREJA)` si es fértil, y si no solo `radioVista`. `radioVista = 2 + 4 · sat(percepcion)` (`RADIO_VISTA_MIN`, `RADIO_VISTA_GEN` en [naturaleza.ts](../src/shared/naturaleza.ts)). `RADIO_PAREJA = 12` celdas Manhattan.
- De cada agente: ref, uid, si es persona, posición, distancia euclídea, masa, carnivoría, velocidad, defensa, afinidad genética y si puede ser pareja.
- De cada celda del disco: celda, coordenadas, distancia, si es habitable para su `acuatico`, comida (pasto), humedad en `[0, 1]`, julios de carroña, agua (potable, vecina y, si es acuático, abierta) y metros libres (`AREA_CELDA` menos ocupación, devolviendo la propia huella en la celda actual).
- Escalares del perceptor: alarma de su celda, `jPorKgPasto` medido en el paso, julios de carroña bajo sus pies.

`YoFauna` aporta al mismo paso masa, genoma, hambre, sed, reserva, hueco digestivo, fertilidad y el agua o el rumbo que ya guardaba. Nada de eso lee un stock fuera del disco que `percibir` acaba de armar.

### 2. Puntuaciones actuales

#### Personas: umbrales fijos

`UMBRAL` en [planes.ts](../src/world/decision/planes.ts) es la única tabla de esas cotas. `choose` las repite al aceptar una celda:

| Umbral | Valor | Uso |
|---|---|---|
| `comida` | > 0,025 | Alimento visible |
| `agua` | > 0,005 | Agua potable |
| `material` | ≥ 1 | Madera o piedra |
| `humedadCultivo` | > 0,25 | Cultivo |
| `vegetacionCultivo` | < 0,8 | Cultivo |
| `humedadObra` | > 0,2 | Obra |
| `vegetacionObra` | > 0,15 | Obra |
| `hambreAjena` | > 0,27 | A quién compartir |
| `radioCompartir` | ≤ 2 celdas | Alcance de ese hambre ajena |

Otras cotas fijas dentro de `choose`, independientes del genoma:

| Cota | Efecto |
|---|---|
| Sed, hambre y fatiga ≤ 0,5 | `conducta.aptitud` puede sumar ventaja comparativa. Por encima, la aptitud vale 0 |
| Hambre o sed > 0,75 | `politicaPeso` efectivo vale 0 |
| Sed ≤ 0,72, hambre ≤ 0,72 y fatiga ≤ 0,8, sin búsqueda de emergencia | `politicaAutonomia` puede atenuar heurísticas estratégicas con factor `1 − autonomia · 0,55` |
| Hambre > 0,85 o sed > 0,85, y energía < 0,01 o fatiga > 0,98, con `vinculoEncuentro > 0` | Subsistencia desesperada: comer y beber no exigen el presupuesto de esfuerzo |
| Comando directo | Puntuación 5 si hambre < 0,85, sed < 0,85, fatiga < 0,88 y energía > 0,15 |
| Contexto de `valueKey` | `thirsty` si sed > 0,5; si no, `hungry` si hambre > 0,5; si no, `tired` si fatiga > 0,5; si no, `ready` |
| Caza con cuerpo material | La celda entra si `tile.fauna ≥ 2` o el hambre real es > 0,8. El aporte del bocado tiene que superar el coste del camino y del trabajo |
| Susurro | Puntuación `4 · escuchaDe(genome) · (1 − presión)`, con presión `max(hambre, sed, fatiga, 1 − energía)` |

`ventajaComparativa` es fija dada la persona y la acción: el rasgo del oficio menos la media de los cinco rasgos de esa misma persona. Vale 0 si la acción no es oficio. El mapa `RASGO_DEL_OFICIO` asigna explorar, investigar e inventar a `curiosity`; recolectar, cultivar, construir, reparar y fabricar a `industriousness`; cazar a `resilience`; compartir a `care`; cooperar a `sociability`. Comer, beber, descansar, acercarse, acompañar, retirarse y el `forage` de crianza no son oficios.

#### Personas: términos que dependen del estado

El candidato de explorar nace en `0,33 + curiosity · 0,18` y luego puede recibir aptitud, daño evitable, valores, habituación y el delta de la red. El resto de las puntuaciones base mezclan un coeficiente fijo con el cuerpo o el rasgo del momento:

| Acción | Forma de la puntuación base, antes del alivio y de la red |
|---|---|
| `eat` | `max(0, demanda − 0,22) · 2,5 − distancia · 0,02`. `demanda` es hambre, apetito de tejido o la demanda de la cría, según el limitante |
| Comer reserva ya en la celda | `max(0, hambre − 0,22) · 2,5` si `immediateMeal > 0` y el daño baja |
| `drink` | `max(0, sed − 0,18) · 3,1 − distancia · 0,015` |
| `forage` de rebaño | `max(0, hambre − 0,1) · 2 + 0,35` |
| `forage` de planta con cuerpo | `care · (1 − hambre) · (1 − comidaCargada / (basal · TICKS_PER_DAY))` |
| `hunt` sin cuerpo material | `max(0, hambre − 0,18) · 2 + industriousness · 0,18`, más 0,2 si no hay comida > 0,2, menos `stewardship · 0,15` si el hambre es < 0,8 y la fauna de la celda es ≤ 1 |
| `hunt` con cuerpo | `motivoCaza · (1 + min(0, ventajaCaza)) − distancia · 0,02`, con `motivoCaza = max(0, apetitoCaza − 0,22) · 2,5` |
| `gather` | `0,15 + industriousness · 0,4 + (0,2 si no hay techo)` |
| `farm` | `0,12 + industriousness · 0,3 + stewardship · 0,12 + (0,2 si la comida de la celda es < 0,2)` |
| `rest` | `max(fatiga · 1,75 + (1 − energía) · 1,2 · recuperación + noche, motivo de agua si hace falta recuperar el manejo)`. De noche suma 0,1, o `0,1 · recoveryDemand` si el aprendizaje causal está encendido |
| Acercarse a la pareja | `closeness · (0,65 + sociability · 0,45)` |
| Acompañar | `0,18 + sociability · 0,1 + (0,1 si la pareja descansa)` |
| Retirarse | `1,1 + socialLoad` |
| Invitación | `0,67 + sociability · 0,15` si hambre < 0,65, fatiga < 0,7, carga social < 0,7 y la invitación cae en el radio |
| Hábito de lugar | `0,43 + fuerza · 0,3` si la fuerza es ≥ 0,5, el lugar es útil y hambre < 0,5 |

Después, cada candidato que se puede pagar suma `avoidedDamageScore` del daño que esa acción evitaría (comida, agua, techo, caza). Luego suma `person.values[valueKey]`. Si `habituacion > 0`, resta `habituacion · (0,5 + curiosity) · (veces de esa acción / veces totales)`. Si `aptitud > 0`, cada oficio distinto de explorar suma `aptitud · ventajaComparativa`. Explorar ya lo recibió al crear el candidato.

La red, al final y solo con peso efectivo > 0, suma `policyActionBias`: la salida de esa acción por `politicaPeso`. Peso ≤ 0 o acción fuera de las doce salidas valen 0. `research`, `craft`, `invent` y `repair` leen la salida `tech`. Con aprendizaje causal, el delta de `rest` se multiplica por `clamp(fatiga + (1 − energía))`. Explorar de emergencia (sed sin agua, o lluvia sin techo viable) no recibe delta. Con autonomía > 0, el cortejo, el reencuentro, el forraje familiar y un candidato que ya trae recuerdo tampoco reciben delta.

Las doce salidas, en orden, son `POLICY_ACTIONS`: `explore`, `eat`, `forage`, `drink`, `hunt`, `rest`, `share`, `gather`, `farm`, `build`, `cooperate`, `tech`.

La evaluación es la de `evaluateRow`: disposición `W1[8][12]` (índices 0..95), sesgo oculto `b1` (96..103), `W2[12][8]` (104..199), sesgo de acción `b2` (200..211). Cada capa aplica `softSign(x) = x / (1 + |x|)`. El sesgo de plasticidad entra **dentro** de la última activación: `softSign(suma + bias[acción])`. Los planes de persona llevan `w = null`, así que no se suma `W · rasgos`. `prepararCerebros` escribe observación y sesgo en F2, antes de lanzar, para las filas con cerebro, y reescribe los pesos heredados cuando la generación del slot cambió.

`outcome` actualiza `values` con `learningRate` y, si el peso de política es > 0, la plasticidad. El genoma de rasgos no se toca. Una habilidad sube 0,008 solo si el resultado fue útil. El comentario del suceso llama «plasticidad heredable» al `learningRate`; el alelo no cambia en esa función. Lo que se hereda de la política son los pesos, en el nacimiento, no este sesgo.

#### Fauna por especie: umbrales fijos y desempates

`decidirFauna` es una cascada, no una suma de pesos. Carnívoro y amenaza: `genes.carnivory ≥ 0,6`. Sed: `thirst > 0,42`. Hambre: `hunger > 0,38`. Pasta si hay hambre, no hay presa y `carnivory < 0,6`. Descanso si `energy < 0,4` o `fatigue > 0,55`, o si el encuentro de cría está listo salvo por energía. Agua y alimento de la consulta exigen el campo `> 0,001`. La novedad de una celda es `min(1, (tick − visita) / MEMORY_TTL)` si ya se visitó, o 2 si no, más un hash en `[0, 0,2)`. Esos números son fijos. Cuál gana depende del cuerpo, de si hay amenaza y de la distancia.

#### Fauna V23: genes y energía, sin pesos de red

`elegirFaunaV23` compara rendimientos en julios, no una tabla de coeficientes aprendidos.

| Magnitud | Fórmula en el código | Qué es fijo y qué es estado |
|---|---|---|
| Miedo | `sat(cautela) · (1 − sat(habituación)) · amenaza + alarma + sobresalto` | Cautela es gen. Habituación, alarma y sobresalto son estado |
| Amenaza de un agente | `(persona ? 1 : sat(carnivoría)²) · (masaAjena / masa) / (1 + d)` | La masa y la carnivoría del otro son de ese otro |
| Huida | Si miedo > `reservaRel` y hay amenaza, y hay contacto o no hay sed ni hambre urgentes | Urgente: sed ≥ 0,5 (`sed ≥ 1 − sed`) y hambre vital > 0,5 |
| Agua | BFS a la celda con agua, solo por celdas habitables con hueco ≥ huella propia | El primer paso es la geometría del disco, no un peso |
| Pasto | `min(ración, comida · jPorKgPasto) · (1 − carnivoría) − C_MOVER · masa · d` | `TASA_PASTOREO`, `EXPONENTE_PASTOREO` y `C_MOVER` son constantes de [naturaleza.ts](../src/shared/naturaleza.ts). El julios/kg lo mide el paso |
| Carne o pasto | `prefiereCarne`: `sat(carnivoría) · jCarne > (1 − sat(carnivoría)) · jPasto` | Los dos julios/kg son del tejido y del pasto de este tick |
| Presa | `min(masaPresa, hueco) · jPorKgCarne · carnivoría − persecución − riesgo` | Persecución `C_MOVER · masa · d · max(1, vPresa / vPropia)`. Riesgo `sat(defensa) · (masaPresa / masa) · reservaJ` |
| Cría frente a comer | `reservaRel − max(hambre, sed)` si hay pareja compatible | Solo si `fertil` |
| Empate de pasto o de pareja | `azar() < 0,5` | En `h = 1` ese azar es el del dueño. Con la vía V32 es Philox |

`viaV32` cambia una sola comparación de la huida: la distancia al centro de amenaza pasa de `Math.hypot` al cuadrado `dx² + dy²`. La captura `capturaFaunaV32` llama a `elegirFaunaV23` con `viaV32 = true` y `azarPhilox(semilla, tick, uid)`. El `h = 1` sin objeto GPU ligado sigue con `Math.hypot` y con `c.azar()`.

### 3. Genoma actual

#### Personas: ocho loci diploides

[genetics.ts](../src/world/genetics.ts). `GENE_COUNT = 8`, `ALLELE_COUNT = 16`. Son parámetros del modelo. Un genoma de 14 alelos (siete genes, mundo anterior a V23) no migra: `assertGenome` lanza y la versión exige un mundo nuevo.

| Locus | Alelos | Fenotipo | Cómo se expresa |
|---|---|---|---|
| 0 | 0, 1 | `curiosity` | Media de los dos alelos, en `expressGenome` |
| 1 | 2, 3 | `sociability` | Igual |
| 2 | 4, 5 | `industriousness` | Igual |
| 3 | 6, 7 | `care` | Igual. `generosity` de la persona copia este valor |
| 4 | 8, 9 | `resilience` | Igual |
| 5 | 10, 11 | Ritmo de aprendizaje | El fundador parte de 0,5. `learningRate = 0,04 + media · 0,16`, luego en `[0,04, 0,20]` |
| 6 | 12, 13 | Cooperación | El fundador parte de `0,2 + U(0,1) · 0,65` con `localRandom(seed, "genome:" + id)`. `cooperation` es la media, en `[0, 1]` |
| 7 `ESCUCHA_LOCUS` | 14, 15 | Escucha | Tirada aparte: `0,2 + localRandom(seed, "escucha:" + id)() · 0,6`, intervalo `[0,2, 0,8]` antes de la varianza. `escuchaDe` es la media y se recalcula del genoma |

`founderGenome(seed, id, traits, varianza)` copia los cinco rasgos que le pasan, el 0,5 de aprendizaje, la cooperación aleatoria y la escucha. Cada valor se duplica en dos alelos. Si `varianza > 0`, cada alelo suma una gaussiana de desviación `sqrt(varianza) · 1,5` y pasa por `softClamp`. `EXCESS_SOFTENING = 0,02`: fuera de `[0, 1]` el excedente se acerca al borde sin caer todos los excedentes distintos en el mismo 0 o 1. El default `genes.varianzaFundadores` es 0,15. `genes.tasaMutacion` default es 1.

`inheritGenome` exige dos progenitores distintos. Por locus toma un alelo al azar de cada progenitor (`localRandom(seed, "inherit:" + childId)`, LCG). Con probabilidad `mutationRate` suma `(U − 0,5) · 0,16` y recorta con `clamp` duro a `[0, 1]`. La tasa que usan los nacimientos es `DEFAULT_MUTATION_RATE · genes.tasaMutacion`, con `DEFAULT_MUTATION_RATE = 0,08`. Generación = máximo de los padres más uno. `mutations` cuenta alelos tocados, a lo sumo 16. `learningRate` y `cooperation` se recalculan de los alelos nuevos.

`localRandom` es un LCG (`1664525`, `1013904223`) salado por FNV del texto. La misma semilla y la misma sal repiten la sucesión. No es Philox.

**S e I.** En [crear.ts](../src/world/mundo/crear.ts) los índices 0 y 1 nacen con `role` `'S'` e `'I'` e ids `'s'` e `'i'`. `seededTraits(seed, index)` les escribe los cinco rasgos (`curiosity`, `sociability` e `industriousness` en `[0,1, 0,95]`, `care` en `[0,05, 0,95]`, `resilience` en `[0,1, 0,95]`). `expressGenome` se aplica solo si `role === 'neighbor'`. Con varianza de fundadores distinta de 0, los cinco rasgos visibles de S e I pueden dejar de coincidir con la media de sus alelos: el comentario del código conserva esa caracterización escrita. La escucha sí sale de los alelos, también para ellos. No pasan por `assignFounderAge`. No gestan: `causaNoCria` devuelve `'rol'` («No es mortal: S e I no gestan») y [natalidad.ts](../src/world/natalidad.ts) salta todo `role !== 'neighbor'`. El nacimiento heredado de [nacer.ts](../src/world/demografia/nacer.ts) crea hijos con `role: 'neighbor'`. La demografía marca `protected` cuando el rol no es vecino (`bodilyDamage` usa `person.role !== 'neighbor'`).

#### Política: 212 pesos, aparte de los ocho loci

`PolicyGenome` es `{ weights: number[] }` de largo `POLICY_WEIGHTS = 212`, cada peso en `[-1, 1]`. `founderPolicy(seed, id, variance = 0,25)` tira una gaussiana de desviación `sqrt(variance)` con `localRandom(seed, "policy:" + id)` y recorta a `[-1, 1]`. El mundo solo les crea `policy` al nacer si `politicaPeso > 0`. Si no, `ensurePersonPolicy` la crea en la primera decisión con la misma función.

`inheritPolicy` recombina peso a peso: cada índice sale del progenitor que diga una moneda (`U < 0,5`) y, con probabilidad `mutationRate`, suma una gaussiana de desviación 0,08 recortada a `[-1, 1]`. La sal es `"policy-inherit:" + childId`. Los nacimientos le pasan la misma tasa `0,08 · tasaMutacion`. Sesgo, traza, línea base y cuerpo de la plasticidad no entran en esta función. `reproduce` lo borra a propósito y, si el peso es > 0, vuelve a llamar a `inheritPolicy` y a `initialPolicyPlasticity`. [natalidad.ts](../src/world/natalidad.ts) hace el mismo corte al gestar.

`assertPolicyGenome` exige exactamente 212 finitos en `[-1, 1]`. `policyDiversity` es la distancia coseno media de los pesos con signo, en `[0, 2]`.

#### Fauna: once números continuos

`GEN` / `GENES_FAUNA = 11` en [fauna.ts](../src/world/decision/fauna.ts). Todos en `[0, 1]` salvo `lnMasa` (logaritmo de la masa adulta en kg, sin cota) y `acuatico` (0 o 1).

| Índice | Nombre | Índice | Nombre |
|---|---|---|---|
| 0 | `velocidad` | 6 | `cautela` |
| 1 | `percepcion` | 7 | `lnMasa` |
| 2 | `metabolismo` | 8 | `pelaje` |
| 3 | `carnivoria` | 9 | `defensa` |
| 4 | `eficienciaAgua` | 10 | `acuatico` |
| 5 | `camuflaje` | | |

`cruzar` ([ley-fauna.ts](../src/world/ley-fauna.ts)): media de los dos progenitores. `acuatico` elige al padre o a la madre con el azar del dueño. `lnMasa` suma `(U − 0,5) · MUTACION_LNMASA` (`0,05`). El resto suma `(U − 0,5) · MUTACION_GEN` (`0,03`) y `sat01`. `distanciaGenetica` suma diferencias absolutas; `lnMasa` va en valor absoluto crudo y `acuatico` cuenta doble. `GENOMA_ANCHO = 16` es el ancho de la columna del frente: la fauna usa las once primeras posiciones.

La columna `rasgos` del frente tiene ancho `RASGOS_ANCHO = 8` (media por locus del genoma diploide humano). Los planes de persona no la multiplican: `w` es null. Queda disponible para un plan que sí traiga tabla W.

### 4. Propuesta: pesos heredables, mutación y validación en `h = 1`

La red que [CIENCIA.md](CIENCIA.md#neuroevolución-después-de-afinar-el-mundo) describe como experimento posterior ya tiene cimiento en el servicio, apagado por `politicaPeso = 0`. La propuesta es usar ese cimiento, no sustituirlo por otra familia de modelos ni por un LLM de tick.

**Qué se hereda.** Solo `PolicyGenome.weights` (212 números en `[-1, 1]`) y los 16 alelos de rasgos. La propuesta no pliega los 212 pesos dentro de los ocho loci: son otra representación, con otra sal de azar y otro operador (`inheritPolicy` frente a `inheritGenome`). Fundirlos obligaría a redefinir `assertGenome` y la columna `rasgos`.

**Qué no se hereda.** `PolicyPlasticity` (sesgo, traza, línea base, marca corporal), `values`, habilidades, `visited`, recetas y recuerdos. `reproduce` y la gestación V23 ya arrancan la plasticidad en cero. Aprender sigue sin escribir el genoma. La cultura sigue en `inheritCulture` y en la enseñanza, que exige un procedimiento fabricado con éxito.

**Mutación.** La propuesta deja los operadores que el código ya fija:

- Rasgos: un alelo de cada progenitor por locus, probabilidad `0,08 · genes.tasaMutacion`, paso uniforme `(U − 0,5) · 0,16`, `clamp` a `[0, 1]`.
- Política: moneda por peso, misma probabilidad, gaussiana de desviación 0,08, `clamp` a `[-1, 1]`.
- Fauna: media, `MUTACION_GEN = 0,03` con `sat01`, `MUTACION_LNMASA = 0,05` sin cota, `acuatico` discreto.

Una tercera fuente de azar (otro LCG, un Philox de política distinto de `localRandom`) cambiaría descendientes ya reproducibles. La propuesta no la añade.

**Acción.** La red no elige fuera de `choose` ni escribe lotes. Su salida entra como `policyActionBias` sobre candidatos que el selector ya consideró pagables. Hambre o sed > 0,75 anulan el peso. Las acciones siguen pagando cuerpo, camino y trabajo por las leyes actuales. La red no ve stocks remotos: sus doce canales son el disco de radio 4, el cuerpo y los vecinos ya recortados. No se le añade un canal de población, de inventario global ni de recompensa de obra vacía.

**Memoria recurrente.** [CIENCIA.md](CIENCIA.md#neuroevolución-después-de-afinar-el-mundo) la admite solo si una medición muestra ventaja. Hoy la memoria de la decisión es el sesgo de plasticidad, `visited` y los vínculos. La propuesta no inserta una capa recurrente en `evaluateRow` hasta que un control en `h = 1` (misma semilla, aprendizaje causal apagado frente a encendido, selector con `politicaPeso = 0` como línea base) deje esa ventaja escrita. Mientras tanto, `CEREBRO` sigue en 12, 8 y 12.

**`h = 1`.** Constitución: un hilo, sin GPU, semilla explícita. `PercepcionGpu.usar` ya devuelve falso si `hilos === 1`. La validación de una política compara, en ese modo:

1. `evaluatePolicySingle` y la función `cerebro` de [percepcion.ts](../src/world/decision/percepcion.ts) sobre la misma observación, los mismos 212 pesos y el mismo sesgo. La disposición de índices (0..95, 96..103, 104..199, 200..211) es la ley. Una diferencia de bits es un fallo, no un empate.
2. `localRandom` con la sal `policy:` / `policy-inherit:` / `inherit:` / `escucha:`. Dos corridas con la misma semilla y los mismos parámetros dan los mismos alelos, los mismos pesos y el mismo `choose`.
3. Tres controles que [CIENCIA.md](CIENCIA.md#neuroevolución-después-de-afinar-el-mundo) ya pide, con presupuesto y semillas reservados antes del ajuste: selector actual (`politicaPeso = 0`), variación neutral (pesos heredados con la tasa de mutación y sin actualizar plasticidad) y aprendizaje apagado frente a encendido (`adaptationEnabled`, `aprendizajeCausal`). La calidad que esa sección nombra —continuidad de vecinos mortales, necesidades, mantenimiento material, escasez— no se sustituye por población final, número de obras ni norma de los pesos.
4. S e I fuera del éxito. Aunque `politicaPeso > 0` les cree `founderPolicy(seed, "s"|"i")` como a cualquier fundador, su linaje no entra en la comparación: no gestan, sus cinco rasgos visibles siguen siendo `seededTraits`, y ninguna métrica de la tanda los cuenta como victoria demográfica. Este borrador no toca su texto ni sus recuerdos.

**Dónde no corre el experimento.** Réplicas de laboratorio con `CARTA_DATA_DIR` temporal. El mundo que ven los clientes sigue siendo uno. QDax, citado en CIENCIA como prototipo medido, no entra en el backend de este servicio ni en el tick. Un simulador vectorizado que se use para buscar políticas se contrasta otra vez en el motor real antes de que un peso cruce al servicio.

**Señal visible.** Principio VII: si un delta de política cambia la acción ganadora, el candidato ya guarda `policyDelta` y `prePolicyScore`. La propuesta es mostrar ese par en la causa que la vista ya enseña, sin una biografía nueva de S e I.

```mermaid
flowchart LR
  disco["Disco radio 4 y cuerpo en 0 a 1"] --> obs["Doce canales en -1 a 1"]
  ventana["Ventana radio 7 y umbrales fijos"] --> selector["choose arma candidatos"]
  obs --> red["Red 12-8-12 y sesgo de vida"]
  red --> selector
  selector --> accion["Accion que el cuerpo y la arena cobran"]
  accion --> sesgo["Sesgo traza y valores de esta vida"]
  accion --> hijos["inheritGenome e inheritPolicy en el nacimiento"]
  hijos --> red
```

<a id="frente-v37-2-aceleracion-cuda-mas-alla-de-percepcion"></a>

## Frente V37-2 — Aceleración CUDA más allá de percepción

La percepción de fauna y de personas ya tiene kernels. Este frente mira el trabajo por tick que sigue en CPU y el único gancho de materia que ya sale a una tarjeta sin darle la pluma del libro.

[CIENCIA.md](CIENCIA.md#escala-física-del-cómputo-muro-de-dram-pcie-y-separación-de-ejes) separa dos ejes. El de teselas es un barrido denso, limitado por el ancho de banda de la DRAM de la CPU; una GPU solo lo adelanta si el campo queda residente en VRAM y no cruza PCIe en cada tick. El de habitantes (`choose`, actuar, cooperación, tecnología, demografía) es irregular y sigue en CPU. Esa medición no decide, por sí sola, un kernel nuevo de química o de crecimiento: fija el orden en el que vale la pena probarlo.

### 1. Qué corre en CPU cada tick, y qué gancho ya existe

#### Página material — [mundo.ts](../src/world/materia/mundo.ts)

`MundoMaterial` guarda por tesela un lote de Suelo, un lote de Agua si la tesela es vaso, y un lote de Vida (hoja, fruto y tronco). Por página de 16×16 guarda Aire, cielo y mar. La roca latente no está en la arena. El paso de una página, cada `K = max(1, floor(v23.cadenciaMateria))` ticks (el default de `cadenciaMateria` es 60), lo reparte `pasarPagina`:

| Tramo | Función | Qué toca | ¿Hay gancho GPU hoy? |
|---|---|---|---|
| Media ventana de vida, o la ventana entera si el reparto no es `strang` o `dt ≤ 1` | `pasarAntes` → `vivir` → `crecer` y `caer` | Por tesela: `arena.cuantos` de suelo, vida y aire; `entero` con el LCG de la página (`tomarAzar` / `dejarAzar`); plantillas de órgano; libro del sol como fuente | No |
| Química de suelos | `quimicaSuelos` | Un `pasoLote` por lote de suelo, con `K_SUELO` (κ de suelo en las cuatro familias, H–H aparte) | Sí, si `v23.materiaGpu`: [ley-mundo.ts](../src/world/materia/ley-mundo.ts) `lanzarQuimicaSuelos` |
| Charcas | `quimicaCharcas` | `pasoLote` de cada lote de agua, κ nula | No. Con tarjeta, este bucle corre en CPU mientras la tarjeta propone la química del suelo |
| Aire de la página | `pasarDespues` | Un `pasoLote` del lote de aire, κ nula | No |
| Intercambio suelo–aire | `intercambiarSuelo` | Cuantos de gases entre el suelo y el aire de la página | No |
| Charca o lámina | `fluir` | H₂O y calor entre agua y suelo, o entre mar y sedimento | No |
| Ciclo del agua | `vapor`, `mezclarCielo`, `llover`, `escurrir`, `manar`, `enviar`, `posar` | Lotes de la página y los búferes `transito` / `transitoSuperficie` (SAB) hacia la vecina | No. `recibir` abona en la segunda fase lo que las vecinas ya escribieron |
| Caída de vida ya contada | `descomponer` | Lote de vida hacia el suelo | No |
| Segunda media ventana | `vivir` otra vez, solo con reparto `strang` y `dt > 1` | Los mismos lotes | No |
| Termostato | `termostato` sobre suelo, vida, agua, aire, mar y cielo | Calor como radiación, asiento en el libro | No |
| Ventana dormida | `pasarDormida` | Vida y ciclo del agua, sin el barrido químico de cada tesela | No |

`crecer` es el bucle denso de la ventana de vida. Por tesela y por órgano (`hoja`, `fruto`, `tronco`) calcula Liebig sobre N mineral y fosfato (`nutrientes`: Monod con `kmN` y `kmP`), reinvierte fruto en hoja cuando `cobertura / REFERENCIA.capacidad` baja de 1 (`REFERENCIA.capacidad` es `recursos.capacidadPastizal`, 0,7 en el parámetro por defecto; la fracción es `0,5 · max(0, 1 − cobertura / capacidad)`), y corta el crecimiento a los cuantos reales de agua y CO₂. `entero(x, azar)` consume el azar de la página en orden de tesela. Ese orden es parte del resultado.

Los índices de lote (`suelo`, `vida`, `aire`, `agua`, `mar`, `cielo`) y las máscaras de página viven en `SharedArrayBuffer` creados por `sab()` dentro de `MundoMaterial`. El laboratorio construye su propia `ArenaLotes`. En el motor, la arena es la del dueño (`CtxLeyMateria`).

#### Integrador — [paso.ts](../src/world/materia/paso.ts)

`pasoLote(c, lote, dt, kappa)` es quien decide cuántas veces reacciona un lote. No mueve átomos por su cuenta: cada aplicación pasa por `ArenaMateria.aplicar`, que conserva átomos y energía (el comentario de cabecera lo llama I2).

Un paso mide temperatura, volumen y nivel al empezar y los mantiene en los pases encadenados (`PASES_ENCADENADOS = 8`, ventanas `dt/2`, `dt/4`, …). `integrar` cierra los canales que no comparten reactivo y, si comparten, parte el `dt` en subpasos (`SUBPASO = 0,5`, tope `SUBPASOS_MAX = 200`, reactivo olvidado por debajo de `AGOTADO = 2⁻¹⁰`). Los cuantos se sortean con una multinomial; el azar es `c.azar()`, sembrado, nunca `Math.random`. El recorte de una endotérmica usa el calor del propio paso. `cuentaIntegrador` cuenta integraciones, competiciones, subpasos e instantáneos en el hilo.

Ese bucle es el coste por lote de suelo, de charca, de aire y de cualquier otro lote que alguien avance con `pasoLote` (un fuego usa el mismo `pasoLote` con κ nula). Es secuencial por lote y, dentro del lote, secuencial por subpaso, porque el azar y el recorte dependen de lo ya consumido.

#### Arena — [arena.ts](../src/world/materia/arena.ts)

`ArenaLotes` es la `ArenaMateria` de un hilo dueño. `LOTES_POR_BLOQUE = 256`. Cada lote tiene ocho ranuras en línea (`RANURAS = 8`); las especies de más van a desborde. El contenido físico denso, sin copia, es `VistaDensaMateria`:

- `esp`: `Uint32Array` de ids de sustancia.
- `cant`: `Float64Array` de cuantos, enteros exactos por debajo de 2⁵³.
- `calor`: `Float64Array`.
- `exceso`: `Uint32Array`, puntero de desborde.

La indexación es por bloque y por ranura dentro del bloque de 256. Las vistas tienen longitud fija a propósito: una vista sin longitud sobre un SAB que crece obliga a V8 a releer `byteLength` en cada acceso. `vistaDensa()` se recrea cuando el SAB crece en F0. Una vista guardada queda obsoleta en cuanto el SAB crece; `vigente()` es la comprobación, y `generacion` sube en cada recreación.

Solo el dueño muta un lote. Liberar un lote que aún tiene cuantos o calor es fatal. Lo que entra o sale del mundo pasa por fuente y sumidero. Los pares de `aplicar` los asienta el libro del hilo.

#### Fauna — [ley-fauna.ts](../src/world/ley-fauna.ts)

| Fase | CPU | GPU opcional |
|---|---|---|
| F1 | `sincronizar`. Cada `TAU_ALARMA` (240) ticks, `podarAlarmaLocal` | No |
| F2 | Vistas de cuerpo, ocupación por celda, `medirPasto` (julios por kg de hoja y fruto). Si no hay GPU, `percibir` por animal | `lanzarFauna` si `PercepcionGpu.usar('fauna', tick, filas)` |
| F3 | `elegirFaunaV23` con `c.azar()` si no hay objeto GPU | `recibirFauna`. Si falla, las mismas filas se perciben y eligen en CPU en este tick. Con objeto GPU ligado y `hilos > 1`, el respaldo CPU usa `azarPhilox` y `viaV32` para no cambiar la trayectoria al ceder |
| F4 | Baraja con `c.azar`, `actuar`, `moverse`, `morder`, `alimentarse`, `reflejar`, `solicitarCruce` | No. Aquí se debitan lotes |
| F5 | Mordiscos locales, partos, muertes, cruces admitidos, `syncFauna` | No |
| F6 | Escritura del frente del dueño | No |

`percibir` lee columnas del terreno (código, humedad, pasto) y, para carroña y agua, vistas de lotes del dueño (`energiaCarrona`, `aguaPotable`, `aguaAbierta`). Esa lectura es el paquete que el kernel de fauna ya puede recibir. El mordisco, la comida y el parto escriben la arena y el buzón de intentos. Ahí la GPU no entra.

#### Ganchos que ya están escritos

**Química de suelos, fuera del addon de percepción.** [materia-gpu.ts](../src/world/gpu/materia-gpu.ts) empaqueta lotes y reacciones («ABI little endian de materia.cu») y espera tripletas `(a, b, veces)`. `aplicarVecesGpu` releé el nivel con la temperatura de antes de mutar. Si la tripleta es `(0, 0, 0)`, el lote se rehace con `pasoLote` en CPU. Si no, el dueño llama a `arena.aplicar` con la reacción que la química local asocia a ese par y ese nivel. Una respuesta desalineada, un lote ajeno o una vez que no es un entero positivo lanzan. `lanzarMateriaGpuConPlazo` aplica al volver, dentro del plazo. [ley-mundo.ts](../src/world/materia/ley-mundo.ts) solo presta ese camino cuando `v23.materiaGpu` es verdadero (default `false` en [interruptores.ts](../src/shared/interruptores.ts), y exige el interruptor `materia`). Si la tarjeta falta, vence o responde `ErrorDispositivo`, las páginas que no quedaron en `hechas` ejecutan `quimicaSuelos` en CPU en el mismo tick. El comentario de `quimicaSuelos` lo fija: la tarjeta no es autoridad.

**Parches de percepción, dentro del addon.** [aplicar_parches.cu](../native/atlas-gpu/kernels/aplicar_parches.cu) lanza un bloque por rango sucio. Cada hilo copia un `f64` bit a bit (`unsigned long long`) de `paquete[origen + j]` a `tabla[destino + j * paso]` si el índice cabe en `capacidad`. Los rangos de un despacho no se solapan. Quien arma el paquete es `PaquetePercepcion` ([percepcion.ts](../src/world/gpu-nativo/percepcion.ts)): cabecera de cuatro f64 (`tick`, `despacho`, `epoca`, `filas`, 32 bytes, [percepcion_abi.cuh](../native/atlas-gpu/kernels/percepcion_abi.cuh)), filas, y al final las cuaternas `destino, origen, ancho, paso`. El kernel no lee ni escribe `ArenaLotes`.

El mismo addon carga tres PTX de percepción, en este orden de `ptxPercepcion`: `aplicar_parches`, `percibir_fauna`, `percibir_personas` ([README del addon](../native/atlas-gpu/README.md)). `percibir_personas` es un hilo por persona (ventana y red 12-8-12). `percibir_fauna` es un hilo por animal. Philox 4×32 de 10 rondas desempatan la fauna; la misma función en TypeScript es `philox4x32` / `azarPhilox` ([philox.ts](../src/world/gpu-nativo/philox.ts)). El PTX de esos tres kernels se genera con `nvcc -ptx -arch=compute_75 --fmad=false`.

`PercepcionGpu.usar` es falso si el lado no está habilitado, si `hilos === 1`, si `tick < TICKS_PER_DAY`, si el dispositivo está en backoff, o si las filas no llegan al lote mínimo (`loteMinimoV32`, entorno `CARTA_PERCEPCION_V32_LOTE_MINIMO`, default 256). Por debajo de ese lote no se precalienta, no se abre contexto y no se reserva VRAM. `CosteGpu` (lote mínimo interno 32, activación si la EMA de CPU es ≥ 2 ms, cesión si el p99 de espera pasa de 5 ms) decide el despacho una vez que la sesión existe. Un fallo incrementa `medidas.respaldos` y el tick sigue en CPU.

### 2. Compatibilidad con la arena, el SAB y el addon

| Pieza | Restricción que un kernel nuevo tiene que respetar |
|---|---|
| Dueño | Solo el hilo dueño muta un lote o las 256 celdas de un chunk suyo. Un resultado de GPU es una propuesta que ese hilo aplica, o una copia que ese hilo ya publicó |
| `VistaDensaMateria` | Longitud fija, inválida en cuanto el SAB crece en F0. Un consumidor externo llama a `vigente()` o pide otra vista después de F0. Copiar la vista a VRAM en mitad de un crecimiento mezcla dos generaciones |
| Cuantos | Enteros seguros en f64, por debajo de 2⁵³. Un kernel que sume en float64 y redondee al final no es `aplicar` |
| Libro | Cada alta y cada baja de átomos o de calor tiene asiento. El sol, la radiación, la ignición y la roca que se materializa son fuentes o sumideros ya nombrados en `MundoMaterial`. Un kernel no inventa una fuente |
| SAB de staging | [staging.ts](../src/world/gpu-nativo/staging.ts): dos búferes, `PAGINA = 4096`, holgura `HOLGURA_SAB = 8192` porque la base de V8 puede no caer en página. `registrarHost` solo acepta un `SharedArrayBuffer` real, dirección múltiplo de 4096, `CU_MEMHOSTREGISTER_PORTABLE`. El tick elige búfer con `tick & 1` |
| VRAM | `asignarVram` redondea al múltiplo de 256. `VRAM_MIN_LIBRE_DEFECTO` = 512 MiB; si no cabe, el dispositivo no abre. `ResidenciaVram.versionSubida` solo avanza cuando el evento CUDA de esa copia está confirmado. Una copia parcial invalida la versión completa anterior |
| Parches | `aplicar_parches` exige rangos disjuntos y un tope `capacidad`. Es el camino para subir columnas sucias de percepción, no para parchear `cant` o `calor` |
| Azar | El integrador y `crecer` consumen el LCG del dueño o el de la página, en orden. Philox `(semilla, tick, uid)` es el contrato de la fauna V32, no el de la química ni el del crecimiento. Cambiar uno por el otro cambia la cinta |
| `h = 1` | El addon de percepción no se usa. Una paridad que solo existe con `hilos > 1` no valida el modo reproducible |
| Degradación | OOM, plazo o `ErrorDispositivo`: el mismo tick recalcula en CPU. La GPU no retiene autoridad a la espera de un reintento |

La constitución lo resume: el addon posee copias. `PercepcionGpu` lo repite en el comentario de clase. `aplicarVecesGpu` lo cumple al dejar `arena.aplicar` y `pasoLote` en el dueño.

### 3. Propuesta incremental

El orden sigue el ROI que el propio código ya preparó y el riesgo de conservación. Ningún peldaño enciende un interruptor en el mundo publicado. Cada uno se mide en laboratorio, con el mismo estado inicial, y se adopta solo si el mundo real baja de tiempo sin romper el libro. Principio V: el código de escala que el mundo real no ejecuta se conecta o se borra.

**Peldaño 0 — dejar quieta la percepción que ya cierra el contrato.** `percibir_fauna`, `percibir_personas` y `aplicar_parches` ya tienen respaldo en el mismo tick. La propuesta no les añade escrituras de materia ni les cambia la cabecera de 32 bytes. Extender percepción no es este frente. El eje de habitantes, irregular, se queda en CPU: `choose`, F4–F6 de la fauna, el buzón de intentos y el parto.

**Peldaño 1 — química de suelos, el único gancho de materia ya escrito.** ROI: un `pasoLote` por tesela de cada página que vence, que es el tramo denso que `quimicaSuelos` ya sabe sacar de `pasarPagina`. Riesgo medio, porque el contrato de conservación ya está del lado CPU.

La propuesta mantiene este contrato, sin convertirlo en paridad no medida:

- La tarjeta devuelve `(a, b, veces)` por lote, o la marca `(0, 0, 0)`.
- El dueño aplica con `arena.aplicar` o, ante la marca, el plazo o `ErrorDispositivo`, con `pasoLote` y el `azar` que ese lote habría consumido.
- Charcas, aire, fuegos y cuerpos no entran en este peldaño. Hoy el aire y las charcas siguen en CPU a propósito: el comentario de `quimicaSuelos` dice que todavía no intercambian materia con el suelo en ese hueco, y el aire sí recibe viento de otras páginas.
- Paridad bit a bit con `pasoLote` es una puerta distinta de la conservación. Conservar átomos no implica la misma cinta: la cinta coincide solo si las veces, el orden de los canales y el consumo de `azar` son los de `integrar` en CPU. Hasta que un `h = 1` (tarjeta apagada, que es el único modo reproducible) y una corrida con tarjeta sobre la misma semilla de laboratorio dejen el mismo digesto, `v23.materiaGpu` sigue siendo un experimento de coste, no la ley del mundo público. La propuesta no afirma que el PTX de `materia.cu` ya cumpla esa igualdad: el TypeScript que este lote leyó define la aplicación y el respaldo, no la aritmética interna de ese PTX.

Aritmética determinista, si un peldaño posterior quiere paridad de verdad: f64 con el equivalente de `--fmad=false`, el mismo orden de sumas que `evaluateRow` enseñó para la red, y el LCG del dueño reproducido en el host al aplicar. Philox no sustituye a `c.azar()` dentro de `pasoLote`. Introducirlo ahí parte la cinta de la química en dos mundos.

**Peldaño 2 — `crecer` / `caer`, solo como propuesta de enteros que el dueño aplica.** ROI alto en el eje de teselas si, y solo si, los lotes de la página ya residen donde el kernel lee: la lección de CIENCIA es que bajar el campo por PCIe cada tick se come el kernel. Riesgo alto.

`crecer` mezcla Liebig, Beer–Lambert (`captura`), reinversión fruto→hoja y un LCG por tesela (`entero`). Un kernel que devuelva cuántas unidades base de cada órgano caben, y deje que el dueño llame a `copiar` / `moverUnidades` en el orden actual de tesela, conserva el libro y el orden del azar. Un kernel que escriba `cant` en el SAB, o que tire Philox por celda en lugar de `tomarAzar`, cambia fuentes, sumideros o descendencia de la página. La propuesta prohíbe las dos cosas en el mundo público. En laboratorio, el oráculo de `h = 1` sigue siendo `vivir` en CPU. La ventana dormida (`pasarDormida`) no se vectoriza aparte: recorta el crecimiento a los reactivos de la media ventana y es otra rama del mismo bucle.

**Peldaño 3 — ciclo del agua y halos, después de que 1 y 2 tengan digesto.** `fluir`, `vapor`, `llover`, `escurrir`, `enviar` y `recibir` cruzan lotes y, en el borde, páginas de otro dueño. El búfer `transito` es una garantía: abonarlo dos veces, o abonarlo en GPU y otra vez en `recibir`, duplica H₂O. ROI real solo con las páginas ya residentes; el riesgo de doble asiento es mayor que el de `crecer`. La propuesta los deja en CPU hasta que el peldaño 2 aplique en el dueño sin diferencias de libro.

**Lo que no se propone.** Mover `actuar`, `morder`, `alimentarse` o `nacer` a un kernel. Mover `choose`. Usar `aplicar_parches` para escribir la arena. Un segundo integrador en f32. Un tope de software de población, de fauna o de cadencia para «que la GPU quepa»: la cadencia ya es `v23.cadenciaMateria`, y bajarla sería cambiar la física del paso, no el coste.

```mermaid
flowchart TD
  pagina["pasarPagina en el dueno"] --> vida["pasarAntes: crecer y caer en CPU"]
  vida --> suelos{"v23.materiaGpu y la tarjeta responde"}
  suelos -->|si| tripletas["Tripletas a, b, veces"]
  suelos -->|no| cpuSuelo["pasoLote de cada suelo"]
  tripletas --> marca{"Tripleta 0, 0, 0 o plazo vencido"}
  marca -->|si| cpuSuelo
  marca -->|no| aplicar["ArenaLotes.aplicar y el libro"]
  cpuSuelo --> aplicar
  aplicar --> resto["Charcas, aire, fluir, lluvia y termostato en CPU"]
  f2["Fauna F2"] --> gpuOk{"PercepcionGpu.usar"}
  gpuOk -->|si| kernel["Kernel de fauna y aplicar_parches sobre copias"]
  gpuOk -->|"no, incluye h igual a 1"| cpuFauna["percibir y elegirFaunaV23"]
  kernel -->|fallo en el mismo tick| cpuFauna
  cpuFauna --> f4["F4 a F6: mover, morder y nacer en CPU"]
  kernel --> f4
```

<a id="frente-v37-3-bug-multi-dueno-de-blueprints-uses"></a>

## Frente V37-3 — Bug multi-dueño de `blueprints.uses`

Esta sección se escribe en el Lote 4.

<a id="frente-v37-4-agencia-narrativa-de-la-carta"></a>

## Frente V37-4 — Agencia narrativa de la carta

Esta sección se escribe en el Lote 4.

<a id="plan-de-pruebas-y-preregistro-de-puertas"></a>

## Plan de pruebas y preregistro de puertas

Esta sección se escribe en el Lote 4.
