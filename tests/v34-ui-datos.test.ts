/**
 * V34 · Frente B — UI sin datos muertos: Rendimiento/Motor/Salud/Cinta sin `0 ms` ni duplicados, GPU nativa, Vida (natalidad V23,
 * cooperación, mensajes divinos), Oficios sobre `tecnicaMundo`, Paisaje con obras V23 e Inspector sin contador legado.
 * Todo son funciones puras sobre HTML: ninguna prueba abre un navegador ni toca la red.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import type { RuntimeStats, WorldView, PersonView, AnimalView } from '../src/shared/types.js';
import type { TelemetriaGpuPercepcion } from '../src/world/motor/contratos.js';
import type { DivineWhisper } from '../src/shared/worldmap.js';
import type { CintaMeta } from '../src/shared/cinta.js';
import { firmaMotor, leerTelemetria, luzMotor, renderPanelMotor, textoGpuPercepcion, vistaMotor, type TelemetriaRecibida, type VistaMotor } from '../src/client/panel-motor.js';
import { fasesLegadasAplican, fasesMedidas, seccionFases } from '../src/client/rendimiento-view.js';
import { proyeccionTexto, renderRendimiento, seccionCinta, seccionServidor } from '../src/client/rendimiento-columnas.js';
import * as technologyArt from '../src/client/technology-art.js';
import { pedirSalud, renderPanelSalud, textoComputo, type SaludVisible } from '../src/client/salud-view.js';
import { bytesLegibles, firmaCinta, leerAlmacenCinta, renderCintaTelemetria } from '../src/client/cinta-telemetria.js';
import { renderDvrBar, type DvrBarState } from '../src/client/dvr-bar.js';
import { renderMundoDeepStats } from '../src/client/mundo-dashboard.js';
import { seccionNacimientos } from '../src/client/natalidad-view.js';
import { desglose, seccionJuntos } from '../src/client/cooperacion-view.js';
import { tecnicaGrabada } from '../src/client/tecnica-grabada.js';
import * as inspector from '../src/client/inspector-view.js';
import { renderLandTelemetry, renderRoadsAndBuildingsRollup, structureRollup, type StructureTelemetry } from '../src/client/telemetry-hud.js';
import { auditarFuentes, type EvidenciaUI } from '../scripts/ops/verdad-ui-oraculo-v34.mjs';

/* ------------------------------ fixtures ------------------------------ */

const base = (): WorldView => ({ version: 10, sequence: 1, tick: 4800, day: 3, phase: 'day', weather: 'clear', width: 4, height: 4,
  tiles: [], people: [], places: [], events: [], memories: [] });

const gpuNativa = (c: Partial<TelemetriaGpuPercepcion> = {}): TelemetriaGpuPercepcion => ({
  habilitada: true, addonCargado: true, dispositivo: 0, estado: 'ok', loteMinimo: 256, duenosActivos: 3, aperturas: 120, aceptadas: 118, rechazadas: 2,
  respaldos: 1, esperas: 4, subidaBytes: 1e6, bajadaBytes: 1e6, vramBytes: 512 * 1048576, cudaMs: 0, paredMs: 12.5, esperaMs: 1, ...c });
const telemetria = (c: Partial<TelemetriaRecibida> = {}): TelemetriaRecibida => ({
  tick: 9600, hz: 59.9, diasPorMinuto: 1.5, hilos: 4, desequilibrio: .1, esperaBarreraMs: 5.49,
  faseMs: { F0: .2, eco: .6, percibir: 1, actuar: .8, aplicar: .4 }, ocupacion: [.3, .2, .25, .25],
  gpuMs: [], gpuBytes: [], gpuEstado: [], intentos: 1000, rechazados: 0, migraciones: 3, fotogramasSaltados: 0, gpuPercepcion: gpuNativa(), ...c });
const salud = (c: Partial<SaludVisible> = {}): SaludVisible => ({ estado: 'ok', tick: 9600, ticksPorSegundo: 59.9, gpu: [], recargas: 0, ...c });
const runtimeMotor = (c: Partial<RuntimeStats> = {}): RuntimeStats => ({ stepMs: 37.164648, p95StepMs: 41.2, projectionMs: 18.25, snapshotBytes: 8192, activeTiles: 100,
  processRssMiB: 2048.55, tickHz: 59.9, tickHzObjetivo: 0, motorActivo: true, turbo: true, fasesMedidas: false, guardadoEnHilo: true,
  fases: { maintainRegions: 0, ecologia: 0, kernel: 0, fauna: 0, personas: 0, encuentros: 0, demografia: 0, comunidades: 0, reproduccion: 0, checkpoint: 0, muestreo: 0, save: 0, broadcast: 0 },
  fraccionSerial: 0, ...c });
/** El panel Motor completo (hilos, tarjetas, GPU nativa y tráfico están en su mitad derecha). */
const panelMotor = (v: VistaMotor): string => renderPanelMotor(v, luzMotor(v));
const metricas = (html: string): string[] => [...html.matchAll(/data-metrica="([^"]+)"/g)].map(m => m[1]!);
const sinFalsos = (html: string): void => { assert.doesNotMatch(html, /\b0 ms\b|\bNaN\b|\bundefined\b|\bInfinity\b/); };

test('el panel de fauna muestra el total y el archivo del censo cuando llegan', () => {
  const world = base();
  world.stats = { wildlife: { deer: 32 }, faunaArchivada: 2, faunaTotal: 34 } as unknown as WorldView['stats'];
  const html = renderLandTelemetry(world);
  assert.match(html, /Fauna activa<strong>32<\/strong>/);
  assert.match(html, /Fauna archivada<strong>2<\/strong>/);
  assert.match(html, /Fauna total<strong>34<\/strong>/);
  const marcas = Array.from(html.matchAll(/data-fuente="(world\.stats\.[^"]+)"[^>]*>(Fauna [^<]+)<strong>(\d+)<\/strong>/g),
    ([, fuente, etiqueta, valor]) => ({ fuente: fuente!, texto: etiqueta! + valor, valor, cero: false, vivo: false }));
  const evidencia = { world, health: {}, motor: null, cinta: null, whispers: {} } as EvidenciaUI;
  const objetivo = auditarFuentes(marcas, evidencia, evidencia, { fotograma: world, historico: true });
  assert.deepEqual(objetivo.errores, []);
  assert.deepEqual(objetivo.observados, ['world.stats.faunaArchivada', 'world.stats.faunaTotal', 'world.stats.wildlife']);
  delete world.stats!.faunaArchivada;
  delete world.stats!.faunaTotal;
  assert.doesNotMatch(renderLandTelemetry(world), /Fauna archivada|Fauna total/);
});

/* ----------------------- 1 · Rendimiento / Motor / Salud ----------------------- */

test('motorActivo: las 13 fases legadas, la fracción serial y los «0 ms» no se dibujan', () => {
  const r = runtimeMotor();
  assert.equal(fasesLegadasAplican(r), false);
  assert.equal(fasesMedidas(r), null);
  assert.equal(seccionFases(r), '', 'ni la sección ni el aviso «no envió el desglose»');
  assert.equal(seccionFases(runtimeMotor({ motorActivo: false, fasesMedidas: false })), '', 'fasesMedidas === false basta');
  const html = seccionServidor(r);
  sinFalsos(html);
  assert.doesNotMatch(html, /Fracción serial|Ecología|Fauna|Personas|La fase más cara/);
  assert.doesNotMatch(html, /Guardado 0|Guardado —|Guardado<\/span><strong>/, 'con guardado en hilo y sin saveMs no se pinta guardado');
  assert.match(html, /data-guardado-en-hilo/, 'remite a «Salud del servidor»');
});

