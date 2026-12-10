/**
 * V23 · V1 — extremo a extremo en Chromium, a tamaño de escritorio (1440×900) y de móvil (390×844), con el cliente
 * de verdad servido por Vite y el servidor sustituido por respuestas con la forma de los contratos: `/api/motor`
 * con `TelemetriaMotor`, `/health`, el directorio y la ficha a demanda por el socket. Una prueba por elemento:
 * indicador de salud, panel «Motor», barra de escucha y red de comunidades (grafo en Mundo y aristas en el mapa).
 * Con `V23_CAPTURAS=<directorio>` guarda una captura de cada elemento en cada tamaño.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { chromium, expect, type Browser, type Page } from '@playwright/test';
import { createBrowserTestServer as createServer } from './lib/vite.js';
import { createWorld, projectWorld } from '../src/world/index.js';
import type { CommunityView, PersonDetail, WorldView } from '../src/shared/types.js';
import type { WorldDirectoryResponse } from '../src/shared/worldmap.js';
import type { TelemetriaRecibida } from '../src/client/panel-motor.js';
import type { SaludVisible } from '../src/client/salud-view.js';

const CAPTURAS = process.env.V23_CAPTURAS;
const TAMANOS = [['escritorio', 1440, 900], ['movil', 390, 844]] as const;
const cultura = { sharing: .6, stewardship: .5, openness: .4 };

/** El mundo inicial de la semilla 51926 con dos comunidades, escucha heredada, una cría de S e I y un día de muestras. */
function escena(): { view: WorldView; directorio: WorldDirectoryResponse; fichas: Record<string, PersonDetail> } {
  const view = projectWorld(createWorld(51926));
  const rio = ['s', 'i', 'neighbor-1', 'neighbor-2', 'neighbor-3', 'neighbor-4'], colina = ['neighbor-5', 'neighbor-6', 'neighbor-7', 'neighbor-8', 'neighbor-9', 'neighbor-10'];
  view.people.forEach((p, k) => {
    p.communityId = rio.includes(p.id) ? 'c-rio' : colina.includes(p.id) ? 'c-colina' : null;
    // La proyección ya trae `PersonView.escucha` (del genoma) y la ficha la prefiere a `traits.escucha`: la escena fija las dos.
    p.escucha = (p.traits as Record<string, number>).escucha = [.82, .44, .3, .55, .61, .7, .25, .9, .5, .35, .66, .4, .2, .58, .47, .73][k]!;
    if (p.id === 'neighbor-3') p.genome = { ...p.genome!, generation: 1, parents: ['s', 'i'] };
    if (p.id === 'neighbor-4') p.genome = { ...p.genome!, generation: 1, parents: ['neighbor-1', 'fallecida-7'] };
  });
  const comunidad = (id: string, name: string, color: string, members: string[], x: number, y: number): CommunityView =>
    ({ id, name, color, members, memberCount: members.length + 40, x, y, culture: cultura, formedAt: 1200, cooperation: 31, disputes: 4 });
  view.communities = [comunidad('c-rio', 'Gente del río', '#5f8fa3', rio, 17, 12), comunidad('c-colina', 'Los de la colina', '#b07a3c', colina, 25, 7)];
  const muestras = Array.from({ length: 24 }, (_, i) => ({ tick: 2400 + i * 200, population: 380 + i * 1.4, energy: .7, hunger: .3, fatigue: .2, thirst: .2, discoveries: 0, settlements: 0, cooperation: 0, births: 0 }));
  view.stats = { ...view.stats!, population: 412, history: muestras };
  view.tick = muestras.at(-1)!.tick;
  view.performance = { stepMs: 2.1, p95StepMs: 3.4, saveMs: 1, projectionMs: 2, snapshotBytes: 4096, activeTiles: 1200, processRssMiB: 300, tickHz: 290, tickHzObjetivo: 300,
    fases: { maintainRegions: .1, ecologia: .6, kernel: .1, fauna: .4, personas: .9, encuentros: .1, demografia: .05, comunidades: .1, reproduccion: .02, checkpoint: 0, muestreo: .01, save: 0, broadcast: .2 }, fraccionSerial: .2 };

  // Directorio de todo el mundo: las 16 vidas de la vista y 396 más en 12 comunidades repartidas por el territorio.
  const azar = (n: number) => { let x = Math.imul(n ^ 0x9e3779b9, 2654435761) >>> 0; x ^= x >>> 15; return (Math.imul(x, 2246822519) >>> 0) / 4294967296; };
  const centros = Array.from({ length: 12 }, (_, c) => ({ id: `c-${c}`, x: 40 + azar(c) * 300, y: 20 + azar(c + 50) * 180, color: ['#6f5f8f', '#4f7f6a', '#a5584a', '#8c8a4a', '#3f6f8a', '#9a6b7c', '#6c7d45', '#c29a4b', '#7c6a58', '#8a5a3c', '#5a7d9a', '#7d5a8a'][c]! }));
  const personas = view.people.map(p => ({ id: p.id, name: p.name, role: p.role, x: p.x, y: p.y, action: p.action, age: 0, generation: p.genome?.generation ?? 0, communityId: p.communityId ?? null, hunger: p.hunger, energy: p.energy }));
  for (let k = 0; k < 396; k++) {
    const c = centros[Math.floor(azar(k + 900) ** 1.6 * 12)]!, suelto = azar(k + 3000) < .12;
    personas.push({ id: `p-${k}`, name: `Habitante ${k}`, role: 'neighbor', x: Math.round(c.x + (azar(k + 7000) - .5) * 30), y: Math.round(c.y + (azar(k + 8000) - .5) * 22), action: 'rest', age: 0, generation: 2, communityId: suelto ? null : c.id, hunger: .3, energy: .7 });
  }
  const tamanos = new Map<string, number>(); for (const p of personas) if (p.communityId) tamanos.set(p.communityId, (tamanos.get(p.communityId) ?? 0) + 1);
  const directorio: WorldDirectoryResponse = { tick: view.tick, day: view.day, totalPeople: personas.length, totalAnimals: 0, totalTameAnimals: 0, totalStructures: 0, totalPolyominoes: 0, people: personas,
    communities: [...view.communities.map(c => ({ id: c.id, name: c.name, x: c.x, y: c.y, color: c.color, memberCount: tamanos.get(c.id) ?? 0, cooperation: c.cooperation, disputes: c.disputes })),
      ...centros.map((c, i) => ({ id: c.id, name: `Comunidad ${i + 1}`, x: Math.round(c.x), y: Math.round(c.y), color: c.color, memberCount: tamanos.get(c.id) ?? 0, cooperation: 3, disputes: 1 }))],
    structures: [], herds: [] };

  const ficha = (id: string, trust: PersonDetail['trust']): PersonDetail => ({ id, experiences: [], trust, recipeIds: [] });
  const fichas: Record<string, PersonDetail> = {
    'neighbor-3': ficha('neighbor-3', [{ id: 's', value: .82 }, { id: 'i', value: .74 }, { id: 'neighbor-1', value: .45 }, { id: 'neighbor-5', value: .22 }, { id: 'neighbor-12', value: .3 }, { id: 'p-40', value: .6 }]),
    s: ficha('s', [{ id: 'neighbor-3', value: .7 }, { id: 'i', value: .95 }, { id: 'neighbor-2', value: .5 }]),
  };
  return { view, directorio, fichas };
}

