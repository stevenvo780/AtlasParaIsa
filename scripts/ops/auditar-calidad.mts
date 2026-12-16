#!/usr/bin/env node
/**
 * Auditor de calidad del árbol `src/`: fronteras de capas, ciclos de importación
 * (Tarjan, valor frente a tipo), exportaciones muertas, cobertura JSDoc de la API
 * pública y puntos calientes de tamaño y anidación.
 *
 * No modifica el repositorio. Se puede importar desde tests: el informe solo se
 * imprime cuando el archivo es el punto de entrada (`import.meta.url` comparado
 * con `realpathSync` de `process.argv[1]`).
 *
 * Salida:
 * - sin `--json`: resumen legible por stdout;
 * - `--json`: el informe completo en JSON por stdout;
 * - `--salida <archivo>`: el mismo JSON en disco (crea los directorios padres).
 *
 * Códigos de salida:
 * - 0 con `--help` / `-h`;
 * - 1 si la raíz no existe, no es un directorio, no contiene `src/`, no se puede
 *   leer, o el flag es desconocido o le falta el argumento. Con `--json`, ese
 *   error sale por stdout como `{ ok: false, error }`;
 * - 1 si hay violaciones de capas (`capas.violaciones`);
 * - con `--estricto`, también 1 si hay ciclos de valor (`ciclos.valor`) o
 *   exportaciones muertas (`exportsMuertos.items`). Los ciclos que solo cierran
 *   por aristas de tipo se informan en `ciclos.tipo` y no cambian el código.
 *
 * El CLI asigna `process.exitCode` después de drenar stdout/stderr. No llama a
 * `process.exit`, para no truncar un JSON grande cuando el lector del pipe es lento.
 */
