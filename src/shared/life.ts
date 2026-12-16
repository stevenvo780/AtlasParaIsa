/**
 * Vistas compartidas de fauna, planos, estructuras e invenciones, más la cota de
 * población al validar una instantánea.
 */

/** Especie de fauna de la vista clásica (sin `v23.fauna`). */
export type AnimalSpecies = 'hare' | 'deer' | 'boar' | 'fish' | 'wolf' | 'fox';
/** Acción visible del animal en este fotograma. */
export type AnimalAction = 'roam' | 'graze' | 'drink' | 'rest' | 'hunt' | 'flee';
/** Genes continuos en [0, 1] que viajan con el animal. */
export interface AnimalGenes { speed: number; perception: number; metabolism: number; carnivory: number; waterEfficiency: number; camouflage: number; }
/** Morfología y temperamento heredables, todos en [0, 1]. */
export interface AnimalMorphology {
  /** Menor = más calmo junto a humanos (domesticación emergente); mayor = arisco. */
  caution: number;
  /** Volumen corporal: más carne y fibra, sprite más achaparrado y más lento. */
  size: number;
  /** Espesor del pelaje: se adapta al frío, da fibra al cuidar, sprite más lanudo. */
  coat: number;
  /** Cuernos, colmillos o astas: disuade depredadores y marca la silueta defensiva. */
  defense: number;
}
/** Animal en la vista: pose, estado interno, linaje y campos opcionales de leyes posteriores. */
export interface AnimalView {
  id: string; species: AnimalSpecies; x: number; y: number; action: AnimalAction; reason: string;
  hunger: number; thirst: number; energy: number; fatigue: number; health: number;
  generation: number; parents: string[]; genes: AnimalGenes; age: number;
  /** Reserva reproductiva acumulada para concebir. */
  reproReserve?: number;
  /** Morfología heredable; ausente en instantáneas anteriores a esa ley. */
  morphology?: AnimalMorphology;
  /** Habituación local junto a asentamientos no hostiles [0, 1]; ≥ 0,45 habilita el cuidado no letal y el rebaño calmo. */
  habituation?: number;
  /** Cuenta de cuidados no letales recibidos. */
  tends?: number;
  /** Cuerpo de átomos y conducta visible sin especies (`v23.fauna`). Ausentes sin la ley. */
  cuerpoVisto?: import('./vistas-v23.js').CuerpoVisible; v23?: import('./vistas-v23.js').FaunaVisible;
}
/** Conteos de natalidad, muertes y consumo de la fauna en la ventana de estadísticas. */
export interface AnimalDynamics { births: number; deaths: number; predations: number; humanHunts: number; waterConsumed: number; plantConsumed: number; }
/** Pieza de un plano o de una estructura. */
export type StructureComponent = 'frame' | 'roof' | 'cistern' | 'granary' | 'garden' | 'hearth';
/** Plano de estructura: componentes, linaje, coste y usos. */
export interface BlueprintView {
  id: string; name: string; components: StructureComponent[]; generation: number; parents: string[];
  inventorId: string | null; tick: number; uses: number; usefulness: number;
  cost: { wood: number; stone: number; work: number };
}
/** Estructura en el mapa: condición, almacén, sinergias y fase de obra. */
export interface StructureView {
  id: string; x: number; y: number; blueprintId: string; name: string; components: StructureComponent[];
  condition: number; water: number; food: number; uses: number; builtAt: number; builderId: string | null;
  /** Huella rectangular 1×1 o 2×2; `cells` describe el poliominó real. */
  footprint?: { width: 1 | 2; height: 1 | 2 };
  /** Celdas de tierra contiguas en el chunk ancla (poliominó de hasta 6 celdas: L, T, 3×1, 2×2, 3×2). */
  cells?: Array<{ x: number; y: number }>;
  /** Madera y piedra almacenadas (vista escalar, distinta de `storedCompounds`). */
  storedWood?: number;
  storedStone?: number;
  /** Lotes de compuestos conservados en este almacén o taller. */
  storedCompounds?: import('./chemistry.js').CompoundLot[];
  /** Perfil material de lo depositado o instalado (desgaste, sello, calor y tinte del mapa). */
  materialProfile?: import('./chemistry.js').StructureMaterialProfile;
  /** Sinergias locales vivas entre estructuras (muros, secado del hogar, riego, taller). */
  synergy?: import('./chemistry.js').StructureSynergyView;
  /** Obra en curso: materiales exigidos y depositados, trabajo y expansión opcional. */
  site?: { requiredWood: number; requiredStone: number; depositedWood: number; depositedStone: number; requiredWork: number; completedWork: number;
    /** El edificio viejo sigue en servicio; este delta pagado reserva la huella destino. */
    expansion?: { blueprintId: string; components: StructureComponent[]; footprint?: { width: 1 | 2; height: 1 | 2 }; cells?: Array<{ x: number; y: number }> } };
  /** Pérdidas de agua y comida de esta estructura en la ventana. */
  losses?: { water: number; food: number };
  /** Piezas de obra de esta estructura, como lotes con forma (`v23.obra`). Ausente sin la ley. */
  piezas?: import('./vistas-v23.js').LoteVisible[];
  /** Fase material explícita —terminada o en curso— y celdas aún pendientes de pieza. Ausente sin obra material. */
  faseObra?: { terminada: boolean; pendientes: Array<{ x: number; y: number }>; enRuinas?: true; reparando?: { x: number; y: number };
    /** Cobertura portante y abrigo efectivo, ambos en [0,1]. Ausentes si el fotograma no los guardó. */
    cobertura?: number; cobijo?: number };
  /** Bienes fijos instalados: salen del libro portable y conservan composición. */
  installed?: Array<{ id: string; recipeId: string | null; mass: number; containment: number; insulation: number;
    cohesion: number; binding: number; condition: number;
    /** Los bienes fijos salen del libro portable por su egreso de patrimonio.
     * Conservan la composición exacta, también tras morir quien los instaló. */
    composition?: import('./technology.js').Composition }>;
}
/** Conteos de invención, reparación y almacén de las estructuras. */
export interface InventionDynamics { attempts: number; accepted: number; repairs: number; waterCollected: number; foodStored: number; foodTaken: number; ruins?: number; }

/**
 * Cota anticorrupción para `people.length` al validar una instantánea (ruling R17).
 * La disponibilidad de comida y agua condiciona el crecimiento de la población.
 */
export const POPULATION_HARD_LIMIT = 1_000_000;