const telemetria = (hz: number, saltados: number): TelemetriaRecibida => ({
  tick: 7000, hz, diasPorMinuto: hz * 60 / 2400, hilos: 32, desequilibrio: .18, esperaBarreraMs: .42,
  faseMs: { F0: .21, eco: .64, percibir: 1.1, actuar: .83, aplicar: .3 },
  ocupacion: Array.from({ length: 32 }, (_, i) => i === 0 ? .97 : .45 + ((i * 37) % 50) / 100),
  gpuMs: [.9, 0], gpuBytes: [1.8 * 1048576, 0], gpuEstado: ['ok', 'cpu'],
  intentos: 18240, rechazados: 312, migraciones: 41, fotogramasSaltados: saltados,
});

interface Mundo { page: Page; salud: SaludVisible; motor: TelemetriaRecibida | 'sin-ruta'; errores: string[] }
async function abrir(browser: Browser, url: string, ancho: number, alto: number, inicial: Partial<Pick<Mundo, 'motor'>> = {}): Promise<Mundo> {
  const page = await (await browser.newContext({ viewport: { width: ancho, height: alto }, reducedMotion: 'reduce' })).newPage();
  const { view, directorio, fichas } = escena();
  const m: Mundo = { page, errores: [], salud: { estado: 'ok', tick: 7000, ticksPorSegundo: 290, gpu: [{ dispositivo: 0, estado: 'ok' }, { dispositivo: 1, estado: 'cpu' }], recargas: 1 }, motor: inicial.motor ?? telemetria(290, 3) };
  page.on('pageerror', e => m.errores.push(e.message));
  await page.route('**/api/session', r => r.fulfill({ json: { authenticated: true } }));
  await page.route('**/api/world**', r => r.fulfill({ json: view }));
  await page.route('**/api/directory', r => r.fulfill({ json: directorio }));
  await page.route('**/api/motor', r => m.motor === 'sin-ruta' ? r.fulfill({ status: 404, body: 'no' }) : r.fulfill({ json: m.motor }));
  await page.route('**/health', r => r.fulfill({ status: m.salud.estado === 'parado' ? 503 : 200, json: m.salud }));
  await page.routeWebSocket(/\/ws(\?.*)?$/, ws => ws.onMessage(raw => {
    const pedido = JSON.parse(String(raw)) as { type: string; id?: string };
    if (pedido.type === 'persona' && pedido.id) ws.send(JSON.stringify({ type: 'persona', id: pedido.id, persona: fichas[pedido.id] ?? { id: pedido.id, experiences: [], trust: [], recipeIds: [] } }));
  }));
  await page.goto(url); await expect(page.locator('#connection-label')).toHaveText('En vivo');
  if (await page.locator('#letter-dialog').isVisible()) await page.getByRole('button', { name: 'Entrar al mundo' }).click();
  return m;
}
async function capturar(page: Page, nombre: string, recorte?: string): Promise<void> {
  if (!CAPTURAS) return;
  mkdirSync(CAPTURAS, { recursive: true });
  await page.waitForTimeout(250);
  if (recorte) await page.locator(recorte).screenshot({ path: join(CAPTURAS, `${nombre}.png`) });
  else await page.screenshot({ path: join(CAPTURAS, `${nombre}.png`) });
}
/** Lleva el elemento al borde superior del contenido desplazable de Mundo (para que la captura empiece en él). */
async function alInicio(page: Page, selector: string): Promise<void> {
  // V34: en Rendimiento el scroll es de `#stats-scroll` (Salud + contenido); en las demás pestañas, de `#stats-content`.
  await page.evaluate(sel => {
    const e = document.querySelector(sel)!;
    let c: HTMLElement | null = e.parentElement;
    while (c && !(c.scrollHeight > c.clientHeight && /auto|scroll/.test(getComputedStyle(c).overflowY))) c = c.parentElement;
    if (c) c.scrollTop += e.getBoundingClientRect().top - c.getBoundingClientRect().top;
  }, selector);
}
async function abrirMundo(page: Page, pestana: 'life' | 'communities' | 'performance'): Promise<void> {
  if (await page.locator('#stats-drawer').isHidden()) await page.locator('#stats-toggle').click();
  await page.locator(`#stats-tab-${pestana}`).click();
  await expect(page.locator(`#stats-tab-${pestana}`)).toHaveAttribute('aria-selected', 'true');
}

