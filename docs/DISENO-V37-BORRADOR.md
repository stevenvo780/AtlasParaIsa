# Diseño V37 — borrador

> **Estado:** borrador de arquitectura. Este archivo no cambia reglas, interruptores ni código.
>
> **Alcance de este lote:** inventario fiel de la decisión y del cómputo actuales, y una propuesta incremental encima de ese inventario. Cada ruta, constante y campo citados abajo está en el código de este worktree. Donde el texto propone algo que el código todavía no hace, lo dice con la palabra «propuesta».

## Alineación

La intención que manda es la [meta viva](META-VIVA.md) (Steven, 02-dic-2026): de reglas locales (materia, energía, cuerpos, percepción, herencia) sale complejidad, y el único límite es el silicio. La neuroevolución va **después** de que el mundo se sostenga solo. La carta y el modo de agencia los decide Steven; este borrador no los escribe.

[GOAL.md](../GOAL.md) pide, en el criterio de neuroevolución posterior a la afinación, separar selección heredable, aprendizaje durante la vida y transmisión cultural; mantener percepción local y leyes materiales; contrastar con el selector existente; y no depender de un LLM en cada tick. El criterio de rendimiento pide adoptar aceleración solo si mejora el coste sin degradar la fidelidad acordada. El diseño experimental de esa neuroevolución está en [CIENCIA.md](CIENCIA.md#neuroevolución-después-de-afinar-el-mundo): investigación posterior, sin implementación ni entrenamiento activos en el servicio.

La [constitución](../.specify/memory/constitution.md) (v2.1.0) manda sobre este diseño:

| Principio | Qué obliga a V37-1 y V37-2 |
|---|---|
| I. Mundo autónomo | `TICKS_PER_DAY = 2400` es tiempo del mundo. El modo reproducible es un hilo (`h = 1`), sin GPU y con semilla explícita. Las leyes no leen el reloj de pared. |
| II. Evidencia | Una política o un kernel se aceptan con semillas, control y umbrales fijados antes. El preregistro de esas puertas está en el [plan de pruebas](#plan-de-pruebas-y-preregistro-de-puertas). |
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

`blueprints` viaja en la lista `UNIDAS` de [reunir.ts](../src/world/motor/reunir.ts). Al cerrar una época, `reunir` conserva el objeto de la cabecera y solo añade planos cuyo `id` no estaba en esa cabecera. Un incremento de `uses` o un cambio de `usefulness` sobre un plano que ya estaba en la base no entra en el mundo que se guarda. La época siguiente, abierta desde ese guardado, hereda el contador viejo.

### Qué hace hoy la reunión

Al abrir la época, el coordinador guarda `serialize(cabeceraDe(mundo))` y deserializa esa copia en `#cabecera` ([coordinador.ts](../src/world/motor/coordinador.ts)). Cada dueño remoto arranca con `deserialize(datos.cabecera)` ([dueno-worker.ts](../src/world/motor/dueno-worker.ts), `crearDueno`). El dueño 0 sigue sobre el mundo vivo. La cabecera y ese mundo vivo son dos copias.

`UNIDAS` es `memories`, `blueprints`, `places`, `whispers`, `invitations`, `reminders`. El comentario del módulo lo resume: las listas con identidad se reúnen como «base más lo nuevo de cada dueño». `fundir`, cuando el campo es un array, copia la base y luego recorre `nuevosDe(base, lista)`:

- si el primer elemento tiene `id`, se queda con los elementos cuyo `id` no está en la base;
- si no, se queda con el tramo `lista.slice(base.length)`.

Un `id` repetido entre dueños se descarta: el conjunto `vistos` empieza con los ids de la base y crece en el orden de `todos`. Ese orden es el coordinador y después las partes, de hilo 1 en adelante (`reunir`, `todos = [coordinador, ...partes]`).

`reunir` escribe cada campo de `CAMPOS_FUNDIDOS` con `fundir`, salvo `technology`, que usa `fundirTecnologia`. `blueprintCounter` no se suma: es el máximo entre la cabecera y los dueños, porque el serial material sale del registro compartido.

`observeUse` ([inventions.ts](../src/world/inventions.ts)) es quien mueve los dos campos, y solo si el beneficio es mayor que 0:

```text
blueprint.uses++
blueprint.usefulness = clamp(blueprint.usefulness + (clamp(benefit) - blueprint.usefulness) * 0.04)
```

`clamp` recorta a `[0, 1]`. Con la ley `obra`, ese incremento ocurre al consumir un depósito (`consumirDepositoObra`). Sin la ley, ocurre al comer de un granero, beber de una cisterna, descansar bajo techo o regar desde una cisterna vecina. La estructura vive en el arreglo `structures` del dueño de su chunk: `reunir` concatena esas estructuras y su `structure.uses` sí viaja. El plano es global y pasa por `UNIDAS`.

El mundo vivo del coordinador no se sustituye por el resultado de `reunir`. El guardado sí: `#tomarInstantanea` persiste el `World` reunido. `confirmarGuardado` copia crónica, historia y técnica al mundo vivo; no reescribe `blueprints`. Al reiniciar, `cargar` abre la época desde ese guardado y la cabecera nueva se toma de él. A partir de ahí, cada dueño parte del `uses` que `nuevosDe` dejó.

Con `h = 1` no hay partes remotas, y la misma regla aplica: `fundir(cabecera.blueprints, [blueprints del coordinador])` deja el objeto de la cabecera. Con `h > 1`, cada dueño puede haber incrementado el mismo `id` en su copia. Ninguno de esos deltas sustituye al objeto de la base. El síntoma después del guardado es un `structure.uses` que siguió creciendo y un `blueprints[*].uses` clavado en el valor de la cabecera de la época en que ese `id` ya existía.

Un plano creado durante la época no está en la base. `nuevosDe` mete el objeto del dueño, con los `uses` que ese dueño acumuló después de inventarlo (`inventarObra` y `invent` nacen con `uses: 0` y `usefulness: 0`). El primer guardado que lo incluye puede llevar ese contador. El guardado de la época siguiente ya lo trata como id presente y vuelve a ignorar los incrementos. Dos dueños que ensayan la misma planta no publican dos planos: el registro compartido se queda con el primero ([v23-motor-guardado-planos.test.ts](../tests/v23-motor-guardado-planos.test.ts)). Eso fija la identidad. No funde `uses`.

El fotograma lento repite el corte por id. `EmisorFotoDueno` clona `cabecera.blueprints` al abrir la época y publica `nuevos.blueprints = nuevosDe(base, blueprints del dueño)` ([fotograma-dueno.ts](../src/world/motor/fotograma-dueno.ts)). Un cambio in situ de `uses` no va en ese delta. El `uses` de la estructura sí entra en la caché de obras, porque se compara `s.uses`.

`invitations` y `reminders` se podan cada tick en el mundo vivo y en `#cabecera` a la vez. `blueprints` no tiene esa poda paralela: la cabecera conserva el arreglo del arranque de la época.

### Qué dice la Puerta V30(c) sobre `uses`

[resumen-mundo-maduro.mts](../scripts/ops/resumen-mundo-maduro.mts) calcula `obras.planos` con `total`, `areaMaxima`, `usosMaximo` y `generacionMaxima`. `usosMaximo` es el máximo de `blueprints[*].uses`.

El informe versionado [v30-puerta-c-mundo-maduro-d20.json](evidencia-2026-12-07/v30-puerta-c-mundo-maduro-d20.json) trae obras, demografía y `formaCruz: false`, y no trae el objeto `planos`. El párrafo de Puerta V30(c) en [EVIDENCIA.md](EVIDENCIA.md) (`341a8539`, `T48564`, día 20,24) registra habitantes, obras, reparaciones, enseñanzas y `formaCruz: false` con sensibilidad `consistente`. No registra `blueprints[*].uses` ni `usosMaximo`. Este borrador no inventa ese número. La comprobación de `uses` queda preregistrada abajo, aparte del censo ya publicado.

### Propuesta: `fundirPlanos`

`fundirPlanos` sustituye a `fundir` solo para el campo `blueprints`. El resto de `UNIDAS` sigue en `fundir`. `blueprintCounter` sigue siendo el máximo ya escrito en `reunir`. La propuesta no suma contadores ni vuelve a numerar ids.

Para cada plano cuyo `id` está en la base, el objeto de salida es el de la base. Los campos de identidad quedan los de esa copia: `id`, `name`, `components`, `generation`, `parents`, `inventorId`, `tick`, `cost` y, si existe, `planoMaterial`. Solo se reescriben `uses` y `usefulness`.

`uses`, con la misma forma que `fundir` usa para un número:

```text
uses(id) = base.uses + Σ (dueño.uses − base.uses)
```

La suma recorre los dueños en orden de hilo. Si un dueño no trae ese `id`, su delta es 0. Cada `uses` tiene que ser un entero ≥ 0, como ya exige [validation.ts](../src/world/validation.ts). Un delta negativo rechaza el corte. No se recorta a cero.

`usefulness` no se puede sumar como un contador. Cada paso de `observeUse` es una media móvil:

```text
u ← 0.96 * u + 0.04 * clamp(benefit)
```

El corte solo ve el `u` final y el delta de `uses`, no la serie de beneficios. La fusión propuesta invierte esa media y pondera por la evidencia nueva. Recorre los dueños en orden determinista por índice de dueño, que es el orden de hilo en `reunir`. Con un solo dueño que haya movido el plano, el resultado es exactamente el `usefulness` de ese dueño: la base no se cuenta otra vez.

Sea `α = 0.04`, `u0` el `usefulness` de la base y `Δ_h = dueño_h.uses − base.uses`.

- Si `Δ_h = 0`, ese dueño no aporta peso. Un cambio de `usefulness` sin incremento de `uses` no entra.
- Si `Δ_h > 0`, `residuo_h` es `0.96` multiplicado por sí mismo `Δ_h` veces, en f64 y de izquierda a derecha. `w_h = 1 − residuo_h`. La media local implícita es `media_h = (u_h − residuo_h * u0) / w_h`.
- Si todo `w_h` es 0, `usefulness = u0`.
- Si no, `media = Σ (w_h * media_h) / Σ w_h`, `residual = Π (1 − w_h)` y `usefulness = clamp(residual * u0 + (1 − residual) * media)`, con el mismo `clamp` a `[0, 1]`.

La función recorre los dueños en orden determinista por índice de dueño (el orden de hilo en `reunir`). `uses` es una suma de enteros y, dentro del rango exacto de f64, no cambia al permutar dueños. La suma y el producto ponderados de `usefulness` no: en aritmética IEEE-754 f64 no garantizan igualdad bit a bit ante permutaciones arbitrarias. Ante esas permutaciones la equivalencia se entiende salvo tolerancia numérica f64. Un valor no finito rechaza el corte.

Un `id` que no está en la base sigue entrando por `nuevosDe`. Se conserva el objeto del primer dueño, en el orden de `reunir`, con los `uses` y `usefulness` que ese dueño ya trae. No se le aplica la fórmula de arriba, porque no hay base contra la que restar. El caso de obra ya evita el duplicado: el segundo `insertarNuevo` de la misma planta no publica otro plano.

La función es pura: cabecera, arreglos de dueños en ese orden de índice, enteros y la cadena de multiplicar `0.96`. No lee el reloj ni el azar del mundo. La misma secuencia de dueños repite el mismo f64; otra permutación puede diferir en el último bit y se acepta dentro de la tolerancia numérica, no como igualdad bit a bit.

```mermaid
flowchart TD
  abrir["Abrir epoca: copia serializada de cabeceraDe"] --> base["base.blueprints queda congelada"]
  base --> duenos["Cada dueno parte de esa copia"]
  duenos --> uso["observeUse incrementa uses y mueve usefulness"]
  uso --> corte["reunir en la barrera de instantanea"]
  corte --> unidas["UNIDAS hoy: fundir llama a nuevosDe"]
  corte --> fusion["propuesta: fundirPlanos"]
  unidas --> quieto["Un id ya presente sale como el objeto de la base"]
  unidas --> alta["Un id nuevo entra una vez, el del primer dueno"]
  fusion --> suma["uses = base.uses + suma de deltas por dueno"]
  fusion --> peso["usefulness ponderada en orden de indice; tolerancia f64 si se permuta"]
  fusion --> altaNueva["Un id nuevo entra por nuevosDe, sin reaplicar la formula"]
```

### Difusión de planos en modo `obra`

La ley `obra` no usa el canal de `knownBlueprints`. `inventionCandidates` llama a `candidatosObra`. `stepStructures` vuelve de inmediato, así que el bucle que, sin la ley y con `learningEnabled`, adopta un plano cada 60 ticks no corre. Ese bucle llama a `knownBlueprints`: con cooperación, incluye el plano de otra persona a ≤ 3 celdas si el vínculo es ≥ 0,2 y la apertura es ≥ 0,15. Sin construcción modular, la comparación suma `usefulness * 0,12`.

Con la ley, un plano distinto de `blueprint-base` es padre de una variación solo si `uses > 0` y además se cumple una de estas tres localidades:

- es el `blueprintId` de la persona;
- `inventorId` es esa persona;
- una obra a ≤ `CONSTRUCTION_RADIUS` (7 celdas) cita ese `blueprintId`.

`obraCercana` mide la distancia mínima a una celda ya pagada de la planta y ordena por esa distancia y por `id`. La demanda que valora la variación suma, por cada vecino con cuerpo a ≤ 7 celdas del ancla, la masa de su tejido dividida por la masa adulta y por `1 + (d / 7)²`. Si esa suma no es mayor que 0, no hay candidatos. El detalle de la valoración está en [CONSTRUCCION.md](CONSTRUCCION.md).

El plano se desplaza con la obra, no con un catálogo global. `inventarObra` deja `persona.blueprintId` en el plano nuevo. `construirObraMaterial` copia ese id a `structure.blueprintId`. Quien después está a ≤ 7 celdas de esa obra lo ve como padre, siempre que `uses > 0`. Ayudar en la obra (`contribuirAyudaObraMaterial`, oportunidad `site` en [society.ts](../src/world/society.ts)) coloca piezas en la estructura que ya existe. No copia el `blueprintId` al ayudante. La enseñanza local transmite un oficio o una receta, no un plano. Al nacer, `blueprintId` queda en `null` ([nacer.ts](../src/world/demografia/nacer.ts)). `puedeTrabajarEn` exige que la celda sea del chunk de este dueño: el débito y `observeUse` ocurren donde la persona y la obra comparten dueño.

La propuesta no abre un segundo canal. Cuando `fundirPlanos` conserve `uses`, el filtro que ya está en `candidatosObra` es la difusión: un plano útil se hereda como padre desde una obra cercana, desde el inventor o desde el `blueprintId` que la persona ya lleva. Dos dueños que sirvieron el mismo plano en sus propios chunks suman usos en el corte. Ninguno de los dos ve, por eso, una obra fuera de su radio de 7 celdas. El texto del plano, la firma del registro y el coste escalar en cero no cambian.

<a id="frente-v37-4-agencia-narrativa-de-la-carta"></a>

## Frente V37-4 — Agencia narrativa de la carta

No hay un `src/world/narrative.ts`. El texto de la carta y los recuerdos de S e I los cambia solo Steven ([AGENTS.md](../AGENTS.md)). Este frente no reescribe ese texto, no quita la protección inmortal y no mete un LLM en el tick. La agencia que ya existe, y la que la propuesta puede sumar, es estado físico y local: percepción, atención y memoria de situación.

### Dónde vive cada gancho

| Pieza | Archivo real | Qué guarda |
|---|---|---|
| Texto de apertura de la carta | [world-shell.ts](../src/client/world-shell.ts), diálogo `#letter-dialog` | Borrador de apertura. El propio rótulo dice que está pendiente de Steven. S e I se nombran como representaciones provisionales. |
| Páginas del cuaderno | [notebook.ts](../src/client/notebook.ts) | `population`, `inspector`, `settings`, `whisper`, `stats`, `chronicle`. La página `whisper` es el cajón de susurros. El cuaderno no contiene el texto de la carta; el comentario de la clase solo cita el diálogo modal. |
| Panel Mundo | [mundo-dashboard.ts](../src/client/mundo-dashboard.ts) | Cuenta susurros latentes, oídos, cumplidos y desvanecidos. La fuente es `/api/whispers` fusionada con el estado. `/api/world` no proyecta ese registro. |
| S e I al nacer el mundo | [crear.ts](../src/world/mundo/crear.ts) | `people[0]` es `id: 's'`, `role: 'S'`. `people[1]` es `id: 'i'`, `role: 'I'`. El resto son `neighbor`. Hay tres lugares de prueba (`claro`, `refugio`, `huerta`) y cinco recuerdos `source: 'sample'` con `roles: ['S', 'I']`. El suceso inicial dice que son ejemplos, pendientes de la historia de Steven e Isa. |
| Forma del recuerdo y del lugar | [tipos.ts](../src/world/mundo/tipos.ts) y [types.ts](../src/shared/types.ts) | `Memory` extiende `MemoryView` con `context`, `action`, `weight` y `roles`. `MemoryView` es `id`, `title`, `text`, `source` (`sample` o `approved`) y `placeId`. `PlaceView` es `id`, `name`, `x`, `y`, `description`, `gatherings`. |
| Susurro | [worldmap.ts](../src/shared/worldmap.ts) y [whispers.ts](../src/world/whispers.ts) | `DivineWhisper` vive en `worldmap.ts`, no en `types.ts`. Intenciones: `travel`, `explore`, `gather`, `build`, `craft`, `tend`. Estados: `latent`, `heard`, `fulfilled`, `faded`. |
| Gestos del anfitrión | [gestos.ts](../src/world/actuar/gestos.ts) | `applyGesture` aplica orden, planta, invitación o recuerdo. `submitWhisper` encola un mensaje entre pasos. |
| Decisión | [personas.ts](../src/world/decision/personas.ts) | `choose` puntúa pareja, invitación, recuerdo, hábito y susurro ya oído. |
| Vínculo y comunidades | [society.ts](../src/world/society.ts), [params.ts](../src/world/params.ts) | `inheritCulture` promedia cultura. `isMortalMember` es `role === 'neighbor'`. `social.vinculoEncuentro` (default 0) enciende `partnerMemory`. `social.disolucion` documenta que, en 1, S e I no fundan, no fisionan y no disuelven. |
| Protección | [lineage.ts](../src/world/lineage.ts), [demography.ts](../src/world/demography.ts) | `protected` es verdadero si el rol es `S` o `I`. Una muerte ya decidida se anula y la salud baja hasta `PROTECTED_HEALTH_FLOOR` (0,05). El censo cuenta esas identidades en `protectedCount`. |

`validar.ts` exige exactamente una persona `S` y una `I`, y que cada recuerdo apunte a un lugar y limite `roles` a esos dos.

### Circuito que ya corre

Los lugares de muestra se siembran en `createWorld` y la tesela bajo cada uno queda en `shelter`. Un asentamiento nuevo empuja un `PlaceView` al completar la obra. `choose` toma el primer lugar a ≤ 3 celdas (`primeroCerca` con cota 4).

Un recuerdo pesa solo para S o I, y solo si `memory.roles` incluye su rol. El lugar del recuerdo tiene que existir y estar a ≤ 4 celdas. El contexto tiene que coincidir: pareja cansada, techo con fatiga, hambre, o lluvia con fatiga. `irrelevant` no suma. Si coincide, cada candidato cuya acción es la del recuerdo gana `memory.weight`, y 0,1 más si hay un `reminder` de ese `memoryId`. El gesto `remember` exige estar a ≤ 4 celdas del lugar, sustituye el recordatorio anterior y lo deja 600 ticks (60 segundos de mundo a 10 Hz, o 600 ticks del mundo). El gesto `invite` deja una invitación 300 ticks, con tope de 8. `choose` la ofrece si cae dentro de `RADIUS` (7) y hambre, fatiga y carga social están por debajo de 0,65, 0,7 y 0,7.

El susurro no se oye al dejarlo. `enqueueWhisper` lo crea `latent`. Cada 10 ticks, `stepWhispers` tira un hash de semilla, tick y mensaje: la probabilidad por paso es `OIDO_POR_TICK * escucha² * calma * audibilidad`, con `OIDO_POR_TICK = 0.02` y la audibilidad a la mitad en `RADIUS`. Una vez oído, `choose` añade un candidato `explore` hacia `(whisper.x, whisper.y)` con puntuación `4 * escucha * (1 − presión)`, y la presión es el máximo de hambre, sed, fatiga y `1 − energía`. Se cumple caminando. No hay teletransporte. Una orden directa sigue por encima. El plazo sin oírse, y el plazo para llegar, son 7200 ticks (3 días). El cupo activo es 16 y el retenido es 32.

S e I se buscan entre sí. Si el otro está en el disco de radio 7, `choose` puede acercarse o acompañar, o retirarse si la carga social es alta. Si está justo al otro lado de la frontera de dueños, `parejaAjena` ofrece el acercamiento. Con `social.vinculoEncuentro > 0`, ver a la pareja escribe `partnerMemory` (`x`, `y`, `tick` en la persona). Si ya no se ven y la distancia a ese punto es ≥ 2, el regreso es un candidato más, con techos de hambre, sed, fatiga y cercanía. El default de `vinculoEncuentro` es 0: ese regreso no corre hasta que el parámetro esté encendido. Encenderlo es una decisión de reglas, no de este borrador.

La persona, no el catálogo global, guarda la memoria de situación que sobrevive al corte: `experiences` y `recentMemory` (`remember` en `crear.ts`), `habits`, `visited`, `bonds` y `partnerMemory`. `reunir` concatena `people`. Esos campos viajan con quien los escribió. `places`, `memories` y `whispers` están en `UNIDAS`: un elemento nuevo entra; un cambio in situ de un `id` ya presente queda en el valor de la cabecera, igual que `blueprints.uses`. `share` incrementa `place.gatherings` en el lugar existente. Ese entero cae en la misma regla. El nombre y la descripción del lugar no se tocan para compensarlo.

S e I no entran en el éxito demográfico. No son `neighbor`: no gestan, y `isMortalMember` los deja fuera de fundar. La proyección marca `continuityProtected` cuando el rol no es `neighbor`.

```mermaid
flowchart LR
  lugares["places"] --> elegir["choose"]
  recuerdos["memories con roles S e I"] --> elegir
  avisos["reminders del gesto remember"] --> elegir
  invitaciones["invitations del gesto invite"] --> elegir
  susurros["whispers latentes"] --> pasoSusurro["stepWhispers"]
  pasoSusurro --> elegir
  anfitrion["applyGesture y submitWhisper"] --> invitaciones
  anfitrion --> avisos
  anfitrion --> susurros
  elegir --> persona["experiences, habits, visited y partnerMemory"]
  susurros --> panel["mundo-dashboard y pagina whisper del cuaderno"]
  recuerdos --> vista["WorldView.memories"]
  lugares --> vista
```

### Qué puede ganar V37, y qué queda quieto

La propuesta suma atención y memoria de situación con los radios que `choose` ya usa. No añade un narrador.

Puede quedar registrado, como estado de la persona y solo tras un hecho que el mundo ya emite:

- la última celda en que S vio a I, o al revés, que es `partnerMemory` cuando `vinculoEncuentro > 0`;
- el lugar a ≤ 3 celdas donde ya se comparte o se acompaña, como hábito o como `remember` de ese suceso;
- las celdas ya pisadas, que `visited` ya guarda para la novedad del bioma.

Ese estado puede sesgar `choose` solo dentro de los radios vigentes: lugar del recuerdo a ≤ 4, invitación y susurro dentro de la percepción, pareja a ≤ 7 o en el frente del otro dueño. Con los parámetros por defecto (`vinculoEncuentro` en 0 y el peso de la red en 0), el orden de `choose` sigue siendo el histórico. Encender un sesgo nuevo exige el preregistro de abajo y deja el digesto de `h = 1` intacto mientras el parámetro siga en su default.

Queda quieto, y este borrador no lo propone:

- `Memory.text`, `Memory.title`, `Memory.weight`, `Place.name`, `Place.description` y el HTML de `#letter-dialog`;
- el rol `S` o `I`, el suelo de salud protegida, la prohibición de gestar y la exclusión de fundar, fisionar o disolver;
- un LLM, un susurro escrito por S o por I, o una obediencia que no camine.

Un susurro sigue siendo un pedido del anfitrión (`DivineWhisperRequest`, `POST /api/whisper`). S e I pueden oírlo con la misma `escucha` heredada que cualquier persona, y pueden no cumplirlo si el cuerpo aprieta o si el hash no cae. El cuaderno lo muestra. No lo redacta.

<a id="plan-de-pruebas-y-preregistro-de-puertas"></a>

## Plan de pruebas y preregistro de puertas

Los umbrales de abajo quedan fijados antes de implementar `fundirPlanos`, la red con peso distinto de 0 o un kernel nuevo. Cada fila cierra en cumple, falla o desconocido. Desconocido no aprueba. Este borrador no ejecuta las puertas: hasta que la corrida de la candidata exista, el veredicto de este documento es desconocido.

La fuente de M1–M6 y de la Puerta V30 es [VALIDACION.md](VALIDACION.md). El digesto de laboratorio es `digestoCompleto` en [encender.mts](../scripts/lab/encender.mts). El panel corto lo arma [panel-corto.sh](../scripts/lab/panel-corto.sh) y lo sentencia [evaluar.mts](../scripts/lab/panel-corto/evaluar.mts). El criterio de 60 días, que el panel corto no sustituye, es [criterio-terminado.mts](../scripts/lab/criterio-terminado.mts).

### Matriz

| Puerta | Instrumento que ya existe | Umbral preregistrado | Cumple | Falla | Desconocido |
|---|---|---|---|---|---|
| A9, `h = 1` | Dos corridas con la misma semilla, `motor.hilos = 1`, `motor.gpu` vacío, sin addon. `npx tsx scripts/lab/encender.mts --semilla 51926 --hilos 1 --ticks 7200 --digesto`. La segunda corrida repite el mismo argv. Procedimiento ya usado en [EVIDENCIA.md](EVIDENCIA.md): `51926`, `2 × 7200` ticks, y el par corto `51926 × 2400` con `4200673908 × 720`. | Los dos `digestoCompleto` son iguales bit a bit. Código 0. 0 violaciones duras. | Los dos digestos coinciden y el informe de invariantes está en cero duras. | Digestos distintos, código distinto de 0, o una violación dura. | Falta una de las dos corridas, falta el digesto, o el proceso no llegó al tick pedido. |
| Paridad CPU y GPU, solo si el peldaño la pide | La misma semilla de laboratorio en `h = 1` (tarjeta apagada) y una corrida con la tarjeta del peldaño de [V37-2](#frente-v37-2-aceleracion-cuda-mas-alla-de-percepcion). La percepción ya tiene oráculo en [v32-percepcion-gpu-paridad.test.ts](../tests/v32-percepcion-gpu-paridad.test.ts): la decisión de GPU y la de CPU coinciden. `h = 1` sigue prohibiendo el addon. | Para promover un kernel a ley del mundo público, el `digestoCompleto` de la corrida con tarjeta es el de `h = 1`. Conservar átomos no basta. | Digestos iguales en la semilla preregistrada del peldaño. | Digestos distintos. El camino CPU sigue siendo la ley. El kernel no se publica. | La corrida con tarjeta no se hizo, o el peldaño todavía no tiene semilla fijada. La percepción V32 no cubre `pasoLote` ni `crecer`. |
| `fundirPlanos` | Prueba de reunión junto a [v35-reunir-tecnologia.test.ts](../tests/v35-reunir-tecnologia.test.ts). Esa prueba funde técnica. No cubre `blueprints[*].uses`. La prueba nueva todavía no está en el árbol. | Fijación: un plano ya en la base, dos dueños, deltas enteros. `uses` igual a `base.uses + Σ (dueño.uses − base.uses)`. Un solo escritor deja su `usefulness` intacto. La función recorre los dueños en orden determinista por índice de dueño (orden de hilo en `reunir`). Ante una permutación de dueños, `usefulness` equivale salvo tolerancia numérica f64 y no se exige igualdad bit a bit. Un id nuevo entra por `nuevosDe` una sola vez, con el objeto del primer hilo. `blueprintCounter` queda en el máximo. Un delta negativo o un no finito rechaza el corte. | Esas igualdades en el orden de hilo, y la permutación dentro de la tolerancia f64. | El objeto de la base se conserva con el `uses` viejo, la suma cuenta la base una vez por dueño, el recorrido no sigue el índice de dueño, una permutación se aparta de la tolerancia f64, o el contador se suma. | La prueba no está escrita o no se ejecutó. |
| Conservación y topes | Suite de invariantes ([invariantes.test.ts](../tests/invariantes.test.ts)) y el muestreo de [VALIDACION.md](VALIDACION.md). `npm test` es la suite larga. | 0 violaciones duras. Blandas ≤ 1e-6 por comprobación de región. Con `conducta.politicaPeso = 0` (el default de [params.ts](../src/world/params.ts)), el orden de `choose` es el histórico. Un peso > 0, si algún día corre, no crea ni destruye átomos fuera del libro y no añade un tope de natalidad, fauna o técnica. | La suite y el muestreo cierran así, y el caso de peso 0 no mueve el digesto de A9. | Una dura, una blanda por encima del umbral, un tope nuevo, o un peso 0 que cambia el digesto de `h = 1`. | El peso > 0 no está implementado: esa fila queda desconocida y no aprueba el encendido. El peso 0 se juzga por la suite que sí corre. |
| Panel corto `12 × 30 d` | `bash scripts/lab/panel-corto.sh SHA40 DIRECTORIO_NUEVO`. Doce réplicas: semillas 51926, 19104, 19101 y 19103, tres arranques cada una, 30 días. Un día son 2400 ticks. `evaluar.mts` lee `manifest.json` y `corrida.jsonl`. | M1: 0 de 12 extinciones de mortales antes del día 30. M2: población mortal ≥ 16 el día 30 en ≥ 10 de 12, y el mínimo de los días 20 a 30 ≥ 8. M3: recambio C2 y causas legibles con balance exacto C6. M4: log₂(población día 30 / día 15) dentro de [−1, +4] en ≥ 11 de 12. M5: 0 duras y blandas ≤ 1e-6 por región. M6: 0 pasos de más de 30 s y RSS ≤ 70 % de la RAM. | `resumen.json` trae M1–M6 en cumple, con la salvedad de M1 de la fila siguiente. | Una métrica en falla, faltan las doce réplicas, o el evaluador sale en 1. | Falta un día, falta el campo que la métrica lee, o el panel no se corrió. M1 informa y no cierra la puerta mientras la cohorte fundadora sea una sola generación de la misma edad. |
| V30(a) rendimiento con visor | Banco sobre una copia sellada de un respaldo maduro, con un visor WebSocket. Lo describe [VALIDACION.md](VALIDACION.md). | Pasos/s, p95 de paso, p95 del visor y guardado durable confirmado, comparados con el perfil anterior. 0 recargas. | Cada cifra está y ninguna empeora sin una causa escrita antes de aceptar. | Una regresión sin esa causa, una recarga, o un guardado que no confirma. | No hay banco de la candidata, o falta el perfil anterior contra el que se compara. |
| V30(b) visual | `npx tsx scripts/ops/puerta-visual-v30.mts --url <http://…> --password <pass> --salida <dir> --libre-movil 75` | Escritorio 1440×900 (inicial, primer plano, zoom-out, ficha), tableta 768×1024, móvil 390×844. 0 solapes de cajas HUD con área > 4 px². 0 cajas cortadas. 0 recortes internos. Ventana central del lienzo (30 %–70 %) cubierta por HUD ≤ 5 %. Lienzo `#landscape` en móvil ≥ 75 % libre. 0 errores de consola y de página. S e I se dibujan en el lienzo, no en el DOM. | Código 0 e `informe-visual.json` con esos ceros. | Cualquier solape, recorte, invasión de la ventana o error, o el móvil por debajo del 75 %. | Falta la URL, falta el informe, o la instancia no es la candidata. |
| V30(c) mundo maduro | `npx tsx scripts/ops/resumen-mundo-maduro.mts --base COPIA.sqlite --salida out.json` sobre una copia de solo lectura. | Demografía y causas con balance. Fauna con `fauna.razonNacimientosMuertes`. Obras en `vacia`, `parcial`, `terminada`, `terminadaConCobijo`, `ruina`, `ruinaConPiezas`: una mayoría de vacías o de ruinas sin reparación falla. Territorio sin forma `+`: `formaCruz` es falso y `sensibilidad` es `consistente` (centro fijo 0,0, banda 2, avance ≥ 20, brazo ≥ 10; la banda 4 solo informa). Acciones: un mundo que solo subsiste, sin obra ni oficio ni cooperación ni exploración, falla. Cultura: recetas perdidas frente a redescubiertas, leídas, sin un umbral nuevo en este borrador. `obras.planos` trae `total`, `areaMaxima`, `usosMaximo` y `generacionMaxima`. `usosMaximo` es un entero ≥ 0. No se exige `usosMaximo > 0`: un mundo puede ser válido con planos sin uso. | El JSON trae esos campos, `formaCruz` es falso, la sensibilidad es `consistente`, y el resto de cláusulas de [VALIDACION.md](VALIDACION.md) cierra en cumple. | `formaCruz` verdadero, mayoría de obras vacías o en ruina sin reparación, balance demográfico abierto, o `usosMaximo` ausente cuando el script de esta candidata sí lo emite. | `sensibilidad` es `desconocido` (la banda 4 no coincide): esa cláusula no aprueba. El informe versionado de diciembre de 2026 no trae `planos`: para ese fichero la cláusula de `uses` es desconocida. El censo de un solo respaldo no demuestra `fundirPlanos`; eso lo decide la fila de la prueba de reunión. |
| `uses` a través de un guardado, `h > 1` | Laboratorio con `CARTA_DATA_DIR` temporal, al menos dos dueños, un plano ya presente en la cabecera, `observeUse` en dos dueños, guardado, `cargar` y época nueva. No es el censo V30(c). | Tras la época nueva, `uses` de ese id es la fórmula de `fundirPlanos` y `usefulness` es el de la fusión ponderada en el orden de hilo de `reunir`. `structure.uses` de las obras que sí consumieron sigue en el valor de cada dueño. | Esas dos igualdades. | `uses` del plano vuelve al valor de la cabecera, o `usefulness` no es el de la fusión ponderada en el orden de hilo de `reunir`. | No hubo segunda época, o el plano medido era un id nuevo de la misma época: ese caso lo cubre `nuevosDe` y no esta fila. |
| Verdad UI V34 | `npx tsx scripts/ops/puerta-verdad-ui-v34.mts [--puerto N] [--salida informe.json]` | `VISTAS_ESPERADAS = 60`. `hallazgosListaNegra = 0`. `fallos` vacío. El proceso sale en 0. Recorre 1440×900 y 390×844, Historia y borde vivo, y contrasta el DOM con `/health`, `/api/motor`, `/api/cinta/meta`, `/api/world` y `/api/whispers`. | 60 de 60 vistas y 0 hallazgos. | Menos de 60 vistas, un hallazgo, o un fallo de la lista. | El servidor temporal no arrancó, o el informe no trae el recuento de vistas. |

El panel largo (8 semillas × 60 días, C1–C8 de `criterio-terminado.mts`) sigue siendo posterior a la publicación. No reemplaza al panel corto ni a A9. C1 exige población ≥ 16 durante la ventana y cuenta a S e I dentro de esos 16. C3 cuenta generaciones mortales, no la generación 0 de S e I. Este preregistro no les cambia los umbrales.

La fila de `uses` a través del guardado es la que sentencia el bug de `UNIDAS`. La fila V30(c) sentencia la forma `+` y obliga a que el informe traiga `usosMaximo`. Un `usosMaximo` alto en un mundo maduro no prueba que los incrementos de la última época se hayan fundido: pueden ser los del primer guardado que incluyó el id. Por eso las dos filas están separadas.
