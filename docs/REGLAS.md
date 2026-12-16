# Reglas del prototipo

## Poda de leyes refutadas, ola 1 (2026-09-27, rama `sprint/poda-leyes-20260927`)

Se retiran del código NAT-L (`poblacion.natalidadLocal`, `poblacion.radioProvision`;
refutada en el cribado: [preregistro](preregistros/2026-09-23-natalidad-local.md),
[EVIDENCIA](EVIDENCIA.md) del 24-09, revisión (`REVISION-2026-09-24.md`, retirada; en Git)) y la vocación
de linaje (`conducta.vocacion`, `conducta.vocacionTope`; DETENER por seguridad:
[EVIDENCIA](EVIDENCIA.md) del 24-09): parámetros, el módulo NAT-L que entonces era `src/world/natalidad.ts`
(en este árbol el fichero homónimo es la natalidad material de `v23`, no aquel parámetro),
ramas en `reproduce()`/`choose`, campo `Person.vocacion`, entradas del halo,
observador e instrumentos de laboratorio y pruebas propias. Con los parámetros por
defecto la dinámica es bit a bit la misma (puerta de digestos en 8 semillas).
El código queda en `main`/`0a6476e` y en el commit previo de esta rama. No se tocan
HOG (`social.hogarTrabajo`, decisión pendiente), `agua.memoria=1` ni las reglas 10/11.

## Reglas 12 (2026-11-19 / 2026-11-21 — evolución abierta opt-in, acotada por el hardware)

**`RULES_VERSION = 12`** (entonces en `src/world/index.ts`; protocolo `10`, SQLite `5`). La etiqueta vigente del código es `RULES_VERSION = 14` en `src/world/mundo/tipos.ts`, reexportada por `src/world/index.ts`. Lo de este apartado es el paquete de reglas 12, no esa etiqueta. La migración V11→V12 solo cambia `world.version`. Las leyes nuevas siguen apagadas en `DEFAULT_PARAMS` y `HISTORICAL_PARAMS`; `CARTA_OPEN_WORLD=1` las enciende con `hostOpenWorldParams()`:

| Clave | Default / Histórico | Modo abierto (`CARTA_OPEN_WORLD=1` / `hostOpenWorldParams`) | Ley |
| :--- | ---: | ---: | :--- |
| `poblacion.natalidadVecindad` | `false` | `true` | D2 (`natalidad-local.ts`): el cupo planetario (2 cada 120 pasos = 40/día) pasa a un cupo local por disco de vecindad, si el alimento medio caminable cumple `meanFood ≥ 0,08`. |
| `poblacion.radioVecindadNatalidad` | `16` | `16` | Radio del disco, en celdas (`[4, 64]`). Colonias más allá de ese radio conciben en paralelo y el suelo local limita los nacimientos. |
| `social.maxComunidades` | `8` (hist.) / `64` (V14) | `0` | `[0, Number.MAX_SAFE_INTEGER]`. `0` = sin tope de conducta: `effectiveCommunityCap` usa solo la admisión de RAM (`limites.comunidades`). Con valor `> 0` sigue mandando la ley de fundación (T100). |
| `conducta.politicaPeso` | `0` | `0,35` | Red local `12→8→12` (`politica.ts`, `Person.policy` / `policyPlasticity`), activación `softSign` (`x/(1+abs(x))`). Observa `R ≤ 4` teselas y `R ≤ 7` personas; el sesgo solo corre si `hunger` y `thirst ≤ 0,75`. Plasticidad Baldwin, no heredada en `reproduce()`. Lote FP64 con `Object.is` exacto entre CPU y Dual-GPU (`--fmad=false`, `src/world/gpu/politica-gpu.ts`). |
| `conducta.aptitud` | `0` | `0,35` | Ventaja de oficios (DIV), solo con `thirst`, `hunger` y `fatigue ≤ 0,5`. |
| `tecnologia.*` | `dosisCuanto=0`, `mejoraLocal=0`, `enfriamiento=45`, `evitarNoOp=false` | `evitarNoOp=true`, `dosisCuanto=50`, `enfriamiento=240` | Complejidad acumulativa (`tecnologia-complejidad.ts`), sin microvariantes no-op. `mejoraLocal` no cambia en el modo abierto. |
| `motor.*` | `hilos=1`, `gpu=[]`, `particionarPersonas=false`, `clonPorPaso=true` | `hilos=28`, `gpu=[0,1]`, `soaTerreno=true`, `particionarPersonas=true`, `clonPorPaso=true` | `recommendedMotorForHost` (`src/server/hardware-limits.ts`): con ≥ 8 hilos de CPU reserva 4 (en la torre, 32 → 28) y toma todas las GPU CUDA. `ResidentTopologyOwner` está en `src/world/soa/topologia.ts`; el arranque la construye en `src/server/main.ts`. `choose()` de fauna va a workers solo si `hilos > 1` y `due ≥ 384`; `move()` sigue en serie. El BFS de personas iba a workers (`empaquetarSoloMovimiento`; ese símbolo no está en este árbol). |

**Compatibilidad histórica (obligatoria).** En los defaults esas claves siguen inactivas (`natalidadVecindad=false`, `politicaPeso=0`, `maxComunidades=8`). `assertWorld` rechaza `Person.policy` y `policyPlasticity` si el mundo es `< V12`. Los digestos V10/V11 coinciden byte a byte tras normalizar esas tres claves.

## Reglas 11 (2026-09-23)

Los mundos **nuevos** añaden al paquete de reglas 10 los cuatro defaults del brazo B de conflicto
legible (`RULES_11_ADOPTED`): `social.disputaNecesidad=0,45`, `social.disputaEscasez=3`,
`social.disputaRadio=3` y `social.memoriaDisputa=8`. A 60 días, B cumplió C1–C7 en 8/12
semillas, frente a 4/10 con reglas 10. Es la adopción de defaults medidos, no una ley nueva;
el resultado no acredita C8 (0/12). [Preregistro](preregistros/2026-09-23-vocacion-banda.md)
y [bitácora](ops/noche-20260922-bitacora.md).

La migración V10→V11 sólo cambia `world.version`: estado, dinámica y params persistidos quedan
iguales. Toda clave ausente de una instantánea sigue completándose con `HISTORICAL_PARAMS`;
los mundos existentes conservan su conducta. Los demás defaults de reglas 10 no cambian;
`agua.memoria` sigue en 1, como en B. `PARAMETER_LIMITS_RULES_VERSION` sigue en 9.

