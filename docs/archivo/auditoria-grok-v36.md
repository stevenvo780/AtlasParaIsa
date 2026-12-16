# Auditoría Grok V36 — consolidación (pasada 6 de 6)

Código auditado: `dbe45d7297d9d320e67081b16517338af758d280` (`dbe45d72`), worktree `grok-caza-bugs-auditoria`. Esta pasada no añade hallazgos: reúne los 19 que las pasadas 1 a 5 reprodujeron contra ese árbol y los deja como pruebas de caracterización en [tests/grok-repro-hallazgos.test.ts](../../tests/grok-repro-hallazgos.test.ts). Cada prueba afirma el comportamiento actual y pasa hoy. El comentario `V37` de cada caso dice qué aserción tiene que dejar de cumplirse cuando el arreglo entre.

Lo publicado no es este commit. [ESTADO](../ESTADO.md) es la fuente: V35 sirve `5ab9819b` sobre el mundo `v35-20261214-1026`, con cinta CNT2, tope de poda de 50 GB y reserva de 4 GiB. El perfil de leyes que ese mundo arrastra (materia, cuerpos, fauna, cohesión, natalidad, comunidades, técnica, obra e intentos) está descrito en la ficha de V24 de ESTADO, línea del perfil de reglas. `red.deltas=true` y `persistencia.cadaTicks=200` siguen en el guardado de ese perfil. Esta pasada no reejecutó los casos contra `5ab9819b`.

[VALIDACION](../VALIDACION.md) trata como invariantes duras los identificadores únicos y un mundo que sigue siendo válido. P1-02, P1-03 y P1-06 hacen fallar `assertWorld` en el corte reunido. La suite vigente no los ejercita: por eso estas pruebas documentan el fallo en verde, en vez de dejar un test rojo.

## Resumen

19 hallazgos. 8 de severidad alta, 9 media, 2 baja.

