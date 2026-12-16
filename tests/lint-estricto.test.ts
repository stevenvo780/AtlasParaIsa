/**
 * Pruebas del linter estricto contra un directorio temporal.
 * Cada caso invoca `scripts/lint-estricto.mts` y lee el JSON de stdout.
 */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

interface Hallazgo {
  regla: string;
  severidad: "error" | "aviso" | "info";
  archivo: string;
  linea: number;
  columna: number;
  mensaje: string;
}

interface Informe {
  ok: boolean;
  estricto: boolean;
  totalArchivos: number;
  resumen: { errores: number; avisos: number; info: number };
  coberturaCabeceras: { total: number; conCabecera: number; porcentaje: number };
  hallazgos: Hallazgo[];
}

interface ResultadoLint {
  codigo: number;
  informe: Informe;
}

interface FalloEjecucion {
  status: number | null;
  stdout?: string | Buffer;
}

const RAIZ = process.cwd();

function esFalloEjecucion(error: unknown): error is FalloEjecucion {
  return typeof error === "object" && error !== null && "status" in error;
}

function textoSalida(stdout: string | Buffer | undefined): string {
  if (typeof stdout === "string") {
    return stdout;
  }
  if (stdout === undefined) {
    return "";
  }
  return stdout.toString("utf8");
}

function lint(dir: string, estricto: boolean): ResultadoLint {
  const args = ["--import", "tsx", "scripts/lint-estricto.mts", "--ruta", dir, "--json"];
  if (estricto) {
    args.push("--estricto");
  }
  try {
    const stdout = execFileSync("node", args, { cwd: RAIZ, encoding: "utf8" });
    return { codigo: 0, informe: JSON.parse(stdout) as Informe };
  } catch (error: unknown) {
    if (!esFalloEjecucion(error)) {
      throw error;
    }
    const codigo = error.status ?? 1;
    return { codigo, informe: JSON.parse(textoSalida(error.stdout)) as Informe };
  }
}

function escribir(dir: string, relativos: Record<string, string>): void {
  for (const [relativo, contenido] of Object.entries(relativos)) {
    const destino = join(dir, relativo);
    mkdirSync(join(destino, ".."), { recursive: true });
    writeFileSync(destino, contenido);
  }
}

