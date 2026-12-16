/**
 * Perfil opcional de un paso de materia por el canal `atlas:materia:paso`.
 * Sin suscriptores no mide: el paso sigue igual.
 */
import { channel } from 'node:diagnostics_channel';

const perfilPaso = channel('atlas:materia:paso');

/** Si hay quien escuche, devuelve el cierre que publica milisegundos, páginas y fallos del paso. */
export function iniciarPerfilPasoMateria(): ((paginas: number, paginasCpu: number, fallos: number) => void) | undefined {
  if (!perfilPaso.hasSubscribers) return undefined;
  const inicio = performance.now();
  return (paginas, paginasCpu, fallos) => perfilPaso.publish({ ms: performance.now() - inicio, paginas, paginasCpu, fallos });
}
