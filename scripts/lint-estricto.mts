#!/usr/bin/env node
import * as fs from "node:fs";
import * as path from "node:path";
import { spawnSync } from "node:child_process";
import { LanguageVariant, SyntaxKind } from "typescript/unstable/ast";
import { createScanner } from "typescript/unstable/ast/scanner";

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

function extraerDirectivaTs(texto: string): { dir: string; resto: string } | undefined {
  const m = texto.match(/@ts-(ignore|nocheck|expect-error)(\s+.*)?/);
  if (!m) return undefined;
  const dir = `@ts-${m[1]}`;
  const resto = (m[2] ?? "").trim();
  return { dir, resto };
}

function analizarTexto(archivoAbs: string, texto: string, estricto: boolean, hallazgos: Hallazgo[]): void {
  const rel = relArchivo(archivoAbs);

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
  let prev1 = { kind: SyntaxKind.Unknown, text: "", pos: 0 };
  let prev2 = { kind: SyntaxKind.Unknown, text: "", pos: 0 };

  while (true) {
    const kind = scanner.scan();
    if (kind === SyntaxKind.EndOfFile) break;
    const end = scanner.getTokenEnd();
    if (end <= prevEnd) {
      if (prevEnd + 1 >= texto.length) break;
      scanner.resetTokenState(prevEnd + 1);
      prevEnd += 1;
      continue;
    }
    prevEnd = end;
    const text = scanner.getTokenText();
    const pos = scanner.getTokenStart();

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
            mensaje: "catch vacío",
          });
        }
      }
      scanner.resetTokenState(saved);
      scanner.scan();
    }

    if (!esTriviaWs(kind) && !esComentario(kind)) {
      prev2 = prev1;
      prev1 = { kind, text, pos };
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
  const out = `${r.stdout ?? ""}\n${r.stderr ?? ""}`;
  for (const line of out.split(/\r?\n/)) {
    const p = parseTscLine(line);
    if (!p) continue;
    if (!CODIGOS_TS.has(p.codigo)) continue;
    const abs = path.isAbsolute(p.archivo) ? p.archivo : path.resolve(fueraDelRepo ? process.cwd() : raizRepo, p.archivo);
    if (!fueraDelRepo) {
      const match = [...conjunto].some((a) => path.resolve(a) === abs || relArchivo(abs) === relArchivo(a));
      if (!match && conjunto.size > 0) {
        const rel = relArchivo(abs);
        const ok = archivos.some((a) => relArchivo(a) === rel || path.resolve(a) === abs);
        if (!ok) continue;
      }
    }
    const rel = relArchivo(abs);
    let sev: Severidad = "error";
    if (!fueraDelRepo && esSrc(rel) && !estricto) sev = "aviso";
    if (fueraDelRepo || esTestsOScripts(rel) || estricto) sev = "error";
    if (esSrc(rel) && !estricto && !fueraDelRepo) sev = "aviso";
    hallazgos.push({
      regla: "ts-estricto",
      severidad: sev,
      archivo: rel,
      linea: p.linea,
      columna: p.columna,
      mensaje: `${p.codigo}: ${p.texto}`,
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
