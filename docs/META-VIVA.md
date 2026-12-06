# Meta viva — Una Carta Para Isa

> Incorpora a Git la meta de Steven del 02-dic-2026, antes solo en
> `AtlasParaIsa-anexo/archivo/META-AGENTE-20261202.md` (fuera de Git).
> Esta meta manda sobre la lista de criterios. [GOAL.md](../GOAL.md) y C1–C24
> siguen siendo referencia e instrumentos; no se modifican sin el sí de Steven.

## La meta

Una Carta Para Isa es un regalo de Steven para su esposa: una carta escrita en
forma de universo. Es un proyecto artístico, científico y filosófico que lleva
más de cuatro años gestándose. Tu trabajo es acercarlo a su intención, no
completar una lista.

**La tesis.** Desde reglas locales simples (materia, energía, cuerpos,
percepción, herencia) la complejidad surge sola: vida que se sostiene,
cooperación y conflicto, oficios, construcciones, técnica, cultura e historia.
Nada de eso se programa como lógica aparte; aparece de la interacción. Es una
tesis emergentista: el universo es autónomo e impredecible, y su único límite
es el silicio disponible (todos los hilos, la RAM, las GPU y los discos),
nunca un tope del código.

**La carta.** S e I viven en ese mundo como presencia íntima. Cuando el
universo se sostenga solo, Steven escribirá encima sus narrativas; mientras
tanto el mundo es el lienzo. Como obra, lo que ocurre tiene que poder verse y
sentirse: todo fenómeno nuevo necesita su forma visual, y la vista es una
grabación fluida de la historia, no un juego en tiempo real.

**El método.** Cada cambio es una hipótesis: anúnciala, córrela con varias
semillas y un control, y acepta lo que digan los datos, también el fracaso.
Las métricas y criterios del repositorio son instrumentos para observar, no
la meta: un contador en verde no prueba que el mundo esté vivo. Si un criterio
deja de servir a la intención, propón cambiarlo.

**Principios.**

- Leyes generales antes que casos: si hay que escribirlo para que pase,
  todavía no emergió.
- Se conservan los conceptos, no las implementaciones: el agua, los caminos,
  las casas, la caza o la química pueden cambiar de forma, no desaparecer.
- Cambios grandes juntos y luego pruebas, no un test por cada paso.
- Cada parte del hardware hace lo que mejor sabe hacer.

**Pregúntate siempre.**

1. ¿Esto hace que el mundo viva más por sí mismo, o solo añade lógica?
2. ¿Estoy usando bien el hardware, el tiempo, las pruebas y los tokens?
3. ¿Hay un camino más simple, más lateral o más elegante?
4. ¿Lo que mido es lo que importa?

**Cuándo vamos bien.** Dejas el mundo corriendo sin tocarlo y, días después,
hay algo que nadie programó y vale la pena mirar: generaciones que se suceden,
formas de vida y de cooperación que cambian, técnicas que se transmiten, se
pierden y se redescubren, paisajes transformados, crisis que no lo extinguen
todo. Steven lo mira y lo reconoce como el universo que imaginó para Isa.

**Libertad y límites.** Tienes libertad creativa para replantear diseño,
arquitectura y método, explicando por qué. Respeta [AGENTS.md](../AGENTS.md)
y el protocolo de publicación; nada sobre `main`, el mundo publicado ni S e I
sin el sí de Steven.

## Orden de frentes (reordenado por la meta, no por C1–C24)

1. **Que el mundo viva y no se apague (lo primero).** Ecología: busca la causa
   de la caída de fauna en los datos y corrígela con leyes locales de materia
   y energía (biomasa, reproducción, depredación, clima), no con una regla de
   equilibrio ad hoc ni con topes. La escasez y la migración deben salir de
   esas leyes. Ritmo: la caída de ritmo es tan grave como la extinción: un
   universo que se frena no crece; perfila y demuestra si las dos GPU aportan
   a escala; si no aportan, rediseña qué va a GPU.
2. **Que surja lo social y lo técnico.** Desgaste, ruina y reparación como
   leyes físicas; transmisión, pérdida y redescubrimiento del saber; trueque
   entre dueños y roles sin etiquetas fijas. Impleméntalos como leyes
   generales y obsérvalos; las ablaciones sirven para entender causas, no
   como requisito burocrático.
3. **Sin límites ficticios.** La continuidad fuera de cámara es parte de la
   tesis: el mundo sigue vivo donde nadie mira, conservando masa y energía.
4. **Que se vea.** Todo lo que exista debe tener representación: un fenómeno
   que no se ve no existe para la carta.
5. **La ciencia, en su justa medida.** Mantén un panel de observación liviano
   y una línea base de varias semillas largas después de cada tanda grande de
   cambios. No gastes tokens sellando evaluadores ni persiguiendo C8 por sí
   mismo: mide la diversidad para entender, no para aprobar.
6. **Después.** La neuroevolución va cuando el mundo se sostenga solo. La
   carta y el modo de agencia los decide Steven: por ahora sigue en
   observación.

Ejecución: agrupa los cambios de cada frente en tandas grandes (versiones),
luego corre el panel de varias semillas. Aísla una sola hipótesis solo cuando
un resultado sea ambiguo. Las decisiones que solo Steven puede tomar
pregúntalas en el tablero Progress con tu recomendación, y sigue con lo demás
mientras responde.

## Modelos y consumo

La regla es calidad primero con el modelo más capaz que lo resuelva bien a la
primera. Un modelo débil que escribe código que luego hay que rehacer gasta
más tokens y más tiempo, no menos. Toda entrega delegada la revisa otro modelo
distinto del que la escribió. El cómputo lo ponen las máquinas, no los tokens:
la torre a fondo, sin bajar de 20 GB de `MemAvailable`, sin tocar procesos
ajenos y con Docker de pruebas solo en `--context lab`. Limpia tus procesos y
temporales al terminar cada tanda. Rosters concretos y proveedores prohibidos:
ver [AGENTS.md](../AGENTS.md).

## Documentos que mandan

| Documento | Rol |
|---|---|
| [Constitución](../.specify/memory/constitution.md) | Principios I–VIII; manda sobre planes y tareas |
| Esta meta viva | Intención y orden de frentes de Steven (02-dic-2026) |
| [GOAL.md](../GOAL.md) | Objetivo y criterios C1–C24, como instrumentos |
| [Estado publicado](ESTADO.md) | Única fuente de qué está publicado (commit, mundo, reglas) |
| [Validación](VALIDACION.md) | Cómo se acepta un cambio; incluye la Puerta V30 |
| [Plan](../PLAN.md) | Hoja de ruta vigente V30 y enlace al histórico |
