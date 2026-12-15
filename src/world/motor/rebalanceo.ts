/**
 * Reparto de chunks entre dueños por tiempo de pared (carril m7; ARQ-motor §3.8). Las firmas de las cuatro funciones
 * las fijó la preparación de la oleada y las consume m4a (y srv para `hilos: 'auto'`). Son funciones puras: se prueban
 * sin motor, sin hilos y sin reloj. Las medidas (ms de pared) las toma el coordinador; aquí solo se decide.
 *
 * El coordinador inicia con tramos Morton. `repartirPonderado` corrige las cargas contadas por página con tiempos
 * medios por dueño, y `alisarFasesEco` separa las páginas cuyo paso de `eco` cae en el mismo tick.
 *
 * Idea: los chunks, en orden Morton, se cortan en `hilos` tramos contiguos de coste parecido. Un tramo contiguo en
 * Morton es una región compacta del mundo, así que los vecinos casi siempre tienen el mismo dueño y el frente entre
 * dueños es corto. El coste es el medido (EMA de ms de pared por chunk), no el contado: un hilo al que la torre le roba
 * CPU, o cuyo tramo tiene más personas, recibe menos chunks en el reparto siguiente.
 */
import { mortonCode } from '../soa/morton.js';
import type { Hilo } from './contratos.js';

// ── Parámetros del reparto: viven en shared/naturaleza.ts (integrador) y se reexportan aquí ──
import { PERIODO_REBALANCEO_TICKS, VENTANAS_DESEQUILIBRADAS, UMBRAL_DESEQUILIBRIO, FRACCION_HILOS_MENOS, MARGEN_EMPATE_HZ, PESO_EMA, COTA_RETRASO } from '../../shared/naturaleza.js';
export { PERIODO_REBALANCEO_TICKS, VENTANAS_DESEQUILIBRADAS, UMBRAL_DESEQUILIBRIO, FRACCION_HILOS_MENOS, MARGEN_EMPATE_HZ, PESO_EMA, COTA_RETRASO };

/** Lo que el coordinador mide y m7 lee: por chunk residente, su posición de página y la media móvil de los ms de pared
 * que costó a su dueño; por hilo, los ms de pared de su último tramo de ventanas. */
export interface MedidaReparto {
  chunks: Int32Array;      // ChunkId residentes
  px: Int32Array; py: Int32Array;
  costeMs: Float64Array;   // EMA por chunk, alineada con `chunks`
  dueno: Int16Array;       // dueño vigente de cada uno
  hiloMs: Float64Array;    // por hilo
}

/** Media móvil exponencial del coste de un chunk: `previa` es la EMA vigente y `muestra` los ms de la última ventana.
 * Un chunk sin historia (`previa` 0 o no finita) arranca en la muestra. */
export function mediaMovil(previa: number, muestra: number): number {
  const m = Number.isFinite(muestra) && muestra > 0 ? muestra : 0;
  if (!(previa > 0) || !Number.isFinite(previa)) return m;
  return previa + PESO_EMA * (m - previa);
}

/** Desequilibrio del reparto vigente: máximo de `hiloMs` sobre su media (1 = perfecto). */
export function desequilibrio(m: Pick<MedidaReparto, 'hiloMs'>): number {
  const n = m.hiloMs.length;
  if (n === 0) return 1;
  let suma = 0, max = 0;
  for (let h = 0; h < n; h++) {
    const v = m.hiloMs[h]!;
    if (!(v > 0) || !Number.isFinite(v)) continue;
    suma += v;
    if (v > max) max = v;
  }
  return suma > 0 ? max / (suma / n) : 1;
}

/** Índices de `m.chunks` en orden Morton de su página; desempata por ChunkId para que el orden sea total y estable. */
function ordenMorton(m: MedidaReparto): Int32Array {
  const n = m.chunks.length;
  const codigos = new BigUint64Array(n);
  for (let i = 0; i < n; i++) codigos[i] = mortonCode(m.px[i]!, m.py[i]!);
  return Int32Array.from({ length: n }, (_, i) => i).sort((a, b) => {
    const ca = codigos[a]!, cb = codigos[b]!;
    return ca < cb ? -1 : ca > cb ? 1 : m.chunks[a]! - m.chunks[b]!;
  });
}

