/**
 * Pruebas del auditor de calidad (`scripts/ops/auditar-calidad.mts`):
 * fronteras de capas, ciclos de importación, exportaciones muertas,
 * cobertura JSDoc y puntos calientes. Cada fixture vive en un directorio
 * temporal y se borra al terminar.
 */
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  auditarCalidad,
  medirFuncionesArchivo,
  type CoberturaJsDoc,
  type FuncionCompleja,
  type InformeCalidad,
  type ViolacionCapa,
} from '../scripts/ops/auditar-calidad.mjs';

const RAIZ = resolve(fileURLToPath(new URL('..', import.meta.url)));

interface SalidaCli {
  codigo: number;
  stdout: string;
  stderr: string;
}

function escribir(dir: string, archivos: Record<string, string>): void {
  for (const [relativo, contenido] of Object.entries(archivos)) {
    const destino = join(dir, relativo);
    mkdirSync(join(destino, '..'), { recursive: true });
    writeFileSync(destino, contenido);
  }
}

function conFixture(archivos: Record<string, string>, fn: (dir: string) => void): void {
  const dir = mkdtempSync(join(tmpdir(), 'auditar-calidad-'));
  try {
    escribir(dir, archivos);
    fn(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

function correr(args: readonly string[]): SalidaCli {
  const res = spawnSync(process.execPath, ['--import', 'tsx', 'scripts/ops/auditar-calidad.mts', ...args], {
    cwd: RAIZ,
    encoding: 'utf8',
  });
  if (res.error) throw res.error;
  const stdout = typeof res.stdout === 'string' ? res.stdout : '';
  const stderr = typeof res.stderr === 'string' ? res.stderr : '';
  return { codigo: res.status ?? 1, stdout, stderr };
}

function correrLento(args: readonly string[]): Promise<SalidaCli> {
  return new Promise((resolver, rechazar) => {
    const child = spawn(process.execPath, ['--import', 'tsx', 'scripts/ops/auditar-calidad.mts', ...args], {
      cwd: RAIZ,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    const salida = child.stdout;
    if (!salida) {
      rechazar(new Error('el CLI no expuso stdout'));
      return;
    }
    const trozos: Buffer[] = [];
    const errores: Buffer[] = [];
    let pendientes = 0;
    let cerrado = false;
    let codigo = 1;
    const cerrar = (): void => {
      if (!cerrado || pendientes !== 0) return;
      resolver({
        codigo,
        stdout: Buffer.concat(trozos).toString('utf8'),
        stderr: Buffer.concat(errores).toString('utf8'),
      });
    };
    salida.on('data', (chunk: Buffer) => {
      pendientes += 1;
      salida.pause();
      setTimeout(() => {
        trozos.push(chunk);
        pendientes -= 1;
        salida.resume();
        cerrar();
      }, 10);
    });
    child.stderr?.on('data', (chunk: Buffer) => {
      errores.push(chunk);
    });
    child.on('error', rechazar);
    child.on('close', (code) => {
      cerrado = true;
      codigo = code ?? 1;
      cerrar();
    });
  });
}

function arbolJsonGrande(): Record<string, string> {
  const archivos: Record<string, string> = {};
  const cola = 'x'.repeat(180);
  for (let i = 0; i < 450; i += 1) {
    const n = String(i).padStart(4, '0');
    archivos[`src/shared/mod${n}.ts`] = `export function muerto${n}${cola}(): number { return ${i}; }\n`;
  }
  return archivos;
}

function lineaDe(src: string, aguja: string): number {
  const idx = src.indexOf(aguja);
  assert.ok(idx >= 0, aguja);
  let n = 1;
  for (let i = 0; i < idx; i += 1) if (src.charCodeAt(i) === 10) n += 1;
  return n;
}

function buscarFuncion(informe: InformeCalidad, archivo: string, nombre: string): FuncionCompleja {
  const hallada = informe.hotspots.funcionesMasComplejas.find((f) => f.archivo === archivo && f.nombre === nombre);
  assert.ok(hallada, `falta ${archivo} ${nombre}`);
  return hallada;
}

function porcentaje(documentados: number, total: number): number {
  if (total === 0) return 100;
  return Math.round((documentados * 1000) / total) / 10;
}

function exigirCubo(cubo: CoberturaJsDoc, documentados: number, total: number): void {
  assert.equal(cubo.documentados, documentados);
  assert.equal(cubo.total, total);
  assert.equal(cubo.porcentaje, porcentaje(documentados, total));
}

const CAPAS_LIMPIAS: Record<string, string> = {
  'src/shared/base.ts': 'export const base = 1;\n',
  'src/world/medio.ts': "import { base } from '../shared/base.js';\nexport const medio = base;\n",
  'src/server/api.ts': "import { medio } from '../world/medio.js';\nexport const api = medio;\n",
  'src/client/ui.ts': "import { base } from '../shared/base.js';\nexport const ui = base;\n",
};

const CAPAS_ROTAS: Record<string, string> = {
  'src/shared/base.ts': 'export const base = 1;\n',
  'src/shared/cruza.ts': "import type { Mundo } from '../world/mundo.js';\nexport interface Eco { m: Mundo }\n",
  'src/world/mundo.ts': 'export interface Mundo { n: number }\nexport const mundo = 1;\n',
  'src/world/baja.ts': "import { srv } from '../server/srv.js';\nimport { base } from '../shared/base.js';\nexport const bajo = srv + base;\n",
  'src/server/srv.ts': "export const srv = 1;\nvoid import('../client/ui.js');\n",
  'src/server/legal.ts': "import { mundo } from '../world/mundo.js';\nexport const desdeMundo = mundo;\n",
  'src/client/ui.ts': "import { srv } from '../server/srv.js';\nexport const ui = srv;\n",
  'src/client/legal.ts': "import { mundo } from '../world/mundo.js';\nexport const legal = mundo;\n",
};

const CICLO_VALOR: Record<string, string> = {
  'src/world/a.ts': "import { b } from './b.js';\nexport const a = b + 1;\n",
  'src/world/b.ts': "import { a } from './a.js';\nexport const b = a + 1;\n",
};

const CICLO_TIPO: Record<string, string> = {
  'src/world/t1.ts': "import { type Marca } from './t2.js';\nexport interface Lado { m: Marca }\nexport const ancla = 1;\n",
  'src/world/t2.ts': [
    "import { ancla, type Lado } from './t1.js';",
    'export interface Marca { n: number }',
    'function usa(x: Lado): number { return ancla + x.m.n; }',
    'void usa;',
    '',
  ].join('\n'),
};

const EXPORTS: Record<string, string> = {
  'src/world/a.ts': 'export function desdeEstrella(): number { return 1; }\nexport function muertoEstrella(): number { return 2; }\n',
  'src/world/b.ts': 'export function b(): number { return 3; }\nexport function muertoNombrado(): number { return 4; }\n',
  'src/world/c.ts': 'export function nunca(): number { return 5; }\nexport function directo(): number { return 6; }\n',
  'src/world/index.ts': "export * from './a.js';\nexport { b, muertoNombrado } from './b.js';\n",
  'src/world/desde-test.ts': 'export function desdeTest(): number { return 7; }\n',
  'src/world/desde-script.ts': 'export function desdeScript(): number { return 8; }\n',
  'src/client/usa.ts': [
    "import { b, desdeEstrella } from '../world/index.js';",
    "import { directo } from '../world/c.js';",
    'void desdeEstrella();',
    'void b();',
    'void directo();',
    '',
  ].join('\n'),
  'tests/consumo.ts': "import { desdeTest } from '../src/world/desde-test.js';\nvoid desdeTest();\n",
  'scripts/consumo.ts': "import { desdeScript } from '../src/world/desde-script.js';\nvoid desdeScript();\n",
};

const JSDOC: Record<string, string> = {
  'src/shared/api.ts': [
    '/** Documentada. */',
    'export function docShared(): void {',
    '  return;',
    '}',
    '',
    '// esto no es JSDoc',
    'export function sinShared(): void {',
    '  return;',
    '}',
    '',
    '/** Clase con contrato. */',
    'export class CajaShared {}',
    '',
    'export interface InterShared {',
    '  x: number;',
    '}',
    '',
    'export type Alias = number;',
    '',
    'function local(): void {',
    '  return;',
    '}',
    'void local();',
    '',
  ].join('\n'),
  'src/world/api.ts': ['/**', ' * Mundo.', ' */', 'export function docWorld(): void {', '  return;', '}', ''].join('\n'),
  'src/server/api.ts': 'export class Srv {}\n',
  'src/client/api.ts': [
    '/** Cliente. */',
    'export function docClient(): void {',
    '  return;',
    '}',
    '',
    '/** Interfaz de cliente. */',
    'export interface Cli {',
    '  n: number;',
    '}',
    '',
    'export function sinClient(): void {',
    '  return;',
    '}',
    '',
  ].join('\n'),
  'src/suelto.ts': ['/** Suelto. */', 'export function docOtro(): void {', '  return;', '}', ''].join('\n'),
};

const MEDIDAS = [
  '// comentario de linea',
  '',
  '/*',
  '  bloque',
  '  que ocupa',
  '  varias lineas',
  '*/',
  '',
  'export function conVoid(): void {',
  '  if (true) {',
  '    return;',
  '  }',
  '}',
  '',
  'export function conPromesa(): Promise<number> {',
  '  if (true) {',
  '    if (false) {',
  '      return 1;',
  '    }',
  '    return 2;',
  '  }',
  '  return 0;',
  '}',
  '',
  'export const cociente = (a: number, b: number): number => (a + b < 2 ? 1 : 2);',
  '',
  'export const promesa = (n: number): Promise<number> => (n < 0 ? Promise.resolve(0) : Promise.resolve(n));',
  '',
  'export class Caja {',
  '  metodo(): void {',
  '    return;',
  '  }',
  '',
  '  carga(): Promise<string> {',
  '    return \'ok\';',
  '  }',
  '}',
  '',
  'export function conTipoObjeto(): { a: number } {',
  '  return { a: 1 };',
  '}',
  '',
  'export function conNull(): null { return null; }',
  'export function conUndefined(): undefined { return undefined; }',
  'export function conNever(): never { throw new Error(\'x\'); }',
  '',
  'export function antesDelFinal(): void {',
  '  return;',
  '}',
  '',
  'export class Despues {',
  '  campo = 1;',
  '}',
  '',
].join('\n');

const VIOLACIONES_REPO: ViolacionCapa[] = [
  {
    origen: 'src/shared/types.ts',
    destino: 'src/world/motor/contratos.ts',
    capaOrigen: 'shared',
    capaDestino: 'world',
    linea: 9,
    esTipo: true,
    especificador: '../world/motor/contratos.js',
  },
  {
    origen: 'src/world/motor/base-pesos-corte.ts',
    destino: 'src/server/snapshot-packed-people.ts',
    capaOrigen: 'world',
    capaDestino: 'server',
    linea: 7,
    esTipo: false,
    especificador: '../../server/snapshot-packed-people.js',
  },
  {
    origen: 'src/world/motor/base-pesos-corte.ts',
    destino: 'src/server/snapshot-policy-pages.ts',
    capaOrigen: 'world',
    capaDestino: 'server',
    linea: 8,
    esTipo: false,
    especificador: '../../server/snapshot-policy-pages.js',
  },
  {
    origen: 'src/world/motor/personas-corte.ts',
    destino: 'src/server/snapshot-packed-people.ts',
    capaOrigen: 'world',
    capaDestino: 'server',
    linea: 6,
    esTipo: false,
    especificador: '../../server/snapshot-packed-people.js',
  },
  {
    origen: 'src/world/mundo/validar.ts',
    destino: 'src/server/snapshot-packed-people.ts',
    capaOrigen: 'world',
    capaDestino: 'server',
    linea: 21,
    esTipo: false,
    especificador: '../../server/snapshot-packed-people.js',
  },
];

describe('fronteras de capas', () => {
  it('acepta dependencias legales y sale con código 0', () => {
    conFixture(CAPAS_LIMPIAS, (dir) => {
      const informe = auditarCalidad(dir);
      assert.equal(informe.capas.violaciones.length, 0);
      assert.equal(informe.ok, true);
      const cli = correr(['--raiz', dir]);
      assert.equal(cli.codigo, 0);
    });
  });

  it('detecta cada violación de frontera, incluido import type e import()', () => {
    conFixture(CAPAS_ROTAS, (dir) => {
      const informe = auditarCalidad(dir);
      const esperadas: ViolacionCapa[] = [
        {
          origen: 'src/client/ui.ts',
          destino: 'src/server/srv.ts',
          capaOrigen: 'client',
          capaDestino: 'server',
          linea: 1,
          esTipo: false,
          especificador: '../server/srv.js',
        },
        {
          origen: 'src/server/srv.ts',
          destino: 'src/client/ui.ts',
          capaOrigen: 'server',
          capaDestino: 'client',
          linea: 2,
          esTipo: false,
          especificador: '../client/ui.js',
        },
        {
          origen: 'src/shared/cruza.ts',
          destino: 'src/world/mundo.ts',
          capaOrigen: 'shared',
          capaDestino: 'world',
          linea: 1,
          esTipo: true,
          especificador: '../world/mundo.js',
        },
        {
          origen: 'src/world/baja.ts',
          destino: 'src/server/srv.ts',
          capaOrigen: 'world',
          capaDestino: 'server',
          linea: 1,
          esTipo: false,
          especificador: '../server/srv.js',
        },
      ];
      assert.deepEqual(informe.capas.violaciones, esperadas);
      assert.equal(informe.ok, false);
      const cli = correr(['--raiz', dir]);
      assert.equal(cli.codigo, 1);
    });
  });

  it('no confirma un cruce hacia un archivo que no existe en disco', () => {
    conFixture({
      'src/shared/algo.ts': "import { fantasma } from '../world/no-existe.js';\nexport const eco = fantasma;\n",
    }, (dir) => {
      const informe = auditarCalidad(dir);
      assert.equal(informe.capas.violaciones.some((v) => v.destino === 'src/world/no-existe.ts'), false);
      assert.equal(informe.capas.violaciones.length, 0);
    });
  });
});

describe('ciclos de importación', () => {
  it('reporta el ciclo de valor con el camino exacto y --estricto sale 1', () => {
    conFixture(CICLO_VALOR, (dir) => {
      const informe = auditarCalidad(dir);
      assert.deepEqual(informe.ciclos.valor, [
        {
          miembros: ['src/world/a.ts', 'src/world/b.ts'],
          camino: ['src/world/a.ts', 'src/world/b.ts', 'src/world/a.ts'],
        },
      ]);
      assert.equal(informe.ciclos.tipo.length, 0);
      assert.equal(correr(['--raiz', dir]).codigo, 0);
      const estricto = correr(['--raiz', dir, '--estricto']);
      assert.equal(estricto.codigo, 1);
      assert.equal(auditarCalidad(dir, { estricto: true }).ok, false);
    });
  });

  it('un ciclo que solo cierra por tipo no es de valor y no falla ni en --estricto', () => {
    conFixture(CICLO_TIPO, (dir) => {
      const informe = auditarCalidad(dir);
      assert.equal(informe.ciclos.valor.length, 0);
      assert.deepEqual(informe.ciclos.tipo, [
        {
          miembros: ['src/world/t1.ts', 'src/world/t2.ts'],
          camino: ['src/world/t1.ts', 'src/world/t2.ts', 'src/world/t1.ts'],
        },
      ]);
      assert.equal(correr(['--raiz', dir]).codigo, 0);
      assert.equal(correr(['--raiz', dir, '--estricto']).codigo, 0);
      assert.equal(auditarCalidad(dir, { estricto: true }).ok, true);
    });
  });

  it('typeof import() e import().Tipo son aristas de tipo y no rompen --estricto', () => {
    conFixture({
      'src/world/a.ts': [
        "import { b, type AMod, type Otro } from './b.js';",
        'export const a = b;',
        'export interface Tipo { n: number }',
        'type Usa = AMod | Otro;',
        '',
      ].join('\n'),
      'src/world/b.ts': [
        'export const b = 1;',
        "export type AMod = typeof import('./a.js');",
        "type ConProp = typeof import('./a.js').Tipo;",
        "export type Otro = import('./a.js').Tipo;",
        '',
      ].join('\n'),
    }, (dir) => {
      const informe = auditarCalidad(dir);
      assert.equal(informe.ciclos.valor.length, 0);
      assert.ok(informe.ciclos.tipo.length > 0);
      assert.equal(informe.exportsMuertos.items.length, 0);
      const estricto = correr(['--raiz', dir, '--estricto']);
      assert.equal(estricto.codigo, 0);
      assert.equal(auditarCalidad(dir, { estricto: true }).ok, true);
    });
  });

  it('typeof import() en valor cierra ciclo y --estricto sale 1', () => {
    conFixture({
      'src/world/a.ts': [
        "import { kind } from './b.js';",
        'export const a = kind;',
        'export const caja = { k: typeof import(\'./b.js\') };',
        '',
      ].join('\n'),
      'src/world/b.ts': [
        "export const kind = typeof import('./a.js');",
        "const llamado = typeof import('./a.js').then;",
        'void llamado;',
        '',
      ].join('\n'),
    }, (dir) => {
      const informe = auditarCalidad(dir);
      assert.ok(informe.ciclos.valor.length > 0);
      assert.equal(informe.exportsMuertos.items.length, 0);
      const estricto = correr(['--raiz', dir, '--estricto']);
      assert.equal(estricto.codigo, 1);
      assert.equal(auditarCalidad(dir, { estricto: true }).ok, false);
    });
  });

  it('typeof import() en alias y en anotación es tipo y no rompe --estricto', () => {
    conFixture({
      'src/world/a.ts': [
        "import { b } from './b.js';",
        'export const a = b;',
        'export interface Tipo { n: number }',
        '',
      ].join('\n'),
      'src/world/b.ts': [
        'export const b = 1;',
        "type T = typeof import('./a.js');",
        "const x: typeof import('./a.js') = undefined as typeof import('./a.js');",
        "type U = T | typeof import('./a.js');",
        "type K = keyof typeof import('./a.js');",
        "type G = Map<typeof import('./a.js'), number>;",
        "type ConProp = typeof import('./a.js').Tipo;",
        'void x;',
        '',
      ].join('\n'),
    }, (dir) => {
      const informe = auditarCalidad(dir);
      assert.equal(informe.ciclos.valor.length, 0);
      assert.ok(informe.ciclos.tipo.length > 0);
      assert.equal(informe.exportsMuertos.items.length, 0);
      const estricto = correr(['--raiz', dir, '--estricto']);
      assert.equal(estricto.codigo, 0);
      assert.equal(auditarCalidad(dir, { estricto: true }).ok, true);
    });
  });

  it('typeof import() entre paréntesis o corchetes de tipo no rompe --estricto', () => {
    conFixture({
      'src/world/a.ts': [
        "import { b } from './b.js';",
        'export const a = b;',
        'export interface Tipo { n: number }',
        '',
      ].join('\n'),
      'src/world/b.ts': [
        'export const b = 1;',
        "type T = (typeof import('./a.js'));",
        "type G = Foo<(typeof import('./a.js'))>;",
        "type H = Map<string, (typeof import('./a.js'))>;",
        "type U = (A | typeof import('./a.js'));",
        "type L = [(typeof import('./a.js'))];",
        "const x: (typeof import('./a.js')) = undefined;",
        'void x;',
        '',
      ].join('\n'),
    }, (dir) => {
      const informe = auditarCalidad(dir);
      assert.equal(informe.ciclos.valor.length, 0);
      assert.ok(informe.ciclos.tipo.length > 0);
      assert.equal(informe.exportsMuertos.items.length, 0);
      const estricto = correr(['--raiz', dir, '--estricto']);
      assert.equal(estricto.codigo, 0);
      assert.equal(auditarCalidad(dir, { estricto: true }).ok, true);
    });
  });

  it('typeof import() entre paréntesis o corchetes de valor cierra ciclo y --estricto sale 1', () => {
    const esperarValor = (b: string): void => {
      conFixture({
        'src/world/a.ts': [
          "import { k } from './b.js';",
          'export const a = k;',
          '',
        ].join('\n'),
        'src/world/b.ts': b,
      }, (dir) => {
        const informe = auditarCalidad(dir);
        assert.ok(informe.ciclos.valor.length > 0);
        assert.equal(informe.exportsMuertos.items.length, 0);
        const estricto = correr(['--raiz', dir, '--estricto']);
        assert.equal(estricto.codigo, 1);
        assert.equal(auditarCalidad(dir, { estricto: true }).ok, false);
      });
    };
    esperarValor("export const k = (typeof import('./a.js'));\n");
    esperarValor("export const k = [(typeof import('./a.js'))];\n");
    esperarValor("export const k = (0 | typeof import('./a.js'));\n");
  });

  it('import().then() es arista de valor', () => {
    conFixture({
      'src/world/a.ts': "import { b } from './b.js';\nexport const a = b;\n",
      'src/world/b.ts': "export const b = 1;\nvoid import('./a.js').then((m) => m.a);\n",
    }, (dir) => {
      const informe = auditarCalidad(dir);
      assert.ok(informe.ciclos.valor.length > 0);
    });
  });

  it('type T = [string, (typeof import())] es ciclo de tipo y --estricto sale 0', () => {
    conFixture({
      'src/world/a.ts': "type T = [string, (typeof import('./b.js'))];\nexport const ancla = 1;\n",
      'src/world/b.ts': "import { ancla } from './a.js';\nexport const usado = ancla;\n",
    }, (dir) => {
      const informe = auditarCalidad(dir);
      assert.equal(informe.ciclos.valor.length, 0);
      assert.deepEqual(informe.ciclos.tipo, [
        {
          miembros: ['src/world/a.ts', 'src/world/b.ts'],
          camino: ['src/world/a.ts', 'src/world/b.ts', 'src/world/a.ts'],
        },
      ]);
      assert.equal(informe.exportsMuertos.items.length, 0);
      assert.equal(correr(['--raiz', dir, '--estricto']).codigo, 0);
      assert.equal(auditarCalidad(dir, { estricto: true }).ok, true);
    });
  });

  it('type T = Promise<(string | typeof import())> es ciclo de tipo y --estricto sale 0', () => {
    conFixture({
      'src/world/a.ts': "type T = Promise<(string | typeof import('./b.js'))>;\nexport const ancla = 1;\n",
      'src/world/b.ts': "import { ancla } from './a.js';\nexport const usado = ancla;\n",
    }, (dir) => {
      const informe = auditarCalidad(dir);
      assert.equal(informe.ciclos.valor.length, 0);
      assert.deepEqual(informe.ciclos.tipo, [
        {
          miembros: ['src/world/a.ts', 'src/world/b.ts'],
          camino: ['src/world/a.ts', 'src/world/b.ts', 'src/world/a.ts'],
        },
      ]);
      assert.equal(informe.exportsMuertos.items.length, 0);
      assert.equal(correr(['--raiz', dir, '--estricto']).codigo, 0);
      assert.equal(auditarCalidad(dir, { estricto: true }).ok, true);
    });
  });

  it('typeof import() en arreglo de valor y en const cierra ciclo y --estricto sale 1', () => {
    conFixture({
      'src/world/a.ts': [
        "export const arr = [1, (typeof import('./b.js'))];",
        "export const kind = typeof import('./b.js');",
        '',
      ].join('\n'),
      'src/world/b.ts': "import { arr, kind } from './a.js';\nexport const b = arr.length + kind.length;\n",
    }, (dir) => {
      const informe = auditarCalidad(dir);
      assert.deepEqual(informe.ciclos.valor, [
        {
          miembros: ['src/world/a.ts', 'src/world/b.ts'],
          camino: ['src/world/a.ts', 'src/world/b.ts', 'src/world/a.ts'],
        },
      ]);
      assert.equal(informe.ciclos.tipo.length, 0);
      assert.equal(informe.exportsMuertos.items.length, 0);
      assert.equal(correr(['--raiz', dir, '--estricto']).codigo, 1);
      assert.equal(auditarCalidad(dir, { estricto: true }).ok, false);
    });
  });

  it('el mismo import() en tipo y en valor cierra ciclo de valor y conserva la arista de tipo', () => {
    const variantes = [
      "type T = typeof import('./b.js');\nexport const v = import('./b.js');\n",
      "type T = [string, (typeof import('./b.js'))];\nexport const v = import('./b.js');\n",
    ];
    for (const cuerpo of variantes) {
      conFixture({
        'src/world/a.ts': cuerpo,
        'src/world/b.ts': "import { v } from './a.js';\nexport const b = v;\n",
      }, (dir) => {
        const informe = auditarCalidad(dir);
        assert.ok(informe.ciclos.valor.length > 0);
        assert.equal(informe.exportsMuertos.items.length, 0);
        assert.equal(correr(['--raiz', dir, '--estricto']).codigo, 1);
        assert.equal(auditarCalidad(dir, { estricto: true }).ok, false);
      });
      const cruzado = cuerpo.replaceAll("import('./b.js')", "import('../world/b.js')");
      conFixture({
        'src/shared/a.ts': cruzado,
        'src/world/b.ts': "import { v } from '../shared/a.js';\nexport const b = v;\n",
      }, (dir) => {
        const informe = auditarCalidad(dir);
        assert.ok(informe.ciclos.valor.length > 0);
        const aristas = informe.capas.violaciones.filter((v) => v.origen === 'src/shared/a.ts');
        assert.ok(aristas.some((v) => v.esTipo), 'falta la arista de tipo');
        assert.ok(aristas.some((v) => !v.esTipo), 'falta la arista de valor');
        assert.equal(correr(['--raiz', dir, '--estricto']).codigo, 1);
        assert.equal(auditarCalidad(dir, { estricto: true }).ok, false);
      });
    }
  });
});

describe('import dinámico mixto', () => {
  const mundo = [
    'export const A: number = 1;',
    'export const B: number = 2;',
    'export const Unused: number = 3;',
    '',
  ].join('\n');

  function sharedCon(tipo: string): string {
    return [
      '/**',
      ' * relleno',
      ' * de',
      ' * lineas',
      ' * exactas',
      ' */',
      tipo,
      '',
      'export async function tomar(): Promise<number> {',
      '  const marca = 0;',
      "  const { B } = await import('../world/b.js');",
      '  return B + marca;',
      '}',
      '',
    ].join('\n');
  }

  it('cruza de capa en la línea 7 de tipo y la 11 de valor, nunca en la 1', () => {
    const tipos = [
      "export type T = Promise<(string | typeof import('../world/b.js').A)>;",
      "export type T = (typeof import('../world/b.js'))['A'];",
    ];
    for (const tipo of tipos) {
      const src = sharedCon(tipo);
      assert.equal(lineaDe(src, tipo), 7);
      assert.equal(lineaDe(src, 'await import'), 11);
      conFixture({
        'src/shared/a.ts': src,
        'src/world/b.ts': mundo,
      }, (dir) => {
        const informe = auditarCalidad(dir);
        assert.equal(informe.capas.violaciones.some((v) => v.linea === 1), false);
        assert.deepEqual(informe.capas.violaciones, [
          {
            origen: 'src/shared/a.ts',
            destino: 'src/world/b.ts',
            capaOrigen: 'shared',
            capaDestino: 'world',
            linea: 7,
            esTipo: true,
            especificador: '../world/b.js',
          },
          {
            origen: 'src/shared/a.ts',
            destino: 'src/world/b.ts',
            capaOrigen: 'shared',
            capaDestino: 'world',
            linea: 11,
            esTipo: false,
            especificador: '../world/b.js',
          },
        ]);
      });
    }
  });

  it('deja muerto solo Unused cuando el tipo usa A y el valor desestructura B', () => {
    conFixture({
      'src/world/a.ts': [
        "type T1 = typeof import('./b.js').A;",
        "type T2 = Promise<(string | typeof import('./b.js').A)>;",
        "type T3 = (typeof import('./b.js'))['A'];",
        '',
        'async function tomar(): Promise<number> {',
        "  const { B } = await import('./b.js');",
        '  const n: T1 = B;',
        '  const q: T3 = n;',
        '  const p: T2 = Promise.resolve<string | number>(q);',
        '  void p;',
        '  return B;',
        '}',
        'void tomar();',
        '',
      ].join('\n'),
      'src/world/b.ts': mundo,
    }, (dir) => {
      const informe = auditarCalidad(dir);
      assert.deepEqual(
        informe.exportsMuertos.items.map((e) => `${e.archivo} ${e.nombre}`),
        ['src/world/b.ts Unused'],
      );
    });
  });

  it('no colisiona si el fuente ya contiene el prefijo __atlas_dyn_', () => {
    conFixture({
      'src/world/a.ts': [
        "/** Ya está escrito '__atlas_dyn_', '__atlas_dyn_x' y '__atlas_dyn_0__'. */",
        "const marca = '__atlas_dyn_';",
        'void marca;',
        "type T = typeof import('./b.js').A;",
        "type U = Promise<(string | typeof import('./b.js').A)>;",
        "type V = (typeof import('./b.js'))['A'];",
        'async function tomar(): Promise<number> {',
        "  const { B } = await import('./b.js');",
        '  const n: T = B;',
        '  const m: V = n;',
        '  const p: U = Promise.resolve<string | number>(m);',
        '  void p;',
        '  return B;',
        '}',
        'void tomar();',
        '',
      ].join('\n'),
      'src/world/b.ts': mundo,
    }, (dir) => {
      const informe = auditarCalidad(dir);
      assert.equal(informe.capas.violaciones.some((v) => v.linea === 1), false);
      assert.deepEqual(
        informe.exportsMuertos.items.map((e) => `${e.archivo} ${e.nombre}`),
        ['src/world/b.ts Unused'],
      );
    });
  });
});

describe('exportaciones muertas', () => {
  it('conserva usos directos y transitivos, y marca el resto', () => {
    conFixture(EXPORTS, (dir) => {
      const informe = auditarCalidad(dir);
      const muertos = informe.exportsMuertos.items.map((e) => `${e.archivo} ${e.clase} ${e.nombre}`);
      assert.deepEqual(muertos, [
        'src/world/a.ts funcion muertoEstrella',
        'src/world/b.ts funcion muertoNombrado',
        'src/world/c.ts funcion nunca',
      ]);
      for (const item of informe.exportsMuertos.items) assert.ok(item.linea >= 1);
      for (const nombre of ['desdeEstrella', 'b', 'directo', 'desdeTest', 'desdeScript']) {
        assert.equal(informe.exportsMuertos.items.some((e) => e.nombre === nombre), false);
      }
      assert.equal(correr(['--raiz', dir]).codigo, 0);
      assert.equal(correr(['--raiz', dir, '--estricto']).codigo, 1);
      assert.equal(auditarCalidad(dir, { estricto: true }).ok, false);
    });
  });

  it('no cuenta un import que solo reaparece como parámetro sombreado', () => {
    conFixture({
      'src/world/a.ts': 'export const x = 1;\nexport const y = 2;\n',
      'src/world/b.ts': [
        "import { x, y } from './a.js';",
        'export const usa = (x: number) => x + 1;',
        'void y;',
        '',
      ].join('\n'),
    }, (dir) => {
      const informe = auditarCalidad(dir);
      const deA = informe.exportsMuertos.items.filter((e) => e.archivo === 'src/world/a.ts').map((e) => e.nombre);
      assert.deepEqual(deA, ['x']);
      assert.equal(informe.exportsMuertos.items.some((e) => e.nombre === 'y'), false);
    });
  });

  it('class y enum locales sombrean el import y el export queda muerto', () => {
    conFixture({
      'src/world/a.ts': [
        'export class Foo {}',
        'export enum Bar { A = 1 }',
        'export class Sigue {}',
        'export abstract class Abstracta {}',
        'export const enum Constante { C = 1 }',
        '',
      ].join('\n'),
      'src/world/b.ts': [
        "import { Foo, Bar, Sigue, Abstracta, Constante } from './a.js';",
        'export function ambito(): void {',
        '  class Foo {}',
        '  enum Bar { A = 1 }',
        '  class Sigue {}',
        '  const uno = new Foo();',
        '  const dos = Bar.A;',
        '  const tres = new Sigue();',
        '  void uno;',
        '  void dos;',
        '  void tres;',
        '}',
        'export function modificadores(): void {',
        '  abstract class Abstracta {}',
        '  const enum Constante { B = 1 }',
        '  const cuatro = new Abstracta();',
        '  const cinco = Constante.B;',
        '  void cuatro;',
        '  void cinco;',
        '}',
        'const caja = { class: 1, enum: 1 };',
        'void caja.class;',
        'void caja.enum;',
        'void new Sigue();',
        '',
      ].join('\n'),
    }, (dir) => {
      const informe = auditarCalidad(dir);
      const deA = informe.exportsMuertos.items.filter((e) => e.archivo === 'src/world/a.ts').map((e) => e.nombre);
      assert.deepEqual(deA, ['Foo', 'Bar', 'Abstracta', 'Constante']);
      assert.equal(informe.exportsMuertos.items.some((e) => e.nombre === 'Sigue'), false);
    });
  });

  it('class y enum tras un salto de línea sombrean el import; una expresión class no', () => {
    conFixture({
      'src/world/a.ts': [
        'export class Foo {}',
        'export enum Bar { A = 1 }',
        'export class Sigue {}',
        'export abstract class Abstracta {}',
        'export const enum Constante { C = 1 }',
        'export class Declarada {}',
        '',
      ].join('\n'),
      'src/world/b.ts': [
        "import { Foo, Bar, Sigue, Abstracta, Constante, Declarada } from './a.js';",
        'void 0',
        'class Foo {}',
        'const uno = new Foo();',
        'void 0',
        'enum Bar { A = 1 }',
        'const dos = Bar.A;',
        'void 0',
        'abstract class Abstracta {}',
        'const tres = new Abstracta();',
        'void 0',
        'const enum Constante { C = 1 }',
        'const cuatro = Constante.C;',
        'void 0',
        'declare class Declarada {}',
        'void Declarada;',
        'const x =',
        'class Sigue {}',
        'void x;',
        'void new Sigue();',
        'void uno;',
        'void dos;',
        'void tres;',
        'void cuatro;',
        '',
      ].join('\n'),
    }, (dir) => {
      const informe = auditarCalidad(dir);
      const deA = informe.exportsMuertos.items.filter((e) => e.archivo === 'src/world/a.ts').map((e) => e.nombre);
      assert.deepEqual(deA, ['Foo', 'Bar', 'Abstracta', 'Constante', 'Declarada']);
      assert.equal(informe.exportsMuertos.items.some((e) => e.nombre === 'Sigue'), false);
    });
  });
});

describe('cobertura JSDoc', () => {
  it('cuenta el bloque /** */ inmediato y no un comentario //', () => {
    conFixture(JSDOC, (dir) => {
      const cubos = auditarCalidad(dir).jsdocExports;
      exigirCubo(cubos.shared, 2, 4);
      exigirCubo(cubos.world, 1, 1);
      exigirCubo(cubos.server, 0, 1);
      exigirCubo(cubos.client, 2, 3);
      exigirCubo(cubos.otros, 1, 1);
      exigirCubo(cubos.total, 6, 10);
      assert.equal(cubos.shared.porcentaje, 50);
      assert.equal(cubos.server.porcentaje, 0);
      assert.equal(cubos.client.porcentaje, 66.7);
      assert.equal(cubos.total.porcentaje, 60);
    });
  });

  it('atribuye el JSDoc inmediato anterior a los decoradores de una clase exportada', () => {
    conFixture({
      'src/shared/decoradas.ts': [
        'function dec(..._args: unknown[]): void { return; }',
        'const ns = { dec };',
        '',
        '/** Antes del decorador. */',
        '@dec',
        'export class Antes {}',
        '',
        '/** Entre export y el decorador. */',
        'export @dec class Medio {}',
        '',
        '/** Default con decorador. */',
        'export default @dec class PorDefecto {}',
        '',
        '/** Decorador invocado. */',
        '@dec(ns)',
        'export class Llamada {}',
        '',
        '/** Decorador con espacio de nombres. */',
        '@ns.dec(ns)',
        'export class ConNs {}',
        '',
        'export class SinDoc {}',
        '',
      ].join('\n'),
    }, (dir) => {
      const cubos = auditarCalidad(dir).jsdocExports;
      exigirCubo(cubos.shared, 5, 6);
      exigirCubo(cubos.total, 5, 6);
    });
  });
});

describe('puntos calientes', () => {
  it('ignora comentarios y blancos, y no desborda funciones con tipo de retorno', () => {
    conFixture({ 'src/client/medidas.ts': MEDIDAS }, (dir) => {
      const informe = auditarCalidad(dir);
      const archivo = informe.hotspots.archivosMasGrandes[0];
      assert.ok(archivo);
      assert.equal(archivo.archivo, 'src/client/medidas.ts');
      assert.equal(archivo.lineasTotales, 53);
      assert.equal(archivo.lineasEfectivas, 36);
      assert.ok(archivo.lineasEfectivas < archivo.lineasTotales);

      const rel = 'src/client/medidas.ts';
      const casos: { nombre: string; aguja: string; lineas: number; anidacion: number }[] = [
        { nombre: 'conVoid', aguja: 'export function conVoid', lineas: 5, anidacion: 1 },
        { nombre: 'conPromesa', aguja: 'export function conPromesa', lineas: 9, anidacion: 2 },
        { nombre: 'cociente', aguja: 'export const cociente', lineas: 1, anidacion: 0 },
        { nombre: 'promesa', aguja: 'export const promesa', lineas: 1, anidacion: 0 },
        { nombre: 'metodo', aguja: 'metodo(): void', lineas: 3, anidacion: 0 },
        { nombre: 'carga', aguja: 'carga(): Promise<string>', lineas: 3, anidacion: 0 },
        { nombre: 'conTipoObjeto', aguja: 'export function conTipoObjeto', lineas: 3, anidacion: 0 },
        { nombre: 'conNull', aguja: 'export function conNull', lineas: 1, anidacion: 0 },
        { nombre: 'conUndefined', aguja: 'export function conUndefined', lineas: 1, anidacion: 0 },
        { nombre: 'conNever', aguja: 'export function conNever', lineas: 1, anidacion: 0 },
        { nombre: 'antesDelFinal', aguja: 'export function antesDelFinal', lineas: 3, anidacion: 0 },
      ];
      for (const caso of casos) {
        const fn = buscarFuncion(informe, rel, caso.nombre);
        assert.equal(fn.linea, lineaDe(MEDIDAS, caso.aguja), caso.nombre);
        assert.equal(fn.lineas, caso.lineas, caso.nombre);
        assert.equal(fn.anidacionMaxima, caso.anidacion, caso.nombre);
        assert.notEqual(fn.nombre, '(anonima)');
      }
      assert.equal(informe.hotspots.funcionesMasComplejas.some((f) => f.nombre === '(anonima)'), false);
    });
  });

  it('la anidación de una función interna no infla anidacionMaxima de la externa', () => {
    const texto = [
      'export function externa(): void {',
      '  function interna(): void {',
      '    if (true) {',
      '      if (true) {',
      '        if (true) {',
      '          return;',
      '        }',
      '      }',
      '    }',
      '  }',
      '  if (false) return;',
      '  void interna;',
      '}',
      '',
      'export function conCallback(): void {',
      '  const f = (): void => {',
      '    if (true) {',
      '      if (true) {',
      '        if (true) {',
      '          return;',
      '        }',
      '      }',
      '    }',
      '  };',
      '  void f;',
      '}',
      '',
    ].join('\n');
    const funcs = medirFuncionesArchivo('src/world/anidacion.ts', texto);
    const porNombre = new Map(funcs.map((f) => [f.nombre, f]));
    assert.equal(porNombre.get('externa')?.anidacionMaxima, 1);
    assert.equal(porNombre.get('interna')?.anidacionMaxima, 3);
    assert.equal(porNombre.get('conCallback')?.anidacionMaxima, 0);
    assert.equal(porNombre.get('f')?.anidacionMaxima, 3);
  });
});

describe('opciones CLI', () => {
  it('--json emite JSON válido y --salida crea los directorios padres', () => {
    conFixture(CAPAS_LIMPIAS, (dir) => {
      const json = correr(['--raiz', dir, '--json']);
      assert.equal(json.codigo, 0);
      const informe = JSON.parse(json.stdout) as InformeCalidad;
      assert.equal(informe.ok, true);
      assert.equal(informe.capas.violaciones.length, 0);
      assert.ok(informe.hotspots);
      assert.ok(informe.jsdocExports);

      const destino = join(dir, 'anidado', 'salida', 'informe.json');
      const escrito = correr(['--raiz', dir, '--salida', destino]);
      assert.equal(escrito.codigo, 0);
      const enDisco = JSON.parse(readFileSync(destino, 'utf8')) as InformeCalidad;
      assert.equal(enDisco.ok, true);
      assert.equal(enDisco.resumen.violaciones, 0);
    });
  });

  it('--raiz inexistente sale 1 y --help sale 0', () => {
    conFixture({}, (dir) => {
      const malo = correr(['--raiz', join(dir, 'no-existe')]);
      assert.equal(malo.codigo, 1);
      assert.match(malo.stderr, /no existe/);
      const ayuda = correr(['--help']);
      assert.equal(ayuda.codigo, 0);
      assert.match(ayuda.stdout, /Uso:/);
      assert.match(ayuda.stdout, /--json/);
    });
  });

  it('--json con un flag inválido emite { ok: false, error } y sale 1', () => {
    const res = correr(['--json', '--no-es-un-flag']);
    assert.equal(res.codigo, 1);
    const cuerpo = JSON.parse(res.stdout) as { ok: boolean; error: string };
    assert.equal(cuerpo.ok, false);
    assert.match(cuerpo.error, /Flag desconocido: --no-es-un-flag/);
    assert.equal(res.stderr.includes('auditar-calidad:'), false);
  });

  it('--json informa una raíz inválida o ilegible por stdout', () => {
    conFixture({ 'src/shared/a.ts': 'export const a = 1;\n' }, (dir) => {
      const malo = correr(['--json', '--raiz', join(dir, 'ausente')]);
      assert.equal(malo.codigo, 1);
      const ausente = JSON.parse(malo.stdout) as { ok: boolean; error: string };
      assert.equal(ausente.ok, false);
      assert.match(ausente.error, /no existe/);

      if (process.getuid?.() !== 0) {
        const scripts = join(dir, 'scripts');
        mkdirSync(scripts);
        chmodSync(scripts, 0o000);
        try {
          const ilegible = correr(['--json', '--raiz', dir]);
          assert.equal(ilegible.codigo, 1);
          const cuerpo = JSON.parse(ilegible.stdout) as { ok: boolean; error: string };
          assert.equal(cuerpo.ok, false);
          assert.match(cuerpo.error, /No se pudo leer|EACCES/);
        } finally {
          chmodSync(scripts, 0o700);
        }
      }
    });
  });

  it('--json informa EACCES de un .ts por stdout, sin stack y con salida 1', () => {
    conFixture({ 'src/shared/a.ts': 'export const a = 1;\n' }, (dir) => {
      if (process.getuid?.() === 0) return;
      const secreto = join(dir, 'src', 'shared', 'oculto.ts');
      writeFileSync(secreto, 'export const oculto = 1;\n');
      chmodSync(secreto, 0o000);
      try {
        const ilegible = correr(['--json', '--raiz', dir]);
        assert.equal(ilegible.codigo, 1);
        assert.equal(ilegible.stderr, '');
        const cuerpo = JSON.parse(ilegible.stdout) as { ok: boolean; error: string };
        assert.equal(cuerpo.ok, false);
        assert.match(cuerpo.error, /No se pudo leer|EACCES/);
        assert.equal(cuerpo.error.includes('\n'), false);
      } finally {
        chmodSync(secreto, 0o600);
      }
    });
  });

  it('no trunca un JSON grande cuando stdout se lee despacio', { timeout: 60_000 }, async () => {
    const dir = mkdtempSync(join(tmpdir(), 'auditar-calidad-'));
    try {
      escribir(dir, arbolJsonGrande());
      const cli = await correrLento(['--raiz', dir, '--json']);
      assert.ok(cli.stdout.length > 64 * 1024, `stdout mide ${cli.stdout.length}`);
      const informe = JSON.parse(cli.stdout) as InformeCalidad;
      assert.equal(cli.codigo, informe.ok ? 0 : 1);
      assert.equal(informe.ok, true);
      assert.equal(informe.resumen.archivosSrc, 450);
      assert.equal(informe.resumen.exportsMuertos, 450);
      assert.equal(informe.exportsMuertos.items.length, 450);
      assert.equal(informe.capas.violaciones.length, 0);
      assert.ok(cli.stdout.endsWith('\n'));
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('repositorio real', () => {
  it('mide el árbol publicado sin desbordar funciones ni ocultar las 5 violaciones previas', { timeout: 120_000 }, () => {
    const informe = auditarCalidad(RAIZ);
    assert.equal(informe.estricto, false);
    assert.equal(informe.raiz, RAIZ);
    assert.equal(informe.ok, false);
    assert.equal(informe.resumen.violaciones, informe.capas.violaciones.length);
    assert.equal(informe.resumen.ciclosValor, informe.ciclos.valor.length);
    assert.equal(informe.resumen.ciclosTipo, informe.ciclos.tipo.length);
    assert.equal(informe.resumen.exportsMuertos, informe.exportsMuertos.items.length);
    assert.ok(informe.resumen.archivosSrc > 0);
    assert.deepEqual(informe.capas.violaciones, VIOLACIONES_REPO);

    const prohibidas: [string, string][] = [
      ['client', 'server'],
      ['server', 'client'],
      ['shared', 'server'],
      ['shared', 'client'],
      ['world', 'client'],
    ];
    for (const [origen, destino] of prohibidas) {
      const n = informe.capas.violaciones.filter((v) => v.capaOrigen === origen && v.capaDestino === destino).length;
      assert.equal(n, 0, `${origen} → ${destino}`);
    }

    const cubos = [informe.jsdocExports.shared, informe.jsdocExports.world, informe.jsdocExports.server, informe.jsdocExports.client, informe.jsdocExports.otros];
    let documentados = 0;
    let total = 0;
    for (const cubo of cubos) {
      assert.ok(cubo.documentados >= 0 && cubo.documentados <= cubo.total);
      assert.equal(cubo.porcentaje, porcentaje(cubo.documentados, cubo.total));
      documentados += cubo.documentados;
      total += cubo.total;
    }
    exigirCubo(informe.jsdocExports.total, documentados, total);

    assert.ok(informe.hotspots.archivosMasGrandes.length > 0);
    assert.ok(informe.hotspots.archivosMasGrandes.length <= 20);
    assert.ok(informe.hotspots.funcionesMasComplejas.length > 0);
    assert.ok(informe.hotspots.funcionesMasComplejas.length <= 20);
    for (let i = 1; i < informe.hotspots.archivosMasGrandes.length; i += 1) {
      const prev = informe.hotspots.archivosMasGrandes[i - 1];
      const act = informe.hotspots.archivosMasGrandes[i];
      assert.ok(prev && act && prev.lineasEfectivas >= act.lineasEfectivas);
      assert.ok(prev.lineasEfectivas <= prev.lineasTotales);
    }

    for (const fn of informe.hotspots.funcionesMasComplejas) {
      const totales = lineasArchivo(join(RAIZ, fn.archivo));
      assert.ok(fn.linea >= 1, fn.nombre);
      assert.ok(fn.lineas >= 1, fn.nombre);
      assert.ok(fn.anidacionMaxima >= 0, fn.nombre);
      assert.ok(fn.linea + fn.lineas - 1 <= totales, `${fn.archivo}:${fn.linea} ${fn.nombre} lineas=${fn.lineas} archivo=${totales}`);
    }

    const calor = medirFuncionesArchivo('src/client/landscape.ts', readFileSync(join(RAIZ, 'src/client/landscape.ts'), 'utf8'))
      .find((f) => f.nombre === 'pintarCalor');
    assert.ok(calor, 'falta pintarCalor');
    assert.ok(calor.lineas <= 10, `pintarCalor midió ${calor.lineas}`);

    const validar = medirFuncionesArchivo('src/server/store.ts', readFileSync(join(RAIZ, 'src/server/store.ts'), 'utf8'))
      .find((f) => f.nombre === 'validateStoreOptions');
    assert.ok(validar, 'falta validateStoreOptions');
    assert.ok(validar.lineas <= 30, `validateStoreOptions midió ${validar.lineas}`);

    const arena = medirFuncionesArchivo('src/world/materia/arena.ts', readFileSync(join(RAIZ, 'src/world/materia/arena.ts'), 'utf8'));
    assert.ok(arena.length > 20, 'arena.ts debe medirse entero, no solo el top 20');
    const anonimas = arena.filter((f) => f.nombre === '(anonima)');
    assert.deepEqual(anonimas.map((f) => `${f.linea}:${f.lineas}`), []);
  });
});

function lineasArchivo(abs: string): number {
  const texto = readFileSync(abs, 'utf8');
  if (texto.length === 0) return 0;
  const trozos = texto.split('\n');
  if (texto.endsWith('\n')) return trozos.length - 1;
  return trozos.length;
}
