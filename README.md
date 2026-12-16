# Una Carta Para Isa

Mundo procedural compartido y persistente: humanos y fauna consumen recursos finitos,
aprenden, fabrican y se reproducen bajo leyes locales. El objetivo completo y sus
criterios de aceptación están en [GOAL.md](GOAL.md).

**Estado:** lo publicado (commit, reglas, protocolo, SQLite y directorio del mundo) está en
[docs/ESTADO.md](docs/ESTADO.md), la única fuente de ese estado. [PLAN](PLAN.md#hoja-de-ruta-vigente-v30)
identifica lo pendiente y [EVIDENCIA](docs/EVIDENCIA.md) registra las mediciones. No se declara autonomía sostenida ni cierre del proyecto. El servicio
activo es `atlas-publico.service` en **la torre** (detalle en [docs/ESTADO.md](docs/ESTADO.md));
los servicios anteriores (`atlas-servidor.service` en la torre hasta el 23-09, y `atlas-puente.service`
junto al servicio del portátil del 23-09 al 24-09 08:35) están **deshabilitados**. Cada versión
publicada usa un directorio de mundo nuevo y los anteriores se mantienen separados.

El servidor de `atlas.humanizar.tech` corre en la torre desde un worktree aislado bajo
`AtlasParaIsa-anexo/worktrees/`. Histórico: hasta el 2026-09-23 11:17 servía `dist/client` desde
el árbol principal de la torre, y del 23-09 al 24-09 08:35 corrió en el portátil de Steven detrás
de `atlas-puente.service`. Todas las compilaciones (pruebas y publicaciones) se hacen en worktrees
aislados, nunca en el árbol principal. Para publicar hay que validar el commit, verificar un
respaldo, detener el servicio y levantar el worktree detached nuevo. Cada versión de pruebas
publicada usa un directorio de mundo nuevo; reiniciar la misma versión recupera su estado
confirmado. La contraseña se conserva.

## Antecedentes de septiembre de 2026

Los estados de despliegue y cifras siguientes son registros históricos de las fuentes
citadas; no sustituyen el estado vigente enlazado arriba.

Un mundo procedural compartido que continúa mientras el navegador está cerrado: biomas, recursos agotables, animales individuales, exploración, construcción, aprendizaje y comunidades. **`03470e3` estuvo activo en la revisión privada para grabación**, con reglas/protocolo 6 y SQLite 4. La publicación se comprobó el 6 de septiembre de 2026 a las 15:18:36 UTC: mundo normal nuevo, contraseña y acceso TLS conservados. El [objetivo rector](GOAL.md) reúne la visión de mundo y carta; [EVIDENCIA.md](docs/EVIDENCIA.md#publicación-para-grabación) identifica la fuente, las comprobaciones y el estado de publicación. S e I son nombres provisionales; vecinos y cinco recuerdos iniciales son ficticios.

La aplicación local está implementada y la revisión privada mantiene el acceso existente. La voz final de Steven, los recuerdos reales revisados, la prueba en un teléfono físico y el alojamiento definitivo siguen pendientes. No hay publicación pública ni infraestructura nueva contratada.

**Prioridad actual: supervivencia y legibilidad.** El mundo V5 observado perdió toda su población mortal: las muertes por sed se concentraron en los días 6 y 7 y el último vecino murió en el día 18. Su copia y el [diagnóstico](docs/EVIDENCIA.md#afinación-tras-el-colapso-del-mundo-observado) se conservan. La revisión del 7 de septiembre confirma que la versión corregida llegó a **113,35 días simulados con 29 vecinos mortales de generaciones 21–24**, sin órdenes. Ese mundo se mantiene intacto. La [matriz V6 cerrada de tres semillas a veinticinco días](docs/EVIDENCIA.md#matriz-v6-cerrada-a-veinticinco-días) termina con **30, 18 y 1 vecinos mortales**. El último de la tercera semilla es senescente y no quedan posibles progenitores: no hay recambio futuro sin nuevos entrantes. Las otras dos trayectorias no prueban continuidad indefinida.

El candidato local **`4a05bb5`**, con crónica completa y validación incremental del archivo, pasó **606/606 Node y 18/18 pruebas de navegador compilado**, además de tipos, build y smoke. Conserva la física de la publicación; la matriz larga se ejecutó sobre `189791d`, que añade el journal sin cambiar esa física. Las comparaciones del archivo conservan el mundo exacto y reducen decodificaciones, sin demostrar una mejora estable del tiempo total. [Fuentes y límites](docs/EVIDENCIA.md#integridad-del-diagnóstico-y-coste-del-archivo). El servicio continúa en `03470e3`.

El archivo tecnológico sigue conectado con investigación y fabricación: 256 define la caché residente, mientras las identidades y generaciones tecnológicas pueden seguir creciendo en SQLite. Cada persona conserva hasta 32 instrucciones. La interfaz distingue ese conocimiento de los objetos que lleva y de los detalles disponibles en la vista. El núcleo corporal común de humanos y animales y las transiciones del suelo conservan sus leyes. La revisión de V5 en tres semillas a veinticinco días encontró extinción vecinal en todas; corregir solo la búsqueda local de agua conservó vecinos en dos. Esos contrafactuales y las dos réplicas favorables del cierre biológico anterior pertenecen a sus fuentes originales, separadas de esta versión.

**V6 incorpora agua transportable y preparación autónoma.** Objetos fabricados pueden contener agua según sus propiedades, llenarse con trabajo en fuentes finitas y permitir bebida lejos de ellas, con peso, fugas y derrames contabilizados. El inspector muestra contenido, capacidad y fuga prevista. [REGLAS](docs/REGLAS.md#agua-contenida-y-preparación-autónoma) define el contrato; [EVIDENCIA](docs/EVIDENCIA.md#transporte-de-agua-v6-integrado) conserva la integración inicial `95ff0d2`, sus 496 pruebas Node, 17 de navegador y la observación autónoma de tres semillas. La fuente conjunta para grabación pasó **567/567 pruebas Node, 18/18 de navegador compilado y smoke completo**; su evidencia tiene un apartado separado.

La versión conjunta incluye claros físicos y arboledas, última visita vinculada a cada ejecución, instalaciones seleccionadas legibles y gráficas con su ventana declarada. El selector conserva la búsqueda de agua y alimento cuando no hay una adquisición local viable, valora recuperación corporal real y protección frente a exposición, y somete construcción y reparación autónomas a beneficio marginal local. No modifica daño, envejecimiento, fertilidad ni protección de S e I. La validación anterior de `9b40f4d` —517 Node y 18 de navegador— permanece como antecedente en EVIDENCIA.

La continuidad ecológica fuera de los barrios humanos sigue como trabajo V7 aplazado. La comparación de CPU, workers y ambas GPU no mostró una mejora robusta del tiempo completo y la simulación conserva CPU. [EVIDENCIA](docs/EVIDENCIA.md#comparación-física-de-cpu-y-ambas-gpu) delimita esas mediciones. La [neuroevolución](docs/CIENCIA.md#neuroevolución-después-de-afinar-el-mundo) continúa como investigación futura, sin redes entrenadas ni políticas nuevas de ese tipo en el servicio.

## Revisión 2026-09-19

Auditoría integral de 12 revisores independientes + refutación adversarial: `REVISION-2026-09-19.md` (retirada; en Git) (12 hallazgos confirmados, 4 plausibles, 15 refutados). Las cinco quejas del autor y su causa raíz confirmada:

| Queja | Causa raíz confirmada | Dónde |
|---|---|---|
| «Se mueren a gran velocidad» | Muerte por senescencia incondicional a edad casi fija (`maximumAge`), sin mirar hambre, sed, salud ni cuidados. | `src/world/demography.ts:23,82-83`, `src/world/index.ts:30,162,907` |
| «Son muy homogéneos» | `craftTechnology()` ignora la receta que decidió `technologyOpportunity()`; los 16 fundadores nacen homocigotos con `learningRate` idéntico; reproducción con 1 nacimiento por comprobación de 120 ticks y corte duro a 32. | `src/world/technology.ts:462-465`, `src/world/genetics.ts:14-16`, `src/world/index.ts:906-931` |
| «Recursos en todos lados» | `ecology()` hace crecer vegetación y comida en todas las celdas de tierra sin capacidad de carga por bioma; la fertilidad no tiene decaimiento natural. | `src/world/index.ts:183-206`, `src/world/ecosystem-kernel.ts:94` |
| «En el celular es imposible» | El mensaje `state` no está acotado por cámara: 465 KiB por cliente, 2 veces por segundo (186 KiB son recetas con su programa completo que la UI no dibuja); sin modo ligero ni tope de `dpr`. | `src/world/index.ts:953-978`, `src/world/technology.ts:550`, `src/client/landscape.ts:612` |
| «La arquitectura es mejorable» | Capas sanas; lo mejorable es estructural: `cloneWorld` + `stepWorld` + `store.save` síncronos cada tick (10 Hz), p95 131,9 ms con 32 habitantes dispersos. | `src/server/app.ts:142-146,265`, `src/server/store.ts:568-645` |

## Estado 2026-09-19 (sprint)

El mismo día de la revisión de arriba se corrigieron y calibraron las 4 leyes del motor que explicaban las cinco quejas: senescencia como riesgo Gompertz gradual (no un corte de edad), capacidad de carga logística por bioma con decaimiento de fertilidad, agua superficial concentrada en cuencas, y elección de pareja por afinidad con variación genética real en los fundadores, además de persistencia por cadencia validada en frontera. El resultado se desplegó en producción (`https://atlas.humanizar.tech`) a las **11:19**, commit **`835f3d5`**, con la política de mundo nuevo por versión publicada ya descrita más abajo. Los defaults calibrados son el fallback analítico de `research.md` (ese fichero ya no está en este árbol; sin barrido T031 ejecutado por el límite de tiempo del sprint); están documentados con sus fórmulas en [REGLAS.md](docs/REGLAS.md#parámetros-del-mundo-srcworldparamsts-sprint-2026-09-19).

| Indicador | Antes del sprint | Producción tras el sprint |
|---|---|---|
| `/api/world` (tras 1,5 h de servidor corriendo) | 85 s (event loop saturado, cliente aborta a 10 s) | 0,89 s (363 KiB) |
| CPU del proceso servidor | ~95 % sostenido (sin cadencia) | 27 % (37 % horas después, con el laboratorio corriendo en paralelo) |
| Causa de muerte dominante | 494/496 (99,6 %) por corte incondicional de edad | riesgo de senescencia real; 0 muertes el día 1 en la réplica de verificación |
| Celdas con comida | 100 % saturadas (`t=1251`, sin capacidad de carga) | 68,9 % con `food>0,3` (mundo público, día 1) / 93,65 % con `food>0,1` (réplica de laboratorio, semilla 4821) |

T036(h) (dieta del `state`, commit `4bc6d96`) bajó el mensaje del cliente de 295,3 a 183,4 KiB con cámara móvil (−38 %) y de 591,9 a 409,4 KiB con cámara completa (−31 %, `t=8000`, 32 habitantes), sin llegar a las metas de 120/250 KiB: `technology` (recetas + items) y `tiles` con cámara completa siguen viajando enteros. Quedan pendientes post-evento: los barridos de calibración T031/T032, seguir la dieta del `state` hasta las metas, y el checklist de publicación T043 (`CARTA_PROXY_IP`, `data/access.scrypt`, activar el timer de respaldo, abrir la ventana de poda con `CARTA_PARAMS`). Detalle completo en [docs/EVIDENCIA.md](docs/EVIDENCIA.md).

## Arrancar en local

Requiere Node.js **22.22 o posterior de la rama 22**; esta implementación se comprobó con **22.22.3**. El manifiesto también admite Node.js 24 o posterior, sin acreditar aquí esas versiones. Se usa `node:sqlite`, que en Node.js 22 muestra un aviso de API experimental.

Desde la raíz del repositorio:

```sh
npm ci
npm run access -- init
npm run build
npm start
```

`access init` pide una contraseña de entre 12 y 256 caracteres sin mostrarla en la terminal. Guarda un registro scrypt en `data/access.scrypt`, con permisos privados; no guarda la contraseña legible. Si ya existe una credencial, conserva el archivo y termina sin reemplazarlo.

Abre **http://127.0.0.1:3000** e ingresa con esa contraseña. Usa exactamente ese origen: el servidor comprueba `Host` y el origen de las solicitudes. Arrastra para explorar, usa la rueda para acercarte y selecciona un habitante en el mapa o el censo. «Autónomo» devuelve sus decisiones. [EXPERIENCIA.md](docs/EXPERIENCIA.md#participación-de-isa) explica órdenes, fichas, fauna, procedimientos y gestos; los recursos del panel corresponden a regiones activas, no a todo el territorio.

**Todos los clientes conectados al mismo servicio comparten un único mundo persistente.** El backend mantiene un estado y un reloj de simulación a diez pasos por segundo, persiste por cadencia (en el servidor por defecto cada 100 pasos, además de guardar de inmediato cada gesto confirmado o al acercarse a la capacidad de los diarios) y envía normalmente dos vistas por segundo a cada cliente. Cada navegador conserva su cámara y dibuja la región solicitada; abrir otra pestaña no crea habitantes ni otra simulación. Las órdenes aceptadas de todos los clientes actúan sobre ese mundo común.

La CPU del servidor ejecuta la simulación y el guardado; cada navegador dibuja con sus recursos gráficos. El límite actual es **12 conexiones WebSocket simultáneas**, incluidas varias pestañas de una persona. La distribución del trabajo y los límites gráficos están en [CONSTRUCCION.md](docs/CONSTRUCCION.md#arquitectura-implementada).

Cerrar todas las pestañas no detiene el mundo. Al detener el proceso y arrancarlo de nuevo **sin cambiar de versión**, recupera el último estado confirmado y registra una pausa técnica; no inventa encuentros durante la caída. La publicación de una nueva versión de pruebas tiene la [política de comienzo desde cero](#nuevas-versiones-de-pruebas) descrita abajo.

## Revisar desde la torre que aloja Docker

Dentro de este contenedor Linux, `npm run preview:local` arranca la aplicación en dos sesiones de tmux propias, con `socat` como terminación HTTPS y un certificado local autofirmado. Requiere `tmux`, `socat` con OpenSSL y `openssl`, además de la compilación. El comando muestra la IP privada del contenedor y el puerto **3443**; el puerto interno del servidor es **3123**. `CARTA_PREVIEW_IP` permite elegir otra IPv4 privada asignada al contenedor.

El navegador de la torre debe aceptar el certificado local. La contraseña se genera una vez y se conserva con permisos privados en `~/.local/state/atlas-para-isa-preview/password`, fuera del repositorio. Se consulta localmente; el comando no la imprime en los logs. El mundo de revisión vive en `~/.local/state/atlas-para-isa-preview/world` y se conserva entre arranques de la misma versión. `preview:local` no publica por sí solo una versión nueva ni reinicia el mundo.

```sh
npm run preview:local
npm run preview:local -- status
npm run preview:local -- stop
```

Este acceso por IP de la red bridge está pensado para la propia torre Linux. No publica un puerto en la LAN ni en Internet. Las sesiones sobreviven al cierre de esta terminal, pero no se acredita reinicio automático del contenedor ni alojamiento definitivo. La persistencia tras recrearlo depende de conservar el directorio indicado.

## Configuración

| Variable | Valor por defecto | Uso |
|---|---|---|
| `CARTA_DATA_DIR` | `data`, relativo al directorio de trabajo | Directorio del mundo SQLite, la credencial y el bloqueo de instancia. También lo usan los comandos de acceso y recuperación. |
| `HOST` | `127.0.0.1` | Dirección de escucha. Fuera de loopback exige configurar un origen HTTPS. |
| `PORT` | `3000` | Puerto TCP, entre 1 y 65535. |
| `CARTA_ORIGIN` | `http://127.0.0.1:<PORT>` | Origen exacto visible en el navegador. Un origen HTTPS activa cookies `Secure` y HSTS. |
| `CARTA_PASSWORD` | Sin valor | Alternativa operativa a `access.scrypt`, suministrada fuera del repositorio. No hace falta para el arranque interactivo anterior. |
| `CARTA_PARAMS` | Vacío (sobre `PRODUCTION_PARAMS`) | Ajustes de parámetros clave a clave (`a.b=v,...`) aplicados sobre los defaults de producción del servidor (`persistencia.cadaTicks=100,persistencia.ventanaEventosTicks=24000`). |

Para alojamiento hacen falta **una sola instancia**, un proceso persistente, disco persistente para SQLite y terminación HTTPS con soporte WebSocket. `CARTA_ORIGIN` declara el origen autorizado; no instala certificados ni convierte por sí solo el servidor HTTP en HTTPS. El proveedor y la publicación requieren la decisión del dueño.

## Acceso y revocación

La sesión dura hasta catorce días y puede cerrarse desde la aplicación. Para revocar todas las sesiones del mundo seleccionado:

```sh
npm run access -- revoke
```

Las conexiones y los gestos pendientes vuelven a comprobar la sesión antes de confirmar cambios. Revocar sesiones no cambia la contraseña; alguien que la conserve puede volver a ingresar. La rotación de credenciales no tiene todavía un comando automático: se configura una credencial revisada y se reinicia el servicio.

## Copia y recuperación explícita

Crea una copia SQLite coherente en una **ruta nueva**. El comando rechaza sobrescribir un destino existente:

```sh
npm run backup -- ./backups/carta-revision-01.sqlite
```

El CLI abre el origen en modo de solo lectura, sin migrar el esquema de un servicio anterior. La copia contiene el mundo y sus registros operativos; debe permanecer privada. `access.scrypt` es un archivo separado y no forma parte de la copia SQLite. Copiar una base no acredita que su estado pueda migrarse: la validación del lector puede rechazarla. El defecto conservado en el archivo V4 está en [EVIDENCIA.md](docs/EVIDENCIA.md#servicio-privado-v5-y-archivo-v4).

Para recuperar o inspeccionar una ejecución anterior, usa un **directorio de datos nuevo** y un build compatible. Se valida la copia, se revocan sus sesiones y se conserva el mundo de origen. Estos comandos no sirven para reemplazar el mundo de una nueva versión de pruebas con un estado viejo:

```sh
CARTA_DATA_DIR=./data-restored npm run restore -- ./backups/carta-revision-01.sqlite
CARTA_DATA_DIR=./data-restored npm run access -- init
CARTA_DATA_DIR=./data-restored npm start
```

Detén el servicio anterior antes de usar el mismo puerto. No borres el directorio original para recuperar otro mundo.

Si el estado actual no es válido pero existe un punto anterior verificable en la misma base, recupéralo también en un directorio nuevo:

```sh
npm run recover:previous -- ./data-previous
npm run recover:previous -- ./data-previous --slot 2   # respaldo profundo (uno de cada cien guardados)
CARTA_DATA_DIR=./data-previous npm run access -- init
CARTA_DATA_DIR=./data-previous npm start
```

Esta operación retira en la copia las entradas y los hechos posteriores al punto recuperado y revoca las sesiones. Conserva el archivo original. Si la base o el punto anterior no se pueden validar, el comando falla; no genera silenciosamente otro mundo. Sin `--slot` empieza por el guardado anterior y baja sola al respaldo profundo si aquel no se puede verificar; al terminar dice desde cuál restauró.

## Nuevas versiones de pruebas

Por decisión de Steven, **durante esta etapa de desarrollo cada nueva versión de pruebas publicada empieza un mundo limpio en el paso cero**, aunque no cambien los números de reglas, protocolo o esquema. Antes de reemplazar la instancia se resguardan de forma privada y coherente su base, archivos e historia junto al build correspondiente. El mundo nuevo usa almacenamiento separado del archivo anterior y conserva la contraseña existente. Las sesiones anteriores no se heredan: hay que ingresar de nuevo con la misma contraseña. No se restaura un estado viejo encima de él.

La política se aplica al publicar una versión para probarla, no a cada edición, commit o compilación. El repositorio y su historial Git conservan los avances. Reconectar, cerrar el navegador o reiniciar el servicio sin cambiar de versión mantiene el mundo confirmado; una corrupción, un crash o un fallo de guardado no autorizan borrarlo para ocultar el problema. Los mundos archivados siguen disponibles para diagnóstico en copias separadas, sin mezclarlos con la ejecución nueva.

La publicación de **`7d8777c` se completó el 6 de septiembre de 2026** con la semilla normal `51926`, dieciséis habitantes y paso inicial cero. El mundo anterior de `bf6431b` quedó archivado junto a su build; sus órdenes, sesiones e historia no pasaron al nuevo. [EVIDENCIA](docs/EVIDENCIA.md#publicación-con-mundo-nuevo) registra el archivo exacto, el acceso comprobado y la observación con dos navegadores. Repetir la operación para esa misma publicación no crea otro mundo. Fue un procedimiento revisado, sin añadir un CLI general de publicación o reset.

La publicación para grabación de **`03470e3`** quedó comprobada el mismo día a las **15:18:36 UTC**, con semilla `51926`, dieciséis habitantes, paso inicial cero y avance posterior verificado. Conservó contraseña, TLS y bloqueo de instancia; no heredó sesiones. El mundo V5 anterior permanece archivado para diagnóstico. [EVIDENCIA](docs/EVIDENCIA.md#publicación-para-grabación) registra esa operación y la comprobación privada, separadas de las matrices experimentales.

## Actualizar conservando el mundo

Esta sección describe la actualización anterior y la compatibilidad de los lectores. La publicación de nuevas versiones de pruebas sigue ahora la política de mundo limpio indicada arriba.

La actualización de SQLite 3 a 4 se comprobó primero en una copia y después conservó el mundo, los archivos de acceso y sus cuatro sesiones. [EVIDENCIA](docs/EVIDENCIA.md#actualización-sin-reiniciar-el-mundo) enlaza preflight, activación, comprobación privada y archivo del build, base y script anteriores. Fue un procedimiento revisado para ese candidato, no un CLI general añadido al proyecto.

El catálogo integrado en `614b25d` y validado en `7d8777c` está ahora activo, en un mundo nuevo. Su lector también admite snapshots antiguos válidos: Store añade metadatos de catálogo y aplica memoria local finita; puede olvidar instrucciones y práctica sin soporte, pero no rellena recursos ni modifica cuerpos o parentescos. Guardar confirma esa adopción. El acceso `readOnly` conserva la base de origen, aunque la representación cargada en memoria adopte el catálogo cuando el esquema lo admite. Esta compatibilidad se comprobó en copia y es distinta del comienzo desde cero de la publicación. Deben conservarse juntos base y build anteriores: el lector antiguo no tiene el contrato de las referencias tecnológicas que ya salieron de RAM.

Una actualización debe mantener inactivos los CLI independientes de acceso y almacenamiento y cualquier escritura SQL directa. El lease SQLite `world.lock` excluye otras instancias del servidor, pero esos comandos no comparten el lease. Comparar el estado durable antes de reemplazar archivos detecta cambios previos; no convierte el reemplazo en una transacción universal.

Se comprueba el backend en loopback antes de exponerlo por TLS. Si ya se intentó arrancar el backend nuevo, un fallo conserva la base actual y detiene solo los servicios propios; no se restaura una base antigua sobre un mundo que pudo avanzar. La recuperación explícita en copia descrita arriba sigue siendo una operación distinta y revoca las sesiones de esa copia.

## Territorio y continuidad

El mundo se genera por regiones de 16 × 16 celdas con coordenadas positivas y negativas; no conserva el borde de 40 × 28. El límite técnico es ±10 millones de celdas, con extremo superior excluido. La cámara recibe ventanas de hasta 96 × 64. Solo los alrededores de los habitantes avanzan: las regiones archivadas conservan sus cambios y congelan su ecología. El archivo en disco puede crecer con la exploración.

La fuente para grabación usaba reglas/protocolo **6** y SQLite **4** (histórico, `03470e3`). Las versiones vigentes figuran en [docs/ESTADO.md](docs/ESTADO.md). El lector valida el origen antes de migrar; V5→V6 añade cuentas líquidas vacías y nunca llena recipientes. La actualización anterior a `bf6431b` conservó el mundo y sus sesiones al pasar de SQLite 3 a 4; `7d8777c` comenzó otro mundo según la política vigente. El archivo V4 anterior conserva su defecto de madera fuera de cota: el inicio V5 fue un mundo nuevo autorizado, no una migración exitosa de ese V4. El contrato de archivo y recuperación está en [CONSTRUCCION.md](docs/CONSTRUCCION.md#territorio-procedural-y-archivo); [EVIDENCIA.md](docs/EVIDENCIA.md#actualización-sin-reiniciar-el-mundo) registra aquel cambio de esquema.

En `bf6431b`, 256 recetas y generación tecnológica 32 detenían la búsqueda. El catálogo publicado desde `7d8777c` separa esos límites de la historia durable y mantiene acotados caché, memoria, proyectos y colas pendientes. Snapshot, definiciones, estadísticas y recibos se confirman juntos; un fallo conserva las colas y no confirma órdenes. El disco puede crecer y no hay almacenamiento ilimitado ni reconstrucción de episodios perdidos. La construcción conserva su gramática de seis componentes. [REGLAS](docs/REGLAS.md#catálogo-resoluble-y-memoria-técnica) y [CONSTRUCCION](docs/CONSTRUCCION.md#archivo-tecnológico) detallan el contrato.

## Desarrollo y comprobaciones

| Comando | Qué hace |
|---|---|
| `npm run dev` | `tsx src/server/main.ts`. Sirve la interfaz ya compilada en `dist/client`. No incluye recarga automática del cliente. |
| `npm run typecheck` | `tsc --noEmit` con `tsconfig.json` (`src`, `tests`, `scripts` y `*.config.ts`). |
| `npm run typecheck:strict` | `tsc -p tsconfig.strict.json --noEmit`. `tsconfig.json` ya activa todas las banderas estrictas; este comando ejecuta `tsconfig.strict.json` como perfil dedicado, con el mismo alcance (`src`, `tests`, `scripts` y `*.config.ts`). |
| `npm run lint` | `node --import tsx scripts/lint-estricto.mts`. Recorre `src/`, `scripts/` y `tests/` (omite `node_modules` y `dist`). Sale 1 si hay errores: CRLF, `debugger`, `@ts-ignore` / `@ts-nocheck` / `@ts-expect-error` sin justificación, `console.log` / `debug` / `info` en `src/world`, y en `tests/` o `scripts/` los códigos `TS6133`, `TS6192`, `TS6196`, `TS7030`, `TS4114` y `TS7029` que reporta `tsc --noEmit` con `noUnusedLocals`, `noUnusedParameters`, `noImplicitReturns`, `noFallthroughCasesInSwitch` y `noImplicitOverride`. En `src/` esos códigos quedan en aviso, igual que espacios finales, `catch` vacío sin comentario explicativo, `console.warn` / `error` en `src/world` y `@ts-ignore` / `@ts-nocheck` con texto. La cobertura de cabeceras `/**` es informativa y no cambia el código de salida. |
| `npm run lint:strict` | El mismo `scripts/lint-estricto.mts` con `--estricto`. Los avisos pasan a error y el comando sale 1 si queda alguno. |
| `npm test` | `tsx --test --test-timeout=600000 tests/*.test.ts`. |
| `npm run build` | `vite build && tsc -p tsconfig.server.json`. |
| `npm run check` | `npm run typecheck && npm test && npm run build`, en ese orden. No lanza `lint`, `lint:strict` ni `typecheck:strict`. |
| `npm run test:e2e` | `playwright test`. Requiere sus navegadores instalados. |
| `npm run test:smoke` | `tsx scripts/smoke.ts`. Comprueba el servidor compilado, contraseña, reinicio tras `SIGKILL` y revocación en un mundo temporal. Requiere `npm run build`. |
| `npm run test:soak` | `tsx scripts/soak.ts`. Simula cinco días del modelo con guardado SQLite por paso, reinicio y copia; escribe `artifacts/soak.json`. |
| `node --import tsx scripts/perf/banco-motor-v23.mts` | `package.json` no define `techo` y `scripts/curva-techo.mts` no está en el árbol. `scripts/lib/curva-techo-fixture.ts` no tiene CLI. Este banco mide p50/p95 del tick con `stepWorld` (`--personas`, `--hilos`, `--gpu`, `--salida`; la cabecera del fichero lista el resto). El banco de escenas es `node --import tsx scripts/perf/banco-motor-v24.mts ESCENAS.json DIRECTORIO_NUEVO`. |
| `npm run banco:red -- --clientes 12 --escalas 40,1000,10000 --pasos 5` | Mide el tamaño por campo del `state` WebSocket, egress total, descartes y sockets con hasta 12 clientes simultáneos (`scripts/banco-red.mts`). |
| `COMPUTE_NVRTC=/opt/cuda/lib64/libnvrtc.so npx tsx scripts/banco-escala-extrema-gpu.mts` | Banco del tick ecológico íntegro en SoA hasta 32 M celdas: CPU (1/8/28 hilos) frente a GPU `[0]` y `[0,1]` con residencia VRAM y control `Object.is`. |
| `npx tsx scripts/check-links.ts` | Comprueba que todos los enlaces relativos en los `.md` versionados apunten a rutas versionadas existentes. |
| `npx tsx scripts/evolution.ts --days 15 --seeds 51926,20260905 --output artifacts/evolution-nueva.json` | Observa dos réplicas autónomas, con SQLite cada 120 pasos, reinicio intermedio y copia final. No mide commit por paso. |

`SOAK_DAYS` permite entre 3 y 60 días del modelo. Un día equivale a 2400 pasos: **cuatro minutos simulados**. La ejecución acelerada mide el motor y el guardado; no acredita varios días de operación real ni sustituye la prueba en un móvil físico.

El observador multisemilla admite entre 15 y 25 días y de una a 32 semillas distintas. Usa una ruta de salida nueva para conservar comparaciones. El soak corregido `soak-v5-provision.json` y la extensión terminada de veinticinco días `evolution-v5-extended.json` tienen salida 0 en sus registros `.execution.json`. La observación corregida anterior `evolution-v5-provision.json` conserva salida 143 de causa indeterminada, aunque su informe y comprobaciones estén completados. `soak-v5.json` y `evolution-v5.json` corresponden a la base anterior. [EVIDENCIA](docs/EVIDENCIA.md) interpreta cada resultado con sus fuentes. No ejecutes compilaciones que reemplacen el build de una revisión activa: valida un candidato en salida y mundo temporales separados. Las fuentes y los artefactos deben corresponder al mismo código.

Las pruebas incluyen controles emparejados de alimento, refugio, encuentro, recuerdo pertinente/irrelevante y aprendizaje desactivado, además de fauna individual, invención, ecología, archivo y renderizado. [EVIDENCIA.md](docs/EVIDENCIA.md) registra los resultados de la revisión vigente y Git conserva los anteriores; un mecanismo implementado o un comando documentado no equivalen a una ejecución aprobada.

Para las pruebas de navegador, ejecuta primero `npx playwright install chromium` y `npm run build`. La [evidencia de esta entrega](docs/EVIDENCIA.md) registra los resultados y sus límites.

### Diagnóstico reproducible de supervivencia

`scripts/survival-matrix.py` ejecuta por defecto tres mundos normales independientes, semillas **51926, 42 y 20260905**, durante **60000 pasos (25 días)**, con reinicio exacto en 30000. Usa una copia de fuentes fijada en Git y una salida nueva; no abre ni reinicia la carta privada. La fuente debe tener sus dependencias instaladas y permanecer inmóvil durante la prueba.

```sh
python3 scripts/survival-matrix.py /ruta/fuente-fijada /ruta/salida-nueva --source-sha SHA_COMPLETO --run
```

Sin `--run` imprime la configuración. En Linux limita tiempo, heap, disco, snapshots, logs y procesos hijos propios; `--help` describe sus opciones. Por defecto ejecuta tres procesos, con 1024 MiB de heap y hasta 8192 MiB de salida por semilla; el heap no limita toda la memoria RSS. El auditor TypeScript guarda cada 120 pasos si hay journal, o cada paso para la fuente anterior sin journal, comprueba cada evento contra SQLite y verifica la recarga final. Una cola completa permite los lotes sin perder hechos de la ventana visible.

`--seeds 314159 271828 161803` selecciona otro conjunto y conserva su orden en el informe. Admite enteros distintos entre 0 y 4294967295; rechaza duplicados y valores que el motor normalizaría a otra semilla antes de crear la salida. Selecciona las semillas de contraste antes de observar resultados y conserva también los desenlaces adversos. La semilla no cambia el conjunto de leyes; los hashes del producto y del ejecutor distinguen cada experimento.

El informe separa vecinos de S/I, intervalos de vida, presión corporal, acciones, edades y oportunidades familiares. Estas últimas son muestras posteriores a las acciones y posibles costes de nacimiento, no causas exclusivas de infertilidad. Los puntos de recuperación por riesgo pueden preceder hasta 120 pasos a la observación; ambos tiempos se registran. Los stocks activos y el agua geométricamente cercana no prueban acceso, consumo ni disponibilidad global simultánea. El tiempo del experimento no mide rendimiento del servicio con navegador.

Los controles del auditor están incluidos en `npm test`. Los controles de procesos del wrapper se ejecutan con `python3 tests/survival-matrix_test.py`; fuera de Linux indican expresamente qué limpieza de procesos no comprobaron. La [matriz V6 cerrada](docs/EVIDENCIA.md#matriz-v6-cerrada-a-veinticinco-días) conserva sus ejecutores originales, informes y hashes; reinicio en 30000, recarga final y crónica completa pasaron en las tres semillas. El cierre de integridad no convierte el resultado demográfico adverso en éxito de supervivencia.

## Laboratorio

El laboratorio de réplicas masivas (T016–T018 de `specs/001-mundo-solido-masivo/tasks.md`, campaña retirada del árbol; el puntero vigente es [specs/002-mundo-ilimitado/RETIRADA.md](specs/002-mundo-ilimitado/RETIRADA.md)) ejecuta simulaciones deterministas fuera del servidor, sin navegador ni WebSocket, para medir las leyes del mundo con cifras (constitución II: evidencia). Tres comandos npm:

```sh
# Una réplica individual determinista
npx tsx scripts/lab/replica.ts --seed 51926 --dias 10 --params "cuerpo.riesgoSenescenciaDiario=0.01,genes.varianzaFundadores=0.15" --salida artifacts/lab/mi-corrida

# Barrido masivo: producto cartesiano de --param × --replicas, en cola con concurrencia acotada
npm run lab -- --replicas 8 --dias 25 --param cuerpo.riesgoSenescenciaDiario=0.04,0.08 --param cuerpo.cuidadoReduceRiesgo=0.6,0.8

# Agregar un barrido ya corrido en resumen.json/resumen.md
npm run lab:resumen -- --entrada artifacts/lab/mi-corrida --control artifacts/lab/base
```

`npm run lab:replica` corre `scripts/lab/replica.ts` (una réplica de N días de 2400 ticks, **siempre con un `Store` SQLite temporal adjunto**: sin él las leyes de tecnología son distintas — hallazgo P3 de la revisión del 19-09 (`docs/REVISION-2026-09-19.md`, retirada; en Git) — la ventana de recetas residentes se llena a 256 y deja de poder inventar). Escribe `dia-NNN.json` por cada día (población, nacimientos, muertes por causa, fundadores vivos, generaciones vivas, diversidad de oficios, gini de recursos, fracción de celdas con comida, distancia media a agua, p50/p95 ms por tick, rss) y `replica.json` al terminar (parámetros resueltos, sha de git, digest sha256 del código de `src/world`). Salida determinista salvo tiempos y memoria.

`npm run lab` corre `scripts/lab/barrido.ts`: encola réplicas como procesos hijos con concurrencia acotada (por defecto `availableParallelism()-2`), mata el grupo de procesos completo y marca "abortada" la réplica que supere `--timeout` (600 s por defecto), y al terminar invoca automáticamente `scripts/lab/resumen.ts` sobre la salida.

`npm run lab:resumen` (`tsx scripts/lab/resumen.ts`) agrega un directorio de barrido en `resumen.json` y `resumen.md`. El semáforo 🟢🟡🔴 de `scripts/lab/resumen.ts` usa SC-002 (supervivencia de fundadores al día 10 ≥ 70 %), SC-003 (diversidad al día 5 ≥ 0,60), SC-004 (Gini ≥ 0,35 y regiones sin agua ≥ 30 %) y SC-005 (cero muertes de causa desconocida). Verde es cumplir el umbral; amarillo, quedar entre la mitad y el umbral; rojo, quedar por debajo. El grupo también queda en rojo si hay colapso temprano, rotura de determinismo o faltan datos para esas métricas. El `spec.md` de `specs/001-mundo-solido-masivo/` salió del árbol con esa campaña. El resto se reporta comparado contra el grupo de control (`params: {}`) sin semáforo propio.

**Aviso operativo: pinnear un worktree para líneas base.** El laboratorio importa el código de simulación por ruta absoluta al árbol de trabajo compartido, sin aislar una copia. Si el árbol principal sigue recibiendo commits en vivo (p. ej. otro workflow de desarrollo en paralelo), una réplica larga puede arrancar con una versión del código y terminar corriendo sobre otra sin que se note (ver el aviso de integridad en `docs/evidencia-2026-09-19/linea-base-reglas-viejas-16x25.md`). Para una línea base o comparación que deba ser estable, fija un worktree de git en el commit exacto que se quiere medir (`git worktree add`) y apunta la réplica a ese worktree en vez de al árbol principal mientras haya desarrollo activo.

Con `persistencia.cadaTicks=1` (el default de `src/world/params.ts`), guardar cada tick cuesta caro (~32 ms/tick, un día completo ≈78 s); para barridos grandes conviene pasar `--params "persistencia.cadaTicks=200"` para acelerar sin dejar de ejercitar el guardado periódico con `Store`. El fallback de código `PRODUCTION_PARAMS` (`src/server/deployment-params.ts`) es `persistencia.cadaTicks=100,persistencia.ventanaEventosTicks=24000`. La unidad de la torre `scripts/systemd/torre/publico.sh` exporta `persistencia.cadaTicks=200` y `persistencia.ventanaEventosTicks=2400`. Detalle del laboratorio en `scripts/lab/README.md`.

## Mapa del proyecto

- `src/world/`: reglas deterministas, terreno, ecología, fisiología compartida, animales, invenciones, memoria, genética, sociedad y estadísticas.
- `src/server/`: HTTP/WebSocket, sesión privada, transacciones y continuidad.
- `src/client/`: paisaje con cachés y WebGL2/Canvas 2D, carta, fichas, estadísticas, crónica y controles accesibles en DOM.
- `src/shared/`: contrato de datos visible; el navegador no recibe el estado interno completo.
- `tests/` y `scripts/`: comprobaciones y operaciones locales. Cómo lanzarlas: [tests/README.md](tests/README.md).
- `native/atlas-gpu/`: addon N-API y kernels CUDA. Diseño y contrato de error: [native/atlas-gpu/README.md](native/atlas-gpu/README.md).

El [mapa del código](docs/MAPA-CODIGO.md) recorre los módulos de esas capas y el [catálogo de scripts](scripts/README.md) lista las operaciones de `scripts/`. La [arquitectura del motor](docs/ARQUITECTURA.md) describe el proceso, los dueños y la materia; el [borrador de diseño V37](docs/DISENO-V37-BORRADOR.md) propone los frentes siguientes sin cambiar reglas ni código. El [plan](PLAN.md), la [experiencia](docs/EXPERIENCIA.md), la [construcción](docs/CONSTRUCCION.md) y las [reglas implementadas](docs/REGLAS.md) explican el alcance y sus límites. La simulación no depende de un LLM en ejecución.
