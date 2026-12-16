/**
 * Invariantes deterministas del SoA, del índice espacial y del mundo vivo.
 * Semilla fija, un solo hilo de historia y sin `Math.random`.
 */
import assert from 'node:assert/strict';
import test, { describe } from 'node:test';
import type { Tile } from '../src/shared/types.js';
import { RADIO_ALARMA, TAU_ALARMA } from '../src/shared/naturaleza.js';
import type { Animal } from '../src/world/animals.js';
import { ACTIONS, SPECIES, animalBiomass } from '../src/world/animals.js';
import { algunoCerca, filtrarCerca, primeroCerca, type Punto } from '../src/world/indice-puntos.js';
import {
  comprobarInvariante, comprobarInvariantes, comprobarLeyes, crearComprobador, crearObservadorNacimientos,
  listaInvariantes, type Invariante,
} from '../src/world/invariantes.js';
import { enlazarCtx, type CtxLey, type Ley } from '../src/world/motor/acceso.js';
import { CAMPOS_CUERPO, CUERPO_ANCHO, Clase, REF_NULA, genDe, slotDe } from '../src/world/motor/contratos.js';
import { createWorld } from '../src/world/mundo/crear.js';
import { clamp, distance, type Point } from '../src/world/mundo/geometria.js';
import type { World } from '../src/world/mundo/tipos.js';
import { ErrorFatalMotor } from '../src/world/paralelo/barrera.js';
import { parseParams, paramsOf, setParams } from '../src/world/params.js';
import {
  activate, bindWorldContext, clavesDeHalo, evictColdChunks, maintainRegions, normalizeViewport, projectTerrain,
  tileAt, tomarChunk, validCoordinate,
} from '../src/world/spatial.js';
import { CHUNK_SIZE, MAX_COORDINATE, chunkKey, generateChunk } from '../src/world/terrain.js';
import { firstTileAt, lastTileAt, tileLookup } from '../src/world/tile-index.js';
import {
  CAMPO_ALARMA, CAMPO_ALARMA_DESDE, alarmaEn, alarmaEnTerreno, alarmaPorAtaque, podarAlarmaLocal, subirAlarma,
} from '../src/world/soa/alarma.js';
import { PageArena, crearSAB, crecerSAB } from '../src/world/soa/arena.js';
import { abrirBarrera, cerrarBarrera, marcarTesela, type DestinoBarrera } from '../src/world/soa/barrera-percepcion.js';
import { FaunaSoA } from '../src/world/soa/fauna.js';
import { IndiceUid, MAX_FILAS_INDICE_UID } from '../src/world/soa/indice-uid.js';
import { TablaOrganismosSoA } from '../src/world/soa/organismos.js';
import type { PersonaFrente } from '../src/world/soa/personas.js';
import {
  OrganismosMundo, faunaDe, faunaRegistrada, olvidarOrganismos, organismosDe, registrarOrganismos,
  type MundoOrganismos,
} from '../src/world/soa/organismos-mundo.js';
import {
  PAGE_CELLS, PAGE_SIDE, REGION_PAGES, REGION_SIDE, SOA_COORDINATE_LIMIT, RegionTable, admissibleCoordinate,
  pageInRegion, pageOf, pageOffset, regionKey,
} from '../src/world/soa/region.js';
import {
  ArenaTerreno, ResidentFastAccess, TileStore, residentFastAccess, residentTileReader,
} from '../src/world/soa/terreno.js';
import {
  ResidentTopologyOwner, maintainResidentTile, residentTileRevision, residentTopologyToken, sameResidentTopology,
} from '../src/world/soa/topologia.js';

const SEMILLA = 20261216;
const REGION_BIAS = 2 ** 23;
const REGION_SPAN = 2 ** 24;

