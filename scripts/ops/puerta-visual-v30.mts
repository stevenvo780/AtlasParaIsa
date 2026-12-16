/**
 * Puerta visual V30: con Playwright mide solapes, recortes y lienzo libre del HUD en escritorio, tableta y móvil.
 * CLI: `npx tsx scripts/ops/puerta-visual-v30.mts --url <http://…> [--password <pass>] --salida <dir> [--libre-movil 75] [--espera-ms 3000]`.
 * Escribe PNG e `informe-visual.json` en `--salida`; no toca el mundo, solo el navegador contra la URL dada.
 */
import { chromium, type Page } from '@playwright/test';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const SELECTORES = ['#hud-telemetry', '.game-top', '.game-clock', '.game-actions', '#world-minimap',
  '.world-coordinates', '#heat-legend', '.camera-controls', '.dvr-bar', '.world-navigation',
  '#population-drawer', '#inspector-drawer', '#stats-drawer', '.hud-surface'] as const;
const ESTADO_CONSOLA = 'escritorio-consola-maximizada';
const CAJAS_CONSOLA = ['.game-top', '#stats-drawer', '.dvr-bar', '.world-navigation'];
const RENDIMIENTO_MAXIMIZADO = '#game.consola-max #stats-drawer.is-consola-active #stats-tab-performance[aria-selected="true"]';

interface Opciones { url: string; password?: string; salida: string; libreMovil: number; esperaMs: number }

function argumentos(argv: string[]): Opciones {
  const r: Record<string, string> = {};
  for (let i = 0; i < argv.length; i++) {
    const flag = argv[i]!;
    if (!['--url', '--password', '--salida', '--libre-movil', '--espera-ms'].includes(flag))
      throw new Error(`Opción desconocida: ${flag}`);
    const value = argv[++i];
    if (!value || value.startsWith('--')) throw new Error(`Falta el valor de ${flag}.`);
    if (r[flag] !== undefined) throw new Error(`Opción repetida: ${flag}`);
    r[flag] = value;
  }
  if (!r['--url'] || !r['--salida'])
    throw new Error('Uso: npx tsx scripts/ops/puerta-visual-v30.mts --url <http://…> --password <pass> --salida <dir> [--libre-movil 75] [--espera-ms 3000]');
  const libreMovil = r['--libre-movil'] !== undefined ? Number(r['--libre-movil']) : 75;
  if (!Number.isFinite(libreMovil) || libreMovil < 0 || libreMovil > 100) throw new Error('--libre-movil debe estar entre 0 y 100.');
  return { url: r['--url'], password: r['--password'], salida: r['--salida'], libreMovil,
    esperaMs: r['--espera-ms'] !== undefined ? Math.max(0, Number(r['--espera-ms']) || 0) : 3000 };
}

interface Caja { selector: string; indice: number; etiqueta: string; x: number; y: number; ancho: number; alto: number }
interface Medicion { cajas: Caja[]; solapes: Array<{ a: string; b: string; area: number }>;
  cortadas: Array<{ caja: string; motivo: string }>; recortesInternos: Array<{ caja: string; motivo: string }>;
  lienzoLibrePorcentaje: number | null; cargandoVisible: boolean;
  centro: { porcentajeCubierto: number; invasoras: string[] };
  consolaMaximizada?: { rendimientoActivo: boolean; anchoPorcentaje: number | null;
    cajasAusentes: string[]; lienzoDisplay: string | null; lienzoVisible: boolean } }

