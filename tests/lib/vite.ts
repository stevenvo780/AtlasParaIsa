/** Servidor de fixtures de navegador: carga los módulos fuente sin editarlos ni ejercer el HMR, y sin vigilar el repositorio, porque los eventos de SQLite/WAL del laboratorio pueden agotar los temporizadores antes de que arranque el navegador. */
import { createServer } from 'vite';

export function createBrowserTestServer() {
  return createServer({
    configFile: false,
    optimizeDeps: { entries: ['index.html'] },
    server: { host: '127.0.0.1', port: 0, watch: null },
    logLevel: 'error',
  });
}
