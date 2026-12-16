/**
 * Puerta V34: levanta un servidor temporal y, con Playwright, contrasta el DOM de la UI contra el oráculo de APIs.
 * CLI: `npx tsx scripts/ops/puerta-verdad-ui-v34.mts [--puerto <1..65535>] [--lote-minimo <N>] [--salida <JSON>]`.
 * Recorre 1440×900 y 390×844, Historia y borde vivo; el informe va a `--salida` o a stdout y el proceso sale en 1 si no pasa.
 */
import { chromium, type Page } from '@playwright/test';
import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { setTimeout as esperar } from 'node:timers/promises';
import { pathToFileURL } from 'node:url';
import type { ChunkResp, Nivel } from '../../src/shared/cinta.js';
import type { AnimalView, SaludServidor, Viewport } from '../../src/shared/types.js';
import { conServidorTemporal } from './servidor-temporal-v34.mjs';
import { auditarFuentes, cerrarCobertura, FRESCURA_ORACULO, leerEvidencia, leerFotograma, type EvidenciaUI,
  type MarcaFuente, type MuestraCliente } from './verdad-ui-oraculo-v34.mjs';

const METRICAS = ['hz', 'paso', 'p95', 'proyeccion', 'rss', 'instantanea', 'guardado', 'tick', 'recargas'];
const RUTAS = ['/health', '/api/motor', '/api/cinta/meta', '/api/world', '/api/whispers'] as const;
const PANELES = ['[data-panel-motor]', '#panel-salud [data-panel-salud]', '[data-panel-servidor]', '[data-panel-cinta]', '[data-navegador]'];
const FUENTES_POR_RECORRIDO = [
  'health.tick', 'health.ultimoGuardado', 'health.ultimoTickGuardado', 'health.recargas', 'health.gpuPercepcion.estado',
  'motor.hz', 'motor.ocupacion', 'motor.gpuPercepcion.estado', 'motor.gpuPercepcion.addonCargado', 'motor.gpuPercepcion.loteMinimo',
  'cinta.bytes', 'cinta.topeBytes', 'cinta.paginasDormidas', 'cinta.formatoColumnar', 'cinta.bloqueL0', 'cinta.cuantizada',
];
const VISTAS = [
  ['life', 'Vida'], ['land', 'Paisaje'], ['technology', 'Oficios'], ['materia', 'Materia'], ['communities', 'Comunidades'],
] as const;
const MUERTOS = /El servidor todavía no envió el resumen de fertilidad|Química algebraica universal|Contador legado|El servidor no envió el desglose por fases con este estado|El servidor informó cero tarjetas|Colas del buzón/i;
const FASES_LEGADAS = /^(maintainRegions|ecologia|kernel|fauna|personas|encuentros|demografia|comunidades|reproduccion|checkpoint|muestreo|save|broadcast)(?:\s+\d[\d,.]*\s*ms)?$/;
const MEDIDAS_FALSAS = {
  cero: /(?<![\d.,<])0(?:[,.]0+)?\s*(?:ms\b|Hz\b|%)/i,
  sinDato: /\bsin datos?\b/i,
  guion: /(?:^|[\s(])—(?=$|[\s).,;:!?])/,
};
const VISTAS_ESPERADAS = 60;
type PulsoDvr = { en: number; cabeza: number; fotograma: number };

/** Las trazas detalladas de Playwright pueden contener la cookie de sesión temporal. */
const mensajeError = (error: unknown): string => (error instanceof Error ? error.message : String(error)).split('\n')[0]!;

function observarCabezal() {
  const pulsos: PulsoDvr[] = [];
  Object.defineProperty(window, '__cabezalAuditoriaV34', { value: pulsos });
  setInterval(() => {
    const rango = document.querySelector<HTMLInputElement>('[data-dvr-range]');
    if (!rango) return;
    pulsos.push({ en: Date.now(), cabeza: Number(rango.max), fotograma: rango.valueAsNumber });
    if (pulsos.length > 16) pulsos.shift();
  }, 250);
}

