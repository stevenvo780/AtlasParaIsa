/**
 * Literales de la ecología escalar, compartidos con la estimación de reposición local.
 * El agua es fracción de llenado por paso; el hambre y la sed, puntos en [0, 1].
 */

/** Fracción de llenado que la lluvia aporta por paso de ecología. */
export const RECARGA_LLUVIA = 0.008;
/** Goteo de un manantial por paso de ecología, en fracción de agua potable. */
export const RECARGA_MANANTIAL = 0.002;
/** Agua potable que se evapora por paso de ecología con luz. */
export const EVAPORACION_LUZ = 0.00015;
/** Agua potable que se evapora por paso de ecología sin luz. */
export const EVAPORACION_OSCURIDAD = 0.00003;
/** Probabilidad de que un sorteo del tiempo sea lluvia. */
export const PROB_LLUVIA = 0.4;
/** Luz al amanecer y al anochecer (1 de día, 0 de noche). */
export const LUZ_CREPSCULO = 0.4;
/** Coeficiente de rebrote del alimento por paso de ecología, antes de luz, humedad y hueco. */
export const CRECIMIENTO_COMIDA = 0.006;
/** Sed en [0, 1] que suma un tick, antes de la demanda hídrica del cuerpo. */
export const SED_POR_PASO = 0.00045;
/** Hambre en [0, 1] que suma un tick, antes de la demanda de alimento del cuerpo. */
export const HAMBRE_POR_PASO = 0.00027;
/** Hambre en [0, 1] que calma una unidad de alimento. */
export const HAMBRE_POR_UNIDAD = 4.8;
/** Sed en [0, 1] que calma una unidad de agua. */
export const SED_POR_UNIDAD = 3;
/** Ticks entre sorteos del tiempo (lluvia o cielo abierto). */
export const INTERVALO_TIEMPO_TICKS = 600;
/** Ticks entre pasos de la ecología escalar. */
export const INTERVALO_ECOLOGIA_TICKS = 10;
