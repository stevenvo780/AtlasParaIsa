/** node scripts/perf/banco-paridad-h1.mjs RELEASE COPIA.sqlite SHA256 [PASOS=25] [REFERENCIA.json] */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { chmodSync, constants, copyFileSync, createReadStream, existsSync, mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const [release, respaldo, digest, pasosArg = '25', referencia] = process.argv.slice(2);
const pasos = Number(pasosArg);
assert.ok(release && respaldo && /^[a-f0-9]{64}$/.test(digest) && Number.isSafeInteger(pasos) && pasos > 0,
  'Indica release compilado, respaldo sellado, SHA-256 y pasos positivos');
const stat = statSync(respaldo);
assert.ok(stat.isFile() && !(stat.mode & 0o222) &&
  !['-wal', '-shm', '-journal'].some(sufijo => existsSync(respaldo + sufijo)), 'El respaldo debe estar sellado');
const hash = createHash('sha256');
for await (const bytes of createReadStream(respaldo)) hash.update(bytes);
assert.equal(hash.digest('hex'), digest);

const modulo = ruta => import(pathToFileURL(resolve(release, 'dist/server', ruta)).href);
const { Store } = await modulo('server/store.js');
const { crearMotor } = await modulo('world/motor/coordinador.js');
const { paramsOf, setParams } = await modulo('world/params.js');
const { digestoCanonico } = await modulo('world/digesto.js');
const { codificarCheckpointEnTramos } = await modulo('world/materia/checkpoint.js');
const { duenoSi } = await modulo('world/motor/contexto.js');

const dir = mkdtempSync(join(tmpdir(), 'v30-t01-h1-'));
let store, motor;
try {
  const destino = join(dir, 'world.sqlite');
  copyFileSync(respaldo, destino, constants.COPYFILE_EXCL | constants.COPYFILE_FICLONE);
  chmodSync(destino, 0o600);
  store = new Store(destino);
  const carga = store.cargarGuardadoCompleto();
  assert.equal(carga?.metadatos.slot, 0);
  const { world, materia } = carga.instantanea;
  assert.ok(materia);
  const params = paramsOf(world), inicio = world.tick;
  setParams(world, { ...params, motor: { ...params.motor, hilos: 1, gpu: [] } });
  motor = crearMotor(world, { hilos: 1, gpu: [], semilla: world.seed, verificar: false });
  motor.cargar(carga.instantanea, carga.epoca);
  for (let i = 0; i < pasos; i++) motor.paso([]);
  const cierre = motor.instantanea();
  assert.equal(cierre.world.tick, inicio + pasos);
  assert.ok(cierre.materia);
  const saldo = duenoSi(world).balanceMateria();
  assert.deepEqual(saldo.hallado, saldo.esperado);
  const materiaHash = createHash('sha256');
  for (const tramo of codificarCheckpointEnTramos(cierre.materia, 4 * 1024 * 1024).tramos) materiaHash.update(tramo);
  const resultado = { respaldoSha256: digest, inicio, fin: cierre.world.tick, mundo: digestoCanonico(cierre.world),
    materia: materiaHash.digest('hex'), conservacion: true };
  if (referencia) assert.deepEqual(resultado, JSON.parse(readFileSync(referencia, 'utf8')), 'Paridad h=1 con el release de referencia');
  console.log(JSON.stringify(resultado, null, 2));
} finally {
  try { await motor?.cerrar(); }
  finally {
    try { store?.close(); }
    finally { rmSync(dir, { recursive: true }); }
  }
}