test('mundo clásico (sin motor y con fases medidas) sigue dibujando sus fases', () => {
  const clasico = runtimeMotor({ motorActivo: undefined, fasesMedidas: undefined, turbo: undefined, guardadoEnHilo: undefined, tickHzObjetivo: 10,
    fases: { maintainRegions: 1, ecologia: 2.5, kernel: 1, fauna: 3, personas: 7.5, encuentros: 0, demografia: 0, comunidades: 0, reproduccion: 0, checkpoint: 0, muestreo: 0, save: 1.25, broadcast: 0 }, fraccionSerial: .4, saveMs: 1.5 });
  assert.equal(fasesLegadasAplican(clasico), true);
  const html = seccionServidor(clasico);
  assert.match(html, /data-fuente="world\.performance\.fases\.personas" data-vivo="true" data-fase="personas"/);
  assert.match(html, /Fracción serial de las fases: 40 %/);
  assert.match(html, /Objetivo 10 Hz/);
  assert.match(html, /data-metrica="guardado-paso"/, 'un guardado que sí bloqueó el paso (saveMs > 0) se dice');
});

test('el servidor se dice una sola vez, con 1–2 decimales, «Sin tope · turbo» y sin 0 Hz', () => {
  const html = seccionServidor(runtimeMotor());
  sinFalsos(html);
  assert.match(html, /Paso actual<\/span><strong>37,16 ms/);
  assert.doesNotMatch(html, /37,164648/);
  assert.match(html, /Proyección<\/span><strong>18,25 ms/);
  assert.match(html, /Memoria del proceso<\/span><strong>2\.048,6 MiB/);
  assert.match(html, /Instantánea guardada en disco<\/span><strong>8 KiB/);
  assert.match(html, /Modo<\/span><strong>Sin tope · turbo/);
  assert.doesNotMatch(html, /0 Hz|Ritmo real|Pasos por segundo/, 'los Hz los da «Motor»');
  // Un campo ausente no se pinta (ni «0 ms» ni «—»).
  const parcial = seccionServidor({ ...runtimeMotor(), projectionMs: undefined as unknown as number });
  assert.doesNotMatch(parcial, /Proyección/);
});

test('pantalla de Rendimiento con motorActivo: cada data-metrica una sola vez y sin ceros falsos', () => {
  const t = telemetria(), r = runtimeMotor(), s = salud({ ultimoTickGuardado: 1200, ultimoGuardado: 1_000_000, ultimoGuardadoMs: 420, segundosDesdeUltimoPaso: .4,
    diagnostico: { duras24h: 0, blandas24h: 0, ultimaViolacion: null, errorBitacora: null, registrosSinBitacora: 0, historialBitacora: 'completo' }, epoca: 2 });
  const motor = vistaMotor(t, s, r), luz = luzMotor(motor);
  const pantalla = renderRendimiento({ enVivo: true, sello: '<div class="stats-scope"></div>', motor, luz, runtime: r, grabada: false,
    cinta: seccionCinta(true, 'ok', leerAlmacenCinta({ bytes: 377 * 1048576, topeBytes: 50e9, niveles: [] })), navegador: '<section class="stats-section">Navegador</section>' });
  const todo = pantalla + renderPanelSalud(s, { ahora: 1_004_000 });
  const claves = metricas(todo);
  assert.deepEqual([...new Set(claves)].sort(), [...claves].sort(), `data-metrica duplicada: ${claves.join(', ')}`);
  // V34: «Recargas» vive solo en Salud, con su `data-metrica`; Motor no la copia.
  assert.equal((todo.match(/Recargas/g) ?? []).length, 1, 'una sola métrica de recargas en toda la pantalla');
  assert.equal(claves.filter(c => c === 'recargas').length, 1);
  assert.doesNotMatch(pantalla, /Recargas|data-motor-recargas/, 'el panel Motor ya no repite las recargas');
  for (const esperada of ['hz', 'p95', 'paso', 'proyeccion', 'rss', 'instantanea', 'guardado', 'recargas']) assert.ok(claves.includes(esperada), `falta data-metrica="${esperada}"`);
  sinFalsos(todo);
  assert.equal((todo.match(/Pasos por segundo/g) ?? []).length, 1, 'una sola cifra de pasos/s en la pantalla');
  assert.doesNotMatch(todo, /Colas del buzón|sin dato/);
  assert.equal((todo.match(/data-panel-motor[ >]/g) ?? []).length, 1, 'una sola sección Motor (el ancla y las pruebas de pantalla la buscan por ese atributo)');
  assert.match(todo, /data-columna="ritmo"[\s\S]*data-columna="hilos"[\s\S]*data-columna="servidor"/, 'ritmo | hilos y GPU | servidor, cinta y navegador');
  assert.match(todo, /data-fuente="motor\.hz"/);
  assert.match(todo, /data-fuente="motor\.faseMs\.eco"[^>]*data-vivo="true"/);
  assert.match(todo, /data-fuente="motor\.esperaBarreraMs"/);
  assert.doesNotMatch(todo, /data-motor-lectura[^>]+data-cero-legitimo/);
  assert.match(todo, /data-motor-lectura>[^<]*<span data-cero-legitimo="true">[^<]*\(0 %\)\.<\/span>/);
  const rechazoMinimo = panelMotor(vistaMotor(telemetria({ intentos: 10_000, rechazados: 1 }), s, r));
  assert.match(rechazoMinimo, /Rechazados<strong>1 <small>\(&lt;0,1 %\)<\/small>/);
  assert.match(rechazoMinimo, /1 de 10\.000 intentos entre dueños fueron rechazados \(&lt;0,1 %\)/);
});

const estadosGpu: [TelemetriaGpuPercepcion['estado'], RegExp][] = [
  ['ok', /Activa en GPU 0/], ['reposo', /En reposo · umbral 256 actores\/dueño/], ['cpu', /Respaldo CPU/],
  ['no-compilado', /Addon no compilado/], ['error', /Error GPU \(en respaldo CPU\)/]];
for (const [estado, esperado] of estadosGpu) {
  test(`Percepción GPU nativa (V32) en estado «${estado}»`, () => {
    const g = gpuNativa({ estado });
    assert.match(textoGpuPercepcion(g), esperado);
    const motor = vistaMotor(telemetria({ gpuPercepcion: g }), salud(), runtimeMotor());
    const html = panelMotor(motor);
    assert.match(html, /Percepción GPU nativa \(V32\)/);
    assert.match(html, esperado);
    assert.doesNotMatch(html, /El servidor informó cero tarjetas|Tarjetas en respaldo de CPU/, 'con la percepción nativa activada no se culpa al corredor');
    assert.match(html, /data-fuente="motor\.gpuPercepcion\.estado"/);
    assert.match(html, /Lote mínimo<strong>256 actores\/dueño/);
    assert.match(html, /VRAM<strong>512 MiB/);
    assert.match(html, /Tiempo de pared<strong>12,5 ms/);
    assert.doesNotMatch(html, /Tiempo CUDA/, 'cudaMs en 0 no se pinta como medida');
  });
}

