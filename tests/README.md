# Pruebas

Las pruebas de Una Carta Para Isa viven en este directorio. La suite de `node:test` son 463 ficheros `*.test.ts` en la raíz de `tests/`. A su lado están el extremo a extremo de Playwright ([`e2e.spec.ts`](e2e.spec.ts)), el `unittest` de Python ([`survival-matrix_test.py`](survival-matrix_test.py)) y los apoyos de [`fixtures/`](fixtures), [`hardware/`](hardware), [`helpers/`](helpers) y [`lib/`](lib), más cuatro módulos auxiliares en la raíz. `npm test` solo recoge `tests/*.test.ts` (véase `package.json`); los otros dos arneses y los `helpers/*.ts` se lanzan aparte.

Las leyes que esas suites fijan están en [REGLAS](../docs/REGLAS.md). Cómo se acepta un cambio, en [VALIDACION](../docs/VALIDACION.md). El registro de lo ya corrido, en [EVIDENCIA](../docs/EVIDENCIA.md). El mapa de módulos, en [MAPA-CODIGO](../docs/MAPA-CODIGO.md). Los límites de producción y de worktree, en [AGENTS](../AGENTS.md).

## Cómo ejecutar las pruebas

### Pruebas focales

Una suite, o varias, con el corredor de `node:test` vía `tsx`:

```sh
npx tsx --test tests/agua.test.ts
npx tsx --test tests/agua.test.ts tests/body.test.ts
```

El tiempo por prueba del script `npm test` es 600000 ms. En una corrida focal conviene repetirlo si el caso abre mundo (`--test-timeout=600000`).

### Suite completa y otras comprobaciones

La suite completa no debe competir con el servicio público `carta-isa`. Se baja la prioridad, el mundo de laboratorio va a un directorio temporal y el proceso tiene un plazo de 1200 s:

```sh
CARTA_DATA_DIR=$(mktemp -d) nice -n 19 timeout 1200 npm test
```

`CARTA_DATA_DIR` apunta a ese temporal. No se usa `data/` ni los mundos públicos de `AtlasParaIsa-anexo/mundos/`.

Otras comprobaciones, cada una con su corredor:

```sh
npm run test:e2e
python3 -m unittest tests/survival-matrix_test.py
npm run typecheck
npm run typecheck:strict
npm run lint
node --import tsx scripts/check-links.ts
```

`npm run test:e2e` lanza Playwright. [playwright.config.ts](../playwright.config.ts) limita `testMatch` a `e2e.spec.ts`, un worker, Chromium sin cabeza. Las suites `*e2e*.test.ts` de este catálogo son `node:test` y entran en `npm test`, no en ese comando. `python3 -m unittest` cubre el control de grupos de procesos de `scripts/survival-matrix.py`; en un sistema que no sea Linux con `waitid` la clase queda en skip. `npm run typecheck` es `tsc --noEmit`. `npm run typecheck:strict` usa `tsconfig.strict.json`. `npm run lint` ejecuta `scripts/lint-estricto.mts`. `scripts/check-links.ts` falla si un Markdown versionado enlaza un destino que no está en Git.

### Seguridad de producción

`npm run build` y `npm run check` no se corren en el árbol principal. `npm run check` encadena typecheck, la suite y el build. El build escribe `dist/` local y va en un worktree aislado (`AtlasParaIsa-anexo/worktrees/<nombre>`). El laboratorio de réplicas usa su propio `CARTA_DATA_DIR` temporal.

## Puertas V30–V36 y validación de campaña

[VALIDACION](../docs/VALIDACION.md) fija la Puerta V30 como obligatoria desde V30. El resultado de cada métrica es cumple, falla o desconocido, y desconocido no aprueba. Los umbrales se escriben antes de tocar el código. Lo corrido se anota en [EVIDENCIA](../docs/EVIDENCIA.md) con SHA, semillas y límites. Las revisiones V31 a V36 no tienen en ese documento una puerta con el mismo nombre: se sostienen con las suites de este catálogo y, donde hay herramienta, con los scripts de abajo.

Puerta V30, tres subpuertas:

- **(a) Rendimiento con visor.** Banco con un visor WebSocket sobre una copia sellada de un respaldo maduro: pasos por segundo, p95 del paso y de las peticiones del visor, guardado durable confirmado y cero recargas. Se compara con el perfil anterior.
- **(b) Puerta visual.** [`scripts/ops/puerta-visual-v30.mts`](../scripts/ops/puerta-visual-v30.mts) abre la URL con Playwright y mide solapes de HUD, recortes, ventana central del lienzo y área libre en móvil. Escribe `informe-visual.json` y capturas en el directorio de salida. No toca el mundo.
- **(c) Mundo maduro.** [`scripts/ops/resumen-mundo-maduro.mts`](../scripts/ops/resumen-mundo-maduro.mts) lee en solo lectura el slot 0 de un `world.sqlite`: demografía y causas, fauna, obras, territorio (incluida la forma de cruz), acciones y cultura. [`v36-resumen-maduro.test.ts`](v36-resumen-maduro.test.ts) fija que ese resumen conserva los campos de V30(c) y que el CLI escribe JSON válido.

V31 a V36, en las suites y en las herramientas que sí existen:

- **V31.** Zoom que no cambia el terreno dibujado, ecología de fauna que conserva cuantos y obras que no quedan registradas sin pieza (`v31-*.test.ts`).
- **V32.** Addon CUDA nativo, degradación a CPU y paridad de percepción y de materia densa (`v32-*.test.ts`).
- **V33.** Cinta de páginas dormidas, cliente que no mezcla fotogramas y arranque sin pedidos de cinta si no hay cámara (`v33-*.test.ts`).
- **V34.** [`scripts/ops/puerta-verdad-ui-v34.mts`](../scripts/ops/puerta-verdad-ui-v34.mts) levanta un servidor temporal y contrasta el DOM con el oráculo de las APIs, en escritorio y en móvil, en Historia y en el borde vivo. Las suites cubren la consola entre barras, la telemetría del servidor y los paneles sin datos muertos.
- **V35.** Estequiometría del pastoreo, diarios al encender, presión de diarios con varios dueños y hercios de reloj de pared (`v35-*.test.ts`). El panel largo sigue evaluándose con el criterio de terminado, no con una puerta nueva.
- **V36.** Planos y obras, trueque físico, rendimiento de cinta, coordinador y guardado, y señales visuales que salen de datos físicos (`v36-*.test.ts`).

Laboratorio, en los dos scripts que cierran una campaña de réplicas:

- [`scripts/lab/barrido.ts`](../scripts/lab/barrido.ts) recorre el producto de `--param` por `--replicas`, con cola acotada, y al final llama al resumen. El atajo es `npm run lab -- --replicas N --dias D`.
- [`scripts/lab/criterio-terminado.mts`](../scripts/lab/criterio-terminado.mts) solo lee días ya escritos. Operacionaliza C1–C8 (supervivencia, recambio, generaciones, cooperación, conflictos, muertes, tecnología y diversidad) al día pedido. No simula.

## Catálogo por subsistema

Cada uno de los 463 `*.test.ts` aparece una vez, en el subsistema de su afirmación principal. La descripción resume el caso que abre la suite.

### 1. Física, materia, química y conservación

Arena, química, caja cerrada, paso material y conservación de átomos y energía. El rendimiento de estas rutas solo entra si el resultado sigue siendo el de la ruta general. 27 suites.

- [materia-arena.test.ts](materia-arena.test.ts). Arena de materia: 32 hilos, nonces repetidos, destinos muertos y rechazo de cantidades o asientos inexactos antes de escribir.
- [materia-caja-bateria.test.ts](materia-caja-bateria.test.ts). Batería rápida de la caja cerrada: HCN, H₂, nitrógeno y fósforo distinguen la catálisis real de su ausencia.
- [materia-caja.test.ts](materia-caja.test.ts). Caja cerrada sin fuego: recambios con agua, H₂ estable, nitrógeno fijado intacto y balance exacto.
- [materia-gpu-residente.test.ts](materia-gpu-residente.test.ts). La materia residente en CUDA conserva entre despachos las páginas de entrada que no cambian.
- [materia-leyes.test.ts](materia-leyes.test.ts). Leyes de materia: átomos y entalpía exactos, sin fraccionarios; la fotosíntesis de una plantilla sale por eliminación entera.
- [materia-mundo-agua.test.ts](materia-mundo-agua.test.ts). Ciclo del agua en el mundo material: la lluvia llena charcas, el exceso se va por el desagüe y el viento reparte.
- [materia-mundo-fugas.test.ts](materia-mundo-fugas.test.ts). Fugas del mundo material: día, noche, lluvia, lotes vacíos, fuego y reparto no crean ni pierden elemento o energía sin declararlo.
- [materia-mundo.test.ts](materia-mundo.test.ts). Mundo material: vistas al levantar, conservación con fuentes y sumideros, semilla, actos y descomposición.
- [materia-paso-instantaneos.test.ts](materia-paso-instantaneos.test.ts). Fase instantánea del integrador: conservación, independencia del orden de ranuras y reparto de un reactivo compartido.
- [materia-paso.test.ts](materia-paso.test.ts). Cinética, fluir y reparto entre hilos: las reacciones son las de `productos()` y la velocidad sale de κ por familia.
- [materia-quimica.test.ts](materia-quimica.test.ts). Química: normalizar enlaces, saturación, rechazo de vectores inválidos y moléculas reales frente a jaulas rígidas.
- [materia-rendimiento.test.ts](materia-rendimiento.test.ts). Los arreglos de rendimiento del paso material no cambian el libro, las vistas ni los lotes.
- [material-affordances.test.ts](material-affordances.test.ts). Hueco, porosidad, cohesión y compresión cambian lo que la materia puede contener; varillas y láminas de igual masa no llevan agua.
- [ola-b-cuerpo.test.ts](ola-b-cuerpo.test.ts). Cuerpos de átomos sobre la arena y la química reales, con el entorno sustituido por lotes de prueba.
- [ola-g-materia.test.ts](ola-g-materia.test.ts). El empaquetado de composición, catálisis y tabla compartida rechaza el lote vivo de otro dueño.
- [ola-w-puras.test.ts](ola-w-puras.test.ts). Funciones puras del carril material: freno de nutrientes, luz, constantes, sorteo del tiempo y puente con el ecosistema.
- [v20-chemistry.test.ts](v20-chemistry.test.ts). Los operadores de la química emergente conservan la masa elemental, acotan el registro de fórmulas y rechazan un estado corrupto.
- [v23-chem-universal.test.ts](v23-chem-universal.test.ts). Propiedades por vector y fase, conservación elemental, poda del catálogo y bonos de forja, fertilidad y carga.
- [v24-materia-fisica-compartida.test.ts](v24-materia-fisica-compartida.test.ts). La reserva física compartida conserva referencias, vapor y saldo al reponer antes de ceder, y el guardado reabre el balance.
- [v24-materia-fria-barrera.test.ts](v24-materia-fria-barrera.test.ts). En la barrera de materia fría el suelo de caída y el lote de tomar se calientan antes de aplicar.
- [v24-materia-fria.test.ts](v24-materia-fria.test.ts). El retiro a materia fría archiva la región y conserva el formato, el balance y la reapertura.
- [v24-vista-lote.test.ts](v24-vista-lote.test.ts). Una consulta anidada de un lote con desborde no altera la lectura ni el orden de la mezcla.
- [v25-p1-arena-paridad.test.ts](v25-p1-arena-paridad.test.ts). Paridad de la arena de lotes bajo, en y sobre las ranuras, sin fugas, y conservación exacta tras 120 ticks.
- [v26-continuidad-multiescala.test.ts](v26-continuidad-multiescala.test.ts). La luz y la materia de una página dormida integran el mismo reloj que el paso fino y no vuelven a contar el tramo ya integrado.
- [v32-materia-acelerada-ruta-rapida.test.ts](v32-materia-acelerada-ruta-rapida.test.ts). Las rutas rápidas de la arena dan el mismo resultado que la ruta general y que un oráculo independiente.
- [v32-materia-densa-paridad.test.ts](v32-materia-densa-paridad.test.ts). Cada operación de la capa densa de la arena coincide en cuantos con la ruta de referencia, incluida la cesión entre dueños.
- [v35-perf-arena-fauna.test.ts](v35-perf-arena-fauna.test.ts). Las rutas rápidas de arena, libro, cuerpo y fauna igualan a la ruta que sustituyen y siguen rechazando materia corrupta.

### 2. Ecología, agua, clima y fauna

Agua, clima, bosques, terreno y fauna: dieta, caza, pastoreo, gestación y el kernel que avanza los campos. 29 suites.

