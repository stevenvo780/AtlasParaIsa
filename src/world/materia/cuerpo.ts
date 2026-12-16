/**
 * Cuerpos de átomos. Un `Cuerpo` (materia/tipos.ts) son tres lotes ligados al organismo (celda −1): Tejido, Reserva y
 * Digestivo, más el Embrión de `gestacion`. Todo lo que entra o sale pasa por estas funciones, que solo tocan lotes del
 * dueño que llama: lo ajeno llega antes por intento y se abona aquí. Nada se crea ni se destruye salvo en `crearCuerpo`
 * (fuente declarada).
 *
 * Qué guarda cada lote:
 *  - Tejido: unidades de su plantilla (lo estructural). Salud = unidades completas (Liebig) × masa de la unidad / masa adulta.
 *  - Reserva: lo que el cuerpo gasta. Combustibles limpios (solo C, H y O: azúcares, grasas, carbono), el agua libre y los
 *    gases de la respiración. `quemar` solo corre aquí, así que nunca ve proteína ni NH₃.
 *  - Digestivo: lo comido en tránsito. `pasoLote` con la κ de la plantilla (desamina la proteína, carboniza lo que su
 *    familia abre); el cuerpo absorbe cada combustible limpio a la tasa de Arrhenius de su oxidación catalizada, que es
 *    la definición de «digerible» de la arena (`VistaLote.digerible`); el resto sale al Suelo con el tránsito.
 *
 * Tubo: con κ = KAPPA0 = 60 en las cuatro familias nada se aprovecha (oxidar un
 * combustible tiene barrera γ·D(O=O) − κ = 113 J: 9·10⁻¹¹ por tick a 310 K; desaminar o carbonizar, γ·D(C–H) − κ = 81 J:
 * 2·10⁻⁵). La dieta sale de dar κ por familia a cada plantilla, no de una lista: `KAPPA_HUMANA` abre C–C/C–H con 110
 * (grasa y carbono se absorben a 0,025 por tick: el 94 % antes de que el tránsito los saque), y deja C–O y H–H en
 * KAPPA0: una persona no aprovecha la madera (CH₂O) ni fermenta, y un herbívoro es la misma ley con κ de C–O alta.
 */
import { DEMOGRAPHY_TICKS_PER_DAY } from '../../shared/demography.js';
import type { SustanciaId } from '../../shared/materia.js';
import {
  ABSORCION_AGUA, AGUA_OBJETIVO_KG_KG, BASAL_J_KG_TICK, CAPACIDAD_ATOMO, CAPACIDAD_GAS_KG, CONDUCTANCIA_PIEL_MAX,
  CONDUCTANCIA_AIRE_FAUNA, CONDUCTANCIA_PIEL_MIN, ELEMENTOS, ESCALA_SINTESIS_FAUNA, ETA, FRACCION_EVAPORATIVA, FRACCION_O2_REFERENCIA, FRACCION_VIDA_GESTACION_FAUNA, G_SINTESIS, KAPPA0, KAPPA_HUMANA,
  LINAJE_HUMANO, M0, MASA_ADULTA_HUMANA, NE, NU, R, REPARTO_AGUA_TUBO, RESERVA_OBJETIVO_J_KG, TRANSITO_TICKS, TROUTON_J,
  T_CUERPO, UNIDAD_HUMANA, VENTILACION, VIDA_EXPONENTE, VIDA_L0,
} from '../../shared/naturaleza.js';
import type { PersonView } from '../../shared/types.js';
import type { Animal } from '../animals.js';
import { instalarCuerpoMaterial, type BodyState } from '../body.js';
import { acotarSalud } from '../demography.js';
import type { Violacion } from '../invariantes.js';
import type { Person } from '../mundo/tipos.js';
import type { Aplicado, CtxLey, CtxLeyMateria, Ley } from '../motor/acceso.js';
import { CAMPOS_CUERPO, CUERPO_ANCHO, REF_NULA, TipoIntento, slotDe, type Intento, type Registro } from '../motor/contratos.js';
import { necesidadesDeVista } from '../needs.js';
import { PAGE_CELLS, pageOf, pageOffset } from '../soa/region.js';
import { ArenaLotes } from './arena.js';
import { balanceada, copiar, crearPlantilla, leerPlantilla } from './copiar.js';
import { fluir } from './fluir.js';
import { aguaAbiertaDeCelda, conservacion, hojasDeCeldaMaterial, lotesDeCelda, refrescarCeldaMaterial, sustanciasDe, temperaturaDe, type LotesCelda } from './ley-mundo.js';
import { rearmarMuestraReaccion } from './reaccion-observada.js';
import { pasoLote, type CtxPaso } from './paso.js';
import { esGasA, favorableA } from './quimica.js';
import { puedeQuemar, quemar, romper } from './romper.js';
import {
  Parte, Rol, barreraEfectiva, nivelDeLote,
  type ArenaMateria, type Cuerpo, type Gestacion, type Kappa, type LoteRef, type Pedido, type Plantilla, type Reaccion, type ServicioQuimico,
  type Sustancia, type VistaCuerpo,
} from './tipos.js';

/** Constantes físicas del cuerpo (J, kg, K, κ): viven en `shared/naturaleza.ts` y se reexportan aquí. */
export {
  ABSORCION_AGUA, AGUA_OBJETIVO_KG_KG, BASAL_J_KG_TICK, CAPACIDAD_GAS_KG, CONDUCTANCIA_PIEL_MAX, CONDUCTANCIA_PIEL_MIN,
  FRACCION_EVAPORATIVA, FRACCION_O2_REFERENCIA, KAPPA_HUMANA, LINAJE_HUMANO, MASA_ADULTA_HUMANA, REPARTO_AGUA_TUBO,
  RESERVA_OBJETIVO_J_KG, TRANSITO_TICKS, TROUTON_J, T_CUERPO, UNIDAD_HUMANA, VENTILACION,
};

// ── Acceso al entorno ────────────────────────────────────────────────────────────────────────────────────

/** Lo que el cuerpo lee del mundo material. Es un objeto para que una prueba unitaria pueda poner el suyo. */
export const entorno = {
  sustancias: sustanciasDe, lotes: lotesDeCelda, aguaAbierta: aguaAbiertaDeCelda, temperatura: temperaturaDe, conservacion,
};

const E_H = ELEMENTOS.indexOf('H'), E_C = ELEMENTOS.indexOf('C'), E_O = ELEMENTOS.indexOf('O');
const MG = 1e-6; // kg por mg

const clamp01 = (x: number): number => (x > 0 ? (x < 1 ? x : 1) : 0);
const acotar = (x: number, lo: number, hi: number): number => Math.max(lo, Math.min(hi, x));
/** Entero con esperanza x (sin sesgo hacia el flujo nulo cuando x < 1). */
const entero = (x: number, azar: () => number): number => {
  if (!(x > 0)) return 0;
  const piso = Math.floor(x);
  return piso + (azar() < x - piso ? 1 : 0);
};

const EXACTA: Pedido = { parte: Parte.Exacta, esp: 0, cuantos: 0, kappa: null };
const exacta = (esp: SustanciaId, cuantos: number): Pedido => { EXACTA.esp = esp; EXACTA.cuantos = cuantos; return EXACTA; };
const TODO: Pedido = { parte: Parte.Todo, esp: 0, cuantos: 0, kappa: null };
const SIN_MATERIA = new Float64Array(0);
/** Solo su signo cuenta para `nivelDeLote`: el metabolismo es enzimático, como en `quemar`. */
const CATALIZADO: Kappa = [1, 1, 1, 1];

const pasos = new WeakMap<object, CtxPaso>();
function pasoDe(c: CtxLeyMateria): CtxPaso {
  let p = pasos.get(c);
  if (!p) {
    p = { arena: c.materia, quimica: c.quimica, azar: () => c.azar() };
    pasos.set(c, p);
  }
  rearmarMuestraReaccion(p, c.materia, () => c.tick);
  return p;
}

function conMateria(c: CtxLey): CtxLeyMateria {
  const m = c as Partial<CtxLeyMateria>;
  if (!m.materia || !m.quimica) throw new Error('b: v23.cuerpos exige v23.materia en el contexto del dueño.');
  return c as CtxLeyMateria;
}

// ── Lotes: sumas sobre lo que contienen ──────────────────────────────────────────────────────────────────

let IDS = new Uint32Array(32), CUANTOS = new Float64Array(IDS.length);
/** Las sustancias y sus cantidades valen hasta la siguiente lectura. */
function leer(a: ArenaMateria, l: LoteRef, cantidades = false): number {
  let n = a.especies(l, IDS, cantidades ? CUANTOS : undefined);
  if (n > IDS.length) {
    IDS = new Uint32Array(2 * n);
    CUANTOS = new Float64Array(IDS.length);
    n = a.especies(l, IDS, cantidades ? CUANTOS : undefined);
  }
  return n;
}
/** Copia ordenada por id: lo que ocurre no depende de la ranura, y el bucle puede mover materia. */
const especiesDe = (a: ArenaMateria, l: LoteRef): Uint32Array => IDS.slice(0, leer(a, l)).sort();

function atomosDeSustancia(s: Readonly<Sustancia>): number {
  let n = 0;
  for (let k = 0; k < NE; k++) n += s.atomos[k]!;
  return n;
}
function atomosDe(c: CtxLeyMateria, l: LoteRef): number {
  const q = c.quimica, n = leer(c.materia, l, true);
  let total = 0;
  for (let i = 0; i < n; i++) total += CUANTOS[i]! * atomosDeSustancia(q.sustancia(IDS[i]!));
  return total;
}
/** Masa de un lote en kg. */
export function masaLote(c: CtxLeyMateria, l: LoteRef): number {
  const q = c.quimica, n = leer(c.materia, l, true);
  let mg = 0;
  for (let i = 0; i < n; i++) mg += CUANTOS[i]! * q.sustancia(IDS[i]!).masa;
  return mg * MG;
}
function cuantosTotales(a: ArenaMateria, l: LoteRef): number {
  const n = leer(a, l, true);
  let total = 0;
  for (let i = 0; i < n; i++) total += CUANTOS[i]!;
  return total;
}
function temperaturaLote(c: CtxLeyMateria, l: LoteRef): number {
  const atomos = atomosDe(c, l);
  return atomos > 0 ? c.materia.calor(l) / (CAPACIDAD_ATOMO * atomos) : 0;
}

/** Combustible limpio: solo C, H y O, y arde. Lo que la reserva puede guardar y `quemar` sin perder N ni soltar H₂. */
function limpio(s: Readonly<Sustancia>): boolean {
  for (let k = 0; k < NE; k++) if (k !== E_H && k !== E_C && k !== E_O && s.atomos[k]) return false;
  return s.prop.qOxidacion > 0;
}

// ── Plantillas ───────────────────────────────────────────────────────────────────────────────────────────

const memoPlantillas = new WeakMap<Registro, Map<number, Plantilla>>();
function memoDe(reg: Registro): Map<number, Plantilla> {
  let m = memoPlantillas.get(reg);
  if (!m) memoPlantillas.set(reg, m = new Map());
  return m;
}

/** Plantilla por su id del `Registro`. Lanza si no existe. */
export function plantillaPorId(c: CtxLeyMateria, id: number): Plantilla {
  const reg = c.globales.registro, memo = memoDe(reg);
  let p = memo.get(id);
  if (!p) {
    const bytes = reg.leer(id);
    if (!bytes) throw new Error(`b: la plantilla ${id} no está en el Registro.`);
    memo.set(id, p = leerPlantilla(id, bytes));
  }
  return p;
}

const humanas = new WeakMap<Registro, Plantilla>();
const humanasMinerales = new WeakMap<Registro, Plantilla>();
/** La plantilla humana fundadora. Su síntesis es una asimilación (toma del digestivo y de la reserva las mismas
 * sustancias de que está hecha, dH = 0): crecer y gestar se pagan en átomos; el `Registro` da el mismo id en todo hilo. */
export function plantillaHumana(c: CtxLeyMateria): Plantilla {
  const reg = c.globales.registro;
  let p = humanas.get(reg);
  if (p) return p;
  const S = entorno.sustancias(c), U = UNIDAD_HUMANA;
  const nueva = crearPlantilla(c.quimica, reg, {
    partes: [{ id: S.H2O, nu: U.H2O }, { id: S.proteina, nu: U.proteina }, { id: S.CH2, nu: U.CH2 }, { id: S.orgP, nu: U.orgP }],
    entradas: [S.proteina, S.CH2, S.orgP, S.H2O], subproductos: [],
    kappa: KAPPA_HUMANA, captura: 0, masaAdulta: MASA_ADULTA_HUMANA, m0: M0 * MASA_ADULTA_HUMANA, linaje: LINAJE_HUMANO,
  });
  if (!nueva) throw new Error('b: la plantilla humana no se balancea con las sustancias del mundo.');
  p = memoDe(reg).get(nueva.id) ?? nueva;
  memoDe(reg).set(p.id, p);
  humanas.set(reg, p);
  return p;
}

function plantillaHumanaMineral(c: CtxLeyMateria, organica: Plantilla): Plantilla {
  const registro = c.globales.registro, conocida = humanasMinerales.get(registro);
  if (conocida) return conocida;
  const S = entorno.sustancias(c);
  const { partes, kappa, captura, masaAdulta, m0, linaje } = organica;
  const p = crearPlantilla(c.quimica, registro, {
    partes, kappa, captura, masaAdulta, m0, linaje,
    entradasFijas: organica.sintesis.entradas.filter(t => t.id !== S.orgP),
    entradas: [S.CaHPO4, S.CO2], subproductos: [S.CaCO3, S.O2],
  });
  if (!p || p.sintesis.dH <= 0 || p.partes.some((t, i) => t.nu !== organica.partes[i]!.nu)) {
    throw new Error('b: la plantilla humana mineral no reproduce la unidad de tejido.');
  }
  humanasMinerales.set(registro, p);
  return p;
}

