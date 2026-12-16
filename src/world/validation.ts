/**
 * Comprueba fauna, ecosistema, planos y estructuras antes de aceptar un mundo o una región dormida.
 * Las instantáneas viejas siguen válidas sin campos nuevos; la masa de las piezas no se sustituye por un coste inventado.
 */
import { INTERRUPTORES_APAGADOS } from '../shared/interruptores.js';
import type { Tile } from '../shared/types.js';
import type { World } from './index.js';
import type { Chunk } from './terrain.js';
import { assertAnimals } from './animals.js';
import { ELEMENTS } from '../shared/chemistry.js';
import type { BlueprintView, StructureView } from '../shared/life.js';
import { firmaPlanoObra, validBlueprint, blueprintCost, blueprintAffordances, blueprintSignature, blueprintCap, materialCapacity, structureFootprintCells, polyominoCost } from './inventions.js';
import { chunkKey } from './terrain.js';
import { LEGACY_WORLD_LIMITS, limitsOf, paramsOf } from './params.js';
/** Rasgos animales opcionales. Una instantánea antigua sigue siendo válida si no los trae. */
export function assertAnimalTraits(animal: { morphology?: unknown; habituation?: unknown; tends?: unknown; lastTended?: unknown; lastHunted?: unknown }, tick: number): void {
  const unit = (n: unknown): boolean => typeof n === 'number' && Number.isFinite(n) && n >= 0 && n <= 1;
  const fail = (): never => { throw new Error('Rasgos animales V23 inválidos.'); };
  if (animal.morphology !== undefined) {
    const m = animal.morphology;
    if (!m || typeof m !== 'object' || Array.isArray(m) || Object.keys(m).length !== 4) fail();
    for (const k of ['caution', 'size', 'coat', 'defense']) if (!unit((m as Record<string, unknown>)[k])) fail();
  }
  if (animal.habituation !== undefined && !unit(animal.habituation)) fail();
  if (animal.tends !== undefined && !(typeof animal.tends === 'number' && Number.isSafeInteger(animal.tends) && animal.tends >= 0)) fail();
  for (const t of [animal.lastTended, animal.lastHunted]) if (t !== undefined
    && !(typeof t === 'number' && Number.isSafeInteger(t) && t >= 0 && t <= tick)) fail();
}
/** Rasgos de ecosistema en [0, 1] o enteros admitidos. Con `required`, exige los campos. */
export function assertEcosystemTile(tile: Tile, required = true): void {
  const fail = (): never => { throw new Error('Elemento del ecosistema inválido.'); };
  if (tile.paved !== undefined && (typeof tile.paved !== 'number' || !Number.isFinite(tile.paved) || tile.paved < 0 || tile.paved > 1)) fail();
  if ((required || tile.feature !== undefined) && !['tree','pine','palm','cactus','reeds','berries','flowers','rock','clay','stump','spring','pool','none'].includes(String(tile.feature))) fail();
  if ((required || tile.variety !== undefined) && (!Number.isInteger(tile.variety) || tile.variety! < 0 || tile.variety! > 3)) fail();
  for (const key of ['growth','fertility','cultivation','traffic','drinkingWater','life'] as const) {
    const value = tile[key];
    if ((required || value !== undefined) && (typeof value !== 'number' || !Number.isFinite(value) || value < 0 || value > 1)) fail();
  }
  if ((required || tile.fauna !== undefined) && (!Number.isSafeInteger(tile.fauna) || tile.fauna! < 0)) fail();
  if (tile.species !== undefined && !['hare','deer','boar','fish','wolf','fox'].includes(tile.species)) fail();
  if ((tile.fauna ?? 0) > 0 && tile.species === undefined) fail();
}
const object = (v: unknown): v is Record<string,unknown> => !!v && typeof v==='object' && !Array.isArray(v);
const number = (v: unknown,max=1): v is number => typeof v==='number' && Number.isFinite(v) && v>=0 && v<=max;
const integer = (v: unknown,max=Number.MAX_SAFE_INTEGER): v is number => number(v,max) && Number.isSafeInteger(v);
const string = (v: unknown,max=200): v is string => typeof v==='string' && v.length>0 && v.length<=max;
const coordinate = (v: unknown): v is number => typeof v==='number'&&Number.isSafeInteger(v)&&v>=-10_000_000&&v<10_000_000;
const fail = (detalle: string): never => { throw new Error(`Estado de vida o estructuras inválido. ${detalle}`); };
/** Un plano de obra material (`planoMaterial`) no tiene coste escalar (madera, piedra y trabajo valen 0):
 * su coste es la masa de las piezas. Se valida la forma, no un coste escalar. */
