/** Banco de torre. Usa un release compilado y un respaldo sellado de laboratorio.
 * node scripts/perf/banco-motor-servicio.mjs RELEASE COPIA.sqlite SHA256 SALIDA [PASOS=200] [BLOQUES=2]
 * BANCO_CPU_SOLO=1 mide el brazo CPU hasta que haya un guardado durable.
 * BANCO_PERFIL_PRESENTACION=v30 carga el perfil CPU de V30. BANCO_COMMIT identifica un
 * release exportado desde Git. BANCO_CPU_PROF=1 guarda perfiles V8 en la salida.
 */
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { chmodSync, constants, copyFileSync, createReadStream, existsSync, mkdirSync, openSync, closeSync,
  realpathSync, rmSync, statSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { createServer } from 'node:net';
import { loadavg } from 'node:os';
import { join, resolve } from 'node:path';
import { setTimeout as pause } from 'node:timers/promises';
import { DatabaseSync } from 'node:sqlite';

const [argRelease, argBackup, sha256, argOut, argSteps = '200', argBlocks = '2'] = process.argv.slice(2);
const steps = Number(argSteps), blocks = Number(argBlocks);
assert.ok(argRelease && argBackup && argOut && /^[a-f0-9]{64}$/.test(sha256 ?? '') &&
  Number.isSafeInteger(steps) && steps >= 20 && Number.isSafeInteger(blocks) && blocks >= 1,
'Indica release, respaldo sellado, SHA-256, directorio nuevo, pasos (≥20) y bloques (≥1)');
const release = realpathSync(argRelease), backup = realpathSync(argBackup), out = resolve(argOut);
const server = join(release, 'dist/server/server/main.js');
assert.ok(existsSync(server), 'Falta el build del servidor en el release');
assert.ok(statSync(backup).isFile() && !(statSync(backup).mode & 0o222) &&
  !['-wal', '-shm', '-journal'].some(suffix => existsSync(backup + suffix)), 'La copia de laboratorio debe estar sellada');
const hash = createHash('sha256');
for await (const chunk of createReadStream(backup)) hash.update(chunk);
assert.equal(hash.digest('hex'), sha256, 'El contenido difiere del respaldo declarado');
const db = new DatabaseSync(backup, { readOnly: true });
const baseTick = db.prepare("SELECT json_extract(body, '$.world.tick') AS tick FROM snapshots WHERE slot=0").get()?.tick;
db.close();
assert.ok(Number.isSafeInteger(baseTick), 'Falta el tick de la cabeza vigente');

const cpuList = '8-15,24-31';
const cpuSolo = process.env.BANCO_CPU_SOLO === '1';
const presentacion = process.env.BANCO_PERFIL_PRESENTACION ?? 'v28';
assert.ok(presentacion === 'v28' || (presentacion === 'v30' && cpuSolo), 'Perfil incompatible con los brazos del banco');
const profile = execFileSync('bash', ['-c', 'set -e; source scripts/systemd/torre/perfil-v24.sh; source "scripts/systemd/torre/perfil-presentacion-$1.sh"; env -0', 'perfil', presentacion],
  { cwd: release, env: { PATH: process.env.PATH }, encoding: 'utf8' });
const commonEnv = Object.fromEntries(profile.split('\0').filter(Boolean).map(pair => {
  const i = pair.indexOf('=');
  return [pair.slice(0, i), pair.slice(i + 1)];
}));
assert.equal(commonEnv.CARTA_MOTOR_HILOS, '16');
assert.equal(commonEnv.CARTA_MOTOR_GPU, presentacion === 'v30' ? '' : '0,1');
const groups = JSON.parse(commonEnv.CARTA_MOTOR_GPU_GRUPOS ?? '[]');
assert.deepEqual(groups.map(group => group.length), presentacion === 'v30' ? [] : [12, 4]);
const WebSocket = createRequire(join(release, 'package.json'))('ws');
const commit = process.env.BANCO_COMMIT ?? execFileSync('git', ['rev-parse', 'HEAD'], { cwd: release, encoding: 'utf8' }).trim();
mkdirSync(out, { mode: 0o700 });

async function loopbackPort() {
  const socket = createServer().listen(0, '127.0.0.1');
  await once(socket, 'listening');
  const { port } = socket.address();
  await new Promise((resolveClose, reject) => socket.close(error => error ? reject(error) : resolveClose()));
  return port;
}

function percentile(series, p) {
  const finite = series.filter(Number.isFinite).sort((a, b) => a - b);
  return finite[Math.ceil(finite.length * p) - 1] ?? null;
}

function countGpu(after, before) {
  return (after.gpuBrokers ?? []).map(({ dispositivo, lista, detalle = {} }) => {
    const prior = before.gpuBrokers?.find(gpu => gpu.dispositivo === dispositivo)?.detalle ?? {};
    const delta = key => (detalle[key] ?? 0) - (prior[key] ?? 0);
    const sum = key => (detalle[key] ?? []).reduce((acc, n, i) => acc + n - (prior[key]?.[i] ?? 0), 0);
    return { dispositivo, lista, aceptadas: sum('aceptadas'), rechazadas: delta('rechazadas'),
      lotes: delta('lotes'), cpuPorCoste: delta('cpuPorCoste'), cpuOcupada: delta('cpuOcupada'),
      cpuArranque: delta('cpuArranque'), cpuSinCanal: delta('cpuSinCanal'), cpuRespaldos: delta('cpuRespaldos'),
      cpuColaVencida: delta('cpuColaVencida'), cpuTransitoVencido: delta('cpuTransitoVencido'),
      erroresCanal: delta('erroresCanal'), subidaBytes: delta('subidaConfirmadaBytes'),
      bajadaBytes: delta('bajadaConfirmadaBytes'), cudaMs: delta('cudaConfirmadaMicros') / 1000 };
  });
}

let liveChild;
for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, () => {
  liveChild?.kill(signal);
  process.exitCode = signal === 'SIGINT' ? 130 : 143;
});