/** Lo que se deriva una vez de una plantilla. */
interface Datos {
  masaMg: number;            // mg de una unidad
  atomos: number;            // cuantos de átomos de una unidad
  masaSecaMg: number;        // mg medios por cuanto de sus partes que no son agua (para pasar kg de comida a cuantos)
  combustible: SustanciaId;  // su parte limpia de más J por mg: con ella se funda la reserva (0: ninguna)
  jCombustible: number;      // J por cuanto de esa parte
  jPorO2: number;            // J que libera por cuanto de O₂ al quemarla (escala de la vista de energía)
  fibra: SustanciaId;        // su parte estructural (ni agua ni combustible) de más masa: lo que se esquila (0: ninguna)
  jSintesis: number;          // J por unidad de tejido: trabajo de enlaces y combustible integrado
  grasa: number;             // kg de lípido estructural por kg de tejido de la plantilla
  crecimientoFauna: number;  // fracción máxima de la masa de tejido sintetizada por tick
  escalaSenescencia: number;  // ticks de la escala alométrica de desgaste
  maduracion: number;        // ticks para alcanzar la masa adulta desde m0 al ritmo máximo de síntesis
}
const datos = new WeakMap<Plantilla, Datos>();
function datosDe(c: CtxLeyMateria, p: Plantilla): Datos {
  let d = datos.get(p);
  if (d) return d;
  const q = c.quimica, agua = entorno.sustancias(c).H2O;
  let masaMg = 0, atomos = 0, seca = 0, cuantosSecos = 0, combustible = 0, jPorMg = 0, fibra = 0, masaFibra = 0;
  for (const t of p.partes) {
    const s = q.sustancia(t.id), m = t.nu * s.masa;
    masaMg += m;
    atomos += t.nu * atomosDeSustancia(s);
    if (t.id === agua) continue;
    seca += m; cuantosSecos += t.nu;
    if (limpio(s)) { if (s.prop.qOxidacion / s.masa > jPorMg) { jPorMg = s.prop.qOxidacion / s.masa; combustible = t.id; } }
    else if (m > masaFibra) { masaFibra = m; fibra = t.id; }
  }
  let jCombustible = 0, jPorO2 = 0;
  if (combustible) {
    const s = q.sustancia(combustible), o2 = s.atomos[E_C]! + s.atomos[E_H]! / 4 - s.atomos[E_O]! / 2;
    jCombustible = s.prop.qOxidacion;
    jPorO2 = o2 > 0 ? jCombustible / o2 : 0;
  }
  let jSintesis = Math.max(0, p.sintesis.dH) / ETA;
  for (const { id, nu } of p.sintesis.entradas) {
    const s = q.sustancia(id);
    if (limpio(s)) jSintesis += nu * s.prop.qOxidacion;
  }
  const nuGrasa = p.partes.find(({ id }) => id === combustible)?.nu ?? 0;
  const escalaSenescencia = VIDA_L0 * p.masaAdulta ** VIDA_EXPONENTE;
  const crecimientoFauna = Math.min(G_SINTESIS, ESCALA_SINTESIS_FAUNA / escalaSenescencia);
  const ritmo = p === humanas.get(c.globales.registro) ? G_SINTESIS : crecimientoFauna;
  datos.set(p, d = { masaMg, atomos, masaSecaMg: cuantosSecos > 0 ? seca / cuantosSecos : masaMg, combustible, jCombustible,
    jPorO2, fibra, jSintesis, grasa: combustible ? nuGrasa * q.sustancia(combustible).masa / masaMg : 0,
    escalaSenescencia, crecimientoFauna, maduracion: Math.log(p.masaAdulta / p.m0) / ritmo });
  return d;
}

/** Unidades completas de `p` que hay en un lote (ley del mínimo sobre sus partes). */
function unidades(a: ArenaMateria, l: LoteRef, p: Plantilla): number {
  let u = Infinity;
  for (const t of p.partes) u = Math.min(u, a.cuantos(l, t.id) / t.nu);
  return u === Infinity ? 0 : u;
}

// ── Cuerpo: crear y leer ─────────────────────────────────────────────────────────────────────────────────

/** T del aire que vio cada cuerpo en su último `metabolizar` (para `basalJ`, que no recibe la celda). Solo acelera:
 * si falta (cuerpo recién llegado a este dueño), `basalJ` devuelve el mantenimiento sin el coste del frío. */
const ambiente = new WeakMap<Cuerpo, number>();
const ambienteFauna = new WeakMap<Cuerpo, AmbienteFauna>();
/** Contexto del dueño de cada cuerpo, para las funciones heredadas de `body.ts`, que solo reciben el cuerpo escalar. */
const contextos = new WeakMap<Cuerpo, CtxLeyMateria>();

/** Ley de los cuerpos: funda, metaboliza, publica la columna `cuerpo` y comprueba los invariantes del dueño. */
export const leyCuerpos: Ley = {
  id: 'b', interruptor: 'cuerpos',
  iniciar, alAdoptar, F4, F6, aplicar: { Golpear: aplicarGolpe }, proyectar: { persona: proyectarPersona }, comprobar,
};

/** Cuerpo nuevo de `masaKg` kg con la plantilla `plantilla` (id del `Registro`), como FUENTE DECLARADA («fundación»): solo
 * para fundadores, S e I y la fauna que se materializa con su chunk. Las crías nacen con `parir`, que no crea nada. */
export function crearCuerpo(c: CtxLeyMateria, plantilla: number, masaKg: number): Cuerpo {
  return fundarCuerpo(c, plantilla, masaKg, 1, 1);
}

/** Como `crearCuerpo`, eligiendo cuánto de la reserva de energía y del agua libre trae (fracción de su objetivo): así un
 * mundo que enciende la ley a mitad de vida funda cada cuerpo con el hambre y la sed que su persona tenía. */
export function fundarCuerpo(c: CtxLeyMateria, plantilla: number, masaKg: number, reserva: number, agua: number): Cuerpo {
  const a = c.materia, q = c.quimica, S = entorno.sustancias(c), p = plantillaPorId(c, plantilla), d = datosDe(c, p);
  if (!(masaKg > 0) || !(d.masaMg > 0)) throw new RangeError(`b: masa de cuerpo inválida (${masaKg} kg).`);
  const cuerpo: Cuerpo = {
    tejido: a.nuevo(Rol.Tejido, -1, 0), reserva: a.nuevo(Rol.Reserva, -1, 0), digestivo: a.nuevo(Rol.Digestivo, -1, 0),
    plantilla, gestacion: undefined,
  };
  const u = Math.max(1, Math.round(masaKg / (d.masaMg * MG))), kg = u * d.masaMg * MG;
  const pares: number[] = [];
  for (const t of p.partes) pares.push(t.id, t.nu * u);
  pares.push(0, Math.round(T_CUERPO * CAPACIDAD_ATOMO * u * d.atomos));
  a.fuente(cuerpo.tejido, Float64Array.from(pares), c.libro);

  pares.length = 0;
  let atomos = 0;
  const poner = (id: SustanciaId, cuantos: number): void => {
    if (!(cuantos >= 1)) return;
    pares.push(id, cuantos);
    atomos += cuantos * atomosDeSustancia(q.sustancia(id));
  };
  if (d.combustible) poner(d.combustible, Math.round(clamp01(reserva) * RESERVA_OBJETIVO_J_KG * kg / d.jCombustible));
  poner(S.H2O, Math.round(clamp01(agua) * AGUA_OBJETIVO_KG_KG * kg / (q.sustancia(S.H2O).masa * MG)));
  poner(S.O2, Math.round(CAPACIDAD_GAS_KG * FRACCION_O2_REFERENCIA * kg));
  if (atomos > 0) {
    pares.push(0, Math.round(T_CUERPO * CAPACIDAD_ATOMO * atomos));
    a.fuente(cuerpo.reserva, Float64Array.from(pares), c.libro);
  }
  contextos.set(cuerpo, c);
  return cuerpo;
}

/** La plantilla de un cuerpo (leída del `Registro`). */
export function plantillaDe(c: CtxLeyMateria, cuerpo: Cuerpo): Plantilla { return plantillaPorId(c, cuerpo.plantilla); }

/**
 * Composición de un lote leída UNA vez (sustancias, cuantos y, si se pide, calor) para derivar de ella varias sumas sin
 * volver a resolver la referencia: las sumas recorren las sustancias en el mismo orden de ranura que `masaLote`,
 * `reservaJ` y `atomosDe`, y `cuantosDe` da lo mismo que `ArenaMateria.cuantos` (cada sustancia figura una sola vez).
 */
class Composicion {
  ids = new Uint32Array(32);
  cant = new Float64Array(32);
  readonly calor = new Float64Array(1);
  n = 0;
  /** Sin `ArenaLotes`, el calor se pide a `calor()` solo si hace falta (átomos > 0), como en `temperaturaLote`. */
  private arenaCalor: ArenaMateria | null = null;
  private loteCalor: LoteRef = 0;
  leer(a: ArenaMateria, l: LoteRef, conCalor: boolean): this {
    const lotes = a instanceof ArenaLotes ? a : null;
    let n = lotes && conCalor ? lotes.especies(l, this.ids, this.cant, this.calor) : a.especies(l, this.ids, this.cant);
    if (n > this.ids.length) {
      this.ids = new Uint32Array(2 * n);
      this.cant = new Float64Array(this.ids.length);
      n = lotes && conCalor ? lotes.especies(l, this.ids, this.cant, this.calor) : a.especies(l, this.ids, this.cant);
    }
    this.arenaCalor = conCalor && !lotes ? a : null;
    this.loteCalor = l;
    this.n = n;
    return this;
  }
  cuantosDe(id: SustanciaId): number {
    if (id === 0) return 0;
    const ids = this.ids, n = this.n;
    for (let k = 0; k < n; k++) if (ids[k] === id) return this.cant[k]!;
    return 0;
  }
  /** Igual que `masaLote`: Σ cuantos·masa (mg) en orden de ranura, en kg. */
  masaKg(q: ServicioQuimico): number {
    let mg = 0;
    for (let i = 0; i < this.n; i++) mg += this.cant[i]! * q.sustancia(this.ids[i]!).masa;
    return mg * MG;
  }
  /** Igual que `reservaJ`. */
  julios(q: ServicioQuimico): number {
    let j = 0;
    for (let i = 0; i < this.n; i++) j += this.cant[i]! * q.sustancia(this.ids[i]!).prop.qOxidacion;
    return j;
  }
  /** Igual que `temperaturaLote` (con el calor leído junto a la composición). */
  temperatura(q: ServicioQuimico): number {
    let atomos = 0;
    for (let i = 0; i < this.n; i++) atomos += this.cant[i]! * atomosDeSustancia(q.sustancia(this.ids[i]!));
    if (!(atomos > 0)) return 0;
    const calor = this.arenaCalor ? this.arenaCalor.calor(this.loteCalor) : this.calor[0]!;
    return calor / (CAPACIDAD_ATOMO * atomos);
  }
  /** Ordena los pares por id (como `especiesDe`; cada id figura una vez), por inserción y sin asignar memoria. */
  ordenarPorId(): this {
    const ids = this.ids, cant = this.cant;
    for (let a = 1; a < this.n; a++) {
      const id = ids[a]!, q = cant[a]!;
      let b = a - 1;
      for (; b >= 0 && ids[b]! > id; b--) { ids[b + 1] = ids[b]!; cant[b + 1] = cant[b]!; }
      ids[b + 1] = id; cant[b + 1] = q;
    }
    return this;
  }
  /** Igual que `unidades`. */
  unidades(p: Plantilla): number {
    let u = Infinity;
    for (const t of p.partes) u = Math.min(u, this.cuantosDe(t.id) / t.nu);
    return u === Infinity ? 0 : u;
  }
}
const SACIEDAD = new Composicion();
const TEJIDO = new Composicion(), RESERVA = new Composicion(), TUBO = new Composicion(), SED_TEJIDO = new Composicion(), EXCRETA = new Composicion(), ABSORBE = new Composicion();

type VistaNecesidades = Pick<VistaCuerpo, 'hambre' | 'sed' | 'energia' | 'salud'>;

/** Rellena las necesidades y la salud de tejido. Devuelve los kg de tejido para la vista completa. Deja leídos el tejido
 * (con su calor) en `TEJIDO` y la reserva en `RESERVA` hasta la siguiente lectura: una sola lectura de cada lote, con el
 * mismo orden de suma que las lecturas sueltas y el mismo resultado bit a bit. */
function vistaNecesidades(c: CtxLeyMateria, cuerpo: Cuerpo, out: VistaNecesidades): number {
  const a = c.materia, q = c.quimica, S = entorno.sustancias(c), p = plantillaDe(c, cuerpo), d = datosDe(c, p);
  const tej = TEJIDO.leer(a, cuerpo.tejido, true), res = RESERVA.leer(a, cuerpo.reserva, false);
  const tejido = tej.masaKg(q);
  // Los objetivos crecen con el tejido; sin tejido no hay objetivo y todo lo que falta, falta entero.
  const hay = tejido > 0;
  const j = res.julios(q);
  out.hambre = hay ? 1 - clamp01(j / (RESERVA_OBJETIVO_J_KG * tejido)) : 1;
  out.sed = hay ? 1 - clamp01(res.cuantosDe(S.H2O) * q.sustancia(S.H2O).masa * MG / (AGUA_OBJETIVO_KG_KG * tejido)) : 1;
  // Lo que puede gastar de golpe lo limita el reactivo más escaso de `quemar`: el O₂ de la reserva o el combustible.
  // Sin combustible no hay trabajo que pagar aunque el pulmón esté lleno.
  const o2 = res.cuantosDe(S.O2), o2J = o2 * d.jPorO2;
  const lleno = CAPACIDAD_GAS_KG * FRACCION_O2_REFERENCIA * tejido;
  out.energia = !hay ? 0 : d.jPorO2 > 0 ? clamp01(Math.min(o2J, j) / (lleno * d.jPorO2)) : clamp01(o2 / lleno);
  out.salud = clamp01(tej.unidades(p) * d.masaMg * MG / p.masaAdulta);
  return tejido;
}

/** Rellena `out` con las vistas del cuerpo: lo que `choose` y la columna `cuerpo` del frente leen. `carga` queda en 0:
 * el cuerpo no sabe qué lleva su organismo (la pone quien tiene la lista, con `cargaKg`). */
export function vistaCuerpo(c: CtxLeyMateria, cuerpo: Cuerpo, out: VistaCuerpo): VistaCuerpo {
  const tejido = vistaNecesidades(c, cuerpo, out), q = c.quimica;
  out.masa = tejido + RESERVA.masaKg(q) + TUBO.leer(c.materia, cuerpo.digestivo, false).masaKg(q);
  out.carga = 0;
  out.T = TEJIDO.temperatura(q);
  return out;
}

/** Masa total en kg (tejido + reserva + digestivo; sin embrión ni carga). */
export function masaDe(c: CtxLeyMateria, cuerpo: Cuerpo): number {
  return masaLote(c, cuerpo.tejido) + masaLote(c, cuerpo.reserva) + masaLote(c, cuerpo.digestivo);
}

/** J que libera la oxidación completa de la reserva: lo que el cuerpo puede pagar. */
export function reservaJ(c: CtxLeyMateria, cuerpo: Cuerpo): number {
  const q = c.quimica, n = leer(c.materia, cuerpo.reserva, true);
  let j = 0;
  for (let i = 0; i < n; i++) j += CUANTOS[i]! * q.sustancia(IDS[i]!).prop.qOxidacion;
  return j;
}

/** J de trabajo que da la reserva de O₂ llena: la escala de la vista de energía (lo que el cuerpo puede gastar de golpe). */
export function energiaObjetivoJ(c: CtxLeyMateria, cuerpo: Cuerpo): number {
  const d = datosDe(c, plantillaDe(c, cuerpo));
  return CAPACIDAD_GAS_KG * FRACCION_O2_REFERENCIA * masaLote(c, cuerpo.tejido) * d.jPorO2;
}

/** J que el metabolismo basal de este cuerpo quema en `dt` ticks (crece con la masa y con la T del aire que lo rodea).
 * Es el mayor de dos gastos: el mantenimiento (por kg de tejido) y el calor que hay que producir para sostener T_CUERPO
 * con la piel cerrada, que sube cuanto más frío está el aire que el cuerpo vio en su último paso. */
export function basalJ(c: CtxLeyMateria, cuerpo: Cuerpo, dt: number, edadActiva?: number): number {
  const masa = masaLote(c, cuerpo.tejido), aire = ambiente.get(cuerpo);
  if (edadActiva !== undefined) {
    const datos = datosDe(c, plantillaDe(c, cuerpo));
    return gastoFauna(c, cuerpo, masa, datos, dt, cargaSenescente(datos, edadActiva), ambienteFauna.get(cuerpo)).total;
  }
  const mantenimiento = BASAL_J_KG_TICK * masa * dt;
  if (aire === undefined) return mantenimiento;
  const frio = CONDUCTANCIA_PIEL_MIN * masa ** (2 / 3) * (T_CUERPO - aire) * dt;
  return Math.max(mantenimiento, FRACCION_EVAPORATIVA * mantenimiento + frio);
}

