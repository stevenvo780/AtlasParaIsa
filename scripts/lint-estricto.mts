#!/usr/bin/env node
import * as fs from "node:fs";
import * as path from "node:path";
import { spawnSync } from "node:child_process";
import { LanguageVariant, SyntaxKind } from "typescript/unstable/ast";
import { createScanner, type Scanner } from "typescript/unstable/ast/scanner";

type Severidad = "error" | "aviso" | "info";

interface Hallazgo {
  regla: string;
  severidad: Severidad;
  archivo: string;
  linea: number;
  columna: number;
  mensaje: string;
}

const EXTENSIONES = new Set([".ts", ".mts", ".tsx", ".js", ".mjs"]);
const EXTENSIONES_TS = new Set([".ts", ".mts", ".tsx"]);
const IGNORAR_DIRS = new Set(["node_modules", "dist"]);
const CODIGOS_TS = new Set(["TS6133", "TS6192", "TS6196", "TS7030", "TS4114", "TS7029"]);
const CONSOLE_ERROR = new Set(["log", "debug", "info"]);
const CONSOLE_AVISO = new Set(["warn", "error"]);

/**
 * Directiva `// lint-permitir sin-console-en-mundo: <motivo>` (también vale dentro de un
 * comentario de bloque). Un `console.*` en `src/world/` no genera el hallazgo
 * `sin-console-en-mundo` si esa directiva está en la misma línea o en la línea
 * inmediatamente anterior y `<motivo>` tiene al menos un carácter que no sea espacio
 * después de `:`. Si falta `:` o el motivo está vacío, el hallazgo se reporta igual.
 * Sirve para diagnósticos de hardware o de respaldo que deben permanecer en el mundo.
 */
function lineaPermiteConsoleMundo(ln: string): boolean {
  const re = /(?:\/\/|\/\*)[^\n]*lint-permitir\s+sin-console-en-mundo:[ \t]*([^\s*][^\n]*?)(?:\*\/|$)/;
  const m = re.exec(ln);
  return m !== null && m[1].trim().length > 0;
}

function permiteConsoleEnMundo(lineas: readonly string[], linea: number): boolean {
  const propia = lineas[linea - 1] ?? "";
  if (lineaPermiteConsoleMundo(propia)) return true;
  if (linea < 2) return false;
  return lineaPermiteConsoleMundo(lineas[linea - 2] ?? "");
}

const scriptDir = path.dirname(new URL(import.meta.url).pathname);
const raizRepo = path.resolve(scriptDir, "..");

function parseArgs(argv: string[]): { json: boolean; estricto: boolean; ruta?: string } {
  let json = false;
  let estricto = false;
  let ruta: string | undefined;
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--json") json = true;
    else if (a === "--estricto") estricto = true;
    else if (a === "--ruta") {
      i += 1;
      ruta = argv[i];
    }
  }
  return { json, estricto, ruta };
}

function esDentro(padre: string, hijo: string): boolean {
  const p = path.resolve(padre);
  const h = path.resolve(hijo);
  const rel = path.relative(p, h);
  return rel === "" || (!rel.startsWith("..") && !path.isAbsolute(rel));
}

function recogerArchivos(entrada: string, acc: string[]): void {
  let st: fs.Stats;
  try {
    st = fs.statSync(entrada);
  } catch {
    return;
  }
  if (st.isDirectory()) {
    const base = path.basename(entrada);
    if (IGNORAR_DIRS.has(base)) return;
    let ents: fs.Dirent[];
    try {
      ents = fs.readdirSync(entrada, { withFileTypes: true });
    } catch {
      return;
    }
    for (const e of ents) {
      recogerArchivos(path.join(entrada, e.name), acc);
    }
    return;
  }
  if (st.isFile() && EXTENSIONES.has(path.extname(entrada))) {
    acc.push(path.resolve(entrada));
  }
}

function posALineaCol(texto: string, pos: number): { linea: number; columna: number } {
  let linea = 1;
  let col = 1;
  for (let i = 0; i < pos && i < texto.length; i++) {
    if (texto.charCodeAt(i) === 10) {
      linea += 1;
      col = 1;
    } else {
      col += 1;
    }
  }
  return { linea, columna: col };
}

function relArchivo(abs: string): string {
  if (esDentro(raizRepo, abs)) {
    return path.relative(raizRepo, abs).split(path.sep).join("/");
  }
  return abs.split(path.sep).join("/");
}

function esSrc(rel: string): boolean {
  return rel === "src" || rel.startsWith("src/") || rel.includes("/src/");
}

function esTestsOScripts(rel: string): boolean {
  return (
    rel === "tests" ||
    rel.startsWith("tests/") ||
    rel.includes("/tests/") ||
    rel === "scripts" ||
    rel.startsWith("scripts/") ||
    rel.includes("/scripts/")
  );
}

function esMundo(rel: string): boolean {
  const n = rel.split(path.sep).join("/");
  return n.includes("/src/world/") || n.startsWith("src/world/");
}

function promover(severidad: Severidad, estricto: boolean): Severidad {
  if (estricto && severidad === "aviso") return "error";
  return severidad;
}

function esTriviaWs(kind: number): boolean {
  return kind === SyntaxKind.WhitespaceTrivia || kind === SyntaxKind.NewLineTrivia;
}

