# Una Carta Para Isa — guía para Claude Code

Esta guía es un puntero. Las reglas de trabajo para agentes viven en un solo
sitio, [AGENTS.md](AGENTS.md); léela entera antes de empezar.

- **Guía de agentes:** [AGENTS.md](AGENTS.md) — seguridad de producción,
  worktrees, retención de disco, comandos, GitHub y modelos.
- **Intención que manda:** [meta viva](docs/META-VIVA.md) de Steven.
- **Constitución:** [.specify/memory/constitution.md](.specify/memory/constitution.md);
  manda sobre planes y tareas.
- **Estado publicado** (commit servido, mundo, cinta, respaldos y vuelta
  atrás): [docs/ESTADO.md](docs/ESTADO.md), la única fuente. No asumas que lo
  publicado es el HEAD de `main`.

Recordatorios que no admiten excepción (el detalle está en AGENTS.md):

- Nunca `npm run build` ni `npm run check` en el árbol principal; construye en
  `AtlasParaIsa-anexo/worktrees/<nombre>`.
- No toques `data/`, los mundos de `AtlasParaIsa-anexo/mundos/` ni
  `~/.local/bin/atlas-servidor*`.
- `main` solo con el OK de Steven y con typecheck, tests y build verdes.
- La carta (S e I, recuerdos) solo la cambia Steven.
