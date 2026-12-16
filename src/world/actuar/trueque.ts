/**
 * Trueque entre dueños distintos: oferta con garantía en F4, cierre en F5 (tras muertes) y liquidación.
 * Materia y calor se conservan; si la carga ya no cabe, el contravalor queda a los pies.
 */
import { deserialize, serialize } from 'node:v8';
import type { Person, World } from '../mundo/tipos.js';
import { remember } from '../mundo/crear.js';
import { outcome } from '../decision/personas.js';
import { ley } from '../params.js';
import { count } from '../statistics.js';
import { Parte, Rol, type LoteRef } from '../materia/tipos.js';
import { type Aplicado, type CtxLey, type CtxLeyMateria, type Ley, refDeOrganismo } from '../motor/acceso.js';
import { Clase, DATO_LIQUIDAR_TRUEQUE, REF_NULA, TipoIntento, genDe, refDe, slotDe, type Intento, type Ref, type Slot } from '../motor/contratos.js';
import { cercanos } from '../motor/vecinos.js';
import {
  ENFRIAMIENTO_TRUEQUE, cabeDespuesDeIntercambio, contextoDeTrueque, depurarMarcaCarne, desmarcarCarne,
  esCarneACuestas, inventarioParaElegirTrueque, inventarioTrueque, marcarCarne, marcarTruequePendiente,
  medidaPierna, medirCargaTrueque, truequePendiente, vistaMateriales,
  type CargaTrueque, type InventarioTrueque, type MedidaPierna, type PiernaTrueque, type TipoTrueque,
} from './recursos.js';

const COLUMNA = 'interacciones.trueque';
const CAMPO = { listoEn: 0, madera: 1, piedra: 2, maderas: 3, piedras: 4, utiles: 5,
  entregables: 6, duplicados: 7, formas: 8, iniciando: 9, comidaKg: 10, comidas: 11, hambre: 12 } as const;
const ANCHO = Object.keys(CAMPO).length;
/** Distancia máxima, en celdas, a la que dos personas pueden trocar. */
export const ALCANCE_TRUEQUE = 2.5;

interface InventarioVisible {
  madera: number;
  piedra: number;
  maderas: number;
  piedras: number;
  utiles: number;
  entregables: number;
  duplicados: number;
  comidaKg: number;
  comidas: number;
  hambre: number;
}

interface Oferta {
  tipo: TipoTrueque;
  forma: number;
  carne: boolean;
  inventario: InventarioVisible;
  formas: Map<number, number>;
  medida: MedidaPierna;
  carga: CargaTrueque;
  id: string;
  nombre: string;
  x: number;
  y: number;
}

interface Confirmado { id: string; texto: string; evento: string; carne?: boolean }

/** Contraparte visible en el frente para ofrecer un trueque. */
export interface SocioTrueque {
  ref: Ref;
  id: string;
  name: string;
  x: number;
  y: number;
}

interface Par { sale: TipoTrueque; entra: TipoTrueque }
const PARES: readonly Par[] = [
  { sale: 'wood', entra: 'stone' }, { sale: 'stone', entra: 'wood' },
  { sale: 'tool', entra: 'wood' }, { sale: 'tool', entra: 'stone' }, { sale: 'tool', entra: 'tool' },
  { sale: 'wood', entra: 'tool' }, { sale: 'stone', entra: 'tool' },
  { sale: 'food', entra: 'wood' }, { sale: 'food', entra: 'stone' }, { sale: 'food', entra: 'tool' },
  { sale: 'wood', entra: 'food' }, { sale: 'stone', entra: 'food' }, { sale: 'tool', entra: 'food' },
];

// Las ofertas aplicadas en A permanecen bajo custodia hasta el cierre de F5, después de las muertes.
const ofertas = new WeakMap<CtxLey, Intento[]>();

function habilitado(c: CtxLey): boolean {
  return c.params.v23.cuerpos && (c.params.v23.tecnica || c.params.v23.obra) && c.mundo.cooperationEnabled;
}

function visibles(inv: InventarioTrueque): InventarioVisible {
  const herramientas = inv.lotes.tool;
  return {
    madera: inv.madera, piedra: inv.piedra, maderas: inv.lotes.wood.length, piedras: inv.lotes.stone.length,
    utiles: inv.utiles, entregables: herramientas.length,
    duplicados: herramientas.filter(lote => (inv.conteoForma.get(inv.formaDe.get(lote)!) ?? 0) >= 2).length,
    comidaKg: inv.comidaKg, comidas: inv.lotes.food.length, hambre: inv.hambre,
  };
}

