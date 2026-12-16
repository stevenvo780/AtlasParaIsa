import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { createHash } from 'node:crypto';
import { EcosystemKernel } from '../src/world/ecosystem-kernel.js';
import { stepEcosystem } from '../src/world/ecosystem.js';
import { createWorld, stepWorld, cloneWorld, ecology, phaseAt, type World } from '../src/world/index.js';
import { parseParams, paramsOf, HISTORICAL_PARAMS } from '../src/world/params.js';
import { generateChunk } from '../src/world/terrain.js';
import { ruidoCuenca } from '../src/world/agua.js';
// Isolated .mjs benchmark helpers intentionally have no application wiring.
// @ts-expect-error módulo .mjs aislado del banco de ecología sin declaraciones .d.ts
import { topology, pack, unpack, stepArrays, stepEcologyArrays, compare, basinNoise, validateLiveKernel } from '../scripts/compute-ecology-core.mjs';
// @ts-expect-error módulo .mjs aislado del banco de ecología sin declaraciones .d.ts
import { CPUWorkers, GPUWorker } from '../scripts/compute-ecology-clients.mjs';
import type { Tile } from '../src/shared/types.js';

const nvrtc=process.env.COMPUTE_NVRTC;
const driverProbe=nvrtc?spawnSync('python3',['-c','import ctypes; print(ctypes.CDLL("libcuda.so.1").cuInit(0))'],{encoding:'utf8',timeout:5000}):undefined;
const cudaSkip=!nvrtc?'COMPUTE_NVRTC absent':driverProbe?.stdout.trim()==='0'?false:`CUDA no disponible: cuInit=${driverProbe?.stdout.trim()||driverProbe?.stderr.trim()}`;
const nodeChildProbe=spawnSync(process.execPath,['--eval','process.stdout.write("node-child-ok")'],{encoding:'utf8',timeout:3000});
const nodeChildSkip=(nodeChildProbe.error as NodeJS.ErrnoException|undefined)?.code==='EPERM'?'Sandbox denies Node child processes (EPERM)':false;

const clone=(tiles:Tile[])=>tiles.map(tile=>({...tile}));
function fixture():Tile[] {
  const tiles=generateChunk(51926,-1,0).tiles.filter((_,i)=>i%17!==0);
  tiles.push({x:200,y:-200,terrain:'water',biome:'ocean',moisture:0.9,vegetation:0.4,food:0.3,drinkingWater:0.7});
  tiles.push({x:201,y:-200,terrain:'meadow',biome:'mountain',feature:'stump',wood:0.999,growth:0.9,fertility:0.9,moisture:0.9,vegetation:0.7,food:0.5});
  for(const x of [-49,-25,-24,-1,0,23,24,49]) tiles.push({x,y:-300,terrain:'meadow',biome:'grassland',feature:'spring',fertility:0.9,moisture:0.9,vegetation:0.7,food:0.5,drinkingWater:0.2});
  return tiles;
}
test('missing Python rejects GPU setup and completes owned cleanup without an exit event',{skip:nodeChildSkip},()=>{
  const clientURL = new URL('../scripts/compute-ecology-clients.mjs', import.meta.url).href;
  const probe = spawnSync(process.execPath, ['--input-type=module', '--eval', `
    import assert from 'node:assert/strict';
    import { GPUWorker } from ${JSON.stringify(clientURL)};
    await assert.rejects(GPUWorker.create('0', '/unused-nvrtc'), error => error.code === 'ENOENT');
    process.stdout.write('rejected-and-closed');
  `], { env: { PATH: '/nonexistent-atlas-compute-python' }, encoding: 'utf8', timeout: 3000 });
  assert.equal(probe.error, undefined);
  assert.equal(probe.status, 0);
  assert.equal(probe.stdout, 'rejected-and-closed');
});
test('GPU requests cover stdin backpressure and close escalates only their owned unresponsive child',{skip:nodeChildSkip},async()=>{
  // Real pipes and an owned child that acknowledges readiness but never reads input.
  const child=spawn(process.execPath,['--eval',"process.on('SIGTERM',()=>{}); process.stdout.write('ready'); setInterval(()=>{},1000);"],{stdio:['pipe','pipe','pipe']});
  const completed=new Promise(resolve=>child.once('close',(code,signal)=>resolve({code,signal})));
  await once(child.stdout,'data');
  const gpu=new GPUWorker();gpu.process=child;gpu.completion=completed;
  gpu.reader={frame:()=>new Promise(()=>{})};child.stdin.on('error',()=>{});
  const deadline=gpu.deadline.bind(gpu);let deadlines=0;
  gpu.deadline=(promise:Promise<unknown>)=>{deadlines++;return deadline(promise,30);};
  try {
    await assert.rejects(gpu.setup(131072,new Int32Array(262144)),/deadline exceeded/);
    assert.equal(deadlines,1);assert.equal(child.stdin.writableNeedDrain,true);
    await assert.rejects(gpu.step(new Float64Array(131072),10,false,1),/deadline exceeded/);
    assert.equal(deadlines,2);
    await gpu.close();
    assert.equal(child.signalCode,'SIGKILL');
    await gpu.close(); // Repeated cleanup awaits the same already completed close.
  } finally {
    if(child.exitCode===null&&child.signalCode===null)child.kill('SIGKILL');
    await completed;
  }
});
test('the live contract accepts the engine and rejects a changed physical result',()=>{
  const kernel=new EcosystemKernel();
  const reference=(tiles:Tile[],tick:number,rain:boolean,light:number,options:import('../src/world/ecosystem-kernel.js').EcosystemOptions)=>
    kernel.step(tiles,tick,rain?'rain':'clear',light===1?'day':light===0?'night':'dawn',options);
  const result=validateLiveKernel(reference);
  assert.equal(result.comparisons,192);
  assert.equal(result.differentValues,0);
  assert.throws(()=>validateLiveKernel((...args:Parameters<typeof reference>)=>{
    reference(...args); args[0][0].fertility!+=0.01;
  }),/Live ecology contract.*differs/);
  assert.throws(()=>validateLiveKernel((...args:Parameters<typeof reference>)=>{
    reference(...args); args[0][0].stone=0.125;
  }),/Live ecology contract.*tile fields differ/,'una regla nueva sobre un campo no empaquetado también invalida el port');
});