function bytesEnDisco(dir) {
  return readdirSync(dir, { withFileTypes: true }).reduce((total, entry) => {
    const path = join(dir, entry.name);
    return total + (entry.isDirectory() ? bytesEnDisco(path) : entry.isFile() ? statSync(path).size : 0);
  }, 0);
}

async function run(profileId, block) {
  const runDir = join(out, `${block}-${profileId}`);
  mkdirSync(runDir, { mode: 0o700 });
  const tapeDir = join(runDir, 'cinta');
  mkdirSync(tapeDir, { mode: 0o700 });
  const worldPath = join(runDir, 'world.sqlite');
  copyFileSync(backup, worldPath, constants.COPYFILE_EXCL | constants.COPYFILE_FICLONE);
  chmodSync(worldPath, 0o600);
  const origin = `http://127.0.0.1:${await loopbackPort()}`;
  const password = randomBytes(24).toString('base64url');
  const env = { ...commonEnv, PORT: new URL(origin).port, CARTA_ORIGIN: origin, HOST: '127.0.0.1',
    CARTA_DATA_DIR: runDir, CARTA_CINTA_DIR: tapeDir, CARTA_TAPE_TOPE_BYTES: '2147483648',
    CARTA_PASSWORD: password, LD_LIBRARY_PATH: '/opt/cuda/lib64' };
  if (cpuSolo) env.CARTA_CRONOMETRAR_GUARDADO = '1';
  if (profileId === 'cpu16') {
    env.CARTA_MOTOR_GPU = '';
    for (const key of ['COMPUTE_NVRTC', 'CARTA_MOTOR_GPU_GRUPOS', 'CARTA_PERCEPCION_DUENOS', 'CARTA_PERCEPCION_COSTE_DUENOS']) delete env[key];
  }
  const logPath = join(out, `${block}-${profileId}.log`);
  const log = openSync(logPath, 'wx', 0o600);
  const cpuProfile = process.env.BANCO_CPU_PROF === '1'
    ? ['--cpu-prof', '--cpu-prof-interval=5000', `--cpu-prof-dir=${out}`] : [];
  const child = liveChild = spawn('taskset', ['--cpu-list', cpuList, 'ionice', '-c3', 'nice', '-n', '16', process.execPath, ...cpuProfile, server],
    { cwd: release, env, stdio: ['ignore', log, log] });
  closeSync(log);
  const exited = once(child, 'exit');
  let socket;
  try {
    const http = async (path, opts) => {
      const response = await fetch(origin + path, { signal: AbortSignal.timeout(12_000), ...opts });
      assert.ok(response.ok, `${path}: HTTP ${response.status}`);
      return response;
    };
    const health = async () => (await http('/health')).json();
    let ready;
    const startupDeadline = performance.now() + 120_000;
    while (!ready && performance.now() < startupDeadline && child.exitCode === null && !process.exitCode) {
      try {
        const report = await health();
        if (report.tick > baseTick) ready = report;
      } catch { /* Loopback has not finished starting. */ }
      if (!ready) await pause(300);
    }
    assert.ok(ready && !ready.respaldo, 'El sandbox no avanzó desde la cabeza original');
    assert.equal(ready.ultimoTickGuardado, baseTick, 'El tick inicial no coincide con el guardado');
    const session = await http('/api/login', { method: 'POST', headers: { origin, 'content-type': 'application/json' },
      body: JSON.stringify({ password }) });
    const cookie = session.headers.get('set-cookie')?.split(';')[0];
    await session.arrayBuffer();
    assert.ok(cookie, 'Falta la sesión efímera del observador');
    const headers = { origin, cookie };
    const json = async path => (await http(path, { headers })).json();
    socket = new WebSocket(`${origin.replace('http:', 'ws:')}/ws?ack=1&x=60&y=-124&width=64&height=40`,
      { headers, handshakeTimeout: 12_000 });
    let frames = 0, partial, wsFailures = 0;
    socket.on('error', () => wsFailures++);
    socket.on('message', raw => {
      try {
        let value = raw.toString();
        if (partial) {
          partial.parts.push(value);
          if (partial.parts.length < partial.total) return;
          value = partial.parts.join(''); partial = undefined;
        }
        const frame = JSON.parse(value);
        if (frame.type === 'trozos') { partial = { total: frame.partes, parts: [] }; return; }
        const sequence = frame.type === 'state' ? frame.world?.sequence
          : frame.type === 'state-delta' ? frame.sequence : undefined;
        if (Number.isSafeInteger(sequence)) { socket.send(JSON.stringify({ type: 'ack', sequence })); frames++; }
      } catch { wsFailures++; }
    });
    await once(socket, 'open');
    socket.send(JSON.stringify({ type: 'suscripcion', intervaloMs: 3_600_000 }));
    const warmupDeadline = performance.now() + 120_000;
    while ((await health()).tick < baseTick + 20) {
      assert.ok(performance.now() < warmupDeadline && !process.exitCode, 'Se agotó el calentamiento');
      await pause(500);
    }
    console.log(`${profileId} bloque ${block}: inició la medición`);
    const initialMotor = await json('/api/motor');
    await http('/api/worldmap', { headers }).then(response => response.arrayBuffer());
    const first = await health(), start = performance.now();
    const deadline = start + (cpuSolo ? 720_000 : 360_000), cameras = [60, 104, 88, 8];
    const observaciones = [];
    let last = first, tapeReads = 0;
    const quedanPasos = () => last.tick - first.tick < steps || (cpuSolo && last.ultimoTickGuardado <= first.ultimoTickGuardado);
    while (quedanPasos()) {
      const cycle = performance.now();
      assert.ok(cycle < deadline && !process.exitCode, 'Se agotó la ventana de medición');
      const i = observaciones.length % cameras.length;
      const query = `x=${cameras[i]}&y=${[-124, -120, -80, -144][i]}`;
      const world = await json(`/api/world?${query}&width=64&height=40`);
      const finWorld = performance.now();
      const meta = await json('/api/cinta/meta');
      const finMeta = performance.now();
      let chunkMs = null;
      if (meta.t1 > baseTick) {
        const frame = await json(`/api/cinta/chunk?t=${meta.t1}&n=1&${query}&w=64&h=40`);
        chunkMs = performance.now() - finMeta;
        if (frame.baseFrame) tapeReads++;
      }
      const viewerMs = performance.now() - cycle;
      const motor = await json('/api/motor');
      last = await health();
      observaciones.push({ tick: last.tick, viewerMs, stepP95Ms: world.performance?.p95StepMs,
        worldMs: finWorld - cycle, metaMs: finMeta - finWorld, chunkMs,
        faseMs: motor.faseMs, esperaBarreraMs: motor.esperaBarreraMs, ocupacion: motor.ocupacion,
        rssMiB: Number(/^VmRSS:\s+(\d+)/m.exec(readFileSync(`/proc/${child.pid}/status`, 'utf8'))?.[1]) / 1024,
        cargaTorre: loadavg()[0] });
      if (quedanPasos()) await pause(Math.max(0, 1400 - (performance.now() - cycle)));
    }
    const seconds = (performance.now() - start) / 1000;
    const finalMotor = await json('/api/motor');
    const finalTape = await json('/api/cinta/meta');
    const memoria = observaciones.map(o => o.rssMiB);
    const guardados = readFileSync(logPath, 'utf8').split('\n').filter(line => line.startsWith('BANCO_SAVE '))
      .map(line => JSON.parse(line.slice('BANCO_SAVE '.length)))
      .filter(guardado => guardado.tick > first.ultimoTickGuardado && guardado.tick <= last.ultimoTickGuardado);
    const disco = new DatabaseSync(worldPath, { readOnly: true });
    let partesMateriaBytes;
    try {
      partesMateriaBytes = disco.prepare('SELECT sum(length(body)) AS bytes FROM snapshot_matter_parts').get().bytes;
    } finally { disco.close(); }
    const catalogo = new DatabaseSync(join(tapeDir, 'cinta.idx.sqlite'), { readOnly: true });
    let nivel0;
    try {
      nivel0 = catalogo.prepare(`SELECT count(*) AS bloques, sum(fotogramas) AS fotogramas, sum(bytes) AS bytes,
        min(t0) AS t0, max(t1) AS t1 FROM bloques WHERE nivel=0`).get();
    } finally { catalogo.close(); }
    const gpu = countGpu(finalMotor, initialMotor);
    assert.equal(finalMotor.hilos, 16);
    assert.deepEqual(gpu.map(card => card.dispositivo), profileId === 'cpu16' ? [] : [0, 1]);
    const result = { profileId, block, baseTick, firstTick: first.tick, lastTick: last.tick, ultimoGuardado: last.ultimoTickGuardado,
      cargaTorreMediana: percentile(observaciones.map(o => o.cargaTorre), .5),
      steps: last.tick - first.tick, seconds, netHz: (last.tick - first.tick) / seconds, recargas: last.recargas,
      health: last.estado, viewerP95Ms: percentile(observaciones.map(o => o.viewerMs), .95),
      rutasP95Ms: Object.fromEntries(['worldMs', 'metaMs', 'chunkMs'].map(ruta =>
        [ruta, percentile(observaciones.map(o => o[ruta]), .95)])),
      stepP95MedianMs: percentile(observaciones.map(o => o.stepP95Ms), .5),
      faseMsMedianaEma: Object.fromEntries(Object.keys(finalMotor.faseMs).map(key =>
        [key, percentile(observaciones.map(o => o.faseMs?.[key]), .5)])),
      esperaBarreraMsMedianaEma: percentile(observaciones.map(o => o.esperaBarreraMs), .5),
      ocupacionMediaMediana: percentile(observaciones.map(o => o.ocupacion.reduce((s, n) => s + n, 0) / o.ocupacion.length), .5),
      ocupacionMinMediana: percentile(observaciones.map(o => Math.min(...o.ocupacion)), .5),
      saveMs: percentile(guardados.map(g => g.guardar.paredMs), .5), guardados,
      rssMedianaMiB: percentile(memoria, .5), rssPicoMuestreadoMiB: Math.max(...memoria),
      worldSqliteBytes: statSync(worldPath).size, worldSqliteConWalBytes: [worldPath, worldPath + '-wal']
        .filter(existsSync).reduce((bytes, path) => bytes + statSync(path).size, 0),
      partesMateriaBytes, frames, tapeReads, tapeBytes: finalTape.bytes, nivel0, cintaDiscoBytes: bytesEnDisco(tapeDir),
      cintaN0Bytes: bytesEnDisco(join(tapeDir, 'n0')), viewerCycles: observaciones.length, wsFailures, gpu };
    writeFileSync(join(out, `${block}-${profileId}.json`), JSON.stringify({ ...result, observaciones }, null, 2) + '\n', { mode: 0o600 });
    console.log(JSON.stringify(result));
    assert.ok(frames > 0 && tapeReads > 0 && !wsFailures && !last.recargas && last.estado === 'ok' &&
      (!cpuSolo || guardados.length > 0) &&
      gpu.every(card => card.lista && card.aceptadas > 0), 'La ventana no acredita todos los caminos solicitados');
    return result;
  } finally {
    socket?.terminate();
    if (child.exitCode === null && child.signalCode === null) child.kill('SIGINT');
    const ended = await Promise.race([exited.then(() => true), pause(20_000, false, { ref: false })]);
    if (!ended) { child.kill('SIGKILL'); await exited; }
    liveChild = undefined;
    rmSync(runDir, { recursive: true });
  }
}

const runs = [];
for (let i = 1; i <= blocks && !process.exitCode; i++) {
  const profiles = cpuSolo ? ['cpu16'] : i % 2 ? ['cpu16', 'dual16'] : ['dual16', 'cpu16'];
  for (const profileId of profiles) {
    if (process.exitCode) break;
    runs.push(await run(profileId, i));
  }
}
writeFileSync(join(out, 'resumen.json'), JSON.stringify({ commit, fixture: { baseTick, sha256 }, cpuList, presentacion, groups, steps, blocks, runs }, null, 2) + '\n',
  { mode: 0o600 });
