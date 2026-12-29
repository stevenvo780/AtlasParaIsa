/**
 * Servidor: acceso, diagnóstico, límites del anfitrión, candado, despliegue,
 * identidad del mundo y pausa por guardado rechazado.
 *
 * Cubre el camino normal, los bordes numéricos y entradas adversarias
 * (credencial corrupta, bitácora cortada, cgroup ilegible, `CARTA_PARAMS`
 * malformado, identidad que no es un UUID v4, causas cíclicas y temporizadores
 * cancelados). Toda base, candado y bitácora vive en un directorio
 * `mkdtempSync(…/grok-srv-)` y se borra en `finally`.
 */
import assert from 'node:assert/strict';
import { constants as bufferConstants } from 'node:buffer';
import { createHash, randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import type { IncomingMessage } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test, { mock, type TestContext } from 'node:test';
import { performance } from 'node:perf_hooks';
import { cookie, hashToken, makeToken, passwordRecord, passwordVerifier, sessionHash } from '../src/server/auth.js';
import { PRODUCTION_PARAMS, deploymentParams, paramsNuevosDeDespliegue } from '../src/server/deployment-params.js';
import { Muestreador } from '../src/server/diagnostico.js';
import {
  PAUSA_GUARDADO_MAX_S, PAUSA_GUARDADO_TOPE_S, anotarFalloGuardado, programarReinicioPorPausa,
  resolverPausaGuardadoMaxS, textoDeFallo,
} from '../src/server/fallo-guardado.js';
import {
  BYTES_PER_ACTIVE_TILE, HEAP_SHARE, HOST_RAM_SHARE, NVIDIA_SMI_TIMEOUT_MS, cgroupMemory,
  detectHostHardware, hostFullHardwareParams, hostLimits, hostMemory, hostOpenWorldParams, hostParams,
  motorConfig, parseNvidiaSmiIndices, recommendedMotorForHost, reservaMateriaHost, type HostHardware,
  type HostMemory,
} from '../src/server/hardware-limits.js';
import { acquireLock } from '../src/server/lock.js';
import { ensureWorldInstance, readWorldInstance, writeWorldInstance } from '../src/server/world-instance.js';
import { escalon, INTERRUPTORES, type Interruptor } from '../src/shared/interruptores.js';
import { validWorldInstanceId } from '../src/shared/world-instance.js';
import { registrar } from '../src/world/invariantes.js';
import { LOTES_POR_BLOQUE } from '../src/world/materia/arena.js';
import { DESBORDES_POR_LOTE, RESERVA_LOTES_HISTORICA, RESERVA_LOTES_MAXIMA } from '../src/world/motor/reserva-materia.js';
import { hilosAuto } from '../src/world/motor/rebalanceo.js';
import type { World } from '../src/world/mundo/tipos.js';
import { DEFAULT_PARAMS, parseParams } from '../src/world/params.js';
import { CHUNK_SIZE } from '../src/world/terrain.js';

const GiB = 1024 ** 3;
const SHA256_VACIO = 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855';
const ID_VALIDO = 'abcdefab-cdef-4abc-8def-0123456789ab';
const CLAVES_ENTORNO = ['CARTA_PARAMS', 'CARTA_OPEN_WORLD', 'CARTA_FULL_HARDWARE'] as const;
const MEMORIA_PEQUEÑA: HostMemory = { fisicaBytes: 8 * GiB, heapBytes: 4 * GiB };
const SONDA = {
  cpuThreads: () => 8,
  totalRamBytes: () => 32 * GiB,
  nvrtcAvailable: () => true,
  nvidiaSmi: () => '2\n0\n2\n',
  memory: (): HostMemory => ({ fisicaBytes: 32 * GiB, heapBytes: 8 * GiB }),
};

interface TeselaMinima { x: number; y: number; food: number; moisture: number; vegetation: number; fauna: number }
interface PersonaCerca { id: string; x: number; y: number; energy: number; hunger: number; thirst: number; fatigue: number; communityId: string | null }
interface AnimalCerca { id: string; x: number; y: number; health: number; energy: number }
interface EstructuraCerca { id: string; x: number; y: number; condition: number; water: number; food: number }
interface MundoMinimo {
  mundo: World;
  tiles: TeselaMinima[];
  people: PersonaCerca[];
  animals: AnimalCerca[];
  structures: EstructuraCerca[];
}

function conTemporal(cuerpo: (dir: string) => void): void {
  const dir = mkdtempSync(join(tmpdir(), 'grok-srv-'));
  try { cuerpo(dir); } finally { rmSync(dir, { recursive: true, force: true }); }
}

async function conTemporalAsync(cuerpo: (dir: string) => Promise<void>): Promise<void> {
  const dir = mkdtempSync(join(tmpdir(), 'grok-srv-'));
  try { await cuerpo(dir); } finally { rmSync(dir, { recursive: true, force: true }); }
}

function conEntorno(valores: Partial<Record<(typeof CLAVES_ENTORNO)[number], string | undefined>>, cuerpo: () => void): void {
  const previo = new Map<string, string | undefined>();
  for (const clave of CLAVES_ENTORNO) previo.set(clave, process.env[clave]);
  try {
    for (const clave of CLAVES_ENTORNO) {
      const valor = valores[clave];
      if (valor === undefined) delete process.env[clave];
      else process.env[clave] = valor;
    }
    cuerpo();
  } finally {
    for (const clave of CLAVES_ENTORNO) {
      const valor = previo.get(clave);
      if (valor === undefined) delete process.env[clave];
      else process.env[clave] = valor;
    }
  }
}

function pedido(cookieValor?: string): IncomingMessage {
  return { headers: cookieValor === undefined ? {} : { cookie: cookieValor } } as IncomingMessage;
}

function baseMetadata(ruta: string): DatabaseSync {
  const db = new DatabaseSync(ruta);
  db.exec('CREATE TABLE main.metadata (key TEXT PRIMARY KEY, value TEXT)');
  return db;
}

function mundoMinimo(tick = 0, tiles?: TeselaMinima[]): MundoMinimo {
  const teselas = tiles ?? [{ x: 0, y: 0, food: 0.5, moisture: 0.5, vegetation: 0.5, fauna: 0 }];
  const people: PersonaCerca[] = [];
  const animals: AnimalCerca[] = [];
  const structures: EstructuraCerca[] = [];
  const mundo = {
    tick, version: 3, seed: 51926, rng: 11, tiles: teselas, people, animals, structures,
  } as unknown as World;
  return { mundo, tiles: teselas, people, animals, structures };
}

function cartaEncendida(hasta: Interruptor): string {
  const encendido = escalon(hasta);
  return INTERRUPTORES.filter(clave => encendido[clave]).map(clave => `v23.${clave}=true`).join(',');
}

function presupuesto(memory: HostMemory): number {
  const cota = (valor: number | undefined): number => Number.isFinite(valor) && (valor as number) > 0 ? valor as number : Infinity;
  return Math.min(Math.min(cota(memory.fisicaBytes), cota(memory.cgroupBytes)) * HOST_RAM_SHARE, cota(memory.heapBytes) * HEAP_SHARE);
}

function cgroupDe(
  t: TestContext,
  propio: string,
  limites: Record<string, string>,
): { mount: string; self: string; raiz: string } {
  const raiz = mkdtempSync(join(tmpdir(), 'grok-srv-'));
  t.after(() => rmSync(raiz, { recursive: true, force: true }));
  try {
    const mount = join(raiz, 'fs');
    mkdirSync(join(mount, propio.slice(1)), { recursive: true });
    for (const [relativo, valor] of Object.entries(limites)) {
      const directorio = join(mount, relativo);
      mkdirSync(directorio, { recursive: true });
      writeFileSync(join(directorio, 'memory.max'), valor);
    }
    const self = join(raiz, 'self-cgroup');
    writeFileSync(self, `0::${propio}\n`);
    return { mount, self, raiz };
  } catch (error) {
    rmSync(raiz, { recursive: true, force: true });
    throw error;
  }
}

test('hashToken es SHA-256 y makeToken cabe en la cookie de sesión', () => {
  assert.equal(hashToken(''), SHA256_VACIO);
  assert.equal(hashToken('carta'), createHash('sha256').update('carta').digest('hex'));
  assert.equal(hashToken('carta'), hashToken('carta'));
  assert.notEqual(hashToken('carta'), hashToken('carta '));
  const vistos = new Set<string>();
  for (let i = 0; i < 24; i++) {
    const token = makeToken();
    assert.match(token, /^[A-Za-z0-9_-]{43}$/);
    assert.equal(hashToken(token).length, 64);
    vistos.add(token);
  }
  assert.equal(vistos.size, 24);
});

test('passwordRecord rechaza el largo ilegal y el verificador compara en tiempo constante', () => {
  for (const mala of ['', 'corta', 'a'.repeat(11), 'a'.repeat(257), 'á'.repeat(11)]) {
    assert.throws(() => passwordRecord(mala), /12 y 256/, JSON.stringify(mala.length));
  }
  const justa = passwordRecord('a'.repeat(12));
  const larga = passwordRecord(`${'á'.repeat(200)}${'😀'.repeat(28)}`);
  assert.equal('😀'.repeat(28).length + 200, 256);
  assert.match(justa, /^scrypt:[a-f0-9]{32}:[a-f0-9]{128}$/);
  assert.match(larga, /^scrypt:[a-f0-9]{32}:[a-f0-9]{128}$/);
  assert.notEqual(justa, passwordRecord('a'.repeat(12)));
  const verificar = passwordVerifier({ password: 'a'.repeat(12) });
  assert.equal(verificar('a'.repeat(12)), true);
  assert.equal(verificar('a'.repeat(11) + 'b'), false);
  assert.equal(verificar(''), false);
  assert.equal(verificar('a'.repeat(257)), false);
  assert.equal(passwordVerifier({ password: 'á'.repeat(12) })('á'.repeat(12)), true);
  assert.throws(() => passwordVerifier({}), /Falta configurar/);
  assert.throws(() => passwordVerifier({ password: '', credentialPath: '' }), /Falta configurar/);
  assert.throws(() => passwordVerifier({ password: 'x'.repeat(9) }), /12 y 256/);
});

test('la credencial en fichero se recorta, y un formato inválido o un directorio no autentican', () => {
  conTemporal(dir => {
    // Generated per run so no literal password lives in the repo.
    const clave = `prueba-${randomBytes(12).toString('hex')}`;
    const registro = passwordRecord(clave);
    const ruta = join(dir, 'acceso.scrypt');
    writeFileSync(ruta, `\n${registro}\r\n`);
    assert.equal(passwordVerifier({ credentialPath: ruta })(clave), true);
    assert.equal(passwordVerifier({ credentialPath: ruta })(`${clave}-distinta`), false);
    assert.equal(passwordVerifier({ password: clave, credentialPath: join(dir, 'no-esta') })(clave), true);
    writeFileSync(join(dir, 'bom.scrypt'), `\uFEFF${registro}`);
    assert.equal(passwordVerifier({ credentialPath: join(dir, 'bom.scrypt') })(clave), true);
    writeFileSync(join(dir, 'zwsp.scrypt'), `\u200B${registro}`);
    assert.throws(() => passwordVerifier({ credentialPath: join(dir, 'zwsp.scrypt') }), /Formato de credencial/);
    for (const malo of [
      'scrypt:' + 'ab'.repeat(16).toUpperCase() + ':' + 'cd'.repeat(64),
      `scrypt:${'a'.repeat(31)}:${'b'.repeat(128)}`,
      `scrypt:${'a'.repeat(32)}:${'b'.repeat(127)}`,
      `${registro}:extra`,
      'texto',
      '',
    ]) {
      writeFileSync(ruta, malo);
      assert.throws(() => passwordVerifier({ credentialPath: ruta }), /Formato de credencial/, malo.slice(0, 24));
    }
    assert.throws(() => passwordVerifier({ credentialPath: dir }), /EISDIR|illegal operation|invalid/);
    assert.throws(() => passwordVerifier({ credentialPath: join(dir, 'ausente') }), /Falta configurar/);
  });
});

test('sessionHash solo acepta carta_session de 43 caracteres y la cookie fija HttpOnly y SameSite', () => {
  const token = makeToken();
  assert.equal(sessionHash(pedido()), null);
  assert.equal(sessionHash(pedido('')), null);
  assert.equal(sessionHash(pedido('tema=oscuro')), null);
  assert.equal(sessionHash(pedido(`carta_session_extra=${token}`)), null);
  assert.equal(sessionHash(pedido(`  carta_session=${token}; tema=oscuro`)), hashToken(token));
  assert.equal(sessionHash(pedido(`a=1; carta_session=${token}; b=2`)), hashToken(token));
  assert.equal(sessionHash(pedido(`carta_session=${'a'.repeat(42)}`)), null);
  assert.equal(sessionHash(pedido(`carta_session=${'a'.repeat(44)}`)), null);
  assert.equal(sessionHash(pedido('carta_session=' + 'a'.repeat(42) + '+')), null);
  assert.equal(sessionHash(pedido('carta_session=' + 'a'.repeat(42) + '/')), null);
  assert.equal(sessionHash(pedido('carta_session=' + 'a'.repeat(42) + '=')), null);
  const primero = makeToken();
  assert.equal(sessionHash(pedido(`carta_session=${primero}; carta_session=${token}`)), hashToken(primero));
  assert.throws(() => sessionHash({ headers: { cookie: 5 as unknown as string } } as IncomingMessage));
  const maxAge = 60 * 60 * 24 * 14;
  assert.equal(cookie(token, false), `carta_session=${token}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${maxAge}`);
  assert.equal(cookie(token, true, 0), `carta_session=${token}; HttpOnly; SameSite=Strict; Path=/; Max-Age=0; Secure`);
  assert.equal(cookie('a; Evil=1', false, 3).includes('a; Evil=1'), true);
});

test('textoDeFallo no se pierde con ciclos, profundidad, getters rotos ni valores sin prototipo', () => {
  const arriba = new Error('arriba', { cause: new Error('raiz') });
  assert.match(textoDeFallo(arriba), /^Error: arriba/);
  assert.match(textoDeFallo(arriba), /causa: Error: raiz/);
  const uno = new Error('uno');
  const dos = new Error('dos');
  uno.cause = dos;
  dos.cause = uno;
  const ciclo = textoDeFallo(uno);
  assert.match(ciclo, /Error: uno/);
  assert.match(ciclo, /Error: dos/);
  assert.match(ciclo, /\[causa cíclica\]/);
  assert.doesNotMatch(ciclo, /profundidad máxima/);
  const propia = new Error('propia');
  propia.cause = propia;
  assert.match(textoDeFallo(propia), /\[causa cíclica\]/);
  let cola: Error | undefined;
  for (let i = 0; i < 20; i++) cola = new Error(`n${i}`, { cause: cola });
  const profunda = textoDeFallo(cola);
  assert.match(profunda, /Error: n19/);
  assert.match(profunda, /Error: n4/);
  assert.doesNotMatch(profunda, /Error: n3/);
  assert.match(profunda, /\[profundidad máxima\]/);
  assert.equal(textoDeFallo(undefined), 'undefined');
  assert.equal(textoDeFallo(null), 'null');
  assert.equal(textoDeFallo(0), '0');
  assert.equal(textoDeFallo(false), 'false');
  assert.equal(textoDeFallo(''), '');
  assert.equal(textoDeFallo(Symbol('s')), 'Symbol(s)');
  assert.equal(textoDeFallo(1n), '1');
  assert.equal(textoDeFallo(Object.create(null)), '[object Object]');
  assert.equal(textoDeFallo({ toString() { throw new Error('roto'); } }), '[object Object]');
  assert.match(textoDeFallo(new Error('x', { cause: Object.create(null) })), /causa: \[object Object\]/);
  const sinCausa = new Error('visible');
  Object.defineProperty(sinCausa, 'cause', { get() { throw new Error('oculto'); } });
  const sinCadena = textoDeFallo(sinCausa);
  assert.match(sinCadena, /visible/);
  assert.doesNotMatch(sinCadena, /causa:/);
  assert.doesNotMatch(sinCadena, /oculto/);
  const sinNombre = new Error('mensaje');
  Object.defineProperty(sinNombre, 'name', { get() { throw new Error('nombre'); } });
  assert.match(textoDeFallo(sinNombre), /^undefined: mensaje/);
  const hostil = new Proxy(new Error('z'), { get(_t, clave) { if (clave === 'cause') return undefined; throw new Error(`get ${String(clave)}`); } });
  assert.equal(textoDeFallo(hostil), 'undefined: undefined');
  const proto = new Proxy(new Error('z'), { getPrototypeOf() { throw new Error('proto'); } });
  assert.throws(() => textoDeFallo(proto), /proto/);
  const nombrado = new Error('rechazo');
  nombrado.name = 'FalloDePrueba';
  assert.match(textoDeFallo(nombrado), /^FalloDePrueba: rechazo/);
});

test('anotarFalloGuardado escribe junto al mundo y se calla si no puede', () => {
  assert.equal(anotarFalloGuardado('', 1, new Error('x')), undefined);
  assert.equal(anotarFalloGuardado(':memory:', 1, new Error('x')), undefined);
  conTemporal(dir => {
    const mundo = join(dir, 'mundo', 'world.sqlite');
    mkdirSync(join(dir, 'mundo'), { recursive: true });
    const cuando = new Date('2026-12-16T00:00:00.000Z');
    const error = new Error('rechazo de prueba');
    const archivo = anotarFalloGuardado(mundo, 140600, error, cuando);
    assert.equal(archivo, join(dir, 'mundo', 'guardado-fallido.log'));
    anotarFalloGuardado(mundo, Number.NaN, 'texto-plano', cuando);
    const texto = readFileSync(archivo ?? '', 'utf8');
    assert.match(texto, /2026-12-16T00:00:00\.000Z paso=140600\nError: rechazo de prueba/);
    assert.match(texto, /paso=NaN\ntexto-plano\n\n$/);
    assert.equal(statSync(archivo ?? '').mode & 0o077, 0);
    assert.equal(statSync(archivo ?? '').mode & 0o600, 0o600);
    const padre = join(dir, 'no-es-directorio');
    writeFileSync(padre, 'x');
    assert.equal(anotarFalloGuardado(join(padre, 'world.sqlite'), 1, new Error('z')), undefined);
    assert.equal(anotarFalloGuardado(join(dir, 'ausente', 'world.sqlite'), 3, new Error('z')), undefined);
    assert.equal(anotarFalloGuardado(mundo, 1, new Error('x'), new Date(Number.NaN)), undefined);
    assert.equal(readFileSync(archivo ?? '', 'utf8'), texto);
  });
});

test('resolverPausaGuardadoMaxS acepta vacío, cero y enteros, y rechaza el resto', () => {
  assert.equal(PAUSA_GUARDADO_MAX_S, 600);
  assert.equal(PAUSA_GUARDADO_TOPE_S, Math.floor(2_147_483_647 / 1000));
  assert.equal(PAUSA_GUARDADO_TOPE_S * 1000 <= 2_147_483_647, true);
  assert.equal(resolverPausaGuardadoMaxS({}), 600);
  assert.equal(resolverPausaGuardadoMaxS({ CARTA_PAUSA_MAX_S: undefined }), 600);
  assert.equal(resolverPausaGuardadoMaxS({ CARTA_PAUSA_MAX_S: '' }), 600);
  assert.equal(resolverPausaGuardadoMaxS({ CARTA_PAUSA_MAX_S: ' \t ' }), 600);
  assert.equal(resolverPausaGuardadoMaxS({ CARTA_PAUSA_MAX_S: '0' }), 0);
  assert.equal(resolverPausaGuardadoMaxS({ CARTA_PAUSA_MAX_S: '00' }), 0);
  assert.equal(resolverPausaGuardadoMaxS({ CARTA_PAUSA_MAX_S: ' 45 ' }), 45);
  assert.equal(resolverPausaGuardadoMaxS({ CARTA_PAUSA_MAX_S: '0007' }), 7);
  assert.equal(resolverPausaGuardadoMaxS({ CARTA_PAUSA_MAX_S: String(PAUSA_GUARDADO_TOPE_S + 9) }), PAUSA_GUARDADO_TOPE_S);
  assert.equal(resolverPausaGuardadoMaxS({ CARTA_PAUSA_MAX_S: '9'.repeat(40) }), PAUSA_GUARDADO_TOPE_S);
  for (const malo of ['-1', '1.5', '1e3', 'abc', '10s', '0x10', 'NaN', '+5', '¹', ' 1 2', 'Infinity']) {
    assert.throws(() => resolverPausaGuardadoMaxS({ CARTA_PAUSA_MAX_S: malo }), /CARTA_PAUSA_MAX_S/, malo);
  }
});

test('programarReinicioPorPausa dispara 75 una vez, se cancela y no retiene el proceso', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  t.after(() => { t.mock.timers.reset(); });
  const salidas: number[] = [];
  const mensajes: string[] = [];
  const corto = programarReinicioPorPausa({ plazoS: 10, salir: codigo => salidas.push(codigo), registrar: mensaje => mensajes.push(mensaje) });
  assert.equal(corto.alPausar({ tick: 5, motivo: 'disco lleno' }), true);
  assert.equal(corto.activo, true);
  assert.equal(corto.alPausar({ tick: 6, motivo: 'otra' }), false);
  t.mock.timers.tick(9999);
  assert.equal(salidas.length, 0);
  t.mock.timers.tick(1);
  assert.deepEqual([...salidas], [75]);
  assert.equal(corto.activo, false);
  assert.match(mensajes.join('\n'), /paso 5/);
  assert.match(mensajes.join('\n'), /disco lleno/);
  assert.match(mensajes.join('\n'), /salgo con 75/);
  assert.equal(corto.alPausar({ tick: 8, motivo: 'de nuevo' }), true);
  corto.cancelar();
  t.mock.timers.tick(20_000);
  assert.deepEqual([...salidas], [75]);
  assert.equal(corto.alPausar({}), false);

  const cancelable = programarReinicioPorPausa({ plazoS: 10, salir: codigo => salidas.push(codigo), registrar: () => {} });
  assert.equal(cancelable.alPausar({}), true);
  cancelable.cancelar();
  assert.equal(cancelable.activo, false);
  assert.equal(cancelable.alPausar({ tick: 1 }), false);
  t.mock.timers.tick(20_000);
  assert.deepEqual([...salidas], [75]);

  for (const plazo of [-5, Number.NaN, Number.POSITIVE_INFINITY]) {
    const raro = programarReinicioPorPausa({ plazoS: plazo, salir: codigo => salidas.push(codigo), registrar: () => {} });
    assert.equal(raro.alPausar({}), true, String(plazo));
    assert.equal(raro.activo, true);
    raro.cancelar();
    assert.equal(raro.activo, false);
  }
  t.mock.timers.tick(20_000);
  assert.deepEqual([...salidas], [75]);

  let reentrada = false;
  const reentrante = programarReinicioPorPausa({
    plazoS: 4,
    salir: () => { salidas.push(75); reentrada = reentrante.alPausar({ tick: 9, motivo: 'reentrada' }); },
    registrar: () => {},
  });
  reentrante.alPausar({ tick: 1, motivo: 'primero' });
  t.mock.timers.tick(4000);
  assert.equal(reentrada, true);
  assert.equal(reentrante.activo, true);
  reentrante.cancelar();

  const explosivo = programarReinicioPorPausa({ plazoS: 1, salir: () => { throw new Error('salir roto'); }, registrar: () => {} });
  explosivo.alPausar({});
  assert.throws(() => t.mock.timers.tick(1000), /salir roto/);
  assert.equal(explosivo.activo, false);
  explosivo.cancelar();
});

