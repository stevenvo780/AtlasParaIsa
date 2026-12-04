# V26 tras 127 días del mundo público

El 4 de diciembre de 2026 a las 14:52 UTC habían pasado 24 h 33 min desde el arranque de V26. El mundo alcanzó el tick 307.198, en el día 128 del visor. La comparación usa tres respaldos horarios de la misma ejecución y una lectura de `/health`. [Contrato de publicación](evidencia-2026-12-02/publication-v26.json).

## Tres cortes del mundo

| Respaldo (UTC−05) | Tick / día del visor | Personas | Nacimientos / muertes acumulados | Fauna residente | Regiones activas / descubiertas |
|---|---:|---:|---:|---:|---:|
| 3 dic., 10:00 | 32.200 / 14 | 55 | 55 / 16 | 862 | 84 / 145 |
| 3 dic., 21:00 | 222.200 / 93 | 426 | 1.272 / 862 | 646 | 168 / 517 |
| 4 dic., 09:00 | 303.200 / 127 | 820 | 2.991 / 2.187 | 1.621 | 346 / 714 |

| Día del visor | Comunidades | Obras registradas | Reparaciones / transiciones a ruina | Trueques / pavimentaciones | Pérdidas / redescubrimientos de recetas |
|---|---:|---:|---:|---:|---:|
| 14 | 2 | 273 | 167 / 37 | 0 / 0 | 23 / 0 |
| 93 | 25 | 1.023 | 2.387 / 657 | 4 / 7 | 180 / 0 |
| 127 | 48 | 1.513 | 2.946 / 786 | 66 / 43 | 250 / 0 |

Cada fila procede del slot principal de una copia descomprimida de un respaldo, abierta en solo lectura. Se comprobó el SHA-256 del manifiesto de cada corte y se leyeron sus contadores y tamaños de colección. El día del visor empieza en 1. El tick 303.200 equivale a 126,33 días simulados. Las poblaciones y las obras son existencias de cada corte, y los sucesos son acumulados.

## Qué aprendimos