test('basin hashing preserves signed seeds, negative floors and boundaries exactly',()=>{
  for(const seed of [0,42,51926,-1,2147483647,4294967295])
    for(const x of [-10000000,-49,-48,-25,-24,-1,0,1,23,24,25,9999999])
      for(const y of [-49,-24,-1,0,23,24,49])
        assert.ok(Object.is(basinNoise(seed,x,y),ruidoCuenca(seed,x,y)),`${seed},${x},${y}`);
});

for(const cuencas of [1,0.4])for(const decaimientoFertilidad of [0,0.001])test(`SoA agrees with live engine over 120 varied updates, basins=${cuencas}, decay=${decaimientoFertilidad}`,()=>{
  let actual=fixture(),expected=clone(actual);const kernel=new EcosystemKernel();
  const options={seed:51926,cuencas,decaimientoFertilidad};
  for(let j=0;j<120;j++){
    const tick=(j+1)*10,phase=['day','night','dawn'][j%3],rain=j%4===0;
    if(j===30){actual.reverse();expected.reverse();}
    if(j===60){actual[3].x+=1000;expected[3].x+=1000;}
    actual=clone(actual);expected=clone(expected);
    const input=pack(actual),output=new Float64Array(input.length);
    stepArrays(input,output,topology(actual),actual.length,tick,rain,phase==='day'?1:phase==='night'?0:0.4,0,actual.length,options);
    unpack(output,actual,tick);kernel.step(expected,tick,rain?'rain':'clear',phase,options);
    assert.deepStrictEqual(actual,expected,`update ${j}`);
  }
});
test('worker partitions read old neighbor state across partition boundaries and preserve every output',async()=>{
  const actual=fixture(),expected=clone(actual),neighbors=topology(actual);
  const workers=await CPUWorkers.create(actual.length,neighbors,4);
  try{
    for(let j=0;j<12;j++){
      const options={seed:51926,cuencas:j%2===0?0.4:1,decaimientoFertilidad:j%4<2?0:0.001};
      const tick=(j+1)*100;pack(actual,workers.input);
      const result=await workers.step(tick,j%2===0,1,options);unpack(result.data,actual,tick);
      new EcosystemKernel().step(expected,tick,j%2===0?'rain':'clear','day',options);
      assert.deepStrictEqual(actual,expected);
    }
  }finally{await workers.close();}
});
test('duplicate coordinates reject before execution and comparator rejects missing or nonfinite outputs',()=>{
  const tiles=fixture();tiles.push({...tiles[0]});
  assert.throws(()=>topology(tiles),/Duplicate/);
  assert.throws(()=>compare(new Float64Array(1),new Float64Array(2)),/length/);
  assert.throws(()=>compare(new Float64Array(1),new Float64Array([NaN])),/Nonfinite/);
  assert.deepEqual(compare(new Float64Array([1]),new Float64Array([1+Number.EPSILON])),{different:1,maximumAbsoluteError:Number.EPSILON});
  assert.deepEqual(compare(new Float64Array([0]),new Float64Array([-0])),{different:1,maximumAbsoluteError:0});
});
test('wood consumes local growth, rain cannot fill ordinary soil, and ocean water stays undrinkable',()=>{
  const cells:Tile[]=[
    {x:0,y:0,terrain:'meadow',biome:'mountain',feature:'stump',wood:0.999,growth:0.9,fertility:0.9,life:0.5,moisture:0.9,vegetation:0.7,food:0.5,stone:2},
    {x:10,y:10,terrain:'soil',biome:'grassland',moisture:0.7,vegetation:0.5,food:0.2,drinkingWater:0},
    {x:20,y:20,terrain:'water',biome:'ocean',moisture:0.7,vegetation:0.2,food:0.3,drinkingWater:0.9},
  ];
  const old=clone(cells),input=pack(cells),at100=new Float64Array(input.length),at90=new Float64Array(input.length);
  stepArrays(input,at100,topology(cells),cells.length,100,true,1);
  stepArrays(input,at90,topology(cells),cells.length,90,true,1);
  unpack(at100,cells,100);
  const paidWood=0.025*1*0.9*0.9;
  assert.equal(cells[0].wood,old[0].wood!+paidWood);
  assert.equal(cells[0].growth,Math.max(0,Math.min(1,at90[0]-paidWood*0.05)));
  assert.equal(cells[0].feature,'pine');
  assert.equal(cells[1].drinkingWater,0);
  assert.equal(cells[2].drinkingWater,0);
  assert.deepEqual(cells.map(x=>[x.food,x.stone]),old.map(x=>[x.food,x.stone]));
});