describe('SoA, espacial e invariantes', { concurrency: false }, () => {
  test('página y región: negativos, bordes y chunks distantes', () => {
    assert.equal(PAGE_SIDE, 16);
    assert.equal(PAGE_CELLS, 256);
    assert.equal(REGION_SIDE, 256);
    assert.equal(REGION_PAGES, 256);
    assert.equal(SOA_COORDINATE_LIMIT, 2 ** 30);

    const limite = SOA_COORDINATE_LIMIT;
    for (const valor of [-limite, -257, -16, -1, 0, 15, 16, limite - 1]) {
      assert.equal(admissibleCoordinate(valor), true, String(valor));
      assert.equal(pageOf(valor), Math.floor(valor / PAGE_SIDE), String(valor));
    }
    for (const valor of [-limite - 1, limite, 1.5, Number.NaN, Number.POSITIVE_INFINITY, 2 ** 31]) {
      assert.equal(admissibleCoordinate(valor), false, String(valor));
    }

    assert.equal(pageOf(-1), -1);
    assert.equal(pageOf(-16), -1);
    assert.equal(pageOf(-17), -2);
    assert.equal(pageOf(-257), -17);
    assert.equal(pageOf(15), 0);
    assert.equal(pageOf(16), 1);

    assert.equal(pageOffset(0, 0), 0);
    assert.equal(pageOffset(15, 0), 15);
    assert.equal(pageOffset(0, 15), 240);
    assert.equal(pageOffset(15, 15), 255);
    assert.equal(pageOffset(-1, -1), 255);
    assert.equal(pageOffset(-16, -16), 0);
    assert.equal(pageOffset(-17, -257), 255);
    assert.equal(pageOffset(-1, -16), 15);

    assert.equal(pageInRegion(0, 0), 0);
    assert.equal(pageInRegion(15, 15), 255);
    assert.equal(pageInRegion(16, 0), 0);
    assert.equal(pageInRegion(-1, -1), 255);
    assert.equal(pageInRegion(-16, -17), 240);
    assert.equal(pageInRegion(pageOf(-257), pageOf(-1)), pageOffset(-257, -1));
  });

  test('regionKey es inyectiva en el dominio admisible', () => {
    const minimo = pageOf(-SOA_COORDINATE_LIMIT) >> 4;
    const maximo = pageOf(SOA_COORDINATE_LIMIT - 1) >> 4;
    const rng = uniforme(SEMILLA);
    const muestras: [number, number][] = [];
    for (let rx = -4; rx <= 4; rx++) for (let ry = -4; ry <= 4; ry++) muestras.push([rx, ry]);
    muestras.push([minimo, minimo], [minimo, maximo], [maximo, minimo], [maximo, maximo], [minimo, 0], [0, maximo]);
    for (let i = 0; i < 256; i++) {
      muestras.push([
        minimo + Math.floor(rng() * (maximo - minimo + 1)),
        minimo + Math.floor(rng() * (maximo - minimo + 1)),
      ]);
    }
    const vistos = new Map<number, string>();
    for (const [rx, ry] of muestras) {
      const paginaX = rx << 4;
      const paginaY = ry << 4;
      const interiorX = paginaX + (rx < 0 ? 15 : 0);
      const interiorY = paginaY + 7;
      const clave = regionKey(paginaX, paginaY);
      assert.equal(regionKey(interiorX, interiorY), clave, `${rx},${ry}`);
      assert.equal(Number.isSafeInteger(clave), true);
      assert.equal(Math.floor(clave / REGION_SPAN) - REGION_BIAS, rx);
      assert.equal((clave % REGION_SPAN) - REGION_BIAS, ry);
      const firma = `${rx},${ry}`;
      const previa = vistos.get(clave);
      if (previa === undefined) vistos.set(clave, firma);
      else assert.equal(previa, firma);
    }
    assert.notEqual(regionKey(pageOf(-16), pageOf(-16)), regionKey(pageOf(-257), pageOf(0)));
    assert.equal(regionKey(pageOf(-1), pageOf(-16)), regionKey(pageOf(-16), pageOf(-1)));
    assert.notEqual(regionKey(0, 0), regionKey(16, 0));
  });

  test('RegionTable reserva, suelta y ordena regiones negativas y distantes', () => {
    const tabla = new RegionTable();
    assert.equal(tabla.size, 0);
    assert.equal(tabla.slot(0, 0), -1);
    assert.equal(tabla.slot(pageOf(-1), pageOf(-1)), -1);

    const cerca = tabla.region(0, 0, true);
    const otraVez = tabla.region(15, 15, false);
    assert.equal(otraVez, cerca);
    assert.equal(cerca!.regionX, 0);
    assert.equal(cerca!.regionY, 0);
    tabla.assign(0, 0, 4);
    tabla.assign(15, 15, 9);
    assert.equal(tabla.slot(0, 0), 4);
    assert.equal(tabla.slot(15, 15), 9);
    assert.equal(tabla.slot(1, 0), -1);
    assert.equal(cerca!.used, 2);
    assert.equal(tabla.size, 1);

    const negativa = pageOf(-1);
    tabla.assign(negativa, negativa, 2);
    const regionNegativa = tabla.region(negativa, negativa, false);
    assert.equal(regionNegativa!.regionX, -1);
    assert.equal(regionNegativa!.regionY, -1);
    assert.notEqual(regionNegativa, cerca);
    assert.equal(tabla.slot(pageOf(-16), pageOf(-16)), 2);
    assert.equal(tabla.slot(-16, -16), -1);

    const lejanaX = pageOf(SOA_COORDINATE_LIMIT - 1);
    const lejanaY = pageOf(-SOA_COORDINATE_LIMIT);
    tabla.assign(lejanaX, lejanaY, 70);
    const lejana = tabla.region(lejanaX, lejanaY, false);
    assert.equal(lejana!.regionX, lejanaX >> 4);
    assert.equal(lejana!.regionY, lejanaY >> 4);
    assert.equal(tabla.slot(lejanaX, lejanaY), 70);

    const orden = tabla.ordered().map(region => `${region.regionX},${region.regionY}`);
    const esperado = [...orden].sort((a, b) => {
      const [ax, ay] = a.split(',').map(Number);
      const [bx, by] = b.split(',').map(Number);
      return ay! - by! || ax! - bx!;
    });
    assert.deepEqual(orden, esperado);
    assert.equal(tabla.bytes, tabla.size * REGION_PAGES * Int32Array.BYTES_PER_ELEMENT);

    tabla.release(15, 15);
    assert.equal(tabla.slot(15, 15), -1);
    assert.equal(tabla.size, 3);
    tabla.release(0, 0);
    assert.equal(tabla.region(0, 0, false), undefined);
    assert.equal(tabla.slot(0, 0), -1);
    tabla.release(negativa, negativa);
    tabla.release(lejanaX, lejanaY);
    assert.equal(tabla.size, 0);
    assert.equal(tabla.bytes, 0);
  });

  test('PageArena reserva, recicla y rechaza el dominio', () => {
    const sab = crearSAB(4, 16);
    assert.equal(sab.byteLength, 4);
    crecerSAB(sab, 8);
    assert.equal(sab.byteLength, 8);
    crecerSAB(sab, 8);
    assert.equal(sab.byteLength, 8);
    assert.throws(() => crecerSAB(sab, -1), RangeError);
    assert.throws(() => crecerSAB(sab, 1.5), RangeError);
    assert.throws(() => crecerSAB(sab, 32), RangeError);

    assert.throws(() => new PageArena(0), RangeError);
    assert.throws(() => new PageArena(1.5), RangeError);
    assert.throws(() => new PageArena(Number.NaN), RangeError);

    const arena = new PageArena(8);
    const columna = arena.field('n', Int32Array, 1, -1);
    const par = arena.field('par', Int32Array, 2, 7);
    assert.throws(() => arena.field('n', Float32Array, 1), TypeError);
    assert.throws(() => arena.field('mala', Array as unknown as Int32ArrayConstructor, 1), TypeError);
    assert.equal(arena.capacity, 0);
    assert.equal(arena.used, 0);
    assert.throws(() => arena.reserve(), ErrorFatalMotor);
    assert.equal(arena.used, 0);

    arena.prepararF0(3);
    assert.ok(arena.capacity >= 3);
    const primera = arena.reserve();
    const segunda = arena.reserve();
    assert.notEqual(primera, segunda);
    assert.equal(arena.used, 2);
    assert.equal(arena.slots, 2);
    columna[primera] = 4;
    par[primera * 2] = 1;
    arena.release(primera);
    assert.equal(arena.used, 1);
    const reciclada = arena.reserve();
    assert.equal(reciclada, primera);
    assert.equal(columna[reciclada], 4);
    arena.limpiar(reciclada, ['n']);
    assert.equal(columna[reciclada], 4);
    assert.equal(par[reciclada * 2], 7);
    assert.equal(par[reciclada * 2 + 1], 7);
    arena.release(reciclada);
    assert.throws(() => arena.release(reciclada), RangeError);
    assert.throws(() => arena.release(-1), RangeError);
    assert.throws(() => arena.prepararF0(-1), RangeError);
    assert.throws(() => new PageArena(10).prepararF0(1, 16), RangeError);

    const estrecha = new PageArena(1);
    estrecha.prepararF0(1);
    estrecha.reserve();
    assert.throws(() => estrecha.reserve(), ErrorFatalMotor);

    const compartida = arena.compartir();
    const lectora = PageArena.conectar(compartida);
    assert.equal(lectora.used, arena.used);
    assert.equal(lectora.maxCapacity, arena.maxCapacity);
    assert.throws(() => lectora.field('otra', Int32Array, 1), Error);
    assert.throws(() => lectora.prepararF0(1), Error);
    const antes = arena.capacity;
    arena.prepararF0(6);
    assert.ok(arena.capacity >= antes);
    assert.equal(lectora.capacity, arena.capacity);
    assert.ok(arena.bytes > 0);
    assert.ok(arena.generation > 0);
  });

  test('IndiceUid inserta, borra, reasigna y resuelve la colisión', () => {
    assert.throws(() => new IndiceUid(-1), RangeError);
    assert.throws(() => new IndiceUid(MAX_FILAS_INDICE_UID + 1), RangeError);
    assert.throws(() => new IndiceUid(new SharedArrayBuffer(12)), RangeError);

    const mascara = 3;
    let primero = -1;
    let segundo = -1;
    for (let uid = 0; uid < 400 && segundo < 0; uid++) {
      const casilla = mezclarUid(uid) & mascara;
      if (primero < 0) primero = uid;
      else if ((mezclarUid(primero) & mascara) === casilla && uid !== primero) segundo = uid;
    }
    assert.ok(segundo >= 0);

    const indice = new IndiceUid(2);
    const lector = new IndiceUid(indice.memoria);
    const uids = Float64Array.of(primero, segundo);
    const vivo = Uint8Array.of(1, 1);
    indice.reconstruir(vivo, uids, 2);
    assert.equal(mezclarUid(primero) & mascara, mezclarUid(segundo) & mascara);
    assert.equal(lector.ranuraDe(primero, uids), 0);
    assert.equal(lector.ranuraDe(segundo, uids), 1);

    vivo[0] = 0;
    uids[1] = primero;
    vivo[1] = 1;
    indice.reconstruir(vivo, uids, 2);
    assert.equal(lector.ranuraDe(primero, uids), 1);
    assert.equal(lector.ranuraDe(segundo, uids), -1);

    const ancho = 48;
    const muchos = new Float64Array(ancho);
    const vivos = new Uint8Array(ancho);
    const esperado = new Map<number, number>();
    const valores = [0, -0, 1.25, 1.75, Number.NaN, 2 ** 32 + 1, Number.MAX_SAFE_INTEGER, -17, 1.75, Number.NaN];
    for (let slot = 0; slot < ancho; slot++) {
      const uid = slot < valores.length ? valores[slot]! : slot * 17 - 200;
      muchos[slot] = uid;
      const queda = slot % 5 !== 0;
      vivos[slot] = queda ? 1 : 0;
      if (queda) esperado.set(uid, slot);
    }
    const grande = new IndiceUid(64);
    const copia = new IndiceUid(grande.memoria);
    grande.reconstruir(vivos, muchos, 1);
    assert.throws(() => grande.reconstruir(vivos, muchos, ancho + 1), RangeError);
    assert.equal(copia.ranuraDe(muchos[1]!, muchos), -1);
    grande.reconstruir(vivos, muchos, ancho);
    for (let slot = 0; slot < ancho; slot++) {
      const uid = muchos[slot]!;
      assert.equal(copia.ranuraDe(uid, muchos), esperado.get(uid) ?? -1);
    }
    assert.equal(copia.ranuraDe(1.25, muchos), esperado.get(1.25));
    assert.equal(copia.ranuraDe(1.75, muchos), esperado.get(1.75));
    assert.equal(copia.ranuraDe(Number.NaN, muchos), esperado.get(Number.NaN));
  });

  test('fauna y organismos: alta, publicación, baja y uid durable', () => {
    const mundo: MundoOrganismos = { siguienteUid: 5 };
    const registro = organismosDe(mundo);
    assert.ok(registro.fauna instanceof FaunaSoA);
    assert.equal(faunaDe(mundo), registro.fauna);
    assert.equal(faunaRegistrada(mundo), registro.fauna);

    const liebre = animalEn('liebre', -17, 40);
    const lobo = animalEn('lobo', -14, 40);
    registro.fauna.sincronizar([liebre, lobo]);
    registro.fauna.sincronizar([liebre, lobo]);
    const persona: PersonaFrente = { id: 's', x: -1, y: 16, hunger: 0.5, thirst: 0.25, energy: 0.75, decisionAt: 8 };
    const celdaDe = (x: number, y: number): number => x === -17 && y === 40 ? 100 : x === -14 && y === 40 ? 101 : -1;
    const frente = registro.publicar(4, {
      celda: celdaDe,
      chunkDe: celda => celda >= 0 ? 3 : -1,
      fertil: candidato => candidato.id === 'liebre',
    }, [persona]);

    assert.equal(liebre.uid, 5);
    assert.equal(lobo.uid, 6);
    assert.equal(persona.uid, 7);
    assert.equal(mundo.siguienteUid, 8);
    const slotLiebre = slotDe(registro.fauna.ref(liebre));
    const slotLobo = slotDe(registro.fauna.ref(lobo));
    const slotPersona = registro.personas.slot(persona);
    assert.equal(frente.uid[slotLiebre], 5);
    assert.equal(frente.clase[slotLiebre], Clase.Animal);
    assert.equal(frente.clase[slotPersona], Clase.Persona);
    assert.equal(frente.x[slotLiebre], -17);
    assert.equal(frente.y[slotLobo], 40);
    assert.equal(frente.chunk[slotLiebre], 3);
    assert.equal(frente.objetivo[slotLiebre], 100);
    assert.equal(frente.objetivo[slotLobo], 101);
    assert.equal(frente.accion[slotLiebre], ACTIONS.indexOf('roam'));
    assert.equal(frente.col('especie')[slotLiebre], SPECIES.indexOf('hare'));
    assert.equal(frente.decideEn[slotLiebre], 5);
    assert.equal(frente.pareja[slotLiebre], 0);
    assert.equal(frente.pareja[slotLobo], -1);
    assert.equal(frente.cuerpo[slotLiebre * CUERPO_ANCHO + CAMPOS_CUERPO.hambre], liebre.hunger);
    assert.equal(frente.cuerpo[slotLiebre * CUERPO_ANCHO + CAMPOS_CUERPO.masa], Math.fround(animalBiomass(liebre)));
    assert.equal(frente.x[slotPersona], -1);
    assert.equal(frente.cuerpo[slotPersona * CUERPO_ANCHO + CAMPOS_CUERPO.sed], 0.25);
    assert.equal(frente.decideEn[slotPersona], 8);
    assert.equal(registro.tabla.refPublicada(5), registro.fauna.ref(liebre));
    assert.equal(registro.tabla.refPublicada(7), registro.personas.ref(persona));
    assert.equal(registro.fauna.animal(slotLiebre), liebre);

    const refLiebre = registro.fauna.ref(liebre);
    registro.fauna.soltar(liebre);
    assert.equal(registro.fauna.ref(liebre), REF_NULA);
    assert.equal(registro.fauna.animal(slotLiebre), undefined);
    registro.fauna.adoptar(liebre, refLiebre);
    assert.equal(registro.fauna.ref(liebre), refLiebre);
    assert.equal(liebre.uid, 5);

    registro.fauna.sincronizar([lobo]);
    registro.personas.sincronizar([]);
    const despues = registro.publicar(5, { celda: () => -1, fertil: () => false });
    assert.equal(despues.vivo[slotLiebre], 0);
    assert.equal(despues.vivo[slotPersona], 0);
    assert.equal(despues.vivo[slotLobo], 1);
    assert.equal(registro.tabla.refPublicada(5), REF_NULA);
    assert.equal(registro.tabla.refPublicada(6), registro.fauna.ref(lobo));

    olvidarOrganismos(mundo);
    assert.equal(faunaRegistrada(mundo), undefined);
    const nuevo = organismosDe(mundo);
    assert.notEqual(nuevo, registro);
    nuevo.fauna.sincronizar([liebre]);
    assert.equal(liebre.uid, 5);
    assert.equal(mundo.siguienteUid, 8);

    const reemplazo = new OrganismosMundo(false, () => 99);
    registrarOrganismos(mundo, reemplazo);
    assert.equal(faunaDe(mundo), reemplazo.fauna);
    assert.equal(organismosDe(mundo), reemplazo);
    olvidarOrganismos(mundo);
  });

  test('la tabla recicla la ranura cuando vence la cuarentena', () => {
    const tabla = new TablaOrganismosSoA();
    const ref = tabla.alta(0, Clase.Animal);
    const slot = slotDe(ref);
    const escritura = tabla.escritura(0);
    escritura.fila(slot);
    escritura.f64('uid')[slot] = 42;
    tabla.publicar(0);
    assert.equal(tabla.refPublicada(42), ref);
    tabla.baja(0, ref);
    assert.throws(() => tabla.baja(0, ref), Error);
    tabla.publicar(0);
    assert.equal(tabla.refPublicada(42), REF_NULA);
    const siguiente = tabla.alta(0, Clase.Animal);
    assert.notEqual(slotDe(siguiente), slot);
    tabla.publicar(2);
    const reciclada = tabla.alta(0, Clase.Animal);
    assert.equal(slotDe(reciclada), slot);
    assert.equal(genDe(reciclada), genDe(ref) + 1);
  });

  test('terreno, lector residente y acceso rápido en coordenadas negativas', () => {
    const terreno = new ArenaTerreno();
    terreno.registrarCampo(CAMPO_ALARMA, 'f64', 0);
    const negativo = terreno.alta(pageOf(-16), pageOf(-257), 0);
    assert.equal(terreno.celda(-16, -272), negativo * PAGE_CELLS + pageOffset(-16, -272));
    assert.equal(terreno.celda(-1, -257), negativo * PAGE_CELLS + pageOffset(-1, -257));
    assert.equal(terreno.chunkDe(terreno.celda(-1, -257)), negativo);
    assert.equal(terreno.celda(0, 0), -1);
    assert.equal(terreno.celda(-1.5, -16), -1);
    const lejos = terreno.alta(pageOf(1_000_000), pageOf(-1_000_000), 0);
    assert.equal(terreno.celda(1_000_000, -1_000_000) >> 8, lejos);
    assert.throws(() => terreno.alta(pageOf(-16), pageOf(-257), 0), Error);
    terreno.baja(lejos);
    assert.equal(terreno.celda(1_000_000, -1_000_000), -1);

    const semilla = 7;
    const chunkNegativo = generateChunk(semilla, -1, -2);
    const chunkLejano = generateChunk(semilla, 40, -40);
    const dueno = new ResidentTopologyOwner();
    const teselas = dueno.tiles([...chunkNegativo.tiles, ...chunkLejano.tiles].map(tesela => dueno.tile(tesela)));
    const store = new TileStore();
    store.prepareParallel(teselas);
    const lector = residentTileReader(teselas);
    const rapido = residentFastAccess(teselas);
    assert.ok(lector);
    assert.ok(rapido instanceof ResidentFastAccess);
    const esquina = teselas[0]!;
    const celda = lector.cellAt(esquina.x, esquina.y);
    assert.ok(celda >= 0);
    assert.equal(rapido.cellOf(esquina), celda);
    assert.equal(lector.moisture(celda), esquina.moisture);
    assert.equal(rapido.food(celda), esquina.food);
    assert.equal(lector.cellAt(0, 0), -1);
    assert.equal(lector.cellAt(1.2, -16), -1);
    const lejana = teselas[PAGE_CELLS]!;
    assert.equal(rapido.cellOf(lejana), lector.cellAt(lejana.x, lejana.y));
    assert.ok(lector.pageBase(pageOf(lejana.x), pageOf(lejana.y)) >= 0);
    esquina.moisture = 0.125;
    assert.equal(rapido.moisture(rapido.cellOf(esquina)), 0.125);
    assert.equal(lector.terrainCode(celda) > 0, true);
  });

  test('el token de topología cambia con coordenadas o identidad, y el sello de terreno con el terreno', () => {
    const dueno = new ResidentTopologyOwner();
    const tesela = dueno.tile(fixture(-17, -257));
    const teselas = dueno.tiles([tesela]);
    const token = residentTopologyToken(teselas);
    assert.ok(token);
    const revision = residentTileRevision(tesela);
    const selloTerreno = dueno.terrainToken();
    maintainResidentTile(tesela, () => { tesela.food = 0.25; });
    assert.equal(residentTileRevision(tesela), revision);
    assert.equal(sameResidentTopology(token, residentTopologyToken(teselas)), true);
    assert.equal(dueno.terrainToken(), selloTerreno);
    tesela.food = 0.5;
    const trasComida = residentTileRevision(tesela);
    assert.ok(trasComida !== undefined && revision !== undefined && trasComida > revision);
    assert.equal(sameResidentTopology(token, residentTopologyToken(teselas)), true);
    assert.equal(dueno.terrainToken(), selloTerreno);
    tesela.terrain = 'water';
    assert.equal(sameResidentTopology(token, residentTopologyToken(teselas)), true);
    assert.notEqual(dueno.terrainToken(), selloTerreno);
    const trasTerreno = residentTopologyToken(teselas);
    tesela.x = -16;
    assert.equal(sameResidentTopology(trasTerreno, residentTopologyToken(teselas)), false);
    const cruda = fixture(3, 3);
    teselas.push(cruda);
    assert.equal(residentTopologyToken(teselas), undefined);
    teselas.pop();
    const restaurado = residentTopologyToken(teselas);
    assert.ok(restaurado);
    const copia = dueno.tile(fixture(4, 4));
    teselas.push(copia);
    assert.equal(sameResidentTopology(restaurado, residentTopologyToken(teselas)), false);
    assert.equal(dueno.drainChangedTiles().includes(tesela), true);
  });

  test('la alarma decae, se poda y no escribe celdas ajenas ni fuera del radio', () => {
    const local = contextoAlarma(false);
    const centro = local.terreno.celda(-8, -8);
    assert.equal(alarmaEnTerreno(local.ctx), false);
    assert.equal(alarmaEn(local.ctx, -1), 0);
    subirAlarma(local.ctx, -1, 5);
    subirAlarma(local.ctx, centro, Number.NaN);
    subirAlarma(local.ctx, centro, 0);
    subirAlarma(local.ctx, centro, 4);
    assert.equal(alarmaEn(local.ctx, centro), 4);
    local.ctx.tick = TAU_ALARMA;
    assert.ok(Math.abs(alarmaEn(local.ctx, centro) - 4 * Math.exp(-1)) < 1e-12);
    subirAlarma(local.ctx, centro, 1);
    assert.ok(Math.abs(alarmaEn(local.ctx, centro) - (4 * Math.exp(-1) + 1)) < 1e-12);
    local.ctx.tick = TAU_ALARMA + 20_000;
    podarAlarmaLocal(local.ctx);
    assert.equal(alarmaEn(local.ctx, centro), 0);

    const propio = contextoAlarma(true);
    assert.equal(alarmaEnTerreno(propio.ctx), true);
    const origen = 13;
    alarmaPorAtaque(propio.ctx, origen, 8, 5);
    const dentro = propio.terreno.celda(15, 8);
    const fueraRadio = propio.terreno.celda(origen + RADIO_ALARMA, 8 + 1);
    const ajena = propio.terreno.celda(16, 8);
    const d2 = (15 - origen) ** 2;
    assert.ok(d2 <= RADIO_ALARMA * RADIO_ALARMA);
    assert.ok(Math.abs(alarmaEn(propio.ctx, dentro) - 5 / (1 + d2)) < 1e-12);
    assert.equal(alarmaEn(propio.ctx, fueraRadio), 0);
    assert.equal(alarmaEn(propio.ctx, ajena), 0);
    assert.ok(propio.terreno.celda(-8, -8) >= 0);
    alarmaPorAtaque(propio.ctx, -8, -8, 2);
    assert.equal(alarmaEn(propio.ctx, propio.terreno.celda(-8, -8)), 2);
    const borde = propio.terreno.celda(-8 + RADIO_ALARMA, -8);
    assert.ok(Math.abs(alarmaEn(propio.ctx, borde) - 2 / (1 + RADIO_ALARMA * RADIO_ALARMA)) < 1e-12);
    assert.equal(alarmaEn(propio.ctx, propio.terreno.celda(-8 + RADIO_ALARMA + 1, -8)), 0);
  });

  test('la barrera de percepción anida y se restaura', () => {
    const tocadas: number[] = [];
    marcarTesela({ x: -1, y: -16 });
    assert.deepEqual(tocadas, []);
    function tocarExterior(x: number, y: number): void {
      tocadas.push(x, y);
    }
    function tocarInterior(x: number, y: number): void {
      tocadas.push(x * 10, y);
    }
    const exterior: DestinoBarrera = { tocar: tocarExterior };
    const previo = abrirBarrera(exterior);
    assert.equal(previo, undefined);
    marcarTesela({ x: -1, y: -16 });
    const interior: DestinoBarrera = { tocar: tocarInterior };
    const medio = abrirBarrera(interior);
    assert.equal(medio, exterior);
    marcarTesela({ x: 2, y: 3 });
    cerrarBarrera(medio);
    marcarTesela({ x: 4, y: 5 });
    cerrarBarrera(undefined);
    marcarTesela({ x: 9, y: 9 });
    assert.deepEqual(tocadas, [-1, -16, 20, 3, 4, 5]);
  });

  test('coordenadas válidas, halo en la frontera y chunk tomado sin publicarlo', () => {
    assert.equal(validCoordinate(-1), true);
    assert.equal(validCoordinate(-MAX_COORDINATE), true);
    assert.equal(validCoordinate(MAX_COORDINATE - 1), true);
    assert.equal(validCoordinate(-MAX_COORDINATE - 1), false);
    assert.equal(validCoordinate(MAX_COORDINATE), false);
    assert.equal(validCoordinate(1.5), false);
    assert.equal(validCoordinate(Number.NaN), false);
    assert.equal(validCoordinate('0'), false);

    assert.equal(clavesDeHalo(0, 0).length, 9);
    assert.equal(clavesDeHalo(MAX_COORDINATE - 1, 0).length, 6);
    assert.equal(new Set(clavesDeHalo(7, 0)).has('-1,-1'), true);
    assert.equal(new Set(clavesDeHalo(8, 0)).has('-1,-1'), false);
    assert.equal(new Set(clavesDeHalo(8, 0)).has('1,0'), true);
    assert.equal(new Set(clavesDeHalo(-1, -1)).has('-1,-1'), true);
    assert.equal(new Set(clavesDeHalo(-1, -1)).has('0,0'), true);
    assert.equal(new Set(clavesDeHalo(15, 15)).has('1,1'), true);
    assert.equal(new Set(clavesDeHalo(15, 15)).has('-1,-1'), false);
    const salida = ['basura'];
    assert.equal(clavesDeHalo(16, -8, salida), salida);
    assert.equal(salida.includes('basura'), false);
    assert.equal(salida.includes('1,-1'), true);
    assert.equal(salida.includes('0,-1'), true);

    const mundo = createWorld(SEMILLA);
    const clavesAntes = Object.keys(mundo.chunks).length;
    let cargas = 0;
    const generado = tomarChunk(mundo, '9,9', 9, 9);
    assert.equal(generado.cx, 9);
    assert.equal(generado.tiles.length, PAGE_CELLS);
    assert.equal(generado.tiles[0]!.x, 9 * CHUNK_SIZE);
    assert.equal(Object.keys(mundo.chunks).length, clavesAntes);
    const conCarga = createWorld(SEMILLA);
    bindWorldContext(conCarga, {
      loadChunk: () => { cargas += 1; return null; },
    });
    const negativo = tomarChunk(conCarga, '-400,-400', -400, -400);
    assert.equal(cargas, 1);
    assert.equal(negativo.cx, -400);
    assert.equal(negativo.tiles[0]!.x, -400 * CHUNK_SIZE);
    assert.equal(negativo.tiles[PAGE_CELLS - 1]!.y, -400 * CHUNK_SIZE + CHUNK_SIZE - 1);
    assert.equal(conCarga.chunks['-400,-400'], undefined);
    const reanimado = createWorld(SEMILLA);
    bindWorldContext(reanimado, { loadChunk: clave => clave === '9,9' ? generado : null });
    const copia = tomarChunk(reanimado, '9,9', 9, 9);
    assert.notEqual(copia, generado);
    assert.equal(copia.tiles[0]!.x, generado.tiles[0]!.x);
    assert.equal(copia.tiles[0]!.moisture, generado.tiles[0]!.moisture);
  });

  test('activar, desalojar y mantener el halo en fronteras y chunks lejanos', () => {
    const mundo = createWorld(SEMILLA);
    const persona = mundo.people[0]!;
    const teselaInicial = tileAt(mundo, persona);
    assert.ok(teselaInicial);
    assert.equal(teselaInicial.x, persona.x);
    assert.equal(tileAt(mundo, { x: -1, y: -1 }), undefined);

    activate(mundo, -16, -16);
    assert.equal(tileAt(mundo, { x: -16, y: -16 })?.y, -16);
    assert.ok(mundo.chunks['-1,-1']);
    const teselas = mundo.tiles.length;
    activate(mundo, -16, -16);
    activate(mundo, MAX_COORDINATE, 0);
    activate(mundo, 1.5, 0);
    assert.equal(mundo.tiles.length, teselas);

    const lejosX = 624_999 * CHUNK_SIZE;
    const lejosY = -624_999 * CHUNK_SIZE;
    activate(mundo, lejosX, lejosY);
    const claveLejana = chunkKey(lejosX, lejosY);
    assert.equal(claveLejana, '624999,-624999');
    assert.equal(tileAt(mundo, { x: lejosX, y: lejosY })?.x, lejosX);
    activate(mundo, 8_000, -8_000);
    const fria = chunkKey(8_000, -8_000);

    const desalojadas = evictColdChunks(mundo, { maxActiveChunks: 0 });
    assert.equal(desalojadas.includes(claveLejana), true);
    assert.equal(desalojadas.includes(fria), true);
    assert.equal(mundo.chunks[claveLejana], undefined);
    assert.equal(mundo.chunks[fria], undefined);
    for (const habitante of mundo.people) assert.ok(mundo.chunks[chunkKey(habitante.x, habitante.y)], habitante.id);
    assert.equal(desalojadas.includes(chunkKey(persona.x, persona.y)), false);
    assert.throws(() => evictColdChunks(mundo, { maxActiveChunks: -1 }), RangeError);
    assert.throws(() => evictColdChunks(mundo, { maxActiveTiles: 1.5 }), RangeError);
    const limpio = createWorld(SEMILLA);
    assert.deepEqual(evictColdChunks(limpio), []);

    const frontera = createWorld(SEMILLA);
    const una = frontera.people[0]!;
    frontera.people = [una];
    una.x = 0;
    una.y = 0;
    maintainRegions(frontera);
    assert.deepEqual(claves(frontera), unicas(clavesDeHalo(0, 0)));
    assert.equal(frontera.chunks['-1,-1'] !== undefined, true);
    una.x = 15;
    una.y = 15;
    maintainRegions(frontera);
    assert.deepEqual(claves(frontera), unicas(clavesDeHalo(15, 15)));
    assert.equal(frontera.chunks['-1,-1'], undefined);
    assert.equal(frontera.chunks['1,1'] !== undefined, true);
    una.x = -1;
    una.y = -1;
    maintainRegions(frontera);
    assert.deepEqual(claves(frontera), unicas(clavesDeHalo(-1, -1)));
    const cantidad = frontera.tiles.length;
    maintainRegions(frontera);
    assert.equal(frontera.tiles.length, cantidad);
    assert.equal(tileAt(frontera, una)?.x, -1);
  });

  test('la ventana se normaliza y la proyección no activa chunks', () => {
    const defecto = normalizeViewport();
    assert.deepEqual(defecto, { x: 0, y: 0, width: 40, height: 28 });
    const pedida = { x: -8, y: -4, width: 96, height: 64 };
    const normal = normalizeViewport(pedida);
    assert.deepEqual(normal, pedida);
    normal.width = 1;
    assert.equal(pedida.width, 96);
    assert.throws(() => normalizeViewport({ x: 0, y: 0, width: 97, height: 1 }), RangeError);
    assert.throws(() => normalizeViewport({ x: 0, y: 0, width: 1, height: 0 }), RangeError);
    assert.throws(() => normalizeViewport({ x: 1.5, y: 0, width: 1, height: 1 }), RangeError);
    assert.throws(() => normalizeViewport({ x: MAX_COORDINATE - 1, y: 0, width: 2, height: 1 }), RangeError);

    const mundo = createWorld(SEMILLA);
    activate(mundo, -16, -16);
    const antes = Object.keys(mundo.chunks).length;
    const vista = projectTerrain(mundo, { x: -8, y: -8, width: 24, height: 16 });
    assert.equal(vista.tiles.length, 24 * 16);
    assert.equal(vista.viewport.x, -8);
    assert.equal(vista.tiles[0]!.x, -8);
    assert.equal(vista.tiles[0]!.y, -8);
    assert.equal(vista.tiles[vista.tiles.length - 1]!.x, 15);
    assert.equal(vista.tiles[vista.tiles.length - 1]!.y, 7);
    for (const tesela of vista.tiles) {
      const viva = tileAt(mundo, tesela);
      if (viva) {
        assert.equal(tesela.terrain, viva.terrain);
        assert.equal(tesela.moisture, viva.moisture);
      } else {
        assert.equal(Number.isFinite(tesela.moisture), true);
      }
    }
    const lejana = projectTerrain(mundo, { x: 5_000, y: -5_000, width: 2, height: 2 });
    assert.equal(lejana.tiles.length, 4);
    assert.equal(lejana.tiles[0]!.x, 5_000);
    assert.equal(lejana.tiles[3]!.y, -4_999);
    assert.equal(mundo.chunks[chunkKey(5_000, -5_000)], undefined);
    assert.equal(Object.keys(mundo.chunks).length, antes);
  });

  test('un mundo recién creado no viola y una magnitud inyectada se ve exacta', () => {
    const mundo = createWorld(SEMILLA);
    assert.deepEqual(comprobarInvariantes(mundo), []);
    const numeros = listaInvariantes().find(invariante => invariante.id === 'numeros.cuerpos');
    assert.ok(numeros);
    assert.deepEqual(comprobarInvariante(numeros, mundo), []);

    const persona = mundo.people[0]!;
    const hambre = persona.hunger;
    persona.hunger = Number.NaN;
    const halladas = comprobarInvariantes(mundo, { ids: ['numeros.cuerpos'] });
    assert.equal(halladas.length, 1);
    assert.equal(halladas[0]!.id, 'numeros.cuerpos');
    assert.equal(halladas[0]!.gravedad, 'dura');
    assert.equal(halladas[0]!.tick, mundo.tick);
    assert.equal(halladas[0]!.detalle, 'Magnitud inválida.');
    assert.equal(halladas[0]!.contexto!.campo, 'hunger');
    assert.equal(halladas[0]!.contexto!.entidad, persona.id);

    const cx = Math.floor(persona.x / CHUNK_SIZE);
    const cy = Math.floor(persona.y / CHUNK_SIZE);
    assert.deepEqual(comprobarInvariantes(mundo, { ids: ['numeros.cuerpos'], region: { chunkX: cx + 3, chunkY: cy + 3 } }), []);
    const dentro = comprobarInvariantes(mundo, { ids: ['numeros.cuerpos'], region: { chunkX: cx, chunkY: cy } });
    assert.equal(dentro.length, 1);
    assert.equal(dentro[0]!.region, `${cx},${cy}`);

    mundo.tick = 1;
    assert.deepEqual(comprobarInvariantes(mundo, { ids: ['numeros.cuerpos'], cadencia: true }), []);
    mundo.tick = 60;
    assert.equal(comprobarInvariantes(mundo, { ids: ['numeros.cuerpos'], cadencia: true }).length, 1);
    persona.hunger = hambre;
    mundo.tick = 0;
    assert.deepEqual(comprobarInvariantes(mundo, { ids: ['numeros.cuerpos'] }), []);

    const explosiva: Invariante = {
      id: 'sintetica.explota', carril: 'prueba', gravedad: 'blanda', cadaTicks: 1, alcance: 'global',
      comprobar: () => { throw new Error('rota'); },
    };
    const excepcion = comprobarInvariante(explosiva, mundo);
    assert.equal(excepcion.length, 1);
    assert.equal(excepcion[0]!.gravedad, 'dura');
    assert.equal(excepcion[0]!.detalle, 'El comprobador lanzó una excepción.');
    assert.equal(excepcion[0]!.contexto!.error, 'rota');
  });

  test('observador de nacimientos, leyes y comprobador de acumulados', () => {
    const mundo = createWorld(SEMILLA);
    setParams(mundo, parseParams({ v23: { materia: true, natalidad: true, cuerpos: true, cohesion: true } }, paramsOf(mundo)));
    const observar = crearObservadorNacimientos();
    assert.deepEqual(observar(mundo), []);
    mundo.tick = 1;
    const cria = structuredClone(mundo.people[1]!);
    cria.id = 'cria-sintetica';
    cria.genome.generation = 1;
    cria.genome.parents = ['nadie-a', 'nadie-b'];
    mundo.people.push(cria);
    const nacimientos = observar(mundo);
    assert.equal(nacimientos.length, 1);
    assert.equal(nacimientos[0]!.id, 'motor-nacimientos');
    assert.equal(nacimientos[0]!.detalle, 'Nacimiento sin gestación previa de ninguno de sus padres.');
    assert.deepEqual(nacimientos[0]!.contexto!.padres, ['nadie-a', 'nadie-b']);
    mundo.people.pop();

    const mala: Ley = {
      id: 'sintetica', interruptor: 'cohesion',
      comprobar: () => [{ id: 'sintetica.rota', gravedad: 'dura', tick: mundo.tick, detalle: 'valor inyectado' }],
    };
    const lanza: Ley = { id: 'explota', interruptor: 'cohesion', comprobar: () => { throw new Error('boom-sintetico'); } };
    const apagada: Ley = {
      id: 'fauna-off', interruptor: 'fauna',
      comprobar: () => [{ id: 'no', gravedad: 'dura', tick: mundo.tick, detalle: 'no' }],
    };
    assert.deepEqual(comprobarLeyes(mundo, [mala, lanza, apagada]), []);
    enlazarCtx(mundo, { tick: mundo.tick, mundo } as unknown as CtxLey);
    const leyes = comprobarLeyes(mundo, [mala, lanza, apagada]);
    assert.deepEqual(leyes.map(violacion => violacion.id), ['sintetica.rota', 'ley.explota.excepcion']);
    assert.equal(leyes[0]!.contexto!.ley, 'sintetica');
    assert.equal(leyes[0]!.tick, mundo.tick);
    assert.equal(leyes[1]!.contexto!.error, 'boom-sintetico');

    const otro = createWorld(SEMILLA + 1);
    const eventosPrevios = otro.eventCounter;
    const comprobar = crearComprobador();
    assert.deepEqual(comprobar(otro), []);
    otro.tick = 1;
    otro.eventCounter = -1;
    const acumulado = comprobar(otro);
    assert.equal(acumulado.length, 1);
    assert.equal(acumulado[0]!.id, 'acumulados.monotonos');
    assert.equal(acumulado[0]!.detalle, 'Disminuyó un acumulado.');
    assert.equal(acumulado[0]!.contexto!.campo, 'eventos');
    assert.equal(acumulado[0]!.esperado, eventosPrevios);
    assert.equal(acumulado[0]!.observado, -1);

    const conCadencia = createWorld(SEMILLA + 2);
    conCadencia.people[0]!.hunger = Number.NaN;
    conCadencia.tick = 1;
    const comprobarCadencia = crearComprobador({ cadencia: true });
    assert.equal(comprobarCadencia(conCadencia).some(violacion => violacion.id === 'numeros.cuerpos'), false);
    conCadencia.tick = 60;
    assert.equal(comprobarCadencia(conCadencia).some(violacion => violacion.id === 'numeros.cuerpos'), true);
  });

  test('clamp y distance coinciden en negativos y magnitudes grandes', () => {
    assert.equal(clamp(-1), 0);
    assert.equal(clamp(0.25), 0.25);
    assert.equal(clamp(2), 1);
    assert.equal(clamp(-5, 10), 0);
    assert.equal(clamp(12, 10), 10);
    assert.equal(clamp(3, 10), 3);
    assert.equal(Number.isNaN(clamp(Number.NaN)), true);
    const pares: [Point, Point][] = [
      [{ x: 0, y: 0 }, { x: 0, y: 0 }],
      [{ x: 0, y: 0 }, { x: 3, y: 4 }],
      [{ x: -1, y: -1 }, { x: -17, y: 40 }],
      [{ x: -257, y: 16 }, { x: -16, y: -16 }],
      [{ x: MAX_COORDINATE - 1, y: -MAX_COORDINATE }, { x: MAX_COORDINATE - 2, y: -MAX_COORDINATE + 3 }],
      [{ x: 2 ** 30, y: -(2 ** 30) }, { x: 0, y: 1 }],
      [{ x: -0, y: 0 }, { x: 0, y: -0 }],
      [{ x: Number.NaN, y: 1 }, { x: 0, y: 0 }],
      [{ x: Number.POSITIVE_INFINITY, y: -2 }, { x: 4, y: 5 }],
    ];
    for (const [a, b] of pares) {
      assert.equal(Object.is(distance(a, b), Math.hypot(a.x - b.x, a.y - b.y)), true);
    }
    assert.equal(distance({ x: 0, y: 0 }, { x: 3, y: 4 }), 5);
    assert.equal(distance({ x: -5, y: -5 }, { x: -1, y: -2 }), 5);
  });

  test('el índice de teselas resuelve negativos, duplicados y coordenadas enormes', () => {
    const negativo = bloque(-16, -32);
    const lejano = bloque(1_000_000 - 16, -1_000_000);
    const teselas = [...negativo, ...lejano];
    const buscar = tileLookup(teselas);
    assert.equal(buscar(-1, -17), teselas.find(tesela => tesela.x === -1 && tesela.y === -17));
    assert.equal(buscar(-16, -32)?.x, -16);
    assert.equal(buscar(999_999, -1_000_000)?.x, 999_999);
    assert.equal(buscar(0, 0), undefined);
    assert.equal(lastTileAt(teselas, -1, -17), buscar(-1, -17));
    assert.equal(firstTileAt(teselas, 999_984, -1_000_000)?.x, 999_984);

    const repetido = [...bloque(-16, -16).map(tesela => ({ ...tesela, marca: 1 })), ...bloque(-16, -16).map(tesela => ({ ...tesela, marca: 2 }))];
    assert.equal(lastTileAt(repetido, -1, -1)?.marca, 2);
    assert.equal(firstTileAt(repetido, -1, -1)?.marca, 1);

    const enorme = [{ x: 2 ** 24, y: -(2 ** 24) - 1, marca: 9 }];
    assert.equal(lastTileAt(enorme, 2 ** 24, -(2 ** 24) - 1)?.marca, 9);
    assert.equal(tileLookup(enorme)(2 ** 24, -(2 ** 24) - 1)?.marca, 9);
    assert.equal(firstTileAt(enorme, 2 ** 24, -(2 ** 24) - 1)?.marca, 9);
    const cero = [{ x: -0, y: 0, marca: 1 }];
    assert.equal(lastTileAt(cero, 0, -0)?.marca, 1);
  });

  test('el índice de puntos no tiene falsos negativos frente a la búsqueda lineal', () => {
    const rng = uniforme(SEMILLA);
    const puntos: Marca[] = [];
    for (let i = 0; i < 80; i++) {
      const lado = i % 4;
      const baseX = lado === 0 ? -12_000 : lado === 1 ? 12_000 : lado === 2 ? -80 : 70_000;
      const baseY = lado === 0 ? 9_000 : lado === 1 ? -9_000 : lado === 2 ? -40 : -70_000;
      puntos.push({ x: baseX + Math.floor(rng() * 48) - 8, y: baseY + Math.floor(rng() * 48) - 8, id: i });
    }
    for (let i = 0; i < 12; i++) puntos.push({ x: i % 4, y: Math.floor(i / 4), id: 100 + i });
    puntos.push({ x: -17, y: -3, id: 200 }, { x: -16, y: -3, id: 201 }, { x: 5, y: 0, id: 202 });
    puntos.push({ x: 2 ** 26, y: -(2 ** 26), id: 300 });

    const centros: Punto[] = [
      { x: -17, y: -3 }, { x: 0, y: 0 }, { x: 5, y: 0 }, { x: -1.5, y: 2.25 },
      { x: -12_000, y: 9_000 }, { x: 12_000, y: -9_000 }, { x: 70_000, y: -70_000 },
      { x: 2 ** 26, y: -(2 ** 26) },
    ];
    const alcances = [0, 1, 4, 5, 16, 64];
    for (const centro of centros) {
      for (const alcance of alcances) {
        const pred = (punto: Marca): boolean => Math.hypot(punto.x - centro.x, punto.y - centro.y) <= alcance;
        const lineal = puntos.filter(pred);
        assert.equal(algunoCerca(puntos, centro, alcance, pred), lineal.length > 0);
        assert.equal(primeroCerca(puntos, centro, alcance, pred), lineal[0]);
        const salida: Marca[] = [{ x: 9, y: 9, id: -1 }];
        const filtrados = filtrarCerca(puntos, centro, alcance, pred, salida);
        assert.equal(filtrados, salida);
        assert.equal(filtrados.length, lineal.length);
        for (let i = 0; i < lineal.length; i++) assert.equal(filtrados[i], lineal[i]);
      }
    }

    const exacto = puntos.find(punto => punto.id === 200);
    const centroExacto = { x: -17, y: -3 };
    assert.equal(primeroCerca(puntos, centroExacto, 0, punto => Math.hypot(punto.x - centroExacto.x, punto.y - centroExacto.y) <= 0), exacto);
    const justoDentro = { x: 0, y: 5, id: 400 };
    const justoFuera = { x: 0, y: 5 + 1e-9, id: 401 };
    const borde = [justoDentro, justoFuera];
    const centroBorde = { x: 0, y: 0 };
    const predBorde = (punto: Marca): boolean => Math.hypot(punto.x - centroBorde.x, punto.y - centroBorde.y) <= 5;
    assert.deepEqual(filtrarCerca(borde, centroBorde, 5, predBorde), [justoDentro]);
    assert.equal(primeroCerca(borde, centroBorde, 5, predBorde), justoDentro);
    assert.equal(algunoCerca(borde, centroBorde, 5, punto => punto.id === 401), true);
    const fueraDeCasilla = { x: 0, y: 8, id: 402 };
    assert.equal(algunoCerca([justoDentro, fueraDeCasilla], centroBorde, 5, () => true), true);
    assert.equal(algunoCerca([fueraDeCasilla], centroBorde, 5, () => true), false);
    assert.deepEqual(filtrarCerca([justoDentro, justoFuera, fueraDeCasilla], centroBorde, 5, predBorde), [justoDentro]);
    assert.equal(algunoCerca([], centroBorde, 5, () => true), false);
    assert.equal(primeroCerca([], centroBorde, 5, () => true), undefined);
    assert.deepEqual(filtrarCerca([], centroBorde, 5, () => true), []);

    const crece: Marca[] = [{ x: 0, y: 0, id: 1 }];
    assert.equal(algunoCerca(crece, { x: 100, y: -100 }, 1, () => true), false);
    crece.push({ x: 100, y: -100, id: 2 });
    assert.equal(algunoCerca(crece, { x: 100, y: -100 }, 1, () => true), true);
    assert.equal(primeroCerca(crece, { x: 100, y: -100 }, 1, punto => punto.id === 2)?.id, 2);
  });
});

