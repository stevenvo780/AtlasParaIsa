# Una Carta Para Isa — guía para agentes

- **Brújula:** lee [meta viva](docs/META-VIVA.md) (intención de Steven,
  02-dic-2026), [GOAL.md](GOAL.md), [PLAN.md](PLAN.md) y
  [constitución](.specify/memory/constitution.md) (v2, principios I–VIII;
  manda sobre planes y tareas) antes de tocar reglas. Lee también
  [validación](docs/VALIDACION.md) (incluye la Puerta V30) y
  [reglas](docs/REGLAS.md) / [evidencia](docs/EVIDENCIA.md) del área que tocas.
- **Estado publicado** (qué commit, qué reglas, qué mundo):
  [docs/ESTADO.md](docs/ESTADO.md), la única fuente; README, PLAN y esta guía
  enlazan a ella en vez de copiarla. No asumas que lo publicado es el HEAD
  de `main`.
- **Seguridad de producción:** nunca `npm run build` ni `npm run check` en el
  árbol principal; construye siempre en worktrees aislados (`dist/` es local).
  No toques `data/`, los mundos del servidor público en
  `AtlasParaIsa-anexo/mundos/` ni `~/.local/bin/atlas-servidor*`; el
  laboratorio usa `CARTA_DATA_DIR` temporal. El respaldo del mundo público
  antes de cualquier publicación se lanza con
  `systemctl --user start atlas-respaldo-publico.service`. Conserva releases
  y mundos anteriores y el procedimiento de vuelta de ESTADO.
- **Retención de disco** (Steven e Infra, 14-dic-2026): como máximo **2
  mundos completos** en `AtlasParaIsa-anexo/mundos/`: el vigente y uno de
  referencia, que retiene el mundo y la cinta que necesita la vuelta atrás
  documentada en [ESTADO](docs/ESTADO.md). Al cerrar una versión nueva se
  retiran las cintas y mundos más viejos, dejando un resumen ligero en
  `archivo/`; los temporales de benchmarks se borran al terminar cada corrida
  y los worktrees cerrados se retiran con `git worktree remove` +
  `git worktree prune`. La cinta de producción usa un presupuesto de poda de
  50 GB (`topeBytes`, `src/shared/cinta.ts:20`) y una reserva de 4 GiB de
  disco (`RESERVA_DISCO`, `src/server/cinta/poda.ts:7`), que el podador
  aplica en la escritura ordinaria; no cubren la siembra inicial de páginas
  dormidas al abrir época (`sembrarDormidas`, `src/server/cinta/escritor.ts`).
- **Worktrees:** junto al repositorio solo existe
  `AtlasParaIsa-anexo/` con `worktrees/`, `mundos/`, `publicaciones/` y
  `archivo/`. Todo worktree nuevo va a `AtlasParaIsa-anexo/worktrees/<nombre>`
  (`git worktree add ../AtlasParaIsa-anexo/worktrees/<nombre> …`); nunca
  carpetas `AtlasParaIsa-*` sueltas ni worktrees dentro del repositorio. Al
  terminar, `git worktree remove` (la rama conserva los commits).
- **Comandos:** `npm run typecheck`, `npm test` (suite larga; lánzala en
  segundo plano con `timeout 1200`), `npm run build` y la
  [Puerta V30](docs/VALIDACION.md) antes de publicar. Laboratorio:
  `npm run lab -- --replicas N --dias D [--param a.b=v1,v2]` con
  `CARTA_DATA_DIR` temporal.
- **Hardware de la torre:** 32 hilos, 125 GiB, RTX 5070 Ti + RTX 2060. El
  límite lo pone el hardware (Principio V): sin topes de software ni
  reguladores por reloj de pared. Docker de pruebas solo con
  `DOCKER_CONTEXT=lab`, nunca en el Docker del host. Prioridad: el público se
  lanza como `carta-isa` con CPUWeight/IOWeight 10000; las réplicas de
  laboratorio son `node` (SCHED_IDLE) y no le quitan CPU al público.
- **GitHub:** empuja ramas de trabajo (`sprint/*`, `codex/*`) con
  `git -c credential.helper= -c credential.helper='!gh auth git-credential' push origin <rama>`.
  `main` solo con OK de Steven y con typecheck+tests+build verdes.
- La carta (S e I, recuerdos) solo la cambia Steven.
- **Modelos (Steven, 02-dic-2026):** calidad primero con el modelo más capaz
  que lo resuelva bien a la primera. **Prohibidos:** OpenRouter, OpenCode Go,
  Muse Wonder Full y Astra. Terra/Luna solo para tareas mecánicas sin
  criterio (buscar, mapear, resumir logs), nunca para escribir código del
  motor. Toda entrega delegada la revisa otro modelo distinto del que la
  escribió (revisión cruzada obligatoria). El orquestador orquesta, diseña y
  revisa; no hace él mismo el trabajo voluminoso. Detalle en
  [meta viva](docs/META-VIVA.md).