// T114: control contra el port congelado de antes de T013/T035. Fixture literal, sin generateChunk,
// para que sólo un cambio de stepArrays pueda romperlo.
const FROZEN_FEATURES=[undefined,'none','tree','pine','palm','cactus','reeds','stump','spring','pool','berries','flowers','rock','clay'] as const;
const FROZEN_BIOMES=['ocean','wetland','mountain','grassland','forest','desert'] as const;
function frozenFixture():Tile[] {
  const tiles:Tile[]=[];
  for(let y=-7;y<=6;y++)for(let x=-52;x<=51;x++){
    const k=(Math.imul(x,73856093)^Math.imul(y,19349663))>>>0;
    if(k%11===0)continue;
    const tile:Tile={x,y,terrain:k%9===0?'water':k%9===1?'soil':'meadow',biome:FROZEN_BIOMES[(k>>>4)%6],
      moisture:(k>>>7)%4===0?0.15:(k>>>7)%4===1?0.14999999999999997:0.3+((k>>>7)%7)*0.1,
      vegetation:((k>>>9)%10)/10,food:0.5,
      life:(k>>>5)%3===0?0.45:(k>>>5)%3===1?0.44999999999999996:((k>>>5)%10)/10,
      traffic:((k>>>13)%4)*0.1,cultivation:((k>>>15)%3)*0.2};
    const feature=FROZEN_FEATURES[(k>>>8)%14];if(feature!==undefined)tile.feature=feature;
    if((k>>>12)%5)tile.wood=[0.999,0,1.5,5,11.99][(k>>>17)%5];
    if((k>>>16)%6)tile.growth=0.5+((k>>>16)%6)*0.1;
    if((k>>>3)%7)tile.fertility=0.3+((k>>>3)%6)*0.12;
    if((k>>>11)%5)tile.drinkingWater=((k>>>11)%4)*0.25;
    tiles.push(tile);
  }
  return tiles;
}
/** sha256 de los 15 primeros campos de 48 salidas encadenadas: el layout es por campo (f*n+i), así que coincide con el del port de FIELDS=15. */
function frozenRun(options?:import('../src/world/ecosystem-kernel.js').EcosystemOptions):string {
  const tiles=frozenFixture(),n=tiles.length,neighbors=topology(tiles),hash=createHash('sha256');
  for(let j=0;j<48;j++){
    const tick=(j+1)*50+(j%7===3?1:0),rain=j%2===0,light=[1,0,0.4][(j>>1)%3];
    const input=pack(tiles),output=new Float64Array(input.length);
    stepArrays(input,output,neighbors,n,tick,rain,light,0,n,options);
    hash.update(new Uint8Array(output.buffer,0,15*n*8));
    unpack(output,tiles,tick);
  }
  return hash.digest('hex');
}
// V23: sin digestos dorados con valor fijo. El control se corre en la propia prueba: las opciones neutras
// deben dar la misma salida que no pasar ninguna, y dos corridas de lo mismo deben coincidir.
test('with neutral options the SoA port equals the no-options control, it is reproducible, and the control bites',()=>{
  const tiles=frozenFixture();
  assert.equal(new Set(tiles.map(tile=>tile.feature)).size,14);
  assert.ok(tiles.some(tile=>tile.x<0&&tile.wood===undefined&&tile.growth===undefined));
  const control=frozenRun();
  assert.equal(frozenRun(),control,'dos corridas sin opciones: mismo digesto');
  assert.equal(frozenRun({}),control);
  assert.equal(frozenRun({seed:51926,cuencas:1,decaimientoFertilidad:0}),control);
  assert.notEqual(frozenRun({seed:51926,cuencas:0.4,decaimientoFertilidad:0}),control);
  assert.notEqual(frozenRun({seed:51926,cuencas:1,decaimientoFertilidad:0.001}),control);
});