let server: Awaited<ReturnType<typeof createServer>> | undefined, browser: Browser | undefined, url = '';
test.before(async () => {
  if (!existsSync(chromium.executablePath())) return;
  server = await createServer(); await server.listen(); url = server.resolvedUrls!.local[0]!;
  browser = await chromium.launch({ headless: true });
});
test.after(async () => { await browser?.close(); await server?.close(); });

test('indicador de salud: luces del mundo y del motor siempre a la vista, que cambian con lo medido y abren su panel', { timeout: 180_000 }, async t => {
  if (!browser) { t.skip('Chromium ausente'); return; }
  for (const [nombre, ancho, alto] of TAMANOS) {
    const m = await abrir(browser, url, ancho, alto), { page } = m;
    const mundo = page.locator('#salud-mundo'), motor = page.locator('#salud-motor');
    await expect(mundo).toBeVisible(); await expect(motor).toBeVisible(); await expect(page.locator('#salud-chip')).toHaveText('Servidor · en marcha');
    await expect(mundo).toHaveAttribute('data-estado', 'sano'); await expect(mundo.locator('[data-luz-valor]')).toHaveText('412 ↑');
    // Una tarjeta en CPU pide atención aunque el ritmo sea bueno; el motivo está en la ayuda.
    await expect(motor).toHaveAttribute('data-estado', 'atencion'); await expect(motor.locator('[data-luz-valor]')).toHaveText('290 Hz');
    assert.match(await motor.getAttribute('title') ?? '', /1 tarjeta cayó a CPU/);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false, `${nombre}: sin desborde horizontal`);
    if (ancho < 761) for (const id of ['#salud-mundo', '#salud-motor', '#salud-chip']) { const caja = (await page.locator(id).boundingBox())!; assert.ok(caja.height >= 44 && caja.x >= 0 && caja.x + caja.width <= ancho, `${id} tocable y dentro: ${JSON.stringify(caja)}`); }
    await capturar(page, `indicador-${nombre}`);
    // El servidor se para: la luz del motor pasa a grave sin esperar a un paso nuevo del mundo.
    m.salud = { ...m.salud, estado: 'parado', ticksPorSegundo: 0 };
    await expect(motor).toHaveAttribute('data-estado', 'grave', { timeout: 8000 });
    await expect(page.locator('#salud-chip')).toHaveText('Servidor · parado');
    await capturar(page, `indicador-grave-${nombre}`, '.game-clock');
    await motor.click();
    await expect(page.locator('#stats-tab-performance')).toHaveAttribute('aria-selected', 'true');
    await expect(page.locator('[data-panel-motor]')).toBeVisible();
    if (ancho < 761) await page.locator('[data-close="stats"]').click(); // en móvil la hoja del cuaderno tapa la barra
    await mundo.click();
    await expect(page.locator('#stats-tab-life')).toHaveAttribute('aria-selected', 'true');
    assert.deepEqual(m.errores, []); await page.context().close();
  }
});