import { mkdirSync, readdirSync, readFileSync, realpathSync, statSync, writeFileSync } from 'node:fs';
import { dirname, extname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { transformSync } from 'esbuild';
import { LanguageVariant, SyntaxKind } from 'typescript/unstable/ast';
import { createScanner, type Scanner } from 'typescript/unstable/ast/scanner';

/** Violación de una frontera entre subsistemas de `src/`. */
export interface ViolacionCapa {
  origen: string;
  destino: string;
  capaOrigen: string;
  capaDestino: string;
  linea: number;
  esTipo: boolean;
  especificador: string;
}

/** Componente fuerte: módulos miembros y un camino que cierra el ciclo. */
export interface CicloImportacion {
  miembros: string[];
  camino: string[];
}

/** Símbolo exportado de `src/` que ningún otro archivo importa ni reexporta en uso. */
export interface ExportMuerto {
  archivo: string;
  nombre: string;
  clase: string;
  linea: number;
}

/** Cobertura de JSDoc inmediato sobre declaraciones exportadas. */
export interface CoberturaJsDoc {
  total: number;
  documentados: number;
  porcentaje: number;
}

/** Archivo de `src/` ordenado por líneas de código efectivas. */
export interface ArchivoGrande {
  archivo: string;
  lineasEfectivas: number;
  lineasTotales: number;
}

/** Función o método de `src/` medido por longitud y anidación. */
export interface FuncionCompleja {
  archivo: string;
  nombre: string;
  linea: number;
  lineas: number;
  anidacionMaxima: number;
}

/** Cobertura JSDoc por subsistema, más los archivos sueltos de `src/` y el total. */
export interface CoberturaSubsistemas {
  shared: CoberturaJsDoc;
  world: CoberturaJsDoc;
  server: CoberturaJsDoc;
  client: CoberturaJsDoc;
  otros: CoberturaJsDoc;
  total: CoberturaJsDoc;
}

/** Informe estable de las cinco auditorías. */
export interface InformeCalidad {
  ok: boolean;
  estricto: boolean;
  raiz: string;
  resumen: {
    archivosSrc: number;
    archivosScripts: number;
    archivosTests: number;
    violaciones: number;
    ciclosValor: number;
    ciclosTipo: number;
    exportsMuertos: number;
  };
  capas: { violaciones: ViolacionCapa[] };
  ciclos: { valor: CicloImportacion[]; tipo: CicloImportacion[] };
  exportsMuertos: { items: ExportMuerto[] };
  jsdocExports: CoberturaSubsistemas;
  hotspots: {
    archivosMasGrandes: ArchivoGrande[];
    funcionesMasComplejas: FuncionCompleja[];
  };
}

/** Opciones de {@link auditarCalidad}. La raíz ya debe ser un directorio con `src/`. */
export interface OpcionesAuditar {
  /** Si es true, `ok` también es false cuando hay ciclos de valor o exportaciones muertas. */
  estricto?: boolean;
}

/**
 * La raíz pedida no existe, no es un directorio, no contiene `src/` como directorio,
 * o un directorio o un archivo fuente del árbol no se puede leer.
 * El CLI la traduce a un mensaje en stderr (o a JSON si se pasó `--json`) y sale con 1.
 */
export class RaizInvalidaError extends Error {
  constructor(mensaje: string) {
    super(mensaje);
    this.name = 'RaizInvalidaError';
  }
}

type Capa = 'shared' | 'world' | 'server' | 'client' | 'otros';
type ClaseApi = 'funcion' | 'clase' | 'interfaz';

interface Tok {
  kind: SyntaxKind;
  pos: number;
  end: number;
  valor: string;
  linea: number;
  bloque: boolean;
  cuerpoClase: boolean;
  jsdoc: boolean;
}

interface Previo {
  kind: SyntaxKind;
  valor: string;
  pos: number;
  bloque: boolean;
}

interface MarcoLlave {
  clase: 'raiz' | 'bloque' | 'objeto' | 'grupo' | 'indice';
  ternarios: number;
  casePendiente: boolean;
  esSwitch: boolean;
  miembros: boolean;
}

interface CabeceraDecl {
  tipo: 'clase' | 'interfaz' | 'enum' | 'espacio';
  paren: number;
  corchete: number;
}

interface Spec {
  origen: string;
  expuesto: string;
  esTipo: boolean;
}

interface Clausula {
  linea: number;
  spec: string;
  esValor: boolean;
  esTipo: boolean;
}

interface Vinculo {
  local: string;
  spec: string;
  importado: string;
  esNs: boolean;
}

interface ReexportPend {
  exportado: string;
  spec: string;
  nombreOrigen: string;
}

interface EstrellaPend {
  spec: string;
}

interface NsPend {
  exportado: string;
  spec: string;
}

interface UsoLocal {
  total: boolean;
  cadenas: string[][];
}

interface Propio {
  clase: string;
  linea: number;
  local?: string;
}

interface Analisis {
  rel: string;
  propios: Map<string, Propio>;
  reexports: { exportado: string; origen: string; nombreOrigen: string }[];
  estrellas: string[];
  nsEstrella: { exportado: string; origen: string }[];
  heredados: Map<string, string>;
  locales: { local: string; modulo: string; importado: string; esNs: boolean }[];
  usos: Map<string, UsoLocal>;
  extras: { modulo: string; nombre: string }[];
  totales: string[];
  cadenasDyn: { modulo: string; cadena: string[] }[];
  enlaces: { destino: string; esValor: boolean; esTipo: boolean }[];
  violaciones: ViolacionCapa[];
  api: { clase: ClaseApi; documentado: boolean }[];
  funciones: FuncionCompleja[];
  lineasEfectivas: number;
  lineasTotales: number;
}

interface Resuelto {
  rel?: string;
  abs?: string;
}

const RAIZ_SCRIPT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const EXT_SRC = new Set(['.ts', '.mts', '.tsx']);
const EXT_REF = new Set(['.ts', '.mts', '.tsx', '.js', '.mjs']);
const IGNORAR_DIR = new Set(['node_modules', 'dist']);
const CONTROLES = new Set<SyntaxKind>([
  SyntaxKind.IfKeyword,
  SyntaxKind.ElseKeyword,
  SyntaxKind.ForKeyword,
  SyntaxKind.WhileKeyword,
  SyntaxKind.DoKeyword,
  SyntaxKind.SwitchKeyword,
  SyntaxKind.TryKeyword,
  SyntaxKind.CatchKeyword,
]);

/**
 * Declaraciones que, a profundidad 0 tras los parámetros, significan que el
 * cuerpo ya no está en este token: no se puede seguir buscando el `{` de la
 * función sin invadir otra declaración.
 */
const CORTE_DECL = new Set<SyntaxKind>([
  SyntaxKind.ClassKeyword,
  SyntaxKind.InterfaceKeyword,
  SyntaxKind.EnumKeyword,
  SyntaxKind.FunctionKeyword,
  SyntaxKind.ExportKeyword,
  SyntaxKind.ImportKeyword,
  SyntaxKind.DeclareKeyword,
]);
const MOD_MIEMBRO = new Set<SyntaxKind>([
  SyntaxKind.PublicKeyword,
  SyntaxKind.PrivateKeyword,
  SyntaxKind.ProtectedKeyword,
  SyntaxKind.ReadonlyKeyword,
  SyntaxKind.StaticKeyword,
  SyntaxKind.AsyncKeyword,
  SyntaxKind.AbstractKeyword,
  SyntaxKind.OverrideKeyword,
  SyntaxKind.DeclareKeyword,
  SyntaxKind.AccessorKeyword,
]);

/** Tokens tras los cuales `/` abre una expresión regular. `}` de bloque se decide aparte. */
const PREVIO_DE_REGEX = new Set<number>([
  SyntaxKind.Unknown,
  SyntaxKind.OpenParenToken,
  SyntaxKind.OpenBracketToken,
  SyntaxKind.OpenBraceToken,
  SyntaxKind.SemicolonToken,
  SyntaxKind.CommaToken,
  SyntaxKind.ColonToken,
  SyntaxKind.QuestionToken,
  SyntaxKind.QuestionQuestionToken,
  SyntaxKind.TildeToken,
  SyntaxKind.ExclamationToken,
  SyntaxKind.PlusToken,
  SyntaxKind.MinusToken,
  SyntaxKind.AsteriskToken,
  SyntaxKind.AsteriskAsteriskToken,
  SyntaxKind.PercentToken,
  SyntaxKind.AmpersandToken,
  SyntaxKind.BarToken,
  SyntaxKind.CaretToken,
  SyntaxKind.AmpersandAmpersandToken,
  SyntaxKind.BarBarToken,
  SyntaxKind.EqualsToken,
  SyntaxKind.EqualsGreaterThanToken,
  SyntaxKind.PlusEqualsToken,
  SyntaxKind.MinusEqualsToken,
  SyntaxKind.AsteriskEqualsToken,
  SyntaxKind.AsteriskAsteriskEqualsToken,
  SyntaxKind.PercentEqualsToken,
  SyntaxKind.AmpersandEqualsToken,
  SyntaxKind.BarEqualsToken,
  SyntaxKind.BarBarEqualsToken,
  SyntaxKind.AmpersandAmpersandEqualsToken,
  SyntaxKind.QuestionQuestionEqualsToken,
  SyntaxKind.CaretEqualsToken,
  SyntaxKind.LessThanLessThanEqualsToken,
  SyntaxKind.GreaterThanGreaterThanEqualsToken,
  SyntaxKind.GreaterThanGreaterThanGreaterThanEqualsToken,
  SyntaxKind.LessThanToken,
  SyntaxKind.GreaterThanToken,
  SyntaxKind.LessThanEqualsToken,
  SyntaxKind.GreaterThanEqualsToken,
  SyntaxKind.EqualsEqualsToken,
  SyntaxKind.ExclamationEqualsToken,
  SyntaxKind.EqualsEqualsEqualsToken,
  SyntaxKind.ExclamationEqualsEqualsToken,
  SyntaxKind.LessThanLessThanToken,
  SyntaxKind.GreaterThanGreaterThanToken,
  SyntaxKind.GreaterThanGreaterThanGreaterThanToken,
  SyntaxKind.DotDotDotToken,
  SyntaxKind.AtToken,
  SyntaxKind.ReturnKeyword,
  SyntaxKind.ThrowKeyword,
  SyntaxKind.CaseKeyword,
  SyntaxKind.ElseKeyword,
  SyntaxKind.VoidKeyword,
  SyntaxKind.TypeOfKeyword,
  SyntaxKind.DeleteKeyword,
  SyntaxKind.AwaitKeyword,
  SyntaxKind.YieldKeyword,
  SyntaxKind.NewKeyword,
  SyntaxKind.InKeyword,
  SyntaxKind.InstanceOfKeyword,
  SyntaxKind.OfKeyword,
  SyntaxKind.ExtendsKeyword,
  SyntaxKind.DefaultKeyword,
  SyntaxKind.TemplateHead,
  SyntaxKind.TemplateMiddle,
]);

const cacheArchivo = new Map<string, boolean>();
const cacheResolucion = new Map<string, Resuelto>();

function esTrivia(kind: SyntaxKind): boolean {
  return kind === SyntaxKind.WhitespaceTrivia || kind === SyntaxKind.NewLineTrivia;
}

function esComentario(kind: SyntaxKind): boolean {
  return kind === SyntaxKind.SingleLineCommentTrivia || kind === SyntaxKind.MultiLineCommentTrivia;
}

function esNombre(kind: SyntaxKind): boolean {
  return kind === SyntaxKind.Identifier
    || kind === SyntaxKind.PrivateIdentifier
    || (kind >= SyntaxKind.BreakKeyword && kind <= SyntaxKind.DeferKeyword);
}

function esNombreSpec(kind: SyntaxKind): boolean {
  return kind === SyntaxKind.StringLiteral || esNombre(kind);
}

function esJsdoc(texto: string): boolean {
  return texto.startsWith('/**') && texto[3] !== '/';
}

function porcentaje(documentados: number, total: number): number {
  if (total === 0) return 100;
  return Math.round((documentados * 1000) / total) / 10;
}

function coberturaVacia(): CoberturaJsDoc {
  return { total: 0, documentados: 0, porcentaje: 100 };
}

function relPosix(raiz: string, abs: string): string | undefined {
  const rel = relative(raiz, abs).split(sep).join('/');
  if (rel === '' || rel.startsWith('..') || rel.startsWith('/')) return undefined;
  return rel;
}

function capaDe(rel: string): Capa | undefined {
  if (rel.startsWith('src/shared/')) return 'shared';
  if (rel.startsWith('src/world/')) return 'world';
  if (rel.startsWith('src/server/')) return 'server';
  if (rel.startsWith('src/client/')) return 'client';
  if (rel.startsWith('src/')) return 'otros';
  return undefined;
}

function prohibido(origen: Capa, destino: Capa): boolean {
  if (origen === 'shared') return destino === 'world' || destino === 'server' || destino === 'client';
  if (origen === 'world') return destino === 'server' || destino === 'client';
  if (origen === 'client') return destino === 'server';
  if (origen === 'server') return destino === 'client';
  return false;
}

function clave(a: string, b: string): string {
  return `${a}\0${b}`;
}

function esArchivo(ruta: string): boolean {
  const previo = cacheArchivo.get(ruta);
  if (previo !== undefined) return previo;
  let ok = false;
  try {
    ok = statSync(ruta).isFile();
  } catch {
    // El candidato de resolución no está en disco; se prueba otra extensión.
    ok = false;
  }
  cacheArchivo.set(ruta, ok);
  return ok;
}

function esRelativo(spec: string): boolean {
  return spec.startsWith('./') || spec.startsWith('../') || spec === '.' || spec === '..';
}

function candidatosDe(desdeAbs: string, spec: string): string[] {
  const limpio = spec.split('?')[0]?.split('#')[0] ?? spec;
  if (!esRelativo(limpio)) return [];
  const base = resolve(dirname(desdeAbs), limpio);
  const ext = extname(base);
  const out: string[] = [];
  const indices = (dir: string): void => {
    out.push(join(dir, 'index.ts'), join(dir, 'index.mts'), join(dir, 'index.tsx'), join(dir, 'index.cts'));
  };
  if (ext === '.js' || ext === '.jsx') {
    const stem = base.slice(0, -ext.length);
    if (ext === '.jsx') out.push(`${stem}.tsx`, `${stem}.ts`);
    else out.push(`${stem}.ts`, `${stem}.tsx`, `${stem}.mts`, `${stem}.cts`);
    out.push(base);
    indices(stem);
  } else if (ext === '.mjs') {
    out.push(`${base.slice(0, -4)}.mts`, base);
  } else if (ext === '.cjs') {
    out.push(`${base.slice(0, -4)}.cts`, base);
  } else if (ext === '.ts' || ext === '.tsx' || ext === '.mts' || ext === '.cts') {
    out.push(base);
  } else if (ext === '.json' || ext === '.css' || ext === '.node' || ext === '.wasm') {
    return [];
  } else if (ext === '') {
    out.push(`${base}.ts`, `${base}.mts`, `${base}.tsx`, `${base}.cts`);
    indices(base);
  } else {
    return [];
  }
  return out;
}

function resolverSpec(desdeAbs: string, spec: string, raiz: string): Resuelto {
  const memoria = `${desdeAbs}\0${spec}`;
  const guardado = cacheResolucion.get(memoria);
  if (guardado) return guardado;
  const lista = candidatosDe(desdeAbs, spec);
  const vacio: Resuelto = {};
  if (lista.length === 0) {
    cacheResolucion.set(memoria, vacio);
    return vacio;
  }
  for (const candidato of lista) {
    if (!esArchivo(candidato)) continue;
    const rel = relPosix(raiz, candidato);
    const hallado = { abs: candidato, rel };
    cacheResolucion.set(memoria, hallado);
    return hallado;
  }
  // Sin archivo en disco no hay `abs`: el `rel` lógico no confirma un cruce de capa.
  const logico = relPosix(raiz, lista[0] ?? '');
  const hallado = { rel: logico };
  cacheResolucion.set(memoria, hallado);
  return hallado;
}

function mensajeDe(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function codigoFs(error: unknown): string | undefined {
  if (!(error instanceof Error)) return undefined;
  const code = (error as NodeJS.ErrnoException).code;
  return typeof code === 'string' ? code : undefined;
}

function recoger(dir: string, exts: Set<string>, acc: string[]): void {
  let entradas;
  try {
    entradas = readdirSync(dir, { withFileTypes: true });
  } catch (error) {
    throw new RaizInvalidaError(`No se pudo leer ${dir}: ${mensajeDe(error)}`);
  }
  for (const entrada of entradas) {
    if (IGNORAR_DIR.has(entrada.name)) continue;
    const ruta = join(dir, entrada.name);
    if (entrada.isDirectory()) {
      recoger(ruta, exts, acc);
      continue;
    }
    if (!entrada.isFile()) continue;
    if (entrada.name.endsWith('.d.ts')) continue;
    if (exts.has(extname(entrada.name))) acc.push(ruta);
  }
}

/**
 * `scripts/` y `tests/` son opcionales solo si no existen.
 * Un directorio presente que no se puede leer es un error de la raíz.
 */
function esDirectorioOpcional(dir: string): boolean {
  try {
    return statSync(dir).isDirectory();
  } catch (error) {
    if (codigoFs(error) === 'ENOENT') return false;
    throw new RaizInvalidaError(`No se pudo leer ${dir}: ${mensajeDe(error)}`);
  }
}

function indicesDeLinea(texto: string): number[] {
  const starts = [0];
  for (let i = 0; i < texto.length; i += 1) {
    if (texto.charCodeAt(i) === 10) starts.push(i + 1);
  }
  return starts;
}

function buscarLinea(starts: readonly number[], pos: number): number {
  let lo = 0;
  let hi = starts.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if ((starts[mid] ?? 0) <= pos) lo = mid;
    else hi = mid - 1;
  }
  return lo + 1;
}

function contarLineas(texto: string, starts: readonly number[]): number {
  if (texto.length === 0) return 0;
  if (texto.charCodeAt(texto.length - 1) === 10) return Math.max(1, starts.length - 1);
  return starts.length;
}

function marcarRango(starts: readonly number[], efectivas: Set<number>, ini: number, fin: number): void {
  const hasta = Math.max(ini, fin - 1);
  const a = buscarLinea(starts, ini);
  const b = buscarLinea(starts, hasta);
  for (let linea = a; linea <= b; linea += 1) efectivas.add(linea);
}

function marcoVacio(clase: MarcoLlave['clase']): MarcoLlave {
  return { clase, ternarios: 0, casePendiente: false, esSwitch: false, miembros: false };
}

function llaveDeExpresion(kind: SyntaxKind): boolean {
  if (
    kind === SyntaxKind.Unknown
    || kind === SyntaxKind.OpenBraceToken
    || kind === SyntaxKind.SemicolonToken
    || kind === SyntaxKind.ColonToken
    || kind === SyntaxKind.EqualsGreaterThanToken
    || kind === SyntaxKind.ElseKeyword
    || kind === SyntaxKind.GreaterThanToken
  ) {
    return false;
  }
  if (PREVIO_DE_REGEX.has(kind)) return true;
  switch (kind) {
    case SyntaxKind.IsKeyword:
    case SyntaxKind.AsKeyword:
    case SyntaxKind.SatisfiesKeyword:
    case SyntaxKind.KeyOfKeyword:
    case SyntaxKind.ReadonlyKeyword:
    case SyntaxKind.UniqueKeyword:
    case SyntaxKind.InferKeyword:
    case SyntaxKind.AssertsKeyword:
    case SyntaxKind.ConstKeyword:
    case SyntaxKind.LetKeyword:
    case SyntaxKind.VarKeyword:
      return true;
    default:
      return false;
  }
}

function cabeceraEnCurso(pila: readonly CabeceraDecl[], paren: number, corchete: number): boolean {
  const top = pila[pila.length - 1];
  return top !== undefined && top.paren === paren && top.corchete === corchete;
}

function llaveEsBloque(prev: Previo, pilaCab: readonly CabeceraDecl[], paren: number, corchete: number): boolean {
  const k = prev.kind;
  if (k === SyntaxKind.ColonToken) return prev.bloque;
  if (k === SyntaxKind.GreaterThanToken) return cabeceraEnCurso(pilaCab, paren, corchete);
  if (k === SyntaxKind.OpenBraceToken) return prev.bloque;
  if (k === SyntaxKind.CloseBraceToken || k === SyntaxKind.CloseParenToken) return true;
  if (
    k === SyntaxKind.Unknown
    || k === SyntaxKind.SemicolonToken
    || k === SyntaxKind.ElseKeyword
    || k === SyntaxKind.DoKeyword
    || k === SyntaxKind.TryKeyword
    || k === SyntaxKind.FinallyKeyword
    || k === SyntaxKind.CatchKeyword
    || k === SyntaxKind.EqualsGreaterThanToken
    || k === SyntaxKind.StaticKeyword
    || k === SyntaxKind.ClassKeyword
    || k === SyntaxKind.InterfaceKeyword
    || k === SyntaxKind.EnumKeyword
    || k === SyntaxKind.NamespaceKeyword
    || k === SyntaxKind.ModuleKeyword
    || k === SyntaxKind.FunctionKeyword
    || k === SyntaxKind.ImportKeyword
    || k === SyntaxKind.ExportKeyword
    || k === SyntaxKind.Identifier
    || k === SyntaxKind.ImplementsKeyword
  ) {
    return true;
  }
  if (llaveDeExpresion(k)) return false;
  return true;
}

function previaDeSentencia(prev: Previo): boolean {
  if (prev.kind === SyntaxKind.Unknown || prev.kind === SyntaxKind.SemicolonToken || prev.kind === SyntaxKind.ElseKeyword || prev.kind === SyntaxKind.DoKeyword) {
    return true;
  }
  if (prev.kind === SyntaxKind.OpenBraceToken && prev.bloque) return true;
  if (prev.kind === SyntaxKind.CloseBraceToken) return true;
  if (prev.kind === SyntaxKind.ColonToken && prev.bloque) return true;
  return false;
}

function colonAbreBloque(prev: Previo, antes: Previo, marco: MarcoLlave): boolean {
  if (marco.ternarios > 0) {
    marco.ternarios -= 1;
    return false;
  }
  if (marco.casePendiente) {
    marco.casePendiente = false;
    return true;
  }
  if (!marco.miembros && (marco.clase === 'bloque' || marco.clase === 'raiz')) {
    if (prev.kind === SyntaxKind.Identifier && previaDeSentencia(antes)) return true;
  }
  return false;
}

function siguienteSignificativo(scanner: Scanner): SyntaxKind {
  let k = scanner.scan();
  while (k !== SyntaxKind.EndOfFile && (esTrivia(k) || esComentario(k))) k = scanner.scan();
  return k;
}

function esInterrogacionOpcional(scanner: Scanner): boolean {
  return scanner.lookAhead(() => {
    const n = siguienteSignificativo(scanner);
    return n === SyntaxKind.ColonToken
      || n === SyntaxKind.CommaToken
      || n === SyntaxKind.CloseParenToken
      || n === SyntaxKind.CloseBraceToken
      || n === SyntaxKind.CloseBracketToken;
  });
}

function tokenTraeValor(kind: SyntaxKind): boolean {
  return kind === SyntaxKind.StringLiteral
    || kind === SyntaxKind.NoSubstitutionTemplateLiteral
    || kind === SyntaxKind.TemplateHead
    || kind === SyntaxKind.TemplateMiddle
    || kind === SyntaxKind.TemplateTail
    || kind === SyntaxKind.NumericLiteral
    || kind === SyntaxKind.BigIntLiteral
    || kind === SyntaxKind.RegularExpressionLiteral
    || kind === SyntaxKind.Identifier
    || kind === SyntaxKind.PrivateIdentifier
    || (kind >= SyntaxKind.FirstKeyword && kind <= SyntaxKind.LastKeyword);
}

function valorDe(scanner: Scanner, kind: SyntaxKind): string {
  if (tokenTraeValor(kind)) {
    const valor = scanner.getTokenValue();
    if (typeof valor === 'string' && valor.length > 0) return valor;
  }
  return scanner.getTokenText();
}

interface FirmaCuerpo {
  fase: 'paren' | 'tipo';
  pa: number;
  ll: number;
  co: number;
  an: number;
  atomo: boolean;
  /** Hubo un `(` a profundidad 0: un `=>` posterior sigue siendo parte del tipo. */
  parenEnTipo: boolean;
}

function firmaNueva(): FirmaCuerpo {
  return { fase: 'paren', pa: 0, ll: 0, co: 0, an: 0, atomo: false, parenEnTipo: false };
}

function firmaEnCero(f: FirmaCuerpo): boolean {
  return f.pa === 0 && f.ll === 0 && f.co === 0 && f.an === 0;
}

function esPrefijoTipo(kind: SyntaxKind): boolean {
  return kind === SyntaxKind.KeyOfKeyword
    || kind === SyntaxKind.TypeOfKeyword
    || kind === SyntaxKind.ReadonlyKeyword
    || kind === SyntaxKind.UniqueKeyword
    || kind === SyntaxKind.InferKeyword
    || kind === SyntaxKind.AbstractKeyword
    || kind === SyntaxKind.AssertsKeyword
    || kind === SyntaxKind.NewKeyword;
}

function esAtomoTipo(kind: SyntaxKind): boolean {
  if (kind === SyntaxKind.Identifier || kind === SyntaxKind.PrivateIdentifier) return true;
  switch (kind) {
    case SyntaxKind.VoidKeyword:
    case SyntaxKind.NullKeyword:
    case SyntaxKind.UndefinedKeyword:
    case SyntaxKind.NeverKeyword:
    case SyntaxKind.AnyKeyword:
    case SyntaxKind.UnknownKeyword:
    case SyntaxKind.NumberKeyword:
    case SyntaxKind.StringKeyword:
    case SyntaxKind.BooleanKeyword:
    case SyntaxKind.ObjectKeyword:
    case SyntaxKind.SymbolKeyword:
    case SyntaxKind.BigIntKeyword:
    case SyntaxKind.ThisKeyword:
    case SyntaxKind.TrueKeyword:
    case SyntaxKind.FalseKeyword:
    case SyntaxKind.StringLiteral:
    case SyntaxKind.NumericLiteral:
    case SyntaxKind.BigIntLiteral:
    case SyntaxKind.NoSubstitutionTemplateLiteral:
      return true;
    default:
      return false;
  }
}

function cancelarFirma(estado: { actual: FirmaCuerpo | null }, kind: SyntaxKind): boolean {
  estado.actual = null;
  if (kind === SyntaxKind.CloseParenToken) estado.actual = firmaNueva();
  return false;
}

/**
 * Tras el `)` de unos parámetros, el `{` del cuerpo puede ir detrás de un tipo
 * (`: void`, `: null`, `: Promise<T>`, `: { a: number }`, …). `llaveEsBloque` no
 * siempre lo marca: `void` está en `PREVIO_DE_REGEX` y `>` cierra un genérico sin
 * cabecera de clase. Devuelve true solo para forzar `bloque` en ese `{`.
 */
function tomarFirma(estado: { actual: FirmaCuerpo | null }, kind: SyntaxKind): boolean {
  const f = estado.actual;
  if (!f) {
    if (kind === SyntaxKind.CloseParenToken) estado.actual = firmaNueva();
    return false;
  }
  if (f.fase === 'paren') {
    if (kind === SyntaxKind.ColonToken) {
      f.fase = 'tipo';
      f.pa = 0;
      f.ll = 0;
      f.co = 0;
      f.an = 0;
      f.atomo = false;
      f.parenEnTipo = false;
      return false;
    }
    if (kind === SyntaxKind.OpenBraceToken) {
      estado.actual = null;
      return true;
    }
    if (kind === SyntaxKind.SemicolonToken || kind === SyntaxKind.EqualsGreaterThanToken || kind === SyntaxKind.CommaToken) {
      estado.actual = null;
      return false;
    }
    return cancelarFirma(estado, kind);
  }
  if (!firmaEnCero(f)) {
    const sig = ajustarProfundidad(kind, f.pa, f.ll, f.co, f.an);
    const cerro = sig.pa < f.pa || sig.ll < f.ll || sig.co < f.co || sig.an < f.an;
    f.pa = sig.pa;
    f.ll = sig.ll;
    f.co = sig.co;
    f.an = sig.an;
    if (cerro && firmaEnCero(f)) f.atomo = true;
    return false;
  }
  if (kind === SyntaxKind.OpenBraceToken) {
    if (f.atomo) {
      estado.actual = null;
      return true;
    }
    f.ll = 1;
    f.atomo = false;
    return false;
  }
  if (kind === SyntaxKind.SemicolonToken || kind === SyntaxKind.CommaToken) {
    estado.actual = null;
    return false;
  }
  if (kind === SyntaxKind.EqualsGreaterThanToken) {
    if (f.parenEnTipo) {
      f.atomo = false;
      return false;
    }
    estado.actual = null;
    return false;
  }
  if (CORTE_DECL.has(kind)) return cancelarFirma(estado, kind);
  if (esPrefijoTipo(kind) || kind === SyntaxKind.IsKeyword || kind === SyntaxKind.ExtendsKeyword) {
    f.atomo = false;
    return false;
  }
  if (kind === SyntaxKind.BarToken || kind === SyntaxKind.AmpersandToken) {
    f.atomo = false;
    return false;
  }
  if (
    kind === SyntaxKind.QuestionToken
    || kind === SyntaxKind.ColonToken
    || kind === SyntaxKind.DotToken
    || kind === SyntaxKind.QuestionDotToken
  ) {
    f.atomo = false;
    return false;
  }
  if (kind === SyntaxKind.OpenParenToken) {
    f.pa = 1;
    f.parenEnTipo = true;
    f.atomo = false;
    return false;
  }
  if (kind === SyntaxKind.OpenBracketToken) {
    f.co = 1;
    f.atomo = false;
    return false;
  }
  if (kind === SyntaxKind.LessThanToken) {
    if (!f.atomo) return cancelarFirma(estado, kind);
    f.an = 1;
    return false;
  }
  if (esAtomoTipo(kind)) {
    f.atomo = true;
    return false;
  }
  return cancelarFirma(estado, kind);
}

function tokenizar(texto: string): { toks: Tok[]; efectivas: number; totales: number } {
  const starts = indicesDeLinea(texto);
  const efectivas = new Set<number>();
  const scanner = createScanner(false, LanguageVariant.Standard, texto);
  const toks: Tok[] = [];
  let prevEnd = 0;
  let prev1: Previo = { kind: SyntaxKind.Unknown, valor: '', pos: 0, bloque: false };
  let prev2: Previo = { kind: SyntaxKind.Unknown, valor: '', pos: 0, bloque: false };
  const interpolaciones: number[] = [];
  let profundidadLlave = 0;
  let profundidadParen = 0;
  let profundidadCorchete = 0;
  const pilaLlaves: boolean[] = [];
  const marcos: MarcoLlave[] = [marcoVacio('raiz')];
  const pilaCab: CabeceraDecl[] = [];
  let parenSwitchListo = false;
  let jsdocPendiente = false;
  const firmaEstado: { actual: FirmaCuerpo | null } = { actual: null };

  while (true) {
    let kind = scanner.scan();
    if (kind === SyntaxKind.EndOfFile) break;
    const cierreDeBloque = prev1.kind === SyntaxKind.CloseBraceToken && prev1.bloque;
    if ((kind === SyntaxKind.SlashToken || kind === SyntaxKind.SlashEqualsToken) && (PREVIO_DE_REGEX.has(prev1.kind) || cierreDeBloque)) {
      kind = scanner.reScanSlashToken();
    }
    const copiaInterp = interpolaciones.slice();
    if (kind === SyntaxKind.CloseBraceToken && interpolaciones.length > 0) {
      const cima = interpolaciones.length - 1;
      if (interpolaciones[cima] === 0) {
        interpolaciones.pop();
        kind = scanner.reScanTemplateToken(false);
      } else {
        interpolaciones[cima] = (interpolaciones[cima] ?? 0) - 1;
      }
    }
    if (kind === SyntaxKind.TemplateHead || kind === SyntaxKind.TemplateMiddle) interpolaciones.push(0);
    else if (kind === SyntaxKind.OpenBraceToken && interpolaciones.length > 0) {
      const cima = interpolaciones.length - 1;
      interpolaciones[cima] = (interpolaciones[cima] ?? 0) + 1;
    }
    const end = scanner.getTokenEnd();
    if (end <= prevEnd) {
      interpolaciones.length = 0;
      interpolaciones.push(...copiaInterp);
      if (prevEnd + 1 >= texto.length) break;
      scanner.resetTokenState(prevEnd + 1);
      prevEnd += 1;
      continue;
    }
    prevEnd = end;
    const pos = scanner.getTokenStart();
    let tokenBloque = false;
    let cuerpoClase = false;
    const significativo = !esTrivia(kind) && !esComentario(kind);
    const forzarCuerpo = significativo && tomarFirma(firmaEstado, kind);
    if (kind === SyntaxKind.OpenBraceToken) {
      profundidadLlave += 1;
      tokenBloque = llaveEsBloque(prev1, pilaCab, profundidadParen, profundidadCorchete);
      if (forzarCuerpo) tokenBloque = true;
      pilaLlaves.push(tokenBloque);
      const tipoCab = tokenBloque ? consumirCabecera(pilaCab, profundidadParen, profundidadCorchete) : undefined;
      cuerpoClase = tipoCab === 'clase';
      marcos.push({
        clase: tokenBloque ? 'bloque' : 'objeto',
        ternarios: 0,
        casePendiente: false,
        esSwitch: tokenBloque && parenSwitchListo && prev1.kind === SyntaxKind.CloseParenToken,
        miembros: tipoCab === 'clase' || tipoCab === 'interfaz' || tipoCab === 'enum',
      });
      parenSwitchListo = false;
    } else if (kind === SyntaxKind.CloseBraceToken) {
      profundidadLlave -= 1;
      tokenBloque = pilaLlaves.pop() ?? false;
      sacarMarco(marcos, 'bloque', 'objeto');
      parenSwitchListo = false;
    } else if (kind === SyntaxKind.OpenParenToken) {
      profundidadParen += 1;
      marcos.push({
        clase: 'grupo',
        ternarios: 0,
        casePendiente: false,
        esSwitch: prev1.kind === SyntaxKind.SwitchKeyword,
        miembros: false,
      });
      parenSwitchListo = false;
    } else if (kind === SyntaxKind.CloseParenToken) {
      profundidadParen -= 1;
      const cerrado = sacarMarco(marcos, 'grupo');
      parenSwitchListo = cerrado?.esSwitch === true;
    } else if (kind === SyntaxKind.OpenBracketToken) {
      profundidadCorchete += 1;
      marcos.push(marcoVacio('indice'));
      parenSwitchListo = false;
    } else if (kind === SyntaxKind.CloseBracketToken) {
      profundidadCorchete -= 1;
      sacarMarco(marcos, 'indice');
      parenSwitchListo = false;
    } else if (significativo) {
      parenSwitchListo = false;
    }
    const marco = marcos[marcos.length - 1] ?? marcos[0];
    if (marco) {
      if (kind === SyntaxKind.ColonToken) tokenBloque = colonAbreBloque(prev1, prev2, marco);
      else if (kind === SyntaxKind.CaseKeyword) marco.casePendiente = true;
      else if (kind === SyntaxKind.DefaultKeyword && marco.esSwitch) marco.casePendiente = true;
      else if (kind === SyntaxKind.QuestionToken && !esInterrogacionOpcional(scanner)) marco.ternarios += 1;
      else if (kind === SyntaxKind.ClassKeyword) pilaCab.push({ tipo: 'clase', paren: profundidadParen, corchete: profundidadCorchete });
      else if (kind === SyntaxKind.InterfaceKeyword) pilaCab.push({ tipo: 'interfaz', paren: profundidadParen, corchete: profundidadCorchete });
      else if (kind === SyntaxKind.EnumKeyword) pilaCab.push({ tipo: 'enum', paren: profundidadParen, corchete: profundidadCorchete });
      else if (kind === SyntaxKind.NamespaceKeyword || kind === SyntaxKind.ModuleKeyword) {
        pilaCab.push({ tipo: 'espacio', paren: profundidadParen, corchete: profundidadCorchete });
      } else if (kind === SyntaxKind.SemicolonToken && cabeceraEnCurso(pilaCab, profundidadParen, profundidadCorchete)) {
        pilaCab.pop();
      }
    }
    if (esComentario(kind)) {
      jsdocPendiente = kind === SyntaxKind.MultiLineCommentTrivia && esJsdoc(scanner.getTokenText());
    } else if (!esTrivia(kind)) {
      const linea = buscarLinea(starts, pos);
      toks.push({
        kind,
        pos,
        end,
        valor: valorDe(scanner, kind),
        linea,
        bloque: tokenBloque,
        cuerpoClase,
        jsdoc: jsdocPendiente,
      });
      marcarRango(starts, efectivas, pos, end);
      jsdocPendiente = false;
      prev2 = prev1;
      prev1 = { kind, valor: toks[toks.length - 1]?.valor ?? '', pos, bloque: tokenBloque };
    }
  }
  return { toks, efectivas: efectivas.size, totales: contarLineas(texto, starts) };
}

function consumirCabecera(pila: CabeceraDecl[], paren: number, corchete: number): CabeceraDecl['tipo'] | undefined {
  if (!cabeceraEnCurso(pila, paren, corchete)) return undefined;
  return pila.pop()?.tipo;
}

function sacarMarco(marcos: MarcoLlave[], clase: MarcoLlave['clase'], clase2?: MarcoLlave['clase']): MarcoLlave | undefined {
  const top = marcos[marcos.length - 1];
  if (marcos.length <= 1 || top === undefined) return undefined;
  if (top.clase !== clase && top.clase !== clase2) return undefined;
  return marcos.pop();
}

function saltarAngulos(toks: readonly Tok[], i: number): number | undefined {
  if (toks[i]?.kind !== SyntaxKind.LessThanToken) return undefined;
  let n = 0;
  const limite = Math.min(toks.length, i + 5000);
  for (let j = i; j < limite; j += 1) {
    const k = toks[j]?.kind;
    if (k === SyntaxKind.LessThanToken) n += 1;
    else if (k === SyntaxKind.GreaterThanToken) {
      n -= 1;
      if (n <= 0) return j + 1;
    } else if (k === SyntaxKind.GreaterThanGreaterThanToken) {
      n -= 2;
      if (n <= 0) return j + 1;
    } else if (k === SyntaxKind.GreaterThanGreaterThanGreaterThanToken) {
      n -= 3;
      if (n <= 0) return j + 1;
    }
  }
  return undefined;
}

function saltarDelimitador(toks: readonly Tok[], i: number, abre: SyntaxKind, cierra: SyntaxKind): number | undefined {
  if (toks[i]?.kind !== abre) return undefined;
  let n = 0;
  const limite = Math.min(toks.length, i + 8000);
  for (let j = i; j < limite; j += 1) {
    const k = toks[j]?.kind;
    if (k === abre) n += 1;
    else if (k === cierra) {
      n -= 1;
      if (n === 0) return j + 1;
    }
  }
  return undefined;
}

function ajustarProfundidad(kind: SyntaxKind | undefined, pa: number, ll: number, co: number, an: number): { pa: number; ll: number; co: number; an: number } {
  if (kind === SyntaxKind.LessThanToken) return { pa, ll, co, an: an + 1 };
  if (kind === SyntaxKind.GreaterThanToken) return { pa, ll, co, an: Math.max(0, an - 1) };
  if (kind === SyntaxKind.GreaterThanGreaterThanToken) return { pa, ll, co, an: Math.max(0, an - 2) };
  if (kind === SyntaxKind.GreaterThanGreaterThanGreaterThanToken) return { pa, ll, co, an: Math.max(0, an - 3) };
  if (kind === SyntaxKind.OpenParenToken) return { pa: pa + 1, ll, co, an };
  if (kind === SyntaxKind.CloseParenToken) return { pa: Math.max(0, pa - 1), ll, co, an };
  if (kind === SyntaxKind.OpenBraceToken) return { pa, ll: ll + 1, co, an };
  if (kind === SyntaxKind.CloseBraceToken) return { pa, ll: Math.max(0, ll - 1), co, an };
  if (kind === SyntaxKind.OpenBracketToken) return { pa, ll, co: co + 1, an };
  if (kind === SyntaxKind.CloseBracketToken) return { pa, ll, co: Math.max(0, co - 1), an };
  return { pa, ll, co, an };
}

function saltarExpr(toks: readonly Tok[], j: number): number {
  let pa = 0;
  let ll = 0;
  let co = 0;
  let an = 0;
  while (j < toks.length) {
    const k = toks[j]?.kind;
    if (pa === 0 && ll === 0 && co === 0 && an === 0 && (k === SyntaxKind.CommaToken || k === SyntaxKind.SemicolonToken)) return j;
    const sig = ajustarProfundidad(k, pa, ll, co, an);
    pa = sig.pa;
    ll = sig.ll;
    co = sig.co;
    an = sig.an;
    j += 1;
  }
  return j;
}

function saltarTipo(toks: readonly Tok[], j: number): number {
  let pa = 0;
  let ll = 0;
  let co = 0;
  let an = 0;
  while (j < toks.length) {
    const k = toks[j]?.kind;
    if (pa === 0 && ll === 0 && co === 0 && an === 0 && (k === SyntaxKind.EqualsToken || k === SyntaxKind.CommaToken || k === SyntaxKind.SemicolonToken)) {
      return j;
    }
    const sig = ajustarProfundidad(k, pa, ll, co, an);
    pa = sig.pa;
    ll = sig.ll;
    co = sig.co;
    an = sig.an;
    j += 1;
  }
  return j;
}

function leerEspecs(toks: readonly Tok[], i: number): { specs: Spec[]; next: number } {
  const specs: Spec[] = [];
  let j = i + 1;
  while (j < toks.length && toks[j]?.kind !== SyntaxKind.CloseBraceToken) {
    if (toks[j]?.kind === SyntaxKind.CommaToken) {
      j += 1;
      continue;
    }
    let esTipo = false;
    const siguiente = toks[j + 1]?.kind ?? SyntaxKind.Unknown;
    if (toks[j]?.kind === SyntaxKind.TypeKeyword && esNombreSpec(siguiente) && siguiente !== SyntaxKind.AsKeyword) {
      esTipo = true;
      j += 1;
    }
    const nom = toks[j];
    if (!nom || !esNombreSpec(nom.kind)) {
      j += 1;
      continue;
    }
    const origen = nom.valor;
    j += 1;
    let expuesto = origen;
    if (toks[j]?.kind === SyntaxKind.AsKeyword && toks[j + 1] && esNombreSpec(toks[j + 1].kind)) {
      expuesto = toks[j + 1]?.valor ?? expuesto;
      j += 2;
    }
    specs.push({ origen, expuesto, esTipo });
  }
  if (toks[j]?.kind === SyntaxKind.CloseBraceToken) j += 1;
  return { specs, next: j };
}

function leerFrom(toks: readonly Tok[], j: number): { spec: string; next: number } | undefined {
  if (toks[j]?.kind !== SyntaxKind.FromKeyword || toks[j + 1]?.kind !== SyntaxKind.StringLiteral) return undefined;
  return { spec: toks[j + 1]?.valor ?? '', next: j + 2 };
}

function anadirPropio(map: Map<string, Propio>, locales: Map<string, string>, nombre: string, clase: string, linea: number, local?: string): void {
  if (nombre.length === 0 || nombre === '...') return;
  locales.set(local ?? nombre, clase);
  if (!map.has(nombre)) map.set(nombre, { clase, linea, local });
}

function leerPatron(toks: readonly Tok[], j: number, clase: string, linea: number, propios: Map<string, Propio>, locales: Map<string, string>): number {
  const t = toks[j];
  if (!t) return j + 1;
  if (t.kind === SyntaxKind.OpenBraceToken || t.kind === SyntaxKind.OpenBracketToken) {
    const cierra = t.kind === SyntaxKind.OpenBraceToken ? SyntaxKind.CloseBraceToken : SyntaxKind.CloseBracketToken;
    const fin = saltarDelimitador(toks, j, t.kind, cierra);
    const limite = fin === undefined ? Math.min(toks.length, j + 1) : fin - 1;
    let k = j + 1;
    while (k < limite) {
      if (toks[k]?.kind === SyntaxKind.CommaToken) {
        k += 1;
        continue;
      }
      if (toks[k]?.kind === SyntaxKind.DotDotDotToken) {
        const nom = toks[k + 1];
        if (nom && esNombre(nom.kind)) anadirPropio(propios, locales, nom.valor, clase, nom.linea);
        k += 2;
        continue;
      }
      if (toks[k] && esNombre(toks[k].kind) && toks[k + 1]?.kind === SyntaxKind.ColonToken) {
        k = leerPatron(toks, k + 2, clase, linea, propios, locales);
        continue;
      }
      if (toks[k] && esNombre(toks[k].kind)) {
        anadirPropio(propios, locales, toks[k].valor, clase, toks[k].linea);
        k += 1;
        continue;
      }
      k += 1;
    }
    return fin ?? k;
  }
  if (esNombre(t.kind)) {
    anadirPropio(propios, locales, t.valor, clase, t.linea);
    return j + 1;
  }
  return j + 1;
}

function nombreTrasFuncion(toks: readonly Tok[], j: number): { nombre: string; linea: number; next: number } {
  let k = j + 1;
  if (toks[k]?.kind === SyntaxKind.AsteriskToken) k += 1;
  const nom = toks[k];
  if (nom && esNombre(nom.kind) && nom.kind !== SyntaxKind.OpenParenToken) {
    return { nombre: nom.valor, linea: nom.linea, next: k + 1 };
  }
  return { nombre: 'default', linea: toks[j]?.linea ?? 1, next: k };
}

interface Acumulado {
  propios: Map<string, Propio>;
  localesDecl: Map<string, string>;
  clausulas: Clausula[];
  vinculos: Vinculo[];
  reexports: ReexportPend[];
  estrellas: EstrellaPend[];
  nsEstrella: NsPend[];
  api: { clase: ClaseApi; documentado: boolean }[];
  apiVistas: Set<string>;
  extras: { spec: string; nombre: string }[];
  totales: string[];
  cadenasDyn: { spec: string; cadena: string[] }[];
  conApi: boolean;
}

function crearAcumulado(conApi: boolean): Acumulado {
  return {
    propios: new Map(),
    localesDecl: new Map(),
    clausulas: [],
    vinculos: [],
    reexports: [],
    estrellas: [],
    nsEstrella: [],
    api: [],
    apiVistas: new Set(),
    extras: [],
    totales: [],
    cadenasDyn: [],
    conApi,
  };
}

function anotarApi(ctx: Acumulado, clase: ClaseApi, nombre: string, documentado: boolean): void {
  if (!ctx.conApi) return;
  const id = `${clase}:${nombre}`;
  if (ctx.apiVistas.has(id)) return;
  ctx.apiVistas.add(id);
  ctx.api.push({ clase, documentado });
}

function flagsDeSpecs(specs: readonly Spec[], tipoSolo: boolean): { esValor: boolean; esTipo: boolean } {
  const algunoValor = specs.some((s) => !s.esTipo);
  const algunoTipo = specs.some((s) => s.esTipo);
  if (tipoSolo) return { esValor: false, esTipo: true };
  if (specs.length === 0) return { esValor: true, esTipo: false };
  return { esValor: algunoValor, esTipo: algunoTipo && !algunoValor ? true : algunoTipo };
}

function clausulaNamed(ctx: Acumulado, linea: number, spec: string, specs: readonly Spec[], tipoSolo: boolean, reexport: boolean): void {
  const flags = flagsDeSpecs(specs.map((s) => ({ ...s, esTipo: tipoSolo || s.esTipo })), tipoSolo);
  const esValor = tipoSolo ? false : flags.esValor;
  const esTipo = tipoSolo || flags.esTipo;
  ctx.clausulas.push({ linea, spec, esValor, esTipo });
  for (const specNom of specs) {
    const esTipoNom = tipoSolo || specNom.esTipo;
    if (reexport) {
      ctx.reexports.push({ exportado: specNom.expuesto, spec, nombreOrigen: specNom.origen });
      continue;
    }
    if (esTipoNom && tipoSolo) {
      ctx.vinculos.push({ local: specNom.expuesto, spec, importado: specNom.origen, esNs: false });
      continue;
    }
    ctx.vinculos.push({ local: specNom.expuesto, spec, importado: specNom.origen, esNs: false });
  }
}

function esModificadorImportType(toks: readonly Tok[], j: number): boolean {
  const n = toks[j + 1];
  if (!n) return false;
  if (n.kind === SyntaxKind.AsteriskToken || n.kind === SyntaxKind.OpenBraceToken) return true;
  if (!esNombre(n.kind)) return false;
  const n2 = toks[j + 2]?.kind;
  return n2 === SyntaxKind.FromKeyword || n2 === SyntaxKind.EqualsToken || n2 === SyntaxKind.CommaToken;
}

function mirarImport(toks: readonly Tok[], i: number, ctx: Acumulado): void {
  const linea = toks[i]?.linea ?? 1;
  let j = i + 1;
  let tipoSolo = false;
  if (toks[j]?.kind === SyntaxKind.TypeKeyword && esModificadorImportType(toks, j)) {
    tipoSolo = true;
    j += 1;
  }
  const t = toks[j];
  if (!t) return;
  if (t.kind === SyntaxKind.StringLiteral) {
    ctx.clausulas.push({ linea, spec: t.valor, esValor: !tipoSolo, esTipo: tipoSolo });
    return;
  }
  if (t.kind === SyntaxKind.AsteriskToken && toks[j + 1]?.kind === SyntaxKind.AsKeyword && toks[j + 2] && esNombre(toks[j + 2].kind)) {
    const desde = leerFrom(toks, j + 3);
    if (!desde) return;
    ctx.clausulas.push({ linea, spec: desde.spec, esValor: !tipoSolo, esTipo: tipoSolo });
    ctx.vinculos.push({ local: toks[j + 2].valor, spec: desde.spec, importado: '*', esNs: true });
    return;
  }
  if (t.kind === SyntaxKind.OpenBraceToken) {
    const leido = leerEspecs(toks, j);
    const desde = leerFrom(toks, leido.next);
    if (!desde) return;
    clausulaNamed(ctx, linea, desde.spec, leido.specs, tipoSolo, false);
    return;
  }
  if (!esNombre(t.kind)) return;
  if (toks[j + 1]?.kind === SyntaxKind.EqualsToken && toks[j + 2]?.kind === SyntaxKind.RequireKeyword && toks[j + 3]?.kind === SyntaxKind.OpenParenToken && toks[j + 4]?.kind === SyntaxKind.StringLiteral) {
    const spec = toks[j + 4]?.valor ?? '';
    ctx.clausulas.push({ linea, spec, esValor: true, esTipo: false });
    ctx.vinculos.push({ local: t.valor, spec, importado: '*', esNs: true });
    return;
  }
  const local = t.valor;
  let k = j + 1;
  if (toks[k]?.kind === SyntaxKind.CommaToken) k += 1;
  if (toks[k]?.kind === SyntaxKind.AsteriskToken && toks[k + 1]?.kind === SyntaxKind.AsKeyword && toks[k + 2] && esNombre(toks[k + 2].kind)) {
    const desde = leerFrom(toks, k + 3);
    if (!desde) return;
    ctx.clausulas.push({ linea, spec: desde.spec, esValor: !tipoSolo, esTipo: tipoSolo });
    ctx.vinculos.push({ local, spec: desde.spec, importado: 'default', esNs: false });
    ctx.vinculos.push({ local: toks[k + 2].valor, spec: desde.spec, importado: '*', esNs: true });
    return;
  }
  if (toks[k]?.kind === SyntaxKind.OpenBraceToken) {
    const leido = leerEspecs(toks, k);
    const desde = leerFrom(toks, leido.next);
    if (!desde) return;
    ctx.clausulas.push({ linea, spec: desde.spec, esValor: !tipoSolo, esTipo: tipoSolo || leido.specs.every((s) => s.esTipo) });
    ctx.vinculos.push({ local, spec: desde.spec, importado: 'default', esNs: false });
    for (const specNom of leido.specs) {
      ctx.vinculos.push({ local: specNom.expuesto, spec: desde.spec, importado: specNom.origen, esNs: false });
    }
    return;
  }
  const desde = leerFrom(toks, j + 1);
  if (!desde) return;
  ctx.clausulas.push({ linea, spec: desde.spec, esValor: !tipoSolo, esTipo: tipoSolo });
  ctx.vinculos.push({ local, spec: desde.spec, importado: 'default', esNs: false });
}

/** El JSDoc de `export`, o el del `@` si los decoradores van pegados justo antes. */
function jsdocPegadoAlExport(toks: readonly Tok[], i: number): boolean {
  let doc = Boolean(toks[i]?.jsdoc);
  let j = i - 1;
  while (j >= 0) {
    const at = indiceArrobaAntes(toks, j);
    if (at === undefined) break;
    doc = doc || Boolean(toks[at]?.jsdoc);
    j = at - 1;
  }
  return doc;
}

function indiceMenorAntes(toks: readonly Tok[], mayor: number): number | undefined {
  let an = 0;
  for (let j = mayor; j >= 0; j -= 1) {
    const k = toks[j]?.kind;
    if (k === SyntaxKind.GreaterThanToken) an += 1;
    else if (k === SyntaxKind.GreaterThanGreaterThanToken) an += 2;
    else if (k === SyntaxKind.GreaterThanGreaterThanGreaterThanToken) an += 3;
    else if (k === SyntaxKind.LessThanToken) {
      an -= 1;
      if (an <= 0) return j;
    }
  }
  return undefined;
}

/** Último token de `@dec`, `@ns.dec` o `@dec(...)` → índice del `@`. */
function indiceArrobaAntes(toks: readonly Tok[], fin: number): number | undefined {
  let j = fin;
  if (toks[j]?.kind === SyntaxKind.CloseParenToken) {
    const abre = emparejar(toks, j, SyntaxKind.OpenParenToken, SyntaxKind.CloseParenToken);
    if (abre === undefined) return undefined;
    j = abre - 1;
    const cierre = toks[j]?.kind;
    if (
      cierre === SyntaxKind.GreaterThanToken
      || cierre === SyntaxKind.GreaterThanGreaterThanToken
      || cierre === SyntaxKind.GreaterThanGreaterThanGreaterThanToken
    ) {
      const menor = indiceMenorAntes(toks, j);
      if (menor === undefined) return undefined;
      j = menor - 1;
    }
  }
  if (!toks[j] || !esNombre(toks[j].kind)) return undefined;
  j -= 1;
  while (toks[j]?.kind === SyntaxKind.DotToken && toks[j - 1] && esNombre(toks[j - 1].kind)) j -= 2;
  return toks[j]?.kind === SyntaxKind.AtToken ? j : undefined;
}

/** Salta `declare` / `abstract` / `async` y decoradores hasta la declaración. */
function avanzarHastaDeclaracion(toks: readonly Tok[], desde: number): { j: number; jsdoc: boolean } {
  let j = desde;
  let jsdoc = false;
  while (j < toks.length) {
    const k = toks[j]?.kind;
    if (k === SyntaxKind.DeclareKeyword || k === SyntaxKind.AbstractKeyword || k === SyntaxKind.AsyncKeyword) {
      j += 1;
      continue;
    }
    if (k === SyntaxKind.AtToken) {
      jsdoc = jsdoc || Boolean(toks[j]?.jsdoc);
      const sig = saltarUnDecorador(toks, j);
      if (sig <= j) break;
      j = sig;
      continue;
    }
    break;
  }
  return { j, jsdoc };
}

function registrarListaConst(toks: readonly Tok[], j: number, clase: string, linea: number, ctx: Acumulado): void {
  let k = j;
  while (k < toks.length) {
    const antes = k;
    k = leerPatron(toks, k, clase, linea, ctx.propios, ctx.localesDecl);
    if (toks[k]?.kind === SyntaxKind.ColonToken) k = saltarTipo(toks, k + 1);
    if (toks[k]?.kind === SyntaxKind.EqualsToken) k = saltarExpr(toks, k + 1);
    if (toks[k]?.kind === SyntaxKind.CommaToken) {
      k += 1;
      continue;
    }
    if (k === antes) k += 1;
    break;
  }
}

function mirarExport(toks: readonly Tok[], i: number, ctx: Acumulado): void {
  const base = toks[i];
  if (!base) return;
  const linea = base.linea;
  const jsdoc = jsdocPegadoAlExport(toks, i);
  let j = i + 1;
  let tipoSolo = false;
  if (toks[j]?.kind === SyntaxKind.TypeKeyword && (toks[j + 1]?.kind === SyntaxKind.OpenBraceToken || toks[j + 1]?.kind === SyntaxKind.AsteriskToken)) {
    tipoSolo = true;
    j += 1;
  }
  if (toks[j]?.kind === SyntaxKind.AsteriskToken) {
    let k = j + 1;
    let como: string | undefined;
    if (toks[k]?.kind === SyntaxKind.AsKeyword && toks[k + 1] && esNombre(toks[k + 1].kind)) {
      como = toks[k + 1]?.valor;
      k += 2;
    }
    const desde = leerFrom(toks, k);
    if (!desde) return;
    ctx.clausulas.push({ linea, spec: desde.spec, esValor: !tipoSolo, esTipo: tipoSolo });
    if (como) {
      ctx.nsEstrella.push({ exportado: como, spec: desde.spec });
      anadirPropio(ctx.propios, ctx.localesDecl, como, 'namespace', linea);
    } else ctx.estrellas.push({ spec: desde.spec });
    return;
  }
  if (toks[j]?.kind === SyntaxKind.OpenBraceToken) {
    const leido = leerEspecs(toks, j);
    const desde = leerFrom(toks, leido.next);
    if (desde) {
      clausulaNamed(ctx, linea, desde.spec, leido.specs, tipoSolo, true);
      return;
    }
    for (const specNom of leido.specs) {
      anadirPropio(ctx.propios, ctx.localesDecl, specNom.expuesto, 'alias', toks[leido.next - 1]?.linea ?? linea, specNom.origen);
    }
    return;
  }
  if (toks[j]?.kind === SyntaxKind.DefaultKeyword) {
    j += 1;
    const avanzado = avanzarHastaDeclaracion(toks, j);
    j = avanzado.j;
    const doc = jsdoc || avanzado.jsdoc;
    if (toks[j]?.kind === SyntaxKind.FunctionKeyword) {
      anadirPropio(ctx.propios, ctx.localesDecl, 'default', 'funcion', linea);
      anotarApi(ctx, 'funcion', 'default', doc);
      return;
    }
    if (toks[j]?.kind === SyntaxKind.ClassKeyword) {
      anadirPropio(ctx.propios, ctx.localesDecl, 'default', 'clase', linea);
      anotarApi(ctx, 'clase', 'default', doc);
      return;
    }
    anadirPropio(ctx.propios, ctx.localesDecl, 'default', 'default', linea);
    return;
  }
  const avanzado = avanzarHastaDeclaracion(toks, j);
  j = avanzado.j;
  const doc = jsdoc || avanzado.jsdoc;
  const k = toks[j]?.kind;
  if (k === SyntaxKind.FunctionKeyword) {
    const nom = nombreTrasFuncion(toks, j);
    anadirPropio(ctx.propios, ctx.localesDecl, nom.nombre, 'funcion', nom.linea);
    anotarApi(ctx, 'funcion', nom.nombre, doc);
    return;
  }
  if (k === SyntaxKind.ClassKeyword) {
    const nom = toks[j + 1];
    if (nom && esNombre(nom.kind)) {
      anadirPropio(ctx.propios, ctx.localesDecl, nom.valor, 'clase', nom.linea);
      anotarApi(ctx, 'clase', nom.valor, doc);
    }
    return;
  }
  if (k === SyntaxKind.InterfaceKeyword) {
    const nom = toks[j + 1];
    if (nom && esNombre(nom.kind)) {
      anadirPropio(ctx.propios, ctx.localesDecl, nom.valor, 'interfaz', nom.linea);
      anotarApi(ctx, 'interfaz', nom.valor, doc);
    }
    return;
  }
  if (k === SyntaxKind.TypeKeyword) {
    const nom = toks[j + 1];
    if (nom && esNombre(nom.kind)) anadirPropio(ctx.propios, ctx.localesDecl, nom.valor, 'tipo', nom.linea);
    return;
  }
  if (k === SyntaxKind.EnumKeyword) {
    const nom = toks[j + 1];
    if (nom && esNombre(nom.kind)) anadirPropio(ctx.propios, ctx.localesDecl, nom.valor, 'enum', nom.linea);
    return;
  }
  if (k === SyntaxKind.ConstKeyword && toks[j + 1]?.kind === SyntaxKind.EnumKeyword) {
    const nom = toks[j + 2];
    if (nom && esNombre(nom.kind)) anadirPropio(ctx.propios, ctx.localesDecl, nom.valor, 'enum', nom.linea);
    return;
  }
  if (k === SyntaxKind.ConstKeyword || k === SyntaxKind.LetKeyword) {
    registrarListaConst(toks, j + 1, k === SyntaxKind.LetKeyword ? 'let' : 'const', linea, ctx);
  }
}

function emparejar(toks: readonly Tok[], iCierre: number, abre: SyntaxKind, cierra: SyntaxKind): number | undefined {
  let d = 0;
  for (let j = iCierre; j >= 0; j -= 1) {
    const k = toks[j]?.kind;
    if (k === cierra) d += 1;
    else if (k === abre) {
      d -= 1;
      if (d === 0) return j;
    }
  }
  return undefined;
}

function saltarSubPatron(toks: readonly Tok[], j: number, fin: number): number {
  let ll = 0;
  let co = 0;
  let pa = 0;
  while (j < fin) {
    const k = toks[j]?.kind;
    if (ll === 0 && co === 0 && pa === 0 && k === SyntaxKind.CommaToken) return j;
    if (k === SyntaxKind.OpenBraceToken) ll += 1;
    else if (k === SyntaxKind.CloseBraceToken) ll -= 1;
    else if (k === SyntaxKind.OpenBracketToken) co += 1;
    else if (k === SyntaxKind.CloseBracketToken) co -= 1;
    else if (k === SyntaxKind.OpenParenToken) pa += 1;
    else if (k === SyntaxKind.CloseParenToken) pa -= 1;
    j += 1;
  }
  return j;
}

function bindingsObjeto(toks: readonly Tok[], ini: number, fin: number): string[] {
  const nombres: string[] = [];
  let j = ini + 1;
  while (j < fin) {
    const t = toks[j];
    if (!t || t.kind === SyntaxKind.CommaToken) {
      j += 1;
      continue;
    }
    if (t.kind === SyntaxKind.DotDotDotToken) return ['*'];
    if (esNombreSpec(t.kind)) {
      if (toks[j + 1]?.kind === SyntaxKind.ColonToken) {
        nombres.push(t.valor);
        j = saltarSubPatron(toks, j + 2, fin);
        continue;
      }
      nombres.push(t.valor);
      j += 1;
      continue;
    }
    j += 1;
  }
  return nombres;
}

/**
 * `import()` seguido de una llamada (`.then(`, `?.foo(`, `['x'](`) es ejecución.
 * Un `.Tipo` suelto, sin `(`, es la forma de tipo `import('./m').Tipo`.
 */
function accesoEsLlamada(toks: readonly Tok[], cierre: number): boolean {
  let k = cierre;
  const limite = Math.min(toks.length, cierre + 48);
  while (k + 1 < limite) {
    const n = toks[k + 1]?.kind;
    if (n === SyntaxKind.DotToken || n === SyntaxKind.QuestionDotToken) {
      const prop = toks[k + 2];
      if (!prop || !esNombre(prop.kind)) return false;
      if (toks[k + 3]?.kind === SyntaxKind.OpenParenToken) return true;
      k += 2;
      continue;
    }
    if (n === SyntaxKind.OpenBracketToken) {
      const prop = toks[k + 2];
      if (prop?.kind === SyntaxKind.StringLiteral && toks[k + 3]?.kind === SyntaxKind.CloseBracketToken) {
        if (toks[k + 4]?.kind === SyntaxKind.OpenParenToken) return true;
        k += 3;
        continue;
      }
      return false;
    }
    if (n === SyntaxKind.OpenParenToken) return true;
    return false;
  }
  return false;
}

/** `type Nombre =` o `type Nombre<T> =`, no una asignación de valor. */
function igualDeAliasDeTipo(toks: readonly Tok[], eq: number): boolean {
  let j = eq - 1;
  const mayor = toks[j]?.kind;
  if (
    mayor === SyntaxKind.GreaterThanToken
    || mayor === SyntaxKind.GreaterThanGreaterThanToken
    || mayor === SyntaxKind.GreaterThanGreaterThanGreaterThanToken
  ) {
    let an = mayor === SyntaxKind.GreaterThanToken ? 1 : mayor === SyntaxKind.GreaterThanGreaterThanToken ? 2 : 3;
    j -= 1;
    while (j >= 0 && an > 0) {
      const k = toks[j]?.kind;
      if (k === SyntaxKind.LessThanToken) an -= 1;
      else if (k === SyntaxKind.GreaterThanToken) an += 1;
      else if (k === SyntaxKind.GreaterThanGreaterThanToken) an += 2;
      else if (k === SyntaxKind.GreaterThanGreaterThanGreaterThanToken) an += 3;
      j -= 1;
    }
  }
  return Boolean(toks[j] && esNombre(toks[j].kind) && toks[j - 1]?.kind === SyntaxKind.TypeKeyword);
}

function profundidadHaciaAtras(
  kind: SyntaxKind | undefined,
  pa: number,
  ll: number,
  co: number,
  an: number,
): { pa: number; ll: number; co: number; an: number; roto: boolean } {
  if (kind === SyntaxKind.CloseParenToken) return { pa: pa + 1, ll, co, an, roto: false };
  if (kind === SyntaxKind.OpenParenToken) return { pa: pa - 1, ll, co, an, roto: pa - 1 < 0 };
  if (kind === SyntaxKind.CloseBraceToken) return { pa, ll: ll + 1, co, an, roto: false };
  if (kind === SyntaxKind.OpenBraceToken) return { pa, ll: ll - 1, co, an, roto: ll - 1 < 0 };
  if (kind === SyntaxKind.CloseBracketToken) return { pa, ll, co: co + 1, an, roto: false };
  if (kind === SyntaxKind.OpenBracketToken) return { pa, ll, co: co - 1, an, roto: co - 1 < 0 };
  if (kind === SyntaxKind.GreaterThanToken) return { pa, ll, co, an: an + 1, roto: false };
  if (kind === SyntaxKind.GreaterThanGreaterThanToken) return { pa, ll, co, an: an + 2, roto: false };
  if (kind === SyntaxKind.GreaterThanGreaterThanGreaterThanToken) return { pa, ll, co, an: an + 3, roto: false };
  if (kind === SyntaxKind.LessThanToken) return { pa, ll, co, an: an - 1, roto: an - 1 < 0 };
  return { pa, ll, co, an, roto: false };
}

function cortaContextoTipo(kind: SyntaxKind | undefined): boolean {
  return kind === SyntaxKind.SemicolonToken
    || kind === SyntaxKind.EqualsToken
    || kind === SyntaxKind.EqualsGreaterThanToken
    || kind === SyntaxKind.CommaToken
    || kind === SyntaxKind.OpenBraceToken
    || kind === SyntaxKind.ColonToken;
}

/** El `?` de un ternario de valor. Un `T extends U ?` es condicional de tipo. */
function esTernarioDeValor(toks: readonly Tok[], colon: number): boolean {
  let pa = 0;
  let ll = 0;
  let co = 0;
  let an = 0;
  for (let j = colon - 1; j >= 0; j -= 1) {
    const sig = profundidadHaciaAtras(toks[j]?.kind, pa, ll, co, an);
    if (sig.roto) return false;
    pa = sig.pa;
    ll = sig.ll;
    co = sig.co;
    an = sig.an;
    if (pa !== 0 || ll !== 0 || co !== 0 || an !== 0) continue;
    const k = toks[j]?.kind;
    if (k === SyntaxKind.QuestionToken) return !extendsAntesDePregunta(toks, j);
    if (cortaContextoTipo(k)) return false;
  }
  return false;
}

function extendsAntesDePregunta(toks: readonly Tok[], pregunta: number): boolean {
  let pa = 0;
  let ll = 0;
  let co = 0;
  let an = 0;
  for (let j = pregunta - 1; j >= 0; j -= 1) {
    const sig = profundidadHaciaAtras(toks[j]?.kind, pa, ll, co, an);
    if (sig.roto) return false;
    pa = sig.pa;
    ll = sig.ll;
    co = sig.co;
    an = sig.an;
    if (pa !== 0 || ll !== 0 || co !== 0 || an !== 0) continue;
    const k = toks[j]?.kind;
    if (k === SyntaxKind.ExtendsKeyword) return true;
    if (cortaContextoTipo(k)) return false;
  }
  return false;
}

/**
 * `{ clave: import() }` en un objeto de valor no es una anotación.
 * `{ clave: import().T }` dentro de un tipo sí. Las llaves de bloque y de clase no cuentan.
 */
function enObjetoValor(toks: readonly Tok[], idx: number): boolean {
  let pa = 0;
  let ll = 0;
  let co = 0;
  let an = 0;
  for (let j = idx - 1; j >= 0; j -= 1) {
    const sig = profundidadHaciaAtras(toks[j]?.kind, pa, ll, co, an);
    if (sig.roto) return false;
    pa = sig.pa;
    ll = sig.ll;
    co = sig.co;
    an = sig.an;
    if (pa !== 0 || ll !== 0 || co !== 0 || an !== 0) continue;
    if (toks[j]?.kind !== SyntaxKind.OpenBraceToken) continue;
    const brace = toks[j];
    if (!brace || brace.bloque || brace.cuerpoClase) return false;
    return !llaveEsLiteralDeTipo(toks, j);
  }
  return false;
}

function llaveEsLiteralDeTipo(toks: readonly Tok[], brace: number): boolean {
  const prev = toks[brace - 1]?.kind;
  if (
    prev === SyntaxKind.AsKeyword
    || prev === SyntaxKind.SatisfiesKeyword
    || prev === SyntaxKind.ExtendsKeyword
    || prev === SyntaxKind.ImplementsKeyword
    || prev === SyntaxKind.IsKeyword
    || prev === SyntaxKind.KeyOfKeyword
    || prev === SyntaxKind.TypeOfKeyword
    || prev === SyntaxKind.ReadonlyKeyword
    || prev === SyntaxKind.InferKeyword
    || prev === SyntaxKind.LessThanToken
  ) return true;
  if (prev === SyntaxKind.EqualsToken) return igualDeAliasDeTipo(toks, brace - 1);
  if (prev === SyntaxKind.ColonToken) return colonEsAnotacion(toks, brace - 1);
  if (prev === SyntaxKind.BarToken || prev === SyntaxKind.AmpersandToken) return !enObjetoValor(toks, brace - 1);
  return false;
}

function colonEsAnotacion(toks: readonly Tok[], colon: number): boolean {
  if (toks[colon]?.bloque) return false;
  if (esTernarioDeValor(toks, colon)) return false;
  return !enObjetoValor(toks, colon);
}

function operadorDeTipo(kind: SyntaxKind | undefined): boolean {
  return kind === SyntaxKind.AsKeyword
    || kind === SyntaxKind.SatisfiesKeyword
    || kind === SyntaxKind.ImplementsKeyword
    || kind === SyntaxKind.ExtendsKeyword
    || kind === SyntaxKind.KeyOfKeyword
    || kind === SyntaxKind.InferKeyword
    || kind === SyntaxKind.ReadonlyKeyword
    || kind === SyntaxKind.UniqueKeyword;
}

/**
 * `(` y `[` pegados delante de `typeof` (`type T = (typeof import(…))`,
 * `Foo<(typeof import(…))>`, `type L = [(typeof import(…))]`).
 * `idx` queda en el operador o la declaración que envuelve; `pa` y `co`
 * cuentan los grupos que hay que cerrar antes del `>` de un genérico.
 */
function gruposAntesDeTypeof(toks: readonly Tok[], desde: number): { idx: number; pa: number; co: number } {
  let idx = desde;
  let pa = 0;
  let co = 0;
  while (idx >= 0) {
    const k = toks[idx]?.kind;
    if (k === SyntaxKind.OpenParenToken) {
      pa += 1;
      idx -= 1;
      continue;
    }
    if (k === SyntaxKind.OpenBracketToken) {
      co += 1;
      idx -= 1;
      continue;
    }
    break;
  }
  return { idx, pa, co };
}

/**
 * `typeof import('…')` solo es tipo si el `typeof` está en posición de tipo
 * (`type T =`, anotación, genérico, `as`, `keyof`, unión, `?` tras `extends`).
 * Los `(` y `[` de apertura pegados al `typeof` no cambian esa posición.
 * En valor (`const k = (typeof import(…))`, `const arr = [(typeof import(…))]`,
 * `{ k: typeof import(…) }`, `.then`) el `import()` se ejecuta.
 * `i` sigue siendo el `import`: `i + 4` es el token que sigue a `import('…')`.
 */
function typeofImportEnTipo(toks: readonly Tok[], i: number): boolean {
  const salto = gruposAntesDeTypeof(toks, i - 2);
  const ante = toks[salto.idx]?.kind;
  if (operadorDeTipo(ante)) return true;
  if (accesoEsLlamada(toks, i + 3)) return false;
  if (ante === SyntaxKind.EqualsToken && igualDeAliasDeTipo(toks, salto.idx)) return true;
  if (ante === SyntaxKind.ColonToken && colonEsAnotacion(toks, salto.idx)) return true;
  if ((ante === SyntaxKind.LessThanToken || ante === SyntaxKind.CommaToken) && importEnGenerico(toks, i, salto)) return true;
  if ((ante === SyntaxKind.BarToken || ante === SyntaxKind.AmpersandToken) && unionEnTipo(toks, salto.idx)) return true;
  if (ante === SyntaxKind.QuestionToken) return extendsAntesDePregunta(toks, salto.idx);
  return false;
}

/**
 * Respaldo si esbuild no puede transformar el archivo, y clasificación por
 * ocurrencia cuando el mismo `'spec'` está en tipo y en valor.
 * `import('…')` en posición de tipo no carga el módulo.
 * `import().Tipo`, `as` / `satisfies` / `extends` / `implements`,
 * anotaciones, alias `type X =` y genéricos. Una llamada (`.then(`) o un `await` es valor.
 * `typeof import` depende del contexto: en valor ejecuta el módulo.
 */
function importEnTipo(toks: readonly Tok[], i: number): boolean {
  const prev = toks[i - 1]?.kind;
  if (prev === SyntaxKind.AwaitKeyword) return false;
  if (prev === SyntaxKind.TypeOfKeyword) return typeofImportEnTipo(toks, i);
  if (operadorDeTipo(prev)) return true;
  if (accesoEsLlamada(toks, i + 3)) return false;
  const cadena = leerCadena(toks, i + 3);
  if (Array.isArray(cadena) && cadena.length > 0 && toks[i + 4]?.kind === SyntaxKind.DotToken) return true;
  if (prev === SyntaxKind.EqualsToken && igualDeAliasDeTipo(toks, i - 1)) return true;
  if (prev === SyntaxKind.ColonToken && colonEsAnotacion(toks, i - 1)) return true;
  if ((prev === SyntaxKind.LessThanToken || prev === SyntaxKind.CommaToken) && importEnGenerico(toks, i)) return true;
  if ((prev === SyntaxKind.BarToken || prev === SyntaxKind.AmpersandToken) && unionEnTipo(toks, i - 1)) return true;
  return false;
}

/**
 * El `import()` cae dentro de `Nombre<…>` y el `>` cierra ese genérico.
 * `salto` trae los `(` / `[` que `typeofImportEnTipo` ya cruzó: su cierre
 * (`Foo<(typeof import(…))>`) no puede abortar la búsqueda del `>`.
 */
function importEnGenerico(
  toks: readonly Tok[],
  i: number,
  salto?: { idx: number; pa: number; co: number },
): boolean {
  const desde = salto === undefined ? i - 1 : salto.idx;
  if (!menorDeNombreHaciaAtras(toks, desde)) return false;
  return cierraGenerico(toks, i + 4, salto?.pa ?? 0, salto?.co ?? 0);
}

function menorDeNombreHaciaAtras(toks: readonly Tok[], desde: number): boolean {
  let an = 0;
  let pa = 0;
  let ll = 0;
  let co = 0;
  for (let j = desde; j >= 0; j -= 1) {
    const k = toks[j]?.kind;
    if (pa === 0 && ll === 0 && co === 0 && an === 0 && k === SyntaxKind.LessThanToken) {
      const ante = toks[j - 1]?.kind;
      return ante !== undefined && esNombre(ante);
    }
    if (k === SyntaxKind.GreaterThanToken) an += 1;
    else if (k === SyntaxKind.GreaterThanGreaterThanToken) an += 2;
    else if (k === SyntaxKind.GreaterThanGreaterThanGreaterThanToken) an += 3;
    else if (k === SyntaxKind.LessThanToken) {
      if (an === 0) {
        const ante = toks[j - 1]?.kind;
        return ante !== undefined && esNombre(ante);
      }
      an -= 1;
    } else if (k === SyntaxKind.OpenParenToken) {
      pa -= 1;
      if (pa < 0) return false;
    } else if (k === SyntaxKind.CloseParenToken) pa += 1;
    else if (k === SyntaxKind.OpenBraceToken) {
      ll -= 1;
      if (ll < 0) return false;
    } else if (k === SyntaxKind.CloseBraceToken) ll += 1;
    else if (k === SyntaxKind.OpenBracketToken) {
      co -= 1;
      if (co < 0) return false;
    } else if (k === SyntaxKind.CloseBracketToken) co += 1;
    else if (pa === 0 && ll === 0 && co === 0 && an === 0 && (k === SyntaxKind.SemicolonToken || k === SyntaxKind.EqualsToken || k === SyntaxKind.EqualsGreaterThanToken)) {
      return false;
    }
  }
  return false;
}

function cierraGenerico(toks: readonly Tok[], desde: number, saltarPa = 0, saltarCo = 0): boolean {
  let an = 0;
  let pa = 0;
  let ll = 0;
  let co = 0;
  const limite = Math.min(toks.length, desde + 400);
  for (let j = desde; j < limite; j += 1) {
    const k = toks[j]?.kind;
    if (pa === 0 && ll === 0 && co === 0 && an === 0) {
      if (k === SyntaxKind.CloseParenToken && saltarPa > 0) {
        saltarPa -= 1;
        continue;
      }
      if (k === SyntaxKind.CloseBracketToken && saltarCo > 0) {
        saltarCo -= 1;
        continue;
      }
      if (
        saltarPa === 0
        && saltarCo === 0
        && (
          k === SyntaxKind.GreaterThanToken
          || k === SyntaxKind.GreaterThanGreaterThanToken
          || k === SyntaxKind.GreaterThanGreaterThanGreaterThanToken
        )
      ) return true;
      if (
        k === SyntaxKind.SemicolonToken
        || k === SyntaxKind.EqualsToken
        || k === SyntaxKind.EqualsGreaterThanToken
        || k === SyntaxKind.CloseParenToken
        || k === SyntaxKind.CloseBraceToken
        || k === SyntaxKind.CloseBracketToken
        || k === SyntaxKind.BarBarToken
        || k === SyntaxKind.AmpersandAmpersandToken
      ) return false;
    }
    if (k === SyntaxKind.LessThanToken) an += 1;
    else if (k === SyntaxKind.GreaterThanToken) an = Math.max(0, an - 1);
    else if (k === SyntaxKind.GreaterThanGreaterThanToken) an = Math.max(0, an - 2);
    else if (k === SyntaxKind.GreaterThanGreaterThanGreaterThanToken) an = Math.max(0, an - 3);
    else if (k === SyntaxKind.OpenParenToken) pa += 1;
    else if (k === SyntaxKind.CloseParenToken) {
      pa -= 1;
      if (pa < 0) return false;
    } else if (k === SyntaxKind.OpenBraceToken) ll += 1;
    else if (k === SyntaxKind.CloseBraceToken) {
      ll -= 1;
      if (ll < 0) return false;
    } else if (k === SyntaxKind.OpenBracketToken) co += 1;
    else if (k === SyntaxKind.CloseBracketToken) {
      co -= 1;
      if (co < 0) return false;
    }
  }
  return false;
}

/**
 * `Foo | import(…)` dentro de un tipo. `a | import(…)` como bitwise sigue siendo valor.
 * Un `(` o `[` envolvente (`type U = (A | typeof import(…))`) no corta la búsqueda:
 * se mira lo que hay fuera. `const k = (a | typeof import(…))` sigue en valor.
 */
function unionEnTipo(toks: readonly Tok[], op: number): boolean {
  let pa = 0;
  let ll = 0;
  let co = 0;
  let an = 0;
  for (let j = op - 1; j >= 0; j -= 1) {
    const k = toks[j]?.kind;
    if (pa === 0 && ll === 0 && co === 0 && an === 0) {
      if (
        k === SyntaxKind.TypeKeyword
        || k === SyntaxKind.ExtendsKeyword
        || k === SyntaxKind.ImplementsKeyword
        || k === SyntaxKind.AsKeyword
        || k === SyntaxKind.SatisfiesKeyword
      ) return true;
      if (k === SyntaxKind.ColonToken && colonEsAnotacion(toks, j)) return true;
      if (k === SyntaxKind.EqualsToken) return igualDeAliasDeTipo(toks, j);
      if (
        k === SyntaxKind.SemicolonToken
        || k === SyntaxKind.OpenBraceToken
        || k === SyntaxKind.EqualsGreaterThanToken
        || k === SyntaxKind.ReturnKeyword
        || k === SyntaxKind.QuestionToken
      ) return false;
    }
    if (k === SyntaxKind.CloseParenToken) pa += 1;
    else if (k === SyntaxKind.OpenParenToken) {
      pa -= 1;
      if (pa < 0) pa = 0;
    } else if (k === SyntaxKind.CloseBraceToken) ll += 1;
    else if (k === SyntaxKind.OpenBraceToken) {
      ll -= 1;
      if (ll < 0) return false;
    } else if (k === SyntaxKind.CloseBracketToken) co += 1;
    else if (k === SyntaxKind.OpenBracketToken) {
      co -= 1;
      if (co < 0) co = 0;
    } else if (k === SyntaxKind.GreaterThanToken) an += 1;
    else if (k === SyntaxKind.GreaterThanGreaterThanToken) an += 2;
    else if (k === SyntaxKind.GreaterThanGreaterThanGreaterThanToken) an += 3;
    else if (k === SyntaxKind.LessThanToken) {
      an -= 1;
      if (an < 0) return false;
    }
  }
  return false;
}

function asignacionDinamica(toks: readonly Tok[], iImport: number): { tipo: 'ns'; local: string } | { tipo: 'nombres'; nombres: string[] } | { tipo: 'expr' } {
  let j = iImport - 1;
  if (toks[j]?.kind === SyntaxKind.AwaitKeyword) j -= 1;
  if (toks[j]?.kind !== SyntaxKind.EqualsToken) return { tipo: 'expr' };
  j -= 1;
  if (toks[j]?.kind === SyntaxKind.CloseBraceToken) {
    const ini = emparejar(toks, j, SyntaxKind.OpenBraceToken, SyntaxKind.CloseBraceToken);
    if (ini === undefined) return { tipo: 'expr' };
    return { tipo: 'nombres', nombres: bindingsObjeto(toks, ini, j) };
  }
  if (toks[j] && esNombre(toks[j].kind)) return { tipo: 'ns', local: toks[j].valor };
  return { tipo: 'expr' };
}

function leerCadena(toks: readonly Tok[], i: number): string[] | 'total' {
  const cadena: string[] = [];
  let k = i;
  while (k + 1 < toks.length) {
    const n = toks[k + 1]?.kind;
    if (n === SyntaxKind.DotToken || n === SyntaxKind.QuestionDotToken) {
      const prop = toks[k + 2];
      if (!prop || !esNombre(prop.kind)) return 'total';
      cadena.push(prop.valor);
      k += 2;
      continue;
    }
    if (n === SyntaxKind.OpenBracketToken) {
      const prop = toks[k + 2];
      if (prop?.kind === SyntaxKind.StringLiteral && toks[k + 3]?.kind === SyntaxKind.CloseBracketToken) {
        cadena.push(prop.valor);
        k += 3;
        continue;
      }
      return 'total';
    }
    break;
  }
  return cadena;
}

/**
 * Conteos de `import('spec')` en el TS original y en el JS que deja esbuild.
 * `js === null` significa que la transformación falló: se usa la heurística.
 */
interface RuntimeDinamico {
  js: Map<string, number> | null;
  ts: Map<string, number>;
  toksJs: readonly Tok[] | null;
}

type VeredictoDyn = 'tipo' | 'valor' | 'mixto' | 'heuristica';

/** `import('literal')` que no es `obj.import` ni `obj?.import`. */
function specDinamico(toks: readonly Tok[], i: number): string | undefined {
  if (toks[i]?.kind !== SyntaxKind.ImportKeyword) return undefined;
  const prev = toks[i - 1]?.kind;
  if (prev === SyntaxKind.DotToken || prev === SyntaxKind.QuestionDotToken) return undefined;
  if (toks[i + 1]?.kind !== SyntaxKind.OpenParenToken) return undefined;
  if (toks[i + 2]?.kind !== SyntaxKind.StringLiteral) return undefined;
  if (toks[i + 3]?.kind !== SyntaxKind.CloseParenToken) return undefined;
  return toks[i + 2]?.valor ?? '';
}

function contarDinamicos(toks: readonly Tok[]): Map<string, number> {
  const conteo = new Map<string, number>();
  for (let i = 0; i < toks.length; i += 1) {
    const spec = specDinamico(toks, i);
    if (spec === undefined) continue;
    conteo.set(spec, (conteo.get(spec) ?? 0) + 1);
  }
  return conteo;
}

/**
 * Transforma solo si hay al menos un `import('spec')`. El resto del árbol
 * no paga esbuild. Una sintaxis rota deja `js` en null.
 */
function runtimeDinamico(texto: string, rel: string, toks: readonly Tok[]): RuntimeDinamico {
  const ts = contarDinamicos(toks);
  if (ts.size === 0) return { js: new Map(), ts, toksJs: null };
  try {
    const loader = extname(rel) === '.tsx' ? 'tsx' : 'ts';
    const codigo = transformSync(texto, { loader }).code;
    const toksJs = tokenizar(codigo).toks;
    return { js: contarDinamicos(toksJs), ts, toksJs };
  } catch {
    // Fixture parcial con sintaxis rota: la heurística sigue siendo el respaldo.
    return { js: null, ts, toksJs: null };
  }
}

function veredictoDinamico(spec: string, rt: RuntimeDinamico): VeredictoDyn {
  if (rt.js === null) return 'heuristica';
  const nJs = rt.js.get(spec) ?? 0;
  const nTs = rt.ts.get(spec) ?? 0;
  if (nJs === 0) return 'tipo';
  if (nJs === nTs) return 'valor';
  if (nJs < nTs) return 'mixto';
  // esbuild dejó más llamadas que el TS: todas las del fuente sobreviven.
  return 'valor';
}

interface DatosDinamico {
  spec: string;
  linea: number;
  cierre: number;
  cadena: string[] | 'total';
}

function datosDinamico(toks: readonly Tok[], i: number): DatosDinamico {
  const cierre = i + 3;
  return {
    spec: toks[i + 2]?.valor ?? '',
    linea: toks[i]?.linea ?? 1,
    cierre,
    cadena: leerCadena(toks, cierre),
  };
}

function anotarImportTipo(toks: readonly Tok[], i: number, ctx: Acumulado): void {
  const dato = datosDinamico(toks, i);
  ctx.clausulas.push({ linea: dato.linea, spec: dato.spec, esValor: false, esTipo: true });
  if (Array.isArray(dato.cadena) && dato.cadena.length > 0 && toks[dato.cierre + 1]?.kind === SyntaxKind.DotToken) {
    ctx.extras.push({ spec: dato.spec, nombre: dato.cadena[0] ?? '' });
  } else ctx.totales.push(dato.spec);
}

function anotarImportValor(toks: readonly Tok[], i: number, ctx: Acumulado): void {
  const dato = datosDinamico(toks, i);
  ctx.clausulas.push({ linea: dato.linea, spec: dato.spec, esValor: true, esTipo: false });
  const asignacion = asignacionDinamica(toks, i);
  if (asignacion.tipo === 'nombres') {
    if (asignacion.nombres.includes('*')) ctx.totales.push(dato.spec);
    else for (const nombre of asignacion.nombres) ctx.extras.push({ spec: dato.spec, nombre });
    return;
  }
  if (asignacion.tipo === 'ns') {
    ctx.vinculos.push({ local: asignacion.local, spec: dato.spec, importado: '*', esNs: true });
    return;
  }
  if (dato.cadena === 'total' || dato.cadena.length === 0 || accesoEsLlamada(toks, dato.cierre)) ctx.totales.push(dato.spec);
  else ctx.cadenasDyn.push({ spec: dato.spec, cadena: dato.cadena });
}

function mirarDinamico(toks: readonly Tok[], i: number, ctx: Acumulado, rt: RuntimeDinamico): void {
  const spec = specDinamico(toks, i);
  if (spec === undefined) return;
  const veredicto = veredictoDinamico(spec, rt);
  if (veredicto === 'tipo') {
    anotarImportTipo(toks, i, ctx);
    return;
  }
  if (veredicto === 'valor') {
    anotarImportValor(toks, i, ctx);
    return;
  }
  if (veredicto === 'mixto') return;
  if (importEnTipo(toks, i)) anotarImportTipo(toks, i, ctx);
  else anotarImportValor(toks, i, ctx);
}

function emitirValoresJs(toksJs: readonly Tok[], spec: string, ctx: Acumulado): void {
  for (let i = 0; i < toksJs.length; i += 1) {
    if (specDinamico(toksJs, i) !== spec) continue;
    anotarImportValor(toksJs, i, ctx);
  }
}

function lineaDeSpec(toks: readonly Tok[], spec: string): number {
  for (let i = 0; i < toks.length; i += 1) {
    if (specDinamico(toks, i) === spec) return toks[i]?.linea ?? 1;
  }
  return 1;
}

function hayClausula(ctx: Acumulado, spec: string, valor: boolean): boolean {
  for (const clausula of ctx.clausulas) {
    if (clausula.spec !== spec) continue;
    if (valor ? clausula.esValor : clausula.esTipo) return true;
  }
  return false;
}

/**
 * Mismo `'spec'` en tipo y en valor. Las llamadas que sobreviven salen del JS
 * (forma de valor exacta). Las de tipo salen de la heurística por ocurrencia.
 * Si esa heurística no vio ninguna, igual se emite la arista que falta.
 */
function cerrarMixto(toks: readonly Tok[], ctx: Acumulado, rt: RuntimeDinamico, spec: string): void {
  if (rt.toksJs) emitirValoresJs(rt.toksJs, spec, ctx);
  for (let i = 0; i < toks.length; i += 1) {
    if (specDinamico(toks, i) !== spec) continue;
    if (!importEnTipo(toks, i)) continue;
    anotarImportTipo(toks, i, ctx);
  }
  const linea = lineaDeSpec(toks, spec);
  if (!hayClausula(ctx, spec, true)) {
    ctx.clausulas.push({ linea, spec, esValor: true, esTipo: false });
    ctx.totales.push(spec);
  }
  if (!hayClausula(ctx, spec, false)) {
    ctx.clausulas.push({ linea, spec, esValor: false, esTipo: true });
    ctx.totales.push(spec);
  }
}

function reconciliarDinamicos(toks: readonly Tok[], ctx: Acumulado, rt: RuntimeDinamico): void {
  if (rt.js === null) return;
  for (const [spec, nTs] of rt.ts) {
    const nJs = rt.js.get(spec) ?? 0;
    if (nJs > 0 && nJs < nTs) cerrarMixto(toks, ctx, rt, spec);
  }
}

interface RangoNombre { desde: number; hasta: number }
interface NombreIdx { idx: number; nombre: string }
interface CuerpoFn { abre: number; cierra: number }

function clausulaDe(toks: readonly Tok[], i: number): 'import' | 'export' | 'export-from' | undefined {
  let d = 0;
  for (let j = i; j >= 0; j -= 1) {
    const k = toks[j]?.kind;
    if (k === SyntaxKind.CloseBraceToken) d += 1;
    else if (k === SyntaxKind.OpenBraceToken) {
      if (d === 0) {
        let p = j - 1;
        if (toks[p]?.kind === SyntaxKind.TypeKeyword) p -= 1;
        const ante = toks[p]?.kind;
        if (ante === SyntaxKind.ImportKeyword) return 'import';
        if (ante === SyntaxKind.ExportKeyword) {
          const fin = saltarDelimitador(toks, j, SyntaxKind.OpenBraceToken, SyntaxKind.CloseBraceToken);
          return fin !== undefined && toks[fin]?.kind === SyntaxKind.FromKeyword ? 'export-from' : 'export';
        }
        return undefined;
      }
      d -= 1;
    }
  }
  return undefined;
}

function cierresDeBloque(toks: readonly Tok[]): CuerpoFn[] {
  const bloques: CuerpoFn[] = [];
  const pila: number[] = [];
  for (let i = 0; i < toks.length; i += 1) {
    const t = toks[i];
    if (!t) continue;
    if (t.kind === SyntaxKind.OpenBraceToken && t.bloque) pila.push(i);
    else if (t.kind === SyntaxKind.CloseBraceToken && t.bloque) {
      const abre = pila.pop();
      if (abre !== undefined) bloques.push({ abre, cierra: i });
    }
  }
  return bloques;
}

function mapaCierres(bloques: readonly CuerpoFn[]): Map<number, number> {
  const mapa = new Map<number, number>();
  for (const b of bloques) mapa.set(b.abre, b.cierra);
  return mapa;
}

function rangoContenedor(cuerpos: readonly CuerpoFn[], idx: number, len: number): { desde: number; hasta: number } {
  let desde = 0;
  let hasta = len;
  for (const c of cuerpos) {
    if (c.abre < idx && idx < c.cierra && c.abre >= desde) {
      desde = c.abre;
      hasta = c.cierra + 1;
    }
  }
  return { desde, hasta };
}

function finExpresionIdx(toks: readonly Tok[], desde: number): number {
  let pa = 0;
  let ll = 0;
  let co = 0;
  let j = desde;
  while (j < toks.length) {
    const t = toks[j];
    if (!t) break;
    if (pa === 0 && ll === 0 && co === 0 && (
      t.kind === SyntaxKind.CommaToken
      || t.kind === SyntaxKind.SemicolonToken
      || t.kind === SyntaxKind.CloseParenToken
      || t.kind === SyntaxKind.CloseBraceToken
      || t.kind === SyntaxKind.CloseBracketToken
    )) return j;
    const sig = ajustarProfundidad(t.kind, pa, ll, co, 0);
    pa = sig.pa;
    ll = sig.ll;
    co = sig.co;
    j += 1;
  }
  return j;
}

function saltarHastaSeparador(toks: readonly Tok[], j: number, fin: number): number {
  let pa = 0;
  let ll = 0;
  let co = 0;
  let an = 0;
  while (j < fin) {
    const k = toks[j]?.kind;
    if (pa === 0 && ll === 0 && co === 0 && an === 0 && (
      k === SyntaxKind.CommaToken
      || k === SyntaxKind.CloseBraceToken
      || k === SyntaxKind.CloseBracketToken
      || k === SyntaxKind.CloseParenToken
    )) return j;
    const sig = ajustarProfundidad(k, pa, ll, co, an);
    pa = sig.pa;
    ll = sig.ll;
    co = sig.co;
    an = sig.an;
    j += 1;
  }
  return j;
}

function indiceCierreEn(toks: readonly Tok[], i: number, fin: number): number {
  const abre = toks[i]?.kind;
  const cierra = abre === SyntaxKind.OpenBraceToken ? SyntaxKind.CloseBraceToken : SyntaxKind.CloseBracketToken;
  if (abre !== SyntaxKind.OpenBraceToken && abre !== SyntaxKind.OpenBracketToken) return i;
  let n = 0;
  for (let j = i; j < fin; j += 1) {
    if (toks[j]?.kind === abre) n += 1;
    else if (toks[j]?.kind === cierra) {
      n -= 1;
      if (n === 0) return j;
    }
  }
  return fin;
}

function recogerNombresPatron(toks: readonly Tok[], i: number, fin: number, out: NombreIdx[]): number {
  if (i >= fin) return i;
  const t = toks[i];
  if (!t) return i + 1;
  if (t.kind === SyntaxKind.OpenBraceToken || t.kind === SyntaxKind.OpenBracketToken) {
    const cierre = indiceCierreEn(toks, i, fin);
    let j = i + 1;
    while (j < cierre) {
      const aquí = toks[j];
      if (!aquí || aquí.kind === SyntaxKind.CommaToken) {
        j += 1;
        continue;
      }
      if (aquí.kind === SyntaxKind.DotDotDotToken) {
        j = recogerNombresPatron(toks, j + 1, cierre, out);
        continue;
      }
      if (esNombre(aquí.kind) && toks[j + 1]?.kind === SyntaxKind.ColonToken) {
        j = recogerNombresPatron(toks, j + 2, cierre, out);
        if (toks[j]?.kind === SyntaxKind.EqualsToken) j = saltarHastaSeparador(toks, j + 1, cierre);
        continue;
      }
      if (esNombre(aquí.kind)) {
        out.push({ idx: j, nombre: aquí.valor });
        j += 1;
        if (toks[j]?.kind === SyntaxKind.QuestionToken) j += 1;
        if (toks[j]?.kind === SyntaxKind.EqualsToken) j = saltarHastaSeparador(toks, j + 1, cierre);
        continue;
      }
      if (aquí.kind === SyntaxKind.OpenBraceToken || aquí.kind === SyntaxKind.OpenBracketToken) {
        j = recogerNombresPatron(toks, j, cierre, out);
        continue;
      }
      j += 1;
    }
    return Math.min(fin, cierre + 1);
  }
  if (esNombre(t.kind)) {
    out.push({ idx: i, nombre: t.valor });
    return i + 1;
  }
  return i + 1;
}

function recogerParams(toks: readonly Tok[], abre: number, cierra: number, out: NombreIdx[]): void {
  let j = abre + 1;
  while (j < cierra) {
    while (j < cierra && (MOD_MIEMBRO.has(toks[j]?.kind ?? SyntaxKind.Unknown) || toks[j]?.kind === SyntaxKind.DotDotDotToken)) j += 1;
    if (j >= cierra) break;
    const antes = j;
    j = recogerNombresPatron(toks, j, cierra, out);
    if (toks[j]?.kind === SyntaxKind.QuestionToken) j += 1;
    if (toks[j]?.kind === SyntaxKind.ColonToken) j = saltarHastaSeparador(toks, j + 1, cierra);
    if (toks[j]?.kind === SyntaxKind.EqualsToken) j = saltarHastaSeparador(toks, j + 1, cierra);
    if (toks[j]?.kind === SyntaxKind.CommaToken) j += 1;
    if (j === antes) j += 1;
  }
}

function anotarRango(locales: Set<string>, rangos: Map<string, RangoNombre[]>, nombre: string, desde: number, hasta: number): void {
  if (!locales.has(nombre) || hasta <= desde) return;
  const rango = { desde, hasta };
  const lista = rangos.get(nombre);
  if (lista) lista.push(rango);
  else rangos.set(nombre, [rango]);
}

function cubierto(rangos: Map<string, RangoNombre[]>, nombre: string, idx: number): boolean {
  const lista = rangos.get(nombre);
  if (!lista) return false;
  for (const r of lista) if (idx >= r.desde && idx < r.hasta) return true;
  return false;
}

function esFuncionDeclaracion(toks: readonly Tok[], i: number): boolean {
  let p = i - 1;
  if (toks[p]?.kind === SyntaxKind.AsyncKeyword) p -= 1;
  const k = toks[p]?.kind;
  if (k === SyntaxKind.DefaultKeyword) return false;
  return k === undefined
    || k === SyntaxKind.SemicolonToken
    || k === SyntaxKind.OpenBraceToken
    || k === SyntaxKind.CloseBraceToken
    || k === SyntaxKind.ExportKeyword
    || k === SyntaxKind.ElseKeyword;
}

function indiceForDeDeclaracion(toks: readonly Tok[], decl: number): number | undefined {
  let j = decl - 1;
  if (toks[j]?.kind !== SyntaxKind.OpenParenToken) return undefined;
  j -= 1;
  if (toks[j]?.kind === SyntaxKind.AwaitKeyword) j -= 1;
  return toks[j]?.kind === SyntaxKind.ForKeyword ? j : undefined;
}

function finSentencia(toks: readonly Tok[], desde: number, cierres: Map<number, number>): number {
  let pa = 0;
  let ll = 0;
  let co = 0;
  let j = desde;
  while (j < toks.length) {
    const t = toks[j];
    if (!t) break;
    if (pa === 0 && ll === 0 && co === 0 && t.kind === SyntaxKind.SemicolonToken) return j + 1;
    if (pa === 0 && ll === 0 && co === 0 && t.kind === SyntaxKind.OpenBraceToken && t.bloque) {
      const cierra = cierres.get(j);
      return cierra === undefined ? toks.length : cierra + 1;
    }
    const sig = ajustarProfundidad(t.kind, pa, ll, co, 0);
    pa = sig.pa;
    ll = sig.ll;
    co = sig.co;
    j += 1;
  }
  return j;
}

function finDeFor(toks: readonly Tok[], forIdx: number, cierres: Map<number, number>): number {
  let j = forIdx + 1;
  if (toks[j]?.kind === SyntaxKind.AwaitKeyword) j += 1;
  if (toks[j]?.kind !== SyntaxKind.OpenParenToken) return forIdx + 1;
  const tras = saltarDelimitador(toks, j, SyntaxKind.OpenParenToken, SyntaxKind.CloseParenToken);
  if (tras === undefined) return toks.length;
  const sig = toks[tras];
  if (sig?.kind === SyntaxKind.OpenBraceToken && sig.bloque) {
    const cierra = cierres.get(tras);
    return cierra === undefined ? toks.length : cierra + 1;
  }
  return finSentencia(toks, tras, cierres);
}

function sombrasDeFlechas(toks: readonly Tok[], cierres: Map<number, number>, locales: Set<string>, rangos: Map<string, RangoNombre[]>, cuerposFn: CuerpoFn[]): void {
  for (let i = 0; i < toks.length; i += 1) {
    if (toks[i]?.kind !== SyntaxKind.EqualsGreaterThanToken) continue;
    const nombres: NombreIdx[] = [];
    let j = i - 1;
    if (toks[j]?.kind !== SyntaxKind.CloseParenToken) {
      const paren = indiceParenAntesTipoRetorno(toks, j);
      if (paren !== undefined) j = paren;
    }
    if (toks[j]?.kind === SyntaxKind.CloseParenToken) {
      const abre = emparejar(toks, j, SyntaxKind.OpenParenToken, SyntaxKind.CloseParenToken);
      if (abre === undefined) continue;
      recogerParams(toks, abre, j, nombres);
    } else if (
      toks[j] && esNombre(toks[j].kind)
      && toks[j - 1]?.kind !== SyntaxKind.DotToken
      && toks[j - 1]?.kind !== SyntaxKind.QuestionDotToken
    ) {
      nombres.push({ idx: j, nombre: toks[j].valor });
    } else continue;
    const cuerpo = i + 1;
    const sig = toks[cuerpo];
    let hasta = toks.length;
    if (sig?.kind === SyntaxKind.OpenBraceToken && sig.bloque) {
      const cierra = cierres.get(cuerpo);
      if (cierra === undefined) continue;
      hasta = cierra + 1;
      cuerposFn.push({ abre: cuerpo, cierra });
    } else hasta = finExpresionIdx(toks, cuerpo);
    for (const n of nombres) anotarRango(locales, rangos, n.nombre, n.idx, hasta);
  }
}

function sombrasDeFunciones(toks: readonly Tok[], bloques: readonly CuerpoFn[], cierres: Map<number, number>, locales: Set<string>, rangos: Map<string, RangoNombre[]>, cuerposFn: CuerpoFn[]): void {
  for (let i = 0; i < toks.length; i += 1) {
    if (toks[i]?.kind !== SyntaxKind.FunctionKeyword) continue;
    let k = i + 1;
    if (toks[k]?.kind === SyntaxKind.AsteriskToken) k += 1;
    let nombreIdx = -1;
    let nombre = '';
    if (toks[k] && esNombre(toks[k].kind) && toks[k]?.kind !== SyntaxKind.OpenParenToken) {
      nombreIdx = k;
      nombre = toks[k]?.valor ?? '';
      k += 1;
    }
    if (toks[k]?.kind === SyntaxKind.LessThanToken) {
      const despues = saltarAngulos(toks, k);
      if (despues === undefined) continue;
      k = despues;
    }
    if (toks[k]?.kind !== SyntaxKind.OpenParenToken) continue;
    const tras = saltarDelimitador(toks, k, SyntaxKind.OpenParenToken, SyntaxKind.CloseParenToken);
    if (tras === undefined) continue;
    const nombres: NombreIdx[] = [];
    recogerParams(toks, k, tras - 1, nombres);
    const cuerpo = indiceCuerpoTrasParams(toks, tras);
    if (cuerpo === undefined) continue;
    const cierra = cierres.get(cuerpo);
    if (cierra === undefined) continue;
    const hasta = cierra + 1;
    cuerposFn.push({ abre: cuerpo, cierra });
    for (const n of nombres) anotarRango(locales, rangos, n.nombre, n.idx, hasta);
    if (nombreIdx >= 0) {
      anotarRango(locales, rangos, nombre, nombreIdx, hasta);
      if (esFuncionDeclaracion(toks, i)) {
        const blq = rangoContenedor(bloques, i, toks.length);
        anotarRango(locales, rangos, nombre, blq.desde, blq.hasta);
      }
    }
  }
}

function saltarUnDecorador(toks: readonly Tok[], i: number): number {
  let j = i + 1;
  if (toks[j] && esNombre(toks[j].kind)) {
    j += 1;
    while (toks[j]?.kind === SyntaxKind.DotToken && toks[j + 1] && esNombre(toks[j + 1].kind)) j += 2;
  }
  if (toks[j]?.kind === SyntaxKind.LessThanToken) {
    const despues = saltarAngulos(toks, j);
    if (despues !== undefined) j = despues;
  }
  if (toks[j]?.kind === SyntaxKind.OpenParenToken) {
    const tras = saltarDelimitador(toks, j, SyntaxKind.OpenParenToken, SyntaxKind.CloseParenToken);
    if (tras !== undefined) j = tras;
  }
  return j;
}

function anotarParamsDeCuerpo(toks: readonly Tok[], nombreIdx: number, cierra: number, locales: Set<string>, rangos: Map<string, RangoNombre[]>): void {
  let j = nombreIdx + 1;
  if (toks[j]?.kind === SyntaxKind.QuestionToken) j += 1;
  if (toks[j]?.kind === SyntaxKind.LessThanToken) {
    const despues = saltarAngulos(toks, j);
    if (despues === undefined) return;
    j = despues;
  }
  if (toks[j]?.kind !== SyntaxKind.OpenParenToken) return;
  const tras = saltarDelimitador(toks, j, SyntaxKind.OpenParenToken, SyntaxKind.CloseParenToken);
  if (tras === undefined) return;
  const nombres: NombreIdx[] = [];
  recogerParams(toks, j, tras - 1, nombres);
  const hasta = cierra + 1;
  for (const n of nombres) anotarRango(locales, rangos, n.nombre, n.idx, hasta);
}

function sombrasDeMetodos(toks: readonly Tok[], cierres: Map<number, number>, locales: Set<string>, rangos: Map<string, RangoNombre[]>, cuerposFn: CuerpoFn[]): void {
  const pila: { tipo: 'clase' | 'objeto' | 'otro' }[] = [];
  let pa = 0;
  let co = 0;
  let miembro = false;
  for (let i = 0; i < toks.length; i += 1) {
    const t = toks[i];
    if (!t) continue;
    if (t.kind === SyntaxKind.OpenBraceToken) {
      if (t.cuerpoClase) {
        pila.push({ tipo: 'clase' });
        miembro = true;
      } else if (!t.bloque) {
        pila.push({ tipo: 'objeto' });
        miembro = true;
      } else {
        pila.push({ tipo: 'otro' });
        miembro = false;
      }
      continue;
    }
    if (t.kind === SyntaxKind.CloseBraceToken) {
      pila.pop();
      const cima = pila[pila.length - 1];
      miembro = cima?.tipo === 'clase' || cima?.tipo === 'objeto';
      continue;
    }
    if (t.kind === SyntaxKind.OpenParenToken) {
      pa += 1;
      continue;
    }
    if (t.kind === SyntaxKind.CloseParenToken) {
      pa = Math.max(0, pa - 1);
      continue;
    }
    if (t.kind === SyntaxKind.OpenBracketToken) {
      co += 1;
      continue;
    }
    if (t.kind === SyntaxKind.CloseBracketToken) {
      co = Math.max(0, co - 1);
      continue;
    }
    const cima = pila[pila.length - 1];
    if (!cima || cima.tipo === 'otro' || pa !== 0 || co !== 0) continue;
    if (t.kind === SyntaxKind.CommaToken && cima.tipo === 'objeto') {
      miembro = true;
      continue;
    }
    if (t.kind === SyntaxKind.SemicolonToken && cima.tipo === 'clase') {
      miembro = true;
      continue;
    }
    if (!miembro) continue;
    if (t.kind === SyntaxKind.AtToken) {
      i = saltarUnDecorador(toks, i) - 1;
      continue;
    }
    if ((t.kind === SyntaxKind.GetKeyword || t.kind === SyntaxKind.SetKeyword) && toks[i + 1] && esNombre(toks[i + 1].kind) && toks[i + 1]?.kind !== SyntaxKind.OpenParenToken) {
      continue;
    }
    if (MOD_MIEMBRO.has(t.kind) || t.kind === SyntaxKind.AsteriskToken) continue;
    if (esNombre(t.kind) || t.kind === SyntaxKind.StringLiteral || t.kind === SyntaxKind.PrivateIdentifier) {
      const cuerpo = indiceCuerpoDesdeNombre(toks, i);
      const cierra = cuerpo === undefined ? undefined : cierres.get(cuerpo);
      if (cuerpo !== undefined && cierra !== undefined && toks[cuerpo]?.bloque) {
        cuerposFn.push({ abre: cuerpo, cierra });
        anotarParamsDeCuerpo(toks, i, cierra, locales, rangos);
      }
      miembro = false;
      continue;
    }
    miembro = false;
  }
}

function sombrasDeCatch(toks: readonly Tok[], cierres: Map<number, number>, locales: Set<string>, rangos: Map<string, RangoNombre[]>): void {
  for (let i = 0; i < toks.length; i += 1) {
    if (toks[i]?.kind !== SyntaxKind.CatchKeyword || toks[i + 1]?.kind !== SyntaxKind.OpenParenToken) continue;
    const abre = i + 1;
    const tras = saltarDelimitador(toks, abre, SyntaxKind.OpenParenToken, SyntaxKind.CloseParenToken);
    if (tras === undefined) continue;
    const nombres: NombreIdx[] = [];
    recogerNombresPatron(toks, abre + 1, tras - 1, nombres);
    if (toks[tras]?.kind !== SyntaxKind.OpenBraceToken || !toks[tras]?.bloque) continue;
    const cierra = cierres.get(tras);
    if (cierra === undefined) continue;
    for (const n of nombres) anotarRango(locales, rangos, n.nombre, n.idx, cierra + 1);
  }
}

function sombrasDeDeclaraciones(toks: readonly Tok[], bloques: readonly CuerpoFn[], cierres: Map<number, number>, cuerposFn: readonly CuerpoFn[], locales: Set<string>, rangos: Map<string, RangoNombre[]>): void {
  for (let i = 0; i < toks.length; i += 1) {
    const k = toks[i]?.kind;
    if (k !== SyntaxKind.ConstKeyword && k !== SyntaxKind.LetKeyword && k !== SyntaxKind.VarKeyword) continue;
    if (toks[i - 1]?.kind === SyntaxKind.AsKeyword) continue;
    const esVar = k === SyntaxKind.VarKeyword;
    const nombres: NombreIdx[] = [];
    let j = i + 1;
    while (j < toks.length) {
      const antes = j;
      j = recogerNombresPatron(toks, j, toks.length, nombres);
      if (toks[j]?.kind === SyntaxKind.ColonToken) j = saltarTipo(toks, j + 1);
      if (toks[j]?.kind === SyntaxKind.EqualsToken) j = saltarExpr(toks, j + 1);
      if (toks[j]?.kind === SyntaxKind.CommaToken) {
        j += 1;
        continue;
      }
      if (j === antes) j += 1;
      break;
    }
    const forIdx = esVar ? undefined : indiceForDeDeclaracion(toks, i);
    let desde = i;
    let hasta = toks.length;
    if (forIdx !== undefined) {
      hasta = finDeFor(toks, forIdx, cierres);
      desde = nombres.reduce((min, n) => Math.min(min, n.idx), i);
    } else if (esVar) {
      const fn = rangoContenedor(cuerposFn, i, toks.length);
      desde = fn.desde;
      hasta = fn.hasta;
    } else {
      const blq = rangoContenedor(bloques, i, toks.length);
      desde = blq.desde;
      hasta = blq.hasta;
    }
    for (const n of nombres) anotarRango(locales, rangos, n.nombre, desde, hasta);
  }
}

function esBordeDeSentencia(tok: Tok | undefined): boolean {
  if (!tok) return true;
  if (tok.kind === SyntaxKind.ColonToken) return tok.bloque;
  return tok.kind === SyntaxKind.SemicolonToken
    || tok.kind === SyntaxKind.OpenBraceToken
    || tok.kind === SyntaxKind.CloseBraceToken
    || tok.kind === SyntaxKind.ElseKeyword;
}

function esModificadorDeClaseOEnum(kind: SyntaxKind | undefined): boolean {
  return kind === SyntaxKind.ExportKeyword
    || kind === SyntaxKind.DefaultKeyword
    || kind === SyntaxKind.AbstractKeyword
    || kind === SyntaxKind.DeclareKeyword
    || kind === SyntaxKind.ConstKeyword;
}

/**
 * El token anterior obliga a que `class` / `enum` sigan siendo expresión
 * (`const x =\nclass`, `return class`, `foo(\nclass`). No inserta ASI.
 */
const FUERZA_EXPRESION = new Set<SyntaxKind>([
  SyntaxKind.EqualsToken,
  SyntaxKind.OpenParenToken,
  SyntaxKind.OpenBracketToken,
  SyntaxKind.CommaToken,
  SyntaxKind.ColonToken,
  SyntaxKind.QuestionToken,
  SyntaxKind.EqualsGreaterThanToken,
  SyntaxKind.ReturnKeyword,
  SyntaxKind.ThrowKeyword,
  SyntaxKind.YieldKeyword,
  SyntaxKind.AwaitKeyword,
  SyntaxKind.PlusToken,
  SyntaxKind.MinusToken,
  SyntaxKind.AsteriskToken,
  SyntaxKind.SlashToken,
  SyntaxKind.PercentToken,
  SyntaxKind.AsteriskAsteriskToken,
  SyntaxKind.AmpersandAmpersandToken,
  SyntaxKind.BarBarToken,
  SyntaxKind.QuestionQuestionToken,
  SyntaxKind.AmpersandToken,
  SyntaxKind.BarToken,
  SyntaxKind.CaretToken,
  SyntaxKind.LessThanLessThanToken,
  SyntaxKind.GreaterThanGreaterThanToken,
  SyntaxKind.GreaterThanGreaterThanGreaterThanToken,
  SyntaxKind.EqualsEqualsToken,
  SyntaxKind.ExclamationEqualsToken,
  SyntaxKind.EqualsEqualsEqualsToken,
  SyntaxKind.ExclamationEqualsEqualsToken,
  SyntaxKind.LessThanToken,
  SyntaxKind.LessThanEqualsToken,
  SyntaxKind.GreaterThanToken,
  SyntaxKind.GreaterThanEqualsToken,
  SyntaxKind.PlusEqualsToken,
  SyntaxKind.MinusEqualsToken,
  SyntaxKind.AsteriskEqualsToken,
  SyntaxKind.SlashEqualsToken,
  SyntaxKind.PercentEqualsToken,
  SyntaxKind.AsteriskAsteriskEqualsToken,
  SyntaxKind.AmpersandEqualsToken,
  SyntaxKind.BarEqualsToken,
  SyntaxKind.CaretEqualsToken,
  SyntaxKind.LessThanLessThanEqualsToken,
  SyntaxKind.GreaterThanGreaterThanEqualsToken,
  SyntaxKind.GreaterThanGreaterThanGreaterThanEqualsToken,
  SyntaxKind.AmpersandAmpersandEqualsToken,
  SyntaxKind.BarBarEqualsToken,
  SyntaxKind.QuestionQuestionEqualsToken,
  SyntaxKind.InKeyword,
  SyntaxKind.InstanceOfKeyword,
  SyntaxKind.TypeOfKeyword,
  SyntaxKind.VoidKeyword,
  SyntaxKind.DeleteKeyword,
  SyntaxKind.NewKeyword,
  SyntaxKind.ExtendsKeyword,
  SyntaxKind.ImplementsKeyword,
  SyntaxKind.AsKeyword,
  SyntaxKind.SatisfiesKeyword,
  SyntaxKind.ExclamationToken,
  SyntaxKind.TildeToken,
  SyntaxKind.DotDotDotToken,
]);

function esPunto(kind: SyntaxKind | undefined): boolean {
  return kind === SyntaxKind.DotToken || kind === SyntaxKind.QuestionDotToken;
}

/**
 * ASI: `void 0\nclass Foo` (también `abstract class`, `const enum`, `export`,
 * `declare`) empieza declaración si el token previo cambió de línea y no
 * arrastra una expresión. `const x =\nclass` sigue siendo expresión.
 */
function nuevaLineaPermiteClaseOEnum(toks: readonly Tok[], i: number, p: number): boolean {
  const anterior = toks[p];
  const inicio = toks[p + 1];
  if (!anterior || !inicio) return false;
  if (anterior.linea >= inicio.linea) return false;
  if (esPunto(toks[i - 1]?.kind) || esPunto(anterior.kind)) return false;
  return !FUERZA_EXPRESION.has(anterior.kind);
}

/**
 * Nombre de un `class` / `enum` de declaración (`abstract class`, `const enum`).
 * Un acceso `.class` / `.enum` o una expresión `= class` no sombrean el bloque.
 * Un salto de línea hace de borde (ASI) cuando el token previo no exige expresión.
 */
function indiceNombreClaseOEnum(toks: readonly Tok[], i: number): number | undefined {
  const k = toks[i]?.kind;
  if (k !== SyntaxKind.ClassKeyword && k !== SyntaxKind.EnumKeyword) return undefined;
  if (esPunto(toks[i - 1]?.kind)) return undefined;
  let p = i - 1;
  while (esModificadorDeClaseOEnum(toks[p]?.kind)) p -= 1;
  if (!esBordeDeSentencia(toks[p]) && !nuevaLineaPermiteClaseOEnum(toks, i, p)) return undefined;
  const nom = i + 1;
  if (!toks[nom] || !esNombre(toks[nom].kind)) return undefined;
  return nom;
}

function sombrasDeClasesYEnums(toks: readonly Tok[], bloques: readonly CuerpoFn[], locales: Set<string>, rangos: Map<string, RangoNombre[]>): void {
  for (let i = 0; i < toks.length; i += 1) {
    const nom = indiceNombreClaseOEnum(toks, i);
    if (nom === undefined) continue;
    const blq = rangoContenedor(bloques, i, toks.length);
    anotarRango(locales, rangos, toks[nom]?.valor ?? '', blq.desde, blq.hasta);
  }
}

function rangosDeSombra(toks: readonly Tok[], locales: Set<string>): Map<string, RangoNombre[]> {
  const bloques = cierresDeBloque(toks);
  const cierres = mapaCierres(bloques);
  const rangos = new Map<string, RangoNombre[]>();
  const cuerposFn: CuerpoFn[] = [];
  sombrasDeFlechas(toks, cierres, locales, rangos, cuerposFn);
  sombrasDeFunciones(toks, bloques, cierres, locales, rangos, cuerposFn);
  sombrasDeMetodos(toks, cierres, locales, rangos, cuerposFn);
  sombrasDeCatch(toks, cierres, locales, rangos);
  sombrasDeDeclaraciones(toks, bloques, cierres, cuerposFn, locales, rangos);
  sombrasDeClasesYEnums(toks, bloques, locales, rangos);
  return rangos;
}

function registrarUsos(toks: readonly Tok[], locales: Set<string>, usos: Map<string, UsoLocal>): void {
  const rangos = rangosDeSombra(toks, locales);
  for (let i = 0; i < toks.length; i += 1) {
    const t = toks[i];
    if (!t || !esNombre(t.kind) || !locales.has(t.valor)) continue;
    const prev = toks[i - 1]?.kind;
    const next = toks[i + 1]?.kind;
    if (prev === SyntaxKind.DotToken || prev === SyntaxKind.QuestionDotToken) continue;
    if (prev === SyntaxKind.ImportKeyword && (next === SyntaxKind.FromKeyword || next === SyntaxKind.CommaToken || next === SyntaxKind.EqualsToken)) continue;
    if (prev === SyntaxKind.TypeKeyword && next === SyntaxKind.EqualsToken) continue;
    const clausula = clausulaDe(toks, i);
    if (clausula === 'import' || clausula === 'export-from') continue;
    if (prev === SyntaxKind.AsKeyword && clausula === 'export') continue;
    if (cubierto(rangos, t.valor, i)) continue;
    let uso = usos.get(t.valor);
    if (!uso) {
      uso = { total: false, cadenas: [] };
      usos.set(t.valor, uso);
    }
    const cadena = leerCadena(toks, i);
    if (cadena === 'total' || cadena.length === 0) uso.total = true;
    else uso.cadenas.push(cadena);
  }
}

function analizarSintaxis(toks: readonly Tok[], conApi: boolean, rt: RuntimeDinamico): Acumulado {
  const ctx = crearAcumulado(conApi);
  let ll = 0;
  let pa = 0;
  let co = 0;
  for (let i = 0; i < toks.length; i += 1) {
    const t = toks[i];
    if (!t) continue;
    const tope = ll === 0 && pa === 0 && co === 0;
    const prev = toks[i - 1]?.kind;
    if (t.kind === SyntaxKind.ImportKeyword && prev !== SyntaxKind.DotToken && prev !== SyntaxKind.QuestionDotToken) {
      if (toks[i + 1]?.kind === SyntaxKind.OpenParenToken) mirarDinamico(toks, i, ctx, rt);
      else if (tope) mirarImport(toks, i, ctx);
    } else if (tope && t.kind === SyntaxKind.ExportKeyword && prev !== SyntaxKind.DotToken && prev !== SyntaxKind.QuestionDotToken) {
      mirarExport(toks, i, ctx);
    }
    if (t.kind === SyntaxKind.OpenBraceToken) ll += 1;
    else if (t.kind === SyntaxKind.CloseBraceToken) ll -= 1;
    else if (t.kind === SyntaxKind.OpenParenToken) pa += 1;
    else if (t.kind === SyntaxKind.CloseParenToken) pa -= 1;
    else if (t.kind === SyntaxKind.OpenBracketToken) co += 1;
    else if (t.kind === SyntaxKind.CloseBracketToken) co -= 1;
  }
  for (const propio of ctx.propios.values()) {
    if (propio.clase !== 'alias' || !propio.local) continue;
    const clase = ctx.localesDecl.get(propio.local);
    if (clase && clase !== 'alias') propio.clase = clase;
  }
  reconciliarDinamicos(toks, ctx, rt);
  return ctx;
}

function indiceCuerpoTrasParams(toks: readonly Tok[], j: number): number | undefined {
  let pa = 0;
  let ll = 0;
  let co = 0;
  let an = 0;
  const limite = Math.min(toks.length, j + 5000);
  while (j < limite) {
    const t = toks[j];
    if (!t) return undefined;
    if (pa === 0 && ll === 0 && co === 0 && an === 0) {
      if (CORTE_DECL.has(t.kind)) return undefined;
      if (t.kind === SyntaxKind.OpenBraceToken && t.bloque) return j;
      if (t.kind === SyntaxKind.SemicolonToken || t.kind === SyntaxKind.EqualsToken || t.kind === SyntaxKind.CommaToken || t.kind === SyntaxKind.EqualsGreaterThanToken) {
        return undefined;
      }
    }
    const sig = ajustarProfundidad(t.kind, pa, ll, co, an);
    pa = sig.pa;
    ll = sig.ll;
    co = sig.co;
    an = sig.an;
    j += 1;
  }
  return undefined;
}

function indiceCuerpoDesdeNombre(toks: readonly Tok[], i: number): number | undefined {
  let j = i + 1;
  if (toks[j]?.kind === SyntaxKind.QuestionToken) j += 1;
  if (toks[j]?.kind === SyntaxKind.LessThanToken) {
    const despues = saltarAngulos(toks, j);
    if (despues === undefined) return undefined;
    j = despues;
  }
  if (toks[j]?.kind !== SyntaxKind.OpenParenToken) return undefined;
  const tras = saltarDelimitador(toks, j, SyntaxKind.OpenParenToken, SyntaxKind.CloseParenToken);
  if (tras === undefined) return undefined;
  return indiceCuerpoTrasParams(toks, tras);
}

function finExpresion(toks: readonly Tok[], i: number): number {
  let pa = 0;
  let ll = 0;
  let co = 0;
  let j = i + 1;
  let fin = toks[i]?.linea ?? 1;
  while (j < toks.length) {
    const t = toks[j];
    if (!t) break;
    // `<` en una expresión puede ser menor-que, no un genérico: no se cuenta `an`.
    if (pa === 0 && ll === 0 && co === 0 && (t.kind === SyntaxKind.CommaToken || t.kind === SyntaxKind.SemicolonToken || t.kind === SyntaxKind.CloseParenToken || t.kind === SyntaxKind.CloseBraceToken || t.kind === SyntaxKind.CloseBracketToken)) {
      return toks[j - 1]?.linea ?? fin;
    }
    const sig = ajustarProfundidad(t.kind, pa, ll, co, 0);
    pa = sig.pa;
    ll = sig.ll;
    co = sig.co;
    fin = t.linea;
    j += 1;
  }
  return fin;
}

/**
 * Si entre `)` y `=>` hay un tipo de retorno (`: number`, `: Promise<T>`, …),
 * devuelve el índice del `)` de los parámetros. Si no, `undefined`.
 */
function indiceParenAntesTipoRetorno(toks: readonly Tok[], desde: number): number | undefined {
  let pa = 0;
  let ll = 0;
  let co = 0;
  let an = 0;
  for (let j = desde; j >= 0; j -= 1) {
    const k = toks[j]?.kind;
    if (k === undefined) return undefined;
    if (pa === 0 && ll === 0 && co === 0 && an === 0) {
      if (k === SyntaxKind.ColonToken && toks[j - 1]?.kind === SyntaxKind.CloseParenToken) return j - 1;
      if (
        k === SyntaxKind.EqualsToken
        || k === SyntaxKind.CommaToken
        || k === SyntaxKind.SemicolonToken
        || k === SyntaxKind.EqualsGreaterThanToken
        || k === SyntaxKind.OpenBraceToken
      ) {
        return undefined;
      }
    }
    if (k === SyntaxKind.CloseParenToken) pa += 1;
    else if (k === SyntaxKind.OpenParenToken) pa -= 1;
    else if (k === SyntaxKind.CloseBraceToken) ll += 1;
    else if (k === SyntaxKind.OpenBraceToken) ll -= 1;
    else if (k === SyntaxKind.CloseBracketToken) co += 1;
    else if (k === SyntaxKind.OpenBracketToken) co -= 1;
    else if (k === SyntaxKind.GreaterThanToken) an += 1;
    else if (k === SyntaxKind.GreaterThanGreaterThanToken) an += 2;
    else if (k === SyntaxKind.GreaterThanGreaterThanGreaterThanToken) an += 3;
    else if (k === SyntaxKind.LessThanToken) an -= 1;
    if (pa < 0 || ll < 0 || co < 0 || an < 0) return undefined;
  }
  return undefined;
}

function nombreFlecha(toks: readonly Tok[], idx: number): { nombre: string; linea: number } {
  let j = idx - 1;
  if (toks[j]?.kind !== SyntaxKind.CloseParenToken) {
    const paren = indiceParenAntesTipoRetorno(toks, j);
    if (paren !== undefined) j = paren;
  }
  if (toks[j]?.kind === SyntaxKind.CloseParenToken) {
    const abre = emparejar(toks, j, SyntaxKind.OpenParenToken, SyntaxKind.CloseParenToken);
    j = abre === undefined ? j - 1 : abre - 1;
    if (toks[j]?.kind === SyntaxKind.AsyncKeyword) j -= 1;
  } else if (toks[j] && esNombre(toks[j].kind)) {
    j -= 1;
    if (toks[j]?.kind === SyntaxKind.AsyncKeyword) j -= 1;
  }
  const sep = toks[j];
  if (sep && (sep.kind === SyntaxKind.EqualsToken || sep.kind === SyntaxKind.ColonToken)) {
    const nom = toks[j - 1];
    if (nom && esNombre(nom.kind)) return { nombre: nom.valor, linea: nom.linea };
  }
  return { nombre: '(anonima)', linea: toks[idx]?.linea ?? 1 };
}

function esLimiteElemento(kind: SyntaxKind | undefined): boolean {
  return kind === SyntaxKind.OpenBraceToken || kind === SyntaxKind.SemicolonToken || kind === SyntaxKind.CommaToken || kind === SyntaxKind.CloseBraceToken;
}

interface MetaCuerpo {
  nombre: string;
  linea: number;
}

function registrarCuerpos(toks: readonly Tok[]): { cuerpos: Map<number, MetaCuerpo>; sueltas: FuncionCompleja[] } {
  const cuerpos = new Map<number, MetaCuerpo>();
  const sueltas: FuncionCompleja[] = [];
  const llaves: { clase: boolean; objeto: boolean }[] = [];
  let pa = 0;
  let co = 0;
  const anotar = (idx: number | undefined, nombre: string, linea: number): void => {
    if (idx === undefined || cuerpos.has(idx)) return;
    cuerpos.set(idx, { nombre, linea });
  };
  for (let i = 0; i < toks.length; i += 1) {
    const t = toks[i];
    if (!t) continue;
    if (t.kind === SyntaxKind.FunctionKeyword && pa >= 0) {
      let k = i + 1;
      if (toks[k]?.kind === SyntaxKind.AsteriskToken) k += 1;
      let nombre = '(anonima)';
      let linea = t.linea;
      if (toks[k] && esNombre(toks[k].kind)) {
        nombre = toks[k].valor;
        linea = toks[k].linea;
        k += 1;
      } else {
        const izq = nombreFlecha(toks, i);
        if (izq.nombre !== '(anonima)') {
          nombre = izq.nombre;
          linea = izq.linea;
        }
      }
      if (toks[k]?.kind === SyntaxKind.LessThanToken) {
        const despues = saltarAngulos(toks, k);
        if (despues !== undefined) k = despues;
      }
      if (toks[k]?.kind === SyntaxKind.OpenParenToken) {
        const tras = saltarDelimitador(toks, k, SyntaxKind.OpenParenToken, SyntaxKind.CloseParenToken);
        if (tras !== undefined) anotar(indiceCuerpoTrasParams(toks, tras), nombre, linea);
      }
    }
    if (t.kind === SyntaxKind.EqualsGreaterThanToken) {
      const meta = nombreFlecha(toks, i);
      const sig = toks[i + 1];
      if (sig?.kind === SyntaxKind.OpenBraceToken && sig.bloque) anotar(i + 1, meta.nombre, meta.linea);
      else {
        const fin = finExpresion(toks, i);
        const lineas = Math.max(1, fin - meta.linea + 1);
        // Un `=>` sin nombre y de una sola línea es un callback o un tipo, no un hotspot.
        // Uno más largo sigue contando: es la señal de un cuerpo que no cerró.
        if (!(meta.nombre === '(anonima)' && lineas === 1)) {
          sueltas.push({
            archivo: '',
            nombre: meta.nombre,
            linea: meta.linea,
            lineas,
            anidacionMaxima: 0,
          });
        }
      }
    }
    const cima = llaves[llaves.length - 1];
    if (pa === 0 && co === 0 && cima && (cima.clase || cima.objeto) && esLimiteElemento(toks[i - 1]?.kind)) {
      let j = i;
      while (toks[j]?.kind === SyntaxKind.AtToken) {
        j += 1;
        if (toks[j] && esNombre(toks[j].kind)) j += 1;
        if (toks[j]?.kind === SyntaxKind.OpenParenToken) {
          const tras = saltarDelimitador(toks, j, SyntaxKind.OpenParenToken, SyntaxKind.CloseParenToken);
          if (tras === undefined) break;
          j = tras;
        }
      }
      if (toks[j]?.kind === SyntaxKind.AsteriskToken) j += 1;
      while (toks[j] && MOD_MIEMBRO.has(toks[j].kind)) j += 1;
      if (toks[j]?.kind === SyntaxKind.AsteriskToken) j += 1;
      let idxNombre = j;
      let nombre = '';
      const kind = toks[j]?.kind;
      if ((kind === SyntaxKind.GetKeyword || kind === SyntaxKind.SetKeyword) && toks[j + 1] && esNombre(toks[j + 1].kind) && toks[j + 1]?.kind !== SyntaxKind.OpenParenToken) {
        idxNombre = j + 1;
        nombre = toks[idxNombre]?.valor ?? '';
      } else if (kind === SyntaxKind.ConstructorKeyword) {
        nombre = 'constructor';
      } else if (kind === SyntaxKind.OpenBracketToken) {
        nombre = '(computado)';
        const tras = saltarDelimitador(toks, j, SyntaxKind.OpenBracketToken, SyntaxKind.CloseBracketToken);
        if (tras !== undefined) {
          const cuerpo = indiceCuerpoTrasParams(toks, tras);
          anotar(cuerpo, nombre, toks[j]?.linea ?? t.linea);
        }
        idxNombre = -1;
      } else if (kind !== undefined && (kind === SyntaxKind.PrivateIdentifier || kind === SyntaxKind.StringLiteral || esNombre(kind))) {
        nombre = toks[j]?.valor ?? '';
      } else idxNombre = -1;
      if (idxNombre >= 0 && nombre.length > 0 && kind !== SyntaxKind.FunctionKeyword) {
        anotar(indiceCuerpoDesdeNombre(toks, idxNombre), nombre, toks[idxNombre]?.linea ?? t.linea);
      }
    }
    if (t.kind === SyntaxKind.OpenBraceToken) llaves.push({ clase: t.cuerpoClase, objeto: !t.bloque && !t.cuerpoClase });
    else if (t.kind === SyntaxKind.CloseBraceToken) llaves.pop();
    else if (t.kind === SyntaxKind.OpenParenToken) pa += 1;
    else if (t.kind === SyntaxKind.CloseParenToken) pa -= 1;
    else if (t.kind === SyntaxKind.OpenBracketToken) co += 1;
    else if (t.kind === SyntaxKind.CloseBracketToken) co -= 1;
  }
  return { cuerpos, sueltas };
}

function medirFunciones(toks: readonly Tok[], rel: string, cuerpos: Map<number, MetaCuerpo>, sueltas: FuncionCompleja[]): FuncionCompleja[] {
  interface Abierta { nombre: string; linea: number; nivel: number; max: number }
  const abiertas: Abierta[] = [];
  const funcs: FuncionCompleja[] = [];
  let blockDepth = 0;
  for (let i = 0; i < toks.length; i += 1) {
    const t = toks[i];
    if (!t) continue;
    if (t.kind === SyntaxKind.OpenBraceToken && t.bloque) {
      blockDepth += 1;
      const meta = cuerpos.get(i);
      if (meta) abiertas.push({ nombre: meta.nombre, linea: meta.linea, nivel: blockDepth, max: 0 });
      else {
        const tope = abiertas[abiertas.length - 1];
        if (tope) tope.max = Math.max(tope.max, blockDepth - tope.nivel);
      }
    } else if (t.kind === SyntaxKind.CloseBraceToken && t.bloque) {
      while (abiertas.length > 0) {
        const top = abiertas[abiertas.length - 1];
        if (!top || top.nivel !== blockDepth) break;
        abiertas.pop();
        funcs.push({
          archivo: rel,
          nombre: top.nombre,
          linea: top.linea,
          lineas: Math.max(1, t.linea - top.linea + 1),
          anidacionMaxima: top.max,
        });
      }
      blockDepth = Math.max(0, blockDepth - 1);
    } else if (CONTROLES.has(t.kind)) {
      const tope = abiertas[abiertas.length - 1];
      if (tope) tope.max = Math.max(tope.max, blockDepth - tope.nivel + 1);
    }
  }
  for (const suelta of sueltas) funcs.push({ ...suelta, archivo: rel });
  return funcs;
}

function analizarArchivo(rel: string, abs: string, raiz: string, esSrc: boolean): Analisis {
  let texto = '';
  try {
    texto = readFileSync(abs, 'utf8');
  } catch (error) {
    throw new RaizInvalidaError(`No se pudo leer ${rel}: ${mensajeDe(error)}`);
  }
  const tok = tokenizar(texto);
  const rt = runtimeDinamico(texto, rel, tok.toks);
  const ctx = analizarSintaxis(tok.toks, esSrc, rt);
  const localesNombre = new Set(ctx.vinculos.map((v) => v.local));
  const usos = new Map<string, UsoLocal>();
  registrarUsos(tok.toks, localesNombre, usos);
  const analisis: Analisis = {
    rel,
    propios: ctx.propios,
    reexports: [],
    estrellas: [],
    nsEstrella: [],
    heredados: new Map(),
    locales: [],
    usos,
    extras: [],
    totales: [],
    cadenasDyn: [],
    enlaces: [],
    violaciones: [],
    api: ctx.api,
    funciones: [],
    lineasEfectivas: tok.efectivas,
    lineasTotales: tok.totales,
  };
  if (esSrc) {
    const registrado = registrarCuerpos(tok.toks);
    analisis.funciones = medirFunciones(tok.toks, rel, registrado.cuerpos, registrado.sueltas);
  }
  const origenCapa = capaDe(rel);
  const aplicar = (spec: string, linea: number, esValor: boolean, esTipo: boolean): string | undefined => {
    const res = resolverSpec(abs, spec, raiz);
    const destino = res.rel;
    const destCapa = destino ? capaDe(destino) : undefined;
    const enDisco = Boolean(res.abs && esArchivo(res.abs));
    if (esSrc && origenCapa && destCapa && destino && enDisco && prohibido(origenCapa, destCapa)) {
      analisis.violaciones.push({
        origen: rel,
        destino,
        capaOrigen: origenCapa,
        capaDestino: destCapa,
        linea,
        esTipo: !esValor,
        especificador: spec,
      });
    }
    if (destino && destino.startsWith('src/') && enDisco && (esValor || esTipo)) {
      analisis.enlaces.push({ destino, esValor, esTipo });
    }
    return destino && destino.startsWith('src/') && enDisco ? destino : undefined;
  };
  for (const clausula of ctx.clausulas) {
    const destino = aplicar(clausula.spec, clausula.linea, clausula.esValor, clausula.esTipo);
    if (!destino) continue;
    for (const vinculo of ctx.vinculos) {
      if (vinculo.spec !== clausula.spec) continue;
      analisis.locales.push({ local: vinculo.local, modulo: destino, importado: vinculo.importado, esNs: vinculo.esNs });
    }
    for (const extra of ctx.extras) {
      if (extra.spec === clausula.spec) analisis.extras.push({ modulo: destino, nombre: extra.nombre });
    }
    for (const total of ctx.totales) {
      if (total === clausula.spec) analisis.totales.push(destino);
    }
    for (const cadena of ctx.cadenasDyn) {
      if (cadena.spec === clausula.spec) analisis.cadenasDyn.push({ modulo: destino, cadena: cadena.cadena });
    }
    for (const re of ctx.reexports) {
      if (re.spec === clausula.spec) analisis.reexports.push({ exportado: re.exportado, origen: destino, nombreOrigen: re.nombreOrigen });
    }
    for (const estrella of ctx.estrellas) {
      if (estrella.spec === clausula.spec) analisis.estrellas.push(destino);
    }
    for (const ns of ctx.nsEstrella) {
      if (ns.spec === clausula.spec) analisis.nsEstrella.push({ exportado: ns.exportado, origen: destino });
    }
  }
  const vistosLocal = new Set<string>();
  analisis.locales = analisis.locales.filter((v) => {
    const id = `${v.local}\0${v.modulo}\0${v.importado}`;
    if (vistosLocal.has(id)) return false;
    vistosLocal.add(id);
    return true;
  });
  return analisis;
}

function nombresExplicitos(mod: Analisis): Set<string> {
  const nombres = new Set<string>();
  for (const nombre of mod.propios.keys()) nombres.add(nombre);
  for (const re of mod.reexports) nombres.add(re.exportado);
  for (const ns of mod.nsEstrella) nombres.add(ns.exportado);
  return nombres;
}

function calcularHeredados(modulos: Map<string, Analisis>): void {
  const explicitos = new Map<string, Set<string>>();
  for (const [rel, mod] of modulos) explicitos.set(rel, nombresExplicitos(mod));
  let guard = 0;
  let cambio = true;
  while (cambio && guard < 10000) {
    guard += 1;
    cambio = false;
    for (const [rel, mod] of modulos) {
      const exp = explicitos.get(rel) ?? new Set<string>();
      const proveedores = new Map<string, string>();
      const ambiguos = new Set<string>();
      for (const origen of mod.estrellas) {
        const fuente = modulos.get(origen);
        if (!fuente) continue;
        const nombres = new Set<string>(explicitos.get(origen) ?? []);
        for (const nombre of fuente.heredados.keys()) nombres.add(nombre);
        for (const nombre of nombres) {
          if (nombre === 'default' || exp.has(nombre) || ambiguos.has(nombre)) continue;
          const previo = proveedores.get(nombre);
          if (previo === undefined) proveedores.set(nombre, origen);
          else if (previo !== origen) {
            proveedores.delete(nombre);
            ambiguos.add(nombre);
          }
        }
      }
      if (proveedores.size !== mod.heredados.size) cambio = true;
      else {
        for (const [nombre, origen] of proveedores) {
          if (mod.heredados.get(nombre) !== origen) cambio = true;
        }
      }
      mod.heredados = proveedores;
    }
  }
}

function todosLosNombres(mod: Analisis): string[] {
  const nombres = new Set<string>(nombresExplicitos(mod));
  for (const nombre of mod.heredados.keys()) nombres.add(nombre);
  return [...nombres];
}

function resolverNs(archivo: string, nombre: string, modulos: Map<string, Analisis>, visto: Set<string>): string | undefined {
  const id = clave(archivo, nombre);
  if (visto.has(id)) return undefined;
  visto.add(id);
  const mod = modulos.get(archivo);
  if (!mod) return undefined;
  for (const ns of mod.nsEstrella) {
    if (ns.exportado === nombre) return ns.origen;
  }
  for (const re of mod.reexports) {
    if (re.exportado === nombre) return resolverNs(re.origen, re.nombreOrigen, modulos, visto);
  }
  return undefined;
}

function aplicarCadena(modulo: string, cadena: readonly string[], modulos: Map<string, Analisis>, vivo: Set<string>): void {
  if (cadena.length === 0) {
    const mod = modulos.get(modulo);
    if (!mod) return;
    for (const nombre of todosLosNombres(mod)) vivo.add(clave(modulo, nombre));
    return;
  }
  const [primero, ...resto] = cadena;
  if (!primero) return;
  vivo.add(clave(modulo, primero));
  if (resto.length === 0) return;
  const ns = resolverNs(modulo, primero, modulos, new Set());
  if (ns) aplicarCadena(ns, resto, modulos, vivo);
}

function marcarTodos(modulo: string, modulos: Map<string, Analisis>, vivo: Set<string>): void {
  const mod = modulos.get(modulo);
  if (!mod) return;
  for (const nombre of todosLosNombres(mod)) vivo.add(clave(modulo, nombre));
}

function sembrarVivos(modulos: Map<string, Analisis>): Set<string> {
  const vivo = new Set<string>();
  for (const mod of modulos.values()) {
    for (const imp of mod.locales) {
      if (!modulos.has(imp.modulo) || imp.modulo === mod.rel) continue;
      const uso = mod.usos.get(imp.local);
      if (imp.esNs && imp.importado === '*') {
        if (!uso) continue;
        if (uso.total) marcarTodos(imp.modulo, modulos, vivo);
        else for (const cadena of uso.cadenas) aplicarCadena(imp.modulo, cadena, modulos, vivo);
        continue;
      }
      // La cláusula sola, o un nombre que solo reaparece sombreado, no mantiene viva la exportación.
      if (!uso) continue;
      vivo.add(clave(imp.modulo, imp.importado));
      const ns = resolverNs(imp.modulo, imp.importado, modulos, new Set());
      if (!ns) continue;
      if (uso.total) marcarTodos(ns, modulos, vivo);
      else for (const cadena of uso.cadenas) aplicarCadena(ns, cadena, modulos, vivo);
    }
    for (const extra of mod.extras) {
      if (modulos.has(extra.modulo)) vivo.add(clave(extra.modulo, extra.nombre));
    }
    for (const total of mod.totales) marcarTodos(total, modulos, vivo);
    for (const cadena of mod.cadenasDyn) aplicarCadena(cadena.modulo, cadena.cadena, modulos, vivo);
  }
  let guard = 0;
  let cambio = true;
  while (cambio && guard < 100000) {
    guard += 1;
    cambio = false;
    for (const mod of modulos.values()) {
      for (const re of mod.reexports) {
        if (!vivo.has(clave(mod.rel, re.exportado)) || !modulos.has(re.origen)) continue;
        const id = clave(re.origen, re.nombreOrigen);
        if (!vivo.has(id)) {
          vivo.add(id);
          cambio = true;
        }
      }
      for (const [nombre, origen] of mod.heredados) {
        if (!vivo.has(clave(mod.rel, nombre)) || !modulos.has(origen)) continue;
        const id = clave(origen, nombre);
        if (!vivo.has(id)) {
          vivo.add(id);
          cambio = true;
        }
      }
    }
  }
  return vivo;
}

function construirAdyacencia(modulos: Map<string, Analisis>, soloValor: boolean): Map<string, string[]> {
  const aristas = new Map<string, { esValor: boolean; esTipo: boolean }>();
  for (const mod of modulos.values()) {
    if (!mod.rel.startsWith('src/')) continue;
    for (const enlace of mod.enlaces) {
      if (!enlace.destino.startsWith('src/')) continue;
      const id = clave(mod.rel, enlace.destino);
      const previo = aristas.get(id);
      if (!previo) aristas.set(id, { esValor: enlace.esValor, esTipo: enlace.esTipo });
      else {
        previo.esValor = previo.esValor || enlace.esValor;
        previo.esTipo = previo.esTipo || enlace.esTipo;
      }
    }
  }
  const adj = new Map<string, string[]>();
  for (const [id, flags] of aristas) {
    if (soloValor && !flags.esValor) continue;
    const sep = id.indexOf('\0');
    const desde = id.slice(0, sep);
    const hasta = id.slice(sep + 1);
    const lista = adj.get(desde);
    if (lista) lista.push(hasta);
    else adj.set(desde, [hasta]);
  }
  for (const lista of adj.values()) lista.sort();
  return adj;
}

function aristaEsTipo(modulos: Map<string, Analisis>, desde: string, hasta: string): boolean {
  const mod = modulos.get(desde);
  if (!mod) return false;
  let valor = false;
  let tipo = false;
  for (const enlace of mod.enlaces) {
    if (enlace.destino !== hasta) continue;
    valor = valor || enlace.esValor;
    tipo = tipo || enlace.esTipo;
  }
  return tipo && !valor;
}

function tarjan(adj: Map<string, string[]>): string[][] {
  let index = 0;
  const indices = new Map<string, number>();
  const low = new Map<string, number>();
  const enPila = new Set<string>();
  const pila: string[] = [];
  const comps: string[][] = [];
  const nodos = new Set<string>();
  for (const [desde, vecinos] of adj) {
    nodos.add(desde);
    for (const vecino of vecinos) nodos.add(vecino);
  }
  const fuerte = (v: string): void => {
    indices.set(v, index);
    low.set(v, index);
    index += 1;
    pila.push(v);
    enPila.add(v);
    for (const w of adj.get(v) ?? []) {
      if (!indices.has(w)) {
        fuerte(w);
        low.set(v, Math.min(low.get(v) ?? 0, low.get(w) ?? 0));
      } else if (enPila.has(w)) {
        low.set(v, Math.min(low.get(v) ?? 0, indices.get(w) ?? 0));
      }
    }
    if ((low.get(v) ?? 0) === (indices.get(v) ?? 0)) {
      const comp: string[] = [];
      let w = '';
      do {
        w = pila.pop() ?? '';
        enPila.delete(w);
        comp.push(w);
      } while (w !== v && pila.length > 0);
      comps.push(comp);
    }
  };
  for (const nodo of [...nodos].sort()) {
    if (!indices.has(nodo)) fuerte(nodo);
  }
  return comps;
}

function autoCiclo(adj: Map<string, string[]>, nodo: string): boolean {
  return (adj.get(nodo) ?? []).includes(nodo);
}

function extraerCiclo(comp: readonly string[], adj: Map<string, string[]>): string[] {
  const set = new Set(comp);
  if (comp.length === 1) return [comp[0] ?? '', comp[0] ?? ''];
  const orden = [...comp].sort();
  const visitado = new Set<string>();
  let hallado: string[] | undefined;
  const dfs = (v: string, pila: string[], enPila: Set<string>): boolean => {
    enPila.add(v);
    pila.push(v);
    for (const w of (adj.get(v) ?? []).filter((n) => set.has(n))) {
      if (enPila.has(w)) {
        const corte = pila.indexOf(w);
        hallado = [...pila.slice(corte), w];
        return true;
      }
      if (!visitado.has(w) && dfs(w, pila, enPila)) return true;
    }
    pila.pop();
    enPila.delete(v);
    visitado.add(v);
    return false;
  };
  for (const inicio of orden) {
    if (visitado.has(inicio)) continue;
    if (dfs(inicio, [], new Set())) break;
  }
  return hallado ?? [orden[0] ?? '', orden[0] ?? ''];
}

function caminoCorto(adj: Map<string, string[]>, set: Set<string>, desde: string, hasta: string): string[] | undefined {
  if (desde === hasta) return [desde];
  const cola = [desde];
  const prev = new Map<string, string>();
  const visto = new Set([desde]);
  while (cola.length > 0) {
    const n = cola.shift();
    if (n === undefined) break;
    for (const w of (adj.get(n) ?? []).filter((x) => set.has(x))) {
      if (visto.has(w)) continue;
      visto.add(w);
      prev.set(w, n);
      if (w === hasta) {
        const cam = [w];
        let cursor = w;
        while (cursor !== desde) {
          cursor = prev.get(cursor) ?? desde;
          cam.push(cursor);
          if (cam.length > set.size + 1) return undefined;
        }
        cam.reverse();
        return cam;
      }
      cola.push(w);
    }
  }
  return undefined;
}

function cicloConTipo(comp: readonly string[], adj: Map<string, string[]>, modulos: Map<string, Analisis>): string[] | undefined {
  const set = new Set(comp);
  const candidatos: { u: string; v: string }[] = [];
  for (const u of [...set].sort()) {
    for (const v of (adj.get(u) ?? []).filter((w) => set.has(w))) {
      if (aristaEsTipo(modulos, u, v)) candidatos.push({ u, v });
    }
  }
  candidatos.sort((a, b) => a.u.localeCompare(b.u) || a.v.localeCompare(b.v));
  for (const { u, v } of candidatos) {
    if (u === v) return [u, u];
    const vuelta = caminoCorto(adj, set, v, u);
    if (vuelta) return [u, ...vuelta];
  }
  return undefined;
}

function ciclosDe(adj: Map<string, string[]>, tipo: boolean, modulos: Map<string, Analisis>): CicloImportacion[] {
  const salida: CicloImportacion[] = [];
  for (const comp of tarjan(adj)) {
    const real = comp.filter((n) => n.length > 0);
    if (real.length === 0) continue;
    if (real.length < 2 && !(real.length === 1 && real[0] && autoCiclo(adj, real[0]))) continue;
    const camino = tipo ? cicloConTipo(real, adj, modulos) : extraerCiclo(real, adj);
    if (!camino) continue;
    salida.push({ miembros: [...real].sort(), camino });
  }
  salida.sort((a, b) => a.camino.join('\0').localeCompare(b.camino.join('\0')));
  return salida;
}

function sumarCobertura(destino: CoberturaJsDoc, documentado: boolean): void {
  destino.total += 1;
  if (documentado) destino.documentados += 1;
}

function cerrarCobertura(cobertura: CoberturaJsDoc): void {
  cobertura.porcentaje = porcentaje(cobertura.documentados, cobertura.total);
}

/**
 * Mide todas las funciones de un archivo ya leído.
 * No recorta al top 20 de {@link InformeCalidad.hotspots}.
 */
export function medirFuncionesArchivo(rel: string, texto: string): FuncionCompleja[] {
  const tok = tokenizar(texto);
  const registrado = registrarCuerpos(tok.toks);
  return medirFunciones(tok.toks, rel, registrado.cuerpos, registrado.sueltas);
}

/**
 * Audita `raiz` (un checkout con `src/`) y devuelve el informe de capas, ciclos,
 * exportaciones muertas, JSDoc y hotspots. No escribe archivos ni cambia el proceso.
 * @throws {RaizInvalidaError} si `raiz` no es un directorio que contenga `src/`,
 * o si `src/`, `scripts/` o `tests/` existen y no se pueden leer.
 */
export function auditarCalidad(raizEntrada: string, opciones?: OpcionesAuditar): InformeCalidad {
  const raiz = resolve(raizEntrada);
  let st;
  try {
    st = statSync(raiz);
  } catch (error) {
    if (codigoFs(error) === 'ENOENT') throw new RaizInvalidaError(`La raíz ${raiz} no existe`);
    throw new RaizInvalidaError(`No se pudo leer ${raiz}: ${mensajeDe(error)}`);
  }
  if (!st.isDirectory()) throw new RaizInvalidaError(`La raíz ${raiz} no es un directorio`);
  const srcDir = join(raiz, 'src');
  let stSrc;
  try {
    stSrc = statSync(srcDir);
  } catch (error) {
    if (codigoFs(error) === 'ENOENT') throw new RaizInvalidaError(`La raíz ${raiz} no contiene un directorio src/`);
    throw new RaizInvalidaError(`No se pudo leer ${srcDir}: ${mensajeDe(error)}`);
  }
  if (!stSrc.isDirectory()) throw new RaizInvalidaError(`La raíz ${raiz} no contiene un directorio src/ válido`);

  const srcAbs: string[] = [];
  const scriptsAbs: string[] = [];
  const testsAbs: string[] = [];
  recoger(srcDir, EXT_SRC, srcAbs);
  const scriptsDir = join(raiz, 'scripts');
  const testsDir = join(raiz, 'tests');
  if (esDirectorioOpcional(scriptsDir)) recoger(scriptsDir, EXT_REF, scriptsAbs);
  if (esDirectorioOpcional(testsDir)) recoger(testsDir, EXT_REF, testsAbs);

  const modulos = new Map<string, Analisis>();
  const cargar = (abs: string, esSrc: boolean): void => {
    const rel = relPosix(raiz, abs);
    if (!rel) return;
    modulos.set(rel, analizarArchivo(rel, abs, raiz, esSrc));
  };
  for (const abs of srcAbs) cargar(abs, true);
  for (const abs of scriptsAbs) cargar(abs, false);
  for (const abs of testsAbs) cargar(abs, false);
  calcularHeredados(modulos);

  const estricto = opciones?.estricto === true;
  const violaciones: ViolacionCapa[] = [];
  const funciones: FuncionCompleja[] = [];
  const archivos: ArchivoGrande[] = [];
  const cobertura: CoberturaSubsistemas = {
    shared: coberturaVacia(),
    world: coberturaVacia(),
    server: coberturaVacia(),
    client: coberturaVacia(),
    otros: coberturaVacia(),
    total: coberturaVacia(),
  };
  for (const mod of modulos.values()) {
    if (!mod.rel.startsWith('src/')) continue;
    violaciones.push(...mod.violaciones);
    funciones.push(...mod.funciones);
    archivos.push({ archivo: mod.rel, lineasEfectivas: mod.lineasEfectivas, lineasTotales: mod.lineasTotales });
    const capa = capaDe(mod.rel) ?? 'otros';
    for (const api of mod.api) {
      sumarCobertura(cobertura[capa], api.documentado);
      sumarCobertura(cobertura.total, api.documentado);
    }
  }
  for (const cubo of [cobertura.shared, cobertura.world, cobertura.server, cobertura.client, cobertura.otros, cobertura.total]) {
    cerrarCobertura(cubo);
  }
  violaciones.sort((a, b) => a.origen.localeCompare(b.origen) || a.linea - b.linea || a.especificador.localeCompare(b.especificador));
  const vivos = sembrarVivos(modulos);
  const muertos: ExportMuerto[] = [];
  for (const mod of modulos.values()) {
    if (!mod.rel.startsWith('src/')) continue;
    for (const [nombre, propio] of mod.propios) {
      if (vivos.has(clave(mod.rel, nombre))) continue;
      muertos.push({ archivo: mod.rel, nombre, clase: propio.clase, linea: propio.linea });
    }
  }
  muertos.sort((a, b) => a.archivo.localeCompare(b.archivo) || a.linea - b.linea || a.nombre.localeCompare(b.nombre));
  const adjValor = construirAdyacencia(modulos, true);
  const adjTodos = construirAdyacencia(modulos, false);
  const ciclosValor = ciclosDe(adjValor, false, modulos);
  const ciclosTipo = ciclosDe(adjTodos, true, modulos);
  archivos.sort((a, b) => b.lineasEfectivas - a.lineasEfectivas || b.lineasTotales - a.lineasTotales || a.archivo.localeCompare(b.archivo));
  funciones.sort((a, b) => b.lineas - a.lineas || b.anidacionMaxima - a.anidacionMaxima || a.archivo.localeCompare(b.archivo) || a.linea - b.linea || a.nombre.localeCompare(b.nombre));
  const falloCapas = violaciones.length > 0;
  const falloEstricto = estricto && (ciclosValor.length > 0 || muertos.length > 0);
  return {
    ok: !falloCapas && !falloEstricto,
    estricto,
    raiz,
    resumen: {
      archivosSrc: srcAbs.length,
      archivosScripts: scriptsAbs.length,
      archivosTests: testsAbs.length,
      violaciones: violaciones.length,
      ciclosValor: ciclosValor.length,
      ciclosTipo: ciclosTipo.length,
      exportsMuertos: muertos.length,
    },
    capas: { violaciones },
    ciclos: { valor: ciclosValor, tipo: ciclosTipo },
    exportsMuertos: { items: muertos },
    jsdocExports: cobertura,
    hotspots: {
      archivosMasGrandes: archivos.slice(0, 20),
      funcionesMasComplejas: funciones.slice(0, 20),
    },
  };
}

function textoAyuda(): string {
  return [
    'Uso: node --import tsx scripts/ops/auditar-calidad.mts [opciones]',
    '',
    'Audita fronteras de capas, ciclos de importación, exportaciones muertas,',
    'cobertura JSDoc de la API pública y puntos calientes de src/.',
    '',
    'Opciones:',
    '  --json              Imprime el informe completo en JSON por stdout.',
    '  --salida <archivo>  Escribe el informe JSON en <archivo> (crea directorios).',
    '  --estricto          Exit 1 también si hay ciclos de valor o exportaciones muertas.',
    '                      Los ciclos solo de tipo se informan y no fallan el proceso.',
    '  --raiz <dir>        Directorio del repo (por defecto, la raíz inferida del script).',
    '                      Debe existir, ser un directorio y contener src/.',
    '  --help, -h          Muestra esta ayuda y sale con código 0.',
    '',
    'Códigos: 0 si la raíz es válida y no hay violaciones de capas',
    '(y, con --estricto, tampoco ciclos de valor ni exportaciones muertas); 1 en caso contrario.',
    '',
  ].join('\n');
}

interface OpcionesCli {
  json: boolean;
  salida?: string;
  estricto: boolean;
  raiz: string;
  ayuda: boolean;
}

function parsearOpciones(argv: readonly string[]): OpcionesCli | { error: string } {
  let json = false;
  let estricto = false;
  let ayuda = false;
  let salida: string | undefined;
  let raiz = RAIZ_SCRIPT;
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === undefined) continue;
    if (arg === '--help' || arg === '-h') {
      ayuda = true;
      continue;
    }
    if (arg === '--json') {
      json = true;
      continue;
    }
    if (arg === '--estricto') {
      estricto = true;
      continue;
    }
    if (arg === '--salida' || arg === '--raiz') {
      const valor = argv[i + 1];
      if (valor === undefined || valor.startsWith('-')) return { error: `Falta el argumento de ${arg}` };
      i += 1;
      if (arg === '--salida') salida = valor;
      else raiz = valor;
      continue;
    }
    if (arg.startsWith('-')) return { error: `Flag desconocido: ${arg}` };
    return { error: `Argumento inesperado: ${arg}` };
  }
  return { json, estricto, ayuda, salida, raiz };
}