function esComentario(kind: number): boolean {
  return kind === SyntaxKind.SingleLineCommentTrivia || kind === SyntaxKind.MultiLineCommentTrivia;
}

/** Tokens tras los cuales `/` abre una expresión regular (no una división).
 *  `}` no está: solo el cierre de un bloque (no el de un objeto o un tipo) abre
 *  regex, y eso lo decide `pilaLlaves` al reescanear. */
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

function tokenEsNombre(kind: SyntaxKind): boolean {
  return kind === SyntaxKind.Identifier || (kind >= SyntaxKind.BreakKeyword && kind <= SyntaxKind.DeferKeyword);
}

function siguienteSignificativo(scanner: Scanner): SyntaxKind {
  let k = scanner.scan();
  while (k !== SyntaxKind.EndOfFile && (esTriviaWs(k) || esComentario(k))) {
    k = scanner.scan();
  }
  return k;
}

/**
 * `import type` es un import de tipos solo si lo que sigue puede ser una cláusula.
 * `import type from "./x"` es un import de valor cuyo nombre por defecto es `type`.
 */
function esModificadorImportType(scanner: Scanner): boolean {
  return scanner.lookAhead(() => {
    const n = siguienteSignificativo(scanner);
    if (n === SyntaxKind.AsteriskToken || n === SyntaxKind.OpenBraceToken) return true;
    if (!tokenEsNombre(n)) return false;
    const n2 = siguienteSignificativo(scanner);
    return n2 === SyntaxKind.FromKeyword || n2 === SyntaxKind.EqualsToken || n2 === SyntaxKind.CommaToken;
  });
}

function saltarListaDeLlaves(scanner: Scanner): boolean {
  let depth = 1;
  while (depth > 0) {
    const k = siguienteSignificativo(scanner);
    if (k === SyntaxKind.EndOfFile) return false;
    if (k === SyntaxKind.OpenBraceToken) depth += 1;
    else if (k === SyntaxKind.CloseBraceToken) depth -= 1;
  }
  return true;
}

function cadenaTrasFrom(scanner: Scanner, k: SyntaxKind): string | undefined {
  if (k !== SyntaxKind.FromKeyword) return undefined;
  const s = siguienteSignificativo(scanner);
  if (s !== SyntaxKind.StringLiteral) return undefined;
  return scanner.getTokenValue();
}

function especificadorTrasClausula(scanner: Scanner, k: SyntaxKind): string | undefined {
  if (k === SyntaxKind.AsteriskToken) {
    siguienteSignificativo(scanner);
    siguienteSignificativo(scanner);
    return cadenaTrasFrom(scanner, siguienteSignificativo(scanner));
  }
  if (k === SyntaxKind.OpenBraceToken) {
    if (!saltarListaDeLlaves(scanner)) return undefined;
    return cadenaTrasFrom(scanner, siguienteSignificativo(scanner));
  }
  if (!tokenEsNombre(k)) return undefined;
  const despues = siguienteSignificativo(scanner);
  if (despues === SyntaxKind.EqualsToken) {
    if (siguienteSignificativo(scanner) !== SyntaxKind.RequireKeyword) return undefined;
    if (siguienteSignificativo(scanner) !== SyntaxKind.OpenParenToken) return undefined;
    if (siguienteSignificativo(scanner) !== SyntaxKind.StringLiteral) return undefined;
    return scanner.getTokenValue();
  }
  if (despues === SyntaxKind.FromKeyword) {
    if (siguienteSignificativo(scanner) !== SyntaxKind.StringLiteral) return undefined;
    return scanner.getTokenValue();
  }
  if (despues !== SyntaxKind.CommaToken) return undefined;
  const cont = siguienteSignificativo(scanner);
  if (cont === SyntaxKind.AsteriskToken) {
    siguienteSignificativo(scanner);
    siguienteSignificativo(scanner);
    return cadenaTrasFrom(scanner, siguienteSignificativo(scanner));
  }
  if (cont === SyntaxKind.OpenBraceToken) {
    if (!saltarListaDeLlaves(scanner)) return undefined;
    return cadenaTrasFrom(scanner, siguienteSignificativo(scanner));
  }
  return undefined;
}

/** Import estático de nivel de sentencia. `import()` e `import.meta` no cuentan. */
function clasificarImportEstatico(scanner: Scanner): { esTipo: boolean; especificador: string } | undefined {
  const k = siguienteSignificativo(scanner);
  if (k === SyntaxKind.DotToken || k === SyntaxKind.OpenParenToken) return undefined;
  if (k === SyntaxKind.StringLiteral) return { esTipo: false, especificador: scanner.getTokenValue() };
  let esTipo = false;
  let clausula: SyntaxKind = k;
  if (k === SyntaxKind.TypeKeyword && esModificadorImportType(scanner)) {
    esTipo = true;
    clausula = siguienteSignificativo(scanner);
  }
  const especificador = especificadorTrasClausula(scanner, clausula);
  if (especificador === undefined) return undefined;
  return { esTipo, especificador };
}

