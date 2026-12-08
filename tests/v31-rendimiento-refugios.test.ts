/** V31 frente 3 — obras: ninguna obra queda registrada sin una pieza asentada o en preparación. */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createApp } from '../src/server/app.js';
import { once } from 'node:events';
import { spawn } from 'node:child_process';
import { createServer } from 'node:net';
import { DatabaseSync } from 'node:sqlite';
import { mkdirSync, writeFileSync } from 'node:fs';
import { createWorkerGateway } from '../src/server/gateway.js';
import { anotarFalloGuardado, textoDeFallo, PAUSA_GUARDADO_MAX_S, PAUSA_GUARDADO_TOPE_S, programarReinicioPorPausa, resolverPausaGuardadoMaxS } from '../src/server/fallo-guardado.js';
import { Store } from '../src/server/store.js';
import { Rol, lotesDeRoles, type ArenaMateria } from '../src/world/materia/tipos.js';
import { materiaReal } from './lib/materia-real.js';
import { DEFAULT_PARAMS } from '../src/world/params.js';
import { escalon } from '../src/shared/interruptores.js';
import type { StructureView } from '../src/shared/life.js';
import { completeConstruction } from '../src/world/inventions.js';
import { loteDepositoObra, obraSinPieza, type EstadoObra } from '../src/world/materia/piezas.js';
import { ctxMateriaDe } from '../src/world/motor/acceso.js';
import { crearMotor } from '../src/world/motor/coordinador.js';
import { createWorld } from '../src/world/index.js';
import { parseParams } from '../src/world/params.js';
import { tileAt } from '../src/world/spatial.js';

function mundoConObra() {
  const mundo = createWorld(7, parseParams({ v23: escalon('obra') }));
  const motor = crearMotor(mundo, { hilos: 1, gpu: [], decisionGpu: 'siempre', verificar: false, semilla: 7 });
  motor.paso([]);
  return { mundo, motor, cerrar: () => motor.cerrar() };
}

const vacia = (id: string, x: number, y: number): StructureView & { obraMaterial: EstadoObra } => ({
  id, x, y, cells: [{ x, y }], blueprintId: 'blueprint-base', name: 'Obra', components: [], condition: 0, water: 0, food: 0, uses: 0,
  builtAt: 0, builderId: null, obraMaterial: { piezas: [], pendiente: null, agua: -1, comida: -1, terminada: false },
});

test('una obra que no llega a preparar su primera pieza no queda registrada', async t => {
  const { mundo, cerrar } = mundoConObra();
  t.after(cerrar);
  const persona = mundo.people.find(p => { const tile = tileAt(mundo, p); return tile && tile.terrain !== 'water' && tile.terrain !== 'shelter'; })!;
  const tile = tileAt(mundo, persona)!;
  // Hay cantera según la tesela, pero ninguna roca latente que arrancar: el arranque falla tras reservar la estructura.
  tile.stone = 3;
  const antes = mundo.structures.length;
  const obra = completeConstruction(mundo, persona, tile, e => ({ ...e, id: 'v31-prueba', tick: mundo.tick }));
  assert.equal(obra, null);
  assert.equal(mundo.structures.length, antes, 'no se añadió ninguna estructura');
  assert.equal(mundo.structures.filter(s => obraSinPieza(s)).length, 0);
});

test('el paso de las obras retira las obras sin pieza heredadas y no toca las que tienen pieza', async t => {
  const { mundo, motor, cerrar } = mundoConObra();
  t.after(cerrar);
  const libres = mundo.tiles.filter(x => x.terrain !== 'water' && x.terrain !== 'shelter' && !mundo.structures.some(s => s.x === x.x && s.y === x.y));
  const tile = libres.find(x => libres.some(y => y.x === x.x + 1 && y.y === x.y))!;
  const huerfana = vacia('structure-v31-huerfana', tile.x, tile.y);
  const enPreparacion = vacia('structure-v31-en-preparacion', tile.x + 1, tile.y);
  enPreparacion.obraMaterial.pendiente = { x: tile.x + 1, y: tile.y, lote: -1, proceso: null, trabajoJ: 0 };
  mundo.structures.push(huerfana, enPreparacion);
  assert.equal(obraSinPieza(huerfana), true);
  assert.equal(obraSinPieza(enPreparacion), false);
  const existentes = mundo.structures.filter(s => s !== huerfana).length;
  for (let i = 0; i < 12; i++) motor.paso([]);
  assert.equal(mundo.structures.includes(huerfana), false, 'la obra sin pieza se retira en el siguiente paso de obras');
  assert.equal(mundo.structures.includes(enPreparacion), true, 'una obra con pieza en preparación se conserva');
  assert.equal(mundo.structures.length, existentes);
});