test('plazo 0 y un registrador que lanza no programan salida', () => {
  const salidas: number[] = [];
  const mensajes: string[] = [];
  const apagado = programarReinicioPorPausa({ plazoS: 0, salir: codigo => salidas.push(codigo), registrar: mensaje => mensajes.push(mensaje) });
  assert.equal(apagado.alPausar({}), false);
  assert.equal(apagado.activo, false);
  assert.match(mensajes.join('\n'), /paso \?/);
  assert.match(mensajes.join('\n'), /sin motivo/);
  assert.match(mensajes.join('\n'), /desactivado/);
  assert.equal(salidas.length, 0);
  const vistos: string[] = [];
  const previo = console.error;
  console.error = (mensaje?: unknown) => { vistos.push(String(mensaje)); };
  try {
    const porDefecto = programarReinicioPorPausa({ plazoS: 0, salir: codigo => salidas.push(codigo) });
    assert.equal(porDefecto.alPausar({ tick: 2, motivo: 'm' }), false);
  } finally { console.error = previo; }
  assert.match(vistos.join('\n'), /desactivado/);
  const roto = programarReinicioPorPausa({ plazoS: 30, salir: codigo => salidas.push(codigo), registrar: () => { throw new Error('bitácora'); } });
  assert.throws(() => roto.alPausar({ tick: 1, motivo: 'x' }), /bitácora/);
  assert.equal(roto.activo, false);
  roto.cancelar();
  assert.equal(salidas.length, 0);
});