test('panel «Motor»: hilos, tarjetas, ritmo, coste por fase, colas y fallos recuperados; sin la ruta, dice lo que falta', { timeout: 180_000 }, async t => {
  if (!browser) { t.skip('Chromium ausente'); return; }
  for (const [nombre, ancho, alto] of TAMANOS) {
    const m = await abrir(browser, url, ancho, alto), { page } = m;
    await abrirMundo(page, 'performance');
    const panel = page.locator('[data-panel-motor]');
    await expect(panel).toHaveAttribute('data-fuente', 'motor');
    await expect(panel.locator('.motor-hilo')).toHaveCount(32);
    await expect(panel.locator('[data-motor-hz] strong')).toHaveText('290');
    await expect(panel.locator('[data-motor-dias] strong')).toHaveText('7,25');
    await expect(panel.locator('[data-fase]')).toHaveCount(5);
    await expect(panel.locator('[data-fase="percibir"]')).toContainText('1,1 ms');
    await expect(panel.locator('.motor-tarjeta[data-estado="cpu"]')).toContainText('GPU 1');
    // V34: «Colas del buzón (M, A, B, F0): sin dato» se borró del panel.
    await expect(panel.locator('[data-motor-colas]')).toHaveCount(0);
    // V34: «Recargas» vive solo en Salud del servidor, con su `data-metrica`.
    await expect(panel.locator('[data-motor-recargas]')).toHaveCount(0);
    await expect(page.locator('#panel-salud [data-metrica="recargas"] strong')).toHaveText('1');
    await expect(page.locator('[data-metrica="recargas"]')).toHaveCount(1);
    await expect(panel.locator('[data-motor-saltados] strong')).toHaveText('3');
    const alto0 = await panel.locator('.motor-hilo').first().evaluate(e => getComputedStyle(e, '::after').height);
    assert.equal(alto0, '32px', 'el hilo al 97 % llena sus 8 escalones');
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
    await alInicio(page, '[data-panel-motor]');
    await capturar(page, `motor-${nombre}`, ancho < 761 ? undefined : '#stats-drawer');
    await panel.locator('[data-motor-trafico]').scrollIntoViewIfNeeded();
    await capturar(page, `motor-fallos-${nombre}`, ancho < 761 ? undefined : '#stats-drawer');
    // Lecturas nuevas a 1 Hz con el panel abierto: los saltos nuevos se ven en el panel y en la luz.
    m.motor = telemetria(291, 9);
    await expect(panel.locator('[data-motor-saltados] strong')).toHaveText('9', { timeout: 6000 });
    assert.match(await page.locator('#salud-motor').getAttribute('title') ?? '', /saltó 6 fotogramas/);
    await page.context().close();
  }
  // Un servidor sin la ruta del motor: el panel se arma con el paso y /health, y dice qué falta.
  const m = await abrir(browser, url, 1440, 900, { motor: 'sin-ruta' }), { page } = m;
  await abrirMundo(page, 'performance');
  const panel = page.locator('[data-panel-motor]');
  await expect(panel).toHaveAttribute('data-fuente', 'paso');
  await expect(panel.locator('[data-motor-hilos="media"]')).toContainText('El servidor aún no publica la ocupación por hilo.');
  await expect(panel.locator('[data-fase]')).toHaveCount(13); // las 13 fases medidas del paso, también la que costó 0
  await expect(panel.locator('.motor-tarjeta')).toHaveCount(2);
  await capturar(page, 'motor-sin-ruta-escritorio', '#stats-drawer');
  assert.deepEqual(m.errores, []); await page.context().close();
});