function opciones() {
  const flags = new Map<string, string>();
  for (let i = 2; i < process.argv.length; i += 2) {
    const [flag, valor] = process.argv.slice(i, i + 2);
    if (!['--puerto', '--lote-minimo', '--salida'].includes(flag!) || !valor || valor.startsWith('--') || flags.has(flag!))
      throw new Error('Uso: puerta-verdad-ui-v34.mts [--puerto <1..65535>] [--lote-minimo <N>] [--salida <JSON>]');
    flags.set(flag!, valor);
  }
  const puerto = flags.has('--puerto') ? Number(flags.get('--puerto')) : undefined;
  const loteMinimo = Number(flags.get('--lote-minimo') ?? '256');
  if (!Number.isSafeInteger(loteMinimo) || loteMinimo < 1) throw new Error('--lote-minimo debe ser un entero positivo.');
  if (puerto !== undefined && (!Number.isInteger(puerto) || puerto < 1 || puerto > 65535)) throw new Error('--puerto fuera de rango.');
  return { puerto, loteMinimo, salida: flags.get('--salida') };
}

async function esperarMundo(url: string, signal: AbortSignal): Promise<SaludServidor> {
  const limite = Date.now() + 480_000;
  let salud: SaludServidor | undefined;
  while (Date.now() < limite) {
    signal.throwIfAborted();
    const respuesta = await fetch(url + '/health', { signal: AbortSignal.any([signal, AbortSignal.timeout(12_000)]) });
    salud = await respuesta.json() as SaludServidor;
    if (respuesta.ok && salud.tick > 2000 && (salud.ultimoTickGuardado ?? 0) > 0 && (salud.ultimoGuardado ?? 0) > 0) return salud;
    await esperar(750, undefined, { signal });
  }
  throw new Error('El mundo temporal no alcanzó >2000 pasos y un guardado durable. Último paso: ' + (salud?.tick ?? '?'));
}

function observarRed(page: Page) {
  const erroresJS: string[] = [], erroresHTTP: string[] = [], erroresRed: string[] = [];
  const cancelacionesCamara: string[] = [];
  const muestras: MuestraCliente[] = [];
  let fauna: readonly AnimalView[] = [];
  page.on('pageerror', e => erroresJS.push(e.message));
  page.on('console', m => { if (m.type() === 'error') erroresJS.push(m.text()); });
  page.on('requestfailed', req => {
    const ruta = new URL(req.url()).pathname;
    const causa = req.failure()?.errorText ?? 'desconocida';
    if (causa === 'net::ERR_ABORTED' && ['/api/cinta/chunk', '/api/cinta/detalle', '/api/world'].includes(ruta)) cancelacionesCamara.push(ruta);
    else erroresRed.push(req.method() + ' ' + ruta + ': ' + causa);
  });
  page.on('response', res => {
    const url = new URL(res.url());
    if (res.status() >= 400) erroresHTTP.push(res.request().method() + ' ' + url.pathname + ': ' + res.status());
    if (!res.ok()) return;
    if (url.pathname === '/api/cinta/chunk') {
      void res.json().then((trozo: ChunkResp) => { fauna = trozo.baseFrame?.animals ?? fauna; }).catch(() => undefined);
    }
    const ruta = RUTAS.find(r => r === url.pathname);
    if (!ruta) return;
    const en = Date.now();
    void res.json().then(cuerpo => {
      muestras.push({ ruta, cuerpo, en });
      const anteriores = muestras.filter(muestra => muestra.ruta === ruta);
      if (anteriores.length > 24) muestras.splice(muestras.indexOf(anteriores[0]!), 1);
    }).catch(() => undefined); // una lectura cancelada se registra en requestfailed
  });
  return { muestras, erroresJS, erroresHTTP, erroresRed, cancelacionesCamara, fauna: () => fauna };
}

type Red = ReturnType<typeof observarRed>;