- [agua-memoria.test.ts](agua-memoria.test.ts). Un recuerdo que se ve seco se olvida; ver agua y beber del entorno registran el lugar solo con la ley activa.
- [agua.test.ts](agua.test.ts). Con una cuenca, el agua potable de origen se conserva tesela a tesela al generar el chunk.
- [animals.test.ts](animals.test.ts). El motor fisiológico compartido conserva costes humanos y debita pasto y agua locales del cuerpo.
- [calor.test.ts](calor.test.ts). Las capas de calor cubren el brief y los caminos; cada tesela visible se pinta como un rectángulo.
- [compute-ecology-benchmark.test.ts](compute-ecology-benchmark.test.ts). La especificación del kernel de ecología expone la versión 1.0 y valida contra el fuente actual.
- [ecosystem-kernel.test.ts](ecosystem-kernel.test.ts). El kernel en Float64 coincide con el oráculo de objetos y conserva dos mundos clonados de distinta semilla.
- [ecosystem.test.ts](ecosystem.test.ts). La inicialización es pura y determinista; los biomas traen agua finita y las seis especies dispersas.
- [fauna-cerrada.test.ts](fauna-cerrada.test.ts). La dieta sale de los julios por kilo; un omnívoro hambriento pasta junto a un congénere en vez de morderlo.
- [fauna-orden.test.ts](fauna-orden.test.ts). Clonar el mundo en cada paso o alternar dos mundos da lo mismo; desordenar la fauna entre pasos no cambia el resultado.
- [fauna-rejilla.test.ts](fauna-rejilla.test.ts). Los animales vivos de una celda siguen el filtro por slot; la presa de la rejilla es la de menor id.
- [fauna-total.test.ts](fauna-total.test.ts). El total de fauna conserva el censo retirado tras el guardado y excluye chunks reactivados.
- [forage.test.ts](forage.test.ts). El forrajeo guarda biomasa solo después del trabajo, gasta energía y no sacia el hambre de forma directa.
- [forest.test.ts](forest.test.ts). Los bosques generados tienen huecos y raíces agrupadas; el stock coincide a través de las costuras de chunk.
- [instrumentos-sed.test.ts](instrumentos-sed.test.ts). El agua cercana elige la más próxima, marca cisternas y, fuera de radio, devuelve vacío con empate determinista.
- [kernel-logistica.test.ts](kernel-logistica.test.ts). El exceso de capacidad que se ve en un mundo vivo lo trae el generador, no el kernel.
- [ola-f-fauna.test.ts](ola-f-fauna.test.ts). Vida máxima, huella y velocidad crecen con la masa; el genoma de los fundadores no cruza linajes.
- [procedural.test.ts](procedural.test.ts). Las ventanas lejanas de cámara son puras y acotadas; un habitante sigue una orden física al cruzar el límite antiguo.
- [recursos.test.ts](recursos.test.ts). Con los parámetros de siempre la ley nueva reproduce la ecología anterior bit a bit; las capacidades del brief no alcanzan esa banda.
- [terrain-field.test.ts](terrain-field.test.ts). Cobertura y tránsito cruzan una arista sin inventar un cuadrado ni stock profundo en cero; un río diagonal es una sola región de agua.
- [terrain.test.ts](terrain.test.ts). Las coordenadas usan división hacia menos infinito; los chunks se reproducen con independencia del orden de descubrimiento.
- [v19-phase1-fauna.test.ts](v19-phase1-fauna.test.ts). Leyes de fauna aisladas y juntas en un hábitat de depredadores, con la deuda de reserva por cría.
- [v19-phase1-lsfrm.test.ts](v19-phase1-lsfrm.test.ts). Con el aprendizaje causal, los acuerdos materiales y la fauna depredadora apagados el mundo sigue siendo reproducible, y cada factor tiene un escenario mínimo.
- [v19-phase2-ecal.test.ts](v19-phase2-ecal.test.ts). Clima regional determinista, reserva reproductiva de los herbívoros y crédito causal de una entrega de servicio observada.
- [v23-hunting-herding.test.ts](v23-hunting-herding.test.ts). Caza pagada, morfología heredada, selección climática y cuidado de fauna conservan biomasa y trayectoria con semilla fija.
- [v24-auditoria-nocturna.test.ts](v24-auditoria-nocturna.test.ts). El kernel conserva la evaporación de día y de noche en serie y en paralelo.
- [v24-f3-caza.test.ts](v24-f3-caza.test.ts). El pronóstico de caza corta al hallar presa pagable y la guarda no caza el último animal de una celda con hambre leve.
- [v26-ecologia-clima.test.ts](v26-ecologia-clima.test.ts). Edad, metabolismo, sed y clima de la fauna conservan el tejido; el saldo de materia cierra al cruzar ventanas y al entregar agua entre dueños.
- [v31-fauna-ecologia.test.ts](v31-fauna-ecologia.test.ts). Sed, caza, pastoreo y gestación de la fauna conservan agua, carne y ración; una pareja fértil no se confunde con una amenaza.
- [v35-ecologia-estequiometria.test.ts](v35-ecologia-estequiometria.test.ts). El pastoreo deja tronco y residuo foliar; dos trayectorias de un hilo reproducen el digesto sin CUDA y con balance exacto.

### 3. Demografía, cuerpos, linaje y supervivencia

Cuerpos, hambre y sed, natalidad, linaje, senescencia y las decisiones de supervivencia. La muerte durable y la cría están aquí cuando el objeto del caso es la persona. 30 suites.

- [blocked-water-reserve.test.ts](blocked-water-reserve.test.ts). Quien no puede usar una reserva acarreada no queda atrapado intentando beberla; beber del entorno sigue posible.
- [body.test.ts](body.test.ts). Las leyes compartidas conservan la aritmética de humano, herbívoro y depredador; el descanso no borra hambre ni sed.
- [decision-c8-linaje.test.ts](decision-c8-linaje.test.ts). Decisión preregistrada de linaje: conjunción, precedencia, umbrales, contraste, identidad y fuera de muestra.
- [decision-natalidad.test.ts](decision-natalidad.test.ts). Panel de natalidad: confirmación, adopción, nivel que conserva validez y precedencia cuando faltan días o solo hay mecanismo.
- [demographic-projection.test.ts](demographic-projection.test.ts). La misma generación y edad pueden estar en etapas distintas; el censo por etapa incluye a todo humano, no solo a la cámara.
- [demography-causa-sorteo.test.ts](demography-causa-sorteo.test.ts). Una muerte por sorteo con hambre, sed o exposición sostenidas se atribuye a la privación; un viejo sano muere de senescencia.
- [demography.test.ts](demography.test.ts). Los cuerpos jóvenes sanos no tienen mortalidad inventada; el cobijo evita la lesión por exposición y la comida no la quita por su cuenta.
- [family-forage-contention.test.ts](family-forage-contention.test.ts). La reserva familiar autónoma evita a un trabajador visible que va por delante y paga la alternativa.
- [family-forage-planning.test.ts](family-forage-planning.test.ts). La provisión familiar paga una cosecha pequeña; sin comida, sin pareja, sin localidad o con ruta no rentable, el motivo se rechaza.
- [family.test.ts](family.test.ts). La preparación para concebir consulta la puerta demográfica y no el inventario; el enfriamiento se hereda en su frontera inclusiva.
- [founder-expression.test.ts](founder-expression.test.ts). Los fundadores de ficción expresan sus alelos heredados igual que los descendientes, en cuatro semillas.
- [genetics.test.ts](genetics.test.ts). Varianza cero reproduce el genoma base bit a bit; una varianza positiva genera diversidad y heterocigosis con rasgos reales.
- [hogar-trabajo.test.ts](hogar-trabajo.test.ts). La ley de hogar y trabajo, apagada, no cambia el mundo; encendida, cambia un hogar agotado por un lugar visible con trabajo.
- [lifecycle-persistence.test.ts](lifecycle-persistence.test.ts). La muerte es durable, los autores de referencia sobreviven y un reinicio no resucita un cuerpo.
- [lineage-numeric-identity.test.ts](lineage-numeric-identity.test.ts). La identidad numérica del linaje rechaza el cero con signo distinto y conserva la equivalencia si se reordenan propiedades.
- [lineage.test.ts](lineage.test.ts). Las muertes simultáneas archivan identidad y posición de cada persona; el cobijo indexado coincide con el filtro original.
- [natalidad-local.test.ts](natalidad-local.test.ts). Una aldea dentro del radio no supera el cupo local; aldeas separadas por más de 32 celdas conciben cada una el suyo.
- [ola-n-natalidad.test.ts](ola-n-natalidad.test.ts). La primera causa de la natalidad sigue el orden de la ley; la clave de un id es estable, entera y distinta de cero.
- [senescencia.test.ts](senescencia.test.ts). La edad máxima es un umbral de riesgo, no un decreto de muerte; las llamadas de un tick coinciden para el mismo cuerpo.
- [survival-audit.test.ts](survival-audit.test.ts). La auditoría de supervivencia no muta, es contigua y rechaza truncados, duplicados y ticks que no avanzan.
- [survival-decisions.test.ts](survival-decisions.test.ts). La sed severa sin reserva visible motiva una búsqueda local pagada; el agua fuera de la percepción no dirige el primer paso.
- [survival-risk.test.ts](survival-risk.test.ts). Quien tiene hambre come lo disponible en vez de descansar por una recuperación de energía imposible.
- [v18-demografia-perf.test.ts](v18-demografia-perf.test.ts). Demografía y linaje sin picos: determinismo bit a bit frente a una referencia que no depende del código optimizado.
- [v23-crianza-intentos.test.ts](v23-crianza-intentos.test.ts). La cría recibe la ración por el intento de dar y bebe de la celda el agua que puede convertir en tejido.
- [v23-escucha-mundo.test.ts](v23-escucha-mundo.test.ts). Escucha en un mundo entero: genoma de ocho genes, carga de un mundo viejo, proyección al cliente y un mensaje oído de verdad.
- [v23-escucha.test.ts](v23-escucha.test.ts). El octavo gen es la escucha; la ley de oír escala con su cuadrado, la calma y la audibilidad, sin umbrales.
- [v23-muerte-residencia.test.ts](v23-muerte-residencia.test.ts). La muerte de una persona o de fauna deja el cadáver y la carga en la celda material aunque la página esté retirada.
- [v24-demo-agua.test.ts](v24-demo-agua.test.ts). La consulta de agua suma la cisterna de la vista y el inventario material; sin agua material una charca no da sorbo ni alivio.
- [v30-1-crecimiento-crias.test.ts](v30-1-crecimiento-crias.test.ts). Regresión del crecimiento de las crías: el apetito de tejido y el hambre no se confunden en el peso del recién nacido.
- [water-search-progress.test.ts](water-search-progress.test.ts). La búsqueda urgente de agua recorre hitos locales y bebe solo al llegar; una fuente visible, un obstáculo o una orden interrumpen el viaje.

### 4. Sociedad, comunidades, cultura y trueque

Comunidades, vínculos, cultura, cooperación y trueque. La conservación de materia aparece cuando el caso comprueba que el acto social no la rompe. 25 suites.