test('un guardado rechazado deja su motivo completo en guardado-fallido.log junto al mundo', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'v31-fallo-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const store = new Store(join(dir, 'world.sqlite'));
  const app = createApp({ store, origin: 'http://127.0.0.1:1', password: 'v31-fallo-guardado-clave', manual: true, seed: 51926, params: DEFAULT_PARAMS });
  t.after(async () => { await app.close(); store.close(); });
  for (let n = 0; n < 3; n++) app.stepOnce();
  const registro = join(dir, 'guardado-fallido.log');
  assert.equal(existsSync(registro), false);
  store.save = () => { throw new Error('Estado de vida o estructuras inválido. Prueba V31.'); };
  const mudo = console.error; console.error = () => {};
  try { app.stepOnce(); } finally { console.error = mudo; }
  assert.equal(app.failed, true);
  assert.match(app.motivoPausa ?? '', /Prueba V31/);
  const texto = readFileSync(registro, 'utf8');
  assert.match(texto, /paso=\d+/);
  assert.match(texto, /Estado de vida o estructuras inválido\. Prueba V31\./);
  assert.match(texto, /at /, 'incluye la pila');
});

test('anotar un fallo en una base en memoria o ilegible no lanza', () => {
  assert.equal(anotarFalloGuardado(':memory:', 1, new Error('x')), undefined);
  assert.equal(anotarFalloGuardado('/no/existe/world.sqlite', 1, new Error('x')), undefined);
});

test('lotesPorRol da lo mismo que `lotes` rol a rol, también cuando no caben en el destino', t => {
  const m = materiaReal({ chunks: 1 });
  t.after(m.cerrar);
  const { arena } = m;
  const celdaA = 0, celdaB = 1, vacia = 2;
  const pedidos: [number, number][] = [[Rol.Objeto, celdaA], [Rol.Cadaver, celdaA], [Rol.Objeto, celdaA], [Rol.Pieza, celdaA], [Rol.Objeto, celdaA],
    [Rol.Suelo, celdaA], [Rol.Cadaver, celdaA], [Rol.Pieza, celdaB], [Rol.Objeto, celdaB]];
  for (const [rol, celda] of pedidos) arena.nuevo(rol as never, celda, 0);
  const roles = [Rol.Objeto, Rol.Cadaver, Rol.Pieza] as const;
  for (const celda of [celdaA, celdaB, vacia, 1e9, -1]) {
    for (const capacidad of [32, 2, 0]) {
      const destinos = roles.map(() => new Float64Array(capacidad)), cuentas = new Int32Array(3);
      arena.lotesPorRol!(celda, roles, destinos, cuentas);
      roles.forEach((rol, j) => {
        const esperado = new Float64Array(capacidad);
        const n = arena.lotes(celda, rol, esperado);
        assert.equal(cuentas[j], n, `cuenta del rol ${rol} en la celda ${celda}`);
        assert.deepEqual(destinos[j], esperado, `referencias del rol ${rol} en la celda ${celda}`);
      });
    }
  }
  const total = new Int32Array(3);
  arena.lotesPorRol!(celdaA, roles, roles.map(() => new Float64Array(8)), total);
  assert.deepEqual([...total], [3, 2, 1]);
});

test('textoDeFallo no recursa ni lanza con causas cíclicas, autorreferentes, profundas o valores raros', () => {
  const a = new Error('A'), b = new Error('B');
  a.cause = b; b.cause = a;
  const ciclo = textoDeFallo(a);
  assert.match(ciclo, /Error: A/);
  assert.match(ciclo, /Error: B/);
  assert.match(ciclo, /\[causa cíclica\]/);
  const propia = new Error('propia'); propia.cause = propia;
  assert.match(textoDeFallo(propia), /\[causa cíclica\]/);
  // Cadena larga sin ciclo: se corta en una profundidad máxima anotada.
  let cola = new Error('n0');
  for (let i = 1; i < 40; i++) cola = new Error(`n${i}`, { cause: cola });
  const larga = textoDeFallo(cola);
  assert.match(larga, /\[profundidad máxima\]/);
  assert.ok(larga.length < 200_000);
  // Valores que `String()` no puede convertir o que lanzan al convertirse.
  assert.equal(textoDeFallo(Object.create(null)), '[object Object]');
  assert.equal(textoDeFallo(Symbol('s')), 'Symbol(s)');
  assert.equal(textoDeFallo({ toString() { throw new Error('roto'); } }), '[object Object]');
  assert.match(textoDeFallo(new Error('x', { cause: Object.create(null) })), /causa: \[object Object\]/);
  assert.equal(textoDeFallo(undefined), 'undefined');
  assert.equal(textoDeFallo('texto'), 'texto');
});