test('acquireLock crea el directorio, es exclusivo y la liberación es idempotente', () => {
  conTemporal(dir => {
    const ruta = join(dir, 'anidado', 'world.lock');
    const soltar = acquireLock(ruta);
    assert.equal(statSync(join(dir, 'anidado')).mode & 0o700, 0o700);
    assert.equal(statSync(ruta).isFile(), true);
    assert.throws(() => acquireLock(ruta), /Another service instance is using this world/);
    soltar();
    soltar();
    const segundo = acquireLock(ruta);
    const otra = acquireLock(join(dir, 'otro.lock'));
    otra();
    segundo();
    const corrupto = join(dir, 'corrupto.lock');
    writeFileSync(corrupto, 'esto no es sqlite');
    assert.throws(() => acquireLock(corrupto), /Another service instance is using this world/);
    const padre = join(dir, 'archivo');
    writeFileSync(padre, 'x');
    assert.throws(() => acquireLock(join(padre, 'world.lock')));
  });
});

test('deploymentParams pisa solo lo nombrado y rechaza carta inválida', () => {
  assert.equal(PRODUCTION_PARAMS, 'persistencia.cadaTicks=100,persistencia.ventanaEventosTicks=24000');
  const base = parseParams('agua.cuencas=0.2,persistencia.paginasSucias=true,social.maxComunidades=8');
  const desplegado = deploymentParams(base, 'persistencia.cadaTicks=80,persistencia.cadaTicks=7,motor.gpu=[0,1]');
  assert.equal(base.agua.cuencas, 0.2);
  assert.equal(base.persistencia.cadaTicks, 1);
  assert.equal(Object.isFrozen(desplegado), true);
  assert.notEqual(desplegado, base);
  assert.equal(desplegado.agua.cuencas, 0.2);
  assert.equal(desplegado.social.maxComunidades, 8);
  assert.equal(desplegado.persistencia.cadaTicks, 7);
  assert.equal(desplegado.persistencia.ventanaEventosTicks, 24000);
  assert.equal(desplegado.persistencia.paginasSucias, true);
  assert.deepEqual(desplegado.motor.gpu, [0, 1]);
  assert.equal(deploymentParams(base, '').persistencia.cadaTicks, 100);
  assert.equal(deploymentParams(base, '   ').persistencia.cadaTicks, 100);
  assert.equal(deploymentParams(base, 'poblacion.natalidadVecindad= true ').poblacion.natalidadVecindad, true);
  conEntorno({ CARTA_PARAMS: 'persistencia.cadaTicks=40' }, () => {
    assert.equal(deploymentParams(base).persistencia.cadaTicks, 40);
    assert.equal(deploymentParams(base, 'persistencia.cadaTicks=9').persistencia.cadaTicks, 9);
  });
  for (const malo of ['no.existe=1', 'persistencia.cadaTicks=0', 'persistencia.cadaTicks=abc', 'agua.cuencas=0', 'agua.cuencas=2', 'poblacion.natalidadVecindad=yes', 'motor.gpu=[0,0]', 'v23.duenos=true', '{', '{"persistencia":{"cadaTicks":50}}']) {
    assert.throws(() => deploymentParams(base, malo), /Parámetro|Valor|Interruptores|Formato|JSON/, malo);
  }
});