const UMBRAL_EXCEDENTE_MATERIAL = 1.0 - 1e-4;
const UMBRAL_FALTA_MATERIAL = 0.5 - 1e-4;
const sobraMadera = (i: InventarioVisible) => (i.madera >= UMBRAL_EXCEDENTE_MATERIAL || i.maderas >= 2) && i.maderas > 0;
const sobraPiedra = (i: InventarioVisible) => (i.piedra >= UMBRAL_EXCEDENTE_MATERIAL || i.piedras >= 2) && i.piedras > 0;
const faltaMadera = (i: InventarioVisible) => i.madera < UMBRAL_FALTA_MATERIAL && (i.piedra >= UMBRAL_EXCEDENTE_MATERIAL || i.maderas === 0);
const faltaPiedra = (i: InventarioVisible) => i.piedra < UMBRAL_FALTA_MATERIAL && (i.madera >= UMBRAL_EXCEDENTE_MATERIAL || i.piedras === 0);
const sobraComida = (i: InventarioVisible) => i.comidas > 0 && i.hambre < 0.45 && (i.comidaKg >= 0.4 || i.comidas >= 2);
const necesitaComida = (receptor: InventarioVisible, dador: InventarioVisible) =>
  dador.hambre < receptor.hambre
  && ((receptor.hambre >= 0.30 && receptor.comidaKg < 0.4)
    || (receptor.comidaKg < 0.25 && receptor.hambre >= 0.15));

function complementarios(a: InventarioVisible, b: InventarioVisible, { sale, entra }: Par): boolean {
  if (sale === 'food') {
    if (!sobraComida(a) || !necesitaComida(b, a)) return false;
    if (entra === 'wood') return a.madera < 1 && sobraMadera(b);
    if (entra === 'stone') return a.piedra < 1 && sobraPiedra(b);
    return entra === 'tool' && b.utiles >= 2 && b.entregables > 0;
  }
  if (entra === 'food') return complementarios(b, a, { sale: entra, entra: sale });
  if (sale === 'tool') {
    if (a.utiles < 2 || !a.entregables) return false;
    if (entra === 'tool') return b.utiles >= 2 && a.duplicados > 0 && b.duplicados > 0;
    return entra === 'wood' ? a.madera < 1 && sobraMadera(b)
      : a.piedra < 1 && sobraPiedra(b);
  }
  if (entra === 'tool') return complementarios(b, a, { sale: entra, entra: sale });
  if (sale === 'stone') return complementarios(b, a, { sale: entra, entra: sale });
  return sobraMadera(a) && faltaPiedra(a) && sobraPiedra(b) && faltaMadera(b);
}

function legibles(col: ReturnType<CtxLey['frente']['col']>, s: Slot): InventarioVisible {
  const b = s * ANCHO;
  return {
    madera: col[b + CAMPO.madera], piedra: col[b + CAMPO.piedra], maderas: col[b + CAMPO.maderas],
    piedras: col[b + CAMPO.piedras], utiles: col[b + CAMPO.utiles], entregables: col[b + CAMPO.entregables],
    duplicados: col[b + CAMPO.duplicados], comidaKg: col[b + CAMPO.comidaKg],
    comidas: col[b + CAMPO.comidas], hambre: col[b + CAMPO.hambre],
  };
}

function bitForma(forma: number): number {
  return 1 << (Math.imul(forma ^ (forma >>> 16), 0x45d9f3b) >>> 27);
}

function loteQuePuedeDar(a: InventarioTrueque, { sale, entra }: Par, tieneForma: (forma: number) => boolean): LoteRef | undefined {
  return a.lotes[sale].find(lote => {
    if (sale !== 'tool') return true;
    const forma = a.formaDe.get(lote)!;
    return !tieneForma(forma) && (entra !== 'tool' || (a.conteoForma.get(forma) ?? 0) >= 2);
  });
}

/** El frente sólo publica una firma de formas para ordenar las propuestas. La contrapartida comprueba los códigos exactos. */
function elegirPierna(a: InventarioTrueque, av: InventarioVisible, b: InventarioVisible, firma: number): PiernaTrueque | undefined {
  for (const par of PARES) {
    if (!complementarios(av, b, par)) continue;
    const lote = loteQuePuedeDar(a, par, f => (firma & bitForma(f)) !== 0) ?? loteQuePuedeDar(a, par, () => false);
    if (lote !== undefined) return { tipo: par.sale, lote };
  }
  return undefined;
}