/** J de referencia para una gestación completa con la plantilla del cuerpo. Las entradas que solo están en el tubo se
 * transfieren como materia ya formada: su energía de oxidación no se cobra otra vez. */
export function costeGestacionJ(c: CtxLeyMateria, cuerpo: Cuerpo): number {
  const p = plantillaDe(c, cuerpo), d = datosDe(c, p);
  return p.m0 / (d.masaMg * MG) * d.jSintesis;
}

/** Paga `julios` de trabajo quemando reserva con O₂ (`quemar`, nunca proteína ni NH₃). Devuelve los J pagados
 * (menos si la reserva no alcanza): quien llama hace solo la parte del trabajo que se pagó. El calor queda en el cuerpo
 * y el termostato lo saca en su siguiente paso. Lo que limita un esfuerzo grande es el O₂ de la reserva (la energía). */
export function pagar(c: CtxLeyMateria, cuerpo: Cuerpo, julios: number): number {
  if (!(julios > 0)) return 0;
  return Math.min(julios, quemar(c.materia, c.quimica, cuerpo.reserva, entorno.sustancias(c).O2, julios));
}

/** Sin débito: ¿`pagar(c, cuerpo, j)` pagaría algo (> 0) para un `j` > 0? Hace falta combustible Y O₂ para al menos UNA
 * reacción estequiométrica real de `quemar`, no solo «hay O₂». */
export function puedePagarAlgo(c: CtxLeyMateria, cuerpo: Cuerpo): boolean {
  return puedeQuemar(c.materia, c.quimica, cuerpo.reserva, entorno.sustancias(c).O2);
}

// ── Metabolismo ──────────────────────────────────────────────────────────────────────────────────────────

const CELDA: LotesCelda = { suelo: REF_NULA, agua: REF_NULA, vida: REF_NULA, aire: REF_NULA };
// J/cuanto: mientras un cuerpo sintetiza tejido (crece, cicatriza o gesta) su tubo conserva el N ligado: la C–N no pasa
// de KAPPA0. A 310 K la desaminación a κ_C–N = 72 (persona) consume más de la mitad de la proteína en 300 ticks, menos
// de un tránsito digestivo, y la de un carnívoro (κ_C–N ≈ 2κ₀) toda: sin esto su cría y su embrión no tenían proteína.
const asimilaciones = new WeakMap<Plantilla, Kappa>();
function kappaAsimilacion(p: Plantilla): Kappa {
  let k = asimilaciones.get(p);
  if (!k) asimilaciones.set(p, k = [p.kappa[0], Math.min(p.kappa[1], KAPPA0), p.kappa[2], p.kappa[3]]);
  return k;
}

/** Causa por la que la fauna pierde función: falta de reserva, de agua, de banda térmica o de reparación. */
export type CausaDesgasteFauna = 'inanición' | 'deshidratación' | 'exposición' | 'senescencia';
/** Fracciones de integración pendientes. Los átomos y J se mueven únicamente al completar el cuanto o la reacción. */
export interface OxidacionFauna { respiracion: number; basal: number }
/** Aislamiento y medio de un cuerpo de fauna: pelaje, si es acuático, y la fracción de vapor que retiene al respirar. */
export interface TermicaFauna { pelaje: number; acuatico: boolean; eficienciaAgua?: number; oxidacion?: OxidacionFauna }
interface AmbienteFauna { aire: LoteRef; contacto: LoteRef; T: number; sumergido: boolean; pelaje: number; eficienciaAgua: number }

const TERMICA_FAUNA: TermicaFauna = { pelaje: 0, acuatico: false };
const oxidacionesPrueba = new WeakMap<Cuerpo, OxidacionFauna>();

function oxidacionDe(cuerpo: Cuerpo, termica: TermicaFauna): OxidacionFauna {
  if (termica.oxidacion) return termica.oxidacion;
  let estado = oxidacionesPrueba.get(cuerpo);
  if (!estado) oxidacionesPrueba.set(cuerpo, estado = { respiracion: 0, basal: 0 });
  return estado;
}

function ambienteDeFauna(c: CtxLeyMateria, celda: number, lotes: LotesCelda, perfil: TermicaFauna): AmbienteFauna {
  const agua = perfil.acuatico ? lotes.agua >= 0 ? lotes.agua : entorno.aguaAbierta(c, celda) : REF_NULA;
  const sumergido = agua >= 0 && c.materia.cuantos(agua, entorno.sustancias(c).H2O) > 0;
  const contacto = sumergido ? agua : lotes.aire;
  const T = sumergido ? temperaturaLote(c, agua) : lotes.aire >= 0 ? entorno.temperatura(c, celda) : T_CUERPO;
  return { aire: lotes.aire, contacto, T, sumergido,
    pelaje: clamp01(perfil.pelaje), eficienciaAgua: clamp01(perfil.eficienciaAgua ?? 0) };
}

/** Las resistencias térmicas de la capa exterior y del tejido se suman en serie. El agua evacua calor con
 * más facilidad que el aire inmóvil y apenas deja la capa de aire que aísla en el pelaje seco. */
function pielFauna(masa: number, grasa: number, lugar: AmbienteFauna, abierta: boolean): number {
  const medio = 1 / (lugar.sumergido ? CONDUCTANCIA_PIEL_MAX : CONDUCTANCIA_AIRE_FAUNA);
  const pelaje = lugar.pelaje * (lugar.sumergido ? 0.1 : 1) / CONDUCTANCIA_PIEL_MIN;
  // Las branquias perfundidas del cuerpo sumergido intercambian calor por la capa vascular abierta.
  const tejido = grasa / CONDUCTANCIA_PIEL_MIN + 1 / (abierta || lugar.sumergido ? CONDUCTANCIA_PIEL_MAX : CONDUCTANCIA_PIEL_MIN);
  return masa ** (2 / 3) / (medio + pelaje + tejido);
}

interface GastoFauna { mantenimiento: number; total: number; evaporacion: number }
function gastoFauna(c: CtxLeyMateria, cuerpo: Cuerpo, masa: number, d: Datos, dt: number,
  senescencia: number, lugar: AmbienteFauna | undefined): GastoFauna {
  const mantenimiento = BASAL_J_KG_TICK * masa * (1 + 0.25 * senescencia) * dt;
  // El linaje acuático de la plantilla actual es ectotermo. En el agua su cuerpo intercambia calor con el medio
  // y su metabolismo no intenta sostener los 310 K de una piel terrestre.
  if (!lugar || lugar.contacto < 0 || lugar.sumergido) return { mantenimiento, total: mantenimiento, evaporacion: 0 };
  // La recuperación respiratoria retiene parte del vapor; si la conducción no basta,
  // el termostato aún debe disipar el sobrante con evaporación real.
  const evaporacion = FRACCION_EVAPORATIVA * mantenimiento * (1 - lugar.eficienciaAgua);
  const conductancia = pielFauna(masa, d.grasa, lugar, false);
  const salida = conductancia * (T_CUERPO - lugar.T) * dt + evaporacion;
  // La oxidación basal ya genera calor. Cubre primero ese coste y solo tirita por la diferencia que falta,
  // descontando el calor que el cuerpo ya tenía por encima de su temperatura de referencia.
  const lotes = lotesDe(cuerpo, []);
  let capacidad = 0;
  for (const lote of lotes) capacidad += CAPACIDAD_ATOMO * atomosDe(c, lote);
  // Se recupera temperatura en la escala térmica del cuerpo. El gradiente acumulado no se exige de golpe en un tick.
  const recuperacion = capacidad > 0
    ? (T_CUERPO * capacidad - calorDe(c.materia, lotes)) * -Math.expm1(-conductancia * dt / capacidad) : 0;
  return { mantenimiento, total: Math.max(mantenimiento, salida + recuperacion), evaporacion };
}

/** El tiempo de crecimiento mínimo desde m0 fija el final de la maduración. Después cae la eficiencia de reparación. */
const cargaSenescente = (d: Datos, edad: number): number => (Math.max(0, edad - d.maduracion) / d.escalaSenescencia) ** 2;
/** La capacidad de síntesis pierde actividad a medida que se acumula el desgaste. */
const capacidadSintesisFauna = (d: Datos, edad: number): number => Math.exp(-2 * cargaSenescente(d, edad));
/** La capacidad de invertir reserva en un embrión declina más despacio que la reparación del tejido adulto. */
const ritmoGestacionFauna = (d: Datos, edad: number): number =>
  Math.min(G_SINTESIS, 1 / (FRACCION_VIDA_GESTACION_FAUNA * d.escalaSenescencia)) * Math.exp(-0.5 * cargaSenescente(d, edad));

function constituyenteVital(agua: SustanciaId, id: SustanciaId): number { return id === agua ? 0.8 : 0.5; }

/** Tejido indispensable: la disfunción llega al perder la hidratación, la estructura o los lípidos de la unidad de
 * tejido. Se compara contra sus otros constituyentes para que una cría pequeña y completa arranque sana. */
export function funcionVitalFauna(c: CtxLeyMateria, cuerpo: Cuerpo): boolean {
  const a = c.materia, p = plantillaDe(c, cuerpo), d = datosDe(c, p), agua = entorno.sustancias(c).H2O;
  let marco = 0, completas = Infinity, capacidad = Infinity;
  for (const t of p.partes) {
    const u = a.cuantos(cuerpo.tejido, t.id) / t.nu;
    marco = Math.max(marco, u);
    completas = Math.min(completas, u);
    capacidad = Math.min(capacidad, u / constituyenteVital(agua, t.id));
  }
  return capacidad >= marco && completas * d.masaMg * MG >= p.m0 * 0.5;
}

/** Sed de la fauna: cuenta el agua libre que ya tragó y la pérdida de agua estructural
 * frente al tejido que aún conserva. Ambos déficits se miden con su reserva normal. */
export function sedFauna(c: CtxLeyMateria, cuerpo: Cuerpo): number {
  const a = c.materia, { H2O } = entorno.sustancias(c), p = plantillaDe(c, cuerpo);
  // Una sola lectura del tejido: mismas sumas, mismo orden, mismo resultado.
  const tej = SED_TEJIDO.leer(a, cuerpo.tejido, false);
  const masa = tej.masaKg(c.quimica);
  if (!(masa > 0)) return 1;
  const aguaTejido = tej.cuantosDe(H2O);
  const faltaTejido = Math.max(0, aguaObjetivoDe(tej, p, H2O) - aguaTejido);
  const reserva = (a.cuantos(cuerpo.reserva, H2O) + a.cuantos(cuerpo.digestivo, H2O)) / (1 + REPARTO_AGUA_TUBO);
  const objetivo = AGUA_OBJETIVO_KG_KG * masa / (c.quimica.sustancia(H2O).masa * MG);
  return clamp01(1 + (faltaTejido - reserva) / objetivo);
}

function aguaObjetivoTejidoFauna(c: CtxLeyMateria, cuerpo: Cuerpo, p: Plantilla, agua: SustanciaId): number {
  return aguaObjetivoDe(SED_TEJIDO.leer(c.materia, cuerpo.tejido, false), p, agua);
}
/** `aguaObjetivoTejidoFauna` sobre un tejido ya leído. */
function aguaObjetivoDe(tejido: Composicion, p: Plantilla, agua: SustanciaId): number {
  let marco = 0, aguaPorUnidad = 0;
  for (const { id, nu } of p.partes) {
    if (id === agua) aguaPorUnidad = nu;
    else marco = Math.max(marco, tejido.cuantosDe(id) / nu);
  }
  return Math.floor(marco * aguaPorUnidad);
}

interface Oxidacion {
  reaccion: Reaccion;
  oxigeno: number;
  combustible: number;
}

function reaccionOxidativa(q: ServicioQuimico, id: SustanciaId, O2: SustanciaId, T: number): Oxidacion | undefined {
  if (!id || id === O2 || !limpio(q.sustancia(id))) return undefined;
  const reaccion = q.reaccion(id, O2, nivelDeLote(T, CATALIZADO));
  if (!reaccion || reaccion.dH >= 0 || reaccion.entradas.length !== 2 || !balanceada(q, reaccion)
    || !favorableA(reaccion, T, (esp) => q.sustancia(esp))) return undefined;
  const oxigeno = reaccion.entradas.find((e) => e.id === O2)?.nu ?? 0;
  const combustible = reaccion.entradas.find((e) => e.id === id)?.nu ?? 0;
  return oxigeno > 0 && combustible > 0 ? { reaccion, oxigeno, combustible } : undefined;
}

/** El integrador solo ejecuta reacciones completas. Si el presupuesto ni siquiera pide una reacción todavía, esa
 * fracción queda pendiente; cuando sí la pide y los reactivos faltan, el déficit es fisiológico y no se posterga. */
function oxidarBasal(c: CtxLeyMateria, cuerpo: Cuerpo, p: Plantilla, d: Datos, aire: LoteRef, gasto: number,
  estado: OxidacionFauna): { deuda: number; catabolismo: number } {
  const a = c.materia, O2 = entorno.sustancias(c).O2, T = temperaturaLote(c, cuerpo.reserva), r = cuerpo.reserva;
  const puedeRespirar = aire >= 0 && a.cuantos(aire, O2) > 0;
  let pendiente = gasto + estado.basal, quantum = Infinity, catabolismo = 0;
  const aplicar = (id: SustanciaId, ox: Oxidacion, estructural: boolean): void => {
    const j = -ox.reaccion.dH;
    const existencias = a.cuantos(r, id) + (estructural ? a.cuantos(cuerpo.tejido, id) : 0);
    const n = Math.min(Math.floor(pendiente / j), Math.floor(existencias / ox.combustible),
      Math.floor(a.cuantos(r, O2) / ox.oxigeno));
    if (estructural && n > 0) {
      const deficit = n * ox.combustible - a.cuantos(r, id);
      if (deficit > 0) catabolismo = a.moverParte(cuerpo.tejido, r, exacta(id, deficit))
        / (p.partes.find((t) => t.id === id)?.nu ?? 1);
    }
    if (n > 0) pendiente -= a.aplicar(r, ox.reaccion, n) * j;
    const resto = a.cuantos(r, id) + (estructural ? a.cuantos(cuerpo.tejido, id) : 0);
    if (resto >= ox.combustible && (puedeRespirar || a.cuantos(r, O2) >= ox.oxigeno)) quantum = Math.min(quantum, j);
  };
  for (const id of especiesDe(a, r)) {
    const ox = reaccionOxidativa(c.quimica, id, O2, T);
    if (ox) aplicar(id, ox, false);
  }
  if (quantum === Infinity && pendiente > 0) {
    // Cataboliza lípido de tejido solo si la reserva ya no puede aportar otro bloque de combustible.
    const ox = reaccionOxidativa(c.quimica, d.combustible, O2, T);
    if (ox) aplicar(d.combustible, ox, true);
  }
  estado.basal = quantum < Infinity ? pendiente % quantum : 0;
  return { deuda: pendiente - estado.basal, catabolismo };
}

/** Un paso de `dt` ticks del cuerpo: digestión (`pasoLote` del digestivo con la κ de su plantilla), absorción hacia la
 * reserva y el tejido, basal pagado, intercambio de gases y calor con el aire de `celda` y excreción a su Suelo. */