async function leerDOM(page: Page, selector: string) {
  return page.locator(selector).evaluate(root => {
    const visible = (el: Element) => {
      const estilo = getComputedStyle(el);
      return el.getClientRects().length > 0 && estilo.visibility === 'visible';
    };
    const marcas = [...root.querySelectorAll<HTMLElement>('[data-fuente]')].filter(visible).map((el): MarcaFuente => ({
      fuente: el.dataset.fuente!,
      texto: el.innerText,
      valor: el.querySelector('strong')?.innerText,
      cero: el.dataset.ceroLegitimo === 'true',
      vivo: el.dataset.vivo === 'true',
      atributos: Object.fromEntries([...el.attributes].filter(a => a.name.startsWith('data-') || a.name === 'aria-label').map(a => [a.name, a.value])),
    }));
    const textos: Array<{ texto: string; contexto?: string; cero: boolean; noAplica: boolean }> = [];
    const recorrido = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    while (recorrido.nextNode()) {
      const el = recorrido.currentNode.parentElement;
      const texto = recorrido.currentNode.textContent?.trim();
      if (el && texto && visible(el)) textos.push({ texto,
        contexto: el.parentElement?.firstChild?.textContent?.trim().slice(0, 100),
        cero: !!el.closest('[data-cero-legitimo="true"]'), noAplica: !!el.closest('[data-no-aplica="true"]') });
    }
    const sello = root.querySelector<HTMLElement>('.stats-scope');
    const paso = /paso ([\d.\s]+)/i.exec(sello?.textContent ?? '')?.[1]?.replace(/\D/g, '');
    const cinta = document.querySelector<HTMLInputElement>('[data-dvr-range]');
    const historial = (window as Window & { __cabezalAuditoriaV34?: PulsoDvr[] }).__cabezalAuditoriaV34 ?? [];
    return {
      en: Date.now(), tick: paso ? Number(paso) : null, marcas, textos, textoVisible: (root as HTMLElement).innerText,
      fotograma: sello?.dataset.fotograma,
      tickReproductor: cinta?.valueAsNumber, tickCabeza: cinta ? Number(cinta.max) : undefined,
      historial,
      metricas: [...root.querySelectorAll<HTMLElement>('[data-metrica]')].filter(visible).map(el => el.dataset.metrica!),
    };
  });
}

async function geometria(page: Page) {
  return page.evaluate(() => {
    const scroll = document.querySelector('#stats-scroll')!;
    const consola = document.querySelector('#stats-drawer')!;
    const caja = consola.getBoundingClientRect();
    const max = consola.classList.contains('is-consola-active') && !!consola.closest('#game.consola-max');
    const rect = (sel: string) => document.querySelector(sel)!.getBoundingClientRect();
    const lienzo = document.querySelector('#landscape')!;
    const top = rect('.game-top'), dvr = rect('#dvr-bar'), nav = rect('.world-navigation');
    const hechos = [...document.querySelectorAll('#panel-salud .stats-facts > span')].map(el => el.getBoundingClientRect());
    const area = (a: DOMRect, b: DOMRect) => Math.max(0, Math.min(a.right, b.right) - Math.max(a.left, b.left))
      * Math.max(0, Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top));
    const solapesSalud = hechos.flatMap((a, i) => hechos.slice(i + 1).filter(b => area(a, b) > 0)).length;
    return {
      scrollWidth: scroll.scrollWidth, clientWidth: scroll.clientWidth,
      desbordePx: Math.max(0, scroll.scrollWidth - scroll.clientWidth), hechos: hechos.length, solapesSalud, max,
      anchoPx: caja.width, anchoPorcentaje: 100 * caja.width / innerWidth,
      entreBarras: caja.top >= top.bottom && caja.bottom <= Math.min(dvr.top, nav.top),
      canvasVisible: getComputedStyle(lienzo).display !== 'none' && getComputedStyle(lienzo).visibility === 'visible'
        && lienzo.getBoundingClientRect().width > 0 && lienzo.getBoundingClientRect().height > 0,
    };
  });
}

async function abrirRendimiento(page: Page, maximizada: boolean) {
  await page.locator('#stats-toggle').click();
  await page.locator('#stats-tab-performance').click();
  for (const selector of [...PANELES, '[data-motor-gpu-percepcion]', '[data-panel-cinta] [data-cinta-tamano]', '[data-metrica="guardado"]'])
    await page.locator(selector).waitFor({ state: 'visible' });
  if (maximizada) await page.locator('#stats-drawer [data-consola-toggle]').click();
}

function lecturaDinamica(dom: Awaited<ReturnType<typeof leerDOM>>, api: EvidenciaUI) {
  const valor = (fuente: string) => dom.marcas.find(marca => marca.fuente === fuente)?.valor ?? null;
  const proyeccionMs = dom.marcas.find(marca => marca.fuente === 'api.world.performance.projectionMs')?.atributos?.['data-proyeccion-ms'];
  return {
    en: dom.en,
    api: {
      hz: api.motor?.hz ?? null, tick: api.health.tick, proyeccion: api.world.performance?.projectionMs ?? null,
      bytes: api.cinta?.bytes ?? null, ultimoTickGuardado: api.health.ultimoTickGuardado ?? null,
    },
    ui: {
      hz: valor('motor.hz'), tick: valor('health.tick'), proyeccion: valor('api.world.performance.projectionMs'),
      proyeccionMs: proyeccionMs ? Number(proyeccionMs) : null,
      bytes: valor('cinta.bytes'), guardado: valor('health.ultimoGuardado'),
    },
  };
}

