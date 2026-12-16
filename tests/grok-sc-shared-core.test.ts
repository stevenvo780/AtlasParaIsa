/**
 * Blindaje del núcleo compartido: claves JSON, serialización exacta de `-0`,
 * área portante, constantes de naturaleza, minimapa, listas de parámetros
 * e interruptores V23. Todo el archivo es determinista y no toca el mundo.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { clavesJsonUnicas } from '../src/shared/json-keys.js';
import { exactJsonNumber, stringifyExact } from '../src/shared/exact-json.js';
import { AREA_OBRA_M2, COBERTURA_COBIJO, MASA_PORTANTE_KG_M2, areaPortantePorForma } from '../src/shared/obra-material.js';
import { DEMOGRAPHY_TICKS_PER_DAY } from '../src/shared/demography.js';
import * as nat from '../src/shared/naturaleza.js';
import {
  MINIMAP_PALETTE,
  type DirectoryCommunityEntry,
  type DirectoryHerdEntry,
  type DirectoryPersonEntry,
  type DirectoryStructureEntry,
  type DivineWhisper,
  type DivineWhisperIntent,
  type DivineWhisperRequest,
  type DivineWhisperStatus,
  type WorldDirectoryResponse,
  type WorldMapChunkSummary,
  type WorldMapMarker,
  type WorldMapResponse,
} from '../src/shared/worldmap.js';
import { splitParamList } from '../src/shared/param-syntax.js';
import {
  INTERRUPTORES,
  INTERRUPTORES_APAGADOS,
  ORDEN_ENCENDIDO,
  REQUIERE,
  escalon,
  exigirCoherentes,
  todosApagados,
  type Interruptor,
  type InterruptoresV23,
} from '../src/shared/interruptores.js';

const MSG_DESEQ = 'Formato de parámetros inválido: delimitadores JSON desequilibrados.';
const MSG_ABIERTO = 'Formato de parámetros inválido: cadena o delimitador JSON sin cerrar.';

function aleatorio(semilla: number): () => number {
  let x = semilla >>> 0;
  return () => {
    x = (Math.imul(1664525, x) + 1013904223) >>> 0;
    return x / 4294967296;
  };
}

function exige(mensaje: string): (err: unknown) => boolean {
  return (err: unknown) => {
    assert.ok(err instanceof Error);
    assert.equal(err.message, mensaje);
    return true;
  };
}

type Igual<A, B> =
  (<T>() => T extends A ? 1 : 2) extends (<T>() => T extends B ? 1 : 2)
    ? ((<T>() => T extends B ? 1 : 2) extends (<T>() => T extends A ? 1 : 2) ? true : false)
    : false;

function contratoIgual<A, B>(ok: Igual<A, B>): void {
  assert.equal(ok, true);
}

test('clavesJsonUnicas acepta JSON sin claves repetidas y rechaza el duplicado literal', () => {
  assert.equal(clavesJsonUnicas(''), true);
  assert.equal(clavesJsonUnicas(' \t\r\n'), true);
  assert.equal(clavesJsonUnicas('null'), true);
  assert.equal(clavesJsonUnicas('true'), true);
  assert.equal(clavesJsonUnicas('false'), true);
  assert.equal(clavesJsonUnicas('0'), true);
  assert.equal(clavesJsonUnicas('-0'), true);
  assert.equal(clavesJsonUnicas('"hola"'), true);
  assert.equal(clavesJsonUnicas('[]'), true);
  assert.equal(clavesJsonUnicas('{}'), true);
  assert.equal(clavesJsonUnicas('{"":1}'), true);
  assert.equal(clavesJsonUnicas('{"":""}'), true);
  assert.equal(clavesJsonUnicas('{"a":1,"b":2}'), true);
  assert.equal(clavesJsonUnicas('{"a":true,"b":false,"c":null}'), true);
  assert.equal(clavesJsonUnicas('{"a":1e-2,"b":-0}'), true);
  assert.equal(clavesJsonUnicas('["a","a"]'), true);
  assert.equal(clavesJsonUnicas('[{"a":1},{"a":1}]'), true);
  assert.equal(clavesJsonUnicas('{"a":{"a":1},"b":[{"a":2}]}'), true);
  assert.equal(clavesJsonUnicas('{ "a" : 1 , "b" : 2 }'), true);
  assert.equal(clavesJsonUnicas('{"A":1,"a":2}'), true);
  assert.equal(clavesJsonUnicas('{"a":"{b:1,b:2}"}'), true);
  assert.equal(clavesJsonUnicas('{"a":1,"a":2}'), false);
  assert.equal(clavesJsonUnicas('{"":1,"":2}'), false);
  assert.equal(clavesJsonUnicas('{"a b":1,"a b":2}'), false);
  assert.equal(clavesJsonUnicas('{"b":1,"a":2,"b":3}'), false);
  assert.equal(clavesJsonUnicas('{"a":{"b":1,"b":2}}'), false);
  assert.equal(clavesJsonUnicas('[{"a":1,"a":2}]'), false);
  assert.equal(clavesJsonUnicas('{"a":[{"k":1},{"k":1,"k":2}]}'), false);
  assert.equal(clavesJsonUnicas('{ "a" : 1 , "a" : 2 }'), false);
  assert.equal(clavesJsonUnicas('{"a":"b:c","a":"d"}'), false);
  assert.equal(clavesJsonUnicas('{"a":1,"b":{"a":1},"a":2}'), false);
});

test('clavesJsonUnicas trata como la misma clave los escapes JSON equivalentes', () => {
  assert.equal(clavesJsonUnicas('{"a":1,"\\u0061":2}'), false);
  assert.equal(clavesJsonUnicas('{"\\u0041":1,"A":2}'), false);
  assert.equal(clavesJsonUnicas('{"a\\/b":1,"a/b":2}'), false);
  assert.equal(clavesJsonUnicas('{"\\/":1,"/":2}'), false);
  assert.equal(clavesJsonUnicas('{"\\\\n":1,"\\\\n":2}'), false);
  assert.equal(clavesJsonUnicas('{"é":1,"\\u00e9":2}'), false);
  assert.equal(clavesJsonUnicas('{"😀":1,"\\uD83D\\uDE00":2}'), false);
  assert.equal(clavesJsonUnicas('{"fo\\u006f":1,"foo":2}'), false);
  assert.equal(clavesJsonUnicas('{"\\b":1,"\\u0008":2}'), false);
  assert.equal(clavesJsonUnicas('{"a\\"b":1,"a\\"b":2}'), false);
  assert.equal(clavesJsonUnicas('{"a\\"b":1}'), true);
  assert.equal(clavesJsonUnicas('{"\\\\n":1,"\\n":2}'), true);
  assert.equal(clavesJsonUnicas('{"\\u0041":1,"a":2}'), true);
  for (let code = 32; code <= 126; code++) {
    if (code === 34 || code === 92) continue;
    const ch = String.fromCharCode(code);
    const hex = code.toString(16).padStart(4, '0');
    const mismo = `{"${ch}":1,"\\u${hex}":2}`;
    assert.equal(clavesJsonUnicas(mismo), false, mismo);
    const otro = code === 126 ? 33 : code + 1;
    if (otro === 34 || otro === 92) continue;
    const distinto = `{"${ch}":1,"\\u${otro.toString(16).padStart(4, '0')}":2}`;
    assert.equal(clavesJsonUnicas(distinto), true, distinto);
  }
});

test('clavesJsonUnicas solo salta espacio, tab, LF y CR entre la clave y los dos puntos', () => {
  assert.equal(clavesJsonUnicas('{"a"\t:1,"a"\t:2}'), false);
  assert.equal(clavesJsonUnicas('{"a"\r\n:1,"a"\r\n:2}'), false);
  assert.equal(clavesJsonUnicas('{"a" \t\r\n :1}'), true);
  assert.equal(clavesJsonUnicas('{"a"\u00A0:1,"a"\u00A0:2}'), true);
  assert.equal(clavesJsonUnicas('{"a"\u2028:1,"a"\u2028:2}'), true);
  assert.equal(clavesJsonUnicas('"a":1'), false);
  assert.equal(clavesJsonUnicas('["a":1]'), false);
  assert.equal(clavesJsonUnicas('{a:1,a:2}'), true);
  assert.equal(clavesJsonUnicas('{"a":1'), true);
  assert.equal(clavesJsonUnicas('{'), true);
  assert.equal(clavesJsonUnicas('"\\'), true);
  assert.equal(clavesJsonUnicas('{"\\uXXXX"}'), true);
  assert.equal(clavesJsonUnicas('{"b":"\\uXXXX"}'), true);
  assert.equal(clavesJsonUnicas('{"a":"\\uXXXX","a":1}'), false);
  assert.equal(clavesJsonUnicas('{"a":1,"a":2,"\\uXXXX":3}'), false);
  assert.throws(() => clavesJsonUnicas('{"\\uXXXX":1}'), SyntaxError);
  assert.throws(() => clavesJsonUnicas('"\\uXXXX":1'), SyntaxError);
});

test('clavesJsonUnicas no ve claves dentro de cadenas y reutiliza el conjunto al cerrar objetos', () => {
  const anidado = JSON.stringify({ a: '{"b":1,"b":2}', c: ['}', '{', ':'] });
  assert.equal(clavesJsonUnicas(anidado), true);
  const campos: string[] = [];
  for (let i = 0; i < 40; i++) campos.push(`"p${i}":{"a":${i},"b":[${i},{"c":${i}}]}`);
  assert.equal(clavesJsonUnicas(`{${campos.join(',')}}`), true);
  const conDup = campos.slice();
  conDup[39] = '"p39":{"a":1,"a":2}';
  assert.equal(clavesJsonUnicas(`{${conDup.join(',')}}`), false);
  const externo = campos.slice();
  externo.push('"p0":1');
  assert.equal(clavesJsonUnicas(`{${externo.join(',')}}`), false);
  let profundo = '0';
  for (let i = 0; i < 64; i++) profundo = `{"n":${profundo},"k":${i}}`;
  assert.equal(clavesJsonUnicas(profundo), true);
  let malo = '{"k":1,"k":2}';
  for (let i = 0; i < 32; i++) malo = `{"n":${malo}}`;
  assert.equal(clavesJsonUnicas(malo), false);
  const rng = aleatorio(7);
  for (let n = 0; n < 40; n++) {
    const obj: Record<string, unknown> = {};
    const cuenta = 1 + Math.floor(rng() * 6);
    for (let i = 0; i < cuenta; i++) {
      obj[`k${i}`] = rng() < 0.5 ? { interno: i, texto: `a,b:{${i}}` } : [i, 'x,y'];
    }
    const body = JSON.stringify(obj);
    assert.equal(clavesJsonUnicas(body), true, body);
    assert.equal(clavesJsonUnicas(`${body.slice(0, -1)},"k0":1}`), false);
    assert.equal(clavesJsonUnicas(`${body.slice(0, -1)},"\\u006b0":1}`), false);
  }
});

test('exactJsonNumber conserva el token crudo de -0 y deja pasar cualquier otro valor', () => {
  assert.equal(exactJsonNumber(0), 0);
  assert.equal(exactJsonNumber(1), 1);
  assert.equal(exactJsonNumber(-1), -1);
  assert.equal(exactJsonNumber(Number.NaN), Number.NaN);
  assert.equal(exactJsonNumber(Number.POSITIVE_INFINITY), Number.POSITIVE_INFINITY);
  assert.equal(exactJsonNumber(Number.NEGATIVE_INFINITY), Number.NEGATIVE_INFINITY);
  assert.equal(exactJsonNumber('x'), 'x');
  assert.equal(exactJsonNumber(null), null);
  assert.equal(exactJsonNumber(undefined), undefined);
  assert.equal(exactJsonNumber(true), true);
  const caja = { a: 1 };
  assert.equal(exactJsonNumber(caja), caja);
  assert.equal(Object.is(exactJsonNumber(-0), -0), false);
  const token = exactJsonNumber(-0);
  assert.equal(token, exactJsonNumber(-0));
  assert.equal(Object.isFrozen(token), true);
  assert.equal(Object.getPrototypeOf(token), null);
  assert.deepEqual(Object.getOwnPropertyNames(token), ['rawJSON']);
  assert.equal(JSON.stringify(token), '-0');
  assert.throws(() => {
    (token as { rawJSON: string }).rawJSON = '0';
  }, TypeError);
});

test('stringifyExact emite el mismo texto que JSON.stringify salvo el escalar -0', () => {
  const iguales: unknown[] = [
    null, true, false, '', 'á\n"', 0, 1, -2, Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY,
    [], {}, { a: [1, 'x', null] }, undefined,
  ];
  for (const valor of iguales) assert.equal(stringifyExact(valor), JSON.stringify(valor));
  assert.equal(stringifyExact(() => 1), undefined);
  assert.equal(stringifyExact(Symbol('s')), undefined);
  assert.equal(stringifyExact(-0), '-0');
  assert.equal(stringifyExact(0), '0');
  assert.equal(stringifyExact(1 / Number.NEGATIVE_INFINITY), '-0');
  assert.equal(stringifyExact(Math.round(-0.1)), '-0');
  assert.equal(Object.is(JSON.parse(stringifyExact(-0)), -0), true);
  assert.equal(Object.is(JSON.parse(stringifyExact(0)), 0), true);
  assert.equal(stringifyExact(-0, true), '0');
  assert.equal(stringifyExact({ a: [-0, { b: -0 }] }, true), '{"a":[0,{"b":0}]}');
  assert.equal(stringifyExact([-0, 0, 1]), '[-0,0,1]');
  assert.equal(stringifyExact({ a: [{ b: -0 }] }), '{"a":[{"b":-0}]}');
  assert.equal(stringifyExact({ a: undefined, b: -0 }), '{"b":-0}');
  assert.equal(stringifyExact([undefined, -0]), '[null,-0]');
  const hueco: number[] = [1];
  hueco.length = 2;
  hueco[2] = -0;
  assert.equal(stringifyExact(hueco), '[1,null,-0]');
  assert.equal(JSON.stringify(hueco), '[1,null,0]');
  const mezcla = {
    z: -0, p: 0, n: 1, neg: -2, nan: Number.NaN, inf: Number.POSITIVE_INFINITY,
    ninf: Number.NEGATIVE_INFINITY, s: '', arr: [] as unknown[], obj: {}, nil: null, t: true, f: false, u: undefined,
  };
  assert.equal(
    stringifyExact(mezcla),
    '{"z":-0,"p":0,"n":1,"neg":-2,"nan":null,"inf":null,"ninf":null,"s":"","arr":[],"obj":{},"nil":null,"t":true,"f":false}',
  );
  const hoja = { z: -0 };
  assert.equal(stringifyExact({ a: hoja, b: hoja }), '{"a":{"z":-0},"b":{"z":-0}}');
  const profundo = { l: { l: { l: { z: -0 } } } };
  assert.equal(stringifyExact(profundo), '{"l":{"l":{"l":{"z":-0}}}}');
  assert.equal(Object.is(JSON.parse(stringifyExact(profundo)).l.l.l.z, -0), true);
  assert.equal(stringifyExact({ a: -0, b: () => 1, c: Symbol('s'), d: undefined }), '{"a":-0}');
  assert.equal(stringifyExact([1, () => 2, -0]), '[1,null,-0]');
  assert.equal(stringifyExact(Number.MAX_SAFE_INTEGER), '9007199254740991');
  assert.equal(stringifyExact(Number.MIN_VALUE), '5e-324');
  assert.equal(stringifyExact(-Number.MIN_VALUE), '-5e-324');
});

test('stringifyExact preserva -0 detrás de toJSON, prototipos raros, proxies y ciclos lanzan', () => {
  assert.equal(stringifyExact({ toJSON() { return -0; } }), '-0');
  assert.equal(stringifyExact({ a: { toJSON() { return { z: -0 }; } } }), '{"a":{"z":-0}}');
  assert.throws(() => stringifyExact({ toJSON() { throw new Error('nope'); } }), exige('nope'));
  assert.equal(stringifyExact({ toJSON: 1, a: 2 }), '{"toJSON":1,"a":2}');
  class Caja {
    constructor(public n: number) {}
  }
  assert.equal(stringifyExact(new Caja(1)), '{"n":1}');
  assert.equal(stringifyExact(new Caja(-0)), '{"n":-0}');
  const nulo = Object.create(null) as Record<string, number>;
  nulo.a = -0;
  assert.equal(stringifyExact(nulo), '{"a":-0}');
  assert.equal(stringifyExact(new Proxy({ a: -0 }, {})), '{"a":-0}');
  assert.equal(stringifyExact(new Proxy({ a: 1 }, {})), JSON.stringify(new Proxy({ a: 1 }, {})));
  assert.equal(stringifyExact(Object(-0)), '0');
  assert.equal(stringifyExact(new Number(-0)), '0');
  assert.equal(stringifyExact(new Date('2020-01-01T00:00:00.000Z')), JSON.stringify(new Date('2020-01-01T00:00:00.000Z')));
  assert.equal(stringifyExact(new Date(Number.NaN)), 'null');
  assert.equal(stringifyExact(/a/), '{}');
  assert.equal(stringifyExact(new Map()), '{}');
  assert.equal(stringifyExact(new Set([1])), '{}');
  const typed = Float64Array.from([-0, 1]);
  assert.equal(stringifyExact(typed), '{"0":-0,"1":1}');
  assert.equal(JSON.stringify(typed), '{"0":0,"1":1}');
  const extra: number[] & { sobra?: number } = [1, 2];
  extra.sobra = -0;
  assert.equal(stringifyExact(extra), '[1,2]');
  const propio: { a: number; b?: number } = { a: 1 };
  Object.defineProperty(propio, 'b', { value: -0, enumerable: false });
  assert.equal(stringifyExact(propio), '{"a":1}');
  const ciclo: { z: number; self?: unknown } = { z: -0 };
  ciclo.self = ciclo;
  assert.throws(() => stringifyExact(ciclo), TypeError);
  const cicloPlano: { a: number; self?: unknown } = { a: 1 };
  cicloPlano.self = cicloPlano;
  assert.throws(() => stringifyExact(cicloPlano), TypeError);
  assert.throws(() => stringifyExact(1n), TypeError);
  assert.throws(() => stringifyExact({ a: 1n }), TypeError);
});

test('el sondeo no evalúa getters y el replacer exacto solo lee una vez más', () => {
  let lecturas = 0;
  const siempre: { z?: number } = {};
  Object.defineProperty(siempre, 'z', {
    enumerable: true,
    get() {
      lecturas += 1;
      return -0;
    },
  });
  assert.equal(stringifyExact(siempre), '{"z":-0}');
  assert.equal(lecturas, 2);
  lecturas = 0;
  const segunda: { z?: number } = {};
  Object.defineProperty(segunda, 'z', {
    enumerable: true,
    get() {
      lecturas += 1;
      return lecturas === 1 ? 0 : -0;
    },
  });
  assert.equal(stringifyExact(segunda), '{"z":0}');
  assert.equal(lecturas, 2);
  lecturas = 0;
  const tarde: { z?: number } = {};
  Object.defineProperty(tarde, 'z', {
    enumerable: true,
    get() {
      lecturas += 1;
      if (lecturas > 1) throw new Error('second');
      return 1;
    },
  });
  assert.throws(() => stringifyExact(tarde), exige('second'));
  assert.equal(lecturas, 2);
  const boom: { z?: number } = {};
  Object.defineProperty(boom, 'z', {
    enumerable: true,
    get() {
      throw new Error('boom');
    },
  });
  assert.throws(() => stringifyExact(boom), exige('boom'));
  let n = 0;
  const estado: { toJSON?: () => { n: number } } = {};
  Object.defineProperty(estado, 'toJSON', {
    enumerable: false,
    get() {
      n += 1;
      return () => ({ n });
    },
  });
  assert.equal(stringifyExact(estado), '{"n":2}');
  assert.equal(n, 2);
  lecturas = 0;
  const indice: unknown[] = [];
  Object.defineProperty(indice, '0', {
    enumerable: true,
    get() {
      lecturas += 1;
      return -0;
    },
  });
  assert.equal(stringifyExact(indice), '[-0]');
  assert.equal(lecturas, 2);
  lecturas = 0;
  const nodos: { v: number }[] = [];
  for (let i = 0; i < 20; i++) {
    const o: { v: number } = { v: i };
    Object.defineProperty(o, 'g', {
      enumerable: true,
      get() {
        lecturas += 1;
        return 1;
      },
    });
    nodos.push(o);
  }
  const texto = stringifyExact(nodos);
  assert.equal(lecturas, 40);
  const esperado = `[${nodos.map((o) => `{"v":${o.v},"g":1}`).join(',')}]`;
  assert.equal(texto, esperado);
});

test('agotar el presupuesto del sondeo no cambia los bytes y sigue emitiendo -0', () => {
  let marca = 0;
  Object.defineProperty(performance, 'now', {
    configurable: true,
    value: () => {
      marca += 1000;
      return marca;
    },
  });
  try {
    let lecturas = 0;
    const nodos: { v: number }[] = [];
    for (let i = 0; i < 1100; i++) {
      const o: { v: number } = { v: i };
      Object.defineProperty(o, 'g', {
        enumerable: true,
        get() {
          lecturas += 1;
          return i === 0 ? -0 : 1;
        },
      });
      nodos.push(o);
    }
    const texto = stringifyExact(nodos);
    assert.equal(lecturas, 2122);
    const visto = JSON.parse(texto) as { v: number; g: number }[];
    assert.equal(visto.length, 1100);
    assert.equal(Object.is(visto[0]!.g, -0), true);
    assert.equal(visto[1099]!.g, 1);
    assert.equal(visto[77]!.v, 77);
  } finally {
    delete (performance as { now?: () => number }).now;
  }
  assert.equal(typeof performance.now(), 'number');
});

test('sin JSON.rawJSON el -0 falla explícito y el JSON ordinario sigue igual', () => {
  const exacto = new URL('../src/shared/exact-json.ts', import.meta.url).href;
  const code = [
    "Object.defineProperty(JSON, 'rawJSON', { value: undefined, configurable: true });",
    `const { exactJsonNumber, stringifyExact } = await import(${JSON.stringify(exacto)});`,
    "if (stringifyExact(1) !== '1') throw new Error('escalar ordinario');",
    "if (stringifyExact({ ordinary: 1 }) !== '{\"ordinary\":1}') throw new Error('objeto ordinario');",
    'if (exactJsonNumber(0) !== 0) throw new Error(\'passthrough\');',
    'const mensajes = [];',
    'for (const correr of [() => exactJsonNumber(-0), () => stringifyExact(-0), () => stringifyExact({ signed: -0 })]) {',
    '  try { correr(); mensajes.push(\'no-lanzo\'); }',
    '  catch (error) { mensajes.push(error instanceof Error ? error.message : \'otro\'); }',
    '}',
    "if (mensajes.length !== 3 || mensajes.some((m) => !String(m).includes('JSON.rawJSON'))) throw new Error(mensajes.join(' | '));",
  ].join('\n');
  const result = spawnSync(process.execPath, ['--import', 'tsx', '--input-type=module', '-e', code], {
    cwd: fileURLToPath(new URL('..', import.meta.url)),
    encoding: 'utf8',
    timeout: 15_000,
  });
  assert.equal(result.status, 0, `${result.error?.message ?? ''}\n${result.stderr}\n${result.stdout}`);
});

test('el área portante es el mínimo entre geometría y masa, y cero si no hay grueso', () => {
  assert.equal(AREA_OBRA_M2, 1);
  assert.equal(MASA_PORTANTE_KG_M2, 8);
  assert.equal(COBERTURA_COBIJO, 0.5);
  assert.ok(COBERTURA_COBIJO > 0 && COBERTURA_COBIJO < 1);
  assert.equal(areaPortantePorForma({ largo: 1, ancho: 1, grueso: 1 }, MASA_PORTANTE_KG_M2), AREA_OBRA_M2);
  assert.equal(
    areaPortantePorForma({ largo: 2, ancho: 2, grueso: 1 }, COBERTURA_COBIJO * MASA_PORTANTE_KG_M2),
    COBERTURA_COBIJO,
  );
  assert.equal(areaPortantePorForma({ largo: 0.4, ancho: 1, grueso: 1 }, 1000), 0.4);
  assert.ok(areaPortantePorForma({ largo: 0.4, ancho: 1, grueso: 1 }, 1000) < AREA_OBRA_M2 * COBERTURA_COBIJO);
  assert.equal(areaPortantePorForma({ largo: 2, ancho: 3, grueso: 1 }, 8), 1);
  assert.equal(areaPortantePorForma({ largo: 2, ancho: 3, grueso: 1 }, 48), 6);
  assert.equal(areaPortantePorForma({ largo: 2, ancho: 3, grueso: 1 }, 80), 6);
  assert.equal(areaPortantePorForma({ largo: 3, ancho: 5, grueso: 1 }, 120), 15);
  assert.equal(areaPortantePorForma({ largo: 3, ancho: 5, grueso: 1 }, 119), 14.875);
  assert.equal(areaPortantePorForma({ largo: 3, ancho: 5, grueso: 1 }, 121), 15);
  assert.equal(areaPortantePorForma({ largo: 2, ancho: 3, grueso: 0 }, 80), 0);
  assert.equal(areaPortantePorForma({ largo: 2, ancho: 3, grueso: -1 }, 80), 0);
  assert.equal(areaPortantePorForma({ largo: 2, ancho: 3, grueso: -0 }, 80), 0);
  assert.equal(areaPortantePorForma({ largo: 2, ancho: 3, grueso: Number.NaN }, 80), 0);
  assert.equal(areaPortantePorForma({ largo: 1, ancho: 1, grueso: Number.MIN_VALUE }, 0), 0);
  assert.equal(areaPortantePorForma({ largo: 2, ancho: 3, grueso: Number.POSITIVE_INFINITY }, 16), 2);
  assert.equal(areaPortantePorForma({ largo: 1, ancho: 1, grueso: 1 }, -8), -1);
  assert.equal(areaPortantePorForma({ largo: 1, ancho: 1, grueso: 1 }, Number.NaN), Number.NaN);
  assert.equal(areaPortantePorForma({ largo: 1, ancho: 1, grueso: 1 }, Number.POSITIVE_INFINITY), 1);
  assert.equal(areaPortantePorForma({ largo: 1, ancho: 1, grueso: 1 }, Number.NEGATIVE_INFINITY), Number.NEGATIVE_INFINITY);
  assert.equal(areaPortantePorForma({ largo: 0, ancho: 5, grueso: 1 }, 100), 0);
  assert.equal(areaPortantePorForma({ largo: -2, ancho: -3, grueso: 1 }, 100), 6);
  assert.equal(areaPortantePorForma({ largo: -2, ancho: 3, grueso: 1 }, 100), -6);
  assert.equal(areaPortantePorForma({ largo: 1, ancho: 1, grueso: 1 }, -0), -0);
  assert.equal(areaPortantePorForma({ largo: Number.NaN, ancho: 1, grueso: 1 }, 8), Number.NaN);
  assert.equal(areaPortantePorForma({ largo: Number.POSITIVE_INFINITY, ancho: 1, grueso: 1 }, 8), 1);
  assert.equal(areaPortantePorForma({ largo: 0, ancho: Number.POSITIVE_INFINITY, grueso: 1 }, 8), Number.NaN);
  const forma = { largo: 1, ancho: 1, grueso: 1, hueco: 0.2, filo: 0.9 };
  assert.equal(areaPortantePorForma(forma, 8), 1);
});

test('la rejilla de área portante cumple la rama del grueso y el mínimo masa/geometría', () => {
  const especiales = [
    Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY, -0, 0, -1, 1, 0.5, 4, 8, 48, 80,
  ];
  for (const largo of especiales) {
    for (const ancho of especiales) {
      for (const grueso of especiales) {
        for (const masa of especiales) {
          const area = areaPortantePorForma({ largo, ancho, grueso }, masa);
          if (!(grueso > 0)) assert.equal(area, 0);
          else assert.equal(area, Math.min(largo * ancho, masa / MASA_PORTANTE_KG_M2));
        }
      }
    }
  }
  const rng = aleatorio(20261216);
  for (let i = 0; i < 200; i++) {
    const largo = (rng() - 0.5) * 20;
    const ancho = (rng() - 0.5) * 20;
    const grueso = (rng() - 0.5) * 4;
    const masa = (rng() - 0.5) * 200;
    const area = areaPortantePorForma({ largo, ancho, grueso }, masa);
    if (!(grueso > 0)) assert.equal(area, 0);
    else assert.equal(area, Math.min(largo * ancho, masa / MASA_PORTANTE_KG_M2));
  }
});

const NUMEROS_NATURALEZA: Record<string, number> = {
  ABSORCION_AGUA: 0.05,
  AGUA_CORPORAL: 0.65,
  AGUA_FORRAJE_POR_SECO: 2,
  AGUA_OBJETIVO_KG_KG: 0.04,
  ALARMA_CALMA: 0.01,
  ALCANCE_MANO: 1.5,
  ALFA_HABITUACION: 0.01,
  ANCHO_RIGIDEZ: 1.6,
  AREA_CELDA: 100,
  BASAL_J_KG_TICK: 45,
  BOCADO_KG: 0.01,
  CAIDA_AUDIBLE: 1e-3,
  CAPACIDAD_ATOMO: 0.025,
  CAPACIDAD_DIGESTIVO: 0.1,
  CAPACIDAD_GAS_KG: 14,
  CARGA_MASA: 0.4,
  CARGA_VOLUMEN: 0.3,
  CARNE_A_CUESTAS_KG: 2,
  CONDUCTANCIA_AIRE_FAUNA: 30,
  CONDUCTANCIA_PIEL_MAX: 40,
  CONDUCTANCIA_PIEL_MIN: 6,
  COTA_RETRASO: 0.25,
  C_MOVER: 50,
  DCHI_IONICO: 1.7,
  DENSIDAD_CUERPO: 1,
  DENSIDAD_MEDIA_PASTO: 0.02,
  DIAS_ABORTO: 1,
  DISTANCIA_CRUCE: 0.5,
  DURACION_PASO: 100,
  EBULLICION_MASA: 15,
  EBULLICION_POLAR: 100,
  EMPAQUETADO_BASE: 0.65,
  EMPAQUETADO_POR_R: 0.15,
  EPSILON_G: 1,
  EPS_TENACIDAD: 0.01,
  ESCALA_SINTESIS_FAUNA: 7,
  ETA: 0.5,
  EXPONENTE_BOCADO: 0.75,
  EXPONENTE_PASTOREO: 0.625,
  E_CAT_IONICO: 75,
  E_HID_IONICO: 50,
  E_RES_IONICO: 135,
  FORRAJEO_KG: 0.5,
  FRACCION_EVAPORATIVA: 0.25,
  FRACCION_HILOS_MENOS: 0.75,
  FRACCION_MASA_MORDISCO: 0.008,
  FRACCION_O2_REFERENCIA: 0.21,
  FRACCION_VIDA_GESTACION_FAUNA: 0.42,
  FRACTURA: 1,
  FUSION_HIELO_K: 273.15,
  FUSION_MOLECULA: 0.73,
  FUSION_RED: 2.9,
  GAMMA: 0.35,
  G_AGUA: 900,
  G_FUEGO: 180,
  G_SINTESIS: 1 / 1200,
  HUELLA_FORMA: 1,
  J_ENCENDER: 2000,
  KAPPA0: 60,
  KAPPA_SUELO: 105,
  KAPPA_SUELO_HH: 175,
  KG_POR_UNIDAD_MATERIAL: 5,
  LINAJE_HUMANO: 0,
  M0: 0.05,
  MADUREZ_MASA: 0.6,
  MARGEN_EMPATE_HZ: 0.02,
  MASA_ADULTA_HUMANA: 60,
  MORTALES_COMUNIDAD: 3,
  MUTACION_GEN: 0.03,
  MUTACION_LNMASA: 0.05,
  NE: 8,
  NIVEL_CATALIZADO: 2,
  NU: 1e9,
  OLVIDO_HABITUACION: 1 / 10000,
  OLVIDO_RECETA: 0.05,
  ORDEN_MAX: 3,
  PASO_CARNIVORIA: 1 / 32,
  PASO_LNMASA: 1 / 24,
  PAULING: 96.5,
  PENDIENTE_MONTON: 0.5,
  PERCOLACION: 0.3,
  PERIODO_REBALANCEO_TICKS: 240,
  PESO_EMA: 0.25,
  POTENCIA_TRABAJO: 75,
  PROB_CRUZAR: 0.35,
  PROB_VARIAR_CONOCIDA: 0.72,
  PUNTO_DRAPER_K: 798,
  R: 0.008314,
  RADIO_ALARMA: 6,
  RADIO_CONVIVENCIA_CELDAS: 3,
  RADIO_VISTA_GEN: 4,
  RADIO_VISTA_MIN: 2,
  REPARTO_AGUA_TUBO: 0.05,
  RESERVA_OBJETIVO_J_KG: 216_000,
  RIESGO_ABANDONO: 0.001,
  R_RIGIDEZ: 2.4,
  SALUD_FERTIL: 0.55,
  SEGUNDOS_TICK: 36,
  SOLAPE_IDENTIDAD: 0.5,
  SORBO_KG: 0.05,
  S_GAS: 0.18,
  TASA_BEBER: 8e-4,
  TASA_EXTRACCION: 5e-4,
  TASA_INGESTA: 8e-5,
  TASA_PASTOREO: 4.8e-4,
  TAU_ALARMA: 240,
  TAU_MOJAR: 50,
  TAU_RECETA_APRENDIZAJE: 4,
  TAU_RECETA_BASE: 1,
  TAU_VINCULO: 3,
  TENACIDAD_ANCHO: 0.8,
  TENACIDAD_METAL: 0.4,
  TENACIDAD_RED: 0.6,
  THETA_VINCULO: 0.22,
  TRABAJO_J_TICK: 2700,
  TRABAJO_MORDISCO: 100,
  TRABAJO_UNIR: 100,
  TRANSITO_TICKS: 600,
  TROUTON_J: 0.088,
  T_CUERPO: 310,
  UMBRAL_DESEQUILIBRIO: 1.3,
  VELOCIDAD_EXPONENTE: 0.17,
  VELOCIDAD_L0: 0.25,
  VENTANAS_DESEQUILIBRADAS: 3,
  VENTILACION: 1,
  VIDA_EXPONENTE: 0.25,
  VIDA_L0: 20000,
  VINCULO_MINIMO: 0.01,
};

test('naturaleza exporta el catálogo cerrado y cada número es finito', () => {
  const estructurados = ['ELEMENTOS', 'KAPPA_HUMANA', 'TABLA', 'UNIDAD_HUMANA', 'VOLUMEN_ATOMO'];
  assert.equal(Object.keys(NUMEROS_NATURALEZA).length, 128);
  assert.deepEqual(
    Object.keys(nat).sort(),
    [...Object.keys(NUMEROS_NATURALEZA), ...estructurados].sort(),
  );
  for (const [clave, valor] of Object.entries(NUMEROS_NATURALEZA)) {
    const actual = (nat as Record<string, unknown>)[clave];
    assert.equal(actual, valor, clave);
    assert.equal(typeof actual, 'number');
    assert.equal(Number.isFinite(actual), true, clave);
    assert.equal(Object.is(actual, -0), false, clave);
  }
});

test('la tabla periódica de V23 conserva elementos, valencias y la enmienda de los metales', () => {
  assert.deepEqual(nat.ELEMENTOS, ['H', 'C', 'N', 'O', 'P', 'Si', 'Ca', 'Fe']);
  assert.equal(nat.NE, nat.ELEMENTOS.length);
  assert.equal(new Set(nat.ELEMENTOS).size, nat.NE);
  assert.equal(nat.TABLA.length, nat.NE);
  assert.deepEqual(nat.VOLUMEN_ATOMO, [5, 7, 7.5, 7.5, 15, 12, 18, 8.5]);
  assert.equal(nat.VOLUMEN_ATOMO.length, nat.NE);
  assert.deepEqual(nat.TABLA, [
    { valencia: 1, chi: 2.2, dPropia: 436, dDosCentros: 436, pi: 0, masa: 1.008 },
    { valencia: 4, chi: 2.55, dPropia: 346, dDosCentros: 346, pi: 266, masa: 12.011 },
    { valencia: 3, chi: 3.04, dPropia: 167, dDosCentros: 167, pi: 300, masa: 14.007 },
    { valencia: 2, chi: 3.44, dPropia: 142, dDosCentros: 142, pi: 352, masa: 15.999 },
    { valencia: 5, chi: 2.19, dPropia: 201, dDosCentros: 201, pi: 15, masa: 30.974 },
    { valencia: 4, chi: 1.9, dPropia: 222, dDosCentros: 222, pi: 0, masa: 28.085 },
    { valencia: 2, chi: 1, dPropia: 178, dDosCentros: 13, pi: 0, masa: 40.078 },
    { valencia: 3, chi: 1.86, dPropia: 275, dDosCentros: 110, pi: 0, masa: 55.845 },
  ]);
  const conPi = new Set(['C', 'N', 'O', 'P']);
  for (let i = 0; i < nat.NE; i++) {
    const fila: nat.ConstantesElemento = nat.TABLA[i]!;
    const nombre: nat.Elemento = nat.ELEMENTOS[i]!;
    assert.deepEqual(Object.keys(fila), ['valencia', 'chi', 'dPropia', 'dDosCentros', 'pi', 'masa']);
    assert.equal(Number.isInteger(fila.valencia) && fila.valencia > 0, true, nombre);
    assert.equal(fila.pi >= 0, true, nombre);
    assert.equal(fila.pi > 0, conPi.has(nombre), nombre);
    assert.equal(fila.masa > 0 && fila.chi > 0 && fila.dPropia > 0 && fila.dDosCentros >= 0, true, nombre);
    assert.equal(nat.VOLUMEN_ATOMO[i]! > 0, true, nombre);
    const metal: boolean = nombre === 'Ca' || nombre === 'Fe';
    assert.equal(fila.dDosCentros === fila.dPropia, !metal, nombre);
    if (metal) assert.equal(fila.dDosCentros < fila.dPropia, true, nombre);
  }
  const fe = nat.TABLA[nat.ELEMENTOS.indexOf('Fe')]!;
  const ca = nat.TABLA[nat.ELEMENTOS.indexOf('Ca')]!;
  assert.ok(fe.chi >= 1.845 && fe.chi <= 1.87);
  assert.ok(fe.dDosCentros >= 102 && fe.dDosCentros <= 119);
  assert.ok(ca.dDosCentros >= 0 && ca.dDosCentros <= ca.dPropia);
});

test('los enlaces y las ventanas de calibración de naturaleza se mantienen dentro de su intervalo', () => {
  const idx = (simbolo: (typeof nat.ELEMENTOS)[number]): number => nat.ELEMENTOS.indexOf(simbolo);
  const cruzado = (a: number, b: number, orden: number): number => {
    const izq = nat.TABLA[a]!;
    const der = nat.TABLA[b]!;
    const delta = izq.chi - der.chi;
    return (izq.dDosCentros + der.dDosCentros) / 2
      + orden * nat.PAULING * delta * delta
      + (orden - 1) * Math.sqrt(izq.pi * der.pi);
  };
  const feO = cruzado(idx('Fe'), idx('O'), 1);
  const feC = cruzado(idx('Fe'), idx('C'), 1);
  assert.ok(feO >= 363 && feO <= 371);
  assert.ok(feC <= 310);
  assert.ok(feC < (nat.TABLA[idx('Fe')]!.dPropia + nat.TABLA[idx('C')]!.dPropia) / 2);
  const oxigeno = nat.TABLA[idx('O')]!;
  assert.equal(oxigeno.dPropia + oxigeno.pi, 494);
  assert.ok(nat.KAPPA_SUELO_HH >= nat.GAMMA * (oxigeno.dPropia + oxigeno.pi));
  assert.ok(nat.KAPPA0 >= 0 && nat.KAPPA0 <= 120);
  assert.ok(nat.KAPPA_SUELO >= 100);
  assert.ok(nat.E_RES_IONICO >= 110 && nat.E_RES_IONICO <= 137);
  assert.ok(nat.E_HID_IONICO >= 1 && nat.E_HID_IONICO <= 75);
  assert.ok(nat.E_CAT_IONICO >= 67);
  assert.ok(nat.FUSION_MOLECULA >= 0.45 && nat.FUSION_MOLECULA < 295 / 371);
  assert.ok(nat.EMPAQUETADO_BASE >= 0.35 && nat.EMPAQUETADO_BASE <= 0.95);
  assert.ok(nat.EMPAQUETADO_POR_R >= 0 && nat.EMPAQUETADO_POR_R <= 0.4);
  assert.ok(nat.TENACIDAD_RED >= 0 && nat.TENACIDAD_RED <= 1);
  assert.ok(nat.TENACIDAD_ANCHO >= 0.2 && nat.TENACIDAD_ANCHO <= 2.4);
  assert.ok(nat.TENACIDAD_METAL >= 0 && nat.TENACIDAD_METAL <= 1);
  const dchi = (a: number, b: number): number => Math.abs(nat.TABLA[a]!.chi - nat.TABLA[b]!.chi);
  assert.ok(dchi(idx('O'), idx('Ca')) > nat.DCHI_IONICO);
  assert.ok(dchi(idx('O'), idx('H')) < nat.DCHI_IONICO);
  assert.equal(nat.ORDEN_MAX, 3);
  assert.equal(nat.NIVEL_CATALIZADO, 2);
  assert.ok(nat.PUNTO_DRAPER_K > nat.T_CUERPO && nat.T_CUERPO > nat.FUSION_HIELO_K);
  assert.ok(nat.CONDUCTANCIA_PIEL_MIN < nat.CONDUCTANCIA_PIEL_MAX);
  assert.ok(nat.PESO_EMA > 0 && nat.PESO_EMA <= 1);
  assert.ok(nat.COTA_RETRASO > 0 && nat.COTA_RETRASO < 1);
  assert.equal(1 / nat.COTA_RETRASO, 4);
  assert.ok(nat.UMBRAL_DESEQUILIBRIO > 1);
  assert.equal(nat.RADIO_VISTA_MIN + nat.RADIO_VISTA_GEN, 6);
});

test('las identidades de tiempo, reserva, fuego y cuerpo salen de la misma aritmética', () => {
  assert.equal(DEMOGRAPHY_TICKS_PER_DAY, 2400);
  assert.equal(nat.SEGUNDOS_TICK, 86400 / DEMOGRAPHY_TICKS_PER_DAY);
  assert.equal(nat.G_FUEGO, 100 * 0.05 * nat.SEGUNDOS_TICK);
  assert.equal(nat.G_AGUA, 500 * 0.05 * nat.SEGUNDOS_TICK);
  assert.equal(nat.TRABAJO_J_TICK, nat.POTENCIA_TRABAJO * nat.SEGUNDOS_TICK);
  assert.equal(1 / nat.G_SINTESIS, DEMOGRAPHY_TICKS_PER_DAY / 2);
  assert.equal(nat.RESERVA_OBJETIVO_J_KG, 2 * DEMOGRAPHY_TICKS_PER_DAY * nat.BASAL_J_KG_TICK);
  assert.equal(nat.RESERVA_OBJETIVO_J_KG / 2, nat.BASAL_J_KG_TICK * DEMOGRAPHY_TICKS_PER_DAY * nat.DIAS_ABORTO);
  assert.equal(nat.TRANSITO_TICKS, (DEMOGRAPHY_TICKS_PER_DAY * 6) / 24);
  assert.equal(nat.TAU_ALARMA * 24, (DEMOGRAPHY_TICKS_PER_DAY * 12) / 5);
  assert.equal(nat.OLVIDO_HABITUACION * 10000, 1);
  assert.equal(nat.PASO_LNMASA * 24, 1);
  assert.equal(nat.PASO_CARNIVORIA * 32, 1);
  assert.equal(nat.AGUA_FORRAJE_POR_SECO / (nat.AGUA_FORRAJE_POR_SECO + 1), 2 / 3);
  const caudal = 0.05 / (nat.FRACCION_VIDA_GESTACION_FAUNA * nat.ESCALA_SINTESIS_FAUNA);
  assert.ok(Math.abs(caudal - 0.017) < 5e-4);
  assert.deepEqual(nat.KAPPA_HUMANA, [nat.KAPPA0, 72, 110, nat.KAPPA0]);
  assert.equal(nat.KAPPA_HUMANA.length, 4);
  for (const kappa of nat.KAPPA_HUMANA) assert.equal(Number.isFinite(kappa) && kappa > 0, true);
  assert.deepEqual(nat.UNIDAD_HUMANA, { H2O: 40, proteina: 7, CH2: 12, orgP: 1 });
  assert.equal(
    nat.UNIDAD_HUMANA.H2O + nat.UNIDAD_HUMANA.proteina + nat.UNIDAD_HUMANA.CH2 + nat.UNIDAD_HUMANA.orgP,
    60,
  );
  assert.equal(nat.LINAJE_HUMANO, 0);
  assert.equal(nat.MASA_ADULTA_HUMANA, 60);
});

test('la paleta del minimapa tiene 16 colores hex distintos y los nibbles la indexan', () => {
  assert.deepEqual(MINIMAP_PALETTE, [
    '#14404a', '#237178', '#d9c088', '#7ca163', '#3b6e44', '#4a7d6c', '#8f8b84', '#c4b454',
    '#cbb99b', '#e08a4c', '#cfd5d6', '#b57e58', '#5d8a55', '#d97b54', '#87b8a8', '#20302a',
  ]);
  assert.equal(MINIMAP_PALETTE.length, 16);
  assert.equal(new Set(MINIMAP_PALETTE).size, 16);
  for (let i = 0; i < MINIMAP_PALETTE.length; i++) {
    const color = MINIMAP_PALETTE[i]!;
    assert.match(color, /^#[0-9a-f]{6}$/);
    assert.equal(Number.parseInt(i.toString(16), 16), i);
  }
  const celdas = '0123456789abcdef';
  const colores = [...celdas].map((ch) => MINIMAP_PALETTE[Number.parseInt(ch, 16)]!);
  assert.deepEqual(colores, [...MINIMAP_PALETTE]);
  assert.deepEqual([...('f'.repeat(16))].map((ch) => MINIMAP_PALETTE[Number.parseInt(ch, 16)]), Array(16).fill('#20302a'));
  const alterna = [...('0f'.repeat(8))].map((ch) => MINIMAP_PALETTE[Number.parseInt(ch, 16)]);
  const pares: string[] = [];
  for (let i = 0; i < 16; i++) pares.push(i % 2 === 0 ? '#14404a' : '#20302a');
  assert.deepEqual(alterna, pares);
});

test('los contratos del mapa, el directorio y los susurros cubren sus uniones', () => {
  const intenciones = ['travel', 'explore', 'gather', 'build', 'craft', 'tend'] as const;
  const estados = ['latent', 'heard', 'fulfilled', 'faded'] as const;
  const marcas = ['S', 'I', 'community', 'herd', 'whisper'] as const;
  const roles = ['S', 'I', 'neighbor'] as const;
  const etapas = ['juvenile', 'adult', 'senescent'] as const;
  contratoIgual<(typeof intenciones)[number], DivineWhisperIntent>(true);
  contratoIgual<(typeof estados)[number], DivineWhisperStatus>(true);
  contratoIgual<(typeof marcas)[number], WorldMapMarker['kind']>(true);
  contratoIgual<(typeof roles)[number], DirectoryPersonEntry['role']>(true);
  contratoIgual<(typeof etapas)[number], NonNullable<DirectoryPersonEntry['lifeStage']>>(true);
  const chunk: WorldMapChunkSummary = { cx: 2, cy: -3, cells: '0123456789abcdef', active: true };
  assert.equal(chunk.cx * 16, 32);
  assert.equal(chunk.cy * 16, -48);
  assert.equal(chunk.cells.length, 16);
  const marcadores: readonly WorldMapMarker[] = [
    { kind: 'S', id: 's', name: 'S', x: 1, y: 2 },
    { kind: 'I', id: 'i', name: 'I', x: 3, y: 4, color: '#fff', count: 1 },
    { kind: 'community', id: 'c', name: 'C', x: 0, y: 0, color: MINIMAP_PALETTE[9] },
    { kind: 'herd', id: 'h', name: 'H', x: -1, y: 5, count: 4 },
    { kind: 'whisper', id: 'w', name: 'W', x: 8, y: 9 },
  ];
  const mapa: WorldMapResponse = {
    tick: 10,
    day: 2,
    discoveredChunks: 1,
    activeChunks: 1,
    bounds: { minCx: -3, maxCx: 2, minCy: -3, maxCy: 2 },
    chunks: [chunk],
    markers: [...marcadores],
  };
  assert.equal(mapa.chunks.every((c) => c.cx >= mapa.bounds.minCx && c.cx <= mapa.bounds.maxCx), true);
  assert.equal(mapa.markers.length, marcas.length);
  assert.equal(new Set(mapa.markers.map((m) => m.kind)).size, marcas.length);
  const vacio: WorldMapResponse = {
    tick: 0, day: 0, discoveredChunks: 0, activeChunks: 0,
    bounds: { minCx: 0, maxCx: 0, minCy: 0, maxCy: 0 },
    chunks: [], markers: [],
  };
  assert.equal(vacio.chunks.length + vacio.markers.length, 0);
  const persona: DirectoryPersonEntry = {
    id: 'p', name: 'Ada', role: 'neighbor', x: 1, y: 2, action: 'andar', age: 30, generation: 1,
    communityId: null, hunger: 0.2, energy: 0.8, craftFocus: 'telar', craftTint: '#abc', health: 0.9, lifeStage: 'adult',
  };
  const comunidad: DirectoryCommunityEntry = {
    id: 'c', name: 'Rio', x: 1, y: 1, color: '#e08a4c', memberCount: 3, cooperation: 0.5, disputes: 0,
  };
  const estructura: DirectoryStructureEntry = {
    id: 'e', name: 'Horno', x: 4, y: 5, cells: 6, kilnTier: 1, tint: '#d97b54', condition: 0.7,
  };
  const rebano: DirectoryHerdEntry = { species: 'ciervo', x: 7, y: 8, count: 3, tameCount: 1, avgHabituation: 0.2 };
  const directorio: WorldDirectoryResponse = {
    tick: 10, day: 2, totalPeople: 1, totalAnimals: 3, totalTameAnimals: 1, totalStructures: 1, totalPolyominoes: 0,
    people: [persona], communities: [comunidad], structures: [estructura], herds: [rebano],
  };
  assert.equal(directorio.people.length, directorio.totalPeople);
  assert.equal(directorio.herds.reduce((suma, h) => suma + h.count, 0), directorio.totalAnimals);
  assert.equal(directorio.herds.reduce((suma, h) => suma + h.tameCount, 0), directorio.totalTameAnimals);
  assert.equal(directorio.structures.length, directorio.totalStructures);
  assert.equal(persona.communityId, null);
  const susurros: DivineWhisper[] = intenciones.map((intent, i) => ({
    id: `s${i}`,
    createdTick: i,
    createdDay: 0,
    personId: i === 0 ? null : 'p',
    personName: i === 0 ? undefined : 'Ada',
    intent,
    x: i,
    y: i + 1,
    note: i === 0 ? '' : 'nota',
    status: estados[i % estados.length]!,
    heardTick: 3,
    heardById: 'p',
    heardByName: 'Ada',
    resolvedTick: 4,
  }));
  assert.equal(susurros.length, intenciones.length);
  assert.equal(susurros[0]!.personId, null);
  assert.equal(susurros[0]!.note, '');
  const pedido: DivineWhisperRequest = { intent: 'tend', x: 1, y: 2 };
  const pedidoNombrado: DivineWhisperRequest = { personId: null, intent: 'build', x: 0, y: 0, note: '' };
  assert.equal(pedido.personId, undefined);
  assert.equal(pedidoNombrado.personId, null);
  assert.equal(pedidoNombrado.note, '');
});

test('splitParamList corta por comas externas y conserva las que viven en JSON o en comillas', () => {
  assert.deepEqual(splitParamList(''), ['']);
  assert.deepEqual(splitParamList('   '), ['']);
  assert.deepEqual(splitParamList('   a   '), ['a']);
  assert.deepEqual(splitParamList('a=v,b=w'), ['a=v', 'b=w']);
  assert.deepEqual(splitParamList(' a=v , b=w '), ['a=v', 'b=w']);
  assert.deepEqual(splitParamList('  a = 1  ,  b = 2  '), ['a = 1', 'b = 2']);
  assert.deepEqual(splitParamList('a=1,\tb=2'), ['a=1', 'b=2']);
  assert.deepEqual(splitParamList('a=1,\nb=2'), ['a=1', 'b=2']);
  assert.deepEqual(splitParamList('a,,b'), ['a', '', 'b']);
  assert.deepEqual(splitParamList('a,'), ['a', '']);
  assert.deepEqual(splitParamList(',a'), ['', 'a']);
  assert.deepEqual(splitParamList(','), ['', '']);
  assert.deepEqual(splitParamList(' , '), ['', '']);
  assert.deepEqual(splitParamList('a,   ,b'), ['a', '', 'b']);
  assert.deepEqual(splitParamList('motor.gpu=[],[0],[0,1]'), ['motor.gpu=[]', '[0]', '[0,1]']);
  assert.deepEqual(
    splitParamList('a=["x,y","quote\\"comma,",{"z":[1,2]}],b=2'),
    ['a=["x,y","quote\\"comma,",{"z":[1,2]}]', 'b=2'],
  );
  assert.deepEqual(splitParamList('a={x:1,y:[2,3]},b="z,w",c=3'), ['a={x:1,y:[2,3]}', 'b="z,w"', 'c=3']);
  assert.deepEqual(splitParamList('v23={"materia":true,"cuerpos":false},motor.hilos=2'), [
    'v23={"materia":true,"cuerpos":false}', 'motor.hilos=2',
  ]);
  assert.deepEqual(splitParamList('a=[{},{"b":[1,2]}],c=3'), ['a=[{},{"b":[1,2]}]', 'c=3']);
  assert.deepEqual(splitParamList('a="[",b=1'), ['a="["', 'b=1']);
  assert.deepEqual(splitParamList('a="]",b=[1,2]'), ['a="]"', 'b=[1,2]']);
  assert.deepEqual(splitParamList('[],{}'), ['[]', '{}']);
  assert.deepEqual(splitParamList('a={},b=[],c=""'), ['a={}', 'b=[]', 'c=""']);
  assert.deepEqual(splitParamList('""'), ['""']);
  assert.deepEqual(splitParamList('"\\\\"'), ['"\\\\"']);
  assert.deepEqual(splitParamList('a="x\\,y",b=1'), ['a="x\\,y"', 'b=1']);
  assert.deepEqual(splitParamList('a="say \\"hi, there\\"",b=2'), ['a="say \\"hi, there\\""', 'b=2']);
  assert.deepEqual(splitParamList('a="x,\ny",b=1'), ['a="x,\ny"', 'b=1']);
  assert.deepEqual(splitParamList('a="\\\\",b'), ['a="\\\\"', 'b']);
  assert.deepEqual(splitParamList('a=\\,b=1'), ['a=\\', 'b=1']);
  assert.deepEqual(splitParamList('nombre=café,otro=1'), ['nombre=café', 'otro=1']);
  assert.deepEqual(splitParamList("a='x,y'"), ["a='x", "y'"]);
  assert.deepEqual(splitParamList('a，b'), ['a，b']);
  assert.deepEqual(splitParamList('a=1;b=2'), ['a=1;b=2']);
});

test('splitParamList rechaza comillas o delimitadores sin cerrar y los pares cruzados', () => {
  for (const entrada of ['a=]', 'a=[1,2}', 'a={]', 'a=[}', '{[}]', '[],]', 'a=[1]]', 'a=}', 'a={b:[1,2}]']) {
    assert.throws(() => splitParamList(entrada), exige(MSG_DESEQ));
  }
  for (const entrada of ['a=[1,2', 'a="x\\"', '"', 'a="[}', 'a={b:1', '"\\', 'a="']) {
    assert.throws(() => splitParamList(entrada), exige(MSG_ABIERTO));
  }
  const rng = aleatorio(99);
  const alfabeto = 'abcXYZ0123=_.-';
  for (let n = 0; n < 80; n++) {
    const cuenta = 1 + Math.floor(rng() * 6);
    const piezas: string[] = [];
    for (let i = 0; i < cuenta; i++) {
      const largo = Math.floor(rng() * 8);
      let pieza = '';
      for (let j = 0; j < largo; j++) pieza += alfabeto[Math.floor(rng() * alfabeto.length)]!;
      if (i % 3 === 1) pieza = `[${pieza}]`;
      else if (i % 3 === 2) pieza = `{"k":"${pieza}"}`;
      piezas.push(pieza);
    }
    assert.deepEqual(splitParamList(piezas.join(',')), piezas);
    assert.deepEqual(splitParamList(piezas.map((p) => `  ${p}  `).join(',')), piezas);
  }
});

test('los interruptores apagados son el mundo previo: congelados, cadencia 60 y sin leyes', () => {
  assert.deepEqual(INTERRUPTORES_APAGADOS, {
    cohesion: false, natalidad: false, comunidades: false,
    materia: false, cuerpos: false, fauna: false, tecnica: false, obra: false,
    intentos: false, duenos: false, rebalanceo: false, materiaGpu: false,
    fotograma: false, guardadoCompleto: false,
    cadenciaMateria: 60,
  });
  assert.equal(Object.isFrozen(INTERRUPTORES_APAGADOS), true);
  assert.equal(Object.isFrozen(REQUIERE), true);
  assert.throws(() => {
    (INTERRUPTORES_APAGADOS as { cohesion: boolean }).cohesion = true;
  }, TypeError);
  assert.equal(INTERRUPTORES_APAGADOS.cohesion, false);
  const copia: InterruptoresV23 = { ...INTERRUPTORES_APAGADOS };
  assert.equal(Object.isFrozen(copia), false);
  copia.cohesion = true;
  assert.equal(INTERRUPTORES_APAGADOS.cohesion, false);
  assert.equal(todosApagados(INTERRUPTORES_APAGADOS), true);
  assert.equal(todosApagados(copia), false);
  assert.deepEqual(INTERRUPTORES, [
    'cohesion', 'natalidad', 'comunidades',
    'materia', 'cuerpos', 'fauna', 'tecnica', 'obra',
    'intentos', 'duenos', 'rebalanceo', 'materiaGpu',
    'fotograma', 'guardadoCompleto',
  ]);
  assert.equal(INTERRUPTORES.includes('cadenciaMateria' as Interruptor), false);
  assert.equal(INTERRUPTORES.length, 14);
  const desdeClaves = (Object.keys(INTERRUPTORES_APAGADOS) as (keyof InterruptoresV23)[])
    .filter((k): k is Interruptor => typeof INTERRUPTORES_APAGADOS[k] === 'boolean');
  assert.deepEqual(INTERRUPTORES, desdeClaves);
});

test('REQUIERE y ORDEN_ENCENDIDO son la misma familia y el orden respeta las exigencias', () => {
  assert.deepEqual(ORDEN_ENCENDIDO, [
    'guardadoCompleto', 'fotograma', 'cohesion', 'natalidad', 'comunidades',
    'materia', 'cuerpos', 'fauna', 'tecnica', 'obra', 'intentos', 'duenos', 'rebalanceo', 'materiaGpu',
  ]);
  assert.deepEqual(REQUIERE, {
    cohesion: [], natalidad: [], comunidades: [],
    materia: [], cuerpos: ['materia', 'natalidad'], fauna: ['cuerpos'], tecnica: ['cuerpos'], obra: ['tecnica'],
    intentos: ['cohesion', 'natalidad', 'comunidades', 'fauna', 'obra'],
    duenos: ['intentos'], rebalanceo: ['duenos'], materiaGpu: ['materia'],
    fotograma: [], guardadoCompleto: [],
  });
  assert.deepEqual([...ORDEN_ENCENDIDO].sort(), [...INTERRUPTORES].sort());
  assert.deepEqual(Object.keys(REQUIERE).sort(), [...INTERRUPTORES].sort());
  assert.equal(new Set(ORDEN_ENCENDIDO).size, ORDEN_ENCENDIDO.length);
  const visitar = (k: Interruptor, pila: readonly Interruptor[]): void => {
    assert.equal(pila.includes(k), false, `ciclo ${[...pila, k].join('>')}`);
    assert.equal(REQUIERE[k].includes(k), false);
    assert.equal(new Set(REQUIERE[k]).size, REQUIERE[k].length);
    for (const req of REQUIERE[k]) {
      assert.equal(INTERRUPTORES.includes(req), true);
      assert.ok(ORDEN_ENCENDIDO.indexOf(req) < ORDEN_ENCENDIDO.indexOf(k), `${k} antes de ${req}`);
      visitar(req, [...pila, k]);
    }
  };
  for (const k of INTERRUPTORES) visitar(k, []);
});

function cierreMinimo(objetivo: Interruptor): InterruptoresV23 {
  const v: InterruptoresV23 = { ...INTERRUPTORES_APAGADOS };
  const pila: Interruptor[] = [objetivo];
  const vistos = new Set<Interruptor>();
  while (pila.length > 0) {
    const actual = pila.pop();
    if (actual === undefined || vistos.has(actual)) continue;
    vistos.add(actual);
    v[actual] = true;
    for (const req of REQUIERE[actual]) pila.push(req);
  }
  return v;
}

test('exigirCoherentes acepta el cierre de cada ley y nombra la primera exigencia que falta', () => {
  exigirCoherentes(INTERRUPTORES_APAGADOS);
  const rara: InterruptoresV23 = { ...INTERRUPTORES_APAGADOS, cadenciaMateria: Number.NaN };
  exigirCoherentes(rara);
  assert.equal(todosApagados(rara), false);
  for (const k of INTERRUPTORES) {
    const solo: InterruptoresV23 = { ...INTERRUPTORES_APAGADOS, [k]: true };
    const reqs = REQUIERE[k];
    if (reqs.length === 0) {
      exigirCoherentes(solo);
      assert.equal(todosApagados(solo), false);
    } else {
      assert.throws(() => exigirCoherentes(solo), exige(`Interruptores incoherentes: v23.${k} exige v23.${reqs[0]}.`));
    }
    const cerrado = cierreMinimo(k);
    exigirCoherentes(cerrado);
    assert.equal(cerrado[k], true);
    assert.equal(cerrado.cadenciaMateria, 60);
    assert.equal(todosApagados(cerrado), false);
    for (const req of reqs) {
      const roto = cierreMinimo(k);
      roto[req] = false;
      let encendido: Interruptor | undefined;
      let requisitoFaltante: Interruptor | undefined;
      for (const candidato of INTERRUPTORES) {
        if (!roto[candidato]) continue;
        const falta = REQUIERE[candidato].find((r) => !roto[r]);
        if (falta === undefined) continue;
        encendido = candidato;
        requisitoFaltante = falta;
        break;
      }
      assert.ok(encendido !== undefined && requisitoFaltante !== undefined);
      assert.throws(
        () => exigirCoherentes(roto),
        exige(`Interruptores incoherentes: v23.${encendido} exige v23.${requisitoFaltante}.`),
      );
    }
  }
  assert.throws(
    () => exigirCoherentes({ ...INTERRUPTORES_APAGADOS, fauna: true, obra: true }),
    exige('Interruptores incoherentes: v23.fauna exige v23.cuerpos.'),
  );
  assert.throws(
    () => exigirCoherentes({ ...INTERRUPTORES_APAGADOS, intentos: true, natalidad: true }),
    exige('Interruptores incoherentes: v23.intentos exige v23.cohesion.'),
  );
  assert.throws(
    () => exigirCoherentes({ ...INTERRUPTORES_APAGADOS, intentos: true, cohesion: true }),
    exige('Interruptores incoherentes: v23.intentos exige v23.natalidad.'),
  );
  assert.throws(
    () => exigirCoherentes({ ...INTERRUPTORES_APAGADOS, cuerpos: true, natalidad: true }),
    exige('Interruptores incoherentes: v23.cuerpos exige v23.materia.'),
  );
  const materiaGpu: InterruptoresV23 = { ...INTERRUPTORES_APAGADOS, materia: true, materiaGpu: true };
  exigirCoherentes(materiaGpu);
  const soloFotograma: InterruptoresV23 = { ...INTERRUPTORES_APAGADOS, fotograma: true };
  exigirCoherentes(soloFotograma);
});

test('todosApagados exige el vector booleano en falso y la cadencia de fábrica', () => {
  for (const cadencia of [0, 1, 59, 61, 60.5, -0, Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY]) {
    assert.equal(todosApagados({ ...INTERRUPTORES_APAGADOS, cadenciaMateria: cadencia }), false);
  }
  assert.equal(todosApagados({ ...INTERRUPTORES_APAGADOS, cadenciaMateria: 60 }), true);
  for (const k of INTERRUPTORES) {
    assert.equal(todosApagados({ ...INTERRUPTORES_APAGADOS, [k]: true }), false);
  }
});

test('escalón enciende el prefijo de ORDEN_ENCENDIDO, no muta el patrón y copia cada vez', () => {
  for (let i = 0; i < ORDEN_ENCENDIDO.length; i++) {
    const hasta = ORDEN_ENCENDIDO[i]!;
    const v = escalon(hasta);
    assert.equal(v.cadenciaMateria, INTERRUPTORES_APAGADOS.cadenciaMateria);
    assert.equal(todosApagados(v), false);
    exigirCoherentes(v);
    for (const k of INTERRUPTORES) assert.equal(v[k], ORDEN_ENCENDIDO.indexOf(k) <= i, `${hasta}:${k}`);
    const otra = escalon(hasta);
    otra[hasta] = false;
    assert.equal(escalon(hasta)[hasta], true);
    assert.equal(INTERRUPTORES_APAGADOS[hasta], false);
  }
  assert.equal(escalon('guardadoCompleto').fotograma, false);
  assert.equal(escalon('fotograma').guardadoCompleto, true);
  assert.equal(escalon('materia').materiaGpu, false);
  assert.equal(escalon('materia').guardadoCompleto, true);
  const completo = escalon('materiaGpu');
  for (const k of INTERRUPTORES) assert.equal(completo[k], true);
  const desconocido = escalon('ninguno' as Interruptor);
  for (const k of INTERRUPTORES) assert.equal(desconocido[k], true);
  assert.equal(desconocido.cadenciaMateria, 60);
  exigirCoherentes(desconocido);
  assert.equal(todosApagados(desconocido), false);
});