/** Coste de cada chunk en `orden`: el medido, o la media de los medidos si el chunk es nuevo (0 o no finito). Si
 * ninguno tiene medida, todos cuestan lo mismo. */
function costes(m: MedidaReparto, orden: Int32Array): Float64Array {
  let suma = 0, con = 0;
  for (let i = 0; i < orden.length; i++) {
    const c = m.costeMs[orden[i]!]!;
    if (c > 0 && Number.isFinite(c)) { suma += c; con++; }
  }
  const medio = con > 0 ? suma / con : 1;
  return Float64Array.from(orden, i => {
    const c = m.costeMs[i]!;
    return c > 0 && Number.isFinite(c) ? c : medio;
  });
}

/** Parte del coste total que debe llevar cada hilo, suma 1. Un hilo con más pared que coste asignado (la máquina lo
 * retrasa) pesa menos. Sin medida utilizable, o si cambió el número de hilos, todos pesan igual. */
function cuotas(m: MedidaReparto, hilos: number): Float64Array {
  const peso = new Float64Array(hilos).fill(1);
  if (m.hiloMs.length === hilos) {
    const asignado = new Float64Array(hilos);
    for (let i = 0; i < m.chunks.length; i++) {
      const d = m.dueno[i]!, c = m.costeMs[i]!;
      if (d >= 0 && d < hilos && c > 0 && Number.isFinite(c)) asignado[d]! += c;
    }
    for (let h = 0; h < hilos; h++) {
      const pared = m.hiloMs[h]!;
      if (asignado[h]! > 0 && pared > 0 && Number.isFinite(pared))
        peso[h] = Math.min(1 / COTA_RETRASO, Math.max(COTA_RETRASO, asignado[h]! / pared));
    }
  }
  const total = peso.reduce((a, b) => a + b, 0);
  return peso.map(p => p / total);
}

/** ¿El reparto vigente es completo, válido para `hilos` y cada dueño ocupa un solo tramo seguido en Morton? */
function repartoVigenteValido(m: MedidaReparto, orden: Int32Array, hilos: number): boolean {
  const vistos = new Uint8Array(hilos);
  let previo = -1;
  for (let k = 0; k < orden.length; k++) {
    const d = m.dueno[orden[k]!]!;
    if (d < 0 || d >= hilos) return false;
    if (d !== previo) {
      if (vistos[d]) return false;
      vistos[d] = 1;
      previo = d;
    }
  }
  return true;
}

/** Reparto nuevo: los chunks en orden Morton, cortados en `hilos` tramos contiguos de coste parecido, dando menos a
 * los hilos que la máquina está retrasando (`hiloMs` alto con el mismo coste asignado). Devuelve el dueño de cada chunk
 * de `m.chunks`. Un chunk recién activado (coste 0) cuenta con el coste medio. Si el reparto vigente ya es completo,
 * contiguo y su desequilibrio no pasa del umbral, se devuelve tal cual: no se mueve nada que ya funciona.
 * El laboratorio puede probar un orden espacial alternativo sin el atajo del reparto estable. */