interface Marca extends Punto { id: number }

function uniforme(semilla: number): () => number {
  let estado = semilla >>> 0;
  return () => {
    estado = (Math.imul(estado, 1664525) + 1013904223) >>> 0;
    return estado / 4294967296;
  };
}

/** Misma mezcla que `IndiceUid` para elegir dos uid que nacen en la misma casilla. */
function mezclarUid(uid: number): number {
  let n = (uid | 0) ^ Math.imul((uid / 4294967296) | 0, 0x9e3779b1);
  n = Math.imul(n ^ (n >>> 16), 0x7feb352d);
  n = Math.imul(n ^ (n >>> 15), 0x846ca68b);
  return n ^ (n >>> 16);
}

function animalEn(id: string, x: number, y: number): Animal {
  return {
    id, species: 'hare', x, y, action: 'roam', reason: 'prueba',
    hunger: 0.25, thirst: 0.5, energy: 0.75, fatigue: 0.125, health: 1,
    generation: 0, parents: [], age: 2,
    bornAt: 0, lastBirth: -1, lastBirthAge: 0, lastDecision: 0, lastMove: 0,
    target: { x, y }, memory: [], work: 0, preyId: null,
    genes: { speed: 0.5, perception: 0.25, metabolism: 0.125, carnivory: 0.75, waterEfficiency: 0.375, camouflage: 0.625 },
    morphology: { caution: 0.5, size: 0.25, coat: 0.125, defense: 0.75 },
  };
}

