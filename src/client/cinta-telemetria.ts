/**
 * Telemetría de la cinta tal como la publica `/api/cinta/meta` (`CintaMeta`): tamaño en disco frente al tope, niveles
 * n0–n4 y los datos del grabador (páginas dormidas, formato columnar, bloque L0, cuantización). Módulo puro, sin DOM ni red.
 * Un campo que el servidor no envió no se dibuja (ni como 0 ni como «—»): se omite o se dice «sin dato».
 */
import type { CintaMeta, Nivel } from '../shared/cinta.js';
import { cifraConResolucion, esc, number } from './ui-catalog.js';

/** Bytes y fotogramas de un nivel de la cinta (n0–n4). */
export interface NivelAlmacen { nivel: Nivel; bytes: number; fotogramas: number }
/** Lo que el cliente conserva de la meta: nada más que lo que se pinta. */
export interface AlmacenCinta {
  bytes: number; topeBytes: number;
  niveles: NivelAlmacen[];
  paginasDormidas?: number; formatoColumnar?: boolean; bloqueL0?: number; cuantizada?: boolean;
}

const finito = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const noNegativo = (v: unknown): v is number => finito(v) && v >= 0;

/** Lee los campos de almacenamiento de una meta; `null` si no trae tamaño y tope utilizables. Los opcionales mal formados se omiten. */
export function leerAlmacenCinta(meta: Partial<CintaMeta> | null | undefined): AlmacenCinta | null {
  if (!meta || !noNegativo(meta.bytes) || !noNegativo(meta.topeBytes)) return null;
  const niveles = Array.isArray(meta.niveles)
    ? meta.niveles.filter(n => n && Number.isInteger(n.nivel) && n.nivel >= 0 && n.nivel <= 4 && noNegativo(n.bytes) && noNegativo(n.fotogramas))
      .map(n => ({ nivel: n.nivel, bytes: n.bytes, fotogramas: n.fotogramas })).sort((a, b) => a.nivel - b.nivel)
    : [];
  return {
    bytes: meta.bytes, topeBytes: meta.topeBytes, niveles,
    ...(noNegativo(meta.paginasDormidas) ? { paginasDormidas: meta.paginasDormidas } : {}),
    ...(typeof meta.formatoColumnar === 'boolean' ? { formatoColumnar: meta.formatoColumnar } : {}),
    ...(noNegativo(meta.bloqueL0) && meta.bloqueL0 > 0 ? { bloqueL0: meta.bloqueL0 } : {}),
    ...(typeof meta.cuantizada === 'boolean' ? { cuantizada: meta.cuantizada } : {}),
  };
}

/** Bytes en la unidad binaria más grande que dé una cifra de uno a tres dígitos: «377 MiB», «50 GiB». */
export function bytesLegibles(bytes: number): string {
  const unidades = ['B', 'KiB', 'MiB', 'GiB', 'TiB'];
  let valor = Math.max(0, bytes), i = 0;
  while (valor >= 1024 && i < unidades.length - 1) { valor /= 1024; i++; }
  return `${number(valor, valor >= 100 || i === 0 ? 0 : valor >= 10 ? 1 : 2)} ${unidades[i]}`;
}

const NOMBRE_NIVEL = ['n0', 'n1', 'n2', 'n3', 'n4'] as const;

/** Bloque de telemetría de la cinta. `compacta` (Rendimiento) deja fuera el desglose por nivel, que vive en el menú `⋯` del DVR. */
export function renderCintaTelemetria(almacen: AlmacenCinta | null | undefined, forma: 'compacta' | 'completa' = 'completa'): string {
  if (!almacen) return '<div class="cinta-telemetria" data-cinta-telemetria="sin-dato"><p class="stats-note">La cinta aún no informó su tamaño.</p></div>';
  const uso = almacen.topeBytes > 0 ? almacen.bytes / almacen.topeBytes : null;
  const dato = (etiqueta: string, ruta: string, valor: string, extra = ''): string =>
    `<span data-fuente="${ruta}"${extra}>${esc(etiqueta)}<strong>${esc(valor)}</strong></span>`;
  const hechos = [
    dato('En disco', 'cinta.bytes', `${bytesLegibles(almacen.bytes)} / ${bytesLegibles(almacen.topeBytes)}${uso === null ? '' : ` · ${cifraConResolucion(uso * 100, uso < .1 ? 1 : 0, '%')}`}`, ` data-vivo="true" data-cinta-tamano${almacen.bytes === 0 ? ' data-cero-legitimo="true"' : ''}`),
    ...(almacen.paginasDormidas !== undefined ? [dato('Páginas dormidas', 'cinta.paginasDormidas', number(almacen.paginasDormidas), almacen.paginasDormidas === 0 ? ' data-cero-legitimo="true"' : ' data-vivo="true"')] : []),
    ...(almacen.formatoColumnar !== undefined ? [dato('Formato columnar', 'cinta.formatoColumnar', almacen.formatoColumnar ? 'Sí (fmt=col)' : 'No')] : []),
    ...(almacen.bloqueL0 !== undefined ? [dato('Bloque L0', 'cinta.bloqueL0', `${number(almacen.bloqueL0)} ${almacen.bloqueL0 === 1 ? 'fotograma' : 'fotogramas'}`)] : []),
    ...(almacen.cuantizada !== undefined ? [dato('Cuantización', 'cinta.cuantizada', almacen.cuantizada ? 'Sí' : 'No')] : []),
  ].join('');
  const niveles = forma === 'completa' && almacen.niveles.length
    ? `<ul class="cinta-niveles" data-cinta-niveles>${almacen.niveles.map(n => `<li data-nivel="${n.nivel}" data-fuente="cinta.niveles.${n.nivel}.bytes"><b>${NOMBRE_NIVEL[n.nivel]}</b> ${esc(number(n.fotogramas))} ${n.fotogramas === 1 ? 'fotograma' : 'fotogramas'} · ${esc(bytesLegibles(n.bytes))}</li>`).join('')}</ul>` : '';
  return `<div class="cinta-telemetria" data-cinta-telemetria="${forma}"><div class="telemetry-facts">${hechos}</div>${niveles}</div>`;
}

/** Firma de TODO lo que `seccionCinta` y el menú `⋯` dibujan de la cinta: si cambia cualquiera, Rendimiento se rehace. */
export function firmaCinta(almacen: AlmacenCinta | null | undefined, estado: 'ok' | 'error' | undefined): string {
  if (!almacen) return `sin|${estado ?? ''}`;
  return JSON.stringify([estado ?? '', almacen.bytes, almacen.topeBytes, almacen.paginasDormidas ?? null, almacen.formatoColumnar ?? null, almacen.bloqueL0 ?? null, almacen.cuantizada ?? null,
    almacen.niveles.map(n => [n.nivel, n.bytes, n.fotogramas])]);
}