| ID | Severidad | Subsistema | Hallazgo | Caso |
|---|---|---|---|---|
| P1-01 | alta | reunión | Un plano ya conocido vuelve a `uses` 0 | [P1-01](../../tests/grok-repro-hallazgos.test.ts#L119) |
| P1-02 | alta | reunión | Un susurro oído vuelve a latente y el corte pasa de 32 | [P1-02](../../tests/grok-repro-hallazgos.test.ts#L158) |
| P1-03 | alta | reunión | El recordatorio acorta su plazo y revive la invitación expulsada | [P1-03](../../tests/grok-repro-hallazgos.test.ts#L190) |
| P1-04 | media | reunión | `lastGestureTick` no se funde; dos gestos caben en el mismo tick | [P1-04](../../tests/grok-repro-hallazgos.test.ts#L214) |
| P1-05 | media | reunión | `places` vuelve a la cabecera y el chunk conserva la copia nueva | [P1-05](../../tests/grok-repro-hallazgos.test.ts#L242) |
| P1-06 | alta | reunión / química | `maxTemperatureTier` se suma hasta 3 | [P1-06](../../tests/grok-repro-hallazgos.test.ts#L266) |
| P1-07 | alta | reunión / química | Dos dueños emiten el mismo `F1` y el mismo `L2` | [P1-07](../../tests/grok-repro-hallazgos.test.ts#L295) |
| P2-01 | media | materia | La caza ignora el noveno cadáver, el que tiene la carne | [P2-01](../../tests/grok-repro-hallazgos.test.ts#L339) |
| P2-02 | media | materia | El empedrado solo se desgasta con el último abono del paso | [P2-02](../../tests/grok-repro-hallazgos.test.ts#L382) |
| P3-01 | alta | fauna V23 | Sed ≥ 0,5 cancela el pastoreo aunque el hambre sea mayor | [P3-01](../../tests/grok-repro-hallazgos.test.ts#L451) |
| P3-02 | media | fauna heredada | Sed > 0,42 bebe aunque haya comida (ley apagada) | [P3-02](../../tests/grok-repro-hallazgos.test.ts#L495) |
| P3-03 | media | decisión | Con fatiga 1 y sin cuerpo material la persona no come | [P3-03](../../tests/grok-repro-hallazgos.test.ts#L542) |
| P4-01 | alta | cinta | La siembra de páginas dormidas ignora el tope | [P4-01](../../tests/grok-repro-hallazgos.test.ts#L618) |
| P4-02 | media | cinta | `meta()` no publica los huecos de `lagunas_poda` | [P4-02](../../tests/grok-repro-hallazgos.test.ts#L667) |
| P4-03 | baja | servidor | Un `world.lock` corrupto se informa como otra instancia | [P4-03](../../tests/grok-repro-hallazgos.test.ts#L728) |
| P4-04 | media | servidor | Un chunk archivado con digest malo da por lleno el minimapa | [P4-04](../../tests/grok-repro-hallazgos.test.ts#L757) |
| P5-01 | alta | cliente | Un tick que retrocede no se acusa ni pide resync | [P5-01](../../tests/grok-repro-hallazgos.test.ts#L792) |
| P5-02 | media | cliente | El borde vivo no entrega un fotograma a más de dos pasos | [P5-02](../../tests/grok-repro-hallazgos.test.ts#L883) |
| P5-03 | baja | cliente | El sello Int32 niega el tick 2^31 | [P5-03](../../tests/grok-repro-hallazgos.test.ts#L973) |

## Lo que se miró y no se elevó

Quedó fuera todo lo que se ejecutó y no reprodujo un fallo: `pageOf` con coordenadas fraccionarias, la técnica (ya tiene `fundirTecnologia` y un solo escritor), totales y dinámicas aditivas, `recetasLotes` restaurados desde el coordinador, comunidades copiadas del coordinador, clima y rng fuera de `fundir`, el atajo de esquina de vecinos, el crecimiento SoA, la luz dormida, el redondeo entero de descomponer vida, la madera de cultivo, el trueque al morir, el reparto de calor, la fatiga 0,999 (acaba comiendo), la fatiga 1 sin techo útil (descansa en el sitio y luego come), el agua y el pasto en la misma celda (puede comer), la sed 0,49 (pastorea), los topes de experiencia y de memoria animal, el candado exclusivo sano, el `wal_checkpoint(TRUNCATE)` con un lector en `BEGIN`, los límites de zoom, el `dvrPercent` vacío, el −0 columnar, el cierre de `AudioContext`, `gpu.drop`, el filtro de color de comunidad y `esc()` en las vistas revisadas.

## P1 — Reunión de dueños

`reunir` parte del objeto del coordinador y funde `CAMPOS_FUNDIDOS`. Las listas con `id` conservan el objeto de la cabecera y solo añaden ids nuevos. Las listas sin `id` añaden `slice(base.length)`. Los números suman la diferencia de cada dueño contra la cabecera. `technology` es la excepción (`fundirTecnologia`, máximo de generación y un solo escritor de recetas). Química, planos, lugares, susurros, invitaciones y recordatorios entran por el camino general.

Ubicación común: [reunir.ts](../../src/world/motor/reunir.ts#L26-L34) (`ADITIVOS`, `UNIDAS`, `CAMPOS_FUNDIDOS`), [nuevosDe](../../src/world/motor/reunir.ts#L88-L94), [fundir](../../src/world/motor/reunir.ts#L101-L128), el bucle de [reunir](../../src/world/motor/reunir.ts#L229-L246).

### P1-01 — Un plano conocido pierde sus usos

- **Severidad:** alta.
- **Ubicación:** [observeUse](../../src/world/inventions.ts#L1591-L1597) incrementa `blueprint.uses` en el catálogo del dueño. [fundir](../../src/world/motor/reunir.ts#L111-L118) no mezcla ese objeto: si el id ya está en la cabecera, se descarta. Las estructuras sí se concatenan ([reunir.ts](../../src/world/motor/reunir.ts#L229-L235)), así que `structure.uses` viaja.
- **Mecanismo.** El plano de la cabecera queda con los contadores del instante del corte. El dueño que usó el plano durante la época pierde esos usos. Un plano nuevo entra con el objeto del dueño que lo trae, que en el caso medido es el remoto (usos 0), porque el coordinador que levantó la obra no tiene ese id en su catálogo.
- **Reproducción.** `createWorld(7)`. Cabecera con `blueprint-base` en usos 0. El coordinador suma 4 usos y utilidad 0,4; el remoto suma 3 y utilidad 0,3, y añade `blueprint-obra-9` (usos 0). El coordinador empuja `structure-1` en (17, 13) apuntando a `blueprint-obra-9` y sube `uses` de la estructura a 1. En su catálogo ese plano no existe (`catalogoDelQueUsa === undefined`). Reunido: `blueprint-base` queda en usos 0 y utilidad 0; `blueprint-obra-9` entra en usos 0 y utilidad 0; `structure-1.uses` queda en 1.
- **Impacto.** El catálogo reunido olvida qué planos se usaron. La obra conserva su propio contador y el plano que la justifica aparece virgen. La selección de la siguiente generación lee un historial que la época ya escribió y la reunión borró.
- **Arreglo V37.** Fundir planos por id con `uses = base.uses + Σ (dueño.uses − base.uses)` (suma de deltas; si un dueño no trae el id, su delta es 0; no `Math.max`). `usefulness` es la combinación ponderada del borrador: `α = 0,04`, `Δ_h = dueño_h.uses − base.uses`, `residuo_h = 0,96` multiplicado por sí mismo `Δ_h` veces en f64, `w_h = 1 − residuo_h`, `media_h = (u_h − residuo_h * u0) / w_h`, `media = Σ (w_h * media_h) / Σ w_h`, `residual = Π (1 − w_h)` y `usefulness = clamp(residual * u0 + (1 − residual) * media)`. Un solo escritor conserva su `usefulness`. El plano nuevo entra por `nuevosDe` con el objeto del primer dueño, no con una copia en cero. La estructura y el plano tienen que seguir contando el mismo uso.

### P1-02 — El susurro oído vuelve a latente y el corte supera 32

- **Severidad:** alta.
- **Ubicación:** [MAX_RETAINED_WHISPERS](../../src/world/whispers.ts#L22) es 32. [enqueueWhisper](../../src/world/whispers.ts#L122) desplaza por el frente en [whispers.ts](../../src/world/whispers.ts#L158). El estado oído se escribe en el mismo objeto ([whispers.ts](../../src/world/whispers.ts#L311-L313)). [assertWorld](../../src/world/mundo/validar.ts#L146-L148) rechaza más de 32 con `Estado procedural inválido.`
- **Mecanismo.** La fusión conserva los 32 objetos de la cabecera y añade el id nuevo del coordinador. El objeto oído de la cabecera sigue latente (`heardTick` ausente). El id que el anillo ya expulsó en el heap vivo sigue en la cabecera y resucita.
- **Reproducción.** `createWorld(11)`, anillo lleno con `enqueueWhisper` (32). Se marca `w-0-20` como `heard` con `heardTick` 0. El alta siguiente es `w-0-33` y el heap vivo se queda en 32, sin `w-0-1`. Reunido: 33 susurros, `w-0-20` otra vez `latent` y sin `heardTick`, `w-0-1` presente. `assertWorld` lanza `Estado procedural inválido.` Sin `w-0-1`, pasa.
- **Impacto.** Un corte de época con un susurro oído y el anillo lleno produce un mundo que el cargador rechaza. Si se recorta a mano para que cargue, se pierde quién oyó qué y vuelve un susurro que el mundo ya había olvidado.
- **Arreglo V37.** Fundir susurros por id tomando el estado más avanzado (`heard` / `fulfilled` gana a `latent`) y los ticks del dueño que lo avanzó. Después de unir, aplicar el mismo tope de 32 que `enqueueWhisper`, del más viejo al más nuevo, sin resucitar ids que ningún heap vivo conserva.

### P1-03 — El recordatorio no alarga su plazo y la invitación expulsada revive

- **Severidad:** alta.
- **Ubicación:** [gestos.ts](../../src/world/actuar/gestos.ts#L52-L67): cooldown, `invitations.slice(-8)`, recordatorio `until = tick + 600`, `lastGestureTick`. [validar.ts](../../src/world/mundo/validar.ts#L97) admite como máximo 8 invitaciones y 8 recordatorios (`Estado del mundo inválido o versión de reglas incompatible.`). F0 filtra por `until` y no recorta a 8: [coordinador.ts](../../src/world/motor/coordinador.ts#L727-L730) y [paso.ts](../../src/world/mundo/paso.ts#L155-L156).
- **Mecanismo.** Los recordatorios no tienen `id`. `nuevosDe` usa `slice(base.length)`: si la cabecera ya tiene uno, el recordatorio reescrito del coordinador (plazo 600) se tira y queda el de la cabecera (plazo 100). Las invitaciones sí tienen `id`: la que `slice(-8)` expulsó en el remoto sigue en la cabecera y se suma a las ocho vivas.
- **Reproducción.** `createWorld(13)`, ocho invitaciones `inv-0`…`inv-7` y un recordatorio `sample-accompany` con `until` 100. Gesto `remember` en el coordinador en el tick 0: aceptado, `until` del heap `[600]`. Gesto `invite` `g-invitar` en el remoto: aceptado, ids `inv-1`…`inv-7` y `g-invitar`. Reunido: recordatorios `[100]`; invitaciones `inv-0`…`inv-7` y `g-invitar` (9). `assertWorld` falla. Sin `inv-0`, pasa.
- **Impacto.** El recordatorio que el gesto acaba de alargar caduca con el plazo viejo. La invitación que el gesto ya descartó vuelve, y el mundo reunido no supera la validación.
- **Arreglo V37.** Fundir recordatorios por `memoryId` con el `until` máximo. Fundir invitaciones por id y, al cerrar, quedarse con las 8 más recientes por orden de alta: el `slice(-8)` del gesto, que recorta por orden de inserción (tick de envío). No ordenar por `until`: una invitación recién emitida con vencimiento menor no debe caer delante de una más vieja que vence después.

### P1-04 — `lastGestureTick` no entra en la fusión

- **Severidad:** media.
- **Ubicación:** `lastGestureTick` no está en [CAMPOS_FUNDIDOS](../../src/world/motor/reunir.ts#L33-L34). `reunir` parte de `{...coordinador}` ([reunir.ts](../../src/world/motor/reunir.ts#L223)). [COOLDOWN](../../src/world/mundo/tipos.ts#L51) es 30. [validar.ts](../../src/world/mundo/validar.ts#L90) exige `lastGestureTick` en `[-COOLDOWN, tick]`. El rechazo por cooldown está en [gestos.ts](../../src/world/actuar/gestos.ts#L52) y cada dueño lo aplica sobre su propio tick.
- **Mecanismo.** Dos dueños pueden aceptar un gesto en el mismo tick porque no comparten `lastGestureTick` durante la época. Al reunir, el campo es el del coordinador. Si el coordinador no gesticuló, el corte conserva −30 aunque el remoto sí gesticuló y su invitación entra en la lista fundida.
- **Reproducción.** Tick 80. Coordinador y remoto aceptan `g-coord` y `g-remoto`; ambos quedan con `lastGestureTick` 80; el reunido trae las dos invitaciones y el tick 80 del coordinador. En el caso solo-remoto, el remoto queda en 80, el coordinador quieto sigue en −30, el reunido queda en −30 y aun así incluye `g-solo-remoto`.
- **Impacto.** El cooldown no es global entre dueños: en un mismo tick entran dos gestos. Si solo gesticula un dueño que no es el coordinador, el corte publica la invitación con un `lastGestureTick` que dice que nadie gesticuló, y el siguiente gesto no espera el cooldown.
- **Arreglo V37.** Incluir `lastGestureTick` en la fusión como máximo de los dueños. Rechazar en el borde, o al reunir, un segundo gesto del mismo tick.

### P1-05 — El lugar reunido olvida visitas y nombre; el chunk no

- **Severidad:** media.
- **Ubicación:** `places` está en `UNIDAS`. [interacciones.ts](../../src/world/actuar/interacciones.ts#L64-L66) suma `gatherings` y copia el valor al lugar del chunk. [crear.ts](../../src/world/mundo/crear.ts#L99) crea «El claro de las vueltas» y [crear.ts](../../src/world/mundo/crear.ts#L129) mete el mismo objeto en el chunk. La expansión reescribe el nombre en [inventions.ts](../../src/world/inventions.ts#L1491-L1492). [validar.ts](../../src/world/mundo/validar.ts#L123) admite `gatherings` de 0 a 1e6. Los chunks se clonan antes de sustituir `places`: [reunir.ts](../../src/world/motor/reunir.ts#L237) frente a [reunir.ts](../../src/world/motor/reunir.ts#L245-L246).
- **Mecanismo.** La fusión devuelve el objeto de la cabecera (visitas 0, nombre original). El chunk ya se copió del coordinador y conserva el objeto mutado. `assertWorld` mira el lugar global, que es legal, y no exige que sea el mismo objeto que el del chunk.
- **Reproducción.** Cabecera: `claro` con gatherings 0. Coordinador: 4 visitas y nombre «El claro después de la obra». Remoto: 3 visitas. Reunido: lugar global en 0 visitas y «El claro de las vueltas»; el lugar dentro de `chunks[chunkKey(17, 13)]` en 4 visitas y el nombre nuevo. No son el mismo objeto. `assertWorld` pasa.
- **Impacto.** El censo de lugares y el mapa de la región cuentan dos historias del mismo id. La siguiente visita y la vista del jugador pueden leer una u otra.
- **Arreglo V37.** Sustituir los lugares de cada chunk por los objetos ya fundidos (mismo id, mismo objeto), después de fundir `places`. Fundir `gatherings` como suma de deltas y el nombre como el del dueño que lo cambió, con la misma regla que el resto de los textos de `fundir`.

### P1-06 — El tramo de temperatura se suma hasta 3

- **Severidad:** alta.
- **Ubicación:** [chemistry.ts](../../src/world/chemistry.ts#L331) guarda el máximo absoluto del tramo. [isTier](../../src/world/chemistry.ts#L940) solo admite 0, 1 o 2, y el assert lo exige en [chemistry.ts](../../src/world/chemistry.ts#L973). `chemistry` está en `ADITIVOS`, así que [fundir](../../src/world/motor/reunir.ts#L105-L109) suma deltas. [fundirTecnologia](../../src/world/motor/reunir.ts#L136-L144) ya usa `Math.max` para `maxGeneration`. Química no tiene ese camino.
- **Mecanismo.** Cabecera en 0, coordinador en 2 (delta +2) y remoto en 1 (delta +1) producen 3. `byOperator.heat` suma bien (1+1). `assertChemistryState` y `assertWorld` lanzan `chemistry.maxTemperatureTier inválido`.
- **Reproducción.** `extractGeologyLot` de madera de bosque y `applyChemOperator('heat', …)` a tramo 2 y a tramo 1. Reunido: `maxTemperatureTier` 3, `byOperator.heat` 2, ambos asserts fallan con ese mensaje. Un solo dueño que llega a 2 reúne 2 y el assert pasa.
- **Impacto.** Dos dueños que calientan en la misma época dejan un mundo que no carga. El operador contado sí es coherente; el resumen del tramo no.
- **Arreglo V37.** Fundir `maxTemperatureTier` con `Math.max`, igual que `maxGeneration`. Dejar `byOperator` en la suma de deltas.

### P1-07 — Dos dueños descubren el mismo `F1` y el mismo `L2`

- **Severidad:** alta.
- **Ubicación:** el id de fórmula es ``F${++formulaCounter}`` en [chemistry.ts](../../src/world/chemistry.ts#L206). El de lote es ``L${++lotCounter}`` en [chemistry.ts](../../src/world/chemistry.ts#L216). Un redescubrimiento hace `known.uses++` en [chemistry.ts](../../src/world/chemistry.ts#L178). No hay un equivalente de `exigirTecnicaDeUnDueno`. [fundir](../../src/world/motor/reunir.ts#L113-L116) se queda con el primer `F1`. [assertChemistryState](../../src/world/chemistry.ts#L968) exige `formulaCounter >= formulas.length` y firmas únicas entre las que sobreviven ([chemistry.ts](../../src/world/chemistry.ts#L974-L980)), no la serie global. Los lotes se deduplican por persona, así que dos personas con `L2` pasan [assertWorld](../../src/world/mundo/validar.ts#L135).
- **Mecanismo.** Cada dueño parte del contador 0. Los dos primeros descubrimientos se llaman `F1` con firmas distintas. La fusión conserva la fórmula del primer dueño. El lote del segundo sigue diciendo `formulaId: 'F1'` y ahora apunta a la firma del primero. Los usos de un redescubrimiento se escriben en cada heap y la fusión se queda con los de la cabecera.
- **Reproducción.** Madera de bosque y roca de montaña, las dos con `heat` a tramo 1: ambos productos son `F1` y ambos lotes son `L2`, con firmas distintas. Reunido: una sola fórmula, la de la madera; el lote de la persona remota sigue en `F1` / `L2` y cae sobre la firma de la madera. `assertWorld` pasa. Redescubrimiento por `grind` de la misma roca: al crear, `uses` es 1; cada heap llega a 2; el reunido se queda en 1.
- **Impacto.** Un lote queda descrito por la fórmula de otra mezcla. El contador de usos del catálogo olvida los redescubrimientos de todos los dueños menos el que quedó en la cabecera. La validación no lo ve.
- **Arreglo V37.** Al reunir, reemitir ids de fórmula por firma (la firma es la identidad) y reescribir `formulaId` de cada lote. Unir `uses` por firma. Reservar la serie `F*` / `L*` en el registro compartido, como ya se hace con `blueprintCounter`, para que dos dueños no vuelvan a partir de `F1`.

## P2 — Materia y actuar

Los dos casos usan `crearMotor` con `unSoloDueno` y `CARTA` de un solo hilo. El mundo publicado lleva cuerpos y obra, así que estos caminos están en la ruta que corre.

### P2-01 — La caza no ve el cadáver que tiene la carne

- **Severidad:** media.
- **Ubicación:** [trabajo.ts](../../src/world/actuar/trabajo.ts#L160) declara `const cadaveres = new Float64Array(8)` de módulo. [cazarPorTick](../../src/world/actuar/trabajo.ts#L225-L242) pide `Math.min(lotes(...), cadaveres.length)` y, si no se lleva nada, borra la caza con el motivo `La presa se perdió de vista sin dejar un cadáver al alcance.` [arena.lotes](../../src/world/materia/arena.ts#L691-L704) cuenta todos los lotes y solo escribe mientras `n < dest.length`. Quien sí agranda el búfer es [listarCadaveres](../../src/world/actuar/recursos.ts#L189-L192) y [descomponer](../../src/world/materia/mundo.ts#L1849-L1854).
- **Mecanismo.** El lote más viejo de la celda queda en el puesto 9. El búfer fijo se llena con los 8 siguientes. La caza recorre esos 8, no encuentra CH2 y concluye que no hay cadáver.
- **Reproducción.** Semilla 42, `escalon('fauna')`, `people[2]`. Un cadáver viejo con 100000 CH2 y ocho cadáveres posteriores solo con SiO2, en la celda de la persona. `lotes` sobre un búfer de 8 devuelve `n = 9` y no incluye el lote de comida. Sobre un búfer de 16 también devuelve 9 y el lote de comida es el último. Tras `performWork` con `action: 'hunt'`: CH2 del lote de comida sigue en 100000, `carga` es `[]`, `huntingPreyId` y `ultimaPresa` quedan en null, y `reason` es exactamente esa frase.
- **Impacto.** Una presa que cae y luego comparte celda con ocho restos minerales no se cobra. La persona abandona la caza encima de la carne.
- **Arreglo V37.** Repetir el patrón de `listarCadaveres`: si `n > cadaveres.length`, volver a pedir `lotes` sobre un `Float64Array(n)` y recorrer `n`, no `min(n, 8)`.

### P2-02 — El desgaste del empedrado usa solo el último abono

- **Severidad:** media.
- **Ubicación:** [pagarPaso](../../src/world/actuar/mover.ts#L276-L288) devuelve los julios de este tick (`pagado`), no `previo + pagado`, y devuelve −1 si el paso no se completa. [darPaso](../../src/world/actuar/mover.ts#L306-L309) llama a `desgastarEmpedrado` con ese retorno, en la tesela de llegada. [pagar](../../src/world/materia/cuerpo.ts#L478-L480) quema como mucho lo pedido. [quemar](../../src/world/materia/romper.ts#L82-L94) aplica reacciones enteras. [desgastarEmpedrado](../../src/world/materia/piezas.ts#L533-L535) sale si `trabajoJ` no es mayor que 0.
- **Mecanismo.** Un paso de ~3870 J pagado de una vez desgasta la losa. El mismo paso pagado a cuentagotas (la reserva solo alcanza una fracción por tick) acumula el coste en `pagoPendiente` y, al completar, desgasta solo con los julios del último tick. Ese resto no llega al umbral de fractura.
- **Reproducción.** Semilla 42, `caminosFisicos` y `escalon('obra')`, `people[2]` de (16, 13) hacia (16, 18), losa de 500000 SiO2 en (16, 14). Los dos modos llegan a `y = 14`, sueltan 3870 J y 10 CH2. El golpe único baja 4 SiO2 de la pieza y sube 4 en el suelo. El goteo de 3 O2, repetido hasta completar el paso, baja 0 y sube 0.
- **Impacto.** Quien camina justo de oxígeno no desgasta el empedrado que sí desgasta quien paga el paso en un tick. El calor y el CH2 sí se pagan enteros en los dos casos: el fallo es solo el argumento del desgaste.
- **Arreglo V37.** Al completar el paso, pasar a `desgastarEmpedrado` el coste acumulado (`previo + pagado`), no la última entrega.

## P3 — Decisión y demografía

P3-01 es la ley que sustituye a `stepAnimals` cuando `v23.fauna` está activo ([ley-fauna.ts](../../src/world/ley-fauna.ts#L1227), [paso.ts](../../src/world/mundo/paso.ts#L168-L169)). P3-02 y el tramo sin cuerpo de P3-03 son la ruta heredada, apagada en el mundo publicado. El contraste con cuerpos encendidos, en P3-03, elige comer.

### P3-01 — Sed ≥ 0,5 se bebe antes de comparar con el hambre

- **Severidad:** alta.
- **Ubicación:** [fauna.ts](../../src/world/decision/fauna.ts#L424) define `sedUrgente` como `yo.sed >= 1 - yo.sed` (sed ≥ 0,5). El retorno temprano está en [fauna.ts](../../src/world/decision/fauna.ts#L452-L458), antes de la comparación de [fauna.ts](../../src/world/decision/fauna.ts#L501-L503). [ley-fauna.ts](../../src/world/ley-fauna.ts#L878-L880) solo come en el agua si la acción es `drink`, el destino es la celda actual y el hambre supera a la sed. F4 aplica eso en [ley-fauna.ts](../../src/world/ley-fauna.ts#L1292-L1311).
- **Mecanismo.** La escena que ejecuta la prueba es una sola llamada a `elegirFaunaV23`: agua en (1, 0), comida en la celda actual, sed 0,51 y hambre 0,99. La función sale en `drink` y no valora el pasto ni la presa. No es una corrida multi-tick. La bajada de sed al beber, para el ciervo de 80 kg (`FUNDADORES[1]`), es `TASA_BEBER * masa**-0.25 / (AGUA_OBJETIVO_KG_KG * (1 + REPARTO_AGUA_TUBO))`. `REPARTO_AGUA_TUBO` es 0,05 ([naturaleza.ts](../../src/shared/naturaleza.ts#L299)). Aparte de esa escena, las constantes del motor dan una cota analítica, no simulada: una reserva del 1 % (`0,01 * 216000 / 45`) son exactamente 48 ticks de basal (`ticksBasal`). El escenario teórico de referencia —sed 0,80 bajando a 0,50 más seis celdas, `ticksCamino = 0,3 / dropSed + 6 / v`— supera esos 48 ticks. La prueba no recorre ese camino ni una muerte por inanición.
- **Reproducción.** Azar fijo 0,99. Una llamada a `elegirFaunaV23`: ciervo, hambre 0,99, sed 0,51, comida en la celda actual y agua en (1, 0): acción `drink`, `tx` 1. Sin agua: `graze`. Sed 0,49 con agua al lado: `graze`. Lobo (índice 4) con la misma hambre y sed, presa al lado y agua: `drink`. El mismo lobo sin agua: `hunt`. `ticksBasal` y `ticksCamino` no se ejecutan: la prueba comprueba la cota analítica, `ticksBasal` 48 (tolerancia 1e-9) y `ticksCamino > ticksBasal`, para el escenario teórico sed 0,80 → 0,50 a 6 celdas.
- **Impacto.** En la ley publicada, la decisión medida manda a un herbívoro o a un carnívoro con hambre 0,99 y sed 0,51 hacia el agua en (1, 0) y deja la comida de la celda actual. El estimado teórico (sed 0,80 → 0,50 y 6 celdas) queda por encima de los 48 ticks basales al 1 % de reserva. La prueba no recorre esos ticks ni afirma una muerte por inanición.
- **Arreglo V37.** Quitar el retorno de [fauna.ts](../../src/world/decision/fauna.ts#L455-L458) cuando el agua no está en la celda actual, y dejar que la comparación de la línea 503 decida. Beber en la celda actual puede seguir ganando: ahí `comeEnElAgua` todavía permite comer si el hambre es mayor. No invertir el caso ya cubierto de sed alta con hambre baja.

### P3-02 — Con la ley apagada, sed > 0,42 también gana al pasto

- **Severidad:** media. No es la ruta del mundo publicado.
- **Ubicación:** [decidirFauna](../../src/world/decision/fauna.ts#L203-L214): `sed = thirst > 0.42` y `food = pasta && !water`. [feed](../../src/world/animals.ts#L1003-L1004) no come si no está sobre el objetivo; beber está en [animals.ts](../../src/world/animals.ts#L1021-L1023). [stepAnimals](../../src/world/animals.ts#L1176) solo corre si el paso `fauna` no fue sustituido.
- **Mecanismo.** Con sed por encima de 0,42 y cualquier agua visible o recordada, el plan es beber y el pasto de la celda actual no se valora.
- **Reproducción.** Hambre 0,99, sed 0,43, pasto aquí, agua en (1, 0): acción `drink`, objetivo (1, 0). Sin agua: `graze`. Sed 0,42 con agua al lado: `graze`. Sed 0,43 con solo un recuerdo de agua en (20, 0) en el tick 1000: `drink` hacia (20, 0).
- **Impacto.** En un mundo con la ley de fauna apagada, el mismo cruce de umbral manda al animal lejos de la comida que pisa, incluso hacia un recuerdo.
- **Arreglo V37.** Si el hambre supera a la sed y hay comida en la celda actual, pastorear. El recuerdo de agua queda para cuando no haya comida alcanzable.

### P3-03 — Fatiga exactamente 1 impide comer cuando no hay cuerpo

- **Severidad:** media. El mundo publicado tiene cuerpos y, con cuerpos, el mismo cuadro elige `eat`.
- **Ubicación:** [planAffordable](../../src/world/decision/personas.ts#L65-L68) exige fatiga estrictamente menor que 1, también para 0 pasos. [puedePagar](../../src/world/decision/personas.ts#L177-L179) usa eso en la ruta escalar. La búsqueda de comida cuando la comida no es viable está en [personas.ts](../../src/world/decision/personas.ts#L648-L657). El candidato de descanso, con el motivo del techo, está en [personas.ts](../../src/world/decision/personas.ts#L702-L706). El bucle que descarta candidatos impagables está en [personas.ts](../../src/world/decision/personas.ts#L885-L889). [actuar/cuerpo.ts](../../src/world/actuar/cuerpo.ts#L101) vuelve a elegir si el hambre pasa de 0,9 y la acción no es comer ni cazar; anda cada 6 ticks en [cuerpo.ts](../../src/world/actuar/cuerpo.ts#L111); come solo si la acción es `eat`, y descansa solo si es `rest` y la distancia es menor que 0,5 ([cuerpo.ts](../../src/world/actuar/cuerpo.ts#L120-L129)). [restBody](../../src/world/body.ts#L68) es quien baja la fatiga, y solo se llama al descansar en el sitio.
- **Mecanismo.** Con fatiga 1, cero pasos ya no son pagables. Comer, aunque la comida esté bajo los pies, se descarta. Gana el descanso hacia un techo. Andar hacia ese techo aleja a la persona de la comida; al volver, la fatiga sigue en 1 porque no llegó a descansar en el sitio. Con cuerpos, `puedePagar` mira la reserva material y el bocado de cero pasos sí entra.
- **Reproducción.** `createWorld(7)` y un `stepWorld`, vecino, hambre 0,95, fatiga 1, energía 0, comida 1 en su tesela y 0 en el resto del radio 8. Primera decisión: `rest`, motivo `El cansancio hace valiosa una pausa bajo techo.` Con fatiga 0 la misma escena elige `eat`. En 48 decisiones con el ciclo de actuar (elegir, andar cada 6 ticks, `restBody` solo si descansa a distancia &lt; 0,5) no hay ningún `eat` ni `hunt`; las acciones son `explore` y `rest`; la fatiga sigue en 1. El mismo cuadro con `v23` `{ materia, natalidad, cuerpos }` elige `eat`.
- **Impacto.** Sin cuerpos, una persona exhausta encima de la comida camina hacia un techo y no come. Con cuerpos, que es el mundo publicado, ese cuadro concreto sí come. La medición no incluye una muerte: solo las 48 decisiones.
- **Arreglo V37.** Tratar 0 pasos como pagables cuando la fatiga es exactamente 1 (`<= 1` para el término de pasos nulos, y seguir exigiendo `< 1` cuando hay pasos). Así el bocado bajo los pies no queda detrás del descanso.

## P4 — Cinta y servidor

Directorios solo bajo el temporal del sistema, borrados en `finally`. Nada de esto toca `data/` ni los mundos de `AtlasParaIsa-anexo/mundos/`.

### P4-01 — La siembra de páginas dormidas ignora el tope

- **Severidad:** alta.
- **Ubicación:** [escritor.ts](../../src/server/cinta/escritor.ts#L165) poda al abrir, antes de sembrar. [sembrarDormidas](../../src/server/cinta/escritor.ts#L346-L361) delega en [catalogo.ts](../../src/server/cinta/catalogo.ts#L387-L421): `INSERT OR IGNORE` en lotes de 512 ([catalogo.ts](../../src/server/cinta/catalogo.ts#L58)), sin `podar`, sin `topeBytes` y sin `RESERVA_DISCO`. El append normal sí reserva en [escritor.ts](../../src/server/cinta/escritor.ts#L316) y [escritor.ts](../../src/server/cinta/escritor.ts#L330-L335). El presupuesto de poda está en [poda.ts](../../src/server/cinta/poda.ts#L67-L77). `RESERVA_DISCO` es 4 GiB en [poda.ts](../../src/server/cinta/poda.ts#L11). El hilo de cinta siembra en [tape-worker.ts](../../src/server/tape-worker.ts#L104-L108). El tope por defecto es `CINTA.topeBytes` = 50e9 en [cinta.ts](../../src/shared/cinta.ts#L20).
- **Mecanismo.** Las filas de `paginas_dormidas` cuentan en `bytesIndice()` y ninguna poda las borra. Cuando el índice pasa el tope, el `flush` y el `abrir` siguiente lanzan y la cinta queda sin poder abrirse sobre ese directorio.
- **Reproducción.** Tope 900000 B, 40 páginas de ruido aleatorio de 24000 B en base64 (no repetido, para que zstd no lo aplaste). `sembrarDormidas` devuelve 40, sin error, y la tabla queda con 40 filas. El índice (fichero + WAL + SHM) supera el tope. `flush` y un `abrir` nuevo lanzan los dos: `La cinta agotó su presupuesto (el tope) conservando los últimos fotogramas y los segmentos fijados.` El tamaño exacto del índice no es estable entre corridas; la prueba afirma `bytesIndice > 900000`.
- **Impacto.** En producción el tope es 50 GB y la cinta vive junto al mundo. Al abrir una época, `carta-tape` siembra todo lo dormido que el archivo ya tenía. Si eso empuja el índice por encima del tope, o se come el hueco de `RESERVA_DISCO`, la grabación no confirma otro corte y reabrir la época muere en `abrir`.
- **Arreglo V37.** Antes de cada lote, estimar el cuerpo comprimido más la clave y llamar a `podar` con ese `entrada`. Si tras podar `bytesIndice() + entrada` sigue por encima de `min(tope, libre - RESERVA_DISCO)`, no insertar el lote y dejar constancia. No dar por recuperable un índice ya pasado de tope solo con borrar segmentos.

### P4-02 — `meta()` no publica los huecos de `lagunas_poda`

- **Severidad:** media.
- **Ubicación:** [declararLaguna](../../src/server/cinta/poda.ts#L25-L36) inserta `(t1 del anterior, t0 del posterior)`. [lector.ts](../../src/server/cinta/lector.ts#L320-L324) parte la pista con esa fila. [meta()](../../src/server/cinta/lector.ts#L782-L784) solo concatena `lagunas` y `cuarentena`, y descarta `nivel`. Con `n === 1`, [lector.ts](../../src/server/cinta/lector.ts#L873-L883) devuelve el fotograma anterior. Con `n > 1`, [lector.ts](../../src/server/cinta/lector.ts#L887-L898) salta al siguiente sitio. El cliente solo conoce `meta.lagunas`: [dvr-player.ts](../../src/client/dvr-player.ts#L1058-L1065) y la discontinuidad en [dvr-player.ts](../../src/client/dvr-player.ts#L1132-L1133).
- **Mecanismo.** El lector no cruza el hueco, pero no se lo dice a nadie. `meta.niveles` sigue publicando el tramo de punta a punta. Sin la fila, el reproductor trata el hueco como historia grabada.
- **Reproducción.** Tres bloques L0 reales, ticks 0, 40000 y 50000. Marcador vigente en el tick 0 (perfil `11111111-1111-1111-1111-111111111111`). Fila de cuarentena L2, t0 49999, t1 50001, insertada por la prueba: en producción el catálogo no se abre con `verificar=true`, así que esa fila no sale sola. `podar` con tope `bytesIndice + total - bytesDelMedio` y margen 0. Resultado: segmentos `[1, 3]`; `lagunas_poda` `[{epoca:0, nivel:0, t0:0, t1:50000}]`; un marcador fijado. `meta.lagunas` es solo `[{t0:49999, t1:50001}]`, sin nivel y sin el hueco (0, 50000). `meta.niveles[0]` sigue en t0 0 y t1 50000. `chunk({t:40000, n:1, nivel:0})` devuelve el fotograma del tick 0. `chunk({t:1, n:8, nivel:0})` salta al tick 50000. Con ese tope justo el índice crece al borrar (WAL) y `podar` lanza igualmente el mensaje del tope, con el hueco ya escrito. La prueba afirma ese lanzamiento junto con el hueco.
- **Impacto.** Tras una poda que conserva un tramo viejo por un marcador, la barra y el cabezal piden ticks que ya no existen. La respuesta es un fotograma anterior o un salto al superviviente, sin marca de laguna.
- **Arreglo V37.** Incluir `lagunas_poda` en `meta().lagunas` con su `nivel`. No aplanar `cuarentena` quitando `nivel`. El tramo `niveles[].t0/t1` puede seguir siendo la envoltura.

### P4-03 — Un `world.lock` que no es SQLite se disfraza de otra instancia

- **Severidad:** baja.
- **Ubicación:** [lock.ts](../../src/server/lock.ts#L11-L15). Cualquier fallo de `lease.exec('PRAGMA busy_timeout=0; CREATE TABLE …; BEGIN EXCLUSIVE')` cierra y lanza siempre `Another service instance is using this world.`
- **Mecanismo.** El segundo `acquireLock` sobre un candado sano cae en ese mensaje, y es el caso correcto. Un `BEGIN IMMEDIATE` ajeno recibe `database is locked`, también correcto, porque el constructor ya abrió el fichero. Un directorio falla en el constructor, fuera del `catch`, con `unable to open database file`. Un fichero con el texto `esto no es sqlite` entra al `catch` y se informa como otra instancia.
- **Reproducción.** Esos cuatro mensajes, en ese orden, sobre un temporal: segunda adquisición, `BEGIN IMMEDIATE` ajeno, ruta de directorio, fichero de texto.
- **Impacto.** Un candado corrupto o truncado se diagnostica como «ya hay un servidor», y el arreglo que se intenta es esperar o matar un proceso que no existe.
- **Arreglo V37.** Traducir solo `SQLITE_BUSY` y `SQLITE_LOCKED`. El resto se relanza con el mensaje de SQLite.

### P4-04 — Un digest malo vacía la cola y el minimapa dice que ya está lleno

- **Severidad:** media.
- **Ubicación:** [archiveFilled](../../src/server/app.ts#L277-L278) es verdad cuando la cola existe y su longitud es 0. [fillFromArchive](../../src/server/app.ts#L284-L306) carga las claves `ORDER BY key` y luego las invierte, así que el orden de `pop` es `0,0`, luego `1,0`, luego `2,0`. El `catch` exterior pone `archiveQueue = []` y vuelve. El `catch` interior solo cubre una tabla `chunks` ausente. [store.ts](../../src/server/store.ts#L1476) lanza `Archived chunk checksum or version mismatch. Explicit recovery required.` si el digest no cierra.
- **Mecanismo.** El primer chunk bueno entra. El segundo lanza, el `catch` vacía la cola y `archiveFilled` pasa a verdad. El tercero, que sí cierra, no se vuelve a pedir.
- **Reproducción.** `Store` en un temporal. Tres filas: `0,0` con sha256 correcto, `1,0` con digest `digest-que-no-cierra`, `2,0` con sha256 correcto. `loadChunk('1,0')` lanza el mensaje de checksum. Tras `fillFromArchive`, `archiveFilled` es verdad y las claves del atlas son `['0,0']`. Una segunda llamada no añade `2,0`.
- **Impacto.** Un solo chunk archivado con digest malo esconde el resto del mapa retirado. El minimapa queda corto y no reintenta.
- **Arreglo V37.** En el `catch` de un chunk, anotarlo como pendiente y seguir con la cola. `archiveFilled` solo cuando cada clave se incorporó o quedó registrada como ilegible, no cuando la cola se tiró.

## P5 — Cliente

`red.deltas=true` en el perfil publicado hace que P5-01 sea el camino del visor en vivo. La secuencia del mundo es `world.tick` ([proyeccion.ts](../../src/world/proyeccion.ts#L75) y [proyeccion.ts](../../src/world/proyeccion.ts#L351)).

### P5-01 — Un estado o un delta con secuencia menor se traga

- **Severidad:** alta.
- **Ubicación:** [connection.ts](../../src/client/connection.ts#L244) descarta un `state` si `sequence < this.sequence` (o si es la misma secuencia con la misma pausa y la misma vista), salvo `reconnectSnapshot`. El acuse del estado completo sale antes de aceptar, en [connection.ts](../../src/client/connection.ts#L351-L355). [acceptDelta](../../src/client/connection.ts#L272) vuelve sin [pedirResync](../../src/client/connection.ts#L257-L259) cuando `delta.sequence < this.sequence`. Una base perdida con secuencia mayor sí pide resync ([connection.ts](../../src/client/connection.ts#L274)).
- **Mecanismo.** El cliente se queda con el snapshot HTTP. Un delta o un estado de un tick anterior se considera repetición: no pinta, y en el caso del delta tampoco acusa ni pide el estado completo. El servidor, si tenía ese delta en vuelo, no recibe el ack que esperaba. Un estado completo de tick menor sí se acusa, pero no se acepta: el ack libera al servidor y la vista sigue en el snapshot viejo.
- **Reproducción.** Socket falso y `fetch` que devuelve el snapshot de secuencia 1000 con etiqueta `http` (`reconnectSnapshot`). Delta 800 con base 1000: la vista sigue en 1000 y no se envía nada. Delta 801 con base 800: tampoco. Estado completo 800: se envía `{"type":"ack","sequence":800}` y la vista sigue en `http`. El mismo tick 1000 con otro contenido: ack 1000 y la vista sigue en `http`. Estado 1001: la vista pasa a `siguiente` y acusa 1001. Delta 1005 con base 999: se envía `{"type":"resync"}`.
- **Impacto.** Tras una recarga del mundo o un delta atrasado, el visor puede acusar un tick que no muestra, o callar del todo. La cadena de deltas no se rearma y la vista queda en el snapshot HTTP.
- **Arreglo V37.** Si `sequence < this.sequence` y el mensaje no es el duplicado de la secuencia ya aplicada, pedir resync y no acusar un estado que no se acepta. Acusar solo después de `accept`.

### P5-02 — El borde vivo no entrega el fotograma que ya tiene si salta más de dos pasos

- **Severidad:** media.
- **Ubicación:** [seguirBorde](../../src/client/dvr-player.ts#L633-L652). Entrega la cabeza de la cola solo si su tick es ≤ `liveTick`, la distancia al cabezal es ≤ `paso * 2` y el hueco hasta el presente es ≤ `umbral` (`max(bordeJumpTicks, paso * 64)`). `liveMargin` es 30 y `bordeJumpTicks` es 300 ([dvr-player.ts](../../src/client/dvr-player.ts#L49) y [dvr-player.ts](../../src/client/dvr-player.ts#L53)). El `return` de la línea 651 también corre cuando el fotograma ya está en cola y queda más lejos que `paso * 2`. [emit](../../src/client/dvr-player.ts#L1132-L1133) marca discontinuidad al cruzar una laguna. La prueba existente de visor cubre colas contiguas de paso 4; este caso es el hueco.
- **Mecanismo.** Tras un salto al borde, el cabezal se queda en el último fotograma anterior al hueco. El fotograma siguiente ya está en cola, a 12 ticks (tres pasos de L0). `seguirBorde` no lo entrega y tampoco salta, porque el presente todavía cae dentro de los 300 ticks. La cola se acumula hasta que el presente se aleja más de 300 ticks: entonces un solo `seek` cae en el borde vivo y los fotogramas en cola no se reproducen.
- **Reproducción.** Meta y chunk falsos, L0 de paso 4, hueco (100, 112). Tras `jumpToLiveEdge` el tick es 100. Se crece `t1` a 200 (el presente queda a 70 ticks, dentro de 300, y el fotograma 112 ya está en cola). 40 avances no emiten nada, el tick sigue en 100 y `bufferedAhead` es 23. Luego `t1` 500: un solo frame emitido, tick 468, razón `seek`, `discontinuity: true`. 468 es el último múltiplo de paso 4 que no pasa de `500 - 30`.
- **Impacto.** Un hueco de poda o de grabación deja el borde vivo congelado en el fotograma anterior, con la cola llena, hasta que el salto de 300 ticks descarta esa cola de un golpe.
- **Arreglo V37.** Si la cabeza de la cola es el siguiente fotograma conocido y `meta.lagunas` dice que el tramo intermedio no existe, entregarla con `discontinuity`, también cuando `tick - currentTick > paso * 2`.

### P5-03 — El sello de tesela Int32 niega el tick 2^31

- **Severidad:** baja. 2^31 ticks son unos 2451 años de mundo a 2400 ticks por día.
- **Ubicación:** [tile-cache.ts](../../src/client/tile-cache.ts#L34-L36) guarda `tileTicks` y `tileEpocas` en `Int32Array`. La escritura está en [tile-cache.ts](../../src/client/tile-cache.ts#L142) y la comparación en [tile-cache.ts](../../src/client/tile-cache.ts#L244). El paisaje usa ese sello en [landscape.ts](../../src/client/landscape.ts#L1222-L1223) y al podar en [landscape.ts](../../src/client/landscape.ts#L1359-L1360). Asignar `2147483648` guarda `−2147483648`. El centinela −1 significa «nunca ingerida»; el tick de mundo no es negativo, así que el valor envuelto no se confunde con el centinela y simplemente no coincide.
- **Mecanismo.** `composeCoherentViewport` sin teselas vivas compara el sello con el tick pedido. El tick envuelto no es igual y la celda cuenta como stale. Con teselas vivas, la composición no mira el sello y la celda sí entra.
- **Reproducción.** Tick `2^31 - 1`: sello `2147483647`, composición sin vivo `n = 1`, `stale = 0`. Tick `2^31`: sello `−2147483648`, sin vivo `n = 0` y `stale = 1`, con vivo `n = 1`.
- **Impacto.** A partir de ese tick la caché coherente del visor de cinta deja de reconocer las teselas que acaba de ingerir, salvo que el fotograma traiga las teselas en vivo.
- **Arreglo V37.** Guardar el sello en `Float64Array` (o en `number[]`). El tick de mundo cabe en el entero seguro de JS mucho más allá de 2^31.

## Orden sugerido para V37

1. P1-02, P1-03 y P1-06, porque el corte reunido no pasa `assertWorld`.
2. P1-07 y P1-01, porque el corte sí pasa la validación y deja fórmulas, lotes y planos cruzados.
3. P4-01, porque una cinta que no vuelve a abrir se lleva el mundo con ella.
4. P5-01, porque el visor en vivo acusa o calla un tick que no muestra.
5. P3-01, en la ley de fauna que el mundo publicado tiene encendida.
6. El resto, en el orden de la tabla, sin cambiar de paso la ruta heredada de P3-02 y P3-03 mientras los cuerpos sigan encendidos.
