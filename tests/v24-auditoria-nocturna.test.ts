/**
 * V24: el kernel conserva la evaporación exacta de día y de noche en serie y en paralelo, y
 * el almacén de cinta retirado no vuelve mientras siguen exportados sus contratos.
 */
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import test from 'node:test';
import type { Tile } from '../src/shared/types.js';
import { EVAPORACION_LUZ, EVAPORACION_OSCURIDAD } from '../src/world/ecologia-constantes.js';
import { EcosystemKernel } from '../src/world/ecosystem-kernel.js';

test('el kernel conserva la evaporación exacta en serie y en paralelo', async () => {
  assert.equal(EVAPORACION_LUZ, 0.00015);
  assert.equal(EVAPORACION_OSCURIDAD, 0.00003);
  const fuente = readFileSync(new URL('../src/world/ecosystem-kernel.ts', import.meta.url), 'utf8');
  assert.equal([...fuente.matchAll(/light\s*\?\s*EVAPORACION_LUZ\s*:\s*EVAPORACION_OSCURIDAD/g)].length, 2);

  const kernel = new EcosystemKernel();
  const aguaInicial = 0.5;
  try {
    for (const hilos of [1, 2]) {
      for (const phase of ['day', 'dusk', 'night']) {
        const tiles: Tile[] = [{ x: 0, y: 0, terrain: 'water', moisture: 0.5, vegetation: 0, food: 0, drinkingWater: aguaInicial }];
        kernel.step(tiles, 10, 'clear', phase, { hilos });
        const evaporacion = phase === 'night' ? EVAPORACION_OSCURIDAD : EVAPORACION_LUZ;
        assert.equal(tiles[0].drinkingWater, aguaInicial - evaporacion, `${phase}, hilos=${hilos}`);
      }
    }
  } finally {
    await kernel.closeParallelPool();
  }
});

test('el almacén retirado ya no existe y los contratos de cinta siguen exportados', () => {
  assert.equal(existsSync(new URL('../src/server/tape-store.ts', import.meta.url)), false);
  const fuente = readFileSync(new URL('../src/shared/tape.ts', import.meta.url), 'utf8');
  for (const nombre of ['TapeTimelinePoint', 'TapeMetaResponse', 'TapeChunkResponse']) {
    assert.match(fuente, new RegExp(`^export interface ${nombre}\\b`, 'm'));
  }
});
