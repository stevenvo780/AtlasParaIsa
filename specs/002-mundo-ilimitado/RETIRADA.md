# Spec 002 retirada

Las campañas Spec Kit `specs/001-mundo-solido-masivo/` y `specs/002-mundo-ilimitado/`
salieron del árbol el 14-12-2026. Siguen íntegras en Git:

```sh
git show 0aac75f9:specs/002-mundo-ilimitado/tasks.md
git ls-tree -r --name-only 0aac75f9 specs/
```

Los informes que cita [EVIDENCIA](../../docs/EVIDENCIA.md) están en
[docs/archivo/informes-002](../../docs/archivo/informes-002/); el último estado de
la campaña se resume en [ESTADO](../../docs/ESTADO.md#trabajo-en-curso).

Este directorio se conserva a propósito: `.specify/scripts/bash/create-new-feature.sh`
numera la siguiente feature a partir de los directorios `specs/NNN-*`. Sin él, la
próxima sería `001` y chocaría con la rama histórica `001-mundo-solido-masivo`. Con
él, la siguiente es `003` (si no quieres reutilizar el nombre histórico
`003-criterios-realismo`, pasa `--number 004`).