export function metabolizar(c: CtxLeyMateria, cuerpo: Cuerpo, celda: number, dt: number, edadActiva?: number,
  termica: TermicaFauna = TERMICA_FAUNA): CausaDesgasteFauna | undefined {
  if (!(dt > 0)) return;
  const a = c.materia, p = plantillaDe(c, cuerpo);
  const lotes = entorno.lotes(c, celda, CELDA), aire = lotes.aire, suelo = lotes.suelo;
  const masa = masaLote(c, cuerpo.tejido);
  contextos.set(cuerpo, c);
  if (leer(a, cuerpo.digestivo) > 0) {
    const sintetiza = masa < p.masaAdulta || cuerpo.gestacion !== undefined;
    pasoLote(pasoDe(c), cuerpo.digestivo, dt, sintetiza ? kappaAsimilacion(p) : p.kappa);
    absorber(c, cuerpo, p, dt);
  } else {
    // El tubo vacío también intercambia agua libre por ósmosis (`aguaBasalPorTick`), igual que con alimento.
    const H2O = entorno.sustancias(c).H2O;
    if (a.cuantos(cuerpo.reserva, H2O) > 0) {
      fluir(pasoDe(c), cuerpo.digestivo, cuerpo.reserva, H2O, ABSORCION_AGUA * REPARTO_AGUA_TUBO, REPARTO_AGUA_TUBO, 1, 0, dt);
    }
  }
  let causa: CausaDesgasteFauna | undefined;
  if (edadActiva === undefined) {
    if (aire >= 0) respirar(c, cuerpo, aire, masa, dt);
    pagar(c, cuerpo, BASAL_J_KG_TICK * masa * dt);
    termorregular(c, cuerpo, aire, aire >= 0 ? entorno.temperatura(c, celda) : T_CUERPO, masa, dt);
  } else {
    const d = datosDe(c, p), senescencia = cargaSenescente(d, edadActiva);
    const estado = oxidacionDe(cuerpo, termica);
    if (aire >= 0) respirar(c, cuerpo, aire, masa, dt, estado, d.combustible);
    const lugar = ambienteDeFauna(c, celda, lotes, termica);
    ambienteFauna.set(cuerpo, lugar);
    const gasto = gastoFauna(c, cuerpo, masa, d, dt, senescencia, lugar);
    // Rehidratar conserva los mismos cuantos de agua; la difusión desde el tubo y
    // la reserva no necesita sintetizar proteína ni oxidar combustible.
    const H2O = entorno.sustancias(c).H2O;
    const aTejido = aguaObjetivoTejidoFauna(c, cuerpo, p, H2O) - a.cuantos(cuerpo.tejido, H2O);
    if (aTejido > 0) {
      const pedido = entero(aTejido * -Math.expm1(-ABSORCION_AGUA * dt), pasoDe(c).azar);
      if (pedido > 0) a.moverParte(cuerpo.reserva, cuerpo.tejido, exacta(H2O, pedido));
    }
    const { deuda, catabolismo } = oxidarBasal(c, cuerpo, p, d, aire, gasto.total, estado);
    // Una reacción que no pudo completarse representa la fracción que se acumuló en varios ticks.
    const deficitBasal = deuda > gasto.total && gasto.total > 0 ? deuda * gasto.mantenimiento / gasto.total
      : Math.max(0, gasto.mantenimiento - (gasto.total - deuda));
    const aguaTisular = regularCalorFauna(c, cuerpo, lugar, masa, d.grasa, gasto.evaporacion, dt);
    causa = degradarTejido(c, cuerpo, p, suelo, dt, {
      deficitBasal: gasto.total > 0 ? deficitBasal / gasto.total : 0,
      deficitTermico: gasto.total > 0 ? (deuda - deficitBasal) / gasto.total : 0,
      aguaTisular, catabolismo, senescencia,
    });
  }
  if (suelo >= 0) excretar(c, cuerpo, suelo, dt);
  return causa;
}

/** Las células sin ATP o fuera de su banda térmica pierden proteína funcional. Las proteínas degradadas llegan al
 * Suelo, o al tubo si la celda carece de suelo local, donde quedan disponibles para las reacciones existentes. */
function degradarTejido(c: CtxLeyMateria, cuerpo: Cuerpo, p: Plantilla, suelo: LoteRef, dt: number,
  flujo: { deficitBasal: number; deficitTermico: number; aguaTisular: number; catabolismo: number; senescencia: number }): CausaDesgasteFauna | undefined {
  const a = c.materia, { H2O, proteina } = entorno.sustancias(c);
  const agua = p.partes.find((t) => t.id === H2O)?.nu ?? 1;
  const proteinaPorUnidad = p.partes.find((t) => t.id === proteina)?.nu ?? 1;
  const T = temperaturaLote(c, cuerpo.tejido);
  // El frío degrada por insuficiencia energética; la desnaturalización directa solo aumenta por encima de la banda.
  const deudaTermica = flujo.deficitTermico / (4 * DEMOGRAPHY_TICKS_PER_DAY);
  const danoFrio = T < T_CUERPO - 2 ? deudaTermica : 0;
  const faltaATP = flujo.deficitBasal / (4 * DEMOGRAPHY_TICKS_PER_DAY) + deudaTermica - danoFrio;
  const exposicion = danoFrio + Math.max(0, T - (T_CUERPO + 2)) / (8 * DEMOGRAPHY_TICKS_PER_DAY);
  const senescencia = flujo.senescencia / datosDe(c, p).escalaSenescencia;
  const total = faltaATP + exposicion + senescencia;
  const perdidas = entero(a.cuantos(cuerpo.tejido, proteina) * -Math.expm1(-total * dt), pasoDe(c).azar);
  const erosion = perdidas > 0 ? a.moverParte(cuerpo.tejido, suelo >= 0 ? suelo : cuerpo.digestivo, exacta(proteina, perdidas)) : 0;
  const unidadesProteina = erosion / proteinaPorUnidad;
  const perdidaHidrica = flujo.aguaTisular / agua;
  if (!(perdidaHidrica > 0 || flujo.catabolismo > 0 || erosion > 0)) return undefined;
  const causaProteina = faltaATP >= Math.max(exposicion, senescencia) ? 'inanición' : exposicion >= senescencia ? 'exposición' : 'senescencia';
  // Para una baja manda la parte que cruzó su umbral vital, aunque otra haya perdido más materia en el mismo paso.
  if (!funcionVitalFauna(c, cuerpo)) {
    const combustible = datosDe(c, p).combustible;
    let peor = Infinity;
    let causa: CausaDesgasteFauna | undefined;
    for (const { id, nu } of p.partes) {
      const perdida = id === H2O ? perdidaHidrica : id === combustible ? flujo.catabolismo : id === proteina ? unidadesProteina : 0;
      if (!(perdida > 0)) continue;
      const u = a.cuantos(cuerpo.tejido, id) / (nu * constituyenteVital(H2O, id));
      if (u >= peor) continue;
      peor = u;
      causa = id === H2O ? 'deshidratación' : id === combustible ? 'inanición' : causaProteina;
    }
    if (causa) return causa;
  }
  if (perdidaHidrica > 0 && perdidaHidrica >= Math.max(unidadesProteina, flujo.catabolismo)) return 'deshidratación';
  return flujo.catabolismo > unidadesProteina ? 'inanición' : causaProteina;
}

/** 1/tick: tasa a la que un tubo con catálisis `kappa` a T K entrega un combustible limpio a la reserva: la de Arrhenius
 * de su oxidación catalizada, la misma con que la arena define lo digerible. 0 si no es combustible limpio. */
function tasaAbsorcion(q: ServicioQuimico, kappa: Kappa, id: SustanciaId, O2: SustanciaId, T: number): number {
  if (id === O2 || !limpio(q.sustancia(id))) return 0;
  const r = q.reaccion(id, O2, nivelDeLote(T, kappa));
  if (!r || r.dH >= 0) return 0;
  return NU * Math.exp(-barreraEfectiva(r, kappa) / (R * T));
}

/** Del tubo a la reserva: cada combustible limpio a su tasa catalizada (transporte activo, en un solo sentido) y el agua
 * por ósmosis en los dos (`fluir`): lo bebido entra y un tubo vacío retiene su parte del agua libre, que sale con las heces. */
function absorber(c: CtxLeyMateria, cuerpo: Cuerpo, p: Plantilla, dt: number): void {
  const a = c.materia, q = c.quimica, S = entorno.sustancias(c), tubo = cuerpo.digestivo, azar = pasoDe(c).azar;
  // Una lectura del tubo da su T (en orden de ranura, como `temperaturaLote`) y, ordenada por id, los cuantos de cada
  // sustancia: absorber una sustancia exacta no cambia los cuantos de las demás (lo mismo que `cuantos` en cada vuelta).
  const contenido = ABSORBE.leer(a, tubo, true), T = contenido.temperatura(q);
  if (T > 0) {
    contenido.ordenarPorId();
    const ids = contenido.ids, cant = contenido.cant;
    for (let i = 0, total = contenido.n; i < total; i++) {
      const id = ids[i]!, k = tasaAbsorcion(q, p.kappa, id, S.O2, T);
      if (!(k > 0)) continue;
      const n = entero(cant[i]! * -Math.expm1(-k * dt), azar);
      if (n > 0) a.moverParte(tubo, cuerpo.reserva, exacta(id, n));
    }
  }
  fluir(pasoDe(c), tubo, cuerpo.reserva, S.H2O, ABSORCION_AGUA * REPARTO_AGUA_TUBO, REPARTO_AGUA_TUBO, 1, 0, dt);
}

/** Fracción del objetivo corporal que puede cubrir lo ya ingerido durante el próximo tramo de acción. */
export function saciedadEnTransito(c: CtxLeyMateria, cuerpo: Cuerpo, masa: number, ticks: number): { hambre: number; sed: number } {
  if (!(masa > 0)) return { hambre: 0, sed: 0 };
  const a = c.materia, q = c.quimica, p = plantillaDe(c, cuerpo), { H2O, O2 } = entorno.sustancias(c);
  const tubo = SACIEDAD.leer(a, cuerpo.digestivo, true), T = tubo.temperatura(q);
  let julios = 0;
  if (T > 0) for (let i = 0; i < tubo.n; i++) {
    const id = tubo.ids[i]!, k = tasaAbsorcion(q, p.kappa, id, O2, T);
    if (!(k > 0)) continue;
    const salida = k + 1 / TRANSITO_TICKS;
    julios += tubo.cant[i]! * q.sustancia(id).prop.qOxidacion * (k / salida) * -Math.expm1(-salida * ticks);
  }
  const exceso = Math.max(0, tubo.cuantosDe(H2O) - REPARTO_AGUA_TUBO * a.cuantos(cuerpo.reserva, H2O));
  const agua = exceso / (1 + REPARTO_AGUA_TUBO) * -Math.expm1(-ABSORCION_AGUA * (1 + REPARTO_AGUA_TUBO) * ticks);
  return {
    hambre: julios / (RESERVA_OBJETIVO_J_KG * masa),
    sed: agua * q.sustancia(H2O).masa * MG / (AGUA_OBJETIVO_KG_KG * masa),
  };
}

/** Qué gases cruzan el pulmón: los que a T_CUERPO son gas y no arden con O₂ (O₂, CO₂, N₂…). Un gas combustible o con N
 * (H₂, NH₃) no entra en la reserva: `quemar` lo quemaría. El agua sale por evaporación, no por aquí. */
const pulmonar = new WeakMap<ServicioQuimico, Map<SustanciaId, boolean>>();
function cruzaPulmon(c: CtxLeyMateria, id: SustanciaId, O2: SustanciaId, agua: SustanciaId): boolean {
  if (id === O2) return true;
  if (id === agua) return false;
  let memo = pulmonar.get(c.quimica);
  if (!memo) pulmonar.set(c.quimica, memo = new Map());
  const sabido = memo.get(id);
  if (sabido !== undefined) return sabido;
  const s = c.quimica.sustancia(id);
  if (!esGasA(s, T_CUERPO)) { memo.set(id, false); return false; }
  const r = c.quimica.reaccion(id, O2, nivelDeLote(T_CUERPO, CATALIZADO));
  if (r === undefined) return false; // Q aún no la tiene: este tick no cruza
  const cruza = r === null || r.dH >= 0;
  memo.set(id, cruza);
  return cruza;
}

/** Gases entre la reserva y el aire de la página: cada uno hacia el equilibrio con su fracción molar en el aire. */
function respirar(c: CtxLeyMateria, cuerpo: Cuerpo, aire: LoteRef, masa: number, dt: number,
  estado?: OxidacionFauna, combustible = 0): void {
  const a = c.materia, S = entorno.sustancias(c), total = cuantosTotales(a, aire), capacidad = CAPACIDAD_GAS_KG * masa;
  if (!(total > 0 && capacidad > 0)) return;
  if (estado) {
    // El O₂ ligado al transportador circulatorio no vuelve por difusión. Se acumula la fracción de una
    // inspiración hasta poder retirar un cuanto del aire, aun si un cuerpo pequeño necesita varias.
    const O2 = a.cuantos(aire, S.O2), saturacion = capacidad * O2 / total;
    const bloque = reaccionOxidativa(c.quimica, combustible, S.O2, temperaturaLote(c, cuerpo.reserva))?.oxigeno ?? 0;
    const cabida = Math.max(0, Math.max(bloque, Math.ceil(saturacion)) - a.cuantos(cuerpo.reserva, S.O2));
    if (cabida > 0 && O2 > 0) {
      const previsto = estado.respiracion + saturacion * -Math.expm1(-VENTILACION * dt);
      const n = Math.min(cabida, O2, Math.floor(previsto));
      if (n > 0) a.moverParte(aire, cuerpo.reserva, exacta(S.O2, n));
      estado.respiracion = previsto % 1;
    }
  }
  const paso = pasoDe(c), g = VENTILACION * capacidad;
  for (const id of especiesDe(a, aire)) {
    if (estado && id === S.O2) continue;
    if (cruzaPulmon(c, id, S.O2, S.H2O)) fluir(paso, aire, cuerpo.reserva, id, g, total, capacidad, 0, dt);
  }
  // Lo que solo está en la reserva (el CO₂ recién quemado en un aire sin CO₂) también sale.
  for (const id of especiesDe(a, cuerpo.reserva)) {
    if (estado && id === S.O2) continue;
    if (a.cuantos(aire, id) === 0 && cruzaPulmon(c, id, S.O2, S.H2O)) fluir(paso, cuerpo.reserva, aire, id, g, capacidad, total, 0, dt);
  }
}

/** Reparte el calor de los lotes del cuerpo en proporción a sus átomos (la sangre los deja a la misma T). */
function repartirCalor(c: CtxLeyMateria, lotes: readonly LoteRef[]): void {
  const a = c.materia, atomos: number[] = [];
  let calor = 0, total = 0, mayor = 0;
  for (let i = 0; i < lotes.length; i++) {
    atomos.push(atomosDe(c, lotes[i]!));
    total += atomos[i]!; calor += a.calor(lotes[i]!);
    if (atomos[i]! > atomos[mayor]!) mayor = i;
  }
  if (!(total > 0)) return;
  const objetivo = atomos.map((n) => Math.min(calor, Math.floor(calor * (n / total))));
  for (let i = 0; i < lotes.length; i++) {
    if (i === mayor) continue;
    const sobra = a.calor(lotes[i]!) - objetivo[i]!;
    if (sobra > 0) a.moverCalor(lotes[i]!, lotes[mayor]!, sobra);
  }
  for (let i = 0; i < lotes.length; i++) {
    if (i === mayor) continue;
    const falta = objetivo[i]! - a.calor(lotes[i]!);
    if (falta > 0) a.moverCalor(lotes[mayor]!, lotes[i]!, falta);
  }
}