async function medirDinamica(page: Page, url: string, signal: AbortSignal) {
  const tomar = async () => {
    await page.locator('#stats-drawer [data-modo="presente"]').waitFor({ state: 'attached', timeout: 60_000 });
    await page.locator('[data-fuente="api.world.performance.projectionMs"]').waitFor({ state: 'visible', timeout: 60_000 });
    const [api, dom] = await Promise.all([leerEvidencia(page.request, url), leerDOM(page, '#stats-scroll')]);
    return lecturaDinamica(dom, api);
  };
  const t0 = await tomar();
  const lecturas = [t0];
  const cambio = (a: unknown, b: unknown) => a !== null && b !== null && a !== b;
  for (let intento = 0; intento < 4; intento++) {
    await esperar(5500, undefined, { signal });
    const t1 = await tomar();
    lecturas.push(t1);
    const cambia = {
      hz: cambio(t0.api.hz, t1.api.hz) && cambio(t0.ui.hz, t1.ui.hz),
      tick: t1.api.tick > t0.api.tick && cambio(t0.ui.tick, t1.ui.tick),
      proyeccion: cambio(t0.api.proyeccion, t1.api.proyeccion) && cambio(t0.ui.proyeccionMs, t1.ui.proyeccionMs),
      persistencia: (cambio(t0.api.bytes, t1.api.bytes) && cambio(t0.ui.bytes, t1.ui.bytes))
        || (cambio(t0.api.ultimoTickGuardado, t1.api.ultimoTickGuardado) && cambio(t0.ui.guardado, t1.ui.guardado)),
    };
    if (Object.values(cambia).every(Boolean) || intento === 3) return { intervaloMs: t1.en - t0.en, lecturas, cambia };
  }
  throw new Error('No se pudo medir el movimiento en Borde vivo');
}

function registrarGPU(dom: Awaited<ReturnType<typeof leerDOM>>, api: EvidenciaUI, loteMinimo: number) {
  const motor = api.motor?.gpuPercepcion ?? null, salud = api.health.gpuPercepcion ?? null;
  const errores: string[] = [];
  const campos = (base: string) => Object.fromEntries(dom.marcas.filter(m => m.fuente.startsWith(base + '.'))
    .map(m => [m.fuente.slice(base.length + 1), m.fuente.endsWith('.estado') ? m.texto : m.valor]));
  const ui = { motor: campos('motor.gpuPercepcion'), salud: campos('health.gpuPercepcion') };
  for (const [panel, gpu] of [['Motor', motor], ['Salud', salud]] as const) {
    if (gpu?.addonCargado !== true || gpu.dispositivo !== 0 || gpu.loteMinimo !== loteMinimo)
      errores.push(panel + ': el oráculo no confirmó addon cargado, dispositivo 0 y el umbral solicitado.');
    if (loteMinimo === 1 && (gpu?.estado !== 'ok' || !gpu.vramBytes || !gpu.aceptadas))
      errores.push(panel + ': el oráculo no confirmó estado ok, VRAM positiva y trabajo aceptado.');
    if (loteMinimo !== 1 && gpu?.estado !== 'reposo' && gpu?.estado !== 'ok')
      errores.push(panel + ': la percepción no está activa ni en reposo.');
  }
  if (!ui.motor.estado || ui.motor.addonCargado !== 'Sí' || !ui.salud.estado)
    errores.push('Motor o Salud no muestra el estado de la GPU 0 nativa medido por la API.');
  if (loteMinimo === 1) {
    for (const [panel, datos] of Object.entries(ui)) {
      if (!datos.estado?.includes('GPU 0') || !/activ/i.test(datos.estado)) errores.push(panel + ': falta GPU 0 activa en UI.');
      for (const campo of ['vramBytes', 'aceptadas'])
        if (!datos[campo] || !/[1-9]/.test(datos[campo])) errores.push(panel + ': falta ' + campo + ' positivo en UI.');
    }
  }
  return { motor, salud, ui, errores };
}