test('GPU nativa: sin despachos aceptados ni VRAM no hay 0 ms ni 0 MiB; con CUDA medido sí se dice', () => {
  const reposo = gpuNativa({ estado: 'reposo', aceptadas: 0, aperturas: 0, rechazadas: 0, respaldos: 0, paredMs: 0, cudaMs: 0, vramBytes: 0, duenosActivos: 0 });
  const html = panelMotor(vistaMotor(telemetria({ gpuPercepcion: reposo }), salud(), runtimeMotor()));
  sinFalsos(html);
  assert.doesNotMatch(html, /VRAM|Tiempo de pared|Tiempo CUDA/);
  assert.match(html, /data-gpu-sin-despachos/);
  assert.match(html, /data-fuente="motor\.gpuPercepcion\.aperturas"[^>]*data-cero-legitimo="true"/);
  const cuda = panelMotor(vistaMotor(telemetria({ gpuPercepcion: gpuNativa({ cudaMs: 3.25 }) }), salud(), runtimeMotor()));
  assert.match(cuda, /Tiempo CUDA<strong>3,3 ms/);
});

test('sin gpuPercepcion y sin tarjetas: se mantiene «cero tarjetas»; con habilitada:false no hay tarjeta nativa; una forma mala se descarta sin tumbar la lectura', () => {
  const cpu = vistaMotor(telemetria({ gpuPercepcion: undefined }), salud(), runtimeMotor());
  assert.match(panelMotor(cpu), /El servidor informó cero tarjetas/);
  const apagada = panelMotor(vistaMotor(telemetria({ gpuPercepcion: gpuNativa({ habilitada: false }) }), salud(), runtimeMotor()));
  assert.doesNotMatch(apagada, /Percepción GPU nativa/);
  const mala = leerTelemetria({ ...telemetria(), gpuPercepcion: { habilitada: 'sí' } });
  assert.ok(mala, 'un accesorio mal formado no cuesta la lectura del motor');
  assert.equal((mala as { gpuPercepcion?: unknown }).gpuPercepcion, undefined);
  // Sin telemetría del motor, la percepción de /health completa la tarjeta.
  const soloSalud = vistaMotor(null, salud({ gpuPercepcion: gpuNativa({ estado: 'reposo' }) }), runtimeMotor({ motorActivo: false, fasesMedidas: true }));
  assert.match(panelMotor(soloSalud), /En reposo/);
});

test('«Colas del buzón» desapareció del panel Motor y «Tarjetas en respaldo de CPU» solo sale si hay tarjetas', () => {
  const html = renderPanelMotor(vistaMotor(telemetria({ gpuPercepcion: undefined }), salud(), runtimeMotor()), luzMotor(vistaMotor(telemetria(), salud(), runtimeMotor())));
  assert.doesNotMatch(html, /Colas del buzón|data-motor-colas/);
  assert.doesNotMatch(html, /Tarjetas en respaldo de CPU/);
  const conTarjeta = panelMotor(vistaMotor(telemetria({ gpuMs: [1], gpuBytes: [1048576], gpuEstado: ['cpu'] }), salud({ gpu: [{ dispositivo: 1, estado: 'cpu' }] }), runtimeMotor()));
  assert.match(conTarjeta, /Tarjetas en respaldo de CPU<strong>1/);
  assert.match(panelMotor(vistaMotor(telemetria(), salud(), runtimeMotor())), /data-metrica="hz" data-fuente="motor\.hz" data-vivo="true">Pasos por segundo/);
});

test('Salud: Cómputo dice la verdad de la percepción nativa y no repite los Hz', () => {
  assert.equal(textoComputo(salud()), 'CPU');
  assert.equal(textoComputo(salud({ gpuPercepcion: gpuNativa({ estado: 'reposo' }) })), 'GPU 0 · nativa (reposo <256)');
  assert.equal(textoComputo(salud({ gpuPercepcion: gpuNativa({ estado: 'ok' }) })), 'GPU 0 · nativa (activa)');
  assert.equal(textoComputo(salud({ gpuPercepcion: gpuNativa({ estado: 'no-compilado', addonCargado: false }) })), 'CPU (addon sin compilar)');
  assert.equal(textoComputo(salud({ gpuPercepcion: gpuNativa({ habilitada: false }) })), 'CPU');
  assert.equal(textoComputo(salud({ gpu: [{ dispositivo: 1, estado: 'ok' }], gpuPercepcion: gpuNativa() })), 'GPU 1', 'las tarjetas del corredor mandan si existen');
  const html = renderPanelSalud(salud({ gpuPercepcion: gpuNativa({ estado: 'reposo' }) }));
  assert.match(html, /Cómputo<strong>GPU 0 · nativa \(reposo &lt;256\)<\/strong>/);
  assert.doesNotMatch(html, /health\.gpuPercepcion\.(vramBytes|aceptadas)/);
  const activa = renderPanelSalud(salud({ gpuPercepcion: gpuNativa({ estado: 'ok' }) }));
  assert.match(activa, /data-fuente="health\.gpuPercepcion\.vramBytes"[^>]*>VRAM de percepción<strong>512 MiB/);
  assert.match(activa, /data-fuente="health\.gpuPercepcion\.aceptadas"[^>]*>Lotes GPU aceptados<strong>118/);
  assert.doesNotMatch(html, /Pasos por segundo/);
});

test('Salud: estado real del guardado, último paso y diagnóstico de 24 h con ceros legítimos marcados', () => {
  const html = renderPanelSalud(salud({ ultimoTickGuardado: 1200, ultimoGuardado: 1_000_000, ultimoGuardadoMs: 420, segundosDesdeUltimoPaso: 2.5, epoca: 3,
    diagnostico: { duras24h: 0, blandas24h: 2, ultimaViolacion: null, errorBitacora: null, registrosSinBitacora: 0, historialBitacora: 'completo' } }),
  { ahora: 1_012_000 });
  assert.match(html, /Último guardado<strong>paso 1\.200 · hace 12 s · 420 ms<\/strong>/);
  assert.match(html, /data-metrica="guardado" data-fuente="health\.ultimoGuardado"/);
  assert.match(html, /Último paso<strong>hace 2,5 s/);
  assert.match(html, /Violaciones graves<strong>0<\/strong>/);
  assert.match(html, /data-fuente="health\.diagnostico\.duras24h" data-cero-legitimo="true"/);
  assert.doesNotMatch(html, /data-fuente="health\.diagnostico\.blandas24h" data-cero-legitimo/, 'un 2 no es un cero legítimo');
  assert.match(html, /data-metrica="recargas" data-fuente="health\.recargas" data-cero-legitimo="true"/);
  assert.match(html, /Bitácora completo/);
  assert.match(html, /Época<strong>3/);
  // Campos opcionales ausentes: no se inventa nada.
  const pelado = renderPanelSalud(salud());
  assert.doesNotMatch(pelado, /Último guardado|Último paso|Diagnóstico|Época/);
  sinFalsos(html + pelado);
});

test('Salud: el guardado sale entero de /health (paso, hora y coste del MISMO guardado); null y 0 no son una fecha', () => {
  const sin = (c: Partial<SaludVisible>): string => renderPanelSalud(salud(c), { ahora: 1_012_000 });
  // `null` (nunca guardó en esta ejecución) y `0` (sin fecha, no 1970): «Sin guardado todavía», aunque venga un paso 0 o un coste.
  for (const caso of [{ ultimoGuardado: null }, { ultimoGuardado: null, ultimoTickGuardado: 0 }, { ultimoGuardado: 0, ultimoTickGuardado: 0, ultimoGuardadoMs: 12 }, { ultimoGuardado: 0 }] as Partial<SaludVisible>[]) {
    const html = sin(caso);
    assert.match(html, /Último guardado<strong>Sin guardado todavía<\/strong>/, JSON.stringify(caso));
    assert.doesNotMatch(html, /paso 0|hace \d+ (h|min|s)|1970|\b12 ms/, `no se inventa un paso, una antigüedad ni un coste: ${JSON.stringify(caso)}`);
  }
  // Paso 0 SOLO con una hora real.
  assert.match(sin({ ultimoGuardado: 1_000_000, ultimoTickGuardado: 0 }), /Último guardado<strong>paso 0 · hace 12 s<\/strong>/);
  // El coste solo viene de /health y solo con un guardado real: sin él no se dibuja nada de otro fotograma.
  assert.doesNotMatch(sin({ ultimoGuardado: 1_000_000, ultimoTickGuardado: 5200 }), /· \d+ ms/);
  assert.match(sin({ ultimoGuardado: 1_000_000, ultimoTickGuardado: 5200, ultimoGuardadoMs: 1840 }), /paso 5\.200 · hace 12 s · 1\.840 ms/);
  // `renderPanelSalud` ya no acepta un coste de fuera (el del fotograma de otro tick).
  assert.equal(renderPanelSalud(salud({ ultimoGuardado: 1_000_000, ultimoTickGuardado: 5200 }), { ahora: 1_012_000, ultimoGuardadoMs: 21.06 } as never).includes('21 ms'), false);
});