function extraerDirectivaTs(texto: string): { dir: string; resto: string } | undefined {
  const m = texto.match(/@ts-(ignore|nocheck|expect-error)(\s+.*)?/);
  if (!m) return undefined;
  const dir = `@ts-${m[1]}`;
  const resto = (m[2] ?? "").trim();
  return { dir, resto };
}

interface PrevioToken {
  kind: SyntaxKind;
  text: string;
  pos: number;
  /** `{`/`}`: era un bloque. `:`: abre sentencia (`case`, `default` o etiqueta). */
  bloque: boolean;
}

/** Marco del `{`, `(`, `[` o la raíz. `ternarios` cuenta `?` sin su `:`. */
interface MarcoLlave {
  clase: "raiz" | "bloque" | "objeto" | "grupo" | "indice";
  ternarios: number;
  casePendiente: boolean;
  esSwitch: boolean;
  /** Cuerpo de class, interface o enum: `nombre:` es miembro, no etiqueta. */
  miembros: boolean;
}

interface CabeceraDecl {
  tipo: "clase" | "interfaz" | "enum" | "espacio";
  paren: number;
  corchete: number;
}

function marcoVacio(clase: MarcoLlave["clase"]): MarcoLlave {
  return { clase, ternarios: 0, casePendiente: false, esSwitch: false, miembros: false };
}