async function medir(page: Page, medirConsola: boolean): Promise<Medicion> {
  // tsx/esbuild serializa las funciones con el auxiliar `__name`: defínelo en la página.
  await page.evaluate('globalThis.__name = globalThis.__name || ((f) => f)');
  return page.evaluate(({ selectores, cajasConsola, rendimientoMaximizado }) => {
    const vistos = new Set<Element>();
    const cajas: Array<Caja & { el: Element }> = [];
    for (const selector of selectores) {
      document.querySelectorAll(selector).forEach((el, indice) => {
        if (vistos.has(el)) return;
        const rect = el.getBoundingClientRect();
        const estilo = getComputedStyle(el);
        if (rect.width <= 0 || rect.height <= 0 || estilo.display === 'none'
          || estilo.visibility === 'hidden' || Number(estilo.opacity) === 0) return;
        vistos.add(el);
        cajas.push({ selector, indice, etiqueta: el.id ? `#${el.id}` : `.${String(el.className).trim().split(/\s+/).join('.')}`,
          x: rect.x, y: rect.y, ancho: rect.width, alto: rect.height, el });
      });
    }
    const nombre = (c: Caja) => `${c.etiqueta} (${c.selector}[${c.indice}])`;
    const solapes: Medicion['solapes'] = [];
    for (let i = 0; i < cajas.length; i++) for (let j = i + 1; j < cajas.length; j++) {
      const a = cajas[i]!, b = cajas[j]!;
      const parConsola = cajasConsola.includes(a.selector) && cajasConsola.includes(b.selector);
      if (!parConsola && (a.el.contains(b.el) || b.el.contains(a.el))) continue;
      const ox = Math.min(a.x + a.ancho, b.x + b.ancho) - Math.max(a.x, b.x);
      const oy = Math.min(a.y + a.alto, b.y + b.alto) - Math.max(a.y, b.y);
      if (ox > 0 && oy > 0 && ox * oy > (parConsola ? 0 : 4))
        solapes.push({ a: nombre(a), b: nombre(b), area: Math.round(ox * oy * 100) / 100 });
    }
    const cortadas = cajas.filter(c => c.x < -0.5 || c.y < -0.5
      || c.x + c.ancho > innerWidth + 0.5 || c.y + c.alto > innerHeight + 0.5)
      .map(c => ({ caja: nombre(c), motivo: `x=${Math.round(c.x)} y=${Math.round(c.y)} `
        + `ancho=${Math.round(c.ancho)} alto=${Math.round(c.alto)} viewport=${innerWidth}×${innerHeight}` }));
    // Recorte interno: contenido que la propia caja esconde con overflow, sin
    // invadir a otra caja (p. ej. la tarjeta «Cultiv…» truncada en #hud-telemetry).
    const recortesInternos: Medicion['recortesInternos'] = [];
    for (const c of cajas) {
      const estilo = getComputedStyle(c.el);
      if (estilo.overflowX !== 'visible' || estilo.overflowY !== 'visible' || estilo.overflow !== 'visible') {
        if (c.el.scrollWidth > c.el.clientWidth + 1)
          recortesInternos.push({ caja: nombre(c), motivo: `scrollWidth ${c.el.scrollWidth} > clientWidth ${c.el.clientWidth} (overflow-x: ${estilo.overflowX})` });
        if (c.el.scrollHeight > c.el.clientHeight + 1)
          recortesInternos.push({ caja: nombre(c), motivo: `scrollHeight ${c.el.scrollHeight} > clientHeight ${c.el.clientHeight} (overflow-y: ${estilo.overflowY})` });
      }
      const cont = c.el.getBoundingClientRect();
      for (const hijo of c.el.children) {
        const hr = (hijo as Element).getBoundingClientRect();
        if (hr.width > 0 && (hr.right > cont.right + 1 || hr.bottom > cont.bottom + 1))
          recortesInternos.push({ caja: nombre(c), motivo: `hijo ${(hijo as Element).id ? `#${(hijo as Element).id}` : (hijo as Element).tagName.toLowerCase()} excede la caja (right ${Math.round(hr.right)} > ${Math.round(cont.right)} o bottom ${Math.round(hr.bottom)} > ${Math.round(cont.bottom)})` });
      }
    }
    let lienzoLibrePorcentaje: number | null = null;
    const canvas = document.querySelector('#landscape');
    if (canvas) {
      const r = canvas.getBoundingClientRect();
      if (r.width > 0 && r.height > 0) {
        const recortes = cajas.map(c => ({ x0: Math.max(c.x, r.x), y0: Math.max(c.y, r.y),
          x1: Math.min(c.x + c.ancho, r.x + r.width), y1: Math.min(c.y + c.alto, r.y + r.height) }))
          .filter(c => c.x1 > c.x0 && c.y1 > c.y0);
        const xs = [...new Set(recortes.flatMap(c => [c.x0, c.x1]))].sort((a, b) => a - b);
        const ys = [...new Set(recortes.flatMap(c => [c.y0, c.y1]))].sort((a, b) => a - b);
        let cubierto = 0;
        for (let i = 0; i + 1 < xs.length; i++) for (let j = 0; j + 1 < ys.length; j++) {
          const mx = (xs[i]! + xs[i + 1]!) / 2, my = (ys[j]! + ys[j + 1]!) / 2;
          if (recortes.some(c => mx >= c.x0 && mx < c.x1 && my >= c.y0 && my < c.y1))
            cubierto += (xs[i + 1]! - xs[i]!) * (ys[j + 1]! - ys[j]!);
        }
        lienzoLibrePorcentaje = Math.round((1 - cubierto / (r.width * r.height)) * 10000) / 100;
      }
    }
    // Ventana central del lienzo (30%–70% en X e Y): ahí viven S e I en el
    // canvas; una caja HUD que la invada los tapa aunque no solape a otra caja.
    const cx0 = innerWidth * 0.3, cx1 = innerWidth * 0.7, cy0 = innerHeight * 0.3, cy1 = innerHeight * 0.7;
    const invasoras: string[] = [];
    let cubiertoCentro = 0;
    const recortesCentro = cajas.map(c => ({ nombre: nombre(c), x0: Math.max(c.x, cx0), y0: Math.max(c.y, cy0),
      x1: Math.min(c.x + c.ancho, cx1), y1: Math.min(c.y + c.alto, cy1) }))
      .filter(c => c.x1 > c.x0 && c.y1 > c.y0);
    for (const r of recortesCentro) if (!invasoras.includes(r.nombre)) invasoras.push(r.nombre);
    const xsC = [...new Set(recortesCentro.flatMap(c => [c.x0, c.x1]))].sort((a, b) => a - b);
    const ysC = [...new Set(recortesCentro.flatMap(c => [c.y0, c.y1]))].sort((a, b) => a - b);
    for (let i = 0; i + 1 < xsC.length; i++) for (let j = 0; j + 1 < ysC.length; j++) {
      const mx = (xsC[i]! + xsC[i + 1]!) / 2, my = (ysC[j]! + ysC[j + 1]!) / 2;
      if (recortesCentro.some(c => mx >= c.x0 && mx < c.x1 && my >= c.y0 && my < c.y1))
        cubiertoCentro += (xsC[i + 1]! - xsC[i]!) * (ysC[j + 1]! - ysC[j]!);
    }
    const centro = { porcentajeCubierto: Math.round((cubiertoCentro / ((cx1 - cx0) * (cy1 - cy0))) * 10000) / 100, invasoras };
    const cargandoEl = document.getElementById('map-loading');
    const cargandoVisible = Boolean(cargandoEl && !cargandoEl.hidden && getComputedStyle(cargandoEl).display !== 'none'
      && getComputedStyle(cargandoEl).visibility !== 'hidden' && Number(getComputedStyle(cargandoEl).opacity) > 0);
    const medicion: Medicion = { cajas: cajas.map(({ el: _el, ...c }) => c), solapes, cortadas, recortesInternos,
      lienzoLibrePorcentaje, cargandoVisible, centro };
    if (cajasConsola.length) {
      const consola = cajas.find(c => c.selector === '#stats-drawer');
      const estiloLienzo = canvas && getComputedStyle(canvas);
      medicion.consolaMaximizada = {
        rendimientoActivo: document.querySelector(rendimientoMaximizado) !== null,
        anchoPorcentaje: consola ? consola.ancho / innerWidth * 100 : null,
        cajasAusentes: cajasConsola.filter(selector => !cajas.some(c => c.selector === selector)),
        lienzoDisplay: estiloLienzo?.display ?? null,
        lienzoVisible: Boolean(estiloLienzo && estiloLienzo.display !== 'none' && estiloLienzo.visibility === 'visible'
          && Number(estiloLienzo.opacity) > 0 && lienzoLibrePorcentaje !== null),
      };
    }
    return medicion;
  }, { selectores: SELECTORES, cajasConsola: medirConsola ? CAJAS_CONSOLA : [], rendimientoMaximizado: RENDIMIENTO_MAXIMIZADO });
}

async function capturar(page: Page, salida: string, nombre: string) {
  const medicion = await medir(page, nombre === ESTADO_CONSOLA);
  const arrancaMaximizada = nombre.endsWith('-inicial') ? await page.locator('#game').evaluate(el => el.classList.contains('consola-max')) : undefined;
  const fichero = `${nombre}.png`;
  await page.screenshot({ path: join(salida, fichero) });
  return { nombre, captura: fichero, viewport: page.viewportSize(), arrancaMaximizada, ...medicion };
}

async function intentar(accion: () => Promise<unknown>): Promise<boolean> {
  try { await accion(); return true; } catch { return false; }
}

export async function puertaVisualV30(opciones: Opciones) {
  const salida = resolve(opciones.salida);
  mkdirSync(salida, { recursive: true });
  const errores: string[] = [];
  const browser = await chromium.launch();
  try {
    const context = await browser.newContext();
    const page = await context.newPage();
    page.on('console', m => { if (m.type() === 'error') errores.push(`consola: ${m.text()}`); });
    page.on('pageerror', e => errores.push(`página: ${e.message}`));
    await page.goto(opciones.url, { waitUntil: 'domcontentloaded', timeout: 60_000 });
    if (await page.locator('#password').count()) {
      if (!opciones.password) throw new Error('La instancia pide contraseña y no se pasó --password.');
      await page.fill('#password', opciones.password);
      await page.locator('#login-form button[type="submit"], #login-form .entry-submit').first().click();
    }
    await page.waitForSelector('#landscape', { timeout: 60_000 });
    await intentar(() => page.waitForSelector('#map-loading', { state: 'hidden', timeout: 60_000 }));
    await page.waitForTimeout(opciones.esperaMs);
    const estados: Array<Awaited<ReturnType<typeof capturar>>> = [];
    const irA = async (ancho: number, alto: number) => { await page.setViewportSize({ width: ancho, height: alto }); await page.waitForTimeout(600); };

    await irA(1440, 900);
    estados.push(await capturar(page, salida, 'escritorio-1440x900-inicial'));
    await intentar(async () => { await page.click('#zoom-in', { timeout: 2000 }); await page.waitForTimeout(400); });
    estados.push(await capturar(page, salida, 'escritorio-1440x900-primer-plano'));
    await intentar(async () => { for (let i = 0; i < 3; i++) await page.click('#zoom-out', { timeout: 2000 }); await page.waitForTimeout(400); });
    estados.push(await capturar(page, salida, 'escritorio-1440x900-zoom-out'));
    await intentar(async () => {
      await page.click('#population-toggle', { timeout: 2000 }); await page.waitForTimeout(500);
      const primero = page.locator('#population-list button, #population-list [role="button"]').first();
      if (await primero.count()) await primero.click({ timeout: 2000 });
      await page.waitForTimeout(500);
    });
    estados.push(await capturar(page, salida, 'escritorio-1440x900-ficha-abierta'));

    // Cada viewport nuevo arranca limpio: sin cajones abiertos del estado anterior.
    const limpio = async (ancho: number, alto: number) => {
      await page.setViewportSize({ width: ancho, height: alto });
      // Primera visita: sin memoria de visita, cajones restaurados ni tarjeta de regreso.
      await page.evaluate('localStorage.clear(); sessionStorage.clear()');
      await page.reload({ waitUntil: 'domcontentloaded' });
      await page.waitForSelector('#landscape', { timeout: 60_000 });
      await intentar(() => page.waitForSelector('#map-loading', { state: 'hidden', timeout: 60_000 }));
      await page.waitForTimeout(Math.max(1500, opciones.esperaMs));
    };
    await limpio(768, 1024);
    estados.push(await capturar(page, salida, 'tableta-768x1024-inicial'));
    await limpio(390, 844);
    estados.push(await capturar(page, salida, 'movil-390x844-inicial'));

    const fallos: string[] = [];
    await limpio(1440, 900);
    try {
      await page.locator('#stats-toggle').click({ timeout: 5000 });
      await page.getByRole('tab', { name: 'Rendimiento', exact: true }).click({ timeout: 5000 });
      await page.locator('#stats-drawer').getByRole('button', { name: 'Maximizar', exact: true }).click({ timeout: 5000 });
      await page.locator(RENDIMIENTO_MAXIMIZADO).waitFor({ state: 'visible', timeout: 5000 });
    } catch (error) {
      fallos.push(`${ESTADO_CONSOLA}: no se pudo abrir Mundo › Rendimiento y maximizar (${String(error)})`);
    }
    estados.push(await capturar(page, salida, ESTADO_CONSOLA));

    const movil = estados.find(e => e.nombre === 'movil-390x844-inicial');
    for (const e of estados) {
      if (e.cargandoVisible) fallos.push(`${e.nombre}: pantalla de carga #map-loading todavía visible`);
      if (e.arrancaMaximizada) fallos.push(`${e.nombre}: Modo Consola maximizado al arrancar`);
      for (const s of e.solapes) fallos.push(`${e.nombre}: solape ${s.a} × ${s.b} (${s.area} px²)`);
      for (const c of e.cortadas) fallos.push(`${e.nombre}: caja cortada ${c.caja} (${c.motivo})`);
      for (const r of e.recortesInternos) fallos.push(`${e.nombre}: recorte interno ${r.caja} (${r.motivo})`);
      if ((e.nombre === 'escritorio-1440x900-inicial' || e.nombre === 'movil-390x844-inicial') && e.centro.porcentajeCubierto > 5)
        fallos.push(`${e.nombre}: ventana central cubierta ${e.centro.porcentajeCubierto}% > 5% por ${e.centro.invasoras.join(', ')}`);
      if (e.consolaMaximizada) {
        const consola = e.consolaMaximizada;
        if (!consola.rendimientoActivo) fallos.push(`${e.nombre}: Rendimiento no está en modo consola maximizada`);
        for (const selector of consola.cajasAusentes) fallos.push(`${e.nombre}: caja obligatoria ${selector} no visible`);
        if (consola.anchoPorcentaje === null || consola.anchoPorcentaje < 90)
          fallos.push(`${e.nombre}: ancho de consola ${consola.anchoPorcentaje ?? 'sin dato'}% < 90% del viewport`);
        if (!consola.lienzoVisible)
          fallos.push(`${e.nombre}: lienzo #landscape no visible (display: ${consola.lienzoDisplay ?? 'sin dato'})`);
      }
    }
    if (movil && (movil.lienzoLibrePorcentaje === null || movil.lienzoLibrePorcentaje < opciones.libreMovil))
      fallos.push(`movil-390x844-inicial: lienzo libre ${movil.lienzoLibrePorcentaje ?? 'sin dato'}% < ${opciones.libreMovil}%`);
    for (const error of errores) fallos.push(error);
    const informe = { url: opciones.url, umbralLibreMovil: opciones.libreMovil, estados, erroresConsolaPagina: errores,
      pasa: fallos.length === 0, fallos };
    writeFileSync(join(salida, 'informe-visual.json'), `${JSON.stringify(informe, null, 2)}\n`, 'utf8');
    return informe;
  } finally { await browser.close(); }
}

async function main(): Promise<void> {
  const informe = await puertaVisualV30(argumentos(process.argv.slice(2)));
  process.stdout.write(`${JSON.stringify({ pasa: informe.pasa, fallos: informe.fallos }, null, 2)}\n`);
  if (!informe.pasa) process.exitCode = 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main().catch(error => { process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`); process.exitCode = 1; });
}
