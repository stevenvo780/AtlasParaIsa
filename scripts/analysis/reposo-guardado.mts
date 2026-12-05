/** Cuenta reposos y calidad de cobijo del slot 0 de una copia SQLite, sin avanzar el mundo. */
import { basename } from 'node:path';
import { Store } from '../../src/server/store.js';
import { calidadReposoAlAireLibre } from '../../src/world/clima.js';
import { facilityRestQuality } from '../../src/world/inventions.js';
import { unSoloDueno } from '../../src/world/motor/contratos.js';
import { crearMotor } from '../../src/world/motor/coordinador.js';
import { phaseAt } from '../../src/world/mundo/crear.js';
import { distance } from '../../src/world/mundo/geometria.js';
import type { Person } from '../../src/world/mundo/tipos.js';

const [ruta, ...args] = process.argv.slice(2);
if (!ruta || args.some(s => !/^-?\d+,-?\d+,[1-9]\d*,[1-9]\d*$/.test(s))) {
  throw new Error('Uso: tsx scripts/analysis/reposo-guardado.mts COPIA.sqlite [x,y,radioX,radioY ...]');
}
const zonas = args.map(s => s.split(',').map(Number) as [number, number, number, number]);
const store = new Store(ruta, { readOnly: true });
try {
  const { instantanea, epoca } = store.leerCorteParaProyeccion(0);
  const { world } = instantanea;
  const motor = crearMotor(world, unSoloDueno(world.seed));
  try {
    motor.cargar(instantanea, epoca);
    const vecinos = world.people.filter(p => p.role === 'neighbor');
    function resumir(personas: readonly Person[]) {
      const reposos = personas.filter(p => p.action === 'rest' && distance(p, p.target) < 0.5);
      return { vecinos: personas.length, reposos: reposos.length, repososConMejorCalidad: reposos.filter(p =>
        facilityRestQuality(world, p) > calidadReposoAlAireLibre(world, p)).length };
    }
    console.log(JSON.stringify({ copia: basename(ruta), tick: world.tick, fase: phaseAt(world.tick), mundo: resumir(vecinos),
      zonas: zonas.map(([x, y, radioX, radioY]) => ({ zona: { x, y, radioX, radioY },
        ...resumir(vecinos.filter(p => p.x >= x - radioX && p.x < x + radioX && p.y >= y - radioY && p.y < y + radioY)) })) }));
  } finally { await motor.cerrar(); }
} finally { store.close(); }