- [com-d.test.ts](com-d.test.ts). La disolución social solo admite 0 o 1; una comunidad con un mortal o menos se disuelve aunque estén S e I.
- [comunidades-vivas.test.ts](comunidades-vivas.test.ts). Con radio de convivencia las comunidades cambian y el mundo sigue válido; sin lugar, tope o núcleo de tres no hay fisión.
- [conflicto-legible.test.ts](conflicto-legible.test.ts). Con la memoria de disputa en cero el mundo se repite; cede quien menos lo necesita y al paso siguiente va a otra fuente.
- [cultura-equivalencia.test.ts](cultura-equivalencia.test.ts). Un producto funcionalmente distinto no cuenta como redescubrimiento; sin proceso material terminado no hay rescate gratis.
- [cultural-transmission.test.ts](cultural-transmission.test.ts). Enseñar una receta exige materia observable y localidad; el procedimiento aprendido se usa con trabajo pagado y stock consumido.
- [diversidad.test.ts](diversidad.test.ts). El vector de conducta tiene dimensión fija y norma L2; dos clones de conducta quedan a distancia cero.
- [ley-aptitud.test.ts](ley-aptitud.test.ts). Con aptitud en cero el mundo es reproducible; el parámetro queda acotado y una instantánea sin la clave lo completa en cero.
- [leyes-candidatas.test.ts](leyes-candidatas.test.ts). La habituación cambia el mundo sin reducir la diversidad; necesidad, escasez y distancia tienen que admitir el mismo reclamo.
- [ola-act-susurros.test.ts](ola-act-susurros.test.ts). Los susurros sobre el arreglo coinciden con el paso escalar; el radio espacial es donde la voz cae al umbral audible.
- [ola-m5-aplicar.test.ts](ola-m5-aplicar.test.ts). Un dar repetido se abona una vez; si el destinatario muere, la garantía queda en el suelo de su última celda.
- [ola-m5-interacciones.test.ts](ola-m5-interacciones.test.ts). S e I leen la misma compañía publicada; el vínculo de I llega por el buzón de su dueño.
- [ola-n-cohesion.test.ts](ola-n-cohesion.test.ts). El tirón de cohesión crece con la distancia y satura; la memoria del agua no queda por encima de la sed que busca.
- [ola-s-comunidades.test.ts](ola-s-comunidades.test.ts). Una tira de tríadas es una comunidad y una cadena suelta no; hacen falta reciprocidad y tres mortales.
- [society-perf-parity.test.ts](society-perf-parity.test.ts). La salida social lineal coincide bit a bit con la referencia cuadrática, también en la frontera del umbral.
- [society.test.ts](society.test.ts). La sed consume un stock visible finito; cazar exige trabajo y debita un animal real antes de producir comida finita.
- [technology-society.test.ts](technology-society.test.ts). La sociedad enseña una receta practicada, anota la causa y cobra al maestro una vez; el intercambio exige demanda, pago y posesión real.
- [v16-cultura-perf.test.ts](v16-cultura-perf.test.ts). Especiación cultural bidireccional y coste de la cooperación; con la ley en cero el histórico se conserva bit a bit.
- [v16-emergencia-core.test.ts](v16-emergencia-core.test.ts). Paridad bit a bit con las leyes en cero y los desbloqueos de subsistencia, reencuentro de S e I, política autónoma y agua acarreada.
- [v17-emergencia-largo-plazo.test.ts](v17-emergencia-largo-plazo.test.ts). Desvío costero idéntico en uno y cuatro hilos, y peregrinación de S e I de varios días sin tocar sus recuerdos.
- [v17-sociedad-fision.test.ts](v17-sociedad-fision.test.ts). Fisión orgánica frente a mega-comunidades, deriva bidireccional de la custodia y nombres de comunidad sin colisiones.
- [v18-sociedad-fision-estabilidad.test.ts](v18-sociedad-fision-estabilidad.test.ts). La fisión de comunidades se mantiene en la misma revisión y no vuelve a concentrar a la gente en el círculo de origen.
- [v25-p2-economia-caza-fauna.test.ts](v25-p2-economia-caza-fauna.test.ts). Caza con rastro y carne real, ayuda de obra que solo cuenta si avanza, y trueque atómico del mismo dueño con balance cerrado.
- [v26-social-tecnico-fisico.test.ts](v26-social-tecnico-fisico.test.ts). La especialización se publica, la obra se desgasta y se repara, y el trueque entre dos dueños liquida materia y calor una sola vez.
- [v36-ecologia-social.test.ts](v36-ecologia-social.test.ts). Forraje, saciedad, caza, convivencia y ayuda en obra conservan átomos y calor; un vínculo unilateral no cuenta como apoyo.
- [v36-trueque-fisico.test.ts](v36-trueque-fisico.test.ts). El trueque físico, en el mismo dueño y entre dueños, cambia bienes con conservación exacta, alcance limitado y anti-ping-pong.

### 5. Construcción, planos, obras y tecnología

Techos, obras, caminos, piezas, catálogo, diario y archivo tecnológico. 40 suites.

- [catalogo-indices.test.ts](catalogo-indices.test.ts). Los índices del catálogo tecnológico resuelven lo pendiente y la ventana residente por identidad y longitud de cada arreglo.
- [construction-decisions.test.ts](construction-decisions.test.ts). La construcción autónoma sirve un techo que falta y no duplica uno equivalente; el desgaste moderado elige una reparación pagada.
- [construction-demand.test.ts](construction-demand.test.ts). Un techo local reutilizable quita la oportunidad marginal; el desgaste ordinario no financia un duplicado.
- [cultural-chain.test.ts](cultural-chain.test.ts). Un procedimiento conocido motiva aprender su intermedio pagado antes de fabricar; una receta final olvidada no crea esa demanda.
- [inventions.test.ts](inventions.test.ts). La gramática y el coste deciden las capacidades; la construcción cobra el genotipo elegido una vez, sin agua ni comida iniciales.
- [journal-caps.test.ts](journal-caps.test.ts). Los topes nuevos del diario tecnológico quedan por encima de los antiguos, en la misma razón; la alerta salta en el 75 %.
- [ola-t1-tecnica.test.ts](ola-t1-tecnica.test.ts). Una receta va y vuelve por sus bytes canónicos; el registro da el mismo id a la misma receta.
- [ola-t2-piezas.test.ts](ola-t2-piezas.test.ts). La misma materia protege, guarda o calienta según forma y temperatura; colocar conserva átomos y calor.
- [organization.test.ts](organization.test.ts). Un componente fuertemente conexo con una entrada inalcanzable no es comida generada ni un conjunto autocatalítico.
- [technology-archive-catalogue.test.ts](technology-archive-catalogue.test.ts). La admisión de novedad toma la etiqueta de funciones anteriores; la novedad legada solo se conserva en la primera ocurrencia.
- [technology-archive-load.test.ts](technology-archive-load.test.ts). Un sufijo fallido no deja un certificado parcial usable ni muta el mapa de novedad.
- [technology-archive.test.ts](technology-archive.test.ts). La instalación del esquema del archivo tecnológico es explícita, idempotente y propiedad de la transacción que llama.
- [technology-catalogue-runtime.test.ts](technology-catalogue-runtime.test.ts). Un archivo frío resuelve programas conocidos sin enseñar a los observadores ni pararse en una caché de dos entradas.
- [technology-catalogue.test.ts](technology-catalogue.test.ts). Las etiquetas de novedad siguen el historial pagado aunque la función salga de la caché residente.
- [technology-checkpoint.test.ts](technology-checkpoint.test.ts). Crear el mundo registra los inventarios en la frontera inicial sin conceder flujo retrospectivo.
- [technology-dependency-planning.test.ts](technology-dependency-planning.test.ts). Un plan finito de tres etapas elige la hoja físicamente lista y reserva combustible y material reales.
- [technology-journal.test.ts](technology-journal.test.ts). Preparar un commit deja la cola de reintento intacta hasta el éxito explícito; un recibo no reescribe una observación ya comprometida.
- [technology-memory.test.ts](technology-memory.test.ts). Admitir y recordar ordena instrucciones por recencia sin duplicados; tocar solo refresca una receta ya conocida.
- [technology-water-planning.test.ts](technology-water-planning.test.ts). Sin contención o sin fuente local no hay preparación, llenado ni utilidad del agua almacenada.
- [technology-water.test.ts](technology-water.test.ts). La sed severa bebe una reserva acarreada pagada antes de buscar un vecindario vacío.
- [technology-world-context.test.ts](technology-world-context.test.ts). Un mundo clonado puede completar una fabricación pagada en frío con su contexto implícito.
- [technology.test.ts](technology.test.ts). Las ocho leyes primitivas conservan cada material, incluidos el intento fallido y el residuo térmico.
- [tecnologia-complejidad.test.ts](tecnologia-complejidad.test.ts). Perfiles funcionales en orden canónico e integración con un lote real; una receta compuesta no es una mutación lineal.
- [tecnologia-estabilidad.test.ts](tecnologia-estabilidad.test.ts). El digesto canónico se repite en dos semillas a 1200 pasos; la dosis cuántica iguala propuestas de masa desgastada vecinas.
- [v16-insulation-demography.test.ts](v16-insulation-demography.test.ts). El abrigo portátil, con los efectos de herramienta activos, reduce el daño de la lluvia con desgaste material real.
- [v16-tecnologia-cualitativa.test.ts](v16-tecnologia-cualitativa.test.ts). La mejora local exige novedad funcional genuina y no acepta lotes inertes.
- [v18-tech-fauna-perf.test.ts](v18-tech-fauna-perf.test.ts). Paridad bit a bit de tecnología, memoria de recetas, fauna y JSON exacto frente a la referencia anterior.
- [v18-w2-archive-perf.test.ts](v18-w2-archive-perf.test.ts). Validadores del archivo tecnológico sin alocaciones de más, memoria de referencias atada a la generación y recibos en una sola lectura.
- [v18-w2-inventions-ckpt-perf.test.ts](v18-w2-inventions-ckpt-perf.test.ts). Paridad bit a bit de invenciones, punto de apertura tecnológico y stock de ejecución, incluidos los rechazos cerrados.
- [v19-phase2-bt.test.ts](v19-phase2-bt.test.ts). La construcción modular y las obras por propiedades conservan masa, trabajo pagado y la trayectoria local con los interruptores apagados.
- [v20-polyomino-synergy.test.ts](v20-polyomino-synergy.test.ts). El crecimiento en poliominós y las sinergias conservan celdas, costes enteros y stocks; la validación estricta rechaza masas mal formadas.
- [v20-roads.test.ts](v20-roads.test.ts). Los caminos físicos reducen el esfuerzo real de caminar y de consolidar empedrado, con paridad a 0 ULP frente al control.
- [v23-topes-tecnica.test.ts](v23-topes-tecnica.test.ts). Con la técnica activa, el guardado conserva cientos de recetas, recuerdos y fórmulas por encima del presupuesto anterior del catálogo.
- [v24-camino-material.test.ts](v24-camino-material.test.ts). La piedra colocada cambia la ruta y reduce el trabajo corporal del mismo paso.
- [v24-cobijo-material.test.ts](v24-cobijo-material.test.ts). Las piezas de cobijo reducen el daño de lluvia; la persona las alcanza desde la celda contigua y la sonda no altera el balance.
- [v30-cantera.test.ts](v30-cantera.test.ts). Una obra nueva acarrea roca a dos o tres celdas, paga el esfuerzo y no abre otra mientras haya una sin terminar a la vista.
- [v30-exploracion-obra.test.ts](v30-exploracion-obra.test.ts). Explorar reparte destinos sin desempate léxico, prefiere el agua visible y el rumbo es determinista en semilla, persona y tick.
- [v31-rendimiento-refugios.test.ts](v31-rendimiento-refugios.test.ts). Ninguna obra queda registrada sin una pieza asentada o en preparación.
- [v36-planos-legado.test.ts](v36-planos-legado.test.ts). El legado de un plano nacido en otro dueño se archiva al reunir y se recupera sin reencolar la baja.
- [v36-planos-obras.test.ts](v36-planos-obras.test.ts). Planos de obra y obras materiales conservan calor, piedra y el saldo del mundo.

### 6. Motor multi-dueño, paralelismo y GPU nativa

Dueños, buzones, frente, SoA, piscinas, percepción y el addon CUDA. La ecología y la materia entran aquí cuando el caso es el reparto o la paridad entre hilos y GPU. 106 suites.