function calorDe(a: ArenaMateria, lotes: readonly LoteRef[]): number {
  let j = 0;
  for (const l of lotes) j += a.calor(l);
  return j;
}

/**
 * Termostato. Cuenta todo el calor que hay en el cuerpo, venga de donde venga (lo quemado, la digestión, lo que `copiar`
 * trajo con cada entrada, la comida fría): primero la evaporación obligada de la respiración, después la piel conduce
 * hacia el aire con la conductancia que más acerca a T_CUERPO dentro de su intervalo, lo que aún sobra se suda (agua
 * libre que se lleva su calor de vaporización al aire) y lo que falta se tirita (quemar reserva). Todo son traslados
 * entre lotes: el calor del cuerpo acaba en el aire de la página, que es de W.
 */
function termorregular(c: CtxLeyMateria, cuerpo: Cuerpo, aire: LoteRef, tAire: number, masa: number, dt: number): void {
  const a = c.materia, q = c.quimica, S = entorno.sustancias(c), azar = pasoDe(c).azar;
  const lotes = lotesDe(cuerpo, []);
  let atomos = 0;
  for (const l of lotes) atomos += atomosDe(c, l);
  if (!(atomos > 0)) return;
  if (aire >= 0 && a.calor(cuerpo.tejido) > 0) {
    ambiente.set(cuerpo, tAire);
    const agua = q.sustancia(S.H2O);
    const vapor = TROUTON_J * agua.prop.tEbullicion, atomosAgua = atomosDeSustancia(agua);
    const evaporar = (julios: number): void => {
      const n = Math.min(entero(julios / vapor, azar), a.cuantos(cuerpo.reserva, S.H2O));
      if (n <= 0) return;
      const salio = a.moverParte(cuerpo.reserva, aire, exacta(S.H2O, n));
      a.moverCalor(cuerpo.tejido, aire, Math.round(salio * vapor));
      // El agua que se fue con su calor sensible ya no forma parte de la capacidad del cuerpo.
      atomos -= atomosAgua * salio;
    };
    evaporar(FRACCION_EVAPORATIVA * BASAL_J_KG_TICK * masa * dt);
    let calor = calorDe(a, lotes);
    const capacidad = CAPACIDAD_ATOMO * atomos, objetivo = T_CUERPO * capacidad;
    const tCuerpo = calor / capacidad, salto = tCuerpo - tAire, area = masa ** (2 / 3);
    const piel = area * (salto > 0 && calor > objetivo
      ? acotar((calor - objetivo) / (salto * area * dt), CONDUCTANCIA_PIEL_MIN, CONDUCTANCIA_PIEL_MAX) : CONDUCTANCIA_PIEL_MIN);
    // El aire de la página es un baño frente al cuerpo: relajación exponencial, nunca cruza el equilibrio.
    const flujo = Math.abs(salto) * capacidad * -Math.expm1(-piel * dt / capacidad);
    if (salto > 0) calor -= a.moverCalor(cuerpo.tejido, aire, entero(flujo, azar));
    else if (salto < 0) calor += a.moverCalor(aire, cuerpo.tejido, entero(flujo, azar));
    if (calor > objetivo) evaporar(calor - objetivo);
  }
  const falta = T_CUERPO * (CAPACIDAD_ATOMO * atomos) - calorDe(a, lotes);
  if (falta >= 1) quemar(a, q, cuerpo.reserva, S.O2, falta);
  repartirCalor(c, lotes);
}

/** La oxidación ya ocurrió. Intercambia calor y agua con el medio sin volver a pagar por la misma pérdida térmica. */
function regularCalorFauna(c: CtxLeyMateria, cuerpo: Cuerpo, lugar: AmbienteFauna, masa: number, grasa: number,
  obligatoria: number, dt: number): number {
  const a = c.materia, H2O = entorno.sustancias(c).H2O, agua = c.quimica.sustancia(H2O), azar = pasoDe(c).azar;
  const lotes = lotesDe(cuerpo, []);
  let capacidad = 0;
  for (const lote of lotes) capacidad += CAPACIDAD_ATOMO * atomosDe(c, lote);
  if (!(capacidad > 0)) return 0;
  let aguaTisular = 0;
  const vapor = TROUTON_J * agua.prop.tEbullicion, capacidadAgua = CAPACIDAD_ATOMO * atomosDeSustancia(agua);
  const evaporar = (q: number): void => {
    const demanda = entero(q / vapor, azar);
    const n = Math.min(demanda, a.cuantos(cuerpo.reserva, H2O), Math.floor(a.calor(cuerpo.tejido) / vapor));
    const libre = n > 0 ? a.moverParte(cuerpo.reserva, lugar.aire, exacta(H2O, n)) : 0;
    const disponibleTubo = Math.min(demanda - libre, a.cuantos(cuerpo.digestivo, H2O),
      Math.floor((a.calor(cuerpo.tejido) - libre * vapor) / vapor));
    const tubo = disponibleTubo > 0 ? a.moverParte(cuerpo.digestivo, lugar.aire, exacta(H2O, disponibleTubo)) : 0;
    const costeTisular = vapor + capacidadAgua * temperaturaLote(c, cuerpo.tejido);
    const nTisular = Math.min(demanda - libre - tubo, a.cuantos(cuerpo.tejido, H2O),
      Math.floor((a.calor(cuerpo.tejido) - (libre + tubo) * vapor) / costeTisular));
    const tisular = nTisular > 0 ? a.moverParte(cuerpo.tejido, lugar.aire, exacta(H2O, nTisular)) : 0;
    const salio = libre + tubo + tisular;
    if (salio <= 0) return;
    a.moverCalor(cuerpo.tejido, lugar.aire, Math.round(salio * vapor));
    aguaTisular += tisular;
    capacidad -= capacidadAgua * salio;
  };
  if (!lugar.sumergido && lugar.aire >= 0 && obligatoria > 0) evaporar(obligatoria);
  if (lugar.contacto >= 0 && capacidad > 0) {
    const T = calorDe(a, lotes) / capacidad, salto = T - lugar.T;
    const capacidadMedio = CAPACIDAD_ATOMO * atomosDe(c, lugar.contacto);
    if (capacidadMedio > 0 && salto !== 0) {
      const reducida = capacidad * capacidadMedio / (capacidad + capacidadMedio);
      const equilibrio = Math.abs(salto) * reducida;
      const fria = pielFauna(masa, grasa, lugar, false), caliente = pielFauna(masa, grasa, lugar, true);
      const conductancia = !lugar.sumergido && salto > 0 && T > T_CUERPO
        ? acotar((T - T_CUERPO) * capacidad / (salto * dt), fria, caliente) : fria;
      const flujo = Math.min(Math.floor(equilibrio), entero(equilibrio * -Math.expm1(-conductancia * dt / reducida), azar));
      if (salto > 0) a.moverCalor(cuerpo.tejido, lugar.contacto, flujo);
      else a.moverCalor(lugar.contacto, cuerpo.tejido, flujo);
    }
  }
  const sobra = calorDe(a, lotes) - T_CUERPO * capacidad;
  if (!lugar.sumergido && lugar.aire >= 0 && sobra > 0) evaporar(sobra);
  repartirCalor(c, lotes);
  return aguaTisular;
}

/** Tránsito: en `dt` sale al Suelo la fracción 1 − e^(−dt/TRANSITO_TICKS) de todo lo que queda en el tubo. */
function excretar(c: CtxLeyMateria, cuerpo: Cuerpo, suelo: LoteRef, dt: number): void {
  const a = c.materia, azar = pasoDe(c).azar, f = -Math.expm1(-dt / TRANSITO_TICKS);
  // Las sustancias del tubo en orden de id con sus cuantos, de una sola lectura: sacar una sustancia exacta (con su
  // parte del calor) no cambia los cuantos de las demás, así que son los mismos que daría `cuantos` en cada vuelta.
  const tubo = EXCRETA.leer(a, cuerpo.digestivo, false).ordenarPorId(), ids = tubo.ids, cant = tubo.cant;
  for (let k = 0, n = tubo.n; k < n; k++) {
    const id = ids[k]!, salen = entero(cant[k]! * f, azar);
    if (salen > 0) a.moverParte(cuerpo.digestivo, suelo, exacta(id, salen));
  }
}

/** Hambre y sed que un cuerpo en reposo y en aire templado gana por tick (para las previsiones de `needRates`): el
 * mantenimiento sobre el objetivo de la reserva, y la evaporación obligada más el agua que el tránsito saca sobre el
 * objetivo de agua. No dependen de la masa: gasto y objetivo crecen los dos con el tejido. */
export function tasasBasales(c: CtxLeyMateria, out: { hunger: number; thirst: number }): { hunger: number; thirst: number } {
  const agua = c.quimica.sustancia(entorno.sustancias(c).H2O);
  out.hunger = BASAL_J_KG_TICK / RESERVA_OBJETIVO_J_KG;
  out.thirst = aguaBasalPorTick(agua);
  return out;
}

/** Fracción de la reserva de agua que se pierde por tick en reposo y con aire templado. */
function aguaBasalPorTick(agua: Readonly<Sustancia>): number {
  const evaporada = FRACCION_EVAPORATIVA * BASAL_J_KG_TICK / (TROUTON_J * agua.prop.tEbullicion) * agua.masa * MG;
  return evaporada / AGUA_OBJETIVO_KG_KG + REPARTO_AGUA_TUBO / (1 + REPARTO_AGUA_TUBO) / TRANSITO_TICKS;
}

// ── Síntesis: crecer y gestar ────────────────────────────────────────────────────────────────────────────

/** Sintetiza en `destino` hasta `maxUnidades` de `p` con átomos de la reserva y el digestivo de `cuerpo`. Si la síntesis
 * es endotérmica, quema antes dH/η por unidad (η queda en enlaces, el resto es calor del cuerpo). Devuelve las hechas. */
function sintetizar(c: CtxLeyMateria, cuerpo: Cuerpo, p: Plantilla, destino: LoteRef, maxUnidades: number, tuboPrimero = false): number {
  const a = c.materia, q = c.quimica, e = p.sintesis;
  let n = entero(maxUnidades, pasoDe(c).azar), energia = 0;
  if (n <= 0) return 0;
  if (e.dH > 0) {
    // Liebig antes de quemar: no se paga la síntesis de lo que no hay con qué hacer.
    for (const t of e.entradas) n = Math.min(n, Math.floor((a.cuantos(cuerpo.reserva, t.id) + a.cuantos(cuerpo.digestivo, t.id)) / t.nu));
    if (n <= 0) return 0;
    const quemado = quemar(a, q, cuerpo.reserva, entorno.sustancias(c).O2, n * e.dH / ETA);
    n = Math.min(n, Math.floor(quemado * ETA / e.dH));
    if (n <= 0) return 0;
    energia = a.moverCalor(cuerpo.reserva, destino, n * e.dH);
  }
  const fuentes = tuboPrimero ? [cuerpo.digestivo, cuerpo.reserva] : [cuerpo.reserva, cuerpo.digestivo];
  return copiar(a, q, p, destino, fuentes, cuerpo.digestivo, energia, n);
}

/** La síntesis humana incorpora nutrientes ya formados del tubo. Solo puede usar grasa y agua libres por encima del
 * mantenimiento de un día. El alimento en tránsito cuenta en ese balance: también puede abastecer el mantenimiento. */
function sintetizarTejidoHumano(c: CtxLeyMateria, cuerpo: Cuerpo, p: Plantilla, destino: LoteRef, maxUnidades: number): number {
  const a = c.materia, q = c.quimica, { H2O, CH2, CaHPO4, CO2, O2 } = entorno.sustancias(c);
  const { digestivo, reserva } = cuerpo;
  let n = entero(maxUnidades, pasoDe(c).azar);
  if (n <= 0) return 0;
  for (const { id, nu } of p.sintesis.entradas) {
    if (id === CH2) n = Math.min(n, Math.floor(grasaTrasBasal(c, cuerpo, CH2) / nu));
    if (id === H2O) n = Math.min(n, Math.floor(aguaTrasBasal(c, cuerpo, H2O) / nu));
  }
  if (n <= 0) return 0;
  const fuentes = [digestivo, reserva];
  const organicas = copiar(a, q, p, destino, fuentes, digestivo, 0, n);
  n -= organicas;
  if (!(n > 0 && cuantosEnCuerpo(a, cuerpo, CaHPO4) > 0)) return organicas;

  const mineral = plantillaHumanaMineral(c, p), dH = mineral.sintesis.dH, coste = dH / ETA;
  const margen = reservaJ(c, cuerpo) - basalJ(c, cuerpo, DEMOGRAPHY_TICKS_PER_DAY);
  const oxidacion = reaccionOxidativa(q, CH2, O2, temperaturaLote(c, reserva));
  if (!oxidacion || margen <= 0) return organicas;
  const jBloque = -oxidacion.reaccion.dH;
  const bloquesMax = Math.min(Math.floor(margen / jBloque), Math.floor(a.cuantos(reserva, O2) / oxidacion.oxigeno),
    Math.floor(a.cuantos(reserva, CH2) / oxidacion.combustible));
  n = Math.min(n, Math.floor(bloquesMax * jBloque / coste));
  const grasa = grasaTrasBasal(c, cuerpo, CH2), carbono = cuantosEnCuerpo(a, cuerpo, CO2);
  const co2PorBloque = oxidacion.reaccion.salidas.find(t => t.id === CO2)?.nu ?? 0;
  const grasaPorUnidad = mineral.sintesis.entradas.find(t => t.id === CH2)!.nu;
  const co2PorUnidad = mineral.sintesis.entradas.find(t => t.id === CO2)!.nu;
  for (const { id, nu } of mineral.sintesis.entradas) {
    if (id !== CO2 && id !== CH2) n = Math.min(n, Math.floor(cuantosEnCuerpo(a, cuerpo, id) / nu));
    if (id === H2O) n = Math.min(n, Math.floor(aguaTrasBasal(c, cuerpo, id) / nu));
  }
  if (n <= 0) return organicas;
  const bloquesPara = (unidades: number) => Math.ceil(unidades * coste / jBloque);
  const alcanza = (unidades: number) => {
    const bloques = bloquesPara(unidades);
    return unidades * co2PorUnidad <= carbono + bloques * co2PorBloque
      && unidades * grasaPorUnidad + bloques * oxidacion.combustible <= grasa;
  };
  if (!alcanza(n)) {
    // Una unidad adicional consume al menos tanto CO₂ como puede añadir el redondeo de su oxidación de CH₂.
    let si = 0, no = n;
    while (no - si > 1) {
      const medio = si + Math.floor((no - si) / 2);
      if (alcanza(medio)) si = medio; else no = medio;
    }
    n = si;
  }
  if (n <= 0) return organicas;
  const bloques = a.aplicar(reserva, oxidacion.reaccion, bloquesPara(n));
  n = Math.min(n, Math.floor(bloques * jBloque / coste));
  if (n <= 0) return organicas;
  const energia = a.moverCalor(reserva, destino, n * dH);
  return organicas + copiar(a, q, mineral, destino, fuentes, digestivo, energia, n, { id: O2, lote: reserva });
}

function cuantosEnCuerpo(a: ArenaMateria, cuerpo: Cuerpo, id: SustanciaId): number {
  return a.cuantos(cuerpo.digestivo, id) + a.cuantos(cuerpo.reserva, id);
}

