/**
 * Genoma diploide de ocho loci: parámetros del modelo, no rasgos biológicos humanos.
 * Cubre fundadores, expresión, herencia con mutación y la comprobación del genoma.
 */
import type { GenomeView, PersonView } from '../shared/types.js';

/** Genoma de simulación: el vector de alelos más generación, progenitores y mutaciones. */
export interface Genome extends GenomeView { alleles: number[]; }
/** Loci diploides del genoma: los cinco rasgos de carácter, el ritmo de aprendizaje, la cooperación y la escucha. */
export const GENE_COUNT = 8;
/** Alelos del genoma (dos por locus). */
export const ALLELE_COUNT = GENE_COUNT * 2;
/** Locus de la escucha: la disposición a hacer caso de un mensaje (alelos 14 y 15). */
export const ESCUCHA_LOCUS = 7;
const clamp = (n: number) => Math.max(0, Math.min(1, n));
/** Como `clamp`, pero el excedente fuera de [0,1] decae de forma continua hacia el borde en vez
 * de pegarse exactamente a él. Con el clamp duro, dos alelos que se salen de rango por distinto
 * margen pueden caer ambos en el mismo 0 o 1 y colapsar a 0 la heterocigosis de ese locus aunque
 * su ruido gaussiano difiera. `EXCESS_SOFTENING` (0.02) fija la escala: coincide con `clamp` en
 * el borde exacto (continuidad en n=0 y n=1) y, si el excedente es grande, se acerca a 0 o 1 sin
 * tocarlos, así que dos excedentes distintos siguen siendo alelos distintos. El cambio cabe en
 * `EXCESS_SOFTENING`, así que no se recalibra el factor de `sd` ni los umbrales de heterocigosis. */
const EXCESS_SOFTENING = 0.02;
function softClamp(n: number): number {
  if (n < 0) { const excess = -n; return EXCESS_SOFTENING * excess / (1 + excess); }
  if (n > 1) { const excess = n - 1; return 1 - EXCESS_SOFTENING * excess / (1 + excess); }
  return n;
}
/** Generador determinista (LCG) salado por `seed` y `salt`. La misma entrada repite la sucesión. */
export function localRandom(seed: number, salt: string): () => number {
  let state = seed >>> 0;
  for (const c of salt) state = Math.imul(state ^ c.charCodeAt(0), 16777619) >>> 0;
  return () => { state = (Math.imul(state, 1664525) + 1013904223) >>> 0; return state / 4294967296; };
}
/** Probabilidad de mutar cada alelo heredado cuando el llamador no pasa otra tasa. */
export const DEFAULT_MUTATION_RATE = 0.08;

function gaussian(random: () => number): number {
  const u1 = 1 - random(); // (0,1], evita log(0) = -Infinity
  const u2 = random();
  return Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2);
}

/** Eight diploid design loci. They encode model parameters, not human biological traits. */
export function founderGenome(seed: number, id: string, traits: NonNullable<PersonView['traits']>, varianza = 0): Genome {
  const random = localRandom(seed, `genome:${id}`);
  const phenotype = [traits.curiosity, traits.sociability, traits.industriousness, traits.care, traits.resilience, 0.5, 0.2 + random() * 0.65];
  // Factor 1.5 compensa la pérdida de varianza empírica al truncar cerca de [0,1].
  // Sigue siendo un ajuste empírico, no una fórmula cerrada. Aquí el recorte es softClamp.
  const sd = Math.sqrt(varianza) * 1.5;
  const displaced = (value: number) => varianza === 0 ? value : softClamp(value + gaussian(random) * sd);
  // La escucha sale de su propia tirada: los siete loci anteriores conservan sus alelos de siempre.
  phenotype.push(0.2 + localRandom(seed, `escucha:${id}`)() * 0.6);
  const alleles = phenotype.flatMap(value => [displaced(value), displaced(value)]);
  return { alleles, generation: 0, parents: [], mutations: 0,
    learningRate: 0.04 + ((alleles[10]! + alleles[11]!) / 2) * 0.16, cooperation: (alleles[12]! + alleles[13]!) / 2 };
}
/** Los cinco rasgos de carácter: media de los dos alelos de cada uno de sus loci. */
export function expressGenome(genome: Genome): NonNullable<PersonView['traits']> {
  const values = Array.from({ length: GENE_COUNT }, (_, index) => (genome.alleles[index * 2]! + genome.alleles[index * 2 + 1]!) / 2);
  return { curiosity: values[0]!, sociability: values[1]!, industriousness: values[2]!, care: values[3]!, resilience: values[4]! };
}
/** Disposición heredable a hacer caso de un mensaje, en [0, 1]: la media de los dos alelos del locus de escucha. Se deriva
 * del genoma cada vez (no hay copia que desincronizar) y vale también para S e I, cuyos cinco rasgos están escritos a mano. */