- [compute-ecology.test.ts](compute-ecology.test.ts). Si falta Python, el alta de GPU se rechaza y limpia solo a su hijo; la contrapresión y el cierre no escalan a otro proceso.
- [desalojo.test.ts](desalojo.test.ts). Sin presupuesto, desalojar chunks fríos no hace nada; el orden es distancia, tick y clave, y nunca toca el halo.
- [digesto-regiones.test.ts](digesto-regiones.test.ts). La máscara sucia visita solo páginas tocadas bajo un certificado de topología; una máscara vacía resume los globales sin leer teselas activas.
- [digesto-validacion.test.ts](digesto-validacion.test.ts). El digesto en flujo rechaza entradas no soportadas y valores no finitos, y lee cada ranura larga una sola vez.
- [digesto.test.ts](digesto.test.ts). El digesto canónico ignora el orden de inserción, conserva las ranuras de persona y rechaza no finitos, incluido el cero con signo.
- [ecology-paralela.test.ts](ecology-paralela.test.ts). La ecología literal en paralelo conserva agua en bordes, disperso y negativos, con la geometría y los hilos del caso.
- [fauna-soa-fast.test.ts](fauna-soa-fast.test.ts). El lector residente de fauna exige certificado y falla cerrado ante reflexión, topología ajena o un worker ya desconectado.
- [fraccion-serial.test.ts](fraccion-serial.test.ts). La fracción serial mide tiempos de pared y de worker fuera del mundo: no entra en una fórmula ni cambia un cálculo.
- [gpu-autoprueba.test.ts](gpu-autoprueba.test.ts). La autoprueba sintética cubre bioma, rasgo, vecino cardinal y cuenca con signo; sin CUDA el arranque no es fatal.
- [gpu-incremental-page-sync.test.ts](gpu-incremental-page-sync.test.ts). El puente GPU residente sincroniza solo las páginas cuya versión cambió, no el mundo entero en cada exploración.
- [gpu-percibir.test.ts](gpu-percibir.test.ts). El canal de memoria compartida cubre subvista, cola y crecimiento; cerrar o matar no deja Python ni segmentos huérfanos.
- [gpu-puente.test.ts](gpu-puente.test.ts). La GPU residente sube disperso por debajo del tope por paso y mide subida y bajada por separado.
- [hardware-auto-motor.test.ts](hardware-auto-motor.test.ts). El parseo de índices de GPU deduplica y descarta basura; la detección del anfitrión usa una sonda determinista sin tocar la GPU real.
- [motor-buzones.test.ts](motor-buzones.test.ts). Cada cola del motor se enruta por tipo y por fase, y se vacía solo en su fase, por su dueño y sin reentrar.
- [motor-crecimiento.test.ts](motor-crecimiento.test.ts). Una arena compartida solo crece desde su coordinador, en bloques; agotarla fuera de la fase inicial es fatal.
- [motor-fallos.test.ts](motor-fallos.test.ts). Con un hilo las fases corren en quien llama; la piscina persistente reutiliza los mismos hilos en cada fase.
- [motor-frente.test.ts](motor-frente.test.ts). El frente conserva el tick mientras cada dueño escribe el siguiente; una referencia caduca al morir y el slot se reutiliza tras la cuarentena.
- [motor-registro.test.ts](motor-registro.test.ts). El registro compartido que supera su tope es fatal.
- [ola-g-percepcion.test.ts](ola-g-percepcion.test.ts). La percepción recibe rutas y transitabilidad; una página marcada vuelve a subir solo las columnas que cambiaron.
- [ola-m4a-motor.test.ts](ola-m4a-motor.test.ts). El código de Morton ordena por cuadrantes y cubre el dominio entero; el reparto corta ese orden en tramos contiguos.
- [ola-m5-vecinos.test.ts](ola-m5-vecinos.test.ts). Las consultas del frente coinciden con la fuerza bruta entre páginas; un tick nuevo reconstruye el índice.
- [ola-m6-fotograma.test.ts](ola-m6-fotograma.test.ts). Créditos, cadencia, páginas sucias y sucesos sobreviven a los saltos; una fila cedida se graba una vez.
- [ola-m6-proyeccion.test.ts](ola-m6-proyeccion.test.ts). La proyección llama a los ganchos sobre vistas rellenas y solo con ley y contexto.
- [ola-m7-rebalanceo.test.ts](ola-m7-rebalanceo.test.ts). El desequilibrio mide el máximo sobre la media; repartir deja tramos contiguos y todo chunk con dueño válido.
- [paralelo-ecologia.test.ts](paralelo-ecologia.test.ts). Un hilo conserva el algoritmo de ecología, incluidos campos opcionales y el cero con signo; varios hilos dejan los mismos bytes.
- [paralelo-piscina-adaptador.test.ts](paralelo-piscina-adaptador.test.ts). El bootstrap que viaja al supervisor tiene sintaxis válida; los workers persistentes calculan el mismo Float64, una llamada por cola.
- [paralelo-piscina-fatal.test.ts](paralelo-piscina-fatal.test.ts). Un import o un export inválido se informa por memoria compartida y detiene a todos los hijos.
- [perf-personas-core-parity.test.ts](perf-personas-core-parity.test.ts). El núcleo de personas conserva ventanas retenidas, toques anidados, vuelcos del mutador y limpieza si hay una excepción.
- [perfil-fases.test.ts](perfil-fases.test.ts). El paso mide sus fases con el reloj inyectado, nunca con el reloj de pared dentro del mundo.
- [politica-evolutiva.test.ts](politica-evolutiva.test.ts). Topología fija en Float64, activación racional, varianza sembrada de los fundadores y ningún azar del proceso.
- [politica-gpu-residente.test.ts](politica-gpu-residente.test.ts). Sin compilador ni acelerador el backend de CPU es honesto y la paridad es exacta; un worker que muere cae al mismo resultado.
- [politica-obs-fast.test.ts](politica-obs-fast.test.ts). La clave entera de celda es biyectiva en el dominio admisible; la observación local coincide bit a bit con el bucle original.
- [propiedades-mundo.test.ts](propiedades-mundo.test.ts). La misma semilla explícita en un tick produce el mismo digesto en dos corridas.
- [rejilla.test.ts](rejilla.test.ts). Las consultas de la rejilla reproducen el filtro por slot; fuera de ámbito se recorre en lineal y se ven posiciones mutadas a mano.
- [rendimiento-identidad.test.ts](rendimiento-identidad.test.ts). Las optimizaciones del paso solo son admisibles si el mundo de un hilo sigue repitiendo el digesto canónico.
- [restauracion-paso.test.ts](restauracion-paso.test.ts). Con el clon por paso apagado, el punto de restauración sostiene la atomicidad y la puerta sigue siendo el digesto canónico.
- [soa-mutaciones.test.ts](soa-mutaciones.test.ts). El registro de mutaciones del terreno drena en proporción a lo tocado y deduplica altas y bajas reales.
- [soa-terreno-paralelo.test.ts](soa-terreno-paralelo.test.ts). Materializar residentes ocurre antes de cargar otra foto o reutilizar la ranura; desligar conserva la madera o la vida creadas después.
- [soa-terreno.test.ts](soa-terreno.test.ts). Empaquetar y desempaquetar un mundo real conserva el digesto, el cero con signo, los huecos y las regiones negativas.
- [soa-topologia-residente.test.ts](soa-topologia-residente.test.ts). La topología residente tiene respaldo privado, referencias públicas estables y recupera el certificado al vaciar o reponer.
- [spatial-escala.test.ts](spatial-escala.test.ts). La lectura por tesela responde lo mismo que el mapa de claves; si un arreglo no cumple, se cae a la rejilla de siempre.
- [v12-full-hardware-evolution.test.ts](v12-full-hardware-evolution.test.ts). Evolución abierta al hardware del anfitrión: paridad serie y partición, estadística CPU–GPU y natalidad local sin techo de comunidades.
- [v12-perf-fastpaths.test.ts](v12-perf-fastpaths.test.ts). Paridad exacta de los atajos residentes de fauna, del agrupador de política y de un paso con topología residente.
- [v18-chunk-spikes.test.ts](v18-chunk-spikes.test.ts). Paridad a 0 ULP del mundo residente frente al plano en altas, retiros y reanimaciones, con índices que fallan cerrados.
- [v18-org-stats-perf.test.ts](v18-org-stats-perf.test.ts). Proyección, estadísticas y organización en mundos masivos conservan el resultado a 0 ULP sin alocar por tesela o habitante.
- [v18-r3-scale-parity.test.ts](v18-r3-scale-parity.test.ts). El retiro certificado de bloques conserva lecturas y capacidad de fauna, y falla cerrado si hubo mutación externa.
- [v18-w2-choose-fast.test.ts](v18-w2-choose-fast.test.ts). La búsqueda de tesela, el filtro cercano y la elección conservan el resultado a 0 ULP en un hilo.
- [v18-w2-stats-soa.test.ts](v18-w2-stats-soa.test.ts). Estadísticas y agua leen los arreglos residentes en vez de disparar el accesor de terreno tesela a tesela.
- [v22-seasonal-gpu-ecology.test.ts](v22-seasonal-gpu-ecology.test.ts). La ecología estacional despachada a hilos y a la GPU dual queda a 0 ULP del bucle en serie.
- [v22-world-hotpaths.test.ts](v22-world-hotpaths.test.ts). Un hilo y una semilla fija reproducen el mundo, y se diagnostican los costes de invención y censo en una escena grande.
- [v23-contratos.test.ts](v23-contratos.test.ts). Los contratos de motor, materia, naturaleza, cinta y fotograma no se solapan y conservan la física y el frente publicados.
- [v23-decision-percepcion.test.ts](v23-decision-percepcion.test.ts). La percepción repartida coincide entre hilos y con el estado vivo; una respuesta de otro despacho no entra en el frente.
- [v23-decision-reparto-ecologia.test.ts](v23-decision-reparto-ecologia.test.ts). Un paso de ecología partido en tramos contiguos de páginas da lo mismo que el paso entero.
- [v23-motor-carga-rocosa.test.ts](v23-motor-carga-rocosa.test.ts). La roca a cuestas cambia de dueño con la persona y, al reabrir un guardado, no vuelve a una celda del suelo.
- [v23-motor-cesion-materia.test.ts](v23-motor-cesion-materia.test.ts). Una página que vuelve a su dueño conserva la roca que queda, y el fuego sigue consumiendo madera tras la cesión.
- [v23-motor-despacho.test.ts](v23-motor-despacho.test.ts). La piscina del motor, con hilos y GPU, da el mismo mundo que un solo hilo.
- [v23-motor-fotograma-retirada.test.ts](v23-motor-fotograma-retirada.test.ts). El fotograma de dos dueños deja fuera una página y su fauna cuando se archivan.
- [v23-motor-frontera.test.ts](v23-motor-frontera.test.ts). La fauna cruza la frontera entre dueños sin exceder el área de la celda de destino.
- [v23-motor-garantias-durables.test.ts](v23-motor-garantias-durables.test.ts). Las garantías durables reencaminan por identificador, no repiten una entrega y devuelven lo que sigue en vuelo.
- [v23-motor-guardado-carga.test.ts](v23-motor-guardado-carga.test.ts). El guardado completo repone los lotes a cuestas por encima del tope escalar.
- [v23-motor-guardado-global.test.ts](v23-motor-guardado-global.test.ts). El guardado repartido entre dueños conserva la comunidad tras la baja de un miembro remoto.
- [v23-motor-guardado-planos.test.ts](v23-motor-guardado-planos.test.ts). Dos dueños que ensayan la misma planta solo publican el primer plano.
- [v23-motor-guardia.test.ts](v23-motor-guardia.test.ts). El motor conserva el orden de Morton de las páginas, su dominio entero y las garantías del integrador anterior.
- [v23-motor-reserva.test.ts](v23-motor-reserva.test.ts). La arena reserva de una vez todos los chunks que se activan en la misma barrera.
- [v23-motor-trabajo.test.ts](v23-motor-trabajo.test.ts). Trabajo, cobijo, herencia y bebida pagan materia real del cuerpo, y el guardado admite un pago parcial.
- [v23-reproducible.test.ts](v23-reproducible.test.ts). El modo de un solo dueño, un hilo y sin GPU, con semilla explícita, sigue siendo reproducible.
- [v24-agenda-territorial.test.ts](v24-agenda-territorial.test.ts). La agenda territorial deduplica vencimientos, ordena por tick, región y evento, y no repite una reactivación ya confirmada.
- [v24-apertura-lineal.test.ts](v24-apertura-lineal.test.ts). El reparto lineal de apertura conserva mensajes, orden por colección y fronteras de chunk.
- [v24-base-pesos-corte.test.ts](v24-base-pesos-corte.test.ts). La base de pesos se publica tras el acuse, acepta la referencia bit a bit y rechaza cruces y referencias viejas.
- [v24-cadencia-eco.test.ts](v24-cadencia-eco.test.ts). La cadencia material conserva el orden del barrido al cambiar páginas o periodo.
- [v24-corte-binario-traspaso.test.ts](v24-corte-binario-traspaso.test.ts). El corte retirado transfiere sus buffers y conserva las filas verificadas en el orden de los dueños.
- [v24-fauna-corte-directa.test.ts](v24-fauna-corte-directa.test.ts). La recepción directa de fauna rechaza claves repetidas y sella fauna o teselas de dos dueños byte a byte.
- [v24-fauna-mensajes.test.ts](v24-fauna-mensajes.test.ts). Los mensajes de fauna del corte conservan el signo, aplican la guarda sin pérdida y rechazan sobres incoherentes.
- [v24-foto-transferible.test.ts](v24-foto-transferible.test.ts). El puerto mueve los bloques completos de la foto, drena duplicados y la entrega antes de pedir otro corte por el mismo canal.
- [v24-fotograma-duenos.test.ts](v24-fotograma-duenos.test.ts). La emisión de fotograma por dueños iguala al camino reunido y no da bajas espurias al cruzar fauna.
- [v24-gpu-coste.test.ts](v24-gpu-coste.test.ts). El coste de pared de la percepción GPU cambia con la carga; una respuesta de otro despacho se recupera en CPU.
- [v24-gpu-duenos.test.ts](v24-gpu-duenos.test.ts). La percepción GPU entre dueños descarta respuestas incoherentes sin perder el tick ni la época.
- [v24-indice-frente.test.ts](v24-indice-frente.test.ts). El índice de identificadores del frente se publica con él y sigue las bajas, las cesiones y el reúso de ranuras.
- [v24-indice-uid.test.ts](v24-indice-uid.test.ts). El índice de identificadores coincide con el mapa en colisiones y claves límite, y comprueba el alta antes de escribir.
- [v24-motor-carga-chunks.test.ts](v24-motor-carga-chunks.test.ts). La muestra de carga expone el frente confirmado, la cobertura por dueño y la coherencia con el punto de control.
- [v24-motor-confirmar-guardado.test.ts](v24-motor-confirmar-guardado.test.ts). Confirmar el guardado vivo cubre dueños, garantías en vuelo y fallos parciales sin duplicar el gesto.
- [v24-motor-corte-transferible.test.ts](v24-motor-corte-transferible.test.ts). El corte transferible lleva mensajes por dueño, fauna exacta y bytes de materia, y reabre desde el último corte durable.
- [v24-motor-cronica.test.ts](v24-motor-cronica.test.ts). La crónica de dos dueños asienta sucesos sin rebote entre ticks y no duplica las muestras de historia.
- [v24-motor-localidad.test.ts](v24-motor-localidad.test.ts). El reparto local cubre el orden de Morton, el transpuesto, el halo entre dominios y la cesión de chunks.
- [v24-motor-perfil-cpu1.test.ts](v24-motor-perfil-cpu1.test.ts). El perfil en una CPU compara las fases del paso material con el paso directo, sin leyes en la telemetría histórica.
- [v24-motor-perfil-paso.test.ts](v24-motor-perfil-paso.test.ts). El perfil de paso y el banco de GPU exponen época, fases por dueño y los desvíos esperados si la GPU se degrada.
- [v24-personas-corte-directas.test.ts](v24-personas-corte-directas.test.ts). El corte directo de personas exige la forma acordada y rechaza bytes, pesos o recuentos incoherentes.
- [v24-reparto-inicial.test.ts](v24-reparto-inicial.test.ts). El peso del reparto inicial cuenta solo personas en páginas residentes.
- [v24-reserva-materia.test.ts](v24-reserva-materia.test.ts). La reserva de materia tiene tope virtual por memoria, grupo de control y referencias, sin comprometer la arena del anfitrión.
- [v24-rutas-locales.test.ts](v24-rutas-locales.test.ts). Las rutas locales respetan orden, empates, límite y teselas de frontera, también con terreno reentrante.
- [v24-san-2-cruce-duenos.test.ts](v24-san-2-cruce-duenos.test.ts). Con dos y cuatro dueños, una persona junto a la frontera cruza, vuelve y conserva cuerpo y carga sin duplicarse.
- [v24-vecinos-localidad.test.ts](v24-vecinos-localidad.test.ts). El radio corto de vecinos conserva el orden entre páginas y ranuras; un frente nuevo descarta subceldas viejas.
- [v25-p0-buzones-observabilidad.test.ts](v25-p0-buzones-observabilidad.test.ts). Los buzones conservan materia y terreno con varios dueños, reenvían en cruz y cuentan la presa abatida una sola vez.
- [v25-p0-organismos-cli.test.ts](v25-p0-organismos-cli.test.ts). El alta de un organismo cedido se sella y publica al cerrar el paso, sobrevive al crecimiento y valida la materia de GPU.
- [v26-ritmo-rebalanceo-salvedades.test.ts](v26-ritmo-rebalanceo-salvedades.test.ts). El rebalanceo usa el peso de página; el rastro de caza sobrevive al corte y el trueque usa el mismo cupo en ambos sentidos.
- [v32-eco-lpt-rebalanceo.test.ts](v32-eco-lpt-rebalanceo.test.ts). La fase material de cada página depende solo de sus coordenadas, y el rebalanceo separa entre dueños las páginas que coinciden.
- [v32-gpu-nativo-carga.test.ts](v32-gpu-nativo-carga.test.ts). El addon CUDA nativo carga, lista dispositivos y rechaza un ABI, un rango o un buffer que no es memoria compartida.
- [v32-gpu-nativo-degradacion.test.ts](v32-gpu-nativo-degradacion.test.ts). Sin CUDA usable, listar y abrir degradan sin lanzar; el coste cede a CPU por latencia, error o memoria y se rearma tras la sonda.
- [v32-gpu-nativo-staging.test.ts](v32-gpu-nativo-staging.test.ts). El doble búfer alinea la memoria compartida y publica la versión solo al completar el evento CUDA.
- [v32-percepcion-gpu-paridad.test.ts](v32-percepcion-gpu-paridad.test.ts). La percepción en GPU y en CPU toma la misma decisión; el anfitrión rechaza parches fuera de capacidad.
- [v32-percepcion-gpu-respaldo.test.ts](v32-percepcion-gpu-respaldo.test.ts). Ante un fallo de CUDA, memoria, ecología inválida o candidata corrupta, la percepción cae a CPU en el mismo tick.
- [v32-percepcion-gpu-umbral.test.ts](v32-percepcion-gpu-umbral.test.ts). Por debajo del mínimo de filas no hay contexto CUDA; el lote maduro abre la GPU y cede si la pared supera a la CPU.
- [v35-percepcion-ventana.test.ts](v35-percepcion-ventana.test.ts). La ventana de percepción de fauna coincide con el terreno en bordes, huecos y radios grandes.
- [v35-reunir-tecnologia.test.ts](v35-reunir-tecnologia.test.ts). Reunir tecnología no pierde las palabras del mapa de funciones que cambió un dueño.
- [v36-perf-coordinador.test.ts](v36-perf-coordinador.test.ts). La carga fija del coordinador descarga páginas sin subir el máximo efectivo, y el corte concurrente conserva el punto de control del mismo tick.
- [world.test.ts](world.test.ts). La misma semilla y el generador persistido reproducen el estado; agua, luz, comida, fatiga, memoria, cultura y gestos cambian cuerpos y rutas.