export function repartir(m: MedidaReparto, hilos: number, conservarEstable = true): Int16Array {
  const n = m.chunks.length;
  if (!Number.isInteger(hilos) || hilos < 1) throw new RangeError(`repartir: hilos inválido (${hilos}).`);
  if (n === 0 || hilos === 1) return new Int16Array(n);
  const orden = ordenMorton(m);
  if (conservarEstable && m.dueno.length === n && m.hiloMs.length === hilos && desequilibrio(m) <= UMBRAL_DESEQUILIBRIO
    && repartoVigenteValido(m, orden, hilos)) return Int16Array.from(m.dueno);

  const res = new Int16Array(n);
  const coste = costes(m, orden), cuota = cuotas(m, hilos);
  let total = 0;
  for (let k = 0; k < n; k++) total += coste[k]!;
  // Cada chunk va al hilo en cuyo intervalo de coste acumulado cae su punto medio; la secuencia sale monótona.
  const asignado = new Int32Array(n);
  const limite = new Float64Array(hilos);
  for (let h = 0, acumulado = 0; h < hilos; h++) { acumulado += cuota[h]! * total; limite[h] = acumulado; }
  for (let k = 0, h = 0, antes = 0; k < n; k++) {
    const medio = antes + coste[k]! / 2;
    while (h < hilos - 1 && medio >= limite[h]!) h++;
    asignado[k] = h;
    antes += coste[k]!;
  }
  // Con tantos chunks como hilos, ningún hilo queda sin trabajo: la secuencia sube de uno en uno y toca 0 … hilos-1.
  if (n >= hilos) {
    for (let k = 0; k < n; k++) asignado[k] = Math.min(asignado[k]!, k, k === 0 ? 0 : asignado[k - 1]! + 1);
    asignado[n - 1] = hilos - 1;
    for (let k = n - 2; k >= 0; k--) asignado[k] = Math.max(asignado[k]!, asignado[k + 1]! - 1);
  }
  for (let k = 0; k < n; k++) res[orden[k]!] = asignado[k]!;
  return res;
}

/** Lotes que pesan como una unidad de carga: un lote de suelo individual requiere mucho menos trabajo que un organismo. */
export const LOTES_POR_UNIDAD = 64;

/** Carga relativa observada. Un lote de suelo individual requiere mucho menos trabajo que un organismo. */
export function pesoPagina(personas: number, fauna: number, lotes: number): number {
  // F1/F6 recorren las celdas aunque no haya organismos ni venza el paso material.
  return 12 + 4 * personas + fauna + costeEcoPagina(lotes);
}

/** Parte de `pesoPagina` que corresponde al paso material (`eco`) de la página, en las mismas unidades por tick. El paso
 * cuesta ∝ lotes y se da una vez cada `cadenciaMateria` ticks, de golpe: el peso medio lo iguala entre dueños, pero no
 * el tick en que cae. De eso se ocupa `alisarFasesEco`. */
export function costeEcoPagina(lotes: number): number {
  return lotes > 0 ? lotes / LOTES_POR_UNIDAD : 0;
}

/** Fracción de las páginas que un reparto puede mover solo por alisar `eco`: cada traslado cuesta una cesión de materia
 * y organismos. */
export const FRACCION_TRASLADOS_ECO = 0.1;
/** Un dueño no pasa de esta fracción sobre la carga media por recibir una página que alisa `eco`. */
export const MARGEN_CARGA_ECO = 1.1;

/** Qué páginas dan su paso de `eco` en el mismo tick (misma fase módulo la cadencia) y cuánto cuesta cada paso. */
export interface FasesEco {
  /** Fase de cada página, en `[0, periodo)`. */
  fase: Int32Array;
  periodo: number;
  /** Coste del paso de cada página (`costeEcoPagina`), alineado con las páginas; 0 si la página no tiene materia. */
  coste: Float64Array;
}

/**
 * Mueve las pocas páginas necesarias para que un mismo dueño no tenga varias con el mismo tick de `eco`. El coste de la
 * barrera es el del dueño más lento, y un paso de `eco` de una página (≈ 55 ms) iguala el trabajo medio de todo un
 * dueño en el tick: si dos coinciden en un dueño, ese tick vale el doble. Ningún peso medio lo corrige.
 *
 * Búsqueda local determinista y monótona: toma la celda (dueño, fase) con más coste de `eco`, conserva en ella la página
 * más cara y pasa la más ligera al dueño con menos coste en esa fase, si el traslado mejora de verdad (`Σ coste²` baja)
 * y el receptor no supera ni su propia carga previa del origen ni `MARGEN_CARGA_ECO` veces la media. Cada paso baja
 * `Σ coste²` de las celdas, así que acaba. Conserva el dueño vigente en todo lo que no mueve y devuelve `dueno` tal cual
 * (misma referencia) si no mueve nada. No cambia la física: la fase solo depende de las coordenadas de la página.
 */