- **Hay recambio humano y expansión a largo plazo en esta ejecución.** Las 820 personas del último corte cuadran con 16 iniciales, 2.991 nacimientos y 2.187 muertes. El clasificador atribuyó 1.856 muertes a senescencia, 310 a exposición y 21 a inanición. La atribución parcial por daño acumulado sigue abierta en S4. La evidencia corresponde a una ejecución con territorio en expansión. [Revisión V26 y panel de ocho semillas](REVISION-V26-2026-12-02.md).
- **La fauna visible repuntó mientras su balance reproductivo siguió en déficit.** El primer corte llevaba 468 nacimientos y 351 muertes de fauna. En el día 127 llevaba 2.497 nacimientos y 6.919 muertes, una razón de 0,36. La abundancia residente cambió junto con la expansión y la residencia de regiones. Queda medir por separado fundación, entradas y salidas para atribuir ese repunte y resolver S1.
- **Las obras acumulan historia y muchas siguen en proyecto.** Al día 127 había 1.169 obras pendientes sin piezas y 225 pendientes con piezas. De las 111 actualmente en ruina, 76 carecían de piezas y 35 las conservaban. Solo ocho estaban terminadas, con piezas y fuera de ruina. Las 786 transiciones a ruina cuentan sucesos a lo largo de la ejecución. La cifra de 111 cuenta el estado actual. La representación debe distinguir un proyecto, las piezas colocadas, una obra que presta servicio y los restos de una ruina.
- **Una ejecución larga mostró trueque, pavimentación y mantenimiento, con pérdidas culturales todavía acumulativas.** Hubo 62 de los 66 trueques y 36 de las 43 pavimentaciones entre los dos últimos cortes. Las pérdidas de recetas subieron a 250, con cero redescubrimientos en esta ejecución. El redescubrimiento sigue siendo posible en laboratorio y escaso en el panel de V26. [Salvedad S2](REVISION-V26-2026-12-02.md#61-salvedades-mayores-s1s4--prioridad-de-v27).
- **La velocidad de arranque sobrestima el ritmo a escala madura.** Frente a los 76,39 Hz puntuales a los 64 s, el avance neto fue de 13,34 ticks/s hasta el primer respaldo, 4,80 hasta el segundo y 1,87 hasta el tercero. En el mismo periodo, las teselas activas pasaron de 21.504 a 43.008 y 88.576. Estas muestras permiten dimensionar el ritmo observado. Atribuir el coste a una fase o demostrar el aporte de cada GPU requiere perfilar un corte equivalente.
- **El motor recuperó el guardado y siguió avanzando.** A las 04:56 UTC falló el tick 244.921 y se retomó desde el 244.800. En la lectura final `/health` reportó una recarga, ambas GPU `ok` y estado `degradado`. Systemd registró cero reinicios. El campo de parámetros serializado ya tenía `hilos=1` y `gpu=[]` en los cortes previos a la recarga, por lo que se necesita telemetría de ejecución para verificar el reparto efectivo tras recuperar.

## Qué debe poder mostrar el visor

El corte del día 127 ofrece evidencia visual de zonas pobladas, pavimento, obras parciales y ruinas. Los recuentos de cámara, las existencias residentes y los sucesos acumulados necesitan etiquetas de alcance propias. El historial residente disponible en ese corte va del tick 246.000 al 303.000, unos 24 días simulados. Una vista de toda la ejecución necesita los respaldos o la cinta con la cobertura y resolución disponibles.

## Verificación del visor corregido

Se comparó el cliente publicado con la corrección local en Chromium a 1440×900, 768×1024 y 390×844. Ambos recibieron la misma proyección desidentificada del respaldo del tick 303.200. La cámara de comparación se situó cerca de `(142, -2)`, una ruina con una pieza conservada. La ficha separó ese estado de un proyecto vacío en `(175, 3)`. El corte conserva el estado físico del respaldo y la comparación se ejecuta sin sesión ni conexión al mundo en marcha.

El color de la composición mineral ya actúa como un tinte sobre el suelo y la madera residual deja una señal pequeña. Se retiraron los refugios dibujados a partir de una marca de terreno y los andamios de proyectos vacíos sin seleccionar. Vidas dejó libre el minimapa normal y ampliado en las dos resoluciones de escritorio. Una regresión independiente en el navegador verifica que, al saltar en la cinta, se descartan la pavimentación y los cuerpos del tramo anterior.

### Refugios y obras sobre el mismo corte

Se comparó el visor de la revisión anterior con la corrección en el mismo respaldo. En `(297, 103)` tres piezas dan una cobertura portante de 52,35 % y cobijo de 39,05 %. En `(272, 139)` diez piezas de dos sustancias dan cobertura de 69,58 % y cobijo de 51,91 %. La ruina vecina `(298, 103)` conserva cuatro piezas y 25,85 % de área portante, con cobijo cero. Las ocho obras terminadas fuera de ruina del corte tienen planta de una casilla. La unión de cubiertas en huellas mayores se comprobó por separado con una planta en L de prueba.

La cubierta se ajusta al área portante y se lee por su plano superior, alero y apoyos de dibujo. La ficha muestra la planta y el abrigo registrados. Al tocar el techo se selecciona la obra. Las piezas instaladas de temperatura ambiente se dibujan una vez, y los depósitos fríos sin forma de una casilla se representan por el mayor a ras de suelo. La ficha conserva el detalle de cada lote. Las líneas de crianza se muestran al inspeccionar un habitante vinculado.

### Asentamiento a zoom habitual y respuesta de la cámara

En la proyección de 96×64 alrededor de S, el mismo respaldo contiene 151 obras, 136 de ellas sin piezas y 15 parciales. El encuadre denso cerca de `(-69, 216)` mezcla habitantes, cultivos y tránsito. Al aislar el dibujo de objetos del suelo en Chromium desaparecieron casi todos los puntos negros y barras grises de la referencia. A zoom habitual quedan visibles las cubiertas compactas, las piezas de obra, los cultivos y los objetos calientes. Los lotes fríos se distinguen al acercar y siguen disponibles en el inspector.

El visor prepara el terreno por tandas y prioriza la zona de la cámara. El modo Ligero conserva la interpolación de los estados recibidos y respeta la preferencia de movimiento reducido. La cinta pide primero un fotograma para la cámara en Paseo o pausa y cancela precargas de una ventana que el usuario ya dejó. El ensayo de paneo en Chromium usó tres repeticiones por cliente con la misma proyección local. Mide el renderizado y la respuesta a la entrada en ese entorno. El ritmo de simulación y la latencia de red del servidor público se miden por separado.