async function auditarVista(page: Page, url: string, red: Red, selector: string, etiqueta: string, historico: boolean) {
  const [antes, dom] = await Promise.all([leerEvidencia(page.request, url), leerDOM(page, selector)]);
  if (!dom.textos.length) throw new Error(`${etiqueta} no tiene texto visible para auditar.`);
  const despues = await leerEvidencia(page.request, url);
  const marco: { camara?: Viewport | null; nivel?: Nivel | null; epoca?: number | null } = dom.fotograma ? JSON.parse(dom.fotograma) : {};
  const fotograma = dom.tick !== null && dom.marcas.some(m => m.fuente.startsWith('world.'))
    ? await leerFotograma(page.request, url, dom.tick, {
      camara: marco.camara ?? undefined, nivel: marco.nivel ?? undefined, epoca: marco.epoca ?? undefined,
    }) : undefined;
  const oraculo = auditarFuentes(dom.marcas, antes, despues, { historico, etiqueta, fotograma, muestras: red.muestras, vista: selector,
    capturadaEn: dom.en, tickVisto: dom.tick ?? undefined, tickReproductor: dom.tickReproductor, tickCabeza: dom.tickCabeza,
    pulsosDvr: dom.historial });
  const rendimiento = selector === '#stats-scroll';
  const hallazgos = [
    ...(dom.textoVisible.match(new RegExp(MUERTOS, 'gi')) ?? []),
    ...dom.textos.filter(({ texto, cero, noAplica }) => MEDIDAS_FALSAS.sinDato.test(texto)
      || (!cero && MEDIDAS_FALSAS.cero.test(texto)) || (!noAplica && MEDIDAS_FALSAS.guion.test(texto))
      || (rendimiento && FASES_LEGADAS.test(texto))).map(({ texto, contexto }) => contexto && contexto !== texto ? `${texto} [${contexto}]` : texto),
  ];
  const metricas = Object.fromEntries(METRICAS.map(m => [m, dom.metricas.filter(actual => actual === m).length]));
  const duplicadas = rendimiento ? Object.keys(metricas).filter(m => metricas[m]! > 1) : [];
  return { dom, api: despues, reporte: { vista: etiqueta, tickFotograma: dom.tick, capturaEn: dom.en,
    oraculoDesde: antes.tomadaDesde, oraculoHasta: despues.tomadaHasta,
    marcas: dom.marcas.length, metricas: rendimiento ? metricas : undefined,
    hallazgos: [...new Set(hallazgos)], duplicadas, oraculo } };
}

type ReporteVista = Awaited<ReturnType<typeof auditarVista>>['reporte'];