// T114 (refutación G4): el tick ecológico íntegro de `advanceTick` es `ecology()` y luego el kernel, en ese orden;
// `food` sólo lo escribe la primera. El oráculo es esa composición viva; el candidato, la misma `ecology()` sobre
// objetos (su port es de T120) seguida del kernel SoA.
const lightOf=(phase:string)=>phase==='day'?1:phase==='night'?0:0.4;
const kernelOptions=(world:World)=>({decaimientoFertilidad:paramsOf(world).recursos.decaimientoFertilidad,seed:world.seed,cuencas:paramsOf(world).agua.cuencas});
function liveTick(world:World):void {
  ecology(world);
  stepEcosystem(world.tiles,world.tick,world.weather,phaseAt(world.tick),false,kernelOptions(world));
}
async function soaTick(world:World,neighbors:Int32Array,workers?:InstanceType<typeof CPUWorkers>):Promise<void> {
  ecology(world);
  const n=world.tiles.length,rain=world.weather==='rain',light=lightOf(phaseAt(world.tick));
  if(workers){pack(world.tiles,workers.input);unpack((await workers.step(world.tick,rain,light,kernelOptions(world))).data,world.tiles,world.tick);return;}
  const input=pack(world.tiles),output=new Float64Array(input.length);
  stepArrays(input,output,neighbors,n,world.tick,rain,light,0,n,kernelOptions(world));
  unpack(output,world.tiles,world.tick);
}
function assertSameTick(live:World,soa:World,label:string):void {
  assert.deepEqual(compare(pack(live.tiles),pack(soa.tiles)),{different:0,maximumAbsoluteError:0},label);
  for(let i=0;i<live.tiles.length;i++)for(const field of ['food','moisture','vegetation'] as const)
    if(!Object.is(live.tiles[i][field],soa.tiles[i][field]))assert.fail(`${label}: ${field} differs at tile ${i}`);
  assert.equal(soa.weather,live.weather,label);assert.equal(soa.rng,live.rng,label);assert.equal(soa.events.length,live.events.length,label);
}
const BASIN_EDGES=[-49,-48,-25,-24,-1,0,23,24,25,47,48];
/** Chunks generados de x,y ∈ [-50,50] (cruzan todos los múltiplos de 24 con signo), con huecos, reservorios en los bordes del ruido, tocones y tráfico/cultivo. */
function basinEdgeTiles(seed:number,cuencas:number):Tile[] {
  const tiles:Tile[]=[];
  for(let cy=-4;cy<4;cy++)for(let cx=-4;cx<4;cx++)for(const tile of generateChunk(seed,cx,cy,cuencas).tiles){
    const {x,y}=tile,edge=BASIN_EDGES.includes(x)&&BASIN_EDGES.includes(y);
    if(Math.abs(x)>50||Math.abs(y)>50||(!edge&&(Math.imul(x,7)+Math.imul(y,13)&15)===0))continue;
    if(edge){if(tile.terrain==='water')tile.terrain='meadow';tile.feature=(x+y)&1?'spring':'pool';if(x===y)tile.biome='wetland';}
    else if((x*y)%37===0&&tile.terrain!=='water')Object.assign(tile,{feature:'stump',wood:0.999,growth:0.9,fertility:0.9,moisture:0.9,traffic:0});
    if((x+2*y)%5===0)tile.traffic=0.2;
    if((2*x+y)%7===0)tile.cultivation=0.3;
    tiles.push(tile);
  }
  return tiles;
}
const worldParams=(cuencas:number,decaimientoFertilidad:number)=>parseParams(`agua.cuencas=${cuencas},recursos.decaimientoFertilidad=${decaimientoFertilidad}`,HISTORICAL_PARAMS);
async function compareEcologicalTicks(base:World,ticks:number,label:string,workerCount=0):Promise<{rainTicks:number;fedTiles:number}> {
  const live=cloneWorld(base),soa=cloneWorld(base),neighbors=topology(soa.tiles),initialFood=base.tiles.map(tile=>tile.food);
  const workers=workerCount?await CPUWorkers.create(soa.tiles.length,neighbors,workerCount):undefined;
  let rainTicks=0;
  try{
    for(let j=0;j<ticks;j++){
      live.tick+=10;soa.tick+=10;
      liveTick(live);await soaTick(soa,neighbors,workers);
      if(live.weather==='rain')rainTicks++;
      assertSameTick(live,soa,`${label} tick ${live.tick}`);
      if(j%40===39)assert.deepStrictEqual(soa.tiles,live.tiles,`${label} tick ${live.tick}`);
    }
  }finally{await workers?.close();}
  assert.deepStrictEqual(soa.tiles,live.tiles,label);
  return {rainTicks,fedTiles:live.tiles.filter((tile,i)=>!Object.is(tile.food,initialFood[i])).length};
}
for(const cuencas of [1,0.4])for(const decaimientoFertilidad of [0,0.001])test(`whole ecological tick: ecology() then SoA kernel equals ecology() then live kernel, basins=${cuencas}, decay=${decaimientoFertilidad}`,async()=>{
  const params=worldParams(cuencas,decaimientoFertilidad);
  // Mundo real envejecido: tráfico de habitantes, teselas activadas por maintainRegions y reloj en marcha.
  const aged=createWorld(51926,params);
  for(let step=0;step<600;step++)stepWorld(aged);
  assert.equal(paramsOf(cloneWorld(aged)).agua.cuencas,cuencas);
  assert.ok(aged.tiles.some(tile=>(tile.traffic??0)>0));
  const real=await compareEcologicalTicks(aged,240,'aged world');
  assert.ok(real.fedTiles>0,'ecology() must write food during the comparison');
  // Conjunto disperso sobre coordenadas negativas y los bordes de la escala 24 del ruido, bajo lluvia.
  const edges=createWorld(51926,params);
  edges.tiles=basinEdgeTiles(51926,cuencas);edges.tick=1400;edges.weather='rain';
  const gated=edges.tiles.filter(tile=>tile.terrain!=='water'&&(tile.feature==='spring'||tile.feature==='pool'||tile.biome==='wetland')&&ruidoCuenca(51926,tile.x,tile.y)>=cuencas).length;
  assert.equal(gated>0,cuencas<1,'the basin gate must be exercised exactly when cuencas < 1');
  const synthetic=await compareEcologicalTicks(edges,120,'basin edges');
  assert.ok(synthetic.rainTicks>0&&synthetic.fedTiles>0);
});
test('whole ecological tick through CPU workers: the partition decides who computes, never what comes out',async()=>{
  const edges=createWorld(51926,worldParams(0.4,0.001));
  edges.tiles=basinEdgeTiles(51926,0.4);edges.tick=1400;edges.weather='rain';
  for(const workers of [1,3,4])await compareEcologicalTicks(edges,60,`${workers} workers`,workers);
});
for(const devices of ['0','1','0,1'])test(`CUDA ${devices} agrees with live-state CPU reference over 12 updates`,{skip:cudaSkip},async()=>{
  const gpu=await GPUWorker.create(devices,nvrtc);
  try{
    const actual=fixture(),expected=clone(actual);await gpu.setup(actual.length,topology(actual));
    const kernel=new EcosystemKernel();
    for(let j=0;j<12;j++){
      const options={seed:j%2===0?51926:4294967295,cuencas:j%2===0?0.4:1,decaimientoFertilidad:j%4<2?0:0.001};
      const tick=j===0?1:(j+1)*100,light=j%3===0?0:j%3===1?0.4:1,rain=j%2===0;
      const result=await gpu.step(pack(actual),tick,rain,light,options);unpack(result.data,actual,tick);
      kernel.step(expected,tick,rain?'rain':'clear',light===0?'night':light===1?'day':'dawn',options);
      assert.deepEqual(compare(pack(expected),result.data),{different:0,maximumAbsoluteError:0},'incluye la respuesta cruda cuando unpack no hace nada');
      assert.deepStrictEqual(actual,expected,`GPU ${devices} update ${j}`);
    }
  }finally{await gpu.close();}
});