export function alisarFasesEco(dueno: Int16Array, pesos: Float64Array, eco: FasesEco, hilos: number,
  cargaFijaCoordinador = 0): Int16Array {
  const n = dueno.length, { fase, coste, periodo } = eco;
  if (hilos < 2 || n < 2 || fase.length !== n || coste.length !== n || !(periodo >= 1)) return dueno;
  const cargas = new Float64Array(hilos), celdas = new Map<number, number>();
  cargas[0] = cargaFijaCoordinador;
  let total = cargaFijaCoordinador;
  for (let i = 0; i < n; i++) {
    cargas[dueno[i]!]! += pesos[i]!;
    total += pesos[i]!;
    if (coste[i]! > 0) celdas.set(dueno[i]! * periodo + fase[i]!, (celdas.get(dueno[i]! * periodo + fase[i]!) ?? 0) + coste[i]!);
  }
  const tope = total / hilos * MARGEN_CARGA_ECO;
  const asignado = Int16Array.from(dueno), bloqueadas = new Set<number>();
  // Tope de traslados por ronda: `Math.max(1, Math.ceil(n * FRACCION_TRASLADOS_ECO))` (el 10 % de las páginas y, como mínimo, 1).
  // Es independiente del tope de `repartirPorPeso`: aunque aquel no mueva nada, cada ronda de alisado puede mover al menos una
  // página, y las colisiones restantes se resuelven en las rondas siguientes.
  const limite = Math.max(1, Math.ceil(n * FRACCION_TRASLADOS_ECO));
  let movidas = 0;
  while (movidas < limite) {
    // La celda más cargada que aún puede mejorar: tiene al menos dos páginas con paso material.
    let celda = -1, peor = 0;
    const paginas = new Map<number, number>();
    for (let i = 0; i < n; i++) {
      if (!(coste[i]! > 0)) continue;
      const c = asignado[i]! * periodo + fase[i]!;
      paginas.set(c, (paginas.get(c) ?? 0) + 1);
    }
    for (const [c, k] of paginas) {
      if (k < 2 || bloqueadas.has(c)) continue;
      const v = celdas.get(c)!;
      if (v > peor || (v === peor && c < celda)) { peor = v; celda = c; }
    }
    if (celda < 0) break;
    const h = Math.floor(celda / periodo), f = celda - h * periodo;
    // Se conserva la más cara; se mueve la más ligera de las demás (menos carga y menos materia que ceder).
    let cara = -1;
    for (let i = 0; i < n; i++) if (asignado[i] === h && fase[i] === f && coste[i]! > 0 && (cara < 0 || coste[i]! > coste[cara]!)) cara = i;
    let mover = -1;
    for (let i = 0; i < n; i++) {
      if (i === cara || asignado[i] !== h || fase[i] !== f || !(coste[i]! > 0)) continue;
      if (mover < 0 || pesos[i]! < pesos[mover]!) mover = i;
    }
    let a = -1, mejor = Infinity;
    for (let o = 0; o < hilos; o++) {
      if (o === h) continue;
      const alli = celdas.get(o * periodo + f) ?? 0;
      // Mejora real: el receptor queda por debajo del origen (con un cuarto de página de holgura contra el vaivén).
      if (alli + coste[mover]! >= peor - coste[mover]! / 4) continue;
      if (cargas[o]! + pesos[mover]! > Math.max(tope, cargas[h]!)) continue;
      if (alli < mejor || (alli === mejor && a >= 0 && cargas[o]! < cargas[a]!)) { mejor = alli; a = o; }
    }
    if (a < 0) { bloqueadas.add(celda); continue; }
    celdas.set(celda, peor - coste[mover]!);
    celdas.set(a * periodo + f, (celdas.get(a * periodo + f) ?? 0) + coste[mover]!);
    cargas[h]! -= pesos[mover]!;
    cargas[a]! += pesos[mover]!;
    asignado[mover] = a;
    movidas++;
  }
  return movidas ? asignado : dueno;
}