async function inspeccionarAnimal(page: Page, url: string, red: Red, maximizada: boolean, historico: boolean, tick: number | null) {
  const retrato = page.locator('#inspector-section-now .animal-portrait');
  const lista = page.locator('#population-list');
  const individuo = lista.locator('[data-animal]').first();
  if (historico) {
    if (!(await individuo.isVisible())) {
      if (tick === null) throw new Error('Falta el paso de Historia para buscar fauna.');
      const coords = await page.locator('#camera-coordinates').innerText();
      const [x, y] = coords.split(',').map(Number);
      if (x === undefined || y === undefined || !Number.isFinite(x) || !Number.isFinite(y)) throw new Error('Faltan las coordenadas de la cámara.');
      const vista = await leerFotograma(page.request, url, tick, {
        camara: { x: x - 144, y: y - 108, width: 288, height: 216 },
      });
      const animal = vista.animals?.slice().sort((a, b) =>
        Math.hypot(a.x - x, a.y - y) - Math.hypot(b.x - x, b.y - y))[0];
      if (!animal) throw new Error('El fotograma histórico no tiene fauna en el entorno de la cámara.');
      if (maximizada) await page.locator('#population-drawer [data-consola-toggle]').click();
      await page.locator('[data-close="population"]').click();
      await page.locator('#layers-toggle').click();
      await page.locator('#tile-x').fill(String(Math.floor(animal.x)));
      await page.locator('#tile-y').fill(String(Math.floor(animal.y)));
      await page.locator('#tile-form button[type="submit"]').click();
      await page.locator('[data-close="inspector"]').click();
      await page.locator('#population-toggle').click();
    }
    await individuo.click();
  } else {
    // En vivo Vidas muestra rebaños. El clic abre un individuo situado a menos de dos casillas del grupo.
    const rebanos = lista.locator('[data-directory-kind="herd"]');
    const abiertos = new Map<string, number>();
    for (let intento = 0; intento < 12 && !(await retrato.isVisible()); intento++) {
      if (!(await lista.isVisible())) await page.locator('#population-toggle').click();
      if (await individuo.isVisible()) {
        // El directorio puede sustituir la lista local justo cuando se confirma el Borde vivo.
        await individuo.click({ timeout: 1500 }).catch(() => undefined);
        if (await retrato.isVisible()) break;
      }
      const filas = await rebanos.evaluateAll(els => els.map(el => {
        const datos = (el as HTMLElement).dataset;
        return { especie: datos.directorySpecies!, x: Number(datos.directoryX), y: Number(datos.directoryY) };
      }));
      const fauna = red.fauna();
      const dist = (f: typeof filas[number]) => fauna.reduce((d, a) => a.species === f.especie
        ? Math.min(d, Math.hypot(a.x - f.x, a.y - f.y)) : d, Infinity);
      const orden = filas.map((fila, i) => ({ i, distancia: dist(fila), clave: JSON.stringify(fila) }))
        .sort((a, b) => a.distancia - b.distancia);
      const objetivo = orden.find(f => (abiertos.get(f.clave) ?? 0) < 2) ?? orden[0];
      if (objetivo && await lista.isVisible()) {
        abiertos.set(objetivo.clave, (abiertos.get(objetivo.clave) ?? 0) + 1);
        await rebanos.nth(objetivo.i).click({ timeout: 1500 }).catch(() => undefined);
      }
      if (!(await retrato.isVisible())) await page.waitForTimeout(1000);
    }
  }
  await retrato.waitFor();
  if (maximizada && !(await page.locator('#inspector-drawer.is-consola-active').count()))
    await page.locator('#inspector-drawer [data-consola-toggle]').click();
}