test('escucha: barra de la persona junto a la de sus progenitores, con lo que la ley le da ahora', { timeout: 180_000 }, async t => {
  if (!browser) { t.skip('Chromium ausente'); return; }
  for (const [nombre, ancho, alto] of TAMANOS) {
    const m = await abrir(browser, url, ancho, alto), { page } = m;
    await page.locator('#population-toggle').click();
    await page.locator('#population-search').fill(escena().view.people.find(p => p.id === 'neighbor-3')!.name);
    await page.locator('[data-directory-id="neighbor-3"]').first().click();
    const ficha = page.locator('#inspector-drawer .escucha-ficha');
    await expect(ficha).toBeVisible();
    await expect(ficha).toHaveAttribute('data-escucha', '0.61');
    await expect(ficha.locator('.escucha-fila')).toHaveCount(3);
    await expect(ficha.locator('.escucha-padre strong').first()).toHaveText('0,82');
    await expect(ficha.locator('[data-escucha-ahora]')).toContainText('escucha² · calma');
    await expect(ficha.locator('[data-escucha-generacion]')).toContainText('G1');
    await ficha.scrollIntoViewIfNeeded();
    await capturar(page, `escucha-${nombre}`, ancho < 761 ? undefined : '#inspector-drawer');
    assert.deepEqual(m.errores, []); await page.context().close();
  }
});

test('red de comunidades: grafo de todo el mundo con los vínculos conocidos, histograma, clic a la ficha y aristas en el mapa', { timeout: 180_000 }, async t => {
  if (!browser) { t.skip('Chromium ausente'); return; }
  for (const [nombre, ancho, alto] of TAMANOS) {
    const m = await abrir(browser, url, ancho, alto), { page } = m;
    // Abrir la ficha de neighbor-3 trae sus vínculos: se dibujan en el mapa con el color de la comunidad de cada otro.
    await page.locator('#population-toggle').click();
    await page.locator('#population-search').fill(escena().view.people.find(p => p.id === 'neighbor-3')!.name);
    await page.locator('[data-directory-id="neighbor-3"]').first().click();
    await expect(page.locator('#inspector-drawer .trust-list')).toBeAttached();
    if (ancho < 761) await page.locator('[data-close="inspector"]').click();
    await page.waitForTimeout(400);
    await capturar(page, `vinculos-mapa-${nombre}`);
    await abrirMundo(page, 'communities');
    const grafo = page.locator('[data-grafo]');
    await expect(grafo).toHaveAttribute('data-nodos', '412');
    await expect(grafo).toHaveAttribute('data-aristas', '6');
    // Los elementos del SVG dependen de las comunidades y de los grupos de aristas, no de las 412 personas.
    const elementos = await grafo.locator('svg *').count();
    assert.ok(elementos < 60, `elementos del grafo: ${elementos}`);
    await expect(page.locator('[data-histograma] li')).not.toHaveCount(0);
    await alInicio(page, '[data-red-comunidades]');
    await capturar(page, `red-comunidades-${nombre}`, ancho < 761 ? undefined : '#stats-drawer');
    await page.locator('[data-histograma]').scrollIntoViewIfNeeded();
    await capturar(page, `histograma-${nombre}`, ancho < 761 ? undefined : '#stats-drawer');
    // Pasar por un extremo de una de sus aristas nombra a esa persona; tocarla abre su ficha.
    await alInicio(page, '[data-grafo]');
    const caja = (await grafo.locator('svg').boundingBox())!;
    const punto = await page.evaluate(() => {
      const svg = document.querySelector('[data-grafo] svg') as SVGSVGElement, arista = svg.querySelector('.grafo-arista.es-propia')!;
      const [x, y] = arista.getAttribute('d')!.split('L')[1]!.split(/[ M]/).map(Number) as [number, number];
      const p = new DOMPoint(x, y).matrixTransform(svg.getScreenCTM()!); return { x: p.x, y: p.y };
    });
    assert.ok(punto.x >= caja.x && punto.x <= caja.x + caja.width && punto.y >= caja.y && punto.y <= caja.y + caja.height);
    const pista = grafo.locator('[data-grafo-pista]');
    await page.mouse.move(punto.x, punto.y);
    await expect(pista).toContainText('toca para abrir su ficha');
    const nombreNodo = (await pista.textContent())!.split(' · ')[0]!;
    await page.mouse.click(punto.x, punto.y);
    await expect(page.locator('#inspector-title')).toHaveText(nombreNodo);
    assert.deepEqual(m.errores, []); await page.context().close();
  }
});


