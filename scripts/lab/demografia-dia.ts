/**
 * scripts/lab/demografia-dia.ts — observador de la demografía para `encender --demografia` (V30.1).
 *
 * Lee el mundo reunido (con el contexto del coordinador enlazado) cada vez que el laboratorio lo reúne y, al cerrar el
 * día, resume: vivos por generación, masa de tejido de crías y adultos, por qué no concibe cada mortal en edad fértil,
 * reparto de acciones (básicas, trabajo, social, explorar) por clase y el apetito de tejido de los adultos sanos.
 * Solo observa: no escribe en el mundo ni consume azar.
 */
import type { Person, World } from '../../src/world/index.js';
import { ley, paramsOf } from '../../src/world/params.js';
import { ctxSi, type CtxLeyMateria } from '../../src/world/motor/acceso.js';
import { apetitoDeTejido, masaLote } from '../../src/world/materia/cuerpo.js';
import { porQueNoCria } from '../../src/world/natalidad.js';
import { MASA_ADULTA_HUMANA } from '../../src/shared/naturaleza.js';
import { TICKS_PER_DAY } from '../../src/world/mundo/tipos.js';

/** Fracción de la masa adulta a partir de la que se cuenta como adulto (la cría deja de depender al llegar a 1). */
const ADULTA = 0.95;
const BASICAS = new Set(['eat', 'drink', 'rest', 'forage', 'hunt']);
const TRABAJO = new Set(['build', 'repair', 'craft', 'invent', 'research', 'farm', 'gather', 'cooperate']);
const SOCIAL = new Set(['share', 'approach', 'accompany', 'retreat']);
const grupo = (a: string): 'basicas' | 'trabajo' | 'social' | 'explorar' =>
  BASICAS.has(a) ? 'basicas' : TRABAJO.has(a) ? 'trabajo' : SOCIAL.has(a) ? 'social' : 'explorar';

interface Clase { muestras: number; acciones: Record<string, number>; grupos: Record<string, number>; apetito: number; hambre: number }
const clase = (): Clase => ({ muestras: 0, acciones: {}, grupos: { basicas: 0, trabajo: 0, social: 0, explorar: 0 }, apetito: 0, hambre: 0 });

export interface ObservadorDemografia { muestra(mundo: World): void; cierre(mundo: World, archivados?: Iterable<string>): Record<string, unknown> }

/** Forma de cruz con el criterio de `scripts/ops/resumen-mundo-maduro.mts`: centro fijo (0,0), chunks activos ∪ archivados
 * con |perpendicular| ≤ 2 y avance ≥ 20; cruz si los cuatro brazos tienen ≥ 10. */
export function cruzDe(claves: Iterable<string>): { brazos: Record<string, number>; formaCruz: boolean; chunks: number } {
  const puntos = [...new Set(claves)].map(k => k.split(',').map(Number) as [number, number]);
  const brazos = {
    norte: puntos.filter(([x, y]) => Math.abs(x) <= 2 && y <= -20).length, sur: puntos.filter(([x, y]) => Math.abs(x) <= 2 && y >= 20).length,
    este: puntos.filter(([x, y]) => Math.abs(y) <= 2 && x >= 20).length, oeste: puntos.filter(([x, y]) => Math.abs(y) <= 2 && x <= -20).length,
  };
  return { brazos, formaCruz: Object.values(brazos).every(n => n >= 10), chunks: puntos.length };
}