test('anotarFalloGuardado deja el registro aunque la causa sea cíclica o no se pueda convertir', t => {
  const dir = mkdtempSync(join(tmpdir(), 'v31-ciclo-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const ruta = join(dir, 'world.sqlite');
  const a = new Error('uno'), b = new Error('dos'); a.cause = b; b.cause = a;
  assert.ok(anotarFalloGuardado(ruta, 7, a));
  assert.ok(anotarFalloGuardado(ruta, 8, Object.create(null)));
  const texto = readFileSync(join(dir, 'guardado-fallido.log'), 'utf8');
  assert.match(texto, /paso=7/);
  assert.match(texto, /\[causa cíclica\]/);
  assert.match(texto, /paso=8\n\[object Object\]/);
});

test('resolverPausaGuardadoMaxS: omitida, cero, positiva, acotada e inválida', () => {
  assert.equal(PAUSA_GUARDADO_MAX_S, 600);
  assert.equal(resolverPausaGuardadoMaxS({}), 600);
  assert.equal(resolverPausaGuardadoMaxS({ CARTA_PAUSA_MAX_S: '' }), 600);
  assert.equal(resolverPausaGuardadoMaxS({ CARTA_PAUSA_MAX_S: '   ' }), 600);
  assert.equal(resolverPausaGuardadoMaxS({ CARTA_PAUSA_MAX_S: '0' }), 0);
  assert.equal(resolverPausaGuardadoMaxS({ CARTA_PAUSA_MAX_S: '45' }), 45);
  assert.equal(resolverPausaGuardadoMaxS({ CARTA_PAUSA_MAX_S: ' 45 ' }), 45);
  assert.equal(PAUSA_GUARDADO_TOPE_S * 1000 <= 2_147_483_647, true);
  assert.equal(resolverPausaGuardadoMaxS({ CARTA_PAUSA_MAX_S: String(PAUSA_GUARDADO_TOPE_S + 1) }), PAUSA_GUARDADO_TOPE_S);
  assert.equal(resolverPausaGuardadoMaxS({ CARTA_PAUSA_MAX_S: '99999999999999999999999' }), PAUSA_GUARDADO_TOPE_S);
  for (const malo of ['-1', '1.5', '1e3', 'abc', '10s', '0x10', 'NaN', '+5'])
    assert.throws(() => resolverPausaGuardadoMaxS({ CARTA_PAUSA_MAX_S: malo }), /CARTA_PAUSA_MAX_S/, malo);
});

test('programarReinicioPorPausa: dispara 75 una sola vez, se cancela y respeta el plazo 0', async () => {
  const dormir = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));
  const mensajes: string[] = [];
  // Plazo corto: sale con 75 y una segunda emisión de «pausada» no crea un segundo temporizador.
  const salidas: number[] = [];
  const corto = programarReinicioPorPausa({ plazoS: 0.03, salir: c => salidas.push(c), registrar: m => mensajes.push(m) });
  assert.equal(corto.alPausar({ tick: 5, motivo: 'm' }), true);
  assert.equal(corto.activo, true);
  assert.equal(corto.alPausar({ tick: 5, motivo: 'm' }), false, 'la segunda emisión no programa otro');
  await dormir(150);
  assert.deepEqual([...salidas], [75], 'un solo temporizador: una sola salida');
  assert.equal(corto.activo, false);
  assert.ok(mensajes.some(m => /paso 5/.test(m)));
  // Cancelación (apagado controlado): no sale y cierra la puerta a pausas posteriores.
  salidas.length = 0;
  const cancelable = programarReinicioPorPausa({ plazoS: 0.03, salir: c => salidas.push(c), registrar: () => {} });
  cancelable.alPausar({}); cancelable.cancelar();
  assert.equal(cancelable.activo, false);
  assert.equal(cancelable.alPausar({}), false, 'tras cancelar no se programa nada');
  await dormir(150);
  assert.deepEqual([...salidas], []);
  // Plazo 0: reinicio automático desactivado, solo deja constancia.
  mensajes.length = 0;
  const apagado = programarReinicioPorPausa({ plazoS: 0, salir: c => salidas.push(c), registrar: m => mensajes.push(m) });
  assert.equal(apagado.alPausar({ tick: 9, motivo: 'z' }), false);
  assert.equal(apagado.activo, false);
  await dormir(80);
  assert.deepEqual([...salidas], []);
  assert.match(mensajes.join('\n'), /desactivado/);
  // El temporizador no retiene el proceso.
  const sinRetener = programarReinicioPorPausa({ plazoS: 3600, salir: () => {}, registrar: () => {} });
  sinRetener.alPausar({});
  sinRetener.cancelar();
});