/** V34 (hallazgo alto): «Salud del servidor» y el contenido de Rendimiento comparten UN scroll; nada se empuja fuera de la vista ni se desborda. */
test('Rendimiento: Salud + contenido en un solo scroll; Motor y Navegador alcanzables y Salud sin desborde (cajón, Consola y móvil)', { timeout: 240_000 }, async t => {
  if (!browser) { t.skip('Chromium ausente'); return; }
  const casos = [['cajón 1440×900', 1440, 900, false], ['consola 1440×900', 1440, 900, true], ['móvil 390×844', 390, 844, false]] as const;
  for (const [nombre, ancho, alto, maximizar] of casos) {
    const m = await abrir(browser, url, ancho, alto), { page } = m;
    const ahora = Date.now();
    // Una Salud tan larga como la real: guardado completo, operación en curso, percepción nativa y diagnóstico con avisos largos.
    m.salud = { estado: 'degradado', tick: 5200, ticksPorSegundo: 290, gpu: [], recargas: 1, epoca: 12, segundosDesdeUltimoPaso: .4, ultimoTickGuardado: 5159, ultimoGuardado: ahora - 4000, ultimoGuardadoMs: 1840,
      operacion: { tipo: 'guardando', inicio: ahora - 1000, progresoEn: ahora - 500 }, gpuPercepcion: { habilitada: true, addonCargado: true, estado: 'reposo', dispositivo: 0, loteMinimo: 256, duenosActivos: 0, aperturas: 0, aceptadas: 0, rechazadas: 0, respaldos: 0, esperas: 0, subidaBytes: 0, bajadaBytes: 0, vramBytes: 0, cudaMs: 0, paredMs: 0, esperaMs: 0 },
      diagnostico: { duras24h: 2, blandas24h: 7, ultimaViolacion: 'conservacion de la masa en la region 14:-3 con una desviacion mayor que el umbral', errorBitacora: 'no se pudo escribir la bitacora de invariantes en el disco', registrosSinBitacora: 3, historialBitacora: 'parcial' } };
    await abrirMundo(page, 'performance');
    if (maximizar) { await page.locator('#stats-drawer [data-consola-toggle]').click(); await expect(page.locator('#game')).toHaveClass(/consola-max/); }
    await expect(page.locator('#panel-salud [data-metrica="guardado"]')).toContainText('1.840 ms', { timeout: 8000 });
    await page.evaluate('window.__name = f => f'); // tsx envuelve las flechas con nombre en `__name`, que no existe en la página
    const medidas = await page.evaluate(() => {
      const caja = (e: Element) => { const r = e.getBoundingClientRect(); return { top: r.top, bottom: r.bottom, left: r.left, right: r.right }; };
      const scroll = document.getElementById('stats-scroll')!, contenido = document.getElementById('stats-content')!, salud = document.getElementById('panel-salud')!;
      const overflowY = (e: Element) => getComputedStyle(e).overflowY;
      const scrolleables = [scroll, contenido, salud].filter(e => /auto|scroll/.test(overflowY(e))).map(e => e.id);
      const hechos = [...salud.querySelectorAll<HTMLElement>('.stats-facts > span')];
      const fuera = hechos.flatMap(h => [h, ...h.querySelectorAll<HTMLElement>('strong')]).filter(e => e.scrollWidth > e.clientWidth + 1 || caja(e).right > caja(salud).right + 1 || caja(e).left < caja(salud).left - 1).map(e => e.textContent);
      const solapes: string[] = [];
      hechos.forEach((a, i) => hechos.slice(i + 1).forEach(b => { const x = caja(a), y = caja(b); if (x.left < y.right - 1 && y.left < x.right - 1 && x.top < y.bottom - 1 && y.top < x.bottom - 1) solapes.push(`${a.textContent} × ${b.textContent}`); }));
      return { scrolleables, scrollX: scroll.scrollWidth - scroll.clientWidth, alturaScroll: scroll.clientHeight, desbordaScroll: scroll.scrollHeight - scroll.clientHeight, saludOverflowX: salud.scrollWidth - salud.clientWidth, saludOverflowY: salud.scrollHeight - salud.clientHeight,
        saludDentro: caja(salud).bottom <= caja(scroll).bottom + 1 || scroll.scrollHeight > scroll.clientHeight, fuera, solapes, hechos: hechos.length, docX: document.documentElement.scrollWidth - innerWidth };
    });
    t.diagnostic(`${nombre}: ${JSON.stringify(medidas)}`);
    assert.deepEqual(medidas.scrolleables, ['stats-scroll'], `${nombre}: un único scroll en Rendimiento`);
    assert.equal(medidas.scrollX, 0, `${nombre}: 0 px de recorrido horizontal en #stats-scroll`);
    assert.ok(medidas.alturaScroll >= 150, `${nombre}: el área desplazable tiene altura útil (${medidas.alturaScroll} px)`);
    assert.ok(medidas.hechos >= 8, `${nombre}: Salud con todos sus hechos`);
    assert.equal(medidas.saludOverflowX, 0, `${nombre}: Salud sin desborde horizontal`);
    assert.equal(medidas.saludOverflowY, 0, `${nombre}: Salud sin recorte vertical`);
    assert.deepEqual(medidas.fuera, [], `${nombre}: ningún hecho de Salud se sale del panel`);
    assert.deepEqual(medidas.solapes, [], `${nombre}: ningún hecho de Salud invade a otro`);
    assert.ok(medidas.docX <= 0, `${nombre}: sin desborde de la página`);
    // El contenido se alcanza desplazando el único scroll hasta el final: `#stats-content` termina dentro del área visible.
    const final = await page.evaluate(() => {
      const scroll = document.getElementById('stats-scroll')!; scroll.scrollTop = scroll.scrollHeight;
      const c = document.getElementById('stats-content')!.getBoundingClientRect(), s = scroll.getBoundingClientRect();
      return { contenidoBottom: c.bottom, scrollBottom: s.bottom, contenidoTop: c.top, scrollTop: s.top, contenidoAlto: c.height };
    });
    t.diagnostic(`${nombre}: final ${JSON.stringify(final)}`);
    assert.ok(final.contenidoBottom <= final.scrollBottom + 1 && final.contenidoBottom > final.scrollTop, `${nombre}: el final del contenido se alcanza (${JSON.stringify(final)})`);
    // Anclas: Motor, Salud y Navegador llevan a algo visible dentro del área desplazable.
    for (const ancla of ['motor', 'salud', 'navegador']) {
      await page.evaluate(() => { document.getElementById('stats-scroll')!.scrollTop = 0; });
      await page.locator(`#stats-anclas [data-ancla="${ancla}"]`).click();
      await page.waitForTimeout(200);
      const visible = await page.evaluate(selector => {
        const s = document.getElementById('stats-scroll')!.getBoundingClientRect(), objetivo = document.querySelector(selector)!, cabecera = objetivo.querySelector('h3, h4') ?? objetivo, r = cabecera.getBoundingClientRect();
        return { top: r.top, bottom: r.bottom, scrollTop: s.top, scrollBottom: s.bottom, alto: r.height };
      }, ancla === 'motor' ? '[data-panel-motor]' : ancla === 'salud' ? '[data-panel-salud]' : '[data-navegador]');
      t.diagnostic(`${nombre}: ancla ${ancla} ${JSON.stringify(visible)}`);
      assert.ok(visible.alto > 0 && visible.top >= visible.scrollTop - 1 && visible.bottom <= visible.scrollBottom + 1, `${nombre}: ancla «${ancla}» a la vista ${JSON.stringify(visible)}`);
    }
    await capturar(page, `rendimiento-un-scroll-${ancho}-${maximizar ? 'consola' : 'cajon'}`);
    assert.deepEqual(m.errores, []); await page.context().close();
  }
});