async function recorrer(page: Page, url: string, red: Red, historico: boolean, maximizada: boolean, loteMinimo: number, signal: AbortSignal) {
  const vistas: ReporteVista[] = [], fallos: string[] = [];
  const resultado: { vistas: ReporteVista[]; fallos: string[]; geometria?: Awaited<ReturnType<typeof geometria>>;
    gpu?: ReturnType<typeof registrarGPU>; dinamica?: Awaited<ReturnType<typeof medirDinamica>> } = { vistas, fallos };
  const auditar = async (selector: string, etiqueta: string) => {
    const r = await auditarVista(page, url, red, selector, etiqueta, historico);
    vistas.push(r.reporte);
    if (r.reporte.hallazgos.length) fallos.push(etiqueta + ': ' + r.reporte.hallazgos.join(' | '));
    if (r.reporte.duplicadas.length) fallos.push(etiqueta + ': métricas duplicadas ' + r.reporte.duplicadas.join(', '));
    for (const error of r.reporte.oraculo.errores) fallos.push(etiqueta + ': ' + error);
    return r;
  };
  try {
    await abrirRendimiento(page, maximizada);
    const banda = page.locator('#stats-drawer [data-modo-banda]');
    await banda.and(page.locator('[data-modo="' + (historico ? 'historia' : 'presente') + '"]')).waitFor({ state: 'attached', timeout: 60_000 });
    if (!historico) {
      await page.locator('[data-fuente="api.world.performance.projectionMs"]').waitFor({ state: 'visible' });
      if (loteMinimo === 1) {
        await page.locator('[data-motor-gpu-percepcion][data-estado="ok"]').waitFor({ timeout: 60_000 });
        await page.locator('[data-fuente="health.gpuPercepcion.vramBytes"]').waitFor({ timeout: 60_000 });
      }
    }
    const rendimiento = await auditar('#stats-scroll', 'Rendimiento');
    const g = resultado.geometria = await geometria(page);
    if (g.desbordePx || !g.hechos || g.solapesSalud) fallos.push('Salud desborda o solapa hechos: ' + JSON.stringify(g));
    if (maximizada && (!g.max || g.anchoPorcentaje < 90 || !g.entreBarras || !g.canvasVisible))
      fallos.push('Consola maximizada fuera de geometría: ' + JSON.stringify(g));
    if (!historico) {
      resultado.gpu = registrarGPU(rendimiento.dom, rendimiento.api, loteMinimo);
      fallos.push(...resultado.gpu.errores);
      resultado.dinamica = await medirDinamica(page, url, signal);
      if (resultado.dinamica.intervaloMs < 5000 || !Object.values(resultado.dinamica.cambia).every(Boolean))
        fallos.push('Los datos críticos de Borde vivo no se actualizaron en API y DOM: ' + JSON.stringify(resultado.dinamica.cambia));
    }
    for (const [tab, nombre] of VISTAS) {
      await page.locator('#stats-tab-' + tab).click();
      await page.locator('#stats-content[data-stats-tab="' + tab + '"] .stats-scope').waitFor();
      if (tab === 'life' && !historico) {
        await page.locator('#stats-content [data-fuente="whispers.total"]').filter({ hasText: 'leído en el paso' }).waitFor({ timeout: 60_000 });
      }
      await auditar('#stats-content', nombre);
    }
    if (maximizada) await page.locator('#stats-drawer [data-consola-tab="population"]').click();
    else {
      await page.locator('[data-close="stats"]').click();
      await page.locator('#population-toggle').click();
    }
    await page.locator('[data-population="people"]').click();
    await page.locator('#population-list [data-person]').first().waitFor();
    await auditar('#population-drawer', 'Vidas');
    await page.locator('#population-list [data-person]').first().click();
    await page.locator('#inspector-section-now .game-person-heading').waitFor();
    await auditar('#inspector-drawer', 'Inspector · persona');
    if (maximizada) await page.locator('#inspector-drawer [data-consola-tab="population"]').click();
    else {
      await page.locator('[data-close="inspector"]').click();
      if (!(await page.locator('#population-drawer').isVisible())) await page.locator('#population-toggle').click();
    }
    await page.locator('[data-population="animals"]').click();
    await inspeccionarAnimal(page, url, red, maximizada, historico, rendimiento.dom.tick);
    await auditar('#inspector-drawer', 'Inspector · animal');
    if (maximizada) await page.locator('#inspector-drawer [data-consola-toggle]').click();
    if (await page.locator('[data-close="inspector"]').isVisible()) await page.locator('[data-close="inspector"]').click();
    if (await page.locator('[data-close="population"]').isVisible()) await page.locator('[data-close="population"]').click();
    await page.locator('[data-dvr-mas]').click();
    await page.locator('[data-dvr-cinta] [data-cinta-tamano]').waitFor();
    await auditar('#dvr-popover', 'DVR ⋯');
    const cobertura = cerrarCobertura(vistas.map(v => v.oraculo));
    const observadas = new Set(cobertura.observados);
    for (const fuente of FUENTES_POR_RECORRIDO) {
      if (!observadas.has(fuente)) fallos.push('Falta una marca verificada en el recorrido: ' + fuente);
    }
    if (!cobertura.observados.some(fuente => /^cinta\.niveles\.\d\.bytes$/.test(fuente)))
      fallos.push('DVR ⋯ Telemetría no verificó ningún nivel de la cinta.');
  } catch (e) { fallos.push(mensajeError(e)); }
  return resultado;
}

type Recorrido = Awaited<ReturnType<typeof recorrer>>;