### 7. Servidor, store, persistencia, cinta DVR y red/WS

HTTP, WebSocket, instantáneas, SQLite, respaldos, admisión de límites y la cinta. El cliente que solo reproduce esa cinta está en la sección siguiente. 114 suites.

- [archive.test.ts](archive.test.ts). Una versión archivada restaura el terreno editado en el último tick permitido; un mundo legado rechaza stocks de tamaño material antes de reactivar.
- [backup-cli.test.ts](backup-cli.test.ts). El CLI de respaldo conserva un esquema de servicio más viejo y no altera los bytes de origen.
- [backup-copy-validation.test.ts](backup-copy-validation.test.ts). La copia se verifica con el WAL vivo, conserva archivos y rechaza una copia terminada que no es válida en semántica.
- [backup-lazy-archives.test.ts](backup-lazy-archives.test.ts). Después de copiar, el respaldo valida cada registro de archivo perezoso.
- [banco-red.test.ts](banco-red.test.ts). El banco de red valida sus argumentos y el desglose por campo suma el total del estado dentro de la tolerancia.
- [censo-servidor.test.ts](censo-servidor.test.ts). La proyección del mundo recorta lo que viaja; las comunidades van con el censo.
- [chronicle-store.test.ts](chronicle-store.test.ts). Un tick físico válido archiva su ráfaga completa; un commit fallido conserva colas y filas, y el acuse del clon ocurre una vez.
- [clon-acotado.test.ts](clon-acotado.test.ts). Reactivar un chunk dormido compartido no muta el mundo confirmado ni su archivo, tampoco si el lector de archivo cachea.
- [detalle-cinta.test.ts](detalle-cinta.test.ts). El pedido de detalle es de una celda en el nivel fino y no se ofrece si el instante ya está completo o el cabezal no coincide.
- [estabilidad-persistencia.test.ts](estabilidad-persistencia.test.ts). Compactación e índices de estadísticas tecnológicas, una sola decodificación al cargar y poda de ejecuciones que sobrevive al reinicio.
- [exact-json.test.ts](exact-json.test.ts). El JSON exacto conserva la sintaxis nativa y solo cambia el token del cero con signo; si el runtime no lo soporta, la escritura falla explícita.
- [indices.test.ts](indices.test.ts). El techo del archivo conserva el barrido anterior y reutiliza las dos capas de caché dentro del mismo paso.
- [limites-anticorrupcion.test.ts](limites-anticorrupcion.test.ts). Decenas de miles de teselas y cientos de chunks conservan el digesto al reabrir; doce comunidades viajan enteras en la instantánea.
- [limites-host.test.ts](limites-host.test.ts). La fórmula de límites sale de la memoria del anfitrión y produce regiones enteras; los mínimos históricos no limitan la admisión de mundos nuevos.
- [limites-legacy-mode.test.ts](limites-legacy-mode.test.ts). Una fixture histórica era admisible antes de activar límites; un mundo nuevo declara modo de parámetros y perfil aunque use valores por defecto.
- [limites-own-properties.test.ts](limites-own-properties.test.ts). Un límite con propiedades propias se rechaza antes de asociar parámetros y no confirma la instantánea.
- [migration-params-v1.test.ts](migration-params-v1.test.ts). La migración V1 aplica las cuencas antes de generar los campos del ecosistema; unos límites mayores no relajan el rectángulo fijo.
- [observar-publico.test.ts](observar-publico.test.ts). La observación pública lee la instantánea sin alterar SQLite y detecta diferencias contra el gemelo.
- [ola-cinta-marcadores.test.ts](ola-cinta-marcadores.test.ts). La espera del inicio de transacción ocurre fuera del hilo HTTP; el marcador de navegador tiene la forma acordada.
- [ola-cinta-recuperacion.test.ts](ola-cinta-recuperacion.test.ts). Con un solo paso se reconstruye el fotograma anterior; un apéndice con origen de lectura recupera una cola incompleta.
- [ola-ps-guardado.test.ts](ola-ps-guardado.test.ts). El guardado completo paginado reabre mundo, materia, clon y épocas; exige un mundo nuevo y los dos componentes en el mismo tick.
- [ola-srv-config.test.ts](ola-srv-config.test.ts). El motor del proceso arranca con un dueño, sin GPU y con entropía; acepta el modo automático y conserva el orden de las tarjetas pedidas.
- [ola-srv-transporte.test.ts](ola-srv-transporte.test.ts). El enlace binario arranca con un crédito por ranura; el vigilante detecta un puerto sin avance de bytes aunque queden ranuras.
- [params-instantanea.test.ts](params-instantanea.test.ts). Los parámetros del mundo viajan en la instantánea y mandan al recargar; una instantánea legada sin parámetros recibe el modo histórico.
- [params.test.ts](params.test.ts). Parsear parámetros ausentes devuelve los valores por defecto, y ese objeto está congelado en profundidad.
- [projection-failure.test.ts](projection-failure.test.ts). Sin clon por paso, un fallo de guardado deja el mundo vigente intacto; un paso que falla en el sitio pausa y no se sirve a medias.
- [recuperacion.test.ts](recuperacion.test.ts). En turbo, un error a mitad del paso sin gestos descarta el mundo a medias y recarga el último guardado.
- [red-deltas.test.ts](red-deltas.test.ts). Los deltas por campo convergen tras la cuantización durante 120 pasos con ticks ecológicos.
- [reglas10-defaults.test.ts](reglas10-defaults.test.ts). Un mundo nuevo conserva las cinco leyes adoptadas; sin las claves nuevas, el parseo devuelve los valores históricos.
- [reglas11-defaults.test.ts](reglas11-defaults.test.ts). Reglas 11 adopta solo las cuatro claves sociales sobre los valores de reglas 10, y el digesto coincide con overrides explícitos.
- [rescate-respaldo.test.ts](rescate-respaldo.test.ts). Arrancar desde un respaldo se dice en la crónica, en salud y por consola; sin rescate no se inventa un respaldo.
- [respaldo.test.ts](respaldo.test.ts). El script de respaldo produce una copia que el almacén abre; si la base no existe, falla sin rescates ocultos.
- [rules-v10.test.ts](rules-v10.test.ts). Un mundo guardado en V9 se recarga conservando el estado salvo la versión, y se mantiene la corrección de los actores de fundación.
- [rules-version.test.ts](rules-version.test.ts). El salto de versión de reglas cambia solo la versión: el digesto y los parámetros persistidos siguen intactos.
- [server-v15-audit.test.ts](server-v15-audit.test.ts). Auditoría del servidor: cierre de piscinas y precedencia de la variable de mundo abierto sobre la de parámetros.
- [server.test.ts](server.test.ts). El acceso es obligatorio, el origen se impone y las proyecciones privadas excluyen el estado interno; un gesto repetido devuelve el resultado original.
- [snapshot-admission-before-tiles.test.ts](snapshot-admission-before-tiles.test.ts). El codificador en línea admite la clave antes de tocar las filas de tesela.
- [snapshot-boundary.test.ts](snapshot-boundary.test.ts). Una corrupción legible no elige en silencio un punto de control más viejo que esté sano.
- [snapshot-numbers.test.ts](snapshot-numbers.test.ts). La instantánea conserva el cero con signo en tesela, persona y comunidad.
- [snapshot-numeric-archive.test.ts](snapshot-numeric-archive.test.ts). Un chunk retirado conserva su identidad numérica tras cerrar, reabrir y activar.
- [snapshot-parts-order.test.ts](snapshot-parts-order.test.ts). El transporte paginado conserva el orden exacto de la raíz y las leyes que no son las de defecto.
- [snapshot-parts-poblacion.test.ts](snapshot-parts-poblacion.test.ts). Las partes de población respetan el cupo de texto, el orden y el cero con signo sin serializar las colecciones.
- [snapshot-parts.test.ts](snapshot-parts.test.ts). Una instantánea pequeña mantiene los bytes compactos; teselas, parámetros y el cero con signo sobreviven al archivo de solo lectura.
- [snapshot-recovery-boundary.test.ts](snapshot-recovery-boundary.test.ts). La frontera de recuperación conserva la instancia y revierte todas las tablas antes de confirmar si se revocan eventos.
- [snapshot-required-finite.test.ts](snapshot-required-finite.test.ts). Un valor no finito en un campo obligatorio no confirma ni erosiona respaldos.
- [snapshot-rules-before-pages.test.ts](snapshot-rules-before-pages.test.ts). Una versión de reglas desconocida se rechaza antes de acusar páginas que faltan.
- [snapshot-tile-fields.test.ts](snapshot-tile-fields.test.ts). La tupla de tesela sigue los campos declarados y nombra cada uno una vez; la proyección nativa conserva el signo.
- [snapshot.test.ts](snapshot.test.ts). Las instantáneas compactas dan la vuelta a cada escalar y siguen decodificando el ancho histórico de tesela.
- [statistics-cache.test.ts](statistics-cache.test.ts). Las estadísticas del mundo devuelven el mismo objeto dentro del mismo paso; el clon hereda la medición anterior.
- [store-baseline-params.test.ts](store-baseline-params.test.ts). Guardar no repara parámetros de base inválidos; la recuperación anterior al diario valida las leyes de la instantánea más nueva.
- [store-chunks-tupla.test.ts](store-chunks-tupla.test.ts). Codificar y decodificar un chunk archivado recorre todos los campos y lee el cuerpo JSON antiguo tal como era.
- [store-guardado.test.ts](store-guardado.test.ts). Reutilizar los programas SQL conserva los bytes de la instantánea; las recetas sin cambios escriben las mismas filas en cada guardado.
- [store-memoria-recetas.test.ts](store-memoria-recetas.test.ts). La memoria de recetas archivadas evita releer y verificar SQLite en cada consulta fuera de la ventana residente.
- [store-persistence.test.ts](store-persistence.test.ts). Sin ventana de poda, el archivo conserva cada suceso y cada versión de terreno; la revisión rechaza un estado que la carga rechazaría.
- [store-replay.test.ts](store-replay.test.ts). Reproducir ticks, gestos, diarios y reinicios tiene paridad canónica con el guardado completo.
- [store-technology.test.ts](store-technology.test.ts). Un almacén nuevo instala el esquema y cobertura inicial en la primera instantánea atómica, y archiva usos del mismo tick.
- [technology-retention.test.ts](technology-retention.test.ts). Con ventana de eventos, cada guardado poda recibos anteriores a la ventana y nunca por debajo de un día.
- [technology-store-catalogue.test.ts](technology-store-catalogue.test.ts). Generaciones de material pagadas consumen el producto padre y recargan ancestros en frío; un fallo SQL reintenta el acuse una vez.
- [technology-store-review.test.ts](technology-store-review.test.ts). La cabeza recién escrita se certifica solo si su anillo tecnológico coincide con el archivo.
- [teselas-corte.test.ts](teselas-corte.test.ts). Las formas opacas o con pérdida salen por el formato de corte sin leer accesores; el receptor rechaza bytes y tuplas inválidos.
- [v15-open-caps.test.ts](v15-open-caps.test.ts). Topes del mundo abierto frente al legado: estructuras, lugares, planos, fauna, recarga en caliente, proyección y arranque manual.
- [v17-extra-origins.test.ts](v17-extra-origins.test.ts). Los orígenes extra emparejan anfitrión y origen, y rechazan HTTP inseguro y cualquier cruce entre orígenes autorizados.
- [v18-dirty-snapshot-pages.test.ts](v18-dirty-snapshot-pages.test.ts). Las páginas limpias de la instantánea se memorizan de forma incremental y fallan cerradas; el control es el camino histórico.
- [v18-red-latencia.test.ts](v18-red-latencia.test.ts). Los deltas de estado equivalen a la vista completa, los estáticos viajan comprimidos y hay gracia de arranque mientras se abre el socket.
- [v18-sim-worker-gateway.test.ts](v18-sim-worker-gateway.test.ts). El gateway del worker mantiene HTTP y el socket vivos durante un paso largo, con sesiones privadas y gestos idempotentes.
- [v18-store-save-perf.test.ts](v18-store-save-perf.test.ts). Las tuplas residentes del guardado coinciden con el escritor histórico, incluido el cero con signo y el orden de los rechazos.
- [v21-tape-store.test.ts](v21-tape-store.test.ts). La proyección pública de la cinta y la serie durable conservan el balance demográfico fuera del nivel fino.
- [v21-turbo-server.test.ts](v21-turbo-server.test.ts). Bucle turbo sin tope, API de cinta y modo de solo observador sobre el servidor HTTP y WebSocket real.
- [v22-tape-worker.test.ts](v22-tape-worker.test.ts). El hilo de la cinta por puerto devuelve créditos, revoca el enlace al fallar y solo reabre con uno nuevo.
- [v23-cinta-durabilidad.test.ts](v23-cinta-durabilidad.test.ts). La cinta sobrevive a una muerte a mitad de bloque, a una poda interrumpida y a un disco casi lleno, y rechaza CRC inválidos.
- [v23-cinta-escritor.test.ts](v23-cinta-escritor.test.ts). El escritor sella bloques por nivel, mantiene ticks y cadencia, y reconstruye el orden de teselas al cruzar sectores.
- [v23-cinta-formato.test.ts](v23-cinta-formato.test.ts). El formato de cinta reconstruye cortes cuantizados, detecta corrupción y acota lo que descomprime cada lectura.
- [v23-cinta-lector.test.ts](v23-cinta-lector.test.ts). El lector reconstruye tramos con cámara, épocas y lagunas; la pasarela HTTP y el salto respetan el mismo contrato.
- [v23-cinta-poda-volumen.test.ts](v23-cinta-poda-volumen.test.ts). La poda intermedia confirma la laguna al borrar y, en disco real, lo escrito cabe bajo el tope.
- [v23-cinta-recarga.test.ts](v23-cinta-recarga.test.ts). Recargar el guardado bifurca la cinta, y el motor sigue si el hilo de cinta se detiene o deja de devolver crédito.
- [v23-cinta-reducir.test.ts](v23-cinta-reducir.test.ts). El nivel fino conserva la vista, el siguiente los individuos y los demás las densidades; el delta decodificado coincide con esa reducción.
- [v23-fotograma-servidor.test.ts](v23-fotograma-servidor.test.ts). La cinta binaria y el guardado completo siguen los ticks sin mover el digesto.
- [v23-topes-guardado.test.ts](v23-topes-guardado.test.ts). Con las leyes activas, el guardado admite comunidades, lugares, fauna y censo por encima de los cupos escalares heredados.
- [v23-topes-reguladores.test.ts](v23-topes-reguladores.test.ts). La materia proyecta existencias por encima de los topes escalares; la cooperación no trata las vistas escalares como stock.
- [v23-totales-guardado.test.ts](v23-totales-guardado.test.ts). Un mundo con cuerpos que come y bebe suma los contadores nuevos a los heredados, y ese guardado se puede leer.
- [v24-agenda-durable.test.ts](v24-agenda-durable.test.ts). La agenda territorial se confirma y se recupera junto al mundo material paginado.
- [v24-base-pesos-guardado.test.ts](v24-base-pesos-guardado.test.ts). El guardado real publica la base de pesos tras confirmar, reabre el cero con signo bit a bit y cae a volcado completo si la referencia caduca.
- [v24-base-pesos-solapado.test.ts](v24-base-pesos-solapado.test.ts). El guardado solapado reconstruye el corte con el mundo ya adelante y sobrevive a la muerte del escritor sin corromper la cabeza durable.
- [v24-cinta-enlace-inicial.test.ts](v24-cinta-enlace-inicial.test.ts). Al crear la aplicación, la cinta se enlaza al arrancar los dueños y se cierra si falla el primer guardado.
- [v24-cinta-fuente.test.ts](v24-cinta-fuente.test.ts). La fuente del fotograma compara textos con el último publicado y repite los vivos en un fotograma completo.
- [v24-cinta-pavimento.test.ts](v24-cinta-pavimento.test.ts). La cinta conserva en el nivel fino una piedra material y su retirada.
- [v24-fauna-corte-store.test.ts](v24-fauna-corte-store.test.ts). El almacén del corte de fauna cubre manifiesto, bytes, consumo único del sello y reversión si una página cambia antes de confirmar.
- [v24-fichas-emisor.test.ts](v24-fichas-emisor.test.ts). El emisor de fichas no reabre una persona por el reloj; la casa sale de sus lotes y una reacción solo se muestra si se ejecutó.
- [v24-guardado-en-hilo.test.ts](v24-guardado-en-hilo.test.ts). El guardado rutinario en hilo cede el bucle de eventos antes de confirmar y conserva dueños, pesos y materia.
- [v24-guardado-solapado-bajas.test.ts](v24-guardado-solapado-bajas.test.ts). El acuse tardío aplica solo las bajas del corte; un rechazo posterior conserva el archivo anterior y pausa el mundo.
- [v24-guardado-solapado.test.ts](v24-guardado-solapado.test.ts). El guardado solapado reutiliza la base de pesos por referencia hasta confirmar y, si el corte se rechaza, pausa sin adelantar la cabeza.
- [v24-materia-tramos-store.test.ts](v24-materia-tramos-store.test.ts). El almacén de materia en tramos rota los formatos, iguala la parte retenida y conserva la agenda territorial.
- [v24-personas-corte-store.test.ts](v24-personas-corte-store.test.ts). El corte sellado de personas escribe los bytes al repaginar tramos sucios y al cambiar de catálogo.
- [v24-san-datos.test.ts](v24-san-datos.test.ts). La columna de cuerpo, el emisor de fotograma, la fuente de cinta y el corte transferible conservan la forma anterior sin inventar campos.
- [v24-san-servidor.test.ts](v24-san-servidor.test.ts). La bitácora de recuperación conserva causa y perfil, y el lote de sanidad cubre sesiones, detalle, páginas, muestreo y cinta.
- [v24-server-endpoints.test.ts](v24-server-endpoints.test.ts). Cableado de mapa, directorio y mensajes en la aplicación directa y detrás del gateway del worker de simulación.
- [v24-sim-hz.test.ts](v24-sim-hz.test.ts). La publicación del worker de simulación registra menos sin perder cambios: el observador informa exactamente las teselas cuya proyección cambió.
- [v24-snapshot-matter-parts.test.ts](v24-snapshot-matter-parts.test.ts). Las partes de materia conservan retención, resumen e integridad, y rechazan tramas comprimidas alteradas.
- [v24-snapshot-packed-people.test.ts](v24-snapshot-packed-people.test.ts). Las personas empaquetadas conservan orden, pesos y máscara, y rechazan JSON, texto o compresión incoherentes.
- [v24-snapshot-packed-store.test.ts](v24-snapshot-packed-store.test.ts). El almacén con páginas empaquetadas revierte si un disparador o una clave alteran una página.
- [v24-store-sello.test.ts](v24-store-sello.test.ts). La confirmación del sello sobrevive al observador; una escritura o un diario ajenos invalidan la cabeza.
- [v24-teselas-corte-store.test.ts](v24-teselas-corte-store.test.ts). Las teselas del corte sellado quedan en páginas exactas con huecos y filas sucias, y se revierten si una página se altera al guardar.
- [v24-vmat-tramos.test.ts](v24-vmat-tramos.test.ts). La materia por tramos tiene bytes canónicos y vistas prestadas, y rechaza integridad, truncado o estructura dañada.
- [v33-cinta-dormidas.test.ts](v33-cinta-dormidas.test.ts). Cinta autosuficiente sin la base del mundo, bytes proporcionales al cambio visible, formato columnar y cancelación cooperativa de los lectores.
- [v34-telemetria-servidor.test.ts](v34-telemetria-servidor.test.ts). La pasarela publica telemetría viva de dueños, cinta y percepción; salud ata paso, hora y coste del mismo guardado.
- [v35-presion-diarios.test.ts](v35-presion-diarios.test.ts). Con varios dueños, la presión de diarios mira los pendientes técnicos de todos, no solo el mundo del coordinador.
- [v35-ritmo-hz.test.ts](v35-ritmo-hz.test.ts). Los hercios publicados son el ritmo real en reloj de pared, sin el sesgo de la media móvil anterior.
- [v36-perf-cinta.test.ts](v36-perf-cinta.test.ts). Los comparadores fusionados del hilo escritor responden lo mismo que la igualdad profunda, sin cambiar un byte de lo grabado.
- [v36-perf-guardado.test.ts](v36-perf-guardado.test.ts). Las páginas de teselas residentes limpias se reutilizan también en el guardado, y el contrato dice qué no cambia.
- [viewport.test.ts](viewport.test.ts). Ventanas de cámara por HTTP y por socket: sesión, orígenes lejanos y límites inválidos, sin mutar el mundo del tick.
- [vigilante.test.ts](vigilante.test.ts). El vigilante reinicia un mundo parado y no toca una unidad detenida a propósito ni una que aún carga en frío.
- [world-instance.test.ts](world-instance.test.ts). La identidad durable del mundo sobrevive al cierre, al respaldo y a la recuperación anterior; una identidad malformada se rechaza.
- [world-view-size.test.ts](world-view-size.test.ts). El estado en el cable lleva resúmenes de receta sin programas, dieta por cámara y cotas que no crecen con la población.
- [ws-contrapresion.test.ts](ws-contrapresion.test.ts). La contrapresión del socket evita anunciar conexión cuando un estado de escritorio no cabe en el enlace.