test('paramsNuevosDeDespliegue elige host, hardware completo o mundo abierto, y la carta manda', () => {
  conEntorno({ CARTA_PARAMS: undefined, CARTA_OPEN_WORLD: undefined, CARTA_FULL_HARDWARE: undefined }, () => {
    const nuevo = paramsNuevosDeDespliegue();
    assert.equal(nuevo.persistencia.cadaTicks, 100);
    assert.equal(nuevo.persistencia.ventanaEventosTicks, 24000);
    assert.equal(nuevo.agua.cuencas, DEFAULT_PARAMS.agua.cuencas);
    assert.deepEqual(nuevo.motor, DEFAULT_PARAMS.motor);
    assert.equal(nuevo.limites.chunks, hostLimits(hostMemory()).chunks);
    assert.equal(nuevo.v23.fotograma, false);
  });
  conEntorno({ CARTA_FULL_HARDWARE: '1', CARTA_OPEN_WORLD: undefined, CARTA_PARAMS: undefined }, () => {
    const hardware = detectHostHardware();
    const completo = paramsNuevosDeDespliegue();
    assert.equal(completo.motor.hilos, Math.min(512, Math.max(1, hardware.cpuThreads)));
    assert.deepEqual(completo.motor.gpu, hardware.cudaDevices);
    assert.equal(completo.agua.cuencas, DEFAULT_PARAMS.agua.cuencas);
    assert.equal(completo.persistencia.cadaTicks, 100);
  });
  conEntorno({ CARTA_OPEN_WORLD: '1', CARTA_FULL_HARDWARE: '1', CARTA_PARAMS: 'social.maxComunidades=3,persistencia.cadaTicks=50' }, () => {
    const abierto = paramsNuevosDeDespliegue();
    assert.equal(abierto.agua.cuencas, 0.36);
    assert.equal(abierto.social.maxComunidades, 3);
    assert.equal(abierto.persistencia.cadaTicks, 50);
    assert.equal(abierto.persistencia.ventanaEventosTicks, 24000);
    assert.equal(abierto.poblacion.natalidadVecindad, true);
  });
  conEntorno({ CARTA_OPEN_WORLD: 'true', CARTA_FULL_HARDWARE: '1 ', CARTA_PARAMS: undefined }, () => {
    const normal = paramsNuevosDeDespliegue();
    assert.equal(normal.agua.cuencas, DEFAULT_PARAMS.agua.cuencas);
    assert.deepEqual(normal.motor, DEFAULT_PARAMS.motor);
  });
  conEntorno({ CARTA_OPEN_WORLD: '1', CARTA_FULL_HARDWARE: '1', CARTA_PARAMS: 'v23.fotograma=true' }, () => {
    const heredado = paramsNuevosDeDespliegue();
    assert.equal(heredado.v23.fotograma, true);
    assert.equal(heredado.motor.hilos, 1);
    assert.deepEqual(heredado.motor.gpu, []);
    assert.equal(heredado.agua.cuencas, 0.36);
    assert.equal(heredado.limites.chunks, hostLimits(hostMemory()).chunks);
  });
  conEntorno({ CARTA_OPEN_WORLD: undefined, CARTA_FULL_HARDWARE: '1', CARTA_PARAMS: 'v23.fotograma=true' }, () => {
    const sinDespacho = paramsNuevosDeDespliegue();
    assert.equal(sinDespacho.v23.fotograma, true);
    assert.deepEqual(sinDespacho.motor, DEFAULT_PARAMS.motor);
    assert.equal(sinDespacho.agua.cuencas, DEFAULT_PARAMS.agua.cuencas);
  });
  conEntorno({ CARTA_PARAMS: 'no.existe=1', CARTA_OPEN_WORLD: undefined, CARTA_FULL_HARDWARE: undefined }, () => {
    assert.throws(() => paramsNuevosDeDespliegue(), /desconocido|Parámetro/);
  });
  assert.equal(process.env.CARTA_PARAMS, undefined);
  assert.equal(process.env.CARTA_OPEN_WORLD, undefined);
  assert.equal(process.env.CARTA_FULL_HARDWARE, undefined);
  assert.ok(cartaEncendida('duenos').includes('v23.duenos=true'));
  assert.throws(() => deploymentParams(DEFAULT_PARAMS, cartaEncendida('duenos').replace('v23.materia=true,', '')), /exige/);
});

test('readWorldInstance, writeWorldInstance y ensureWorldInstance conservan un UUID v4 y revierten lo inválido', () => {
  conTemporal(dir => {
    const db = baseMetadata(join(dir, 'world.sqlite'));
    let primerId = '';
    try {
      assert.equal(readWorldInstance(db), null);
      assert.equal(db.isTransaction, false);
      const alta = writeWorldInstance(db);
      assert.equal(alta.changes, 1);
      assert.equal(validWorldInstanceId(alta.instanceId), true);
      assert.equal(readWorldInstance(db), alta.instanceId);
      assert.deepEqual(writeWorldInstance(db), { instanceId: alta.instanceId, changes: 0 });
      assert.equal(ensureWorldInstance(db), alta.instanceId);
      assert.equal(db.isTransaction, false);
      primerId = alta.instanceId;
    } finally { db.close(); }

    const otra = baseMetadata(join(dir, 'otra.sqlite'));
    try {
      const id = ensureWorldInstance(otra);
      assert.equal(validWorldInstanceId(id), true);
      assert.notEqual(id, primerId);
    } finally { otra.close(); }

    const fija = baseMetadata(join(dir, 'fija.sqlite'));
    try {
      fija.prepare('INSERT INTO main.metadata(key,value) VALUES(?,?)').run('world-instance-id', ID_VALIDO);
      assert.equal(readWorldInstance(fija), ID_VALIDO);
      assert.deepEqual(writeWorldInstance(fija), { instanceId: ID_VALIDO, changes: 0 });
      assert.equal(ensureWorldInstance(fija), ID_VALIDO);
    } finally { fija.close(); }

    const fresca = baseMetadata(join(dir, 'fresca.sqlite'));
    try {
      const id = ensureWorldInstance(fresca);
      assert.notEqual(id, ID_VALIDO);
      assert.equal(readWorldInstance(fresca), id);
    } finally { fresca.close(); }

    for (const [indice, malo] of ['ROTO', ID_VALIDO.toUpperCase(), 'abcdefab-cdef-5abc-8def-0123456789ab', 'abcdefab-cdef-4abc-cdef-0123456789ab', `${ID_VALIDO} `, '', '11111111-1111-4111-8111-111111111111; DROP TABLE metadata'].entries()) {
      const rota = baseMetadata(join(dir, `rota-${indice}.sqlite`));
      try {
        rota.prepare('INSERT INTO main.metadata(key,value) VALUES(?,?)').run('world-instance-id', malo);
        assert.throws(() => readWorldInstance(rota), /Explicit recovery required/);
        assert.throws(() => ensureWorldInstance(rota), /Explicit recovery required/);
        assert.equal(rota.isTransaction, false);
        assert.equal((rota.prepare('SELECT value FROM main.metadata WHERE key=?').get('world-instance-id') as { value: unknown }).value, malo);
      } finally { rota.close(); }
    }

    const numero = baseMetadata(join(dir, 'numero.sqlite'));
    try {
      numero.prepare('INSERT INTO main.metadata(key,value) VALUES(?,?)').run('world-instance-id', 4);
      assert.throws(() => readWorldInstance(numero), /Explicit recovery required/);
    } finally { numero.close(); }

    const nulo = baseMetadata(join(dir, 'nulo.sqlite'));
    try {
      nulo.prepare('INSERT INTO main.metadata(key,value) VALUES(?,?)').run('world-instance-id', null);
      assert.throws(() => readWorldInstance(nulo), /Explicit recovery required/);
    } finally { nulo.close(); }

    const aborta = baseMetadata(join(dir, 'aborta.sqlite'));
    try {
      aborta.exec("CREATE TRIGGER grok_aborta BEFORE INSERT ON metadata BEGIN SELECT RAISE(ABORT, 'alta rechazada'); END;");
      assert.throws(() => ensureWorldInstance(aborta), /alta rechazada/);
      assert.equal(aborta.isTransaction, false);
      assert.equal(readWorldInstance(aborta), null);
    } finally { aborta.close(); }

    const sinTabla = new DatabaseSync(join(dir, 'vacia.sqlite'));
    try {
      assert.throws(() => readWorldInstance(sinTabla), /no such table/);
      assert.throws(() => ensureWorldInstance(sinTabla), /no such table/);
      assert.equal(sinTabla.isTransaction, false);
    } finally { sinTabla.close(); }
  });
});