interface CargaReparto {
  px: Int32Array;
  py: Int32Array;
  pesos: Float64Array;
  dueno: Int16Array;
  eco?: FasesEco;
  /** Tiempo medio total por dueño de la última ventana, incluido el paso material. */
  hiloMs?: Float64Array;
  /** Peso equivalente de F0 y del cierre. Solo consume presupuesto en el dueño 0. */
  cargaFijaCoordinador?: number;
}

/** Una lectura inválida de cualquier dueño invalida la ventana para todos. */
export function tiemposRepartoValidos(hiloMs: Float64Array): boolean {
  return !hiloMs.some(v => !Number.isFinite(v) || v < 0);
}

/** Corrige el reparto vigente sin reconstruirlo. El alisado de eco conserva su propio presupuesto. */
export function repartirPonderado(m: CargaReparto, hilos: number): Int16Array {
  if (hilos < 2 || m.dueno.length < 2) return m.dueno;
  const cargaFija = m.cargaFijaCoordinador ?? 0;
  const base = repartirPorPeso(m, hilos, cargaFija);
  return m.eco ? alisarFasesEco(base, m.pesos, m.eco, hilos, cargaFija) : base;
}

/** Como máximo el 10 % de las páginas por ventana, con espacio para repoblar dueños vacíos en mundos pequeños. */
export function limiteTrasladosCarga(paginas: number, hilos: number): number {
  return Math.max(hilos - 1, Math.ceil(paginas * 0.1));
}

function repartirPorPeso(m: CargaReparto, hilos: number, cargaFijaCoordinador: number): Int16Array {
  const n = m.pesos.length, cargas = new Float64Array(hilos), cantidades = new Uint32Array(hilos);
  for (let i = 0; i < n; i++) {
    cargas[m.dueno[i]!]! += m.pesos[i]!;
    cantidades[m.dueno[i]!]!++;
  }
  const media = cargas.reduce((a, b) => a + b, 0) / hilos;
  if (m.hiloMs?.length === hilos && tiemposRepartoValidos(m.hiloMs)) {
    const mediaMs = m.hiloMs.reduce((suma, ms) => suma + ms / hilos, 0);
    if (Number.isFinite(mediaMs) && mediaMs > 0) for (let h = 0; h < hilos; h++) {
      if (!cantidades[h]) continue;
      // Corrige parte del error de la estimación. Acota la influencia de esperas del sistema y de trabajo no trasladable.
      const error = m.hiloMs[h]! / mediaMs * media - cargas[h]!;
      const margen = media * 0.15;
      cargas[h]! += Math.max(-margen, Math.min(margen, error * 0.5));
    }
  }
  cargas[0]! += cargaFijaCoordinador;
  const mediaEfectiva = media + cargaFijaCoordinador / hilos;
  // La página más cara es indivisible. Por debajo de ese suelo no hay una mejora del tramo crítico.
  const objetivo = Math.max(mediaEfectiva * 1.05, m.pesos.reduce((a, b) => Math.max(a, b), 0));
  if (cargas.every(c => c <= objetivo)) return m.dueno;

  const orden = Int32Array.from({ length: n }, (_, i) => i).sort((a, b) => m.px[a]! - m.px[b]! || m.py[a]! - m.py[b]!);
  const ubicacion = new Map<string, number>();
  for (const i of orden) ubicacion.set(`${m.px[i]},${m.py[i]}`, i);
  const vecinos = Array.from({ length: n }, (_, i) => {
    const x = m.px[i]!, y = m.py[i]!;
    return [ubicacion.get(`${x - 1},${y}`), ubicacion.get(`${x + 1},${y}`),
      ubicacion.get(`${x},${y - 1}`), ubicacion.get(`${x},${y + 1}`)];
  });
  const asignado = m.dueno.slice(), movidas = new Uint8Array(n), afinidad = new Uint8Array(hilos);
  let pasos = 0;
  for (; pasos < limiteTrasladosCarga(n, hilos); pasos++) {
    let pagina = -1, destino = -1, mejor = 0;
    for (const i of orden) {
      const de = asignado[i]!, peso = m.pesos[i]!, origen = cargas[de]!;
      if (movidas[i] || cantidades[de]! < 2 || origen <= objetivo) continue;
      const mejoraMinima = Math.min(media * 0.02, peso);
      afinidad.fill(0);
      for (const vecino of vecinos[i]!) if (vecino !== undefined) afinidad[asignado[vecino]!]!++;
      for (let a = 0; a < hilos; a++) {
        const receptor = cargas[a]!;
        // Las páginas pequeñas pueden aportar su peso entero aunque ninguna alcance sola el 2 %.
        if (a === de || origen - receptor - peso < mejoraMinima) continue;
        // Reducción de la carga cuadrática dividida por 2*peso, menos el coste de romper fronteras y ceder peso.
        const ganancia = origen - receptor - peso * 1.1 + media * 0.04 * (afinidad[a]! - afinidad[de]!);
        if (ganancia > mejor) { mejor = ganancia; pagina = i; destino = a; }
      }
    }
    if (pagina < 0) break;
    const origen = asignado[pagina]!, peso = m.pesos[pagina]!;
    cargas[origen]! -= peso;
    cargas[destino]! += peso;
    cantidades[origen]!--;
    cantidades[destino]!++;
    asignado[pagina] = destino;
    movidas[pagina] = 1;
  }
  return pasos ? asignado : m.dueno;
}