### 8. Cliente, visor, render, audio y telemetría UI

HUD, inspector, fichas, paisaje, sonido, reloj del visor y las pantallas que leen la vista ya proyectada. 65 suites.

- [calor-ui.test.ts](calor-ui.test.ts). El paisaje guarda la capa de calor y la pinta con la misma proyección que el terreno.
- [censo-view.test.ts](censo-view.test.ts). Lejos de la gente el censo cuenta a todo el mundo y no a la cámara; una vista recortada separa lo visible del total.
- [connection.test.ts](connection.test.ts). El modo cinta no descarga la instantánea HTTP viva y conserva la cámara y la cadencia más recientes de la conexión.
- [cooperacion-view.test.ts](cooperacion-view.test.ts). El desglose de la cooperación coincide con los episodios reales; una resta negativa de un mundo migrado no se dibuja.
- [cronica.test.ts](cronica.test.ts). El búfer de la crónica acumula sin duplicados, en orden y acotado, y el momento se dice en días y pasos.
- [dvr-bar-compacta.test.ts](dvr-bar-compacta.test.ts). La barra muestra reproducción, hora, pista y ritmo; el paso, los tramos y la telemetría quedan en el recuadro desplegable.
- [ficha-instante.test.ts](ficha-instante.test.ts). En el inspector manda el instante abierto: un cero grabado se ve y lo ausente no se rellena.
- [landscape-state.test.ts](landscape-state.test.ts). El arte leñoso exige stock declarado; un corte de la línea de tiempo sustituye el terreno en caché y corta la interpolación de cuerpos.
- [linaje-view.test.ts](linaje-view.test.ts). La vista de linaje muestra la generación más alta, las vidas sin comunidad y la edad en días, tomadas del estado real.
- [modo.test.ts](modo.test.ts). Decidir el modo de dibujo recuerda la última elección explícita sin volver a mirar la heurística del dispositivo.
- [muerte.test.ts](muerte.test.ts). La historia de una muerte sin campo no se inventa; un archivo sin episodios previos muestra una historia vacía.
- [ola-cintacli-marcadores.test.ts](ola-cintacli-marcadores.test.ts). Perfil y marcadores de la cinta, y la red de cinta del cliente con fetch simulado según las rutas.
- [ola-cintacli-reproductor.test.ts](ola-cintacli-reproductor.test.ts). El reproductor elige el nivel más fino con cobertura y compone fotograma clave más deltas.
- [ola-vfichas-fichas.test.ts](ola-vfichas-fichas.test.ts). Funciones puras de las fichas de cuerpo, crianza, fauna y sustancia, y del panel del motor.
- [ola-vfichas-materia.test.ts](ola-vfichas-materia.test.ts). El panel de materia lee cantidades grandes, reparto, luz del libro, ciclo y firma.
- [ola-vmapa-color.test.ts](ola-vmapa-color.test.ts). Color del mapa: canales, paleta finita y cuerpo negro que pasa de rojo apagado a blanco al calentarse.
- [ola-vmapa-forma.test.ts](ola-vmapa-forma.test.ts). La figura de un lote con materia suficiente sigue la forma; un remanente diminuto no se convierte en bloque.
- [panel-gobernador.test.ts](panel-gobernador.test.ts). El panel de salud muestra estado, paso, dispositivos y recargas, y declara cuándo faltan datos.
- [persona-extra.test.ts](persona-extra.test.ts). La ficha a demanda trae nombre y posición de alguien fuera de la cámara, y pedirla no cambia el mundo ni su digesto.
- [regiones-vivas.test.ts](regiones-vivas.test.ts). Las regiones vivas de una ventana son exactas y acotadas; el paisaje las explica con datos del estado.
- [render-cinta-plegada.test.ts](render-cinta-plegada.test.ts). Los controles de la cinta caben en la barra en cada ancho, y en el archivo la hora sigue entera en pantallas estrechas.
- [render-contained-water.test.ts](render-contained-water.test.ts). El cuanto de agua más pequeño sigue visible; la permeabilidad es un coeficiente y no una pérdida observada.
- [render-demographic-scope.test.ts](render-demographic-scope.test.ts). La mortalidad global sigue visible junto a las identidades protegidas; el inspector no adivina etapas a partir de la edad.
- [render-encontrar.test.ts](render-encontrar.test.ts). Lejos de la gente, S e I se encuentran y la ficha no se pide en cada paso.
- [render-forest.test.ts](render-forest.test.ts). La visibilidad del bosque sigue los sitios leñosos reales; la madera que no es dosel se ve como depósito junto a charcos y roca.
- [render-hud-movil.test.ts](render-hud-movil.test.ts). Móvil, tableta y escritorio componen el HUD, las vidas, el minimapa y la salud; cerrar sesión retira las escuchas.
- [render-inspector.test.ts](render-inspector.test.ts). Identidad recordada, detalle recibido y objetos acarreados son hechos distintos; aprender no manda sobre el mundo.
- [render-legibility.test.ts](render-legibility.test.ts). Los hechos de una instalación separan beneficio acumulado, agua guardada, reservas vacías y stock diminuto.
- [render.test.ts](render.test.ts). El tiempo visual presenta la luz recibida de forma continua y no hace caminar a un animal quieto; los acentos de evento tienen tope.
- [resumen-vivo.test.ts](resumen-vivo.test.ts). El resumen de natalidad coincide con un recuento a mano y consultarlo no cambia el mundo ni su trayectoria.
- [tecnica-view.test.ts](tecnica-view.test.ts). Oficios distingue datos ausentes de ceros grabados; las etiquetas del grafo van en dos líneas sin cortar palabras.
- [textos.test.ts](textos.test.ts). Un texto sin claves sale idéntico, lo desconocido pasa tal cual y las traducciones de la auditoría quedan fijadas.
- [v18-arte-visual.test.ts](v18-arte-visual.test.ts). Arte del paisaje: charcos conectados, muros por generación y comunidad, y sprites por etapa de vida.
- [v18-client-smooth.test.ts](v18-client-smooth.test.ts). Suavizado del cliente: cadencia, planeo de cuerpos, caché de teselas, colchón de reproducción y pintura de cultivos.
- [v18-ui-emergencia.test.ts](v18-ui-emergencia.test.ts). La ficha de emergencia y el censo solo usan datos que ya viajan en la vista.
- [v19-ui-telemetry.test.ts](v19-ui-telemetry.test.ts). El HUD de telemetría lee censo, oficios, fauna y vida solo desde la vista recibida, y los ayudantes no mutan el mundo.
- [v20-visuals.test.ts](v20-visuals.test.ts). Sendas, vetas y poliominós se pintan y se leen en el inspector y en la capa de calor solo con los campos que la vista trae.
- [v21-dvr-client.test.ts](v21-dvr-client.test.ts). Barra de cinta, shell en observación pura y modo cinta de la conexión.
- [v22-client-60fps.test.ts](v22-client-60fps.test.ts). El reproductor consume los deltas de forma perezosa y entrega las mismas vistas que un trozo expandido.
- [v23-pantalla-e2e.test.ts](v23-pantalla-e2e.test.ts). Pantalla de extremo a extremo en Chromium, a tamaño de escritorio y de móvil, con el cliente real y el servidor sustituido por contratos.
- [v23-pantalla.test.ts](v23-pantalla.test.ts). Lectura de la telemetría del motor, luces de salud, red de comunidades e histograma, sin navegador.
- [v23-soundscape.test.ts](v23-soundscape.test.ts). El paisaje sonoro analiza la escena, calibra las camas contra un render en diferido y respeta silencio, gesto y tope de mezcla.
- [v23-visuals-ui.test.ts](v23-visuals-ui.test.ts). El raster y las fichas conservan fenotipo, química, herramientas forjadas y fauna habituada; lo oculto no pasa y el texto se escapa.
- [v24-client-fps.test.ts](v24-client-fps.test.ts). Cuadros por segundo al alejar la cámara en Chromium, con el zoom mínimo real y una escena ya explorada.
- [v24-client-review.test.ts](v24-client-review.test.ts). Guardas de red, arranque del sonido, modo de dibujo y los tres fallos de paisaje corregidos en la revisión del cliente.
- [v24-client-ui.test.ts](v24-client-ui.test.ts). El shell, los susurros, el cuaderno y el paisaje conservan controles y no inventan geología ni contadores que ya no se publican.
- [v24-evidencia-reloj.test.ts](v24-evidencia-reloj.test.ts). La evidencia de la cinta muestra solo episodios hasta el corte y reutiliza esa vista hasta que cambian el reloj o el búfer.
- [v24-fichas-publico.test.ts](v24-fichas-publico.test.ts). Fichas públicas de persona, casa, materia y recetas: evidencia, cero grabado y dato no grabado.
- [v24-minimap.test.ts](v24-minimap.test.ts). El minimapa convierte píxel y mundo, dibuja celdas contiguas sin solape y marca terreno y viewport.
- [v24-mundo-dashboard.test.ts](v24-mundo-dashboard.test.ts). El panel Mundo muestra censo, paisaje, comunidades y oficios, con ceros honestos y sin bloques de hardware duplicados.
- [v24-panels-settings.test.ts](v24-panels-settings.test.ts). Paneles flotantes, ajustes gráficos y capas del mapa: recorte al viewport, perfiles y catálogo.
- [v24-pulso-espejo.test.ts](v24-pulso-espejo.test.ts). Sin demanda, el pulso ligero no pide vista; con visor, cinta o respaldo recupera la cadencia.
- [v24-reloj-dvr.test.ts](v24-reloj-dvr.test.ts). El reloj del visor usa el día de mundo de 2400 ticks; el borde vivo y los ritmos de reproducción siguen el mismo cableado.
- [v24-san-1c-visor.test.ts](v24-san-1c-visor.test.ts). El visor arranca en paseo si no hay preferencia, drena la cola sin discontinuidad y no deja una acción activa colgada.
- [v24-worldmap-whispers.test.ts](v24-worldmap-whispers.test.ts). Mensajes y mapa: oír y cumplir con retraso, desvanecer por plazo, minimapa compacto y directorio con S e I.
- [v26-visor-cinta-agencia.test.ts](v26-visor-cinta-agencia.test.ts). El visor agrega técnica, cinta y obra por alcance; sin sesión autenticada la orden no pasa.
- [v27-continuidad-visual.test.ts](v27-continuidad-visual.test.ts). Zoom, cámara y residencia conservan la escena al reencuadrar; la entrada en frío muestra terreno pronto y reparte el horneado.
- [v31-zoom-invariance.test.ts](v31-zoom-invariance.test.ts). El terreno se dibuja igual al acercar y alejar: cadena de niveles de detalle y la misma cámara sobre el paisaje real.
- [v33-carga-rapida.test.ts](v33-carga-rapida.test.ts). Arranque en un viaje: cero peticiones de cinta sin cámara, caché immutable de activos y cabeza de cinta por el socket.
- [v33-cliente-coherencia.test.ts](v33-cliente-coherencia.test.ts). El cliente compone solo el tick y la época vigentes, pide la ventana real de la cinta y no mezcla fotogramas.
- [v33-integracion-e2e.test.ts](v33-integracion-e2e.test.ts). Cinta, coherencia del cliente y carga rápida, de extremo a extremo, sobre un mundo real servido en TCP.
- [v34-consola.test.ts](v34-consola.test.ts). Modo consola entre barras, navegación en dos clics, escape por capas y limpieza de estilos.
- [v34-rendimiento-cinta-e2e.test.ts](v34-rendimiento-cinta-e2e.test.ts). Con la cinta activa, la proyección en el borde vivo lee el mundo actual y no el fotograma de cinta.
- [v34-ui-datos.test.ts](v34-ui-datos.test.ts). Los paneles no muestran milisegundos muertos ni duplicados; vida, oficios, paisaje e inspector usan los datos que sí viajan.
- [v36-visual-senales.test.ts](v36-visual-senales.test.ts). Las señales de obra, carga, proceso, caza, vínculo y empedrado salen de datos físicos; sin dato no se inventa adorno.