const lote = (v: unknown): v is number => typeof v==='number'&&Number.isSafeInteger(v)&&v>=-1;
function planoObraValido(v: unknown): boolean {
  return object(v)&&integer(v.area)&&v.area>=1&&typeof v.compacto==='boolean'&&typeof v.forma==='number'&&Number.isSafeInteger(v.forma)
    &&Object.keys(v).every(k=>['area','compacto','forma'].includes(k));
}
function obraMaterialValida(v: unknown): boolean {
  if(!object(v)||!Array.isArray(v.piezas)||!lote(v.agua)||!lote(v.comida)||typeof v.terminada!=='boolean')return false;
  if((v.enRuinas!==undefined&&(v.enRuinas!==true||!v.terminada))||(v.ampliando!==undefined&&(v.ampliando!==true||!v.terminada||v.enRuinas))
    ||(v.usosPendientes!==undefined&&!integer(v.usosPendientes,1e12)))return false;
  const pieza=(p: unknown): p is Record<string,unknown> => object(p)&&coordinate(p.x)&&coordinate(p.y)&&lote(p.lote)&&p.lote>=0;
  if(!v.piezas.every(pieza))return false;
  if(v.pendiente===null)return true;
  const q=v.pendiente;
  return pieza(q)&&number(q.trabajoJ,Number.MAX_VALUE)&&(q.proceso===null||object(q.proceso));
}
const componentesMaterialesValidos = (v: unknown): boolean => Array.isArray(v) && v.every(c => string(c, 100));
/** Plano de obra: forma, autoría y coste. El material no tiene coste escalar; el clásico debe coincidir con el calculado. */
export function assertBlueprint(value: unknown,tick: number,maxGeneration=64,modular=false): asserts value is BlueprintView {
  if(object(value)&&value.planoMaterial!==undefined){
    if(!planoObraValido(value.planoMaterial)||!string(value.id,100)||!string(value.name,200)||!componentesMaterialesValidos(value.components)||!integer(value.generation)
      ||!Array.isArray(value.parents)||value.parents.length>2||!value.parents.every(p=>string(p,100))||!(value.inventorId===null||string(value.inventorId,50))
      ||!integer(value.tick,tick)||!integer(value.uses)||!number(value.usefulness)||!object(value.cost)||value.cost.wood!==0||value.cost.stone!==0||value.cost.work!==0)fail('Datos, autoría o coste del plano material.');
    return;
  }
  if(!object(value)||!string(value.id,100)||!string(value.name,200)||!validBlueprint(value.components,modular)||!integer(value.generation,maxGeneration)||!Array.isArray(value.parents)||value.parents.length>2||!value.parents.every(p=>string(p,100))||!(value.inventorId===null||string(value.inventorId,50))||!integer(value.tick,tick)||!integer(value.uses)||!number(value.usefulness)||!object(value.cost)||!integer(value.cost.wood,modular?Number.MAX_SAFE_INTEGER:12)||!integer(value.cost.stone,modular?Number.MAX_SAFE_INTEGER:8)||!integer(value.cost.work,modular?Number.MAX_SAFE_INTEGER:600)||value.cost.work<1)fail('Datos, autoría o coste del plano de construcción.');
  const b=value as unknown as BlueprintView, cost=blueprintCost(b.components,modular);
  if(b.cost.wood!==cost.wood||b.cost.stone!==cost.stone||b.cost.work!==cost.work)fail('Coste del plano distinto del calculado.');
}
/** Estructuras: identidad, huella conexa, capacidad y terreno compatible. */
export function assertStructures(value: unknown,tick: number,tiles: Tile[],maxTiles=LEGACY_WORLD_LIMITS.teselasActivas,obraActiva=false): asserts value is StructureView[] {
  // La política de obra limita el trabajo nuevo; no descarta refugios viejos válidos
  // cuando varias regiones archivadas vuelven a estar residentes a la vez.
  if(!Array.isArray(value)||(!obraActiva&&value.length>Math.min(maxTiles,tiles.length)))fail('Cantidad de estructuras fuera de rango.');
  const positions=new Map(tiles.map(t=>[`${t.x},${t.y}`,t])),ids=new Set<string>(),occupied=new Set<string>();
  for(const s of value as StructureView[]) {
    const obra=(s as (StructureView&{obraMaterial?:unknown}) | null)?.obraMaterial;
    if(!object(s)||!string(s.id,100)||ids.has(s.id)||!coordinate(s.x)||!coordinate(s.y)||!string(s.blueprintId,100)||!string(s.name,200)||!(obra===undefined?validBlueprint(s.components,true):componentesMaterialesValidos(s.components))||!number(s.condition)||!number(s.water,Number.MAX_SAFE_INTEGER)||!number(s.food,Number.MAX_SAFE_INTEGER)||!integer(s.uses)||!integer(s.builtAt,tick)||!(s.builderId===null||string(s.builderId,50)))fail('Identidad, posición o estado general de una estructura.');
    if(obra!==undefined&&(!obraMaterialValida(obra)||s.cells===undefined||s.footprint!==undefined||s.site!==undefined))fail('Estado material o huella de una estructura.');
    const capacity=blueprintAffordances(s.components);
    if(s.losses!==undefined&&(!object(s.losses)||Object.keys(s.losses).length!==2||!number(s.losses.water,Number.MAX_SAFE_INTEGER)||!number(s.losses.food,Number.MAX_SAFE_INTEGER)))fail('Pérdidas de agua o comida de una estructura.');
    if(s.installed!==undefined){
      if(!Array.isArray(s.installed)||s.installed.length>4)fail('Cantidad de piezas instaladas fuera de rango.');
      const installedIds=new Set<string>();let containment=0;
      for(const i of s.installed){
        if(!object(i)||!string(i.id,100)||installedIds.has(i.id)||!(i.recipeId===null||string(i.recipeId,100))||!integer(i.mass)||i.mass<1||![i.containment,i.insulation,i.cohesion,i.binding,i.condition].every(v=>number(v)))fail('Identidad, masa o propiedades de una pieza instalada.');
        if(i.composition!==undefined&&(!object(i.composition)||Object.keys(i.composition).length!==3||!integer(i.composition.wood)||!integer(i.composition.stone)||!integer(i.composition.water)||i.mass!==i.composition.wood+i.composition.stone+i.composition.water))fail('Composición distinta de la masa de una pieza instalada.');
        installedIds.add(i.id);containment+=i.containment*i.condition*i.mass/1000;
      }
      capacity.waterCapacity*=1+containment;capacity.foodCapacity*=1+containment;
    }
    if(obra===undefined&&(s.water>capacity.waterCapacity||s.food>capacity.foodCapacity))fail('Agua o comida por encima de la capacidad de una estructura.');
    if(s.synergy!==undefined){
      const v=s.synergy;
      if(!object(v)||!integer(v.sharedEdges,24)||typeof v.heated!=='boolean'||typeof v.irrigated!=='boolean'
        ||!number(v.workshopBonus,0.30)||(v.kilnTier!==undefined&&![0,1,2].includes(v.kilnTier))
        ||Object.keys(v).some(k=>!['sharedEdges','heated','irrigated','workshopBonus','kilnTier'].includes(k)))fail('Sinergia de una estructura fuera de rango.');
    }
    if(s.materialProfile!==undefined){
      const p=s.materialProfile;
      if(!object(p)||Object.keys(p).length!==4||![p.strength,p.insulation,p.seal].every(v=>number(v))
        ||typeof p.tint!=='string'||!/^#[0-9a-f]{6}$/i.test(p.tint))fail('Perfil material de una estructura.');
    }
    if(s.storedCompounds!==undefined){
      if(!Array.isArray(s.storedCompounds))fail('Colección de compuestos almacenados.');
      const lots=new Set<string>();
      for(const lot of s.storedCompounds){
        if(!object(lot)||!string(lot.id,100)||lots.has(lot.id)||!string(lot.formulaId,100)||!number(lot.mass,Number.MAX_VALUE)
          ||!object(lot.composition)||Object.keys(lot.composition).length!==6||!ELEMENTS.every(e=>number(lot.composition[e],Number.MAX_VALUE))
          ||!['raw','ground','washed','fired','smelted','vitrified'].includes(lot.phase)||!object(lot.properties)
          ||!['hardness','toughness','seal','insulation','fuelPower'].every(k=>number((lot.properties as unknown as Record<string,unknown>)[k]))
          ||typeof lot.properties.colorHex!=='string'||!/^#[0-9a-f]{6}$/i.test(lot.properties.colorHex))fail('Identidad, composición o propiedades de un compuesto almacenado.');
        lots.add(lot.id);
      }
    }
    const checkFootprint=(components:StructureView['components'],footprint:StructureView['footprint'],cells?:StructureView['cells'])=>{
      const frames=components.filter(c=>c==='frame').length;
      if(footprint!==undefined&&(!object(footprint)||Object.keys(footprint).length!==2||![1,2].includes(footprint.width)||![1,2].includes(footprint.height)))fail('Dimensiones de la huella de una estructura.');
      if(cells!==undefined){
        if(!Array.isArray(cells)||cells.length<1||(obra===undefined&&cells.length>6))fail('Cantidad de celdas en la huella de una estructura.');
        const keys=new Set<string>();
        for(const c of cells){
          if(!object(c)||Object.keys(c).length!==2||!coordinate(c.x)||!coordinate(c.y)||chunkKey(c.x,c.y)!==chunkKey(s.x,s.y)||keys.has(`${c.x},${c.y}`))fail('Celda inválida, repetida o fuera de la región de anclaje.');
          keys.add(`${c.x},${c.y}`);
        }
        if(!keys.has(`${s.x},${s.y}`))fail('Falta el ancla en la huella de una estructura.');
        const reached=new Set([`${s.x},${s.y}`]),queue=[{x:s.x,y:s.y}];
        for(const c of queue)for(const [dx,dy] of [[1,0],[-1,0],[0,1],[0,-1]]){
          const p={x:c.x+dx!,y:c.y+dy!},key=`${p.x},${p.y}`;
          if(keys.has(key)&&!reached.has(key)){reached.add(key);queue.push(p);}
        }
        if(reached.size!==keys.size)fail('Celdas desconectadas en la huella de una estructura.');
        if(footprint){
          const w=Math.max(...cells.map(c=>c.x))-Math.min(...cells.map(c=>c.x))+1;
          const h=Math.max(...cells.map(c=>c.y))-Math.min(...cells.map(c=>c.y))+1;
          if(w!==footprint.width||h!==footprint.height)fail('La huella y sus dimensiones no coinciden.');
        }
        return;
      }
      const width=footprint?.width??1,height=footprint?.height??1;
      if(frames<=2?width!==1||height!==1:frames<=4?width*height!==2:width!==2||height!==2)fail('La huella y el número de marcos no coinciden.');
    };
    checkFootprint(s.components,s.footprint,s.cells);
    const materials=materialCapacity(s);
    if((s.storedWood!==undefined&&!integer(s.storedWood,materials.wood))||(s.storedStone!==undefined&&!integer(s.storedStone,materials.stone)))fail('Material por encima de la capacidad de una estructura.');
    const completedCells=structureFootprintCells({...s,site:undefined});
    let expansion=false;
    if(s.site!==undefined){
      const site=s.site;let cost=s.cells?.length?polyominoCost(s.components,s.cells.length):blueprintCost(s.components,true);
      if(!object(site))fail('Estado de una obra en curso.');
      if(site.expansion!==undefined){
        const target=site.expansion;
        if(!object(target)||!string(target.blueprintId,100)||target.blueprintId===s.blueprintId||!validBlueprint(target.components,true)
          ||Object.keys(target).some(k=>!['blueprintId','components','footprint','cells'].includes(k)))fail('Plano objetivo de una ampliación.');
        checkFootprint(target.components,target.footprint,target.cells);
        for(const c of ['frame','roof','cistern','granary','garden','hearth'] as const){
          const old=s.components.filter(v=>v===c).length,next=target.components.filter(v=>v===c).length;
          if(next<old||(c==='frame'&&next===old))fail('Una ampliación no conserva los componentes o no incorpora marcos.');
        }
        const targetCost=target.cells?.length?polyominoCost(target.components,target.cells.length):blueprintCost(target.components,true);
        cost={wood:targetCost.wood-cost.wood,stone:targetCost.stone-cost.stone,work:targetCost.work-cost.work};
        const reserved=structureFootprintCells(s);
        if(!completedCells.every(c=>reserved.some(r=>c.x===r.x&&c.y===r.y)))fail('Una ampliación no conserva las celdas terminadas.');
        expansion=true;
      }
      if(Object.keys(site).length!==(expansion?7:6)||site.requiredWood!==cost.wood||site.requiredStone!==cost.stone||site.requiredWork!==cost.work
        ||!integer(site.depositedWood,site.requiredWood)||!integer(site.depositedStone,site.requiredStone)||!number(site.completedWork,site.requiredWork)
        ||(!expansion&&(s.condition!==0||s.water!==0||s.food!==0||s.uses!==0||(s.storedWood??0)!==0||(s.storedStone??0)!==0))
        ||(site.depositedWood===site.requiredWood&&site.depositedStone===site.requiredStone&&site.completedWork===site.requiredWork))fail('Coste o progreso de una obra en curso.');
    }
    for(const cell of structureFootprintCells(s)){
      const position=`${cell.x},${cell.y}`,tile=positions.get(position);
      const finished=!s.site||(expansion&&completedCells.some(c=>c.x===cell.x&&c.y===cell.y));
      if(!coordinate(cell.x)||!coordinate(cell.y)||!tile||occupied.has(position)
        ||(obra===undefined&&finished?tile.terrain!=='shelter':['water','shelter'].includes(tile.terrain)))fail('Una celda de obra falta, se solapa o tiene terreno incompatible.');
      occupied.add(position);
    }
    ids.add(s.id);
  }
}
/** Fauna y estructuras de una región dormida, si el chunk declara vida versión 4. */
export function assertChunkLife(chunk: Chunk,tick: number,obraActiva=false,faunaActiva=false): void {
  if(chunk.lifeVersion!==undefined&&chunk.lifeVersion!==4)fail('Versión de vida de una región dormida.');
  if(chunk.lifeVersion===4&&(chunk.animals===undefined||chunk.structures===undefined))fail('Falta fauna o estructuras en una región dormida.');
  if(chunk.animals!==undefined){assertAnimals(chunk.animals,tick,chunk.tiles,undefined,faunaActiva);assertFaunaStock(chunk.tiles,chunk.animals);}
  if(chunk.structures!==undefined)assertStructures(chunk.structures,tick,chunk.tiles,undefined,obraActiva);
}
/** Geometría, terreno y lugares de una región dormida de 16×16. */
export function assertDormantTerrain(chunk:Chunk,tick:number,ecosystemRequired:boolean,v23: Pick<typeof INTERRUPTORES_APAGADOS, 'obra' | 'materia'>=INTERRUPTORES_APAGADOS):void {
  if(!object(chunk)||!integer(chunk.lastTick,tick)||!Number.isSafeInteger(chunk.cx)||!Number.isSafeInteger(chunk.cy)||!coordinate(chunk.cx*16)||!coordinate(chunk.cy*16)||chunk.key!==`${chunk.cx},${chunk.cy}`||typeof chunk.discovered!=='boolean'||!Array.isArray(chunk.tiles)||chunk.tiles.length!==256||!Array.isArray(chunk.places)||(!v23.obra&&chunk.places.length>256))fail('Datos o dimensiones de una región dormida.');
  for(const [i,t] of chunk.tiles.entries()){
    if(!object(t)||t.x!==chunk.cx*16+i%16||t.y!==chunk.cy*16+Math.floor(i/16)||!['water','soil','meadow','shelter'].includes(t.terrain)||!number(t.food)||!number(t.vegetation)||!number(t.moisture)||(t.wood!==undefined&&!number(t.wood,v23.materia?Infinity:12))||(t.stone!==undefined&&!number(t.stone,v23.materia?Infinity:8))||(t.elevation!==undefined&&!number(t.elevation)))fail('Terreno de una región dormida.');
    assertEcosystemTile(t,ecosystemRequired);
  }
  const ids=new Set<string>();
  for(const p of chunk.places){
    if(!object(p)||!string(p.id,100)||!string(p.name,200)||typeof p.description!=='string'||p.description.length>2000||!coordinate(p.x)||!coordinate(p.y)||Math.floor(p.x/16)!==chunk.cx||Math.floor(p.y/16)!==chunk.cy||!integer(p.gatherings,1e6)||ids.has(p.id))fail('Identidad o ubicación de un lugar en una región dormida.');
    ids.add(p.id);
  }
}
function assertFaunaStock(tiles:Tile[],animals:World['animals']):void {
  const counts=new Map<string,number>();for(const a of animals){const key=`${a.x},${a.y}`;counts.set(key,(counts.get(key)??0)+1);}
  for(const tile of tiles)if((tile.fauna??0)!==(counts.get(`${tile.x},${tile.y}`)??0))fail('La fauna individual y el recuento por tesela no coinciden.');
}
/** Cierra el estado de vida: contadores, planos, autoría, dinámicas y uids únicos de organismos. */
export function assertLifeState(world: World): void {
  const limits=limitsOf(world,world.version);
  const {obra:obraActiva,fauna:faunaActiva}=paramsOf(world).v23;
  assertAnimals(world.animals,world.tick,world.tiles,faunaActiva?undefined:limits.fauna,faunaActiva);
  assertFaunaStock(world.tiles,world.animals);
  assertStructures(world.structures,world.tick,world.tiles,limits.teselasActivas,obraActiva);
  const maxBlueprints=blueprintCap(world);
  if(!integer(world.animalCounter)||!integer(world.blueprintCounter)||!integer(world.structureCounter)||!Array.isArray(world.blueprints)||world.blueprints.length<1||world.blueprints.length>maxBlueprints)fail('Contadores o cantidad de planos.');
  const ids=new Set<string>(),signatures=new Set<string>();
  for(const blueprint of world.blueprints) {assertBlueprint(blueprint,world.tick,maxBlueprints,paramsOf(world).construccion.modular);const signature=(blueprint as BlueprintView&{planoMaterial?:unknown}).planoMaterial!==undefined?`obra:${firmaPlanoObra(blueprint)}`:blueprintSignature(blueprint.components);if(ids.has(blueprint.id)||signatures.has(signature))fail('Identidad o firma de plano repetida.');ids.add(blueprint.id);signatures.add(signature);}
  if(!ids.has('blueprint-base'))fail('Falta el plano inicial.');
  for(const blueprint of world.blueprints) {
    if(blueprint.parents.some(id=>id===blueprint.id||!ids.has(id))||new Set(blueprint.parents).size!==blueprint.parents.length)fail('Un plano se refiere a antecesores ausentes o repetidos.');
    if(blueprint.id==='blueprint-base'){if(blueprint.generation!==0||blueprint.parents.length||blueprint.components.join(',')!=='frame,roof'||blueprint.inventorId!==null||blueprint.tick!==0)fail('El plano inicial tiene atributos derivados.');}
    else {
      const material = 'planoMaterial' in blueprint && blueprint.planoMaterial !== undefined;
      const serial = (material ? /^blueprint-obra-(0|[1-9]\d*)$/ : /^blueprint-([1-9]\d*)$/).exec(blueprint.id);
      if(!serial||!integer(Number(serial[1]),world.blueprintCounter))fail('Serie del identificador de plano fuera de rango.');
      const parents=blueprint.parents.map(id=>world.blueprints.find(b=>b.id===id)!);
      if(!parents.length||blueprint.generation!==Math.max(...parents.map(b=>b.generation))+1||parents.some(b=>b.tick>blueprint.tick)||!(world.people.some(p=>p.id===blueprint.inventorId)||(world.version>=5&&world.legacy?.some(p=>p.id===blueprint.inventorId&&p.diedAt>=blueprint.tick))))fail('Generación, orden temporal o autoría de un plano derivado.');
    }
  }
  for(const s of world.structures) if(!ids.has(s.blueprintId)||(!('obraMaterial' in s)&&blueprintSignature(s.components)!==blueprintSignature(world.blueprints.find(b=>b.id===s.blueprintId)!.components)))fail('Plano ausente o incompatible con una estructura activa.');
  for(const s of [...world.structures,...world.retiredChunks.flatMap(c=>c.structures??[])]){
    const target=s.site?.expansion;
    if(target&&(!ids.has(target.blueprintId)||blueprintSignature(target.components)!==blueprintSignature(world.blueprints.find(b=>b.id===target.blueprintId)!.components)))fail('Plano ausente o incompatible con una ampliación.');
  }
  for(const [record,keys] of [[world.animalDynamics,['births','deaths','predations','humanHunts','waterConsumed','plantConsumed']],[world.inventionDynamics,['attempts','accepted','repairs','waterCollected','foodStored','foodTaken']]] as const) {
    const ruinas=record===world.inventionDynamics&&record.ruins!==undefined;
    if(!object(record)||Object.keys(record).length!==keys.length+Number(ruinas)||keys.some(key=>!number((record as Record<string,unknown>)[key],1e12)))fail('Datos de dinámica de fauna u obras fuera de rango.');
  }
  if(world.inventionDynamics.ruins!==undefined&&!integer(world.inventionDynamics.ruins,1e12))fail('Recuento de ruinas fuera de rango.');
  if(world.inventionDynamics.accepted>world.inventionDynamics.attempts||world.animalDynamics.predations+world.animalDynamics.humanHunts>world.animalDynamics.deaths)fail('Aceptaciones de obras o mortalidad de fauna incongruentes.');
  for(const n of [world.animalDynamics.births,world.animalDynamics.deaths,world.animalDynamics.predations,world.animalDynamics.humanHunts,world.inventionDynamics.attempts,world.inventionDynamics.accepted,world.inventionDynamics.repairs])if(!integer(n,1e12))fail('Recuentos de fauna u obras no enteros.');
  for(const person of world.people) {
    if(person.blueprintId!==undefined&&person.blueprintId!==null&&!ids.has(person.blueprintId))fail('Plano de un habitante ausente.');
    if(person.lastInvention!==undefined&&(!Number.isSafeInteger(person.lastInvention)||person.lastInvention< -2400||person.lastInvention>world.tick))fail('Fecha de última invención de un habitante.');
    if(person.home!==undefined&&(!object(person.home)||!coordinate(person.home.x)||!coordinate(person.home.y)||!number(person.home.quality)||!integer(person.home.observedAt,world.tick)))fail('Memoria de cobijo de un habitante.');
    if(person.waterMemory!==undefined&&(!object(person.waterMemory)||Object.keys(person.waterMemory).length!==2||!coordinate(person.waterMemory.x)||!coordinate(person.waterMemory.y)))fail('Memoria de agua de un habitante.');
    if(person.conflictMemory!==undefined&&(!object(person.conflictMemory)||Object.keys(person.conflictMemory).length!==3||!coordinate(person.conflictMemory.x)||!coordinate(person.conflictMemory.y)||!integer(person.conflictMemory.tick,world.tick)))fail('Memoria de conflicto de un habitante.');
    if(person.agreement!==undefined){const a=person.agreement as unknown as Record<string,unknown>;if(world.version<13||!object(a)||Object.keys(a).length!==6||typeof a.partner!=='string'||a.partner.length>100||!coordinate(a.x)||!coordinate(a.y)||!integer(a.tick,world.tick)||!['hunger','thirst'].includes(String(a.metric))||!number(a.level,1))fail('Acuerdo de un habitante.');}
    if(person.partnerMemory!==undefined&&(!object(person.partnerMemory)||Object.keys(person.partnerMemory).length!==3||!coordinate(person.partnerMemory.x)||!coordinate(person.partnerMemory.y)||!integer(person.partnerMemory.tick,world.tick)))fail('Memoria de compañero de un habitante.');
  }
  const animalIds=new Set(world.animals.map(a=>a.id)),structureIds=new Set(world.structures.map(s=>s.id));
  for(const chunk of world.retiredChunks) {
    assertChunkLife(chunk,world.tick,obraActiva,faunaActiva);
    for(const animal of chunk.animals??[]){if(animalIds.has(animal.id))fail('Identidad de animal repetida al validar una región dormida.');animalIds.add(animal.id);}
    for(const structure of chunk.structures??[]){if(structureIds.has(structure.id)||!ids.has(structure.blueprintId))fail('Identidad de estructura repetida o plano ausente en una región dormida.');structureIds.add(structure.id);}
  }
  for(const structure of [...world.structures,...world.retiredChunks.flatMap(c=>c.structures??[])]) {
    const serial=/^structure-([1-9]\d*)$/.exec(structure.id);
    if(serial && !integer(Number(serial[1]),world.structureCounter))fail('Serie del identificador de estructura fuera de rango.');
    if(!serial && structure.id!==`structure-legacy-${structure.x}-${structure.y}`)fail('Formato del identificador de estructura.');
  }
  for(const animal of [...world.animals,...world.retiredChunks.flatMap(c=>c.animals??[])]){
    const serial=/^animal-born-\d+-\d+-([1-9]\d*)$/.exec(animal.id);
    if(serial&&!integer(Number(serial[1]),world.animalCounter))fail('Serie del identificador de animal fuera de rango.');
  }
  // Uid del motor: de un solo contador para personas y fauna (también la archivada), así que únicos y menores que él.
  if(world.siguienteUid!==undefined&&(!integer(world.siguienteUid)||world.siguienteUid<1))fail('Contador de identificadores de organismos.');
  const uids=new Set<number>();
  for(const organismo of [...world.people,...world.animals,...world.retiredChunks.flatMap(c=>c.animals??[])]){
    const uid=organismo.uid;
    if(uid===undefined)continue;
    if(!integer(uid)||uid<1||world.siguienteUid===undefined||uid>=world.siguienteUid||uids.has(uid))fail('Identificador de organismo repetido o fuera de rango.');
    uids.add(uid);
  }
}