class ErrorCli extends Error {
  readonly json: boolean;
  readonly mensaje: string;

  constructor(json: boolean, mensaje: string) {
    super(mensaje);
    this.name = 'ErrorCli';
    this.json = json;
    this.mensaje = mensaje;
  }
}

function emitirError(json: boolean, mensaje: string): never {
  throw new ErrorCli(json, mensaje);
}

async function escribirYDrenar(stream: NodeJS.WriteStream, texto: string): Promise<void> {
  await new Promise<void>((res, rej) => {
    stream.write(texto, (err) => {
      if (err) rej(err);
      else res();
    });
  });
}

function formatearLista(lineas: readonly string[], limite: number): string[] {
  if (lineas.length <= limite) return [...lineas];
  return [...lineas.slice(0, limite), `… y ${lineas.length - limite} más`];
}

function formatearInforme(informe: InformeCalidad): string {
  const lineas: string[] = [];
  lineas.push('Auditoría de calidad');
  lineas.push(`Raíz: ${informe.raiz}`);
  lineas.push(`Archivos: src=${informe.resumen.archivosSrc} scripts=${informe.resumen.archivosScripts} tests=${informe.resumen.archivosTests}`);
  lineas.push('');
  lineas.push(`## Fronteras de capas (${informe.capas.violaciones.length})`);
  if (informe.capas.violaciones.length === 0) lineas.push('Sin violaciones.');
  else {
    const detalle = informe.capas.violaciones.map((v) => `${v.origen}:${v.linea} [${v.capaOrigen} → ${v.capaDestino}] ${v.esTipo ? 'tipo ' : ''}${v.especificador} → ${v.destino}`);
    lineas.push(...formatearLista(detalle, 40));
  }
  lineas.push('');
  lineas.push(`## Ciclos de importación (valor=${informe.ciclos.valor.length}, tipo=${informe.ciclos.tipo.length})`);
  const pintar = (titulo: string, ciclos: readonly CicloImportacion[]): void => {
    lineas.push(titulo);
    if (ciclos.length === 0) lineas.push('  ninguno');
    else {
      const detalle = ciclos.map((c) => `  ${c.camino.join(' → ')} (${c.miembros.length} módulos)`);
      lineas.push(...formatearLista(detalle, 20));
    }
  };
  pintar('Valor:', informe.ciclos.valor);
  pintar('Tipo (no son ciclos puros de valor):', informe.ciclos.tipo);
  lineas.push('');
  lineas.push(`## Exportaciones muertas (${informe.exportsMuertos.items.length})`);
  if (informe.exportsMuertos.items.length === 0) lineas.push('Ninguna.');
  else {
    const detalle = informe.exportsMuertos.items.map((e) => `${e.archivo}:${e.linea} ${e.clase} ${e.nombre}`);
    lineas.push(...formatearLista(detalle, 40));
  }
  lineas.push('');
  lineas.push('## JSDoc de API pública (function / class / interface)');
  const cubos: [string, CoberturaJsDoc][] = [
    ['shared', informe.jsdocExports.shared],
    ['world', informe.jsdocExports.world],
    ['server', informe.jsdocExports.server],
    ['client', informe.jsdocExports.client],
    ['otros', informe.jsdocExports.otros],
    ['total', informe.jsdocExports.total],
  ];
  for (const [nombre, cubo] of cubos) {
    lineas.push(`  ${nombre}: ${cubo.documentados}/${cubo.total} (${cubo.porcentaje}%)`);
  }
  lineas.push('');
  lineas.push('## Puntos calientes');
  lineas.push('Archivos más grandes:');
  informe.hotspots.archivosMasGrandes.forEach((a, i) => {
    lineas.push(`  ${i + 1}. ${a.archivo}  efectivas=${a.lineasEfectivas} totales=${a.lineasTotales}`);
  });
  lineas.push('Funciones más complejas:');
  informe.hotspots.funcionesMasComplejas.forEach((f, i) => {
    lineas.push(`  ${i + 1}. ${f.archivo}:${f.linea} ${f.nombre}  lineas=${f.lineas} anidacion=${f.anidacionMaxima}`);
  });
  lineas.push('');
  lineas.push(informe.ok ? 'Resultado: ok' : `Resultado: fallo (capas=${informe.resumen.violaciones}, ciclosValor=${informe.resumen.ciclosValor}, exportsMuertos=${informe.resumen.exportsMuertos}${informe.estricto ? ', estricto' : ''})`);
  return lineas.join('\n');
}