/** Personas ajenas a alcance con inventario complementario al de `p`. */
export function sociosTrueque(world: World, p: Person, alcance: number): SocioTrueque[] {
  const c = contextoDeTrueque(world);
  if (!c || !p.cuerpo || !p.carga?.length || !c.frente.columnas.includes(COLUMNA)) return [];
  if (truequePendiente(p, c.tick)) return [];
  const inv = inventarioParaElegirTrueque(c, p);
  if (!inv.lotes.wood.length && !inv.lotes.stone.length && !inv.lotes.food.length && inv.utiles < 2) return [];
  const col = c.frente.col(COLUMNA), f = c.frente, av = visibles(inv);
  const socios: SocioTrueque[] = [];
  cercanos(c, p.x, p.y, alcance, Clase.Persona, s => {
    if (f.dueno[s] === c.hilo || f.dueno[s] < 0 || col[s * ANCHO + CAMPO.listoEn] > c.tick) return;
    if (!elegirPierna(inv, av, legibles(col, s), col[s * ANCHO + CAMPO.formas])) return;
    const id = c.idDe(f.uid[s]);
    if (id) socios.push({ ref: refDe(s, f.gen[s]), id, name: id, x: f.x[s], y: f.y[s] });
  });
  return socios;
}

/** F4: sólo reserva un lote propio y precinta el estado con el que se eligió esa pierna. */
export function ofrecerTrueque(world: World, a: Person, b: SocioTrueque): boolean {
  const c = contextoDeTrueque(world);
  if (!c || !habilitado(c) || !a.cuerpo || truequePendiente(a, c.tick)
    || c.tick - a.lastSocial < ENFRIAMIENTO_TRUEQUE || Math.hypot(a.x - b.x, a.y - b.y) > ALCANCE_TRUEQUE) return false;
  const de = refDeOrganismo(c, a), s = slotDe(b.ref), f = c.frente;
  const celda = c.terreno.celda(a.x, a.y);
  if (de === REF_NULA || c.personas.get(slotDe(de)) !== a || f.vivo[s] !== 1 || f.gen[s] !== genDe(b.ref)
    || f.dueno[s] < 0 || f.dueno[s] === c.hilo || celda < 0) return false;
  const col = f.col(COLUMNA), base = s * ANCHO;
  // Si ambos están por ofrecer, la identidad estable dirime quién reserva primero.
  if (col[base + CAMPO.iniciando] === 1 && f.uid[s] < a.uid!) return false;
  if (col[base + CAMPO.listoEn] > c.tick) return false;
  const inv = inventarioTrueque(c, a), av = visibles(inv);
  const pierna = elegirPierna(inv, av, legibles(col, s), col[base + CAMPO.formas]);
  if (!pierna) return false;
  const medida = medidaPierna(c, pierna);
  if (!(medida.kg > 0)) return false;
  const oferta: Oferta = {
    tipo: pierna.tipo, forma: inv.formaDe.get(pierna.lote) ?? 0,
    carne: pierna.tipo === 'food' && esCarneACuestas(a, pierna.lote),
    inventario: av, formas: inv.conteoForma, medida, carga: medirCargaTrueque(c, a),
    id: a.id, nombre: a.name, x: a.x, y: a.y,
  };
  const bytes = serialize(oferta), nonce = c.id('nonce');
  const materia = reservar(c, pierna, medida);
  if (!materia.length) return false;
  marcarTruequePendiente(a, c.tick);
  c.buzon.enviar(f.dueno[s], { tipo: TipoIntento.OfrecerTrueque, de, a: b.ref, celda, lote: REF_NULA, nonce,
    materia, dato: new Float64Array([pierna.lote]), bytes });
  return true;
}

function reservar(c: CtxLeyMateria, pierna: PiernaTrueque, m: MedidaPierna): Float64Array {
  return c.materia.garantizar(pierna.lote,
    { parte: m.entero ? Parte.Todo : Parte.Exacta, esp: m.esp, cuantos: m.cuantos, kappa: null }, c.libro);
}

function acreditar(c: CtxLeyMateria, p: Person, forma: number, materia: Float64Array, lote = REF_NULA): LoteRef {
  const carga = p.carga ??= [];
  if (!carga.includes(lote) || !c.materia.propio(lote)) {
    lote = c.materia.nuevo(Rol.Objeto, REF_NULA, forma);
    carga.push(lote);
  }
  c.materia.abonar(lote, materia, c.libro);
  return lote;
}

function liberarSiVacio(c: CtxLeyMateria, p: Person, lote: LoteRef): void {
  const i = p.carga?.indexOf(lote) ?? -1;
  if (i < 0 || !c.materia.propio(lote)) { desmarcarCarne(p, lote); return; }
  if (c.materia.vista(lote).masa > 0 || c.materia.calor(lote) !== 0) {
    depurarMarcaCarne(c, p, lote);
    return;
  }
  c.materia.liberar(lote);
  p.carga!.splice(i, 1);
  desmarcarCarne(p, lote);
}