test('el muestreador rechaza fracciones y pasos ilegales y acredita sin tocar el mundo', async () => {
  for (const fraccion of [0, -0.1, 1.0000001, Number.NaN, Number.POSITIVE_INFINITY]) {
    await conTemporalAsync(async dir => {
      assert.throws(() => new Muestreador({ directorio: dir, fraccionPaso: fraccion }), RangeError, String(fraccion));
    });
  }
  await conTemporalAsync(async dir => {
    const { mundo } = mundoMinimo();
    const muestreador = new Muestreador({ directorio: dir, fraccionPaso: 1, commit: 'grok' });
    assert.equal(muestreador.fichero, join(dir, 'diagnostico', 'invariantes.jsonl'));
    assert.equal(muestreador.resumen().historialBitacora, 'completo');
    assert.equal(muestreador.quiereMuestra(0), false);
    assert.equal(muestreador.quiereMuestra(0, -10), false);
    for (const paso of [-1, Number.NaN, Number.POSITIVE_INFINITY]) {
      assert.throws(() => muestreador.acumularPaso(paso), RangeError, String(paso));
      assert.throws(() => muestreador.paso(mundo, paso), RangeError, String(paso));
    }
    muestreador.acumularPaso(0);
    muestreador.acumularPaso(-0);
    assert.equal(muestreador.quiereMuestra(0), false);
    assert.deepEqual(muestreador.paso(mundo, 0), []);
    muestreador.acumularPaso(100);
    assert.equal(muestreador.quiereMuestra(mundo.tick), true);
    assert.deepEqual(muestreador.paso(mundo, 0), []);
    const vacio = mundoMinimo(1, []);
    assert.doesNotThrow(() => muestreador.paso(vacio.mundo, 20));
    await muestreador.vaciar();
  });
});

test('el paso anota violaciones sin mutar el mundo, respeta el tick y rebobina la cadencia', async () => {
  await conTemporalAsync(async dir => {
    const hecho = mundoMinimo();
    hecho.people.push(
      { id: 'cerca', x: 0, y: 0, energy: 1, hunger: 0, thirst: 0, fatigue: 0, communityId: null },
      { id: 'lejos', x: 10_000, y: 10_000, energy: 1, hunger: 0, thirst: 0, fatigue: 0, communityId: null },
    );
    hecho.animals.push({ id: 'a-cerca', x: 1, y: 1, health: 1, energy: 1 }, { id: 'a-lejos', x: 9_000, y: 1, health: 1, energy: 1 });
    hecho.structures.push({ id: 's-cerca', x: 2, y: 2, condition: 1, water: 0, food: 0 });
    const llamadas: number[] = [];
    const contexto: Record<string, unknown> = { x: 4, y: 5, valor: Number.NaN, infinito: Number.POSITIVE_INFINITY, grande: 'x'.repeat(2000), muchos: Array.from({ length: 20 }, (_, i) => i) };
    let nido: unknown = { hoja: 1 };
    for (let i = 0; i < 8; i++) nido = { a: nido };
    contexto.nido = nido;
    contexto.yo = contexto;
    const quitar = registrar({
      id: 'grok.bitacora', carril: 'grok', gravedad: 'blanda', cadaTicks: 5, alcance: 'global',
      comprobar: mundo => {
        llamadas.push(mundo.tick);
        return [{ id: 'otro', gravedad: 'dura', tick: -1, detalle: 'inyectada', contexto, muestra: 7n }];
      },
    });
    const muestreador = new Muestreador({ directorio: dir, fraccionPaso: 1, commit: 'abc123' });
    try {
      const antes = JSON.stringify({ tick: hecho.mundo.tick, personas: hecho.people.map(p => p.id), teselas: hecho.tiles.length });
      hecho.mundo.tick = 1;
      const primeras = muestreador.paso(hecho.mundo, 1000);
      assert.equal(JSON.stringify({ tick: hecho.mundo.tick, personas: hecho.people.map(p => p.id), teselas: hecho.tiles.length }), antes.replace('"tick":0', '"tick":1'));
      assert.equal(muestreador.paso(hecho.mundo, 1000).length, 0);
      hecho.mundo.tick = 2;
      muestreador.paso(hecho.mundo, 1000);
      assert.deepEqual(llamadas, [1]);
      hecho.mundo.tick = 1;
      muestreador.paso(hecho.mundo, 1000);
      assert.deepEqual(llamadas, [1, 1]);
      assert.ok(primeras.some(v => v.id === 'grok.bitacora' && v.gravedad === 'blanda' && v.tick === 1));
      await muestreador.vaciar();
      const linea = readFileSync(muestreador.fichero, 'utf8').trim().split('\n').map(texto => JSON.parse(texto) as { commit: string; reglas: number; hilos: number; gpu: number[]; violacion: { id: string; gravedad: string; contexto: { valor: string; infinito: string; grande: string; yo: string; nido: { a: unknown }; muchos: number[] }; muestra: string }; entorno: { semilla: number; poblacion: number; centro: { x: number; y: number }; personas: { id: string }[]; animales: { id: string }[]; estructuras: { id: string }[] } }).find(fila => fila.violacion.id === 'grok.bitacora');
      assert.ok(linea);
      assert.equal(linea.commit, 'abc123');
      assert.equal(linea.reglas, 3);
      assert.equal(linea.hilos, DEFAULT_PARAMS.motor.hilos);
      assert.deepEqual(linea.gpu, []);
      assert.equal(linea.violacion.gravedad, 'blanda');
      assert.equal(linea.violacion.contexto.valor, 'NaN');
      assert.equal(linea.violacion.contexto.infinito, 'Infinity');
      assert.equal(linea.violacion.contexto.grande.length, 1000);
      assert.equal(linea.violacion.contexto.yo, '[circular]');
      assert.equal(linea.violacion.contexto.muchos.length, 16);
      assert.equal(linea.violacion.muestra, '7');
      assert.equal(JSON.stringify(linea.violacion.contexto.nido).includes('[omitido]'), true);
      assert.equal(linea.entorno.semilla, 51926);
      assert.equal(linea.entorno.poblacion, 2);
      assert.deepEqual(linea.entorno.centro, { x: 4, y: 5 });
      assert.deepEqual(linea.entorno.personas.map(p => p.id), ['cerca']);
      assert.deepEqual(linea.entorno.animales.map(a => a.id), ['a-cerca']);
      assert.deepEqual(linea.entorno.estructuras.map(s => s.id), ['s-cerca']);
      const resumen = muestreador.resumen();
      assert.ok(resumen.blandas24h >= 1);
      assert.equal(resumen.pendientesBitacora, 0);
      assert.equal(resumen.historialBitacora, 'completo');
      assert.ok(resumen.fraccionMedida > 0);
    } finally {
      quitar();
      await muestreador.vaciar().catch(() => undefined);
    }
  });
});

test('recuperacion, regiones, deuda y bitácora llena se observan y no dejan escrituras colgadas', async () => {
  await conTemporalAsync(async dir => {
    const regiones = new Set<string>();
    const quitarRegion = registrar({
      id: 'grok.regiones', carril: 'grok', gravedad: 'dura', cadaTicks: 1, alcance: 'region',
      comprobar: (_mundo, region) => { regiones.add(`${region?.chunkX},${region?.chunkY}`); return []; },
    });
    const quitarLento = registrar({
      id: 'grok.lento', carril: 'grok', gravedad: 'dura', cadaTicks: 10_000, alcance: 'global',
      comprobar: () => {
        const inicio = performance.now();
        let n = 0;
        while (performance.now() - inicio < 20) n += 1;
        assert.ok(n > 0);
        return [];
      },
    });
    const { mundo } = mundoMinimo(0, [
      { x: 0, y: 0, food: 1, moisture: 1, vegetation: 1, fauna: 0 },
      { x: CHUNK_SIZE, y: CHUNK_SIZE * 2, food: 1, moisture: 1, vegetation: 1, fauna: 0 },
    ]);
    const muestreador = new Muestreador({ directorio: dir, fraccionPaso: 1 });
    try {
      muestreador.recuperacion(mundo, 4, 9, { motivo: 'disco', intentos: 2, hilosEnEjecucion: 1, gpuEstado: ['ok', 'cpu'] });
      mundo.tick = 1;
      muestreador.paso(mundo, 1000);
      await muestreador.vaciar();
      assert.ok(regiones.has('0,0'));
      assert.ok(regiones.has('1,2'));
      const resumen = muestreador.resumen();
      assert.ok(resumen.duras24h >= 1);
      assert.ok(resumen.deudaMs > 0);
      const texto = readFileSync(muestreador.fichero, 'utf8');
      assert.match(texto, /motor\.recuperacion/);
      assert.match(texto, /disco/);
      const reabierto = new Muestreador({ directorio: dir });
      await reabierto.vaciar();
      assert.ok(reabierto.resumen().duras24h >= 1);
    } finally {
      quitarRegion();
      quitarLento();
      await muestreador.vaciar().catch(() => undefined);
    }
  });
});