/** `{` que abre objeto, tipo o patrón, no un bloque. `>` se decide aparte. */
function llaveDeExpresion(kind: SyntaxKind): boolean {
  if (
    kind === SyntaxKind.Unknown ||
    kind === SyntaxKind.OpenBraceToken ||
    kind === SyntaxKind.SemicolonToken ||
    kind === SyntaxKind.ColonToken ||
    kind === SyntaxKind.EqualsGreaterThanToken ||
    kind === SyntaxKind.ElseKeyword ||
    kind === SyntaxKind.GreaterThanToken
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

/**
 * `true`: el `{` abre bloque, cuerpo o cláusula (`if`, `=>`, `class X`, etiqueta,
 * inicio de sentencia). `false`: objeto, tipo literal o patrón (`=`, `(`, `:`, …).
 */
function llaveEsBloque(
  prev: PrevioToken,
  pilaCab: readonly CabeceraDecl[],
  paren: number,
  corchete: number,
): boolean {
  const k = prev.kind;
  if (k === SyntaxKind.ColonToken) return prev.bloque;
  if (k === SyntaxKind.GreaterThanToken) return cabeceraEnCurso(pilaCab, paren, corchete);
  if (k === SyntaxKind.OpenBraceToken) return prev.bloque;
  if (k === SyntaxKind.CloseBraceToken || k === SyntaxKind.CloseParenToken) return true;
  if (
    k === SyntaxKind.Unknown ||
    k === SyntaxKind.SemicolonToken ||
    k === SyntaxKind.ElseKeyword ||
    k === SyntaxKind.DoKeyword ||
    k === SyntaxKind.TryKeyword ||
    k === SyntaxKind.FinallyKeyword ||
    k === SyntaxKind.CatchKeyword ||
    k === SyntaxKind.EqualsGreaterThanToken ||
    k === SyntaxKind.StaticKeyword ||
    k === SyntaxKind.ClassKeyword ||
    k === SyntaxKind.InterfaceKeyword ||
    k === SyntaxKind.EnumKeyword ||
    k === SyntaxKind.NamespaceKeyword ||
    k === SyntaxKind.ModuleKeyword ||
    k === SyntaxKind.FunctionKeyword ||
    k === SyntaxKind.ImportKeyword ||
    k === SyntaxKind.ExportKeyword ||
    k === SyntaxKind.Identifier ||
    k === SyntaxKind.ImplementsKeyword
  ) {
    return true;
  }
  if (llaveDeExpresion(k)) return false;
  return true;
}

function previaDeSentencia(prev: PrevioToken): boolean {
  if (
    prev.kind === SyntaxKind.Unknown ||
    prev.kind === SyntaxKind.SemicolonToken ||
    prev.kind === SyntaxKind.ElseKeyword ||
    prev.kind === SyntaxKind.DoKeyword
  ) {
    return true;
  }
  if (prev.kind === SyntaxKind.OpenBraceToken && prev.bloque) return true;
  if (prev.kind === SyntaxKind.CloseBraceToken) return true;
  if (prev.kind === SyntaxKind.ColonToken && prev.bloque) return true;
  return false;
}

/** `:` de `case`/`default`/etiqueta abre bloque; el de ternario, propiedad o tipo, no. */
function colonAbreBloque(prev: PrevioToken, antes: PrevioToken, marco: MarcoLlave): boolean {
  if (marco.ternarios > 0) {
    marco.ternarios -= 1;
    return false;
  }
  if (marco.casePendiente) {
    marco.casePendiente = false;
    return true;
  }
  if (!marco.miembros && (marco.clase === "bloque" || marco.clase === "raiz")) {
    if (prev.kind === SyntaxKind.Identifier && previaDeSentencia(antes)) return true;
  }
  return false;
}

/** `a?:` / `a?,` es opcional; `a ? b` es ternario (o tipo condicional). */
function esInterrogacionOpcional(scanner: Scanner): boolean {
  return scanner.lookAhead(() => {
    const n = siguienteSignificativo(scanner);
    return (
      n === SyntaxKind.ColonToken ||
      n === SyntaxKind.CommaToken ||
      n === SyntaxKind.CloseParenToken ||
      n === SyntaxKind.CloseBraceToken ||
      n === SyntaxKind.CloseBracketToken
    );
  });
}

function abrirCabecera(pila: CabeceraDecl[], tipo: CabeceraDecl["tipo"], paren: number, corchete: number): void {
  pila.push({ tipo, paren, corchete });
}

function consumirCabecera(pila: CabeceraDecl[], paren: number, corchete: number): CabeceraDecl["tipo"] | undefined {
  if (!cabeceraEnCurso(pila, paren, corchete)) return undefined;
  return pila.pop()?.tipo;
}

function cerrarCabeceraPorPuntoYComa(pila: CabeceraDecl[], paren: number, corchete: number): void {
  if (cabeceraEnCurso(pila, paren, corchete)) pila.pop();
}

function sacarMarco(marcos: MarcoLlave[], clase: MarcoLlave["clase"], clase2?: MarcoLlave["clase"]): MarcoLlave | undefined {
  const top = marcos[marcos.length - 1];
  if (marcos.length <= 1 || top === undefined) return undefined;
  if (top.clase !== clase && top.clase !== clase2) return undefined;
  return marcos.pop();
}

function analizarTexto(archivoAbs: string, texto: string, estricto: boolean, hallazgos: Hallazgo[]): void {
  const rel = relArchivo(archivoAbs);

  // El BOM se reporta y se deja en el texto: trimStart lo ignora en la cabecera y el
  // escáner lo trata como trivia, así las columnas siguen el índice original.
  if (texto.charCodeAt(0) === 0xfeff) {
    hallazgos.push({
      regla: "sin-bom-utf8",
      severidad: "error",
      archivo: rel,
      linea: 1,
      columna: 1,
      mensaje: "El archivo empieza con BOM UTF-8",
    });
  }

  if (texto.includes("\r\n")) {
    const idx = texto.indexOf("\r\n");
    const { linea, columna } = posALineaCol(texto, idx);
    hallazgos.push({
      regla: "sin-crlf",
      severidad: "error",
      archivo: rel,
      linea,
      columna,
      mensaje: "El archivo usa CRLF; se espera LF",
    });
  }

  const lineas = texto.split(/\r?\n/);
  for (let i = 0; i < lineas.length; i++) {
    const ln = lineas[i];
    const m = ln.match(/[ \t]+$/);
    if (m) {
      hallazgos.push({
        regla: "sin-espacios-finales",
        severidad: promover("aviso", estricto),
        archivo: rel,
        linea: i + 1,
        columna: ln.length - m[0].length + 1,
        mensaje: "Espacios o tabulaciones al final de la línea",
      });
    }
  }

  const scanner = createScanner(false, LanguageVariant.Standard, texto);
  let prevEnd = 0;
  let prev1: PrevioToken = { kind: SyntaxKind.Unknown, text: "", pos: 0, bloque: false };
  let prev2: PrevioToken = { kind: SyntaxKind.Unknown, text: "", pos: 0, bloque: false };
  // Profundidad de `{` dentro de cada `${ ... }` abierto. Al volver a 0, el `}` cierra
  // la interpolación y hay que reescanearlo como TemplateMiddle o TemplateTail.
  const interpolaciones: number[] = [];
  let profundidadLlave = 0;
  let profundidadParen = 0;
  let profundidadCorchete = 0;
  // En sincronía con `profundidadLlave` (sin TemplateHead/TemplateMiddle): `true` si el `{` es bloque.
  const pilaLlaves: boolean[] = [];
  const marcos: MarcoLlave[] = [marcoVacio("raiz")];
  const pilaCab: CabeceraDecl[] = [];
  let parenSwitchListo = false;
  const importsVistos = new Map<string, { valor: boolean; tipo: boolean }>();

  while (true) {
    let kind = scanner.scan();
    if (kind === SyntaxKind.EndOfFile) break;

    // Tras `}` de bloque, `/` y `/=` abren regex (`if (ok) { f(); } /=x{/.test(a)`).
    // Tras `}` de objeto, siguen siendo división (`{ a: 1 } / 2`).
    const cierreDeBloque = prev1.kind === SyntaxKind.CloseBraceToken && prev1.bloque;
    if (
      (kind === SyntaxKind.SlashToken || kind === SyntaxKind.SlashEqualsToken) &&
      (PREVIO_DE_REGEX.has(prev1.kind) || cierreDeBloque)
    ) {
      kind = scanner.reScanSlashToken();
    }

    const copiaInterp = interpolaciones.slice();
    if (kind === SyntaxKind.CloseBraceToken && interpolaciones.length > 0) {
      const cima = interpolaciones.length - 1;
      if (interpolaciones[cima] === 0) {
        interpolaciones.pop();
        kind = scanner.reScanTemplateToken(false);
      } else {
        interpolaciones[cima] -= 1;
      }
    }
    if (kind === SyntaxKind.TemplateHead || kind === SyntaxKind.TemplateMiddle) {
      interpolaciones.push(0);
    } else if (kind === SyntaxKind.OpenBraceToken && interpolaciones.length > 0) {
      interpolaciones[interpolaciones.length - 1] += 1;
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
    const text = scanner.getTokenText();
    const pos = scanner.getTokenStart();

    let tokenBloque = false;
    const significativo = !esTriviaWs(kind) && !esComentario(kind);
    if (kind === SyntaxKind.OpenBraceToken) {
      profundidadLlave += 1;
      tokenBloque = llaveEsBloque(prev1, pilaCab, profundidadParen, profundidadCorchete);
      pilaLlaves.push(tokenBloque);
      const tipoCab = tokenBloque ? consumirCabecera(pilaCab, profundidadParen, profundidadCorchete) : undefined;
      marcos.push({
        clase: tokenBloque ? "bloque" : "objeto",
        ternarios: 0,
        casePendiente: false,
        esSwitch: tokenBloque && parenSwitchListo && prev1.kind === SyntaxKind.CloseParenToken,
        miembros: tipoCab === "clase" || tipoCab === "interfaz" || tipoCab === "enum",
      });
      parenSwitchListo = false;
    } else if (kind === SyntaxKind.CloseBraceToken) {
      profundidadLlave -= 1;
      tokenBloque = pilaLlaves.pop() ?? false;
      sacarMarco(marcos, "bloque", "objeto");
      parenSwitchListo = false;
    } else if (kind === SyntaxKind.OpenParenToken) {
      profundidadParen += 1;
      marcos.push({
        clase: "grupo",
        ternarios: 0,
        casePendiente: false,
        esSwitch: prev1.kind === SyntaxKind.SwitchKeyword,
        miembros: false,
      });
      parenSwitchListo = false;
    } else if (kind === SyntaxKind.CloseParenToken) {
      profundidadParen -= 1;
      const cerrado = sacarMarco(marcos, "grupo");
      parenSwitchListo = cerrado?.esSwitch === true;
    } else if (kind === SyntaxKind.OpenBracketToken) {
      profundidadCorchete += 1;
      marcos.push(marcoVacio("indice"));
      parenSwitchListo = false;
    } else if (kind === SyntaxKind.CloseBracketToken) {
      profundidadCorchete -= 1;
      sacarMarco(marcos, "indice");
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
      else if (kind === SyntaxKind.ClassKeyword) abrirCabecera(pilaCab, "clase", profundidadParen, profundidadCorchete);
      else if (kind === SyntaxKind.InterfaceKeyword) abrirCabecera(pilaCab, "interfaz", profundidadParen, profundidadCorchete);
      else if (kind === SyntaxKind.EnumKeyword) abrirCabecera(pilaCab, "enum", profundidadParen, profundidadCorchete);
      else if (kind === SyntaxKind.NamespaceKeyword || kind === SyntaxKind.ModuleKeyword) {
        abrirCabecera(pilaCab, "espacio", profundidadParen, profundidadCorchete);
      } else if (kind === SyntaxKind.SemicolonToken) {
        cerrarCabeceraPorPuntoYComa(pilaCab, profundidadParen, profundidadCorchete);
      }
    }

    if (kind === SyntaxKind.DebuggerKeyword) {
      const { linea, columna } = posALineaCol(texto, pos);
      hallazgos.push({
        regla: "sin-debugger",
        severidad: "error",
        archivo: rel,
        linea,
        columna,
        mensaje: "No se permite debugger",
      });
    }

    if (esComentario(kind)) {
      const d = extraerDirectivaTs(text);
      if (d) {
        const { linea, columna } = posALineaCol(texto, pos);
        if (d.resto.length === 0) {
          hallazgos.push({
            regla: "sin-ts-supresion-ciega",
            severidad: "error",
            archivo: rel,
            linea,
            columna,
            mensaje: `${d.dir} sin justificación`,
          });
        } else if (d.dir === "@ts-ignore" || d.dir === "@ts-nocheck") {
          hallazgos.push({
            regla: "sin-ts-supresion-ciega",
            severidad: promover("aviso", estricto),
            archivo: rel,
            linea,
            columna,
            mensaje: `${d.dir} con texto; preferir @ts-expect-error`,
          });
        }
      }
    }

    if (esMundo(rel)) {
      if (
        prev2.kind === SyntaxKind.Identifier &&
        prev2.text === "console" &&
        prev1.kind === SyntaxKind.DotToken &&
        kind === SyntaxKind.Identifier &&
        (CONSOLE_ERROR.has(text) || CONSOLE_AVISO.has(text))
      ) {
        const { linea, columna } = posALineaCol(texto, prev2.pos);
        if (!permiteConsoleEnMundo(lineas, linea)) {
          const sev: Severidad = CONSOLE_ERROR.has(text) ? "error" : promover("aviso", estricto);
          hallazgos.push({
            regla: "sin-console-en-mundo",
            severidad: sev,
            archivo: rel,
            linea,
            columna,
            mensaje: `console.${text} no está permitido en src/world`,
          });
        }
      }
    }

    if (kind === SyntaxKind.VarKeyword) {
      const acceso = prev1.kind === SyntaxKind.DotToken || prev1.kind === SyntaxKind.QuestionDotToken;
      const siguiente = scanner.lookAhead(() => siguienteSignificativo(scanner));
      const clave = siguiente === SyntaxKind.ColonToken;
      if (!acceso && !clave) {
        const { linea, columna } = posALineaCol(texto, pos);
        hallazgos.push({
          regla: "sin-var",
          severidad: "error",
          archivo: rel,
          linea,
          columna,
          mensaje: "No se permite var; usar let o const",
        });
      }
    }

    if (kind === SyntaxKind.Identifier && scanner.getTokenValue() === "eval") {
      const funcionDelante =
        prev1.kind === SyntaxKind.FunctionKeyword ||
        (prev1.kind === SyntaxKind.AsteriskToken && prev2.kind === SyntaxKind.FunctionKeyword);
      const acceso = prev1.kind === SyntaxKind.DotToken || prev1.kind === SyntaxKind.QuestionDotToken;
      const llama = scanner.lookAhead(() => siguienteSignificativo(scanner) === SyntaxKind.OpenParenToken);
      if (!funcionDelante && !acceso && llama) {
        const { linea, columna } = posALineaCol(texto, pos);
        hallazgos.push({
          regla: "sin-eval-o-new-function",
          severidad: promover("aviso", estricto),
          archivo: rel,
          linea,
          columna,
          mensaje: "No se permite eval(...)",
        });
      }
    }

    if (kind === SyntaxKind.NewKeyword) {
      const esNewFunction = scanner.lookAhead(() => {
        const nombre = siguienteSignificativo(scanner);
        if (nombre !== SyntaxKind.Identifier || scanner.getTokenValue() !== "Function") return false;
        return siguienteSignificativo(scanner) === SyntaxKind.OpenParenToken;
      });
      if (esNewFunction) {
        const { linea, columna } = posALineaCol(texto, pos);
        hallazgos.push({
          regla: "sin-eval-o-new-function",
          severidad: promover("aviso", estricto),
          archivo: rel,
          linea,
          columna,
          mensaje: "No se permite new Function(...)",
        });
      }
    }

    if (kind === SyntaxKind.EqualsEqualsToken || kind === SyntaxKind.ExclamationEqualsToken) {
      const derechaNull = scanner.lookAhead(() => siguienteSignificativo(scanner) === SyntaxKind.NullKeyword);
      const conNull = prev1.kind === SyntaxKind.NullKeyword || derechaNull;
      if (!conNull) {
        const { linea, columna } = posALineaCol(texto, pos);
        hallazgos.push({
          regla: "sin-doble-igual",
          severidad: "error",
          archivo: rel,
          linea,
          columna,
          mensaje:
            kind === SyntaxKind.EqualsEqualsToken
              ? "No se permite ==; usar ==="
              : "No se permite !=; usar !==",
        });
      }
    }

    if (
      kind === SyntaxKind.ImportKeyword &&
      profundidadLlave === 0 &&
      profundidadParen === 0 &&
      profundidadCorchete === 0 &&
      interpolaciones.length === 0
    ) {
      const clasificado = scanner.lookAhead(() => clasificarImportEstatico(scanner));
      if (clasificado) {
        const previo = importsVistos.get(clasificado.especificador) ?? { valor: false, tipo: false };
        const repetido = clasificado.esTipo ? previo.tipo : previo.valor;
        if (clasificado.esTipo) previo.tipo = true;
        else previo.valor = true;
        importsVistos.set(clasificado.especificador, previo);
        if (repetido) {
          const { linea, columna } = posALineaCol(texto, pos);
          const modo = clasificado.esTipo ? "import type" : "import de valor";
          hallazgos.push({
            regla: "sin-import-duplicado",
            severidad: promover("aviso", estricto),
            archivo: rel,
            linea,
            columna,
            mensaje: `Se repite un ${modo} del módulo "${clasificado.especificador}"`,
          });
        }
      }
    }

    // `sin-catch-vacio` detecta un catch vacío sin comentario explicativo.
    // `catch { /* motivo */ }` es válido: un comentario (de bloque o de línea)
    // dentro del cuerpo cuenta como explicación y no se reporta.
    if (kind === SyntaxKind.CatchKeyword) {
      const saved = scanner.getTokenFullStart();
      scanner.scan();
      let k = scanner.getToken();
      while (k !== SyntaxKind.EndOfFile && (esTriviaWs(k) || esComentario(k))) {
        scanner.scan();
        k = scanner.getToken();
      }
      if (k === SyntaxKind.OpenParenToken) {
        let depth = 1;
        scanner.scan();
        k = scanner.getToken();
        while (k !== SyntaxKind.EndOfFile && depth > 0) {
          if (k === SyntaxKind.OpenParenToken) depth += 1;
          else if (k === SyntaxKind.CloseParenToken) depth -= 1;
          if (depth > 0) {
            scanner.scan();
            k = scanner.getToken();
          }
        }
        if (k === SyntaxKind.CloseParenToken) {
          scanner.scan();
          k = scanner.getToken();
        }
        while (k !== SyntaxKind.EndOfFile && (esTriviaWs(k) || esComentario(k))) {
          scanner.scan();
          k = scanner.getToken();
        }
      }
      if (k === SyntaxKind.OpenBraceToken) {
        scanner.scan();
        k = scanner.getToken();
        while (k !== SyntaxKind.EndOfFile && esTriviaWs(k)) {
          scanner.scan();
          k = scanner.getToken();
        }
        if (k === SyntaxKind.CloseBraceToken) {
          const { linea, columna } = posALineaCol(texto, pos);
          hallazgos.push({
            regla: "sin-catch-vacio",
            severidad: promover("aviso", estricto),
            archivo: rel,
            linea,
            columna,
            mensaje: "catch vacío sin comentario explicativo",
          });
        }
      }
      scanner.resetTokenState(saved);
      scanner.scan();
    }

    if (!esTriviaWs(kind) && !esComentario(kind)) {
      prev2 = prev1;
      prev1 = { kind, text, pos, bloque: tokenBloque };
    } else if (esComentario(kind)) {
      /* comentarios no rompen la secuencia console.log si skipTrivia */
    }
  }
}

function tieneCabecera(texto: string): boolean {
  const lineas = texto.split(/\r?\n/);
  let i = 0;
  if (lineas[0]?.startsWith("#!")) i = 1;
  while (i < lineas.length && lineas[i].trim() === "") i += 1;
  return (lineas[i] ?? "").trimStart().startsWith("/**");
}

function parseTscLine(line: string): {
  archivo: string;
  linea: number;
  columna: number;
  codigo: string;
  texto: string;
} | undefined {
  const m = line.match(/^(.*?)\((\d+),(\d+)\):\s+(error|warning)\s+(TS\d+):\s*(.*)$/);
  if (!m) return undefined;
  return { archivo: m[1], linea: Number(m[2]), columna: Number(m[3]), codigo: m[5], texto: m[6] };
}

function anclaDeTsc(archivos: string[]): string {
  const primero = archivos.find((a) => EXTENSIONES_TS.has(path.extname(a))) ?? archivos[0];
  if (primero === undefined) return "tsc";
  return relArchivo(primero);
}

function archivoTscAnalizado(
  archivoTsc: string,
  archivos: string[],
  fueraDelRepo: boolean,
  conjunto: Set<string>,
): boolean {
  if (fueraDelRepo) return true;
  const abs = path.isAbsolute(archivoTsc) ? archivoTsc : path.resolve(raizRepo, archivoTsc);
  const match = [...conjunto].some((a) => path.resolve(a) === abs || relArchivo(abs) === relArchivo(a));
  if (match || conjunto.size === 0) return true;
  const rel = relArchivo(abs);
  return archivos.some((a) => relArchivo(a) === rel || path.resolve(a) === abs);
}

function correrTsc(
  archivos: string[],
  fueraDelRepo: boolean,
  estricto: boolean,
  hallazgos: Hallazgo[],
): void {
  const tscBin = path.join(raizRepo, "node_modules", ".bin", "tsc");
  const args: string[] = [
    "--noEmit",
    "--pretty",
    "false",
    "--noUnusedLocals",
    "--noUnusedParameters",
    "--noImplicitReturns",
    "--noFallthroughCasesInSwitch",
    "--noImplicitOverride",
  ];
  const conjunto = new Set(archivos.map((a) => path.resolve(a)));
  if (fueraDelRepo) {
    const tsFiles = archivos.filter((a) => EXTENSIONES_TS.has(path.extname(a)));
    if (tsFiles.length === 0) return;
    args.push(
      "--ignoreConfig",
      "--target",
      "ES2022",
      "--module",
      "ESNext",
      "--moduleResolution",
      "Bundler",
      "--strict",
      ...tsFiles,
    );
  } else {
    args.push("-p", "tsconfig.json");
  }

  const r = spawnSync(tscBin, args, {
    cwd: fueraDelRepo ? process.cwd() : raizRepo,
    encoding: "utf8",
  });
  if (r.error) {
    hallazgos.push({
      regla: "ts-estricto",
      severidad: "error",
      archivo: anclaDeTsc(archivos),
      linea: 1,
      columna: 1,
      mensaje: r.error.message,
    });
    return;
  }

  const out = `${r.stdout ?? ""}\n${r.stderr ?? ""}`;
  const base = fueraDelRepo ? process.cwd() : raizRepo;
  let capturados = 0;
  const anotar = (hallazgo: Hallazgo): void => {
    hallazgos.push(hallazgo);
    capturados += 1;
  };
  for (const line of out.split(/\r?\n/)) {
    const p = parseTscLine(line);
    if (p) {
      const abs = path.isAbsolute(p.archivo) ? p.archivo : path.resolve(base, p.archivo);
      const rel = relArchivo(abs);
      if (CODIGOS_TS.has(p.codigo)) {
        if (!archivoTscAnalizado(p.archivo, archivos, fueraDelRepo, conjunto)) continue;
        let sev: Severidad = "error";
        if (!fueraDelRepo && esSrc(rel) && !estricto) sev = "aviso";
        if (fueraDelRepo || esTestsOScripts(rel) || estricto) sev = "error";
        if (esSrc(rel) && !estricto && !fueraDelRepo) sev = "aviso";
        anotar({
          regla: "ts-estricto",
          severidad: sev,
          archivo: rel,
          linea: p.linea,
          columna: p.columna,
          mensaje: `${p.codigo}: ${p.texto}`,
        });
        continue;
      }
      if (
        r.status !== 0 &&
        line.includes(`error ${p.codigo}`) &&
        archivoTscAnalizado(p.archivo, archivos, fueraDelRepo, conjunto)
      ) {
        anotar({
          regla: "ts-estricto",
          severidad: "error",
          archivo: rel,
          linea: p.linea,
          columna: p.columna,
          mensaje: `${p.codigo}: ${p.texto}`,
        });
      }
      continue;
    }
    if (r.status === 0 || r.status === null) continue;
    const suelto = /error (TS\d+)/.exec(line);
    const codigo = suelto?.[1];
    if (codigo === undefined || CODIGOS_TS.has(codigo)) continue;
    const archivoEnLinea = /^(.*?)\(\d+,\d+\):/.exec(line)?.[1];
    if (
      !fueraDelRepo &&
      (archivoEnLinea === undefined || !archivoTscAnalizado(archivoEnLinea, archivos, fueraDelRepo, conjunto))
    ) {
      continue;
    }
    const archivo =
      archivoEnLinea === undefined
        ? anclaDeTsc(archivos)
        : relArchivo(path.isAbsolute(archivoEnLinea) ? archivoEnLinea : path.resolve(base, archivoEnLinea));
    anotar({
      regla: "ts-estricto",
      severidad: "error",
      archivo,
      linea: 1,
      columna: 1,
      mensaje: line.trim(),
    });
  }

  const statusRaro = r.status === null || (r.status !== 0 && r.status !== 1);
  const sinDiagnostico = r.status !== 0 && capturados === 0;
  if (statusRaro || sinDiagnostico) {
    const recorte = out
      .trim()
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter((l) => l.length > 0)
      .slice(0, 6)
      .join(" | ");
    const estado = r.status === null ? "sin código de salida" : `código ${r.status}`;
    hallazgos.push({
      regla: "ts-estricto",
      severidad: "error",
      archivo: anclaDeTsc(archivos),
      linea: 1,
      columna: 1,
      mensaje: recorte.length > 0 ? `tsc terminó con ${estado}: ${recorte}` : `tsc terminó con ${estado}`,
    });
  }
}

function main(): void {
  const { json, estricto, ruta } = parseArgs(process.argv.slice(2));
  const archivos: string[] = [];
  let fueraDelRepo = false;
  if (ruta) {
    const abs = path.isAbsolute(ruta) ? ruta : path.resolve(process.cwd(), ruta);
    fueraDelRepo = !esDentro(raizRepo, abs);
    recogerArchivos(abs, archivos);
  } else {
    for (const d of ["src", "scripts", "tests"]) {
      recogerArchivos(path.join(raizRepo, d), archivos);
    }
  }

  const hallazgos: Hallazgo[] = [];
  for (const a of archivos) {
    let texto: string;
    try {
      texto = fs.readFileSync(a, "utf8");
    } catch {
      continue;
    }
    analizarTexto(a, texto, estricto, hallazgos);
  }

  correrTsc(archivos, fueraDelRepo, estricto, hallazgos);

  const mods: string[] = [];
  if (fueraDelRepo) {
    for (const a of archivos) {
      if (EXTENSIONES_TS.has(path.extname(a))) mods.push(a);
    }
  } else {
    for (const a of archivos) {
      const rel = relArchivo(a);
      if ((rel === "src" || rel.startsWith("src/")) && EXTENSIONES_TS.has(path.extname(a))) {
        mods.push(a);
      }
    }
  }
  let conCabecera = 0;
  let sinCabecera = 0;
  for (const a of mods) {
    let texto: string;
    try {
      texto = fs.readFileSync(a, "utf8");
    } catch {
      continue;
    }
    if (tieneCabecera(texto)) conCabecera += 1;
    else sinCabecera += 1;
  }
  const totalCab = mods.length;
  const porcentaje = totalCab === 0 ? 100 : Math.round((conCabecera / totalCab) * 100);
  if (sinCabecera > 0) {
    hallazgos.push({
      regla: "cobertura-cabeceras",
      severidad: "info",
      archivo: fueraDelRepo ? (ruta ?? ".") : "src",
      linea: 1,
      columna: 1,
      mensaje: `${sinCabecera} módulo(s) sin cabecera /** */`,
    });
  }

  const resumen = { errores: 0, avisos: 0, info: 0 };
  for (const h of hallazgos) {
    if (h.severidad === "error") resumen.errores += 1;
    else if (h.severidad === "aviso") resumen.avisos += 1;
    else resumen.info += 1;
  }

  const resultado = {
    ok: resumen.errores === 0,
    estricto,
    totalArchivos: archivos.length,
    resumen,
    coberturaCabeceras: { total: totalCab, conCabecera, porcentaje },
    hallazgos,
  };

  if (json) {
    process.stdout.write(`${JSON.stringify(resultado)}\n`);
  } else {
    for (const h of hallazgos) {
      process.stdout.write(`${h.severidad} ${h.regla} ${h.archivo}:${h.linea}:${h.columna} ${h.mensaje}\n`);
    }
    process.stdout.write(
      `ok=${resultado.ok} archivos=${resultado.totalArchivos} errores=${resumen.errores} avisos=${resumen.avisos} info=${resumen.info}\n`,
    );
  }
  process.exit(resumen.errores === 0 ? 0 : 1);
}

main();