*(Nota histórica 2026-11-19: en V11 las claves `tecnologia.*` de Fase B —[preregistro](preregistros/2026-11-18-estabilidad-tecnologia.md)— pasaron Q4 y Q5 pero no Q1/Q2/Q3 en el panel de 8 semillas × 60 días, por lo que siguen siendo opt-in en V12 y no se adoptan en `DEFAULT_PARAMS` ni `HISTORICAL_PARAMS`; ver [EVIDENCIA.md](EVIDENCIA.md#2-panel-preregistrado-fase-b-tecnologia-8-semillas-96019608--60-días-16-réplicas).)*

## Reglas 10 (2026-09-22)

**Reglas 10** (protocolo 9, SQLite 4) llega en dos pasos. El primero ya estaba en la rama de la noche:
la migración V9→V10 sólo cambia la etiqueta y, desde V10, el evento `community` guarda su propia copia
de los miembros fundadores (defecto de alias descrito en «El embudo de natalidad», más abajo). La
**etapa 1** (este apartado) cambia por primera vez los **defaults de un mundo NUEVO**: adopta el paquete
de natalidad medido esa noche. Ninguna ley cambia para un mundo que ya existe.

**Leyes adoptadas** (`RULES_10_ADOPTED` en `src/world/params.ts`; `DEFAULT_PARAMS` las lleva, `HISTORICAL_PARAMS` no):

| Clave | Mundo nuevo | Histórico | Ley |
| :--- | ---: | ---: | :--- |
| `poblacion.cortejo` | 2 | 0 | Cortejo: quien está en edad fértil y recuerda un vínculo mutuo ≥ 0,3 con otra persona fértil y no emparentada que está fuera de `radioPareja` pero dentro de `radioCortejo` puede ir hacia ella (acción `approach`, puntuación `cortejo · (0,5 + vínculo/2)`). Cuesta el mismo movimiento que cualquier desplazamiento; no crea recursos ni garantiza un nacimiento, y hambre, sed y descanso siguen ganando cuando urgen |
| `poblacion.radioCortejo` | 128 | 24 | Alcance del cortejo, en celdas. En la semilla 31337 los fértiles tienen pareja con vínculo mutuo a 55–140 celdas (mediana ≈ 105): con 24 hubo un solo nacimiento en 30 días; con 128, 11 nacimientos y 19 habitantes al día 10 |
| `poblacion.exigeComunidad` | `false` | `true` | Reproducirse ya no exige pertenecer a una comunidad; la cría hereda la del progenitor `a`, o ninguna |
| `poblacion.comprobacionContinua` | `true` | `false` | `reproduce()` mira cada paso en vez de cada 120; descuenta los nacimientos de la ventana móvil, así que el techo sigue siendo `nacimientosPorComprobacion` (2) por ventana de `intervaloComprobacionTicks` (120) pasos |
| `conducta.habituacion` | 0,35 | 0 | Descuento por saciedad en la elección: resta `habituacion · (0,5 + curiosity) · share` a cada acción, con `share` = su fracción vitalicia en `activity` |

**No se adoptan en reglas 10** (su default era el histórico): `agua.memoria` = 1 (apagada; refutada fuera de
muestra, bitácora 16:20: en 6 semillas no usadas para ajustarla, «sed 8 → 11, muertes 10 → 15 al día 8»;
la mejora medida antes era ajuste a las semillas del diagnóstico), `conducta.aptitud` = 0, `social.radioConvivencia` = 0,
`social.vinculoConvivencia` = 0, `genes.edadFundadoresMinDias`/`MaxDias` = 2/2 (la cohorte escalonada
empeoró los nacimientos un 23–31 %), `poblacion.radioPareja` = 3, `poblacion.radioLugar` = 4 y las
disputas en sus valores de entonces. Reglas 11 adopta cuatro de ellas para mundos nuevos.

**Evidencia** (laboratorio `scripts/lab/replica.ts`, sin gobernador, `persistencia.cadaTicks=300`; bitácora
`docs/ops/noche-20260922-bitacora.md`). *Carriles* (6 semillas × 10 días, habitantes vivos al día 10,
suma, radio de cortejo 24): params históricos 194; cortejo 1 + comunidad opcional + muestreo continuo +
habituación 312; lo mismo con cortejo 2, 354 (semilla 7: 74 frente a 18; semilla 42: 45 frente a 16). El
radio 128 superó a 64 en las 4 semillas del carril 3. *Ronda 2* (30 días,
brazo «paquete sin memoria del agua» frente a control con los params históricos, 16 semillas cada uno;
recuento final con las réplicas relanzadas tras el incidente de disco): al **día 10**, 15 de 16 semillas
(**94 %**) sostienen ≥ 16 habitantes con **mediana 63**, frente a 14 de 16 (88 %) y **mediana 24,5** del
control; en los 16 pares el paquete queda por encima en 14 (7: 92 frente a 18; 42: 42 / 16; 3: 156 / 51;
1234: 106 / 25; 51926: 102 / 50; 777: 115 / 48; …) y por debajo en 2 (1: 63 / 64; 20260919: 8 / 13).
Hacia el día 30 el control deja solo a S e I en 10 de 16 semillas; el paquete, en 1 (20260919). Con las reglas históricas la semilla 7 no pare a nadie en 3
días; con los defaults nuevos sí (`tests/reglas10-defaults.test.ts`). **Lo que esto no acredita:** al día
15 el paquete da 9 de 10 réplicas con dato ≥ 16 (mediana 68) frente a 7 de 15 del control (mediana 13),
y la senescencia de la cohorte fundadora (días 12–20, ≈ 10–15 muertes por réplica) sigue siendo el muro
para horizontes de 60 días. El paquete no alcanza SC-003 ≥ 0,6 ni cierra los criterios de terminado.

**Compatibilidad histórica (obligatoria).** `HISTORICAL_PARAMS` (exportado, congelado) reproduce la
conducta anterior a esta etapa: difiere del `DEFAULT_PARAMS` de reglas 10 sólo en las cinco claves
adoptadas (el default actual añade las cuatro de reglas 11), y es
byte a byte el `DEFAULT_PARAMS` de la base `f2757fa`. Es la **base con que se completan las claves
ausentes de cualquier instantánea** (`readSnapshotParams`, `src/server/snapshot.ts`), sea cual sea su
versión de reglas: una instantánea V9 escrita por `main` —que no conoce ninguna clave de la noche— o una
V10 a la que le falte una clave se recarga con el valor histórico, nunca con el default nuevo. Una
instantánea sin campo de params recibe `HISTORICAL_PARAMS` con `limites.aplicacion=historicos`; los
escritores de reglas < 9 omiten el campo sólo si sus params son los históricos. La migración V9→V10
conserva tal cual los params persistidos (no inyecta ni revierte ninguna ley), y el despliegue
(`deploymentParams`) sólo pisa las claves que `CARTA_PARAMS` nombra. Un mundo nuevo —`createWorld()` sin
params, `parseParams()` sin base, el laboratorio sin `--params`, el servidor al generar un mundo— nace con
los defaults nuevos. Como cada versión publicada empieza un mundo nuevo, el mundo público de reglas 10 nacerá con estas
leyes; reiniciar la misma versión conserva su mundo y sus leyes.

Refutación: `tests/reglas10-defaults.test.ts` (una instantánea V9 de antes de esta etapa, sin ninguna clave
de la noche, recarga como V10 con los params históricos y sigue 1200 pasos con el mismo digesto que la
misma instantánea con los params históricos explícitos, mientras que con los defaults nuevos toma otra
trayectoria; `createWorld()` nace con los defaults nuevos; `parseParams` sobre la base histórica devuelve
los valores históricos; la semilla 7 pare en 3 días y dos corridas dan el mismo digesto). Los controles que
miden «el mundo de antes» (`leyes-candidatas`, `rules-v10`, `rendimiento-identidad`, `agua-memoria`,
`ley-aptitud`, `comunidades-vivas`, `agua`, `demography`, `kernel-digest` y las escenas de
`family-forage-*`, `forage`, `survival-risk`, `cultural-chain`, `clon-acotado`) parten ahora de
`HISTORICAL_PARAMS` explícitos y conservan sus hashes; los tres controles (i) de `agua-memoria`,
`ley-aptitud` y `comunidades-vivas`, fijados antes de la consolidación y ya rotos en `f2757fa`, se
regeneraron desde una exportación limpia de `f2757fa` (`git archive`) con `scripts/lab/digesto-control.ts`.
Para correr el laboratorio con el mundo de antes: `--params "poblacion.cortejo=0,poblacion.radioCortejo=24,poblacion.exigeComunidad=true,poblacion.comprobacionContinua=false,conducta.habituacion=0"`.

## Candidato V9: competencia observada al preparar reservas

Sobre V8 `eaa2709`, esta propuesta declara **reglas 9**, conservando protocolo 9 y
SQLite 4. Al planear una reserva familiar descarta una fuente cuyo stock observado
puede agotar antes un cosechador visible, ya presente y con trabajo avanzado. Usa
la duración y capacidad físicas existentes; no anticipa elecciones futuras ni
asigna propiedad sobre fuentes. Empates y una ventaja temporal ambigua se admiten;
una intención próxima a reevaluarse o una necesidad urgente también dejan abierta
la incertidumbre. La previsión no consume ni reserva recursos.

La selección para comer, las órdenes explícitas, los costes y los requisitos de
reproducción conservan sus reglas. El trabajo parcial sólo se conserva en un sitio
que siga siendo viable. La migración V8→V9 valida y copia el estado histórico sin
reescribir existencias, genes o trabajo. Controles y límites de V9 (`REVISION-CONTENCION-V9-2026-09-22.md`, retirada; en Git).
La propuesta no acredita publicación ni una mejora general de reproducción.

## Candidato V8: provisión familiar local, 22 de septiembre de 2026

Sobre V7 publicado desde `3dd615e`, esta rama declara **reglas 8**, manteniendo
protocolo 9 y SQLite 4. Una intención familiar viable puede planear una cosecha
pequeña físicamente rentable, con las mismas rutas percibidas, esfuerzo, decadencia
y asimilación del motor. La previsión no otorga comida ni energía. El objetivo
validado no se reemplaza por trabajo parcial de otro objetivo. El filtro general
para comer y las reglas reproductivas/corporales no cambian. Los costes, controles
y límites están en la revisión V8 (`REVISION-FAMILIA-V8-2026-09-22.md`, retirada; en Git). Es una
propuesta en evaluación; no acredita publicación ni sostenibilidad demográfica.

## Candidato V7, revisión del 22 de septiembre de 2026

La fuente candidata declara **reglas 7, protocolo 9 y SQLite 4**. Aún no acredita una
nueva publicación ni el cierre de la feature 002. Su revisión y controles (`REVISION-2026-09-22.md`, retirada; en Git)
separan los resultados de las referencias históricas que siguen abajo.

Los vecinos fundadores expresan sus alelos mediante la misma ley que sus descendientes;
la caracterización de S/I se conserva. La intención de formar pareja excluye los mismos
parentescos que la reproducción. La enseñanza exige práctica y una posibilidad material
local; no se acredita cooperación enseñando cooperación repetidamente. Una técnica
intermedia puede enseñarse para completar instrucciones ya recordadas. El selector puede
planificar esa cadena dentro de su memoria finita, con materias, herramientas, desgaste,
combustible, energía y trabajo completos. El pronóstico no crea existencias ni enseña
recetas desconocidas; cada acción vuelve a evaluar el estado físico real.

Si beber de un recipiente requiere recuperar capacidad corporal, el agente descansa
localmente cuando puede recuperarla; su sed sólo baja después de retirar agua efectiva.
Cuando la sed fuerza una búsqueda urgente, conserva un destino local viable hasta
alcanzarlo. Percibir agua, un obstáculo o una necesidad que gane la elección puede
interrumpirlo; no obtiene conocimiento de fuentes fuera de su percepción.
Estas correcciones no aumentan longevidad, reservas, nacimientos por intervalo ni el
presupuesto del gobernador.

El lector conserva la compatibilidad con estados V6 válidos mediante una copia y cambio
de versión: no reescribe rasgos, hechos, recibos o existencias históricos. La política de
publicación sigue exigiendo un mundo nuevo separado, mientras los reinicios de esa misma
versión conservan su último estado confirmado. Esta compatibilidad no promete que V6 y
V7 produzcan la misma trayectoria futura.

El protocolo 9 evita repetir dos constantes en cada objeto con metadatos de agua.
El formato de agua versión 1 fija 50 000 cuantos por unidad y denominador de fuga
1 000 000. El cliente conserva lectura de la forma completa anterior, rechaza constantes
contradictorias y distingue contenido desconocido, recipiente vacío y objeto incapaz.
No se redondea agua, se eliminan objetos ni se cambia la instantánea durable.

## Referencia histórica para grabación

La referencia privada activa para grabación es **`03470e3`**, con reglas/protocolo 6 y SQLite 4, publicada y comprobada el 6 de septiembre de 2026. Incluye agua contenida, claros físicos y afinaciones de elección corporal y construcción, además del catálogo resoluble, memoria técnica finita y cuerpo compartido. [EVIDENCIA.md](EVIDENCIA.md#matriz-v6-cerrada-a-veinticinco-días) distingue la captura de 113,35 días de la matriz V6: tres semillas terminaron con 30, 18 y 1 vecinos mortales, y la tercera ya no tiene recambio posible. La fuente experimental `189791d` añade journal sin modificar estas leyes; `4a05bb5` incorpora validación incremental del archivo y continúa sin publicar. Ni las pruebas ni la trayectoria favorable acreditan continuidad indefinida. El [objetivo rector](../GOAL.md) conserva las capacidades pendientes. Las unidades no tienen equivalencia biológica demostrada ni puntúan el amor. La memoria y diferencias provisionales de S e I esperan la voz de Steven.

## Tiempo, paisaje y recursos

El territorio se genera por **regiones de 16 × 16 celdas**, con seis biomas coherentes y coordenadas firmadas. No tiene el borde del mapa inicial; el intervalo técnico es `[-10 000 000, 10 000 000)`. La población inicial conserva catorce vecinos ficticios y S e I. Un paso representa 100 ms; un día del modelo contiene 2400 pasos, cuatro minutos. Amanecer, día, atardecer y noche aportan distinta luz. Cada sesenta segundos simulados se decide el tiempo atmosférico con un generador cuya semilla y estado se guardan.

Humedad, vegetación y alimento están entre 0 y 1 por celda. Cada diez pasos se actualizan los recursos:

- La lluvia y el agua vecina aportan humedad; evaporación y luz la reducen.
- La combinación de luz y humedad favorece vegetación; la sequedad provoca pérdidas.
- Luz, humedad y vegetación permiten regenerar alimento con una capacidad máxima. De noche no hay ese crecimiento.
- Cosechar retira alimento y una pequeña cantidad de vegetación de la celda. El gesto de sembrar introduce explícitamente hasta 0.12 de vegetación y no añade alimento.

V3 añade fertilidad, biomasa vegetal, cultivo, tránsito y una capa celular continua. Esta capa considera los ocho vecinos y favorece ciertos patrones de dos o tres vecinos vivos, modulados por luz, humedad y fertilidad. Influye en el suelo y crecimiento; sequedad y pisoteo la reducen. Es una regla propia inspirada en autómatas celulares, sin implementar Conway ni Lenia. La madera puede recuperarse lentamente consumiendo biomasa bajo condiciones favorables; la piedra no regenera. Cultivar prepara suelo y crecimiento; caminar deja huellas que dificultan la recuperación.

El agua potable es una reserva finita entre 0 y 1 por celda, separada de la humedad del suelo. Charcos, manantiales, humedales y celdas de agua dulce pueden almacenarla. La lluvia recarga solo esos depósitos, los manantiales aportan hasta 0.002 por actualización y la evaporación reduce la reserva. El océano mantiene agua potable igual a cero: su intercambio de agua salada no lo hace bebible. El suelo húmedo común no es una fuente para los habitantes.

Liebres, ciervos, jabalíes, peces, lobos y zorros son individuos persistentes. `animals.ts` conserva sus identidades; `Tile.fauna` es una proyección de compatibilidad, nunca una segunda población que también se reproduzca. Caben seis individuos por celda. El límite de datos residentes es 393216, correspondiente al máximo técnico de 65536 celdas por seis individuos. Por paso avanzan hasta 8192 iniciadores residentes: fisiología, reloj biológico y acciones; hasta 1024 toman decisiones. Un receptor residente fuera del turno puede recibir daño o pagar costes de reproducción causados por un iniciador, sin ejecutar metabolismo, locomoción ni envejecer por esa interacción. Los animales archivados están fuera de la lista residente y permanecen congelados. Es una aproximación por presupuesto, no una capacidad acreditada del servidor a diez pasos por segundo. Comparten con los habitantes `advanceNeeds` de `needs.ts`, con tasas específicas, hambre, sed, energía y fatiga; además tienen salud y mortalidad propias.

Sus seis parámetros heredables son velocidad, percepción, metabolismo, carnivoría, eficiencia hídrica y camuflaje. La percepción local, los recursos y hasta doce recuerdos recientes influyen en explorar, pastar, beber, descansar, cazar o huir. La memoria tiene vigencia acotada y no revela recursos remotos. Los peces usan el hábitat acuático; la fauna terrestre evita agua y edificios. El agua y la biomasa consumidas se debitan del entorno. Depredar exige una presa individual alcanzable; la muerte se resuelve una vez aunque coincidan varios depredadores.

Reproducirse requiere dos progenitores compatibles, madurez, recuperación desde la reproducción anterior, condiciones corporales suficientes, espacio y recursos. Paga costes corporales, 0.06 de biomasa y 0.012 de agua del modelo. La descendencia recibe parámetros de ambos progenitores con variación acotada y memoria propia vacía. La inanición, deshidratación, depredación y senescencia pueden causar muerte animal. La edad biológica y el presupuesto de actividad deben respetar la congelación al archivar; las pruebas de integración verifican esa continuidad. Estos animales no adquieren cultura, oficios ni construcción humanas.

No hay regeneración instantánea para fabricar un encuentro ni un balance termodinámico completo. V5 añade salud, vitalidad, envejecimiento y muerte de vecinos ficticios, con liquidación explícita de sus reservas. S e I tienen una protección externa de diseño, descrita abajo.

Solo las regiones alrededor de habitantes avanzan su ecología. Las demás se archivan y quedan congeladas hasta reactivarse; la cámara consulta terreno y modificaciones sin activar regiones, producir historia ni consumir el azar del clima. SQLite crece con la exploración: extensión procedural no significa almacenamiento ilimitado.

### Claros y arboledas

V6 incorpora una nueva distribución inicial de madera. Un candidato de raíz por bloque global de 2 × 2 celdas y dos campos suaves de hábitat, de escalas 24 y 8, producen claros y agrupaciones en bosque y pradera. Las raíces pueden quedar juntas; el bloque limita densidad, sin imponer obstáculos de movimiento. En las parcelas forestales elegidas se conserva el stock local de hasta doce unidades. No se reducen existencias de regiones ya guardadas para aclarar su dibujo.

Un claro nuevo con madera cero comienza como suelo, bayas, flores o roca según su estado; no se convierte en tocón. Los tocones reales conservan la posibilidad de regenerar bajo las condiciones y costes existentes. Una celda guardada con madera positiva mantiene su depósito aunque no corresponda a una raíz del generador nuevo; una existencia cero no se rellena al cargar. Alimento, vegetación, humedad, agua y los demás campos comparados conservan sus valores iniciales. La distribución es una decisión del modelo, sin calibración botánica. La captura privada y la matriz V6 incluyen estas reservas, pero no aíslan su efecto sobre supervivencia. [EVIDENCIA](EVIDENCIA.md#claros-físicos-y-lectura-del-paisaje) registra las comparaciones y sus fuentes.

### Dosel, cultivo y sedimento (V36)

La capa escalar de arriba sigue. En el mundo material, `crecer` (`src/world/materia/mundo.ts`) añade el dosel:

- `cobertura = unidades de hoja / escalas.vegetacion`. Un dosel ralo reinvierte síntesis de fruto en hoja: `reinversión = 0,5 · max(0, 1 − cobertura / REFERENCIA.capacidad)`. `REFERENCIA.capacidad` es el default de `recursos.capacidadPastizal` (0,7). La tasa de hoja pasa a `G.hoja + reinversión · G.fruto · dHMax.fruto / dHMax.hoja` y la de fruto a `G.fruto · (1 − reinversión)`. Ese cambio de unidades conserva el presupuesto químico de ambos órganos.
- Hoja y fruto, no el tronco, se multiplican después por `(1 + cultivo)`. `cultivo` es `Tile.cultivation`, leído por el anfitrión en `src/world/materia/ley-mundo.ts` (`cultivo: i => teselas[i]?.cultivation ?? 0`). Sin anfitrión vale 0.
- La evaporación del suelo usa el mismo factor solo cuando el déficit evapora y no hay charca abierta: lo expuesto es `(1 − cubierta) / (1 + cultivo)`.

En `pasarDespues` del mismo fichero, una charca (`agua[i] ≥ 0`) intercambia H₂O con su suelo por `fluir` (`src/world/materia/fluir.ts`) y la conductancia `gCharca`. Si no hay charca, la tesela está bajo lámina y el mar de la página tiene capacidad, el sedimento intercambia con esa lámina igual. `gCharca = 1 / (FISICA.filtracionCharca · TICKS_PER_DAY · (1/escalas.agua + 1/escalas.humedad))`, con `FISICA.filtracionCharca = 10` días. El movimiento es de cuantos enteros y arrastra su calor. El poro cubierto por la lámina no evapora al aire de la página. El intercambio no vuelve potable la lámina.

## Cuerpos, elecciones y vínculo

Desde `7d8777c`, `body.ts` centraliza avance fisiológico, esfuerzo, asimilación, hidratación y descanso; `needs.ts` conserva la entrada compatible. Humanos y fauna usan esas operaciones en sus acciones reales, con sus tasas existentes. La asimilación y la hidratación reciben solo cantidades ya retiradas del recurso local. El refactor conserva las ecuaciones, el orden de cálculo y los resultados anteriores; no añade unidades físicas, capacidades sociales animales ni continuidad fuera de las regiones activas. La protección de S e I, la reproducción y las pausas sociales mantienen sus reglas específicas. [EVIDENCIA](EVIDENCIA.md#núcleo-corporal-compartido-en-el-código) conserva las pruebas de paridad y sus controles negativos; la publicación privada se acredita por separado.

Cada persona percibe hasta siete celdas de distancia. Compara explorar, comer, cosechar alimento para reserva, beber, cazar, descansar, acercarse, acompañar, tomar espacio, compartir, recolectar materiales, cultivar, construir, ensayar diseños, investigar procesos, fabricar productos, reparar y cooperar según sus necesidades y posibilidades locales. Una intención suele durar tres segundos, con revisión anticipada ante alimento o agua agotados y necesidades urgentes. Cada seis pasos puede avanzar una celda por un camino de tierra; no cruza agua ni se teletransporta.

Hambre, sed, fatiga y energía de actividad usan una escala de 0 a 1. La sed crece más deprisa en desierto; hambre o sed extremas reducen energía. El movimiento consume energía y aumenta fatiga; descansar recupera capacidad de actividad, condicionado por alimento y calidad del refugio. La energía representa disposición para actuar, no una magnitud termodinámica. Una persona sin alimento y con hambre máxima no recupera energía indefinidamente por descansar. Beber retira hasta 0.006 de agua potable por paso y reduce la sed en hasta tres veces esa cantidad.

Comer cosecha como máximo 0.0035 de alimento por paso. Puede guardar un cuarto de lo cosechado en una reserva de hasta 0.25; el resto se consume. Consumir una unidad del alimento del modelo reduce hasta 4.8 unidades de hambre y recupera hasta 1.2 de energía, siempre dentro de sus cotas. Compartir consume 0.025 de reserva del donante, reduce hasta 0.12 de hambre del receptor y recupera hasta 0.03 de su energía; el donante paga un pequeño coste de actividad.

**Cosechar alimento (`forage`)** es una tarea física distinta de comer: exige llegar a la celda y completar `ceil(18 × (1 − 0.25 × habilidad))` trabajos. Cada trabajo consume 0.0003 de energía y añade `0.00025 × (1.2 − 0.4 × resiliencia)` de fatiga. Retira hasta 0.06 de alimento, limitado por la existencia real y el espacio hasta 0.25 de reserva; también reduce vegetación en una décima de lo cosechado. Todo el alimento pasa a la reserva: la cosecha no reduce hambre ni recupera energía directamente. La orden explícita termina después del intento y conserva los costes pagados.

S e I pueden buscar cercanía o necesitar espacio. Un encuentro requiere proximidad y acciones compatibles de ambos; alguien que está explorando o comiendo no recibe automáticamente efectos de compañía porque el otro se acerque. Una pausa compartida puede aliviar fatiga y recuperar algo de actividad, sin crear alimento. Compartir tiempo también puede llevar a tomar espacio. Estar lejos no produce por sí solo un castigo afectivo, y cerrar el navegador no entra en estas reglas.

### Elección según recuperación y riesgo físico

El selector afinado pondera descanso por la recuperación que permite el estado alimentario e hídrico. Su evaluación usa las operaciones corporales existentes sobre una copia: prever una comida, una bebida o un descanso no modifica reservas ni acredita utilidad. La referencia de descanso con calidad unitaria mide solo ese factor nutricional; no atribuye esa calidad al lugar ocupado.

El riesgo evitable añade una prioridad acotada `3.1 × D / (salud + D)`, con cero si no hay daño evitado. `D` es la reducción de daño por hambre, sed o exposición estimada durante un día del modelo —2400 pasos—, descontando viaje y trabajo previstos. Salud y daño usan la misma escala; un día y el peso 3.1 son heurísticas del selector, sin calibración biológica. La senescencia queda fuera de ese incentivo porque protegerse no la elimina. S e I conservan motivos de cuidado aunque superen su edad máxima protegida. No cambian daño, edad, fertilidad ni costes reales.

La protección coincide con la ley demográfica: beneficio del refugio habilitado, terreno de refugio y estructura con techo en la celda, con condición mayor que 0.1. Puede favorecer comer o trabajar a cubierto, además de descansar. Construir o reparar para obtenerla exige que exista la oportunidad local admitida; el pronóstico no regala materiales, progreso ni protección antes de completar la tarea.

Comida, agua y presas se evalúan mediante caminos dentro de las siete celdas percibidas. Una fuente visible aislada por agua no satisface la necesidad; la presa debe seguir viva y su adquisición pasar el presupuesto nominal de viaje y trabajo del planificador. Ese presupuesto no introduce una prohibición física nueva: el esfuerzo real conserva su saturación de energía en cero. Una comida disponible evita premiar una caza especulativa por encima de consumirla. Sin adquisición viable, hambre y sed mantienen la búsqueda local pagada, con destinos alcanzables, aunque el cuerpo esté bajo techo. Esto corrige quedarse descansando junto a recursos inaccesibles; no garantiza hallar recursos antes de morir.

**Guarda anti-sobrecaza (V30.1, vigente).** Con cuerpo, `choose` (`src/world/decision/personas.ts`) admite la celda de fauna solo si `tile.fauna ≥ 2` o el hambre real es `> 0,8`. El apetito de tejido no sustituye a ese hambre. `huntable` (`src/world/actuar/caza.ts`) exige habituación `< 0,45`, salvo hambre `> 0,78`. El cuidado no letal puede mirar una celda a ≤ 2 celdas sin convertirla en caza. Si el plan fija una presa, `cazarAnimal` paga el trabajo con la reserva y `golpearAnimal` (`src/world/ley-fauna.ts`) encola el golpe sobre el tejido del dueño de la presa. Con fauna material el bocado tiene que superar además el coste del camino y del trabajo. El descuento de cuidado del entorno sobre la última unidad, más abajo, sigue en la puntuación.

Los controles incluyen comida y agua debitadas, fuentes aisladas, presa inasequible para el planificador y refugio averiado. Un contrafactual natural breve redujo exposición al llegar y reparar un techo; un laboratorio de hambre corrigió inmovilidad bajo cubierta, pero su variante más frágil murió después por exposición. [EVIDENCIA](EVIDENCIA.md#publicación-para-grabación) conserva los negativos y el alcance; esos casos no acreditan supervivencia generacional del conjunto.

## Memoria y costumbre

Los cinco recuerdos iniciales están marcados como **ejemplos sintéticos**. Se activan por lugar y contexto: por ejemplo, un compañero cansado cerca del claro puede hacer que acompañar resulte más atractivo. Un recuerdo irrelevante no aumenta puntuaciones. Recordar desde la interfaz refuerza temporalmente una posibilidad contextual; no impone acción ni reconciliación.

Una costumbre nace al presenciar **dos acciones útiles de compartir** cerca de un lugar. Cada observador guarda quién actuó, para quién, en qué paso y con cuánto alimento. Luego puede repetir la conducta y volver al lugar si percibe una oportunidad útil. El lugar no adquiere una tradición por un temporizador. Los contadores de uso aumentan cuando ocurre cuidado real.

Cada persona conserva hasta ocho experiencias y tres hábitos. Cada hábito retiene dos evidencias iniciales, aunque los hechos antiguos salgan de la crónica reciente, limitada a 120 eventos. El registro persistente de hechos y entradas del servidor es independiente de esta ventana visible y puede crecer con el uso; no se acredita almacenamiento ilimitado ni una política de retención para biografía real.

El interruptor interno `learningEnabled` desactiva la imitación de hábitos y, en V5, las oportunidades de enseñar habilidades y recetas a otra persona. Compartir alimento y comerciar objetos pueden continuar. Investigar o fabricar por cuenta propia conserva su práctica técnica; este interruptor no apaga todo cambio interno. Las pruebas y comparaciones con semillas emparejadas se identifican en [EVIDENCIA.md](EVIDENCIA.md).

## Herencia, práctica y descendencia

Cada habitante tiene siete pares de genes simulados: curiosidad, sociabilidad, disposición al trabajo, cuidado, resiliencia, plasticidad y cooperación. Son parámetros del modelo, sin atribuir ADN ni perfiles psicológicos reales a los personajes. La media de cada par expresa su parámetro; la resiliencia modula el coste de fatiga del movimiento y trabajo dentro de un margen reducido.

Las habilidades generales aumentan tras actividad útil o enseñanza. La práctica tecnológica aprende también de un ensayo físico fallido que consumió materia, sin atribuirle producto ni utilidad. Los valores por contexto y acción cambian con resultados observados: `Q ← Q + α × (resultado − Q)`, acotados a ±0.3. La plasticidad heredable determina `α`, entre 0.04 y 0.20; los fundadores comienzan con 0.12. Un trabajo fallido aporta resultado negativo. El contexto se captura al decidir, antes de recibir el resultado. El aprendizaje cambia valores, habilidades y prácticas, sin reescribir los alelos. Las etiquetas de oficio describen las actividades con al menos tres resultados útiles y no intervienen en las decisiones.

Cada descendiente recibe un alelo de cada progenitor por locus. La variación tiene probabilidad 0.08 por aporte, hasta ±0.08 por alelo, siempre acotado entre 0 y 1. La semilla y la identidad del descendiente hacen reproducible esta recombinación sin consumir el azar del clima. La ficha muestra generación, progenitores, variaciones, plasticidad y cooperación; no expone todos los alelos internos.

Los nacimientos se comprueban cada 120 pasos, como máximo uno por comprobación y hasta **32 habitantes vivos**, incluyendo S e I. Participan únicamente dos vecinos ficticios distintos de la misma comunidad, a no más de tres celdas, con confianza **mutua** de al menos 0.3 y reserva de al menos 0.1 cada uno. Debe existir un lugar compartido a cuatro celdas del primer progenitor; **no tiene que ser un refugio**. Además de madurez y recuperación reproductiva variables, se exige edad anterior a la senescencia, salud de al menos 0.55, vitalidad de al menos 0.5, hambre y sed de hasta 0.45, energía de al menos 0.6 y fatiga de hasta 0.65. Cada progenitor paga 0.08 de alimento y 0.08 de energía; el descendiente recibe 0.10 de alimento. S e I no participan en esta regla.

El descendiente nace en el lugar de un progenitor y empieza sin habilidades, valores aprendidos, hábitos, recorridos, recetas, productos ni recuerdos copiados. Registra su llegada como primera experiencia propia. Recibe la media de las tres prácticas culturales de sus progenitores como crianza inicial, separada del genoma. La transmisión de procedimientos requiere aprendizaje posterior; tener un progenitor inventor no entrega sus herramientas ni su conocimiento.

La preparación local de crianza busca una pareja conocida a siete celdas, de la **misma comunidad**, con confianza mutua de al menos 0.3 y aptitud corporal/reproductiva de ambos. Requiere un lugar percibido a siete celdas del actor y a cuatro de al menos uno de los dos. Puede motivar cosechar hasta una reserva objetivo de **0.12**; cuando el actor alcanza ese objetivo y la pareja conserva al menos 0.1, favorece acercarse físicamente. Para reunirse elige entre lugares percibidos por ambos el de menor suma de distancias, con desempate por identidad; si no existe, se acerca a la pareja. No paga costes ni produce un nacimiento por anticipado. Mantiene proximidad para la comprobación periódica sin garantizar su resultado.

Mientras esa oportunidad local existe, compartir conserva la reserva objetivo y utiliza excedentes; hambre del receptor **mayor o igual a 0.8** permite usar esa reserva, siempre que exista la porción real y se respeten las necesidades del donante. La misma comunidad sigue siendo una condición. La comparación corregida de quince días conserva generaciones nuevas en ambas semillas; cambiar conjuntamente preparación, reserva y acercamiento no aísla el efecto de cada regla. EVIDENCIA conserva sus resultados y límites.

### Salud, longevidad y cierre de una vida

`demography.ts` deriva dos parámetros de los alelos existentes: resiliencia `r` y actividad `a`, ambos entre 0 y 1. Actividad corresponde al locus de disposición al trabajo. Estos compromisos son decisiones del modelo, sin calibración humana:

| Magnitud | Regla |
|---|---|
| Multiplicador de demanda de alimento | `0.85 + 0.4r + 0.2a` |
| Multiplicador de demanda de agua | `1.15 − 0.35r + 0.15a` |
| Madurez | `(1.8 + 0.3r + 0.1a) × 2400` pasos, redondeados |
| Recuperación desde el último nacimiento | `(0.8 + 0.5r + 0.1a) × 2400` pasos, redondeados |
| Edad máxima | `(11 + 4r − a) × 2400` pasos, redondeados |
| Inicio de senescencia | 75% de la edad máxima, redondeado |

La resiliencia reduce daño de exposición y demanda hídrica, pero aumenta demanda alimentaria y demora la reproducción. La actividad aumenta ambas demandas y reduce longevidad. Los multiplicadores participan en el crecimiento efectivo de hambre y sed; no son etiquetas de ficha. Ninguno aumenta necesariamente toda forma de éxito.

Después de las acciones, cada habitante avanza una vez su edad, salud y vitalidad. Hambre extrema, sed extrema y lluvia sin protección suficiente causan daño; alimentación, agua, energía y descanso permiten recuperación acotada. La senescencia acumula daño con la edad y la edad máxima termina la vida del vecino. La persona anciana conserva sus acciones y conocimiento mientras vive, pero deja de ser elegible para reproducirse. No se simula una infancia ni una fisiología humanas completas.

Por estas reglas, tener vecinos vivos no basta para conservar recambio. Si quedan menos de dos vecinos anteriores a la senescencia, contando también a los inmaduros, no podrá formarse otra pareja reproductora sin nuevos entrantes; la edad no retrocede y S/I no se reproducen. Tener dos o más solo conserva posibilidad por edad: todavía exige coincidencia temporal, cercanía, confianza, comunidad y recursos. Es una consecuencia de las condiciones existentes, no un umbral nuevo de nacimiento ni una regla de rescate.

Las muertes del paso se determinan antes de repartir pertenencias: otro vecino que muere simultáneamente no puede recibirlas. Alimento, madera, piedra, productos y residuos pasan únicamente a supervivientes a dos celdas, respetando capacidad. El remanente se registra como pérdida de reservas utilizables, sin aparecer como alimento o materia nuevos en el suelo. La identidad fallecida se retira una vez; se actualizan vínculos y comunidades y no nace automáticamente un sustituto. La causa terminal archivada no describe todas las lesiones previas: una muerte por senescencia puede seguir a daño acumulado por hambre, sed o exposición.

Para S e I, si la transición causaría muerte, la política externa mantiene salud mínima 0.05 y vitalidad mínima 0.08. Conservan necesidades, costes y edad; la protección no resucita una identidad fallecida ni modifica los alelos. Esta excepción de diseño no es una ventaja evolutiva adquirida ni un resultado de autopoiesis.

El registro de una vida conserva identidad, parentesco, genoma, rasgos demográficos, fechas y causa de muerte. El caché residente retiene **todas** las identidades fallecidas requeridas por progenitores de habitantes vivos e inventores de planos o recetas, más las 32 fallecidas más recientes del conjunto (si alguna ya era requerida, hay menos de 32 adicionales). No hay un tope numérico para las requeridas: el antiguo límite fijo de 600 rechazaba mundos válidos al morir muchos progenitores mientras seguían referenciados. Las demás identidades permanecen en el archivo SQLite durable; la poda del caché no recorta la cola de archivo pendiente ni elimina vidas archivadas. El tamaño residente depende de las referencias reales del mundo y, en la práctica, de su admisión y la memoria disponible en el anfitrión. El límite de vivos es independiente del total histórico de vidas. El formato y la recuperación están en [CONSTRUCCION.md](CONSTRUCCION.md).

En `7d8777c`, una receta fuera de la caché puede resolver a su autor fallecido desde el archivo de identidades, respetando el corte temporal. Conservar autoría no exige cargar todas las biografías ni enseñar el procedimiento a quien consulta su referencia.

## Materiales y construcción

Recolectar requiere hasta 18 pasos de trabajo y retira una unidad base disponible de madera o piedra. Una herramienta de corte o abrasión puede aumentar esa extracción, limitada por el recurso real y el espacio del inventario. Cultivar requiere hasta 45 pasos y una madera: aumenta cultivo, fertilidad y crecimiento, sin alimento inmediato; una herramienta con capacidad de cultivo puede añadir preparación de suelo. Cazar requiere hasta 45 pasos, retira un animal individual y aporta alimento según especie. Estas tres labores reducen hasta un 25% de su tiempo con habilidad. Una construcción usa el coste completo de su plano; el refugio básico conserva seis maderas, tres piedras y 90 trabajos. `completeConstruction`, `invent` y `repair` centralizan el débito de sus respectivas tareas de estructuras; los procesos tecnológicos tienen su propio débito material.

La construcción autónoma compara el servicio adicional local de un plano con las instalaciones funcionales que ya se perciben: protección, agua, alimento y cultivo, considerando condición, reservas y costes. No interpreta usos históricos como ocupación actual ni inventa población para justificar otra obra. La reparación compara recuperación marginal, hasta siete celdas, sobre estructuras con condición menor que 0.95; una estructura dañada pero redundante no gana por estar dañada. Se mantienen las órdenes explícitas, la recolección y los débitos materiales y laborales existentes. Menos edificios no demuestra por sí solo mejor supervivencia; las comparaciones previas mostraron también efectos demográficos adversos.

### Planos, búsqueda y efectos

Un plano es un multiconjunto canónico de componentes. Los nombres describen la receta; las funciones y los costes provienen de sus componentes, sin cambiar el genoma humano.

| Componente | Madera | Piedra | Trabajo | Función |
|---|---:|---:|---:|---|
| Armazón | 2 | 1 | 20 | Sostiene techo; el segundo aumenta durabilidad. |
| Techo | 4 | 2 | 70 | Protección; otro techo amplía captación y descanso. |
| Cisterna | 2 | 3 | 40 | Capacidad de 0.6 de agua, recogida solo con lluvia real. |
| Granero | 3 | 1 | 35 | Capacidad de 0.7 de alimento aportado. |
| Huerta | 2 | 1 | 30 | Irriga cuatro vecinos consumiendo agua de cisterna. |
| Hogar | 1 | 2 | 30 | Mejora descanso en lluvia/noche con combustible. |

Cada receta tiene uno o dos armazones y al menos un techo, sin más techos que armazones. Huerta requiere cisterna. Cisterna, granero y huerta admiten hasta dos módulos y el hogar uno; hasta ocho componentes y cuatro módulos por armazón. El coste total no supera doce maderas ni ocho piedras. El registro admite 64 planos, conservando ancestros y referencias de edificios archivados. El constructor admite 512 estructuras activas. Este espacio de invención es finito.

Ensayar requiere práctica, una madera, energía y necesidades suficientes, y 1200 pasos entre ensayos personales. El contexto usa recursos observados en cuatro celdas y reservas de vecinos próximos. Durante tiempo claro la expectativa de lluvia es un supuesto explícito basado en humedad; únicamente la lluvia ocurrida llena la cisterna.

Se proponen doce variantes: seis combinaciones funcionales comunes a todos los contextos y seis cruces o mutaciones de recetas conocidas. Se descartan recetas inválidas y firmas existentes. Se comparan utilidad contextual prevista, utilidad por coste y distancia a diseños registrados mediante dominancia de Pareto; la selección pondera esos objetivos con 0.76, 0.16 y 0.08. Exige utilidad prevista mayor de 0.035 y mejora de 2% sobre lo conocido. Los padres culturales provienen de diseños propios, edificios observados a cinco celdas o contactos próximos con confianza y apertura suficientes. El azar local de investigación no consume el generador del clima.

Cada ensayo completado cuesta una madera y 60 trabajos, incluido el fracaso. Un diseño aceptado registra autor, variantes anteriores y generación. Su utilidad observada empieza en cero: una predicción no equivale a uso. Los controles exigen que el descanso sin beneficio adicional no incremente utilidad y que captar o verter agua no se confunda con consumo de un habitante.

Cada diez pasos el desgaste reduce condición en 0.00018 con tiempo claro o 0.00028 bajo lluvia, dividido por durabilidad. Con condición menor o igual a 0.1 cesan las funciones. Una cisterna recoge hasta `0.012 × techos × condición` de lluvia, limitada por espacio libre. Conserva el agua dentro del edificio hasta que un habitante la bebe o una huerta la consume; no la vierte automáticamente a otra reserva. `waterAvailable` permite percibir esa fuente y `takeWater` debita exactamente la cantidad bebida. Una huerta reparte hasta `0.008 × módulos × condición` de agua entre cuatro suelos vecinos hasta humedad 0.75; no crea alimento instantáneo.

Un granero recibe hasta 0.012 por visitante próximo y ciclo desde inventario real por encima de 0.12, si el donante no tiene hambre alta. Retirar alimento debita exactamente el depósito; su consumo se acredita una vez. La calidad base del techo es 0.82; otro techo añade 0.09 y otro armazón 0.03, escalados por condición. El hogar puede añadir 0.12 con lluvia/noche y consume 0.0005 de madera del ocupante por paso de descanso activo. Reparar exige treinta trabajos y una madera y recupera hasta 0.4 de condición, sin rellenar reservas.

Beber agua de cisterna, retirar alimento y recibir recuperación corporal adicional actualizan una media acotada de utilidad. La recuperación se compara con lo que habría ocurrido al exterior, respetando saturación del cuerpo. Captar lluvia, aportar alimento e irrigar conservan sus contadores materiales, sin incrementar usos ni utilidad observada. Las oportunidades culturales pueden transmitir un diseño observado; una obra en marcha conserva su receta. Producción, almacenamiento, consumo y beneficio corporal se registran por separado para poder comprobar su causalidad.

`adaptationEnabled`, `noveltyEnabled` y `shelterBenefitEnabled` permiten controles de aprendizaje por resultados, incentivo de novedad/inicio de investigación y beneficio del techo. `learningEnabled` controla imitación y enseñanza social; `cooperationEnabled`, cooperación y dinámicas comunitarias; `reproductionEnabled`, nacimientos de vecinos. Desactivar nacimientos no desactiva mortalidad. Estos interruptores internos no son botones de la interfaz. Las referencias y simplificaciones están en [CIENCIA.md](CIENCIA.md).

## Tecnología procedural: materiales, operaciones y aprendizaje

El catálogo tecnológico empieza vacío y es independiente de los planos de edificios. Un programa declara entradas cuantificadas y una secuencia de operaciones; el nombre no produce sus funciones. Los lotes guardan composición de madera, piedra y agua, propiedades físicas normalizadas, procedencia, receta e identidad. Una unidad del inventario de madera o piedra equivale a **1000 cuantos enteros de masa**; una unidad normalizada de agua potable equivale a 50000. El agua se obtiene únicamente de la celda ocupada y se debita de su reserva finita.

| Operación primitiva | Transformación representada |
|---|---|
| Combinar | Integra sustratos y modifica cohesión, interfaces y palanca; una unión puede ayudar. |
| Separar | Concentra un material y aparta los otros como residuo, con pérdida de cohesión. |
| Formar | Produce geometría de filo, hueco, lámina, vara o grano, retirando material. |
| Abrasionar | Modifica filo y porosidad, con desgaste y residuos. |
| Calentar | Aumenta temperatura y cocción mineral, modifica dureza y fragilidad; consume combustible. |
| Enfriar | Reduce temperatura normalizada; puede recibir ayuda de contención. |
| Comprimir | Reduce porosidad y modifica cohesión, flexibilidad y forma. |
| Trenzar | Requiere suficiente matriz flexible de madera y modifica alineación, cohesión y aislamiento. |

Cada instrucción tiene intensidad entera de 1 a 4. Mezclar varias entradas exige combinar primero. Un fluido puede no conservar una forma, un material sin fibras no puede trenzarse y una matriz orgánica sobrecalentada puede fallar. Las divisiones y el desgaste distribuyen cuantos por composición sin crear ni perder un elemento por redondeo. Son leyes abstractas de materiales: no modelan moléculas, química completa, conducción térmica ni termodinámica real.

Las capacidades de corte, contención, aislamiento, cultivo, unión y abrasión se calculan a partir de propiedades, masa, integridad y temperatura. Los productos conservan propiedades al convertirse en entradas de otros procesos. Las herramientas pueden ayudar o ser un requisito obligatorio: cada operación admite tipos concretos de catalizador y la ausencia del requerido impide ejecutar el proceso. Todos los requisitos declarados deben satisfacerse, no son alternativas intercambiables. Aquí «catalizador» incluye herramientas que se desgastan, una analogía tecnológica distinta de un catalizador químico ideal.

Investigar propone secuencias nuevas, cruces y mutaciones de recetas aprendidas y sustratos disponibles. Puede sustituir materia prima por un producto existente o incorporar otra entrada. Cada persona utiliza su conocimiento y existencias locales; el catálogo mundial no enseña por sí solo. El azar depende de semilla, identidad e intentos personales, sin mover el generador del clima. Las recetas conservan autor, lugar, padres culturales, generación, firma de programa y capacidades. Novedad programática o funcional prevista no equivale a utilidad observada.

Un proyecto conserva su secuencia y progreso. Requiere `10 + 3 × entradas + Σ(3 + intensidad × factor)` trabajos, con factor 3 para calentar y 1 para las demás operaciones. Cada trabajo cobra `0.00045 × (1 − 0.2 × habilidadTecnológica − 0.1 × prácticaDeFabricación)` de energía y añade 0.00032 de fatiga; la práctica es el número de éxitos de esa receta dividido por diez, limitado a 1. Es un coste adicional a las necesidades corporales. Cada calentamiento consume `50 × intensidad` cuantos de madera combustible, primero de residuo disponible y después del inventario; esa materia queda contabilizada como combustible gastado no reutilizable.

Una orden explícita de investigar o fabricar que sea incompatible con el tipo del proyecto anterior lo cancela: conserva trabajo y energía pagados y registra un intento fallido sin producir, consumir ni devolver materia. Otras órdenes y urgencias corporales suspenden el proyecto, conservando su progreso. Antes de liquidar las pertenencias de un fallecido también se cancela su proyecto pendiente.

Las demandas repetidas se suman antes del débito. Sin entradas suficientes no aparece producto. Si faltan recursos al completar un trabajo ya iniciado, su coste corporal permanece pagado. Si falla la transformación tras retirar materia, las entradas quedan como residuos y el combustible continúa gastado. Por cada material se exige: **importaciones = productos actuales + residuos transportados + combustible gastado + pérdidas de legados**. Madera y piedra aún sin importar al proceso pertenecen al inventario general; transferirlas entre personas no crea una segunda entrada tecnológica.

Usar una herramienta retira al menos un cuanto y, normalmente, `ceil(demanda × (2 + 8 × (1 − tenacidad)))`, limitado por su masa. La materia retirada pasa al residuo del usuario y la potencia disminuye con la integridad; si no alcanza el desgaste solicitado, el efecto también se reduce. El uso genera un recibo, pero solo un beneficio positivo aplicado después acredita utilidad, una vez. En recolección se mide la extracción adicional frente a la extracción sin herramienta con el mismo recurso y capacidad; en cultivo se mide la preparación adicional realmente obtenida. El coste de desgaste no desaparece si el resultado externo fue nulo. En fabricación, una ayuda se compara con la misma operación sin ella.

Fabricar reproduce una receta conocida con sus costes y entradas actuales. Una orden explícita puede iniciarla aunque el selector autónomo esté en espera o ya exista una herramienta intacta. Aprender una receta posterior no obliga a conocer la fabricación de sus insumos: pueden obtenerse por intercambio. La competencia por persona y receta registra intentos, éxitos, trabajo y beneficio vivido; la prioridad usa esa práctica propia, no la utilidad global conseguida por otros. Las etiquetas describen práctica, sin profesiones fijas que impongan acciones.

Los presupuestos materiales son explícitos: **hasta doce operaciones y cuatro entradas por programa, 4000 cuantos por entrada, dieciséis productos por persona y 256 recibos recientes**. Al completar un producto con inventario lleno, el de menor capacidad se convierte en residuo conservado y queda registrado. La revisión anterior `bf6431b` limitaba la historia a 256 recetas y generación tecnológica 32: al llenarse cesaban las propuestas nuevas, aunque se podían fabricar técnicas conocidas. El catálogo conectado a Store desde `7d8777c` sustituye esos dos frenos por archivo y memoria finita, descritos abajo; las operaciones y recursos siguen acotados.

El observador separa dependencias estructurales, arranque desde entradas externas y flujos realmente ejecutados. Contabiliza entradas, productos, combustible gastado, residuos, desgaste, transferencias internas y pérdidas. Un recibo ausente, una transacción incompleta o una existencia sin causa impiden certificar el intervalo. Los componentes fuertemente conectados (SCC) solo identifican ciclos. El resultado mantiene `boundary: 'not-modeled'` y `autopoiesisEstablished: false`; sus criterios científicos y limitaciones se detallan en [CIENCIA.md](CIENCIA.md).

### Agua contenida y preparación autónoma

**Contrato V6 incluido en la versión para grabación.** El agua líquida de un objeto se conserva aparte del agua que compone su material. Una unidad de agua potable ambiental equivale a **50000 cuantos**; la escala de masa material mantiene **1000 cuantos por unidad**. El contenido añade peso al inventario y al coste de transporte; no modifica composición ni masa inicial del recipiente. Estos números son unidades propias del modelo, sin equivalencia calibrada a litros o kilogramos.

La capacidad depende de masa sólida, contención, cohesión y porosidad, sin consultar nombre, identidad o generación de la receta. Se calcula con enteros: `floor(8 × masaSólida × contención × cohesión × (1 − porosidad))`, después de cuantizar propiedades a millonésimas. La fuga combina porosidad, falta de cohesión y pérdida de integridad, hasta un máximo de 0,1 % del contenido por paso. Se conserva el resto fraccionario para que guardar, recargar o esperar no evite las pérdidas. Reducir capacidad, transformar o destruir un soporte derrama el exceso; transferencia y herencia conservan el contenido del objeto completo. Las fugas y derrames se contabilizan como pérdidas ambientales; no se devuelven automáticamente a una fuente ni al residuo químico.

Llenar exige posesión, fuente local finita, capacidad, espacio de carga y presupuesto corporal. Cada acción admite hasta **250 cuantos**, cobra 0,00045 de energía y añade 0,00032 de fatiga por trabajo de manipulación; no puede repetirse para el mismo actor y paso. El débito de la fuente corresponde exactamente a lo recibido. Ni llenar ni transportar acredita utilidad: solo la hidratación realmente aplicada al beber registra beneficio.

El planificador autónomo considera las propiedades observables de sus propios recipientes después de hidratarse directamente y cuando sus otras necesidades permiten preparar una reserva. Fija una meta según demanda de 180 pasos, retención prevista y capacidad disponible; no inicia otra preparación si ya lleva al menos el 65 % de la reserva deseada. El trabajo dura como máximo dieciséis pasos y guarda objeto, fuente, cantidad inicial, meta y comienzo. Urgencia corporal, una orden incompatible, pérdida del objeto o de la fuente cancelan el plan; no devuelven el trabajo pagado. La bebida local conserva prioridad y el agua transportada cubre un déficit efectivo.

El balance global exige **llenado = contenido actual + consumido + pérdidas ambientales**. Los recibos separan apertura, cierre, fuente, consumo, fuga, derrame, transferencia y transporte; gasto y beneficio acompañan acciones reales. Solo una época completa permite reconstruir los movimientos por actor y objeto. Un hueco de recibos mantiene desconocida la explicación de ese intervalo, aunque el balance agregado sea válido. [EVIDENCIA](EVIDENCIA.md#transporte-de-agua-v6-integrado) conserva controles de costes, continuidad y observación autónoma.

### Inventarios de apertura

**Activo en la revisión privada.** El checkpoint de versión 1 conserva el paso, contador de ejecuciones y motivo de apertura (`initial`, `migration`, `history-gap` o `roster-change`). Captura al final de un paso los inventarios tecnológicos de **todos** los actores actuales, incluidos vacíos y quietos: ID de cada lote, receta, masa y composición, más residuos por material. Son copias independientes y ordenadas. Materias primas generales y comida corporal no se incorporan a esa apertura tecnológica; las materias primas siguen entrando mediante recibos de importación al usarse.

La época observada empieza en el paso siguiente. Solo admite ejecuciones posteriores al contador guardado, con secuencia completa. La frontera debe coincidir por ambos criterios: los recibos retenidos anteriores o iguales al contador no pueden tener un paso posterior al checkpoint, y los posteriores deben tener un paso mayor. Así una apertura no divide un paso ni oculta movimientos dentro del intervalo declarado. El inventario inicial de la primera transacción de cada actor se compara con su apertura capturada; cada cierre debe enlazar con la apertura siguiente y el último con el inventario final observado. Siguen siendo necesarias las transacciones anidadas completas, los recibos de catalizadores requeridos y ambos lados de cada transferencia interna.

Un actor sin transacciones conserva **lotes y residuos exactos** respecto de la apertura: una alteración silenciosa impide verificar su balance. Para actores con transacciones, los recibos existentes agrupan productos por receta y residuos por material; esa continuidad **no acredita la identidad o composición de cada lote durante todo el intervalo**. Conservar lotes exactos en el checkpoint no amplía retrospectivamente el detalle de aquellos recibos.

Si el búfer pierde movimientos de la época, el resultado permanece desconocido. Al terminar el paso completo, después de muertes, herencias y nacimientos, se captura una apertura física nueva para una época futura; no se certifica el intervalo perdido. Un cambio de población también reinicia la época de forma conservadora. En el mismo paso de esa rotación todavía no hay un intervalo completo. Un V5 antiguo sin checkpoint recibe una apertura en su paso de carga, marcada como migración, sin atribuirla al pasado ni reescribir la base de origen. Al recargar un checkpoint existente se conserva y valida su frontera.

El checkpoint viaja dentro del snapshot y su transacción e integridad ya existentes. Capturarlo no modifica recursos, decisiones, identidades ni azar. Este método mejora la evidencia prospectiva; no produce herramientas, conocimientos ni una frontera material por sí mismo.

### Recibos durables

El búfer reciente conserva 256 recibos. El servicio añade una cola íntegra previa al commit y un archivo SQLite de definiciones, estadísticas y ejecuciones. Un origen durable declara hasta qué serial no se conserva historia: migrar un mundo antiguo puede archivar su tramo reciente, pero no reconstruye los recibos ya descartados. La secuencia posterior debe ser completa y coincidir con el estado confirmado. Un hueco dentro de la cobertura declarada es un error; un prefijo expresamente desconocido sigue desconocido.

El guardado confirma definiciones, estadísticas, recibos y snapshot juntos y solo entonces vacía las colas. El máximo de 65536 recibos pendientes exige confirmar antes de continuar cuando se agota; no habilita pérdida silenciosa. Este control de almacenamiento no aporta materia ni modifica las leyes de fabricación. El adaptador de organización todavía no consulta el archivo para recomponer épocas antiguas, por lo que siguen aplicando las aperturas y límites de observación anteriores.

### Catálogo resoluble y memoria técnica

**Activo desde `7d8777c`, conservado en V6.** El motor mantiene un catálogo histórico en SQLite, una caché de hasta **256 definiciones residentes** y memoria local de hasta **32 instrucciones por persona**. Investigación, fabricación, uso y enseñanza consultan referencias archivadas cuando hace falta. La consulta aporta al motor una definición y sus estadísticas, pero no concede instrucciones, práctica ni conocimiento de recursos remotos a ningún habitante. La publicación comenzó con catálogo vacío en un mundo normal nuevo; la adopción de snapshots anteriores válidos mediante Store es una capacidad de compatibilidad comprobada en copia.

El catálogo conserva IDs, firmas, autores y ascendencia cultural fuera de RAM. Llenar la caché ya no impide proponer una receta; tampoco existe el freno histórico de generación 32 en este modo. Identidades y generaciones siguen limitadas por enteros seguros, y permanecen los presupuestos de operaciones, entradas, materia, trabajo, productos, memoria y disco. Un motor independiente que no adopte el catálogo mantiene los límites anteriores. El archivo de planos constructivos es otro sistema y conserva su gramática y presupuesto.

La memoria usa recencia y protege las instrucciones de proyectos en curso. Enseñar o completar un ensayo puede incorporar una instrucción; los usos de una técnica ya conocida actualizan su recencia. Olvidar retira recuerdos docentes asociados y la práctica que ya no tiene soporte en instrucciones, objetos o proyectos. Portar un producto permite usar sus prestaciones físicas sin saber fabricarlo; comprarlo, heredarlo o resolver su ficha no enseña su receta. La selección de sustratos para investigar todavía exige conocer el procedimiento de un producto derivado; experimentar a partir de un objeto desconocido sigue pendiente.

Redescubrir mediante un ensayo pagado un programa que ya existe en el archivo conserva **la misma identidad, firma, autor y ascendencia**. El ensayo produce su propio recibo e incrementa fabricación y aprendizaje del actor; no reasigna autoría ni crea novedad histórica ficticia. Inventar una variante válida y distinta sí puede incorporar otra definición. La novedad funcional sigue siendo una clasificación de seis capacidades cuantizadas; utilidad solo aumenta por efectos realmente obtenidos.

El catálogo mantiene además una cola de hasta **65536 definiciones nuevas o estadísticas modificadas**, independiente de su evicción de la caché. Store verifica el prefijo comprometido, coincidencia de las referencias residentes, estadísticas y acumulados antes de confirmar sus cambios con los recibos del paso. Estadísticas o funciones inventadas sin registros que las respalden, un hueco cubierto o una firma incompatible impiden el commit y la confirmación de órdenes. Solo `COMMIT` permite vaciar ambas colas; un fallo conserva el estado pendiente para reintentar. La continuidad observada en copia y los ensayos de laboratorio se registran por separado en [EVIDENCIA](EVIDENCIA.md).

## Cooperación, cultura y comunidades

Una oportunidad local de cooperación depende de recursos, práctica, confianza y predisposición. Tras acercarse y trabajar, puede transferir una madera o piedra necesaria para una obra o proceso, añadir trabajo a una construcción o caza, intercambiar materias, enseñar una habilidad superior o mostrar una receta conocida que ya fabricó con éxito. El intercambio se decide sobre personas percibidas a siete celdas y se completa a no más de 1.5. Enseñar una receta cuesta al docente 0.003 de energía y 0.002 de fatiga; no se añade otra vez el coste social general de 0.005 y 0.004. Conserva quién enseñó, a quién y cuándo; no transmite productos, episodios ni alelos. `learningEnabled: false` bloquea enseñanza de habilidades y recetas, incluyendo la llamada directa al transmisor.

Un producto puede intercambiarse por una unidad real de madera o piedra si resuelve una falta de capacidad para recolectar/cultivar, un insumo de un procedimiento solicitado o un catalizador obligatorio. El vendedor no entrega un objeto que su propia tarea necesita, el comprador debe tener capacidad de inventario y el pago no puede aumentar la carencia de sus materias reservadas. El lote conserva identidad, masa y propiedades; dos recibos vinculados registran salida y entrada. Comprar no enseña su receta. Una ayuda de materia prima responde a la demanda del proyecto propio del receptor y no adelanta trabajo gratis. Estos intercambios físicos continúan con aprendizaje social desactivado; `cooperationEnabled: false` los bloquea.

**Trueque físico de comida (V36).** `src/world/actuar/trueque.ts` ofrece, en los dos sentidos, `food`↔`wood`, `food`↔`stone` y `food`↔`tool`, a lo sumo a `ALCANCE_TRUEQUE` = 2,5 celdas, si `cooperationEnabled` está activo. La pierna la mide `medidaPierna` (`src/world/actuar/recursos.ts`). Un lote de alimento con más de una especie solo es entregable entero, y solo si su masa es ≤ `TOPE_COMIDA_ENTERA_KG` (2,5 kg). Por encima de 2,5 kg no entra en los lotes `food` y la medida devuelve 0 kg: no se separa una especie sin coste. Un lote de una sola especie y más de `RACION_TRUEQUE_COMIDA_KG` (1 kg) puede partirse en esa ración. La materia y el calor del tramo se conservan.

Cada persona tiene tres prácticas adquiridas: compartir, cuidado del entorno y apertura. La primera influye en ofrecer alimento; cuidar el entorno favorece cultivo y reduce el incentivo a cazar la última unidad cuando el hambre no es extrema. Compartir o cooperar con éxito y ciertos resultados de cultivo, recolección y caza ajustan esas prácticas. El contacto positivo aproxima las tres prácticas de ambos participantes, con efecto mayor cuanto más semejantes eran. Apertura interviene en la cooperación entre comunidades y en coordinar turnos. Las prácticas cambian fuera del genoma.

Cada 120 pasos, confianza ganada con contactos a seis celdas, semejanza cultural y un lugar cercano pueden formar una comunidad de al menos tres miembros; caben hasta ocho comunidades. La identidad no se asigna a los fundadores. Un miembro puede dejarla si su cultura se distancia de la media al menos 0.3, la confianza interna media cae por debajo de 0.35 y tiene al menos dos contactos cercanos externos con confianza de 0.3 y distancia cultural menor de 0.2. La lejanía por sí sola no rompe pertenencia.

**Cohesión comunitaria (V36, `v23.comunidades`).** La red vigente es `src/world/comunidades.ts`. Las constantes están en `src/shared/naturaleza.ts`: `RADIO_CONVIVENCIA_CELDAS = 3`, `TAU_VINCULO = 3` días, `THETA_VINCULO = 0,22`, `VINCULO_MINIMO = 0,01` y `MORTALES_COMUNIDAD = 3`. Cada tick, `actualizarLado` hace `v ← v · e^(−1/(τ · 2400))` y, si la otra persona está a ≤ 3 celdas, suma `1 − e^(−1/(τ · 2400))`. Por debajo de 0,01 y sin contacto, el vínculo se borra. Una comunidad es una componente de vínculos mutuos ≥ 0,22 cerrados en tríada —los dos extremos comparten un tercero con vínculo mutuo ≥ θ— con al menos 3 mortales. `src/world/society.ts` conserva aparte `RADIO_CONVIVENCIA = 2` y `TECHO_CONVIVENCIA = 0,5` para `convivir`, que solo corre si `social.vinculoConvivencia > 0`. El mismo `THETA_VINCULO` abre la ayuda a la obra material de quien no comparte comunidad. `soledad` (`src/world/cohesion.ts`) usa el mismo `TAU_VINCULO` para el tiempo sin nadie a la vista. El párrafo anterior sigue cuando el interruptor está apagado.

Los hogares se eligen por calidad observada: agua, alimento, techo y confianza cercana. Esa memoria modifica oportunidades de permanencia y retorno físico. La información lejana pierde vigencia y un lugar agotado deja de justificar arraigo. No se introduce una comunidad inicial para producir un resultado social ni se impide salir por una frontera artificial. La prueba autónoma y el contraste de recursos deben acompañar las pruebas de formación de grupos en escenarios preparados.

Una disputa exige dos personas distintas con comunidad, próximas, con necesidad urgente en ambas, **misma acción de comer, beber o cazar y misma fuente aún disponible pero escasa**. Los umbrales de escasez son hasta 0.06 de alimento, 0.12 de agua o una unidad de fauna. Deben haber pasado 180 pasos desde sus disputas anteriores. La confianza de al menos 0.55 o la apertura media de al menos 0.65 permite acordar un turno: una persona espera doce pasos y deja el acceso a la otra sin aumentar la reserva. Dentro de un grupo, una confianza de al menos 0.25 también evita la disputa sin imponer ese acuerdo.

Si no se dan esas protecciones, el conflicto reduce confianza, aumenta fatiga y tensión y hace que una persona ceda el intento durante treinta pasos. Puede ocurrir dentro de una comunidad o entre comunidades; la diferencia de grupo sola no lo causa. No hay violencia, robo, guerras ni gobiernos. Con la ley candidata `social.memoriaDisputa` (apagada por defecto; ver §Parámetros) cede, o espera el turno, quien menos lo necesita, vuelve a elegir al paso siguiente y recuerda un día la fuente que cedió.

## Gestos, tareas y una única verdad

Seleccionar cualquier habitante permite solicitar desplazamiento, exploración, cosecha de alimento, recolección de materiales, cultivo, construcción, diseño de edificios, investigación de procesos, fabricación, reparación, caza, bebida, cooperación, descanso o retorno al modo autónomo. Las tareas requieren trayecto físico y respetan urgencias corporales; una tarea admite destinos hasta 4096 celdas de distancia. El buscador de caminos examina un entorno local acotado, por lo que no promete resolver cualquier laberinto distante. Los animales se inspeccionan y siguen sin órdenes humanas. Los gestos ambientales requieren tierra percibida por un habitante.

Sembrar, invitar y recordar tienen tres segundos de separación dentro del mundo. Se validan celda, tipo y contexto. Una invitación dura treinta segundos simulados y solo la perciben personas cercanas; hambre, fatiga y necesidad de espacio pueden hacer que la ignoren. El recordatorio dura sesenta segundos y necesita un recuerdo disponible y su lugar.

Un único mundo del servidor recibe las solicitudes de todos sus clientes. Su CPU avanza diez pasos por segundo, valida sesión, formato y frecuencia, asigna paso y orden, aplica el gesto en una copia del estado y guarda antes de confirmar. Repetir un identificador con el mismo contenido devuelve el resultado guardado; reutilizarlo para otra petición se rechaza. Cada navegador recibe normalmente dos proyecciones por segundo y dibuja su propia cámara; no simula otra población ni accede al generador aleatorio o a los hábitos internos completos. El servicio admite hasta doce conexiones WebSocket simultáneas.

Con el mismo estado e iguales entradas, la evolución es reproducible. La exploración combina rumbo individual reproducible y un registro acotado de 192 celdas recientes; elegir otra acción por memoria o aprendizaje no desplaza el azar futuro de la lluvia. Así se mantienen emparejadas las condiciones atmosféricas en los controles causales.

## Estadísticas, versiones y comprobaciones

La versión para grabación usa **reglas/protocolo 6 y SQLite 4** para agua contenida. Su lector valida primero el estado V5, rechaza campos líquidos falsamente etiquetados como V5 y añade contabilidad vacía sin llenar objetos ni fuentes. Esta compatibilidad no cambia la política de mundo nuevo al publicar.

**Política de pruebas durante esta etapa de desarrollo:** por decisión de Steven, cada nueva versión publicada empieza un mundo limpio en el paso cero, con archivos e historias anteriores resguardados y contraseña estable. Es una operación de publicación, aunque reglas o protocolo conserven su número; no es una regla biológica ni una respuesta automática a errores. Reconectar o reiniciar sin cambiar de versión conserva el último estado confirmado. No se restaura un mundo viejo encima del nuevo ni se reinicia el código o Git. Las sesiones anteriores no pasan al mundo nuevo: se ingresa otra vez con la misma contraseña. [README](../README.md#nuevas-versiones-de-pruebas) define el alcance y [EVIDENCIA](EVIDENCIA.md#publicación-con-mundo-nuevo) registra su aplicación anterior a `7d8777c` y la [publicación para grabación](EVIDENCIA.md#publicación-para-grabación) de `03470e3`. Empezar otra ejecución no acredita continuidad, cooperación ni recuperación de la anterior.

El panel «Vida del mundo» separa población, necesidades, acciones y generaciones de los recursos de las regiones activas. Los acumulados registran acciones reales; la serie reciente conserva hasta 96 muestras, una cada 60 pasos. Fauna, agua y biomas no son un censo de todo el territorio procedural ni solo de la cámara. El rendimiento distingue pasos, guardado, proyección y memoria del servidor de cuadros, cachés y dispositivo gráfico de cada navegador; no mide ocupación de GPU.

V6 conserva **SQLite, esquema 4**, con reglas y protocolo 6. El archivo tecnológico amplía persistencia sin reinterpretar las definiciones materiales históricas. Migrar un estado V4 válido lo copia, añade tecnología vacía, inicializa salud y vitalidad y conserva su edad `tick − bornAt`; los acumulados nuevos empiezan en cero. No crea recetas retrospectivas ni rellena recursos. Leer en modo de solo lectura no cambia el esquema. Un origen fuera de cota se rechaza antes de migrar, sin recortar materia. El inicio V5 archivó el V4 inválido y creó un mundo nuevo; la actualización a `bf6431b` conservó ese mismo V5 al pasar de SQLite 3 a 4. La publicación posterior de `7d8777c` archivó aquella ejecución e inició otra sin cambiar el esquema. [EVIDENCIA](EVIDENCIA.md#publicación-para-grabación) distingue estos antecedentes de la versión para grabación.

Las vidas archivadas son inmutables por identidad, con fecha y digest; su lectura aplica el corte temporal del snapshot. Las regiones conservan versiones por clave y paso. Recuperar un estado anterior en una copia separada no puede incorporarle fallecimientos o versiones futuras del archivo. El caché reciente no reemplaza ese historial persistente ni promete disco ilimitado. Los detalles de almacenamiento, validación y recuperación corresponden a [CONSTRUCCION.md](CONSTRUCCION.md); versiones desconocidas o estados corruptos requieren recuperación explícita, sin crear automáticamente otro mundo para ocultar el fallo.

Las pruebas incluyen controles de recursos y costes, necesidades, memoria pertinente e irrelevante, aprendizaje activado o desactivado, herencia y descendencia, cooperación, comunidades, archivo y continuidad. Los resultados ejecutados, sus cifras y límites se registran en [EVIDENCIA.md](EVIDENCIA.md); esta descripción de reglas no sustituye esa evidencia.

Estos resultados acreditan propiedades del modelo. No demuestran conciencia, una teoría general del cuidado ni que la carta tenga ya la identidad de la pareja. La revisión del contenido real y la prueba de experiencia en un teléfono físico siguen formando parte de la entrega pendiente.

## Parámetros del mundo (`src/world/params.ts`, sprint 2026-09-19)

El módulo `src/world/params.ts` introduce la interfaz `WorldParams` para parametrizar de forma desacoplada la biología, genética, demografía, ecología y persistencia de la simulación. La configuración vive en un `WeakMap` asociado a la instancia de cada mundo sin alterar la estructura del objeto `World`, y se inicializa con `DEFAULT_PARAMS`, un objeto congelado cuyos valores reproducían el comportamiento previo bit a bit (desde reglas 10, etapa 1, lo reproduce `HISTORICAL_PARAMS`; `DEFAULT_PARAMS` son los defaults de un mundo nuevo, ver «Reglas 10» al principio). La función `parseParams` procesa diccionarios, cadenas clave-valor o cadenas JSON, validando estrictamente cada parámetro contra los intervalos definidos en `PARAM_RANGES` y lanzando una excepción con un mensaje claro si alguna clave no existe o si el valor numérico queda fuera de rango.

**Los params viajan en la instantánea (R8, 2026-09-19).** Como viven en un `WeakMap` por instancia, un mundo reconstruido desde JSON los perdía: `load()` devolvía un mundo medido con `DEFAULT_PARAMS` aunque se hubiera guardado con otros, y la misma `assertWorld` que aprueba el mundo vivo podía rechazar su archivo. `encodeSnapshot` escribe ahora un campo versionado (`paramsEncoding: 'params-v1'`, `params`) junto a la instantánea —fuera del objeto `World`, que sigue sin llevarlos— y `load()` los restaura con `setParams` **antes** de la validación. Dos consecuencias explícitas: (a) **con los defaults no se escribe nada**, así que la instantánea de un mundo por defecto es bit a bit la de antes de esta ley, y toda instantánea sin campo —cualquiera anterior a R8— se lee con los params históricos (desde reglas 10, `HISTORICAL_PARAMS` con `limites.aplicacion=historicos`; ver «Reglas 10»); (b) un campo presente se valida contra `PARAM_RANGES` como cualquier entrada: un dígeste recalculado no legitima un parámetro imposible (`Invalid snapshot parameters`).

**Precedencia (R6, 2026-09-19).** De menor a mayor autoridad: `DEFAULT_PARAMS` → params de la instantánea → configuración explícita del despliegue (`CARTA_PARAMS` y la cadencia de producción). `createApp` acepta `params` y se los pasa a `createWorld` al generar un **mundo nuevo** —antes `main.ts` los fijaba DESPUÉS de que `createApp` hubiera generado el terreno, así que `agua.cuencas` no llegaba a tiempo a la generación—; un **mundo cargado** conserva los de su instantánea y el despliegue se aplica **encima, clave a clave**: `parseParams(input, base)` clona `base` en vez de los defaults, y `deploymentParams(base)` (`src/server/deployment-params.ts`) es la receta única que usan producción y las pruebas.

El escalón intermedio tiene que ser alcanzable de verdad. En la primera versión de esta ley `main.ts` hacía `setParams(app.world, parseParams(cadena))` y `parseParams` devuelve siempre un `WorldParams` **completo** (clon de los defaults con los overrides encima), de modo que la línea reemplazaba el objeto entero y borraba los params de la instantánea en el único camino de despliegue real: un mundo generado con `agua.cuencas=1` se recargaba, se medía y se volvía a guardar con 0,4 sin decir nada, simulando un régimen distinto del que lo generó (ronda de corrección R2). Hoy sobrevive toda clave que el despliegue no nombre; reproducción en el worktree con la receta literal de `main.ts` y sin `CARTA_PARAMS`: guardado `agua.cuencas=1, poblacion.maxima=50` → antes `0,4 / 40`, ahora `1 / 50`, con `persistencia.cadaTicks=20` impuesto por el despliegue en ambos casos. **El mundo público no cambia con esto:** su instantánea es anterior a R8 y no declara params, así que su base es `DEFAULT_PARAMS` y el resultado es bit a bit el de siempre.

La refutación está en `tests/params-instantanea.test.ts`: un mundo generado con `agua.cuencas=1` tiene el agua potable de ese régimen (no la del default), un mundo guardado con `agua.cuencas=0.8,poblacion.maxima=50` los conserva al recargar con el mismo dígeste, la receta del despliegue conserva del mundo cargado toda clave que no nombra mientras impone la cadencia, y la instantánea sin campo vuelve a los params históricos (`HISTORICAL_PARAMS`, que hasta reglas 10 coincidían con `DEFAULT_PARAMS`).

**T102, configuración tipada (2026-09-22).** `PARAM_DESCRIPTORS` declara el tipo de cada hoja;
`PARAM_RANGES` conserva sus tuplas numéricas para los consumidores existentes. Se aceptan
booleanos `true`/`false`, enums y arrays JSON además de números. Por ejemplo:
`motor.hilos=8,motor.gpu=[1,0],motor.orden=inverso,motor.clonPorPaso=false`.
Las comas dentro de JSON pertenecen al valor: en el laboratorio
`--param 'motor.hilos=1,8' 'motor.gpu=[],[0],[0,1]'` crea seis combinaciones.
Los arrays conservan su orden, se copian y se congelan; tipos incorrectos, valores no finitos,
claves desconocidas y elementos duplicados en las listas se rechazan.

| Opción (`motor.*`, red, límites, tecnología opt-in) | Default | Valores aceptados y estado actual (2026-11-19) |
|---|---|---|
| `motor.clonPorPaso` | `true` | booleano; `true` reserva por clon en pasos con gestos (PERF3), `false` usa `puntoDeRestauracion` |
| `motor.hilos` | `1` | entero de 1 a 512; con `> 1` activa `StaticWorkerPool` determinista para las dos pasadas de ecología (T115/T120) |
| `motor.soaTerreno` | `false` | booleano; activa `TileStore` SoA con máscara de presencia para el kernel (T112) |
| `motor.particionarPersonas` | `false` | booleano; con `true`, `precomputePersonasParallel` reparte el BFS antes de la confirmación, que sigue en serie. El Bloque E.1 no está adoptado. Default apagado (`RULES_VERSION = 12`) |
| `motor.gpu` | `[]` | índices enteros seguros no negativos, únicos, sin consultar el hardware; con `COMPUTE_NVRTC` activa `ResidentGpuBridge` FP64 `--fmad=false` (T121–T125) |
| `motor.orden` | `natural` | `natural`, `inverso`, `adversarial`; sólo altera el orden físico del despacho de regiones para pruebas de determinismo (T117), jamás las leyes |
| `motor.depuracion` | `false` | booleano (T148); entonces activaba la guardia de solo lectura `withReadOnlyDecisionGuard` (`src/world/paralelo/guardia.ts`; ese fichero no está). Sigue en `src/world/params.ts` y lo leen `src/world/motor/coordinador.ts` y `src/world/decision/percepcion.ts`. Diagnóstico puro, excluido de `digestoCanonico` |
| `persistencia.paginasSucias`, `red.deltas` | `false` | booleanos; `red.deltas` activa `state-delta`/`ack`/`resync` (T135/T137, opt-in) |
| `limites.teselasActivas`, `limites.chunks` | `65536`, `256` | enteros de 1 a `Number.MAX_SAFE_INTEGER` (T100: el anfitrión deriva su perfil en servidor/lab; `RAW_HISTORICAL` cubre instantáneas sin perfil) |
| `limites.comunidades`, `limites.fauna` | `8`, `393216` | enteros de 1 a `Number.MAX_SAFE_INTEGER` (T100) |
| `limites.aplicacion` | `parametros` | `historicos` (admisión legacy para instantáneas sin perfil de límites) o `parametros` (T100) |
| `social.maxComunidades` | `8` | entero de 1 a `Number.MAX_SAFE_INTEGER`; tope de FUNDACIÓN de comunidades (conducta), separado de la admisión `limites.comunidades` (2026-09-22) |
| `tecnologia.dosisCuanto` | `0` | entero `[0, 1000]`; **opt-in Fase B (no adoptado en defaults)** — cuantización entera de dosis propuestas de `residue`/`product` en `localInputs` (`0` = histórico; candidato probado `250`) |
| `tecnologia.mejoraLocal` | `0` | real `[0, 1]`; **opt-in Fase B (no adoptado en defaults)** — puerta local de novedad o mejora/dominancia Pareto por trabajo en `finishProject`, conservando redescubrimiento pagado (`0` = histórico; candidato probado `0,05`) |
| `tecnologia.enfriamiento` | `45` | entero `[1, 2400]`; **opt-in Fase B (no adoptado en defaults)** — ticks mínimos entre intentos autónomos en `technologyOpportunity` (`45` = histórico; candidato probado `300`) |
| `tecnologia.evitarNoOp` | `false` | booleano; **opt-in Fase B (no adoptado en defaults)** — evita mutaciones no-op obvias en `proposeTechnologyProgram` (`false` = histórico; candidato probado `true`) |

### Histórico del gobernador y la política `techo` (2026-09-22)

V23 retiró ambas políticas del gobernador y conserva el tiempo del paso como telemetría.

El mundo público V7 se extinguió al día 21 con solo S e I vivos: siete nacimientos y veintiún
fallecidos, dieciocho por senescencia. La causa material no fue biológica: la política `apagar`
del gobernador (ruling R17, 2026-09-19) apagó `reproductionEnabled` desde el paso 16 300 porque el
p95 del paso completo —clon del mundo envejecido (20–47 ms) más simulación y guardado— superó los
50 ms, y una población de veintidós habitantes no puede bajar ese coste muriendo. Con cero
nacimientos durante quince días, la senescencia (edad máxima 10,5–14,7 días) vació el mundo. En el
laboratorio, sin gobernador, la misma semilla llega a 25 días con 137–144 vecinos y generaciones 2–10.

La política `techo` conserva el presupuesto y la histéresis de R17 y cambia qué se frena: por
encima del presupuesto se fija un **techo = población del frenazo** y sólo se permiten nacimientos
mientras la población esté **por debajo** del techo (reponer, no crecer); una muerte no baja el techo.
Si el rojo es grave (p95 > 2× presupuesto: el servidor ya no sostiene 10 Hz) y persiste, el techo baja una
unidad por día simulado (2 400 pasos): la población decrece por muertes no repuestas, jamás por muertes provocadas. Por debajo del
70 % del presupuesto el techo se retira. `decidirConTecho` era una función pura (`src/server/governor.ts`; en este árbol no están ese fichero ni la función). El gobernador legado que el digesto aún hashea vive en `src/world/digesto.ts` (`GOBERNADOR_DIGESTO_HISTORICO`) y se separa al leer en `src/server/snapshot.ts`.
el estado del techo vive en el proceso del servidor, no en el mundo ni en su digesto. El último frenazo
se publica en `performance.gobernador.techoObservado` (p95, población, teselas activas, teselas por
habitante, paso y motivo legible) y no se borra al volver a verde. `gobernador.politica=apagar`
reproduce exactamente el gobernador anterior; la orden humana (`manual`) sigue mandando sobre ambas.
Refutación de entonces en `tests/gobernador.test.ts` (no está en este árbol): bajo carga sostenida el mundo no crece; una muerte real por
deshidratación se repone aunque siga en rojo; con `apagar` la misma muerte no se repone.

### Motor: reserva del paso (`motor.clonPorPaso`, 2026-09-23)

`stepOnce` necesita poder deshacer un paso que falla. Con `motor.clonPorPaso=true` (default y producción)
simula sobre `cloneWorld` y el mundo vigente no se toca hasta que el guardado confirma (desde PERF3, solo
en los pasos con gestos: ver el final de este apartado); con `false`
(T104) toma un `puntoDeRestauracion`, simula sobre el mundo vigente y, si el paso lanza, `restaurar()`.
En septiembre de 2026 esa reserva ya costaba tanto como el paso con pocos habitantes y el p95 superaba los 50 ms del antiguo gobernador. **Se midió si el punto la abarata. No la abarata, y
producción sigue con el clon.**

Medida (`scripts/perf/reserva-paso.ts`): CPU propia del proceso (`process.cpuUsage`), dos copias de cada
base avanzando a la par con la receta de producción en bloques alternados de 10 pasos (600 pasos) y, sobre
el mundo resultante, 30 rondas alternadas de cada operación con el montón recogido antes de cada una.
Mediana en ms de CPU. «Sin identidad» es el punto de T104 tal como estaba; «con identidad» es el corregido
(ver abajo). Cada columna de punto se midió en el mismo proceso que su `cloneWorld`, a la vez que la otra.

| Mundo | Hab. | Teselas | `cloneWorld` | Punto sin identidad | Punto con identidad | Solo teselas | CPU por paso, clon → punto |
|---|---|---|---|---|---|---|---|
| semilla 3, día 3 | 34 | 8 192 | 40,9 / 44,8 | 31,2 (1,31×) | 40,9 (1,09×) | 25–29 | 102,6 → 103,8 |
| semilla 51926, día 6 | 58 | 27 136 | 146,1 / 142,0 | 133,2 (1,10×) | 146,2 (0,97×) | 76–77 | 229,6 → 240,7 |
| semilla 3, día 9 | 132 | 20 224 | 158,3 / 127,0 | 140,8 (1,12×) | 133,9 (0,95×) | 61–75 | 218,0 → 226,4 |
| semilla 3, día 12,25 | 230 | 35 584 | 238,7 / 216,1 | 215,1 (1,11×) | 216,3 (1,00×) | 124–133 | 405,3 → 431,3 |

La primera cifra de `cloneWorld` acompaña al punto sin identidad y la segunda al punto con identidad; entre
paréntesis, `cloneWorld` ÷ punto. La última columna es la media de reserva + `stepWorld` + guardado del punto
con identidad; con el punto sin identidad el paso completo bajaba sólo un 3–8 %. Restaurar cuesta 0,10–0,13 ms
y sólo se paga cuando el paso falla. Torre con carga 70–80, `nice 10`.

**Por qué no hay ganancia.** Los dos caminos copian el mundo entero. Las teselas son el 47–65 % de la reserva
y el punto las copia a propósito (el paso trabaja sobre teselas recién construidas; ver el comentario de
`puntoDeRestauracion`). El resto del estado también hay que copiarlo en profundidad, y su única ventaja era
copiarlo **sin identidad**, que es incorrecto. Entre guardados un mismo objeto vive en el estado y en la cola
que el Store confirmará: `technology.history` y `technology.journal.pending`, `technology.recipes` y
`technology.catalogue.pending`, `events` y `chronicleJournal.pending`. Las leyes escriben por un solo camino
contando con que el otro lo ve: `recordTechnologyBenefit` escribe en la ejecución pendiente y
`updateTechnologyRecipeStats` en la receta pendiente. Tras deshacer, esos pares eran dos objetos (38 en la
prueba (12) de `tests/restauracion-paso.test.ts`). Con las leyes de hoy no llegó a verse: el beneficio se
anota en el mismo paso que el uso y `cacheRecipe` vuelve a enlazar la receta. En una base de 34 habitantes con
tres restauraciones en 400 pasos, el mundo y lo durable salieron iguales a los del gemelo con clon. Aun así, el
mundo restaurado no era el de antes del paso. La copia del punto conserva ahora la identidad con un mapa, como
`cloneState`, y con eso cuesta lo mismo que `cloneWorld`.

Corrección de `false`, para quien la retome: con la receta de producción y reglas 10, las semillas 7, 42 y
51926 dan el mismo digesto con los dos motores cada 600 pasos hasta 4 800, en memoria y en disco
(`scripts/perf/trayectoria-punto.ts`). Las pruebas (6)–(12) de `tests/restauracion-paso.test.ts` inyectan
fallos al cerrar cada fase, a mitad de personas y de fauna y al confirmar el guardado, también con la cadencia
100 de producción y en el mundo de 230 habitantes con archivo de recetas. En todos los casos el mundo vuelve
exactamente al de antes del paso y después sigue igual que su gemelo con clon. Un fallo **después** de confirmar el
guardado ya no deshace en memoria un paso que el disco dejó atrás: el punto se descarta en cuanto
`world = draft`.

Para abaratar la reserva de verdad hay que dejar de copiar lo que el paso no toca. El primer blanco son las
teselas: copiarlas sólo cuando un paso las escribe, o que `syncFauna` no las degrade con `delete`, para que el
punto no tenga que reconstruirlas. Otra opción es que el gobernador no cuente la reserva como parte del paso.

**Reserva solo en los pasos con gestos (PERF3, 2026-09-23).** El servidor público (mundo V10, 151 habitantes)
tardaba unos 233 ms de pared por paso, iba a 3 pasos/s en vez de 10 y el gobernador había congelado la
población. La reserva solo sirve para deshacer un paso **y seguir**, y el único fallo del que el servidor se
recupera es `SessionRevoked`: la sesión de un gesto se revoca entre aceptarlo y guardarlo, el paso se deshace
y se reintenta sin ese gesto. Solo puede darse en un paso con gestos, porque `Store.save` solo recibe sesiones
que comprobar de los gestos del lote. Cualquier otro fallo pausa el mundo para siempre (`failed`). Por eso
`motor.clonPorPaso=true` significa ahora **reserva por clon en los pasos con gestos**: un paso con gestos se
simula sobre `cloneWorld` como siempre, y uno sin gestos (casi todos) se simula en el sitio, como el
laboratorio. `motor.clonPorPaso=false` no cambia. No hay clave nueva: `paramsOf` entra en `digestoCanonico` y
una clave nueva cambiaría el digesto de todos los mundos.

*Si un paso sin reserva falla*, el mundo queda a medio paso (o completo pero sin confirmar, si lo que falló
fue el guardado) y se pausa como siempre. Ese mundo no es un estado del mundo, así que nada lo proyecta ni lo
guarda. `avanzar` no pasa de `failed` y el cierre no guarda, como antes. `/api/world` y la vista de un
cliente que llega por WS, o que cambia de cámara, reciben la **última vista proyectada**, marcada en pausa y
con su paso («un paso falló a medias; se muestra el último estado completo que se conserva (paso N)»), sea cual
sea su cámara. Las biografías y recetas responden con error. Los clientes conectados reciben su última vista en
pausa, como siempre. El servicio pasa horas sin visores, así que siempre hay una vista que servir: `createApp`
proyecta una **vista de reserva** con la cámara por defecto al arrancar, y la renueva cada
`VISTA_RESERVA_PASOS` (100) pasos que nadie mira (con visores, la renueva la difusión). Sin ella, la primera
versión respondía 503 para siempre si el fallo llegaba sin que nadie hubiera mirado, y el cliente lo tomaba por
«sin conexión» y reintentaba sin fin, cuando la base servía el mundo en pausa (verificación del 2026-09-23). La
proyección de reserva no puede tumbar el arranque ni pausar un paso confirmado: si su región no se puede leer,
se conserva la anterior y se reintenta a los 100 pasos. Solo si ni la del arranque se pudo proyectar, y nadie
miró antes del fallo, se responde 503 «en pausa». Lo mismo vale ahora para un punto de
restauración que no se pudo restaurar, que antes seguía proyectándose a medias. Se descartó recargar el
último estado durable del Store: sobre la copia pública (3,3 GB) `load()` tardó 140–330 s con el hilo
bloqueado, y el fallo que pausó puede ser del propio disco. Al reiniciar, el mundo retoma de su último
guardado, como tras cualquier pausa. Pruebas en `tests/projection-failure.test.ts` (fallo a mitad del paso y
al guardar, con y sin vista anterior) y `tests/restauracion-paso.test.ts` (`SessionRevoked` con gesto,
con clon y con punto, deshace exacto y sigue como un gemelo que nunca vio el gesto).

*Identidad.* `scripts/perf/paso-servidor.ts` corre `createApp` con reloj real y se copió a un `git archive`
de la base (`0ea1514`). La receta de producción y un presupuesto del gobernador de 5 000 ms (el reloj de
pared no entra en el mundo) dan los mismos `digestoCanonico` que la base:

- Copia del respaldo público de las 10:01 (paso 306 400, 151 habitantes, 22 016 teselas): cada 100 pasos
  hasta 600 y lo durable, sin gestos y con uno cada 50. Las corridas con el planificador real llegan al mismo
  mundo del paso 307 000.
- Semillas 7, 42 y 51926 con 1 200 pasos, sin gestos y con uno cada 50: los 12 cortes, el final y lo
  durable son iguales en las seis corridas.

Además, la prueba (13) compara el nuevo camino con el punto en esas tres semillas, con gestos y cadencia 100.
Las pruebas (5), (9), (10) y (12) siguen comparando `true` con `false`. Comandos en `scripts/lab/README.md`.

*Medida.* Misma copia, 600 pasos por lado y las dos corridas a la vez. La carga de la torre cambió mucho durante
la mañana, así que solo se comparan corridas simultáneas. Las cifras son ms de pared de `stepOnce`, con dos
pares de corridas: carga 70–80 y carga 45–60.

| | Base `0ea1514` | PERF3 |
|---|---|---|
| `stepMs` p50 / p95 | 161,7 / 318,3 · 148,2 / 273,3 | 41,2 / 166,6 · 45,9 / 190,6 |
| `stepMs` media | 199,3 · 180,7 | 82,6 · 88,1 |
| `cloneMs` p50 | 91,3 · 85,3 | 0 · 0 |
| `simulationMs` p50 / p95 | 64,0 / 195,7 · 58,6 / 172,2 | 41,2 / 158,2 · 45,9 / 182,2 |
| `saveMs` media (6 guardados en 600 pasos) | 21,9 · 18,9 | 22,2 · 22,2 |
| CPU por paso, media | 203,0 · 197,8 | 65,7 · 72,7 |
| pasos/s seguidos (`stepOnce` tras `stepOnce`) | 5,0 · 5,5 | 12,1 · 11,3 |

Con el planificador real (`tickMs` 100), 600 pasos y las corridas a la vez:

| Carga | Base | Solo la reserva nueva | PERF3 (reserva y planificador) |
|---|---|---|---|
| 70–80 | 3,4 pasos/s | — | 7,3 pasos/s |
| 20–25 | — | 9,1 pasos/s | 9,2 pasos/s |
| 50–60 | 3,1 pasos/s | 5,0 pasos/s | 5,7 pasos/s |

Simular en el sitio también abarata la simulación: no hay un mundo entero de basura por paso, y los índices
por arreglo (teselas, fauna) sobreviven de un paso al siguiente. El punto (T104) reconstruye las teselas en cada
paso porque `syncFauna` hace `delete tile.species`, y en el sitio esas teselas quedan en modo diccionario. En
3 000 pasos en el sitio sobre la copia pública, la simulación media por bloque de 300 pasos osciló entre 54 y
72 ms, sin tendencia. Reconstruir solo las teselas en cada paso costaba 23 ms p50.

*Planificador.* Tras un paso más largo que `tickMs`, el siguiente se citaba `tickMs` después: con pasos de
~233 ms, 100 ms ociosos por paso. La primera versión de PERF3 lo citaba ya (`setTimeout` 0): con carga, de 5,0
a 5,7 pasos/s. Pero la verificación encontró que así, con pasos seguidos, a la E/S le queda **una sola vuelta
del bucle por paso**, y lo que necesita varias idas y vueltas al threadpool o al poll avanza una por paso: el
gzip de `/api/world` (trozos de 16 KiB), el deflate de cada trozo WS (y el pong, que `ws` encola detrás) y el
cuerpo de un login. Con pasos de 250 ms el gzip pasaba de ~0,1 a 2,6 s y el pong a 3,6 s; con pasos de 1,1 s
el gzip tardaba 12 s, más que el aborto de 10 s del cliente, y la reconexión fallaba.

Ahora, tras un paso que se pasó del intervalo, el siguiente **cede a la E/S en curso** y como mucho `tickMs`
(lo que la base esperaba siempre): mientras haya una solicitud HTTP sin responder del todo, una conexión
aceptada que aún no trajo su solicitud (libuv acepta en una vuelta y lee en la siguiente) o un socket WS con
`bufferedAmount` (que cuenta lo que `ws` aún comprime), mira otra vez cada milisegundo. Sin E/S, el paso va
ya. Nunca hay ráfaga: un paso por callback, y a tiempo la cita compensa la deriva, como antes.

Medido entonces con `scripts/perf/es-servidor.ts` (no está en este árbol, ni `es-sonda.ts` ni `es-cliente.ts`; servidor real, pasos alargados B ms, semilla 42) y las sondas en otro
proceso, con los tres árboles corriendo a la vez. Las latencias son p50:

| | Base `0ea1514` | PERF3 sin ceder | PERF3 |
|---|---|---|---|
| pasos/s, B 250, sin clientes | 2,83 | 3,93 | 3,93 |
| pasos/s, B 250, con sondas | 2,69 | 3,74 | 3,44 |
| B 250, cadena HTTP a 90 ms de RTT: gzip · login | 304 · 270 ms | 2 278 · 203 ms | 252 · 200 ms |
| B 250: pong · intervalo entre `state` | 120 · 1 864 ms | 2 745 · 2 995 ms | 272 · 1 471 ms |
| B 800, cadena HTTP a 90 ms: gzip | 866 ms | 7 181 ms | 774 ms |
| B 800: pong · intervalo entre `state` | 664 · 4 580 ms | 9 522 · 9 772 ms | 634 · 4 192 ms |
| B 1 100 / 2 500: `GET /api/world` del cliente | 970 / 1 831 ms | 5 584 / 9 284 ms | 971 / 1 755 ms |

Una cadena de solicitudes desde la misma máquina (RTT 0) sí va mejor en la base: cabe entera en sus 100 ms
ociosos (gzip 41 ms con B 250), y aquí cada solicitud espera el paso en curso (292 ms). Por el dominio la
siguiente solicitud llega un RTT después y ese hueco ya no la recoge: con 90 ms, PERF3 responde antes que la base.

La segunda verificación encontró un hueco en eso: **lo que llega por WS**. El navegador comprime lo que manda
(acuses, cámara, biografías, gestos) y `ws` solo lo entrega tras inflarlo en el threadpool, en varias idas y
vueltas que nada público deja ver. La primera cita tras un paso largo salta justo detrás de la vuelta del bucle
que recogió lo llegado durante el paso, que puede ser larga (proyectar para `/api/world`, ~37 ms), y el paso
siguiente arrancaba antes de que el inflado volviera: cada acuse esperaba 3–4 pasos (831 ms p50 con pasos de
250 ms, medido en el servidor), y el pong, detrás de él en el receptor, lo mismo. Ahora, con clientes WS, tras
un paso largo se ceden siempre al menos `VUELTAS_CON_CLIENTES_WS` (2) citas de 1 ms, y después lo de antes;
el acuse baja a 44 ms p50. Sin clientes WS nada cambia. Medido igual, los tres árboles a la vez (p50 salvo
donde dice p95):

| | Base `0ea1514` | PERF3 `de213f2` | PERF3 |
|---|---|---|---|
| B 250, RTT 0: pasos/s | 2,66 | 3,38 | 3,34 |
| B 250, RTT 0: pong p50 · p95 | 139 · 202 ms | 199 · 858 ms | 50 · 277 ms |
| B 250, RTT 90: pong p50 · p95 | 119 · 170 ms | 79 · 588 ms | 37 · 53 ms |
| B 250, RTT 90: gzip · login · intervalo entre `state` | 299 · 271 · 1 826 ms | 241 · 197 · 1 406 ms | 205 · 199 · 1 414 ms |
| B 1 100, RTT 0: pong p50 · p95 | 978 · 1 044 ms | 931 · 4 244 ms | 888 · 974 ms |
| B 2 500: `GET /api/world` del cliente · silencio más largo | 1 400 ms · 5,2 s | 1 308 ms · 7,5 s | 1 313 ms · 5,0 s |

**Resultado de PERF3.** El p95 quedó por encima de los 50 ms del gobernador de entonces (63–67 ms con la torre tranquila y
167–191 ms con carga), lo que mantenía el límite de 150 habitantes. Lo fijaban los pasos más caros
de la simulación (`simulationMs` p95 158–182 ms con carga), no la reserva. En la torre el servidor corría con
prioridad idle (ananicy) y sus cifras se parecían a las de la torre cargada; el portátil al que se mudó el
público el 23-09 no está medido con este código.

### Motor: halo de las particiones (`src/world/halo.ts`, T111, 2026-09-23)

Cuando el motor reparta el paso por regiones, cada región tendrá que leer de sus vecinas `HALO_CELDAS = 14`
celdas por eje. `src/world/halo.ts` era el inventario que fijaba ese número (el fichero y `tests/halo-radios.test.ts` no están en este árbol; `mortonCode` vive en `src/world/soa/morton.ts`): cada lectura del paso alrededor de
un punto con su **alcance compuesto** (su radio más el de lo que la función mira alrededor de lo que encontró),
las lecturas globales que se replican con su cota, las lecturas por id, rol o comunidad, los recorridos de
fase y las escrituras de la activación y de la obra. Es una constante y una prueba: no cambia ninguna regla ni
el digesto.

`tests/halo-radios.test.ts` (no está en este árbol) analizaba el fuente de `src/world`. En las fases que se repartirían (decisión de cada
persona, ecología, decisión de la fauna) sigue el grafo de llamadas desde la función raíz de la fase y calcula
sobre él la composición de radios; en cada función alcanzada exige que estén fijadas enteras, por el texto de
una entrada del inventario, todas las lecturas del mundo (colecciones con cualquier receptor, desestructuradas
o entre corchetes, alias, primitivas de consulta, el estado de la fauna, llamadas con sus argumentos, barridos
y sus reasignaciones), y que el resto de campos que se leen del mundo estén declarados como estado global. En
las fases seriales la red es más laxa (cadenas que consultan una colección y primitivas) y sólo fija el
máximo. Falla con una lectura nueva o cambiada, con un umbral o una constante de radio mayor que el halo y con
una composición que lo supere; lo demuestran 34 mutaciones reales del árbol, entre ellas las siete de la
verificación del 2026-09-23. **No** sigue el flujo de datos (si cambia de dónde sale una variable que una
lectura fijada usa como punto, no lo ve) ni comprueba que el radio escrito en cada entrada sea el verdadero:
eso lo contrasta la sonda dinámica del informe de T111, que altera todo lo que está a más de H celdas de quien
decide y compara su decisión: con los parámetros históricos ninguna de 230 decisiones cambió con H ≥ 13, ni
ninguna de 642 decisiones de la fauna con H ≥ 5; con reglas 10 cambian algunas hasta H = 28 por el cortejo.

- **14, no 13.** El 13 de la refutación G2 (hogar a ≤ 7 y personas a ≤ 6 de él) sigue siendo el máximo para
  personas. Las teselas llegan a 14: `evaluateCooperation` mira a quien está a ≤ 7 y, desde esa persona, la
  tesela de su destino (≤ 7 de ella) y las teselas a ≤ 7 para los insumos de una receta. Por colección:
  teselas 14, personas 13, lugares 12, estructuras 11 y animales 7.
- **Lo que el halo no cubre.** Con reglas 10 el cortejo (`poblacion.cortejo` 2, `radioCortejo` 128) lee por id
  a cada persona vinculada y decide sobre las que están a ≤ 128 celdas: la decisión exige un halo de **128**
  (14 con el cortejo apagado, como en los mundos históricos). Los recuerdos de la fauna consultan la máscara
  de presencia hasta 126 celdas; esa máscara no cambia durante el paso y se replica. La búsqueda de ruta de
  `move` lee terreno a 24 celdas, la activación escribe hasta 23 y una orden deja el destino de alguien a
  hasta 4 096; todo eso corre en fases seriales. `world.places` (≤ 2 048), invitaciones, recordatorios y
  planos se replican enteros.
- **Quién decide no lo decide el halo.** Qué animales deciden en un paso sale de dos selecciones sobre toda la
  fauna activa: la ventana rotatoria de `MAX_ACTIVE_ANIMALS` (8 192) y los `MAX_ANIMAL_DECISIONS_PER_TICK`
  (1 024) más atrasados. Con más atrasados que eso, que un animal decida depende de animales a cualquier
  distancia. Las dos quedan inventariadas como lecturas globales que calcula el coordinador antes de repartir
  la decisión (hoy latentes: los mundos del laboratorio no pasan de ~800 animales). De las personas decide su
  turno (`decisionAt`) y un disparador que lee su propio destino, en la cadena serial. `choose` tampoco es de
  solo lectura: al decidir por un recuerdo de S e I escribe un evento de crónica, y resolver recetas toca el
  LRU del catálogo de tecnología; esas escrituras las tiene que ordenar la confirmación (E.1).
- **Coste.** Con halo 14, una región llena de 256 × 256 lee de sus vecinas el 23,1 % de su área (12,9 % con
  halo 8 y 21,3 % con 13); una de 512 × 512, el 11,2 %. En los mundos de hoy pesa más: a los 5 días (semillas 7,
  42 y 51926, 16–33 habitantes, 10 000–18 000 teselas activas) cada región lee de sus vecinas el 26–50 % de las
  teselas activas con halo 14 (15–27 % con halo 8), y con regiones de 512 igual o más, porque el mundo nace
  en el origen, que es esquina de cuatro regiones de cualquier tamaño. Pasar a 512 cambia la geometría de las
  regiones, no las reglas. Desde la V23 el mundo público es irrepetible; solo un mundo de un hilo, sin tarjeta y con semilla da el mismo resultado en dos corridas (es el modo de las pruebas).
- **Cobertura viva (2026-11-19).** El inventario de `src/world/halo.ts` (el fichero ya no está) incorporaba las primitivas de
  E.0 (`vecinos`/`primerVecino` de `rejilla.ts`, `techoDelArchivo`/`esMiembro` de `indices.ts`),
  el despacho paralelo/GPU del `TileStore` (T112/T115/T120/T122), la máscara global de fauna (T116)
  y el halo obligatorio `±8` del desalojo de páginas frías (T163), verificados entonces por `tests/halo-radios.test.ts` (tampoco está).

### Motor: orden determinista de reducciones y barreras (2026-11-19)

El principio rector de ejecución (Constitución I) exige que el reparto entre hilos, geometrías de
partición o dispositivos GPU decida **quién** calcula, jamás **qué** resultado se produce: Desde la V23 el mundo público es irrepetible; solo un mundo de un hilo, sin tarjeta y con semilla da el mismo resultado en dos corridas (es el modo de las pruebas). Ninguna fórmula del mundo puede leer `availableParallelism()`, `os.cpus()`,
el número de hilos, el tamaño de partición ni el throughput medido de una GPU.

1. **Colas estáticas ordenadas por `regionId` (`src/world/paralelo/particion.ts`).** Las regiones
   disjuntas se ordenan por `compareRegionIds` (orden total determinista) y se reparten en bloques
   contiguos entre los `motor.hilos` trabajadores, sin *work stealing*. `motor.orden` (`natural`,
   `inverso`, `adversarial`) sólo cambia el orden físico de ejecución e introduce retardos reales en
   el backend adversarial, nunca la pertenencia ni la reducción. La reproducibilidad que queda se prueba
   en `tests/v23-reproducible.test.ts` (misma semilla, un hilo, sin GPU: dos corridas → mismo digesto).
2. **Doble buffer, máscara de presencia y barrera única (`src/world/soa/terreno.ts`, `src/world/ecosystem-kernel.ts`).**
   Cada 10 ticks el ecosistema corre dos pasadas separadas —primero `ecology` local y, tras barrera,
   `EcosystemKernel.step`—, nunca fusionadas. Cada celda lee del buffer *front* (con máscara de
   presencia por sello `Uint32` que conserva `-1` en vecinos ausentes de bordes activos) y escribe
   exclusivamente en su ranura del buffer *back*. Al cerrar la barrera, `commitParallel()` intercambia
   la paridad una sola vez; cualquier error o caída de worker/subproceso GPU dispara `abortParallel()`
   antes del swap y deja intacto el frente confirmado. En GPU (`scripts/compute-ecology-resident.cu`,
   `src/world/gpu/puente.ts`), el cómputo es estrictamente FP64 sin contracción FMA (`--fmad=false`),
   el reparto multi-GPU por orden Morton (`src/world/gpu/reparto.ts`; no está en este árbol, `mortonCode` está en `src/world/soa/morton.ts`) nunca entra en el snapshot, y la
   autoprueba al arranque (`src/world/gpu/autoprueba.ts`) desactiva irreversiblemente en la sesión
   cualquier dispositivo que diverja un solo bit.
3. **Uso estricto de `Atomics` (`src/world/paralelo/barrera.ts`, `src/world/soa/terreno.ts`).**
   `Atomics` se limita a señales de control entero (barreras, estado de worker y reserva de entradas
   en la cola de páginas `woodAddedQueue` del protocolo 1, donde el orden de llegada no altera el
   resultado porque `commitParallel` adjunta los accesores pendientes de cada página en el orden fijo
   de los *bindings*). Está **prohibido** usar `Atomics` para acumular valores FP64, resolver desempates
   o asignar identidades, así como realizar sumas en árbol.
4. **Fases seriales y contrato futuro de personas (Bloque E.1).** Clima (`world.rng`), máscara global
   de fauna (`ordenCanonico` + ventana rotatoria en coordinador, T116; `choose` se reparte si `hilos > 1`
   y `due ≥ 384`; `move` sigue en serie), demografía, comunidades, reproducción, crónica, todos los
   acumuladores FP64 (`world.totals`, `demographyDynamics`, `inventionDynamics`, `animalDynamics`,
   `technology.ledger`) y los nueve contadores de identidad permanecen en el hilo principal en orden
   canónico de slot / `id.localeCompare`. Mientras `motor.particionarPersonas` siga en `false` (default
   de reglas 12), las acciones de personas corren secuencialmente en orden de `world.people`; cuando se
   adopte el Bloque E.1 (subiendo `RULES_VERSION` con evidencia propia), la confirmación aplicará
   intentos en orden total por contenido `(celda, slot)`, la migración en `(regiónDestino, slot)`, y
   las identidades por *stable sort* + *prefix-sum* sobre `(tick, fase, regionMorton, actorSlot, secuenciaLocal)`
   con la transacción tecnológica como unidad contigua.

**Activación gradual y compatibilidad de `params-v1`.** En su introducción inicial (T102, 2026-09-22),
las claves `motor.*`, `limites.*` y `red.*` eran opciones reservadas sin
consumidores. Desde entonces se han conectado por etapas detrás de sus defaults conservadores: T100
(límites de admisión derivados del anfitrión en servidor/lab, con `RAW_HISTORICAL` para instantáneas
antiguas sin perfil), T112/T115/T120/T122 (SoA, workers y puente GPU residente para las dos pasadas
de ecología), T135/T137 (`red.deltas` opt-in) y T148 (`motor.depuracion`, fuera del digesto). El rango de un índice GPU en `motor.gpu` no acredita presencia física
del dispositivo: la autoprueba verifica capacidad y paridad real al arrancar y cae a CPU sin `COMPUTE_NVRTC`.
`motor.particionarPersonas` y `tecnologia.*` (Fase B) permanecen desactivados en los defaults (`RULES_VERSION = 12`).

El formato `params-v1` sigue siendo legible: un snapshot anterior completa las claves nuevas
con sus valores históricos (`HISTORICAL_PARAMS` desde reglas 10/11) y conserva sus overrides históricos.
Los defaults siguen sin ocupar un campo en el snapshot; los overrides antiguos incorporan las nuevas
claves al próximo guardado. `digestoCanonico` conserva los parámetros efectivos salvo la bandera de
diagnóstico `motor.depuracion` (T148): añadir configuración física cambia su hash aunque el estado
físico sea igual. El control separado `scripts/verify-params-baseline.ts` (no está en este árbol) comparaba estado completo,
orden, aliases, `undefined` y bits numéricos frente a V7, sin debilitar ese digesto.

Los defaults de esta tabla son los de un mundo NUEVO (`RULES_VERSION = 12`). Cinco claves (marcadas
«reglas 10») y cuatro claves de conflicto legible (marcadas «reglas 11») difieren del valor histórico
con que se completa una instantánea que no nombra la clave (`HISTORICAL_PARAMS`); en todas las demás
filas —incluidas las cuatro claves opt-in `tecnologia.*` de Fase B— default e histórico coinciden.

| Parámetro | Default de un mundo nuevo | Rango | Ley que controla | Tarea |
| :--- | :--- | :--- | :--- | :--- |
| `cuerpo.longevidadBaseDias` | 11 | [4, 60] | Longevidad base para el cálculo de edad máxima | T001 · R3 |
| `cuerpo.longevidadPorResiliencia` | 4 | [0, 20] | Aumento de longevidad por rasgo de resiliencia | T001 |
| `cuerpo.longevidadPorActividad` | 1 | [0, 8] | Reducción de longevidad por actividad acumulada | T001 · R3 |
| `cuerpo.senescenciaInicioFraccion` | 0.75 | [0.25, 0.99] | Fracción de `maximumAge` donde arranca el desgaste y el riesgo de senescencia | T010 · R3 |
| `cuerpo.riesgoSenescenciaDiario` | 0.04 | [0, 1] | Tasa base diaria del hazard de mortalidad por senescencia | T010 |
| `cuerpo.riesgoSenescenciaPendiente` | 10 | [0, 50] | Pendiente Gompertz de aceleración del riesgo de senescencia | T010 |
| `cuerpo.cuidadoReduceRiesgo` | 0.6 | [0, 1] | Fracción de riesgo/desgaste mitigable por salud y vitalidad plenas | T010 |
| `genes.varianzaFundadores` | 0.15 | [0, 1] | Varianza gaussiana del desplazamiento alélico de los fundadores (heterocigosis inicial) | T011 |
| `genes.tasaMutacion` | 1 | [0, 10] | Multiplicador de la tasa de mutación en linajes | T011 |
| `genes.edadFundadoresMinDias`, `genes.edadFundadoresMaxDias` | 2, 2 | [0.5, 30] (min ≤ max) | Condición inicial: edad de cada fundador mortal repartida de forma determinista en `[min, max]` días; 2 y 2 = los 4800 ticks de siempre (cohorte escalonada medida y no adoptada) | Hipótesis cohorte, noche 2026-09-22 |
| `poblacion.maxima` | 1 000 000 | [1, 1 000 000] | El valor por defecto es una barrera anticorrupción y el laboratorio puede fijar un límite inferior. | T012 · R17 |
| `poblacion.intervaloComprobacionTicks` | 120 | [1, 10000] | Intervalo de ticks entre comprobaciones de reproducción | T001 |
| `poblacion.nacimientosPorComprobacion` | 2 | [0, 20] | Nacimientos máximos generados por comprobación | T012 |
| `recursos.capacidadBosque` | 1 | [0, 10] | Capacidad de carga (`K`) de vegetación y comida en bosque | T013 |
| `recursos.capacidadPastizal` | 0.7 | [0, 10] | Capacidad de carga (`K`) de vegetación y comida en pastizal | T013 |
| `recursos.capacidadOtros` | 0.35 | [0, 10] | Capacidad de carga (`K`) de vegetación y comida en otros biomas | T013 |
| `recursos.velocidadRegeneracion` | 1 | [0, 10] | Multiplicador de la tasa base de regeneración ecológica | T013 |
| `recursos.decaimientoFertilidad` | 0.001 | [0, 1] | Tasa de decaimiento proporcional por tick de la fertilidad del suelo | T013 |
| `recursos.decaimientoComida` | 0.0001 | [0, 1] | Tasa de descomposición y pérdida de comida por tick | T013 |
| `persistencia.cadaTicks` | 1 (producción fija 100 vía `deployment-params.ts`, ruling R19; antes 20) | [1, 10000] | Cadencia en ticks para el guardado periódico en disco | T021 |
| `persistencia.ventanaEventosTicks` | 0 (sin poda; producción 24 000 = 10 días vía `PRODUCTION_PARAMS`) | [0, 1000000] | Ventana de retención temporal para la poda de eventos, chunks y recibos de ejecución (los recibos, nunca a menos de un día; ver «Retención del archivo de recibos») | T021 · noche-arch 2026-09-23 |
| `agua.cuencas` | 0.4 | [0.05, 1] | Umbral de ruido de cuenca bajo el cual una tesela conserva su agua potable de origen | T035 |
| `agua.memoria` | 1 (apagada) | [0, 1] | Sed prevista al llegar al último lugar con agua que vio (sed actual − agua que lleva + sed del camino a 6 pasos por celda) por encima de la cual, sin agua a la vista, emprende la vuelta; el recuerdo se renueva al ver o beber agua y se olvida al verlo seco | Noche 2026-09-22 (SED) |
| `conducta.habituacion` | **0,35** (reglas 10; histórico 0) | [0, 2] | Descuento por saciedad en la elección de acción: resta `habituacion · (0,5 + curiosity) · share`, con `share` = fracción vitalicia de esa acción en `activity` | Noche de ciencia 2026-09-22 · reglas 10 |
| `conducta.aptitud` | 0 | [0, 2] | Ventaja comparativa heredable: sin urgencias corporales (sed, hambre y cansancio ≤ 0,5), cada oficio suma `aptitud · (rasgo del oficio − media de los cinco rasgos de la persona)`; comer, beber, descansar, vínculos y provisión para crianza no son oficios | Ley DIV, noche 2026-09-22 |
| `social.disputaNecesidad` | **0,45** (reglas 11; histórico 0,65) | [0.1, 1] | Necesidad (máximo de hambre y sed) que exige `resourceDispute` a los dos implicados | Noche de ciencia 2026-09-22 · reglas 11 |
| `social.disputaEscasez` | **3** (reglas 11; histórico 1) | [0.1, 20] | Multiplicador de los tres umbrales de stock de la disputa (0,06 comida · 0,12 agua · 1 fauna) | Noche de ciencia 2026-09-22 · reglas 11 |
| `social.disputaRadio` | **3** (reglas 11; histórico 2) | [1, 8] | Distancia máxima, en celdas, entre dos personas que compiten por el mismo destino | Noche de ciencia 2026-09-22 · reglas 11 |
| `social.disputaDestino` | 0.5 | [0.1, 8] | Cuánto tienen que coincidir los dos destinos para que haya disputa (0,5 = la misma celda) | Noche de ciencia 2026-09-22 |
| `social.disputaEspera` | 180 | [1, 10000] (entero) | Ticks de calma que guarda cada lado tras una disputa, antes de poder volver a disputar | Noche de ciencia 2026-09-22 |
| `social.ensenanzaRareza` | 0 | [0, 5] | Peso de la rareza al elegir qué receta enseñar: clave `gain + ensenanzaRareza · (1 − conocedores/vivos)` | Noche de ciencia 2026-09-22 |
| `social.confianzaSalida` | 0.35 | [0, 1] | Confianza media con los pares por debajo de la cual se puede dejar una comunidad | Noche de ciencia 2026-09-22 |
| `social.distanciaAlternativa` | 0.2 | [0, 1] | Distancia cultural máxima que puede tener una alternativa para contar como refugio al salir | Noche de ciencia 2026-09-22 |
| `social.vinculoConvivencia` | 0 | [0, 0.01] | Vínculo mutuo que ganan por paso dos personas a ≤ 2 celdas, `vinculoConvivencia · sociabilidad media`, con techo (medido neutro, no adoptado) | Hipótesis cohorte, noche 2026-09-22 |
| `social.radioConvivencia` | 0 (en V14 vía `CARTA_PARAMS`: 12) | [0, 64] | Comunidades vivas: con > 0 la pertenencia sigue a la convivencia. Quien vive a más de este radio (celdas) del centro de su comunidad y tiene ≥ 2 vecinos de confianza de ella funda con ellos una nueva (fisión, con los requisitos de una fundación); quien tiene ≥ 2 vecinos de confianza de otra comunidad, y más que de la suya, pasa a ella; quien no tiene comunidad se une a la de la mayoría de sus vecinos de confianza. 0 = hoy: la pertenencia sólo cambia por `confianzaSalida` | Hipótesis COM, noche 2026-09-22 |
| `social.memoriaDisputa` | **8** (reglas 11; histórico 0) | [0, 32] | Conflicto legible: con > 0, en una disputa o un turno cede quien menos lo necesita (máximo de hambre y sed; empate, el de id mayor) y vuelve a elegir al paso siguiente en vez de quedar treinta pasos inmóvil; quien cede una disputa recuerda un día la fuente (la celda y las que la disputa llama «el mismo destino»), que al elegir dónde comer, beber o cazar le parece este número de celdas más lejos. Sólo reordena fuentes percibidas: si no hay otra, vuelve. 0 = histórico | Hipótesis CONFL, noche 2026-09-22 · reglas 11 |
| `social.hogarTrabajo` | 0 | [0, 1] | Hogar por rendimiento marginal (H-B): reduce la provisión percibida de cada lugar según madera, piedra y fauna a ≤ 4 celdas (0 = histórico) | 2026-09-23 |
| `social.disolucion` | 0 (en V14 vía `CARTA_PARAMS`: 1) | [0, 1] (entero) | COM-D′ (sólo actúa con `radioConvivencia > 0`): 1 exige ≥ 3 mortales en fisión/fundación, disuelve con ≤ 1 mortal (histéresis) y reagrupa miembros en orden fisión → mayoría → disolución → reagrupar → fundación; 0 = histórico | COM-D′, 2026-09-28 |
| `poblacion.exigeComunidad` | **`false`** (reglas 10; histórico `true`) | booleano | Si reproducirse exige pertenecer a una comunidad; con `false` la cría hereda la del progenitor `a`, o ninguna | Noche de ciencia 2026-09-22 · reglas 10 |
| `poblacion.radioPareja` | 3 | [1, 32] | Distancia máxima entre progenitores en `reproduce()`; es también la escala espacial de `pairAffinity` | Noche de ciencia 2026-09-22 |
| `poblacion.radioLugar` | 4 | [1, 64] | Distancia máxima a un lugar compartido para que un nacimiento tenga sitio | Noche de ciencia 2026-09-22 |
| `poblacion.comprobacionContinua` | **`true`** (reglas 10; histórico `false`) | booleano | Muestrea `reproduce()` cada paso en vez de cada `intervaloComprobacionTicks`; el techo por ventana no cambia | Noche de ciencia 2026-09-22 · reglas 10 |
| `poblacion.cortejo` | **2** (reglas 10; histórico 0) | [0, 5] | Peso con que una persona fértil busca a otra fértil, no emparentada y con vínculo mutuo ≥ 0,3 que está fuera de `radioPareja` pero dentro de `radioCortejo` (acción `approach`, puntuación `cortejo · (0,5 + vínculo/2)`); 0 = apagado | Noche 2026-09-22 · reglas 10 |
| `poblacion.radioCortejo` | **128** (reglas 10; histórico 24) | [1, 128] | Alcance del cortejo, en celdas | Noche 2026-09-22 · reglas 10 |
| `tecnologia.dosisCuanto` | 0 (opt-in Fase B, no adoptado) | [0, 1000] (entero) | Cuantización entera de dosis propuestas de `residue`/`product` en `localInputs` (0 = sin cuantizar, histórico; candidato probado 250) | Fase B, 2026-11-18 |
| `tecnologia.mejoraLocal` | 0 (opt-in Fase B, no adoptado) | [0, 1] | Puerta local de novedad o mejora/dominancia Pareto por trabajo en `finishProject`, conservando redescubrimiento pagado (0 = registra todo, histórico; candidato probado 0,05) | Fase B, 2026-11-18 |
| `tecnologia.enfriamiento` | 45 (opt-in Fase B, no adoptado) | [1, 2400] (entero) | Ticks mínimos entre intentos autónomos en `technologyOpportunity`; con `mejoraLocal > 0` o `enfriamiento > 45` deja de saltar `craft` por `attempts % 3 !== 0` y atenúa `research` con inventario lleno (45 = histórico; candidato probado 300) | Fase B, 2026-11-18 |
| `tecnologia.evitarNoOp` | `false` (opt-in Fase B, no adoptado) | booleano | Evita mutaciones localmente no-op obvias (`cool` sin `heat`, `separate` sobre un único `raw` sin `combine`, paso repetido) en `proposeTechnologyProgram` (`false` = histórico; candidato probado `true`) | Fase B, 2026-11-18 |

#### Leyes candidatas (noche de ciencia, 2026-09-22)

`docs/ANALISIS-DINAMICAS-2026-09-21.md` mide tres cierres del mundo vigente: la cooperación es
97 % enseñanza y el refuerzo de `values` traba la elección en la acción que ya ganó; los conflictos
y los turnos están en **0** porque `resourceDispute` exige a la vez necesidad ≥ 0,65 en dos personas,
una fuente casi agotada y contacto a ≤ 2 celdas; y las comunidades se forman el día 1 y no vuelven a
cambiar, porque cada cooperación suma +0,12 de confianza y la media satura por encima del 0,35 que
exigía la salida. Las nueve claves de arriba **no deciden nada**: son las constantes que ya estaban
escritas en `src/world/index.ts` y `src/world/society.ts`, sacadas a la superficie para que el
laboratorio pueda refutarlas. Con sus defaults el mundo es el de `main` **bit a bit**: seed 51926 con
Store adjunto da el mismo digesto físico a 1200 y a 2400 pasos (`b194b09…` y `ee6fb78…`). Lo que sí
cambia es el digesto **completo**, porque `digestoCanonico` incluye los params: declarar configuración
mueve el hash aunque el estado físico sea idéntico, igual que en T102 (`d3e6371…` y `1ab5231…`).

Medido al abrirlas (seed 51926, 2400 pasos, misma réplica): `conducta.habituacion=0,35` sube el índice
de diversidad total de 0,3506 a 0,3985 —la entropía de oficios pasa de 0,2742 a 0,4452 y la distancia
media entre repertorios baja de 0,4271 a 0,3517— y la enseñanza sube de 49 a 82 actos;
`social.disputaNecesidad=0,45, disputaEscasez=3, disputaRadio=3` produce el primer conflicto (1, frente
a 0 con los defaults) sin ningún turno acordado todavía.

**Qué NO es el cerrojo de la disputa (medido, 2026-09-22).** Aflojar además la coincidencia de destino
y la espera (`disputaDestino=1,5, disputaEspera=60`) sobre ese mismo juego deja el mundo **idéntico**:
mismo digesto físico (`5dc8528c…`), 1 conflicto, 0 turnos y 63 cooperaciones en los dos casos. La única
disputa que ocurre ya cumplía «mismo destino» y «180 ticks de calma», así que esas dos condiciones no
eran lo que mantenía el contador en cero; lo que lo mantenía es la conjunción de necesidad, escasez y
proximidad. Ambas quedan parametrizadas igualmente para que el barrido pueda descartarlas con datos.
Refutación en `tests/leyes-candidatas.test.ts`.

#### Ley DIV: ventaja comparativa heredable (`conducta.aptitud`, 2026-09-22)

**Por qué.** SC-003 se queda en 0,3–0,5 y cae con los días; el oficio dominante converge a explorar,
cooperar o investigar. La habituación sube la riqueza de oficios pero hace **generalista** a cada
persona (la distancia media entre repertorios baja de 0,43 a 0,35, arriba): es realimentación
negativa individual. La división del trabajo necesita lo contrario, una diferencia **estable** entre
personas. Los genes la dan: sin urgencias corporales, cada oficio suma `aptitud · (rasgo del oficio −
media de los cinco rasgos de la persona)` (explorar/investigar/inventar ← `curiosity`;
recolectar/cultivar/construir/reparar/fabricar ← `industriousness`; cazar ← `resilience`; compartir ←
`care`; cooperar ← `sociability`). Suma cero por persona: no premia trabajar más, sólo ordena los
oficios de cada cual. Comer, beber, descansar, los vínculos y la provisión para una crianza no son
oficios; explorar la recibe antes de que la lluvia lo convierta en búsqueda de techo.

**Carril (4 semillas × 6 días, params del carril base + la clave; día 6, base → `aptitud=1` →
`aptitud=2`).** SC-003: 7 → 0,445 / 0,535 / 0,542; 42 → 0,248 / 0,484 / 0,442; 51926 → 0,268 /
0,426 / 0,378; 1 → 0,500 / 0,468 / 0,497; media 0,365 / 0,478 / 0,465. Población total 182 / 178 /
137, nacimientos 126 / 120 / 83, muertes 8 / 6 / 10, enseñanzas 1900 / 911 / 412, ayuda en
construcción 380 / 670 / 407. **Con 1 sube la diversidad en 3 de 4 semillas sin coste de
supervivencia; con 2 cuesta un cuarto de la población.** Ninguna semilla llega a 0,6. El coste común
es la enseñanza: el atractor «todos cooperan/investigan» se rompe y, con él, la mitad de los actos de
enseñar. Dos correcciones medidas en el camino: aplicada también cuando la sed aprieta, un oficio
aplazaba la bebida (semilla 42: 4 muertes por sed en 2 días frente a 1); de ahí la guarda `ready`
(sed, hambre y cansancio ≤ 0,5). Descartado en el piloto: el **nicho** (restar lo que ya hacen los
vecinos) baja la distancia entre repertorios: rota a todos en vez de especializarlos. Con el default 0
el mundo es el de antes bit a bit (semilla 51926 a 1200 pasos `d7e173a1…`; semilla 7 con los params
del carril, `47e0d511…`). Refutación en `tests/ley-aptitud.test.ts`.
#### Comunidades vivas: `social.radioConvivencia` (hipótesis COM, noche 2026-09-22)

Hoy la pertenencia es una etiqueta: se fija el día 1 (3–4 comunidades por semilla), la cría hereda la del
progenitor `a` y nadie cambia en 6 días (0 cambios, 0 fisiones, 0 disoluciones en las cuatro semillas del
carril), aunque los miembros acaben viviendo lejos entre sí (distancia media al centro de su comunidad al
día 6: 44 / 98 / 81 / 21 celdas en las semillas 7 / 42 / 51926 / 1). La ley hace que la pertenencia siga a
la **convivencia y la confianza**, con el predicado de «vecino de confianza» que `updateCommunities` ya
usaba para unir y fundar (≤ 6 celdas, confianza ≥ 0,25, prácticas a < 0,3) y un único número nuevo, el radio:

1. **Fisión.** Quien vive a más de `radioConvivencia` celdas del centro de su comunidad y tiene ≥ 2 vecinos de
   confianza de ella funda con ellos una nueva, con los mismos requisitos que una fundación (tres personas,
   un lugar a ≤ 7 celdas y el tope `social.maxComunidades`) y sólo si el grupo de origen conserva a alguien.
2. **Mayoría.** Quien tiene ≥ 2 vecinos de confianza de otra comunidad, y más que de la suya, pasa a ella; quien
   no tiene comunidad (una cría, un recién llegado) se une a la de la mayoría de sus vecinos de confianza (hoy:
   a la del primero que aparece en `world.people`). Se revisa en orden de `world.people`: un par aislado no se
   intercambia. El aislamiento por sí solo no cambia nada.

Nada se crea ni se cobra; cada cambio deja un evento `community` con su causa. Con 0 el mundo es el de antes
bit a bit (`tests/comunidades-vivas.test.ts`, semilla 42, 1200 pasos, defaults y params del carril).

**Medido** (carril de la noche, 4 semillas × 6 días, `radioConvivencia=12`; comunidades con
`scripts/lab/observa-comunidades.ts`, cuyo control reproduce la base byte a byte): las comunidades pasan de
3/4/3/4 constantes a 7/6/8/8 al día 6 (series 3→6→7, 4→3→6, 3→3→5→8, 4→6→7→7→5→8), con 24 fisiones
después del día 1, 214 cambios de comunidad, 10 disoluciones y 9 de las 14 comunidades del día 1 vivas al
día 6; la distancia media al centro baja a 18 / 48 / 61 / 8 celdas. En el resto, sumando las 4 semillas,
población 182 → 185, nacimientos 126 → 130, muertes 8 → 9, enseñanza 1900 → 2384 (sube en 3 de 4),
intercambio 290 → 281, ayuda de obra 380 → 340, conflictos 9 → 0; `diversidadConducta` media 0,365 → 0,397
(+0,17 en la 42, ±0,03 en las otras tres; ninguna llega a 0,6). **Sin el tope de fundación** (brazo con
`maxComunidades=32`) la semilla 51926 se fragmenta: 3→3→5→10→15→18 comunidades, 10 de ≤ 2 miembros y la
serie sin estabilizarse; los restos de una fisión no se disuelven solos (quien queda aislado conserva su
etiqueta). Por eso el tope sigue siendo parte de la ley mientras no exista una regla local de disolución.

#### Conflicto legible: `social.memoriaDisputa` (hipótesis CONFL, noche 2026-09-22)

**Diagnóstico** (`scripts/lab/diagnostico-disputas.ts`). En la base del carril de la ronda 2 (P) los
conflictos existen pero son raros —2 de 8 semillas con alguno al día 6, 3 de 8 al día 12; en las dos con
disputas en los primeros cinco días, 8 de 9 fueron por caza, y la semilla 1 suma 18 el día 9, en plena
sequía— porque `resourceDispute` exige a la vez necesidad ≥ 0,65 en los dos, fuente casi agotada y contacto a
≤ 2 celdas. Abrirlo con las claves de la noche (`disputaNecesidad=0,45`, `disputaEscasez=3`,
`disputaRadio=3`) los hace frecuentes, y la resolución de hoy muestra tres defectos, medidos en 27 disputas
(4 semillas × 5 días sobre P) y en las 74 del brazo D sobre la base de control (semilla 1, 12 días):

1. **Cede quien llega antes a la comprobación** (el primero en `world.people`), no quien menos lo necesita:
   cedió el más necesitado en 12 de 27 y en 33 de 74, es decir, al azar respecto de la necesidad.
2. **Quien cede queda treinta pasos inmóvil** sin poder volver a elegir (`agreedWait`), aunque su sed o su
   hambre pasen de 0,9.
3. **Nada le aparta de la fuente perdida:** 39 de 74 vuelven a la misma celda y, con `disputaEspera=60`, 29 de
   74 encadenan otra disputa en el día. Caso extremo: una persona cedió cinco veces en 600 pasos, con sed de
   hasta 0,94 frente a 0,63 de quien se quedaba el agua, y murió de sed.

**Pero no es eso lo que mataba en el brazo D.** Las 44 muertes de la semilla 1 son una sequía: en la base P
—sin tocar la disputa— la misma semilla pierde 40 personas por sed en el día 9 (8 → 48 acumuladas), y el
brazo tratado 45 ese mismo día (1 → 46); en el brazo D sobre la base de control, con la ley, las 35 muertes
de los días 9–11 caen en 35 celdas distintas de 17 regiones, no junto a las fuentes disputadas. Con la ley
el brazo D de control sigue muriendo igual (38 muertes frente a 42): **las disputas son un síntoma de la
sequía, no su causa**, y ninguna regla de reparto arregla una sequía.

**La ley** (una clave, un número). Con `memoriaDisputa` > 0: (a) en una disputa o un turno cede —o espera—
quien **menos lo necesita** (máximo de hambre y sed; empate, el de id mayor); (b) quien cede **vuelve a
elegir al paso siguiente** en lugar de quedar inmóvil treinta pasos; (c) quien cede una disputa **recuerda un
día la fuente** (la celda y las que la disputa llama «el mismo destino»): al elegir dónde comer, beber o cazar
esa fuente le parece `memoriaDisputa` celdas más lejos. Sólo reordena fuentes percibidas —si no hay otra,
vuelve—; no prohíbe, no revela nada lejano, no crea ni regala recurso; el coste de la disputa (fatiga +0,015,
tensión +0,12, confianza −0,08 en los dos) y la condición de turno (confianza ≥ 0,55 o apertura ≥ 0,65) son
los de siempre. El evento `conflict` conserva `actors[0]` = quien cede y dice quién cedió. Con 0 el mundo es el
de antes bit a bit, también con disputas (`tests/conflicto-legible.test.ts`: semilla 42 con defaults y 51926
con el disparador abierto, 4 conflictos en 2400 pasos). Brazo D de control con la ley: cede el más necesitado
en 1 de 103 (medido con la necesidad del paso anterior), vuelve a la misma celda en 32 de 103 (31 %, frente al
53 %); las cadenas **no** bajan (44 de 103).

**Carril** (ronda 3: base P de la ronda 2 + `social.disputaNecesidad=0,45, disputaEscasez=3, disputaRadio=3,
memoriaDisputa=8`; 8 semillas —7, 42, 51926, 1, 104729, 20260919, 2024, 31337— × 12 días, contra la base P;
cuenta de semillas que mejoran/empeoran y medianas base → tratado; el sistema es caótico y una semilla sola no
dice nada):

| Métrica | Día 6 | Día 12 |
| :--- | :--- | :--- |
| Semillas con conflictos | 2/8 → **8/8** (suma 9 → 133) | 3/8 → **8/8** (suma 28 → 443, mediana 0 → 35,5) |
| Muertes (todas las causas) | 5 mejor / 1 peor; 17 → 12 | 3 mejor / 4 peor / 1 igual; mediana 15 → 14,5; suma 156 → 168 |
| Muertes por sed | 4 / 1; 13 → 9 | 4 / 3; mediana 4 → 3; suma 81 → 86 |
| Nacimientos | 5 / 2; mediana 26,5 → 35,5 | 3 / 3 / 2 iguales; mediana 80,5 → 85; suma 627 → 615 |
| Población | 6 / 2; mediana 42 → 51,5 | 4 / 3; mediana 75 → 81,5; suma 599 → 575 |
| Generaciones vivas | 7 iguales, 1 peor | 5 iguales, 1 / 2 |
| `diversidadConducta` | 7 / 1; mediana 0,225 → 0,318 | 4 / 4; mediana 0,395 → 0,402 |
| Ayuda de obra | 6 / 2; 373 → 618 | **7 / 1**; mediana 172 → 219; suma 1825 → 3309 |
| Enseñanza · intercambio | 5/3 · 4/4 | 3/4 · 4/4 (sumas −2 % · +2 %) |
| `fraccionUsoAjeno` | 6 / 2 | 6 / 2; mediana 0,300 → 0,326 |

**Lectura.** El objetivo de la hipótesis se cumple: hay conflictos en las 8 semillas (en la base, en 3) y
muertes y nacimientos quedan dentro del rango de la base (por semilla, al día 12: muertes +5, +6, −3, +6, −2,
−1, +1, 0; la semilla 1 suma 6 de las 12 muertes de más, todas por sed durante su sequía: en los días 9–12,
64 en el tratado frente a 50 en la base, que antes de la sequía había perdido 8 frente a 1). La diversidad no se mueve al día 12 (sube al día 6 en 7 de 8 y la ventaja se diluye).
Lo único que se mueve de forma consistente es la ayuda de obra (7 de 8 semillas, +81 %), sin mecanismo
identificado todavía: no se afirma causa. **Qué no hace la ley:** no reduce la mortandad de una sequía, no
reduce las cadenas de disputas (quien vuelve a tener menos necesidad vuelve a ceder) y no separa, en este
carril, el efecto del disparador abierto del de la resolución: el contraste de resolución vieja frente a nueva
con el mismo disparador sólo se midió en el diagnóstico (semilla 1 del brazo D, arriba) y allí no cambia las
muertes. Reproducible: `tests/conflicto-legible.test.ts` (seis casos: control bit a bit, cesión de hoy, cesión
del menos necesitado, vuelta sin alternativa, empate por id y olvido al día, turno).

#### El embudo de natalidad (instrumento `scripts/lab/diagnostico-natalidad.ts`, 2026-09-22)

El instrumento cuenta, en cada comprobación de `reproduce()`, cuántos mortales superan cada condición
de la ley. En la **semilla 7** hay ~14 mortales y ~3,7 fértiles de media por comprobación, pero sólo
~4,5 tienen comunidad y **ninguno** encuentra pareja: el mundo se extingue por senescencia sin que
nazca nadie. Las cuatro claves `poblacion.*` de la tabla abren cada condición por separado; con sus
defaults `reproduce()` es la de hoy, y **ninguna levanta el techo de nacimientos** — `comprobacionContinua`
sólo cambia el **muestreo**: en vez de mirar una vez cada `intervaloComprobacionTicks` pasos mira cada
paso, y antes de buscar pareja descuenta los nacimientos de la ventana móvil anterior, de modo que el
calendario máximo sigue siendo `nacimientosPorComprobacion` por ventana (lo cita SC-013). No añade
ningún campo a `World`: la ventana se reconstruye de los `bornAt` existentes.

**Medición (3 días = 7200 pasos, nacimientos acumulados):**

| Configuración | semilla 7 | semilla 42 |
| :--- | ---: | ---: |
| defaults | 0 | 6 |
| `exigeComunidad=false` | 0 | 6 |
| `radioPareja=6` | 0 | 8 |
| `radioLugar=8` | 0 | 6 |
| `comprobacionContinua=true` | 0 | 6 |
| las cuatro, con `radioPareja=6` | 0 | 8 |
| las cuatro, con `radioPareja=20` | 1 | 8 |

**El radio de pareja es el cerrojo, y es mucho mayor de lo que parecía.** Midiendo los 7200 pasos (no
sólo las 60 comprobaciones), el par fértil, no consanguíneo y con vínculo mutuo ≥ 0,3 **más cercano**
de toda la corrida de la semilla 7 está a **18,38 celdas**. Por eso `radioPareja=6` —y también 12— no
abre nada: hace falta 20. Los vínculos existen, pero la gente que se quiere está lejos.

> **Defecto anotado (no corregido aquí).** El evento de fundación de una comunidad se emite con el
> MISMO arreglo que `group.members` (`society.ts`), así que un nacimiento lo extiende retroactivamente.
> Con la comprobación periódica el nacimiento cae siempre en el mismo paso y la extensión viaja con el
> evento antes de archivarse; esa lista extendida es la que guardan las instantáneas de hoy, y copiar el
> arreglo al emitirlo **cambia historias ya escritas** (medido: el digesto de las semillas 51926 y 42 se
> mueve). Con `comprobacionContinua` el nacimiento puede caer 1..119 pasos después, cuando el evento ya
> es durable, y empujar lo reescribiría: `Store.save` aborta con «an immutable event cannot be
> overwritten» (reproducido en la semilla 42, paso 167). `reproduce()` evita el alias **sólo** en ese
> camino, reemplazando el arreglo en vez de empujarlo; el camino por defecto queda intacto. Arreglar el
> alias de raíz es una tarea aparte, porque mueve el digesto.
>
> **Corregido de raíz en reglas 10.** Con `world.version >= 10` el evento `community` lleva su propia
> copia de los miembros fundadores y `reproduce()` siempre reemplaza el arreglo; los mundos V9 (el
> público) siguen con el alias y reproducen su historia byte a byte. Medido en la semilla 51926 a 1200
> pasos: V10 y V9 difieren sólo en `version` y en los actores de un evento de fundación (sin
> `neighbor-9`, que se sumó después por el camino de unión, no por nacimiento). Prueba:
> `tests/rules-v10.test.ts`.

> **Rangos de longevidad (revisión de R3, 2026-09-19).** Los tres rangos marcados «R3» se estrecharon respecto de
> T001 porque los anteriores declaraban legales valores que el motor no podía correr. La ley de T010 exige
> `madurez < inicio de vejez < edad máxima` para CUALQUIER genoma, y esa condición depende del genoma: con
> `longevidadBaseDias=1` rompía el 57 % de 2000 genomas uniformes, con 2 el 16 %, con 3 el 0,5 % y con 4 ninguno
> (`localRandom`, sal «probe-r3»). La rotura no se oía al parsear sino a mitad de corrida, cuando nacía el primer
> cuerpo desafortunado, y salía del camino caliente (`bodilyDamage`, `bodyAndAction`, `projectWorld`): una réplica
> de laboratorio moría tras horas y en el servidor público un `CARTA_PARAMS` así habría matado el bucle de tick.
> Un rango por clave no puede expresarlo todo —`longevidadBaseDias=4` y `longevidadPorActividad=8` son legales por
> separado y juntos dan una edad máxima negativa—, así que `parseParams` y `setParams` llaman además a
> `assertLongevityLaw`, que evalúa la ley en las cuatro esquinas de (resiliencia, actividad) ∈ {0,1}²: las tres
> edades son afines en ese par antes de redondear, así que las cuatro esquinas acotan todo el interior. Cuesta
> 201 ns por llamada (el 0,02 % del presupuesto de 50 ms por paso del gobernador) y se paga al fijar los params,
> no dentro del tick. La guarda de `demographicTraits` sigue en su sitio, degradada a aserción de estado imposible.

#### Memoria del agua (ley candidata SED, 2026-09-22)

Diagnóstico (base de la noche, semilla 42, 6 días): los 3 muertos por sed llevaban 843–1094 pasos con sed
> 0,7 **explorando** (la búsqueda de hoy premia celdas nuevas), a 117–186 celdas de donde bebieron por última
vez y a 130–137 del agua más cercana: la sed no los mata junto al agua, los mata haberse alejado. Recordar
sólo dónde se bebió no basta (el recuerdo se pierde en cuanto esa charca se agota: 3 de 4 muertos sin recuerdo);
volver sólo por la sed actual tampoco (la vuelta empieza demasiado lejos: 8 muertes en la 42). Con la ley, el
recuerdo es la última celda con agua **vista** y la vuelta la dispara la sed **prevista al llegar**, así que la
correa se acorta a medida que crece la sed y quien lleva agua en un recipiente puede alejarse más. Medido
(4 semillas × 6 días, `agua.memoria=0,6`): muertes por sed 6 → 4 (42: 3 → 0), población 182 → 183,
nacimientos 126 → 124; a 8 días 16 → 7 (1: 11 → 5; 42: 4 → 0), población 232 → 240, nacimientos 188 → 185.
Lo que queda: quien ve seco su recuerdo lo olvida y vuelve a la búsqueda al azar, que no encuentra agua a
15–30 celdas en ~1100 pasos (semilla 1: los 3 muertos del día 6 ya no tenían recuerdo). Refutación en
`tests/agua-memoria.test.ts`.

### Leyes nuevas (calibradas 2026-09-19, fallback analítico; barrido T031 pendiente post-evento)

Nota V36 de rutas: `research.md`, `.superpowers/sdd/tasks/progress.md` y `.superpowers/sdd/tasks/T035-report.md` no están en este árbol. `ecology` vive en `src/world/mundo/ecologia.ts` y el barril `src/world/index.ts` la reexporta. `reproduce` está en `src/world/demografia/nacer.ts`. No hay `MAX_POPULATION`; el tope duro es `POPULATION_HARD_LIMIT` = 1 000 000 (`src/shared/life.ts`, reexportado por `src/world/index.ts`). La asignación de agua de cuenca sigue en `src/world/ecosystem.ts`, en la generación de la tesela. La merma de fertilidad sigue en `src/world/ecosystem-kernel.ts`. `assertWorld` está en `src/world/mundo/validar.ts` (reexportado por `index.ts`) y el guardado lo llama desde `src/server/store.ts`. `stepOnce` está en `src/server/app.ts`. Los números de línea de los párrafos siguientes son los del texto de 2026-09-19.

Las cinco leyes descritas a continuación formalizan las dinámicas físicas, biológicas y de persistencia identificadas en la revisión técnica, ya desplegadas en producción con sus defaults calibrados (commit `835f3d5`, 11:19). Cada una responde a una causa confirmada, asume un coste explícito conforme al Principio I de la constitución y cuenta con pruebas automatizadas que delimitan su refutación. Los valores por defecto de la tabla anterior son el **fallback analítico** de `research.md` (retirado; en Git) adoptado por el límite de tiempo del sprint (ruling R14 del ledger `.superpowers/sdd/tasks/progress.md`, que no está en este árbol): el barrido empírico masivo T031 (rejilla de 16 combinaciones × 8 réplicas × 25 días sobre senescencia, más un barrido de entorno en paralelo) todavía no se ejecutó y queda pendiente post-evento junto con T032 (confirmación larga, 16 réplicas × 25 días).

#### Senescencia como riesgo

Se sustituye el corte abrupto `if (state.age >= traits.maximumAge) {…death='senescence'}` (código previo, `demography.ts:23,82`) por un hazard Gompertz determinista implementado en `src/world/demography.ts`. `maximumAge` (línea 28) y `senescenceStart = round(maximumAge · senescenciaInicioFraccion)` (línea 33, default 0,75) delimitan el intervalo donde operan dos dinámicas simultáneas: un desgaste cúbico saturado de la salud (`senescenceDamage`, líneas 58-62, escalado por la constante `SENESCENCE_WEAR_PER_DAY=0,25` y atenuado por `(1 − cuidadoReduceRiesgo · care)`, con `care = clamp(health · (vitality₀+vitality₁)/2)`) y un riesgo de mortalidad (`mortalityRisk`, líneas 65-82) que integra el hazard sobre el intervalo de edad transcurrido: `hazard = riesgoSenescenciaDiario · geneRelief · (maximumAge / (2400 · riesgoSenescenciaPendiente)) · (exp(exponent(a₁)) − exp(exponent(a₀)))`, con `exponent(age) = riesgoSenescenciaPendiente · ((age − maximumAge)/maximumAge − cuidadoReduceRiesgo · care)` y `geneRelief = 1 − resilience · SENESCENCE_GENE_RELIEF` (constante 0,4); la probabilidad de morir en el paso es `1 − exp(−hazard)`, saturada en 1 si el exponente supera 700 (nunca "inmuniza" a una edad no acotada). La tirada (líneas 115-117) usa `localRandom(seed, \`senescence:${personId}:${tick}:${age}\`)`: es pura en `(personId, tick)`, así que las ~9 llamadas de previsión por persona y tick (`index.ts`, `family.ts`) dan siempre el mismo resultado sin aplicar daño hasta el paso real. La causa de muerte se sigue registrando como `senescence`; S e I protegidos no fallecen por esta vía (pisos `PROTECTED_HEALTH_FLOOR=0,05`, `PROTECTED_VITALITY_FLOOR=0,08`). Este cambio corrige la causa C1: con el corte incondicional, no había ninguna muerte hasta el día 7,4 mientras la población subía de 16 a 32, y luego la ola de senescencia extinguía el mundo hacia el día 15 (494 de 496 muertes, el 99,6 %, eran por este decreto — línea base de 14 réplicas × 25 días, ver EVIDENCIA.md). Conforme al Principio I de la constitución, la ley no introduce rescates artificiales: el coste explícito se manifiesta en el desgaste orgánico acumulado y en la inversión constante de energía y alimento requerida para sostener salud y vitalidad y así mitigar el hazard. La ley queda sujeta a refutación en `tests/senescencia.test.ts`, que comprueba que un cuerpo sano con `age = maximumAge` no muera con certeza en un tick, que la mortalidad acumulada a `2× maximumAge` sea superior a 0,95 en cuerpos descuidados e inferior a 0,5 en cuerpos con salud y vitalidad plenas (medido con 2000 semillas), y que el resultado sea estrictamente reproducible ante una misma semilla.

#### Capacidad de carga por bioma y decaimiento de fertilidad

En `src/world/index.ts` (`ecology()`, líneas 203-229, corre cada 10 ticks) y `src/world/ecosystem-kernel.ts` (línea 97), la regeneración ilimitada se reemplaza por un modelo de crecimiento logístico con capacidad de carga espacial `K = recursos.capacidad{Bosque|Pastizal|Otros}` según el bioma del tile (`tile.biome`), ahora diferenciada por defecto (bosque=1, pastizal=0,7, otros=0,35; antes las tres valían 1). El incremento de biomasa responde a `growth = velocidadRegeneracion · light · moisture · 0,007 · headroom`, con `headroom = 1 − vegetation/K` (frena el crecimiento cerca del límite), aplicando la misma contención logística a la comida (`foodHeadroom = 1 − food/K`) junto con una pérdida continua modelada por `decaimientoComida`. La fertilidad del suelo incorpora además una merma explícita `− decaimientoFertilidad · fertility` en `ecosystem-kernel.ts:97` (`tile.fertility = clamp(fertility + life·0,0012 − traffic·0,0007 − cultivation·0,0002 − decaimientoFertilidad·fertility)`). Esto resuelve la causa C6 identificada en `ecosystem-kernel.ts:94` e `index.ts:203`, donde la fertilidad estática en 1,0 y la ausencia de capacidad de carga saturaban de alimento el 100 % de las celdas de tierra, medido a `t=1251`. El coste explícito de esta dinámica es la limitación material: la biomasa extraída por los habitantes ya no se regenera de forma instantánea ni uniforme en todo el mapa, y exige desplazamiento y gasto de energía metabólica para forrajear en un entorno finito. La regla se refuta en `tests/recursos.test.ts`, verificando que los valores `K=1, velocidad=1, decaimientos en 0` reproducen el estado previo bit a bit tras 2 días, y que una celda saturada sin lluvia decaiga. *(Calibrado 2026-09-19, fallback analítico de `research.md`; barrido T031 pendiente post-evento.)*

#### Agua en cuencas

Ley nueva de T035, sin precedente en el código previo, que resuelve la parte de SC-004 sobre regiones sin agua superficial (medida "antes" en 0,0-0,8 % de regiones secas, muy por debajo del umbral ≥30 %, con el agua potable dispersa en casi todos los chunks — `docs/evidencia-2026-09-19/sc004-antes-recursos.md`). `src/world/agua.ts` define `ruidoCuenca(seed, x, y)`, un ruido espacial de baja frecuencia (escala ~24 celdas, mismo método hash entero + `fade` + interpolación bilineal que usa `terrain.ts` para elevación/humedad, determinista) y `enCuenca(seed, x, y, cuencas) = ruidoCuenca(seed, x, y) < cuencas`. En `src/world/ecosystem.ts:61`, la asignación de agua potable de una tesela queda condicionada a ese relieve: `result.drinkingWater = ocean ? 0 : potable > 0 && ruidoCuenca(seed, tile.x, tile.y) >= cuencas ? 0 : potable;` — fuera de la cuenca (ruido ≥ `agua.cuencas`) la tesela pierde su agua potable de origen (manantial, charca o humedal), aunque conserva `moisture` (la lluvia sigue funcionando igual). Con `cuencas=1` el ruido nunca alcanza el umbral y no se filtra nada (control bit a bit); con el default desplegado `agua.cuencas=0,4`, el informe de T035 midió en un fixture de 4 chunks un salto de 0 % a 75 % de regiones sin agua superficial y de 3,92 a 15-16 celdas de distancia media a agua potable, muy por encima de los umbrales ≥30 %/>6 de SC-004 (`.superpowers/sdd/tasks/T035-report.md`). La regla se refuta en `tests/agua.test.ts`: `cuencas=1` reproduce el mundo semilla 4821 idéntico tras 1 día; `cuencas=0,4` da ≥30 % de regiones sin agua superficial y distancia media >6 en un mundo de 4 chunks; el resultado es determinista entre dos mundos idénticos.

#### Elección de pareja y reemplazo

La reproducción en `src/world/index.ts` (`reproduce`, línea 932) abandona la selección posicional del primer habitante del arreglo y adopta una búsqueda basada en afinidad determinista entre candidatos elegibles, considerando proximidad espacial (distancia ≤3), vínculo mutuo existente (`bonds≥0,3` en ambos sentidos) y exclusión de parentesco cercano mediante `closeKin` en `src/world/lineage.ts`, con desempate por `pairTie`. Los nacimientos quedan regulados por el tope paramétrico `poblacion.maxima` (ahora 40, antes fijo en 32) y hasta `poblacion.nacimientosPorComprobacion` nacimientos por comprobación (ahora 2, antes 1) si hay hueco, emitiendo un evento en la crónica con los progenitores y la ubicación. La ley corrige la causa reproductiva detallada en `index.ts:906-931`, donde un nacimiento por comprobación de 120 pasos y la prioridad por orden de inserción concentraban la paternidad y congelaban la mezcla al llegar al tope de 32. Es importante distinguir `poblacion.maxima` (techo funcional de crecimiento, evaluado en `reproduce()`) de `MAX_POPULATION=128` (`src/world/index.ts:31`), el techo estructural duro usado por `assertWorld` (`index.ts:1039,1070`, vía `Math.max(MAX_POPULATION, poblacion.maxima)`) para dimensionar los arreglos válidos de personas y actores de eventos; este segundo techo se corrigió de 32 a 128 en el commit `c331799` del sprint, tras detectarse que el checkpoint tecnológico abortaba la simulación al superar los 32 habitantes. El coste explícito radica en el tiempo y la energía dedicados a la interacción social y la cercanía física necesarias para consolidar afinidad antes de procrear, y en el propio tope paramétrico que sigue impidiendo el crecimiento sin límite. La verificación en `tests/family.test.ts` y `tests/demography.test.ts` refuta la regla si el coeficiente de Gini del número de hijos por progenitor no se mantiene por debajo de 0,5 tras 10 días con 32 habitantes (población fija del escenario de prueba, independiente del default de `poblacion.maxima`), si ocurre incesto directo, o si el resultado deja de ser determinista ante la misma semilla.

#### Persistencia

La rutina de guardado en `src/server/app.ts:189` (`stepOnce`) condiciona la llamada a `store.save` a la presencia de gestos válidos o al cumplimiento de la cadencia `world.tick % persistencia.cadaTicks === 0`; un gesto confirmado siempre fuerza un guardado inmediato en su propio paso. El default de `params.ts` mantiene `cadaTicks=1` (bit a bit igual al comportamiento previo); producción lo sobreescribe a `cadaTicks=20` (2 s a 10 Hz) en `PRODUCTION_PARAMS` (`src/server/deployment-params.ts`), que además admite la variable de entorno `CARTA_PARAMS` para ajustar cualquier parámetro sin tocar código (p. ej. `CARTA_PARAMS='persistencia.ventanaEventosTicks=20000'`). En cada guardado, `src/server/store.ts` ejecuta `assertWorld(world, world.version, this.context)` (línea 658) antes de codificar el snapshot — la escritura exige la misma ley de frontera que la lectura, así que ya no se archiva un estado que `load()` luego rechazaría. Si `persistencia.ventanaEventosTicks > 0` y se cumple el intervalo, `save()` poda eventos con `tick < world.tick − ventana` (conservando un dígeste de continuidad verificable sin releer lo borrado) y, para los chunks archivados, conserva solo la versión vigente de cada clave; el default de `params.ts` sigue en `ventanaEventosTicks=0` (sin poda); producción la abre con 24 000 ticks en `PRODUCTION_PARAMS`, y desde el sprint noche-arch (2026-09-23) la misma ventana poda también el archivo de recibos de ejecución (ver «Retención del archivo de recibos», abajo). Los respaldos forman una **cadena de tres eslabones** (`SNAPSHOT_SLOTS = [0, 1, 2]`, `store.ts`): cada guardado copia el slot 0 al slot 1, y cada `DEEP_CHECKPOINT_EVERY_SAVES=100` guardados confirmados copia además al slot 2, de modo que el eslabón más profundo mide minutos y no el último guardado. Hasta la ronda R2 (2026-09-19) esa profundidad era **inalcanzable**: el slot 2 se escribía y no lo leía nadie. Hoy la recorren los dos caminos, con leyes distintas y deliberadas:

- **En caliente (`load()`)** se salta únicamente el **daño físico** de un eslabón —fila ausente, checksum roto o JSON ilegible—, que es justo para lo que existen las copias. Una instantánea que se lee entera pero **infringe una ley** no se sustituye por un respaldo: taparía un estado inválido en vez de recuperarlo, así que sigue fallando cerrada con su mensaje de siempre (Constitución VI). Además, un respaldo solo entra en caliente si el archivo durable **no guarda nada posterior** (gestos, regiones dormidas, identidades, observaciones técnicas o sucesos de la crónica): si el archivo avanzó, adoptarlo tiraría lo ya vivido y el arranque se niega con `Backup snapshot is behind the durable archive`.
- **En recuperación explícita (`previous()`, `npm run recover:previous -- <dir> [--slot 1|2]`)** se rebobina al primer respaldo **verificable** desde el eslabón pedido (1 por defecto, con caída automática al 2), en una copia NUEVA que poda entradas y hechos posteriores y revoca las sesiones. El comando informa de qué eslabón restauró, y la copia recuperada empieza su propia cadena (no hereda los respaldos del original, que serían posteriores al punto restaurado).

**Un cuerpo no verificado nunca entra en un respaldo (ronda de corrección R2).** La rotación copia el slot 0 tal cual, así que leer la cadena en caliente abrió un agujero nuevo: con el slot 0 físicamente dañado el arranque ya no se negaba, y el primer guardado —cada `cadaTicks=20`, unos 2 s en producción— copiaba ese cuerpo podrido encima del respaldo que acababa de salvar el arranque. Es decir, «fallar cerrado con la red intacta» se convertía en «arrancar solo y borrar la red», con el slot 2 normalmente ausente porque exige cien guardados de la misma ejecución. Hoy `save()` solo rota cuando el cuerpo del slot 0 se lee entero: tras un rescate se salta la copia 0 → 1 (y la 0 → 2), y la rotación se reanuda sola en el guardado siguiente, cuando el slot 0 ya es una instantánea escrita y verificada por el propio proceso. Reproducción del escenario del revisor, antes → después: `slot 1` pasaba a `{}` en el primer guardado; ahora conserva el mundo del respaldo (tick 0) mientras el slot 0 avanza a tick 2, y en el guardado siguiente la cadena vuelve a su forma normal (slot 0 = 3, slot 1 = 2). La otra puerta ya estaba cerrada y sigue cerrada: una conexión que **no** ha cargado no puede guardar sobre un slot 0 ilegible, porque la línea base de la crónica lo rechaza (`baseline snapshot checksum mismatch`).

**Un rescate se cuenta, no se esconde (ronda de corrección R2).** Adoptar un respaldo es un retroceso, y mientras fue silencioso la crónica que Isa lee publicaba «el mundo retoma desde su último momento guardado», que tras un rescate es falso. `load()` devuelve ahora el eslabón adoptado, por qué se saltó cada uno y el momento del eslabón dañado; con eso `app.ts` (a) avisa por consola al operador, (b) declara `respaldo: { slot, retrocesoSegundos }` en `/health` y (c) redacta el suceso de pausa con la verdad: «El último momento guardado no se pudo leer y el mundo retoma desde un respaldo anterior», con la causa diciendo qué eslabón se adoptó y cuánto se perdió. El retroceso se mide en **segundos de servicio**, no en pasos, y es deliberado: el cuerpo que superaba al respaldo es ilegible, así que sus pasos no se pueden saber; cuando ni su fila existe, el suceso lo dice sin número en vez de inventarlo. Sin rescate, el suceso conserva palabra por palabra la frase de siempre. Refutación en `tests/rescate-respaldo.test.ts`.

Advertencia honesta sobre la profundidad: el contador de guardados que gobierna el slot 2 vive **en memoria del proceso** (`store.ts`, `private saves = 0`), no en `metadata`; es deliberado, porque el mismo contador obliga a la revisión completa (`assertWorld`) en el primer guardado de cada proceso. En la práctica eso significa que el respaldo profundo aparece tras cien guardados **de la misma ejecución** (≈200 s de servicio continuo con `cadaTicks=20`) y que un ciclo de reinicios más rápido que eso nunca lo escribe.

El motor SQLite corre con `PRAGMA journal_mode=WAL; PRAGMA synchronous=NORMAL;` (antes `FULL`, cuyo fsync por tick consumía el 48 % del tiempo de paso — hallazgo C3), de modo que un corte de luz arriesga como máximo el último commit (≤`cadaTicks` pasos, ≤2 s en producción), nunca una base corrupta. El bucle del servidor usa un `setTimeout` re-planificado con compensación de deriva (`app.ts:333-336`) en vez de `setInterval`, apoyado en la métrica `runtime.tickHz`. Esta ley resuelve las causas C3/C12 (`app.ts:142-146`, p95 de 131,9 ms por clonado y guardado síncrono en cada paso con 32 habitantes, sobre un presupuesto constitucional de p95 < 50 ms), C5 (`store.ts:598-603`, crecimiento sin poda de ~7 KB/tick, unos 260 MB por hora real) y H2 (`store.save()` aceptaba antes un estado que `load()` rechazaría; reproducido). La refutación corre en `tests/server.test.ts`, `tests/store-*.test.ts` y `tests/chronicle-store.test.ts`: con cadencia 20, un gesto fuerza guardado inmediato; la poda conserva la última versión de cada chunk y los eventos dentro de la ventana; y `load()` bajo escritura concurrente no falla. La cadena de respaldo tiene su propia refutación en `tests/store-persistence.test.ts`: con el slot 0 dañado se adopta el slot 1; con los slots 0 y 1 dañados se llega al slot 2 y `previous()` lo restaura (devolviendo `2`) en una copia que arranca con un único respaldo; si el archivo durable guardó algo posterior al respaldo, el arranque se niega en vez de tirar lo ya vivido; y el guardado que sigue a un rescate deja intacto el respaldo que lo salvó —también el profundo— y reanuda la rotación en cuanto la cadena está sana.

**Retención del archivo de recibos (FR-016, sprint noche-arch 2026-09-23).** `technology_executions` guarda el recibo inmutable de cada ejecución material (investigar, fabricar, usar, reciclar, agua…) y era el 92 % del mundo público: 1 103 MiB de 1 199 con 351 486 recibos a día 66, creciendo con la edad y con la población, y `load()` lo verificaba entero —23–81 s, el 83–89 % de la carga—. El mundo **no lee** esos recibos: el paso resuelve definiciones y estadísticas (`catalogueReader`), la interfaz usa el anillo residente de 256 (`state.history`) y las definiciones, y la crónica no los cita. Por eso retenerlos por ventana no cambia la simulación: `digestoCanonico` es idéntico con y sin la poda (abajo). La ley:

- **Ventana.** Con `persistencia.ventanaEventosTicks` > 0 cada guardado poda los recibos con tick < tick − max(ventana, 2 400): la misma ventana que ya poda sucesos y terreno (en producción 24 000 ticks = 10 días), nunca menos de un día, que es lo que leen detrás de cada guardado las métricas C7 del laboratorio (`durableActivityMetrics`; si un intervalo pedido empieza dentro de lo podado, fallan en voz alta en vez de contar de menos). No es un parámetro nuevo a propósito: `paramsOf` entra en `digestoCanonico`, y una clave nueva cambiaría el digesto de todos los mundos. Con ventana 0 (el default y el laboratorio) no se poda nada.
- **Lo que nunca se poda.** Nada que necesiten las tres instantáneas que quedan tras el guardado (el candidato y lo que la rotación deje en los slots 1 y 2): ni sus recibos confirmados (la cobertura de `load()` en caliente y de `previous()`) ni ninguno desde el primero de su anillo residente, que se compara con el archivo. Cada respaldo se mira —se decodifica una vez por proceso el que no se escribió ni se cargó—, no se supone su edad: con reinicios frecuentes el slot 2 envejece y frena la poda. Se corta siempre en un tick completo (un padre y sus ejecuciones anidadas comparten tick).
- **Poco a poco.** Como mucho `TECHNOLOGY_PRUNE_ROWS_PER_SAVE` = 4 096 recibos por guardado (unas 9 veces lo que crece el mundo público por guardado con 75 habitantes, ≈ 450). El corte es por ticks completos: se elige el último tick que cabe entero en el tope. Un único tick con más recibos que el tope se poda entero y solo en su guardado (no se parte un padre de sus anidadas y la poda no se atasca en él; su coste es el de lo que un paso escribió en un guardado). Un mundo que ya existía se abre con el código nuevo sin intervención y se va podando: en la copia pública (351 486 recibos, 75 habitantes) convergió en 75 guardados (7 500 pasos, 12,5 min de servicio) a ~73 000 recibos retenidos (24 000 ticks × ~3 recibos por tick), con 37–92 ms de poda por guardado mientras migra y 7–16 ms después.
- **Verificable.** El formato V2 comprueba que el tramo está completo, en orden y que cada cuerpo sigue siendo el de su digesto. La cadena pliega cada fila como `sha256(anterior + "\n" + digesto + "\n" + tick)`. La frontera `technology-pruned-v1` (se conserva la clave histórica, pero su valor declara `version: 2`) guarda serie, tick del último podado, total, conteos canónicos de los siete tipos, cabeza del tramo y un sello SHA-256 sobre todos esos campos. Cada guardado escribe además, en la misma transacción que la instantánea, la cabeza V2 (`technology-chain-v1`, también clave histórica) y repite allí el sello de la frontera: cambiar cualquier campo rompe ese enlace además de la cadena de recibos. `load()` verifica el sello, exige que el primer recibo retenido tenga un tick estrictamente posterior a la frontera, que la cabeza V2 sea exactamente la de la instantánea (nunca una atrasada) y que frontera + filas retenidas la cierren: cambiar tick, total o conteos por tipo sin rehacer el sello, borrar, reordenar o reescribir una fila (aunque se recalcule su digesto), adelantar la frontera, retroceder o retirar la cabeza falla cerrado (`tests/technology-retention.test.ts`). Alcance: el sello es un SHA-256 sin clave y vive en la misma base, así que detecta corrupción, escrituras a medias y ediciones incoherentes, no a quien reescribe a propósito frontera, sello y cabeza a la vez (podría igualmente reescribir las instantáneas); impedirlo exigiría una clave fuera de la base, que el servidor no tiene. Un archivo anterior a la retención sin poda puede traer una cabeza V1: se verifica, también atrasada (como prefijo), y el siguiente guardado la actualiza a V2. Una base ya podada con el formato V1 no tiene los datos necesarios para construir el sello ni los conteos por tipo porque las filas desaparecieron; por eso falla cerrada con `legacy prune boundary has no authenticated V2 seal` y exige recuperación explícita desde un respaldo anterior a la poda. No hay bases podadas V1 en producción. `previous()` cierra la cabeza del original sobre lo retenido antes de borrar nada y la copia recuperada empieza con la suya.
- **Lo que no se mueve.** `journal.startsAfter` vive en el mundo (instantánea y digesto) y `technology_origin` es inmutable, así que la frontera va en metadatos del anfitrión, como la de la crónica, y no «mueve el origen lógico del journal» como decía el primer borrador de FR-016. Una ejecución anidada ausente es una referencia conservada si su serie quedó antes del origen **o dentro del prefijo podado** (el archivo pregunta la frontera al anfitrión en cada verificación, nunca la recuerda).
- **Compatibilidad.** Tras la primera poda un binario anterior ya no abre la base (su cobertura empieza en el origen y encuentra el hueco): volver atrás exige un respaldo previo. Los respaldos horarios anteriores a la poda conservan los recibos viejos; nada del código los necesita.

**El sello deja de caer por lo que no es del archivo.** `save()` reutiliza la verificación de la carga mientras el sello de la base (`data_version`, `total_changes()`, esquema) no se mueva. `addSession` y `revoke` escribían por la misma conexión y lo movían: cada inicio de sesión de Isa hacía que el guardado siguiente releyera la instantánea y recorriera el archivo de recibos **dos veces** (línea base y candidato). Ahora las sesiones se escriben en su propia transacción y, si el sello avanzó exactamente lo que cambiaron (sin disparadores, sin otra conexión en medio y sin cambio de esquema), las pruebas avanzan con él; un guardado rechazado por sesión revocada deshace una transacción vacía y tampoco las tira. Cuando el sello sí cae (una escritura ajena, `npm run access`), la línea base se barre una vez y del candidato —que por contrato tiene el mismo intervalo— sólo se compara su anillo. Y la verificación por fila cuesta un tercio: cronología contra la fila vecina de la misma página en lugar de releer y decodificar las dos vecinas de cada fila, origen y frontera una vez por página, anidadas tomadas de la página, expresiones regulares precompiladas (3,11 → 1,00 decodificaciones por fila). Una base nueva usa páginas de 8 KiB (un recibo ronda 2 KB y en una hoja de 4 KiB cabe uno solo); una existente conserva las suyas.

Medido en copias de la copia pública de las 04:00 (tick 158 600, 75 habitantes, 351 486 recibos; torre cargada, carga media 23–75, `nice 10`; evidencia en `docs/evidencia-2026-09-23-retencion/`):

| Medida | Base `715958f` | Esta ley |
|---|---|---|
| `load()` con el archivo entero (351 486 recibos), dos rondas en paralelo | 50,5–92,6 s (48–64 s CPU) | 31,1–40,1 s (29–32 s CPU) |
| `load()` tras la migración (74 941 recibos), mismas rondas | — (la base ya no abre un archivo podado) | 16,6–21,3 s (11,2–12,4 s CPU); con la torre más tranquila, 7,8 s |
| Primer guardado tras cargar | 0,26–0,90 s | 0,63–1,37 s (poda 4 096 recibos y decodifica los slots 1 y 2) |
| Guardado tras un inicio de sesión | 64–145 s (74–123 s CPU) | 0,34–1,07 s |
| Guardados siguientes (cadencia 100), mediana durante / después de migrar | 0,99 / 1,04 s (0,58 / 0,63 s CPU) | 0,77 / 1,09 s (0,63 / 0,62 s CPU) |
| `technology_executions` (dbstat) | 1 103 MiB | 209 MiB |
| Respaldo `VACUUM INTO` / comprimido como `respaldo.sh` | 1 199 / 79,7 MiB | 299 / 31,6 MiB (253 / 30,3 MiB con páginas de 8 KiB) |

El fichero vivo **no encoge** (1 199 MiB en los dos casos): SQLite deja las 230 070 páginas liberadas (899 MiB) en su lista libre y las reutiliza para lo que llega, así que deja de crecer mientras la lista no se agote; un `VACUUM` con el servicio parado (al publicar) lo baja a los ~300 MiB del respaldo. Con la retención convergida la carga ya no la domina el archivo de recibos (1,8 s de 7,8) sino `summarizeDefinitions` (3,7 s: recorre las 19 830 definiciones y 53 948 filas de estadísticas, que no se podan) y la migración del mundo (1,0 s).

Identidad: `digestoCanonico` idéntico en la copia pública avanzada con el régimen de `main.ts` —12 de 12 guardados en 1 200 pasos y 90 de 90 en 9 000 pasos, que incluyen la migración entera— y en las semillas de control 51926 y 7 (leyes candidatas) y 42 (históricas), 4 800 pasos con Store, sin ventana y con ventana 2 400 (la rama podó 2 414, 2 450 y 1 780 recibos respectivamente; la base, ninguno): base `715958f` frente a esta ley, `scripts/perf/identidad-retencion.ts` (no está en este árbol) y `scripts/perf/retencion-publico.ts` (sí está). `scripts/perf/identidad.ts` es el control de la noche-perf2, no el de esta retención.

*Los defaults de la tabla de arriba están calibrados y desplegados en producción desde el 2026-09-19 (commit `835f3d5`), pero como fallback analítico de `research.md` (retirado; en Git): el barrido empírico T031 (rejilla de calibración con réplicas del laboratorio) todavía no se ejecutó por el límite de tiempo del sprint y queda pendiente post-evento junto con T032; sus resultados, si difieren, se registrarán aquí y en EVIDENCIA.md.*