export function observadorDemografia(): ObservadorDemografia {
  let crias = clase(), adultos = clase(), muestras = 0;
  let adultosSanos = 0, adultosSanosApetitoLleno = 0, adultosSanosApetitoLlenoComiendo = 0;
  const vistos = new Map<string, number>();
  const nacidosPorGeneracion: Record<string, number> = {};
  const contar = (c: Clase, p: Person, apetito: number): void => {
    c.muestras++; c.acciones[p.action] = (c.acciones[p.action] ?? 0) + 1; c.grupos[grupo(p.action)]!++;
    c.apetito += apetito; c.hambre += p.hunger;
  };
  const materiaDe = (mundo: World): CtxLeyMateria | undefined => {
    const c = ctxSi(mundo) as (CtxLeyMateria & { materia?: unknown }) | undefined;
    return c?.materia && ley(mundo, 'cuerpos') ? c : undefined;
  };
  return {
    muestra(mundo) {
      const c = materiaDe(mundo);
      muestras++;
      for (const p of mundo.people) {
        if (p.role !== 'neighbor' || p.demography.deathCause !== null) continue;
        const gen = p.genome.generation;
        if (!vistos.has(p.id)) {
          vistos.set(p.id, gen);
          if (gen > 0) nacidosPorGeneracion[`G${gen}`] = (nacidosPorGeneracion[`G${gen}`] ?? 0) + 1;
        }
        if (!c || !p.cuerpo) continue;
        const masa = masaLote(c, p.cuerpo.tejido), apetito = apetitoDeTejido(c, p.cuerpo);
        if (masa < ADULTA * MASA_ADULTA_HUMANA) contar(crias, p, apetito);
        else {
          contar(adultos, p, apetito);
          if (!p.cuerpo.gestacion) {
            adultosSanos++;
            if (apetito >= 0.99) { adultosSanosApetitoLleno++; if (p.action === 'eat') adultosSanosApetitoLlenoComiendo++; }
          }
        }
      }
    },
    cierre(mundo, archivados = []) {
      const c = materiaDe(mundo);
      // La muerte es absorbente: un id que ya no está vivo no vuelve a aparecer, así que `vistos` se poda a los vivos
      // (acotado a O(población viva)) sin cambiar ningún conteo de `nacidosPorGeneracion`.
      const vivosIds = new Set<string>();
      for (const p of mundo.people) if (p.role === 'neighbor' && p.demography.deathCause === null) vivosIds.add(p.id);
      for (const id of vistos.keys()) if (!vivosIds.has(id)) vistos.delete(id);
      const vivosPorGeneracion: Record<string, number> = {};
      const causasNoCria: Record<string, number> = {};
      const masaCrias: number[] = [], masaAdultos: number[] = [], masaCriasPorEdad: Record<string, number[]> = {};
      let gestantes = 0;
      for (const p of mundo.people) {
        if (p.role !== 'neighbor' || p.demography.deathCause !== null) continue;
        const g = p.genome.generation, clave = g >= 3 ? 'G3+' : `G${g}`;
        vivosPorGeneracion[clave] = (vivosPorGeneracion[clave] ?? 0) + 1;
        const causa = porQueNoCria(mundo, p);
        const k = causa === null ? 'fertil' : causa ?? 'desconocida';
        causasNoCria[k] = (causasNoCria[k] ?? 0) + 1;
        if (!c || !p.cuerpo) continue;
        if (p.cuerpo.gestacion) gestantes++;
        const masa = masaLote(c, p.cuerpo.tejido);
        if (masa < ADULTA * MASA_ADULTA_HUMANA) {
          masaCrias.push(masa);
          const dias = p.demography.age / TICKS_PER_DAY, tramo = dias < 2 ? '0-2d' : dias < 5 ? '2-5d' : dias < 10 ? '5-10d' : '10d+';
          (masaCriasPorEdad[tramo] ??= []).push(masa);
        } else masaAdultos.push(masa);
      }
      // Parejas posibles de cada fértil: quien aporta genoma (pasa madurez, vejez y salud) sin compartir progenitor.
      const { radioPareja, radioCortejo } = paramsOf(mundo).poblacion;
      const vivos = mundo.people.filter(p => p.role === 'neighbor' && p.demography.deathCause === null);
      const aportan = vivos.filter(p => { const k = porQueNoCria(mundo, p); return k === null || k === 'gestando' || k === 'enfriamiento' || k === 'reserva'; });
      const parientes = (a: Person, b: Person) => a.genome.parents.includes(b.id) || b.genome.parents.includes(a.id)
        || a.genome.parents.some(id => b.genome.parents.includes(id));
      const parejas = { fertiles: 0, sinNoPariente: 0, noParienteFueraCortejo: 0, noParienteEnCortejo: 0, noParienteEnPareja: 0 };
      for (const p of vivos) {
        if (porQueNoCria(mundo, p) !== null) continue;
        parejas.fertiles++;
        let d = Infinity;
        for (const q of aportan) if (q !== p && !parientes(p, q)) d = Math.min(d, Math.hypot(q.x - p.x, q.y - p.y));
        if (d === Infinity) parejas.sinNoPariente++;
        else if (d <= radioPareja) parejas.noParienteEnPareja++;
        else if (d <= radioCortejo) parejas.noParienteEnCortejo++;
        else parejas.noParienteFueraCortejo++;
      }
      // Concentración del linaje: cuántos progenitores distintos tienen los vivos nacidos y cuánto acapara el primero.
      const hijosPor = new Map<string, number>();
      for (const p of vivos) for (const id of new Set(p.genome.parents)) hijosPor.set(id, (hijosPor.get(id) ?? 0) + 1);
      const nacidosVivos = vivos.filter(p => p.genome.generation > 0).length;
      const top = [...hijosPor.values()].sort((a, b) => b - a);
      const linaje = { nacidosVivos, progenitoresDistintos: hijosPor.size, hijosDelPrimero: top[0] ?? 0, hijosDelSegundo: top[1] ?? 0 };
      const media = (xs: number[]) => xs.length ? +(xs.reduce((a, b) => a + b, 0) / xs.length).toFixed(2) : null;
      const reparto = (k: Clase) => k.muestras ? {
        muestras: k.muestras,
        grupos: Object.fromEntries(Object.entries(k.grupos).map(([g, n]) => [g, +(n / k.muestras).toFixed(3)])),
        acciones: Object.fromEntries(Object.entries(k.acciones).sort((a, b) => b[1] - a[1]).map(([a, n]) => [a, +(n / k.muestras).toFixed(3)])),
        apetitoTejidoMedio: +(k.apetito / k.muestras).toFixed(3), hambreMedia: +(k.hambre / k.muestras).toFixed(3),
      } : null;
      const salida = {
        muestras, parejas, linaje, cruz: cruzDe([...Object.keys(mundo.chunks), ...archivados]), vivosPorGeneracion, nacidosVistosPorGeneracion: { ...nacidosPorGeneracion }, causasNoCria, gestantes,
        crias: { n: masaCrias.length, masaMediaKg: media(masaCrias), masaMediaPorEdadKg: Object.fromEntries(Object.entries(masaCriasPorEdad).map(([t, xs]) => [t, media(xs)])) },
        adultos: { n: masaAdultos.length, masaMediaKg: media(masaAdultos) },
        accionesCrias: reparto(crias), accionesAdultos: reparto(adultos),
        adultosSanos: { muestras: adultosSanos,
          fraccionApetitoTejidoLleno: adultosSanos ? +(adultosSanosApetitoLleno / adultosSanos).toFixed(3) : null,
          fraccionApetitoLlenoComiendo: adultosSanosApetitoLleno ? +(adultosSanosApetitoLlenoComiendo / adultosSanosApetitoLleno).toFixed(3) : null },
      };
      crias = clase(); adultos = clase(); muestras = 0; adultosSanos = 0; adultosSanosApetitoLleno = 0; adultosSanosApetitoLlenoComiendo = 0;
      return salida;
    },
  };
}