function guardarOferta(c: CtxLey, i: Intento): Aplicado {
  let lote = ofertas.get(c);
  if (!lote) ofertas.set(c, lote = []);
  lote.push({ ...i, materia: i.materia!.slice(), dato: i.dato!.slice(), bytes: i.bytes!.slice() });
  return 'hecho';
}

function contrapartida(c: CtxLeyMateria, b: Person, a: Oferta): { pierna: PiernaTrueque; medida: MedidaPierna; forma: number } | undefined {
  const inv = inventarioTrueque(c, b), bv = visibles(inv);
  if (a.forma !== 0 && inv.conteoForma.has(a.forma)) return undefined;
  for (const par of PARES) {
    if (par.sale !== a.tipo || !complementarios(a.inventario, bv, par)) continue;
    if (a.tipo === 'tool' && par.entra === 'tool' && (a.formas.get(a.forma) ?? 0) < 2) continue;
    const lote = loteQuePuedeDar(inv, { sale: par.entra, entra: par.sale }, f => a.formas.has(f));
    if (lote === undefined) continue;
    const pierna = { tipo: par.entra, lote }, medida = medidaPierna(c, pierna);
    if (!(medida.kg > 0) || !cabeDespuesDeIntercambio(a.carga, medida, a.medida)
      || !cabeDespuesDeIntercambio(medirCargaTrueque(c, b), a.medida, medida)) continue;
    return { pierna, medida, forma: inv.formaDe.get(lote) ?? 0 };
  }
  return undefined;
}

function confirmarLado(c: CtxLey, p: Person, { id, texto, evento }: Confirmado): void {
  p.lastSocial = c.tick;
  p.bonds[id] = Math.min(1, (p.bonds[id] ?? 0.2) + 0.12);
  remember(p, c.mundo, texto, evento);
}

function cerrarOfertas(base: CtxLey): void {
  const lote = ofertas.get(base);
  if (!lote) return;
  ofertas.delete(base);
  const c = base as CtxLeyMateria, f = c.frente;
  for (const i of lote) {
    const s = slotDe(i.de), dueno = f.dueno[s];
    // El retorno usa el frente sellado y la celda desde donde salió la garantía, aun si A muere en F5.
    if (f.gen[s] !== genDe(i.de) || !(dueno >= 0) || i.celda < 0 || c.terreno.duenoChunk[c.terreno.chunkDe(i.celda)] < 0) {
      throw new Error(`Oferta ${i.nonce} sin ruta de devolución.`);
    }
    const a: Oferta = deserialize(i.bytes!);
    const destino = slotDe(i.a);
    const b = f.vivo[destino] === 1 && f.gen[destino] === genDe(i.a) && f.dueno[destino] === c.hilo
      ? c.personas.get(destino) : undefined;
    const origen = i.dato![0];
    const respuesta: Intento = { ...i, tipo: TipoIntento.LiquidarTrueque, de: i.a, a: i.de, lote: origen,
      dato: Float64Array.of(a.forma, origen, a.medida.kg, Math.max(a.medida.litros, a.medida.liberaLitros)), bytes: null };
    if (b?.cuerpo && b.demography.deathCause === null && !truequePendiente(b, c.tick)
      && c.tick - b.lastSocial >= ENFRIAMIENTO_TRUEQUE && Math.hypot(a.x - b.x, a.y - b.y) <= ALCANCE_TRUEQUE) {
      const cambia = contrapartida(c, b, a);
      if (cambia) {
        const carneB = cambia.pierna.tipo === 'food' && esCarneACuestas(b, cambia.pierna.lote);
        const materia = reservar(c, cambia.pierna, cambia.medida);
        if (materia.length) {
          const recibidoB = acreditar(c, b, a.forma, i.materia!);
          if (a.carne) marcarCarne(b, recibidoB);
          liberarSiVacio(c, b, cambia.pierna.lote);
          if (ley(c.mundo, 'obra')) vistaMateriales(c, b);
          const conAlimento = a.tipo === 'food' || cambia.pierna.tipo === 'food';
          const texto = conAlimento
            ? `${a.nombre} y ${b.name} intercambiaron alimento y materiales que cada uno necesitaba.`
            : `${a.nombre} y ${b.name} intercambiaron materiales que tenían de sobra.`;
          const evento = c.suceso({ kind: 'cooperation', actors: [a.id, b.id], x: b.x, y: b.y, source: 'simulation',
            text: texto, cause: 'Trueque físico entre dueños: cada lote salió de una carga y pagó el otro. La materia y su calor se conservaron.' });
          confirmarLado(c, b, { id: a.id, texto, evento });
          count(c.mundo, 'trade');
          count(c.mundo, 'cooperation');
          respuesta.lote = REF_NULA;
          respuesta.materia = materia;
          respuesta.dato = new Float64Array([cambia.forma, origen, cambia.medida.kg, cambia.medida.litros]);
          respuesta.bytes = serialize({ id: b.id, texto, evento, carne: carneB } satisfies Confirmado);
        }
      }
    }
    c.buzon.enviar(dueno, respuesta);
  }
}