export function escuchaDe(genome: { readonly alleles: readonly number[] }): number {
  return (genome.alleles[ESCUCHA_LOCUS * 2]! + genome.alleles[ESCUCHA_LOCUS * 2 + 1]!) / 2;
}
/** Un alelo de cada progenitor por locus, con mutación acotada a [0, 1]. Exige dos progenitores distintos. */
export function inheritGenome(seed: number, childId: string, parents: { id: string; genome: Genome }[], mutationRate = DEFAULT_MUTATION_RATE): Genome {
  if (parents.length !== 2 || parents[0]!.id === parents[1]!.id || !Number.isFinite(mutationRate) || mutationRate < 0 || mutationRate > 1) throw new Error('Herencia requiere dos progenitores distintos y una tasa válida.');
  const random = localRandom(seed, `inherit:${childId}`), alleles: number[] = [];
  let mutations = 0;
  for (let gene = 0; gene < GENE_COUNT; gene++) for (const parent of parents) {
    let value = parent.genome.alleles[gene * 2 + Math.floor(random() * 2)]!;
    if (random() < mutationRate) { value = clamp(value + (random() - 0.5) * 0.16); mutations++; }
    alleles.push(value);
  }
  return { alleles, generation: Math.max(...parents.map(p => p.genome.generation)) + 1, parents: parents.map(p => p.id), mutations,
    learningRate: 0.04 + ((alleles[10]! + alleles[11]!) / 2) * 0.16, cooperation: (alleles[12]! + alleles[13]!) / 2 };
}
/** Exige alelos en [0, 1], genealogía coherente y rangos de aprendizaje y cooperación. Un genoma de siete genes no migra. */
export function assertGenome(genome: unknown): asserts genome is Genome {
  const g = genome as Genome;
  // Un mundo de la V22 o anterior tiene siete genes (14 alelos). La V23 no migra: se publica en un mundo nuevo.
  if (g && Array.isArray(g.alleles) && g.alleles.length === (GENE_COUNT - 1) * 2) throw new Error(`Genoma de ${GENE_COUNT - 1} genes (mundo anterior a la V23): esta versión usa ${GENE_COUNT} genes (falta «escucha») y no migra mundos viejos; empieza un mundo nuevo.`);
  if (!g || !Array.isArray(g.alleles) || g.alleles.length !== ALLELE_COUNT || !g.alleles.every(n => typeof n === 'number' && Number.isFinite(n) && n >= 0 && n <= 1) || !Number.isSafeInteger(g.generation) || g.generation < 0 || !Array.isArray(g.parents) || ![0, 2].includes(g.parents.length) || !g.parents.every(id => typeof id === 'string' && id.length < 50) || !Number.isInteger(g.mutations) || g.mutations < 0 || g.mutations > ALLELE_COUNT || !Number.isFinite(g.learningRate) || g.learningRate < 0.04 || g.learningRate > 0.2 || !Number.isFinite(g.cooperation) || g.cooperation < 0 || g.cooperation > 1) throw new Error('Genoma de simulación inválido.');
  if ((g.generation === 0) !== (g.parents.length === 0) || new Set(g.parents).size !== g.parents.length || g.parents.some(id => !id)) throw new Error('Genealogía de simulación inválida.');
}