### 9. Puertas V30–V36, auditoría, linters y laboratorio

Comprobaciones que no avanzan el mundo: invariantes, enlaces, linter, despliegue, panel, criterio de terminado y el resumen de mundo maduro. 27 suites.

- [assert-world-escala.test.ts](assert-world-escala.test.ts). `assertWorld` comprueba el mundo y no es una ley: dos mil personas con 64 vínculos conservan el digesto en tiempo acotado.
- [auditoria-reglas-motor.test.ts](auditoria-reglas-motor.test.ts). Las leyes no leen hardware, relojes de CPU ni azar del proceso; en el despacho solo hay relojes de espera y diagnóstico.
- [check-links.test.ts](check-links.test.ts). Los enlaces relativos se resuelven desde el documento; solo son destino los ficheros versionados y sus directorios.
- [criterio-terminado.test.ts](criterio-terminado.test.ts). El criterio de terminado cubre cumplido, extinguida, en curso, campo ausente, veredictos por brazo y umbrales ajustables.
- [deploy-check.test.ts](deploy-check.test.ts). La comprobación de despliegue propaga el fallo de cada fase, lo registra y retira el worktree temporal; un cero con fase ausente se rechaza.
- [generar-escenas-perfil.test.ts](generar-escenas-perfil.test.ts). El perfil de escenas exige umbrales naturales y semilla, lee SQLite en solo lectura y preserva leyes históricas si la clave falta.
- [instrumentos-lab.test.ts](instrumentos-lab.test.ts). Los instrumentos del laboratorio cubren las acciones del vector de conducta y un censo sintético de comunidades.
- [invariantes.test.ts](invariantes.test.ts). Un mundo nuevo cumple el registro sin cambiar de estado; cada invariante nativa detecta una corrupción inyectada.
- [lab-activity.test.ts](lab-activity.test.ts). El laboratorio cuenta el uso beneficioso observado y excluye invenciones, manufactura, agua e historia vieja.
- [lab-barrido.test.ts](lab-barrido.test.ts). El barrido muestra la ayuda sin tocar la salida; sin plazo ni directorio usa los valores por defecto.
- [lab-hardware.test.ts](lab-hardware.test.ts). Réplica y barrido validan hilos, GPU y orden, y el barrido los reenvía a cada réplica.
- [lab-resumen.test.ts](lab-resumen.test.ts). Las réplicas abortadas se excluyen de las métricas y se cuentan; una entrada que falta falla con error claro.
- [lab.test.ts](lab.test.ts). Una réplica de un día escribe el día y el manifiesto con las claves esperadas, y respeta los límites de chunks explícitos.
- [lint-estricto.test.ts](lint-estricto.test.ts). El linter estricto se invoca contra un directorio temporal y el JSON de su salida estándar se lee en cada caso.
- [ola-lab-invariantes.test.ts](ola-lab-invariantes.test.ts). Los invariantes del laboratorio están registrados con su carril y callan con los interruptores apagados.
- [panel-corto-evaluador.test.ts](panel-corto-evaluador.test.ts). El panel corto admite los límites inclusivos, exige identificadores exactos, un cierre por réplica y todos los días en secuencia.
- [v23-decision-estadistica.test.ts](v23-decision-estadistica.test.ts). Las pruebas de Kolmogorov–Smirnov, chi cuadrado, t y signos dan los valores tabulados y cuántas semillas harían falta.
- [v23-panel-arbol.test.ts](v23-panel-arbol.test.ts). La caché del panel no archiva una corrida del árbol nuevo bajo la clave del viejo.
- [v23-panel-bifurcar.test.ts](v23-panel-bifurcar.test.ts). Bifurcar el panel en un punto guardado reproduce las filas de censo de la corrida seguida y rechaza opciones que no pueden ser exactas.
- [v23-panel-cache.test.ts](v23-panel-cache.test.ts). La caché del panel acierta solo con la misma clave, sirve prefijos y no guarda corridas con error ni árboles sin confirmar.
- [v23-panel-clave.test.ts](v23-panel-clave.test.ts). La clave de caché cambia con otra versión del panel o si los parámetros cambian mientras una corrida espera.
- [v23-panel-extincion.test.ts](v23-panel-extincion.test.ts). Una corrida que se detiene el día de la extinción da las mismas puertas que la que sigue hasta el horizonte con el mundo vacío.
- [v23-poblacion-mundo.test.ts](v23-poblacion-mundo.test.ts). Poblar, medir y reanudar un punto sobre el mundo real, en régimen abierto, un hilo y sin tarjeta.
- [v23-poblacion.test.ts](v23-poblacion.test.ts). El laboratorio de población recupera longevidad, edades estacionarias y tasas por habitante sobre registros sintéticos.
- [v23-punto-materia.test.ts](v23-punto-materia.test.ts). Un punto del panel reabre plantillas, lotes y garantías de un mundo material, y rechaza un punto que no guarda su materia.
- [v35-encender-diarios.test.ts](v35-encender-diarios.test.ts). Encender sin almacén confirma los diarios en memoria; con un hilo lo hace en el sitio y con varios, en los workers.
- [v36-resumen-maduro.test.ts](v36-resumen-maduro.test.ts). El resumen de mundo maduro conserva los campos de la Puerta V30(c), rellena las secciones nuevas sin valores no numéricos y el CLI escribe JSON válido.