test('pedirSalud conserva ultimoGuardadoMs y descarta uno mal formado sin perder el resto', async () => {
  const original = globalThis.fetch;
  try {
    const base = { estado: 'ok', tick: 5200, ticksPorSegundo: 10, gpu: [], recargas: 0, ultimoGuardado: 1_000_000, ultimoTickGuardado: 5159 };
    globalThis.fetch = (async () => new Response(JSON.stringify({ ...base, ultimoGuardadoMs: 1840 }), { status: 200 })) as typeof fetch;
    assert.equal((await pedirSalud(new AbortController().signal)).ultimoGuardadoMs, 1840);
    globalThis.fetch = (async () => new Response(JSON.stringify({ ...base, ultimoGuardadoMs: -3 }), { status: 200 })) as typeof fetch;
    const mala = await pedirSalud(new AbortController().signal);
    assert.equal(mala.ultimoGuardadoMs, undefined);
    assert.equal(mala.ultimoTickGuardado, 5159);
  } finally { globalThis.fetch = original; }
});

test('Salud: data-fuente exacto del Cómputo según de dónde sale (health.gpu o health.gpuPercepcion)', () => {
  assert.match(renderPanelSalud(salud({ gpuPercepcion: gpuNativa({ estado: 'reposo' }) })), /data-fuente="health\.gpuPercepcion\.estado">Cómputo/);
  assert.match(renderPanelSalud(salud()), /data-fuente="health\.gpu">Cómputo<strong>CPU/);
  // Con tarjetas del corredor, el texto sale de `health.gpu` aunque la percepción esté habilitada.
  assert.match(renderPanelSalud(salud({ gpu: [{ dispositivo: 1, estado: 'ok' }], gpuPercepcion: gpuNativa() })), /data-fuente="health\.gpu">Cómputo<strong>GPU 1/);
});

/* ------------------------------ Cinta V33 ------------------------------ */

const metaCinta = (c: Partial<CintaMeta> = {}): Partial<CintaMeta> => ({ version: 3, estado: 'ok', bytes: 377 * 1048576, topeBytes: 50 * 1024 ** 3,
  niveles: [{ nivel: 0, paso: 1, t0: 0, t1: 100, bytes: 300 * 1048576, fotogramas: 3200 }, { nivel: 1, paso: 10, t0: 0, t1: 100, bytes: 50 * 1048576, fotogramas: 320 },
    { nivel: 4, paso: 24000, t0: 0, t1: 100, bytes: 1048576, fotogramas: 4 }],
  paginasDormidas: 42, formatoColumnar: true, bloqueL0: 16, cuantizada: true, ...c });

test('Cinta V33: tamaño frente al tope, niveles, páginas dormidas, fmt=col, bloque L0 y cuantización', () => {
  assert.equal(bytesLegibles(377 * 1048576), '377 MiB');
  assert.equal(bytesLegibles(50 * 1024 ** 3), '50 GiB');
  const almacen = leerAlmacenCinta(metaCinta())!;
  const completa = renderCintaTelemetria(almacen);
  assert.match(completa, /En disco<strong>377 MiB \/ 50 GiB · 0,7 %<\/strong>/);
  assert.match(completa, /data-fuente="cinta\.bytes"/);
  assert.match(completa, /Páginas dormidas<strong>42/);
  assert.match(completa, /Formato columnar<strong>Sí \(fmt=col\)/);
  assert.match(completa, /Bloque L0<strong>16 fotogramas/);
  assert.match(completa, /Cuantización<strong>Sí/);
  assert.match(completa, /<b>n0<\/b> 3\.200 fotogramas · 300 MiB/);
  assert.match(completa, /<b>n4<\/b> 4 fotogramas · 1 MiB/);
  const compacta = renderCintaTelemetria(almacen, 'compacta');
  assert.doesNotMatch(compacta, /cinta-niveles/, 'el desglose por nivel vive en el menú ⋯');
  assert.match(compacta, /En disco/);
  // Opcionales ausentes (servidor anterior): no se pintan; sin tamaño no hay bloque.
  const antigua = renderCintaTelemetria(leerAlmacenCinta(metaCinta({ paginasDormidas: undefined, formatoColumnar: undefined, bloqueL0: undefined, cuantizada: undefined })));
  assert.doesNotMatch(antigua, /Páginas dormidas|Formato columnar|Bloque L0|Cuantización/);
  assert.equal(leerAlmacenCinta({ ...metaCinta(), bytes: undefined }), null);
  assert.match(renderCintaTelemetria(null), /aún no informó su tamaño/);
  assert.match(seccionCinta(true, 'error', almacen), /Con error/);
  assert.equal(seccionCinta(false, 'ok', almacen), '');
});

test('Cinta V33 en la barra del DVR: el menú ⋯ trae la telemetría con el tamaño real', () => {
  const estado: DvrBarState = { playing: true, speed: 1, currentTick: 100, minTick: 0, maxTick: 200, latestDay: 1, simHz: 60, serie: [], bifurcaciones: [], lagunas: [],
    nivel: 0, aheadOfPlayhead: 0, atLiveEdge: false, almacen: leerAlmacenCinta(metaCinta())! };
  const html = renderDvrBar(estado);
  assert.match(html, /data-dvr-cinta/);
  assert.match(html, /377 MiB \/ 50 GiB/);
  assert.match(html, /<b>n1<\/b> 320 fotogramas/);
  assert.match(html, /fmt=col/);
  assert.match(renderDvrBar({ ...estado, almacen: null }), /aún no informó su tamaño/);
});

/* ----------------------- 2 · Vida ----------------------- */

const persona = (id: string, c: Partial<PersonView> = {}): PersonView => ({ id, name: `P${id}`, role: 'neighbor', x: 1, y: 1, color: '#abc', action: 'rest', reason: '', energy: .8, hunger: .2, fatigue: .1, need: '', recentMemory: null, ...c } as PersonView);
const cuerpo = (reserva: number, embrion = false) => ({ reserva, embrion, masa: 60 } as unknown as NonNullable<PersonView['cuerpoVisto']>);