function grasaTrasBasal(c: CtxLeyMateria, cuerpo: Cuerpo, id: SustanciaId): number {
  const a = c.materia, q = c.quimica, sobrante = reservaJ(c, cuerpo) - basalJ(c, cuerpo, DEMOGRAPHY_TICKS_PER_DAY);
  return a.cuantos(cuerpo.digestivo, id) + Math.min(a.cuantos(cuerpo.reserva, id), sobrante / q.sustancia(id).prop.qOxidacion);
}

function aguaTrasBasal(c: CtxLeyMateria, cuerpo: Cuerpo, id: SustanciaId): number {
  const a = c.materia, agua = c.quimica.sustancia(id), masa = masaLote(c, cuerpo.tejido);
  const basal = aguaBasalPorTick(agua) * DEMOGRAPHY_TICKS_PER_DAY * AGUA_OBJETIVO_KG_KG * masa / (agua.masa * MG);
  return a.cuantos(cuerpo.digestivo, id) + a.cuantos(cuerpo.reserva, id) - basal;
}

/** Se puede invertir lo que queda en la madre después del mantenimiento y la termorregulación, dejando en reserva
 * lo que consume durante un tránsito digestivo antes de que otro alimento pueda sostener el mismo flujo. */
function margenSintesisFauna(c: CtxLeyMateria, cuerpo: Cuerpo, dt: number, edadActiva: number): { energia: number; agua: number } {
  const a = c.materia, H2O = entorno.sustancias(c).H2O, agua = c.quimica.sustancia(H2O), masa = masaLote(c, cuerpo.tejido);
  return {
    energia: reservaJ(c, cuerpo) - basalJ(c, cuerpo, dt, edadActiva),
    agua: a.cuantos(cuerpo.reserva, H2O) - aguaBasalPorTick(agua) * dt * AGUA_OBJETIVO_KG_KG * masa / (agua.masa * MG),
  };
}

function sintetizarFauna(c: CtxLeyMateria, cuerpo: Cuerpo, p: Plantilla, destino: LoteRef, maxUnidades: number, edadActiva: number): number {
  const a = c.materia, H2O = entorno.sustancias(c).H2O, margen = margenSintesisFauna(c, cuerpo, TRANSITO_TICKS, edadActiva);
  if (!(margen.energia > 0 && margen.agua > 0)) return 0;
  // El agua de la reserva y las entradas oxidables compiten con el siguiente basal. Se suma su coste con el del
  // trabajo químico antes de debitar, de modo que nunca se prometa el mismo julio para dos reactivos.
  let unidades = maxUnidades;
  for (const { id, nu } of p.sintesis.entradas) {
    if (id === H2O) unidades = Math.min(unidades, Math.floor((a.cuantos(cuerpo.digestivo, id) + margen.agua) / nu));
  }
  const coste = datosDe(c, p).jSintesis;
  if (coste > 0) unidades = Math.min(unidades, Math.floor(margen.energia / coste));
  return sintetizar(c, cuerpo, p, destino, unidades, true);
}

/** Repone en el tejido la parte que falta para completar unidades (tras esquilar o perder una sola sustancia) con la que
 * haya tal cual en el digestivo o la reserva, al ritmo de la síntesis. Sin esto, crecer por unidades enteras nunca
 * cerraría un déficit de una sola parte. */
function reponer(c: CtxLeyMateria, cuerpo: Cuerpo, p: Plantilla, dt: number, edadActiva?: number): void {
  const a = c.materia, azar = pasoDe(c).azar;
  let marco = 0;
  for (const t of p.partes) marco = Math.max(marco, a.cuantos(cuerpo.tejido, t.id) / t.nu);
  if (!(marco > 0)) return;
  const capacidad = edadActiva === undefined ? 1 : capacidadSintesisFauna(datosDe(c, p), edadActiva);
  for (const t of p.partes) {
    const falta = Math.floor(marco * t.nu - a.cuantos(cuerpo.tejido, t.id));
    if (falta < 1) continue;
    let n = Math.min(falta, entero(G_SINTESIS * capacidad * marco * t.nu * dt, azar));
    if (edadActiva !== undefined && n > 0) {
      const margen = margenSintesisFauna(c, cuerpo, TRANSITO_TICKS, edadActiva);
      if (!(margen.energia > 0 && margen.agua > 0)) return;
      const porCuanto = c.quimica.sustancia(t.id).prop.qOxidacion;
      const deReserva = t.id === entorno.sustancias(c).H2O ? margen.agua : porCuanto > 0 ? margen.energia / porCuanto : Infinity;
      n = Math.min(n, Math.floor(a.cuantos(cuerpo.digestivo, t.id) + deReserva));
    }
    if (n > 0) n -= a.moverParte(cuerpo.digestivo, cuerpo.tejido, exacta(t.id, n));
    if (n > 0) a.moverParte(cuerpo.reserva, cuerpo.tejido, exacta(t.id, n));
  }
}

/** Crecimiento del tejido hacia la masa adulta de la plantilla durante `dt` ticks (`copiar` desde reserva y digestivo).
 * Devuelve los kg de tejido ganados si se solicita la medida. Curar una herida también recupera masa de tejido. */
export function crecer(c: CtxLeyMateria, cuerpo: Cuerpo, dt: number, medir?: true, edadActiva?: number): number;
export function crecer(c: CtxLeyMateria, cuerpo: Cuerpo, dt: number, medir: false, edadActiva?: number): void;
export function crecer(c: CtxLeyMateria, cuerpo: Cuerpo, dt: number, medir = true, edadActiva?: number): number | void {
  const p = plantillaDe(c, cuerpo), d = datosDe(c, p), antes = medir ? masaLote(c, cuerpo.tejido) : 0;
  reponer(c, cuerpo, p, dt, edadActiva);
  const tiene = masaLote(c, cuerpo.tejido) / (d.masaMg * MG), falta = p.masaAdulta / (d.masaMg * MG) - tiene;
  if (falta > 0) {
    const ritmo = edadActiva === undefined ? G_SINTESIS : d.crecimientoFauna * capacidadSintesisFauna(d, edadActiva);
    const max = Math.min(falta, ritmo * tiene * dt);
    if (edadActiva !== undefined) sintetizarFauna(c, cuerpo, p, cuerpo.tejido, max, edadActiva);
    else {
      const sintetizarTejido = p === humanas.get(c.globales.registro) ? sintetizarTejidoHumano : sintetizar;
      sintetizarTejido(c, cuerpo, p, cuerpo.tejido, max);
    }
  }
  if (!medir) return;
  return masaLote(c, cuerpo.tejido) - antes;
}

// ── Comer y beber ────────────────────────────────────────────────────────────────────────────────────────

function unidadesPotencialesEnTransito(c: CtxLeyMateria, cuerpo: Cuerpo, p: Plantilla, ritmo: number, gestacion: number): number {
  const masa = masaLote(c, cuerpo.tejido);
  const crecerKg = Math.max(0, Math.min(p.masaAdulta - masa, ritmo * masa * TRANSITO_TICKS));
  const g = cuerpo.gestacion;
  const gestarKg = g ? Math.max(0, Math.min(p.m0 - masaLote(c, g.embrion), gestacion * p.m0 * TRANSITO_TICKS)) : 0;
  const faltanteKg = crecerKg + gestarKg, unidadKg = datosDe(c, p).masaMg * MG;
  return faltanteKg > 0 ? faltanteKg / unidadKg : 0;
}

function unidadesEnTransito(c: CtxLeyMateria, cuerpo: Cuerpo, p: Plantilla): number {
  // La síntesis redondea estocásticamente y puede consumir una unidad aunque falte una fracción.
  return Math.ceil(unidadesPotencialesEnTransito(c, cuerpo, p, G_SINTESIS, G_SINTESIS));
}

/** Hambre de proteína para el tejido y el embrión que pueden crecer durante un tránsito. */
export function apetitoDeTejidoFauna(c: CtxLeyMateria, cuerpo: Cuerpo, edad: number): number {
  const p = plantillaDe(c, cuerpo), d = datosDe(c, p);
  const capacidad = capacidadSintesisFauna(d, edad);
  const potenciales = unidadesPotencialesEnTransito(c, cuerpo, p, d.crecimientoFauna * capacidad, ritmoGestacionFauna(d, edad));
  if (potenciales <= 0) return 0;
  const { proteina } = entorno.sustancias(c);
  const entrada = p.sintesis.entradas.find(t => t.id === proteina);
  if (!entrada) return 0;
  const a = c.materia, hay = a.cuantos(cuerpo.digestivo, proteina) + a.cuantos(cuerpo.reserva, proteina);
  // La síntesis requiere proteína para una unidad entera y el apetito refleja cuánto tejido puede crecer.
  const necesaria = Math.ceil(potenciales) * entrada.nu;
  return Math.min(1, potenciales) * clamp01(1 - hay / necesaria);
}

/** Nutriente que limita el tejido en un tránsito: fósforo mineral (`P`) o proteína. */
export type NutrienteTejido = 'P' | 'proteina';
type HambreTejido = { apetito: number; nutriente: NutrienteTejido | null };
const SIN_HAMBRE_DE_TEJIDO: HambreTejido = { apetito: 0, nutriente: null };

/** Fracción que falta del nutriente limitante para el tejido que puede formarse durante un tránsito del tubo. */
export function hambreDeTejido(c: CtxLeyMateria, cuerpo: Cuerpo): HambreTejido {
  const p = plantillaDe(c, cuerpo);
  if (p !== humanas.get(c.globales.registro)) return SIN_HAMBRE_DE_TEJIDO;
  const unidades = unidadesEnTransito(c, cuerpo, p), a = c.materia;
  if (unidades <= 0) return SIN_HAMBRE_DE_TEJIDO;
  const { proteina, orgP, CaHPO4 } = entorno.sustancias(c);
  const faltaP = 1 - (cuantosEnCuerpo(a, cuerpo, orgP) + cuantosEnCuerpo(a, cuerpo, CaHPO4)) / (unidades * UNIDAD_HUMANA.orgP);
  const faltaProteina = 1 - cuantosEnCuerpo(a, cuerpo, proteina) / (unidades * UNIDAD_HUMANA.proteina);
  if (faltaProteina > 0 && faltaProteina > faltaP) return { apetito: faltaProteina, nutriente: 'proteina' };
  if (faltaP > 0) return { apetito: faltaP, nutriente: 'P' };
  return SIN_HAMBRE_DE_TEJIDO;
}

/** Apetito del nutriente limitante del tejido (0 si no falta nada o la plantilla no es la humana). */
export function apetitoDeTejido(c: CtxLeyMateria, cuerpo: Cuerpo): number {
  return hambreDeTejido(c, cuerpo).apetito;
}

/** kg de agua que faltan para incorporar al tejido los demás nutrientes ya disponibles. */
export function aguaParaTejido(c: CtxLeyMateria, cuerpo: Cuerpo): number {
  const p = plantillaDe(c, cuerpo);
  if (p !== humanas.get(c.globales.registro)) return 0;
  let unidades = unidadesEnTransito(c, cuerpo, p), aguaPorUnidad = 0;
  if (unidades <= 0) return 0;
  const a = c.materia, { H2O, CH2, orgP, CaHPO4 } = entorno.sustancias(c);
  for (const { id, nu } of p.sintesis.entradas) {
    if (id === H2O) { aguaPorUnidad = nu; continue; }
    const hay = id === CH2 ? grasaTrasBasal(c, cuerpo, id)
      : cuantosEnCuerpo(a, cuerpo, id) + (id === orgP ? cuantosEnCuerpo(a, cuerpo, CaHPO4) : 0);
    unidades = Math.min(unidades, Math.floor(hay / nu));
  }
  if (unidades <= 0) return 0;
  return Math.max(0, unidades * aguaPorUnidad - aguaTrasBasal(c, cuerpo, H2O)) * c.quimica.sustancia(H2O).masa * MG;
}

/** Lo que este cuerpo pide para comer `kg` de un lote: parte Digerible con su κ. */
export function pedidoComida(c: CtxLeyMateria, cuerpo: Cuerpo, kg: number): Pedido {
  const p = plantillaDe(c, cuerpo), d = datosDe(c, p);
  return { parte: Parte.Digerible, esp: 0, cuantos: kg > 0 ? Math.ceil(kg / (d.masaSecaMg * MG)) : 0, kappa: p.kappa };
}

/** Come de un lote PROPIO del dueño (la Vida o un montón de su celda, un objeto que lleva): mueve lo pedido al
 * digestivo. Devuelve los kg ingeridos. De un lote ajeno se come con un intento `Tomar` y luego `abonar`. */
export function ingerir(c: CtxLeyMateria, cuerpo: Cuerpo, de: LoteRef, pedido: Pedido): number {
  const antes = masaLote(c, cuerpo.digestivo);
  c.materia.moverParte(de, cuerpo.digestivo, pedido);
  return masaLote(c, cuerpo.digestivo) - antes;
}

/** Fracción de un cuanto de `id` que este cuerpo aprovecha si lo come: 1 si es una entrada de su síntesis (tejido), y si
 * no, lo que su tubo llega a absorber o a transformar antes de que el tránsito lo saque, k/(k + 1/TRANSITO_TICKS). */
export function provecho(c: CtxLeyMateria, p: Plantilla, id: SustanciaId, cuerpo?: Cuerpo): number {
  const q = c.quimica, S = entorno.sustancias(c);
  if (id === S.H2O || id === S.O2) return 0;
  for (const t of p.sintesis.entradas) if (t.id === id) return 1;
  if (id === S.CaHPO4 && p === humanas.get(c.globales.registro)) {
    if (!cuerpo) return 0;
    const disponible = cuantosEnCuerpo(c.materia, cuerpo, S.orgP) + cuantosEnCuerpo(c.materia, cuerpo, S.CaHPO4);
    return Number(disponible < unidadesEnTransito(c, cuerpo, p) * UNIDAD_HUMANA.orgP);
  }
  let k = tasaAbsorcion(q, p.kappa, id, S.O2, T_CUERPO);
  const sola = q.reaccion(id, 0, nivelDeLote(T_CUERPO, p.kappa));
  if (sola && sola.dH < 0) k += NU * Math.exp(-barreraEfectiva(sola, p.kappa) / (R * T_CUERPO));
  return k > 0 ? k / (k + 1 / TRANSITO_TICKS) : 0;
}

/** Energía comestible y masa de la ración prevista, usando la misma selección que la boca. */
export function energiaAlimento(c: CtxLeyMateria, cuerpo: Cuerpo, lote: LoteRef, kg: number): number {
  return rendimientoDeLote(c, cuerpo, plantillaDe(c, cuerpo), lote, kg);
}

/** Puntúa un lote y una ración en kg para elegir qué comer, sin mover materia. */
export type EvaluarAlimento = (lote: LoteRef, kg: number) => number;
type EspecieAlimento = { sustancia: Readonly<Sustancia>; fraccion: number };
type AporteAlimento = (sustancia: Readonly<Sustancia>, id: SustanciaId, kg: number) => number;

/** Solo para una elección síncrona. La primera consulta a Q de cada especie conserva su lugar y sus efectos.
 * No se publica una barrera química entre candidatos, y la composición de cada lote se relee en cada consulta. */
