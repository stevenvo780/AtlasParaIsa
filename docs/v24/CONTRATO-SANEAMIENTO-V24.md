# Contrato de saneamiento V24 (`sprint/v24-saneamiento`)

Base: `3a2c23ba` (`main`). Reglas operativas: bajo paralelismo (máx. 1–2 agentes concurrentes), ownership estrictamente disjunto, tests focales por agente y verificación de cómputo bruto en la torre. No tocar `main`, producción ni textos de S, I o recuerdos.

---

## Contrato A — Motor y leyes V23 (Ola 1A + Ola 2)

### A1. Despacho de `TipoIntento.Vincular` (Ola 1A)
- En `src/world/actuar/interacciones.ts:183-193` (`aplicarVinculo`): si `(i.dato !== null && i.dato.length > 1) || (i.bytes !== null && i.bytes.length > 0)`, devolver `'paso'` para que `leyComunidades.aplicar.Vincular` (`src/world/comunidades.ts:419-429`) ejecute `aplicarEfectoSocial`.
- Cuando `dato.length === 1 && !bytes` (vínculo simple de `enviarVinculo`), `aplicarVinculo` mantiene su comportamiento actual (incluso si `v23.comunidades=false`).
- Invariante a probar: recién nacido recibe vínculo inverso en la madre (`copia`), cooperación transfiere cultura/resultado/experiencia, disputa con acuerdo (`vinculo=0`) retira y graba `agreement` + `lastDispute` en el otro actor.

### A2. `gather`, `farm`, herramientas en `person.carga`, refugios iniciales y campos zombis (Ola 1A)
- **`constructionCost()` (`src/world/inventions.ts:500-508`) + `choose()` (`src/world/decision/personas.ts:587-636`)**: con `v23.obra=true`, el coste no puede anular `gather` de madera/recursos ni impedir que `farm` disponga de madera/biomasa cuando la persona lleva una herramienta o sólido en `person.carga`.
- **`tile.cultivation` en `MundoMaterial` (`src/world/materia/mundo.ts`)**: `crecer()` debe leer el estado de cultivo de la celda (o su depósito en la arena material) para que `farm` tenga efecto material medible sin crear átomos gratis (conservación exacta = 0 violaciones).
- **Herramientas reales (`person.carga`)**: donde `v23.tecnica=true`, la recolección (`recursos.ts:309`), cultivo (`trabajo.ts:81`), abrigo portátil (`lineage.ts:331`) y agua portátil deben consultar las herramientas/recipientes reales en `person.carga` en vez de `person.technology.items` vacío.
- **Refugios iniciales (`crear.ts:165`)**: las estructuras iniciales de un mundo con `v23.obra=true` deben nacer con `obraMaterial` (piezas válidas y balance material exacto) o ser reconocidas coherentemente para dar cobijo/descanso real.
- **Campos zombis**: sustituir lecturas de `person.inventory` congelado (`personas.ts:530,694`) por estado real de `person.carga`/`cuerpo` bajo `v23.cuerpos`, y evitar que `transferEstate()` (`morir.ts:25-43`) transfiera escalares fantasma de `person.materials`/`inventory` cuando `v23.cuerpos=true`.
- **Flags `hostOpenWorldParams()` (`hardware-limits.ts:309-334`)**: eliminar colisiones activas entre flags pre-V23 y `v23.*`.
- **Sondas V25 (opt-in)**: portar las sondas limpias de `sprint/v25-sonda-natalidad`, `v25-obra-pagada-duenos` y `v25-cultura-material` + fix de censo previo al reparto (`3ce7a9c`) y `CajaGeneracionViva` (Int32).

### A3. Cruce real entre dueños sin muro invisible (Ola 2 — diseño Opus 5.5)
- En `mover.ts`, `terreno-percepcion.ts`, `personas.ts`, `ley-actuar.ts` y `contexto.ts`: los humanos deben percibir y caminar sobre el terreno compartido (`c.terreno`) aunque la celda pertenezca a otro dueño, disparando `emigrar()` al cruzar de chunk sin penalizar `"El terreno bloquea el paso"` ni fallar en `trampleTile()`/`tileIn()!`.
- Las búsquedas de interacción (`choose`, `share`, `cooperate`, `resourceDispute`, `candidatoCuidar`, caza inicial) deben consultar `c.frente` para no ser ciegas a 1 celda entre dueños.
- Garantizar conservación atómica exacta, 0 duplicación de organismos y `recordSample` fiel a la cadencia de 60 ticks.

---

## Contrato B — Servidor, Cinta CNT2, RSS y Visor (Ola 1B + Ola 1C)