test('createWorkerGateway emite «pausada» con tick y motivo cuando el guardado del worker se rechaza', { timeout: 60_000 }, async t => {
  const dir = mkdtempSync(join(tmpdir(), 'v31-pausada-'));
  const worldPath = join(dir, 'world.sqlite');
  const pasarela = createWorkerGateway({ worldPath, origin: 'http://127.0.0.1:1', password: 'v31-pausada-clave-privada', seed: 42,
    params: parseParams('motor.hilos=1,persistencia.cadaTicks=1'), manual: true, tickMs: 20 });
  t.after(async () => { try { await pasarela.close(); } finally { rmSync(dir, { recursive: true, force: true }); } });
  await pasarela.ready;
  // El worker guarda por su cuenta: una restricción en la base lo obliga a rechazar el siguiente guardado.
  const otra = new DatabaseSync(worldPath);
  try { otra.exec("CREATE TRIGGER v31_rechaza BEFORE INSERT ON snapshots BEGIN SELECT RAISE(ABORT, 'rechazo V31 inyectado'); END;"); }
  finally { otra.close(); }
  const pausada = once(pasarela.events, 'pausada');
  const mudo = console.error; console.error = () => {};
  try { pasarela.start(); const [aviso] = await pausada as [{ tick?: number; motivo?: string }]; 
    assert.equal(typeof aviso.tick, 'number');
    assert.match(aviso.motivo ?? '', /rechazo V31 inyectado/);
  } finally { console.error = mudo; }
});