function liquidarOferta(base: CtxLey, i: Intento): Aplicado {
  const c = base as CtxLeyMateria, a = c.personas.get(slotDe(i.a))!;
  const dato = i.dato!, campos = DATO_LIQUIDAR_TRUEQUE;
  const forma = dato[campos.forma], origen = dato[campos.origen], materia = i.materia!;
  const confirmado = i.bytes ? deserialize(i.bytes) as Confirmado : undefined;
  const cabe = cabeDespuesDeIntercambio(medirCargaTrueque(c, a),
    { kg: dato[campos.kg], litros: dato[campos.litros] }, { kg: 0, liberaLitros: 0 });
  if (cabe) {
    const recibidoA = acreditar(c, a, forma, materia, i.lote);
    if (confirmado?.carne) marcarCarne(a, recibidoA);
  } else {
    // Si la carga cambió después de la oferta, la garantía queda entera a sus pies.
    const actual = c.terreno.celda(a.x, a.y), celda = actual < 0 ? i.celda : actual;
    const dueno = c.terreno.duenoChunk[c.terreno.chunkDe(celda)];
    if (dueno === c.hilo) {
      c.materia.abonar(c.materia.nuevo(Rol.Objeto, celda, forma), materia, c.libro);
    } else {
      c.buzon.enviar(dueno, { ...i, tipo: TipoIntento.Depositar, a: REF_NULA, celda,
        lote: REF_NULA, dato: Float64Array.of(Rol.Objeto, forma), bytes: null });
    }
  }
  if (confirmado || !cabe) liberarSiVacio(c, a, origen);
  if (confirmado) {
    if (!cabe) confirmado.texto += ' El contravalor quedó a sus pies porque ya no cabía en su carga.';
    confirmarLado(c, a, confirmado);
  }
  if (ley(c.mundo, 'obra')) vistaMateriales(c, a);
  outcome(c.mundo, a, 'cooperate', i.bytes ? 0.2 : -0.1, i.bytes !== null);
  return 'hecho';
}

function publicar(base: CtxLey): void {
  const c = base as CtxLeyMateria, col = c.escritura.f64(COLUMNA);
  if (!habilitado(c)) return;
  for (const [s, p] of c.personas) {
    const b = s * ANCHO;
    col.fill(0, b, b + ANCHO);
    if (!p.cuerpo || !p.carga?.length || p.demography.deathCause !== null) continue;
    const inv = inventarioTrueque(c, p), resumen = visibles(inv);
    col[b + CAMPO.listoEn] = p.lastSocial + ENFRIAMIENTO_TRUEQUE;
    col[b + CAMPO.madera] = resumen.madera;
    col[b + CAMPO.piedra] = resumen.piedra;
    col[b + CAMPO.maderas] = resumen.maderas;
    col[b + CAMPO.piedras] = resumen.piedras;
    col[b + CAMPO.utiles] = resumen.utiles;
    col[b + CAMPO.entregables] = resumen.entregables;
    col[b + CAMPO.duplicados] = resumen.duplicados;
    col[b + CAMPO.comidaKg] = resumen.comidaKg;
    col[b + CAMPO.comidas] = resumen.comidas;
    col[b + CAMPO.hambre] = resumen.hambre;
    for (const forma of inv.conteoForma.keys()) col[b + CAMPO.formas] |= bitForma(forma);
    col[b + CAMPO.iniciando] = Number(p.action === 'cooperate' && p.work >= 17);
  }
}

/** Ley de trueque entre dueños: aplica Ofrecer/Liquidar, cierra ofertas en F5 y publica inventario en F6. */
export const leyTrueque: Ley = {
  id: 'trueque', interruptor: 'intentos', columnas: [[COLUMNA, 'f64', ANCHO]],
  aplicar: { OfrecerTrueque: guardarOferta, LiquidarTrueque: liquidarOferta },
  F5: cerrarOfertas,
  F6: publicar,
};