function fixture(x: number, y: number): Tile {
  return {
    x, y, terrain: 'meadow', moisture: 0.5, vegetation: 0.25, food: 0.125,
    biome: 'forest', elevation: 0.25, wood: 0.125, stone: 0.25, feature: 'tree',
    variety: 0.125, growth: 0.5, fertility: 0.25, cultivation: 0.125, traffic: 0.125,
    drinkingWater: 0.125, species: 'hare', fauna: 0, life: 0.5,
  };
}

function bloque(x0: number, y0: number): { x: number; y: number; marca: number }[] {
  const teselas: { x: number; y: number; marca: number }[] = [];
  for (let y = y0; y < y0 + PAGE_SIDE; y++) {
    for (let x = x0; x < x0 + PAGE_SIDE; x++) teselas.push({ x, y, marca: 0 });
  }
  return teselas;
}

interface AlarmaLista { terreno: ArenaTerreno; ctx: CtxLey & { tick: number } }

function contextoAlarma(enTerreno: boolean): AlarmaLista {
  const terreno = new ArenaTerreno();
  if (enTerreno) {
    terreno.registrarCampo(CAMPO_ALARMA, 'f64', 0);
    terreno.registrarCampo(CAMPO_ALARMA_DESDE, 'f64', 0);
  }
  terreno.alta(-1, -1, 0);
  terreno.alta(0, 0, 0);
  terreno.alta(1, 0, 1);
  const ctx = {
    tick: 0,
    mundo: {},
    hilo: 0,
    terreno,
    propio: terreno.escritura(0),
  } as unknown as CtxLey & { tick: number };
  return { terreno, ctx };
}

function claves(mundo: World): string[] {
  return Object.keys(mundo.chunks).sort();
}

function unicas(clavesHalo: readonly string[]): string[] {
  return [...new Set(clavesHalo)].sort();
}