test('Natalidad V23: sin la frase falsa «el servidor todavía no envió el resumen» y con lo real', () => {
  const v23: WorldView = { ...base(), materia: {} as WorldView['materia'], people: [persona('a', { cuerpoVisto: cuerpo(.8, true), lifeStage: 'adult' }), persona('b', { cuerpoVisto: cuerpo(.3), lifeStage: 'adult' })],
    stats: { totals: { births: 40 }, history: [] } as unknown as WorldView['stats'] };
  const html = seccionNacimientos(v23);
  assert.doesNotMatch(html, /todavía no envió el resumen de fertilidad/);
  assert.match(html, /data-natality-step="reserva-v23"/);
  assert.match(html, /Nacimientos acumulados: 40/);
  assert.match(html, /natalidad por reserva/);
  assert.match(html, /data-natality-reserva="ok"/, 'seccionReservaV23 está conectada');
  assert.match(html, /Gestando ahora<strong>1<\/strong>/);
  assert.doesNotMatch(html, /—/, 'ningún guion por un dato que no aplica');
  // Un mundo anterior sin resumen sigue diciéndolo (ahí sí falta).
  const viejo = seccionNacimientos({ ...base(), people: [persona('a')] });
  assert.match(viejo, /todavía no envió el resumen de fertilidad/);
});

test('Cooperación: no lee technology.dynamics.shared y no miente 0 cuando hubo enseñanzas', () => {
  const view: WorldView = { ...base(), stats: { totals: { cooperation: 30, teaching: 17, trade: 2, constructionHelp: 1, hunts: 3 }, inventionDynamics: { attempts: 0, accepted: 0, repairs: 0, waterCollected: 0, foodStored: 0, foodTaken: 0 } } as unknown as WorldView['stats'],
    technology: { dynamics: { shared: 0 } } as unknown as WorldView['technology'],
    tecnicaMundo: { tick: 4800, recetasRecordadas: 17, conRecetas: 9, procesosEnCurso: 2, intentos: 6867, porGeneracion: [[0, 10], [1, 7]] },
    performance: { comidaCompartida: 12 } as unknown as WorldView['performance'] };
  assert.equal('recetasEnsenadas' in desglose(view)!, false);
  const html = seccionJuntos(view, []);
  assert.doesNotMatch(html, /recetas pasadas|receta pasada|De ellas/);
  assert.match(html, /data-together="teaching"[^>]*data-fuente="world\.stats\.totals\.teaching"[\s\S]*?<strong>17<\/strong>/);
  assert.match(html, /Hoy el mundo recuerda 17 recetas distintas entre 9 personas/);
  assert.match(html, /data-fuente="world\.performance\.comidaCompartida" data-vivo="true">Comida compartida en los lugares de las regiones vivas<strong>12<\/strong>/);
  assert.doesNotMatch(html, /data-fuente="world\.performance\.comidaCompartida"[^>]*data-cero-legitimo/);
});

const susurro = (id: string, status: DivineWhisper['status']): DivineWhisper => ({ id, createdTick: 1, createdDay: 1, personId: null, intent: 'explore', x: 3, y: 4, note: `Nota ${id}`, status });