test('la bitácora rota, restaura cortes y omisiones, y difiere cuando la cola no da abasto', async () => {
  await conTemporalAsync(async dir => {
    const ahora = new Date().toISOString();
    const vieja = new Date(Date.now() - 48 * 60 * 60 * 1000).toISOString();
    mkdirSync(join(dir, 'diagnostico'));
    const fichero = join(dir, 'diagnostico', 'invariantes.jsonl');
    const reciente = { t: ahora, violacion: { id: 'grok.previa', gravedad: 'dura' }, omitidas: { duras: 3, blandas: 2.5 } };
    const antigua = { t: vieja, violacion: { id: 'grok.vieja', gravedad: 'blanda' }, omitidas: { blandas: 4 } };
    const haceUnSegundo = new Date(Date.now() - 1000).toISOString();
    writeFileSync(fichero, `${JSON.stringify(antigua)}\n\n${JSON.stringify(reciente)}\n{cortado`);
    writeFileSync(`${fichero}.1`, `${JSON.stringify({ t: haceUnSegundo, violacion: { id: 'grok.archivada', gravedad: 'blanda' }, omitidas: { blandas: 1 } })}\n`);
    const muestreador = new Muestreador({ directorio: dir, maxBitacoraBytes: 1500 });
    await muestreador.vaciar();
    assert.equal(muestreador.resumen().historialBitacora, 'parcial');
    assert.equal(muestreador.resumen().duras24h, 4);
    assert.equal(muestreador.resumen().blandas24h, 2);
    assert.equal(muestreador.resumen().ultimaViolacion, 'grok.previa');
    assert.match(muestreador.resumen().errorLecturaBitacora ?? '', /^$/);
    const { mundo } = mundoMinimo();
    for (let tick = 1; tick <= 12; tick++) {
      mundo.tick = tick;
      muestreador.paso(mundo, 1000);
      if (tick % 4 === 0) await muestreador.vaciar();
    }
    await muestreador.vaciar();
    const nombres = readdirSync(join(dir, 'diagnostico')).filter(nombre => nombre.startsWith('invariantes.jsonl'));
    assert.ok(nombres.length >= 2 && nombres.length <= 8, nombres.join(','));
    assert.equal(nombres.includes('invariantes.jsonl.8'), false);
    const manana = Date.now() + 90_000_000;
    const restaurado = new Muestreador({ directorio: dir });
    await restaurado.vaciar();
    assert.equal(restaurado.resumen().historialBitacora, 'parcial');
    const reloj = mock.method(Date, 'now', () => manana);
    try {
      const luego = restaurado.resumen();
      assert.equal(luego.historialBitacora, 'completo');
      assert.equal(luego.duras24h, 0);
      assert.equal(luego.blandas24h, 0);
      assert.equal(luego.errorLecturaBitacora, undefined);
    } finally { reloj.mock.restore(); }
  });

  await conTemporalAsync(async dir => {
    writeFileSync(join(dir, 'diagnostico'), 'bloqueo');
    const { mundo } = mundoMinimo();
    const muestreador = new Muestreador({ directorio: dir });
    mundo.tick = 1;
    muestreador.paso(mundo, 1000);
    await assert.rejects(muestreador.vaciar(), /EEXIST|EISDIR|ENOTDIR/);
    assert.ok(muestreador.resumen().errorBitacora);
    assert.ok(muestreador.resumen().registrosSinBitacora > 0);
  });

  await conTemporalAsync(async dir => {
    const quitar = registrar({
      id: 'grok.masiva', carril: 'grok', gravedad: 'dura', cadaTicks: 1, alcance: 'global',
      comprobar: mundo => Array.from({ length: 20 }, (_, i) => ({ id: 'grok.masiva', gravedad: 'dura' as const, tick: mundo.tick, detalle: `n${i}` })),
    });
    const { mundo } = mundoMinimo();
    const muestreador = new Muestreador({ directorio: dir, fraccionPaso: 1 });
    try {
      for (let tick = 1; tick <= 400 && muestreador.resumen().muestreosDiferidosPorBitacora === 0; tick++) {
        mundo.tick = tick;
        muestreador.paso(mundo, 1000);
      }
      assert.ok(muestreador.resumen().muestreosDiferidosPorBitacora > 0);
      assert.ok(muestreador.resumen().duras24h >= 20);
      await muestreador.vaciar();
      assert.equal(muestreador.resumen().pendientesBitacora, 0);
      const textos = [muestreador.fichero, ...[1, 2, 3, 4, 5, 6, 7].map(indice => `${muestreador.fichero}.${indice}`)]
        .filter(ruta => existsSync(ruta))
        .map(ruta => readFileSync(ruta, 'utf8'));
      const lineas = textos.join('\n').split('\n').filter(linea => linea.includes('grok.masiva'));
      assert.ok(lineas.length >= 8);
      const muestra = lineas.map(linea => JSON.parse(linea) as { omitidas?: { duras: number } }).find(fila => fila.omitidas);
      assert.equal(muestra?.omitidas?.duras, 12);
    } finally {
      quitar();
      await muestreador.vaciar().catch(() => undefined);
    }
  });
});

test('parseNvidiaSmiIndices y detectHostHardware acotan sondas rotas sin tocar la GPU', () => {
  assert.ok(NVIDIA_SMI_TIMEOUT_MS > 0 && NVIDIA_SMI_TIMEOUT_MS <= 5000);
  assert.deepEqual(parseNvidiaSmiIndices('2\n0\n2\n'), [0, 2]);
  assert.deepEqual(parseNvidiaSmiIndices(' 00 \r\n 01, 00 '), [0, 1]);
  assert.deepEqual(parseNvidiaSmiIndices(''), []);
  assert.deepEqual(parseNvidiaSmiIndices('   \n\t '), []);
  assert.deepEqual(parseNvidiaSmiIndices(null), []);
  assert.deepEqual(parseNvidiaSmiIndices(undefined), []);
  assert.deepEqual(parseNvidiaSmiIndices(`no\n${'9'.repeat(40)}\n-1\n1.5`), []);
  const torre = detectHostHardware(SONDA);
  assert.deepEqual(torre, { cpuThreads: 8, totalRamBytes: 32 * GiB, cudaDevices: [0, 2] });
  let consultas = 0;
  assert.deepEqual(detectHostHardware({ cpuThreads: () => 3.9, totalRamBytes: () => 10.8, nvrtcAvailable: () => false, nvidiaSmi: () => { consultas += 1; return '0'; } }), { cpuThreads: 3, totalRamBytes: 10, cudaDevices: [] });
  assert.equal(consultas, 0);
  assert.deepEqual(detectHostHardware({ cpuThreads: () => 0.2, totalRamBytes: () => 0, nvrtcAvailable: () => false }), { cpuThreads: 1, totalRamBytes: 0, cudaDevices: [] });
  assert.deepEqual(detectHostHardware({ cpuThreads: () => Number.POSITIVE_INFINITY, totalRamBytes: () => Number.NaN, nvrtcAvailable: () => true, nvidiaSmi: () => null }), { cpuThreads: 1, totalRamBytes: 0, cudaDevices: [] });
  assert.deepEqual(detectHostHardware({ cpuThreads: () => 4, totalRamBytes: () => 100, nvrtcAvailable: () => true, nvidiaSmi: () => { throw new Error('ENOENT'); } }).cudaDevices, []);
  assert.throws(() => detectHostHardware({ cpuThreads: () => 2, totalRamBytes: () => 1, nvrtcAvailable: () => { throw new Error('nvrtc roto'); } }), /nvrtc roto/);
  const real = detectHostHardware();
  assert.ok(real.cpuThreads >= 1);
  assert.ok(real.totalRamBytes >= 0);
  assert.deepEqual(real.cudaDevices, [...real.cudaDevices].sort((a, b) => a - b));
  assert.equal(new Set(real.cudaDevices).size, real.cudaDevices.length);
});