export async function puertaVerdadUI({ puerto, loteMinimo }: Pick<ReturnType<typeof opciones>, 'puerto' | 'loteMinimo'>) {
  const fallos: string[] = [];
  const recorridos: Array<Recorrido & { viewport: string; modo: string; presentacion: string;
    erroresJS: string[]; erroresHTTP: string[]; erroresRed: string[]; cancelacionesCamara: string[] }> = [];
  let arranque: { tick: number; ultimoTickGuardado?: number; ultimoGuardado?: number | null } | undefined;
  let chromiumVersion: string | undefined;
  try {
    await conServidorTemporal({ puerto, loteMinimo }, async ({ url, password, signal }) => {
      const salud = await esperarMundo(url, signal);
      arranque = { tick: salud.tick, ultimoTickGuardado: salud.ultimoTickGuardado, ultimoGuardado: salud.ultimoGuardado };
      const browser = await chromium.launch();
      chromiumVersion = browser.version();
      const cerrar = () => { void browser.close(); };
      signal.addEventListener('abort', cerrar, { once: true });
      try {
        for (const [width, height, maximizada] of [[1440, 900, false], [1440, 900, true], [390, 844, false]] as const) {
          for (const historico of [true, false]) {
            signal.throwIfAborted();
            const viewport = width + '×' + height, modo = historico ? 'Historia' : 'Borde vivo', presentacion = maximizada ? 'Consola maximizada' : 'Cajón';
            const context = await browser.newContext({ viewport: { width, height }, hasTouch: width === 390, isMobile: width === 390 });
            const page = await context.newPage();
            page.setDefaultTimeout(15_000);
            // El auxiliar que tsx/esbuild inserta en las funciones serializadas por Playwright.
            await page.addInitScript('globalThis.__name = (f) => f');
            await page.addInitScript(observarCabezal);
            const red = observarRed(page);
            let resultado: Recorrido = { vistas: [], fallos: [] };
            try {
              await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 60_000 });
              await page.locator('#password').fill(password);
              await page.locator('#login-form button[type="submit"]').click();
              await page.locator('#map-loading').waitFor({ state: 'hidden', timeout: 60_000 });
              await page.locator('[data-dvr-range]').waitFor({ timeout: 60_000 });
              if (historico) {
                const pausa = page.locator('[data-dvr-play][aria-pressed="true"]');
                if (await pausa.isVisible()) await pausa.click();
              } else {
                if (!(await page.locator('[data-dvr-live]').isVisible())) await page.locator('[data-dvr-plegar]').click();
                await page.locator('[data-dvr-live]').click();
                await page.locator('[data-dvr-live][aria-pressed="true"]').waitFor({ timeout: 60_000 });
              }
              resultado = await recorrer(page, url, red, historico, maximizada, loteMinimo, signal);
            } catch (e) { resultado.fallos.push(mensajeError(e)); }
            const { erroresJS, erroresHTTP, erroresRed, cancelacionesCamara } = red;
            recorridos.push({ viewport, modo, presentacion, ...resultado, erroresJS: [...erroresJS],
              erroresHTTP: [...erroresHTTP], erroresRed: [...erroresRed], cancelacionesCamara: [...cancelacionesCamara] });
            const etiqueta = [viewport, presentacion, modo].join(' · ');
            for (const f of [...resultado.fallos, ...erroresJS, ...erroresHTTP, ...erroresRed]) fallos.push(etiqueta + ': ' + f);
            await context.close();
          }
        }
      } finally {
        signal.removeEventListener('abort', cerrar);
        await browser.close();
      }
    });
  } catch (e) { fallos.push(mensajeError(e)); }
  const cobertura = cerrarCobertura(recorridos.flatMap(r => r.vistas.map(v => v.oraculo)));
  fallos.push(...cobertura.errores);
  const vistasListaNegra = { auditadas: recorridos.reduce((n, r) => n + r.vistas.length, 0), esperadas: VISTAS_ESPERADAS };
  if (vistasListaNegra.auditadas !== vistasListaNegra.esperadas)
    fallos.push(`Lista negra: se auditaron ${vistasListaNegra.auditadas}/${vistasListaNegra.esperadas} vistas.`);
  const hallazgosListaNegra = recorridos.reduce((n, r) => n + r.vistas.reduce((m, v) => m + v.hallazgos.length, 0), 0);
  const detalle = recorridos.map(r => ({ ...r, vistas: r.vistas.map(v => ({
    ...v, oraculo: { observados: v.oraculo.observados, errores: v.oraculo.errores },
  })) }));
  return { fecha: new Date().toISOString(), perfil: 'v24 + v32, 16 dueños, GPU 0, almacenamiento temporal',
    loteMinimo, chromiumVersion, arranque, frescuraOraculo: FRESCURA_ORACULO, recorridos: detalle, cobertura,
    vistasListaNegra, hallazgosListaNegra, pasa: fallos.length === 0, fallos };
}

async function main() {
  const config = opciones();
  const informe = await puertaVerdadUI(config);
  const json = JSON.stringify(informe, null, 2) + '\n';
  if (config.salida) {
    await mkdir(dirname(resolve(config.salida)), { recursive: true });
    await writeFile(config.salida, json, 'utf8');
  } else process.stdout.write(json);
  process.exitCode = informe.pasa ? 0 : 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main().catch(error => { process.stderr.write(String(error) + '\n'); process.exitCode = 1; });
}