export function evaluadorAlimento(c: CtxLeyMateria, cuerpo: Cuerpo, objetivo?: NutrienteTejido | 'reserva'): EvaluarAlimento {
  let plantilla: Plantilla | undefined;
  let especies: Map<SustanciaId, EspecieAlimento> | undefined;
  let aporte: AporteAlimento | undefined;
  if (objetivo === 'reserva') {
    // La proteína tiene energía de oxidación, pero el tubo no la incorpora como combustible de reserva.
    aporte = (s, _id, kg) => s.masa * MG <= kg && limpio(s) ? s.prop.qOxidacion : 0;
  } else if (objetivo) {
    const S = entorno.sustancias(c);
    const aporta = objetivo === 'P' ? (id: SustanciaId) => id === S.orgP || id === S.CaHPO4 : (id: SustanciaId) => id === S.proteina;
    aporte = (s, id, kg) => Number(s.masa * MG <= kg && aporta(id));
  }
  return (lote, kg) => rendimientoDeLote(c, cuerpo, plantilla ??= plantillaDe(c, cuerpo), lote, kg, especies ??= new Map(), aporte);
}

function rendimientoDeLote(c: CtxLeyMateria, cuerpo: Cuerpo, p: Plantilla, lote: LoteRef, kg: number,
  especies?: Map<SustanciaId, EspecieAlimento>, aportePorEspecie?: AporteAlimento): number {
  const n = leer(c.materia, lote, true);
  let aporte = 0, masa = 0;
  for (let i = 0; i < n; i++) {
    const id = IDS[i]!, guardada = especies?.get(id);
    const sustancia = guardada?.sustancia ?? c.quimica.sustancia(id);
    const fraccion = guardada?.fraccion ?? provecho(c, p, id, cuerpo);
    if (!guardada) especies?.set(id, { sustancia, fraccion });
    const cuantos = CUANTOS[i]! * fraccion;
    masa += cuantos * sustancia.masa * MG;
    aporte += cuantos * (aportePorEspecie ? aportePorEspecie(sustancia, id, kg) : sustancia.prop.qOxidacion);
  }
  return masa > 0 ? aporte * Math.min(1, kg / masa) : 0;
}

/** Come hasta `kg` de un lote propio eligiendo: de cada sustancia toma en proporción a lo que su cuerpo aprovecha de ella
 * (`provecho`), así que quien no digiere la madera no se llena el tubo de madera. Devuelve los kg ingeridos. */
export function ingerirSelecto(c: CtxLeyMateria, cuerpo: Cuerpo, de: LoteRef, kg: number, topeEstricto = false): number {
  return trasladarAlimento(c, cuerpo, de, cuerpo.digestivo, kg, topeEstricto);
}

// Independientes del scratch de masaLote: el traslado usa ambos antes de consumir la selección.
const IDS_ALIMENTO = new Uint32Array(32);
const PARTES_ALIMENTO = new Float64Array(IDS_ALIMENTO.length);

/** Mueve hasta `kg` de `de` a `destino` en proporción al provecho de cada sustancia. Devuelve los kg movidos. */
export function trasladarAlimento(c: CtxLeyMateria, cuerpo: Cuerpo, de: LoteRef, destino: LoteRef, kg: number, topeEstricto = false): number {
  if (!(kg > 0)) return 0;
  const a = c.materia, q = c.quimica, p = plantillaDe(c, cuerpo), azar = pasoDe(c).azar;
  const nEspecies = a.especies(de, IDS_ALIMENTO, PARTES_ALIMENTO);
  let ids: Uint32Array = IDS_ALIMENTO, partes = PARTES_ALIMENTO;
  if (nEspecies <= IDS_ALIMENTO.length) {
    // El orden numérico determina la suma y el turno de cada sorteo.
    for (let i = 1; i < nEspecies; i++) {
      const id = ids[i]!, cantidad = partes[i]!;
      let j = i;
      for (; j > 0 && ids[j - 1]! > id; j--) {
        ids[j] = ids[j - 1]!;
        partes[j] = partes[j - 1]!;
      }
      ids[j] = id;
      partes[j] = cantidad;
    }
  } else {
    // Los lotes muy diversos conservan la ordenación nativa, sin un coste cuadrático.
    ids = especiesDe(a, de);
    partes = new Float64Array(ids.length);
    for (let i = 0; i < ids.length; i++) partes[i] = a.cuantos(de, ids[i]!);
  }
  let ofrecido = 0;
  for (let i = 0; i < nEspecies; i++) {
    const id = ids[i]!;
    partes[i] = partes[i]! * provecho(c, p, id, cuerpo);
    ofrecido += partes[i]! * q.sustancia(id).masa * MG;
  }
  if (!(ofrecido > 0)) return 0;
  const escala = Math.min(1, kg / ofrecido), antes = masaLote(c, destino);
  let disponibleMg = kg / MG;
  for (let i = 0; i < nEspecies; i++) {
    const id = ids[i]!;
    let n = entero(partes[i]! * escala, azar);
    if (n > 0 && topeEstricto) {
      const masaMg = q.sustancia(id).masa;
      n = Math.min(n, Math.floor(disponibleMg / masaMg));
      if (n > 0) disponibleMg -= a.moverParte(de, destino, exacta(id, n)) * masaMg;
    } else if (n > 0) a.moverParte(de, destino, exacta(id, n));
  }
  return masaLote(c, destino) - antes;
}

/** Bebe hasta `kg` de agua de un lote propio del dueño (charca de su celda, vasija que lleva). Devuelve los kg bebidos. */
export function beber(c: CtxLeyMateria, cuerpo: Cuerpo, de: LoteRef, kg: number): number {
  if (!(kg > 0)) return 0;
  const mg = c.quimica.sustancia(entorno.sustancias(c).H2O).masa;
  const pedido: Pedido = { parte: Parte.Agua, esp: 0, cuantos: Math.ceil(kg / (mg * MG)), kappa: null };
  return c.materia.moverParte(de, cuerpo.digestivo, pedido) * mg * MG;
}

/** Come de la vegetación de una celda propia (su lote Vida), eligiendo lo que aprovecha. Devuelve los kg ingeridos. */
export function comerEnCelda(c: CtxLeyMateria, cuerpo: Cuerpo, celda: number, kg: number, topeEstricto = false): number {
  const vida = entorno.lotes(c, celda, CELDA).vida;
  if (vida < 0) return 0;
  const hojasAntes = hojasDeCeldaMaterial(c, celda, vida);
  const comido = ingerirSelecto(c, cuerpo, vida, kg, topeEstricto);
  if (comido > 0) refrescarCeldaMaterial(c, celda, hojasAntes);
  return comido;
}

/** Bebe de la charca de una celda propia (su lote Agua). Devuelve los kg bebidos (0 si la celda no tiene charca). */
export function beberEnCelda(c: CtxLeyMateria, cuerpo: Cuerpo, celda: number, kg: number): number {
  const agua = entorno.lotes(c, celda, CELDA).agua;
  return agua >= 0 ? beber(c, cuerpo, agua, kg) : 0;
}

/** Abona en el digestivo una garantía recibida (`Concedido` de un `Tomar`) y la descuenta de `c.libro.enVuelo`. */
export function abonar(c: CtxLeyMateria, cuerpo: Cuerpo, garantia: Float64Array): void {
  if (garantia.length > 0) c.materia.abonar(cuerpo.digestivo, garantia, c.libro);
}

// ── Heridas, extracción y muerte ─────────────────────────────────────────────────────────────────────────

const propia = (c: CtxLeyMateria, celda: number): boolean =>
  celda >= 0 && c.terreno.duenoChunk[c.terreno.chunkDe(celda)] === c.hilo;

/** Suma una garantía (pares [id, cuantos]; id 0 = calor) a un acumulado por id. */
function sumarPares(acumulado: Map<number, number>, pares: Float64Array): void {
  for (let i = 0; i + 1 < pares.length; i += 2) acumulado.set(pares[i]!, (acumulado.get(pares[i]!) ?? 0) + pares[i + 1]!);
}
function paresDe(acumulado: Map<number, number>): Float64Array {
  const out = new Float64Array(2 * acumulado.size);
  let i = 0;
  for (const [id, n] of [...acumulado].sort((x, y) => (x[0] === 0 ? 1 : y[0] === 0 ? -1 : x[0] - y[0]))) { out[i++] = id; out[i++] = n; }
  return out;
}

/** Manda una garantía ya debitada al lote de `rol` de una celda de otro dueño. */
export function depositar(c: CtxLeyMateria, celda: number, rol: Rol, forma: number, materia: Float64Array): void {
  if (materia.length === 0) return;
  const dueno = c.terreno.duenoChunk[c.terreno.chunkDe(celda)]!;
  c.buzon.enviar(Math.max(0, dueno), {
    tipo: TipoIntento.Depositar, de: REF_NULA, a: REF_NULA, celda, lote: REF_NULA, nonce: c.id('nonce'),
    materia, dato: Float64Array.of(rol, forma), bytes: null,
  });
}

/** Deja en `celda` un lote que el organismo llevaba (celda −1): pasa entero, con su forma y su calor, a un lote Objeto
 * de la celda (o viaja en un `Depositar` si la celda es de otro dueño) y libera el que se llevaba. Devuelve el lote que
 * queda en el suelo, o REF_NULA si viajó o ya no existía. */
export function soltar(c: CtxLeyMateria, lote: LoteRef, celda: number): LoteRef {
  const a = c.materia;
  if (!a.propio(lote)) return REF_NULA;
  if (celda < 0) throw new Error('b: no se puede soltar un lote fuera de una celda residente.');
  const forma = a.vista(lote).forma;
  let queda: LoteRef = REF_NULA;
  if (propia(c, celda)) {
    queda = a.nuevo(Rol.Objeto, celda, forma);
    a.moverParte(lote, queda, TODO);
  } else depositar(c, celda, Rol.Objeto, forma, Float64Array.from(a.garantizar(lote, TODO, c.libro)));
  a.liberar(lote);
  return queda;
}

/** Golpe recibido (`DATO_GOLPEAR`): desprende tejido con la ley de romper hacia un lote nuevo (carne) que devuelve, y
 * baja la salud en lo desprendido. REF_NULA si el golpe no arrancó nada. La carne nace ligada al organismo (celda −1):
 * quien aplica el golpe la deja en el suelo con `soltar` o se la da a quien golpeó. */
export function herir(c: CtxLeyMateria, cuerpo: Cuerpo, golpe: Float64Array, fraccionEnlaces?: number): LoteRef {
  const a = c.materia, carne = a.nuevo(Rol.Objeto, -1, 0);
  const { cuantos } = romper(a, c.quimica, cuerpo.tejido, carne, golpe, pasoDe(c).azar, fraccionEnlaces);
  if (cuantos > 0) return carne;
  a.liberar(carne);
  return REF_NULA;
}

/** Extracción no letal (f): saca hasta `kg` de la reserva o de la fibra del tejido como garantía para quien la pidió.
 * De la reserva sale la misma fracción de todo lo que no es gas (grasa y agua: la leche); del tejido, su parte
 * estructural de más masa que el cuerpo pueda ceder por encima de la función vital. Lo que se saca del tejido baja
 * la salud hasta que `crecer` lo repone. */
export function extraer(c: CtxLeyMateria, cuerpo: Cuerpo, parte: 'reserva' | 'fibra', kg: number): Float64Array {
  if (!(kg > 0)) return SIN_MATERIA;
  const a = c.materia, q = c.quimica;
  if (parte === 'fibra') {
    const p = plantillaDe(c, cuerpo), d = datosDe(c, p), fibra = d.fibra, agua = entorno.sustancias(c).H2O;
    if (!fibra || !funcionVitalFauna(c, cuerpo)) return SIN_MATERIA;
    let marco = 0, nuFibra = 0;
    for (const { id, nu } of p.partes) {
      if (id === fibra) nuFibra = nu;
      else marco = Math.max(marco, a.cuantos(cuerpo.tejido, id) / nu);
    }
    const minimo = Math.ceil(nuFibra * Math.max(p.m0 * 0.5 / (d.masaMg * MG), marco * constituyenteVital(agua, fibra)));
    const n = Math.min(Math.floor(kg / (q.sustancia(fibra).masa * MG)), a.cuantos(cuerpo.tejido, fibra) - minimo);
    return n > 0 ? Float64Array.from(a.garantizar(cuerpo.tejido, exacta(fibra, n), c.libro)) : SIN_MATERIA;
  }
  const ids = especiesDe(a, cuerpo.reserva).filter((id) => !esGasA(q.sustancia(id), T_CUERPO));
  let masa = 0;
  for (const id of ids) masa += a.cuantos(cuerpo.reserva, id) * q.sustancia(id).masa * MG;
  if (!(masa > 0)) return SIN_MATERIA;
  const f = Math.min(1, kg / masa), acumulado = new Map<number, number>(), azar = pasoDe(c).azar;
  for (const id of ids) {
    const n = entero(a.cuantos(cuerpo.reserva, id) * f, azar);
    if (n > 0) sumarPares(acumulado, a.garantizar(cuerpo.reserva, exacta(id, n), c.libro));
  }
  return paresDe(acumulado);
}

/** La percepción puede vaciarse al retirar una página aunque todavía conserve material en esas coordenadas. */
export function celdaDeMuerte(c: CtxLeyMateria, x: number, y: number): number {
  const t = c.terreno, celda = t.celda(x, y);
  if (celda >= 0) return celda;
  const px = pageOf(x), py = pageOf(y), desplazamiento = pageOffset(x, y), sinLeer = new Float64Array(0);
  for (let pagina = 0; pagina < t.paginas; pagina++) {
    if (t.duenoChunk[pagina]! < 0 || t.paginaX[pagina] !== px || t.paginaY[pagina] !== py) continue;
    const material = pagina * PAGE_CELLS + desplazamiento;
    if (c.materia.lotes(material, Rol.Suelo, sinLeer) > 0) return material;
  }
  throw new Error(`b: falta la celda material de la defunción en (${x}, ${y}).`);
}

/** Muerte: funde tejido, reserva, digestivo y embrión en un lote Cadaver en `celda` (si la celda es de otro chunk, la
 * materia viaja en un `Depositar`) y libera los lotes del cuerpo. Devuelve el cadáver, o REF_NULA si viajó. */
export function morir(c: CtxLeyMateria, cuerpo: Cuerpo, celda: number): LoteRef {
  if (celda < 0) throw new Error('b: un cuerpo no puede morir fuera de una celda residente.');
  const a = c.materia, lotes = lotesDe(cuerpo, []).filter((l) => a.propio(l));
  let cadaver: LoteRef = REF_NULA;
  if (propia(c, celda)) {
    cadaver = a.nuevo(Rol.Cadaver, celda, 0);
    for (const l of lotes) a.moverParte(l, cadaver, TODO);
    if (leer(a, cadaver) === 0 && a.calor(cadaver) === 0) { a.liberar(cadaver); cadaver = REF_NULA; }
  } else {
    const acumulado = new Map<number, number>();
    for (const l of lotes) sumarPares(acumulado, a.garantizar(l, TODO, c.libro));
    depositar(c, celda, Rol.Cadaver, 0, paresDe(acumulado));
  }
  for (const l of lotes) a.liberar(l);
  cuerpo.gestacion = undefined;
  ambiente.delete(cuerpo); ambienteFauna.delete(cuerpo); oxidacionesPrueba.delete(cuerpo); contextos.delete(cuerpo);
  return cadaver;
}

// ── Gestación ────────────────────────────────────────────────────────────────────────────────────────────

/** Abre una gestación en `madre` (crea el lote Embrión vacío). La pareja solo aportó información. */
export function concebir(c: CtxLeyMateria, madre: Cuerpo, g: Omit<Gestacion, 'embrion' | 'bajoBasalDesde'>): void {
  if (madre.gestacion) throw new Error('b: el cuerpo ya gesta.');
  madre.gestacion = {
    embrion: c.materia.nuevo(Rol.Embrion, -1, 0), otro: g.otro, genoma: g.genoma, politica: g.politica, inicio: g.inicio,
    bajoBasalDesde: -1,
  };
}