test('recommendedMotorForHost, hostLimits y la reserva de materia aguantan extremos', () => {
  assert.equal(BYTES_PER_ACTIVE_TILE, 2000);
  assert.equal(HOST_RAM_SHARE, 0.5);
  assert.equal(HEAP_SHARE, 0.6);
  const hw: HostHardware = { cpuThreads: 32.9, totalRamBytes: -1, cudaDevices: [2, 2, -1, 1.5, 0] };
  assert.deepEqual(recommendedMotorForHost(hw), { hilos: 32, gpu: [2, 0], soaTerreno: true, particionarPersonas: true, clonPorPaso: true });
  assert.deepEqual(hw.cudaDevices, [2, 2, -1, 1.5, 0]);
  assert.equal(recommendedMotorForHost({ cpuThreads: 513, totalRamBytes: 1, cudaDevices: [] }).hilos, 512);
  assert.equal(recommendedMotorForHost({ cpuThreads: Number.NaN, totalRamBytes: 1, cudaDevices: [] }).hilos, 1);
  assert.equal(recommendedMotorForHost({ cpuThreads: 3.2, totalRamBytes: 1, cudaDevices: [] }).particionarPersonas, false);
  assert.equal(recommendedMotorForHost({ cpuThreads: 1, totalRamBytes: 1, cudaDevices: [0] }).soaTerreno, true);
  assert.equal(recommendedMotorForHost({ cpuThreads: 1, totalRamBytes: 1, cudaDevices: [] }).soaTerreno, false);
  const memoria: HostMemory = { fisicaBytes: 128 * GiB, heapBytes: 4 * GiB, cgroupBytes: 8 * GiB };
  const esperado = Math.floor(presupuesto(memoria) / (BYTES_PER_ACTIVE_TILE * CHUNK_SIZE * CHUNK_SIZE));
  const limites = hostLimits(memoria);
  assert.equal(limites.chunks, Math.max(DEFAULT_PARAMS.limites.chunks, esperado));
  assert.equal(limites.teselasActivas, limites.chunks * CHUNK_SIZE * CHUNK_SIZE);
  assert.equal(limites.comunidades, limites.teselasActivas);
  assert.equal(limites.fauna, limites.teselasActivas * 6);
  for (const rota of [
    { fisicaBytes: Number.NaN, heapBytes: Number.NaN },
    { fisicaBytes: 0, heapBytes: 0, cgroupBytes: 0 },
    { fisicaBytes: -5, heapBytes: Number.POSITIVE_INFINITY, cgroupBytes: Number.NEGATIVE_INFINITY },
  ] as HostMemory[]) {
    assert.equal(hostLimits(rota).chunks, DEFAULT_PARAMS.limites.chunks, JSON.stringify(rota));
  }
  const soloCgroup: HostMemory = { fisicaBytes: 0, heapBytes: 64 * GiB, cgroupBytes: 8 * GiB };
  assert.equal(hostLimits(soloCgroup).chunks, Math.max(DEFAULT_PARAMS.limites.chunks, Math.floor(presupuesto(soloCgroup) / (BYTES_PER_ACTIVE_TILE * 256))));
  const conFauna = parseParams('v23.materia=true,v23.natalidad=true,v23.cuerpos=true,v23.fauna=true');
  assert.equal(hostLimits(memoria, conFauna).fauna, conFauna.limites.fauna);
  assert.equal(hostLimits(memoria, conFauna).comunidades, hostLimits(memoria).teselasActivas);
  const conComunidades = parseParams('v23.comunidades=true');
  assert.equal(hostLimits(memoria, conComunidades).comunidades, conComunidades.limites.comunidades);
  const resuelto = hostParams(conComunidades, memoria);
  assert.equal(resuelto.limites.chunks, hostLimits(memoria, conComunidades).chunks);
  assert.equal(resuelto.limites.aplicacion, conComunidades.limites.aplicacion);
  assert.deepEqual(resuelto.motor, conComunidades.motor);
  assert.equal(Object.isFrozen(resuelto), true);
  const nodo = 16 * GiB;
  assert.equal(reservaMateriaHost({ fisicaBytes: 125 * GiB }, 'x64', nodo), RESERVA_LOTES_MAXIMA);
  assert.equal(reservaMateriaHost({ fisicaBytes: 125 * GiB }, 'arm64', nodo), RESERVA_LOTES_MAXIMA);
  assert.equal(reservaMateriaHost({ fisicaBytes: 125 * GiB }, 'ia32', nodo), RESERVA_LOTES_HISTORICA);
  assert.equal(reservaMateriaHost({ fisicaBytes: Number.NaN }, 'x64', nodo), RESERVA_LOTES_HISTORICA);
  assert.equal(reservaMateriaHost({ fisicaBytes: 125 * GiB, cgroupBytes: 0 }, 'x64', nodo), RESERVA_LOTES_MAXIMA);
  assert.equal(reservaMateriaHost({ fisicaBytes: 125 * GiB, cgroupBytes: -1 }, 'x64', nodo), RESERVA_LOTES_MAXIMA);
  assert.equal(reservaMateriaHost({ fisicaBytes: 125 * GiB }, 'x64', 0), RESERVA_LOTES_HISTORICA);
  assert.equal(reservaMateriaHost({ fisicaBytes: 125 * GiB }, 'x64', 1.5), RESERVA_LOTES_HISTORICA);
  const bytesPorLote = 148 + DESBORDES_POR_LOTE * 20;
  const intermedia = reservaMateriaHost({ fisicaBytes: 125 * GiB, cgroupBytes: 36 * GiB }, 'x64', nodo);
  assert.equal(intermedia, Math.floor(36 * GiB / (8 * bytesPorLote * LOTES_POR_BLOQUE)) * LOTES_POR_BLOQUE);
  assert.equal(intermedia % LOTES_POR_BLOQUE, 0);
  assert.equal(reservaMateriaHost({ fisicaBytes: 125 * GiB }, 'x64', 120 * (RESERVA_LOTES_HISTORICA + LOTES_POR_BLOQUE + 1)), RESERVA_LOTES_HISTORICA + LOTES_POR_BLOQUE);
  const config = motorConfig(4, { CARTA_MOTOR_HILOS: '2' }, { fisicaBytes: 125 * GiB });
  const reserva = reservaMateriaHost({ fisicaBytes: 125 * GiB });
  if (reserva > RESERVA_LOTES_HISTORICA) assert.equal(config.reservaLotesMateria, reserva);
  else assert.equal(config.reservaLotesMateria, undefined);
  assert.ok(bufferConstants.MAX_LENGTH > 0);
});

test('cgroupMemory toma el mínimo de la cadena y descarta lecturas que no son un tope', t => {
  const servicio = '/user.slice/user-1000.slice/app.slice/atlas.service';
  const casos: { limites: Record<string, string>; esperado: number | undefined; self?: string }[] = [
    { limites: { [servicio.slice(1)]: `${8 * GiB}\n` }, esperado: 8 * GiB },
    { limites: { 'user.slice/user-1000.slice': `  ${6 * GiB}  \n`, [servicio.slice(1)]: `${12 * GiB}\n` }, esperado: 6 * GiB },
    { limites: { 'user.slice': 'max\n', [servicio.slice(1)]: 'max\n' }, esperado: undefined },
    { limites: { [servicio.slice(1)]: '0\n' }, esperado: undefined },
    { limites: { [servicio.slice(1)]: '-4\n' }, esperado: undefined },
    { limites: { [servicio.slice(1)]: 'NaN\n' }, esperado: undefined },
    { limites: { [servicio.slice(1)]: 'Infinity\n' }, esperado: undefined },
    { limites: { [servicio.slice(1)]: '\n' }, esperado: undefined },
    { limites: { [servicio.slice(1)]: '1e3\n' }, esperado: 1000 },
  ];
  for (const caso of casos) {
    const arbol = cgroupDe(t, servicio, caso.limites);
    assert.equal(cgroupMemory(arbol.mount, arbol.self), caso.esperado, JSON.stringify(caso.limites));
  }
  const v1 = cgroupDe(t, servicio, { [servicio.slice(1)]: `${2 * GiB}\n` });
  writeFileSync(v1.self, `12:memory:${servicio}\n`);
  assert.equal(cgroupMemory(v1.mount, v1.self), undefined);
  writeFileSync(v1.self, '0::relativo\n');
  assert.equal(cgroupMemory(v1.mount, v1.self), undefined);
  writeFileSync(v1.self, '\n');
  assert.equal(cgroupMemory(v1.mount, v1.self), undefined);
  assert.equal(cgroupMemory(v1.mount, join(v1.raiz, 'no-existe')), undefined);
  const real = cgroupMemory();
  assert.ok(real === undefined || (Number.isFinite(real) && real > 0));
  const vista = hostMemory();
  assert.equal(vista.cgroupBytes, real);
  assert.ok(vista.fisicaBytes > 0);
  assert.ok(vista.heapBytes > 0);
});