/** Conserva localidad mientras el vecino tenga capacidad similar. Un dueño sin páginas puede recibir una página
 * sin desplazar materia previamente instalada. */
export function duenoPaginaNueva(cargas: Float64Array, vecino: Hilo, peso: number): Hilo {
  let menos = vecino;
  let total = 0;
  for (let h = 0; h < cargas.length; h++) {
    total += cargas[h]!;
    if (cargas[h]! < cargas[menos]!) menos = h;
  }
  const margenLocal = Math.max(cargas[menos]! + 2 * peso, total / cargas.length);
  return cargas[vecino]! + peso <= margenLocal ? vecino : menos;
}

/** Si toca rebalancear en este tick, dado el historial de desequilibrios de las últimas ventanas (la más reciente al
 * final). Se llama una vez por ventana; tras rebalancear, el coordinador vacía el historial. El control periódico también
 * evalúa los picos de eco, aunque la carga media esté equilibrada. */
export function tocaRebalancear(tick: number, historial: readonly number[]): boolean {
  if (tick > 0 && tick % PERIODO_REBALANCEO_TICKS === 0) return true;
  if (historial.length < VENTANAS_DESEQUILIBRADAS) return false;
  for (let i = historial.length - VENTANAS_DESEQUILIBRADAS; i < historial.length; i++)
    if (!(historial[i]! > UMBRAL_DESEQUILIBRIO)) return false;
  return true;
}

/** Los números de hilos que `hilosAuto` necesita medir a partir de `actual`: T y ¾T (sin repetir, al menos 1). */
export function candidatosAuto(actual: number): number[] {
  const t = Math.max(1, Math.floor(actual));
  const menos = Math.max(1, Math.floor(t * FRACCION_HILOS_MENOS));
  return menos === t ? [t] : [t, menos];
}

/** `hilos: 'auto'`: cuántos dueños usar, dados los Hz medidos con cada número de hilos probado. Gana el de más Hz; si
 * varios quedan a menos de `MARGEN_EMPATE_HZ` del mejor, el menor de ellos (deja CPU a la torre). Sin medidas útiles
 * devuelve `maximo`. */
export function hilosAuto(medidas: ReadonlyMap<number, number>, maximo: number): number {
  const tope = Math.max(1, Math.floor(maximo));
  let mejor = 0;
  for (const [hilos, hz] of medidas)
    if (Number.isInteger(hilos) && hilos >= 1 && hilos <= tope && hz > 0 && Number.isFinite(hz) && hz > mejor) mejor = hz;
  if (mejor === 0) return tope;
  let elegido = tope + 1;
  for (const [hilos, hz] of medidas)
    if (Number.isInteger(hilos) && hilos >= 1 && hilos <= tope && hz >= mejor * (1 - MARGEN_EMPATE_HZ) && hilos < elegido) elegido = hilos;
  return elegido;
}
