/**
 * V35: la ventana de percepción de fauna coincide con el terreno en bordes, huecos y radios grandes.
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import { TerrenoPercepcion } from '../src/world/decision/terreno-percepcion.js';

test('la ventana de fauna coincide con el terreno en bordes, huecos y radios grandes', () => {
  const terreno = new TerrenoPercepcion();
  const paginas = new Float64Array(4);
  const codigos = terreno.valores[0]!;
  for (const [px, py] of [[-1, -1], [0, -1], [-1, 0], [0, 0], [1, 0], [0, 1]] as const) {
    const base = terreno.alta(px, py, 0) * 256;
    codigos.fill(2, base + 1, base + 256); // Deja ausente la primera celda de cada página.
  }
  assert.ok(terreno.celda(-1, -1) >= 0);
  assert.ok(terreno.celda(16, 1) >= 0);
  assert.equal(terreno.celda(16, 0), -1); // Página presente, celda ausente.
  assert.equal(terreno.celda(16, -1), -1); // Página ausente.

  for (const { x, y, radio, cabe } of [
    { x: -1, y: -1, radio: 6, cabe: true },
    { x: 15, y: 0, radio: 6, cabe: true },
    { x: 15, y: 0, radio: 8, cabe: false },
    { x: 8, y: 0, radio: 16, cabe: false },
  ]) {
    const ventana = terreno.prepararVentanaCeldas(x, y, radio, paginas);
    assert.equal(ventana, cabe);
    const px = (x - radio) >> 4, py = (y - radio) >> 4;
    for (let cy = y - radio; cy <= y + radio; cy++) {
      for (let cx = x - radio; cx <= x + radio; cx++) {
        const celda = ventana ? terreno.celdaEnVentana(cx, cy, px, py, paginas) : terreno.celda(cx, cy);
        assert.equal(celda, terreno.celda(cx, cy), `centro (${x}, ${y}), radio ${radio}, celda (${cx}, ${cy})`);
      }
    }
  }
});