function escribirSalida(ruta: string, cuerpo: string, json: boolean): void {
  const destino = resolve(ruta);
  try {
    mkdirSync(dirname(destino), { recursive: true });
    writeFileSync(destino, cuerpo, 'utf8');
  } catch (error) {
    const msg = error instanceof Error ? error.message : String(error);
    emitirError(json, `No se pudo escribir ${destino}: ${msg}`);
  }
}

async function main(argv: readonly string[]): Promise<number> {
  const opciones = parsearOpciones(argv);
  if ('error' in opciones) emitirError(argv.includes('--json'), opciones.error);
  if (opciones.ayuda) {
    await escribirYDrenar(process.stdout, textoAyuda());
    return 0;
  }
  let informe: InformeCalidad;
  try {
    informe = auditarCalidad(opciones.raiz, { estricto: opciones.estricto });
  } catch (error) {
    if (error instanceof RaizInvalidaError) emitirError(opciones.json, error.message);
    throw error;
  }
  const json = `${JSON.stringify(informe, null, 2)}\n`;
  if (opciones.salida) escribirSalida(opciones.salida, json, opciones.json);
  await escribirYDrenar(process.stdout, opciones.json ? json : `${formatearInforme(informe)}\n`);
  return informe.ok ? 0 : 1;
}

async function mainCli(argv: readonly string[]): Promise<number> {
  try {
    return await main(argv);
  } catch (error) {
    if (!(error instanceof ErrorCli)) throw error;
    const texto = error.json
      ? `${JSON.stringify({ ok: false, error: error.mensaje })}\n`
      : `auditar-calidad: ${error.mensaje}\n`;
    await escribirYDrenar(error.json ? process.stdout : process.stderr, texto);
    return 1;
  }
}

function invocadoDirectamente(): boolean {
  const arg = process.argv[1];
  if (arg === undefined || arg.length === 0) return false;
  try {
    return import.meta.url === pathToFileURL(realpathSync(arg)).href;
  } catch {
    // argv[1] no es una ruta real cuando el módulo se importa desde un banco de tests.
    return false;
  }
}

if (invocadoDirectamente()) {
  mainCli(process.argv.slice(2)).then((code) => {
    process.exitCode = code;
  });
}