### B1. Fuga de RSS y estabilidad de servidor/cinta (Ola 1B)
- **Poda en `EscritorCinta` (`src/server/cinta/escritor.ts`)**: propagar bajas de páginas retiradas desde `fuente.ts`/`vista.ts` (`paginasRetiradas` / `tilesRetiradas`) para ejecutar `.delete()` en `this.teselas`, `this.grabadas[0..1]` y `this.sucias[0..2]`.
- **`flush()` en `tape-worker.ts:146-149`**: eliminar el cierre ciego cada 1.000 ms en niveles `L1–L4` (y en `L0` solo flushear flujos ligeros o respetar `FOTOGRAMAS_BLOQUE = 32` / timeout de inactividad real), evitando bloques de 1 solo fotograma y explosión de `bloques` en SQLite/RAM.
- **Otros acumuladores**: podar `EmisorFotoDueno.#obras` al retirarse/destruirse obras; limpiar sesiones expiradas en `gateway.ts:169` y `sim-worker.ts:728`; eliminar el `#reunirMundo()` forzado cada 200 ticks en `app.ts:983-994` usando `corte.serie` ya calculado con `quimicaDe(contexto).totalSustancias()` (corrigiendo `serie.sustancias`).
- **Invariantes y concurrencia**:
  - Reparar `Muestreador` en `app.ts:1634` para que se ejecute de verdad en producción con `motorHilos > 1`.
  - Comprobar `pasoEnCurso` en `prepararCinta()` (`app.ts:927`) antes de recargar el motor tras fallo de cinta.
  - Mover `GET/PUT /api/cinta/marcador` (`marcadores.ts:39-73`) fuera del hilo HTTP (al worker de cinta o modo asíncrono no bloqueante).
  - Timeout en `detallePersona` (`app.ts:1034-1044`) y recorte de poliminós por `cells`/`footprint` en `gateway.ts:225`.

### B2. Contrato de datos Vivo ↔ Cinta CNT2 (Ola 1B)
- **`reducir.ts:122`**: incluir `vista.animals ?? []` en `densidades()` para nivel 3 (corregir desaparición total de fauna en n3).
- **Modo vivo (`motorHilos > 1`)**: `reunirCorte()` / proyección en vivo debe conservar o proyectar los campos V23 (`tile.mat`, `tile.T`, `tile.paved`, `sustancias`, `reaccionObservada`, `cuerpoVisto`, `crianza`, `tecnicaVista`, `animal.v23`, `structure.piezas`).
- **CNT2 (`fuente.ts`, `fotograma-dueno.ts`, `vista.ts`, `cuerpo-columna.ts`)**:
  - Completar `cuerpoVisto` sin cast inseguro (incluir `masaAdulta`, `embrion`/gestación y compartimentos esenciales o mantener opcionalidad tipada segura).
  - Emitir `lotes` (fuegos, cadáveres, piezas sueltas), `animal.v23`, `person.crianza`, `regionesVivas`, `reaccionObservada` de todos los dueños (no solo dueño 0), inventario/herramienta visible de todos los dueños y `recentLegacy` ordenado por `diedAt` descendente.

### B3. Visor vivo, sin congelamiento ni datos falsos (Ola 1C)
- **Reloj y animación (`dvr-player.ts`, `landscape.ts`, `game.ts`)**:
  - Cambiar el modo inicial sin preferencia guardada de `'tiempo-real'` (144 s/foto) a una cadencia fluida continua (p. ej. `'paseo'` / `'ritmo'` 1×) manteniendo `'tiempo-real'` como opción explícita.
  - Desacoplar `actionActive` (`landscape.ts:2132`) del corte fijo de 7 s mientras la reproducción siga activa (`!world.paused` y reproductor en `playing`).
  - Suavizar `seguirBorde()` (`dvr-player.ts:437-452`) en Turbo para drenar cola continua sin `jump()` duro cada 2 s.
  - Alinear el reloj de `pick()` (`landscape.ts:4320,4329`) con `this.motionClock`.
- **Datos visibles y honestos**:
  - Arreglar `showActionTool` (`landscape.ts:3657-3659`) para mostrar herramientas reales (derivadas de `tecnicaVista`/`carga` cuando `technology.items` está vacío).
  - Separar `esHistoria()` de `vistaGrabada()` (`game.ts:148`) permitiendo detalle `persona` y **Red de confianza** en Borde vivo.
  - Usar `vistaMotorActual()` en `game.ts:1388` (eliminar `"Lo que miras: en vivo"` falso en Historia).
  - Cablear reacción real en `inspector-view.ts:130` (sin hardcodear `undefined`), métricas/estado real de colas en `panel-motor.ts:159` y asignar `personaInspeccionada` al iniciar sobre S o usar `irAPersona()`.
- **Eliminar WS redundante y desacoplar `game.ts`**:
  - No mantener suscripción de deltas `/ws?ack=1` descartando el 100 % cuando la cinta está activa (`connection.ts:208`).
  - Extraer estado de reproducción/cinta y vistas fuera de `game.ts` en módulos cohesivos.