/** Hace crecer el embrión `dt` ticks con átomos de la reserva y el digestivo de la madre (`copiar`; la síntesis se paga
 * quemando reserva). Devuelve la masa del embrión en kg tras el paso; las unidades hechas pueden ser menos que las
 * pedidas. Actualiza `gestacion.bajoBasalDesde`. El embrión se hace con la plantilla de la madre. */
export function gestar(c: CtxLeyMateria, madre: Cuerpo, dt: number, edadActiva?: number, margenKg = 0): number {
  const g = madre.gestacion;
  if (!g) return 0;
  const p = plantillaDe(c, madre), d = datosDe(c, p);
  const masa = masaLote(c, g.embrion), alNacer = p.m0 / (d.masaMg * MG), falta = (p.m0 - masa) / (d.masaMg * MG);
  if (edadActiva !== undefined) {
    if (!(falta > 0 && dt > 0)) return masa;
    const max = Math.min(falta, ritmoGestacionFauna(d, edadActiva) * alNacer * dt);
    if (sintetizarFauna(c, madre, p, g.embrion, max, edadActiva) === 0) {
      const margen = margenSintesisFauna(c, madre, dt, edadActiva);
      if (margen.energia < 0 || margen.agua < 0) {
        // Sin sostén inmediato se reabsorben unidades de tejido, según la capacidad del vientre y sin usar fechas.
        const a = c.materia, unidadKg = d.masaMg * MG;
        const n = Math.min(Math.floor(margenKg / unidadKg), Math.floor(unidades(a, g.embrion, p)), entero(G_SINTESIS * masa / unidadKg * dt, pasoDe(c).azar));
        if (n > 0) for (const t of p.partes) a.moverParte(g.embrion, madre.digestivo, exacta(t.id, n * t.nu));
        if (masaLote(c, g.embrion) === 0) abortar(c, madre);
      }
    }
    return madre.gestacion ? masaLote(c, g.embrion) : 0;
  }
  // Una gestación se sostiene si la reserva cubre un día de basal Y el embrión crece (o ya está hecho): un embrión al
  // que la madre no puede dar alguna de sus partes (N, P) no crece y, como el que no se paga, se pierde a los DIAS_ABORTO.
  const sintetizarEmbrion = p === humanas.get(c.globales.registro) ? sintetizarTejidoHumano : sintetizar;
  const hechas = falta > 0 && dt > 0 ? sintetizarEmbrion(c, madre, p, g.embrion, Math.min(falta, G_SINTESIS * alNacer * dt)) : 0;
  const crece = !(falta > 0) || hechas > 0 || !(dt > 0);
  const paga = crece && reservaJ(c, madre) >= basalJ(c, madre, DEMOGRAPHY_TICKS_PER_DAY);
  g.bajoBasalDesde = paga ? -1 : g.bajoBasalDesde < 0 ? c.tick : g.bajoBasalDesde;
  return masaLote(c, g.embrion);
}

/** Aborto: los átomos del embrión vuelven al digestivo de la madre; borra `gestacion`. */
export function abortar(c: CtxLeyMateria, madre: Cuerpo): void {
  const g = madre.gestacion;
  if (!g) return;
  if (c.materia.propio(g.embrion)) {
    c.materia.moverParte(g.embrion, madre.digestivo, TODO);
    c.materia.liberar(g.embrion);
  }
  madre.gestacion = undefined;
}

/** Parto: el embrión pasa a ser el tejido de un cuerpo nuevo, que devuelve; borra `gestacion` de la madre. La reserva de
 * la madre (combustible, agua libre y gases: lo que la placenta comparte) se reparte entre las dos en proporción a su
 * tejido, así que la cría nace con el hambre y la sed de su madre en ese momento. El digestivo nace vacío. No crea ni
 * destruye nada: todo son traslados de la madre a la cría. */
export function parir(c: CtxLeyMateria, madre: Cuerpo): Cuerpo {
  const g = madre.gestacion, a = c.materia;
  if (!g) throw new Error('b: parir exige una gestación abierta.');
  const cria: Cuerpo = {
    tejido: a.nuevo(Rol.Tejido, -1, 0), reserva: a.nuevo(Rol.Reserva, -1, 0), digestivo: a.nuevo(Rol.Digestivo, -1, 0),
    plantilla: madre.plantilla, gestacion: undefined,
  };
  a.moverParte(g.embrion, cria.tejido, TODO);
  a.liberar(g.embrion);
  madre.gestacion = undefined;
  const m = masaLote(c, cria.tejido), f = m / (m + masaLote(c, madre.tejido));
  if (f > 0) {
    for (const id of especiesDe(a, madre.reserva)) {
      const n = Math.floor(a.cuantos(madre.reserva, id) * f);
      if (n > 0) a.moverParte(madre.reserva, cria.reserva, exacta(id, n));
    }
    repartirCalor(c, [cria.tejido, cria.reserva]);
  }
  contextos.set(cria, c);
  return cria;
}

/** Lotes de un cuerpo (tejido, reserva, digestivo y embrión si lo hay), para adoptarlos tras migrar o guardarlos. */
export function lotesDe(cuerpo: Cuerpo, out: LoteRef[]): LoteRef[] {
  out.push(cuerpo.tejido, cuerpo.reserva, cuerpo.digestivo);
  if (cuerpo.gestacion) out.push(cuerpo.gestacion.embrion);
  return out;
}

/** Carga a cuestas en kg: Σ masa de los lotes de `carga` (los `LoteRef` de `Person.carga`). Mover cuesta
 * C_MOVER·(masa + carga)·distancia J, que quien se mueve paga con `pagar`. */
export function cargaKg(c: CtxLeyMateria, carga: readonly LoteRef[]): number {
  let kg = 0;
  for (const l of carga) if (c.materia.vivo(l)) kg += masaLote(c, l);
  return kg;
}

// ── La ley ───────────────────────────────────────────────────────────────────────────────────────────────

const VISTA: VistaCuerpo = { hambre: 0, sed: 0, energia: 0, salud: 0, masa: 0, carga: 0, T: 0 };
const NECESIDADES: VistaNecesidades = { hambre: 0, sed: 0, energia: 0, salud: 0 };
const esPersona = (o: Person | Animal): o is Person => 'demography' in o;
const vive = (persona: Person): boolean => persona.demography.deathCause === null;

/** Vistas del cuerpo de una persona, con lo que lleva a cuestas. */
export function vistaPersona(c: CtxLeyMateria, persona: Person & { cuerpo: Cuerpo }, out: VistaCuerpo): VistaCuerpo {
  vistaCuerpo(c, persona.cuerpo, out);
  out.carga = persona.carga ? cargaKg(c, persona.carga) : 0;
  return out;
}

const conCuerpo = (c: CtxLeyMateria, persona: Person): persona is Person & { cuerpo: Cuerpo } =>
  persona.cuerpo !== undefined && vive(persona) && c.materia.propio(persona.cuerpo.tejido);

/** Funda el cuerpo de las personas propias que no lo tienen. La masa es la que su edad habría alcanzado creciendo sin
 * hambre (m0·e^(G_SINTESIS·edad), hasta la adulta) por la salud que traía; reserva y agua, las de su hambre y su sed. */
function iniciar(c: CtxLey): void {
  const m = conMateria(c), p = plantillaHumana(m);
  for (const persona of c.mundo.people) {
    if (!vive(persona)) continue;
    if (persona.cuerpo && m.materia.vivo(persona.cuerpo.tejido)) { contextos.set(persona.cuerpo, m); continue; }
    const madurez = Math.min(1, M0 * Math.exp(G_SINTESIS * persona.demography.age));
    const masa = p.masaAdulta * madurez * clamp01(persona.demography.health);
    persona.cuerpo = fundarCuerpo(m, p.id, masa > 0 ? masa : p.m0, 1 - persona.hunger, 1 - persona.thirst);
    if (!persona.carga) persona.carga = [];
  }
}

function alAdoptar(c: CtxLey, organismo: Person | Animal): void {
  if (!esPersona(organismo) || !organismo.cuerpo) return; // la fauna adopta los suyos en su ley (f)
  const m = conMateria(c);
  for (const l of lotesDe(organismo.cuerpo, [])) m.materia.adoptar(l);
  if (organismo.carga) for (const l of organismo.carga) if (m.materia.vivo(l)) m.materia.adoptar(l);
  contextos.set(organismo.cuerpo, m);
}

/** F4: cada persona propia metaboliza y crece un tick. La fatiga sigue siendo escalar. */
function F4(c: CtxLey): void {
  const m = conMateria(c);
  for (const persona of c.mundo.people) {
    if (!conCuerpo(m, persona)) continue;
    const celda = c.terreno.celda(persona.x, persona.y);
    if (celda < 0) continue;
    // En F1 ya se abonaron las extracciones del tick anterior: los lotes vacíos son rechazos o cargas consumidas.
    const carga = persona.carga;
    for (let i = (carga?.length ?? 0) - 1; i >= 0; i--) {
      const lote = carga![i]!;
      if (!m.materia.propio(lote) || leer(m.materia, lote) !== 0 || m.materia.calor(lote) !== 0) continue;
      m.materia.liberar(lote);
      carga!.splice(i, 1);
    }
    metabolizar(m, persona.cuerpo, celda, 1);
    crecer(m, persona.cuerpo, 1, false);
    vistaNecesidades(m, persona.cuerpo, NECESIDADES);
    // Un cuerpo sin una sola unidad de tejido completa no sostiene nada: lo que falta, falta entero.
    if (!(NECESIDADES.salud > 0)) {
      NECESIDADES.hambre = 1; NECESIDADES.sed = 1; NECESIDADES.energia = 0;
      acotarSalud(persona.demography, 0);
    }
    necesidadesDeVista(persona, NECESIDADES);
  }
}

/** F6: publica la columna `cuerpo` del frente (`CAMPOS_CUERPO`) de las filas propias. */
function F6(c: CtxLey): void {
  const m = conMateria(c), col = c.escritura.f32('cuerpo'), K = CAMPOS_CUERPO;
  for (const persona of c.mundo.people) {
    if (persona.uid === undefined || !conCuerpo(m, persona)) continue;
    const r = c.ref(persona.uid);
    if (r === REF_NULA) continue;
    const slot = slotDe(r), base = slot * CUERPO_ANCHO;
    vistaPersona(m, persona, VISTA);
    c.escritura.fila(slot);
    col[base + K.hambre] = VISTA.hambre; col[base + K.sed] = VISTA.sed; col[base + K.energia] = VISTA.energia;
    col[base + K.salud] = VISTA.salud; col[base + K.masa] = VISTA.masa; col[base + K.carga] = VISTA.carga; col[base + K.T] = VISTA.T;
  }
}

/** Golpear sobre una persona propia: la hiere y la carne arrancada queda en el suelo de su celda. Lo que no es una
 * persona con cuerpo pasa a la ley siguiente (la fauna, f). */
function aplicarGolpe(c: CtxLey, i: Intento): Aplicado {
  if (i.a === REF_NULA || !i.dato) return 'paso';
  const persona = c.personas.get(slotDe(i.a)), m = conMateria(c);
  if (!persona || persona.uid === undefined || c.ref(persona.uid) !== i.a || !conCuerpo(m, persona)) return 'paso';
  const cuerpo = persona.cuerpo, plantilla = plantillaDe(m, cuerpo);
  const antes = unidades(m.materia, cuerpo.tejido, plantilla);
  const carne = herir(m, cuerpo, i.dato);
  if (carne !== REF_NULA) {
    // Una herida se mide sobre el tejido previo al golpe. Una cría pequeña puede tener todo su tejido sano.
    if (antes > 0) acotarSalud(persona.demography, persona.demography.health * unidades(m.materia, cuerpo.tejido, plantilla) / antes);
    soltar(m, carne, c.terreno.celda(persona.x, persona.y));
  }
  return 'hecho';
}

function proyectarPersona(c: CtxLey, persona: Person, vista: PersonView): void {
  const m = conMateria(c);
  if (!conCuerpo(m, persona)) return;
  const cuerpo = persona.cuerpo, p = plantillaDe(m, cuerpo), g = cuerpo.gestacion;
  vistaPersona(m, persona, VISTA);
  vista.cuerpoVisto = {
    masa: VISTA.masa, masaAdulta: p.masaAdulta, reserva: 1 - VISTA.hambre, agua: 1 - VISTA.sed,
    digestivo: masaLote(m, cuerpo.digestivo), carga: VISTA.carga, T: VISTA.T, principal: m.materia.vista(cuerpo.tejido).principal,
    embrion: g ? { masa: masaLote(m, g.embrion), m0: p.m0, otro: g.otro } : undefined,
  };
}

/** Invariantes del carril sobre lo que este dueño tiene: cada cuerpo vivo tiene sus lotes, son suyos y de nadie más,
 * ningún lote vacío guarda calor, y el libro del dueño cuadra (lo dice w). La arena no lista los lotes ligados a
 * organismo, así que un lote de cuerpo sin cuerpo solo se ve por el libro del mundo, no aquí. */
function comprobar(c: CtxLey): Violacion[] {
  const m = conMateria(c), a = m.materia, v: Violacion[] = [], vistos = new Set<LoteRef>();
  const falla = (id: string, detalle: string, contexto: Record<string, unknown>): void => {
    v.push({ id, gravedad: 'dura', tick: c.tick, detalle, contexto });
  };
  for (const persona of c.mundo.people) {
    if (!vive(persona)) continue;
    if (!persona.cuerpo) { falla('b.sin-cuerpo', 'Persona viva sin cuerpo de átomos.', { persona: persona.id }); continue; }
    for (const l of lotesDe(persona.cuerpo, [])) {
      if (!a.propio(l)) falla('b.lote-perdido', 'Un lote del cuerpo no existe o no es de este dueño.', { persona: persona.id, lote: l });
      else if (vistos.has(l)) falla('b.lote-compartido', 'Dos cuerpos comparten un lote.', { persona: persona.id, lote: l });
      else if (leer(a, l) === 0 && a.calor(l) !== 0) falla('b.calor-sin-materia', 'Lote vacío con calor.', { persona: persona.id, lote: l });
      vistos.add(l);
    }
  }
  const balance = entorno.conservacion(m);
  const descuadre = balance.esperado.findIndex((x, i) => x !== balance.hallado[i]);
  if (descuadre >= 0) {
    falla('b.libro', 'El libro no cuadra: Σ lotes + Σ en vuelo ≠ inicial + fuentes − sumideros.',
      { posicion: descuadre, esperado: String(balance.esperado[descuadre]), hallado: String(balance.hallado[descuadre]) });
  }
  return v;
}

// Con un cuerpo de átomos, el esfuerzo que las funciones heredadas de body.ts cobran en «energía» se paga quemando
// reserva: `fraccion` de la energía llena (el O₂ de la reserva) en julios.
instalarCuerpoMaterial({
  esfuerzo(body: BodyState, fraccion: number): void {
    const cuerpo = (body as { cuerpo?: Cuerpo }).cuerpo, c = cuerpo && contextos.get(cuerpo);
    if (cuerpo && c && fraccion > 0 && c.materia.propio(cuerpo.reserva)) pagar(c, cuerpo, fraccion * energiaObjetivoJ(c, cuerpo));
  },
});