test('main.ts rechaza CARTA_PAUSA_MAX_S inválida al arrancar, antes de abrir el servicio', { timeout: 60_000 }, async t => {
  const dir = mkdtempSync(join(tmpdir(), 'v31-main-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const salida = await ejecutarMain(dir, { CARTA_PAUSA_MAX_S: '-3' });
  assert.notEqual(salida.codigo, 0);
  assert.match(salida.stderr, /CARTA_PAUSA_MAX_S/);
  assert.doesNotMatch(salida.stderr, /hilo de simulación cayó/);
  assert.equal(existsSync(join(dir, 'world.lock')), false, 'no llegó a tomar el cerrojo del mundo');
});

async function puertoLibre(): Promise<number> {
  const servidor = createServer();
  servidor.listen(0, '127.0.0.1'); await once(servidor, 'listening');
  const { port } = servidor.address() as { port: number };
  servidor.close(); await once(servidor, 'close');
  return port;
}

async function ejecutarMain(dir: string, env: Record<string, string>, antes?: (hijo: ReturnType<typeof spawn>) => Promise<void>, limiteMs = 20_000) {
  const hijo = spawn(process.execPath, ['--import', 'tsx', join(process.cwd(), 'src/server/main.ts')], {
    cwd: process.cwd(), stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...process.env, PORT: String(await puertoLibre()), HOST: '127.0.0.1', CARTA_DATA_DIR: dir, CARTA_PASSWORD: 'v31-main-clave-privada', ...env } });
  let stderr = '', stdout = '';
  hijo.stderr!.on('data', d => { stderr += d; });
  hijo.stdout!.on('data', d => { stdout += d; });
  const cerrado = new Promise<number | null>(resolve => hijo.once('exit', (codigo, senal) => resolve(codigo ?? (senal ? 128 : null))));
  // Un servidor que debía negarse a arrancar (o cerrar) y sigue vivo es un fallo de la prueba, no un cuelgue.
  let colgado = false;
  const guardia = setTimeout(() => { colgado = true; hijo.kill('SIGKILL'); }, limiteMs);
  try {
    if (antes) await antes(hijo);
    const codigo = await cerrado;
    return { codigo: colgado ? -1 : codigo, stderr: colgado ? `${stderr}\n[el proceso siguió vivo tras ${limiteMs} ms]` : stderr, stdout };
  } finally { clearTimeout(guardia); hijo.kill('SIGKILL'); }
}

test('main.ts: SIGTERM durante una pausa cierra con código 0 y no dispara el 75', { timeout: 420_000 }, async t => {
  const dir = mkdtempSync(join(tmpdir(), 'v31-main-term-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const salida = await ejecutarMain(dir, { CARTA_SIM_WORKER: '1', CARTA_PAUSA_MAX_S: '3' }, async hijo => {
    const esperar = (cond: () => boolean, ms: number, que: string) => new Promise<void>((resolve, reject) => {
      const inicio = Date.now(); const id = setInterval(() => {
        if (cond()) { clearInterval(id); resolve(); } else if (Date.now() - inicio > ms) { clearInterval(id); reject(new Error(`tiempo agotado esperando ${que}\n${visto.slice(-1500)}`)); }
      }, 50);
    });
    let visto = '';
    hijo.stdout!.on('data', d => { visto += d; });
    hijo.stderr!.on('data', d => { visto += d; });
    await esperar(() => /Carta disponible/.test(visto) && existsSync(join(dir, 'world.sqlite')), 150_000, 'a que el servicio abra');
    // «Carta disponible» sale antes de que el worker esté listo: se inyecta el rechazo cuando el mundo ya guarda con regularidad
    // (el guardado cambia dos veces), que es cuando un rechazo se vuelve pausa y no una caída del arranque.
    const guardados = new Set<unknown>();
    await esperar(() => {
      try {
        const db = new DatabaseSync(join(dir, 'world.sqlite'));
        try { guardados.add((db.prepare('SELECT saved_at FROM snapshots WHERE slot=0').get() as { saved_at: number } | undefined)?.saved_at); } finally { db.close(); }
      } catch { /* la base aún se está creando o está ocupada */ }
      guardados.delete(undefined);
      return guardados.size >= 3;
    }, 150_000, 'a que el mundo guarde con regularidad');
    const db = new DatabaseSync(join(dir, 'world.sqlite'));
    try { db.exec("CREATE TRIGGER v31_rechaza BEFORE INSERT ON snapshots BEGIN SELECT RAISE(ABORT, 'rechazo V31 inyectado'); END;"); } finally { db.close(); }
    await esperar(() => /El mundo quedó en pausa/.test(visto), 120_000, 'a la pausa por guardado rechazado');
    hijo.kill('SIGTERM'); // dentro del plazo de 3 s
  }, 400_000);
  assert.equal(salida.codigo, 0, salida.stderr);
  assert.doesNotMatch(salida.stderr, /Plazo de pausa agotado/);
});

test('lotesPorRol con roles repetidos y roles globales da exactamente lo mismo que `lotes` rol a rol', t => {
  const m = materiaReal({ chunks: 1 });
  t.after(m.cerrar);
  const { arena } = m;
  // Celdas de la misma página distintas del origen: el aire y el mar viven en la celda 0 de la página, no en la propia.
  const celdaA = 0, celdaB = 3;
  arena.nuevo(Rol.Objeto, celdaA, 0); arena.nuevo(Rol.Objeto, celdaA, 0); arena.nuevo(Rol.Pieza, celdaA, 0);
  arena.nuevo(Rol.Objeto, celdaB, 0); arena.nuevo(Rol.Cadaver, celdaB, 0);
  arena.nuevo(Rol.Aire, celdaA, 0);
  const combinaciones: Rol[][] = [
    [Rol.Objeto, Rol.Objeto], [Rol.Objeto, Rol.Pieza, Rol.Objeto], [Rol.Aire, Rol.Objeto], [Rol.Objeto, Rol.Aire, Rol.Aire],
    [Rol.Mar, Rol.Cielo, Rol.Cadaver], [Rol.Cadaver, Rol.Pieza],
  ];
  for (const celda of [celdaA, celdaB, 5, 1e9, -1]) {
    for (const roles of combinaciones) {
      for (const capacidad of [16, 1, 0]) {
        const destinos = roles.map(() => new Float64Array(capacidad)), cuentas = new Int32Array(roles.length).fill(-7);
        arena.lotesPorRol!(celda, roles, destinos, cuentas);
        roles.forEach((rol, j) => {
          const esperado = new Float64Array(capacidad);
          const n = arena.lotes(celda, rol, esperado);
          const nombre = `roles [${roles}] índice ${j} celda ${celda} capacidad ${capacidad}`;
          assert.equal(cuentas[j], n, `cuenta: ${nombre}`);
          assert.deepEqual(destinos[j], esperado, `referencias: ${nombre}`);
        });
      }
    }
  }
  const dup = [new Float64Array(8), new Float64Array(8)], cuentas = new Int32Array(2);
  arena.lotesPorRol!(celdaA, [Rol.Objeto, Rol.Objeto], dup, cuentas);
  assert.deepEqual([...cuentas], [2, 2]);
  assert.deepEqual(dup[0], dup[1]);
  // En una celda que no es el origen de la página, el aire se resuelve en el origen (la celda 0), no en la propia.
  const aire = [new Float64Array(4)], cuentaAire = new Int32Array(1);
  arena.lotesPorRol!(celdaB, [Rol.Aire], aire, cuentaAire);
  assert.equal(cuentaAire[0], arena.lotes(celdaB, Rol.Aire, new Float64Array(4)));
  assert.ok(cuentaAire[0]! > 0, 'el aire de la página se ve desde cualquier celda de ella');
});

test('lotesDeRoles da lo mismo con el recorrido único de la arena que con la vuelta por rol de una arena sin él', t => {
  const m = materiaReal({ chunks: 1 });
  t.after(m.cerrar);
  const { arena } = m;
  arena.nuevo(Rol.Objeto, 2, 0); arena.nuevo(Rol.Objeto, 2, 0); arena.nuevo(Rol.Aire, 2, 0);
  const roles = [Rol.Objeto, Rol.Objeto, Rol.Aire];
  const sinUnico = { lotes: arena.lotes.bind(arena) } as unknown as ArenaMateria;
  assert.equal(sinUnico.lotesPorRol, undefined);
  const unica = roles.map(() => new Float64Array(4)), c1 = new Int32Array(3);
  lotesDeRoles(arena, 2, roles, unica, c1);
  const porRol = roles.map(() => new Float64Array(4)), c2 = new Int32Array(3);
  lotesDeRoles(sinUnico, 2, roles, porRol, c2);
  assert.deepEqual([...c2], [2, 2, 1]);
  assert.deepEqual([...c1], [...c2]);
  assert.deepEqual(unica, porRol);
});

test('obraSinPieza con contexto trata un depósito obsoleto como ausente y conserva el vivo', async t => {
  const { mundo, motor, cerrar } = mundoConObra();
  t.after(cerrar);
  const libres = mundo.tiles.filter(x => x.terrain !== 'water' && x.terrain !== 'shelter' && !mundo.structures.some(s => s.x === x.x && s.y === x.y));
  const tile = libres.find(x => libres.some(y => y.x === x.x + 1 && y.y === x.y))!;
  const obsoleta = vacia('structure-v31-deposito-obsoleto', tile.x, tile.y);
  obsoleta.obraMaterial.agua = 999_999;   // referencia que ya no apunta a un lote propio vivo
  obsoleta.obraMaterial.comida = 888_888;
  const viva = vacia('structure-v31-deposito-vivo', tile.x + 1, tile.y);
  mundo.structures.push(obsoleta, viva);
  // Sin contexto no hay forma de validar la referencia: se conserva la regla conservadora.
  assert.equal(obraSinPieza(obsoleta), false);
  const ctx = ctxMateriaDe(mundo);
  assert.equal(loteDepositoObra(ctx, obsoleta, 'agua'), -1);
  assert.equal(obraSinPieza(obsoleta, ctx), true, 'con contexto, un depósito no propio cuenta como ausente');
  // Un depósito realmente vivo y propio se conserva.
  const celdaViva = ctx.terreno.celda(viva.x, viva.y);
  viva.obraMaterial.agua = ctx.materia.nuevo(Rol.Objeto, celdaViva, 0);
  assert.equal(loteDepositoObra(ctx, viva, 'agua') >= 0, true);
  assert.equal(obraSinPieza(viva, ctx), false, 'una obra con depósito propio vivo no se retira');
  const quedan = mundo.structures.filter(s => s !== obsoleta).length;
  for (let i = 0; i < 12; i++) motor.paso([]);
  assert.equal(mundo.structures.includes(obsoleta), false, 'pasoObra retira la obra huérfana con depósito obsoleto');
  assert.equal(mundo.structures.includes(viva), true, 'pasoObra conserva la obra con depósito vivo');
  assert.equal(mundo.structures.length, quedan);
});