test('Mensajes Divinos: el recuento sale de /api/whispers y no hay guiones; mientras llega se dice «cargando»', () => {
  const w = { ...base(), stats: { totals: {}, census: { neighbors: 1, identities: 0, protectedCount: 0, lifeStage: { juvenile: 0, adult: 1, senescent: 0, unknown: 0 } } } as unknown as WorldView['stats'] };
  const lista = [susurro('a', 'latent'), susurro('b', 'latent'), susurro('c', 'heard'), susurro('d', 'fulfilled')];
  const html = renderMundoDeepStats(w, 'life', null, null, { whispers: lista });
  assert.match(html, /data-fuente="whispers\.latent"[^>]*><span>Latentes<\/span><strong>2<\/strong>/);
  assert.match(html, /<span>Escuchados<\/span><strong>1<\/strong>/);
  assert.match(html, /<span>Cumplidos<\/span><strong>1<\/strong>/);
  assert.match(html, /data-fuente="whispers\.faded"[^>]*data-cero-legitimo="true"><span>Desvanecidos<\/span><strong>0<\/strong>/);
  assert.match(html, /data-fuente="whispers\.total"[^>]*>Registro recibido: 4 mensajes/);
  const bloque = html.slice(html.indexOf('Mensajes Divinos activos'));
  assert.doesNotMatch(bloque, /<strong>—<\/strong>/);
  assert.equal((bloque.match(/data-whisper="/g) ?? []).length, 3, 'activos = latentes + escuchados');
  const cargando = renderMundoDeepStats(w, 'life', null, null, { whispers: null, whispersAusencia: 'cargando' });
  assert.match(cargando, /Cargando el registro de mensajes divinos/);
  assert.doesNotMatch(cargando.slice(cargando.indexOf('Mensajes Divinos activos')), /<strong>—<\/strong>/);
  assert.match(renderMundoDeepStats(w, 'life', null, null, { whispers: null, whispersAusencia: 'fotograma' }), /no guarda el registro de mensajes divinos/);
  // Sin `extras`, el registro del estado del mundo (grabaciones) sigue siendo la fuente.
  assert.match(renderMundoDeepStats({ ...w, whispers: [susurro('z', 'latent')] }, 'life'), /<span>Latentes<\/span><strong>1<\/strong>/);
});

/* ----------------------- 3 · Oficios ----------------------- */

test('Oficios 100 % sobre tecnicaMundo: sin química algebraica, sin technology.dynamics y con data-fuente', () => {
  const w: WorldView = { ...base(), tecnicaMundo: { tick: 4800, recetasRecordadas: 17, conRecetas: 9, procesosEnCurso: 2, intentos: 6867, perdidas: 0, redescubrimientos: 3, porGeneracion: [[0, 10], [2, 7]] },
    people: [persona('a', { craftFocus: 'Cerámica' })],
    // Restos heredados que ya no se leen:
    chemistry: { formulas: [], totalFormulas: 99, totalLots: 3, maxTemperatureTier: 2 } as unknown as WorldView['chemistry'],
    technology: { recipes: [], items: [], dynamics: { recipes: 27, attempts: 100, shared: 33 } } as unknown as WorldView['technology'] };
  const profundo = renderMundoDeepStats(w, 'technology');
  const global = tecnicaGrabada(w, null);
  const todo = profundo + global;
  assert.doesNotMatch(todo, /Química algebraica|Fórmulas descubiertas|Lotes activos|Mayor nivel de horno|Top 8 fórmulas/);
  assert.doesNotMatch(todo, /Herramientas forjadas|Recetas registradas|Productos fabricados|Flujo de recetas y organización|Recetas compartidas/);
  assert.match(global, /data-fuente="world\.tecnicaMundo\.recetasRecordadas" data-vivo="true"><span>Recetas distintas recordadas<\/span><strong>17<\/strong>/);
  assert.match(global, /data-fuente="world\.tecnicaMundo\.conRecetas"/);
  assert.match(global, /data-fuente="world\.tecnicaMundo\.procesosEnCurso"/);
  assert.match(global, /data-fuente="world\.tecnicaMundo\.intentos"[^>]*><span>Intentos<\/span><strong>6\.867<\/strong>/);
  assert.match(global, /data-fuente="world\.tecnicaMundo\.perdidas" data-cero-legitimo="true"/);
  assert.doesNotMatch(global, /data-fuente="world\.tecnicaMundo\.redescubrimientos" data-cero-legitimo/, 'un 3 no es un cero legítimo');
  assert.match(profundo, /data-fuente="world\.tecnicaMundo\.porGeneracion"/);
  assert.match(profundo, /Generación 2/);
  assert.match(profundo, /Cerámica/);
  assert.equal(typeof (technologyArt as Record<string, unknown>).technologyPane, 'undefined', 'technologyPane se borró');
  sinFalsos(todo);
});

/* ----------------------- 4 · Paisaje ----------------------- */

const obra = (id: string, c: Partial<StructureTelemetry> = {}): StructureTelemetry => ({ id, x: 0, y: 0, blueprintId: 'b', name: id, components: ['frame'], condition: .9, water: 0, food: 0, uses: 0, builtAt: 0, builderId: null, ...c } as StructureTelemetry);

test('Paisaje: las obras V23 salen de faseObra y cells, y los campos muertos no se dibujan', () => {
  const obras = [
    obra('en-curso', { faseObra: { terminada: false, pendientes: [{ x: 0, y: 0 }, { x: 1, y: 0 }] }, cells: [{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 2, y: 0 }], piezas: [{ x: 0, y: 0, rol: 'pieza', forma: 0, principal: 1, masa: 12.5, T: 290 }] }),
    obra('terminada', { faseObra: { terminada: true, pendientes: [] }, cells: [{ x: 5, y: 5 }], food: 3 }),
    obra('ruina', { faseObra: { terminada: false, pendientes: [], enRuinas: true }, piezas: [] }),
  ];
  const r = structureRollup(obras);
  assert.equal(r.sites, 1, 'una ruina no es una obra en curso');
  assert.equal(r.multiTile, 1);
  assert.equal(r.footprintTiles, 3 + 1 + 1, 'suma de cells.length (1 casilla para la obra sin cells)');
  assert.equal(r.terminadas, 1); assert.equal(r.ruinas, 1); assert.equal(r.casillasPendientes, 2);
  assert.equal(r.piezas, 1); assert.equal(r.masaPiezasKg, 12.5);
  assert.equal(r.wood, undefined); assert.equal(r.installed, undefined);
  const mundo: WorldView = { ...base(), structures: obras as unknown as WorldView['structures'], stats: { cultivatedTiles: 1, polyominoStructures: 1, materials: { wood: 0, stone: 0 }, wildlife: {}, actions: {}, totals: {} } as unknown as WorldView['stats'] };
  const html = renderLandTelemetry(mundo);
  for (const [k, v] of [['Obras en curso', '1'], ['Obras terminadas', '1'], ['Obras en ruinas', '1'], ['Casillas aún sin pieza', '2'], ['Obras de varias casillas', '1'], ['Casillas de huella', '5'], ['Piezas de obra colocadas', '1']] as const) {
    assert.match(html, new RegExp(`<span[^>]*>${k}<strong[^>]*>${v}</strong>`), `${k}: ${v}`);
  }
  assert.match(html, /Masa de las piezas<strong[^>]*>12,5 kg/);
  for (const muerto of ['Madera almacenada', 'Piedra almacenada', 'Tecnología instalada']) assert.doesNotMatch(html, new RegExp(muerto), `${muerto} no tiene fuente en V23`);
  const sec = html.slice(html.indexOf('Almacenes y obras'));
  assert.doesNotMatch(sec.slice(0, sec.indexOf('</section>')), /<strong[^>]*>—<\/strong>/);
  const caminos = renderRoadsAndBuildingsRollup(mundo);
  for (const muerto of ['Calzadas empedradas', 'Enlaces de sinergia', 'Fórmulas descubiertas']) assert.doesNotMatch(caminos, new RegExp(muerto));
  const tierra = renderMundoDeepStats({ ...mundo, stats: { ...mundo.stats!, pavedTiles: 9, synergyLinks: 4 } }, 'land');
  assert.doesNotMatch(tierra, /Calzadas pavimentadas|Sinergias entre obras|Nivel de horno/);
  assert.doesNotMatch(tierra, /<strong[^>]*>—<\/strong>/);
});

/* ----------------------- 5 · Inspector ----------------------- */

test('Inspector: sin «Contador legado» y el cansancio animal solo donde V23 lo escribe', () => {
  assert.equal(typeof (inspector as Record<string, unknown>).fichaMateriales, 'undefined', 'fichaMateriales («Madera 0 / Piedra 0 · Contador legado») se borró');
  const heredado = { energy: .7, hunger: .2, thirst: .1, fatigue: .35, health: 1 };
  assert.match(inspector.necesidadesAnimal(heredado), /Cansancio/, 'un animal heredado sí acumula cansancio (animals.ts: exertBody/advanceBody)');
  // ley-fauna.ts `reflejar()` escribe fatigue = 0 en cada decisión de un animal V23 y nada más lo toca.
  const v23 = { ...heredado, fatigue: 0, cuerpoVisto: { reserva: .5 } as unknown as AnimalView['cuerpoVisto'] };
  const html = inspector.necesidadesAnimal(v23);
  assert.doesNotMatch(html, /Cansancio/);
  for (const etiqueta of ['Energía', 'Hambre', 'Sed', 'Salud']) assert.match(html, new RegExp(etiqueta));
  assert.equal(inspector.animalConCansancio({ v23: { miedo: 0, linaje: 1 } }), false);
  assert.equal(inspector.animalConCansancio({}), true);
  // Las personas siguen mostrando el cansancio (su cuerpo sí lo mueve).
  assert.match(inspector.necesidadesPersona({ need: '', energy: .5, hunger: .2, thirst: .1, fatigue: .4 }), /Cansancio/);
});

/* ----------------------- 6 · Cierre de la revisión cruzada (V34) ----------------------- */

test('Proyección: en Borde vivo es una lectura actual de /api/world; en Historia se rotula como del fotograma y un 0 no se pinta', () => {
  const r = runtimeMotor({ projectionMs: 21.06 });
  // Borde vivo con la cinta: el fotograma trae 21,06 ms de cuando se grabó; se muestra la lectura viva (1,68) y su ruta real.
  const vivo = seccionServidor(r, false, { ms: 1.68, origen: 'vivo' });
  assert.match(vivo, /data-metrica="proyeccion" data-fuente="api\.world\.performance\.projectionMs" data-vivo="true" data-proyeccion-ms="1\.68"><span>Proyección<\/span><strong>1,68 ms/);
  assert.doesNotMatch(vivo, /21,06/);
  // Aún sin lectura viva: no se pinta la del fotograma como si fuera de ahora.
  assert.doesNotMatch(seccionServidor(r, false, null), /Proyección/);
  // Historia: la del fotograma, rotulada como tal.
  const historia = seccionServidor(r, true);
  assert.match(historia, /Proyección \(fotograma histórico\)<\/span><strong>21,06 ms/);
  assert.match(historia, /Medida en el momento del fotograma grabado/);
  // El 0 inicial del contador no es una medida: ni en Historia ni en un servidor directo ni como lectura viva.
  for (const html of [seccionServidor(runtimeMotor({ projectionMs: 0 }), true), seccionServidor(runtimeMotor({ projectionMs: 0 })), seccionServidor(r, false, { ms: 0, origen: 'vivo' })]) assert.doesNotMatch(html, /Proyección/);
  assert.doesNotMatch(seccionServidor({ ...r, projectionMs: undefined as unknown as number }, true), /Proyección/);
  // Sin proyección explícita (servidor directo por WebSocket), el propio runtime vale si es > 0.
  assert.match(seccionServidor(r), /data-fuente="world\.performance\.projectionMs"[^>]*><span>Proyección<\/span><strong>21,06 ms/);
  // `renderRendimiento` la pasa tal cual.
  const motor = vistaMotor(telemetria(), salud(), r);
  const pantalla = renderRendimiento({ enVivo: true, sello: '', motor, luz: luzMotor(motor), runtime: r, grabada: false, proyeccion: { ms: .57, origen: 'vivo' }, cinta: '', navegador: '' });
  assert.match(pantalla, /Proyección<\/span><strong>0,57 ms/);
});

test('GPU nativa: un valor positivo sub-resolución se dice «<0,1», el cero exacto sigue siendo cero y el data-fuente es el real', () => {
  const g = gpuNativa({ paredMs: .01, cudaMs: .04, vramBytes: 1024, aceptadas: 5 });
  const html = panelMotor(vistaMotor(telemetria({ gpuPercepcion: g }), salud(), runtimeMotor()));
  assert.match(html, /Tiempo de pared<strong>&lt;0,1 ms<\/strong>/);
  assert.match(html, /Tiempo CUDA<strong>&lt;0,1 ms<\/strong>/);
  assert.match(html, /VRAM<strong>&lt;0,1 MiB<\/strong>/);
  assert.doesNotMatch(html, />0 ms<|>0 MiB</, 'ningún positivo se redondea a 0');
  // El cero exacto medido sigue marcado como legítimo (contadores) y no inventa tiempos.
  const ceros = panelMotor(vistaMotor(telemetria({ gpuPercepcion: gpuNativa({ aperturas: 0, aceptadas: 0, rechazadas: 0, respaldos: 0, paredMs: 0, cudaMs: 0, vramBytes: 0, duenosActivos: 0 }) }), salud(), runtimeMotor()));
  assert.match(ceros, /data-fuente="motor\.gpuPercepcion\.aperturas"[^>]*data-cero-legitimo="true">Aperturas<strong>0<\/strong>/);
  assert.doesNotMatch(ceros, /Tiempo de pared|Tiempo CUDA|VRAM/);
  // La fuente: de la telemetría del motor → motor.gpuPercepcion.*; de /health → health.gpuPercepcion.*.
  assert.match(html, /data-fuente="motor\.gpuPercepcion\.paredMs"/);
  assert.doesNotMatch(html, /health\.gpuPercepcion/);
  const desdeSalud = panelMotor(vistaMotor(telemetria({ gpuPercepcion: undefined }), salud({ gpuPercepcion: g }), runtimeMotor()));
  assert.match(desdeSalud, /data-fuente="health\.gpuPercepcion\.paredMs"/);
  assert.match(desdeSalud, /data-fuente="health\.gpuPercepcion\.estado"/);
  assert.doesNotMatch(desdeSalud, /motor\.gpuPercepcion/);
  const sinMotor = panelMotor(vistaMotor(null, salud({ gpuPercepcion: g }), runtimeMotor({ motorActivo: false, fasesMedidas: true })));
  assert.match(sinMotor, /data-fuente="health\.gpuPercepcion\.aperturas"/);
  assert.doesNotMatch(sinMotor, /motor\.gpuPercepcion/);
});

test('firmaMotor cambia cuando una fila de la GPU nativa aparece o desaparece aunque el redondeo no la vea', () => {
  const firma = (c: Partial<TelemetriaGpuPercepcion>): string => { const v = vistaMotor(telemetria({ gpuPercepcion: gpuNativa({ vramBytes: 0, paredMs: 0, cudaMs: 0, ...c }) }), salud(), runtimeMotor()); return firmaMotor(v, luzMotor(v)); };
  const vacia = firma({});
  assert.notEqual(firma({ vramBytes: 1024 }), vacia, 'una fila VRAM sub-resolución es una fila nueva');
  assert.notEqual(firma({ paredMs: .01 }), vacia, 'un tiempo de pared sub-resolución es una fila nueva');
  assert.notEqual(firma({ cudaMs: .01 }), vacia, 'un tiempo CUDA sub-resolución es una fila nueva');
  const v = vistaMotor(telemetria(), salud(), runtimeMotor()), w = vistaMotor(telemetria({ gpuPercepcion: undefined }), salud({ gpuPercepcion: gpuNativa() }), runtimeMotor());
  assert.notEqual(firmaMotor(v, luzMotor(v)), firmaMotor(w, luzMotor(w)), 'otra fuente (motor o health) es otro dibujo');
});

test('Cinta: un positivo sub-resolución se dice «<0,1 %» (16 MiB de 50 GiB), no «0 %»; firmaCinta cubre todo lo que se dibuja', () => {
  const chica = renderCintaTelemetria(leerAlmacenCinta(metaCinta({ bytes: 16 * 1048576 })), 'compacta');
  assert.match(chica, /En disco<strong>16 MiB \/ 50 GiB · &lt;0,1 %<\/strong>/);
  assert.doesNotMatch(chica, /· 0 %|· 0,0 %/);
  assert.match(renderCintaTelemetria(leerAlmacenCinta(metaCinta({ bytes: 0 })), 'compacta'), /En disco<strong>0 B \/ 50 GiB · 0 %<\/strong>/, 'el cero exacto sigue siendo 0');
  const almacen = leerAlmacenCinta(metaCinta())!;
  const f = (a: ReturnType<typeof leerAlmacenCinta>, e: 'ok' | 'error' = 'ok'): string => firmaCinta(a, e);
  const base_ = f(almacen);
  const cambios: [string, ReturnType<typeof leerAlmacenCinta>, 'ok' | 'error'][] = [
    ['bytes', leerAlmacenCinta(metaCinta({ bytes: 378 * 1048576 })), 'ok'], ['topeBytes', leerAlmacenCinta(metaCinta({ topeBytes: 60 * 1024 ** 3 })), 'ok'],
    ['paginasDormidas', leerAlmacenCinta(metaCinta({ paginasDormidas: 43 })), 'ok'], ['formatoColumnar', leerAlmacenCinta(metaCinta({ formatoColumnar: false })), 'ok'],
    ['bloqueL0', leerAlmacenCinta(metaCinta({ bloqueL0: 32 })), 'ok'], ['cuantizada', leerAlmacenCinta(metaCinta({ cuantizada: false })), 'ok'],
    ['niveles', leerAlmacenCinta(metaCinta({ niveles: [{ nivel: 0, paso: 1, t0: 0, t1: 100, bytes: 301 * 1048576, fotogramas: 3200 }] })), 'ok'],
    ['estado', almacen, 'error'], ['sin almacén', null, 'ok']];
  for (const [campo, a, e] of cambios) assert.notEqual(f(a, e), base_, `firmaCinta ignora «${campo}»`);
  assert.equal(f(leerAlmacenCinta(metaCinta())), base_, 'la misma meta, la misma firma');
});

test('Mensajes Divinos: el aviso de fallo y la marca de lectura salen del registro leído, no de datos mezclados', () => {
  const w = { ...base(), stats: { totals: {}, census: { neighbors: 1, identities: 0, protectedCount: 0, lifeStage: { juvenile: 0, adult: 1, senescent: 0, unknown: 0 } } } as unknown as WorldView['stats'] };
  const fallo = renderMundoDeepStats(w, 'life', null, null, { whispers: null, whispersAusencia: 'fallo' });
  assert.match(fallo, /No se pudo leer el registro de mensajes divinos; se reintenta/);
  assert.doesNotMatch(fallo.slice(fallo.indexOf('Mensajes Divinos activos')), /<strong>—<\/strong>|Cargando el registro/);
  const leido = renderMundoDeepStats(w, 'life', null, null, { whispers: [susurro('a', 'fulfilled')], whispersTick: 5200 });
  assert.match(leido, /Registro recibido: 1 mensaje \(leído en el paso 5\.200\)\./);
  assert.doesNotMatch(leido, /La última lectura falló/);
  const viejo = renderMundoDeepStats(w, 'life', null, null, { whispers: [susurro('a', 'fulfilled')], whispersTick: 5200, whispersObsoletos: true });
  assert.match(viejo, /La última lectura falló: se muestra la anterior\./);
});

test('«Pedir los pasos» solo se ofrece si pulsarlo puede hacer algo', () => {
  const resumen = { id: 'recipe-3', name: 'Romper 3', generation: 1, parents: [], capacities: {}, inventorId: null, tick: 1, uses: 0, usefulness: 0 } as unknown as Parameters<typeof technologyArt.recipeCard>[0];
  assert.match(technologyArt.recipeCard(resumen), /<button class="entity-link" data-recipe="recipe-3">Pedir los pasos<\/button>/, 'consulta posible: el botón se queda');
  assert.match(technologyArt.recipeCard(resumen, undefined, 'disponible'), /Pedir los pasos/);
  const historia = technologyArt.recipeCard(resumen, undefined, 'historia');
  assert.doesNotMatch(historia, /<button/);
  assert.match(historia, /data-pasos-estado="historia"[^>]*>[^<]*fotograma histórico no trae los pasos/);
  const nula = technologyArt.recipeCard(resumen, undefined, 'no-disponible');
  assert.doesNotMatch(nula, /<button/);
  assert.match(nula, /Pasos no disponibles/);
  const pendiente = technologyArt.recipeCard(resumen, undefined, 'pendiente');
  assert.doesNotMatch(pendiente, /<button/);
  assert.match(pendiente, /Pidiendo los pasos/);
});

test('Navegador y Recepción: ninguna tarjeta con ceros de arranque ni «—» (el módulo de Rendimiento no pinta Recargas dos veces)', () => {
  // El panel de «Este navegador» se arma en game.ts; aquí se fija lo que `renderRendimiento` y el panel Motor garantizan.
  const motor = vistaMotor(telemetria(), salud({ recargas: 2 }), runtimeMotor());
  const pantalla = renderRendimiento({ enVivo: true, sello: '', motor, luz: luzMotor(motor), runtime: runtimeMotor(), grabada: false, cinta: '', navegador: '' });
  assert.doesNotMatch(pantalla, /Recargas/);
  assert.match(renderPanelSalud(salud({ recargas: 2 })), /data-metrica="recargas"[^>]*>Recargas<strong>2<\/strong>/);
});

/* ----------------------- Cierre de la re-verificación de Codex Sol (9 puntos) ----------------------- */

test('Proyección: una medida sub-resolución dice «<0,1 ms» (nunca «0 ms»), viva o de un fotograma; 0,57 y 18,25 conservan sus dos decimales', () => {
  const r = runtimeMotor();
  assert.match(seccionServidor(r, false, { ms: 0.001, origen: 'vivo' }), /Proyección<\/span><strong>&lt;0,1 ms</);
  assert.match(seccionServidor(r, true, { ms: 0.001, origen: 'fotograma' }), /Proyección \(fotograma histórico\)<\/span><strong>&lt;0,1 ms</);
  assert.doesNotMatch(seccionServidor(r, false, { ms: 0.001, origen: 'vivo' }), /Proyección<\/span><strong>0 ms/);
  assert.match(seccionServidor(r, false, { ms: 0.57, origen: 'vivo' }), /Proyección<\/span><strong>0,57 ms</);
  assert.match(seccionServidor(runtimeMotor({ projectionMs: 18.25 })), /Proyección<\/span><strong>18,25 ms</);
});

test('Proyección: la firma de Rendimiento usa el texto exacto que se dibuja (0,049 y 0,051 no comparten firma; 0,571 y 0,574 sí)', () => {
  const dibujado = (ms: number): string => seccionServidor(runtimeMotor(), false, { ms, origen: 'vivo' }).match(/Proyección<\/span><strong>([^<]+)</)![1]!.replace('&lt;', '<');
  for (const ms of [0.001, 0.049, 0.051, 0.57, 0.571, 0.574, 18.25]) assert.equal(proyeccionTexto(ms), dibujado(ms), `la firma de ${ms} es el texto dibujado`);
  assert.equal(proyeccionTexto(0.049), '<0,1 ms'); assert.equal(proyeccionTexto(0.051), '0,1 ms');
  assert.notEqual(proyeccionTexto(0.049), proyeccionTexto(0.051), 'un cambio visible (<0,1 ms → 0,1 ms) invalida la firma');
  assert.equal(proyeccionTexto(0.571), proyeccionTexto(0.574), 'sin cambio visible no hay repintado');
});

test('Salud: cualquier sello finito <= 0 (incluido -1) se normaliza a null; el paso 0 solo vive con una fecha positiva', async () => {
  const original = globalThis.fetch;
  const leer = async (extra: Record<string, unknown>): Promise<SaludVisible> => {
    globalThis.fetch = (async () => new Response(JSON.stringify({ estado: 'ok', tick: 5200, ticksPorSegundo: 10, gpu: [], recargas: 0, ...extra }), { status: 200 })) as typeof fetch;
    return pedirSalud(new AbortController().signal);
  };
  try {
    for (const invalido of [0, -1, -1e9]) {
      const s = await leer({ ultimoGuardado: invalido, ultimoTickGuardado: 0, ultimoGuardadoMs: 12 });
      assert.equal(s.ultimoGuardado, null, `ultimoGuardado ${invalido} → null`);
      assert.equal(s.ultimoTickGuardado, undefined, 'un paso 0 sin fecha positiva no se conserva');
      assert.match(renderPanelSalud(s, { ahora: 1_012_000 }), /Último guardado<strong>Sin guardado todavía<\/strong>/);
    }
    const real = await leer({ ultimoGuardado: 1_000_000, ultimoTickGuardado: 0 });
    assert.equal(real.ultimoGuardado, 1_000_000);
    assert.equal(real.ultimoTickGuardado, 0, 'el paso 0 se conserva cuando lo confirma una fecha > 0');
    assert.equal((await leer({ ultimoGuardado: null })).ultimoGuardado, null);
    assert.equal('ultimoGuardado' in await leer({ ultimoGuardado: 'ayer' }), false, 'un valor que no es un número se descarta como siempre');
  } finally { globalThis.fetch = original; }
});

test('Procedencia: «Tarjetas en respaldo de CPU» dice de qué DTO sale y la cinta en 0 bytes es un cero legítimo', () => {
  const conMotor = panelMotor(vistaMotor(telemetria({ gpuMs: [1], gpuBytes: [1048576], gpuEstado: ['cpu'] }), salud({ gpu: [{ dispositivo: 1, estado: 'cpu' }] }), runtimeMotor()));
  assert.match(conMotor, /data-fuente="motor\.gpuEstado"[^>]*>Tarjetas en respaldo de CPU/);
  assert.doesNotMatch(conMotor, /data-fuente="health\.gpu"[^>]*>Tarjetas en respaldo de CPU/);
  const soloSalud = renderPanelMotor(vistaMotor(null, salud({ gpu: [{ dispositivo: 1, estado: 'cpu' }] }), runtimeMotor({ motorActivo: false })), luzMotor(vistaMotor(null, salud(), runtimeMotor())));
  // Sin telemetría del motor las tarjetas salen de /health: la fuente es `health.gpu`, nunca la del DTO que no se usó.
  assert.match(soloSalud, /data-fuente="health\.gpu"[^>]*>Tarjetas en respaldo de CPU/);
  assert.doesNotMatch(soloSalud, /data-fuente="motor\.gpuEstado"/);
  const vacia = renderCintaTelemetria(leerAlmacenCinta(metaCinta({ bytes: 0 })));
  assert.match(vacia, /data-fuente="cinta\.bytes" data-vivo="true" data-cinta-tamano data-cero-legitimo="true"/);
  assert.doesNotMatch(renderCintaTelemetria(leerAlmacenCinta(metaCinta({ bytes: 1024 }))), /data-cero-legitimo="true"[^>]*>En disco|data-cinta-tamano data-cero-legitimo/);
});