function conDirectorio(cuerpo: (dir: string) => void): void {
  const dir = mkdtempSync(join(tmpdir(), "lint-estricto-"));
  try {
    cuerpo(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

function exigirContrato(resultado: ResultadoLint, estricto: boolean, totalArchivos: number): Informe {
  const { codigo, informe } = resultado;
  assert.equal(informe.estricto, estricto);
  assert.equal(informe.totalArchivos, totalArchivos);
  assert.equal(typeof informe.ok, "boolean");
  assert.equal(informe.ok, informe.resumen.errores === 0);
  assert.equal(codigo === 0, informe.resumen.errores === 0);
  const errores = informe.hallazgos.filter((h) => h.severidad === "error").length;
  const avisos = informe.hallazgos.filter((h) => h.severidad === "aviso").length;
  const info = informe.hallazgos.filter((h) => h.severidad === "info").length;
  assert.equal(informe.resumen.errores, errores);
  assert.equal(informe.resumen.avisos, avisos);
  assert.equal(informe.resumen.info, info);
  return informe;
}

function exigirUno(
  informe: Informe,
  regla: string,
  severidad: Hallazgo["severidad"],
  archivo: string,
): Hallazgo {
  const lista = informe.hallazgos.filter((h) => h.regla === regla && h.archivo.endsWith(archivo));
  assert.equal(lista.length, 1);
  const hallazgo = lista[0];
  assert.ok(hallazgo);
  assert.equal(hallazgo.severidad, severidad);
  assert.equal(typeof hallazgo.mensaje, "string");
  assert.ok(hallazgo.mensaje.length > 0);
  assert.ok(hallazgo.linea >= 1);
  assert.ok(hallazgo.columna >= 0);
  return hallazgo;
}

function coincidePorcentaje(conCabecera: number, total: number, porcentaje: number): void {
  assert.ok(total > 0);
  const crudo = (conCabecera * 100) / total;
  const comoEntero = porcentaje === Math.round(crudo);
  const comoReal = Math.abs(porcentaje - crudo) < 0.001;
  assert.ok(comoEntero || comoReal);
}

test("ts-estricto marca variable sin uso y retorno incompleto", () => {
  conDirectorio((dir) => {
    escribir(dir, {
      "sin-uso.ts": ["/**", " * Variable local sin lectura.", " */", "export function conSobra(): number {", "  const sobra = 1;", "  return 1;", "}", ""].join("\n"),
      "retorno.ts": ["/**", " * No todos los caminos devuelven valor.", " */", "export function incompleto(bandera: boolean) {", "  if (bandera) {", "    return 1;", "  }", "}", ""].join("\n"),
    });
    const informe = exigirContrato(lint(dir, false), false, 2);
    assert.equal(informe.ok, false);
    const usos = informe.hallazgos.filter((h) => h.regla === "ts-estricto" && h.archivo.endsWith("sin-uso.ts"));
    const retornos = informe.hallazgos.filter((h) => h.regla === "ts-estricto" && h.archivo.endsWith("retorno.ts"));
    assert.ok(usos.length >= 1);
    assert.ok(retornos.length >= 1);
    assert.ok(usos.every((h) => h.severidad === "error"));
    assert.ok(retornos.every((h) => h.severidad === "error"));
    assert.match(usos.map((h) => h.mensaje).join("\n"), /6133|sin uso|nunca se lee|never read/i);
    assert.match(retornos.map((h) => h.mensaje).join("\n"), /7030|code paths return|no todos los caminos|retorno/i);
  });
});

test("ts-estricto acepta un archivo limpio", () => {
  conDirectorio((dir) => {
    escribir(dir, {
      "limpio.ts": ["/**", " * Modulo sin hallazgos.", " */", "export function listo(): number {", "  return 1;", "}", ""].join("\n"),
    });
    const informe = exigirContrato(lint(dir, false), false, 1);
    assert.equal(informe.ok, true);
    assert.equal(informe.hallazgos.filter((h) => h.regla === "ts-estricto").length, 0);
    assert.equal(informe.resumen.errores, 0);
    assert.equal(informe.coberturaCabeceras.total, 1);
    assert.equal(informe.coberturaCabeceras.conCabecera, 1);
    coincidePorcentaje(1, 1, informe.coberturaCabeceras.porcentaje);
  });
});

test("sin-debugger solo ve el token, no el texto citado", () => {
  conDirectorio((dir) => {
    escribir(dir, {
      "corte.ts": ["/**", " * Punto de corte real.", " */", "export function cortar(): number {", "  debugger;", "  return 1;", "}", ""].join("\n"),
      "cita.ts": ["/**", " * La palabra aparece citada.", " */", "export const texto = \"debugger;\";", "// debugger;", "export const largo = texto.length;", ""].join("\n"),
    });
    const informe = exigirContrato(lint(dir, false), false, 2);
    assert.equal(informe.ok, false);
    exigirUno(informe, "sin-debugger", "error", "corte.ts");
    assert.equal(informe.hallazgos.filter((h) => h.regla === "sin-debugger" && h.archivo.endsWith("cita.ts")).length, 0);
  });
});

test("sin-console-en-mundo distingue metodos, modo y ruta", () => {
  conDirectorio((dir) => {
    escribir(dir, {
      "src/world/ruidoso.ts": [
        "/**",
        " * Trazas de desarrollo dentro del mundo.",
        " */",
        "export function trazar(): void {",
        "  console.log(\"a\");",
        "  console.debug(\"b\");",
        "  console.info(\"c\");",
        "}",
        "",
      ].join("\n"),
      "src/world/permitido.ts": [
        "/**",
        " * Avisos que el modo normal no bloquea.",
        " */",
        "export function avisar(): void {",
        "  console.warn(\"a\");",
        "  console.error(\"b\");",
        "}",
        "",
      ].join("\n"),
      "src/world/citado.ts": [
        "/**",
        " * Apariciones que no son llamadas.",
        " */",
        "export const texto = \"console.log('x')\";",
        "// console.debug(\"no\");",
        "/* console.info(\"no\") */",
        "export function leer(): number {",
        "  return texto.length;",
        "}",
        "",
      ].join("\n"),
      "src/server/ok.ts": [
        "/**",
        " * Fuera del mundo las llamadas no cuentan.",
        " */",
        "export function servir(): void {",
        "  console.log(\"a\");",
        "  console.warn(\"b\");",
        "}",
        "",
      ].join("\n"),
    });
    const normal = exigirContrato(lint(dir, false), false, 4);
    assert.equal(normal.ok, false);
    const ruidosos = normal.hallazgos.filter(
      (h) => h.regla === "sin-console-en-mundo" && h.archivo.endsWith("ruidoso.ts"),
    );
    assert.equal(ruidosos.length, 3);
    assert.ok(ruidosos.every((h) => h.severidad === "error"));
    assert.equal(
      normal.hallazgos.filter((h) => h.regla === "sin-console-en-mundo" && h.archivo.endsWith("permitido.ts")).length,
      2,
    );
    assert.ok(
      normal.hallazgos
        .filter((h) => h.regla === "sin-console-en-mundo" && h.archivo.endsWith("permitido.ts"))
        .every((h) => h.severidad === "aviso"),
    );
    assert.equal(normal.hallazgos.filter((h) => h.archivo.endsWith("citado.ts") && h.regla === "sin-console-en-mundo").length, 0);
    assert.equal(normal.hallazgos.filter((h) => h.archivo.endsWith("ok.ts") && h.regla === "sin-console-en-mundo").length, 0);

    const duro = exigirContrato(lint(dir, true), true, 4);
    assert.equal(duro.ok, false);
    assert.ok(
      duro.hallazgos
        .filter((h) => h.regla === "sin-console-en-mundo" && h.archivo.endsWith("permitido.ts"))
        .every((h) => h.severidad === "error"),
    );
  });
});

test("sin-ts-supresion-ciega exige motivo y endurece @ts-ignore", () => {
  conDirectorio((dir) => {
    const cabecera = (titulo: string, directiva: string): string =>
      ["/**", ` * ${titulo}`, " */", directiva, "export const valor: number = \"texto\";", ""].join("\n");
    escribir(dir, {
      "ignora-ciego.ts": cabecera("Ignore sin motivo.", "// @ts-ignore"),
      "espera-ciego.ts": cabecera("Expectativa sin motivo.", "// @ts-expect-error"),
      "ignora-motivo.ts": cabecera("Ignore con motivo.", "// @ts-ignore motivo"),
      "espera-motivo.ts": cabecera("Expectativa con motivo.", "// @ts-expect-error motivo claro"),
    });
    const normal = exigirContrato(lint(dir, false), false, 4);
    assert.equal(normal.ok, false);
    exigirUno(normal, "sin-ts-supresion-ciega", "error", "ignora-ciego.ts");
    exigirUno(normal, "sin-ts-supresion-ciega", "error", "espera-ciego.ts");
    exigirUno(normal, "sin-ts-supresion-ciega", "aviso", "ignora-motivo.ts");
    assert.equal(
      normal.hallazgos.filter((h) => h.regla === "sin-ts-supresion-ciega" && h.archivo.endsWith("espera-motivo.ts")).length,
      0,
    );

    const duro = exigirContrato(lint(dir, true), true, 4);
    exigirUno(duro, "sin-ts-supresion-ciega", "error", "ignora-motivo.ts");
    assert.equal(
      duro.hallazgos.filter((h) => h.regla === "sin-ts-supresion-ciega" && h.archivo.endsWith("espera-motivo.ts")).length,
      0,
    );
  });
});

test("sin-catch-vacio ignora el catch con un comentario", () => {
  conDirectorio((dir) => {
    escribir(dir, {
      "vacio.ts": ["/**", " * Catch sin cuerpo.", " */", "export function vacio(): number {", "  try {} catch {}", "  return 0;", "}", ""].join("\n"),
      "binding.ts": ["/**", " * Catch con binding sin usar.", " */", "export function conBinding(): number {", "  try {} catch (_e) {}", "  return 0;", "}", ""].join("\n"),
      "nota.ts": ["/**", " * Catch deliberado.", " */", "export function conNota(): number {", "  try {} catch { /* ignorado */ }", "  return 1;", "}", ""].join("\n"),
    });
    const normal = exigirContrato(lint(dir, false), false, 3);
    exigirUno(normal, "sin-catch-vacio", "aviso", "vacio.ts");
    exigirUno(normal, "sin-catch-vacio", "aviso", "binding.ts");
    assert.equal(normal.hallazgos.filter((h) => h.regla === "sin-catch-vacio" && h.archivo.endsWith("nota.ts")).length, 0);
    assert.equal(
      normal.hallazgos.filter((h) => h.regla === "sin-catch-vacio").every((h) => h.severidad === "aviso"),
      true,
    );

    const duro = exigirContrato(lint(dir, true), true, 3);
    exigirUno(duro, "sin-catch-vacio", "error", "vacio.ts");
    exigirUno(duro, "sin-catch-vacio", "error", "binding.ts");
    assert.equal(duro.ok, false);
    assert.equal(duro.hallazgos.filter((h) => h.regla === "sin-catch-vacio" && h.archivo.endsWith("nota.ts")).length, 0);
  });
});

test("sin-crlf es error y sin-espacios-finales cambia con --estricto", () => {
  conDirectorio((dir) => {
    escribir(dir, {
      "crlf.ts": "/**\r\n * Fin de linea de Windows.\r\n */\r\nexport const valor = 1;\r\n",
      "espacios.ts": "/**\n * Espacios al final.\n */\nexport const valor = 1;  \n",
    });
    const normal = exigirContrato(lint(dir, false), false, 2);
    assert.equal(normal.ok, false);
    exigirUno(normal, "sin-crlf", "error", "crlf.ts");
    exigirUno(normal, "sin-espacios-finales", "aviso", "espacios.ts");

    const duro = exigirContrato(lint(dir, true), true, 2);
    assert.equal(duro.ok, false);
    exigirUno(duro, "sin-crlf", "error", "crlf.ts");
    exigirUno(duro, "sin-espacios-finales", "error", "espacios.ts");
  });
});

test("cobertura-cabeceras cuenta la cabecera inicial y emite un info", () => {
  conDirectorio((dir) => {
    escribir(dir, {
      "con.mts": ["#!/usr/bin/env node", "", "/**", " * Cabecera tras el shebang.", " */", "export const conCabecera = 1;", ""].join("\n"),
      "sin.ts": ["export const sinCabecera = 2;", ""].join("\n"),
      "bloque.ts": ["/*", " * Esto no es cabecera de documentacion.", " */", "export const bloque = 3;", ""].join("\n"),
    });
    const informe = exigirContrato(lint(dir, false), false, 3);
    assert.equal(informe.ok, true);
    assert.equal(informe.coberturaCabeceras.total, 3);
    assert.equal(informe.coberturaCabeceras.conCabecera, 1);
    coincidePorcentaje(1, 3, informe.coberturaCabeceras.porcentaje);
    const infos = informe.hallazgos.filter((h) => h.regla === "cobertura-cabeceras");
    assert.equal(infos.length, 1);
    const info = infos[0];
    assert.ok(info);
    assert.equal(info.severidad, "info");
    assert.equal(informe.resumen.info, 1);
    assert.equal(informe.resumen.errores, 0);
  });
});

test("lint-permitir sin-console-en-mundo exige motivo y vale en comentario de línea o de bloque", () => {
  conDirectorio((dir) => {
    const modulo = (titulo: string, cuerpo: string[]): string =>
      ["/**", ` * ${titulo}`, " */", ...cuerpo, ""].join("\n");
    escribir(dir, {
      "src/world/con-motivo.ts": modulo("La directiva con motivo apaga el hallazgo.", [
        "export function mismaLinea(): void {",
        "  console.log(\"a\"); // lint-permitir sin-console-en-mundo: diagnostico de hardware",
        "}",
        "export function lineaAnterior(): void {",
        "  // lint-permitir sin-console-en-mundo: respaldo que debe quedar",
        "  console.log(\"b\");",
        "}",
        "export function bloqueMisma(): void {",
        "  console.log(\"c\"); /* lint-permitir sin-console-en-mundo: sonda de disco */",
        "}",
        "export function bloqueAnterior(): void {",
        "  /* lint-permitir sin-console-en-mundo: lectura de sensor */",
        "  console.log(\"d\");",
        "}",
      ]),
      "src/world/sin-motivo.ts": modulo("Sin motivo el hallazgo sigue.", [
        "export function vacio(): void {",
        "  // lint-permitir sin-console-en-mundo:",
        "  console.log(\"e\");",
        "}",
        "export function espacios(): void {",
        "  // lint-permitir sin-console-en-mundo:   ",
        "  console.log(\"f\");",
        "}",
        "export function sinDosPuntos(): void {",
        "  // lint-permitir sin-console-en-mundo",
        "  console.log(\"g\");",
        "}",
      ]),
    });
    for (const estricto of [false, true]) {
      const informe = exigirContrato(lint(dir, estricto), estricto, 2);
      assert.equal(informe.ok, false);
      assert.equal(
        informe.hallazgos.filter((h) => h.regla === "sin-console-en-mundo" && h.archivo.endsWith("con-motivo.ts")).length,
        0,
      );
      const sinMotivo = informe.hallazgos.filter(
        (h) => h.regla === "sin-console-en-mundo" && h.archivo.endsWith("sin-motivo.ts"),
      );
      assert.equal(sinMotivo.length, 3);
      assert.ok(sinMotivo.every((h) => h.severidad === "error"));
    }
  });
});

test("sin-var solo marca la declaración, no la cita, el acceso ni la clave", () => {
  conDirectorio((dir) => {
    escribir(dir, {
      "declara.ts": [
        "/**",
        " * Declaración con var.",
        " */",
        "export function conVar(): number {",
        "  var x = 1;",
        "  return x;",
        "}",
        "",
      ].join("\n"),
      "otras.ts": [
        "/**",
        " * Formas que no son una declaración var.",
        " */",
        "export function otras(): number {",
        "  let a = 1;",
        "  const b = 2;",
        "  const citado = \"var x = 1\";",
        "  const obj = { var: 1 };",
        "  return a + b + citado.length + obj.var;",
        "}",
        "",
      ].join("\n"),
    });
    const informe = exigirContrato(lint(dir, false), false, 2);
    assert.equal(informe.ok, false);
    exigirUno(informe, "sin-var", "error", "declara.ts");
    assert.equal(informe.hallazgos.filter((h) => h.regla === "sin-var" && h.archivo.endsWith("otras.ts")).length, 0);
    assert.equal(informe.hallazgos.filter((h) => h.regla === "ts-estricto").length, 0);
  });
});

test("sin-eval-o-new-function distingue la llamada del nombre citado o accedido", () => {
  conDirectorio((dir) => {
    escribir(dir, {
      "peligro.ts": [
        "/**",
        " * eval y new Function.",
        " */",
        "export function peligros(): unknown {",
        "  const porEval = eval(\"1\");",
        "  const porNew = new Function(\"return 1\");",
        "  return [porEval, porNew];",
        "}",
        "",
      ].join("\n"),
      "seguro.ts": [
        "/**",
        " * Nombre, acceso, cita y Function sin new.",
        " */",
        "export function eval(): void {}",
        "export function seguro(): unknown {",
        "  const obj = { eval: (codigo: string): number => codigo.length };",
        "  const citado = \"eval('1')\";",
        "  const sinNew = Function;",
        "  return [obj.eval(\"1\"), citado, sinNew];",
        "}",
        "",
      ].join("\n"),
    });
    const normal = exigirContrato(lint(dir, false), false, 2);
    const avisos = normal.hallazgos.filter((h) => h.regla === "sin-eval-o-new-function" && h.archivo.endsWith("peligro.ts"));
    assert.equal(avisos.length, 2);
    assert.ok(avisos.every((h) => h.severidad === "aviso"));
    assert.equal(normal.hallazgos.filter((h) => h.regla === "sin-eval-o-new-function" && h.archivo.endsWith("seguro.ts")).length, 0);
    const reservado = normal.hallazgos.filter((h) => h.regla === "ts-estricto");
    assert.equal(reservado.length, 1);
    assert.equal(reservado[0]?.severidad, "error");
    assert.match(reservado[0]?.mensaje ?? "", /TS1215/);
    assert.equal(normal.ok, false);

    const duro = exigirContrato(lint(dir, true), true, 2);
    const errores = duro.hallazgos.filter((h) => h.regla === "sin-eval-o-new-function" && h.archivo.endsWith("peligro.ts"));
    assert.equal(errores.length, 2);
    assert.ok(errores.every((h) => h.severidad === "error"));
    assert.equal(duro.hallazgos.filter((h) => h.regla === "sin-eval-o-new-function" && h.archivo.endsWith("seguro.ts")).length, 0);
    assert.equal(duro.ok, false);
  });
});

test("sin-bom-utf8 marca solo el archivo que empieza por BOM", () => {
  conDirectorio((dir) => {
    escribir(dir, {
      "con-bom.ts": "\uFEFF/**\n * Archivo con BOM.\n */\nexport const valor = 1;\n",
      "sin-bom.ts": "/**\n * Archivo UTF-8 sin BOM.\n */\nexport const valor = 2;\n",
    });
    const informe = exigirContrato(lint(dir, false), false, 2);
    assert.equal(informe.ok, false);
    const hallazgo = exigirUno(informe, "sin-bom-utf8", "error", "con-bom.ts");
    assert.equal(hallazgo.linea, 1);
    assert.equal(hallazgo.columna, 1);
    assert.equal(informe.hallazgos.filter((h) => h.regla === "sin-bom-utf8" && h.archivo.endsWith("sin-bom.ts")).length, 0);
    assert.equal(informe.hallazgos.filter((h) => h.regla === "ts-estricto").length, 0);
  });
});

test("sin-import-duplicado solo repite el mismo modo del mismo módulo", () => {
  conDirectorio((dir) => {
    escribir(dir, {
      "valor.ts": [
        "/**",
        " * Dos imports de valor del mismo módulo.",
        " */",
        "import { a } from \"./mod.js\";",
        "import { b } from \"./mod.js\";",
        "export const suma = Number(a) + Number(b);",
        "",
      ].join("\n"),
      "tipo.ts": [
        "/**",
        " * Dos imports de tipo del mismo módulo.",
        " */",
        "import type { A } from \"./tipos.js\";",
        "import type { B } from \"./tipos.js\";",
        "export function ambos(x: A, y: B): void {",
        "  void x;",
        "  void y;",
        "}",
        "",
      ].join("\n"),
      "mixto.ts": [
        "/**",
        " * Tipo y valor, import dinámico, import.meta y default llamado type.",
        " */",
        "import type { A } from \"./mix.js\";",
        "import { valor } from \"./mix.js\";",
        "import type from \"./x.js\";",
        "export const meta = import.meta.url;",
        "export async function cargar(): Promise<unknown> {",
        "  return import(\"./x.js\");",
        "}",
        "export function usar(dato: A): unknown {",
        "  return [valor, dato, type, meta];",
        "}",
        "",
      ].join("\n"),
      "mod.ts": ["/**", " * Módulo de valor.", " */", "export const a = 1;", "export const b = 2;", ""].join("\n"),
      "tipos.ts": ["/**", " * Módulo de tipos.", " */", "export type A = number;", "export type B = string;", ""].join("\n"),
      "mix.ts": ["/**", " * Tipo y valor.", " */", "export type A = number;", "export const valor = 1;", ""].join("\n"),
      "x.ts": ["/**", " * Default llamado type.", " */", "const type = 1;", "export default type;", ""].join("\n"),
    });
    const normal = exigirContrato(lint(dir, false), false, 7);
    exigirUno(normal, "sin-import-duplicado", "aviso", "valor.ts");
    exigirUno(normal, "sin-import-duplicado", "aviso", "tipo.ts");
    assert.equal(normal.hallazgos.filter((h) => h.regla === "sin-import-duplicado" && h.archivo.endsWith("mixto.ts")).length, 0);
    assert.equal(normal.hallazgos.filter((h) => h.regla === "ts-estricto").length, 0);

    const duro = exigirContrato(lint(dir, true), true, 7);
    exigirUno(duro, "sin-import-duplicado", "error", "valor.ts");
    exigirUno(duro, "sin-import-duplicado", "error", "tipo.ts");
    assert.equal(duro.hallazgos.filter((h) => h.regla === "sin-import-duplicado" && h.archivo.endsWith("mixto.ts")).length, 0);
    assert.equal(duro.ok, false);
  });
});

test("sin-doble-igual permite ===, !==, null y el texto de una plantilla", () => {
  conDirectorio((dir) => {
    escribir(dir, {
      "laxo.ts": [
        "/**",
        " * Igualdad y desigualdad laxas.",
        " */",
        "export function igual(a: number, b: number): boolean {",
        "  return a == b;",
        "}",
        "export function distinto(a: number, b: number): boolean {",
        "  return a != b;",
        "}",
        "",
      ].join("\n"),
      "fino.ts": [
        "/**",
        " * Comparaciones que la regla deja pasar.",
        " */",
        "export function finas(a: number | null, b: number | null): boolean {",
        "  const texto = `texto != ${a}`;",
        "  return a === b && a !== b && a == null && a != null && null == a && null != a && texto.length >= 0;",
        "}",
        "",
      ].join("\n"),
    });
    const informe = exigirContrato(lint(dir, false), false, 2);
    assert.equal(informe.ok, false);
    const laxos = informe.hallazgos.filter((h) => h.regla === "sin-doble-igual" && h.archivo.endsWith("laxo.ts"));
    assert.equal(laxos.length, 2);
    assert.ok(laxos.every((h) => h.severidad === "error"));
    assert.equal(informe.hallazgos.filter((h) => h.regla === "sin-doble-igual" && h.archivo.endsWith("fino.ts")).length, 0);
    assert.equal(informe.hallazgos.filter((h) => h.regla === "ts-estricto").length, 0);
  });
});

test("un regex tras un bloque no esconde el import duplicado y la división de un objeto sigue", () => {
  conDirectorio((dir) => {
    escribir(dir, {
      "tras-bloque.ts": [
        "/**",
        " * El regex pegado al cierre del if no debe tragarse el import de abajo.",
        " */",
        "import { a } from \"./mod.js\";",
        "export function prueba(ok: boolean): boolean {",
        "  if (ok) { f(); } /=x{/.test(a);",
        "  return true;",
        "}",
        "function f(): void {}",
        "import { b } from \"./mod.js\";",
        "export const extra = b;",
        "",
      ].join("\n"),
      "division.ts": [
        "/**",
        " * `{ a: 1 } / 2` es división: el `/` no puede comerse el import de la misma línea.",
        " */",
        "import { a } from \"./mod.js\";",
        "export const n = { a: 1 } / 2; import { b } from \"./mod.js\";",
        "export const usa = Number(a) + Number(b) + n;",
        "",
      ].join("\n"),
    });
    const informe = exigirContrato(lint(dir, false), false, 2);
    exigirUno(informe, "sin-import-duplicado", "aviso", "tras-bloque.ts");
    exigirUno(informe, "sin-import-duplicado", "aviso", "division.ts");
  });
});

test("ts-estricto falla si el archivo no compila", () => {
  conDirectorio((dir) => {
    escribir(dir, {
      "roto.ts": ["/**", " * Error de sintaxis que tsc debe reportar.", " */", "export const roto = ;", ""].join("\n"),
    });
    const resultado = lint(dir, false);
    const informe = exigirContrato(resultado, false, 1);
    assert.equal(informe.ok, false);
    assert.equal(resultado.codigo, 1);
    const hallados = informe.hallazgos.filter((h) => h.regla === "ts-estricto" && h.severidad === "error");
    assert.ok(hallados.some((h) => h.archivo.endsWith("roto.ts")));
    assert.ok(hallados.every((h) => h.severidad === "error"));
  });
});