test('motorConfig enciende solo el despacho pedido y rechaza grupos o hilos imposibles', () => {
  const memoria = MEMORIA_PEQUEÑA;
  assert.deepEqual(motorConfig(undefined, {}, memoria), {
    hilos: 1, gpu: [], decisionGpu: 'siempre', verificar: false, semilla: null,
  });
  const automatico = motorConfig(0, { CARTA_MOTOR_HILOS: ' auto ', CARTA_MOTOR_GPU: '2, 0, 2' }, memoria);
  assert.equal(automatico.hilos, 'auto');
  assert.deepEqual(automatico.gpu, [2, 0]);
  assert.equal(automatico.semilla, 0);
  assert.ok(automatico.auto);
  const medidas = new Map<number, number>([[1, 10], [2, 50], [4, 49], [9, 1], [0, 99], [3.5, 80]]);
  assert.equal(automatico.auto.elegir(medidas), hilosAuto(medidas, automatico.auto.maximo));
  assert.equal(automatico.auto.elegir(new Map()), automatico.auto.maximo);
  assert.equal(motorConfig(7, { CARTA_MOTOR_HILOS: '  ', CARTA_MOTOR_GPU: '' }, memoria).hilos, 1);
  assert.equal(motorConfig(7, { CARTA_MOTOR_HILOS: ' 6 ' }, memoria).hilos, 6);
  const corte = { CARTA_MOTOR_HILOS: '8', CARTA_CORTE_TRANSFERIBLE: '1' };
  const completo = motorConfig(7, {
    ...corte, CARTA_FAUNA_CORTE_SOMBRA: '1', CARTA_FAUNA_CORTE_DIRECTA: '1', CARTA_TESELAS_CORTE_DIRECTAS: '1',
    CARTA_FOTOGRAMA_DUENOS: '1', CARTA_PERSONAS_CORTE_DIRECTAS: '1', CARTA_SNAPSHOT_PESOS_SEPARADOS: '1',
    CARTA_BASE_PESOS_CORTE: '1', CARTA_GUARDADO_VIVO: '1', CARTA_MATERIA_FISICA_SEPARADA: '1',
  }, memoria);
  assert.equal(completo.instantaneaTransferible, true);
  assert.equal(completo.faunaCortePreparada, true);
  assert.equal(completo.faunaCorteDirecta, true);
  assert.equal(completo.teselasCorteDirectas, true);
  assert.equal(completo.emisionFotogramaDuenos, true);
  assert.equal(completo.personasCorteDirectas, true);
  assert.equal(completo.basePesosCorte, true);
  assert.equal(completo.confirmarGuardadoVivo, true);
  assert.equal(completo.materiaFisicaSeparada, true);
  assert.equal(motorConfig(7, { ...corte, CARTA_PERSONAS_CORTE_DIRECTAS: '1' }, memoria).personasCorteDirectas, undefined);
  assert.equal(motorConfig(7, { ...corte, CARTA_BASE_PESOS_CORTE: '1', CARTA_SNAPSHOT_PESOS_SEPARADOS: '1' }, memoria).basePesosCorte, undefined);
  assert.equal(motorConfig(7, { ...corte, CARTA_CORTE_TRANSFERIBLE: '0' }, memoria).instantaneaTransferible, undefined);
  for (const hilos of ['0', '00', '-1', '1.5', '+1', '1e2', '9007199254740992']) {
    assert.throws(() => motorConfig(7, { CARTA_MOTOR_HILOS: hilos }, memoria), /CARTA_MOTOR_HILOS/, hilos);
  }
  for (const gpu of ['-1', '0,', '0,,1', '0.5', '9007199254740992']) {
    assert.throws(() => motorConfig(7, { CARTA_MOTOR_GPU: gpu }, memoria), /CARTA_MOTOR_GPU/, gpu);
  }
  const grupos = motorConfig(7, {
    CARTA_MOTOR_HILOS: '8', CARTA_MOTOR_GPU: '0,1', CARTA_MOTOR_GPU_GRUPOS: ' [[0,1,2,3,4,6],[5,7]] ',
    CARTA_PERCEPCION_DUENOS: '1', CARTA_PERCEPCION_COSTE_DUENOS: '1',
  }, memoria);
  assert.deepEqual(grupos.gruposPercepcionGpu, [[0, 1, 2, 3, 4, 6], [5, 7]]);
  const baseGrupos = { CARTA_MOTOR_HILOS: '8', CARTA_MOTOR_GPU: '0,1', CARTA_PERCEPCION_DUENOS: '1', CARTA_PERCEPCION_COSTE_DUENOS: '1' };
  for (const mapa of ['[', 'null', '{"0":[0]}', '[[0]]', '[[0],[]]', '[[0],[0]]', '[[0],[8]]']) {
    assert.throws(() => motorConfig(7, { ...baseGrupos, CARTA_MOTOR_GPU_GRUPOS: mapa }, memoria), /CARTA_MOTOR_GPU_GRUPOS/, mapa);
  }
  assert.throws(() => motorConfig(7, { ...baseGrupos, CARTA_MOTOR_GPU_GRUPOS: '[[0,1,2,3,4,6],[5,7]]', CARTA_MOTOR_HILOS: 'auto' }, memoria), /explícito/);
  assert.throws(() => motorConfig(7, { ...baseGrupos, CARTA_MOTOR_GPU_GRUPOS: '[[0,1,2,3,4,6],[5,7]]', CARTA_PERCEPCION_DUENOS: '0' }, memoria), /CARTA_PERCEPCION_DUENOS/);
  assert.throws(() => motorConfig(7, { ...baseGrupos, CARTA_MOTOR_GPU_GRUPOS: '[[0,1,2,3,4,6],[5,7]]', CARTA_MOTOR_GPU: '0,0,1' }, memoria), /CARTA_MOTOR_GPU_GRUPOS/);
});

test('hostFullHardwareParams y hostOpenWorldParams componen motor, límites y leyes sin mutar la base', () => {
  const antes = DEFAULT_PARAMS.agua.cuencas;
  const completo = hostFullHardwareParams(DEFAULT_PARAMS, SONDA);
  assert.equal(DEFAULT_PARAMS.agua.cuencas, antes);
  assert.equal(completo.motor.hilos, 8);
  assert.deepEqual(completo.motor.gpu, [0, 2]);
  assert.equal(completo.motor.soaTerreno, true);
  assert.equal(completo.motor.particionarPersonas, true);
  assert.equal(completo.motor.clonPorPaso, true);
  assert.equal(completo.persistencia.cadaTicks, 100);
  assert.equal(completo.persistencia.ventanaEventosTicks, 24000);
  assert.equal(completo.persistencia.paginasSucias, DEFAULT_PARAMS.persistencia.paginasSucias);
  assert.equal(completo.limites.chunks, hostLimits(SONDA.memory()).chunks);
  const porRam = hostFullHardwareParams(DEFAULT_PARAMS, { cpuThreads: () => 4, totalRamBytes: () => 16 * GiB, nvrtcAvailable: () => false });
  assert.equal(porRam.motor.hilos, 4);
  assert.deepEqual(porRam.motor.gpu, []);
  assert.equal(porRam.limites.chunks, hostLimits({ ...hostMemory(), fisicaBytes: 16 * GiB }).chunks);
  const abierto = hostOpenWorldParams(DEFAULT_PARAMS, SONDA);
  assert.equal(abierto.agua.cuencas, 0.36);
  assert.equal(abierto.agua.memoria, 1);
  assert.equal(abierto.recursos.capacidadBosque, 0.74);
  assert.equal(abierto.recursos.capacidadPastizal, 0.52);
  assert.equal(abierto.recursos.capacidadOtros, 0.24);
  assert.equal(abierto.recursos.velocidadRegeneracion, 0.66);
  assert.equal(abierto.recursos.decaimientoFertilidad, 0.0022);
  assert.equal(abierto.poblacion.natalidadVecindad, true);
  assert.equal(abierto.poblacion.radioVecindadNatalidad, 16);
  assert.equal(abierto.social.radioConvivencia, 12);
  assert.equal(abierto.social.disolucion, 1);
  assert.equal(abierto.social.maxComunidades, 0);
  assert.equal(abierto.social.derivaCultural, 1);
  assert.equal(abierto.social.vinculoEncuentro, 1);
  assert.equal(abierto.social.acuerdosMateriales, true);
  assert.equal(abierto.conducta.aptitud, 0.85);
  assert.equal(abierto.conducta.politicaPeso, 0.8);
  assert.equal(abierto.conducta.politicaAutonomia, 0.65);
  assert.equal(abierto.conducta.aprendizajeCausal, true);
  assert.equal(abierto.fauna.contactoContinuo, true);
  assert.equal(abierto.fauna.reservaReproductiva, true);
  assert.equal(abierto.fauna.encuentroFertil, true);
  assert.equal(abierto.construccion.modular, true);
  assert.equal(abierto.construccion.poliminosYSinergia, true);
  assert.equal(abierto.terreno.caminosFisicos, true);
  assert.equal(abierto.quimica.emergente, true);
  assert.equal(abierto.ecologia.amplitudEstacional, 0.25);
  assert.equal(abierto.tecnologia.evitarNoOp, true);
  assert.equal(abierto.tecnologia.dosisCuanto, 100);
  assert.equal(abierto.tecnologia.mejoraLocal, 0.08);
  assert.equal(abierto.tecnologia.enfriamiento, 240);
  assert.equal(abierto.tecnologia.efectosHerramientas, true);
  assert.equal(abierto.motor.hilos, 8);
  const conMateria = hostOpenWorldParams(parseParams('v23.materia=true'), SONDA);
  assert.equal(conMateria.recursos.capacidadBosque, DEFAULT_PARAMS.recursos.capacidadBosque);
  assert.equal(conMateria.v23.materia, true);
  const duenos = hostOpenWorldParams(parseParams({ v23: escalon('duenos') }), { ...SONDA, cpuThreads: () => 1, nvrtcAvailable: () => false });
  assert.equal(duenos.motor.hilos, 1);
  assert.deepEqual(duenos.motor.gpu, []);
  assert.equal(duenos.poblacion.natalidadVecindad, false);
  assert.equal(duenos.social.radioConvivencia, 0);
  assert.equal(duenos.social.disolucion, 0);
  assert.equal(duenos.fauna.contactoContinuo, false);
  assert.equal(duenos.construccion.modular, false);
  assert.equal(duenos.quimica.emergente, false);
  assert.equal(duenos.tecnologia.evitarNoOp, false);
  assert.equal(duenos.tecnologia.efectosHerramientas, false);
  assert.equal(duenos.recursos.capacidadBosque, DEFAULT_PARAMS.recursos.capacidadBosque);
  assert.equal(DEFAULT_PARAMS.agua.cuencas, antes);
});