## Arneses, helpers y fixtures

Estos ficheros no entran en el glob `tests/*.test.ts` de `npm test`, salvo que se pasen a propósito a `tsx --test` o a su corredor.

### Extremo a extremo y unittest

- [`e2e.spec.ts`](e2e.spec.ts). Playwright contra `createApp`, con fixtures sintéticos aislados por prueba: HUD a pantalla completa, gestos, persistencia, carta y órdenes. Lo lanza `npm run test:e2e`.
- [`survival-matrix_test.py`](survival-matrix_test.py). `unittest` del wrapper `scripts/survival-matrix.py`: código de salida, cupo de log, plazo del grupo de procesos, parada del dueño y plan sin escribir salida. Exige Linux con `waitid`.

### Módulos auxiliares en la raíz

- [`v19-phase1-fauna-fixture.ts`](v19-phase1-fauna-fixture.ts). Hábitat compartido de la fase 1 de V19 para las leyes de fauna. No depende de los interruptores de esa versión.
- [`v23-decision-equivalencia.ts`](v23-decision-equivalencia.ts). Equivalencia estadística de `choose` entre dos árboles del motor, en régimen abierto: preparar, correr y analizar.
- [`v23-decision-hilos.ts`](v23-decision-hilos.ts). Reparte un lote de percepción en tandas que los workers reclaman, para comprobar que repartir no cambia el resultado. No es la piscina del motor.
- [`v23-panel-ayuda.ts`](v23-panel-ayuda.ts). Árbol de código mínimo, en un repositorio git temporal, para la caché, la parada temprana y los puntos guardados del panel.

### `fixtures/`

Dobles de GPU y de canales. No abren la GPU real.

- [`fixtures/canal-huerfano.py`](fixtures/canal-huerfano.py). Recoge al Python que queda a cargo del supervisor cuando se mata Node.
- [`fixtures/canal-huerfano.ts`](fixtures/canal-huerfano.ts). El servidor simula una llamada bloqueada que no lee el fin de flujo cuando cae el motor.
- [`fixtures/driver-falso.ts`](fixtures/driver-falso.ts). Compila el `libcuda.so.1` simulado e inyecta fallos del driver sin asignar VRAM.
- [`fixtures/fake-libcuda.cc`](fixtures/fake-libcuda.cc). Driver CUDA simulado: cero VRAM y cero contexto real. Las banderas `FAKE_CUDA_*` deciden qué llamada falla.
- [`fixtures/fallo-gpu-percibir.py`](fixtures/fallo-gpu-percibir.py). Servidor del protocolo de percepción para matar el proceso sin CUDA y sin esperas aleatorias.
- [`fixtures/gpu-percibir.ts`](fixtures/gpu-percibir.ts). Mundos de prueba de la percepción, incluidos los empates de campos.
- [`fixtures/percibir-cpu.ts`](fixtures/percibir-cpu.ts). Doble de CPU que repite la misma lectura del frente aunque el despacho cambie de dispositivo.

### `hardware/`

Escenas, contrato y matriz de la ecología en CPU y GPU. Los importan las suites de hardware; no son entradas de `npm test`.

- [`hardware/cambios.ts`](hardware/cambios.ts). Un observador por trayectoria: el certificado sale del registro real de dueños y una captura estable solo visita teselas cambiadas.
- [`hardware/contrato.ts`](hardware/contrato.ts). Barrera física del despacho y digesto canónico completo solo cuando los resúmenes no coinciden.
- [`hardware/ecologia-gpu.ts`](hardware/ecologia-gpu.ts). Diferencia absoluta y fracción de celdas fuera de tolerancia entre la ecología de CPU y la de GPU.
- [`hardware/escenas.ts`](hardware/escenas.ts). Semillas y escenas iniciales (compacta, frontera, competencia, nacimiento y muerte, dispersas, alcance compuesto, cosecha en dos regiones).
- [`hardware/matriz.ts`](hardware/matriz.ts). Trayectoria de referencia en serie y comparación de los candidatos de CPU, geometría y GPU residente.
- [`hardware/worker-matriz.ts`](hardware/worker-matriz.ts). Worker que ejecuta una escena de la matriz y devuelve el diagnóstico del subcaso.

### `helpers/`

Suites `node:test` de V35 guardadas fuera del glob de `npm test`. Se lanzan nombrando el fichero (`npx tsx --test tests/helpers/v35-censo.ts` y los otros dos).

- [`helpers/v35-censo.ts`](helpers/v35-censo.ts). El total de fauna se conserva al archivar, guardar y despertar, y el escritor del WAL avanza el censo sin releer chunks antiguos.
- [`helpers/v35-nutricion.ts`](helpers/v35-nutricion.ts). Ración, fósforo, tejido y la elección de la cría entre calorías y nutriente, con contabilidad material.
- [`helpers/v35-vegetacion.ts`](helpers/v35-vegetacion.ts). Lluvia de semillas entre páginas, pasto de una página dormida al despertar y madera de un dosel sin tronco.

### `lib/`

Ayudas importadas por las suites. No registran pruebas.

- [`lib/agua.ts`](lib/agua.ts). Distancia Manhattan en línea recta de una muestra de tierra al agua potable. No es la distancia de conectividad de las estadísticas del mundo.
- [`lib/caja-cerrada.ts`](lib/caja-cerrada.ts). Mundo mínimo de arena, química y paso para ver si los ciclos de agua, carbono, nitrógeno y fósforo cierran.
- [`lib/caja-param.ts`](lib/caja-param.ts). La misma caja, con geometría paramétrica y contrafactuales que solo usa la batería del laboratorio.
- [`lib/comparar.ts`](lib/comparar.ts). Compara un mundo vivo con uno leído: las claves de valor ausente cuentan como no presentes, con tolerancia relativa en los números.
- [`lib/escenas.ts`](lib/escenas.ts). Escenas compartidas (herramienta de piedra, maestro y aprendiz, familia seca) y habitantes sintéticos para pruebas de escala.
- [`lib/materia-real.ts`](lib/materia-real.ts). Arena y química reales para las pruebas del paso, con memoria paginada de prueba y una piscina de workers sobre los mismos buffers.
- [`lib/motor-hilos.ts`](lib/motor-hilos.ts). Cuerpo de cálculo de las pruebas del núcleo del motor: cada hilo de la piscina hace el papel de su caso.
- [`lib/net.ts`](lib/net.ts). Puerto TCP libre en el bucle local y el orden del pong frente a los mensajes ya encolados.
- [`lib/propiedades.ts`](lib/propiedades.ts). Generador sembrado para pruebas por propiedades; la semilla del caso queda en el error.
- [`lib/store.ts`](lib/store.ts). Directorio temporal, almacén de prueba, sello de instantánea y volcado estable de las tablas.
- [`lib/vite.ts`](lib/vite.ts). El servidor de fixtures del navegador no observa el repositorio: un WAL de laboratorio no debe agotar los temporizadores.