for(const cuencas of [1,0.4])for(const decaimientoFertilidad of [0,0.001])
test(`complete two-pass array port equals live ecology, basins=${cuencas}, decay=${decaimientoFertilidad}`,()=>{
  const live=createWorld(51926,worldParams(cuencas,decaimientoFertilidad));
  live.tiles=basinEdgeTiles(51926,cuencas);
  // Explicitly exercise fallback growth AFTER local ecology, absent biome and zero capacity.
  for(let i=0;i<live.tiles.length;i+=13)delete live.tiles[i].growth;
  const actual=clone(live.tiles),neighbors=topology(actual);
  for(const tick of [1,100,310,1600,1900,2000]) {
    live.tick=tick;live.weather=tick%100===0?'rain':'clear';
    const input=pack(actual),output=new Float64Array(input.length);
    stepEcologyArrays(input,output,neighbors,actual.length,tick,live.weather==='rain',lightOf(phaseAt(tick)),
      {...kernelOptions(live),recursos:paramsOf(live).recursos});
    liveTick(live);unpack(output,actual,tick);
    assert.deepEqual(compare(pack(live.tiles),output),{different:0,maximumAbsoluteError:0});
    assert.deepStrictEqual(actual,live.tiles);
  }
});

for(const devices of ['0','1','0,1'])for(const cuencas of [1,0.4])for(const decaimientoFertilidad of [0,0.001])
test(`CUDA ${devices} complete ecology() + stepEcosystem(), basins=${cuencas}, decay=${decaimientoFertilidad}`,{skip:cudaSkip},async()=>{
  const gpu=await GPUWorker.create(devices,nvrtc);
  try {
    assert.equal(gpu.initialization.fmad,false);
    for(const device of gpu.initialization.devices)assert.ok(device.compileOptions.includes('--fmad=false'));
    const live=createWorld(51926,worldParams(cuencas,decaimientoFertilidad));
    live.tiles=basinEdgeTiles(51926,cuencas);
    for(let i=0;i<live.tiles.length;i+=13)delete live.tiles[i].growth;
    const actual=clone(live.tiles);
    await gpu.setup(actual.length,topology(actual));
    for(const tick of [1,100,310,1600,1900,2000]) {
      live.tick=tick;live.weather=tick%100===0?'rain':'clear';
      const result=await gpu.step(pack(actual),tick,live.weather==='rain',lightOf(phaseAt(tick)),
        {...kernelOptions(live),localEcology:true,recursos:paramsOf(live).recursos});
      liveTick(live);unpack(result.data,actual,tick);
      assert.deepEqual(compare(pack(live.tiles),result.data),{different:0,maximumAbsoluteError:0});
      assert.deepStrictEqual(actual,live.tiles);
    }
  } finally {await gpu.close();}
});

for(const architecture of ['compute_75','compute_120'])
test(`NVRTC ${architecture}: --fmad=false prevents contraction in both ecological dispatches`,{skip:!nvrtc&&'COMPUTE_NVRTC absent'},()=>{
  function compile(fmad:boolean):{options:string[];fmaInstructions:number;entries:string[]} {
    const result=spawnSync('python3',[new URL('../scripts/compute-ecology-gpu.py',import.meta.url).pathname,
      '--nvrtc',nvrtc!,'--compile-only',architecture,'--test-fmad',String(fmad)],{encoding:'utf8',timeout:15000});
    assert.equal(result.status,0,result.stderr||result.stdout);
    return JSON.parse(result.stdout);
  }
  const exact=compile(false),contracted=compile(true);
  assert.ok(exact.options.includes('--fmad=false'));assert.equal(exact.fmaInstructions,0);
  assert.deepEqual(exact.entries,['local_ecology','ecology']);
  assert.ok(contracted.options.includes('--fmad=true'));assert.ok(contracted.fmaInstructions>0);
});
